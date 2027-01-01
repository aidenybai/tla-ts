import { ASCII, DIGITS, type GlyphSource, IDENTIFIER, LETTERS } from "./glyphs";
import {
  addExpansion,
  addRules,
  type ContextRule,
  type Coverage,
  type Layout,
  SKIP_NOTHING,
} from "./layout";
import type { Marks, Spelling } from "./marks";

export const addLexer = (layout: Layout, glyphs: GlyphSource, marks: Marks) => {
  const zero = [glyphs.getGlyph("0")];
  const digit = DIGITS.map(glyphs.getGlyph);
  const letter = LETTERS.map(glyphs.getGlyph);
  const identifier = IDENTIFIER.map(glyphs.getGlyph);
  const visible = [0, ...ASCII.slice(1).map(glyphs.getGlyph)];
  const appendMark = (sources: Coverage, mark: Coverage) =>
    addExpansion(layout, new Map(sources.map((glyph) => [glyph, [glyph, ...mark]])));
  const appendIdentifier = [{ position: 0, lookup: appendMark(identifier, marks.identifier) }];
  const unknown = appendMark(visible, marks.unknown);

  const matchSpelling = (spelling: Spelling): ContextRule => {
    const input = Array.from(spelling.text, glyphs.getGlyph);
    return {
      input: input.map((glyph) => [glyph]),
      apply: [{ position: input.length - 1, lookup: appendMark(input.slice(-1), spelling.mark) }],
    };
  };

  return addRules(layout, SKIP_NOTHING, [
    { before: identifier, input: [identifier], after: [identifier] },
    { before: identifier, input: [identifier], apply: appendIdentifier },
    { input: [digit, digit, digit], apply: [{ position: 2, lookup: unknown }] },
    { input: [zero, digit], apply: [{ position: 1, lookup: unknown }] },
    { input: [digit, digit], after: [letter], apply: [{ position: 1, lookup: unknown }] },
    { input: [digit], after: [letter], apply: [{ position: 0, lookup: unknown }] },
    ...marks.numbers
      .map((mark, value) => matchSpelling({ text: String(value), mark: [mark] }))
      .reverse(),
    ...marks.words.spellings.map((spelling) => ({
      input: Array.from(spelling.text, (character) => [glyphs.getGlyph(character)]),
      after: [identifier],
    })),
    ...marks.words.spellings.map(matchSpelling),
    { input: [letter], after: [identifier] },
    { input: [letter], apply: appendIdentifier },
    ...marks.symbols.spellings.map(matchSpelling),
    { input: [visible], apply: [{ position: 0, lookup: unknown }] },
  ]);
};
