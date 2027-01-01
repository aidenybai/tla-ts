import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const PLACES = ["first", "forced", "soft"];

const getIndents = (indent: string, options: { isLater?: boolean } = {}) => {
  const later = options.isLater ? "isLater |-> TRUE, " : "";
  const box = `[${later}v |-> (N("text-indent") :> N("${indent}"))]`;
  return `<<${PLACES.map((place) => `LayoutIndent(${box}, 12800, "${place}")`).join(", ")}>>`;
};

it("indents the lines that text-indent names", async () => {
  expect(
    await print(
      [
        getIndents("10px"),
        getIndents("25%"),
        getIndents("10px each-line"),
        getIndents("10px hanging"),
        getIndents("10px hanging each-line"),
        getIndents("0px"),
      ],
      { isNative: false },
    ),
  ).toEqual([
    "<<640, 0, 0>>",
    "<<3200, 0, 0>>",
    "<<640, 640, 0>>",
    "<<0, 640, 640>>",
    "<<0, 0, 640>>",
    "<<0, 0, 0>>",
  ]);
});

it("indents a block's text after another block only as a line of its own", async () => {
  expect(
    await print(
      [getIndents("10px", { isLater: true }), getIndents("10px each-line", { isLater: true })],
      { isNative: false },
    ),
  ).toEqual(["<<0, 0, 0>>", "<<640, 640, 0>>"]);
});

it("knows where a line crosses the ink of Ahem's letters", async () => {
  const font = "[ascent |-> 80, descent |-> 20]";
  const getInked = (letter: string) =>
    `<<${["<<0, 10>>", "<<78, 80>>", "<<80, 90>>", "<<100, 110>>"].map((line) => `SketchIsInked(${letter.codePointAt(0)}, ${font}, ${line}[1], ${line}[2])`).join(", ")}>>`;
  expect(await print(["X", "p", "É", " "].map(getInked), { isNative: false })).toEqual([
    "<<TRUE, TRUE, TRUE, FALSE>>",
    "<<FALSE, FALSE, TRUE, FALSE>>",
    "<<TRUE, TRUE, FALSE, FALSE>>",
    "<<FALSE, FALSE, FALSE, FALSE>>",
  ]);
});

it("draws one line through combined text, as wide as an upright letter", async () => {
  const getPlaced = (isFirst: boolean) => {
    const upright = `[isFirst |-> ${isFirst ? "TRUE" : "FALSE"}, mode |-> N("vertical-rl"), font |-> "tall"]`;
    const text = `[x |-> 10, y |-> 20, w |-> 5, h |-> 16, mode |-> N("horizontal-tb"), font |-> "flat", line |-> <<0 - 3, 1, 16, 14>>, upright |-> ${upright}]`;
    return `LET one == SketchUpright(${text}) IN <<one.x, one.y, one.w, one.h, one.font>>`;
  };
  expect(await print([getPlaced(true), getPlaced(false)], { isNative: false })).toEqual([
    '<<7, 21, 16, 14, "tall">>',
    '<<7, 21, 16, 0, "tall">>',
  ]);
});

it("keeps a space that comes before preserved ones which an edge holds back", async () => {
  const getItem = (kind: string, rest: string) =>
    `[k |-> "${kind}", rest |-> "${rest}", w |-> 8, from |-> 1, to |-> 2]`;
  const getRests = (edge: number) =>
    `LET line == LayoutHung(<<${getItem("text", "stay")}, ${getItem("space", "drop")}, ${getItem("space", "hang")}, [k |-> "close", w |-> ${edge}]>>)
IN <<line[2].rest, line[2].w, line[3].rest>>`;
  expect(await print([getRests(16), getRests(0)], { isNative: false })).toEqual([
    '<<"drop", 8, "hang">>',
    '<<"hung", 8, "hung">>',
  ]);
});
