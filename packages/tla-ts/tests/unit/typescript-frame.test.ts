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
