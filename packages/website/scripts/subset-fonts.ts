import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import subsetFont from "subset-font";
import { ASCII_TEXT, FONT_TEXT } from "../src/lib/font-text";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const GENERATED_DIRECTORY = join(PACKAGE_DIRECTORY, "src/generated");

const FONTS = [
  {
    family: "Allo",
    fileName: "allo.woff2",
    source: "node_modules/allo-font/fonts/webfonts/AlloVariableFriendly.woff2",
    text: FONT_TEXT,
    weight: "400 600",
    variationAxes: { wght: { min: 400, max: 600 } },
    isInline: false,
  },
  {
    family: "OpenMono",
    fileName: "open-mono.woff2",
    source: "fonts/open-mono/OpenMono-Regular.woff2",
    text: FONT_TEXT,
    weight: "400",
    variationAxes: undefined,
    isInline: false,
  },
  {
    family: "Departure Mono",
    fileName: "departure-mono.woff2",
    source: "fonts/departure-mono/DepartureMono-Regular.woff2",
    text: "TLA-ts 404 Formally Verified TypeScript",
    weight: "400",
    variationAxes: undefined,
    isInline: true,
  },
  {
    family: "Caveat",
    fileName: "caveat.woff2",
    source: "node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2",
    text: ASCII_TEXT,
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
