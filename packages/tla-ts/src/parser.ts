import type {
  AssumeProve,
  Assumption,
  BoundPattern,
  CaseArm,
  Declaration,
  DefineStep,
  Definition,
  ExceptPathStep,
  Expression,
  Fact,
  Module,
  Instance,
  NewSymbol,
  OperatorParam,
  Proof,
  ProofStep,
  Selector,
  SourceLocation,
  SourceRange,
  StepBody,
  UseOrHide,
} from "./ast";
import { getArgumentName } from "./ast";
import { TlaError, TlaSyntaxError } from "./errors";
import { getNumeralValue, readAtAsIdentifier, tokenize, type Token } from "./lexer";
import { getDefEntryErrors, type DefEntryError } from "./sany/generator-def-entries";
import { getSanyParseError } from "./sany/parse-error";
import { TokenLocation, TokenRange, withRangeEnd } from "./source-location";
import { createSourceFile } from "./sany/source";

interface Precedence {
  low: number;
  high: number;
}

interface InfixOperator extends Precedence {
  isAssociative: boolean;
}

interface TlapmOperand {
  start: number;
  end: number;
  expression: Expression;
  joinedBy?: string;
}

interface TlapmOperator extends Precedence {
  start: number;
  end: number;
  fixity: "Prefix" | "Infix" | "Postfix";
  isLeft: boolean;
  joins?: string;
  apply: (operands: TlapmOperand[]) => Expression;
}

type TlapmItem = TlapmOperand | TlapmOperator;

const POSTFIX_PRECEDENCE = { low: 15, high: 15 };
const FUNCTION_PRECEDENCE = { low: 16, high: 16 };

const createInfix = (low: number, high: number, isAssociative: boolean) => ({
  low,
  high,
  isAssociative,
});

const RELATIONS = [
  "=",
  "#",
  "<",
  ">",
  "<=",
  ">=",
  "\\in",
  "\\notin",
  "\\subseteq",
  "\\subset",
  "\\supseteq",
  "\\supset",
  "\\sqsubseteq",
  "\\sqsupseteq",
  "\\sqsubset",
  "\\sqsupset",
  "\\prec",
  "\\preceq",
  "\\succ",
  "\\succeq",
  "\\sim",
  "\\simeq",
  "\\approx",
  "\\cong",
  "\\asymp",
  "\\doteq",
  "\\propto",
  "\\ll",
  "\\gg",
  "|-",
  "-|",
  "|=",
  "=|",
  ":=",
  "::=",
];

export const INFIX_OPERATORS = new Map<string, InfixOperator>([
  ["=>", createInfix(1, 1, false)],
  ["<=>", createInfix(2, 2, false)],
  ["~>", createInfix(2, 2, false)],
  ["-+->", createInfix(2, 2, false)],
  ["/\\", createInfix(3, 3, true)],
  ["\\/", createInfix(3, 3, true)],
  ...RELATIONS.map((relation): [string, InfixOperator] => [relation, createInfix(5, 5, false)]),
  ["\\cdot", createInfix(5, 14, true)],
  ["@@", createInfix(6, 6, true)],
  [":>", createInfix(7, 7, false)],
  ["<:", createInfix(7, 7, false)],
  ["\\cup", createInfix(8, 8, true)],
  ["\\cap", createInfix(8, 8, true)],
  ["\\", createInfix(8, 8, false)],
  ["..", createInfix(9, 9, false)],
  ["...", createInfix(9, 9, false)],
  ["##", createInfix(9, 13, true)],
  ["$", createInfix(9, 13, true)],
  ["$$", createInfix(9, 13, true)],
  ["??", createInfix(9, 13, true)],
  ["!!", createInfix(9, 13, false)],
  ["\\sqcap", createInfix(9, 13, true)],
  ["\\sqcup", createInfix(9, 13, true)],
  ["\\uplus", createInfix(9, 13, true)],
  ["\\wr", createInfix(9, 14, false)],
  ["+", createInfix(10, 10, true)],
  ["++", createInfix(10, 10, true)],
  ["(+)", createInfix(10, 10, true)],
  ["\\oplus", createInfix(10, 10, true)],
  ["%", createInfix(10, 11, false)],
  ["%%", createInfix(10, 11, true)],
  ["|", createInfix(10, 11, true)],
  ["||", createInfix(10, 11, true)],
  ["\\X", createInfix(10, 13, false)],
  ["-", createInfix(11, 11, true)],
  ["--", createInfix(11, 11, true)],
  ["(-)", createInfix(11, 11, true)],
  ["\\ominus", createInfix(11, 11, true)],
  ["*", createInfix(13, 13, true)],
  ["**", createInfix(13, 13, true)],
  ["/", createInfix(13, 13, false)],
  ["//", createInfix(13, 13, false)],
  ["\\div", createInfix(13, 13, false)],
  ["\\o", createInfix(13, 13, true)],
  ["(.)", createInfix(13, 13, true)],
  ["\\odot", createInfix(13, 13, true)],
  ["(/)", createInfix(13, 13, false)],
  ["\\oslash", createInfix(13, 13, false)],
  ["(\\X)", createInfix(13, 13, true)],
  ["\\otimes", createInfix(13, 13, true)],
  ["&", createInfix(13, 13, true)],
  ["&&", createInfix(13, 13, true)],
  ["\\star", createInfix(13, 13, true)],
  ["\\bullet", createInfix(13, 13, true)],
  ["\\bigcirc", createInfix(13, 13, true)],
  ["^", createInfix(14, 14, false)],
  ["^^", createInfix(14, 14, false)],
]);

const NEGATION_PRECEDENCE = 12;

const isTlapmLeft = (text: string, infix: InfixOperator) =>
  infix.isAssociative || text === "%" || text === "\\X";

const TLAPM_PREFIX_OPERATORS = new Map<string, Precedence>([
  ["~", { low: 4, high: 4 }],
  ["[]", { low: 4, high: 15 }],
  ["<>", { low: 4, high: 15 }],
  ["ENABLED", { low: 4, high: 15 }],
  ["UNCHANGED", { low: 4, high: 15 }],
  ["SUBSET", { low: 8, high: 8 }],
  ["UNION", { low: 8, high: 8 }],
  ["DOMAIN", { low: 9, high: 9 }],
  ["-", { low: 12, high: 12 }],
  ["-.", { low: 12, high: 12 }],
]);

const TLAPM_SELECTION_PRECEDENCE = { low: 17, high: 17 };

const TLAPM_ATOM_STARTS = new Set([
  "(",
  "[",
  "{",
  "<<",
  "@",
  "\\A",
  "\\E",
  "\\AA",
  "\\EE",
  "IF",
  "CASE",
  "LET",
  "CHOOSE",
  "LAMBDA",
  "WF_",
  "SF_",
]);

// The brackets whose contents tlapm reads without committing, so a failure in them backtracks.
const TLAPM_OPEN_BRACKETS = new Set(["(", "{", "<<"]);

const POSTFIX_OPERATORS = new Set(["^+", "^*", "^#"]);

const DEFINABLE_POSTFIX_OPERATORS = new Set([...POSTFIX_OPERATORS, "'"]);

const PREFIX_OPERATOR_REFERENCES = new Set(["-", "~", "-."]);

const DEFINABLE_PREFIX_OPERATORS = new Set([
  "-.",
  "~",
  "[]",
  "<>",
  "ENABLED",
  "UNCHANGED",
  "SUBSET",
  "UNION",
  "DOMAIN",
]);

const EXPRESSION_PREFIXES = new Set([
  "-",
  "~",
  "/\\",
  "\\/",
  "SUBSET",
  "UNION",
  "DOMAIN",
  "ENABLED",
  "UNCHANGED",
  "[]",
  "<>",
]);

const CIRCLED_OPERATORS = new Set(["+", "-", "/", "\\X"]);

const OPERATOR_ARGUMENTS = new Set([
  "SUBSET",
  "UNION",
  "DOMAIN",
  "ENABLED",
  "UNCHANGED",
  "[]",
  "<>",
  ...DEFINABLE_POSTFIX_OPERATORS,
]);

const SELECTOR_SYMBOLS = new Set(["<<", ">>", ":", "@", "("]);

// Deviation from SANY: TLAplusParser#OpOrExpr's lookahead omits PROPOSITION, LEMMA and COROLLARY, so SANY parses an operator argument before them as an expression.
const UNIT_KEYWORDS = new Set([
  "ASSUME",
  "ASSUMPTION",
  "AXIOM",
  "CONSTANT",
  "CONSTANTS",
  "COROLLARY",
  "INSTANCE",
  "LEMMA",
  "LOCAL",
  "PROPOSITION",
  "RECURSIVE",
  "THEOREM",
  "VARIABLE",
  "VARIABLES",
]);

const THEOREM_KEYWORDS = new Set(["THEOREM", "LEMMA", "COROLLARY", "PROPOSITION"]);

const PROOF_STARTS = new Set(["BY", "PROOF", "OBVIOUS", "OMITTED"]);

const PROVABLE_STEPS = new Set(["Qed", "Pick", "Case", "Assert"]);

const TLAPM_PUNCTUATION = new Set([
  ",",
  ".",
  "_",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  "<<",
  ">>",
  "]_",
  ">>_",
  "==",
  "!",
  "@",
  ":",
  "::",
  ";",
  "->",
  "<-",
  "|->",
  "\\A",
  "\\AA",
  "\\E",
  "\\EE",
  "\\forall",
  "\\exists",
  "WF_",
  "SF_",
  "(*{",
  "}*)",
]);

const UNNAMED_STEP_LABELS = new Set(["", "*", "-"]);

interface Point {
  line: number;
  column: number;
}

interface Span {
  start: Point;
  stop: Point;
}

interface RangedName {
  name: string;
  range: SourceRange;
}

type Preproof =
  | { kind: "Leaf"; proof: Proof; span: Span; first: number; end: number }
  | {
      kind: "Step";
      token: Token;
      isProof: boolean;
      body: StepBody;
      head: SourceRange;
      statement: SourceRange;
      span: Span;
      first: number;
      start: number;
      end: number;
    };

interface NestedProof {
  proof: Proof | undefined;
  span: Span;
  next: number;
  end: number | undefined;
}

interface NestedSteps {
  level: number;
  steps: ProofStep[];
  span: Span;
  next: number;
  end: number;
}

const LEAF_NAMES: Record<string, string> = {
  Obvious: "n OBVIOUS",
  Omitted: "n OMITTED",
  By: " BY",
};

const comparePoints = (left: Point, right: Point) =>
  left.line - right.line || left.column - right.column;

const mergeSpans = (left: Span, right: Span): Span => ({
  start: comparePoints(left.start, right.start) <= 0 ? left.start : right.start,
  stop: comparePoints(left.stop, right.stop) >= 0 ? left.stop : right.stop,
});

const getSpan = (range: SourceRange): Span => ({
  start: { line: range.start.line, column: range.start.column },
  stop: { line: range.end.line, column: range.end.column + 1 },
});

interface ProofErrorEnds {
  printed: string;
  set: string;
}

const NO_NEWLINES: ProofErrorEnds = { printed: "", set: "" };

const PRINTED_NEWLINE: ProofErrorEnds = { printed: "\n", set: "" };

const NEWLINES: ProofErrorEnds = { printed: "\n", set: "\n" };

const createProofError = (
  next: Token,
  message: string,
  span: Span,
  ends: ProofErrorEnds,
  exception = "Proof.Parser",
) =>
  new TlaSyntaxError(message, undefined, {
    reason: `${message}${ends.set}`,
    line: span.start.line,
    column: span.start.column,
    isEnd: next.kind === "End",
    proof: { stop: span.stop, exception, printed: `${message}${ends.printed}` },
  });

const FACT_KEYWORDS = new Set([
  "CASE",
  "CHOOSE",
  "DOMAIN",
  "ENABLED",
  "IF",
  "LAMBDA",
  "LET",
  "MODULE",
  "SF_",
  "SUBSET",
  "UNCHANGED",
  "UNION",
  "WF_",
]);

const NEW_SYMBOL_LEVELS = new Map<string, NewSymbol["level"]>([
  ["CONSTANT", "Constant"],
  ["CONSTANTS", "Constant"],
  ["VARIABLE", "Variable"],
  ["VARIABLES", "Variable"],
  ["STATE", "State"],
  ["ACTION", "Action"],
  ["ACTIONS", "Action"],
  ["TEMPORAL", "Temporal"],
  ["TEMPORALS", "Temporal"],
]);

const NEW_SYMBOL_STARTS = new Set(["NEW", ...NEW_SYMBOL_LEVELS.keys()]);

const OPENING_BRACKETS = new Set(["(", "[", "{", "<<"]);

const CLOSING_BRACKETS = new Set([")", "]", "}", ">>", "]_", ">>_"]);

const BUILTIN_CONSTANTS = new Set(["TRUE", "FALSE", "BOOLEAN", "STRING"]);

const NO_OFFSIDE = -1;

const isOperatorExpression = (expression: Expression) =>
  expression.kind === "Prime" ||
  expression.kind === "Product" ||
  ((expression.kind === "And" || expression.kind === "Or") && !expression.isBulleted) ||
  (expression.kind === "Apply" &&
    (expression.args.length === 2
      ? INFIX_OPERATORS.has(expression.operator)
      : POSTFIX_OPERATORS.has(expression.operator)));

const isBullet = (token: Token) =>
  token.kind === "Operator" &&
  (token.text === "/\\" || token.text === "\\/") &&
  token.spelling !== "\\land" &&
  token.spelling !== "\\lor";

const isOperatorName = (text: string) =>
  INFIX_OPERATORS.has(text) || POSTFIX_OPERATORS.has(text) || text === "-.";

const getOperatorApplication = (
  operator: string,
  argument: Expression,
  location: SourceLocation,
): Expression => {
  switch (operator) {
    case "ENABLED":
      return { kind: "Enabled", expression: argument, location };
    case "UNCHANGED":
      return { kind: "Unchanged", expression: argument, location };
    case "[]":
      return { kind: "Always", expression: argument, location };
    case "<>":
      return { kind: "Eventually", expression: argument, location };
    case "'":
      return { kind: "Prime", expression: argument, location };
    default:
      return { kind: "Apply", operator, args: [argument], location };
  }
};

export const parenthesizedRanges = new WeakMap<Expression, SourceRange>();

export const getDefEntryBinder = (expression: Expression): Expression | undefined => {
  if (parenthesizedRanges.has(expression)) return undefined;
  const binder =
    expression.kind === "UnboundedQuantifier"
      ? { name: expression.names[0], range: expression.nameRanges?.[0] }
      : expression.kind === "Choose" && expression.pattern.kind === "Name"
        ? { name: expression.pattern.name, range: expression.pattern.ranges?.[0] }
        : expression.kind === "SetFilter" && expression.bound.pattern.kind === "Name"
          ? { name: expression.bound.pattern.name, range: expression.bound.pattern.ranges?.[0] }
          : undefined;
  const range = binder?.range;
  return binder && range
    ? { kind: "Identifier", name: binder.name, location: { ...range.start, range } }
    : undefined;
};

interface AtStep {
  operator: string;
  at: Expression;
  right: Expression;
}

export const getAtSteps = (steps: ProofStep[]) => {
  const atSteps = new Map<ProofStep, AtStep>();
  steps.reduce((isPreviousInfix, step) => {
    const body = step.body;
    if (body.kind !== "Assert" || body.statement.kind === "AssumeProve") return false;
    // SANY keeps the right side of the step before a SUFFICES step for an @ after it.
    if (body.isSuffices) return isPreviousInfix;
    const statement = body.statement;
    const infix = parenthesizedRanges.has(statement)
      ? undefined
      : statement.kind === "Apply" && statement.args.length === 2 && !statement.argumentsRange
        ? { operator: statement.operator, operands: statement.args }
        : (statement.kind === "And" || statement.kind === "Or") && !statement.isBulleted
          ? {
              operator: statement.kind === "And" ? "\\land" : "\\lor",
              operands: statement.operands,
            }
          : undefined;
    const leftOperand = infix?.operands.length === 2 ? infix.operands[0] : undefined;
    if (
      isPreviousInfix &&
      infix &&
      leftOperand?.kind === "ExceptAt" &&
      !parenthesizedRanges.has(leftOperand)
    ) {
      atSteps.set(step, { operator: infix.operator, at: leftOperand, right: infix.operands[1] });
    }
    return infix !== undefined;
  }, false);
  return atSteps;
};

// TLC's markers use Java's `.`, which excludes \u0085, \u2028 and \u2029, and Java's \s, which matches only ASCII whitespace.
export const getMonolithSection = (source: string, isStart: (line: string) => boolean) => {
  const lines = source.replace(/(?:\r\n|\r|\n)$/, "").split(/\r\n|\r|\n/);
  const start = lines.findIndex(isStart);
  if (start === -1) return undefined;
  const end = lines.findIndex(
    (line, index) => index > start && /^====[^\u0085\u2028\u2029]*$/.test(line),
  );
  return { lines: lines.slice(start, end === -1 ? undefined : end + 1), isEnded: end !== -1 };
};

export const extractModule = (source: string, name: string) => {
  const section = getMonolithSection(
    source,
    (line) => /^-{4,}[ \t\v\f]*MODULE[ \t\v\f]+(\w+)[ \t\v\f]*-{3,}$/.exec(line)?.[1] === name,
  );
  return section && `${section.lines.join("\n")}\n`;
};

type ParseMode = "tlc" | "tlapm" | "sany";

export const parse = (
  source: string,
  mode: ParseMode,
  sourceTokens = tokenize(source, mode === "tlapm"),
): Module => {
  const isTlapm = mode === "tlapm";
  const tokens = isTlapm ? sourceTokens : sourceTokens.map(readAtAsIdentifier);
  let cursor = 0;
  const offsideColumns: number[] = [];
  let lastOperator: Precedence | undefined;
  let precedingOperator: Precedence | undefined;
  const recursiveScopes: Set<string>[] = [];
  const openModules: Module[] = [];
  let attemptFrame: number | undefined;
  let attemptCount = 0;
  const restorePoints: number[] = [];
  const backtracks = new WeakMap<TlaSyntaxError, number>();

  const isRecursiveName = (name: string) => recursiveScopes[recursiveScopes.length - 1].has(name);

  const table = {
    module: "",
    lines: new Int32Array(tokens.length),
    columns: new Int32Array(tokens.length),
    endColumns: new Int32Array(tokens.length),
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    table.lines[index] = token.line;
    table.columns[index] = isTlapm && token.kind === "String" ? token.endColumn : token.column;
    table.endColumns[index] = token.endColumn;
  }

  const getLocation = (token: Token) =>
    new TokenLocation(
      token.line,
      isTlapm && token.kind === "String" ? token.endColumn : token.column,
      table,
    );

  const tokenRanges = Array.from<TokenRange | undefined>({ length: tokens.length });

  const getRange = (startIndex: number, endIndex = cursor - 1) => {
    const cached = startIndex === endIndex ? tokenRanges[startIndex] : undefined;
    if (cached) return cached;
    const range = new TokenRange(table.module, table, startIndex, endIndex);
    if (startIndex === endIndex) tokenRanges[startIndex] = range;
    return range;
  };

  const setRange = (location: SourceLocation, startIndex: number, endIndex = cursor - 1) => {
    if (!(location instanceof TokenLocation)) {
      throw new TlaError("The parser gives a range only to a location that it made");
    }
    location.setRange(startIndex, endIndex);
  };

  const withRange = <Node extends { location: SourceLocation }>(node: Node, startIndex: number) => {
    setRange(node.location, startIndex);
    return node;
  };

  const peekRaw = (offset = 0) => tokens[Math.min(cursor + offset, tokens.length - 1)];

  const peek = (offset = 0) => {
    const token = peekRaw(offset);
    const offsideColumn =
      offsideColumns.length === 0 ? undefined : offsideColumns[offsideColumns.length - 1];
    if (offsideColumn === undefined || offsideColumn === NO_OFFSIDE || token.kind === "End") {
      return token;
    }
    return token.column <= offsideColumn ? { ...token, kind: "End" as const, text: "" } : token;
  };

  const describeToken = (token: Token) =>
    token.kind === "End" ? "end of input" : JSON.stringify(token.text);

  const isTlapmKeyword = (token: Token) =>
    isTlapm && (token.kind === "Keyword" || BUILTIN_CONSTANTS.has(token.text));

  const getPreviousEnd = (position: Point) => {
    const previous = tokens.findLast(
      (token) =>
        token.kind !== "End" &&
        (token.line < position.line ||
          (token.line === position.line && token.column < position.column)),
    );
    return previous ? { line: previous.line, column: previous.endColumn + 1 } : position;
  };

  const getTlapmName = (token: Token) => {
    if (token.kind === "End") return "EOF";
    if (token.kind === "String") return `"${token.text}"`;
    if (/^-{4,}$/.test(token.text)) return "----";
    if (/^={4,}$/.test(token.text)) return "====";
    if (TLAPM_PUNCTUATION.has(token.text) || token.kind === "Number" || token.kind === "Decimal")
      return token.text;
    if (token.kind === "Step") return token.text;
    if (isTlapmKeyword(token)) return `keyword ${token.text}`;
    return token.kind === "Identifier" ? `identifier ${token.text}` : `operator ${token.text}`;
  };

  const createError = (message: string, token: Point = peekRaw(), unexpected?: Token) => {
    const end = tokens[tokens.length - 1];
    const isEnd = token.line === end.line && token.column === end.column;
    const error = new TlaSyntaxError(
      `${message} at line ${token.line}, column ${token.column}`,
      undefined,
      getFailure(message, token, isEnd, unexpected),
    );
    if (attemptFrame !== undefined) backtracks.set(error, attemptFrame);
    return error;
  };

  // tlapm reports a failure after the last token it read before the outermost attempt around it.
  const getFailure = (
    message: string,
    token: Point,
    isEnd: boolean,
    unexpected: Token | undefined,
  ) => {
    if (!isTlapm) return { reason: message, line: token.line, column: token.column, isEnd };
    const restored = tokens[restorePoints[0] - 1];
    const reason = unexpected ? `Unexpected ${getTlapmName(unexpected)}` : message;
    if (restored) return { reason, line: restored.line, column: restored.endColumn + 1, isEnd };
    const position = unexpected ? getPreviousEnd(unexpected) : token;
    return { reason, line: position.line, column: position.column, isEnd };
  };

  const createUnexpected = (message: string, token: Token = peekRaw()) =>
    createError(message, token, token);

  const attempt = <Result>(innerParse: () => Result): Result | undefined => {
    const saved = {
      cursor,
      frame: attemptFrame,
      restorePoints: restorePoints.length,
      offsideColumns: offsideColumns.length,
      recursiveScopes: recursiveScopes.length,
    };
    const frame = ++attemptCount;
    attemptFrame = frame;
    try {
      const result = innerParse();
      attemptFrame = saved.frame;
      return result;
    } catch (error) {
      if (!(error instanceof TlaSyntaxError) || backtracks.get(error) !== frame) throw error;
      cursor = saved.cursor;
      attemptFrame = saved.frame;
      restorePoints.length = saved.restorePoints;
      offsideColumns.length = saved.offsideColumns;
      recursiveScopes.length = saved.recursiveScopes;
      return undefined;
    }
  };

  const commit = <Result>(innerParse: () => Result) => {
    const frame = attemptFrame;
    attemptFrame = undefined;
    const result = innerParse();
    attemptFrame = frame;
    return result;
  };

  const withRestorePoint = <Result>(innerParse: () => Result) => {
    restorePoints.push(cursor);
    const result = innerParse();
    restorePoints.pop();
    return result;
  };

  // Deviation from SANY: TLAplusParser#belchDEF reads a field named THEOREM, AXIOM, DOMAIN or a like keyword as that keyword, so SANY rejects the definition after it.
  const isFieldName = (token: Token) =>
    (token.kind === "Identifier" ||
      token.kind === "Keyword" ||
      (token.kind === "Operator" && token.text === "_")) &&
    !isTlapmKeyword(token);

  const isAt = (text: string, offset = 0) => {
    const token = peek(offset);
    return token.text === text && token.kind !== "String" && token.kind !== "End";
  };

  // SANY's lexer reads a [] right before ASSUME or PROVE as one token, []ASSUME or []PROVE; tlapm has neither.
  const isBoxAt = (keyword: "ASSUME" | "PROVE", offset = 0) => {
    const box = peek(offset);
    const next = peek(offset + 1);
    return (
      !isTlapm &&
      box.kind === "Operator" &&
      box.text === "[]" &&
      next.kind === "Keyword" &&
      next.text === keyword &&
      next.line === box.line &&
      next.column === box.endColumn + 1
    );
  };

  const isAssumeAt = (offset = 0) => isAt("ASSUME", offset) || isBoxAt("ASSUME", offset);

  const advance = () => {
    const token = peek();
    if (token.kind === "End") throw createUnexpected("Unexpected end of expression");
    cursor++;
    return token;
  };

  const accept = (text: string) => {
    if (!isAt(text)) return false;
    cursor++;
    return true;
  };

  const expect = (text: string) => {
    if (!isAt(text))
      throw createUnexpected(`Expected ${JSON.stringify(text)} but found ${describeToken(peek())}`);
    return advance();
  };

  const expectExpressionIdentifier = () => {
    const token = peek();
    if (token.kind !== "Identifier") {
      throw createUnexpected(`Expected an identifier but found ${describeToken(token)}`);
    }
    if (isTlapmKeyword(token)) throw createUnexpected(`Unexpected keyword ${token.text}`);
    cursor++;
    return token.text;
  };

  const rejectAt = (use: string, token = peek()) => {
    if (token.kind === "Identifier" && token.text === "@") {
      throw createUnexpected(
        `The @ symbol has special syntactic meaning and cannot be used as ${use}`,
        token,
      );
    }
  };

  const expectIdentifier = () => {
    rejectAt("an ordinary declared identifier");
    return expectExpressionIdentifier();
  };

  const expectName = () => {
    const start = cursor;
    return { name: expectIdentifier(), range: getRange(start) };
  };

  const getNames = (names: RangedName[]) => ({
    names: names.map((named) => named.name),
    ranges: names.map((named) => named.range),
  });

  const expectSubstitutionTarget = () => {
    const token = peek();
    const isOperator =
      token.kind !== "String" &&
      (DEFINABLE_PREFIX_OPERATORS.has(token.text) ||
        INFIX_OPERATORS.has(token.text) ||
        DEFINABLE_POSTFIX_OPERATORS.has(token.text));
    if (!isOperator) return expectIdentifier();
    cursor++;
    return token.text;
  };

  let isKeywordModuleName = false;
  const expectModuleName = () => {
    if (peek().kind === "Identifier" || !isFieldName(peek())) return expectIdentifier();
    isKeywordModuleName = true;
    return advance().text;
  };

  const withBracketLayout = <Result>(innerParse: () => Result) => {
    if (!isTlapm) return innerParse();
    offsideColumns.push(NO_OFFSIDE);
    const result = innerParse();
    offsideColumns.pop();
    return result;
  };

  const parseSeparated = <Item>(parseItem: () => Item, separator = ",") => {
    const items = [parseItem()];
    while (accept(separator)) items.push(parseItem());
    return items;
  };

  const parseTlapmList = <Item>(first: Item, parseItem: () => Item) => {
    const items = [first];
    if (!isAt(",")) return items;
    const parseNext = () => {
      advance();
      return parseItem();
    };
    withRestorePoint(() => {
      do {
        const item = attempt(parseNext);
        if (item === undefined) break;
        items.push(item);
      } while (isAt(","));
    });
    return items;
  };

  const isBindableAt = (offset: number) => peek(offset).kind === "Identifier" && !isAt("@", offset);

  const isBoundAhead = (start = 0) => {
    if (isAt("<<", start)) {
      let offset = start + 1;
      while (isBindableAt(offset) || isAt(",", offset)) offset++;
      return isAt(">>", offset) && isAt("\\in", offset + 1);
    }
    let offset = start;
    while (isBindableAt(offset)) {
      if (isAt("\\in", offset + 1)) return true;
      if (!isAt(",", offset + 1)) return false;
      offset += 2;
    }
    return false;
  };

  // SANY's SBracketCases takes a tuple that holds no @ before \in for a function constructor's bound, as matchFcnConst does.
  const isFunctionConstructorAhead = () => {
    if (!isAt("<<")) return isBoundAhead();
    let depth = 1;
    let offset = 1;
    let hasAt = false;
    while (depth !== 0) {
      if (peek(offset).kind === "End") return false;
      if (isAt("<<", offset)) depth++;
      if (isAt(">>", offset)) depth--;
      if (isAt("@", offset)) hasAt = true;
      offset++;
    }
    return !hasAt && isAt("\\in", offset);
  };

  const isLabelAhead = () => {
    if (isAt("::")) return true;
    if (!isAt("(")) return false;
    let offset = 1;
    while (peek(offset).kind === "Identifier" && isAt(",", offset + 1)) offset += 2;
    return peek(offset).kind === "Identifier" && isAt(")", offset + 1) && isAt("::", offset + 2);
  };

  const parsePattern = (): BoundPattern => {
    if (!accept("<<")) {
      const named = expectName();
      return { kind: "Name", name: named.name, ranges: [named.range] };
    }
    const names = getNames(isAt(">>") ? [] : parseSeparated(expectName));
    expect(">>");
    return { kind: "Tuple", names: names.names, ranges: names.ranges };
  };

  // tlapm's func_boundeds reads another bound only where names and \in follow the comma.
  const parseBounds = () => {
    const parseBound = () => {
      const patterns = parseSeparated(parsePattern);
      expect("\\in");
      const set = commit(parseExpression);
      return patterns.map((pattern) => ({ pattern, set }));
    };
    const bounds = [parseBound()];
    while (isAt(",") && (!isTlapm || isBoundAhead(1))) {
      advance();
      bounds.push(parseBound());
    }
    return bounds.flat();
  };

  const parseSubscript = (
    isFairness: boolean,
  ): { subscript: Expression; lastArgs: Expression[] } => {
    const token = peek();
    if (isTlapm && token.kind === "Identifier" && BUILTIN_CONSTANTS.has(token.text)) {
      const start = cursor;
      advance();
      const constant: Expression = {
        kind: "Identifier",
        name: token.text,
        location: getLocation(token),
      };
      return { subscript: withRange(constant, start), lastArgs: [] };
    }
    const isTlapmAtom =
      isTlapm && (token.kind === "Number" || token.kind === "String" || isAt("@"));
    if (token.kind === "Identifier") {
      const start = cursor;
      const names: string[] = [];
      const selectorRanges: SourceRange[] = [];
      let lastSelector = cursor;
      const parseElement = (isApplicable: boolean) => {
        lastSelector = cursor;
        selectorRanges.push(getRange(cursor, cursor));
        names.push(expectExpressionIdentifier());
        return isApplicable && isAt("(") ? parseArguments() : [];
      };
      const elementArgs = [parseElement(!isTlapm)];
      while (isAt("!") && peek(1).kind === "Identifier") {
        advance();
        elementArgs.push(parseElement(true));
      }
      const lastArgs = elementArgs[elementArgs.length - 1];
      const isHooked = isFairness && !isTlapm && lastArgs.length > 0 && isAt("(");
      const appliedArgs = isHooked ? elementArgs : [...elementArgs.slice(0, -1), []];
      const argumentCounts = appliedArgs.map((args) => args.length);
      const location = getLocation(token);
      setRange(location, start, isHooked ? cursor - 1 : lastSelector);
      const name = names.join("!");
      const subscript: Expression = argumentCounts.every((count) => count === 0)
        ? name === "@"
          ? { kind: "ExceptAt", location }
          : { kind: "Identifier", name, location }
        : {
            kind: "Apply",
            operator: name,
            args: appliedArgs.flat(),
            ...(argumentCounts.slice(0, -1).some((count) => count > 0) && { argumentCounts }),
            argumentsRange: isHooked ? lastArgumentsRange : location.range,
            selectorRanges,
            location,
          };
      return { subscript, lastArgs: isHooked ? [] : lastArgs };
    }
    if (isAt("<<") || isAt("(") || isAt("{") || isAt("[") || isTlapmAtom) {
      const start = cursor;
      const subscript = parsePrimary();
      return {
        subscript: subscript.location.range ? subscript : withRange(subscript, start),
        lastArgs: [],
      };
    }
    throw createUnexpected(`Expected a subscript but found ${describeToken(token)}`);
  };

  const isDefinitionAhead = (operator: Token) => {
    const token = peek(1);
    const next = peek(2);
    if (token.kind === "Identifier" && next.text === "==") return true;
    if (token.line === operator.line) return false;
    if (token.text === "-.") return true;
    return (
      token.kind === "Identifier" &&
      (next.text === "(" ||
        next.text === "[" ||
        (next.kind === "Operator" &&
          isAt("==", DEFINABLE_POSTFIX_OPERATORS.has(next.text) ? 3 : 4)))
    );
  };

  const isStandalone = (operator: Token) => {
    const token = peek(1);
    return (
      token.kind === "End" ||
      token.kind === "ModuleEnd" ||
      token.kind === "Separator" ||
      isAt(",", 1) ||
      isAt(")", 1) ||
      (token.kind === "Keyword" && UNIT_KEYWORDS.has(token.text)) ||
      isDefinitionAhead(operator)
    );
  };

  const parseArgument = (): Expression => {
    const token = peek();
    const isOperatorAlone =
      token.kind === "Operator" &&
      (INFIX_OPERATORS.has(token.text) || PREFIX_OPERATOR_REFERENCES.has(token.text)) &&
      isStandalone(token);
    const isTlapmIncomplete =
      isTlapm &&
      token.kind !== "String" &&
      (PREFIX_OPERATOR_REFERENCES.has(token.text) ||
        (OPERATOR_ARGUMENTS.has(token.text) &&
          token.text !== "'" &&
          !POSTFIX_OPERATORS.has(token.text)) ||
        (CIRCLED_OPERATORS.has(token.text) &&
          peek(-1).text === "(" &&
          peek(-1).line === token.line &&
          peek(-1).endColumn + 1 === token.column &&
          peek(1).text === ")" &&
          peek(1).line === token.line &&
          peek(1).column === token.endColumn + 1));
    if (isTlapmIncomplete && isStandalone(token)) throw createError("incomplete expression", token);
    if (isOperatorAlone && !isTlapm && token.text === "\\X" && token.spelling !== "×") {
      throw createError("\\X may not be used as an infix operator", token);
    }
    if (isOperatorAlone) {
      cursor++;
      return withRange(
        {
          kind: "OperatorReference",
          operator: token.text,
          spelling: token.spelling,
          location: getLocation(token),
        },
        cursor - 1,
      );
    }
    const isPrefixAlone =
      token.kind !== "String" && OPERATOR_ARGUMENTS.has(token.text) && isStandalone(token);
    if (isPrefixAlone) {
      cursor++;
      const location = getLocation(token);
      if (POSTFIX_OPERATORS.has(token.text)) {
        return withRange(
          { kind: "OperatorReference", operator: token.text, spelling: token.spelling, location },
          cursor - 1,
        );
      }
      const argument: Expression = { kind: "Identifier", name: getArgumentName(0), location };
      return withRange(
        {
          kind: "Lambda",
          params: [argument.name],
          body: getOperatorApplication(token.text, argument, location),
          operator: token.text,
          location: getLocation(token),
        },
        cursor - 1,
      );
    }
    if (isAt("LAMBDA")) {
      const start = cursor;
      advance();
      const params = getNames(parseSeparated(expectName));
      expect(":");
      const body = parseExpression();
      return withRange(
        {
          kind: "Lambda",
          params: params.names,
          paramRanges: params.ranges,
          body,
          location: getLocation(token),
        },
        start,
      );
    }
    if (!isTlapm) return parseExpression();
    // tlapm's oparg reads an operator where an expression doesn't start, and fails otherwise.
    const argument = attempt(parseExpression);
    if (argument) return argument;
    throw createUnexpected(`Unexpected ${describeToken(peek())}`);
  };

  const parseOptionalList = <Item>(parseList: () => Item[]) => {
    if (!isAt("(")) return undefined;
    return isTlapm ? attempt(parseList) : parseList();
  };

  let lastArgumentsRange: SourceRange | undefined;

  const parseArguments = () =>
    withBracketLayout(() => {
      const start = cursor;
      expect("(");
      const args = isTlapm
        ? parseTlapmList(commit(parseArgument), parseArgument)
        : parseSeparated(parseArgument);
      expect(")");
      lastArgumentsRange = getRange(start);
      return args;
    });

  const parseJunctionList = (): Expression => {
    const bullet = advance();
    offsideColumns.push(bullet.column);
    const operands = [parseExpression()];
    const parseItems = () => {
      while (
        isBullet(peekRaw()) &&
        peekRaw().text === bullet.text &&
        peekRaw().column === bullet.column
      ) {
        cursor++;
        operands.push(parseExpression());
      }
    };
    if (isTlapm) commit(parseItems);
    else parseItems();
    offsideColumns.pop();
    return {
      kind: bullet.text === "/\\" ? "And" : "Or",
      operands,
      isBulleted: true,
      location: getLocation(bullet),
    };
  };

  const parseBracket = (start: Token): Expression =>
    withBracketLayout(() => {
      const location = getLocation(start);
      const isIdentifier = peek().kind === "Identifier";
      const isRecord = isAt("|->", 1) && (isIdentifier || isFieldName(peek()));
      if (isRecord || (isIdentifier && isAt(":", 1))) {
        const kind = isRecord ? "Record" : "RecordSet";
        const parseField = (readName: () => string) => {
          const fieldStart = cursor;
          const fieldLocation = getLocation(peek());
          const name = readName();
          openModules[openModules.length - 1].recordFields.push(name);
          setRange(fieldLocation, fieldStart);
          expect(isRecord ? "|->" : ":");
          return { name, value: parseExpression(), location: fieldLocation };
        };
        const fields = [
          parseField(() => (isIdentifier ? expectIdentifier() : advance().text)),
          ...(accept(",") ? parseSeparated(() => parseField(expectIdentifier)) : []),
        ];
        expect("]");
        return { kind, fields, location };
      }
      if (isTlapm ? isBoundAhead() : isFunctionConstructorAhead()) {
        const checkpoint = cursor;
        const bounds = parseBounds();
        if (!isTlapm || isAt("|->")) {
          expect("|->");
          const body = parseExpression();
          expect("]");
          return { kind: "FunctionConstruction", bounds, body, location };
        }
        cursor = checkpoint;
      }
      const expression = parseExpression();
      if (accept("->")) {
        const range = parseExpression();
        expect("]");
        return { kind: "FunctionSet", domain: expression, range, location };
      }
      if (accept("EXCEPT")) {
        const updates = parseSeparated(() => {
          const heirStarts = [cursor];
          expect("!");
          const components: (string | Expression[])[] = [];
          while (isAt(".") || isAt("[")) {
            heirStarts.push(cursor);
            if (accept(".")) {
              if (!isFieldName(peek()))
                throw createUnexpected(`Expected a field name but found ${describeToken(peek())}`);
              rejectAt("a record field selector");
              components.push(advance().text);
              continue;
            }
            expect("[");
            components.push(parseSeparated(() => parseExpression()));
            expect("]");
          }
          heirStarts.push(cursor, cursor + 1);
          expect("=");
          const value = parseExpression();
          heirStarts.push(cursor);
          const getHeirRange = (index: number) =>
            getRange(heirStarts[index], heirStarts[index + 1] - 1);
          return {
            path: components.map((component, index): ExceptPathStep =>
              typeof component === "string"
                ? { kind: "Field", name: component }
                : {
                    kind: "Index",
                    args: component,
                    // Deviation from SANY: past the last heir it throws; tla-ts locates the $Tuple at the component.
                    tupleRange: getHeirRange(
                      2 * index + 1 < heirStarts.length - 1 ? 2 * index + 1 : index + 1,
                    ),
                  },
            ),
            value,
            range: getRange(heirStarts[0]),
          };
        });
        expect("]");
        return { kind: "Except", function: expression, updates, location };
      }
      if (!isTlapm && !isAt("]_")) {
        const args = [expression];
        while (accept(",")) args.push(parseExpression());
        expect("]");
        return { kind: "Bracket", args, location };
      }
      expect("]_");
      return {
        kind: "BoxAction",
        action: expression,
        subscript: parseSubscript(false).subscript,
        location,
      };
    });

  const parseSetMembership = (): Expression => {
    const start = cursor;
    const element = withRange(parsePrefix(), start);
    const location = getLocation(advance());
    return withRange(
      { kind: "Apply", operator: "\\in", args: [element, commit(parseExpression)], location },
      start,
    );
  };

  const parseBrace = (start: Token): Expression =>
    withBracketLayout(() => {
      const location = getLocation(start);
      if (accept("}")) return { kind: "SetEnumeration", elements: [], location };
      if (isBoundAhead() && (peek(1).text === "\\in" || isAt("<<"))) {
        const checkpoint = cursor;
        const pattern = parsePattern();
        expect("\\in");
        const set = commit(parseExpression);
        if (accept(":")) {
          const predicate = commit(parseExpression);
          expect("}");
          return { kind: "SetFilter", bound: { pattern, set }, predicate, location };
        }
        cursor = checkpoint;
      }
      // Deviation from SANY: TLAplusParser#matchFcnConst reads the a, e in {a, e \in S} or the <<1, 2>> in {<<1, 2>> \in S} as a bound, a bug its comment names; tla-ts reads a set enumeration, as the grammar does.
      const first =
        peek().kind === "Identifier" && isAt("\\in", 1) ? parseSetMembership() : parseExpression();
      // Deviation from SANY: TLAplusParser#BraceCases rejects {e \in S : x \in T} for an e that binds no name, as in {1 \in S : x \in T} or {@ \in S : x \in T}, an incorrect error its comment names; tla-ts reads a set of all.
      if (accept(":")) {
        const bounds = parseBounds();
        expect("}");
        return { kind: "SetMap", expression: first, bounds, location };
      }
      const elements = [first];
      while (accept(",")) elements.push(parseExpression());
      expect("}");
      return { kind: "SetEnumeration", elements, location };
    });

  const parseTuple = (start: Token): Expression => {
    const location = getLocation(start);
    const elements = withBracketLayout(() =>
      isAt(">>") || isAt(">>_") ? [] : parseSeparated(() => parseExpression()),
    );
    if (accept(">>_")) {
      // Deviation from SANY: Generator#processAction reads <<A, B>>_v as <<A>>_B and throws on <<>>_v.
      if (elements.length !== 1)
        throw createError("Expected a single action inside <<A>>_v", start);
      return {
        kind: "AngleAction",
        action: elements[0],
        subscript: commit(() => parseSubscript(false)).subscript,
        location,
      };
    }
    expect(">>");
    return { kind: "Tuple", elements, location };
  };

  const parseQuantifier = (start: Token): Expression => {
    const location = getLocation(start);
    const kind = start.text === "\\A" ? "Forall" : "Exists";
    const isTemporal = start.text === "\\AA" || start.text === "\\EE";
    if (!isTemporal && isBoundAhead()) {
      const bounds = parseBounds();
      expect(":");
      return { kind, bounds, body: parseExpression(), location };
    }
    const names = getNames(parseSeparated(expectName));
    expect(":");
    return {
      kind: "UnboundedQuantifier",
      quantifier: start.text === "\\A" || start.text === "\\AA" ? "Forall" : "Exists",
      names: names.names,
      nameRanges: names.ranges,
      body: parseExpression(),
      isTemporal,
      location,
    };
  };

  const parseCase = (start: Token): Expression => {
    const arms: CaseArm[] = [];
    do {
      const armStart = cursor;
      if (accept("OTHER")) {
        expect("->");
        const other = parseExpression();
        return {
          kind: "Case",
          arms,
          other,
          otherRange: getRange(armStart),
          location: getLocation(start),
        };
      }
      const condition = parseExpression();
      expect("->");
      arms.push({ condition, body: parseExpression(), range: getRange(armStart) });
    } while (!isBoxAt("PROVE") && accept("[]"));
    return { kind: "Case", arms, other: undefined, location: getLocation(start) };
  };

  const isSelectorAhead = () => {
    if (!isAt("!")) return false;
    const next = peek(1);
    if (next.kind === "Identifier" || next.kind === "Number") return true;
    if (
      next.kind === "Operator" &&
      (SELECTOR_SYMBOLS.has(next.text) ||
        INFIX_OPERATORS.has(next.text) ||
        DEFINABLE_POSTFIX_OPERATORS.has(next.text))
    )
      return true;
    if (
      (next.kind === "Operator" || next.kind === "Keyword") &&
      DEFINABLE_PREFIX_OPERATORS.has(next.text)
    )
      return true;
    if (isTlapm) throw createUnexpected("Expected a selector", peekRaw(1));
    return false;
  };

  const parseSelector = (): Selector => {
    const token = advance();
    if (token.kind === "Number") return { kind: "Operand", operand: getNumeralValue(token.text) };
    switch (token.text) {
      case "<<":
      case ">>":
        return { kind: "Operand", operand: token.text };
      case ":":
        return { kind: "Colon" };
      case "@":
        return { kind: "At" };
      case "(": {
        cursor--;
        return { kind: "Bound", args: parseArguments() };
      }
    }
    return { kind: "Name", name: token.text, args: isAt("(") ? parseArguments() : [] };
  };

  const parseSelections = (
    name: string,
    args: Expression[],
    argumentsRange: SourceRange | undefined,
    start: number,
    location: SourceLocation,
  ): Expression => {
    const selectors: Selector[] = [{ kind: "Name", name, args }];
    const selectorRanges = [getRange(start, start)];
    const argumentRanges = [argumentsRange];
    while (isSelectorAhead()) {
      advance();
      const selectorStart = cursor;
      lastArgumentsRange = undefined;
      const selector = parseSelector();
      selectorRanges.push(
        selector.kind === "Bound"
          ? getRange(selectorStart)
          : getRange(selectorStart, selectorStart),
      );
      selectors.push(selector);
      argumentRanges.push(lastArgumentsRange);
    }
    const names = selectors.flatMap((selector) =>
      selector.kind === "Name" ? [selector.name] : [],
    );
    const operator = names.join("!");
    const qualifiedArgs = selectors.flatMap((selector) =>
      "args" in selector ? selector.args : [],
    );
    const argumentCounts = selectors.map((selector) =>
      "args" in selector ? selector.args.length : 0,
    );
    return names.length < selectors.length
      ? { kind: "Subexpression", selectors, selectorRanges, argumentRanges, location }
      : qualifiedArgs.length === 0
        ? { kind: "Identifier", name: operator, selectorRanges, location }
        : {
            kind: "Apply",
            operator,
            args: qualifiedArgs,
            ...(argumentCounts.slice(0, -1).some((count) => count > 0) && { argumentCounts }),
            argumentsRange: argumentRanges.at(-1) ?? getRange(start),
            selectorRanges,
            argumentRanges,
            location,
          };
  };

  const parsePrimary = (preceding?: Precedence): Expression => {
    const start = cursor;
    const token = advance();
    const location = getLocation(token);
    if (isTlapm && token.kind === "Keyword" && token.text === "LAMBDA") {
      const params = parseSeparated(expectIdentifier);
      expect(":");
      return { kind: "Lambda", params, body: parseExpression(), location };
    }
    if (token.kind === "Number") {
      // SANY's Number() reads NUMBER_LITERAL [DOT NUMBER_LITERAL], so spaces and comments may surround the point.
      if (isTlapm || !isAt(".") || peek(1).kind !== "Number") {
        return { kind: "Number", value: getNumeralValue(token.text), text: token.text, location };
      }
      advance();
      const fraction = advance();
      const based = token.text.startsWith("\\") ? token : fraction;
      // Deviation from SANY: DecimalNode throws NumberFormatException on a based part, as in \b1.1; tla-ts rejects the part as a syntax error.
      if (based.text.startsWith("\\")) {
        throw createError(`Expected decimal digits but found ${based.text}`, based);
      }
      return { kind: "Decimal", text: `${token.text}.${fraction.text}`, location };
    }
    if (token.kind === "Decimal") return { kind: "Decimal", text: token.text, location };
    if (token.kind === "String") return { kind: "String", value: token.text, location };
    const isStep = token.kind === "Step" && isStepReference(token);
    if (!isTlapm && isStep && getProofLevel() < 0 && proofLevels.length <= 1) {
      throw createError("Step number used outside proof", token);
    }
    if (isStep && token.text[1] === "+") {
      throw createError("<+> step number used in an expression", token);
    }
    if (token.kind === "Identifier" || isStep) {
      const name = isStep ? (getStepName(token) ?? token.text) : token.text;
      if (isLabelAhead()) {
        const params = getNames(
          accept("(")
            ? parseSeparated(() => {
                rejectAt("a label parameter");
                return expectName();
              })
            : [],
        );
        if (params.names.length > 0) expect(")");
        rejectAt("a label name", token);
        expect("::");
        const head = getRange(start);
        const body = parseExpression();
        if (
          !isTlapm &&
          preceding !== undefined &&
          lastOperator !== undefined &&
          isOperatorExpression(body) &&
          preceding.high >= lastOperator.low
        ) {
          throw createError("Removing the label would change expression parsing", token);
        }
        return {
          kind: "Label",
          name,
          params: params.names,
          paramRanges: params.ranges,
          head,
          body,
          location,
        };
      }
      const args = parseOptionalList(parseArguments);
      if (!isSelectorAhead()) {
        if (name === "@" && !args) return { kind: "ExceptAt", location };
        return args
          ? { kind: "Apply", operator: name, args, argumentsRange: lastArgumentsRange, location }
          : { kind: "Identifier", name, location };
      }
      return parseSelections(
        name,
        args ?? [],
        args ? lastArgumentsRange : undefined,
        start,
        location,
      );
    }
    const isOperatorNamed =
      token.kind === "Operator" && (isOperatorName(token.text) || (token.text === "'" && !isTlapm));
    if (isOperatorNamed && isAt("(")) {
      const args = parseArguments();
      if (!isTlapm && isSelectorAhead()) {
        return parseSelections(token.text, args, lastArgumentsRange, start, location);
      }
      // Deviation from TLC: SANY's built-in \X has no definition for TLC to evaluate, a TLC bug.
      if (mode === "tlc" && token.text === "\\X" && args.length === 2) {
        return { kind: "Product", factors: args, location };
      }
      return token.text === "'" && args.length === 1
        ? { kind: "Prime", expression: args[0], location }
        : {
            kind: "Apply",
            operator: token.text,
            spelling: token.spelling,
            args,
            argumentsRange: lastArgumentsRange,
            location,
          };
    }
    if (isOperatorNamed && !isTlapm) {
      return isSelectorAhead()
        ? parseSelections(token.text, [], undefined, start, location)
        : { kind: "Identifier", name: token.text, spelling: token.spelling, location };
    }
    switch (token.text) {
      case "(": {
        const expression = withBracketLayout(() => parseExpression());
        expect(")");
        parenthesizedRanges.set(expression, getRange(start));
        return expression;
      }
      case "[":
        return parseBracket(token);
      case "{":
        return parseBrace(token);
      case "<<":
        return parseTuple(token);
      case "@":
        return { kind: "ExceptAt", location };
      case "\\A":
      case "\\E":
      case "\\AA":
      case "\\EE":
        return parseQuantifier(token);
      case "IF": {
        const condition = parseExpression();
        expect("THEN");
        const consequent = parseExpression();
        expect("ELSE");
        return { kind: "If", condition, consequent, alternative: parseExpression(), location };
      }
      case "CASE":
        return parseCase(token);
      case "LET": {
        const definitions: Definition[] = [];
        const instances: Instance[] = [];
        const recursive: Declaration[] = [];
        recursiveScopes.push(new Set());
        do {
          if (isTlapm && isAt("RECURSIVE")) throw createUnexpected("Unexpected keyword RECURSIVE");
          if (accept("RECURSIVE")) {
            recursive.push(...declareRecursive());
            openModules[openModules.length - 1].hasRecursiveLet = true;
            continue;
          }
          const unit = parseDefinition(!isTlapm && accept("LOCAL"));
          if (unit.kind === "Instance") instances.push(unit);
          else definitions.push(unit);
        } while (!accept("IN"));
        recursiveScopes.pop();
        return {
          kind: "Let",
          definitions,
          ...(instances.length > 0 && { instances }),
          ...(recursive.length > 0 && { recursive }),
          body: parseExpression(),
          location,
        };
      }
      case "CHOOSE": {
        const pattern = parsePattern();
        const set = accept("\\in") ? parseExpression() : undefined;
        expect(":");
        return { kind: "Choose", pattern, set, body: parseExpression(), location };
      }
      case "WF_":
      case "SF_": {
        const subscript = parseSubscript(true);
        const action =
          !isAt("(") && subscript.lastArgs.length === 1
            ? subscript.lastArgs[0]
            : withBracketLayout(() => {
                expect("(");
                const expression = parseExpression();
                expect(")");
                return expression;
              });
        return {
          kind: token.text === "WF_" ? "WeakFairness" : "StrongFairness",
          subscript: subscript.subscript,
          action,
          location,
        };
      }
    }
    throw createUnexpected(`Unexpected ${describeToken(token)}`, token);
  };

  const parsePrefixOperand = (operator: Token, low: number, high: number) => {
    lastOperator = precedingOperator = { low, high };
    const operand = parseExpression(high + 1);
    const next = peek();
    const nextHigh = DEFINABLE_POSTFIX_OPERATORS.has(next.text)
      ? POSTFIX_PRECEDENCE.high
      : INFIX_OPERATORS.get(next.text)?.high;
    if (next.kind === "Operator" && nextHigh !== undefined && nextHigh >= low) {
      throw createError(`Precedence conflict between ${operator.text} and ${next.text}`, next);
    }
    return operand;
  };

  const parsePrefix = (): Expression => {
    const preceding = precedingOperator;
    precedingOperator = undefined;
    const token = peek();
    const location = getLocation(token);
    if (isBullet(token)) {
      return parseJunctionList();
    }
    if (token.kind === "Operator" || token.kind === "Keyword") {
      switch (token.text) {
        case "~":
          advance();
          return {
            kind: "Apply",
            operator: "~",
            args: [parsePrefixOperand(token, 4, 4)],
            location,
          };
        case "-":
          advance();
          return {
            kind: "Apply",
            operator: "-.",
            args: [parsePrefixOperand(token, NEGATION_PRECEDENCE, NEGATION_PRECEDENCE)],
            location,
          };
        case "[]":
        case "<>":
        case "ENABLED":
        case "UNCHANGED":
          advance();
          return getOperatorApplication(token.text, parsePrefixOperand(token, 4, 15), location);
        case "SUBSET":
        case "UNION":
        case "DOMAIN": {
          advance();
          // Deviation from SANY 1.7.4: it gives SUBSET, UNION and DOMAIN precedence 10-13, not the documented 8-8 and 9-9, so it reads SUBSET 1..2 as (SUBSET 1)..2.
          const precedence = token.text === "DOMAIN" ? 9 : 8;
          return {
            kind: "Apply",
            operator: token.text,
            args: [parsePrefixOperand(token, precedence, precedence)],
            location,
          };
        }
      }
    }
    return parsePrimary(preceding);
  };

  const getInfixApplication = (
    token: Token,
    left: Expression,
    right: Expression,
    isChained: boolean,
    prefixEnd: Point,
  ): Expression => {
    const location = getLocation(token);
    if (token.text === "/\\" || token.text === "\\/") {
      const kind = token.text === "/\\" ? "And" : "Or";
      if (isChained && left.kind === kind) {
        left.operands.push(right);
        (left.prefixEnds ??= []).push(prefixEnd);
        return left;
      }
      return { kind, operands: [left, right], prefixEnds: [prefixEnd], location };
    }
    if (token.text === "\\X") {
      if (isChained && left.kind === "Product") {
        left.factors.push(right);
        return left;
      }
      return { kind: "Product", factors: [left, right], location };
    }
    return {
      kind: "Apply",
      operator: token.text,
      spelling: token.spelling,
      args: [left, right],
      location,
    };
  };

  const getPostfixApplication = (token: Token, operand: Expression): Expression =>
    token.text === "'"
      ? { kind: "Prime", expression: operand, location: getLocation(token) }
      : {
          kind: "Apply",
          operator: token.text,
          spelling: token.spelling,
          args: [operand],
          location: getLocation(token),
        };

  const parseFunctionArguments = () => {
    const bracket = advance();
    const args = withBracketLayout(() => {
      // SANY's SBracketCases also parses a function's argument, so f[x \in S] fails as a function constructor without |->, and f[x \in S |-> e] as f next to one.
      if (!isTlapm && isFunctionConstructorAhead()) {
        parseBounds();
        expect("|->");
        throw createUnexpected("Expected an operator before a function constructor", bracket);
      }
      return parseSeparated(() => parseExpression());
    });
    withBracketLayout(() => expect("]"));
    return args;
  };

  const parseSanyExpression = (minimumPrecedence: number): Expression => {
    const start = cursor;
    const prefix = parsePrefix();
    let left = prefix.location.range ? prefix : withRange(prefix, start);
    let previous: (InfixOperator & { text: string }) | undefined;
    while (true) {
      const token = peek();
      if (token.kind !== "Operator") break;
      const location = getLocation(token);
      if (DEFINABLE_POSTFIX_OPERATORS.has(token.text) && minimumPrecedence <= 15) {
        advance();
        lastOperator = POSTFIX_PRECEDENCE;
        left = withRange(getPostfixApplication(token, left), start);
        continue;
      }
      if (token.text === "[") {
        const args = parseFunctionArguments();
        lastOperator = FUNCTION_PRECEDENCE;
        left = withRange({ kind: "FunctionApplication", function: left, args, location }, start);
        continue;
      }
      if (token.text === "." && isFieldName(peek(1))) {
        advance();
        rejectAt("a record field selector");
        const field = advance().text;
        left = withRange({ kind: "FieldAccess", record: left, field, location }, start);
        continue;
      }
      const infix = INFIX_OPERATORS.get(token.text);
      if (!infix || infix.low < minimumPrecedence) break;
      if (previous) {
        const isOverlapping = !(previous.low > infix.high || previous.high < infix.low);
        const isChain = previous.text === token.text && infix.isAssociative;
        if (isOverlapping && !isChain && !(previous.text === "\\X" && token.text === "\\X")) {
          throw createError(
            `Precedence conflict between ${previous.text} and ${token.text}`,
            token,
          );
        }
      }
      advance();
      if (infix.low > NEGATION_PRECEDENCE && isAt("-")) {
        throw createError(`Precedence conflict between ${token.text} and -`, peek());
      }
      lastOperator = precedingOperator = infix;
      const right = parseExpression(infix.high + 1);
      const isChained = previous?.text === token.text;
      left = withRange(
        getInfixApplication(token, left, right, isChained, getRange(start).end),
        start,
      );
      previous = { ...infix, text: token.text };
    }
    return left;
  };

  const isTlapmAtomStart = (token: Token) =>
    token.kind === "Number" ||
    token.kind === "Decimal" ||
    token.kind === "String" ||
    token.kind === "Identifier" ||
    (token.kind === "Step" && isStepReference(token) && /^<\d/.test(token.text)) ||
    ((token.kind === "Operator" || token.kind === "Keyword") && TLAPM_ATOM_STARTS.has(token.text));

  const getTlapmOperand = (expression: Expression, start: number): TlapmOperand => ({
    start,
    end: cursor - 1,
    expression: expression.location.range ? expression : withRange(expression, start),
  });

  const getTlapmOperator = (
    start: number,
    fixity: TlapmOperator["fixity"],
    precedence: Precedence,
    apply: TlapmOperator["apply"],
  ): TlapmOperator => ({
    ...precedence,
    start,
    end: cursor - 1,
    fixity,
    isLeft: false,
    apply,
  });

  const parseTlapmNonfixPostfix = (token: Token) =>
    token.kind === "Operator" && DEFINABLE_POSTFIX_OPERATORS.has(token.text) && isAt("(", 1)
      ? attempt(() =>
          withBracketLayout(() => {
            advance();
            advance();
            const operand = parseExpression();
            const end = cursor - 1;
            expect(")");
            return { end, expression: getPostfixApplication(token, operand) };
          }),
        )
      : undefined;

  const hasNonfixComma = () => {
    let depth = 0;
    for (let index = cursor + 1; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.kind !== "Operator") continue;
      if (depth === 1 && token.text === ",") return true;
      if (tokens[index - 1].text === "!") continue;
      if (OPENING_BRACKETS.has(token.text)) depth++;
      if (CLOSING_BRACKETS.has(token.text) && --depth === 0) return false;
    }
    return false;
  };

  const parseTlapmNonfixInfix = (token: Token) =>
    isAt("(", 1) && hasNonfixComma()
      ? attempt(() =>
          withBracketLayout((): Expression => {
            advance();
            advance();
            const left = parseExpression();
            expect(",");
            const right = parseExpression();
            expect(")");
            return {
              kind: "Apply",
              operator: token.text,
              args: [left, right],
              location: getLocation(token),
            };
          }),
        )
      : undefined;

  const parseTlapmItem = (isStart: boolean): TlapmItem | undefined => {
    const start = cursor;
    const token = peek();
    const location = getLocation(token);
    const isOperator = token.kind === "Operator" || token.kind === "Keyword";
    const infix = isOperator ? INFIX_OPERATORS.get(token.text) : undefined;
    if (!isStart) {
      if (isAt("[")) {
        const args = parseFunctionArguments();
        return getTlapmOperator(start, "Postfix", TLAPM_SELECTION_PRECEDENCE, (operands) => ({
          kind: "FunctionApplication",
          function: operands[0].expression,
          args,
          location,
        }));
      }
      if (isAt(".") && isFieldName(peek(1))) {
        advance();
        const field = advance().text;
        return getTlapmOperator(start, "Postfix", TLAPM_SELECTION_PRECEDENCE, (operands) => ({
          kind: "FieldAccess",
          record: operands[0].expression,
          field,
          location,
        }));
      }
      if (infix) {
        if (parseTlapmNonfixInfix(token)) {
          cursor = start;
          return undefined;
        }
        advance();
        return {
          ...getTlapmOperator(start, "Infix", infix, (operands) =>
            getInfixApplication(
              token,
              operands[0].expression,
              operands[1].expression,
              operands[0].joinedBy === token.text,
              getRange(operands[0].start, operands[1].end).end,
            ),
          ),
          isLeft: isTlapmLeft(token.text, infix),
          joins: token.text,
        };
      }
      if (token.kind !== "Operator" || !DEFINABLE_POSTFIX_OPERATORS.has(token.text))
        return undefined;
      if (parseTlapmNonfixPostfix(token)) {
        cursor = start;
        return undefined;
      }
      advance();
      return getTlapmOperator(start, "Postfix", POSTFIX_PRECEDENCE, (operands) =>
        getPostfixApplication(token, operands[0].expression),
      );
    }
    if (isBullet(token)) return getTlapmOperand(parseJunctionList(), start);
    const nonfix = infix ? parseTlapmNonfixInfix(token) : undefined;
    if (nonfix) return getTlapmOperand(nonfix, start);
    const nonfixPostfix = parseTlapmNonfixPostfix(token);
    if (nonfixPostfix) {
      setRange(nonfixPostfix.expression.location, start, nonfixPostfix.end);
      return { start, end: nonfixPostfix.end, expression: nonfixPostfix.expression };
    }
    const prefix = isOperator ? TLAPM_PREFIX_OPERATORS.get(token.text) : undefined;
    if (prefix) {
      advance();
      return getTlapmOperator(start, "Prefix", prefix, (operands) =>
        getOperatorApplication(
          token.text === "-" ? "-." : token.text,
          operands[0].expression,
          location,
        ),
      );
    }
    if (!isTlapmAtomStart(token)) return undefined;
    const isTransparent = token.kind === "Operator" && TLAPM_OPEN_BRACKETS.has(token.text);
    return getTlapmOperand(isTransparent ? parsePrimary() : commit(parsePrimary), start);
  };

  const isTlapmOperator = (item: TlapmItem | undefined): item is TlapmOperator =>
    item !== undefined && "fixity" in item;

  const isTlapmOperand = (item: TlapmItem | undefined): item is TlapmOperand =>
    item !== undefined && !("fixity" in item);

  const applyTlapmOperator = (operator: TlapmOperator, operands: TlapmOperand[]) => {
    const start = Math.min(operator.start, operands[0].start);
    const end = Math.max(operator.end, operands[operands.length - 1].end);
    const expression = operator.apply(operands);
    setRange(expression.location, start, end);
    return { start, end, expression, joinedBy: operator.joins };
  };

  const reduceTlapmItems = (stack: TlapmItem[]) => {
    const right = stack.pop();
    const operator = stack.pop();
    if (!isTlapmOperand(right) || !isTlapmOperator(operator)) {
      throw createError("incomplete expression");
    }
    const left = operator.fixity === "Infix" ? stack.pop() : undefined;
    stack.push(applyTlapmOperator(operator, isTlapmOperand(left) ? [left, right] : [right]));
  };

  const getPreviousOperator = (stack: TlapmItem[]) => {
    const previous = stack[stack.length - 2];
    return isTlapmOperator(previous) ? previous : undefined;
  };

  const isBelow = (left: Precedence, right: Precedence | undefined) =>
    right !== undefined && left.high < right.low;

  const parseTlapmExpression = (): Expression =>
    withRestorePoint(() => {
      const first = attempt(() => parseTlapmItem(true));
      if (first === undefined) {
        const token = peekRaw();
        throw token.kind === "End"
          ? createUnexpected("Unexpected end of expression", token)
          : createError(`required expressions(s) missing before '${getTlapmName(token)}'`, token);
      }
      return commit(() => {
        const stack = [first];
        while (true) {
          const item = attempt(() => parseTlapmItem(isTlapmOperator(stack[stack.length - 1])));
          if (item === undefined) break;
          if (isTlapmOperand(item) || item.fixity === "Prefix") {
            stack.push(item);
            continue;
          }
          while (isBelow(item, getPreviousOperator(stack))) reduceTlapmItems(stack);
          const operand = stack[stack.length - 1];
          if (item.fixity === "Postfix" && isTlapmOperand(operand)) {
            stack.splice(-1, 1, applyTlapmOperator(item, [operand]));
            continue;
          }
          const previous = getPreviousOperator(stack);
          const isLeftChain =
            previous?.fixity === "Infix" &&
            previous.isLeft &&
            item.isLeft &&
            !isBelow(previous, item);
          if (isLeftChain) reduceTlapmItems(stack);
          stack.push(item);
        }
        while (stack.length > 1) reduceTlapmItems(stack);
        const result = stack[0];
        if (!isTlapmOperand(result)) throw createError("incomplete expression");
        return result.expression;
      });
    });

  const parseExpression = (minimumPrecedence = 0) =>
    isTlapm ? parseTlapmExpression() : parseSanyExpression(minimumPrecedence);

  const parseParams = () => {
    advance();
    const params = parseDeclarations();
    expect(")");
    return params;
  };

  const parseBody = () => {
    const start = cursor;
    const body = parseExpression();
    return { body, bodyRange: getRange(start) };
  };

  const parseDefinition = (isLocal: boolean): Definition | Instance => {
    const start = cursor;
    return withRange(parseDefinitionUnit(isLocal), start);
  };

  const toParam = (named: RangedName): OperatorParam => ({
    name: named.name,
    arity: 0,
    location: {
      line: named.range.start.line,
      column: named.range.start.column,
      range: named.range,
    },
  });

  const parseDefinitionUnit = (isLocal: boolean): Definition | Instance => {
    const token = peek();
    const start = cursor;
    const location = getLocation(token);
    const parseOperator = (name: string, params: OperatorParam[]): Definition => ({
      kind: "Operator",
      name,
      params,
      head: getRange(start, cursor - 2),
      ...(isTlapm ? commit(parseBody) : parseBody()),
      isLocal,
      isRecursive: isRecursiveName(name),
      location,
    });
    if (
      token.kind === "Identifier" &&
      peek(1).kind === "Operator" &&
      INFIX_OPERATORS.has(peek(1).text) &&
      peek(2).kind === "Identifier" &&
      isAt("==", 3)
    ) {
      const left = expectName();
      const operator = advance().text;
      const right = expectName();
      expect("==");
      return parseOperator(operator, [toParam(left), toParam(right)]);
    }
    const isPrefixDefinition =
      token.kind !== "String" && DEFINABLE_PREFIX_OPERATORS.has(token.text);
    const isPostfixDefinition =
      token.kind === "Identifier" &&
      peek(1).kind === "Operator" &&
      DEFINABLE_POSTFIX_OPERATORS.has(peek(1).text) &&
      isAt("==", 2);
    if (isPrefixDefinition || isPostfixDefinition) {
      const operator = isPrefixDefinition ? token.text : peek(1).text;
      if (isPrefixDefinition) advance();
      const param = expectName();
      if (isPostfixDefinition) advance();
      expect("==");
      return parseOperator(operator, [toParam(param)]);
    }
    const name = expectIdentifier();
    if (accept("[")) {
      // Deviation from SANY: TLAplusParser#belchDEF takes the LET's == in f[v \in LET N == 1 IN {N}] == v for the definition's and rejects it; tla-ts reads it as the grammar does.
      const bounds = withBracketLayout(() => parseBounds());
      expect("]");
      expect("==");
      return {
        kind: "Function",
        name,
        bounds,
        body: isTlapm ? commit(parseExpression) : parseExpression(),
        isLocal,
        isRecursive: isRecursiveName(name),
        location,
      };
    }
    const definitionStart = cursor;
    const params = parseOptionalList(parseParams) ?? [];
    expect("==");
    if (isAt("INSTANCE")) {
      const head = getRange(start, cursor - 2);
      const instance = parseInstance(name, params, isLocal, location);
      return { ...instance, definitionRange: getRange(definitionStart), head };
    }
    return parseOperator(name, params);
  };

  const parseInstance = (
    name: string | undefined,
    params: OperatorParam[],
    isLocal: boolean,
    location: SourceLocation,
  ): Instance => {
    const start = cursor;
    expect("INSTANCE");
    const module = expectModuleName();
    const substitutions = accept("WITH")
      ? parseSeparated(() => {
          const targetStart = cursor;
          const target = expectSubstitutionTarget();
          const nameRange = getRange(targetStart);
          expect("<-");
          return { name: target, nameRange, expression: parseArgument() };
        })
      : [];
    return {
      kind: "Instance",
      name,
      params,
      module,
      substitutions,
      isLocal,
      location,
      instanceRange: getRange(start),
    };
  };

  const parseDeclaration = (): Declaration => {
    const start = cursor;
    return withRange(parseDeclarationUnit(), start);
  };

  const parseDeclarationUnit = (): Declaration => {
    const location = getLocation(peek());
    const isOperatorDeclaration =
      isAt("_") &&
      peek(1).kind === "Operator" &&
      (INFIX_OPERATORS.has(peek(1).text) || DEFINABLE_POSTFIX_OPERATORS.has(peek(1).text));
    if (isOperatorDeclaration) {
      advance();
      const name = advance().text;
      const isInfix = INFIX_OPERATORS.has(name);
      if (isInfix) expect("_");
      return { name, arity: isInfix ? 2 : 1, location };
    }
    const isPrefixOperator =
      peek().kind !== "String" &&
      (DEFINABLE_PREFIX_OPERATORS.has(peek().text) || (isTlapm && peek().kind === "Operator"));
    if (isPrefixOperator && isAt("_", 1)) {
      const operator = advance().text;
      advance();
      return { name: operator === "-" ? "-." : operator, arity: 1, location };
    }
    const name = expectIdentifier();
    if (!accept("(")) return { name, arity: 0, location };
    const placeholders = parseSeparated(() => expect("_"));
    expect(")");
    return { name, arity: placeholders.length, location };
  };

  const parseDeclarations = () => parseSeparated(parseDeclaration);

  const declareRecursive = () => {
    const declarations = parseDeclarations();
    for (const declaration of declarations)
      recursiveScopes[recursiveScopes.length - 1].add(declaration.name);
    return declarations;
  };

  const getClosingOffset = (start: number) => {
    let depth = 0;
    let offset = start;
    do {
      const token = peek(offset);
      if (token.kind === "End") return offset;
      if (token.kind === "Operator" && OPENING_BRACKETS.has(token.text)) depth++;
      if (token.kind === "Operator" && CLOSING_BRACKETS.has(token.text)) depth--;
      offset++;
    } while (depth > 0);
    return offset;
  };

  const isDefinitionStart = () => {
    const token = peek();
    const next = peek(1);
    if (token.kind !== "Identifier") {
      return (
        token.kind !== "String" &&
        DEFINABLE_PREFIX_OPERATORS.has(token.text) &&
        next.kind === "Identifier" &&
        isAt("==", 2)
      );
    }
    // Deviation from SANY: TLAplusParser#belchDEF marks the definition at the first == it meets, so SANY rejects F[x \in LET y == 1 IN {y}] == x.
    if (isAt("(", 1) || isAt("[", 1)) return isAt("==", getClosingOffset(1));
    if (next.kind === "Operator" && DEFINABLE_POSTFIX_OPERATORS.has(next.text))
      return isAt("==", 2);
    if (next.kind === "Operator" && INFIX_OPERATORS.has(next.text)) {
      return peek(2).kind === "Identifier" && isAt("==", 3);
    }
    return isAt("==", 1);
  };

  const proofLevels: number[] = [];

  const getProofLevel = () => proofLevels[proofLevels.length - 1] ?? -1;

  const getStepLevel = (step: Token) => {
    if (step.text[1] === "*") return -1;
    if (step.text[1] === "+") return -2;
    return Number(step.text.slice(1, step.text.indexOf(">")));
  };

  const getStepLabel = (step: Token) => {
    const label = step.text.slice(step.text.indexOf(">") + 1);
    let end = label.length;
    while (label[end - 1] === ".") end--;
    return label.slice(0, end);
  };

  const isStepReference = (step: Token) =>
    !step.text.endsWith(".") && !UNNAMED_STEP_LABELS.has(getStepLabel(step));

  const getStepName = (step: Token) => {
    const label = getStepLabel(step);
    if (UNNAMED_STEP_LABELS.has(label)) return undefined;
    const level = getStepLevel(step);
    if (level >= 0) return `<${level}>${label}`;
    const current = getProofLevel();
    const outer = proofLevels[proofLevels.length - 2];
    return `<${current < 0 && outer !== undefined ? outer : current}>${label}`;
  };

  const isProofStart = (token: Token) => {
    if (token.kind === "Keyword") return PROOF_STARTS.has(token.text);
    if (token.kind !== "Step") return false;
    if (token.text[1] === "*") return proofLevels.length === 0;
    if (token.text[1] === "+" || proofLevels.length === 0) return true;
    const level = getProofLevel();
    return level >= 0 && getStepLevel(token) > level;
  };

  const isCorrectLevel = (step: Token) => {
    const level = getStepLevel(step);
    const top = proofLevels.length - 1;
    const outer = proofLevels[top - 1] ?? -1;
    const isFirst = proofLevels[top] < 0;
    if (isFirst) proofLevels[top] = level < 0 ? outer + 1 : level;
    if (level === -1) return true;
    if (level === -2) return isFirst;
    return isFirst ? level > outer : proofLevels[top] === level;
  };

  const isFactAhead = () => {
    const token = peek();
    if (token.kind === "Step") return isStepReference(token);
    if (token.kind === "Keyword") return FACT_KEYWORDS.has(token.text);
    if (token.kind === "End" || token.kind === "ModuleEnd" || token.kind === "Separator") {
      return false;
    }
    return !isDefinitionStart();
  };

  const parseFact = (): Fact => {
    const start = cursor;
    const token = peek();
    if (
      token.kind === "Operator" &&
      !EXPRESSION_PREFIXES.has(token.text) &&
      isOperatorName(token.text)
    ) {
      cursor++;
      return withRange(
        {
          kind: "OperatorReference",
          operator: token.text,
          spelling: token.spelling,
          location: getLocation(token),
        },
        start,
      );
    }
    if (!accept("MODULE")) return parseExpression();
    return withRange(
      { kind: "ModuleFact", name: expectIdentifier(), location: getLocation(token) },
      start,
    );
  };

  const parseDefinable = (): Fact => {
    const start = cursor;
    const token = peek();
    const parts = parseSeparated(() => {
      const part = peek();
      const isName = part.kind === "Identifier" && !isTlapmKeyword(part);
      if (!isName && part.kind !== "Operator") {
        throw createUnexpected(`Expected a definition name but found ${describeToken(part)}`, part);
      }
      cursor++;
      return part.text;
    }, "!");
    const location = getLocation(token);
    return withRange(
      parts.length === 1 && token.kind === "Operator"
        ? { kind: "OperatorReference", operator: token.text, location }
        : { kind: "Identifier", name: parts.join("!"), location },
      start,
    );
  };

  const parseDefs = (): Pick<UseOrHide, "defs" | "defErrors"> => {
    if (isTlapm) return { defs: parseSeparated(parseDefinable) };
    const defErrors = new Map<number, DefEntryError[]>();
    let count = 0;
    const defs = parseSeparated(() => {
      const fact = parseFact();
      const isName =
        (fact.kind === "Identifier" ||
          fact.kind === "Subexpression" ||
          fact.kind === "OperatorReference") &&
        !parenthesizedRanges.has(fact);
      if (fact.kind !== "ModuleFact" && !isName) {
        const errors = getDefEntryErrors(createSourceFile(openModules[0].name, source), fact);
        if (errors.length > 0) defErrors.set(count, errors);
      }
      count++;
      return fact;
    });
    return defErrors.size > 0 ? { defs, defErrors } : { defs };
  };

  // tlapm's usebody reads facts while an expression starts after the comma.
  const parseTlapmFacts = (): Fact[] => {
    const first = attempt(parseExpression);
    return first ? parseTlapmList(first, parseExpression) : [];
  };

  const parseFacts = () => {
    const facts = isTlapm ? parseTlapmFacts() : isFactAhead() ? parseSeparated(parseFact) : [];
    const isDef = accept("DEF") || accept("DEFS");
    if (isTlapm && facts.length === 0 && !isDef) throw createUnexpected("Expected a fact");
    return isDef ? { facts, ...parseDefs() } : { facts, defs: [] };
  };

  const parseUseOrHide = (): UseOrHide => {
    const start = cursor;
    const keyword = advance();
    const isOnly = keyword.text === "USE" && accept("ONLY");
    const keywordRange = getRange(start);
    return withRange(
      {
        kind: keyword.text === "USE" ? "Use" : "Hide",
        isOnly,
        ...parseFacts(),
        keyword: keywordRange,
        location: getLocation(keyword),
      },
      start,
    );
  };

  const parseNewSymbol = (): NewSymbol => {
    const newStart = cursor;
    const newLocation = getLocation(peek());
    const isNew = accept("NEW");
    const start = isTlapm ? cursor : newStart;
    const location = isTlapm ? getLocation(peek()) : newLocation;
    const level = peek().kind === "Keyword" ? NEW_SYMBOL_LEVELS.get(peek().text) : undefined;
    if (!isNew && level === undefined) {
      throw createUnexpected(`Expected a declaration but found ${describeToken(peek())}`);
    }
    if (level !== undefined) advance();
    if (level === "Variable") {
      const named = expectName();
      return withRange(
        {
          kind: "NewSymbol",
          name: named.name,
          arity: 0,
          level,
          set: undefined,
          nameRange: named.range,
          location,
        },
        start,
      );
    }
    const declaration = parseDeclaration();
    const isBounded = (level ?? "Constant") === "Constant" && isAt("\\in");
    if (isBounded && declaration.arity > 0) {
      throw createError("declared symbol with arguments before \\in");
    }
    if (isBounded) advance();
    return withRange(
      {
        kind: "NewSymbol",
        name: declaration.name,
        arity: declaration.arity,
        level: level ?? "Constant",
        set: isBounded ? parseExpression() : undefined,
        nameRange: declaration.location.range,
        location,
      },
      start,
    );
  };

  const parseHypothesis = () => {
    if (peek().kind === "Identifier" && isAt("::", 1) && isAssumeAt(2)) {
      const start = cursor;
      rejectAt("an ordinary declared identifier");
      const name = advance();
      advance();
      return {
        ...parseAssumeProve(),
        label: withRange({ name: name.text, location: getLocation(name) }, start),
      };
    }
    if (isAssumeAt()) return parseAssumeProve();
    if (peek().kind === "Keyword" && NEW_SYMBOL_STARTS.has(peek().text))
      return isTlapm ? commit(parseNewSymbol) : parseNewSymbol();
    if (!isTlapm) return parseExpression();
    const expression = attempt(parseExpression);
    if (expression === undefined) throw createUnexpected("Expected a hypothesis");
    return expression;
  };

  const parseAssumeProve = (): AssumeProve => {
    const start = cursor;
    const location = getLocation(peek());
    const isBoxed = isBoxAt("ASSUME");
    if (isBoxed) advance();
    expect("ASSUME");
    const parseSequent = (): AssumeProve => {
      const assumptions = isTlapm
        ? parseTlapmList(parseHypothesis(), parseHypothesis)
        : parseSeparated(parseHypothesis);
      const isProveBoxed = isBoxAt("PROVE");
      if (isProveBoxed) advance();
      expect("PROVE");
      return withRange(
        {
          kind: "AssumeProve",
          ...(isBoxed ? { isBoxed } : {}),
          ...(isProveBoxed ? { isProveBoxed } : {}),
          assumptions,
          conclusion: parseExpression(),
          location,
        },
        start,
      );
    };
    return isTlapm ? commit(parseSequent) : parseSequent();
  };

  const isNameListAhead = (terminator: string) => {
    let offset = 0;
    while (peek(offset).kind === "Identifier" && isAt(",", offset + 1)) {
      offset += 2;
    }
    return peek(offset).kind === "Identifier" && isAt(terminator, offset + 1);
  };

  const parseDefineStep = () => {
    const token = peek();
    const start = cursor;
    accept("DEFINE");
    recursiveScopes.push(new Set());
    const definitions = [parseDefinition(false)];
    while (isDefinitionStart()) definitions.push(parseDefinition(false));
    recursiveScopes.pop();
    const define: DefineStep = { kind: "Define", definitions, location: getLocation(token) };
    return withRange(define, start);
  };

  const parseStepBody = (): StepBody => {
    const token = peek();
    if (isAt("USE") || isAt("HIDE")) return parseUseOrHide();
    if (!isTlapm && isAt("INSTANCE")) {
      const start = cursor;
      return withRange(parseInstance(undefined, [], false, getLocation(token)), start);
    }
    if (isAt("DEFINE") || isDefinitionStart()) {
      if (!isTlapm) return parseDefineStep();
      const definition = attempt(() => withRestorePoint(parseDefineStep));
      if (definition) return definition;
    }
    if (accept("HAVE")) return { kind: "Have", expression: parseExpression() };
    if (accept("TAKE")) {
      const isBounded = isBoundAhead();
      const names = getNames(isBounded ? [] : parseSeparated(expectName));
      const bounds = isBounded ? parseBounds() : [];
      return { kind: "Take", names: names.names, nameRanges: names.ranges, bounds };
    }
    if (accept("WITNESS")) {
      return { kind: "Witness", expressions: parseSeparated(() => parseExpression()) };
    }
    if (accept("PICK")) {
      const isNames = isNameListAhead(":");
      const names = getNames(isNames ? parseSeparated(expectName) : []);
      const bounds = isNames ? [] : parseBounds();
      expect(":");
      return {
        kind: "Pick",
        names: names.names,
        nameRanges: names.ranges,
        bounds,
        body: parseExpression(),
      };
    }
    if (accept("CASE")) return { kind: "Case", expression: parseExpression() };
    return {
      kind: "Assert",
      isSuffices: accept("SUFFICES"),
      statement: isAssumeAt() ? parseAssumeProve() : parseExpression(),
    };
  };

  const parseStepStart = (isQed: boolean) => {
    const step = peek();
    if (step.kind !== "Step") {
      throw createUnexpected(`Expected a step number but found ${describeToken(step)}`, step);
    }
    if (!isCorrectLevel(step)) {
      throw createError(`${isQed ? "QED step" : "step"}'s number has bad level`, step);
    }
    cursor++;
    return { name: getStepName(step), token: step.text, location: getLocation(step) };
  };

  const parseStep = (): ProofStep => {
    const start = cursor;
    const step = parseStepStart(isAt("QED", 1));
    const statementStart = cursor;
    const body: StepBody = accept("QED") ? { kind: "Qed" } : parseStepBody();
    const head = getRange(start);
    const statement = getRange(statementStart);
    const hasProof = isProofStart(peek());
    if (hasProof && !PROVABLE_STEPS.has(body.kind)) {
      throw createError("Proof of a step that does not take a proof");
    }
    const proof = hasProof ? parseProof() : undefined;
    return withRange({ ...step, body, head, statement, proof }, start);
  };

  const parseLeafProof = (
    location: SourceLocation,
  ): Exclude<Proof, { kind: "Steps" }> | undefined => {
    if (accept("BY")) {
      const keyword = getRange(cursor - 1);
      return { kind: "By", isOnly: accept("ONLY"), ...parseFacts(), keyword, location };
    }
    const terminal = peek();
    if (terminal.kind !== "Keyword" || (terminal.text !== "OBVIOUS" && terminal.text !== "OMITTED"))
      return undefined;
    advance();
    const keyword = getRange(cursor - 1);
    return { kind: terminal.text === "OBVIOUS" ? "Obvious" : "Omitted", keyword, location };
  };

  const parseProofBody = (): Proof => {
    const location = getLocation(peek());
    accept("PROOF");
    const leaf = parseLeafProof(location);
    if (leaf) return leaf;
    const steps = [parseStep()];
    while (steps[steps.length - 1].body.kind !== "Qed") steps.push(parseStep());
    return { kind: "Steps", level: getProofLevel(), steps, location };
  };

  const parseProof = (): Proof => {
    const start = cursor;
    proofLevels.push(-1);
    const proof = parseProofBody();
    proofLevels.pop();
    return withRange(proof, start);
  };

  const isPreproofStart = () =>
    peek().kind === "Step" || (peek().kind === "Keyword" && PROOF_STARTS.has(peek().text));

  const getStepSpan = (head: SourceRange, body: StepBody) => {
    if (body.kind !== "Use" && body.kind !== "Hide") return getSpan(head);
    const lastDef = body.defs[body.defs.length - 1]?.location.range;
    return mergeSpans(getSpan(withRangeEnd(head, head.start)), getSpan(lastDef ?? body.keyword));
  };

  const parsePreproof = (): Preproof => {
    const first = cursor;
    const location = getLocation(peek());
    const isProof = accept("PROOF");
    const leaf = parseLeafProof(location);
    if (leaf) {
      const proof = withRange(leaf, first);
      return { kind: "Leaf", proof, span: getSpan(proof.keyword), first, end: cursor - 1 };
    }
    const token = peek();
    if (token.kind !== "Step") {
      throw createUnexpected(`Expected a step number but found ${describeToken(token)}`);
    }
    const start = cursor;
    advance();
    const statementStart = cursor;
    const body: StepBody = accept("QED") ? { kind: "Qed" } : parseStepBody();
    const head = getRange(start);
    return {
      kind: "Step",
      token,
      isProof,
      body,
      head,
      statement: getRange(statementStart),
      span: getStepSpan(head, body),
      first,
      start,
      end: cursor - 1,
    };
  };

  const nestProof = (
    items: Preproof[],
    index: number,
    level: number,
    levelSpan: Span,
  ): NestedProof => {
    const item = items[index];
    if (!item) return { proof: undefined, span: levelSpan, next: index, end: undefined };
    if (item.kind === "Leaf")
      return { proof: item.proof, span: item.span, next: index + 1, end: item.end };
    const nested = nestSteps(items, index, level, levelSpan, true);
    if (!nested) return { proof: undefined, span: levelSpan, next: index, end: undefined };
    const location = getLocation(tokens[item.first]);
    setRange(location, item.first, nested.end);
    return {
      proof: { kind: "Steps", level: nested.level, steps: nested.steps, location },
      span: nested.span,
      next: nested.next,
      end: nested.end,
    };
  };

  const nestSteps = (
    items: Preproof[],
    index: number,
    level: number,
    levelSpan: Span,
    isFirst: boolean,
  ): NestedSteps | undefined => {
    const item = items[index];
    if (!item) {
      throw createProofError(
        peekRaw(),
        `Unexpected end of (sub)proof at level ${level} before QED step`,
        levelSpan,
        NEWLINES,
      );
    }
    if (item.kind === "Leaf") {
      throw createProofError(
        peekRaw(),
        `Expecting a proof step but found a${LEAF_NAMES[item.proof.kind]} leaf proof`,
        item.span,
        NEWLINES,
      );
    }
    if (!isFirst && item.isProof) {
      throw createProofError(
        peekRaw(),
        "PROOF keyword found in step that does not begin subproof",
        item.span,
        PRINTED_NEWLINE,
      );
    }
    const implicit = item.token.text[1];
    if (implicit === "+" && !isFirst) {
      throw createProofError(
        peekRaw(),
        "<+> used but no subproof expected",
        item.span,
        PRINTED_NEWLINE,
      );
    }
    const stepLevel =
      implicit === "*"
        ? level - (isFirst && !item.isProof ? 1 : 0)
        : implicit === "+"
          ? level
          : getStepLevel(item.token);
    if (stepLevel < level || (!isFirst && stepLevel > level)) return undefined;
    const proof = PROVABLE_STEPS.has(item.body.kind)
      ? nestProof(items, index + 1, stepLevel + 1, item.span)
      : { proof: undefined, span: item.span, next: index + 1, end: undefined };
    const end = proof.end ?? item.end;
    const location = getLocation(item.token);
    setRange(location, item.start, end);
    const step: ProofStep = {
      name: getStepName(item.token),
      token: item.token.text,
      body: item.body,
      head: item.head,
      statement: item.statement,
      proof: proof.proof,
      location,
    };
    const span = mergeSpans(item.span, proof.span);
    if (item.body.kind === "Qed") {
      return { level: stepLevel, steps: [step], span, next: proof.next, end };
    }
    const rest = nestSteps(
      items,
      proof.next,
      stepLevel,
      { start: span.stop, stop: span.stop },
      false,
    );
    return (
      rest && {
        ...rest,
        level: stepLevel,
        steps: [step, ...rest.steps],
        span: mergeSpans(span, rest.span),
      }
    );
  };

  const parseTlapmProof = () => {
    if (!isPreproofStart()) return undefined;
    const items: Preproof[] = [];
    while (isPreproofStart()) items.push(parsePreproof());
    const first = items[0];
    if (first.kind === "Step") items[0] = { ...first, isProof: true };
    const nested = nestProof(items, 0, 0, first.span);
    const extra = items[nested.next];
    if (extra) {
      throw createProofError(
        peekRaw(),
        "extra step(s) after finished proof",
        extra.span,
        NO_NEWLINES,
        "Proof.Parser.toplevel",
      );
    }
    return nested.proof;
  };

  const addFactDefinition = (
    module: Module,
    name: string,
    body: Expression,
    location: SourceLocation,
  ) => {
    if (module.definitions.some((other) => other.name === name)) return;
    module.definitions.push({
      kind: "Operator",
      name,
      params: [],
      body,
      isLocal: false,
      isRecursive: false,
      location,
    });
  };

  const parseFactName = () => {
    if (peek().kind !== "Identifier" || !isAt("==", 1)) return undefined;
    const name = expectIdentifier();
    advance();
    return name;
  };

  // A theorem whose statement fails to start backtracks in tlapm, whose module ends there.
  const parseTheoremExpression = () => {
    if (!isTlapm) return parseExpression();
    const token = peekRaw();
    const statement = attempt(parseExpression);
    if (statement) return statement;
    throw createUnexpected(`Expected "====" but found ${describeToken(token)}`, token);
  };

  const parseTheorem = (module: Module) => {
    const start = cursor;
    const keyword = advance();
    const name = parseFactName();
    const statement = isAssumeAt() ? parseAssumeProve() : parseTheoremExpression();
    const proof = isTlapm ? parseTlapmProof() : isProofStart(peek()) ? parseProof() : undefined;
    const theorem = withRange({ name, statement, proof, location: getLocation(keyword) }, start);
    module.theorems.push(theorem);
    module.units.push({ kind: "Theorem", theorem });
    if (name === undefined || statement.kind === "AssumeProve") return;
    addFactDefinition(module, name, statement, theorem.location);
  };

  const parseAssumption = (): Assumption => {
    const start = cursor;
    const keyword = advance();
    const name = parseFactName();
    return withRange(
      {
        name,
        expression: parseExpression(),
        isAxiom: keyword.text === "AXIOM",
        location: getLocation(keyword),
      },
      start,
    );
  };

  const parseModuleBody = (): Module => {
    const moduleStart = cursor;
    const location = getLocation(expect("----"));
    expect("MODULE");
    const name = expectModuleName();
    expect("----");
    const module: Module = {
      name,
      modules: [],
      extends: [],
      extendsRanges: [],
      constants: [],
      variables: [],
      definitions: [],
      instances: [],
      assumptions: [],
      location,
      theorems: [],
      uses: [],
      units: [],
      hasRecursiveLet: false,
      recordFields: [],
    };
    if (openModules.length === 0) table.module = name;
    openModules.push(module);
    recursiveScopes.push(new Set());
    if (accept("EXTENDS")) {
      parseSeparated(() => {
        const start = cursor;
        module.extends.push(expectModuleName());
        module.extendsRanges.push(getRange(start));
      });
    }
    while (true) {
      const tokenIndex = cursor;
      const token = peek();
      if (token.kind === "ModuleEnd") {
        setRange(location, moduleStart, tokenIndex);
        module.recordFields = [...new Set(module.recordFields)].sort();
        openModules.pop();
        recursiveScopes.pop();
        return module;
      }
      if (token.kind === "Separator") {
        if (isAt("MODULE", 1)) {
          const submodule = parseModuleBody();
          module.modules.push(submodule);
          module.units.push({ kind: "Module", module: submodule });
          expect("====");
          continue;
        }
        advance();
        continue;
      }
      switch (token.kind === "Keyword" ? token.text : undefined) {
        case "CONSTANT":
        case "CONSTANTS": {
          const unitLocation = getLocation(advance());
          const declarations = parseDeclarations();
          module.constants.push(...declarations);
          setRange(unitLocation, tokenIndex);
          module.units.push({ kind: "Constants", declarations, location: unitLocation });
          continue;
        }
        case "VARIABLE":
        case "VARIABLES": {
          const unitLocation = getLocation(advance());
          const declarations = parseSeparated(() => {
            const start = cursor;
            const innerLocation = getLocation(peek());
            return withRange(
              { name: expectIdentifier(), arity: 0, location: innerLocation },
              start,
            );
          });
          module.variables.push(...declarations);
          setRange(unitLocation, tokenIndex);
          module.units.push({ kind: "Variables", declarations, location: unitLocation });
          continue;
        }
        case "ASSUME":
        case "ASSUMPTION":
        case "AXIOM": {
          const assumption = parseAssumption();
          module.assumptions.push(assumption);
          module.units.push({ kind: "Assumption", assumption });
          if (assumption.name !== undefined) {
            addFactDefinition(module, assumption.name, assumption.expression, assumption.location);
          }
          continue;
        }
        case "USE":
        case "HIDE": {
          if (isAt("USE") && isAt("ONLY", 1)) {
            throw createUnexpected(`Expected a module unit but found ${describeToken(token)}`);
          }
          const use = parseUseOrHide();
          module.uses.push(use);
          module.units.push({ kind: "Use", use });
          continue;
        }
        case "RECURSIVE": {
          const unitLocation = getLocation(advance());
          const declarations = declareRecursive();
          setRange(unitLocation, tokenIndex);
          module.units.push({ kind: "Recursive", declarations, location: unitLocation });
          continue;
        }
        case "INSTANCE":
          addDefinitionUnit(
            module,
            withRange(parseInstance(undefined, [], false, getLocation(token)), tokenIndex),
          );
          continue;
        case "LOCAL": {
          advance();
          if (isAt("INSTANCE")) {
            addDefinitionUnit(
              module,
              withRange(parseInstance(undefined, [], true, getLocation(token)), tokenIndex),
            );
            continue;
          }
          addDefinitionUnit(module, withRange(parseDefinitionUnit(true), tokenIndex));
          continue;
        }
      }
      if (token.kind === "Keyword" && THEOREM_KEYWORDS.has(token.text)) {
        parseTheorem(module);
        continue;
      }
      addDefinitionUnit(module, parseDefinition(false));
    }
  };

  const addDefinitionUnit = (module: Module, unit: Definition | Instance) => {
    if (unit.kind === "Instance") {
      module.instances.push(unit);
      module.units.push({ kind: "Instance", instance: unit });
      return;
    }
    module.definitions.push(unit);
    module.units.push({ kind: "Definition", definition: unit });
  };

  const module = parseModuleBody();
  const sanyError = isKeywordModuleName ? getSanyParseError(source) : undefined;
  if (sanyError !== undefined) throw new TlaSyntaxError(sanyError);
  return module;
};

export const parseModule = (source: string) => parse(source, "tlc");
