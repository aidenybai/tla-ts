import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";

const BOXES = `interface Box { readonly kind: string; open(): string }
export const fromText = (text: "a"): Box => ({ kind: text, open: () => text });
`;

const READ = "export const read = (box: Box): number => box.kind.length;\n";

const getLines = (source: string) =>
  frameModel(`${BOXES}${source}`, "/project/box.ts").notes?.filter((line) =>
    line.startsWith("tla-ts calls read "),
  );

it.each([
  [
    "a constructor that takes a union of values that TLC can't compare",
    'export const fromList = (list: (string | number)[] | undefined): Box => ({ kind: "list", open: () => String(list) });\n',
    "tla-ts calls read with Box := fromText(text), without fromList(list), whose arguments mix values that TLC can't compare",
  ],
  [
    "a constructor that it calls without the optional parameter that holds them",
    'export const fromPair = (first: 1, pair?: [] | { a?: 1 }): Box => ({ kind: "pair", open: () => String(pair) });\n',
    "tla-ts calls read with Box := fromText(text), fromPair(first), without fromPair(first, pair), whose arguments mix values that TLC can't compare",
  ],
  [
    "two constructors in one line",
    `export const fromList = (list: (string | number)[] | undefined): Box => ({ kind: "list", open: () => String(list) });
export const fromPair = (pair: [] | { a?: 1 }): Box => ({ kind: "pair", open: () => String(pair) });
`,
    "tla-ts calls read with Box := fromText(text), without fromList(list), fromPair(pair), whose arguments mix values that TLC can't compare",
  ],
])("names %s", (_case, constructors, line) => {
  expect(getLines(`${constructors}${READ}`)).toEqual([line]);
});

it("names no constructor that takes values tla-ts can't list for another reason", () => {
  expect(
    getLines(
      `export const fromAny = (value: any): Box => ({ kind: String(value), open: () => "any" });\n${READ}`,
    ),
  ).toEqual(["tla-ts calls read with Box := fromText(text)"]);
});

it("names no constructor that a later pass calls", () => {
  expect(
    frameModel(
      `interface Wrapped<Value> { readonly value: Value; isWrapped(): boolean }
interface Part { readonly a: string; name(): string }
interface Box { readonly kind: string; open(): string }
const wrap = <Value>(value: Value): Wrapped<Value> => ({ value, isWrapped: () => true });
export const run = <Value>(wrapped: Wrapped<Value>): Value => wrapped.value;
export const makePart = (text: "a"): Wrapped<Part> => wrap({ a: text, name: () => text });
export const fromPart = (part: { a: 1 } | Part): Box => ({ kind: String(part.a), open: () => "box" });
export const read = (box: Box): number => box.kind.length;
`,
      "/project/box.ts",
    ).notes?.filter((line) => line.startsWith("tla-ts calls read ")),
  ).toEqual([expect.stringMatching(/Box := fromPart\(part\)$/)]);
});

it("writes a union as the spec does, whatever order an import writes it in", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-constructors-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(
    join(directory, "cell.ts"),
    `export class Cell<Value> { constructor(readonly value: Value) {} }
export const flip = (value: "y" | "x") => value;
`,
  );
  expect(
    frameModel(
      `import { Cell, flip } from "./cell.ts";
let last = "a";
export const wrap = (input: { cell: Cell<"x" | "y"> }) => { last = flip(input.cell.value); };
`,
      join(directory, "wrap.ts"),
    ).notes?.filter((line) => line.startsWith("tla-ts calls wrap ")),
  ).toEqual(['tla-ts calls wrap with Cell<"x" | "y"> := new Cell(value)']);
});
