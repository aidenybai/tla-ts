import {
  Composer,
  CST,
  Document,
  isMap,
  Lexer,
  Pair,
  parse,
  parseDocument,
  Parser,
  Scalar,
  stringify,
} from "yaml";

const getOutcome = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return error instanceof Error ? error.message.split("\n")[0] : String(error);
  }
};

const show = (value: unknown) =>
  value instanceof Map || value instanceof Set
    ? JSON.stringify([...value])
    : (JSON.stringify(value) ?? "undefined");

const isRowKept = (row: Row) => show(getOutcome(row[0])) === show(row[1]);

type Row = readonly [run: () => unknown, outcome: unknown];

const LEGACY = { version: "1.1" } as const;

const CONTROLS = "\0\v\u001b\u0085\u00a0\u2028\u2029\u0001\u{1F600} \nx";

const getContents = (source: string) => {
  const contents: unknown = parseDocument(source, LEGACY).contents;
  if (!isMap(contents)) throw new Error("no map");
  return contents;
};

const printTagged = (value: unknown, tag: string) =>
  String(new Document(null, LEGACY).createNode(value, { tag }));

const TAGGED: readonly Row[] = [
  [
    () => {
      const letters = getContents("!!set {a, b}");
      letters.add(new Pair("c"));
      letters.set("b", false);
      letters.set("f", true);
      return [letters.get("a"), letters.get("zz"), letters.has("b"), letters.items.length];
    },
    ["a", undefined, false, 3],
  ],
  [
    () => getContents("!!set {a}").set("a", 1),
    "Expected boolean value for set(key, value) in a YAML set, not number",
  ],
  [
    () => {
      const doc = parseDocument("!!set {a}", LEGACY);
      const letters: unknown = doc.contents;
      if (isMap(letters)) letters.items[0].value = new Scalar(1);
      return doc.toString();
    },
    "Set items must all have null values",
  ],
  [
    () =>
      stringify(
        new Set([1, 2]),
        (_key: unknown, value: unknown) => (value === 1 ? 5 : value),
        LEGACY,
      ),
    "!!set\n? 5\n? 2\n",
  ],
  [() => printTagged([["a", 1], { b: 2 }, "c"], "!!pairs"), '[{"a":1},{"b":2},{"c":null}]'],
  [() => printTagged([["a", 1, 2]], "!!pairs"), "Expected [key, value] tuple: a,1,2"],
  [() => printTagged([{ a: 1, b: 2 }], "!!pairs"), "Expected tuple with one key, not 2 keys"],
  [
    () => stringify("a", Object({ defaultStringType: "NOPE" })),
    "Unsupported default string type NOPE",
  ],
  [() => stringify([() => 1]), "Tag not resolved for Function value"],
  [
    () => stringify(1, { schema: "nope" }),
    'Unknown schema "nope"; use one of "core", "failsafe", "json", "yaml-1.1" or define customTags array',
  ],
  [() => parse("a: 1", { schema: "mine", customTags: ["int", "map"] }), { a: 1 }],
  [
    () => Reflect.apply(parse, undefined, ["a", { customTags: ["nope"] }]),
    'Unknown custom tag "nope"; use one of "binary", "bool", "float", "floatExp", "floatNaN", "floatTime", "int", "intHex", "intOct", "intTime", "map", "merge", "null", "omap", "pairs", "seq", "set", "timestamp"',
  ],
];

const PRINTED: readonly Row[] = [
  [
    () => stringify(CONTROLS, { defaultStringType: "QUOTE_DOUBLE" }),
    '"\\0\\v\\e\u0085\u00a0\u2028\u2029\\x01\u{1F600}\\ \\nx"\n',
  ],
  [() => parse(stringify(CONTROLS)) === CONTROLS, true],
  [
    () => stringify(["", "\n", " \n "], { defaultStringType: "BLOCK_LITERAL" }),
    '- |\n\n- |+\n  \n- "\\ \\n "\n',
  ],
  [
    () =>
      (["PLAIN", "QUOTE_DOUBLE", "QUOTE_SINGLE", "BLOCK_LITERAL"] as const).every(
        (defaultStringType) => parse(stringify("a\n---\nb", { defaultStringType })) === "a\n---\nb",
      ),
    true,
  ],
  [
    () => {
      const text = `${'a\\b  "q" '.repeat(12)}\u0001 \u2028 z\n\n  more words that fold  \n`;
      return (["PLAIN", "QUOTE_DOUBLE", "QUOTE_SINGLE", "BLOCK_FOLDED"] as const).every(
        (defaultStringType) =>
          parse(stringify({ text }, { lineWidth: 20, defaultStringType })).text === text,
      );
    },
    true,
  ],
  [
    () => {
      const doc = new Document({ a: 1, b: [1], c: { d: 2 } });
      const root: unknown = doc.contents;
      if (!isMap<Scalar, Scalar>(root)) return "no map";
      const [first, second, third] = root.items;
      first.key.comment = "k";
      second.key.commentBefore = "kb";
      if (second.value) second.value.comment = "vb";
      if (third.value) third.value.commentBefore = "x\ny";
      third.key.spaceBefore = true;
      doc.commentBefore = "top";
      doc.comment = "end\nmore";
      return doc.toString();
    },
    "#top\n\na: #k\n  1\n#kb\nb:\n  - 1\n  #vb\n\nc:\n  #x\n  #y\n  d: 2\n\n#end\n#more\n",
  ],
  [
    () => {
      const doc = new Document({ a: 1 });
      const root: unknown = doc.contents;
      if (isMap<Scalar, Scalar>(root)) root.items[0].key.comment = "k";
      return doc.toString({ simpleKeys: true });
    },
    "With simple keys, key nodes cannot have comments",
  ],
  [() => new Pair("a", 1).toString() + JSON.stringify(new Pair("a", 1)), '{"a":1}{"a":1}'],
  [
    () =>
      stringify(new Map([["a", null]]), { nullStr: "" }) +
      stringify({ a: null }, { simpleKeys: true }),
    "a:\na: null\n",
  ],
  [
    () => {
      const doc = parseDocument("%YAML 1.2\n---\n!!int 1\n...\n");
      return doc.toString() + doc.toString({ directives: false });
    },
    "%YAML 1.2\n---\n!!int 1\n...\n!!int 1\n...\n",
  ],
  [() => new Document(1, { version: "next" }).toString({ directives: true }), "---\n1\n"],
  [() => parseDocument("--- |\n a\n").toString(), "--- |\na\n"],
  [() => parseDocument("[a, {b: c}]").toString({ collectionStyle: "block" }), "- a\n- b: c\n"],
  [
    () => parseDocument("a: &x [1]\nb: *x\n").toString({ verifyAliasOrder: false }),
    "a: &x [ 1 ]\nb: *x\n",
  ],
];

const compose = (tokens: CST.Token[], endOffset: number) =>
  [...new Composer().compose(tokens, true, endOffset)].flatMap((doc) =>
    doc.errors.map((error) => error.message),
  );

const getValue = (source: string) => {
  const doc = [...new Parser().parse(source)][0];
  return doc.type === "document" ? doc.value : undefined;
};

const TOKENS: readonly Row[] = [
  [() => Reflect.apply(Lexer.prototype.lex, new Lexer(), [1]).next(), "source is not a string"],
  [() => compose([{ type: "error", offset: 0, source: "x", message: "bad" }], 0), ['bad: "x"']],
  [
    () => compose([{ type: "doc-end", offset: 0, source: "..." }], 0),
    ["Unexpected doc-end without preceding document"],
  ],
  [
    () => compose([{ type: "directive", offset: 0, source: "%YAML 1.2" }], 9),
    ["Missing directives-end indicator line"],
  ],
  [
    () => {
      const codes: string[] = [];
      const scalar = CST.resolveAsScalar(getValue('"\\q"'), true, (_offset, code) =>
        codes.push(code),
      );
      return [scalar?.value, codes, CST.resolveAsScalar(null)];
    },
    ["\\q", ["BAD_DQ_ESCAPE"], null],
  ],
  [() => CST.resolveAsScalar(getValue('"\\q"')), "Invalid escape sequence \\q"],
  [
    () => {
      const doc = [...new Parser().parse("a:\n  b: c\nd: 'e'\nf: \"g\"\n")][0];
      if (doc.type !== "document" || doc.value?.type !== "block-map") return "no map";
      for (const item of doc.value.items) if (item.value) CST.setScalarValue(item.value, "x");
      return CST.stringify(doc);
    },
    "a:\n  x\nd: 'x'\nf: \"x\"\n",
  ],
  [
    () => {
      const doc = [...new Parser().parse("- [a, {b: c}]\n- d\n- e\n")][0];
      if (doc.type !== "document") return "no document";
      const paths: string[] = [];
      CST.visit(doc, (_item, path) => {
        paths.push(path.map((step) => step.join("")).join("/"));
        if (path.length === 3) return CST.visit.BREAK;
        return () => void paths.push("end");
      });
      return [paths, CST.visit.itemAtPath(doc, [["value", 9]])];
    },
    [["", "value0", "value0/value0", "end", "value0/value1", "value0/value1/value0"], undefined],
  ],
  [
    () => {
      const doc = [...new Parser().parse("a\n")][0];
      return doc.type === "document"
        ? CST.visit.parentCollection(doc, [
            ["value", 0],
            ["value", 1],
          ])
        : "no document";
    },
    "Parent collection not found",
  ],
];

type Part = 0 | 1 | 2;

const NEXT: Readonly<Record<Part, Part>> = { 0: 1, 1: 2, 2: 0 };

let part: Part = 0;
let isRowRight = true;

export const readTable = () => {
  isRowRight = [TAGGED, PRINTED, TOKENS][part].every(isRowKept);
  part = NEXT[part];
};

export const isTableKept = () => isRowRight;
