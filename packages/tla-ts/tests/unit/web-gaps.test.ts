import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const FLAGS = "isAuto |-> TRUE, isLoose |-> FALSE, isNested |-> FALSE";

const getGap = (axis: number, edges: string) => {
  const [low, high, start, end] = edges.split(" ");
  return `[axis |-> ${axis}, low |-> ${low}, high |-> ${high}, from |-> ${start}, to |-> ${end}, n |-> 0, of |-> 1]`;
};

const getDecor = (kind: string, gaps: readonly string[], items = "") =>
  `[kind |-> "${kind}", isRight |-> FALSE, axis |-> 0, room |-> 0, gaps |-> <<${gaps.join(", ")}>>, items |-> <<${items}>>]`;

const getItem = (left: number, top: number, right: number, bottom: number) =>
  `[lows |-> <<${left}, ${top}>>, highs |-> <<${right}, ${bottom}>>]`;

const STRIP =
  "[from |-> 0, leads |-> <<>>, tall |-> 100, isWhole |-> FALSE, short |-> Absent, longs |-> <<>>, shut |-> Absent]";

const GRID = getDecor("grid", [getGap(1, "100 120 0 220"), getGap(2, "100 120 0 220")]);

const SPANNED = getDecor(
  "grid",
  [getGap(1, "100 120 0 220"), getGap(2, "100 120 0 220")],
  [getItem(0, 0, 220, 100), getItem(0, 120, 100, 220), getItem(120, 120, 220, 220)].join(", "),
);

const getSegments = (decor: string) => `DecorSegments(${decor}, ${decor}.gaps[1], FALSE, FALSE)`;

const getJoined = (decor: string, way: string) =>
  `DecorJoined(${decor}.items, ${decor}.gaps[1], ${getSegments(decor)}, "${way}")`;

const getEntry = (first: number, last: number, size: number, lean = "GridUpright") =>
  `[first |-> ${first}, last |-> ${last}, least |-> ${size}, floor |-> 0, low |-> ${size}, high |-> ${size}, lean |-> ${lean}, ${FLAGS}]`;

const getLow = (reach: number) => `[side |-> "low", reach |-> ${reach}]`;

const SHARED =
  "[count |-> 3, rim |-> <<30, 40>>, slack |-> 5, names |-> <<{}, {}, {}, {}>>, tracks |-> <<>>]";

const evaluate = async (expressions: readonly string[]) => print(expressions, { isNative: false });

it("finds the gaps between spans whichever comes first", async () => {
  expect(
    await evaluate([
      "LET one == GapsBetween(1, <<0, 60>>, <<70, 130>>, <<0, 50>>, 0, 1) IN <<one.low, one.high>>",
      "LET one == GapsBetween(1, <<70, 130>>, <<0, 60>>, <<0, 50>>, 0, 1) IN <<one.low, one.high>>",
      "LET one == GapsBetween(1, <<0, 60>>, <<40, 100>>, <<0, 50>>, 0, 1) IN <<one.low, one.high>>",
      "Len(GapsAlong(1, <<<<0, 60>>, <<70, 130>>, <<140, 200>>>>, <<0, 50>>, 0, 2))",
      "GapsAlong(1, <<>>, <<0, 50>>, 0, 2)",
    ]),
  ).toEqual(["<<60, 70>>", "<<60, 70>>", "<<40, 60>>", "2", "<<>>"]);
});

it("drops the gutters at a break and cuts the gaps that cross one", async () => {
  const getKept = (gap: string) =>
    `LET kept == GapsKept(${STRIP}, ${getDecor("grid", [gap])}).gaps IN [i \\in DOMAIN kept |-> <<kept[i].from, kept[i].to>>]`;
  expect(
    await evaluate([
      getKept(getGap(2, "40 50 0 60")),
      getKept(getGap(2, "95 105 0 60")),
      getKept(getGap(1, "40 50 0 250")),
      getKept(getGap(1, "40 50 20 100")),
    ]),
  ).toEqual([
    "<<<<0, 60>>>>",
    "<<>>",
    "<<<<0, 100>>, <<100, 200>>, <<200, 250>>>>",
    "<<<<20, 100>>>>",
  ]);
});

it("splits a gap at its junctions and joins the parts that no item crosses", async () => {
  const getEnds = (decor: string) =>
    `LET own == ${getSegments(decor)} IN [i \\in DOMAIN own |-> <<own[i].from, own[i].to>>]`;
  expect(
    await evaluate([
      getEnds(GRID),
      getJoined(GRID, "none"),
      getJoined(GRID, "normal"),
      getJoined(GRID, "intersection"),
      getJoined(SPANNED, "normal"),
    ]),
  ).toEqual([
    "<<<<0, 100>>, <<120, 220>>>>",
    "<<<<1, 2>>>>",
    "<<<<1, 2>>>>",
    "<<<<1, 1>>, <<2, 2>>>>",
    "<<<<2, 2>>>>",
  ]);
});

it("moves the items of a track that share a baseline", async () => {
  const getMoved = (entries: readonly string[], isBackward: string) =>
    `LET moved == GridShimmed(<<${entries.join(", ")}>>, ${isBackward}) IN [i \\in DOMAIN moved |-> moved[i].low]`;
  const entries = [
    getEntry(1, 1, 50, getLow(10)),
    getEntry(1, 2, 60, getLow(25)),
    getEntry(1, 1, 70),
  ];
  expect(await evaluate([getMoved(entries, "FALSE"), getMoved(entries, "TRUE")])).toEqual([
    "<<65, 60, 70>>",
    "<<50, 60, 70>>",
  ]);
});

it("keeps the items of a subgrid in its explicit grid", async () => {
  const getBounded = (lines: string) => `SubgridBounded(${SHARED}, ${lines})`;
  expect(
    await evaluate([
      getBounded("<<2, 9>>"),
      getBounded("<<-3, 1>>"),
      getBounded("<<6, 8>>"),
      getBounded("<<Absent, 5>>"),
      "SubgridBounded(Absent, <<2, 9>>)",
    ]),
  ).toEqual(["<<2, 4>>", "<<1, 2>>", "<<3, 4>>", "<<Absent, 3>>", "<<2, 9>>"]);
});

it("shares half of the difference of the gutters out to both sides of a line", async () => {
  expect(
    await evaluate([
      `<<SubgridLead(${SHARED}, 1), SubgridLead(${SHARED}, 2), SubgridTail(${SHARED}, 2), SubgridTail(${SHARED}, 3)>>`,
    ]),
  ).toEqual(["<<30, 2, 3, 40>>"]);
});
