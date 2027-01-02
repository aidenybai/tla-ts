import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getLine = (text: string) => {
  const items = [...text].map(
    (_value, index) =>
      `CaretItem("char", ${text.charCodeAt(index)}, WebPoint(1, ${index}), WebPoint(1, ${index + 1}))`,
  );
  return `[items |-> <<${items.join(", ")}>>, left |-> Absent, right |-> Absent]`;
};

const getSteps = (text: string, start: number, options: { isRight: boolean }) => {
  const flag = options.isRight ? "TRUE" : "FALSE";
  const step = (caret: string) => `CaretAside(<<${getLine(text)}>>, ${caret}, TRUE, ${flag})`;
  const first = step(`[line |-> 1, at |-> ${start}]`);
  const second = step(first);
  return [first, second, step(second)].map((caret) => `${caret}.at`);
};

it("steps a caret through Hebrew within English as the screen shows it", async () => {
  const text = "Hello אבגדהו World";
  expect(
    await print(
      [...getSteps(text, 4, { isRight: true }), ...getSteps(text, 14, { isRight: false })],
      { isNative: true },
    ),
  ).toEqual(["5", "6", "11", "13", "12", "7"]);
});

it("moves by words, marks and sentences", async () => {
  const lines = `<<${getLine("One two+++ three. Four")}>>`;
  const getCaret = (place: number) => `[line |-> 1, at |-> ${place}]`;
  expect(
    await print(
      [
        `CaretByWord(${lines}, ${getCaret(3)}, TRUE).at`,
        `CaretByWord(${lines}, ${getCaret(7)}, TRUE).at`,
        `CaretByWord(${lines}, ${getCaret(10)}, FALSE).at`,
        `CaretBySentence(${lines}, ${getCaret(5)}, TRUE, FALSE).at`,
        `CaretBySentence(${lines}, ${getCaret(5)}, TRUE, TRUE).at`,
        `CaretBySentence(${lines}, ${getCaret(20)}, FALSE, FALSE).at`,
      ],
      { isNative: true },
    ),
  ).toEqual(["7", "10", "7", "18", "17", "18"]);
});

const getSpans = (text: string, places: number[]) => {
  const units = [...text].map((letter) => letter.charCodeAt(0)).join(", ");
  return places.map((place) => `CaretSpan(<<${units}>>, ${place})`);
};

// https://www.unicode.org/reports/tr29/#Word_Boundaries
it("finds the word that a double click selects, as Chromium does", async () => {
  const text = "one two-three four_5 it's 3.14, (x) end";
  expect(
    await print(getSpans(text, [0, 3, 5, 7, 14, 23, 27, 30, 32, 39]), { isNative: true }),
  ).toEqual([
    "<<0, 3>>",
    "<<3, 4>>",
    "<<4, 7>>",
    "<<7, 8>>",
    "<<14, 20>>",
    "<<21, 25>>",
    "<<26, 30>>",
    "<<30, 31>>",
    "<<32, 33>>",
    "<<39, 39>>",
  ]);
});

it("finds the paragraph that a triple click selects in a field", async () => {
  const units = "<<97, 98, 10, 99, 10>>";
  const places = [0, 2, 3, 5];
  expect(
    await print(
      places.map((place) => `CaretParagraph(${units}, ${place})`),
      { isNative: true },
    ),
  ).toEqual(["<<0, 3>>", "<<0, 3>>", "<<3, 5>>", "<<5, 5>>"]);
});
