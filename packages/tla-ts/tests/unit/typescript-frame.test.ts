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
    if (frame.kind === "unbuilt") throw new Error("The test can't frame a class it can't build");
    expect(frame.constructors.size).toBe(1);
    expect(reachesTypeChecker(frame)).toBe(false);
  });
});

describe("name a constructed field by the domains of its arguments", () => {
  const source = `export class Box<T> {
  constructor(readonly value: T) {}
}
export const readFlag = (box: Box<boolean>) => box.value;
export const readBit = (box: Box<0 | 1>) => box.value;
export const readFlagAgain = (box: Box<boolean>) => box.value;
export const readBitAgain = (box: Box<0 | 1>) => box.value;
`;

  it("reuses the numbered field whose domains match, past a lower field with other domains", () => {
    const frame = frameModel(source, "/project/box.ts");
    if (frame.kind === "unbuilt") throw new Error("The test can't frame a class it can't build");
    const fields = frame.text
      .split("\n")
      .flatMap((line) => /^(\w+) == .*\[constructed \|-> \[(\w+) \|->/.exec(line)?.slice(1) ?? []);
    expect([...frame.constructors.keys()]).toEqual(["new_Box", "new_Box_1"]);
    expect(fields).toEqual([
      "readFlag",
      "new_Box",
      "readBit",
      "new_Box_1",
      "readFlagAgain",
      "new_Box",
      "readBitAgain",
      "new_Box_1",
    ]);
  });
});

describe("call no function that tells a missing optional argument from undefined", () => {
  const getSource = (parameter: string) => `let missed = false;
export function submit(${parameter}) {
  if (arguments.length === 0) missed = true;
}
export const safe = () => !missed;
`;

  it.each(["value?: boolean", "value = false"])(
    "notes a function that reads arguments and takes %s",
    (parameter) => {
      expect(frameModel(getSource(parameter), "/project/optional.ts").notes).toContain(
        "tla-ts calls no submit: it reads arguments, and tla-ts can't leave value out of a call, which arguments tells from a call that passes undefined",
      );
    },
  );

  it("calls a function that reads arguments and takes no optional parameter", () => {
    expect(frameModel(getSource("value: boolean"), "/project/optional.ts").notes).toEqual([]);
  });
});

describe("note a collection whose values no call tries", () => {
  const getNotes = (source: string) => frameModel(source, "/project/tested.ts").notes;

  it.each([
    [
      "a Map's keys",
      `const known = new Map([["x7", { count: 0 }]]);
export const bump = (id: string) => { if (known.has(id)) return 1; return 0; };`,
      "it tries only what a Set or an array holds",
    ],
    [
      "a WeakSet",
      `const known = new WeakSet<object>();
export const bump = (id: { count: number }) => { if (known.has(id)) id.count = 1; };`,
      "it tries only what a Set or an array holds",
    ],
    [
      "a Set that the function makes",
      `export const bump = (id: string) => { const known = new Set(["x7"]); return known.has(id); };`,
      "only the function can read it",
    ],
    [
      "a Set that holds other types",
      `const known = new Set<string | number>(["x7", 7]);
export const bump = (id: string) => known.has(id);`,
      "it can hold values that id can't take",
    ],
  ])("notes %s", (_title, source, reason) => {
    expect(getNotes(source)).toContain(
      `tla-ts doesn't call bump with the values that known holds as id: ${reason}`,
    );
  });

  it.each([
    ["a Set", 'new Set(["x7"])', "has"],
    ["an array", '["x7"]', "includes"],
    ["a string", '"x7"', "includes"],
  ])("notes nothing for %s", (_title, known, method) => {
    expect(
      getNotes(`const known = ${known};\nexport const bump = (id: string) => known.${method}(id);`),
    ).toEqual([]);
  });
});
