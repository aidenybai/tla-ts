import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { checkPlainModule, type PlainContext } from "../../src/plain-module";
import {
  apply,
  boundIn,
  caseOf,
  codeUnits,
  defineOperator,
  except,
  exceptAt,
  exists,
  functionOf,
  installCodeStore,
  letIn,
  pathTo,
  recordOf,
  tuple,
} from "../../src/typescript/spec/code-store";
import { layOutStoredModule } from "../../src/typescript/spec/code-tree";

const CONTEXT: PlainContext = {
  imported: new Map([["C", { key: "C", arity: 0, kind: "Constant" }]]),
  getKey: (name) => `${name}@M`,
  getLevels: () => "declared",
};

const getStoredParts = () => [
  "---- MODULE M ----",
  defineOperator("Id", ["x"], "x"),
  defineOperator(
    "Pick",
    ["s"],
    letIn(
      [defineOperator("r", [], apply("Id", ["s"]))],
      caseOf(
        [[apply("Id", ["C"]), "r"]],
        functionOf(
          [boundIn("i", "s")],
          recordOf([
            ["a", "i"],
            ["b", "C"],
          ]),
        ),
      ),
    ),
  ),
  defineOperator(
    "Edit",
    ["f"],
    except("f", [[[pathTo("a"), pathTo(["C"])], apply("Id", [exceptAt()])]]),
  ),
  defineOperator(
    "Some",
    ["s"],
    exists([boundIn("e", "s")], apply("Pick", [tuple(["e", codeUnits("ab")])])),
  ),
  "====",
  "",
];

const getSyntax = (value: unknown) =>
  JSON.stringify(value, (key, item: unknown) => (key === "location" ? undefined : item));

describe("checkPlainModule", () => {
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

  it("gives a stored module the levels and names that its trees get, and builds no body", () => {
    installCodeStore();
    const parts = getStoredParts();
    const lazy = layOutStoredModule("M", parts);
    const eager = layOutStoredModule("M", parts);
    const eagerLevels = checkPlainModule(eager.module, CONTEXT, true)?.levels;
    const checked = checkPlainModule(lazy.module, CONTEXT, true, lazy.bodies);
    expect(eagerLevels).toHaveLength(4);
    expect(checked?.levels).toEqual(eagerLevels);
    expect(lazy.bodies.unbuilt.size).toBe(4);
    lazy.bodies.resolution = checked?.resolution;
    expect(getSyntax(lazy.module.definitions)).toBe(getSyntax(eager.module.definitions));
    expect(lazy.bodies.unbuilt.size).toBe(0);
  });
});
