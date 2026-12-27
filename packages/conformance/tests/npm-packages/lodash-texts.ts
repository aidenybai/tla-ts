import "#fixed-host";
import {
  add,
  after,
  ary,
  attempt,
  before,
  bind,
  bindAll,
  bindKey,
  camelCase,
  capitalize,
  ceil,
  chain,
  clamp,
  cond,
  constant,
  curry,
  curryRight,
  deburr,
  defaultTo,
  divide,
  endsWith,
  escape,
  escapeRegExp,
  flip,
  floor,
  flow,
  flowRight,
  identity,
  inRange,
  invoke,
  isEqual,
  isError,
  isFinite,
  isNumber,
  isRegExp,
  isString,
  iteratee,
  kebabCase,
  lowerCase,
  lowerFirst,
  map,
  max,
  maxBy,
  mean,
  meanBy,
  memoize,
  min,
  minBy,
  mixin,
  multiply,
  negate,
  noop,
  now,
  nthArg,
  once,
  over,
  overArgs,
  overEvery,
  overSome,
  pad,
  padEnd,
  padStart,
  parseInt,
  partial,
  partialRight,
  random,
  range,
  rangeRight,
  rearg,
  repeat,
  replace,
  rest,
  round,
  size,
  snakeCase,
  split,
  spread,
  startCase,
  startsWith,
  stubArray,
  stubFalse,
  stubObject,
  stubString,
  stubTrue,
  subtract,
  sum,
  sumBy,
  take,
  tap,
  template,
  templateSettings,
  thru,
  times,
  toFinite,
  toInteger,
  toLength,
  toLower,
  toNumber,
  toSafeInteger,
  toString,
  toUpper,
  trim,
  trimEnd,
  trimStart,
  truncate,
  unary,
  unescape,
  uniqueId,
  upperCase,
  upperFirst,
  words,
  wrap,
} from "lodash-es";

const id = uniqueId("a");

const negate2 = (value: number) => -value;

const minus = (first: number, second: number) => first - second;

function getSize(this: { size: number }) {
  return this.size;
}

const LISTS = [[], [1], [2, 1, 2], [3, 1, 2]];

const checkTexts = (list: number[]) =>
  camelCase("first name") === "firstName" &&
  kebabCase("firstName") === "first-name" &&
  snakeCase("firstName") === "first_name" &&
  startCase("firstName") === "First Name" &&
  lowerCase("firstName") === "first name" &&
  upperCase("firstName") === "FIRST NAME" &&
  capitalize("ADA") === "Ada" &&
  lowerFirst(upperFirst("ada")) === "ada" &&
  toLower(toUpper("ada")) === "ada" &&
  deburr("d\u00e9j\u00e0") === "deja" &&
  endsWith("abc", "c") &&
  startsWith("abc", "a") &&
  unescape(escape("<a & 'b'>")) === "<a & 'b'>" &&
  new RegExp(escapeRegExp("a.b")).test("a.b") &&
  !new RegExp(escapeRegExp("a.b")).test("acb") &&
  pad("a", 3) === " a " &&
  padStart("a", 2, "0") === "0a" &&
  padEnd("a", 2, "0") === "a0" &&
  parseInt("08") === 8 &&
  repeat("ab", list.length).length === list.length * 2 &&
  replace("aba", "a", "c") === "cba" &&
  isEqual(split("a-b", "-"), ["a", "b"]) &&
  trimEnd(trimStart(" a ")) === trim(" a ") &&
  truncate("abcdef", { length: 5 }) === "ab..." &&
  isEqual(words("one, two"), ["one", "two"]) &&
  template("a <%= data.b %>", { variable: "data" })({ b: 1 }) === "a 1" &&
  isRegExp(templateSettings.interpolate);

const checkNumbers = (list: number[]) =>
  (add(2, 1) === 3 &&
    subtract(2, 1) === 1 &&
    multiply(2, 3) === 6 &&
    divide(6, 3) === 2 &&
    ceil(1.05, 1) === 1.1 &&
    floor(1.05, 1) === 1 &&
    round(1.05, 1) === 1.1 &&
    clamp(9, 0, 3) === 3 &&
    inRange(2, 1, 3) &&
    !inRange(3, 1, 3) &&
    max(list) === (list.length === 0 ? undefined : Math.max(...list)) &&
    min(list) === (list.length === 0 ? undefined : Math.min(...list)) &&
    maxBy(list, negate2) === min(list) &&
    minBy(list, negate2) === max(list) &&
    list.length === 0) ||
  (mean(list) === sum(list) / list.length && list.length === 0) ||
  (meanBy(list, identity) === mean(list) &&
    sumBy(list, identity) === sum(list) &&
    random(1, 3) >= 1 &&
    random(1, 3) <= 3 &&
    toFinite(Infinity) === Number.MAX_VALUE &&
    toInteger("3.2") === 3 &&
    toLength(-1) === 0 &&
    toNumber("3.2") === 3.2 &&
    toSafeInteger(Infinity) === Number.MAX_SAFE_INTEGER &&
    toString(list) === list.join(",") &&
    toString(-0) === "-0" &&
    isNumber(now()));

const checkFunctions = (list: number[]) =>
  after(2, identity)(1) === undefined &&
  before(2, () => 3)() === 3 &&
  isEqual(list.map(ary(parseInt, 1)), list) &&
  isEqual(map(["6", "8"], unary(parseInt)), [6, 8]) &&
  isError(attempt(() => JSON.parse("{"))) &&
  attempt(() => 1) === 1 &&
  bind(getSize, { size: 3 })() === 3 &&
  bindKey({ size: 3, getSize }, "getSize")() === 3 &&
  bindAll({ size: 3, getSize }, ["getSize"]).getSize.call({ size: 9 }) === 3 &&
  curry(minus)(5)(3) === 2 &&
  curryRight(minus)(3)(5) === 2 &&
  flip(minus)(3, 5) === 2 &&
  partial(minus, 5)(3) === 2 &&
  partialRight(minus, 3)(5) === 2 &&
  rearg(minus, [1, 0])(3, 5) === 2 &&
  spread(minus)([5, 3]) === 2 &&
  rest(size)(1, 2) === 2 &&
  memoize(identity)(4) === 4 &&
  once(() => 5)() === 5 &&
  negate(isString)(1) &&
  overArgs(minus, [identity, (value: number) => value * 2])(5, 1) === 3 &&
  wrap(2, (value, next: number) => value + next)(3) === 5 &&
  flow([(value: number) => value + 1, String])(1) === "2" &&
  flowRight([String, (value: number) => value + 1])(1) === "2" &&
  cond([
    [isString, (_value: unknown) => 1],
    [stubTrue, (_value: unknown) => 2],
  ])(5) === 2 &&
  constant(list)() === list &&
  defaultTo(null, 1) === 1 &&
  identity(list) === list &&
  isEqual(over([Math.max, Math.min])(1, 2), [2, 1]) &&
  overEvery([isNumber, isFinite])(1) &&
  overSome([isNumber, isString])("a") &&
  nthArg(1)(1, 2) === 2 &&
  iteratee("a")({ a: 1 }) === 1 &&
  isEqual(range(3), [0, 1, 2]) &&
  isEqual(rangeRight(3), [2, 1, 0]) &&
  isEqual(times(3, identity), range(3)) &&
  noop() === undefined &&
  isEqual(stubArray(), []) &&
  isEqual(stubObject(), {}) &&
  stubString() === "" &&
  stubFalse() === false &&
  id === "a1" &&
  invoke(mixin({}, { double: (value: number) => value * 2 }), "double", 2) === 4;

const checkChains = (list: number[]) =>
  isEqual(
    chain(list)
      .map((item) => item * 2)
      .value(),
    map(list, (item) => item * 2),
  ) &&
  isEqual(
    chain([...list])
      .reverse()
      .value(),
    [...list].reverse(),
  ) &&
  isEqual(
    chain([...list])
      .reverse()
      .commit()
      .value(),
    [...list].reverse(),
  ) &&
  isEqual(chain({ a: list }).at("a").value(), [list]) &&
  isEqual(chain(list).chain().take(1).value(), take(list, 1)) &&
  isEqual(
    chain(list)
      .map((item) => item + 1)
      .plant([5])
      .value(),
    [6],
  ) &&
  isEqual(chain(list).toJSON(), list) &&
  isEqual(chain(list).valueOf(), list) &&
  tap(list, noop) === list &&
  thru(list, size) === list.length &&
  chain(list).size().value() === list.length;

let index = 0;
let isTextsRight = checkTexts(LISTS[index]);
let isNumbersRight = checkNumbers(LISTS[index]);
let isFunctionsRight = checkFunctions(LISTS[index]);
let isChainsRight = checkChains(LISTS[index]);

export const readTexts = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isTextsRight = checkTexts(LISTS[next]);
};

export const readNumbers = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isNumbersRight = checkNumbers(LISTS[next]);
};

export const readFunctions = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isFunctionsRight = checkFunctions(LISTS[next]);
};

export const readChains = (next: 0 | 1 | 2 | 3) => {
  index = next;
  isChainsRight = checkChains(LISTS[next]);
};

export const isListKnown = () => LISTS[index].length <= 3;

export const areTextsRight = () => isTextsRight;

export const areNumbersRight = () => isNumbersRight;

export const areFunctionsRight = () => isFunctionsRight;

export const areChainsRight = () => isChainsRight;
