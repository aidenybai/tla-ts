import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { getBuildId } from "../../scripts/build-id";
import { prove, type ProofObligation, type ProveOptions } from "../../src";
import { getObligations } from "../../src/obligations";
import { findSolvers } from "../../src/prover/find-solvers";
import { encodeForBackend, formatNormalized, proveObligations } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { getModuleLoader } from "./check-harness";

const DIRECTORY = join(import.meta.dirname, "../fixtures/prove");

const loadModule = getModuleLoader("prove");

const proveFixture = (name: string, options: Partial<ProveOptions> = {}) =>
  prove({ cache: false, source: loadModule(name) ?? "", loadModule, ...options });

const proveEnabled = (left: string, right: string, theorem: string, definitions = "") =>
  prove({
    cache: false,
    backends: [{ name: "smt", timeLimitMs: 1000 }],
    source: `---- MODULE EnabledActions ----
EXTENDS TLAPS
VARIABLES x, y
C == x' = 1
f == <<x, y>>
Sets(v) == v' = 1
${definitions}
A == ${left}
B == ${right}
THEOREM ASSUME ${theorem}
<1>1. A \\in BOOLEAN OMITTED
<1>2. B \\in BOOLEAN OMITTED
<1> QED BY <1>1, <1>2, ENABLEDaxioms
====`,
  });

const getCommands = (script: string) =>
  script
    .split("\n")
    .filter((line) => !line.startsWith(";"))
    .join(" ")
    .split(/\s+/)
    .join(" ")
    .trim();

const encodeFixture = (name: string, obligationId: number) => {
  const obligation = getObligations(
    [{ file: `${name}.tla`, source: loadModule(name) ?? "" }],
    (moduleName) => {
      const source = loadModule(moduleName) ?? TLAPM_LIBRARY.get(moduleName);
      return source === undefined ? undefined : { file: `${moduleName}.tla`, source };
    },
  )
    .flatMap((result) => result.obligations)
    .find((innerObligation) => innerObligation.id === obligationId);
  if (!obligation) throw new Error(`no obligation ${obligationId}`);
  return encodeForBackend(obligation, "smt", { caseErrors: 0 });
};

describe("prove follows tlapm's default method", () => {
  it("proves an ENABLED step that depends on the order in which Z3 creates its terms", async () => {
    const result = await proveFixture("Subscription");
    expect(result.obligations.filter((obligation) => obligation.status === "failed")).toEqual([]);
  });

  it("reads prover pragmas and locations in a module with CR line endings", async () => {
    const result = await prove({
      cache: false,
      source: [
        "---- MODULE Newlines ----",
        'Zen == TRUE (*{ by (prover:"zenon") }*)',
        "THEOREM TRUE BY Zen",
        "====",
      ].join("\r"),
    });
    expect(result.obligations[0]).toMatchObject({
      location: "3:14:3:16",
      status: "proved",
      prover: "zenon",
    });
  });

  it("fails the Zenon attempt on a numeral too large to write as successors", async () => {
    const result = await prove({
      cache: false,
      source: [
        "---- MODULE Numeral ----",
        'Zen == TRUE (*{ by (prover:"zenon") }*)',
        "THEOREM \\A x : x = 1073741824 => x # 0 BY Zen",
        "====",
      ].join("\n"),
    });
    expect(result.obligations[0]).toMatchObject({ status: "failed" });
  });

  it("rejects a false membership claim whose left operand is a nonfix equality", async () => {
    const result = await prove({
      cache: false,
      source: String.raw`---- MODULE Nonfix ----
THEOREM =(FALSE, FALSE) \in {} OBVIOUS
====`,
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["failed"]);
  });

  it("rejects a cited fact that changes the second CASE arm of an assumption", async () => {
    const result = await prove({
      cache: false,
      source: `---- MODULE CaseArms ----
THEOREM ASSUME (CASE FALSE -> FALSE [] TRUE -> TRUE [] OTHER -> FALSE)
        PROVE  (CASE FALSE -> FALSE [] TRUE -> FALSE [] OTHER -> FALSE)
  BY (CASE FALSE -> FALSE [] TRUE -> FALSE [] OTHER -> FALSE)
====`,
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["proved", "failed"]);
  });

  it.each([
    ["FALSE -> TRUE [] TRUE -> FALSE", "failed"],
    ["TRUE -> FALSE [] FALSE -> FALSE", "failed"],
    ["TRUE -> TRUE", "failed"],
    ["TRUE -> TRUE [] FALSE -> FALSE", "proved"],
  ])("checks all CASE arms in LevelComparison with %s", async (arms, status) => {
    const result = await prove({
      cache: false,
      source: `---- MODULE CaseLevels ----
EXTENDS TLAPS
THEOREM ASSUME (CASE FALSE -> FALSE [] TRUE -> TRUE [] FALSE -> FALSE)
        PROVE  (CASE FALSE -> FALSE [] ${arms})
  BY LevelComparison
====`,
    });
    expect(result.obligations[0].status).toBe(status);
  });

  it.each([
    ["x' = 1", "x' = 2"],
    ["C /\\ y' = 1", "x' = 2"],
    ["f' = 1", "x' = 2"],
    ["UNCHANGED f", "x' = 2"],
    ["Sets(x)", "x' = 2"],
  ])(
    "rejects an ENABLEDaxioms step that joins the hidden actions %s and %s",
    async (left, right) => {
      const result = await proveEnabled(
        left,
        right,
        "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)",
      );
      expect(result.obligations.map((obligation) => obligation.status)).toContain("failed");
    },
  );

  it.each([
    { right: "y' = 2", depth: 30, failures: [] },
    { right: "x' = 2", depth: 3, failures: ["failed"] },
  ])(
    "decides an ENABLEDaxioms step on $right and an action that nests $depth definitions",
    async (step) => {
      const definitions = Array.from(
        { length: step.depth },
        (_value, index) =>
          `Nest${index + 1}(v) == Nest${index}(v) /\\ \\E z \\in {1} : Nest${index}(v)`,
      );
      const result = await proveEnabled(
        `Nest${step.depth}(x)`,
        step.right,
        "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)",
        ["Nest0(v) == v' = 1", ...definitions].join("\n"),
      );
      const statuses = result.obligations.map((obligation) => obligation.status);
      expect(statuses.filter((status) => status === "failed")).toEqual(step.failures);
    },
  );

  it.each([
    ["x' = 1", "y' = 2", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["x' = 1", "x' = 1", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["[y' = 1]_x", "x' = 2", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["Sets(y)", "C", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["Sets(x)", "y' = f", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["x' = 1", "x = 2", "ENABLED A /\\ ENABLED B PROVE ENABLED (A /\\ B)"],
    ["x' = 1", "x' = 2", "ENABLED (A /\\ B) PROVE ENABLED A /\\ ENABLED B"],
    ["x' = 1", "x' = 2", "ENABLED A \\/ ENABLED B PROVE ENABLED (A \\/ B)"],
  ])(
    "proves an ENABLEDaxioms step on the hidden actions %s and %s: %s",
    async (left, right, theorem) => {
      const result = await proveEnabled(left, right, theorem);
      expect(result.obligations.map((obligation) => obligation.status)).not.toContain("failed");
      expect(result.obligations.map((obligation) => obligation.status)).not.toContain(
        "unsupported",
      );
    },
  );

  it("numbers the defaults of incomplete CASE expressions across obligations", async () => {
    const source = String.raw`---- MODULE G ----
EXTENDS Naturals, TLAPS
CONSTANT x
THEOREM x \in Nat => (CASE x = 0 -> 1 [] x # 0 -> x) > 0
  BY Z3
THEOREM x \in Nat => (CASE x = 0 -> 1 [] x # 0 -> x) >= 0
  BY Z3
====`;
    const modules = getObligations([{ file: "./G.tla", source }], (name) => {
      const loaded = TLAPM_LIBRARY.get(name);
      return loaded === undefined ? undefined : { file: `${name}.tla`, source: loaded };
    });
    const inputs: string[] = [];
    await proveObligations(
      modules.flatMap((module) => module.obligations),
      {
        onInput: (_file, text) => inputs.push(text),
      },
    );
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toContain(
      "(declare-fun smt__TLA____Anon__incomplete__case__error__1 () Idv)",
    );
    expect(inputs[0]).toContain(
      "(declare-fun smt__TLA____Anon__incomplete__case__error__2 () Idv)",
    );
    expect(inputs[1]).toContain(
      "(declare-fun smt__TLA____Anon__incomplete__case__error__3 () Idv)",
    );
  });

  it("proves what tlapm proves, with the prover tlapm used", async () => {
    const result = await proveFixture("HourClock_proof");
    expect(
      result.obligations.map((obligation) => [
        obligation.id,
        obligation.status === "proved" ? obligation.prover : obligation.status,
      ]),
    ).toEqual([
      [1, "ls4"],
      [2, "trivial"],
      [3, "trivial"],
      [4, "trivial"],
      [5, "smt"],
      [6, "smt"],
    ]);
  });

  it("reports each obligation as it finishes", async () => {
    const reported: ProofObligation[] = [];
    const result = await proveFixture("HourClock_proof", {
      onObligation: (obligation) => reported.push(obligation),
    });
    expect(reported).toEqual(result.obligations);
    expect(result.obligations).toHaveLength(6);
  });

  it("stops when its signal aborts", async () => {
    const controller = new AbortController();
    const proving = proveFixture("HourClock_proof", {
      signal: controller.signal,
      onObligation: () => controller.abort(),
    });
    await expect(proving).rejects.toThrow(controller.signal.reason);
  });

  it("doesn't bound an SMT query by the budget of the one before it", async () => {
    const result = await prove({
      cache: false,
      workers: 1,
      loadModule,
      source: [
        "---- MODULE Budgets ----",
        "EXTENDS Integers",
        'Small == TRUE (*{ by (prover:"smt3"; timeout:"r0.0001") }*)',
        'Unbounded == TRUE (*{ by (prover:"smt3") }*)',
        "THEOREM \\A x, y \\in Int : x > y => 2 * x > 2 * y BY Small",
        "THEOREM \\A x, y \\in Int : x > y => 3 * x > 3 * y BY Unbounded",
        "====",
      ].join("\n"),
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual([
      "failed",
      "trivial",
      "proved",
      "trivial",
    ]);
  });

  it("fails only the obligation whose method is malformed", async () => {
    const result = await proveFixture("smt_rlimit_bad_test");
    expect(result.obligations.map((obligation) => [obligation.id, obligation.status])).toEqual([
      [1, "failed"],
      [2, "trivial"],
    ]);
  });
});

describe("Isabelle strings keep different values apart", () => {
  const getStatus = async (theorem: string) =>
    (
      await prove({
        cache: false,
        source: `---- MODULE Strings ----\nEXTENDS TLAPS\nTHEOREM ${theorem} BY Isa\n====\n`,
      })
    ).obligations[0].status;

  it.each([`"a" = "''))|((''''=''"`, String.raw`"\\n" = "\n"`])(
    "does not prove %s",
    async (theorem) => {
      expect(await getStatus(theorem)).toBe("failed");
    },
  );

  it.each([
    `"a" # "''b"`,
    String.raw`"\\n" # "\n"`,
    String.raw`"\\" # "\\'"`,
    `"a'b" # "ab"`,
    `"a'" # "a"`,
  ])("proves %s", async (theorem) => {
    expect(await getStatus(theorem)).toBe("proved");
  });
});

describe("Isabelle reads an escape in a string as one character, as TLC does", () => {
  const getStatus = async (theorem: string) =>
    (
      await prove({
        cache: false,
        source: `---- MODULE Escapes ----\nEXTENDS Integers, Sequences, TLAPS\nTHEOREM ${theorem} BY Isa\n====\n`,
      })
    ).obligations[0].status;

  it.each([
    String.raw`Len("a\\b") = 4`,
    String.raw`Len("a\nb") = 4`,
    String.raw`"a\\b"[2] = "a\\b"[3]`,
    String.raw`Len("a\qb") = 4`,
  ])("does not prove %s", async (theorem) => {
    expect(await getStatus(theorem)).toBe("failed");
  });

  it.each([
    String.raw`Len("a\\b") = 3`,
    String.raw`Len("a\nb") = 3`,
    String.raw`Len("a\tb") = 3`,
    String.raw`Len("a\"'") = 3`,
    String.raw`Len("\\'") = 2`,
  ])("proves %s", async (theorem) => {
    expect(await getStatus(theorem)).toBe("proved");
  });
});

describe("SMT-LIB names keep different TLA+ values apart", () => {
  const getStatus = async (theorem: string, method: string) => {
    const result = await prove({
      cache: false,
      source: `---- MODULE Names ----\nEXTENDS TLAPS\nTHEOREM ${theorem} BY ${method}\n====\n`,
    });
    return result.obligations[0].status;
  };

  it.each([
    '"-" = "hyphen_"',
    "[a_b |-> 1, c |-> 2] = [a |-> 1, b_c |-> 2]",
    "[a_b : {1}, c : {2}] = [a : {1}, b_c : {2}]",
    '"x|)) (assert false) (set-info :k (|q" = "a"',
  ])("doesn't prove %s", async (theorem) => {
    expect(await getStatus(theorem, `SMTT("r0.01")`)).toBe("failed");
  });

  it.each([
    '"-" # "hyphen_"',
    '"|" # "verticalbar_"',
    '"can\'t; [x]" # "can"',
    String.raw`"|" # "\\"`,
    '"b a" # "z" /\\ "a" # "z b"',
    'ASSUME NEW r \\in [hyphen_ : BOOLEAN] PROVE [r EXCEPT !["-"] = 1].hyphen_ = r.hyphen_',
  ])("proves %s", async (theorem) => {
    expect(await getStatus(theorem, "SMT")).toBe("proved");
  });
});

describe("SMT-LIB encoding matches tlapm", () => {
  it("encodes an action with an IF and a primed variable", () => {
    expect(getCommands(encodeFixture("HourClock_proof", 6))).toBe(
      getCommands(readFileSync(join(DIRECTORY, "HourClock_proof-6.smt"), "utf8")),
    );
  });

  it("flattens functions and shares the ones with the same body", () => {
    expect(getCommands(encodeFixture("Simple_proof", 7))).toBe(
      getCommands(readFileSync(join(DIRECTORY, "Simple_proof-7.smt"), "utf8")),
    );
  });
});

describe("an obligation that can't be expanded", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-proofs-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const getSource = (theorems: readonly string[]) =>
    [
      "---- MODULE Test ----",
      "EXTENDS TLAPS",
      "Q(x) == x",
      "P(G(_, _)) == G(1, 2)",
      "F(x) == x",
      "H(G(_, _)) == G(1, 2)",
      "CONSTANTS one, other, goal",
      "AXIOM One == one = 1",
      "AXIOM Wrong == H(F) = 1",
      "USE One, Wrong",
      ...theorems.map((theorem) => `THEOREM ${theorem}`),
      "====",
    ].join("\n");

  it.each(["skipped", "reused"] as const)(
    "leaves the goal of the next one alone when %s",
    (kind) => {
      const source = getSource(["TRUE OBVIOUS", "TRUE BY DEF F, H", "goal = 1 OBVIOUS"]);
      const obligations = getObligations([{ file: "Test.tla", source }], (name) => {
        const library = TLAPM_LIBRARY.get(name);
        return library === undefined ? undefined : { file: `${name}.tla`, source: library };
      })[0].obligations.slice(-3);
      const format = (obligation: (typeof obligations)[number]) =>
        formatNormalized(
          obligation,
          {
            kind,
            method: { prover: "smt", timeLimitMs: 1 },
            reason: "",
            isProved: false,
            shipped: undefined,
          },
          {},
        );
      format(obligations[0]);
      expect(() => format(obligations[1])).toThrow("Arity mismatch");
      expect(format(obligations[2])).toContain("PROVE  goal = 1");
    },
  );

  it.each([
    { method: "OBVIOUS", goal: "goal = 1", status: "failed", timeLimitMs: 500 },
    { method: "BY ExpandENABLED", goal: "goal = 1", status: "failed", timeLimitMs: 500 },
    { method: "OBVIOUS", goal: "one = 1", status: "proved", timeLimitMs: 5000 },
  ])("stores no result for $goal $method after it", async (example) => {
    const cache = mkdtempSync(join(directory, "cache-"));
    const first = `other = other ${example.method}`;
    const last = `${example.goal} ${example.method}`;
    const run = (theorems: readonly string[]) =>
      prove({
        cache,
        source: getSource(theorems),
        workers: 4,
        backends: [{ name: "smt", timeLimitMs: example.timeLimitMs }],
      });
    const failing = `TRUE ${example.method.replace("OBVIOUS", "BY")} DEF F, H`;
    await expect(run([first, failing, last])).rejects.toThrow("Arity mismatch");
    const results = readFileSync(join(cache, "results"), "utf8").trim().split("\n");
    expect(results).toHaveLength(1);
    const result = await run([first, last]);
    const statuses = result.obligations.map((obligation) => obligation.status);
    expect(statuses.findLast((status) => status !== "trivial")).toBe(example.status);
  });
});

describe("the proof cache", () => {
  it("ignores what another build stored", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-builds-"));
    try {
      const dist = pathToFileURL(join(import.meta.dirname, "../../dist/")).href;
      const code = readFileSync(join(import.meta.dirname, "../../dist/proof-cache.js"), "utf8");
      const other = join(directory, "proof-cache.mjs");
      writeFileSync(
        other,
        code.replaceAll(getBuildId(), "another build").replace(/(from\s*["'])\.\//g, `$1${dist}`),
      );
      const open = async (url: string) => {
        const module: typeof import("../../src/prover/proof-cache") = await import(url);
        return module.openProofCache(directory, findSolvers(process.env));
      };
      const method = { prover: "smt", timeLimitMs: 1 } as const;
      (await open(pathToFileURL(other).href)).add("claim", method, undefined);
      expect((await open(pathToFileURL(other).href)).find("claim", method)).toBeDefined();
      expect((await open(`${dist}proof-cache.js`)).find("claim", method)).toBeUndefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
