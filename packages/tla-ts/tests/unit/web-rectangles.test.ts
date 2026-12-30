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
      false,
    ),
  ).toEqual(["<<6, 11, 200>>", `<<6, ${11 - 640}, 200>>`, "<<6, 1, 200>>"]);
});

it("measures each radius to a corner, and keeps the sides' ratio where one keyword gives both", async () => {
  const getRadius = (isAlone: string) =>
    `NumToInt(MathFloor(RimReach(N("closest-corner"), FALSE, ${isAlone}, <<NumFromInt(175), NumFromInt(100)>>, <<NumFromInt(250), NumFromInt(275)>>, 2)))`;
  expect(await print([getRadius("FALSE"), getRadius("TRUE")], false)).toEqual(["125", "141"]);
});
