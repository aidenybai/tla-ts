import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compile, prove, type ProofObligation } from "../../src";
import { FIXTURES } from "./check-harness";
import { runTlapmIn } from "./cli-harness";

const PROOFS = join(FIXTURES, "typescript/proof");

const DRIVER = join(PROOFS, "effect-driver");

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const compileFixture = (path: string) =>
  compile({ source: readFileSync(path, "utf8"), fileName: path });

const proveFixture = async (path: string) =>
  prove({ ...(await compileFixture(path)), cache: false });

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

  it("proves a loop that runs only through JS.tla's interpreter", async () => {
    const source = `let count = 0;
export const fill = () => {
  while (count < 10) count += 1;
};
export const isBounded = () => count <= 10;
`;
    const result = await prove(await compile({ source, fileName: "fill.ts" }));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it("fails the invariant of a loop that runs only through JS.tla's interpreter and breaks it", async () => {
    const source = `let count = 0;
export const fill = () => {
  while (count < 11) count += 1;
};
export const isBounded = () => count <= 10;
`;
    const result = await prove(await compile({ source, fileName: "fill.ts" }));
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("fill");
    expect(unproved[0].text).toContain("isBounded'");
  });

  it("proves a stack of numbers of any length", async () => {
    const source = `let items: number[] = [];
export const push = (item: number) => {
  if (items.length < 10) items.push(item);
};
export const pop = () => {
  if (items.length > 0) items.pop();
};
export const isBounded = () => items.length <= 10;
`;
    const result = await prove(await compile({ source, fileName: "stack.ts" }));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it("fails the push that overfills a stack", async () => {
    const source = `let items: number[] = [];
export const push = (item: number) => {
  if (items.length <= 10) items.push(item);
};
export const pop = () => {
  if (items.length > 0) items.pop();
};
export const isBounded = () => items.length <= 10;
`;
    const result = await prove(await compile({ source, fileName: "stack.ts" }));
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("push");
    expect(unproved[0].text).toContain("isBounded'");
  });

  it("proves an action that takes an array of any length", async () => {
    const source = `let count = 0;
export const setAll = (amounts: number[]) => {
  count = amounts.length;
};
export const isCount = () => count >= 0;
`;
    const result = await prove(await compile({ source, fileName: "length.ts" }));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it("proves every branch of an action that pushes and changes two counters", async () => {
    const source = `let entries: number[] = [];
let total = 0;
let credits = 0;
export const record = (amount: number) => {
  entries.push(amount);
  total += amount;
  if (amount > 0) credits += 1;
};
export const undo = () => {
  if (entries.length === 0) return;
  const last = entries[entries.length - 1];
  entries.pop();
  total -= last;
  if (last > 0 && credits > 0) credits -= 1;
};
export const isCounted = () => credits >= 0;
`;
    const result = await prove(await compile({ source, fileName: "ledger.ts" }));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });
});

describe("prove proves the invariants of the TypeScript that compile compiled", () => {
  it("proves a counter stays non-negative over Int", async () => {
    const result = await proveFixture(join(PROOFS, "counter.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it("takes the spec with prove's own options, from the built package", async () => {
    const path = join(PROOFS, "counter.ts");
    const spec = await tlaTs.compile({ source: readFileSync(path, "utf8"), fileName: path });
    const reported: ProofObligation[] = [];
    const result = await tlaTs.prove({
      ...spec,
      cache: false,
      workers: 2,
      onObligation: (obligation) => reported.push(obligation),
    });
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(reported).toHaveLength(result.obligations.length);
  });

  it("proves the TLA+ of a spec whose source isn't the one compile compiled", async () => {
    const spec = await compileFixture(join(PROOFS, "counter.ts"));
    const result = await prove({
      ...spec,
      cache: false,
      source: "---- MODULE Own ----\nTHEOREM TRUE OBVIOUS\n====",
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["proved"]);
  });

  it("proves the invariants of a continuation runtime", async () => {
    const result = await proveFixture(join(PROOFS, "continuations.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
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
    const result = await prove({
      ...(await compile({ source, fileName: "small.ts" })),
      cache: false,
    });
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("increment");
    expect(unproved[0].text).toContain("isSmall'");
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
    const result = await prove({
      ...(await compile({ source, fileName: "flip.ts" })),
      cache: false,
    });
    const unproved = getUnproved(result.obligations);
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("flip(n)");
    expect(unproved[0].text).toContain("isOk'");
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
    const result = await prove({
      ...(await compile({ source, fileName: "same.ts" })),
      cache: false,
    });
    expect(getUnproved(result.obligations)).toEqual([]);
  });
});

describe("prove proves programs that import modules, call local functions and loop", () => {
  it("proves an Effect.all driver across three modules", async () => {
    const result = await proveFixture(join(DRIVER, "driver.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
  });

  it("proves accounts that local functions change", async () => {
    const result = await proveFixture(join(PROOFS, "closures.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
  });

  it("proves loops of each kind", async () => {
    const result = await proveFixture(join(PROOFS, "loops.ts"));
    expect(getUnproved(result.obligations)).toEqual([]);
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
    const result = await prove({ ...(await compile(program)), cache: false });
    const unproved = getUnproved(result.obligations);
    expect(unproved.length).toBeGreaterThan(0);
    for (const obligation of unproved) {
      expect(obligation.status).toBe("failed");
      expect(actions.some((action) => obligation.text.includes(action))).toBe(true);
    }
  });
});

describe("tla tlapm proves a TypeScript file", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-prove-"));
  cpSync(PROOFS, directory, { recursive: true });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("reports every obligation of a counter proved", () => {
    const result = runTlapmIn(directory, ["counter.ts"]);
    expect(result.stderr).toMatch(
      /^File "counter\.tla", line 1, character 1 to line \d+, character 4:\n\[INFO\]: All \d+ obligations proved\.\n$/,
    );
    expect(result.stdout).toBe(
      '(* created new ".tlacache/counter.tlaps/counter.thy" *)\n(* fingerprints written in ".tlacache/counter.tlaps/fingerprints" *)\n',
    );
    expect(result.status).toBe(0);
  });

  it("reads the modules that a file imports from disk", () => {
    const result = runTlapmIn(join(directory, "effect-driver"), ["driver.ts"]);
    expect(result.stderr).toMatch(/\[INFO\]: All \d+ obligations proved\.\n/);
    expect(result.status).toBe(0);
  });

  it("prints the obligation it can't prove", () => {
    writeFileSync(
      join(directory, "small.ts"),
      "let count = 0;\nexport const increment = () => {\n  count += 1;\n};\nexport const isSmall = () => count < 10;\n",
    );
    const result = runTlapmIn(directory, ["small.ts"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("[ERROR]: Could not prove or check:\n");
    expect(result.stderr).toContain("isSmall'");
    expect(result.stderr).toMatch(/\[ERROR\]: 1\/\d+ obligations failed\./);
  });

  it("tells what it can't prove before it proves", () => {
    writeFileSync(
      join(directory, "loop.ts"),
      "let count = 1;\nexport const double = (limit: number) => {\n  while (count < limit) count *= 2;\n};\nexport const isPositive = () => count > 0;\n",
    );
    const result = runTlapmIn(directory, ["loop.ts"]);
    expect(result.stderr).toBe(
      "TlaTypeScriptError: loop.ts: double runs only through JS.tla's interpreter, whose steps tla-ts doesn't prove yet\n",
    );
    expect(result.stdout).toBe("");
    expect(result.status).not.toBe(0);
  });
});
