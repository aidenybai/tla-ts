import { Composer, CST, Lexer, LineCounter, Parser } from "yaml";

const SOURCES: readonly string[] = [
  "",
  "a",
  "a: b\n",
  "- a\n- - b\n  -  c # d\n",
  "? a\n: b\n? c\n",
  "{ a: 1, ? b : [c, 'd', \"e\"] }\n",
  "a: |\n  b\n   c\n\nd: >-\n  e\n",
  "%YAML 1.2\n---\n&a !!str b # c\n...\n--- *a\n",
  "\uFEFFa:\r\n  - b\r\n  - c\r\n",
  "# a\n\n# b\nc: d\n\n# e\n",
  "a: 'b\n  c'\n",
  "a: [\n  b,\n]\n",
  "@a",
  'a: "b',
  "[a}",
  "- |+\n a\n\n- >2\n   b\n",
  "a:\n- b\nc:\n  d",
  "?\n- a\n:\n- b\n",
  "[a]: b",
  "a: b: c",
  "\t",
  "...\n...\n",
  "{a: b}: c\n? {d}\n",
  "a:\n  # b\n # c\nd",
  "---\n---\na\n",
  "&a\n!b\nc: d",
  "- # a\n  b\n-\n\n  c",
  "a: b\n - c",
  "[a, [b, {c: [d]}]]\n",
];

const readTokens = (source: string) => Array.from(new Parser().parse(source));

const isSourceKept = (source: string) => {
  const isParsedKept =
    readTokens(source)
      .map((token) => CST.stringify(token))
      .join("") === source;
  const lexemes = Array.from(new Lexer().lex(source));
  const text = lexemes
    .filter(
      (lexeme) =>
        lexeme !== CST.BOM &&
        lexeme !== CST.DOCUMENT &&
        lexeme !== CST.SCALAR &&
        lexeme !== CST.FLOW_END,
    )
    .join("");
  return isParsedKept && text === source.replace(CST.BOM, "");
};

const isChunkingKept = (source: string) => {
  const whole = [...new Lexer().lex(source)].join("|");
  return source.split("\n").every((_line, index, lines) => {
    const start = lines.slice(0, index).join("\n").length + 1;
    const lexer = new Lexer();
    const lexemes = [...lexer.lex(source.slice(0, start), true), ...lexer.lex(source.slice(start))];
    return lexemes.join("|") === whole;
  });
};

const countLines = (source: string) => {
  const counter = new LineCounter();
  Array.from(new Parser(counter.addNewLine).parse(source));
  return Array.from({ length: source.length }, (_value, index) => index).every((offset) => {
    const before = source.slice(0, offset).split("\n");
    const position = counter.linePos(offset);
    return position.line === before.length && position.col === (before.at(-1)?.length ?? 0) + 1;
  });
};

type Part = 0 | 1 | 2 | 3 | 4;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 0 };

let part: Part = 0;
let isTokenRight = true;
let isChunkRight = true;

export const readSources = () => {
  const sources = SOURCES.filter((_source, place) => place % 5 === part);
  isTokenRight = sources.every((source) => isSourceKept(source) && countLines(source));
  isChunkRight = sources.every(isChunkingKept);
  part = NEXT[part];
};

export const isTokenKept = () => isTokenRight;

export const isChunkKept = () => isChunkRight;
