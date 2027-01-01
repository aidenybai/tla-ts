import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

type Box = readonly [number, number, number, number];

const getBox = (box: Box) => `<<${box.map((side) => `NumFromInt(${side})`).join(", ")}>>`;

const FROM: Box = [0, 0, 100, 100];

// https://drafts.csswg.org/css-nav-1/#find-the-shortest-distance
it("weighs the distance of a box in a direction", async () => {
  const getDistance = (target: Box, axis: number) =>
    `NumToString(RoamDistance(${getBox(FROM)}, ${getBox(target)}, ${axis})) = NumToString`;
  expect(
    await print(
      [
        `${getDistance([150, 0, 250, 100], 1)}(NumFromInt(1545))`,
        `${getDistance([0, 150, 100, 250], 2)}(NumFromInt(145))`,
        `${getDistance([130, 140, 200, 200], 1)}(NumFromInt(2750))`,
        `${getDistance([50, 50, 150, 150], 1)}(StrToNum(N("1447.5")))`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-nav-1/#select-the-best-candidate
it("picks the best candidate in a direction", async () => {
  const boxes: readonly Box[] = [
    [120, 105, 220, 205],
    [400, 0, 500, 100],
    [0, 120, 100, 220],
  ];
  const items = boxes.map((box, index) => `[node |-> ${index + 1}, box |-> ${getBox(box)}]`);
  const getBest = (way: string, options: { isGrid: boolean }) =>
    `LET best == RoamBest(<<${items.join(", ")}>>, N("${way}"), ${getBox(FROM)}, ${getBox(FROM)}, ${options.isGrid ? "TRUE" : "FALSE"}) IN [i \\in DOMAIN best |-> best[i].node]`;
  expect(
    await print(
      [
        `${getBest("right", { isGrid: false })} \\o <<>> = <<1>>`,
        `${getBest("right", { isGrid: true })} \\o <<>> = <<2>>`,
        `${getBest("down", { isGrid: false })} \\o <<>> = <<3>>`,
        `${getBest("left", { isGrid: false })} \\o <<>> = <<>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
});
