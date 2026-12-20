import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { createSanyError } from "../../src/errors";
import { parseModule } from "../../src/parser";
import { checkPlainModule } from "../../src/plain-module";

describe("checkPlainModule", () => {
  const getLevels = (source: string) =>
    checkPlainModule(parseModule(`---- MODULE M ----\n${source}\n====`), {
      imported: new Map([["C", { key: "C", arity: 0, kind: "Constant" }]]),
      getKey: (name) => `${name}@M`,
      getLevels: () => "declared",
    })?.levels;

  it("keeps a constraint on a parameter an operator ignores", () => {
    const use = getLevels("Keep(p, q) == p\nBox == <<C>>\nSkip == Keep(0, Box)\nUse == Skip")?.[3];
    expect(use?.params).toEqual(new Set());
    expect(use?.allParams).toEqual(new Set(["C"]));
    expect(use?.constraints).toEqual(new Map([["C", 2]]));
  });

  it("rejects a temporal argument that reaches a tuple through a nested call, as SANY does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Pack\nVARIABLE x\nGood == Wrap([]x, x)\nBad == Wrap(x, []x)\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Pack"
            ? "---- MODULE Pack ----\nKeep(first, second) == first\nWrap(left, right) == <<Keep(right, Keep(left, right))>>\n===="
            : undefined,
      }),
    ).rejects.toThrow(
      createSanyError([
        {
          location: "line 5, col 8 to line 5, col 19 of module M",
          message:
            "Level error in applying operator Wrap:\nThe level of argument 2 exceeds the maximum level allowed by the operator.",
        },
      ]),
    );
  });

  it("gives each definition the parameters it reads, and none to one that reads none", () => {
    const levels = getLevels("A == 1\nB == C\nD(x) == x\nE(y) == {C, y}");
    expect(
      levels?.map((item) => ({
        name: item.name,
        params: [...item.params],
        allParams: [...item.allParams],
        appliedParams: item.appliedParams && [...item.appliedParams],
        nonLeibniz: [...item.nonLeibniz],
        conditions: [...item.conditions],
      })),
    ).toEqual([
      {
        name: "A",
        params: [],
        allParams: [],
        appliedParams: undefined,
        nonLeibniz: [],
        conditions: [],
      },
      {
        name: "B",
        params: ["C"],
        allParams: ["C"],
        appliedParams: undefined,
        nonLeibniz: [],
        conditions: [],
      },
      {
        name: "D",
        params: [],
        allParams: [],
        appliedParams: undefined,
        nonLeibniz: [],
        conditions: [],
      },
      {
        name: "E",
        params: ["C"],
        allParams: ["C"],
        appliedParams: undefined,
        nonLeibniz: [],
        conditions: [],
      },
    ]);
  });
});
