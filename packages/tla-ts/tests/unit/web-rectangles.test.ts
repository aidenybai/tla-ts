import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNode = (id: number) => `[type |-> "object", id |-> ${id}]`;

const getStyles = (styles: Readonly<Record<string, string>>) =>
  [
    ...Object.entries({ "writing-mode": "horizontal-tb", ...styles }).map(
      (entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`,
    ),
    'LayoutBare @@ (N("direction") :> N("ltr"))',
  ].join(" @@ ");

const getBlockRect = (styles: Readonly<Record<string, string>>, stuck: string) => {
  const elements = [{ display: "block" }, { display: "inline" }, { display: "block", ...styles }];
  const known = elements.map(
    (own, index) => `(LayoutTarget(${getNode(index + 1)}) :> [used |-> ${getStyles(own)}])`,
  );
  const objects = elements.map(
    (_own, index) =>
      `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> ${index === 0 ? "Null" : getNode(index)}, next |-> Null, first |-> ${index === 2 ? "Null" : getNode(index + 2)}]]`,
  );
  return `LET Frag(k, id, x, y, w) == [k |-> k, node |-> [type |-> "object", id |-> id], x |-> x, y |-> y, w |-> w, h |-> 20, border |-> <<1, 1, 1, 1>>, padding |-> <<0, 5, 0, 5>>, scroll |-> <<0, 0>>, clip |-> <<>>]
      line == Frag("inline", 2, 6, 1, 0)
      got == [s |-> [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 4]]>>, objs |-> PackHeap(<<${objects.join(", ")}, [slots |-> [hasOverlays |-> FALSE, morphs |-> <<>>]]>>)], own |-> <<line>>, cx |-> [known |-> ${known.join(" @@ ")}],
              frags |-> <<Frag("box", 1, 0, 0, 212), line, ${stuck} @@ Frag("box", 3, 16, 11, 50)>>]
      piece == ViewPieces(got, line.node)[2]
  IN <<piece.x, piece.y, piece.w>>`;
};

const IS_STILL = "[isStill |-> TRUE]";
const TEN_PIXELS = "10px";

// https://drafts.csswg.org/cssom-view-1/#dom-element-getclientrects
it("spans the container of a block in an inline box, from where the block doesn't move", async () => {
  expect(
    await print(
      [
        getBlockRect({}, IS_STILL),
        getBlockRect({ position: "relative", top: TEN_PIXELS }, IS_STILL),
        getBlockRect({ position: "sticky" }, "[stuck |-> <<Absent, [shift |-> 10]>>]"),
      ],
      { isNative: false },
    ),
  ).toEqual(["<<6, 11, 200>>", `<<6, ${11 - 640}, 200>>`, "<<6, 1, 200>>"]);
});

it("measures each radius to a corner, and keeps the sides' ratio where one keyword gives both", async () => {
  const getRadius = (isAlone: string) =>
    `NumToInt(MathFloor(RimReach(N("closest-corner"), FALSE, ${isAlone}, <<NumFromInt(175), NumFromInt(100)>>, <<NumFromInt(250), NumFromInt(275)>>, 2)))`;
  expect(await print([getRadius("FALSE"), getRadius("TRUE")], { isNative: false })).toEqual([
    "125",
    "141",
  ]);
});

const getUncut = (styles: Readonly<Record<string, string>>, frags: string, place: number) =>
  `LET node == ${getNode(1)}
       frags == ${frags}
       got == [frags |-> frags, cx |-> [known |-> (LayoutTarget(node) :> [used |-> ${getStyles(styles)}])]]
       all == RimUncut(got, frags[${place}])
   IN IF all = Absent THEN Absent ELSE <<all.x, all.y, all.w, all.h>>`;

const getPieces = (wide: number, tall: number) =>
  `[i \\in 1..2 |-> [k |-> "box", node |-> node, x |-> i * 1000, y |-> 0, w |-> ${wide}, h |-> ${tall}, border |-> <<1, 1, 1, 1>>, padding |-> <<0, 0, 0, 0>>, piece |-> <<(i - 1) * 100, 150>>]]`;

const LINES = `[i \\in 1..3 |-> [k |-> "inline", node |-> node, x |-> 0, y |-> i * 20, w |-> i * 10, h |-> 20, ends |-> <<i = 1, i = 3>>]]`;

// https://drafts.csswg.org/css-break-3/#break-decoration
it("finds the whole box around a piece of it", async () => {
  const slice = { "box-decoration-break": "slice" };
  expect(
    await print(
      [
        getUncut(slice, getPieces(40, 100), 1),
        getUncut(slice, getPieces(40, 50), 2),
        getUncut({ ...slice, "writing-mode": "vertical-lr" }, getPieces(50, 40), 2),
        getUncut({ ...slice, "writing-mode": "vertical-rl" }, getPieces(50, 40), 2),
        getUncut({ "box-decoration-break": "clone" }, getPieces(40, 50), 2),
        getUncut(slice, LINES, 2),
        getUncut({ ...slice, direction: "rtl" }, LINES, 2),
      ],
      { isNative: false },
    ),
  ).toEqual([
    "<<0, 0, 40, 150>>",
    "<<0, -100, 40, 150>>",
    "<<-100, 0, 150, 40>>",
    "<<0, 0, 150, 40>>",
    "Absent",
    "<<-10, 0, 60, 20>>",
    "<<-30, 0, 60, 20>>",
  ]);
});

// https://drafts.csswg.org/css-transforms-1/#transform-box
it("takes a table with its captions as what a transform of the table is of", async () => {
  const getPart = (kind: string, top: number, height: number) =>
    `[k |-> "${kind}", node |-> 1, x |-> 0, y |-> ${top}, w |-> 640, h |-> ${height}, border |-> <<64, 64, 64, 64>>, padding |-> <<0, 0, 0, 0>>]`;
  const getArea = (display: string) =>
    `LayoutTurnArea(N("content-box"), LayoutWrapped(<<${getPart("box", 320, 640)}, ${getPart("inline", 0, 320)}>>, 1, N("display") :> N("${display}")))`;
  expect(await print([getArea("table"), getArea("block")], { isNative: false })).toEqual([
    "<<0, 0, 640, 960>>",
    "<<64, 384, 512, 512>>",
  ]);
});

// https://drafts.csswg.org/css-transforms-1/#transform-origin-property
it("measures an origin in the first part of an element without a box", async () => {
  const getArea = (kind: string) =>
    `LayoutTurnArea(N("border-box"), LayoutWrapped(<<[k |-> "${kind}", node |-> 1, x |-> 0, y |-> 64, w |-> 640, h |-> 320, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]>>, 1, N("display") :> N("inline")))`;
  expect(await print([getArea("inline"), getArea("text")], { isNative: false })).toEqual([
    "<<0, 64, 640, 320>>",
    "<<0, 64, 640, 320>>",
  ]);
});
