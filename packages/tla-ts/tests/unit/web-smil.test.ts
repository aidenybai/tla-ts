import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const printTimes = async (operator: string, texts: readonly string[]) =>
  print(
    texts.map(
      (text) =>
        `LET time == ${operator}(N("${text}")) IN IF time = Absent THEN "wrong" ELSE NumToInt(time)`,
    ),
    { isNative: false },
  );

// https://www.w3.org/TR/SMIL3/smil-timing.html#q22
it("reads clock values in milliseconds", async () => {
  const texts = ["02:30:03", "50:00:10.25", "02:33", "3.2h", "45min", "30s", "5ms", "12.467"];
  expect(await printTimes("SmilClock", texts)).toEqual(
    [9_003_000, 180_010_250, 153_000, 11_520_000, 2_700_000, 30_000, 5, 12_467].map(String),
  );
});

it("rejects clock values that aren't well formed", async () => {
  const texts = ["2:3", "00:60", "1:2:3:4", "1.5:00:00", "-3s", "three"];
  expect(await printTimes("SmilClock", texts)).toEqual(texts.map(() => '"wrong"'));
});

it("tells an offset, another animation and an event from each other", async () => {
  const texts = ["-2s", "first.end+1.5s", "a\\\\-b.begin", "button.click", "x.repeat(2)", "x.y(2)"];
  const printed = await print(
    texts.map(
      (text) =>
        `LET one == SmilCondition(N("${text}")) IN IF one = Absent THEN "none" ELSE <<one.k, NumToInt(one.at)>>`,
    ),
    { isNative: false },
  );
  expect(printed).toEqual([
    '<<"offset", -2000>>',
    '<<"sync", 1500>>',
    '<<"sync", 0>>',
    '<<"event", 0>>',
    '<<"repeat", 0>>',
    '"none"',
  ]);
});

it("keeps an interval between its least and its most time", async () => {
  const getEnd = (spread: number, least: number, most: number, end: string) =>
    `NumToInt(SmilEnd([spread |-> NumFromInt(${spread}), least |-> NumFromInt(${least}), most |-> NumFromInt(${most})], NumFromInt(100), ${end}))`;
  const printed = await print(
    [
      getEnd(4000, 0, 9000, "PosInf"),
      getEnd(4000, 0, 9000, "NumFromInt(1100)"),
      getEnd(4000, 2000, 9000, "NumFromInt(1100)"),
      getEnd(4000, 0, 3000, "PosInf"),
    ],
    { isNative: false },
  );
  expect(printed).toEqual(["4100", "1100", "2100", "3100"]);
});

it("adds a repeated value as often as it was repeated", async () => {
  const printed = await print(
    [`NumToInt(SmilSummed(NumFromInt(7), NumFromInt(3), NumFromInt(1000), NumAdd))`],
    { isNative: false },
  );
  expect(printed).toEqual(["3007"]);
});

const printVertices = async (path: string) =>
  print(
    [
      `LET vertices == MarkerVertices(PathPieces(PathParse(N("${path}")))) IN [i \\in DOMAIN vertices |-> NumToInt(MathRound(vertices[i].angle))] \\o <<>>`,
    ],
    { isNative: false },
  );

// https://w3c.github.io/svgwg/svg2-draft/painting.html#RenderingMarkers
it("turns the markers of a path half way between its segments", async () => {
  expect(await printVertices("M0,0 L10,0 L10,10")).toEqual(["<<0, 45, 90>>"]);
  expect(await printVertices("M150,150 L50,150 L50,50 Z")).toEqual(["<<113, -135, -22, 113>>"]);
  expect(await printVertices("M0,0 L10,0 L10,0 L20,0")).toEqual(["<<0, 0, 0, 0>>"]);
});

it("turns the markers of an arc once and those of a path without length not at all", async () => {
  expect(await printVertices("M0,0 A10,10 0 0 1 20,0")).toEqual(["<<-90, 90>>"]);
  expect(await printVertices("M5,5 Z Z")).toEqual(["<<0, 0, 0>>"]);
});
