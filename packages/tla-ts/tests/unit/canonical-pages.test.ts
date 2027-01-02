import { describe, expect, it } from "vite-plus/test";
import { createCanonicalizer, createRecord, CanonicalPage, type Value } from "../../src/values";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const harness = createStepEngineHarness();

describe("builds each page of a state's heap as the full form builds it", () => {
  it.each([
    [
      "an array behind a weak key grows",
      `const keep = new WeakMap<object, number[]>();
const key = {};
keep.set(key, []);
let turns = 0;
export const push = () => {
  if (turns === 6) return;
  turns += 1;
  keep.get(key)?.push(turns);
};
export const empty = () => {
  keep.set(key, []);
  turns = 0;
};
`,
      7,
    ],
    [
      "functions that only a weak key reaches are dropped",
      `const held = new WeakMap<object, () => number>();
const key = {};
let depth = 0;
export const nest = () => {
  if (depth === 6) return;
  depth += 1;
  const inner = held.get(key);
  const own = depth;
  held.set(key, () => own + (inner?.() ?? 0));
};
export const reset = () => {
  held.delete(key);
  depth = 0;
};
`,
      7,
    ],
    [
      "a date that only a weak key reaches is dropped",
      `const marks = new WeakMap<object, Date>();
const key = {};
let turns = 0;
export const mark = () => {
  if (turns === 3) return;
  turns += 1;
  marks.set(key, new Date(Date.now()));
};
export const clear = () => {
  marks.delete(key);
};
`,
      7,
    ],
    [
      "objects of two pages link to each other",
      `const seen = new WeakSet<object>();
const all: { at: number; to?: object }[] = [];
let count = 0;
for (let at = 0; at < 300; at++) all.push({ at });
seen.add(all[3]);
export const link = () => {
  if (count === 3) return;
  count += 1;
  all[count * 51].to = all[290 - count * 51];
};
export const unlink = () => {
  if (count === 0) return;
  delete all[count * 51].to;
  count -= 1;
};
`,
      undefined,
    ],
    [
      "two weak keys trade places",
      `const sizes = new WeakMap<object, object>();
let left: object = { a: 1 };
let right: object = { b: 2 };
sizes.set(left, right);
let turns = 0;
export const swap = () => {
  if (turns === 3) return;
  turns += 1;
  const kept = left;
  left = right;
  right = kept;
};
export const renew = () => {
  if (turns === 3) return;
  turns += 1;
  left = { a: 1 };
  sizes.set(left, right);
};
export const forget = () => {
  sizes.delete(left);
};
`,
      undefined,
    ],
    [
      "an object gains and loses properties",
      `const notes = new WeakMap<object, string>();
const box: Record<string, unknown> = { a: {}, b: [] };
notes.set(box, "x");
let turns = 0;
export const add = () => {
  if (turns === 3) return;
  turns += 1;
  box["k" + turns] = { inner: box.a };
};
export const cut = () => {
  delete box.k1;
};
export const note = () => {
  notes.set(box, notes.get(box) === "x" ? "y" : "x");
};
`,
      undefined,
    ],
    [
      "an iterator that a weak key holds moves on",
      `const seen = new WeakMap<object, number>();
const list = new Map<string, number>([["a", 1], ["b", 2], ["c", 3]]);
let walk = list.entries();
seen.set(list, 1);
export const step = () => {
  const next = walk.next();
  if (next.done) walk = list.entries();
};
export const remove = () => {
  list.delete("a");
};
export const weigh = () => {
  seen.set(walk, list.size);
};
`,
      undefined,
    ],
  ])("where %s", async (_title, source, distinct) => {
    const [native, plain] = await Promise.all([
      harness.checkModel(source, "differential"),
      harness.checkModel(source, "off"),
    ]);
    expect(native.message).toBeUndefined();
    expect(native.status).toBe("success");
    if (distinct !== undefined) expect(native.distinct).toBe(distinct);
    expect(getCounts(native)).toEqual(getCounts(plain));
  });
});

describe("stores a page that is made from a stored one", () => {
  const createCount = (count: number) => createRecord([["count", count]]);
  const createPage = (records: Value[]) =>
    new CanonicalPage(
      new Int32Array(0),
      [],
      [],
      records.slice(),
      records,
      new Int32Array(2 * records.length),
      0,
      (_page, slot) => records[slot],
      undefined,
    );

  it("looks up the records that are new and no other", () => {
    const canonicalize = createCanonicalizer();
    const stored = createCount(40);
    canonicalize([stored]);
    const start = createPage([createCount(1), createCount(2)]);
    canonicalize([start]);
    const made = createPage([start.records[0] ?? 0, createCount(40)]);
    made.findStoredFrom = start.findStored;
    made.unstoredSlots = new Int32Array(8);
    made.unstoredSlots[0] = 1 << 1;
    canonicalize([made]);
    expect(made.records[0]).toBe(start.records[0]);
    expect(made.records[1]).toBe(stored);
  });

  it("looks up each record where another check stored the first page", () => {
    const start = createPage([createCount(1), createCount(2)]);
    createCanonicalizer()([start]);
    const canonicalize = createCanonicalizer();
    const stored = createCount(1);
    canonicalize([stored]);
    const made = createPage([createCount(1), createCount(3)]);
    made.findStoredFrom = start.findStored;
    made.unstoredSlots = new Int32Array(8);
    canonicalize([made]);
    expect(made.records[0]).toBe(stored);
  });
});
