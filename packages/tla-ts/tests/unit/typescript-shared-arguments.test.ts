import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), `import { TLA } from "tla";\n${source}`);
  const result = runCli(directory, ["model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

describe("a function that gets one object as two arguments", () => {
  it.each([
    [
      "compares them",
      "compareWithSame([id |-> 0])",
      `interface Key { id: 0 | 1 }
let last = 0;
export const compare = (left: Key, right: Key) => { last = left === right ? 2 : 1; };
TLA.invariant(() => last !== 2);`,
    ],
    [
      "writes to one and reads the other",
      "copyWithSame([value |-> 0])",
      `interface Box { value: 0 | 9 }
let wasKept = true;
export const copy = (from: Box, to: Box) => {
  const before = from.value;
  to.value = 9;
  wasKept = from.value === before;
};
TLA.invariant(() => wasKept);`,
    ],
    [
      "moves the elements of one array to the other",
      "moveWithSame(<<0>>)",
      `let wasLost = false;
export const move = (from: 0[], to: 0[]) => {
  const total = from.length + to.length;
  to.push(...from);
  from.length = 0;
  wasLost = to.length !== total;
};
TLA.invariant(() => !wasLost);`,
    ],
    [
      "takes a subtype second, and a number",
      'meetWithSame([name |-> "a", age |-> 1],2)',
      `interface Animal { name: "a" }
interface Dog extends Animal { age: 1 }
let last = 0;
export const meet = (animal: Animal, dog: Dog, times: 1 | 2) => {
  last = animal === dog ? times : 0;
};
TLA.invariant(() => last !== 2);`,
    ],
    [
      "has an optional second parameter and a rest parameter",
      "compareWithSame([id |-> 0],<<>>)",
      `interface Key { id: 0 }
let last = 0;
export const compare = (left: Key, right?: Key, ...rest: 0[]) => {
  last = left === right ? 2 + rest.length : 1;
};
TLA.invariant(() => last !== 2);`,
    ],
    [
      "adds two functions to one Set",
      "listenWithSame",
      `const listeners = new Set<() => void>();
let wasLost = false;
export const listen = (first: () => void, second: () => void) => {
  listeners.clear();
  listeners.add(first);
  listeners.add(second);
  wasLost = listeners.size === 1;
  listeners.clear();
};
TLA.invariant(() => !wasLost);`,
    ],
    [
      "is a method that the file binds",
      "joinWithSame([id |-> 0])",
      `interface Key { id: 0 }
class Store {
  last = 0;
  join(left: Key, right: Key) { this.last = left === right ? 2 : 1; }
}
const store = new Store();
export const join = store.join.bind(store);
TLA.invariant(() => store.last !== 2);`,
    ],
    [
      "picks another argument from a Set",
      "compareWithSame",
      `interface Key { id: 0 }
const known = new Set(["zebra-7"]);
let last = 0;
export const compare = (name: string, left: Key, right: Key) => {
  if (!known.has(name)) return;
  last = left === right ? 2 : 1;
};
TLA.invariant(() => last !== 2);`,
    ],
  ])("breaks an invariant when it %s", (_title, step, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain(`State 2: <${step}`);
    expect(result.status).toBe(12);
  });

  it("breaks its contract", () => {
    const result = checkProgram(`interface Account { balance: 0 | 1 }
export const transfer = (from: Account, to: Account) => {
  to.balance = 1;
  from.balance = 0;
};
TLA.contract(transfer, ({ args, exit }) => exit.ok && args[1].balance === 1);`);
    expect(result.output).toContain("Error: Invariant transferContract is violated");
    expect(result.status).toBe(12);
  });

  it("throws an error that the trace names by the function", () => {
    const result = checkProgram(`interface Key { id: 0 }
const names = new Map<Key, { text: string }>();
export const read = (left: Key, right: Key) => (left === right ? names.get(left)!.text : "");
TLA.invariant(() => names.size === 0);`);
    expect(result.output).toContain(
      "read throws: TypeError: Cannot read properties of undefined (reading 'text')",
    );
    expect(result.status).toBe(14);
  });

  it("keeps a right contract of a function that changes the module's state", () => {
    const result = checkProgram(`interface Account { balance: number }
let count = 0;
export const transfer = (from: Account, to: Account, amount: 1 | 2) => {
  count = 1;
  if (from === to) return 0;
  from.balance -= amount;
  to.balance += amount;
  return amount;
};
TLA.contract(transfer, ({ args, exit }) =>
  exit.ok && exit.value === (args[0] === args[1] ? 0 : args[2]));`);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "only reads numbers from them",
      `interface Point { x: 0 | 1 }
let isLeft = false;
export const compare = (left: Point, right: Point) => { isLeft = left.x < right.x; };
TLA.invariant(() => isLeft || !isLeft);`,
      "9 states generated, 2 distinct states found",
    ],
    [
      "only calls them",
      `let total = 0;
export const add = (left: () => 0 | 1, right: () => 0 | 1) => { total = left() + right(); };
TLA.invariant(() => total < 3);`,
      "13 states generated, 3 distinct states found",
    ],
    [
      "compares one with null and calls the other",
      `let total = 0;
export const add = (left: () => 0 | 1, right: () => 0 | 1) => {
  total = left === null ? 3 : right();
};
TLA.invariant(() => total < 3);`,
      "9 states generated, 2 distinct states found",
    ],
  ])("isn't called when it %s", (_title, source, states) => {
    const result = checkProgram(source);
    expect(result.output).toContain(states);
    expect(result.output).not.toContain("WithSame");
    expect(result.status).toBe(0);
  });

  it.each([
    ["a module without state", "left === right", "export const add = (left: 0 | 1) => left + 1;"],
    [
      "a module with state",
      "left === right",
      "let count: 0 | 1 = 0;\nexport const flip = () => { count = count === 0 ? 1 : 0; };",
    ],
    [
      "a module whose state it reads",
      "left === right && count === 0",
      "let count: 0 | 1 = 0;\nexport const flip = () => { count = count === 0 ? 1 : 0; };",
    ],
  ])("gets one line when its parameter takes no value, in %s", (_title, result, source) => {
    const checked = checkProgram(`export class Lock {
  code: string;
  constructor(code: string) {
    this.code = code;
    throw new Error("no lock");
  }
}
export const isSame = (left: Lock, right: Lock) => ${result};
${source}`);
    expect(checked.output.match(/tla-ts calls no isSame/g)).toHaveLength(1);
    expect(checked.output).toContain("tla-ts checks 1 of the 2 functions that model.ts exports");
    expect(checked.status).toBe(0);
  });

  it.each([
    [
      "the export has no name",
      `export default (left: Key, right: Key) => { last = left === right ? 2 : 1; };
TLA.invariant(() => last !== 2);`,
      "tla-ts doesn't call default with one object as both left and right: the export has no name in the file\n",
    ],
    [
      "the function picks one of them from the state",
      `const keys = new Set<Key>([{ id: 1 }]);
export const compare = (left: Key, right: Key) => {
  if (!keys.has(left)) return;
  last = left === right ? 2 : 1;
};
TLA.invariant(() => last !== 2);`,
      "tla-ts doesn't call compare with one object as both left and right: the function chooses left from the state\n",
    ],
    [
      "the file doesn't export the function of a contract",
      `const compare = (left: Key, right: Key) => left !== right;
export const start = () => { last = compare({ id: 0 }, { id: 0 }) ? 1 : 0; };
TLA.contract(compare, ({ exit }) => exit.ok && exit.value);`,
      "tla-ts doesn't check the contract of compare with one object as both left and right: it tries that only for a function that the file itself exports\n",
    ],
  ])("gets a line when %s", (_title, source, line) => {
    const result = checkProgram(`interface Key { id: 0 | 1 }
let last = 0;
${source}`);
    expect(result.output).toContain(line);
    expect(result.status).toBe(0);
  });
});
