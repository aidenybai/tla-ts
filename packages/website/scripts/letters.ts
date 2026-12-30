import { FontIo, Ot } from "ot-builder";
import { UnsupportedFontError } from "../src/lib/errors";

type Before = "nothing" | "hyphen" | "small" | "AEOU" | "capital" | "digit";
type After = "nothing" | "vowel" | "small" | "l" | "capital" | "digit";

export const LETTERS_FEATURE = "READ";
const DIGIT_FEATURES = ["cv03", "cv04", "cv09"];
const VARIANT_FEATURES = ["case", "pnum", "tnum", "zero", "cv05", "cv08", ...DIGIT_FEATURES];

const UNREAD_TABLES = ["GPOS", "GDEF", "HVAR", "MVAR", "STAT", "avar", "fvar", "gvar"];

const CONSONANTS = "bcdfghjkmnpqrstvwxyz";
const BEFORE_TEXT: Record<Before, string> = {
  hyphen: "-\u2010\u2011",
  small: `aeioul${CONSONANTS}`,
  AEOU: "AEOU",
  capital: "BCDFGHIJKLMNPQRSTVWXYZ",
  digit: "0123456789",
  nothing: "",
};
const AFTER_TEXT: Record<After, string> = {
  vowel: "aeiou",
  l: "l",
  small: CONSONANTS,
  capital: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digit: "0123456789",
  nothing: "",
};

const BAR: Record<Before, Record<After, string>> = {
  nothing: { nothing: "I", vowel: "l", small: "I", l: "l", capital: "I", digit: "?" },
  hyphen: { nothing: "?", vowel: "l", small: "I", l: "l", capital: "I", digit: "?" },
  small: { nothing: "l", vowel: "l", small: "l", l: "l", capital: "?", digit: "l" },
  AEOU: { nothing: "?", vowel: "l", small: "l", l: "l", capital: "I", digit: "?" },
  capital: { nothing: "I", vowel: "l", small: "?", l: "l", capital: "I", digit: "I" },
  digit: { nothing: "?", vowel: "l", small: "?", l: "?", capital: "?", digit: "?" },
};
const ROUND: Record<Before, Record<After, string>> = {
  nothing: { nothing: "0", vowel: "O", small: "O", l: "O", capital: "O", digit: "0" },
  hyphen: { nothing: "0", vowel: "O", small: "O", l: "O", capital: "O", digit: "0" },
  small: { nothing: "?", vowel: "O", small: "O", l: "O", capital: "O", digit: "0" },
  AEOU: { nothing: "O", vowel: "O", small: "O", l: "O", capital: "O", digit: "?" },
  capital: { nothing: "O", vowel: "O", small: "O", l: "O", capital: "O", digit: "?" },
  digit: { nothing: "0", vowel: "0", small: "0", l: "0", capital: "?", digit: "0" },
};
const SHAPES = [
  { character: "I", feature: "cv08", table: BAR },
  { character: "l", feature: "cv05", table: BAR },
  { character: "0", feature: "zero", table: ROUND },
];

const isBefore = (name: string): name is Before => name in BEFORE_TEXT;
const isAfter = (name: string): name is After => name in AFTER_TEXT;

export const addLetters = (source: Buffer) => {
  const sfnt = FontIo.readSfntOtf(source);
  const layout = FontIo.readSfntOtf(source);
  for (const tag of UNREAD_TABLES) layout.tables.delete(tag);
  const font = FontIo.readFont(layout, Ot.ListGlyphStoreFactory);
  const cmap = font.cmap;
  const gsub = font.gsub;
  if (!cmap || !gsub) throw new UnsupportedFontError("The font needs a cmap and a GSUB table.");

  const getLookups = (tag: string) => {
    const feature = gsub.features.find((innerFeature) => innerFeature.tag === tag);
    if (!feature) throw new UnsupportedFontError(`The font has no ${tag} feature.`);
    return feature.lookups;
  };
  const variantMaps = VARIANT_FEATURES.flatMap(getLookups).flatMap((lookup) =>
    lookup instanceof Ot.Gsub.Single ? [lookup.mapping] : [],
  );
  const getGlyphs = (text: string) => {
    const glyphs = new Set<Ot.Glyph>();
    for (const character of text) {
      const glyph = cmap.unicode.get(character.codePointAt(0) ?? 0);
      if (!glyph) throw new UnsupportedFontError(`The font has no glyph for "${character}".`);
      glyphs.add(glyph);
    }
    for (const glyph of glyphs) {
      for (const mapping of variantMaps) {
        const variant = mapping.get(glyph);
        if (variant) glyphs.add(variant);
      }
    }
    return glyphs;
  };

  const chain = new Ot.Gsub.Chaining();
  for (const shape of SHAPES) {
    const input = getGlyphs(shape.character);
    const applications = getLookups(shape.feature).map((lookup) => ({ at: 0, apply: lookup }));
    for (const before of Object.keys(BEFORE_TEXT).filter(isBefore)) {
      const row = shape.table[before];
      const backtrack = before === "nothing" ? [] : [getGlyphs(BEFORE_TEXT[before])];
      const isKeptAlone = row.nothing === shape.character;
      const otherText = Object.keys(AFTER_TEXT)
        .filter(isAfter)
        .filter((after) => (row[after] === shape.character) !== isKeptAlone)
        .map((after) => AFTER_TEXT[after])
        .join("");
      const context = { inputBegins: backtrack.length, inputEnds: backtrack.length + 1 };
      if (otherText !== "") {
        chain.rules.push({
          ...context,
          match: [...backtrack, input, getGlyphs(otherText)],
          applications: isKeptAlone ? applications : [],
        });
      }
      chain.rules.push({
        ...context,
        match: [...backtrack, input],
        applications: isKeptAlone ? [] : applications,
      });
    }
  }
  gsub.lookups.push(chain);

  const feature = { tag: LETTERS_FEATURE, lookups: [...DIGIT_FEATURES.flatMap(getLookups), chain] };
  gsub.features.push(feature);
  for (const script of gsub.scripts.values()) {
    for (const language of [script.defaultLanguage, ...script.languages.values()]) {
      language?.features.push(feature);
    }
  }

  const table = FontIo.writeFont(font).tables.get("GSUB");
  if (!table) throw new UnsupportedFontError("ot-builder wrote no GSUB table.");
  sfnt.tables.set("GSUB", table);
  return FontIo.writeSfntOtf(sfnt);
};
