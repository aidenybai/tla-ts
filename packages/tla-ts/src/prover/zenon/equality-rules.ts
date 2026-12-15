import { TlaZenonError } from "../../errors";
import {
  EQ_ID,
  IN_ID,
  isNegatedRelation,
  isRelation,
  isMeta,
  preunify,
  type Expr,
  type NegatedRelationExpr,
  type NotExpr,
  type RelationExpr,
  type Expressions,
  getStringValue,
} from "./expr";
import { getHead } from "./index-table";
import { insertNode, type Priority, type Queue, insertAll, makeNode } from "./node";
import { makeRelationRule, makeRule } from "./proof";
import type { SearchContext, SearchRule } from "./rules";

const makeInequalities = (exprs: Expressions, left: Expr[], right: Expr[]) => {
  // eslint-disable-next-line unicorn/no-new-array
  const result = new Array<Expr[]>(left.length);
  for (let index = 0; index < left.length; index++) {
    result[index] = [exprs.eneq(left[index], right[index])];
  }
  return result;
};

const makeInstance = (
  exprs: Expressions,
  queue: Queue,
  quantified: Expr,
  term: Expr,
  goalness: number,
): Queue => {
  if (quantified.kind === "all") {
    const instance = exprs.substitute([[quantified.args[0], term]], quantified.args[1]);
    return insertNode(
      queue,
      makeNode(
        [quantified],
        makeRule("all", [quantified, term]),
        { instance: quantified },
        goalness,
        [[instance]],
      ),
    );
  }
  if (quantified.kind === "ex") {
    const instance = exprs.substitute([[quantified.args[0], term]], exprs.enot(quantified.args[1]));
    const negated = exprs.enot(quantified);
    return insertNode(
      queue,
      makeNode([negated], makeRule("not_ex", [negated, term]), { instance: quantified }, goalness, [
        [instance],
      ]),
    );
  }
  if (quantified.kind === "app") return queue;
  throw new TlaZenonError("Zenon: make_inst on a formula that isn't quantified");
};

const isGoodMatch = (left: Expr, right: Expr): boolean => {
  if (left.kind === "meta" || right.kind === "meta") return true;
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case "var":
    case "app":
      return left.symbolId === right.symbolId;
    case "not":
      return right.kind === "not" && isGoodMatch(left.args[0], right.args[0]);
    case "and":
    case "or":
    case "imply":
    case "equiv": {
      const rightArgs: Expr[] = right.args;
      return isGoodMatch(left.args[0], rightArgs[0]) || isGoodMatch(left.args[1], rightArgs[1]);
    }
    case "true":
    case "false":
      return true;
    case "tau":
      return left === right;
    default:
      return false;
  }
};

const createNotEquivNode = (
  exprs: Expressions,
  isSymmetric: boolean,
  atom: Expr,
  posGoalness: number,
  negation: NotExpr,
  negGoalness: number,
) => {
  const negated = negation.args[0];
  const args: Expr[] = atom.args;
  const negatedArgs: Expr[] = negated.args;
  if (
    atom.kind === "app" &&
    atom.symbolId === IN_ID &&
    args.length === 2 &&
    args[1].kind === "var" &&
    negatedArgs.length === 2 &&
    args[1] !== negatedArgs[1] &&
    !isMeta(args[0]) &&
    !isMeta(args[1]) &&
    !isMeta(negatedArgs[0]) &&
    !isMeta(negatedArgs[1]) &&
    args[0] !== negatedArgs[0]
  )
    return undefined;
  if ((isSymmetric && negatedArgs.length !== 2) || args.length !== negatedArgs.length)
    return undefined;
  let isGood = true;
  for (let index = 0; index < args.length; index++) {
    if (!isGoodMatch(args[index], negatedArgs[index])) {
      isGood = false;
      break;
    }
  }
  const priority: Priority = isGood
    ? atom.symbolId === EQ_ID
      ? "arity_eq"
      : "arity"
    : { instance: atom };
  return makeNode(
    [atom, negation],
    isSymmetric
      ? makeRelationRule("p_not_p_sym", atom.symbol, [atom, negation])
      : makeRule("p_not_p", [atom, negation]),
    priority,
    posGoalness < negGoalness ? posGoalness : negGoalness,
    makeInequalities(exprs, isSymmetric ? [args[1], args[0]] : args, negatedArgs),
  );
};

export const addStringEqualities: SearchRule = (context, state, formula, goalness) => {
  const exprs = context.exprs;
  if (formula.kind !== "app" || formula.symbolId !== EQ_ID || formula.args.length !== 2)
    return false;
  const isRightString = getStringValue(formula.args[1]) !== undefined;
  if (!isRightString && getStringValue(formula.args[0]) === undefined) return false;
  const string = isRightString ? formula.args[1] : formula.args[0];
  const term = isRightString ? formula.args[0] : formula.args[1];
  const names = isRightString
    ? (["stringdiffll", "stringdifflr"] as const)
    : (["stringdiffrl", "stringdiffrr"] as const);
  let current = state.queue;
  const visit = (name: (typeof names)[number], isReversed: boolean, pairs: [Expr, string][]) => {
    for (const pair of pairs) {
      const otherString = exprs.eapp1("$string", exprs.evar(pair[1]));
      const equality = exprs.eeq(
        isReversed ? otherString : pair[0],
        isReversed ? pair[0] : otherString,
      );
      if (string === otherString) continue;
      current = insertNode(
        current,
        makeNode(
          [formula, equality],
          makeRule(name, [term, string, pair[0], otherString]),
          "prop",
          goalness,
          [[exprs.eneq(term, pair[0])]],
        ),
      );
    }
  };
  visit(names[0], false, context.index.getStringEqualities());
  visit(names[1], true, context.index.getReversedStringEqualities());
  state.queue = current;
  return false;
};

export const addReflexivity: SearchRule = (context, state, formula, goalness) => {
  const exprs = context.exprs;
  if (formula.kind !== "not") return false;
  const atom = formula.args[0];
  if (atom.kind !== "app" || atom.args.length !== 2) return false;
  const left = atom.args[0];
  const right = atom.args[1];
  if (atom.symbolId !== EQ_ID) {
    if (!context.relations.isReflexive(atom.symbol)) return false;
    state.queue = insertNode(
      state.queue,
      makeNode(
        [formula],
        makeRelationRule("refl", atom.symbol, [left, right]),
        "arity",
        goalness,
        [[exprs.eneq(left, right)]],
      ),
    );
    return false;
  }
  if (left.kind === "meta" && right.kind === "meta") {
    state.queue = makeInstance(
      exprs,
      makeInstance(exprs, state.queue, right.args[0], left, goalness),
      left.args[0],
      right,
      goalness,
    );
    return false;
  }
  if (left.kind === "meta") state.queue = makeInstance(exprs, state.queue, left.args[0], right, goalness);
  else if (right.kind === "meta")
    state.queue = makeInstance(exprs, state.queue, right.args[0], left, goalness);
  return false;
};

export const addPreunification: SearchRule = (context, state, formula, goalness) => {
  const matches =
    formula.kind === "not" && formula.args[0].kind === "app"
      ? context.index.getPositive(formula.args[0].symbol)
      : formula.kind === "app"
        ? context.index.getNegative(formula.symbol)
        : undefined;
  if (matches === undefined) return false;
  let current = state.queue;
  for (let matchIndex = matches.length - 1; matchIndex >= 0; matchIndex--) {
    const pairs = preunify(matches[matchIndex], formula);
    for (let pairIndex = 0; pairIndex < pairs.length; pairIndex++)
      current = makeInstance(
        context.exprs,
        current,
        pairs[pairIndex][0],
        pairs[pairIndex][1],
        Math.min(goalness, context.index.getGoalness(matches[matchIndex])),
      );
  }
  state.queue = current;
  return false;
};

export const addCongruence: SearchRule = (context, state, formula, goalness) => {
  const exprs = context.exprs;
  if (formula.kind !== "not") return false;
  const eq = formula.args[0];
  if (eq.kind !== "app" || eq.symbolId !== EQ_ID || eq.args.length !== 2) return false;
  const left = eq.args[0];
  const right = eq.args[1];
  const leftString = getStringValue(left);
  const rightString = getStringValue(right);
  if (leftString !== undefined && rightString !== undefined && leftString !== rightString)
    return false;
  if (left.kind !== "app" || right.kind !== "app" || left.symbolId !== right.symbolId)
    return false;
  if (left.args.length !== right.args.length) return false;
  state.queue = insertNode(
    state.queue,
    makeNode(
      [formula],
      makeRule("not_equal", [left, right]),
      "arity",
      goalness,
      makeInequalities(exprs, left.args, right.args),
    ),
  );
  return false;
};

const makeTransNode = (
  exprs: Expressions,
  isSymmetric: boolean,
  atom: RelationExpr,
  posGoalness: number,
  negation: NegatedRelationExpr,
  negGoalness: number,
) => {
  const negated = negation.args[0];
  const relation = atom.symbol;
  const relationId = atom.symbolId;
  const left = atom.args[0];
  const right = atom.args[1];
  const negatedLeft = negated.args[0];
  const negatedRight = negated.args[1];
  const term0 = isSymmetric ? negatedRight : negatedLeft;
  const term3 = isSymmetric ? negatedLeft : negatedRight;
  const isEq = relationId === EQ_ID;
  const firstNeq = exprs.eneq(term0, left);
  const secondNeq = exprs.eneq(right, term3);
  return makeNode(
    [atom, negation],
    makeRule(isSymmetric ? "trans_sym" : "trans", [atom, negation]),
    isEq ? "arity_eq" : "arity",
    posGoalness < negGoalness ? posGoalness : negGoalness,
    [
      [firstNeq, isEq ? firstNeq : exprs.enot(exprs.eapp2ById(relation, relationId, term0, left))],
      [
        secondNeq,
        isEq ? secondNeq : exprs.enot(exprs.eapp2ById(relation, relationId, right, term3)),
      ],
    ],
  );
};

const makeTransEqualityNode = (
  context: SearchContext,
  isSymmetric: boolean,
  equality: RelationExpr,
  eqGoalness: number,
  negation: NegatedRelationExpr,
  negGoalness: number,
) => {
  const exprs = context.exprs;
  const left = equality.args[0];
  const right = equality.args[1];
  const negated = negation.args[0];
  const relation = negated.symbol;
  const relationId = negated.symbolId;
  const isEq = relationId === EQ_ID;
  const negatedLeft = negated.args[0];
  const negatedRight = negated.args[1];
  const isRelationSymmetric = isEq || context.relations.isSymmetric(relation);
  const term0 = isSymmetric && isRelationSymmetric ? negatedRight : negatedLeft;
  const term1 = isSymmetric && !isRelationSymmetric ? right : left;
  const term2 = isSymmetric && !isRelationSymmetric ? left : right;
  const term3 = isSymmetric && isRelationSymmetric ? negatedLeft : negatedRight;
  const first = exprs.enot(exprs.eapp2ById(relation, relationId, term0, term1));
  const second = exprs.enot(exprs.eapp2ById(relation, relationId, term2, term3));
  const name = isSymmetric ? (isRelationSymmetric ? "trans_eq_sym" : "trans_eq2") : "trans_eq";
  return makeNode(
    [equality, negation],
    makeRule(name, [left, right, negation]),
    isEq ? "arity_eq" : "arity",
    eqGoalness < negGoalness ? eqGoalness : negGoalness,
    [
      [isEq ? first : exprs.eneq(term0, term1), first],
      [first, second],
      [isEq ? second : exprs.eneq(term2, term3), second],
    ],
  );
};

export const addTransitivity: SearchRule = (context, state, formula, goalness) => {
  const exprs = context.exprs;
  const index = context.index;
  const relations = context.relations;
  if (isRelation(formula) && formula.symbolId === EQ_ID) {
    const left = formula.args[0];
    const right = formula.args[1];
    if (left.kind === "meta" && right.kind === "meta") {
      const negatives = index.getNegative("=");
      if (negatives === undefined || negatives.length === 0) return false;
      const nodes: ReturnType<typeof makeNode>[] = [];
      for (let position = negatives.length - 1; position >= 0; position--) {
        const match = negatives[position];
        if (isNegatedRelation(match)) {
          nodes.push(
            makeTransEqualityNode(
              context,
              false,
              formula,
              goalness,
              match,
              index.getGoalness(match),
            ),
          );
        }
      }
      if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
      return false;
    }
    if (!index.addTrans(formula)) return false;
    const leftHead = getHead(left);
    const rightHead = getHead(right);
    if (leftHead === undefined || rightHead === undefined) return false;
    const leftLeft = index.getAllNegTransLeftRaw(leftHead);
    const leftRight = index.getAllNegTransLeftRaw(rightHead);
    const rightLeft = index.getAllNegTransRightRaw(leftHead);
    const rightRight = index.getAllNegTransRightRaw(rightHead);
    if (
      (leftLeft === undefined || leftLeft.length === 0) &&
      (leftRight === undefined || leftRight.length === 0) &&
      (rightLeft === undefined || rightLeft.length === 0) &&
      (rightRight === undefined || rightRight.length === 0)
    ) {
      return false;
    }
    const nodes: ReturnType<typeof makeNode>[] = [];
    if (leftLeft !== undefined) {
      for (let position = leftLeft.length - 1; position >= 0; position--) {
        const match = leftLeft[position];
        nodes.push(
          makeTransEqualityNode(context, false, formula, goalness, match, index.getGoalness(match)),
        );
      }
    }
    if (leftRight !== undefined) {
      for (let position = leftRight.length - 1; position >= 0; position--) {
        const match = leftRight[position];
        nodes.push(
          makeTransEqualityNode(context, true, formula, goalness, match, index.getGoalness(match)),
        );
      }
    }
    if (rightLeft !== undefined) {
      for (let position = rightLeft.length - 1; position >= 0; position--) {
        const match = rightLeft[position];
        nodes.push(
          makeTransEqualityNode(context, true, formula, goalness, match, index.getGoalness(match)),
        );
      }
    }
    if (rightRight !== undefined) {
      for (let position = rightRight.length - 1; position >= 0; position--) {
        const match = rightRight[position];
        nodes.push(
          makeTransEqualityNode(context, false, formula, goalness, match, index.getGoalness(match)),
        );
      }
    }
    if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
    return false;
  }
  if (isRelation(formula) && relations.isTransitive(formula.symbol)) {
    if (!index.addTrans(formula)) return false;
    const relation = formula.symbol;
    const leftHead = getHead(formula.args[0]);
    const rightHead = getHead(formula.args[1]);
    if (leftHead === undefined || rightHead === undefined) return false;
    const isSymmetric = relations.isSymmetric(relation);
    const leftLeft = index.getNegTransLeftRaw(relation, leftHead);
    const leftRight = isSymmetric ? index.getNegTransLeftRaw(relation, rightHead) : undefined;
    const rightLeft = isSymmetric ? index.getNegTransRightRaw(relation, leftHead) : undefined;
    const rightRight = index.getNegTransRightRaw(relation, rightHead);
    if (
      (leftLeft === undefined || leftLeft.length === 0) &&
      (leftRight === undefined || leftRight.length === 0) &&
      (rightLeft === undefined || rightLeft.length === 0) &&
      (rightRight === undefined || rightRight.length === 0)
    ) {
      return false;
    }
    const nodes: ReturnType<typeof makeNode>[] = [];
    if (leftLeft !== undefined) {
      for (let position = leftLeft.length - 1; position >= 0; position--) {
        const match = leftLeft[position];
        nodes.push(makeTransNode(exprs, false, formula, goalness, match, index.getGoalness(match)));
      }
    }
    if (leftRight !== undefined) {
      for (let position = leftRight.length - 1; position >= 0; position--) {
        const match = leftRight[position];
        nodes.push(makeTransNode(exprs, true, formula, goalness, match, index.getGoalness(match)));
      }
    }
    if (rightLeft !== undefined) {
      for (let position = rightLeft.length - 1; position >= 0; position--) {
        const match = rightLeft[position];
        nodes.push(makeTransNode(exprs, true, formula, goalness, match, index.getGoalness(match)));
      }
    }
    if (rightRight !== undefined) {
      for (let position = rightRight.length - 1; position >= 0; position--) {
        const match = rightRight[position];
        nodes.push(makeTransNode(exprs, false, formula, goalness, match, index.getGoalness(match)));
      }
    }
    if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
    return false;
  }
  if (!isNegatedRelation(formula)) return false;
  const atom = formula.args[0];
  if (!relations.isTransitive(atom.symbol)) return false;
  const relation = atom.symbol;
  index.addNegTrans(formula);
  const leftHead = getHead(atom.args[0]);
  const rightHead = getHead(atom.args[1]);
  if (leftHead === undefined || rightHead === undefined) return false;
  const isSymmetric = relations.isSymmetric(relation);
  const nodes: ReturnType<typeof makeNode>[] = [];
  if (atom.symbolId !== EQ_ID) {
    const eqRightRight = index.getTransRightRaw("=", rightHead);
    if (eqRightRight !== undefined) {
      for (let position = 0; position < eqRightRight.length; position++) {
        const match = eqRightRight[position];
        nodes.push(
          makeTransEqualityNode(context, false, match, index.getGoalness(match), formula, goalness),
        );
      }
    }
    const eqLeftRight = index.getTransLeftRaw("=", rightHead);
    if (eqLeftRight !== undefined) {
      for (let position = 0; position < eqLeftRight.length; position++) {
        const match = eqLeftRight[position];
        nodes.push(
          makeTransEqualityNode(context, true, match, index.getGoalness(match), formula, goalness),
        );
      }
    }
    const eqRightLeft = index.getTransRightRaw("=", leftHead);
    if (eqRightLeft !== undefined) {
      for (let position = 0; position < eqRightLeft.length; position++) {
        const match = eqRightLeft[position];
        nodes.push(
          makeTransEqualityNode(context, true, match, index.getGoalness(match), formula, goalness),
        );
      }
    }
    const eqLeftLeft = index.getTransLeftRaw("=", leftHead);
    if (eqLeftLeft !== undefined) {
      for (let position = 0; position < eqLeftLeft.length; position++) {
        const match = eqLeftLeft[position];
        nodes.push(
          makeTransEqualityNode(context, false, match, index.getGoalness(match), formula, goalness),
        );
      }
    }
  }
  const relLeftLeft = index.getTransLeftRaw(relation, leftHead);
  if (relLeftLeft !== undefined) {
    for (let position = relLeftLeft.length - 1; position >= 0; position--) {
      const match = relLeftLeft[position];
      nodes.push(makeTransNode(exprs, false, match, index.getGoalness(match), formula, goalness));
    }
  }
  if (isSymmetric) {
    const relRightLeft = index.getTransRightRaw(relation, leftHead);
    if (relRightLeft !== undefined) {
      for (let position = relRightLeft.length - 1; position >= 0; position--) {
        const match = relRightLeft[position];
        nodes.push(makeTransNode(exprs, true, match, index.getGoalness(match), formula, goalness));
      }
    }
    const relLeftRight = index.getTransLeftRaw(relation, rightHead);
    if (relLeftRight !== undefined) {
      for (let position = relLeftRight.length - 1; position >= 0; position--) {
        const match = relLeftRight[position];
        nodes.push(makeTransNode(exprs, true, match, index.getGoalness(match), formula, goalness));
      }
    }
  }
  const relRightRight = index.getTransRightRaw(relation, rightHead);
  if (relRightRight !== undefined) {
    for (let position = relRightRight.length - 1; position >= 0; position--) {
      const match = relRightRight[position];
      nodes.push(makeTransNode(exprs, false, match, index.getGoalness(match), formula, goalness));
    }
  }
  if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
  return false;
};

export const addSymmetricMatches: SearchRule = (context, state, formula, goalness) => {
  const atom = formula.kind === "not" ? formula.args[0] : formula;
  if (atom.kind !== "app" || atom.args.length !== 2 || atom.symbolId === EQ_ID) return false;
  if (!context.relations.isSymmetric(atom.symbol)) return false;
  const index = context.index;
  const exprs = context.exprs;
  if (formula.kind === "not") {
    const matches = index.getPositive(atom.symbol);
    if (matches === undefined || matches.length === 0) return false;
    const nodes: ReturnType<typeof makeNode>[] = [];
    for (let position = matches.length - 1; position >= 0; position--) {
      const match = matches[position];
      const node = createNotEquivNode(
        exprs,
        true,
        match,
        index.getGoalness(match),
        formula,
        goalness,
      );
      if (node !== undefined) nodes.push(node);
    }
    if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
    return false;
  }
  const matches = index.getNegative(atom.symbol);
  if (matches === undefined || matches.length === 0) return false;
  const nodes: ReturnType<typeof makeNode>[] = [];
  for (let position = matches.length - 1; position >= 0; position--) {
    const match = matches[position];
    const node = createNotEquivNode(
      exprs,
      true,
      formula,
      goalness,
      match,
      index.getGoalness(match),
    );
    if (node !== undefined) nodes.push(node);
  }
  if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
  return false;
};

export const addMatches: SearchRule = (context, state, formula, goalness) => {
  const atom = formula.kind === "not" ? formula.args[0] : formula;
  if (atom.kind !== "app" || atom.symbolId === EQ_ID) return false;
  const index = context.index;
  const exprs = context.exprs;
  if (formula.kind === "not") {
    const matches = index.getPositive(atom.symbol);
    if (matches === undefined || matches.length === 0) return true;
    const nodes: ReturnType<typeof makeNode>[] = [];
    for (let position = matches.length - 1; position >= 0; position--) {
      const match = matches[position];
      const node = createNotEquivNode(
        exprs,
        false,
        match,
        index.getGoalness(match),
        formula,
        goalness,
      );
      if (node !== undefined) nodes.push(node);
    }
    if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
    return true;
  }
  const matches = index.getNegative(atom.symbol);
  if (matches === undefined || matches.length === 0) return true;
  const nodes: ReturnType<typeof makeNode>[] = [];
  for (let position = matches.length - 1; position >= 0; position--) {
    const match = matches[position];
    const node = createNotEquivNode(
      exprs,
      false,
      formula,
      goalness,
      match,
      index.getGoalness(match),
    );
    if (node !== undefined) nodes.push(node);
  }
  if (nodes.length > 0) state.queue = insertAll(state.queue, nodes);
  return true;
};
