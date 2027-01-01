import {
  evaluate,
  getLazyArgument,
  getStartupValue,
  type Builtin,
  type Context,
  type Environment,
} from "./evaluate";
import {
  isStackOverflow,
  TlaError,
  TlaStepEngineDifferenceError,
  TlaStepEngineFallback,
  TlaWithheldValueError,
} from "./errors";
import { alignCapturedStates, isCheckKept } from "./js-tla-canonical";
import { isBeforeChecker, reportLeftTask } from "./runtime";
import {
  applyFunction,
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
import {
  callOperatorCode,
  callTla,
  resolveStoredDispatchOperator,
  type Program,
} from "./step-engine/program";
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
  isSuspendingLoop,
  runCode,
  runFragment,
  runLoop,
  toNative,
  toResultTla,
  type Fragment,
  type NativePorts,
  type Slot,
} from "./step-engine/native-code";
import { ConversionTable } from "./step-engine/conversion-table";
import { STEP_ENGINE_MODE } from "./step-engine/mode";
import { BudgetedNativeHeap, NativeHeap } from "./step-engine/native-heap";
import { createNativePorts } from "./step-engine/native-ops";
import {
  fromTla,
  NObj,
  NRecord,
  Raw,
  toList,
  toTla,
  unitsToString,
} from "./step-engine/native-values";

export const IS_STEP_ENGINE_ON = STEP_ENGINE_MODE !== "off";

export interface EngineProgram {
  program: Program;
  constants: Constants;
  natives: NativePorts | undefined;
  heap: NativeHeap | undefined;
  maxHeapObjects: number | undefined;
  isComparing: boolean;
  nativeDepth: number;
}

interface StepEngine {
  programs: WeakMap<Environment, EngineProgram>;
  hookDepth: number;
  fallbacks: number;
  conversions: ConversionTable;
  finishedCall: FinishedCall | undefined;
}

interface FinishedCall {
  result: Value | undefined;
}

const getProgram = (stepEngine: StepEngine, context: Context): EngineProgram => {
  const found = stepEngine.programs.get(context.environment);
  if (found !== undefined) return found;
  const program: Program = {
    context: {
      environment: context.environment,
      scope: undefined,
      state: context.state,
      next: context.next,
    },
    inferred: new Map(),
  };
  const getValue = (key: string) => {
    const definition = context.environment.definitions.get(key);
    if (definition?.kind !== "Operator") throw new TlaStepEngineFallback(`no ${key}`);
    const value = getStartupValue(definition, context.environment);
    if (value === undefined && context.environment.deferredStartup.get(definition) === "withheld") {
      throw new TlaWithheldValueError(definition.name);
    }
    if (value === undefined) throw new TlaStepEngineFallback(`no startup value of ${key}`);
    return value;
  };
  const made: EngineProgram = {
    program,
    constants: createConstants(context.environment, getValue),
    natives: undefined,
    heap: undefined,
    maxHeapObjects: context.environment.runtime.maxHeapObjects,
    isComparing: false,
    nativeDepth: 0,
  };
  stepEngine.programs.set(context.environment, made);
  return made;
};

const isComparing = (stepEngine: StepEngine, context: Context) =>
  STEP_ENGINE_MODE !== "on" && getProgram(stepEngine, context).isComparing;

const finishResult = (result: Slot): Value =>
  toResultTla(registers.nativeHeap.materialize(), result);

export const runNative = <Finished>(
  engine: EngineProgram,
  state: Value,
  run: (natives: NativePorts) => Slot | typeof NOT_COMPILED,
  finish: (result: Slot) => Finished,
): Finished | undefined => {
  if (typeof state !== "object" || state.kind !== "Function") return undefined;
  const savedHeap = registers.nativeHeap;
  const savedConstants = registers.constants;
  engine.nativeDepth++;
  try {
    registers.constants = engine.constants;
    if (engine.nativeDepth === 1) {
      engine.heap =
        engine.heap?.restart(state) ??
        (engine.maxHeapObjects === undefined
          ? new NativeHeap(state)
          : new BudgetedNativeHeap(state, engine.maxHeapObjects));
      registers.nativeHeap = engine.heap;
    } else savedHeap.rebase(state);
    engine.natives ??= createNativePorts(engine.program);
    const result = run(engine.natives);
    return result === NOT_COMPILED ? undefined : finish(result);
  } catch (error) {
    if (engine.nativeDepth > 1) savedHeap.discard();
    // TLC goes on after a stack overflow at start-up, so the next call starts without native state that this one left half made.
    if (isStackOverflow(error)) {
      engine.heap = undefined;
      engine.natives = undefined;
      engine.program.inferred.clear();
    }
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${error.message}`);
    return undefined;
  } finally {
    registers.nativeHeap = savedHeap;
    registers.constants = savedConstants;
    engine.nativeDepth--;
  }
};

const isReturnHeld = (engine: EngineProgram, result: Slot, returns: Value) => {
  const kind = applyFunction(returns, "kind");
  if (kind === "any") return true;
  const isOfType = engine.natives?.ports.get("IsOfType");
  if (result === ABRUPT || isOfType === undefined) return undefined;
  if (kind !== "awaited") return isOfType.run(STATE, result, returns) === true;
  if (!(result instanceof NObj)) throw new TlaStepEngineFallback("an async call of no promise");
  const slots = registers.nativeHeap.getSlots(result.id);
  return (
    getFieldOf(slots, FIELDS.state) !== "fulfilled" ||
    isOfType.run(
      STATE,
      fromTla(getFieldOf(slots, FIELDS.result)),
      applyFunction(returns, "type"),
    ) === true
  );
};

const getReturned = (
  engine: EngineProgram,
  args: Value[],
  result: Slot,
  isHeld: boolean | undefined,
  isFlagged: boolean,
) => {
  if (isHeld === true) return isFlagged ? false : "";
  addCount(counts.entries, "ReturnedOf");
  if (isHeld === false && isFlagged) return true;
  const text = callTla(engine.program, "ReturnedOf@ProgramCode", [
    toResultTla(registers.nativeHeap.materialize(), result),
    args[3],
  ]);
  return isFlagged ? text !== "" : text;
};

const getAssumed = (
  engine: EngineProgram,
  args: Value[],
  result: Slot,
  isFlagged: boolean,
): Value => {
  const heap = registers.nativeHeap;
  const isThrown = result === ABRUPT && heap.completion.type === "throw";
  const isKept = heap.isWritten ? isCheckKept(args[0], heap.materializeWrites()) : true;
  if (isKept === undefined && !isThrown) {
    throw new TlaStepEngineFallback("a CheckKept that TLA+ decides");
  }
  const isHeld = isThrown || isReturnHeld(engine, result, args[3]);
  return createRecord([
    [
      "changed",
      !isKept &&
        callTla(
          engine.program,
          engine.program.context.environment.substitutions.get("IsChanged@ProgramCode") ??
            "IsChanged@ProgramCode",
          [args[0], toResultTla(heap.materialize(), result)],
        ),
    ],
    ["returned", getReturned(engine, args, result, isHeld, isFlagged)],
    ["thrown", createTuple(isThrown ? [toResultTla(heap.materialize(), result)] : [])],
  ]);
};

const NOT_COMPILED: unique symbol = Symbol("not compiled");

const EXPORTS_PREFIX = "module.exports.";

const runModelCall = <Finished>(
  hook: string,
  args: Value[],
  engine: EngineProgram,
  finish: (result: Slot) => Finished,
) => {
  const name = unitsToString(args[1]);
  const called = name.startsWith(EXPORTS_PREFIX)
    ? callTla(engine.program, "CalledValue@ProgramCode", [args[0], args[1]])
    : undefined;
  if (called !== undefined && getFieldOf(getFieldOf(called, FIELDS.c), FIELDS.type) !== "normal") {
    return undefined;
  }
  return runNative(
    engine,
    called === undefined ? args[0] : getFieldOf(called, FIELDS.s),
    (natives) => {
      const settle = natives.ports.get("SettleModel");
      const call = natives.ports.get("Call");
      const binding = natives.ports.get("BindingValue");
      const modelCall = natives.ports.get("ModelCall");
      if (
        settle === undefined ||
        call === undefined ||
        binding === undefined ||
        modelCall === undefined
      ) {
        addCount(counts.fallbacks, `native: ${hook} without its ports`);
        return NOT_COMPILED;
      }
      addCount(counts.entries, hook);
      if (called === undefined) return modelCall.run(STATE, args[1], fromTla(args[2]));
      const func = fromTla(getFieldOf(getFieldOf(called, FIELDS.c), FIELDS.value));
      const helper = callTla(engine.program, "ActionHelper@ProgramCode", [args[1]]);
      const isPlainCall = getList(helper).length === 0;
      const target = isPlainCall ? func : binding.run(STATE, helper);
      return settle.run(
        target === ABRUPT
          ? ABRUPT
          : call.run(
              STATE,
              target,
              fromTla(registers.constants.undefinedValue),
              isPlainCall ? fromTla(args[2]) : [toNative(func), ...toList(fromTla(args[2]))],
            ),
      );
    },
    finish,
  );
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

const runConverter = (engine: EngineProgram, name: string, args: Value[]) => {
  const key = `${name}@ProgramCode`;
  const known = engine.natives?.fragments.get(key);
  if (known !== undefined && !isNativeConverter(known)) return undefined;
  return runNative(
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

const runConstructor = (engine: EngineProgram, name: string, args: Value[]) =>
  runNative(
    engine,
    args[0],
    (natives) => {
      const fragment = getFragment(natives, `${name}@ProgramCode`);
      if (fragment === null || fragment.rep !== "result" || fragment.isCrossing) {
        addCount(counts.fallbacks, `native: ${name} that doesn't compile`);
        return NOT_COMPILED;
      }
      addCount(counts.entries, "Construct");
      return runFragment(fragment, [new Raw(args[1])]);
    },
    finishResult,
  );

const convert = (
  stepEngine: StepEngine,
  converter: number,
  name: string,
  args: Value[],
  context: Context,
  isNested: boolean,
) => {
  const engine = getProgram(stepEngine, context);
  const source = isNested || context.next === undefined ? undefined : context.state;
  if (source === undefined) return runConverter(engine, name, args);
  const found = stepEngine.conversions.find(source, converter, args[0], args[1]);
  if (found !== undefined) {
    addCount(counts.entries, "Convert reused");
    return found;
  }
  const runtime = context.environment.runtime;
  const fallbacks = stepEngine.fallbacks;
  const printed = runtime.printed;
  const converted = runConverter(engine, name, args);
  if (
    converted !== undefined &&
    stepEngine.fallbacks === fallbacks &&
    runtime.printed === printed
  ) {
    stepEngine.conversions.add(converted);
  }
  return converted;
};

type StepKind = "CheckStepOf" | "FaultStepOf" | "SettledStepOf";

interface ConvertedStep {
  kind: StepKind;
  twin: string;
  key: string;
  converter: number;
}

const CONVERTED_STEP = /^(Check\d+)(CheckStepOf|FaultStepOf|SettledStepOf)(Convert\d+)$/;

const isStepKind = (kind: string): kind is StepKind =>
  kind === "CheckStepOf" || kind === "FaultStepOf" || kind === "SettledStepOf";

const reportThrow = (context: Context, binding: Value, thrown: Value) => {
  const noteText = context.environment.definitions.get("NoteText@ProgramCode");
  if (
    noteText?.kind !== "Operator" ||
    context.state === undefined ||
    isBeforeChecker(context.state)
  )
    return;
  const runtime = context.environment.runtime;
  const name = unitsToString(binding);
  runtime.reportedEvents.add(`throw ${name}`);
  const report = runtime.onThrow?.(name);
  if (report !== undefined) report(callOperatorCode(noteText, context, [thrown]));
};

const getStepped = (
  engine: EngineProgram,
  context: Context,
  binding: Value,
  kind: StepKind,
  before: Value,
  forced: Value,
  documented: Value,
  result: Slot,
): Value => {
  const heap = registers.nativeHeap;
  const time = heap.getField(FIELDS.time);
  if (getList(getFieldOf(time, FIELDS.taken)).length > 0) {
    throw new TlaStepEngineFallback("a check step that compares times the host's clock gives");
  }
  if (getFieldOf(time, FIELDS.forced) !== forced) {
    heap.setField(
      "time",
      updateFunction(time, ["forced"], 0, () => forced),
    );
  }
  if (result === ABRUPT) {
    if (kind !== "FaultStepOf" || heap.completion.type !== "throw") {
      throw new TlaStepEngineFallback("a check step that stops");
    }
    const thrown = toResultTla(heap.materialize(), result);
    if (callTla(engine.program, "IsFault@ProgramCode", [thrown, documented]) !== false) {
      throw new TlaStepEngineFallback("a check step that throws a fault");
    }
    reportThrow(context, binding, thrown);
  } else if (
    kind === "SettledStepOf" &&
    valuesEqual(toTla(toNative(result)), registers.constants.falseValue)
  ) {
    throw new TlaStepEngineFallback("a settled check step that returns false");
  }
  if (!heap.isWritten) return EMPTY_SET;
  const isKept = isCheckKept(before, heap.materializeWrites());
  if (isKept === undefined) throw new TlaStepEngineFallback("a CheckKept that TLA+ decides");
  return isKept
    ? EMPTY_SET
    : createSet([callTla(engine.program, "StepEnd@ProgramCode", [heap.materialize()])]);
};

const runConversion = (fragment: Fragment, input: Value) => {
  addCount(counts.entries, "Convert");
  const converted = runFragment(fragment, [new Raw(input)]);
  if (!(converted instanceof NRecord)) {
    throw new TlaStepEngineFallback("a conversion of another rep");
  }
  return toNative(converted.fields.v);
};

const runConvertedStep = (
  stepEngine: StepEngine,
  step: ConvertedStep,
  name: string,
  args: Value[],
  context: Context,
  isNested: boolean,
) => {
  if (unitsToString(args[1]).startsWith(EXPORTS_PREFIX)) return undefined;
  const engine = getProgram(stepEngine, context);
  const known = engine.natives?.fragments.get(step.key);
  if (known !== undefined && !isNativeConverter(known)) return undefined;
  const input = args[args.length - 1];
  const source = isNested || context.next === undefined ? undefined : context.state;
  const found =
    source === undefined
      ? undefined
      : stepEngine.conversions.find(source, step.converter, args[0], input);
  if (found !== undefined) addCount(counts.entries, "Convert reused");
  const documented = step.kind === "FaultStepOf" ? args[3] : EMPTY_SET;
  let before: Value = args[0];
  let forced: Value = false;
  return runNative(
    engine,
    found === undefined ? args[0] : getFieldOf(found, FIELDS.s),
    (natives) => {
      const modelCall = natives.ports.get("ModelCall");
      const fragment = getFragment(natives, step.key);
      if (modelCall === undefined || !isNativeConverter(fragment)) {
        addCount(counts.fallbacks, `native: ${name} that doesn't compile`);
        return NOT_COMPILED;
      }
      const heap = registers.nativeHeap;
      const value =
        found === undefined ? runConversion(fragment, input) : fromTla(getFieldOf(found, FIELDS.v));
      before =
        found !== undefined
          ? heap.state
          : heap.isWritten
            ? heap.materialize()
            : heap.getFieldState();
      const time = heap.getField(FIELDS.time);
      forced = getFieldOf(time, FIELDS.forced);
      const empty = registers.constants.emptyTuple;
      let nextTime = time;
      if (forced !== empty) {
        nextTime = updateFunction(nextTime, ["forced"], 0, () => empty);
      }
      if (getFieldOf(time, FIELDS.taken) !== empty) {
        nextTime = updateFunction(nextTime, ["taken"], 0, () => empty);
      }
      if (nextTime !== time) heap.setField("time", nextTime);
      addCount(counts.entries, "ConvertedStep");
      const runtime = context.environment.runtime;
      try {
        const result = modelCall.run(STATE, args[1], [...toList(fromTla(args[2])), value]);
        reportLeftTask(runtime, unitsToString(args[1]), context.state);
        return result;
      } finally {
        runtime.leftTask = undefined;
      }
    },
    (result) => getStepped(engine, context, args[1], step.kind, before, forced, documented, result),
  );
};

type RunHook = (stepEngine: StepEngine, args: Value[], context: Context) => Value | undefined;

const runModuleNode: RunHook = (stepEngine, args, context) =>
  runNative(
    getProgram(stepEngine, context),
    args[0],
    (natives) => {
      const runModule = natives.ports.get("RunModuleNode");
      if (runModule === undefined) return NOT_COMPILED;
      addCount(counts.entries, "RunModuleNode");
      return runModule.run(STATE, args[1]);
    },
    finishResult,
  );

const runWholeLoop: RunHook = (stepEngine, args, context) =>
  args[4] === 0
    ? runNative(
        getProgram(stepEngine, context),
        args[0],
        (natives) => {
          if (isSuspendingLoop(natives, args[2])) return NOT_COMPILED;
          addCount(counts.entries, "LoopFrom");
          return runLoop(natives, fromTla(args[1]), args[2], fromTla(args[3]));
        },
        finishResult,
      )
    : undefined;

const runAwait: RunHook = (stepEngine, args, context) =>
  runNative(
    getProgram(stepEngine, context),
    args[0],
    (natives) => {
      const resume = natives.getAwaitResumption?.(fromTla(args[1]));
      if (resume === undefined) return NOT_COMPILED;
      addCount(counts.entries, "AwaitBuiltin");
      return resume(getString(args[2]), toList(fromTla(args[4])));
    },
    finishResult,
  );

const runActionCall = (stepEngine: StepEngine, args: Value[], engine: EngineProgram) => {
  const finished = stepEngine.finishedCall;
  if (finished === undefined) return runModelCall("ActionCall", args, engine, finishResult);
  stepEngine.finishedCall = undefined;
  return finished.result;
};

const runNativeHook = (stepEngine: StepEngine, name: string, args: Value[], context: Context) => {
  const engine = getProgram(stepEngine, context);
  if (name === "ActionCall") return runActionCall(stepEngine, args, engine);
  if (name === "AssumedOf" || name === "FlaggedOf") {
    return runModelCall(name, args, engine, (result) =>
      getAssumed(engine, args, result, name === "FlaggedOf"),
    );
  }
  return runNative(
    engine,
    args[0],
    (natives) => {
      const isWhole = name === "Program" || name === "EvalRun";
      const id = isWhole ? 0 : getHookId(name, args);
      const fragment = isWhole
        ? getFragment(natives, `${name}@ProgramCode`)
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
        : runFragment(
            fragment,
            name === "EvalRun" ? [fromTla(args[1]), new Raw(args[2])] : args.slice(1).map(fromTla),
          );
    },
    finishResult,
  );
};

const isSameResult = (native: Value, tla: Value, environment: Environment) =>
  valuesEqual(native, tla) ||
  (getField(native, FIELDS.s) !== undefined &&
    getField(tla, FIELDS.s) !== undefined &&
    valuesEqual(
      native,
      updateFunction(tla, ["s"], 0, (state) =>
        alignCapturedStates(getFieldOf(native, FIELDS.s), state, environment, () =>
          addCount(counts.entries, "Emptied capture accepted"),
        ),
      ),
    ));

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

const findDifferentEntry = (left: Value, right: Value) => {
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left.kind !== "Function" ||
    right.kind !== "Function" ||
    left.domain.length !== right.domain.length ||
    !left.domain.every((key, index) => valuesEqual(key, right.domain[index]))
  ) {
    return undefined;
  }
  for (let index = 0; index < left.domain.length; index++) {
    if (!valuesEqual(left.range[index], right.range[index])) {
      return { key: left.domain[index], left: left.range[index], right: right.range[index] };
    }
  }
  return undefined;
};

const findDifference = (givenLeft: Value, givenRight: Value, givenPath: string): string => {
  let left = givenLeft;
  let right = givenRight;
  let path = givenPath;
  for (;;) {
    const entry = findDifferentEntry(left, right);
    if (entry === undefined) break;
    path = `${path}[${formatValue(entry.key)}]`;
    left = entry.left;
    right = entry.right;
  }
  return `${path}: native ${formatValue(left).slice(0, 600)}, JS.tla ${formatValue(right).slice(0, 600)}`;
};

const compareWithTla = (
  stepEngine: StepEngine,
  name: string,
  native: Value,
  callReplaced: () => Value,
  context: Context,
) => {
  addCount(counts.entries, `${name} compared`);
  const program = getProgram(stepEngine, context);
  program.isComparing = true;
  let tla: Value;
  try {
    tla = callReplaced();
  } catch (error) {
    if (!(error instanceof TlaError)) throw error;
    throw new TlaStepEngineDifferenceError(
      `The step engine's ${name} returns a value where JS.tla stops:\n${error.message}`,
    );
  } finally {
    program.isComparing = false;
  }
  if (!isSameResult(native, tla, context.environment)) {
    throw new TlaStepEngineDifferenceError(
      `The step engine's ${name} differs from JS.tla's:\n${describeDifference(native, tla)}`,
    );
  }
  return tla;
};

type StepOutcome =
  | { kind: "Unwritten" }
  | { kind: "Written"; state: Value }
  | { kind: "Undecided"; result: Value };

const UNWRITTEN: StepOutcome = { kind: "Unwritten" };

const finishStep = (result: Slot): StepOutcome => {
  const heap = registers.nativeHeap;
  if (
    result === ABRUPT ||
    getList(getFieldOf(heap.getField(FIELDS.time), FIELDS.taken)).length > 0
  ) {
    return { kind: "Undecided", result: finishResult(result) };
  }
  return heap.isWritten ? { kind: "Written", state: heap.materialize() } : UNWRITTEN;
};

const setChoices = (state: Value, forced: Value, taken: Value) => {
  const time = getFieldOf(state, FIELDS.time);
  return getFieldOf(time, FIELDS.forced) === forced && getFieldOf(time, FIELDS.taken) === taken
    ? state
    : updateFunction(state, ["time"], 0, () =>
        updateFunction(
          updateFunction(time, ["forced"], 0, () => forced),
          ["taken"],
          0,
          () => taken,
        ),
      );
};

const decideStep = (
  stepEngine: StepEngine,
  name: string,
  values: Value[],
  callReplaced: () => Value,
  context: Context,
): Value => {
  const engine = getProgram(stepEngine, context);
  const empty = engine.constants.emptyTuple;
  const state = getFieldOf(values[2], FIELDS.s);
  const args = [setChoices(state, empty, empty), values[1], getFieldOf(values[2], FIELDS.args)];
  const isNested = stepEngine.hookDepth > 0;
  stepEngine.hookDepth++;
  let outcome: StepOutcome | undefined;
  try {
    outcome = runModelCall("ActionCall", args, engine, finishStep);
  } finally {
    stepEngine.hookDepth--;
  }
  if (outcome === undefined || outcome.kind === "Undecided") {
    if (STEP_ENGINE_MODE !== "on") return callReplaced();
    stepEngine.finishedCall = { result: outcome?.result };
    try {
      return callReplaced();
    } finally {
      stepEngine.finishedCall = undefined;
    }
  }
  addCount(counts.entries, name);
  reportLeftTask(context.environment.runtime, unitsToString(values[1]), context.state);
  const forced = getFieldOf(getFieldOf(state, FIELDS.time), FIELDS.forced);
  const native =
    outcome.kind === "Unwritten"
      ? EMPTY_SET
      : createSet([
          callTla(engine.program, "StepEnd@ProgramCode", [
            setChoices(outcome.state, forced, empty),
          ]),
        ]);
  return STEP_ENGINE_MODE === "on" || (STEP_ENGINE_MODE === "differential" && isNested)
    ? native
    : compareWithTla(stepEngine, name, native, callReplaced, context);
};

const runStep = (
  stepEngine: StepEngine,
  name: string,
  values: Value[],
  callReplaced: () => Value,
  context: Context,
) => {
  if (isComparing(stepEngine, context)) return callReplaced();
  try {
    return decideStep(stepEngine, name, values, callReplaced, context);
  } finally {
    context.environment.runtime.leftTask = undefined;
  }
};

const STEP_VALUE_COUNT = 3;

const createStepOperator = (
  stepEngine: StepEngine,
  name: string,
  arity: number,
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin => ({
  kind: "Builtin",
  name,
  arity,
  evaluate: (args, context) => replaced(name, args, context),
  evaluateLazy: (args, context) => {
    const lazy = args.map((argument) => getLazyArgument(argument, context));
    if (context.environment.callStack !== undefined) return replaced(name, lazy, context);
    const values = args.slice(0, STEP_VALUE_COUNT).map((argument) => evaluate(argument, context));
    return runStep(
      stepEngine,
      name,
      values,
      () => replaced(name, [...values, ...lazy.slice(STEP_VALUE_COUNT)], context),
      context,
    );
  },
  evaluateUnary: undefined,
  evaluateBinary: undefined,
  isLazy: true,
  isReplacedBodyAnalyzed: true,
  around: {
    valueCount: STEP_VALUE_COUNT,
    evaluate: (values, callReplaced, context) =>
      runStep(stepEngine, name, values, callReplaced, context),
  },
});

const sharedEnginePrograms = new WeakMap<Environment, EngineProgram>();

const HOOKS: [string, number][] = [
  ["Program", 1],
  ["ProgramCallCode", 5],
  ["ProgramRunBody", 3],
  ["ProgramModuleDeclarations", 3],
  ["EvalRun", 3],
  ["AssumedOf", 4],
  ["FlaggedOf", 4],
  ["ActionCall", 3],
];

const createRuntimeHook = (
  name: string,
  arity: number,
  run: RunHook,
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin => {
  const stepEngine: StepEngine = {
    programs: sharedEnginePrograms,
    hookDepth: 0,
    fallbacks: 0,
    conversions: new ConversionTable(),
    finishedCall: undefined,
  };
  return {
    kind: "Builtin",
    name,
    arity,
    evaluate: (args, context) => {
      if (
        STEP_ENGINE_MODE === "off" ||
        context === undefined ||
        context.environment.callStack !== undefined ||
        isComparing(stepEngine, context)
      ) {
        return replaced(name, args, context);
      }
      const isNested = stepEngine.hookDepth > 0;
      stepEngine.hookDepth++;
      let native: Value | undefined;
      try {
        native = run(stepEngine, args, context);
      } finally {
        stepEngine.hookDepth--;
      }
      if (native === undefined) {
        stepEngine.fallbacks++;
        return replaced(name, args, context);
      }
      if (STEP_ENGINE_MODE === "on" || (STEP_ENGINE_MODE === "differential" && isNested)) {
        return native;
      }
      return compareWithTla(stepEngine, name, native, () => replaced(name, args, context), context);
    },
    evaluateUnary: undefined,
    evaluateBinary: undefined,
    isReplacedBodyAnalyzed: false,
  };
};

const releaseHeap = (engine: EngineProgram, state: Value, objects: Value, environments: Value) => {
  const heap = engine.heap;
  if (heap === undefined || typeof state !== "object" || state.kind !== "Function") return state;
  const savedHeap = registers.nativeHeap;
  const savedConstants = registers.constants;
  try {
    registers.constants = engine.constants;
    if (savedHeap === heap) heap.rebase(state);
    else heap.restart(state);
    registers.nativeHeap = heap;
    return heap.release(getNumber(objects), getNumber(environments));
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `release: ${error.message}`);
    return state;
  } finally {
    registers.nativeHeap = savedHeap;
    registers.constants = savedConstants;
  }
};

const createReleaseHook = (
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin => {
  const stepEngine: StepEngine = {
    programs: sharedEnginePrograms,
    hookDepth: 0,
    fallbacks: 0,
    conversions: new ConversionTable(),
    finishedCall: undefined,
  };
  return {
    kind: "Builtin",
    name: "ReleaseHeap",
    arity: 3,
    evaluate: (args, context) =>
      STEP_ENGINE_MODE !== "on" ||
      context === undefined ||
      context.environment.callStack !== undefined
        ? replaced("ReleaseHeap", args, context)
        : releaseHeap(getProgram(stepEngine, context), args[0], args[1], args[2]),
    evaluateUnary: undefined,
    evaluateBinary: undefined,
    isReplacedBodyAnalyzed: false,
  };
};

const CONVERTER = /^Convert\d+$/;

const isConverter = (name: string) => CONVERTER.test(name);

const CONSTRUCTOR = /^Construct\d+$/;

const isConstructor = (name: string) => CONSTRUCTOR.test(name);

const reportTasks = (modelCall: Builtin): Builtin => ({
  ...modelCall,
  evaluate: (args, context) => {
    const runtime = context?.environment.runtime;
    try {
      const result = modelCall.evaluate(args, context);
      if (runtime?.leftTask !== undefined)
        reportLeftTask(runtime, unitsToString(args[1]), context?.state);
      if (
        runtime !== undefined &&
        modelCall.name === "ActionCall" &&
        getFieldOf(getFieldOf(result, FIELDS.c), FIELDS.type) === "throw"
      )
        runtime.thrownBinding = args[1];
      return result;
    } finally {
      if (runtime !== undefined) runtime.leftTask = undefined;
    }
  },
});

const createFaultTest = (
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin => ({
  kind: "Builtin",
  name: "IsFault",
  arity: 2,
  evaluate: (args, context) => {
    const isFault = replaced("IsFault", args, context);
    if (context === undefined) return isFault;
    const binding = context.environment.runtime.thrownBinding;
    context.environment.runtime.thrownBinding = undefined;
    if (isFault === false && binding !== undefined) reportThrow(context, binding, args[0]);
    return isFault;
  },
  evaluateUnary: undefined,
  evaluateBinary: undefined,
  isReplacedBodyAnalyzed: true,
});

export const createStepEngineRuntimeOperators = (
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
): Builtin[] => [
  createRuntimeHook("RunModuleNode", 2, runModuleNode, replaced),
  createRuntimeHook("LoopFrom", 5, runWholeLoop, replaced),
  createRuntimeHook("AwaitBuiltin", 6, runAwait, replaced),
  createReleaseHook(replaced),
];

export const createStepEngineOperators = (
  replaced: (name: string, args: Value[], context: Context | undefined) => Value,
  definitionNames: readonly string[],
): Builtin[] => {
  const stepEngine: StepEngine = {
    programs: sharedEnginePrograms,
    hookDepth: 0,
    fallbacks: 0,
    conversions: new ConversionTable(),
    finishedCall: undefined,
  };
  const callConverter = (name: string, args: Value[], context: Context | undefined) => {
    const definition = context?.environment.replacedDefinitions.get(`${name}@ProgramCode`);
    return context === undefined || definition?.kind !== "Operator"
      ? replaced(name, args, context)
      : callOperatorCode(definition, context, args);
  };
  const converters: [string, number][] = [];
  for (let i = 0; i < definitionNames.length; i++) {
    const name = definitionNames[i];
    if (name.charCodeAt(0) === 67 && name.startsWith("Convert") && isConverter(name)) {
      converters.push([name, 2]);
    }
  }
  const constructors = definitionNames
    .filter(isConstructor)
    .map((name): [string, number] => [name, 2]);
  const hooks = [...HOOKS, ...converters, ...constructors];
  const hookIndexes = new Map(hooks.map((hook, index) => [hook[0], index]));
  const convertedSteps: [string, number, ConvertedStep][] = [];
  if (converters.length > 0) {
    for (let i = 0; i < definitionNames.length; i++) {
      const name = definitionNames[i];
      if (name.charCodeAt(0) !== 67 || !name.startsWith("Check")) continue;
      const match = CONVERTED_STEP.exec(name);
      const converter = match === null ? undefined : hookIndexes.get(match[3]);
      if (match === null || !isStepKind(match[2]) || converter === undefined) continue;
      convertedSteps.push([
        match[1],
        1,
        { kind: match[2], twin: `${name}@ProgramCode`, key: `${match[3]}@ProgramCode`, converter },
      ]);
    }
  }
  const operators = [
    ...hooks.map((hook): [string, number, ConvertedStep | undefined] => [...hook, undefined]),
    ...convertedSteps,
  ].map((hook, hookIndex) => {
    const isHookConverter = isConverter(hook[0]);
    const isHookConstructor = isConstructor(hook[0]);
    const step = hook[2];
    const builtin: Builtin = {
      kind: "Builtin",
      name: hook[0],
      arity: hook[1],
      evaluate: (args, context) => {
        const name = hook[0];
        // TLC prints a fault's nested expressions, which only the interpreter records.
        const callReplaced =
          isHookConverter ||
          isHookConstructor ||
          (step !== undefined && context?.environment.callStack === undefined)
            ? callConverter
            : replaced;
        if (
          STEP_ENGINE_MODE === "off" ||
          context === undefined ||
          context.environment.callStack !== undefined ||
          isComparing(stepEngine, context)
        ) {
          return callReplaced(name, args, context);
        }
        const twin =
          step === undefined ? undefined : context.environment.definitions.get(step.twin);
        const stepArgs =
          twin?.kind === "Operator" ? getList(callOperatorCode(twin, context, args)) : undefined;
        const isNested = stepEngine.hookDepth > 0;
        stepEngine.hookDepth++;
        let native: Value | undefined;
        try {
          native =
            step !== undefined
              ? stepArgs === undefined
                ? undefined
                : runConvertedStep(stepEngine, step, name, stepArgs, context, isNested)
              : isHookConverter
                ? convert(stepEngine, hookIndex, name, args, context, isNested)
                : isHookConstructor
                  ? runConstructor(getProgram(stepEngine, context), name, args)
                  : runNativeHook(stepEngine, name, args, context);
        } finally {
          stepEngine.hookDepth--;
        }
        const callFallback = (
          operatorName: string,
          operatorArgs: Value[],
          operatorContext: Context | undefined,
        ) => {
          if (
            operatorContext !== undefined &&
            operatorContext.environment.callStack === undefined &&
            !isComparing(stepEngine, operatorContext) &&
            (operatorName === "ProgramCallCode" || operatorName === "ProgramRunBody")
          ) {
            const target = resolveStoredDispatchOperator(
              operatorContext.environment,
              `${operatorName}@ProgramCode`,
              operatorArgs,
            );
            if (target !== undefined) {
              const sliced =
                target.params.length === operatorArgs.length
                  ? operatorArgs
                  : operatorArgs.slice(0, target.params.length);
              return callOperatorCode(target, operatorContext, sliced);
            }
          }
          return callReplaced(operatorName, operatorArgs, operatorContext);
        };
        if (native === undefined) {
          stepEngine.fallbacks++;
          return callFallback(name, args, context);
        }
        if (STEP_ENGINE_MODE === "on" || (STEP_ENGINE_MODE === "differential" && isNested))
          return native;
        return compareWithTla(
          stepEngine,
          name,
          native,
          () => callReplaced(name, args, context),
          context,
        );
      },
      evaluateUnary: undefined,
      evaluateBinary: undefined,
      isReplacedBodyAnalyzed: step !== undefined,
    };
    return hook[0] === "ActionCall" || hook[0] === "AssumedOf" ? reportTasks(builtin) : builtin;
  });
  return [
    ...operators,
    createFaultTest(replaced),
    createStepOperator(stepEngine, "FaultActionOf", 7, replaced),
    createStepOperator(stepEngine, "StepOf", 6, replaced),
  ];
};
