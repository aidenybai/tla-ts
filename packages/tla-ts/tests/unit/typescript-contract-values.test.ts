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

describe("a contract of a function that tests its parameter against the module's values", () => {
  it.each([
    [
      "a value of a Set",
      `const known = new Set(["zebra-7"]);
export const read = (id: string) => (known.has(id) ? 0 : 1);
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);`,
    ],
    [
      "a key of a Map, another argument and a step before the call",
      `const prices = new Map([["tea", 3]]);
let isOpen = false;
export const open = () => { isOpen = true; };
export const read = (name: string, count: 1 | 2) => (isOpen ? (prices.get(name) ?? 0) * count : 0);
TLA.contract(read, ({ exit }) => exit.ok && exit.value < 6);`,
    ],
    [
      "a value that passes the function's guard",
      `const ids = new Set(["zebra-7"]);
export const read = (id: string, report: { count: number }) => {
  if (!ids.has(id)) return;
  report.count = 9;
};
TLA.contract(read, ({ args, exit }) => exit.ok && args[1].count !== 9);`,
    ],
    [
      "an object that an export returns",
      `interface Key { id: number }
const none: Key = { id: 1 };
export const getNone = () => none;
export const read = (key: Key) => (key === none ? 0 : key.id);
TLA.contract(read, ({ args, exit }) => exit.ok && exit.value === args[0].id);`,
    ],
    [
      "a key of a WeakMap that an export returns",
      `interface Key { id: number }
const root: Key = { id: 1 };
const notes = new WeakMap([[root, 7]]);
export const getRoot = () => root;
export const read = (key: Key) => notes.get(key) ?? 0;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 0);`,
    ],
  ])("fails for %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("Error: Invariant readContract is violated");
    expect(result.status).toBe(12);
  });

  it.each([
    [
      "the contract is right",
      `const known = new Set(["zebra-7"]);
export const read = (id: string) => (known.has(id) ? 0 : 1);
TLA.contract(read, ({ exit }) => exit.ok && exit.value <= 1);`,
    ],
    [
      "the contract is right and the call changes the module's state",
      `const ids = new Set(["zebra-7"]);
let last = "";
export const read = (id: string) => {
  if (ids.has(id)) last = id;
  return 0;
};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 0);`,
    ],
    [
      "no caller gets the object",
      `interface Key { id: number }
const none: Key = { id: 1 };
export const read = (key: Key) => (key === none ? 0 : key.id);
TLA.contract(read, ({ args, exit }) => exit.ok && exit.value === args[0].id);`,
    ],
  ])("passes when %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it("gets a line when the file doesn't export the function", () => {
    const result = checkProgram(`const known = new Set(["zebra-7"]);
const read = (id: string) => (known.has(id) ? 0 : 1);
export const isKnown = (id: "a" | "b") => read(id) === 0;
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);`);
    expect(result.output).toContain(
      "tla-ts doesn't check the contract of read with the values that known holds as id: it tries them only for a function that the file itself exports\n",
    );
  });
});
