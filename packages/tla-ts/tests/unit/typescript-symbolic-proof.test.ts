import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { getProgramProof } from "../../src/typescript/program-proof";
import { compileProofSpec } from "../../src/typescript/proof";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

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
  [
    "32-bit operators",
    "left > -9 && left < 9 && (~~left === right || (left | 0) >> 1 === right || (left & 3) === right || ~left === right)",
  ],
  [
    "quotients of quotients",
    "left > -9 && left < 9 && (left / 2 / 2 >= right || Math.floor(left / 3 / 2) === right || 1 < left / -2)",
  ],
  [
    "orders that others tell",
    "left < right ? right > left && right - left > 3 : left === right || left - right > 0",
  ],
  ["a sign before a number", "`-${-left}` === `${right}` || `-${left}` === `${right}`"],
  [
    "slices of a number's text",
    "left > 0 && left < 500 && (`${left + 9}`.slice(1) === `${right}` || `${left + 9}`.slice(0, 1) === `${right}`)",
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
    "a parameter that a loop tests on too many paths",
    `let first: 0 | 1 | 2 | 3 = 0;
let isRight = true;
export const step = (next: 0 | 1 | 2 | 3) => {
  let text = "";
  for (let index = 0; index < 12; index++) text += (next + index) % 3 === 0 ? "a" : "b";
  isRight = text.length === 12;
  first = next;
};
export const isLong = () => isRight && first >= 0;
`,
    4,
  ],
  [
    "a parameter whose formula doubles in a loop",
    `let count: 0 | 1 | 2 = 0;
let isRight = true;
export const step = (next: 0 | 1 | 2) => {
  let time: number = next;
  for (let index = 0; index < 30; index++) time += time;
  isRight = time === next * 2 ** 30;
  count = next;
};
export const isDoubled = () => isRight;
`,
    3,
  ],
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
  ])("keeps a WeakMap's entry whose key %s holds", async (_name, hold, read) => {
    const module = compileProgram(`const notes = new WeakMap<object, any>();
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
`);
    const result = await check({
      source: `${module.slice(0, module.indexOf("THEOREM Invariance")).replace(", TLAPS", "")}====\n`,
      config: "INIT Init\nNEXT Next\nINVARIANT isSmall\nCHECK_DEADLOCK FALSE\n",
    });
    expect(result.failure).toBeUndefined();
    expect(result.violation?.name).toBe("isSmall");
  });

  it("proves a linked list whose last node two fields hold", async () => {
    const result = await checkModule(
      compileProgram(`class Node { next: Node | undefined; value: number; constructor(value: number) { this.value = value; } }
class List {
  #first: Node | undefined;
  #last: Node | undefined;
  size = 0;
  add(value: number) {
    const node = new Node(value);
    if (this.#last === undefined) this.#first = node;
    else this.#last.next = node;
    this.#last = node;
    this.size += 1;
  }
  take() {
    this.#first = this.#first?.next;
    if (this.#first === undefined) this.#last = undefined;
    this.size = Math.max(0, this.size - 1);
  }
  count() {
    let count = 0;
    for (let node = this.#first; node !== undefined; node = node.next) count += 1;
    return count;
  }
}
const list = new List();
export const add = (value: 1 | 2) => {
  if (list.size < 2) list.add(value);
};
export const take = () => list.take();
export const isCounted = () => list.count() === list.size;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(7);
  });

  it("lists the values that a path branches on where it can't go on", async () => {
    const result = await checkModule(
      compileProgram(`let limit = 1;
let count = 0;
export const setLimit = (next: 1 | 2) => {
  limit = next;
};
export const step = () => {
  if (limit < 1) Object.isExtensible(new Proxy({}, {}));
  count = limit;
};
export const isCounted = () => count <= 2;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(6);
  });

  it("proves what an async action writes after it awaits", async () => {
    const result = await checkModule(
      compileProgram(`let total = 0;
const read = async () => total;
export const add = async () => {
  const value = await read();
  if (value < 5) total = value + 1;
  else total = 0;
};
export const isSmall = () => total >= 0 && total <= 5;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(6);
  });

  it("runs what follows a top-level await after the jobs that wait", () => {
    const program = `const log: string[] = [];
void Promise.resolve().then(() => log.push("job"));
log.push("start");
const first = await Promise.resolve(2);
log.push("after");
try {
  await Promise.reject(new Error("no"));
} catch (error) {
  log.push(error instanceof Error ? error.message : "");
}
for (const value of [1, 2]) log.push(String(await value));
await new Promise((resolve) => setTimeout(resolve, 5));
log.push("timer");
let count = 0;
export const step = () => {
  count = (count + first) % 6;
};
`;
    const definitions = getDefinitions(
      compileProgram(`${program}export const isEven = () => count % 2 === 0;
export const isOrdered = () => log.join() === "start,job,after,no,1,2,timer";
export const isEarly = () => log.join() === "start,after,job,no,1,2,timer";
`),
    );
    expect(definitions).toContain("isOrdered ==\n  TRUE");
    expect(definitions).toContain("isEarly ==\n  FALSE");
  });

  it("proves a step that sets Error.stackTraceLimit and sets it back", async () => {
    const result = await checkModule(
      compileProgram(`let count = 0;
export const setCount = (next: 0 | 1 | 2) => {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  count = Error.stackTraceLimit + next;
  Error.stackTraceLimit = limit;
};
export const isLimitKept = () => count <= 2 && Error.stackTraceLimit === 10;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(3);
  });

  it.each([
    ["leaves a new Error.stackTraceLimit", "Error.stackTraceLimit = next;"],
    [
      "replaces a method for a while",
      "const { push } = Array.prototype; Array.prototype.push = () => 5; Array.prototype.push = push;",
    ],
  ])("stops at a step that %s", (_name, write) => {
    expect(() =>
      compileProgram(`let count = 0;
export const setCount = (next: 0 | 1) => {
  ${write}
  count = next;
};
export const isCountSmall = () => count <= 1 && Error.stackTraceLimit < 99;
`),
    ).toThrow("a write into one of JavaScript's own objects");
  });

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
      "base64 text",
      `export const holds = (): boolean => atob("YWI=") === "ab" && btoa("ab") === "YWI=";`,
    ],
    [
      "a URL that URL.parse reads or refuses",
      `export const holds = (): boolean =>
  URL.parse("/b", "https://example.com")?.href === "https://example.com/b" &&
  URL.parse("https://example.com") instanceof URL &&
  URL.parse("/b") === null &&
  (() => {
    let reads = 0;
    const text = { toString: () => "https://example.com/" + ++reads };
    const url = Reflect.apply(URL.parse, URL, [text]);
    try {
      Reflect.apply(URL.parse, URL, []);
    } catch (error) {
      return url?.pathname === "/1" && reads === 1 && error instanceof TypeError;
    }
    return false;
  })();`,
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

  it("carries text that depends on the state, which no law reads", () => {
    const module = compileProgram(`interface Issue {
  message: string;
  received: string;
}
let total = 0;
const check = (value: number): Issue[] => {
  if (value >= 0) return [];
  const received = String(value);
  return [{ message: \`Invalid: \${value}\` + "!", received }];
};
const assert = (value: number) => {
  if (value < 0) throw new RangeError(\`bad \${value}\`);
};
export const add = (size: number) => {
  if (check(total + size).length === 0) total += size;
};
export const isKept = () => total >= 0;
export const isRefused = (size: number) => {
  try {
    assert(size);
    return size >= 0;
  } catch (error) {
    return error instanceof RangeError && typeof error.message === "string" && size < 0;
  }
};
`);
    expect(module).toContain("TypeOK == total \\in Int\n");
    expect(module).toContain("\nisKept ==\n  total >= 0\n");
  });

  it("lists the values of a number that a step's error names", () => {
    const source = compileProgram(`let limit = 1;
let isRun = false;
const check = (value: number) => {
  if (value < 1) throw new RangeError(\`Expected 1 or more, got \${value}\`);
};
export const setLimit = (next: 1 | 2 | 3) => {
  limit = next;
  isRun = false;
};
export const run = () => {
  check(limit);
  isRun = true;
};
export const isLimited = () => !isRun || limit > 0;
`);
    expect(source).toContain("limit \\in {1, 2, 3}");
    expect(source).toMatch(/\nrun ==\n {2}\/\\ limit' = limit\n/);
  });

  it("compares texts of integers of any size by their integers", async () => {
    const module = compileProgram(`let held = 0;
let sold = 0;
const read = () => \`\${held}.\${sold}\`;
export const add = (size: 1 | 2) => {
  if (held < 9) held += size;
  sold = held % 3;
};
export const isSame = () => read() === held + "." + String(sold);
export const isSwapped = () => (read() === \`\${sold}.\${held}\`) === (held === sold);
export const isLiteral = () => (read() === "7.1") === (held === 7 && sold === 1);
export const isApart = () => !["07.1", "7.", "7", "a", "-0.1", "7.1.1", ""].includes(read());
export const isJoined = () => [held, sold].join("-") === held.toString() + "-" + sold.toFixed(0);
export const isFixed = () => held.toFixed(2) === held + ".00";
export const isJson = () =>
  JSON.stringify({ held, list: [sold, null], text: \`"\${held}"\` }) ===
  \`{"held":\${held},"list":[\${sold},null],"text":"\\\\"\${held}\\\\""}\`;
export const isTrue = () => Boolean(read()) && "n".concat(read()) === "n" + read();
export const isEither = () => read() === "7.1" || held !== 7;
`);
    expect(module.match(/\n(is\w+) ==\n {2}TRUE\n/g)).toHaveLength(8);
    expect(module).toContain("\nisEither ==\n  held # 7 \\/ sold = 1\n");
    const result = await checkModule(module);
    expect(result.failure).toBeUndefined();
    expect(result.distinctStates).toBe(11);
  });

  it.each([
    ["digits beside an integer", "`1${count}` === `${count}1`"],
    ["two integers with nothing between", "`${count}${other}` === `${other}${count}`"],
    ["an exponent", '`${count}` === "1e+21"'],
  ])("refuses a comparison of texts with %s", (_name, test) => {
    expect(() =>
      compileProgram(`let count = 0;
let other = 0;
export const add = (left: number, right: number) => {
  count += left;
  other += right;
};
export const holds = () => ${test} || count === count;
`),
    ).toThrow("tla-ts can't prove a value that depends on the state");
  });

  it("doesn't take a number after a $ in what replace writes for its digits", () => {
    expect(() =>
      compileProgram(
        `${COUNTER}export const holds = () => "a1".replace(/(\\d)/, \`$\${count}\`) === \`a$\${count}\`;\n`,
      ),
    ).toThrow("takes more than 200 values");
  });

  it("knows that no number has the text of an integer that a double can't hold", () => {
    const source = `${COUNTER}export const holds = () => \`\${count}\` !== "9007199254740993";\n`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
  });

  it.each([
    "/^(\\d+)\\.(\\d+)$/.exec(version)?.[2] === String(patch)",
    "/^(?:0|[1-9]\\d{0,256})\\.(?<patch>\\d+?)$/.exec(version)?.groups?.patch === `${patch}`",
    "!/^(\\d+)\\.(\\d+)\\./.test(version) && !/[a-z]|-|^0\\d/.test(version)",
    "Number(version.split('.')[0]) === major && +version.split(/\\./)[1] === patch",
    "parseInt(version) === major && parseInt(`0${major}px`, 10) === major",
    "Number.isNaN(Number(`v${major}`)) && parseFloat(`${major}px`) === major",
    "Number(`-${major}.00 `) === -major && Number.parseInt(`+${major}`) === major",
    "version.replace(/(\\d+)\\.(\\d+)/, '$2-$1') === `${patch}-${major}`",
    "version.replaceAll(/\\d+/g, (digits) => `<${digits}>`) === `<${major}>.<${patch}>`",
    "'{{count}} days'.replace('{{count}}', major.toString()) === `${major} days`",
    "'a-b-c'.replaceAll('-', `${major}.`) === `a${major}.b${major}.c`",
    "'a1b22'.replace(/\\d+/g, String(patch)) === `a${patch}b${patch}`",
    "version.replace('.', `-${major}-`) === `${major}-${major}-${patch}`",
    "version.match(/\\d+/g)?.join() === `${major},${patch}` && version.match(/x/) === null",
    "[...`v${major}`.matchAll(/v(\\d+)/g)][0][1] === `${major}`",
    "version.indexOf('v') === -1 && `v${major}`.search(/\\d/) === 1",
    "version.indexOf('.', 1) === `${major}`.length && version.indexOf('.', `${major}`.length + 1) === -1",
    "`a.${version}`.indexOf('.', 2) === `a.${major}`.length && 'a.b'.concat(version).indexOf('.', -5) === 1",
    "`a.${version}`.lastIndexOf('.') === `a.${major}`.length && `a.${version}`.lastIndexOf('.', 2) === 1",
    "version.lastIndexOf('/') === -1 && `/${version}`.lastIndexOf('/', -1) === 0",
    "`cafe\\u0301${version}`.normalize() === `caf\\u00e9${version}`",
    "`${version}\\u00e9`.normalize('NFD') === `${version}e\\u0301` && version.normalize('NFKC') === version",
    "version.length > 2 && version.length < 60 && `v${major}`.startsWith('v')",
    "(`${major}`.length === 2) === (major > 9 && major < 100)",
    "`${major}`.padStart(2, '0') === (major < 10 ? `0${major}` : `${major}`)",
    "` ${major}PX `.trim().toLowerCase() === `${major}px`",
    "`px${major}`.slice(2) === `${major}` && `${major}px`.slice(0, -2) === `${major}`",
    "`v${major}`.charAt(0) === 'v' && `v${major}`.substring(1, 1) === ''",
    "`${major}`.substr(-1) === String(major % 10) && `v${major}`.substr(1) === `${major}`",
    "version.substr(0, 0) === '' && version.substr(-1, -1) === '' && `a${major}`.substr(-1, 5) === `${major}`.substr(-1)",
    "(`${major}`.substr(-2, 1) === '1') === (major === 1 || Math.floor(major / 10) % 10 === 1)",
    "`${major}.${patch}`.endsWith('.') === false && version.includes('.')",
    "version[0] >= '0' && version[0] <= '9' && version[0] !== '.' && `v${major}`[0] === 'v'",
    "`${major}`.charCodeAt(0) >= 48 && `${major}`.charCodeAt(0) < 58 && `${major}`[0] > '-'",
    "[...version].filter((letter) => letter === '.').length === 1 && `v${major}`[30] === undefined",
    "/^\\d+$/.test(major) && (version as unknown as RegExp).source === undefined",
    "major > 999 || (() => { const digits = /\\d+/g; const found: string[] = []; for (let match = digits.exec(version); match !== null; match = digits.exec(version)) found.push(match[0]); return found.join('.') === version && digits.lastIndex === 0; })()",
    "/^\\d{1,16}$/.test(`${major}`) === major < 1e16",
    "/^\\d/.exec(`${major}`)?.[0] === `${major}`[0]",
    "major > 31 || /^(3[0-1]|[0-2]?\\d)/.exec(`${major}/${patch}`)?.[0] === `${major}`",
    "major < 32 || major > 99 || (/^(3[0-1]|[0-2]?\\d)/.exec(`${major}`)?.[0] === `${major}`) === major < 32",
    "major > 999 || /^[13-57-9]/.test(version) === ['1', '3', '4', '5', '7', '8', '9'].includes(`${major}`[0])",
    "/^[02468]\\./.test(version) === (major < 10 && major % 2 === 0)",
    "major > 999 || major < 100 || (`${major}`.slice(1) === `${patch}`) === (major % 100 === patch && patch >= 10)",
    "major > 999 || (/^\\d/.exec(`${major}`)?.[0] === '8') === (major === 8 || (major >= 80 && major < 90) || (major >= 800 && major < 900))",
    "Math.sign(major) === (major > 0 ? 1 : 0) && Math.sign(-1 - patch) === -1",
    "(() => { let end = 0; while (/\\d/.test(version[end])) end++; return version.slice(0, end); })() === `${major}`",
    "new Uint8Array(200).fill(7)[`${major}`.charCodeAt(0)] === 7",
    "JSON.parse(JSON.stringify({ major, texts: [version, null] })).texts[0] === version",
    "JSON.parse(`[${major}]`, (_key, value) => value)[0] === major && JSON.parse(`-${major + 1}`) < 0",
  ])("reads the text of integers of any size: %s", async (test) => {
    const module = compileProgram(`let major = 0;
let patch = 0;
export const add = (size: 1 | 89) => {
  if (major > 11) return;
  major += size;
  patch += 2 * size;
};
export const holds = (): boolean => {
  if (major < 0 || patch < 0) return true;
  const version = \`\${major}.\${patch}\`;
  return ${test};
};
`);
    expect(module).toContain("\nTypeOK == /\\ major \\in Int\n");
    const result = await checkModule(module);
    expect(result.failure).toBeUndefined();
    expect(result.distinctStates).toBe(25);
  });

  it.each([
    ["a digit", "/1/.test(text)"],
    ["an integer between digits", "Number(`1${text}`) === 11"],
    ["an integer and a fraction", "Number(`${text}.5`) === 1.5"],
    ["a lookbehind", "/(?<=a)\\d/.test(text)"],
    ["a backreference", "/(\\d)\\1/.test(text)"],
    ["JSON with an exponent", "JSON.parse(`${text}e1`) === 10"],
    ["JSON with an escape", "JSON.parse(`\"\\\\u00${text}\"`) === 'a'"],
  ])("refuses to read %s from the text of an integer of any size", (_name, test) => {
    expect(() =>
      compileProgram(`let count = 0;
export const add = (size: number) => {
  count += size;
};
export const holds = (): boolean => {
  const text = \`\${count}\`;
  return ${test};
};
`),
    ).toThrow("tla-ts can't prove a value that depends on the state");
  });

  it("proves the reader of a version for integers of any size", async () => {
    const result = await checkModule(
      compileProgram(`let version = { major: 0, minor: 0 };
const parse = (text: string) => {
  const match = /^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$/.exec(text);
  if (match === null) throw new TypeError(\`Invalid version: \${text}\`);
  return { major: Number(match[1]), minor: Number(match[2]) };
};
const write = () => \`v\${version.major}.\${version.minor}\`;
export const release = (isMajor: boolean) => {
  if (version.major + version.minor > 2) return;
  const next = parse(write());
  version = isMajor
    ? { major: next.major + 1, minor: 0 }
    : { major: next.major, minor: next.minor + 1 };
};
export const isWhole = () => version.major >= 0 && version.minor >= 0;
export const isRead = () => !isWhole() || parse(write()).minor === version.minor;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.distinctStates).toBe(10);
  });

  it("lists the values of a number whose text a law reads", async () => {
    const result = await checkModule(
      compileProgram(`let count = 0;
let label = "n0";
export const add = () => {
  if (count === 3) return;
  count++;
  label = \`n\${count}\`;
};
export const isLabelled = () => label === "n" + count;
export const isNumber = () => Number(\`\${count}\`) - 0 === count && ("7" + count).length === 2;
`),
    );
    expect(result.failure).toBeUndefined();
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(4);
  });

  it("knows that the state is no object which it never holds", () => {
    const source = compileProgram(`const unused = { count: 0 };
const table = new Map([[unused, 1]]);
let state = { count: 0 };
export const add = (size: number) => {
  if (size > 0) state = { count: state.count + size };
};
export const isApart = () =>
  state !== unused && !table.has(state) && !Object.is(state, Object.prototype) && state.count >= 0;
`);
    expect(source).toContain("TypeOK == state \\in [count: Int]\n");
    expect(source).toContain("isApart ==\n  state.count >= 0\n");
  });

  it("refuses a comparison with an object that another part of the state brings in", () => {
    const source = `const first = { count: 0 };
let state = { count: 1 };
let other = { count: 2 };
export const add = () => {
  state = { count: state.count + 1 };
};
export const reset = () => {
  other = first;
};
export const move = () => {
  state = other;
  other = { count: 3 };
};
export const isApart = () => state !== first;
`;
    expect(() => compileProgram(source)).toThrow(
      "tla-ts can't prove a place of the state that takes more than 200 values",
    );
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

  it("refuses a top-level await in a module that the program imports", () => {
    const files = {
      "/node_modules/late/package.json":
        '{"name":"late","type":"module","exports":"./index.js","types":"index.d.ts"}',
      "/node_modules/late/index.js": "export const limit = await Promise.resolve(3);\n",
      "/node_modules/late/index.d.ts": "export declare const limit: number;\n",
    };
    expect(() =>
      compileSymbolicProofSpec({
        source: `import { limit } from "late";\n${COUNTER}export const isCounted = () => count >= 0 && limit === 3;\n`,
        fileName: "/spec.ts",
        files: new Map(Object.entries(files)),
      }),
    ).toThrow("tla-ts can't prove an await at the top level of an imported module");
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
export const isStarted = () => !isSame(count, 0) && isSame(0, 0);
`);
    expect(source).toContain("isPositive ==\n  TRUE\n");
    expect(source).toContain("isStarted(isNegativeZero) ==\n  count # 0 \\/ isNegativeZero\n");
  });

  it.each([
    ["a bound", "count < 1 ? count < 5 : 0 < count", "TRUE"],
    ["the opposite bound", "count >= 3 && 2 >= count", "FALSE"],
    ["a bound with an offset", "count + 2 > 5 ? count - 1 >= 3 : count <= 3", "TRUE"],
    ["an equality", "count === 4 ? count > 3 && count < 5 : count !== 4", "TRUE"],
    ["a value next to a bound", "count >= 2 && count !== 2 ? count > 2 : true", "TRUE"],
    ["two bounds that leave one value", "count > 1 && count < 3 ? count === 2 : true", "TRUE"],
    ["no more than it tells", "count > 1 ? count > 2 : true", "count <= 1 \\/ count > 2"],
  ])("knows from a test of a number %s", (_title, law, expected) => {
    const source = compileProgram(`${COUNTER}export const holds = (): boolean => ${law};\n`);
    expect(source).toContain(`\nholds ==\n  ${expected}\n`);
  });

  it.each([
    ["a quotient with an integer", "count / 1000 === 2", "count = 2000"],
    ["a product over its own factor with an integer", "(count * 1000) / 1000 === 2", "count = 2"],
    ["an integer with a negative quotient", "3 !== count / -2", "count # -6"],
    ["the difference of a number and itself", "(count + 5) - (count + 2) === 3", "TRUE"],
    ["what a rounding leaves", "(count * 10 - Math.trunc(count) * 10) / 10 === 0", "TRUE"],
  ])("compares %s", (_title, law, expected) => {
    const source = compileProgram(`${COUNTER}export const holds = (): boolean => ${law};\n`);
    expect(source).toContain(`\nholds ==\n  ${expected}\n`);
  });

  it.each([
    ["a sum with 0", "0 + (count + 0) > 4", "count > 4"],
    ["a product with 1", "count * 1 > 4 * 1", "count > 4"],
    ["a product with 0", "count * 0 === 0", "TRUE"],
    ["what both sides subtract", "3 - count > 0 - count", "TRUE"],
    ["the remainder of a division by 1", "count + (count % 1) * 60 > 4", "count > 4"],
  ])("drops %s from a formula", (_title, law, expected) => {
    const source = compileProgram(`${COUNTER}export const holds = (): boolean => ${law};\n`);
    expect(source).toContain(`\nholds ==\n  ${expected}\n`);
  });

  it.each([
    ["a sum with 0", "count + 0"],
    ["a remainder", "count + (count % 1)"],
    ["a rounded sum", "Math.trunc((count + 0) / 1)"],
  ])("keeps the sign of 0 that %s may change", (_title, value) => {
    const source = compileProgram(
      `${COUNTER}export const holds = (): boolean => Object.is(${value}, count);\n`,
    );
    expect(source).not.toContain("\nholds ==\n  TRUE\n");
  });

  it("skips a loop that no value of a parameter's type runs", () => {
    const source = compileProgram(`let count = 0;
export const step = (size: 1 | 2 | 3) => {
  let extra = 0;
  while (size > 3) extra += 1;
  if (size >= 1 && size !== 4) count += extra + 1;
};
export const holds = () => count >= 0;
`);
    expect(source).toContain("\nstep(size) ==\n  /\\ count' = count + 1\n");
  });

  it("refuses a loop that never ends", () => {
    expect(() =>
      compileProgram(`let count = 0;
export const step = () => {
  while (count < 0) {}
  count += 1;
};
export const holds = () => count >= 0;
`),
    ).toThrow(
      "tla-ts can't prove a function that repeats a choice more than 100000 times: give each loop an end",
    );
  });

  it("skips a loop that only an impossible number runs", () => {
    const source = compileProgram(`let limit = 1;
export const setLimit = (next: number) => {
  if (next >= 1) limit = next;
};
export const isLeft = () => {
  if (limit < 1) return true;
  let turns = 0;
  while (0 >= limit && turns < 9) turns++;
  return turns === 0;
};
`);
    expect(source).toContain("isLeft ==\n  TRUE\n");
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

  it.each([
    [
      "zeros that division takes off a number and text puts back",
      `if (value <= 0 || value >= 1e7) return true;
  let word = value;
  let zeros = "";
  for (; word % 10 === 0; word /= 10) zeros += "0";
  return word + zeros === String(value);`,
    ],
    [
      "a count of digits by division",
      `if (value < 0 || value >= 1e7) return true;
  let digits = 1;
  for (let word = value; word >= 10; word /= 10) digits++;
  return digits === String(value).length;`,
    ],
    [
      "a carry into the next word",
      `if (value <= 0 || value >= 5e6) return true;
  const sum = value * 3;
  const words = [(sum / 1e7) | 0, sum % 1e7 | 0];
  while (words.at(-1) === 0) words.pop();
  return words.length > 0 && words[0] < 2;`,
    ],
    [
      "a borrow after the larger number is found",
      `const other = 5000;
  if (value < 0 || value >= 1e7 || value === other) return true;
  const [more, less] = value < other ? [other, value] : [value, other];
  return !(more < less) && more - less > 0;`,
    ],
    [
      "the text of a number without its sign",
      "return value >= 0 || `-${-value}` === String(value);",
    ],
    [
      "two inversions of an integer of 32 bits",
      "return value !== (value | 0) || ~~value === value;",
    ],
    [
      "a range without a multiple of 100",
      "return value < 901 || value > 999 || value % 10 !== 0 || (value / 10) % 10 !== 0;",
    ],
    [
      "the only multiple of 100 in a range",
      `if (value < 100 || value > 198) return true;
  return value % 10 !== 0 || (value / 10) % 10 !== 0 || value === 100;`,
    ],
    ["a difference with its sign changed", "return 0 - (value - count) === count - value;"],
    [
      "the zeros at the end of a product",
      `if (value <= 0 || value >= 334) return true;
  let zeros = 0;
  for (let rest = value * 3; rest % 10 === 0; rest /= 10) zeros++;
  return zeros < 3;`,
    ],
    [
      "digits that can't all be 0",
      "return value <= 33 || value >= 100 || (value * 3) % 100 !== 0;",
    ],
    [
      "a remainder of a number below the divisor",
      `if (value < 0) return true;
  const rest = value % 1e7;
  return value < 1e7 ? rest === value : rest !== value;`,
    ],
    [
      "the divisor of a quotient's dividend",
      `if (value <= 4e6 || value >= 5e6 || value % 4 !== 0) return true;
  let zeros = 0;
  for (let rest = (value / 4) * 10; rest % 10 === 0; rest /= 10) zeros++;
  return zeros < 7;`,
    ],
    [
      "the digits of a product with an even number",
      `if (value <= 0 || value * 12 >= 1e7) return true;
  const last = ((value * 12) % 1e7) % 10;
  return last !== 0 || Math.floor((value * 12) / 10) * 10 === value * 12;`,
    ],
    [
      "a quotient that Math.round rounds",
      `if (value < 0 || value > 1e9) return true;
  return Math.round(value / 7) === Math.floor((2 * value + 7) / 14);`,
    ],
    [
      "a text with two decimals",
      `if (value < 1000 || value > 9999) return true;
  const cents = String(value % 100).padStart(2, "0");
  const text = String(value);
  return \`\${Math.floor(value / 100)}.\${cents}\` === \`\${text.slice(0, 2)}.\${text.slice(2)}\`;`,
    ],
    [
      "a zero after the digits of a quotient",
      `if (value < 100 || value > 999 || value % 10 !== 0) return true;
  return \`\${String(value / 10).slice(1)}0\` === String(value).slice(1);`,
    ],
    [
      "a number that two divisors divide",
      `if (value <= 0 || value >= 490 || value % 10 !== 0) return true;
  let sevens = 0;
  for (let rest = value; rest % 7 === 0; rest /= 7) sevens++;
  return sevens < 3;`,
    ],
  ])("settles %s for an integer of any size", (_name, body) => {
    const source = compileProgram(
      `${COUNTER}export const holds = (value: number): boolean => {\n  ${body}\n};\n`,
    );
    expect(source).toContain("holds(value) ==\n  TRUE\n");
  });

  it.each([
    ["two slices joined again", "text.slice(0, 3) + text.slice(3) === text"],
    ["a slice from the end", "text.slice(0, -4) + text.slice(-4) === text"],
    ["characters joined again", '[...text].join("") === text'],
    ["the number of joined slices", "Number(text.slice(0, 5) + text.slice(5)) === value"],
    ["the number of a slice", "+text.slice(0, -2) === Math.floor(value / 100)"],
    ["a number with zeros before it", "+text.slice(-7) === value % 1e7"],
    [
      "the last character at an index that the text's length gives",
      "text.charCodeAt(text.length - 1) - 48 === value % 10",
    ],
  ])("settles %s for an integer of any size", (_name, law) => {
    const source = compileProgram(
      `${COUNTER}export const holds = (value: number): boolean => {
  if (value < 1e7 || value > Number.MAX_SAFE_INTEGER) return true;
  const text = String(value);
  return ${law};
};
`,
    );
    expect(source).toContain("holds(value) ==\n  TRUE\n");
  });

  it("wraps an integer that is too large for 32 bits", () => {
    const source = compileProgram(
      `${COUNTER}export const holds = (value: number) => value < 2 ** 31 || (value | 0) < 7;\n`,
    );
    expect(source).toContain("value - FloorDiv(value + 2147483648, 4294967296) * 4294967296 < 7");
  });

  it.each(["Math.random() | 0", "Math.random() & 1", "Math.random() >>> 1"])(
    "lets the host decide a test of %s",
    (number) => {
      const source = compileProgram(
        `${COUNTER}export const isLucky = () => (${number}) < 9 || count < 0;\n`,
      );
      expect(source).toContain("isLucky(isChosen) ==");
    },
  );

  it("refuses to invert the bits of a number that the host picks", () => {
    expect(() =>
      compileProgram(`${COUNTER}export const isLucky = () => ~Math.random() < 9 || count < 0;\n`),
    ).toThrow("tla-ts can't prove a use of a time or a random value that the host picks");
  });

  it.each([
    "Object.is(-count, 0)",
    "1 / (count * -3) > 0",
    "Object.is(-count % 5, 0)",
    "Object.is(Math.ceil(-count / 10), 0)",
    "Object.is(-count | 0, -count)",
    "Object.is(~~-count, -count)",
    "Object.is(-count & 7, -count % 8)",
    "Object.is(-count - (-count + 0), 0)",
  ])("doesn't take a zero for the other zero in %s", (claim) => {
    expect(new Function("count", `return ${claim}`)(0)).toBe(false);
    expect(
      compileProgram(`${COUNTER}export const isSigned = () => count !== 0 || ${claim};\n`),
    ).toMatch(/^isSigned.* ==\n(?! {2}TRUE\n)/m);
  });

  it.each([
    "Math.abs(count) >= 9 || (count > -9 && count < 9)",
    "Math.abs(count - 2) > 9 || (count >= -7 && count <= 11)",
    "Math.abs(count) < 9 || count < 0 || count >= 9",
    "Math.abs(count) < 9 || count > 0 || count <= -9",
  ])("knows the limits of a number from its size in %s", (claim) => {
    expect(compileProgram(`${COUNTER}export const isLimited = () => ${claim};\n`)).toContain(
      "isLimited ==\n  TRUE\n",
    );
  });

  it.each([
    "-(-count + 125) === count - 125",
    "count - -count === count + count",
    "count > 0 || Math.trunc(count / 7) === -Math.floor(-count / 7)",
    "count > 0 || count % 7 === -(-count % 7)",
    "count % 10 !== 0 || -count % 5 === 0",
    "count > 0 || count % 10 !== 0 || Math.trunc(count / 10) * 1000 === count * 100",
    "count > 0 || count % 10 !== 0 || Math.trunc(-count / 10) * -1000 === count * 100",
    "-count >= 10 || count > -10",
    "-count < -5 === count > 5",
  ])("proves %s for both signs", (claim) => {
    expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).toContain(
      "isKept ==\n  TRUE\n",
    );
  });

  it.each([
    "-count < other === count + other > 0",
    "(-count === other) === (count + other === 0)",
    "count <= 0 || other >= 0 || count + other <= 0 || (count + other) % 10 === -((-other - count) % 10)",
  ])("proves %s for two numbers of either sign", (claim) => {
    expect(
      compileProgram(`${COUNTER}export const isKept = (other: number) => ${claim};\n`),
    ).toContain("isKept(other) ==\n  TRUE\n");
  });

  it.each([
    "count >= 0 || count <= -1000 || String(count).length <= 4",
    "count >= 0 || count <= -100 || count > -10 || `${count},`[3] === ','",
  ])("knows how long a negative number is in %s", (claim) => {
    expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).toContain(
      "isKept ==\n  TRUE\n",
    );
  });

  it("knows the limits of a sum from the limits of its opposite", () => {
    const source = compileProgram(
      `${COUNTER}export const isKept = (left: number, right: number) =>
  Math.abs(left - 50) > 49 || Math.abs(right + 50) > 49 || (-right - left < 200 && left + right > -200);\n`,
    );
    expect(source).toContain("isKept(left, right) ==\n  TRUE\n");
  });

  it.each([
    "count < 0 || count > 99 || Math.floor(count / 10) !== 4 || count % 10 !== 2 || count === 42",
    "count > 0 || Math.floor(-count / 10) !== 4 || -count % 10 !== 2 || count === -42",
    "count < 100 || count > 199 || Math.floor(count / 10) % 10 !== 2 || count % 10 !== 7 || count === 127",
    "Math.floor(count / 10) !== -3 || (count >= -30 && count <= -21)",
  ])("finds a number from its digits in %s", (claim) => {
    expect(compileProgram(`${COUNTER}export const isFound = () => ${claim};\n`)).toContain(
      "isFound ==\n  TRUE\n",
    );
  });

  it("doesn't find a number from its last digit alone", () => {
    const claim = "count < 0 || count > 109 || count % 10 !== 2 || count < 100";
    expect(new Function("count", `return ${claim}`)(102)).toBe(false);
    expect(compileProgram(`${COUNTER}export const isFound = () => ${claim};\n`)).not.toContain(
      "isFound ==\n  TRUE\n",
    );
  });

  it("doesn't take a digit of a number for the digit of its opposite", () => {
    const claim = "Math.floor(count / 10) % 10 !== 0 || Math.floor(-count / 10) % 10 === 0";
    expect(new Function("count", `return ${claim}`)(5)).toBe(false);
    expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).not.toContain(
      "isKept ==\n  TRUE\n",
    );
  });

  it("settles a bitwise result that can only be 0", () => {
    expect(
      compileProgram(
        `${COUNTER}export const isSmall = () => Math.abs(count) >= 9 || ((count / 10) | 0) > -9;\n`,
      ),
    ).toContain("isSmall ==\n  TRUE\n");
  });

  it("rounds a quotient that has one value", () => {
    expect(
      compileProgram(
        `${COUNTER}export const isKept = () => count !== 4 || Math.round(count / 7) === 1;\n`,
      ),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it("asks for the sign of a rounded 0", () => {
    expect(
      compileProgram(
        `${COUNTER}export const isKept = () => count !== 0 || Object.is(Math.round(count / 1 / 7), 0);\n`,
      ),
    ).toContain("isKept(isNegativeZero) ==");
  });

  it.each(["trunc", "floor", "ceil"])("rounds a quotient of 0 with Math.%s", (name) => {
    const source = compileProgram(
      `${COUNTER}export const isKept = () => count < 0 || count > 0 || Math.${name}((count * 2) / 60) === count;\n`,
    );
    expect(source).toContain("isKept ==\n  TRUE\n");
  });

  it("asks for the sign of a quotient that is 0", () => {
    expect(
      compileProgram(`${COUNTER}export const isSigned = () => Object.is(count / -10, 0);\n`),
    ).toContain("isSigned(isNegativeZero) ==");
  });

  it.each([
    ["the time of a date", "new Date(count).getTime() === count"],
    ["a time cut to whole milliseconds", "new Date(count / 2).getTime() === Math.trunc(count / 2)"],
    [
      "no time after the last one",
      "Number.isNaN(new Date(count + 8.64e15).getTime()) || count === 0",
    ],
    ["the time of day", "new Date(count * 3_600_000).getUTCHours() === count"],
    [
      "the same time of day after three days",
      "new Date(count * 18_000_000 + 259_200_000).getUTCHours() === new Date(count * 18_000_000).getUTCHours()",
    ],
    ["the day of the week", "new Date(count * 86_400_000).getUTCDay() === (count + 4) % 7"],
    ["the day of the month", "new Date(count * 86_400_000).getUTCDate() === count + 1"],
    ["a day before 1970", "new Date(count * 86_400_000 - 864_000_000).getUTCDate() === count + 22"],
    [
      "the day after a leap day",
      "new Date(Date.UTC(2024, 1, 29 + count)).getUTCMonth() === (count > 0 ? 2 : 1)",
    ],
    [
      "a day that Math.min limits",
      "new Date(Date.UTC(2023, 1, Math.min(count + 25, 28))).getUTCDate() === (count > 3 ? 28 : count + 25)",
    ],
    [
      "the day after a day that Math.min limits",
      "new Date(Date.UTC(2023, 1, Math.min(count + 25, 28) + 1)).getUTCDate() === (count > 2 ? 1 : count + 26)",
    ],
    [
      "a day that Math.max limits",
      "new Date(Date.UTC(2023, 1, Math.max(count, 5))).getUTCDate() === (count > 5 ? count : 5)",
    ],
    ["a year of two digits", "new Date(Date.UTC(90 + count, 0)).getUTCFullYear() === 1990 + count"],
    [
      "the time in a day that a program sets",
      "new Date(5).setUTCHours(count, 0) === count * 3_600_000 + 5",
    ],
    ["the day that a program sets", "new Date(5).setUTCDate(count + 1) === count * 86_400_000 + 5"],
    [
      "the end of a month that a program sets",
      "new Date(0).setUTCMonth(count + 1, 0) === Date.UTC(1970, count + 1, 0)",
    ],
  ])("computes %s", (_name, claim) => {
    expect(
      compileProgram(
        `${COUNTER}export const isKept = () => count < 0 || count > 9 || (${claim});\n`,
      ),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it.each([
    ["the start of an hour", "setUTCMinutes(0, 0, 0)", "Math.floor(count / 3_600_000) * 3_600_000"],
    [
      "the start of a day",
      "setUTCHours(0, 0, 0, 0)",
      "Math.floor(count / 86_400_000) * 86_400_000",
    ],
    ["three days later", "setUTCDate(date.getUTCDate() + 3)", "count + 259_200_000"],
    ["two seconds later", "setTime(date.setTime(date.getTime() + 1_000) + 1_000)", "count + 2_000"],
    [
      "the start of a week",
      "setUTCHours(-24 * date.getUTCDay(), 0, 0, 0)",
      "Math.floor((count + 345_600_000) / 604_800_000) * 604_800_000 - 345_600_000",
    ],
  ])("finds %s for times of either sign", (_name, call, expected) => {
    expect(
      compileProgram(`${COUNTER}export const isKept = () => {
  if (Math.abs(count) > 4_000_000_000) return true;
  const date = new Date(count);
  date.${call};
  return date.getTime() === ${expected};
};
`),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it("finds that a time leaves the range of Date after steps of days and hours", () => {
    expect(
      compileProgram(`${COUNTER}export const isKept = () => {
  if (count < 0 || count > 11) return true;
  const date = new Date(8_639_999_999_999_999 - count * 86_400_000);
  date.setUTCHours(count - 4, 1);
  date.setUTCDate(16);
  return Number.isNaN(date.getUTCMonth());
};
`),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it("drops the sign of 0 from a time", () => {
    expect(
      compileProgram(
        `${COUNTER}export const isKept = () => Object.is(new Date(count).getTime(), count);\n`,
      ),
    ).not.toContain("isKept ==\n  TRUE\n");
  });

  it.each([
    ["a name", "`${['no', 'one', 'both'][count]}!`.length === (count === 0 ? 3 : count + 3)"],
    ["an object", "[{ size: 1 }, { size: 2 }, { size: 3 }][count].size === count + 1"],
    ["nothing after the end", "(['no', 'one'][count] === undefined) === (count === 2)"],
  ])("reads %s at an index that has few values", (_name, claim) => {
    expect(
      compileProgram(`${COUNTER}export const isKept = () => count < 0 || count > 2 || ${claim};\n`),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it.each([
    "Number(count > -20) === 1",
    "Number(count - 7 > 0) === 0",
    "Math.floor((count * 14 + 9) / 7) === count * 2 + 1",
    "Math.floor((count * 60 + 21) / 60) === count",
    "Math.floor((count * 60 - 21) / 60) === count - 1",
  ])("knows without a solver that %s", (claim) => {
    expect(
      compileProgram(
        `${COUNTER}export const isKept = () => count < -9 || count > 7 || ${claim};\n`,
      ),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it.each([
    "count < -9 || Math.abs(count + 9) === count + 9",
    "count > 9 || Math.abs(count - 9) === 9 - count",
    "count > 0 || Object.is(Math.abs(count), 0 - count)",
  ])("knows the size of a number whose sign it knows in %s", (claim) => {
    expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).toContain(
      "isKept ==\n  TRUE\n",
    );
  });

  it.each([
    "count < 0 || Object.is(Math.abs(count), count)",
    "count > 0 || Object.is(Math.abs(count), -count)",
  ])("asks for the sign of a size that may be 0 in %s", (claim) => {
    expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).not.toContain(
      "isKept ==\n  TRUE\n",
    );
  });

  it.each(["count + -0 === count", "count - -0 === count", "Object.is(count + -0, count)"])(
    "knows that %s",
    (claim) => {
      expect(compileProgram(`${COUNTER}export const isKept = () => ${claim};\n`)).toContain(
        "isKept ==\n  TRUE\n",
      );
    },
  );

  it("asks for the sign of a number without -0", () => {
    expect(
      compileProgram(`${COUNTER}export const isKept = () => Object.is(count - -0, count);\n`),
    ).not.toContain("isKept ==\n  TRUE\n");
  });

  it.each(["NaN - count", "count * NaN", "count / NaN", "NaN % count"])("computes %s", (sum) => {
    expect(
      compileProgram(`${COUNTER}export const isKept = () => Number.isNaN(${sum});\n`),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it.each([
    ["the first days", "new Date(count).setUTCFullYear(-271821, 3, 25)"],
    ["the last days", "new Date(count).setUTCFullYear(275760, 9, -30)"],
    ["a year that V8 refuses", "new Date(count).setUTCFullYear(1000001, 0, -364519000)"],
    ["a month that V8 refuses", "new Date(count).setUTCMonth(10000001, -304368000)"],
    ["an argument too many", "new Date(count).setUTCHours(1, 2, 3, 4, NaN)"],
    ["a day of -0", "new Date(count).setUTCDate(-0)"],
    [
      "a time whose parts add up to more than 2 ** 53",
      "new Date(8639980560000001 - count * 86400000).setUTCSeconds(15)",
    ],
  ])("computes %s like Node", (_name, call) => {
    const time: unknown = new Function("count", `return ${call};`)(7);
    const expected = Number.isNaN(time) ? "Number.isNaN(time)" : `time === ${time}`;
    expect(
      compileProgram(`${COUNTER}export const isKept = () => {
  if (count !== 7) return true;
  const time = ${call};
  return ${expected};
};
`),
    ).toContain("isKept ==\n  TRUE\n");
  });

  it("keeps a date that changes", () => {
    const source = compileProgram(`${COUNTER}export const isKept = () => {
  const date = new Date(count);
  date.setTime(date.getTime() + 5);
  return date.getTime() === count + 6;
};
`);
    expect(source).not.toContain("isKept ==\n  TRUE\n");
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
      "an order of text that depends on a free parameter",
      `${COUNTER}export const isZero = (value: number) => \`\${value}\` < "5" || count >= 0;\n`,
      "text that depends on the state",
    ],
    [
      "arithmetic on text that depends on a free parameter",
      `${COUNTER}export const isZero = (value: number) => Number.isNaN(("" + value) as never * 1) || count >= 0;\n`,
      "text that depends on the state",
    ],
    [
      "a step that stores text which depends on a free parameter",
      `let label = "";\nexport const set = (value: number) => {\n  label = \`\${value}\`;\n};\nexport const isSet = () => label !== "x";\n`,
      "text that depends on the state",
    ],
    [
      "text that depends on a free parameter",
      `${COUNTER}export const isShort = (value: number) => JSON.parse(\`\${value}e1\`) < 9 || count > 0;\n`,
      "text that depends on the state",
    ],
    [
      "a call of an async generator",
      "let count = 0;\nasync function* list() {\n  yield 1;\n}\nexport const step = () => {\n  list();\n  count += 1;\n};\nexport const isCounted = () => count >= 0;\n",
      "a call of list, an async generator",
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
      `${COUNTER}export const isShort = () => JSON.parse(\`${"$"}{count}e1\`) < 9;\n`,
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
    [
      "a top-level await that never settles",
      `await new Promise(() => {});\n${COUNTER}export const isCounted = () => count >= 0;\n`,
      "a top-level await that never settles",
    ],
    [
      "a top-level await that rejects",
      `await Promise.reject(new Error("no"));\n${COUNTER}export const isCounted = () => count >= 0;\n`,
      "a program that throws as it loads",
    ],
  ])("refuses %s", (_name, source, message) => {
    expect(() => compileProgram(source)).toThrow(`tla-ts can't prove ${message}`);
  });

  it.each([
    [
      "if (count >= 0 && count < 9 && other >= 0 && other < 5 && count !== other) count += 1;",
      "IF count >= 0 /\\ count < 9 /\\ other >= 0 /\\ other < 5 /\\ count # other THEN count + 1 ELSE count",
    ],
    [
      "if (count < 0 || count >= 9) return;\n  if (other < 0 || other >= 5 || count === other) return;\n  count += 1;",
      "IF count >= 0 /\\ count < 9 /\\ other >= 0 /\\ other < 5 /\\ count # other THEN count + 1 ELSE count",
    ],
    [
      "if (count < 0 || count >= 9 || other < 0 || other >= 5 || count === other) count += 1;",
      "IF count >= 0 /\\ count < 9 /\\ other >= 0 /\\ other < 5 /\\ count # other THEN count ELSE count + 1",
    ],
    [
      "if (count < 0 || other < 5) return;\n  count += 1;",
      "IF count < 0 THEN count ELSE IF other < 5 THEN count ELSE count + 1",
    ],
  ])("writes the guards of %s as one condition if they are many", async (body, next) => {
    const module = compileProgram(`let count = 0;
let other = 0;
export const step = () => {
  ${body}
};
export const move = (size: 1 | 2) => {
  if (other < 6) other += size;
};
export const isKept = () => count >= 0;
`);
    expect(module.replace(/\s+/g, " ")).toContain(`count' = ${next} `);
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
