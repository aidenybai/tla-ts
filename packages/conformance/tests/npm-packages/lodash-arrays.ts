import "#fixed-host";
import {
  add,
  chunk,
  compact,
  concat,
  countBy,
  difference,
  differenceBy,
  differenceWith,
  drop,
  dropRight,
  dropRightWhile,
  dropWhile,
  each,
  eachRight,
  eq,
  every,
  fill,
  filter,
  find,
  findIndex,
  findLast,
  findLastIndex,
  first,
  flatMap,
  flatMapDeep,
  flatMapDepth,
  flatten,
  flattenDeep,
  flattenDepth,
  forEach,
  forEachRight,
  fromPairs,
  groupBy,
  head,
  identity,
  includes,
  indexOf,
  initial,
  intersection,
  intersectionBy,
  intersectionWith,
  invokeMap,
  isEqual,
  isNumber,
  join,
  keyBy,
  last,
  lastIndexOf,
  map,
  mapValues,
  nth,
  orderBy,
  partition,
  pull,
  pullAll,
  pullAllBy,
  pullAllWith,
  pullAt,
  reduce,
  reduceRight,
  reject,
  remove,
  reverse,
  sample,
  sampleSize,
  shuffle,
  size,
  slice,
  some,
  sortBy,
  sortedIndex,
  sortedIndexBy,
  sortedIndexOf,
  sortedLastIndex,
  sortedLastIndexBy,
  sortedLastIndexOf,
  sortedUniq,
  sortedUniqBy,
  sum,
  tail,
  take,
  takeRight,
  takeRightWhile,
  takeWhile,
  toPairs,
  union,
  unionBy,
  unionWith,
  uniq,
  uniqBy,
  uniqWith,
  unzip,
  unzipWith,
  without,
  xor,
  xorBy,
  xorWith,
  zip,
  zipObject,
  zipObjectDeep,
  zipWith,
} from "lodash-es";

const isOdd = (value: number) => value % 2 === 1;

const collect = (walk: typeof forEach, list: number[]) => {
  const seen: number[] = [];
  walk(list, (item) => {
    seen.push(item);
  });
  return seen;
};

const LISTS = [[], [1], [2, 1, 2], [3, 1, 2]];

const checkSlices = (list: number[]) =>
  isEqual(flatten(chunk(list, 2)), list) &&
  compact([0, ...list]).length === list.length &&
  isEqual(concat(list, [4]), [...list, 4]) &&
  isEqual(concat(take(list, 1), drop(list, 1)), list) &&
  isEqual(concat(dropRight(list, 1), takeRight(list, 1)), list) &&
  isEqual(concat(takeWhile(list, isOdd), dropWhile(list, isOdd)), list) &&
  isEqual(concat(dropRightWhile(list, isOdd), takeRightWhile(list, isOdd)), list) &&
  isEqual(slice(list, 0, 1), take(list, 1)) &&
  isEqual(concat(initial(list), takeRight(list, 1)), list) &&
  isEqual(tail(list), drop(list, 1)) &&
  head(list) === list[0] &&
  first(list) === list[0] &&
  last(list) === list[list.length - 1] &&
  nth(list, -1) === last(list) &&
  fill([...list], 7).every((item) => item === 7) &&
  isEqual(reverse(reverse([...list])), list) &&
  join(list, "-") === list.join("-");

const checkSets = (list: number[]) =>
  uniq(list).length === new Set(list).size &&
  isEqual(uniqBy(list, isOdd).length, uniq(list.map(isOdd)).length) &&
  isEqual(uniqWith(list, eq), uniq(list)) &&
  isEqual(sortedUniq(sortBy(list)), sortBy(uniq(list))) &&
  isEqual(sortedUniqBy(sortBy(list), identity), sortBy(uniq(list))) &&
  isEqual(union(list, list), uniq(list)) &&
  isEqual(unionBy(list, list, identity), uniq(list)) &&
  isEqual(unionWith(list, list, eq), uniq(list)) &&
  isEqual(intersection(list, [1]), includes(list, 1) ? [1] : []) &&
  isEqual(intersectionBy(list, [1], identity), intersection(list, [1])) &&
  isEqual(intersectionWith(list, [1], eq), intersection(list, [1])) &&
  !includes(difference(list, [2]), 2) &&
  isEqual(differenceBy(list, [2], identity), difference(list, [2])) &&
  isEqual(differenceWith(list, [2], eq), difference(list, [2])) &&
  isEqual(without(list, 2), difference(list, [2])) &&
  isEqual(xor(list, list), []) &&
  isEqual(xorBy(list, [9], identity), [...uniq(list), 9]) &&
  isEqual(xorWith(list, [9], eq), [...uniq(list), 9]) &&
  isEqual(pull([...list], 2), without(list, 2)) &&
  isEqual(pullAll([...list], [2]), without(list, 2)) &&
  isEqual(pullAllBy([...list], [2], identity), without(list, 2)) &&
  isEqual(pullAllWith([...list], [2], eq), without(list, 2)) &&
  isEqual(pullAt([...list], 0), [list[0]]) &&
  isEqual(remove([...list], isOdd), filter(list, isOdd));

const checkIndexes = (list: number[]) =>
  indexOf(list, 2) === list.indexOf(2) &&
  lastIndexOf(list, 2) === list.lastIndexOf(2) &&
  findIndex(list, isOdd) === list.findIndex(isOdd) &&
  findLastIndex(list, isOdd) === list.lastIndexOf(findLast(list, isOdd) ?? 0) &&
  sortedIndex(sortBy(list), 2) === filter(list, (item) => item < 2).length &&
  sortedLastIndex(sortBy(list), 2) === filter(list, (item) => item <= 2).length &&
  sortedIndexBy(sortBy(list), 2, identity) === sortedIndex(sortBy(list), 2) &&
  sortedLastIndexBy(sortBy(list), 2, identity) === sortedLastIndex(sortBy(list), 2) &&
  sortedIndexOf(sortBy(list), 2) === sortBy(list).indexOf(2) &&
  sortedLastIndexOf(sortBy(list), 2) === sortBy(list).lastIndexOf(2) &&
  isEqual(flattenDeep([list, [[list]]]), [...list, ...list]) &&
  isEqual(flattenDepth([[list]], 2), list) &&
  isEqual(unzip(zip(list, list))[0] ?? [], list) &&
  isEqual(
    zipWith(list, list, add),
    list.map((item) => item * 2),
  ) &&
  isEqual(
    unzipWith([list, list], add),
    list.map((item) => item * 2),
  ) &&
  isEqual(zipObject(["a"], [1]), { a: 1 }) &&
  isEqual(zipObjectDeep(["a.b"], [1]), { a: { b: 1 } }) &&
  isEqual(fromPairs(toPairs({ a: 1 })), { a: 1 });

const checkCollections = (list: number[]) =>
  (isEqual(countBy(list, isOdd), mapValues(groupBy(list, isOdd), size)) &&
    every(list, isNumber) &&
    some(list, isOdd) === list.some(isOdd) &&
    isEqual(concat(filter(list, isOdd), reject(list, isOdd)).length, size(list)) &&
    isEqual(partition(list, isOdd), [filter(list, isOdd), reject(list, isOdd)]) &&
    find(list, isOdd) === list.find(isOdd) &&
    isEqual(flatMap(list, (item) => [item, item]).length, list.length * 2) &&
    isEqual(
      flatMapDeep(list, (item) => [[item]]),
      list,
    ) &&
    isEqual(
      flatMapDepth(list, (item) => [[item]], 2),
      list,
    ) &&
    isEqual(
      invokeMap(list, "toFixed"),
      map(list, (item) => item.toFixed()),
    ) &&
    isEqual(size(keyBy(list, identity)), uniq(list).length) &&
    isEqual(orderBy(list, [identity], ["desc"]), sortBy(list).reverse()) &&
    reduce(list, add, 0) === sum(list) &&
    reduceRight(list, add, 0) === sum(list) &&
    list.length === 0) ||
  (includes(list, sample(list)) &&
    isEqual(sortBy(sampleSize(list, 3)), sortBy(list)) &&
    isEqual(sortBy(shuffle(list)), sortBy(list)) &&
    isEqual(collect(each, list), list) &&
    isEqual(collect(forEach, list), list) &&
    isEqual(collect(eachRight, list), [...list].reverse()) &&
    isEqual(collect(forEachRight, list), [...list].reverse()));

let index = 0;
let isSlicesRight = checkSlices(LISTS[index]);
let isSetsRight = checkSets(LISTS[index]);
let isIndexesRight = checkIndexes(LISTS[index]);
let isCollectionsRight = checkCollections(LISTS[index]);

export const readSlices = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isSlicesRight = checkSlices(LISTS[next]);
};

export const readSets = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isSetsRight = checkSets(LISTS[next]);
};

export const readIndexes = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isIndexesRight = checkIndexes(LISTS[next]);
};

export const readCollections = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isCollectionsRight = checkCollections(LISTS[next]);
};

export const isListKnown = () => LISTS[index].length <= 3;

export const areSlicesRight = () => isSlicesRight;

export const areSetsRight = () => isSetsRight;

export const areIndexesRight = () => isIndexesRight;

export const areCollectionsRight = () => isCollectionsRight;
