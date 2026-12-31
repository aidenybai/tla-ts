import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const checkProgram = (source: string, internal = "") => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "internal.ts"), internal);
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
      "declares this and only writes to its last parameter",
      "copyWithSame([value |-> 0])",
      `interface Box { value: 0 | 9 }
let wasKept = true;
export function copy(this: void, from: Box, to: Box) {
  const before = from.value;
  to.value = 9;
  wasKept = from.value === before;
}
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
      "is generic",
      "compareWithSame([id |-> 0])",
      `interface Key { id: 0 | 1 }
let last = 0;
export const compare = <Value extends Key>(left: Value, right: Value) => {
  last = left === right ? 2 : 1;
};
TLA.invariant(() => last !== 2);`,
    ],
    [
      "is a method of a generic class",
      "Box_compareWithSame",
      `interface Key { id: 0 | 1 }
let last = 0;
export class Box<Value extends Key> {
  compare(left: Value, right: Value) { last = left === right ? 2 : 1; }
}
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
  ])("gets a line when %s", (_title, source, line) => {
    const result = checkProgram(`interface Key { id: 0 | 1 }
let last = 0;
${source}`);
    expect(result.output).toContain(line);
    expect(result.status).toBe(0);
  });
});

describe("a law or a private contract that gets one object as two arguments", () => {
  it.each([
    [
      "a law that compares two objects",
      "isRight",
      "<<[id |-> 0], [id |-> 0]>>",
      `interface Key { id: 0 | 1 }
export const isRight = TLA.forall((left: Key, right: Key) => left !== right);`,
    ],
    [
      "a law that compares two arrays",
      "isRight",
      "<<<<>>, <<>>>>",
      `export const isRight = TLA.forall((left: (0 | 1)[], right: (0 | 1)[]) => left !== right);`,
    ],
    [
      "a law that calls a function which writes to both",
      "isRight",
      "<<[id |-> 0], [id |-> 0]>>",
      `interface Key { id: 0 | 1 | 2 }
const write = (left: Key, right: Key) => {
  left.id = 1;
  right.id = 2;
  return left.id;
};
export const isRight = TLA.forall((left: Key, right: Key) => write(left, right) === 1);`,
    ],
    [
      "a contract of a function that the file doesn't export",
      "isOtherContract",
      "<<[id |-> 0], [id |-> 0]>>",
      `interface Key { id: 0 | 1 }
const isOther = (left: Key, right: Key) => left !== right;
export const start = () => isOther({ id: 0 }, { id: 0 });
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
    [
      "a law that only its first and third argument break",
      "isRight",
      "<<[id |-> 0], [id |-> 1], [id |-> 0]>>",
      `interface Key { id: 0 | 1 }
export const isRight = TLA.forall(
  (left: Key, middle: Key, right: Key) => left !== right || middle.id === 0,
);`,
    ],
    [
      "a private contract that only its first and third argument break",
      "isOtherContract",
      "<<[id |-> 0], 1, [id |-> 0]>>",
      `interface Key { id: 0 | 1 }
const isOther = (left: Key, middle: 0 | 1, right: Key) => left !== right || middle === 0;
export const start = () => isOther({ id: 0 }, 0, { id: 0 });
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
    [
      "a law that takes a subtype last",
      "isRight",
      '<<[name |-> "a", age |-> 1], 1, [name |-> "a", age |-> 1]>>',
      `interface Animal { name: "a" }
interface Dog extends Animal { age: 1 }
export const isRight = TLA.forall(
  (left: Animal, step: 0 | 1, right: Dog) => left !== right || step === 0,
);`,
    ],
    [
      "a law that takes an intersection of two interfaces",
      "isRight",
      '<<[id |-> 0, name |-> "a"], [id |-> 0, name |-> "a"]>>',
      `interface Key { id: 0 | 1 }
interface Named { name: "a" | "b" }
export const isRight = TLA.forall((left: Key & Named, right: Key & Named) => left !== right);`,
    ],
    [
      "a private contract of a function that takes an intersection",
      "isOtherContract",
      '<<[id |-> 0, name |-> "a"], [id |-> 0, name |-> "a"]>>',
      `interface Key { id: 0 | 1 }
interface Named { name: "a" }
type Full = Key & Named;
const isOther = (left: Full, right: Full) => left !== right;
export const start = () => isOther({ id: 0, name: "a" }, { id: 0, name: "a" });
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
    [
      "a private contract of a function that looks its argument up first",
      "isOtherContract",
      "<<[id |-> 0], [id |-> 0]>>",
      `interface Key { id: 0 | 1 }
const keys = new Set<Key>();
export const clear = () => { keys.clear(); };
const isOther = (left: Key, right: Key) => {
  if (!keys.has(left)) return left !== right;
  return true;
};
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
  ])("breaks %s", (_title, name, values, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain(`[ function |-> "${name}",
  arguments |-> ${values},
  oneObject |-> "left and right" ]`);
    expect(result.output).toContain(`Error: Invariant ${name} is violated`);
    expect(result.status).toBe(12);
  });

  it("breaks the contract of a generic function whose type holds only objects", () => {
    const result = checkProgram(`interface Key { id: 0 | 1 }
const isOther = <Value extends Key>(left: Value, right: Value) => left !== right;
export const start = () => isOther({ id: 0 }, { id: 0 });
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`);
    expect(result.output).toContain("Error: Invariant isOtherContract is violated");
    expect(result.status).toBe(12);
  });

  const GENERIC_PARAMETERS = [
    ["Partial<Item>", "<Item extends Key>(left: Partial<Item>, right: Partial<Item>)"],
    ["an intersection with Item", "<Item>(left: Item & Key, right: Item & Key)"],
    ["Pick<Item>", '<Item extends Key>(left: Pick<Item, "id">, right: Pick<Item, "id">)'],
  ];

  it.each(GENERIC_PARAMETERS)(
    "keeps a right contract of a generic function that takes %s",
    (_title, parameters) => {
      const result = checkProgram(`interface Key { id: 0 | 1 }
export const isSame = ${parameters} => left === right;
TLA.contract(isSame, ({ exit }) => exit.ok);`);
      expect(result.output).toContain("No error has been found");
      expect(result.output).not.toContain("one object");
      expect(result.status).toBe(0);
    },
  );

  it.each(GENERIC_PARAMETERS)(
    "breaks the contract of a generic function that takes %s",
    (_title, parameters) => {
      const result = checkProgram(`interface Key { id: 0 | 1 }
export const isSame = ${parameters} => left === right;
TLA.contract(isSame, ({ exit }) => exit.ok && !exit.value);`);
      expect(result.output).toContain("Error: Invariant isSameContract is violated");
      expect(result.output).toContain('oneObject |-> "left and right"');
      expect(result.status).toBe(12);
    },
  );

  it("breaks the contract of a generic function that looks its argument up first", () => {
    const result = checkProgram(`interface Key { id: 0 | 1 }
const keys = new Set<object>();
export const clear = () => { keys.clear(); };
export const isSame = <Item extends Key>(left: Partial<Item>, right: Partial<Item>) => {
  if (!keys.has(left)) return left === right;
  return false;
};
TLA.contract(isSame, ({ exit }) => exit.ok && !exit.value);`);
    expect(result.output).toContain("Error: Invariant isSameContract is violated");
    expect(result.status).toBe(12);
  });

  it("gets a line when a rest parameter of a generic function has values that it can't list", () => {
    const result = checkProgram(`interface Key { id: 0 | 1 }
export const isSame = <Item extends Key>(
  left: Partial<Item>, right: Partial<Item>, ...rest: Partial<Item>[]) =>
  left === right && rest.length < 9;
TLA.contract(isSame, ({ exit }) => exit.ok);`);
    expect(result.output).toContain(
      "tla-ts doesn't call isSameContract with one object as both left and right: it can't choose every value of rest\n",
    );
    expect(result.status).toBe(0);
  });

  it("breaks the contract of a function that waits in a service", () => {
    const directory = copyFixtures("service");
    mkdirSync(join(directory, "keys"));
    writeFileSync(
      join(directory, "keys", "api.ts"),
      `import { TLA } from "tla";
import { setTimeout } from "node:timers/promises";
interface Key { id: 0 | 1 }
let wasSame = false;
export const compare = async (left: Key, right: Key) => {
  wasSame = left === right;
  await setTimeout(1);
};
TLA.contract(compare, () => !wasSame);`,
    );
    const result = runCli(directory, ["keys"]);
    expect(result.stdout).toContain('oneObject |-> "left and right"');
    expect(result.stdout).toContain("Error: Invariant api.compareContract is violated");
    expect(result.status).toBe(12);
  });

  it.each([
    [
      "TLA.contract itself takes",
      "",
      "(left: Key, right: Key) => left !== right",
      "contractAt3Contract",
    ],
    [
      "a property holds",
      "const keys = { isOther(left: Key, right: Key) { return left !== right; } };",
      "keys.isOther",
      "contractAt3Contract",
    ],
  ])("breaks the contract of a function that %s", (_title, declared, subject, name) => {
    const result = checkProgram(`interface Key { id: 0 | 1 } ${declared}
TLA.contract(${subject}, ({ exit }) => exit.ok && exit.value);`);
    expect(result.output).toContain(`Error: Invariant ${name} is violated`);
    expect(result.status).toBe(12);
  });

  it.each([
    [
      "in a module without state",
      `export const isRight = TLA.forall((left: Key, right: Key) => left.id + right.id < 3);`,
      "0 states generated, 0 distinct states found",
    ],
    [
      "in a module with state",
      `let count: 0 | 1 = 0;
export const flip = () => { count = count === 0 ? 1 : 0; };
export const isRight = TLA.forall((left: Key, right: Key) => left.id + right.id + count < 4);`,
      "3 states generated, 2 distinct states found",
    ],
    [
      "that only reads numbers from three objects",
      `export const isRight = TLA.forall(
  (first: Key, second: Key, third: Key) => first.id + second.id + third.id < 4);`,
      "0 states generated, 0 distinct states found",
    ],
    [
      "that excludes one object",
      `let count: 0 | 1 = 0;
export const flip = () => { count = count === 0 ? 1 : 0; };
export const isRight = TLA.forall((left: Key, right: Key) => left === right || count < 2);`,
      "3 states generated, 2 distinct states found",
    ],
  ])("keeps a right law %s", (_title, source, states) => {
    const result = checkProgram(`interface Key { id: 0 | 1 }\n${source}`);
    expect(result.output).toContain(states);
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it("tries no more calls for a function that compares strings with a brand", () => {
    const result = checkProgram(`type Id = "a" & { readonly brand: "id" };
let last = 0;
export class Key { id = "a" as Id; }
export const compareIds = (left: Key, right: Key) => { last = left.id === right.id ? 2 : 1; };`);
    expect(result.output).toContain("3 states generated, 2 distinct states found");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "the values are listed as new objects",
      `export const isRight = TLA.forall(
  TLA.values({ id: 0 }, { id: 1 }), (left, right) => left !== right);`,
      "tla-ts doesn't check isRight with one object as both left and right: each parameter gets its own objects from the values that TLA.forall lists\n",
    ],
    [
      "the values are listed as new objects of the type object",
      `export const isRight = TLA.forall(
  TLA.values({ id: 0 } as object, { id: 1 } as object), (left, right) => left !== right);`,
      "tla-ts doesn't check isRight with one object as both left and right: each parameter gets its own objects from the values that TLA.forall lists\n",
    ],
    [
      "a law that assumes something lists the values as new objects",
      `export const isRight = TLA.forall([{ id: 0 }], (left, right) => {
  TLA.assume(left.id === right.id);
  return left !== right;
});`,
      "tla-ts doesn't check isRight with one object as both left and right: each parameter gets its own objects from the values that TLA.forall lists\n",
    ],
    [
      "a rule lists the values as new objects",
      `let count: 0 | 1 = 0;
export const flip = () => { count = count === 0 ? 1 : 0; };
export const isRight = TLA.invariant(() =>
  TLA.forall([{ id: 0 }], (left, right) => left !== right));`,
      "tla-ts doesn't check isRight with one object as both left and right: each parameter gets its own objects from the values that TLA.forall lists\n",
    ],
    [
      "one object would need the fields of two types",
      `interface Named { name: "a" }
interface Aged { age: 1 }
export const isRight = TLA.forall((named: Named, aged: Aged) => (named as object) !== aged);`,
      "tla-ts doesn't try one object as both of the values named here: isRight (named and aged)\n",
    ],
    [
      "a function that it calls compares objects of two types",
      `interface Named { name: "a" }
interface Aged { age: 1 }
const isOther = (named: object, aged: object) => named !== aged;
export const isRight = TLA.forall((named: Named, aged: Aged) => isOther(named, aged));`,
      "tla-ts doesn't try one object as both of the values named here: isRight (named and aged)\n",
    ],
    [
      "it takes three objects",
      `interface Key { id: 0 | 1 }
export const isRight = TLA.forall(
  (first: Key, second: Key, third: Key) => first !== second || second !== third);`,
      "tla-ts checks isRight with one object as two arguments, but not as three, and not with two such pairs\n",
    ],
  ])("gets a line when %s", (_title, source, line) => {
    const result = checkProgram(source);
    expect(result.output).toContain(line);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "no object fits both types",
      `interface Key { kind: "a" }
interface Other { kind: "b" }
export const isRight = TLA.forall((left: Key, right: Other) => (left as object) !== right);`,
    ],
    [
      "one is a function",
      `export const isRight = TLA.forall((left: 0[], right: () => 0) => (left as object) !== right);`,
    ],
    [
      "the values are strings with a brand",
      `type Id = ("a" | "b") & { readonly brand: "id" };
export const isRight = TLA.forall(
  TLA.values("a" as Id, "b" as Id), (left, right) => left === right || left !== right);`,
    ],
    [
      "a function only reads them",
      `export const add = (key: { id: 0 }, name: { text: 0 }) => key.id + name.text;`,
    ],
  ])("gets no line when %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it.each(["TLA.values(key)", "TLA.values(keys.first)", "[key]", "list"])(
    "breaks a law that lists the module's own object as %s",
    (values) => {
      const result = checkProgram(`const key = { id: 0 };
const keys = { first: key };
const list = [key];
export const isRight = TLA.forall(${values}, (left, right) => left !== right);`);
      expect(result.output).not.toContain("one object");
      expect(result.output).toContain("Error: Invariant isRight is violated");
      expect(result.status).toBe(12);
    },
  );
});

it("gets no line for a private contract that looks its argument up first", () => {
  const result = checkProgram(`interface Key { id: 0 | 1 }
const keys = new Set<Key>([{ id: 1 }]);
const isOther = (left: Key, right: Key) => {
  if (!keys.has(left)) return;
  return left !== right;
};
export const start = () => isOther({ id: 0 }, { id: 0 });
TLA.contract(isOther, ({ exit }) => exit.ok);`);
  expect(result.output).not.toContain("one object");
  expect(result.status).toBe(0);
});

it("breaks the contract of a generic function that looks up a value it can't list", () => {
  const result = checkProgram(`interface Key { id: 0 | 1 }
const ids = new Set<unknown>([0]);
export const clear = () => { ids.clear(); };
export const compare = <Item extends Key>(left: Key, right: Key, id: Item["id"]) => {
  if (!ids.has(id)) return;
  return left === right ? 1 : 0;
};
TLA.contract(compare, ({ exit }) => exit.ok && exit.value !== 1);`);
  expect(result.output).toContain("Error: Invariant compareContract is violated");
  expect(result.output).toContain('oneObject |-> "left and right"');
  expect(result.status).toBe(12);
});

describe("a contract of a method that can take its own object", () => {
  it("gets a line when the method compares the two", () => {
    const result = checkProgram(`export class Key {
  id: 0 | 1 = 0;
  isOther(other: Key) { return this === other ? 0 : 1; }
}
TLA.contract(Key.prototype.isOther, ({ exit }) => exit.ok && exit.value === 1);`);
    expect(result.output).toContain(
      "tla-ts doesn't try one object as both of the values named here: Key_isOtherContract (this and other)\n",
    );
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "the method only reads numbers",
      `export class Key {
  id: 0 | 1 = 0;
  add(other: Key) { return this.id + other.id; }
}
TLA.contract(Key.prototype.add, ({ exit }) => exit.ok && exit.value < 3);`,
    ],
    [
      "the method takes another type",
      `interface Name { text: "a" }
export class Key {
  id: 0 | 1 = 0;
  isOther(other: Name) { return (this as object) === other ? 0 : 1; }
}
TLA.contract(Key.prototype.isOther, ({ exit }) => exit.ok && exit.value === 1);`,
    ],
  ])("gets no line when %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("tla-ts checks these contracts of methods");
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });
});

const UNSHARED_CALL_LINE =
  "tla-ts doesn't call these functions with one object as both of the values named here: ";
const KEY_TYPES = `interface Key { id: 0 }
interface Named { name: "a" }
let wasSame = false;
TLA.invariant(() => !wasSame);
`;
const SIZE_TYPES = `interface Left { size: 0 | 1; list: 0[]; left: 0 }
interface Right { size: 0 | 1; list: 0[]; right: 0 }
let hasChanged = false;
TLA.invariant(() => !hasChanged);
`;

describe("a function that gets no object as both of two values", () => {
  it.each([
    [
      "it compares two types that one object can fit",
      `${KEY_TYPES}export const compare = (key: Key, named: Named) => {
  if ((key as object) === named) wasSame = true;
};`,
      "compare (key and named)",
    ],
    [
      "it returns whether they are one object",
      `export const isSame = (key: { id: 0 }, name: { text: 0 }) => (key as object) === name;`,
      "isSame (key and name)",
    ],
    [
      "it compares the second value with the first",
      `${KEY_TYPES}export const compare = (key: Key, named: Named) => {
  if ((named as object) !== key) return;
  wasSame = true;
};`,
      "compare (key and named)",
    ],
    [
      "it compares them with Object.is",
      `${KEY_TYPES}export const compare = (key: Key, named: Named) => { wasSame ||= Object.is(key, named); };`,
      "compare (key and named)",
    ],
    [
      "it writes to the first value",
      `${SIZE_TYPES}export const grow = (left: Left, right: Right) => {
  const before = right.size;
  left.size = 1;
  if (right.size !== before) hasChanged = true;
};`,
      "grow (left and right)",
    ],
    [
      "it writes to the second value",
      `${SIZE_TYPES}export const grow = (left: Left, right: Right) => {
  const before = left.size;
  right.size = 1;
  if (left.size !== before) hasChanged = true;
};`,
      "grow (left and right)",
    ],
    [
      "it adds to a list in the first value",
      `${SIZE_TYPES}export const append = (left: Left, right: Right) => {
  const before = right.list.length;
  left.list.push(0);
  if (right.list.length !== before) hasChanged = true;
};`,
      "append (left and right)",
    ],
    [
      "a call of dual builds it",
      `${KEY_TYPES}const dual = <Body>(arity: number, body: Body) => body;
export const compare: (key: Key, named: Named) => void = dual(2, (key: Key, named: Named) => {
  if ((key as object) === named) wasSame = true;
});`,
      "compare (key and named)",
    ],
    [
      "it is another name of a function that compares them",
      `${KEY_TYPES}const compareBoth = (key: Key, named: Named) => {
  if ((key as object) === named) wasSame = true;
};
export const compare: (key: Key, named: Named) => void = compareBoth;`,
      "compare (key and named)",
    ],
  ])("gets a line when %s", (_title, source, names) => {
    const result = checkProgram(source);
    expect(result.output).toContain(`${UNSHARED_CALL_LINE}${names}\n`);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "no object fits both types",
      `${KEY_TYPES}export const compare = (
  key: { kind: "a"; id: 0 | 1 }, named: { kind: "b"; id: 0 | 1 }) => {
  if ((key as object) === named) wasSame = true;
};`,
    ],
    [
      "it only reads both values",
      `${SIZE_TYPES}export const read = (left: Left, right: Right) => {
  if (left.size + right.size > 2) hasChanged = true;
};`,
    ],
    [
      "it gives a parameter a new value",
      `${SIZE_TYPES}export const replace = (left: Left, right: Right) => {
  const before = right.size;
  left = { size: 1, list: [], left: 0 };
  if (right.size !== before || left.size !== 1) hasChanged = true;
};`,
    ],
    [
      "it calls an add method that is no collection's",
      `interface Left { counter: { add(): 0 | 1 }; left: 0 }
interface Right { size: 0 | 1; right: 0 }
let sum = 0;
export const total = (left: Left, right: Right) => { sum = left.counter.add() + right.size; };
TLA.invariant(() => sum < 3);`,
    ],
    [
      "it only searches a list",
      `${SIZE_TYPES}export const search = (left: Left, right: Right) => {
  if (left.list.includes(0) && right.list.length > 3) hasChanged = true;
};`,
    ],
    [
      "it takes one of the two without comparing them",
      `${SIZE_TYPES}export const choose = (left: Left, right: Right) => {
  if ((left && right).size > 1) hasChanged = true;
};`,
    ],
  ])("gets no line when %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("No error has been found");
    expect(result.output).not.toContain("tla-ts calls no");
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it.each([
    [`import * as internal from "./internal.ts";`, "internal.isSame"],
    [`import { isSame } from "./internal.ts";`, "isSame"],
    [`import { isSame as isEqual } from "./internal.ts";`, "dual(2, isEqual)"],
    [`import * as internal from "./internal.ts";`, "internal.isSameDual"],
  ])("gets a line when another module compares them: %s %s", (imported, value) => {
    const result = checkProgram(
      `${imported}
interface Key { id: 0 }
interface Named { name: "a" }
const dual = <Body>(arity: number, body: Body) => body;
export const compare: (key: Key, named: Named) => boolean = ${value};`,
      `const dual = <Body>(arity: number, body: Body) => body;
export const isSame = (key: object, named: object) => key === named;
export const isSameDual = dual(2, (key: object, named: object) => key === named);`,
    );
    expect(result.output).toContain(`${UNSHARED_CALL_LINE}compare (key and named)\n`);
    expect(result.status).toBe(0);
  });

  it("gets no line when only a function that it calls writes to a value", () => {
    const result = checkProgram(`${SIZE_TYPES}const setSize = (left: Left) => { left.size = 1; };
export const grow = (left: Left, right: Right) => {
  const before = right.size;
  setSize(left);
  if (right.size !== before) hasChanged = true;
};`);
    expect(result.output).not.toContain("tla-ts calls no");
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it("gets a line next to the line of a law", () => {
    const result = checkProgram(`${KEY_TYPES}export const compare = (key: Key, named: Named) => {
  if ((key as object) === named) wasSame = true;
};
export const isRight = TLA.forall((key: Key, named: Named) => (key as object) !== named);`);
    expect(result.output).toContain(
      "tla-ts doesn't try one object as both of the values named here: isRight (key and named)\n",
    );
    expect(result.output).toContain(`${UNSHARED_CALL_LINE}compare (key and named)\n`);
    expect(result.status).toBe(0);
  });
});

describe("a method that doesn't get its own object", () => {
  it.each([
    [
      "it compares the two",
      `let wasSame = false;
export class Key {
  id: 0 | 1 = 0;
  compare(other: Key) { if (this === other) wasSame = true; }
}
TLA.invariant(() => !wasSame);`,
      "Key.compare (this and other)",
    ],
    [
      "it writes to its own object",
      `let hasChanged = false;
export class Key {
  id: 0 | 1 = 0;
  copy(other: Key) {
    const before = other.id;
    this.id = 1;
    if (other.id !== before) hasChanged = true;
  }
}
TLA.invariant(() => !hasChanged);`,
      "Key.copy (this and other)",
    ],
  ])("gets a line when %s", (_title, source, names) => {
    const result = checkProgram(source);
    expect(result.output).toContain(`${UNSHARED_CALL_LINE}${names}\n`);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "it only reads numbers",
      `let sum = 0;
export class Key {
  id: 0 | 1 = 0;
  add(other: Key) { sum = this.id + other.id; }
}
TLA.invariant(() => sum < 3);`,
    ],
    [
      "it takes another type",
      `let wasSame = false;
export class Key {
  id: 0 | 1 = 0;
  compare(other: { text: "a" }) { if ((this as object) === other) wasSame = true; }
}
TLA.invariant(() => !wasSame);`,
    ],
    [
      "a function inside compares its own this",
      `let wasSame = false;
export class Key {
  id: 0 | 1 = 0;
  compare(other: Key) {
    const holder = { isSame(): boolean { return (this as object) === other; } };
    if (holder.isSame()) wasSame = true;
  }
}
TLA.invariant(() => !wasSame);`,
    ],
  ])("gets no line when %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("No error has been found");
    expect(result.output).not.toContain("tla-ts calls no");
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });
});

const NESTED_TYPES = `interface Key { id: 0 | 1 }
interface Box { inner: Key }
interface Pair { left: Key; right: Key }
interface Group { list: Key[]; extra: Key }
`;
const NESTED_LINE = "tla-ts doesn't try one object in two places inside the arguments of ";

describe("a law or a contract whose arguments can hold one object in two places", () => {
  it.each([
    [
      "a field of each of two arguments",
      `export const isRight = TLA.forall(
  (left: Box, right: Box) => left === right || left.inner !== right.inner);`,
    ],
    [
      "two fields of one argument",
      `export const isRight = TLA.forall((pair: Pair) => pair.left !== pair.right);`,
    ],
    [
      "two elements of a tuple",
      `export const isRight = TLA.forall((list: [Key, Key]) => list[0] !== list[1]);`,
    ],
    [
      "two elements of an array",
      `export const isRight = TLA.forall(
  (list: Key[]) => list.length < 2 || list[0] !== list[1]);`,
    ],
    [
      "a field and a whole argument",
      `export const isRight = TLA.forall((box: Box, key: Key) => box.inner !== key);`,
    ],
    [
      "a whole argument and a field",
      `export const isRight = TLA.forall((key: Key, box: Box) => box.inner !== key);`,
    ],
    [
      "a field that the law writes to",
      `export const isRight = TLA.forall((pair: Pair) => {
  pair.left.id = 0;
  pair.right.id = 1;
  return pair.left.id === 0;
});`,
    ],
    [
      "fields that a function three calls deep compares",
      `const isOther = (one: Key, other: Key) => one !== other;
function pass(one: Key, other: Key) { return isOther(one, other); }
const start = (pair: Pair) => pass(pair.left, pair.right);
export const isRight = TLA.forall((pair: Pair) => start(pair));`,
    ],
    [
      "a list that goes to a method called map of the program's own class",
      `class Mapper {
  map(pair: Pair) { return pair.left !== pair.right; }
}
const mapper = new Mapper();
export const isRight = TLA.forall((pair: Pair) => mapper.map(pair));`,
    ],
    [
      "fields that a function reads through arguments",
      `function isOther(pair: Pair) {
  const given = arguments[0] as Pair;
  return pair.left.id < 2 && given.left !== given.right;
}
export const isRight = TLA.forall((pair: Pair) => isOther(pair));`,
    ],
    [
      "fields that a function takes as a rest parameter",
      `const isOther = (...keys: Key[]) => keys[0] !== keys[1];
export const isRight = TLA.forall((pair: Pair) => isOther(pair.left, pair.right));`,
    ],
    [
      "a field that goes to a function with only a rest parameter",
      `const countAll = (...keys: Key[]) => keys.length;
export const isRight = TLA.forall((pair: Pair) => countAll(pair.left) === 1);`,
    ],
    [
      "fields that a closure compares",
      `export const isRight = TLA.forall((pair: Pair) => {
  const isOther = () => pair.left !== pair.right;
  return isOther();
});`,
    ],
    [
      "elements that a callback compares with a field",
      `export const isRight = TLA.forall(
  (group: Group) => !group.list.some((item) => item === group.extra));`,
    ],
    [
      "elements that a callback looks up",
      `export const isRight = TLA.forall((group: Group) =>
  group.list.every((item, index) => group.list.indexOf(item) === index));`,
    ],
    [
      "an element that a callback stores in a variable",
      `export const isRight = TLA.forall((group: Group) => {
  let found: Key | undefined;
  group.list.forEach((item) => { found = item; });
  return found !== group.extra;
});`,
    ],
    [
      "elements that a callback writes to",
      `export const isRight = TLA.forall((group: Group) => {
  const before = group.extra.id;
  group.list.forEach((item) => { item.id = 1; });
  return group.extra.id === before;
});`,
    ],
    [
      "a field that a closure writes to",
      `export const isRight = TLA.forall((pair: Pair) => {
  const before = pair.right.id;
  const write = () => { pair.left.id = 1; };
  write();
  return pair.right.id === before;
});`,
    ],
    [
      "fields that a returned closure compares",
      `const createCheck = (pair: Pair) => () => pair.left !== pair.right;
export const isRight = TLA.forall((pair: Pair) => createCheck(pair)());`,
    ],
    [
      "fields that a function stores",
      `const isOther = (pair: Pair) => {
  const held = pair;
  return held.left !== held.right;
};
export const isRight = TLA.forall((pair: Pair) => isOther(pair));`,
    ],
    [
      "fields that the law takes apart",
      `export const isRight = TLA.forall(({ left, right }: Pair) => left !== right);`,
    ],
    [
      "fields that go to a function after a spread argument",
      `const counts = [0, 1] as const;
const isLow = (first: number, second: number, pair: Pair) => pair.left.id + first + second < 9;
export const isRight = TLA.forall((pair: Pair) => isLow(...counts, pair));`,
    ],
    [
      "fields that go to a function declaration which the file replaces",
      `function isOther(pair: Pair) { return pair.left.id < 2; }
isOther = (pair: Pair) => pair.left !== pair.right;
export const isRight = TLA.forall((pair: Pair) => isOther(pair));`,
    ],
    [
      "fields that go to a function which the file replaces",
      `let isOther = (pair: Pair) => pair.left.id < 2;
isOther = (pair: Pair) => pair.left !== pair.right;
export const isRight = TLA.forall((pair: Pair) => isOther(pair));`,
    ],
  ])("gets a line for %s", (_title, source) => {
    const result = checkProgram(NESTED_TYPES + source);
    expect(result.output).toContain(`${NESTED_LINE}isRight\n`);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "a private contract",
      `const isOther = (pair: Pair) => pair.left !== pair.right;
export const start = () => isOther({ left: { id: 0 }, right: { id: 0 } });
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
    [
      "a contract of a method that takes a table",
      `export class Table {
  isOther(keys: Record<string, Key>) { return keys.a !== keys.b; }
}
TLA.contract(Table.prototype.isOther, ({ exit }) => exit.ok);`,
      "Table_",
    ],
    [
      "a contract of an exported function",
      `export const isOther = (pair: Pair) => pair.left !== pair.right;
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    ],
  ])("gets a line for %s that compares two fields", (_title, source, owner = "") => {
    const result = checkProgram(NESTED_TYPES + source);
    expect(result.output).toContain(`${NESTED_LINE}${owner}isOther`);
    expect(result.status).toBe(0);
  });

  it.each([
    ["reads two of its elements", "{ return keys[0] === keys[1]; }"],
    [
      "takes it apart",
      `{
  const [first, second] = keys;
  return first === second;
}`,
    ],
    [
      "loops over it",
      `{
  let last: Key | undefined;
  for (const key of keys) {
    if (key === last) return true;
    last = key;
  }
  return false;
}`,
    ],
    ["spreads it", "{ return new Set([...keys]).size < keys.length; }"],
    [
      "passes it to a function that tla-ts can't read",
      "{ return Array.from(keys).length < keys.length; }",
    ],
  ])("gets a line for a contract of a function with a rest parameter that %s", (_title, body) => {
    const result = checkProgram(`${NESTED_TYPES}export function check(...keys: Key[]) ${body}
TLA.contract(check, ({ exit }) => exit.ok);`);
    expect(result.output).toContain(`${NESTED_LINE}checkContract\n`);
    expect(result.status).toBe(0);
  });

  it("gets no line for a contract of a function that reads no element of its rest parameter", () => {
    const result = checkProgram(`${NESTED_TYPES}
export const check = (left: Key, right: Key, ...rest: Key[]) =>
  left === right && rest.length < 9;
TLA.contract(check, ({ exit }) => exit.ok);`);
    expect(result.output).not.toContain("in two places");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "isSorted reads number items",
      `const isSorted = (items: readonly (0 | 1)[]) =>
  items.every((item, index) => index === 0 || items[index - 1] <= item);
export const isRight = TLA.forall(
  (items: (0 | 1)[]) => isSorted(items) || items.length > 1);`,
    ],
    [
      "it only reads numbers of the fields",
      `export const isRight = TLA.forall((pair: Pair) => pair.left.id + pair.right.id < 3);`,
    ],
    [
      "a callback only reads a number of a field",
      `export const isRight = TLA.forall(
  (pair: Pair) => ([0, 1] as const).some((id) => pair.left.id === id));`,
    ],
    [
      "it only compares the whole arguments",
      `export const isRight = TLA.forall((left: Box, right: Box) => left === left && right === right);`,
    ],
    [
      "it compares a field with undefined",
      `export const isRight = TLA.forall(
  (pair: { left?: Key; right?: Key }) => pair.left === undefined || pair.left.id < 2);`,
    ],
    [
      "two functions call each other and only read numbers",
      `function isLow(pair: Pair, depth: number): boolean {
  return depth === 0 ? pair.left.id < 2 : isLower(pair, depth - 1);
}
function isLower(pair: Pair, depth: number): boolean {
  return depth === 0 ? pair.right.id < 2 : isLow(pair, depth - 1);
}
export const isRight = TLA.forall((pair: Pair) => isLow(pair, 3));`,
    ],
    [
      "no object fits both fields",
      `export const isRight = TLA.forall(
  (pair: { left: { kind: "a" }; right: { kind: "b" } }) => (pair.left as object) !== pair.right);`,
    ],
    [
      "the fields are strings with a brand",
      `type Id = "a" & { readonly brand: "id" };
export class Names { left = "a" as Id; right = "a" as Id; }
export const isRight = TLA.forall((names: Names) => Object.keys(names).length === 2);`,
    ],
    [
      "the fields are functions",
      `export const isRight = TLA.forall(
  (pair: { left: () => 0; right: () => 0 }) => Object.keys(pair).length === 2);`,
    ],
    [
      "a function names its parameter in its return type",
      `const isLow = (pair: Pair): pair is Pair => pair.left.id < 2;
export const isRight = TLA.forall((pair: Pair) => isLow(pair));`,
    ],
    [
      "a Map holds each key once",
      `export const isRight = TLA.forall((keys: Map<Key, 0>) => [...keys].length === keys.size);`,
    ],
    [
      "a Set holds each object once",
      `export const isRight = TLA.forall((keys: Set<Key>) => [...keys].length === keys.size);`,
    ],
    [
      "no law or contract takes them",
      `export const isSame = (pair: Pair) => pair.left === pair.right;`,
    ],
  ])("gets no line when %s", (_title, source) => {
    const result = checkProgram(NESTED_TYPES + source);
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "a law",
      255,
      "export const isRight = TLA.forall((nest: Nest<Key>) => (nest.next as object) !== nest);",
    ],
    [
      "a contract of a private function",
      255,
      `const isOther = (nest: Nest<Key>) => (nest.next as object) !== nest;
export const start = () => isOther({ value: { id: 0 } });
TLA.contract(isOther, ({ exit }) => exit.ok);`,
    ],
    [
      "a contract of a method",
      75,
      `export class Nests { isOther(nest: Nest<Key>) { return (nest.next as object) !== nest; } }
TLA.contract(Nests.prototype.isOther, ({ exit }) => exit.ok);`,
    ],
  ])("ends for %s whose type grows without end", (_title, status, source) => {
    const result = checkProgram(
      `${NESTED_TYPES}interface Nest<Value> { value: Value; next?: Nest<Value[]> }\n${source}`,
    );
    expect(result.output).toContain("its type nests more than 24 types");
    expect(result.status).toBe(status);
  });

  it("gets a line for a law whose type nests one generic type six times", () => {
    const result = checkProgram(`${NESTED_TYPES}interface Wrap<Value> { value: Value }
export const isRight = TLA.forall(
  (deep: Wrap<Wrap<Wrap<Wrap<Wrap<Wrap<Key>>>>>>) => (deep.value as object) !== deep);`);
    expect(result.output).toContain(`${NESTED_LINE}isRight\n`);
    expect(result.status).toBe(0);
  });

  it("gets no line for a large type that nests one generic type four times", () => {
    const parts = Array.from(
      { length: 40 },
      (_value, index) => `part${index}: { kind: "${index}"; inner: { kind: "inner${index}" } };`,
    );
    const result = checkProgram(`${NESTED_TYPES}interface Wrap<Value> { value: Value }
interface Large {
  ${parts.join("\n  ")}
  wrapped: Wrap<Wrap<Wrap<Wrap<Key>>>>;
  chain: { a: { b: { c: { d: { e: { f: { g: 0 } } } } } } };
}
export const isRight = TLA.forall((large: Large) => (large.part0 as object) !== large.part1);`);
    expect(result.output).not.toContain("one object");
    expect(result.status).toBe(0);
  });

  it("gets one line for several places, and for several laws", () => {
    const law = "TLA.forall((left: Pair, right: Pair) => left.left !== right.right)";
    const result = checkProgram(
      `${NESTED_TYPES}export const first = ${law};\nexport const second = ${law};`,
    );
    expect(result.output.split(NESTED_LINE).length).toBe(2);
    expect(result.output).toContain(`${NESTED_LINE}first and second\n`);
    expect(result.status).toBe(0);
  });
});

it("names three laws in the line, and counts the others", () => {
  const law = "TLA.forall((key: { id: 0 }, name: { text: 0 }) => (key as object) !== name)";
  const result = checkProgram(
    ["first", "second", "third", "fourth", "fifth"]
      .map((name) => `export const ${name} = ${law};`)
      .join("\n"),
  );
  expect(result.output).toContain(
    "tla-ts doesn't try one object as both of the values named here: first (key and name), second (key and name), third (key and name), and 2 more\n",
  );
  expect(result.status).toBe(0);
});
