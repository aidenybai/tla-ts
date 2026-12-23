import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { prove, type ProofObligation, type ProveOptions } from "../../src";
import { getObligations } from "../../src/obligations";
import { encodeForBackend, proveObligations } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { getModuleLoader } from "./check-harness";

const DIRECTORY = join(import.meta.dirname, "../fixtures/prove");

const loadModule = getModuleLoader("prove");

const proveFixture = (name: string, options: Partial<ProveOptions> = {}) =>
  prove({ source: loadModule(name) ?? "", loadModule, ...options });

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
  it("reads prover pragmas and locations in a module with CR line endings", async () => {
    const result = await prove({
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

  it("proves a claim about a string that holds characters no SMT-LIB symbol holds", async () => {
    const result = await prove({
      source: String.raw`---- MODULE Apostrophe ----
EXTENDS TLAPS
THEOREM "can't, [x]" # "cant" BY SMT
====`,
    });
    expect(result.obligations[0].status).toBe("proved");
  });

  it("proves a claim about strings that hold the characters that end a quoted SMT-LIB name", async () => {
    const result = await prove({
      source: String.raw`---- MODULE Bar ----
EXTENDS TLAPS
THEOREM "|" # "\\" BY SMT
====`,
    });
    expect(result.obligations[0].status).toBe("proved");
  });

  it("fails the Zenon attempt on a numeral too deep for the stack", async () => {
    const result = await prove({
      source: [
        "---- MODULE Numeral ----",
        'Zen == TRUE (*{ by (prover:"zenon") }*)',
        "THEOREM \\A x : x = 65536 => x # 0 BY Zen",
        "====",
      ].join("\n"),
    });
    expect(result.obligations[0]).toMatchObject({ status: "failed" });
  });

  it("fails the Zenon attempt on a numeral too large to write as successors", async () => {
    const result = await prove({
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
      source: String.raw`---- MODULE Nonfix ----
THEOREM =(FALSE, FALSE) \in {} OBVIOUS
====`,
    });
    expect(result.obligations.map((obligation) => obligation.status)).toEqual(["failed"]);
  });

  it("rejects a cited fact that changes the second CASE arm of an assumption", async () => {
    const result = await prove({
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
      source: `---- MODULE CaseLevels ----
EXTENDS TLAPS
THEOREM ASSUME (CASE FALSE -> FALSE [] TRUE -> TRUE [] FALSE -> FALSE)
        PROVE  (CASE FALSE -> FALSE [] ${arms})
  BY LevelComparison
====`,
    });
    expect(result.obligations[0].status).toBe(status);
  });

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

describe("SMT-LIB names keep different TLA+ values apart", () => {
  const getStatus = async (theorem: string, method: string) => {
    const result = await prove({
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
