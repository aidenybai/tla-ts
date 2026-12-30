import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const NODE = `[type |-> "object", id |-> 7]`;

const getBox = (isCrossed: boolean) =>
  `[k |-> "block", node |-> ${NODE}, v |-> N("height") :> N("auto"), kids |-> <<>>, turn |-> [a |-> 1, b |-> 1, isCrossed |-> ${isCrossed ? "TRUE" : "FALSE"}]]`;

const getEdged = (isCrossed: boolean, name: string) =>
  `LET edges == [margin |-> <<64, 0, 128, 0>>, border |-> LayoutFlush, padding |-> <<0, 0, 320, 0>>]
      v == ModeEdged(${getBox(isCrossed)}, edges).v
  IN IF N("${name}") \\in DOMAIN v THEN v[N("${name}")] = N("5px") ELSE "unset"`;

const getCell = (height: string, most: string) =>
  `LET content == [k |-> "block", node |-> Null, v |-> <<>>, kids |-> <<>>, turn |-> [a |-> 1, b |-> 1, isCrossed |-> TRUE]]
      cell == [node |-> ${NODE}, kids |-> <<content>>, v |-> (N("height") :> N("${height}")) @@ (N("max-height") :> N("${most}")) @@ LayoutBare]
  IN TableAcrossed([across |-> 640], cell, 0).across`;

it.each([true, false])("limits the lines of orthogonal boxes (native: %s)", async (isNative) => {
  expect(
    await print(
      [
        getEdged(true, "padding-bottom"),
        getEdged(false, "padding-bottom"),
        getCell("auto", "none"),
        getCell("auto", "4px"),
        getCell("6px", "8px"),
        getCell("20px", "none"),
      ],
      isNative,
    ),
  ).toEqual(["TRUE", `"unset"`, "640", "256", "384", "640"]);
});
