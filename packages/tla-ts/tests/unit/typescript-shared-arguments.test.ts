import { mkdirSync, writeFileSync } from "node:fs";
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

  it.each([
    [
      "a law",
      "export const isOther = TLA.forall((left: Key, right: Key) => compare(left, right));",
      "isOther",
    ],
    [
      "a private contract",
      `export const start = () => compare(0n, { a: 1 });
TLA.contract(compare, ({ exit }) => exit.ok && exit.value);`,
      "compareContract",
    ],
  ])("breaks %s whose parameters are a union of a bigint and an object", (_title, claim, name) => {
    const result = checkProgram(`type Key = bigint | { a: 1 };
const compare = (left: Key, right: Key) => left !== right || typeof left === "bigint";
${claim}`);
    expect(result.output).toContain(`Error: Invariant ${name} is violated`);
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
export const isOther = async (left: Key, right: Key) => {
  await setTimeout(1);
  return left !== right;
};
TLA.contract(isOther, ({ exit }) => exit.ok && exit.value);`,
    );
    const result = runCli(directory, ["keys"]);
    expect(result.stdout).toContain("Error: Invariant api.isOtherContract is violated");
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
      "no law or contract takes them",
      `export const isSame = (key: { id: 0 }, name: { text: 0 }) => (key as object) === name;`,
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
