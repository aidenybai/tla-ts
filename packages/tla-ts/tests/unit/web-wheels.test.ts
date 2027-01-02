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

const getPanned = (panned: string) =>
  `UserPanHolder([realmId |-> 1, realms |-> <<[cell |-> 1, intrinsics |-> [WebAgent |-> 1]]>>, objs |-> PackHeap(<<[slots |-> [user |-> [panned |-> ${panned}]]]>>)], 7)`;

// https://github.com/web-platform-tests/wpt/blob/master/pointerevents/touch-action-with-swipe-dir-change.html
it("keeps a pan at what it scrolled first", async () => {
  const printed = await print([getPanned("<<>>"), getPanned("<<<<2, 5>>>>")], { isNative: false });
  expect(printed).toEqual(["7", "5"]);
});
