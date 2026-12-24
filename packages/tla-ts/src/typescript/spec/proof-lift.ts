import {
  isRecursiveConstruction,
  type Definition,
  type Expression,
  type OperatorDefinition,
} from "../../ast";
import {
  addNames,
  applyOperators,
  getExpressionReferences,
  mapExpression,
  mapScoped,
  renameBound,
} from "./proof-expressions";
import { printOperator } from "./proof-recursion";
import { printExpression } from "./proof-slice";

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

const inline = (
  expression: Expression,
  definitions: ReadonlyMap<string, Definition>,
  collecting: ReadonlySet<string>,
  inlined: Set<string>,
): Expression => {
  let count = 0;
  const visit = (inner: Expression): Expression => {
    if (inner.kind === "Apply") {
      const definition = definitions.get(inner.operator);
      if (
        definition?.kind === "Operator" &&
        !definition.isRecursive &&
        !collecting.has(definition.name) &&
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

/** Writes the applications of the operators that expression's LETs define with parameters as their bodies. */
export const inlineLocals = (expression: Expression) =>
  inline(expression, new Map(), new Set(), new Set());

const isReadingAt = (expression: Expression): boolean => {
  if (expression.kind === "ExceptAt") return true;
  let isFound = false;
  mapScoped(expression, (inner, _names, isUpdate) => {
    if (!isUpdate && isReadingAt(inner)) isFound = true;
    return inner;
  });
  return isFound;
};

const replaceAt = (value: Expression, previous: Expression, name: string): Expression =>
  value.kind === "ExceptAt"
    ? previous
    : mapScoped(value, (inner, names, isUpdate) =>
        isUpdate || names.includes(name) ? inner : replaceAt(inner, previous, name),
      );

const getFieldReads = (expression: Expression): Expression | undefined => {
  if (expression.kind !== "Except" || expression.function.kind !== "Identifier") return undefined;
  const state = expression.function;
  const fields = expression.updates.flatMap((update) =>
    update.path.length === 1 && update.path[0].kind === "Field" ? [update.path[0].name] : [],
  );
  if (new Set(fields).size < expression.updates.length) return undefined;
  return {
    ...expression,
    updates: expression.updates.map((update, index) => ({
      ...update,
      value: replaceAt(
        update.value,
        { kind: "FieldAccess", record: state, field: fields[index], location: expression.location },
        state.name,
      ),
    })),
  };
};

const writeFieldReads = (body: Expression): Expression => {
  const expression = mapScoped(body, writeFieldReads);
  return getFieldReads(expression) ?? expression;
};

interface NamedUpdate {
  application: string;
  update: string;
  /** The update, with the fields it replaces read from the state. */
  reads: string;
  params: string[];
}

/** Names the updates of several fields that read what they replace, which only their field reads equal by more than the definitions. */
const nameUpdates = (
  expression: Expression,
  locals: ReadonlySet<string>,
  named: NamedUpdate[],
): Expression => {
  const isReading =
    expression.kind === "Except" &&
    expression.updates.length > 1 &&
    expression.updates.some((update) => isReadingAt(update.value));
  if (!isReading || getFieldReads(expression) === undefined) {
    return mapScoped(expression, (inner, names) =>
      nameUpdates(inner, addNames(locals, names), named),
    );
  }
  const params = [...getExpressionReferences(expression)].filter((name) => locals.has(name));
  const application = getApplication(
    `JsUpdate_${named.length + 1}`,
    params.map((param) => getApplication(param, [])),
  );
  named.push({
    application: printExpression(application),
    update: printExpression(expression),
    reads: printExpression(writeFieldReads(expression)),
    params,
  });
  return application;
};

const isBuilding = (expression: Expression) =>
  (expression.kind === "FunctionConstruction" && !isRecursiveConstruction(expression)) ||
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
  const visit = (
    inner: Expression,
    bound: ReadonlySet<string>,
    isInUpdate: boolean,
  ): Expression => {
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

/** Lifts what the body of definition builds, where it builds something, with calls of the operators collecting as parts. The lemma states it of operator, whose body it is. */
export const liftOperator = (
  definition: Definition | undefined,
  operator: string,
  definitions: ReadonlyMap<string, Definition>,
  collecting: ReadonlySet<string>,
): LiftedOperator | undefined => {
  if (definition?.kind !== "Operator" || definition.params.some((param) => param.arity > 0)) {
    return undefined;
  }
  const params = definition.params.map((param) => param.name);
  const context: LiftContext = { name: definition.name, parts: new Map(), known: new Map() };
  const inlined = new Set<string>();
  const built = lift(
    inline(definition.body, definitions, collecting, inlined),
    new Set(params),
    context,
  );
  if (context.parts.size === 0) return undefined;
  const body = writeFieldReads(built);
  const name = `JsLift_${definition.name}`;
  const lemma = `JsLifted_${definition.name}`;
  const printed = [...context.parts.values(), createDefinition(name, params, body)].map(
    printOperator,
  );
  const texts = printed.filter((text) => text !== undefined);
  if (texts.length < printed.length) return undefined;
  const args = params.length === 0 ? "" : `(${params.join(", ")})`;
  const quantifier = params.length === 0 ? "" : `\\A ${params.join(", ")} : `;
  const named: NamedUpdate[] = [];
  const stated = printExpression(nameUpdates(built, new Set(params), named));
  const updates = named.map((_value, index) => `JsUpdate_${index + 1}`).join(", ");
  const defined = [operator, ...context.parts.keys(), ...inlined].join(", ");
  const applied = `${quantifier}${operator}${args} = `;
  const getUnfolding = (level: string, right: string, names: string) =>
    [
      `${level}1. ${applied}${operator}${args} OBVIOUS`,
      `${level} USE DEF ${names}`,
      `${level} USE ${level.trim()}1, (${applied}${right})`,
      `${level} HIDE DEF ${names}`,
      `${level} QED OBVIOUS`,
    ].join("\n");
  return {
    name,
    body,
    parts: context.parts,
    lemma,
    definitions: texts,
    proof: [
      `LEMMA ${lemma} == ${applied}${name}${args}`,
      ...(named.length === 0
        ? [getUnfolding("  <1>", `${name}${args}`, `${defined}, ${name}`)]
        : [
            `  <1> DEFINE ${named.map((update) => `${update.application} == ${update.update}`).join("\n")}`,
            `  <1>1. ${applied}${stated}`,
            getUnfolding("    <2>", stated, `${defined}, ${updates}`),
            ...named.map(
              (update, index) =>
                `  <1>${index + 2}. \\A ${update.params.join(", ")} : ${update.application} = ${update.reads} BY JsSMT`,
            ),
            `  <1> HIDE DEF ${updates}`,
            `  <1> QED BY JsSMT, ${named.map((_value, index) => `<1>${index + 2}`).join(", ")}, <1>1 DEF ${name}`,
          ]),
    ].join("\n"),
  };
};

/** Writes the parts that expression applies as what they build. */
export const expandParts = (
  expression: Expression,
  parts: ReadonlyMap<string, OperatorDefinition>,
): Expression =>
  mapExpression(expression, (inner) => {
    const operator =
      inner.kind === "Apply" ? inner.operator : inner.kind === "Identifier" ? inner.name : "";
    const part = parts.get(operator);
    if (part === undefined) return inner;
    const args = inner.kind === "Apply" ? inner.args : [];
    return expandParts(
      applyOperators(
        part.body,
        new Map(part.params.map((param, index) => [param.name, args[index]])),
      ),
      parts,
    );
  });
