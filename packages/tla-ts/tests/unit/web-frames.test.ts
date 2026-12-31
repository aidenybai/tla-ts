import { describe, expect, it } from "vite-plus/test";
import { getFrameLayer } from "../../scripts/wpt-frames";
import { createVeil, joinAlphas } from "../../scripts/wpt-veils";
import type { ImagesVeil } from "../../scripts/wpt-veils";

const AREA = { width: 100, height: 60 };

const FRAME = {
  image: "linear-gradient(to right, rgb(255, 0, 0) 50%, rgb(0, 0, 255) 50%)",
  drawing: null,
  size: [30, 30],
  isNatural: true,
  borders: [10, 10, 10, 10],
  widths: "1",
  slices: "10",
  repeats: "stretch",
};

const getColor = (frame: Partial<typeof FRAME>, across: number, down: number) =>
  getFrameLayer({ ...FRAME, ...frame }, () => undefined)
    ?.getShade(AREA, across, down)
    ?.value.toString(16)
    .padStart(6, "0");

describe("the painter's border images", () => {
  it("stretches the slices over the sides", () => {
    expect(getColor({}, 5, 5)).toBe("ff0000");
    expect(getColor({}, 95, 55)).toBe("0000ff");
    expect(getColor({}, 49, 5)).toBe("ff0000");
    expect(getColor({}, 51, 5)).toBe("0000ff");
  });

  it("paints the middle only with the word fill", () => {
    expect(getColor({}, 30, 30)).toBeUndefined();
    expect(getColor({ slices: "10 fill" }, 30, 30)).toBe("ff0000");
  });

  it("leaves out empty slices", () => {
    expect(getColor({ slices: "0 fill" }, 5, 5)).toBeUndefined();
    expect(getColor({ slices: "0 fill" }, 95, 30)).toBeUndefined();
  });

  it("repeats a side from its middle", () => {
    expect(getColor({ repeats: "repeat" }, 47, 5)).toBe("ff0000");
    expect(getColor({ repeats: "repeat" }, 53, 5)).toBe("0000ff");
    expect(getColor({ repeats: "repeat" }, 57, 5)).toBe("ff0000");
  });

  it("shrinks widths that don't fit", () => {
    expect(getColor({ widths: "60px" }, 49, 29)).toBe("ff0000");
    expect(getColor({ widths: "60px" }, 51, 29)).toBe("0000ff");
  });
});

const VEIL: ImagesVeil = {
  kind: "images",
  ports: null,
  quad: [0, 0, 100, 0, 100, 60, 0, 60],
  size: [100, 60],
  borders: [10, 10, 10, 10],
  paddings: [0, 0, 0, 0],
  position: "0% 0%",
  clips: "border-box",
  modes: "match-source",
  composites: "add",
  backdrop: {
    images: "linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5))",
    drawings: [],
    moorings: [],
    across: "",
    down: "",
    sizes: "auto",
    repeats: "repeat",
    origins: "border-box",
    blends: "normal",
  },
};

describe("the painter's masks", () => {
  it("cuts a mask at its clip box", () => {
    expect(createVeil(VEIL, () => undefined)?.(5, 5)).toBe(0.5);
    expect(createVeil({ ...VEIL, clips: "padding-box" }, () => undefined)?.(5, 5)).toBe(0);
    expect(createVeil({ ...VEIL, clips: "no-clip" }, () => undefined)?.(-5, 5)).toBe(0.5);
  });

  it.each([
    ["add", 0.75],
    ["subtract", 0.25],
    ["intersect", 0.25],
    ["exclude", 0.5],
  ])("combines two layers with %s", (composites, alpha) => {
    const images = `${VEIL.backdrop.images}, ${VEIL.backdrop.images}`;
    const veil = { ...VEIL, composites, backdrop: { ...VEIL.backdrop, images } };
    expect(createVeil(veil, () => undefined)?.(50, 30)).toBe(alpha);
  });

  it("shows a broken box's part of a mask only in its own fragment", () => {
    const getAlpha = createVeil({ ...VEIL, cut: [40, 0, 100, 60] }, () => undefined);
    expect([39, 41].map((across) => getAlpha?.(across, 5))).toEqual([0, 0.5]);
  });

  it("cuts a mask at the nearest viewport of an SVG element", () => {
    const veil = { ...VEIL, clips: "view-box", ports: [-10, 60, 0, -20] };
    const getAlpha = createVeil(veil, () => undefined);
    expect([-21, -19, 39, 41].map((across) => getAlpha?.(across, -5))).toEqual([0, 0.5, 0.5, 0]);
  });

  it("puts each layer of a mask on those below it", () => {
    const composites = ["subtract", "intersect", "exclude"];
    expect(joinAlphas({ kind: "layers", composites, veils: [] }, [1, 0.5, 0.5])).toBe(0.75);
    expect(joinAlphas({ kind: "pieces", veils: [] }, [0, 0.5, 0])).toBe(0.5);
  });

  it("takes the light of a luminance mask", () => {
    const images = "image(rgb(255, 255, 255)), image(rgb(0, 0, 0))";
    const veil = { ...VEIL, modes: "luminance", backdrop: { ...VEIL.backdrop, images } };
    expect(createVeil(veil, () => undefined)?.(50, 30)).toBeCloseTo(1);
  });
});
