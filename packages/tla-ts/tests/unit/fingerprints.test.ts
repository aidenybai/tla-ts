import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { isWideDefinition } from "../../src/dependencies";
import { parseModule } from "../../src/parser";
import {
  getTlcFingerprint,
  getTlcFingerprints,
  setFingerprintPolynomial,
} from "../../src/tlc/fingerprint";
import {
  createModelValue,
  createRecord,
  createSet,
  createTuple,
  type Value,
} from "../../src/values";

it("finds wide strings behind deeply nested subexpression selections", () => {
  const definition = parseModule('---- MODULE M ----\nS == "ā"\n====').definitions[0];
  for (let depth = 0; depth < 20_000; depth++) {
    definition.body = {
      kind: "Selection",
      expression: definition.body,
      location: definition.location,
    };
  }
  expect(isWideDefinition(definition, new Set())).toBe(true);
});

describe("the fingerprints of stored states", () => {
  it("match TLC's fingerprint of each state in the variable order", () => {
    const queue = createTuple([1, -2, 2147483647, -2147483648]);
    const message = createRecord([
      ["type", "req"],
      ["queue", queue],
    ]);
    const network = createSet([message, createRecord([["type", "ack"]])]);
    const values: Value[] = [
      true,
      false,
      0,
      "",
      "long string ".repeat(40),
      createModelValue("m1"),
      createSet([]),
      queue,
      message,
      network,
      createTuple([network, network, queue]),
    ];
    const states = values.flatMap((first) =>
      values.map((second, index) => [first, second, values[(index * 7) % values.length], first]),
    );
    const order = [2, 0, 1, 3];
    expect([...getTlcFingerprints(states, order)]).toEqual(
      states.map((state) =>
        BigInt.asIntN(64, getTlcFingerprint(order.map((index) => state[index]))),
      ),
    );
  });
});

describe("the fingerprint of a record that a JavaScript program uses", () => {
  const SOURCE = `---- MODULE Records ----
EXTENDS TLC, TLCExt, Integers
VARIABLE x
Bool(b) == [type |-> "boolean", value |-> b]
Values == <<
  Bool(TRUE), Bool(FALSE),
  [type |-> "string", value |-> <<>>],
  [type |-> "object", id |-> 700], [id |-> 700, type |-> "object"],
  [type |-> "undefined"], [type |-> "null"], [none |-> TRUE],
  [i |-> 70000, e |-> 0, m |-> <<>>, k |-> "int", neg |-> FALSE],
  [type |-> "number", value |-> [i |-> 300, e |-> 0, m |-> <<>>, k |-> "int", neg |-> TRUE]],
  [value |-> Bool(TRUE), mutable |-> TRUE, init |-> FALSE, strict |-> TRUE, deletable |-> FALSE],
  [value |-> Bool(TRUE), writable |-> Bool(TRUE), get |-> [none |-> TRUE], set |-> [none |-> TRUE],
   enumerable |-> Bool(FALSE), configurable |-> Bool(TRUE)] >>
Init == x = 0 /\\ \\A i \\in 1..12 : PrintT(TLCFP(Values[i]))
Next == UNCHANGED x
====`;

  // TLC prints these values with -fp 5 and -fp 0.
  it.each([
    {
      polynomial: 5,
      expected: [
        1189823873, 2080676856, 483299112, -827167708, -827167708, -636037579, -96334771,
        1645471747, 1893184993, -1346550102, 1646219286, -148818815,
      ],
    },
    {
      polynomial: 0,
      expected: [
        1359315341, -2077924184, 1877351404, -1925009467, -1925009467, -1253263323, -325057840,
        -1035556125, -480579643, 630077120, -1140300305, 1499283325,
      ],
    },
  ])("is TLC's with polynomial $polynomial", async (row) => {
    const lines: string[] = [];
    await check({
      source: SOURCE,
      config: "INIT Init\nNEXT Next\n",
      fingerprintPolynomial: row.polynomial,
      onPrint: (line) => lines.push(String(line)),
    });
    expect(lines).toEqual(row.expected.map(String));
  });
});

describe("the fingerprint of a value that was fingerprinted before", () => {
  const createRow = (first: number) => createTuple([first, ...Array.from({ length: 9 }, () => 7)]);

  it("is its own after a million other values", () => {
    const kept = createRow(-1);
    const fingerprint = getTlcFingerprint([kept]);
    for (let index = 0; index < 2 ** 20 - 1; index++) getTlcFingerprint([createRow(index)]);
    expect(getTlcFingerprint([kept])).toBe(fingerprint);
    expect(getTlcFingerprint([createRow(-1)])).toBe(fingerprint);
  });

  it("is its own after the polynomial changes", () => {
    setFingerprintPolynomial(5);
    const kept = createRow(-1);
    getTlcFingerprint([kept]);
    setFingerprintPolynomial(0);
    getTlcFingerprint([createRow(0)]);
    expect(getTlcFingerprint([kept])).toBe(getTlcFingerprint([createRow(-1)]));
  });
});
