import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { formatCoverage } from "./check-harness";

const MODULES: Record<string, string> = {
  CSV: "---- MODULE CSV ----\nCSVWriteRecord(record, delim, headers, file) == TRUE\n====",
  CBOR: "---- MODULE CBOR ----\nToCBOR(value) == <<>>\n====",
};

const checkInitially = async (module: string, predicate: string) => {
  const written = new Map<string, string | Uint8Array>();
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC, ${module}\nVARIABLE x\nInit == x = 0 /\\ ${predicate}\nNext == x' = x\n====`,
    config: "INIT Init\nNEXT Next",
    coverage: 1,
    loadModule: (name) => MODULES[name],
    overriddenModules: new Set(Object.keys(MODULES)),
    writeFile: (path, content) => written.set(path, content),
    appendFile: () => undefined,
    makeDirectory: () => undefined,
  });
  return { lines: formatCoverage(result)?.[0], written };
};

describe("check counts the evaluations of CommunityModules' conversions as TLC does", () => {
  it.each([
    [
      "Json",
      'ToJson([i \\in {"b", "a"} |-> SUBSET {x}]) # ""',
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 63 of module M: 1",
        "|line 4, col 18 to line 4, col 58 of module M: 1",
        "||line 4, col 25 to line 4, col 57 of module M: 1:2",
        "|||line 4, col 47 to line 4, col 56 of module M: 2:4",
        "||||line 4, col 54 to line 4, col 56 of module M: 2",
        "|||line 4, col 32 to line 4, col 41 of module M: 1:3",
      ],
    ],
    [
      "Json",
      'JsonSerialize("o", [i \\in {"b", "a"} |-> x])',
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 61 of module M: 1",
        "|line 4, col 37 to line 4, col 60 of module M: 1:4",
        "||line 4, col 59 to line 4, col 59 of module M: 2",
        "||line 4, col 44 to line 4, col 53 of module M: 1:3",
      ],
    ],
    [
      "CSV",
      'CSVWriteRecord([i \\in {"b", "a"} |-> x], ",", TRUE, "o")',
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 73 of module M: 1",
        "|line 4, col 33 to line 4, col 56 of module M: 1:4",
        "||line 4, col 55 to line 4, col 55 of module M: 2",
        "||line 4, col 40 to line 4, col 49 of module M: 1:3",
        "|line 4, col 64 to line 4, col 67 of module M: 1",
      ],
    ],
    [
      "CBOR",
      "ToCBOR([b |-> x, a |-> 2]) # <<>>",
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 50 of module M: 1",
        "|line 4, col 18 to line 4, col 43 of module M: 1",
        "||line 4, col 25 to line 4, col 42 of module M: 1:4",
        "|||line 4, col 26 to line 4, col 32 of module M: 1",
        "|line 4, col 47 to line 4, col 50 of module M: 1",
      ],
    ],
    [
      "CBOR",
      'ToCBOR([i \\in {"b", "a"} |-> SUBSET {x}]) # <<>>',
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 65 of module M: 1",
        "|line 4, col 18 to line 4, col 58 of module M: 1",
        "||line 4, col 25 to line 4, col 57 of module M: 1:4",
        "|||line 4, col 47 to line 4, col 56 of module M: 2:4",
        "||||line 4, col 54 to line 4, col 56 of module M: 2",
        "|||line 4, col 32 to line 4, col 41 of module M: 1:3",
        "|line 4, col 62 to line 4, col 65 of module M: 1",
      ],
    ],
    [
      "CBOR",
      "ToCBOR([v \\in UNION {1..2, {3}} |-> x]) # <<>>",
      [
        "line 4, col 9 to line 4, col 13 of module M: 1",
        "line 4, col 18 to line 4, col 63 of module M: 1",
        "|line 4, col 18 to line 4, col 56 of module M: 1",
        "||line 4, col 25 to line 4, col 55 of module M: 1:6",
        "|||line 4, col 54 to line 4, col 54 of module M: 3",
        "|||line 4, col 32 to line 4, col 48 of module M: 1",
        "||||line 4, col 38 to line 4, col 48 of module M: 1:17",
        "|||||line 4, col 39 to line 4, col 42 of module M: 1",
        "|||||line 4, col 45 to line 4, col 47 of module M: 1:2",
        "|line 4, col 60 to line 4, col 63 of module M: 1",
      ],
    ],
  ])("in %s's %s", async (module, predicate, expected) => {
    expect((await checkInitially(module, predicate)).lines).toEqual(expected);
  });

  it("sorts the keys of a function that JsonSerialize converts to a record", async () => {
    const written = (await checkInitially("Json", 'JsonSerialize("o", "b" :> x @@ "a" :> 2)'))
      .written;
    expect(written.get("o")).toBe('{"a":2,"b":0}');
  });
});
