import { describe, expect, it } from "vite-plus/test";
import { createGradient, getLength } from "../../scripts/wpt-gradients";

const AREA = { width: 100, height: 50 };

const getColor = (text: string, across: number, down: number) => {
  const shade = createGradient(text)?.(AREA, across, down);
  return shade === undefined ? undefined : [shade.value.toString(16).padStart(6, "0"), shade.alpha];
};

describe("the painter's gradients", () => {
  it("mixes the colors along a line", () => {
    const text = "linear-gradient(to right, rgb(0, 0, 0), rgb(200, 100, 0))";
    expect(getColor(text, 50, 10)).toEqual(["643200", 1]);
    expect(getColor("linear-gradient(rgb(0, 0, 255), rgb(0, 0, 255))", 1, 1)).toEqual([
      "0000ff",
      1,
    ]);
  });

  it("puts the line of a corner's gradient across the other corners", () => {
    const text = "linear-gradient(to right bottom, rgb(0, 0, 0), rgb(200, 100, 0))";
    expect(getColor(text, 100, 0)).toEqual(["643200", 1]);
    expect(getColor(text, 0, 50)).toEqual(["643200", 1]);
  });

  it("gives the pixels on a diagonal edge one color", () => {
    const text = "linear-gradient(45deg, rgb(255, 0, 0) 25%, rgb(0, 0, 255) 25%)";
    const getEdge = (index: number) =>
      createGradient(text)?.({ width: 230, height: 50 }, 20.5 + index, 0.5 + index)?.value;
    const edge = Array.from({ length: 50 }, (_value, index) => getEdge(index));
    expect(new Set(edge).size).toBe(1);
  });

  it("mixes premultiplied colors", () => {
    const text = "linear-gradient(to right, transparent, rgb(0, 128, 0))";
    expect(getColor(text, 50, 10)).toEqual(["008000", 0.5]);
  });

  it("repeats hard stops", () => {
    const text =
      "repeating-linear-gradient(to right, rgb(255, 0, 0) 0px, rgb(255, 0, 0) 10px, rgb(0, 0, 255) 10px, rgb(0, 0, 255) 20px)";
    expect(getColor(text, 45, 5)).toEqual(["ff0000", 1]);
    expect(getColor(text, 55, 5)).toEqual(["0000ff", 1]);
  });

  it("repeats stops at one place as their average color", () => {
    const stops = "rgb(200, 0, 0) 50%, rgb(0, 100, 0) 50%, rgb(0, 0, 200) 50%";
    for (const kind of ["linear", "radial", "conic"]) {
      const text = `repeating-${kind}-gradient(${stops})`;
      expect(getColor(text, 5, 5)).toEqual(["323232", 1]);
      expect(getColor(text, 95, 45)).toEqual(["323232", 1]);
    }
    expect(getColor("radial-gradient(rgb(0, 0, 255) 150%, rgb(255, 0, 0) 150%)", 1, 1)).toEqual([
      "0000ff",
      1,
    ]);
  });

  it("repeats a single stop as its color", () => {
    expect(getColor("repeating-linear-gradient(rgb(0, 128, 0) 50px)", 5, 5)).toEqual(["008000", 1]);
  });

  it("rounds a length", () => {
    expect(getLength("calc(100% / round(up, 100% / 110px))", 400)).toBe(100);
    expect(getLength("round(down, 57px, 10px)", 0)).toBe(50);
    expect(getLength("round(57px, 10px)", 0)).toBe(60);
  });

  it("tells that it can't paint a stop whose place it can't read", () => {
    const stop = "rgb(255, 0, 0) calc(1% * sign(1em - 1px))";
    expect(createGradient(`linear-gradient(${stop}, rgb(0, 0, 255))`)).toBeUndefined();
  });

  it("measures circles from their center", () => {
    const text = "radial-gradient(circle 20px at 10px 10px, rgb(1, 2, 3) 100%, rgb(4, 5, 6) 100%)";
    expect(getColor(text, 25, 10)).toEqual(["010203", 1]);
    expect(getColor(text, 35, 10)).toEqual(["040506", 1]);
  });

  it("turns cones from the top", () => {
    const text = "conic-gradient(rgb(255, 0, 0) 0 25%, rgb(0, 255, 0) 0 50%, rgb(0, 0, 255) 0)";
    expect(getColor(text, 60, 10)).toEqual(["ff0000", 1]);
    expect(getColor(text, 60, 40)).toEqual(["00ff00", 1]);
    expect(getColor(text, 10, 25)).toEqual(["0000ff", 1]);
  });

  it.each([
    ["in oklab, rgb(255, 0, 0), rgb(0, 0, 255)", [198, 73, 109]],
    ["in hsl longer hue, rgb(255, 0, 0), rgb(0, 0, 255)", [255, 255, 0]],
    ["in hsl, rgb(255, 0, 0), rgb(0, 0, 255)", [255, 0, 128]],
    ["in lch, rgb(255, 0, 0), rgb(0, 0, 255)", [255, 0, 72]],
    ["in oklch increasing hue, rgb(255, 0, 0), rgb(0, 0, 255)", [188, 99, 0]],
    ["in hwb decreasing hue, rgb(255, 0, 0), rgb(0, 0, 255)", [255, 0, 128]],
    ["in lab, rgb(255, 0, 0), rgb(0, 0, 255)", [227, 0, 79]],
    ["in display-p3, rgb(255, 0, 0), rgb(0, 0, 255)", [191, 8, 87]],
    ["in srgb-linear, rgb(255, 0, 0), rgb(0, 0, 255)", [225, 0, 137]],
    ["in xyz, rgb(255, 0, 0), rgb(0, 0, 255)", [225, 0, 137]],
    ["in prophoto-rgb, rgb(255, 0, 0), rgb(0, 0, 255)", [224, 2, 99]],
    ["in xyz-d50, rgb(255, 0, 0), rgb(0, 0, 255)", [225, 0, 137]],
    ["in oklch, rgb(255, 255, 255), rgb(0, 0, 255)", [184, 210, 255]],
    ["in hsl, hsl(120 none 50%), rgb(255, 0, 0)", [128, 255, 0]],
    ["in lab, lab(60 -50 50), lab(60 50 -50)", [110, 156, 99]],
  ])("mixes a quarter of the way as Chromium does: %s", (given, expected) => {
    const value = createGradient(`linear-gradient(to right ${given})`)?.(AREA, 25, 10)?.value ?? 0;
    const channels = [65_536, 256, 1].map((unit) => Math.floor(value / unit) % 256);
    for (const [index, channel] of channels.entries()) {
      expect(Math.abs(channel - expected[index])).toBeLessThanOrEqual(1);
    }
  });

  it("takes the curves of a98-rgb and rec2020 from CSS Color 4", () => {
    const stops = "rgb(255, 0, 0), rgb(0, 0, 255)";
    expect(getColor(`linear-gradient(to right in a98-rgb, ${stops})`, 25, 10)).toEqual([
      "c1003e",
      1,
    ]);
    expect(getColor(`linear-gradient(to right in rec2020, ${stops})`, 25, 10)).toEqual([
      "d10f56",
      1,
    ]);
  });

  it("paints one stop as a plain color", () => {
    expect(getColor("linear-gradient(rgb(0, 128, 0))", 30, 30)).toEqual(["008000", 1]);
    const turning =
      "linear-gradient(0deg in hsl longer hue, rgb(255, 0, 0) 0px, rgb(255, 0, 0) 0px)";
    expect(getColor(turning, 30, 30)).toEqual(["ff0000", 1]);
  });

  it("moves the middle of two colors to a hint", () => {
    const text = "linear-gradient(to right, rgb(0, 0, 0), 25%, rgb(200, 100, 0))";
    expect(getColor(text, 25, 10)).toEqual(["643200", 1]);
  });

  it("starts gradients with a prefix from the side they name", () => {
    const stops = "rgb(1, 2, 3) 50%, rgb(4, 5, 6) 50%";
    expect(getColor(`-webkit-linear-gradient(top, ${stops})`, 10, 10)).toEqual(["010203", 1]);
    expect(getColor(`-webkit-linear-gradient(90deg, ${stops})`, 10, 10)).toEqual(["040506", 1]);
    expect(getColor(`-webkit-linear-gradient(right top, ${stops})`, 90, 10)).toEqual(["010203", 1]);
    expect(getColor(`-webkit-radial-gradient(left, circle contain, ${stops})`, 5, 25)).toEqual([
      "040506",
      1,
    ]);
  });
});

it("compares percentages of a negative size by their lengths", () => {
  expect(getLength("min(0%, 100%)", -50)).toBe(-50);
  expect(getLength("max(0%, 100%)", -50)).toBe(0);
  expect(getLength("clamp(10px, 50% + 5px, 40px)", 60)).toBe(35);
  expect(getLength("calc(2 * min(10%, 30px) - 1px)", 200)).toBe(39);
});
