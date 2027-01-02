import { expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";

const SYMBOLS = `declare const token: unique symbol;
declare const keys: { readonly inner: unique symbol };
declare namespace Other { const token: unique symbol }
`;

it.each([
  ["a symbol", "{ readonly [token]: 1 }", "[token]"],
  ["a symbol that an object holds", "{ readonly [keys.inner]: 1 }", "[keys.inner]"],
  ["a symbol of the language", "{ readonly [Symbol.iterator]: 1 }", "[Symbol.iterator]"],
  ["a string", '{ readonly "a-b": 1 }', "a-b"],
  [
    "one of two symbols with the same name",
    "Record<typeof token | typeof Other.token, 1>",
    "[token] of /project/item.ts:1",
  ],
  [
    "the same one of them when the type writes it last",
    "Record<typeof Other.token, 1> & Record<typeof token, 1>",
    "[token] of /project/item.ts:1",
  ],
])("names a field keyed by %s", (_case, type, name) => {
  const notes = frameModel(
    `${SYMBOLS}type Item = ${type};\nexport const inspect = (item: Item): 0 => 0;\n`,
    "/project/item.ts",
  ).notes;
  expect(notes?.join("\n")).toContain(`TLA+ can't name the field ${name}`);
  expect(notes?.join("\n")).not.toContain("__@");
});
