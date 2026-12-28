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
    family: "Inter",
    fileName: "inter.woff2",
    source: "node_modules/inter-ui/variable/InterVariable.woff2",
    text: FONT_TEXT,
    weight: "400 600",
    style: "normal",
    variationAxes: { wght: { min: 400, max: 600 }, opsz: 16 },
  },
  {
    family: "Inter",
    fileName: "inter-bold.woff2",
    source: "node_modules/inter-ui/variable/InterVariable.woff2",
    text: FONT_TEXT,
    weight: "700",
    style: "normal",
    variationAxes: { wght: 700, opsz: 16 },
  },
  {
    family: "TeX Gyre Schola",
    fileName: "schola.woff2",
    source: "fonts/tex-gyre-schola/texgyreschola-regular.otf",
    text: FONT_TEXT,
    weight: "400",
    style: "normal",
    variationAxes: undefined,
  },
  {
    family: "TeX Gyre Schola",
    fileName: "schola-bold.woff2",
    source: "fonts/tex-gyre-schola/texgyreschola-bold.otf",
    text: FONT_TEXT,
    weight: "700",
    style: "normal",
    variationAxes: undefined,
  },
  {
    family: "TeX Gyre Schola",
    fileName: "schola-italic.woff2",
    source: "fonts/tex-gyre-schola/texgyreschola-italic.otf",
    text: FONT_TEXT,
    weight: "400",
    style: "italic",
    variationAxes: undefined,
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

  writeFileSync(join(GENERATED_DIRECTORY, font.fileName), subsets[index]);
}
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
