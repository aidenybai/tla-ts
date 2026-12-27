import {
  parse,
  stringify,
  type CreateNodeOptions,
  type DocumentOptions,
  type ParseOptions,
  type SchemaOptions,
  type ToStringOptions,
} from "yaml";

interface Options
  extends CreateNodeOptions, DocumentOptions, ParseOptions, SchemaOptions, ToStringOptions {}

const LEAVES: readonly string[] = [
  "a",
  "true",
  "12",
  "null",
  "- a",
  "a: b",
  "#a",
  "a\nb",
  "a\n\n b\n",
  "'a\"",
  "0x1f",
  "~",
  "\t",
  "é\u0007",
  "2020-01-01",
  "=",
  "...",
  "a #b",
];

const LONG =
  "a few words that go past the width of a line, so that yaml folds them into two or more lines";

const OPTIONS: readonly Options[] = [
  {},
  { version: "1.1", directives: true },
  { schema: "json", indent: 4, indentSeq: false },
  { schema: "failsafe", lineWidth: 0 },
  { collectionStyle: "flow", trailingComma: true, lineWidth: 24, minContentWidth: 0 },
  { collectionStyle: "flow", flowCollectionPadding: false },
  { defaultStringType: "QUOTE_DOUBLE", defaultKeyType: "PLAIN" },
  { defaultStringType: "QUOTE_SINGLE", compat: "yaml-1.1" },
  { defaultStringType: "BLOCK_LITERAL" },
  { defaultStringType: "BLOCK_FOLDED" },
  { singleQuote: true, blockQuote: false },
  { singleQuote: false, blockQuote: "folded" },
  { doubleQuotedAsJSON: true, defaultStringType: "QUOTE_DOUBLE", blockQuote: "literal" },
  { doubleQuotedMinMultiLineLength: 0, defaultStringType: "QUOTE_DOUBLE", simpleKeys: true },
];

const isKept = (value: unknown, options: Options) =>
  JSON.stringify(parse(stringify(value, options), options)) === JSON.stringify(value);

const TEXTS = [...LEAVES, LONG];

const areTextsKept = (options: Options) =>
  isKept(
    [
      TEXTS,
      TEXTS.map((text) => ({ key: text })),
      options.simpleKeys
        ? {}
        : Object.fromEntries(TEXTS.map((text) => [`${text}?`, { [text]: text }])),
    ],
    options,
  );

type Part = 0 | 1 | 2 | 3 | 4;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 4, 4: 0 };

let part: Part = 0;
let isValueRight = true;

export const saveTexts = () => {
  isValueRight = OPTIONS.filter((_options, place) => place % 5 === part).every(areTextsKept);
  part = NEXT[part];
};

export const isValueKept = () => isValueRight;
