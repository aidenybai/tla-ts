import type { Expression } from "./ast";
import {
  evaluate,
  getLazyArgument,
  toKeepLazyContext,
  type Builtin,
  type BuiltinArgument,
  type Context,
  type KeptEvaluation,
  type OperatorValue,
} from "./evaluate";
import {
  applyFunction,
  combineFunctions,
  compareValues,
  createFunction,
  createSortedFunction,
  createTuple,
  getDomain,
  getPageRecord,
  getSequenceElements,
  isCanonicalPage,
  isElementOf,
  isEqualLikeTlc,
  isModelValue,
  isNormalizedSet,
  PROMISE_BITS,
  setFunctionClass,
  type FunctionValue,
  updateFunction,
  type Value,
  valuesEqual,
} from "./values";

// ESNative's operators on a lowered model's values (see typescript/spec/native.ts), which tla-ts
// runs natively where their operands are the common ones, and through the module's TLA+ otherwise,
// while TLC always runs the TLA+. Each native case gives the value the TLA+ gives: Numbers are
// ESNumber's records, of which only integers of kind "int" run natively, strings are sequences of
// code units, and a native case that meets anything it doesn't know falls back.

type CallReplaced = (name: string, args: BuiltinArgument[], context: Context | undefined) => Value;

const isFunction = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

// A record's field, or undefined where the value isn't a record that has it.
const getField = (value: Value | undefined, field: string) => {
  if (!isFunction(value)) return undefined;
  const domain = value.domain;
  for (let index = 0; index < domain.length; index++) {
    if (domain[index] === field) return value.range[index];
  }
  return undefined;
};

const getType = (value: Value | undefined) => {
  const type = getField(value, "type");
  return typeof type === "string" ? type : undefined;
};

const getList = (value: Value | undefined) =>
  value === undefined ? undefined : getSequenceElements(value);

// A finite function's elements as a tuple, or undefined for any other value, so that a lazy
// function falls back to the TLA+ rather than being applied here.
const getTuple = (value: Value | undefined) =>
  isFunction(value) ? getSequenceElements(value) : undefined;

// The records of one literal, with the fields in the order TLA+ writes them, which tla-ts keeps.
const createShape = (written: string[]) => {
  let names: string[] | undefined;
  let order: number[] | undefined;
  return (values: Value[]) => {
    order ??= written
      .map((_, index) => index)
      .sort((left, right) => compareValues(written[left], written[right]));
    names ??= order.map((index) => written[index]);
    const record = setFunctionClass(
      createSortedFunction(
        names,
        order.map((index) => values[index]),
      ),
      "record",
    );
    if (names.some((name, index) => name !== written[index])) record.writtenKeys = written;
    return record;
  };
};

type Shape = ReturnType<typeof createShape>;

interface Shapes {
  number: Shape;
  value: Shape;
  type: Shape;
  array: Shape;
  ok: Shape;
  completion: Shape;
  descriptor: Shape;
}

// A check's string order sorts a shape's fields, so each check makes its own shapes.
const createShapes = (): Shapes => ({
  number: createShape(["k", "neg", "i", "m", "e"]),
  value: createShape(["type", "value"]),
  type: createShape(["type"]),
  array: createShape(["type", "elems"]),
  ok: createShape(["s", "c"]),
  completion: createShape(["type", "value", "target"]),
  descriptor: createShape(["value", "writable", "get", "set", "enumerable", "configurable"]),
});

// ESNumber's IntLimit: a Number of kind "int" is an integer strictly within it.
const INT_LIMIT = 1073741824;

const createNumber = (shapes: Shapes, number: Value) => shapes.value(["number", number]);
const createInt = (shapes: Shapes, int: number) =>
  createNumber(shapes, shapes.number(["int", int < 0, int, createTuple([]), 0]));
const createNegativeZero = (shapes: Shapes) =>
  createNumber(shapes, shapes.number(["nzero", true, 0, createTuple([]), 0]));
const createBool = (shapes: Shapes, isTrue: boolean) => shapes.value(["boolean", isTrue]);
const createBail = (shapes: Shapes) => shapes.type(["bail"]);
// LArray of a list of lowered values, or undefined where one isn't a lowered value.
const createArray = (shapes: Shapes, elements: Value[]) =>
  elements.some((element) => getType(element) === undefined)
    ? undefined
    : elements.some((element) => getType(element) === "bail")
      ? createBail(shapes)
      : shapes.array(["larray", createTuple(elements)]);

// IntV(n) for an integer n, where it's an "int" Number, or undefined.
const toInt = (shapes: Shapes, int: number) =>
  -INT_LIMIT < int && int < INT_LIMIT ? createInt(shapes, int) : undefined;

// The integer of a Number of kind "int", or undefined for any other value.
const getInt = (value: Value | undefined) => {
  if (getType(value) !== "number") return undefined;
  const number = getField(value, "value");
  if (getField(number, "k") !== "int") return undefined;
  const int = getField(number, "i");
  return typeof int === "number" ? int : undefined;
};

const COMPOSITES = new Set(["lobject", "larray", "lset", "lmap"]);
const PRIMITIVES = new Set(["undefined", "null", "boolean", "number", "string"]);

const getUnits = (text: string) =>
  createTuple(Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)));
let lengthUnits: Value | undefined;
let sizeUnits: Value | undefined;

// ToBooleanValue of a value of a type other than bigint, or undefined.
const getTruth = (value: Value) => {
  const type = getType(value);
  if (type === "undefined" || type === "null") return false;
  const inner = getField(value, "value");
  if (type === "boolean") return typeof inner === "boolean" ? inner : undefined;
  if (type === "string") {
    const units = getList(inner);
    return units === undefined ? undefined : units.length !== 0;
  }
  if (type !== "number") return undefined;
  const kind = getField(inner, "k");
  return kind === "int"
    ? getField(inner, "i") !== 0
    : kind === "nzero" || kind === "nan"
      ? false
      : kind === "inf" || kind === "fin"
        ? true
        : undefined;
};

// LTruthy, or undefined where ToBooleanValue would look further.
const getTruthy = (value: Value) => (COMPOSITES.has(getType(value) ?? "") ? true : getTruth(value));

// The value of a key of a lowered object's vals, or LBail.
const getProperty = (shapes: Shapes, object: Value, key: Value) => {
  const values = getField(object, "vals");
  if (!isFunction(values)) return undefined;
  const index = values.domain.findIndex((inner) => valuesEqual(inner, key));
  return index === -1 ? createBail(shapes) : values.range[index];
};

// [o EXCEPT !.vals[k] = v] for a key that o's vals has.
const setProperty = (object: Value, key: Value, value: Value) =>
  updateFunction(object, ["vals", key], 0, () => value);

// IsStrictlyEqual of two primitives, or undefined for Numbers other than "int" ones.
const isStrictlyEqual = (left: Value, right: Value) => {
  const leftType = getType(left);
  if (leftType !== getType(right)) return false;
  if (leftType !== "number") return valuesEqual(left, right);
  const leftInt = getInt(left);
  const rightInt = getInt(right);
  return leftInt === undefined || rightInt === undefined ? undefined : leftInt === rightInt;
};

// Whether a list of primitives has an element SameValueZero to another, which for primitives is
// IsStrictlyEqual but on NaN and -0, or undefined where a Number other than an "int" one decides.
const hasElement = (list: Value[], element: Value) => {
  const sames = list.map((inner) => isStrictlyEqual(inner, element));
  return sames.includes(true) ? true : sames.includes(undefined) ? undefined : false;
};

// The elements of a list that test keeps, or undefined where test can't tell for one.
const keepElements = (list: Value[], test: (element: Value) => boolean | undefined) => {
  const tests = list.map(test);
  return tests.includes(undefined) ? undefined : list.filter((_, index) => tests[index]);
};

const createSet = (shapes: Shapes, elements: Value[] | undefined) =>
  elements && shapes.array(["lset", createTuple(elements)]);

// NumberOperation of two "int" Numbers, where its result is an "int" Number or -0.
const getArithmetic = (shapes: Shapes, operator: Value, left: number, right: number) => {
  if (operator === "+") return toInt(shapes, left + right);
  if (operator === "-") return toInt(shapes, left - right);
  if (operator === "*") {
    if (left <= -32768 || left >= 32768 || right <= -32768 || right >= 32768) return undefined;
    const product = left * right;
    return product === 0 && (left < 0 || right < 0)
      ? createNegativeZero(shapes)
      : createInt(shapes, product);
  }
  if (operator === "%") {
    if (right === 0) return undefined;
    if (left === 0) return createInt(shapes, 0);
    const remainder = Math.abs(left) % Math.abs(right);
    return left > 0
      ? createInt(shapes, remainder)
      : remainder === 0
        ? createNegativeZero(shapes)
        : createInt(shapes, -remainder);
  }
  return undefined;
};

const getRelation = (operator: Value, left: number, right: number) =>
  operator === "<"
    ? left < right
    : operator === ">"
      ? left > right
      : operator === "<="
        ? left <= right
        : operator === ">="
          ? left >= right
          : undefined;

// The results of a callback on a list's elements and their indices, in order.
const getResults = (shapes: Shapes, elements: Value[], callback: OperatorValue) =>
  elements.map((element, index) => callback.call([element, createInt(shapes, index)]));

// The index of the first result that bails or fails test, or -1; undefined where test can't tell.
const findStop = (results: Value[], test: (truth: boolean) => boolean) => {
  for (let index = 0; index < results.length; index++) {
    if (getType(results[index]) === "bail") return index;
    const truth = getTruthy(results[index]);
    if (truth === undefined) return undefined;
    if (!test(truth)) return index;
  }
  return -1;
};

// LRelative: an index of slice, or -1 where it isn't an "int" Number or undefined.
const getRelative = (value: Value, length: number, fallback: number) => {
  const type = getType(value);
  if (type === "undefined") return fallback;
  const int = getInt(value);
  if (int === undefined) return type === undefined || type === "number" ? undefined : -1;
  return int < 0 ? Math.max(length + int, 0) : Math.min(int, length);
};

const isOperator = (value: BuiltinArgument): value is OperatorValue =>
  typeof value === "object" && value.kind === "Operator";

// An argument's value, or undefined for an operator.
const getValue = (arg: BuiltinArgument) => (isOperator(arg) ? undefined : arg);

// An operator that runs natively, or through its TLA+ where evaluate gives undefined.
const createDefine =
  (callReplaced: CallReplaced) =>
  (
    name: string,
    arity: number,
    evaluate: (args: BuiltinArgument[], context: Context | undefined) => Value | undefined,
  ): Builtin => ({
    kind: "Builtin",
    name,
    arity,
    evaluate: (args, context) => evaluate(args, context) ?? callReplaced(name, args, context),
    evaluateUnary: undefined,
    evaluateBinary: undefined,
  });

// The code units that StringUnits gives the characters a TLA+ string can hold.
const isStringCharacter = (code: number) =>
  (code >= 32 && code <= 126) || code === 9 || code === 10 || code === 12 || code === 13;

// The operators of a JS.tla program's module that convert TLA+ values to JS.tla's: StringUnits,
// a string's code units, and a model's SetToSeq, a set's elements in the order CHOOSE takes them,
// which for a normalized set is the order it holds them in.
export const createJsTlaProgramOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  return [
    define("StringUnits", 1, (args) => {
      const text = args[0];
      if (typeof text !== "string") return undefined;
      const codes = [...text].map((character) => character.charCodeAt(0));
      return codes.every(isStringCharacter) ? createTuple(codes) : undefined;
    }),
    define("SetToSeq", 1, (args) => {
      const set = args[0];
      return typeof set === "object" && set.kind === "Set" && isNormalizedSet(set)
        ? createTuple(set.elements)
        : undefined;
    }),
  ];
};

export const createJsTlaNativeOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  // An operator of values, which falls back where an argument is an operator.
  const defineValues = (
    name: string,
    arity: number,
    evaluate: (args: Value[]) => Value | undefined,
  ) =>
    define(name, arity, (args) =>
      args.some(isOperator)
        ? undefined
        : evaluate(args.filter((arg): arg is Value => !isOperator(arg))),
    );
  // Every and some, which stop at the first result that bails or fails test.
  const defineStop = (name: string, test: (truth: boolean) => boolean, isAll: boolean) =>
    define(name, 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      if (getType(args[0]) !== "larray")
        return getType(args[0]) === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], "elems"));
      if (elements === undefined) return undefined;
      const results = getResults(shapes, elements, callback);
      const stop = findStop(results, test);
      return stop === undefined
        ? undefined
        : stop === -1
          ? createBool(shapes, isAll)
          : getType(results[stop]) === "bail"
            ? createBail(shapes)
            : createBool(shapes, !isAll);
    });
  return [
    defineValues("IsLComposite", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : COMPOSITES.has(type);
    }),
    defineValues("LIsPrimitive", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : PRIMITIVES.has(type);
    }),
    defineValues("LNumber", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : type === "number";
    }),
    defineValues("LOwn", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : COMPOSITES.has(type) ? createBail(shapes) : args[0];
    }),
    defineValues("LTruthy", 1, (args) => getTruthy(args[0])),
    defineValues("LNot", 1, (args) => {
      if (getType(args[0]) === "bail") return args[0];
      const truth = getTruthy(args[0]);
      return truth === undefined ? undefined : createBool(shapes, !truth);
    }),
    defineValues("LValue", 1, (args) => {
      const type = getType(args[0]);
      return type === "bail" ? args[0] : type === undefined ? undefined : getField(args[0], "v");
    }),
    defineValues("LGet", 2, (args) => {
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      if (type === "lobject") return getProperty(shapes, args[0], args[1]);
      lengthUnits ??= getUnits("length");
      sizeUnits ??= getUnits("size");
      const length =
        type === "larray" && valuesEqual(args[1], lengthUnits)
          ? getList(getField(args[0], "elems"))?.length
          : type === "lset" && valuesEqual(args[1], sizeUnits)
            ? getList(getField(args[0], "elems"))?.length
            : type === "lmap" && valuesEqual(args[1], sizeUnits)
              ? getList(getField(args[0], "keys"))?.length
              : -1;
      return length === undefined
        ? undefined
        : length === -1
          ? createBail(shapes)
          : toInt(shapes, length);
    }),
    defineValues("LIsIndex", 3, (args) => {
      if (getType(args[1]) !== "number") return getType(args[1]) === undefined ? undefined : false;
      const number = getField(args[1], "value");
      const kind = getField(number, "k");
      if (kind !== "int") return kind === undefined ? undefined : false;
      const int = getField(number, "i");
      return typeof int === "number" && typeof args[2] === "number"
        ? int >= 0 && int < args[2]
        : undefined;
    }),
    defineValues("LIndex", 2, (args) => {
      const type = getType(args[0]);
      if (type === "larray") {
        const elements = getList(getField(args[0], "elems"));
        const int = getInt(args[1]);
        if (elements !== undefined && int !== undefined && int >= 0 && int < elements.length) {
          return elements[int];
        }
        return getType(args[1]) === undefined || elements === undefined
          ? undefined
          : createBail(shapes);
      }
      if (type === "lobject" && getType(args[1]) === "string") {
        const key = getField(args[1], "value");
        return key === undefined ? undefined : getProperty(shapes, args[0], key);
      }
      return type === undefined || getType(args[1]) === undefined ? undefined : createBail(shapes);
    }),
    defineValues("LArith", 3, (args) => {
      const left = getInt(args[1]);
      const right = getInt(args[2]);
      if (left !== undefined && right !== undefined)
        return getArithmetic(shapes, args[0], left, right);
      const leftType = getType(args[1]);
      const rightType = getType(args[2]);
      if (leftType === undefined || rightType === undefined) return undefined;
      if (leftType === "number" && rightType === "number") return undefined;
      return args[0] === "+" && leftType === "string" && rightType === "string"
        ? undefined
        : createBail(shapes);
    }),
    defineValues("LRelation", 3, (args) => {
      const left = getInt(args[1]);
      const right = getInt(args[2]);
      if (left !== undefined && right !== undefined) {
        const relation = getRelation(args[0], left, right);
        return relation === undefined ? undefined : createBool(shapes, relation);
      }
      const leftType = getType(args[1]);
      const rightType = getType(args[2]);
      if (leftType === undefined || rightType === undefined) return undefined;
      return leftType === "number" && rightType === "number" ? undefined : createBail(shapes);
    }),
    defineValues("LStrict", 2, (args) => {
      const leftType = getType(args[0]);
      const rightType = getType(args[1]);
      if (leftType === undefined || rightType === undefined) return undefined;
      if (PRIMITIVES.has(leftType) && PRIMITIVES.has(rightType)) {
        const isEqual = isStrictlyEqual(args[0], args[1]);
        return isEqual === undefined ? undefined : createBool(shapes, isEqual);
      }
      return (PRIMITIVES.has(leftType) && COMPOSITES.has(rightType)) ||
        (COMPOSITES.has(leftType) && PRIMITIVES.has(rightType))
        ? createBool(shapes, false)
        : createBail(shapes);
    }),
    defineValues("LPut", 3, (args) => {
      if (getType(args[0]) !== "lobject" || getType(args[2]) === undefined) return undefined;
      if (getType(args[2]) === "bail") return createBail(shapes);
      const values = getField(args[0], "vals");
      return isFunction(values) && values.domain.some((key) => valuesEqual(key, args[1]))
        ? setProperty(args[0], args[1], args[2])
        : undefined;
    }),
    defineValues("LAssign", 3, (args) => {
      const valueType = getType(args[2]);
      if (valueType === undefined) return undefined;
      if (valueType === "bail") return createBail(shapes);
      const type = getType(args[0]);
      if (type === "lobject" && getType(args[1]) === "string") {
        const key = getField(args[1], "value");
        const values = getField(args[0], "vals");
        return key !== undefined &&
          isFunction(values) &&
          values.domain.some((inner) => valuesEqual(inner, key))
          ? setProperty(args[0], key, args[2])
          : undefined;
      }
      if (type === "larray") {
        const elements = getList(getField(args[0], "elems"));
        const int = getInt(args[1]);
        return elements !== undefined && int !== undefined && int >= 0 && int < elements.length
          ? updateFunction(args[0], ["elems", int + 1], 0, () => args[2])
          : undefined;
      }
      return undefined;
    }),
    defineValues("LArray", 1, (args) => {
      const elements = getList(args[0]);
      if (elements === undefined || elements.some((element) => getType(element) === undefined)) {
        return undefined;
      }
      return elements.some((element) => getType(element) === "bail")
        ? createBail(shapes)
        : shapes.array(["larray", args[0]]);
    }),
    defineValues("LSlice", 3, (args) => {
      if (getType(args[0]) !== "larray")
        return getType(args[0]) === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], "elems"));
      if (elements === undefined) return undefined;
      const start = getRelative(args[1], elements.length, 0);
      const end = getRelative(args[2], elements.length, elements.length);
      if (start === undefined || end === undefined) return undefined;
      return start < 0 || end < 0
        ? createBail(shapes)
        : createArray(shapes, elements.slice(start, Math.max(end, start)));
    }),
    define("LResults", 2, (args) => {
      const elements = isOperator(args[0]) ? undefined : getList(args[0]);
      return elements === undefined || !isOperator(args[1])
        ? undefined
        : createTuple(getResults(shapes, elements, args[1]));
    }),
    defineStop("LEvery", (truth) => truth, true),
    defineStop("LSome", (truth) => !truth, false),
    define("LMap", 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      if (getType(args[0]) !== "larray")
        return getType(args[0]) === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], "elems"));
      if (elements === undefined) return undefined;
      return createArray(shapes, getResults(shapes, elements, callback));
    }),
    defineValues("LSetMethod", 3, (args) => {
      const receiverType = getType(args[0]);
      const otherType = getType(args[2]);
      if (receiverType === undefined || otherType === undefined) return undefined;
      if (receiverType !== "lset" || otherType !== "lset") return createBail(shapes);
      const left = getList(getField(args[0], "elems"));
      const right = getList(getField(args[2], "elems"));
      if (left === undefined || right === undefined) return undefined;
      const types = [...left, ...right].map(getType);
      if (types.includes(undefined)) return undefined;
      if (types.some((type) => COMPOSITES.has(type ?? ""))) return createBail(shapes);
      const isIn = (list: Value[]) => (element: Value) => hasElement(list, element);
      const isOut = (list: Value[]) => (element: Value) => {
        const has = hasElement(list, element);
        return has === undefined ? undefined : !has;
      };
      const isEvery = (list: Value[], other: Value[]) => {
        const hases = list.map(isIn(other));
        return hases.includes(false) ? false : hases.includes(undefined) ? undefined : true;
      };
      const isNone = (list: Value[], other: Value[]) => {
        const hases = list.map(isIn(other));
        return hases.includes(true) ? false : hases.includes(undefined) ? undefined : true;
      };
      const toBool = (truth: boolean | undefined) =>
        truth === undefined ? undefined : createBool(shapes, truth);
      switch (args[1]) {
        case "union": {
          const kept = keepElements(right, isOut(left));
          return createSet(shapes, kept && [...left, ...kept]);
        }
        case "intersection":
          return createSet(
            shapes,
            left.length <= right.length
              ? keepElements(left, isIn(right))
              : keepElements(right, isIn(left)),
          );
        case "difference":
          return createSet(shapes, keepElements(left, isOut(right)));
        case "symmetricDifference": {
          const leftKept = keepElements(left, isOut(right));
          const rightKept = keepElements(right, isOut(left));
          return createSet(shapes, leftKept && rightKept && [...leftKept, ...rightKept]);
        }
        case "isSubsetOf":
          return toBool(left.length <= right.length ? isEvery(left, right) : false);
        case "isSupersetOf":
          return toBool(left.length >= right.length ? isEvery(right, left) : false);
        case "isDisjointFrom":
          return toBool(isNone(left, right));
        default:
          return createBail(shapes);
      }
    }),
    define("LFilter", 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      if (getType(args[0]) !== "larray")
        return getType(args[0]) === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], "elems"));
      if (elements === undefined) return undefined;
      const results = getResults(shapes, elements, callback);
      if (results.some((result) => getType(result) === "bail")) return createBail(shapes);
      const truths = results.map(getTruthy);
      return truths.some((truth) => truth === undefined)
        ? undefined
        : createArray(
            shapes,
            elements.filter((_, index) => truths[index]),
          );
    }),
  ];
};

const PLUS = 43;
const MINUS = 45;

// ESBigNat's limbs, of 15 bits each, lowest first.
const BN_BASE = 32768;
const LIMB = BigInt(BN_BASE);
const MAX_MANTISSA = 2n ** 53n;

// The mantissa that a canonical Number's limbs spell, or undefined where they aren't a BigNat's.
const getMantissa = (limbs: Value[]) => {
  if (limbs.length === 0 || limbs.at(-1) === 0) return undefined;
  if (!limbs.every((limb) => typeof limb === "number" && Number.isInteger(limb) && limb >= 0)) {
    return undefined;
  }
  return limbs.reduceRight(
    (total: bigint | undefined, limb) =>
      total === undefined || typeof limb !== "number" || limb >= BN_BASE
        ? undefined
        : total * LIMB + BigInt(limb),
    0n,
  );
};

interface Finite {
  isNegative: boolean;
  // The value is (-1)^isNegative * mantissa * 2^exponent, with an odd mantissa.
  mantissa: bigint;
  exponent: number;
}

// The parts of a Number of kind "int" or "fin" in ESNumber's canonical form other than zero, or
// undefined for any other value, among them 0, -0, NaN, and the infinities, which the TLA+ may give
// back as they are.
const getFinite = (value: Value | undefined): Finite | undefined => {
  const kind = getField(value, "k");
  const isNegative = getField(value, "neg");
  const integer = getField(value, "i");
  const limbs = getTuple(getField(value, "m"));
  const exponent = getField(value, "e");
  if (typeof isNegative !== "boolean" || limbs === undefined || typeof exponent !== "number") {
    return undefined;
  }
  if (kind === "int") {
    if (typeof integer !== "number" || !Number.isInteger(integer) || integer === 0)
      return undefined;
    if (Math.abs(integer) >= INT_LIMIT || isNegative !== integer < 0) return undefined;
    if (limbs.length > 0 || exponent !== 0) return undefined;
    const magnitude = BigInt(Math.abs(integer));
    const zeros = getTrailingZeros(magnitude);
    return { isNegative, mantissa: magnitude >> BigInt(zeros), exponent: zeros };
  }
  const mantissa = getMantissa(limbs);
  if (kind !== "fin" || integer !== 0 || mantissa === undefined || mantissa % 2n === 0n) {
    return undefined;
  }
  if (!Number.isInteger(exponent) || mantissa > MAX_MANTISSA || exponent < -1074) return undefined;
  if (exponent + mantissa.toString(2).length > 1024) return undefined;
  // A "fin" Number is never an integer that "int" holds.
  if (exponent >= 0 && exponent + mantissa.toString(2).length <= 30) return undefined;
  return { isNegative, mantissa, exponent };
};

const getTrailingZeros = (value: bigint) => {
  let zeros = 0;
  for (let rest = value; rest % 2n === 0n; rest /= 2n) zeros++;
  return zeros;
};

// The double that the parts give, exactly.
const getDouble = (finite: Finite) =>
  (finite.isNegative ? -1 : 1) * Number(finite.mantissa) * 2 ** finite.exponent;

// The record of a double in ESNumber's canonical form, as the TLA+ builds it afresh for any finite
// result other than 0 or -0: NumIntNum for an integer strictly within 2^30, and MkNum("fin", ...)
// of its odd mantissa otherwise. Undefined for 0, -0, NaN, and the infinities, which the TLA+ gives
// as constants that print their fields in another order.
const createNumberRecord = (shapes: Shapes, value: number) => {
  if (!Number.isFinite(value) || value === 0) return undefined;
  if (Number.isInteger(value) && Math.abs(value) < INT_LIMIT) {
    return shapes.number(["int", value < 0, value, createTuple([]), 0]);
  }
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const biasedExponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = biasedExponent === 0 ? fraction : fraction | (1n << 52n);
  const zeros = getTrailingZeros(significand);
  const limbs: Value[] = [];
  for (let rest = significand >> BigInt(zeros); rest > 0n; rest /= LIMB)
    limbs.push(Number(rest % LIMB));
  return shapes.number([
    "fin",
    value < 0,
    0,
    createTuple(limbs),
    Math.max(biasedExponent, 1) - 1075 + zeros,
  ]);
};

// A binary operation on two Numbers natively, where both are finite and nonzero and the double
// that JavaScript computes, which IEEE 754 rounds as ESNumber does, is finite and nonzero.
const defineFinite = (
  define: ReturnType<typeof createDefine>,
  shapes: Shapes,
  name: string,
  compute: (left: number, right: number) => number,
) =>
  define(name, 2, (args) => {
    const left = getFinite(getValue(args[0]));
    const right = getFinite(getValue(args[1]));
    return left === undefined || right === undefined
      ? undefined
      : createNumberRecord(shapes, compute(getDouble(left), getDouble(right)));
  });

// base ** n for an integer n from 1 to 2200, as PowFinite gives it exactly, where the power's
// mantissa fits a double without rounding.
const getPower = (base: Finite, power: number) => {
  const mantissa = base.mantissa ** BigInt(power);
  const exponent = base.exponent * power;
  if (mantissa > MAX_MANTISSA || exponent < -1074 || exponent > 1023) return undefined;
  return getDouble({ isNegative: base.isNegative && power % 2 === 1, mantissa, exponent });
};

// ESNumber's operators that tla-ts runs natively, while TLC runs the module's TLA+. StrToNum reads
// a string of an optional sign and decimal digits whose nonzero value is below 2^30 as
// NumIntNum(value), the record StringToNumber builds for it, and falls back for any other string.
// A zero falls back because StringToNumber gives the constant PosZero or NegZero, which TLC
// normalizes, so it prints its fields in another order.
export const createEsNumberOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  return [
    define("StrToNum", 1, (args) => {
      const units = getTuple(getValue(args[0]));
      if (units === undefined || units.length === 0 || units.length > 11) return undefined;
      const sign = units[0] === PLUS || units[0] === MINUS ? units[0] : undefined;
      const digits = sign === undefined ? units : units.slice(1);
      if (digits.length === 0 || digits.length > 10) return undefined;
      let value = 0;
      for (const digit of digits) {
        if (typeof digit !== "number" || digit < 48 || digit > 57) return undefined;
        value = value * 10 + (digit - 48);
      }
      if (value === 0 || value >= INT_LIMIT) return undefined;
      const integer = sign === MINUS ? -value : value;
      return shapes.number(["int", integer < 0, integer, createTuple([]), 0]);
    }),
    defineFinite(define, shapes, "NumAdd", (left, right) => left + right),
    defineFinite(define, shapes, "NumMultiply", (left, right) => left * right),
    defineFinite(define, shapes, "NumDivide", (left, right) => left / right),
    defineFinite(define, shapes, "NumRemainder", (left, right) => left % right),
    define("NumExponentiate", 2, (args) => {
      const base = getFinite(getValue(args[0]));
      const power = getField(getValue(args[1]), "i");
      if (base === undefined || getField(getValue(args[1]), "k") !== "int") return undefined;
      if (typeof power !== "number" || power < 1 || power > 2200) return undefined;
      // PowFinite computes exactly only where n * BNBitLength(NumMag(base)) <= 2200.
      const magnitude = base.exponent >= 0 ? base.mantissa << BigInt(base.exponent) : base.mantissa;
      const isInt = getField(getValue(args[0]), "k") === "int";
      if (power * (isInt ? magnitude : base.mantissa).toString(2).length > 2200) return undefined;
      const result = getPower(base, power);
      return result === undefined ? undefined : createNumberRecord(shapes, result);
    }),
    // MathFloor gives an integral Number back as it is, so only a fraction runs natively.
    define("MathFloor", 1, (args) => {
      const value = getFinite(getValue(args[0]));
      return value === undefined || value.exponent >= 0
        ? undefined
        : createNumberRecord(shapes, Math.floor(getDouble(value)));
    }),
  ];
};

const isLimbs = (values: Value[]): values is number[] => {
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= BN_BASE) {
      return false;
    }
  }
  return true;
};

const getLimbs = (value: Value | undefined) => {
  const limbs = getTuple(value);
  return limbs !== undefined && isLimbs(limbs) ? limbs : undefined;
};

const isSmallFactor = (value: Value | undefined, least: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= least && value <= BN_BASE;

const createNormalized = (limbs: number[]) => {
  let top = limbs.length;
  while (top > 0 && limbs[top - 1] === 0) top--;
  return createTuple(top === limbs.length ? limbs : limbs.slice(0, top));
};

const multiplySmall = (limbs: number[], factor: number) => {
  if (factor === 0 || limbs.length === 0) return createTuple([]);
  const product: number[] = [];
  let carry = 0;
  for (let index = 0; index < limbs.length; index++) {
    const column = limbs[index] * factor + carry;
    product.push(column % BN_BASE);
    carry = Math.floor(column / BN_BASE);
  }
  if (carry !== 0) product.push(carry);
  return createTuple(product);
};

// BNCarryFrom adds two of BNColumn's sums and a carry, which stay below 2^31, as TLC's integers
// must, for at most 2^14 products a column.
const MOST_COLUMN_PRODUCTS = 16_384;

export const createEsBigNatOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  return [
    define("BNAdd", 2, (args) => {
      const left = getValue(args[0]);
      const right = getValue(args[1]);
      const augend = getLimbs(left);
      const addend = getLimbs(right);
      if (augend === undefined || addend === undefined) return undefined;
      if (augend.length === 0) return right;
      if (addend.length === 0) return left;
      const length = Math.max(augend.length, addend.length);
      const sum: number[] = [];
      let carry = 0;
      for (let index = 0; index < length; index++) {
        const column = (augend[index] ?? 0) + (addend[index] ?? 0) + carry;
        sum.push(column % BN_BASE);
        carry = Math.floor(column / BN_BASE);
      }
      if (carry !== 0) sum.push(carry);
      return createTuple(sum);
    }),
    define("BNSub", 2, (args) => {
      const left = getValue(args[0]);
      const minuend = getLimbs(left);
      const subtrahend = getLimbs(getValue(args[1]));
      if (minuend === undefined || subtrahend === undefined) return undefined;
      if (subtrahend.length === 0) return left;
      const difference: number[] = [];
      let borrow = 0;
      for (let index = 0; index < minuend.length; index++) {
        const column = minuend[index] - (subtrahend[index] ?? 0) - borrow;
        borrow = column < 0 ? 1 : 0;
        difference.push(column < 0 ? column + BN_BASE : column);
      }
      return createNormalized(difference);
    }),
    define("BNMulSmall", 2, (args) => {
      const limbs = getLimbs(getValue(args[0]));
      const factor = getValue(args[1]);
      return limbs === undefined || !isSmallFactor(factor, 0)
        ? undefined
        : multiplySmall(limbs, factor);
    }),
    define("BNMul", 2, (args) => {
      const left = getLimbs(getValue(args[0]));
      const right = getLimbs(getValue(args[1]));
      if (left === undefined || right === undefined) return undefined;
      if (Math.min(left.length, right.length) > MOST_COLUMN_PRODUCTS) return undefined;
      if (left.length === 0 || right.length === 0) return createTuple([]);
      if (right.length === 1) return multiplySmall(left, right[0]);
      if (left.length === 1) return multiplySmall(right, left[0]);
      // eslint-disable-next-line unicorn/no-new-array
      const columns = new Array<number>(left.length + right.length).fill(0);
      for (let column = 0; column < left.length + right.length - 1; column++) {
        const last = Math.min(column, left.length - 1);
        let low = 0;
        let high = 0;
        for (
          let index = column >= right.length ? column - right.length + 1 : 0;
          index <= last;
          index++
        ) {
          const product = left[index] * right[column - index];
          low += product % BN_BASE;
          high += Math.floor(product / BN_BASE);
        }
        columns[column] += low;
        columns[column + 1] += high;
      }
      const product: number[] = [];
      let carry = 0;
      for (let index = 0; index < columns.length; index++) {
        const value = columns[index] + carry;
        product.push(value % BN_BASE);
        carry = Math.floor(value / BN_BASE);
      }
      for (; carry !== 0; carry = Math.floor(carry / BN_BASE)) product.push(carry % BN_BASE);
      return createNormalized(product);
    }),
    define("BNShiftRight", 2, (args) => {
      const limbs = getLimbs(getValue(args[0]));
      const shift = getValue(args[1]);
      if (
        limbs === undefined ||
        typeof shift !== "number" ||
        !Number.isInteger(shift) ||
        shift < 0
      ) {
        return undefined;
      }
      const whole = Math.floor(shift / 15);
      const kept = limbs.length - whole;
      if (kept <= 0) return createTuple([]);
      const low = 2 ** (shift % 15);
      const high = 2 ** (15 - (shift % 15));
      // eslint-disable-next-line unicorn/no-new-array
      const shifted = new Array<number>(kept);
      for (let index = 0; index < kept; index++) {
        shifted[index] =
          Math.floor(limbs[index + whole] / low) + ((limbs[index + whole + 1] ?? 0) % low) * high;
      }
      return createNormalized(shifted);
    }),
    define("BNDivModSmall", 2, (args) => {
      const limbs = getLimbs(getValue(args[0]));
      const divisor = getValue(args[1]);
      if (limbs === undefined || !isSmallFactor(divisor, 1)) return undefined;
      // eslint-disable-next-line unicorn/no-new-array
      const quotient = new Array<number>(limbs.length);
      let remainder = 0;
      for (let index = limbs.length - 1; index >= 0; index--) {
        const current = remainder * BN_BASE + limbs[index];
        quotient[index] = Math.floor(current / divisor);
        remainder = current % divisor;
      }
      return createTuple([createNormalized(quotient), remainder]);
    }),
    define("BNBitLength", 1, (args) => {
      const limbs = getLimbs(getValue(args[0]));
      if (limbs === undefined) return undefined;
      return limbs.length === 0 ? 0 : (limbs.length - 1) * 15 + 32 - Math.clz32(limbs.at(-1) ?? 0);
    }),
  ];
};

const isLazyFunction = (value: Value) => typeof value === "object" && value.kind === "LazyFunction";

// JS.tla's HeapPageSize and NamedBucket.
const HEAP_PAGE_SIZE = 256;
const NAMED_BUCKET = -1;
// The units of "4294967295", 2^32 - 1, the least integer that isn't an array index.
const INDEX_LIMIT = [52, 50, 57, 52, 57, 54, 55, 50, 57, 53];

// Whether units of digits are below INDEX_LIMIT, as DigitsBelow orders them.
const isBelowIndexLimit = (units: number[]) => {
  if (units.length !== INDEX_LIMIT.length) return units.length < INDEX_LIMIT.length;
  const index = units.findIndex((unit, position) => unit !== INDEX_LIMIT[position]);
  return index !== -1 && units[index] < INDEX_LIMIT[index];
};

const isIntegers = (values: Value[]): values is number[] =>
  values.every((value) => typeof value === "number");

// The units of a key that IsArrayIndex holds for, an empty list for a key it doesn't hold for,
// or undefined where the key isn't a record with a type or a string's units aren't all integers.
const getIndexUnits = (key: Value | undefined) => {
  const type = getType(key);
  if (type === undefined) return undefined;
  if (type !== "string") return [];
  const units = getTuple(getField(key, "value"));
  if (units === undefined || !isIntegers(units)) return undefined;
  return units.length > 0 &&
    units.every((unit) => unit >= 48 && unit <= 57) &&
    (units.length === 1 || units[0] !== 48) &&
    isBelowIndexLimit(units)
    ? units
    : [];
};

// The code units of the strings NumToString gives: decimal digits, "+", "-", ".", "e", and the
// letters of "NaN" and "Infinity".
const NUMBER_STRING_UNITS = new Set([
  ...Array.from({ length: 10 }, (_, index) => 48 + index),
  43,
  45,
  46,
  101,
  78,
  97,
  73,
  110,
  102,
  105,
  116,
  121,
]);

// The integer that units spell where they are NumToString's form of an integer below 2^30 other
// than 0, or undefined.
const getCanonicalInteger = (units: number[]) => {
  const isNegative = units[0] === MINUS;
  const digits = isNegative ? units.slice(1) : units;
  if (digits.length === 0 || digits.length > 10 || digits[0] === 48) return undefined;
  if (!digits.every((unit) => unit >= 48 && unit <= 57)) return undefined;
  const value = digits.reduce((total, unit) => total * 10 + unit - 48, 0);
  if (value >= INT_LIMIT) return undefined;
  return isNegative ? -value : value;
};

// The bucket of an object's props that PropBucket gives a key of these units.
const getBucket = (units: number[]) =>
  units.length === 0
    ? NAMED_BUCKET
    : units.length <= 2
      ? 0
      : units.slice(0, -2).reduce((value, unit) => value * 10 + unit - 48, 0);

// The value of one of the runtime's CONSTANTS as its TLA+ reads it, which the check keys by the
// name and the module that declares it, or undefined where the configuration binds it to an
// expression rather than a value. An INSTANCE copies the TLA+ of the runtime's operators instead.
const getConstant = (context: Context | undefined, name: string) =>
  context?.environment.constants.get(`${name}@ESRuntime`);

// A heap page's record at a slot, of which a canonical page makes only that one.
const getPageEntry = (page: Value | undefined, slot: number) => {
  if (page === undefined || !isCanonicalPage(page)) return getTuple(page)?.[slot];
  return slot < page.records.length ? getPageRecord(page, slot) : undefined;
};

// The record of a heap's pages at an index, HeapGet(h, i), or undefined.
const getHeapEntry = (pages: Value | undefined, index: Value) =>
  typeof index === "number" && Number.isInteger(index) && index >= 1
    ? getPageEntry(
        getTuple(pages)?.[Math.floor((index - 1) / HEAP_PAGE_SIZE)],
        (index - 1) % HEAP_PAGE_SIZE,
      )
    : undefined;

// OrdinaryGetOwnProperty(o, k): the descriptor of k in o's props, or absent, or undefined where o
// or k isn't one the TLA+ reads without failing.
const getOwnDescriptor = (
  object: Value | undefined,
  key: Value | undefined,
  absent: Value | undefined,
) => {
  const units = getIndexUnits(key);
  const props = getField(object, "props");
  if (units === undefined || key === undefined || !isFunction(props)) return undefined;
  const bucket = getBucket(units);
  const keys = isElementOf(bucket, getDomain(props)) ? applyFunction(props, bucket) : undefined;
  if (keys !== undefined && !isFunction(keys)) return undefined;
  return keys !== undefined && isElementOf(key, getDomain(keys))
    ? applyFunction(keys, key)
    : absent;
};

// The classes of the objects that the compiled spec reads and writes through the ordinary internal
// methods alone.
const ORDINARY_CLASSES = new Set(["ordinary", "immutableProto"]);

const isOrdinaryObject = (record: Value | undefined): record is FunctionValue => {
  const kind = getField(record, "class");
  return typeof kind === "string" && ORDINARY_CLASSES.has(kind);
};

// The TLA+ boolean of JS.tla's True or False, or undefined for another value.
const getBoolean = (value: Value | undefined) =>
  getType(value) === "boolean" ? getField(value, "value") : undefined;

// IsDataDescriptor(d), or undefined where d lacks a field that it reads.
const isDataDescriptor = (descriptor: Value, absent: Value) => {
  const value = getField(descriptor, "value");
  const writable = getField(descriptor, "writable");
  return value === undefined || writable === undefined
    ? undefined
    : !isEqualLikeTlc(value, absent) || !isEqualLikeTlc(writable, absent);
};

// Whether OrdinarySetWithOwnDescriptor of a key that the receiver doesn't hold, from its prototype,
// reaches CreateDataProperty through a chain of ordinary objects, none of which holds the key but
// as a writable data property.
const isChainWritable = (
  pages: Value | undefined,
  proto: Value | undefined,
  key: Value,
  absent: Value,
) => {
  let current = proto;
  while (getType(current) === "object") {
    const record = getHeapEntry(pages, getField(current, "id") ?? 0);
    if (!isOrdinaryObject(record)) return false;
    const descriptor = getOwnDescriptor(record, key, absent);
    if (descriptor === undefined) return false;
    if (descriptor !== absent) {
      return (
        isDataDescriptor(descriptor, absent) === true &&
        getBoolean(getField(descriptor, "writable")) === true
      );
    }
    current = getField(record, "proto");
  }
  return getType(current) === "null";
};

// PutProp(o, k, d) of a key in the bucket of these units, which o's props don't hold.
const putNewProp = (record: Value, key: Value, units: number[], descriptor: Value) => {
  const props = getField(record, "props");
  const keys = getTuple(getField(record, "keys"));
  if (!isFunction(props) || keys === undefined) return undefined;
  const bucket = getBucket(units);
  const pair = createFunction([[key, descriptor]]);
  const bucketProps = isElementOf(bucket, getDomain(props))
    ? applyFunction(props, bucket)
    : undefined;
  if (bucketProps !== undefined && !isFunction(bucketProps)) return undefined;
  const withProps = updateFunction(record, ["props"], 0, () =>
    bucketProps === undefined
      ? combineFunctions(createFunction([[bucket, pair]]), props)
      : updateFunction(props, [bucket], 0, () => combineFunctions(pair, bucketProps)),
  );
  return bucket === NAMED_BUCKET
    ? updateFunction(withProps, ["keys"], 0, () => createTuple(keys.concat([key])))
    : withProps;
};

// SetO(s, v, o) as the compiled spec defines it, for the object at an index.
const setObject = (state: Value, id: number, record: Value) => {
  const written = getField(state, "written");
  const mark = getField(getField(state, "writeMark"), "objects");
  if (typeof written !== "boolean" || typeof mark !== "number") return undefined;
  const path = [
    "pages",
    Math.floor((id - 1) / HEAP_PAGE_SIZE) + 1,
    ((id - 1) % HEAP_PAGE_SIZE) + 1,
  ];
  const withObject = updateFunction(state, ["objs"], 0, (objects) =>
    updateFunction(objects, path, 0, () => record),
  );
  return updateFunction(withObject, ["written"], 0, () => written || id <= mark);
};

interface Assigned {
  state: Value;
  index: number;
}

// AssignKeys(s, to, from, ks) over the keys up to the first that isn't absent from an ordinary
// source, one it doesn't hold as enumerable, or a data property it holds as enumerable that an
// ordinary target doesn't hold and takes as a new one: the state then, and that key's index.
const assignKeys = (
  shapes: Shapes,
  state: Value,
  to: Value,
  from: Value,
  keys: Value[],
  absent: Value,
): Assigned | undefined => {
  const pages = getField(getField(state, "objs"), "pages");
  const toId = getField(to, "id");
  const fromId = getField(from, "id");
  if (typeof toId !== "number" || typeof fromId !== "number" || toId === fromId) return undefined;
  const source = getHeapEntry(pages, fromId);
  let target = getHeapEntry(pages, toId);
  if (!isOrdinaryObject(source) || !isOrdinaryObject(target)) return undefined;
  const isTrue = createBool(shapes, true);
  let isWritten = false;
  let index = 0;
  for (; index < keys.length; index++) {
    const key = keys[index];
    const own = getOwnDescriptor(source, key, absent);
    if (own === undefined) break;
    if (own === absent) continue;
    const isEnumerable = getBoolean(getField(own, "enumerable"));
    if (isEnumerable === false) continue;
    const value = getField(own, "value");
    const units = getIndexUnits(key);
    if (
      isEnumerable !== true ||
      isDataDescriptor(own, absent) !== true ||
      value === undefined ||
      isEqualLikeTlc(value, absent) ||
      units === undefined ||
      getOwnDescriptor(target, key, absent) !== absent ||
      getField(target, "ext") !== true ||
      !isChainWritable(pages, getField(target, "proto"), key, absent)
    ) {
      break;
    }
    const next = putNewProp(
      target,
      key,
      units,
      shapes.descriptor([value, isTrue, absent, absent, isTrue, isTrue]),
    );
    if (next === undefined) break;
    target = next;
    isWritten = true;
  }
  if (!isWritten) return index === 0 ? undefined : { state, index };
  const written = setObject(state, toId, target);
  return written === undefined ? undefined : { state: written, index };
};

const DECLARATIVE_KINDS = new Set(["declarative", "catch", "function", "module"]);

// Ok(s, v), whose completion's target is Empty.
const createOk = (shapes: Shapes, state: Value, value: Value, empty: Value) =>
  shapes.ok([state, shapes.completion(["normal", value, empty])]);

// E(s, e), the environment at an index of a state's envs, or undefined.
const getEnvironment = (state: Value, index: Value) =>
  getHeapEntry(getField(getField(state, "envs"), "pages"), index);

// The descriptor that an object environment's object holds of a name as its own property, where
// the object is ordinary, so that HasProperty and GetV read it through OrdinaryGetOwnProperty, or
// undefined. A proxy or any other exotic object, such as a host's, runs the TLA+.
const getObjectDescriptor = (shapes: Shapes, state: Value, environment: Value, name: Value) => {
  const object = getHeapEntry(
    getField(getField(state, "objs"), "pages"),
    getField(getField(environment, "obj"), "id") ?? 0,
  );
  return getField(object, "class") === "ordinary"
    ? getOwnDescriptor(object, shapes.value(["string", name]), undefined)
    : undefined;
};

interface BindingConstants {
  empty: Value;
  absent: Value;
}

// HasBinding(s, e, name) where e is a declarative environment, a global one whose declarative
// part or object holds name, or an object one without a with statement whose object holds it.
const getHasBinding = (
  shapes: Shapes,
  state: Value,
  environment: Value,
  name: Value,
  constants: BindingConstants,
): Value | undefined => {
  const kind = getField(environment, "kind");
  const bindings = getField(environment, "b");
  if (typeof kind === "string" && DECLARATIVE_KINDS.has(kind)) {
    return isFunction(bindings)
      ? createOk(
          shapes,
          state,
          createBool(shapes, isElementOf(name, getDomain(bindings))),
          constants.empty,
        )
      : undefined;
  }
  if (kind === "global") {
    const declarative = getField(getEnvironment(state, getField(environment, "declRec") ?? 0), "b");
    if (!isFunction(declarative)) return undefined;
    if (isElementOf(name, getDomain(declarative))) {
      return createOk(shapes, state, createBool(shapes, true), constants.empty);
    }
    const objectEnvironment = getEnvironment(state, getField(environment, "objRec") ?? 0);
    return getField(objectEnvironment, "kind") === "object" && objectEnvironment !== undefined
      ? getHasBinding(shapes, state, objectEnvironment, name, constants)
      : undefined;
  }
  return kind === "object" &&
    getField(environment, "withEnv") === false &&
    getObjectDescriptor(shapes, state, environment, name) !== undefined
    ? createOk(shapes, state, createBool(shapes, true), constants.empty)
    : undefined;
};

const getUnitsValue = (value: Value | undefined) => {
  const units = getTuple(value);
  return units !== undefined && isIntegers(units) ? value : undefined;
};

const getModuleRecord = (state: Value, module: Value | undefined) =>
  typeof module === "number" && module >= 1
    ? getTuple(getField(state, "modules"))?.[module - 1]
    : undefined;

const getModuleEnvironment = (state: Value, record: Value | undefined) => {
  const index = getField(record, "env");
  return typeof index === "number" && index !== 0 ? getEnvironment(state, index) : undefined;
};

const getImportValue = (
  shapes: Shapes,
  state: Value,
  target: Value,
  constants: BindingConstants,
) => {
  const environment = getModuleEnvironment(
    state,
    getModuleRecord(state, getField(target, "module")),
  );
  const name = getUnitsValue(getField(target, "name"));
  const bindings = getField(environment, "b");
  const binding =
    name !== undefined &&
    getField(environment, "kind") === "module" &&
    isFunction(bindings) &&
    isElementOf(name, getDomain(bindings))
      ? applyFunction(bindings, name)
      : undefined;
  const value = getField(binding, "value");
  const type = getType(value);
  return value === undefined ||
    type === undefined ||
    type === "import" ||
    getField(binding, "init") !== true
    ? undefined
    : createOk(shapes, state, value, constants.empty);
};

// GetBindingValue(s, e, name, strict) where name is an initialized binding of a declarative
// environment, or a module's import of one, or a data property that an object environment's
// object, or a global one's, holds as its own.
const getBindingValue = (
  shapes: Shapes,
  state: Value,
  environment: Value,
  name: Value,
  constants: BindingConstants,
): Value | undefined => {
  const kind = getField(environment, "kind");
  const bindings = getField(environment, "b");
  if (typeof kind === "string" && DECLARATIVE_KINDS.has(kind)) {
    if (!isFunction(bindings) || !isElementOf(name, getDomain(bindings))) return undefined;
    const binding = applyFunction(bindings, name);
    const value = getField(binding, "value");
    const isModule = kind === "module";
    const type = getType(value);
    if (isModule && type === "import" && value !== undefined) {
      return getImportValue(shapes, state, value, constants);
    }
    return value === undefined ||
      (isModule && type === undefined) ||
      getField(binding, "init") !== true
      ? undefined
      : createOk(shapes, state, value, constants.empty);
  }
  if (kind === "global") {
    const declarativeEnvironment = getEnvironment(state, getField(environment, "declRec") ?? 0);
    const declarative = getField(declarativeEnvironment, "b");
    if (!isFunction(declarative) || declarativeEnvironment === undefined) return undefined;
    const target = isElementOf(name, getDomain(declarative))
      ? declarativeEnvironment
      : getEnvironment(state, getField(environment, "objRec") ?? 0);
    return target === undefined
      ? undefined
      : getBindingValue(shapes, state, target, name, constants);
  }
  if (kind !== "object") return undefined;
  const descriptor = getObjectDescriptor(shapes, state, environment, name);
  const value = getField(descriptor, "value");
  const writable = getField(descriptor, "writable");
  return value !== undefined &&
    writable !== undefined &&
    (!isEqualLikeTlc(value, constants.absent) || !isEqualLikeTlc(writable, constants.absent))
    ? createOk(shapes, state, value, constants.empty)
    : undefined;
};

// The constants that the runtime's TLA+ reads, where it compares descriptors with Absent, which can
// fail only where Absent isn't an untyped model value.
const getBindingConstants = (context: Context): BindingConstants | undefined => {
  const empty = getConstant(context, "Empty");
  const absent = getConstant(context, "Absent");
  return empty === undefined ||
    absent === undefined ||
    !isModelValue(absent) ||
    absent.type !== undefined
    ? undefined
    : { empty, absent };
};

// A lazy builtin that reads its arguments' expressions as the TLA+ reads them, and falls back with
// the values it has read and the rest as lazy arguments.
const createLazyOperator = (
  callReplaced: CallReplaced,
  name: string,
  arity: number,
  evaluateLazy: (args: Expression[], context: Context) => Value,
): Builtin => ({
  kind: "Builtin",
  name,
  arity,
  isLazy: true,
  evaluate: (args, context) => {
    // eslint-disable-next-line unicorn/no-new-array
    const expressions = new Array<Expression>(args.length);
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (!isOperator(arg) || arg.expression === undefined)
        return callReplaced(name, args, context);
      expressions[index] = arg.expression;
    }
    return context === undefined
      ? callReplaced(name, args, context)
      : evaluateLazy(expressions, context);
  },
  evaluateLazy,
  evaluateUnary: undefined,
  evaluateBinary: undefined,
});

const getLazyArguments = (args: Expression[], from: number, context: Context) =>
  args.slice(from).map((arg) => getLazyArgument(arg, context));

// HasBinding or GetBindingValue, which reads its state and environment as E(s, e) reads them, as
// it applies them, then the name, and never strict where it runs natively.
const createBindingOperator = (
  callReplaced: CallReplaced,
  shapes: Shapes,
  name: string,
  arity: number,
  getBinding: typeof getHasBinding,
) =>
  createLazyOperator(callReplaced, name, arity, (args, context) => {
    const keepLazyContext = toKeepLazyContext(context);
    const state = evaluate(args[0], keepLazyContext);
    const pages = getField(getField(state, "envs"), "pages");
    if (pages === undefined) {
      return callReplaced(name, [state, ...getLazyArguments(args, 1, context)], context);
    }
    const index = evaluate(args[1], keepLazyContext);
    const environment = getHeapEntry(pages, index);
    if (environment === undefined) {
      return callReplaced(name, [state, index, ...getLazyArguments(args, 2, context)], context);
    }
    const bindingName = evaluate(args[2], context);
    const constants = getBindingConstants(context);
    const result =
      constants === undefined
        ? undefined
        : getBinding(shapes, state, environment, bindingName, constants);
    return (
      result ??
      callReplaced(
        name,
        [state, index, bindingName, ...getLazyArguments(args, 3, context)],
        context,
      )
    );
  });

// Whether a name equals the code units, as TLC compares a tuple with another, by length and then by
// each element up to the first that differs, or undefined where TLC could fail to compare them.
const isSameUnits = (name: Value | undefined, units: number[]) => {
  const elements = getTuple(name);
  if (elements === undefined) return undefined;
  if (elements.length !== units.length) return false;
  for (let index = 0; index < units.length; index++) {
    const element = elements[index];
    if (typeof element !== "number") return undefined;
    if (element !== units[index]) return false;
  }
  return true;
};

const findLocalExport = (exports: Value[], units: number[]) => {
  let found: Value | undefined;
  for (let index = 0; index < exports.length; index++) {
    const isSame = isSameUnits(getField(exports[index], "exportName"), units);
    if (isSame === undefined) return undefined;
    if (isSame && found === undefined) found = exports[index];
  }
  return found;
};

const isExportName = (exports: Value[], units: number[]) => {
  for (let index = 0; index < exports.length; index++) {
    const isSame = isSameUnits(exports[index], units);
    if (isSame !== false) return isSame;
  }
  return false;
};

const getExportValue = (
  shapes: Shapes,
  state: Value,
  slots: Value,
  exports: Value[],
  units: number[],
  constants: BindingConstants,
) => {
  const isExport = isExportName(exports, units);
  if (isExport !== true) {
    return isExport === false
      ? createOk(shapes, state, shapes.type(["undefined"]), constants.empty)
      : undefined;
  }
  const record = getModuleRecord(state, getField(slots, "module"));
  const kind = getField(record, "kind");
  const localExports = getTuple(getField(record, "localExports"));
  if (typeof kind !== "string" || kind === "synthetic" || localExports === undefined) {
    return undefined;
  }
  const localName = getField(findLocalExport(localExports, units), "localName");
  const environment = getModuleEnvironment(state, record);
  return localName === undefined || environment === undefined
    ? undefined
    : getBindingValue(shapes, state, environment, localName, constants);
};

const createNamespaceGet = (callReplaced: CallReplaced, shapes: Shapes) =>
  createLazyOperator(callReplaced, "NamespaceGet", 3, (args, context) => {
    const keepLazyContext = toKeepLazyContext(context);
    const state = evaluate(args[0], keepLazyContext);
    const namespace = evaluate(args[1], keepLazyContext);
    const object = getHeapEntry(
      getField(getField(state, "objs"), "pages"),
      getField(namespace, "id") ?? 0,
    );
    const slots = getField(object, "slots");
    const exports = getTuple(getField(slots, "exports"));
    const constants = getBindingConstants(context);
    if (
      slots === undefined ||
      getField(slots, "deferred") !== false ||
      exports === undefined ||
      constants === undefined
    ) {
      return callReplaced(
        "NamespaceGet",
        [state, namespace, getLazyArgument(args[2], context)],
        context,
      );
    }
    if (exports.length === 0)
      return createOk(shapes, state, shapes.type(["undefined"]), constants.empty);
    const key = evaluate(args[2], context);
    const units = getTuple(getField(key, "value"));
    const result =
      units === undefined || !isIntegers(units)
        ? undefined
        : getExportValue(shapes, state, slots, exports, units, constants);
    return result ?? callReplaced("NamespaceGet", [state, namespace, key], context);
  });

const getIdentifierValue = (
  shapes: Shapes,
  state: Value,
  first: Value,
  name: Value,
  size: number,
  constants: BindingConstants,
) => {
  let environment: Value | undefined = first;
  for (let step = 0; step < size && environment !== undefined; step++) {
    const kind = getField(environment, "kind");
    if (kind === "global") {
      const objectEnvironment = getEnvironment(state, getField(environment, "objRec") ?? 0);
      return getField(objectEnvironment, "withEnv") === false
        ? getBindingValue(shapes, state, environment, name, constants)
        : undefined;
    }
    const bindings = getField(environment, "b");
    if (typeof kind !== "string" || !DECLARATIVE_KINDS.has(kind) || !isFunction(bindings)) {
      return undefined;
    }
    if (isElementOf(name, getDomain(bindings))) {
      return getBindingValue(shapes, state, environment, name, constants);
    }
    const outer = getField(environment, "outer");
    environment =
      typeof outer === "number" && outer !== 0 ? getEnvironment(state, outer) : undefined;
  }
  return undefined;
};

// IdentifierValue reads strict only where it resolves name through a reference, which a literal
// TRUE or FALSE gives without failing.
const isBooleanLiteral = (expression: Expression) =>
  expression.kind === "Identifier" && (expression.name === "TRUE" || expression.name === "FALSE");

const createIdentifierValue = (callReplaced: CallReplaced, shapes: Shapes) =>
  createLazyOperator(callReplaced, "IdentifierValue", 4, (args, context) => {
    if (!isBooleanLiteral(args[3])) {
      return callReplaced("IdentifierValue", getLazyArguments(args, 0, context), context);
    }
    const keepLazyContext = toKeepLazyContext(context);
    const index = evaluate(args[1], keepLazyContext);
    if (typeof index !== "number" || index === 0) {
      return callReplaced(
        "IdentifierValue",
        [getLazyArgument(args[0], context), index, ...getLazyArguments(args, 2, context)],
        context,
      );
    }
    const state = evaluate(args[0], keepLazyContext);
    const environment = getEnvironment(state, index);
    const size = getField(getField(state, "envs"), "size");
    const constants = getBindingConstants(context);
    if (
      environment === undefined ||
      typeof getField(environment, "kind") !== "string" ||
      typeof size !== "number" ||
      constants === undefined
    ) {
      return callReplaced(
        "IdentifierValue",
        [state, index, ...getLazyArguments(args, 2, context)],
        context,
      );
    }
    const name = evaluate(args[2], context);
    const result =
      getUnitsValue(name) === undefined
        ? undefined
        : getIdentifierValue(shapes, state, environment, name, size, constants);
    return (
      result ??
      callReplaced(
        "IdentifierValue",
        [state, index, name, getLazyArgument(args[3], context)],
        context,
      )
    );
  });

// JS.tla's operators on its heap and property keys that tla-ts runs natively, while TLC runs the
// runtime's TLA+: HeapGet, a heap's record at an index, IsArrayIndex, PropBucket, the bucket of an
// object's props that holds a key, and CanonicalNumericIndexString, which gives Undefined for a
// string NumToString can't give and a nonzero integer's Number for its canonical string. Each falls
// back where its operands aren't the common ones.
export const createEsRuntimeOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  const heapGet: KeptEvaluation = {
    accepts: (heap) => getField(heap, "pages") !== undefined || isLazyFunction(heap),
    evaluate: (heap, index, context) =>
      getHeapEntry(getField(heap, "pages"), index) ??
      callReplaced("HeapGet", [heap, index], context),
  };
  return [
    {
      kind: "Builtin",
      name: "HeapGet",
      arity: 2,
      isLazy: true,
      evaluate: (args, context) => callReplaced("HeapGet", args, context),
      // HeapGet's TLA+ reads h.pages, then i, as it applies them, which keeps the functions they
      // build lazy, and fails on h.pages before it reads i.
      evaluateLazy: (args, context) => {
        const lazyContext = toKeepLazyContext(context);
        const heap = evaluate(args[0], lazyContext);
        return heapGet.accepts(heap)
          ? heapGet.evaluate(heap, evaluate(args[1], lazyContext), context)
          : callReplaced("HeapGet", [heap, getLazyArgument(args[1], context)], context);
      },
      kept: heapGet,
      evaluateUnary: undefined,
      evaluateBinary: undefined,
    },
    define("IsArrayIndex", 1, (args) => {
      const units = getIndexUnits(getValue(args[0]));
      return units === undefined ? undefined : units.length > 0;
    }),
    define("CanonicalNumericIndexString", 1, (args) => {
      const units = getTuple(getValue(args[0]));
      if (units === undefined || !isIntegers(units)) return undefined;
      if (units.some((unit) => !NUMBER_STRING_UNITS.has(unit))) return shapes.type(["undefined"]);
      const integer = getCanonicalInteger(units);
      return integer === undefined ? undefined : createInt(shapes, integer);
    }),
    define("PropBucket", 1, (args) => {
      const units = getIndexUnits(getValue(args[0]));
      return units === undefined ? undefined : getBucket(units);
    }),
    // OrdinaryGetOwnProperty(o, k): the descriptor of k in o's props, or Absent.
    define("OrdinaryGetOwnProperty", 2, (args, context) =>
      getOwnDescriptor(getValue(args[0]), getValue(args[1]), getConstant(context, "Absent")),
    ),
    define("UnhandledRejection", 1, (args, context) => {
      const state = getValue(args[0]);
      const objects = getField(state, "objs");
      const size = getField(objects, "size");
      const pages = getTuple(getField(objects, "pages"));
      const empty = getConstant(context, "Empty");
      if (state === undefined || typeof size !== "number" || pages === undefined) return undefined;
      if (empty === undefined) return undefined;
      for (let first = 0; first < size; first += HEAP_PAGE_SIZE) {
        const page = pages[first / HEAP_PAGE_SIZE];
        const canonical = page !== undefined && isCanonicalPage(page) ? page : undefined;
        const records = canonical?.records ?? getTuple(page);
        if (records === undefined) return undefined;
        for (let slot = 0; slot < HEAP_PAGE_SIZE && first + slot < size; slot++) {
          if (canonical !== undefined) {
            const bits =
              (canonical.edges[PROMISE_BITS + (slot >> 5)] |
                (canonical.writtenSlots?.[slot >> 5] ?? 0)) >>>
              (slot & 31);
            if (bits === 0) {
              slot |= 31;
              continue;
            }
            if ((bits & 1) === 0) continue;
          }
          // A canonical page's record that it hasn't made differs from its source only in its refs'
          // ids, which this doesn't read.
          const object = records[slot] ?? canonical?.sources[slot];
          const objectClass = getField(object, "class");
          if (typeof objectClass !== "string") return undefined;
          if (objectClass !== "promise") continue;
          const slots = getField(object, "slots");
          const promiseState = getField(slots, "state");
          if (typeof promiseState !== "string") return undefined;
          if (promiseState === "rejected" && getField(slots, "isHandled") !== true)
            return undefined;
        }
      }
      return createOk(shapes, state, shapes.type(["undefined"]), empty);
    }),
    // HostTimeIn(values): FALSE where each value is a record without a host field, whose field
    // names TLC finds unequal to HostTime's before it compares any field's value.
    define("HostTimeIn", 1, (args) => {
      const values = getTuple(getValue(args[0]));
      if (values === undefined) return undefined;
      for (let index = 0; index < values.length; index++) {
        const value = values[index];
        if (!isFunction(value) || value.functionClass !== "record") return undefined;
        if (getField(value, "host") !== undefined) return undefined;
      }
      return false;
    }),
    // AssignKeys(s, to, from, ks), natively up to a key that it reads otherwise, from which the
    // TLA+ runs with the state that the keys before it gave.
    define("AssignKeys", 4, (args, context) => {
      const state = getValue(args[0]);
      const to = getValue(args[1]);
      const from = getValue(args[2]);
      const keys = getTuple(getValue(args[3]));
      const constants = context === undefined ? undefined : getBindingConstants(context);
      if (
        state === undefined ||
        to === undefined ||
        from === undefined ||
        keys === undefined ||
        constants === undefined
      ) {
        return undefined;
      }
      const assigned = assignKeys(shapes, state, to, from, keys, constants.absent);
      if (assigned === undefined) return undefined;
      return assigned.index === keys.length
        ? createOk(shapes, assigned.state, constants.empty, constants.empty)
        : callReplaced(
            "AssignKeys",
            [assigned.state, to, from, createTuple(keys.slice(assigned.index))],
            context,
          );
    }),
    createBindingOperator(callReplaced, shapes, "HasBinding", 3, getHasBinding),
    createBindingOperator(callReplaced, shapes, "GetBindingValue", 4, getBindingValue),
    createNamespaceGet(callReplaced, shapes),
    createIdentifierValue(callReplaced, shapes),
    // KeyIndex(list, v): the first index of the list whose entry isn't Empty and is SameValueZero to
    // v, or 0, where each entry it reaches compares exactly: a Number of kind "int" against
    // another, or a value of another type of JS.tla's, which SameValueZero compares as it is.
    define("KeyIndex", 2, (args, context) => {
      const list = getTuple(getValue(args[0]));
      const value = getValue(args[1]);
      const empty = getConstant(context, "Empty");
      if (list === undefined || value === undefined || empty === undefined) return undefined;
      if (!isModelValue(empty) || empty.type !== undefined) return undefined;
      const type = getType(value);
      if (type === undefined || !COMPARED_TYPES.has(type)) return undefined;
      for (let index = 0; index < list.length; index++) {
        const entry = list[index];
        if (valuesEqual(entry, empty)) continue;
        const entryType = getType(entry);
        if (entryType === undefined || !COMPARED_TYPES.has(entryType)) return undefined;
        if (entryType !== type) continue;
        const isSame =
          type !== "number"
            ? valuesEqual(entry, value)
            : isIntNumber(entry) && isIntNumber(value)
              ? valuesEqual(entry, value)
              : undefined;
        if (isSame === undefined) return undefined;
        if (isSame) return index + 1;
      }
      return 0;
    }),
  ];
};

// The types of JS.tla's values that SameValueZero compares as they are, but for Numbers, and whose
// fields hold only integers and sequences of them, which compare without failing.
const COMPARED_TYPES = new Set([
  "undefined",
  "null",
  "boolean",
  "string",
  "number",
  "symbol",
  "object",
]);

const isIntNumber = (value: Value) => getField(getField(value, "value"), "k") === "int";
