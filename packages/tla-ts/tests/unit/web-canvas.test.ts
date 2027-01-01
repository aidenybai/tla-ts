import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const QUARTER = "NumDiv(OneNum, NumFromInt(4))";

const getPoint = (across: number, down: number) =>
  `<<NumMul(NumFromInt(${across * 4}), ${QUARTER}), NumMul(NumFromInt(${down * 4}), ${QUARTER})>>`;

const getShape = (
  outlines: readonly (readonly (readonly [number, number])[])[],
  options: { isEvenOdd?: boolean } = {},
) =>
  `CanvasShape(<<${outlines
    .map((points) => `<<${points.map((point) => getPoint(point[0], point[1])).join(", ")}>>`)
    .join(", ")}>>, ${options.isEvenOdd ? "TRUE" : "FALSE"})`;

const getSquare = (from: number, until: number) =>
  [
    [from, from],
    [until, from],
    [until, until],
    [from, until],
  ] as const;

describe.each([
  { title: "the native rasterizer", isNative: true },
  { title: "the TLA+ rasterizer", isNative: false },
])("$title", (version) => {
  it("counts how much of a pixel a shape covers", async () => {
    const covers = await print(
      [
        `CanvasCover(${getShape([
          [
            [0.5, 0.5],
            [2.25, 0.5],
            [2.25, 2],
            [0.5, 2],
          ],
        ])}, <<0, 0, 4, 3>>)`,
        `CanvasCover(${getShape([
          [
            [0, 0],
            [2, 0],
            [0, 2],
          ],
        ])}, <<-1, 0, 4, 2>>)`,
        `CanvasCover(${getShape([])}, <<0, 0, 2, 1>>)`,
      ],
      { isNative: version.isNative },
    );
    expect(covers).toEqual([
      "<<64, 128, 32, 0, 128, 256, 64, 0, 0, 0, 0, 0>>",
      "<<0, 256, 128, 0, 0, 128, 0, 0>>",
      "<<0, 0>>",
    ]);
  });

  it("fills a square inside another by the rule of the shape", async () => {
    const outlines = [getSquare(0, 4), getSquare(1, 3)];
    const box = "<<0, 1, 4, 1>>";
    const covers = await print(
      [
        `CanvasCover(${getShape(outlines)}, ${box})`,
        `CanvasCover(${getShape(outlines, { isEvenOdd: true })}, ${box})`,
        `CanvasCover(${getShape([getSquare(0, 4), getSquare(1, 3).toReversed()])}, ${box})`,
      ],
      { isNative: version.isNative },
    );
    expect(covers).toEqual(["<<256, 256, 256, 256>>", "<<256, 0, 0, 256>>", "<<256, 0, 0, 256>>"]);
  });
});
