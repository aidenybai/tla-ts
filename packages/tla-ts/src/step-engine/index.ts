import type { Builtin, Context, Environment } from "../evaluate";
import { TlaStepEngineDifferenceError, TlaStepEngineFallback } from "../errors";
import { formatValue, isCanonicalPage, valuesEqual, type Value } from "../values";
import { getCompiledCode, type Program } from "./compile";
import {
  addCount,
  counts,
  createConstants,
  registers,
  STATE,
  toCompletion,
  type Constants,
} from "./engine";
import { EngineHeap, getField, getFieldOf, getList } from "./heap";
import { createNatives } from "./natives";

// The step engine: a call of program code, CallCode, run natively over a mutable heap and
// materialized as the state JS.tla reaches, with the same ids, pages and records. A call whose
// code or operators the engine lacks runs in JS.tla, for the whole call or for the operator.
// TLA_TS_STEP_ENGINE=on runs it, and =differential also runs JS.tla and stops where the two
// differ.

type Mode = "off" | "on" | "differential";

const getModeOf = (text: string | undefined): Mode =>
  text === "on" || text === "differential" ? text : "off";

let mode = getModeOf(globalThis.process?.env?.TLA_TS_STEP_ENGINE);

export const isStepEngineOn = () => mode !== "off";

export const setStepEngineMode = (next: Mode) => {
  mode = next;
};

// Whether a differential run is running JS.tla, whose calls of program code JS.tla runs too.
let isComparing = false;

interface EngineProgram {
  program: Program;
  constants: Constants;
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
  };
  const getValue = (key: string) => {
    const definition = context.environment.definitions.get(key);
    if (definition?.kind !== "Operator") throw new TlaStepEngineFallback(`no ${key}`);
    const id = context.environment.facts.ids.get(definition);
    const value = id === undefined ? undefined : context.environment.startupValues[id];
    if (value === undefined) throw new TlaStepEngineFallback(`no startup value of ${key}`);
    return value;
  };
  const made = { program, constants: createConstants(context.environment, getValue) };
  for (const [key, native] of createNatives(program, made.constants)) {
    program.natives.set(key, native);
  }
  programs.set(context.environment, made);
  return made;
};

// CallCode(s, f, ctx, args, id) natively, or undefined where the engine falls back.
const runCall = (args: Value[], context: Context): Value | undefined => {
  const engine = getProgram(context);
  const id = args[4];
  const definition = getCompiledCode(engine.program, id);
  if (definition === undefined) {
    addCount(counts.fallbacks, "code that doesn't compile");
    return undefined;
  }
  const state = args[0];
  if (typeof state !== "object" || state.kind !== "Function") return undefined;
  const saved = { ...registers };
  try {
    registers.heap = new EngineHeap(state);
    registers.constants = engine.constants;
    registers.context = context;
    // eslint-disable-next-line unicorn/no-new-array
    const locals = new Array<unknown>(definition.slotCount);
    locals[0] = STATE;
    locals[1] = args[1];
    locals[2] = args[2];
    locals[3] = args[3];
    const result = definition.run(locals);
    counts.calls++;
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

// The first field, heap record or completion where two results differ.
const describeDifference = (native: Value, tla: Value): string => {
  const nativeState = getFieldOf(native, "s");
  const tlaState = getFieldOf(tla, "s");
  const parts: string[] = [];
  if (!valuesEqual(getFieldOf(native, "c"), getFieldOf(tla, "c"))) {
    parts.push(
      `completion: native ${formatValue(getFieldOf(native, "c"))}, JS.tla ${formatValue(getFieldOf(tla, "c"))}`,
    );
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
          `${name} ${page * 256 + slot + 1}: native ${leftRecord === undefined ? "none" : formatValue(leftRecord).slice(0, 2000)}, JS.tla ${rightRecord === undefined ? "none" : formatValue(rightRecord).slice(0, 2000)}`,
        );
        break;
      }
    }
  }
  return parts.join("\n");
};

const getPageRecords = (page: Value) => (isCanonicalPage(page) ? page.range : getList(page));

export const createStepEngineOperator = (
  callReplaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin => ({
  kind: "Builtin",
  name: "ProgramCallCode",
  arity: 5,
  evaluate: (args, context) => {
    if (mode === "off" || isComparing || context === undefined) {
      return callReplaced("ProgramCallCode", args, context);
    }
    const native = runCall(args, context);
    if (native === undefined) return callReplaced("ProgramCallCode", args, context);
    if (mode !== "differential") return native;
    isComparing = true;
    let tla: Value;
    try {
      tla = callReplaced("ProgramCallCode", args, context);
    } finally {
      isComparing = false;
    }
    if (!valuesEqual(native, tla)) {
      throw new TlaStepEngineDifferenceError(
        `The step engine's call of code ${String(args[4])} differs from JS.tla's:\n${describeDifference(native, tla)}`,
      );
    }
    return tla;
  },
  evaluateUnary: undefined,
  evaluateBinary: undefined,
});

export const getStepEngineCounts = () => counts;
