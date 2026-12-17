import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, type CheckProgress, TlaUnsupportedError } from "../../src";
import { createSanyError } from "../../src/errors";

const DIRECTORY = join(import.meta.dirname, "../fixtures/overrides");

const loadClass = (name: string) => {
  const path = join(DIRECTORY, `${name}.class`);
  return existsSync(path) ? readFileSync(path) : undefined;
};

const PARAMETERIZED = "---- MODULE Overrides ----\nCONSTANT N\nFlag == N = {}\nG == Flag\n====";

const checkMatched = async (source: string, config: string, modules: Map<string, string>) => {
  const matched: string[] = [];
  const result = await check({
    source,
    config,
    loadModule: (name) => modules.get(name),
    loadClass,
    onProgress: (progress) => {
      if (progress.kind === "java-override" && progress.isMatched) matched.push(progress.operator);
    },
  });
  return [result.status, result.violation?.name, matched];
};

describe("Java module overrides match TLC", () => {
  it("replaces each operator with the method of the same name and arity", async () => {
    const result = await check({
      source: readFileSync(join(DIRECTORY, "Overrides.tla"), "utf8"),
      config: "",
      loadClass,
    });
    expect(result.status).toBe("success");
  });

  it("reports whether each method matches an operator as it loads the class", async () => {
    const overrides: Extract<CheckProgress, { kind: "java-override" }>[] = [];
    await check({
      source: readFileSync(join(DIRECTORY, "Overrides.tla"), "utf8"),
      config: "",
      loadClass,
      onProgress: (progress) => {
        if (progress.kind === "java-override") overrides.push(progress);
      },
    });
    expect(overrides.toSorted((left, right) => (left.operator < right.operator ? -1 : 1))).toEqual(
      [
        ["Computed", "()", false],
        ["Flag", "()", true],
        ["Large", "()", true],
        ["Mismatch", "(tlc2.value.impl.Value)", false],
        ["Name", "()", true],
        ["Small", "()", true],
        ["Twice", "(tlc2.value.impl.Value)", true],
      ].map((entry) => ({
        kind: "java-override",
        module: "Overrides",
        operator: entry[0],
        signature: `public static tlc2.value.impl.Value Overrides.${entry[0]}${entry[1]}`,
        isMatched: entry[2],
      })),
    );
  });

  it.each([
    [
      "an extended module's LOCAL INSTANCE",
      "EXTENDS Mid\nASSUME MidFlag",
      "assumption-violation",
      "line 3, col 8 to line 3, col 14 of module Root",
      false,
    ],
    [
      "a named INSTANCE",
      "O == INSTANCE Overrides\nASSUME O!Flag",
      "assumption-violation",
      "line 3, col 8 to line 3, col 13 of module Root",
      false,
    ],
    [
      "the root's LOCAL INSTANCE",
      "LOCAL INSTANCE Overrides\nASSUME Flag",
      "success",
      undefined,
      true,
    ],
  ])(
    "overrides an operator reached through %s only where the root sees its name",
    async (_name, body, status, assumption, isFlagMatched) => {
      expect(
        await checkMatched(
          `---- MODULE Root ----\n${body}\n====`,
          "",
          new Map([
            ["Overrides", "---- MODULE Overrides ----\nFlag == FALSE\n===="],
            ["Mid", "---- MODULE Mid ----\nLOCAL INSTANCE Overrides\nMidFlag == Flag\n===="],
          ]),
        ),
      ).toEqual([status, assumption, isFlagMatched ? ["Flag"] : []]);
    },
  );

  it("overrides no operator the root sees through an unnamed INSTANCE with substitutions", async () => {
    expect(
      await checkMatched(
        "---- MODULE Root ----\nINSTANCE Overrides WITH N <- {1}\nASSUME Flag\n====",
        "",
        new Map([["Overrides", PARAMETERIZED]]),
      ),
    ).toEqual(["assumption-violation", "line 3, col 8 to line 3, col 11 of module Root", []]);
  });

  it("overrides an instance's copy of an operator that reads a substitution", async () => {
    expect(
      await checkMatched(
        "---- MODULE Root ----\nEXTENDS Overrides\nO == INSTANCE Overrides WITH N <- {1}\nASSUME O!G /\\ O!Flag /\\ \\A i \\in {1} : O!Flag\n====",
        "CONSTANT N = {}",
        new Map([["Overrides", PARAMETERIZED]]),
      ),
    ).toEqual(["success", undefined, ["Flag"]]);
  });

  it("counts a substitution's level only where a Java override leaves it read", async () => {
    const constantInvariants: string[] = [];
    const result = await check({
      source:
        "---- MODULE Root ----\nEXTENDS Overrides\nVARIABLE x\nO == INSTANCE Overrides WITH N <- {x}\nInit == x = 0\nNext == UNCHANGED x\nInv == O!G\n====",
      config: "CONSTANT N = {}\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: () => PARAMETERIZED,
      loadClass,
      onProgress: (progress) => {
        if (progress.kind === "constant-level-invariant") constantInvariants.push(progress.name);
      },
    });
    expect([result.status, constantInvariants]).toEqual(["success", ["Inv"]]);
  });

  it.each([
    [
      "Flag <- [Overrides] Other",
      "O == INSTANCE Overrides\nOther == FALSE\nASSUME O!Flag",
      "assumption-violation",
      "line 5, col 8 to line 5, col 13 of module Root",
    ],
    ["Flag = [Root] FALSE", "ASSUME Flag", "success", undefined],
  ])(
    "applies a Java override after a module's configured values and before its substitutions: %s",
    async (constant, body, status, assumption) => {
      expect(
        await checkMatched(
          `---- MODULE Root ----\nEXTENDS Overrides\n${body}\n====`,
          `CONSTANT ${constant}`,
          new Map([["Overrides", "---- MODULE Overrides ----\nFlag == FALSE\n===="]]),
        ),
      ).toEqual([status, assumption, ["Flag"]]);
    },
  );

  it.each([
    ["", "<<3, -2, 3, -2>>"],
    ["CONSTANT Small = [Overrides] 42", "<<3, -2, 3, -2>>"],
    ["CONSTANT Twice = [Overrides] 9", "<<3, -2, 3, -2>>"],
    ["CONSTANT Twice(5) = [Overrides] 9", "<<3, -2, 3, -2>>"],
    ["CONSTANT Small = [Root] 42", "<<3, -2, 3, -2>>"],
    ["CONSTANT Twice = [Root] 9", "<<3, -2, 3, -2>>"],
    ["CONSTANT Twice(5) = [Root] 9", "<<3, -2, 3, -2>>"],
    ["CONSTANT Small <- [Overrides] Other", "<<77, -2, 77, -2>>"],
    ["CONSTANT Small <- Other", "<<77, -2, 3, -2>>"],
    ["CONSTANT Small = 42", "<<42, -2, 3, -2>>"],
    ["CONSTANT Twice = 9", "<<3, 9, 3, -2>>"],
    ["CONSTANT Twice(5) = 9", "<<3, 9, 3, -2>>"],
    ["CONSTANT Small = 42 Small = [Overrides] 50", "<<42, -2, 3, -2>>"],
    ["CONSTANT Twice(5) = [Overrides] 9 Twice(5) = 8", "<<3, 8, 3, -2>>"],
  ])(
    "gives Small, Twice(5) and their copies in an instance what TLC does under %j, as a Java override replaces a [Mod] value or table",
    async (constants, printed) => {
      const prints: string[] = [];
      await check({
        source:
          "---- MODULE Root ----\nEXTENDS Overrides, TLC\nVARIABLE x\nOther == 77\nI == INSTANCE Overrides\nASSUME PrintT(<<Small, Twice(5), I!Small, I!Twice(5)>>)\nInit == x = 0\nNext == x' = x\n====",
        config: `${constants}\nINIT Init\nNEXT Next`,
        loadModule: (name) =>
          name === "Overrides"
            ? "---- MODULE Overrides ----\nEXTENDS Integers\nSmall == 0\nTwice(n) == 2 * n\n===="
            : undefined,
        loadClass,
        onPrint: (text) => prints.push(text),
      });
      expect(prints).toEqual([printed]);
    },
  );

  it.each([
    [
      "unknown operator",
      "Flag == Undefined",
      "VARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nASSUME Flag",
      "line 2, col 9 to line 2, col 17 of module Overrides",
      "Unknown operator: `Undefined'.",
    ],
    [
      "level error",
      "VARIABLE x\nFlag == x' = x",
      "Init == x = 0\nNext == UNCHANGED x\nASSUME Flag",
      "line 5, col 1 to line 5, col 11 of module Root",
      "Level error: assumptions must be level 0 (Constant), \nbut this one has level 2.",
    ],
  ])(
    "reports SANY's %s in the TLA+ body a Java override replaces",
    async (_name, overridden, body, location, message) => {
      await expect(
        check({
          source: `---- MODULE Root ----\nEXTENDS Overrides\n${body}\n====`,
          config: "",
          loadModule: () => `---- MODULE Overrides ----\n${overridden}\n====`,
          loadClass,
        }),
      ).rejects.toThrow(createSanyError([{ location, message }]));
    },
  );

  it("rejects an override whose method computes its value", async () => {
    await expect(
      check({
        source: "---- MODULE Overrides ----\nComputed == 0\nASSUME Computed = 7\n====",
        config: "",
        loadClass,
      }),
    ).rejects.toThrow(TlaUnsupportedError);
  });

  it("keeps a LOCAL definition of a RECURSIVE operator from its override, which TLC loads through SANY's leak", async () => {
    const matched: string[] = [];
    const result = await check({
      source: "---- MODULE Root ----\nEXTENDS Overrides\nASSUME Double(5) = 10\n====",
      config: "",
      loadModule: (name) =>
        name === "Overrides"
          ? "---- MODULE Overrides ----\nEXTENDS Integers\nRECURSIVE Twice(_)\nLOCAL Twice(n) == 2 * n\nDouble(n) == Twice(n)\n===="
          : undefined,
      loadClass,
      onProgress: (progress) => {
        if (progress.kind === "java-override" && progress.isMatched)
          matched.push(progress.operator);
      },
    });
    expect([result.status, matched]).toEqual(["success", []]);
  });

  it("keeps the definitions of a spec's own module named like a module of JS.tla", async () => {
    const result = await check({
      source:
        "---- MODULE Root ----\nEXTENDS ESCanonical\nVARIABLE x\nInit == x = CanonicalStateOf(1, 2, 3)\nNext == UNCHANGED x\nInv == x = <<1, 2, 3>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "ESCanonical"
          ? "---- MODULE ESCanonical ----\nCanonicalStateOf(state, initial, files) == <<state, initial, files>>\n===="
          : undefined,
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });
});
