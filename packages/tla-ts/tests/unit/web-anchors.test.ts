import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const HOLD =
  '(N("writing-mode") :> N("horizontal-tb")) @@ (N("direction") :> N("ltr")) @@ (N("position") :> N("static"))';

const TURNED: readonly (readonly [string, string, string, string])[] = [
  ["area", "flip-block", "top left", "bottom left"],
  ["area", "flip-inline", "top left", "top right"],
  ["area", "flip-x", "span-left bottom", "span-right bottom"],
  ["area", "flip-start", "block-end inline-start", "block-start inline-end"],
  ["area", "flip-start", "right top", "left bottom"],
  ["area", "flip-block", "end start", "start start"],
  ["text", "flip-block", "anchor(--a bottom)", "anchor(--a top)"],
  ["text", "flip-block", "anchor(left)", "anchor(left)"],
  ["text", "flip-block", "calc(anchor(end) + 5px)", "calc(anchor(start) + 5px)"],
  ["text", "flip-block", "anchor(20%)", "anchor(calc(100% - (20%)))"],
  ["text", "flip-block", "anchor(inside, anchor(top))", "anchor(inside, anchor(bottom))"],
  ["text", "flip-start", "anchor-size(width)", "anchor-size(height)"],
  ["text", "flip-start", "anchor-size(self-block)", "anchor-size(self-inline)"],
  ["text", "flip-x", "10px", "10px"],
];

it("turns areas and anchor functions around", async () => {
  const printed = await print(
    TURNED.map((one) => {
      const way = `FallWay(N("${one[1]}"), ${HOLD})`;
      return one[0] === "area"
        ? `FallArea(N("${one[2]}"), ${way}, ${HOLD})`
        : `FallText(N("${one[2]}"), ${way}, 2)`;
    }),
    { isNative: false },
  );
  expect(
    printed.map((codes) => String.fromCharCode(...(codes.match(/\d+/g) ?? []).map(Number))),
  ).toEqual(TURNED.map((one) => one[3]));
});

const AREAS: readonly (readonly [string, string])[] = [
  ["top left", "<<<<1, 1>>, <<1, 1>>>>"],
  ["center", "<<<<2, 2>>, <<2, 2>>>>"],
  ["bottom", "<<<<1, 3>>, <<3, 3>>>>"],
  ["span-right top", "<<<<2, 3>>, <<1, 1>>>>"],
  ["end span-start", "<<<<1, 2>>, <<3, 3>>>>"],
];

it("reads the tracks of a position area", async () => {
  const printed = await print(
    AREAS.map((one) => `AnchorArea(N("${one[0]}"), ${HOLD}, ${HOLD})`),
    { isNative: false },
  );
  expect(printed).toEqual(AREAS.map((one) => one[1]));
});

const ASKING: readonly (readonly [string, string])[] = [
  ["anchor(top)", "TRUE"],
  ["anchor(--a top)", "FALSE"],
  ["calc(1px + anchor-size(width))", "TRUE"],
  ["safe anchor-center", "TRUE"],
  ["10px", "FALSE"],
];

it("knows which values need a default anchor", async () => {
  const printed = await print(
    ASKING.map((one) => `ShroudAsks(CssTokensOf(N("${one[0]}")))`),
    { isNative: false },
  );
  expect(printed).toEqual(ASKING.map((one) => one[1]));
});
