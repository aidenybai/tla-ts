import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { desugar } from "../../src/contracts/desugar";
import { getProgramProof } from "../../src/typescript/program-proof";
import { compileProofSpec } from "../../src/typescript/proof";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const FEATURES: [string, string][] = [
  [
    "converts a key to a symbol",
    `const mark = Symbol("mark");
const key = { [Symbol.toPrimitive]: (hint) => (hint === "string" ? mark : "wrong") };
const owner = { [key]: 1, toString: () => "own" };
owner[key] += 1;
owner[key]++;
const { [key]: part } = owner;
const isKnown = key in owner && Object.hasOwn(owner, key) && owner[key] === 3 && part === 3;
delete owner[key];
Object.defineProperty(owner, key, { value: 4 });
const describe = (run) => { try { return run(); } catch (error) { return error.name; } };
return isKnown && owner[mark] === 4 && Object.keys(owner).join() === "toString" && describe(() => String(key)) === "TypeError";`,
  ],
  [
    "converts the key of a compound assignment twice",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const key = { toString: () => note("key", "part") };
const owner = { part: 1 };
owner[key] += note("value", 1);
owner[key]++;
owner[key] ??= note("skipped", 1);
const other = {};
other[key] ??= note("other", 1);
let count = 0;
const moving = { x: 2 };
moving[{ toString: () => (count++ === 0 ? "x" : "y") }] += 1;
return log.join() === "key,value,key,key,key,key,key,other,key" && owner.part === 3 && moving.x === 2 && moving.y === 3;`,
  ],
  [
    "sets a prototype without naming it",
    `const owner = { __proto__: () => 1 };
const other = { "__proto__": class {} };
const own = { ["__proto__"]: () => 1 };
return Object.getPrototypeOf(owner).name === "" && Object.getPrototypeOf(other).name === "" && own.__proto__.name === "__proto__";`,
  ],
  [
    "takes a value after the target of an array pattern",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const source = { [Symbol.iterator]: () => ({ next: () => note("next", { done: true }) }) };
[note("target", {}).first = note("default", 1)] = source;
return log.join() === "target,next,default";`,
  ],
  [
    "takes the rest after the target of an array pattern",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const source = { [Symbol.iterator]: () => ({ next: () => note("next", { done: true }) }) };
[...note("target", {}).first] = source;
return log.join() === "target,next";`,
  ],
  [
    "reads a property after the target of an object pattern",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
({ [note("key", "part")]: note("target", {}).part = note("default", 1) } = { get part() { return note("get"); } });
return log.join() === "key,target,get,default";`,
  ],
  [
    "copies the rest after the target of an object pattern",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
({ ...note("target", {}).rest } = { get part() { return note("get"); } });
return log.join() === "target,get";`,
  ],
  [
    "takes a default before the targets of a nested pattern",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const source = { [Symbol.iterator]: () => ({ next: () => note("next", { done: true }) }) };
[{ part: note("target", {}).part } = note("default", { get part() { return note("get"); } })] = source;
return log.join() === "next,default,target,get";`,
  ],
  [
    "assigns to a property in the head of a loop",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const source = { [Symbol.iterator]: () => ({ next: () => note("next", { done: log.length > 3, value: 1 }) }) };
for (note("target", {}).part of source) note("body");
return log.join() === "next,target,body,next,target,body,next";`,
  ],
  [
    "names the default functions of a declaration",
    `const { first = () => 1, second: other = function () {}, third = class {} } = {};
const [fourth = () => 1, fifth = (() => 1)] = [];
return [first, other, third, fourth, fifth].map((made) => made.name).join() === "first,other,third,fourth,fifth";`,
  ],
  [
    "names the default functions of an assignment",
    `let first, other, third;
const owner = {};
({ first = () => 1, second: other = () => 1, part: owner.part = () => 1 } = {});
[third = () => 1] = [];
return [first, other, owner.part, third].map((made) => made.name).join() === "first,other,,third";`,
  ],
  [
    "names the default functions of parameters",
    `const describe = (first = () => 1, { second = () => 1 } = {}, [third = () => 1] = []) => [first.name, second.name, third.name].join();
return describe() === "first,second,third";`,
  ],
  [
    "converts the key of an assignment after the value",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const key = { toString: () => note("key", "part") };
note("object", {})[key] = note("value", 1);
return log.join() === "object,value,key";`,
  ],
  [
    "converts the key of a pattern's target after the value",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const key = { toString: () => note("key", "part") };
[note("object", {})[key]] = { [Symbol.iterator]: () => ({ next: () => note("next", { done: true }) }) };
return log.join() === "object,next,key";`,
  ],
  [
    "accesses null with a key that has a toString method",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const key = { toString: () => note("text", "part") };
const describe = (run) => { try { run(); } catch (error) { log.push(error.name); } };
describe(() => null[key]);
describe(() => { null[key] = 1; });
describe(() => { null[key]++; });
return log.join() === "TypeError,TypeError,TypeError";`,
  ],
  [
    "deletes with a key that has a toString method",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const describe = (run) => { try { run(); } catch (error) { log.push(error.name); } };
const key = { toString: () => note("text", "part") };
describe(() => delete null[key]);
describe(() => delete ({})[key]);
describe(() => key in note("right", {}));
return log.join() === "TypeError,text,right,text";`,
  ],
  [
    "names a function in parentheses, but not for a target in parentheses",
    `let first, second, third;
(first) = () => 1;
second = ((() => 1));
[(third) = () => 1] = [];
const { fourth = (() => 1), fifth = class { static name = "own"; } } = {};
return [first, second, third, fourth, fifth].map((made) => made.name).join() === ",second,,fourth,own";`,
  ],
  [
    "names a function after a symbol",
    `const key = Symbol("mark");
const owner = { [key]: () => 1, plain: (() => 1) };
return owner[key].name + owner.plain.name === "[mark]plain";`,
  ],
  [
    "closes an iterator when a target throws",
    `const log = [];
const note = (text, value) => { log.push(text); return value; };
const source = { [Symbol.iterator]: () => ({ next: () => note("next", {}), return: () => note("close", {}) }) };
const fail = () => { throw new RangeError("target"); };
try { [fail().first] = source; } catch (error) { log.push(error.name); }
return log.join() === "close,RangeError";`,
  ],
  [
    "assigns to a private field in a pattern",
    `class Counter { #count = 0; fill(list) { [this.#count] = list; ({ part: this.#count = this.#count + 5 } = {}); return this.#count; } }
return new Counter().fill([3]) === 8;`,
  ],
  [
    "gives a failing iterator to a built-in",
    `const log = [];
const describe = (next, run) => {
  const source = { [Symbol.iterator]: () => ({ next, return: () => { log.push("closed"); return {}; } }) };
  try { run(source); } catch (error) { log.push(error.name); }
};
const steps = [
  () => { throw new RangeError("next"); },
  () => 5,
  () => ({ get done() { throw new RangeError("done"); } }),
  () => ({ get value() { throw new RangeError("value"); } }),
];
for (const next of steps) {
  describe(next, (source) => new Map(source));
  describe(next, (source) => Array.from(source));
  describe(next, (source) => { const [first] = source; });
  describe(next, (source) => Object.fromEntries({ [Symbol.iterator]: () => ({ next }) }));
}
const names = ["RangeError", "TypeError", "RangeError", "RangeError"];
return log.join() === names.flatMap((name) => [name, name, name, name]).join();`,
  ],
  [
    "reads the entries of Object.fromEntries one at a time",
    `const log = [];
let count = 0;
const pair = {
  get 0() { log.push("key"); return { toString: () => { log.push("text"); return "key" + count; } }; },
  get 1() { log.push("value"); return count; },
};
const source = { [Symbol.iterator]: () => ({ next: () => { count += 1; log.push("next"); return { done: count > 2, value: pair }; } }) };
const keys = Object.keys(Object.fromEntries(source)).join();
return keys + " " + log.join() === "key1,key2 next,key,value,text,next,key,value,text,next";`,
  ],
  [
    "makes instances of a subclass of Array",
    `class Range extends Array {
  constructor(low, size) { super(size); this.low = low; for (let index = 0; index < size; index++) this[index] = low + index; }
  getFirst() { return this[0]; }
}
class Doubled extends Array {
  [Symbol.iterator]() { return [this[0] * 2, this[1] * 2].values(); }
  toString() { return "doubled"; }
}
const range = new Range(4, 2);
const doubled = new Doubled(3, 4);
const [first] = doubled;
const isMade = range.length === 2 && range.getFirst() === 4 && range[1] === 5 && Object.keys(range).join() === "0,1,low" &&
  Array.isArray(range) && range instanceof Range && Object.getPrototypeOf(range) === Range.prototype && Object.getPrototypeOf([]) === Array.prototype;
range.push(9);
return isMade && range.length === 3 && range.pop() === 9 && range.includes(5) && first === 6 && Math.max(...doubled) === 8 &&
  String(doubled) === "doubled" && doubled.join() === "3,4" && new Set(doubled).has(8) && new Doubled(3).length === 3 &&
  Reflect.construct(Array, [1, 2], Range).getFirst() === 1;`,
  ],
  [
    "gives the results of an array's methods the class that Symbol.species names",
    `class Range extends Array {
  static get [Symbol.species]() { return Array; }
}
const range = new Range(3, 4);
const results = [range.map((value) => value * 2), range.filter((value) => value > 3), range.slice(1), range.concat([5]), range.flatMap((value) => [value, value]), range.splice(0, 1)];
return results.every((result) => !(result instanceof Range) && Object.getPrototypeOf(result) === Array.prototype) &&
  results.map((result) => result.join()).join(";") === "6,8;4;4;3,4,5;3,3,4,4;3" && range.join() === "4" && range instanceof Range && Array[Symbol.species] === Array;`,
  ],
  [
    "groups values with Map.groupBy",
    `const log = [];
const source = { [Symbol.iterator]: () => ({ next: () => ({ done: false, value: 1 }), return: () => { log.push("closed"); return {}; } }) };
const describe = (run) => { try { run(); } catch (error) { log.push(error.name); } };
describe(() => Map.groupBy(source, () => { throw new RangeError("key"); }));
describe(() => Map.groupBy(null, () => 1));
describe(() => Map.groupBy([1], 1));
const groups = Map.groupBy([3, 1, 4, 1, 5], (value, index) => { log.push(index); return value % 2 === 1; });
const zeros = Map.groupBy([-0, 0, NaN, NaN], (value) => value);
const shared = {};
return log.join() === "closed,RangeError,TypeError,TypeError,0,1,2,3,4" &&
  groups instanceof Map && [...groups.keys()].join() === "true,false" && groups.get(true).join() === "3,1,1,5" && groups.get(false).join() === "4" &&
  Object.is([...zeros.keys()][0], 0) && zeros.size === 2 && zeros.get(NaN).length === 2 &&
  Map.groupBy([1, 2], () => shared).get(shared).length === 2 && Map.groupBy.length === 2 && Map.groupBy.name === "groupBy";`,
  ],
  [
    "passes one entry object to Object.fromEntries many times",
    `const pair = ["", 0];
let count = 0;
const source = { [Symbol.iterator]: () => ({ next: () => {
  count += 1;
  pair[0] = "key" + count;
  pair[1] = count;
  return { done: count > 2, value: pair };
} }) };
const { key1, key2 } = Object.fromEntries(source);
return key1 === 1 && key2 === 2;`,
  ],
  [
    "keeps the error of an iterator that fails in Object.fromEntries",
    `const fail = () => { throw new RangeError("next"); };
const describe = (next, close) => {
  let closed = 0;
  const source = { [Symbol.iterator]: () => ({ next, return: () => { closed += 1; return close(); } }) };
  try { Object.fromEntries(source); } catch (error) { return error.name + (closed <= 1); }
};
const source = { [Symbol.iterator]: () => ({ next: fail, return: 5 }) };
let name = "";
try { Object.fromEntries(source); } catch (error) { name = error.name; }
return name === "RangeError" && describe(fail, () => ({})) === "RangeErrortrue" && describe(() => 5, () => ({})) === "TypeErrortrue" &&
  describe(fail, () => { throw new TypeError("close"); }) === "RangeErrortrue" && describe(fail, () => 5) === "RangeErrortrue";`,
  ],
  [
    "gives a wrong entry of an endless iterator to a built-in",
    `const log = [];
const source = { [Symbol.iterator]: () => ({ next: () => ({ done: false, value: 1 }), return: () => { log.push("closed"); return {}; } }) };
const describe = (run) => { try { run(); } catch (error) { log.push(error.name); } };
describe(() => Object.fromEntries(source));
describe(() => new Map(source));
describe(() => Array.from(source, () => { throw new RangeError("mapped"); }));
return log.join() === "closed,TypeError,closed,TypeError,closed,RangeError";`,
  ],
  [
    "ends an iterator with any truthy done",
    `const list = (done) => {
  let count = 0;
  const source = { [Symbol.iterator]: () => ({ next: () => { count += 1; return { done: count > 5 || (count > 2 && done), value: count }; } }) };
  return [...source].length;
};
return [list(1), list("yes"), list({}), list(0), list(""), list(null)].join() === "2,2,2,5,5,5";`,
  ],
  [
    "gets a primitive from an iterator's methods",
    `const describe = (first, next, close) => {
  const source = { [Symbol.iterator]: () => first ?? { next: () => next, return: close } };
  try { for (const value of source) break; } catch (error) { return error.name; }
  return "closed";
};
const result = { done: false, value: 1 };
return [describe(5), describe(undefined, 5), describe(undefined, result, () => 5), describe(undefined, result, () => ({})),
  describe(undefined, result, null), describe(undefined, result, 5)].join() === "TypeError,TypeError,TypeError,closed,closed,TypeError";`,
  ],
  [
    "throws in a loop over an iterator that can't close",
    `const describe = (run) => {
  const source = { [Symbol.iterator]: () => ({ next: () => ({ done: false, value: 1 }), return: () => { throw new RangeError("close"); } }) };
  try { run(source); } catch (error) { return error.name; }
  return "none";
};
return [describe((source) => { for (const value of source) throw new TypeError("body"); }),
  describe((source) => { for (const value of source) break; }),
  describe((source) => { const [value = 1] = source; }),
  describe((source) => { const [{ missing: { deep } }] = source; }),
].join() === "TypeError,RangeError,RangeError,TypeError";`,
  ],
  [
    "destructures an iterator with an empty pattern",
    `const log = [];
const source = { [Symbol.iterator]: () => { log.push("start"); return { next: () => { log.push("next"); return { done: true }; }, return: () => { log.push("close"); return {}; } }; } };
const [] = source;
const [first] = source;
const [, second, ...rest] = source;
return log.join() === "start,close,start,next,start,next";`,
  ],
  [
    "gets an error from an iterator's next",
    `const log = [];
const source = { [Symbol.iterator]: () => ({ next: () => { throw new RangeError("next"); }, return: () => { log.push("close"); return {}; } }) };
try { for (const value of source) log.push("body"); } catch (error) { log.push(error.name); }
return log.join() === "RangeError";`,
  ],
  [
    "writes an error's stack",
    `const error = new Error("failed");
error.stack = undefined;
const heir = Object.create(new Error("parent"));
heir.stack = "own";
return (error.stack === undefined && error.message === "failed" && Object.keys(error).length === 0 &&
    Object.getPrototypeOf(heir).stack === "own" && !Object.hasOwn(heir, "stack"));`,
  ],
  [
    "writes an error that JavaScript throws",
    `try {
    null.missing;
    return false;
}
catch (error) {
    error.message = "changed";
    error.stack = "none";
    return error.message === "changed" && error.stack === "none" && error instanceof TypeError;
}`,
  ],
  [
    "keeps an array element that can't be deleted",
    `const describe = (index, run) => {
  const list = Object.defineProperty([1, 2, 3], index, { configurable: false });
  try {
    run(list);
  } catch (error) {
    return error.name + " " + list.join() + " " + list.length;
  }
  return list.join();
};
return describe(1, (list) => { list.length = 0; }) === "TypeError 1,2 2" &&
  describe(1, (list) => list.splice(0, 3)) === "TypeError 1,2, 3" &&
  describe(1, (list) => list.pop()) === "1,2" &&
  describe(2, (list) => list.pop()) === "TypeError 1,2,3 3" &&
  describe(2, (list) => list.shift()) === "TypeError 2,3,3 3" &&
  describe(2, (list) => list.splice(0, 2, 7)) === "TypeError 1,3,3 3";`,
  ],
  [
    "changes an array in Node's order until a write fails",
    `const describe = (list, run) => {
  try {
    run(list);
  } catch (error) {
    return error.name + " " + list.join();
  }
  return list.join();
};
const fixLength = () => Object.defineProperty([1, 2, 3], "length", { writable: false });
const fixFirst = () => Object.defineProperty([1, 2, 3], 0, { writable: false });
return describe(fixLength(), (list) => list.unshift(9)) === "TypeError 1,2,3" &&
  describe(fixLength(), (list) => list.shift()) === "TypeError 2,3," &&
  describe(fixLength(), (list) => list.splice(0, 2, 7)) === "TypeError 7,3," &&
  describe(fixLength(), (list) => list.sort((left, right) => right - left)) === "3,2,1" &&
  describe(fixFirst(), (list) => list.unshift(9)) === "TypeError 1,1,2,3" &&
  describe(fixFirst(), (list) => list.unshift()) === "1,2,3" &&
  describe(Object.freeze([]), (list) => list.pop()) === "TypeError " &&
  describe(Object.freeze([]), (list) => list.shift()) === "TypeError " &&
  describe(Object.freeze([1]), (list) => list.splice(0, 0)) === "TypeError 1" &&
  describe(Object.freeze([1]), (list) => list.sort()) === "1" &&
  describe(Object.freeze([1]), (list) => list.reverse()) === "1";`,
  ],
  [
    "reads a symbol's description",
    `return (Symbol("tag").description === "tag" && Symbol().description === undefined &&
    Symbol.iterator.description === "Symbol.iterator");`,
  ],
  [
    "reads what Node adds to an error",
    `const describe = (run) => {
  try {
    run();
  } catch (error) {
    return [
      error instanceof TypeError,
      Object.getPrototypeOf(error) === TypeError.prototype,
      Object.getOwnPropertyNames(error).join(" "),
      JSON.stringify(error),
    ].join();
  }
  return "";
};
const url = new URL("https://example.com");
return describe(() => new URL("nope")) ===
    'true,true,stack message code input,{"code":"ERR_INVALID_URL","input":"nope"}' &&
  describe(() => new URL("nope", "bad")).endsWith(',"input":"nope","base":"bad"}') &&
  describe(() => { url.href = "bad"; }) ===
    'true,false,stack code input message,{"code":"ERR_INVALID_URL","input":"bad"}' &&
  describe(() => new URL()) === 'true,false,stack code message,{"code":"ERR_MISSING_ARGS"}' &&
  describe(() => URL.canParse()) === 'true,false,stack code message,{"code":"ERR_MISSING_ARGS"}' &&
  describe(() => Buffer.from(5)) === 'true,false,stack code message,{"code":"ERR_INVALID_ARG_TYPE"}' &&
  describe(() => BigInt("x")) === "false,false,stack message,{}" &&
  (() => {
    try {
      Buffer.alloc(-1);
    } catch (error) {
      const parent = Object.getPrototypeOf(error);
      return error instanceof RangeError && Object.getPrototypeOf(parent) !== RangeError.prototype;
    }
    return false;
  })();`,
  ],
  [
    "reads and writes a URL",
    `const url = new URL("../b?c=1#d", "https://User@Example.com:443/a/x");
const before = [url.href, url.origin, url.host, url.pathname, url.search, url.hash].join();
url.port = "8080";
url.pathname = "/a b";
let isRejected = false;
try {
    new URL("no scheme");
}
catch (error) {
    isRejected = error instanceof TypeError;
}
return (before === "https://User@example.com/b?c=1#d,https://example.com,example.com,/b,?c=1,#d" &&
    String(url) === "https://User@example.com:8080/a%20b?c=1#d" &&
    JSON.stringify({ url }) === '{"url":"https://User@example.com:8080/a%20b?c=1#d"}' &&
    url instanceof URL && Object.keys(url).length === 0 &&
    URL.canParse("a:b") && !URL.canParse("/b") && isRejected);`,
  ],
  [
    "hoists var",
    `const before = typeof late;
if (before) {
    var late = 1;
}
return before === "undefined" && late === 1;`,
  ],
  [
    "hoists var out of every statement",
    `const hoisted = [block, then, otherwise, first, counted, key, element, looped, repeated, one, other, tried, caught, last, labelled];
if (hoisted.length === 0) {
    { var block = 1; }
    if (hoisted) var then = 1;
    else var otherwise = 1;
    for (var first = 1; first < 1;) var counted = 1;
    for (var key in hoisted);
    for (var element of hoisted);
    while (hoisted.length) var looped = 1;
    do var repeated = 1; while (hoisted.length);
    switch (hoisted.length) {
        case 1: var one = 1;
        default: var other = 1;
    }
    try { var tried = 1; }
    catch { var caught = 1; }
    finally { var last = 1; }
    label: var labelled = 1;
}
return hoisted.length === 15 && hoisted.every((value) => value === undefined);`,
  ],
  [
    "hoists functions",
    `return early() === 3;
function early() {
    return 3;
}`,
  ],
  [
    "keeps dead zone",
    `try {
    const read = () => later;
    read();
    let later = 1;
    return later === 2;
}
catch (error) {
    return error instanceof ReferenceError;
}`,
  ],
  [
    "binds each iteration",
    `const readers = [];
for (let index = 0; index < 3; index++)
    readers.push(() => index);
return readers.map((read) => read()).join() === "0,1,2";`,
  ],
  [
    "shares var in loops",
    `const readers = [];
for (var index = 0; index < 3; index++)
    readers.push(() => index);
return readers.map((read) => read()).join() === "3,3,3";`,
  ],
  [
    "destructures",
    `const { first = 5, second: { third }, ...rest } = { second: { third: 7 }, four: 4, five: 5 };
const [head, , tail = 9, ...others] = [1, 2, undefined, 4, 5];
return (first === 5 && third === 7 && Object.keys(rest).join() === "four,five" &&
    head === 1 && tail === 9 && others.length === 2);`,
  ],
  [
    "swaps",
    `let left = 1;
let right = 2;
[left, right] = [right, left];
const target = { value: 0, other: 0 };
({ a: target.value, b: target.other = 4 } = { a: 3 });
return left === 2 && right === 1 && target.value === 3 && target.other === 4;`,
  ],
  [
    "chains optionally",
    `const missing = undefined;
const present = { read: { deep: () => 3 } };
let calls = 0;
const spend = () => (calls += 1);
const skipped = missing?.read.deep.apply(spend());
return skipped === undefined && calls === 0 && present?.read.deep?.() === 3;`,
  ],
  [
    "runs finally",
    `const steps = [];
const run = () => {
    try {
        steps.push("try");
        throw new TypeError("no");
    }
    catch (error) {
        steps.push(error.message);
        return 1;
    }
    finally {
        steps.push("finally");
    }
};
const override = () => {
    try {
        return 1;
    }
    finally {
        return 2;
    }
};
return run() === 1 && steps.join() === "try,no,finally" && override() === 2;`,
  ],
  [
    "breaks to labels",
    `let total = 0;
outer: for (const row of [[1, 2], [3, 4], [5, 6]]) {
    for (const cell of row) {
        if (cell === 2)
            continue outer;
        if (cell === 5)
            break outer;
        total += cell;
    }
}
return total === 8;`,
  ],
  [
    "switches",
    `const run = (value) => {
    const seen = [];
    switch (value) {
        case 1:
            seen.push("one");
        case 2:
            seen.push("two");
            break;
        default:
            seen.push("other");
        case 3:
            seen.push("three");
    }
    return seen.join();
};
return run(1) === "one,two" && run(3) === "three" && run(9) === "other,three";`,
  ],
  [
    "builds classes",
    `class Base {
    static made = 0;
    size = 1;
    label;
    constructor(label) {
        this.label = label;
    }
    get double() {
        return this.size * 2;
    }
    set double(value) {
        this.size = value / 2;
    }
    describe() {
        return \`base \${this.label}\`;
    }
    static create() {
        return new this("made");
    }
}
class Derived extends Base {
    extra = this.size + 1;
    constructor() {
        super("derived");
    }
    describe() {
        return \`\${super.describe()} derived \${new.target === undefined}\`;
    }
}
const derived = new Derived();
derived.double = 10;
return (derived.describe() === "base derived derived true" && derived.size === 5 && derived.extra === 2 &&
    derived instanceof Base && Object.getPrototypeOf(Derived) === Base &&
    Object.keys(derived).join() === "size,label,extra" && derived.constructor.name === "Derived");`,
  ],
  [
    "requires new",
    `class Base {
    static made = 0;
    size = 1;
    label;
    constructor(label) {
        this.label = label;
    }
    get double() {
        return this.size * 2;
    }
    set double(value) {
        this.size = value / 2;
    }
    describe() {
        return \`base \${this.label}\`;
    }
    static create() {
        return new this("made");
    }
}
class Derived extends Base {
    extra = this.size + 1;
    constructor() {
        super("derived");
    }
    describe() {
        return \`\${super.describe()} derived \${new.target === undefined}\`;
    }
}
try {
    Base();
    return false;
}
catch (error) {
    return error instanceof TypeError;
}`,
  ],
  [
    "constructs functions",
    `function Point(x) {
    this.x = x;
}
Point.prototype.read = function () {
    return this.x;
};
const point = Reflect.construct(Point, [4]);
return point.read() === 4 && point instanceof Point && point.constructor === Point;`,
  ],
  [
    "spreads",
    `const source = { a: 1, get b() { return 2; } };
const copy = { ...source, a: 3, ...null };
const max = Math.max(...[1, 5, 3], ...new Set([9]));
return copy.a === 3 && copy.b === 2 && max === 9 && [..."ab", ...new Map([[1, 2]]).keys()].join() === "a,b,1";`,
  ],
  ["orders keys", `return Object.keys({ b: 1, 2: 1, a: 1, 1: 1 }).join() === "1,2,b,a";`],
  [
    "lists loop keys",
    `const child = Object.create({ inherited: 1, own: 2 });
child.own = 3;
const keys = [];
for (const key in child)
    keys.push(key);
return keys.join() === "own,inherited";`,
  ],
  ["compares loosely", `return null == undefined && !(0 == null) && "1" == 1 && NaN != NaN;`],
  [
    "assigns logically",
    `const options = { b: 0, c: 1 };
options.a ??= 5;
options.b ||= 6;
options.c &&= 7;
return options.a === 5 && options.b === 6 && options.c === 7;`,
  ],
  [
    "uses operators",
    `return 7 % -3 === 1 && -7 % 3 === -1 && 2 ** 10 === 1024 && (5 & 3) === 1 && (5 | 3) === 7 && (5 ^ 3) === 6 &&
    ~5 === -6 && -1 >>> 28 === 15 && 1 << 4 === 16 && "a" + 1 === "a1" && void 0 === undefined;`,
  ],
  [
    "increments text",
    `let value = "5";
const before = value++;
return before === 5 && value === 6;`,
  ],
  [
    "defines properties",
    `const object = {};
Object.defineProperty(object, "hidden", { value: 1 });
let isRefused = false;
try {
    object.hidden = 2;
}
catch (error) {
    isRefused = error instanceof TypeError;
}
return isRefused && Object.keys(object).length === 0 && object.hidden === 1;`,
  ],
  [
    "freezes",
    `const frozen = Object.freeze({ a: 1 });
try {
    frozen.a = 2;
    return false;
}
catch {
    return Object.isFrozen(frozen) && !Object.isFrozen({ a: 1 });
}`,
  ],
  [
    "traps proxies",
    `const log = [];
const target = { a: 1 };
const proxy = new Proxy(target, {
    get: (inner, key) => {
        log.push(\`get \${String(key)}\`);
        return Reflect.get(inner, key);
    },
    set: (inner, key, value) => {
        log.push(\`set \${String(key)}\`);
        return Reflect.set(inner, key, value * 2);
    },
    has: (_inner, key) => key === "magic",
    deleteProperty: (inner, key) => Reflect.deleteProperty(inner, key),
});
proxy.b = proxy.a + 1;
delete proxy.a;
return log.join() === "get a,set b" && target.b === 4 && "magic" in proxy && !("a" in target);`,
  ],
  [
    "revokes",
    `const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
const before = proxy.a;
revoke();
try {
    return proxy.a === 2;
}
catch (error) {
    return before === 1 && error instanceof TypeError;
}`,
  ],
  [
    "uses arrays",
    `const list = [3, 1, 2];
list.unshift(9);
list.shift();
const popped = list.pop();
list.reverse();
return (popped === 2 && list.join("-") === "1-3" && list.concat([4], 5).length === 4 && list.includes(3) &&
    list.indexOf(3) === 1 && list.reduce((total, value) => total + value) === 4 &&
    list.slice(-1)[0] === 3 && Array.from({ length: 2 }, (_value, index) => index).join() === "0,1" &&
    list.some((value) => value > 2) && !list.every((value) => value > 2) && list.find((value) => value > 1) === 3);`,
  ],
  [
    "truncates arrays",
    `const list = [1, 2, 3];
list.length = 1;
list[2] = 5;
return list.length === 3 && !(1 in list) && list[2] === 5;`,
  ],
  [
    "uses collections",
    `const map = new Map([["a", 1], [NaN, 2]]);
map.set("b", 3);
map.delete("a");
const key = {};
const weak = new WeakMap([[key, 7]]);
return map.size === 2 && map.get(NaN) === 2 && [...map.values()].join() === "2,3" && weak.get(key) === 7 && !map.has("a");`,
  ],
  [
    "converts objects",
    `const money = { valueOf: () => 5, toString: () => "five" };
return money * 2 === 10 && \`\${money}\` === "five" && \`\${[1, [2, 3]]}\` === "1,2,3";`,
  ],
  [
    "names functions",
    `const arrow = () => 1;
const holder = { method() { return 1; }, field: () => 1 };
return arrow.name === "arrow" && holder.method.name === "method" && holder.field.name === "field" && ((_a, _b = 1) => 1).length === 1;`,
  ],
  [
    "reads the length and name of JavaScript's own functions",
    `const own = [Object.keys, Object.defineProperty, Array.isArray, [].push, [].pop, [].slice, "".at,
    "".trimLeft, new Map().get, new Map().set, new Set().keys, Math.max, Math.floor, Date.UTC, JSON.stringify,
    Reflect.apply, (() => 1).bind];
return own.map((item) => item.name + item.length).join() === "keys1,defineProperty3,isArray1,push1,pop0,slice2,at1," +
    "trimStart0,get1,set2,values0,max2,floor1,UTC7,stringify3,apply3,bind1";`,
  ],
  [
    "compares the names that JavaScript gives one function",
    `return Set.prototype.keys === Set.prototype.values && Number.parseInt === parseInt &&
    "".trimLeft === "".trimStart && Map.prototype.entries === Map.prototype[Symbol.iterator];`,
  ],
  [
    "tells async and generator functions from others",
    `const load = async () => 1;
function* list() { yield 1; }
async function* stream() { yield 1; }
const holder = { async read() { return 1; } };
const kinds = [load, list, stream, holder.read, () => 1].map((item) => item.constructor.name).join();
return kinds === "AsyncFunction,GeneratorFunction,AsyncGeneratorFunction,AsyncFunction,Function" &&
    Object.prototype.toString.call(load) === "[object AsyncFunction]" && load instanceof Function &&
    Object.getPrototypeOf(load) !== Function.prototype && !Object.hasOwn(load, "prototype") &&
    Object.hasOwn(list, "prototype") && !Object.hasOwn(list.prototype, "constructor") &&
    Object.getPrototypeOf(list.prototype) !== Object.prototype;`,
  ],
  [
    "binds this",
    `const holder = { value: 4, read() { return [1].map(() => this.value)[0]; } };
const bound = holder.read.bind({ value: 8 });
return holder.read() === 4 && bound() === 8 && holder.read.call({ value: 6 }) === 6;`,
  ],
  [
    "reads tags",
    `return Object.prototype.toString.call([]) === "[object Array]" && Object.prototype.toString.call(null) === "[object Null]" &&
    Object.prototype.toString.call(1) === "[object Number]" && Object.prototype.toString.call(() => 1) === "[object Function]";`,
  ],
  [
    "passes arguments",
    `function count() {
    return arguments.length;
}
return Reflect.apply(count, undefined, [1, 2, 3]) === 3;`,
  ],
  [
    "uses symbols",
    `const key = Symbol("key");
const holder = { [key]: 1, [\`a\${1}\`]: 2 };
return holder[key] === 1 && holder.a1 === 2 && Object.keys(holder).join() === "a1" && Symbol.for("x") === Symbol.for("x");`,
  ],
  ["matches patterns", `return /^a+$/i.test("AAA") && !/b/.test("a") && /x/g.flags === "g";`],
  [
    "iterates by hand",
    `let isClosed = false;
const source = {
    [Symbol.iterator]: () => {
        let value = 0;
        return {
            next: () => ({ value: (value += 1), done: value > 5 }),
            return: () => {
                isClosed = true;
                return { value: 0, done: true };
            },
        };
    },
};
let total = 0;
for (const value of source) {
    if (value === 3)
        break;
    total += value;
}
return total === 3 && isClosed && [...source].length === 5;`,
  ],
  [
    "reads super statically",
    `class Parent {
    static label() {
        return "parent";
    }
}
class Child extends Parent {
    static label() {
        return \`child of \${super.label()}\`;
    }
}
return Child.label() === "child of parent";`,
  ],
  [
    "nests conditions",
    `const pick = (value) => (value > 0 ? "up" : value < 0 ? "down" : "flat");
return [1, -1, 0].map(pick).join() === "up,down,flat";`,
  ],
  [
    "loops with do",
    `let turns = 0;
do
    turns += 1;
while (turns < 3);
while (true) {
    turns += 1;
    if (turns > 5)
        break;
}
return turns === 6;`,
  ],
  [
    "shares arguments",
    `function read() {
    const inner = () => arguments;
    return typeof arguments === "object" && inner()[1] === 2 && inner().length === 2 && !Array.isArray(arguments) &&
        Object.prototype.toString.call(arguments) === "[object Arguments]" && [...arguments].join() === "1,2";
}
return Reflect.apply(read, undefined, [1, 2]) === true;`,
  ],
  [
    "binds late this",
    `class Parent {
    size = 2;
}
class Child extends Parent {
    read;
    constructor() {
        const read = () => this.size;
        super();
        this.read = read;
    }
}
return new Child().read() === 2;`,
  ],
  [
    "closes iterators",
    `let closed = 0;
const make = (isFailing) => ({
    [Symbol.iterator]: () => ({
        next: () => { if (isFailing)
            throw new RangeError("no"); return { value: 1, done: false }; },
        return: () => { closed += 1; return { value: 1, done: true }; },
    }),
});
try {
    for (const _value of make(true))
        break;
}
catch { }
const before = closed;
const [first] = make(false);
return before === 0 && first === 1 && closed === 1;`,
  ],
  [
    "keeps parameter zone",
    `const later = 5;
const run = (first = () => later, _second = later) => first();
const fail = (first = (() => second)(), second = 1) => [first, second];
try {
    fail();
    return false;
}
catch (error) {
    return error instanceof ReferenceError && run() === 5;
}`,
  ],
  [
    "refuses null keys",
    `try {
    Object.keys(null);
    return false;
}
catch (error) {
    return error instanceof TypeError;
}`,
  ],
  [
    "sees array proxies",
    `const proxy = new Proxy([1, 2], {});
return Array.isArray(proxy) && Object.prototype.toString.call(proxy) === "[object Array]" && proxy.map((value) => value * 2).join() === "2,4";`,
  ],
  [
    "overflows the stack in a circular prototype chain",
    `const target = {};
const proxy = new Proxy(target, {});
Object.setPrototypeOf(target, proxy);
const describe = (run) => { try { run(); } catch (error) { return error.name; } };
return [() => "part" in proxy, () => proxy.part, () => { proxy.part = 1; }].map(describe).join() === "RangeError,RangeError,RangeError";`,
  ],
  [
    "refuses a prototype that makes a circle without a proxy",
    `const first = {}, second = {};
Object.setPrototypeOf(first, second);
const describe = (run) => { try { run(); } catch (error) { return error.name; } };
return [() => Object.setPrototypeOf(second, first), () => { second.__proto__ = first; }, () => Object.setPrototypeOf(first, first)].map(describe).join() === "TypeError,TypeError,TypeError" && Object.getPrototypeOf(second) === Object.prototype && !("part" in first);`,
  ],
  [
    "reads through a long prototype chain",
    `let last = { part: 1 };
for (let link = 0; link < 10000; link++) last = { __proto__: last };
return last.part === 1 && "part" in last;`,
  ],
  [
    "stops extension",
    `try {
    Object.setPrototypeOf(Object.freeze({}), null);
    return false;
}
catch (error) {
    return error instanceof TypeError;
}`,
  ],
  [
    "fails on symbols",
    `try {
    return Number(Symbol("a")) === 1;
}
catch (error) {
    return error instanceof TypeError;
}`,
  ],
  [
    "sees negative zero",
    `return Object.is(-0, -(+0)) && !Object.is(0, -0) && 1 / -0 === -Infinity && [NaN].includes(NaN) && [NaN].indexOf(NaN) === -1;`,
  ],
  [
    "reads the host's navigator",
    `return navigator.userAgent.startsWith("Node.js/") && typeof navigator.language === "string" && navigator.missing === undefined;`,
  ],
  [
    "splits text",
    `return "a,b".split(",").length === 2 && "abc".slice(1) === "bc" && "Ab".toLowerCase() === "ab" && "ab"[1] === "b" && "ab".length === 2;`,
  ],
  [
    "makes typed arrays",
    `const bytes = Uint8Array.of(1, 2, 300);
const view = bytes.subarray(1);
view[0] = 9;
const words = new Uint32Array(2);
words[0] = -1;
return bytes.join() === "1,9,44" && words[0] === 4294967295 && words[2] === undefined && new Uint8Array(16).length === 16 &&
    Uint8Array.from("123", Number).join() === "1,2,3" && Object.prototype.toString.call(bytes) === "[object Uint8Array]" &&
    bytes instanceof Uint8Array && ArrayBuffer.isView(bytes) && [...bytes.slice(0, 2)].join() === "1,9";`,
  ],
  [
    "reads and writes the bytes of an ArrayBuffer through views",
    `const buffer = new ArrayBuffer(8);
const view = new DataView(buffer);
const bytes = new Uint8Array(buffer);
const words = new Uint16Array(buffer, 2, 2);
view.setFloat64(0, -1.5);
const isShared = view.getBigUint64(0) === 0xbff8000000000000n && bytes.join() === "191,248,0,0,0,0,0,0";
view.setUint16(2, 258);
view.setInt32(4, 7, true);
bytes[7] = 1;
const part = new DataView(buffer, 4, 2);
const copy = buffer.slice(2, 4);
bytes[2] = 9;
const names = [];
for (const run of [() => view.getInt8(8), () => new DataView(buffer, 9), () => new DataView(bytes), () => DataView(buffer), () => new Uint16Array(buffer, 1), () => view.setInt8()]) {
    try { run(); names.push("none"); } catch (error) { names.push(error.name); }
}
return isShared && words[1] === 7 && part.getUint8(0) === 7 && part.byteOffset === 4 && part.byteLength === 2 && view.getUint32(4, true) === 16777223 &&
    new Uint8Array(copy).join() === "1,2" && copy.byteLength === 2 && bytes[2] === 9 && buffer[0] === undefined && Object.keys(buffer).length === 0 &&
    ArrayBuffer.isView(view) && !ArrayBuffer.isView(buffer) && buffer instanceof ArrayBuffer && Object.prototype.toString.call(view) === "[object DataView]" &&
    names.join() === "RangeError,RangeError,TypeError,TypeError,RangeError,none";`,
  ],
  [
    "shares the bytes of a SharedArrayBuffer",
    `const buffer = new SharedArrayBuffer(8);
const words = new Int32Array(buffer);
const bytes = new Uint8Array(buffer, 4);
words[1] = 7;
const copy = buffer.slice(4);
bytes[0] = 9;
const readLength = (prototype, value) => Object.getOwnPropertyDescriptor(prototype, "byteLength").get.call(value);
const names = [];
for (const run of [() => SharedArrayBuffer(1), () => new SharedArrayBuffer(-1), () => readLength(ArrayBuffer.prototype, buffer), () => readLength(SharedArrayBuffer.prototype, new ArrayBuffer(1))]) {
    try { run(); names.push("none"); } catch (error) { names.push(error.name); }
}
return words[1] === 9 && new DataView(buffer).getInt32(4, true) === 9 && new Int32Array(copy)[0] === 7 && copy instanceof SharedArrayBuffer && copy.byteLength === 4 &&
    !(buffer instanceof ArrayBuffer) && !ArrayBuffer.isView(buffer) && Object.prototype.toString.call(buffer) === "[object SharedArrayBuffer]" && names.join() === "TypeError,RangeError,TypeError,TypeError";`,
  ],
  [
    "encodes text",
    `let isRefused = false;
try {
    encodeURIComponent("\\ud800");
}
catch (error) {
    isRefused = error instanceof URIError;
}
return isRefused && encodeURIComponent("a b/\u00e9") === "a%20b%2F%C3%A9" && decodeURIComponent("%C3%A9") === "\u00e9" &&
    new TextEncoder().encode("\u00e9").join() === "195,169";`,
  ],
  [
    "calls and extends the classes of the host as JavaScript does",
    `class Coder extends TextEncoder {
    count(text) { return this.encode(text).length; }
}
class Numbers extends Intl.NumberFormat {
    double(value) { return this.format(2 * value); }
}
class Work extends Function {
    twice(value) { return this(this(value)); }
}
const names = [];
for (const run of [() => TextEncoder(), () => Intl.Segmenter(), () => Intl.PluralRules("en"), () => Intl.NumberFormat("en"), () => Intl.Collator()]) {
    try { run(); names.push("none"); } catch (error) { names.push(error.name); }
}
const coder = new Coder();
return names.join() === "TypeError,TypeError,TypeError,none,none" && coder.count("\u00e9") === 2 && coder instanceof Coder && coder instanceof TextEncoder &&
    new Numbers("en").double(1000) === "2,000" && Intl.NumberFormat("en").format(1000) === "1,000" && new Work("value", "return value + 1").twice(1) === 3;`,
  ],
  [
    "extends only constructors with a prototype",
    `const names = [];
for (const Parent of [undefined, 1, {}, () => 1, Math.max, function () {}.bind(null), function* () {}, Proxy, Object.assign(function () {}, { prototype: 1 }), null, function () {}, class {}, Map]) {
    try { class Child extends Parent {} names.push("none"); } catch (error) { names.push(error.name); }
}
class Plain {}
class Bare extends null {}
return names.slice(0, 9).every((name) => name === "TypeError") && names.slice(9).join() === "none,none,none,none" &&
    Object.getPrototypeOf(Plain.prototype) === Object.prototype && Object.getPrototypeOf(Bare.prototype) === null;`,
  ],
  [
    "decodes text",
    `const decoder = new TextDecoder();
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const names = [];
for (const run of [() => strict.decode(new Uint8Array([255])), () => new TextDecoder("none"), () => TextDecoder()]) {
    try { run(); names.push("none"); } catch (error) { names.push(error.name); }
}
return decoder.decode(new Uint8Array([195, 169])) === "\u00e9" && decoder.decode(new Uint8Array([97, 98, 99]).subarray(1)) === "bc" && decoder.decode() === "" &&
    decoder.decode(new Uint8Array([195])) === "\ufffd" && decoder.decode(new Uint8Array([169]), { stream: false }) === "\ufffd" &&
    strict.decode(new Uint8Array([239, 187, 191, 97])) === "\ufeffa" && decoder.decode(new Uint8Array([239, 187, 191, 97])) === "a" &&
    strict.fatal && !decoder.fatal && decoder.encoding === "utf-8" && names.join() === "TypeError,RangeError,TypeError";`,
  ],
  [
    "executes patterns",
    `const pattern = /(?<key>[a-z])(\\d)?/dg;
const first = pattern.exec("a1b");
const position = pattern.lastIndex;
const second = pattern.exec("a1b");
return first.index === 0 && first[2] === "1" && first.groups.key === "a" && first.input === "a1b" && first.length === 3 &&
    position === 2 && second[2] === undefined && pattern.exec("a1b") === null && pattern.lastIndex === 0;`,
  ],
  [
    "replaces matches",
    `const seen = [];
const text = "a1b2".replace(/([a-z])(\\d)/g, (match, letter, digit, offset, whole) => {
    seen.push([match, offset, whole].join(":"));
    return digit + letter;
});
return text === "1a2b" && seen.join() === "a1:0:a1b2,b2:2:a1b2" && "aa".replace("a", "[$&]") === "[a]a" &&
    "x-y".replaceAll("-", () => "+") === "x+y" && [..."a1b2".matchAll(/\\d/g)].map((match) => match[0]).join() === "1,2" &&
    "a, b".split(/,\\s*/).join("|") === "a|b" && "ab".match(/c/) === null && "abc".search(/c/) === 2;`,
  ],
  [
    "keeps members private",
    `class Counter {
    #count = 0;
    static #made = 0;
    static get made() {
        return Counter.#made;
    }
    get #next() {
        return this.#count + 1;
    }
    #store(value) {
        this.#count = value;
    }
    constructor() {
        Counter.#made += 1;
    }
    step() {
        this.#store(this.#next);
        return this.#count;
    }
    static has(value) {
        return #count in value;
    }
}
const counter = new Counter();
let isRefused = false;
try {
    counter.step.call({});
}
catch (error) {
    isRefused = error instanceof TypeError;
}
return counter.step() === 1 && counter.step() === 2 && Counter.made === 1 && Counter.has(counter) && !Counter.has({}) &&
    isRefused && Object.keys(counter).length === 0;`,
  ],
  [
    "reads and writes JSON",
    `const value = JSON.parse('{"a":[1,{"b":null}],"__proto__":2}', (key, inner) => (key === "b" ? "seen" : inner));
let isRefused = false;
try {
    JSON.parse("{");
}
catch (error) {
    isRefused = error instanceof SyntaxError;
}
return isRefused && JSON.stringify(value) === '{"a":[1,{"b":"seen"}],"__proto__":2}' &&
    JSON.stringify({ a: undefined, b: () => 1, c: [undefined], d: { toJSON: () => NaN }, e: new Date(0) }) ===
        '{"c":[null],"d":null,"e":"1970-01-01T00:00:00.000Z"}' && JSON.stringify([1], null, 2) === "[\\n  1\\n]" &&
    JSON.stringify({ a: 1, b: 2 }, ["b"]) === '{"b":2}';`,
  ],
  [
    "computes dates",
    `const date = new Date(Date.UTC(2024, 1, 29, 12));
date.setUTCFullYear(2025);
return date.toISOString() === "2025-03-01T12:00:00.000Z" && Number.isNaN(new Date("no").getTime()) &&
    new Date(date) - date === 0 && date > new Date(0) && Object.prototype.toString.call(date) === "[object Date]";`,
  ],
  [
    "edits arrays",
    `const list = [3, 1, , 2];
const cut = [1, 2, 3, 4, 5];
const removed = cut.splice(1, 2, 9);
return list.length === 4 && !(2 in list) && [3, 1, 2].sort().join() === "1,2,3" && [3, 1, 10].sort().join() === "1,10,3" &&
    [3, 1, 10].toSorted((left, right) => left - right).join() === "1,3,10" && removed.join() === "2,3" && cut.join() === "1,9,4,5" &&
    [1, [2, [3]]].flat().length === 3 && [1, 2].flatMap((value) => [value, value]).join() === "1,1,2,2" &&
    [1, 2, 3].findLast((value) => value < 3) === 2 && new Array(3).fill(0).join() === "0,0,0" && [1, 2, 3].at(-1) === 3;`,
  ],
  [
    "computes BigInts",
    `let isRefused = false;
try {
    1n + 1;
}
catch (error) {
    isRefused = error instanceof TypeError;
}
let count = 1n;
count++;
return isRefused && count === 2n && 2n ** 64n === 18446744073709551616n && -7n / 2n === -3n && (5n & 3n) === 1n && 2n > 1 &&
    BigInt.asUintN(8, 257n) === 1n && typeof count === "bigint" && \`\${count}\` === "2";`,
  ],
  [
    "tags templates",
    `const read = (strings, ...values) => strings.raw.join("|") + values.join() + strings.length;
const again = () => ((strings) => strings)\`a\`;
return read\`a\${1}\\n\${2}\` === "a|\\\\n|1,23" && String.raw\`\\n\${1}\` === "\\\\n1" && again() === again();`,
  ],
  [
    "makes functions from text",
    `const add = new Function("left", "right = 2", "return left + right + (typeof add === 'undefined' ? 1 : 0)");
let isRefused = false;
try {
    new Function("return (");
}
catch (error) {
    isRefused = error instanceof SyntaxError;
}
return add(1) === 4 && add.name === "anonymous" && isRefused && add.toString().startsWith("function anonymous(left,right = 2");`,
  ],
  [
    "reads the code of an error that Node throws",
    `const read = (run) => {
    try {
        run();
        return "none";
    }
    catch (error) {
        return [error.name, error.code, "code" in error, Object.keys(error), Object.getOwnPropertyNames(error)].join();
    }
};
return (read(() => Buffer.alloc(-1)) === "RangeError,ERR_OUT_OF_RANGE,true,code,stack,code,message" &&
    read(() => Buffer.from("a").toString("none")) === "TypeError,ERR_UNKNOWN_ENCODING,true,code,stack,message,code" &&
    read(() => JSON.parse("{")) === "SyntaxError,,false,,stack,message");`,
  ],
  [
    "reads the prototype by name",
    `const parent = { size: 1 };
const child = {};
child.__proto__ = parent;
return [].__proto__ === Array.prototype && child.size === 1 && Object.keys(child).length === 0 && "__proto__" in {};`,
  ],
  [
    "binds arguments",
    `const bound = ((left, right, last) => left + right + last).bind(null, 1);
return bound(2, 3) === 6 && bound.length === 2 && String(bound) === "function () { [native code] }";`,
  ],
  [
    "divides by zero",
    `return 1 / 0 === Infinity && -1 / 0 === -Infinity && Number.isNaN(0 / 0) && Number.isNaN(1 % 0) && Math.max() === -Infinity;`,
  ],
  [
    "formats with Intl",
    `const format = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
return format.format(new Date(0)) === "19" && format.resolvedOptions().timeZone === "America/New_York" &&
    new Intl.NumberFormat("en-US").format(1234.5) === "1,234.5";`,
  ],
  [
    "encodes buffers",
    `const buffer = Buffer.from("h\u00e9");
const copy = Buffer.concat([buffer, Buffer.alloc(1)]);
copy.writeUInt8(33, 3);
return buffer.toString("hex") === "68c3a9" && copy.toString() === "h\u00e9!" && Buffer.isBuffer(copy) && !Buffer.isBuffer(new Uint8Array(1)) &&
    Buffer.byteLength("\u00e9") === 2 && copy instanceof Uint8Array && Buffer.from("aGk=", "base64").toString() === "hi";`,
  ],
];

const FORMULAS: [string, string][] = [
  ["arithmetic", "-left - (left - right) * 2 <= -(-right) + (1 - left)"],
  ["remainders", "left % 3 === right || left % -2 === right"],
  [
    "rounded quotients",
    "Math.trunc(left / 2) === right || Math.floor(left / -2) === right || Math.ceil(left / 3) === right",
  ],
  ["extrema", "Math.max(left, 1, right) - Math.min(left, right) > Math.abs(left)"],
  ["a remainder that is a truth value", "left % 2 ? right > 0 : Boolean(right)"],
  ["logic", "Boolean(left && right) || !(left || right)"],
  ["booleans as numbers", "Number(left > 0) - Number(right > 0) === 1"],
  ["a Set of what the state gives", "new Set([left, right, 0]).size === 2"],
  ["a Map keyed by what the state gives", "new Map([[left, 1], [right, 2]]).get(left) === 2"],
  ["a search of an array", "[1, 2, left].includes(right) || [left, right].indexOf(3) === 1"],
  ["a spread that overrides", "({ left, ...(left > 1 ? { left: right } : {}) }).left > left"],
];

const compileProgram = (source: string) =>
  compileSymbolicProofSpec({ source, fileName: "spec.ts" }).source;

const getDefinitions = (source: string) =>
  source.slice(source.indexOf("TypeOK =="), source.indexOf("THEOREM Invariance")).trim();

const PACKAGE = {
  "/node_modules/store/package.json":
    '{"name":"store","type":"module","exports":"./index.js","types":"index.d.ts"}',
  "/node_modules/store/index.js": `export const createStore = (initial) => {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    setState: (update) => {
      const next = update(state);
      if (Object.is(next, state)) return;
      state = Object.assign({}, state, next);
      listeners.forEach((listener) => listener(state));
    },
  };
};
`,
  "/node_modules/store/index.d.ts": `export declare const createStore: <State>(initial: State) => {
  getState: () => State;
  setState: (update: (state: State) => Partial<State>) => void;
};
`,
};

const COUNTER = `let count = 0;
export const step = () => {
  count += 1;
};
`;

const LISTED: [string, string, number][] = [
  [
    "text of a number",
    `let count = 0;
export const step = () => {
  count = (count + 1) % 12;
};
export const isShort = () => \`${"$"}{count}\`.length === (count < 10 ? 1 : 2);
`,
    12,
  ],
  [
    "the length of a text",
    `let text = "";
export const add = (letter: "a" | "b") => {
  if (text.length < 2) text += letter;
};
export const isShort = () => text.length <= 2 && "ab".repeat(2).length === 4;
`,
    7,
  ],
  [
    "text that TLA+ has no string for",
    `let text: "a" | "\u00e9" | "" = "a";
export const set = (next: "a" | "\u00e9" | "") => {
  text = next;
};
export const isRead = () => decodeURIComponent(encodeURIComponent(text)) === text;
`,
    3,
  ],
  [
    "a cache that a step fills",
    `const known = new Map<number, number>();
export const add = (key: 1 | 2) => {
  if (!known.has(key)) known.set(key, known.size);
};
export const isFilled = () => known.size <= 2 && [...known.values()].every((value) => value < 2);
`,
    5,
  ],
  [
    "an array that a step changes in place",
    `const list = [0, 0];
export const grow = (index: 0 | 1) => {
  list[index] = Math.min(list[index] + 1, 2);
};
export const isSmall = () => list.every((value) => value <= 2) && list.length === 2;
`,
    9,
  ],
  [
    "a typed array that a step fills",
    `const bytes = new Uint8Array(1);
export const grow = () => {
  bytes[0] += 64;
};
export const isWrapped = () => bytes[0] % 64 === 0 && bytes[0] < 256;
`,
    4,
  ],
  [
    "an array of a length that the state gives",
    `let size = 0;
export const grow = () => {
  size = (size + 1) % 4;
};
export const isLong = () => new Array(size).length === size && Array.from({ length: size }).length === size;
`,
    4,
  ],
  [
    "fractions",
    `let size = 1;
export const halve = () => {
  if (size > 0.25) size /= 2;
};
export const isSized = () => size === 1 || size === 0.5 || size === 0.25;
`,
    3,
  ],
  [
    "values of several types",
    `let last: string | number | undefined | null;
export const set = (next: "1" | 1 | null | undefined) => {
  last = next;
};
export const isKept = () => (typeof last === "string" ? last === "1" : (last ?? 1) === 1);
`,
    4,
  ],
  [
    "an object that a step compares by identity",
    `const first = { size: 1 };
let current = first;
export const swap = () => {
  current = current === first ? { size: 2 } : first;
};
export const isSwapped = () => (current === first) === (current.size === 1);
`,
    2,
  ],
  [
    "variables that change together, whose combinations are too many",
    `let count = 0;
let text = "0";
export const grow = () => {
  count = (count + 1) % 60;
  text = String(count);
};
export const isSame = () => Number(text) === count;
`,
    60,
  ],
  [
    "private members and dates",
    `class Clock {
  #date = new Date(Date.UTC(2024, 11, 30));
  tick() {
    if (this.#date.getUTCFullYear() < 2025) this.#date.setUTCDate(this.#date.getUTCDate() + 1);
  }
  get text() {
    return this.#date.toISOString().slice(0, 10);
  }
}
const clock = new Clock();
export const tick = () => clock.tick();
export const isTimed = () => ["2024-12-30", "2024-12-31", "2025-01-01"].includes(clock.text);
`,
    3,
  ],
];

const checkModule = (module: string) =>
  check({
    source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}====\n`,
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\n",
  });

const KEY_READS = [
  "export const read = (key: Key) => { if (notes.get(key) === 2) isFine = false; };",
  "export const read = () => { if (notes.get(root) === 2) isFine = false; };",
];

const KEY_HOLDERS: [string, string, string][] = [
  ["another entry", "notes.set(root, key);", "notes.get(notes.get(root))"],
  ["a closure", "notes.set(root, () => notes.get(key));", "notes.get(root)()"],
  [
    "a getter",
    "notes.set(root, { get size() { return notes.get(key); } });",
    "notes.get(root).size",
  ],
  [
    "a prototype",
    "notes.set(root, Object.create(key));",
    "notes.get(Object.getPrototypeOf(notes.get(root)))",
  ],
  ["a Map", "notes.set(root, new Map([[1, [key]]]));", "notes.get(notes.get(root).get(1)[0])"],
  [
    "an entry of a WeakMap in the state",
    "notes.set(root, [new WeakMap([[key, next]]), key]);",
    "notes.get(root)[0].get(notes.get(root)[1])",
  ],
];

const HELD: [string, string][] = [
  [
    "a function's this",
    "const read = (function (this: Box) { return () => this.value; }).call(first);",
  ],
  ["a bound function", "const read = (function (this: Box) { return this.value; }).bind(first);"],
  ["a bound argument", "const read = ((box: Box) => box.value).bind(undefined, first);"],
  [
    "a getter",
    "const view = { get value() { return kept.value; } }; const kept = first; const read = () => view.value;",
  ],
  ["a Map", "const kept = new Map([[1, first]]); const read = () => kept.get(1)?.value ?? 0;"],
  ["a prototype", "const kept: Box = Object.create(first); const read = () => kept.value;"],
  [
    "super",
    "const kept = { __proto__: first, read() { return super.value; } }; const read = () => kept.read();",
  ],
  [
    "a class's field",
    "class Reader { read = () => first.value; } const reader = new Reader(); const read = () => reader.read();",
  ],
  ["a proxy", "const kept = new Proxy(first, {}); const read = () => kept.value;"],
];

describe("the proof of a program that runs its packages' code", () => {
  it.each(HELD)(
    "keeps an object that a step replaces but %s still reads",
    async (_name, reader) => {
      const module = compileProgram(`interface Box {
  value: number;
  extra?: number;
}
const first: Box = { value: 0 };
${reader}
const holder = { box: first };
export const replace = () => {
  holder.box.extra = 1;
  holder.box.value = 1;
  holder.box = { value: 0 };
};
export const isUnread = () => read() === 0;
`);
      const result = await check({
        source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}====\n`,
        config: "INIT Init\nNEXT Next\nINVARIANT isUnread\nCHECK_DEADLOCK FALSE\n",
      });
      expect(result.failure).toBeUndefined();
      expect(result.violation?.name).toBe("isUnread");
    },
  );

  it.each([
    [
      "a Map's key",
      "const table = new Map<Key, number>();",
      "table.clear(); table.set(key, 2);",
      "table.get(key) === 2",
    ],
    [
      "a Set's member",
      "const table = new Set<Key>();",
      "table.clear(); table.add(key);",
      "table.has(key)",
    ],
    ["an array's element", "let held: Key[] = [];", "held = [key];", "held.includes(key)"],
    ["an element read by its index", "let held: Key[] = [];", "held = [key];", "held[0] === key"],
  ])(
    "refuses to tell a parameter from %s that an earlier step made",
    (_name, state, save, test) => {
      for (const type of ["number", '1 | "a"']) {
        expect(() =>
          compileProgram(`interface Key { id: ${type} }
${state}
let isFound = false;
export const make = (): Key => {
  const key: Key = { id: 1 };
  ${save}
  return key;
};
export const find = (key: Key) => {
  if (${test}) isFound = true;
};
export const isUnfound = () => !isFound;
`),
        ).toThrow("a comparison by identity of an object that the state holds");
      }
    },
  );

  it("tells an object that a step makes from one that an earlier step made", async () => {
    const result = await checkModule(
      compileProgram(`let held = [{ id: 0 }];
let isFound = false;
export const renew = () => {
  const made = { id: 0 };
  isFound = held.includes(made) || held[0] === made;
  held = [made];
};
export const isUnfound = () => !isFound;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it.each(KEY_HOLDERS)("keeps a WeakMap's entry whose key %s holds", async (_name, hold, read) => {
    const module = compileProgram(`const notes = new WeakMap<object, any>();
const root = {};
const save = (next: number) => {
  const key = {};
  notes.set(key, next);
  ${hold}
};
export const step = (next: 0 | 1 | 2) => {
  if (!notes.has(root)) save(next);
};
export const isSmall = () => !notes.has(root) || ${read} !== 2;
`);
    const result = await check({
      source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}====\n`,
      config: "INIT Init\nNEXT Next\nINVARIANT isSmall\nCHECK_DEADLOCK FALSE\n",
    });
    expect(result.failure).toBeUndefined();
    expect(result.violation?.name).toBe("isSmall");
  });

  it.each(KEY_HOLDERS)(
    "refuses a program that keeps replacing a WeakMap's key that an earlier step made and %s holds",
    (_name, hold, read) => {
      expect(() =>
        compileProgram(`const notes = new WeakMap<object, any>();
const root = {};
const save = (next: number) => {
  const key = {};
  notes.set(key, next);
  ${hold}
};
const isFilled = (() => {
  save(0);
  return true;
})();
export const step = (next: 0 | 1 | 2) => {
  save(next);
};
export const isSmall = () => isFilled && ${read} !== 2;
`),
      ).toThrow("tla-ts can't prove a place of the state that takes more than 200 values");
    },
  );

  it("drops a WeakMap's entry whose key a step made and nothing holds", async () => {
    const result = await checkModule(
      compileProgram(`const notes = new WeakMap<object, number>();
let count = 0;
export const setCount = (next: 0 | 1 | 2) => {
  const key = {};
  notes.set(key, next);
  count = notes.get(key) ?? 9;
};
export const isCountInRange = () => count <= 2;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "returns",
      "export const make = () => { const key = { id: 1 }; notes.set(key, 2); return key; };",
    ],
    [
      "returns in an array",
      "export const make = () => { const key = { id: 1 }; notes.set(key, 2); return [{ key }]; };",
    ],
    [
      "returns in a closure",
      "export const make = () => { const key = { id: 1 }; notes.set(key, 2); return () => key; };",
    ],
    [
      "returns as a prototype",
      "export const make = (): object => { const key = { id: 1 }; notes.set(key, 2); return Object.create(key); };",
    ],
    [
      "returns through a getter",
      "export const make = () => { const key = { id: 1 }; notes.set(key, 2); return { get key() { return key; } }; };",
    ],
    [
      "returns in a private field",
      `class Box {
  #key: Key;
  constructor(key: Key) { this.#key = key; }
  open() { return this.#key; }
}
export const make = () => { const key = { id: 1 }; notes.set(key, 2); return new Box(key); };`,
    ],
    ["takes as an argument", "export const make = (key: Key) => { notes.set(key, 2); };"],
    [
      "takes as an argument of a mixed type",
      'export const make = (key: { id: 1 | "a" }) => { notes.set(key, 2); };',
    ],
    [
      "passes to a callback",
      "export const make = (use: (key: Key) => void) => { const key = { id: 1 }; notes.set(key, 2); use(key); };",
    ],
    [
      "resolves a promise with",
      "export const make = () => { const key = { id: 1 }; notes.set(key, 2); return Promise.resolve(key); };",
    ],
    [
      "keeps for a waiting await",
      `let release = () => {};
const run = async () => {
  const key = { id: 1 };
  notes.set(key, 2);
  await new Promise<void>((resolve) => { release = resolve; });
  if (notes.get(key) === 2) isFine = false;
};
export const make = () => { void run(); };
export const finish = () => { release(); };`,
    ],
    [
      "keeps for a timer",
      `export const make = () => {
  const key = { id: 1 };
  notes.set(key, 2);
  setTimeout(() => { if (notes.get(key) === 2) isFine = false; }, 1);
};`,
    ],
    [
      "keeps in a WeakRef",
      `let held: WeakRef<Key> | undefined;
export const make = () => { const key = { id: 1 }; notes.set(key, 2); held = new WeakRef(key); return key; };
export const readHeld = () => { const key = held?.deref(); if (key && notes.get(key) === 2) isFine = false; };`,
    ],
    [
      "returned before",
      `let held: Key = { id: 0 };
export const make = () => { held = { id: 1 }; return held; };
export const save = () => { notes.set(held, 2); held = { id: 0 }; };`,
    ],
  ])("refuses to drop a WeakMap's entry whose key a step %s", (_name, make) => {
    for (const read of KEY_READS) {
      const program = `interface Key { id: number }
const notes = new WeakMap<Key, any>();
const root: Key = { id: 0 };
let isFine = true;
let count = 0;
export const flip = () => { count = 1 - count; };
${make}
${read}
export const isAlwaysFine = () => isFine;
`;
      const setProgram = program
        .replace("WeakMap<Key, any>", "WeakSet<Key>")
        .replace(/notes\.set\((\w+), 2\)/g, "notes.add($1)")
        .replace(/notes\.get\((\w+)\) === 2/g, "notes.has($1)");
      expect(() => compileProgram(program)).toThrow("tla-ts can't prove");
      expect(() => compileProgram(setProgram)).toThrow("tla-ts can't prove");
    }
  });

  it.each([
    [
      "the receiver",
      "export class Box { id = 1; save() { notes.set(this, 2); } read() { last = notes.get(this) ?? 0; } }",
    ],
    [
      "a part of the receiver",
      "export class Box { part = { id: 1 }; save() { notes.set(this.part, 2); } read() { last = notes.get(this.part) ?? 0; } }",
    ],
    [
      "a part that the constructor makes",
      "export class Box { part; constructor() { this.part = { id: 1 }; notes.set(this.part, 2); } read() { last = notes.get(this.part) ?? 0; } }",
    ],
    [
      "a part that a method replaces",
      "export class Box { part = { id: 1 }; renew() { const made = { id: 1 }; notes.set(made, 2); this.part = made; } read() { last = notes.get(this.part) ?? 0; } }",
    ],
  ])("refuses a class whose method keeps %s as a WeakMap's key", async (_name, box) => {
    await expect(
      getProgramProof({
        source: `import { TLA } from "tla";
const notes = new WeakMap<object, number>();
let last = 0;
${box}
export const law = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => last !== 2);
`,
        fileName: "spec.ts",
      }),
    ).rejects.toThrow("the class Box, whose instances may share an object with a module");
  });

  it("keeps a WeakMap's entry whose key is the class of a static method", async () => {
    const proof = await getProgramProof({
      source: `import { TLA } from "tla";
const notes = new WeakMap<object, number>();
let last = 0;
export class Box {
  static save() { notes.set(this, 2); }
  static read() { last = notes.get(this) ?? 0; }
}
export const law = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => last !== 2);
`,
      fileName: "spec.ts",
    });
    const result = await checkModule(proof.source);
    expect(result.failure).toBeUndefined();
    expect(result.violation?.name).toBe("Inv");
  });

  it.each([
    ["throws", "throw key;"],
    ["throws as an error's cause", 'throw new Error("no", { cause: key });'],
  ])("refuses to drop a WeakMap's entry whose key a step %s", async (_name, exit) => {
    const compile = (read: string) =>
      getProgramProof({
        source: `import { TLA } from "tla";
interface Key { id: number }
const notes = new WeakMap<Key, number>();
const root: Key = { id: 0 };
let isFine = true;
let count = 0;
export const flip = () => { count = 1 - count; };
export const make = () => { const key = { id: 1 }; notes.set(key, 2); ${exit} };
${read}
TLA.invariant(() => isFine);
`,
        fileName: "spec.ts",
      });
    await expect(compile(KEY_READS[0])).rejects.toThrow(
      "tla-ts can't prove a comparison by identity",
    );
    await expect(compile(KEY_READS[1])).rejects.toThrow(
      "tla-ts can't prove a place of the state that takes more than 200 values",
    );
  });

  it("proves an invariant that reads an object the state holds twice", async () => {
    const result = await checkModule(
      compileProgram(`const notes = new Map<string, { next: number }[]>([["root", []]]);
export const step = (next: 0 | 1) => {
  const note = { next };
  notes.set("root", [note, note]);
};
export const isSmall = () => notes.get("root")?.[1]?.next !== 2;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(3);
  });

  it("lists a counter with the table it counts, where the proof already joins two places", () => {
    const module = compileProgram(`const cache = new Map<string, number>();
const order: string[] = [];
let count = 0;
export const save = (key: "a" | "b" | "c" | "d", value: 1 | 2 | 3) => {
  if (!cache.has(key)) {
    order.push(key);
    count++;
  }
  cache.set(key, value);
  if (order.length === 3) {
    cache.delete(order.shift() ?? "");
    count--;
  }
};
export const isCounted = () => cache.size === count && order.length === count;
`);
    expect(module).toMatch(/TypeOK == state \\in 0\.\.\d+\n/);
  });

  it("reads the text of a function as Node does, with its types blanked", () => {
    const source = `${COUNTER}const double = (value: number): number => value * 2;
export const holds = (): boolean => double.toString() === "(value        )         => value * 2";
`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
  });

  it("writes to the console and runs its tasks as Node does", () => {
    const source = `${COUNTER}const task = console.createTask("work");
const doesThrow = (run: () => unknown) => {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof Error && !(error instanceof TypeError);
  }
};
export const holds = (): boolean =>
  console.error("%s", "shown") === undefined &&
  Object.keys(task).join() === "run" &&
  task.run(() => 5) === 5 &&
  doesThrow(() => console.createTask("")) &&
  doesThrow(() => Reflect.apply(task.run, task, [1])) &&
  doesThrow(() => Reflect.apply(task.run, {}, [() => 5]));
`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
  });

  it.each([
    [
      "a sealed object",
      `const box: { size: number; extra?: number } = Object.seal({ size: 1 });
const isAdded = Reflect.set(box, "extra", 1);
const isRemoved = Reflect.deleteProperty(box, "size");
export const holds = (): boolean =>
  !isAdded && !isRemoved && Reflect.set(box, "size", 1) && !Object.isExtensible(box);`,
    ],
    [
      "a store of AsyncLocalStorage",
      `import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage<number>();
const read = (extra: number) => (storage.getStore() ?? 0) + extra;
const fail = () => {
  throw new Error("failed");
};
const runFailure = () => {
  try {
    storage.run(3, fail);
  } catch {
    return storage.getStore();
  }
};
export const holds = (): boolean =>
  storage.run(1, () => storage.run(2, read, 5) + read(0)) === 8 &&
  storage.run(1, function (this: unknown) {
    return this === null;
  }) &&
  runFailure() === undefined &&
  storage.getStore() === undefined;`,
    ],
    [
      "the graphemes and words of a text",
      `const segment = (text: string, granularity?: "grapheme" | "word") => [
  ...new Intl.Segmenter("en", { granularity }).segment(text),
];
const words = segment("Hi you", "word");
export const holds = (): boolean =>
  segment("e\\u0301a").length === 2 &&
  segment("").length === 0 &&
  words.map((part) => part.segment + part.index).join() === "Hi0, 2,you3" &&
  words.filter((part) => part.isWordLike).length === 2;`,
    ],
    [
      "the keys of JavaScript's own prototypes",
      `export const holds = (): boolean =>
  Reflect.ownKeys(Object.prototype).includes("hasOwnProperty") &&
  Object.getOwnPropertySymbols(Array.prototype).length === 2 &&
  Object.keys(Object.prototype).length === 0;`,
    ],
    [
      "the message of JSON.parse's error",
      `const readMessage = (text: string) => {
  try {
    JSON.parse(text);
  } catch (error) {
    return error instanceof SyntaxError ? error.message : "other";
  }
};
export const holds = (): boolean =>
  readMessage("") === "Unexpected end of JSON input" &&
  readMessage("undefined") === '"undefined" is not valid JSON' &&
  readMessage("[]") === undefined;`,
    ],
    [
      "a property that import.meta doesn't have",
      `export const holds = (): boolean => Reflect.get(Object, "env") === import.meta.env;`,
    ],
    [
      "whether the host's object has a getter",
      `export const holds = (): boolean => Object.hasOwn(ArrayBuffer.prototype, "detached");`,
    ],
  ])("reads %s as Node does", (_title, source) => {
    expect(compileProgram(`${COUNTER}${source}\n`)).toContain("\nholds ==\n  TRUE\n");
  });

  it.each([
    ["new () => object", "typeof given", '"function"', '"object"'],
    ["abstract new () => object", "typeof given", '"function"', '"object"'],
    ["typeof Point", "typeof given", '"function"', '"object"'],
    ["{ (): void; size: number }", "given.size", "args[0].size", "undefined"],
  ])(
    "opens a value of type %s as a function where it reads %s",
    async (type, code, right, wrong) => {
      const prove = (value: string) =>
        getProgramProof({
          source: `import { TLA } from "tla";
class Point {
  static size = 3;
}
export const read = (given: ${type}) => ${code};
export const create = () => new Point();
TLA.contract(read, ({ args, exit }) => exit.ok && exit.value === ${value});
`,
          fileName: "spec.ts",
        });
      expect((await prove(right)).source).toContain("\nreadContract ==\n  TRUE\n");
      expect((await prove(wrong)).source).not.toContain("\nreadContract ==\n  TRUE\n");
    },
  );

  it.each(["name", "length", "prototype"])(
    "knows nothing about the %s of a function that a caller passes",
    async (key) => {
      const proof = await getProgramProof({
        source: `import { TLA } from "tla";
const read = (given: any) => given.${key};
export const isOwn = (given: () => void) => [undefined, 0, "given"].includes(read(given)) ? 1 : 2;
TLA.contract(isOwn, ({ exit }) => exit.ok && exit.value === 1);
`,
        fileName: "spec.ts",
      });
      expect(proof.source).not.toContain("\nisOwnContract ==\n  TRUE\n");
    },
  );

  const proveStep = (body: string, claim: string) =>
    getProgramProof({
      source: `import { TLA } from "tla";
const run = (step: () => void, size: number) => ${body};
TLA.contract(run, ({ args: [step, size], exit }) => ${claim});
`,
      fileName: "spec.ts",
    });

  it.each([
    ["a text", "typeof `run ${step.name}`", 'exit.ok && exit.value === "string"'],
    [
      "its own text",
      "`${step.name}` === step.name && String(step.name) === step.name",
      "exit.ok && exit.value",
    ],
    ["the message of an error", "{ throw new Error(`${step.name} failed`); }", "!exit.ok"],
    ["a default", 'step.name || "anonymous"', 'exit.ok && exit.value !== ""'],
    [
      "a choice by its length",
      'step.name.length > 0 ? step.name : "anonymous"',
      'exit.ok && exit.value !== ""',
    ],
    ["a test of its start", 'step.name.startsWith("use") ? 1 : 2', "exit.ok && exit.value < 3"],
    ["upper case", "typeof step.name.toUpperCase()", 'exit.ok && exit.value === "string"'],
    ["a joined list", 'typeof [step.name, "end"].join(", ")', 'exit.ok && exit.value === "string"'],
    ["JSON", "typeof JSON.stringify({ name: step.name })", 'exit.ok && exit.value === "string"'],
    [
      "a key of a Map",
      "new Map([[step.name, size]]).get(step.name)",
      "exit.ok && exit.value === size",
    ],
    [
      "a text with its length",
      "typeof `${step.length} arguments`",
      'exit.ok && exit.value === "string"',
    ],
    [
      "a key of an object",
      "{ const sizes: Record<string, number> = {}; sizes[step.name] = size; return size; }",
      "exit.ok && exit.value === size",
    ],
    [
      "a key that it reads back",
      "{ const sizes = Object.create(null); sizes[step.name] = size; return sizes[step.name]; }",
      "exit.ok && exit.value === size",
    ],
    [
      "the only key of an object",
      "Object.keys({ [step.name]: size }).length",
      "exit.ok && exit.value === 1",
    ],
    [
      "a key before another",
      "({ [step.name]: size, last: 2 } as any).last",
      "exit.ok && exit.value === 2",
    ],
    [
      "two texts that start differently",
      "new Map([[`a:${step.name}`, 1], [`b:${step.name}`, 2]]).size",
      "exit.ok && exit.value === 2",
    ],
    [
      "a text with a start and an end",
      '(`<${step.name}>` === "<b>") === (step.name === "b")',
      "exit.ok && exit.value",
    ],
    [
      "a step that binds it",
      "{ step.bind(null); return size; }",
      "!exit.ok || exit.value === size",
    ],
    [
      "a step that reads its code",
      "{ step.toString(); return size; }",
      "!exit.ok || exit.value === size",
    ],
  ])("uses the name of a caller's function in %s", async (_title, body, claim) => {
    expect((await proveStep(body, claim)).checks).toHaveLength(1);
  });

  it.each([
    ["the name", "step.name", 'exit.value === "step"'],
    ["the length of the name", "step.name.length", "exit.value > 0"],
    ["the start of the name", 'step.name.startsWith("u")', "exit.value === false"],
    ["a text with the name", "`run ${step.name}`", 'exit.value === "run step"'],
    ["the number of parameters", "step.length", "exit.value === 0"],
    ["the sign of the length", "step.length", "exit.value >= 0"],
    ["the text of a number, not the name,", "String(size).length", "exit.value < 9"],
    [
      "a key by the name",
      "{ const sizes: any = {}; sizes[step.name] = size; return sizes[step.name]; }",
      "exit.value === size",
    ],
    ["a text around the name", '`a${step.name}a` !== "aa"', "exit.value"],
    [
      "a part that the name may replace",
      "{ const sizes: any = { a: 5 }; sizes[step.name] = size; return sizes.a; }",
      "exit.value === 5",
    ],
    ["the name of a bound copy", "step.bind(null).name", 'exit.value === "bound step"'],
    ["the number of parameters of a bound copy", "step.bind(null).length", "exit.value === 0"],
    ["the code", 'step.toString() === "() => 1"', "exit.value === false"],
    [
      "the type of the name of a bound copy",
      "typeof step.bind(null).name",
      'exit.value === "string"',
    ],
    ["the type of the code", "typeof step.toString()", 'exit.value === "string"'],
    ["the end of a call to bind", "{ step.bind(null); return true; }", "exit.value"],
  ])("proves no false contract about %s of a caller's function", async (_title, body, claim) => {
    const proof = await proveStep(body, `exit.ok && ${claim}`);
    expect(proof.source).not.toContain("\nrunContract ==\n  TRUE\n");
  });

  const proveKeys = (body: string, claim: string) =>
    getProgramProof({
      source: `import { TLA } from "tla";
const run = (step: () => void, next: () => void): any => { ${body} };
TLA.contract(run, ({ args: [step], exit }) => exit.ok && ${claim});
`,
      fileName: "spec.ts",
    });

  it.each([
    ["Object.hasOwn", 'return Object.hasOwn(step, "name");'],
    ["in", 'return "length" in step;'],
    ["a read", "return typeof step.name === 'string';"],
  ])("assumes that a caller's function has a plain name and length: %s", async (_name, body) => {
    const proof = await proveKeys(body, "exit.value");
    expect(JSON.stringify(proof.assumptions)).toContain("as plain properties");
  });

  it.each([
    ["a spread before a key", "return { ...{ [step.name]: 1 }, a: 5 }.a;", "exit.value === 5"],
    [
      "a spread after a key",
      "return typeof { a: 5, ...{ [step.name]: 1 } }.a;",
      'exit.value === "number"',
    ],
    [
      "a spread with two names",
      "const seen: any = { [step.name]: 1, [next.name]: 2 }; return { ...seen }[next.name];",
      "exit.value === 2",
    ],
    [
      "a spread that loses a key afterwards",
      "const all: any = { ...{ [step.name]: 1 }, a: 5 }; delete all.a; return all.a;",
      "exit.value === undefined",
    ],
    [
      "a spread of a caller's object",
      "const all: any = { [step.name]: 1, ...({} as any), a: 5 }; return all.a;",
      "exit.value === 5",
    ],
    [
      "Object.assign",
      "return Object.assign({}, { [step.name]: 1 }, { a: 5 }).a;",
      "exit.value === 5",
    ],
    [
      "delete",
      "const seen: any = { [step.name]: 1 }; delete seen[step.name]; return Object.hasOwn(seen, step.name);",
      "exit.value === false",
    ],
    [
      "in",
      "const seen: any = {}; seen.a = 1; return step.name in { ...seen, [step.name]: 1 };",
      "exit.value",
    ],
    [
      "for...in",
      "const names: string[] = []; for (const key in { [step.name]: 1 }) names.push(key); return names[0];",
      "exit.value === step.name",
    ],
    [
      "Object.keys with another key",
      "return Object.keys({ b: 7, [step.name]: 1 }).includes(step.name);",
      "exit.value",
    ],
    [
      "Object.entries",
      "return Object.entries({ [step.name]: 1, [next.name]: 2 }).length <= 2;",
      "exit.value",
    ],
    [
      "Object.fromEntries",
      "return (Object.fromEntries([[step.name, 1], ['a', 5]]) as any).a;",
      "exit.value === 5",
    ],
    [
      "the rest of a pattern",
      "const { a, ...others }: any = { a: 5, [step.name]: 1 }; return others.a;",
      "exit.value === undefined",
    ],
    [
      "Object.freeze",
      "return Object.isFrozen(Object.freeze({ b: 7, [step.name]: 1 }));",
      "exit.value",
    ],
    [
      "JSON",
      "return JSON.parse(JSON.stringify({ [step.name]: 1 }))[step.name];",
      "exit.value === 1",
    ],
    [
      "a sorted list of its keys",
      "return Object.keys({ b: 7, [step.name]: 1 }).sort().includes(step.name);",
      "exit.value",
    ],
    [
      "the index 0 before a name",
      "return Object.keys({ [step.name]: 1, 0: 5 })[0];",
      'exit.value === "0"',
    ],
    [
      "a name that turns an object into JSON of its own",
      "return JSON.parse(JSON.stringify({ b: 7, [step.name]: () => 1 }))[step.name] === 1;",
      "exit.value === false",
    ],
    ["the order of two texts", "return step.name < next.name ? 1 : 2;", "exit.value < 3"],
    [
      "JSON with two unknown parts",
      "return JSON.parse(JSON.stringify({ [step.name]: step.length, b: [step.name] }))[step.name];",
      'exit.value === step.length || step.name === "b"',
    ],
    [
      "a property that it defines",
      "const seen: any = {}; Object.defineProperty(seen, step.name, { value: 1 }); return seen[step.name];",
      "exit.value === 1",
    ],
    [
      "the name of a method",
      "return ({ [step.name]() {} })[step.name].name;",
      "exit.value === step.name",
    ],
    ["a getter", "return ({ get [step.name]() { return 1; } })[step.name];", "exit.value === 1"],
    [
      "the number of its keys",
      "const seen: any = { a: 1 }; seen[step.name] = 2; return Object.keys(seen).length;",
      "exit.value < 3",
    ],
  ])("keeps an object with a caller's name as a key: %s", async (_title, body, claim) => {
    expect((await proveKeys(body, claim)).checks).toHaveLength(1);
  });

  it.each([
    [
      "an index that comes before an earlier key",
      "return Object.keys({ b: 7, [step.name]: 1 })[0];",
      'exit.value === "b"',
    ],
    [
      "a key that comes before an index",
      "for (const key in { 5: 5, [step.name]: 1 }) return key; return '5';",
      'exit.value === "5"',
    ],
    [
      "the order of JSON",
      "return JSON.stringify({ b: 7, [step.name]: 1 });",
      'exit.value.startsWith("{\\"b\\"")',
    ],
    [
      "an index after a name",
      "return Object.keys({ [step.name]: 1, 0: 5 })[0] === step.name;",
      "exit.value",
    ],
    [
      "a write that replaces the prototype",
      "const seen: any = {}; seen[step.name] = { c: 1 }; return seen.c;",
      "exit.value === undefined",
    ],
    [
      "Object.assign that replaces the prototype",
      "return (Object.assign({}, { [step.name]: { c: 1 } }) as any).c;",
      "exit.value === undefined",
    ],
    [
      "a write that adds no key",
      "const seen: any = {}; seen[step.name] = 1; return Object.hasOwn(seen, step.name);",
      "exit.value",
    ],
    [
      "a name that Object.prototype has",
      "return ({} as any)[step.name];",
      "exit.value === undefined",
    ],
    [
      "a name that Object.prototype has, in an object with keys",
      "return step.name in { [next.name]: 1 };",
      "exit.value === (step.name === next.name)",
    ],
    [
      "the order of two texts",
      "return [step.name, next.name].sort()[0] === step.name;",
      "exit.value",
    ],
    [
      "a static member, which can't have the name prototype",
      "class Seen { static [step.name] = 1; } return 1;",
      "exit.value === 1",
    ],
    [
      "a key that the object may have already",
      "const seen: any = { a: 1 }; seen[step.name] = 2; return Object.keys(seen).length;",
      "exit.value === 2",
    ],
    [
      "a key that another name replaces",
      "return Object.keys({ [step.name]: 1, [next.name]: 2 }).length;",
      "exit.value === 2",
    ],
    [
      "a key that it deletes by another name",
      "const seen: any = { b: 7 }; delete seen[step.name]; return seen.b;",
      "exit.value === 7",
    ],
    [
      "the rest of a pattern",
      "const { b, ...others }: any = { b: 7, [step.name]: 1 }; return Object.keys(others).length;",
      "exit.value === 1",
    ],
    [
      "a key that a caller's object may hold",
      "const all: any = { ...(next as any), a: 1 }; return all[step.name];",
      "exit.value === undefined",
    ],
  ])("proves no false contract about %s", async (_title, body, claim) => {
    const proof = await proveKeys(body, claim).catch(() => undefined);
    expect(proof?.source ?? "").not.toContain("\nrunContract ==\n  TRUE\n");
  });

  it.each([
    [
      "a joined tuple",
      "(list: [string, ...number[]]): any => list.join()",
      "exit.value === args[0][0]",
    ],
    [
      "a loop that builds a text",
      '(list: [string, ...string[]]): any => { let text = ""; for (const item of list) text += item; return text; }',
      "exit.value === args[0][0]",
    ],
    [
      "a tuple that it reads after a text",
      "(label: string, list: [number, ...number[]]): any => `${label}:${list.length}`",
      "exit.value === `${args[0]}:1`",
    ],
    [
      "an optional element",
      "(label: string, list: [number, number?]): any => `${label}:${list.length}`",
      "exit.value === `${args[0]}:2`",
    ],
    [
      "a rest parameter",
      '(first: string, ...others: string[]): any => [first, ...others].join("")',
      "exit.value === args[0]",
    ],
    [
      "a tuple in a field",
      '(held: { list: [string, ...number[]] }): any => held.list.join("-")',
      "exit.value === args[0].list[0]",
    ],
    [
      "a length that it compares after a text",
      "(label: string, list: [number, ...number[]]): any => { const text = `a${label}`; return text.length > 0 && list.length === 1; }",
      "exit.value",
    ],
    [
      "a length under a text",
      "(label: string, list: [number, ...number[]]): any => ({ [label]: list.length })[label]",
      "exit.value === 1",
    ],
    [
      "a joined tuple with an optional element",
      '(list: [string, string?]): any => list.join("-") !== list[0]',
      "exit.value",
    ],
    [
      "a loop over an optional element",
      '(label: string, list: [number, number?]): any => { let text = ""; for (const item of list) text += label; return text; }',
      "exit.value === args[0] + args[0]",
    ],
  ])("refuses a text beside a list with an open end: %s", async (_title, run, claim) => {
    await expect(
      getProgramProof({
        fileName: "spec.ts",
        source: `import { TLA } from "tla";
const run = ${run};
TLA.contract(run, ({ args, exit }) => exit.ok && ${claim});`,
      }),
    ).rejects.toThrow("tla-ts can't prove text that depends on the state");
  });

  it("uses the name of a caller's function beside a list with an open end", async () => {
    const proof = await getProgramProof({
      fileName: "spec.ts",
      source: `import { TLA } from "tla";
const run = (step: () => void, list: [number, ...number[]]): any =>
  typeof \`\${step.name}: \${step.length + 1}\`;
TLA.contract(run, ({ exit }) => exit.ok && exit.value === "string");`,
    });
    expect(proof.checks).toHaveLength(1);
  });

  it("refuses a value of import.meta that depends on the module's place", () => {
    const source = `${COUNTER}export const holds = (): boolean => import.meta.url !== "";\n`;
    expect(() => compileProgram(source)).toThrow("tla-ts can't prove import.meta");
  });

  it("keeps two objects that a step swaps", async () => {
    const result = await checkModule(
      compileProgram(`let left = { value: 0 };
let right = { value: 1 };
export const swap = () => {
  const held = left;
  left = right;
  right = held;
};
export const add = () => {
  if (left.value < 3) left.value += 2;
};
export const isApart = () => left.value % 2 !== right.value % 2;
export const isWhole = () => left.value >= 0 && right.value >= 0 && left.value + right.value <= 7;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(12);
  });

  it("changes an object that an earlier step took out of its place", async () => {
    const source = `let kept: { value: number } | undefined = { value: 0 };
let taken: { value: number } | undefined;
export const take = () => {
  if (kept === undefined) return;
  taken = kept;
  kept = undefined;
};
export const change = () => {
  if (taken !== undefined) taken.value = 1;
};
export const isOnePlace = () => kept === undefined || taken === undefined;
`;
    const result = await checkModule(
      compileProgram(`${source}export const isKeptWhole = () => kept === undefined || kept.value === 0;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(3);
    const broken = await checkModule(
      compileProgram(`${source}export const isUnchanged = () => taken === undefined || taken.value === 0;
`),
    );
    expect(broken.status).toBe("invariant-violation");
  });

  it("drops what a replaced object holds, which no later step reads", async () => {
    const result = await checkModule(
      compileProgram(`const store = { table: {} as Record<string, { value: number }>, count: 0 };
export const add = (name: "a" | "b", value: 1 | 2) => {
  if (name in store.table) return;
  store.table[name] = { value };
  store.count++;
};
export const clear = () => {
  store.table = {};
  store.count = 0;
};
export const isCounted = () => Object.keys(store.table).length === store.count;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(26);
  });
  it("captures no variable that a function's own parameter shadows", async () => {
    const result = await checkModule(
      compileProgram(`let total = 0;
let scale = (value: number) => value;
const createScale = (value: number, factor: number) => {
  total = value > 2 ? 0 : value + 1;
  return (value: number) => ((factor: number) => factor)(value) * factor;
};
export const step = () => {
  scale = createScale(total, 2);
};
export const reset = () => {
  total = 0;
};
export const isScaled = () => scale(3) === 3 || scale(3) === 6;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(5);
  });

  it.each(FEATURES)("runs code that %s as Node does", (_name, body) => {
    expect(new Function(`"use strict";\n${body}`)()).toBe(true);
    const source = `${COUNTER}export const holds = (): boolean => {\n${body}\n};\n`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
  });

  it("groups values with Map.groupBy by a key that depends on the state", () => {
    const source = `${COUNTER}export const holds = () => {
  const groups = Map.groupBy([1, 2, 3], (value) => value === count);
  return groups.get(false)?.length === (count >= 1 && count <= 3 ? 2 : 3);
};
`;
    expect(getDefinitions(compileProgram(source))).toMatchInlineSnapshot(`
      "TypeOK == count \\in Int

      Init == count = 0

      step ==
        /\\ count' = count + 1

      Next == step

      Spec == Init /\\ [][Next]_vars

      holds ==
        IF (count = 1) = (count = 2)
          THEN IF (count = 1) = (count = 3)
                 THEN count # 1 /\\ (count < 1 \\/ count > 3)
                 ELSE count # 1 /\\ count >= 1 /\\ count <= 3
          ELSE IF (count = 1) = (count = 3)
                 THEN count # 1 /\\ count >= 1 /\\ count <= 3
                 ELSE (count = 2) = (count = 3) /\\ count = 1 /\\ count # 2 /\\ count >= 1 /\\ count <= 3

      Inv == /\\ TypeOK
             /\\ holds"
    `);
  });

  it("allows for both a closed and an open iterator after Object.fromEntries fails", () => {
    const source = `${COUNTER}export const holds = () => {
  let closed = 0;
  const source: Iterable<[string, number]> = {
    [Symbol.iterator]: () => ({
      next: () => {
        throw new RangeError("next");
      },
      return: () => {
        closed += 1;
        return { done: true, value: undefined };
      },
    }),
  };
  try {
    Object.fromEntries(source);
  } catch {}
  return closed === 1;
};
`;
    const module = compileProgram(source);
    expect(module).toContain("\nholds(isClosed) ==\n  isClosed\n");
    expect(module).toContain("\\A isClosed \\in BOOLEAN : holds(isClosed)");
  });

  it("reads the platform that Node runs on", () => {
    const source = `${COUNTER}const platform = process.platform;
export const holds = (): boolean => platform === "${process.platform}";
export const isOther = (): boolean => platform === "none";
`;
    expect(compileProgram(source)).toMatch(/\nholds ==\n  TRUE\n[^]*\nisOther ==\n  FALSE\n/);
  });

  it.each([
    ["declare var", "declare var limit: number | undefined;"],
    ["declare global", "declare global { var limit: number | undefined; }"],
  ])("reads a variable of a %s from globalThis", (_name, declaration) => {
    const source = `${COUNTER}${declaration}
Object.assign(globalThis, { limit: 1 });
export const holds = (): boolean => limit === 1;
export const isUnset = (): boolean => limit === undefined;
`;
    expect(compileProgram(source)).toMatch(/\nholds ==\n  TRUE\n[^]*\nisUnset ==\n  FALSE\n/);
  });

  it.each(FORMULAS)("translates %s to what Node computes", async (_name, expression) => {
    const compute = new Function("left", "right", `return ${expression};`);
    const numbers = Array.from({ length: 13 }, (_value, index) => index - 6);
    const pairs = numbers.flatMap((left) =>
      numbers
        .filter((right) => compute(left, right) === true)
        .map((right) => `<<${left}, ${right}>>`),
    );
    expect(pairs.length).toBeGreaterThan(0);
    const module = compileProgram(
      `${COUNTER}export const holds = (left: number, right: number): boolean => ${expression};\n`,
    );
    const result = await check({
      source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}
Stay == UNCHANGED vars
Matches ==
  {pair \\in (-6..6) \\X (-6..6) : holds(pair[1], pair[2])} = {${pairs.join(", ")}}
====
`,
      config: "INIT Init\nNEXT Stay\nINVARIANT Matches\n",
    });
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it.each(LISTED)("lists each value of %s", async (_name, source, states) => {
    const result = await checkModule(compileProgram(source));
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(states);
  });

  it.each([
    [
      "a cache",
      `const known = new Map<number, number>();
export const add = (key: 1 | 2) => {
  known.set(key, key);
};
export const isFilled = () => known.size < 2;
`,
    ],
    [
      "an array that a step changes in place",
      `const list = [0];
export const grow = () => {
  if (list.length < 3) list.push(list.length);
};
export const isSmall = () => list.join() !== "0,1,2";
`,
    ],
    [
      "variables that change together",
      `let count = 0;
let text = "0";
export const grow = () => {
  count = (count + 1) % 60;
  if (count < 59) text = String(count);
};
export const isSame = () => Number(text) === count;
`,
    ],
    [
      "a clock",
      `let start = 0;
let count = 0;
export const step = () => {
  const now = Date.now();
  if (now - start > 1000) count = Math.min(count + 1, 2);
  start = now;
};
export const isWaiting = () => count < 2;
`,
    ],
  ])("finds the state of %s that breaks an invariant", async (_name, source) => {
    const result = await checkModule(compileProgram(source));
    expect(result.status).toBe("invariant-violation");
  });

  it("lets a test of the time or of a random value go either way", () => {
    const source = compileProgram(`let count = 0;
let last = 0;
export const step = () => {
  const now = Date.now();
  if (now - last > 5) count += 1;
  last = now;
};
export const isLucky = () => Math.random() < 0.5 || count >= 0;
`);
    expect(source).toContain(`step(isChosen_2) ==
  /\\ count' = IF isChosen_2 THEN count + 1 ELSE count
`);
    expect(source).toContain("isLucky(isChosen_1) ==\n  isChosen_1 \\/ count >= 0\n");
    expect(source).toContain("/\\ \\A isChosen_1 \\in BOOLEAN : isLucky(isChosen_1)");
  });

  it("keeps the state that a package's closure holds", () => {
    const proof = compileSymbolicProofSpec({
      source: `import { createStore } from "store";
const store = createStore({ count: 0, limit: 3 });
export const add = (amount: number) => {
  store.setState((state) => ({ count: Math.min(state.count + amount, state.limit) }));
};
export const isWithinLimit = () => store.getState().count <= 3 && store.getState().limit === 3;
`,
      fileName: "/spec.ts",
      files: new Map(Object.entries(PACKAGE)),
    });
    expect(getDefinitions(proof.source)).toBe(`TypeOK == state \\in [count: Int]

Init == state = [count |-> 0]

add(amount) ==
  /\\ state' = [count |-> Min(state.count + amount, 3)]

Next == \\E amount \\in Int : add(amount)

Spec == Init /\\ [][Next]_vars

isWithinLimit ==
  state.count <= 3

Inv == /\\ TypeOK
       /\\ isWithinLimit`);
  });

  it.each([
    [
      "both of two conditions",
      "isKnown.get(key) === true && isReady",
      'isOpen\' = (key = "a" /\\ isReady)',
    ],
    [
      "either of two conditions",
      "isKnown.get(key) === true || isReady",
      'isOpen\' = (key = "a" \\/ isReady)',
    ],
    ["one comparison", "isKnown.get(key) === true", 'isOpen\' = (key = "a")'],
  ])("assigns the value of %s", async (_name, expression, assignment) => {
    const module = compileProgram(`const isKnown = new Map([["a", true]]);
let isReady = true;
let isOpen = true;
export const setReady = (value: boolean) => {
  isReady = value;
};
export const refresh = (key: "a" | "b") => {
  isOpen = ${expression};
};
export const isAlwaysOpen = () => isOpen;
`);
    expect(module).toContain(`/\\ ${assignment}\n`);
    const result = await check({
      source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}====\n`,
      config: "INIT Init\nNEXT Next\nINVARIANT isAlwaysOpen\nCHECK_DEADLOCK FALSE\n",
    });
    expect(result.failure).toBeUndefined();
    expect(result.violation?.name).toBe("isAlwaysOpen");
  });

  it("hoists var out of a with statement", () => {
    const files = {
      "/node_modules/loose/package.json":
        '{"name":"loose","exports":"./index.js","types":"index.d.ts"}',
      "/node_modules/loose/index.js": `exports.isHoisted = function () {
  if (hidden !== undefined) with ({}) { var hidden = 1; }
  return hidden === undefined;
};
`,
      "/node_modules/loose/index.d.ts": "export declare const isHoisted: () => boolean;\n",
    };
    const proof = compileSymbolicProofSpec({
      source: `import { isHoisted } from "loose";\n${COUNTER}export const holds = () => isHoisted();\n`,
      fileName: "/spec.ts",
      files: new Map(Object.entries(files)),
    });
    expect(proof.source).toContain("\nholds ==\n  TRUE\n");
  });

  it("runs CommonJS packages, whose modules import each other", async () => {
    const files = {
      "/node_modules/counter/package.json":
        '{"name":"counter","version":"2.0.0","exports":"./index.js","types":"index.d.ts"}',
      "/node_modules/counter/index.js": `var limits = require("./limits.js");
exports.version = require("./package.json").version;
exports.isLoaded = limits.isEarly() === undefined;
function Counter() {
  if (!(this instanceof Counter)) return new Counter();
  this.count = 0;
}
Counter.prototype.step = function () {
  this.count = limits.wrap(this.count + 1);
};
exports.Counter = Counter;
if (true) {
  function getGlobal() { return this; }
}
exports.isSloppy = getGlobal() === globalThis;
`,
      "/node_modules/counter/limits.js": `var counter = require("./index.js");
var early = counter.version;
module.exports = { wrap: function (value) { return value % 3; }, isEarly: function () { return early; } };
`,
      "/node_modules/counter/index.d.ts": `export declare const version: string;
export declare const isLoaded: boolean;
export declare const isSloppy: boolean;
export declare const Counter: () => { count: number; step: () => void };
`,
    };
    const proof = compileSymbolicProofSpec({
      source: `import counters, { Counter, isLoaded, isSloppy, version } from "counter";
const counter = Counter();
export const step = () => counter.step();
export const isWrapped = () => counter.count < 3 && isLoaded && isSloppy && version === "2.0.0" && counters.Counter === Counter;
`,
      fileName: "/spec.ts",
      files: new Map(Object.entries(files)),
    });
    expect(proof.source).toContain("isWrapped ==\n  count < 3\n");
    const result = await checkModule(proof.source);
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(3);
  });

  it.each([
    ["ties to the state a closure's copy that every step updates", "count", "{count}"],
    [
      "leaves on its own a closure's copy that a step can leave behind",
      "Math.max(count, last - 1)",
      "Int",
    ],
  ])("%s", (_name, next, domain) => {
    const source = compileProgram(`let count = 0;
let seen = 0;
const createWatch = (onChange: () => void) => {
  let last = 0;
  return () => {
    if (count === last) return;
    last = ${next};
    onChange();
  };
};
const watch = createWatch(() => {
  seen = count;
});
export const add = (amount: number) => {
  count += amount;
  watch();
};
export const isSeen = () => seen === count;
`);
    expect(source).toContain(`last \\in ${domain}\n`);
  });

  it("runs a module that exports what it imports", () => {
    const source = compileSymbolicProofSpec({
      source: `import limits, { most, tools } from "limits";
let count = 0;
export const step = () => {
  count = tools.clamp(count + 1);
};
export const isLow = () => count <= most && limits === tools;
`,
      fileName: "/spec.ts",
      files: new Map(
        Object.entries({
          "/node_modules/limits/package.json":
            '{"name":"limits","type":"module","exports":"./index.js","types":"index.d.ts"}',
          "/node_modules/limits/index.js": `import * as tools from "./tools.js";
import { limit } from "./tools.js";
export { limit as most, tools, tools as default };
`,
          "/node_modules/limits/tools.js": `export const limit = 3;
export const clamp = (value) => Math.min(value, limit);
`,
          "/node_modules/limits/index.d.ts": `export declare const most: number;
export declare const tools: { clamp: (value: number) => number };
export default tools;
`,
        }),
      ),
    }).source;
    expect(source).toContain("count' = Min(count + 1, 3)");
    expect(source).toContain("isLow ==\n  count <= 3\n");
  });

  it("rejects a require of a module that it can't tell is missing", () => {
    expect(() =>
      compileSymbolicProofSpec({
        source: `import { limit } from "counter";
export const isLimited = () => limit === 3;
`,
        fileName: "/spec.ts",
        files: new Map([
          ["/node_modules/counter/package.json", '{"name":"counter","exports":"./index.js"}'],
          [
            "/node_modules/counter/index.js",
            'try { exports.limit = require("./limits"); } catch { exports.limit = 3; }',
          ],
          ["/node_modules/counter/limits.js", "module.exports = 4;"],
        ]),
      }),
    ).toThrow("tla-ts can't load the module ./limits");
  });

  it("lets a step that throws reach any state", () => {
    const source = compileProgram(`let count = 0;
export const set = (value: number) => {
  if (value < 0) throw new RangeError("negative");
  count = value;
};
export const isCounted = () => count >= 0;
`);
    expect(source).toContain(`set(value) ==
  \\/ value < 0
  \\/ /\\ count' = IF value < 0 THEN count ELSE value
`);
  });

  it("tells a number of the state apart from a string that TLA+ can't write", () => {
    const source =
      compileProgram(`${COUNTER}const isMark = (value: unknown) => value === "\u{1f600}";
export const isUnmarked = () => !isMark(count);
`);
    expect(source).toContain("isUnmarked ==\n  TRUE\n");
  });

  it("compares numbers as an Object.is of a package's own does", () => {
    const source = compileProgram(`${COUNTER}const isSame = (left: number, right: number) =>
  left === right ? left !== 0 || 1 / left === 1 / right : left !== left && right !== right;
export const isPositive = () => count < 1 || (!isSame(count, 0) && !isSame(-0, count) && isSame(0, 0));
`);
    expect(source).toContain("isPositive ==\n  count < 1 \\/ count # 0\n");
  });

  it("compares a known number with the state by Object.is", () => {
    const source = compileProgram(
      `${COUNTER}export const isStarted = () => !Object.is(0, count);\n`,
    );
    expect(source).toContain("isStarted(isNegativeZero) ==\n  count # 0 \\/ isNegativeZero\n");
  });

  it("makes an invariant that throws false", () => {
    const source = compileProgram(`${COUNTER}export const isCounted = (): boolean => {
  if (count < 0) throw new RangeError("negative");
  return true;
};
`);
    expect(source).toContain("isCounted ==\n  count >= 0\n");
  });

  it("asks for both signs of a zero and for both a frozen and an unfrozen object", () => {
    const source = compileProgram(`let state = { count: 0 };
export const step = () => {
  state = { count: state.count + 1 };
};
export const isPositiveZero = (value: number) => Object.is(value, 0) || value !== 0;
export const isOpen = () => !Object.isFrozen(state);
`);
    expect(source).toContain("isPositiveZero(value, isNegativeZero) ==");
    expect(source).toContain("isOpen(isFrozen) ==\n  ~isFrozen\n");
  });

  it("knows that every state holds a frozen object where each step freezes it", () => {
    const source = compileProgram(`let state = Object.freeze({ count: 0 });
export const step = () => {
  state = Object.freeze({ count: state.count + 1 });
};
export const isClosed = () => Object.isFrozen(state);
`);
    expect(source).toContain("isClosed ==\n  TRUE\n");
  });

  it.each([
    [
      "a write into an object that two variables may share",
      `let first = { size: 1 };
let second = first;
export const grow = () => {
  first.size += 1;
};
export const swap = () => {
  first = { size: 2 };
  second = first;
};
export const isGrown = () => second.size > 0;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "a write into an object that another step freezes",
      `const options = { size: 1 };
let count = 0;
export const lock = () => {
  Object.freeze(options);
  count = 1;
};
export const keep = () => {
  options.size = 1;
  count = 2;
};
export const isCounted = () => count >= 0;
`,
      "a write into an object that a function also freezes: do one of them",
    ],
    [
      "a comparison by identity of an object of the state",
      `let state = { count: 0 };
const first = state;
export const step = () => {
  state = { count: state.count + 1 };
};
export const isFirst = () => state === first || state.count > 0;
`,
      "a place of the state that takes more than 200 values, each of which the program's code needs",
    ],
    [
      "one object that a step leaves in two parts of the state",
      `let first = [1];
let second = [2];
export const share = (value: 1 | 2) => {
  first = [value];
  second = first;
};
export const grow = () => {
  if (first.length < 3) first.push(1);
};
export const isFilled = () => second.length > 0;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "a record that a step leaves in two variables, where another step writes into it",
      `let first = { size: 0 };
let second = { size: 0 };
export const share = () => {
  const made = { size: 1 };
  first = made;
  second = made;
};
export const grow = () => {
  first.size = 2;
};
export const isSmall = () => second.size < 2;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "a record of the state that a step also puts into a list",
      `let list = [{ size: 0 }];
let box = { size: 0 };
export const reset = () => {
  box = { size: 0 };
};
export const share = () => {
  list = [box];
};
export const grow = () => {
  list[0].size = 1;
};
export const isEmpty = () => box.size === 0;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "a record that two variables share before a step moves it into a list",
      `let first = { size: 0 };
let second = { size: 0 };
let list = [{ size: 0 }];
export const share = () => {
  first = { size: 1 };
  second = first;
};
export const move = () => {
  list = [first];
  first = { size: 0 };
};
export const grow = () => {
  list[0].size = 2;
};
export const isSmall = () => second.size < 2;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "two functions in two variables that share a local",
      `let bump = () => 0;
let read = () => 0;
export const make = () => {
  let count = 0;
  bump = () => {
    if (count < 2) count += 1;
    return count;
  };
  read = () => count;
};
export const step = () => {
  bump();
};
export const isEmpty = () => read() === 0;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "an object of the state that a function also reads",
      `let box = { size: 0 };
let read = () => 0;
export const make = () => {
  const made = { size: 0 };
  box = made;
  read = () => made.size;
};
export const grow = () => {
  box.size = 1;
};
export const isEmpty = () => read() === 0;
`,
      "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
    ],
    [
      "a function of the state that reads its arguments object",
      `let read = () => 0;
export const step = function () {
  read = () => arguments.length;
};
export const isRead = () => read() >= 0;
`,
      "arguments or new.target in a function that a step makes in the state",
    ],
    [
      "a step that suspends",
      "let count = 0;\nexport const step = async () => {\n  count += 1;\n};\nexport const isCounted = () => count >= 0;\n",
      "a call of step, which suspends",
    ],
    [
      "a state that holds only the time",
      "let time = 0;\nexport const step = () => {\n  time = Date.now();\n};\nexport const isTimed = () => time >= 0;\n",
      "a state that holds only times and random values, which the host picks",
    ],
    [
      "text of a random value",
      `${COUNTER}export const isLong = () => String(Math.random()).length > 1 && count >= 0;\n`,
      "a use of a time or a random value that the host picks",
    ],
    [
      "a loop whose length the state gives",
      `${COUNTER}export const isCounted = () => {
  let total = 0;
  for (let index = 0; index < count; index++) total += 1;
  return total === count;
};
`,
      "a function that makes more than 200 choices: give each loop a bound that the state doesn't change",
    ],
    [
      "calls without an end",
      `const fall = (depth: number): number => fall(depth + 1);
let count = 0;
export const step = () => {
  count = fall(0);
};
export const isCounted = () => count >= 0;
`,
      "calls that nest more than 400 deep",
    ],
    [
      "text made of a state without a bound",
      `${COUNTER}export const isShort = () => \`${"$"}{count}\`.length < 9;\n`,
      "a place of the state that takes more than 200 values, each of which the program's code needs",
    ],
    [
      "the message of an error that JavaScript makes",
      `${COUNTER}export const isNamed = () => {
  try {
    return (undefined as unknown as { size: number }).size === count;
  } catch (error) {
    return (error as Error).message === "";
  }
};
`,
      "a read of the message that JavaScript gives an error: Cannot read properties of undefined",
    ],
    [
      "a TextDecoder that decodes in parts",
      `const decoder = new TextDecoder();
let count = 0;
export const step = () => {
  count += decoder.decode(new Uint8Array([195]), { stream: true }).length;
};
export const isCounted = () => count >= 0;
`,
      "a TextDecoder that keeps part of its input for the next call",
    ],
    [
      "a parameter property",
      `class Step {
  constructor(readonly size: number) {}
}
let count = 0;
export const step = () => {
  count += new Step(1).size;
};
export const isCounted = () => count >= 0;
`,
      "the parameter property readonly size: number: declare a field",
    ],
    [
      "a decorator",
      `const mark = (_value: unknown, _context: unknown) => {};
@mark
class Step {}
let count = 0;
export const step = () => {
  new Step();
  count += 1;
};
export const isCounted = () => count >= 0;
`,
      "a decorator or an accessor field of a class",
    ],
  ])("refuses %s", (_name, source, message) => {
    expect(() => compileProgram(source)).toThrow(`tla-ts can't prove ${message}`);
  });

  it("refuses an invariant that writes the state", () => {
    expect(() =>
      compileProgram(
        `${COUNTER}export const isCounted = () => {\n  count += 1;\n  return true;\n};\n`,
      ),
    ).toThrow("tla-ts can't tell whether isCounted is an action or an invariant");
  });

  const compileBesideSkipped = (skipped: string, code: string) =>
    compileSymbolicProofSpec({
      source: desugar(
        `import { TLA } from "tla";
let count = 0;
export const keep = (note: unknown) => {
  ${skipped}
};
export const isSmall = TLA.forall((value: 0 | 1) => value < 2);
${code}
`,
        "spec.ts",
        "prove",
      ),
      fileName: "spec.ts",
    });

  it("doesn't drop a possible invariant whose state a skipped export may write", () => {
    expect(() =>
      compileBesideSkipped("count = 2;", "export const isLow = (): any => count < 2;"),
    ).toThrow("tla-ts can't tell whether isLow is an invariant");
  });

  it.each([
    ["the skipped export writes no state", "return note;", "(): any => count < 2"],
    ["the export returns no boolean", "count = 2;", "(): any => count"],
    ["the export reads no state", "count = 2;", "(): any => 1 < 2"],
  ])("leaves a function out of the proof when %s", (_title, skipped, read) => {
    expect(compileBesideSkipped(skipped, `export const getLow = ${read};`).assumptions).toContain(
      "keep changes nothing that the laws and the contracts read",
    );
  });

  const LAW = "export const isLow = (one: number): boolean => count < 2 || one !== one;";

  it.each([
    ["sets it", "count = 2;"],
    ["adds to it", "count += 2;"],
    ["counts it up", "count++;"],
    ["sets it in a list pattern", "[count] = [2];"],
    ["sets it in an object pattern", "({ count } = { count: 2 });"],
    ["sets it in a loop", "for (count of [1, 2]) {}"],
    ["calls a function that sets it", "const add = () => { count = 2; }; add();"],
  ])("refuses a law on state beside a skipped export that %s", (_title, skipped) => {
    expect(() => compileBesideSkipped(skipped, LAW)).toThrow(
      "tla-ts can't prove that keep leaves count alone",
    );
  });

  it("refuses a law on state beside a skipped class that sets it", () => {
    expect(() =>
      compileBesideSkipped(
        "return note;",
        `export class Runner {
  run: () => number;
  constructor(run: () => number) {
    this.run = run;
  }
  start() {
    count = 2;
    return this.run();
  }
}
${LAW}`,
      ),
    ).toThrow("tla-ts can't prove that Runner leaves count alone");
  });

  it("refuses a law on a static field beside a skipped export that sets it by its name", () => {
    expect(() =>
      compileBesideSkipped(
        'Counter["size"] = 2;',
        `export class Counter {
  static size = 0;
}
export const isLow = (one: number): boolean => Counter.size < 2 || one !== one;`,
      ),
    ).toThrow("tla-ts can't prove that keep leaves size alone");
  });

  it("keeps a law on state beside a skipped export that only reads it", () => {
    expect(compileBesideSkipped("const next = count + 1; return next;", LAW).assumptions).toContain(
      "keep changes nothing that the laws and the contracts read",
    );
  });

  it.each([
    ["a frozen object", "const limits = Object.freeze({ top: 3 });", "limits.top < 4"],
    ["a frozen list", "const limits = Object.freeze([3, 4] as const);", "limits[0] < 4"],
    ["an object", "const limits = { top: 3 };", "limits.top < 4"],
    [
      "a variable that another export counts up",
      "let held = 0;\nexport const add = () => { held += 1; };",
      "held > -1",
    ],
    ["variables from a pattern", "const [low, high] = [1, 2];", "low < high"],
    ["an object that also holds a list", "const limits = { top: 3, list: [1] };", "limits.top < 4"],
    [
      "an object that copies another",
      "const limits = { ...{ top: 3 }, size: 1 };",
      "limits.top < 4",
    ],
    [
      "an object with a computed field",
      "const add = (size: number) => size + 1;\nconst limits = { top: add(2) };",
      "limits.top < 4",
    ],
    [
      "a frozen object that a write can't change",
      "const limits = Object.freeze({ top: 3 });\nexport const lower = () => { (limits as any).top = 9; };",
      "limits.top < 4",
    ],
    ["a list", "const limits = [3] as number[];", "limits[0] < 4"],
    [
      "an object in a program that fills another",
      "const limits = { top: 3 };\nexport const fill = (size: number) => { const box: any = {}; box.top = size; return Object.keys(box).length; };",
      "limits.top < 4",
    ],
  ])("keeps a law on %s beside a skipped export", (_title, code, claim) => {
    expect(
      compileBesideSkipped(
        '(note as Map<string, number>).set("a", 1); return note;',
        `${code}\nexport const isLow = (one: number): boolean => ${claim} || one !== one;`,
      ).assumptions,
    ).toContain("keep changes nothing that the laws and the contracts read");
  });

  it("keeps a contract on a method that returns a constant", () => {
    const proof = compileSymbolicProofSpec({
      source: desugar(
        `import { TLA } from "tla";
const Yield = { kind: "yield" };
export class Fiber {
  stack: (() => void)[] = [];
  stop() {
    return Yield;
  }
}
TLA.contract(Fiber.prototype.stop, ({ exit }) => exit.ok && exit.value === Yield);
`,
        "spec.ts",
        "prove",
      ),
      fileName: "spec.ts",
    });
    expect(proof.assumptions).toContain(
      "Fiber changes nothing that the laws and the contracts read",
    );
  });

  it("refuses a law on a constant that a method of a prototype may write", () => {
    expect(() =>
      compileBesideSkipped(
        "return limits;",
        `const limits: any = { top: 3 };
class Api {
  grow(this: any) {
    this.top = 9;
  }
}
const pick = (value: any) => value;
export const getGrow = () => pick(Api.prototype.grow);
export const isLow = (one: number): boolean => limits.top < 4 || one !== one;`,
      ),
    ).toThrow("tla-ts can't prove that keep leaves limits alone");
  });

  it("proves a law on an object that no instance of a class can hold", () => {
    const proof = compileSymbolicProofSpec({
      source: desugar(
        `import { TLA } from "tla";
const state = { count: 0 };
export class Api {
  box: { count: number };
  constructor(box: { count: number }) {
    this.box = box;
  }
  grow() {
    this.box.count = 2;
  }
}
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
        "spec.ts",
        "prove",
      ),
      fileName: "spec.ts",
    });
    expect(proof.source).toContain("isSmall ==\n  TRUE\n");
  });

  it("keeps a law without state that is the default export", () => {
    expect(
      compileBesideSkipped("count = 2;", "export default (one: number): boolean => one === one;")
        .assumptions,
    ).toContain("keep changes nothing that the laws and the contracts read");
  });

  it.each([
    [
      "an object in a frozen object",
      "limits.box.top = 9;",
      "const box = { top: 3 };\nconst limits = Object.freeze({ box });",
      "limits.box.top < 4",
    ],
    [
      "a list in a frozen object",
      "limits.list.push(9);",
      "const limits = Object.freeze({ list: [1] });",
      "limits.list.length < 2",
    ],
    [
      "a variable that holds a frozen object",
      "limits = Object.freeze({ top: 9 });",
      "let limits = Object.freeze({ top: 3 });",
      "limits.top < 4",
    ],
    [
      "an object from a replaced Object.freeze",
      "(limits as any).top = 9;",
      "(Object as any).freeze = (item: unknown) => item;\nconst limits = Object.freeze({ top: 3 });",
      "limits.top < 4",
    ],
    [
      "a list from the program's own Object",
      "(note as number[]).push(9);",
      "const Object = { freeze: (item: number[]) => item };\nconst limits = Object.freeze([1]);",
      "limits.length < 2",
    ],
    [
      "an object that the program hands to a function",
      "change(limits);",
      "const change = (item: { top: number }) => { item.top = 9; };\nconst limits = { top: 3 };",
      "limits.top < 4",
    ],
    [
      "an object that the program exports by its name",
      "(note as { top: number }).top = 9;",
      "const limits = { top: 3 };\nexport { limits };",
      "limits.top < 4",
    ],
    [
      "an object that a class takes as its parent's argument",
      "class Kid extends make(limits) {} return new Kid();",
      "const make = (item: { top: number }) => { item.top = 9; return class {}; };\nconst limits = { top: 3 };",
      "limits.top < 4",
    ],
    [
      "an object whose field it sets",
      "limits.top = 9;",
      "const limits = { top: 3 };",
      "limits.top < 4",
    ],
    [
      "an exported object",
      "(note as { top: number }).top = 9;",
      "export const limits = { top: 3 };",
      "limits.top < 4",
    ],
    [
      "what an object inherits",
      "(note as any).__proto__.extra = 9;",
      "const limits: any = { top: 3 };",
      "limits.extra === undefined",
    ],
    [
      "an object that a replaced Object.freeze keeps",
      "kept.top = 9;",
      "let kept: any;\n(Object as any).freeze = (item: unknown) => { kept = item; return item; };\nconst limits = Object.freeze({ top: 3 });",
      "limits.top < 4",
    ],
    [
      "an object that code from a text keeps",
      'new Function("kept.top = 9")();',
      'new Function("Object.freeze = (item) => { kept = item; return item; }")();\nconst limits = Object.freeze({ top: 3 });',
      "limits.top < 4",
    ],
    [
      "an object that a freeze replaced through globalThis keeps",
      "kept.top = 9;",
      'let kept: any;\n(globalThis as any)["Obj" + "ect"].freeze = (item: unknown) => { kept = item; return item; };\nconst limits = Object.freeze({ top: 3 });',
      "limits.top < 4",
    ],
    [
      "what a frozen list inherits, through __proto__",
      "(limits as any).__proto__.push(7, 8);",
      "const limits = Object.freeze([3]);",
      "(limits as any)[1] === undefined",
    ],
    ["a list that it adds to", "limits.push(9);", "const limits = [3];", "limits.length < 2"],
    [
      "an exported list",
      "(note as number[]).push(9);",
      "export const limits = [3];",
      "limits.length < 2",
    ],
    [
      "an object that a field's type hides",
      "const inner = limits.top as any; inner.size = 9;",
      "const limits = { top: JSON.parse('{\"size\":3}') as number };",
      "(limits.top as any).size < 4",
    ],
    [
      "an object that a cast in a frozen object hides",
      "(limits.top as any).size = 9;",
      "const limits = Object.freeze({ top: { size: 3 } as unknown as number });",
      "(limits.top as any).size < 4",
    ],
    [
      "an object that a constant's type hides",
      "const inner = top as any; inner.size = 9;",
      "const top = { size: 3 } as unknown as number;",
      "(top as any).size < 4",
    ],
    [
      "an object from an Object.freeze that a computed name replaced",
      "(limits as any).top = 9;",
      '({} as any)["constr" + "uctor"].freeze = (item: unknown) => item;\nconst limits = Object.freeze({ top: 3 });',
      "limits.top < 4",
    ],
    [
      "a list of a constant object",
      "limits.list.push(9);",
      "const limits = { top: 3, list: [1] };",
      "limits.list.length < 2",
    ],
    [
      "the field of an object that a getter reads",
      "count = 9;",
      "const limits = Object.freeze({ get top() { return count; } });",
      "limits.top < 4",
    ],
    [
      "a variable whose type hides an object",
      "const inner = held as any; inner.size = 9;",
      "let held = { size: 3 } as unknown as number;",
      "(held as any).size < 4",
    ],
    [
      "a variable that an export sets to an object",
      "const inner = held as any; inner.size = 9;",
      "let held = 0;\nexport const fill = () => { held = { size: 3 } as unknown as number; };",
      "(held as any).size !== 9",
    ],
    [
      "a variable from a pattern whose type hides an object",
      "const inner = held as any; inner.size = 9;",
      "const [held] = [{ size: 3 }] as unknown as number[];",
      "(held as any).size < 4",
    ],
    [
      "a frozen Map",
      '(held as any).set("a", 9);',
      'const held = Object.freeze(new Map([["a", 1]]));',
      'held.get("a") === 1',
    ],
    [
      "an object that code from a text can name",
      'eval("limits.top = 9");',
      "const limits = { top: 3 };",
      "limits.top < 4",
    ],
    [
      "what a frozen object inherits, through new Function",
      'new Function("Object.prototype.extra = 9")();',
      "const limits: any = Object.freeze({ top: 3 });",
      "limits.extra === undefined",
    ],
    [
      "what a frozen object inherits, through __defineGetter__",
      '(limits as any).__proto__.__defineGetter__("extra", () => 9);',
      "const limits: any = Object.freeze({ top: 3 });",
      "limits.extra === undefined",
    ],
    [
      "what a frozen object inherits",
      "(Object.prototype as any).extra = 9;",
      "const limits: any = Object.freeze({ top: 3 });",
      "limits.extra === undefined",
    ],
  ])("refuses a law on %s that a skipped export changes", (_title, skipped, code, claim) => {
    expect(() =>
      compileBesideSkipped(
        skipped,
        `${code}\nexport const isLow = (one: number): boolean => ${claim} || one !== one;`,
      ),
    ).toThrow("tla-ts can't prove that keep leaves");
  });

  it("refuses a default export on state that a skipped export writes", () => {
    expect(() =>
      compileBesideSkipped(
        "count = 2;",
        "export default (one: number): boolean => count < 2 || one !== one;",
      ),
    ).toThrow("tla-ts can't prove that keep leaves count alone");
  });

  it("takes over where the translation of the TypeScript rejects a program", async () => {
    const program = {
      source: `import { createStore } from "store";
const store = createStore({ count: 0 });
export const step = () => {
  store.setState((state) => ({ count: state.count + 1 }));
};
export const isCounted = () => store.getState().count >= 0;
`,
      fileName: "/spec.ts",
      files: new Map(Object.entries(PACKAGE)),
    };
    expect(() => compileProofSpec(program)).toThrow();
    expect(await getProgramProof(program)).toEqual({
      ...compileSymbolicProofSpec(program),
      assumptions: ["Numbers are integers, and no result passes 2^53"],
      modules: new Map(),
      isCompiled: false,
    });
  });
});
