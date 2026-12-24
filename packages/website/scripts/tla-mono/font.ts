/// <reference path="../fontverter.d.ts" />
/// <reference path="../subset-font.d.ts" />
import { convert } from "fontverter";
import { Blob, Face, Font } from "harfbuzzjs";
import subsetFont from "subset-font";
import { addEvaluator } from "./evaluator";
import { ASCII, type GlyphSource, type Tint, TINTED } from "./glyphs";
import { createLayout, encodeGlyphClasses, encodeSubstitutions } from "./layout";
import { addLexer } from "./lexer";
import { createMarks } from "./marks";
import { addPainter } from "./painter";
import { addConsistencyChecks, addParser } from "./parser";
import {
  createReference,
  drawPolygon,
  encodeNames,
  encodePalettes,
  encodeTints,
  type Glyph,
  readGlyphs,
  readTables,
  type TintedGlyph,
  writeGlyphs,
  writeTables,
} from "./sfnt";

export const GEIST_MONO_URL = new URL(
  "../../node_modules/@fontsource/geist-mono/files/geist-mono-latin-400-normal.woff2",
  import.meta.url,
);
export const TLA_MONO_URL = new URL("../../public/font/tla-mono.woff2", import.meta.url);

export const TINTS: Tint[] = ["pass", "fail", "keyword", "operator", "number", "comment"];
const LIGHT_PALETTE = ["15803d", "dc2626", "7e22ce", "0369a1", "b45309", "64748b"];
const DARK_PALETTE = ["4ade80", "f87171", "c084fc", "38bdf8", "fbbf24", "94a3b8"];
const DROPPED_TABLES = ["GSUB", "GPOS", "GDEF", "gasp"];
const CHECK_MARK = [
  [55, 310],
  [125, 385],
  [240, 240],
  [485, 685],
  [560, 625],
  [250, 75],
];
const CROSS_MARK = [
  [85, 575],
  [160, 650],
  [300, 485],
  [440, 650],
  [515, 575],
  [370, 410],
  [515, 245],
  [440, 170],
  [300, 335],
  [160, 170],
  [85, 245],
  [230, 410],
];
const FONT_NAMES: [number, string][] = [
  [1, "TLA Mono"],
  [2, "Regular"],
  [3, "TLAMono-Regular"],
  [4, "TLA Mono"],
  [5, "Version 1.0"],
  [6, "TLAMono-Regular"],
  [13, "This Font Software is licensed under the SIL Open Font License, Version 1.1."],
  [14, "https://openfontlicense.org"],
];

export const createTlaMono = async (base: Buffer) => {
  const subset = await subsetFont(base, ASCII.join(""), {
    targetFormat: "sfnt",
    noHinting: true,
    dropTables: DROPPED_TABLES,
  });
  const face = new Face(new Blob(subset));
  const font = new Font(face);
  const characters = new Map(
    ASCII.map((character) => [character, font.nominalGlyph(character.charCodeAt(0)) ?? 0]),
  );
  const getGlyph = (character: string) => characters.get(character) ?? 0;
  const tables = readTables(subset);
  const glyphs = readGlyphs(tables);
  const advance = glyphs[getGlyph("0")].advance;
  const addGlyph = (glyph: Glyph) => glyphs.push(glyph) - 1;
  characters.set("✓", addGlyph({ outline: drawPolygon(CHECK_MARK), advance, bearing: 55 }));
  characters.set("✗", addGlyph({ outline: drawPolygon(CROSS_MARK), advance, bearing: 85 }));

  const tinted: TintedGlyph[] = [];
  const tints = TINTS.map(
    (tint, color) =>
      new Map(
        [...new Set(TINTED[tint])].map((character) => {
          const source = getGlyph(character);
          const glyph = addGlyph(createReference(glyphs, source));
          tinted.push({ glyph, source, color });
          return [character, glyph];
        }),
      ),
  );
  const source: GlyphSource = {
    getGlyph,
    getTint: (character, tint) => tints[TINTS.indexOf(tint)].get(character) ?? 0,
  };

  const layout = createLayout();
  const firstMark = glyphs.length;
  const marks = createMarks(firstMark);
  const lexer = addLexer(layout, source, marks);
  layout.features.push(lexer, ...addConsistencyChecks(layout, marks), addParser(layout, marks));
  addPainter(layout, source, addEvaluator(layout, marks));
  for (const _mark of marks.getAllMarks())
    addGlyph({ outline: Buffer.alloc(0), advance: 0, bearing: 0 });

  writeGlyphs(tables, glyphs);
  tables.set("COLR", encodeTints(tinted));
  tables.set("CPAL", encodePalettes(LIGHT_PALETTE, DARK_PALETTE));
  tables.set("GSUB", encodeSubstitutions(layout));
  tables.set("GDEF", encodeGlyphClasses(layout, firstMark, glyphs.length));
  tables.set("name", encodeNames([[0, face.getName(0, "en")], ...FONT_NAMES]));
  return convert(writeTables(tables), "woff2");
};
