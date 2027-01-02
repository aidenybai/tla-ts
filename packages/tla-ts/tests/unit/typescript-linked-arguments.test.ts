import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const PAIRS = "left: [number, number], right: [number, number]";
const LISTS = "left: number[], right: [number, number]";
const INDEXED = "left: [number, number], right: { [key: number]: number }";
const ANY_INDEXED = "left: [number, number], right: { [key: string]: any }";
const COUNTS = "left: { count: number }, right: { count: number }";
const NOTES = "left: { count: number; note?: string }, right: { count: number; note?: string }";

const pass = (first: string, second: string) =>
  `(() => { const first: any = ${first}; return [first, ${second}]; })()`;

const getProgram = (parameters: string, body: string, claim = "exit.value === true") => `
export const put = (${parameters}): any => {
  const first: any = left;
  const other: any = right;
  ${body}
};
TLA.contract(put, ({ args, exit }) => !exit.ok || ${claim});`;

const ask = (parameters: string, change: string, question: string) =>
  getProgram(
    parameters,
    `const before = ${question}; ${change} return before === ${question} || first === other;`,
  );

const ANY_PROXY = "new Proxy(first, {})";
const INHERITING = "Object.create(first)";

describe("a contract about the keys of an argument after a change of another one", () => {
  it.each([
    [INDEXED, "delete first[0];", "0 in other", "[1, 2]", ANY_PROXY],
    [ANY_INDEXED, "delete first[0];", "0 in other", "[1, 2]", ANY_PROXY],
    [INDEXED, "delete first[0];", "0 in other", "[1, 2]", INHERITING],
    [PAIRS, "delete first[0];", "0 in other", "[1, 2]", ANY_PROXY],
    [PAIRS, "first.length = 0;", "0 in other", "[1, 2]", ANY_PROXY],
    [PAIRS, "delete first[0];", "Object.hasOwn(other, 0)", "[1, 2]", ANY_PROXY],
    [LISTS, "first.pop();", "1 in other", "[1, 2]", ANY_PROXY],
    [LISTS, "first.push(1);", "2 in other", "[1, 2]", ANY_PROXY],
    [PAIRS, "delete first[0];", "Object.keys(other).length", "[1, 2]", ANY_PROXY],
    [PAIRS, "delete first[0];", "Reflect.ownKeys(other).length", "[1, 2]", ANY_PROXY],
    [
      PAIRS,
      "Object.defineProperty(first, 0, { enumerable: false });",
      "Object.keys(other).length",
      "[1, 2]",
      ANY_PROXY,
    ],
    [
      COUNTS,
      "Object.freeze(first);",
      'Object.getOwnPropertyDescriptor(other, "count")?.writable',
      "{ count: 1 }",
      ANY_PROXY,
    ],
    [
      COUNTS,
      'Object.defineProperty(first, "count", { writable: false });',
      'Object.getOwnPropertyDescriptor(other, "count")?.writable',
      "{ count: 1 }",
      ANY_PROXY,
    ],
    [
      COUNTS,
      'Object.defineProperty(first, "count", { configurable: false });',
      'Object.getOwnPropertyDescriptor(other, "count")?.configurable',
      "{ count: 1 }",
      ANY_PROXY,
    ],
    [COUNTS, "delete first.count;", '"count" in other', "{ count: 1 }", INHERITING],
    [NOTES, 'first.note = "a";', '"note" in other', "{ count: 1 }", INHERITING],
    [NOTES, 'Object.assign(first, { note: "a" });', '"note" in other', "{ count: 1 }", ANY_PROXY],
    [
      "left: { a?: number }, right: { b: number; a?: number }",
      "first.a = 1;",
      '"a" in other',
      "{ b: 1 }",
      ANY_PROXY,
    ],
  ])("fails for (%s) with %s and %s", (parameters, change, question, first, second) => {
    const program = ask(parameters, change, question);
    expect(holdsInNode(program, pass(first, second))).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("fails where only the claim asks", () => {
    const program = getProgram(
      COUNTS,
      "delete first.count; return true;",
      'args[0] === args[1] || "count" in args[1]',
    );
    expect(holdsInNode(program, pass("{ count: 1 }", INHERITING))).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("fails where the other object is one that the module gives", () => {
    const program = `
const box: { count?: number } = { count: 1 };
export const get = () => box;
export const put = (right: { count?: number }): any => {
  const before = "count" in right;
  delete box.count;
  return before === "count" in right || right === box;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === true);`;
    expect(holdsInNode(program, "[new Proxy((exports as any).get(), {})]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("fails where the other object is one that the module lends with the field declared", () => {
    const program = `
const box = { count: 1 };
export const get = () => box;
export const put = (right: { count: number }): any => {
  const before = "count" in right;
  delete (box as any).count;
  return before === "count" in right || right === box;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === true);`;
    expect(holdsInNode(program, "[new Proxy((exports as any).get(), {})]")).toBe(false);
    expect(isProved(program)).toBe(false);
    expect(isProved(program.replace("delete (box as any).count;", "box.count = 2;"))).toBe(true);
  });

  it("fails where the changed object is of a class", () => {
    const program = `
export class Box { count = 1; }
export const put = (left: Box, right: { count: number }): any => {
  const first: any = left;
  const before = Object.getOwnPropertyDescriptor(right, "count")?.writable;
  Object.freeze(first);
  return before === Object.getOwnPropertyDescriptor(right, "count")?.writable || first === right;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === true);`;
    const pair = pass("new (exports as any).Box()", ANY_PROXY);
    expect(holdsInNode(program, pair)).toBe(false);
    expect(isProved(program)).toBe(false);
    expect(isProved(program.replace("Object.freeze(first);", ""))).toBe(true);
  });

  it("holds for the changed object itself", () => {
    const program = `
export const put = (left: [number, number]): any => {
  const first: any = left;
  delete first[0];
  return 0 in first;
};
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === false);`;
    expect(isProved(program)).toBe(true);
  });

  it.each([
    [LISTS, "first[0];", "2 in other"],
    [LISTS, "first.length;", "1 in other"],
    [PAIRS, "Object.defineProperty(first, 0, { writable: false });", "Object.keys(other).length"],
    [NOTES, "delete left.note;", '"count" in other'],
    [NOTES, 'first.note = "a";', '"count" in other'],
    [COUNTS, "first.count = 7;", '"count" in other'],
    [PAIRS, "first[0] = 7;", "0 in other && Object.keys(other).length === 2"],
    [COUNTS, "first.count = 7;", "other.count"],
    [COUNTS, "Object.setPrototypeOf(first, null);", '"count" in other'],
    [INDEXED, "first[0] = 7;", "other[0]"],
    [ANY_INDEXED, "first[0] = 7;", "other[0]"],
    [PAIRS, "Object.defineProperty(first, 0, { enumerable: false });", "0 in other"],
    [NOTES, 'first.note = "a";', "other.note"],
    ["left: number[], right: number[]", "left.push(1);", "right.length"],
    [
      'left: { kind: "a"; note?: number }, right: { kind: "b"; note?: number }',
      "first.note = 1;",
      '"note" in other',
    ],
  ])("holds for (%s) with %s and %s", (parameters, change, question) => {
    expect(isProved(ask(parameters, change, question))).toBe(true);
  });

  it("holds for the keys before the change", () => {
    const program = `
export const put = (left: { count: number }, right: { count: number }): any => {
  delete (left as any).count;
};
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || pre(() => "count" in args[1]));`;
    expect(isProved(program)).toBe(true);
  });
});
