import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getLine = (text: string) => {
  const items = [...text].map(
    (_value, index) =>
      `CaretItem("char", ${text.charCodeAt(index)}, WebPoint(1, ${index}), WebPoint(1, ${index + 1}))`,
  );
  return `[items |-> <<${items.join(", ")}>>, left |-> Absent, right |-> Absent]`;
};

const getSteps = (text: string, start: number, isRight: boolean) => {
  const flag = isRight ? "TRUE" : "FALSE";
  const step = (caret: string) => `CaretAside(<<${getLine(text)}>>, ${caret}, TRUE, ${flag})`;
  const first = step(`[line |-> 1, at |-> ${start}]`);
  const second = step(first);
  return [first, second, step(second)].map((caret) => `${caret}.at`);
};

it("steps a caret through Hebrew within English as the screen shows it", async () => {
  const text = "Hello אבגדהו World";
  expect(await print([...getSteps(text, 4, true), ...getSteps(text, 14, false)], true)).toEqual([
    "5",
    "6",
    "11",
    "13",
    "12",
    "7",
  ]);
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
      true,
    ),
  ).toEqual(["7", "10", "7", "18", "17", "18"]);
});
