import ts from "@typescript/typescript6";
import { getOffset } from "./arithmetic";
import { getTypeName, isOpaque, isPrimitive, JsObject, Symbolic, type JsValue } from "./values";

const Kind = ts.SyntaxKind;

const MINUS_ZERO = Symbol("-0");

const MOST_CONSTANTS = 8;

const MOST_SCALE = 1024;

export type PartType = "bigint" | "boolean" | "function" | "number" | "object" | "string";

/** Every number that is `start` plus a multiple of 1 / `scale` from `low` to `high`. */
export interface Range {
  kind: "range";
  start: Symbolic | undefined;
  low: number;
  high: number;
  scale: number;
}

/** Some of the values that a variable can hold: one value, a range of numbers, or any value of a type. */
export type Part =
  | { kind: "constant"; value: JsValue }
  | Range
  | {
      kind: "type";
      type: PartType;
      /** Whether every one of the values is a bigint of at least 0 or a text of digits only. */
      isNatural: boolean;
    };

/** The values that an expression can have, or nothing where they aren't known. */
export type Values = readonly Part[] | undefined;

type ApplyOperator = (kind: ts.SyntaxKind, left: JsValue, right: JsValue) => JsValue | undefined;

const ANY_INTEGER: Range = {
  kind: "range",
  start: undefined,
  low: -Infinity,
  high: Infinity,
  scale: 1,
};

const SMALL_INTEGER: Range = { ...ANY_INTEGER, low: -(2 ** 31), high: 2 ** 31 - 1 };

const UNSIGNED_INTEGER: Range = { ...ANY_INTEGER, low: 0, high: 2 ** 32 - 1 };

const TRUTH_RANGE: Range = { ...ANY_INTEGER, low: 0, high: 1 };

const FALSY_VALUES: Record<PartType, readonly JsValue[]> = {
  bigint: [0n],
  boolean: [false],
  function: [],
  number: [0, -0, NaN],
  object: [],
  string: [""],
};

const BOOLEAN_OPERATORS = new Set<ts.SyntaxKind>([
  Kind.EqualsEqualsToken,
  Kind.EqualsEqualsEqualsToken,
  Kind.ExclamationEqualsToken,
  Kind.ExclamationEqualsEqualsToken,
  Kind.GreaterThanToken,
  Kind.GreaterThanEqualsToken,
  Kind.InKeyword,
  Kind.InstanceOfKeyword,
  Kind.LessThanToken,
  Kind.LessThanEqualsToken,
]);

const BIT_OPERATORS = new Set<ts.SyntaxKind>([
  Kind.AmpersandToken,
  Kind.BarToken,
  Kind.CaretToken,
  Kind.GreaterThanGreaterThanToken,
  Kind.LessThanLessThanToken,
]);

export const createConstant = (value: JsValue): Part => ({ kind: "constant", value });

export const createTyped = (type: PartType): Part => ({ kind: "type", type, isNatural: false });

const isNaturalValue = (value: JsValue) =>
  typeof value === "bigint"
    ? value >= 0n
    : typeof value === "number"
      ? Number.isSafeInteger(value) && value >= 0
      : typeof value === "string" && /^\d*$/.test(value);

const isNatural = (part: Part) =>
  part.kind === "constant" ? isNaturalValue(part.value) : part.kind === "type" && part.isNatural;

const combineBigInts = (kind: ts.SyntaxKind, left: Part, right: Part): Part => {
  const isGrowing =
    kind === Kind.MinusToken
      ? right.kind === "constant" && typeof right.value === "bigint" && right.value <= 0n
      : isNatural(right);
  return { kind: "type", type: "bigint", isNatural: isNatural(left) && isGrowing };
};

const isHeldObject = (part: Part) =>
  part.kind === "constant" && (part.value instanceof JsObject || isOpaque(part.value));

const getType = (part: Part) =>
  part.kind === "range"
    ? "number"
    : part.kind === "type"
      ? part.type
      : part.value === null
        ? "null"
        : getTypeName(part.value);

const isPartType = (type: string): type is PartType => Object.hasOwn(FALSY_VALUES, type);

const getScale = (value: number) => {
  for (let scale = 1; scale <= MOST_SCALE; scale *= 2) {
    if (Number.isSafeInteger(value * scale)) return scale;
  }
  return undefined;
};

const getNumberRange = (value: JsValue): Range | undefined => {
  if (value instanceof Symbolic) {
    if (value.type === "boolean") return TRUTH_RANGE;
    return value.type === "number" ? { ...ANY_INTEGER, start: value, low: 0, high: 0 } : undefined;
  }
  if (typeof value !== "number" || Object.is(value, -0)) return undefined;
  const scale = getScale(value);
  return scale === undefined ? undefined : { ...ANY_INTEGER, low: value, high: value, scale };
};

const getDistance = (value: JsValue, start: JsValue): Range | undefined => {
  if (!(value instanceof Symbolic && start instanceof Symbolic)) return undefined;
  if (value.type !== "number" || start.type !== "number") return undefined;
  const known = getOffset(start.value);
  const moved = getOffset(value.value);
  const distance = Number(moved.offset - known.offset);
  return known.base === moved.base
    ? { ...ANY_INTEGER, start, low: distance, high: distance }
    : undefined;
};

const getPlace = (value: JsValue, start: JsValue) =>
  start === undefined && typeof value === "number"
    ? getNumberRange(value)
    : getDistance(value, start);

const getRange = (part: Part): Range | undefined => {
  if (part.kind === "range") return part;
  if (part.kind === "type") return part.type === "boolean" ? TRUTH_RANGE : undefined;
  const isConverted = typeof part.value === "boolean" || part.value === null;
  return getNumberRange(isConverted ? Number(part.value) : part.value);
};

const joinRanges = (first: Range, second: Range): Range => ({
  kind: "range",
  start: first.start,
  low: Math.min(first.low, second.low),
  high: Math.max(first.high, second.high),
  scale: Math.max(first.scale, second.scale),
});

const isWithin = (inner: Range, outer: Range) =>
  inner.low >= outer.low && inner.high <= outer.high && inner.scale <= outer.scale;

/** Collects the values that a variable can hold. Too many values of one type become a range or the whole type, so that a search over them ends. */
export const createCollector = () => {
  const constants = new Map<JsValue | typeof MINUS_ZERO, JsValue>();
  const ranges = new Map<Symbolic | undefined, Range>();
  const naturalTypes = new Map<PartType, boolean>();

  const dropConstants = (isDropped: (value: JsValue) => boolean) => {
    for (const [key, value] of constants) if (isDropped(value)) constants.delete(key);
  };

  const addType = (type: PartType, isNaturalPart: boolean) => {
    const isEveryNatural = isNaturalPart && naturalTypes.get(type) !== false;
    if (naturalTypes.get(type) === isEveryNatural) return false;
    naturalTypes.set(type, isEveryNatural);
    dropConstants((value) => isPrimitive(value) && getTypeName(value) === type);
    if (type === "number") ranges.clear();
    return true;
  };

  const addRange = (range: Range) => {
    if (naturalTypes.has("number")) return false;
    const known = ranges.get(range.start);
    if (known !== undefined) {
      if (isWithin(range, known)) return false;
      const joined = joinRanges(known, range);
      ranges.set(range.start, {
        ...joined,
        low: joined.low < known.low ? -Infinity : known.low,
        high: joined.high > known.high ? Infinity : known.high,
      });
      return true;
    }
    let joined = range;
    for (const value of constants.values()) {
      const inner = getPlace(value, range.start);
      if (inner !== undefined) joined = joinRanges(joined, inner);
    }
    dropConstants((value) => getPlace(value, range.start) !== undefined);
    ranges.set(range.start, joined);
    return true;
  };

  const findRange = (value: JsValue) => {
    for (const start of [...ranges.keys(), ...constants.values()]) {
      const range = getDistance(value, start);
      if (range !== undefined) return range;
    }
    return getNumberRange(value);
  };

  const addConstant = (value: JsValue) => {
    const type = getTypeName(value);
    const key = Object.is(value, -0) ? MINUS_ZERO : value;
    if (constants.has(key)) return false;
    if (isPartType(type) && !isOpaque(value) && naturalTypes.has(type)) {
      return addType(type, isNaturalValue(value));
    }
    const range = type === "number" ? findRange(value) : undefined;
    if (range !== undefined && ranges.has(range.start)) return addRange(range);
    constants.set(key, value);
    const isAlike = (other: JsValue) =>
      isPrimitive(other) && other !== null && getTypeName(other) === type;
    if ([...constants.values()].filter(isAlike).length <= MOST_CONSTANTS || !isPartType(type)) {
      return true;
    }
    if (range !== undefined) addRange(range);
    else addType(type, isNaturalValue(value));
    return true;
  };

  return {
    add: (part: Part) =>
      part.kind === "constant"
        ? addConstant(part.value)
        : part.kind === "range"
          ? addRange(part)
          : addType(part.type, part.isNatural),
    list: (): readonly Part[] => [
      ...[...constants.values()].map(createConstant),
      ...ranges.values(),
      ...[...naturalTypes].map((entry): Part => ({
        kind: "type",
        type: entry[0],
        isNatural: entry[1],
      })),
    ],
  };
};

const listInfinities = (signs: { isLow: boolean; isHigh: boolean }): readonly Part[] => [
  ...(signs.isLow ? [createConstant(-Infinity)] : []),
  ...(signs.isHigh ? [createConstant(Infinity)] : []),
];

const createRange = (range: Range): readonly Part[] => {
  const isExact = [range.low, range.high].every(
    (bound) => !Number.isFinite(bound) || Number.isSafeInteger(bound * range.scale),
  );
  return [isExact && range.scale <= MOST_SCALE ? range : createTyped("number")];
};

const addRanges = (left: Range, right: Range, options: { isTaken: boolean }): readonly Part[] => {
  const isTaken = options.isTaken;
  const scale = Math.max(left.scale, right.scale);
  if (right.start !== undefined && (isTaken || left.start !== undefined)) {
    return [{ ...ANY_INTEGER, scale }];
  }
  const range = {
    ...ANY_INTEGER,
    start: left.start ?? right.start,
    low: isTaken ? left.low - right.high : left.low + right.low,
    high: isTaken ? left.high - right.low : left.high + right.high,
    scale,
  };
  const isMeeting = (first: number, second: number) =>
    !Number.isFinite(first) && !Number.isFinite(second);
  return [
    ...createRange(range),
    ...listInfinities({
      isLow: isMeeting(left.low, isTaken ? right.high : right.low),
      isHigh: isMeeting(left.high, isTaken ? right.low : right.high),
    }),
  ];
};

const multiplyRanges = (left: Range, right: Range): readonly Part[] => {
  const scale = left.scale * right.scale;
  if (left.start !== undefined || right.start !== undefined) {
    return [
      ...createRange({ ...ANY_INTEGER, scale }),
      createConstant(-0),
      ...listInfinities({ isLow: true, isHigh: true }),
    ];
  }
  const products = [left.low, left.high].flatMap((first) =>
    [right.low, right.high].map((second) => (first === 0 || second === 0 ? 0 : first * second)),
  );
  const low = Math.min(...products);
  const high = Math.max(...products);
  const isNegative = left.low < 0 || right.low < 0;
  return [
    ...createRange({ ...ANY_INTEGER, low, high, scale }),
    ...(isNegative && low <= 0 && high >= 0 ? [createConstant(-0)] : []),
    ...listInfinities({ isLow: low === -Infinity, isHigh: high === Infinity }),
  ];
};

const isInfinite = (part: Part) =>
  part.kind === "constant" && (part.value === Infinity || part.value === -Infinity);

const combineNumbers = (kind: ts.SyntaxKind, left: Part, right: Part): readonly Part[] => {
  if (BIT_OPERATORS.has(kind)) return [SMALL_INTEGER];
  if (kind === Kind.GreaterThanGreaterThanGreaterThanToken) return [UNSIGNED_INTEGER];
  const first = getRange(left);
  const second = getRange(right);
  if (kind === Kind.PlusToken || kind === Kind.MinusToken) {
    if (isInfinite(left) && second !== undefined) return [left];
    if (isInfinite(right) && first !== undefined) {
      const isNegative =
        (right.kind === "constant" && right.value === Infinity) === (kind === Kind.MinusToken);
      return [createConstant(isNegative ? -Infinity : Infinity)];
    }
  }
  if (first !== undefined && second !== undefined) {
    if (kind === Kind.PlusToken) return addRanges(first, second, { isTaken: false });
    if (kind === Kind.MinusToken) return addRanges(first, second, { isTaken: true });
    if (kind === Kind.AsteriskToken) return multiplyRanges(first, second);
  }
  return [createTyped("number")];
};

/** Gets what an operator gives two values, or nothing where that isn't known. An operator that throws gives no values. */
export const combineParts = (
  kind: ts.SyntaxKind,
  left: Part,
  right: Part,
  apply: ApplyOperator,
): Values => {
  const values = [left, right].flatMap((part) =>
    part.kind === "constant" && isPrimitive(part.value) ? [part.value] : [],
  );
  if (values.length === 2) {
    const result = apply(kind, values[0], values[1]);
    return result === undefined ? [] : [createConstant(result)];
  }
  if (BOOLEAN_OPERATORS.has(kind)) return [createTyped("boolean")];
  if (isHeldObject(left) || isHeldObject(right)) return undefined;
  const kinds = [getType(left), getType(right)];
  if (kinds.includes("object") || kinds.includes("function")) return undefined;
  if (kind === Kind.PlusToken && kinds.includes("string")) {
    return [{ kind: "type", type: "string", isNatural: isNatural(left) && isNatural(right) }];
  }
  if (kinds.includes("bigint")) {
    return kinds[0] === kinds[1] ? [combineBigInts(kind, left, right)] : [];
  }
  return combineNumbers(kind, left, right);
};

/** Whether every part is text, so that adding anything to it gives text. */
export const isText = (parts: readonly Part[]) => parts.every((part) => getType(part) === "string");

/** Gets the values among some parts that are truthy, or those that are falsy. */
export const filterParts = (parts: readonly Part[], isKept: boolean): readonly Part[] =>
  parts.flatMap((part) => {
    if (part.kind === "constant") {
      const isSplit = part.value instanceof Symbolic || !isPrimitive(part.value);
      return (part.value instanceof JsObject ? isKept : isSplit || Boolean(part.value) === isKept)
        ? [part]
        : [];
    }
    if (isKept) return [part];
    if (part.kind === "type") return FALSY_VALUES[part.type].map(createConstant);
    return part.start !== undefined || (part.low <= 0 && part.high >= 0) ? [createConstant(0)] : [];
  });

/** Gets the values among some parts that are null or undefined, or those that aren't. */
export const filterMissing = (parts: readonly Part[], isKept: boolean): readonly Part[] =>
  parts.filter((part) => {
    if (part.kind !== "constant") return !isKept;
    return isOpaque(part.value) || (part.value === null || part.value === undefined) === isKept;
  });
