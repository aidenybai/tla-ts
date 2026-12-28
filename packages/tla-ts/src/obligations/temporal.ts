import {
  adjoin,
  adjoinAll,
  applyBuiltin,
  placeAt,
  getFresh,
  getLocalDefn,
  getScopeAt,
  getTrue,
  isBuiltinApply,
  mapChildren,
  type Builtin,
  type Expr,
  type Hyp,
  type Scope,
  type Time,
} from "./expression";

const isApplied = (expression: Expr, builtins: Builtin[]) =>
  expression.kind === "Apply" &&
  expression.operator.kind === "Internal" &&
  builtins.includes(expression.operator.builtin);

const applyUnchanged = (expression: Expr) => applyBuiltin("UNCHANGED", [expression], expression);

const getEquality = (expression: Expr) =>
  applyBuiltin("Eq", [applyBuiltin("Prime", [expression], expression), expression], expression);

export const rewriteUnchanged = (expression: Expr): Expr => {
  const flatten = (inner: Expr): Expr[] =>
    inner.kind === "Tuple" ? inner.elements.flatMap(flatten) : [inner];
  const items = flatten(expression);
  if (items.length === 0) return getTrue(expression);
  if (items.length === 1) return getEquality(items[0]);
  return placeAt({ kind: "List", bullet: "And", items: items.map(getEquality) }, expression);
};

const rewrite = (match: (expression: Expr, recurse: (inner: Expr) => Expr) => Expr | undefined) => {
  const recurse = (expression: Expr): Expr =>
    match(expression, recurse) ?? mapChildren(expression, recurse);
  return recurse;
};

export const expandLeadsto = rewrite((expression, recurse) =>
  isBuiltinApply(expression, "Leadsto")
    ? applyBuiltin(
        "BoxTrue",
        [
          applyBuiltin(
            "Implies",
            [
              recurse(expression.args[0]),
              applyBuiltin("Diamond", [recurse(expression.args[1])], expression),
            ],
            expression,
          ),
        ],
        expression,
      )
    : undefined,
);

export const expandFairness = rewrite((expression) => {
  if (expression.kind !== "Fair") return undefined;
  const action = expression.action;
  const subscript = expression.subscript;
  const enabled = applyBuiltin(
    "ENABLED",
    [placeAt({ kind: "Sub", modal: "Dia", action, subscript }, action)],
    action,
  );
  const outer = expression.fairness === "Weak" ? "Diamond" : "BoxTrue";
  const inner = expression.fairness === "Weak" ? "BoxTrue" : "Diamond";
  return applyBuiltin(
    "Implies",
    [
      applyBuiltin(outer, [applyBuiltin(inner, [enabled], action)], action),
      applyBuiltin(
        "BoxTrue",
        [placeAt({ kind: "Tsub", modal: "Dia", action, subscript }, action)],
        action,
      ),
    ],
    action,
  );
});

export const expandAction = rewrite((expression, recurse) => {
  if (expression.kind !== "Sub" && expression.kind !== "Tsub") return undefined;
  const action = recurse(expression.action);
  const subscript = recurse(expression.subscript);
  const step =
    expression.modal === "Box"
      ? applyBuiltin("Disj", [action, applyUnchanged(subscript)], expression)
      : applyBuiltin(
          "Conj",
          [action, applyBuiltin("Neg", [applyUnchanged(subscript)], expression)],
          expression,
        );
  if (expression.kind === "Sub") return step;
  return applyBuiltin(expression.modal === "Box" ? "BoxTrue" : "Diamond", [step], expression);
});

const expandUnchanged = rewrite((expression) =>
  isBuiltinApply(expression, "UNCHANGED") ? rewriteUnchanged(expression.args[0]) : undefined,
);

const TEMPORAL_BUILTINS = new Set<Builtin>([
  "Prime",
  "StrongPrime",
  "Leadsto",
  "ENABLED",
  "UNCHANGED",
  "Cdot",
  "Actplus",
  "BoxTrue",
  "BoxFalse",
  "Diamond",
]);

const constantBodies = new WeakMap<Expr, boolean>();

export const isConstantDefinition = (body: Expr, getScope: () => Scope | undefined): boolean => {
  const known = constantBodies.get(body);
  if (known !== undefined) return known;
  const result = isConstant(getScope(), body);
  constantBodies.set(body, result);
  return result;
};

const isConstantHypAt = (scope: Scope | undefined, hyp: Hyp, boundDepth: number): boolean => {
  switch (hyp.kind) {
    case "Fresh":
      return (
        hyp.level === "Constant" &&
        (hyp.domain === undefined || isConstantAt(scope, hyp.domain, boundDepth))
      );
    case "Defn":
      return (
        hyp.definition.kind === "Operator" && isConstantAt(scope, hyp.definition.body, boundDepth)
      );
    case "Fact":
      return isConstantAt(scope, hyp.expression, boundDepth);
    case "Flex":
      return false;
  }
};

const isConstantListAt = (scope: Scope | undefined, items: Expr[], boundDepth: number): boolean => {
  for (let i = 0; i < items.length; i++) {
    if (!isConstantAt(scope, items[i], boundDepth)) return false;
  }
  return true;
};

const isConstantAt = (scope: Scope | undefined, expression: Expr, boundDepth: number): boolean => {
  switch (expression.kind) {
    case "Ix": {
      if (expression.index <= boundDepth) return true;
      const found = getScopeAt(scope, expression.index - boundDepth - 1);
      const hyp = found?.hyp;
      if (hyp === undefined) return false;
      if (hyp.kind === "Fresh") return hyp.level === "Constant";
      if (hyp.kind !== "Defn" || hyp.definition.kind !== "Operator" || hyp.isConstnessUnset)
        return false;
      const body = hyp.definition.body;
      const cached = constantBodies.get(body);
      if (cached !== undefined) return cached;
      const result = isConstantAt(found!.rest, body, 0);
      constantBodies.set(body, result);
      return result;
    }
    case "Opaque":
    case "String":
    case "Num":
    case "At":
      return true;
    case "Internal":
      return !TEMPORAL_BUILTINS.has(expression.builtin);
    case "Tquant":
    case "Sub":
    case "Tsub":
    case "Fair":
      return false;
    case "Lambda":
      return isConstantAt(scope, expression.body, boundDepth + expression.params.length);
    case "Sequent": {
      let curScope = scope;
      if (boundDepth > 0) {
        for (let b = 0; b < boundDepth; b++) curScope = adjoin(curScope, DUMMY_CONST_FRESH);
      }
      const hyps = expression.sequent.context;
      for (let i = 0; i < hyps.length; i++) {
        const hyp = hyps[i];
        if (!isConstantHypAt(curScope, hyp, 0)) return false;
        curScope = adjoin(curScope, hyp);
      }
      return isConstantAt(curScope, expression.sequent.active, 0);
    }
    case "Bang":
    case "With":
    case "Dot":
    case "Parens":
      return isConstantAt(scope, expression.expression, boundDepth);
    case "Apply":
      return (
        isConstantAt(scope, expression.operator, boundDepth) &&
        isConstantListAt(scope, expression.args, boundDepth)
      );
    case "Let": {
      let curScope = scope;
      if (boundDepth > 0) {
        for (let b = 0; b < boundDepth; b++) curScope = adjoin(curScope, DUMMY_CONST_FRESH);
      }
      const defs = expression.definitions;
      for (let i = 0; i < defs.length; i++) {
        const definition = defs[i];
        if (definition.kind !== "Operator" || !isConstantAt(curScope, definition.body, 0))
          return false;
        curScope = adjoin(curScope, getLocalDefn(definition));
      }
      return isConstantAt(curScope, expression.body, 0);
    }
    case "Quant":
    case "Fcn":
    case "SetOf": {
      const bounds = expression.bounds;
      for (let i = 0; i < bounds.length; i++) {
        const dom = bounds[i].domain;
        if (dom.kind === "Domain" && !isConstantAt(scope, dom.expression, boundDepth)) return false;
      }
      const body = expression.kind === "SetOf" ? expression.element : expression.body;
      return isConstantAt(scope, body, boundDepth + bounds.length);
    }
    case "Choose":
    case "SetSt":
      return (
        (expression.domain === undefined || isConstantAt(scope, expression.domain, boundDepth)) &&
        isConstantAt(scope, expression.body, boundDepth + 1)
      );
    case "If":
      return (
        isConstantAt(scope, expression.condition, boundDepth) &&
        isConstantAt(scope, expression.consequent, boundDepth) &&
        isConstantAt(scope, expression.alternative, boundDepth)
      );
    case "List":
      return isConstantListAt(scope, expression.items, boundDepth);
    case "Tuple":
    case "SetEnum":
      return isConstantListAt(scope, expression.elements, boundDepth);
    case "Product":
      return isConstantListAt(scope, expression.factors, boundDepth);
    case "FcnApp":
      return (
        isConstantAt(scope, expression.function, boundDepth) &&
        isConstantListAt(scope, expression.args, boundDepth)
      );
    case "Rect":
    case "Record": {
      const fields = expression.fields;
      for (let i = 0; i < fields.length; i++) {
        if (!isConstantAt(scope, fields[i].value, boundDepth)) return false;
      }
      return true;
    }
    case "Arrow":
      return (
        isConstantAt(scope, expression.domain, boundDepth) &&
        isConstantAt(scope, expression.range, boundDepth)
      );
    case "Except": {
      if (!isConstantAt(scope, expression.function, boundDepth)) return false;
      const specs = expression.specs;
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        const trail = spec.trail;
        for (let j = 0; j < trail.length; j++) {
          const point = trail[j];
          if (point.kind !== "Dot" && !isConstantAt(scope, point.expression, boundDepth))
            return false;
        }
        if (!isConstantAt(scope, spec.value, boundDepth)) return false;
      }
      return true;
    }
    case "Case": {
      const arms = expression.arms;
      for (let i = 0; i < arms.length; i++) {
        if (
          !isConstantAt(scope, arms[i].condition, boundDepth) ||
          !isConstantAt(scope, arms[i].body, boundDepth)
        )
          return false;
      }
      return expression.other === undefined || isConstantAt(scope, expression.other, boundDepth);
    }
  }
};

const DUMMY_CONST_FRESH: Hyp = getFresh("", "Constant");

export const isConstant = (scope: Scope | undefined, expression: Expr): boolean =>
  isConstantAt(scope, expression, 0);

const isClosed = (scope: Scope | undefined, expression: Expr, isBox: boolean): boolean => {
  if (isConstant(scope, expression)) return true;
  if (expression.kind === "Internal")
    return ["Eq", "Neq", "UNCHANGED", "TRUE", "FALSE"].includes(expression.builtin);
  if (expression.kind === "List")
    return expression.items.every((item) => isClosed(scope, item, isBox));
  if (expression.kind === "Sequent") {
    const context = expression.sequent.context;
    // Deviation from tlapm: b91fb6c looks only at what a sequent proves, so PTL turns a fact that holds under an assumption about one state into an invariant. tlapm fixed it in d7d7247.
    if (context.some((hyp) => hyp.kind === "Fact" || (hyp.kind === "Fresh" && hyp.domain)))
      return false;
    return isClosed(adjoinAll(scope, context), expression.sequent.active, isBox);
  }
  if (expression.kind !== "Apply") return false;
  const args = expression.args;
  if (isApplied(expression, ["BoxTrue", "BoxFalse"]) && isBox) return true;
  if (isApplied(expression, ["Diamond"]) && !isBox) return true;
  if (args.length === 1 && isApplied(expression, ["BoxTrue", "BoxFalse", "Diamond", "Prime"]))
    return isClosed(scope, args[0], isBox);
  if (args.length === 1 && isApplied(expression, ["Neg"])) return isClosed(scope, args[0], !isBox);
  if (args.length === 2 && isApplied(expression, ["Conj", "Disj"]))
    return isClosed(scope, args[0], isBox) && isClosed(scope, args[1], isBox);
  if (args.length === 2 && isApplied(expression, ["Implies"]))
    return isClosed(scope, args[0], !isBox) && isClosed(scope, args[1], isBox);
  if (args.length === 2 && isApplied(expression, ["Equiv"]))
    return [true, false].every(
      (isFlipped) =>
        isClosed(scope, args[0], isBox !== isFlipped) &&
        isClosed(scope, args[1], isBox === isFlipped),
    );
  // Deviation from tlapm: b91fb6c takes any operator of closed arguments as closed, also one that negates them. tlapm fixed it in d7d7247.
  return false;
};

export const getTime = (scope: Scope | undefined, expression: Expr): Time => {
  if (isConstantAt(scope, expression, 0)) return "Always";
  return isClosed(
    scope,
    expandLeadsto(expandFairness(expandAction(expandUnchanged(expression)))),
    true,
  )
    ? "Always"
    : "Now";
};

/** When what the hypotheses of context prove holds, given that it follows from outer at time. */
export const getScopeTime = (outer: Hyp[], context: Hyp[], time: Time): Time => {
  if (time === "Now") return time;
  let scope: Scope | undefined;
  for (let index = 0; index < context.length; index++) {
    const hyp = context[index];
    if (hyp.kind === "Fact" && hyp.time === "Now") return "Now";
    if (hyp.kind !== "Fresh" || !hyp.domain) continue;
    scope ??= adjoinAll(undefined, outer);
    // Deviation from tlapm: b91fb6c ignores the bound of NEW, so PTL takes f \in {x} as true in every state. tlapm fixed it in f8e0a45, which also rejects constant bounds.
    if (!isConstant(adjoinAll(scope, context.slice(0, index)), hyp.domain)) return "Now";
  }
  return time;
};
