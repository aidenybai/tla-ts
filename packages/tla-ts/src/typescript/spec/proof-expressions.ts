import type { Bound, BoundPattern, Definition, Expression } from "../../ast";
export const getPatternNames = (pattern: BoundPattern) =>
  pattern.kind === "Name" ? [pattern.name] : pattern.names;

export const getBoundNames = (bounds: readonly Bound[]) =>
  bounds.flatMap((bound) => getPatternNames(bound.pattern));

export const addNames = (bound: ReadonlySet<string>, names: readonly string[]) =>
  names.length === 0 ? bound : new Set([...bound, ...names]);

const collectReferences = (
  expression: Expression,
  bound: ReadonlySet<string>,
  found: Set<string>,
): void => {
  const visit = (inner: Expression) => collectReferences(inner, bound, found);
  const visitBounds = (bounds: readonly Bound[]) => {
    for (const item of bounds) visit(item.set);
  };
  switch (expression.kind) {
    case "Number":
    case "Decimal":
    case "String":
    case "ExceptAt":
      return;
    case "Identifier":
      if (!bound.has(expression.name)) found.add(expression.name);
      return;
    case "Apply":
      if (!bound.has(expression.operator)) found.add(expression.operator);
      for (const argument of expression.args) visit(argument);
      return;
    case "OperatorReference":
      if (!bound.has(expression.operator)) found.add(expression.operator);
      return;
    case "Lambda":
      collectReferences(expression.body, addNames(bound, expression.params), found);
      return;
    case "And":
    case "Or":
      for (const operand of expression.operands) visit(operand);
      return;
    case "Prime":
    case "Unchanged":
    case "Enabled":
    case "Always":
    case "Eventually":
    case "Selection":
      visit(expression.expression);
      return;
    case "If":
      visit(expression.condition);
      visit(expression.consequent);
      visit(expression.alternative);
      return;
    case "Case":
      for (const arm of expression.arms) {
        visit(arm.condition);
        visit(arm.body);
      }
      if (expression.other !== undefined) visit(expression.other);
      return;
    case "Let": {
      const inner = addNames(
        bound,
        expression.definitions.map((definition) => definition.name),
      );
      for (const definition of expression.definitions) {
        collectDefinitionReferences(definition, inner, found);
      }
      collectReferences(expression.body, inner, found);
      return;
    }
    case "Forall":
    case "Exists":
      visitBounds(expression.bounds);
      collectReferences(expression.body, addNames(bound, getBoundNames(expression.bounds)), found);
      return;
    case "UnboundedQuantifier":
      collectReferences(expression.body, addNames(bound, expression.names), found);
      return;
    case "Choose":
      if (expression.set !== undefined) visit(expression.set);
      collectReferences(
        expression.body,
        addNames(bound, getPatternNames(expression.pattern)),
        found,
      );
      return;
    case "SetEnumeration":
    case "Tuple":
      for (const element of expression.elements) visit(element);
      return;
    case "SetFilter":
      visit(expression.bound.set);
      collectReferences(
        expression.predicate,
        addNames(bound, getPatternNames(expression.bound.pattern)),
        found,
      );
      return;
    case "SetMap":
      visitBounds(expression.bounds);
      collectReferences(
        expression.expression,
        addNames(bound, getBoundNames(expression.bounds)),
        found,
      );
      return;
    case "FunctionConstruction":
      visitBounds(expression.bounds);
      collectReferences(expression.body, addNames(bound, getBoundNames(expression.bounds)), found);
      return;
    case "FunctionSet":
      visit(expression.domain);
      visit(expression.range);
      return;
    case "Record":
    case "RecordSet":
      for (const field of expression.fields) visit(field.value);
      return;
    case "Except":
      visit(expression.function);
      for (const update of expression.updates) {
        for (const step of update.path) {
          if (step.kind === "Index") for (const argument of step.args) visit(argument);
        }
        visit(update.value);
      }
      return;
    case "EnabledVariable":
      visit(expression.substitution);
      return;
    case "FunctionApplication":
      visit(expression.function);
      for (const argument of expression.args) visit(argument);
      return;
    case "Bracket":
      for (const argument of expression.args) visit(argument);
      return;
    case "FieldAccess":
      visit(expression.record);
      return;
    case "Product":
      for (const factor of expression.factors) visit(factor);
      return;
    case "BoxAction":
    case "AngleAction":
      visit(expression.action);
      visit(expression.subscript);
      return;
    case "WeakFairness":
    case "StrongFairness":
      visit(expression.subscript);
      visit(expression.action);
      return;
    case "Label":
      collectReferences(expression.body, addNames(bound, expression.params), found);
      return;
    case "Subexpression":
      for (const selector of expression.selectors) {
        if (selector.kind === "Name") found.add(selector.name);
        if (selector.kind === "Name" || selector.kind === "Bound") {
          for (const argument of selector.args) visit(argument);
        }
      }
      return;
  }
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

export const mapBounds = (bounds: readonly Bound[], map: (expression: Expression) => Expression) =>
  bounds.map((item) => ({ ...item, set: map(item.set) }));

export const mapChildren = (
  expression: Expression,
  map: (expression: Expression) => Expression,
): Expression => {
  switch (expression.kind) {
    case "Number":
    case "Decimal":
    case "String":
    case "ExceptAt":
    case "Identifier":
    case "OperatorReference":
      return expression;
    case "Apply":
      return { ...expression, args: expression.args.map(map) };
    case "Lambda":
      return { ...expression, body: map(expression.body) };
    case "And":
    case "Or":
      return { ...expression, operands: expression.operands.map(map) };
    case "Prime":
    case "Unchanged":
    case "Enabled":
    case "Always":
    case "Eventually":
    case "Selection":
      return { ...expression, expression: map(expression.expression) };
    case "If":
      return {
        ...expression,
        condition: map(expression.condition),
        consequent: map(expression.consequent),
        alternative: map(expression.alternative),
      };
    case "Case":
      return {
        ...expression,
        arms: expression.arms.map((arm) => ({
          ...arm,
          condition: map(arm.condition),
          body: map(arm.body),
        })),
        other: expression.other === undefined ? undefined : map(expression.other),
      };
    case "Let":
      return {
        ...expression,
        definitions: expression.definitions.map((definition) =>
          definition.kind === "Function"
            ? {
                ...definition,
                bounds: mapBounds(definition.bounds, map),
                body: map(definition.body),
              }
            : { ...definition, body: map(definition.body) },
        ),
        body: map(expression.body),
      };
    case "Forall":
    case "Exists":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, map),
        body: map(expression.body),
      };
    case "UnboundedQuantifier":
    case "Label":
      return { ...expression, body: map(expression.body) };
    case "Choose":
      return {
        ...expression,
        set: expression.set === undefined ? undefined : map(expression.set),
        body: map(expression.body),
      };
    case "SetEnumeration":
    case "Tuple":
      return { ...expression, elements: expression.elements.map(map) };
    case "SetFilter":
      return {
        ...expression,
        bound: { ...expression.bound, set: map(expression.bound.set) },
        predicate: map(expression.predicate),
      };
    case "SetMap":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, map),
        expression: map(expression.expression),
      };
    case "FunctionConstruction":
      return {
        ...expression,
        bounds: mapBounds(expression.bounds, map),
        body: map(expression.body),
      };
    case "FunctionSet":
      return { ...expression, domain: map(expression.domain), range: map(expression.range) };
    case "Record":
    case "RecordSet":
      return {
        ...expression,
        fields: expression.fields.map((field) => ({ ...field, value: map(field.value) })),
      };
    case "Except":
      return {
        ...expression,
        function: map(expression.function),
        updates: expression.updates.map((update) => ({
          ...update,
          path: update.path.map((step) =>
            step.kind === "Index" ? { ...step, args: step.args.map(map) } : step,
          ),
          value: map(update.value),
        })),
      };
    case "EnabledVariable":
      return { ...expression, substitution: map(expression.substitution) };
    case "FunctionApplication":
      return { ...expression, function: map(expression.function), args: expression.args.map(map) };
    case "Bracket":
      return { ...expression, args: expression.args.map(map) };
    case "FieldAccess":
      return { ...expression, record: map(expression.record) };
    case "Product":
      return { ...expression, factors: expression.factors.map(map) };
    case "BoxAction":
    case "AngleAction":
      return {
        ...expression,
        action: map(expression.action),
        subscript: map(expression.subscript),
      };
    case "WeakFairness":
    case "StrongFairness":
      return {
        ...expression,
        subscript: map(expression.subscript),
        action: map(expression.action),
      };
    case "Subexpression":
      return expression;
  }
};

export const mapExpression = (
  expression: Expression,
  rewrite: (expression: Expression) => Expression,
): Expression => rewrite(mapChildren(expression, (inner) => mapExpression(inner, rewrite)));

export const substituteIdentifiers = (
  expression: Expression,
  substitution: ReadonlyMap<string, Expression>,
) =>
  mapExpression(expression, (inner) =>
    inner.kind === "Identifier" ? (substitution.get(inner.name) ?? inner) : inner,
  );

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
        renamed.set(name, { kind: "Identifier", name: `${name}${suffix}`, location: child.location });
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

/** Whether expression reads an entry or the domain of a function. */
export const isReadingFunction = (expression: Expression) => {
  let isFound = false;
  mapExpression(expression, (inner) => {
    if (
      inner.kind === "FunctionApplication" ||
      (inner.kind === "Apply" && (inner.operator === "DOMAIN" || inner.operator === "@@"))
    ) {
      isFound = true;
    }
    return inner;
  });
  return isFound;
};
