import {
  parse,
  parseAllDocuments,
  parseDocument,
  YAMLError,
  YAMLParseError,
  YAMLWarning,
  type DocumentOptions,
  type ParseOptions,
  type SchemaOptions,
  type ToJSOptions,
} from "yaml";

interface Options extends DocumentOptions, ParseOptions, SchemaOptions, ToJSOptions {}

type Row = readonly [source: string, json: string, options?: Options];

const ROWS: readonly Row[] = [
  ["", "null"],
  ["a", '"a"'],
  ["a: 1", '{"a":1}'],
  ["- a\n- b", '["a","b"]'],
  ["a:\n- b\n- c\nd: e", '{"a":["b","c"],"d":"e"}'],
  ["a:\n  b:\n    - c: 1\n      d: 2\n    - e", '{"a":{"b":[{"c":1,"d":2},"e"]}}'],
  ["- - a\n  - b\n-\n  - c", '[["a","b"],["c"]]'],
  ["? a\n: b\n? c", '{"a":"b","c":null}'],
  ["? - a\n  - b\n: c", '{"[ a, b ]":"c"}'],
  ["[a, b: c, {d: e, f}, 'g', \"h\",]", '["a",{"b":"c"},{"d":"e","f":null},"g","h"]'],
  ['{a: 1, ? b : 2, "c":3, [d]: 4}', '{"a":1,"b":2,"c":3,"[ d ]":4}'],
  ["[\n  a,\n  b # c\n]", '["a","b"]'],
  ["{}", "{}"],
  ["[]", "[]"],
  ["[? a : b, : c]", '[{"a":"b"},{"":"c"}]'],
  ["a b\n  c\n\n  d", '"a b c\\nd"'],
  ["'a''b\n  c'", '"a\'b c"'],
  ['"a\\tb\\\n  c \\x41\\u00e9\\U0001F600\\"\\/"', '"a\\tbc Aé😀\\"/"'],
  ['"a\n\n  b"', '"a\\nb"'],
  [
    '"\\0\\a\\b\\e\\f\\n\\r\\v\\N\\_\\L\\P\\ "',
    '"\\u0000\\u0007\\b\\u001b\\f\\n\\r\\u000b\u0085\u00a0\u2028\u2029 "',
  ],
  ["|\n  a\n   b\n\n  c\n\n", '"a\\n b\\n\\nc\\n"'],
  ["|-\n  a\n\n", '"a"'],
  ["|+\n  a\n\n", '"a\\n\\n"'],
  [">\n  a\n  b\n\n  c\n   d\n  e\n", '"a b\\nc\\n d\\ne\\n"'],
  ["- |2\n   a\n- >-\n  b\n  c", '[" a\\n","b c"]'],
  ["a: |\r\n  b\r\n  c\r\n", '{"a":"b\\nc\\n"}'],
  ["|\n", '""'],
  ["|+\n\n", '"\\n"'],
  ["[true, True, false, null, ~, NULL]", "[true,true,false,null,null,null]"],
  ["[1, -2, +3, 0o17, 0x1F, 1.5, .5, 1e3, 1.50]", "[1,-2,3,15,31,1.5,0.5,1000,1.5]"],
  ["[.inf, -.inf, .nan]", "[null,null,null]"],
  ["[yes, no, on, 012, 1_000]", '["yes","no","on",12,"1_000"]'],
  [
    "[yes, No, on, off, y, 012, 0b11, 0x1_F, 1_000, 1:30, 1:30.5, 1_0.5]",
    "[true,false,true,false,true,10,3,31,1000,90,90.5,10.5]",
    { version: "1.1" },
  ],
  [
    "[2001-12-14, 2001-12-14t21:59:43.10-05:00, 2001-12-14 21:59:43]",
    '["2001-12-14T00:00:00.000Z","2001-12-15T02:59:43.100Z","2001-12-14T21:59:43.000Z"]',
    { version: "1.1" },
  ],
  ["- &a b\n- *a\n- &c [d]\n- *c", '["b","b",["d"],["d"]]'],
  [
    "- !!str 1\n- !!int '2'\n- !!float '1.0'\n- !!null ''\n- !!bool 'true'\n- !!seq [a]\n- !!map {b: c}",
    '["1",2,1,null,true,["a"],{"b":"c"}]',
  ],
  ["!!set {a, b}", "{}", { version: "1.1" }],
  ["!!omap [a: 1]", "{}", { version: "1.1" }],
  ["!!pairs [a: 1, a: 2]", '[{"a":1},{"a":2}]', { version: "1.1" }],
  ["%YAML 1.2\n---\na", '"a"'],
  ["%YAML 1.1\n---\n[yes, 010]", "[true,8]"],
  ["%TAG !e! tag:yaml.org,2002:\n---\n!e!str 1", '"1"'],
  ["!<tag:yaml.org,2002:str> 1", '"1"'],
  ["--- a\n...\n", '"a"'],
  ["# a\n--- # b\nc # d\n# e", '"c"'],
  ["\uFEFFa: b", '{"a":"b"}'],
  ["a:\n  # b\n  c: d # e\n\n  # f\n  g: h", '{"a":{"c":"d","g":"h"}}'],
  ["&a a: &b b\n*b : c", '{"a":"b","b":"c"}'],
  ["a: 1\na: 2", '{"a":2}', { uniqueKeys: false }],
  ["[1, true, ~]", '["1","true","~"]', { schema: "failsafe" }],
  ['[1, true, null, "a", 1.5]', '[1,true,null,"a",1.5]', { schema: "json" }],
  ["123456789012345678901", "123456789012345680000"],
  ["1: a", '{"1":"a"}'],
  ["a: b:c\nd: http://e/f#g\nh: i#j", '{"a":"b:c","d":"http://e/f#g","h":"i#j"}'],
  ["- -a\n- ?b\n- :c\n- a,b\n- a]b", '["-a","?b",":c","a,b","a]b"]'],
  ["a:   \n  'b'\n", '{"a":"b"}'],
  ["- a:\n    b\n  c: d\n-\n- e", '[{"a":"b","c":"d"},null,"e"]'],
];

const MERGE_ROWS: readonly Row[] = [
  ["a: &x {b: 1}\nc:\n  <<: *x\n  d: 2", '{"a":{"b":1},"c":{"b":1,"d":2}}', { version: "1.1" }],
  [
    "a: &x {b: 1}\ne: &y {b: 2, f: 3}\nc: {<<: [*x, *y], d: 2}",
    '{"a":{"b":1},"e":{"b":2,"f":3},"c":{"b":1,"f":3,"d":2}}',
    { merge: true },
  ],
  ["<<: {a: 1}", '{"<<":{"a":1}}'],
];

type Failure = readonly [
  source: string,
  code: YAMLError["code"],
  line: number,
  col: number,
  options?: Options,
];

const FAILURES: readonly Failure[] = [
  ["a:\n\tb", "TAB_AS_INDENT", 2, 1],
  ["&a *a", "ALIAS_PROPS", 1, 4],
  ["&a &b c", "MULTIPLE_ANCHORS", 1, 4],
  ["!a !b c", "MULTIPLE_TAGS", 1, 4],
  ["a: 1\na: 2", "DUPLICATE_KEY", 2, 1],
  ["a: b: c", "BLOCK_AS_IMPLICIT_KEY", 1, 4],
  ["a: - b", "UNEXPECTED_TOKEN", 1, 4],
  ["[a", "MISSING_CHAR", 1, 3],
  ["[a}", "MISSING_CHAR", 1, 3],
  ['"a', "MISSING_CHAR", 1, 3],
  ["'a", "MISSING_CHAR", 1, 3],
  ['"\\q"', "BAD_DQ_ESCAPE", 1, 2],
  ["a\n---\nb", "MULTIPLE_DOCS", 2, 1],
  ["@a", "BAD_SCALAR_START", 1, 1],
  ["`a", "BAD_SCALAR_START", 1, 1],
  ["%YAML\n---\na", "BAD_DIRECTIVE", 1, 1],
  ["%YAML 1.2\na", "MISSING_CHAR", 2, 1],
  ["[a: b\n c: d]", "MULTILINE_IMPLICIT_KEY", 1, 5],
  ["a: [b\n]c: d", "UNEXPECTED_TOKEN", 2, 2],
  ["a:\n   - b\n  - c", "BLOCK_AS_IMPLICIT_KEY", 3, 1],
  ['"a\nb": c', "MULTILINE_IMPLICIT_KEY", 1, 1],
  ["a: 'b'c", "UNEXPECTED_TOKEN", 1, 7],
  ["a: |x\n b", "UNEXPECTED_TOKEN", 1, 5],
  ["{a: b, , c}", "UNEXPECTED_TOKEN", 1, 8],
  ["- a\nb", "UNEXPECTED_TOKEN", 2, 1],
  ["a: b\n  d: e", "BLOCK_AS_IMPLICIT_KEY", 1, 4],
  ["[a, b]#c", "MISSING_CHAR", 1, 7],
  ["!!set {a: b}", "TAG_RESOLVE_FAILED", 1, 1, { version: "1.1" }],
  ["[\n- a\n]", "BLOCK_IN_FLOW", 2, 1],
  [`? a\n: b\n[${"a, ".repeat(400)}]: c`, "KEY_OVER_1024_CHARS", 3, 1],
  ["a:\nb", "MISSING_CHAR", 2, 1],
  ["a: [\nb]", "BAD_INDENT", 2, 1],
];

const getFailure = (source: string, options?: Options) => {
  try {
    return parse(source, options);
  } catch (error) {
    return error;
  }
};

const isRowRight = (row: Row) =>
  JSON.stringify(parse(row[0], { logLevel: "error", ...row[2] })) === row[1];
const isFailureRight = (row: Failure) => {
  const failure = getFailure(row[0], { logLevel: "error", ...row[4] });
  return (
    failure instanceof YAMLParseError &&
    failure.code === row[1] &&
    failure.linePos?.[0].line === row[2] &&
    failure.linePos[0].col === row[3]
  );
};
const isMergeRight = MERGE_ROWS.every(isRowRight);
type Part = 0 | 1 | 2 | 3;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 0 };

let part: Part = 0;
let isValueRight = isMergeRight;
let isErrorRight = true;

export const readPart = () => {
  isValueRight = ROWS.filter((_row, place) => place % 4 === part).every(isRowRight);
  isErrorRight = FAILURES.filter((_row, place) => place % 4 === part).every(isFailureRight);
  part = NEXT[part];
};

export const isValueKept = () => isValueRight;

export const isErrorKept = () => isErrorRight;
