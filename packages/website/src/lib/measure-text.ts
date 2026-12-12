import { readFileSync } from "node:fs";
import { Blob, Buffer, Face, Feature, Font, Variation, shape } from "harfbuzzjs";
import subsetFont from "subset-font";
import { UnsupportedProseError } from "./errors";
import { FONT_TEXT } from "./font-text";

export type FontName = "regular" | "bold" | "italic" | "code";

export const BODY_SIZE = 16;
const CODE_SIZE = 13;
const LIGATURES_OFF = ["liga", "clig", "calt", "dlig", "hlig"].map((tag) => new Feature(tag, 0));

const loadFont = async (path: string, size: number, weight: number) => {
  const face = new Face(
    new Blob(
      await subsetFont(readFileSync(new URL(path, import.meta.url)), FONT_TEXT, {
        targetFormat: "sfnt",
      }),
    ),
  );
  const font = new Font(face);
  font.setVariations([new Variation("wght", weight), new Variation("opsz", size)]);
  return { font, scale: size / face.upem };
};

const ALLO = "../../node_modules/allo-font/fonts/webfonts";
const FONTS = {
  regular: await loadFont(`${ALLO}/AlloVariableFriendly.woff2`, BODY_SIZE, 400),
  bold: await loadFont(`${ALLO}/AlloVariableFriendly.woff2`, BODY_SIZE, 700),
  italic: await loadFont(`${ALLO}/Allo-Oblique.woff2`, BODY_SIZE, 400),
  code: await loadFont("../../fonts/open-mono/OpenMono-Regular.woff2", CODE_SIZE, 400),
};

export const measureText = (text: string, fontName: FontName) => {
  const buffer = new Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  shape(FONTS[fontName].font, buffer, LIGATURES_OFF);
  if (buffer.getGlyphInfos().some((glyph) => glyph.codepoint === 0)) {
    throw new UnsupportedProseError(`The ${fontName} font has no glyph for part of "${text}".`);
  }
  let advance = 0;
  for (const position of buffer.getGlyphPositions()) advance += position.xAdvance;
  return advance * FONTS[fontName].scale;
};
