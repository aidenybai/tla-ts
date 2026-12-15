import { TlaZenonError } from "../../errors";
import {
  difference,
  IN_ID,
  isApp,
  isDisjoint,
  isMeta,
  isRelation,
  union,
  type Expr,
} from "./expr";
import { getLimitFailure, type Limits } from "./limits";
import { EMPTY_QUEUE, getQueueHead, removeNode, type Node, type Queue } from "./node";
import { stableSort } from "./ocaml";
import type { Definition } from "./parse";
import type { Hypothesis } from "./phrase";
import type { Proof, Rule } from "./proof";
import { addNodes, type SearchContext } from "./rules";

const isTrivial = (context: SearchContext, formula: Expr) =>
  formula.kind === "true" ||
  (formula.kind === "not" && formula.args[0].kind === "false") ||
  (isRelation(formula) &&
    formula.args[0] === formula.args[1] &&
    context.relations.isReflexive(formula.symbol));

const reduceBranch = (context: SearchContext, branch: Expr[]) => {
  const exprs = context.exprs;
  const index = context.index;
  const relations = context.relations;
  const kept: Expr[] = [];
  for (let position = 0; position < branch.length; position++) {
    const formula = branch[position];
    if (
      isTrivial(context, formula) ||
      (formula.kind === "not" &&
        formula.args[0].kind === "app" &&
        formula.args[0].symbolId === IN_ID &&
        formula.args[0].args.length === 2 &&
        formula.args[0].args[1].kind === "var" &&
        formula.args[0].args[1].symbol === "TLA.emptyset")
    )
      continue;
    if (index.isMember(formula) || kept.includes(formula)) continue;
    const atom = formula.kind === "not" ? formula.args[0] : formula;
    if (isRelation(atom) && relations.isSymmetric(atom.symbol)) {
      const swapped = exprs.eapp2ById(atom.symbol, atom.symbolId, atom.args[1], atom.args[0]);
      const reversed = formula.kind === "not" ? exprs.enot(swapped) : swapped;
      if (!index.isMember(reversed) && !kept.includes(reversed)) kept.push(formula);
      continue;
    }
    kept.push(formula);
  }
  if (kept.length > 1) kept.reverse();
  return kept;
};

const isNotMetaEquality = (formula: Expr): boolean => {
  if (formula.kind === "app" && formula.args.length === 2 && formula.symbol === "=")
    return !isMeta(formula.args[0]) && !isMeta(formula.args[1]);
  if (formula.kind === "app" && formula.args.length === 3 && formula.args[0].kind === "var")
    return !(formula.args[0].symbol === "_" && isMeta(formula.args[1]));
  if (formula.kind === "app" && formula.args.length === 2) return !isMeta(formula.args[1]);
  if (formula.kind === "and" || formula.kind === "or")
    return isNotMetaEquality(formula.args[0]) || isNotMetaEquality(formula.args[1]);
  return true;
};

const isNotTrivial = (formula: Expr): boolean => {
  if (formula.kind === "not" && isApp(formula.args[0], "=", 2)) {
    const atom = formula.args[0];
    return !isMeta(atom.args[0]) && !isMeta(atom.args[1]);
  }
  if (formula.kind === "not" && isApp(formula.args[0], "TLA.in", 2)) {
    const atom = formula.args[0];
    if (isMeta(atom.args[0]) && atom.args[1].kind === "var")
      return atom.args[1].symbol === "TLA.emptyset";
    return true;
  }
  if (formula.kind === "and" || formula.kind === "or")
    return isNotTrivial(formula.args[0]) || isNotTrivial(formula.args[1]);
  return true;
};

const countMetas = (formulas: Expr[]) => {
  const metas = new Set(formulas.filter(isNotMetaEquality).flatMap((formula) => formula.metas));
  return [...metas].filter((meta) => meta.metas.length === 0).length;
};

type BranchState = "open" | Proof;

const findOpenBranch = (searchNode: Node, states: BranchState[]) => {
  const last = states.length - 1;
  if (last < 0) return undefined;
  if (states[last] === "open" && searchNode.branches[last].some(isNotMetaEquality)) return last;
  const open: number[] = [];
  for (let index = 0; index <= last; index++) if (states[index] === "open") open.push(index);
  if (open.length <= 1) return open[0];
  const scores = open
    .map((index) => {
      const formulas = searchNode.branches[index];
      return {
        index,
        nontrivial: formulas.filter(isNotTrivial).length,
        metas: countMetas(formulas),
        size: formulas.reduce((total, formula) => total + formula.size, 0),
      };
    })
    .reverse();
  const sorted = stableSort(scores, (left, right) => {
    if (left.nontrivial === 0) return 1;
    if (right.nontrivial === 0) return -1;
    if (left.metas !== right.metas) return right.metas - left.metas;
    return left.size - right.size;
  });
  return sorted[0].index;
};

const isGoodLemma = (rule: Rule) =>
  rule.name !== "close" &&
  rule.name !== "close_refl" &&
  rule.name !== "close_sym" &&
  rule.name !== "false" &&
  rule.name !== "not_true";

interface Frame {
  node: Node;
  queue: Queue;
  states: BranchState[];
  current: number;
}

interface SearchStatistics {
  inferences: number;
  proofNodes: number;
  reusedProofs: Set<Proof>;
}

export type SearchFailure = "exhausted" | "time limit" | "memory limit" | "aborted";

// Zenon gives up once its heap passes 1 GB, which this estimate models.
const getHeapWords = (context: SearchContext, queue: Queue) =>
  2_000_000 + 20 * context.exprs.getCreatedCount() + 1.1 * queue.nodeWords;

const MAX_HEAP_WORDS = 1_000_000_000 / 8;

export const search = (
  context: SearchContext,
  definitions: Definition[],
  hypotheses: Hypothesis[],
  limits: Limits,
  statistics: SearchStatistics,
): Proof | SearchFailure => {
  const index = context.index;
  for (let position = 0; position < definitions.length; position++)
    index.addDefinition(definitions[position]);
  const initialFormulas: Expr[] = [];
  const initialGoalnesses: number[] = [];
  for (let position = 0; position < hypotheses.length; position++) {
    const hypothesis = hypotheses[position];
    if (!initialFormulas.includes(hypothesis.formula)) {
      initialFormulas.push(hypothesis.formula);
      initialGoalnesses.push(hypothesis.goalness);
    }
  }
  initialFormulas.reverse();
  initialGoalnesses.reverse();

  const stack: Frame[] = [];
  let forms: Expr[] = initialFormulas;
  let formGoalnesses: number[] | undefined = initialGoalnesses;
  let formGoalness = 0;
  let formIndex = 0;
  let queue = EMPTY_QUEUE;

  const makeResult = (searchNode: Node, states: BranchState[]): Proof => {
    let conclusions: Expr[] = [];
    const subproofs: Proof[] = [];
    for (let branchIndex = 0; branchIndex < states.length; branchIndex++) {
      const state = states[branchIndex];

      if (state === "open") throw new TlaZenonError("Zenon: an open branch in a closed node");
      subproofs.push(state);
      conclusions = union(
        difference(state.conclusions, searchNode.branches[branchIndex]),
        conclusions,
      );
    }
    statistics.proofNodes++;
    const proof: Proof = {
      conclusions: union(searchNode.conclusions, conclusions),
      rule: searchNode.rule,
      uses: searchNode.conclusions,
      subproofs,
    };
    if (isGoodLemma(searchNode.rule)) index.addLemma(proof);
    return proof;
  };

  const advance = (
    searchNode: Node,
    nodeQueue: Queue,
    states: BranchState[],
  ): Proof | undefined => {
    let currentNode = searchNode;
    let currentQueue = nodeQueue;
    let currentStates = states;
    for (;;) {
      const open = findOpenBranch(currentNode, currentStates);
      if (open !== undefined) {
        stack.push({
          node: currentNode,
          queue: currentQueue,
          states: currentStates,
          current: open,
        });
        forms = currentNode.branches[open];
        formGoalnesses = undefined;
        formGoalness = currentNode.goalness;
        formIndex = 0;
        queue = currentQueue;
        return undefined;
      }
      const result = makeResult(currentNode, currentStates);
      const closed = unwind(result);
      if (closed !== undefined) return closed;
      const frame = stack[stack.length - 1];
      currentNode = frame.node;
      currentQueue = frame.queue;
      currentStates = frame.states;
      stack.pop();
    }
  };

  const unwind = (proof: Proof): Proof | undefined => {
    for (;;) {
      const frame = stack.pop();
      if (frame === undefined) return proof;
      const branch = frame.node.branches[frame.current];
      for (let position = branch.length - 1; position >= 0; position--)
        if (index.isMember(branch[position])) index.remove(branch[position]);
      if (isDisjoint(branch, proof.conclusions)) continue;
      frame.states[frame.current] = proof;
      stack.push(frame);
      return undefined;
    }
  };

  for (;;) {
    const limitFailure = getLimitFailure(limits);
    if (limitFailure !== undefined) return limitFailure;
    if (getHeapWords(context, queue) > MAX_HEAP_WORDS) return "memory limit";
    if (formIndex < forms.length) {
      const formula = forms[formIndex];
      const goalness = formGoalnesses !== undefined ? formGoalnesses[formIndex] : formGoalness;
      formIndex++;
      if (isTrivial(context, formula)) continue;
      index.add(formula, goalness);
      queue = addNodes(context, queue, formula, goalness);
      continue;
    }
    const head = getQueueHead(queue);
    const lemma = head === undefined || isGoodLemma(head.rule) ? index.searchLemma() : undefined;
    if (lemma !== undefined) {
      statistics.reusedProofs.add(lemma);
      const closed = unwind(lemma);
      if (closed !== undefined) return closed;
      const frame = stack[stack.length - 1];
      stack.pop();
      const result = advance(frame.node, frame.queue, frame.states);
      if (result !== undefined) return result;
      continue;
    }
    for (;;) {
      statistics.inferences++;
      const removed = removeNode(queue);
      if (removed === undefined) return "exhausted";
      queue = removed[1];
      const popped = removed[0];
      if (popped.materialize !== undefined) popped.materialize(popped);
      const branches = popped.branches;
      const reduced: Expr[][] = [];
      let isDead = false;
      for (let branchIndex = 0; branchIndex < branches.length; branchIndex++) {
        const reducedBranch = reduceBranch(context, branches[branchIndex]);
        if (reducedBranch.length === 0) {
          isDead = true;
          break;
        }
        reduced.push(reducedBranch);
      }
      if (isDead) continue;
      const searchNode = { ...popped, branches: reduced };
      const result = advance(
        searchNode,
        queue,
        reduced.map((): BranchState => "open"),
      );
      if (result !== undefined) return result;
      break;
    }
  }
};
