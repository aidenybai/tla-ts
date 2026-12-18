import {
  getChildren,
  type Bound,
  type Definition,
  type ExceptPathStep,
  type Expression,
  type OperatorDefinition,
  type SourceLocation,
  type SourceRange,
} from "../ast";
import { getIntegerTuple } from "../codegen";
import { bindValue, evaluate, type Scope } from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import {
  CODE_KINDS,
  getLazyStoredBody,
  getStoredBody,
  type LazyStoredCode,
  type StoredCodeView,
} from "../lazy-body";
import { DEFINITION_RESOLUTION, LOCAL_RESOLUTION } from "../resolve";
import {
  applyFunction,
  createEnumeratedSet,
  createRecord,
  createTuple,
  EMPTY_SET,
  getFunctionClass,
  getSequenceElements,
  isElementOf,
  stringToUnits,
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

type DirectRun = (helpers: unknown, references: unknown[], locals: Slot[]) => Slot;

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
  isNormal?: boolean;
  isBool?: boolean;
}

interface Local {
  slot: number;
  rep: Rep;
  version: number;
  isEntryState?: boolean;
  isNormal?: boolean;
}

interface Unit {
  exceptAt?: number;
  natives: NativePorts;
  slotCount: number;
  version: number;
  versions: number;
  entryFrameSlot: number | undefined;
  references: unknown[];
  refIds: Map<unknown, string> | undefined;
  functions: string[];
  isCrossing: boolean;
  inlined: number;
  branchDepth: number;
  scopeUndoNames: string[];
  scopeUndoPrev: (Local | undefined)[];
}

export interface Fragment {
  rep: Rep;
  slotCount: number;
  arity: number;
  isCrossing: boolean;
  refs: unknown[];
  run: DirectRun;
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
  templates: Map<string, DirectRun>;
  calls: (Fragment | null)[];
  callKeys: (string | null)[];
  bodies: (Fragment | null)[];
  declarations: Map<number, Fragment | null>;
  instantiations: (Fragment | null)[];
  instantiationKeys: (string | null)[];
  iterations: (Fragment | null)[];
  iterationKeys: (string | null)[];
  fastBodyState?: FastBodyBuilderState;
}

const resolveStoredDispatch = (
  natives: NativePorts,
  definition: Definition & { kind: "Operator" },
  args: Value[],
): string | null | undefined => {
  const lazy = getStoredBody(definition);
  if (lazy === undefined) return undefined;
  const code = lazy.stored.code;
  const params = definition.params;
  const paramCount = params.length;
  let node = lazy.stored.bodyNodes[lazy.tree];
  while (code.kinds[node] === CODE_KINDS.If) {
    const first = code.firsts[node];
    const condition = code.operands[first];
    if (
      code.kinds[condition] !== CODE_KINDS.Apply ||
      code.counts[condition] !== 2 ||
      code.texts[code.names[condition]] !== "<="
    ) {
      return undefined;
    }
    const conditionFirst = code.firsts[condition];
    const left = code.operands[conditionFirst];
    const right = code.operands[conditionFirst + 1];
    if (code.kinds[right] !== CODE_KINDS.Number) return undefined;
    const limit = Number(code.texts[code.names[right]]);
    let value: Value | undefined;
    if (code.kinds[left] === CODE_KINDS.Identifier) {
      const targetName = code.texts[code.names[left]];
      for (let index = 1; index < paramCount; index++) {
        if (params[index].name === targetName) {
          value = args[index];
          break;
        }
      }
    } else if (code.kinds[left] === CODE_KINDS.FieldAccess) {
      const record = code.operands[code.firsts[left]];
      if (code.kinds[record] !== CODE_KINDS.Identifier) return undefined;
      const recordName = code.texts[code.names[record]];
      const fieldName = code.texts[code.names[left]];
      for (let index = 1; index < paramCount; index++) {
        if (params[index].name === recordName) {
          const field = FIELDS_BY_NAME.get(fieldName) ?? createField(fieldName);
          value = getField(args[index], field);
          break;
        }
      }
    } else {
      return undefined;
    }
    if (typeof value !== "number") return undefined;
    node = value <= limit ? code.operands[first + 1] : code.operands[first + 2];
  }
  if (code.kinds[node] !== CODE_KINDS.Apply) return null;
  const count = code.counts[node];
  if (count > paramCount) return null;
  const first = code.firsts[node];
  for (let index = 0; index < count; index++) {
    const argument = code.operands[first + index];
    if (
      code.kinds[argument] !== CODE_KINDS.Identifier ||
      code.texts[code.names[argument]] !== params[index].name
    ) {
      return null;
    }
  }
  const operator = code.texts[code.names[node]];
  const qualified = `${operator}@ProgramCode`;
  return getTlaDefinition(natives.program, qualified) !== undefined ? qualified : undefined;
};

const resolveDispatch = (natives: NativePorts, hook: string, args: Value[]) => {
  const definition = getTlaDefinition(natives.program, hook);
  let resolved: string | null = null;
  if (definition?.kind === "Operator") {
    const stored = resolveStoredDispatch(natives, definition, args);
    if (stored !== undefined) return stored;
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
  keys: (string | null)[] | undefined,
  hook: string,
  args: Value[],
  id: number,
) => {
  const found = table[id];
  if (found !== undefined) return found;
  const key = resolveDispatch(natives, hook, args);
  if (keys !== undefined) keys[id] = key;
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

const LOCAL_SLOTS = Array.from({ length: 512 }, (_unused, index) => `L[${index}]`);
const REF_SLOTS = Array.from({ length: 512 }, (_unused, index) => `R[${index}]`);

const getLocalSlotJs = (slot: number) => (slot < 512 ? LOCAL_SLOTS[slot] : `L[${slot}]`);
const getRefSlotJs = (index: number) => (index < 512 ? REF_SLOTS[index] : `R[${index}]`);

const addReference = (unit: Unit, value: unknown): string => {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Object.is(value, -0)) return "(-0)";
    if (!Number.isFinite(value)) {
      return Number.isNaN(value) ? "NaN" : value > 0 ? "Infinity" : "(-Infinity)";
    }
  }
  const references = unit.references;
  const refIds = unit.refIds;
  if (refIds !== undefined) {
    const known = refIds.get(value);
    if (known !== undefined) return known;
    const name = getRefSlotJs(references.length);
    references.push(value);
    refIds.set(value, name);
    return name;
  }
  const length = references.length;
  for (let index = 0; index < length; index++) {
    if (references[index] === value) return getRefSlotJs(index);
  }
  const name = getRefSlotJs(length);
  references.push(value);
  if (length >= 15) {
    const map = new Map<unknown, string>();
    for (let index = 0; index <= length; index++) map.set(references[index], getRefSlotJs(index));
    unit.refIds = map;
  }
  return name;
};

const rollbackRefs = (unit: Unit, savedLen: number) => {
  const references = unit.references;
  if (references.length === savedLen) return;
  const refIds = unit.refIds;
  if (refIds !== undefined) {
    if (savedLen < 16) {
      unit.refIds = undefined;
    } else {
      for (let index = savedLen; index < references.length; index++) {
        refIds.delete(references[index]);
      }
    }
  }
  references.length = savedLen;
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
    return `H.ft(H.tv(${code.js}))`;
  }
  if (rep === "raw" && code.rep === "n") return `H.tr(H.tn(${code.js}))`;
  if (rep === "units") {
    if (code.constant !== undefined) {
      return addReference(unit, unitsToString(code.constant));
    }
    if (code.rep === "raw") return `H.unitsToString(H.toValue(${code.js}))`;
  }
  if (rep === "names") {
    return code.constant === undefined
      ? `H.unitsToNames(H.toValue(${convert(unit, code, "raw")}))`
      : addReference(unit, unitsToNames(code.constant));
  }
  if (rep === "result" && code.rep === "iterated") return `H.getIteratedResult(${code.js})`;
  if (rep === "result" && code.rep === "raw") return `H.adoptResult(H.toValue(${code.js}))`;
  if (
    rep === "state" &&
    (code.rep === "result" || code.rep === "record" || code.rep === "iterated")
  ) {
    return isPureSlotJs(code.js) ? "H.S" : `(${code.js},H.S)`;
  }
  throw new TlaStepEngineFallback(`a ${code.rep} where a ${rep} is`);
};

const isPureSlotJs = (code: string): boolean => {
  if (code === "H.S") return true;
  if (
    code.length < 4 ||
    code.charCodeAt(0) !== 76 ||
    code.charCodeAt(1) !== 91 ||
    code.charCodeAt(code.length - 1) !== 93
  ) {
    return false;
  }
  for (let index = 2; index < code.length - 1; index++) {
    const unit = code.charCodeAt(index);
    if (unit < 48 || unit > 57) return false;
  }
  return true;
};

const withState = (state: string, expression: string) =>
  state === "H.S" ? expression : `(${state},${expression})`;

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

const getIntrinsic = (name: string) => registers.nativeHeap.getIntrinsic(name);

const readFieldRaw = (value: Slot, field: Field) => {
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
    if (value instanceof Raw) return getFieldOf(value.value, field);
    if ("kind" in value && value.kind === "Function") return getFieldOf(value, field);
  }
  return getFieldOf(toTla(toNative(value)), field);
};

const readFieldNative = (value: Slot, field: Field) => {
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
    if (value instanceof Raw) return fromTla(getFieldOf(value.value, field));
    if ("kind" in value && value.kind === "Function") return fromTla(getFieldOf(value, field));
  }
  return fromTla(getFieldOf(toTla(toNative(value)), field));
};

const readField = (value: Slot, field: Field, isRaw: boolean) =>
  isRaw ? readFieldRaw(value, field) : readFieldNative(value, field);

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
  ["Len", "H.getSequenceLength"],
  ["Head", "H.getSequenceHead"],
  ["Tail", "H.getSequenceTail"],
  ["\\o", "H.concatSequences"],
]);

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
    return { rep: "state", js: "H.S" };
  }
  if (local.rep === "result") {
    if (local.version !== unit.version && !isValueOnly) {
      throw new TlaStepEngineFallback("a stale result");
    }
    return {
      rep: "result",
      js: local.isNormal ? getLocalSlotJs(slot) : `H.rr(L,${slot})`,
    };
  }
  if (local.rep === "iterated" && local.version !== unit.version && !isValueOnly) {
    throw new TlaStepEngineFallback("a stale iterated result");
  }
  return { rep: local.rep, js: getLocalSlotJs(slot) };
};

const compileCompletion = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): string => {
  if (expression.kind === "FieldAccess" && expression.field === "c" && isLocal(expression.record)) {
    const local = scope.get(getLocalName(expression.record));
    if (local?.rep !== "result") throw new TlaStepEngineFallback("a completion of another rep");
    return local.isNormal
      ? `new H.NCompletion("normal",H.tn(L[${local.slot}]),H.registers.constants.empty)`
      : `H.rc(L,${local.slot})`;
  }
  if (expression.kind === "Apply") {
    const name = getShortName(expression.operator);
    if (name === "Completion" && expression.args.length === 3) {
      const type = compileExpression(unit, scope, expression.args[0]);
      const value = convert(unit, compileExpression(unit, scope, expression.args[1]), "n");
      const target = convert(unit, compileExpression(unit, scope, expression.args[2]), "raw");
      const typeJs = convert(unit, type, "raw");
      return `new H.NCompletion(H.getString(${typeJs}),H.tn(${value}),H.tv(${target}))`;
    }
    if (name === "NormalCompletion" && expression.args.length === 1) {
      const value = convert(unit, compileExpression(unit, scope, expression.args[0]), "n");
      return `new H.NCompletion("normal",H.tn(${value}),H.registers.constants.empty)`;
    }
    if (name === "UpdateEmpty" && expression.args.length === 2) {
      const completion = compileCompletion(unit, scope, expression.args[0]);
      const value = convert(unit, compileExpression(unit, scope, expression.args[1]), "n");
      return `H.uc(${completion},${value})`;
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
    const prevLocal = scope.get(expression.bounds[0].pattern.name);
    scope.set(expression.bounds[0].pattern.name, { slot, rep: "raw", version: unit.version });
    let body: string;
    try {
      body = compileTruth(unit, scope, expression.body);
    } finally {
      if (prevLocal === undefined) scope.delete(expression.bounds[0].pattern.name);
      else scope.set(expression.bounds[0].pattern.name, prevLocal);
    }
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
      if (isLocal(args[0]) && scope.get(getLocalName(args[0]))?.isNormal === true) return "false";
      const result = compileExpression(unit, scope, args[0]);
      if (result.rep === "iterated") return `(${result.js}.completion!==undefined)`;
      if (result.rep !== "result") throw new TlaStepEngineFallback("IsAbrupt of another rep");
      return `(${result.js}===H.A)`;
    }
    if (name === "IsSuspended" && args.length === 1) {
      compileExpression(unit, scope, args[0]);
      return "false";
    }
    if (name === "\\in" && args.length === 2) {
      const element = convert(unit, compileExpression(unit, scope, args[0]), "raw");
      const set = convert(unit, compileExpression(unit, scope, args[1]), "raw");
      return `H.isElementOf(H.tv(${element}),H.tv(${set}))`;
    }
    const stateIndex = args.findIndex(
      (argument) => isLocal(argument) && scope.get(getLocalName(argument))?.rep === "state",
    );
    if ((name === "=" || name === "#") && args.length === 2 && stateIndex !== -1) {
      const state = compileLocal(unit, scope, getLocalName(args[stateIndex])).js;
      const other = convert(unit, compileExpression(unit, scope, args[1 - stateIndex]), "raw");
      return `${name === "=" ? "" : "!"}(${state},H.isHeapEqual(H.tv(${other})))`;
    }
    if ((name === "=" || name === "#") && args.length === 2) {
      const left = compileEquand(unit, scope, args[0]);
      const right = compileEquand(unit, scope, args[1]);
      const isLeftString =
        args[0].kind === "String" || (args[0].kind === "FieldAccess" && args[0].field === "type");
      const isRightString =
        args[1].kind === "String" || (args[1].kind === "FieldAccess" && args[1].field === "type");
      if (isLeftString && isRightString) {
        return `(${left}${name === "=" ? "===" : "!=="}${right})`;
      }
      return `${name === "=" ? "" : "!"}H.isSame(${left},${right})`;
    }
  }
  const code = compileExpression(unit, scope, expression);
  if (code.isBool) return code.js;
  return `H.bo(${convert(unit, code, "raw")})`;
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
    return `H.gt(H.tn(${convert(unit, compileExpression(unit, scope, expression.record), "n")}))`;
  }
  const code = compileExpression(unit, scope, expression);
  if (code.rep === "raw") {
    if (code.constant !== undefined) {
      const value = code.constant;
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? code.js
        : addReference(unit, toNativeConstant(value));
    }
    return `H.getRawEquand(${code.js})`;
  }
  return `H.unwrapRaw(${convert(unit, code, "n")})`;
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

const EMPTY_LOCATION: SourceLocation = { line: 0, column: 0 };
const EMPTY_RANGE: SourceRange = { module: "", start: EMPTY_LOCATION, end: EMPTY_LOCATION };
const EXCEPT_AT_NODE: Expression = { kind: "ExceptAt", location: EMPTY_LOCATION };

class FastUnitsTuple {
  readonly kind = "Tuple" as const;
  readonly text: string;
  readonly location = EMPTY_LOCATION;
  #elements: Expression[] | undefined;

  constructor(text: string) {
    this.text = text;
  }

  get elements(): Expression[] {
    if (this.#elements !== undefined) return this.#elements;
    const text = this.text;
    const elements: Expression[] = [];
    elements.length = text.length;
    for (let index = 0; index < text.length; index++) {
      elements[index] = {
        kind: "Number",
        value: text.charCodeAt(index),
        location: EMPTY_LOCATION,
      };
    }
    this.#elements = elements;
    return elements;
  }
}

interface FastBodyBuilderState {
  readonly stored: LazyStoredCode;
  readonly code: StoredCodeView;
  readonly accepted: NonNullable<LazyStoredCode["accepted"]>;
  readonly resolvedCache: (string | undefined)[];
  readonly localKinds: Int8Array;
  readonly savedIds: number[];
  readonly savedPrev: number[];
}

const EMPTY_EXPRESSIONS: Expression[] = [];

const getFastBodyState = (
  natives: NativePorts,
  stored: LazyStoredCode,
  accepted: NonNullable<LazyStoredCode["accepted"]>,
): FastBodyBuilderState => {
  const existing = natives.fastBodyState;
  if (existing !== undefined && existing.stored === stored) return existing;
  const textCount = stored.code.texts.length;
  let resolvedCache = stored.resolvedKeys;
  if (resolvedCache === undefined) {
    // eslint-disable-next-line unicorn/no-new-array
    resolvedCache = new Array<string | undefined>(textCount);
    stored.resolvedKeys = resolvedCache;
  }
  const state: FastBodyBuilderState = {
    stored,
    code: stored.code,
    accepted,
    resolvedCache,
    localKinds: new Int8Array(textCount),
    savedIds: [],
    savedPrev: [],
  };
  natives.fastBodyState = state;
  return state;
};

const pushFastLocal = (state: FastBodyBuilderState, textId: number, kind: number) => {
  state.savedIds.push(textId);
  state.savedPrev.push(state.localKinds[textId]);
  state.localKinds[textId] = kind;
};

const unwindFastLocals = (state: FastBodyBuilderState, depth: number) => {
  const savedIds = state.savedIds;
  const savedPrev = state.savedPrev;
  const localKinds = state.localKinds;
  for (let index = savedIds.length - 1; index >= depth; index--) {
    localKinds[savedIds[index]] = savedPrev[index];
  }
  savedIds.length = depth;
  savedPrev.length = depth;
};

const resolveFastGlobalName = (state: FastBodyBuilderState, textId: number): string => {
  let resolved = state.resolvedCache[textId];
  if (resolved !== undefined) return resolved;
  const rawName = state.code.texts[textId];
  const accepted = state.accepted;
  const isOwn =
    accepted.ownTextIds !== undefined
      ? accepted.ownTextIds[textId] === 1 ||
        (accepted.extraOwn !== undefined &&
          accepted.extraOwn.size > 0 &&
          accepted.extraOwn.has(rawName))
      : accepted.own.has(rawName);
  resolved = isOwn ? accepted.getKey(rawName) : (accepted.imported.get(rawName)?.key ?? rawName);
  state.resolvedCache[textId] = resolved;
  return resolved;
};

const buildFastList = (state: FastBodyBuilderState, start: number, count: number): Expression[] => {
  if (count === 0) return EMPTY_EXPRESSIONS;
  const operands = state.code.operands;
  if (count === 1) return [buildFastNode(state, operands[start])];
  if (count === 2) {
    return [buildFastNode(state, operands[start]), buildFastNode(state, operands[start + 1])];
  }
  if (count === 3) {
    return [
      buildFastNode(state, operands[start]),
      buildFastNode(state, operands[start + 1]),
      buildFastNode(state, operands[start + 2]),
    ];
  }
  const items: Expression[] = [];
  for (let index = 0; index < count; index++) {
    items.push(buildFastNode(state, operands[start + index]));
  }
  return items;
};

const buildFastNode = (state: FastBodyBuilderState, node: number): Expression => {
  const code = state.code;
  const kinds = code.kinds;
  const names = code.names;
  const firsts = code.firsts;
  const nodeCounts = code.counts;
  const operands = code.operands;
  const texts = code.texts;
  const first = firsts[node];
  const count = nodeCounts[node];
  switch (kinds[node]) {
    case CODE_KINDS.Number: {
      const text = texts[names[node]];
      return { kind: "Number", value: Number(text), text, location: EMPTY_LOCATION };
    }
    case CODE_KINDS.String:
      return { kind: "String", value: texts[names[node]], location: EMPTY_LOCATION };
    case CODE_KINDS.Identifier: {
      const textId = names[node];
      const localKind = state.localKinds[textId];
      if (localKind !== 0) {
        return {
          kind: "Identifier",
          name: texts[textId],
          resolution: localKind === 2 ? DEFINITION_RESOLUTION : LOCAL_RESOLUTION,
          location: EMPTY_LOCATION,
        };
      }
      return {
        kind: "Identifier",
        name: resolveFastGlobalName(state, textId),
        location: EMPTY_LOCATION,
      };
    }
    case CODE_KINDS.ExceptAt:
      return EXCEPT_AT_NODE;
    case CODE_KINDS.Apply: {
      const textId = names[node];
      const localKind = state.localKinds[textId];
      const args = buildFastList(state, first, count);
      if (localKind !== 0) {
        return {
          kind: "Apply",
          operator: texts[textId],
          args,
          resolution: localKind === 2 ? DEFINITION_RESOLUTION : LOCAL_RESOLUTION,
          location: EMPTY_LOCATION,
        };
      }
      return {
        kind: "Apply",
        operator: resolveFastGlobalName(state, textId),
        args,
        location: EMPTY_LOCATION,
      };
    }
    case CODE_KINDS.If:
      return {
        kind: "If",
        condition: buildFastNode(state, operands[first]),
        consequent: buildFastNode(state, operands[first + 1]),
        alternative: buildFastNode(state, operands[first + 2]),
        location: EMPTY_LOCATION,
      };
    case CODE_KINDS.Case: {
      const hasOther = names[node] === 1;
      const armCount = (count - (hasOther ? 1 : 0)) >> 1;
      const arms: { condition: Expression; body: Expression }[] = [];
      for (let arm = 0; arm < armCount; arm++) {
        arms.push({
          condition: buildFastNode(state, operands[first + 2 * arm]),
          body: buildFastNode(state, operands[first + 2 * arm + 1]),
        });
      }
      return {
        kind: "Case",
        arms,
        other: hasOther ? buildFastNode(state, operands[first + count - 1]) : undefined,
        location: EMPTY_LOCATION,
      };
    }
    case CODE_KINDS.Let: {
      const depth = state.savedIds.length;
      const definitionCount = count - 1;
      const innerDefinitions: OperatorDefinition[] = [];
      for (let index = 0; index < definitionCount; index++) {
        const innerNode = operands[first + index];
        const innerFirst = firsts[innerNode];
        const paramCount = nodeCounts[innerNode] - 1;
        const innerNameId = names[innerNode];
        const innerName = texts[innerNameId];
        const innerDepth = state.savedIds.length;
        const params: OperatorDefinition["params"] = [];
        for (let paramIndex = 0; paramIndex < paramCount; paramIndex++) {
          const paramId = names[operands[innerFirst + paramIndex]];
          pushFastLocal(state, paramId, 1);
          params.push({ name: texts[paramId], arity: 0, location: EMPTY_LOCATION });
        }
        const innerBody = buildFastNode(state, operands[innerFirst + paramCount]);
        unwindFastLocals(state, innerDepth);
        pushFastLocal(state, innerNameId, 2);
        innerDefinitions.push({
          kind: "Operator",
          name: innerName,
          params,
          body: innerBody,
          isLocal: false,
          isRecursive: false,
          location: EMPTY_LOCATION,
        });
      }
      const letBody = buildFastNode(state, operands[first + definitionCount]);
      unwindFastLocals(state, depth);
      return {
        kind: "Let",
        definitions: innerDefinitions,
        body: letBody,
        location: EMPTY_LOCATION,
      };
    }
    case CODE_KINDS.Units:
      return new FastUnitsTuple(texts[names[node]]);
    case CODE_KINDS.Tuple:
      return {
        kind: "Tuple",
        elements: buildFastList(state, first, count),
        location: EMPTY_LOCATION,
      };
    case CODE_KINDS.SetEnumeration:
      return {
        kind: "SetEnumeration",
        elements: buildFastList(state, first, count),
        location: EMPTY_LOCATION,
      };
    case CODE_KINDS.Record: {
      const fields: { name: string; value: Expression; location: SourceLocation }[] = [];
      for (let index = 0; index < count; index++) {
        const field = operands[first + index];
        fields.push({
          name: texts[names[field]],
          value: buildFastNode(state, operands[firsts[field]]),
          location: EMPTY_LOCATION,
        });
      }
      return { kind: "Record", fields, location: EMPTY_LOCATION };
    }
    case CODE_KINDS.Except: {
      const target = buildFastNode(state, operands[first]);
      const updateCount = count - 1;
      const updates: { path: ExceptPathStep[]; value: Expression; range: SourceRange }[] = [];
      for (let updateIndex = 0; updateIndex < updateCount; updateIndex++) {
        const update = operands[first + 1 + updateIndex];
        const updateFirst = firsts[update];
        const stepCount = nodeCounts[update] - 1;
        const path: ExceptPathStep[] = [];
        for (let stepIndex = 0; stepIndex < stepCount; stepIndex++) {
          const step = operands[updateFirst + stepIndex];
          if (kinds[step] === CODE_KINDS.FieldStep) {
            path.push({ kind: "Field", name: texts[names[step]] });
          } else {
            path.push({
              kind: "Index",
              args: buildFastList(state, firsts[step], nodeCounts[step]),
              tupleRange: EMPTY_RANGE,
            });
          }
        }
        updates.push({
          path,
          value: buildFastNode(state, operands[updateFirst + stepCount]),
          range: EMPTY_RANGE,
        });
      }
      return { kind: "Except", function: target, updates, location: EMPTY_LOCATION };
    }
    case CODE_KINDS.FunctionApplication:
      return {
        kind: "FunctionApplication",
        function: buildFastNode(state, operands[first]),
        args: buildFastList(state, first + 1, count - 1),
        location: EMPTY_LOCATION,
      };
    case CODE_KINDS.FieldAccess:
      return {
        kind: "FieldAccess",
        record: buildFastNode(state, operands[first]),
        field: texts[names[node]],
        location: EMPTY_LOCATION,
      };
    case CODE_KINDS.FunctionConstruction:
    case CODE_KINDS.Exists: {
      const boundCount = count - 1;
      const bounds: Bound[] = [];
      const depth = state.savedIds.length;
      for (let index = 0; index < boundCount; index++) {
        const bound = operands[first + index];
        bounds.push({
          pattern: { kind: "Name", name: texts[names[bound]] },
          set: buildFastNode(state, operands[firsts[bound]]),
        });
      }
      for (let index = 0; index < boundCount; index++) {
        pushFastLocal(state, names[operands[first + index]], 1);
      }
      const body = buildFastNode(state, operands[first + boundCount]);
      unwindFastLocals(state, depth);
      return kinds[node] === CODE_KINDS.FunctionConstruction
        ? { kind: "FunctionConstruction", bounds, body, location: EMPTY_LOCATION }
        : { kind: "Exists", bounds, body, location: EMPTY_LOCATION };
    }
    default:
      throw new TlaStepEngineFallback(`stored node kind ${kinds[node]}`);
  }
};

const getFastDefinitionBody = (
  natives: NativePorts,
  definition: Definition & { kind: "Operator" },
): Expression => {
  const lazy = getLazyStoredBody(definition);
  if (lazy === undefined) return definition.body;
  const stored = lazy.stored;
  const accepted = stored.accepted;
  if (accepted === undefined) return definition.body;
  const state = getFastBodyState(natives, stored, accepted);
  const defNode = stored.definitionNodes[lazy.tree];
  const code = stored.code;
  const first = code.firsts[defNode];
  const paramCount = code.counts[defNode] - 1;
  const depth = state.savedIds.length;
  for (let index = 0; index < paramCount; index++) {
    pushFastLocal(state, code.names[code.operands[first + index]], 1);
  }
  try {
    return buildFastNode(state, stored.bodyNodes[lazy.tree]);
  } finally {
    unwindFastLocals(state, depth);
  }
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
      if (expression instanceof FastUnitsTuple) return raw(unit, stringToUnits(expression.text));
      const constant = getIntegerTuple(expression.elements);
      if (constant !== undefined) return raw(unit, constant);
      const count = expression.elements.length;
      const savedRefs = unit.references.length;
      // eslint-disable-next-line unicorn/no-new-array
      const codes = new Array<Code>(count);
      let allConstant = true;
      for (let index = 0; index < count; index++) {
        const compiled = compileExpression(unit, scope, expression.elements[index]);
        codes[index] = compiled;
        if (compiled.constant === undefined) allConstant = false;
      }
      if (allConstant) {
        rollbackRefs(unit, savedRefs);
        // eslint-disable-next-line unicorn/no-new-array
        const constants = new Array<Value>(count);
        for (let index = 0; index < count; index++) constants[index] = codes[index].constant!;
        return raw(unit, createTuple(constants));
      }
      // eslint-disable-next-line unicorn/no-new-array
      const elements = new Array<string>(count);
      for (let index = 0; index < count; index++) {
        const code = codes[index];
        const value = convert(unit, code, "n");
        elements[index] = code.constant !== undefined ? value : `H.tn(${value})`;
      }
      return { rep: "n", js: `[${elements.join(",")}]` };
    }
    case "Record": {
      if (!hasLocalOrExceptAt(expression, true)) {
        const savedRefs = unit.references.length;
        const fields = expression.fields;
        const count = fields.length;
        // eslint-disable-next-line unicorn/no-new-array
        const entries = new Array<[string, Value]>(count);
        let allConstant = true;
        for (let index = 0; index < count; index++) {
          const compiled = compileExpression(unit, scope, fields[index].value);
          if (compiled.constant === undefined) {
            allConstant = false;
            break;
          }
          entries[index] = [fields[index].name, compiled.constant];
        }
        rollbackRefs(unit, savedRefs);
        if (allConstant) return raw(unit, createRecord(entries));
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
        return { rep: "record", js: `(${state}, new H.NRecord({ ${fields.join(", ")} }))` };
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
          js: `(${state}, H.fromIteratedCompletion(${completion}, H.toValue(${iteratorRecord})))`,
        };
      }
      const fields = expression.fields.map(
        (field) =>
          `[${JSON.stringify(field.name)}, H.toValue(${convert(unit, compileExpression(unit, scope, field.value), "raw")})]`,
      );
      return { rep: "raw", js: `H.createRecord([${fields.join(", ")}])` };
    }
    case "FunctionApplication": {
      if (expression.args.length !== 1) throw new TlaStepEngineFallback("a function of a tuple");
      const target = convert(unit, compileExpression(unit, scope, expression.function), "raw");
      const argument = convert(unit, compileExpression(unit, scope, expression.args[0]), "raw");
      return { rep: "raw", js: `H.applyFunction(H.toValue(${target}), H.toValue(${argument}))` };
    }
    case "ExceptAt": {
      const slot = unit.exceptAt;
      if (slot === undefined) throw new TlaStepEngineFallback("an @ outside an EXCEPT");
      return { rep: "raw", js: `L[${slot}]` };
    }
    case "SetEnumeration": {
      if (hasLocalOrExceptAt(expression, false)) {
        throw new TlaStepEngineFallback(`a ${expression.kind} of locals`);
      }
      const count = expression.elements.length;
      if (count === 0) return raw(unit, EMPTY_SET);
      const savedRefs = unit.references.length;
      // eslint-disable-next-line unicorn/no-new-array
      const elements = new Array<Value>(count);
      let allConstant = true;
      for (let index = 0; index < count; index++) {
        const compiled = compileExpression(unit, scope, expression.elements[index]);
        if (compiled.constant === undefined) {
          allConstant = false;
          break;
        }
        elements[index] = compiled.constant;
      }
      rollbackRefs(unit, savedRefs);
      if (allConstant) return raw(unit, createEnumeratedSet(elements));
      return raw(unit, evaluate(expression, { ...unit.natives.program.context, scope: undefined }));
    }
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
    (name) => `H.toValue(${convert(unit, compileLocal(unit, scope, name), "raw")})`,
  );
  return {
    rep: "raw",
    js: `H.evaluatePure(${addReference(unit, unit.natives.program)}, ${addReference(unit, expression)}, ${addReference(unit, names)}, [${values.join(", ")}])`,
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

const addFallback = (_unit: Unit, reason: string) =>
  `(() => { throw new H.TlaStepEngineFallback(${JSON.stringify(reason)}); })()`;

const pushScopeLocal = (unit: Unit, scope: Map<string, Local>, name: string, local: Local) => {
  unit.scopeUndoNames.push(name);
  unit.scopeUndoPrev.push(scope.get(name));
  scope.set(name, local);
};

const unwindScopeLocals = (unit: Unit, scope: Map<string, Local>, depth: number) => {
  const names = unit.scopeUndoNames;
  const prevs = unit.scopeUndoPrev;
  for (let index = names.length - 1; index >= depth; index--) {
    const prev = prevs[index];
    if (prev === undefined) scope.delete(names[index]);
    else scope.set(names[index], prev);
  }
  names.length = depth;
  prevs.length = depth;
};

const isAbruptGuard = (
  bodyExpression: Expression,
  defName: string,
): bodyExpression is Expression & { kind: "If" } =>
  bodyExpression.kind === "If" &&
  bodyExpression.condition.kind === "Apply" &&
  (bodyExpression.condition.operator === "IsAbrupt@ESRuntime" ||
    getShortName(bodyExpression.condition.operator) === "IsAbrupt") &&
  isLocal(bodyExpression.condition.args[0]) &&
  isLocal(bodyExpression.consequent) &&
  getLocalName(bodyExpression.condition.args[0]) === defName &&
  getLocalName(bodyExpression.consequent) === defName;

const isRestoreFrameBody = (
  bodyExpression: Expression,
  defName: string,
  scope: Map<string, Local>,
): boolean =>
  bodyExpression.kind === "Except" &&
  isLocal(bodyExpression.function) &&
  getLocalName(bodyExpression.function) === defName &&
  bodyExpression.updates.length === 1 &&
  bodyExpression.updates[0].path.length === 2 &&
  bodyExpression.updates[0].path[0].kind === "Field" &&
  bodyExpression.updates[0].path[0].name === "s" &&
  bodyExpression.updates[0].path[1].kind === "Field" &&
  bodyExpression.updates[0].path[1].name === "frame" &&
  bodyExpression.updates[0].value.kind === "FieldAccess" &&
  bodyExpression.updates[0].value.field === "frame" &&
  isLocal(bodyExpression.updates[0].value.record) &&
  scope.get(getLocalName(bodyExpression.updates[0].value.record))?.isEntryState === true;

const compileLet = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression & { kind: "Let" },
): Code => {
  const scopeDepth = unit.scopeUndoNames.length;
  let guardCount = 0;
  let hasRealGuard = false;
  let guardSlots: number[] | undefined;
  let guardExprs: string[] | undefined;
  let guardIsNormal: boolean[] | undefined;
  let current: Expression = expression;
  try {
    for (;;) {
      if (current.kind !== "Let") {
        const tail = compileExpression(unit, scope, current);
        if (hasRealGuard && tail.rep !== "result") {
          throw new TlaStepEngineFallback("a tail of another rep");
        }
        let js = tail.js;
        for (let index = guardCount - 1; index >= 0; index--) {
          js = guardIsNormal![index]
            ? `(${getLocalSlotJs(guardSlots![index])}=${guardExprs![index]},${js})`
            : `((${getLocalSlotJs(guardSlots![index])}=${guardExprs![index]})===H.A?H.A:${js})`;
        }
        return { rep: tail.rep, js };
      }
      const definitions = current.definitions;
      const lastIndex = definitions.length - 1;
      const bodyExpression = current.body;
      const lastDefName = lastIndex >= 0 ? definitions[lastIndex].name : "";
      if (lastIndex === 0 && isAbruptGuard(bodyExpression, lastDefName)) {
        const definition = definitions[0];
        if (definition.kind !== "Operator" || definition.params.length > 0) {
          throw new TlaStepEngineFallback("a LET operator");
        }
        const code = compileExpression(unit, scope, definition.body);
        if (code.rep === "result") {
          const slot = unit.slotCount++;
          pushScopeLocal(unit, scope, definition.name, {
            slot,
            rep: "result",
            version: nextVersion(unit),
            isNormal: true,
          });
          const isNormal = code.isNormal === true;
          if (!isNormal) hasRealGuard = true;
          if (guardSlots === undefined) {
            guardSlots = [slot];
            guardExprs = [code.js];
            guardIsNormal = [isNormal];
          } else {
            guardSlots.push(slot);
            guardExprs!.push(code.js);
            guardIsNormal!.push(isNormal);
          }
          guardCount++;
          current = bodyExpression.alternative;
          continue;
        }
        const slot = unit.slotCount++;
        const isCarrying = code.rep === "state" || code.rep === "record" || code.rep === "iterated";
        pushScopeLocal(unit, scope, definition.name, {
          slot,
          rep: code.rep,
          version: isCarrying ? nextVersion(unit) : unit.version,
        });
        const body = compileExpression(unit, scope, bodyExpression);
        if (hasRealGuard && body.rep !== "result") {
          throw new TlaStepEngineFallback("a tail of another rep");
        }
        let js = `(${getLocalSlotJs(slot)}=${code.js},${body.js})`;
        for (let index = guardCount - 1; index >= 0; index--) {
          js = guardIsNormal![index]
            ? `(${getLocalSlotJs(guardSlots![index])}=${guardExprs![index]},${js})`
            : `((${getLocalSlotJs(guardSlots![index])}=${guardExprs![index]})===H.A?H.A:${js})`;
        }
        return { rep: body.rep, js };
      }
      const hasAbruptGuard = lastIndex >= 0 && isAbruptGuard(bodyExpression, lastDefName);
      const isRestoreFrameGuard =
        lastIndex >= 0 && !hasAbruptGuard && isRestoreFrameBody(bodyExpression, lastDefName, scope);
      let steps: string[] | undefined;
      for (let index = 0; index < definitions.length; index++) {
        const definition = definitions[index];
        if (definition.kind !== "Operator" || definition.params.length > 0) {
          throw new TlaStepEngineFallback("a LET operator");
        }
        const code = compileExpression(unit, scope, definition.body);
        if (index === lastIndex && isRestoreFrameGuard && code.rep === "result") {
          unit.entryFrameSlot ??= unit.slotCount++;
          const restored = `H.rf(${code.js},L,${unit.entryFrameSlot})`;
          let js: string;
          if (steps === undefined) {
            js = restored;
          } else {
            steps.push(restored);
            js = `(${steps.join(",")})`;
          }
          for (let g = guardCount - 1; g >= 0; g--) {
            js = guardIsNormal![g]
              ? `(${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]},${js})`
              : `((${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]})===H.A?H.A:${js})`;
          }
          return { rep: "result", js };
        }
        if (
          index === lastIndex &&
          hasAbruptGuard &&
          code.rep === "result" &&
          bodyExpression.kind === "If"
        ) {
          const slot = unit.slotCount++;
          pushScopeLocal(unit, scope, definition.name, {
            slot,
            rep: "result",
            version: nextVersion(unit),
            isNormal: true,
          });
          const rest = compileExpression(unit, scope, bodyExpression.alternative);
          if (!code.isNormal && rest.rep !== "result") {
            throw new TlaStepEngineFallback("a tail of another rep");
          }
          const guarded = code.isNormal
            ? `(${getLocalSlotJs(slot)}=${code.js},${rest.js})`
            : `((${getLocalSlotJs(slot)}=${code.js})===H.A?H.A:${rest.js})`;
          let js: string;
          if (steps === undefined) {
            js = guarded;
          } else {
            steps.push(guarded);
            js = `(${steps.join(",")})`;
          }
          for (let g = guardCount - 1; g >= 0; g--) {
            js = guardIsNormal![g]
              ? `(${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]},${js})`
              : `((${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]})===H.A?H.A:${js})`;
          }
          return { rep: rest.rep, js };
        }
        const slot = unit.slotCount++;
        const step =
          code.rep === "result" && !code.isNormal
            ? (unit.slotCount++,
              `(${getLocalSlotJs(slot)}=${code.js})===H.A&&(${getLocalSlotJs(slot + 1)}=H.hc())`)
            : `${getLocalSlotJs(slot)}=${code.js}`;
        if (steps === undefined) steps = [step];
        else steps.push(step);
        const isCarrying =
          code.rep === "state" ||
          code.rep === "result" ||
          code.rep === "record" ||
          code.rep === "iterated";
        pushScopeLocal(unit, scope, definition.name, {
          slot,
          rep: code.rep,
          version: isCarrying ? nextVersion(unit) : unit.version,
          isNormal: code.isNormal,
        });
      }
      const body = compileExpression(unit, scope, bodyExpression);
      if (hasRealGuard && body.rep !== "result") {
        throw new TlaStepEngineFallback("a tail of another rep");
      }
      let js: string;
      if (steps === undefined) {
        js = body.js;
      } else {
        steps.push(body.js);
        js = `(${steps.join(",")})`;
      }
      for (let g = guardCount - 1; g >= 0; g--) {
        js = guardIsNormal![g]
          ? `(${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]},${js})`
          : `((${getLocalSlotJs(guardSlots![g])}=${guardExprs![g]})===H.A?H.A:${js})`;
      }
      return { rep: body.rep, js };
    }
  } finally {
    unwindScopeLocals(unit, scope, scopeDepth);
  }
};

const compileTopBody = (
  unit: Unit,
  scope: Map<string, Local>,
  expression: Expression,
): { rep: Rep; statements: string[]; js: string } => {
  const statements: string[] = [];
  let hasAbruptReturn = false;
  let current = expression;
  while (current.kind === "Let") {
    const definitions = current.definitions;
    const lastIndex = definitions.length - 1;
    const bodyExpression = current.body;
    const lastDefName = lastIndex >= 0 ? definitions[lastIndex].name : "";
    const hasAbruptGuard = lastIndex >= 0 && isAbruptGuard(bodyExpression, lastDefName);
    const isRestoreFrameGuard =
      lastIndex >= 0 && !hasAbruptGuard && isRestoreFrameBody(bodyExpression, lastDefName, scope);
    let advanced = false;
    for (let index = 0; index < definitions.length; index++) {
      const definition = definitions[index];
      if (definition.kind !== "Operator" || definition.params.length > 0) {
        throw new TlaStepEngineFallback("a LET operator");
      }
      const code = compileExpression(unit, scope, definition.body);
      if (index === lastIndex && isRestoreFrameGuard && code.rep === "result") {
        unit.entryFrameSlot ??= unit.slotCount++;
        return {
          rep: "result",
          statements,
          js: `H.rf(${code.js},L,${unit.entryFrameSlot})`,
        };
      }
      if (
        index === lastIndex &&
        hasAbruptGuard &&
        code.rep === "result" &&
        bodyExpression.kind === "If"
      ) {
        const slot = unit.slotCount++;
        pushScopeLocal(unit, scope, definition.name, {
          slot,
          rep: "result",
          version: nextVersion(unit),
          isNormal: true,
        });
        if (code.isNormal) {
          statements.push(`${getLocalSlotJs(slot)}=${code.js};`);
        } else {
          statements.push(`if((${getLocalSlotJs(slot)}=${code.js})===H.A)return H.A;`);
          hasAbruptReturn = true;
        }
        current = bodyExpression.alternative;
        advanced = true;
        break;
      }
      const slot = unit.slotCount++;
      if (code.rep === "result" && !code.isNormal) {
        unit.slotCount++;
        statements.push(
          `if((${getLocalSlotJs(slot)}=${code.js})===H.A)${getLocalSlotJs(slot + 1)}=H.hc();`,
        );
      } else {
        statements.push(`${getLocalSlotJs(slot)}=${code.js};`);
      }
      const isCarrying =
        code.rep === "state" ||
        code.rep === "result" ||
        code.rep === "record" ||
        code.rep === "iterated";
      pushScopeLocal(unit, scope, definition.name, {
        slot,
        rep: code.rep,
        version: isCarrying ? nextVersion(unit) : unit.version,
        isNormal: code.isNormal,
      });
    }
    if (!advanced) {
      current = bodyExpression;
    }
  }
  const tail = compileExpression(unit, scope, current);
  if (hasAbruptReturn && tail.rep !== "result") {
    throw new TlaStepEngineFallback("a tail of another rep");
  }
  return { rep: tail.rep, statements, js: tail.js };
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
    (condition.operator === "IsAbrupt@ESRuntime" ||
      getShortName(condition.operator) === "IsAbrupt") &&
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
    const local = scope.get(localName);
    if (local?.isNormal) return rest;
    const slot = local?.slot;
    if (slot !== undefined) {
      return {
        rep: "result",
        js: `(${getLocalSlotJs(slot)}===H.A?H.rr(L,${slot}):${rest.js})`,
      };
    }
    return { rep: "result", js: `(${result.js}===H.A?H.A:${rest.js})` };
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
    if (local.isNormal) return rest;
    return {
      rep: "result",
      js: `(H.isIterContinuing(L, ${local.slot}, ${labels}) ? ${rest.js} : H.finishIterEnd(L, ${local.slot}, ${value}))`,
    };
  }
  const test = compileTruth(unit, scope, condition);
  if (test === "false") return compileExpression(unit, scope, expression.alternative);
  if (test === "true") return compileExpression(unit, scope, expression.consequent);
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
        ? `(${test}?${stop}:${kept.js})`
        : `(${test}?${kept.js}:${stop})`,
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
  return { rep: joined[0], js: `(${test}?${joined[1]}:${joined[2]})` };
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
      return { rep: "n", js: `H.registers.nativeHeap.getProto(H.toObject(${target}).id)` };
    }
    const environment = convert(unit, compileExpression(unit, scope, inner.args[1]), "raw");
    const read = `H.registers.nativeHeap.getEnvironmentField(H.getNumber(${environment}), ${fieldText})`;
    return RAW_FIELDS.has(field)
      ? { rep: "raw", js: read }
      : { rep: "n", js: `H.fromTla(${read})` };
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
      js: `H.getVal(${compileLocal(unit, scope, getLocalName(inner.record), true).js})`,
    };
  }
  if (field === "it" && isLocal(inner) && scope.get(getLocalName(inner))?.rep === "iterated") {
    return {
      rep: "raw",
      js: `${compileLocal(unit, scope, getLocalName(inner), true).js}.it`,
    };
  }
  const savedRefs = unit.references.length;
  const record = compileExpression(unit, scope, inner);
  if (record.rep === "iterated" && field === "s") {
    return { rep: "state", js: convert(unit, record, "state") };
  }
  if (record.rep === "result" || record.rep === "record") {
    if (field === "s") return { rep: "state", js: convert(unit, record, "state") };
    if (record.rep === "record") {
      return { rep: "n", js: `H.gf(${record.js},${addReference(unit, field)})` };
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
      js: withState(record.js, `H.registers.nativeHeap.getField(${addReference(unit, fieldDesc)})`),
    };
  }
  const fieldDesc = FIELDS_BY_NAME.get(field) ?? createField(field);
  if (record.constant !== undefined) {
    rollbackRefs(unit, savedRefs);
    return raw(unit, getFieldOf(record.constant, fieldDesc));
  }
  const isRaw = RAW_FIELDS.has(field);
  return {
    rep: isRaw ? "raw" : "n",
    js: isRaw
      ? `H.r1(${record.js},${addReference(unit, fieldDesc)})`
      : `H.r0(${record.js},${addReference(unit, fieldDesc)})`,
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
      const elements = value.elements.map((element) => {
        const compiled = compileExpression(unit, scope, element);
        const converted = convert(unit, compiled, "n");
        return compiled.constant !== undefined ? converted : `H.tn(${converted})`;
      });
      return { rep: "state", js: withState(base.js, `H.sf([${elements.join(",")}])`) };
    }
    if (path.length === 2 && path[0] === "frame") {
      const step = update.path[1];
      if (step.kind !== "Index" || step.args.length !== 1)
        throw new TlaStepEngineFallback("a frame index");
      const index = convert(unit, compileExpression(unit, scope, step.args[0]), "raw");
      const value = convert(unit, compileExpression(unit, scope, update.value), "n");
      return { rep: "state", js: `(${base.js}, H.fastSetFrameSlot(${index}, ${value}))` };
    }
    if (path.length === 1 && path[0] === "written") {
      const value = convert(unit, compileExpression(unit, scope, update.value), "raw");
      return {
        rep: "state",
        js: `(${base.js},(H.registers.nativeHeap.isWritten=${value}===true),H.S)`,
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
    return { rep: "result", js: `H.fastRestoreFrame(${base.js}, L, ${slot})` };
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
      return `record = H.updateFunction(record, ${stepPath}, 0, (old) => { L[${slot}] = old; return H.toValue(${value}); });`;
    });
    const updated = addFunction(
      unit,
      (name) =>
        `function ${name}(L) { let record = H.toValue(${baseJs}); ${steps.join(" ")} return record; }`,
    );
    return { rep: "raw", js: `${updated}(L)` };
  }
  if (base.rep === "n" || base.rep === "raw") {
    const baseJs = convert(unit, base, "n");
    let lexJs = "undefined";
    let varJs = "undefined";
    let privJs = "undefined";
    for (let index = 0; index < updates.length; index++) {
      const inner = updates[index];
      if (inner.path.length !== 1 || inner.path[0].kind !== "Field") {
        throw new TlaStepEngineFallback("an EXCEPT of another path");
      }
      const name = inner.path[0].name;
      if (name !== "lex" && name !== "var" && name !== "priv") {
        throw new TlaStepEngineFallback(`an EXCEPT of ${name}`);
      }
      const value = convert(unit, compileExpression(unit, scope, inner.value), "raw");
      if (name === "lex") lexJs = value;
      else if (name === "var") varJs = value;
      else privJs = value;
    }
    return { rep: "n", js: `H.fastExceptCtx(${baseJs}, ${lexJs}, ${varJs}, ${privJs})` };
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
  const savedRefs = unit.references.length;
  const slotVal = compileExpression(unit, scope, refArgs[0]).constant;
  const constVal = compileExpression(unit, scope, refArgs[1]).constant;
  const nameVal = compileExpression(unit, scope, refArgs[2]).constant;
  const strictVal = compileExpression(unit, scope, refArgs[3]).constant;
  rollbackRefs(unit, savedRefs);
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
  const lastChar = key.charCodeAt(key.length - 1);
  const isEsRuntime = lastChar === 101 && key.endsWith("@ESRuntime");
  const args = expression.args;
  if (isEsRuntime) {
    const name = key.slice(0, -10);
    switch (name) {
      case "Ok": {
        const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
        const value = convert(unit, compileExpression(unit, scope, args[1]), "n");
        nextVersion(unit);
        return { rep: "result", js: withState(state, value), isNormal: true };
      }
      case "Abrupt": {
        const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
        const completion = compileCompletion(unit, scope, args[1]);
        nextVersion(unit);
        return { rep: "result", js: withState(state, `H.ab(${completion})`) };
      }
      case "Val": {
        if (isLocal(args[0])) {
          const local = scope.get(getLocalName(args[0]));
          if (local?.rep === "result") {
            return {
              rep: "n",
              js: local.isNormal ? getLocalSlotJs(local.slot) : `H.rv(L,${local.slot})`,
            };
          }
        }
        const result = isLocal(args[0])
          ? compileLocal(unit, scope, getLocalName(args[0]), true)
          : compileExpression(unit, scope, args[0]);
        if (result.rep === "iterated") return { rep: "n", js: `H.getIteratedVal(${result.js})` };
        if (result.rep !== "result") throw new TlaStepEngineFallback("Val of another rep");
        return { rep: "n", js: `H.getVal(${result.js})` };
      }
      case "StatementResult": {
        const result = compileExpression(unit, scope, args[0]);
        if (result.rep !== "result") throw new TlaStepEngineFallback("a statement of another rep");
        const lastArg = args[1];
        nextVersion(unit);
        if (
          lastArg.kind === "Apply" &&
          (lastArg.operator === "Val@ESRuntime" || getShortName(lastArg.operator) === "Val") &&
          lastArg.args.length === 1 &&
          isLocal(lastArg.args[0])
        ) {
          const local = scope.get(getLocalName(lastArg.args[0]));
          if (local?.rep === "result") {
            return {
              rep: "result",
              js: local.isNormal
                ? `H.sr(${result.js},${getLocalSlotJs(local.slot)})`
                : `H.sv(${result.js},L,${local.slot})`,
            };
          }
        }
        const lastCode = compileExpression(unit, scope, args[1]);
        const last = convert(unit, lastCode, "n");
        if (lastCode.constant !== undefined || isLocal(lastArg)) {
          return { rep: "result", js: `H.sr(${result.js},${last})` };
        }
        return { rep: "result", js: `H.sl(${result.js},()=>${last})` };
      }
      case "TryFinallyThen": {
        const completion = compileCompletion(unit, scope, args[0]);
        const result = compileExpression(unit, scope, args[1]);
        if (result.rep !== "result") throw new TlaStepEngineFallback("a finally of another rep");
        nextVersion(unit);
        return { rep: "result", js: `H.tryFinallyThen(${completion}, ${result.js})` };
      }
      case "NextIterationValue": {
        const valueCode = compileExpression(unit, scope, args[1]);
        const value = convert(unit, valueCode, "n");
        const isSimpleValue = valueCode.constant !== undefined || isLocal(args[1]);
        const target = args[0];
        if (target.kind === "FieldAccess" && target.field === "c" && isLocal(target.record)) {
          const local = scope.get(getLocalName(target.record));
          if (local?.rep === "result") {
            const slot = local.slot;
            if (local.isNormal) {
              return {
                rep: "n",
                js: `(${getLocalSlotJs(slot)}===H.E?${value}:${getLocalSlotJs(slot)})`,
              };
            }
            return {
              rep: "n",
              js: isSimpleValue
                ? `H.fastNextIterVal(L, ${slot}, ${value})`
                : `H.fastNextIterValLazy(L, ${slot}, () => ${value})`,
            };
          }
        }
        const completion = compileCompletion(unit, scope, target);
        return {
          rep: "n",
          js: isSimpleValue
            ? `H.fastNextIter(${completion}, ${value})`
            : `H.fastNextIterLazy(${completion}, () => ${value})`,
        };
      }
      case "Str": {
        const savedRefs = unit.references.length;
        const units = compileExpression(unit, scope, args[0]);
        if (units.constant !== undefined) {
          rollbackRefs(unit, savedRefs);
          return { rep: "n", js: addReference(unit, unitsToString(units.constant)) };
        }
        return { rep: "n", js: convert(unit, units, "units") };
      }
      case "Num": {
        const savedRefs = unit.references.length;
        const value = compileExpression(unit, scope, args[0]);
        if (value.constant !== undefined) {
          rollbackRefs(unit, savedRefs);
          return { rep: "n", js: addReference(unit, numberFromTla(value.constant)) };
        }
        return { rep: "n", js: `H.numberFromTla(H.tv(${convert(unit, value, "raw")}))` };
      }
      case "IntV": {
        const savedRefs = unit.references.length;
        const value = compileExpression(unit, scope, args[0]);
        if (value.constant !== undefined) {
          rollbackRefs(unit, savedRefs);
          return { rep: "n", js: addReference(unit, getNumber(value.constant)) };
        }
        return { rep: "n", js: `H.getNumber(H.tv(${convert(unit, value, "raw")}))` };
      }
      case "Bool": {
        const savedRefs = unit.references.length;
        const value = compileExpression(unit, scope, args[0]);
        if (value.constant !== undefined) {
          rollbackRefs(unit, savedRefs);
          return { rep: "n", js: value.constant === true ? "true" : "false" };
        }
        return { rep: "n", js: `(H.tv(${convert(unit, value, "raw")})===true)` };
      }
      case "LocalReference": {
        let isAllNonLocal = true;
        for (let index = 0; index < args.length; index++) {
          const argument = args[index];
          if (argument.kind === "Identifier" && isLocal(argument)) {
            isAllNonLocal = false;
            break;
          }
        }
        if (isAllNonLocal && args.length === 4) {
          const savedRefs = unit.references.length;
          const v0 = compileExpression(unit, scope, args[0]).constant;
          const v1 = compileExpression(unit, scope, args[1]).constant;
          const v2 = compileExpression(unit, scope, args[2]).constant;
          const v3 = compileExpression(unit, scope, args[3]).constant;
          rollbackRefs(unit, savedRefs);
          if (v0 !== undefined && v1 !== undefined && v2 !== undefined && v3 !== undefined) {
            const reference = new NRef(
              new NLocalBase(getNumber(v0), v1 === true),
              unitsToString(v2),
              v3 === true,
              EMPTY,
            );
            return { rep: "n", js: addReference(unit, reference) };
          }
        }
        break;
      }
      case "ThrowError": {
        if (args.length === 2 && args[1].kind === "String") {
          const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
          const program = addReference(unit, unit.natives.program);
          unit.isCrossing = true;
          nextVersion(unit);
          return {
            rep: "result",
            js: withState(state, `H.te(${program},${addReference(unit, args[1].value)})`),
          };
        }
        break;
      }
      case "LocalValue": {
        if (args[1].kind !== "Number") break;
        const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
        const index = args[1].value - 1;
        const nameValue = convert(unit, compileExpression(unit, scope, args[2]), "raw");
        const program = addReference(unit, unit.natives.program);
        unit.isCrossing = true;
        nextVersion(unit);
        return {
          rep: "result",
          js: withState(state, `H.lv(${addReference(unit, index)},${program},${nameValue})`),
        };
      }
      case "PutValue": {
        if (args.length === 3) {
          const localRef = getMutableLocalReference(unit, scope, args[1]);
          const putPort = localRef === undefined ? undefined : unit.natives.ports.get("PutValue");
          if (localRef !== undefined && putPort !== undefined) {
            const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
            const written = convert(unit, compileExpression(unit, scope, args[2]), "n");
            const refId = addReference(unit, localRef.reference);
            const portId = addReference(unit, putPort.run);
            const index = addReference(unit, localRef.index);
            nextVersion(unit);
            return {
              rep: "result",
              js: withState(state, `H.pl(${index},${written},${refId},${portId})`),
            };
          }
        }
        break;
      }
      case "PutValueThen": {
        if (args.length === 2) {
          const localRef = getMutableLocalReference(unit, scope, args[0]);
          const putPort =
            localRef === undefined ? undefined : unit.natives.ports.get("PutValueThen");
          if (localRef !== undefined && putPort !== undefined) {
            const written = convert(unit, compileExpression(unit, scope, args[1]), "result");
            const refId = addReference(unit, localRef.reference);
            const portId = addReference(unit, putPort.run);
            const index = addReference(unit, localRef.index);
            nextVersion(unit);
            return {
              rep: "result",
              js: `H.pt(${index},${written},${refId},${portId})`,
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
          const isIncrement = compileExpression(unit, scope, args[0]).constant;
          const isPostfix = compileExpression(unit, scope, args[1]).constant;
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
            const index = addReference(unit, localRef.index);
            nextVersion(unit);
            return {
              rep: "result",
              js: withState(
                state,
                `H.fastUpdateLocal(${index},${isIncrement},${isPostfix},${refId},${portId})`,
              ),
            };
          }
        }
        break;
      }
      case "CompoundThen": {
        if (
          args.length === 4 &&
          args[2].kind === "String" &&
          INLINE_BINARY_OPS.has(args[2].value)
        ) {
          const localRef = getMutableLocalReference(unit, scope, args[0]);
          const compoundPort =
            localRef === undefined ? undefined : unit.natives.ports.get("CompoundThen");
          if (localRef !== undefined && compoundPort !== undefined) {
            const operator = args[2].value;
            const oldExpr = convert(unit, compileExpression(unit, scope, args[1]), "n");
            const rightExpr = convert(unit, compileExpression(unit, scope, args[3]), "result");
            const refId = addReference(unit, localRef.reference);
            const portId = addReference(unit, compoundPort.run);
            const index = addReference(unit, localRef.index);
            nextVersion(unit);
            return {
              rep: "result",
              js: `H.fastCompoundLocal(${index},${oldExpr},${addReference(unit, operator)},${rightExpr},${refId},${portId})`,
            };
          }
        }
        break;
      }
      case "ToBooleanValue": {
        if (args.length === 1) {
          const boolPort = unit.natives.ports.get("ToBooleanValue");
          if (boolPort !== undefined) {
            const value = convert(unit, compileExpression(unit, scope, args[0]), "n");
            const portId = addReference(unit, boolPort.run);
            return { rep: "raw", js: `H.tb(${value},${portId})`, isBool: true };
          }
        }
        break;
      }
      case "IsStrictlyEqual": {
        if (args.length === 2) {
          const eqPort = unit.natives.ports.get("IsStrictlyEqual");
          if (eqPort !== undefined) {
            const left = convert(unit, compileExpression(unit, scope, args[0]), "n");
            const right = convert(unit, compileExpression(unit, scope, args[1]), "n");
            const portId = addReference(unit, eqPort.run);
            return { rep: "raw", js: `H.se(${left},${right},${portId})`, isBool: true };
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
            const value = convert(unit, compileExpression(unit, scope, args[1]), "result");
            nextVersion(unit);
            if (operator === "void") {
              return { rep: "result", js: `H.vt(${value})` };
            }
            const portId = addReference(unit, unaryPort.run);
            if (operator === "!") {
              return { rep: "result", js: `H.nt(${value},${portId})` };
            }
            return {
              rep: "result",
              js: `H.ut(${addReference(unit, operator)},${value},${portId})`,
            };
          }
        }
        break;
      }
      case "UpdateEmptyThen": {
        if (args.length === 2) {
          const value = convert(unit, compileExpression(unit, scope, args[0]), "n");
          const result = convert(unit, compileExpression(unit, scope, args[1]), "result");
          nextVersion(unit);
          return { rep: "result", js: `H.ue(${value},${result})` };
        }
        break;
      }
      case "BinaryRightThen": {
        if (
          args.length === 3 &&
          args[1].kind === "String" &&
          INLINE_BINARY_OPS.has(args[1].value)
        ) {
          const binaryPort = unit.natives.ports.get("BinaryRightThen");
          if (binaryPort !== undefined) {
            const operator = args[1].value;
            const left = convert(unit, compileExpression(unit, scope, args[0]), "n");
            const right = convert(unit, compileExpression(unit, scope, args[2]), "result");
            const portId = addReference(unit, binaryPort.run);
            nextVersion(unit);
            return {
              rep: "result",
              js: `H.bn(${left},${addReference(unit, operator)},${right},${portId})`,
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
            const left = convert(unit, compileExpression(unit, scope, args[0]), "n");
            const right = convert(unit, compileExpression(unit, scope, args[2]), "result");
            const portId = addReference(unit, relPort.run);
            nextVersion(unit);
            return {
              rep: "result",
              js: `H.rl(${left},${addReference(unit, operator)},${right},${portId})`,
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
            const left = convert(unit, compileExpression(unit, scope, args[0]), "n");
            const right = convert(unit, compileExpression(unit, scope, args[2]), "result");
            const portId = addReference(unit, eqPort.run);
            nextVersion(unit);
            return {
              rep: "result",
              js: `H.eq(${left},${addReference(unit, operator)},${right},${portId})`,
            };
          }
        }
        break;
      }
      case "ResultThen": {
        if (args.length === 2) {
          const value = convert(unit, compileExpression(unit, scope, args[0]), "n");
          const result = convert(unit, compileExpression(unit, scope, args[1]), "result");
          nextVersion(unit);
          return { rep: "result", js: `H.rt(${value},${result})` };
        }
        break;
      }
      case "GetValueThen": {
        if (args.length === 1) {
          const getPort = unit.natives.ports.get("GetValue");
          if (getPort !== undefined) {
            const result = convert(unit, compileExpression(unit, scope, args[0]), "result");
            const portId = addReference(unit, getPort.run);
            nextVersion(unit);
            return { rep: "result", js: `H.gv(${result},${portId})` };
          }
        }
        break;
      }
      case "ForIncrementThen": {
        if (args.length === 4 && isLocal(args[1])) {
          const context = convert(unit, compileExpression(unit, scope, args[0]), "n");
          const value = convert(unit, compileExpression(unit, scope, args[2]), "n");
          const result = convert(unit, compileExpression(unit, scope, args[3]), "result");
          nextVersion(unit);
          return { rep: "result", js: `H.fastForIncrementThen(${context}, ${value}, ${result})` };
        }
        break;
      }
      case "RegExpCreate": {
        const source = getConstantUnits(unit, scope, args[1]);
        const flags = getConstantUnits(unit, scope, args[2]);
        if (source === undefined || flags === undefined) break;
        const slots = compileRegExpSlots(unit.natives.program, source, flags);
        if (slots === undefined) break;
        const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
        nextVersion(unit);
        return { rep: "result", js: `(${state}, H.createRegExp(${addReference(unit, slots)}))` };
      }
      case "Arg": {
        const list = convert(unit, compileExpression(unit, scope, args[0]), "n");
        const index = convert(unit, compileExpression(unit, scope, args[1]), "raw");
        return { rep: "n", js: `H.ga(${list},${index})` };
      }
      case "Intrinsic": {
        const state = convert(unit, compileExpression(unit, scope, args[0]), "state");
        const nameArg = args[1];
        if (nameArg.kind === "String") {
          return {
            rep: "n",
            js: withState(state, `H.gi(${addReference(unit, nameArg.value)})`),
          };
        }
        const intrinsic = convert(unit, compileExpression(unit, scope, args[1]), "raw");
        return {
          rep: "n",
          js: withState(state, `H.gi(H.getString(${intrinsic}))`),
        };
      }
      default:
    }
    const port = unit.natives.ports.get(name);
    if (port !== undefined) {
      const params = port.params;
      if (params.length !== args.length) throw new TlaStepEngineFallback(`${name}'s arity`);
      let argsJs = "";
      for (let index = 0; index < params.length; index++) {
        if (index > 0) argsJs += ",";
        argsJs += convert(unit, compileExpression(unit, scope, args[index]), params[index]);
      }
      if (
        port.ret === "state" ||
        port.ret === "result" ||
        port.ret === "record" ||
        port.ret === "iterated"
      ) {
        nextVersion(unit);
      }
      return { rep: port.ret, js: `${addReference(unit, port.run)}(${argsJs})` };
    }
    return compileCrossing(unit, scope, expression);
  }
  const isProgramCode = lastChar === 101 && key.endsWith("@ProgramCode");
  if (!isProgramCode) {
    const sequenceOperator = SEQUENCE_OPERATORS.get(key);
    if (
      sequenceOperator !== undefined &&
      getTlaDefinition(unit.natives.program, key) === undefined
    ) {
      let argsJs = "";
      for (let index = 0; index < args.length; index++) {
        if (index > 0) argsJs += ",";
        argsJs += convert(unit, compileExpression(unit, scope, args[index]), "n");
      }
      return {
        rep: "raw",
        js: `${sequenceOperator}(${addReference(unit, unit.natives.program)},${argsJs})`,
      };
    }
  } else {
    if (MODEL_PORTS.has(key)) {
      const portName = key.slice(0, -12);
      const port = unit.natives.ports.get(portName);
      if (port !== undefined) {
        const params = port.params;
        if (params.length !== args.length) throw new TlaStepEngineFallback(`${portName}'s arity`);
        let argsJs = "";
        for (let index = 0; index < params.length; index++) {
          if (index > 0) argsJs += ",";
          argsJs += convert(unit, compileExpression(unit, scope, args[index]), params[index]);
        }
        if (
          port.ret === "state" ||
          port.ret === "result" ||
          port.ret === "record" ||
          port.ret === "iterated"
        ) {
          nextVersion(unit);
        }
        return { rep: port.ret, js: `${addReference(unit, port.run)}(${argsJs})` };
      }
    }
    const definition = getTlaDefinition(unit.natives.program, key);
    if (definition?.kind === "Operator") {
      const existing = unit.natives.fragments.get(key);
      if (existing !== undefined) {
        if (existing !== null) return compileFragmentCall(unit, scope, args, existing);
      } else if (
        !definition.isRecursive &&
        unit.branchDepth === 0 &&
        unit.inlined < INLINED_MOST &&
        unit.slotCount < 64 &&
        definition.params.length === args.length &&
        definition.params[0]?.name === "s"
      ) {
        const inlined = inlineFragment(unit, scope, args, key, definition);
        if (inlined !== undefined) return inlined;
      } else if (isLazyResultCandidate(definition)) {
        return compileLazyFragmentCall(unit, scope, args, key);
      } else {
        const fragment = getFragment(unit.natives, key);
        if (fragment !== null) return compileFragmentCall(unit, scope, args, fragment);
      }
    }
  }
  return compileCrossing(unit, scope, expression);
};

const INLINED_MOST = 64;

const getFrameSaving = (slot: number) =>
  `(H.registers.nativeHeap.getFrame(), L[${slot}] = new H.NSavedFrame(H.registers.nativeHeap.frame, H.registers.nativeHeap.frameTla))`;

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

const inlineFragment = (
  unit: Unit,
  scope: Map<string, Local>,
  args: Expression[],
  key: string,
  definition: Definition & { kind: "Operator" },
): Code | undefined => {
  if (definition.params.length !== args.length || definition.params[0]?.name !== "s") {
    return undefined;
  }
  for (let index = 0; index < definition.params.length; index++) {
    if (definition.params[index].arity > 0) return undefined;
  }
  const savedSlotCount = unit.slotCount;
  const savedVersion = unit.version;
  const savedInlined = unit.inlined;
  const steps: string[] = [];
  const calleeScope = new Map<string, Local>();
  const stateArg = convert(unit, compileExpression(unit, scope, args[0]), "state");
  if (stateArg !== "H.S") steps.push(stateArg);
  const argSlots: number[] = [];
  for (let index = 1; index < args.length; index++) {
    const value = convert(unit, compileExpression(unit, scope, args[index]), "n");
    if (isPureSlotJs(value) && value !== "H.S") {
      argSlots.push(Number(value.slice(2, -1)));
    } else {
      const slot = unit.slotCount++;
      steps.push(`${getLocalSlotJs(slot)}=${value}`);
      argSlots.push(slot);
    }
  }
  calleeScope.set("s", { slot: 0, rep: "state", version: unit.version, isEntryState: true });
  for (let index = 1; index < definition.params.length; index++) {
    calleeScope.set(definition.params[index].name, {
      slot: argSlots[index - 1],
      rep: "n",
      version: unit.version,
    });
  }
  const entryFrameSlot = unit.entryFrameSlot;
  unit.entryFrameSlot = undefined;
  unit.inlined++;
  let body: Code;
  try {
    body = compileExpression(unit, calleeScope, getFastDefinitionBody(unit.natives, definition));
  } catch (error) {
    unit.entryFrameSlot = entryFrameSlot;
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${key}: ${error.message}`);
    unit.natives.fragments.set(key, null);
    unit.slotCount = savedSlotCount;
    unit.version = savedVersion;
    unit.inlined = savedInlined;
    return undefined;
  }
  const frameSlot = unit.entryFrameSlot;
  unit.entryFrameSlot = entryFrameSlot;
  if (
    body.rep === "state" ||
    body.rep === "result" ||
    body.rep === "record" ||
    body.rep === "iterated"
  ) {
    nextVersion(unit);
  }
  if (frameSlot !== undefined) steps.push(getFrameSaving(frameSlot));
  if (steps.length === 0) return body;
  steps.push(body.js);
  return { rep: body.rep, js: `(${steps.join(",")})` };
};

const MODEL_PORTS = new Set([
  "ModelCall@ProgramCode",
  "PathCall@ProgramCode",
  "Completed@ProgramCode",
]);

interface LazyFragmentSlot {
  fragment: Fragment | null | undefined;
  natives: NativePorts;
  key: string;
  reps: Rep[];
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

const resolveLazyFragment = (slot: LazyFragmentSlot): Fragment | null => {
  const fragment = getFragment(slot.natives, slot.key);
  const usable = fragment !== null && fragment.rep === "result" ? fragment : null;
  slot.fragment = usable;
  return usable;
};

const THROW_ERROR_KEY = "ThrowError@ESRuntime";
const THROW_ERROR_REPS: Rep[] = ["state", "raw"];
const throwError = (program: Program, errorName: string): Slot =>
  cross(program, THROW_ERROR_KEY, THROW_ERROR_REPS, "result", [STATE, errorName]);

const LOCAL_VALUE_KEY = "LocalValue@ESRuntime";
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

const callLazy2 = (slot: LazyFragmentSlot, arg1: Slot): Slot => {
  const frag = slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(slot);
  if (frag === null) return crossResult(slot.natives.program, slot.key, slot.reps, [STATE, arg1]);
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = STATE;
  inner[1] = arg1;
  return frag.run(HELPERS, frag.refs, inner);
};

const callLazy3 = (slot: LazyFragmentSlot, arg1: Slot, arg2: Slot): Slot => {
  const frag = slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(slot);
  if (frag === null) {
    return crossResult(slot.natives.program, slot.key, slot.reps, [STATE, arg1, arg2]);
  }
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = STATE;
  inner[1] = arg1;
  inner[2] = arg2;
  return frag.run(HELPERS, frag.refs, inner);
};

const callLazyN = (slot: LazyFragmentSlot, args: Slot[]): Slot => {
  const frag = slot.fragment !== undefined ? slot.fragment : resolveLazyFragment(slot);
  if (frag === null) return crossResult(slot.natives.program, slot.key, slot.reps, args);
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  for (let index = 0; index < args.length; index++) inner[index] = args[index];
  return frag.run(HELPERS, frag.refs, inner);
};

const callFrag2 = (frag: Fragment, arg1: Slot): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = STATE;
  inner[1] = arg1;
  return frag.run(HELPERS, frag.refs, inner);
};

const callFrag3 = (frag: Fragment, arg1: Slot, arg2: Slot): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  inner[0] = STATE;
  inner[1] = arg1;
  inner[2] = arg2;
  return frag.run(HELPERS, frag.refs, inner);
};

const callFragN = (frag: Fragment, args: Slot[]): Slot => {
  // eslint-disable-next-line unicorn/no-new-array
  const inner = new Array<Slot>(frag.slotCount);
  for (let index = 0; index < args.length; index++) inner[index] = args[index];
  return frag.run(HELPERS, frag.refs, inner);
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

const fastLocalValue = (index: number, program: Program, nameValue: Slot): Slot => {
  const heap = registers.nativeHeap;
  const found = (heap.frame ?? heap.getFrame())[index];
  return found === EMPTY
    ? cross(program, LOCAL_VALUE_KEY, LOCAL_VALUE_REPS, "result", [STATE, index + 1, nameValue])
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
  const slot: LazyFragmentSlot = { fragment: undefined, natives: unit.natives, key, reps };
  const slotRef = addReference(unit, slot);
  if (values.length === 2) {
    return {
      rep: "result",
      js: withState(values[0], `H.l2(${slotRef},${values[1]})`),
    };
  }
  if (values.length === 3) {
    return {
      rep: "result",
      js: withState(values[0], `H.l3(${slotRef},${values[1]},${values[2]})`),
    };
  }
  return {
    rep: "result",
    js: `H.lN(${slotRef},[${values.join(",")}])`,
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
    return { rep: fragment.rep, js: withState(values[0], `H.f2(${callee},${values[1]})`) };
  }
  if (values.length === 3) {
    return {
      rep: fragment.rep,
      js: withState(values[0], `H.f3(${callee},${values[1]},${values[2]})`),
    };
  }
  return { rep: fragment.rep, js: `H.fN(${callee},[${values.join(",")}])` };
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
    ? { rep: "raw", js: `H.callPure(${program}, ${JSON.stringify(key)}, ${repsJs}, ${values})` }
    : {
        rep: result,
        js: `H.cross(${program}, ${JSON.stringify(key)}, ${repsJs}, ${JSON.stringify(result)}, ${values})`,
      };
};

const fastStmtResultVal = (value: Slot, locals: Slot[], slot: number): Slot => {
  if (value === ABRUPT) {
    const completion = registers.nativeHeap.completion;
    return completion.value === EMPTY
      ? abrupt(new NCompletion(completion.type, toNative(readVal(locals, slot)), completion.target))
      : ABRUPT;
  }
  return value === EMPTY ? readVal(locals, slot) : value;
};

const fastStmtResult = (value: Slot, last: NativeValue): Slot => {
  if (value === ABRUPT) {
    const completion = registers.nativeHeap.completion;
    return completion.value === EMPTY
      ? abrupt(new NCompletion(completion.type, toNative(last), completion.target))
      : ABRUPT;
  }
  return value === EMPTY ? last : value;
};

const fastStmtResultLazy = (value: Slot, getLast: () => Slot): Slot => {
  if (value === ABRUPT) {
    const completion = registers.nativeHeap.completion;
    return completion.value === EMPTY
      ? abrupt(new NCompletion(completion.type, toNative(getLast()), completion.target))
      : ABRUPT;
  }
  return value === EMPTY ? getLast() : value;
};

const fastNextIterVal = (locals: Slot[], slot: number, fallback: NativeValue): Slot => {
  const found = readVal(locals, slot);
  return found === EMPTY ? fallback : found;
};

const fastNextIterValLazy = (locals: Slot[], slot: number, getFallback: () => Slot): Slot => {
  const found = readVal(locals, slot);
  return found === EMPTY ? getFallback() : found;
};

const fastNextIter = (completion: NCompletion, fallback: NativeValue): Slot => {
  const found = completion.value;
  return found === EMPTY ? fallback : found;
};

const fastNextIterLazy = (completion: NCompletion, getFallback: () => Slot): Slot => {
  const found = completion.value;
  return found === EMPTY ? getFallback() : found;
};

const fastUpdateEmptyCompletion = (found: NCompletion, value: Slot): NCompletion =>
  found.value !== EMPTY ? found : new NCompletion(found.type, toNative(value), found.target);

const isIterContinuing = (locals: Slot[], slot: number, labels: Slot): boolean =>
  locals[slot] !== ABRUPT || loopContinues(toCompletion(locals[slot + 1]), toValue(labels));

const finishIterEnd = (locals: Slot[], slot: number, value: Slot): typeof ABRUPT => {
  const completion = toCompletion(locals[slot + 1]);
  return abrupt(
    completion.value === EMPTY
      ? new NCompletion(completion.type, toNative(value), completion.target)
      : completion,
  );
};

const fastExceptCtx = (
  base: Slot,
  lex: Slot | undefined,
  varEnv: Slot | undefined,
  priv: Slot | undefined,
): NCtx => {
  if (!(base instanceof NCtx)) throw new TlaStepEngineFallback("an EXCEPT of another record");
  return new NCtx(
    lex === undefined ? base.lex : getNumber(lex),
    varEnv === undefined ? base.var : getNumber(varEnv),
    priv === undefined ? base.priv : toValue(priv),
    base.func,
    base.gen,
  );
};

const getHeapCompletion = () => registers.nativeHeap.completion;

const HELPERS = {
  ABRUPT,
  STATE,
  EMPTY,
  A: ABRUPT,
  S: STATE,
  E: EMPTY,
  hc: getHeapCompletion,
  ft: fromTla,
  tv: toValue,
  tn: toNative,
  tr: toRaw,
  rr: readResult,
  rv: readVal,
  rf: fastRestoreFrame,
  lv: fastLocalValue,
  pl: fastPutLocal,
  pt: fastPutLocalThen,
  sr: fastStmtResult,
  sv: fastStmtResultVal,
  sl: fastStmtResultLazy,
  tb: fastToBoolean,
  se: fastStrictEq,
  vt: fastVoidThen,
  nt: fastNotThen,
  ut: fastUnaryThen,
  ue: fastUpdateEmptyThen,
  bn: fastBinaryThen,
  rl: fastRelThen,
  eq: fastEqThen,
  rt: fastResultThen,
  gv: fastGetValueThen,
  l2: callLazy2,
  l3: callLazy3,
  lN: callLazyN,
  f2: callFrag2,
  f3: callFrag3,
  fN: callFragN,
  gi: getIntrinsic,
  gf: getRecordField,
  r1: readFieldRaw,
  r0: readFieldNative,
  ga: getArgument,
  sf: setFrame,
  ab: abrupt,
  bo: toBoolean,
  gt: getType,
  te: throwError,
  rc: getResultCompletion,
  uc: fastUpdateEmptyCompletion,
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
  throwError,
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
  fastStmtResultVal,
  fastStmtResult,
  fastStmtResultLazy,
  fastNextIterVal,
  fastNextIterValLazy,
  fastNextIter,
  fastNextIterLazy,
  fastUpdateEmptyCompletion,
  isIterContinuing,
  finishIterEnd,
  fastExceptCtx,
};

const INLINE_BINARY_OPS = new Set(["+", "-", "*", "/", "%", "<<", ">>", ">>>", "&", "^", "|"]);

const INLINE_RELATIONAL_OPS = new Set(["<", ">", "<=", ">="]);

const FIELDS_BY_NAME: ReadonlyMap<string, Field> = new Map(Object.entries(FIELDS));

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
    refs: [],
    run: () => ABRUPT,
  };
  natives.fragments.set(key, placeholder);
  let compiled: Fragment | null = null;
  const definitionBody = getFastDefinitionBody(natives, definition);
  try {
    compiled = compileFragment(natives, key, definition, definitionBody);
  } catch (error) {
    if (!(error instanceof TlaStepEngineFallback)) throw error;
    addCount(counts.fallbacks, `native: ${key}: ${error.message}`);
  }
  if (compiled !== null && compiled.rep !== rep && referencesOperator(definitionBody, key)) {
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
  placeholder.refs = compiled.refs;
  placeholder.run = compiled.run;
  natives.fragments.set(key, placeholder);
  return placeholder;
};

const compileDirectRun: (args: string, body: string) => DirectRun = Object(Function);

const compileFragment = (
  natives: NativePorts,
  _key: string,
  definition: Definition & { kind: "Operator" },
  definitionBody: Expression,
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
    refIds: undefined,
    isCrossing: false,
    functions: [],
    inlined: 0,
    branchDepth: 0,
    scopeUndoNames: [],
    scopeUndoPrev: [],
  };
  const scope = getParamScope(unit, definition);
  const body = compileTopBody(unit, scope, definitionBody);
  const frameSlot = unit.entryFrameSlot;
  const saving = frameSlot === undefined ? "" : `${getFrameSaving(frameSlot)}; `;
  const result = body.rep === "raw" ? `H.ft(H.tv(${body.js}))` : body.js;
  const helpersSource = unit.functions.length === 0 ? "" : `${unit.functions.join("\n")}\n`;
  const statementsSource = body.statements.length === 0 ? "" : body.statements.join("");
  const source = `"use strict";${helpersSource}${saving}${statementsSource}return ${result}`;
  const templates = natives.templates;
  let run = templates.get(source);
  if (run === undefined) {
    run = compileDirectRun("H,R,L", source);
    templates.set(source, run);
  }
  return {
    rep: body.rep === "raw" ? "n" : body.rep,
    slotCount: unit.slotCount,
    arity: definition.params.length,
    isCrossing: unit.isCrossing,
    refs: unit.references,
    run,
  };
};

export const getCode = (natives: NativePorts, id: number) =>
  getDispatched(
    natives,
    natives.calls,
    natives.callKeys,
    "ProgramCallCode@ProgramCode",
    [0, 0, 0, 0, id],
    id,
  );

export const getHookFragment = (natives: NativePorts, hook: string, args: Value[], id: number) => {
  if (hook === "ProgramRunBody@ProgramCode") {
    return getDispatched(natives, natives.bodies, undefined, hook, args, id);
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
  return fragment.run(HELPERS, fragment.refs, locals);
};

export const runInstantiate = (natives: NativePorts, context: NativeValue, id: number) => {
  const fragment = getDispatched(
    natives,
    natives.instantiations,
    natives.instantiationKeys,
    "ProgramInstantiateCode@ProgramCode",
    [0, 0, id],
    id,
  );
  if (fragment === null) {
    const key = natives.instantiationKeys[id];
    if (key !== null && key !== undefined) {
      const target = getTlaDefinition(natives.program, key);
      if (target?.kind === "Operator" && target.params.length === 2) {
        return crossResult(natives.program, key, ["state", "n"], [STATE, context]);
      }
    }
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
  return toResult(fragment.run(HELPERS, fragment.refs, locals));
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
    const key = natives.callKeys[id];
    if (key !== null && key !== undefined) {
      const target = getTlaDefinition(natives.program, key);
      if (target?.kind === "Operator" && target.params.length === 4) {
        return crossResult(
          natives.program,
          key,
          ["state", "n", "n", "n"],
          [STATE, func, context, args],
        );
      }
    }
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
  return toResult(fragment.run(HELPERS, fragment.refs, locals));
};

export const toResultTla = (state: Value, result: Slot): Value =>
  toResultRecord(state, getCompletion(result));

export const runLoop = (
  natives: NativePorts,
  initialContext: NativeValue,
  loop: Value,
  start: NativeValue,
): NativeValue | typeof ABRUPT => {
  const loopId = getNumber(getField(loop, FIELDS.id));
  const fragment = getDispatched(
    natives,
    natives.iterations,
    natives.iterationKeys,
    "ProgramLoopIteration@ProgramCode",
    [0, 0, loop, 0],
    loopId,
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
  const directKey = fragment === null ? natives.iterationKeys[loopId] : null;
  const directTarget =
    directKey !== null && directKey !== undefined
      ? getTlaDefinition(natives.program, directKey)
      : undefined;
  const crossKey =
    directKey !== null &&
    directKey !== undefined &&
    directTarget?.kind === "Operator" &&
    directTarget.params.length === 4
      ? directKey
      : "ProgramLoopIteration@ProgramCode";
  for (;;) {
    let result: NativeValue | typeof ABRUPT;
    if (fragment === null || locals === undefined) {
      result = crossResult(
        natives.program,
        crossKey,
        ["state", "n", "raw", "n"],
        [STATE, context, loop, value],
      );
    } else {
      locals[1] = context;
      locals[3] = value;
      result = toResult(fragment.run(HELPERS, fragment.refs, locals));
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
