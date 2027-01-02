import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

it("limits a width that comes from a height by what the ratio makes of the height", async () => {
  const getWidth = (height: string, most: string) => {
    const values = `(N("aspect-ratio") :> N("1 / 1")) @@ (N("height") :> N("${height}")) @@ (N("min-width") :> N("0px")) @@ (N("max-width") :> N("${most}")) @@ (N("border-collapse") :> N("separate")) @@ (N("direction") :> N("ltr")) @@ LayoutBare`;
    const box = `[k |-> "block", node |-> [type |-> "object", id |-> 7], v |-> ${values}]`;
    return `AspectMost(${box}, 51200, 0, 640, Absent)`;
  };
  expect(
    await print(
      [
        getWidth("500px", "max-content"),
        getWidth("500px", "10px"),
        getWidth("auto", "max-content"),
      ],
      { isNative: true },
    ),
  ).toEqual(["32000", "640", "640"]);
});

// https://drafts.csswg.org/css-lists-3/#image-markers
it("gives the image of a marker what it lacks of a size from a square as wide as the font", async () => {
  const getSize = (width: string, height: string, ratio: string) => {
    const getSide = (side: string) => (side === "" ? "Absent" : `StrToNum(N("${side}"))`);
    const data = `[width |-> ${getSide(width)}, height |-> ${getSide(height)}, ratio |-> ${getSide(ratio)}]`;
    const size = `ImageSizeOver(${data}, OneNum, NumFromInt(16), NumFromInt(16))`;
    return `<<NumToInt(${size}.width), NumToInt(${size}.height)>>`;
  };
  expect(
    await print(
      [
        getSize("", "", ""),
        getSize("", "", "2"),
        getSize("", "", "0.25"),
        getSize("30", "", ""),
        getSize("30", "", "2"),
      ],
      { isNative: true },
    ),
  ).toEqual(["<<16, 16>>", "<<16, 8>>", "<<4, 16>>", "<<30, 16>>", "<<30, 15>>"]);
});
