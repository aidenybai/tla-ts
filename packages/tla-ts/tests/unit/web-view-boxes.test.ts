import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getView = (shape: string, size: string) =>
  `LayoutView(N("object-view-box") :> N("${shape}"), ${size})`;

const SIZED = "[w |-> 6400, h |-> 12800, isSized |-> TRUE]";

it("reads object-view-box against the natural size", async () => {
  const half = "NumDiv(OneNum, NumFromInt(2))";
  const holds = [
    `${getView("inset(100px 0px 0px 50px)", SIZED)} = <<${half}, ${half}, ${half}, ${half}>>`,
    `${getView("inset(50% 0% 0% 50%)", SIZED)} = <<${half}, ${half}, ${half}, ${half}>>`,
    `${getView("inset(0px 0px -100% 0px)", SIZED)} = <<PosZero, PosZero, OneNum, NumFromInt(2)>>`,
  ];
  expect(await print(holds, { isNative: true })).toEqual(holds.map(() => "TRUE"));
});

it("ignores a view box without an area or an element without a natural size", async () => {
  const holds = [
    getView("none", SIZED),
    getView("inset(100px 0px)", SIZED),
    getView("inset(10px)", "[w |-> 19200, h |-> 9600, isSized |-> FALSE]"),
    getView("inset(10px)", "[w |-> 19200, h |-> 9600]"),
  ].map((view) => `${view} = LayoutWholeView`);
  expect(await print(holds, { isNative: true })).toEqual(holds.map(() => "TRUE"));
});
