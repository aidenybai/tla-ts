import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getHint = (words: string) => `(N("will-change") :> N("${words}"))`;

describe("stacking", () => {
  it.each([true, false])("keeps orders within 32 bits (native: %s)", async (isNative) => {
    expect(
      await print(
        ["7", "-1", "2147483647", "-2147483648", "99999999999"].map(
          (text) => `LayoutWhole(N("${text}"))`,
        ),
        { isNative },
      ),
    ).toEqual(["7", "-1", "2147483647", "-2147483647", "2147483647"]);
  });

  it.each([true, false])("reads what a style announces (native: %s)", async (isNative) => {
    expect(
      await print(
        ["auto", "opacity, transform", "-webkit-transform", "color"].map(
          (words) => `LayoutWillChange(${getHint(words)}, {N("transform")})`,
        ),
        { isNative },
      ),
    ).toEqual(["FALSE", "TRUE", "TRUE", "FALSE"]);
  });

  it.each([true, false])("tells unlike transforms apart (native: %s)", async (isNative) => {
    const getMix = (first: string, second: string) =>
      `CssText(TweenTransforms(TweenBetween(PosZero), CssPartsOfText(N("transform"), N("${first}")), CssPartsOfText(N("transform"), N("${second}")))) = N("${first}")`;
    expect(
      await print([getMix("rotate(90deg)", "rotate(0deg)"), getMix("rotate(360deg)", "scale(1)")], {
        isNative,
      }),
    ).toEqual(["TRUE", "FALSE"]);
  });
});

// https://drafts.csswg.org/css-transforms-2/#grouping-property-values
it("flattens the depth in a box with a mask, a clip or a backdrop filter", async () => {
  const getDeep = (rows: Readonly<Record<string, string>>) =>
    `LayoutIsDeep(${Object.entries(rows)
      .map((row) => `(N("${row[0]}") :> N("${row[1]}")) @@ `)
      .join("")}(N("transform-style") :> N("preserve-3d")) @@ LayoutBare)`;
  expect(
    await print(
      [
        getDeep({}),
        getDeep({ clip: "rect(1px, 2px, 3px, 4px)" }),
        getDeep({ clip: "rect(1px, 2px, 3px, 4px)", position: "absolute" }),
        getDeep({ "mask-image": "url(a.png)" }),
        getDeep({ "backdrop-filter": "invert(0)" }),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "FALSE"]);
});

// https://drafts.csswg.org/css-pseudo-4/#marker-pseudo
it("places a marker right after its list item and before what is in it", async () => {
  const getPlace = (pseudo: string) =>
    `LET item == [type |-> "object", id |-> 1]
         got == [isReordered |-> FALSE, cx |-> [known |-> ([node |-> item, pseudo |-> <<>>] :> [order |-> 3]) @@ ([node |-> item, pseudo |-> N("${pseudo}")] :> [order |-> 9])]]
     IN ViewPlace(Null, got, LayoutPseudo(item, N("${pseudo}")))`;
  expect(await print(["::marker", "::before"].map(getPlace), { isNative: false })).toEqual([
    "<<3, -1>>",
    "<<9>>",
  ]);
});
