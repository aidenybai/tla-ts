import type { Bound, Definition, Expression, OperatorDefinition } from "../../ast";
import { parse } from "../../parser";
import { printDefinition } from "../../printer";
import {
  addNames,
  collectDefinitionReferences,
  getBoundNames,
  getExpressionReferences,
  mapExpression,
} from "./proof-expressions";

/** A definition in a recursive cycle, as the slice renders it. */
export interface CycleMember {
  definition: OperatorDefinition;
  /** The constant that holds where the definition's recursion finishes, when it has one. */
  domain: string | undefined;
}

interface Scope {
  bound: ReadonlySet<string>;
  local: ReadonlyMap<string, string | undefined>;
}

interface Context {
  cycle: ReadonlyMap<string, CycleMember>;
  getName: (base: string) => string;
}

const LOCATION = { line: 0, column: 0 };
const TRUE_EXPRESSION: Expression = { kind: "Identifier", name: "TRUE", location: LOCATION };
const FALSE_EXPRESSION: Expression = { kind: "Identifier", name: "FALSE", location: LOCATION };
const IGNORED_KEYS = new Set([
  "location",
  "range",
  "ranges",
  "spelling",
  "prefixEnds",
  "isBulleted",
  "isTemporal",
  "resolution",
  "writtenKey",
  "argumentCounts",
  "head",
  "hasSubstitutedOperator",
]);

const apply = (operator: string, args: Expression[]): Expression =>
  args.length === 0
    ? { kind: "Identifier", name: operator, location: LOCATION }
    : { kind: "Apply", operator, args, location: LOCATION };

const getIdentifiers = (names: readonly string[]) =>
  names.map((name): Expression => ({ kind: "Identifier", name, location: LOCATION }));

const isConstant = (expression: Expression, name: string) =>
  expression.kind === "Identifier" && expression.name === name;

const conjoin = (conditions: readonly Expression[]): Expression => {
  const operands = conditions.flatMap((condition) =>
    isConstant(condition, "TRUE")
      ? []
      : condition.kind === "And"
        ? condition.operands
        : [condition],
  );
  if (operands.some((operand) => isConstant(operand, "FALSE"))) return FALSE_EXPRESSION;
  if (operands.length === 0) return TRUE_EXPRESSION;
  return operands.length === 1 ? operands[0] : { kind: "And", operands, location: LOCATION };
};

const implies = (condition: Expression, then: Expression) =>
  isConstant(then, "TRUE") ? TRUE_EXPRESSION : apply("=>", [condition, then]);

const quantify = (bounds: Bound[], condition: Expression): Expression =>
  isConstant(condition, "TRUE")
    ? TRUE_EXPRESSION
    : { kind: "Forall", bounds, body: condition, location: LOCATION };

const hasAt = (expression: Expression) => {
  let isFound = false;
  mapExpression(expression, (inner) => {
    if (inner.kind === "ExceptAt") isFound = true;
    return inner;
  });
  return isFound;
};

const getUpdateDefinedness = (value: Expression, condition: Expression) =>
  !isConstant(condition, "TRUE") && hasAt(value) ? FALSE_EXPRESSION : condition;

const isCalling = (names: ReadonlySet<string>, scope: Scope, context: Context) =>
  [...names].some(
    (name) => scope.local.has(name) || (context.cycle.has(name) && !scope.bound.has(name)),
  );

const isDefinitionCalling = (definition: Definition, scope: Scope, context: Context) => {
  const found = new Set<string>();
  collectDefinitionReferences(definition, new Set(), found);
  return isCalling(found, scope, context);
};

const getCallDefinedness = (
  operator: string,
  args: Expression[],
  scope: Scope,
  context: Context,
) => {
  const conditions = args.map((argument) => getDefinedness(argument, scope, context));
  if (scope.local.has(operator)) {
    const defined = scope.local.get(operator);
    if (defined === undefined) return args.length === 0 ? TRUE_EXPRESSION : FALSE_EXPRESSION;
    return args.length === 0 ? FALSE_EXPRESSION : conjoin([...conditions, apply(defined, args)]);
  }
  const member = scope.bound.has(operator) ? undefined : context.cycle.get(operator);
  if (member === undefined) return conjoin(conditions);
  return member.domain === undefined || member.definition.params.length !== args.length
    ? FALSE_EXPRESSION
    : conjoin([...conditions, apply(member.domain, args)]);
};

const getLetDefinedness = (
  expression: Extract<Expression, { kind: "Let" }>,
  scope: Scope,
  context: Context,
): Expression => {
  if ((expression.instances ?? []).length > 0 || (expression.recursive ?? []).length > 0) {
    return FALSE_EXPRESSION;
  }
  const local = new Map(scope.local);
  const stated: OperatorDefinition[] = [];
  const conditions: Expression[] = [];
  for (const definition of expression.definitions) {
    const inner: Scope = { bound: scope.bound, local: new Map(local) };
    if (!isDefinitionCalling(definition, inner, context)) continue;
    if (definition.kind === "Function" || definition.isRecursive) return FALSE_EXPRESSION;
    if (definition.params.length === 0) {
      conditions.push(getDefinedness(definition.body, inner, context));
      local.set(definition.name, undefined);
      continue;
    }
    if (definition.params.some((param) => param.arity > 0)) return FALSE_EXPRESSION;
    const name = context.getName(`JsDefined_${definition.name}`);
    const params = definition.params.map((param) => param.name);
    stated.push({
      kind: "Operator",
      name,
      params: definition.params,
      body: getDefinedness(
        definition.body,
        { bound: addNames(scope.bound, params), local: inner.local },
        context,
      ),
      isLocal: false,
      isRecursive: false,
      location: LOCATION,
    });
    local.set(definition.name, name);
  }
  conditions.push(getDefinedness(expression.body, { bound: scope.bound, local }, context));
  const condition = conjoin(conditions);
  return isConstant(condition, "TRUE") || isConstant(condition, "FALSE")
    ? condition
    : {
        kind: "Let",
        definitions: [...expression.definitions, ...stated],
        body: condition,
        location: LOCATION,
      };
};

const getBoundDefinedness = (bounds: Bound[], body: Expression, scope: Scope, context: Context) =>
  conjoin([
    ...bounds.map((item) => getDefinedness(item.set, scope, context)),
    quantify(
      bounds,
      getDefinedness(
        body,
        { bound: addNames(scope.bound, getBoundNames(bounds)), local: scope.local },
        context,
      ),
    ),
  ]);

const getDefinedness = (expression: Expression, scope: Scope, context: Context): Expression => {
  if (!isCalling(getExpressionReferences(expression), scope, context)) return TRUE_EXPRESSION;
  const visit = (inner: Expression) => getDefinedness(inner, scope, context);
  switch (expression.kind) {
    case "Identifier":
      return getCallDefinedness(expression.name, [], scope, context);
    case "Apply":
      return getCallDefinedness(expression.operator, expression.args, scope, context);
    case "And":
    case "Or":
      return conjoin(expression.operands.map(visit));
    case "If":
      return conjoin([
        visit(expression.condition),
        implies(expression.condition, visit(expression.consequent)),
        implies(apply("~", [expression.condition]), visit(expression.alternative)),
      ]);
    case "Case": {
      const conditions = expression.arms.map((arm) => arm.condition);
      return conjoin([
        ...expression.arms.flatMap((arm) => [
          visit(arm.condition),
          implies(arm.condition, visit(arm.body)),
        ]),
        expression.other === undefined
          ? TRUE_EXPRESSION
          : implies(
              apply("~", [
                conditions.length === 1
                  ? conditions[0]
                  : { kind: "Or", operands: conditions, location: LOCATION },
              ]),
              visit(expression.other),
            ),
      ]);
    }
    case "Let":
      return getLetDefinedness(expression, scope, context);
    case "Forall":
    case "Exists":
      return getBoundDefinedness(expression.bounds, expression.body, scope, context);
    case "Choose":
      return expression.set === undefined
        ? FALSE_EXPRESSION
        : getBoundDefinedness(
            [{ pattern: expression.pattern, set: expression.set }],
            expression.body,
            scope,
            context,
          );
    case "SetFilter":
      return getBoundDefinedness([expression.bound], expression.predicate, scope, context);
    case "SetMap":
      return getBoundDefinedness(expression.bounds, expression.expression, scope, context);
    case "FunctionConstruction":
      return expression.isRecursive === true
        ? FALSE_EXPRESSION
        : getBoundDefinedness(expression.bounds, expression.body, scope, context);
    case "SetEnumeration":
    case "Tuple":
      return conjoin(expression.elements.map(visit));
    case "FunctionSet":
      return conjoin([visit(expression.domain), visit(expression.range)]);
    case "Record":
    case "RecordSet":
      return conjoin(expression.fields.map((field) => visit(field.value)));
    case "Except":
      return conjoin([
        visit(expression.function),
        ...expression.updates.flatMap((update) => [
          ...update.path.flatMap((step) => (step.kind === "Index" ? step.args.map(visit) : [])),
          getUpdateDefinedness(update.value, visit(update.value)),
        ]),
      ]);
    case "FunctionApplication":
      return conjoin([visit(expression.function), ...expression.args.map(visit)]);
    case "FieldAccess":
      return visit(expression.record);
    case "Product":
      return conjoin(expression.factors.map(visit));
    case "Label":
      return getDefinedness(
        expression.body,
        { bound: addNames(scope.bound, expression.params), local: scope.local },
        context,
      );
    default:
      return FALSE_EXPRESSION;
  }
};

const getNormalForm = (expression: Expression) =>
  JSON.stringify(expression, (key, value: unknown) =>
    IGNORED_KEYS.has(key) ||
    key.endsWith("Range") ||
    key.endsWith("Ranges") ||
    value === undefined ||
    ((key === "instances" || key === "recursive") && Array.isArray(value) && value.length === 0)
      ? undefined
      : value,
  );

const printAxiom = (name: string, expression: Expression) => {
  const text = `AXIOM\n${printDefinition({
    kind: "Operator",
    name,
    params: [],
    body: expression,
    isLocal: false,
    isRecursive: false,
    location: LOCATION,
  })}`;
  const unit = parse(`---- MODULE JsAxiom ----\n${text}\n====\n`, "tlc").units[0];
  return unit?.kind === "Assumption" &&
    getNormalForm(unit.assumption.expression) === getNormalForm(expression)
    ? text
    : undefined;
};

export const printOperator = (definition: OperatorDefinition) => {
  const text = printDefinition(definition);
  const unit = parse(`---- MODULE JsOperator ----\n${text}\n====\n`, "tlc").units[0];
  return unit?.kind === "Definition" &&
    unit.definition.kind === "Operator" &&
    getNormalForm(unit.definition.body) === getNormalForm(definition.body)
    ? text
    : undefined;
};

const getUniversal = (params: readonly string[], body: Expression): Expression =>
  params.length === 0
    ? body
    : {
        kind: "UnboundedQuantifier",
        quantifier: "Forall",
        names: [...params],
        body,
        location: LOCATION,
      };

/** JsUnfold_F, that F equals JsBody_F where its recursion finishes, and JsEnter_F, that it finishes where JsPremise_F holds. */
export const getRecursionAxioms = (
  name: string,
  cycle: ReadonlyMap<string, CycleMember>,
  getName: (base: string) => string,
) => {
  const member = cycle.get(name);
  const domain = member?.domain;
  if (member === undefined || domain === undefined) return undefined;
  const params = member.definition.params.map((param) => param.name);
  const args = getIdentifiers(params);
  const inDomain = apply(domain, args);
  const bodyName = getName(`JsBody_${name}`);
  const body = printOperator({ ...member.definition, name: bodyName, isRecursive: false });
  const unfoldName = getName(`JsUnfold_${name}`);
  const unfold = printAxiom(
    unfoldName,
    getUniversal(
      params,
      apply("=>", [inDomain, apply("=", [apply(name, args), apply(bodyName, args)])]),
    ),
  );
  if (body === undefined || unfold === undefined) return undefined;
  const condition = getDefinedness(
    member.definition.body,
    { bound: new Set(params), local: new Map() },
    { cycle, getName },
  );
  const unentered = {
    body: bodyName,
    unfold: unfoldName,
    premise: undefined,
    enter: undefined,
    condition: undefined,
    units: [body, unfold],
  };
  if (isConstant(condition, "FALSE")) return unentered;
  const premiseName = getName(`JsPremise_${name}`);
  const premise = printOperator({
    kind: "Operator",
    name: premiseName,
    params: member.definition.params,
    body: condition,
    isLocal: false,
    isRecursive: false,
    location: LOCATION,
  });
  const enterName = getName(`JsEnter_${name}`);
  const enter = printAxiom(
    enterName,
    getUniversal(params, apply("=>", [apply(premiseName, args), inDomain])),
  );
  return premise === undefined || enter === undefined
    ? unentered
    : {
        ...unentered,
        premise: premiseName,
        enter: enterName,
        condition,
        units: [body, unfold, premise, enter],
      };
};
