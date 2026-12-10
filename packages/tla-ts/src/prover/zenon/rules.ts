import type { Relations } from "./eqrel";
import {
  addCongruence,
  addMatches,
  addPreunification,
  addReflexivity,
  addStringEqualities,
  addSymmetricMatches,
  addTransitivity,
} from "./equality-rules";
import type { Expr, Expressions } from "./expr";
import type { Index } from "./index-table";
import { insertAll, type Queue } from "./node";
import {
  addAbsurd,
  addAlpha,
  addBeta,
  addClosure,
  addDelta,
  addGamma,
  addJunctionTree,
  addUnfold,
  addUseless,
} from "./propositional-rules";
import { getExtensionNodes } from "./tla/tla";

export interface SearchContext {
  index: Index;
  relations: Relations;
  exprs: Expressions;
}

export type RuleResult = [Queue, boolean];

export type SearchRule = (
  context: SearchContext,
  queue: Queue,
  formula: Expr,
  goalness: number,
) => RuleResult;

const addExtensions: SearchRule = (context, queue, formula, goalness) => {
  const result = getExtensionNodes(context, formula, goalness);
  return [insertAll(queue, result.nodes), result.isStopped];
};

const RULES: SearchRule[] = [
  addAbsurd,
  addClosure,
  addExtensions,
  addJunctionTree,
  addAlpha,
  addBeta,
  addStringEqualities,
  addDelta,
  addGamma,
  addUnfold,
  addReflexivity,
  addPreunification,
  addCongruence,
  addTransitivity,
  addSymmetricMatches,
  addMatches,
  addUseless,
];

export const addNodes = (context: SearchContext, queue: Queue, formula: Expr, goalness: number) => {
  let current = queue;
  for (const rule of RULES) {
    const result = rule(context, current, formula, goalness);
    current = result[0];
    if (result[1]) break;
  }
  return current;
};
