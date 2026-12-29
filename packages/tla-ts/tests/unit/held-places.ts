export interface Place {
  name: string;
  declare: string;
  store: (value: string) => string;
  load: string;
}

export const GATE = `let open = () => {};
const gate = new Promise<number>((resolve) => { open = () => resolve(0); });
`;

export const PLACES: Place[] = [
  {
    name: "a module variable",
    declare: "let NAME = 0;",
    store: (value) => `NAME = ${value};`,
    load: "NAME",
  },
  {
    name: "a property",
    declare: "const NAME = { time: 0 };",
    store: (value) => `NAME.time = ${value};`,
    load: "NAME.time",
  },
  {
    name: "a property of the global object",
    declare: "const NAME: any = globalThis;",
    store: (value) => `NAME.NAMEtime = ${value};`,
    load: "NAME.NAMEtime",
  },
  {
    name: "an array element",
    declare: "const NAME = [0, 0];",
    store: (value) => `NAME[1] = ${value};`,
    load: "NAME[1]",
  },
  {
    name: "a RegExp's lastIndex",
    declare: "const NAME = /a/g;",
    store: (value) => `NAME.lastIndex = ${value};`,
    load: "NAME.lastIndex",
  },
  {
    name: "a private field",
    declare: `const NAME = new (class {
  #time = 0;
  set(time: number) { this.#time = time; }
  get() { return this.#time; }
})();`,
    store: (value) => `NAME.set(${value});`,
    load: "NAME.get()",
  },
  {
    name: "a Map value",
    declare: "const NAME = new Map<string, number>();",
    store: (value) => `NAME.set("time", ${value});`,
    load: 'NAME.get("time")!',
  },
  {
    name: "a Map key",
    declare: "const NAME = new Map<number, string>();",
    store: (value) => `NAME.set(${value}, "time");`,
    load: "[...NAME.keys()][0]",
  },
  {
    name: "a Set element",
    declare: "const NAME = new Set<number>();",
    store: (value) => `NAME.add(${value});`,
    load: "[...NAME][0]",
  },
  {
    name: "a WeakMap value",
    declare: "const NAMEkey = {};\nconst NAME = new WeakMap<object, number>();",
    store: (value) => `NAME.set(NAMEkey, ${value});`,
    load: "NAME.get(NAMEkey)!",
  },
  {
    name: "a number object",
    declare: "let NAME: any = 0;",
    store: (value) => `NAME = Object(${value});`,
    load: "NAME.valueOf()",
  },
  {
    name: "a bound this",
    declare: "let NAME = (): number => 0;",
    store: (value) => `NAME = function (this: number) { return this; }.bind(${value});`,
    load: "NAME()",
  },
  {
    name: "a bound argument",
    declare: "let NAME = (): number => 0;",
    store: (value) => `NAME = ((time: number) => time).bind(undefined, ${value});`,
    load: "NAME()",
  },
  {
    name: "a captured variable",
    declare: "let NAME = (): number => 0;",
    store: (value) => `{ const captured = ${value}; NAME = () => captured; }`,
    load: "NAME()",
  },
  {
    name: "a captured this",
    declare: "let NAME = (): number => 0;",
    store: (value) => `NAME = function (this: number) { return () => this; }.call(${value});`,
    load: "NAME()",
  },
  {
    name: "an operand of a paused generator",
    declare: "let NAME: any;",
    store: (value) => `NAME = (function* (): any { return ${value} - (yield 0); })(); NAME.next();`,
    load: "NAME.next(0).value",
  },
  {
    name: "an array literal of a paused generator",
    declare: "let NAME: any;",
    store: (value) => `NAME = (function* (): any { return [${value}, yield 0]; })(); NAME.next();`,
    load: "NAME.next(0).value[0]",
  },
  {
    name: "a completion that a paused generator's finally holds",
    declare: "let NAME: any;",
    store: (value) =>
      `NAME = (function* (): any { try { return ${value}; } finally { yield 0; } })(); NAME.next();`,
    load: "NAME.next().value",
  },
  {
    name: "an arguments object",
    declare: "let NAME: any;",
    store: (value) => `NAME = (function (..._times: number[]) { return arguments; })(${value});`,
    load: "NAME[0]",
  },
  {
    name: "a promise's result",
    declare: "let NAME: any;",
    store: (value) => `NAME = Promise.resolve(${value});`,
    load: "(await NAME)",
  },
  {
    name: "a promise's reason",
    declare: "let NAME: any;",
    store: (value) => `NAME = Promise.reject(${value}); NAME.catch(() => {});`,
    load: "(await NAME.catch((reason: unknown) => reason))",
  },
  {
    name: "the values of a pending Promise.all",
    declare: "let NAME: any;",
    store: (value) => `NAME = Promise.all([Promise.resolve(${value}), gate]);`,
    load: "(open(), (await NAME)[0])",
  },
  {
    name: "the value that a pending finally passes on",
    declare: "let NAME: any;",
    store: (value) => `NAME = Promise.resolve(${value}).finally(() => gate);`,
    load: "(open(), await NAME)",
  },
  {
    name: "a request that an async generator queues",
    declare: "let NAME: any;\nlet NAMEtime = 0;",
    store: (value) => `{
    const requests = (async function* (): any { await gate; NAMEtime = yield 0; })();
    requests.next();
    NAME = requests.next(${value});
  }`,
    load: "(open(), await NAME, NAMEtime)",
  },
  {
    name: "an operand of a suspended async function",
    declare: "let NAME: any;\nlet NAMEtime = 0;",
    store: (value) => `NAME = (async () => { NAMEtime = ${value} - (await gate); })();`,
    load: "(open(), await NAME, NAMEtime)",
  },
  {
    name: "the this of a suspended async function",
    declare: "let NAME: any;\nlet NAMEtime = 0;",
    store: (value) =>
      `NAME = (async function (this: number) { await gate; NAMEtime = this; }).call(${value});`,
    load: "(open(), await NAME, NAMEtime)",
  },
  {
    name: "the thisArg of a pending Array.fromAsync",
    declare: "let NAME: any;\nlet NAMEtime = 0;",
    store: (value) =>
      `NAME = Array.fromAsync([gate], function (this: number) { NAMEtime = this; }, ${value});`,
    load: "(open(), await NAME, NAMEtime)",
  },
];

export const nameHeld = (text: string, name: string) => text.replaceAll("NAME", name);

export const LATE_PLACES: Place[] = [
  {
    name: "a variable of a closure made earlier",
    declare: `const NAME = (() => {
  let time: any = 0;
  return { set: (next: any) => { time = next; }, get: () => time };
})();`,
    store: (value) => `NAME.set(${value});`,
    load: "NAME.get()",
  },
  {
    name: "an entry that a Map already had",
    declare: 'const NAME = new Map<string, any>([["time", 0]]);',
    store: (value) => `NAME.set("time", ${value});`,
    load: 'NAME.get("time")',
  },
  {
    name: "an object that a Set holds",
    declare: "const NAMEentry: any = { time: 0 };\nconst NAME = new Set<any>([NAMEentry]);",
    store: (value) => `for (const entry of NAME) entry.time = ${value};`,
    load: "[...NAME][0].time",
  },
  {
    name: "a value of a WeakMap entry made earlier",
    declare: "const NAMEkey = {};\nconst NAME = new WeakMap<object, any>([[NAMEkey, 0]]);",
    store: (value) => `NAME.set(NAMEkey, ${value});`,
    load: "NAME.get(NAMEkey)",
  },
  {
    name: "the result of a promise made earlier",
    declare:
      "let NAMEset: any;\nconst NAME = new Promise<any>((resolve) => { NAMEset = resolve; });",
    store: (value) => `NAMEset({ time: ${value} });`,
    load: "(await NAME).time",
  },
  {
    name: "a variable of a generator paused earlier",
    declare: `const NAME = (function* (): any {
  let time: any = 0;
  while (true) time = (yield time) ?? time;
})();
NAME.next();`,
    store: (value) => `NAME.next(${value});`,
    load: "NAME.next().value",
  },
];
