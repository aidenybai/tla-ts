import type { Expression } from "./ast";
import type { Environment } from "./evaluate";

// SANY names an operator by the first of its synonyms, so TLC's defns holds \leq where tla-ts's lexer writes <=.
const SANY_NAMES = new Map([
  ["<=", "\\leq"],
  [">=", "\\geq"],
]);

export const getSanyName = (name: string) => SANY_NAMES.get(name) ?? name;

// Deviation from TLC: SpecProcessor#processModuleOverrides puts a standard module's Java override over a root definition of the same name.
export const getRootKey = (name: string, environment: Environment) =>
  environment.rootKeys.get(name) ?? name;

export const SEARCHED_NEXT = "SearchedNext";

export const hasSearchedNext = (environment: Environment): boolean =>
  environment.runtimeModules.size > 0 && environment.rootKeys.has(SEARCHED_NEXT);

export const getSearchedKey = (key: string, environment: Environment): string =>
  key === getRootKey("Next", environment) && hasSearchedNext(environment)
    ? getRootKey(SEARCHED_NEXT, environment)
    : key;

export const getSearchedNext = (expression: Expression, environment: Environment): Expression => {
  if (expression.kind !== "Identifier") return expression;
  const key = getSearchedKey(expression.name, environment);
  return key === expression.name ? expression : { ...expression, name: key };
};
