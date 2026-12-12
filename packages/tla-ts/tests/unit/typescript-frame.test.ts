import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";

const isTypeChecker = (value: object) =>
  typeof Reflect.get(value, "getTypeAtLocation") === "function";

const reachesTypeChecker = (root: unknown) => {
  const seen = new Set<unknown>();
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null || seen.has(value)) continue;
    seen.add(value);
    if (isTypeChecker(value)) return true;
    if (value instanceof Map) {
      for (const [key, entry] of value) pending.push(key, entry);
    }
    if (value instanceof Set) {
      for (const entry of value) pending.push(entry);
    }
    for (const key of Reflect.ownKeys(value)) pending.push(Reflect.get(value, key));
  }
  return false;
};

describe("frame a model without keeping its TypeScript program", () => {
  const source = `export class Box {
  constructor(readonly size: number) {}
}
export const open = (box: Box) => box.size;
`;

  it("reaches no type checker from a model that constructs a class", () => {
    const frame = frameModel(source, "/project/box.ts");
    expect(frame.constructors.size).toBe(1);
    expect(reachesTypeChecker(frame)).toBe(false);
  });
});

describe("frame a type a second time from the rows the first frame stored", () => {
  it("gives each name a replayed row draws its own number", () => {
    const source = `interface Item { tags: ("a" | "b")[]; }
interface Pair { first: Item; second: Item; }
interface Outer { pair: Pair; }
export const one = (item: Item) => item.tags.length;
export const two = (outer: Outer) => outer.pair.first.tags.length;
export const three = (outer: Outer) => outer.pair.second.tags.length;
`;
    const lines = frameModel(source, "/project/replay.ts").text.split("\n");
    expect(lines.filter((line) => /^(?:one|two|three) ==/.test(line))).toEqual([
      'one == \\A item \\in [tags : (UNION {[1..length_15 -> (({"a", "b"}))] : length_15 \\in 0..3})] : LET result == TRUE IN result = result',
      'two == \\A outer \\in [pair : ([first : ([tags : (UNION {[1..length_16 -> (({"a", "b"}))] : length_16 \\in 0..3})]), second : ([tags : (UNION {[1..length_17 -> (({"a", "b"}))] : length_17 \\in 0..3})])])] : LET result == TRUE IN result = result',
      'three == \\A outer_1 \\in [pair : ([first : ([tags : (UNION {[1..length_18 -> (({"a", "b"}))] : length_18 \\in 0..3})]), second : ([tags : (UNION {[1..length_19 -> (({"a", "b"}))] : length_19 \\in 0..3})])])] : LET result == TRUE IN result = result',
    ]);
  });
});
