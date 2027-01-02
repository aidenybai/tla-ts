import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli, runNode } from "./typescript-cli-harness";

const FAULT = "TypeError: Cannot read properties of undefined (reading 'n')";
const USER = "const user = undefined as { n: number } | undefined;\n";
const LOCAL_FAULT = "([] as { n: number }[])[0].n";
const COUNT = "count = 0;";
const ADD = "add(): void { if (this.count < 3) this.count += 1; }";
const CHECK = "check(): number { if (this.count === 3) user!.n; return this.count; }";
const STATIC_CHECK = "check(): number { if (Counter.count === 3) user!.n; return Counter.count; }";
const THREE_ADDS =
  "const counter = new Counter();\ncounter.add();\ncounter.add();\ncounter.add();\n";

const runCheck = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), `${USER}${source}\n`);
  return runCli(directory, ["model.ts"]);
};

const runBoth = (source: string, calls: string, files: Record<string, string> = {}) => {
  const directory = copyFixtures("passing");
  mkdirSync(join(directory, "lib"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  writeFileSync(join(directory, "model.ts"), `${USER}${source}\n`);
  writeFileSync(join(directory, "run.ts"), `import { Counter } from "./model.ts";\n${calls}`);
  return { node: runNode(directory, "run.ts"), checked: runCli(directory, ["model.ts"]) };
};

describe("calls every public member of an exported class", () => {
  it.each([
    [
      "a static method that changes a static field",
      `export class Counter { static count = 0; static add(): void { if (Counter.count < 3) Counter.count += 1; } ${STATIC_CHECK} }`,
      "Counter.add();\nCounter.add();\nCounter.add();\nnew Counter().check();\n",
    ],
    [
      "static members only, through this",
      "export class Counter { static count = 0; static add(): void { if (this.count < 3) this.count += 1; } static check(): number { if (this.count === 3) user!.n; return this.count; } }",
      "Counter.add();\nCounter.add();\nCounter.add();\nCounter.check();\n",
    ],
    [
      "static members of a class that only it can build",
      "export class Counter { static #count = 0; private constructor() {} static add(): void { if (Counter.#count < 3) Counter.#count += 1; } static check(): number { if (Counter.#count === 3) user!.n; return Counter.#count; } }",
      "Counter.add();\nCounter.add();\nCounter.add();\nCounter.check();\n",
    ],
    [
      "a static field that holds a function",
      `export class Counter { static count = 0; static add = (): void => { if (Counter.count < 3) Counter.count += 1; }; ${STATIC_CHECK} }`,
      "Counter.add();\nCounter.add();\nCounter.add();\nnew Counter().check();\n",
    ],
    [
      "a static getter",
      `export class Counter { static count = 0; static get next(): number { if (Counter.count < 3) Counter.count += 1; return Counter.count; } ${STATIC_CHECK} }`,
      "Counter.next;\nCounter.next;\nCounter.next;\nnew Counter().check();\n",
    ],
    [
      "a getter that throws",
      `export class Counter { ${COUNT} ${ADD} get value(): number { if (this.count === 3) user!.n; return this.count; } }`,
      `${THREE_ADDS}counter.value;\n`,
    ],
    [
      "a getter that changes the instance",
      `export class Counter { ${COUNT} get next(): number { if (this.count < 3) this.count += 1; return this.count; } ${CHECK} }`,
      "const counter = new Counter();\ncounter.next;\ncounter.next;\ncounter.next;\ncounter.check();\n",
    ],
    [
      "an overloaded method",
      `export class Counter { ${COUNT} add(by: 1): 1; add(by: 1): number; add(by: 1): number { if (this.count < 3) this.count += by; return by; } ${CHECK} }`,
      "const counter = new Counter();\ncounter.add(1);\ncounter.add(1);\ncounter.add(1);\ncounter.check();\n",
    ],
    [
      "a method with a quoted name",
      `export class Counter { ${COUNT} "add one"(): void { if (this.count < 3) this.count += 1; } ${CHECK} }`,
      'const counter = new Counter();\ncounter["add one"]();\ncounter["add one"]();\ncounter["add one"]();\ncounter.check();\n',
    ],
    [
      "a field that holds a function",
      `export class Counter { ${COUNT} add = (): void => { if (this.count < 3) this.count += 1; }; ${CHECK} }`,
      `${THREE_ADDS}counter.check();\n`,
    ],
    [
      "a method that it inherits",
      `class Base { ${COUNT} ${ADD} }\nexport class Counter extends Base { ${CHECK} }`,
      `${THREE_ADDS}counter.check();\n`,
    ],
    [
      "only methods that it inherits",
      `class Base { ${COUNT} ${ADD} ${CHECK} }\nexport class Counter extends Base {}`,
      `${THREE_ADDS}counter.check();\n`,
    ],
    [
      "an inherited method whose parameter has the type that the class gives it",
      `class Base<Step extends number> { ${COUNT} add(by: Step): void { if (this.count < 3) this.count += by; } }\nexport class Counter extends Base<1 | 2> { ${CHECK} }`,
      "const counter = new Counter();\ncounter.add(1);\ncounter.add(2);\ncounter.check();\n",
    ],
    [
      "a method that it inherits from an abstract class",
      `abstract class Base { ${COUNT} abstract readonly most: number; add(): void { if (this.count < 3) this.count += 1; if (this.count === this.most) user!.n; } }\nexport class Counter extends Base { readonly most = 3; }`,
      THREE_ADDS,
    ],
    [
      "a getter that it inherits",
      `class Base { ${COUNT} get next(): number { if (this.count < 3) this.count += 1; return this.count; } }\nexport class Counter extends Base { ${CHECK} }`,
      "const counter = new Counter();\ncounter.next;\ncounter.next;\ncounter.next;\ncounter.check();\n",
    ],
    [
      "a static method that it inherits",
      "class Base { static count = 0; static add(): void { if (Base.count < 3) Base.count += 1; } }\nexport class Counter extends Base { check(): number { if (Base.count === 3) user!.n; return Base.count; } }",
      "Counter.add();\nCounter.add();\nCounter.add();\nnew Counter().check();\n",
    ],
  ])("finds a fault that Node reaches through %s", (_title, source, calls) => {
    const result = runBoth(source, calls);
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it("finds a fault that Node reaches through a method from another file", () => {
    const result = runBoth(
      `import { Base } from "./lib/base.ts";\nexport class Counter extends Base { ${CHECK} }`,
      `${THREE_ADDS}counter.check();\n`,
      { "lib/base.ts": `export class Base { ${COUNT} ${ADD} }\n` },
    );
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it("finds a fault that Node reaches through a method of a default import", () => {
    const result = runBoth(
      `import Base from "./lib/base.ts";\nexport class Counter extends Base { ${CHECK} }`,
      `${THREE_ADDS}counter.check();\n`,
      { "lib/base.ts": `export default class Base { ${COUNT} ${ADD} }\n` },
    );
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it.each([
    [
      "another static method",
      `export class Counter { static total = 0; add(): void { if (Counter.total < 3) Counter.total += 1; } static read(): number { return Counter.total; } static check(): number { if (Counter.read() === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
    [
      "a closure",
      `const makeTotal = () => { let total = 0; return { raise: () => { if (total < 3) total += 1; }, read: () => total }; };\nconst held = makeTotal();\nexport class Counter { add(): void { held.raise(); } static check(): number { if (held.read() === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
    [
      "an import",
      `import { raise, read } from "./lib/total.ts";\nexport class Counter { add(): void { raise(); } static check(): number { if (read() === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
    [
      "a second name of an object",
      `const box = { total: 0 };\nconst boxes = [box];\nexport class Counter { add(): void { for (const item of boxes) item.total = Math.min(item.total + 1, 3); } static check(): number { if (box.total === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
    [
      "a class expression",
      `const Total = class { static value = 0; };\nexport class Counter { add(): void { if (Total.value < 3) Total.value += 1; } static check(): number { if (Total.value === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
    [
      "a base class",
      "class Base { static total = 0; }\nexport class Counter extends Base { add(): void { if (Base.total < 3) Base.total += 1; } static check(): number { if (Counter.total === 3) user!.n; return 1; } }",
    ],
    [
      "this",
      `export class Counter { static total = 0; add(): void { if (Counter.total < 3) Counter.total += 1; } static check(): number { if (this.total === 3) ${LOCAL_FAULT}; return 1; } }`,
    ],
  ])("calls a static method again after a change that it sees through %s", (_title, source) => {
    const result = runBoth(source, `${THREE_ADDS}Counter.check();\n`, {
      "lib/total.ts":
        "let total = 0;\nexport const raise = (): void => { if (total < 3) total += 1; };\nexport const read = (): number => total;\n",
    });
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it("calls a function again after a static method changes what it reads", () => {
    const result = runBoth(
      `let isSeen = false;\nexport const see = (): void => { isSeen = true; };\nexport class Counter { static total = 0; static add(): void { if (Counter.total < 3) Counter.total += 1; } }\nexport const check = (): number => { if (Counter.total === 3) ${LOCAL_FAULT}; return 1; };`,
      'import { check } from "./model.ts";\nCounter.add();\nCounter.add();\nCounter.add();\ncheck();\n',
    );
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it.each([
    [
      "a static method beside an instance method of its name",
      "export class Counter { count: 0 | 1; constructor(count: 0 | 1) { this.count = count; } static same(left: 0 | 1, right: 0 | 1): boolean { if (left === 1 && right === 0) return user!.n === 0; return left === right; } same(other: 0 | 1): boolean { return this.count === other; } }",
      "Counter.same(1, 0);\n",
    ],
    [
      "an instance method beside a static method of its name",
      "export class Counter { count: 0 | 1; constructor(count: 0 | 1) { this.count = count; } static same(left: 0 | 1, right: 0 | 1): boolean { return left === right; } same(other: 0 | 1): boolean { if (this.count === 1 && other === 0) return user!.n === 0; return this.count === other; } }",
      "new Counter(1).same(0);\n",
    ],
    [
      "a getter beside a static method of its name",
      `export class Counter { ${COUNT} static size(by: 0 | 1): number { return by; } ${ADD} get size(): number { if (this.count === 3) user!.n; return this.count; } }`,
      `${THREE_ADDS}counter.size;\n`,
    ],
    [
      "a static getter beside a method of its name",
      `export class Counter { static count = 0; static get next(): number { if (Counter.count === 3) user!.n; return Counter.count; } next(by: 1): void { if (Counter.count < 3) Counter.count += by; } }`,
      "const counter = new Counter();\ncounter.next(1);\ncounter.next(1);\ncounter.next(1);\nCounter.next;\n",
    ],
    [
      "a static method beside an inherited method of its name",
      `class Base { ${COUNT} size(): number { return this.count; } }\nexport class Counter extends Base { static size(by: 0 | 1): number { if (by === 1) user!.n; return by; } }`,
      "Counter.size(1);\n",
    ],
    [
      "an inherited method beside a static method of its name",
      `class Base { ${COUNT} ${ADD} size(): number { if (this.count === 3) user!.n; return this.count; } }\nexport class Counter extends Base { static size(by: 0 | 1): number { return by; } }`,
      `${THREE_ADDS}counter.size();\n`,
    ],
    [
      "a class whose name an export of another name takes",
      `export const Counter_add = (): number => 1;\nexport class Counter { ${COUNT} ${ADD} static add(): number { return 1; } ${CHECK} }\nexport class Counter_static { size(): number { return 1; } }`,
      `${THREE_ADDS}counter.check();\n`,
    ],
  ])("finds the fault of %s", (_title, source, calls) => {
    const result = runBoth(source, calls);
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it("prints a static method and an instance method of one name as two", () => {
    const result = runCheck(
      "export class Counter { count = 0; static same(left: 0 | 1): boolean { return user?.n === left; } same(other: 0 | 1): boolean { return this.count === other; } }",
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("tla-ts checks static Counter.same only for a throw");
    expect(result.stdout).toContain("tla-ts checks Counter.same only for a throw");
  });

  it("calls the last of two methods with one name, as Node does", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.js"),
      "export class Counter { count = 0; add(by, to) { undefined.n; } add() { if (this.count < 3) this.count += 1; } check() { if (this.count === 3) undefined.n; return this.count; } }\n",
    );
    writeFileSync(
      join(directory, "run.js"),
      'import { Counter } from "./model.js";\nconst counter = new Counter();\nfor (let index = 0; index < 3; index++) counter.add();\nconsole.log(counter.count);\ncounter.check();\n',
    );
    const node = runNode(directory, "run.js");
    expect(node.stdout).toContain("3");
    expect(node.stderr).toContain(FAULT);
    const checked = runCli(directory, ["model.js"]);
    expect(checked.status).toBe(14);
    expect(checked.stdout).toContain(FAULT);
    expect(checked.stdout).toContain("4 distinct states found");
    expect(checked.stdout).not.toContain("tla-ts calls no Counter.add");
  });

  it.each([
    [
      "a method that the class overrides",
      "class Base { add(): void { user!.n; } }\nexport class Counter extends Base { override add(): void {} }",
    ],
    [
      "a protected or private method",
      "export class Counter { size(): number { return 1; } protected add(): void { user!.n; } private drop(): void { user!.n; } static #drop(): void { user!.n; } }",
    ],
    [
      "a protected method that it inherits",
      "class Base { protected add(): void { user!.n; } }\nexport class Counter extends Base { size(): number { return 1; } }",
    ],
    [
      "a class that the file doesn't export",
      "class Hidden { static add(): void { user!.n; } }\nexport class Counter { size(): number { return Hidden.length; } }",
    ],
  ])("doesn't call %s", (_title, source) => {
    const result = runCheck(source);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain(FAULT);
  });

  it("takes a getter that returns false for no invariant, as a method", () => {
    const result = runCheck(
      "export class Counter { get isOpen(): boolean { return false; } isShut(): boolean { return false; } }",
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No error has been found");
  });
});

describe("stops the static members of a class at the limit of its states", () => {
  const GROWING = "static next = 0; static open(): void { Counter.next += 1; }";
  const STOPPED =
    "tla-ts stopped the check of Counter's static members at 1,001 states: Counter.open makes next larger at each call, so its states never end. It called Counter.open in only some states, so it may have missed a fault";

  it("checks the instance in every state", () => {
    const result = runCheck(
      `export class Counter { ${GROWING} ${COUNT} ${ADD} size(): number { return this.count; } }`,
    );
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(STOPPED);
    expect(result.stdout).toContain(
      "To choose the states that tla-ts checks instead, write TLA.constraint(() => …) that returns true in them and false in the others",
    );
    expect(result.stdout).toContain("4 distinct states found");
    expect(result.stdout).toContain("tla-ts checks 2 of the 3 functions that model.ts exports");
  });

  it("finds a fault that needs a static call before an instance call", () => {
    const result = runBoth(
      `export class Counter { ${GROWING} ${COUNT} ${ADD} check(): number { if (this.count === 3 && Counter.next === 2) user!.n; return this.count; } }`,
      `Counter.open();\nCounter.open();\n${THREE_ADDS}counter.check();\n`,
    );
    expect(result.node.stderr).toContain(FAULT);
    expect(result.checked.status).toBe(14);
    expect(result.checked.stdout).toContain(FAULT);
  });

  it("stops the instance too when its own method changes the static field", () => {
    const result = runCheck(
      "export class Counter { static next = 0; id = 0; renew(): void { this.id = Counter.next++; } static peek(): number { return Counter.next; } }",
    );
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts can't check any export of model.ts in every state, for the reasons above",
    );
  });

  it("claims no growth for a method that the class inherits", () => {
    const result = runCheck(
      `class Base { ${COUNT} add(): void { this.count += 1; } }\nexport class Counter extends Base {}`,
    );
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "tla-ts stopped a check with Counter at 1,001 states, and there may be more. It called Counter.add on every new instance but not in every later state, so it may have missed a fault",
    );
  });

  it("explores the states that a constraint on a static field allows", () => {
    const source = `export class Counter { ${GROWING} size(): number { if (Counter.next === 4) user!.n; return 1; } }`;
    const steps = "Counter.open();\n".repeat(4);
    expect(runBoth(source, `${steps}new Counter().size();\n`).node.stderr).toContain(FAULT);
    const result = runCheck(
      `import { TLA } from "tla";\n${source}\nTLA.constraint(() => Counter.next < 5);`,
    );
    expect(result.status).toBe(14);
    expect(result.stdout).toContain(FAULT);
  });
});

describe("tells a class from its instances where a parameter takes one of them", () => {
  const BOX = "export class Box {\n  value = 1;\n}\n";
  const NO_CLASS = "a class, whose values tla-ts can't list";
  const NO_NESTED_CLASS =
    "takes values it can't list: typeof Box isn't finite: tla-ts passes no class as a value";

  const runCalls = (source: string, call: string) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "tsconfig.json"),
      '{ "compilerOptions": { "strict": true, "target": "esnext", "module": "esnext" } }',
    );
    writeFileSync(join(directory, "model.ts"), source);
    writeFileSync(join(directory, "run.ts"), `import * as model from "./model.ts";\n${call}\n`);
    return { node: runNode(directory, "run.ts"), checked: runCli(directory, ["model.ts"]) };
  };

  it.each([
    [
      "the class",
      `${BOX}export const check = (kind: typeof Box) => new kind().value;\n`,
      "model.check(model.Box);",
      `kind is ${NO_CLASS}`,
    ],
    [
      "an alias of the class's type",
      `${BOX}type Kind = typeof Box;\nexport const check = (kind: Kind) => new kind().value;\n`,
      "model.check(model.Box);",
      `kind is ${NO_CLASS}`,
    ],
    [
      "an abstract class",
      "export abstract class Box {\n  value = 1;\n}\nexport class Small extends Box {}\nexport const check = (kind: typeof Box) => Object.keys(kind.prototype).length;\n",
      "model.check(model.Box);",
      `kind is ${NO_CLASS}`,
    ],
    [
      "a class that extends another",
      `${BOX}export class Small extends Box {}\nexport const check = (kind: typeof Small) => new kind().value;\n`,
      "model.check(model.Small);",
      `kind is ${NO_CLASS}`,
    ],
    [
      "a class with a type parameter",
      "export class Box<Value> {\n  value: Value;\n  constructor(value: Value) {\n    this.value = value;\n  }\n}\nexport const make = () => new Box(1);\nexport const check = (kind: typeof Box) => new kind(1).value.toFixed();\n",
      "model.check(model.Box);",
      `kind is ${NO_CLASS}`,
    ],
    [
      "a field that holds the class",
      `${BOX}export const check = (options: { kind: typeof Box }) => new options.kind().value;\n`,
      "model.check({ kind: model.Box });",
      `options ${NO_NESTED_CLASS}`,
    ],
    [
      "a function that returns the interface with its name",
      "export interface Box {\n  value: 1 | 2;\n}\nexport function Box(): Box;\nexport function Box(value: 1 | 2): Box;\nexport function Box(value: 1 | 2 = 1): Box {\n  return { value };\n}\nexport const check = (kind: typeof Box) => kind(1).value.toFixed();\n",
      "model.check(model.Box);",
      "kind is a function, whose values tla-ts can't list",
    ],
  ])("passes no instance for %s", (_name, source, call, reason) => {
    const run = runCalls(source, call);
    expect(run.node.status, run.node.stderr).toBe(0);
    expect(run.checked.stdout + run.checked.stderr).toContain(
      `tla-ts calls no check: its parameter ${reason}`,
    );
    expect(run.checked.stdout).not.toContain("check throws");
  });

  const LEFT_OUT = "values that hold no typeof Box, which tla-ts can't build";
  const THROWS = "(undefined as any).x";

  it.each([
    [
      "the class or an instance",
      `(kind: Box | typeof Box) => (kind instanceof Box ? ${THROWS} : 1)`,
      "new model.Box()",
      `Box := new Box(); ${LEFT_OUT}`,
    ],
    [
      "the class or a literal",
      `(kind: "a" | "b" | typeof Box) => (kind === "b" ? ${THROWS} : 1)`,
      '"b"',
      LEFT_OUT,
    ],
    [
      "an optional class or instance",
      `(kind?: Box | typeof Box) => (kind instanceof Box ? ${THROWS} : 1)`,
      "new model.Box()",
      `Box := new Box(); ${LEFT_OUT}`,
    ],
    [
      "an optional class",
      `(kind?: typeof Box) => (kind === undefined ? ${THROWS} : 1)`,
      "",
      LEFT_OUT,
    ],
    [
      "a field that holds the class or an instance",
      `(options: { kind: Box | typeof Box }) => (options.kind instanceof Box ? ${THROWS} : 1)`,
      "{ kind: new model.Box() }",
      `Box := new Box(); ${LEFT_OUT}`,
    ],
    [
      "an optional field that holds the class",
      `(options: { kind?: typeof Box }) => (options.kind === undefined ? ${THROWS} : 1)`,
      "{}",
      LEFT_OUT,
    ],
    [
      "an object without the class",
      `(options: { make: typeof Box } | { size: 1 | 2 }) => ("size" in options && options.size === 2 ? ${THROWS} : 1)`,
      "{ size: 2 }",
      LEFT_OUT,
    ],
    [
      "an object that a field tells from the one with the class",
      `(options: { kind: "a"; make: typeof Box } | { kind: "b"; size: 1 }) => (options.kind === "b" ? ${THROWS} : 1)`,
      '{ kind: "b", size: 1 }',
      LEFT_OUT,
    ],
    [
      "an array of the class or an instance",
      `(kinds: (Box | typeof Box)[]) => (kinds[1] instanceof Box ? ${THROWS} : 1)`,
      "[new model.Box(), new model.Box()]",
      `Box := new Box(); ${LEFT_OUT}; arrays up to length 3`,
    ],
    [
      "an array of the class",
      `(kinds: (typeof Box)[]) => (kinds.length === 0 ? ${THROWS} : 1)`,
      "[]",
      `${LEFT_OUT}; arrays up to length 3`,
    ],
    [
      "a set of the class",
      `(kinds: Set<typeof Box>) => (kinds.size === 0 ? ${THROWS} : 1)`,
      "new Set()",
      LEFT_OUT,
    ],
    [
      "a map to the class",
      `(kinds: Map<"a", typeof Box>) => (kinds.size === 0 ? ${THROWS} : 1)`,
      "new Map()",
      LEFT_OUT,
    ],
    [
      "an object with string keys and the class",
      `(kinds: Record<string, typeof Box>) => (Object.keys(kinds).length === 0 ? ${THROWS} : 1)`,
      "{}",
      `${LEFT_OUT}; string keys as {"", "a", "b"}`,
    ],
  ])("leaves out only the class for %s", (_name, body, argument, note) => {
    const fault = "TypeError: Cannot read properties of undefined (reading 'x')";
    const run = runCalls(`${BOX}export const check = ${body};\n`, `model.check(${argument});`);
    expect(run.node.stderr).toContain(fault);
    expect(run.checked.stdout + run.checked.stderr).toContain(
      `tla-ts calls check only with ${note}\n`,
    );
    expect(run.checked.stdout).toContain(`check throws: ${fault}`);
    expect(run.checked.status).toBe(10);
  });

  it.each([
    [
      "the class or an instance",
      '(kind: Box | typeof Box) => ("value" in kind ? kind.value : new kind().value)',
      "model.check(model.Box);\nmodel.check(new model.Box());",
      `Box := new Box(); ${LEFT_OUT}`,
    ],
    [
      "an optional class",
      "(kind?: typeof Box) => (kind === undefined ? 0 : new kind().value)",
      "model.check(model.Box);\nmodel.check();",
      LEFT_OUT,
    ],
    [
      "an array of the class",
      "(kinds: (typeof Box)[]) => kinds.map((kind) => new kind().value)",
      "model.check([model.Box]);\nmodel.check([]);",
      `${LEFT_OUT}; arrays up to length 3`,
    ],
  ])("passes no instance as the class for %s", (_name, body, call, note) => {
    const run = runCalls(`${BOX}export const check = ${body};\n`, call);
    expect(run.node.status, run.node.stderr).toBe(0);
    expect(run.checked.stdout + run.checked.stderr).toContain(
      `tla-ts calls check only with ${note}\n`,
    );
    expect(run.checked.stdout).toContain("No error has been found");
    expect(run.checked.status).toBe(0);
  });

  it.each([
    [
      "a law",
      "export const law = TLA.forall((kind: Box | typeof Box) => !(kind instanceof Box));\n",
      "law",
      "Invariant law is violated",
    ],
    [
      "a contract",
      "export const check = (kind: Box | typeof Box) => (kind instanceof Box ? 1 : 2);\nTLA.contract(check, ({ exit }) => exit.ok && exit.value === 2);\n",
      "checkContract",
      "Invariant checkContract is violated",
    ],
    [
      "a step",
      "let seen = 0;\nexport const see = (kind: Box | typeof Box) => {\n  seen = kind instanceof Box ? 1 : 2;\n};\nexport const isUnseen = () => seen !== 1;\n",
      "see",
      "Invariant isUnseen is violated",
    ],
  ])("names the class that it leaves out of %s", (_name, body, name, violation) => {
    const run = runCalls(`import { TLA } from "tla";\n${BOX}${body}`, "");
    expect(run.checked.stdout + run.checked.stderr).toContain(
      `tla-ts calls ${name} only with Box := new Box(); ${LEFT_OUT}\n`,
    );
    expect(run.checked.stdout).toContain(violation);
    expect(run.checked.status).toBe(12);
  });

  it("names the function that it doesn't call where the class itself would make it throw", () => {
    const run = runCalls(
      `export class Box {\n  static size: number | undefined = undefined;\n  value = 1;\n}\nexport const check = (kind: typeof Box) =>\n  kind.size === undefined && "size" in kind ? (undefined as any).x : 1;\n`,
      "model.check(model.Box);",
    );
    expect(run.node.stderr).toContain(
      "TypeError: Cannot read properties of undefined (reading 'x')",
    );
    expect(run.checked.stdout + run.checked.stderr).toContain(
      `tla-ts calls no check: its parameter kind is ${NO_CLASS}`,
    );
    expect(run.checked.status).toBe(75);
  });

  it("passes no member of an enum for the enum itself", () => {
    const run = runCalls(
      "export enum Kind {\n  Small = 1,\n  Large = 2,\n}\nexport const getKind = (): Kind => Kind.Small;\nexport const check = (kind: typeof Kind) => kind.Small.toFixed();\n",
      "",
    );
    expect(run.checked.stdout + run.checked.stderr).toContain(
      "tla-ts calls no check: its parameter kind takes values it can't list: typeof Kind isn't finite",
    );
    expect(run.checked.stdout).not.toContain("check throws");
  });

  it.each([
    [
      "an instance, and not the class that a function returns",
      `${BOX}export const getKind = () => Box;\nexport const check = (box: Box) => box.value.toFixed();\n`,
      "tla-ts calls check with Box := new Box()\n",
    ],
    [
      "an instance of a class that extends it",
      `class Box {\n  value = 1;\n}\nexport class Small extends Box {}\nexport const check = (box: Box) => box.value.toFixed();\n`,
      "tla-ts calls check with Box := new Small()\n",
    ],
    [
      "an instance of the class that declares the private field",
      "export class Box {\n  private inner = 1;\n  read() {\n    return this.inner;\n  }\n}\nexport class Other {\n  private inner = 2;\n  read() {\n    return this.inner;\n  }\n}\nexport const check = (box: Box) => box.read().toFixed();\n",
      "tla-ts calls check with Box := new Box()\n",
    ],
    [
      "an object that a function with the name of its interface returns",
      "export interface Box {\n  value: 1 | 2;\n  next: () => 1;\n}\nexport function Box(): Box {\n  return { value: 1, next: () => 1 };\n}\nexport const check = (box: Box) => box.next().toFixed();\n",
      "Box := Box()",
    ],
    [
      "an object of an interface, and not the namespace with its name",
      "export interface Box {\n  value: 1 | 2;\n  next: () => 1;\n}\nexport namespace Box {\n  export const size = 1;\n}\nexport const getKind = () => Box;\nexport const check = (box: Box) => box.next().toFixed();\n",
      "tla-ts calls check with methods as tables of no argument\n",
    ],
  ])("still passes %s", (_name, source, note) => {
    const run = runCalls(source, "");
    expect(run.checked.stdout + run.checked.stderr).toContain(note);
    expect(run.checked.stdout).toContain("No error has been found");
    expect(run.checked.status).toBe(0);
  });
});
