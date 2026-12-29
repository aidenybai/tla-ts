import { getChildren, type Expression } from "../ast";
import { TlaStepEngineFallback } from "../errors";
import { CODE_FRAME_KINDS, getCodeFrameKinds } from "../js-tla-canonical";
import { FRAME_ARGS, type FrameArg } from "../js-tla-frames";
import { LOCAL_RESOLUTION } from "../resolve";
import { createRecord, createTuple, type Value } from "../values";
import { addCount, counts, registers, STATE } from "./engine";
import { FIELDS, getFieldOf, getList, getNumber, getString } from "./heap";
import {
  ABRUPT,
  abrupt,
  addReference,
  codeJs,
  compileCompletion,
  compileExpression,
  compileTruth,
  completionToTla,
  convert,
  createFragment,
  createUnit,
  getFastDefinitionBody,
  getLocalName,
  getLocalSlotJs,
  getParamScope,
  HELPERS,
  isAbruptGuard,
  getLoopKey,
  isLocal,
  isSuspendingKey,
  joinBranches,
  nextVersion,
  pushScopeLocal,
  resolveDispatch,
  toNative,
  unwindScopeLocals,
  withState,
  type Code,
  type Fragment,
  type Local,
  type NativePorts,
  type Rep,
  type Slot,
  type Unit,
} from "./native-code";
import { fromTla, isEmptyModel, NCompletion, toTla, type NativeValue } from "./native-values";
import { getTlaDefinition } from "./program";

type Result = NativeValue | typeof ABRUPT;

const ARG_REPS = new Map<FrameArg, Rep>([
  ["plain", "raw"],
  ["key", "raw"],
  ["value", "n"],
  ["context", "n"],
  ["iterator", "raw"],
  ["binding", "result"],
  ["result", "result"],
  ["loop", "n"],
  ["index", "result"],
  ["list", "result"],
  ["callee", "result"],
  ["opaque", "result"],
  ["reference", "n"],
  ["values", "n"],
  ["environment", "raw"],
  ["completion", "raw"],
]);

const LOCATION = { line: 0, column: 0 };

export const isSuspended = () => registers.nativeHeap.completion.type === "suspend";

export const suspend = (target: string, value: NativeValue): typeof ABRUPT => {
  registers.nativeHeap.suspendedFrames = [];
  return abrupt(new NCompletion("suspend", value, target));
};

export const passFrame = (step: string, args: Value[]): typeof ABRUPT => {
  registers.nativeHeap.suspendedFrames.push(
    createRecord([
      ["step", step],
      ["args", createTuple(args)],
    ]),
  );
  return ABRUPT;
};

const keepResult = (result: Slot): Value => {
  const constants = registers.constants;
  return constants.makeResult([
    constants.empty,
    constants.makeCompletion(["normal", toTla(toNative(result)), constants.empty]),
  ]);
};

const readArg = (kind: FrameArg, value: Value): Slot => {
  const rep = ARG_REPS.get(kind);
  if (rep === "raw") return value;
  if (rep === "n") return fromTla(value);
  const completion = getFieldOf(value, FIELDS.c);
  if (
    getString(getFieldOf(completion, FIELDS.type)) !== "normal" ||
    !isEmptyModel(getFieldOf(completion, FIELDS.target))
  ) {
    throw new TlaStepEngineFallback("a frame that keeps an abrupt result");
  }
  return fromTla(getFieldOf(completion, FIELDS.value));
};

const getNormalResult = (result: Slot) => {
  if (result === ABRUPT) {
    throw new TlaStepEngineFallback("a frame that keeps an abrupt result");
  }
  return result;
};

const getSavingJs = (slot: number) =>
  `${getLocalSlotJs(slot)}===H.A&&(${getLocalSlotJs(slot + 1)}=H.hc())`;

const getCapturedResult = (capture: Expression) => {
  const completion =
    capture.kind === "Record"
      ? capture.fields.find((field) => field.name === "c")?.value
      : undefined;
  return completion?.kind === "FieldAccess" ? completion.record : capture;
};

const isSupported = (kinds: readonly FrameArg[]) => kinds.every((kind) => ARG_REPS.has(kind));

interface Resumption {
  kinds: readonly FrameArg[];
  fragment: Fragment;
}

export const createSuspendingCode = (
  natives: NativePorts,
  runs: Map<string, (...args: Slot[]) => Result>,
) => {
  const fragments = new Map<string, Fragment | null>();
  const resumptions = new Map<string | number, Resumption | null>();
  const bodies = new Map<number, Fragment | null>();

  const getCaptureKinds = (id: number) => {
    const environment = natives.program.context.environment;
    if (!environment.definitions.has(CODE_FRAME_KINDS)) {
      throw new TlaStepEngineFallback("a program that never saves a suspended call");
    }
    return getCodeFrameKinds(environment, id).slice(1);
  };
  const canSuspend = (expression: Expression): boolean => {
    if (expression.kind === "Identifier") {
      return !isLocal(expression) && isSuspendingKey(natives, expression.name);
    }
    if (expression.kind === "Apply" && isSuspendingKey(natives, expression.operator)) return true;
    const loop = getLoopKey(expression);
    if (loop !== undefined && isSuspendingKey(natives, loop)) return true;
    return getChildren(expression).some(canSuspend);
  };

  const isCompiledLoop = (expression: Expression) => {
    const loop = getLoopKey(expression);
    return (
      loop !== undefined &&
      expression.kind === "Record" &&
      !expression.fields.some(
        (field) =>
          field.name === "iteratorKind" &&
          field.value.kind === "String" &&
          field.value.value === "async",
      ) &&
      getFragment(loop) !== null
    );
  };

  const getKeptSlotJs = (unit: Unit, scope: Map<string, Local>, argument: Expression) => {
    const local = isLocal(argument) ? scope.get(getLocalName(argument)) : undefined;
    if (local?.rep !== "result") {
      throw new TlaStepEngineFallback("a frame that keeps a result of another rep");
    }
    const slot = getLocalSlotJs(local.slot);
    return local.isNormal === true ? slot : `${addReference(unit, getNormalResult)}(${slot})`;
  };
  const compileKept = (
    unit: Unit,
    scope: Map<string, Local>,
    kinds: readonly FrameArg[],
    args: readonly Expression[],
  ) => {
    if (kinds.length !== args.length || !isSupported(kinds)) {
      throw new TlaStepEngineFallback(`a frame of ${kinds.join(", ")}`);
    }
    return args.map((argument, index) =>
      kinds[index] === "completion"
        ? `${addReference(unit, completionToTla)}(${compileCompletion(unit, scope, argument)})`
        : ARG_REPS.get(kinds[index]) === "result"
          ? `${addReference(unit, keepResult)}(${getKeptSlotJs(unit, scope, argument)})`
          : convert(unit, compileExpression(unit, scope, argument), "raw"),
    );
  };
  const bindSuspended = (unit: Unit, scope: Map<string, Local>, name: string, code: Code) => {
    if (code.rep !== "result") throw new TlaStepEngineFallback("a suspension of another rep");
    const slot = unit.slotCount;
    unit.slotCount += 2;
    pushScopeLocal(unit, scope, name, { slot, rep: "result", version: nextVersion(unit) });
    return {
      slot,
      test: `(${getLocalSlotJs(slot)}=${code.js})===H.A&&${addReference(unit, isSuspended)}()`,
    };
  };
  const getPassedCode = (unit: Unit, scope: Map<string, Local>, args: Expression) => {
    if (args.kind === "Tuple" && args.elements[0].kind === "Number") {
      return {
        id: Number(args.elements[0].value),
        captures: args.elements.slice(1).map(getCapturedResult),
      };
    }
    const constant = compileExpression(unit, scope, args).constant;
    if (constant === undefined || getList(constant).length !== 1) {
      throw new TlaStepEngineFallback("a frame of another form");
    }
    return { id: getNumber(getList(constant)[0]), captures: [] };
  };

  const compileResume = (
    unit: Unit,
    scope: Map<string, Local>,
    id: number,
    captures: readonly Expression[],
    suspendedSlot: number,
  ): Code => {
    const resumption = getResumption(id);
    if (resumption === null) throw new TlaStepEngineFallback(`step ${id} that doesn't compile`);
    const args = captures.map((capture, index) => {
      const rep = ARG_REPS.get(resumption.kinds[index]) ?? "n";
      return rep === "result"
        ? getKeptSlotJs(unit, scope, capture)
        : convert(unit, compileExpression(unit, scope, capture), rep);
    });
    const fragment = addReference(unit, resumption.fragment);
    unit.isCrossing = true;
    nextVersion(unit);
    return {
      rep: "result",
      js: `${fragment}.run(H,${fragment}.refs,H.S,${[...args, getLocalSlotJs(suspendedSlot)].join(",")})`,
    };
  };
  const compileLet = (
    unit: Unit,
    scope: Map<string, Local>,
    expression: Expression & { kind: "Let" },
  ): Code => {
    const depth = unit.scopeUndoNames.length;
    const steps: string[] = [];
    try {
      for (const definition of expression.definitions) {
        if (definition.kind !== "Operator" || definition.params.length > 0) {
          throw new TlaStepEngineFallback("a LET operator");
        }
        const name = definition.name;
        if (canSuspend(definition.body)) {
          const rest = expression.body;
          if (
            definition !== expression.definitions.at(-1) ||
            rest.kind !== "If" ||
            rest.condition.kind !== "Apply" ||
            rest.condition.operator !== "IsSuspended@ESRuntime" ||
            getLocalName(rest.condition.args[0]) !== name ||
            rest.consequent.kind !== "Apply" ||
            rest.consequent.operator !== "Pass@ESRuntime"
          ) {
            throw new TlaStepEngineFallback("a suspension in another form");
          }
          const suspended = bindSuspended(unit, scope, name, compile(unit, scope, definition.body));
          const passed = getPassedCode(unit, scope, rest.consequent.args[2]);
          const kept = compileKept(unit, scope, getCaptureKinds(passed.id), passed.captures);
          const resumed = compileResume(unit, scope, passed.id, passed.captures, suspended.slot);
          const pass = `${addReference(unit, passFrame)}("Code",[${[passed.id, ...kept].join(",")}])`;
          steps.push(`(${suspended.test}?${pass}:${resumed.js})`);
          return { rep: "result", js: `(${steps.join(",")})` };
        }
        const code = compileExpression(unit, scope, definition.body);
        const slot = unit.slotCount++;
        if (
          definition === expression.definitions.at(-1) &&
          expression.body.kind === "If" &&
          isAbruptGuard(expression.body, name) &&
          code.rep === "result"
        ) {
          pushScopeLocal(unit, scope, name, {
            slot,
            rep: "result",
            version: nextVersion(unit),
            isNormal: true,
          });
          const rest = convert(unit, compile(unit, scope, expression.body.alternative), "result");
          steps.push(`((${getLocalSlotJs(slot)}=${code.js})===H.A?H.A:${rest})`);
          return { rep: "result", js: `(${steps.join(",")})` };
        }
        const isAbruptable = code.rep === "result" && !code.isNormal;
        if (isAbruptable) unit.slotCount++;
        steps.push(
          isAbruptable
            ? `(${getLocalSlotJs(slot)}=${code.js})===H.A&&(${getLocalSlotJs(slot + 1)}=H.hc())`
            : `${getLocalSlotJs(slot)}=${codeJs(unit, code)}`,
        );
        pushScopeLocal(unit, scope, name, {
          slot,
          rep: code.rep,
          version: code.rep === "n" || code.rep === "raw" ? unit.version : nextVersion(unit),
          isNormal: code.isNormal,
        });
      }
      const body = compile(unit, scope, expression.body);
      return { rep: body.rep, js: `(${[...steps, codeJs(unit, body)].join(",")})` };
    } finally {
      unwindScopeLocals(unit, scope, depth);
    }
  };
  const compileIf = (
    unit: Unit,
    scope: Map<string, Local>,
    expression: Expression & { kind: "If" },
  ): Code => {
    if (canSuspend(expression.condition)) {
      throw new TlaStepEngineFallback("a condition that suspends");
    }
    const test = compileTruth(unit, scope, expression.condition);
    const version = unit.version;
    unit.branchDepth++;
    const consequent = compile(unit, scope, expression.consequent);
    unit.version = version;
    const alternative = compile(unit, scope, expression.alternative);
    unit.branchDepth--;
    nextVersion(unit);
    const joined = joinBranches(unit, consequent, alternative);
    return { rep: joined[0], js: `(${test}?${joined[1]}:${joined[2]})` };
  };
  const compileStep = (
    unit: Unit,
    scope: Map<string, Local>,
    expression: Expression & { kind: "Apply" },
  ): Code => {
    const step = expression.operator.replace("@ESRuntime", "");
    const kinds = FRAME_ARGS.get(step);
    const kept = expression.args.slice(0, -1);
    if (
      kinds === undefined ||
      !expression.operator.endsWith("@ESRuntime") ||
      kept.some((argument) => canSuspend(argument) && !isCompiledLoop(argument)) ||
      getResumption(step) === null
    ) {
      throw new TlaStepEngineFallback(`${step} of a suspension`);
    }
    const depth = unit.scopeUndoNames.length;
    const name = `suspended ${unit.slotCount}`;
    const suspended = bindSuspended(
      unit,
      scope,
      name,
      compile(unit, scope, expression.args[expression.args.length - 1]),
    );
    const pass = `${addReference(unit, passFrame)}(${JSON.stringify(step)},[${compileKept(unit, scope, kinds, kept).join(",")}])`;
    const rest = compileOperator(unit, scope, {
      ...expression,
      args: [
        ...kept,
        { kind: "Identifier", name, resolution: LOCAL_RESOLUTION, location: LOCATION },
      ],
    });
    unwindScopeLocals(unit, scope, depth);
    return {
      rep: "result",
      js: `(${suspended.test}?${pass}:(${getSavingJs(suspended.slot)},${convert(unit, rest, "result")}))`,
    };
  };
  const compileRun = (
    unit: Unit,
    scope: Map<string, Local>,
    expression: Expression & { kind: "Apply" },
  ): Code => {
    const step = expression.operator.replace("@ESRuntime", "");
    const kinds = FRAME_ARGS.get(step);
    const run = runs.get(step);
    if (kinds === undefined || run === undefined) {
      throw new TlaStepEngineFallback(`${step} that suspends`);
    }
    const args = expression.args.map((argument, index) =>
      convert(
        unit,
        compileExpression(unit, scope, argument),
        index === kinds.length ? "result" : (ARG_REPS.get(kinds[index]) ?? "n"),
      ),
    );
    nextVersion(unit);
    return { rep: "result", js: `${addReference(unit, run)}(${args.join(",")})` };
  };
  const compileOperator = (
    unit: Unit,
    scope: Map<string, Local>,
    expression: Expression & { kind: "Apply" },
  ): Code =>
    isSuspendingKey(natives, expression.operator)
      ? compileRun(unit, scope, expression)
      : compileExpression(unit, scope, expression);
  const compile = (unit: Unit, scope: Map<string, Local>, expression: Expression): Code => {
    if (!canSuspend(expression)) return compileExpression(unit, scope, expression);
    if (expression.kind === "Let") return compileLet(unit, scope, expression);
    if (expression.kind === "If") return compileIf(unit, scope, expression);
    if (expression.kind !== "Apply" || expression.args.length === 0) {
      throw new TlaStepEngineFallback("a suspension in another form");
    }
    const args = expression.args;
    if (canSuspend(args[args.length - 1])) return compileStep(unit, scope, expression);
    const suspending = args.filter(canSuspend);
    if (suspending.length === 1 && isCompiledLoop(suspending[0])) {
      return compileExpression(unit, scope, expression);
    }
    if (suspending.length > 0) {
      throw new TlaStepEngineFallback("a suspension in another form");
    }
    if (!expression.operator.endsWith("@ProgramCode")) {
      return compileOperator(unit, scope, expression);
    }
    const fragment = getFragment(expression.operator);
    if (fragment === null) {
      throw new TlaStepEngineFallback(`${expression.operator} that doesn't compile`);
    }
    const values = args.map((argument, index) =>
      convert(unit, compileExpression(unit, scope, argument), index === 0 ? "state" : "n"),
    );
    unit.isCrossing = true;
    nextVersion(unit);
    const callee = addReference(unit, fragment);
    return {
      rep: "result",
      js: withState(
        values[0],
        `${callee}.run(H,${callee}.refs,${["H.S", ...values.slice(1)].join(",")})`,
      ),
    };
  };
  const createSuspendingUnit = () => {
    const unit = createUnit(natives);
    unit.isSuspending = (key) => isSuspendingKey(natives, key);
    return unit;
  };
  const attempt = <Compiled>(key: string, run: () => Compiled): Compiled | null => {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof TlaStepEngineFallback)) throw error;
      addCount(counts.fallbacks, `suspending: ${key}: ${error.message}`);
      return null;
    }
  };
  const getFragment = (key: string): Fragment | null => {
    const found = fragments.get(key);
    if (found !== undefined) return found;
    const definition = getTlaDefinition(natives.program, key);
    const made =
      definition?.kind !== "Operator"
        ? null
        : attempt(key, () => {
            const unit = createSuspendingUnit();
            const scope = getParamScope(unit, definition);
            const body = compile(unit, scope, getFastDefinitionBody(natives, definition));
            return createFragment(unit, definition.params.length, {
              rep: "result",
              statements: [],
              js: convert(unit, body, "result"),
            });
          });
    fragments.set(key, made);
    return made;
  };
  const getResumeKey = (id: number) => {
    const dispatcher = getTlaDefinition(natives.program, "ProgramResumeCode@ProgramCode");
    if (dispatcher?.kind !== "Operator") throw new TlaStepEngineFallback("no ProgramResumeCode");
    let expression = getFastDefinitionBody(natives, dispatcher);
    while (expression.kind === "If") {
      const limit =
        expression.condition.kind === "Apply" && expression.condition.operator === "<="
          ? expression.condition.args[1]
          : undefined;
      if (limit?.kind !== "Number") throw new TlaStepEngineFallback("a dispatch of another form");
      expression = id <= Number(limit.value) ? expression.consequent : expression.alternative;
    }
    if (expression.kind !== "Apply") throw new TlaStepEngineFallback("a dispatch of another form");
    return expression.operator;
  };
  const getResumption = (step: string | number): Resumption | null => {
    const found = resumptions.get(step);
    if (found !== undefined) return found;
    const made = attempt(typeof step === "number" ? `step ${step}` : step, () =>
      createResumption(step),
    );
    resumptions.set(step, made);
    return made;
  };
  const createResumption = (step: string | number): Resumption => {
    const isCode = typeof step === "number";
    const kinds = isCode ? getCaptureKinds(step) : FRAME_ARGS.get(step);
    const key = isCode ? getResumeKey(step) : `${step}@ESRuntime`;
    const definition = getTlaDefinition(natives.program, key);
    if (kinds === undefined || definition?.kind !== "Operator" || !isSupported(kinds)) {
      throw new TlaStepEngineFallback(`a frame of ${kinds?.join(", ") ?? "another step"}`);
    }
    const unit = createSuspendingUnit();
    const scope = new Map<string, Local>();
    for (const [index, param] of definition.params.entries()) {
      const isResult = index === kinds.length;
      scope.set(param.name, {
        slot: unit.slotCount++,
        rep: isResult ? "result" : (ARG_REPS.get(kinds[index]) ?? "n"),
        version: isResult ? unit.version : -1,
        isNormal: isResult ? undefined : true,
      });
    }
    unit.slotCount++;
    const body = isCode
      ? compile(unit, scope, getFastDefinitionBody(natives, definition))
      : (runs.has(step) ? compileRun : compileOperator)(unit, scope, {
          kind: "Apply",
          operator: key,
          args: definition.params.map((param) => ({
            kind: "Identifier",
            name: param.name,
            resolution: LOCAL_RESOLUTION,
            location: LOCATION,
          })),
          location: LOCATION,
        });
    return {
      kinds,
      fragment: createFragment(unit, kinds.length + 2, {
        rep: "result",
        statements: [`${getSavingJs(kinds.length + 1)};`],
        js: convert(unit, body, "result"),
      }),
    };
  };

  const getFrameStep = (frame: Value): ((result: Result) => Result) | undefined => {
    const step = getString(getFieldOf(frame, FIELDS.step));
    const args = getList(getFieldOf(frame, FIELDS.args));
    const isCode = step === "Code";
    const resumption = getResumption(isCode ? getNumber(args[0]) : step);
    if (resumption === null) return undefined;
    const kept = resumption.kinds.map((kind, index) =>
      readArg(kind, args[isCode ? index + 1 : index]),
    );
    const fragment = resumption.fragment;
    return (result) => {
      const resumed = fragment.run(HELPERS, fragment.refs, STATE, ...kept, result);
      return resumed === ABRUPT ? ABRUPT : toNative(resumed);
    };
  };

  return {
    getAsyncBody: (key: string): Fragment | null => {
      const definition = getTlaDefinition(natives.program, key);
      const isAsyncCode =
        definition?.kind === "Operator" &&
        definition.body.kind === "Let" &&
        definition.body.definitions[0].name === "cap";
      return isAsyncCode ? getFragment(key.replace(/^Code/, "AsyncBody")) : null;
    },
    getSuspendingLoop: getFragment,
    getBody: (body: Value): Fragment | null => {
      const id = getNumber(getFieldOf(body, FIELDS.code));
      const found = bodies.get(id);
      if (found !== undefined) return found;
      const key = resolveDispatch(natives, "ProgramRunBody@ProgramCode", [0, 0, body]);
      const made = key === null ? null : getFragment(key);
      bodies.set(id, made);
      return made;
    },
    getFrameSteps: (frames: Value[]) => {
      const steps = frames.map(getFrameStep);
      return steps.every((step) => step !== undefined) ? steps : undefined;
    },
  };
};
