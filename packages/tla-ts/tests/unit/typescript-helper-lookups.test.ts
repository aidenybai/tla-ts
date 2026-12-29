import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  const result = runCli(directory, ["model.ts"]);
  return { status: result.status, output: result.stdout + result.stderr };
};

const STATE = `const known = new Set(["zebra-7"]);
let last = 0;
export const isOk = () => last !== 2;
`;

const KEYS = `interface Key { id: number }
const root: Key = { id: 1 };
export const getRoot = () => root;
let last = 0;
export const isOk = () => last !== 2;
`;

describe("a function that passes its parameter to a helper, which looks it up", () => {
  it.each([
    [
      "a Set",
      `${STATE}const isKnown = (id: string) => known.has(id);
export const read = (id: string) => { if (isKnown(id)) last = 2; };`,
    ],
    [
      "a Map, through a second helper and with another argument first",
      `const prices = new Map([["tea", 2]]);
let last = 0;
export const isOk = () => last !== 2;
export const read = (name: string) => { last = getTotal(1, name); };
function getTotal(count: number, name: string) { return count * getPrice(name); }
function getPrice(name: string) { return prices.get(name) ?? 0; }`,
    ],
    [
      "an array, through a const copy and a cast",
      `const ids = ["zebra-7"];
let last = 0;
export const isOk = () => last !== 2;
const isListed = (value: string) => { const copy = value; return ids.includes(copy as string); };
export const read = (id: string | null) => { const given = id!; if (id !== null && isListed(given as string)) last = 2; };`,
    ],
    [
      "a helper that calls itself",
      `${STATE}const isKnown = (id: string, depth: number): boolean => depth === 0 ? known.has(id) : isKnown(id, depth - 1);
export const read = (id: string) => { if (isKnown(id, 2)) last = 2; };`,
    ],
    [
      "a Set with the name of a Set that only the function reads",
      `${STATE}const isKnown = (id: string) => known.has(id);
export const read = (id: string) => {
  const isOther = isKnown(id);
  { const known = new Set(["a"]); if (known.has(id)) return; }
  if (isOther) last = 2;
};`,
    ],
    [
      "a WeakMap whose key an export returns",
      `${KEYS}const notes = new WeakMap([[root, 2]]);
const lookUp = (key: Key) => notes.get(key) ?? 0;
export const read = (key: Key) => { last = lookUp(key); };`,
    ],
    [
      "a comparison with an object that an export returns",
      `${KEYS}const isRoot = (key: Key) => key === root;
export const read = (key: Key) => { if (isRoot(key)) last = 2; };`,
    ],
  ])("gets the values of %s", (_title, source) => {
    const result = checkProgram(source);
    expect(result.output).toContain("Error: Invariant isOk is violated.");
    expect(result.status).toBe(12);
  });

  it("gets the values of a copy that it looks up itself", () => {
    const result = checkProgram(`${STATE}export const read = (id: string) => {
  const first = id;
  const second = first as string;
  if (known.has(second)) last = 2;
};`);
    expect(result.output).toContain("Error: Invariant isOk is violated.");
    expect(result.status).toBe(12);
  });

  it("gets them for a contract", () => {
    const result = checkProgram(`import { TLA } from "tla";
const known = new Set(["zebra-7"]);
const isKnown = (id: string) => known.has(id);
export const read = (id: string) => (isKnown(id) ? 0 : 1);
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);`);
    expect(result.output).toContain("Error: Invariant readContract is violated");
    expect(result.status).toBe(12);
  });

  it.each([
    ["the helper that the file declares", "", "5 distinct states found"],
    [
      "not that helper when the function declares another one",
      'const isKnown = (value: string) => value === "a";',
      "4 distinct states found",
    ],
  ])("follows %s", (_title, declaration, count) => {
    const result = checkProgram(`const known = new Set(["zebra-7"]);
const isKnown = (id: string) => known.has(id);
let last: string | boolean = false;
export const read = (id: string) => {
  ${declaration}
  last = isKnown(id) || id;
};
export const isAny = (id: "a") => isKnown(id);`);
    expect(result.output).toContain(count);
    expect(result.status).toBe(0);
  });

  it("doesn't follow a parameter that has the name of a helper", () => {
    const result = checkProgram(`const known = new Set(["zebra-7"]);
const isKnown = (id: string) => known.has(id);
const isShort = (id: string) => id.length < 2;
let last: string | boolean = false;
const store = (id: string, isKnown: (id: string) => boolean) => { last = isKnown(id) || id; };
export const read = (id: string) => store(id, isShort);
export const isAny = (id: "a") => isKnown(id);`);
    expect(result.output).toContain("2 distinct states found");
    expect(result.status).toBe(0);
  });

  it("gets no values of a Set that the helper makes", () => {
    const result = checkProgram(`const known = new Set(["zebra-7"]);
const isKnown = (id: string) => { const known = new Set(["a"]); return known.has(id); };
let last = "";
export const read = (id: string) => { last = isKnown(id) ? "" : id; };
export const getCount = () => known.size;`);
    expect(result.output).toContain("2 distinct states found");
    expect(result.output).not.toContain("doesn't call");
    expect(result.status).toBe(0);
  });

  it.each([
    ["through a helper", "isKnown(item)"],
    ["itself", "known.has(item)"],
  ])(
    "keeps the other exports' return type checks when tla-ts can't call a function that looks it up %s",
    (_title, lookup) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "cache.ts"),
        "export const cache = new Map<string, number>();\n",
      );
      writeFileSync(
        join(directory, "model.ts"),
        `import { cache } from "./cache.ts";
interface Item { id: string; next: Item | null }
const known = new Set<Item>();
const isKnown = (item: Item) => known.has(item);
export const read = (item: Item) => (${lookup} ? 1 : 2);
export const getSize = (count: 1 | 2): number => (count === 2 ? ("x" as unknown as number) : cache.size);`,
      );
      const result = runCli(directory, ["model.ts"]);
      expect(result.stdout + result.stderr).toContain(
        '"getSize returns \\"x\\", outside its declared return type number"',
      );
    },
  );
});
