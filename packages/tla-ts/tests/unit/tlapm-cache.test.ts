import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { TlaProofError } from "../../src/errors";
import { readMarshaled, writeMarshaled } from "../../src/prover/tlapm/ocaml-marshal";
import { getKnownResults, loadFingerprints } from "../../src/prover/tlapm/cache";

const FINGERPRINTS = join(import.meta.dirname, "../fixtures/tlapm-cli/Failures.fingerprints");

const directory = mkdtempSync(join(tmpdir(), "tla-ts-fingerprints-"));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const readValues = (path: string) => {
  const bytes = readFileSync(path);
  const magic = readMarshaled(bytes, 0);
  return [magic.value, readMarshaled(bytes, magic.next).value];
};

const getProvers = (isSafe: boolean) => {
  const table = new Map();
  loadFingerprints(table, FINGERPRINTS, { isSafe });
  return [...getKnownResults(table).results.values()]
    .flatMap((results) => [...results.keys()])
    .sort();
};

describe("tlapm's fingerprints file", () => {
  it("writes back what it reads, in the buckets tlapm hashes each fingerprint into", () => {
    const table = new Map();
    loadFingerprints(table, FINGERPRINTS, { isSafe: false });
    getKnownResults(table).save(join(directory, "fingerprints"));
    expect(readValues(join(directory, "fingerprints"))).toEqual(readValues(FINGERPRINTS));
  });

  it("reads what each prover concluded", () => {
    expect(getProvers(false)).toEqual(["isabelle", "smt", "zenon", "zenon"]);
  });

  it("falls back to the newest file in the history", () => {
    const path = join(directory, "older");
    const previous = `${path}.history/2026-01-01_00_00_00/fingerprints`;
    cpSync(FINGERPRINTS, previous);
    writeFileSync(path, writeMarshaled(20101013));
    const table = new Map();
    expect(loadFingerprints(table, path, { isSafe: false })).toBe(
      `Cannot load fingerprints file: fingerprint file with an older magic number, so moved fingerprints file by appending \`.old\` (${path} -> ${path}.old)\nprevious fingerprints file (${previous}) loaded (i.e., one with current magic number)\n`,
    );
    expect(table.size).toBeGreaterThan(0);
  });

  it.each([
    ["is cut short", [0x90 + 1]],
    ["shares an object it doesn't have", [0x90, 0x04, 0x05]],
    ["holds a block that contains itself", [0x90, 0x04, 0x01]],
  ])("rejects a value that %s", (_problem, body) => {
    const header = new DataView(new ArrayBuffer(20));
    header.setUint32(0, 0x8495a6be);
    header.setUint32(4, body.length);
    const bytes = new Uint8Array([...new Uint8Array(header.buffer), ...body]);
    expect(() => readMarshaled(bytes, 0)).toThrow(new TlaProofError("corrupted fingerprint file"));
  });

  it("trusts no Zenon or Isabelle result of other versions under --safefp", () => {
    expect(getProvers(true)).toEqual(["smt"]);
  });
});
