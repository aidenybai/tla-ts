import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const LINE =
  "tla-ts doesn't call read with the object in root as key: it tries only an object that an export returns as it is\n";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "model.ts"),
    `import { TLA } from "tla";
interface Key {
  id: number;
}
let last = 0;
TLA.invariant(() => last !== 2);
${source}`,
  );
  const result = runCli(directory, ["model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

describe("a function that compares its parameter with an object of the module", () => {
  it.each([
    [
      "an export returns",
      `let root: Key = { id: 1 };
export const getRoot = () => root;
export const read = (key: Key) => { last = key === root ? 2 : 1; };`,
    ],
    [
      "the file exports",
      `export const EMPTY: Key = { id: 0 };
export const read = (key: Key) => { if (key !== EMPTY) return; last = 2; };`,
    ],
    [
      "an export returns from a field",
      `const state: { root: Key | null } = { root: { id: 3 } };
export const getRoot = () => { return state.root; };
export const read = (key: Key, other: 0 | 1) => { if (state.root == key && other === 1) last = 2; };`,
    ],
    [
      "a returned object holds",
      `const state = { root: { id: 3 } };
export const getState = () => state;
export const read = (key: Key) => { if (key === state.root) last = 2; };`,
    ],
    [
      "has one of two types",
      `interface Leaf { id: number; isLeaf: true }
let root: Key | Leaf = { id: 3, isLeaf: true };
export const close = () => { root = { id: 4 }; };
export const getRoot = () => root;
export const read = (key: Key | Leaf) => { if (key === root) last = 2; };`,
    ],
    [
      "another export sets",
      `let root: Key | null = null;
export const open = () => { root = { id: 7 }; };
export const getRoot = () => root;
export const read = (key: Key) => { last = root === key ? 2 : 1; };`,
    ],
    [
      "is a function that a caller passed before",
      `let current: (() => void) | null = null;
export const subscribe = (listener: () => void) => { current = listener; };
export const getListener = () => current;
export const drop = (listener: () => void) => { if (current === listener) last = 2; };`,
    ],
  ])("gets the object that %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("Error: Invariant invariantAt6 is violated.");
    expect(result.status).toBe(12);
  });

  it.each([
    ["in another object", "() => ({ root })"],
    ["in a list", "() => [root]"],
    ["for some arguments", "(isOpen: boolean) => (isOpen ? root : null)"],
    ["after a check", "(isOpen: boolean) => { if (isOpen) return root; return null; }"],
  ])("gets a line when an export returns the object %s", (_title, getRoot) => {
    const result = checkProgram(`const root: Key = { id: 1 };
export const getRoot = ${getRoot};
export const read = (key: Key) => { if (key === root) last = 2; };`);
    expect(result.output).toContain(LINE);
    expect(result.status).toBe(0);
  });

  it("gets no call with null when the object is never set", () => {
    const result = checkProgram(`const state: { root: Key | null } = { root: null };
export const getRoot = () => state.root;
export const read = (key: Key) => { if (key === state.root) last = 2; };`);
    expect(result.output).toContain("No error has been found");
    expect(result.status).toBe(0);
  });

  it.each([
    ["no export returns the object", "() => root.id"],
    ["an export only compares the object", "(key: Key) => root === key"],
  ])("gets no such call and no line when %s", (_title, getRoot) => {
    const result = checkProgram(`const root: Key = { id: 1 };
export const getRoot = ${getRoot};
export const read = (key: Key) => { if (key === root) last = 2; };`);
    expect(result.output).not.toContain("doesn't call read");
    expect(result.status).toBe(0);
  });
});

describe("a function that looks its parameter up in a WeakMap or a WeakSet", () => {
  it.each([
    [
      "an export returns",
      `const root: Key = { id: 1 };
const notes = new WeakMap<object, number>([[root, 2]]);
export const getRoot = () => root;
export const read = (key: Key) => { last = notes.get(key) ?? 0; };`,
    ],
    [
      "the file exports",
      `export const EMPTY: Key = { id: 0 };
const marks = new WeakSet([EMPTY]);
export const read = (key: Key) => { if (marks.has(key)) last = 2; };`,
    ],
    [
      "an export returns from a field",
      `const state: { root: Key | null } = { root: null };
const marks = new WeakSet<Key>();
export const open = () => { state.root = { id: 7 }; marks.add(state.root); };
export const getRoot = () => state.root;
export const read = (key: Key) => { if (marks.has(key)) last = 2; };`,
    ],
    [
      "an export returns, beside a variable that isn't set yet",
      `let first: { key: Key } | null = null;
const root: Key = { id: 1 };
const marks = new WeakSet<Key>([root]);
export const open = () => { first = { key: { id: 3 } }; };
export const getFirst = () => first!.key;
export const getRoot = () => root;
export const read = (key: Key) => { if (first === null && marks.has(key)) last = 2; };`,
    ],
  ])("gets the key that %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("Error: Invariant invariantAt6 is violated.");
    expect(result.output).toMatch(
      /tla-ts calls read with the values that \w+ holds as key only where they are exported or an export returns them as they are\n/,
    );
    expect(result.status).toBe(12);
  });

  it("gets the key only while the collection holds it", () => {
    const result = checkProgram(`const root: Key = { id: 1 };
const marks = new WeakSet<Key>([root]);
let kept: Key | null = null;
export const getRoot = () => root;
export const drop = () => { marks.delete(root); };
export const read = (key: Key) => { if (!marks.has(key)) kept = key; };`);
    expect(result.output).toContain("6 distinct states found");
    expect(result.status).toBe(0);
  });

  it("gets a line and no such call when the exported key has another type", () => {
    const result = checkProgram(`export const NAMED = { name: "tea" };
const marks = new WeakSet<object>([NAMED]);
export const read = (key: Key) => { if (marks.has(key)) last = 2; };`);
    expect(result.output).toContain("tla-ts doesn't call read with the values that marks holds");
    expect(result.status).toBe(0);
  });

  it.each([
    ["no export returns the key", "() => root.id"],
    ["an export returns the key in another object", "() => ({ root })"],
  ])("gets a line and no such call when %s", (_title, getRoot) => {
    const result = checkProgram(`const root: Key = { id: 1 };
const marks = new WeakSet<Key>([root]);
export const getRoot = ${getRoot};
export const read = (key: Key) => { if (marks.has(key)) last = 2; };`);
    expect(result.output).toContain(
      "tla-ts doesn't call read with the values that marks holds as key: it tries only the ones that are exported or that an export returns as they are\n",
    );
    expect(result.status).toBe(0);
  });
});
