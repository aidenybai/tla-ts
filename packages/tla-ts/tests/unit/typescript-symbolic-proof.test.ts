import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { getProgramProof } from "../../src/typescript/program-proof";
import { compileProofSpec } from "../../src/typescript/proof";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const FEATURES: [string, string][] = [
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
    "splits text",
    `return "a,b".split(",").length === 2 && "abc".slice(1) === "bc" && "Ab".toLowerCase() === "ab" && "ab"[1] === "b" && "ab".length === 2;`,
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

describe("the proof of a program that runs its packages' code", () => {
  it.each(FEATURES)("runs code that %s as Node does", (_name, body) => {
    expect(new Function(`"use strict";\n${body}`)()).toBe(true);
    const source = `${COUNTER}export const holds = (): boolean => {\n${body}\n};\n`;
    expect(compileProgram(source)).toContain("\nholds ==\n  TRUE\n");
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
      "a write into an object that the state or a parameter holds, which another reference may share: replace the object",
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
      "a comparison by identity of an object that the state holds",
    ],
    [
      "a cache that a step fills",
      `const known = new Map<number, number>();
let count = 0;
export const step = () => {
  known.set(1, 2);
  count += 1;
};
export const isCounted = () => count >= 0;
`,
      "an action that changes the shape of one Map in place: replace it with a new one, or call a function that fills a cache once as the module loads",
    ],
    [
      "a step that suspends",
      "let count = 0;\nexport const step = async () => {\n  count += 1;\n};\nexport const isCounted = () => count >= 0;\n",
      "a call of step, which suspends",
    ],
    [
      "a call of a clock",
      "let time = 0;\nexport const step = () => {\n  time = Date.now();\n};\nexport const isTimed = () => time >= 0;\n",
      "a call of the host's now",
    ],
    [
      "a fraction in the state",
      "let size = 0;\nexport const step = () => {\n  size = 0.5;\n};\nexport const isSized = () => size >= 0;\n",
      "0.5 in a value of the state that changes",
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
      "text made of the state",
      `${COUNTER}export const isShort = () => \`${"$"}{count}\`.length < 9;\n`,
      "text that depends on the state",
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
