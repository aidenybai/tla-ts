import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const BOXES = `interface Box { readonly kind: string; open(): string }
export const fromText = (text: "a"): Box => ({ kind: text, open: () => text });
export const read = (box: Box): number => box.kind.length;
`;

const FROM_ANY =
  'export const fromAny = (value: any): Box => ({ kind: String(value), open: () => "any" });\n';

const getLines = (source: string) =>
  frameModel(source, "/project/box.ts").notes?.filter((line) =>
    line.startsWith("tla-ts may miss what "),
  );

it("prints no line where it builds an object with every constructor", () => {
  expect(getLines(BOXES)).toEqual([]);
});

it("names a constructor whose arguments it can't list", () => {
  expect(getLines(`${BOXES}${FROM_ANY}`)).toEqual([
    "tla-ts may miss what 1 function does with other objects, such as one from fromAny(value): it can't list its arguments",
  ]);
});

it("prints one line for every function, with a constructor of each type first", () => {
  expect(
    getLines(`${BOXES}${FROM_ANY}
export const fromPart = (part: any): Box => ({ kind: String(part), open: () => "part" });
export const fromRest = (rest: any): Box => ({ kind: String(rest), open: () => "rest" });
interface Lid { readonly size: number; close(): string }
export const fromSize = (size: 1): Lid => ({ size, close: () => "lid" });
export const cutLid = (value: any): Lid => ({ size: value, close: () => "cut" });
export const measure = (lid: Lid): number => lid.size;
`),
  ).toEqual([
    "tla-ts may miss what 2 functions do with other objects, such as one from fromAny(value), cutLid(value), fromPart(part), or 1 other: it can't list their arguments",
  ]);
});

it("counts no function whose own line says that it gets only some values", () => {
  const notes = frameModel(
    `interface Box<Kind> { readonly kind: Kind; readonly raw: any; open(): string }
export const fromText = (): Box<"a"> => ({ kind: "a", raw: 0, open: () => "a" });
export const fromAny = (value: any): Box<"b"> => ({ kind: "b", raw: value, open: () => "b" });
export const read = <Kind extends "a" | "b">(box: Box<Kind>): number => box.kind.length;
`,
    "/project/box.ts",
  ).notes;
  expect(notes).toContainEqual(
    expect.stringMatching(/^tla-ts calls read only with .*fromText\(\)/),
  );
  expect(notes).not.toContainEqual(expect.stringMatching(/^tla-ts may miss what /));
});

it("counts no function that it calls only on the program's own literal calls", () => {
  const notes = frameModel(
    `${BOXES}${FROM_ANY}export const inspect = (value: any, box?: Box): string => String(value) + box?.kind;
export const start = (): string => inspect(1);
`,
    "/project/box.ts",
  ).notes;
  expect(notes).toContainEqual(
    expect.stringMatching(/^tla-ts calls inspect only on the program's own literal calls, .*: /),
  );
  expect(notes).toContainEqual(expect.stringMatching(/^tla-ts may miss what 1 function does /));
});

it("doesn't name a constructor that it calls without an optional parameter", () => {
  expect(
    getLines(
      `${BOXES}export const fromPair = (first: 1, second?: any): Box => ({ kind: String(first), open: () => String(second) });\n`,
    ),
  ).toEqual([]);
});

it.each([
  ["an object", "box: Box"],
  ["an object or nothing", "box: Box | undefined"],
  ["a list of objects", "boxes: readonly Box[]"],
])("doesn't name a constructor that takes %s of the type it builds", (_case, parameter) => {
  expect(
    getLines(
      `${BOXES}export const relabel = (${parameter}, value: any): Box => ({ kind: String(value), open: () => "again" });\n`,
    ),
  ).toEqual([]);
});

it("counts no function that takes another type of the same name", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-unbuilt-"));
  try {
    for (const side of ["left", "right"]) {
      writeFileSync(
        join(directory, `${side}.ts`),
        `export interface Box { readonly ${side}: number; open(): string }\n`,
      );
    }
    const source = `import type { Box as LeftBox } from "./left.ts";
import type { Box as RightBox } from "./right.ts";
interface Both extends LeftBox, RightBox {}
export const makeBoth = (): Both => ({ left: 1, right: 1, open: () => "both" });
export const fromAny = (value: any): LeftBox => ({ left: value, open: () => "any" });
export const readLeft = (box: LeftBox): number => box.left;
export const readRight = (box: RightBox): number => box.right;
`;
    const path = join(directory, "both.ts");
    writeFileSync(path, source);
    const notes = frameModel(source, path).notes;
    for (const name of ["readLeft", "readRight"]) {
      expect(notes).toContainEqual(
        expect.stringMatching(`^tla-ts calls ${name} with .*:= makeBoth\\(\\)$`),
      );
    }
    expect(notes).toContainEqual(expect.stringMatching(/^tla-ts may miss what 1 function does /));
  } finally {
    rmSync(directory, { recursive: true });
  }
});

it("names each default export that has no name of its own", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-unbuilt-"));
  try {
    writeFileSync(
      join(directory, "type.ts"),
      "export interface Box { readonly kind: string; open(): string }\n",
    );
    for (const [name, parameter] of [
      ["listed", ""],
      ["first", "one: any"],
      ["second", "two: any"],
    ]) {
      writeFileSync(
        join(directory, `${name}.ts`),
        `import type { Box } from "./type.ts";
export default (${parameter}): Box => ({ kind: "${name}", open: () => "open" });
`,
      );
    }
    const source = `import type { Box } from "./type.ts";
export { default as listed } from "./listed.ts";
export { default as first } from "./first.ts";
export { default as second } from "./second.ts";
export const read = (box: Box): number => box.kind.length;
`;
    const path = join(directory, "boxes.ts");
    writeFileSync(path, source);
    expect(frameModel(source, path).notes).toContain(
      'tla-ts may miss what 1 function does with other objects, such as one from import("./first.ts").default(one) or import("./second.ts").default(two): it can\'t list their arguments',
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
});

it("prints its line once, after the line about one object as two arguments", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "model.ts"),
    `import { TLA } from "tla";
${BOXES}${FROM_ANY}interface Lid { size: 1 }
export const isOther = TLA.forall((box: Box, lid: Lid) => (box as object) !== lid);
`,
  );
  const lines = runCli(directory, ["model.ts"])
    .stdout.split("\n")
    .filter((line) => /one object as both|with other objects/.test(line));
  expect(lines).toEqual([
    "tla-ts doesn't try one object as both of the values named here: isOther (box and lid)",
    "tla-ts may miss what 2 functions do with other objects, such as one from fromAny(value): it can't list its arguments",
  ]);
});
