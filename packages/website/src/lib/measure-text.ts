import { readFileSync } from "node:fs";
import { Blob, Buffer, Face, Feature, Font, Variation, shape } from "harfbuzzjs";
import subsetFont from "subset-font";
import { UnsupportedProseError } from "./errors";
import { FONT_TEXT } from "./font-text";
import { LETTERS_FEATURE } from "../../scripts/letters";

export type FontName = "regular" | "bold" | "italic" | "code";

export const BODY_SIZE = 16;
const CODE_SIZE = 13;
const FEATURES = [
  ...["liga", "clig", "calt", "dlig", "hlig"].map((tag) => new Feature(tag, 0)),
  new Feature(LETTERS_FEATURE, 1),
];

const loadFont = async (fileName: string, size: number, weight: number) => {
  const face = new Face(
    new Blob(
      await subsetFont(
        readFileSync(new URL(`../generated/${fileName}`, import.meta.url)),
        FONT_TEXT,
        { targetFormat: "sfnt" },
      ),
    ),
  );
  const font = new Font(face);
  font.setVariations([new Variation("wght", weight)]);
  return { font, scale: size / face.upem };
};

const regular = await loadFont("inter.woff2", BODY_SIZE, 400);
const FONTS = {
  regular,
  bold: await loadFont("inter-bold.woff2", BODY_SIZE, 700),
  italic: regular,
  code: await loadFont("open-mono.woff2", CODE_SIZE, 400),
};

export const measureText = (text: string, fontName: FontName) => {
  const buffer = new Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  shape(FONTS[fontName].font, buffer, FEATURES);
  if (buffer.getGlyphInfos().some((glyph) => glyph.codepoint === 0)) {
    throw new UnsupportedProseError(`The ${fontName} font has no glyph for part of "${text}".`);
  }
  let advance = 0;
  for (const position of buffer.getGlyphPositions()) advance += position.xAdvance;
  return advance * FONTS[fontName].scale;
};
