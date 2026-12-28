import {
  parse,
  parseDocument,
  type DocumentOptions,
  type ParseOptions,
  type SchemaOptions,
  type ToStringOptions,
} from "yaml";

interface Options extends DocumentOptions, ParseOptions, SchemaOptions, ToStringOptions {}

const WORDS =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen";

const FORMATTED: readonly (readonly [source: string, options?: Options])[] = [
  ["# top\n\n# before\na: 1 # one\n# between\nb: 2\n\n# end\n"],
  ["- a # one\n# two\n- b\n\n- c\n"],
  ["a:\n  # inner\n  b: 1\n\n  # next\n  c: 2\n# after\nd: 3\n"],
  ["? a\n? b # set\n"],
  ["? [ a, b ]\n: c\n"],
  ["? |\n  a\n  b\n: c\n"],
  ["a: |\n  b\n    c\n\n  d\n"],
  ["a: |+\n  b\n\nc: |-\n  d\n"],
  ["a: >\n  b c\n\n  d\n"],
  ["- |2\n    a\n  b\n"],
  ["a: | # comment\n  b\n"],
  ["a: 'b: c'\nd: \"e\\tf\"\ng: 'h \"i\"'\nj: \"k 'l'\"\n"],
  ["[ a, b, { c: d } ]\n"],
  ["{ a: 1, b: [ 2, 3 ] }\n"],
  ["[\n  a, # one\n  b,\n  # two\n  c\n]\n"],
  ["{\n  a: 1, # one\n  # two\n  b: 2\n}\n"],
  ["a: &x\n  b: 1\nc: *x\n? *x\n: d\n"],
  ["%TAG !e! tag:e.org,2000:\n---\na: !e!f b\n", { logLevel: "error" }],
  ["a: 1\n\nb:\n\n  - c\n\n  - d\n"],
  ["- - a\n  - b\n- c: 1\n  d: 2\n- - - e\n"],
  ["a:\nb:\n", { nullStr: "" }],
  ["a:\n- b\n- c:\n  - d\n", { indentSeq: false }],
  ["a:\n    b:\n        - c\n", { indent: 4 }],
  ["{a: 1, b: [2]}\n", { flowCollectionPadding: false }],
  ["#a\n#b\nc\n", { commentString: (text) => text.replace(/^(?!$)/gm, "#") }],
];

const LOOSE: readonly (readonly [source: string, options?: Options])[] = [
  ["a: # on key\n  b: 1\nc: # on list\n  - d\n"],
  ["? # on key\n  - a\n: # on value\n  b\n"],
  ["a: >-\n  # not a comment\n  b\n"],
  ["&x a: 1\nb: !!str 2\nc: !<tag:e.org,2000:f> d\ne: !g h\n", { logLevel: "error" }],
  ["%YAML 1.2\n# directive\n---\n# doc\na\n"],
  ["--- # start\na\n"],
  ["a: 0x1f\nb: 0o17\nc: 1.50\nd: 1e3\ne: -.inf\nf: .NaN\ng: True\nh: ~\n"],
  ["a: 0b11\nb: 0x1f\nc: 017\nd: 1:30\ne: Yes\nf: off\ng: 1_000\n", { version: "1.1" }],
  ["- # comment\n  - a\n- # other\n  b: 1\n"],
  [`a: ${WORDS.slice(0, 70)}\n  ${WORDS.slice(71)}\n`, { lineWidth: 74 }],
  ['a: "one two three\\n\n  four five six"\n', { lineWidth: 20 }],
  [`"${WORDS} ${WORDS}\\n${WORDS}"\n`],
  [`- '${WORDS}\n  ${WORDS}'\n- >\n  ${WORDS} ${WORDS}\n\n    ${WORDS}\n`],
  [`{ a: [ ${WORDS.replaceAll(" ", ", ")} ], ${"b".repeat(30)}: { c: ${"d".repeat(40)} } }\n`],
  ["{ a, ? b, c: , : d, 'e':f, [ g ]: h }\n"],
  ["[ a: 1, ? b: 2, { c }, &d e, !!str f, *d ]\n"],
  ["a:\r\n  # b\r\n  - c # d\r\n\r\n  - e\r\n"],
  ["- &a\n- !!str\n- &b !!null\n- ? \n- :\n"],
  ["a: |\n\n\n  b\n\n\nc: >+\n\n  d\n\n"],
  ["'a': 'b\n\n  c\n  d'\n"],
  ['"a\\\n   b \\\n\\ c"\n'],
  ["a: b # c\n...\n# d\n"],
];

const isPrintedAsWritten = (source: string, options?: Options) =>
  parseDocument(source, options).toString(options) === source;

const isPrintStable = (source: string, options?: Options) => {
  const printed = parseDocument(source, options).toString(options);
  return (
    parseDocument(printed, options).toString(options) === printed &&
    JSON.stringify(parse(printed, { logLevel: "error", ...options })) ===
      JSON.stringify(parse(source, { logLevel: "error", ...options }))
  );
};
type Part = 0 | 1 | 2 | 3;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 0 };

let part: Part = 0;
let isPrintRight = true;

export const print = () => {
  isPrintRight =
    FORMATTED.filter((_row, place) => place % 4 === part).every((row) =>
      isPrintedAsWritten(row[0], row[1]),
    ) &&
    LOOSE.filter((_row, place) => place % 4 === part).every((row) => isPrintStable(row[0], row[1]));
  part = NEXT[part];
};

export const isPrintKept = () => isPrintRight;
