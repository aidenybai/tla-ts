import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getTile = (words: readonly string[], density: string, ratio: string) =>
  `LET request == [density |-> ${density}, data |-> [width |-> NumFromInt(40), height |-> NumFromInt(20), ratio |-> ${ratio}]]
      tile == SketchTile(request, <<${words.map((word) => `N("${word}")`).join(", ")}>>, <<NumFromInt(200), NumFromInt(50)>>)
  IN <<LayoutUnits(tile[1]) \\div 64, LayoutUnits(tile[2]) \\div 64>>`;

// https://drafts.csswg.org/css-backgrounds-3/#background-size
it("sizes the tiles of an image", async () => {
  expect(
    await print(
      [
        getTile(["calc(50% + 50px)", "calc(100% - 30px)"], "OneNum", "NumFromInt(2)"),
        getTile(["10px", "calc(10px - 50%)"], "OneNum", "NumFromInt(2)"),
        getTile(["auto"], "NumFromInt(2)", "NumFromInt(2)"),
        getTile(["10px"], "NumFromInt(2)", "Absent"),
      ],
      { isNative: true },
    ),
  ).toEqual(["<<150, 20>>", "<<10, 0>>", "<<20, 10>>", "<<10, 10>>"]);
});
