import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getKid = (float: string, clear: string, kids = "<<>>") =>
  `[k |-> "block", node |-> [type |-> "object", id |-> 7], flow |-> IF "${float}" = "none" THEN "flow" ELSE "float", kids |-> ${kids}, v |-> (N("float") :> N("${float}")) @@ (N("clear") :> N("${clear}")) @@ (N("direction") :> N("ltr"))]`;

const FLOATS = `<<[side |-> "left", x |-> 0, y |-> 0, w |-> 50, h |-> 10, contour |-> Absent], [side |-> "right", x |-> 80, y |-> 5, w |-> 20, h |-> 25, contour |-> Absent]>>`;

const getFit = (width: number) => `LayoutFit(${FLOATS}, 0, ${width}, 10, 0, 100)`;

const getText = (codes: string, spacing: string) =>
  `LET style == (N("font-size") :> N("10px")) @@ (N("font-family") :> N("Ahem")) @@ (N("line-height") :> N("1")) @@ (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("${spacing}")) @@ LayoutBare
  IN LayoutRunWidth(style, ${codes}, <<>>, 1, Len(${codes}) + 1) \\div 64`;

const CASES: readonly (readonly [string, string])[] = [
  [getFit(30), "[y |-> 0, left |-> 50, right |-> 80]"],
  [getFit(60), "[y |-> 10, left |-> 0, right |-> 80]"],
  [getFit(100), "[y |-> 30, left |-> 0, right |-> 100]"],
  [`LayoutCleared(${FLOATS}, N("left"), 0)`, "10"],
  [`LayoutCleared(${FLOATS}, N("both"), 0)`, "30"],
  [`LayoutClears(${getKid("none", "left")}, {"right"})`, "FALSE"],
  [`LayoutClears(${getKid("none", "both")}, {"right"})`, "TRUE"],
  [`LayoutPast(<<${getKid("none", "left")}>>, LayoutFree).isCleared`, "FALSE"],
  [
    `LayoutPast(<<${getKid("left", "none")}, ${getKid("none", "none", `<<${getKid("none", "left")}>>`)}>>, LayoutFree).isCleared`,
    "TRUE",
  ],
  [getText("<<88, 160, 88>>", "0px"), "30"],
  [getText("<<88, 160, 88>>", "5px"), "35"],
  [getText("<<88, 4961, 88>>", "5px"), "35"],
  [getText("<<88, 8195, 88>>", "5px"), "30"],
];

it.each([true, false])("places blocks and text beside floats (native: %s)", async (isNative) => {
  const printed = await print(
    CASES.map((one) => one[0]),
    isNative,
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});

// https://drafts.csswg.org/css-overflow-3/#scrollable
it("scrolls to no box without an area that isn't in the flow", async () => {
  const getNought = (position: string, width: number, height: number) =>
    `LayoutIsNought([k |-> "box", w |-> ${width}, h |-> ${height}, v |-> N("position") :> N("${position}")])`;
  expect(
    await print(
      [
        getNought("relative", 0, 0),
        getNought("absolute", 0, 64),
        getNought("relative", 0, 64),
        getNought("static", 0, 0),
        getNought("absolute", 64, 64),
      ],
      false,
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "FALSE"]);
});

it("keeps the floats after a space on the line before", async () => {
  const text = `[k |-> "text", isEnd |-> FALSE]`;
  const space = `[k |-> "space", isEnd |-> TRUE]`;
  const forced = `[k |-> "break", isEnd |-> TRUE]`;
  const open = `[k |-> "open", isEnd |-> FALSE]`;
  const close = `[k |-> "close", isEnd |-> FALSE]`;
  const getLoose = (flow: string) =>
    `[k |-> "loose", isEnd |-> FALSE, box |-> [flow |-> "${flow}"]]`;
  const getEnd = (items: readonly string[]) => `LayoutChunkEnd(<<${items.join(", ")}>>, 1)`;
  const float = getLoose("float");
  expect(
    await print(
      [
        getEnd([text, space, float, text]),
        getEnd([text, space, open, float, close, text]),
        getEnd([text, space, open, float, text, close]),
        getEnd([text, forced, float, text]),
        getEnd([text, space, getLoose("positioned"), text]),
      ],
      false,
    ),
  ).toEqual(["3", "5", "2", "2", "2"]);
});
