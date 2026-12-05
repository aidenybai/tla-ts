import type { Definition, Expression } from "../ast";
import { bindValue, evaluate, type Scope } from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import { applyFunction, createRecord, updateFunction, valuesEqual, type Value } from "../values";
import { callTla, getGlobalValue, getTlaDefinition, inferKind, type Program } from "./program";
import { addCount, counts, registers, STATE, type Kind } from "./engine";
import { getField, getFieldOf, getNumber, getString } from "./heap";
import {
  EMPTY,
  isEmptyModel,
  fromTla,
  NCompletion,
  getType,
  NCallee,
  NCtx,
  NLocalBase,
  NObj,
  NRecord,
  NRef,
  NSavedFrame,
  NSym,
  Raw,
  toRaw,
  toTla,
  unitsToString,
  type NativeValue,
} from "./native-values";

export type Rep = "n" | "raw" | "units" | "state" | "result" | "record";

export const ABRUPT: unique symbol = Symbol("abrupt");

export type Slot = NativeValue | NCompletion | NRecord | NSavedFrame | typeof ABRUPT | typeof STATE;

type Run = (locals: Slot[]) => Slot;

export const toNative = (slot: Slot): NativeValue => {
  if (
    slot === ABRUPT ||
    slot === STATE ||
    slot instanceof NCompletion ||
    slot instanceof NRecord ||
    slot instanceof NSavedFrame
  ) {
    throw new TlaStepEngineFallback("a value of another rep");
  }
  return slot;
};

const isTla = (slot: Slot): slot is Value =>
  typeof slot === "object"
    ? slot !== null && "kind" in slot
    : typeof slot === "string" || typeof slot === "number" || typeof slot === "boolean";

export const toValue = (slot: Slot): Value => {
  if (!isTla(slot)) throw new TlaStepEngineFallback("a TLA+ value of another rep");
  return slot;
};

export const toObject = (slot: Slot): NObj => {
  if (!(slot instanceof NObj)) throw new TlaStepEngineFallback("an object that isn't one");
  return slot;
};

export const toResult = (slot: Slot): NativeValue | typeof ABRUPT =>
  slot === ABRUPT ? ABRUPT : toNative(slot);

const toCompletion = (slot: Slot): NCompletion => {
  if (!(slot instanceof NCompletion)) throw new TlaStepEngineFallback("a completion");
  return slot;
};

const getResultCompletion = (locals: Slot[], slot: number) =>
  locals[slot] === ABRUPT
    ? toCompletion(locals[slot + 1])
    : new NCompletion("normal", toNative(locals[slot]), registers.constants.empty);

interface Code {
  rep: Rep;
  run: Run;
  constant?: { value: Value };
}

interface Local {
  slot: number;
  rep: Rep;
  version: number;
  isEntryState?: boolean;
}

interface Unit {
  program: Program;
  exceptAt?: number;
  natives: NativePorts;
  slotCount: number;
  version: number;
  versions: number;
  entryFrameSlot: number | undefined;
}

export interface Fragment {
  rep: Rep;
  slotCount: number;
  arity: number;
  run: Run;
}

interface RepSlots {
  n: NativeValue;
  raw: Value;
  units: string;
  state: typeof STATE;
  result: NativeValue | typeof ABRUPT;
  record: NRecord;
}

export type PortArgs<Params extends readonly Rep[]> = {
  [Index in keyof Params]: RepSlots[Params[Index]];
};

export interface Port {
  params: readonly Rep[];
  ret: Rep;
  run(...args: readonly Slot[]): Slot;
}

export interface NativePorts {
  program: Program;
  ports: Map<string, Port>;
  fragments: Map<string, Fragment | null>;
  calls: (Fragment | null)[];
  bodies: (Fragment | null)[];
  declarations: (Fragment | null)[];
  instantiations: (Fragment | null)[];
  iterations: (Fragment | null)[];
}

const resolveDispatch = (natives: NativePorts, hook: string, args: Value[]) => {
  const definition = getTlaDefinition(natives.program, hook);
  let resolved: string | null = null;
  if (definition?.kind === "Operator") {
    const scope = definition.params.reduce<Scope | undefined>(
      (inner, param, index) => (index === 0 ? inner : bindValue(inner, param.name, args[index])),
      undefined,
    );
    let expression = definition.body;
    while (expression.kind === "If") {
      expression = evaluate(expression.condition, { ...natives.program.context, scope })
        ? expression.consequent
        : expression.alternative;
    }
    const names = definition.params.map((param) => param.name);
    if (
      expression.kind === "Apply" &&
      expression.args.every(
        (argument, index) => argument.kind === "Identifier" && argument.name === names[index],
      )
    ) {
      resolved = expression.operator;
    }
  }
  return resolved;
};

const getDispatched = (
  natives: NativePorts,
  table: (Fragment | null)[],
  hook: string,
  args: Value[],
  id: number,
) => {
  const found = table[id];
  if (found !== undefined) return found;
  const key = resolveDispatch(natives, hook, args);
  const fragment = key === null ? null : getFragment(natives, key);
  table[id] = fragment;
  return fragment;
};

const getShortName = (key: string) => key.slice(0, key.indexOf("@") >>> 0);

const nextVersion = (unit: Unit) => {
  unit.version = ++unit.versions;
  return unit.version;
};

export const abrupt = (completion: NCompletion): typeof ABRUPT => {
  registers.nativeHeap.completion = completion;
  return ABRUPT;
};

const getCompletion = (result: Slot) =>
  result === ABRUPT
    ? registers.nativeHeap.completion
    : new NCompletion("normal", toNative(result), registers.constants.empty);

const completionToTla = (completion: NCompletion) =>
  registers.constants.makeCompletion([completion.type, toTla(completion.value), completion.target]);

const toResultRecord = (state: Value, completion: NCompletion) =>
  completion.type === "iterate"
    ? createRecord([
        ["s", state],
        ["c", completionToTla(completion)],
        ["ctx", toTla(completion.ctx)],
      ])
    : registers.constants.makeResult([state, completionToTla(completion)]);

const completionFromTla = (record: Value) => {
  const type = getString(getFieldOf(record, "type"));
  if (type === "suspend") throw new TlaStepEngineFallback("a suspension");
  return new NCompletion(type, fromTla(getFieldOf(record, "value")), getFieldOf(record, "target"));
};

const fromCompletion = (record: Value): NativeValue | typeof ABRUPT => {
  const completion = completionFromTla(record);
  if (completion.type === "normal") {
    if (!isEmptyModel(completion.target)) {
      throw new TlaStepEngineFallback("a normal completion with a target");
    }
    return completion.value;
  }
  return abrupt(completion);
};

const callCrossing = (program: Program, key: string, reps: Rep[], args: Slot[]) => {
  const isCarrying = reps.some((rep) => rep === "state" || rep === "result");
  addCount(counts.crossings, key);
  const state = isCarrying ? registers.nativeHeap.materialize() : undefined;
  const values = args.map((argument, index) => {
    switch (reps[index]) {
      case "n":
        return toTla(toNative(argument));
      case "state":
      case "result":
        if (state === undefined) throw new TlaStepEngineFallback("a crossing without a state");
        return reps[index] === "state" ? state : toResultRecord(state, getCompletion(argument));
      default:
        return toValue(argument);
    }
  });
  return callTla(program, key, values);
};

export const crossResult = (
  program: Program,
  key: string,
  reps: Rep[],
  args: Slot[],
): NativeValue | typeof ABRUPT => {
  const out = callCrossing(program, key, reps, args);
  const context = getField(out, "ctx");
  if (
    typeof out !== "object" ||
    out.kind !== "Function" ||
    out.domain.length !== (context === undefined ? 2 : 3)
  ) {
    throw new TlaStepEngineFallback(`a result of ${key} with other fields`);
  }
  registers.nativeHeap.rebase(getFieldOf(out, "s"));
  if (context === undefined) return fromCompletion(getFieldOf(out, "c"));
  const completion = completionFromTla(getFieldOf(out, "c"));
  return abrupt(
    new NCompletion(completion.type, completion.value, completion.target, fromTla(context)),
  );
};

export const crossState = (
  program: Program,
  key: string,
  reps: Rep[],
  args: Slot[],
): typeof STATE => {
  registers.nativeHeap.rebase(callCrossing(program, key, reps, args));
  return STATE;
};

export const crossRecord = (program: Program, key: string, reps: Rep[], args: Slot[]) => {
  const out = callCrossing(program, key, reps, args);
  registers.nativeHeap.rebase(getFieldOf(out, "s"));
  if (typeof out !== "object" || out.kind !== "Function") {
    throw new TlaStepEngineFallback("a record");
  }
  const fields: Record<string, NativeValue> = {};
  for (let index = 0; index < out.domain.length; index++) {
    const name = getString(out.domain[index]);
    if (name !== "s") fields[name] = fromTla(out.range[index]);
  }
  return new NRecord(fields);
};

export const cross = (
  program: Program,
  key: string,
  reps: Rep[],
  result: Rep,
  args: Slot[],
): Slot => {
  switch (result) {
    case "n":
      return fromTla(callCrossing(program, key, reps, args));
    case "raw":
      return callCrossing(program, key, reps, args);
    case "state":
      return crossState(program, key, reps, args);
    case "result":
      return crossResult(program, key, reps, args);
    default:
      return crossRecord(program, key, reps, args);
  }
};

const KIND_OF: Record<Rep, Kind> = {
  n: "value",
  raw: "value",
  units: "value",
  state: "state",
  result: "result",
  record: "record",
};

const REP_OF: Record<Kind, Rep> = {
  value: "n",
  state: "state",
  result: "result",
  record: "record",
};

const RAW_FIELDS = new Set(["lex", "var", "priv", "labels", "lets", "id", "type", "slot"]);

const isLocal = (expression: Expression) =>
  expression.kind === "Identifier" && expression.resolution?.kind === "Local";

const getLocalName = (expression: Expression) => {
  if (expression.kind !== "Identifier") throw new TlaStepEngineFallback("a local of another form");
  return expression.name;
};

const raw = (value: Value): Code => ({ rep: "raw", run: () => value, constant: { value } });

const toNativeConstant = (value: Value): NativeValue => {
  const native = fromTla(value);
  if (native instanceof NObj || native instanceof NSym) {
    throw new TlaStepEngineFallback("a constant object");
  }
  return native;
};

const convert = (code: Code, rep: Rep): Run => {
  const run = code.run;
  if (rep === code.rep) return run;
  if (rep === "n" && code.rep === "raw") {
    if (code.constant !== undefined) {
      const value = toNativeConstant(code.constant.value);
      return () => value;
    }
    return (locals) => fromTla(toValue(run(locals)));
  }
  if (rep === "raw" && code.rep === "n") return (locals) => toRaw(toNative(run(locals)));
  if (rep === "units") {
    if (code.constant !== undefined) {
      const text = unitsToString(code.constant.value);
      return () => text;
    }
    if (code.rep === "raw") return (locals) => unitsToString(toValue(run(locals)));
  }
  if (rep === "state" && (code.rep === "result" || code.rep === "record")) {
    return (locals) => {
      run(locals);
      return STATE;
    };
  }
  throw new TlaStepEngineFallback(`a ${code.rep} where a ${rep} is`);
};

const runAll = (runs: Run[], locals: Slot[]) => {
  const values: Slot[] = [];
  for (let index = 0; index < runs.length; index++) values.push(runs[index](locals));
  return values;
};

const runNatives = (runs: Run[], locals: Slot[]) => {
  const values: NativeValue[] = [];
  for (let index = 0; index < runs.length; index++) values.push(toNative(runs[index](locals)));
  return values;
};

const callWith = (run: (...args: Slot[]) => Slot, runs: Run[]): Run => {
  switch (runs.length) {
    case 1: {
      const first = runs[0];
      return (locals) => run(first(locals));
    }
    case 2: {
      const first = runs[0];
      const second = runs[1];
      return (locals) => run(first(locals), second(locals));
    }
    case 3: {
      const first = runs[0];
      const second = runs[1];
      const third = runs[2];
      return (locals) => run(first(locals), second(locals), third(locals));
    }
    case 4: {
      const first = runs[0];
      const second = runs[1];
      const third = runs[2];
      const fourth = runs[3];
      return (locals) => run(first(locals), second(locals), third(locals), fourth(locals));
    }
    case 5: {
      const first = runs[0];
      const second = runs[1];
      const third = runs[2];
      const fourth = runs[3];
      const fifth = runs[4];
      return (locals) =>
        run(first(locals), second(locals), third(locals), fourth(locals), fifth(locals));
    }
    default:
      return (locals) => run(...runAll(runs, locals));
  }
};

const compileLocal = (
  unit: Unit,
  scope: Map<string, Local>,
  name: string,
  isValueOnly = false,
): Code => {
  const local = scope.get(name);
  if (local === undefined) throw new TlaStepEngineFallback(`the local ${name}`);
  const slot = local.slot;
  if (local.rep === "state") {
    if (local.version !== unit.version) throw new TlaStepEngineFallback("a stale state");
    return { rep: "state", run: () => STATE };
  }
  if (local.rep === "result") {
    if (local.version !== unit.version && !isValueOnly) {
      throw new TlaStepEngineFallback("a stale result");
    }
    return {
      rep: "result",
      run: (locals) => {
        const result = locals[slot];
        if (result === ABRUPT) registers.nativeHeap.completion = toCompletion(locals[slot + 1]);
        return result;
      },
    };
  }
  return { rep: local.rep, run: (locals) => locals[slot] };
};

const compileCompletion = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): ((locals: Slot[]) => NCompletion) => {
  if (expression.kind === "FieldAccess" && expression.field === "c" && isLocal(expression.record)) {
    const local = scope.get(getLocalName(expression.record));
    if (local?.rep !== "result") throw new TlaStepEngineFallback("a completion of another rep");
    const slot = local.slot;
    return (locals) => getResultCompletion(locals, slot);
  }
  if (expression.kind === "Apply") {
    const name = getShortName(expression.operator);
    if (name === "Completion" && expression.args.length === 3) {
      const type = compileExpression(unit, scope, expression.args[0]);
      const value = convert(compileExpression(unit, scope, expression.args[1]), "n");
      const target = convert(compileExpression(unit, scope, expression.args[2]), "raw");
      const typeRun = convert(type, "raw");
      return (locals) =>
        new NCompletion(
          getString(typeRun(locals)),
          toNative(value(locals)),
          toValue(target(locals)),
        );
    }
    if (name === "UpdateEmpty" && expression.args.length === 2) {
      const completion = compileCompletion(unit, scope, expression.args[0]);
      const value = convert(compileExpression(unit, scope, expression.args[1]), "n");
      return (locals) => {
        const found = completion(locals);
        return found.value !== EMPTY
          ? found
          : new NCompletion(found.type, toNative(value(locals)), found.target);
      };
    }
  }
  throw new TlaStepEngineFallback("a completion of another form");
};

export const loopContinues = (completion: NCompletion, labels: Value) => {
  if (completion.type === "normal") return true;
  if (completion.type !== "continue") return false;
  if (isEmptyModel(completion.target)) return true;
  if (typeof labels !== "object" || labels.kind !== "Set") {
    throw new TlaStepEngineFallback("labels that aren't a set");
  }
  return labels.elements.some((label) => valuesEqual(label, completion.target));
};

const compileTruth = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): ((locals: Slot[]) => boolean) => {
  if (expression.kind === "And" || expression.kind === "Or") {
    const operands = expression.operands.map((operand) => compileTruth(unit, scope, operand));
    const isAnd = expression.kind === "And";
    return (locals) => {
      for (let index = 0; index < operands.length; index++) {
        if (operands[index](locals) !== isAnd) return !isAnd;
      }
      return isAnd;
    };
  }
  if (
    (expression.kind === "Exists" || expression.kind === "Forall") &&
    expression.bounds.length === 1 &&
    expression.bounds[0].pattern.kind === "Name"
  ) {
    const set = compileExpression(unit, scope, expression.bounds[0].set);
    const elements = set.constant?.value;
    if (typeof elements !== "object" || elements.kind !== "Set") {
      throw new TlaStepEngineFallback("a quantifier over another set");
    }
    const slot = unit.slotCount++;
    const inner = new Map(scope);
    inner.set(expression.bounds[0].pattern.name, { slot, rep: "raw", version: unit.version });
    const body = compileTruth(unit, inner, expression.body);
    const isExists = expression.kind === "Exists";
    const values = elements.elements;
    return (locals) => {
      for (let index = 0; index < values.length; index++) {
        locals[slot] = values[index];
        if (body(locals) === isExists) return isExists;
      }
      return !isExists;
    };
  }
  if (expression.kind === "Identifier" && !isLocal(expression)) {
    if (expression.name === "TRUE") return () => true;
    if (expression.name === "FALSE") return () => false;
  }
  if (expression.kind === "Apply" && !isLocal(expression)) {
    const name = getShortName(expression.operator) || expression.operator;
    const args = expression.args;
    if (name === "~" && args.length === 1) {
      const operand = compileTruth(unit, scope, args[0]);
      return (locals) => !operand(locals);
    }
    if (name === "IsAbrupt" && args.length === 1) {
      const result = compileExpression(unit, scope, args[0]);
      if (result.rep !== "result") throw new TlaStepEngineFallback("IsAbrupt of another rep");
      const run = result.run;
      return (locals) => run(locals) === ABRUPT;
    }
    if (name === "IsSuspended" && args.length === 1) {
      compileExpression(unit, scope, args[0]);
      return () => false;
    }
    if ((name === "=" || name === "#") && args.length === 2) {
      const isEqual = name === "=";
      const left = compileEquand(unit, scope, args[0]);
      const right = compileEquand(unit, scope, args[1]);
      return (locals) => {
        const leftValue = left(locals);
        const rightValue = right(locals);
        const isSame =
          leftValue === rightValue ||
          (typeof leftValue === "object" &&
            typeof rightValue === "object" &&
            !(leftValue instanceof NObj) &&
            valuesEqual(toTla(toNative(leftValue)), toTla(toNative(rightValue))));
        return isSame === isEqual;
      };
    }
  }
  const code = compileExpression(unit, scope, expression);
  const run = convert(code, "raw");
  return (locals) => {
    const value = run(locals);
    if (typeof value !== "boolean")
      throw new TlaStepEngineFallback("a condition that isn't a boolean");
    return value;
  };
};

const compileEquand = (unit: Unit, scope: Map<string, Local>, expression: Expression): Run => {
  if (
    expression.kind === "FieldAccess" &&
    expression.field === "type" &&
    expression.record.kind === "FieldAccess" &&
    expression.record.field === "c"
  ) {
    const completion = compileCompletion(unit, scope, expression.record);
    return (locals) => completion(locals).type;
  }
  if (expression.kind === "FieldAccess" && expression.field === "type") {
    const record = convert(compileExpression(unit, scope, expression.record), "n");
    return (locals) => getType(toNative(record(locals)));
  }
  const code = compileExpression(unit, scope, expression);
  if (code.rep === "raw") {
    if (code.constant !== undefined) {
      const value = code.constant.value;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return () => value;
      }
      const native = toNativeConstant(value);
      return () => native;
    }
    const run = code.run;
    return (locals) => {
      const value = toValue(run(locals));
      return typeof value === "object" ? fromTla(value) : value;
    };
  }
  const run = convert(code, "n");
  return (locals) => {
    const value = run(locals);
    return value instanceof Raw ? value.value : value;
  };
};

const compileExpression = (unit: Unit, scope: Map<string, Local>, expression: Expression): Code => {
  switch (expression.kind) {
    case "Number":
    case "String":
      return raw(expression.value);
    case "Identifier":
      if (isLocal(expression)) return compileLocal(unit, scope, expression.name);
      if (expression.name === "TRUE") return raw(true);
      if (expression.name === "FALSE") return raw(false);
      return raw(getGlobalValue(unit.program, expression));
    case "Let":
      return compileLet(unit, scope, expression);
    case "If":
      return compileIf(unit, scope, expression);
    case "Tuple": {
      const codes = expression.elements.map((element) => compileExpression(unit, scope, element));
      if (codes.every((code) => code.constant !== undefined)) {
        return raw(evaluate(expression, { ...unit.program.context, scope: undefined }));
      }
      const runs = codes.map((code) => convert(code, "n"));
      return { rep: "n", run: (locals) => runNatives(runs, locals) };
    }
    case "Record": {
      if (
        !JSON.stringify(expression).includes('"Local"') &&
        !JSON.stringify(expression).includes('"ExceptAt"')
      ) {
        return raw(evaluate(expression, { ...unit.program.context, scope: undefined }));
      }
      const names = expression.fields.map((field) => field.name);
      const runs = expression.fields.map((field) =>
        convert(compileExpression(unit, scope, field.value), "raw"),
      );
      return {
        rep: "raw",
        run: (locals) =>
          createRecord(names.map((name, index) => [name, toValue(runs[index](locals))])),
      };
    }
    case "FunctionApplication": {
      if (expression.args.length !== 1) throw new TlaStepEngineFallback("a function of a tuple");
      const target = convert(compileExpression(unit, scope, expression.function), "raw");
      const argument = convert(compileExpression(unit, scope, expression.args[0]), "raw");
      return {
        rep: "raw",
        run: (locals) => applyFunction(toValue(target(locals)), toValue(argument(locals))),
      };
    }
    case "ExceptAt": {
      const slot = unit.exceptAt;
      if (slot === undefined) throw new TlaStepEngineFallback("an @ outside an EXCEPT");
      return { rep: "raw", run: (locals) => locals[slot] };
    }
    case "SetEnumeration":
      if (JSON.stringify(expression).includes('"Local"')) {
        throw new TlaStepEngineFallback(`a ${expression.kind} of locals`);
      }
      return raw(evaluate(expression, { ...unit.program.context, scope: undefined }));
    case "FieldAccess":
      return compileFieldAccess(unit, scope, expression);
    case "Except":
      return compileExcept(unit, scope, expression);
    case "Apply":
      if (isLocal(expression)) throw new TlaStepEngineFallback("a LET operator");
      return compileApply(unit, scope, expression);
    default:
      throw new TlaStepEngineFallback(`a ${expression.kind} expression`);
  }
};

const compileLet = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Let" },
): Code => {
  const inner = new Map(scope);
  const steps: Run[] = [];
  for (const definition of expression.definitions) {
    if (definition.kind !== "Operator" || definition.params.length > 0) {
      throw new TlaStepEngineFallback("a LET operator");
    }
    const code = compileExpression(unit, inner, definition.body);
    const slot = unit.slotCount++;
    const run = code.run;
    if (code.rep === "result") {
      unit.slotCount++;
      steps.push((locals) => {
        const result = run(locals);
        locals[slot] = result;
        if (result === ABRUPT) locals[slot + 1] = registers.nativeHeap.completion;
        return undefined;
      });
    } else {
      steps.push((locals) => {
        locals[slot] = run(locals);
        return undefined;
      });
    }
    const isCarrying = code.rep === "state" || code.rep === "result" || code.rep === "record";
    inner.set(definition.name, {
      slot,
      rep: code.rep,
      version: isCarrying ? nextVersion(unit) : unit.version,
    });
  }
  const body = compileExpression(unit, inner, expression.body);
  const bodyRun = body.run;
  if (steps.length === 1) {
    const step = steps[0];
    return {
      rep: body.rep,
      run: (locals) => {
        step(locals);
        return bodyRun(locals);
      },
    };
  }
  return {
    rep: body.rep,
    run: (locals) => {
      for (let index = 0; index < steps.length; index++) steps[index](locals);
      return bodyRun(locals);
    },
  };
};

const joinBranches = (left: Code, right: Code): [Rep, Run, Run] => {
  if (left.rep === right.rep) return [left.rep, left.run, right.run];
  if ((left.rep === "n" || left.rep === "raw") && (right.rep === "n" || right.rep === "raw")) {
    return ["n", convert(left, "n"), convert(right, "n")];
  }
  throw new TlaStepEngineFallback(`branches of reps ${left.rep} and ${right.rep}`);
};

const compileIf = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "If" },
): Code => {
  const condition = expression.condition;
  if (
    condition.kind === "Apply" &&
    getShortName(condition.operator) === "IsAbrupt" &&
    isLocal(condition.args[0]) &&
    isLocal(expression.consequent) &&
    getLocalName(condition.args[0]) === getLocalName(expression.consequent)
  ) {
    const result = compileLocal(unit, scope, getLocalName(expression.consequent));
    if (result.rep !== "result") throw new TlaStepEngineFallback("IsAbrupt of another rep");
    const rest = compileExpression(unit, scope, expression.alternative);
    if (rest.rep !== "result") throw new TlaStepEngineFallback("a tail of another rep");
    const run = result.run;
    const restRun = rest.run;
    return {
      rep: "result",
      run: (locals) => (run(locals) === ABRUPT ? ABRUPT : restRun(locals)),
    };
  }
  if (
    condition.kind === "Apply" &&
    condition.operator === "#" &&
    condition.args[0].kind === "Apply" &&
    condition.args[0].operator === "IterationEnd@ESRuntime" &&
    isLocal(condition.args[0].args[0])
  ) {
    const end = condition.args[0];
    const name = getLocalName(end.args[0]);
    const local = scope.get(name);
    if (compileLocal(unit, scope, name).rep !== "result" || local === undefined) {
      throw new TlaStepEngineFallback("an iteration of another rep");
    }
    const slot = local.slot;
    const labels = convert(compileExpression(unit, scope, end.args[1]), "raw");
    const value = convert(compileExpression(unit, scope, end.args[2]), "n");
    const rest = compileExpression(unit, scope, expression.alternative);
    if (rest.rep !== "result") throw new TlaStepEngineFallback("a loop of another rep");
    const restRun = rest.run;
    return {
      rep: "result",
      run: (locals) => {
        const completion = getResultCompletion(locals, slot);
        if (loopContinues(completion, toValue(labels(locals)))) return restRun(locals);
        return abrupt(
          completion.value === EMPTY
            ? new NCompletion(completion.type, toNative(value(locals)), completion.target)
            : completion,
        );
      },
    };
  }
  const test = compileTruth(unit, scope, condition);
  const version = unit.version;
  const consequent = compileExpression(unit, scope, expression.consequent);
  const after = unit.version;
  unit.version = version;
  const alternative = compileExpression(unit, scope, expression.alternative);
  if (after !== version || unit.version !== version) nextVersion(unit);
  const joined = joinBranches(consequent, alternative);
  const yes = joined[1];
  const otherwise = joined[2];
  return { rep: joined[0], run: (locals) => (test(locals) ? yes(locals) : otherwise(locals)) };
};

const compileFieldAccess = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "FieldAccess" },
): Code => {
  const field = expression.field;
  const inner = expression.record;
  if (
    inner.kind === "Apply" &&
    ((inner.operator === "O@ESRuntime" && field === "proto") || inner.operator === "E@ESRuntime")
  ) {
    const state = inner.args[0];
    if (
      !isLocal(state) &&
      !(state.kind === "FieldAccess" && state.field === "s" && isLocal(state.record))
    ) {
      throw new TlaStepEngineFallback("a heap record of another state");
    }
    convert(compileExpression(unit, scope, state), "state");
    if (inner.operator === "O@ESRuntime") {
      const target = convert(compileExpression(unit, scope, inner.args[1]), "n");
      return {
        rep: "n",
        run: (locals) => registers.nativeHeap.getProto(toObject(target(locals)).id),
      };
    }
    const environment = convert(compileExpression(unit, scope, inner.args[1]), "raw");
    return {
      rep: RAW_FIELDS.has(field) ? "raw" : "n",
      run: RAW_FIELDS.has(field)
        ? (locals) =>
            registers.nativeHeap.getEnvironmentField(getNumber(environment(locals)), field)
        : (locals) =>
            fromTla(
              registers.nativeHeap.getEnvironmentField(getNumber(environment(locals)), field),
            ),
    };
  }
  const record = compileExpression(unit, scope, inner);
  const run = record.run;
  if (record.rep === "result" || record.rep === "record") {
    if (field === "s") return { rep: "state", run: convert(record, "state") };
    if (record.rep === "record") {
      return {
        rep: "n",
        run: (locals) => {
          const made = run(locals);
          const found = made instanceof NRecord ? made.fields[field] : undefined;
          if (found === undefined) throw new TlaStepEngineFallback(`a record without ${field}`);
          return found;
        },
      };
    }
    throw new TlaStepEngineFallback(`a result's ${field}`);
  }
  if (record.rep === "state") {
    if (field === "objs" || field === "envs" || field === "frame" || field === "callers") {
      throw new TlaStepEngineFallback(`a state's ${field}`);
    }
    return {
      rep: "raw",
      run: (locals) => {
        run(locals);
        return registers.nativeHeap.getField(field);
      },
    };
  }
  if (record.constant !== undefined) return raw(getFieldOf(record.constant.value, field));
  const isRaw = RAW_FIELDS.has(field);
  return {
    rep: isRaw ? "raw" : "n",
    run: (locals) => {
      const value = run(locals);
      if (value instanceof NCtx) {
        switch (field) {
          case "lex":
            return value.lex;
          case "var":
            return value.var;
          case "priv":
            return value.priv;
          case "fn":
            return value.func;
          default:
            return value.gen;
        }
      }
      if (value instanceof NCallee) return field === "f" ? value.func : value.this;
      if (value instanceof NRef) {
        if (field === "base") return value.base;
        if (field === "name") return value.name;
        throw new TlaStepEngineFallback(`a reference's ${field}`);
      }
      const found = getFieldOf(toTla(toNative(value)), field);
      return isRaw ? found : fromTla(found);
    },
  };
};

const compileExcept = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Except" },
): Code => {
  const updates = expression.updates;
  const base = compileExpression(unit, scope, expression.function);
  const update = updates[0];
  const path = update.path.map((step) => (step.kind === "Field" ? step.name : "[]"));
  if (base.rep === "state" && updates.length === 1) {
    const baseRun = base.run;
    if (path.length === 1 && path[0] === "frame") {
      const value = update.value;
      if (value.kind !== "Tuple") throw new TlaStepEngineFallback("a frame of another form");
      const runs = value.elements.map((element) =>
        convert(compileExpression(unit, scope, element), "n"),
      );
      return {
        rep: "state",
        run: (locals) => {
          baseRun(locals);
          const heap = registers.nativeHeap;
          heap.frame = runNatives(runs, locals);
          heap.frameTla = undefined;
          return STATE;
        },
      };
    }
    if (path.length === 2 && path[0] === "frame") {
      const step = update.path[1];
      if (step.kind !== "Index" || step.args.length !== 1)
        throw new TlaStepEngineFallback("a frame index");
      const index = convert(compileExpression(unit, scope, step.args[0]), "raw");
      const value = convert(compileExpression(unit, scope, update.value), "n");
      return {
        rep: "state",
        run: (locals) => {
          baseRun(locals);
          const heap = registers.nativeHeap;
          const frame = heap.getFrame();
          const slot = getNumber(index(locals)) - 1;
          const written = toNative(value(locals));
          if (slot >= 0 && slot < frame.length) frame[slot] = written;
          heap.frameTla = undefined;
          return STATE;
        },
      };
    }
    if (path.length === 1 && path[0] === "written") {
      const value = convert(compileExpression(unit, scope, update.value), "raw");
      return {
        rep: "state",
        run: (locals) => {
          baseRun(locals);
          registers.nativeHeap.isWritten = value(locals) === true;
          return STATE;
        },
      };
    }
  }
  if (
    base.rep === "result" &&
    updates.length === 1 &&
    path.length === 2 &&
    path[0] === "s" &&
    path[1] === "frame" &&
    update.value.kind === "FieldAccess" &&
    update.value.field === "frame" &&
    isLocal(update.value.record) &&
    scope.get(getLocalName(update.value.record))?.isEntryState === true
  ) {
    unit.entryFrameSlot ??= unit.slotCount++;
    const slot = unit.entryFrameSlot;
    const baseRun = base.run;
    return {
      rep: "result",
      run: (locals) => {
        const result = baseRun(locals);
        const heap = registers.nativeHeap;
        const saved = locals[slot];
        if (!(saved instanceof NSavedFrame)) throw new TlaStepEngineFallback("an unsaved frame");
        heap.frame = saved.frame;
        heap.frameTla = saved.frameTla;
        return result;
      },
    };
  }
  if (
    (base.rep === "raw" || base.rep === "n") &&
    updates.some((inner) =>
      inner.path.some(
        (step) => step.kind !== "Field" || !["lex", "var", "priv"].includes(step.name),
      ),
    )
  ) {
    if (updates.some((inner) => inner.path.some((step) => step.kind !== "Field"))) {
      throw new TlaStepEngineFallback("an EXCEPT of another path");
    }
    const baseRun = convert(base, "raw");
    const slot = unit.slotCount++;
    const steps = updates.map((inner) => {
      const saved = unit.exceptAt;
      unit.exceptAt = slot;
      const value = convert(compileExpression(unit, scope, inner.value), "raw");
      unit.exceptAt = saved;
      return {
        path: inner.path.map((step) => (step.kind === "Field" ? step.name : "")),
        value,
      };
    });
    return {
      rep: "raw",
      run: (locals) => {
        let record = toValue(baseRun(locals));
        for (const step of steps) {
          record = updateFunction(record, step.path, 0, (old) => {
            locals[slot] = old;
            return toValue(step.value(locals));
          });
        }
        return record;
      },
    };
  }
  if (base.rep === "n" || base.rep === "raw") {
    const baseRun = convert(base, "n");
    const fields = updates.map((inner) => {
      if (inner.path.length !== 1 || inner.path[0].kind !== "Field") {
        throw new TlaStepEngineFallback("an EXCEPT of another path");
      }
      const name = inner.path[0].name;
      if (name !== "lex" && name !== "var" && name !== "priv") {
        throw new TlaStepEngineFallback(`an EXCEPT of ${name}`);
      }
      return { name, run: convert(compileExpression(unit, scope, inner.value), "raw") };
    });
    return {
      rep: "n",
      run: (locals) => {
        const context = baseRun(locals);
        if (!(context instanceof NCtx))
          throw new TlaStepEngineFallback("an EXCEPT of another record");
        let lex = context.lex;
        let varEnv = context.var;
        let priv = context.priv;
        for (const field of fields) {
          if (field.name === "lex") lex = getNumber(field.run(locals));
          else if (field.name === "var") varEnv = getNumber(field.run(locals));
          else priv = toValue(field.run(locals));
        }
        return new NCtx(lex, varEnv, priv, context.func, context.gen);
      },
    };
  }
  throw new TlaStepEngineFallback("an EXCEPT of another form");
};

const compileApply = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Apply" },
): Code => {
  const key = expression.operator;
  const name = getShortName(key);
  const args = expression.args;
  const compileArg = (index: number) => compileExpression(unit, scope, args[index]);
  switch (key.endsWith("@ESRuntime") ? name : "") {
    case "Ok": {
      const run = convert(compileArg(0), "state");
      const value = convert(compileArg(1), "n");
      nextVersion(unit);
      return {
        rep: "result",
        run: (locals) => {
          run(locals);
          return value(locals);
        },
      };
    }
    case "Abrupt": {
      const state = convert(compileArg(0), "state");
      const completion = compileCompletion(unit, scope, args[1]);
      nextVersion(unit);
      return {
        rep: "result",
        run: (locals) => {
          state(locals);
          return abrupt(completion(locals));
        },
      };
    }
    case "Val": {
      const result = isLocal(args[0])
        ? compileLocal(unit, scope, getLocalName(args[0]), true)
        : compileArg(0);
      if (result.rep !== "result") throw new TlaStepEngineFallback("Val of another rep");
      const run = result.run;
      return {
        rep: "n",
        run: (locals) => {
          const value = run(locals);
          return value === ABRUPT ? registers.nativeHeap.completion.value : value;
        },
      };
    }
    case "StatementResult": {
      const result = compileArg(0);
      if (result.rep !== "result") throw new TlaStepEngineFallback("a statement of another rep");
      const last = convert(compileArg(1), "n");
      const run = result.run;
      nextVersion(unit);
      return {
        rep: "result",
        run: (locals) => {
          const value = run(locals);
          if (value === ABRUPT) {
            const completion = registers.nativeHeap.completion;
            return completion.value === EMPTY
              ? abrupt(new NCompletion(completion.type, toNative(last(locals)), completion.target))
              : ABRUPT;
          }
          return value === EMPTY ? last(locals) : value;
        },
      };
    }
    case "NextIterationValue": {
      const completion = compileCompletion(unit, scope, args[0]);
      const value = convert(compileArg(1), "n");
      return {
        rep: "n",
        run: (locals) => {
          const found = completion(locals).value;
          return found === EMPTY ? value(locals) : found;
        },
      };
    }
    case "Str": {
      const units = compileArg(0);
      if (units.constant !== undefined) {
        const text = unitsToString(units.constant.value);
        return { rep: "n", run: () => text };
      }
      const run = convert(units, "units");
      return { rep: "n", run };
    }
    case "LocalReference":
      if (args.every((argument) => argument.kind !== "Identifier" || !isLocal(argument))) {
        const values = args.map((_arg, index) => compileArg(index).constant?.value);
        if (values.every((value) => value !== undefined)) {
          const reference = new NRef(
            new NLocalBase(getNumber(values[0]), values[1] === true),
            unitsToString(values[2]),
            values[3] === true,
            EMPTY,
          );
          return { rep: "n", run: () => reference };
        }
      }
      break;
    case "LocalValue": {
      if (args[1].kind !== "Number") break;
      const state = convert(compileArg(0), "state");
      const index = getNumber(compileArg(1).constant?.value) - 1;
      const nameValue = convert(compileArg(2), "raw");
      const program = unit.program;
      nextVersion(unit);
      return {
        rep: "result",
        run: (locals) => {
          state(locals);
          const found = registers.nativeHeap.getFrame()[index];
          return found === EMPTY
            ? cross(program, key, ["state", "raw", "raw"], "result", [
                STATE,
                index + 1,
                nameValue(locals),
              ])
            : found;
        },
      };
    }
    case "Arg": {
      const list = convert(compileArg(0), "n");
      const index = convert(compileArg(1), "raw");
      return {
        rep: "n",
        run: (locals) => {
          const values = list(locals);
          if (!Array.isArray(values))
            throw new TlaStepEngineFallback("arguments that aren't a list");
          const position = getNumber(index(locals)) - 1;
          return position < values.length ? values[position] : undefined;
        },
      };
    }
    case "Intrinsic": {
      const state = convert(compileArg(0), "state");
      const intrinsic = convert(compileArg(1), "raw");
      return {
        rep: "n",
        run: (locals) => {
          state(locals);
          const heap = registers.nativeHeap;
          const realm = heap.getField("realm");
          const id =
            typeof realm === "object" && realm.kind === "Function"
              ? getField(realm, getString(intrinsic(locals)))
              : undefined;
          return heap.getRef(getNumber(id));
        },
      };
    }
    default:
  }
  const port = unit.natives.ports.get(name);
  if (port !== undefined && key.endsWith("@ESRuntime")) {
    if (port.params.length !== args.length) throw new TlaStepEngineFallback(`${name}'s arity`);
    const runs = port.params.map((rep, index) => convert(compileArg(index), rep));
    if (port.ret === "state" || port.ret === "result" || port.ret === "record") nextVersion(unit);
    return { rep: port.ret, run: callWith(port.run, runs) };
  }
  const definition = getTlaDefinition(unit.program, key);
  if (key.endsWith("@ProgramCode") && definition?.kind === "Operator") {
    const fragment = getFragment(unit.natives, key);
    if (fragment !== null) return compileFragmentCall(unit, scope, args, fragment);
  }
  return compileCrossing(unit, scope, expression);
};

const compileFragmentCall = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  fragment: Fragment,
): Code => {
  const runs = args.map((argument, index) =>
    convert(compileExpression(unit, scope, argument), index === 0 ? "state" : "n"),
  );
  if (fragment.rep === "state" || fragment.rep === "result" || fragment.rep === "record") {
    nextVersion(unit);
  }
  return {
    rep: fragment.rep,
    run: (locals) => {
      // eslint-disable-next-line unicorn/no-new-array
      const inner = new Array<Slot>(fragment.slotCount);
      for (let index = 0; index < runs.length; index++) inner[index] = runs[index](locals);
      return fragment.run(inner);
    },
  };
};

const compileCrossing = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Apply" },
): Code => {
  const key = expression.operator;
  const codes = expression.args.map((argument) => compileExpression(unit, scope, argument));
  const reps = codes.map((code): Rep => (code.rep === "units" ? "raw" : code.rep));
  if (reps.includes("record")) throw new TlaStepEngineFallback(`a record passed to ${key}`);
  const kind = inferKind(
    unit.program,
    key,
    reps.map((rep) => KIND_OF[rep]),
  );
  if (kind === undefined) throw new TlaStepEngineFallback(`${key} of an unknown kind`);
  const result = REP_OF[kind];
  const runs = codes.map((code) => code.run);
  const program = unit.program;
  if (result !== "n") nextVersion(unit);
  const isPure = !reps.includes("state") && !reps.includes("result") && result === "n";
  return {
    rep: isPure ? "raw" : result,
    run: isPure
      ? (locals) =>
          callTla(
            program,
            key,
            runAll(runs, locals).map((value, index) =>
              reps[index] === "n" ? toTla(toNative(value)) : toValue(value),
            ),
          )
      : (locals) => cross(program, key, reps, result, runAll(runs, locals)),
  };
};

export const getFragment = (natives: NativePorts, key: string): Fragment | null => {
  const found = natives.fragments.get(key);
  if (found !== undefined) return found;
  const definition = getTlaDefinition(natives.program, key);
  if (definition?.kind !== "Operator") return null;
  const placeholder: Fragment = { rep: "result", slotCount: 0, arity: 0, run: () => ABRUPT };
  natives.fragments.set(key, placeholder);
  let compiled: Fragment | null = null;
  try {
    compiled = compileFragment(natives, definition);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${key}: ${error.message}`);
  }
  if (
    compiled !== null &&
    compiled.rep !== "result" &&
    JSON.stringify(definition.body).includes(`"${key}"`)
  ) {
    compiled = null;
  }
  if (compiled === null) {
    natives.fragments.set(key, null);
    return null;
  }
  placeholder.rep = compiled.rep;
  placeholder.slotCount = compiled.slotCount;
  placeholder.arity = compiled.arity;
  placeholder.run = compiled.run;
  natives.fragments.set(key, placeholder);
  return placeholder;
};

const compileFragment = (
  natives: NativePorts,
  definition: Definition & { kind: "Operator" },
): Fragment => {
  const unit: Unit = {
    program: natives.program,
    natives,
    slotCount: definition.params.length,
    version: 0,
    versions: 0,
    entryFrameSlot: undefined,
  };
  const scope = new Map<string, Local>();
  for (let index = 0; index < definition.params.length; index++) {
    const param = definition.params[index];
    if (param.arity > 0) throw new TlaStepEngineFallback("an operator parameter");
    scope.set(param.name, {
      slot: index,
      rep: index === 0 ? "state" : "n",
      version: 0,
      isEntryState: index === 0,
    });
  }
  if (definition.params[0]?.name !== "s") throw new TlaStepEngineFallback("a fragment of no state");
  const body = compileExpression(unit, scope, definition.body);
  const run = body.run;
  const frameSlot = unit.entryFrameSlot;
  return {
    rep: body.rep === "raw" ? "n" : body.rep,
    slotCount: unit.slotCount,
    arity: definition.params.length,
    run:
      frameSlot === undefined && body.rep !== "raw"
        ? run
        : (locals) => {
            if (frameSlot !== undefined) {
              const heap = registers.nativeHeap;
              heap.getFrame();
              locals[frameSlot] = new NSavedFrame(heap.frame, heap.frameTla);
            }
            const out = run(locals);
            return body.rep === "raw" ? fromTla(toValue(out)) : out;
          },
  };
};

export const getCode = (natives: NativePorts, id: number) =>
  getDispatched(natives, natives.calls, "ProgramCallCode@ProgramCode", [0, 0, 0, 0, id], id);

export const getHookFragment = (natives: NativePorts, hook: string, args: Value[], id: number) =>
  getDispatched(
    natives,
    hook === "ProgramRunBody@ProgramCode" ? natives.bodies : natives.declarations,
    hook,
    args,
    id,
  );

export const runFragment = (fragment: Fragment, args: NativeValue[]) => {
  // eslint-disable-next-line unicorn/no-new-array
  const locals = new Array<Slot>(fragment.slotCount);
  locals[0] = STATE;
  for (let index = 1; index < fragment.arity; index++) locals[index] = args[index - 1];
  return fragment.run(locals);
};

export const runInstantiate = (natives: NativePorts, context: NativeValue, id: number) => {
  const fragment = getDispatched(
    natives,
    natives.instantiations,
    "ProgramInstantiateCode@ProgramCode",
    [0, 0, id],
    id,
  );
  if (fragment === null) {
    return crossResult(
      natives.program,
      "ProgramInstantiateCode@ProgramCode",
      ["state", "n", "raw"],
      [STATE, context, id],
    );
  }
  // eslint-disable-next-line unicorn/no-new-array
  const locals = new Array<Slot>(fragment.slotCount);
  locals[0] = STATE;
  locals[1] = context;
  locals[2] = id;
  return toResult(fragment.run(locals));
};

export const runCode = (
  natives: NativePorts,
  id: number,
  func: NativeValue,
  context: NativeValue,
  args: NativeValue[],
) => {
  const fragment = getCode(natives, id);
  if (fragment === null) {
    return crossResult(
      natives.program,
      "ProgramCallCode@ProgramCode",
      ["state", "n", "n", "n", "raw"],
      [STATE, func, context, args, id],
    );
  }
  // eslint-disable-next-line unicorn/no-new-array
  const locals = new Array<Slot>(fragment.slotCount);
  locals[0] = STATE;
  locals[1] = func;
  locals[2] = context;
  locals[3] = args;
  return toResult(fragment.run(locals));
};

export const toResultTla = (state: Value, result: Slot): Value =>
  toResultRecord(state, getCompletion(result));

export const runLoop = (
  natives: NativePorts,
  initialContext: NativeValue,
  loop: Value,
  start: NativeValue,
): NativeValue | typeof ABRUPT => {
  const fragment = getDispatched(
    natives,
    natives.iterations,
    "ProgramLoopIteration@ProgramCode",
    [0, 0, loop, 0],
    getNumber(getField(loop, "id")),
  );
  const loopValue = fromTla(loop);
  let context = initialContext;
  let value = start;
  for (;;) {
    let result: NativeValue | typeof ABRUPT;
    if (fragment === null) {
      result = crossResult(
        natives.program,
        "ProgramLoopIteration@ProgramCode",
        ["state", "n", "raw", "n"],
        [STATE, context, loop, value],
      );
    } else {
      // eslint-disable-next-line unicorn/no-new-array
      const locals = new Array<Slot>(fragment.slotCount);
      locals[0] = STATE;
      locals[1] = context;
      locals[2] = loopValue;
      locals[3] = value;
      result = toResult(fragment.run(locals));
    }
    if (result !== ABRUPT) return result;
    const completion = registers.nativeHeap.completion;
    if (completion.type !== "iterate") return ABRUPT;
    context = completion.ctx;
    value = completion.value;
  }
};
