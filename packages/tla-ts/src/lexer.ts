import { TlaSyntaxError } from "./errors";
import { getEndOfFile } from "./sany/lexer";

type TokenKind =
  | "Identifier"
  | "Number"
  | "Decimal"
  | "String"
  | "Operator"
  | "Keyword"
  | "Step"
  | "Separator"
  | "ModuleEnd"
  | "End";

export interface Token {
  kind: TokenKind;
  text: string;
  spelling?: string;
  line: number;
  column: number;
  endColumn: number;
}

export const KEYWORDS = new Set([
  "ACTION",
  "ACTIONS",
  "ASSUME",
  "ASSUMPTION",
  "AXIOM",
  "BY",
  "CASE",
  "CHOOSE",
  "CONSTANT",
  "CONSTANTS",
  "COROLLARY",
  "DEF",
  "DEFINE",
  "DEFS",
  "DOMAIN",
  "ELSE",
  "ENABLED",
  "EXCEPT",
  "EXTENDS",
  "HAVE",
  "HIDE",
  "IF",
  "IN",
  "INSTANCE",
  "LAMBDA",
  "LEMMA",
  "LET",
  "LOCAL",
  "MODULE",
  "NEW",
  "OBVIOUS",
  "OMITTED",
  "ONLY",
  "OTHER",
  "PICK",
  "PROOF",
  "PROPOSITION",
  "PROVE",
  "QED",
  "RECURSIVE",
  "STATE",
  "SUBSET",
  "SUFFICES",
  "TAKE",
  "TEMPORAL",
  "TEMPORALS",
  "THEN",
  "THEOREM",
  "UNCHANGED",
  "UNION",
  "USE",
  "VARIABLE",
  "VARIABLES",
  "WITH",
  "WITNESS",
]);

const BACKSLASH_OPERATORS = new Map([
  ["in", "\\in"],
  ["notin", "\\notin"],
  ["subseteq", "\\subseteq"],
  ["subset", "\\subset"],
  ["supseteq", "\\supseteq"],
  ["supset", "\\supset"],
  ["cup", "\\cup"],
  ["union", "\\cup"],
  ["cap", "\\cap"],
  ["intersect", "\\cap"],
  ["X", "\\X"],
  ["times", "\\X"],
  ["o", "\\o"],
  ["circ", "\\o"],
  ["div", "\\div"],
  ["land", "/\\"],
  ["lor", "\\/"],
  ["lnot", "~"],
  ["neg", "~"],
  ["equiv", "<=>"],
  ["leq", "<="],
  ["geq", ">="],
  ["A", "\\A"],
  ["forall", "\\A"],
  ["E", "\\E"],
  ["exists", "\\E"],
  ["AA", "\\AA"],
  ["EE", "\\EE"],
  ["cdot", "\\cdot"],
  ["sqsubseteq", "\\sqsubseteq"],
  ["sqsupseteq", "\\sqsupseteq"],
  ["sqsubset", "\\sqsubset"],
  ["sqsupset", "\\sqsupset"],
  ["sqcap", "\\sqcap"],
  ["sqcup", "\\sqcup"],
  ["oplus", "\\oplus"],
  ["ominus", "\\ominus"],
  ["otimes", "\\otimes"],
  ["oslash", "\\oslash"],
  ["odot", "\\odot"],
  ["uplus", "\\uplus"],
  ["prec", "\\prec"],
  ["preceq", "\\preceq"],
  ["succ", "\\succ"],
  ["succeq", "\\succeq"],
  ["sim", "\\sim"],
  ["simeq", "\\simeq"],
  ["approx", "\\approx"],
  ["cong", "\\cong"],
  ["asymp", "\\asymp"],
  ["doteq", "\\doteq"],
  ["propto", "\\propto"],
  ["wr", "\\wr"],
  ["star", "\\star"],
  ["bullet", "\\bullet"],
  ["bigcirc", "\\bigcirc"],
  ["ll", "\\ll"],
  ["gg", "\\gg"],
]);

const SYMBOL_ALIASES = new Map([
  ["/=", "#"],
  ["=<", "<="],
  ["(+)", "\\oplus"],
  ["(-)", "\\ominus"],
  ["(.)", "\\odot"],
  ["(/)", "\\oslash"],
  ["(\\X)", "\\otimes"],
]);

const SYMBOL_OPERATORS = [
  "-+->",
  "(\\X)",
  "<=>",
  "|->",
  "...",
  "::=",
  ">>_",
  "(+)",
  "(-)",
  "(.)",
  "(/)",
  "==",
  "=>",
  "=<",
  "=|",
  "<<",
  "<=",
  "<>",
  "<-",
  ">>",
  ">=",
  "/\\",
  "\\/",
  "/=",
  "[]",
  "]_",
  "|-",
  "|=",
  "||",
  "->",
  "-|",
  "~>",
  "..",
  "::",
  ":=",
  ":>",
  "<:",
  "@@",
  "++",
  "--",
  "-.",
  "**",
  "//",
  "^^",
  "^+",
  "^*",
  "^#",
  "%%",
  "##",
  "&&",
  "$$",
  "??",
  "!!",
  "=",
  "<",
  ">",
  "/",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
  "|",
  "-",
  "~",
  ".",
  ":",
  "@",
  ",",
  "'",
  "!",
  "#",
  "%",
  "+",
  "*",
  "^",
  "&",
  "$",
  "?",
];

const UNICODE_OPERATORS = new Map([
  ["∃", "\\E"],
  ["∀", "\\A"],
  ["∷", "::"],
  ["≜", "=="],
  ["⟨", "<<"],
  ["⟩_", ">>_"],
  ["⟩", ">>"],
  ["→", "->"],
  ["←", "<-"],
  ["↦", "|->"],
  ["⁺", "^+"],
  ["¬", "~"],
  ["□", "[]"],
  ["◇", "<>"],
  ["∧", "/\\"],
  ["∨", "\\/"],
  ["∈", "\\in"],
  ["≈", "\\approx"],
  ["≔", ":="],
  ["≍", "\\asymp"],
  ["◯", "\\bigcirc"],
  ["⩴", "::="],
  ["●", "\\bullet"],
  ["∩", "\\cap"],
  ["⋅", "\\cdot"],
  ["∘", "\\o"],
  ["≅", "\\cong"],
  ["∪", "\\cup"],
  ["÷", "\\div"],
  ["≐", "\\doteq"],
  ["‥", ".."],
  ["…", "..."],
  ["≡", "<=>"],
  ["‼", "!!"],
  ["≥", ">="],
  ["≫", "\\gg"],
  ["⇔", "<=>"],
  ["⇒", "=>"],
  ["⫤", "=|"],
  ["↝", "~>"],
  ["≤", "<="],
  ["≪", "\\ll"],
  ["⊣", "-|"],
  ["≠", "#"],
  ["∉", "\\notin"],
  ["⊙", "\\odot"],
  ["⊖", "\\ominus"],
  ["⊕", "\\oplus"],
  ["⊘", "\\oslash"],
  ["⊗", "\\otimes"],
  ["⇸", "-+->"],
  ["≺", "\\prec"],
  ["⪯", "\\preceq"],
  ["∝", "\\propto"],
  ["⁇", "??"],
  ["⊨", "|="],
  ["⊢", "|-"],
  ["∼", "\\sim"],
  ["≃", "\\simeq"],
  ["⊓", "\\sqcap"],
  ["⊔", "\\sqcup"],
  ["⊏", "\\sqsubset"],
  ["⊑", "\\sqsubseteq"],
  ["⊐", "\\sqsupset"],
  ["⊒", "\\sqsupseteq"],
  ["⋆", "\\star"],
  ["⊂", "\\subset"],
  ["⊆", "\\subseteq"],
  ["≻", "\\succ"],
  ["⪰", "\\succeq"],
  ["⊃", "\\supset"],
  ["⊇", "\\supseteq"],
  ["×", "\\X"],
  ["⊎", "\\uplus"],
  ["‖", "||"],
  ["≀", "\\wr"],
]);

const NUMBER_BASES = new Map([
  ["b", 2],
  ["o", 8],
  ["h", 16],
]);

export const getNumeralValue = (text: string) =>
  text.startsWith("\\")
    ? parseInt(text.slice(2), NUMBER_BASES.get(text[1].toLowerCase()))
    : Number(text);

const MODULE_HEADER = /-{4,} *MODULE/;

const CODE_TAB = 9;
const CODE_NEWLINE = 10;
const CODE_RETURN = 13;
const CODE_SPACE = 32;
const CODE_QUOTE = 34;
const CODE_OPEN_PAREN = 40;
const CODE_STAR = 42;
const CODE_DASH = 45;
const CODE_DOT = 46;
const CODE_LESS_THAN = 60;
const CODE_EQUALS = 61;
const CODE_BACKSLASH = 92;
const CODE_UNDERSCORE = 95;

const DIGIT = 1;
const LETTER = 2;
const UNDERSCORE = 4;
const BINARY_DIGIT = 8;
const OCTAL_DIGIT = 16;
const HEX_DIGIT = 32;
const IDENTIFIER = DIGIT | LETTER | UNDERSCORE;

const LOWERCASE = "abcdefghijklmnopqrstuvwxyz";

const CHARACTER_CLASSES = new Uint8Array(128);
new Map([
  ["0123456789", DIGIT | HEX_DIGIT],
  [LOWERCASE + LOWERCASE.toUpperCase(), LETTER],
  ["_", UNDERSCORE],
  ["01", BINARY_DIGIT],
  ["01234567", OCTAL_DIGIT],
  ["abcdefABCDEF", HEX_DIGIT],
]).forEach((characterClass, characters) => {
  for (const character of characters) {
    CHARACTER_CLASSES[character.charCodeAt(0)] |= characterClass;
  }
});

const isInClass = (code: number, characterClass: number) =>
  code < 128 && (CHARACTER_CLASSES[code] & characterClass) !== 0;

const skipClass = (source: string, index: number, characterClass: number) => {
  let end = index;
  while (isInClass(source.charCodeAt(end), characterClass)) end++;
  return end;
};

interface OperatorMatch {
  text: string;
  length: number;
}

const SYMBOL_OPERATORS_BY_START = new Map<number, string[]>();
SYMBOL_OPERATORS.forEach((symbol) => {
  const start = symbol.charCodeAt(0);
  const candidates = SYMBOL_OPERATORS_BY_START.get(start) ?? [];
  candidates.push(symbol);
  SYMBOL_OPERATORS_BY_START.set(start, candidates);
});

const matchSymbolOperator = (source: string, index: number) => {
  const candidates = SYMBOL_OPERATORS_BY_START.get(source.charCodeAt(index));
  if (candidates === undefined) return undefined;
  for (let position = 0; position < candidates.length; position++) {
    if (source.startsWith(candidates[position], index)) return candidates[position];
  }
  return undefined;
};

const matchUnicodeOperator = (source: string, index: number) => {
  if (source.charCodeAt(index) < 128) return undefined;
  const pair = source.slice(index, index + 2);
  if (UNICODE_OPERATORS.has(pair)) return pair;
  const single = source[index];
  return UNICODE_OPERATORS.has(single) ? single : undefined;
};

const matchOperator = (source: string, index: number): OperatorMatch | undefined => {
  const code = source.charCodeAt(index);
  if (code === CODE_BACKSLASH && isInClass(source.charCodeAt(index + 1), LETTER)) {
    const word = source.slice(index + 1, skipClass(source, index + 1, LETTER));
    let length = word.length;
    while (length > 0 && !BACKSLASH_OPERATORS.has(word.slice(0, length))) length--;
    const operator = BACKSLASH_OPERATORS.get(word.slice(0, length));
    return { text: operator ?? "\\", length: operator === undefined ? 1 : length + 1 };
  }
  const unicodeSymbol = matchUnicodeOperator(source, index);
  if (unicodeSymbol !== undefined) {
    return { text: UNICODE_OPERATORS.get(unicodeSymbol) ?? "", length: unicodeSymbol.length };
  }
  const symbol = matchSymbolOperator(source, index);
  if (symbol) return { text: SYMBOL_ALIASES.get(symbol) ?? symbol, length: symbol.length };
  return code === CODE_BACKSLASH ? { text: "\\", length: 1 } : undefined;
};

const UNICODE_NAMES = new Set(["ℕ", "ℤ", "ℝ"]);

export const skipWhile = (
  source: string,
  index: number,
  isMatch: (character: string) => boolean,
) => {
  let end = index;
  while (end < source.length && isMatch(source[end])) end++;
  return end;
};

const matchStep = (source: string, index: number, isTlapm: boolean) => {
  const isImplicit = source[index + 1] === "+" || source[index + 1] === "*";
  const levelEnd = isImplicit ? index + 2 : skipClass(source, index + 1, DIGIT);
  if (levelEnd === index + 1 || source[levelEnd] !== ">") return 0;
  const isNamed = !isImplicit || !isTlapm;
  const nameEnd = isNamed ? skipClass(source, levelEnd + 1, IDENTIFIER) : levelEnd + 1;
  const isDash =
    isNamed && nameEnd === levelEnd + 1 && (source[nameEnd] === "*" || source[nameEnd] === "-");
  return (
    skipWhile(source, isDash ? nameEnd + 1 : nameEnd, (character) => character === ".") - index
  );
};

export const readAtAsIdentifier = (token: Token): Token =>
  token.kind === "Operator" && token.text === "@" ? { ...token, kind: "Identifier" } : token;

const TAB_SIZE = 8;

const STRING_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", f: "\f" };

const getWidthAfter = (width: number, code: number) =>
  code === CODE_TAB ? width + TAB_SIZE - (width % TAB_SIZE) : width + 1;

const BASED_NUMBER_DIGITS = new Map([
  ["b", BINARY_DIGIT],
  ["o", OCTAL_DIGIT],
  ["h", HEX_DIGIT],
]);

// tlapm's lexer reads only \b, \o and \h, and SANY's their capitals too.
const matchBasedNumber = (source: string, index: number, isTlapm = false) => {
  if (source.charCodeAt(index) !== CODE_BACKSLASH) return 0;
  const base = source.charAt(index + 1);
  const digits = BASED_NUMBER_DIGITS.get(isTlapm ? base : base.toLowerCase());
  if (digits === undefined) return 0;
  const end = skipClass(source, index + 2, digits);
  return end === index + 2 ? 0 : end - index;
};

export const tokenize = (source: string, isTlapm = false): Token[] => {
  const headerMatch = MODULE_HEADER.exec(source);
  if (!headerMatch) {
    // SANY skips the text before a module header, so it fails at the end of the file.
    const end = getEndOfFile(source);
    const reason = "Expected a module header such as ---- MODULE Name ----";
    throw new TlaSyntaxError(`${reason} at line ${end.line}, column ${end.column}`, undefined, {
      reason,
      line: end.line,
      column: end.column,
      isEnd: true,
    });
  }
  const tokens: Token[] = [];
  const lineRest = /[^\n\r]*/y;
  const commentMark = /\(\*|\*\)|\n|\r(?!\n)/g;
  // Each name is one string object, so looking a name up in a scope compares pointers.
  const names = new Map<string, string>();
  const prefixLines = source.slice(0, headerMatch.index).split(/\r\n?|\n/);
  let index = headerMatch.index;
  let line = prefixLines.length;
  let lineStart = headerMatch.index - prefixLines[prefixLines.length - 1].length;
  let moduleDepth = 0;

  let scanLineStart = -1;
  let scanPosition = 0;
  let scanWidth = 0;
  let nextTab = -1;
  const getColumn = () => {
    if (scanLineStart !== lineStart) {
      scanLineStart = lineStart;
      scanPosition = lineStart;
      scanWidth = 0;
    }
    while (scanPosition < index) {
      if (nextTab < scanPosition) {
        const tab = source.indexOf("\t", scanPosition);
        nextTab = tab === -1 ? source.length : tab;
      }
      if (nextTab >= index) {
        scanWidth += index - scanPosition;
        scanPosition = index;
      } else {
        scanWidth = getWidthAfter(scanWidth + nextTab - scanPosition, CODE_TAB);
        scanPosition = nextTab + 1;
      }
    }
    return getWidthAfter(scanWidth, source.charCodeAt(index));
  };
  const pushToken = (kind: TokenKind, text: string, length: number, spelling?: string) => {
    const column = getColumn();
    tokens.push({
      kind,
      text,
      spelling,
      line,
      column,
      endColumn: column + length - 1,
    });
    index += length;
  };
  const advanceOver = (length: number) => {
    for (let offset = 0; offset < length; offset++) {
      const code = source.charCodeAt(index);
      if (
        code === CODE_NEWLINE ||
        (code === CODE_RETURN && source.charCodeAt(index + 1) !== CODE_NEWLINE)
      ) {
        line++;
        lineStart = index + 1;
      }
      index++;
    }
  };
  const createError = (message: string) =>
    new TlaSyntaxError(`${message} at line ${line}, column ${getColumn()}`, undefined, {
      reason: message,
      line,
      column: getColumn(),
      isEnd: index >= source.length,
    });

  while (index < source.length) {
    const code = source.charCodeAt(index);

    if (code === CODE_SPACE || code === CODE_TAB) {
      do index++;
      while (source.charCodeAt(index) === CODE_SPACE || source.charCodeAt(index) === CODE_TAB);
      continue;
    }
    if (code === CODE_NEWLINE || code === CODE_RETURN) {
      advanceOver(1);
      continue;
    }
    if (code === CODE_BACKSLASH && source.charCodeAt(index + 1) === CODE_STAR) {
      lineRest.lastIndex = index;
      lineRest.test(source);
      index = lineRest.lastIndex;
      continue;
    }
    if (code === CODE_OPEN_PAREN && source.charCodeAt(index + 1) === CODE_STAR) {
      let depth = 0;
      do {
        commentMark.lastIndex = index;
        const mark = commentMark.exec(source)?.[0];
        if (mark === undefined) {
          index = source.length;
          throw createError("Unterminated comment");
        }
        index = commentMark.lastIndex;
        if (mark === "(*") depth++;
        else if (mark === "*)") depth--;
        else {
          line++;
          lineStart = index;
        }
      } while (depth > 0);
      continue;
    }
    if (code === CODE_DASH && source.startsWith("----", index)) {
      const length = skipWhile(source, index, (next) => next === "-") - index;
      const keyword = skipWhile(source, index + length, (next) => next === " ");
      pushToken("Separator", "----", length);
      if (!source.startsWith("MODULE", keyword)) continue;
      // SANY and tlapm lex a module header through MODULE, so a name may follow it without a space.
      moduleDepth++;
      advanceOver(keyword - index);
      pushToken("Keyword", "MODULE", 6);
      continue;
    }
    if (code === CODE_EQUALS && source.startsWith("====", index)) {
      const length = skipWhile(source, index, (next) => next === "=") - index;
      pushToken("ModuleEnd", "====", length);
      moduleDepth--;
      if (moduleDepth <= 0) break;
      continue;
    }
    if (code === CODE_QUOTE) {
      const startLine = line;
      const column = getColumn();
      const characters: string[] = [];
      advanceOver(1);
      while (source.charCodeAt(index) !== CODE_QUOTE) {
        const next = source.charCodeAt(index);
        if (index >= source.length || next === CODE_NEWLINE || next === CODE_RETURN) {
          throw createError("Unterminated string");
        }
        if (next === CODE_BACKSLASH) {
          const escaped = source[index + 1];
          if (escaped === undefined || !'ntrf\\"'.includes(escaped)) {
            throw createError("Invalid escape in string");
          }
          characters.push(STRING_ESCAPES[escaped] ?? escaped);
          advanceOver(2);
          continue;
        }
        let end = index + 1;
        for (; end < source.length; end++) {
          const inner = source.charCodeAt(end);
          if (
            inner === CODE_QUOTE ||
            inner === CODE_BACKSLASH ||
            inner === CODE_NEWLINE ||
            inner === CODE_RETURN
          ) {
            break;
          }
        }
        characters.push(source.slice(index, end));
        index = end;
      }
      advanceOver(1);
      tokens.push({
        kind: "String",
        text: characters.join(""),
        line: startLine,
        column,
        endColumn: getColumn() - 1,
      });
      continue;
    }
    const basedLength = matchBasedNumber(source, index, isTlapm);
    if (basedLength > 0) {
      pushToken("Number", source.slice(index, index + basedLength), basedLength);
      continue;
    }
    if (isInClass(code, IDENTIFIER)) {
      const wordEnd = skipClass(source, index, IDENTIFIER);
      const word = source.slice(index, wordEnd);
      const digitsEnd = skipClass(source, index, DIGIT);
      if (digitsEnd === wordEnd) {
        const fractionEnd =
          source.charCodeAt(wordEnd) === CODE_DOT ? skipClass(source, wordEnd + 1, DIGIT) : wordEnd;
        const isDecimal = isTlapm && fractionEnd > wordEnd + 1;
        const number = isDecimal ? source.slice(index, fractionEnd) : word;
        pushToken(isDecimal ? "Decimal" : "Number", number, number.length);
        continue;
      }
      if (!/[A-Za-z]/.test(word)) {
        const part = code === CODE_UNDERSCORE ? "_" : source.slice(index, digitsEnd);
        pushToken(part === "_" ? "Operator" : "Number", part, part.length);
        continue;
      }
      if (word.startsWith("WF_") || word.startsWith("SF_")) {
        pushToken("Keyword", word.slice(0, 3), 3);
        continue;
      }
      const known = names.get(word);
      const name = known ?? word;
      if (known === undefined) names.set(word, word);
      pushToken(KEYWORDS.has(word) ? "Keyword" : "Identifier", name, word.length);
      continue;
    }
    const character = source[index];
    if (code >= 128 && UNICODE_NAMES.has(character)) {
      pushToken("Identifier", names.get(character) ?? character, 1);
      names.set(character, character);
      continue;
    }
    if (code === CODE_LESS_THAN) {
      const stepLength = matchStep(source, index, isTlapm);
      if (stepLength > 0) {
        pushToken("Step", source.slice(index, index + stepLength), stepLength);
        continue;
      }
    }
    const operator = matchOperator(source, index);
    if (operator) {
      const spelling = source.slice(index, index + operator.length);
      pushToken(
        "Operator",
        operator.text,
        operator.length,
        spelling === operator.text ? undefined : spelling,
      );
      continue;
    }
    throw createError(`Unexpected character ${JSON.stringify(character)}`);
  }

  const endColumn = getColumn();
  tokens.push({ kind: "End", text: "", line, column: endColumn, endColumn });
  return tokens;
};
