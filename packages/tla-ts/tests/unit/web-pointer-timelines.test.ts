import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const SHOT = "[low |-> PosZero, high |-> NumFromInt(200)]";

// https://drafts.csswg.org/pointer-animations-1/#pointer-timelines-ranges
it("puts half the progress of a pointer range at its center", async () => {
  const getRange = (name: string, middle: number, start: number, end: number) =>
    `TimelinePointedRange(${SHOT}, N("${name}"), NumFromInt(${middle})) = <<NumFromInt(${start}), NumFromInt(${end})>>`;
  expect(
    await print(
      [
        getRange("fill", 50, 0, 200),
        getRange("fit", 50, -50, 150),
        getRange("cover", 50, -100, 200),
        getRange("cover", 150, 0, 300),
        getRange("contain", 50, 0, 100),
        getRange("contain", 150, 100, 200),
        getRange("contain", 100, 0, 200),
      ],
      { isNative: true },
    ),
  ).toEqual(Array(7).fill("TRUE"));
});

// https://drafts.csswg.org/pointer-animations-1/#animation-range-center
it("bends an animation's progress at the center of its range", async () => {
  const getTime = (bend: string, time: number, bent: number) =>
    `TimelineBent([span |-> <<PosZero, NumFromInt(100)>>, bend |-> ${bend}], NumFromInt(${time})) = NumFromInt(${bent})`;
  expect(
    await print(
      [
        getTime("Absent", 25, 25),
        getTime("NumFromInt(25)", 0, 0),
        getTime("NumFromInt(25)", 5, 10),
        getTime("NumFromInt(25)", 25, 50),
        getTime("NumFromInt(25)", 85, 90),
        getTime("NumFromInt(25)", 100, 100),
        getTime("NumFromInt(25)", -5, -5),
        getTime("NumFromInt(-100)", 0, 75),
      ],
      { isNative: true },
    ),
  ).toEqual(Array(8).fill("TRUE"));
});
