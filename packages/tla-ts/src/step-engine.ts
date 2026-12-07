import {
  getDefinitionClosure,
  getOperatorCode,
  type ArgumentBinding,
  type Builtin,
  type Context,
  type Environment,
} from "./evaluate";
import { TlaError, TlaStepEngineDifferenceError, TlaStepEngineFallback } from "./errors";
import { isCheckKept } from "./js-tla-canonical";
import {
  createRecord,
  createSet,
  createTuple,
  EMPTY_SET,
  formatValue,
  isCanonicalPage,
  updateFunction,
  valuesEqual,
  type Value,
} from "./values";
import { callTla, type Program } from "./step-engine/program";
import {
  addCount,
  counts,
  createConstants,
  registers,
  STATE,
  type Constants,
} from "./step-engine/engine";
import {
  createField,
  FIELDS,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
} from "./step-engine/heap";
import {
  ABRUPT,
  getCode,
  getFragment,
  getHookFragment,
  runCode,
  runFragment,
  toNative,
  toResultTla,
  type Fragment,
  type NativePorts,
  type Slot,
} from "./step-engine/native-code";
import { NativeHeap } from "./step-engine/native-heap";
import { createNativePorts } from "./step-engine/native-ops";
import {
  fromTla,
  isEmptyModel,
  NRecord,
  Raw,
  toList,
  toTla,
  unitsToString,
} from "./step-engine/native-values";

type Mode = "off" | "on" | "differential" | "differential-nested";

const MODE: Mode = ((text) =>
  text === "off" || text === "differential" || text === "differential-nested" ? text : "on")(
  globalThis.process?.env?.TLA_TS_STEP_ENGINE,
);

export const IS_STEP_ENGINE_ON = MODE !== "off";

interface EngineProgram {
  program: Program;
  constants: Constants;
  natives: NativePorts | undefined;
  heap: NativeHeap | undefined;
}

interface StepEngine {
  programs: WeakMap<Environment, EngineProgram>;
  isComparing: boolean;
  hookDepth: number;
  nativeDepth: number;
}

const getProgram = (stepEngine: StepEngine, context: Context): EngineProgram => {
  const found = stepEngine.programs.get(context.environment);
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
    heap: undefined,
  };
  stepEngine.programs.set(context.environment, made);
  return made;
};

const runNative = (
  stepEngine: StepEngine,
  engine: EngineProgram,
  state: Value,
  run: (natives: NativePorts) => Slot | typeof NOT_COMPILED,
  finish = (result: Slot): Value => toResultTla(registers.nativeHeap.materialize(), result),
): Value | undefined => {
  if (typeof state !== "object" || state.kind !== "Function") return undefined;
  const saved = { nativeHeap: registers.nativeHeap, constants: registers.constants };
  stepEngine.nativeDepth++;
  try {
    registers.constants = engine.constants;
    if (stepEngine.nativeDepth === 1) {
      engine.heap = engine.heap?.restart(state) ?? new NativeHeap(state);
      registers.nativeHeap = engine.heap;
    } else saved.nativeHeap.rebase(state);
    engine.natives ??= createNativePorts(engine.program);
    const result = run(engine.natives);
    return result === NOT_COMPILED ? undefined : finish(result);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${error.message}`);
    if (stepEngine.nativeDepth > 1) saved.nativeHeap.discard();
    return undefined;
  } finally {
    Object.assign(registers, saved);
    stepEngine.nativeDepth--;
  }
};

const getAssumed = (state: Value, result: Slot): Value => {
  const heap = registers.nativeHeap;
  if (result === ABRUPT && heap.completion.type === "throw") {
    return createRecord([
      ["changed", false],
      ["thrown", createTuple([toResultTla(heap.materialize(), result)])],
    ]);
  }
  const isKept = heap.isWritten ? isCheckKept(state, heap.materialize()) : true;
  if (isKept === undefined) throw new TlaStepEngineFallback("a CheckKept that TLA+ decides");
  return createRecord([
    ["changed", !isKept],
    ["thrown", createTuple([])],
  ]);
};

const setTime = (state: Value, field: string, value: Value) =>
  updateFunction(state, ["time", field], 0, () => value);

const getStepped = (hook: string, state: Value, forced: Value, result: Slot): Value => {
  const heap = registers.nativeHeap;
  if (result === ABRUPT) throw new TlaStepEngineFallback("a check step that throws");
  if (getList(getFieldOf(heap.getField(FIELDS.time), FIELDS.taken)).length > 0) {
    throw new TlaStepEngineFallback("a check step that reads the clock");
  }
  if (
    hook === "SettledStepOf" &&
    valuesEqual(toTla(toNative(result)), registers.constants.falseValue)
  ) {
    throw new TlaStepEngineFallback("a settled check step that returns false");
  }
  if (!heap.isWritten) return EMPTY_SET;
  const after = setTime(heap.materialize(), "forced", forced);
  const isKept = isCheckKept(state, after);
  if (isKept === undefined) throw new TlaStepEngineFallback("a CheckKept that TLA+ decides");
  return isKept ? EMPTY_SET : after;
};

const NOT_COMPILED: unique symbol = Symbol("not compiled");

const EXPORTS_PREFIX = "module.exports.";

const runCall = (
  stepEngine: StepEngine,
  hook: string,
  args: Value[],
  engine: EngineProgram,
  finish: (result: Slot) => Value,
) => {
  const name = unitsToString(args[1]);
  const called = name.startsWith(EXPORTS_PREFIX)
    ? callTla(engine.program, "CalledValue@ProgramCode", [args[0], args[1]])
    : undefined;
  if (called !== undefined && getFieldOf(getFieldOf(called, FIELDS.c), FIELDS.type) !== "normal") {
    return undefined;
  }
  return runNative(
    stepEngine,
    engine,
    called === undefined ? args[0] : getFieldOf(called, FIELDS.s),
    (natives) => {
      const settle = getFragment(natives, "SettleJobs@ProgramCode");
      const call = natives.ports.get("Call");
      const resolve = natives.ports.get("ResolveBinding");
      const read = natives.ports.get("GetValue");
      if (settle === null || call === undefined || resolve === undefined || read === undefined) {
        addCount(counts.fallbacks, `native: ${hook} without its ports`);
        return NOT_COMPILED;
      }
      addCount(counts.entries, hook);
      const readBinding = (bound: string) => {
        const reference = resolve.run(
          STATE,
          fromTla(callTla(engine.program, "ModelContext@ProgramCode", [args[0]])),
          bound,
          true,
        );
        return reference === ABRUPT ? ABRUPT : read.run(STATE, reference);
      };
      const func =
        called === undefined
          ? readBinding(name)
          : fromTla(getFieldOf(getFieldOf(called, FIELDS.c), FIELDS.value));
      const helper = callTla(engine.program, "ActionHelper@ProgramCode", [args[1]]);
      const isPlainCall = getList(helper).length === 0;
      const target = func === ABRUPT || isPlainCall ? func : readBinding(unitsToString(helper));
      const result =
        target === ABRUPT
          ? ABRUPT
          : call.run(
              STATE,
              target,
              fromTla(registers.constants.undefinedValue),
              isPlainCall ? fromTla(args[2]) : [toNative(func), ...toList(fromTla(args[2]))],
            );
      const settled = result === ABRUPT ? ABRUPT : runFragment(settle, []);
      if (!isEmptyModel(registers.nativeHeap.getField(FIELDS.exitCode))) {
        throw new TlaStepEngineFallback("a checked call that exits");
      }
      return settled === ABRUPT ? ABRUPT : result;
    },
    finish,
  );
};

const runStep = (stepEngine: StepEngine, hook: string, args: Value[], engine: EngineProgram) => {
  const time = getField(args[0], FIELDS.time);
  if (time === undefined) return undefined;
  const empty = createTuple([]);
  const start = setTime(setTime(args[0], "forced", empty), "taken", empty);
  const after = runCall(stepEngine, hook, [start, args[1], args[2]], engine, (result) =>
    getStepped(hook, args[0], getFieldOf(time, FIELDS.forced), result),
  );
  return after === undefined || after === EMPTY_SET
    ? after
    : createSet([callTla(engine.program, "StepEnd@ProgramCode", [after])]);
};

const getHookId = (name: string, args: Value[]) =>
  name === "ProgramCallCode"
    ? getNumber(args[4])
    : getNumber(getField(args[2], name === "ProgramRunBody" ? FIELDS.code : FIELDS.file));

const getConverted = (result: Slot): Value => {
  if (!(result instanceof NRecord)) throw new TlaStepEngineFallback("a conversion of another rep");
  return createRecord([
    ["s", registers.nativeHeap.materialize()],
    ["v", toTla(toNative(result.fields.v))],
  ]);
};

const isNativeConverter = (fragment: Fragment | null): fragment is Fragment =>
  fragment !== null && fragment.rep === "record" && !fragment.isCrossing;

const runConverter = (stepEngine: StepEngine, name: string, args: Value[], context: Context) => {
  const engine = getProgram(stepEngine, context);
  const key = `${name}@ProgramCode`;
  const known = engine.natives?.fragments.get(key);
  if (known !== undefined && !isNativeConverter(known)) return undefined;
  return runNative(
    stepEngine,
    engine,
    args[0],
    (natives) => {
      const fragment = getFragment(natives, key);
      if (!isNativeConverter(fragment)) {
        addCount(counts.fallbacks, `native: ${name} that doesn't compile`);
        return NOT_COMPILED;
      }
      addCount(counts.entries, "Convert");
      return runFragment(fragment, [new Raw(args[1])]);
    },
    getConverted,
  );
};

const runNativeHook = (stepEngine: StepEngine, name: string, args: Value[], context: Context) =>
  name === "AssumedOf"
    ? runCall(stepEngine, name, args, getProgram(stepEngine, context), (result) =>
        getAssumed(args[0], result),
      )
    : name === "FaultStepOf" || name === "CheckStepOf" || name === "SettledStepOf"
      ? runStep(stepEngine, name, args, getProgram(stepEngine, context))
      : runNative(stepEngine, getProgram(stepEngine, context), args[0], (natives) => {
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
            ? runCode(
                natives,
                id,
                fromTla(args[1]),
                fromTla(args[2]),
                getList(args[3]).map(fromTla),
              )
            : runFragment(fragment, args.slice(1).map(fromTla));
        });

const describeDifference = (native: Value, tla: Value): string => {
  if (getField(native, FIELDS.s) === undefined || getField(native, FIELDS.c) === undefined) {
    return findDifference(native, tla, "result");
  }
  const nativeState = getFieldOf(native, FIELDS.s);
  const tlaState = getFieldOf(tla, FIELDS.s);
  const parts: string[] = [];
  if (!valuesEqual(getFieldOf(native, FIELDS.c), getFieldOf(tla, FIELDS.c))) {
    parts.push(
      findDifference(getFieldOf(native, FIELDS.c), getFieldOf(tla, FIELDS.c), "completion"),
    );
  }
  for (const field of getFunction(nativeState).domain) {
    const name = getString(field);
    const left = getFieldOf(nativeState, createField(name));
    const right = getField(tlaState, createField(name));
    if (right !== undefined && valuesEqual(left, right)) continue;
    if (name !== "objs" && name !== "envs") {
      parts.push(
        `field ${name}: native ${formatValue(left).slice(0, 2000)}, JS.tla ${formatValue(right ?? 0).slice(0, 2000)}`,
      );
      continue;
    }
    const leftPages = getList(getFieldOf(left, FIELDS.pages));
    const rightPages = getList(getFieldOf(right ?? left, FIELDS.pages));
    parts.push(
      `${name} sizes: native ${String(getField(left, FIELDS.size))}, JS.tla ${String(getField(right ?? left, FIELDS.size))}`,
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
  ["AssumedOf", 3],
  ["FaultStepOf", 4],
  ["CheckStepOf", 3],
  ["SettledStepOf", 3],
];

const CONVERTER = /^Convert\d+$/;

const isConverter = (name: string) => CONVERTER.test(name);

export const createStepEngineOperators = (
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
  definitionNames: readonly string[],
): Builtin[] => {
  const stepEngine: StepEngine = {
    programs: new WeakMap(),
    isComparing: false,
    hookDepth: 0,
    nativeDepth: 0,
  };
  const callConverter = (name: string, args: Value[], context: Context | undefined) => {
    const definition = context?.environment.replacedDefinitions.get(`${name}@ProgramCode`);
    return context === undefined || definition?.kind !== "Operator"
      ? replaced(name, args, context)
      : getOperatorCode(getDefinitionClosure(definition), context.environment).call(
          context,
          ...args.map((value): ArgumentBinding => ({
            kind: "Value",
            value,
            argument: undefined,
            isSelf: false,
          })),
        );
  };
  const converters = definitionNames.filter(isConverter).map((name): [string, number] => [name, 2]);
  return [...HOOKS, ...converters].map((hook) => ({
    kind: "Builtin",
    name: hook[0],
    arity: hook[1],
    evaluate: (args, context) => {
      const name = hook[0];
      const callReplaced = isConverter(name) ? callConverter : replaced;
      if (
        MODE === "off" ||
        stepEngine.isComparing ||
        context === undefined ||
        context.environment.callStack !== undefined
      ) {
        return callReplaced(name, args, context);
      }
      const isNested = stepEngine.hookDepth > 0;
      stepEngine.hookDepth++;
      let native: Value | undefined;
      try {
        native = isConverter(name)
          ? runConverter(stepEngine, name, args, context)
          : runNativeHook(stepEngine, name, args, context);
      } finally {
        stepEngine.hookDepth--;
      }
      if (native === undefined) return callReplaced(name, args, context);
      if (MODE === "on" || (MODE === "differential" && isNested)) return native;
      addCount(counts.entries, `${name} compared`);
      stepEngine.isComparing = true;
      let tla: Value;
      try {
        tla = callReplaced(name, args, context);
      } catch (error) {
        if (!(error instanceof TlaError)) throw error;
        throw new TlaStepEngineDifferenceError(
          `The step engine's ${name} returns a value where JS.tla stops:\n${error.message}`,
        );
      } finally {
        stepEngine.isComparing = false;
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
};
