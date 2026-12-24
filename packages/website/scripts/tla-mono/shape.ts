import { convert } from "fontverter";
import { Blob, Buffer as TextBuffer, Face, Font, shape } from "harfbuzzjs";
import { ASCII } from "./glyphs";
import { TINTS } from "./font";

export interface TintedText {
  text: string;
  tint: string;
}

export const createShaper = async (woff2: Buffer) => {
  const face = new Face(new Blob(await convert(woff2, "sfnt")));
  const font = new Font(face);
  const characters = new Map(
    ASCII.map((character) => [font.nominalGlyph(character.charCodeAt(0)), character]),
  );
  return (line: string) => {
    const buffer = new TextBuffer();
    buffer.addText(line);
    buffer.guessSegmentProperties();
    shape(font, buffer);
    const runs: TintedText[] = [];
    for (const glyph of buffer.getGlyphInfosAndPositions()) {
      if (glyph.xAdvance === 0) continue;
      const layer = face.getGlyphColorLayers(glyph.codepoint).at(0);
      const tint = layer?.colorIndex === undefined ? "plain" : TINTS[layer.colorIndex];
      const text = characters.get(layer?.glyph ?? glyph.codepoint) ?? "\uFFFD";
      const last = runs.at(-1);
      if (last !== undefined && last.tint === tint) last.text += text;
      else runs.push({ text, tint });
    }
    return runs;
  };
};
