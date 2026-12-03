import type { Builtin, Context, Environment } from "./evaluate";
import { TlaStepEngineDifferenceError, TlaStepEngineFallback } from "./errors";
import { formatValue, isCanonicalPage, valuesEqual, type Value } from "./values";
import type { Program } from "./step-engine/program";
import { addCount, counts, createConstants, registers, type Constants } from "./step-engine/engine";
import { getField, getFieldOf, getList, getNumber } from "./step-engine/heap";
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

type Mode = "off" | "on" | "differential" | "differential-nested";

const getModeOf = (text: string | undefined): Mode =>
  text === "on" || text === "differential" || text === "differential-nested" ? text : "off";

let mode = getModeOf(globalThis.process?.env?.TLA_TS_STEP_ENGINE);

export const isStepEngineOn = () => mode !== "off";

export const setStepEngineMode = (next: Mode) => {
  mode = next;
};

let isComparing = false;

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
  const made: EngineProgram = {
    program,
    constants: createConstants(context.environment, getValue),
    natives: undefined,
  };
  programs.set(context.environment, made);
  return made;
};

let nativeDepth = 0;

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

const getHookId = (name: string, args: Value[]) =>
  name === "ProgramCallCode"
    ? getNumber(args[4])
    : getNumber(getField(args[2], name === "ProgramRunBody" ? "code" : "file"));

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

const HOOKS: [string, number][] = [
  ["Program", 1],
  ["ProgramCallCode", 5],
  ["ProgramRunBody", 3],
  ["ProgramModuleDeclarations", 3],
];

export const createStepEngineOperators = (
  callReplaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin[] =>
  HOOKS.map((hook) => ({
    kind: "Builtin",
    name: hook[0],
    arity: hook[1],
    evaluate: (args, context) => {
      const name = hook[0];
      if (
        mode === "off" ||
        isComparing ||
        context === undefined ||
        context.environment.callStack !== undefined
      ) {
        return callReplaced(name, args, context);
      }
      const isNested = hookDepth > 0;
      hookDepth++;
      let native: Value | undefined;
      try {
        native = runNativeHook(getProgram(context), name, args, context);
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
