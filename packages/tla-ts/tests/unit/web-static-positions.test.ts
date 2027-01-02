import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

interface Alignment {
  way: "low" | "middle" | "high";
  isSafe: boolean;
}

const getPlaces = (size: number, alignments: readonly Alignment[]) =>
  print(
    alignments.map(
      (align) =>
        `LayoutRested(20, 30, 60, ${size}, [way |-> "${align.way}", isSafe |-> ${align.isSafe ? "TRUE" : "FALSE"}, isRight |-> FALSE])`,
    ),
    { isNative: false },
  );

const WAYS = ["low", "middle", "high"] as const;

it("lets a box with automatic insets overflow at the side that it aligns to", async () => {
  const alignments = WAYS.map((way) => ({ way, isSafe: false }));
  expect(await getPlaces(38, alignments)).toEqual(["20", "16", "12"]);
  expect(await getPlaces(70, alignments)).toEqual(["20", "0", "-20"]);
});

it("keeps a safe box at the start of the room that its static position leaves", async () => {
  const alignments = WAYS.map((way) => ({ way, isSafe: true }));
  expect(await getPlaces(38, alignments)).toEqual(["20", "16", "12"]);
  expect(await getPlaces(70, alignments)).toEqual(["20", "10", "0"]);
});
