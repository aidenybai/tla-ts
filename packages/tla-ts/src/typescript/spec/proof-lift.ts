import type { Definition, Expression, OperatorDefinition } from "../../ast";
import {
  addNames,
  applyOperators,
  getExpressionReferences,
  mapExpression,
  mapScoped,
  renameBound,
} from "./proof-expressions";
import { printOperator } from "./proof-recursion";

/**
 * An operator with each function, set and CHOOSE that its body builds as an operator of its own.
 * SMT encodes each of those as a symbol by its text, so two are equal only where their text is.
 */
export interface LiftedOperator {
  name: string;
  body: Expression;
  parts: ReadonlyMap<string, OperatorDefinition>;
  /** The lemma that the operator equals its lifted form. */
  lemma: string;
  definitions: string[];
  proof: string;
}

interface LiftContext {
  name: string;
  parts: Map<string, OperatorDefinition>;
  /** The operator of each part, by its text. */
  known: Map<string, string>;
}

const LOCATION = { line: 0, column: 0 };

const getApplication = (operator: string, args: readonly Expression[]): Expression =>
  args.length === 0
    ? { kind: "Identifier", name: operator, location: LOCATION }
    : { kind: "Apply", operator, args: [...args], location: LOCATION };

const createDefinition = (
  name: string,
  params: readonly string[],
  body: Expression,
): OperatorDefinition => ({
  kind: "Operator",
  name,
  params: params.map((param) => ({ name: param, arity: 0 })),
  body,
  isLocal: false,
  isRecursive: false,
  location: LOCATION,
});

/** Replaces each application of an operator that takes operators, and each LET operator with parameters, by its body. */
const inline = (
  expression: Expression,
  definitions: ReadonlyMap<string, Definition>,
  inlined: Set<string>,
): Expression => {
  let count = 0;
  const visit = (inner: Expression): Expression => {
    if (inner.kind === "Apply") {
      const definition = definitions.get(inner.operator);
      if (
        definition?.kind === "Operator" &&
        !definition.isRecursive &&
        definition.params.some((param) => param.arity > 0)
      ) {
        inlined.add(definition.name);
        const args = inner.args;
        return visit(
          applyOperators(
            renameBound(definition.body, `Js${++count}`),
            new Map(definition.params.map((param, index) => [param.name, args[index]])),
          ),
        );
      }
    }
    if (inner.kind === "Let") {
      const operators = new Map<string, Expression>();
      const kept: Definition[] = [];
      for (const definition of inner.definitions) {
        if (definition.kind === "Function" || definition.isRecursive) return inner;
        const body = applyOperators(definition.body, operators);
        if (definition.params.length === 0) {
          kept.push({ ...definition, body: visit(body) });
          continue;
        }
        operators.set(definition.name, {
          kind: "Lambda",
          params: definition.params.map((param) => param.name),
          body,
          location: definition.location,
        });
      }
      const body = visit(applyOperators(inner.body, operators));
      return kept.length === 0 ? body : { ...inner, definitions: kept, body };
    }
    return mapScoped(inner, visit);
  };
  return visit(expression);
};

/** Whether expression reads the @ of an EXCEPT around it. */
const isReadingAt = (expression: Expression): boolean => {
  if (expression.kind === "ExceptAt") return true;
  let isFound = false;
  mapScoped(expression, (inner, _names, isUpdate) => {
    if (!isUpdate && isReadingAt(inner)) isFound = true;
    return inner;
  });
  return isFound;
};

const isBuilding = (expression: Expression) =>
  (expression.kind === "FunctionConstruction" && expression.isRecursive !== true) ||
  expression.kind === "SetFilter" ||
  expression.kind === "SetMap" ||
  expression.kind === "Choose" ||
  (expression.kind === "Apply" && expression.args.some((argument) => argument.kind === "Lambda"));

const createPart = (
  expression: Expression,
  locals: ReadonlySet<string>,
  context: LiftContext,
): Expression => {
  const args = new Map<string, { name: string; value: Expression }>();
  const isUsing = (inner: Expression, names: ReadonlySet<string>) =>
    [...getExpressionReferences(inner)].some((name) => names.has(name));
  const visit = (inner: Expression, bound: ReadonlySet<string>, isInUpdate: boolean): Expression => {
    const isAtRead = isReadingAt(inner);
    if (isUsing(inner, bound) || (isAtRead && isInUpdate)) {
      return mapScoped(inner, (child, names, isUpdate) =>
        visit(child, addNames(bound, names), isInUpdate || isUpdate),
      );
    }
    if (inner.kind === "Lambda" || (!isAtRead && !isUsing(inner, locals))) return inner;
    const text = JSON.stringify(inner, (key, value: unknown) =>
      key === "location" || key.endsWith("ange") || key.endsWith("anges") ? undefined : value,
    );
    const known = args.get(text) ?? { name: `jsPart${args.size + 1}`, value: inner };
    args.set(text, known);
    return { kind: "Identifier", name: known.name, location: inner.location };
  };
  const body = mapScoped(expression, (inner, names) =>
    inner.kind === "Lambda"
      ? { ...inner, body: visit(inner.body, new Set(inner.params), false) }
      : visit(inner, new Set(names), false),
  );
  const params = [...args.values()].map((argument) => argument.name);
  const text = printOperator(createDefinition("JsPart", params, body)) ?? "";
  const operator = context.known.get(text) ?? `JsPart_${context.name}_${context.parts.size + 1}`;
  context.known.set(text, operator);
  context.parts.set(operator, createDefinition(operator, params, body));
  return getApplication(
    operator,
    [...args.values()].map((argument) => argument.value),
  );
};

const lift = (
  expression: Expression,
  locals: ReadonlySet<string>,
  context: LiftContext,
): Expression => {
  const lifted = mapScoped(expression, (inner, names) =>
    lift(inner, addNames(locals, names), context),
  );
  return isBuilding(lifted) ? createPart(lifted, locals, context) : lifted;
};

/** Lifts what the body of definition builds, where it builds something. The lemma states it of operator, whose body it is. */
export const liftOperator = (
  definition: Definition | undefined,
  operator: string,
  definitions: ReadonlyMap<string, Definition>,
): LiftedOperator | undefined => {
  if (definition?.kind !== "Operator" || definition.params.some((param) => param.arity > 0)) {
    return undefined;
  }
  const params = definition.params.map((param) => param.name);
  const context: LiftContext = { name: definition.name, parts: new Map(), known: new Map() };
  const inlined = new Set<string>();
  const body = lift(inline(definition.body, definitions, inlined), new Set(params), context);
  if (context.parts.size === 0) return undefined;
  const name = `JsLift_${definition.name}`;
  const lemma = `JsLifted_${definition.name}`;
  const printed = [...context.parts.values(), createDefinition(name, params, body)].map(printOperator);
  const texts = printed.filter((text) => text !== undefined);
  if (texts.length < printed.length) return undefined;
  const args = params.length === 0 ? "" : `(${params.join(", ")})`;
  const quantifier = params.length === 0 ? "" : `\\A ${params.join(", ")} : `;
  return {
    name,
    body,
    parts: context.parts,
    lemma,
    definitions: texts,
    proof: [
      `LEMMA ${lemma} == ${quantifier}${operator}${args} = ${name}${args}`,
      `  BY SMT, IsaM("fast") DEF ${[operator, name, ...context.parts.keys(), ...inlined].join(", ")}`,
    ].join("\n"),
  };
};

/** Writes the parts that expression applies as what they build. */
export const expandParts = (
  expression: Expression,
  parts: ReadonlyMap<string, OperatorDefinition>,
): Expression =>
  mapExpression(expression, (inner) => {
    const operator = inner.kind === "Apply" ? inner.operator : inner.kind === "Identifier" ? inner.name : "";
    const part = parts.get(operator);
    if (part === undefined) return inner;
    const args = inner.kind === "Apply" ? inner.args : [];
    return expandParts(
      applyOperators(part.body, new Map(part.params.map((param, index) => [param.name, args[index]]))),
      parts,
    );
  });
