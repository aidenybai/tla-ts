import type { Builtin, Context, Environment } from "./evaluate";
import { TlaStepEngineDifferenceError, TlaStepEngineFallback } from "./errors";
import { formatValue, isCanonicalPage, valuesEqual, type Value } from "./values";
import {
  getCompiledCode,
  resolveHook,
  type CompiledDefinition,
  type Program,
} from "./step-engine/compile";
import {
  addCount,
  counts,
  createConstants,
  registers,
  STATE,
  toCompletion,
  type Constants,
} from "./step-engine/engine";
import { EngineHeap, getField, getFieldOf, getList, getNumber } from "./step-engine/heap";
import { createNatives } from "./step-engine/natives";
import {
  getCode,
  getFragment,
  getHookFragment,
  runCode,
  runFragment,
  toResultTla,
  type NativePorts,
} from "./step-engine/native-code";
import { NativeHeap } from "./step-engine/native-heap";
import { createNativePorts } from "./step-engine/native-ops";
import { fromTla } from "./step-engine/native-values";

// The step engine: a call of program code, CallCode, run natively over a mutable heap and
// materialized as the state JS.tla reaches, with the same ids, pages and records. A call whose
// code or operators the engine lacks runs in JS.tla, for the whole call or for the operator.
// TLA_TS_STEP_ENGINE=on runs it, and =differential also runs JS.tla and stops where the two
// differ.

// differential compares a run with JS.tla's where it isn't nested in another run's crossing, and
// differential-nested at every level.
type Mode = "off" | "on" | "differential" | "differential-nested";

const getModeOf = (text: string | undefined): Mode =>
  text === "on" || text === "differential" || text === "differential-nested" ? text : "off";

let mode = getModeOf(globalThis.process?.env?.TLA_TS_STEP_ENGINE);

// Whether a call's code runs over native values rather than as closures over TLA+ values.
let isNative = globalThis.process?.env?.TLA_TS_STEP_ENGINE_VALUES !== "tla";

export const setStepEngineNative = (next: boolean) => {
  isNative = next;
};

export const isStepEngineOn = () => mode !== "off";

export const setStepEngineMode = (next: Mode) => {
  mode = next;
};

// Whether a differential run is running JS.tla, whose calls of program code JS.tla runs too.
let isComparing = false;

// How many hooks are running natively, each nested in a crossing of the one before.
let hookDepth = 0;

interface EngineProgram {
  program: Program;
  constants: Constants;
  natives: NativePorts | undefined;
}

const programs = new WeakMap<Environment, EngineProgram>();

const getProgram = (context: Context): EngineProgram => {
  const found = programs.get(context.environment);
  if (found !== undefined) return found;
  const program: Program = {
    context: { ...context, scope: undefined },
    natives: new Map(),
    definitions: new Map(),
    compiling: new Map(),
    inferred: new Map(),
    completionOnly: new Map(),
  };
  const getValue = (key: string) => {
    const definition = context.environment.definitions.get(key);
    if (definition?.kind !== "Operator") throw new TlaStepEngineFallback(`no ${key}`);
    const id = context.environment.facts.ids.get(definition);
    const value = id === undefined ? undefined : context.environment.startupValues[id];
    if (value === undefined) throw new TlaStepEngineFallback(`no startup value of ${key}`);
    return value;
  };
  const made: EngineProgram = {
    program,
    constants: createConstants(context.environment, getValue),
    natives: undefined,
  };
  for (const [key, native] of createNatives(program, made.constants)) {
    program.natives.set(key, native);
  }
  programs.set(context.environment, made);
  return made;
};

// A hook's definition run natively from the state its first argument holds, or undefined where the
// engine falls back.
const runEntry = (
  name: string,
  engine: EngineProgram,
  compiled: CompiledDefinition,
  values: Value[],
  context: Context,
): Value | undefined => {
  const state = values[0];
  if (typeof state !== "object" || state.kind !== "Function") return undefined;
  const saved = { ...registers };
  try {
    registers.heap = new EngineHeap(state);
    registers.constants = engine.constants;
    registers.context = context;
    // eslint-disable-next-line unicorn/no-new-array
    const locals = new Array<unknown>(compiled.slotCount);
    locals[0] = STATE;
    for (let index = 1; index < values.length; index++) locals[index] = values[index];
    const result = compiled.run(locals);
    addCount(counts.entries, name);
    return engine.constants.makeResult([
      registers.heap.materialize(engine.constants.emptyTuple),
      toCompletion(result as Value),
    ]);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, error.message);
    return undefined;
  } finally {
    Object.assign(registers, saved);
  }
};

// CallCode(s, f, ctx, args, id) over native values, or undefined where the engine falls back.
// How many native runs are running, each nested in a crossing of the one before.
let nativeDepth = 0;

// A hook's call over native values, which run runs on the heap of the state, or undefined where
// the engine falls back.
const runNative = (
  engine: EngineProgram,
  state: Value,
  context: Context,
  run: (natives: NativePorts) => unknown,
): Value | undefined => {
  if (typeof state !== "object" || state.kind !== "Function") return undefined;
  const saved = { ...registers };
  nativeDepth++;
  try {
    registers.constants = engine.constants;
    registers.context = context;
    // A call inside a crossing of an outer native run reads on from the outer heap, which keeps
    // the rows the crossing left as they were.
    if (nativeDepth === 1) registers.nativeHeap = new NativeHeap(state);
    else saved.nativeHeap.rebase(state);
    engine.natives ??= createNativePorts(engine.program);
    const result = run(engine.natives);
    return result === NOT_COMPILED
      ? undefined
      : toResultTla(registers.nativeHeap.materialize(), result);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${error.message}`);
    if (nativeDepth > 1) saved.nativeHeap.discard();
    return undefined;
  } finally {
    Object.assign(registers, saved);
    nativeDepth--;
  }
};

const NOT_COMPILED: unique symbol = Symbol("not compiled");

// The ids that ProgramCode's hooks branch on: a call's code, a body's code, a module's file.
const getHookId = (name: string, args: Value[]) =>
  name === "ProgramCallCode"
    ? getNumber(args[4])
    : getNumber(getField(args[2], name === "ProgramRunBody" ? "code" : "file"));

// A hook's call over native values: the fragment its tree of IFs applies, compiled.
const runNativeHook = (engine: EngineProgram, name: string, args: Value[], context: Context) =>
  runNative(engine, args[0], context, (natives) => {
    const id = name === "Program" ? 0 : getHookId(name, args);
    const fragment =
      name === "Program"
        ? getFragment(natives, "Program@ProgramCode")
        : name === "ProgramCallCode"
          ? getCode(natives, id)
          : getHookFragment(natives, `${name}@ProgramCode`, args, id);
    if (fragment === null) {
      addCount(counts.fallbacks, `native: ${name} ${id} that doesn't compile`);
      return NOT_COMPILED;
    }
    addCount(counts.entries, name);
    return name === "ProgramCallCode"
      ? runCode(natives, id, fromTla(args[1]), fromTla(args[2]), getList(args[3]).map(fromTla))
      : runFragment(fragment, args.slice(1).map(fromTla));
  });

// A hook's call natively, or undefined where the engine falls back.
const runHook = (name: string, args: Value[], context: Context): Value | undefined => {
  const engine = getProgram(context);
  if (isNative) return runNativeHook(engine, name, args, context);
  if (name === "ProgramCallCode") {
    const compiled = getCompiledCode(engine.program, args[4]);
    if (compiled !== undefined) return runEntry(name, engine, compiled, args.slice(0, 4), context);
    addCount(counts.fallbacks, "code that doesn't compile");
    return undefined;
  }
  const resolved = resolveHook(engine.program, `${name}@ProgramCode`, [STATE, ...args.slice(1)]);
  if (resolved !== undefined) {
    const values = [args[0], ...(resolved.values.slice(1) as Value[])];
    return runEntry(name, engine, resolved.compiled, values, context);
  }
  addCount(counts.fallbacks, `${name} that doesn't compile`);
  return undefined;
};

// The first field, heap record or completion where two results differ.
const describeDifference = (native: Value, tla: Value): string => {
  const nativeState = getFieldOf(native, "s");
  const tlaState = getFieldOf(tla, "s");
  const parts: string[] = [];
  if (!valuesEqual(getFieldOf(native, "c"), getFieldOf(tla, "c"))) {
    parts.push(findDifference(getFieldOf(native, "c"), getFieldOf(tla, "c"), "completion"));
  }
  const domain = (nativeState as { domain: Value[] }).domain;
  for (const name of domain as string[]) {
    const left = getFieldOf(nativeState, name);
    const right = getField(tlaState, name);
    if (right !== undefined && valuesEqual(left, right)) continue;
    if (name !== "objs" && name !== "envs") {
      parts.push(
        `field ${name}: native ${formatValue(left).slice(0, 2000)}, JS.tla ${formatValue(right ?? 0).slice(0, 2000)}`,
      );
      continue;
    }
    const leftPages = getList(getFieldOf(left, "pages"));
    const rightPages = getList(getFieldOf(right ?? left, "pages"));
    parts.push(
      `${name} sizes: native ${String(getField(left, "size"))}, JS.tla ${String(getField(right ?? left, "size"))}`,
    );
    for (
      let page = 0;
      page < Math.max(leftPages.length, rightPages.length) && parts.length < 8;
      page++
    ) {
      const leftRecords = leftPages[page] === undefined ? [] : getPageRecords(leftPages[page]);
      const rightRecords = rightPages[page] === undefined ? [] : getPageRecords(rightPages[page]);
      for (let slot = 0; slot < Math.max(leftRecords.length, rightRecords.length); slot++) {
        const leftRecord = leftRecords[slot];
        const rightRecord = rightRecords[slot];
        if (
          leftRecord !== undefined &&
          rightRecord !== undefined &&
          valuesEqual(leftRecord, rightRecord)
        )
          continue;
        parts.push(
          leftRecord === undefined || rightRecord === undefined
            ? `${name} ${page * 256 + slot + 1}: native ${leftRecord === undefined ? "none" : formatValue(leftRecord).slice(0, 2000)}, JS.tla ${rightRecord === undefined ? "none" : formatValue(rightRecord).slice(0, 2000)}`
            : findDifference(leftRecord, rightRecord, `${name} ${page * 256 + slot + 1}`),
        );
        break;
      }
    }
  }
  return parts.join("\n");
};

const getPageRecords = (page: Value) => (isCanonicalPage(page) ? page.range : getList(page));

// The path to the first part of two values that differs, and the two parts there.
const findDifference = (left: Value, right: Value, path: string): string => {
  if (
    typeof left === "object" &&
    typeof right === "object" &&
    left.kind === "Function" &&
    right.kind === "Function" &&
    left.domain.length === right.domain.length &&
    left.domain.every((key, index) => valuesEqual(key, right.domain[index]))
  ) {
    for (let index = 0; index < left.domain.length; index++) {
      if (!valuesEqual(left.range[index], right.range[index])) {
        return findDifference(
          left.range[index],
          right.range[index],
          `${path}[${formatValue(left.domain[index])}]`,
        );
      }
    }
  }
  return `${path}: native ${formatValue(left).slice(0, 600)}, JS.tla ${formatValue(right).slice(0, 600)}`;
};

// The hooks of ProgramCode that the engine runs: the program, a call's code, a script's or module's
// body, and a module's declarations.
const HOOKS: [string, number][] = [
  ["Program", 1],
  ["ProgramCallCode", 5],
  ["ProgramRunBody", 3],
  ["ProgramModuleDeclarations", 3],
];

export const createStepEngineOperators = (
  callReplaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin[] =>
  HOOKS.map(([name, arity]) => ({
    kind: "Builtin",
    name,
    arity,
    evaluate: (args, context) => {
      if (mode === "off" || isComparing || context === undefined) {
        return callReplaced(name, args, context);
      }
      const isNested = hookDepth > 0;
      hookDepth++;
      let native: Value | undefined;
      try {
        native = runHook(name, args, context);
      } finally {
        hookDepth--;
      }
      if (native === undefined) return callReplaced(name, args, context);
      if (mode === "on" || (mode === "differential" && isNested)) return native;
      addCount(counts.entries, `${name} compared`);
      isComparing = true;
      let tla: Value;
      try {
        tla = callReplaced(name, args, context);
      } finally {
        isComparing = false;
      }
      if (!valuesEqual(native, tla)) {
        throw new TlaStepEngineDifferenceError(
          `The step engine's ${name} differs from JS.tla's:\n${describeDifference(native, tla)}`,
        );
      }
      return tla;
    },
    evaluateUnary: undefined,
    evaluateBinary: undefined,
  }));

export const getStepEngineCounts = () => counts;
