import { describe, expect, it } from "vite-plus/test";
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
