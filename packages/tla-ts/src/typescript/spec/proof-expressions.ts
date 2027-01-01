import type { Bound, BoundPattern, Definition, Expression } from "../../ast";
import { forEachChild, mapChildren } from "../../instances";
import { getBoundNames, getPatternNames } from "../../resolve";

export const addNames = (bound: ReadonlySet<string>, names: readonly string[]) =>
  names.length === 0 ? bound : new Set([...bound, ...names]);

const collectReferences = (
  expression: Expression,
  bound: ReadonlySet<string>,
  found: Set<string>,
): void => {
  if (expression.kind === "Identifier" && !bound.has(expression.name)) found.add(expression.name);
  if (
    (expression.kind === "Apply" || expression.kind === "OperatorReference") &&
    !bound.has(expression.operator)
  ) {
    found.add(expression.operator);
  }
  if (expression.kind === "Subexpression") {
    for (const selector of expression.selectors) {
      if (selector.kind === "Name") found.add(selector.name);
    }
  }
  forEachChild(expression, (child, names) =>
    collectReferences(
      child,
      addNames(bound, expression.kind === "Label" ? expression.params : names),
      found,
    ),
  );
};

export const collectDefinitionReferences = (
  definition: Definition,
  bound: ReadonlySet<string>,
  found: Set<string>,
) => {
  if (definition.kind === "Function") {
    for (const item of definition.bounds) collectReferences(item.set, bound, found);
    collectReferences(definition.body, addNames(bound, getBoundNames(definition.bounds)), found);
    return;
  }
  collectReferences(
    definition.body,
    addNames(
      bound,
      definition.params.map((param) => param.name),
    ),
    found,
  );
};

const mapBounds = (bounds: readonly Bound[], map: (expression: Expression) => Expression) =>
  bounds.map((item) => ({ ...item, set: map(item.set) }));

export const mapExpression = (
  expression: Expression,
  rewrite: (expression: Expression) => Expression,
): Expression => rewrite(mapChildren(expression, (inner) => mapExpression(inner, rewrite)));

/** Rewrites expression, with each operator that operators names replaced by the operator it gives. */
export const applyOperators = (
  expression: Expression,
  operators: ReadonlyMap<string, Expression>,
): Expression =>
  mapExpression(expression, (inner) => {
    if (inner.kind === "Identifier") return operators.get(inner.name) ?? inner;
    if (inner.kind !== "Apply") return inner;
    const operator = operators.get(inner.operator);
    if (operator?.kind === "Lambda") {
      return applyOperators(
        operator.body,
        new Map(operator.params.map((name, index) => [name, inner.args[index]])),
      );
    }
    if (operator?.kind === "OperatorReference") return { ...inner, operator: operator.operator };
    return operator?.kind === "Identifier" ? { ...inner, operator: operator.name } : inner;
  });

/** Maps each child of expression, with the names that expression binds in it and whether it is an EXCEPT's update. */
export const mapScoped = (
  expression: Expression,
  map: (expression: Expression, names: readonly string[], isUpdate: boolean) => Expression,
): Expression => {
  const visit = (inner: Expression) => map(inner, [], false);
  const bind = (names: readonly string[]) => (inner: Expression) => map(inner, names, false);
  switch (expression.kind) {
    case "Lambda":
      return { ...expression, body: bind(expression.params)(expression.body) };
    case "Let": {
      const names = expression.definitions.map((definition) => definition.name);
      return {
        ...expression,
        definitions: expression.definitions.map((definition, index) => {
          const earlier = names.slice(0, index);
          return definition.kind === "Function"
            ? {
                ...definition,
                bounds: mapBounds(definition.bounds, bind(earlier)),
                body: bind([...earlier, definition.name, ...getBoundNames(definition.bounds)])(
                  definition.body,
                ),
              }
            : {
                ...definition,
                body: bind([...earlier, ...definition.params.map((param) => param.name)])(
                  definition.body,
                ),
              };
        }),
        body: bind(names)(expression.body),
      };
    }
    case "Forall":
    case "Exists":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, visit),
        body: bind(getBoundNames(expression.bounds))(expression.body),
      };
    case "UnboundedQuantifier":
      return { ...expression, body: bind(expression.names)(expression.body) };
    case "Choose":
      return {
        ...expression,
        set: expression.set === undefined ? undefined : visit(expression.set),
        body: bind(getPatternNames(expression.pattern))(expression.body),
      };
    case "SetFilter":
      return {
        ...expression,
        bound: { ...expression.bound, set: visit(expression.bound.set) },
        predicate: bind(getPatternNames(expression.bound.pattern))(expression.predicate),
      };
    case "SetMap":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, visit),
        expression: bind(getBoundNames(expression.bounds))(expression.expression),
      };
    case "FunctionConstruction":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, visit),
        body: bind(getBoundNames(expression.bounds))(expression.body),
      };
    case "Except":
      return {
        ...expression,
        function: visit(expression.function),
        updates: expression.updates.map((update) => ({
          ...update,
          path: update.path.map((step) =>
            step.kind === "Index" ? { ...step, args: step.args.map(visit) } : step,
          ),
          value: map(update.value, [], true),
        })),
      };
    default:
      return mapChildren(expression, visit);
  }
};

/** Adds suffix to each name that expression binds, so that expression can stand inside another copy of itself. */
export const renameBound = (expression: Expression, suffix: string): Expression => {
  const renamed = new Map<string, Expression>();
  const collect = (inner: Expression): Expression =>
    mapScoped(inner, (child, names) => {
      for (const name of names) {
        renamed.set(name, {
          kind: "Identifier",
          name: `${name}${suffix}`,
          location: child.location,
        });
      }
      return collect(child);
    });
  collect(expression);
  const getName = (name: string) => (renamed.has(name) ? `${name}${suffix}` : name);
  const renamePattern = (pattern: BoundPattern): BoundPattern =>
    pattern.kind === "Name"
      ? { ...pattern, name: getName(pattern.name) }
      : { ...pattern, names: pattern.names.map(getName) };
  const renameBounds = (bounds: readonly Bound[]) =>
    bounds.map((bound) => ({ ...bound, pattern: renamePattern(bound.pattern) }));
  return mapExpression(applyOperators(expression, renamed), (inner) => {
    switch (inner.kind) {
      case "Forall":
      case "Exists":
      case "SetMap":
      case "FunctionConstruction":
        return { ...inner, bounds: renameBounds(inner.bounds) };
      case "SetFilter":
        return { ...inner, bound: { ...inner.bound, pattern: renamePattern(inner.bound.pattern) } };
      case "Choose":
        return { ...inner, pattern: renamePattern(inner.pattern) };
      case "UnboundedQuantifier":
        return { ...inner, names: inner.names.map(getName) };
      case "Lambda":
        return { ...inner, params: inner.params.map(getName) };
      case "Let":
        return {
          ...inner,
          definitions: inner.definitions.map((definition) => ({
            ...definition,
            name: getName(definition.name),
          })),
        };
      default:
        return inner;
    }
  });
};

export const getExpressionReferences = (expression: Expression) => {
  const found = new Set<string>();
  collectReferences(expression, new Set(), found);
  return found;
};

export const getFieldNames = (expression: Expression) => {
  const found = new Set<string>();
  mapExpression(expression, (inner) => {
    if (inner.kind === "FieldAccess") found.add(inner.field);
    if (inner.kind === "Except") {
      for (const update of inner.updates) {
        for (const step of update.path) if (step.kind === "Field") found.add(step.name);
      }
    }
    return inner;
  });
  return found;
};

/** Whether expression compares an EXCEPT of a function with another value. */
export const isComparingExcept = (expression: Expression) => {
  let isFound = false;
  mapExpression(expression, (inner) => {
    if (
      inner.kind === "Apply" &&
      (inner.operator === "=" || inner.operator === "#") &&
      inner.args.some((argument) => argument.kind === "Except")
    ) {
      isFound = true;
    }
    return inner;
  });
  return isFound;
};
