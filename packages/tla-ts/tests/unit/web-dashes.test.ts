import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getOutlines = (dashes: string, offset: number) =>
  `LET style == [width |-> NumFromInt(2), cap |-> "butt", join |-> "miter", miter |-> NumFromInt(10), dashes |-> <<${dashes}>>, offset |-> NumFromInt(${offset})]
       At(x, y) == <<NumFromInt(x), NumFromInt(y)>>
       square == [points |-> <<At(0, 0), At(10, 0), At(10, 10), At(0, 10)>>, isClosed |-> TRUE, smooth |-> {}]
   IN Len(CanvasStrokeLines(<<square>>, style, OneNum))`;

// https://html.spec.whatwg.org/multipage/canvas.html#trace-a-path
it("goes on with a dash over the start of a closed path", async () => {
  const ten = "NumFromInt(10), NumFromInt(10)";
  expect(await print([getOutlines(ten, 0), getOutlines(ten, 5)], { isNative: true })).toEqual([
    "2",
    "6",
  ]);
});
