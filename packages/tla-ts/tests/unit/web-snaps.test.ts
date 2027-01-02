import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getPool = (tops: number[], isPaged: string) => {
  const areas = tops.map(
    (top) =>
      `[at |-> <<Absent, ${top}>>, low |-> <<0, ${top}>>, high |-> <<0, ${top}>>, isWide |-> <<FALSE, FALSE>>, isStop |-> FALSE]`,
  );
  return `LET port == [areas |-> <<${areas.join(", ")}>>, isOn |-> <<FALSE, TRUE>>, isForced |-> TRUE, isPaged |-> ${isPaged}, room |-> <<600, 600>>]
              pool == SnapPool(port, 2, 525, 0, 525, LAMBDA one : TRUE)
          IN [i \\in DOMAIN pool |-> pool[i].at] \\o <<>>`;
};

// https://drafts.csswg.org/css-scroll-snap-1/#choosing
it("prefers the snap positions within a page for a scroll by a page", async () => {
  expect(
    await print(
      [getPool([0, 339, 700], "TRUE"), getPool([0, 339, 700], "FALSE"), getPool([0, 900], "TRUE")],
      { isNative: false },
    ),
  ).toEqual(["<<339>>", "<<339, 700>>", "<<900>>"]);
});
