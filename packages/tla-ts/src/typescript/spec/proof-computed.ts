import { getExceptAtExpression, type Definition, type Expression } from "../../ast";
import { TlaEvaluationError } from "../../errors";
import { bindValue, evaluate, type Scope } from "../../evaluate";
import { getSortedFiniteElements, type Value } from "../../values";
import {
  getExpressionReferences,
  mapBounds,
  mapChildren,
  mapExpression,
  substituteIdentifiers,
} from "./proof-expressions";
import { printExpression } from "./proof-slice";
import { getTruth, startPath } from "./proof-symbols";
import { getTerm, isClosedTerm, hasStateOrHeap, type Terms } from "./proof-terms";
import type { TracedCall, TracedPath, Tracer } from "./proof-trace";

/** A function, set or sequence that the body of a call builds, with the value it has. */
export interface Computed {
  text: string;
  value: Value;
  /** Whether text mentions no symbol, so that check() can evaluate it. */
  isClosed: boolean;
  /** Whether text constructs a function over {}, whose value Isabelle knows. */
  isEmptyFunction: boolean;
}

/** Where the values of a call's body come from. */
export interface ComputedOptions {
  tracer: Tracer;
  path: TracedPath;
  definitions: ReadonlyMap<string, Definition>;
  terms: Terms;
}

interface ComputedContext extends ComputedOptions {
  computed: Map<string, Computed>;
}

/** Where a part of a body is evaluated: the values of its names, and the parts that LET names are short for. */
interface Frame {
  scope: Scope | undefined;
  lets: ReadonlyMap<string, () => void>;
}

const COMPUTING_OPERATORS = new Set([
  "@@",
  ":>",
  "\\o",
  "\\cup",
  "\\union",
  "\\cap",
  "\\intersect",
  "\\",
  "Append",
  "Tail",
  "SubSeq",
  "SelectSeq",
  "DOMAIN",
]);
const ELEMENT_LIMIT = 12;
const EXCEPT_NAME = "jsPrevious";

const applyOperator = (expression: Expression, operators: ReadonlyMap<string, Expression>) =>
  mapExpression(expression, (inner) => {
    if (inner.kind === "Identifier") return operators.get(inner.name) ?? inner;
    if (inner.kind !== "Apply") return inner;
    const operator = operators.get(inner.operator);
    if (operator?.kind === "Lambda") {
      return substituteIdentifiers(
        operator.body,
        new Map(operator.params.map((name, index) => [name, inner.args[index]])),
      );
    }
    if (operator?.kind === "OperatorReference") return { ...inner, operator: operator.operator };
    return operator?.kind === "Identifier" ? { ...inner, operator: operator.name } : inner;
  });

const getValue = (expression: Expression, scope: Scope | undefined, tracer: Tracer): Value => {
  const names = new Set<string>();
  for (let node = scope; node !== undefined; node = node.parent) names.add(node.name);
  const getKey = (name: string) =>
    names.has(name) ? name : (tracer.environment.rootKeys.get(name) ?? name);
  return evaluate(
    mapExpression(expression, (inner) => {
      if (inner.kind === "Identifier") return { ...inner, name: getKey(inner.name) };
      return inner.kind === "Apply" || inner.kind === "OperatorReference"
        ? { ...inner, operator: getKey(inner.operator) }
        : inner;
    }),
    { environment: tracer.environment, scope, state: undefined, next: undefined },
  );
};

const getScopeValues = (expression: Expression, scope: Scope | undefined) => {
  const names = getExpressionReferences(expression);
  const values = new Map<string, Value>();
  for (let node = scope; node !== undefined; node = node.parent) {
    if (names.has(node.name) && node.binding.kind === "Value" && !values.has(node.name)) {
      values.set(node.name, node.binding.value);
    }
  }
  return values;
};

const addComputed = (expression: Expression, scope: Scope | undefined, context: ComputedContext) => {
  const terms = context.terms;
  const value = getValue(expression, scope, context.tracer);
  if (hasStateOrHeap(value, terms)) return;
  if (
    expression.kind === "Apply" &&
    expression.operator === "DOMAIN" &&
    hasStateOrHeap(getValue(expression.args[0], scope, context.tracer), terms)
  ) {
    return;
  }
  const read: Value[] = [value];
  const getIdentifier = (inner: Value): Expression => {
    read.push(inner);
    return { kind: "Identifier", name: getTerm(inner, terms), location: expression.location };
  };
  const evaluateOperand = (operand: Expression) =>
    operand.kind === "Lambda" ||
    operand.kind === "OperatorReference" ||
    (operand.kind === "Identifier" && context.definitions.get(operand.name)?.kind === "Operator")
      ? operand
      : getIdentifier(getValue(operand, scope, context.tracer));
  const operands =
    expression.kind === "Apply"
      ? { ...expression, args: expression.args.map(evaluateOperand) }
      : expression.kind === "SetFilter"
        ? { ...expression, bound: { ...expression.bound, set: evaluateOperand(expression.bound.set) } }
        : expression.kind === "SetMap" || expression.kind === "FunctionConstruction"
          ? { ...expression, bounds: mapBounds(expression.bounds, evaluateOperand) }
          : expression;
  const values = getScopeValues(operands, scope);
  const text = printExpression(
    substituteIdentifiers(
      operands,
      new Map([...values].map((entry) => [entry[0], getIdentifier(entry[1])])),
    ),
  );
  if (text === getTerm(value, terms)) return;
  context.computed.set(text, {
    text,
    value,
    isClosed: read.every((inner) => isClosedTerm(inner, terms)),
    isEmptyFunction:
      expression.kind === "FunctionConstruction" &&
      expression.bounds.length === 1 &&
      typeof value === "object" &&
      value.kind === "Function" &&
      value.domain.length === 0,
  });
};

const isBuilt = (expression: Expression) =>
  expression.kind === "FunctionConstruction" ||
  expression.kind === "SetFilter" ||
  expression.kind === "SetMap" ||
  (expression.kind === "Apply" && COMPUTING_OPERATORS.has(expression.operator));

const collect = (expression: Expression, frame: Frame, context: ComputedContext): void => {
  const scope = frame.scope;
  const tracer = context.tracer;
  const isTrue = (condition: Expression) =>
    getTruth(tracer.symbols, getValue(condition, scope, tracer), "a condition");
  const visit = (inner: Expression) => {
    collect(inner, frame, context);
    return inner;
  };
  switch (expression.kind) {
    case "If":
      visit(expression.condition);
      visit(isTrue(expression.condition) ? expression.consequent : expression.alternative);
      return;
    case "Case":
      for (const arm of expression.arms) {
        visit(arm.condition);
        if (!isTrue(arm.condition)) continue;
        visit(arm.body);
        return;
      }
      if (expression.other !== undefined) visit(expression.other);
      return;
    case "And":
    case "Or":
      for (const operand of expression.operands) {
        visit(operand);
        if (isTrue(operand) === (expression.kind === "Or")) return;
      }
      return;
    case "Identifier":
      frame.lets.get(expression.name)?.();
      return;
    case "Let": {
      const operators = new Map<string, Expression>();
      let inner = frame;
      for (const definition of expression.definitions) {
        if (definition.kind === "Function") return;
        const body = applyOperator(definition.body, operators);
        const params = definition.params.map((param) => param.name);
        if (params.length > 0) {
          operators.set(definition.name, {
            kind: "Lambda",
            params,
            body,
            location: definition.location,
          });
          continue;
        }
        const outer = inner;
        let value: Value;
        try {
          value = getValue(body, outer.scope, tracer);
        } catch (error) {
          if (!(error instanceof TlaEvaluationError)) throw error;
          operators.set(definition.name, body);
          continue;
        }
        inner = {
          scope: bindValue(outer.scope, definition.name, value),
          lets: new Map(outer.lets).set(definition.name, () => collect(body, outer, context)),
        };
      }
      collect(applyOperator(expression.body, operators), inner, context);
      return;
    }
    case "SetFilter":
      visit(expression.bound.set);
      break;
    case "SetMap":
      for (const bound of expression.bounds) visit(bound.set);
      break;
    case "FunctionConstruction": {
      for (const bound of expression.bounds) visit(bound.set);
      const bound = expression.bounds[0];
      const pattern = bound.pattern;
      if (expression.bounds.length > 1 || pattern.kind !== "Name") break;
      const elements = getSortedFiniteElements(getValue(bound.set, scope, tracer));
      if (elements.length > ELEMENT_LIMIT) break;
      for (const element of elements) {
        collect(
          expression.body,
          { ...frame, scope: bindValue(scope, pattern.name, element) },
          context,
        );
      }
      break;
    }
    case "Forall":
    case "Exists":
    case "UnboundedQuantifier":
    case "Choose":
    case "Lambda":
      return;
    case "Except":
      visit(expression.function);
      for (const [index, update] of expression.updates.entries()) {
        const previous = getValue(getExceptAtExpression(expression, index), scope, tracer);
        collect(
          mapExpression(update.value, (inner) =>
            inner.kind === "ExceptAt"
              ? { kind: "Identifier", name: EXCEPT_NAME, location: inner.location }
              : inner,
          ),
          { ...frame, scope: bindValue(scope, EXCEPT_NAME, previous) },
          context,
        );
      }
      return;
    case "Apply": {
      const definition = context.definitions.get(expression.operator);
      if (definition?.kind === "Operator" && definition.params.some((param) => param.arity > 0)) {
        visit(
          applyOperator(
            definition.body,
            new Map(definition.params.map((param, index) => [param.name, expression.args[index]])),
          ),
        );
        return;
      }
      mapChildren(expression, visit);
      break;
    }
    default:
      mapChildren(expression, visit);
  }
  if (isBuilt(expression)) addComputed(expression, scope, context);
};

/** Each function, set and sequence that call's body builds on the way to its result, inner ones first. */
export const getComputed = (
  call: TracedCall,
  calls: readonly TracedCall[],
  options: ComputedOptions,
): Computed[] => {
  const definition = options.definitions.get(call.operator);
  if (definition?.kind !== "Operator") return [];
  const tracer = options.tracer;
  const context: ComputedContext = { ...options, computed: new Map() };
  startPath(tracer.symbols, [], options.path.intervals);
  tracer.symbols.taken = [...options.path.decisions];
  tracer.replayed.length = 0;
  tracer.replayed.push(...calls);
  collect(
    definition.body,
    {
      scope: definition.params.reduce<Scope | undefined>(
        (scope, param, index) => bindValue(scope, param.name, call.args[index]),
        undefined,
      ),
      lets: new Map(),
    },
    context,
  );
  return [...context.computed.values()];
};
