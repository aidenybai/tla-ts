import { describe, expect, it } from "vite-plus/test";
import { getChildren, type Definition, type Expression } from "../../src/ast";
import { parseConfig } from "../../src/config";
import { createDefinitionFacts, getReferencedDefinitions } from "../../src/dependencies";
import { LayeredDefinitions } from "../../src/environment";
import { parseModule } from "../../src/parser";
import { checkPlainModule, resolveAcceptedModule } from "../../src/plain-module";
import { createCheckEnvironment } from "../../src/search";

const DEPTH = 10_000;

const deepen = (node: Expression) => {
  if (node.kind !== "Let" || node.definitions[0].name !== "step" || node.body.kind !== "If") {
    for (const child of getChildren(node)) deepen(child);
    return;
  }
  for (let depth = 0; depth < DEPTH; depth++) {
    node.body.alternative = {
      ...node,
      definitions: [{ ...node.definitions[0], name: `step${depth}` }],
      body: { ...node.body },
    };
  }
};

const deepenDefinition = (definition: Definition | undefined) => {
  if (definition?.kind !== "Operator") throw new Error("the model has no such operator");
  deepen(definition.body);
  return definition;
};

const getNodes = (node: Expression): Expression[] => [node, ...getChildren(node).flatMap(getNodes)];

const getFunctionBodies = (node: Expression) =>
  node.kind === "FunctionConstruction"
    ? [node.body]
    : node.kind === "Let"
      ? node.definitions.flatMap((inner) => (inner.kind === "Function" ? [inner.body] : []))
      : [];

const STEP = "LET step == 1 IN IF TRUE THEN 0 ELSE";

const createDeepDefinition = (operator: string) => {
  const environment = createCheckEnvironment(
    parseConfig("INIT Init\nNEXT Next\nCONSTANT limit = 1"),
    {
      source: `---- MODULE M ----
EXTENDS TLC
CONSTANT limit
VARIABLE x
Last == limit
Varying == [index \\in {1} |-> RandomElement({1, 2})]
${operator}
Init == x = 0
Next == x' = x
====`,
    },
    () => {},
  ).specification.environment;
  const getDefinition = (name: string) =>
    [...environment.definitions.values()].find((definition) => definition.name.startsWith(name));
  const definition = getDefinition("Deep");
  const functionBodies = definition ? getNodes(definition.body).flatMap(getFunctionBodies) : [];
  return { environment, getDefinition, functionBodies, deep: deepenDefinition(definition) };
};

describe("a definition of 10,000 nested LETs and IFs", () => {
  it("has the level of its last branch", () => {
    const model = createDeepDefinition(`Deep == ${STEP} Last`);
    const levels = model.environment.sanyLevels.analyzeDefinition(model.deep, new Map());
    expect(levels.level).toBe(0);
    expect([...levels.params]).toEqual(["limit@M"]);
  });

  it("refers to the definition in its last branch", () => {
    const model = createDeepDefinition(`Deep == ${STEP} Last`);
    expect(getReferencedDefinitions([model.deep.body], model.environment)).toEqual([
      model.getDefinition("Last"),
    ]);
  });

  it.each([
    [
      "takes a random value from its last branch",
      `Deep == LET inner == ${STEP} RandomElement({1, 2}) IN [index \\in {1} |-> inner]`,
    ],
    [
      "takes an outer random value in its last branch",
      `Deep == LET outer == RandomElement({1, 2}) inner == ${STEP} outer IN [index \\in {1} |-> inner]`,
    ],
    [
      "makes a function of a random value in its last branch",
      `Deep == ${STEP} LET outer == RandomElement({1, 2}) IN [index \\in {1} |-> outer]`,
    ],
    [
      "makes a function of its parameter in its last branch",
      `Deep(param) == ${STEP} [index \\in {1} |-> param]`,
    ],
    [
      "reads its parameter in the last branch of a function",
      `Deep(param) == LET inner[index \\in {1}] == ${STEP} param IN inner`,
    ],
  ])("%s", (_name, operator) => {
    const model = createDeepDefinition(operator);
    const varying = model.getDefinition("Varying");
    if (varying === undefined) throw new Error("the model has no Varying");
    const facts = createDefinitionFacts(
      {
        ...model.environment,
        definitions: new LayeredDefinitions().set("Deep", model.deep).set("Varying", varying),
      },
      [],
    );
    expect(model.functionBodies.map(facts.isVaryingBody)).toEqual([true]);
  });

  it("unites sets in its last branch", () => {
    const model = createDeepDefinition(
      `Deep(param) == LET inner == ${STEP} UNION {param} IN inner`,
    );
    const facts = createDefinitionFacts(
      { ...model.environment, definitions: new LayeredDefinitions().set("Deep", model.deep) },
      [],
    );
    const isStreamed = getChildren(model.deep.body).map(facts.isStreamedBody);
    expect(isStreamed).toEqual([true, false]);
  });

  it("is resolved up to its last branch", () => {
    const module = parseModule(`---- MODULE M ----\nLast == 1\nDeep == ${STEP} Last\n====`);
    const last = getNodes(module.definitions[1].body).find(
      (node) => node.kind === "Identifier" && node.name === "Last",
    );
    deepenDefinition(module.definitions[1]);
    resolveAcceptedModule(module, new Map(), (name) => `${name}@M`);
    expect(last).toMatchObject({ name: "Last@M" });
  });

  it("has the levels of a plain module's definition", () => {
    const module = parseModule(`---- MODULE M ----\nLast == C\nDeep == ${STEP} Last\n====`);
    deepenDefinition(module.definitions[1]);
    const levels = checkPlainModule(module, {
      imported: new Map(
        ["TRUE", "C"].map((name) => [name, { key: name, arity: 0, kind: "Constant" }]),
      ),
      getKey: (name) => `${name}@M`,
      getLevels: () => "declared",
    })?.levels;
    expect(levels?.[1].params).toEqual(new Set(["TRUE", "C"]));
  });
});
