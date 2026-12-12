import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import subsetFont, { type SubsetOptions } from "subset-font";
import { ASCII_TEXT, FONT_TEXT } from "../src/lib/font-text";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const GENERATED_DIRECTORY = join(PACKAGE_DIRECTORY, "src/generated");

interface FontSubset {
  family: string;
  fileName: string;
  source: string;
  text: string;
  weight: string;
  style: string;
  variationAxes: SubsetOptions["variationAxes"];
}

const FONTS: FontSubset[] = [
  {
    family: "Source Serif 4",
    fileName: "source-serif.woff2",
    source:
      "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2",
    text: FONT_TEXT,
    weight: "400 700",
    style: "normal",
    variationAxes: { wght: { min: 400, max: 700 }, opsz: 20 },
  },
  {
    family: "Source Serif 4",
    fileName: "source-serif-italic.woff2",
    source:
      "node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-italic.woff2",
    text: FONT_TEXT,
    weight: "400",
    style: "italic",
    variationAxes: { wght: 400, opsz: 20 },
  },
  {
    family: "OpenMono",
    fileName: "open-mono.woff2",
    source: "fonts/open-mono/OpenMono-Regular.woff2",
    text: FONT_TEXT,
    weight: "400",
    style: "normal",
    variationAxes: undefined,
  },
  {
    family: "Departure Mono",
    fileName: "departure-mono.woff2",
    source: "fonts/departure-mono/DepartureMono-Regular.woff2",
    text: FONT_TEXT,
    weight: "400",
    style: "normal",
    variationAxes: undefined,
  },
  {
    family: "Caveat",
    fileName: "caveat.woff2",
    source: "node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2",
    text: ASCII_TEXT,
    weight: "600",
    style: "normal",
    variationAxes: undefined,
  },
];

mkdirSync(GENERATED_DIRECTORY, { recursive: true });
await Promise.all(
  FONTS.map(async (font) => {
    const subset = await subsetFont(readFileSync(join(PACKAGE_DIRECTORY, font.source)), font.text, {
      targetFormat: "woff2",
      glyphNames: true,
      variationAxes: font.variationAxes,
    });
    writeFileSync(join(GENERATED_DIRECTORY, font.fileName), subset);
  }),
);
writeFileSync(
  join(GENERATED_DIRECTORY, "fonts.css"),
  FONTS.map(
    (font) => `@font-face {
  font-family: "${font.family}";
  src: url("./${font.fileName}") format("woff2");
  font-weight: ${font.weight};
  font-style: ${font.style};
  font-display: swap;
  unicode-range: ${[...new Set(font.text)]
    .map((character) => `U+${character.codePointAt(0)?.toString(16)}`)
    .join(", ")};
}
`,
  ).join("\n"),
);
