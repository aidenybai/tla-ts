import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "./typescript-cli-harness";
import { compileAndCheckEdited, type SpecChange } from "./compile-worker";

const COUNTER = `let total = 0;
export const add = () => {
  if (total < 2) total += 1;
};
`;
const REFINEMENT = `import { TLA } from "tla";
${COUNTER}export const refines = TLA.refines("./Abstract.tla", () => ({ total }));
`;
const ABSTRACT = `---- MODULE Abstract ----
EXTENDS Integers
CONSTANTS Limit, Names
VARIABLES total
Init == total = 0
Next == total < Limit /\\ total' = total + 1
Spec == Init /\\ [][Next]_total
====
`;
const CONSTANT_ORDER = "CONSTANTS None = None Empty = Empty Absent = Absent";
const VIOLATED = { error: "The invariant of Added is equal to FALSE" };
const HELD = { status: "success", distinctStates: 3 };

const getAbstractConfig = (limit: number, names: string) =>
  `CONSTANT Limit = ${limit}\nCONSTANT Names = ${names}\nSPECIFICATION Spec\n`;

const checkAdded = (invariant: string, constantOrder = CONSTANT_ORDER, declaration = "") => {
  const edits: SpecChange[] = [
    { part: "source", text: "\n====", replacement: `\n${declaration}Added == ${invariant}\n====` },
    { part: "config", text: "ALIAS ModelAlias", replacement: "INVARIANT Added\nALIAS ModelAlias" },
    { part: "config", text: CONSTANT_ORDER, replacement: constantOrder },
  ];
  return compileAndCheckEdited(COUNTER, "model.ts", edits);
};

describe("sort the runtime's tables in the check's string order", () => {
  it("violates the invariant that TLC violates on a table's key", async () => {
    const checked = await checkAdded(String.raw`"1" \notin DOMAIN CharacterUnits \/ 1 = 2`);
    expect(checked).toMatchObject(VIOLATED);
  });

  it("holds the invariant that TLC holds on a table's key", async () => {
    const checked = await checkAdded(String.raw`"1" \in DOMAIN CharacterUnits /\ 1 = 1`);
    expect(checked).toMatchObject(HELD);
  });

  for (const order of [
    "CONSTANTS Absent = Absent None = None Empty = Empty",
    "CONSTANTS Empty = Empty Absent = Absent None = None",
  ]) {
    it(`finds a table's Absent as TLC does with ${order}`, async () => {
      const isMember = String.raw`EmptyDesc.value \in {None, Absent}`;
      const isOther = String.raw`EmptyDesc.value \in {None, Empty}`;
      expect(await checkAdded(isMember, order)).toMatchObject(HELD);
      expect(await checkAdded(isOther, order)).toMatchObject(VIOLATED);
    });
  }

  it("finds a table's Absent as TLC does after another constant", async () => {
    const order = `CONSTANT Zed = Zed\n${CONSTANT_ORDER}`;
    const isMember = String.raw`EmptyDesc.value \in {None, Absent}`;
    const isOther = String.raw`EmptyDesc.value \in {None, Empty}`;
    expect(await checkAdded(isMember, order, "CONSTANT Zed\n")).toMatchObject(HELD);
    expect(await checkAdded(isOther, order, "CONSTANT Zed\n")).toMatchObject(VIOLATED);
  });

  it("finds the key of an extension's table as TLC does after a constant with its name", async () => {
    const order = `CONSTANT Zed = vals\n${CONSTANT_ORDER}`;
    const invariant = String.raw`"vals" \in DOMAIN LEmptyObject`;
    expect(await checkAdded(invariant, order, "CONSTANT Zed\n")).toMatchObject(HELD);
  });

  for (const names of ["{a, b}", '{"x"}']) {
    it(`checks a refinement whose config sets a constant to ${names}`, async () => {
      const checkLimit = (limit: number) =>
        compileAndCheckEdited(
          REFINEMENT,
          "model.ts",
          [],
          new Map([
            ["Abstract.tla", ABSTRACT],
            ["Abstract.cfg", getAbstractConfig(limit, names)],
          ]),
        );
      expect(await checkLimit(2)).toMatchObject(HELD);
      expect(await checkLimit(1)).toMatchObject({ status: "liveness-violation" });
    });
  }
});

describe("sort the runtime's tables in the CLI", () => {
  const runInDirectory = (files: Record<string, string>, args: string[]) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-tables-"));
    try {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
      return runCli(directory, args);
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  for (const workers of ["1", "2"]) {
    it(`checks a refinement with a constant on ${workers} workers`, () => {
      const result = runInDirectory(
        {
          "model.ts": REFINEMENT,
          "Abstract.tla": ABSTRACT,
          "Abstract.cfg": getAbstractConfig(2, "{a, b}"),
        },
        ["model.ts", "-workers", workers],
      );
      expect(result.stdout).toContain("3 distinct states found");
      expect(result.status).toBe(0);
    });
  }

  it("checks a config whose constants share names with runtime strings", () => {
    const result = runInDirectory(
      {
        "model.ts": `let total = 0;\nexport const add = () => {\n  try {\n    if (total === 2) throw new TypeError("full");\n    total += 1;\n  } catch (error) {\n    if (!(error instanceof TypeError)) throw error;\n  }\n};\n`,
        "model.cfg":
          "CONSTANTS TypeErrorPrototype = TypeErrorPrototype ErrorPrototype = ErrorPrototype\nSPECIFICATION Spec\n",
      },
      ["model.ts", "-config", "model.cfg"],
    );
    expect(result.stdout).toContain("3 distinct states found");
    expect(result.status).toBe(0);
  });
});
