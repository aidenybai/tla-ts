import type { Definition, Expression } from "../ast";
import {
  evaluate,
  getDefinitionClosure,
  getOperatorCode,
  type ArgumentBinding,
  type Context,
} from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import type { Value } from "../values";
import { addCount, counts, type Kind } from "./engine";

export interface Program {
  context: Context;
  inferred: Map<string, Kind | undefined>;
}

export const getShortName = (key: string) => key.slice(0, key.indexOf("@") >>> 0);

export const getGlobalValue = (
  program: Program,
  expression: Expression & { kind: "Identifier" },
) => {
  const environment = program.context.environment;
  const constant = environment.constants.get(expression.name);
  if (constant !== undefined) return constant;
  const builtin = environment.builtins.get(expression.name);
  if (builtin !== undefined && builtin.arity === 0) return builtin.evaluate([], program.context);
  const definition = environment.definitions.get(expression.name);
  if (definition?.kind !== "Operator" || definition.params.length > 0) {
    throw new TlaStepEngineFallback(`the operator ${expression.name} as a value`);
  }
  return evaluate(expression, { ...program.context, scope: undefined });
};

export const getTlaDefinition = (program: Program, key: string) => {
  const environment = program.context.environment;
  return environment.definitions.get(key) ?? environment.replacedDefinitions.get(key);
};

export const callOperatorCode = (
  definition: Definition & { kind: "Operator" },
  context: Context,
  args: Value[],
) =>
  getOperatorCode(getDefinitionClosure(definition), context.environment).call(
    context,
    ...args.map((value): ArgumentBinding => ({
      kind: "Value",
      value,
      argument: undefined,
      isSelf: false,
    })),
  );

export const callTla = (program: Program, key: string, args: Value[]): Value => {
  const environment = program.context.environment;
  const definition = environment.definitions.get(key);
  if (definition?.kind === "Operator") {
    if (definition.params.some((param) => param.arity > 0))
      throw new TlaStepEngineFallback(`${key} of an operator`);
    return callOperatorCode(definition, program.context, args);
  }
  const builtin = environment.builtins.get(key);
  if (builtin === undefined) throw new TlaStepEngineFallback(`no definition of ${key}`);
  return builtin.evaluate(args, program.context);
};

export const inferKind = (program: Program, key: string, argKinds: Kind[]): Kind | undefined => {
  const memo = `${key}(${argKinds.join(",")})`;
  if (program.inferred.has(memo)) return program.inferred.get(memo);
  program.inferred.set(memo, undefined);
  const definition = getTlaDefinition(program, key);
  const kind =
    OVERRIDE_KINDS.get(key) ??
    (definition?.kind === "Operator"
      ? inferExpressionKind(
          program,
          definition.body,
          new Map(definition.params.map((param, index) => [param.name, argKinds[index]])),
          key,
        )
      : "value");
  program.inferred.set(memo, kind);
  return kind;
};

const mergeKinds = (kinds: (Kind | undefined)[], key: string): Kind | undefined => {
  const known = kinds.filter((kind) => kind !== undefined);
  if (known.length === 0) return undefined;
  if (known.some((kind) => kind !== known[0])) {
    addCount(counts.fallbacks, `infer: tails of different kinds in ${key}: ${known.join(", ")}`);
    return undefined;
  }
  return known[0];
};

const OVERRIDE_KINDS = new Map<string, Kind>([
  ["UnhandledRejection@ESRuntime", "result"],
  ["AssignKeys@ESRuntime", "result"],
  ["HasBinding@ESRuntime", "result"],
  ["GetBindingValue@ESRuntime", "result"],
  ["NamespaceGet@ESRuntime", "result"],
  ["IdentifierValue@ESRuntime", "result"],
]);

const INTRINSIC_KINDS = new Map<string, Kind>([
  ["Ok", "result"],
  ["Abrupt", "result"],
  ["ThrowValue", "result"],
  ["IsAbrupt", "value"],
  ["Val", "value"],
  ["IsSuspended", "value"],
  ["StatementResult", "result"],
  ["InCallerRealm", "result"],
]);

export const isStop = (expression: Expression) =>
  expression.kind === "Apply" && expression.operator === "Assert";

const inferExpressionKind = (
  program: Program,
  expression: Expression,
  locals: Map<string, Kind | undefined>,
  key: string,
): Kind | undefined => {
  switch (expression.kind) {
    case "Identifier": {
      if (expression.resolution?.kind === "Local") return locals.get(expression.name);
      const definition = getTlaDefinition(program, expression.name);
      return definition?.kind === "Operator" && isStop(definition.body) ? undefined : "value";
    }
    case "Let": {
      const inner = new Map(locals);
      for (const definition of expression.definitions) {
        if (definition.kind !== "Operator" || definition.params.length > 0) continue;
        inner.set(definition.name, inferExpressionKind(program, definition.body, inner, key));
      }
      return inferExpressionKind(program, expression.body, inner, key);
    }
    case "If":
      return mergeKinds(
        [
          inferExpressionKind(program, expression.consequent, locals, key),
          inferExpressionKind(program, expression.alternative, locals, key),
        ],
        key,
      );
    case "Case":
      return mergeKinds(
        [
          ...expression.arms.map((arm) => inferExpressionKind(program, arm.body, locals, key)),
          ...(expression.other === undefined
            ? []
            : [inferExpressionKind(program, expression.other, locals, key)]),
        ],
        key,
      );
    case "Except":
      return inferExpressionKind(program, expression.function, locals, key);
    case "FieldAccess": {
      const record = inferExpressionKind(program, expression.record, locals, key);
      if (record === undefined) return undefined;
      return expression.field === "s" &&
        (record === "result" || record === "record" || record === "iterated")
        ? "state"
        : "value";
    }
    case "Record": {
      const names = expression.fields.map((field) => field.name);
      if (!names.includes("s")) return "value";
      if (!names.includes("c")) return "record";
      return names.includes("it") ? "iterated" : "result";
    }
    case "Apply": {
      if (expression.resolution?.kind === "Local") return undefined;
      const intrinsic = expression.operator.endsWith("@ESRuntime")
        ? INTRINSIC_KINDS.get(getShortName(expression.operator))
        : undefined;
      if (intrinsic !== undefined) return intrinsic;
      if (isStop(expression)) return undefined;
      const argKinds = expression.args.map((argument) =>
        inferExpressionKind(program, argument, locals, key),
      );
      const known = argKinds.filter((kind) => kind !== undefined);
      if (known.length !== argKinds.length) return undefined;
      return inferKind(program, expression.operator, known);
    }
    default:
      return "value";
  }
};
