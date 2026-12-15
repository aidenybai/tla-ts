import { TlaSyntaxError } from "./errors";
import { getEndOfFile } from "./sany/lexer";
import { SANY_STANDARD_MODULES } from "./sany/modules";
import { STANDARD_TOKENS } from "./sany/standard-tokens";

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

const getBasedLiteral = (text: string) =>
  `0${text[1] === "h" || text[1] === "H" ? "x" : text[1]}${text.slice(2)}`;

export const getNumeralValue = (text: string) =>
  Number(text.startsWith("\\") ? getBasedLiteral(text) : text);

export const MODULE_HEADER = /-{4,} *MODULE/;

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
for (const [characters, characterClass] of new Map([
  ["0123456789", DIGIT | HEX_DIGIT],
  [LOWERCASE + LOWERCASE.toUpperCase(), LETTER],
  ["_", UNDERSCORE],
  ["01", BINARY_DIGIT],
  ["01234567", OCTAL_DIGIT],
  ["abcdefABCDEF", HEX_DIGIT],
])) {
  for (const character of characters) {
    CHARACTER_CLASSES[character.charCodeAt(0)] |= characterClass;
  }
}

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
for (const symbol of SYMBOL_OPERATORS) {
  const start = symbol.charCodeAt(0);
  const candidates = SYMBOL_OPERATORS_BY_START.get(start) ?? [];
  candidates.push(symbol);
  SYMBOL_OPERATORS_BY_START.set(start, candidates);
}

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
const matchBasedNumber = (source: string, index: number, isTlapm: boolean) => {
  if (source.charCodeAt(index) !== CODE_BACKSLASH) return 0;
  const base = source.charAt(index + 1);
  const digits = BASED_NUMBER_DIGITS.get(isTlapm ? base : base.toLowerCase());
  if (digits === undefined) return 0;
  const end = skipClass(source, index + 2, digits);
  return end === index + 2 ? 0 : end - index;
};

// V8 deoptimizes a call to a per-call closure on the next call, but not a call to a method.
class Lexer {
  readonly tokens: Token[] = [];
  readonly source: string;
  index: number;
  line: number;
  lineStart: number;
  scanLineStart = -1;
  scanPosition = 0;
  scanWidth = 0;
  nextTab = -1;

  constructor(source: string, index: number, line: number, lineStart: number) {
    this.source = source;
    this.index = index;
    this.line = line;
    this.lineStart = lineStart;
  }

  getColumn() {
    const source = this.source;
    const index = this.index;
    if (this.scanLineStart !== this.lineStart) {
      this.scanLineStart = this.lineStart;
      this.scanPosition = this.lineStart;
      this.scanWidth = 0;
    }
    while (this.scanPosition < index) {
      if (this.nextTab < this.scanPosition) {
        const tab = source.indexOf("\t", this.scanPosition);
        this.nextTab = tab === -1 ? source.length : tab;
      }
      if (this.nextTab >= index) {
        this.scanWidth += index - this.scanPosition;
        this.scanPosition = index;
      } else {
        this.scanWidth = getWidthAfter(this.scanWidth + this.nextTab - this.scanPosition, CODE_TAB);
        this.scanPosition = this.nextTab + 1;
      }
    }
    return getWidthAfter(this.scanWidth, index < source.length ? source.charCodeAt(index) : 0);
  }

  pushToken(kind: TokenKind, text: string, length: number, spelling?: string) {
    const column = this.getColumn();
    this.tokens.push({
      kind,
      text,
      spelling,
      line: this.line,
      column,
      endColumn: column + length - 1,
    });
    this.index += length;
  }

  advanceOver(length: number) {
    const source = this.source;
    for (let offset = 0; offset < length; offset++) {
      const code = source.charCodeAt(this.index);
      if (
        code === CODE_NEWLINE ||
        (code === CODE_RETURN && source.charCodeAt(this.index + 1) !== CODE_NEWLINE)
      ) {
        this.line++;
        this.lineStart = this.index + 1;
      }
      this.index++;
    }
  }

  createError(message: string) {
    return new TlaSyntaxError(
      `${message} at line ${this.line}, column ${this.getColumn()}`,
      undefined,
      {
        reason: message,
        line: this.line,
        column: this.getColumn(),
        isEnd: this.index >= this.source.length,
      },
    );
  }
}

export const scanTokens = (input: string, isTlapm: boolean): Token[] => {
  const headerMatch = MODULE_HEADER.exec(input);
  if (!headerMatch) {
    // SANY skips the text before a module header, so it fails at the end of the file.
    const end = getEndOfFile(input);
    const reason = "Expected a module header such as ---- MODULE Name ----";
    throw new TlaSyntaxError(`${reason} at line ${end.line}, column ${end.column}`, undefined, {
      reason,
      line: end.line,
      column: end.column,
      isEnd: true,
    });
  }
  const tab = isTlapm ? input.indexOf("\t", headerMatch.index) : -1;
  const source = tab === -1 ? input : input.slice(0, tab);
  const lineRest = /[^\n\r]*/y;
  const commentMark = /\(\*|\*\)|\n|\r(?!\n)/g;
  const names = new Map<string, string>();
  const prefixLines = source.slice(0, headerMatch.index).split(/\r\n?|\n/);
  const lexer = new Lexer(
    source,
    headerMatch.index,
    prefixLines.length,
    headerMatch.index - prefixLines[prefixLines.length - 1].length,
  );
  const tokens = lexer.tokens;
  let moduleDepth = 0;

  scan: while (lexer.index < source.length) {
    const index = lexer.index;
    const code = source.charCodeAt(index);

    if (code === CODE_SPACE || code === CODE_TAB) {
      let end = index + 1;
      while (source.charCodeAt(end) === CODE_SPACE || source.charCodeAt(end) === CODE_TAB) end++;
      lexer.index = end;
      continue;
    }
    if (code === CODE_NEWLINE || code === CODE_RETURN) {
      lexer.advanceOver(1);
      continue;
    }
    if (code === CODE_BACKSLASH && source.charCodeAt(index + 1) === CODE_STAR) {
      lineRest.lastIndex = index;
      lineRest.test(source);
      lexer.index = lineRest.lastIndex;
      continue;
    }
    if (code === CODE_OPEN_PAREN && source.charCodeAt(index + 1) === CODE_STAR) {
      let depth = 0;
      do {
        commentMark.lastIndex = lexer.index;
        const mark = commentMark.exec(source)?.[0];
        if (mark === undefined) {
          lexer.index = source.length;
          if (lexer.index === tab) break scan;
          throw lexer.createError("Unterminated comment");
        }
        lexer.index = commentMark.lastIndex;
        if (mark === "(*") depth++;
        else if (mark === "*)") depth--;
        else {
          lexer.line++;
          lexer.lineStart = lexer.index;
        }
      } while (depth > 0);
      continue;
    }
    if (code === CODE_DASH && source.startsWith("----", index)) {
      const length = skipWhile(source, index, (next) => next === "-") - index;
      const keyword = skipWhile(source, index + length, (next) => next === " ");
      const isHeader = source.startsWith("MODULE", keyword);
      const image = source.slice(index, isHeader ? keyword + 6 : index + length);
      lexer.pushToken("Separator", "----", length, image === "----" ? undefined : image);
      if (!isHeader) continue;
      // SANY and tlapm lex a module header through MODULE, so a name may follow it without a space.
      moduleDepth++;
      lexer.advanceOver(keyword - lexer.index);
      lexer.pushToken("Keyword", "MODULE", 6);
      continue;
    }
    if (code === CODE_EQUALS && source.startsWith("====", index)) {
      const length = skipWhile(source, index, (next) => next === "=") - index;
      lexer.pushToken(
        "ModuleEnd",
        "====",
        length,
        length === 4 ? undefined : source.slice(index, index + length),
      );
      moduleDepth--;
      if (moduleDepth <= 0) break;
      continue;
    }
    if (code === CODE_QUOTE) {
      const startLine = lexer.line;
      const column = lexer.getColumn();
      const characters: string[] | undefined = isTlapm ? undefined : [];
      lexer.advanceOver(1);
      while (source.charCodeAt(lexer.index) !== CODE_QUOTE) {
        const next = source.charCodeAt(lexer.index);
        if (lexer.index >= source.length || next === CODE_NEWLINE || next === CODE_RETURN) {
          if (lexer.index === tab) break scan;
          throw lexer.createError("Unterminated string");
        }
        if (next === CODE_BACKSLASH) {
          const escaped = source[lexer.index + 1];
          if (!characters) {
            lexer.index += escaped === '"' || escaped === "\\" ? 2 : 1;
            continue;
          }
          if (escaped === undefined || !'ntrf\\"'.includes(escaped)) {
            throw lexer.createError("Invalid escape in string");
          }
          characters.push(STRING_ESCAPES[escaped] ?? escaped);
          lexer.advanceOver(2);
          continue;
        }
        let end = lexer.index + 1;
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
        characters?.push(source.slice(lexer.index, end));
        lexer.index = end;
      }
      lexer.advanceOver(1);
      tokens.push({
        kind: "String",
        text: characters?.join("") ?? source.slice(index + 1, lexer.index - 1),
        spelling: undefined,
        line: startLine,
        column,
        endColumn: lexer.getColumn() - 1,
      });
      continue;
    }
    const basedLength = matchBasedNumber(source, index, isTlapm);
    if (basedLength > 0) {
      const numeral = source.slice(index, index + basedLength);
      // Deviation from tlapm: int_of_string wraps based integers above 2^62 − 1 or fails.
      lexer.pushToken(
        "Number",
        isTlapm ? BigInt(getBasedLiteral(numeral)).toString() : numeral,
        basedLength,
      );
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
        lexer.pushToken(isDecimal ? "Decimal" : "Number", number, number.length);
        continue;
      }
      if (!/[A-Za-z]/.test(word)) {
        const part = code === CODE_UNDERSCORE ? "_" : source.slice(index, digitsEnd);
        lexer.pushToken(part === "_" ? "Operator" : "Number", part, part.length);
        continue;
      }
      if (word.startsWith("WF_") || word.startsWith("SF_")) {
        lexer.pushToken("Keyword", word.slice(0, 3), 3);
        continue;
      }
      const known = names.get(word);
      const name = known ?? word;
      if (known === undefined) names.set(word, word);
      lexer.pushToken(KEYWORDS.has(word) ? "Keyword" : "Identifier", name, word.length);
      continue;
    }
    const character = source[index];
    if (code >= 128 && UNICODE_NAMES.has(character)) {
      lexer.pushToken("Identifier", names.get(character) ?? character, 1);
      names.set(character, character);
      continue;
    }
    if (code === CODE_LESS_THAN) {
      const stepLength = matchStep(source, index, isTlapm);
      if (stepLength > 0) {
        lexer.pushToken("Step", source.slice(index, index + stepLength), stepLength);
        continue;
      }
    }
    const operator = matchOperator(source, index);
    if (operator) {
      const spelling = source.slice(index, index + operator.length);
      lexer.pushToken(
        "Operator",
        operator.text,
        operator.length,
        spelling === operator.text ? undefined : spelling,
      );
      continue;
    }
    throw lexer.createError(`Unexpected character ${JSON.stringify(character)}`);
  }

  const endColumn = lexer.getColumn();
  tokens.push({
    kind: "End",
    text: "",
    spelling: lexer.index === tab ? "\t" : undefined,
    line: lexer.line,
    column: endColumn,
    endColumn,
  });
  return tokens;
};

const STORED_TOKENS = new Map(
  [...SANY_STANDARD_MODULES].map((entry) => [entry[1], STANDARD_TOKENS[entry[0]]]),
);

const readStoredTokens = (stored: string): Token[] => {
  const data: [[TokenKind, string, string?][], number[]] = JSON.parse(stored);
  const entries = data[0];
  const numbers = data[1];
  const tokens: Token[] = [];
  let line = 0;
  for (let index = 0; index < numbers.length; index += 4) {
    const entry = entries[numbers[index]];
    const column = numbers[index + 2];
    line += numbers[index + 1];
    tokens.push({
      kind: entry[0],
      text: entry[1],
      spelling: entry[2],
      line,
      column,
      endColumn: column + numbers[index + 3],
    });
  }
  return tokens;
};

export const tokenize = (source: string, isTlapm = false): Token[] => {
  const stored = isTlapm ? undefined : STORED_TOKENS.get(source);
  return stored === undefined ? scanTokens(source, isTlapm) : readStoredTokens(stored);
};
