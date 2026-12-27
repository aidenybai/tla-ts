import "#fixed-host";
import {
  assign,
  assignIn,
  assignInWith,
  assignWith,
  at,
  castArray,
  clone,
  cloneDeep,
  cloneDeepWith,
  cloneWith,
  conforms,
  conformsTo,
  create,
  defaults,
  defaultsDeep,
  entries,
  entriesIn,
  extend,
  extendWith,
  findKey,
  findLastKey,
  forIn,
  forInRight,
  forOwn,
  forOwnRight,
  functions,
  functionsIn,
  get,
  gt,
  gte,
  has,
  hasIn,
  invert,
  invertBy,
  invoke,
  isArguments,
  isArray,
  isArrayBuffer,
  isArrayLike,
  isArrayLikeObject,
  isBoolean,
  isBuffer,
  isDate,
  isElement,
  isEmpty,
  isEqual,
  isEqualWith,
  isError,
  isFinite,
  isFunction,
  isInteger,
  isLength,
  isMap,
  isMatch,
  isMatchWith,
  isNaN,
  isNative,
  isNil,
  isNull,
  isNumber,
  isObject,
  isObjectLike,
  isPlainObject,
  isRegExp,
  isSafeInteger,
  isSet,
  isString,
  isSymbol,
  isTypedArray,
  isUndefined,
  isWeakMap,
  isWeakSet,
  keys,
  keysIn,
  lt,
  lte,
  mapKeys,
  matches,
  matchesProperty,
  merge,
  mergeWith,
  method,
  methodOf,
  noop,
  omit,
  omitBy,
  pick,
  pickBy,
  property,
  propertyOf,
  result,
  set,
  setWith,
  toArray,
  toPairsIn,
  toPath,
  toPlainObject,
  transform,
  unset,
  update,
  updateWith,
  values,
  valuesIn,
} from "lodash-es";

class Shelf {
  width = 1;
  declare depth: number;
}

Object.assign(Shelf.prototype, { depth: 2 });

const keepFirst = (first: unknown) => first;

const unsetIn = (target: object) => {
  unset(target, "a.b");
  return target;
};

const walkKeys = (walk: typeof forIn) => {
  const seen: string[] = [];
  walk(new Shelf(), (_value, key) => {
    seen.push(key);
  });
  return seen;
};

function listArguments() {
  return arguments;
}

const LISTS = [[], [1], [2, 1, 2], [3, 1, 2]];

const checkObjects = (list: number[]) =>
  isEqual(assign({ a: 1 }, { b: list }), { a: 1, b: list }) &&
  isEqual(assignIn({ a: 1 }, new Shelf()), { a: 1, width: 1, depth: 2 }) &&
  isEqual(extend({}, new Shelf()), assignIn({}, new Shelf())) &&
  isEqual(assignWith({ a: 1 }, { a: 2 }, keepFirst), { a: 1 }) &&
  isEqual(assignInWith({ a: 1 }, { a: 2 }, keepFirst), { a: 1 }) &&
  isEqual(extendWith({ a: 1 }, { a: 2 }, keepFirst), { a: 1 }) &&
  isEqual(at({ a: [list] }, "a[0]"), [list]) &&
  create(Shelf.prototype).depth === 2 &&
  isEqual(defaults({ a: 1 }, { a: 2, b: 3 }), { a: 1, b: 3 }) &&
  isEqual(defaultsDeep({ a: { b: 1 } }, { a: { b: 2, c: 3 } }), { a: { b: 1, c: 3 } }) &&
  isEqual(merge({ a: { b: 1 } }, { a: { c: list } }), { a: { b: 1, c: list } }) &&
  isEqual(mergeWith({ a: 1 }, { a: 2 }, keepFirst), { a: 1 }) &&
  isEqual(entries({ a: list }), [["a", list]]) &&
  isEqual(entriesIn(new Shelf()).length, 2) &&
  isEqual(toPairsIn(new Shelf()), entriesIn(new Shelf())) &&
  isEqual(keys(new Shelf()), ["width"]) &&
  isEqual(keysIn(new Shelf()), ["width", "depth"]) &&
  isEqual(values({ a: list }), [list]) &&
  isEqual(valuesIn(new Shelf()), [1, 2]) &&
  isEqual(functions({ a: noop, b: 1 }), ["a"]) &&
  isEqual(functionsIn({ a: noop, b: 1 }), ["a"]) &&
  isEqual(invert({ a: "b" }), { b: "a" }) &&
  isEqual(invertBy({ a: 1, b: 1 }), { 1: ["a", "b"] }) &&
  isEqual(
    mapKeys({ a: 1 }, (_value, key) => key + key),
    { aa: 1 },
  ) &&
  isEqual(merge(omit({ a: 1, b: 2 }, "a"), pick({ a: 1, b: 2 }, "a")), { a: 1, b: 2 }) &&
  isEqual(omitBy({ a: 1, b: "c" }, isNumber), { b: "c" }) &&
  isEqual(pickBy({ a: 1, b: "c" }, isNumber), { a: 1 }) &&
  isEqual(
    transform(list, (all: number[], item) => all.push(item), []),
    list,
  );

const checkPaths = (list: number[]) =>
  isEqual(get({ a: [{ b: list }] }, "a[0].b"), list) &&
  get({}, "a.b", 7) === 7 &&
  result({ a: () => 5 }, "a") === 5 &&
  has({ a: { b: 1 } }, "a.b") &&
  !has(new Shelf(), "depth") &&
  hasIn(new Shelf(), "depth") &&
  isEqual(set({}, "a[0].b", 1), { a: [{ b: 1 }] }) &&
  isEqual(setWith({}, "[0][1]", 1, Object), { 0: { 1: 1 } }) &&
  isEqual(
    update({ a: 1 }, "a", (value) => value + 1),
    { a: 2 },
  ) &&
  isEqual(
    updateWith({}, "[0][1]", () => 1, Object),
    { 0: { 1: 1 } },
  ) &&
  isEqual(unsetIn({ a: { b: 1, c: 2 } }), { a: { c: 2 } }) &&
  invoke({ a: { b: (value: number) => value + 1 } }, "a.b", 1) === 2 &&
  findKey({ a: 1, b: 2 }, (value) => value === 2) === "b" &&
  findLastKey({ a: 1, b: 1 }, (value) => value === 1) === "b" &&
  isEqual(walkKeys(forIn), ["width", "depth"]) &&
  isEqual(walkKeys(forInRight), ["depth", "width"]) &&
  isEqual(walkKeys(forOwn), ["width"]) &&
  isEqual(walkKeys(forOwnRight), ["width"]) &&
  isEqual(toPath("a[0].b"), ["a", "0", "b"]) &&
  property("a.b")({ a: { b: 3 } }) === 3 &&
  propertyOf({ a: { b: 3 } })("a.b") === 3 &&
  method("a.b")({ a: { b: () => 4 } }) === 4 &&
  methodOf({ a: { b: () => 4 } })("a.b") === 4;

const checkCopies = (list: number[]) =>
  isEqual(clone(list), list) &&
  clone(list) !== list &&
  isEqual(cloneDeep({ a: list }), { a: list }) &&
  cloneDeep({ a: list }).a !== list &&
  cloneWith(list, () => 5) === 5 &&
  cloneDeepWith(list, () => 5) === 5 &&
  isEqualWith(1, 2, () => true) &&
  isEqual(toPlainObject(new Shelf()), { width: 1, depth: 2 }) &&
  isEqual(toArray({ a: 1 }), [1]) &&
  isEqual(castArray(1), [1]) &&
  castArray(list) === list &&
  conformsTo({ a: 1 }, { a: isNumber }) &&
  conforms({ a: isNumber })({ a: 1 }) &&
  isMatch({ a: 1, b: 2 }, { a: 1 }) &&
  isMatchWith({ a: 1 }, { a: 2 }, () => true) &&
  matches({ a: 1 })({ a: 1, b: 2 }) &&
  matchesProperty("a", 1)({ a: 1 }) &&
  gt(2, 1) &&
  gte(2, 2) &&
  lt(1, 2) &&
  lte(2, 2);

const checkKinds = (list: number[]) =>
  isArray(list) &&
  !isArray("a") &&
  isArrayLike("a") &&
  !isArrayLike(1) &&
  isArrayLikeObject(list) &&
  !isArrayLikeObject("a") &&
  isArguments(listArguments()) &&
  !isArguments(list) &&
  isArrayBuffer(Object.create(ArrayBuffer.prototype)) &&
  !isArrayBuffer(list) &&
  isBoolean(true) &&
  !isBoolean(1) &&
  !isBuffer(list) &&
  isDate(new Date(0)) &&
  !isDate(0) &&
  !isElement(list) &&
  isEmpty(list) === (list.length === 0) &&
  isError(new Error("a")) &&
  !isError(list) &&
  isFinite(1) &&
  !isFinite(Infinity) &&
  isFunction(noop) &&
  !isFunction(list) &&
  isInteger(1) &&
  !isInteger(1.5) &&
  isLength(1) &&
  !isLength(-1) &&
  isMap(new Map()) &&
  !isMap(new Set()) &&
  isNaN(NaN) &&
  !isNaN(undefined) &&
  isNative(Array.prototype.push) &&
  !isNative(noop) &&
  isNil(null) &&
  isNil(undefined) &&
  !isNil(0) &&
  isNull(null) &&
  !isNull(undefined) &&
  isNumber(1) &&
  !isNumber("1") &&
  isObject(noop) &&
  !isObject(1) &&
  isObjectLike(list) &&
  !isObjectLike(noop) &&
  isPlainObject({}) &&
  !isPlainObject(new Shelf()) &&
  isRegExp(/a/) &&
  !isRegExp("a") &&
  isSafeInteger(1) &&
  !isSafeInteger(2 ** 53) &&
  isSet(new Set()) &&
  !isSet(new Map()) &&
  isString("a") &&
  !isString(1) &&
  isSymbol(Symbol.iterator) &&
  !isSymbol("a") &&
  isTypedArray(new Uint8Array(1)) &&
  !isTypedArray(list) &&
  isUndefined(undefined) &&
  !isUndefined(null) &&
  isWeakMap(new WeakMap()) &&
  !isWeakMap(new Map()) &&
  isWeakSet(new WeakSet()) &&
  !isWeakSet(new Set());

let index = 0;
let isObjectsRight = checkObjects(LISTS[index]);
let isPathsRight = checkPaths(LISTS[index]);
let isCopiesRight = checkCopies(LISTS[index]);
let isKindsRight = checkKinds(LISTS[index]);

export const readObjects = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isObjectsRight = checkObjects(LISTS[next]);
};

export const readPaths = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isPathsRight = checkPaths(LISTS[next]);
};

export const readCopies = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isCopiesRight = checkCopies(LISTS[next]);
};

export const readKinds = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isKindsRight = checkKinds(LISTS[next]);
};

export const isListKnown = () => LISTS[index].length <= 3;

export const areObjectsRight = () => isObjectsRight;

export const arePathsRight = () => isPathsRight;

export const areCopiesRight = () => isCopiesRight;

export const areKindsRight = () => isKindsRight;
