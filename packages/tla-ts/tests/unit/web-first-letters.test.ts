import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getSpan = (text: string) =>
  `LetterSpan([units |-> ${`<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`}, start |-> 1, v |-> N("white-space-collapse") :> N("collapse")], FALSE)`;

it("takes the punctuation around a letter, with the marks on it", async () => {
  expect(
    await print(["abc", '"a" b', "\u104e\u0300T\u0300\u104e\u0300est"].map(getSpan), {
      isNative: false,
    }),
  ).toEqual(["<<1, 2>>", "<<1, 4>>", "<<1, 7>>"]);
});

it("takes punctuation alone where the letter is in another element", async () => {
  expect(await print(['"', '" '].map(getSpan), { isNative: false })).toEqual([
    "<<1, 2>>",
    "<<1, 2>>",
  ]);
});

it("keeps consonants together that a virama joins", async () => {
  expect(
    await print(
      [
        "\u0938\u094d\u0925\u0932",
        "\u0937\u094d\u0915\u094d\u0930\u0938",
        "\u0b95\u0bcd\u0b95",
      ].map(getSpan),
      { isNative: false },
    ),
  ).toEqual(["<<1, 4>>", "<<1, 6>>", "<<1, 3>>"]);
});
