import { isEqualExpr } from "./equality";
import {
  adjoin,
  createContextMap,
  getFresh,
  getHypExpression,
  getTrue,
  mapHyp,
  mapScoped,
  type Expr,
  type Hyp,
  type Scope,
  type Sequent,
} from "./expression";
import { getExprLevel } from "./levels";
import { shiftExpr } from "./substitution";

const deepen = (depth: number) => depth + 1;

const visitPositions = (expression: Expr, count: number, visit: (position: number) => void) => {
  const walk = (depth: number, inner: Expr): Expr => {
    if (inner.kind !== "Ix") return mapScoped(depth, inner, walk, deepen, "all");
    if (inner.index > depth) visit(count - (inner.index - depth));
    return inner;
  };
  walk(0, expression);
};

const isRequired = (hyp: Hyp) => {
  if (hyp.kind === "Defn") return false;
  if (hyp.kind === "Fresh") return hyp.domain !== undefined;
  return hyp.kind !== "Fact" || hyp.visibility === "Visible";
};

const isTrueName = (hyp: Hyp) =>
  hyp.kind === "Defn" &&
  (hyp.definition.kind === "Operator" || hyp.definition.kind === "Bpragma") &&
  hyp.definition.body.kind === "Internal" &&
  hyp.definition.body.builtin === "TRUE";

/** Whether a fact states the goal, or the goal names TRUE, as the name of a proof method does. */
export const isStated = (sequent: Sequent) => {
  const goal = sequent.active;
  const context = sequent.context;
  const count = context.length;
  if (goal.kind === "Ix") {
    const named = count - goal.index;
    for (let position = named + 1; position < count; position++) {
      const hyp = context[position];
      if (
        hyp.kind === "Fact" &&
        hyp.expression.kind === "Ix" &&
        position - hyp.expression.index === named
      )
        return true;
    }
    return isTrueName(context[named]);
  }
  return context.some(
    (hyp, position) =>
      hyp.kind === "Fact" &&
      hyp.expression.kind === goal.kind &&
      isEqualExpr(shiftExpr(count - position, hyp.expression), goal),
  );
};

const createScope = createContextMap<Scope | undefined>(undefined, (scope, hyp) => [
  adjoin(scope, hyp),
  hyp,
]);

const getOpaque = (hyp: Hyp, scope: Scope | undefined): Hyp => {
  if (hyp.kind !== "Defn" || hyp.visibility === "Visible" || hyp.definition.kind !== "Operator")
    return hyp;
  const body = hyp.definition.body;
  const params = body.kind === "Lambda" ? body.params : [];
  return params.some((param) => param.shape > 0) || getExprLevel(scope, body) > 0
    ? hyp
    : getFresh(hyp.definition.name, "Constant", params.length);
};

/** Drops the definitions, unbounded constants and hidden facts that neither the goal nor what the provers see refers to, and states a goal that a fact states as TRUE. */
export const pruneSequent = (sequent: Sequent): Sequent => {
  if (isStated(sequent)) return { context: [], active: getTrue(sequent.active) };
  const context = sequent.context;
  const count = context.length;
  const referenced = new Uint8Array(count);
  const kept: (Hyp | undefined)[] = [];
  kept.length = count;
  const refer = (position: number) => {
    referenced[position] = 1;
  };
  visitPositions(sequent.active, count, refer);
  let scope = createScope(context).state;
  for (let position = count - 1; position >= 0; position--) {
    scope = scope?.rest;
    const hyp = context[position];
    if (referenced[position] === 0 && !isRequired(hyp)) continue;
    const opaque = getOpaque(hyp, scope);
    kept[position] = opaque;
    const expression = getHypExpression(opaque);
    if (expression !== undefined) visitPositions(expression, position, refer);
  }
  const positions = new Int32Array(count + 1);
  for (let position = 0; position < count; position++)
    positions[position + 1] = positions[position] + (kept[position] === undefined ? 0 : 1);
  const renumber = (expression: Expr, limit: number) => {
    const walk = (depth: number, inner: Expr): Expr => {
      if (inner.kind !== "Ix") return mapScoped(depth, inner, walk, deepen, "all");
      if (inner.index <= depth) return inner;
      const position = limit - (inner.index - depth);
      return { ...inner, index: depth + positions[limit] - positions[position] };
    };
    return walk(0, expression);
  };
  return {
    context: kept.flatMap((hyp, position) =>
      hyp === undefined ? [] : [mapHyp(hyp, (inner) => renumber(inner, position), "all")],
    ),
    active: renumber(sequent.active, count),
  };
};
