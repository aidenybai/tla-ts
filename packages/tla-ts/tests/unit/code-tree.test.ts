import { CODE_KINDS } from "../../src/lazy-body";
import { describe, expect, it } from "vite-plus/test";
import type { Definition } from "../../src/ast";
import { isNarrowCode } from "../../src/dependencies";
import { tokenize } from "../../src/lexer";
import { parenthesizedRanges, parseModule } from "../../src/parser";
import { getParsedTexts } from "../../src/tlc/order";
import {
  afterBlankLine,
  apply,
  boundIn,
  caseOf,
  type CodeNode,
  CodeStore,
  codeUnits,
  defineOperator,
  except,
  exceptAt,
  functionOf,
  getCodeStore,
  getDefinitionName,
  ifThen,
  installCodeStore,
  letIn,
  numeral,
  onLine,
  parenthesized,
  pathTo,
  recordOf,
  setOf,
  StoredShapes,
  string,
  subscript,
  tuple,
  walkStoredCode,
  withInnerLines,
} from "../../src/typescript/spec/code-store";
import {
  type CodeDefinition,
  getStoredCodeLength,
  layOutModule,
  layOutStoredModule,
  materializeDefinition,
  printCode,
  printCodeDefinition,
} from "../../src/typescript/spec/code-tree";
import { compactCode } from "../../src/typescript/spec/compile";
import { getPatchedUnits, getPatches, joinInHalves } from "../../src/typescript/spec/units";

const POSITIONS = new Set([
  "location",
  "head",
  "bodyRange",
  "argumentsRange",
  "argumentRanges",
  "prefixEnds",
  "ranges",
  "tupleRange",
  "range",
]);

const getTree = (definition: CodeNode) => materializeDefinition(getCodeStore(), definition);
const printStored = (definition: CodeNode) => printCodeDefinition(getTree(definition));

const printCompacted = (definitions: CodeDefinition[]) =>
  compactCode(definitions, { isRowsMoved: false }).map((item) =>
    item.definition.code === undefined ? item.definition.text : printStored(item.definition.code),
  );

const getSyntax = (definition: Definition) =>
  JSON.parse(JSON.stringify(definition, (key, value) => (POSITIONS.has(key) ? undefined : value)));

const parseDefinition = (text: string) =>
  parseModule(`---- MODULE M ----\n${text}\n====`).definitions[0];

const getSourceUnits = () => {
  const getPosition = () =>
    apply("+", [subscript("t", [numeral(2)]), apply("-", ["i", numeral(1)])]);
  return defineOperator(
    "SourceUnits",
    ["t"],
    onLine(
      withInnerLines(
        letIn(
          [
            defineOperator("u", [], apply("StringUnits", [subscript("Texts", ["t"])])),
            onLine(
              defineOperator("p", [], subscript("Patches", [subscript("t", [numeral(1)])])),
              6,
            ),
          ],
          functionOf(
            [boundIn("i", apply("DOMAIN", ["u"]))],
            ifThen(
              apply("\\in", [getPosition(), apply("DOMAIN", ["p"])]),
              subscript("p", [getPosition()]),
              subscript("u", ["i"]),
            ),
          ),
        ),
        2,
      ),
      2,
    ),
  );
};

describe("the syntax trees of a program's code", () => {
  // A check reads none of the stored code's literals again, where they're all TLC's integers.
  it("finds a number that TLC rejects among the stored code's", () => {
    const store = new CodeStore();
    const addNumber = (text: string) => store.add(CODE_KINDS.Number, 0, store.getTextId(text), []);
    addNumber("0");
    addNumber(String(2 ** 31 - 1));
    expect(store.isEveryNumberTlc()).toBe(true);
    addNumber(String(2 ** 31));
    expect(store.isEveryNumberTlc()).toBe(false);
  });

  it("prints a text's units as a string with its patches", () => {
    expect(printCode(getPatchedUnits('aĀb"\n'))).toBe(
      'LET u == StringUnits("a?b\\"\\n") p == (2 :> 256) IN [i \\in DOMAIN u |-> IF i \\in DOMAIN p THEN p[i] ELSE u[i]]',
    );
    expect(printCode(getPatchedUnits("plain"))).toBe('StringUnits("plain")');
  });

  it("prints patches joined in halves", () => {
    expect(
      printCode(
        getPatches([
          [1, 10],
          [2, 20],
          [3, 30],
        ]),
      ),
    ).toBe("((1 :> 10) @@ ((2 :> 20) @@ (3 :> 30)))");
    expect(printCode(getPatches([]))).toBe("<<>>");
  });

  it("joins no items into nothing", () => {
    expect(joinInHalves([], (left: string, right: string) => `(${left} @@ ${right})`)).toBe(
      undefined,
    );
    expect(joinInHalves(["a"], (left, right) => `(${left} @@ ${right})`)).toBe("a");
  });

  it("prints a line of nothing but spaces before a node", () => {
    expect(
      printStored(defineOperator("Declarations", ["s"], onLine(afterBlankLine("s", 2), 2))),
    ).toBe("Declarations(s) ==\n  \n  s");
  });

  it("prints the lines that a definition's nodes start", () => {
    expect(printStored(getSourceUnits())).toBe(
      [
        "SourceUnits(t) ==",
        "  LET u == StringUnits(Texts[t])",
        "      p == Patches[t[1]]",
        "  IN [i \\in DOMAIN u |-> IF t[2] + i - 1 \\in DOMAIN p THEN p[t[2] + i - 1] ELSE u[i]]",
      ].join("\n"),
    );
  });

  it.each([
    ["a units definition", defineOperator("Units1", [], getPatchedUnits("aĀāb"))],
    ["a definition on lines", getSourceUnits()],
    [
      "a negative number",
      defineOperator("Limit", ["file"], tuple([numeral(-1), string("x"), apply("Val", ["r.s"])])),
    ],
    [
      "a parenthesized difference",
      defineOperator(
        "D",
        [],
        apply("-", [numeral(1), parenthesized(apply("-", [numeral(2), numeral(3)]))]),
      ),
    ],
  ])("parses what it prints of %s as the same tree", (_value, definition) => {
    expect(getSyntax(parseDefinition(printStored(definition)))).toEqual(
      getSyntax(getTree(definition)),
    );
  });

  it("parses a difference that it prints without its parentheses as another tree", () => {
    const definition = defineOperator(
      "D",
      [],
      apply("-", [numeral(1), apply("-", [numeral(2), numeral(3)])]),
    );
    expect(printStored(definition)).toBe("D == 1 - 2 - 3");
    expect(getSyntax(parseDefinition(printStored(definition)))).not.toEqual(
      getSyntax(getTree(definition)),
    );
  });
});

const getPlacedSyntax = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    const plain: object =
      "toJSON" in item && typeof item.toJSON === "function" ? item.toJSON() : item;
    return Object.fromEntries(
      Object.entries(plain).sort((left, right) => (left[0] < right[0] ? -1 : 1)),
    );
  });

const getModuleParts = () => [
  "---- MODULE Code ----",
  "EXTENDS Naturals",
  "RECURSIVE Units1(_)",
  getSourceUnits(),
  defineOperator(
    "Units1",
    ["x"],
    letIn(
      [defineOperator("r", [], apply("F", ["x.s", numeral(-1)]))],
      ifThen(
        apply("IsAbrupt", ["r"]),
        "r",
        onLine(
          except("x", [
            [[pathTo("a"), pathTo([numeral(1)])], apply("\\cup", [exceptAt(), setOf([])])],
            [[pathTo("b")], recordOf([["c", string('d"e')]])],
          ]),
          2,
        ),
      ),
    ),
  ),
  "Text == <<1, 2>>",
  defineOperator("Name", [], apply("Str", [codeUnits("\u00e9\ud800a")])),
  defineOperator(
    "Numbers",
    [],
    tuple([
      tuple([numeral(1), onLine(numeral(2), 4)]),
      tuple([numeral(70000), numeral(1)]),
      codeUnits(""),
    ]),
  ),
  defineOperator("Declarations", ["s"], onLine(afterBlankLine("s", 2), 2)),
  defineOperator(
    "Dispatch",
    ["id"],
    parenthesized(
      withInnerLines(caseOf([[apply("=", ["id", numeral(1)]), string("one")]], "Empty"), 4),
    ),
  ),
  "====",
  "",
];

describe("the layout of a program's code", () => {
  it("records a quoted string once whether text or a stored definition uses it first", () => {
    installCodeStore();
    const laidOut = layOutStoredModule("Code", [
      "---- MODULE Code ----",
      defineOperator("Quoted", [], tuple([string('"error"'), string('"String"')])),
      'Before == "error"',
      defineOperator("Both", [], tuple([string("error"), string("String")])),
      'After == "String"',
      "====",
    ]);
    const tokens = tokenize(laidOut.getText());
    expect(laidOut.texts.parsed).toEqual([...new Set(getParsedTexts(tokens))]);
  });

  it("places each node where the parser reads it in the text it prints as", () => {
    const parts = getModuleParts();
    const laidOut = layOutStoredModule("Code", parts);
    const text = laidOut.getText();
    expect(text).toBe(
      parts.map((part) => (typeof part === "string" ? part : printStored(part))).join("\n"),
    );
    const tokens = tokenize(text);
    const parsed = parseModule(text);
    expect(getPlacedSyntax(laidOut.module)).toBe(getPlacedSyntax(parsed));
    expect(laidOut.texts).toEqual({
      parsed: [...new Set(getParsedTexts(tokens))],
      strings: [
        ...new Set(tokens.flatMap((token) => (token.kind === "String" ? [token.text] : []))),
      ],
    });
    const getParenthesized = (definitions: Definition[]) => {
      const body = definitions.find((definition) => definition.name === "Dispatch")?.body;
      return getPlacedSyntax(body === undefined ? undefined : parenthesizedRanges.get(body));
    };
    expect(getParenthesized(laidOut.module.definitions)).toContain("start");
    expect(getParenthesized(laidOut.module.definitions)).toBe(getParenthesized(parsed.definitions));
  });

  it("gives each node the properties that the parser gives it, in its order", () => {
    const parts = getModuleParts();
    const laidOut = layOutStoredModule("Code", parts);
    const text = laidOut.getText();
    // Each object's keys in order, with the shape of each value, as V8 gives objects their maps.
    const getShape = (value: unknown): unknown =>
      value === null || typeof value !== "object"
        ? typeof value
        : Array.isArray(value)
          ? value.map(getShape)
          : Object.entries(value).map((entry) => [entry[0], getShape(entry[1])]);
    expect(getShape(laidOut.module.units)).toEqual(getShape(parseModule(text).units));
  });

  it("measures each definition's text as it prints it", () => {
    const definitions = getModuleParts().filter((part) => typeof part !== "string");
    expect(definitions.map(getStoredCodeLength)).toEqual(
      definitions.map((definition) => printStored(definition).length),
    );
  });

  it("measures the module's text without printing it", () => {
    const laidOut = layOutStoredModule("Code", getModuleParts());
    expect(laidOut.length).toBe(laidOut.getText().length);
  });

  it("lays out stored code as it lays out the code's syntax trees", () => {
    const parts = getModuleParts();
    const stored = layOutStoredModule("Code", parts);
    const trees = layOutModule(
      "Code",
      parts.map((part) => (typeof part === "string" ? part : getTree(part))),
    );
    expect(getPlacedSyntax(stored.module)).toBe(getPlacedSyntax(trees.module));
    expect(stored.texts).toEqual(trees.texts);
    expect(stored.getText()).toBe(trees.getText());
    const getParenthesized = (definitions: Definition[]) =>
      definitions.map((definition) =>
        getPlacedSyntax(
          definition.kind === "Operator" ? parenthesizedRanges.get(definition.body) : undefined,
        ),
      );
    expect(getParenthesized(stored.module.definitions)).toEqual(
      getParenthesized(trees.module.definitions),
    );
  });

  it("gives definitions that print the same text after their names the same shape", () => {
    const store = getCodeStore();
    const shapes = new StoredShapes();
    const getShape = (definition: CodeNode) => {
      const start = shapes.length;
      shapes.addHead(store, definition);
      walkStoredCode(store, store.getOperand(definition, store.counts[definition] - 1), (node) => {
        shapes.addNode(store, node);
        return node;
      });
      return Array.from(shapes.items.subarray(start, shapes.length));
    };
    const renamed = getSourceUnits();
    store.names[renamed] = store.getTextId("Renamed");
    expect(getDefinitionName(renamed)).toBe("Renamed");
    const indented = defineOperator("SourceUnits", ["t"], onLine(apply("StringUnits", ["t"]), 4));
    expect(getShape(renamed)).toEqual(getShape(getSourceUnits()));
    expect(getShape(indented)).not.toEqual(
      getShape(defineOperator("SourceUnits", ["t"], onLine(apply("StringUnits", ["t"]), 2))),
    );
    expect(getShape(defineOperator("D", ["x"], apply("F", ["x"])))).not.toEqual(
      getShape(defineOperator("D", ["x"], apply("F", [string("x")]))),
    );
  });

  it("keeps a tuple of code units in one row", () => {
    const store = installCodeStore();
    const units = codeUnits("\u00e9\ud800a");
    expect(store.size).toBe(1);
    const numbers = tuple([numeral(233), numeral(0xd800), numeral(97)]);
    expect([store.kinds[numbers], store.getName(numbers)]).toEqual([
      CODE_KINDS.Units,
      store.getName(units),
    ]);
    expect(printCode(units)).toBe("<<233, 55296, 97>>");
    expect(store.kinds[tuple([numeral(1), onLine(numeral(2), 4)])]).toBe(CODE_KINDS.Tuple);
    expect(store.kinds[tuple([numeral(70000)])]).toBe(CODE_KINDS.Tuple);
  });

  it("keeps a decimal in a compacted tuple for TLC to reject", () => {
    installCodeStore();
    const code = defineOperator("Position", [], tuple([65, 66.5, 67, 68].map(numeral)));
    const text = printCompacted([{ name: "Position", arity: 0, code }]);
    expect(text.join("\n")).toContain("<<65, 66.5, 67, 68>>");
  });

  it("inlines a short tuple used once in a tree even when source text names it", () => {
    for (const isTextFirst of [true, false]) {
      installCodeStore();
      const source = { name: "Raw", arity: 0, text: "Raw == <<65>>" };
      const code = defineOperator("Use", [], apply("F", [codeUnits("A")]));
      const tree = { name: "Use", arity: 0, code };
      const text = printCompacted(isTextFirst ? [source, tree] : [tree, source]);
      expect(text).toEqual([
        'Units1 == StringUnits("A")',
        ...(isTextFirst
          ? ["Raw == Units1", "Use == F(<<65>>)"]
          : ["Use == F(<<65>>)", "Raw == Units1"]),
      ]);
    }
  });

  it("counts both references to the same short tuple", () => {
    installCodeStore();
    const units = codeUnits("A");
    const code = defineOperator("Use", [], apply("F", [units, units]));
    expect(printCompacted([{ name: "Use", arity: 0, code }])).toEqual([
      'Units1 == StringUnits("A")',
      "Use == F(Units1, Units1)",
    ]);
  });

  it("starts a new run where code points take two UTF-16 units", () => {
    installCodeStore();
    const text = Array.from({ length: 4096 }, (_value, index) =>
      String.fromCodePoint(65534 + index),
    ).join("");
    const code = defineOperator("Use", [], apply("F", [codeUnits(text)]));
    expect(printCompacted([{ name: "Use", arity: 0, code }])).toEqual([
      "Units1 == CodeUnitsOfRuns(<<65534, 65536>>, <<2, 8190>>)",
      "Use == F(Units1)",
    ]);
  });

  it("places a node of a tree at another line than its text puts it", () => {
    const parts = getModuleParts();
    const laidOut = layOutStoredModule("Code", parts);
    const text = parts
      .map((part) => (typeof part === "string" ? part : printStored(part).replaceAll("\n", " ")))
      .join("\n");
    expect(getPlacedSyntax(laidOut.module)).not.toBe(getPlacedSyntax(parseModule(text)));
  });
});

describe("the search for strings that TLC fingerprints by their low bytes", () => {
  const isNarrow = (createBody: () => CodeNode | string) => {
    const store = installCodeStore();
    defineOperator("Value", [], createBody());
    return isNarrowCode(store);
  };

  it("finds a character above U+00FF in a nested string", () => {
    expect(isNarrow(() => tuple([string("a"), setOf([string("\u2192")])]))).toBe(false);
  });

  it("finds an operator that reads strings from a file", () => {
    expect(isNarrow(() => tuple([apply("JsonDeserialize", [string("a.json")])]))).toBe(false);
  });

  it("passes over Latin-1 strings and code units", () => {
    expect(
      isNarrow(() => tuple([string("\u00ff"), codeUnits("\u2192"), apply("Len", ["a"])])),
    ).toBe(true);
  });
});
