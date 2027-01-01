export type Tint = "pass" | "fail" | "keyword" | "operator" | "number" | "comment";

export interface GlyphSource {
  getGlyph: (character: string) => number;
  getTint: (character: string, tint: Tint) => number;
}

export const PASS_TEXT = "✓ OK";
export const FAIL_TEXT = "✗ VIOLATION";
export const ASCII = Array.from({ length: 95 }, (_character, index) =>
  String.fromCharCode(32 + index),
);
export const DIGITS = [..."0123456789"];
export const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_"];
export const IDENTIFIER = [...LETTERS, ...DIGITS];
export const KEYWORDS = ["export", "const", "let", "if", "inv", "Init", "Next"];
export const OPERATORS = [..."<>=+-%|"];
export const CHECKED = [..."countxide +-<", ...DIGITS];

export const TINTED: Record<Tint, readonly string[]> = {
  pass: [...CHECKED, "=", ...PASS_TEXT],
  fail: [...CHECKED, "=", ...FAIL_TEXT],
  keyword: [...KEYWORDS.join("")],
  operator: OPERATORS,
  number: DIGITS,
  comment: ASCII,
};
