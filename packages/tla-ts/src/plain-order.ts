import { DEOPT, HELPERS, isSame, type Plain, type RecPool } from "./typed-tier-runtime";

interface PackedItems {
  len: number;
  bits: number;
  mask: number;
}

/** The order that TLC gives to the values of a type. */
export type PlainOrder =
  | PlainOrderLink
  | { kind: "number" }
  | { kind: "rank" }
  | { kind: "mixed" }
  | { kind: "option" }
  | { kind: "mask" }
  | { kind: "atomMask" }
  | { kind: "recordMask"; pool: RecPool }
  | { kind: "packed"; pack: PackedItems; isRanked: boolean }
  | { kind: "list"; item: PlainOrder; isLengthFirst: boolean }
  | { kind: "tuple"; items: PlainOrder[]; isNullable: boolean }
  | { kind: "fields"; fields: PlainOrderField[] }
  | { kind: "map"; keys: PlainOrder; values: PlainOrder; isMixedKeyed: boolean }
  | { kind: "tagged"; shapes: PlainOrderField[][]; shapeOrder: number[] };

/** Stands for the order of a type inside that type. */
export interface PlainOrderLink {
  kind: "link";
  order: PlainOrder | undefined;
}

export interface PlainOrderField {
  position: number;
  order: PlainOrder;
}

/** Where the shape of a result comes from. */
export type PlainFunctionResult =
  | "boolean"
  | "number"
  | "words"
  | "positions"
  | "unknown"
  | "first"
  | "mixed"
  | "joined"
  | "pair"
  | "flat"
  | "value";

const MAXIMUM_INSERTION_SORT = 32;
const MAXIMUM_SCANNED_KEYS = 16;

/** A compiled function that stands in for a generated one. */
export class PlainFunction {
  readonly result: PlainFunctionResult;
  readonly run: (...inputs: Plain[]) => Plain;

  constructor(result: PlainFunctionResult, run: (...inputs: Plain[]) => Plain) {
    this.result = result;
    this.run = run;
  }
}

const getItems = (value: Plain): Plain[] => {
  if (typeof value !== "object") throw DEOPT;
  return value;
};

const compareFields = (
  ranks: Int32Array,
  fields: PlainOrderField[],
  left: Plain[],
  right: Plain[],
) => {
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    const position = field.position;
    const comparison = comparePlain(ranks, field.order, left[position], right[position]);
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const comparePacked = (
  ranks: Int32Array,
  pack: PackedItems,
  isRanked: boolean,
  left: number,
  right: number,
) => {
  for (let index = 0; index < pack.len; index++) {
    const leftItem = (left >>> (index * pack.bits)) & pack.mask;
    const rightItem = (right >>> (index * pack.bits)) & pack.mask;
    const comparison = isRanked ? ranks[leftItem] - ranks[rightItem] : leftItem - rightItem;
    if (comparison !== 0) return comparison;
  }
  return 0;
};

export const comparePlain = (
  ranks: Int32Array,
  order: PlainOrder,
  left: Plain,
  right: Plain,
): number => {
  if (left === right) return 0;
  if (order.kind === "link") {
    if (order.order === undefined) throw DEOPT;
    return comparePlain(ranks, order.order, left, right);
  }
  if (typeof left !== "object" || typeof right !== "object") {
    if (order.kind === "tuple" && order.isNullable) {
      if (typeof left === "object") return 1;
      return typeof right === "object" ? -1 : ranks[Number(left)] - ranks[Number(right)];
    }
    if (order.kind === "option") return HELPERS.compareOption(ranks, left, right);
    if (typeof left === "object" || typeof right === "object") throw DEOPT;
    const first = Number(left);
    const second = Number(right);
    switch (order.kind) {
      case "number":
        return first - second;
      case "rank":
        return ranks[first] - ranks[second];
      case "mixed":
        return HELPERS.compareMixed(ranks, first, second);
      case "mask":
        return HELPERS.compareMasks(first, second);
      case "atomMask":
        return HELPERS.compareStrMasks(ranks, first, second);
      case "recordMask":
        return order.pool.compareMasks(first, second);
      case "packed":
        return comparePacked(ranks, order.pack, order.isRanked, first, second);
    }
    throw DEOPT;
  }
  switch (order.kind) {
    case "list": {
      if (order.isLengthFirst && left.length !== right.length) return left.length - right.length;
      const item = order.item;
      for (let index = 0; index < left.length; index++) {
        const comparison = comparePlain(ranks, item, left[index], right[index]);
        if (comparison !== 0) return comparison;
      }
      return 0;
    }
    case "tuple": {
      if (left.length !== right.length) return left.length - right.length;
      for (let index = 0; index < left.length; index++) {
        const comparison = comparePlain(ranks, order.items[index], left[index], right[index]);
        if (comparison !== 0) return comparison;
      }
      return 0;
    }
    case "fields":
      return compareFields(ranks, order.fields, left, right);
    case "map": {
      const leftKeys = getItems(left[0]);
      const rightKeys = getItems(right[0]);
      if (order.isMixedKeyed && HELPERS.isKeyClash(leftKeys.map(Number), rightKeys.map(Number))) {
        throw DEOPT;
      }
      const comparison = comparePlain(ranks, order.keys, leftKeys, rightKeys);
      return comparison === 0 ? comparePlain(ranks, order.values, left[1], right[1]) : comparison;
    }
    case "tagged": {
      const leftTag = Number(left[0]);
      const rightTag = Number(right[0]);
      return leftTag === rightTag
        ? compareFields(ranks, order.shapes[leftTag], left, right)
        : order.shapeOrder[leftTag * order.shapes.length + rightTag];
    }
  }
  throw DEOPT;
};

/** The functions that the generator writes for the sets and keys of a type. */
export const createSetFunctions = (ranks: Int32Array, order: PlainOrder) => {
  const compare = (left: Plain, right: Plain) => comparePlain(ranks, order, left, right);
  const search = (items: Plain[], item: Plain) => {
    let low = 0;
    for (let high = items.length; low < high;) {
      const middle = (low + high) >>> 1;
      if (compare(items[middle], item) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const find = (items: Plain[], item: Plain) => {
    for (let low = 0, high = items.length - 1; low <= high;) {
      const middle = (low + high) >>> 1;
      const comparison = compare(items[middle], item);
      if (comparison === 0) return middle;
      if (comparison < 0) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  };
  const findScanned = (items: Plain[], item: Plain) =>
    items.length <= MAXIMUM_SCANNED_KEYS ? items.indexOf(item) : find(items, item);
  const add = (items: Plain[], item: Plain) => {
    const position = search(items, item);
    if (position < items.length && compare(items[position], item) === 0) return items;
    if (items.length === HELPERS.maximumSetSize()) throw DEOPT;
    const result: Plain[] = [];
    for (let index = 0; index < position; index++) result.push(items[index]);
    result.push(item);
    for (let index = position; index < items.length; index++) result.push(items[index]);
    return result;
  };
  const remove = (items: Plain[], item: Plain) => {
    let position = 0;
    if (items.length === 0 || items[0] !== item) {
      position = search(items, item);
      if (position === items.length || compare(items[position], item) !== 0) return items;
    }
    const result: Plain[] = [];
    for (let index = 0; index < position; index++) result.push(items[index]);
    for (let index = position + 1; index < items.length; index++) result.push(items[index]);
    return result;
  };
  const merge = (
    left: Plain[],
    right: Plain[],
    isCommonKept: boolean,
    isLeftKept: boolean,
    isRightKept: boolean,
  ) => {
    const result: Plain[] = [];
    let leftIndex = 0;
    let rightIndex = 0;
    while (leftIndex < left.length && rightIndex < right.length) {
      const comparison = compare(left[leftIndex], right[rightIndex]);
      if (comparison === 0) {
        if (isCommonKept) result.push(left[leftIndex]);
        leftIndex++;
        rightIndex++;
      } else if (comparison < 0) {
        if (isLeftKept) result.push(left[leftIndex]);
        leftIndex++;
      } else {
        if (isRightKept) result.push(right[rightIndex]);
        rightIndex++;
      }
    }
    if (isLeftKept) for (; leftIndex < left.length; leftIndex++) result.push(left[leftIndex]);
    if (isRightKept) {
      for (; rightIndex < right.length; rightIndex++) result.push(right[rightIndex]);
    }
    return result;
  };
  const isSubset = (left: Plain[], right: Plain[]) => {
    let position = 0;
    for (let index = 0; index < left.length; index++) {
      const item = left[index];
      while (position < right.length && compare(right[position], item) < 0) position++;
      if (position === right.length || compare(right[position], item) !== 0) return false;
      position++;
    }
    return true;
  };
  const unite = (left: Plain[], right: Plain[]) => {
    if (left.length + right.length > HELPERS.maximumSetSize()) throw DEOPT;
    if (right.length === 1) return add(left, right[0]);
    return left.length === 1 ? add(right, left[0]) : merge(left, right, true, true, true);
  };
  const normalizeMany = (items: Plain[]) => {
    let ascending = 1;
    while (ascending < items.length && compare(items[ascending - 1], items[ascending]) < 0) {
      ascending++;
    }
    if (ascending === items.length) return items;
    items.sort(compare);
    let kept = 1;
    for (let index = 1; index < items.length; index++) {
      if (compare(items[index - 1], items[index]) !== 0) items[kept++] = items[index];
    }
    items.length = kept;
    return items;
  };
  const normalize = (items: Plain[]) => {
    if (items.length > HELPERS.maximumSetSize()) throw DEOPT;
    if (items.length > MAXIMUM_INSERTION_SORT) return normalizeMany(items);
    let size = 0;
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      let position = size;
      let comparison = 1;
      for (; position > 0; position--) {
        comparison = compare(item, items[position - 1]);
        if (comparison >= 0) break;
      }
      if (comparison === 0) continue;
      for (let moved = size; moved > position; moved--) items[moved] = items[moved - 1];
      items[position] = item;
      size++;
    }
    items.length = size;
    return items;
  };
  const pair = (left: Plain, right: Plain) => {
    const comparison = compare(right, left);
    if (comparison === 0) return [left];
    return comparison > 0 ? [left, right] : [right, left];
  };
  const getValue = (map: Plain[], position: number) => {
    if (position === -1) throw DEOPT;
    return getItems(map[1])[position];
  };
  const lookup = (map: Plain, getPosition: (keys: Plain[], key: Plain) => number, key: Plain) => {
    const parts = getItems(map);
    return getValue(parts, getPosition(getItems(parts[0]), key));
  };
  return new Map<string, PlainFunction>([
    ["compare", new PlainFunction("number", compare)],
    ["member", new PlainFunction("boolean", (items, item) => find(getItems(items), item) !== -1)],
    [
      "subset",
      new PlainFunction("boolean", (left, right) => isSubset(getItems(left), getItems(right))),
    ],
    ["unionAdd", new PlainFunction("first", (items, item) => add(getItems(items), item))],
    ["union", new PlainFunction("joined", (left, right) => unite(getItems(left), getItems(right)))],
    [
      "intersect",
      new PlainFunction("first", (left, right) =>
        merge(getItems(left), getItems(right), true, false, false),
      ),
    ],
    [
      "difference",
      new PlainFunction("first", (left, right) => {
        const removed = getItems(right);
        return removed.length === 1
          ? remove(getItems(left), removed[0])
          : merge(getItems(left), removed, false, true, false);
      }),
    ],
    ["exclude", new PlainFunction("first", (items, item) => remove(getItems(items), item))],
    ["normalize", new PlainFunction("first", (items) => normalize(getItems(items)))],
    ["pair", new PlainFunction("pair", pair)],
    ["findKey", new PlainFunction("number", (keys, key) => find(getItems(keys), key))],
    [
      "findScannedKey",
      new PlainFunction("number", (keys, key) => findScanned(getItems(keys), key)),
    ],
    ["lookup", new PlainFunction("value", (map, key) => lookup(map, find, key))],
    ["lookupScanned", new PlainFunction("value", (map, key) => lookup(map, findScanned, key))],
  ]);
};

/** Stands for `undefined` where a rule expects an array. */
export const MISSING: Plain[] = [];

export const SAME = new PlainFunction("boolean", (left, right) => isSame(left, right));

export const NEW_ARRAY = new PlainFunction(
  "unknown",
  // eslint-disable-next-line unicorn/no-new-array
  (length) => new Array<Plain>(Number(length)),
);

export const CONCAT = new PlainFunction("joined", (left, right) =>
  getItems(left).concat(getItems(right)),
);

export const FLAT = new PlainFunction("flat", (items) => getItems(items).flatMap(getItems));

const getWords = (value: Plain) => getItems(value).map(Number);

/** The helpers that take or return arrays. */
export const ARRAY_FUNCTIONS = new Map<string, PlainFunction>([
  ["same", SAME],
  [
    "sameScalars",
    new PlainFunction("boolean", (left, right) =>
      HELPERS.sameScalars(getItems(left), getItems(right)),
    ),
  ],
  [
    "sameMixedKeyed",
    new PlainFunction("boolean", (left, right) => {
      if (HELPERS.isKeyClash(getWords(getItems(left)[0]), getWords(getItems(right)[0])))
        throw DEOPT;
      return isSame(left, right);
    }),
  ],
  ["bits", new PlainFunction("words", (mask) => HELPERS.bits(Number(mask)))],
  [
    "interval",
    new PlainFunction("words", (low, high) => HELPERS.interval(Number(low), Number(high))),
  ],
  ["intervalEnd", new PlainFunction("number", (items) => HELPERS.intervalEnd(getItems(items)))],
  [
    "odometer",
    new PlainFunction("positions", (items, low, high) => {
      const positions = HELPERS.odometer(getItems(items), Number(low), Number(high));
      return positions === undefined ? MISSING : [...positions];
    }),
  ],
  [
    "advance",
    new PlainFunction("positions", (positions, base) => {
      const digits = getItems(positions);
      for (let index = digits.length - 1; index >= 0; index--) {
        const digit = Number(digits[index]) + 1;
        digits[index] = digit < Number(base) ? digit : 0;
        if (digit < Number(base)) return digits;
      }
      return MISSING;
    }),
  ],
  [
    "subSeq",
    new PlainFunction("first", (items, start, end) =>
      HELPERS.subSeq(getItems(items), Number(start), Number(end)),
    ),
  ],
  [
    "pick",
    new PlainFunction("first", (items, positions) => {
      const source = getItems(items);
      const digits = getItems(positions);
      const picked: Plain[] = [];
      for (let index = 0; index < digits.length; index++)
        picked.push(source[Number(digits[index])]);
      return picked;
    }),
  ],
]);
