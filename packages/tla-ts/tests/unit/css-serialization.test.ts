import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getChecks = (rows: readonly (readonly string[])[]) =>
  rows.map((row) => {
    const value = `WebStyleValue(N("${row[0]}"), CssTokensOf(N("${row[1]}")))`;
    return row[2] === undefined
      ? `${value} = Absent`
      : `${value} = <<[name |-> N("${row[0]}"), value |-> N("${row[2]}")]>>`;
  });

const checkRows = async (rows: readonly (readonly string[])[]) =>
  expect(await print(getChecks(rows), { isNative: true })).toEqual(rows.map(() => "TRUE"));

// https://drafts.csswg.org/css-values-5/#calc-mix
it("mixes calculations by their percentages", () =>
  checkRows([
    ["scale", "calc-mix(1 25%, 3 25%, 5, 7)", "calc(4)"],
    ["scale", "calc-mix(1 75%, 3 75%, 5, 7)", "calc(2)"],
    ["scale", "calc-mix(1 calc(150%), 3 100%)", "calc-mix(1 calc(150%), 3 100%)"],
    ["text-indent", "calc-mix(10px 75%, 3em 75%)", "calc-mix(10px 50%, 3em 50%)"],
    ["scale", "calc-mix(1 150%, 3)"],
  ]));

it("writes a clamp() that is open on one side as min() or max()", () =>
  checkRows([
    ["margin-top", "clamp(none, 2px, 3em)", "min(2px, 3em)"],
    ["margin-top", "clamp(1em, 2px, none)", "max(1em, 2px)"],
  ]));

// https://drafts.csswg.org/css-values-4/#ratios
it("writes both numbers of a ratio", () =>
  checkRows([
    ["aspect-ratio", "1.5", "1.5 / 1"],
    ["aspect-ratio", "16 / 9 auto", "auto 16 / 9"],
  ]));

// https://drafts.csswg.org/css-grid-2/#track-listing
it("takes one automatic repetition in a list of tracks", () =>
  checkRows([
    ["grid-template-rows", "subgrid [] [a]", "subgrid [] [a]"],
    ["grid-template-rows", "subgrid repeat(auto-fill, [a]) repeat(auto-fill, [b])"],
  ]));

// https://drafts.csswg.org/css-color-4/#the-hsl-notation
it("clamps the saturation of hsl() at zero, and leaves the parts of hwb() as they are", async () => {
  const rows = [
    [
      "hsla(calc(50deg + (sign(1em - 10px) * 10deg)) -100% 300% / 0.5)",
      "hsl(calc(50deg + (10deg * sign(1em - 10px))) 0 300 / 0.5)",
    ],
    ["hwb(none -6% 87%)", "hwb(none -6% 87%)"],
  ];
  const printed = await print(
    rows.map(
      (row) => `WebStyleValue(N("color"), CssTokensOf(N("${row[0]}")))[1].value = N("${row[1]}")`,
    ),
    { isNative: true },
  );
  expect(printed).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-shapes-1/#typedef-shape-relative-control-point
it("leaves out what control points are relative to anyway", () =>
  checkRows([
    [
      "clip-path",
      "shape(from center, curve to left with 1px 2px from start / 3px 4px from origin)",
      "shape(from center center, curve to left center with 1px 2px from start / 3px 4px)",
    ],
    [
      "clip-path",
      "shape(from 0px 0px, smooth by 5px 6px with 1px 2px from start)",
      "shape(from 0px 0px, smooth by 5px 6px with 1px 2px)",
    ],
    ["clip-path", "ellipse(10px)"],
    ["clip-path", "ellipse(10px 20%)", "ellipse(10px 20%)"],
  ]));

// https://drafts.csswg.org/css-env-1/#env-function
it("takes an env() only with a name", () =>
  checkRows([
    ["top", "env()"],
    ["top", "env(, 10px)"],
    ["top", "env(test,)", "env(test,)"],
  ]));

// https://github.com/w3c/csswg-drafts/issues/14890
it("takes a keyword as one of the words of a family's name", () =>
  checkRows([
    ["font-family", "simple default, inherit bongo", "simple default, inherit bongo"],
    ["font-family", "simple, default"],
  ]));

// https://drafts.csswg.org/css-fonts-4/#font-style-prop
it("keeps an angle's digits past the six that it shows", async () => {
  const getExact = (text: string) =>
    `WebFieldOr(WebStyleValue(N("rotate"), CssTokensOf(N("${text}")))[1], "exact", Absent)`;
  expect(
    await print(
      [`${getExact("3.14159265rad")} = N("3.14159265rad")`, `${getExact("3.5rad")} = Absent`],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-fonts-4/#font-palette-values
it("takes named families and absolute colors in a palette", async () => {
  const getValue = (name: string, text: string) =>
    `CssDescriptorValue("@font-palette-values", N("${name}"), CssTokensOf(N("${text}"))) = Absent`;
  const valid = [
    getValue("font-family", "one, two words"),
    getValue("override-colors", "0 red, 1 color-mix(in lch, red, blue)"),
  ];
  const invalid = [
    getValue("font-family", "one, serif"),
    getValue("override-colors", "0 canvas"),
    getValue("override-colors", "0 light-dark(white, black)"),
    getValue("override-colors", "0 color-mix(in lch, red, color-mix(in lch, currentcolor, black))"),
  ];
  expect(await print([...valid, ...invalid], { isNative: false })).toEqual([
    ...valid.map(() => "FALSE"),
    ...invalid.map(() => "TRUE"),
  ]);
});

// https://drafts.csswg.org/css-values-5/#tree-counting
it("refuses a counter style whose numbers count siblings", async () => {
  const getValue = (name: string, text: string) =>
    `CssDescriptorValue("@counter-style", N("${name}"), CssTokensOf(N("${text}"))) = Absent`;
  expect(
    await print(
      [
        getValue("range", "calc(max(sibling-index(), 2)) infinite"),
        getValue("pad", "calc(max(sibling-count(), 2)) x"),
        getValue("range", "calc(max(1, 2)) infinite"),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE"]);
});

// https://drafts.csswg.org/css-values-4/#numeric-ranges
it("clamps an integer to 32 bits", () =>
  checkRows([
    ["z-index", "-99999999999", "-2147483648"],
    ["z-index", "99999999999", "2147483647"],
  ]));

// https://drafts.csswg.org/css-images-4/#image-set-notation
it("writes each option of an image set as an address with its resolution", () =>
  checkRows([
    ["background-image", "image-set('a.png' 2x)", 'image-set(url(\\"a.png\\") 2x)'],
    ["background-image", "image-set(url(a.png))", 'image-set(url(\\"a.png\\") 1x)'],
    ["background-image", "image-set(image-set(url(a.png)) 2x)"],
  ]));

// https://drafts.csswg.org/css-images-4/#image-set-notation
it("gives each picture of a computed set its resolution", async () => {
  const rows = [
    ["image-set(url(a.png))", 'image-set(url("a.png") 1dppx)'],
    [
      "image-set(url(a.png) type('x'), url(b.png) 2x)",
      'image-set(url("a.png") 1dppx type("x"), url("b.png") 2dppx)',
    ],
    ["image-set(url(a.png) calc(-1 * 1x))", 'image-set(url("a.png") 0dppx)'],
  ];
  const getComputed = (text: string) =>
    `CssText(CssEachComputed(CssGivenParts(N("background-image"), CssNoSpace(CssTokensOf(N("${text}")))), CssAbsolute, Empty, FALSE))`;
  expect(
    await print(
      rows.map((row) => `${getComputed(row[0])} = N(${JSON.stringify(row[1])})`),
      { isNative: false },
    ),
  ).toEqual(rows.map(() => "TRUE"));
});

it("reads the keywords of view transition properties in any case", async () => {
  await checkRows([
    ["view-transition-name", "AUTO", "auto"],
    ["view-transition-name", "Match-Element", "match-element"],
    ["view-transition-name", "Card", "Card"],
    ["view-transition-name", "default"],
    ["view-transition-group", "Nearest", "nearest"],
    ["view-transition-group", "none", "none"],
    ["view-transition-class", "foo Bar", "foo Bar"],
    ["view-transition-class", "foo none"],
    ["view-transition-scope", "ALL", "all"],
    ["view-transition-scope", "foo"],
  ]);
});

it("reads the older values that browsers keep", async () => {
  await checkRows([
    ["text-orientation", "Sideways-Right", "sideways-right"],
    ["alignment-baseline", "-webkit-baseline-middle", "-webkit-baseline-middle"],
    ["text-orientation", "sideways-left"],
    ["width", "-WebKit-Fill-Available", "-webkit-fill-available"],
    ["max-height", "-webkit-fit-content", "-webkit-fit-content"],
    ["min-inline-size", "-webkit-max-content", "-webkit-max-content"],
    ["flex-basis", "-webkit-fill-available"],
    ["width", "-moz-available"],
  ]);
});

// https://drafts.csswg.org/css-overflow-3/#valdef-overflow-overlay
it("reads overlay as auto", () =>
  checkRows([
    ["overflow-x", "overlay", "auto"],
    ["overflow-y", "OVERLAY", "auto"],
    ["overflow-x", "overlay auto"],
  ]));

// https://drafts.csswg.org/cssom-1/#serialize-a-local
it("writes the name of a local font as a string", async () => {
  expect(
    await print(
      [
        `CssDescriptorValue("@font-face", N("src"), CssTokensOf(N("local(two  words), local('one'), url(a)"))) = N("local(\\"two words\\"), local(\\"one\\"), url(\\"a\\")")`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE"]);
});

// https://drafts.csswg.org/css-fonts-4/#font-family-name-syntax
it("takes the word default beside others in the name of a font", () =>
  checkRows([
    ["font-family", "x, default y", "x, default y"],
    ["font-family", "x, serif y"],
  ]));

it("splits a block of font feature values at its semicolons, but not at an escaped one", async () => {
  const text = "@styleset { \\\\;a: 1; b: 2 }";
  expect(
    await print(
      [
        `LET in == N("${text}") read == CssFeatureValues(in, 1, Len(in), <<>>) IN [i \\in DOMAIN read[1].entries |-> read[1].entries[i].name] = <<N(";a"), N("b")>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE"]);
});

// https://drafts.csswg.org/css-fonts-4/#font-display-font-feature-values
it("keeps the last valid font-display of a block of font feature values", async () => {
  const getDisplay = (text: string) =>
    `LET in == N("${text}") IN CssFeatureDisplay(CssFeatureValues(in, 1, Len(in), <<>>))`;
  expect(
    await print(
      [
        `(${getDisplay("font-display: swap; @swash { a: 1 } Font-Display: fallback; font-display: no")}) = N("fallback")`,
        `(${getDisplay("x font-display: swap; y { font-display: swap } @swash { font-display: 1 }")}) = Absent`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-variables-1/#using-variables
it("takes no value with a variable that has a mark or semicolon of its own", () =>
  checkRows([
    ["color", "var(--a)", "var(--a)"],
    ["color", "var(--a) !important"],
    ["color", "var(--a);"],
  ]));

// https://drafts.csswg.org/cssom-1/#serialize-a-css-declaration-block
it("gives the font variants of a system font a text once one of them is set", async () => {
  const getVariant = (rest: string) =>
    `LET Put(block, name, text) == WebStylePutEach(block, WebStyleValue(name, CssTokensOf(text)), FALSE)
         menu == Put(<<>>, N("font"), N("menu"))
     IN WebStyleShort(${rest}, N("font-variant"))`;
  expect(
    await print(
      [
        `(${getVariant("menu")}) = <<>>`,
        `(${getVariant('Put(menu, N("font-variant-numeric"), N("tabular-nums"))')}) = N("tabular-nums")`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});
