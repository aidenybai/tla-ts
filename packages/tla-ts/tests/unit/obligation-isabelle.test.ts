import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { TlaProverError } from "../../src/errors";
import { getObligations } from "../../src/obligations";
import { encodeForBackend } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";

const FIXTURES = join(import.meta.dirname, "../fixtures/isabelle-encoder");

const SESSION = { caseErrors: 0 };

const normalize = (text: string) =>
  text
    .replace(/\(\*[\s\S]*?\*\)/g, "")
    .replace(/\btlapm_[0-9a-f]+\b/g, "tlapm")
    .replace(/\s+/g, " ")
    .trim();

const getObligation = (name: string, obligationId: number) => {
  const obligation = getObligations(
    [
      {
        file: `${name}.tla`,
        source: TLAPM_LIBRARY.get(name) ?? readFileSync(join(FIXTURES, `${name}.tla`), "utf8"),
      },
    ],
    (used) => {
      const source = TLAPM_LIBRARY.get(used);
      return source === undefined ? undefined : { file: `${used}.tla`, source };
    },
  )
    .flatMap((result) => result.obligations)
    .find((innerObligation) => innerObligation.id === obligationId);
  if (!obligation) throw new Error(`${name} has no obligation ${obligationId}`);
  return obligation;
};

const theories = readdirSync(FIXTURES).flatMap((file) => {
  const match = /^(.+)-(\d+)\.thy$/.exec(file);
  return match ? [{ file, name: match[1], id: Number(match[2]) }] : [];
});

describe("Isabelle theories match tlapm", () => {
  it.each(theories)("prints tlapm's fingerprint in $file", (theory) => {
    const output = encodeForBackend(getObligation(theory.name, theory.id), "isabelle", SESSION);
    const reference = readFileSync(join(FIXTURES, theory.file), "utf8");
    expect(output).toContain(reference.match(/^lemma .*$/m)?.[0]);
  });

  it.each(theories)("encodes $file", (theory) => {
    expect(
      normalize(encodeForBackend(getObligation(theory.name, theory.id), "isabelle", SESSION)),
    ).toBe(normalize(readFileSync(join(FIXTURES, theory.file), "utf8")));
  });

  it("fails a goal with a set of several bounds, which tlapm leaves Isabelle part of a theory for", () => {
    expect(() => encodeForBackend(getObligation("Level_test", 1), "isabelle", SESSION)).toThrow(
      TlaProverError,
    );
  });
});
