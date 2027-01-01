import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getWay = (path: string, offset: number) => `[
  pieces |-> PathPieces(PathParse(N("${path}"))),
  length |-> PathLength(PathPieces(PathParse(N("${path}")))),
  offset |-> NumFromInt(${offset}), isBack |-> FALSE, isClosed |-> FALSE
]`;

const getSpot = (path: string, offset: number, from: number) =>
  `LET spot == ShapeOnWay(${getWay(path, offset)}, <<NumFromInt(${from}), NumFromInt(3)>>, NumFromInt(10), N("start"))
   IN IF spot = Absent THEN <<>> ELSE <<NumToInt(MathRound(spot.at[1])), NumToInt(MathRound(spot.at[2])), NumToInt(MathRound(spot.turn))>>`;

describe("SVG text", () => {
  it.each([true, false])("places letters along a path (native: %s)", async (isNative) => {
    expect(
      await print(
        [
          getSpot("M0 50H100", 0, 20),
          getSpot("M0 50H100", 40, 20),
          getSpot("M50 0V100", 0, 20),
          getSpot("M0 50H100", 0, 96),
          getSpot("M0 50H100", -30, 20),
        ],
        { isNative },
      ),
    ).toEqual(["<<20, 53, 0>>", "<<60, 53, 0>>", "<<47, 20, 90>>", "<<>>", "<<>>"]);
  });

  it.each([true, false])("keeps marks with their letter (native: %s)", async (isNative) => {
    const letters = `<<[isTail |-> FALSE], [isTail |-> TRUE], [isTail |-> TRUE], [isTail |-> FALSE]>>`;
    expect(
      await print([`ShapeTailed(${letters}, 2)`, `ShapeTailed(${letters}, 5)`], { isNative }),
    ).toEqual(["3", "4"]);
  });

  it.each([true, false])("shifts baselines by the font around (native: %s)", async (isNative) => {
    expect(
      await print(
        ["sub", "super"].map(
          (word) => `BaselineMoved([size |-> 1500], N("baseline-shift") :> N("${word}"))`,
        ),
        { isNative },
      ),
    ).toEqual(["300", "-500"]);
  });

  it.each([true, false])("maps pathLength to path-length (native: %s)", async (isNative) => {
    expect(
      await print(
        [
          `SvgHintProperty(N("rect"), N("pathLength")) = N("path-length")`,
          `SvgHintProperty(N("text"), N("pathLength")) = <<>>`,
          `SvgHintValue(N("path-length"), N("4"))[1].value = N("4px")`,
          `SvgHintValue(N("path-length"), N("-4"))`,
        ],
        { isNative },
      ),
    ).toEqual(["TRUE", "TRUE", "TRUE", "<<>>"]);
  });

  it.each([true, false])("limits edges to alignment longhands (native: %s)", async (isNative) => {
    expect(
      await print(
        ["alignment-baseline", "dominant-baseline", "vertical-align"].map(
          (name) => `WebStyleValue(N("${name}"), CssTokensOf(N("text-after-edge"))) = Absent`,
        ),
        { isNative },
      ),
    ).toEqual(["FALSE", "FALSE", "TRUE"]);
  });

  it.each([true, false])("splits languages at commas (native: %s)", async (isNative) => {
    expect(
      await print(
        [
          `SvgCommaWords(N("")) = <<<<>>>>`,
          `SvgCommaWords(N("en , fr-CH")) = <<N("en"), N("fr-CH")>>`,
        ],
        { isNative },
      ),
    ).toEqual(["TRUE", "TRUE"]);
  });
});

describe("path animation", () => {
  it.each([true, false])("keeps arc flags between 0 and 1 (native: %s)", async (isNative) => {
    const getArc = (share: string) =>
      `TweenSegments(TweenBetween(${share}), N("M 0 0 A 1 1 0 1 0 2 2"), N("M 0 0 A 1 1 0 0 1 2 2")) = `;
    expect(
      await print(
        [
          `${getArc("NumFromInt(-1)")}N("M 0 0 A 1 1 0 1 0 2 2")`,
          `${getArc("PathHalf")}N("M 0 0 A 1 1 0 1 1 2 2")`,
          `${getArc("NumFromInt(2)")}N("M 0 0 A 1 1 0 0 1 2 2")`,
        ],
        { isNative },
      ),
    ).toEqual(["TRUE", "TRUE", "TRUE"]);
  });

  it.each([true, false])("solves curves without rounding (native: %s)", async (isNative) => {
    const height = "NumDiv(NumFromInt(-1), NumFromInt(6))";
    const easing = "cubic-bezier(0, -0.16666666666666666, 1, 0)";
    expect(
      await print(
        [
          `NumIsZero(NumAdd(OneNum, MotionBezier(PosZero, NumDiv(NumFromInt(-3), NumFromInt(2)), OneNum, NumDiv(NumFromInt(-3), NumFromInt(2)), PathHalf)))`,
          `NumLess(NumAbs(MotionBezier(PosZero, ${height}, OneNum, ${height}, PathHalf)), NumExp(NumFromInt(10), NumFromInt(-15)))`,
          `LET longhands == WebStyleValue(N("animation"), CssTokensOf(N("move 1s ${easing}")))
               own == SelectSeq(longhands, LAMBDA one : one.name = N("animation-timing-function"))
           IN own[1].typed = N("${easing}")`,
        ],
        { isNative },
      ),
    ).toEqual(["TRUE", "TRUE", "TRUE"]);
  });
});
