import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const WAYS: readonly (readonly [string, string, string, boolean, string])[] = [
  ["left", "horizontal-tb", "ltr", true, "start"],
  ["left", "horizontal-tb", "rtl", true, "end"],
  ["right", "horizontal-tb", "ltr", true, "end"],
  ["right", "horizontal-tb", "ltr", false, "start"],
  ["right", "vertical-rl", "ltr", false, "start"],
  ["left", "vertical-rl", "ltr", false, "end"],
  ["left", "vertical-lr", "ltr", false, "start"],
  ["center", "vertical-rl", "rtl", true, "center"],
];

it("turns left and right into the sides of a flex container", async () => {
  const printed = await print(
    WAYS.map(
      (way) =>
        `FlexMain((N("justify-content") :> N("${way[0]}")) @@ (N("writing-mode") :> N("${way[1]}")) @@ (N("direction") :> N("${way[2]}")), ${way[3] ? "TRUE" : "FALSE"}) = N("${way[4]}")`,
    ),
    { isNative: false },
  );
  expect(printed).toEqual(WAYS.map(() => "TRUE"));
});

const EXPANDED: readonly (readonly [string, readonly string[]])[] = [
  ["none", ["0", "0", "auto"]],
  ["auto", ["1", "1", "auto"]],
  ["2", ["2", "1", "0%"]],
  ["2 3", ["2", "3", "0%"]],
  ["10px", ["1", "1", "10px"]],
  ["2 3 10px", ["2", "3", "10px"]],
  ["0 0 0", ["0", "0", "0px"]],
];

it("expands the flex shorthand", async () => {
  const printed = await print(
    EXPANDED.map(
      (one) =>
        `LET got == CssFlex(N("flex"), CssNoSpace(CssTokensOf(N("${one[0]}")))) IN [i \\in DOMAIN got |-> got[i].value]`,
    ),
    { isNative: false },
  );
  expect(
    printed.map((text) =>
      [...text.matchAll(/<<([\d, ]+)>>/g)].map((codes) =>
        String.fromCharCode(...codes[1].split(",").map(Number)),
      ),
    ),
  ).toEqual(EXPANDED.map((one) => one[1]));
});

const EDGES =
  "[margin |-> <<0, 64, 0, 128>>, border |-> <<64, 64, 64, 64>>, padding |-> LayoutFlush]";

// https://github.com/w3c/csswg-drafts/issues/11784
it("stretches an item to its line", async () => {
  const getLined = (sizing: string, name: string) =>
    `LET item == [node |-> [type |-> "object", id |-> 7],
                  v |-> (N("width") :> N("stretch")) @@ (N("min-width") :> N("0px")) @@ (N("max-width") :> N("stretch")) @@ (N("box-sizing") :> N("${sizing}"))]
     IN FlexLined(item, FlexReaching(item, 1), ${EDGES}, 1, 6400).v[N("${name}")]`;
  expect(
    await print(
      [
        `${getLined("content-box", "width")} = N("95px")`,
        `${getLined("border-box", "max-width")} = N("97px")`,
        `${getLined("border-box", "min-width")} = N("0px")`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE"]);
});

it("makes a line as wide as its widest item, or as what shares a baseline needs", async () => {
  const getItem = (side: string, cross: number, rise: number, fall: number) =>
    `[cross |-> ${cross}, side |-> "${side}", rise |-> ${rise}, fall |-> ${fall}, edges |-> [margin |-> LayoutFlush, border |-> LayoutFlush, padding |-> LayoutFlush]]`;
  const getTall = (items: readonly string[]) => `FlexLineTall(<<${items.join(", ")}>>, 1)`;
  expect(
    await print(
      [
        getTall([getItem("none", 30, 0, 30), getItem("none", 20, 0, 20)]),
        getTall([getItem("low", 30, 20, 10), getItem("low", 30, 0, 30)]),
        getTall([getItem("low", 30, 20, 10), getItem("high", 30, 0, 30)]),
      ],
      { isNative: false },
    ),
  ).toEqual(["30", "50", "30"]);
});

// https://compat.spec.whatwg.org/#valdef-flex--webkit-box
it("turns a reversed legacy box around and lets its items shrink below their content", async () => {
  const values = [
    ...["orient", "align", "pack", "flex", "ordinal-group"].map((name) => [
      `-webkit-box-${name}`,
      "vertical",
    ]),
    ["-webkit-box-direction", "reverse"],
    ["min-width", "auto"],
    ["min-height", "9px"],
  ]
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`)
    .join(" @@ ");
  expect(
    await print(
      [
        `LegacyBox(${values})[N("flex-direction")] = N("column-reverse")`,
        `LegacyItem(${values}, FALSE)[N("min-width")] = N("0px")`,
        `N("min-height") \\in DOMAIN LegacyItem(${values}, FALSE)`,
        `N("min-width") \\in DOMAIN LegacyItem(${values}, TRUE)`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE"]);
});
