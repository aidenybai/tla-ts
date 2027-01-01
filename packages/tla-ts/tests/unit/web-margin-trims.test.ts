import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getBox = (trim: string, display: string) =>
  `[k |-> "block", node |-> [type |-> "object", id |-> 1], display |-> N("${display}"), kids |-> <<>>, v |-> (N("margin-trim") :> N("${trim}")) @@ (N("display") :> N("${display}"))]`;

// https://drafts.csswg.org/css-box-4/#margin-trim-block
it("trims the block margins at the ends that margin-trim names", async () => {
  const printed = await print(
    [
      ["none", "block"],
      ["block", "block"],
      ["block-start", "flow-root"],
      ["block-end", "block"],
      ["block", "flex"],
      ["block", "grid"],
    ].map((row) => `MarginTrimSides(${getBox(row[0], row[1])})`),
    { isNative: false },
  );
  expect(printed).toEqual(["{}", "{1, 3}", "{1}", "{3}", "{}", "{}"]);
});

it("keeps the margins of the sides that aren't trimmed", async () => {
  const kid = `[node |-> [type |-> "object", id |-> 1], v |-> (N("margin-top") :> N("8px")) @@ (N("margin-bottom") :> N("9px"))]`;
  const printed = await print(
    ["{1}", "{3}"].map(
      (sides) =>
        `LET v == MarginTrimOwn(${kid}, ${sides}).v IN <<v[N("margin-top")] = N("0px"), v[N("margin-bottom")] = N("0px"), N("-trimmed") \\in DOMAIN v>>`,
    ),
    { isNative: false },
  );
  expect(printed).toEqual(["<<TRUE, FALSE, TRUE>>", "<<FALSE, TRUE, TRUE>>"]);
});
