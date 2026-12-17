import { getChildren, type Definition, type Expression } from "../ast";
import { getIntegerTuple } from "../codegen";
import { bindValue, evaluate, type Scope } from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import { CODE_KINDS, getLazyStoredBody, type StoredCodeView } from "../lazy-body";
import {
  applyFunction,
  createRecord,
  createTuple,
  getFunctionClass,
  getSequenceElements,
  isElementOf,
  updateFunction,
  valuesEqual,
  type FunctionValue,
  type Value,
} from "../values";
import {
  callTla,
  getGlobalValue,
  getShortName,
  getTlaDefinition,
  inferKind,
  isStop,
  type Program,
} from "./program";
import { addCount, counts, registers, STATE, type Kind } from "./engine";
import {
  createField,
  FIELDS,
  getField,
  getFieldOf,
  getList,
  getNumber,
  getString,
  lookup,
  type Field,
} from "./heap";
import {
  dataDesc,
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
  numberFromTla,
  Raw,
  toRaw,
  toTla,
  unitsToNames,
  unitsToString,
  type NativeValue,
} from "./native-values";

export type Rep = "n" | "raw" | "units" | "names" | "state" | "result" | "record" | "iterated";

export const ABRUPT: unique symbol = Symbol("abrupt");

export class NIterated {
  readonly value: NativeValue;
  readonly completion: NCompletion | undefined;
  readonly it: Value;

  constructor(value: NativeValue, completion: NCompletion | undefined, iteratorRecord: Value) {
    this.value = value;
    this.completion = completion;
    this.it = iteratorRecord;
  }
}

export type Slot =
  | NativeValue
  | NCompletion
  | NRecord
  | NIterated
  | NSavedFrame
  | typeof ABRUPT
  | typeof STATE;

type Run = (locals: Slot[]) => Slot;

export const toNative = (slot: Slot): NativeValue => {
  if (typeof slot !== "object") {
    if (slot === ABRUPT || slot === STATE) {
      throw new TlaStepEngineFallback("a value of another rep");
    }
    return slot;
  }
  if (slot === null) return null;
  if (
    slot instanceof NCompletion ||
    slot instanceof NRecord ||
    slot instanceof NIterated ||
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

const toResult = (slot: Slot): NativeValue | typeof ABRUPT =>
  slot === ABRUPT ? ABRUPT : toNative(slot);

const toCompletion = (slot: Slot): NCompletion => {
  if (!(slot instanceof NCompletion)) throw new TlaStepEngineFallback("a completion");
  return slot;
};

const getIterated = (slot: Slot): NIterated => {
  if (!(slot instanceof NIterated)) throw new TlaStepEngineFallback("an iterated result");
  return slot;
};

const getResultCompletion = (locals: Slot[], slot: number) =>
  locals[slot] === ABRUPT
    ? toCompletion(locals[slot + 1])
    : new NCompletion("normal", toNative(locals[slot]), registers.constants.empty);

interface Code {
  rep: Rep;
  js: string;
  constant?: Value;
}

interface Local {
  slot: number;
  rep: Rep;
  version: number;
  isEntryState?: boolean;
}

interface Unit {
  exceptAt?: number;
  natives: NativePorts;
  slotCount: number;
  version: number;
  versions: number;
  entryFrameSlot: number | undefined;
  references: unknown[];
  refIds: Map<unknown, string>;
  functions: string[];
  isCrossing: boolean;
  inlined: number;
  branchDepth: number;
}

export interface Fragment {
  rep: Rep;
  slotCount: number;
  arity: number;
  isCrossing: boolean;
  run: Run;
}

interface RepSlots {
  n: NativeValue;
  raw: Value;
  units: string;
  names: string[];
  state: typeof STATE;
  result: NativeValue | typeof ABRUPT;
  record: NRecord;
  iterated: NIterated;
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
  declarations: Map<number, Fragment | null>;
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

const nextVersion = (unit: Unit) => {
  unit.version = ++unit.versions;
  return unit.version;
};

export const abrupt = (completion: NCompletion): typeof ABRUPT => {
  registers.nativeHeap.completion = completion;
  return ABRUPT;
};

const updateEmpty = (completion: NCompletion, value: NativeValue) =>
  completion.value === EMPTY
    ? new NCompletion(completion.type, value, completion.target)
    : completion;

const REGEXP_FIELDS = {
  ok: createField("ok"),
  pattern: createField("pattern"),
  groups: createField("groups"),
  singles: createField("singles"),
};

const getConstantUnits = (unit: Unit, scope: Map<string, Local>, expression: Expression) =>
  expression.kind === "Apply" &&
  getShortName(expression.operator) === "Str" &&
  expression.args.length === 1
    ? compileExpression(unit, scope, expression.args[0]).constant
    : undefined;

const compileRegExpSlots = (program: Program, source: Value, flags: Value) => {
  const flagUnits = getList(flags).map(getNumber);
  const flagText = String.fromCharCode(...flagUnits);
  if (!/^[dgimsuvy]*$/.test(flagText) || new Set(flagUnits).size !== flagUnits.length) {
    return undefined;
  }
  const isU = flagText.includes("u");
  const isV = flagText.includes("v");
  const parsed = callTla(program, "ParsePattern@ESRuntime", [source, isU, isV]);
  if (getFieldOf(parsed, REGEXP_FIELDS.ok) !== true) return undefined;
  const pattern = getFieldOf(parsed, REGEXP_FIELDS.pattern);
  const groups = getFieldOf(pattern, REGEXP_FIELDS.groups);
  const rer = createRecord([
    ["ic", flagText.includes("i")],
    ["multiline", flagText.includes("m")],
    ["dotAll", flagText.includes("s")],
    ["u", isU],
    ["v", isV],
    ["groups", groups],
  ]);
  return [
    source,
    flags,
    callTla(program, "RxCompilePattern@ESRuntime", [pattern, rer]),
    groups,
    callTla(program, "RxFoldedSingles@ESRuntime", [
      getFieldOf(pattern, REGEXP_FIELDS.singles),
      rer,
    ]),
  ];
};

const createRegExp = (slots: Value[]) => {
  const heap = registers.nativeHeap;
  const prototype = heap.getRef(getNumber(lookup(heap.getField(FIELDS.realm), "RegExpPrototype")));
  const id = heap.allocObject(
    prototype,
    "regexp",
    createRecord([
      ["source", slots[0]],
      ["flags", slots[1]],
      ["matcher", slots[2]],
      ["groups", slots[3]],
      ["foldedSingles", slots[4]],
      ["realm", heap.getField(FIELDS.realmId)],
      ["legacy", true],
    ]),
  );
  heap.putOwn(id, "lastIndex", dataDesc(0, true, false, false));
  return heap.getRef(id);
};

const tryFinallyThen = (completion: NCompletion, result: Slot) => {
  if (result === ABRUPT) {
    const thrown = registers.nativeHeap.completion;
    return thrown.value === EMPTY ? abrupt(updateEmpty(thrown, undefined)) : ABRUPT;
  }
  const updated = updateEmpty(completion, undefined);
  return updated.type === "normal" ? updated.value : abrupt(updated);
};

export const toIterated = (result: NativeValue | typeof ABRUPT, iteratorRecord: Value) =>
  result === ABRUPT
    ? new NIterated(undefined, registers.nativeHeap.completion, iteratorRecord)
    : new NIterated(result, undefined, iteratorRecord);

export const getIteratedResult = (iterated: NIterated) =>
  iterated.completion === undefined ? iterated.value : abrupt(iterated.completion);

const fromIteratedCompletion = (completion: NCompletion, iteratorRecord: Value) => {
  if (completion.type !== "normal") return new NIterated(undefined, completion, iteratorRecord);
  if (!isEmptyModel(completion.target)) {
    throw new TlaStepEngineFallback("a normal completion with a target");
  }
  return new NIterated(completion.value, undefined, iteratorRecord);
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
  const type = getString(getFieldOf(record, FIELDS.type));
  if (type === "suspend") throw new TlaStepEngineFallback("a suspension");
  return new NCompletion(
    type,
    fromTla(getFieldOf(record, FIELDS.value)),
    getFieldOf(record, FIELDS.target),
  );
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
  const isCarrying = reps.some((rep) => rep === "state" || rep === "result" || rep === "iterated");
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
      case "iterated": {
        if (state === undefined) throw new TlaStepEngineFallback("a crossing without a state");
        const iterated = getIterated(argument);
        return createRecord([
          ["s", state],
          [
            "c",
            completionToTla(
              iterated.completion ??
                new NCompletion("normal", iterated.value, registers.constants.empty),
            ),
          ],
          ["it", iterated.it],
        ]);
      }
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
  const context = getField(out, FIELDS.ctx);
  if (
    typeof out !== "object" ||
    out.kind !== "Function" ||
    out.domain.length !== (context === undefined ? 2 : 3)
  ) {
    throw new TlaStepEngineFallback(`a result of ${key} with other fields`);
  }
  registers.nativeHeap.rebase(getFieldOf(out, FIELDS.s));
  if (context === undefined) return fromCompletion(getFieldOf(out, FIELDS.c));
  const completion = completionFromTla(getFieldOf(out, FIELDS.c));
  return abrupt(
    new NCompletion(completion.type, completion.value, completion.target, fromTla(context)),
  );
};

const crossIterated = (program: Program, key: string, reps: Rep[], args: Slot[]) => {
  const out = callCrossing(program, key, reps, args);
  if (typeof out !== "object" || out.kind !== "Function" || out.domain.length !== 3) {
    throw new TlaStepEngineFallback(`an iterated result of ${key} with other fields`);
  }
  registers.nativeHeap.rebase(getFieldOf(out, FIELDS.s));
  return fromIteratedCompletion(
    completionFromTla(getFieldOf(out, FIELDS.c)),
    getFieldOf(out, FIELDS.it),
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
  registers.nativeHeap.rebase(getFieldOf(out, FIELDS.s));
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
    case "iterated":
      return crossIterated(program, key, reps, args);
    default:
      return crossRecord(program, key, reps, args);
  }
};

const KIND_OF: Record<Rep, Kind> = {
  n: "value",
  raw: "value",
  units: "value",
  names: "value",
  state: "state",
  result: "result",
  record: "record",
  iterated: "iterated",
};

const REP_OF: Record<Kind, Rep> = {
  value: "n",
  state: "state",
  result: "result",
  record: "record",
  iterated: "iterated",
};

const FIRST_REPEAT_MARK = 10;

const RAW_FIELDS = new Set(["lex", "var", "priv", "labels", "lets", "id", "type", "slot"]);

const isLocal = (expression: Expression) =>
  expression.kind === "Identifier" && expression.resolution?.kind === "Local";

const getLocalName = (expression: Expression) => {
  if (expression.kind !== "Identifier") throw new TlaStepEngineFallback("a local of another form");
  return expression.name;
};

const addReference = (unit: Unit, value: unknown): string => {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Object.is(value, -0)) return "(-0)";
    if (!Number.isFinite(value)) {
      return Number.isNaN(value) ? "NaN" : value > 0 ? "Infinity" : "(-Infinity)";
    }
    return value < 0 ? `(${value})` : String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  const known = unit.refIds.get(value);
  if (known !== undefined) return known;
  const name = `r${unit.references.length}`;
  unit.references.push(value);
  unit.refIds.set(value, name);
  return name;
};

const addFunction = (unit: Unit, getText: (name: string) => string) => {
  const name = `f${unit.functions.length}`;
  unit.functions.push(getText(name));
  return name;
};

const raw = (unit: Unit, value: Value): Code => ({
  rep: "raw",
  js: addReference(unit, value),
  constant: value,
});

const toNativeConstant = (value: Value): NativeValue => {
  const native = fromTla(value);
  if (native instanceof NObj || native instanceof NSym) {
    throw new TlaStepEngineFallback("a constant object");
  }
  return native;
};

const convert = (unit: Unit, code: Code, rep: Rep): string => {
  if (rep === code.rep) return code.js;
  if (rep === "n" && code.rep === "raw") {
    if (code.constant !== undefined) {
      return addReference(unit, toNativeConstant(code.constant));
    }
    return `fromTla(toValue(${code.js}))`;
  }
  if (rep === "raw" && code.rep === "n") return `toRaw(toNative(${code.js}))`;
  if (rep === "units") {
    if (code.constant !== undefined) {
      return addReference(unit, unitsToString(code.constant));
    }
    if (code.rep === "raw") return `unitsToString(toValue(${code.js}))`;
  }
  if (rep === "names") {
    return code.constant === undefined
      ? `unitsToNames(toValue(${convert(unit, code, "raw")}))`
      : addReference(unit, unitsToNames(code.constant));
  }
  if (rep === "result" && code.rep === "iterated") return `getIteratedResult(${code.js})`;
  if (rep === "result" && code.rep === "raw") return `adoptResult(toValue(${code.js}))`;
  if (
    rep === "state" &&
    (code.rep === "result" || code.rep === "record" || code.rep === "iterated")
  ) {
    return `(${code.js}, STATE)`;
  }
  throw new TlaStepEngineFallback(`a ${code.rep} where a ${rep} is`);
};

const isHeapEqual = (value: Value) =>
  getField(getField(value, FIELDS.objs), FIELDS.size) === registers.nativeHeap.objectSize &&
  valuesEqual(registers.nativeHeap.materialize(), value);

const adoptResult = (record: Value) => {
  const heap = registers.nativeHeap;
  heap.materialize();
  heap.rebase(getFieldOf(record, FIELDS.s));
  return fromCompletion(getFieldOf(record, FIELDS.c));
};

const readResult = (locals: Slot[], slot: number) => {
  const result = locals[slot];
  if (result === ABRUPT) registers.nativeHeap.completion = toCompletion(locals[slot + 1]);
  return result;
};

const readVal = (locals: Slot[], slot: number) => {
  const result = locals[slot];
  return result === ABRUPT ? toCompletion(locals[slot + 1]).value : result;
};

const getIteratedVal = (iterated: NIterated) =>
  iterated.completion === undefined ? iterated.value : iterated.completion.value;

const getVal = (result: Slot) =>
  result === ABRUPT ? registers.nativeHeap.completion.value : result;

const isSame = (left: Slot, right: Slot) =>
  left === right ||
  (typeof left === "object" &&
    typeof right === "object" &&
    !(left instanceof NObj) &&
    valuesEqual(toTla(toNative(left)), toTla(toNative(right))));

const toBoolean = (value: Slot) => {
  if (typeof value !== "boolean") {
    throw new TlaStepEngineFallback("a condition that isn't a boolean");
  }
  return value;
};

const getRawEquand = (slot: Slot) => {
  const value = toValue(slot);
  return typeof value === "object" ? fromTla(value) : value;
};

const unwrapRaw = (value: Slot) =>
  typeof value === "object" && value !== null && value instanceof Raw ? value.value : value;

const getRecordField = (made: Slot, field: string) => {
  if (!(made instanceof NRecord) || !Object.hasOwn(made.fields, field)) {
    throw new TlaStepEngineFallback(`a record without ${field}`);
  }
  return made.fields[field];
};

const readField = (value: Slot, field: Field, isRaw: boolean) => {
  if (typeof value === "object" && value !== null) {
    if (value instanceof NCtx) {
      switch (field.name) {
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
    if (value instanceof NCallee) return field.name === "f" ? value.func : value.this;
    if (value instanceof NRef) {
      if (field.name === "base") return value.base;
      if (field.name === "name") return value.name;
      throw new TlaStepEngineFallback(`a reference's ${field.name}`);
    }
    if (value instanceof Raw) {
      const found = getFieldOf(value.value, field);
      return isRaw ? found : fromTla(found);
    }
    if ("kind" in value && value.kind === "Function") {
      const found = getFieldOf(value, field);
      return isRaw ? found : fromTla(found);
    }
  }
  const found = getFieldOf(toTla(toNative(value)), field);
  return isRaw ? found : fromTla(found);
};

const getArgument = (list: Slot, index: Value) => {
  if (!Array.isArray(list)) throw new TlaStepEngineFallback("arguments that aren't a list");
  const position = getNumber(index) - 1;
  return position < list.length ? list[position] : undefined;
};

const setFrame = (frame: NativeValue[]) => {
  const heap = registers.nativeHeap;
  heap.frame = frame;
  heap.frameTla = undefined;
  return STATE;
};

const callPure = (program: Program, key: string, reps: Rep[], values: Slot[]) =>
  callTla(
    program,
    key,
    values.map((value, index) => (reps[index] === "n" ? toTla(toNative(value)) : toValue(value))),
  );

const isTlaFunction = (value: NativeValue): value is FunctionValue =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === "Function";

const getTupleElements = (value: NativeValue) =>
  isTlaFunction(value) ? getSequenceElements(value) : undefined;

const getSequenceLength = (program: Program, list: NativeValue): Value =>
  Array.isArray(list) ? list.length : callPure(program, "Len", ["n"], [list]);

const getSequenceHead = (program: Program, list: NativeValue): Value => {
  const elements = getTupleElements(list);
  return elements === undefined || elements.length === 0
    ? callPure(program, "Head", ["n"], [list])
    : elements[0];
};

const getSequenceTail = (program: Program, list: NativeValue): Value => {
  const elements = getTupleElements(list);
  return elements === undefined || elements.length === 0
    ? callPure(program, "Tail", ["n"], [list])
    : createTuple(elements.slice(1));
};

const concatSequences = (program: Program, left: NativeValue, right: NativeValue): Value => {
  const rightElements = getTupleElements(right);
  if (!Array.isArray(left) || rightElements === undefined) {
    return callPure(program, "\\o", ["n", "n"], [left, right]);
  }
  if (left.length === 0 && isTlaFunction(right) && getFunctionClass(right) === "tuple")
    return right;
  const elements: Value[] = Array.from({ length: left.length + rightElements.length });
  for (let index = 0; index < left.length; index++) elements[index] = toTla(left[index]);
  for (let index = 0; index < rightElements.length; index++) {
    elements[left.length + index] = rightElements[index];
  }
  return createTuple(elements);
};

const SEQUENCE_OPERATORS = new Map([
  ["Len", "getSequenceLength"],
  ["Head", "getSequenceHead"],
  ["Tail", "getSequenceTail"],
  ["\\o", "concatSequences"],
]);

interface LocalRead {
  isValueOnly?: boolean;
}

const compileLocal = (
  unit: Unit,
  scope: Map<string, Local>,
  name: string,
  read: LocalRead = {},
): Code => {
  const local = scope.get(name);
  if (local === undefined) throw new TlaStepEngineFallback(`the local ${name}`);
  const slot = local.slot;
  if (local.rep === "state") {
    if (local.version !== unit.version) throw new TlaStepEngineFallback("a stale state");
    return { rep: "state", js: "STATE" };
  }
  if (local.rep === "result") {
    if (local.version !== unit.version && !read.isValueOnly) {
      throw new TlaStepEngineFallback("a stale result");
    }
    return { rep: "result", js: `readResult(L, ${slot})` };
  }
  if (local.rep === "iterated" && local.version !== unit.version && !read.isValueOnly) {
    throw new TlaStepEngineFallback("a stale iterated result");
  }
  return { rep: local.rep, js: `L[${slot}]` };
};

const compileCompletion = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): string => {
  if (expression.kind === "FieldAccess" && expression.field === "c" && isLocal(expression.record)) {
    const local = scope.get(getLocalName(expression.record));
    if (local?.rep !== "result") throw new TlaStepEngineFallback("a completion of another rep");
    return `getResultCompletion(L, ${local.slot})`;
  }
  if (expression.kind === "Apply") {
    const name = getShortName(expression.operator);
    if (name === "Completion" && expression.args.length === 3) {
      const type = compileExpression(unit, scope, expression.args[0]);
      const value = convert(unit, compileExpression(unit, scope, expression.args[1]), "n");
      const target = convert(unit, compileExpression(unit, scope, expression.args[2]), "raw");
      const typeJs = convert(unit, type, "raw");
      return `new NCompletion(getString(${typeJs}), toNative(${value}), toValue(${target}))`;
    }
    if (name === "NormalCompletion" && expression.args.length === 1) {
      const value = convert(unit, compileExpression(unit, scope, expression.args[0]), "n");
      return `new NCompletion("normal", toNative(${value}), registers.constants.empty)`;
    }
    if (name === "UpdateEmpty" && expression.args.length === 2) {
      const completion = compileCompletion(unit, scope, expression.args[0]);
      const value = convert(unit, compileExpression(unit, scope, expression.args[1]), "n");
      const updated = addFunction(
        unit,
        (functionName) =>
          `function ${functionName}(L) { const found = ${completion}; return found.value !== EMPTY ? found : new NCompletion(found.type, toNative(${value}), found.target); }`,
      );
      return `${updated}(L)`;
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

const compileTruth = (unit: Unit, scope: Map<string, Local>, expression: Expression): string => {
  if (expression.kind === "And" || expression.kind === "Or") {
    const operands = expression.operands.map((operand) => compileTruth(unit, scope, operand));
    return `(${operands.join(expression.kind === "And" ? " && " : " || ")})`;
  }
  if (
    (expression.kind === "Exists" || expression.kind === "Forall") &&
    expression.bounds.length === 1 &&
    expression.bounds[0].pattern.kind === "Name"
  ) {
    const set = compileExpression(unit, scope, expression.bounds[0].set);
    const elements = set.constant;
    if (typeof elements !== "object" || elements.kind !== "Set") {
      throw new TlaStepEngineFallback("a quantifier over another set");
    }
    const slot = unit.slotCount++;
    const inner = new Map(scope);
    inner.set(expression.bounds[0].pattern.name, { slot, rep: "raw", version: unit.version });
    const body = compileTruth(unit, inner, expression.body);
    const isExists = expression.kind === "Exists";
    const values = addReference(unit, elements.elements);
    const quantified = addFunction(
      unit,
      (name) =>
        `function ${name}(L) { for (let index = 0; index < ${values}.length; index++) { L[${slot}] = ${values}[index]; if (${body} === ${isExists}) return ${isExists}; } return ${!isExists}; }`,
    );
    return `${quantified}(L)`;
  }
  if (expression.kind === "Identifier" && !isLocal(expression)) {
    if (expression.name === "TRUE") return "true";
    if (expression.name === "FALSE") return "false";
  }
  if (expression.kind === "Apply" && !isLocal(expression)) {
    const name = getShortName(expression.operator) || expression.operator;
    const args = expression.args;
    if (name === "~" && args.length === 1) return `!${compileTruth(unit, scope, args[0])}`;
    if (name === "IsAbrupt" && args.length === 1) {
      const result = compileExpression(unit, scope, args[0]);
      if (result.rep === "iterated") return `(${result.js}.completion !== undefined)`;
      if (result.rep !== "result") throw new TlaStepEngineFallback("IsAbrupt of another rep");
      return `(${result.js} === ABRUPT)`;
    }
    if (name === "IsSuspended" && args.length === 1) {
      compileExpression(unit, scope, args[0]);
      return "false";
    }
    if (name === "\\in" && args.length === 2) {
      const element = convert(unit, compileExpression(unit, scope, args[0]), "raw");
      const set = convert(unit, compileExpression(unit, scope, args[1]), "raw");
      return `isElementOf(toValue(${element}), toValue(${set}))`;
    }
    const stateIndex = args.findIndex(
      (argument) => isLocal(argument) && scope.get(getLocalName(argument))?.rep === "state",
    );
    if ((name === "=" || name === "#") && args.length === 2 && stateIndex !== -1) {
      const state = compileLocal(unit, scope, getLocalName(args[stateIndex])).js;
      const other = convert(unit, compileExpression(unit, scope, args[1 - stateIndex]), "raw");
      return `${name === "=" ? "" : "!"}(${state}, isHeapEqual(toValue(${other})))`;
    }
    if ((name === "=" || name === "#") && args.length === 2) {
      const left = compileEquand(unit, scope, args[0]);
      const right = compileEquand(unit, scope, args[1]);
      return `${name === "=" ? "" : "!"}isSame(${left}, ${right})`;
    }
  }
  const code = compileExpression(unit, scope, expression);
  return `toBoolean(${convert(unit, code, "raw")})`;
};

const compileEquand = (unit: Unit, scope: Map<string, Local>, expression: Expression): string => {
  if (
    expression.kind === "FieldAccess" &&
    expression.field === "type" &&
    expression.record.kind === "FieldAccess" &&
    expression.record.field === "c"
  ) {
    return `${compileCompletion(unit, scope, expression.record)}.type`;
  }
  if (expression.kind === "FieldAccess" && expression.field === "type") {
    return `getType(toNative(${convert(unit, compileExpression(unit, scope, expression.record), "n")}))`;
  }
  const code = compileExpression(unit, scope, expression);
  if (code.rep === "raw") {
    if (code.constant !== undefined) {
      const value = code.constant;
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? code.js
        : addReference(unit, toNativeConstant(value));
    }
    return `getRawEquand(${code.js})`;
  }
  return `unwrapRaw(${convert(unit, code, "n")})`;
};

const hasLocalOrExceptAt = (expression: Expression, shouldCheckExceptAt: boolean): boolean => {
  const stack: Expression[] = [expression];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    if (current.kind === "ExceptAt" && shouldCheckExceptAt) return true;
    if (
      (current.kind === "Identifier" || current.kind === "Apply") &&
      current.resolution?.kind === "Local"
    ) {
      return true;
    }
    const children = getChildren(current);
    for (let index = 0; index < children.length; index++) stack.push(children[index]);
  }
  return false;
};

const referencesOperator = (expression: Expression, key: string): boolean => {
  const stack: Expression[] = [expression];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    if (current.kind === "Apply" && (current.operator === key || current.writtenKey === key)) {
      return true;
    }
    if (current.kind === "Identifier" && (current.name === key || current.writtenKey === key)) {
      return true;
    }
    if (current.kind === "OperatorReference" && current.operator === key) return true;
    const children = getChildren(current);
    for (let index = 0; index < children.length; index++) stack.push(children[index]);
  }
  return false;
};

const compileExpression = (unit: Unit, scope: Map<string, Local>, expression: Expression): Code => {
  switch (expression.kind) {
    case "Number":
    case "String":
      return raw(unit, expression.value);
    case "Identifier":
      if (isLocal(expression)) return compileLocal(unit, scope, expression.name);
      if (expression.name === "TRUE") return raw(unit, true);
      if (expression.name === "FALSE") return raw(unit, false);
      return raw(unit, getGlobalValue(unit.natives.program, expression));
    case "Let":
      return compileLet(unit, scope, expression);
    case "If":
      return compileIf(unit, scope, expression);
    case "Tuple": {
      const constant = getIntegerTuple(expression.elements);
      if (constant !== undefined) return raw(unit, constant);
      const codes = expression.elements.map((element) => compileExpression(unit, scope, element));
      if (codes.every((code) => code.constant !== undefined)) {
        return raw(
          unit,
          evaluate(expression, { ...unit.natives.program.context, scope: undefined }),
        );
      }
      const elements = codes.map((code) => `toNative(${convert(unit, code, "n")})`);
      return { rep: "n", js: `[${elements.join(", ")}]` };
    }
    case "Record": {
      if (!hasLocalOrExceptAt(expression, true)) {
        return raw(
          unit,
          evaluate(expression, { ...unit.natives.program.context, scope: undefined }),
        );
      }
      const names = expression.fields.map((field) => field.name).join(",");
      if (
        expression.fields[0].name === "s" &&
        expression.fields.every((field) => field.name !== "c")
      ) {
        const state = convert(
          unit,
          compileExpression(unit, scope, expression.fields[0].value),
          "state",
        );
        const fields = expression.fields
          .slice(1)
          .map(
            (field) =>
              `${JSON.stringify(field.name)}: ${convert(unit, compileExpression(unit, scope, field.value), "n")}`,
          );
        nextVersion(unit);
        return { rep: "record", js: `(${state}, new NRecord({ ${fields.join(", ")} }))` };
      }
      if (names === "s,c,it") {
        const state = convert(
          unit,
          compileExpression(unit, scope, expression.fields[0].value),
          "state",
        );
        const completion = compileCompletion(unit, scope, expression.fields[1].value);
        const iteratorRecord = convert(
          unit,
          compileExpression(unit, scope, expression.fields[2].value),
          "raw",
        );
        nextVersion(unit);
        return {
          rep: "iterated",
          js: `(${state}, fromIteratedCompletion(${completion}, toValue(${iteratorRecord})))`,
        };
      }
      const fields = expression.fields.map(
        (field) =>
          `[${JSON.stringify(field.name)}, toValue(${convert(unit, compileExpression(unit, scope, field.value), "raw")})]`,
      );
      return { rep: "raw", js: `createRecord([${fields.join(", ")}])` };
    }
    case "FunctionApplication": {
      if (expression.args.length !== 1) throw new TlaStepEngineFallback("a function of a tuple");
      const target = convert(unit, compileExpression(unit, scope, expression.function), "raw");
      const argument = convert(unit, compileExpression(unit, scope, expression.args[0]), "raw");
      return { rep: "raw", js: `applyFunction(toValue(${target}), toValue(${argument}))` };
    }
    case "ExceptAt": {
      const slot = unit.exceptAt;
      if (slot === undefined) throw new TlaStepEngineFallback("an @ outside an EXCEPT");
      return { rep: "raw", js: `L[${slot}]` };
    }
    case "SetEnumeration":
      if (hasLocalOrExceptAt(expression, false)) {
        throw new TlaStepEngineFallback(`a ${expression.kind} of locals`);
      }
      return raw(unit, evaluate(expression, { ...unit.natives.program.context, scope: undefined }));
    case "FieldAccess":
      return compileFieldAccess(unit, scope, expression);
    case "Except":
      return compileExcept(unit, scope, expression);
    case "Apply":
      if (isLocal(expression)) throw new TlaStepEngineFallback("a LET operator");
      return compileApply(unit, scope, expression);
    case "Case":
      return compileCase(unit, scope, expression);
    case "FunctionConstruction":
      return compilePure(unit, scope, expression);
    default:
      throw new TlaStepEngineFallback(`a ${expression.kind} expression`);
  }
};

const getLocalNames = (expression: Expression, scope: Map<string, Local>) => {
  const names = new Set<string>();
  const stack: Expression[] = [expression];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    if (
      current.kind === "Identifier" &&
      current.resolution !== undefined &&
      scope.has(current.name)
    ) {
      names.add(current.name);
    }
    const children = getChildren(current);
    for (let index = 0; index < children.length; index++) stack.push(children[index]);
  }
  return [...names];
};

const evaluatePure = (
  program: Program,
  expression: Expression,
  names: readonly string[],
  values: Value[],
) =>
  evaluate(expression, {
    ...program.context,
    scope: names.reduce<Scope | undefined>(
      (inner, name, index) => bindValue(inner, name, values[index]),
      undefined,
    ),
  });

const compilePure = (unit: Unit, scope: Map<string, Local>, expression: Expression): Code => {
  const names = getLocalNames(expression, scope);
  const values = names.map(
    (name) => `toValue(${convert(unit, compileLocal(unit, scope, name), "raw")})`,
  );
  return {
    rep: "raw",
    js: `evaluatePure(${addReference(unit, unit.natives.program)}, ${addReference(unit, expression)}, ${addReference(unit, names)}, [${values.join(", ")}])`,
  };
};

const compileCase = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Case" },
): Code => {
  const tests = expression.arms.map((arm) => compileTruth(unit, scope, arm.condition));
  const version = unit.version;
  const bodies: Code[] = [];
  let isCarrying = false;
  unit.branchDepth++;
  for (const arm of expression.arms) {
    unit.version = version;
    bodies.push(compileExpression(unit, scope, arm.body));
    isCarrying ||= unit.version !== version;
  }
  unit.version = version;
  const other =
    expression.other === undefined
      ? { rep: bodies[0].rep, js: addFallback(unit, "a CASE with no arm true") }
      : compileExpression(unit, scope, expression.other);
  unit.branchDepth--;
  isCarrying ||= unit.version !== version;
  unit.version = version;
  if (isCarrying) nextVersion(unit);
  let joined = other;
  for (let index = bodies.length - 1; index >= 0; index--) {
    const branches = joinBranches(unit, bodies[index], joined);
    joined = { rep: branches[0], js: `(${tests[index]} ? ${branches[1]} : ${branches[2]})` };
  }
  return joined;
};

const addFallback = (unit: Unit, reason: string) =>
  `${addFunction(unit, (name) => `function ${name}() { throw new TlaStepEngineFallback(${JSON.stringify(reason)}); }`)}()`;

const compileLet = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Let" },
): Code => {
  const inner = new Map(scope);
  const steps: string[] = [];
  for (const definition of expression.definitions) {
    if (definition.kind !== "Operator" || definition.params.length > 0) {
      throw new TlaStepEngineFallback("a LET operator");
    }
    const code = compileExpression(unit, inner, definition.body);
    const slot = unit.slotCount++;
    if (code.rep === "result") {
      unit.slotCount++;
      steps.push(
        `(L[${slot}] = ${code.js}) === ABRUPT && (L[${slot + 1}] = registers.nativeHeap.completion)`,
      );
    } else {
      steps.push(`L[${slot}] = ${code.js}`);
    }
    const isCarrying =
      code.rep === "state" ||
      code.rep === "result" ||
      code.rep === "record" ||
      code.rep === "iterated";
    inner.set(definition.name, {
      slot,
      rep: code.rep,
      version: isCarrying ? nextVersion(unit) : unit.version,
    });
  }
  const body = compileExpression(unit, inner, expression.body);
  return { rep: body.rep, js: `(${[...steps, body.js].join(", ")})` };
};

const joinBranches = (unit: Unit, left: Code, right: Code): [Rep, string, string] => {
  if (left.rep === right.rep) return [left.rep, left.js, right.js];
  if ((left.rep === "n" || left.rep === "raw") && (right.rep === "n" || right.rep === "raw")) {
    return ["n", convert(unit, left, "n"), convert(unit, right, "n")];
  }
  if (
    (left.rep === "result" || left.rep === "iterated" || left.rep === "raw") &&
    (right.rep === "result" || right.rep === "iterated" || right.rep === "raw")
  ) {
    return ["result", convert(unit, left, "result"), convert(unit, right, "result")];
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
    getLocalName(condition.args[0]) === getLocalName(expression.consequent) &&
    scope.get(getLocalName(expression.consequent))?.rep !== "iterated"
  ) {
    const localName = getLocalName(expression.consequent);
    const result = compileLocal(unit, scope, localName);
    if (result.rep !== "result") throw new TlaStepEngineFallback("IsAbrupt of another rep");
    const rest = compileExpression(unit, scope, expression.alternative);
    if (rest.rep !== "result") throw new TlaStepEngineFallback("a tail of another rep");
    const slot = scope.get(localName)?.slot;
    if (slot !== undefined) {
      return {
        rep: "result",
        js: `(L[${slot}] === ABRUPT ? readResult(L, ${slot}) : ${rest.js})`,
      };
    }
    return { rep: "result", js: `(${result.js} === ABRUPT ? ABRUPT : ${rest.js})` };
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
    const labels = convert(unit, compileExpression(unit, scope, end.args[1]), "raw");
    const value = convert(unit, compileExpression(unit, scope, end.args[2]), "n");
    const rest = compileExpression(unit, scope, expression.alternative);
    if (rest.rep !== "result") throw new TlaStepEngineFallback("a loop of another rep");
    const iterated = addFunction(
      unit,
      (functionName) =>
        `function ${functionName}(L) { if (L[${local.slot}] !== ABRUPT) return ${rest.js}; const completion = toCompletion(L[${local.slot + 1}]); if (loopContinues(completion, toValue(${labels}))) return ${rest.js}; return abrupt(completion.value === EMPTY ? new NCompletion(completion.type, toNative(${value}), completion.target) : completion); }`,
    );
    return { rep: "result", js: `${iterated}(L)` };
  }
  const test = compileTruth(unit, scope, condition);
  if (isStop(expression.consequent) || isStop(expression.alternative)) {
    const kept = compileExpression(
      unit,
      scope,
      isStop(expression.consequent) ? expression.alternative : expression.consequent,
    );
    const stop = addFallback(unit, "an Assert that JS.tla reports");
    return {
      rep: kept.rep,
      js: isStop(expression.consequent)
        ? `(${test} ? ${stop} : ${kept.js})`
        : `(${test} ? ${kept.js} : ${stop})`,
    };
  }
  const version = unit.version;
  unit.branchDepth++;
  const consequent = compileExpression(unit, scope, expression.consequent);
  const after = unit.version;
  unit.version = version;
  const alternative = compileExpression(unit, scope, expression.alternative);
  unit.branchDepth--;
  if (after !== version || unit.version !== version) nextVersion(unit);
  const joined = joinBranches(unit, consequent, alternative);
  return { rep: joined[0], js: `(${test} ? ${joined[1]} : ${joined[2]})` };
};

const compileFieldAccess = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "FieldAccess" },
): Code => {
  const field = expression.field;
  const inner = expression.record;
  const fieldText = JSON.stringify(field);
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
    convert(unit, compileExpression(unit, scope, state), "state");
    if (inner.operator === "O@ESRuntime") {
      const target = convert(unit, compileExpression(unit, scope, inner.args[1]), "n");
      return { rep: "n", js: `registers.nativeHeap.getProto(toObject(${target}).id)` };
    }
    const environment = convert(unit, compileExpression(unit, scope, inner.args[1]), "raw");
    const read = `registers.nativeHeap.getEnvironmentField(getNumber(${environment}), ${fieldText})`;
    return RAW_FIELDS.has(field) ? { rep: "raw", js: read } : { rep: "n", js: `fromTla(${read})` };
  }
  if (
    field === "value" &&
    inner.kind === "FieldAccess" &&
    inner.field === "c" &&
    isLocal(inner.record) &&
    scope.get(getLocalName(inner.record))?.rep === "result"
  ) {
    return {
      rep: "n",
      js: `getVal(${compileLocal(unit, scope, getLocalName(inner.record), { isValueOnly: true }).js})`,
    };
  }
  if (field === "it" && isLocal(inner) && scope.get(getLocalName(inner))?.rep === "iterated") {
    return {
      rep: "raw",
      js: `${compileLocal(unit, scope, getLocalName(inner), { isValueOnly: true }).js}.it`,
    };
  }
  const record = compileExpression(unit, scope, inner);
  if (record.rep === "iterated" && field === "s") {
    return { rep: "state", js: convert(unit, record, "state") };
  }
  if (record.rep === "result" || record.rep === "record") {
    if (field === "s") return { rep: "state", js: convert(unit, record, "state") };
    if (record.rep === "record") {
      return { rep: "n", js: `getRecordField(${record.js}, ${fieldText})` };
    }
    throw new TlaStepEngineFallback(`a result's ${field}`);
  }
  if (record.rep === "state") {
    if (field === "objs" || field === "envs" || field === "frame" || field === "callers") {
      throw new TlaStepEngineFallback(`a state's ${field}`);
    }
    const fieldDesc = FIELDS_BY_NAME.get(field) ?? createField(field);
    return {
      rep: "raw",
      js: `(${record.js}, registers.nativeHeap.getField(${addReference(unit, fieldDesc)}))`,
    };
  }
  const fieldDesc = FIELDS_BY_NAME.get(field) ?? createField(field);
  if (record.constant !== undefined) {
    return raw(unit, getFieldOf(record.constant, fieldDesc));
  }
  const isRaw = RAW_FIELDS.has(field);
  return {
    rep: isRaw ? "raw" : "n",
    js: `readField(${record.js}, ${addReference(unit, fieldDesc)}, ${isRaw})`,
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
    if (path.length === 1 && path[0] === "frame") {
      const value = update.value;
      if (value.kind !== "Tuple") throw new TlaStepEngineFallback("a frame of another form");
      const elements = value.elements.map(
        (element) => `toNative(${convert(unit, compileExpression(unit, scope, element), "n")})`,
      );
      return { rep: "state", js: `(${base.js}, setFrame([${elements.join(", ")}]))` };
    }
    if (path.length === 2 && path[0] === "frame") {
      const step = update.path[1];
      if (step.kind !== "Index" || step.args.length !== 1)
        throw new TlaStepEngineFallback("a frame index");
      const index = convert(unit, compileExpression(unit, scope, step.args[0]), "raw");
      const value = convert(unit, compileExpression(unit, scope, update.value), "n");
      return { rep: "state", js: `(${base.js}, fastSetFrameSlot(${index}, ${value}))` };
    }
    if (path.length === 1 && path[0] === "written") {
      const value = convert(unit, compileExpression(unit, scope, update.value), "raw");
      return {
        rep: "state",
        js: `(${base.js}, (registers.nativeHeap.isWritten = ${value} === true), STATE)`,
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
    return { rep: "result", js: `fastRestoreFrame(${base.js}, L, ${slot})` };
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
    const baseJs = convert(unit, base, "raw");
    const slot = unit.slotCount++;
    const steps = updates.map((inner) => {
      const saved = unit.exceptAt;
      unit.exceptAt = slot;
      const value = convert(unit, compileExpression(unit, scope, inner.value), "raw");
      unit.exceptAt = saved;
      const stepPath = addReference(
        unit,
        inner.path.map((step) => (step.kind === "Field" ? step.name : "")),
      );
      return `record = updateFunction(record, ${stepPath}, 0, (old) => { L[${slot}] = old; return toValue(${value}); });`;
    });
    const updated = addFunction(
      unit,
      (name) =>
        `function ${name}(L) { let record = toValue(${baseJs}); ${steps.join(" ")} return record; }`,
    );
    return { rep: "raw", js: `${updated}(L)` };
  }
  if (base.rep === "n" || base.rep === "raw") {
    const baseJs = convert(unit, base, "n");
    const fields = updates.map((inner) => {
      if (inner.path.length !== 1 || inner.path[0].kind !== "Field") {
        throw new TlaStepEngineFallback("an EXCEPT of another path");
      }
      const name = inner.path[0].name;
      if (name !== "lex" && name !== "var" && name !== "priv") {
        throw new TlaStepEngineFallback(`an EXCEPT of ${name}`);
      }
      const value = convert(unit, compileExpression(unit, scope, inner.value), "raw");
      return name === "lex"
        ? `lex = getNumber(${value});`
        : name === "var"
          ? `varEnv = getNumber(${value});`
          : `priv = toValue(${value});`;
    });
    const updated = addFunction(
      unit,
      (name) =>
        `function ${name}(L) { const context = ${baseJs}; if (!(context instanceof NCtx)) throw new TlaStepEngineFallback("an EXCEPT of another record"); let lex = context.lex; let varEnv = context.var; let priv = context.priv; ${fields.join(" ")} return new NCtx(lex, varEnv, priv, context.func, context.gen); }`,
    );
    return { rep: "n", js: `${updated}(L)` };
  }
  throw new TlaStepEngineFallback("an EXCEPT of another form");
};

const getMutableLocalReference = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): { index: number; reference: NRef } | undefined => {
  if (
    expression.kind !== "Apply" ||
    expression.operator !== "LocalReference@ESRuntime" ||
    expression.args.length !== 4
  ) {
    return undefined;
  }
  const refArgs = expression.args;
  if (refArgs.some((argument) => argument.kind === "Identifier" && isLocal(argument))) {
    return undefined;
  }
  const slotVal = compileExpression(unit, scope, refArgs[0]).constant;
  const constVal = compileExpression(unit, scope, refArgs[1]).constant;
  const nameVal = compileExpression(unit, scope, refArgs[2]).constant;
  const strictVal = compileExpression(unit, scope, refArgs[3]).constant;
  if (
    slotVal === undefined ||
    constVal !== false ||
    nameVal === undefined ||
    strictVal === undefined
  ) {
    return undefined;
  }
  const slotNumber = getNumber(slotVal);
  if (slotNumber < 1) return undefined;
  return {
    index: slotNumber - 1,
    reference: new NRef(
      new NLocalBase(slotNumber, false),
      unitsToString(nameVal),
      strictVal === true,
      EMPTY,
    ),
  };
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
      const state = convert(unit, compileArg(0), "state");
      const value = convert(unit, compileArg(1), "n");
      nextVersion(unit);
      return { rep: "result", js: `(${state}, ${value})` };
    }
    case "Abrupt": {
      const state = convert(unit, compileArg(0), "state");
      const completion = compileCompletion(unit, scope, args[1]);
      nextVersion(unit);
      return { rep: "result", js: `(${state}, abrupt(${completion}))` };
    }
    case "Val": {
      if (isLocal(args[0])) {
        const local = scope.get(getLocalName(args[0]));
        if (local?.rep === "result") {
          return { rep: "n", js: `readVal(L, ${local.slot})` };
        }
      }
      const result = isLocal(args[0])
        ? compileLocal(unit, scope, getLocalName(args[0]), { isValueOnly: true })
        : compileArg(0);
      if (result.rep === "iterated") return { rep: "n", js: `getIteratedVal(${result.js})` };
      if (result.rep !== "result") throw new TlaStepEngineFallback("Val of another rep");
      return { rep: "n", js: `getVal(${result.js})` };
    }
    case "StatementResult": {
      const result = compileArg(0);
      if (result.rep !== "result") throw new TlaStepEngineFallback("a statement of another rep");
      const last = convert(unit, compileArg(1), "n");
      nextVersion(unit);
      const lastValue = addFunction(
        unit,
        (functionName) => `function ${functionName}(L) { return ${last}; }`,
      );
      const statement = addFunction(
        unit,
        (functionName) =>
          `function ${functionName}(L) { const value = ${result.js}; if (value === ABRUPT) { const completion = registers.nativeHeap.completion; return completion.value === EMPTY ? abrupt(new NCompletion(completion.type, toNative(${lastValue}(L)), completion.target)) : ABRUPT; } return value === EMPTY ? ${lastValue}(L) : value; }`,
      );
      return { rep: "result", js: `${statement}(L)` };
    }
    case "TryFinallyThen": {
      const completion = compileCompletion(unit, scope, args[0]);
      const result = compileArg(1);
      if (result.rep !== "result") throw new TlaStepEngineFallback("a finally of another rep");
      nextVersion(unit);
      return { rep: "result", js: `tryFinallyThen(${completion}, ${result.js})` };
    }
    case "NextIterationValue": {
      const value = convert(unit, compileArg(1), "n");
      const target = args[0];
      if (target.kind === "FieldAccess" && target.field === "c" && isLocal(target.record)) {
        const local = scope.get(getLocalName(target.record));
        if (local?.rep === "result") {
          const slot = local.slot;
          const next = addFunction(
            unit,
            (functionName) =>
              `function ${functionName}(L) { const found = readVal(L, ${slot}); return found === EMPTY ? ${value} : found; }`,
          );
          return { rep: "n", js: `${next}(L)` };
        }
      }
      const completion = compileCompletion(unit, scope, target);
      const next = addFunction(
        unit,
        (functionName) =>
          `function ${functionName}(L) { const found = ${completion}.value; return found === EMPTY ? ${value} : found; }`,
      );
      return { rep: "n", js: `${next}(L)` };
    }
    case "Str": {
      const units = compileArg(0);
      if (units.constant !== undefined) {
        return { rep: "n", js: addReference(unit, unitsToString(units.constant)) };
      }
      return { rep: "n", js: convert(unit, units, "units") };
    }
    case "Num": {
      const value = compileArg(0);
      if (value.constant !== undefined) {
        const number = numberFromTla(value.constant);
        return {
          rep: "n",
          js: Object.is(number, -0)
            ? "-0"
            : Number.isFinite(number)
              ? String(number)
              : addReference(unit, number),
        };
      }
      return { rep: "n", js: `numberFromTla(toValue(${convert(unit, value, "raw")}))` };
    }
    case "IntV": {
      const value = compileArg(0);
      if (value.constant !== undefined) {
        return { rep: "n", js: String(getNumber(value.constant)) };
      }
      return { rep: "n", js: `getNumber(toValue(${convert(unit, value, "raw")}))` };
    }
    case "Bool": {
      const value = compileArg(0);
      if (value.constant !== undefined) {
        return { rep: "n", js: value.constant === true ? "true" : "false" };
      }
      return { rep: "n", js: `(toValue(${convert(unit, value, "raw")}) === true)` };
    }
    case "LocalReference":
      if (args.every((argument) => argument.kind !== "Identifier" || !isLocal(argument))) {
        const values = args.map((_arg, index) => compileArg(index).constant);
        if (values.every((value) => value !== undefined)) {
          const reference = new NRef(
            new NLocalBase(getNumber(values[0]), values[1] === true),
            unitsToString(values[2]),
            values[3] === true,
            EMPTY,
          );
          return { rep: "n", js: addReference(unit, reference) };
        }
      }
      break;
    case "LocalValue": {
      if (args[1].kind !== "Number") break;
      const state = convert(unit, compileArg(0), "state");
      const index = getNumber(compileArg(1).constant) - 1;
      const nameValue = convert(unit, compileArg(2), "raw");
      const program = addReference(unit, unit.natives.program);
      const reps = addReference(unit, LOCAL_VALUE_REPS);
      unit.isCrossing = true;
      nextVersion(unit);
      return {
        rep: "result",
        js: `(${state}, fastLocalValue(${index}, ${program}, ${JSON.stringify(key)}, ${reps}, ${nameValue}))`,
      };
    }
    case "PutValue": {
      if (args.length === 3) {
        const localRef = getMutableLocalReference(unit, scope, args[1]);
        const putPort = localRef === undefined ? undefined : unit.natives.ports.get("PutValue");
        if (localRef !== undefined && putPort !== undefined) {
          const state = convert(unit, compileArg(0), "state");
          const written = convert(unit, compileArg(2), "n");
          const refId = addReference(unit, localRef.reference);
          const portId = addReference(unit, putPort.run);
          const index = localRef.index;
          nextVersion(unit);
          return {
            rep: "result",
            js: `(${state}, fastPutLocal(${index}, ${written}, ${refId}, ${portId}))`,
          };
        }
      }
      break;
    }
    case "PutValueThen": {
      if (args.length === 2) {
        const localRef = getMutableLocalReference(unit, scope, args[0]);
        const putPort = localRef === undefined ? undefined : unit.natives.ports.get("PutValueThen");
        if (localRef !== undefined && putPort !== undefined) {
          const written = convert(unit, compileArg(1), "result");
          const refId = addReference(unit, localRef.reference);
          const portId = addReference(unit, putPort.run);
          const index = localRef.index;
          nextVersion(unit);
          return {
            rep: "result",
            js: `fastPutLocalThen(${index}, ${written}, ${refId}, ${portId})`,
          };
        }
      }
      break;
    }
    case "UpdateValueThen": {
      if (
        args.length === 3 &&
        args[2].kind === "Apply" &&
        args[2].operator === "Ok@ESRuntime" &&
        args[2].args.length === 2
      ) {
        const isIncrement = compileArg(0).constant;
        const isPostfix = compileArg(1).constant;
        const localRef =
          typeof isIncrement === "boolean" && typeof isPostfix === "boolean"
            ? getMutableLocalReference(unit, scope, args[2].args[1])
            : undefined;
        const updatePort =
          localRef === undefined ? undefined : unit.natives.ports.get("UpdateValueThen");
        if (
          typeof isIncrement === "boolean" &&
          typeof isPostfix === "boolean" &&
          localRef !== undefined &&
          updatePort !== undefined
        ) {
          const state = convert(unit, compileExpression(unit, scope, args[2].args[0]), "state");
          const refId = addReference(unit, localRef.reference);
          const portId = addReference(unit, updatePort.run);
          const index = localRef.index;
          nextVersion(unit);
          return {
            rep: "result",
            js: `(${state}, fastUpdateLocal(${index}, ${isIncrement}, ${isPostfix}, ${refId}, ${portId}))`,
          };
        }
      }
      break;
    }
    case "CompoundThen": {
      if (args.length === 4 && args[2].kind === "String" && INLINE_BINARY_OPS.has(args[2].value)) {
        const localRef = getMutableLocalReference(unit, scope, args[0]);
        const compoundPort =
          localRef === undefined ? undefined : unit.natives.ports.get("CompoundThen");
        if (localRef !== undefined && compoundPort !== undefined) {
          const operator = args[2].value;
          const oldExpr = convert(unit, compileArg(1), "n");
          const rightExpr = convert(unit, compileArg(3), "result");
          const refId = addReference(unit, localRef.reference);
          const portId = addReference(unit, compoundPort.run);
          const index = localRef.index;
          nextVersion(unit);
          return {
            rep: "result",
            js: `fastCompoundLocal(${index}, ${oldExpr}, ${JSON.stringify(operator)}, ${rightExpr}, ${refId}, ${portId})`,
          };
        }
      }
      break;
    }
    case "ToBooleanValue": {
      if (args.length === 1) {
        const boolPort = unit.natives.ports.get("ToBooleanValue");
        if (boolPort !== undefined) {
          const value = convert(unit, compileArg(0), "n");
          const portId = addReference(unit, boolPort.run);
          return { rep: "raw", js: `fastToBoolean(${value}, ${portId})` };
        }
      }
      break;
    }
    case "IsStrictlyEqual": {
      if (args.length === 2) {
        const eqPort = unit.natives.ports.get("IsStrictlyEqual");
        if (eqPort !== undefined) {
          const left = convert(unit, compileArg(0), "n");
          const right = convert(unit, compileArg(1), "n");
          const portId = addReference(unit, eqPort.run);
          return { rep: "raw", js: `fastStrictEq(${left}, ${right}, ${portId})` };
        }
      }
      break;
    }
    case "UnaryThen": {
      if (args.length === 2 && args[0].kind === "String") {
        const operator = args[0].value;
        const unaryPort = unit.natives.ports.get("UnaryThen");
        if (
          unaryPort !== undefined &&
          (operator === "!" ||
            operator === "-" ||
            operator === "+" ||
            operator === "~" ||
            operator === "void")
        ) {
          const value = convert(unit, compileArg(1), "result");
          nextVersion(unit);
          if (operator === "void") {
            return { rep: "result", js: `fastVoidThen(${value})` };
          }
          const portId = addReference(unit, unaryPort.run);
          if (operator === "!") {
            return { rep: "result", js: `fastNotThen(${value}, ${portId})` };
          }
          return {
            rep: "result",
            js: `fastUnaryThen(${JSON.stringify(operator)}, ${value}, ${portId})`,
          };
        }
      }
      break;
    }
    case "UpdateEmptyThen": {
      if (args.length === 2) {
        const value = convert(unit, compileArg(0), "n");
        const result = convert(unit, compileArg(1), "result");
        nextVersion(unit);
        return { rep: "result", js: `fastUpdateEmptyThen(${value}, ${result})` };
      }
      break;
    }
    case "BinaryRightThen": {
      if (args.length === 3 && args[1].kind === "String" && INLINE_BINARY_OPS.has(args[1].value)) {
        const binaryPort = unit.natives.ports.get("BinaryRightThen");
        if (binaryPort !== undefined) {
          const operator = args[1].value;
          const left = convert(unit, compileArg(0), "n");
          const right = convert(unit, compileArg(2), "result");
          const portId = addReference(unit, binaryPort.run);
          nextVersion(unit);
          return {
            rep: "result",
            js: `fastBinaryThen(${left}, ${JSON.stringify(operator)}, ${right}, ${portId})`,
          };
        }
      }
      break;
    }
    case "RelationalRightThen": {
      if (
        args.length === 3 &&
        args[1].kind === "String" &&
        INLINE_RELATIONAL_OPS.has(args[1].value)
      ) {
        const relPort = unit.natives.ports.get("RelationalRightThen");
        if (relPort !== undefined) {
          const operator = args[1].value;
          const left = convert(unit, compileArg(0), "n");
          const right = convert(unit, compileArg(2), "result");
          const portId = addReference(unit, relPort.run);
          nextVersion(unit);
          return {
            rep: "result",
            js: `fastRelThen(${left}, ${JSON.stringify(operator)}, ${right}, ${portId})`,
          };
        }
      }
      break;
    }
    case "EqualityRightThen": {
      if (
        args.length === 3 &&
        args[1].kind === "String" &&
        (args[1].value === "===" || args[1].value === "!==")
      ) {
        const eqPort = unit.natives.ports.get("EqualityRightThen");
        if (eqPort !== undefined) {
          const operator = args[1].value;
          const left = convert(unit, compileArg(0), "n");
          const right = convert(unit, compileArg(2), "result");
          const portId = addReference(unit, eqPort.run);
          nextVersion(unit);
          return {
            rep: "result",
            js: `fastEqThen(${left}, ${JSON.stringify(operator)}, ${right}, ${portId})`,
          };
        }
      }
      break;
    }
    case "ResultThen": {
      if (args.length === 2) {
        const value = convert(unit, compileArg(0), "n");
        const result = convert(unit, compileArg(1), "result");
        nextVersion(unit);
        return { rep: "result", js: `fastResultThen(${value}, ${result})` };
      }
      break;
    }
    case "GetValueThen": {
      if (args.length === 1) {
        const getPort = unit.natives.ports.get("GetValue");
        if (getPort !== undefined) {
          const result = convert(unit, compileArg(0), "result");
          const portId = addReference(unit, getPort.run);
          nextVersion(unit);
          return { rep: "result", js: `fastGetValueThen(${result}, ${portId})` };
        }
      }
      break;
    }
    case "ForIncrementThen": {
      if (args.length === 4 && isLocal(args[1])) {
        const context = convert(unit, compileArg(0), "n");
        const value = convert(unit, compileArg(2), "n");
        const result = convert(unit, compileArg(3), "result");
        nextVersion(unit);
        return { rep: "result", js: `fastForIncrementThen(${context}, ${value}, ${result})` };
      }
      break;
    }
    case "RegExpCreate": {
      const source = getConstantUnits(unit, scope, args[1]);
      const flags = getConstantUnits(unit, scope, args[2]);
      if (source === undefined || flags === undefined) break;
      const slots = compileRegExpSlots(unit.natives.program, source, flags);
      if (slots === undefined) break;
      const state = convert(unit, compileArg(0), "state");
      nextVersion(unit);
      return { rep: "result", js: `(${state}, createRegExp(${addReference(unit, slots)}))` };
    }
    case "Arg": {
      const list = convert(unit, compileArg(0), "n");
      const index = convert(unit, compileArg(1), "raw");
      return { rep: "n", js: `getArgument(${list}, ${index})` };
    }
    case "Intrinsic": {
      const state = convert(unit, compileArg(0), "state");
      const nameArg = args[1];
      if (nameArg.kind === "String") {
        return {
          rep: "n",
          js: `(${state}, registers.nativeHeap.getIntrinsic(${JSON.stringify(nameArg.value)}))`,
        };
      }
      const intrinsic = convert(unit, compileArg(1), "raw");
      return {
        rep: "n",
        js: `(${state}, registers.nativeHeap.getIntrinsic(getString(${intrinsic})))`,
      };
    }
    default:
  }
  const sequenceOperator = SEQUENCE_OPERATORS.get(key);
  if (sequenceOperator !== undefined && getTlaDefinition(unit.natives.program, key) === undefined) {
    const values = args.map((_arg, index) => convert(unit, compileArg(index), "n"));
    return {
      rep: "raw",
      js: `${sequenceOperator}(${addReference(unit, unit.natives.program)}, ${values.join(", ")})`,
    };
  }
  const port = unit.natives.ports.get(name);
  if (port !== undefined && (key.endsWith("@ESRuntime") || MODEL_PORTS.has(key))) {
    if (port.params.length !== args.length) throw new TlaStepEngineFallback(`${name}'s arity`);
    const values = port.params.map((rep, index) => convert(unit, compileArg(index), rep));
    if (
      port.ret === "state" ||
      port.ret === "result" ||
      port.ret === "record" ||
      port.ret === "iterated"
    ) {
      nextVersion(unit);
    }
    return { rep: port.ret, js: `${addReference(unit, port.run)}(${values.join(", ")})` };
  }
  const definition = getTlaDefinition(unit.natives.program, key);
  if (key.endsWith("@ProgramCode") && definition?.kind === "Operator") {
    const existing = unit.natives.fragments.get(key);
    if (existing !== undefined) {
      if (existing !== null) return compileFragmentCall(unit, scope, args, existing);
    } else if (!definition.isRecursive && unit.branchDepth === 0 && unit.inlined < INLINED_MOST) {
      const inlined = inlineFragment(unit, scope, args, key, definition);
      if (inlined !== undefined) return inlined;
    } else if (isLazyResultCandidate(definition)) {
      return compileLazyFragmentCall(unit, scope, args, key);
    } else {
      const fragment = getFragment(unit.natives, key);
      if (fragment !== null) return compileFragmentCall(unit, scope, args, fragment);
    }
  }
  return compileCrossing(unit, scope, expression);
};

const INLINED_MOST = 64;

const getFrameSaving = (slot: number) =>
  `(registers.nativeHeap.getFrame(), L[${slot}] = new NSavedFrame(registers.nativeHeap.frame, registers.nativeHeap.frameTla))`;

const getParamScope = (unit: Unit, definition: Definition & { kind: "Operator" }) => {
  const scope = new Map<string, Local>();
  for (let index = 0; index < definition.params.length; index++) {
    const param = definition.params[index];
    if (param.arity > 0) throw new TlaStepEngineFallback("an operator parameter");
    scope.set(param.name, {
      slot: index === 0 ? 0 : unit.slotCount++,
      rep: index === 0 ? "state" : "n",
      version: unit.version,
      isEntryState: index === 0,
    });
  }
  if (definition.params[0]?.name !== "s") throw new TlaStepEngineFallback("a fragment of no state");
  return scope;
};

const compileInlinedBody = (
  unit: Unit,
  key: string,
  definition: Definition & { kind: "Operator" },
) => {
  const slotCount = unit.slotCount;
  const version = unit.version;
  const inlined = unit.inlined++;
  try {
    const body = compileExpression(unit, getParamScope(unit, definition), definition.body);
    unit.version = version;
    return { slotBase: slotCount - 1, body };
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${key}: ${error.message}`);
    unit.natives.fragments.set(key, null);
    unit.slotCount = slotCount;
    unit.version = version;
    unit.inlined = inlined;
    return undefined;
  }
};

const inlineFragment = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  key: string,
  definition: Definition & { kind: "Operator" },
): Code | undefined => {
  const entryFrameSlot = unit.entryFrameSlot;
  unit.entryFrameSlot = undefined;
  const inlined = compileInlinedBody(unit, key, definition);
  const frameSlot = unit.entryFrameSlot;
  unit.entryFrameSlot = entryFrameSlot;
  if (inlined === undefined) return undefined;
  const steps = args.map((argument, index) => {
    const value = convert(
      unit,
      compileExpression(unit, scope, argument),
      index === 0 ? "state" : "n",
    );
    return index === 0 ? value : `L[${inlined.slotBase + index}] = ${value}`;
  });
  const body = inlined.body;
  if (
    body.rep === "state" ||
    body.rep === "result" ||
    body.rep === "record" ||
    body.rep === "iterated"
  ) {
    nextVersion(unit);
  }
  if (frameSlot !== undefined) steps.push(getFrameSaving(frameSlot));
  steps.push(body.js);
  return { rep: body.rep, js: `(${steps.join(", ")})` };
};

const MODEL_PORTS = new Set([
  "ModelCall@ProgramCode",
  "PathCall@ProgramCode",
  "Completed@ProgramCode",
]);

interface LazyFragmentSlot {
  fragment: Fragment | null | undefined;
}

const isStoredResultNode = (code: StoredCodeView, node: number, depth: number): boolean => {
  if (depth > 8) return false;
  const kind = code.kinds[node];
  if (kind === CODE_KINDS.Apply) return true;
  if (kind === CODE_KINDS.Let) {
    const count = code.counts[node];
    return (
      count > 0 && isStoredResultNode(code, code.operands[code.firsts[node] + count - 1], depth + 1)
    );
  }
  if (kind === CODE_KINDS.If) {
    const first = code.firsts[node];
    return (
      isStoredResultNode(code, code.operands[first + 1], depth + 1) ||
      isStoredResultNode(code, code.operands[first + 2], depth + 1)
    );
  }
  if (kind === CODE_KINDS.Case) {
    const first = code.firsts[node];
    const count = code.counts[node];
    return count >= 2 && isStoredResultNode(code, code.operands[first + 1], depth + 1);
  }
  return false;
};

const isLazyResultCandidate = (definition: Definition & { kind: "Operator" }): boolean => {
  if (definition.params.length === 0 || definition.params[0].name !== "s") return false;
  for (let index = 0; index < definition.params.length; index++) {
    if (definition.params[index].arity > 0) return false;
  }
  const lazy = getLazyStoredBody(definition);
  if (lazy === undefined) return false;
  return isStoredResultNode(lazy.stored.code, lazy.stored.bodyNodes[lazy.tree], 0);
};

const resolveLazyFragment = (
  natives: NativePorts,
  slot: LazyFragmentSlot,
  key: string,
): Fragment | null => {
  const fragment = getFragment(natives, key);
  const usable = fragment !== null && fragment.rep === "result" ? fragment : null;
  slot.fragment = usable;
  return usable;
};

const LOCAL_VALUE_REPS: Rep[] = ["state", "raw", "raw"];
const LAZY_REPS_CACHE: Rep[][] = [
  [],
  ["state"],
  ["state", "n"],
  ["state", "n", "n"],
  ["state", "n", "n", "n"],
  ["state", "n", "n", "n", "n"],
];

const getLazyReps = (count: number): Rep[] =>
  count < LAZY_REPS_CACHE.length
    ? LAZY_REPS_CACHE[count]
    : Array.from({ length: count }, (_item, index): Rep => (index === 0 ? "state" : "n"));

const callLazy2 = (
  slot: LazyFragmentSlot,
  natives: NativePorts,
  key: string,
  reps: Rep[],
  arg0: Slot,
  arg1: Slot,
): Slot => {
  const frag =
    slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(natives, slot, key);
  if (frag === null) return crossResult(natives.program, key, reps, [arg0, arg1]);
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = arg0;
  inner[1] = arg1;
  return frag.run(inner);
};

const callLazy3 = (
  slot: LazyFragmentSlot,
  natives: NativePorts,
  key: string,
  reps: Rep[],
  arg0: Slot,
  arg1: Slot,
  arg2: Slot,
): Slot => {
  const frag =
    slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(natives, slot, key);
  if (frag === null) return crossResult(natives.program, key, reps, [arg0, arg1, arg2]);
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = arg0;
  inner[1] = arg1;
  inner[2] = arg2;
  return frag.run(inner);
};

const callLazyN = (
  slot: LazyFragmentSlot,
  natives: NativePorts,
  key: string,
  reps: Rep[],
  args: Slot[],
): Slot => {
  const frag =
    slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(natives, slot, key);
  if (frag === null) return crossResult(natives.program, key, reps, args);
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  for (let index = 0; index < args.length; index++) inner[index] = args[index];
  return frag.run(inner);
};

const callFrag2 = (frag: Fragment, arg0: Slot, arg1: Slot): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = arg0;
  inner[1] = arg1;
  return frag.run(inner);
};

const callFrag3 = (frag: Fragment, arg0: Slot, arg1: Slot, arg2: Slot): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = arg0;
  inner[1] = arg1;
  inner[2] = arg2;
  return frag.run(inner);
};

const callFragN = (frag: Fragment, args: Slot[]): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  for (let index = 0; index < args.length; index++) inner[index] = args[index];
  return frag.run(inner);
};

const fastSetFrameSlot = (index: Slot, value: Slot): typeof STATE => {
  const heap = registers.nativeHeap;
  const frame = heap.getFrame();
  const slot = getNumber(index) - 1;
  const written = toNative(value);
  if (slot >= 0 && slot < frame.length) frame[slot] = written;
  heap.frameTla = undefined;
  return STATE;
};

const fastRestoreFrame = (result: Slot, locals: Slot[], slot: number): Slot => {
  const heap = registers.nativeHeap;
  const saved = locals[slot];
  if (!(saved instanceof NSavedFrame)) throw new TlaStepEngineFallback("an unsaved frame");
  heap.frame = saved.frame;
  heap.frameTla = saved.frameTla;
  return result;
};

const fastLocalValue = (
  index: number,
  program: Program,
  key: string,
  reps: Rep[],
  nameValue: Slot,
): Slot => {
  const heap = registers.nativeHeap;
  const found = (heap.frame ?? heap.getFrame())[index];
  return found === EMPTY
    ? cross(program, key, reps, "result", [STATE, index + 1, nameValue])
    : found;
};

const fastPutLocal = (
  index: number,
  value: NativeValue,
  reference: NRef,
  port: (...args: unknown[]) => Slot,
): Slot => {
  const heap = registers.nativeHeap;
  const frame = heap.frame ?? heap.getFrame();
  if (index < frame.length && frame[index] !== EMPTY) {
    frame[index] = value;
    heap.frameTla = undefined;
    return EMPTY;
  }
  return port(STATE, reference, value);
};

const fastPutLocalThen = (
  index: number,
  value: Slot,
  reference: NRef,
  port: (...args: unknown[]) => Slot,
): Slot => {
  if (value === ABRUPT) return ABRUPT;
  const heap = registers.nativeHeap;
  const frame = heap.frame ?? heap.getFrame();
  if (index < frame.length && frame[index] !== EMPTY) {
    frame[index] = toNative(value);
    heap.frameTla = undefined;
    return value;
  }
  return port(reference, value);
};

const fastUpdateLocal = (
  index: number,
  isIncrement: boolean,
  isPostfix: boolean,
  reference: NRef,
  port: (...args: unknown[]) => Slot,
): Slot => {
  const heap = registers.nativeHeap;
  const frame = heap.frame ?? heap.getFrame();
  if (index < frame.length) {
    const old = frame[index];
    if (typeof old === "number") {
      const updated = isIncrement ? old + 1 : old - 1;
      frame[index] = updated;
      heap.frameTla = undefined;
      return isPostfix ? old : updated;
    }
  }
  return port(isIncrement, isPostfix, reference);
};

const applyNumericBinary = (left: number, operator: string, right: number): number => {
  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return left / right;
    case "%":
      return left % right;
    case "<<":
      return left << right;
    case ">>":
      return left >> right;
    case ">>>":
      return left >>> right;
    case "&":
      return left & right;
    case "^":
      return left ^ right;
    default:
      return left | right;
  }
};

const fastCompoundLocal = (
  index: number,
  old: NativeValue,
  operator: string,
  right: Slot,
  reference: NRef,
  port: (...args: unknown[]) => Slot,
): Slot => {
  if (right === ABRUPT) return ABRUPT;
  if (typeof old === "number" && typeof right === "number") {
    const updated = applyNumericBinary(old, operator, right);
    const heap = registers.nativeHeap;
    const frame = heap.frame ?? heap.getFrame();
    if (index < frame.length && frame[index] !== EMPTY) {
      frame[index] = updated;
      heap.frameTla = undefined;
      return updated;
    }
  }
  return port(reference, old, operator, right);
};

const fastToBoolean = (value: NativeValue, port: (value: NativeValue) => boolean): boolean =>
  typeof value === "boolean" ? value : port(value);

const fastStrictEq = (
  left: NativeValue,
  right: NativeValue,
  port: (left: NativeValue, right: NativeValue) => boolean,
): boolean => {
  if (
    (typeof left === "number" && typeof right === "number") ||
    (typeof left === "string" && typeof right === "string") ||
    (typeof left === "boolean" && typeof right === "boolean")
  ) {
    return left === right;
  }
  return port(left, right);
};

const fastVoidThen = (value: Slot): Slot => (value === ABRUPT ? ABRUPT : undefined);

const fastNotThen = (value: Slot, port: (operator: string, value: Slot) => Slot): Slot => {
  if (value === ABRUPT) return ABRUPT;
  return typeof value === "boolean" ? !value : port("!", value);
};

const fastUnaryThen = (
  operator: string,
  value: Slot,
  port: (operator: string, value: Slot) => Slot,
): Slot => {
  if (value === ABRUPT) return ABRUPT;
  if (typeof value === "number") {
    if (operator === "-") return -value;
    if (operator === "+") return value;
    return ~value;
  }
  return port(operator, value);
};

const fastUpdateEmptyThen = (value: NativeValue, result: Slot): Slot => {
  if (result !== ABRUPT) return result === EMPTY ? value : result;
  const completion = registers.nativeHeap.completion;
  return completion.value === EMPTY
    ? abrupt(new NCompletion(completion.type, toNative(value), completion.target))
    : ABRUPT;
};

const fastBinaryThen = (
  left: NativeValue,
  operator: string,
  right: Slot,
  port: (left: NativeValue, operator: string, right: Slot) => Slot,
): Slot => {
  if (right === ABRUPT) return ABRUPT;
  if (typeof left === "number" && typeof right === "number") {
    return applyNumericBinary(left, operator, right);
  }
  return port(left, operator, right);
};

const fastRelThen = (
  left: NativeValue,
  operator: string,
  right: Slot,
  port: (left: NativeValue, operator: string, right: Slot) => Slot,
): Slot => {
  if (right === ABRUPT) return ABRUPT;
  if (
    (typeof left === "number" && typeof right === "number") ||
    (typeof left === "string" && typeof right === "string")
  ) {
    if (operator === "<") return left < right;
    if (operator === ">") return left > right;
    if (operator === "<=") return left <= right;
    return left >= right;
  }
  return port(left, operator, right);
};

const fastEqThen = (
  left: NativeValue,
  operator: string,
  right: Slot,
  port: (left: NativeValue, operator: string, right: Slot) => Slot,
): Slot => {
  if (right === ABRUPT) return ABRUPT;
  if (
    (typeof left === "number" && typeof right === "number") ||
    (typeof left === "string" && typeof right === "string") ||
    (typeof left === "boolean" && typeof right === "boolean")
  ) {
    return operator === "===" ? left === right : left !== right;
  }
  return port(left, operator, right);
};

const fastResultThen = (value: NativeValue, result: Slot): Slot =>
  result === ABRUPT ? ABRUPT : value;

const fastGetValueThen = (value: Slot, port: (state: typeof STATE, ref: NRef) => Slot): Slot => {
  if (value === ABRUPT) return ABRUPT;
  return value instanceof NRef ? port(STATE, value) : value;
};

const fastForIncrementThen = (context: NativeValue, value: NativeValue, result: Slot): Slot => {
  if (result === ABRUPT) return ABRUPT;
  const heap = registers.nativeHeap;
  const completion = heap.iterateCompletion;
  completion.value = value;
  completion.target = registers.constants.empty;
  completion.ctx = context;
  heap.completion = completion;
  return ABRUPT;
};

const compileLazyFragmentCall = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  key: string,
): Code => {
  const reps = getLazyReps(args.length);
  const values = args.map((argument, index) =>
    convert(unit, compileExpression(unit, scope, argument), reps[index]),
  );
  nextVersion(unit);
  unit.isCrossing = true;
  const slot: LazyFragmentSlot = { fragment: undefined };
  const slotRef = addReference(unit, slot);
  const nativesRef = addReference(unit, unit.natives);
  const repsRef = addReference(unit, reps);
  const keyText = JSON.stringify(key);
  if (values.length === 2) {
    return {
      rep: "result",
      js: `callLazy2(${slotRef}, ${nativesRef}, ${keyText}, ${repsRef}, ${values[0]}, ${values[1]})`,
    };
  }
  if (values.length === 3) {
    return {
      rep: "result",
      js: `callLazy3(${slotRef}, ${nativesRef}, ${keyText}, ${repsRef}, ${values[0]}, ${values[1]}, ${values[2]})`,
    };
  }
  return {
    rep: "result",
    js: `callLazyN(${slotRef}, ${nativesRef}, ${keyText}, ${repsRef}, [${values.join(", ")}])`,
  };
};

const compileFragmentCall = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  fragment: Fragment,
): Code => {
  const values = args.map((argument, index) =>
    convert(unit, compileExpression(unit, scope, argument), index === 0 ? "state" : "n"),
  );
  if (
    fragment.rep === "state" ||
    fragment.rep === "result" ||
    fragment.rep === "record" ||
    fragment.rep === "iterated"
  ) {
    nextVersion(unit);
  }
  unit.isCrossing ||= fragment.isCrossing;
  const callee = addReference(unit, fragment);
  if (values.length === 2) {
    return { rep: fragment.rep, js: `callFrag2(${callee}, ${values[0]}, ${values[1]})` };
  }
  if (values.length === 3) {
    return {
      rep: fragment.rep,
      js: `callFrag3(${callee}, ${values[0]}, ${values[1]}, ${values[2]})`,
    };
  }
  return { rep: fragment.rep, js: `callFragN(${callee}, [${values.join(", ")}])` };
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
    unit.natives.program,
    key,
    reps.map((rep) => KIND_OF[rep]),
  );
  if (kind === undefined) throw new TlaStepEngineFallback(`${key} of an unknown kind`);
  const result = REP_OF[kind];
  const program = addReference(unit, unit.natives.program);
  const repsJs = addReference(unit, reps);
  const values = `[${codes.map((code) => code.js).join(", ")}]`;
  if (result !== "n") nextVersion(unit);
  const isPure = !reps.includes("state") && !reps.includes("result") && result === "n";
  unit.isCrossing ||= !isPure;
  if (isPure) addCount(counts.pureCrossingSites, key);
  return isPure
    ? { rep: "raw", js: `callPure(${program}, ${JSON.stringify(key)}, ${repsJs}, ${values})` }
    : {
        rep: result,
        js: `cross(${program}, ${JSON.stringify(key)}, ${repsJs}, ${JSON.stringify(result)}, ${values})`,
      };
};

const HELPERS = {
  ABRUPT,
  STATE,
  EMPTY,
  registers,
  NCompletion,
  NCtx,
  NRecord,
  NRef,
  NSavedFrame,
  TlaStepEngineFallback,
  evaluatePure,
  isHeapEqual,
  adoptResult,
  toNative,
  toValue,
  toObject,
  toCompletion,
  fromTla,
  numberFromTla,
  toRaw,
  unitsToNames,
  unitsToString,
  getString,
  getNumber,
  getType,
  getField,
  getFieldOf,
  createField,
  FIELDS,
  applyFunction,
  createRecord,
  updateFunction,
  abrupt,
  isElementOf,
  createRegExp,
  tryFinallyThen,
  getResultCompletion,
  loopContinues,
  cross,
  crossResult,
  resolveLazyFragment,
  readResult,
  readVal,
  getVal,
  isSame,
  toBoolean,
  getRawEquand,
  unwrapRaw,
  getRecordField,
  fromIteratedCompletion,
  getIteratedResult,
  getIteratedVal,
  readField,
  getArgument,
  setFrame,
  callPure,
  getSequenceLength,
  getSequenceHead,
  getSequenceTail,
  concatSequences,
  callLazy2,
  callLazy3,
  callLazyN,
  callFrag2,
  callFrag3,
  callFragN,
  fastSetFrameSlot,
  fastRestoreFrame,
  fastLocalValue,
  fastPutLocal,
  fastPutLocalThen,
  fastUpdateLocal,
  fastCompoundLocal,
  fastToBoolean,
  fastStrictEq,
  fastVoidThen,
  fastNotThen,
  fastUnaryThen,
  fastUpdateEmptyThen,
  fastBinaryThen,
  fastRelThen,
  fastEqThen,
  fastResultThen,
  fastGetValueThen,
  fastForIncrementThen,
};

const INLINE_BINARY_OPS = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "&", "^", "|"]);

const INLINE_RELATIONAL_OPS = new Set(["<", ">", "<=", ">="]);

const FIELDS_BY_NAME: ReadonlyMap<string, Field> = new Map(Object.entries(FIELDS));
const HELPER_PARAM_STRING = `${Object.keys(HELPERS).join(",")},references`;
const HELPER_VALUES = Object.values(HELPERS);
const FACTORY_ARGS: unknown[] = [...HELPER_VALUES, undefined];

export const getFragment = (natives: NativePorts, key: string): Fragment | null => {
  const found = natives.fragments.get(key);
  if (found !== undefined) return found;
  const definition = getTlaDefinition(natives.program, key);
  if (definition?.kind !== "Operator") return null;
  const rep =
    definition.isRecursive &&
    inferKind(
      natives.program,
      key,
      definition.params.map((_param, index): Kind => (index === 0 ? "state" : "value")),
    ) === "record"
      ? "record"
      : "result";
  const placeholder: Fragment = {
    rep,
    slotCount: 0,
    arity: 0,
    isCrossing: false,
    run: () => ABRUPT,
  };
  natives.fragments.set(key, placeholder);
  let compiled: Fragment | null = null;
  try {
    compiled = compileFragment(natives, key, definition);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${key}: ${error.message}`);
  }
  if (compiled !== null && compiled.rep !== rep && referencesOperator(definition.body, key)) {
    compiled = null;
  }
  if (compiled === null) {
    natives.fragments.set(key, null);
    return null;
  }
  placeholder.rep = compiled.rep;
  placeholder.slotCount = compiled.slotCount;
  placeholder.arity = compiled.arity;
  placeholder.isCrossing = compiled.isCrossing;
  placeholder.run = compiled.run;
  natives.fragments.set(key, placeholder);
  return placeholder;
};

const compileFragment = (
  natives: NativePorts,
  key: string,
  definition: Definition & { kind: "Operator" },
): Fragment => {
  if (!natives.program.context.environment.isCodeGenerationAllowed) {
    throw new TlaStepEngineFallback("a fragment where code generation isn't allowed");
  }
  const unit: Unit = {
    natives,
    slotCount: 1,
    version: 0,
    versions: 0,
    entryFrameSlot: undefined,
    references: [],
    refIds: new Map(),
    isCrossing: false,
    functions: [],
    inlined: 0,
    branchDepth: 0,
  };
  const scope = getParamScope(unit, definition);
  const body = compileExpression(unit, scope, definition.body);
  const frameSlot = unit.entryFrameSlot;
  const saving = frameSlot === undefined ? "" : `${getFrameSaving(frameSlot)}; `;
  const result = body.rep === "raw" ? `fromTla(toValue(${body.js}))` : body.js;
  const refDecls =
    unit.references.length === 0
      ? ""
      : `${unit.references.map((_reference, index) => `const r${index} = references[${index}];`).join(" ")}\n`;
  const source = `"use strict"; ${refDecls}${unit.functions.join("\n")}
return function native_${key.replace(/\W/g, "_")}(L) { ${saving}return ${result}; };`;
  // eslint-disable-next-line no-new-func
  const factory = new Function(HELPER_PARAM_STRING, source);
  const refSlot = FACTORY_ARGS.length - 1;
  FACTORY_ARGS[refSlot] = unit.references;
  const run: Run = factory.apply(undefined, FACTORY_ARGS);
  FACTORY_ARGS[refSlot] = undefined;
  return {
    rep: body.rep === "raw" ? "n" : body.rep,
    slotCount: unit.slotCount,
    arity: definition.params.length,
    isCrossing: unit.isCrossing,
    run,
  };
};

export const getCode = (natives: NativePorts, id: number) =>
  getDispatched(natives, natives.calls, "ProgramCallCode@ProgramCode", [0, 0, 0, 0, id], id);

export const getHookFragment = (natives: NativePorts, hook: string, args: Value[], id: number) => {
  if (hook === "ProgramRunBody@ProgramCode") {
    return getDispatched(natives, natives.bodies, hook, args, id);
  }
  const found = natives.declarations.get(id);
  if (found !== undefined) return found;
  const key = resolveDispatch(natives, hook, args);
  const fragment = key === null ? null : getFragment(natives, key);
  natives.declarations.set(id, fragment);
  return fragment;
};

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
    getNumber(getField(loop, FIELDS.id)),
  );
  const loopValue = fromTla(loop);
  let context = initialContext;
  let value = start;
  let mark = 0;
  let remaining = 1;
  let before: Value | undefined;
  // eslint-disable-next-line unicorn/no-new-array
  const locals = fragment === null ? undefined : new Array<Slot>(fragment.slotCount);
  if (locals !== undefined) {
    locals[0] = STATE;
    locals[2] = loopValue;
  }
  for (;;) {
    let result: NativeValue | typeof ABRUPT;
    if (fragment === null || locals === undefined) {
      result = crossResult(
        natives.program,
        "ProgramLoopIteration@ProgramCode",
        ["state", "n", "raw", "n"],
        [STATE, context, loop, value],
      );
    } else {
      locals[1] = context;
      locals[3] = value;
      result = toResult(fragment.run(locals));
    }
    if (result !== ABRUPT) return result;
    const completion = registers.nativeHeap.completion;
    if (completion.type !== "iterate") return ABRUPT;
    context = completion.ctx;
    value = completion.value;
    if (--remaining !== 0) continue;
    if (mark >= FIRST_REPEAT_MARK - 1) {
      const after = createTuple([registers.nativeHeap.materialize(), toTla(context), toTla(value)]);
      if (before !== undefined && valuesEqual(before, after)) {
        return crossResult(
          natives.program,
          "LoopFrom@ESRuntime",
          ["state", "n", "raw", "n", "raw"],
          [STATE, context, loop, value, mark],
        );
      }
      before = after;
    }
    mark++;
    remaining = 2 ** mark;
  }
};
