import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, type CheckOptions } from "../../src";
import { checkSequentially } from "../../src/check";
import type { TlcVersion } from "../../src/tlc/version";

export const FIXTURES = join(import.meta.dirname, "../fixtures");

export const checkFixture = (
  directory: string,
  name: string,
  configName = name,
  options: Partial<CheckOptions> = {},
) =>
  check({
    source: readFileSync(join(FIXTURES, directory, `${name}.tla`), "utf8"),
    config: readFileSync(join(FIXTURES, directory, `${configName}.cfg`), "utf8"),
    ...options,
  });

export const getModuleLoader = (directory: string) => (name: string) => {
  const path = join(FIXTURES, directory, `${name}.tla`);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
};

export const checkModule = (body: string, config = "") =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x\n${body}\n====`,
    config: `${config}\nINIT Init\nNEXT Next`,
  });

export const formatCallStackLines = (result: Awaited<ReturnType<typeof check>>) =>
  result.failure?.callStack
    ?.filter((expression, index, stack) => expression !== stack[index - 1])
    .map((expression) => {
      const range = expression.location.range;
      return range
        ? `Line ${range.start.line}, column ${range.start.column} to line ${range.end.line}, column ${range.end.column} in ${range.module}`
        : "";
    });

export const formatFingerprintLines = (result: Awaited<ReturnType<typeof check>>) =>
  result.failure?.fingerprint?.sources.map((source) => {
    const range = source.location.range;
    return range
      ? `line ${range.start.line}, col ${range.start.column} to line ${range.end.line}, col ${range.end.column} of module ${range.module}`
      : "";
  });

export const checkInitAndNext = async (modules: string, expression: string) => {
  const [init, next] = await Promise.all(
    ["Init", "Next"].map((where) =>
      check({
        source: `---- MODULE M ----\nEXTENDS ${modules}\nVARIABLE x\nInit == x = 0${where === "Init" ? ` /\\ PrintT(${expression})` : ""}\nNext == x < 2 /\\ x' = x + 1${where === "Next" ? ` /\\ PrintT(${expression})` : ""}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ),
  );
  return [
    init.failure?.message,
    init.failure?.exitCode,
    init.generatedStates,
    next.failure?.message,
    next.failure?.exitCode,
    next.generatedStates,
  ];
};

export const checkSteps = (definitions: string, config: string, version?: TlcVersion) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\n${definitions}\n====`,
    config,
    version,
  });

export const formatCoverage = (result: Awaited<ReturnType<typeof check>>) =>
  result.coverage?.relations.map((relation) =>
    relation.expressions.map(
      (expression) =>
        `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}${expression.cost > 0 ? `:${expression.cost}` : ""}`,
    ),
  );

/** Checks a specification, and tells whether the compiled checker left it to the interpreter. */
export const checkOnTier = async (options: CheckOptions) => {
  let isTierDeclined = false;
  const markTierDeclined = () => {
    isTierDeclined = true;
    return undefined;
  };
  const result = await checkSequentially(
    options,
    0,
    { now: () => 0 },
    { checkInParallel: markTierDeclined },
  );
  return {
    isTierDeclined,
    counts: [result.generatedStates, result.distinctStates, result.depth],
    message: result.failure?.message,
  };
};
