import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";

const CSV = `---- MODULE CSV ----
LOCAL INSTANCE Integers
CSVWrite(template, val, file) == TRUE
CSVWriteRecord(record, delim, headers, file) == TRUE
CSVRead(columns, delimiter, file) == TRUE
CSVRecords(file) == CHOOSE n : n \\in Nat
====`;

const runCsv = async (definitions: string, config: string, files: Record<string, string>) => {
  const prints: string[] = [];
  const written = new Map(Object.entries(files));
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC, CSV\n${definitions}\n====`,
    config,
    loadModule: (name) => (name === "CSV" ? CSV : undefined),
    overriddenModules: new Set(["CSV"]),
    onPrint: (text) => prints.push(text),
    readFile: (path) => {
      const text = written.get(path);
      return text === undefined ? undefined : new TextEncoder().encode(text);
    },
    appendFile: (path, text) => written.set(path, (written.get(path) ?? "") + text),
  });
  return {
    printed: [...prints, ...(result.violation ? [result.violation.message] : [])].join("\n"),
    rows: written.get("rows.csv"),
  };
};

const writeRows = async (expression: string) => (await runCsv(`ASSUME ${expression}`, "", {})).rows;

const printCsv = async (expression: string, text = "") =>
  (await runCsv(`ASSUME PrintT(${expression})`, "", { "rows.csv": text })).printed;

describe("check runs CommunityModules' CSV operators in Java when its jar is on the class path, as TLC does", () => {
  it.each([
    ['"%1$s,%2$s", <<1, "b">>', '1,"b"\n'],
    ['"%2$s %<s %s", <<1, 2>>', "2 2 1\n"],
    ['"%5s|%-5s|%.2s", <<1, 2, "abcdef">>', '    1|2    |"a\n'],
    ['"%S %b %B %h %H", <<"ab", 1, 2, "x", "yz">>', '"AB" true TRUE 8e4c 1149BF\n'],
    ['"a%%b%nc%-5%|", <<>>', "a%b\nc%    |\n"],
    ['"%s", <<[b |-> {2, 1}, a |-> <<1, "x">>]>>', '[b |-> {1, 2}, a |-> <<1, "x">>]\n'],
  ])("writes the row CSVWrite(%s)", async (args, expected) => {
    expect(await writeRows(`CSVWrite(${args}, "rows.csv")`)).toBe(expected);
  });

  it.each([
    ['"%d", <<1>>', "d != java.lang.String"],
    ['"%.2f", <<1>>', "f != java.lang.String"],
    ['"%.1d", <<1>>', "1"],
    ['"%s %s", <<1>>', "Format specifier '%s'"],
    ['"%3$s", <<1>>', "Format specifier '%3$s'"],
    ['"%0$s", <<1>>', "Illegal format argument index = 0"],
    ['"%99999999999$s", <<1>>', "Format argument index: (not representable as int)"],
    ['"%99999999999s", <<1>>', "-2147483648"],
    ['"%q", <<1>>', "Conversion = 'q'"],
    ['"%", <<1>>', "Conversion = '%'"],
    ['"%-s", <<1>>', "%-s"],
    ['"%--5s", <<1>>', "Flags = '-'"],
    ['"%#s", <<1>>', "Conversion = s, Flags = #"],
    ['"%05s", <<1>>', "Conversion = s, Flags = 0"],
    ['"%5n", <<1>>', "5"],
    ['"%s", 5', "The argument of CSVWrite should be a sequence, but instead it is:\n5"],
    ["1, <<1>>", "Cannot cast tlc2.value.impl.IntValue to tlc2.value.impl.StringValue"],
  ])("reports the invalid call CSVWrite(%s)", async (args, expected) => {
    const printed = await printCsv(`CSVWrite(${args}, "rows.csv")`);
    expect(printed.endsWith(`\n${expected}`) || printed === expected).toBe(true);
  });

  it("writes a record with and without its header", async () => {
    expect(
      await writeRows(
        'CSVWriteRecord([b |-> 1, a |-> "z"], ";", TRUE, "rows.csv") /\\ CSVWriteRecord([a |-> 1, b |-> 2], ";", FALSE, "rows.csv")',
      ),
    ).toBe('b;a\n1;"z"\n2;1\n');
  });

  it.each([
    [
      'CSVRead(<<"x", "y">>, "#", "rows.csv")',
      "1#a\r\n2#b#c",
      '<<[x |-> "1", y |-> "a"], [x |-> "2", y |-> "b"]>>',
    ],
    ['CSVRead(<<"x", "y">>, "\\t", "rows.csv")', "1\t2\n", '<<[x |-> "1", y |-> "2"]>>'],
    ['CSVRead(<<"x", "y">>, "\\\\|\\\\|", "rows.csv")', "1||2\n", '<<[x |-> "1", y |-> "2"]>>'],
    ['CSVRead(<<"x", "y">>, "|", "rows.csv")', "1|2\n", '<<[x |-> "1", y |-> "|"]>>'],
    ['CSVRead(<<"x">>, "#", "none.csv")', "", "<<>>"],
    ['CSVRecords("rows.csv")', "\n\n1#2\n\n", "4"],
    ['CSVRecords("none.csv")', "", "0"],
  ])("evaluates %s on %j", async (expression, text, expected) => {
    expect(await printCsv(expression, text)).toBe(expected);
  });

  it("reads the empty cells that end a row, where TLC crashes", async () => {
    expect(await printCsv('CSVRead(<<"x", "y">>, "#", "rows.csv")', "1#\n#2\n##\n")).toBe(
      '<<[x |-> "1", y |-> ""], [x |-> "", y |-> "2"], [x |-> "", y |-> ""]>>',
    );
  });

  it("reports the field that a short row doesn't have, where TLC crashes", async () => {
    expect(await printCsv('CSVRead(<<"x", "y">>, "#", "rows.csv")[1].y', "1\n")).toContain(
      'Attempted to select nonexistent field "y" from the record\n[x |-> "1"]',
    );
  });

  it("rejects a delimiter with a regular expression it can't read", async () => {
    await expect(printCsv('CSVRead(<<"x">>, "a{1}", "rows.csv")', "1\n")).rejects.toThrow(
      "CSVRead does not support the regular expression a{1} as a delimiter",
    );
  });

  it("writes a row for each time TLC evaluates an action", async () => {
    const result = await runCsv(
      `VARIABLE x
Init == x = 0
Next == x < 2 /\\ x' = x + 1 /\\ CSVWrite("%s", <<x>>, "rows.csv")
Spec == Init /\\ [][Next]_x /\\ WF_x(Next)
P == <>(x = 2)`,
      "SPECIFICATION Spec\nPROPERTY P\nCHECK_DEADLOCK FALSE",
      {},
    );
    expect(result).toEqual({ printed: "", rows: "0\n0\n0\n0\n1\n1\n1\n1\n" });
  });
});

describe("check runs CommunityModules' CBOR operators each time TLC does", () => {
  it("counts the evaluations of an action in a file", async () => {
    let bytes = new Uint8Array();
    await check({
      source: `---- MODULE M ----
EXTENDS Integers, CBOR
VARIABLE x
ASSUME CBORSerialize("count.cbor", 0)
Init == x = 0
Next == x < 2 /\\ x' = x + 1 /\\ CBORSerialize("count.cbor", CBORDeserialize("count.cbor") + 1)
Spec == Init /\\ [][Next]_x /\\ WF_x(Next)
P == <>(x = 2)
====`,
      config: "SPECIFICATION Spec\nPROPERTY P\nCHECK_DEADLOCK FALSE",
      loadModule: (name) =>
        name === "CBOR"
          ? "---- MODULE CBOR ----\nCBORSerialize(file, value) == TRUE\nCBORDeserialize(file) == 0\n===="
          : undefined,
      overriddenModules: new Set(["CBOR"]),
      readFile: () => bytes,
      writeFile: (_path, content) => {
        bytes = new Uint8Array(Buffer.from(content));
      },
    });
    expect([...bytes]).toEqual([8]);
  });
});
