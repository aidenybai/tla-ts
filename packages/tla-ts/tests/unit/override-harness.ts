import { check } from "../../src/parallel";
import { getModuleLoader } from "./check-harness";

export const OVERRIDDEN_MODULES = [
  "BagsExt",
  "Combinatorics",
  "DyadicRationals",
  "FiniteSetsExt",
  "Functions",
  "Graphs",
  "SequencesExt",
  "UndirectedGraphs",
];

const loadSequenceModule = getModuleLoader("sequence-overrides");
const loadCommunityModule = getModuleLoader("community-overrides");

export const loadOverriddenModule = (name: string) =>
  loadSequenceModule(name) ?? loadCommunityModule(name);

export const createJavaError = (signature: string, message: string) =>
  `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.${signature},\nbut it produced the following error:\n${message}`;

export const checkOverridden = async (
  modules: string,
  definitions: string,
  config: string,
  overriddenModules: string[],
  coverage: number | undefined,
) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS ${modules}\nIsB(e) == e = 2\nNotBool(e) == e\n${definitions}\n====`,
    config,
    loadModule: loadOverriddenModule,
    overriddenModules: new Set(overriddenModules),
    onPrint: (text) => prints.push(text),
    coverage,
  });
  return { ...result, prints };
};

const printAssumption = async (
  modules: string,
  expression: string,
  overriddenModules: string[],
  coverage: number | undefined,
) => {
  const result = await checkOverridden(
    modules,
    `ASSUME PrintT(${expression})`,
    "",
    overriddenModules,
    coverage,
  );
  return [...result.prints, ...(result.violation ? [result.violation.message] : [])].join("\n");
};

export const printOverridden = (
  modules: string,
  expression: string,
  overriddenModules = OVERRIDDEN_MODULES,
) => printAssumption(modules, expression, overriddenModules, 1);

export const printWithoutCoverage = (modules: string, expression: string) =>
  printAssumption(modules, expression, OVERRIDDEN_MODULES, undefined);

const getRelationCoverage = async (modules: string, definitions: string, relationIndex: number) => {
  const result = await checkOverridden(
    modules,
    definitions,
    "INIT Init\nNEXT Next",
    OVERRIDDEN_MODULES,
    1,
  );
  return result.coverage?.relations
    .at(relationIndex)
    ?.expressions.map(
      (covered) => `${covered.depth} ${covered.location}: ${covered.count}:${covered.cost}`,
    );
};

export const getInitCoverage = (modules: string, set: string, guard: string) =>
  getRelationCoverage(
    modules,
    `VARIABLES x, y\nInit == x = 0 /\\ y = ${set}\nNext == (${guard}) /\\ x' = 1 - x /\\ y' = y`,
    0,
  );

export const getNextCoverage = (modules: string, expression: string) =>
  getRelationCoverage(modules, `VARIABLE x\nInit == x = 0\nNext == ${expression} /\\ x' = x`, -1);
