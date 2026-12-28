import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { getModuleLoader } from "./check-harness";
import { createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const DIRECTORY = "dump-trace-overrides";

const FORMATS = [
  { format: "tlcplain", file: "plain.txt" },
  { format: "tla", file: "tr.tla" },
  { format: "tlcTESpec", file: "te.tla" },
  { format: "tlcaction", file: "ac.tla" },
  { format: "dot", file: "tr.dot" },
];

const readFixture = (name: string) => readFileSync(join(cli.fixtures, DIRECTORY, name), "utf8");

describe("-dumpTrace writes the text formats of CommunityModules' IOUtils in TLC's bytes", () => {
  it("writes each format's file and names it", () => {
    const result = cli.runCliWith(DIRECTORY, [
      "-cp",
      "CommunityModules.jar",
      "tlc2.TLC",
      "-workers",
      "1",
      "-fp",
      "0",
      ...FORMATS.flatMap((dumped) => ["-dumpTrace", dumped.format, dumped.file]),
      "Spec.tla",
    ]);
    const files = FORMATS.map((dumped) => dumped.file);
    expect([
      result.status,
      result.stdout.split("\n").filter((line) => line.startsWith('"CounterExample')),
      files.map(readFixture),
    ]).toEqual([
      11,
      files.map((file) => `"CounterExample written: ${file}"`),
      files.map((file) => readFixture(`expected-${file}`)),
    ]);
  });
});

const OPTIONS = '[format |-> "TXT", charset |-> "UTF-8", openOptions |-> <<"CREATE">>]';

const printOverridden = async (expression: string) => {
  const prints: string[] = [];
  const files = new Map<string, Uint8Array>([["old.txt", new TextEncoder().encode("hello")]]);
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC, IOUtils, GraphViz\nASSUME PrintT(${expression})\n====`,
    config: "",
    loadModule: getModuleLoader(DIRECTORY),
    overriddenModules: new Set(["IOUtils", "GraphViz"]),
    readFile: (path) => files.get(path),
    writeFile: (path, content) =>
      files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content),
    onPrint: (text) => prints.push(text),
  });
  return {
    printed: [...prints, ...(result.violation ? [result.violation.message] : [])].join("\n"),
    files: Object.fromEntries(
      Array.from(files, (entry) => [entry[0], new TextDecoder().decode(entry[1])]),
    ),
  };
};

const createFailure = (cause: string) =>
  `[ exitValue |-> 1,\n  stdout |-> "",\n  stderr |->\n      "Serialize error ${cause}" ]`;

const createJavaError = (method: string, message: string) =>
  `Attempted to apply the operator overridden by the Java method\npublic static ${method},\nbut it produced the following error:\n${message}`;

const TEXT_SERIALIZE =
  "synchronized tlc2.value.impl.Value tlc2.overrides.IOUtils.textSerialize(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)";

describe("IOUtils!Serialize writes TXT as CommunityModules' textSerialize does", () => {
  it.each([
    [`Serialize("h\\n\\"é\\"", "new.txt", ${OPTIONS})`, "new.txt", 'h\n"é"'],
    [
      'Serialize("X", "old.txt", [format |-> "TXT", charset |-> "UTF-8", openOptions |-> <<"WRITE">>])',
      "old.txt",
      "Xello",
    ],
    [
      'Serialize("Y", "old.txt", [format |-> "TXT", charset |-> "UTF-8", openOptions |-> <<"APPEND">>])',
      "old.txt",
      "helloY",
    ],
  ])("writes %s", async (expression, path, content) => {
    const result = await printOverridden(expression);
    expect([result.printed, result.files[path]]).toEqual([
      '[ exitValue |-> 0,\n  stdout |-> "Finish writing to the file with success!",\n  stderr |-> "" ]',
      content,
    ]);
  });

  it.each([
    [
      'Serialize("a", "o", [format |-> "TXT", openOptions |-> <<"FOO">>, charset |-> "UTF-8"])',
      createFailure(
        "writing to the file: java.lang.IllegalArgumentException: No enum constant java.nio.file.StandardOpenOption.FOO",
      ),
    ],
    [
      'Serialize("a", "o", [format |-> "TXT", openOptions |-> <<"FOO">>, charset |-> "nope"])',
      createFailure("writing to the file: java.nio.charset.UnsupportedCharsetException: nope"),
    ],
    [
      'Serialize("a", "o", [format |-> "TXT", openOptions |-> <<"WRITE">>, charset |-> "UTF-8"])',
      createFailure("writing to the file: java.nio.file.NoSuchFileException: o"),
    ],
    [
      `Serialize(1, "o", ${OPTIONS})`,
      createFailure(
        "invalid parameters: java.lang.ClassCastException: class tlc2.value.impl.IntValue cannot be cast to class tlc2.value.impl.StringValue (tlc2.value.impl.IntValue and tlc2.value.impl.StringValue are in unnamed module of loader 'app')",
      ),
    ],
    [
      `Serialize(Head(<<>>), "o", ${OPTIONS})`,
      createFailure(
        "invalid parameters: tlc2.tool.EvalException: Attempted to apply Head to the empty sequence.",
      ),
    ],
    [
      'Serialize("a", "o", [format |-> "TXT"])',
      '[exitValue |-> 1, stdout |-> "", stderr |-> "Serialize error invalid parameters: util.Assert$TLCRuntimeException: Attempted to access nonexistent field \'openOptions\' of record\\n[format |-> \\"TXT\\"]"]',
    ],
  ])("returns the failure of %s", async (expression, expected) => {
    expect((await printOverridden(expression)).printed).toBe(expected);
  });

  it.each([
    [
      'Serialize("a", "o", [format |-> "FOO"])',
      createJavaError(
        TEXT_SERIALIZE,
        "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `exitValue' field:\nInt",
      ),
    ],
    [
      'Serialize("hello", "o", [format |-> "NDJSON"])',
      createJavaError(
        TEXT_SERIALIZE,
        'The first argument of Serialize should be a sequence, but instead it is:\n"hello"',
      ),
    ],
  ])("fails for %s in the override of CommunityModules", async (expression, expected) => {
    expect((await printOverridden(expression)).printed).toBe(expected);
  });
});

const DOT_DI_GRAPH =
  "tlc2.value.impl.Value tlc2.overrides.GraphViz.dotDiGraph(tlc2.value.impl.Value,tlc2.value.impl.OpValue,tlc2.value.impl.OpValue) throws java.lang.Exception";

describe("GraphViz!DotDiGraph draws a graph as CommunityModules' dotDiGraph does", () => {
  it.each([
    ["[node |-> {}, edge |-> {}]", '"digraph MyGraph {}"'],
    ["[node |-> {1}, edge |-> {}]", '"digraph MyGraph {-686636423115914061[label=\\"1\\"];}"'],
    [
      "3",
      createJavaError(
        DOT_DI_GRAPH,
        "An DiGraph must be a record. Value given is of type: tlc2.value.impl.IntValue",
      ),
    ],
    [
      "[node |-> {1}]",
      createJavaError(
        DOT_DI_GRAPH,
        'Cannot invoke "tlc2.value.impl.Value.toSetEnum()" because the return value of "tlc2.value.impl.RecordValue.select(tlc2.value.impl.Value)" is null',
      ),
    ],
    [
      "[node |-> 3, edge |-> {}]",
      createJavaError(
        DOT_DI_GRAPH,
        'Cannot invoke "tlc2.value.impl.Value.normalize()" because the return value of "tlc2.value.impl.Value.toSetEnum()" is null',
      ),
    ],
    [
      "[node |-> {1}, edge |-> {3}]",
      createJavaError(DOT_DI_GRAPH, 'Cannot read field "elems" because "<local9>" is null'),
    ],
    [
      "[node |-> {1}, edge |-> {<<3>>}]",
      createJavaError(DOT_DI_GRAPH, "Index 1 out of bounds for length 1"),
    ],
  ])("draws %s", async (graph, expected) => {
    const expression = `DotDiGraph(${graph}, LAMBDA n : ToString(n), LAMBDA e : ToString(e))`;
    expect((await printOverridden(expression)).printed).toBe(expected);
  });

  it("labels edges with the value that the label operator returns", async () => {
    const result = await printOverridden(
      'DotDiGraph([node |-> {<<1, "x">>, <<2, "y">>}, edge |-> {<<<<1, "x">>, <<2, "y">>>>}], LAMBDA n : n[2], LAMBDA e : e)',
    );
    expect(result.printed).toBe(
      String.raw`"digraph MyGraph {1302337054765271241[label=\"x\"];-4242262695534930560[label=\"y\"];1302337054765271241->-4242262695534930560[label=<<<<1, \"x\">>, <<2, \"y\">>>>];}"`,
    );
  });
});
