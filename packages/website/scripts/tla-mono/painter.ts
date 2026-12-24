import type { Verdicts } from "./evaluator";
import {
  ASCII,
  CHECKED,
  DIGITS,
  FAIL_TEXT,
  type GlyphSource,
  IDENTIFIER,
  KEYWORDS,
  OPERATORS,
  PASS_TEXT,
  type Tint,
} from "./glyphs";
import {
  addBackwardRules,
  addExpansion,
  addReplacement,
  addRules,
  type Coverage,
  type Layout,
  SKIP_MARKS,
  SKIP_NOTHING,
  skipOtherMarks,
} from "./layout";

export const addPainter = (layout: Layout, glyphs: GlyphSource, verdicts: Verdicts) => {
  const getGlyphs = (characters: readonly string[]) => characters.map(glyphs.getGlyph);
  const getTints = (characters: Iterable<string>, tint: Tint) =>
    Array.from(characters, (character) => glyphs.getTint(character, tint));
  const spread = (marks: Coverage, tint: "pass" | "fail") => {
    const equals = [glyphs.getTint("=", tint)];
    const painted = getTints(CHECKED, tint);
    const after = [...marks, ...painted, ...equals];
    return addBackwardRules(layout, skipOtherMarks(layout, marks, SKIP_NOTHING), [
      { from: getGlyphs(CHECKED), to: painted, after },
      { before: getGlyphs([..."< tx"]), from: getGlyphs(["="]), to: equals, after },
    ]);
  };
  const query = glyphs.getGlyph("?");
  const expand = (mark: Coverage, text: string, tint: "pass" | "fail") => ({
    input: [[query]],
    after: [mark],
    apply: [
      { position: 0, lookup: addExpansion(layout, new Map([[query, getTints(text, tint)]])) },
    ],
  });
  const paint = (characters: readonly string[], tint: Tint) =>
    addReplacement(layout, getGlyphs(characters), getTints(characters, tint));

  const safe = spread(verdicts.safe, "pass");
  const unsafe = spread(verdicts.unsafe, "fail");
  const answers = addRules(
    layout,
    skipOtherMarks(layout, [...verdicts.passed, ...verdicts.failed], SKIP_NOTHING),
    [expand(verdicts.passed, PASS_TEXT, "pass"), expand(verdicts.failed, FAIL_TEXT, "fail")],
  );

  const comment = paint(ASCII, "comment");
  const keyword = paint([...KEYWORDS.join("")], "keyword");
  const identifier = getGlyphs(IDENTIFIER);
  const spellings = KEYWORDS.map((word) => getGlyphs([...word]).map((glyph) => [glyph]));
  const syntax = addRules(layout, SKIP_MARKS, [
    {
      before: getTints(ASCII, "comment"),
      input: [getGlyphs(ASCII)],
      apply: [{ position: 0, lookup: comment }],
    },
    ...[..."/\\"].map((opening, index) => ({
      input: [getGlyphs([opening]), getGlyphs([[..."/*"][index]])],
      apply: [
        { position: 0, lookup: comment },
        { position: 1, lookup: comment },
      ],
    })),
    { before: identifier, input: [identifier] },
    ...spellings.map((input) => ({ input, after: [identifier] })),
    ...spellings.map((input) => ({
      input,
      apply: input.map((_glyph, position) => ({ position, lookup: keyword })),
    })),
    {
      input: [getGlyphs(OPERATORS)],
      apply: [{ position: 0, lookup: paint(OPERATORS, "operator") }],
    },
    { input: [getGlyphs(DIGITS)], apply: [{ position: 0, lookup: paint(DIGITS, "number") }] },
  ]);
  layout.features.push(safe, unsafe, answers, syntax);
};
