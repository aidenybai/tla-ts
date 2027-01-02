import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const GRID =
  "[grid |-> [items |-> <<1, 2, 3, 4>>, firsts |-> <<<<2, 1>>, <<1, 2>>, <<1, 1>>, <<2, 1>>>>]]";
const LANES = "[grid |-> [items |-> <<1, 2, 3>>, firsts |-> <<<<2, 0>>, <<1, 90>>, <<1, 0>>>>]]";
const FLEX = "[flexed |-> <<<<1, 2>>, <<3>>>>]";

const getOrder = (word: string, frag: string, styles: Record<string, string>) =>
  `FocusBoxes(N("${word}"), ${frag}, ${Object.entries(styles)
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`)
    .join(" @@ ")})`;

const grid = { display: "grid" };
const lanes = {
  display: "grid-lanes",
  "grid-template-columns": "40px 40px",
  "grid-template-rows": "none",
};
const flex = { display: "flex", "flex-direction": "row-reverse", "flex-wrap": "wrap-reverse" };

const ORDERS: readonly (readonly [string, string])[] = [
  [getOrder("grid-order", GRID, grid), "<<1, 2, 3, 4>>"],
  [getOrder("grid-rows", GRID, grid), "<<3, 1, 4, 2>>"],
  [getOrder("grid-columns", GRID, grid), "<<3, 2, 1, 4>>"],
  [getOrder("grid-lanes-track", LANES, lanes), "<<3, 2, 1>>"],
  [getOrder("grid-lanes-flow", LANES, lanes), "<<3, 1, 2>>"],
  [getOrder("grid-lanes-flow", GRID, grid), "Absent"],
  [getOrder("flex-flow", FLEX, flex), "<<1, 2, 3>>"],
  [getOrder("flex-visual", FLEX, flex), "<<3, 2, 1>>"],
  [getOrder("grid-rows", FLEX, flex), "Absent"],
  [getOrder("source-order", '[k |-> "box"]', { display: "block" }), "<<>>"],
  [getOrder("source-order", '[k |-> "box"]', { display: "table" }), "Absent"],
];

// https://drafts.csswg.org/css-display-4/#reading-flow
it("orders the boxes of a container by its reading flow", async () => {
  const printed = await print(
    ORDERS.map((order) => order[0]),
    { isNative: false },
  );
  expect(printed).toEqual(ORDERS.map((order) => order[1]));
});
