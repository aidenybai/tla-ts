import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { formatCallStackLines, formatFingerprintLines } from "./check-harness";

const IO_UTILS = `---- MODULE IOUtils ----
LOCAL INSTANCE Integers
IOSerialize(val, absoluteFilename, compress) == TRUE
IODeserialize(absoluteFilename, compressed) == CHOOSE val : TRUE
Serialize(value, dest, options) ==
  CHOOSE r \\in [exitValue : Int, stdout : STRING, stderr : STRING] : TRUE
Deserialize(src, options) ==
  CHOOSE val : TRUE
====`;

const TEXT_OPTIONS = '[format |-> "TXT", charset |-> "UTF-8", openOptions |-> <<>>]';

const runIo = async (definitions: string, config: string, files: Record<string, Uint8Array>) => {
  const prints: string[] = [];
  const written = new Map(Object.entries(files));
  const result = await check({
    source: `---- MODULE M ----
EXTENDS Integers, Sequences, TLC, IOUtils
RECURSIVE Overflow(_)
Overflow(n) == <<Overflow(n)>>
Text == ${TEXT_OPTIONS}
${definitions}
====`,
    config,
    loadModule: (name) => (name === "IOUtils" ? IO_UTILS : undefined),
    overriddenModules: new Set(["IOUtils"]),
    onPrint: (text) => prints.push(text),
    readFile: (path) => written.get(path),
    writeFile: (path, content) =>
      written.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content),
  });
  return {
    result,
    written,
    printed: [...prints, ...(result.violation ? [result.violation.message] : [])].join("\n"),
  };
};

const printIo = async (expression: string, files: Record<string, Uint8Array> = {}) =>
  (await runIo(`ASSUME PrintT(${expression})`, "", files)).printed;

const getStderr = async (expression: string, files: Record<string, Uint8Array> = {}) =>
  (await runIo(`ASSUME Print((${expression}).stderr, TRUE)`, "", files)).printed;

const toBytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replaceAll(" ", ""), "hex"));

const SEVEN = toBytes("01 00000007");

describe("check runs CommunityModules' IOUtils file operators in Java when its jar is on the class path, as TLC does", () => {
  it.each(["FALSE", "TRUE"])("reads back what it wrote with compress %s", async (compress) => {
    const value =
      '<<TRUE, -5, "abc", {3, 1}, 1..3, [b |-> 1, a |-> "z"], [i \\in {5, 2} |-> {i}], [i \\in 2..3 |-> i], {}>>';
    expect(
      await printIo(
        `IOSerialize(${value}, "value.vos", ${compress}) /\\ IODeserialize("value.vos", ${compress}) = ${value}`,
      ),
    ).toBe("TRUE");
  });

  it.each([
    ["7", SEVEN],
    ["{1, 2, 3}", toBytes("05 fffffffd 01 00000003 01 00000001 01 00000002")],
    ["(1 :> 2 @@ 5 :> 6)", toBytes("09 0002 02 01 00000001 01 00000002 01 00000005 01 00000006")],
    ["<<2, 4>>", toBytes("09 0002 00 00000001 00000002 01 00000002 01 00000004")],
    ["{}", toBytes("17 00000003 00000001")],
  ])("reads the value %s that TLC wrote", async (value, bytes) => {
    expect(await printIo('IODeserialize("value.vos", FALSE)', { "value.vos": bytes })).toBe(value);
  });

  it("reads back numbers and a string that take more than 8 KB each", async () => {
    const value = `<<[index \\in 1..3000 |-> -index], "${"long".repeat(10_000)}">>`;
    expect(
      await printIo(
        `IOSerialize(${value}, "value.vos", FALSE) /\\ IODeserialize("value.vos", FALSE) = ${value}`,
      ),
    ).toBe("TRUE");
  });

  it("marks a set and a function as unsorted, because TLC may sort their strings another way in its next run", async () => {
    const written = (
      await runIo(
        'ASSUME IOSerialize({1, 2}, "set.vos", FALSE) /\\ IOSerialize(1 :> 2 @@ 5 :> 6, "function.vos", FALSE)',
        "",
        {},
      )
    ).written;
    expect(written.get("set.vos")).toEqual(toBytes("05 fffffffe 01 00000001 01 00000002"));
    expect(written.get("function.vos")).toEqual(
      toBytes("09 0002 02 01 00000001 01 00000002 01 00000005 01 00000006"),
    );
  });

  it.each([
    ['IODeserialize("none", FALSE)', "none (No such file or directory)"],
    ['IODeserialize("seven", TRUE)', "Not in GZIP format"],
    ['IODeserialize("zipped", FALSE)', "ValueInputStream: Can not unpickle a value of kind 31"],
    ["IODeserialize(1, 2)", "Cannot cast tlc2.value.impl.IntValue to tlc2.value.impl.BoolValue"],
    [
      "IODeserialize(1, TRUE)",
      "Cannot cast tlc2.value.impl.IntValue to tlc2.value.impl.StringValue",
    ],
    ['IOSerialize(Nat, "o", FALSE)', "ValueOutputStream: Can not pickle the value\nNat"],
    [
      'IOSerialize(<<Seq({1})>>, "o", TRUE)',
      "ValueOutputStream: Can not pickle the value\nSeq({1})",
    ],
  ])("reports the failure of %s", async (expression, message) => {
    const printed = await printIo(expression, { seven: SEVEN, zipped: gzipSync(SEVEN) });
    expect(printed.endsWith(`\n${message}`)).toBe(true);
  });

  it("says that a file is cut short, where TLC prints the stack trace of an EOFException", async () => {
    expect(await printIo('IODeserialize("cut", FALSE)', { cut: SEVEN.slice(0, 3) })).toContain(
      "The file cut is cut short.",
    );
  });

  it("leaves the file as it was when it can't write the value, where TLC cuts the file short", async () => {
    const written = (await runIo('ASSUME IOSerialize(<<Nat>>, "o", FALSE)', "", { o: SEVEN }))
      .written;
    expect(written.get("o")).toEqual(SEVEN);
  });

  it("rejects a string its file format can't hold, where TLC writes another string", async () => {
    await expect(printIo('IOSerialize("\u{1d538}", "o", FALSE)')).rejects.toThrow(
      'IOUtils!IOSerialize does not support the characters of "\u{1d538}"',
    );
  });

  it("reads a text file", async () => {
    const files = { "in.txt": new TextEncoder().encode('é\u{1d538}\r\n"') };
    expect(await printIo('Deserialize("in.txt", Text)', files)).toBe(
      '[exitValue |-> 0, stdout |-> "é\u{1d538}\\r\\n\\"", stderr |-> ""]',
    );
  });

  it.each([
    ['"none", Text', "reading from the file: java.nio.file.NoSuchFileException: none"],
    [
      '"none", [Text EXCEPT !.charset = "nope"]',
      "reading from the file: java.nio.charset.UnsupportedCharsetException: nope",
    ],
    [
      '"none", [format |-> "TXT"]',
      `invalid parameters: util.Assert$TLCRuntimeException: Attempted to access nonexistent field 'charset' of record\\n[format |-> \\"TXT\\"]`,
    ],
    ["Overflow(0), Text", "invalid parameters: java.lang.StackOverflowError"],
    ['"none", Overflow(0)', "invalid parameters: java.lang.StackOverflowError"],
  ])("gives the failure of Deserialize(%s) in a record", async (args, message) => {
    expect(await getStderr(`Deserialize(${args})`)).toBe(`"Deserialize error ${message}"  TRUE`);
  });

  it.each([
    ["61 ff 62", 1],
    ["e2 82", 1],
    ["e2 82 61", 3],
    ["f0 9f 98 61", 4],
    ["c3 28", 1],
    ["61 e0 80", 2],
    ["e2 41", 2],
    ["ed a0 80", 3],
    ["f4 90 80 80", 4],
  ])("gives the length Java reports for the malformed text %s", async (hex, length) => {
    expect(await getStderr('Deserialize("bad", Text)', { bad: toBytes(hex) })).toContain(
      `java.nio.charset.MalformedInputException: Input length = ${length}"`,
    );
  });

  it.each(['Overflow(0), "o"', '"a", Overflow(0)'])(
    "gives the stack overflow of Serialize(%s, Text) in a record",
    async (args) => {
      expect(await getStderr(`Serialize(${args}, Text)`)).toBe(
        '"Serialize error invalid parameters: java.lang.StackOverflowError"  TRUE',
      );
    },
  );

  it("evaluates the definition of Deserialize for another format", async () => {
    expect(await printIo('Deserialize("in.txt", [format |-> "NDJSON"])')).toContain(
      "TLC attempted to evaluate an unbounded CHOOSE.",
    );
  });

  it.each([
    ["a liveness violation", "PROPERTY Live", "000011112222333344441234"],
    ["a violation under a VIEW", "INVARIANT Inv\nVIEW View", "0123123123"],
  ])("writes to a file as often as TLC while it rebuilds %s", async (_name, checked, expected) => {
    const written = (
      await runIo(
        `VARIABLE x
Init == x \\in 0..1
Next == x < 5 /\\ x' = x + 1 /\\
  Serialize(ToString(x), "o", [Text EXCEPT !.openOptions = <<"CREATE", "APPEND">>]).exitValue = 0
Spec == Init /\\ [][Next]_x /\\ WF_x(Next)
View == <<x>>
Inv == x < 4
Live == <>(x = 9)`,
        `SPECIFICATION Spec\n${checked}\nCHECK_DEADLOCK FALSE`,
        {},
      )
    ).written;
    expect(new TextDecoder().decode(written.get("o"))).toBe(expected);
  });

  it("reads a file again in each state", async () => {
    const result = (
      await runIo(
        `VARIABLE x
Init == x = 0
Next == x < 3 /\\ x' = x + 1
Inv == IOSerialize(x, "state", FALSE) /\\ IODeserialize("state", FALSE) = x`,
        "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        {},
      )
    ).result;
    expect(result.violation).toBeUndefined();
    expect(result.distinctStates).toBe(4);
  });

  it("reports the call stack of the invariant after Serialize swallows an error from its value", async () => {
    const run = await runIo(
      'VARIABLE x\nInit == x = 0\nNext == x\' = x\nInv == Serialize(ToString([i \\in {3, 1} |-> 1 \\div 0]), "o", Text) /\\ TRUE',
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      {},
    );
    expect([formatFingerprintLines(run.result), formatCallStackLines(run.result)]).toEqual([
      undefined,
      [
        "Line 7, column 9 to line 7, column 13 in M",
        "Line 9, column 8 to line 9, column 74 in M",
        "Line 9, column 8 to line 9, column 66 in M",
        "Line 9, column 18 to line 9, column 54 in M",
        "Line 9, column 27 to line 9, column 53 in M",
        "Line 9, column 45 to line 9, column 52 in M",
      ],
    ]);
  });
});
