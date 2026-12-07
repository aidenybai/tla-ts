import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import subsetFont from "subset-font";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const GENERATED_DIRECTORY = join(PACKAGE_DIRECTORY, "src/generated");

const getText = (ranges: number[][]) =>
  ranges
    .map((entry) =>
      Array.from({ length: entry[1] - entry[0] + 1 }, (_code, index) =>
        String.fromCodePoint(entry[0] + index),
      ).join(""),
    )
    .join("");

const TEXT = getText([
  [0x20, 0x7e],
  [0xa0, 0xa0],
  [0xd7, 0xd7],
  [0x2010, 0x2027],
  [0x2030, 0x203a],
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
  [0x2190, 0x2193],
  [0x21b5, 0x21b5],
  [0x2212, 0x2212],
  [0x2318, 0x2318],
]);

const FONTS = [
  {
    family: "Allo",
    fileName: "allo.woff2",
    source: "node_modules/allo-font/fonts/webfonts/AlloVariableFriendly.woff2",
    text: TEXT,
    weight: "400 600",
    variationAxes: { wght: { min: 400, max: 600 } },
    isInline: false,
  },
  {
    family: "OpenMono",
    fileName: "open-mono.woff2",
    source: "fonts/open-mono/OpenMono-Regular.woff2",
    text: TEXT,
    weight: "400",
    variationAxes: undefined,
    isInline: false,
  },
  {
    family: "Departure Mono",
    fileName: "departure-mono.woff2",
    source: "fonts/departure-mono/DepartureMono-Regular.woff2",
    text: "TLA-ts 404 Formally Verified TypeScript A Formal Verification Primer Blog",
    weight: "400",
    variationAxes: undefined,
    isInline: true,
  },
  {
    family: "Caveat",
    fileName: "caveat.woff2",
    source: "node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2",
    text: getText([[0x20, 0x7e]]),
    weight: "600",
    variationAxes: undefined,
    isInline: false,
  },
];

mkdirSync(GENERATED_DIRECTORY, { recursive: true });
const subsets = await Promise.all(
  FONTS.map((font) =>
    subsetFont(readFileSync(join(PACKAGE_DIRECTORY, font.source)), font.text, {
      targetFormat: "woff2",
      glyphNames: true,
      variationAxes: font.variationAxes,
    }),
  ),
);
for (let index = 0; index < FONTS.length; index++) {
  const font = FONTS[index];

  if (!font.isInline) writeFileSync(join(GENERATED_DIRECTORY, font.fileName), subsets[index]);
}
writeFileSync(
  join(GENERATED_DIRECTORY, "fonts.css"),
  FONTS.map(
    (font, index) => `@font-face {
  font-family: "${font.family}";
  src: url("${font.isInline ? `data:font/woff2;base64,${subsets[index].toString("base64")}` : `./${font.fileName}`}") format("woff2");
  font-weight: ${font.weight};
  font-style: normal;
  font-display: swap;
  unicode-range: ${[...new Set(font.text)]
    .map((character) => `U+${character.codePointAt(0)?.toString(16)}`)
    .join(", ")};
}
`,
  ).join("\n"),
);
