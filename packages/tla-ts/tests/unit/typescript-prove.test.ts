import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compile, prove, type ProofObligation } from "../../src";
import { compileProofSpec } from "../../src/typescript/proof";
import { FIXTURES } from "./check-harness";
import { runTlapmIn } from "./cli-harness";

const PROOFS = join(FIXTURES, "typescript/proof");

const DRIVER = join(PROOFS, "effect-driver");

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const compileFixture = (path: string) =>
  compile({ source: readFileSync(path, "utf8"), fileName: path });

const proveFixture = async (path: string) => prove(await compileFixture(path));

const getUnproved = (obligations: readonly ProofObligation[]) =>
  obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );

describe("prove proves a compiled spec through the definitions that compile gives TLC", () => {
  it("proves a counter stays non-negative through JS.tla's Numbers", async () => {
    const result = await proveFixture(join(PROOFS, "counter.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount).toBe(0);
  });

  it("fails only the invariant of the action that breaks it", async () => {
    const source = `let count = 0;
export const increment = () => {
  count -= 1;
};
export const reset = () => {
  count = 0;
};
export const isNonNegative = () => count >= 0;
`;
    const result = await prove(await compile({ source, fileName: "down.ts" }));
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("increment");
    expect(unproved[0].text).toContain("isNonNegative'");
  });

  it("reports an action that runs only through JS.tla's interpreter", async () => {
    const source = `let count = 0;
export const fill = () => {
  while (count < 10) count += 1;
};
export const isBounded = () => count <= 10;
`;
    const result = await prove(await compile({ source, fileName: "fill.ts" }));
    expect(getUnproved(result.obligations)).toEqual([
      expect.objectContaining({
        status: "unsupported",
        reason: "fill runs only through JS.tla's interpreter, whose steps tla-ts doesn't prove yet",
      }),
    ]);
  });
});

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

describe("prove proves programs that import modules, call local functions and loop", () => {
  it("proves an Effect.all driver across three modules", async () => {
    const result = await proveFixture(join(DRIVER, "driver.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.obligations).toHaveLength(31);
  });

  it("proves accounts that local functions change", async () => {
    const result = await proveFixture(join(PROOFS, "closures.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.obligations).toHaveLength(22);
  });

  it("proves loops of each kind", async () => {
    const result = await proveFixture(join(PROOFS, "loops.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.obligations).toHaveLength(31);
  });
});

describe("prove fails the step of the action that breaks an invariant through an import, a closure or a loop", () => {
  const readDriver = (name: string) => readFileSync(join(DRIVER, name), "utf8");
  const getDriverFiles = (): Record<string, string> => ({
    "/driver.ts": readDriver("driver.ts"),
    "/effect.ts": readDriver("effect.ts"),
    "/runtime.ts": readDriver("runtime.ts"),
  });
  const getProgram = (fileName: string, files: Record<string, string>) => ({
    source: files[fileName],
    fileName,
    files: new Map(Object.entries(files)),
  });
  const replaceIn = (
    files: Record<string, string>,
    fileName: string,
    text: string,
    replacement: string,
  ) => {
    if (!files[fileName].includes(text)) throw new Error(`${fileName} lacks ${text}`);
    return { ...files, [fileName]: files[fileName].replace(text, replacement) };
  };
  const readFixture = (name: string) => ({ "/spec.ts": readFileSync(join(PROOFS, name), "utf8") });

  it.each([
    [
      "an unrolled loop that keeps a negative value",
      "/driver.ts",
      replaceIn(
        getDriverFiles(),
        "/driver.ts",
        "values.push(Math.abs(value))",
        "values.push(value)",
      ),
      ["all"],
    ],
    [
      "a loop over an array of unknown size that sees a negative value",
      "/driver.ts",
      replaceIn(getDriverFiles(), "/driver.ts", "record(Math.abs(value))", "record(value)"),
      ["either"],
    ],
    [
      "an imported module that counts down",
      "/driver.ts",
      replaceIn(getDriverFiles(), "/runtime.ts", "started += 1;", "started -= 1;"),
      ["all", "either", "retry"],
    ],
    [
      "a closure that credits a negative amount",
      "/spec.ts",
      replaceIn(
        readFixture("closures.ts"),
        "/spec.ts",
        "const added = floor(value);",
        "const added = value;",
      ),
      ["deposit"],
    ],
    [
      "a closure that reads a let after the code set it",
      "/spec.ts",
      {
        "/spec.ts":
          "let flag = false;\nexport const step = () => {\n  let ready = false;\n  const check = () => ready;\n  ready = true;\n  flag = check();\n};\nexport const isOff = () => !flag;\n",
      },
      ["step"],
    ],
    [
      "a loop over an array that keeps a negative tag",
      "/spec.ts",
      replaceIn(readFixture("loops.ts"), "/spec.ts", "if (x < 0) continue;", ""),
      ["tally"],
    ],
    [
      "a loop over a range that pushes a negative cell",
      "/spec.ts",
      replaceIn(readFixture("loops.ts"), "/spec.ts", "row.push(i);", "row.push(i - 1);"),
      ["fill"],
    ],
    [
      "an unrolled loop with labels that counts down",
      "/spec.ts",
      replaceIn(readFixture("loops.ts"), "/spec.ts", "steps += bonus;", "steps -= bonus;"),
      ["settle"],
    ],
    [
      "an invariant whose loop the state breaks",
      "/spec.ts",
      {
        "/spec.ts": `${readFileSync(join(PROOFS, "loops.ts"), "utf8")}
export const isGridSmall = () => {
  for (const cell of grid) {
    if (cell >= 10) return false;
  }
  return true;
};
`,
      },
      ["fill"],
    ],
    [
      "a helper that reads the state after the action writes it",
      "/spec.ts",
      {
        "/spec.ts":
          "let count = 0;\nconst isBig = () => count > 5;\nexport const step = () => {\n  count = 10;\n  if (!isBig()) count = 0;\n};\nexport const isSmall = () => count <= 5;\n",
      },
      ["step"],
    ],
  ])("fails %s", async (_name, fileName, files, actions) => {
    const program = getProgram(fileName, files);
    const result = await prove(await compile(program));
    const unproved = getUnproved(result.obligations);
    expect(unproved.length).toBeGreaterThan(0);
    const lines = compileProofSpec(program).source.split("\n");
    for (const obligation of unproved) {
      expect(obligation.status).toBe("failed");
      const line = lines[Number(obligation.location.split(":")[0]) - 1];
      expect(actions.some((action) => line.includes(`TypeOK, ${action}, vars`))).toBe(true);
    }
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

  it("reads the modules that a file imports from disk", () => {
    const result = runTlapmIn(join(directory, "effect-driver"), ["driver.ts"]);
    expect(result.stderr).toContain("[INFO]: All 31 obligations proved.\n");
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
      "let count = 0;\nexport const increment = () => {\n  while (count < 3) count += 1;\n};\nexport const isSmall = () => count < 10;\n",
    );
    const result = runTlapmIn(directory, ["loop.ts"]);
    expect(result.stderr).toBe(
      "TlaTypeScriptError: loop.ts:3:10 tla-ts can't prove a loop whose condition count < 3 depends on what it can't know before the loop runs: count from a start to a bound by one, iterate over an array or a Set, or bound the loop with literals\n",
    );
    expect(result.stdout).toBe("");
    expect(result.status).not.toBe(0);
  });
});
