import { describe, expect, it } from "vite-plus/test";
import { createGradient } from "../../scripts/wpt-gradients";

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

  it("leaves other color spaces to a renderer", () => {
    expect(createGradient("linear-gradient(in hsl, rgb(0, 0, 0), rgb(1, 1, 1))")).toBeUndefined();
  });
});
