import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const PALETTES = `<<[colors |-> <<N("red"), N("lime")>>, isLight |-> TRUE, isDark |-> FALSE], [colors |-> <<N("blue"), N("white")>>, isLight |-> FALSE, isDark |-> TRUE]>>`;

const getRule = (name: string, family: string, descriptors: Record<string, string>) => {
  const block = Object.entries({ "font-family": family, ...descriptors }).map(
    (entry) => `[name |-> N("${entry[0]}"), value |-> N("${entry[1]}")]`,
  );
  return `[k |-> "font-palette-values", name |-> N("${name}"), block |-> <<${block.join(", ")}>>]`;
};

const RULES = [
  getRule("--one", "Bixa", { "base-palette": "1" }),
  getRule("--one", "Other", { "base-palette": "0" }),
  getRule("--two", "bixa", {
    "base-palette": "dark",
    "override-colors": "calc(1 + 0) black, 9 red",
  }),
  getRule("--far", "Bixa", { "base-palette": "7" }),
];

const getColors = (value: string) =>
  `LET colors == FontPaletteOf([facts |-> <<${RULES.join(", ")}>>, view |-> <<IntV(800).value, IntV(600).value>>], [name |-> N("Bixa")], ${PALETTES}, CssNoSpace(CssTokensOf(N("${value}")))[1]) IN [i \\in DOMAIN colors |-> CssColorText(CssColorOfText(colors[i], CssAbsolute))]`;

const checkColors = async (rows: string[][]) => {
  const shown = await print(
    rows.map((row) => `(${getColors(row[0])}) = <<N("${row[1]}"), N("${row[2]}")>>`),
    { isNative: false },
  );
  expect(rows.map((row, index) => [row[0], shown[index]])).toEqual(
    rows.map((row) => [row[0], "TRUE"]),
  );
};

// https://drafts.csswg.org/css-fonts-4/#font-palette-values
it("takes the colors of a font from the last rule for its family", () =>
  checkColors([
    ["normal", "rgb(255, 0, 0)", "rgb(0, 255, 0)"],
    ["light", "rgb(255, 0, 0)", "rgb(0, 255, 0)"],
    ["dark", "rgb(0, 0, 255)", "rgb(255, 255, 255)"],
    ["--one", "rgb(0, 0, 255)", "rgb(255, 255, 255)"],
    ["--two", "rgb(0, 0, 255)", "rgb(0, 0, 0)"],
    ["--far", "rgb(255, 0, 0)", "rgb(0, 255, 0)"],
    ["--none", "rgb(255, 0, 0)", "rgb(0, 255, 0)"],
  ]));

it("mixes palettes color by color", () =>
  checkColors([
    ["palette-mix(in srgb, normal, dark)", "color(srgb 0.5 0 0.5)", "color(srgb 0.5 1 0.5)"],
    ["palette-mix(in srgb, normal 100%, dark 0%)", "color(srgb 1 0 0)", "color(srgb 0 1 0)"],
  ]));
