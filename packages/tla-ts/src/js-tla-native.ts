import type { Expression } from "./ast";
import {
  TlaEvalSourceError,
  TlaEvaluationError,
  TlaHeapBudgetError,
  TlaInvariantError,
} from "./errors";
import { parse } from "./parser";
import {
  canonicalCounts,
  isCheckKept,
  JS_TLA_CANONICAL_OPERATORS,
  mapRange,
} from "./js-tla-canonical";
import { JS_TLA_REFINED_OPERATORS } from "./js-tla-refined";
import { createLoweredEngine, isArrayIndexUnitsValue, isBaseKept } from "./js-tla-lowered";
import { createNativeCompiler } from "./js-tla-evaluator";
import { MODULE_LOAD, reportLeftTask, type LeftTask } from "./runtime";
import {
  createStepEngineOperators,
  createStepEngineRuntimeOperators,
  IS_STEP_ENGINE_ON,
} from "./step-engine";
import { callOperatorCode, resolveStoredDispatchOperator } from "./step-engine/program";
import {
  createField,
  createShape,
  DECLARATIVE_KINDS,
  FIELDS,
  getField,
  isFunctionValue,
  hasEnumerableDomain,
  type Shape,
} from "./step-engine/heap";
import { getObjectClass, getObjectSlots } from "./step-engine/native-heap";
import { MovedObject } from "./moved-object";
import { getCachedDomTablesJson, recordCachedDomTablesJson } from "./step-engine/native-code";
import { CODE_KINDS, getStoredBody, type StoredCodeView } from "./lazy-body";
import {
  evaluate,
  getLazyArgument,
  getStartupValue,
  toKeepLazyContext,
  type Builtin,
  type Context,
  type Environment,
  type KeptEvaluation,
} from "./evaluate";
import {
  applyFunction,
  combineFunctions,
  createFunction,
  createKeyedFunction,
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  decodeCodeUnits,
  findDomainPosition,
  getDomain,
  getDomainOfInterval,
  getPageRecord,
  getSequenceElements,
  isCanonicalPage,
  isElementOf,
  isEqualLikeTlc,
  isModelValue,
  isNormalizedSet,
  REJECTION_BITS,
  stringToUnits,
  TextUnits,
  type FunctionValue,
  type OperatorValue,
  updateFunction,
  type Value,
  valuesEqual,
} from "./values";

import { ARGON_HALVES, fillArgon, getBlake } from "./web-argon";
import {
  blendChannels,
  convolveChannel,
  filterChannel,
  runOscillator,
  scaleChannel,
  transformSamples,
  type BlendPart,
  type Filter,
  type Samples,
} from "./web-audio";
import { getHeapViewDigest } from "./step-engine/heap-view";
import { getFractionalPower } from "./fractional-power";
import { coverShape, type CanvasBox, type CanvasEdges } from "./web-canvas";
import { colorFrame, decodeAlpha, decodeLossless } from "./web-lossless";
import { getDigest, stretchDigest } from "./web-digests";
import { runSponge } from "./web-sponge";
import {
  decodeVideo,
  encodeVideo,
  fitVideo,
  shadeVideo,
  type VideoMemory,
  type VideoPlane,
  type VideoTables,
} from "./web-video";

type CallReplaced = (name: string, args: Value[], context: Context | undefined) => Value;

const getType = (value: Value | undefined) => {
  const type = getField(value, FIELDS.type);
  return typeof type === "string" ? type : undefined;
};

const getList = (value: Value | undefined) =>
  value !== undefined && hasEnumerableDomain(value) ? getSequenceElements(value) : undefined;

const getTuple = (value: Value | undefined) =>
  isFunctionValue(value) ? getSequenceElements(value) : undefined;

interface Shapes {
  number: Shape;
  value: Shape;
  type: Shape;
  array: Shape;
  object: Shape;
  ok: Shape;
  completion: Shape;
  descriptor: Shape;
}

const createShapes = (): Shapes => ({
  number: createShape(["k", "neg", "i", "m", "e"]),
  value: createShape(["type", "value"]),
  type: createShape(["type"]),
  array: createShape(["type", "elems"]),
  object: createShape(["type", "keys", "vals"]),
  ok: createShape(["s", "c"]),
  completion: createShape(["type", "value", "target"]),
  descriptor: createShape(["value", "writable", "get", "set", "enumerable", "configurable"]),
});

const INT_LIMIT = 1073741824;

const createNumber = (shapes: Shapes, number: Value) => shapes.value(["number", number]);
const createInt = (shapes: Shapes, int: number) =>
  createNumber(shapes, shapes.number(["int", int < 0, int, createTuple([]), 0]));
const createNegativeZero = (shapes: Shapes) =>
  createNumber(shapes, shapes.number(["nzero", true, 0, createTuple([]), 0]));
const createBool = (shapes: Shapes, isTrue: boolean) => shapes.value(["boolean", isTrue]);
const createBail = (shapes: Shapes) => shapes.type(["bail"]);
const createArray = (shapes: Shapes, elements: Value[]) =>
  elements.some((element) => getType(element) === undefined)
    ? undefined
    : elements.some((element) => getType(element) === "bail")
      ? createBail(shapes)
      : shapes.array(["larray", createTuple(elements)]);

const toInt = (shapes: Shapes, int: number) =>
  -INT_LIMIT < int && int < INT_LIMIT ? createInt(shapes, int) : undefined;

const getInt = (value: Value | undefined) => {
  if (getType(value) !== "number") return undefined;
  const number = getField(value, FIELDS.value);
  if (getField(number, FIELDS.k) !== "int") return undefined;
  const int = getField(number, FIELDS.i);
  return typeof int === "number" ? int : undefined;
};

const COMPOSITES = new Set(["lobject", "larray", "lset", "lmap"]);

const getTruth = (value: Value) => {
  const type = getType(value);
  if (type === "undefined" || type === "null") return false;
  const inner = getField(value, FIELDS.value);
  if (type === "boolean") return typeof inner === "boolean" ? inner : undefined;
  if (type === "string") {
    const units = getList(inner);
    return units === undefined ? undefined : units.length !== 0;
  }
  if (type !== "number") return undefined;
  const kind = getField(inner, FIELDS.k);
  return kind === "int"
    ? getField(inner, FIELDS.i) !== 0
    : kind === "nzero" || kind === "nan"
      ? false
      : kind === "inf" || kind === "fin"
        ? true
        : undefined;
};

const getTruthy = (value: Value) => {
  const type = getType(value);
  return type === "object" || COMPOSITES.has(type ?? "") ? true : getTruth(value);
};

const SMALL_INT_MIN = -16;
const SMALL_INT_MAX = 128;

interface NativeConstants {
  readonly shapes: Shapes;
  readonly trueVal: Value;
  readonly falseVal: Value;
  readonly bailVal: Value;
  readonly undefinedVal: Value;
  readonly emptyArrayVal: Value;
  readonly emptyTupleVal: Value;
  readonly bailTupleVal: Value;
  readonly smallInts: readonly Value[];
}

const createNativeConstants = (shapes: Shapes): NativeConstants => {
  const emptyTupleVal = createTuple([]);
  const smallInts: Value[] = [];
  for (let i = SMALL_INT_MIN; i <= SMALL_INT_MAX; i++) {
    smallInts.push(shapes.value(["number", shapes.number(["int", i < 0, i, emptyTupleVal, 0])]));
  }
  const bailVal = shapes.type(["bail"]);
  return {
    shapes,
    trueVal: shapes.value(["boolean", true]),
    falseVal: shapes.value(["boolean", false]),
    bailVal,
    undefinedVal: shapes.type(["undefined"]),
    emptyArrayVal: shapes.array(["larray", emptyTupleVal]),
    emptyTupleVal,
    bailTupleVal: createTuple([bailVal]),
    smallInts,
  };
};

const getFastInt = (nc: NativeConstants, int: number): Value | undefined => {
  if (int >= SMALL_INT_MIN && int <= SMALL_INT_MAX) return nc.smallInts[int - SMALL_INT_MIN];
  return -INT_LIMIT < int && int < INT_LIMIT
    ? nc.shapes.value(["number", nc.shapes.number(["int", int < 0, int, nc.emptyTupleVal, 0])])
    : undefined;
};

const isCompositeType = (type: string) =>
  type === "lobject" || type === "larray" || type === "lset" || type === "lmap";

const isPrimitiveType = (type: string) =>
  type === "string" ||
  type === "number" ||
  type === "boolean" ||
  type === "undefined" ||
  type === "null";

const getProperty = (constants: NativeConstants, object: Value, key: Value) => {
  const values = getField(object, FIELDS.vals);
  return isFunctionValue(values) ? (getEntry(values, key) ?? constants.bailVal) : undefined;
};

const setProperty = (object: Value, key: Value, value: Value) =>
  updateFunction(object, ["vals", key], 0, () => value);

const isStrictlyEqual = (left: Value, right: Value) => {
  const leftType = getType(left);
  if (leftType !== getType(right)) return false;
  if (leftType !== "number") return valuesEqual(left, right);
  const leftInt = getInt(left);
  const rightInt = getInt(right);
  return leftInt === undefined || rightInt === undefined ? undefined : leftInt === rightInt;
};

const hasElement = (list: Value[], element: Value) => {
  const sames = list.map((inner) => isStrictlyEqual(inner, element));
  return sames.includes(true) ? true : sames.includes(undefined) ? undefined : false;
};

const keepElements = (list: Value[], test: (element: Value) => boolean | undefined) => {
  const tests = list.map(test);
  return tests.includes(undefined) ? undefined : list.filter((_value, index) => tests[index]);
};

const createLiteralSet = (shapes: Shapes, elements: Value[] | undefined) =>
  elements && shapes.array(["lset", createTuple(elements)]);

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
  if (operator === "&") return toInt(shapes, left & right);
  if (operator === "|") return toInt(shapes, left | right);
  if (operator === "^") return toInt(shapes, left ^ right);
  if (operator === "<<") return toInt(shapes, left << right);
  if (operator === ">>") return toInt(shapes, left >> right);
  if (operator === ">>>") return toInt(shapes, left >>> right);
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

const getResults = (shapes: Shapes, elements: Value[], callback: OperatorValue) =>
  elements.map((element, index) => callback.call([element, createInt(shapes, index)]));

const getRelative = (value: Value, length: number, fallback: number) => {
  const type = getType(value);
  if (type === "undefined") return fallback;
  const int = getInt(value);
  if (int === undefined) return type === undefined || type === "number" ? undefined : -1;
  return int < 0 ? Math.max(length + int, 0) : Math.min(int, length);
};

const isOperator = (value: Value): value is OperatorValue =>
  typeof value === "object" && value.kind === "Operator";

const getValue = (argument: Value) => (isOperator(argument) ? undefined : argument);

const createDefine =
  (callReplaced: CallReplaced) =>
  (
    name: string,
    arity: number,
    innerEvaluate: (args: Value[], context: Context | undefined) => Value | undefined,
  ): Builtin => ({
    kind: "Builtin",
    name,
    arity,
    evaluate: (args, context) => innerEvaluate(args, context) ?? callReplaced(name, args, context),
    evaluateUnary: undefined,
    evaluateBinary: undefined,
  });

const isStringCharacter = (code: number) =>
  (code >= 32 && code <= 126) || code === 9 || code === 10 || code === 12 || code === 13;

const getDetached = (value: Value): Value =>
  typeof value === "object" && (value.kind === "Function" || value.kind === "LazyFunction")
    ? mapRange(value, getDetached)
    : value;

const getQualifiedAnswer = (
  expression: Expression,
  definitions: ReadonlyMap<string, unknown>,
): Expression => {
  const getName = (name: string) =>
    definitions.has(`${name}@ESRuntime`) ? `${name}@ESRuntime` : name;
  if (expression.kind === "Identifier") return { ...expression, name: getName(expression.name) };
  if (expression.kind === "Apply") {
    return {
      ...expression,
      operator: getName(expression.operator),
      args: expression.args.map((argument) => getQualifiedAnswer(argument, definitions)),
    };
  }
  if (expression.kind === "Tuple") {
    return {
      ...expression,
      elements: expression.elements.map((element) => getQualifiedAnswer(element, definitions)),
    };
  }
  if (expression.kind === "Record") {
    return {
      ...expression,
      fields: expression.fields.map((field) => ({
        ...field,
        value: getQualifiedAnswer(field.value, definitions),
      })),
    };
  }
  return expression;
};

const getAnswer = (text: string, definitions: ReadonlyMap<string, unknown>) => {
  const definition = parse(`---- MODULE HostAnswer ----\nAnswer == ${text}\n====`, "tlc")
    .definitions[0];
  if (definition?.kind !== "Operator")
    throw new TlaInvariantError("A host's answer must parse as an operator");
  return getQualifiedAnswer(definition.body, definitions);
};

interface NativeDomTables {
  readonly kinds: ReadonlyMap<string, readonly string[]>;
  readonly members: ReadonlyMap<string, ReadonlySet<string>>;
  readonly optional: ReadonlySet<string>;
}

const decodeStoredUnits = (
  givenCode: StoredCodeView,
  givenNode: number,
  environment: Environment,
): string | undefined => {
  let code = givenCode;
  let node = givenNode;
  for (;;) {
    const kind = code.kinds[node];
    if (kind === CODE_KINDS.Units) return code.texts[code.names[node]];
    if (
      kind === CODE_KINDS.Apply &&
      code.counts[node] === 1 &&
      code.texts[code.names[node]] === "StringUnits"
    ) {
      const argument = code.operands[code.firsts[node]];
      if (code.kinds[argument] === CODE_KINDS.String) return code.texts[code.names[argument]];
    }
    if (kind === CODE_KINDS.Tuple) {
      const count = code.counts[node];
      if (count === 0) return "";
      const first = code.firsts[node];
      const units: number[] = [];
      units.length = count;
      for (let index = 0; index < count; index++) {
        const element = code.operands[first + index];
        if (code.kinds[element] !== CODE_KINDS.Number) return undefined;
        const numeric = Number(code.texts[code.names[element]]);
        if (!Number.isInteger(numeric) || numeric < 0 || numeric > 0xffff) return undefined;
        units[index] = numeric;
      }
      return decodeCodeUnits(units);
    }
    if (kind === CODE_KINDS.Identifier) {
      const target = environment.definitions.get(`${code.texts[code.names[node]]}@ProgramCode`);
      if (target?.kind !== "Operator" || target.params.length !== 0) return undefined;
      const stored = getStoredBody(target);
      if (stored === undefined) return undefined;
      code = stored.stored.code;
      node = stored.stored.bodyNodes[stored.tree];
      continue;
    }
    return undefined;
  }
};

const readNativeDomTables = (environment: Environment): NativeDomTables | null => {
  const cacheKey = environment.programCodeCacheKey;
  const cached = getCachedDomTablesJson(cacheKey);
  if (cached !== undefined) {
    if (cached === null) return null;
    const kinds = new Map<string, readonly string[]>(cached.kinds);
    const members = new Map<string, ReadonlySet<string>>();
    for (let i = 0; i < cached.members.length; i++) {
      members.set(cached.members[i][0], new Set(cached.members[i][1]));
    }
    return { kinds, members, optional: new Set(cached.optional) };
  }
  const kindsDef = environment.definitions.get("HostDomKinds@ProgramCode");
  const membersDef = environment.definitions.get("HostDomMembers@ProgramCode");
  const optionalDef = environment.definitions.get("HostDomOptional@ProgramCode");
  if (
    kindsDef?.kind !== "Operator" ||
    membersDef?.kind !== "Operator" ||
    optionalDef?.kind !== "Operator"
  ) {
    return null;
  }
  const kindsLazy = getStoredBody(kindsDef);
  const membersLazy = getStoredBody(membersDef);
  const optionalLazy = getStoredBody(optionalDef);
  if (kindsLazy === undefined || membersLazy === undefined || optionalLazy === undefined) {
    return null;
  }
  const kinds = new Map<string, readonly string[]>();
  const kindsCode = kindsLazy.stored.code;
  const stack: number[] = [kindsLazy.stored.bodyNodes[kindsLazy.tree]];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) continue;
    if (kindsCode.kinds[node] !== CODE_KINDS.Apply) return null;
    const operator = kindsCode.texts[kindsCode.names[node]];
    const first = kindsCode.firsts[node];
    const count = kindsCode.counts[node];
    if (operator === "@@" && count === 2) {
      stack.push(kindsCode.operands[first + 1], kindsCode.operands[first]);
      continue;
    }
    if (operator !== ":>" || count !== 2) return null;
    const kindText = decodeStoredUnits(kindsCode, kindsCode.operands[first], environment);
    if (kindText === undefined) return null;
    const setNode = kindsCode.operands[first + 1];
    if (kindsCode.kinds[setNode] !== CODE_KINDS.SetEnumeration) return null;
    const setFirst = kindsCode.firsts[setNode];
    const setCount = kindsCode.counts[setNode];
    const owners: string[] = [];
    owners.length = setCount;
    for (let index = 0; index < setCount; index++) {
      const element = kindsCode.operands[setFirst + index];
      if (kindsCode.kinds[element] !== CODE_KINDS.String) return null;
      owners[index] = kindsCode.texts[kindsCode.names[element]];
    }
    kinds.set(kindText, owners);
  }
  const members = new Map<string, ReadonlySet<string>>();
  const membersCode = membersLazy.stored.code;
  const membersRoot = membersLazy.stored.bodyNodes[membersLazy.tree];
  if (membersCode.kinds[membersRoot] !== CODE_KINDS.Record) return null;
  const mFirst = membersCode.firsts[membersRoot];
  const mCount = membersCode.counts[membersRoot];
  for (let index = 0; index < mCount; index++) {
    const field = membersCode.operands[mFirst + index];
    const owner = membersCode.texts[membersCode.names[field]];
    const setNode = membersCode.operands[membersCode.firsts[field]];
    if (membersCode.kinds[setNode] !== CODE_KINDS.SetEnumeration) return null;
    const setFirst = membersCode.firsts[setNode];
    const setCount = membersCode.counts[setNode];
    const set = new Set<string>();
    for (let elemIndex = 0; elemIndex < setCount; elemIndex++) {
      const text = decodeStoredUnits(
        membersCode,
        membersCode.operands[setFirst + elemIndex],
        environment,
      );
      if (text === undefined) return null;
      set.add(text);
    }
    members.set(owner, set);
  }
  const optional = new Set<string>();
  const optionalCode = optionalLazy.stored.code;
  const optionalRoot = optionalLazy.stored.bodyNodes[optionalLazy.tree];
  if (optionalCode.kinds[optionalRoot] !== CODE_KINDS.SetEnumeration) return null;
  const oFirst = optionalCode.firsts[optionalRoot];
  const oCount = optionalCode.counts[optionalRoot];
  for (let index = 0; index < oCount; index++) {
    const text = decodeStoredUnits(
      optionalCode,
      optionalCode.operands[oFirst + index],
      environment,
    );
    if (text === undefined) return null;
    optional.add(text);
  }
  const result: NativeDomTables = { kinds, members, optional };
  if (cacheKey !== undefined) {
    const memberEntries: [string, string[]][] = [];
    for (const [owner, set] of members) memberEntries.push([owner, [...set]]);
    recordCachedDomTablesJson(cacheKey, {
      kinds: [...kinds],
      members: memberEntries,
      optional: [...optional],
    });
  }
  return result;
};

const decodeValueUnits = (value: Value | undefined): string | undefined => {
  if (value instanceof TextUnits) return value.text;
  const elements = value === undefined ? undefined : getSequenceElements(value);
  if (elements === undefined) return undefined;
  const length = elements.length;
  if (length === 0) return "";
  const units: number[] = [];
  units.length = length;
  for (let index = 0; index < length; index++) {
    const unit = elements[index];
    if (typeof unit !== "number" || !Number.isInteger(unit) || unit < 0 || unit > 0xffff) {
      return undefined;
    }
    units[index] = unit;
  }
  return decodeCodeUnits(units);
};

const getStringText = (value: Value) =>
  isFunctionValue(value) &&
  getField(value, FIELDS.type) === "string" &&
  getField(value, FIELDS.host) === undefined
    ? decodeValueUnits(getField(value, FIELDS.value))
    : undefined;

const getDynamicFunctionKey = (kind: Value, args: Value) => {
  const texts = getTuple(args)?.map(getStringText);
  return texts === undefined || !texts.every((text) => text !== undefined)
    ? undefined
    : createRecord([
        ["goal", kind],
        ["params", stringToUnits(texts.slice(0, -1).join(","))],
        ["body", stringToUnits(texts.at(-1) ?? "")],
      ]);
};

const createEvalStubs = (
  define: ReturnType<typeof createDefine>,
  prefix: string,
  spec: string,
): Builtin[] => [
  define(`${prefix}PerformEval`, 5, () => {
    throw new TlaEvalSourceError(
      `tla-ts can't run PerformEval, which ${spec} leaves out of JS.tla`,
      undefined,
    );
  }),
  define(`${prefix}CreateDynamicFunction`, 5, (args) => {
    throw new TlaEvalSourceError(
      `tla-ts can't run CreateDynamicFunction, which ${spec} leaves out of JS.tla`,
      getDynamicFunctionKey(args[3], args[4]),
    );
  }),
];

const createJsTlaProgramOperators = (
  callReplaced: CallReplaced,
  definitionNames: readonly string[],
  learner: HostLearner | undefined,
): Builtin[] => {
  const define = createDefine(callReplaced);
  const lowered = createLoweredEngine();
  let domTables: NativeDomTables | null | undefined;
  let isComparingLowered = false;
  const checkLowered = (
    name: string,
    args: Value[],
    context: Context | undefined,
    nativeResult: Value | undefined,
  ): Value | undefined => {
    if (nativeResult === undefined || !canonicalCounts.isDifferential) return nativeResult;
    if (isComparingLowered) return undefined;
    isComparingLowered = true;
    try {
      const expected = callReplaced(name, args, context);
      if (!valuesEqual(expected, nativeResult)) {
        throw new TlaEvaluationError(`${name}'s native result differs from its TLA+ definition's`);
      }
    } finally {
      isComparingLowered = false;
    }
    return nativeResult;
  };
  return [
    ...(IS_STEP_ENGINE_ON ? createStepEngineOperators(callReplaced, definitionNames) : []),
    {
      kind: "Builtin",
      name: "RunProgram",
      arity: 1,
      evaluate: (args, context) => {
        const runtime = context?.environment.runtime;
        try {
          const result = callReplaced("RunProgram", args, context);
          if (runtime !== undefined) reportLeftTask(runtime, MODULE_LOAD, undefined);
          return result;
        } finally {
          if (runtime !== undefined) runtime.leftTask = undefined;
        }
      },
      evaluateUnary: undefined,
      evaluateBinary: undefined,
      isReplacedBodyAnalyzed: true,
    },
    createTaskRun("OrderRunFrom", 2, callReplaced),
    define("StringUnits", 1, (args) => {
      const text = args[0];
      if (typeof text !== "string") return undefined;
      for (let index = 0; index < text.length; index++) {
        if (!isStringCharacter(text.charCodeAt(index))) return undefined;
      }
      return stringToUnits(text);
    }),
    define("CheckKept", 2, (args, context) => {
      const isKept = isCheckKept(args[0], args[1]);
      if (isKept === undefined || !canonicalCounts.isDifferential) return isKept;
      if (callReplaced("CheckKept", args, context) !== isKept) {
        throw new TlaEvaluationError(
          "CheckKept's native result differs from its TLA+ definition's",
        );
      }
      return isKept;
    }),
    define("BaseKept", 4, (args, context) => {
      if (isComparingLowered || context?.environment.callStack !== undefined) return undefined;
      return checkLowered(
        "BaseKept",
        args,
        context,
        isBaseKept(args[0], args[1], args[2], args[3]),
      );
    }),
    define("MaterializeValue", 2, (args, context) => {
      if (isComparingLowered) return undefined;
      return checkLowered(
        "MaterializeValue",
        args,
        context,
        lowered.materializeValue(args[0], args[1], context),
      );
    }),
    define("LowerValue", 3, (args, context) => {
      if (isComparingLowered) return undefined;
      return checkLowered(
        "LowerValue",
        args,
        context,
        lowered.lowerValue(args[0], args[1], args[2], context),
      );
    }),
    define("ModelState", 1, (args, context) => {
      if (isComparingLowered) return undefined;
      return checkLowered("ModelState", args, context, lowered.modelState(args[0], context));
    }),
    define("LowerModel", 1, (args, context) => {
      if (isComparingLowered) return undefined;
      return checkLowered("LowerModel", args, context, lowered.lowerModel(args[0], context));
    }),
    define("LearnEval", 2, (args) => {
      throw new TlaEvalSourceError(String(args[1]), getDetached(args[0]));
    }),
    define("ProgramHostLearn", 1, (args, context) => {
      const key = getDetached(args[0]);
      const text = learner?.answerHost(key);
      if (learner === undefined || text === undefined || context === undefined) return undefined;
      learner.keys.push(key);
      return evaluate(getAnswer(text, context.environment.definitions), context);
    }),
    define("ProgramHostDomOwners", 3, (args, context) => {
      if (isComparingLowered || context === undefined) return undefined;
      const key = args[2];
      if (
        !isFunctionValue(key) ||
        getField(key, FIELDS.type) !== "string" ||
        getField(key, FIELDS.host) !== undefined
      ) {
        return undefined;
      }
      if (domTables === undefined) domTables = readNativeDomTables(context.environment);
      if (domTables === null) return undefined;
      const kindText = decodeValueUnits(args[0]);
      const fallbackText = decodeValueUnits(args[1]);
      const keyText = decodeValueUnits(getField(key, FIELDS.value));
      if (kindText === undefined || fallbackText === undefined || keyText === undefined) {
        return undefined;
      }
      const owners =
        domTables.kinds.get(kindText) ??
        domTables.kinds.get(fallbackText) ??
        domTables.kinds.get("");
      if (owners === undefined) return undefined;
      const isOptional = domTables.optional.has(keyText);
      const found: Value[] = [];
      for (let index = 0; index < owners.length; index++) {
        const owner = owners[index];
        if (domTables.members.get(owner)?.has(keyText) === true) {
          found.push(
            createRecord([
              ["isOptional", isOptional],
              ["name", owner],
            ]),
          );
        }
      }
      return checkLowered("ProgramHostDomOwners", args, context, createSet(found));
    }),
    define("ProgramInstantiateCode", 3, (args, context) => {
      if (
        isComparingLowered ||
        context === undefined ||
        context.environment.callStack !== undefined
      ) {
        return undefined;
      }
      const target = resolveStoredDispatchOperator(
        context.environment,
        "ProgramInstantiateCode@ProgramCode",
        args,
        5,
      );
      if (target === undefined) return undefined;
      const sliced =
        target.params.length === args.length ? args : args.slice(0, target.params.length);
      return checkLowered(
        "ProgramInstantiateCode",
        args,
        context,
        callOperatorCode(target, context, sliced),
      );
    }),
    define("ProgramLoopIteration", 4, (args, context) => {
      if (
        isComparingLowered ||
        context === undefined ||
        context.environment.callStack !== undefined
      ) {
        return undefined;
      }
      const target = resolveStoredDispatchOperator(
        context.environment,
        "ProgramLoopIteration@ProgramCode",
        args,
        5,
      );
      if (target === undefined) return undefined;
      const sliced =
        target.params.length === args.length ? args : args.slice(0, target.params.length);
      return checkLowered(
        "ProgramLoopIteration",
        args,
        context,
        callOperatorCode(target, context, sliced),
      );
    }),
    ...createEvalStubs(define, "Stub", "this program's spec"),
    define("KeyedValues", 2, (args) => {
      const keys = getList(args[0]);
      const values = getList(args[1]);
      return keys === undefined || values === undefined
        ? undefined
        : createKeyedFunction(keys, values);
    }),
    define("SetToSeq", 1, (args) => {
      const set = args[0];
      return typeof set === "object" && set.kind === "Set" && isNormalizedSet(set)
        ? createTuple(set.elements)
        : undefined;
    }),
  ];
};

const PLAIN_BAIL = -INT_LIMIT;

const getPlainInt = (int: number) => (-INT_LIMIT < int && int < INT_LIMIT ? int : PLAIN_BAIL);

const isPlainFactor = (int: number) => -32768 < int && int < 32768;

const createPlainOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = (name: string, compute: (left: number, right: number) => number): Builtin => {
    const evaluateBinary = (left: Value, right: Value) =>
      typeof left !== "number" || typeof right !== "number"
        ? callReplaced(name, [left, right], undefined)
        : left === PLAIN_BAIL || right === PLAIN_BAIL
          ? PLAIN_BAIL
          : compute(left, right);
    return {
      kind: "Builtin",
      name,
      arity: 2,
      evaluate: (args) => evaluateBinary(args[0], args[1]),
      evaluateUnary: undefined,
      evaluateBinary,
    };
  };
  const defineRead = (name: string, read: (element: Value) => Value): Builtin => {
    const evaluateBinary = (list: Value, index: Value) => {
      const elements = getTuple(list);
      if (elements === undefined || typeof index !== "number") {
        return callReplaced(name, [list, index], undefined);
      }
      return index < 0 || index >= elements.length ? PLAIN_BAIL : read(elements[index]);
    };
    return {
      kind: "Builtin",
      name,
      arity: 2,
      evaluate: (args) => evaluateBinary(args[0], args[1]),
      evaluateUnary: undefined,
      evaluateBinary,
    };
  };
  return [
    define("PlainAdd", (left, right) => getPlainInt(left + right)),
    define("PlainSub", (left, right) => getPlainInt(left - right)),
    define("PlainMul", (left, right) =>
      isPlainFactor(left) &&
      isPlainFactor(right) &&
      !((left === 0 || right === 0) && (left < 0 || right < 0))
        ? left * right
        : PLAIN_BAIL,
    ),
    define("PlainMod", (left, right) => (left < 0 || right <= 0 ? PLAIN_BAIL : left % right)),
    define("PlainFloorDiv", (left, right) => (right <= 0 ? PLAIN_BAIL : Math.floor(left / right))),
    define("PlainEqual", (left, right) => (left === right ? 1 : 0)),
    define("PlainLt", (left, right) => (left < right ? 1 : 0)),
    define("PlainLe", (left, right) => (left <= right ? 1 : 0)),
    define("PlainGt", (left, right) => (left > right ? 1 : 0)),
    define("PlainGe", (left, right) => (left >= right ? 1 : 0)),
    define("PlainAnd", (left, right) => getPlainInt(left & right)),
    define("PlainOr", (left, right) => getPlainInt(left | right)),
    define("PlainXor", (left, right) => getPlainInt(left ^ right)),
    define("PlainShiftLeft", (left, right) => getPlainInt(left << right)),
    define("PlainShiftRight", (left, right) => getPlainInt(left >> right)),
    define("PlainShiftRightZero", (left, right) => getPlainInt(left >>> right)),
    defineRead("PlainElement", (element) => getInt(element) ?? PLAIN_BAIL),
    defineRead("PlainEntry", (element) => element),
  ];
};

const createJsTlaNativeOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  const nc = createNativeConstants(shapes);
  const lengthUnits = stringToUnits("length");
  const sizeUnits = stringToUnits("size");
  const undefinedValue = nc.undefinedVal;
  const typeofStrings = {
    undefined: shapes.value(["string", stringToUnits("undefined")]),
    boolean: shapes.value(["string", stringToUnits("boolean")]),
    number: shapes.value(["string", stringToUnits("number")]),
    string: shapes.value(["string", stringToUnits("string")]),
    bigint: shapes.value(["string", stringToUnits("bigint")]),
    object: shapes.value(["string", stringToUnits("object")]),
  };
  const objectKeyOrder = new WeakMap<
    FunctionValue,
    { domain: Value[]; perm: number[]; isIdentity: boolean } | null
  >();
  const getObjectKeyOrder = (keysTuple: FunctionValue, keys: Value[]) => {
    const cached = objectKeyOrder.get(keysTuple);
    if (cached !== undefined) return cached;
    const indices = keys.map((_k, idx) => idx);
    const probe = createKeyedFunction(keys, indices);
    if (probe === undefined || probe.domain.length !== keys.length) {
      objectKeyOrder.set(keysTuple, null);
      return null;
    }
    const perm = probe.range as number[];
    let isIdentity = true;
    for (let i = 0; i < perm.length; i++) {
      if (perm[i] !== i) {
        isIdentity = false;
        break;
      }
    }
    const entry = { domain: probe.domain, perm, isIdentity };
    objectKeyOrder.set(keysTuple, entry);
    return entry;
  };
  const getCompareSign = (value: Value): number | undefined => {
    const type = getType(value);
    if (type === undefined) return undefined;
    if (type !== "number") return 2;
    const numVal = getField(value, FIELDS.value);
    const kind = getField(numVal, FIELDS.k);
    if (kind === "int") {
      const i = getField(numVal, FIELDS.i);
      if (typeof i !== "number") return undefined;
      return i < 0 ? -1 : i > 0 ? 1 : 0;
    }
    const num = getNumber(numVal);
    if (num === undefined) return undefined;
    if (Number.isNaN(num)) return 3;
    return num < 0 ? -1 : num > 0 ? 1 : 0;
  };
  const defineValues = (
    name: string,
    arity: number,
    innerEvaluate: (args: Value[]) => Value | undefined,
  ) =>
    define(name, arity, (args) => {
      if (arity === 1) {
        if (isOperator(args[0])) return undefined;
      } else if (arity === 2) {
        if (isOperator(args[0]) || isOperator(args[1])) return undefined;
      } else if (arity === 3) {
        if (isOperator(args[0]) || isOperator(args[1]) || isOperator(args[2])) return undefined;
      } else if (args.some(isOperator)) {
        return undefined;
      }
      return innerEvaluate(args);
    });
  const fastResults = (elements: Value[], callback: OperatorValue): Value[] => {
    const len = elements.length;
    const out = new Array<Value>(len);
    for (let i = 0; i < len; i++) {
      out[i] = callback.call([elements[i], getFastInt(nc, i) ?? createInt(shapes, i)]);
    }
    return out;
  };
  const fastArray = (elements: Value[]): Value | undefined => {
    const len = elements.length;
    if (len === 0) return nc.emptyArrayVal;
    for (let i = 0; i < len; i++) {
      const type = getType(elements[i]);
      if (type === undefined) return undefined;
      if (type === "bail") return nc.bailVal;
    }
    return shapes.array(["larray", createTuple(elements)]);
  };
  const defineStop = (
    name: string,
    isStopTruthy: boolean,
    missing: Value,
    getFound: (elements: Value[], index: number) => Value,
  ) =>
    define(name, 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      const type = getType(args[0]);
      if (type !== "larray") return type === undefined ? undefined : nc.bailVal;
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      for (let index = 0; index < elements.length; index++) {
        const result = callback.call([
          elements[index],
          getFastInt(nc, index) ?? createInt(shapes, index),
        ]);
        if (getType(result) === "bail") return nc.bailVal;
        const truth = getTruthy(result);
        if (truth === undefined) return undefined;
        if (truth === isStopTruthy) return getFound(elements, index);
      }
      return missing;
    });
  return [
    defineValues("IsLComposite", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : isCompositeType(type);
    }),
    defineValues("LIsPrimitive", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : isPrimitiveType(type);
    }),
    defineValues("LNumber", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : type === "number";
    }),
    defineValues("LOwn", 1, (args) => {
      const type = getType(args[0]);
      return type === undefined ? undefined : isCompositeType(type) ? nc.bailVal : args[0];
    }),
    defineValues("LTruthy", 1, (args) => getTruthy(args[0])),
    defineValues("LNot", 1, (args) => {
      if (getType(args[0]) === "bail") return args[0];
      const truth = getTruthy(args[0]);
      return truth === undefined ? undefined : truth ? nc.falseVal : nc.trueVal;
    }),
    defineValues("LValue", 1, (args) => {
      const type = getType(args[0]);
      return type === "bail"
        ? args[0]
        : type === undefined
          ? undefined
          : getField(args[0], FIELDS.v);
    }),
    defineValues("LGet", 2, (args) => {
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      if (type === "lobject") return getProperty(nc, args[0], args[1]);
      if (type === "string") return undefined;
      const key = args[1];
      let length = -1;
      if (type === "larray") {
        if (
          key === lengthUnits ||
          (key instanceof TextUnits ? key.text === "length" : valuesEqual(key, lengthUnits))
        ) {
          length = getList(getField(args[0], FIELDS.elems))?.length ?? -2;
        }
      } else if (type === "lset") {
        if (
          key === sizeUnits ||
          (key instanceof TextUnits ? key.text === "size" : valuesEqual(key, sizeUnits))
        ) {
          length = getList(getField(args[0], FIELDS.elems))?.length ?? -2;
        }
      } else if (type === "lmap") {
        if (
          key === sizeUnits ||
          (key instanceof TextUnits ? key.text === "size" : valuesEqual(key, sizeUnits))
        ) {
          length = getList(getField(args[0], FIELDS.keys))?.length ?? -2;
        }
      }
      return length === -2 ? undefined : length === -1 ? nc.bailVal : getFastInt(nc, length);
    }),
    defineValues("LIsIndex", 3, (args) => {
      if (getType(args[1]) !== "number") return getType(args[1]) === undefined ? undefined : false;
      const number = getField(args[1], FIELDS.value);
      const kind = getField(number, FIELDS.k);
      if (kind !== "int") return kind === undefined ? undefined : false;
      const int = getField(number, FIELDS.i);
      return typeof int === "number" && typeof args[2] === "number"
        ? int >= 0 && int < args[2]
        : undefined;
    }),
    defineValues("LIndex", 2, (args) => {
      const type = getType(args[0]);
      if (type === "larray") {
        const elements = getList(getField(args[0], FIELDS.elems));
        const int = getInt(args[1]);
        if (elements !== undefined && int !== undefined && int >= 0 && int < elements.length) {
          return elements[int];
        }
        return getType(args[1]) === undefined || elements === undefined ? undefined : nc.bailVal;
      }
      if (type === "lobject" && getType(args[1]) === "string") {
        const key = getField(args[1], FIELDS.value);
        return key === undefined ? undefined : getProperty(nc, args[0], key);
      }
      const keyType = getType(args[1]);
      if (type === "lmap" && keyType === "lkey") return undefined;
      if (type === "lobject" && keyType === "number") return undefined;
      return type === undefined || getType(args[1]) === undefined ? undefined : nc.bailVal;
    }),
    defineValues("LRead", 3, (args) => {
      const type = getType(args[0]);
      if (type === "lobject" && getType(args[1]) === "string") {
        const values = getField(args[0], FIELDS.vals);
        const key = getField(args[1], FIELDS.value);
        return key !== undefined && isFunctionValue(values) ? getEntry(values, key) : undefined;
      }
      if (type !== "larray") return undefined;
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      const int = getInt(args[1]);
      return int === undefined ? undefined : elements[int];
    }),
    defineValues("LArith", 3, (args) => {
      const left = getInt(args[1]);
      const right = getInt(args[2]);
      if (left !== undefined && right !== undefined) {
        const op = args[0];
        if (op === "+") return getFastInt(nc, left + right);
        if (op === "-") return getFastInt(nc, left - right);
        return getArithmetic(shapes, op, left, right);
      }
      const leftType = getType(args[1]);
      const rightType = getType(args[2]);
      if (leftType === undefined || rightType === undefined) return undefined;
      if (leftType === "number" && rightType === "number") return undefined;
      return args[0] === "+" &&
        (leftType === "string" || rightType === "string") &&
        isPrimitiveType(leftType) &&
        isPrimitiveType(rightType)
        ? undefined
        : nc.bailVal;
    }),
    defineValues("LRelation", 3, (args) => {
      const left = getInt(args[1]);
      const right = getInt(args[2]);
      if (left !== undefined && right !== undefined) {
        const relation = getRelation(args[0], left, right);
        return relation === undefined ? undefined : relation ? nc.trueVal : nc.falseVal;
      }
      const leftType = getType(args[1]);
      const rightType = getType(args[2]);
      if (leftType === undefined || rightType === undefined) return undefined;
      return leftType === rightType && (leftType === "number" || leftType === "string")
        ? undefined
        : nc.bailVal;
    }),
    defineValues("LStrict", 2, (args) => {
      const leftType = getType(args[0]);
      const rightType = getType(args[1]);
      if (leftType === undefined || rightType === undefined) return undefined;
      if (isPrimitiveType(leftType) && isPrimitiveType(rightType)) {
        if (leftType !== rightType) return nc.falseVal;
        if (leftType === "number") {
          const leftInt = getInt(args[0]);
          const rightInt = getInt(args[1]);
          return leftInt === undefined || rightInt === undefined
            ? undefined
            : leftInt === rightInt
              ? nc.trueVal
              : nc.falseVal;
        }
        if (args[0] === args[1]) return nc.trueVal;
        return valuesEqual(args[0], args[1]) ? nc.trueVal : nc.falseVal;
      }
      if (leftType === "object" && rightType === "object") {
        return valuesEqual(args[0], args[1]) ? nc.trueVal : nc.falseVal;
      }
      return (isPrimitiveType(leftType) &&
        (rightType === "object" || isCompositeType(rightType))) ||
        ((leftType === "object" || isCompositeType(leftType)) && isPrimitiveType(rightType))
        ? nc.falseVal
        : nc.bailVal;
    }),
    defineValues("LPut", 3, (args) => {
      const objType = getType(args[0]);
      const valType = getType(args[2]);
      if (objType === undefined || valType === undefined) return undefined;
      if (objType !== "lobject" || valType === "bail") return nc.bailVal;
      const values = getField(args[0], FIELDS.vals);
      if (!isFunctionValue(values)) return undefined;
      if (hasKey(values, args[1])) return setProperty(args[0], args[1], args[2]);
      if (isArrayIndexUnitsValue(args[1]) !== false) return undefined;
      const keys = getList(getField(args[0], FIELDS.keys));
      if (keys === undefined) return undefined;
      const added = createKeyedFunction([args[1]], [args[2]]);
      if (added === undefined) return undefined;
      const newKeys = createTuple([...keys, args[1]]);
      const newVals = combineFunctions(values, added);
      return shapes.object(["lobject", newKeys, newVals]);
    }),
    defineValues("LObject", 2, (args) => {
      const keysArg = args[0];
      const keys = getList(keysArg);
      const values = getList(args[1]);
      if (keys === undefined || values === undefined) return undefined;
      if (keys.length !== values.length) return nc.bailVal;
      for (let i = 0; i < values.length; i++) {
        const type = getType(values[i]);
        if (type === undefined) return undefined;
        if (type === "bail") return nc.bailVal;
      }
      if (keys.length === 0) {
        return shapes.object(["lobject", keysArg, nc.emptyTupleVal]);
      }
      if (isFunctionValue(keysArg)) {
        const order = getObjectKeyOrder(keysArg, keys);
        if (order === null) return undefined;
        if (order.isIdentity) {
          return shapes.object(["lobject", keysArg, createSortedFunction(order.domain, values)]);
        }
        const perm = order.perm;
        const len = perm.length;
        const sortedRange = new Array<Value>(len);
        for (let i = 0; i < len; i++) sortedRange[i] = values[perm[i]];
        return shapes.object(["lobject", keysArg, createSortedFunction(order.domain, sortedRange)]);
      }
      const mapped = createKeyedFunction(keys, values);
      if (mapped === undefined || mapped.domain.length !== keys.length) return undefined;
      return shapes.object(["lobject", keysArg, mapped]);
    }),
    defineValues("LAssign", 3, (args) => {
      const valueType = getType(args[2]);
      if (valueType === undefined) return undefined;
      if (valueType === "bail") return nc.bailVal;
      const type = getType(args[0]);
      if (type === "lobject" && getType(args[1]) === "string") {
        const key = getField(args[1], FIELDS.value);
        const values = getField(args[0], FIELDS.vals);
        return key !== undefined && isFunctionValue(values) && hasKey(values, key)
          ? setProperty(args[0], key, args[2])
          : undefined;
      }
      if (type === "larray") {
        const elements = getList(getField(args[0], FIELDS.elems));
        const int = getInt(args[1]);
        return elements !== undefined && int !== undefined && int >= 0 && int < elements.length
          ? updateFunction(args[0], ["elems", int + 1], 0, () => args[2])
          : undefined;
      }
      return undefined;
    }),
    defineValues("LArray", 1, (args) => {
      const elements = getList(args[0]);
      if (elements === undefined) return undefined;
      const len = elements.length;
      if (len === 0) return nc.emptyArrayVal;
      for (let i = 0; i < len; i++) {
        const type = getType(elements[i]);
        if (type === undefined) return undefined;
        if (type === "bail") return nc.bailVal;
      }
      return shapes.array(["larray", args[0]]);
    }),
    defineValues("LExtreme", 2, (args) => {
      const elements = getList(args[1]);
      if (elements === undefined || elements.length === 0) return undefined;
      const isMinimum = args[0] === "min";
      let extreme = isMinimum ? Infinity : -Infinity;
      for (let index = 0; index < elements.length; index++) {
        const int = getInt(elements[index]);
        if (int === undefined) return undefined;
        if (isMinimum ? int < extreme : int > extreme) extreme = int;
      }
      return createInt(shapes, extreme);
    }),
    defineValues("LSlice", 3, (args) => {
      const type = getType(args[0]);
      if (type === "string") return undefined;
      if (type !== "larray") return type === undefined ? undefined : nc.bailVal;
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      const start = getRelative(args[1], elements.length, 0);
      const end = getRelative(args[2], elements.length, elements.length);
      if (start === undefined || end === undefined) return undefined;
      return start < 0 || end < 0
        ? nc.bailVal
        : fastArray(elements.slice(start, Math.max(end, start)));
    }),
    define("LResults", 2, (args) => {
      const elements = isOperator(args[0]) ? undefined : getList(args[0]);
      return elements === undefined || !isOperator(args[1])
        ? undefined
        : createTuple(fastResults(elements, args[1]));
    }),
    defineStop("LEvery", false, nc.trueVal, () => nc.falseVal),
    defineStop("LSome", true, nc.falseVal, () => nc.trueVal),
    defineStop("LFind", true, nc.undefinedVal, (elements, index) => elements[index]),
    defineStop("LFindIndex", true, createInt(shapes, -1), (_elements, index) =>
      createInt(shapes, index),
    ),
    define("LMap", 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      const type = getType(args[0]);
      if (type !== "larray") return type === undefined ? undefined : nc.bailVal;
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      return fastArray(fastResults(elements, callback));
    }),
    defineValues("LSetMethod", 3, (args) => {
      const receiverType = getType(args[0]);
      const otherType = getType(args[2]);
      if (receiverType === undefined || otherType === undefined) return undefined;
      if (receiverType !== "lset" || otherType !== "lset") return createBail(shapes);
      const left = getList(getField(args[0], FIELDS.elems));
      const right = getList(getField(args[2], FIELDS.elems));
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
          return createLiteralSet(shapes, kept && [...left, ...kept]);
        }
        case "intersection":
          return createLiteralSet(
            shapes,
            left.length <= right.length
              ? keepElements(left, isIn(right))
              : keepElements(right, isIn(left)),
          );
        case "difference":
          return createLiteralSet(shapes, keepElements(left, isOut(right)));
        case "symmetricDifference": {
          const leftKept = keepElements(left, isOut(right));
          const rightKept = keepElements(right, isOut(left));
          return createLiteralSet(shapes, leftKept && rightKept && [...leftKept, ...rightKept]);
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
    defineValues("LTypeOf", 1, (args) => {
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      if (type === "undefined") return typeofStrings.undefined;
      if (type === "boolean") return typeofStrings.boolean;
      if (type === "number") return typeofStrings.number;
      if (type === "string") return typeofStrings.string;
      if (type === "bigint") return typeofStrings.bigint;
      if (type === "null" || COMPOSITES.has(type)) return typeofStrings.object;
      return createBail(shapes);
    }),
    defineValues("LIncrement", 2, (args) => {
      const left = getInt(args[0]);
      const delta = args[1];
      if (left !== undefined && typeof delta === "number" && Number.isInteger(delta)) {
        return getFastInt(nc, left + delta);
      }
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      return type === "number" ? undefined : nc.bailVal;
    }),
    defineValues("LSpreadElems", 1, (args) => {
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      if (type === "lmap") return undefined;
      if (type !== "larray" && type !== "lset") return nc.bailTupleVal;
      const elems = getField(args[0], FIELDS.elems);
      const list = getList(elems);
      if (list === undefined) return undefined;
      for (let i = 0; i < list.length; i++) {
        const elemType = getType(list[i]);
        if (elemType === undefined) return undefined;
        if (isCompositeType(elemType)) return nc.bailTupleVal;
      }
      return elems;
    }),
    defineValues("LSpreadElemsOwned", 1, (args) => {
      const type = getType(args[0]);
      if (type === undefined) return undefined;
      if (type === "lmap") return undefined;
      if (type !== "larray" && type !== "lset") return nc.bailTupleVal;
      const elems = getField(args[0], FIELDS.elems);
      return getList(elems) === undefined ? undefined : elems;
    }),
    define("LSortBy", 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      const type = getType(args[0]);
      if (type !== "larray") return type === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      const defined: Value[] = [];
      let undefinedCount = 0;
      for (let i = 0; i < elements.length; i++) {
        const element = elements[i];
        if (valuesEqual(element, undefinedValue)) undefinedCount++;
        else defined.push(element);
      }
      const n = defined.length;
      if (n < 2) {
        if (undefinedCount === 0) return createArray(shapes, defined);
        const out = defined.slice();
        for (let i = 0; i < undefinedCount; i++) out.push(undefinedValue);
        return createArray(shapes, out);
      }
      const w = defined.slice();
      for (let start = 1; start < n; start++) {
        const pivot = w[start];
        let left = 0;
        let right = start;
        while (left < right) {
          const mid = left + ((right - left) >> 1);
          const sign = getCompareSign(callback.call([pivot, w[mid]]));
          if (sign === undefined) return undefined;
          if (sign === 2) return createBail(shapes);
          if (sign === -1) right = mid;
          else left = mid + 1;
        }
        for (let j = start; j > left; j--) w[j] = w[j - 1];
        w[left] = pivot;
      }
      if (n >= 8) {
        const blocks: number[] = [0];
        for (let i = 0; i < n; i++) {
          const diag = getCompareSign(callback.call([w[i], w[i]]));
          if (diag === undefined) return undefined;
          if (diag !== 0) return createBail(shapes);
        }
        for (let i = 0; i < n - 1; i++) {
          const adj = getCompareSign(callback.call([w[i], w[i + 1]]));
          const rev = getCompareSign(callback.call([w[i + 1], w[i]]));
          if (adj === undefined || rev === undefined) return undefined;
          if ((adj !== 0 && adj !== -1) || rev !== -adj) return createBail(shapes);
          blocks.push(blocks[i] + (adj === -1 ? 1 : 0));
        }
        for (let i = 0; i < n; i++) {
          for (let j = i + 2; j < n; j++) {
            const fwd = getCompareSign(callback.call([w[i], w[j]]));
            const rev = getCompareSign(callback.call([w[j], w[i]]));
            if (fwd === undefined || rev === undefined) return undefined;
            if (blocks[i] === blocks[j]) {
              if (fwd !== 0 || rev !== 0) return createBail(shapes);
            } else if (fwd !== -1 || rev !== 1) {
              return createBail(shapes);
            }
          }
        }
      }
      if (undefinedCount > 0) {
        for (let i = 0; i < undefinedCount; i++) w.push(undefinedValue);
      }
      return createArray(shapes, w);
    }),
    define("LFilter", 2, (args) => {
      const callback = args[1];
      if (isOperator(args[0]) || !isOperator(callback)) return undefined;
      if (getType(args[0]) !== "larray")
        return getType(args[0]) === undefined ? undefined : createBail(shapes);
      const elements = getList(getField(args[0], FIELDS.elems));
      if (elements === undefined) return undefined;
      const results = getResults(shapes, elements, callback);
      if (results.some((result) => getType(result) === "bail")) return createBail(shapes);
      const truths = results.map(getTruthy);
      return truths.some((truth) => truth === undefined)
        ? undefined
        : createArray(
            shapes,
            elements.filter((_value, index) => truths[index]),
          );
    }),
  ];
};

const PLUS = 43;
const MINUS = 45;

const BN_BASE = 32768;
const MAX_MANTISSA = 2 ** 53;

const getMantissa = (limbs: Value[]) => {
  if (limbs.length === 0 || limbs.at(-1) === 0) return undefined;
  let total = 0;
  for (let index = limbs.length - 1; index >= 0; index--) {
    const limb = limbs[index];
    if (typeof limb !== "number" || !Number.isInteger(limb) || limb < 0 || limb >= BN_BASE) {
      return undefined;
    }
    total = total * BN_BASE + limb;
  }
  return total;
};

const getBitLength = (integer: number) =>
  integer < 2 ** 32 ? 32 - Math.clz32(integer) : 64 - Math.clz32(Math.floor(integer / 2 ** 32));

interface Finite {
  isNegative: boolean;
  mantissa: number;
  exponent: number;
}

const getFinite = (value: Value | undefined): Finite | undefined => {
  const kind = getField(value, FIELDS.k);
  const isNegative = getField(value, FIELDS.neg);
  const integer = getField(value, FIELDS.i);
  const limbs = getList(getField(value, FIELDS.m));
  const exponent = getField(value, FIELDS.e);
  if (typeof isNegative !== "boolean" || limbs === undefined || typeof exponent !== "number") {
    return undefined;
  }
  if (kind === "int") {
    if (typeof integer !== "number" || !Number.isInteger(integer) || integer === 0)
      return undefined;
    if (Math.abs(integer) >= INT_LIMIT || isNegative !== integer < 0) return undefined;
    if (limbs.length > 0 || exponent !== 0) return undefined;
    const magnitude = Math.abs(integer);
    const zeros = 31 - Math.clz32(magnitude & -magnitude);
    return { isNegative, mantissa: magnitude / 2 ** zeros, exponent: zeros };
  }
  const mantissa = getMantissa(limbs);
  if (kind !== "fin" || integer !== 0 || mantissa === undefined || mantissa % 2 === 0) {
    return undefined;
  }
  if (!Number.isInteger(exponent) || mantissa > MAX_MANTISSA || exponent < -1074) return undefined;
  if (exponent + getBitLength(mantissa) > 1024) return undefined;
  if (exponent >= 0 && exponent + getBitLength(mantissa) <= 30) return undefined;
  return { isNegative, mantissa, exponent };
};

const getDouble = (finite: Finite) =>
  (finite.isNegative ? -1 : 1) * finite.mantissa * 2 ** finite.exponent;

const getDoubleValue = (value: Value | undefined) => {
  const kind = getField(value, FIELDS.k);
  if ((kind !== "int" && kind !== "nzero") || getField(value, FIELDS.i) !== 0) {
    const finite = getFinite(value);
    return finite === undefined ? undefined : getDouble(finite);
  }
  const isNegative = getField(value, FIELDS.neg);
  const isZero =
    isNegative === (kind === "nzero") &&
    getList(getField(value, FIELDS.m))?.length === 0 &&
    getField(value, FIELDS.e) === 0;
  return isZero ? (isNegative ? -0 : 0) : undefined;
};

const createNumberRecord = (shapes: Shapes, value: number) => {
  if (!Number.isFinite(value)) return undefined;
  if (Object.is(value, -0)) return shapes.number(["nzero", true, 0, createTuple([]), 0]);
  if (Number.isInteger(value) && Math.abs(value) < INT_LIMIT) {
    return shapes.number(["int", value < 0, value, createTuple([]), 0]);
  }
  let mantissa = Math.abs(value);
  let exponent = 0;
  while (!Number.isInteger(mantissa)) {
    mantissa *= 2;
    exponent--;
  }
  while (mantissa % 2 === 0) {
    mantissa /= 2;
    exponent++;
  }
  const limbs: Value[] = [];
  for (let rest = mantissa; rest > 0; rest = Math.floor(rest / BN_BASE)) limbs.push(rest % BN_BASE);
  return shapes.number(["fin", value < 0, 0, createTuple(limbs), exponent]);
};

const defineFinite = (
  define: ReturnType<typeof createDefine>,
  shapes: Shapes,
  name: string,
  compute: (left: number, right: number) => number,
) =>
  define(name, 2, (args) => {
    const left = getDoubleValue(getValue(args[0]));
    const right = getDoubleValue(getValue(args[1]));
    return left === undefined || right === undefined
      ? undefined
      : createNumberRecord(shapes, compute(left, right));
  });

const getPower = (base: Finite, power: number) => {
  const mantissa = BigInt(base.mantissa) ** BigInt(power);
  const exponent = base.exponent * power;
  if (mantissa > BigInt(MAX_MANTISSA) || exponent < -1074 || exponent > 1023) return undefined;
  return getDouble({
    isNegative: base.isNegative && power % 2 === 1,
    mantissa: Number(mantissa),
    exponent,
  });
};

const getSmallInt = (value: Value | undefined) => {
  const kind = getField(value, FIELDS.k);
  if (kind === "nzero") return 0;
  const integer = getField(value, FIELDS.i);
  return kind === "int" && typeof integer === "number" ? integer : undefined;
};

const getNumber = (value: Value | undefined) => {
  const kind = getField(value, FIELDS.k);
  if (kind === "int") return getSmallInt(value);
  if (kind === "nzero") return -0;
  if (kind === "nan") return Number.NaN;
  if (kind === "inf") return getField(value, FIELDS.neg) === true ? -Infinity : Infinity;
  const finite = getFinite(value);
  return finite === undefined ? undefined : getDouble(finite);
};

const BITWISE = new Map<Value, (left: number, right: number) => number>([
  ["and", (left, right) => left & right],
  ["or", (left, right) => left | right],
  ["xor", (left, right) => left ^ right],
]);

const createEsNumberOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  const zero = shapes.number(["int", false, 0, createTuple([]), 0]);
  const fromInteger = (value: number) => (value === 0 ? zero : createNumberRecord(shapes, value));
  const defineInt32 = (name: string, compute: (left: number, right: number) => number) =>
    define(name, 2, (args) => {
      const left = getNumber(getValue(args[0]));
      const right = getNumber(getValue(args[1]));
      return left === undefined || right === undefined
        ? undefined
        : fromInteger(compute(left, right));
    });
  return [
    define("NumBitwise", 3, (args) => {
      const operator = BITWISE.get(args[0]);
      const left = getNumber(getValue(args[1]));
      const right = getNumber(getValue(args[2]));
      return operator === undefined || left === undefined || right === undefined
        ? undefined
        : fromInteger(operator(left, right));
    }),
    defineInt32("NumLeftShift", (left, right) => left << right),
    defineInt32("NumSignedRightShift", (left, right) => left >> right),
    defineInt32("NumUnsignedRightShift", (left, right) => left >>> right),
    defineInt32("MathImul", (left, right) => Math.imul(left, right)),
    define("NumToString", 1, (args) => {
      const integer = getSmallInt(getValue(args[0]));
      return integer === undefined ? undefined : stringToUnits(String(integer));
    }),
    define("StrToNum", 1, (args) => {
      const units = getList(getValue(args[0]));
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
    defineFinite(define, shapes, "NumSubtract", (left, right) => left - right),
    defineFinite(define, shapes, "NumMultiply", (left, right) => left * right),
    defineFinite(define, shapes, "NumDivide", (left, right) => left / right),
    defineFinite(define, shapes, "NumRemainder", (left, right) => left % right),
    define("NumExponentiate", 2, (args) => {
      const base = getFinite(getValue(args[0]));
      const power = getField(getValue(args[1]), FIELDS.i);
      if (base === undefined) return undefined;
      if (getField(getValue(args[1]), FIELDS.k) === "fin") {
        const fraction = getFinite(getValue(args[1]));
        if (fraction === undefined || Number.isInteger(getDouble(fraction)) || base.isNegative) {
          return undefined;
        }
        const result = getFractionalPower(base, fraction);
        return result === undefined ? undefined : createNumberRecord(shapes, result);
      }
      if (getField(getValue(args[1]), FIELDS.k) !== "int") return undefined;
      if (typeof power !== "number" || power < 1 || power > 2200) return undefined;
      const isInt = getField(getValue(args[0]), FIELDS.k) === "int";
      const bitLength = getBitLength(base.mantissa) + (isInt ? base.exponent : 0);
      if (power * bitLength > 2200) return undefined;
      const result = getPower(base, power);
      return result === undefined ? undefined : createNumberRecord(shapes, result);
    }),
    define("MathFloor", 1, (args) => {
      const value = getFinite(getValue(args[0]));
      return value === undefined || value.exponent >= 0
        ? undefined
        : createNumberRecord(shapes, Math.floor(getDouble(value)));
    }),
    define("MathSqrt", 1, (args) => {
      const value = getFinite(getValue(args[0]));
      return value === undefined || value.isNegative
        ? undefined
        : createNumberRecord(shapes, Math.sqrt(getDouble(value)));
    }),
    define("NumCompare", 2, (args) => {
      const left = getNumber(getValue(args[0]));
      const right = getNumber(getValue(args[1]));
      if (left === undefined || right === undefined) return undefined;
      if (Number.isNaN(left) || Number.isNaN(right)) return undefined;
      return left < right ? -1 : left > right ? 1 : 0;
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
  const limbs = getList(value);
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

const MOST_COLUMN_PRODUCTS = 16_384;

const createEsBigNatOperators = (callReplaced: CallReplaced): Builtin[] => {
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

const HEAP_PAGE_SIZE = 256;
const NAMED_BUCKET = -1;
const INDEX_LIMIT = [52, 50, 57, 52, 57, 54, 55, 50, 57, 53];

const isBelowIndexLimit = (units: number[]) => {
  if (units.length !== INDEX_LIMIT.length) return units.length < INDEX_LIMIT.length;
  const index = units.findIndex((unit, position) => unit !== INDEX_LIMIT[position]);
  return index !== -1 && units[index] < INDEX_LIMIT[index];
};

const isIntegers = (values: Value[]): values is number[] =>
  values.every((value) => typeof value === "number");

const getIndexUnits = (key: Value | undefined) => {
  const type = getType(key);
  if (type === undefined) return undefined;
  if (type !== "string") return [];
  const units = getList(getField(key, FIELDS.value));
  if (units === undefined || !isIntegers(units)) return undefined;
  return units.length > 0 &&
    units.every((unit) => unit >= 48 && unit <= 57) &&
    (units.length === 1 || units[0] !== 48) &&
    isBelowIndexLimit(units)
    ? units
    : [];
};

const NUMBER_STRING_UNITS = new Set([
  ...Array.from({ length: 10 }, (_value, index) => 48 + index),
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

const getCanonicalInteger = (units: number[]) => {
  const isNegative = units[0] === MINUS;
  const digits = isNegative ? units.slice(1) : units;
  if (digits.length === 0 || digits.length > 10 || digits[0] === 48) return undefined;
  if (!digits.every((unit) => unit >= 48 && unit <= 57)) return undefined;
  const value = digits.reduce((total, unit) => total * 10 + unit - 48, 0);
  if (value >= INT_LIMIT) return undefined;
  return isNegative ? -value : value;
};

const getBucket = (units: number[]) =>
  units.length === 0
    ? NAMED_BUCKET
    : units.length <= 2
      ? 0
      : units.slice(0, -2).reduce((value, unit) => value * 10 + unit - 48, 0);

const getConstant = (context: Context | undefined, name: string) =>
  context?.environment.constants.get(`${name}@ESRuntime`);

const getPageEntry = (page: Value | undefined, slot: number) => {
  if (page === undefined || !isCanonicalPage(page)) return getTuple(page)?.[slot];
  return slot < page.records.length ? getPageRecord(page, slot) : undefined;
};

const getHeapEntry = (pages: Value | undefined, index: Value) =>
  typeof index === "number" && Number.isInteger(index) && index >= 1
    ? getPageEntry(
        getTuple(pages)?.[Math.floor((index - 1) / HEAP_PAGE_SIZE)],
        (index - 1) % HEAP_PAGE_SIZE,
      )
    : undefined;

const hasKey = (functionValue: FunctionValue, key: Value) => {
  const position = findDomainPosition(functionValue, key);
  return position === undefined ? isElementOf(key, getDomain(functionValue)) : position !== -1;
};

const getEntry = (functionValue: FunctionValue, key: Value) => {
  const domain = functionValue.domain;
  if (domain.length > 0 && domain.length <= 16 && domain.length === functionValue.range.length) {
    for (let i = 0; i < domain.length; i++) {
      if (domain[i] === key) return functionValue.range[i];
    }
  }
  const position = findDomainPosition(functionValue, key);
  if (position === undefined) {
    return isElementOf(key, getDomain(functionValue))
      ? applyFunction(functionValue, key)
      : undefined;
  }
  return position === -1 ? undefined : functionValue.range[position];
};

const getOwnDescriptor = (
  object: Value | undefined,
  key: Value | undefined,
  absent: Value | undefined,
) => {
  const units = getIndexUnits(key);
  const props = getField(object, FIELDS.props);
  if (units === undefined || key === undefined || !isFunctionValue(props)) return undefined;
  const bucket = getBucket(units);
  const keys = getEntry(props, bucket);
  if (keys !== undefined && !isFunctionValue(keys)) return undefined;
  return (
    (keys === undefined ? undefined : getEntry(keys, key)) ??
    (getField(object, FIELDS.randomKeys) === undefined ? absent : undefined)
  );
};

const ORDINARY_CLASSES = new Set(["ordinary", "immutableProto"]);

const isOrdinaryObject = (record: Value | undefined): record is FunctionValue => {
  const kind = getField(record, FIELDS.class);
  return typeof kind === "string" && ORDINARY_CLASSES.has(kind);
};

const getBoolean = (value: Value | undefined) =>
  getType(value) === "boolean" ? getField(value, FIELDS.value) : undefined;

const isDataDescriptor = (descriptor: Value, absent: Value) => {
  const value = getField(descriptor, FIELDS.value);
  const writable = getField(descriptor, FIELDS.writable);
  return value === undefined || writable === undefined
    ? undefined
    : !isEqualLikeTlc(value, absent) || !isEqualLikeTlc(writable, absent);
};

const isChainWritable = (
  pages: Value | undefined,
  proto: Value | undefined,
  key: Value,
  absent: Value,
) => {
  let current = proto;
  while (getType(current) === "object") {
    const record = getHeapEntry(pages, getField(current, FIELDS.id) ?? 0);
    if (!isOrdinaryObject(record)) return false;
    const descriptor = getOwnDescriptor(record, key, absent);
    if (descriptor === undefined) return false;
    if (descriptor !== absent) {
      return (
        isDataDescriptor(descriptor, absent) === true &&
        getBoolean(getField(descriptor, FIELDS.writable)) === true
      );
    }
    current = getField(record, FIELDS.proto);
  }
  return getType(current) === "null";
};

const putNewProp = (record: Value, key: Value, units: number[], descriptor: Value) => {
  const props = getField(record, FIELDS.props);
  const keys = getList(getField(record, FIELDS.keys));
  if (!isFunctionValue(props) || keys === undefined) return undefined;
  const bucket = getBucket(units);
  const pair = createFunction([[key, descriptor]]);
  const bucketProps = getEntry(props, bucket);
  if (bucketProps !== undefined && !isFunctionValue(bucketProps)) return undefined;
  const withProps = updateFunction(record, ["props"], 0, () =>
    bucketProps === undefined
      ? combineFunctions(createFunction([[bucket, pair]]), props)
      : updateFunction(props, [bucket], 0, () => combineFunctions(pair, bucketProps)),
  );
  return bucket === NAMED_BUCKET
    ? updateFunction(withProps, ["keys"], 0, () => createTuple(keys.concat([key])))
    : withProps;
};

const setObject = (state: Value, id: number, record: Value) => {
  const written = getField(state, FIELDS.written);
  const mark = getField(getField(state, FIELDS.writeMark), FIELDS.objects);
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

const assignKeys = (
  shapes: Shapes,
  state: Value,
  end: Value,
  from: Value,
  keys: Value[],
  absent: Value,
): Assigned | undefined => {
  const pages = getField(getField(state, FIELDS.objs), FIELDS.pages);
  const toId = getField(end, FIELDS.id);
  const fromId = getField(from, FIELDS.id);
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
    const isEnumerable = getBoolean(getField(own, FIELDS.enumerable));
    if (isEnumerable === false) continue;
    const value = getField(own, FIELDS.value);
    const units = getIndexUnits(key);
    if (
      isEnumerable !== true ||
      isDataDescriptor(own, absent) !== true ||
      value === undefined ||
      isEqualLikeTlc(value, absent) ||
      getField(value, FIELDS.host) === "random" ||
      units === undefined ||
      getOwnDescriptor(target, key, absent) !== absent ||
      getField(target, FIELDS.ext) !== true ||
      !isChainWritable(pages, getField(target, FIELDS.proto), key, absent)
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

const createOk = (shapes: Shapes, state: Value, value: Value, empty: Value) =>
  shapes.ok([state, shapes.completion(["normal", value, empty])]);

const MATH = createField("Math");
const KEPT_RANDOMS = createField("keptRandoms");

const hasNoStepDraw = (state: Value | undefined) => {
  const math = getField(getField(state, FIELDS.realm), MATH);
  if (math === undefined) return false;
  const object = getHeapEntry(getField(getField(state, FIELDS.objs), FIELDS.pages), math);
  const slots = getField(object, FIELDS.slots);
  return slots !== undefined && getField(slots, KEPT_RANDOMS) === undefined;
};

const getEnvironment = (state: Value, index: Value) =>
  getHeapEntry(getField(getField(state, FIELDS.envs), FIELDS.pages), index);

const getObjectDescriptor = (shapes: Shapes, state: Value, environment: Value, name: Value) => {
  const object = getHeapEntry(
    getField(getField(state, FIELDS.objs), FIELDS.pages),
    getField(getField(environment, FIELDS.obj), FIELDS.id) ?? 0,
  );
  return getField(object, FIELDS.class) === "ordinary"
    ? getOwnDescriptor(object, shapes.value(["string", name]), undefined)
    : undefined;
};

interface BindingConstants {
  empty: Value;
  absent: Value;
}

const getHasBinding = (
  shapes: Shapes,
  state: Value,
  environment: Value,
  name: Value,
  constants: BindingConstants,
): Value | undefined => {
  let current = environment;
  for (;;) {
    const kind = getField(current, FIELDS.kind);
    const bindings = getField(current, FIELDS.b);
    if (typeof kind === "string" && DECLARATIVE_KINDS.has(kind)) {
      return isFunctionValue(bindings)
        ? createOk(shapes, state, createBool(shapes, hasKey(bindings, name)), constants.empty)
        : undefined;
    }
    if (kind === "global") {
      const declarative = getField(
        getEnvironment(state, getField(current, FIELDS.declRec) ?? 0),
        FIELDS.b,
      );
      if (!isFunctionValue(declarative)) return undefined;
      if (hasKey(declarative, name)) {
        return createOk(shapes, state, createBool(shapes, true), constants.empty);
      }
      const objectEnvironment = getEnvironment(state, getField(current, FIELDS.objRec) ?? 0);
      if (
        getField(objectEnvironment, FIELDS.kind) === "object" &&
        objectEnvironment !== undefined
      ) {
        current = objectEnvironment;
        continue;
      }
      return undefined;
    }
    return kind === "object" &&
      getField(current, FIELDS.withEnv) === false &&
      getObjectDescriptor(shapes, state, current, name) !== undefined
      ? createOk(shapes, state, createBool(shapes, true), constants.empty)
      : undefined;
  }
};

const getUnitsValue = (value: Value | undefined) => {
  const units = getList(value);
  return units !== undefined && isIntegers(units) ? value : undefined;
};

const getModuleRecord = (state: Value, module: Value | undefined) =>
  typeof module === "number" && module >= 1
    ? getList(getField(state, FIELDS.modules))?.[module - 1]
    : undefined;

const getModuleEnvironment = (state: Value, record: Value | undefined) => {
  const index = getField(record, FIELDS.env);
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
    getModuleRecord(state, getField(target, FIELDS.module)),
  );
  const name = getUnitsValue(getField(target, FIELDS.name));
  const bindings = getField(environment, FIELDS.b);
  const binding =
    name !== undefined &&
    getField(environment, FIELDS.kind) === "module" &&
    isFunctionValue(bindings)
      ? getEntry(bindings, name)
      : undefined;
  const value = getField(binding, FIELDS.value);
  const type = getType(value);
  return value === undefined ||
    type === undefined ||
    type === "import" ||
    getField(binding, FIELDS.init) !== true
    ? undefined
    : createOk(shapes, state, value, constants.empty);
};

const getBindingValue = (
  shapes: Shapes,
  state: Value,
  environment: Value,
  name: Value,
  constants: BindingConstants,
): Value | undefined => {
  let current = environment;
  for (;;) {
    const kind = getField(current, FIELDS.kind);
    const bindings = getField(current, FIELDS.b);
    if (typeof kind === "string" && DECLARATIVE_KINDS.has(kind)) {
      const binding = isFunctionValue(bindings) ? getEntry(bindings, name) : undefined;
      if (binding === undefined) return undefined;
      const value = getField(binding, FIELDS.value);
      const isModule = kind === "module";
      const type = getType(value);
      if (isModule && type === "import" && value !== undefined) {
        return getImportValue(shapes, state, value, constants);
      }
      return value === undefined ||
        (isModule && type === undefined) ||
        getField(binding, FIELDS.init) !== true
        ? undefined
        : createOk(shapes, state, value, constants.empty);
    }
    if (kind === "global") {
      const declarativeEnvironment = getEnvironment(state, getField(current, FIELDS.declRec) ?? 0);
      const declarative = getField(declarativeEnvironment, FIELDS.b);
      if (!isFunctionValue(declarative) || declarativeEnvironment === undefined) return undefined;
      const target = hasKey(declarative, name)
        ? declarativeEnvironment
        : getEnvironment(state, getField(current, FIELDS.objRec) ?? 0);
      if (target === undefined) return undefined;
      current = target;
      continue;
    }
    if (kind !== "object") return undefined;
    const descriptor = getObjectDescriptor(shapes, state, current, name);
    const value = getField(descriptor, FIELDS.value);
    const writable = getField(descriptor, FIELDS.writable);
    return value !== undefined &&
      writable !== undefined &&
      (!isEqualLikeTlc(value, constants.absent) || !isEqualLikeTlc(writable, constants.absent))
      ? createOk(shapes, state, value, constants.empty)
      : undefined;
  }
};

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

const createLazyOperator = (
  callReplaced: CallReplaced,
  name: string,
  arity: number,
  evaluateLazy: (args: Expression[], context: Context) => Value,
  evaluateValues: (args: Value[], context: Context) => Value | undefined,
): Builtin => ({
  kind: "Builtin",
  name,
  arity,
  isLazy: true,
  evaluate: (args, context) => {
    // eslint-disable-next-line unicorn/no-new-array
    const expressions = new Array<Expression>(args.length);
    for (let index = 0; index < args.length; index++) {
      const argument = args[index];
      if (!isOperator(argument) || argument.expression === undefined)
        return callReplaced(name, args, context);
      expressions[index] = argument.expression;
    }
    return context === undefined
      ? callReplaced(name, args, context)
      : evaluateLazy(expressions, context);
  },
  evaluateLazy,
  evaluateValues,
  evaluateUnary: undefined,
  evaluateBinary: undefined,
});

const getLazyArguments = (args: Expression[], from: number, context: Context) =>
  args.slice(from).map((argument) => getLazyArgument(argument, context));

const createBindingOperator = (
  callReplaced: CallReplaced,
  shapes: Shapes,
  name: string,
  arity: number,
  getBinding: typeof getHasBinding,
) =>
  createLazyOperator(
    callReplaced,
    name,
    arity,
    (args, context) => {
      const keepLazyContext = toKeepLazyContext(context);
      const state = evaluate(args[0], keepLazyContext);
      const pages = getField(getField(state, FIELDS.envs), FIELDS.pages);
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
    },
    (args, context) => {
      const environment = getHeapEntry(
        getField(getField(args[0], FIELDS.envs), FIELDS.pages),
        args[1],
      );
      const constants = getBindingConstants(context);
      return environment === undefined || constants === undefined
        ? undefined
        : getBinding(shapes, args[0], environment, args[2], constants);
    },
  );

const isSameUnits = (name: Value | undefined, units: number[]) => {
  const elements = getList(name);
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
    const isSame = isSameUnits(getField(exports[index], FIELDS.exportName), units);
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
  const record = getModuleRecord(state, getField(slots, FIELDS.module));
  const kind = getField(record, FIELDS.kind);
  const localExports = getList(getField(record, FIELDS.localExports));
  if (typeof kind !== "string" || kind === "synthetic" || localExports === undefined) {
    return undefined;
  }
  const localName = getField(findLocalExport(localExports, units), FIELDS.localName);
  const environment = getModuleEnvironment(state, record);
  return localName === undefined || environment === undefined
    ? undefined
    : getBindingValue(shapes, state, environment, localName, constants);
};

const createNamespaceGet = (callReplaced: CallReplaced, shapes: Shapes) =>
  createLazyOperator(
    callReplaced,
    "NamespaceGet",
    3,
    (args, context) => {
      const keepLazyContext = toKeepLazyContext(context);
      const state = evaluate(args[0], keepLazyContext);
      const namespace = evaluate(args[1], keepLazyContext);
      const object = getHeapEntry(
        getField(getField(state, FIELDS.objs), FIELDS.pages),
        getField(namespace, FIELDS.id) ?? 0,
      );
      const slots = getField(object, FIELDS.slots);
      const exports = getList(getField(slots, FIELDS.exports));
      const constants = getBindingConstants(context);
      if (
        slots === undefined ||
        getField(slots, FIELDS.deferred) !== false ||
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
      const units = getList(getField(key, FIELDS.value));
      const result =
        units === undefined || !isIntegers(units)
          ? undefined
          : getExportValue(shapes, state, slots, exports, units, constants);
      return result ?? callReplaced("NamespaceGet", [state, namespace, key], context);
    },
    (args, context) => {
      const object = getHeapEntry(
        getField(getField(args[0], FIELDS.objs), FIELDS.pages),
        getField(args[1], FIELDS.id) ?? 0,
      );
      const slots = getField(object, FIELDS.slots);
      const exports = getList(getField(slots, FIELDS.exports));
      const constants = getBindingConstants(context);
      if (
        slots === undefined ||
        getField(slots, FIELDS.deferred) !== false ||
        exports === undefined ||
        constants === undefined
      ) {
        return undefined;
      }
      if (exports.length === 0)
        return createOk(shapes, args[0], shapes.type(["undefined"]), constants.empty);
      const units = getList(getField(args[2], FIELDS.value));
      return units === undefined || !isIntegers(units)
        ? undefined
        : getExportValue(shapes, args[0], slots, exports, units, constants);
    },
  );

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
    const kind = getField(environment, FIELDS.kind);
    if (kind === "global") {
      const objectEnvironment = getEnvironment(state, getField(environment, FIELDS.objRec) ?? 0);
      return getField(objectEnvironment, FIELDS.withEnv) === false
        ? getBindingValue(shapes, state, environment, name, constants)
        : undefined;
    }
    const bindings = getField(environment, FIELDS.b);
    if (typeof kind !== "string" || !DECLARATIVE_KINDS.has(kind) || !isFunctionValue(bindings)) {
      return undefined;
    }
    if (hasKey(bindings, name)) {
      return getBindingValue(shapes, state, environment, name, constants);
    }
    const outer = getField(environment, FIELDS.outer);
    environment =
      typeof outer === "number" && outer !== 0 ? getEnvironment(state, outer) : undefined;
  }
  return undefined;
};

const isBooleanLiteral = (expression: Expression) =>
  expression.kind === "Identifier" && (expression.name === "TRUE" || expression.name === "FALSE");

const createIdentifierValue = (callReplaced: CallReplaced, shapes: Shapes) =>
  createLazyOperator(
    callReplaced,
    "IdentifierValue",
    5,
    (args, context) => {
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
      const size = getField(getField(state, FIELDS.envs), FIELDS.size);
      const constants = getBindingConstants(context);
      if (
        environment === undefined ||
        typeof getField(environment, FIELDS.kind) !== "string" ||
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
          [state, index, name, ...getLazyArguments(args, 3, context)],
          context,
        )
      );
    },
    (args, context) => {
      const state = args[0];
      const index = args[1];
      if (typeof index !== "number" || index === 0) return undefined;
      const environment = getEnvironment(state, index);
      const size = getField(getField(state, FIELDS.envs), FIELDS.size);
      const constants = getBindingConstants(context);
      return environment === undefined ||
        typeof getField(environment, FIELDS.kind) !== "string" ||
        typeof size !== "number" ||
        constants === undefined ||
        getUnitsValue(args[2]) === undefined
        ? undefined
        : getIdentifierValue(shapes, state, environment, args[2], size, constants);
    },
  );

const getFloatRounding = (precision: number) =>
  precision === 11
    ? Math.f16round
    : precision === 24
      ? Math.fround
      : precision === 53
        ? Number
        : undefined;

const getBinaryExponent = (magnitude: number) => {
  const exponent = Math.floor(Math.log2(magnitude));
  if (2 ** exponent > magnitude) return exponent - 1;
  return 2 ** (exponent + 1) <= magnitude ? exponent + 1 : exponent;
};

const getFloatBytes = (value: number, precision: number, exponentBits: number) => {
  const fractionBits = precision - 1;
  const bias = 2 ** (exponentBits - 1) - 1;
  const isNonzeroFinite = Number.isFinite(value) && value !== 0;
  const exponent = isNonzeroFinite ? Math.max(getBinaryExponent(Math.abs(value)), 1 - bias) : 0;
  const significand = isNonzeroFinite ? Math.abs(value) / 2 ** (exponent - fractionBits) : 0;
  const biased = !Number.isFinite(value)
    ? 2 * bias + 1
    : significand >= 2 ** fractionBits
      ? exponent + bias
      : 0;
  const fraction = Number.isNaN(value) ? 2 ** (fractionBits - 1) : significand % 2 ** fractionBits;
  const sign = value < 0 || Object.is(value, -0) ? 1 : 0;
  const byteCount = (precision + exponentBits) / 8;
  const lowBytes = Math.max(byteCount - 4, 0);
  const low = fraction % 2 ** (lowBytes * 8);
  const top =
    (sign * 2 ** exponentBits + biased) * 2 ** (fractionBits - lowBytes * 8) +
    Math.floor(fraction / 2 ** (lowBytes * 8));
  // eslint-disable-next-line unicorn/no-new-array
  const bytes = new Array<number>(byteCount);
  for (let index = 0; index < byteCount; index++) {
    bytes[index] =
      index < lowBytes
        ? Math.floor(low / 256 ** index) % 256
        : Math.floor(top / 256 ** (index - lowBytes)) % 256;
  }
  return bytes;
};

const getFloatFromBytes = (bytes: number[], precision: number, exponentBits: number) => {
  const fractionBits = precision - 1;
  const bias = 2 ** (exponentBits - 1) - 1;
  const lowBytes = Math.max(bytes.length - 4, 0);
  const lowBits = lowBytes * 8;
  let low = 0;
  let top = 0;
  for (let index = bytes.length - 1; index >= 0; index--) {
    if (index < lowBytes) low = low * 256 + bytes[index];
    else top = top * 256 + bytes[index];
  }
  const topFractionBits = fractionBits - lowBits;
  const isNegative = top >= 2 ** (topFractionBits + exponentBits);
  const biased = Math.floor(top / 2 ** topFractionBits) % 2 ** exponentBits;
  const fraction = (top % 2 ** topFractionBits) * 2 ** lowBits + low;
  if (biased === 2 ** exponentBits - 1)
    return fraction === 0 ? (isNegative ? -Infinity : Infinity) : Number.NaN;
  const magnitude =
    biased === 0
      ? fraction * 2 ** (1 - bias - fractionBits)
      : (fraction + 2 ** fractionBits) * 2 ** (biased - bias - fractionBits);
  return isNegative ? -magnitude : magnitude;
};

const MOD_FIELDS = {
  indirectExports: createField("indirectExports"),
  starExports: createField("starExports"),
  importName: createField("importName"),
  isNamespace: createField("isNamespace"),
  isDeferred: createField("isDeferred"),
  isSource: createField("isSource"),
  request: createField("request"),
  node: createField("node"),
  exportNames: createField("exportNames"),
};

const MOD_SHAPES = {
  kindOnly: createShape(["kind"]),
  resolved: createShape(["kind", "module", "name", "namespace", "deferred", "source"]),
  resolveResult: createShape(["result", "set"]),
  exportedNames: createShape(["names", "set"]),
};

const NO_RESOLUTION_VALUE = MOD_SHAPES.kindOnly(["null"]);
const AMBIGUOUS_RESOLUTION_VALUE = MOD_SHAPES.kindOnly(["ambiguous"]);
const EMPTY_TUPLE_VALUE = createTuple([]);
const DEFAULT_EXPORT_UNITS = new TextUnits("default");

const exportIndexCache = new WeakMap<object, Map<string, Value> | null>();

const getUnitsText = (value: Value | undefined): string | undefined => {
  if (typeof value !== "object" || value.kind !== "Function") return undefined;
  if (value instanceof TextUnits) return value.text;
  const elements = getList(value);
  if (elements === undefined) return undefined;
  const len = elements.length;
  if (len === 0) return "";
  let out = "";
  for (let i = 0; i < len; i++) {
    const unit = elements[i];
    if (typeof unit !== "number" || unit < 0 || unit > 0xffff) return undefined;
    out += String.fromCharCode(unit);
  }
  return out;
};

const getExportEntryMap = (listVal: Value | undefined): Map<string, Value> | null => {
  if (typeof listVal !== "object" || listVal.kind !== "Function") return null;
  const cached = exportIndexCache.get(listVal);
  if (cached !== undefined) return cached;
  const entries = getList(listVal);
  if (entries === undefined) {
    exportIndexCache.set(listVal, null);
    return null;
  }
  const map = new Map<string, Value>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const key = getUnitsText(getField(entry, FIELDS.exportName));
    if (key === undefined) {
      exportIndexCache.set(listVal, null);
      return null;
    }
    if (!map.has(key)) map.set(key, entry);
  }
  exportIndexCache.set(listVal, map);
  return map;
};

const getSyntheticExportNames = (record: Value): Value[] | undefined => {
  const node = getField(record, MOD_FIELDS.node);
  if (node === undefined) return undefined;
  if (isModelValue(node)) return [DEFAULT_EXPORT_UNITS];
  return getList(getField(node, MOD_FIELDS.exportNames));
};

const getLoadedModuleIndex = (record: Value, request: Value | undefined): number | undefined => {
  if (request === undefined) return undefined;
  const loaded = getField(record, FIELDS.loaded);
  if (!isFunctionValue(loaded)) return undefined;
  const target = getEntry(loaded, request);
  return typeof target === "number" ? target : undefined;
};

const resolveExportNative = (
  modules: Value[],
  modIndex: number,
  nameVal: Value,
  nameKey: string,
  visitedPairs: Map<string, Value | null>,
  trackSet: boolean,
): Value | undefined => {
  const record = modules[modIndex - 1];
  if (record === undefined) return undefined;
  const kind = getField(record, FIELDS.kind);
  if (typeof kind !== "string") return undefined;
  if (kind === "synthetic") {
    const synNames = getSyntheticExportNames(record);
    if (synNames === undefined) return undefined;
    for (let i = 0; i < synNames.length; i++) {
      if (getUnitsText(synNames[i]) === nameKey) {
        return MOD_SHAPES.resolved(["binding", modIndex, nameVal, false, false, false]);
      }
    }
    return NO_RESOLUTION_VALUE;
  }
  // oxlint-disable-next-line tla-ts/no-joined-keys -- the result lists the pairs in the order of this map
  const pairKey = `${modIndex}\0${nameKey}`;
  if (visitedPairs.has(pairKey)) return NO_RESOLUTION_VALUE;
  visitedPairs.set(pairKey, trackSet ? createTuple([modIndex, nameVal]) : null);
  const localMap = getExportEntryMap(getField(record, FIELDS.localExports));
  const indirectMap = getExportEntryMap(getField(record, MOD_FIELDS.indirectExports));
  if (localMap === null || indirectMap === null) return undefined;
  const localEntry = localMap.get(nameKey);
  if (localEntry !== undefined) {
    const localName = getField(localEntry, FIELDS.localName);
    if (localName === undefined) return undefined;
    return MOD_SHAPES.resolved(["binding", modIndex, localName, false, false, false]);
  }
  const indirectEntry = indirectMap.get(nameKey);
  if (indirectEntry !== undefined) {
    const target = getLoadedModuleIndex(record, getField(indirectEntry, MOD_FIELDS.request));
    if (target === undefined) return undefined;
    if (getField(indirectEntry, MOD_FIELDS.isNamespace) === true) {
      const isDeferred = getField(indirectEntry, MOD_FIELDS.isDeferred);
      if (typeof isDeferred !== "boolean") return undefined;
      return MOD_SHAPES.resolved(["binding", target, EMPTY_TUPLE_VALUE, true, isDeferred, false]);
    }
    if (getField(indirectEntry, MOD_FIELDS.isSource) === true) {
      return MOD_SHAPES.resolved(["binding", target, EMPTY_TUPLE_VALUE, false, false, true]);
    }
    const importName = getField(indirectEntry, MOD_FIELDS.importName);
    const importKey = getUnitsText(importName);
    if (importName === undefined || importKey === undefined) return undefined;
    return resolveExportNative(modules, target, importName, importKey, visitedPairs, trackSet);
  }
  if (nameKey === "default") return NO_RESOLUTION_VALUE;
  const starExports = getList(getField(record, MOD_FIELDS.starExports));
  if (starExports === undefined) return undefined;
  let star: Value = NO_RESOLUTION_VALUE;
  for (let i = 0; i < starExports.length; i++) {
    const target = getLoadedModuleIndex(record, getField(starExports[i], MOD_FIELDS.request));
    if (target === undefined) return undefined;
    const resolved = resolveExportNative(modules, target, nameVal, nameKey, visitedPairs, trackSet);
    if (resolved === undefined) return undefined;
    if (resolved === AMBIGUOUS_RESOLUTION_VALUE) return AMBIGUOUS_RESOLUTION_VALUE;
    if (resolved === NO_RESOLUTION_VALUE) continue;
    if (star === NO_RESOLUTION_VALUE) {
      star = resolved;
    } else if (!valuesEqual(resolved, star)) {
      return AMBIGUOUS_RESOLUTION_VALUE;
    }
  }
  return star;
};

const getExportedNamesNative = (
  modules: Value[],
  modIndex: number,
  visited: Set<number>,
): Value[] | undefined => {
  const record = modules[modIndex - 1];
  if (record === undefined) return undefined;
  const kind = getField(record, FIELDS.kind);
  if (typeof kind !== "string") return undefined;
  if (kind === "synthetic") return getSyntheticExportNames(record);
  if (visited.has(modIndex)) return [];
  visited.add(modIndex);
  const localExports = getList(getField(record, FIELDS.localExports));
  const indirectExports = getList(getField(record, MOD_FIELDS.indirectExports));
  const starExports = getList(getField(record, MOD_FIELDS.starExports));
  if (localExports === undefined || indirectExports === undefined || starExports === undefined) {
    return undefined;
  }
  const names: Value[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < localExports.length; i++) {
    const exportName = getField(localExports[i], FIELDS.exportName);
    const key = getUnitsText(exportName);
    if (exportName === undefined || key === undefined) return undefined;
    names.push(exportName);
    seen.add(key);
  }
  for (let i = 0; i < indirectExports.length; i++) {
    const exportName = getField(indirectExports[i], FIELDS.exportName);
    const key = getUnitsText(exportName);
    if (exportName === undefined || key === undefined) return undefined;
    names.push(exportName);
    seen.add(key);
  }
  for (let i = 0; i < starExports.length; i++) {
    const target = getLoadedModuleIndex(record, getField(starExports[i], MOD_FIELDS.request));
    if (target === undefined) return undefined;
    const more = getExportedNamesNative(modules, target, visited);
    if (more === undefined) return undefined;
    for (let j = 0; j < more.length; j++) {
      const key = getUnitsText(more[j]);
      if (key === undefined) return undefined;
      if (key !== "default" && !seen.has(key)) {
        seen.add(key);
        names.push(more[j]);
      }
    }
  }
  return names;
};

const LEFT_TASKS = new Map<Value | undefined, LeftTask>([
  ["timer", "timer"],
  ["delayTimer", "timer"],
  ["immediate", "immediate"],
  ["message", "message"],
  ["work", "work"],
  ["waiters", "waiters"],
]);

const createTaskRun = (name: string, arity: number, callReplaced: CallReplaced): Builtin => ({
  kind: "Builtin",
  name,
  arity,
  evaluate: (args, context) => {
    const runtime = context?.environment.runtime;
    for (const task of getTuple(getField(args[0], FIELDS.tasks)) ?? []) {
      if (runtime !== undefined) runtime.leftTask ??= LEFT_TASKS.get(getField(task, FIELDS.kind));
    }
    return callReplaced(name, args, context);
  },
  evaluateUnary: undefined,
  evaluateBinary: undefined,
  isReplacedBodyAnalyzed: true,
});

const createBudgetOperators = (callReplaced: CallReplaced, maxHeapObjects: number): Builtin[] => {
  const define = createDefine(callReplaced);
  const checkBudget = (args: Value[]) => {
    const objects = Number(getField(getField(args[0], FIELDS.objs), FIELDS.size));
    const environments = Number(getField(getField(args[0], FIELDS.envs), FIELDS.size));
    if (objects + environments >= maxHeapObjects) throw new TlaHeapBudgetError(maxHeapObjects);
    return undefined;
  };
  return [define("Alloc", 2, checkBudget), define("AllocEnv", 2, checkBudget)];
};

const createEsRuntimeOperators = (
  callReplaced: CallReplaced,
  maxHeapObjects: number | undefined,
): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  const heapGet: KeptEvaluation = {
    accepts: (heap) => getField(heap, FIELDS.pages) !== undefined || isLazyFunction(heap),
    evaluate: (heap, index, context) =>
      getHeapEntry(getField(heap, FIELDS.pages), index) ??
      callReplaced("HeapGet", [heap, index], context),
  };
  return [
    ...(maxHeapObjects === undefined ? [] : createBudgetOperators(callReplaced, maxHeapObjects)),
    ...createEvalStubs(define, "", "a compiled spec"),
    {
      kind: "Builtin",
      name: "HeapGet",
      arity: 2,
      isLazy: true,
      evaluate: (args, context) => callReplaced("HeapGet", args, context),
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
      const units = getList(getValue(args[0]));
      if (units === undefined || !isIntegers(units)) return undefined;
      if (units.some((unit) => !NUMBER_STRING_UNITS.has(unit))) return shapes.type(["undefined"]);
      const integer = getCanonicalInteger(units);
      return integer === undefined ? undefined : createInt(shapes, integer);
    }),
    define("PropBucket", 1, (args) => {
      const units = getIndexUnits(getValue(args[0]));
      return units === undefined ? undefined : getBucket(units);
    }),
    define("OrdinaryGetOwnProperty", 2, (args, context) =>
      getOwnDescriptor(getValue(args[0]), getValue(args[1]), getConstant(context, "Absent")),
    ),
    createTaskRun("RunTasks", 1, callReplaced),
    {
      kind: "Builtin",
      name: "MetCall",
      arity: 2,
      evaluate: (args, context) => {
        const runtime = context?.environment.runtime;
        const name = getUnitsText(getField(getValue(args[1]), FIELDS.value));
        if (runtime !== undefined && name !== undefined) {
          runtime.reportedEvents.add(`law ${name}`);
          if (!runtime.metLaws.has(name)) {
            runtime.metLaws.add(name);
            runtime.onLawMet?.(name);
          }
        }
        return callReplaced("MetCall", args, context);
      },
      evaluateUnary: undefined,
      evaluateBinary: undefined,
      isReplacedBodyAnalyzed: true,
    },
    define("UnhandledRejection", 1, (args, context) => {
      const state = getValue(args[0]);
      const objects = getField(state, FIELDS.objs);
      const size = getField(objects, FIELDS.size);
      const pages = getList(getField(objects, FIELDS.pages));
      const empty = getConstant(context, "Empty");
      if (state === undefined || typeof size !== "number" || pages === undefined) return undefined;
      if (empty === undefined) return undefined;
      for (let first = 0; first < size; first += HEAP_PAGE_SIZE) {
        const page = pages[first / HEAP_PAGE_SIZE];
        const canonical = page !== undefined && isCanonicalPage(page) ? page : undefined;
        const records = canonical?.records ?? getList(page);
        if (records === undefined) return undefined;
        for (let slot = 0; slot < HEAP_PAGE_SIZE && first + slot < size; slot++) {
          if (canonical !== undefined) {
            const bits =
              (canonical.edges[REJECTION_BITS + (slot >> 5)] |
                (canonical.writtenSlots?.[slot >> 5] ?? 0)) >>>
              (slot & 31);
            if (bits === 0) {
              slot |= 31;
              continue;
            }
            if ((bits & 1) === 0) continue;
          }
          const object = records[slot] ?? canonical?.sources[slot];
          const objectClass = getObjectClass(object);
          if (typeof objectClass !== "string") return undefined;
          if (objectClass !== "promise") continue;
          const slots = getObjectSlots(object);
          const promiseState = getField(slots, FIELDS.state);
          if (typeof promiseState !== "string") return undefined;
          if (promiseState === "rejected" && getField(slots, FIELDS.isHandled) !== true)
            return undefined;
        }
      }
      return createOk(shapes, state, shapes.type(["undefined"]), empty);
    }),
    define("HostValueIn", 1, (args) => {
      const values = getList(getValue(args[0]));
      if (values === undefined) return undefined;
      for (let index = 0; index < values.length; index++) {
        const value = values[index];
        if (!isFunctionValue(value) || value.functionClass !== "record") return undefined;
        if (getField(value, FIELDS.host) !== undefined) return undefined;
      }
      return false;
    }),
    define("AssignKeys", 4, (args, context) => {
      const state = getValue(args[0]);
      const end = getValue(args[1]);
      const from = getValue(args[2]);
      const keys = getList(getValue(args[3]));
      const constants = context === undefined ? undefined : getBindingConstants(context);
      if (
        state === undefined ||
        end === undefined ||
        from === undefined ||
        keys === undefined ||
        constants === undefined
      ) {
        return undefined;
      }
      const assigned = assignKeys(shapes, state, end, from, keys, constants.absent);
      if (assigned === undefined) return undefined;
      return assigned.index === keys.length
        ? createOk(shapes, assigned.state, constants.empty, constants.empty)
        : callReplaced(
            "AssignKeys",
            [assigned.state, end, from, createTuple(keys.slice(assigned.index))],
            context,
          );
    }),
    createBindingOperator(callReplaced, shapes, "HasBinding", 3, getHasBinding),
    createBindingOperator(callReplaced, shapes, "GetBindingValue", 4, getBindingValue),
    createNamespaceGet(callReplaced, shapes),
    createIdentifierValue(callReplaced, shapes),
    ...(IS_STEP_ENGINE_ON ? createStepEngineRuntimeOperators(callReplaced) : []),
    define("SortDistinctUnits", 1, (args) => {
      const list = getList(getValue(args[0]));
      if (list === undefined) return undefined;
      if (list.length <= 1) {
        if (list.length === 1 && getUnitsText(list[0]) === undefined) return undefined;
        return args[0];
      }
      const pairs: { key: string; value: Value }[] = [];
      for (let i = 0; i < list.length; i++) {
        const key = getUnitsText(list[i]);
        if (key === undefined) return undefined;
        pairs.push({ key, value: list[i] });
      }
      pairs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const out: Value[] = [pairs[0].value];
      let prevKey = pairs[0].key;
      for (let i = 1; i < pairs.length; i++) {
        if (pairs[i].key !== prevKey) {
          prevKey = pairs[i].key;
          out.push(pairs[i].value);
        }
      }
      return createTuple(out);
    }),
    define("GetExportedNames", 3, (args) => {
      const state = getValue(args[0]);
      const modIndex = getValue(args[1]);
      const starSetVal = getValue(args[2]);
      const modules = getList(getField(state, FIELDS.modules));
      if (
        modules === undefined ||
        typeof modIndex !== "number" ||
        typeof starSetVal !== "object" ||
        starSetVal.kind !== "Set"
      ) {
        return undefined;
      }
      const visited = new Set<number>();
      for (let i = 0; i < starSetVal.elements.length; i++) {
        const el = starSetVal.elements[i];
        if (typeof el !== "number") return undefined;
        visited.add(el);
      }
      const names = getExportedNamesNative(modules, modIndex, visited);
      if (names === undefined) return undefined;
      return MOD_SHAPES.exportedNames([createTuple(names), createSet([...visited])]);
    }),
    define("ResolveExport", 4, (args) => {
      const state = getValue(args[0]);
      const modIndex = getValue(args[1]);
      const nameVal = getValue(args[2]);
      const resolveSetVal = getValue(args[3]);
      const modules = getList(getField(state, FIELDS.modules));
      const nameKey = getUnitsText(nameVal);
      if (
        modules === undefined ||
        typeof modIndex !== "number" ||
        nameVal === undefined ||
        nameKey === undefined ||
        typeof resolveSetVal !== "object" ||
        resolveSetVal.kind !== "Set"
      ) {
        return undefined;
      }
      const visitedPairs = new Map<string, Value | null>();
      for (let i = 0; i < resolveSetVal.elements.length; i++) {
        const pair = getList(resolveSetVal.elements[i]);
        if (pair === undefined || pair.length !== 2 || typeof pair[0] !== "number") {
          return undefined;
        }
        const pk = getUnitsText(pair[1]);
        if (pk === undefined) return undefined;
        // oxlint-disable-next-line tla-ts/no-joined-keys -- the result lists the pairs in the order of this map
        visitedPairs.set(`${pair[0]}\0${pk}`, resolveSetVal.elements[i]);
      }
      const result = resolveExportNative(modules, modIndex, nameVal, nameKey, visitedPairs, true);
      if (result === undefined) return undefined;
      const setElements: Value[] = [];
      for (const el of visitedPairs.values()) {
        if (el !== null) setElements.push(el);
      }
      return MOD_SHAPES.resolveResult([result, createSet(setElements)]);
    }),
    define("IsResolvable", 3, (args) => {
      const state = getValue(args[0]);
      const modIndex = getValue(args[1]);
      const nameVal = getValue(args[2]);
      const modules = getList(getField(state, FIELDS.modules));
      const nameKey = getUnitsText(nameVal);
      if (
        modules === undefined ||
        typeof modIndex !== "number" ||
        nameVal === undefined ||
        nameKey === undefined
      ) {
        return undefined;
      }
      const result = resolveExportNative(modules, modIndex, nameVal, nameKey, new Map(), false);
      if (result === undefined) return undefined;
      return getField(result, FIELDS.kind) === "binding";
    }),
    define("KeyIndex", 2, (args, context) => {
      const list = getList(getValue(args[0]));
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
    define("RxInput", 2, getRegExpInput),
    define("RxSetPrefix", 4, getPropertyRun),
    define("CodeUnitsOfRuns", 2, (args) => {
      const starts = getList(getValue(args[0]));
      const ends = getList(getValue(args[1]));
      return starts === undefined || ends === undefined
        ? undefined
        : getCodeUnitsOfRuns(starts, ends);
    }),
    define("HexUnits", 1, (args) => {
      const text = getValue(args[0]);
      if (typeof text !== "string" || text.length % 4 !== 0 || /[^0-9a-f]/.test(text))
        return undefined;
      const units = Array<number>(text.length / 4).fill(0);
      for (let index = 0; index < units.length; index++) {
        let unit = 0;
        for (let position = index * 4; position < index * 4 + 4; position++) {
          const digit = text.charCodeAt(position);
          unit = unit * 16 + (digit < 97 ? digit - 48 : digit - 87);
        }
        units[index] = unit;
      }
      return createTuple(units);
    }),
    define("FloatBytes", 2, (args) => {
      const value = getNumber(getValue(args[0]));
      const precision = getField(getValue(args[1]), FIELDS.precision);
      const exponentBits = getField(getValue(args[1]), FIELDS.exponentBits);
      if (
        value === undefined ||
        typeof precision !== "number" ||
        typeof exponentBits !== "number"
      ) {
        return undefined;
      }
      const round = getFloatRounding(precision);
      return round === undefined
        ? undefined
        : createTuple(getFloatBytes(round(value), precision, exponentBits));
    }),
    define("FloatFromBytes", 2, (args) => {
      const bytes = getList(getValue(args[0]));
      const precision = getField(getValue(args[1]), FIELDS.precision);
      const exponentBits = getField(getValue(args[1]), FIELDS.exponentBits);
      if (bytes === undefined || !isIntegers(bytes)) return undefined;
      if (typeof precision !== "number" || typeof exponentBits !== "number") return undefined;
      if (
        getFloatRounding(precision) === undefined ||
        bytes.length * 8 !== precision + exponentBits
      ) {
        return undefined;
      }
      const value = getFloatFromBytes(bytes, precision, exponentBits);
      if (value === 0 || Number.isNaN(value)) return undefined;
      return Number.isFinite(value)
        ? createNumberRecord(shapes, value)
        : shapes.number(["inf", value < 0, 0, createTuple([]), 0]);
    }),
  ];
};

const isSurrogatePair = (lead: number, trail: number) =>
  lead >= 0xd800 && lead <= 0xdbff && trail >= 0xdc00 && trail <= 0xdfff;

const getRegExpInput = (args: Value[]) => {
  const input = getValue(args[0]);
  const isUnicode = args[1];
  if (input === undefined || typeof isUnicode !== "boolean") return undefined;
  if (!isUnicode) {
    return createRecord([
      ["chars", input],
      ["starts", createTuple([])],
    ]);
  }
  const units = getList(input);
  if (units === undefined || !isIntegers(units)) return undefined;
  let length = units.length;
  for (let index = 1; index < units.length; index++) {
    if (isSurrogatePair(units[index - 1], units[index])) length--;
  }
  const chars = length === units.length ? units : Array<number>(length).fill(0);
  const starts = Array<number>(length).fill(0);
  if (chars === units) {
    for (let index = 0; index < length; index++) starts[index] = index;
  } else {
    let offset = 0;
    for (let index = 0; index < length; index++) {
      starts[index] = offset;
      const lead = units[offset++];
      const trail = units[offset];
      if (isSurrogatePair(lead, trail)) {
        chars[index] = (lead - 0xd800) * 1024 + (trail - 0xdc00) + 0x10000;
        offset++;
      } else chars[index] = lead;
    }
  }
  const domain = getDomainOfInterval({ kind: "Interval", low: 1, high: length });
  return createRecord([
    ["chars", createSortedFunction(domain, chars)],
    ["starts", createSortedFunction(domain, starts)],
  ]);
};

const getPropertyRanges = (property: Value | undefined, context: Context | undefined) => {
  if (getField(property, FIELDS.k) !== "ranges" || context === undefined) return undefined;
  const id = getField(property, FIELDS.id);
  if (typeof id !== "number") return undefined;
  const environment = context.environment;
  const table = environment.definitions.get("RegExpPropertyRanges@ESRuntime");
  if (table === undefined) return undefined;
  const properties = getList(getStartupValue(table, environment));
  return getList(properties?.[id - 1]);
};

const isInRanges = (ranges: Value[], code: number) => {
  let low = 0;
  let high = Math.floor(ranges.length / 2) - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const first = ranges[2 * middle];
    const last = ranges[2 * middle + 1];
    if (typeof first !== "number" || typeof last !== "number") return undefined;
    if (code < first) high = middle - 1;
    else if (code > last) low = middle + 1;
    else return true;
  }
  return false;
};

const getPropertyRun = (args: Value[], context: Context | undefined) => {
  const start = getValue(args[2]);
  const limit = getValue(args[3]);
  if (typeof start !== "number" || typeof limit !== "number") return undefined;
  if (limit <= 0) return 0;
  const matcher = getValue(args[1]);
  if (getField(getField(matcher, FIELDS.cm), FIELDS.ic) !== false) return undefined;
  const isForward = getField(matcher, FIELDS.dir);
  const isInverted = getField(matcher, FIELDS.invert);
  if (typeof isForward !== "boolean" || typeof isInverted !== "boolean") return undefined;

  const set = getField(matcher, FIELDS.cs);
  const isComplement = getField(set, FIELDS.k) === "diff";
  if (isComplement) {
    const left = getField(set, FIELDS.left);
    if (getField(left, FIELDS.k) !== "all" || getField(left, FIELDS.vi) !== false) return undefined;
  }
  const ranges = getPropertyRanges(isComplement ? getField(set, FIELDS.right) : set, context);
  if (ranges === undefined) return undefined;
  const chars = getList(getField(getValue(args[0]), FIELDS.in));
  if (chars === undefined) return undefined;

  const shouldMatchMembers = isComplement === isInverted;
  for (let offset = 0; offset < limit; offset++) {
    const code = chars[isForward ? start + offset : start - offset - 1];
    if (typeof code !== "number") return undefined;
    const isMember = isInRanges(ranges, code);
    if (isMember === undefined) return undefined;
    if (isMember !== shouldMatchMembers) return offset;
  }
  return limit;
};

const getCodeUnitsOfRuns = (starts: Value[], ends: Value[]) => {
  if (ends.length === 0 || starts.length < ends.length) return undefined;
  if (!isIntegers(starts) || !isIntegers(ends)) return undefined;
  const units = Array.from<number>({ length: ends[ends.length - 1] });
  let first = 0;
  for (let run = 0; run < ends.length; run++) {
    const end = ends[run];
    const start = starts[run];
    if (end <= first) return undefined;
    for (let offset = 0; offset < end - first; offset++) {
      const codePoint = start + Math.floor(offset / 2) - 65536;
      units[first + offset] =
        start < 65536
          ? start + offset
          : offset % 2 === 0
            ? 55296 + Math.floor(codePoint / 1024)
            : 56320 + (codePoint % 1024);
    }
    first = end;
  }
  return createTuple(units);
};

const COMPARED_TYPES = new Set([
  "undefined",
  "null",
  "boolean",
  "string",
  "number",
  "symbol",
  "object",
]);

const isIntNumber = (value: Value) => getField(getField(value, FIELDS.value), FIELDS.k) === "int";

export interface HostLearner {
  answerHost: (key: Value) => string | undefined;
  keys: Value[];
}

const getOctets = (value: Value | undefined) => {
  const items = getList(value);
  if (items === undefined) return undefined;
  const octets = new Uint8Array(items.length);
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (typeof item !== "number") return undefined;
    octets[index] = item;
    if (octets[index] !== item) return undefined;
  }
  return octets;
};

const getNatural = (value: Value | undefined) => {
  const limbs = getLimbs(value);
  if (limbs === undefined) return undefined;
  let natural = 0n;
  for (let index = limbs.length - 1; index >= 0; index--) {
    natural = (natural << 15n) | BigInt(limbs[index]);
  }
  return natural;
};

const raisePower = (base: bigint, exponent: bigint, modulus: bigint) => {
  let power = 1n;
  let square = base % modulus;
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if (rest & 1n) power = (power * square) % modulus;
    square = (square * square) % modulus;
  }
  return power;
};

const createNatural = (natural: bigint) => {
  const limbs: number[] = [];
  for (let rest = natural; rest > 0n; rest >>= 15n) limbs.push(Number(rest & 32767n));
  return createTuple(limbs);
};

const readBlock = (value: Value, memory: Uint32Array, start: number) => {
  const words = getList(value);
  if (words === undefined || words.length * 2 !== ARGON_HALVES) return false;
  for (let index = 0; index < words.length; index++) {
    const parts = getList(words[index]);
    if (parts === undefined || parts.length !== 4) return false;
    const top = parts[0];
    const high = parts[1];
    const middle = parts[2];
    const low = parts[3];
    if (
      typeof top !== "number" ||
      typeof high !== "number" ||
      typeof middle !== "number" ||
      typeof low !== "number"
    ) {
      return false;
    }
    memory[start + 2 * index] = middle * 65536 + low;
    memory[start + 2 * index + 1] = top * 65536 + high;
  }
  return true;
};

const createBlock = (halves: Uint32Array) =>
  createTuple(
    Array.from({ length: halves.length / 2 }, (_value, index) => {
      const low = halves[2 * index];
      const high = halves[2 * index + 1];
      return createTuple([high >>> 16, high & 0xffff, low >>> 16, low & 0xffff]);
    }),
  );

const WAVE_FIELDS = {
  real: createField("real"),
  imag: createField("imag"),
  peak: createField("peak"),
};

const FLOAT_PRECISION = 24;
const FLOAT_EXPONENT_BITS = 8;

const isSilent = (value: Value | undefined) =>
  typeof value === "object" && value.kind === "ModelValue" && value.name === "Empty";

const getSamples = (value: Value | undefined): Samples | undefined => {
  const items = getList(value);
  if (items === undefined) return undefined;
  const samples = new Float64Array(items.length);
  for (let index = 0; index < items.length; index++) {
    const sample = getNumber(items[index]);
    if (sample === undefined) return undefined;
    samples[index] = sample;
  }
  return samples;
};

const createSample = (shapes: Shapes, value: number) =>
  createNumberRecord(shapes, value) ??
  shapes.number([Number.isNaN(value) ? "nan" : "inf", value < 0, 0, EMPTY_TUPLE_VALUE, 0]);

const createSamples = (shapes: Shapes, samples: Samples) => {
  // eslint-disable-next-line unicorn/no-new-array
  const values = new Array<Value>(samples.length);
  for (let index = 0; index < samples.length; index++) {
    values[index] = createSample(shapes, samples[index]);
  }
  return createTuple(values);
};

const getFilters = (value: Value | undefined): Filter[] | undefined => {
  const filters: Filter[] = [];
  for (const item of getList(value) ?? []) {
    const filter = getList(item);
    const forward = getSamples(filter?.[0]);
    const back = getSamples(filter?.[1]);
    if (forward === undefined || back === undefined) return undefined;
    filters.push({ forward, back });
  }
  return filters.length === 0 ? undefined : filters;
};

const createAudioOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const shapes = createShapes();
  return [
    define("WaveBytes", 1, (args) => {
      const samples = getSamples(getValue(args[0]));
      if (samples === undefined) return undefined;
      const octets: number[] = [];
      for (let index = 0; index < samples.length; index++) {
        const bytes = getFloatBytes(
          Math.fround(samples[index]),
          FLOAT_PRECISION,
          FLOAT_EXPONENT_BITS,
        );
        octets.push(bytes[0], bytes[1], bytes[2], bytes[3]);
      }
      return createTuple(octets);
    }),
    define("WaveOfBytes", 1, (args) => {
      const octets = getOctets(getValue(args[0]));
      if (octets === undefined) return undefined;
      const samples = new Float64Array(Math.floor(octets.length / 4));
      const view = new DataView(octets.buffer);
      for (let index = 0; index < samples.length; index++) {
        samples[index] = view.getFloat32(4 * index, true);
      }
      return createSamples(shapes, samples);
    }),
    define("WaveBlend", 1, (args) => {
      const parts: BlendPart[] = [];
      for (const item of getList(getValue(args[0])) ?? []) {
        const part = getList(item);
        if (isSilent(part?.[1])) continue;
        const gain = getNumber(part?.[0]);
        const channel = getSamples(part?.[1]);
        if (gain === undefined || channel === undefined) return undefined;
        parts.push({ gain, channel });
      }
      return parts.length === 0 || (parts.length === 1 && parts[0].gain === 1)
        ? undefined
        : createSamples(shapes, blendChannels(parts));
    }),
    define("WaveScaled", 2, (args) => {
      const gains = getSamples(getValue(args[1]));
      if (gains === undefined || (gains.length === 1 && gains[0] === 1)) return undefined;
      const channel = getSamples(getValue(args[0]));
      return channel && createSamples(shapes, scaleChannel(channel, gains));
    }),
    define("WaveTurns", 2, (args) => {
      const real = getSamples(getValue(args[0]));
      const imag = getSamples(getValue(args[1]));
      if (real === undefined || imag === undefined) return undefined;
      const turned = transformSamples(real, imag);
      return createTuple([createSamples(shapes, turned.real), createSamples(shapes, turned.imag)]);
    }),
    define("WaveSpun", 8, (args) => {
      const wave = getValue(args[0]);
      const real = getSamples(getField(wave, WAVE_FIELDS.real));
      const imag = getSamples(getField(wave, WAVE_FIELDS.imag));
      const peak = getNumber(getField(wave, WAVE_FIELDS.peak));
      const frequencies = getSamples(getValue(args[1]));
      const start = getNumber(getValue(args[2]));
      const end = getNumber(getValue(args[3]));
      const frame = getValue(args[4]);
      const rate = getNumber(getValue(args[5]));
      const count = getValue(args[6]);
      const memory = getValue(args[7]);
      const phase = getNumber(memory);
      if (
        real === undefined ||
        imag === undefined ||
        peak === undefined ||
        frequencies === undefined ||
        start === undefined ||
        end === undefined ||
        typeof frame !== "number" ||
        rate === undefined ||
        typeof count !== "number" ||
        memory === undefined ||
        (phase === undefined && !isSilent(memory))
      ) {
        return undefined;
      }
      const spun = runOscillator({
        real,
        imag,
        peak,
        frequencies,
        start,
        end,
        frame,
        rate,
        count,
        phase,
      });
      return createTuple([
        createSamples(shapes, spun.channel),
        spun.phase === undefined ? memory : createSample(shapes, spun.phase),
      ]);
    }),
    define("WaveFiltered", 4, (args) => {
      const input = getValue(args[0]);
      const filters = getFilters(getValue(args[1]));
      const count = getValue(args[2]);
      const memory = getList(getValue(args[3]));
      const inputs = getSamples(memory?.[0]);
      const outputs = getSamples(memory?.[1]);
      if (
        filters === undefined ||
        typeof count !== "number" ||
        inputs === undefined ||
        outputs === undefined
      ) {
        return undefined;
      }
      const isAtRest =
        inputs.every((value) => value === 0) && outputs.every((value) => value === 0);
      if (isSilent(input) && isAtRest) return undefined;
      const channel = isSilent(input) ? new Float64Array(count) : getSamples(input);
      if (channel === undefined) return undefined;
      const filtered = filterChannel(channel, filters, { inputs, outputs });
      return createTuple([
        createSamples(shapes, filtered),
        createTuple([createSamples(shapes, inputs), createSamples(shapes, outputs)]),
      ]);
    }),
    define("WaveConvolved", 3, (args) => {
      const past = getSamples(getValue(args[0]));
      const response = getSamples(getValue(args[1]));
      const count = getValue(args[2]);
      return past === undefined || response === undefined || typeof count !== "number"
        ? undefined
        : createSamples(shapes, convolveChannel(past, response, count));
    }),
  ];
};

const VIDEO_PAGE = 256;

const VIDEO_FIELDS = {
  coefficients: createField("coefficients"),
  coefficientUpdates: createField("coefficientUpdates"),
  vectors: createField("vectors"),
  vectorUpdates: createField("vectorUpdates"),
  blockModes: createField("blockModes"),
  steadyQuantizers: createField("steadyQuantizers"),
  otherQuantizers: createField("otherQuantizers"),
  width: createField("width"),
  height: createField("height"),
  lumaModes: createField("lumaModes"),
  chromaModes: createField("chromaModes"),
  isAbsolute: createField("isAbsolute"),
  segmentQuantizers: createField("segmentQuantizers"),
  segmentLevels: createField("segmentLevels"),
  segments: createField("segments"),
  deltas: createField("deltas"),
  last: createField("last"),
  golden: createField("golden"),
  other: createField("other"),
  pages: createField("pages"),
  size: createField("size"),
  quantizer: createField("quantizer"),
  frame: createField("frame"),
  isKept: createField("isKept"),
  bytes: createField("bytes"),
};

const getIntegers = (value: Value | undefined) => {
  const items = getList(value);
  if (items === undefined) return undefined;
  const integers = new Int16Array(items.length);
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (typeof item !== "number") return undefined;
    integers[index] = item;
  }
  return integers;
};

const getBlockOctets = (block: Value | undefined) => {
  const size = getField(block, VIDEO_FIELDS.size);
  const pages = getList(getField(block, VIDEO_FIELDS.pages));
  if (typeof size !== "number" || pages === undefined) return undefined;
  const octets = new Uint8Array(size);
  for (let index = 0; index < pages.length; index++) {
    const page = getList(pages[index]);
    if (page === undefined) return undefined;
    const from = index * VIDEO_PAGE;
    for (let place = 0; place < page.length; place++) {
      const octet = page[place];
      if (typeof octet !== "number") return undefined;
      octets[from + place] = octet;
    }
  }
  return octets;
};

const createOctetBlock = (shape: Shape, octets: Uint8Array) => {
  const pages: Value[] = [];
  for (let from = 0; from < octets.length; from += VIDEO_PAGE) {
    pages.push(createTuple([...octets.subarray(from, from + VIDEO_PAGE)]));
  }
  return shape([octets.length, createTuple(pages)]);
};

const getVideoTables = (value: Value | undefined): VideoTables | undefined => {
  const coefficients = getOctets(getField(value, VIDEO_FIELDS.coefficients));
  const coefficientUpdates = getOctets(getField(value, VIDEO_FIELDS.coefficientUpdates));
  const vectors = getOctets(getField(value, VIDEO_FIELDS.vectors));
  const vectorUpdates = getOctets(getField(value, VIDEO_FIELDS.vectorUpdates));
  const blockModes = getOctets(getField(value, VIDEO_FIELDS.blockModes));
  const steadyQuantizers = getIntegers(getField(value, VIDEO_FIELDS.steadyQuantizers));
  const otherQuantizers = getIntegers(getField(value, VIDEO_FIELDS.otherQuantizers));
  return coefficients &&
    coefficientUpdates &&
    vectors &&
    vectorUpdates &&
    blockModes &&
    steadyQuantizers &&
    otherQuantizers
    ? {
        coefficients,
        coefficientUpdates,
        vectors,
        vectorUpdates,
        blockModes,
        steadyQuantizers,
        otherQuantizers,
      }
    : undefined;
};

const getVideoMemory = (value: Value | undefined): VideoMemory | undefined => {
  const width = getField(value, VIDEO_FIELDS.width);
  const height = getField(value, VIDEO_FIELDS.height);
  const coefficients = getOctets(getField(value, VIDEO_FIELDS.coefficients));
  const lumaModes = getOctets(getField(value, VIDEO_FIELDS.lumaModes));
  const chromaModes = getOctets(getField(value, VIDEO_FIELDS.chromaModes));
  const vectors = getOctets(getField(value, VIDEO_FIELDS.vectors));
  const segmentQuantizers = getIntegers(getField(value, VIDEO_FIELDS.segmentQuantizers));
  const segmentLevels = getIntegers(getField(value, VIDEO_FIELDS.segmentLevels));
  const segments = getOctets(getField(value, VIDEO_FIELDS.segments));
  const deltas = getIntegers(getField(value, VIDEO_FIELDS.deltas));
  const lastBlock = getField(value, VIDEO_FIELDS.last);
  const goldenBlock = getField(value, VIDEO_FIELDS.golden);
  const otherBlock = getField(value, VIDEO_FIELDS.other);
  const last = getBlockOctets(lastBlock);
  const golden = goldenBlock === lastBlock ? last : getBlockOctets(goldenBlock);
  const other = otherBlock === goldenBlock ? golden : getBlockOctets(otherBlock);
  return typeof width === "number" &&
    typeof height === "number" &&
    coefficients &&
    lumaModes &&
    chromaModes &&
    vectors &&
    segmentQuantizers &&
    segmentLevels &&
    segments &&
    deltas &&
    last &&
    golden &&
    other
    ? {
        width,
        height,
        coefficients,
        lumaModes,
        chromaModes,
        vectors,
        isAbsolute: getField(value, VIDEO_FIELDS.isAbsolute) === true,
        segmentQuantizers,
        segmentLevels,
        segments,
        deltas,
        last,
        golden,
        other,
      }
    : undefined;
};

const getVideoPlanes = (value: Value | undefined) => {
  const items = getList(value);
  if (items === undefined) return undefined;
  const planes: VideoPlane[] = [];
  for (let index = 0; index < items.length; index++) {
    const width = getField(items[index], VIDEO_FIELDS.width);
    const height = getField(items[index], VIDEO_FIELDS.height);
    const octets = getOctets(getField(items[index], VIDEO_FIELDS.bytes));
    if (typeof width !== "number" || typeof height !== "number" || octets === undefined) {
      return undefined;
    }
    planes.push({ width, height, octets });
  }
  return planes;
};

const createVideoOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const blockShape = createShape(["size", "pages"]);
  const decodedShape = createShape(["memory", "frame", "isShown"]);
  const encodedShape = createShape(["bytes", "frame"]);
  const planeShape = createShape(["width", "height", "bytes"]);
  const memoryShape = createShape([
    "width",
    "height",
    "coefficients",
    "lumaModes",
    "chromaModes",
    "vectors",
    "isAbsolute",
    "segmentQuantizers",
    "segmentLevels",
    "segments",
    "deltas",
    "last",
    "golden",
    "other",
  ]);
  return [
    define("VpRun", 3, (args) => {
      const tables = getVideoTables(getValue(args[0]));
      const old = getValue(args[1]);
      const memory = getVideoMemory(old);
      const octets = getOctets(getValue(args[2]));
      if (tables === undefined || octets === undefined) return undefined;
      const decoded = decodeVideo(tables, memory, octets);
      if (decoded === undefined) return undefined;
      const next = decoded.memory;
      const frame = createOctetBlock(blockShape, decoded.frame);
      const getBlock = (reference: Uint8Array) =>
        reference === decoded.frame
          ? frame
          : (getField(
              old,
              reference === memory?.last
                ? VIDEO_FIELDS.last
                : reference === memory?.golden
                  ? VIDEO_FIELDS.golden
                  : VIDEO_FIELDS.other,
            ) ?? frame);
      return decodedShape([
        memoryShape([
          next.width,
          next.height,
          createTuple([...next.coefficients]),
          createTuple([...next.lumaModes]),
          createTuple([...next.chromaModes]),
          createTuple([...next.vectors]),
          next.isAbsolute,
          createTuple([...next.segmentQuantizers]),
          createTuple([...next.segmentLevels]),
          createTuple([...next.segments]),
          createTuple([...next.deltas]),
          getBlock(next.last),
          getBlock(next.golden),
          getBlock(next.other),
        ]),
        frame,
        decoded.isShown,
      ]);
    }),
    define("VpPack", 3, (args) => {
      const tables = getVideoTables(getValue(args[0]));
      const lastBlock = getValue(args[1]);
      const last = getBlockOctets(lastBlock);
      const source = getValue(args[2]);
      const width = getField(source, VIDEO_FIELDS.width);
      const height = getField(source, VIDEO_FIELDS.height);
      const quantizer = getField(source, VIDEO_FIELDS.quantizer);
      const frame = getBlockOctets(getField(source, VIDEO_FIELDS.frame));
      if (
        tables === undefined ||
        (last === undefined && isFunctionValue(lastBlock)) ||
        typeof width !== "number" ||
        typeof height !== "number" ||
        typeof quantizer !== "number" ||
        frame === undefined
      ) {
        return undefined;
      }
      const isKept = getField(source, VIDEO_FIELDS.isKept) === true;
      const encoded = encodeVideo(tables, { width, height, quantizer, frame, isKept }, last);
      return encodedShape([
        createTuple(encoded.octets),
        createOctetBlock(blockShape, encoded.frame),
      ]);
    }),
    define("VpShaded", 3, (args) => {
      const octets = getOctets(getValue(args[0]));
      const width = getValue(args[1]);
      const height = getValue(args[2]);
      if (octets === undefined || typeof width !== "number" || typeof height !== "number") {
        return undefined;
      }
      return createTuple(
        shadeVideo(octets, width, height).map((plane) =>
          planeShape([plane.width, plane.height, createTuple([...plane.octets])]),
        ),
      );
    }),
    define("VpFitted", 3, (args) => {
      const planes = getVideoPlanes(getValue(args[0]));
      const width = getValue(args[1]);
      const height = getValue(args[2]);
      return planes === undefined || typeof width !== "number" || typeof height !== "number"
        ? undefined
        : createOctetBlock(blockShape, fitVideo(planes, width, height));
    }),
  ];
};

const createPictureOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  const blockShape = createShape(["size", "pages"]);
  const defineDecoder = (name: string, decode: typeof decodeLossless) =>
    define(name, 4, (args) => {
      const offsets = getIntegers(getValue(args[0]));
      const octets = getOctets(getValue(args[1]));
      const width = getValue(args[2]);
      const height = getValue(args[3]);
      if (
        offsets === undefined ||
        octets === undefined ||
        typeof width !== "number" ||
        typeof height !== "number"
      ) {
        return undefined;
      }
      const decoded = decode(offsets, octets, width, height);
      return decoded && createOctetBlock(blockShape, decoded);
    });
  return [
    defineDecoder("WebpLossless", decodeLossless),
    defineDecoder("WebpAlpha", decodeAlpha),
    define("WebpColored", 4, (args) => {
      const frame = getBlockOctets(getValue(args[0]));
      const alphaBlock = getValue(args[1]);
      const alphas = getBlockOctets(alphaBlock);
      const width = getValue(args[2]);
      const height = getValue(args[3]);
      if (
        frame === undefined ||
        (alphas === undefined && isFunctionValue(alphaBlock)) ||
        typeof width !== "number" ||
        typeof height !== "number"
      ) {
        return undefined;
      }
      return createOctetBlock(blockShape, colorFrame(frame, alphas, width, height));
    }),
  ];
};

const CANVAS_FIELDS = {
  edges: createField("edges"),
  isEvenOdd: createField("isEvenOdd"),
  box: createField("box"),
  top: createField("top"),
  bottom: createField("bottom"),
  x: createField("x"),
  run: createField("run"),
  way: createField("way"),
};

const getCanvasBox = (value: Value | undefined): CanvasBox | undefined => {
  const sides = getList(value);
  if (sides?.length !== 4) return undefined;
  const left = sides[0];
  const top = sides[1];
  const width = sides[2];
  const height = sides[3];
  return typeof left === "number" &&
    typeof top === "number" &&
    typeof width === "number" &&
    typeof height === "number"
    ? { left, top, width, height }
    : undefined;
};

const getCanvasEdges = (value: Value | undefined): CanvasEdges | undefined => {
  const items = getList(value);
  if (items === undefined) return undefined;
  const edges = {
    tops: new Float64Array(items.length),
    bottoms: new Float64Array(items.length),
    places: new Float64Array(items.length),
    runs: new Float64Array(items.length),
    ways: new Int8Array(items.length),
  };
  for (let index = 0; index < items.length; index++) {
    const top = getNumber(getField(items[index], CANVAS_FIELDS.top));
    const bottom = getNumber(getField(items[index], CANVAS_FIELDS.bottom));
    const place = getNumber(getField(items[index], CANVAS_FIELDS.x));
    const run = getNumber(getField(items[index], CANVAS_FIELDS.run));
    const way = getField(items[index], CANVAS_FIELDS.way);
    if (
      top === undefined ||
      bottom === undefined ||
      place === undefined ||
      run === undefined ||
      typeof way !== "number"
    ) {
      return undefined;
    }
    edges.tops[index] = top;
    edges.bottoms[index] = bottom;
    edges.places[index] = place;
    edges.runs[index] = run;
    edges.ways[index] = way;
  }
  return edges;
};

const createCanvasOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  return [
    define("CanvasCover", 2, (args) => {
      const shape = getValue(args[0]);
      const box = getCanvasBox(getValue(args[1]));
      const reach = getCanvasBox(getField(shape, CANVAS_FIELDS.box));
      const edges = getCanvasEdges(getField(shape, CANVAS_FIELDS.edges));
      if (box === undefined || reach === undefined || edges === undefined) return undefined;
      const isEvenOdd = getField(shape, CANVAS_FIELDS.isEvenOdd) === true;
      return createTuple([...coverShape(edges, isEvenOdd, reach, box)]);
    }),
  ];
};

const findUnits = (units: Value[], sought: Value[], from: number) => {
  const last = units.length - sought.length;
  for (let index = from; index <= last; index++) {
    let count = 0;
    while (count < sought.length && units[index + count] === sought[count]) count++;
    if (count === sought.length) return index + 1;
  }
  return 0;
};

const createWebOperators = (callReplaced: CallReplaced): Builtin[] => {
  const define = createDefine(callReplaced);
  return [
    ...createAudioOperators(callReplaced),
    ...createVideoOperators(callReplaced),
    ...createPictureOperators(callReplaced),
    ...createCanvasOperators(callReplaced),
    define("TourSeen", 3, (args) => {
      const state = getValue(args[0]);
      const start = getValue(args[1]);
      const names = getValue(args[2]);
      return state === undefined || start === undefined || names === undefined
        ? undefined
        : getHeapViewDigest(state, start, names);
    }),
    define("WebMoveObject", 3, (args) => {
      const source = getValue(args[0]);
      const offset = getValue(args[1]);
      const page = getValue(args[2]);
      return isFunctionValue(source) && typeof offset === "number" && typeof page === "number"
        ? new MovedObject(source, offset, page)
        : undefined;
    }),
    define("FetchFind", 3, (args) => {
      const units = getList(getValue(args[0]));
      const sought = getList(getValue(args[1]));
      const from = getValue(args[2]);
      return units === undefined || sought === undefined || typeof from !== "number" || from < 1
        ? undefined
        : findUnits(units, sought, from - 1);
    }),
    define("DigestOf", 2, (args) => {
      const name = getValue(args[0]);
      const octets = getOctets(getValue(args[1]));
      const digest =
        typeof name === "string" && octets !== undefined ? getDigest(name, octets) : undefined;
      return digest && createTuple([...digest]);
    }),
    define("StretchFrom", 5, (args) => {
      const name = getValue(args[0]);
      const padded = getOctets(getValue(args[1]));
      const last = getOctets(getValue(args[2]));
      const sum = getOctets(getValue(args[3]));
      const count = getValue(args[4]);
      if (typeof name !== "string" || typeof count !== "number") return undefined;
      if (padded === undefined || last === undefined || sum === undefined) return undefined;
      const stretched = stretchDigest(name, padded, last, sum, count);
      return stretched && createTuple([...stretched]);
    }),
    define("SpongeRun", 5, (args) => {
      const octets = getOctets(getValue(args[0]));
      const rate = getValue(args[1]);
      const suffix = getValue(args[2]);
      const rounds = getValue(args[3]);
      const size = getValue(args[4]);
      return octets === undefined ||
        typeof rate !== "number" ||
        typeof suffix !== "number" ||
        typeof rounds !== "number" ||
        typeof size !== "number"
        ? undefined
        : createTuple([...runSponge(octets, rate, suffix, rounds, size)]);
    }),
    define("BlakeOf", 2, (args) => {
      const octets = getOctets(getValue(args[0]));
      const size = getValue(args[1]);
      return octets === undefined || typeof size !== "number"
        ? undefined
        : createTuple([...getBlake(octets, size)]);
    }),
    define("ArgonFill", 5, (args) => {
      const starts = getList(getValue(args[0]));
      const lanes = getValue(args[1]);
      const columns = getValue(args[2]);
      const passes = getValue(args[3]);
      const type = getValue(args[4]);
      if (
        starts === undefined ||
        typeof lanes !== "number" ||
        typeof columns !== "number" ||
        typeof passes !== "number" ||
        typeof type !== "number"
      ) {
        return undefined;
      }
      const memory = new Uint32Array(starts.length * ARGON_HALVES);
      for (let block = 0; block < starts.length; block++) {
        if (block % columns < 2 && !readBlock(starts[block], memory, block * ARGON_HALVES)) {
          return undefined;
        }
      }
      return createBlock(fillArgon(memory, { lanes, columns, passes, type }));
    }),
    define("BigPower", 3, (args) => {
      const base = getNatural(getValue(args[0]));
      const exponent = getNatural(getValue(args[1]));
      const modulus = getNatural(getValue(args[2]));
      if (base === undefined || exponent === undefined || !modulus) return undefined;
      return createNatural(raisePower(base, exponent, modulus));
    }),
  ];
};

export interface Natives {
  getOverrides: (
    name: string,
    callReplaced: CallReplaced,
    definitionNames: readonly string[],
    maxHeapObjects: number | undefined,
    learner?: HostLearner,
  ) => Builtin[] | undefined;
  createNativeCompiler: typeof createNativeCompiler;
}

export const natives: Natives = {
  getOverrides: (name, callReplaced, definitionNames, maxHeapObjects, learner) => {
    if (name === "ESCanonical") {
      return [
        ...JS_TLA_CANONICAL_OPERATORS,
        ...JS_TLA_REFINED_OPERATORS,
        createDefine(callReplaced)("RandomStepEnd", 2, (args) => {
          const state = getValue(args[0]);
          return hasNoStepDraw(state) ? state : undefined;
        }),
      ];
    }
    if (name === "ESNative") {
      return [...createPlainOperators(callReplaced), ...createJsTlaNativeOperators(callReplaced)];
    }
    if (name === "ESBigNat") return createEsBigNatOperators(callReplaced);
    if (name === "ESNumber") return createEsNumberOperators(callReplaced);
    if (name === "ESRuntime") return createEsRuntimeOperators(callReplaced, maxHeapObjects);
    if (name === "ESDom") return createWebOperators(callReplaced);
    if (name === "ProgramCode") {
      return createJsTlaProgramOperators(callReplaced, definitionNames, learner);
    }
    return undefined;
  },
  createNativeCompiler,
};
