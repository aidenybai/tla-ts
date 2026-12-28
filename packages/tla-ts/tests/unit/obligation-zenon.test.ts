import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { TlaProverError } from "../../src/errors";
import { getObligations } from "../../src/obligations";
import { encodeForBackend, proveObligations } from "../../src/prover/prove";

const FIXTURES = join(import.meta.dirname, "../fixtures/zenon-encoder");

const SESSION = { caseErrors: 0 };

const normalize = (text: string) => text.replace(/^;.*$/gm, "").replace(/\s+/g, " ").trim();

const obligations = getObligations(
  [{ file: "Encoder.tla", source: readFileSync(join(FIXTURES, "Encoder.tla"), "utf8") }],
  () => undefined,
)[0].obligations;

describe("Zenon obligations match tlapm", () => {
  it.each(
    obligations.filter((obligation) => existsSync(join(FIXTURES, `Encoder-${obligation.id}.znn`))),
  )("encodes obligation $id", (obligation) => {
    expect(normalize(encodeForBackend(obligation, "zenon", SESSION))).toBe(
      normalize(readFileSync(join(FIXTURES, `Encoder-${obligation.id}.znn`), "utf8")),
    );
  });

  it("writes a bounded CHOOSE without the constant that tlapm renamed", () => {
    expect(normalize(encodeForBackend(obligations[12], "zenon", SESSION))).toBe(
      "$goal (\\/ (TLA.in (t. ((a_CONSTANTunde_qunde_a) (/\\ (TLA.in a_CONSTANTunde_qunde_a a_CONSTANTunde_Sunde_a) (= a_CONSTANTunde_qunde_a (arith.add a_CONSTANTunde_cunde_a (TLA.fapply TLA.Succ 0)))))) a_CONSTANTunde_Sunde_a) (= a_CONSTANTunde_Sunde_a TLA.emptyset))",
    );
  });

  it("rejects a function with several bounds, which tlapm leaves Zenon an empty file for", () => {
    expect(() => encodeForBackend(obligations[23], "zenon", SESSION)).toThrow(TlaProverError);
  });

  it("keeps the input with the proof Zenon finds", async () => {
    const inputs: string[] = [];
    const reports = await proveObligations([obligations[2]], {
      onInput: (_file, text) => inputs.push(text),
    });
    expect(inputs).toHaveLength(1);
    expect(normalize(inputs[0])).toBe(
      normalize(readFileSync(join(FIXTURES, "Encoder-3.znn"), "utf8")),
    );
    expect(reports[0].attempts).toMatchObject([
      { kind: "decided", verdict: "unsat", proof: expect.stringContaining(inputs[0]) },
    ]);
  });

  it("reports the same encoding failure after saving an empty Zenon input", async () => {
    const direct = await proveObligations([obligations[23]], {});
    const inputs: string[] = [];
    const saved = await proveObligations([obligations[23]], {
      onInput: (_file, text) => inputs.push(text),
    });
    expect(inputs).toEqual([""]);
    expect(direct[0].attempts).toMatchObject([{ kind: "unencoded" }]);
    expect(saved).toEqual(direct);
  });
});
