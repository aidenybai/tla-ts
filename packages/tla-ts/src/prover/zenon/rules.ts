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

export interface RuleState {
  queue: Queue;
}

export type SearchRule = (
  context: SearchContext,
  state: RuleState,
  formula: Expr,
  goalness: number,
) => boolean;

const addExtensions: SearchRule = (context, state, formula, goalness) => {
  const result = getExtensionNodes(context, formula, goalness);
  if (result.nodes.length > 0) state.queue = insertAll(state.queue, result.nodes);
  return result.isStopped;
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
  const state: RuleState = { queue };
  for (let index = 0; index < RULES.length; index++) {
    if (RULES[index](context, state, formula, goalness)) break;
  }
  return state.queue;
};
