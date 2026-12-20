import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compile, prove, type ProofObligation } from "../../src";
import { compileProofSpec } from "../../src/typescript/proof";
import { FIXTURES } from "./check-harness";
import { runTlapmIn } from "./cli-harness";

const PROOFS = join(FIXTURES, "typescript/proof");

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const compileFixture = (path: string) =>
  compile({ source: readFileSync(path, "utf8"), fileName: path });

const proveFixture = async (path: string) => prove(await compileFixture(path));

const getUnproved = (obligations: readonly ProofObligation[]) =>
  obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );

describe("prove proves the invariants of the TypeScript that compile compiled", () => {
  it("proves a counter stays non-negative over Int", async () => {
    const result = await proveFixture(join(PROOFS, "counter.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.obligations).toHaveLength(19);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it("takes the spec with prove's own options, from the built package", async () => {
    const path = join(PROOFS, "counter.ts");
    const spec = await tlaTs.compile({ source: readFileSync(path, "utf8"), fileName: path });
    const reported: ProofObligation[] = [];
    const result = await tlaTs.prove({
      ...spec,
      workers: 2,
      onObligation: (obligation) => reported.push(obligation),
    });
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(reported).toHaveLength(19);
  });

  it("proves the TLA+ of a spec whose source isn't the one compile compiled", async () => {
    const spec = await compileFixture(join(PROOFS, "counter.ts"));
    const result = await prove({
      ...spec,
      source: "---- MODULE Own ----\nTHEOREM TRUE OBVIOUS\n====",
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["proved"]);
  });

  it("proves the invariants of a continuation runtime", async () => {
    const result = await proveFixture(join(PROOFS, "continuations.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.obligations).toHaveLength(31);
  });

  it("proves the hour clock from tlaplus/Examples", async () => {
    const result = await proveFixture(
      join(FIXTURES, "typescript/examples/hour-clock/hour-clock.ts"),
    );
    expect(getUnproved(result.obligations)).toEqual([]);
  });

  it("fails the step of the action that breaks an invariant", async () => {
    const source = `let count = 0;
export const increment = () => {
  count += 1;
};
export const reset = () => {
  count = 0;
};
export const isSmall = () => count < 10;
`;
    const result = await prove(await compile({ source, fileName: "small.ts" }));
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("increment == count' = count + 1");
    expect(unproved[0].text).toContain("<2>1 ");
    expect(unproved[0].text).not.toContain("<2>2");
    const line = Number(unproved[0].location.split(":")[0]);
    expect(compileProofSpec({ source, fileName: "small.ts" }).source.split("\n")[line - 1]).toBe(
      "    BY <2>1 DEF Inv, TypeOK, increment, vars, isSmall",
    );
  });
});

describe("prove keeps the grouping of the TypeScript it proves", () => {
  it("fails an action that sets a flag to a conjunction that's false", async () => {
    const source = `let ok = true;
export const flip = (n: number) => {
  ok = n > 0 && false;
};
export const isOk = () => ok;
`;
    const result = await prove(await compile({ source, fileName: "flip.ts" }));
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("flip(n) == ok' = (n > 0 /\\ FALSE)");
  });

  it("proves a flag set to a disjunction of conjunctions", async () => {
    const source = `let x = false;
let y = false;
let same = true;
export const set = (a: boolean, b: boolean) => {
  x = a;
  y = b;
  same = (a && b) || (!a && !b);
};
export const isSame = () => same === (x === y);
`;
    const result = await prove(await compile({ source, fileName: "same.ts" }));
    expect(getUnproved(result.obligations)).toEqual([]);
  });
});

describe("tla tlapm proves a TypeScript file", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-prove-"));
  cpSync(PROOFS, directory, { recursive: true });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("reports every obligation of a counter proved", () => {
    const result = runTlapmIn(directory, ["counter.ts"]);
    expect(result.stderr).toBe(
      'File "counter.tla", line 1, character 1 to line 42, character 4:\n[INFO]: All 19 obligations proved.\n',
    );
    expect(result.stdout).toBe(
      '(* created new ".tlacache/counter.tlaps/counter.thy" *)\n(* fingerprints written in ".tlacache/counter.tlaps/fingerprints" *)\n',
    );
    expect(result.status).toBe(0);
  });

  it("prints the obligation it can't prove", () => {
    writeFileSync(
      join(directory, "small.ts"),
      "let count = 0;\nexport const increment = () => {\n  count += 1;\n};\nexport const isSmall = () => count < 10;\n",
    );
    const result = runTlapmIn(directory, ["small.ts"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      "[ERROR]: Could not prove or check:\n           ASSUME NEW VARIABLE count,",
    );
    expect(result.stderr).toContain("increment == count' = count + 1,");
    expect(result.stderr).toContain("[ERROR]: 1/16 obligations failed.");
  });

  it("tells what it can't prove before it proves", () => {
    writeFileSync(
      join(directory, "loop.ts"),
      "let count = 0;\nexport const increment = () => {\n  for (let index = 0; index < 3; index++) count += 1;\n};\nexport const isSmall = () => count < 10;\n",
    );
    const result = runTlapmIn(directory, ["loop.ts"]);
    expect(result.stderr).toBe(
      "TlaTypeScriptError: loop.ts:3:3 tla-ts can't prove a loop: write the iteration with every, some or map\n",
    );
    expect(result.stdout).toBe("");
    expect(result.status).not.toBe(0);
  });
});
