import type { Definition, Expression } from "../ast";
import {
  bindValue,
  evaluate,
  getLookupValue,
  type Builtin,
  type Context,
  type Scope,
} from "../evaluate";
import { TlaError, TlaStepEngineFallback } from "../errors";
import { applyFunction, createRecord, createTuple, updateFunction, type Value } from "../values";
import {
  ABRUPT,
  addCount,
  counts,
  enterRealm,
  isEmpty,
  Extended,
  fromCompletion,
  fromResult,
  getResultValue,
  isAbrupt,
  toResultRecord,
  type Result,
  registers,
  STATE,
  toCompletion,
  updateEmpty,
  type Kind,
  type StateRecord,
} from "./engine";
import { getField, getFieldOf, getNumber } from "./heap";

// A closure compiler of ProgramCode's definitions. Each expression compiles to a closure over an
// array of locals, typed by a kind: a value is a TLA+ value; a state is the heap's, which runs
// mutate in place; a result is its completion unboxed, a value for a normal one and ABRUPT for
// another; a record is a state record's other fields. A state threads linearly through the code
// the specializer writes, which the compiler checks with a version per state: a closure that reads
// a state other than the latest can't run on a heap that only holds the latest, and the
// definition doesn't compile. An operator with a native implementation runs it; any other runs in
// JS.tla, on the state materialized where it takes one.

type Run = (locals: unknown[]) => unknown;

interface Code {
  kind: Kind;
  // The version of the state the closure carries or reads.
  version: number;
  // Whether the closure reads or changes a state.
  reads: boolean;
  run: Run;
}

interface Local {
  slot: number;
  kind: Kind;
  version: number;
  reads: boolean;
  // A LET definition of a value, which runs where its name is first read, as TLA+ evaluates it.
  lazy?: Run;
  // The definition's state parameter, whose frame the definition may restore once it's stale.
  isEntryState?: boolean;
  // Whether a LET definition that reads the state runs where it's defined, as one of its names
  // reads it once the state changed.
  mode?: { isEager: boolean };
  // A LET operator of parameters, which each application compiles in place, in the scope that it
  // was defined in.
  operator?: { definition: Definition & { kind: "Operator" }; scope: Map<string, Local> };
  // The slot of the TLA+ state that a state or result holds, made where it's defined, which an
  // expression that JS.tla evaluates reads once the state changed; -1 where none reads it.
  snapshot?: { slot: number };
}

// A TLA+ error that a LET definition of a state threw before it changed the heap, which its name
// throws where TLA+'s lazy evaluation reaches it.
const deferError = (error: unknown, mark: number) => {
  if (!(error instanceof TlaError) || registers.heap.mutations !== mark) throw error;
  return new Thrown(error);
};

// The materialized state of a state or result local, where an expression reads it stale.
const takeSnapshot = (locals: unknown[], snapshot: { slot: number }) => {
  if (snapshot.slot >= 0) {
    locals[snapshot.slot] = registers.heap.materialize(registers.constants.emptyTuple);
  }
};

// What a lazy LET definition's slot holds until its name is read.
const UNSET: unique symbol = Symbol("unset");

export interface CompiledDefinition {
  kind: Kind;
  slotCount: number;
  run: Run;
}

export interface Native {
  params: Kind[];
  kind: Kind;
  run: (args: unknown[]) => unknown;
}

interface Placeholder {
  definition?: CompiledDefinition;
  kind: Kind;
  inferred: Kind | undefined;
}

export interface Program {
  context: Context;
  natives: Map<string, Native>;
  definitions: Map<string, CompiledDefinition | null>;
  compiling: Map<string, Placeholder>;
  inferred: Map<string, Kind | undefined>;
  completionOnly: Map<string, boolean>;
}

interface Unit {
  program: Program;
  slotCount: number;
  version: number;
  versions: number;
  entryFrameSlot: number | undefined;
  // The slots of the entry state's fields that the definition reads once the state changed, which
  // it reads as it starts.
  entryFields: Map<string, number>;
  // The definition the unit compiles, which a branch that doesn't compile runs in JS.tla from its
  // parameters where nothing before the branch changed the state.
  entry: Entry | undefined;
  // How deep the LET operators it compiles in place nest.
  inlining?: number;
}

interface Entry {
  key: string;
  kinds: Kind[];
  slots: number[];
  kind: Kind | undefined;
}

// A TLA+ error that a LET definition's eager evaluation threw, which its name throws where TLA+'s
// lazy evaluation would reach it.
class Thrown {
  readonly error: unknown;

  constructor(error: unknown) {
    this.error = error;
  }
}

const nextVersion = (unit: Unit) => {
  unit.version = ++unit.versions;
  return unit.version;
};

const isCarrying = (kind: Kind) => kind !== "value";

const getShortName = (key: string) => key.slice(0, key.indexOf("@") >>> 0);

// A global name's value: a constant, a builtin of no arguments, or a definition of none, which
// can't read a state.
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

// The TLA+ definition of an operator, or of one that a builtin overrides.
export const getTlaDefinition = (program: Program, key: string) => {
  const environment = program.context.environment;
  return environment.definitions.get(key) ?? environment.replacedDefinitions.get(key);
};

// Calls a definition or builtin of the check by its key with values, as JS.tla runs it.
export const callTla = (program: Program, key: string, args: Value[]): Value => {
  const environment = program.context.environment;
  const definition = environment.definitions.get(key);
  if (definition?.kind === "Operator") {
    if (definition.params.some((param) => param.arity > 0))
      throw new TlaStepEngineFallback(`${key} of an operator`);
    const scope = definition.params.reduce<Scope | undefined>(
      (inner, param, index) => bindValue(inner, param.name, args[index]),
      undefined,
    );
    return evaluate(definition.body, { ...program.context, scope });
  }
  const builtin = environment.builtins.get(key);
  if (builtin === undefined) throw new TlaStepEngineFallback(`no definition of ${key}`);
  return builtin.evaluate(args, program.context);
};

// The kind of what a definition returns from arguments of kinds, from the kinds of its tails.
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
  // Tails of different kinds leave the kind unknown, which a crossing can't take.
  if (known.some((kind) => kind !== known[0])) {
    addCount(counts.fallbacks, `infer: tails of different kinds in ${key}: ${known.join(", ")}`);
    return undefined;
  }
  return known[0];
};

// The kinds of the runtime's operators that tla-ts overrides with builtins and that take a state.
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

const inferExpressionKind = (
  program: Program,
  expression: Expression,
  locals: Map<string, Kind | undefined>,
  key: string,
): Kind | undefined => {
  switch (expression.kind) {
    case "Identifier":
      return expression.resolution?.kind === "Local" ? locals.get(expression.name) : "value";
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
      return expression.field === "s" && (record === "result" || record === "record")
        ? "state"
        : "value";
    }
    case "Record": {
      const names = expression.fields.map((field) => field.name);
      if (!names.includes("s")) return "value";
      return names.includes("c") ? "result" : "record";
    }
    case "Apply": {
      if (expression.resolution?.kind === "Local") return undefined;
      const intrinsic = expression.operator.endsWith("@ESRuntime")
        ? INTRINSIC_KINDS.get(getShortName(expression.operator))
        : undefined;
      if (intrinsic !== undefined) return intrinsic;
      // Assert(FALSE, text) stops the check, so its tail has no kind.
      if (expression.operator === "Assert") return undefined;
      const argKinds = expression.args.map((arg) => inferExpressionKind(program, arg, locals, key));
      if (argKinds.some((kind) => kind === undefined)) return undefined;
      return inferKind(program, expression.operator, argKinds as Kind[]);
    }
    default:
      return "value";
  }
};

// Arguments run in order, with the heap's register holding the completion of the abrupt one, which
// a later argument may have replaced.
const runArguments = (runs: Run[], locals: unknown[]) => {
  const values: unknown[] = [];
  let completion: Value | undefined;
  for (let index = 0; index < runs.length; index++) {
    const arg = runs[index](locals);
    if (arg === ABRUPT) {
      if (completion !== undefined) throw new TlaStepEngineFallback("two abrupt arguments");
      completion = registers.heap.completion;
    }
    values.push(arg);
  }
  if (completion !== undefined) registers.heap.completion = completion;
  return values;
};

const runAll = (runs: Run[], locals: unknown[]) => {
  const values: unknown[] = [];
  for (let index = 0; index < runs.length; index++) values.push(runs[index](locals));
  return values;
};

const requireCurrent = (unit: Unit, code: Code) => {
  if (isCarrying(code.kind) && code.version !== unit.version)
    throw new TlaStepEngineFallback("a stale state");
};

// Arguments in order, each that carries a state carrying the latest as the call runs. A value is
// what it was as it ran, which its own closure ran on the state it read.
const compileArguments = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  isCompletionAt: (index: number) => boolean = () => false,
) => {
  const codes = args.map((arg) => compileExpression(unit, scope, arg));
  codes.forEach((code, index) => {
    if (code.kind !== "result" || !isCompletionAt(index)) requireCurrent(unit, code);
  });
  return codes;
};

const COMPLETION_READERS = new Set(["IsAbrupt", "Val", "IsSuspended"]);

// Whether a definition reads its parameter at a position, a result, only for its completion, so
// that a caller may pass a result whose state is no longer the heap's.
const isCompletionParameter = (program: Program, key: string, position: number): boolean => {
  const memo = `${key}#${position}`;
  const found = program.completionOnly.get(memo);
  if (found !== undefined) return found;
  const definition = getTlaDefinition(program, key);
  if (definition?.kind !== "Operator" || position >= definition.params.length) return false;
  // A definition that recurses through its own parameter reads it as its other uses do, so the
  // analysis assumes it until it finds otherwise, and then forgets what it found assuming it.
  const before = new Set(program.completionOnly.keys());
  program.completionOnly.set(memo, true);
  const name = definition.params[position].name;
  const isOnly = (node: unknown): boolean => {
    if (typeof node !== "object" || node === null) return true;
    if (Array.isArray(node)) return node.every(isOnly);
    const expression = node as Expression;
    if (expression.kind === "Identifier" && expression.name === name) return false;
    if (
      expression.kind === "FieldAccess" &&
      expression.field === "c" &&
      expression.record.kind === "Identifier" &&
      expression.record.name === name
    ) {
      return true;
    }
    if (expression.kind === "Apply") {
      const operator =
        program.context.environment.substitutions.get(expression.operator) ?? expression.operator;
      const isReader =
        operator.endsWith("@ESRuntime") && COMPLETION_READERS.has(getShortName(operator));
      return expression.args.every((arg, index) =>
        arg.kind === "Identifier" && arg.name === name
          ? isReader ||
            (expression.resolution?.kind !== "Local" &&
              !program.natives.has(operator) &&
              isCompletionParameter(program, operator, index))
          : isOnly(arg),
      );
    }
    return Object.entries(node).every((entry) => entry[0] === "location" || isOnly(entry[1]));
  };
  const isCompletion = isOnly(definition.body);
  if (!isCompletion) {
    for (const other of program.completionOnly.keys()) {
      if (!before.has(other)) program.completionOnly.delete(other);
    }
  }
  program.completionOnly.set(memo, isCompletion);
  return isCompletion;
};

const compileValue = (unit: Unit, scope: Map<string, Local>, expression: Expression) => {
  const code = compileExpression(unit, scope, expression);
  if (code.kind !== "value") throw new TlaStepEngineFallback("a state where a value belongs");
  return code;
};

const value = (unit: Unit, run: Run, reads = false): Code => ({
  kind: "value",
  version: unit.version,
  reads,
  run,
});

const carrying = (unit: Unit, kind: Kind, run: Run): Code => ({
  kind,
  version: isCarrying(kind) ? nextVersion(unit) : unit.version,
  reads: true,
  run,
});

const compileApply = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Apply" },
): Code => {
  const key =
    unit.program.context.environment.substitutions.get(expression.operator) ?? expression.operator;
  if (key.endsWith("@ESRuntime")) {
    const intrinsic = compileIntrinsic(unit, scope, getShortName(key), expression.args);
    if (intrinsic !== undefined) return intrinsic;
  }
  if (expression.args.some((arg) => arg.kind === "Lambda")) {
    throw new TlaStepEngineFallback("a LAMBDA argument");
  }
  const isDefinition = !unit.program.natives.has(key);
  const codes = compileArguments(
    unit,
    scope,
    expression.args,
    (index) => isDefinition && isCompletionParameter(unit.program, key, index),
  );
  const runs = codes.map((code) => code.run);
  const kinds = codes.map((code) => code.kind);
  const reads = codes.some((code) => isCarrying(code.kind) || code.reads);
  const program = unit.program;
  const native = program.natives.get(key);
  if (native !== undefined && native.params.every((kind, index) => kind === kinds[index])) {
    const run = native.run;
    const call: Run = (locals) => {
      const args = runArguments(runs, locals);
      // A native port takes a result as a value or ABRUPT, so one with more fields runs in JS.tla.
      if (args.some((arg) => arg instanceof Extended)) {
        return crossInto(program, key, kinds, native.kind, args);
      }
      return run(args);
    };
    return native.kind === "value" ? value(unit, call, reads) : carrying(unit, native.kind, call);
  }
  const environment = program.context.environment;
  const isCarried = kinds.some(isCarrying);
  if (!environment.definitions.has(key)) {
    const builtin = environment.builtins.get(key);
    if (builtin === undefined) throw new TlaStepEngineFallback(`no operator ${key}`);
    if (!isCarried) return value(unit, compileBuiltin(program, builtin, runs), reads);
    if (!environment.replacedDefinitions.has(key)) {
      const kind = OVERRIDE_KINDS.get(key);
      if (kind === undefined) throw new TlaStepEngineFallback(`a state passed to ${key}`);
      return carrying(unit, kind, compileCrossing(program, key, kinds, kind, runs));
    }
  }
  // An operator of values gives a value, which JS.tla's evaluation gives as it is.
  if (!isCarried) return value(unit, compileCrossing(program, key, kinds, "value", runs), reads);
  const compiled = getDefinition(program, key, kinds);
  if (compiled === null) {
    const kind = inferKind(program, key, kinds);
    if (kind === undefined) throw new TlaStepEngineFallback(`no kind for ${key}`);
    const crossing = compileCrossing(program, key, kinds, kind, runs);
    return kind === "value" ? value(unit, crossing, reads) : carrying(unit, kind, crossing);
  }
  const call = compileCall(key, compiled, runs, kinds);
  return compiled.kind === "value" ? value(unit, call, reads) : carrying(unit, compiled.kind, call);
};

// A call of a compiled definition, whose locals start with its parameters, each result followed
// by its completion where it's abrupt.
const compileCall = (
  key: string,
  compiled: CompiledDefinition | Placeholder,
  runs: Run[],
  kinds: Kind[],
): Run => {
  const getCompiled = (): CompiledDefinition => {
    const definition = "run" in compiled ? compiled : compiled.definition;
    if (definition === undefined) throw new TlaStepEngineFallback(`${key} before it compiled`);
    return definition;
  };
  return (locals) => {
    const definition = getCompiled();
    // eslint-disable-next-line unicorn/no-new-array
    const inner = new Array<unknown>(definition.slotCount);
    let slot = 0;
    for (let index = 0; index < runs.length; index++) {
      const arg = runs[index](locals);
      inner[slot++] = arg;
      if (kinds[index] === "result") {
        if (arg === ABRUPT) inner[slot] = registers.heap.completion;
        slot++;
      }
    }
    return definition.run(inner);
  };
};

// An application of a LET operator, its body compiled in place with its parameters in new slots.
const compileLocalApply = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Apply" },
): Code => {
  const operator = scope.get(expression.operator)?.operator;
  if (operator === undefined) throw new TlaStepEngineFallback("a local operator");
  if ((unit.inlining ?? 0) > 8) throw new TlaStepEngineFallback("a LET operator that recurses");
  const codes = compileArguments(unit, scope, expression.args);
  const inner = new Map(operator.scope);
  const slots = operator.definition.params.map((param, index) => {
    const slot = unit.slotCount++;
    const code = codes[index];
    if (code.kind === "result") unit.slotCount++;
    inner.set(param.name, { slot, kind: code.kind, version: code.version, reads: code.reads });
    return slot;
  });
  unit.inlining = (unit.inlining ?? 0) + 1;
  const body = compileExpression(unit, inner, operator.definition.body);
  unit.inlining -= 1;
  const runs = codes.map((code) => code.run);
  const bodyRun = body.run;
  return {
    ...body,
    run: (locals) => {
      for (let index = 0; index < runs.length; index++) {
        const arg = runs[index](locals);
        locals[slots[index]] = arg;
        if (arg === ABRUPT) locals[slots[index] + 1] = registers.heap.completion;
      }
      return bodyRun(locals);
    },
  };
};

const compileBuiltin = (program: Program, builtin: Builtin, runs: Run[]): Run => {
  if (builtin.isLazy) throw new TlaStepEngineFallback(`the lazy builtin ${builtin.name}`);
  const binary = builtin.evaluateBinary;
  if (runs.length === 2 && binary !== undefined) {
    const left = runs[0];
    const right = runs[1];
    return (locals) => binary(left(locals) as Value, right(locals) as Value);
  }
  const unary = builtin.evaluateUnary;
  if (runs.length === 1 && unary !== undefined) {
    const only = runs[0];
    return (locals) => unary(only(locals) as Value);
  }
  return (locals) => builtin.evaluate(runAll(runs, locals) as Value[], program.context);
};

// Runs an operator in JS.tla on values, the state materialized where it takes one, after which the
// heap reads the state it returns.
export const crossInto = (
  program: Program,
  key: string,
  kinds: Kind[],
  kind: Kind,
  values: unknown[],
): unknown => {
  if (!kinds.some(isCarrying)) return callTla(program, key, values as Value[]);
  addCount(counts.crossings, key);
  const heap = registers.heap;
  const constants = registers.constants;
  const state = heap.materialize(constants.emptyTuple);
  const args = values.map((inner, index) =>
    kinds[index] === "value"
      ? (inner as Value)
      : kinds[index] === "state"
        ? state
        : toResultRecord(state, inner as Result),
  );
  const out = callTla(program, key, args);
  if (kind === "value") return out;
  if (kind === "state") {
    heap.rebase(out);
    return STATE;
  }
  heap.rebase(getFieldOf(out, "s"));
  if (kind === "result") return fromResult(out);
  return toStateRecord(out);
};

const compileCrossing = (
  program: Program,
  key: string,
  kinds: Kind[],
  kind: Kind,
  runs: Run[],
): Run => {
  if (kinds.includes("record")) throw new TlaStepEngineFallback(`a state record passed to ${key}`);
  if (!kinds.some(isCarrying) && kind !== "value")
    throw new TlaStepEngineFallback(`${key} makes a state of none`);
  return (locals) => crossInto(program, key, kinds, kind, runArguments(runs, locals));
};

const toStateRecord = (record: Value): StateRecord => {
  if (typeof record !== "object" || record.kind !== "Function")
    throw new TlaStepEngineFallback("a state record");
  const fields: StateRecord = new Map();
  for (let index = 0; index < record.domain.length; index++) {
    const name = record.domain[index] as string;
    if (name !== "s") fields.set(name, record.range[index]);
  }
  return fields;
};

// The compiled definition of an operator for arguments of kinds, a placeholder of one that is
// compiling, or null where it doesn't compile.
export const getDefinition = (
  program: Program,
  key: string,
  kinds: Kind[],
): CompiledDefinition | Placeholder | null => {
  const memo = `${key}(${kinds.join(",")})`;
  const compiling = program.compiling.get(memo);
  if (compiling !== undefined) return compiling;
  const found = program.definitions.get(memo);
  if (found !== undefined) return found;
  const definition = getTlaDefinition(program, key);
  if (definition?.kind !== "Operator" || definition.params.length !== kinds.length) {
    program.definitions.set(memo, null);
    return null;
  }
  let inferred: Kind | undefined;
  try {
    inferred = inferKind(program, key, kinds);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
  }
  const placeholder: Placeholder = { kind: inferred ?? "result", inferred };
  program.compiling.set(memo, placeholder);
  let compiled: CompiledDefinition | null = null;
  try {
    compiled = compileDefinition(program, key, definition, kinds);
    if (compiled.kind !== placeholder.kind && hasApplyOf(definition.body, key)) {
      throw new TlaStepEngineFallback(`${key} recurses through a kind it doesn't return`);
    }
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `compile: ${error.message}`);
    compiled = null;
  }
  program.compiling.delete(memo);
  placeholder.definition = compiled ?? undefined;
  program.definitions.set(memo, compiled);
  return compiled;
};

const hasApplyOf = (node: unknown, key: string): boolean => {
  if (typeof node !== "object" || node === null) return false;
  if (
    (node as { kind?: string }).kind === "Apply" &&
    (node as { operator?: string }).operator === key
  ) {
    return true;
  }
  return Object.values(node).some((inner) =>
    Array.isArray(inner) ? inner.some((item) => hasApplyOf(item, key)) : hasApplyOf(inner, key),
  );
};

// Calls an operator from a native port: its compiled definition, or JS.tla where it doesn't
// compile.
export const callOperator = (
  program: Program,
  key: string,
  kinds: Kind[],
  kind: Kind,
  values: unknown[],
): unknown => {
  const compiled = getDefinition(program, key, kinds);
  const definition =
    compiled === null ? undefined : "run" in compiled ? compiled : compiled.definition;
  if (definition === undefined) return crossInto(program, key, kinds, kind, values);
  return runDefinition(definition, kinds, values);
};

// A compiled definition run on values of kinds, each result followed by its completion.
export const runDefinition = (
  definition: CompiledDefinition,
  kinds: Kind[],
  values: unknown[],
): unknown => {
  // eslint-disable-next-line unicorn/no-new-array
  const locals = new Array<unknown>(definition.slotCount);
  let slot = 0;
  for (let index = 0; index < values.length; index++) {
    locals[slot++] = values[index];
    if (kinds[index] === "result") {
      if (values[index] === ABRUPT) locals[slot] = registers.heap.completion;
      slot++;
    }
  }
  return definition.run(locals);
};

const isReading = (node: unknown, name: string): boolean => {
  if (typeof node !== "object" || node === null) return false;
  if (
    (node as { kind?: string }).kind === "Identifier" &&
    (node as { name?: string }).name === name
  ) {
    return true;
  }
  return Object.values(node).some((inner) =>
    Array.isArray(inner) ? inner.some((item) => isReading(item, name)) : isReading(inner, name),
  );
};

// The compiled definition that a hook of ProgramCode runs for its arguments, the state first, and the
// arguments it passes: where the hook is a tree of IFs on its other arguments, the definition it
// applies to its parameters there, and otherwise the hook's own.
export const resolveHook = (program: Program, key: string, args: unknown[]) => {
  const definition = getTlaDefinition(program, key);
  if (definition?.kind !== "Operator" || definition.params.length !== args.length) return undefined;
  const stateName = definition.params[0].name;
  const scope = definition.params.reduce<Scope | undefined>(
    (inner, param, index) =>
      index === 0 ? inner : bindValue(inner, param.name, args[index] as Value),
    undefined,
  );
  let expression = definition.body;
  while (expression.kind === "If" && !isReading(expression.condition, stateName)) {
    expression = evaluate(expression.condition, { ...program.context, scope })
      ? expression.consequent
      : expression.alternative;
  }
  const positions =
    expression.kind === "Apply"
      ? expression.args.map((arg) =>
          arg.kind === "Identifier"
            ? definition.params.findIndex((param) => param.name === arg.name)
            : -1,
        )
      : [];
  const isDispatch =
    expression !== definition.body &&
    expression.kind === "Apply" &&
    positions[0] === 0 &&
    !positions.includes(-1);
  if (expression !== definition.body && !isDispatch) return undefined;
  const operator = isDispatch && expression.kind === "Apply" ? expression.operator : key;
  const values = isDispatch ? positions.map((position) => args[position]) : args;
  const kinds = values.map((_, index): Kind => (index === 0 ? "state" : "value"));
  const compiled = getDefinition(program, operator, kinds);
  return compiled === null || !("run" in compiled) || compiled.kind !== "result"
    ? undefined
    : { compiled, values };
};

// The value of the definition of no parameters that a tree of IFs on a definition's parameters
// names for these arguments, as the check evaluated it, or undefined.
export const resolveConstant = (program: Program, key: string, args: Value[]) => {
  const definition = getTlaDefinition(program, key);
  if (definition?.kind !== "Operator") return undefined;
  const scope = definition.params.reduce<Scope | undefined>(
    (inner, param, index) => bindValue(inner, param.name, args[index]),
    undefined,
  );
  let expression = definition.body;
  while (expression.kind === "If") {
    expression = evaluate(expression.condition, { ...program.context, scope })
      ? expression.consequent
      : expression.alternative;
  }
  if (expression.kind !== "Identifier") return undefined;
  const constant = program.context.environment.definitions.get(expression.name);
  return constant?.kind === "Operator" && constant.params.length === 0
    ? getLookupValue(constant, program.context.environment)
    : undefined;
};

const CODE_KINDS: Kind[] = ["state", "value", "value", "value"];

// A ProgramCode function's compiled code, CodeN(s, f, ctx, args), or undefined.
export const getCompiledCode = (program: Program, id: Value) => {
  const compiled = getDefinition(program, `Code${String(id)}@ProgramCode`, CODE_KINDS);
  return compiled === null || !("run" in compiled) ? undefined : compiled;
};

const compileDefinition = (
  program: Program,
  key: string,
  definition: Definition & { kind: "Operator" },
  kinds: Kind[],
): CompiledDefinition => {
  const memo = `${key}(${kinds.join(",")})`;
  if (definition.params.some((param) => param.arity > 0))
    throw new TlaStepEngineFallback("an operator parameter");
  const unit: Unit = {
    program,
    slotCount: 0,
    version: 0,
    versions: 0,
    entryFrameSlot: undefined,
    entryFields: new Map(),
    entry: undefined,
  };
  const scope = new Map<string, Local>();
  const slots: number[] = [];
  // The entry state, as its state and result parameters hold it.
  const entrySnapshot = { slot: -1 };
  definition.params.forEach((param, index) => {
    const kind = kinds[index];
    slots.push(unit.slotCount);
    scope.set(param.name, {
      slot: unit.slotCount++,
      kind,
      version: 0,
      reads: false,
      isEntryState: kind === "state",
      snapshot: kind === "state" || kind === "result" ? entrySnapshot : undefined,
    });
    if (kind === "result") unit.slotCount++;
  });
  if (!kinds.includes("record") && kinds.filter((kind) => kind === "result").length <= 1) {
    unit.entry = { key, kinds, slots, kind: program.compiling.get(memo)?.inferred };
  }
  const body = compileExpression(unit, scope, definition.body, true);
  const run = body.run;
  const frameSlot = unit.entryFrameSlot;
  const fields = [...unit.entryFields];
  return {
    kind: body.kind,
    slotCount: unit.slotCount,
    run:
      frameSlot === undefined && fields.length === 0 && entrySnapshot.slot < 0
        ? run
        : (locals) => {
            const heap = registers.heap;
            takeSnapshot(locals, entrySnapshot);
            if (frameSlot !== undefined) locals[frameSlot] = heap.getFrame();
            for (let index = 0; index < fields.length; index++) {
              locals[fields[index][1]] = heap.getStateField(fields[index][0]);
            }
            return run(locals);
          },
  };
};

// The slot of a field of the entry state, which the definition reads as it starts.
const getEntryField = (unit: Unit, field: string) => {
  const found = unit.entryFields.get(field);
  if (found !== undefined) return found;
  const slot = unit.slotCount++;
  unit.entryFields.set(field, slot);
  return slot;
};

const isEntryStateOf = (scope: Map<string, Local>, expression: Expression) =>
  expression.kind === "Identifier" && scope.get(expression.name)?.isEntryState === true;

const compileIdentifier = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Identifier" },
): Code => {
  if (expression.resolution?.kind !== "Local") {
    let global: Value;
    try {
      global = getGlobalValue(unit.program, expression);
    } catch (error) {
      // A constant whose TLA+ fails fails where its name runs.
      if (!(error instanceof TlaError) || error instanceof TlaStepEngineFallback) throw error;
      return value(unit, () => {
        throw error;
      });
    }
    return value(unit, () => global);
  }
  const local = scope.get(expression.name);
  if (local === undefined) throw new TlaStepEngineFallback(`the local ${expression.name}`);
  const slot = local.slot;
  const lazy = local.lazy;
  if (local.kind === "result") {
    return {
      kind: "result",
      version: local.version,
      reads: true,
      run: (locals) => {
        const result = locals[slot];
        if (result instanceof Thrown) throw result.error;
        if (result === ABRUPT) registers.heap.completion = locals[slot + 1] as Value;
        return result;
      },
    };
  }
  const mode = local.mode;
  if (mode !== undefined && lazy !== undefined) {
    // A value read from the state runs where its name is first read, while the state is the one it
    // read, and otherwise where it's defined.
    if (local.version !== unit.version) mode.isEager = true;
    return value(unit, (locals) => {
      let found = locals[slot];
      if (found === UNSET) {
        found = lazy(locals);
        locals[slot] = found;
      }
      if (found instanceof Thrown) throw found.error;
      return found;
    });
  }
  if (lazy === undefined) {
    return {
      kind: local.kind,
      version: local.version,
      reads: local.reads,
      run: isCarrying(local.kind)
        ? (locals) => {
            const found = locals[slot];
            if (found instanceof Thrown) throw found.error;
            return found;
          }
        : (locals) => locals[slot],
    };
  }
  return value(unit, (locals) => {
    const found = locals[slot];
    if (found !== UNSET) return found;
    const made = lazy(locals);
    locals[slot] = made;
    return made;
  });
};

const compileLet = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Let" },
  isTail: boolean,
): Code => {
  if (expression.instances !== undefined && expression.instances.length > 0)
    throw new TlaStepEngineFallback("a LET instance");
  const inner = new Map(scope);
  // Each definition's step as the LET starts, in their order.
  const steps: ((locals: unknown[]) => void)[] = [];
  for (const definition of expression.definitions) {
    if (definition.kind !== "Operator") throw new TlaStepEngineFallback("a LET function");
    if (definition.params.length > 0) {
      if (definition.params.some((param) => param.arity > 0))
        throw new TlaStepEngineFallback("a LET operator of operators");
      inner.set(definition.name, {
        slot: -1,
        kind: "value",
        version: unit.version,
        reads: false,
        operator: { definition, scope: inner },
      });
      continue;
    }
    const code = compileExpression(unit, inner, (definition as { body: Expression }).body);
    const slot = unit.slotCount++;
    const run = code.run;
    if (code.kind === "value" && code.reads) {
      const mode = { isEager: false };
      inner.set(definition.name, {
        slot,
        kind: "value",
        version: code.version,
        reads: true,
        lazy: run,
        mode,
      });
      steps.push((locals) => {
        if (!mode.isEager) {
          locals[slot] = UNSET;
          return;
        }
        try {
          locals[slot] = run(locals);
        } catch (error) {
          // A value's closure changes nothing before it throws, so its error waits for its name.
          if (!(error instanceof TlaError)) throw error;
          locals[slot] = new Thrown(error);
        }
      });
    } else if (code.kind === "value") {
      inner.set(definition.name, {
        slot,
        kind: "value",
        version: code.version,
        reads: false,
        lazy: run,
      });
      steps.push((locals) => {
        locals[slot] = UNSET;
      });
    } else if (code.kind === "result") {
      // A result's slot, and the next for its completion where it's abrupt, which a later abrupt
      // result replaces in the heap's register.
      unit.slotCount++;
      const snapshot = { slot: -1 };
      inner.set(definition.name, {
        slot,
        kind: "result",
        version: code.version,
        reads: true,
        snapshot,
      });
      steps.push((locals) => {
        const mark = registers.heap.mutations;
        let result: unknown;
        try {
          result = run(locals);
        } catch (error) {
          locals[slot] = deferError(error, mark);
          return;
        }
        locals[slot] = result;
        if (result === ABRUPT) locals[slot + 1] = registers.heap.completion;
        takeSnapshot(locals, snapshot);
      });
    } else {
      const snapshot = { slot: -1 };
      inner.set(definition.name, {
        slot,
        kind: code.kind,
        version: code.version,
        reads: true,
        snapshot: code.kind === "state" ? snapshot : undefined,
      });
      steps.push((locals) => {
        const mark = registers.heap.mutations;
        try {
          locals[slot] = run(locals);
        } catch (error) {
          locals[slot] = deferError(error, mark);
          return;
        }
        takeSnapshot(locals, snapshot);
      });
    }
  }
  const body = compileExpression(unit, inner, expression.body, isTail);
  const bodyRun = body.run;
  if (steps.length === 1) {
    const step = steps[0];
    return {
      kind: body.kind,
      version: body.version,
      reads: body.reads,
      run: (locals) => {
        step(locals);
        return bodyRun(locals);
      },
    };
  }
  return {
    kind: body.kind,
    version: body.version,
    reads: body.reads,
    run: (locals) => {
      for (let index = 0; index < steps.length; index++) steps[index](locals);
      return bodyRun(locals);
    },
  };
};

const compileBranch = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
  isTail: boolean,
): Code => {
  const start = unit.version;
  try {
    return compileExpression(unit, scope, expression, isTail);
  } catch (error) {
    const entry = unit.entry;
    // Only a branch in the definition's tail gives what the definition gives.
    if (
      !(error instanceof TlaStepEngineFallback) ||
      !isTail ||
      start !== 0 ||
      entry?.kind === undefined
    ) {
      throw error;
    }
    unit.version = start;
    addCount(counts.fallbacks, `branch: ${error.message}`);
    const program = unit.program;
    const kinds = entry.kinds;
    const slots = entry.slots;
    const kind = entry.kind;
    const crossing: Run = (locals) => {
      const values = slots.map((slot, index) => {
        const arg = locals[slot];
        if (kinds[index] === "result" && arg === ABRUPT) {
          registers.heap.completion = locals[slot + 1] as Value;
        }
        return arg;
      });
      return crossInto(program, entry.key, kinds, kind, values);
    };
    return kind === "value" ? value(unit, crossing, true) : carrying(unit, kind, crossing);
  }
};

const compileBranches = (
  unit: Unit,
  scope: Map<string, Local>,
  conditions: Expression[],
  bodies: Expression[],
  other: Expression | undefined,
  isTail: boolean,
): Code => {
  const start = unit.version;
  const truths: ((locals: unknown[]) => boolean)[] = [];
  const codes: Code[] = [];
  let isChanged = false;
  conditions.forEach((condition, index) => {
    unit.version = start;
    truths.push(compileTruth(unit, scope, condition));
    codes.push(compileBranch(unit, scope, bodies[index], isTail));
    isChanged ||= unit.version !== start;
  });
  unit.version = start;
  const otherCode = other === undefined ? undefined : compileBranch(unit, scope, other, isTail);
  isChanged ||= unit.version !== start;
  unit.version = start;
  const branches = [...bodies, ...(other === undefined ? [] : [other])];
  const kinded = [...codes, ...(otherCode === undefined ? [] : [otherCode])].filter(
    (_, index) => !isStop(branches[index]),
  );
  const kind = (kinded[0] ?? otherCode ?? codes[0]).kind;
  if (kinded.some((code) => code.kind !== kind))
    throw new TlaStepEngineFallback("branches of different kinds");
  const reads = codes.some((code) => code.reads) || otherCode?.reads === true;
  const version = isCarrying(kind) || isChanged ? nextVersion(unit) : start;
  const runs = codes.map((code) => code.run);
  const otherRun = otherCode?.run;
  if (truths.length === 1 && otherRun !== undefined) {
    const truth = truths[0];
    const then = runs[0];
    return {
      kind,
      version,
      reads,
      run: (locals) => (truth(locals) ? then(locals) : otherRun(locals)),
    };
  }
  return {
    kind,
    version,
    reads,
    run: (locals) => {
      for (let index = 0; index < truths.length; index++) {
        if (truths[index](locals)) return runs[index](locals);
      }
      if (otherRun === undefined) throw new TlaStepEngineFallback("a CASE that no arm matches");
      return otherRun(locals);
    },
  };
};

// An expression's closure. A tail is where the definition's value is the expression's.
const compileExpression = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
  isTail = false,
): Code => {
  const start = unit.version;
  try {
    return compileSyntax(unit, scope, expression, isTail);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    unit.version = start;
    return compileEvaluated(unit, scope, expression, error);
  }
};

const compileSyntax = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
  isTail: boolean,
): Code => {
  switch (expression.kind) {
    case "Number":
    case "String": {
      const literal = expression.value;
      return value(unit, () => literal);
    }
    case "Identifier":
      return compileIdentifier(unit, scope, expression);
    case "Apply":
      if (expression.resolution?.kind === "Local")
        return compileLocalApply(unit, scope, expression);
      return compileApply(unit, scope, expression);
    case "Let":
      return compileLet(unit, scope, expression, isTail);
    case "If":
      if (isIterationEndTest(expression.condition, expression.consequent)) {
        return compileIterationEnd(unit, scope, expression, isTail);
      }
      if (isSuspendedTest(expression.condition)) {
        // Only a generator's or async function's body suspends, which the engine doesn't run.
        const otherwise = compileExpression(unit, scope, expression.alternative, isTail);
        const run = otherwise.run;
        const condition = compileTruth(unit, scope, expression.condition);
        return {
          ...otherwise,
          run: (locals) => {
            if (condition(locals)) throw new TlaStepEngineFallback("a suspension");
            return run(locals);
          },
        };
      }
      return compileBranches(
        unit,
        scope,
        [expression.condition],
        [expression.consequent],
        expression.alternative,
        isTail,
      );
    case "Case":
      return compileBranches(
        unit,
        scope,
        expression.arms.map((arm) => arm.condition),
        expression.arms.map((arm) => arm.body),
        expression.other,
        isTail,
      );
    case "And":
    case "Or": {
      const operands = expression.operands.map((operand) => compileTruth(unit, scope, operand));
      const isAnd = expression.kind === "And";
      return value(unit, (locals) => {
        for (const operand of operands) {
          if (operand(locals) !== isAnd) return !isAnd;
        }
        return isAnd;
      });
    }
    case "Tuple": {
      const codes = expression.elements.map((element) => compileValue(unit, scope, element));
      const runs = codes.map((code) => code.run);
      return value(
        unit,
        (locals) => createTuple(runAll(runs, locals) as Value[]),
        codes.some((code) => code.reads),
      );
    }
    case "Record": {
      if (expression.fields.some((field) => field.name === "s")) {
        return compileStateRecord(unit, scope, expression);
      }
      const names = expression.fields.map((field) => field.name);
      const codes = expression.fields.map((field) => compileValue(unit, scope, field.value));
      const runs = codes.map((code) => code.run);
      return value(
        unit,
        (locals) => {
          const values = runAll(runs, locals) as Value[];
          return createRecord(names.map((name, index) => [name, values[index]]));
        },
        codes.some((code) => code.reads),
      );
    }
    case "FieldAccess":
      return compileFieldAccess(unit, scope, expression);
    case "FunctionApplication": {
      if (expression.args.length !== 1)
        throw new TlaStepEngineFallback("a function of a tuple of arguments");
      const target = compileValue(unit, scope, expression.function);
      const arg = compileValue(unit, scope, expression.args[0]);
      const run = target.run;
      const argRun = arg.run;
      return value(
        unit,
        (locals) => applyFunction(run(locals) as Value, argRun(locals) as Value),
        target.reads || arg.reads,
      );
    }
    case "Except":
      return compileExcept(unit, scope, expression);
    case "SetEnumeration": {
      if (hasLocal(expression)) throw new TlaStepEngineFallback("a set of locals");
      const set = evaluate(expression, { ...unit.program.context, scope: undefined });
      return value(unit, () => set);
    }
    case "Lambda":
      throw new TlaStepEngineFallback("a LAMBDA outside an operator's arguments");
    default:
      throw new TlaStepEngineFallback(`a ${expression.kind} expression`);
  }
};

const collectLocals = (node: unknown, names: Set<string>) => {
  if (typeof node !== "object" || node === null) return;
  const inner = node as { kind?: string; name?: string; resolution?: { kind: string } };
  if (inner.kind === "Identifier" && inner.resolution?.kind === "Local")
    names.add(inner.name ?? "");
  if (inner.kind === "Apply" && inner.resolution?.kind === "Local") {
    throw new TlaStepEngineFallback("a LET operator in an expression that JS.tla evaluates");
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const item of value) collectLocals(item, names);
    else collectLocals(value, names);
  }
};

// An expression that the compiler doesn't compile, which JS.tla evaluates with its locals bound,
// on the current state materialized where it reads or makes one, after which the heap reads the
// state it makes.
const compileEvaluated = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
  cause = new TlaStepEngineFallback(`a ${expression.kind} expression`),
): Code => {
  // An operator's name, or a LAMBDA, is no value that JS.tla can evaluate on its own.
  if (
    expression.kind === "Identifier" ||
    expression.kind === "Lambda" ||
    expression.kind === "OperatorReference"
  ) {
    throw cause;
  }
  const names = new Set<string>();
  collectLocals(expression, names);
  const kinds = new Map<string, Kind | undefined>();
  for (const [name, local] of scope)
    kinds.set(name, local.operator === undefined ? local.kind : undefined);
  const kind = inferExpressionKind(unit.program, expression, kinds, "");
  if (kind === undefined) throw cause;
  const reads: Code[] = [];
  const bound: { name: string; kind: Kind; run: Run; snapshot: number }[] = [];
  for (const name of names) {
    const local = scope.get(name);
    if (local === undefined) continue;
    if (local.operator !== undefined) throw cause;
    const isStale = isCarrying(local.kind) && local.version !== unit.version;
    if (isStale && (local.snapshot === undefined || local.kind === "record")) throw cause;
    const code = compileIdentifier(unit, scope, {
      kind: "Identifier",
      name,
      resolution: { kind: "Local" },
      location: expression.location,
    } as Expression & { kind: "Identifier" });
    reads.push(code);
    if (isStale && local.snapshot !== undefined) {
      if (local.snapshot.slot < 0) local.snapshot.slot = unit.slotCount++;
      bound.push({ name, kind: code.kind, run: code.run, snapshot: local.snapshot.slot });
    } else bound.push({ name, kind: code.kind, run: code.run, snapshot: -1 });
  }
  const program = unit.program;
  const isReadingState =
    isCarrying(kind) || bound.some((local) => local.kind !== "value" && local.snapshot < 0);
  const run: Run = (locals) => {
    const heap = registers.heap;
    const state = isReadingState ? heap.materialize(registers.constants.emptyTuple) : undefined;
    let inner: Scope | undefined;
    for (const local of bound) {
      const found = local.run(locals);
      const localState = local.snapshot < 0 ? state : (locals[local.snapshot] as Value);
      inner = bindValue(
        inner,
        local.name,
        local.kind === "value"
          ? (found as Value)
          : local.kind === "state"
            ? (localState as Value)
            : local.kind === "record"
              ? createRecord([["s", localState as Value], ...(found as StateRecord)])
              : toResultRecord(localState as Value, found as Result),
      );
    }
    const out = evaluate(expression, { ...program.context, scope: inner });
    if (kind === "value") return out;
    if (kind === "state") {
      heap.rebase(out);
      return STATE;
    }
    heap.rebase(getFieldOf(out, "s"));
    return kind === "result" ? fromResult(out) : toStateRecord(out);
  };
  return kind === "value"
    ? value(unit, run, isReadingState || reads.some((code) => code.reads))
    : carrying(unit, kind, run);
};

// IF IterationEnd(r, labels, v) # Empty THEN IterationEnd(r, labels, v) ELSE ..., as a loop's
// code ends an iteration.
const isIterationEndTest = (condition: Expression, consequent: Expression) =>
  condition.kind === "Apply" &&
  condition.operator === "#" &&
  condition.args[0].kind === "Apply" &&
  condition.args[0].operator === "IterationEnd@ESRuntime" &&
  condition.args[1].kind === "Identifier" &&
  (condition.args[1].name === "Empty" || condition.args[1].name.startsWith("Empty@")) &&
  consequent.kind === "Apply" &&
  consequent.operator === "IterationEnd@ESRuntime" &&
  JSON.stringify(consequent.args.map(stripLocation)) ===
    JSON.stringify(condition.args[0].args.map(stripLocation));

const stripLocation = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(stripLocation);
  if (typeof node !== "object" || node === null) return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter((entry) => entry[0] !== "location")
      .map((entry) => [entry[0], stripLocation(entry[1])]),
  );
};

// IterationEnd(r, labels, v): Empty where the loop continues, and otherwise the result abrupt with
// UpdateEmpty(r.c, v).
const compileIterationEnd = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "If" },
  isTail: boolean,
): Code => {
  const args = (expression.consequent as Expression & { kind: "Apply" }).args;
  const result = compileResult(unit, scope, args[0]);
  const labels = compileValue(unit, scope, args[1]).run;
  const last = compileValue(unit, scope, args[2]).run;
  const run = result.run;
  const program = unit.program;
  const start = unit.version;
  const otherwise = compileExpression(unit, scope, expression.alternative, isTail);
  if (otherwise.kind !== "result")
    throw new TlaStepEngineFallback("a loop that continues to other than a result");
  const otherwiseRun = otherwise.run;
  unit.version = start;
  return {
    kind: "result",
    version: nextVersion(unit),
    reads: true,
    run: (locals) => {
      const inner = run(locals) as Result;
      const completion = toCompletion(inner);
      if (callTla(program, "LoopContinues@ESRuntime", [completion, labels(locals) as Value])) {
        return otherwiseRun(locals);
      }
      return fromCompletion(updateEmpty(completion, last(locals) as Value));
    },
  };
};

const isSuspendedTest = (expression: Expression) =>
  expression.kind === "Apply" && expression.operator === "IsSuspended@ESRuntime";

// Assert(FALSE, text), which stops the check wherever it runs.
const isStop = (expression: Expression) =>
  expression.kind === "Apply" &&
  expression.operator === "Assert" &&
  expression.args[0]?.kind === "Identifier" &&
  expression.args[0].name === "FALSE";

// [s |-> state, c |-> completion], a result, or [s |-> state, ...], a state record.
const compileStateRecord = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Record" | "RecordSet" },
): Code => {
  const start = unit.version;
  try {
    return compileStateFields(unit, scope, expression.fields);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    // Fields that read the state the record's s replaces run before s, which no field can read.
    unit.version = start;
    return compileStateFields(unit, scope, [
      ...expression.fields.filter((field) => field.name !== "s"),
      ...expression.fields.filter((field) => field.name === "s"),
    ]);
  }
};

const compileStateFields = (
  unit: Unit,
  scope: Map<string, Local>,
  fields: { name: string; value: Expression }[],
): Code => {
  const names = fields.map((field) => field.name);
  const codes = fields.map((field) => compileExpression(unit, scope, field.value));
  codes.forEach((code, index) => {
    if (code.kind !== (names[index] === "s" ? "state" : "value"))
      throw new TlaStepEngineFallback("a state record's field");
  });
  codes.forEach((code) => requireCurrent(unit, code));
  const runs = codes.map((code) => code.run);
  if (names.length === 2 && names.includes("c")) {
    const completion = runs[names.indexOf("c")];
    const state = runs[names.indexOf("s")];
    return {
      kind: "result",
      version: unit.version,
      reads: true,
      run:
        names[0] === "s"
          ? (locals) => {
              state(locals);
              return fromCompletion(completion(locals) as Value);
            }
          : (locals) => {
              const made = completion(locals) as Value;
              state(locals);
              return fromCompletion(made);
            },
    };
  }
  if (names.includes("c")) {
    return {
      kind: "result",
      version: unit.version,
      reads: true,
      run: (locals) => {
        const fields: StateRecord = new Map();
        let completion: Value = 0;
        names.forEach((name, index) => {
          const field = runs[index](locals);
          if (name === "c") completion = field as Value;
          else if (name !== "s") fields.set(name, field as Value);
        });
        return new Extended(completion, fields);
      },
    };
  }
  return {
    kind: "record",
    version: unit.version,
    reads: true,
    run: (locals) => {
      const fields: StateRecord = new Map();
      names.forEach((name, index) => {
        const field = runs[index](locals);
        if (name !== "s") fields.set(name, field as Value);
      });
      return fields;
    },
  };
};

const compileTruth = (unit: Unit, scope: Map<string, Local>, expression: Expression) => {
  const code = compileValue(unit, scope, expression);
  requireCurrent(unit, code);
  const run = code.run;
  return (locals: unknown[]) => {
    const truth = run(locals);
    if (typeof truth !== "boolean")
      throw new TlaStepEngineFallback("a condition that isn't a boolean");
    return truth;
  };
};

const compileFieldAccess = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "FieldAccess" },
): Code => {
  const field = expression.field;
  const inner = expression.record;
  const heapField = compileRecordField(unit, scope, inner, field);
  if (heapField !== undefined) return heapField;
  if (
    field === "size" &&
    inner.kind === "FieldAccess" &&
    (inner.field === "objs" || inner.field === "envs")
  ) {
    const state = compileExpression(unit, scope, inner.record);
    if (state.kind !== "state") throw new TlaStepEngineFallback("a heap of another kind");
    if (state.version !== unit.version) throw new TlaStepEngineFallback("a stale state's heap");
    return inner.field === "objs"
      ? value(unit, () => registers.heap.objectSize, true)
      : value(unit, () => registers.heap.environmentSize, true);
  }
  const record = compileExpression(unit, scope, inner);
  const run = record.run;
  if (record.kind === "value") {
    return value(unit, (locals) => getFieldOf(run(locals) as Value, field), record.reads);
  }
  if (record.kind === "result" || record.kind === "record") {
    if (field === "s") {
      // The result runs for what it does to the state, whose fields the heap holds.
      return {
        kind: "state",
        version: record.version,
        reads: true,
        run: (locals) => {
          run(locals);
          return STATE;
        },
      };
    }
    if (record.kind === "record") {
      return value(
        unit,
        (locals) => {
          const found = (run(locals) as StateRecord).get(field);
          if (found === undefined)
            throw new TlaStepEngineFallback(`a state record without ${field}`);
          return found;
        },
        true,
      );
    }
    if (field === "c") {
      return value(unit, (locals) => {
        const result = run(locals) as Result;
        return result === ABRUPT || result instanceof Extended
          ? toCompletion(result)
          : registers.constants.makeCompletion(["normal", result, registers.constants.empty]);
      });
    }
    return value(unit, (locals) => {
      const result = run(locals);
      const found = result instanceof Extended ? result.fields.get(field) : undefined;
      if (found === undefined) throw new TlaStepEngineFallback(`a result without ${field}`);
      return found;
    });
  }
  if (field === "frame" && record.version !== unit.version) {
    const local =
      expression.record.kind === "Identifier" ? scope.get(expression.record.name) : undefined;
    if (local?.isEntryState !== true) throw new TlaStepEngineFallback("a stale state's frame");
    unit.entryFrameSlot ??= unit.slotCount++;
    const slot = unit.entryFrameSlot;
    return value(unit, (locals) => toFrameTuple(locals[slot]));
  }
  if (record.version !== unit.version) {
    if (field === "objs" || field === "envs" || !isEntryStateOf(scope, expression.record)) {
      throw new TlaStepEngineFallback(`a stale state's ${field}`);
    }
    const slot = getEntryField(unit, field);
    return value(unit, (locals) => locals[slot] as Value);
  }
  if (field === "frame") return value(unit, () => toFrameTuple(registers.heap.frame), true);
  return value(unit, () => registers.heap.getStateField(field), true);
};

const OBJECT_FIELDS = new Set(["proto", "ext", "class", "slots", "privs"]);

// O(s, v).f and E(s, e).f of a field that the heap holds as it is, read without making the record.
const compileRecordField = (
  unit: Unit,
  scope: Map<string, Local>,
  inner: Expression,
  field: string,
): Code | undefined => {
  if (inner.kind !== "Apply" || inner.args.length !== 2) return undefined;
  const key = unit.program.context.environment.substitutions.get(inner.operator) ?? inner.operator;
  const isObject = key === "O@ESRuntime" && OBJECT_FIELDS.has(field);
  const isEnvironment = key === "E@ESRuntime" && field !== "b";
  if (!isObject && !isEnvironment) return undefined;
  const codes = compileArguments(unit, scope, inner.args);
  if (codes[0].kind !== "state" || codes[1].kind !== "value") return undefined;
  const stateRun = codes[0].run;
  const idRun = codes[1].run;
  if (isEnvironment) {
    return value(
      unit,
      (locals) => {
        stateRun(locals);
        const heap = registers.heap;
        const environment = heap.getEnvironment(getNumber(idRun(locals) as Value));
        return field === "kind"
          ? environment.kind
          : field === "outer"
            ? environment.outer
            : heap.getEnvironmentField(environment, field);
      },
      true,
    );
  }
  return value(
    unit,
    (locals) => {
      stateRun(locals);
      const object = registers.heap.getObject(getNumber(getField(idRun(locals) as Value, "id")));
      return field === "proto"
        ? object.proto
        : field === "ext"
          ? object.ext
          : field === "class"
            ? object.objectClass
            : field === "slots"
              ? object.slots
              : object.privs;
    },
    true,
  );
};

// A frame register as the TLA+ tuple it stands for, or the state's own where no call replaced it.
const toFrameTuple = (frame: unknown): Value =>
  frame === undefined ? registers.heap.getStateField("frame") : createTuple(frame as Value[]);

const compileExcept = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Except" },
): Code => {
  const target = compileExpression(unit, scope, expression.function);
  const updates = expression.updates;
  if (target.kind === "value") {
    let reads = target.reads;
    const compiled = updates.map((update) => {
      const path = update.path.map((step) => {
        if (step.kind === "Field") return value(unit, () => step.name);
        if (step.args.length !== 1)
          throw new TlaStepEngineFallback("an EXCEPT of a tuple of arguments");
        return compileValue(unit, scope, step.args[0]);
      });
      const at = compileAtValue(unit, scope, update.value);
      reads ||= path.some((code) => code.reads) || at.reads;
      return { path: path.map((code) => code.run), value: at.run };
    });
    const run = target.run;
    return value(
      unit,
      (locals) => {
        let updated = run(locals) as Value;
        for (const update of compiled) {
          const path = runAll(update.path, locals) as Value[];
          updated = updateFunction(updated, path, 0, (previous) => update.value(locals, previous));
        }
        return updated;
      },
      reads,
    );
  }
  const steps = updates.length === 1 ? updates[0].path : [];
  if (
    target.kind === "state" &&
    steps.length === 2 &&
    steps[0].kind === "Field" &&
    steps[0].name === "frame" &&
    steps[1].kind === "Index"
  ) {
    requireCurrent(unit, target);
    if (steps[1].args.length !== 1)
      throw new TlaStepEngineFallback("a frame of a tuple of arguments");
    const index = compileValue(unit, scope, steps[1].args[0]);
    const slot = compileValue(unit, scope, updates[0].value);
    requireCurrent(unit, index);
    requireCurrent(unit, slot);
    const indexRun = index.run;
    const slotRun = slot.run;
    return carrying(unit, "state", (locals) => {
      const at = indexRun(locals);
      const written = slotRun(locals) as Value;
      const frame = registers.heap.getFrame();
      if (typeof at === "number" && Number.isInteger(at) && at >= 1 && at <= frame.length) {
        frame[at - 1] = written;
      }
      return STATE;
    });
  }
  if (target.kind === "result" || target.kind === "record") {
    const path = steps.map((step) => (step.kind === "Field" ? step.name : ""));
    if (path.length === 1 && path[0] === "s") {
      // [r EXCEPT !.s = F(@)]: r's state, then F of it as the state.
      requireCurrent(unit, target);
      const run = target.run;
      const slot = unit.slotCount++;
      const inner = new Map(scope);
      inner.set("@", { slot, kind: "state", version: unit.version, reads: true });
      const update = compileExpression(unit, inner, replaceAt(updates[0].value));
      if (update.kind !== "state")
        throw new TlaStepEngineFallback("a state's update of another kind");
      requireCurrent(unit, update);
      const updateRun = update.run;
      return carrying(unit, target.kind, (locals) => {
        const result = run(locals);
        const completion = result === ABRUPT ? registers.heap.completion : undefined;
        locals[slot] = STATE;
        updateRun(locals);
        if (completion !== undefined) registers.heap.completion = completion;
        return result;
      });
    }
    if (path.join(".") !== "s.frame" || target.kind === "record") {
      throw new TlaStepEngineFallback(`an EXCEPT of a state's ${path.join(".")}`);
    }
    requireCurrent(unit, target);
    const update = updates[0].value;
    const run = target.run;
    const isEntryFrame =
      update.kind === "FieldAccess" &&
      update.field === "frame" &&
      update.record.kind === "Identifier" &&
      scope.get(update.record.name)?.isEntryState === true;
    if (!isEntryFrame) throw new TlaStepEngineFallback("a frame other than the entry's");
    unit.entryFrameSlot ??= unit.slotCount++;
    const slot = unit.entryFrameSlot;
    return carrying(unit, target.kind, (locals) => {
      const result = run(locals);
      registers.heap.frame = locals[slot] as Value[] | undefined;
      registers.heap.mutations++;
      return result;
    });
  }
  // [s EXCEPT !.f = v, ...] of the state's fields but its heaps, each update reading the one before.
  requireCurrent(unit, target);
  const run = target.run;
  const compiled = updates.map((update) => {
    const head = update.path[0];
    if (head.kind !== "Field") throw new TlaStepEngineFallback("a state's index");
    const rest = update.path.slice(1).map((step) => {
      if (step.kind === "Field") return value(unit, () => step.name);
      if (step.args.length !== 1)
        throw new TlaStepEngineFallback("an EXCEPT of a tuple of arguments");
      return compileValue(unit, scope, step.args[0]);
    });
    const at = compileAtValue(unit, scope, update.value);
    return { field: head.name, rest: rest.map((code) => code.run), value: at.run };
  });
  return carrying(unit, "state", (locals) => {
    run(locals);
    const heap = registers.heap;
    for (const update of compiled) {
      const old = heap.getStateField(update.field);
      const path = runAll(update.rest, locals) as Value[];
      heap.setStateField(
        update.field,
        path.length === 0
          ? update.value(locals, old)
          : updateFunction(old, path, 0, (previous) => update.value(locals, previous)),
      );
    }
    return STATE;
  });
};

// An EXCEPT's new value, which may read the old one as @.
const compileAtValue = (unit: Unit, scope: Map<string, Local>, expression: Expression) => {
  const slot = unit.slotCount++;
  const inner = new Map(scope);
  inner.set("@", { slot, kind: "value", version: unit.version, reads: false });
  const code = compileValue(unit, inner, replaceAt(expression));
  const run = code.run;
  return {
    reads: code.reads,
    run: (locals: unknown[], previous: Value) => {
      locals[slot] = previous;
      return run(locals) as Value;
    },
  };
};

const replaceAt = (expression: Expression): Expression => {
  if (expression.kind === "ExceptAt") {
    return {
      kind: "Identifier",
      name: "@",
      resolution: { kind: "Local" },
      location: expression.location,
    };
  }
  if (expression.kind === "Except") return expression;
  const copy: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(expression)) {
    copy[key] = Array.isArray(inner)
      ? inner.map((item) => (isExpression(item) ? replaceAt(item) : item))
      : isExpression(inner)
        ? replaceAt(inner)
        : inner;
  }
  return copy as unknown as Expression;
};

const hasLocal = (node: unknown): boolean => {
  if (typeof node !== "object" || node === null) return false;
  if ((node as { resolution?: { kind: string } }).resolution?.kind === "Local") return true;
  return Object.values(node).some((inner) =>
    Array.isArray(inner) ? inner.some(hasLocal) : hasLocal(inner),
  );
};

const isExpression = (node: unknown): node is Expression =>
  typeof node === "object" && node !== null && "kind" in node && "location" in node;

const compileResult = (unit: Unit, scope: Map<string, Local>, expression: Expression) => {
  const code = compileExpression(unit, scope, expression);
  if (code.kind !== "result") throw new TlaStepEngineFallback("a value where a result belongs");
  return code;
};

// JS.tla's operators on results that the compiler runs on unboxed completions.
const compileIntrinsic = (
  unit: Unit,
  scope: Map<string, Local>,
  name: string,
  args: Expression[],
): Code | undefined => {
  switch (name) {
    case "Ok":
    case "Abrupt":
    case "ThrowValue": {
      const [state, inner] = compileArguments(unit, scope, args);
      if (state.kind !== "state" || inner.kind !== "value")
        throw new TlaStepEngineFallback(`${name} of other kinds`);
      const run = inner.run;
      const stateRun = state.run;
      if (name === "Ok") {
        return {
          kind: "result",
          version: unit.version,
          reads: true,
          run: (locals) => {
            stateRun(locals);
            return run(locals);
          },
        };
      }
      const isThrow = name === "ThrowValue";
      return {
        kind: "result",
        version: unit.version,
        reads: true,
        run: (locals) => {
          stateRun(locals);
          const completion = run(locals) as Value;
          return isThrow
            ? fromCompletion(
                registers.constants.makeCompletion([
                  "throw",
                  completion,
                  registers.constants.empty,
                ]),
              )
            : fromCompletion(completion);
        },
      };
    }
    case "IsAbrupt":
    case "IsSuspended":
    case "Val": {
      if (args.length !== 1) throw new TlaStepEngineFallback(`${name} of ${args.length}`);
      const result = compileResult(unit, scope, args[0]);
      const run = result.run;
      if (name === "IsAbrupt") return value(unit, (locals) => isAbrupt(run(locals) as Result));
      if (name === "IsSuspended") {
        return value(unit, (locals) => {
          const inner = run(locals) as Result;
          return (
            (inner === ABRUPT || inner instanceof Extended) &&
            getField(toCompletion(inner), "type") === "suspend"
          );
        });
      }
      return value(unit, (locals) => getResultValue(run(locals) as Result));
    }
    case "InCallerRealm": {
      // [r EXCEPT !.s = [EnterRealm(r.s, caller.realmId) EXCEPT !.callers = caller.callers]], which
      // reads the caller's fields before r runs.
      if (args.length !== 2) throw new TlaStepEngineFallback(`${name} of ${args.length}`);
      const caller = compileExpression(unit, scope, args[0]);
      if (caller.kind !== "state") throw new TlaStepEngineFallback("a caller of another kind");
      const isEntry = caller.version !== unit.version && isEntryStateOf(scope, args[0]);
      if (!isEntry) requireCurrent(unit, caller);
      const realmSlot = isEntry ? getEntryField(unit, "realmId") : -1;
      const callersSlot = isEntry ? getEntryField(unit, "callers") : -1;
      const result = compileResult(unit, scope, args[1]);
      const run = result.run;
      return carrying(unit, "result", (locals) => {
        const heap = registers.heap;
        const realmId = isEntry ? (locals[realmSlot] as Value) : heap.getStateField("realmId");
        const callers = isEntry ? (locals[callersSlot] as Value) : heap.getStateField("callers");
        const inner = run(locals) as Result;
        const completion = inner === ABRUPT ? heap.completion : undefined;
        enterRealm(realmId);
        heap.setStateField("callers", callers);
        if (completion !== undefined) heap.completion = completion;
        return inner;
      });
    }
    case "StatementResult": {
      if (args.length !== 2) throw new TlaStepEngineFallback(`${name} of ${args.length}`);
      const result = compileResult(unit, scope, args[0]);
      const last = compileValue(unit, scope, args[1]);
      requireCurrent(unit, last);
      const run = result.run;
      const lastRun = last.run;
      return carrying(unit, "result", (locals) => {
        const inner = run(locals) as Result;
        const completion = inner === ABRUPT ? registers.heap.completion : undefined;
        const lastValue = lastRun(locals) as Value;
        if (isAbrupt(inner)) {
          registers.heap.completion = updateEmpty(
            inner === ABRUPT ? (completion as Value) : toCompletion(inner),
            lastValue,
          );
          return ABRUPT;
        }
        const innerValue = getResultValue(inner);
        return isEmpty(innerValue) ? lastValue : innerValue;
      });
    }
    default:
      return undefined;
  }
};
