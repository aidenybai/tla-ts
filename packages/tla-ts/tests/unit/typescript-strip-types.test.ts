import { stripTypeScriptTypes } from "node:module";
import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { stripTypes } from "../../src/typescript/spec/strip-types";

const strip = (source: string) =>
  stripTypes(ts.createSourceFile("spec.ts", source, ts.ScriptTarget.ESNext, true));

const SOURCE = `type Café = { "é": 1; "\u{1F600}": "ω" | "　" };
interface Shape<T extends string = "日本"> { readonly kind: T; area?(scale: number): number }
declare const host: { readonly name: string };
let total: number = 0, label!: string;
const pick = <K extends keyof Café,>(key: K): Café[K] => ({}) as never;
const wait = async <
  T,
>(value: T): Promise<T> => value;
class Box<T> implements Shape<"日本"> { kind = "日本" as const; private value?: T; constructor(size: number) { this.size = size; } size: number; }
export type { Café };
function sum(values: readonly number[]): number { return values.reduce((left, right) => left + right, total) }
`;

const TYPED_ARROWS = `const f = (x: number)
  : "é" => x;
const g = (x: number)
  : "\u{1F600}" => x;
`;

describe("the stripping of a file's types", () => {
  it("writes what Node's stripTypeScriptTypes writes", () => {
    expect(strip(SOURCE)).toBe(stripTypeScriptTypes(SOURCE));
  });

  it("keeps the text's length, in UTF-16, and its lines", () => {
    const stripped = strip(SOURCE);
    expect(stripped.length).toBe(SOURCE.length);
    expect(stripped.split("\n").length).toBe(SOURCE.split("\n").length);
  });

  it("writes what Node writes where it overwrites characters across a long file", () => {
    const source = Array.from({ length: 40 }, () => `${SOURCE}${TYPED_ARROWS}`).join("");
    expect(strip(source)).toBe(stripTypeScriptTypes(source));
  });
});
