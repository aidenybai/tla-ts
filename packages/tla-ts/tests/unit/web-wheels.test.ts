import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const LAST = "[node |-> 1, top |-> 1, x |-> 40, y |-> 2, until |-> 1600]";

const WHEELS: readonly (readonly [string, string])[] = [
  [`UserWheelLasts(Absent, 1, 40, 2, 100)`, "FALSE"],
  [`UserWheelLasts(${LAST}, 1, 40, 2, 101)`, "TRUE"],
  [`UserWheelLasts(${LAST}, 1, 40, 30, 101)`, "FALSE"],
  [`UserWheelLasts(${LAST}, 2, 40, 2, 101)`, "FALSE"],
  [`UserWheelLasts(${LAST}, 1, 40, 2, 1601)`, "FALSE"],
];

it("continues a wheel event transaction at the same point for some time", async () => {
  const printed = await print(
    WHEELS.map((wheel) => wheel[0]),
    { isNative: false },
  );
  expect(printed).toEqual(WHEELS.map((wheel) => wheel[1]));
});
