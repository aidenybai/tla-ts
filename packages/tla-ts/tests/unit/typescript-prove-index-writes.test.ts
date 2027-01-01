import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const proveUnproved = async (write: string, size: number) => {
  const source = `let size = ${size};
export const step = (index: number, value: number) => {
  const items = [0, 0];
  const sizes: Record<string, number> = { a: 1 };
  ${write};
  size = "b" in sizes ? 0 : items.length;
};
export const holds = () => size === ${size};
`;
  const spec = await tlaTs.compile({ source, fileName: "items.ts" });
  const result = await tlaTs.prove({ ...spec, backends: ["smt"], workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove writes an element or a key as JavaScript does", () => {
  it.each([
    ["items[items.length] = value", 3],
    ["items[5] = value", 6],
    ["items[1] = value", 2],
    ["items[-1] = value", 2],
    ["if (index < items.length) items[index] = value", 2],
    ["if (index >= 0 && index < items.length) items[index] += value", 2],
    ["sizes.b = value", 0],
    ["sizes.a = value", 2],
  ])("proves the size after %s", async (write, size) => {
    expect(await proveUnproved(write, size)).toEqual([]);
  });
});

const proveProgram = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "grid.ts" });
  const result = await tlaTs.prove({ ...spec, backends: ["smt"], workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.every(
    (obligation) => obligation.status === "proved" || obligation.status === "trivial",
  );
};

describe("prove writes an element of an array in the state", () => {
  it.each([
    ["any index of an array", "items[index] = value", "items.length === 2"],
    ["an index past a row", "if (index <= 2) grid[1][index] = value", "grid[1].length === 2"],
    ["the end of an empty row", "rows[0][rows[0].length] = value", "rows[0].length === 0"],
  ])("rejects a length that a write to %s breaks", async (_title, write, claim) => {
    const isProved = await proveProgram(`let items: number[] = [0, 0];
let grid = [[0, 0], [0, 0]];
let rows: number[][] = [[]];
export const set = (index: number, value: number) => {
  if (index < 0) return;
  ${write};
};
export const holds = () => ${claim};
`);
    expect(isProved).toBe(false);
  });

  it("proves the values of an array that each write flips", async () => {
    const isProved = await proveProgram(`let bits = [0, 0];
export const flip = (index: number) => {
  if (index < 0 || index >= 2) return;
  bits[index] = 1 - bits[index];
};
export const isBits = () => bits.length === 2 && bits.every((bit) => bit === 0 || bit === 1);
`);
    expect(isProved).toBe(true);
  });

  it("proves a lower bound of the length that a write at the end grows", async () => {
    const isProved = await proveProgram(`let items: number[] = [0, 0];
export const set = (index: number, value: number) => {
  if (index < 0 || index > items.length) return;
  items[index] = value;
};
export const isLong = () => items.length >= 2;
`);
    expect(isProved).toBe(true);
  });

  it("proves the values of a grid that each write flips", async () => {
    const isProved = await proveProgram(`let grid = [[0, 0], [0, 0]];
export const flip = (row: number, column: number) => {
  if (row < 0 || row >= 2 || column < 0 || column >= 2) return;
  grid[row][column] = 1 - grid[row][column];
};
export const isSquare = () => grid.length === 2 && grid.every((cells) => cells.length === 2);
export const isBinary = () => grid.every((cells) => cells.every((cell) => cell === 0 || cell === 1));
`);
    expect(isProved).toBe(true);
  });

  it("proves a grid whose rows have a length that no invariant claims", async () => {
    const isProved = await proveProgram(`let table = [[0, 0], [0, 0]];
export const set = (row: number, column: number, value: number) => {
  if (row < 0 || row >= 2 || column < 0 || column > 1) return;
  table[row][column] = value;
};
export const isPair = () => table.length === 2;
`);
    expect(isProved).toBe(true);
  });

  it("proves that a write to a negative index keeps the elements", async () => {
    const isProved = await proveProgram(`let items = [1, 1];
export const set = (index: number) => {
  if (index < 0) items[index] = 5;
};
export const isOnes = () => items.length === 2 && items.every((item) => item === 1);
`);
    expect(isProved).toBe(true);
  });

  it("proves the lengths of a grid that a write inside it keeps", async () => {
    const isProved = await proveProgram(`let grid = [[0, 0], [0, 0]];
export const set = (row: number, column: number, value: number) => {
  if (row < 0 || row >= grid.length || column < 0 || column >= grid[row].length) return;
  grid[row][column] = value;
};
export const isPair = () => grid.length === 2 && grid[0].length === 2;
`);
    expect(isProved).toBe(true);
  });
});

const createGrowing = (start: string, write: string, claim: string) => `let items = ${start};
export const put = (value: number) => {
  ${write};
};
export const holds = () => ${claim};
`;

describe("prove reads an element of an array that only grows", () => {
  it.each([
    ["[7]", "items[items.length] = value", "items[0] === 7"],
    ["[7]", "items[items.length] = value", "items[0] > 0"],
    ["[7]", "items[items.length] = value", "items[0] !== 8"],
    ["[7, 8]", "items[items.length] = value", "items[1] === 8"],
    ["[7]", "if (value > 0) items[items.length] = value", "items[0] === 7"],
    ["[7]", "if (items.length < 3) items[items.length] = value", "items[0] === 7"],
    ["[{ id: 7 }]", "items[items.length] = { id: value }", "items[0].id === 7"],
    ["[[7]]", "items[0][items[0].length] = value", "items[0][0] === 7"],
    ["{ list: [7] }", "items.list[items.list.length] = value", "items.list[0] === 7"],
  ])("proves from %s after %s that %s", async (start, write, claim) => {
    expect(await proveProgram(createGrowing(start, write, claim))).toBe(true);
  });

  it.each([
    ["[7]", "items[0] = value", "items[0] === 7"],
    ["[7]", "items[items.length] = value", "items.length < 2 || items[1] === 7"],
    ["[7]", "items[items.length] = value", "items.length === 1"],
    ["[7]", "if (value > 0) items[items.length] = value; else items = []", "items.length >= 1"],
  ])("rejects from %s after %s that %s", async (start, write, claim) => {
    expect(await proveProgram(createGrowing(start, write, claim))).toBe(false);
  });

  it.each([
    ["items[items.length] = value", "SeqFrom(Int, 1)"],
    ["if (value > 0) items[items.length] = value; else items = [1, 2]", "SeqFrom(Int, 1)"],
    ["if (value > 0) items = [1, 2]; else items[items.length] = value", "SeqFrom(Int, 1)"],
    [
      "if (value > 0) items[items.length] = value; else items = items.map((item) => item + 1)",
      "SeqFrom(Int, 1)",
    ],
    ["if (value > 0) items[items.length] = value; else items.pop()", "Seq(Int)"],
    ["if (value > 0) items[items.length] = value; else items.length = 0", "Seq(Int)"],
    ["if (value > 0) items[items.length] = value; else items = []", "Seq(Int)"],
    ["items = value > 0 ? [1] : [1, 2]", "Seq(Int)"],
  ])(
    "claims the shortest length only where no write shortens the array: %s",
    async (write, domain) => {
      const source = createGrowing("[7]", write, "items.length >= 0");
      const spec = await tlaTs.compile({ source, fileName: "items.ts" });
      expect(spec.source).toContain(`TypeOK == items \\in ${domain}\n`);
    },
  );
});

const createReader = (body: string, value: number) => `let last = 0;
export const step = (index: number) => {
  ${body};
};
export const holds = () => last === 0 || last === ${value};
`;

const runReader = (body: string, index: number): unknown =>
  new Function("index", `let last = 0; ${stripTypeScriptTypes(body)}; return last;`)(index);

describe("prove reads an array after a write that may leave a gap", () => {
  it.each([
    ["own[2] = 5; own.forEach(() => { last += 1; })", 2, 3],
    ["own[own.length + 1] = 5; own.forEach(() => { last += 1; })", 2, 3],
    ["own[2] = 5; own.slice().forEach(() => { last += 1; })", 2, 3],
    ["own[2] = 5; own.concat([9]).forEach(() => { last += 1; })", 3, 4],
    ["own[2] = 5; own.forEach((_one, at) => { if (at === 1) last = 1; })", 0, 1],
    ["own[2] = 5; last = own.some((_one, at) => at === 1) ? 1 : 2", 2, 1],
    ["own[2] = 5; last = own.every((_one, at) => at !== 1) ? 1 : 2", 1, 2],
    ["own[2] = 5; const two = own.map((_one, at) => at); last = two[1] === 1 ? 1 : 2", 2, 1],
    ["own[index] = 5; own.forEach(() => { last += 1; })", 2, 3],
  ])("rejects a claim that counts the gap: %s", async (body, right, wrong) => {
    const whole = `const own: number[] = [1]; last = 0; ${body}`;
    expect(runReader(whole, 2)).toBe(right);
    expect(await proveProgram(createReader(whole, wrong))).toBe(false);
  });

  it.each([
    ["own[own.length] = 5; own.forEach(() => { last += 1; })", 3, 2],
    ["own[2] = 5; own.forEach(() => { last += 1; })", 3, 2],
    ["own[1] = 5; last = own.every((one) => one > 0) ? 1 : 2", 1, 2],
    [
      "if (index >= 0 && index < 2) own[index] = 5; last = own.some((one) => one < 0) ? 1 : 2",
      2,
      1,
    ],
  ])("proves a claim after a write that leaves no gap: %s", async (body, right, wrong) => {
    const whole = `const own: number[] = [1, 2]; last = 0; ${body}`;
    expect(runReader(whole, 1)).toBe(right);
    expect(await proveProgram(createReader(whole, right))).toBe(true);
    expect(await proveProgram(createReader(whole, wrong))).toBe(false);
  });
});
