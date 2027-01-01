import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";
import { getBox } from "./web-boxes";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";

const NODE = '[type |-> "object", id |-> 7]';

const getCuts = (frag: string, mode: string, decoration = "slice") =>
  `RimCuts([cx |-> [known |-> (LayoutTarget(${NODE}) :> [used |-> (N("writing-mode") :> N("${mode}")) @@ (N("box-decoration-break") :> N("${decoration}"))])]],
           [node |-> ${NODE}, w |-> 100, h |-> 100] @@ ${frag})`;

const getPiece = (from: number) => `[k |-> "box", piece |-> <<${from}, 300>>]`;

// https://drafts.csswg.org/css-break-3/#break-decoration
it("knows the sides where a box goes on in another column or line", async () => {
  expect(
    await print(
      [
        getCuts(getPiece(0), "horizontal-tb"),
        getCuts(getPiece(100), "horizontal-tb"),
        getCuts(getPiece(200), "horizontal-tb"),
        getCuts(getPiece(0), "vertical-rl"),
        getCuts(getPiece(100), "horizontal-tb", "clone"),
        getCuts('[k |-> "box"]', "horizontal-tb"),
        getCuts('[k |-> "inline", ends |-> <<TRUE, FALSE>>]', "horizontal-tb"),
        getCuts('[k |-> "inline", ends |-> <<FALSE, TRUE>>]', "vertical-lr"),
      ],
      { isNative: false },
    ),
  ).toEqual(["{3}", "{1, 3}", "{1}", "{4}", "{}", "{}", "{2}", "{1}"]);
});

const getPixel = (fills: readonly string[]) =>
  paintSketch(JSON.stringify(fills.map((fill) => getBox(0, 0, 10, fill))), () => undefined).pixels[
    5 * WIDTH + 5
  ].toString(16);

// https://github.com/web-platform-tests/wpt/blob/master/css/css-backgrounds/reference/box-shadow-multiple-001-ref.html
it("blends clear colors in bytes, as browsers do", () => {
  const yellow = "rgba(255, 255, 0, 0.5)";
  expect(getPixel([yellow, "rgba(128, 0, 128, 0.5)"])).toBe("bf7f7f");
  expect(getPixel([yellow, "rgba(0, 0, 255, 0.5)"])).toBe("7f7fbf");
  expect(getPixel(["rgb(1, 128, 255)", "rgba(1, 128, 255, 0.5)"])).toBe("180ff");
});
