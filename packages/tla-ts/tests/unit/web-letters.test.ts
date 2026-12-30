import { expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getBox } from "./web-boxes";

const INK = "008000";
const PAPER = "ffffff";

const getColumn = (row: object, across: number, places: readonly number[]) => {
  const canvas = paintSketch(
    JSON.stringify([{ ...getBox(0, 0, 60, "transparent"), ...row }]),
    () => undefined,
  );
  return places.map((down) => canvas.pixels[down * WIDTH + across].toString(16).padStart(6, "0"));
};

const TEXT = {
  kind: "text",
  color: "rgb(0, 128, 0)",
  letters: "X",
  advances: [],
  font: "20px 400 normal",
  isAhem: true,
  isTall: false,
};

// https://drafts.csswg.org/css-fonts-4/#font-metrics-override-desc
it("paints letters around their baseline, wherever a face puts it in the text's box", () => {
  const places = [23, 24, 43, 44];
  expect(getColumn({ ...TEXT, rise: 40 }, 10, places)).toEqual([PAPER, INK, INK, PAPER]);
});

it("paints letters that are higher than the text's box", () => {
  const row = { ...TEXT, quad: [0, 20, 60, 20, 60, 25, 0, 25], size: [60, 5], rise: 5 };
  expect(getColumn(row, 10, [8, 9, 28, 29])).toEqual([PAPER, INK, INK, PAPER]);
});

it("ends the letters without a descender at their baseline", () => {
  const getInks = (letters: string) =>
    getColumn({ ...TEXT, letters, isAhem: false, rise: 40 }, 10, [23, 24, 39, 40, 43, 44]).map(
      (ink) => ink !== PAPER,
    );
  expect(getInks("E")).toEqual([false, true, true, false, false, false]);
  expect(getInks("g")).toEqual([false, true, true, true, true, false]);
});
