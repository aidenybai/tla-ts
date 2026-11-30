import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { checkPlainModule } from "../../src/plain-module";

describe("checkPlainModule", () => {
  // A module that reads the constant C of a module it extends.
  const getLevels = (source: string) =>
    checkPlainModule(parseModule(`---- MODULE M ----\n${source}\n====`), {
      imported: new Map([["C", { key: "C", arity: 0, kind: "Constant" }]]),
      getKey: (name) => `${name}@M`,
      getLevels: () => "declared",
    })?.levels;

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
