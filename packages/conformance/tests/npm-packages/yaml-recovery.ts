import {
  CST,
  parseAllDocuments,
  Parser,
  type Document,
  type DocumentOptions,
  type ParseOptions,
  type SchemaOptions,
} from "yaml";

interface Options extends DocumentOptions, ParseOptions, SchemaOptions {}

type Row = readonly [source: string, codes: string, values: string, options?: Options];

const ROWS: readonly Row[] = [
  ["%TAG !e!\n---\na", "BAD_DIRECTIVE", '"a"'],
  ["%TAG !e! a b\n---\na", "BAD_DIRECTIVE", '"a"'],
  ["%YAML 1.3\n---\na", "BAD_DIRECTIVE", '"a"'],
  ["%YAML x\n---\na", "BAD_DIRECTIVE", '"a"'],
  ["%FOO bar # baz \n---\na", "BAD_DIRECTIVE", '"a"'],
  ["%a#b \n---\n", "BAD_DIRECTIVE", "null"],
  ["%YAML 1.1\n---\nyes\n...\n---\nyes", "", "true / true"],
  ["! a", "", '"a"'],
  ["! [a]", "", '["a"]'],
  ["!<!> a", "TAG_RESOLVE_FAILED", '"a"'],
  ["!<a b", "TAG_RESOLVE_FAILED", '"b"'],
  ["!e!f a", "TAG_RESOLVE_FAILED", '"a"'],
  ["!!  a", "TAG_RESOLVE_FAILED,TAG_RESOLVE_FAILED", '"a"'],
  ["!!%zz a", "MISSING_CHAR,BAD_SCALAR_START,TAG_RESOLVE_FAILED,TAG_RESOLVE_FAILED", '"%zz a"'],
  ["!%41b a", "TAG_RESOLVE_FAILED", '"a"'],
  ["!!int a", "TAG_RESOLVE_FAILED", '"a"'],
  ["!!float x", "TAG_RESOLVE_FAILED", '"x"'],
  ["!!bogus {a: 1}", "TAG_RESOLVE_FAILED", '{"a":1}'],
  ["!!map a", "TAG_RESOLVE_FAILED", '"a"'],
  ["!!map [a]", "TAG_RESOLVE_FAILED", '["a"]'],
  ["!!seq {a: 1}", "TAG_RESOLVE_FAILED", '{"a":1}'],
  ["!!str [a]", "TAG_RESOLVE_FAILED", '["a"]'],
  ["!!set [a]", "TAG_RESOLVE_FAILED", '["a"]', { version: "1.1" }],
  ["!!set {a: 1}", "TAG_RESOLVE_FAILED", "{}", { version: "1.1" }],
  ["!!omap {a: 1}", "TAG_RESOLVE_FAILED", '{"a":1}', { version: "1.1" }],
  ["!!pairs {a: 1}", "TAG_RESOLVE_FAILED", '{"a":1}', { version: "1.1" }],
  [
    "!!pairs [a, {b: 1, c: 2}, {}]",
    "TAG_RESOLVE_FAILED",
    '[{"a":null},{"b":1},{"":null}]',
    { version: "1.1" },
  ],
  ["!!pairs\n# x\n- # y\n  a: 1 # z\n", "", '[{"a":1}]', { version: "1.1" }],
  ["!!binary [a]", "TAG_RESOLVE_FAILED", '["a"]', { version: "1.1" }],
  ["!!timestamp x", "TAG_RESOLVE_FAILED", '"x"', { version: "1.1" }],
  ["!!int 12", "", "12", { version: "1.1" }],
  ["&a: b", "BAD_ALIAS", '"b"'],
  [
    "*a: b",
    "UNEXPECTED_TOKEN,BAD_ALIAS",
    "throws Unresolved alias (the anchor must be set before the alias): a:",
  ],
  ["& a", "BAD_ALIAS", '"a"'],
  [
    "* a",
    "BAD_ALIAS,UNEXPECTED_TOKEN",
    "throws Unresolved alias (the anchor must be set before the alias): ",
  ],
  ["a: &b\n- c", "", '{"a":["c"]}'],
  ["&a - b", "MISSING_CHAR,UNEXPECTED_TOKEN", "[null]"],
  ["a: !b\n- c", "TAG_RESOLVE_FAILED", '{"a":["c"]}'],
  ["a: &x !!seq - b", "UNEXPECTED_TOKEN,MISSING_CHAR,TAG_RESOLVE_FAILED", '{"a":"","b":null}'],
  ["&a[b]", "MISSING_CHAR", '["b"]'],
  ["!a[b]", "MISSING_CHAR,TAG_RESOLVE_FAILED", '["b"]'],
  ["{a: &b}", "", '{"a":null}'],
  ["[&a, !!str , &b c]", "", '[null,"","c"]'],
  ["- &a\n  ? b", "", '[{"b":null}]'],
  ["? &a\n  &b c\n: d", "MULTIPLE_ANCHORS", '{"c":"d"}'],
  ["&a ? b", "BAD_PROP_ORDER", '{"b":null}'],
  ["a#b\n#c", "", '"a#b"'],
  ["a #b\n #c\nd", "UNEXPECTED_TOKEN", '"a"'],
  ["a\n# b\n...\n# c\n", "", '"a"'],
  ["[a]#b", "MISSING_CHAR", '["a"]'],
  ["{a: b}#c", "MISSING_CHAR", '{"a":"b"}'],
  ["a: |#b\n  c", "MISSING_CHAR", '{"a":"c\\n"}'],
  ["a: | #b\n  c", "", '{"a":"c\\n"}'],
  ["a: |3x\n   b", "UNEXPECTED_TOKEN", '{"a":"b\\n"}'],
  ["a: |\n    \n  b", "MISSING_CHAR", '{"a":"  \\nb\\n"}'],
  ["a: |\n  b\n c: d", "BAD_INDENT", '{"a":"b\\n","c":"d"}'],
  ["a: |2\n b", "BAD_INDENT,MISSING_CHAR", '{"a":"","b":null}'],
  ["|\na\n b", "", '"a\\n b\\n"'],
  ["- |\na", "UNEXPECTED_TOKEN", '[""]'],
  ["a: |\n  b\n   \n", "", '{"a":"b\\n \\n"}'],
  [">\n\n  a\n\n   b\n  c\r\n  d\n", "", '"\\na\\n\\n b\\nc d\\n"'],
  ["|\r\n  a\r\n\r\n  b", "", '"a\\n\\nb\\n"'],
  ["[a b: c\n]", "", '[{"a b":"c"}]'],
  ["[a\nb: c]", "MULTILINE_IMPLICIT_KEY", '[{"a b":"c"}]'],
  ['["a":b]', "", '[{"a":"b"}]'],
  ["[a, , b]", "UNEXPECTED_TOKEN", '["a","b"]'],
  ["{, a}", "UNEXPECTED_TOKEN", '{"a":null}'],
  ["[a: b c: d]", "BLOCK_IN_FLOW", '[{"a":{"b c":"d"}}]'],
  ["{a b\n: c}", "", '{"a b":"c"}'],
  ['{"a" "b"}', "MISSING_CHAR", '{"a":"b"}'],
  ["[a]]", "UNEXPECTED_TOKEN", '["a"]'],
  ["}", "UNEXPECTED_TOKEN", "null"],
  ["a: ]", "UNEXPECTED_TOKEN", '{"a":null}'],
  ["{a: 1, a: 2}", "DUPLICATE_KEY", '{"a":2}'],
  ["[{a: 1} b]", "UNEXPECTED_TOKEN", '[{"a":1}]'],
  ["{a: # x\n b, # y\n # z\n}", "", '{"a":"b"}'],
  ["[ # x\n # y\n a]", "", '["a"]'],
  ["{? a, ? b: c, : d}", "", '{"a":null,"b":"c","":"d"}'],
  ["[a\n]: b", "MULTILINE_IMPLICIT_KEY", '{"[ a ]":"b"}'],
  ["{a: b}: c\nd: e", "", '{"{ a: b }":"c","d":"e"}'],
  ["[a,\nb]: c", "MULTILINE_IMPLICIT_KEY", '{"[ a, b ]":"c"}'],
  ["[- a]", "MULTILINE_IMPLICIT_KEY,BLOCK_IN_FLOW,MISSING_CHAR", '[{"[  ]":"a"}]'],
  ["[? a]", "", '[{"a":null}]'],
  [`[${"k".repeat(1100)}: v]`, "KEY_OVER_1024_CHARS", `[{"${"k".repeat(1100)}":"v"}]`],
  [`{"${"k".repeat(1100)}": v}`, "", `{"${"k".repeat(1100)}":"v"}`],
  ['"a\\x4"', "BAD_DQ_ESCAPE", '"a\\\\x4\\""'],
  ['"a\\uD800"', "", '"a\\ud800"'],
  ['"a\\UFFFFFFFF"', "BAD_DQ_ESCAPE", '"a\\\\UFFFFFFFF"'],
  ['"a\\\r\n  b"', "", '"ab"'],
  ["'a\r\n\r\n  b'", "", '"a\\nb"'],
  ['"a\n---\nb"', "MISSING_CHAR", '"" / "b\\""'],
  ['"a" b', "UNEXPECTED_TOKEN", '"a"'],
  ["'a' 'b'", "UNEXPECTED_TOKEN", '"a"'],
  ['"a\n\tb \t\n c"', "", '"a b c"'],
  ["\ta", "TAB_AS_INDENT", '"a"'],
  [",a", "BAD_SCALAR_START", '",a"'],
  ["|a", "UNEXPECTED_TOKEN", '""'],
  [">a", "UNEXPECTED_TOKEN", '""'],
  ["\t- a", "TAB_AS_INDENT", '["a"]'],
  ["a:\t- b", "UNEXPECTED_TOKEN,MISSING_CHAR", '{"a":null,"b":null}'],
  ["-\ta: b", "TAB_AS_INDENT", '[{"a":"b"}]'],
  ["a\n\tb", "", '"a b"'],
  ["a: b\n\tc: d", "TAB_AS_INDENT", '{"a":"b","c":"d"}'],
  ["a  \n\n b", "", '"a\\nb"'],
  ["a:\n  - b\n c: d", "BAD_INDENT", '{"a":["b"],"c":"d"}'],
  ["a: b\nc", "MISSING_CHAR", '{"a":"b","c":null}'],
  ["a\nb: c", "MULTILINE_IMPLICIT_KEY", '{"a b":"c"}'],
  ["a: b\n  - c", "", '{"a":"b - c"}'],
  ["- a\n b", "", '["a b"]'],
  ["- a\n - b", "", '["a - b"]'],
  ["  a: b\nc: d", "UNEXPECTED_TOKEN,UNEXPECTED_TOKEN,UNEXPECTED_TOKEN", '{"a":"b"}'],
  ["- a\nb: c", "UNEXPECTED_TOKEN,UNEXPECTED_TOKEN,UNEXPECTED_TOKEN", '["a"]'],
  ["a: 'b'\n  c: d", "BAD_INDENT", '{"a":"b","c":"d"}'],
  ["a: b: c: d", "BLOCK_AS_IMPLICIT_KEY,BLOCK_AS_IMPLICIT_KEY", '{"a":{"b":{"c":"d"}}}'],
  ["? a: b\n: c: d", "", '{"{ a: b }":{"c":"d"}}'],
  ["?\n? a\n:\n: b", "", '{"":null,"a":{"":"b"}}'],
  [": a", "", '{"":"a"}'],
  [": a\n: b", "DUPLICATE_KEY", '{"":"b"}'],
  [": : a", "BLOCK_AS_IMPLICIT_KEY", '{"":{"":"a"}}'],
  ["a :b", "", '"a :b"'],
  ["a: ? b", "BLOCK_AS_IMPLICIT_KEY", '{"a":{"b":null}}'],
  ["? a\n  ? b", "", '{"a ? b":null}'],
  ["- ? a\n  : b\n- : c", "", '[{"a":"b"},{"":"c"}]'],
  ["a:\n  : b", "", '{"a":{"":"b"}}'],
  ["'a' : b\n? 'c' : d", "", '{"a":"b","{ \'c\': d }":null}'],
  [
    "a: - b\n   - c",
    "UNEXPECTED_TOKEN,MULTILINE_IMPLICIT_KEY,MISSING_CHAR",
    '{"a":null,"b - c":null}',
  ],
  ["- a: b\n- - c: d\n    e: f", "", '[{"a":"b"},[{"c":"d","e":"f"}]]'],
  ["a:\n # b\n\n # c\n  - d", "", '{"a":["d"]}'],
  ["a:\n  - b\n  # c\n # d\n# e\nf: g", "", '{"a":["b"],"f":"g"}'],
  ["a:\n  b: c\n   # d\n  # e\nf: g", "", '{"a":{"b":"c"},"f":"g"}'],
  ["- a\n  # b\n# c\n- d", "", '["a","d"]'],
  ["--- a\n--- b\n... # c\n# d", "", '"a" / "b"'],
  ["---\n--- |\n a\n", "", 'null / "a\\n"'],
  ["... a", "UNEXPECTED_TOKEN", "null"],
  ["--- - a", "MISSING_CHAR,UNEXPECTED_TOKEN", "[null]"],
  ["--- a: b", "MISSING_CHAR", '{"a":"b"}'],
  ["---a", "", '"---a"'],
  ["a: ---", "", '{"a":"---"}'],
  ["\uFEFF# a\n\uFEFF---\nb", "", '"b"'],
  [
    "{a: 1}\n{b: 2}",
    "UNEXPECTED_TOKEN,UNEXPECTED_TOKEN,UNEXPECTED_TOKEN,UNEXPECTED_TOKEN,UNEXPECTED_TOKEN",
    '{"a":1}',
  ],
  ["*", "BAD_ALIAS", "throws Unresolved alias (the anchor must be set before the alias): "],
  ["&", "BAD_ALIAS", "null"],
  ["a: *", "BAD_ALIAS", "throws Unresolved alias (the anchor must be set before the alias): "],
  ["{*a : b}", "", "throws Unresolved alias (the anchor must be set before the alias): a"],
  [
    "a: &a 1\nb: *a:",
    "BAD_ALIAS",
    "throws Unresolved alias (the anchor must be set before the alias): a:",
  ],
  ["!a%41 b", "TAG_RESOLVE_FAILED", '"b"'],
  ["yes", "TAG_RESOLVE_FAILED", '"yes"', { compat: "yaml-1.1" }],
  ["[1:30, 010]", "TAG_RESOLVE_FAILED", '["1:30",10]', { compat: "yaml-1.1" }],
  [
    "1: a\n[b]: c\n!!int 2: d",
    "NON_STRING_KEY,NON_STRING_KEY",
    '{"1":"a","2":"d","[ b ]":"c"}',
    { stringKeys: true },
  ],
  ["a: 1\nb: x", "", '{"a":1,"b":"x"}', { stringKeys: true }],
  ["a#b", "", '"a#b"', { strict: false }],
  ["[a,\n]", "", '["a"]', { strict: false }],
  ['"a\nb": c', "MULTILINE_IMPLICIT_KEY", '{"a b":"c"}', { strict: false }],
  ["a: b\nc:", "", '{"a":"b","c":null}', { keepSourceTokens: true }],
  ["[a: b]", "", '[{"a":"b"}]', { keepSourceTokens: true }],
  ["a: [", "BAD_INDENT", '{"a":[]}', { prettyErrors: false }],
  [`"${"x".repeat(90)}\n\\q"`, "BAD_DQ_ESCAPE", `"${"x".repeat(90)} \\\\q"`],
];

const showValue = (doc: Document) => {
  try {
    return JSON.stringify(doc.toJS());
  } catch (error) {
    return `throws ${error instanceof Error ? error.message : String(error)}`;
  }
};

const isRecovered = (row: Row) => {
  const stream = parseAllDocuments(row[0], { logLevel: "error", ...row[3] });
  const docs = [...stream];
  return (
    docs.flatMap((doc) => [...doc.errors, ...doc.warnings].map((issue) => issue.code)).join() ===
      row[1] && docs.map(showValue).join(" / ") === row[2]
  );
};

const isSourceKept = (row: Row) =>
  [...new Parser().parse(row[0])].map((token) => CST.stringify(token)).join("") === row[0];

type Part = 0 | 1 | 2 | 3;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 3, 3: 0 };

let part: Part = 0;
let isRecoveryRight = true;
let isSourceRight = true;

export const recover = () => {
  const rows = ROWS.filter((_row, place) => place % 4 === part);
  isRecoveryRight = rows.every(isRecovered);
  isSourceRight = rows.every(isSourceKept);
  part = NEXT[part];
};

export const isRecoveryKept = () => isRecoveryRight;

export const isBrokenSourceKept = () => isSourceRight;
