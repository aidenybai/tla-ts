import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getFirst = (items: string) =>
  `LET Box(word) == [node |-> [type |-> "object"], v |-> N("initial-letter") :> word]
  plain == [k |-> "open", box |-> Box(N("normal")), isEdge |-> TRUE]
  big == [k |-> "open", box |-> Box(N("3")), isEdge |-> TRUE]
  atom == [k |-> "atom", box |-> Box(N("3"))]
  text == [k |-> "text"]
  Space(isKept) == [k |-> "space", isKept |-> isKept]
IN InitialAt(<<${items}>>, 1)`;

// https://drafts.csswg.org/css-inline-3/#initial-letter-styling
it("finds a letter that nothing in its line comes before", async () => {
  const lines = [
    "big, text",
    "Space(FALSE), plain, big, text",
    "atom, text",
    "text, big, text",
    "Space(TRUE), big, text",
    "plain, text",
  ];
  expect(await print(lines.map(getFirst), { isNative: false })).toEqual([
    "1",
    "3",
    "1",
    "0",
    "0",
    "0",
  ]);
});

const getInitial = (top: number, tall: number) =>
  `[plain |-> 18, limit |-> 2, point |-> ${top}, top |-> ${top}, h |-> ${tall}, w |-> 80]`;

it("moves a line down for the letter that stands over it, and reaches as far as the letter", async () => {
  const getPlace = (top: number, tall: number) =>
    `LET one == ${getInitial(top, tall)} IN <<InitialPush(one, one.plain), InitialDeep(<<[k |-> "atom", initial |-> one]>>)>>`;
  expect(
    await print([getPlace(-16, 64), getPlace(-64, 64), getPlace(-40, 64)], { isNative: false }),
  ).toEqual(["<<0, 66>>", "<<48, 66>>", "<<24, 66>>"]);
});

const FLOATS = `<<[side |-> "left", x |-> 0, y |-> 2, w |-> 80, h |-> 64, contour |-> Absent, isInitial |-> TRUE]>>`;

it("keeps a float beside a letter, and one on the same side under it", async () => {
  const getTop = (side: string, clear: string) =>
    `InitialAside(${FLOATS}, [v |-> (N("float") :> N("${side}")) @@ (N("clear") :> N("${clear}"))], 24)`;
  expect(
    await print([getTop("right", "none"), getTop("right", "left"), getTop("left", "none")], {
      isNative: false,
    }),
  ).toEqual(["24", "24", "66"]);
});

it("makes a layout read a property that only some pages name", async () => {
  expect(
    await print(
      [
        `RareInText(N("initial-letter: 3")) = {N("initial-letter")}`,
        `RareInText(N("color: red"))`,
        `RareIn(<<[name |-> N("initial-letter")]>>) = {N("initial-letter")}`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "{}", "TRUE"]);
});
