import { TlapmBugError, TlaProverError } from "../../errors";
import { normalizeApply, shiftExpr } from "../../obligations/substitution";
import { isEqualExpr } from "../../obligations/equality";
import {
  adjoin,
  adjoinAll,
  getAtPrefix,
  getHyp,
  getLocalDefn,
  mapScoped,
  type Builtin,
  type Expr,
  type Locus,
  type Scope,
  type Sequent,
  type Warn,
} from "../../obligations/expression";
import { getLevelInfo } from "../../obligations/levels";

interface Rule {
  name: string;
  left: Expr;
  right: Expr;
  isOverlapping?: boolean;
}

const TRUE: Expr = { kind: "Internal", builtin: "TRUE" };

const getOperands = (expression: Expr, builtin: Builtin) =>
  expression.kind === "Apply" &&
  expression.operator.kind === "Internal" &&
  expression.operator.builtin === builtin &&
  expression.args.length === 2
    ? expression.args
    : undefined;

const getEnabled = (expression: Expr) =>
  expression.kind === "Apply" &&
  expression.operator.kind === "Internal" &&
  expression.operator.builtin === "ENABLED" &&
  expression.args.length === 1
    ? expression.args[0]
    : undefined;

const getEnabledOperands = (expression: Expr, builtin: Builtin) => {
  const operands = getOperands(expression, builtin);
  const left = operands && getEnabled(operands[0]);
  const right = operands && getEnabled(operands[1]);
  return left && right ? [left, right] : undefined;
};

// Deviation from tlapm: ENABLEDaxioms can prove a false goal if it skips the variables that a hidden definition primes.
const getPrimedVariables = (scope: Scope | undefined, expression: Expr) => {
  const names = new Set<string>();
  let isKnown = true;
  const visit = (state: { scope: Scope | undefined; isPrimed: boolean }, inner: Expr): Expr => {
    const primed = { ...state, isPrimed: true };
    const operator = inner.kind === "Apply" ? inner.operator : inner;
    const builtin = operator.kind === "Internal" && operator.builtin;
    const args = inner.kind === "Apply" ? inner.args : [];
    const isScoped =
      (builtin === "Prime" && args.length === 1) ||
      builtin === "ENABLED" ||
      (builtin === "Cdot" && args.length === 2) ||
      (builtin === "UNCHANGED" && args.length === 1) ||
      inner.kind === "Sub";
    if (isScoped && state.isPrimed) isKnown = false;
    else if (builtin === "Prime" && args.length === 1) visit(primed, args[0]);
    else if (builtin === "Cdot" && args.length === 2) visit(state, args[1]);
    else if (builtin === "UNCHANGED" && args.length === 1) visit(primed, args[0]);
    else if (inner.kind === "Sub") {
      visit(state, inner.action);
      visit(primed, inner.subscript);
    } else if (inner.kind === "Let") {
      visit(
        { ...state, scope: adjoinAll(state.scope, inner.definitions.map(getLocalDefn)) },
        inner.body,
      );
    } else if (operator.kind === "Ix") {
      const hyp = getHyp(state.scope, operator.index);
      if (hyp.kind === "Defn") {
        const definition = hyp.definition;
        if (definition.kind === "Operator" || definition.kind === "Bpragma") {
          const body = shiftExpr(operator.index, definition.body);
          visit(state, args.length === 0 ? body : normalizeApply(body, args));
        } else isKnown = false;
        return inner;
      }
      if (hyp.kind === "Flex" && state.isPrimed) names.add(hyp.name);
      if (hyp.kind === "Fresh" && hyp.level !== "Constant") {
        isKnown &&= !state.isPrimed && (hyp.level === "State" || hyp.level === "Unknown");
      }
      for (const argument of args) visit(state, argument);
    } else if (builtin !== "ENABLED") {
      mapScoped(state, inner, visit, (current, hyp) => ({
        ...current,
        scope: adjoin(current.scope, hyp),
      }));
    }
    return inner;
  };
  visit({ scope, isPrimed: false }, expression);
  return isKnown ? names : undefined;
};

const isDisjoint = (scope: Scope | undefined, left: Expr, right: Expr) => {
  const leftNames = getPrimedVariables(scope, left);
  const rightNames = getPrimedVariables(scope, right);
  if (leftNames?.size === 0 || rightNames?.size === 0) return true;
  return leftNames && rightNames && [...rightNames].every((name) => !leftNames.has(name));
};

const getRule = (scope: Scope | undefined, goal: Expr): Rule | undefined => {
  const getLevelOf = (expression: Expr) => getLevelInfo(scope, expression).level;
  const assertActions = (left: Expr, right: Expr) => {
    if (getLevelOf(left) > 2 || getLevelOf(right) > 2) throw new TlapmBugError();
  };
  const enabled = getEnabled(goal);
  const enabledDisjunction = enabled && getOperands(enabled, "Disj");
  if (enabledDisjunction) {
    assertActions(enabledDisjunction[0], enabledDisjunction[1]);
    return { name: "abdisj_inverse", left: enabledDisjunction[0], right: enabledDisjunction[1] };
  }
  const disjunction = getEnabledOperands(goal, "Disj");
  if (disjunction) {
    assertActions(disjunction[0], disjunction[1]);
    return { name: "abdisj", left: disjunction[0], right: disjunction[1] };
  }
  const enabledConjunction = enabled && getOperands(enabled, "Conj");
  if (enabledConjunction) {
    const left = enabledConjunction[0];
    const right = enabledConjunction[1];
    const isApart = isDisjoint(scope, left, right);
    assertActions(left, right);
    return {
      name: getLevelOf(left) === 2 ? "abconj_inverse" : "pconj_inverse",
      left,
      right,
      isOverlapping: !isApart,
    };
  }
  const conjunction = getEnabledOperands(goal, "Conj");
  if (conjunction) {
    return { name: "abconj", left: conjunction[0], right: conjunction[1] };
  }
  const operands = getOperands(goal, "Conj");
  const action = operands && getEnabled(operands[1]);
  if (operands && action) {
    return getLevelOf(operands[0]) <= 1 && getLevelOf(action) <= 2
      ? { name: "pconj", left: operands[0], right: action }
      : undefined;
  }
  const equivalence = getEnabledOperands(goal, "Equiv") ?? getEnabledOperands(goal, "Eq");
  if (equivalence) return { name: "equiv", left: equivalence[0], right: equivalence[1] };
  const implication = getEnabledOperands(goal, "Implies");
  return implication && { name: "implies", left: implication[0], right: implication[1] };
};

// When no rule applies, tlapm records the obligation as not tried.
export const implicationToEnabled = (
  sequent: Sequent,
  locus: Locus | undefined,
  onWarning: Warn,
): Sequent | undefined => {
  const goalScope = adjoinAll(undefined, sequent.context);
  const rule = getRule(goalScope, sequent.active);
  let isPremise = false;
  let isLeftBoolean = false;
  let isRightBoolean = false;
  for (const [index, hyp] of sequent.context.entries()) {
    if (!rule || hyp.kind !== "Fact" || hyp.visibility !== "Visible") continue;
    const amount = sequent.context.length - index;
    const fact = hyp.expression;
    const isLeft = (expression: Expr) => isEqualExpr(shiftExpr(amount, expression), rule.left);
    const isRight = (expression: Expr) => isEqualExpr(shiftExpr(amount, expression), rule.right);
    const isPair = (operands: Expr[] | undefined, names: string[]) =>
      operands !== undefined &&
      isLeft(operands[0]) &&
      isRight(operands[1]) &&
      names.includes(rule.name);
    const enabled = getEnabled(fact);
    const enabledConjunction = enabled && getOperands(enabled, "Conj");
    const conjunction = getOperands(fact, "Conj");
    const action = conjunction && getEnabled(conjunction[1]);
    const membership = getOperands(fact, "Mem");
    const isBoolean = membership?.[1].kind === "Internal" && membership[1].builtin === "BOOLEAN";
    if (
      isPair(enabledConjunction, ["pconj"]) ||
      isPair(enabled && getOperands(enabled, "Disj"), ["abdisj"]) ||
      isPair(getEnabledOperands(fact, "Disj"), ["abdisj_inverse"]) ||
      isPair(enabledConjunction, ["abconj"]) ||
      isPair(getEnabledOperands(fact, "Conj"), ["abconj_inverse", "pconj_inverse"]) ||
      isPair(conjunction && action && [conjunction[0], action], ["pconj_inverse"])
    ) {
      isPremise = true;
    } else if (isPair(getOperands(fact, "Equiv"), ["equiv"])) {
      isPremise = true;
      isLeftBoolean = true;
      isRightBoolean = true;
    } else if (isPair(getOperands(fact, "Eq"), ["equiv"])) {
      isPremise = true;
    } else if (membership && isBoolean && isLeft(membership[0])) {
      isLeftBoolean = true;
    } else if (membership && isBoolean && isRight(membership[0])) {
      isRightBoolean = true;
    } else if (isPair(getOperands(fact, "Implies"), ["implies"])) {
      isPremise = true;
    }
  }
  if (!rule || !isPremise || !isLeftBoolean || !isRightBoolean) {
    throw new TlaProverError("ENABLEDaxioms proof directive did not succeed.\n");
  }
  if (rule.isOverlapping) return undefined;
  onWarning({ text: `${getAtPrefix(locus)}[INFO]\nProved ${rule.name}\n`, channel: "stdout" });
  return { ...sequent, active: TRUE };
};
