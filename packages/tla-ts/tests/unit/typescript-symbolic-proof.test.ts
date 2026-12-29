import { describe, expect, it } from "vite-plus/test";
import { check, prove } from "../../src";
import { getProgramProof } from "../../src/typescript/program-proof";
import { compileProofSpec } from "../../src/typescript/proof";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";
import { getVerdict, IDENTITY_REFUSAL } from "./verdict-harness";

const FEATURES: [string, string][] = [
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

const UNPROVED = new RegExp(`^(?:not proved|${IDENTITY_REFUSAL})$`);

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

  it.each([
    ["===", "", "key === root"],
    ["==", "", "key == root"],
    ["Object.is", "", "Object.is(key, root)"],
    [
      "switch",
      "const isRoot = (key: Key) => { switch (key) { case root: return true; default: return false; } };",
      "isRoot(key)",
    ],
    ["includes", "const list = [root];", "list.includes(key)"],
    ["indexOf", "const list = [root];", "list.indexOf(key) === 0"],
    ["lastIndexOf", "const list = [root];", "list.lastIndexOf(key) === 0"],
    ["some", "const list = [root];", "list.some((item) => item === key)"],
    ["Map.get", "const table = new Map([[root, 2]]);", "table.get(key) === 2"],
    ["Map.has", "const table = new Map([[root, 2]]);", "table.has(key)"],
    ["Set.has", "const list = new Set([root]);", "list.has(key)"],
    ["Set.delete", "const build = () => new Set([root]);", "build().delete(key)"],
    ["Set.size", "", "new Set([root, key]).size === 1"],
    ["WeakMap.get", "const table = new WeakMap([[root, 2]]);", "table.get(key) === 2"],
    ["WeakSet.has", "const list = new WeakSet([root]);", "list.has(key)"],
  ])(
    "doesn't prove that an argument is no object of the module with %s in a law, a contract and a static method",
    async (_name, setup, test) => {
      const claims = [
        `export const isOther = TLA.forall((key: Key) => !(${test}));`,
        `export const describeKey = (key: Key) => (${test} ? "root" : "other");
export const DescribeKey = TLA.contract(describeKey, ({ exit }) => exit.ok && exit.value === "other");`,
        `let last = 0;
export class Api { static read(key: Key) { last = ${test} ? 2 : 1; } }
export const law = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => last !== 2);`,
      ];
      for (const claim of claims) {
        expect(
          await getVerdict(
            `import { TLA } from "tla";
interface Key { id: number }
const root: Key = { id: 1 };
export const getRoot = () => root;
${setup}
${claim}
`,
            400,
          ),
        ).toMatch(UNPROVED);
      }
    },
  );

  it("refuses to tell a static method's argument from a key that an earlier step made", async () => {
    await expect(
      getProgramProof({
        source: `import { TLA } from "tla";
interface Key { id: number }
const table = new Map<object, number>();
let last = 0;
export const make = (): Key => {
  const key = { id: 1 };
  table.clear();
  table.set(key, 2);
  return key;
};
export class Api { static read(key: Key) { last = table.get(key) ?? 0; } }
export const law = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => last !== 2);
`,
        fileName: "spec.ts",
      }),
    ).rejects.toThrow("a comparison by identity of an object that the state holds");
  });

  it.each([
    [
      "a law about a function",
      "export const isRoot = (key: Key) => (key === root ? 1 : 0);\nexport const isSafe = TLA.forall((key: Key) => isRoot(key) < 2);",
    ],
    [
      "a contract",
      "export const isRoot = (key: Key) => (key === root ? 1 : 0);\nTLA.contract(isRoot, ({ exit }) => exit.ok && exit.value < 2);",
    ],
    [
      "a contract about a field",
      "export const read = (key: Key) => (key === root ? 0 : key.id);\nTLA.contract(read, ({ args: [key], exit }) => exit.ok && (exit.value === 0 || exit.value === key.id));",
    ],
    [
      "a law about a field",
      "export const isSafe = TLA.forall((key: Key) => key !== root || key.id === 1);",
    ],
    [
      "a law about two arguments",
      "export const isSafe = TLA.forall((left: Key, right: Key) => left === right || left !== root || right !== root);",
    ],
    [
      "a static method",
      "let isFine = true;\nexport class Api { static run(key: Key) { if (key === root && root.id === 2) isFine = false; } }\nexport const law = TLA.forall((step: 0 | 1) => step < 2);\nTLA.invariant(() => isFine);",
    ],
  ])(
    "proves %s that holds whether or not an argument is an object of the module",
    async (_name, claim) => {
      expect(
        await getVerdict(`import { TLA } from "tla";
interface Key { id: number }
const root: Key = { id: 1 };
export const getRoot = () => root;
${claim}
`),
      ).toBe("proved");
    },
  );

  it.each([
    ["exit.value === 0 || exit.value === key.id", "proved"],
    ["exit.value === key.id", "not proved"],
  ])(
    "considers both answers where a function compares its argument with an object of the module: %s",
    async (claim, verdict) => {
      expect(
        await getVerdict(
          `import { TLA } from "tla";
interface Key { id: number }
const NONE: Key = { id: 1 };
export const getNone = () => NONE;
export const run = (key: Key) => (key === NONE ? 0 : key.id);
TLA.contract(run, ({ args: [key], exit }) => exit.ok && (${claim}));
`,
          verdict === "proved" ? undefined : 400,
        ),
      ).toBe(verdict);
    },
  );

  const FROZEN = "const mark = Object.freeze({ kind: 0 });";

  it.each([
    [
      "a function's prototype",
      `${FROZEN}\nfunction Foo(this: any) {}`,
      "Foo.prototype = Object.prototype;",
      "!((mark as any) instanceof (Foo as any))",
    ],
    [
      "a class's Symbol.hasInstance",
      `${FROZEN}\nclass Foo {}`,
      "Object.defineProperty(Foo, Symbol.hasInstance, { value: () => true });",
      "!((mark as any) instanceof Foo)",
    ],
    [
      "Object's Symbol.hasInstance",
      FROZEN,
      "Object.defineProperty(Object, Symbol.hasInstance, { value: () => false });",
      "(mark as any) instanceof Object",
    ],
    [
      "the prototype of its class",
      "class Foo {}\nclass Bar { kind = 0; }\nconst mark = Object.freeze(new Bar());",
      "Object.setPrototypeOf(Bar.prototype, Foo.prototype);",
      "!((mark as any) instanceof Foo)",
    ],
    [
      "the prototype of its class's base",
      "class Foo {}\nclass Base {}\nclass Bar extends Base { kind = 0; }\nconst mark = Object.freeze(new Bar());",
      "Object.setPrototypeOf(Base.prototype, Foo.prototype);",
      "!((mark as any) instanceof Foo)",
    ],
  ])(
    "refuses instanceof of a frozen object where code replaces %s",
    async (_name, setup, write, claim) => {
      await expect(
        getProgramProof({
          source: `import { TLA } from "tla";
${setup}
export const evil = async () => { ${write} };
export const isSmall = TLA.forall((step: 0 | 1) => ${claim} && step < 2);
`,
          fileName: "spec.ts",
        }),
      ).rejects.toThrow("tla-ts can't prove that evil leaves mark alone");
    },
  );

  const TOKEN = `import { TLA } from "tla";
interface Token { readonly kind: "token" }
const token: Token = { kind: "token" };
`;

  it.each([
    ["function", "getToken();", "", 2, "proved"],
    ["function", "getToken();", "", 999, "not proved"],
    ["function that writes a variable", "keep();", "last", 2, "proved"],
    ["function that writes a variable", "keep();", "last", 999, "not proved"],
  ])(
    "runs on after a call of a %s whose contract names an object of the module (%#)",
    async (_name, call, changed, value, verdict) => {
      expect(
        await getVerdict(
          `${TOKEN}
let last: Token = token;
export const getToken = (): Token => token;
export const keep = (): void => { last = token; };
TLA.contract(getToken, ({ exit }) => exit.ok && exit.value === token && TLA.modifies(() => []));
TLA.contract(keep, ({ post, exit }) => exit.ok && post(() => last) === token && TLA.modifies(() => [last]));
export const ask = (isAsked: boolean): number => {
  if (!isAsked) return 1;
  ${call}
  return 2;
};
TLA.contract(ask, ({ args: [isAsked], exit }) => exit.ok && exit.value === (isAsked ? ${value} : 1) && TLA.modifies(() => [${changed}]));
`,
          verdict === "proved" ? undefined : 400,
        ),
      ).toBe(verdict);
    },
  );

  it.each([
    [2, "proved"],
    [999, "not proved"],
  ])(
    "runs on after a call of a method whose contract names an object of the module, to a field of %i",
    async (value, verdict) => {
      expect(
        await getVerdict(
          `import { TLA } from "tla";
interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });
export class Box {
  value = 0;
  getToken(): Token { return token; }
  fill(isAsked: boolean): void {
    if (!isAsked) return;
    this.getToken();
    this.value = 2;
  }
}
TLA.contract(Box.prototype.getToken, ({ exit }) => exit.ok && exit.value === token && TLA.modifies(() => []));
TLA.contract(Box.prototype.fill, ({ this: box, args: [isAsked], post, exit }) => exit.ok && (!isAsked || post(() => box.value) === ${value}) && TLA.modifies(() => [box.value]));
`,
          verdict === "proved" ? undefined : 400,
        ),
      ).toBe(verdict);
    },
  );

  it.each([
    ["a variable", "let last: Token = { id: 0 };", "last", "last = made;", "last"],
    [
      "a field",
      "const box: { last: Token } = { last: { id: 0 } };",
      "box.last",
      "box.last = made;",
      "box.last",
    ],
    [
      "a function",
      "const first: Token = { id: 0 };\nlet read = (): Token => first;",
      "read()",
      "read = () => made;",
      "read",
    ],
    [
      "a private field",
      `class Holder {
  #held: Token;
  constructor(held: Token) { this.#held = held; }
  read(): Token { return this.#held; }
}
let holder = new Holder({ id: 0 });`,
      "holder.read()",
      "holder = new Holder(made);",
      "holder",
    ],
  ])(
    "considers that a call returns the new object that %s holds by then",
    async (_name, setup, read, write, changed) => {
      const getSource = (claim: string) => `import { TLA } from "tla";
interface Token { readonly id: number }
${setup}
export const getLast = (): Token => ${read};
export const ask = (): number => {
  const made: Token = { id: 1 };
  ${write}
  return getLast() === made ? 1 : 2;
};
TLA.contract(getLast, ({ exit }) => exit.ok && TLA.modifies(() => []));
TLA.contract(ask, ({ exit }) => exit.ok && ${claim} && TLA.modifies(() => [${changed}]));
`;
      expect(await getVerdict(getSource("exit.value <= 2"))).toBe("proved");
      expect(await getVerdict(getSource("exit.value === 2"), 400)).toBe("not proved");
    },
  );

  it.each([
    [
      "a method returns it",
      `export class Api {
  size = 0;
  getToken(): Token { this.size = 2; return token; }
  ask(isAsked: boolean): number { if (!isAsked) return 1; this.getToken(); return 2; }
}
TLA.contract(Api.prototype.getToken, ({ this: api, exit }) => exit.ok && exit.value === token && TLA.modifies(() => [api.size]));
TLA.contract(Api.prototype.ask, ({ this: api, exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [api.size]));`,
    ],
    [
      "a variable holds it",
      `let last: Token = token;
export const keep = (): void => { last = token; };
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; keep(); return 2; };
TLA.contract(keep, ({ post, exit }) => exit.ok && post(() => last) === token && TLA.modifies(() => [last]));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [last]));`,
    ],
    ...[
      ["a field of the result holds it", "{ held: Token }", "({ held: token })", "held"],
      ["an array in the result holds it", "{ list: Token[] }", "({ list: [token] })", "list[0]"],
    ].map((row) => [
      row[0],
      `export const wrap = (): ${row[1]} => ${row[2]};
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; wrap(); return 2; };
TLA.contract(wrap, ({ exit }) => exit.ok && exit.value.${row[3]} === token && TLA.modifies(() => []));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => []));`,
    ]),
  ])("doesn't skip the path after a call whose contract says that %s", async (_name, body) => {
    expect(
      await getVerdict(
        `import { TLA } from "tla";
interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });
${body}
export const show = async () => token;
`,
        400,
      ),
    ).toBe("not proved");
  });

  const HIDDEN = "class Box { id = 1; #secret = 2; read() { return this.#secret; } }";
  const BASE = "class Base { id = 1; private secret = 2; read() { return this.secret; } }";
  const LITERAL = "{ id: 1, secret: 2, read: () => 2 }";

  it.each([
    ["an object literal as a class instance", "class Box { id = 1; }", "{ id: 1 }", "Box"],
    ["a class instance as an interface", "class Box { id = 1; }", "new Box()", "Key"],
    [
      "an instance of another class",
      "class Box { id = 1; }\nclass Other { id = 1; }",
      "new Other()",
      "Box",
    ],
    ["an instance with a #field", HIDDEN, "new Box()", "Box"],
    [
      "an instance of a subclass with a #field",
      `${HIDDEN}\nclass Sub extends Box { more = 1; }`,
      "new Sub()",
      "Box",
    ],
    [
      "an instance of a sibling class with the same private field",
      `${BASE}\nclass Box extends Base {}\nclass Sibling extends Base { more = 1; }`,
      "new Sibling()",
      "Box",
    ],
    ["an array as an object with a length", "", "[1]", "{ length: number }"],
  ])("considers that a caller can pass %s", async (_name, setup, value, type) => {
    const getSource = (claim: string) => `import { TLA } from "tla";
interface Key { id: number }
${setup}
const NONE = Object.freeze(${value});
export const getNone = () => NONE;
export const run = (key: ${type}) => ((key as unknown) === NONE ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && ${claim});
`;
    expect(await getVerdict(getSource("(exit.value === 0 || exit.value === 1)"))).toBe("proved");
    expect(await getVerdict(getSource("exit.value === 1"), 400)).toBe("not proved");
  });

  it.each([
    ["a #field", HIDDEN, LITERAL],
    ["a private field", `${BASE}\nclass Box extends Base {}`, LITERAL],
    [
      "a protected field",
      "class Box { id = 1; protected secret = 2; read() { return this.secret; } }",
      LITERAL,
    ],
    [
      "a private constructor parameter",
      "class Box { id = 1; constructor(private secret: number) {} read() { return this.secret; } }\nexport const make = () => new Box(2);",
      LITERAL,
    ],
    [
      "a #field that another class declares too",
      `${HIDDEN}\nclass Other { id = 1; #secret = 2; read() { return this.#secret; } }`,
      "new Other()",
    ],
  ])("proves that a class with %s rules out another object", async (_name, setup, value) => {
    expect(
      await getVerdict(`import { TLA } from "tla";
${setup}
const NONE = Object.freeze(${value});
export const getNone = () => NONE;
export const run = (key: Box) => ((key as unknown) === NONE ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);
`),
    ).toBe("proved");
  });

  it("proves a contract under another name for a function that compares its argument", async () => {
    expect(
      await getVerdict(`import { TLA } from "tla";
interface Key { id: number }
const root: Key = { id: 1 };
export const getRoot = () => root;
export const describeKey = (key: Key) => (key === root ? 1 : 2);
export const DescribeKey = TLA.contract(describeKey, ({ args: [key], exit }) => exit.ok && (exit.value === 2 || key.id === 1));
`),
    ).toBe("proved");
  });

  it("refuses a state whose object a caller can write", async () => {
    await expect(
      getVerdict(`import { TLA } from "tla";
interface Key { id: number }
let held: Key = { id: 1 };
export const make = (): Key => { const made = { id: 1 }; held = made; return made; };
export class Api { static poke(key: Key) { key.id = 2; } }
export const law = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => held.id === 1);
`),
    ).rejects.toThrow("tla-ts can't prove a state");
  });

  it.each(["", "export const show = async () => token;\n"])(
    "doesn't skip the path after a call that returns a frozen object of the module (%#)",
    async (last) => {
      expect(
        await getVerdict(
          `import { TLA } from "tla";
interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });
export const getToken = (): Token => token;
export const count = (isAsked: boolean): number => {
  if (!isAsked) return 1;
  getToken();
  return 2;
};
TLA.contract(getToken, ({ exit }) => exit.ok && exit.value === token && TLA.modifies(() => []));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => []));
${last}`,
          400,
        ),
      ).toMatch(UNPROVED);
    },
  );

  it.each([
    ["as unknown as", "this.held = Yield as unknown as Exit;"],
    ["any", "const next: any = Yield; this.held = next;"],
    ["@ts-expect-error", "// @ts-expect-error\n    this.held = Yield;"],
  ])(
    "doesn't tell a field from a module's object by its type where %s may store that object",
    async (_name, write) => {
      expect(
        await getVerdict(
          `import { TLA } from "tla";
interface Exit { readonly kind: "exit"; readonly value: number }
interface Yielded { readonly kind: "yield" }
const Yield: Yielded = Object.freeze({ kind: "yield" });
export class Fiber {
  held: Exit = { kind: "exit", value: 0 };
  spoil(): void {
    ${write}
  }
  isApart(): boolean {
    return (this.held as Exit | Yielded) !== Yield;
  }
}
TLA.contract(Fiber.prototype.isApart, ({ exit }) => exit.ok && exit.value === true && TLA.modifies(() => []));
`,
          400,
        ),
      ).toBe("not proved");
    },
  );

  it("proves a law that tells its argument from an object that it makes", async () => {
    const proof = await getProgramProof({
      source: `import { TLA } from "tla";
interface Key { id: number }
export const isOther = TLA.forall((key: Key) => {
  const made: Key = { id: key.id };
  return made !== key && ![made].includes(key);
});
`,
      fileName: "spec.ts",
    });
    const result = await prove({ source: proof.source, cache: false });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["proved"]);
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
  it.each(FEATURES)("runs code that %s as Node does", (_name, body) => {
    expect(new Function(`"use strict";\n${body}`)()).toBe(true);
    const source = `${COUNTER}export const holds = (): boolean => {\n${body}\n};\n`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
  });

  it("reads the platform that Node runs on", () => {
    const source = `${COUNTER}const platform = process.platform;
export const holds = (): boolean => platform === "${process.platform}";
export const isOther = (): boolean => platform === "none";
`;
    expect(compileProgram(source)).toMatch(/\nholds ==\n  TRUE\n[^]*\nisOther ==\n  FALSE\n/);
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
      "text that depends on a free parameter",
      `${COUNTER}export const isShort = (value: number) => String(value).length < 9 || count > 0;\n`,
      "text that depends on the state",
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
      modules: new Map(),
      isCompiled: false,
    });
  });
});
