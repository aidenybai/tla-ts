import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const NODE = `[type |-> "object", id |-> 7]`;

const getBox = (isCrossed: boolean) =>
  `[k |-> "block", node |-> ${NODE}, v |-> (N("height") :> N("auto")) @@ (N("box-sizing") :> N("content-box")), kids |-> <<>>, turn |-> [a |-> 1, b |-> 1, isCrossed |-> ${isCrossed ? "TRUE" : "FALSE"}]]`;

const getEdged = (options: { isCrossed: boolean }, name: string) =>
  `LET edges == [margin |-> <<64, 0, 128, 0>>, border |-> LayoutFlush, padding |-> <<0, 0, 320, 0>>]
      v == ModeEdged(${getBox(options.isCrossed)}, edges).v
  IN IF N("${name}") \\in DOMAIN v THEN v[N("${name}")] = N("5px") ELSE "unset"`;

const getCell = (height: string, most: string) =>
  `LET content == [k |-> "block", node |-> Null, v |-> <<>>, kids |-> <<>>, turn |-> [a |-> 1, b |-> 1, isCrossed |-> TRUE]]
      cell == [node |-> ${NODE}, kids |-> <<content>>, v |-> (N("height") :> N("${height}")) @@ (N("max-height") :> N("${most}")) @@ LayoutBare]
  IN TableAcrossed([across |-> 640], cell, 0).across`;

it.each([true, false])("limits the lines of orthogonal boxes (native: %s)", async (isNative) => {
  expect(
    await print(
      [
        getEdged({ isCrossed: true }, "padding-bottom"),
        getEdged({ isCrossed: false }, "padding-bottom"),
        getCell("auto", "none"),
        getCell("auto", "4px"),
        getCell("6px", "8px"),
        getCell("20px", "none"),
      ],
      { isNative },
    ),
  ).toEqual(["TRUE", `"unset"`, "640", "256", "384", "640"]);
});

it("takes percent paddings from the height that percentages in a box are of", async () => {
  const getPadded = (sizing: string) =>
    `LET box == [k |-> "atom", node |-> ${NODE}, kids |-> <<>>, turn |-> [a |-> 0, b |-> 0, isCrossed |-> FALSE],
                 v |-> (N("box-sizing") :> N("${sizing}")) @@ (N("padding-top") :> N("100%")) @@ (N("padding-bottom") :> N("0px"))]
         edges == [margin |-> LayoutFlush, border |-> LayoutFlush, padding |-> <<1600, 0, 0, 0>>]
     IN ModeEdged(box, edges).v[N("padding-top")] = N("25px")`;
  expect(
    await print([getPadded("border-box"), getPadded("content-box")], { isNative: false }),
  ).toEqual(["TRUE", "FALSE"]);
});

it("gives a box a width from its height where lines in it run down", async () => {
  const getPassed = (
    options: { isCrossed: boolean },
    height: string,
    display: string,
    flow: string,
  ) =>
    `LET v == (N("width") :> N("auto")) @@ (N("aspect-ratio") :> N("auto"))
         kid == [k |-> "block", node |-> ${NODE}, display |-> N("block"), flow |-> "${flow}", kids |-> <<>>, v |-> (N("height") :> N("${height}")) @@ v]
         turned == [turn |-> [a |-> 1, b |-> 1, isCrossed |-> ${options.isCrossed ? "TRUE" : "FALSE"}]] @@ kid
     IN GridPasses([k |-> "block", node |-> ${NODE}, display |-> N("${display}"), flow |-> "flow", kids |-> <<turned>>, v |-> v])`;
  expect(
    await print(
      [
        getPassed({ isCrossed: true }, "auto", "flex", "flow"),
        getPassed({ isCrossed: true }, "50%", "block", "flow"),
        getPassed({ isCrossed: true }, "auto", "flex", "positioned"),
        getPassed({ isCrossed: false }, "auto", "flex", "flow"),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE"]);
});
