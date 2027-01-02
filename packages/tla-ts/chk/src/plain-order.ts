import {
  DEOPT,
  getSubsetOf,
  HELPERS,
  isSame,
  type Plain,
  type RecPool,
} from "./typed-tier-runtime";

const IS_COMMON_KEPT = true;
const IS_LEFT_KEPT = true;
const IS_RIGHT_KEPT = true;
const IS_LEFT_DROPPED = false;
const IS_RIGHT_DROPPED = false;
const IS_COMMON_DROPPED = false;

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
  | { kind: "clashing" }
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

const SEARCHED_RATIO = 6;
const MAXIMUM_PACKED_NUMBERS = 3;
const PACKED_LIMIT = 1024;
const PACKED_OFFSET = 512;
const MAXIMUM_INSERTION_SORT = 32;
const MAXIMUM_SCANNED_KEYS = 16;

export type ShortSetUse = "member" | "subset" | "exclude" | "unionAdd";

/** A compiled function that stands in for a generated one. */
export class PlainFunction {
  readonly result: PlainFunctionResult;
  readonly run: (...inputs: Plain[]) => Plain;
  readonly isEmptyPassed: boolean | undefined;
  readonly shortSetUse: ShortSetUse | undefined;
  readonly isNumberSort: boolean;

  constructor(
    result: PlainFunctionResult,
    run: (...inputs: Plain[]) => Plain,
    isEmptyPassed?: boolean,
    shortSetUse?: ShortSetUse,
    isNumberSort = false,
  ) {
    this.result = result;
    this.run = run;
    this.isEmptyPassed = isEmptyPassed;
    this.shortSetUse = shortSetUse;
    this.isNumberSort = isNumberSort;
  }
}

const getItems = (value: Plain): Plain[] => {
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const OrderCode = {
  Number: 0,
  Rank: 1,
  Mixed: 2,
  Option: 3,
  Mask: 4,
  AtomMask: 5,
  RecordMask: 6,
  Packed: 7,
  List: 8,
  Tuple: 9,
  Fields: 10,
  Map: 11,
  Tagged: 12,
  Unknown: 13,
  Numbers: 14,
  Clashing: 15,
} as const;

interface FlatOrder {
  ranks: Int32Array;
  nodes: Int32Array;
  pools: RecPool[];
}

class OrderWriter {
  readonly nodes: number[];
  readonly pools: RecPool[];
  readonly positions: Map<PlainOrder, number>;

  constructor() {
    this.nodes = [];
    this.pools = [];
    this.positions = new Map();
  }

  write(order: PlainOrder): number {
    if (order.kind === "link" && order.order !== undefined) return this.write(order.order);
    const known = this.positions.get(order);
    if (known !== undefined) return known;
    const position = this.nodes.length;
    this.positions.set(order, position);
    switch (order.kind) {
      case "number":
        this.nodes.push(OrderCode.Number);
        break;
      case "rank":
        this.nodes.push(OrderCode.Rank);
        break;
      case "mixed":
        this.nodes.push(OrderCode.Mixed);
        break;
      case "clashing":
        this.nodes.push(OrderCode.Clashing);
        break;
      case "option":
        this.nodes.push(OrderCode.Option);
        break;
      case "mask":
        this.nodes.push(OrderCode.Mask);
        break;
      case "atomMask":
        this.nodes.push(OrderCode.AtomMask);
        break;
      case "recordMask":
        this.nodes.push(OrderCode.RecordMask, this.pools.push(order.pool) - 1);
        break;
      case "packed": {
        const pack = order.pack;
        this.nodes.push(OrderCode.Packed, pack.len, pack.bits, pack.mask, order.isRanked ? 1 : 0);
        break;
      }
      case "list":
        this.nodes.push(OrderCode.List, order.isLengthFirst ? 1 : 0, 0);
        this.nodes[position + 2] = this.write(order.item);
        break;
      case "tuple": {
        const isNumbers = !order.isNullable && order.items.every((item) => item.kind === "number");
        this.nodes.push(isNumbers ? OrderCode.Numbers : OrderCode.Tuple, order.isNullable ? 1 : 0);
        this.writeParts(order.items);
        break;
      }
      case "fields":
        this.nodes.push(OrderCode.Fields);
        this.writeFields(order.fields);
        break;
      case "map":
        this.nodes.push(OrderCode.Map, order.isMixedKeyed ? 1 : 0, 0, 0);
        this.nodes[position + 2] = this.write(order.keys);
        this.nodes[position + 3] = this.write(order.values);
        break;
      case "tagged": {
        const count = order.shapes.length;
        this.nodes.push(OrderCode.Tagged, count, ...order.shapeOrder, ...order.shapes.map(() => 0));
        const starts = position + 2 + count * count;
        for (const [index, fields] of order.shapes.entries()) {
          this.nodes[starts + index] = this.nodes.length;
          this.writeFields(fields);
        }
        break;
      }
      case "link":
        this.nodes.push(OrderCode.Unknown);
        break;
    }
    return position;
  }

  writeParts(orders: PlainOrder[]) {
    const start = this.nodes.length;
    for (let index = 0; index < orders.length; index++) this.nodes.push(0);
    for (const [index, order] of orders.entries()) this.nodes[start + index] = this.write(order);
  }

  writeFields(fields: PlainOrderField[]) {
    this.nodes.push(fields.length, ...fields.map((field) => field.position));
    this.writeParts(fields.map((field) => field.order));
  }
}

const flattenOrder = (ranks: Int32Array, order: PlainOrder): FlatOrder => {
  const writer = new OrderWriter();
  writer.write(order);
  return { ranks, nodes: new Int32Array(writer.nodes), pools: writer.pools };
};

const compareFields = (flat: FlatOrder, start: number, left: Plain[], right: Plain[]) => {
  const nodes = flat.nodes;
  const ranks = flat.ranks;
  const count = nodes[start] | 0;
  for (let index = 1; index <= count; index++) {
    const position = nodes[start + index] | 0;
    const leftItem = left[position];
    const rightItem = right[position];
    if (leftItem === rightItem) continue;
    const node = nodes[start + count + index] | 0;
    const kind = nodes[node] | 0;
    if (typeof leftItem === "number" && typeof rightItem === "number") {
      if (kind === OrderCode.Number) return leftItem - rightItem;
      if (kind === OrderCode.Rank) {
        const difference = ranks[leftItem] - ranks[rightItem];
        if (difference !== 0) return difference;
        continue;
      }
    }
    const comparison = compareAt(flat, node, leftItem, rightItem);
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const comparePacked = (flat: FlatOrder, node: number, left: number, right: number) => {
  const nodes = flat.nodes;
  const ranks = flat.ranks;
  const count = nodes[node + 1] | 0;
  const bits = nodes[node + 2] | 0;
  const mask = nodes[node + 3] | 0;
  const isRanked = nodes[node + 4] === 1;
  for (let index = 0; index < count; index++) {
    const leftItem = (left >>> (index * bits)) & mask;
    const rightItem = (right >>> (index * bits)) & mask;
    const comparison = isRanked ? ranks[leftItem] - ranks[rightItem] : leftItem - rightItem;
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const compareItems = (left: Plain[], right: Plain[], length: number) => {
  for (let index = 0; index < length; index++) {
    const first = left[index];
    const second = right[index];
    if (first === second) continue;
    if (Array.isArray(first) || Array.isArray(second)) throw DEOPT;
    return Number(first) - Number(second);
  }
  return 0;
};

const compareNumbers = (left: Plain[], right: Plain[]) =>
  left.length === right.length
    ? compareItems(left, right, left.length)
    : left.length - right.length;

const compareWords = (flat: FlatOrder, node: number, left: number, right: number) => {
  const ranks = flat.ranks;
  switch (flat.nodes[node] | 0) {
    case 0 satisfies typeof OrderCode.Number:
      return left - right;
    case 1 satisfies typeof OrderCode.Rank:
      return ranks[left] - ranks[right];
    case 2 satisfies typeof OrderCode.Mixed:
      return HELPERS.compareMixed(ranks, left, right);
    case 15 satisfies typeof OrderCode.Clashing:
      return HELPERS.compareClashing(ranks, left, right);
    case 4 satisfies typeof OrderCode.Mask:
      return HELPERS.compareMasks(left, right);
    case 5 satisfies typeof OrderCode.AtomMask:
      return HELPERS.compareStrMasks(ranks, left, right);
    case 6 satisfies typeof OrderCode.RecordMask:
      return flat.pools[flat.nodes[node + 1]].compareMasks(left, right);
    case 7 satisfies typeof OrderCode.Packed:
      return comparePacked(flat, node, left, right);
  }
  throw DEOPT;
};

const compareLists = (flat: FlatOrder, node: number, left: Plain[], right: Plain[]) => {
  const nodes = flat.nodes;
  const length = left.length;
  if (nodes[node + 1] === 1 && length !== right.length) return length - right.length;
  const item = nodes[node + 2] | 0;
  if (nodes[item] === OrderCode.Number) return compareItems(left, right, length);
  for (let index = 0; index < length; index++) {
    const comparison = compareAt(flat, item, left[index], right[index]);
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const compareTagged = (flat: FlatOrder, node: number, left: Plain[], right: Plain[]) => {
  const nodes = flat.nodes;
  const count = nodes[node + 1] | 0;
  const leftTag = Number(left[0]);
  const rightTag = Number(right[0]);
  if (leftTag !== rightTag) return nodes[node + 2 + leftTag * count + rightTag] | 0;
  return compareFields(flat, nodes[node + 2 + count * count + leftTag] | 0, left, right);
};

const compareAt = (flat: FlatOrder, node: number, left: Plain, right: Plain): number => {
  if (left === right) return 0;
  const nodes = flat.nodes;
  const kind = nodes[node] | 0;
  if (!Array.isArray(left) || !Array.isArray(right)) {
    if (kind === OrderCode.Option) return HELPERS.compareOption(flat.ranks, left, right);
    if (kind === OrderCode.Tuple && nodes[node + 1] === 1) {
      if (Array.isArray(left)) return 1;
      if (Array.isArray(right)) return -1;
      return flat.ranks[Number(left)] - flat.ranks[Number(right)];
    }
    if (Array.isArray(left) || Array.isArray(right)) throw DEOPT;
    return compareWords(flat, node, Number(left), Number(right));
  }
  switch (kind) {
    case 14 satisfies typeof OrderCode.Numbers:
      return compareNumbers(left, right);
    case 8 satisfies typeof OrderCode.List:
      return compareLists(flat, node, left, right);
    case 9 satisfies typeof OrderCode.Tuple: {
      if (left.length !== right.length) return left.length - right.length;
      for (let index = 0; index < left.length; index++) {
        const item = nodes[node + 2 + index] | 0;
        const comparison = compareAt(flat, item, left[index], right[index]);
        if (comparison !== 0) return comparison;
      }
      return 0;
    }
    case 10 satisfies typeof OrderCode.Fields:
      return compareFields(flat, node + 1, left, right);
    case 11 satisfies typeof OrderCode.Map: {
      const isClash =
        nodes[node + 1] === 1 &&
        HELPERS.isKeyClash(getItems(left[0]).map(Number), getItems(right[0]).map(Number));
      if (isClash) throw DEOPT;
      const comparison = compareAt(flat, nodes[node + 2] | 0, left[0], right[0]);
      return comparison === 0
        ? compareAt(flat, nodes[node + 3] | 0, left[1], right[1])
        : comparison;
    }
    case 12 satisfies typeof OrderCode.Tagged:
      return compareTagged(flat, node, left, right);
  }
  throw DEOPT;
};

export const createComparison = (ranks: Int32Array, order: PlainOrder) => {
  const flat = flattenOrder(ranks, order);
  const kind = flat.nodes[0];
  if (kind === OrderCode.Rank) {
    return (left: Plain, right: Plain) => {
      if (typeof left !== "number" || typeof right !== "number") throw DEOPT;
      return ranks[left] - ranks[right];
    };
  }
  if (kind === OrderCode.List) {
    return (left: Plain, right: Plain) => {
      if (left === right) return 0;
      if (!Array.isArray(left) || !Array.isArray(right)) throw DEOPT;
      return compareLists(flat, 0, left, right);
    };
  }
  if (kind === OrderCode.Tagged) {
    return (left: Plain, right: Plain) => {
      if (left === right) return 0;
      if (!Array.isArray(left) || !Array.isArray(right)) return compareAt(flat, 0, left, right);
      return compareTagged(flat, 0, left, right);
    };
  }
  return (left: Plain, right: Plain) => compareAt(flat, 0, left, right);
};

/** The functions that the generator writes for the sets and keys of a type. */
/** A function that the generator writes for a type, as data that a worker can receive. */
export interface PlainFunctionPlan {
  name: string;
  helper: string;
  order: PlainOrder | undefined;
}

/** Whether every two values of the type compare, and only equal ones compare as equal. */
export const isExactOrder = (order: PlainOrder): boolean => {
  switch (order.kind) {
    case "number":
    case "rank":
    case "mask":
    case "atomMask":
    case "packed":
      return true;
    case "list":
      return isExactOrder(order.item);
    case "tuple":
      return !order.isNullable && order.items.every(isExactOrder);
    case "fields":
      return order.fields.every((field) => isExactOrder(field.order));
    case "tagged":
      return order.shapes.every((fields) => fields.every((field) => isExactOrder(field.order)));
  }
  return false;
};

/** Returns the position of an item in a short set, or -1. */
export const findSame = (items: Plain[], item: Plain) => {
  if (Array.isArray(item) && item.length > 0) {
    const first = item[0];
    const isNested = Array.isArray(first);
    for (let index = 0; index < items.length; index++) {
      const other = items[index];
      if (!Array.isArray(other) || (!isNested && other[0] !== first)) continue;
      if (isSame(other, item)) return index;
    }
    return -1;
  }
  for (let index = 0; index < items.length; index++) {
    if (isSame(items[index], item)) return index;
  }
  return -1;
};

/** Checks that a short set contains every item of another. */
export const hasEvery = (items: Plain[], wanted: Plain[]) => {
  for (let index = 0; index < wanted.length; index++) {
    if (findSame(items, wanted[index]) === -1) return false;
  }
  return true;
};

/** Returns a short set without one of its items, or the set itself if the item isn't in it. */
export const withoutItem = (items: Plain[], item: Plain) => {
  let position = 0;
  while (position < items.length && items[position] !== item) position++;
  if (position === items.length && Array.isArray(item)) position = findSame(items, item);
  if (position === -1 || position === items.length) return items;
  const result: Plain[] = [];
  for (let index = 0; index < items.length; index++) {
    if (index !== position) result.push(items[index]);
  }
  return result;
};

const isNumber = (order: PlainOrder) => order.kind === "number";

const isNumberList = (order: PlainOrder) =>
  (order.kind === "list" && order.item.kind === "number" && order.isLengthFirst) ||
  (order.kind === "tuple" && !order.isNullable && order.items.every(isNumber));

const itemKeys = new Int32Array(MAXIMUM_INSERTION_SORT);

const packItems = (items: Plain[]) => {
  const first = items[0];
  if (!Array.isArray(first)) return false;
  const width = first.length;
  if (width === 0 || width > MAXIMUM_PACKED_NUMBERS) return false;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!Array.isArray(item) || item.length !== width) return false;
    let key = 0;
    for (let position = 0; position < width; position++) {
      const number = item[position];
      if (typeof number !== "number") return false;
      const value = number + PACKED_OFFSET;
      if (value < 0 || value >= PACKED_LIMIT) return false;
      key = key * PACKED_LIMIT + value;
    }
    itemKeys[index] = key;
  }
  return true;
};

const sortPacked = (items: Plain[]) => {
  let size = 0;
  for (let index = 0; index < items.length; index++) {
    const key = itemKeys[index] | 0;
    const item = items[index];
    let position = size;
    while (position > 0 && itemKeys[position - 1] > key) position--;
    if (position > 0 && itemKeys[position - 1] === key) continue;
    for (let moved = size; moved > position; moved--) {
      items[moved] = items[moved - 1];
      itemKeys[moved] = itemKeys[moved - 1];
    }
    items[position] = item;
    itemKeys[position] = key;
    size++;
  }
  items.length = size;
  return items;
};

export const createSetFunctions = (ranks: Int32Array, order: PlainOrder) => {
  const isPackable = isNumberList(order);
  const isExact = isExactOrder(order);
  const compare = createComparison(ranks, order);
  const locate = (items: Plain[], item: Plain) => {
    let low = 0;
    for (let high = items.length - 1; low <= high;) {
      const middle = (low + high) >>> 1;
      const comparison = compare(items[middle], item);
      if (comparison === 0) return middle;
      if (comparison < 0) low = middle + 1;
      else high = middle - 1;
    }
    return ~low;
  };
  const find = (items: Plain[], item: Plain) => Math.max(locate(items, item), -1);
  const findScanned = (items: Plain[], item: Plain) =>
    items.length <= MAXIMUM_SCANNED_KEYS ? items.indexOf(item) : find(items, item);
  const add = (items: Plain[], item: Plain) => {
    const position = ~locate(items, item);
    if (position < 0) return items;
    const length = items.length;
    if (length === HELPERS.maximumSetSize()) throw DEOPT;
    const result = items.slice();
    let moved = item;
    for (let index = position; index < length; index++) {
      result[index] = moved;
      moved = items[index];
    }
    result.push(moved);
    return result;
  };
  const remove = (items: Plain[], item: Plain) => {
    let position = 0;
    if (items.length === 0 || items[0] !== item) {
      position = locate(items, item);
      if (position < 0) return items;
    }
    const last = items.length - 1;
    const result = items.slice(0, last);
    for (let index = position; index < last; index++) result[index] = items[index + 1];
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
  const isSubsetSearched = (left: Plain[], right: Plain[]) => {
    let low = 0;
    for (let index = 0; index < left.length; index++) {
      const item = left[index];
      let comparison = -1;
      for (let high = right.length - 1; low <= high && comparison !== 0;) {
        const middle = (low + high) >>> 1;
        comparison = compare(right[middle], item);
        if (comparison <= 0) low = middle + 1;
        else high = middle - 1;
      }
      if (comparison !== 0) return false;
    }
    return true;
  };
  const isSubset = (left: Plain[], right: Plain[]) => {
    if (left.length * SEARCHED_RATIO < right.length) return isSubsetSearched(left, right);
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
    return left.length === 1
      ? add(right, left[0])
      : merge(left, right, IS_COMMON_KEPT, IS_LEFT_KEPT, IS_RIGHT_KEPT);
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
    if (isPackable && items.length > 2 && packItems(items)) return sortPacked(items);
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
    [
      "member",
      new PlainFunction(
        "boolean",
        (items, item) => find(getItems(items), item) !== -1,
        false,
        isExact ? "member" : undefined,
      ),
    ],
    [
      "subset",
      new PlainFunction(
        "boolean",
        (left, right) => isSubset(getItems(left), getItems(right)),
        true,
        isExact ? "subset" : undefined,
      ),
    ],
    [
      "unionAdd",
      new PlainFunction(
        "first",
        (items, item) => add(getItems(items), item),
        undefined,
        isExact ? "unionAdd" : undefined,
      ),
    ],
    ["union", new PlainFunction("joined", (left, right) => unite(getItems(left), getItems(right)))],
    [
      "intersect",
      new PlainFunction("first", (left, right) =>
        merge(getItems(left), getItems(right), IS_COMMON_KEPT, IS_LEFT_DROPPED, IS_RIGHT_DROPPED),
      ),
    ],
    [
      "difference",
      new PlainFunction("first", (left, right) => {
        const removed = getItems(right);
        return removed.length === 1
          ? remove(getItems(left), removed[0])
          : merge(getItems(left), removed, IS_COMMON_DROPPED, IS_LEFT_KEPT, IS_RIGHT_DROPPED);
      }),
    ],
    [
      "exclude",
      new PlainFunction(
        "first",
        (items, item) => remove(getItems(items), item),
        undefined,
        isExact ? "exclude" : undefined,
      ),
    ],
    [
      "normalize",
      new PlainFunction(
        "first",
        (items) => normalize(getItems(items)),
        undefined,
        undefined,
        order.kind === "number",
      ),
    ],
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

const areFieldsSame = (fields: PlainOrderField[], left: Plain[], right: Plain[]) => {
  const ordered = fields.toSorted((first, second) => first.position - second.position);
  for (const field of ordered) {
    if (!isSameKeyed(field.order, left[field.position], right[field.position])) return false;
  }
  return true;
};

/** Compares as the generated code does, which stops at two functions that TLC can't compare. */
const isSameKeyed = (order: PlainOrder, left: Plain, right: Plain): boolean => {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  switch (order.kind) {
    case "link":
      return order.order === undefined
        ? isSame(left, right)
        : isSameKeyed(order.order, left, right);
    case "list":
      if (left.length !== right.length) return false;
      for (let index = 0; index < left.length; index++) {
        if (!isSameKeyed(order.item, left[index], right[index])) return false;
      }
      return true;
    case "tuple":
      if (order.isNullable) return isSame(left, right);
      for (let index = 0; index < order.items.length; index++) {
        if (!isSameKeyed(order.items[index], left[index], right[index])) return false;
      }
      return true;
    case "map":
      if (order.isMixedKeyed && HELPERS.isKeyClash(getWords(left[0]), getWords(right[0]))) {
        throw DEOPT;
      }
      return (
        isSameKeyed(order.keys, left[0], right[0]) && isSameKeyed(order.values, left[1], right[1])
      );
    case "fields":
      return areFieldsSame(order.fields, left, right);
    case "tagged":
      return left[0] === right[0] && areFieldsSame(order.shapes[Number(left[0])], left, right);
  }
  return isSame(left, right);
};

export const createPlainFunctions = (ranks: Int32Array, plans: PlainFunctionPlan[]) => {
  const functions: Record<string, PlainFunction> = {};
  const created = new Map<PlainOrder, ReturnType<typeof createSetFunctions>>();
  for (const plan of plans) {
    if (plan.order === undefined) {
      functions[plan.name] = SAME;
      continue;
    }
    if (plan.helper === "same") {
      const order = plan.order;
      functions[plan.name] = new PlainFunction("boolean", (left, right) =>
        isSameKeyed(order, left, right),
      );
      continue;
    }
    const known = created.get(plan.order) ?? createSetFunctions(ranks, plan.order);
    created.set(plan.order, known);
    const compiled = known.get(plan.helper);
    if (compiled !== undefined) functions[plan.name] = compiled;
  }
  return functions;
};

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

/** Moves to the next combination of digits, in place, or returns `MISSING` after the last. */
export const advanceDigits = (digits: Plain[], base: number) => {
  for (let index = digits.length - 1; index >= 0; index--) {
    const digit = digits[index];
    if (typeof digit !== "number") throw DEOPT;
    if (digit + 1 < base) {
      digits[index] = digit + 1;
      return digits;
    }
    digits[index] = 0;
  }
  return MISSING;
};

/** Does the same as `advanceDigits`, and changes the picked items that the digits stand for. */
export const advanceItems = (digits: Plain[], source: Plain[], picked: Plain[]) => {
  const base = source.length;
  for (let index = digits.length - 1; index >= 0; index--) {
    const digit = digits[index];
    if (typeof digit !== "number") throw DEOPT;
    const next = digit + 1;
    if (next < base) {
      digits[index] = next;
      picked[index] = source[next];
      return digits;
    }
    digits[index] = 0;
    picked[index] = source[0];
  }
  return MISSING;
};

export const pickItems = (source: Plain[], digits: Plain[]) => {
  const picked: Plain[] = [];
  const length = digits.length;
  for (let index = 0; index < length; index++) {
    const digit = digits[index];
    if (typeof digit !== "number") throw DEOPT;
    picked.push(source[digit]);
  }
  return picked;
};

export const ADVANCE = new PlainFunction("positions", (positions, base) =>
  advanceDigits(getItems(positions), Number(base)),
);

export const PICK = new PlainFunction("first", (items, positions) =>
  pickItems(getItems(items), getItems(positions)),
);

export const ADVANCE_ITEMS = new PlainFunction("positions", (positions, items, picked) =>
  advanceItems(getItems(positions), getItems(items), getItems(picked)),
);

/** The helpers that take or return arrays. */
export const SUB_SEQ = new PlainFunction("first", (items, start, end) =>
  HELPERS.subSeq(getItems(items), Number(start), Number(end)),
);

export const ARRAY_FUNCTIONS = new Map<string, PlainFunction>([
  ["same", SAME],
  [
    "sameScalars",
    new PlainFunction("boolean", (left, right) =>
      HELPERS.sameScalars(getItems(left), getItems(right)),
    ),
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
    "subsetOf",
    new PlainFunction("first", (items, selection) =>
      getSubsetOf(getItems(items), Number(selection)),
    ),
  ],
  ["advance", ADVANCE],
  ["subSeq", SUB_SEQ],
  ["pick", PICK],
  [
    "pickFirst",
    new PlainFunction("first", (items, positions) =>
      Array.isArray(positions) ? pickItems(getItems(items), positions) : [],
    ),
  ],
  ["advanceItems", ADVANCE_ITEMS],
]);
