import { expect, it } from "vite-plus/test";
import { compareSketches, paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getBox } from "./web-boxes";

const RED = "rgb(255, 0, 0)";
const REGION = [0, 0, 100, 100];
const FLOOD = {
  kind: "flood",
  ink: { color: "rgb(0, 128, 0)", opacity: 1 },
  inputs: [],
  region: REGION,
  isLinear: false,
};
const GROUP = {
  id: "1",
  alpha: 1,
  blend: "normal",
  filter: "none",
  references: [],
  backdrop: "none",
  backdropReferences: [],
  isRoot: false,
  axes: [1, 0, 0, 1],
  clips: [],
  masks: [],
  veils: [],
  box: null,
};
const FILTERED = {
  ...GROUP,
  filter: 'url("#a")',
  references: [{ region: REGION, primitives: [FLOOD] }],
};

const getFrame = (options: { isGuarded: boolean }, rows: object[], groups: object[]) => ({
  ...getBox(20, 20, 40, "transparent"),
  groups,
  page: {
    isGuarded: options.isGuarded,
    size: [40, 40],
    scale: 1,
    position: "0% 0%",
    view: [0, 0, 1, 1],
    rows,
  },
});

const getInks = (rows: object[], ...points: number[]) => {
  const canvas = paintSketch(JSON.stringify(rows), () => undefined);
  return points.map((point) => canvas.pixels[point * WIDTH + point].toString(16).padStart(6, "0"));
};

// https://drafts.csswg.org/filter-effects-1/#clickjacking-attack
it("keeps SVG filters off a frame of another origin", () => {
  const rows = [getBox(0, 0, 20, RED)];
  expect(getInks([getFrame({ isGuarded: false }, rows, [FILTERED])], 30, 50)).toEqual([
    "008000",
    "008000",
  ]);
  expect(getInks([getFrame({ isGuarded: true }, rows, [FILTERED])], 30, 50)).toEqual([
    "ff0000",
    "008000",
  ]);
  const blurred = { ...GROUP, filter: "invert(1)" };
  expect(getInks([getFrame({ isGuarded: true }, rows, [blurred])], 30, 50)).toEqual([
    "00ffff",
    "ffffff",
  ]);
});

it("keeps an outer filter off a frame of another origin in a frame of the same one", () => {
  const inner = getFrame({ isGuarded: true }, [getBox(0, 0, 10, RED)], []);
  expect(getInks([getFrame({ isGuarded: false }, [inner], [FILTERED])], 45, 55)).toEqual([
    "ff0000",
    "008000",
  ]);
});

it("filters what covers a frame of another origin", () => {
  const frame = getFrame({ isGuarded: true }, [getBox(0, 0, 40, RED)], [FILTERED]);
  const cover = { ...getBox(20, 20, 20, "rgb(0, 0, 255)"), key: [2], groups: [FILTERED] };
  expect(getInks([frame, cover], 30, 50)).toEqual(["008000", "ff0000"]);
});

it("keeps SVG filters off a plugin", () => {
  const plugin = { ...getBox(20, 20, 40, "transparent"), rest: "embed:" };
  const getRow = (groups: object[]) => JSON.stringify([{ ...plugin, groups }]);
  const blurred = { ...FILTERED, references: [{ region: REGION, primitives: [] }] };
  const compared = compareSketches(getRow([GROUP]), getRow([blurred]), () => undefined);
  expect(compared.kind).toBe("same");
});
