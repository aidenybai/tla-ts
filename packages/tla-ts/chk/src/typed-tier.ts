import {
  COLLECTION_STATES,
  GROWTH_BEFORE_COLLECTION,
  collectGarbage,
  isBun,
} from "./collect-garbage";
import { createStateClaims } from "./state-claims";
import {
  getArgumentName,
  getChildren,
  getDefinitionExpressions,
  getExceptAtExpression,
  getReferencedName,
  someChild,
  isLocallyResolved,
  isRecursiveConstruction,
  type ApplyExpression,
  type Bound,
  type Definition,
  type ExceptPathStep,
  type Expression,
  type FunctionConstructionExpression,
  type FunctionDefinition,
  type LetExpression,
  type OperatorDefinition,
  type SourceLocation,
} from "./ast";
import {
  FIRST_UNCACHED_MASK,
  getTestRow,
  type RecordGuard,
  TEST_ROW_START,
  addPage,
  ATOM_BASE,
  configureTypedTierRuntime,
  countBits,
  createArena,
  DEOPT,
  fillRankByteTable,
  FN_WIDE,
  getMaximumListedValues,
  hashPlain,
  getFingerprinterUnit,
  getSpecUnit,
  hashState,
  HELPERS,
  holdsInvariants,
  isInModel,
  isSame,
  MASK_BITS,
  MAXIMUM_INTEGER,
  MAXIMUM_MOVES_PER_ELEMENT,
  mixHash,
  NewString,
  REC_WIDE,
  TEST_WIDE,
  RecPool,
  RESERVED_BYTES,
  runFingerprinter,
  runSource,
  SPARSE,
  STR_WIDE,
  UNSUPPORTED,
  WIDE,
  writeVarint,
  type Arena,
  type CodeInputs,
  type CompiledSpec,
  type FastEmitContext,
  type Cursor,
  type FingerprinterCode,
  type KeyPosition,
  type LiveBinding,
  type LivePlan,
  type Plain,
  type StateTable,
  type TypedChunkResult,
  addZeroRunLength,
  type ZeroRuns,
  createChunkExpander,
  createLiveEvaluator,
  IDENTITY_WORDS,
  LIVE_HEAD_WORDS,
  LIVE_STEP_WORDS,
  MERGED_LENGTH,
  UNCHANGED_LENGTH,
  type TypedChunk,
  type TypedWorkerProgram,
  UNDECIDED,
} from "./typed-tier-runtime";
import { createInitialChecks } from "./initial-checks";
import { getHelperThreads, getLiveHelperThreads } from "./second-thread";
import { withRule } from "./rule-markers";
import type { EmitStates } from "./rule-engine";
import { UnsupportedRule } from "./rule-syntax";
import type { HashPlan, HashStep } from "./state-hasher";
import type { RuleOperator, RuleShape } from "./rule-program";
import type { PlainFunctionPlan, PlainOrder, PlainOrderLink } from "./plain-order";
import type { RowPlan } from "./packed-states";
import type { CodecPlan, StatePlan } from "./state-codec";
import { getNextSlot } from "./state-slots";
import type { KeyPlan, SignaturePlan, StateKeyPlan } from "./state-key";
import type { ImagePlan, StateImagePlan } from "./state-image";
import type { SpecRules, PackedSearchCodec } from "./rule-search";
import {
  areAllUnitsRules,
  areRulesUsed,
  ATOM_ESCAPE,
  attempt,
  FINGERPRINT_BODY,
  HashKind,
  HashPlanKind,
  ImageKind,
  INTEGER_ESCAPE,
  KeyKind,
  MIXED,
  PlanKind,
  RuleLevel,
  SignatureKind,
} from "./rule-plans";

type RuleEngine = typeof import("./rule-search");
import {
  getDefinitionLevel,
  isConstantLevel,
  isExpressionImpure,
  isImpureDefinition,
  isNonconstant,
} from "./dependencies";
import { CONSTANT_LEVEL, VARIABLE_LEVEL } from "./levels";
import { getLevel, type LiveAtoms } from "./liveness";
import { isStackOverflow, TlaError, TlaStoreLimitError } from "./errors";
import { isErrorNamed } from "./realm-checks";
import { getBoundNames } from "./resolve";
import {
  LIVE_SOURCE_WORD,
  LIVE_STATE_WORD,
  LIVE_STEP_WORD,
  LIVE_SUCCESSOR_WORD,
  LIVE_WORD_KINDS,
} from "./live-masks";
import {
  createLiveGraph,
  type EvaluatedState,
  getLiveAtoms,
  getStepAtoms,
  getStepTakers,
  getSuccessorAtoms,
  type Lasso,
  type LiveAtom,
  type LiveSuccessor,
  type PeriodicGraph,
} from "./liveness-checker";
import type { SpecAction } from "./spec-description";
import { permuteValue, type Images } from "./symmetry";
import type { Solution } from "./tableau";
import { findTraceLasso } from "./trace-liveness";
import {
  bindValue,
  evaluate,
  findGlobalName,
  getBuiltin,
  getBuiltinName,
  getDefinition,
  getStartupValue,
  hasReplayedConstant,
  hasReplayedStartupValue,
  isActionCompositionEnabled,
  isUnassigned,
  isUniformPredicate,
  mapBoundSets,
  type Environment,
  type Scope,
  createTailCallOverflow,
  TAIL_CALL_LIMIT,
} from "./evaluate";
import { divideFingerprints, joinRanges, visitRuns } from "./fingerprint-gap";
import { freeArray } from "./free-array";
import { once } from "./once";
import { getSharedSlots, growSlots, reserveSlots } from "./shared-slots";
import { createIdentifier, getContext } from "./search";
import { forEachInitialState, hasBranches } from "./successors";
import { createTypedWorkers, type TypedWorkers } from "./typed-tier-workers";
import {
  combineExtensions,
  extendFingerprint,
  extendZeros,
  FINGERPRINT_CODE,
  getFingerprintTables,
  getExtension,
  getFunctionHeaderExtension,
  getPairExtension,
  getQuadExtension,
  getRecordHeaderExtension,
  getRecordHeaderValueExtension,
  getRecordTwoFieldExtension,
  getSetHeaderExtension,
  getZeroRunTable,
  getZeroRunTableBatch,
  getZeroRunTables,
  POLYNOMIAL_BYTE,
} from "./tlc/fingerprint";
import { isActualProbabilityShown, OUT_DEGREE_BUCKETS } from "./tlc/summary";
import {
  compareValues,
  createFunction,
  createModelValue,
  createProductSet,
  createSet,
  createSortedFunction,
  createSortedRecord,
  createSortedSet,
  createTuple,
  findSortedIndex,
  getFunctionClass,
  getIntervalSize,
  getMaximumSetSize,
  getRankedCount,
  getStreamedElements,
  isEnumerable,
  isSameValue,
  isOverriddenSet,
  isReducibleSet,
  isSetValue,
  isSettledValue,
  isUnenumeratedSet,
  rankString,
  toFiniteFunction,
  toFiniteSet,
  truncateStringOrder,
  type FunctionValue,
  type LazyFunctionValue,
  type ModelValue,
  type SetValue,
  type UnionValue,
  type Value,
  isCartesianProduct,
  type IntervalValue,
  isNormalizedSet,
  setNormalized,
  VALUE_LAZY_RANGE,
  VALUE_UNSORTED,
} from "./values";

configureTypedTierRuntime({
  getMaximumSetSize,
  getIntervalSize,
  getZeroRunTable,
  getZeroRunTableBatch,
  getExtension: (value) => getExtension(value as Value),
  combineExtensions,
  getSetHeaderExtension,
});

interface IntType {
  kind: "Int";
  target: IntType | MixType | undefined;
  isSequenceKey: boolean;
}

interface BoolType {
  kind: "Bool";
  target: BoolType | OptType | undefined;
}

interface StrType {
  kind: "Str";
  target: Type | undefined;
  modelValueTypes: Set<string>;
  hasString: boolean;
  isStandIn: boolean;
}

interface MixType {
  kind: "Mix";
  target: MixType | undefined;
  hasString: boolean;
  isSettled: boolean;
}

interface OptType {
  kind: "Opt";
  target: OptType | undefined;
}

interface TupType {
  kind: "Tup";
  elements: Type[];
  minimum: number;
  isNullable: boolean;
  isOpen: boolean;
  target: Type | undefined;
}

interface SeqType {
  kind: "Seq";
  element: Type;
  target?: SeqType | MapType;
}

interface RecType {
  kind: "Rec";
  shapes: string[][];
  fields: Map<string, Type>;
  target: RecType | FnType | undefined;
}

interface FnType {
  kind: "Fn";
  key: Type;
  domain: Value[];
  target: SeqType | MapType | FnType | undefined;
  range: Type;
}

interface MapType {
  kind: "Map";
  keys: SetType;
  values: SeqType;
}

interface EmptyType {
  kind: "Empty";
  target: SeqType | MapType | EmptyType | RecType | undefined;
}

interface SetType {
  kind: "Set";
  element: Type;
}

interface VarType {
  kind: "Var";
  target: Type | undefined;
}

interface LambdaType {
  kind: "Lambda";
  argument: Type;
  result: Type;
}

type Type =
  | IntType
  | BoolType
  | StrType
  | SeqType
  | TupType
  | RecType
  | FnType
  | MapType
  | EmptyType
  | SetType
  | VarType
  | LambdaType
  | MixType
  | OptType;

interface Compiled {
  type: Type;
  emit: () => string;
  /** The code for the size of a set, if that doesn't need its elements in an array. */
  emitSize?: () => string | undefined;
  /** The code for the elements of a set in any order, where one can be there more than once. */
  emitUnsorted?: () => string | undefined;
  /** The header of a loop over a set that isn't built first, so its tests run between the loop's steps. */
  emitLoop?: (name: string) => string | undefined;
  isInfallible?: () => boolean;
  emitEqualTo?: (other: string) => string | undefined;
  isUnheldAtom?: () => boolean;
  /** The words of a set of records, if a variable holds it as words. */
  emitWords?: () => string | undefined;
  recordParts?: () => { prefix: number[]; items: string[]; itemTypes: Type["kind"][] } | undefined;
}

const isInfallible = (compiled: Compiled) => compiled.isInfallible?.() === true;

interface CodeBinding {
  kind: "Code";
  compiled: Compiled;
  source: OperatorBinding | undefined;
  function?: {
    definition: FunctionDefinition;
    type: LambdaType;
    getScope: () => TierScope;
    isNext: boolean;
  };
  isSelf?: boolean;
  constant?: Value;
  domain?: Value;
  next?: { compiled: Compiled; variables: string[] };
}

interface OperatorBinding {
  kind: "Operator";
  definition: OperatorDefinition;
  scope: TierScope;
  // TLC applies an argument by name, but keeps its value once the body evaluates it.
  value?: Compiled;
}

type Binding = CodeBinding | OperatorBinding;

type TierScope = ReadonlyMap<string, Binding>;

interface TypedActionProperty {
  action: Expression;
  subscript: Expression;
  scope: Scope | undefined;
}

interface TypedCheck {
  invariants: Expression[];
  constraints: Expression[];
  actionConstraints: Expression[];
  holdsInitialPredicates: ((state: Value[]) => boolean) | undefined;
  acceptsInitialState: (state: Value[]) => boolean;
  actionProperties: TypedActionProperty[];
  init: Expression;
  initPredicates: ReadonlyMap<Expression, Expression>;
  next: Expression;
  scope: Scope | undefined;
  isDeadlockChecked: boolean;
  isFingerprintDistanceTaken: boolean;
  symmetry: Images[] | undefined;
  view: Expression | undefined;
  // The variables in the order TLC compares states in.
  variableOrder: number[];
  liveness: Solution[] | undefined;
  actions: SpecAction[] | undefined;
  /** Whether each call of the next-state relation takes the steps of one action only. */
  isActionChosen?: boolean;
  livenessCheck: "default" | "final" | "off";
  workers: number;
  /** Absent when generated code runs, as it does on Node.js. */
  engine: RuleEngine | undefined;
  /** Holds what enumerating the initial states prints until they are reported. */
  captureInitialOutput: (enumerate: (markState: () => void) => void) => void;
  reportInitialStates: (
    initialStates: TypedResult["initialStates"],
    graph: PeriodicGraph | undefined,
  ) => void;
  reportProgress:
    | ((generated: number, distinct: number, queued: number, depth: number) => Lasso | undefined)
    | undefined;
}

export interface TypedResult {
  generatedStates: number;
  distinctStates: number;
  queuedStates: number;
  depth: number;
  initialStates: { generated: number; distinct: number };
  outDegrees: number[];
  graphStates: number;
  deadlock: TypedPath | undefined;
  violation: TypedViolation | undefined;
  lasso: TypedLasso | undefined;
  // TLC's fingerprints of the states, in runs each below the next.
  forEachFingerprintRun: (visit: (run: BigInt64Array) => void) => void;
  findFingerprintDistance: (workers: TypedWorkers) => bigint | undefined;
  // TLC's distance between the closest fingerprints, when the threads of the search have found it.
  fingerprintDistance?: bigint;
}

interface TypedPath {
  length: number;
  isPathState: (position: number, state: Value[]) => boolean;
}

interface TypedViolation extends TypedPath {
  isStateSeen: boolean;
}

interface TypedLasso extends Lasso {
  states: { index: number; parent: number; isState: (state: Value[]) => boolean }[];
}

const PACKED_SEARCH_STATES = 1 << 5;
const PACKED_SAMPLE_STATES = 1 << 13;
const KEPT_SAMPLE_STEP = 8;
const MAXIMUM_PACKED_SEARCH_STATES = 1 << 17;
const MINIMUM_ESCAPES = 1 << 10;
const MAXIMUM_ESCAPED_SHARE = 1 / 8;
const MAXIMUM_PACKINGS = 3;

const copyPlain = (value: Plain): Plain => (Array.isArray(value) ? value.map(copyPlain) : value);

const UNKNOWN = { reason: "unknown" };
const INIT = { reason: "init" };
const STOP = { reason: "stop" };

const isRetried = (error: unknown) =>
  error === UNSUPPORTED ||
  error === UNKNOWN ||
  error === SPARSE ||
  error === WIDE ||
  error === STR_WIDE;

const createInt = (isSequenceKey = false): IntType => ({
  kind: "Int",
  target: undefined,
  isSequenceKey,
});
const createStr = (): StrType => ({
  kind: "Str",
  target: undefined,
  modelValueTypes: new Set(),
  hasString: false,
  isStandIn: false,
});

const createText = (): StrType => ({ ...createStr(), hasString: true });

const isString = (type: Type) => resolveType(type).kind === "Str";

const checkAtoms = (type: StrType) => {
  if (type.modelValueTypes.size > 1 || (type.modelValueTypes.size === 1 && type.hasString)) {
    throw UNSUPPORTED;
  }
};

const addAtom = (type: StrType, plains: Plains, value: Value) => {
  if (typeof value === "string") type.hasString = true;
  if (typeof value === "object" && value.kind === "ModelValue" && value.type !== undefined) {
    type.modelValueTypes.add(value.type);
  }
  checkAtoms(type);
  return getAtom(plains, value);
};
const createMix = (): MixType => ({
  kind: "Mix",
  target: undefined,
  hasString: false,
  isSettled: false,
});

const holdString = (type: MixType) => {
  if (!typing.isMixed) {
    typing.isMixWanted = true;
    throw UNSUPPORTED;
  }
  if (type.isSettled && !type.hasString) throw UNSUPPORTED;
  type.hasString = true;
};

// TLC raises an error for an integer that it compares with a string.
const isClashingScalar = (type: Type) => {
  if (type.kind !== "Mix") return false;
  type.isSettled = true;
  return type.hasString;
};

const createOption = (): OptType => ({ kind: "Opt", target: undefined });
const NULL_FIELD = "\u0000";
const MAXIMUM_COMPARISONS = 8;
const MAXIMUM_INSERTION_SORT = 32;
const MAXIMUM_SCANNED_KEYS = 16;
const MAXIMUM_SCANNED_FIELDS = 100;
const MAXIMUM_INLINES = 10_000;
const MAXIMUM_JOINED_STRINGS = 32;
const MAXIMUM_DISCARDED_PASSES = 3;
const MINIMUM_DISCARDED_STATES = 50_000;
const MAXIMUM_CONSTANT_SET = 100000;
const MAXIMUM_TABLE = 1024;
const MAXIMUM_OPENED_TUPLE = 1024;
const MINIMUM_ZERO_RUN = 8;
const MAXIMUM_ZERO_RUN = 256;
const WORD_BITS = 32;
const FIXED_TERM_BITS = 8;
const MAXIMUM_JOINT_VALUES = 4096;
const MAXIMUM_JOINT_KEYS = 6;

const createVar = (): VarType => ({ kind: "Var", target: undefined });

const createBool = (): BoolType => ({ kind: "Bool", target: undefined });

const typing = { isSparse: false, isVaried: false, isMixed: false, isMixWanted: false };

const resolveType = (type: Type): Type => {
  if (
    type.kind === "Map" ||
    type.kind === "Set" ||
    type.kind === "Lambda" ||
    type.target === undefined
  ) {
    return type;
  }
  const target = resolveType(type.target);
  if (type.kind === "Var") type.target = target;
  if (type.kind === "Rec" && target.kind === "Rec") type.target = target;
  return target;
};

const createTupleType = (elements: Type[]): TupType => ({
  kind: "Tup",
  elements,
  minimum: elements.length,
  isNullable: false,
  isOpen: false,
  target: undefined,
});

const openTuple = (type: Type, length: number) => {
  if (type.kind === "Var") {
    unify(type, { ...createTupleType(Array.from({ length }, createVar)), isOpen: true });
    return;
  }
  if (type.kind !== "Tup" || !type.isOpen) return;
  while (type.elements.length < length) type.elements.push(createVar());
  type.minimum = type.elements.length;
};

const isFixedTuple = (type: TupType) => type.minimum === type.elements.length && !type.isNullable;

const createRecord = (names: string[], fields: Type[]): RecType => ({
  kind: "Rec",
  shapes: [names],
  fields: new Map(names.map((name, index) => [name, fields[index]])),
  target: undefined,
});

const isSequenceKeys = (keys: Value[]) => keys.every((key, index) => key === index + 1);

const isSequenceDomain = (type: FnType) => isSequenceKeys(type.domain);

const createMap = (): MapType => ({
  kind: "Map",
  keys: { kind: "Set", element: createVar() },
  values: { kind: "Seq", element: createVar() },
});

const expectMap = (type: Type) => {
  if (resolveType(type).kind === "Empty") unify(type, createMap());
  return getMap(type);
};

const getMap = (type: Type) => {
  const resolved = resolveType(type);
  return resolved.kind === "Map" ? resolved : undefined;
};

const getShapeIndex = (record: RecType, names: string[]) =>
  record.shapes.findIndex(
    (shape) =>
      shape === names ||
      (shape.length === names.length && shape.every((name, index) => name === names[index])),
  );

const isRecordOnDomain = (record: RecType, domain: Value[]) =>
  record.shapes.every(
    (shape) =>
      shape.length === domain.length &&
      domain.every((key) => typeof key === "string" && shape.includes(key)),
  );

const isStructure = (type: Type) => ["Seq", "Tup", "Empty", "Fn", "Map", "Set"].includes(type.kind);

const unify = (left: Type, right: Type): void => {
  const leftType = resolveType(left);
  const rightType = resolveType(right);
  if (leftType === rightType) return;
  if (leftType.kind === "Var") {
    leftType.target = rightType;
    return;
  }
  if (rightType.kind === "Var") {
    rightType.target = leftType;
    return;
  }
  if (typing.isVaried && leftType.kind === "Str" && rightType.kind === "Tup") {
    return unify(rightType, leftType);
  }
  // TLC finds an untyped model value unequal to and less than any tuple.
  if (typing.isVaried && leftType.kind === "Tup" && rightType.kind === "Str") {
    if (rightType.hasString || rightType.modelValueTypes.size > 0) throw UNSUPPORTED;
    leftType.isNullable = true;
    rightType.target = leftType;
    return;
  }
  if (rightType.kind === "Str" && rightType.isStandIn && isStructure(leftType)) {
    rightType.target = leftType;
    return;
  }
  if (leftType.kind === "Str" && leftType.isStandIn && isStructure(rightType)) {
    return unify(rightType, leftType);
  }
  if (leftType.kind === "Tup" || rightType.kind === "Tup") {
    if (
      leftType.kind === "Tup" &&
      rightType.kind === "Tup" &&
      (leftType.isOpen || rightType.isOpen)
    ) {
      const [open, other] = leftType.isOpen ? [leftType, rightType] : [rightType, leftType];
      if (!other.isOpen && open.elements.length > other.elements.length) throw UNSUPPORTED;
      openTuple(other, open.elements.length);
      open.target = other;
      for (let index = 0; index < open.elements.length; index++)
        unify(other.elements[index], open.elements[index]);
      return;
    }
    if (
      leftType.kind === "Tup" &&
      rightType.kind === "Tup" &&
      (leftType.elements.length === rightType.elements.length || typing.isVaried)
    ) {
      const [longer, shorter] =
        leftType.elements.length >= rightType.elements.length
          ? [leftType, rightType]
          : [rightType, leftType];
      shorter.target = longer;
      longer.minimum = Math.min(longer.minimum, shorter.minimum);
      longer.isNullable ||= shorter.isNullable;
      for (let index = 0; index < shorter.elements.length; index++)
        unify(longer.elements[index], shorter.elements[index]);
      return;
    }
    return unify(toSequence(leftType), toSequence(rightType));
  }
  if (leftType.kind === "Empty" && rightType.kind !== "Empty") return unify(rightType, leftType);
  if (rightType.kind === "Empty") {
    if (leftType.kind === "Fn") {
      const target: Type = isSequenceDomain(leftType)
        ? { kind: "Seq", element: createVar() }
        : createMap();
      rightType.target = target;
      return unify(target, leftType);
    }
    // TLC's empty function is also the record without fields.
    if (leftType.kind === "Rec") {
      if (getShapeIndex(leftType, []) === -1) leftType.shapes.push([]);
      rightType.target = leftType;
      return;
    }
    if (leftType.kind !== "Seq" && leftType.kind !== "Map" && leftType.kind !== "Empty") {
      throw UNSUPPORTED;
    }
    rightType.target = leftType;
    return;
  }
  const isLeftScalar =
    leftType.kind === "Int" || leftType.kind === "Str" || leftType.kind === "Mix";
  const isRightScalar =
    rightType.kind === "Int" || rightType.kind === "Str" || rightType.kind === "Mix";
  if (isLeftScalar && isRightScalar) {
    const mix: MixType =
      leftType.kind === "Mix" ? leftType : rightType.kind === "Mix" ? rightType : createMix();
    if (leftType.kind === "Str" && rightType.kind === "Str") {
      for (const type of rightType.modelValueTypes) leftType.modelValueTypes.add(type);
      leftType.hasString ||= rightType.hasString;
      leftType.isStandIn &&= rightType.isStandIn;
      checkAtoms(leftType);
    }
    if (leftType.kind === "Int" && rightType.kind === "Int") {
      leftType.isSequenceKey ||= rightType.isSequenceKey;
    }
    if (leftType.kind === "Mix" && rightType.kind === "Mix") {
      if (rightType.hasString) holdString(leftType);
      if (leftType.hasString) holdString(rightType);
      leftType.isSettled ||= rightType.isSettled;
    }
    if (leftType.kind === rightType.kind) {
      rightType.target = leftType;
      return;
    }
    for (const type of [leftType, rightType]) {
      if (type === mix) continue;
      if (type.kind === "Str" && type.modelValueTypes.size > 0) throw UNSUPPORTED;
      if (type.kind === "Str" && type.hasString) holdString(mix);
      type.target = mix;
    }
    return;
  }
  const isLeftOption =
    leftType.kind === "Bool" || leftType.kind === "Opt" || leftType.kind === "Str";
  const isRightOption =
    rightType.kind === "Bool" || rightType.kind === "Opt" || rightType.kind === "Str";
  if (
    isLeftOption &&
    isRightOption &&
    [leftType.kind, rightType.kind].some((kind) => kind === "Bool" || kind === "Opt")
  ) {
    if (leftType.kind === rightType.kind) {
      rightType.target = leftType;
      return;
    }
    const option: OptType =
      leftType.kind === "Opt" ? leftType : rightType.kind === "Opt" ? rightType : createOption();
    for (const type of [leftType, rightType]) {
      if (type.kind === "Str" && (type.hasString || type.modelValueTypes.size > 0))
        throw UNSUPPORTED;
      if (type !== option) type.target = option;
    }
    return;
  }
  if (leftType.kind === "Str" && rightType.kind === "Rec") return unify(rightType, leftType);
  if (leftType.kind === "Rec" && rightType.kind === "Str") {
    if (rightType.hasString || rightType.modelValueTypes.size > 0) throw UNSUPPORTED;
    if (getShapeIndex(leftType, [NULL_FIELD]) === -1) leftType.shapes.push([NULL_FIELD]);
    if (!leftType.fields.has(NULL_FIELD)) leftType.fields.set(NULL_FIELD, createStr());
    rightType.target = leftType;
    return;
  }
  if (leftType.kind === "Fn" && rightType.kind === "Seq") return unify(rightType, leftType);
  if (leftType.kind === "Seq" && rightType.kind === "Fn") {
    if (!isSequenceDomain(rightType)) {
      if (!typing.isSparse) throw SPARSE;
      const map = createMap();
      unify(map, rightType);
      return unify(leftType, map);
    }
    rightType.target = leftType;
    return unify(leftType.element, rightType.range);
  }
  if (leftType.kind === "Fn" && rightType.kind === "Map") return unify(rightType, leftType);
  if (leftType.kind === "Map" && rightType.kind === "Fn") {
    rightType.target = leftType;
    unify(leftType.keys.element, rightType.key);
    return unify(leftType.values.element, rightType.range);
  }
  if (leftType.kind === "Rec" && rightType.kind === "Fn") return unify(rightType, leftType);
  // TLC compares, orders, fingerprints and prints a record as the function on its field names.
  if (
    leftType.kind === "Fn" &&
    rightType.kind === "Rec" &&
    isRecordOnDomain(rightType, leftType.domain)
  ) {
    rightType.target = leftType;
    for (const field of rightType.fields.values()) unify(leftType.range, field);
    return;
  }
  const kinds = [leftType.kind, rightType.kind];
  if (leftType.kind === "Map" && rightType.kind === "Seq") return unify(rightType, leftType);
  if (leftType.kind === "Seq" && rightType.kind === "Map" && typing.isSparse) {
    leftType.target = rightType;
    unify(rightType.keys.element, createInt());
    return unify(rightType.values.element, leftType.element);
  }
  if (kinds.includes("Seq") && (kinds.includes("Map") || kinds.includes("Rec"))) throw SPARSE;
  if ([leftType, rightType].some((type) => type.kind === "Int" && type.isSequenceKey)) throw SPARSE;
  if (leftType.kind !== rightType.kind) throw UNSUPPORTED;
  if (leftType.kind === "Map" && rightType.kind === "Map") {
    unify(leftType.keys, rightType.keys);
    return unify(leftType.values, rightType.values);
  }
  if (leftType.kind === "Seq" && rightType.kind === "Seq") {
    rightType.target = leftType;
    return unify(leftType.element, rightType.element);
  }
  if (leftType.kind === "Set" && rightType.kind === "Set") {
    return unify(leftType.element, rightType.element);
  }
  if (leftType.kind === "Fn" && rightType.kind === "Fn") {
    // TLC's functions on 1..n are sequences, so functions on two such domains share a sequence type.
    if (!isSameDomain(leftType.domain, rightType.domain)) {
      const sequence: Type = { kind: "Seq", element: createVar() };
      unify(sequence, leftType);
      return unify(sequence, rightType);
    }
    rightType.target = leftType;
    unify(leftType.key, rightType.key);
    return unify(leftType.range, rightType.range);
  }
  if (leftType.kind === "Lambda" && rightType.kind === "Lambda") {
    unify(leftType.argument, rightType.argument);
    return unify(leftType.result, rightType.result);
  }
  if (leftType.kind === "Rec" && rightType.kind === "Rec") {
    rightType.target = leftType;
    for (let index = 0; index < rightType.shapes.length; index++) {
      const shape = rightType.shapes[index];
      if (getShapeIndex(leftType, shape) === -1) leftType.shapes.push(shape);
    }
    for (const [name, field] of rightType.fields) {
      const known = leftType.fields.get(name);
      if (known) unify(known, field);
      if (!known) leftType.fields.set(name, field);
    }
  }
};

const toSequence = (type: Type): Type => {
  if (type.kind !== "Tup") return type;
  if (type.isNullable) throw UNSUPPORTED;
  const sequence: SeqType = { kind: "Seq", element: createVar() };
  type.target = sequence;
  for (let index = 0; index < type.elements.length; index++)
    unify(sequence.element, type.elements[index]);
  return sequence;
};

const getInnerTypes = (type: Type): Type[] => {
  switch (type.kind) {
    case "Seq":
    case "Set":
      return [type.element];
    case "Tup":
      return type.elements;
    case "Map":
      return [type.keys, type.values];
    case "Fn":
      return [type.range];
    case "Rec":
      return [...type.fields.values()];
    default:
      return [];
  }
};

const isRecursive = (record: RecType) => {
  const visited = new Set<Type>();
  const isReaching = (type: Type): boolean => {
    const resolved = resolveType(type);
    if (resolved === record) return true;
    if (visited.has(resolved)) return false;
    visited.add(resolved);
    return getInnerTypes(resolved).some(isReaching);
  };
  return record.shapes.length > 1 && getInnerTypes(record).some(isReaching);
};

const isMixedKeyed = (type: Type): type is MapType =>
  type.kind === "Map" && resolveType(type.keys.element).kind === "Mix";

const hasInside = (type: Type, isSought: (inner: Type) => boolean) => {
  const visited = new Set<Type>();
  const isInside = (inner: Type): boolean => {
    const resolved = resolveType(inner);
    if (visited.has(resolved)) return false;
    visited.add(resolved);
    return isSought(resolved) || getInnerTypes(resolved).some(isInside);
  };
  return isInside(type);
};

const hasMixedKeys = (type: Type) => hasInside(type, isMixedKeyed);

const isClashing = (type: Type) => hasInside(type, isClashingScalar);

const getClashGuard = (name: string, isAtomExpected: boolean) =>
  `(${name} ${isAtomExpected ? ">=" : "<"} ${ATOM_BASE} || H.deopt())`;

const rejectClashingKeys = (type: Type) => {
  if (isClashing(type)) throw UNSUPPORTED;
};

const isClashingSet = (type: Type) => type.kind === "Set" && isClashing(type.element);

// TLC compares two sets by their sizes or by their parts, whichever its classes for them do first.
const rejectClashingSets = (type: Type) => {
  if (hasInside(type, isClashingSet)) throw UNSUPPORTED;
};

const rejectMixedKeys = (type: Type) => {
  if (hasMixedKeys(type)) throw UNSUPPORTED;
};

const MAXIMUM_TYPE_DEPTH = 100;

const closeType = (type: Type, path: Type[] = []): Type => {
  const resolved = resolveType(type);
  if (resolved.kind === "Lambda") throw UNSUPPORTED;
  if (resolved.kind === "Rec" && resolved.shapes.length === 0) throw UNSUPPORTED;
  if (resolved.kind === "Var") {
    const integer = createInt();
    resolved.target = integer;
    return integer;
  }
  if (resolved.kind === "Empty") {
    const sequence: SeqType = { kind: "Seq", element: createInt() };
    resolved.target = sequence;
    return sequence;
  }
  const index = path.indexOf(resolved);
  if (index !== -1) {
    if (path.slice(index).some((inner) => inner.kind === "Rec" && inner.shapes.length > 1))
      return resolved;
    throw UNSUPPORTED;
  }
  // V8 compiles the code nested as deep as a type in time quadratic in its depth, and overflows its stack near 1,000 levels.
  if (path.length === MAXIMUM_TYPE_DEPTH) throw UNSUPPORTED;
  path.push(resolved);
  for (const inner of getInnerTypes(resolved)) closeType(inner, path);
  path.pop();
  return resolved;
};

const getFieldNames = (value: FunctionValue) => value.domain.map(String).sort();

const getFieldType = (record: RecType, name: string) => {
  const known = record.fields.get(name);
  if (known) return known;
  const type: Type = createVar();
  record.fields.set(name, type);
  return type;
};

const findFieldIndex = (domain: Value[], name: string) =>
  domain.length > MAXIMUM_SCANNED_FIELDS ? findSortedIndex(domain, name) : domain.indexOf(name);

const getField = (value: FunctionValue, name: string) =>
  value.range[findFieldIndex(value.domain, name)];

const getIntervalBounds = (elements: Value[]) => {
  if (elements.length === 0) return undefined;
  const low = elements[0];
  if (typeof low !== "number") return undefined;
  const isInterval = elements.every((element, index) => element === low + index);
  return isInterval ? { low, high: low + elements.length - 1 } : undefined;
};

const unifyElements = (elements: Type[], element: Type) => {
  for (const inner of elements) unify(element, inner);
};

const getSetParts = (value: Value): Value[] => {
  if (typeof value !== "object") return [];
  if (value.kind === "Set" || value.kind === "MixedSet") return value.elements;
  if (value.kind === "SetOperation") return [value.left, value.right];
  if (value.kind === "ProductSet") return value.factors;
  if (value.kind === "RecordSet") return value.sets;
  if (value.kind === "FunctionSet") return [value.range];
  return "base" in value ? [value.base] : [];
};

// TLC tests a value against the sets that a lazy set is built from, which can reject kinds of values that its elements don't show.
const isKindHidden = (value: Value): boolean => {
  if (!isSetValue(value)) return false;
  if (isOverriddenSet(value)) return value.kind === "SequenceSet";
  return getSetParts(value).some(isKindHidden) || (!isReducibleSet(value) && getSize(value) === 0);
};

const getValueType = (value: Value, plains: Plains): Type => {
  if (typeof value === "number") return createInt();
  if (typeof value === "boolean") return createBool();
  if (typeof value === "string" || value.kind === "ModelValue") {
    const type = createStr();
    addAtom(type, plains, value);
    return type;
  }
  if (value.kind === "LazyFunction") return getValueType(toFiniteFunction(value), plains);
  if (value.kind === "Interval") return { kind: "Set", element: createInt() };
  if (value.kind !== "Function") {
    const element: Type = createVar();
    if (isKindHidden(value)) throw UNSUPPORTED;
    for (const inner of getElements(value)) unify(element, getValueType(inner, plains));
    return { kind: "Set", element };
  }
  if (value.domain.length === 0 && plains.isSparse) return { kind: "Empty", target: undefined };
  if (value.functionClass === "tuple" || value.domain.length === 0) {
    const elements = value.range.map((inner) => getValueType(inner, plains));
    if (plains.isTupled && elements.length > 0) return createTupleType(elements);
    const element: Type = createVar();
    unifyElements(elements, element);
    return { kind: "Seq", element };
  }
  if (value.functionClass === "record") {
    const names = getFieldNames(value);
    return createRecord(
      names,
      names.map((name) => getValueType(getField(value, name), plains)),
    );
  }
  const range: Type = createVar();
  for (const inner of value.range) unify(range, getValueType(inner, plains));
  return createFnType(value.domain, range, plains);
};

const isSameDomain = (left: Value[], right: Value[]) =>
  left === right ||
  (left.length === right.length && left.every((key, index) => isSameValue(key, right[index])));

const unifyValue = (type: Type, value: Value, plains: Plains): void => {
  if (typeof value === "object" && value.kind === "LazyFunction") {
    return unifyValue(type, toFiniteFunction(value), plains);
  }
  const resolved = resolveType(type);
  const isMatch =
    (resolved.kind === "Int" && typeof value === "number") ||
    (resolved.kind === "Bool" && typeof value === "boolean") ||
    (resolved.kind === "Str" && typeof value === "string" && plains.ids.has(value)) ||
    (resolved.kind === "Mix" && typeof value === "number");
  if (isMatch) return;
  if (resolved.kind === "Set" && typeof value === "object" && value.kind !== "Function") {
    const elements = getElements(value);
    for (let index = 0; index < elements.length; index++)
      unifyValue(resolved.element, elements[index], plains);
    return;
  }
  if (typeof value !== "object" || value.kind !== "Function" || value.domain.length === 0) {
    return unify(resolved, getValueType(value, plains));
  }
  if (resolved.kind === "Seq" && value.functionClass === "tuple") {
    for (let index = 0; index < value.range.length; index++)
      unifyValue(resolved.element, value.range[index], plains);
    return;
  }
  if (resolved.kind === "Rec" && value.functionClass === "record") {
    const names = getFieldNames(value);
    if (getShapeIndex(resolved, names) === -1) return unify(resolved, getValueType(value, plains));
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      unifyValue(getFieldType(resolved, name), getField(value, name), plains);
    }
    return;
  }
  const isSameFunction =
    resolved.kind === "Fn" &&
    value.functionClass !== "tuple" &&
    value.functionClass !== "record" &&
    isSameDomain(resolved.domain, value.domain);
  if (!isSameFunction) return unify(resolved, getValueType(value, plains));
  for (const inner of value.range) unifyValue(resolved.range, inner, plains);
};

const createFnType = (domain: Value[], range: Type, plains: Plains): FnType => {
  const key: Type = createVar();
  for (const element of domain) unify(key, getValueType(element, plains));
  return {
    kind: "Fn",
    key,
    domain,
    range,
    target: undefined,
  };
};

interface SearchCounts {
  generated: number;
  distinct: number;
  depth: number;
}

const createSearchCounts = (): SearchCounts => ({ generated: 0, distinct: 0, depth: 0 });

interface Plains {
  joined: string[];
  discardedStates: number;
  statistics: SearchCounts;
  ids: Map<string | ModelValue, number>;
  values: (string | ModelValue)[];
  isMaskUsed: boolean;
  isStrMaskUsed: boolean;
  isRecMaskUsed: boolean;
  /** The words of a variable that holds a set of records, or 0 if it's an array of them. */
  recordWords: number;
  /** Whether a rule can find the records with some values by their bits. */
  areTestsUsed: boolean;
  /** Whether such a record can have a field that is an integer or a model value. */
  isMixKept: boolean;
  isPackedFnUsed: boolean;
  recPools: Map<RecType, RecPool>;
  recPoolList: RecPool[];
  isSparse: boolean;
  isTupled: boolean;
  isVaried: boolean;
  /** Whether a value can be a string in one state and an integer in another. */
  isMixed: boolean;
  isMixWanted: boolean;
  isGuessed: boolean;
  isInitCompiled: boolean;
  /** How a search that turned out large keeps its states. */
  rows: RowPlan | undefined;
  /** The states that `rows` was made for. */
  packedStates: Plain[][];
  packings: number;
}

class PackedRowsFound {
  readonly rows: RowPlan | undefined;
  readonly states: Plain[][];
  readonly progress: SearchProgress | undefined;

  constructor(rows: RowPlan | undefined, states: Plain[][], progress: SearchProgress | undefined) {
    this.rows = rows;
    this.states = states;
    this.progress = progress;
  }
}

const createRecComparator = (
  type: RecType,
  values: (string | ModelValue)[],
): ((left: Plain[], right: Plain[]) => number) => {
  const offset = type.shapes.length === 1 ? 0 : 1;
  const orders = type.shapes.map((shape) =>
    shape.toSorted((left, right) => compareValues(left, right)),
  );
  const shapeCount = orders.length;
  const shapeOrder = orders.flatMap((left) => orders.map((right) => compareShapes(left, right)));
  const fieldPositions = type.shapes.map((shape, tag) =>
    orders[tag].map((field) => offset + shape.indexOf(field)),
  );
  const fieldKinds = type.shapes.map((_shape, tag) =>
    orders[tag].map((field) => closeType(getFieldType(type, field)).kind),
  );
  const compareFields = (kind: Type["kind"], left: number, right: number) => {
    const base = kind === "Mix" ? ATOM_BASE : 0;
    const isLeftAtom = (kind === "Str" || kind === "Mix") && left >= base;
    const isRightAtom = (kind === "Str" || kind === "Mix") && right >= base;
    if (isLeftAtom && isRightAtom) return compareAtoms(values[left - base], values[right - base]);
    if (isLeftAtom || isRightAtom) return isLeftAtom ? -1 : 1;
    return left - right;
  };
  return (left, right) => {
    if (left === right) return 0;
    let tag = 0;
    if (offset === 1) {
      const leftTag = Number(left[0]);
      const rightTag = Number(right[0]);
      if (leftTag !== rightTag) return shapeOrder[leftTag * shapeCount + rightTag];
      tag = leftTag;
    }
    const positions = fieldPositions[tag];
    const kinds = fieldKinds[tag];
    for (let index = 0; index < positions.length; index++) {
      const position = positions[index];
      const cmp = compareFields(kinds[index], Number(left[position]), Number(right[position]));
      if (cmp !== 0) return cmp;
    }
    return 0;
  };
};

const isScalarRecType = (type: RecType, isMixKept = false) =>
  !isRecursive(type) &&
  type.shapes.length > 0 &&
  getShapeIndex(type, [NULL_FIELD]) === -1 &&
  type.shapes.every((shape) =>
    shape.every((field) => {
      const fieldType = closeType(getFieldType(type, field));
      const kind = fieldType.kind;
      if (kind === "Mix") return isMixKept && !isClashingScalar(fieldType);
      return kind === "Int" || kind === "Str" || kind === "Bool";
    }),
  );

const getRecPool = (type: Type, plains: Plains): RecPool => {
  const resolved = resolveType(type);
  const element = resolved.kind === "Set" ? closeType(resolved.element) : closeType(resolved);
  if (element.kind !== "Rec") throw UNSUPPORTED;
  const existing = plains.recPools.get(element);
  if (existing !== undefined) return existing;
  const offset = element.shapes.length === 1 ? 0 : 1;
  let maxLen = offset;
  for (let index = 0; index < element.shapes.length; index++) {
    const len = offset + element.shapes[index].length;
    if (len > maxLen) maxLen = len;
  }
  const pool = new RecPool(
    maxLen,
    createRecComparator(element, plains.values),
    undefined,
    plains.isRecMaskUsed ? 1 : plains.recordWords,
  );
  plains.recPools.set(element, pool);
  plains.recPoolList.push(pool);
  return pool;
};

const getRecPoolIndex = (type: Type, plains: Plains): number => {
  const pool = getRecPool(type, plains);
  return plains.recPoolList.indexOf(pool);
};

const getAtom = (plains: Plains, value: Value) => {
  if (typeof value !== "string" && (typeof value !== "object" || value.kind !== "ModelValue")) {
    throw UNSUPPORTED;
  }
  const known = plains.ids.get(value);
  if (known !== undefined) return known;
  // TLC's fingerprint keeps only the low byte of each character, so it merges such strings.
  if (typeof value === "string" && Array.from(value).some((item) => item.charCodeAt(0) > 0xff)) {
    throw UNSUPPORTED;
  }
  plains.ids.set(value, plains.values.push(value) - 1);
  return plains.values.length - 1;
};

const compareAtoms = (left: string | ModelValue, right: string | ModelValue) => {
  if (typeof left === "object" && left.kind === "ModelValue") {
    return typeof right === "object" && right.kind === "ModelValue" ? left.rank - right.rank : -1;
  }
  return typeof right === "string" ? compareValues(left, right) : 1;
};

const getOptionAtom = (plains: Plains, value: Value) => {
  if (typeof value === "object" && value.kind === "ModelValue" && value.type === undefined) {
    return getAtom(plains, value);
  }
  throw UNSUPPORTED;
};

const getMixedAtom = (type: MixType, plains: Plains, value: Value) => {
  if (typeof value === "string") {
    holdString(type);
    return ATOM_BASE + getAtom(plains, value);
  }
  if (typeof value === "object" && value.kind === "ModelValue" && value.type === undefined) {
    return ATOM_BASE + getAtom(plains, value);
  }
  throw UNSUPPORTED;
};

const isIntMask = (type: Type, plains: Plains) => {
  const resolved = resolveType(type);
  if (resolved.kind !== "Set") throw UNSUPPORTED;
  return closeType(resolved.element).kind === "Int" && plains.isMaskUsed;
};

const isStrMask = (type: Type, plains: Plains) => {
  const resolved = resolveType(type);
  if (resolved.kind !== "Set") throw UNSUPPORTED;
  return closeType(resolved.element).kind === "Str" && plains.isStrMaskUsed;
};

const isRecMask = (type: Type, plains: Plains) => {
  const resolved = resolveType(type);
  if (resolved.kind !== "Set") throw UNSUPPORTED;
  if (!plains.isRecMaskUsed) return false;
  const element = closeType(resolved.element);
  return element.kind === "Rec" && isScalarRecType(element);
};

const getWidePoolIndex = (type: Type, plains: Plains): number | undefined => {
  if (plains.recordWords === 0) return undefined;
  const resolved = resolveType(type);
  if (resolved.kind !== "Set") return undefined;
  const element = closeType(resolved.element);
  if (element.kind !== "Rec" || !isScalarRecType(element, plains.isMixKept)) return undefined;
  return getRecPoolIndex(resolved, plains);
};

const WORDS_TYPE: Type = { kind: "Seq", element: createInt() };

const getStoredType = (type: Type, plains: Plains): Type =>
  getWidePoolIndex(type, plains) === undefined ? type : WORDS_TYPE;

const createStoredReader = (type: Type, plains: Plains) => {
  const read = createValueReader(type, plains);
  const index = getWidePoolIndex(type, plains);
  if (index === undefined) return read;
  const pool = plains.recPoolList[index];
  return (plain: Plain) => read(expandWords(pool, plain));
};

const expandWords = (pool: RecPool, words: Plain) => {
  if (!Array.isArray(words)) throw DEOPT;
  return pool.expand(words);
};

const packRecords = (type: Type, plains: Plains, value: Plain): Plain => {
  const index = getWidePoolIndex(type, plains);
  if (index === undefined) return value;
  if (!Array.isArray(value)) throw DEOPT;
  return plains.recPoolList[index].pack(value);
};

const isMask = (type: Type, plains: Plains) =>
  isIntMask(type, plains) || isStrMask(type, plains) || isRecMask(type, plains);

interface FnPack {
  len: number;
  bits: number;
  mask: number;
  isBool: boolean;
}

const getFnPack = (type: Type, plains: Plains): FnPack | undefined => {
  if (!plains.isPackedFnUsed) return undefined;
  const resolved = resolveType(type);
  if (resolved.kind !== "Fn") return undefined;
  const len = resolved.domain.length;
  if (len < 2) return undefined;
  const range = closeType(resolved.range);
  if (range.kind === "Bool") {
    if (len > MASK_BITS) return undefined;
    return { len, bits: 1, mask: 1, isBool: true };
  }
  if (range.kind === "Int" || range.kind === "Str") {
    if (len > 15) return undefined;
    const bits = Math.min(8, Math.floor(WORD_BITS / len));
    if (bits < 2) return undefined;
    return { len, bits, mask: (1 << bits) - 1, isBool: false };
  }
  return undefined;
};

const isMapKeyMask = (type: Type, plains: Plains) => {
  if (isStrMask(type, plains)) throw STR_WIDE;
  if (isRecMask(type, plains)) throw REC_WIDE;
  return isIntMask(type, plains);
};

const getMaskBitIdsCode = (type: Type, plains: Plains, code: string) =>
  isRecMask(type, plains)
    ? `RP[${getRecPoolIndex(type, plains)}].bitIds(${code})`
    : isStrMask(type, plains)
      ? `H.strBits(R, RI, ${code})`
      : `H.bits(${code})`;

const getMaskElementsCode = (type: Type, plains: Plains, code: string) =>
  isRecMask(type, plains)
    ? `RP[${getRecPoolIndex(type, plains)}].elements(${code})`
    : isStrMask(type, plains)
      ? `H.strBits(R, RI, ${code})`
      : `H.bits(${code})`;

const parseSmallNonNegInt = (code: string, limit: number): number | undefined => {
  if (!/^\d+$/.test(code)) return undefined;
  const value = Number(code);
  return value < limit ? value : undefined;
};

const isNumericTypeKind = (kind: Type["kind"]) => kind === "Int" || kind === "Str";

const isSimpleIdent = (code: string) => /^[a-zA-Z_$]\w*$/.test(code);

const getIndexRange = (
  program: Program,
  expression: string,
): readonly [number, number] | undefined => {
  const direct = program.intRanges.get(expression);
  if (direct !== undefined) return direct;
  const match = /^\(?([a-zA-Z_$]\w*)\)?(?:\s*-\s*(\d+))?$/.exec(expression);
  if (match === null) return undefined;
  const range = program.intRanges.get(match[1]);
  if (range === undefined) return undefined;
  const offset = match[2] === undefined ? 0 : Number(match[2]);
  return [range[0] - offset, range[1] - offset];
};

const getMaskBitExpr = (program: Program, setType: Type, item: Compiled): string => {
  if (!isRecMask(setType, program.plains)) {
    const code = item.emit();
    const small = parseSmallNonNegInt(code, MASK_BITS);
    if (small !== undefined) return String(1 << small);
    const range = getIndexRange(program, code);
    if (range !== undefined && range[0] >= 0 && range[1] < MASK_BITS) return `(1 << (${code}))`;
    return `H.bit(${code})`;
  }
  const poolIndex = getRecPoolIndex(setType, program.plains);
  const parts = item.recordParts?.();
  if (parts !== undefined) {
    const all = [...parts.prefix.map(String), ...parts.items];
    const allNumeric = [...parts.prefix.map(() => true), ...parts.itemTypes.map(isNumericTypeKind)];
    if (all.length === 2) {
      const first = parseSmallNonNegInt(all[0], 4);
      const second = parseSmallNonNegInt(all[1], 32);
      if (first !== undefined && second !== undefined) {
        return `(RP[${poolIndex}].fast2[${(first << 5) | second}] || RP[${poolIndex}].bit2(${first}, ${second}))`;
      }
      return `RP[${poolIndex}].bit2(${all[0]}, ${all[1]})`;
    }
    if (all.length === 3) {
      const first = parseSmallNonNegInt(all[0], 4);
      const third = parseSmallNonNegInt(all[2], 16);
      if (first !== undefined && third !== undefined) {
        const second = parseSmallNonNegInt(all[1], 16);
        if (second !== undefined) {
          return `(RP[${poolIndex}].fast3[${(first << 8) | (second << 4) | third}] || RP[${poolIndex}].bit3(${first}, ${second}, ${third}))`;
        }
        if (allNumeric[1] && isSimpleIdent(all[1])) {
          const base = (first << 8) | third;
          const range = program.intRanges.get(all[1]);
          if (range !== undefined && range[0] >= 0 && range[1] < 16) {
            return `(RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)] || RP[${poolIndex}].bit3(${first}, ${all[1]}, ${third}))`;
          }
          return `(((${all[1]}) >>> 0) < 16 ? (RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)] || RP[${poolIndex}].bit3(${first}, ${all[1]}, ${third})) : RP[${poolIndex}].bit3(${first}, ${all[1]}, ${third}))`;
        }
      }
      return `RP[${poolIndex}].bit3(${all[0]}, ${all[1]}, ${all[2]})`;
    }
  }
  return `RP[${poolIndex}].bit(${item.emit()})`;
};

const getMaskExcludeExpr = (program: Program, setType: Type, item: Compiled): string => {
  if (!isRecMask(setType, program.plains)) {
    const code = item.emit();
    const small = parseSmallNonNegInt(code, MASK_BITS);
    if (small !== undefined) return String(1 << small);
    const range = getIndexRange(program, code);
    if (range !== undefined && range[0] >= 0 && range[1] < MASK_BITS) return `(1 << (${code}))`;
    return `H.bit(${code})`;
  }
  const poolIndex = getRecPoolIndex(setType, program.plains);
  const parts = item.recordParts?.();
  if (parts !== undefined) {
    const all = [...parts.prefix.map(String), ...parts.items];
    const allNumeric = [...parts.prefix.map(() => true), ...parts.itemTypes.map(isNumericTypeKind)];
    if (all.length === 2) {
      const first = parseSmallNonNegInt(all[0], 4);
      const second = parseSmallNonNegInt(all[1], 32);
      if (first !== undefined && second !== undefined) {
        return `RP[${poolIndex}].fast2[${(first << 5) | second}]`;
      }
      return `RP[${poolIndex}].maskOf2(${all[0]}, ${all[1]})`;
    }
    if (all.length === 3) {
      const first = parseSmallNonNegInt(all[0], 4);
      const third = parseSmallNonNegInt(all[2], 16);
      if (first !== undefined && third !== undefined) {
        const second = parseSmallNonNegInt(all[1], 16);
        if (second !== undefined) {
          return `RP[${poolIndex}].fast3[${(first << 8) | (second << 4) | third}]`;
        }
        if (allNumeric[1] && isSimpleIdent(all[1])) {
          const base = (first << 8) | third;
          const range = program.intRanges.get(all[1]);
          if (range !== undefined && range[0] >= 0 && range[1] < 16) {
            return `RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)]`;
          }
          return `(((${all[1]}) >>> 0) < 16 ? RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)] : RP[${poolIndex}].maskOf3(${first}, ${all[1]}, ${third}))`;
        }
      }
      return `RP[${poolIndex}].maskOf3(${all[0]}, ${all[1]}, ${all[2]})`;
    }
  }
  return `RP[${poolIndex}].maskOf(${item.emit()})`;
};

const getMaskHasExpr = (
  program: Program,
  setType: Type,
  setCode: string,
  item: Compiled,
): string => {
  if (!isRecMask(setType, program.plains)) {
    const code = item.emit();
    const small = parseSmallNonNegInt(code, MASK_BITS);
    if (small !== undefined) return `(((${setCode}) & ${1 << small}) !== 0)`;
    const range = getIndexRange(program, code);
    if (range !== undefined && range[0] >= 0 && range[1] < MASK_BITS) {
      return `(((${setCode}) & (1 << (${code}))) !== 0)`;
    }
    return `H.has(${setCode}, ${code})`;
  }
  const poolIndex = getRecPoolIndex(setType, program.plains);
  const parts = item.recordParts?.();
  if (parts !== undefined) {
    const all = [...parts.prefix.map(String), ...parts.items];
    const allNumeric = [...parts.prefix.map(() => true), ...parts.itemTypes.map(isNumericTypeKind)];
    if (all.length === 2) {
      const first = parseSmallNonNegInt(all[0], 4);
      const second = parseSmallNonNegInt(all[1], 32);
      if (first !== undefined && second !== undefined) {
        return `(((${setCode}) & RP[${poolIndex}].fast2[${(first << 5) | second}]) !== 0)`;
      }
      return `RP[${poolIndex}].has2(${setCode}, ${all[0]}, ${all[1]})`;
    }
    if (all.length === 3) {
      const first = parseSmallNonNegInt(all[0], 4);
      const third = parseSmallNonNegInt(all[2], 16);
      if (first !== undefined && third !== undefined) {
        const second = parseSmallNonNegInt(all[1], 16);
        if (second !== undefined) {
          return `(((${setCode}) & RP[${poolIndex}].fast3[${(first << 8) | (second << 4) | third}]) !== 0)`;
        }
        if (allNumeric[1] && isSimpleIdent(all[1])) {
          const base = (first << 8) | third;
          const range = program.intRanges.get(all[1]);
          if (range !== undefined && range[0] >= 0 && range[1] < 16) {
            return `(((${setCode}) & RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)]) !== 0)`;
          }
          return `(((${all[1]}) >>> 0) < 16 ? (((${setCode}) & RP[${poolIndex}].fast3[${base} | ((${all[1]}) << 4)]) !== 0) : RP[${poolIndex}].has3(${setCode}, ${first}, ${all[1]}, ${third}))`;
        }
      }
      return `RP[${poolIndex}].has3(${setCode}, ${all[0]}, ${all[1]}, ${all[2]})`;
    }
  }
  return `RP[${poolIndex}].has(${setCode}, ${item.emit()})`;
};

const getElements = (value: Value) => {
  if (isEnumerable(value) && getSize(value) <= getMaximumListedValues()) {
    return toFiniteSet(value).elements;
  }
  throw UNSUPPORTED;
};

const getSize = (value: Value): number => {
  if (typeof value !== "object") throw UNSUPPORTED;
  switch (value.kind) {
    case "Interval":
      return Math.max(0, value.high - value.low + 1);
    case "Subset":
      return 2 ** getSize(value.base);
    case "FunctionSet":
      return getSize(value.range) ** getSize(value.domain);
    case "RecordSet":
      return value.sets.reduce((size: number, set) => size * getSize(set), 1);
    case "ProductSet":
      return value.factors.reduce((size: number, set) => size * getSize(set), 1);
    case "Union":
      if (getSize(value.base) > getMaximumListedValues()) throw UNSUPPORTED;
      break;
    case "SetOperation":
      if (
        value.operator === "\\cup"
          ? Math.max(getSize(value.left), getSize(value.right)) > getMaximumListedValues()
          : isEnumerable(value.left) && getSize(value.left) > getMaximumListedValues()
      ) {
        throw UNSUPPORTED;
      }
      break;
  }
  if (isEnumerable(value)) return toFiniteSet(value).elements.length;
  throw UNSUPPORTED;
};

const getStreamedSize = (value: Value): number => {
  if (typeof value !== "object") return 0;
  switch (value.kind) {
    case "FilteredSet":
      return getStreamedSize(value.base);
    case "SetOperation":
      return (
        getStreamedSize(value.left) +
        (value.operator === "\\cup" ? getStreamedSize(value.right) : 0)
      );
    case "Union":
      return getElements(value.base).reduce<number>((size, set) => size + getStreamedSize(set), 0);
    default:
      return getSize(value);
  }
};

const getConstantElements = (value: Value) => {
  if (getSize(value) > MAXIMUM_CONSTANT_SET) throw UNSUPPORTED;
  return getElements(value);
};

const getEmptyRecordCode = (program: Program, record: RecType) =>
  record.shapes.length === 1 ? "H.EMPTY" : addConstant(program, [getShapeIndex(record, [])]);

const getEmptyMap = (map: MapType, plains: Plains) => [isMapKeyMask(map.keys, plains) ? 0 : [], []];

const toPlains = (values: readonly Value[], type: Type, plains: Plains): Plain[] => {
  const items: Plain[] = [];
  const isInteger = resolveType(type).kind === "Int";
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    items.push(isInteger && typeof value === "number" ? value : toPlain(value, type, plains));
  }
  return items;
};

const toPlain = (value: Value, type: Type, plains: Plains): Plain => {
  if (typeof value === "object" && value.kind === "LazyFunction") {
    return toPlain(toFiniteFunction(value), type, plains);
  }
  const resolved = resolveType(type);
  if (resolved.kind === "Int") {
    if (typeof value === "number") return value;
    throw UNSUPPORTED;
  }
  if (resolved.kind === "Bool") {
    if (typeof value === "boolean") return value;
    throw UNSUPPORTED;
  }
  if (resolved.kind === "Opt")
    return typeof value === "boolean" ? value : getOptionAtom(plains, value);
  if (resolved.kind === "Str") return addAtom(resolved, plains, value);
  if (resolved.kind === "Mix")
    return typeof value === "number" ? value : getMixedAtom(resolved, plains, value);
  if (resolved.kind === "Set") {
    if (!isMask(resolved, plains)) {
      return toPlains(getElements(value), resolved.element, plains);
    }
    if (isRecMask(resolved, plains)) {
      const pool = getRecPool(resolved, plains);
      return getElements(value).reduce<number>((mask, element) => {
        const plainRec = toPlain(element, resolved.element, plains);
        if (!Array.isArray(plainRec)) throw UNSUPPORTED;
        return mask | pool.bit(plainRec);
      }, 0);
    }
    if (isStrMask(resolved, plains)) {
      const elementType = closeType(resolved.element);
      if (elementType.kind !== "Str") throw UNSUPPORTED;
      return getElements(value).reduce<number>((mask, element) => {
        const atom = addAtom(elementType, plains, element);
        if (atom >= 0 && atom < MASK_BITS) return mask | (1 << atom);
        throw STR_WIDE;
      }, 0);
    }
    return getElements(value).reduce<number>((mask, element) => {
      if (typeof element === "number" && element >= 0 && element < MASK_BITS) {
        return mask | (1 << element);
      }
      throw WIDE;
    }, 0);
  }
  if (resolved.kind === "Rec" && typeof value === "object" && value.kind === "ModelValue") {
    const tag = getShapeIndex(resolved, [NULL_FIELD]);
    if (tag === -1 || value.type !== undefined) throw UNSUPPORTED;
    const atom = getAtom(plains, value);
    return resolved.shapes.length === 1 ? [atom] : [tag, atom];
  }
  if (resolved.kind === "Tup" && typeof value === "object" && value.kind === "ModelValue") {
    if (resolved.isNullable && value.type === undefined) return getAtom(plains, value);
    throw UNSUPPORTED;
  }
  if (typeof value !== "object" || value.kind !== "Function") throw UNSUPPORTED;
  if (resolved.kind === "Map") {
    return [
      toPlain(createSet(value.domain), resolved.keys, plains),
      toPlains(value.range, resolved.values.element, plains),
    ];
  }
  if (resolved.kind === "Seq") {
    return toPlains(value.range, resolved.element, plains);
  }
  if (resolved.kind === "Tup") {
    if (
      value.functionClass !== "tuple" ||
      value.range.length < resolved.minimum ||
      value.range.length > resolved.elements.length
    ) {
      throw UNSUPPORTED;
    }
    return value.range.map((inner, index) => toPlain(inner, resolved.elements[index], plains));
  }
  if (resolved.kind === "Rec") {
    const names = getFieldNames(value);
    const tag = getShapeIndex(resolved, names);
    if (tag === -1) throw UNSUPPORTED;
    const fields = names.map((name) =>
      toPlain(getField(value, name), getFieldType(resolved, name), plains),
    );
    return resolved.shapes.length === 1 ? fields : [tag, ...fields];
  }
  if (resolved.kind === "Fn") {
    unify(resolved, createFnType(value.domain, resolved.range, plains));
    const pack = getFnPack(resolved, plains);
    if (pack !== undefined) {
      let packed = 0;
      const items = toPlains(value.range, resolved.range, plains);
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        if (pack.isBool) {
          if (item) packed |= 1 << index;
        } else {
          const scalar = Number(item);
          if (scalar < 0 || scalar > pack.mask) throw FN_WIDE;
          packed |= scalar << (index * pack.bits);
        }
      }
      return packed;
    }
    return toPlains(value.range, resolved.range, plains);
  }
  throw UNSUPPORTED;
};

const getMaskElements = (mask: number) => {
  const elements: number[] = [];
  for (let rest = mask; rest !== 0; rest &= rest - 1) elements.push(31 - Math.clz32(rest & -rest));
  return elements;
};

const getItems = (plain: Plain) => (Array.isArray(plain) ? plain : []);

const createValueReader = (type: Type, plains: Plains): ((plain: Plain) => Value) => {
  const resolved = resolveType(type);
  if (resolved.kind === "Int" || resolved.kind === "Bool")
    return (plain) => {
      if (Array.isArray(plain)) throw UNSUPPORTED;
      return plain;
    };
  if (resolved.kind === "Str") return (plain) => plains.values[Number(plain)];
  if (resolved.kind === "Opt") {
    return (plain) => (typeof plain === "boolean" ? plain : plains.values[Number(plain)]);
  }
  if (resolved.kind === "Mix") {
    return (plain) => {
      const scalar = Number(plain);
      return scalar < ATOM_BASE ? scalar : plains.values[scalar - ATOM_BASE];
    };
  }
  if (resolved.kind === "Set") {
    if (isIntMask(resolved, plains))
      return (plain) => createSortedSet(getMaskElements(Number(plain)));
    if (isStrMask(resolved, plains)) {
      return (plain) =>
        createSet(getMaskElements(Number(plain)).map((atom) => plains.values[atom]));
    }
    if (isRecMask(resolved, plains)) {
      const pool = getRecPool(resolved, plains);
      const readElement = createValueReader(resolved.element, plains);
      return (plain) =>
        createSet(getMaskElements(Number(plain)).map((id) => readElement(pool.records[id])));
    }
    const readElement = createValueReader(resolved.element, plains);
    return (plain) => createSet(getItems(plain).map(readElement));
  }
  if (resolved.kind === "Seq") {
    const readElement = createValueReader(resolved.element, plains);
    return (plain) => createTuple(getItems(plain).map(readElement));
  }
  if (resolved.kind === "Tup") {
    const readers = resolved.elements.map((element) => createValueReader(element, plains));
    return (plain) =>
      resolved.isNullable && typeof plain === "number"
        ? plains.values[plain]
        : createTuple(getItems(plain).map((item, index) => readers[index](item)));
  }
  if (resolved.kind === "Fn") {
    const readRange = createValueReader(resolved.range, plains);
    const pack = getFnPack(resolved, plains);
    if (pack !== undefined) {
      return (plain) => {
        const packed = Number(plain);
        // eslint-disable-next-line unicorn/no-new-array
        const range = new Array<Value>(pack.len);
        for (let index = 0; index < pack.len; index++) {
          range[index] = readRange(
            pack.isBool
              ? ((packed >>> index) & 1) !== 0
              : (packed >>> (index * pack.bits)) & pack.mask,
          );
        }
        return createSortedFunction(resolved.domain, range);
      };
    }
    return (plain) => createSortedFunction(resolved.domain, getItems(plain).map(readRange));
  }
  if (resolved.kind === "Map") {
    const readKey = createValueReader(resolved.keys.element, plains);
    const readValue = createValueReader(resolved.values.element, plains);
    const isMasked = isMapKeyMask(resolved.keys, plains);
    return (plain) => {
      const [keys, values] = getItems(plain);
      const domain = isMasked ? getMaskElements(Number(keys)) : getItems(keys).map(readKey);
      const range = getItems(values);
      return createFunction(domain.map((key, index) => [key, readValue(range[index])]));
    };
  }
  if (resolved.kind !== "Rec") throw UNSUPPORTED;
  const getShapes = () =>
    getRecordShapes(resolved).map((shape) => ({
      ...shape,
      readers: shape.types.map((field) => createValueReader(field, plains)),
    }));
  let shapes: ReturnType<typeof getShapes> | undefined;
  const isTagged = resolved.shapes.length > 1;
  return (plain) => {
    const items = getItems(plain);
    shapes ??= getShapes();
    const shape = shapes[isTagged ? Number(items[0]) : 0];
    const fields = isTagged ? items.slice(1) : items;
    if (shape.isNull) return plains.values[Number(fields[0])];
    return createSortedRecord(
      shape.names,
      shape.order.map((field, index) => shape.readers[index](fields[field])),
    );
  };
};

// A shape lists its fields by name, but TLC orders a record's fields as it first saw the names.
const getRecordShapes = (resolved: RecType) =>
  resolved.shapes.map((names) => {
    const order = names
      .map((_value, index) => index)
      .sort((left, right) => compareValues(names[left], names[right]));
    return {
      names: order.map((index) => names[index]),
      order,
      isNull: isNullShape(names),
      types: order.map((index) => getFieldType(resolved, names[index])),
    };
  });

const isNumberPlain = (type: Type, plains: Plains) => {
  const resolved = resolveType(type);
  return (
    resolved.kind === "Int" ||
    resolved.kind === "Str" ||
    (resolved.kind === "Set" && isMask(resolved, plains)) ||
    getFnPack(resolved, plains) !== undefined
  );
};

const getArrayItems = (resolved: Type): Type[] | undefined => {
  if (resolved.kind === "Fn") return [resolved.range];
  if (resolved.kind === "Seq" || resolved.kind === "Set") return [resolved.element];
  if (resolved.kind === "Tup" && !resolved.isNullable) return resolved.elements;
  return undefined;
};

const castPlain = (type: Type, plain: string, plains: Plains) => {
  if (isNumberPlain(type, plains)) return `(${plain} | 0)`;
  const resolved = resolveType(type);
  if (resolved.kind === "Rec" || resolved.kind === "Map") return `${plain}/* as Plain[]*/`;
  const items = getArrayItems(resolved);
  if (items === undefined) return plain;
  const isNumbers = items.every((item) => isNumberPlain(item, plains));
  return `${plain}/* as ${isNumbers ? "number" : "Plain"}[]*/`;
};

interface FixedTerm {
  projection: number;
  item: string;
  shift: number;
  mask: number;
  extensions: (readonly number[])[];
}

// Bun reads a typed array faster when the compiled code creates it.
const FINGERPRINT_TABLES_CODE =
  "const S = new Int32Array(slices), A = new Int32Array(atoms), Z = new Int32Array(runs), Q = new Int32Array(runStarts); ";

const getRecordTablesCode = (pool: number) =>
  `let RV${pool} = -1, RM${pool} = 0, RW${pool} = new Int32Array(0), RF${pool} = new Int32Array(0), RL${pool} = new Int32Array(0), RE${pool} = new Int32Array(0); const loadRecords${pool} = () => { const pool = RP[${pool}]; if (pool.fpDirty) pool.ensureChunkTables(); const mode = pool.fpChunkMode; RV${pool} = pool.tablesVersion; RM${pool} = mode; RW${pool} = new Int32Array(pool.getRunWords()); RF${pool} = new Int32Array(mode === 1 ? pool.fullRuns : mode === 2 ? pool.nibRuns : pool.rankRuns); RL${pool} = new Int32Array(mode === 1 ? pool.fullLen : mode === 2 ? pool.nibLen : pool.rankFpLen); RE${pool} = new Int32Array(mode === 1 ? pool.fullExt : mode === 2 ? pool.nibExt : pool.rankFpExt); };`;

const getTermsLength = (terms: readonly FixedTerm[]) =>
  terms.reduce((total, term) => total + term.extensions[0][0], 0);

const getFixedTermTable = (terms: readonly FixedTerm[], start: readonly number[] = [0, 0]) => {
  const count = terms.reduce((total, term) => total + term.extensions.length, 0);
  const table = new Int32Array(count * 2);
  const offsets: number[] = [];
  let offset = 0;
  let rest = getTermsLength(terms);
  for (let index = 0; index < terms.length; index++) {
    const extensions = terms[index].extensions;
    const [startHigh, startLow] = index === 0 ? start : [0, 0];
    offsets.push(offset);
    rest -= extensions[0][0];
    for (const extension of extensions) {
      const [termHigh, termLow] = extendZeros(extension[1], extension[2], rest);
      table[offset] = termHigh ^ startHigh;
      table[offset + 1] = termLow ^ startLow;
      offset += 2;
    }
  }
  return { table, offsets };
};

const getExtendedAtoms = (
  atoms: Int32Array,
  tables: Pick<ReturnType<typeof getFingerprintTables>, "initialHigh" | "initialLow">,
) => {
  const table = new Int32Array((atoms.length / 3) * 2);
  for (let atom = 0; atom < atoms.length / 3; atom++) {
    const [startHigh, startLow] = extendZeros(
      tables.initialHigh,
      tables.initialLow,
      atoms[atom * 3],
    );
    table[atom * 2] = startHigh ^ atoms[atom * 3 + 1];
    table[atom * 2 + 1] = startLow ^ atoms[atom * 3 + 2];
  }
  return table;
};

const getPlainOrder = (type: Type, plains: Plains, orders: Map<Type, PlainOrder>): PlainOrder => {
  const resolved = closeType(type);
  const known = orders.get(resolved);
  if (known !== undefined) return known;
  const getOrder = (inner: Type) => getPlainOrder(inner, plains, orders);
  const create = (): PlainOrder => {
    if (resolved.kind === "Str") return { kind: "rank" };
    if (resolved.kind === "Mix") {
      return { kind: isClashingScalar(resolved) ? "clashing" : "mixed" };
    }
    if (resolved.kind === "Opt") return { kind: "option" };
    if (resolved.kind === "Set") {
      if (isIntMask(resolved, plains)) return { kind: "mask" };
      if (isStrMask(resolved, plains)) return { kind: "atomMask" };
      if (isRecMask(resolved, plains)) {
        return { kind: "recordMask", pool: plains.recPoolList[getRecPoolIndex(resolved, plains)] };
      }
    }
    const pack = getFnPack(resolved, plains);
    if (resolved.kind === "Fn" && pack !== undefined) {
      return { kind: "packed", pack, isRanked: closeType(resolved.range).kind === "Str" };
    }
    if (resolved.kind === "Seq" || resolved.kind === "Set" || resolved.kind === "Fn") {
      return {
        kind: "list",
        item: getOrder(resolved.kind === "Fn" ? resolved.range : resolved.element),
        isLengthFirst: resolved.kind !== "Fn",
      };
    }
    if (resolved.kind === "Tup") {
      return {
        kind: "tuple",
        items: resolved.elements.map(getOrder),
        isNullable: resolved.isNullable,
      };
    }
    if (resolved.kind === "Map") {
      return {
        kind: "map",
        keys: getOrder(resolved.keys),
        values: getOrder(resolved.values),
        isMixedKeyed: isMixedKeyed(resolved),
      };
    }
    if (resolved.kind !== "Rec") return { kind: "number" };
    const offset = resolved.shapes.length === 1 ? 0 : 1;
    const names = resolved.shapes.map((shape) =>
      shape.toSorted((left, right) => compareValues(left, right)),
    );
    const shapes = resolved.shapes.map((shape, tag) =>
      names[tag].map((field) => ({
        position: offset + shape.indexOf(field),
        order: getOrder(getFieldType(resolved, field)),
      })),
    );
    return offset === 0
      ? { kind: "fields", fields: shapes[0] }
      : {
          kind: "tagged",
          shapes,
          shapeOrder: names.flatMap((left) => names.map((right) => compareShapes(left, right))),
        };
  };
  const link: PlainOrderLink = { kind: "link", order: undefined };
  orders.set(resolved, link);
  link.order = create();
  orders.set(resolved, link.order);
  return link.order;
};

const getPlainFunctions = (program: Program): PlainFunctionPlan[] => {
  const functions: PlainFunctionPlan[] = [];
  const orders = new Map<Type, PlainOrder>();
  const add = (type: Type, name: string, helper: string) =>
    functions.push({ name, helper, order: getPlainOrder(type, program.plains, orders) });
  for (const [type, name] of program.comparers.names) add(type, name, "compare");
  for (const [type, name] of program.comparers.equalities) {
    if (hasMixedKeys(type)) add(type, name, "same");
    else functions.push({ name, helper: "same", order: undefined });
  }
  for (const [helper, names] of program.comparers.helpers) {
    for (const [type, name] of names) {
      add(type, name, helper);
      if (helper === "union") add(type, `${name}Add`, "unionAdd");
    }
  }
  return functions;
};

const MAXIMUM_KNOWN_LENGTH = 4;

const getRuleShapes = (types: Type[], plains: Plains): RuleShape[] => {
  const shapes = new Map<Type, RuleShape>();
  const getShape = (type: Type): RuleShape => {
    const resolved = resolveType(type);
    const known = shapes.get(resolved);
    if (known !== undefined) return known;
    if (isNumberPlain(resolved, plains)) return { kind: "word" };
    if (resolved.kind === "Bool") return { kind: "boolean" };
    const shape: RuleShape = { kind: "array", item: undefined, fields: [] };
    shapes.set(resolved, shape);
    if (resolved.kind === "Seq" || resolved.kind === "Set") {
      shape.item = getShape(resolved.element);
    } else if (resolved.kind === "Fn") {
      shape.item = getShape(resolved.range);
      if (resolved.domain.length <= MAXIMUM_KNOWN_LENGTH) shape.length = resolved.domain.length;
    } else if (resolved.kind === "Map") {
      shape.fields = [getShape(resolved.keys), getShape(resolved.values)];
    } else if (resolved.kind === "Tup" && !resolved.isNullable) {
      shape.fields = resolved.elements.map(getShape);
    } else if (resolved.kind === "Rec") {
      const isTagged = resolved.shapes.length > 1;
      if (isTagged) shape.fields.push({ kind: "word" });
      for (const names of resolved.shapes) {
        for (let index = 0; index < names.length; index++) {
          const field: RuleShape =
            names[index] === NULL_FIELD
              ? { kind: "word" }
              : getShape(getFieldType(resolved, names[index]));
          const position = index + (isTagged ? 1 : 0);
          const other = shape.fields[position];
          const isSameKind =
            other === undefined ||
            other === field ||
            (other.kind === field.kind && field.kind !== "array");
          shape.fields[position] = isSameKind ? field : MIXED;
        }
      }
    } else {
      const mixed = MIXED;
      shapes.set(resolved, mixed);
      return mixed;
    }
    return shape;
  };
  return types.map(getShape);
};

const getProjectionTerms = (
  types: Type[],
  projection: Projection,
  plains: Plains,
): FixedTerm[] | undefined => {
  if (typeof projection !== "number") return undefined;
  const resolved = resolveType(types[projection]);
  const plain = `q${projection}`;
  if (resolved.kind === "Bool") {
    const extensions = [getExtension(false), getExtension(true)];
    return [{ projection, item: plain, shift: 0, mask: 1, extensions }];
  }
  if (resolved.kind !== "Fn") return undefined;
  const pack = getFnPack(resolved, plains);
  const rangeKind = resolveType(resolved.range).kind;
  if (pack === undefined || pack.len === 0) return undefined;
  if (rangeKind !== "Int" && rangeKind !== "Bool") return undefined;
  if (pack.bits > FIXED_TERM_BITS) return undefined;
  const perTerm = Math.floor(FIXED_TERM_BITS / pack.bits);
  const terms: FixedTerm[] = [];
  for (let first = 0; first < pack.len; first += perTerm) {
    const keys = resolved.domain.slice(first, first + perTerm);
    const mask = 2 ** (keys.length * pack.bits) - 1;
    const extensions = Array.from({ length: mask + 1 }, (_value, packed) => {
      let extension: readonly number[] =
        first === 0 ? getFunctionHeaderExtension(pack.len) : [0, 0, 0];
      for (let index = 0; index < keys.length; index++) {
        const item = (packed >>> (index * pack.bits)) & (2 ** pack.bits - 1);
        const pair = getPairExtension(keys[index], pack.isBool ? item !== 0 : item);
        extension = combineExtensions(
          extension[0],
          extension[1],
          extension[2],
          pair[0],
          pair[1],
          pair[2],
        );
      }
      return extension;
    });
    terms.push({
      projection,
      item: `((${plain} >>> ${first * pack.bits}) & ${mask})`,
      shift: first * pack.bits,
      mask,
      extensions,
    });
  }
  return terms;
};

const NO_WORDS = new Int32Array(0);

type Extension = readonly number[];

const joinExtensions = (first: Extension, second: Extension): Extension =>
  combineExtensions(first[0], first[1], first[2], second[0], second[1], second[2]);

const joinValues = (start: Extension, pairs: Extension[][]) =>
  pairs.reduce(
    (joined, pair) =>
      joined.flatMap((first) => pair.map((second) => joinExtensions(first, second))),
    [start],
  );

const createHashPlanner = (
  plains: Plains,
  atoms: Int32Array,
  ranks: Int32Array,
  rankOrder: Int32Array,
  inspect: (table: Int32Array) => void,
) => {
  const plans = new Map<Type, HashPlan>();
  const pools: { pool: RecPool; read: (plain: Plain) => Value }[] = [];
  const atomCount = plains.values.length;
  const createPlan = (
    kind: number,
    table: Int32Array = NO_WORDS,
    items: HashPlan[] = [],
    layout: Int32Array = NO_WORDS,
    base = 0,
  ): HashPlan => {
    if (table.length > 0) inspect(table);
    return { kind, table, layout, base, items };
  };
  const createEntries = (entries: Extension[]) =>
    createPlan(HashPlanKind.Entry, Int32Array.from(entries.flat()));
  const createConstant = (entry: Extension) =>
    createPlan(HashPlanKind.Constant, Int32Array.from(entry));
  const addPrefix = (prefix: Extension, plan: HashPlan): HashPlan => {
    const table = new Int32Array(plan.table.length);
    for (let entry = 0; entry < table.length; entry += 3) {
      table.set(joinExtensions(prefix, [...plan.table.subarray(entry, entry + 3)]), entry);
    }
    return createPlan(plan.kind, table);
  };
  const createFields = (prefixes: Extension[], items: HashPlan[], positions: number[]) => {
    const table = new Int32Array(prefixes.length * 3);
    const plan = items.map((item, index) => {
      if (item.kind === HashPlanKind.Entry && prefixes[index][0] > 0) {
        return addPrefix(prefixes[index], item);
      }
      table.set(prefixes[index], index * 3);
      return item;
    });
    return createPlan(HashPlanKind.Fields, table, plan, Int32Array.from(positions));
  };
  const createMaskEntries = (first: number, count: number) => {
    const entries: Extension[] = [[0, 0, 0]];
    for (let mask = 1; mask < 1 << count; mask++) {
      const last = 31 - Math.clz32(mask);
      const atom = getExtension(plains.values[rankOrder[first + last]]);
      entries.push(joinExtensions(entries[mask ^ (1 << last)], atom));
    }
    return entries;
  };
  const createAtomMask = () => {
    const rankTables = new Int32Array(Math.ceil(atomCount / 8) * 256);
    for (let first = 0; first < atomCount; first += 8) {
      fillRankByteTable(rankTables.subarray(first * 32, first * 32 + 256), ranks, atomCount, first);
    }
    if (atomCount <= 8) {
      const entries = createMaskEntries(0, atomCount);
      return createEntries(
        entries.map((_entry, mask) =>
          joinExtensions(
            getSetHeaderExtension(countBits(mask)),
            entries[atomCount === 0 ? 0 : rankTables[mask]],
          ),
        ),
      );
    }
    const entries: Extension[] = [];
    for (let first = 0; first < atomCount; first += 8) {
      for (const entry of createMaskEntries(first, Math.min(8, atomCount - first))) {
        entries.push(entry);
      }
    }
    return createPlan(HashPlanKind.Atoms, Int32Array.from(entries.flat()), [], rankTables);
  };
  const createJoined = (domain: Value[], values: Value[], bits: number) => {
    const base = values.length;
    let perGroup = 1;
    while (perGroup < MAXIMUM_JOINT_KEYS && base ** (perGroup + 1) <= MAXIMUM_JOINT_VALUES) {
      perGroup++;
    }
    const entries: Extension[] = [];
    const layout = [bits];
    for (let first = 0; first < domain.length; first += perGroup) {
      const keys = domain.slice(first, first + perGroup);
      const pairs = keys.map((key) => values.map((value) => getPairExtension(key, value)));
      const start = first === 0 ? getFunctionHeaderExtension(domain.length) : [0, 0, 0];
      layout.push(first + keys.length, entries.length);
      for (const entry of joinValues(start, pairs)) entries.push(entry);
    }
    const kind = bits === 0 ? HashPlanKind.Joined : HashPlanKind.JoinedBits;
    const table = Int32Array.from(entries.flat());
    return createPlan(kind, table, [], Int32Array.from(layout), base);
  };
  const createPacked = (domain: Value[], range: Type, pack: FnPack) => {
    if (resolveType(range).kind === "Str" && atomCount > 0) {
      return createJoined(domain, plains.values, pack.bits);
    }
    const values = Array.from({ length: pack.mask + 1 }, (_value, item): Value =>
      pack.isBool ? item !== 0 : item,
    );
    const perGroup = Math.max(1, Math.floor(FIXED_TERM_BITS / pack.bits));
    const entries: Extension[] = [];
    const layout: number[] = [];
    for (let first = 0; first < domain.length; first += perGroup) {
      const keys = domain.slice(first, first + perGroup);
      const pairs = keys.map((key) => values.map((value) => getPairExtension(key, value)));
      const width = keys.length * pack.bits;
      const start = first === 0 ? getFunctionHeaderExtension(domain.length) : [0, 0, 0];
      const joined = joinValues(start, pairs);
      layout.push(first * pack.bits, 2 ** width - 1, entries.length);
      for (let word = 0; word < joined.length; word++) {
        let position = 0;
        for (let index = 0; index < keys.length; index++) {
          position = (position << pack.bits) | ((word >>> (index * pack.bits)) & pack.mask);
        }
        entries.push(joined[position]);
      }
    }
    const table = Int32Array.from(entries.flat());
    return createPlan(HashPlanKind.Packed, table, [], Int32Array.from(layout));
  };
  const planFunction = (domain: Value[], range: Type) => {
    const header = getFunctionHeaderExtension(domain.length);
    if (domain.length === 0) return createConstant(header);
    const kind = resolveType(range).kind;
    const values = kind === "Bool" ? [false, true] : kind === "Str" ? plains.values : [];
    if (values.length > 0 && domain.length * values.length <= MAXIMUM_JOINT_VALUES) {
      return createJoined(domain, values, 0);
    }
    const keys = domain.map((key, index) =>
      index === 0 ? joinExtensions(header, getExtension(key)) : getExtension(key),
    );
    return createPlan(HashPlanKind.Function, Int32Array.from(keys.flat()), [getPlan(range)]);
  };
  const planRecord = (resolved: RecType) => {
    const offset = resolved.shapes.length > 1 ? 1 : 0;
    const tagged = createPlan(HashPlanKind.Tagged);
    if (offset === 1) plans.set(resolved, tagged);
    const shapes = getRecordShapes(resolved).map((shape) => {
      if (shape.isNull) {
        return createFields([[0, 0, 0]], [createPlan(HashPlanKind.Entry, atoms)], [offset]);
      }
      if (shape.order.length === 0) return createConstant(getFunctionHeaderExtension(0));
      return createFields(
        shape.names.map((name, index) =>
          index === 0 ? getRecordHeaderExtension(shape.names.length, name) : getExtension(name),
        ),
        shape.types.map(getPlan),
        shape.order.map((position) => position + offset),
      );
    });
    if (offset === 0) return shapes[0];
    tagged.items.push(...shapes);
    return tagged;
  };
  const planSet = (resolved: Type, element: Type) => {
    if (isIntMask(resolved, plains)) return createPlan(HashPlanKind.Integers);
    if (isStrMask(resolved, plains)) return createAtomMask();
    if (isRecMask(resolved, plains)) {
      const index = getRecPoolIndex(resolved, plains);
      const read = createValueReader(element, plains);
      pools.push({ pool: plains.recPoolList[index], read });
      return createPlan(HashPlanKind.Records, NO_WORDS, [], NO_WORDS, index);
    }
    return createPlan(HashPlanKind.Set, NO_WORDS, [getPlan(element)]);
  };
  const planTuple = (elements: Type[]) => {
    const header = getFunctionHeaderExtension(elements.length);
    if (elements.length === 0) return createConstant(header);
    return createFields(
      elements.map((_element, index) =>
        index === 0 ? joinExtensions(header, getExtension(1)) : getExtension(index + 1),
      ),
      elements.map(getPlan),
      elements.map((_element, index) => index),
    );
  };
  const create = (resolved: Type): HashPlan => {
    if (resolved.kind === "Int") return createPlan(HashPlanKind.Integer);
    if (resolved.kind === "Bool") return createEntries([getExtension(false), getExtension(true)]);
    if (resolved.kind === "Str") return createPlan(HashPlanKind.Entry, atoms);
    if (resolved.kind === "Opt") {
      const booleans = createEntries([getExtension(false), getExtension(true)]);
      return createPlan(HashPlanKind.Option, atoms, [booleans]);
    }
    if (resolved.kind === "Mix") return createPlan(HashPlanKind.Mixed, atoms);
    if (resolved.kind === "Set") return planSet(resolved, resolved.element);
    if (resolved.kind === "Seq") {
      return createPlan(HashPlanKind.Sequence, NO_WORDS, [getPlan(resolved.element)]);
    }
    if (resolved.kind === "Map") {
      const values = getPlan(resolved.values.element);
      return isMapKeyMask(resolved.keys, plains)
        ? createPlan(HashPlanKind.MaskedMap, NO_WORDS, [values])
        : createPlan(HashPlanKind.Map, NO_WORDS, [getPlan(resolved.keys.element), values]);
    }
    if (resolved.kind === "Tup") {
      return isFixedTuple(resolved)
        ? planTuple(resolved.elements)
        : createPlan(HashPlanKind.Tuple, atoms, resolved.elements.map(getPlan));
    }
    if (resolved.kind === "Fn") {
      const pack = getFnPack(resolved, plains);
      return pack === undefined
        ? planFunction(resolved.domain, resolved.range)
        : createPacked(resolved.domain, resolved.range, pack);
    }
    if (resolved.kind === "Rec") return planRecord(resolved);
    throw new UnsupportedRule(resolved.kind);
  };
  const getPlan = (type: Type): HashPlan => {
    const resolved = resolveType(type);
    const known = plans.get(resolved);
    if (known !== undefined) return known;
    const plan = create(resolved);
    plans.set(resolved, plan);
    return plan;
  };
  const getStoredPlan = (type: Type): HashPlan => {
    const index = getWidePoolIndex(type, plains);
    if (index === undefined) return getPlan(type);
    const resolved = resolveType(type);
    if (resolved.kind !== "Set") throw UNSUPPORTED;
    const pool = plains.recPoolList[index];
    pools.push({ pool, read: createValueReader(resolved.element, plains) });
    return createPlan(HashPlanKind.WideRecords, NO_WORDS, [], NO_WORDS, index);
  };
  return { getStoredPlan, pools };
};

const getHashSteps = (
  types: Type[],
  order: Projection[],
  plains: Plains,
  planner: ReturnType<typeof createHashPlanner>,
  inspect: (table: Int32Array) => void,
): HashStep[] => {
  const tables = getFingerprintTables();
  const steps: HashStep[] = [];
  let prefix: Extension = [0, tables.initialHigh, tables.initialLow];
  let pending: FixedTerm[] = [];
  const flush = (variable: number, plan: HashPlan | undefined) => {
    const fixed = getFixedTermTable(pending);
    const table = Int32Array.from(joinExtensions(prefix, [getTermsLength(pending), 0, 0]));
    inspect(table);
    steps.push({
      table,
      isStart: steps.length === 0,
      terms: Int32Array.from(
        pending.flatMap((term, index) => [
          term.projection,
          term.shift,
          term.mask,
          fixed.offsets[index],
        ]),
      ),
      termTable: fixed.table,
      variable,
      plan,
    });
    prefix = [0, 0, 0];
    pending = [];
  };
  const add = (projection: Projection) => {
    const terms = getProjectionTerms(types, projection, plains);
    if (terms !== undefined && getTermsLength(terms) <= MAXIMUM_ZERO_RUN) {
      if (getTermsLength(pending) + getTermsLength(terms) > MAXIMUM_ZERO_RUN) flush(0, undefined);
      pending.push(...terms);
      return;
    }
    if (typeof projection === "number") {
      flush(projection, planner.getStoredPlan(types[projection]));
      return;
    }
    if (pending.length > 0) flush(0, undefined);
    prefix = joinExtensions(prefix, getFunctionHeaderExtension(projection.length));
    for (let index = 0; index < projection.length; index++) {
      if (pending.length > 0) flush(0, undefined);
      prefix = joinExtensions(prefix, getExtension(index + 1));
      add(projection[index]);
    }
  };
  for (const projection of order) add(projection);
  if (pending.length > 0 || prefix[0] > 0 || steps.length === 0) flush(0, undefined);
  return steps;
};

const createPlannedFingerprinter = (
  types: Type[],
  order: Projection[],
  plains: Plains,
  engine: RuleEngine,
) => {
  const ranks = getRanks(plains.values);
  const rankOrder = getRankOrder(ranks);
  const atoms = Int32Array.from(plains.values.flatMap(getExtension));
  const runs: ZeroRuns = new Map();
  let longest = MAXIMUM_ZERO_RUN;
  const inspect = (table: Int32Array) => {
    for (let entry = 0; entry < table.length; entry += 3) {
      const length = table[entry];
      if (length > longest) longest = length;
      if (length >= MINIMUM_ZERO_RUN && length <= MAXIMUM_ZERO_RUN) addZeroRunLength(runs, length);
    }
  };
  const planner = createHashPlanner(plains, atoms, ranks, rankOrder, inspect);
  const steps = getHashSteps(types, order, plains, planner, inspect);
  for (const pool of planner.pools) {
    longest = Math.max(longest, pool.pool.ensureFingerprints(pool.read, runs));
  }
  const words = new Int32Array(2);
  const code: FingerprinterCode = {
    source: "",
    slices: getFingerprintTables().slices,
    atoms,
    domains: [],
    terms: [],
    ...getZeroRunTables(runs, longest),
    ranks,
    rankOrder,
    shapes: [],
    steps,
  };
  return {
    fingerprint: engine.createPlanFingerprinter(steps, code, words, plains.recPoolList),
    words,
    code,
  };
};

const createStateFingerprinter = (
  types: Type[],
  order: Projection[],
  plains: Plains,
  engine: RuleEngine | undefined,
) => {
  if (plains.isStrMaskUsed && plains.values.length > MASK_BITS) throw STR_WIDE;
  const planned =
    engine !== undefined && areAllUnitsRules()
      ? attempt(() => createPlannedFingerprinter(types, order, plains, engine))
      : undefined;
  return planned ?? createGeneratedFingerprinter(types, order, plains, engine);
};

const createGeneratedFingerprinter = (
  types: Type[],
  order: Projection[],
  plains: Plains,
  engine: RuleEngine | undefined,
) => {
  const ranks = getRanks(plains.values);
  const rankOrder = getRankOrder(ranks);
  const atoms = Int32Array.from(plains.values.flatMap(getExtension));
  const domains: Int32Array[] = [];
  const termLayouts: Int32Array[] = [];
  const recordTables: string[] = [];
  const fallbacks: ((plain: Plain) => void)[] = [];
  const words = new Int32Array(2);
  const functions = new Map<string, string>();
  const runs: ZeroRuns = new Map();
  let longest = MAXIMUM_ZERO_RUN;
  const addZeroRun = (length: number) => {
    if (length > longest) longest = length;
    const isRun = length >= MINIMUM_ZERO_RUN && length <= MAXIMUM_ZERO_RUN;
    if (isRun) addZeroRunLength(runs, length);
    return isRun;
  };
  const getRunStart = (length: number) => String(runs.get(length) ?? -1);
  const inspectExtensions = (extensions: Int32Array, start = 0) => {
    let isAllRuns = extensions.length > start;
    let hasRuns = false;
    let isUniformLength = extensions.length > start;
    const firstLength = extensions.length > start ? extensions[start] : 0;
    for (let index = start; index < extensions.length; index += 3) {
      const length = extensions[index];
      if (length !== firstLength) isUniformLength = false;
      if (addZeroRun(length)) hasRuns = true;
      else isAllRuns = false;
    }
    return { isAllRuns, hasRuns, isUniformLength, firstLength };
  };
  let count = 0;
  let inlinedChars = 0;
  const code = FINGERPRINT_CODE;
  const atomInfo = inspectExtensions(atoms);
  const getExtensionCode = (
    info: ReturnType<typeof inspectExtensions>,
    lengthCode: string,
    highCode: string,
    lowCode: string,
    uniformRunTable?: string,
  ) => {
    if (info.isUniformLength && info.hasRuns) {
      return code.scalarRun(uniformRunTable ?? getRunStart(info.firstLength), highCode, lowCode);
    }
    if (info.isUniformLength) return code.scalarFixed(info.firstLength, highCode, lowCode);
    if (info.isAllRuns) return code.scalarLookupRun(lengthCode, highCode, lowCode);
    if (info.hasRuns) return code.scalarLookup(lengthCode, highCode, lowCode);
    return code.scalar(lengthCode, highCode, lowCode);
  };
  const getAtomCode = (atom: string) =>
    `${atom} *= 3; ${getExtensionCode(atomInfo, `A[${atom}]`, `A[${atom} + 1]`, `A[${atom} + 2]`)}`;
  const isInlineableRecord = (resolved: Type): resolved is RecType => {
    if (resolved.kind !== "Rec" || isRecursive(resolved) || resolved.shapes.length > 4) {
      return false;
    }
    for (let shapeIndex = 0; shapeIndex < resolved.shapes.length; shapeIndex++) {
      const shape = resolved.shapes[shapeIndex];
      if (shape.length > 4) return false;
      for (let fieldIndex = 0; fieldIndex < shape.length; fieldIndex++) {
        const fieldName = shape[fieldIndex];
        if (fieldName === NULL_FIELD) continue;
        const kind = resolveType(getFieldType(resolved, fieldName)).kind;
        if (kind !== "Str" && kind !== "Bool" && kind !== "Int") return false;
      }
    }
    return true;
  };
  const isInlineableComposite = (resolved: Type): boolean => {
    if (isInlineableRecord(resolved)) return true;
    if (inlinedChars >= 6000) return false;
    if (
      resolved.kind === "Set" &&
      (isIntMask(resolved, plains) || isStrMask(resolved, plains) || isRecMask(resolved, plains))
    ) {
      return true;
    }
    if (
      resolved.kind === "Fn" &&
      resolveType(resolved.range).kind === "Str" &&
      resolved.domain.length <= 8
    ) {
      return true;
    }
    return false;
  };
  const getCode = (type: Type, plain: string): string => {
    const resolved = resolveType(type);
    const name = `p${count++}`;
    if (resolved.kind === "Int") return code.integer(plain);
    if (resolved.kind === "Bool") return code.boolean(plain);
    if (resolved.kind === "Str") return `{ let ${name} = ${plain}; ${getAtomCode(name)} }`;
    if (resolved.kind === "Opt") {
      return `{ let ${name} = ${plain}; if (typeof ${name} === "boolean") { ${code.boolean(name)} } else { ${getAtomCode(name)} } }`;
    }
    if (resolved.kind === "Mix") {
      return `{ let ${name} = ${plain}; if (${name} < ${ATOM_BASE}) { ${code.integer(name)} } else { ${name} -= ${ATOM_BASE}; ${getAtomCode(name)} } }`;
    }
    if (isInlineableComposite(resolved)) {
      const inlineBody = getCompositeCode(resolved, name);
      if (inlineBody !== undefined) {
        inlinedChars += inlineBody.length;
        return `{ const ${name} = ${castPlain(resolved, plain, plains)}; ${inlineBody} }`;
      }
    }
    // V8 won't optimize a function as large as a big state's fingerprint, so each type has one.
    const outer = count;
    count = 0;
    const body = getCompositeCode(resolved, "p");
    count = outer;
    if (body === undefined) {
      const read = createValueReader(type, plains);
      const fallback = fallbacks.push((item) => extendFingerprint(words, read(item))) - 1;
      return `W[0] = l; W[1] = h; X[${fallback}](${plain}); l = W[0]; h = W[1];`;
    }
    const parameter = castPlain(resolved, "q", plains);
    const reader = `const p = ${parameter}; ${body}`;
    const call = functions.get(reader) ?? `f${functions.size}`;
    functions.set(reader, call);
    return withRule(
      `${call}(${plain});`,
      `W[0] = l; W[1] = h; ${call}(${plain}); l = W[0]; h = W[1];`,
    );
  };
  const getCompositeCode = (resolved: Type, name: string): string | undefined => {
    // A mask's bits are its elements, in TLC's order for Int and rank-remapped for Str.
    if (resolved.kind === "Set" && isIntMask(resolved, plains)) {
      return `${code.set(`H.count(${name})`)} for (let r${name} = ${name}; r${name} !== 0; r${name} &= r${name} - 1) { ${code.integer(`(31 - Math.clz32(r${name} & -r${name}))`)} }`;
    }
    if (resolved.kind === "Set" && isStrMask(resolved, plains)) {
      const atomCount = plains.values.length;
      if (atomCount === 0) return code.set("0");
      const rankedAtoms = new Int32Array(atomCount * 3);
      for (let rank = 0; rank < atomCount; rank++) {
        const atomBase = rankOrder[rank] * 3;
        rankedAtoms[rank * 3] = atoms[atomBase];
        rankedAtoms[rank * 3 + 1] = atoms[atomBase + 1];
        rankedAtoms[rank * 3 + 2] = atoms[atomBase + 2];
      }
      if (atomCount <= 8) {
        const size = 1 << atomCount;
        const rankedTable = new Int32Array(size * 3);
        const isLengthFound = new Uint8Array(MAXIMUM_ZERO_RUN + 1);
        let lengthCount = 0;
        let maxLen = 5;
        for (let subset = 1; subset < size; subset++) {
          const highBit = 31 - Math.clz32(subset);
          const previous = subset ^ (1 << highBit);
          const elemBase = highBit * 3;
          if (previous === 0) {
            rankedTable[subset * 3] = rankedAtoms[elemBase];
            rankedTable[subset * 3 + 1] = rankedAtoms[elemBase + 1];
            rankedTable[subset * 3 + 2] = rankedAtoms[elemBase + 2];
          } else {
            const ext = combineExtensions(
              rankedTable[previous * 3],
              rankedTable[previous * 3 + 1],
              rankedTable[previous * 3 + 2],
              rankedAtoms[elemBase],
              rankedAtoms[elemBase + 1],
              rankedAtoms[elemBase + 2],
            );
            rankedTable[subset * 3] = ext[0];
            rankedTable[subset * 3 + 1] = ext[1];
            rankedTable[subset * 3 + 2] = ext[2];
          }
          const total = 5 + rankedTable[subset * 3];
          if (total > maxLen) maxLen = total;
          if (total > MAXIMUM_ZERO_RUN || isLengthFound[total] !== 0) continue;
          isLengthFound[total] = 1;
          lengthCount++;
        }
        if (lengthCount <= 32 && maxLen <= MAXIMUM_ZERO_RUN) {
          const rankByte = new Int32Array(256);
          fillRankByteTable(rankByte, ranks, atomCount, 0);
          const headers = Array.from({ length: atomCount + 1 }, (_header, bits) =>
            getSetHeaderExtension(bits),
          );
          const fullTable = new Int32Array(size * 3);
          for (let raw = 0; raw < size; raw++) {
            const header = headers[countBits(raw)];
            const subset = rankByte[raw];
            if (subset === 0) {
              fullTable[raw * 3] = header[0];
              fullTable[raw * 3 + 1] = header[1];
              fullTable[raw * 3 + 2] = header[2];
            } else {
              const ext = combineExtensions(
                header[0],
                header[1],
                header[2],
                rankedTable[subset * 3],
                rankedTable[subset * 3 + 1],
                rankedTable[subset * 3 + 2],
              );
              fullTable[raw * 3] = ext[0];
              fullTable[raw * 3 + 1] = ext[1];
              fullTable[raw * 3 + 2] = ext[2];
            }
          }
          const fullDomain = domains.push(fullTable) - 1;
          const fullInfo = inspectExtensions(fullTable);
          const fullEntry = getExtensionCode(
            fullInfo,
            `d${name}[o${name}]`,
            `d${name}[o${name} + 1]`,
            `d${name}[o${name} + 2]`,
          );
          return `const d${name} = D${fullDomain}; const o${name} = 3 * ${name}; ${fullEntry}`;
        }
      }
      const groups = Math.max(1, (atomCount + 7) >> 3);
      const rankTables = new Int32Array(groups * 256);
      for (let group = 0; group < groups; group++) {
        const slice = new Int32Array(256);
        fillRankByteTable(slice, ranks, atomCount, group * 8);
        rankTables.set(slice, group * 256);
      }
      const rankTableDomain = domains.push(rankTables) - 1;
      const rankMaskExpr =
        groups === 1
          ? `rt${name}[${name} & 255]`
          : groups === 2
            ? `(rt${name}[${name} & 255] | rt${name}[256 | (${name} >>> 8)])`
            : `(rt${name}[${name} & 255] | rt${name}[256 | ((${name} >>> 8) & 255)] | rt${name}[512 | ((${name} >>> 16) & 255)]${groups > 3 ? ` | rt${name}[768 | (${name} >>> 24)]` : ""})`;
      const chunkCodes: string[] = [];
      for (let bitOffset = 0, chunkIdx = 0; bitOffset < atomCount; chunkIdx++) {
        let width = Math.min(8, atomCount - bitOffset);
        if (width > 5) {
          const checkDistinct = new Set<number>();
          let checkMax = 0;
          const limit = 1 << width;
          const lens = new Int32Array(limit);
          for (let mask = 1; mask < limit; mask++) {
            const highBit = 31 - Math.clz32(mask);
            const sum = lens[mask ^ (1 << highBit)] + rankedAtoms[(bitOffset + highBit) * 3];
            lens[mask] = sum;
            checkDistinct.add(sum);
            if (sum > checkMax) checkMax = sum;
          }
          if (checkDistinct.size > 20 || checkMax > MAXIMUM_ZERO_RUN) {
            width = Math.min(4, atomCount - bitOffset);
          }
        }
        const limit = 1 << width;
        const chunkTable = new Int32Array(limit * 3);
        for (let mask = 1; mask < limit; mask++) {
          const highBit = 31 - Math.clz32(mask);
          const prev = mask ^ (1 << highBit);
          const elemBase = (bitOffset + highBit) * 3;
          if (prev === 0) {
            chunkTable[mask * 3] = rankedAtoms[elemBase];
            chunkTable[mask * 3 + 1] = rankedAtoms[elemBase + 1];
            chunkTable[mask * 3 + 2] = rankedAtoms[elemBase + 2];
          } else {
            const ext = combineExtensions(
              chunkTable[prev * 3],
              chunkTable[prev * 3 + 1],
              chunkTable[prev * 3 + 2],
              rankedAtoms[elemBase],
              rankedAtoms[elemBase + 1],
              rankedAtoms[elemBase + 2],
            );
            chunkTable[mask * 3] = ext[0];
            chunkTable[mask * 3 + 1] = ext[1];
            chunkTable[mask * 3 + 2] = ext[2];
          }
        }
        const chunkDomain = domains.push(chunkTable) - 1;
        const chunkInfo = inspectExtensions(chunkTable, 3);
        const chunkRun =
          chunkInfo.isUniformLength && chunkInfo.hasRuns
            ? `const z${name}_${chunkIdx} = ${getRunStart(chunkInfo.firstLength)};`
            : "";
        const chunkEntry = getExtensionCode(
          chunkInfo,
          `dc${name}_${chunkIdx}[oc${name}_${chunkIdx}]`,
          `dc${name}_${chunkIdx}[oc${name}_${chunkIdx} + 1]`,
          `dc${name}_${chunkIdx}[oc${name}_${chunkIdx} + 2]`,
          `z${name}_${chunkIdx}`,
        );
        const maskExpr =
          bitOffset === 0
            ? `(rm${name} & ${limit - 1})`
            : bitOffset + width >= atomCount
              ? `(rm${name} >>> ${bitOffset})`
              : `((rm${name} >>> ${bitOffset}) & ${limit - 1})`;
        chunkCodes.push(
          `{ const c${name}_${chunkIdx} = ${maskExpr}; if (c${name}_${chunkIdx} !== 0) { const dc${name}_${chunkIdx} = D${chunkDomain}; ${chunkRun} const oc${name}_${chunkIdx} = 3 * c${name}_${chunkIdx}; ${chunkEntry} } }`,
        );
        bitOffset += width;
      }
      return `const rt${name} = D${rankTableDomain}; ${code.set(`H.count(${name})`)} const rm${name} = ${rankMaskExpr}; ${chunkCodes.join(" ")}`;
    }
    if (resolved.kind === "Set" && isRecMask(resolved, plains)) {
      const poolIndex = getRecPoolIndex(resolved, plains);
      const pool = plains.recPoolList[poolIndex];
      const readElement = createValueReader(resolved.element, plains);
      longest = Math.max(longest, pool.ensureFingerprints(readElement, runs));
      recordTables[poolIndex] = getRecordTablesCode(poolIndex);
      const own = (table: string) => `${table}${poolIndex}`;
      const local = (table: string) => `${table}_${name}`;
      const addRun = (position: string, starts: string, lengths: string, extensions: string) =>
        code.scalarMaybeRun(
          local("RW"),
          `${local(starts)}[${position}]`,
          `${local(lengths)}[${position}]`,
          `${local(extensions)}[${position} << 1]`,
          `${local(extensions)}[(${position} << 1) | 1]`,
        );
      const modes = [
        `if (${own("RM")} === 1) { ${addRun(name, "RF", "RL", "RE")} }`,
        `if (${own("RM")} === 2) { ${code.set(`H.count(${name})`)} for (let rm${name} = RP[${poolIndex}].rankMask(${name}), nb${name} = 0; rm${name} !== 0; rm${name} >>>= 4, nb${name} += 16) { const ni${name} = rm${name} & 15; if (ni${name} !== 0) { const nk${name} = nb${name} | ni${name}; ${addRun(`nk${name}`, "RF", "RL", "RE")} } } }`,
        `if (${own("RM")} === 0) { ${code.set("0")} }`,
        `{ ${code.set(`H.count(${name})`)} for (let rm${name} = RP[${poolIndex}].rankMask(${name}); rm${name} !== 0; rm${name} &= rm${name} - 1) { const r${name} = 31 - Math.clz32(rm${name} & -rm${name}); ${addRun(`r${name}`, "RF", "RL", "RE")} } }`,
      ];
      return withRule(
        `F.records(RP[${poolIndex}], ${name});`,
        `if (RP[${poolIndex}].tablesVersion !== ${own("RV")}) ${own("loadRecords")}(); { const ${["RW", "RF", "RL", "RE"].map((table) => `${local(table)} = ${own(table)}`).join(", ")}; ${modes.join(" else ")} }`,
      );
    }
    if (resolved.kind === "Seq") {
      return `${code.function(`${name}.length`)} for (let i${name} = 0; i${name} < ${name}.length; i${name}++) { ${code.integer(`(i${name} + 1)`)} ${getCode(resolved.element, `${name}[i${name}]`)} }`;
    }
    // Sets, and the keys of functions, are kept sorted in TLC's order.
    if (resolved.kind === "Set") {
      return `${code.set(`${name}.length`)} for (let i${name} = 0; i${name} < ${name}.length; i${name}++) { ${getCode(resolved.element, `${name}[i${name}]`)} }`;
    }
    if (resolved.kind === "Map" && isMapKeyMask(resolved.keys, plains)) {
      return `const k${name} = ${name}[0]; const v${name} = ${name}[1]; ${code.function(`H.count(k${name})`)} for (let r${name} = k${name}, i${name} = 0; r${name} !== 0; r${name} &= r${name} - 1, i${name}++) { ${code.integer(`(31 - Math.clz32(r${name} & -r${name}))`)} ${getCode(resolved.values.element, `v${name}[i${name}]`)} }`;
    }
    if (resolved.kind === "Map") {
      return `const k${name} = ${name}[0]; const v${name} = ${name}[1]; ${code.function(`k${name}.length`)} for (let i${name} = 0; i${name} < k${name}.length; i${name}++) { ${getCode(resolved.keys.element, `k${name}[i${name}]`)} ${getCode(resolved.values.element, `v${name}[i${name}]`)} }`;
    }
    if (resolved.kind === "Tup" && isFixedTuple(resolved)) {
      const items = resolved.elements.map(
        (element, index) =>
          `${code.integer(String(index + 1))} ${getCode(element, `${name}[${index}]`)}`,
      );
      return `${code.function(String(items.length))} ${items.join(" ")}`;
    }
    if (resolved.kind === "Tup") {
      const items = resolved.elements.map((element, index) => {
        const item = `${code.integer(String(index + 1))} ${getCode(element, `${name}[${index}]`)}`;
        return index < resolved.minimum ? item : `if (${name}.length > ${index}) { ${item} }`;
      });
      const tuple = `${code.function(`${name}.length`)} ${items.join(" ")}`;
      return resolved.isNullable
        ? `if (typeof ${name} === "number") { let n${name} = ${name}; ${getAtomCode(`n${name}`)} } else { ${tuple} }`
        : tuple;
    }
    if (resolved.kind === "Fn") {
      const rangeType = resolveType(resolved.range);
      const pack = getFnPack(resolved, plains);
      if (
        rangeType.kind === "Str" &&
        plains.values.length > 0 &&
        plains.values.length <= 16 &&
        resolved.domain.length >= 3 &&
        Math.floor(resolved.domain.length / 3) *
          plains.values.length *
          plains.values.length *
          plains.values.length <=
          8192
      ) {
        const atomCount = plains.values.length;
        let keysPerTable = 1;
        while (
          keysPerTable < MAXIMUM_JOINT_KEYS &&
          atomCount ** (keysPerTable + 1) <= MAXIMUM_JOINT_VALUES
        ) {
          keysPerTable++;
        }
        const tableCodes: string[] = [];
        const getItemCode = (index: number) =>
          pack === undefined
            ? `${name}[${index}]`
            : `((${name} >>> ${index * pack.bits}) & ${pack.mask})`;
        for (let first = 0; first < resolved.domain.length; first += keysPerTable) {
          const keys = resolved.domain.slice(first, first + keysPerTable);
          let extensions: (readonly number[])[] = [
            first === 0 ? getFunctionHeaderExtension(resolved.domain.length) : [0, 0, 0],
          ];
          let indexCode = "0";
          for (let index = 0; index < keys.length; index++) {
            const pairs = plains.values.map((value) => getPairExtension(keys[index], value));
            extensions = extensions.flatMap((extension) =>
              pairs.map((pair) =>
                combineExtensions(
                  extension[0],
                  extension[1],
                  extension[2],
                  pair[0],
                  pair[1],
                  pair[2],
                ),
              ),
            );
            const itemCode = getItemCode(first + index);
            indexCode = index === 0 ? itemCode : `(${indexCode} * ${atomCount} + ${itemCode})`;
          }
          const table = Int32Array.from(extensions.flat());
          const tableName = `t${name}_${first}`;
          const info = inspectExtensions(table);
          const entry = getExtensionCode(
            info,
            `${tableName}[o]`,
            `${tableName}[o + 1]`,
            `${tableName}[o + 2]`,
          );
          tableCodes.push(
            `{ const ${tableName} = D${domains.push(table) - 1}; const o = 3 * ${indexCode}; ${entry} }`,
          );
        }
        return tableCodes.join(" ");
      }
      if (
        rangeType.kind === "Str" &&
        plains.values.length > 0 &&
        plains.values.length <= 32 &&
        resolved.domain.length >= 2 &&
        Math.floor(resolved.domain.length / 2) * plains.values.length * plains.values.length <= 4096
      ) {
        const atomCount = plains.values.length;
        const pairCount = Math.floor(resolved.domain.length / 2);
        const pairStride = atomCount * atomCount * 3;
        const fnHeader = getFunctionHeaderExtension(resolved.domain.length);
        const firstPaired = new Int32Array(pairStride);
        let firstOffset = 0;
        for (let firstAtom = 0; firstAtom < atomCount; firstAtom++) {
          const firstValue = plains.values[firstAtom];
          for (let secondAtom = 0; secondAtom < atomCount; secondAtom++) {
            const quad = getQuadExtension(
              resolved.domain[0],
              firstValue,
              resolved.domain[1],
              plains.values[secondAtom],
            );
            const combined = combineExtensions(
              fnHeader[0],
              fnHeader[1],
              fnHeader[2],
              quad[0],
              quad[1],
              quad[2],
            );
            firstPaired[firstOffset] = combined[0];
            firstPaired[firstOffset + 1] = combined[1];
            firstPaired[firstOffset + 2] = combined[2];
            firstOffset += 3;
          }
        }
        const firstDomain = domains.push(firstPaired) - 1;
        const firstInfo = inspectExtensions(firstPaired);
        const firstRun =
          firstInfo.isUniformLength && firstInfo.hasRuns
            ? `const z0${name} = ${getRunStart(firstInfo.firstLength)};`
            : "";
        const firstEntry = getExtensionCode(
          firstInfo,
          `d0${name}[o0${name}]`,
          `d0${name}[o0${name} + 1]`,
          `d0${name}[o0${name} + 2]`,
          `z0${name}`,
        );
        const firstExpr =
          pack !== undefined
            ? `3 * ((${name} & ${pack.mask}) * ${atomCount} + ((${name} >>> ${pack.bits}) & ${pack.mask}))`
            : `3 * (${name}[0] * ${atomCount} + ${name}[1])`;
        const firstCode = `{ const d0${name} = D${firstDomain}; ${firstRun} const o0${name} = ${firstExpr}; ${firstEntry} }`;
        let restCode = "";
        if (pairCount > 1) {
          const restCount = pairCount - 1;
          const paired = new Int32Array(restCount * pairStride);
          let offset = 0;
          for (let pairIndex = 1; pairIndex < pairCount; pairIndex++) {
            const firstKey = resolved.domain[pairIndex * 2];
            const secondKey = resolved.domain[pairIndex * 2 + 1];
            for (let firstAtom = 0; firstAtom < atomCount; firstAtom++) {
              const firstValue = plains.values[firstAtom];
              for (let secondAtom = 0; secondAtom < atomCount; secondAtom++) {
                const quad = getQuadExtension(
                  firstKey,
                  firstValue,
                  secondKey,
                  plains.values[secondAtom],
                );
                paired[offset] = quad[0];
                paired[offset + 1] = quad[1];
                paired[offset + 2] = quad[2];
                offset += 3;
              }
            }
          }
          const pairDomain = domains.push(paired) - 1;
          const pairInfo = inspectExtensions(paired);
          const pairRun =
            pairInfo.isUniformLength && pairInfo.hasRuns
              ? `const z${name} = ${getRunStart(pairInfo.firstLength)};`
              : "";
          const pairEntry = getExtensionCode(
            pairInfo,
            `d${name}[o${name}]`,
            `d${name}[o${name} + 1]`,
            `d${name}[o${name} + 2]`,
            `z${name}`,
          );
          if (pack !== undefined) {
            if (restCount <= 3) {
              const steps: string[] = [];
              for (let r = 0; r < restCount; r++) {
                const shift0 = (r + 1) * 2 * pack.bits;
                const shift1 = shift0 + pack.bits;
                steps.push(
                  `{ const o${name} = ${r * pairStride} + 3 * (((${name} >>> ${shift0}) & ${pack.mask}) * ${atomCount} + ((${name} >>> ${shift1}) & ${pack.mask})); ${pairEntry} }`,
                );
              }
              restCode = `{ const d${name} = D${pairDomain}; ${pairRun} ${steps.join(" ")} }`;
            } else {
              restCode = `{ const d${name} = D${pairDomain}; ${pairRun} let pv${name} = ${name} >>> ${pack.bits * 2}; for (let b${name} = 0; b${name} < ${restCount * pairStride}; b${name} += ${pairStride}) { const o${name} = b${name} + 3 * ((pv${name} & ${pack.mask}) * ${atomCount} + ((pv${name} >>> ${pack.bits}) & ${pack.mask})); pv${name} >>>= ${pack.bits * 2}; ${pairEntry} } }`;
            }
          } else {
            restCode = `{ const d${name} = D${pairDomain}; ${pairRun} for (let i${name} = 2, b${name} = 0; i${name} < ${pairCount * 2}; i${name} += 2, b${name} += ${pairStride}) { const o${name} = b${name} + 3 * (${name}[i${name}] * ${atomCount} + ${name}[i${name} + 1]); ${pairEntry} } }`;
          }
        }
        const pairEnd = pairCount * 2;
        let tailCode = "";
        if (pairEnd < resolved.domain.length) {
          const lastKey = resolved.domain[pairEnd];
          const lastTable = new Int32Array(atomCount * 3);
          for (let atomIndex = 0; atomIndex < atomCount; atomIndex++) {
            const pair = getPairExtension(lastKey, plains.values[atomIndex]);
            lastTable[atomIndex * 3] = pair[0];
            lastTable[atomIndex * 3 + 1] = pair[1];
            lastTable[atomIndex * 3 + 2] = pair[2];
          }
          const lastDomain = domains.push(lastTable) - 1;
          const lastInfo = inspectExtensions(lastTable);
          const lastRun =
            lastInfo.isUniformLength && lastInfo.hasRuns
              ? `const zt${name} = ${getRunStart(lastInfo.firstLength)};`
              : "";
          const lastEntry = getExtensionCode(
            lastInfo,
            `dt${name}[ot${name}]`,
            `dt${name}[ot${name} + 1]`,
            `dt${name}[ot${name} + 2]`,
            `zt${name}`,
          );
          const tailItem =
            pack !== undefined
              ? `((${name} >>> ${pairEnd * pack.bits}) & ${pack.mask})`
              : `${name}[${pairEnd}]`;
          tailCode = `{ const dt${name} = D${lastDomain}; ${lastRun} const ot${name} = 3 * ${tailItem}; ${lastEntry} }`;
        }
        return `${firstCode} ${restCode} ${tailCode}`;
      }
      if (
        rangeType.kind === "Str" &&
        plains.values.length > 0 &&
        resolved.domain.length * plains.values.length <= 4096
      ) {
        const atomCount = plains.values.length;
        const combined = new Int32Array(resolved.domain.length * atomCount * 3);
        let offset = 0;
        for (let domainIndex = 0; domainIndex < resolved.domain.length; domainIndex++) {
          const domainKey = resolved.domain[domainIndex];
          for (let atomIndex = 0; atomIndex < atomCount; atomIndex++) {
            const pair = getPairExtension(domainKey, plains.values[atomIndex]);
            combined[offset] = pair[0];
            combined[offset + 1] = pair[1];
            combined[offset + 2] = pair[2];
            offset += 3;
          }
        }
        const domain = domains.push(combined) - 1;
        const info = inspectExtensions(combined);
        const run =
          info.isUniformLength && info.hasRuns
            ? `const z${name} = ${getRunStart(info.firstLength)};`
            : "";
        const stride = atomCount * 3;
        const entry = getExtensionCode(
          info,
          `d${name}[o${name}]`,
          `d${name}[o${name} + 1]`,
          `d${name}[o${name} + 2]`,
          `z${name}`,
        );
        if (pack !== undefined) {
          return `const d${name} = D${domain}; ${run} ${code.function(String(pack.len))} let pv${name} = ${name}; for (let b${name} = 0; b${name} < ${pack.len * stride}; b${name} += ${stride}, pv${name} >>>= ${pack.bits}) { const o${name} = b${name} + 3 * (pv${name} & ${pack.mask}); ${entry} }`;
        }
        return `const d${name} = D${domain}; ${run} ${code.function(`${name}.length`)} for (let i${name} = 0, b${name} = 0; i${name} < ${name}.length; i${name}++, b${name} += ${stride}) { const o${name} = b${name} + 3 * ${name}[i${name}]; ${entry} }`;
      }
      if (
        rangeType.kind === "Bool" &&
        resolved.domain.length > 0 &&
        resolved.domain.length <= 2048
      ) {
        const combined = new Int32Array(resolved.domain.length * 6);
        let offset = 0;
        for (let domainIndex = 0; domainIndex < resolved.domain.length; domainIndex++) {
          const domainKey = resolved.domain[domainIndex];
          const falsePair = getPairExtension(domainKey, false);
          const truePair = getPairExtension(domainKey, true);
          combined[offset] = falsePair[0];
          combined[offset + 1] = falsePair[1];
          combined[offset + 2] = falsePair[2];
          combined[offset + 3] = truePair[0];
          combined[offset + 4] = truePair[1];
          combined[offset + 5] = truePair[2];
          offset += 6;
        }
        const domain = domains.push(combined) - 1;
        const info = inspectExtensions(combined);
        const run =
          info.isUniformLength && info.hasRuns
            ? `const z${name} = ${getRunStart(info.firstLength)};`
            : "";
        const entry = getExtensionCode(
          info,
          `d${name}[o${name}]`,
          `d${name}[o${name} + 1]`,
          `d${name}[o${name} + 2]`,
          `z${name}`,
        );
        if (pack !== undefined) {
          return `const d${name} = D${domain}; ${run} ${code.function(String(pack.len))} let pv${name} = ${name}; for (let b${name} = 0; b${name} < ${pack.len * 6}; b${name} += 6, pv${name} >>>= 1) { const o${name} = b${name} + ((pv${name} & 1) !== 0 ? 3 : 0); ${entry} }`;
        }
        return `const d${name} = D${domain}; ${run} ${code.function(`${name}.length`)} for (let i${name} = 0, b${name} = 0; i${name} < ${name}.length; i${name}++, b${name} += 6) { const o${name} = b${name} + (${name}[i${name}] ? 3 : 0); ${entry} }`;
      }
      const extensions = Int32Array.from(resolved.domain.flatMap(getExtension));
      const domain = domains.push(extensions) - 1;
      const index = `3 * i${name}`;
      const info = inspectExtensions(extensions);
      const run =
        info.isUniformLength && info.hasRuns
          ? `const z${name} = ${getRunStart(info.firstLength)};`
          : "";
      const key = getExtensionCode(
        info,
        `d${name}[${index}]`,
        `d${name}[${index} + 1]`,
        `d${name}[${index} + 2]`,
        `z${name}`,
      );
      if (pack !== undefined) {
        const item = pack.isBool ? `((pv${name} & 1) !== 0)` : `(pv${name} & ${pack.mask})`;
        return `const d${name} = D${domain}; ${run} ${code.function(String(pack.len))} let pv${name} = ${name}; for (let i${name} = 0; i${name} < ${pack.len}; i${name}++, pv${name} >>>= ${pack.bits}) { ${key} ${getCode(resolved.range, item)} }`;
      }
      return `const d${name} = D${domain}; ${run} ${code.function(`${name}.length`)} for (let i${name} = 0; i${name} < ${name}.length; i${name}++) { ${key} ${getCode(resolved.range, `${name}[i${name}]`)} }`;
    }
    if (resolved.kind === "Rec" && !isRecursive(resolved)) {
      const offset = resolved.shapes.length > 1 ? 1 : 0;
      const cases = getRecordShapes(resolved).map((shape) => {
        if (shape.isNull)
          return `{ let n${name} = ${name}[${offset}]; ${getAtomCode(`n${name}`)} }`;
        if (shape.order.length === 0) return code.function("0");
        if (shape.order.length === 2) {
          const firstType = resolveType(shape.types[0]);
          const secondType = resolveType(shape.types[1]);
          const firstValueCode = `${name}[${shape.order[0] + offset}]`;
          const secondValueCode = `${name}[${shape.order[1] + offset}]`;
          if (
            firstType.kind === "Str" &&
            secondType.kind === "Str" &&
            plains.values.length > 0 &&
            plains.values.length <= 64
          ) {
            const atomCount = plains.values.length;
            const combined = new Int32Array(atomCount * atomCount * 3);
            let tableOffset = 0;
            for (let firstAtom = 0; firstAtom < atomCount; firstAtom++) {
              const firstValue = plains.values[firstAtom];
              for (let secondAtom = 0; secondAtom < atomCount; secondAtom++) {
                const pair = getRecordTwoFieldExtension(
                  2,
                  shape.names[0],
                  firstValue,
                  shape.names[1],
                  plains.values[secondAtom],
                );
                combined[tableOffset] = pair[0];
                combined[tableOffset + 1] = pair[1];
                combined[tableOffset + 2] = pair[2];
                tableOffset += 3;
              }
            }
            const table = domains.push(combined) - 1;
            const info = inspectExtensions(combined);
            const entry = getExtensionCode(
              info,
              `t${name}[o${name}]`,
              `t${name}[o${name} + 1]`,
              `t${name}[o${name} + 2]`,
            );
            return `{ const t${name} = D${table}; const o${name} = 3 * (${firstValueCode} * ${atomCount} + ${secondValueCode}); ${entry} }`;
          }
          if (
            ((firstType.kind === "Str" && secondType.kind === "Bool") ||
              (firstType.kind === "Bool" && secondType.kind === "Str")) &&
            plains.values.length > 0 &&
            plains.values.length <= 512
          ) {
            const isFirstStr = firstType.kind === "Str";
            const atomCount = plains.values.length;
            const combined = new Int32Array(atomCount * 6);
            let tableOffset = 0;
            for (let atomIndex = 0; atomIndex < atomCount; atomIndex++) {
              const atomValue = plains.values[atomIndex];
              const falsePair = isFirstStr
                ? getRecordTwoFieldExtension(2, shape.names[0], atomValue, shape.names[1], false)
                : getRecordTwoFieldExtension(2, shape.names[0], false, shape.names[1], atomValue);
              const truePair = isFirstStr
                ? getRecordTwoFieldExtension(2, shape.names[0], atomValue, shape.names[1], true)
                : getRecordTwoFieldExtension(2, shape.names[0], true, shape.names[1], atomValue);
              combined[tableOffset] = falsePair[0];
              combined[tableOffset + 1] = falsePair[1];
              combined[tableOffset + 2] = falsePair[2];
              combined[tableOffset + 3] = truePair[0];
              combined[tableOffset + 4] = truePair[1];
              combined[tableOffset + 5] = truePair[2];
              tableOffset += 6;
            }
            const table = domains.push(combined) - 1;
            const info = inspectExtensions(combined);
            const entry = getExtensionCode(
              info,
              `t${name}[o${name}]`,
              `t${name}[o${name} + 1]`,
              `t${name}[o${name} + 2]`,
            );
            const strCode = isFirstStr ? firstValueCode : secondValueCode;
            const boolCode = isFirstStr ? secondValueCode : firstValueCode;
            return `{ const t${name} = D${table}; const o${name} = 6 * ${strCode} + (${boolCode} ? 3 : 0); ${entry} }`;
          }
        }
        const fields = shape.order.map((field, index) => {
          const fieldType = resolveType(shape.types[index]);
          const valueCode = `${name}[${field + offset}]`;
          if (fieldType.kind === "Str" && plains.values.length > 0 && plains.values.length <= 512) {
            const combined = new Int32Array(plains.values.length * 3);
            let tableOffset = 0;
            for (let atomIndex = 0; atomIndex < plains.values.length; atomIndex++) {
              const pair =
                index === 0
                  ? getRecordHeaderValueExtension(
                      shape.order.length,
                      shape.names[0],
                      plains.values[atomIndex],
                    )
                  : getPairExtension(shape.names[index], plains.values[atomIndex]);
              combined[tableOffset] = pair[0];
              combined[tableOffset + 1] = pair[1];
              combined[tableOffset + 2] = pair[2];
              tableOffset += 3;
            }
            const table = domains.push(combined) - 1;
            const info = inspectExtensions(combined);
            const entry = getExtensionCode(
              info,
              `t${name}[o${name}]`,
              `t${name}[o${name} + 1]`,
              `t${name}[o${name} + 2]`,
            );
            return `{ const t${name} = D${table}; const o${name} = 3 * ${valueCode}; ${entry} }`;
          }
          if (fieldType.kind === "Bool") {
            const falsePair =
              index === 0
                ? getRecordHeaderValueExtension(shape.order.length, shape.names[0], false)
                : getPairExtension(shape.names[index], false);
            const truePair =
              index === 0
                ? getRecordHeaderValueExtension(shape.order.length, shape.names[0], true)
                : getPairExtension(shape.names[index], true);
            const length = falsePair[0];
            const isRun = addZeroRun(length);
            const highCode = `(${valueCode} ? ${truePair[1]} : ${falsePair[1]})`;
            const lowCode = `(${valueCode} ? ${truePair[2]} : ${falsePair[2]})`;
            return isRun
              ? code.scalarRun(getRunStart(length), highCode, lowCode)
              : code.scalarFixed(length, highCode, lowCode);
          }
          const extension =
            index === 0
              ? getRecordHeaderExtension(shape.order.length, shape.names[0])
              : getExtension(shape.names[index]);
          const scalar = addZeroRun(extension[0])
            ? code.scalarRun(getRunStart(extension[0]), String(extension[1]), String(extension[2]))
            : code.scalarFixed(extension[0], String(extension[1]), String(extension[2]));
          return `${scalar} ${getCode(shape.types[index], valueCode)}`;
        });
        return fields.join(" ");
      });
      return offset === 0
        ? cases[0]
        : `switch (${name}[0]) { ${cases.map((item, tag) => `case ${tag}: ${item} break;`).join(" ")} }`;
    }
    return undefined;
  };
  const getFixedTerms = (projection: Projection) => getProjectionTerms(types, projection, plains);
  const getVariableCode = (type: Type, value: string) => {
    const pool = getWidePoolIndex(type, plains);
    return getCode(type, pool === undefined ? value : `RP[${pool}].expand(${value})`);
  };
  const getProjectionCode = (projection: Projection): string =>
    typeof projection === "number"
      ? getVariableCode(types[projection], `s[${projection}]`)
      : `${code.function(String(projection.length))} ${projection.map((item, index) => `${code.integer(String(index + 1))} ${getProjectionCode(item)}`).join(" ")}`;
  const tables = getFingerprintTables();
  const parts: string[] = [];
  let pending: FixedTerm[] = [];
  let isStateConstant = true;
  const flushFixedTerms = () => {
    if (pending.length === 0) return;
    const total = getTermsLength(pending);
    const start = isStateConstant
      ? extendZeros(tables.initialHigh, tables.initialLow, total)
      : undefined;
    const fixed = getFixedTermTable(pending, start);
    const domain = domains.push(fixed.table) - 1;
    const reads = pending.map((term, index) => ({
      high: `t[2 * ${term.item} + ${fixed.offsets[index]}]`,
      low: `t[2 * ${term.item} + ${fixed.offsets[index] + 1}]`,
    }));
    const highCode = reads.map((read) => read.high).join(" ^ ");
    const lowCode = reads.map((read) => read.low).join(" ^ ");
    const getStep = (high: string, low: string) =>
      addZeroRun(total)
        ? code.scalarRun(getRunStart(total), high, low)
        : code.scalarFixed(total, high, low);
    const layout = pending.flatMap((term, index) => [
      term.projection,
      term.shift,
      term.mask,
      fixed.offsets[index],
    ]);
    const layoutDomain = termLayouts.push(Int32Array.from(layout)) - 1;
    const stateReads = [...new Set(pending.map((term) => term.projection))]
      .map((projection) => `const q${projection} = s[${projection}] | 0;`)
      .join(" ");
    parts.push(
      withRule(
        `${isStateConstant ? "h = 0; l = 0;" : getStep("0", "0")} F.terms(D${domain}, E${layoutDomain});`,
        `{ const t = D${domain}; ${stateReads} ${isStateConstant ? `h = ${highCode}; l = ${lowCode};` : getStep(highCode, lowCode)} }`,
      ),
    );
    isStateConstant = false;
    pending = [];
  };
  for (const projection of order) {
    const fixedTerms = getFixedTerms(projection);
    if (fixedTerms !== undefined && getTermsLength(fixedTerms) <= MAXIMUM_ZERO_RUN) {
      if (getTermsLength(pending) + getTermsLength(fixedTerms) > MAXIMUM_ZERO_RUN) {
        flushFixedTerms();
      }
      pending.push(...fixedTerms);
      continue;
    }
    flushFixedTerms();
    if (isStateConstant && typeof projection === "number" && atoms.length > 0) {
      const isAtom = resolveType(types[projection]).kind === "Str";
      if (isAtom) {
        const domain = domains.push(getExtendedAtoms(atoms, tables)) - 1;
        parts.push(
          `{ const t = D${domain}; const o = 2 * (s[${projection}] | 0); h = t[o]; l = t[o + 1]; }`,
        );
        isStateConstant = false;
        continue;
      }
    }
    isStateConstant = false;
    parts.push(getProjectionCode(projection));
  }
  flushFixedTerms();
  const body = parts.join("\n");
  const source = `${FINGERPRINT_TABLES_CODE}${domains.map((_domain, index) => `const D${index} = new Int32Array(D[${index}]);`).join(" ")} ${recordTables.join(" ")}
${[...functions].map((entry) => `const ${entry[1]} = (q) => { ${withRule("", "let h = W[1], l = W[0], m = 0, g = 0;")} ${entry[0]} ${withRule("", "W[0] = l; W[1] = h;")} };`).join("\n")}${FINGERPRINT_BODY} ${withRule(`h = S[${1024 | POLYNOMIAL_BYTE}]; l = S[${POLYNOMIAL_BYTE}];`, `let h = S[${1024 | POLYNOMIAL_BYTE}], l = S[${POLYNOMIAL_BYTE}], m = 0, g = 0;`)} ${body} W[0] = l; W[1] = h; };`;
  const usedEngine = areRulesUsed(getFingerprinterUnit(source)) ? engine : undefined;
  const fingerprinterCode: FingerprinterCode = {
    source,
    slices: tables.slices,
    atoms,
    domains,
    terms: termLayouts,
    ...getZeroRunTables(runs, longest),
    ranks,
    rankOrder,
    shapes: getRuleShapes(
      types.map((type) => getStoredType(type, plains)),
      plains,
    ),
    steps: undefined,
  };
  return {
    fingerprint:
      usedEngine?.createInterpretedFingerprinter(fingerprinterCode, words, plains.recPoolList) ??
      runFingerprinter(fingerprinterCode, fallbacks, words, plains.recPoolList),
    words,
    code: fallbacks.length === 0 ? fingerprinterCode : undefined,
  };
};

interface Program {
  environment: Environment;
  plains: Plains;
  constants: Plain[];
  constantSets: Map<number, Plain[]>[];
  bitmaps: Uint8Array[];
  comparers: {
    names: Map<Type, string>;
    equalities: Map<Type, string>;
    helpers: Map<ComparerHelper, Map<Type, string>>;
    functions: string[];
  };
  permuters: Map<Type, string>;
  indexes: Int32Array[];
  lookups: Map<number, KeyPosition[]>[];
  variableTypes: Type[];
  enabledTypes: Type[];
  names: { count: number };
  inlining: Definition[];
  inlineCount: number;
  recursions: Record<RecursionMode, Map<Definition, Recursion>>;
  hoisted: Record<RecursionMode, Map<Definition, HoistedRecursion>>;
  lambdas: Map<Definition, Compiled>;
  operators: RuleOperator[];
  ways: Map<Definition, string>;
  /** The type of a `VIEW` that isn't a list of variables. */
  viewType: Type | undefined;
  isGuessing: boolean;
  level: { value: number };
  isRunOnce: boolean;
  intRanges: Map<string, readonly [number, number]>;
  isScalarEmit: boolean;
  /** For the name of a loop, the test that all of its elements pass. */
  selections: Map<Binding, Selection>;
  /** For the name of a loop over records, their pool and the name of their id. */
  recordIds: Map<string, RecordId>;
}

interface RecordId {
  pool: number;
  id: string;
}

interface Selection {
  test: Expression;
  isDone: boolean;
}

type RecursionMode = "value" | "ways";

interface Recursion {
  name: string;
  params: Type[];
  result: Type;
  isPassed: boolean[];
  isHoisted: boolean;
  declare: (() => void) | undefined;
}

interface HoistedRecursion {
  recursion: Recursion;
  declare: () => void;
}

type UnreservedPrefix =
  | "a"
  | "b"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "kw"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "w"
  | "x"
  | "y"
  | "z";

const getName = (owner: Pick<Program, "names">, prefix: UnreservedPrefix) =>
  `${prefix}${owner.names.count++}`;

const addConstant = (program: Program, plain: Plain) => {
  program.constants.push(plain);
  return `K[${program.constants.length - 1}]`;
};

// TLC streams a lazy set's duplicates, and binds a bound variable again to each.
const hasStreamedDuplicates = (value: Value): boolean => {
  let current = value;
  for (;;) {
    if (
      typeof current === "object" &&
      current.kind === "FilteredSet" &&
      current.isCached !== true
    ) {
      current = current.base;
      continue;
    }
    if (typeof current === "object" && (current.kind === "Interval" || current.kind === "Subset")) {
      return false;
    }
    return getStreamedElements(current).length !== getElements(current).length;
  }
};

const getConstantType = (program: Program, value: Value) => {
  const type = getValueType(value, program.plains);
  if (type.kind === "Str" && typeof value === "object") type.isStandIn = true;
  return type;
};

const canHoldModelValue = (type: Type) => {
  const resolved = resolveType(type);
  return !isStructure(resolved) || (resolved.kind === "Tup" && resolved.isNullable);
};

const compileConstant = (program: Program, value: Value): Compiled => {
  if (isSetValue(value) && getSize(value) > MAXIMUM_CONSTANT_SET) throw UNSUPPORTED;
  const type = getConstantType(program, value);
  if (type.kind === "Str" && type.isStandIn) {
    return {
      type,
      emit: once(() =>
        canHoldModelValue(type)
          ? getPlainCode(program, toPlain(value, type, program.plains))
          : "H.deopt()",
      ),
      isUnheldAtom: () => type.modelValueTypes.size === 0 && !canHoldModelValue(type),
    };
  }
  if (type.kind === "Set" && hasStreamedDuplicates(value)) throw UNSUPPORTED;
  if (type.kind === "Set" && getElements(value).length === 0) {
    return {
      type,
      emit: () => (isMask(type, program.plains) ? "0" : "H.EMPTY"),
      isInfallible: () => true,
    };
  }
  return {
    type,
    emit: once(() => getPlainCode(program, toPlain(value, type, program.plains))),
    isInfallible: () => true,
  };
};

const getPlainCode = (program: Program, plain: Plain) =>
  Array.isArray(plain) ? addConstant(program, plain) : String(plain);

const getDomainCode = (program: Program, map: MapType, domain: Value[]) =>
  getPlainCode(program, toPlain(createSet(domain), map.keys, program.plains));

const getCompareCode = (program: Program, type: Type, left: string, right: string): string => {
  const resolved = closeType(type);
  if (resolved.kind === "Int" || resolved.kind === "Bool") return `(${left}) - (${right})`;
  if (resolved.kind === "Str") return `R[${left}] - R[${right}]`;
  if (resolved.kind === "Mix") {
    return isClashingScalar(resolved)
      ? `H.compareClashing(R, ${left}, ${right})`
      : `H.compareMixed(R, ${left}, ${right})`;
  }
  if (resolved.kind === "Opt") return `H.compareOption(R, ${left}, ${right})`;
  if (resolved.kind === "Set" && isIntMask(resolved, program.plains)) {
    return `H.compareMasks(${left}, ${right})`;
  }
  if (resolved.kind === "Set" && isStrMask(resolved, program.plains)) {
    return `H.compareStrMasks(R, ${left}, ${right})`;
  }
  if (resolved.kind === "Set" && isRecMask(resolved, program.plains)) {
    return `RP[${getRecPoolIndex(resolved, program.plains)}].compareMasks(${left}, ${right})`;
  }
  return `${getComparerCode(program, resolved)}(${left}, ${right})`;
};

interface Slot {
  type: Type;
  position: number;
}

const KEY_CLASH_CODE = "if (H.isKeyClash(l[0], r[0])) H.deopt(); ";

const getSameCode = (program: Program, type: Type, left: string, right: string) => {
  const resolved = closeType(type);
  if (isClashingScalar(resolved)) return `H.sameClashing(${left}, ${right})`;
  if (isScalarType(resolved, program.plains)) return `(${left}) === (${right})`;
  if (isClashing(resolved)) {
    return `${getComparerCode(program, resolved)}(${left}, ${right}) === 0`;
  }
  const element =
    resolved.kind === "Fn"
      ? resolved.range
      : resolved.kind === "Seq" || resolved.kind === "Set"
        ? resolved.element
        : undefined;
  return element !== undefined && isScalarType(closeType(element), program.plains)
    ? `H.sameScalars(${left}, ${right})`
    : `${getEqualityCode(program, resolved)}(${left}, ${right})`;
};

const getEqualityCode = (program: Program, type: Type): string => {
  const known = program.comparers.equalities.get(type);
  if (known) return known;
  const name = `same${program.comparers.equalities.size}`;
  program.comparers.equalities.set(type, name);
  const getChain = (fields: Slot[]) =>
    fields
      .map((field) =>
        getSameCode(program, field.type, `l[${field.position}]`, `r[${field.position}]`),
      )
      .join(" && ") || "true";
  const getBody = (): string => {
    if (type.kind === "Seq" || type.kind === "Set" || type.kind === "Fn") {
      const element = type.kind === "Fn" ? type.range : type.element;
      return `if (l.length !== r.length) return false; for (let i = 0; i < l.length; i++) { if (!(${getSameCode(program, element, "l[i]", "r[i]")})) return false; } return true;`;
    }
    if (type.kind === "Tup" && isFixedTuple(type)) {
      return `return ${getChain(type.elements.map((innerType, position) => ({ type: innerType, position })))};`;
    }
    if (type.kind === "Map") {
      return `${isMixedKeyed(type) ? KEY_CLASH_CODE : ""}return ${getChain([
        { type: type.keys, position: 0 },
        { type: type.values, position: 1 },
      ])};`;
    }
    rejectMixedKeys(type);
    if (type.kind !== "Rec") return "return H.same(l, r);";
    const offset = type.shapes.length === 1 ? 0 : 1;
    const chains = type.shapes.map((shape) =>
      getChain(
        shape.map((field, index) => ({
          type: getFieldType(type, field),
          position: offset + index,
        })),
      ),
    );
    if (offset === 0) return `return ${chains[0]};`;
    const cases = chains.map((chain, tag) => `case ${tag}: return ${chain};`);
    return `if (l[0] !== r[0]) return false; switch (l[0]) { ${cases.join(" ")} } return false;`;
  };
  program.comparers.functions.push(
    `const ${name} = (l, r) => { if (l === r) return true; ${getBody()} };`,
  );
  return name;
};

const isScalarType = (type: Type, plains: Plains) =>
  type.kind === "Int" ||
  type.kind === "Bool" ||
  type.kind === "Str" ||
  type.kind === "Mix" ||
  type.kind === "Opt" ||
  (type.kind === "Set" && isMask(type, plains)) ||
  getFnPack(type, plains) !== undefined;

const isNullShape = (names: string[]) => names.length === 1 && names[0] === NULL_FIELD;

// TLC orders untyped model values before records, and records of different fields by their number of fields, then by their names.
const compareShapes = (left: string[], right: string[]) => {
  if (isNullShape(left) || isNullShape(right)) {
    return Number(isNullShape(right)) - Number(isNullShape(left));
  }
  if (left.length !== right.length) return Math.sign(left.length - right.length);
  const index = left.findIndex((field, position) => field !== right[position]);
  return index === -1 ? 0 : Math.sign(compareValues(left[index], right[index]));
};

const getComparerCode = (program: Program, type: Type): string => {
  const resolved = closeType(type);
  if (resolved.kind === "Set" && isIntMask(resolved, program.plains)) return "H.compareMasks";
  if (resolved.kind === "Set" && isStrMask(resolved, program.plains)) {
    const known = program.comparers.names.get(resolved);
    if (known) return known;
    const name = `c${program.comparers.names.size}`;
    program.comparers.names.set(resolved, name);
    program.comparers.functions.push(`const ${name} = (l, r) => H.compareStrMasks(R, l, r);`);
    return name;
  }
  if (resolved.kind === "Set" && isRecMask(resolved, program.plains)) {
    const known = program.comparers.names.get(resolved);
    if (known) return known;
    const name = `c${program.comparers.names.size}`;
    program.comparers.names.set(resolved, name);
    const poolIndex = getRecPoolIndex(resolved, program.plains);
    program.comparers.functions.push(
      `const ${name} = (l, r) => RP[${poolIndex}].compareMasks(l, r);`,
    );
    return name;
  }
  if (resolved.kind === "Fn") {
    const pack = getFnPack(resolved, program.plains);
    if (pack !== undefined) {
      const known = program.comparers.names.get(resolved);
      if (known) return known;
      const name = `c${program.comparers.names.size}`;
      program.comparers.names.set(resolved, name);
      const leftItem = pack.isBool
        ? "((l >>> i) & 1)"
        : `((l >>> (i * ${pack.bits})) & ${pack.mask})`;
      const rightItem = pack.isBool
        ? "((r >>> i) & 1)"
        : `((r >>> (i * ${pack.bits})) & ${pack.mask})`;
      const compare =
        closeType(resolved.range).kind === "Str"
          ? `R[${leftItem}] - R[${rightItem}]`
          : `${leftItem} - ${rightItem}`;
      program.comparers.functions.push(
        `const ${name} = (l, r) => { if (l === r) return 0; for (let i = 0; i < ${pack.len}; i++) { const c = ${compare}; if (c !== 0) return c; } return 0; };`,
      );
      return name;
    }
  }
  const known = program.comparers.names.get(resolved);
  if (known) return known;
  const name = `c${program.comparers.names.size}`;
  program.comparers.names.set(resolved, name);
  const getChain = (fields: Slot[]) =>
    `${fields
      .map(
        (field) =>
          `c = ${getCompareCode(program, field.type, `l[${field.position}]`, `r[${field.position}]`)}; if (c !== 0) return c;`,
      )
      .join(" ")} return 0;`;
  const getBody = (): string => {
    if (resolved.kind === "Seq" || resolved.kind === "Set" || resolved.kind === "Fn") {
      const element = resolved.kind === "Fn" ? resolved.range : resolved.element;
      const length =
        resolved.kind === "Fn" ? "" : "if (l.length !== r.length) return l.length - r.length; ";
      return `${length}for (let i = 0; i < l.length; i++) { c = ${getCompareCode(program, element, "l[i]", "r[i]")}; if (c !== 0) return c; } return 0;`;
    }
    // TLC orders tuples of one length by their elements.
    if (resolved.kind === "Tup" && isFixedTuple(resolved)) {
      return getChain(
        resolved.elements.map((innerType, position) => ({ type: innerType, position })),
      );
    }
    // TLC orders untyped model values before tuples, and tuples by their lengths first.
    if (resolved.kind === "Tup") {
      const atoms = resolved.isNullable
        ? `if (typeof l === "number") return typeof r === "number" ? R[l] - R[r] : -1; if (typeof r === "number") return 1; `
        : "";
      const elements = resolved.elements.map(
        (innerType, position) =>
          `${position < resolved.minimum ? "" : `if (l.length === ${position}) return 0; `}c = ${getCompareCode(program, innerType, `l[${position}]`, `r[${position}]`)}; if (c !== 0) return c;`,
      );
      return `${atoms}if (l.length !== r.length) return l.length - r.length; ${elements.join(" ")} return 0;`;
    }
    // TLC orders functions by their domains, which it orders as sets, and then by their values.
    if (resolved.kind === "Map") {
      rejectClashingKeys(resolved.keys);
      return `${isMixedKeyed(resolved) ? KEY_CLASH_CODE : ""}${getChain([
        { type: resolved.keys, position: 0 },
        { type: resolved.values, position: 1 },
      ])}`;
    }
    if (resolved.kind !== "Rec") return `return ${getCompareCode(program, resolved, "l", "r")};`;
    const offset = resolved.shapes.length === 1 ? 0 : 1;
    const orders = resolved.shapes.map((shape) =>
      shape.toSorted((left, right) => compareValues(left, right)),
    );
    const chains = resolved.shapes.map((shape, tag) =>
      getChain(
        orders[tag].map((field) => ({
          type: getFieldType(resolved, field),
          position: offset + shape.indexOf(field),
        })),
      ),
    );
    if (offset === 0) return chains[0];
    const shapeOrder = orders.flatMap((left) => orders.map((right) => compareShapes(left, right)));
    const cases = chains.map((chain, tag) => `case ${tag}: ${chain}`);
    program.comparers.functions.push(`const ${name}s = [${shapeOrder.join(", ")}];`);
    return `if (l[0] !== r[0]) return ${name}s[l[0] * ${orders.length} + r[0]]; switch (l[0]) { ${cases.join(" ")} } return 0;`;
  };
  program.comparers.functions.push(
    `const ${name} = (l, r) => { let c; ${isScalarType(resolved, program.plains) ? "" : "if (l === r) return 0; "}${getBody()} };`,
  );
  return name;
};

type CompareCode = (left: string, right: string) => string;

const getSearchCode = (compare: CompareCode) =>
  `for (let high = set.length; low < high;) { const middle = (low + high) >>> 1; if (${compare("set[middle]", "element")} < 0) low = middle + 1; else high = middle; }`;

const getAddCode = (compare: CompareCode) =>
  `let low = 0; ${getSearchCode(compare)} if (low < set.length && ${compare("set[low]", "element")} === 0) return set; if (set.length === H.maximumSetSize()) H.deopt(); const result = new Array(set.length + 1); for (let index = 0; index < low; index++) result[index] = set[index]; result[low] = element; for (let index = low; index < set.length; index++) result[index + 1] = set[index]; return result;`;

const getRemoveCode = (compare: CompareCode) =>
  `let low = 0; if (set.length === 0 || set[0] !== element) { ${getSearchCode(compare)} if (low === set.length || ${compare("set[low]", "element")} !== 0) return set; } const result = new Array(set.length - 1); for (let index = 0; index < low; index++) result[index] = set[index]; for (let index = low + 1; index < set.length; index++) result[index - 1] = set[index]; return result;`;

interface Kept {
  isCommonKept: boolean;
  isLeftKept: boolean;
  isRightKept: boolean;
}

const UNION: Kept = { isCommonKept: true, isLeftKept: true, isRightKept: true };
const INTERSECTION: Kept = { isCommonKept: true, isLeftKept: false, isRightKept: false };
const DIFFERENCE: Kept = { isCommonKept: false, isLeftKept: true, isRightKept: false };

const getKeySearchCode = (compare: CompareCode) =>
  `for (let low = 0, high = keys.length - 1; low <= high;) { const middle = (low + high) >>> 1; const comparison = ${compare("keys[middle]", "key")}; if (comparison === 0) return middle; if (comparison < 0) low = middle + 1; else high = middle - 1; } return -1;`;

const getMergeCode = (compare: CompareCode, kept: Kept) =>
  `const result = []; let leftIndex = 0; let rightIndex = 0; while (leftIndex < left.length && rightIndex < right.length) { const comparison = ${compare("left[leftIndex]", "right[rightIndex]")}; if (comparison === 0) { ${kept.isCommonKept ? "result.push(left[leftIndex]); " : ""}leftIndex++; rightIndex++; continue; } if (comparison < 0) { ${kept.isLeftKept ? "result.push(left[leftIndex]); " : ""}leftIndex++; continue; } ${kept.isRightKept ? "result.push(right[rightIndex]); " : ""}rightIndex++; } ${kept.isLeftKept ? "for (; leftIndex < left.length; leftIndex++) result.push(left[leftIndex]); " : ""}${kept.isRightKept ? "for (; rightIndex < right.length; rightIndex++) result.push(right[rightIndex]); " : ""}return result;`;

const COMPARER_HELPERS = {
  member: (name: string, compare: CompareCode) =>
    `const ${name} = (items, item) => { for (let low = 0, high = items.length - 1; low <= high;) { const middle = (low + high) >>> 1; const comparison = ${compare("items[middle]", "item")}; if (comparison === 0) return true; if (comparison < 0) low = middle + 1; else high = middle - 1; } return false; };`,
  subset: (name: string, compare: CompareCode) =>
    `const ${name} = (left, right) => { let position = 0; for (let index = 0; index < left.length; index++) { const item = left[index]; while (position < right.length && ${compare("right[position]", "item")} < 0) position++; if (position === right.length || ${compare("right[position]", "item")} !== 0) return false; position++; } return true; };`,
  union: (name: string, compare: CompareCode) =>
    `const ${name}Add = (set, element) => { ${getAddCode(compare)} }; const ${name} = (left, right) => { if (left.length + right.length > H.maximumSetSize()) H.deopt(); if (right.length === 1) return ${name}Add(left, right[0]); if (left.length === 1) return ${name}Add(right, left[0]); ${getMergeCode(compare, UNION)} };`,
  intersect: (name: string, compare: CompareCode) =>
    `const ${name} = (left, right) => { ${getMergeCode(compare, INTERSECTION)} };`,
  difference: (name: string, compare: CompareCode) =>
    `const ${name}Remove = (set, element) => { ${getRemoveCode(compare)} }; const ${name} = (left, right) => { if (right.length === 1) return ${name}Remove(left, right[0]); ${getMergeCode(compare, DIFFERENCE)} };`,
  exclude: (name: string, compare: CompareCode) =>
    `const ${name} = (set, element) => { ${getRemoveCode(compare)} };`,
  pair: (name: string, compare: CompareCode) =>
    `const ${name} = (left, right) => { const comparison = ${compare("right", "left")}; return comparison === 0 ? [left] : comparison > 0 ? [left, right] : [right, left]; };`,
  normalize: (name: string, compare: CompareCode, getComparer: () => string) =>
    `const ${name} = (items) => { if (items.length > H.maximumSetSize()) H.deopt(); if (items.length > ${MAXIMUM_INSERTION_SORT}) { let ascending = 1; while (ascending < items.length && ${compare("items[ascending - 1]", "items[ascending]")} < 0) ascending++; if (ascending === items.length) return items; items.sort(${getComparer()}); let kept = 1; for (let index = 1; index < items.length; index++) { if (${compare("items[index - 1]", "items[index]")} !== 0) items[kept++] = items[index]; } items.length = kept; return items; } let size = 0; for (let index = 0; index < items.length; index++) { const item = items[index]; let position = size; let comparison = 1; for (; position > 0; position--) { comparison = ${compare("item", "items[position - 1]")}; if (comparison >= 0) break; } if (comparison === 0) continue; for (let moved = size; moved > position; moved--) items[moved] = items[moved - 1]; items[position] = item; size++; } items.length = size; return items; };`,
  sortImage: (name: string, compare: CompareCode, getComparer: () => string) =>
    `const ${name} = (set) => { let moves = 0; for (let index = 1; index < set.length; index++) { if (moves > set.length * ${MAXIMUM_MOVES_PER_ELEMENT}) return set.sort(${getComparer()}); const element = set[index]; let position = index; for (; position > 0 && ${compare("element", "set[position - 1]")} < 0; position--) set[position] = set[position - 1]; set[position] = element; moves += index - position; } return set; };`,
  sortMap: (name: string, compare: CompareCode) =>
    `const ${name} = (keys, values) => { if (keys.length > ${MAXIMUM_INSERTION_SORT}) { const order = keys.map((_value, index) => index).sort((left, right) => ${compare("keys[left]", "keys[right]")}); return [order.map((index) => keys[index]), order.map((index) => values[index])]; } const sorted = values.slice(); for (let index = 1; index < keys.length; index++) { const key = keys[index]; const value = sorted[index]; let position = index; for (; position > 0 && ${compare("key", "keys[position - 1]")} < 0; position--) { keys[position] = keys[position - 1]; sorted[position] = sorted[position - 1]; } keys[position] = key; sorted[position] = value; } return [keys, sorted]; };`,
  findKey: (name: string, compare: CompareCode) =>
    `const ${name} = (keys, key) => { ${getKeySearchCode(compare)} };`,
  findScannedKey: (name: string, compare: CompareCode) =>
    `const ${name} = (keys, key) => { if (keys.length <= ${MAXIMUM_SCANNED_KEYS}) return keys.indexOf(key); ${getKeySearchCode(compare)} };`,
  lookup: (name: string, compare: CompareCode) =>
    `const ${name}Find = (keys, key) => { ${getKeySearchCode(compare)} }; const ${name} = (map, key) => { const index = ${name}Find(map[0], key); if (index === -1) H.deopt(); return map[1][index]; };`,
  lookupScanned: (name: string, compare: CompareCode) =>
    `const ${name}Find = (keys, key) => { if (keys.length <= ${MAXIMUM_SCANNED_KEYS}) return keys.indexOf(key); ${getKeySearchCode(compare)} }; const ${name} = (map, key) => { const index = ${name}Find(map[0], key); if (index === -1) H.deopt(); return map[1][index]; };`,
  combine: (name: string, compare: CompareCode) =>
    `const ${name} = (left, right) => { const keys = []; const values = []; let leftIndex = 0; let rightIndex = 0; while (leftIndex < left[0].length || rightIndex < right[0].length) { const comparison = leftIndex === left[0].length ? 1 : rightIndex === right[0].length ? -1 : ${compare("left[0][leftIndex]", "right[0][rightIndex]")}; if (comparison <= 0) { keys.push(left[0][leftIndex]); values.push(left[1][leftIndex++]); if (comparison === 0) rightIndex++; } else { keys.push(right[0][rightIndex]); values.push(right[1][rightIndex++]); } } if (keys.length > H.maximumSetSize()) H.deopt(); return [keys, values]; };`,
};

type ComparerHelper = keyof typeof COMPARER_HELPERS;

// Each type gets its own functions that compare its values, so V8 sees one comparator at each call.
const KEY_HELPERS = new Set<ComparerHelper>([
  "sortMap",
  "findKey",
  "findScannedKey",
  "lookup",
  "lookupScanned",
  "combine",
]);

const getComparerHelperCode = (program: Program, type: Type, helper: ComparerHelper) => {
  const resolved = closeType(type);
  const names = program.comparers.helpers.get(helper) ?? new Map<Type, string>();
  const known = names.get(resolved);
  if (known) return known;
  if (KEY_HELPERS.has(helper)) rejectClashingKeys(resolved);
  const name = `${helper}${names.size}`;
  program.comparers.helpers.set(helper, names.set(resolved, name));
  program.comparers.functions.push(
    COMPARER_HELPERS[helper](
      name,
      (left, right) => getCompareCode(program, resolved, left, right),
      () => getComparerCode(program, resolved),
    ),
  );
  return name;
};

const expectRecord = (type: Type) => {
  const unresolved = resolveType(type);
  const kind = unresolved.kind;
  if (
    kind === "Var" ||
    kind === "Str" ||
    kind === "Empty" ||
    (unresolved.kind === "Int" && unresolved.isSequenceKey)
  ) {
    unify(type, { kind: "Rec", shapes: [], fields: new Map(), target: undefined });
  }
  const resolved = resolveType(type);
  if (resolved.kind === "Rec") return resolved;
  throw UNSUPPORTED;
};

const getBinding = (program: Program, prefix: UnreservedPrefix, code: string) => {
  if (/^[A-Za-z_$][\w$]*(\[\d+\])*$/.test(code))
    return { name: code, wrap: (body: string) => `(${body})` };
  const name = getName(program, prefix);
  return { name, wrap: (body: string) => `((${name}) => ${body})(${code})` };
};

const findClosing = (code: string, start: number) => {
  let depth = 1;
  let position = start;
  for (; depth > 0 && position < code.length; position++) {
    if (code[position] === "(") depth++;
    else if (code[position] === ")") depth--;
  }
  return position - 1;
};

const skipSameItems = (code: string, type: Type, parent: string, plains: Plains): string => {
  const resolved = resolveType(type);
  const match = /^((\(*)([a-z]\d+)\.every\()\(([a-z]\d+)\) => (?!\{)/.exec(code);
  if (match === null) return code;
  const end = findClosing(code, match[1].length);
  if (!/^\)*$/.test(code.slice(end + 1))) return code;
  const item = match[4];
  if (resolved.kind === "Seq") {
    const check = code.slice(match[0].length, end);
    if (!check.includes(`${item}[`)) return code;
    const items = match[3];
    const kept = `${item}k`;
    const every = `${items}.every((${item}, ${item}i) => ${item}i < ${kept} || (${check}))`;
    return `${match[2]}((${kept}) => ${kept} === ${items}.length || ${every})(H.countKept(${items}, ${parent}))${code.slice(end + 1)}`;
  }
  if (resolved.kind !== "Fn" || getFnPack(resolved, plains)) return code;
  const earlier = `${parent}[${item}i]`;
  const test = skipSameItems(code.slice(match[0].length, end), resolved.range, earlier, plains);
  return `${match[1]}(${item}, ${item}i) => ${item} === ${earlier} || (${test})${code.slice(end)}`;
};

const SINGLE_LOOP =
  /^(\s*for \(let (q\d+) = )(\d+)(, (e\d+) = \((v(\d+))\)\.length; \2 <= \5; \2\+\+\) \{ if \()/;

const skipFirstRows = (code: string): string => {
  const match = SINGLE_LOOP.exec(code);
  if (match === null) return code;
  const end = findClosing(code, match[0].length);
  if (code.slice(end).trim() !== ") return false; } return true;") return code;
  const test = code.slice(match[0].length, end);
  const start = match[1];
  const first = match[3];
  const rest = match[4];
  const variable = match[6];
  const index = match[7];
  const row = `(${variable})[(${match[2]}) - ${first}]`;
  const rowCount = test.split(row).length - 1;
  const isNested = test.split(`${row} ?? H.deopt()))[`).length - 1 === rowCount;
  if (first !== "1" || rowCount === 0 || !isNested || /\bV\d/.test(test)) return code;
  if (rowCount !== countMatches(test, /\bv\d/g)) return code;
  const shared = `(parent === undefined ? 0 : H.countShared(state[${index}], parent[${index}]))`;
  return `${start}${shared} + ${first}${rest}${code.slice(match[0].length)}`;
};

const skipSameRows = (code: string): string => {
  const match = /^\s*((?:for \(let q\d+ = [^;()]*; [^;()]*; [^;()]*\) )+)\{ if \(/.exec(code);
  if (match === null) return skipFirstRows(code);
  const end = findClosing(code, match[0].length);
  if (code.slice(end).trim() !== ") return false; } return true;") return code;
  const test = code.slice(match[0].length, end);
  const row = /\(v(\d+)\)\[\((q\d+)\) - (\d+)\]/.exec(test);
  if (row === null || /\bV\d/.test(test) || /\bv\d/.test(match[1])) return code;
  if (test.split(row[0]).length - 1 !== countMatches(test, /\bv\d/g)) return code;
  const headers = match[1].split(/(?=for \()/);
  const outer = headers.findIndex((header) => header.startsWith(`for (let ${row[2]} `));
  if (outer === -1 || (outer === headers.length - 1 && !test.includes("for ("))) return code;
  const place = `[${row[1]}][${row[2]} - ${row[3]}]`;
  headers[outer] += `if (parent === undefined || state${place} !== parent${place}) `;
  return `${headers.join("")}${code.slice(match[0].length - "{ if (".length)}`;
};

const unwrapIife = (expression: string): string | undefined => {
  if (!expression.startsWith("(() => {") || !expression.endsWith("})()")) return undefined;
  let depth = 0;
  let inString: string | undefined;
  for (let position = 7; position < expression.length - 3; position++) {
    const character = expression[position];
    if (inString !== undefined) {
      if (character === "\\") position++;
      else if (character === inString) inString = undefined;
      continue;
    }
    if (character === '"' || character === "'" || character === "`") {
      inString = character;
    } else if (character === "{") {
      depth++;
    } else if (character === "}") {
      depth--;
      if (depth === 0) {
        return position === expression.length - 4 ? expression.slice(8, -4) : undefined;
      }
    }
  }
  return undefined;
};

const countMatches = (code: string, pattern: RegExp) => code.match(pattern)?.length ?? 0;

// Bun allocates a closure and its scope for each call of an IIFE in a function too large for it to inline.
const getConstantStatement = (name: string, code: string) => {
  const body = unwrapIife(code);
  const returned =
    body === undefined || /=>|["'`]/.test(body) ? null : /^(.*)\breturn\b(.*);\s*$/s.exec(body);
  return returned === null ||
    /\breturn\b/.test(returned[1]) ||
    countMatches(returned[1], /\{/g) !== countMatches(returned[1], /\}/g)
    ? `const ${name} = ${code};`
    : `let ${name}; { ${returned[1]} ${name} = ${returned[2]}; }`;
};

const getFieldCountCode = (program: Program, type: Type, code: string) => {
  const record = expectRecord(type);
  if (record.shapes.length === 1) return `((${code}), ${record.shapes[0].length})`;
  const counts = Int32Array.from(record.shapes, (shape) => shape.length);
  return `D[${program.indexes.push(counts) - 1}][(${code})[0]]`;
};

const isWordField = (type: Type) => {
  const kind = resolveType(type).kind;
  return kind === "Int" || kind === "Str" || kind === "Bool";
};

const getColumnCode = (program: Program, record: RecType, field: string, id: RecordId) => {
  const type = getFieldType(record, field);
  if (!isWordField(type)) return undefined;
  const offset = record.shapes.length > 1 ? 1 : 0;
  const positions = record.shapes.map((shape) =>
    shape.includes(field) ? shape.indexOf(field) + offset : -1,
  );
  const column = program.plains.recPoolList[id.pool].getColumn(positions, 0);
  const code = `RP[${id.pool}].getField(${column}, ${id.id})`;
  return resolveType(type).kind === "Bool" ? `(${code} === 1)` : code;
};

const getFieldIndexCode = (program: Program, type: Type, field: string, code: string) => {
  const record = resolveType(type);
  if (record.kind !== "Rec" || record.shapes.length === 0) throw UNSUPPORTED;
  if (record.shapes.length === 1) return String(record.shapes[0].indexOf(field));
  const positions = Int32Array.from(record.shapes, (shape) =>
    shape.includes(field) ? shape.indexOf(field) + 1 : -1,
  );
  const known = program.indexes.findIndex(
    (index) =>
      index.length === positions.length &&
      index.every((position, shape) => position === positions[shape]),
  );
  return `D[${known === -1 ? program.indexes.push(positions) - 1 : known}][${code}[0]]`;
};

const getKeys = (program: Program, type: FnType) =>
  type.domain.map((element) => toPlain(element, type.key, program.plains));

const hasSeveralForms = (type: Type): boolean => {
  const resolved = resolveType(type);
  if (resolved.kind === "Tup")
    return resolved.isNullable || resolved.elements.some(hasSeveralForms);
  return resolved.kind === "Opt" || (resolved.kind === "Seq" && hasSeveralForms(resolved.element));
};

const getColumnIndex = (program: Program, code: string, least: number) => {
  const read = /^RP\[(\d+)\]\.getField\((\d+), (\w+)\)$/.exec(code);
  if (read === null) return undefined;
  const pool = program.plains.recPoolList[Number(read[1])];
  const column = pool.getColumn(pool.columns[Number(read[2])].positions, least);
  return `RP[${read[1]}].getField(${column}, ${read[3]})`;
};

const getIndexCode = (program: Program, type: FnType, code: string) => {
  rejectClashingKeys(type.key);
  const keys = getKeys(program, type);
  const isArithmetic = !hasSeveralForms(type.key);
  const isMixed = resolveType(type.key).kind === "Mix";
  if (isArithmetic && !isMixed && keys.every((key) => typeof key === "number")) {
    const least = Math.min(...keys);
    if (keys.every((key, index) => key === least + index)) {
      return getColumnIndex(program, code, least) ?? `(${code}) - ${least}`;
    }
  }
  const rows = keys.map((key) => (Array.isArray(key) ? key : [key]));
  const isBoxed = rows.every((row) => row.length === rows[0].length && row.every(Number.isInteger));
  const columns = rows[0].map((_value, column) => {
    const values = rows.map((row) => Number(row[column]));
    return { low: Math.min(...values), size: Math.max(...values) - Math.min(...values) + 1 };
  });
  const strides = columns.map((_value, column) =>
    columns.slice(column + 1).reduce((product, next) => product * next.size, 1),
  );
  if (!isArithmetic || !isBoxed || strides[0] * columns[0].size > MAXIMUM_BITMAP) {
    const lookup = new Map<number, KeyPosition[]>();
    for (let position = 0; position < keys.length; position++) {
      const key = keys[position];

      const hash = hashPlain(key);
      lookup.set(hash, [...(lookup.get(hash) ?? []), { key, position }]);
    }
    return `H.position(L[${program.lookups.push(lookup) - 1}], ${code})`;
  }
  const index = new Int32Array(strides[0] * columns[0].size).fill(-1);
  for (let position = 0; position < rows.length; position++) {
    const row = rows[position];

    index[
      row.reduce<number>(
        (sum, item, column) => sum + (Number(item) - columns[column].low) * strides[column],
        0,
      )
    ] = position;
  }
  const isOrdered = Array.isArray(keys[0]) && index.every((place, position) => place === position);
  const table = isOrdered ? "" : `D[${program.indexes.push(index) - 1}]`;
  if (!Array.isArray(keys[0])) return `H.index(${table}, (${code}) - ${columns[0].low})`;
  const key = getBinding(program, "k", code);
  const isInBox = columns.map(
    (column, position) =>
      `${key.name}[${position}] >= ${column.low} && ${key.name}[${position}] < ${column.low + column.size}`,
  );
  const offset = columns.map(
    (column, position) => `(${key.name}[${position}] - ${column.low}) * ${strides[position]}`,
  );
  const sum = offset.join(" + ");
  return key.wrap(
    `${key.name}.length === ${columns.length} && ${isInBox.join(" && ")} ? ${isOrdered ? sum : `${table}[${sum}]`} : -1`,
  );
};

// TLC orders strings by when it creates them, so compiling creates none.
const evaluateConstant = (program: Program, expression: Expression, scope: TierScope) => {
  const rankedCount = getRankedCount();
  try {
    const value = evaluate(
      expression,
      getContext(
        program.environment,
        undefined,
        undefined,
        [...scope].reduce<Scope | undefined>(
          (bound, entry) =>
            entry[1].kind === "Code" && entry[1].constant !== undefined
              ? bindValue(bound, entry[0], entry[1].constant)
              : bound,
          undefined,
        ),
      ),
    );
    if (getRankedCount() > rankedCount) throw UNSUPPORTED;
    return value;
  } finally {
    truncateStringOrder(rankedCount);
  }
};

const isConstantExpression = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  bound: ReadonlySet<string> = new Set(),
) => {
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "Prime" || inner.kind === "Unchanged" || inner.kind === "ExceptAt") {
      return false;
    }
    if (inner.kind === "Identifier" && bound.has(inner.name)) return true;
    if (inner.kind === "Apply" && bound.has(inner.operator)) return false;
    if (inner.kind === "Identifier" || inner.kind === "Apply") {
      const name = inner.kind === "Identifier" ? inner.name : inner.operator;
      const binding = scope.get(name);
      if (binding) {
        return (
          inner.kind === "Identifier" && binding.kind === "Code" && binding.constant !== undefined
        );
      }
      if (inner.resolution?.kind === "Local") return false;
      const global = findGlobalName(name, program.environment);
      if (global?.kind === "Variable") return false;
      if (global?.kind === "Definition") {
        if (!isConstantLevel(global.definition, program.environment)) return false;
      }
      if (global === undefined && program.environment.builtins.get(name)?.isStateLevel) {
        return false;
      }
    }
    if (
      inner.kind === "Forall" ||
      inner.kind === "Exists" ||
      inner.kind === "FunctionConstruction" ||
      inner.kind === "SetMap" ||
      inner.kind === "SetFilter" ||
      inner.kind === "Choose" ||
      inner.kind === "Let" ||
      inner.kind === "Lambda"
    ) {
      return false;
    }
    return getChildren(inner).every(visit);
  };
  return visit(expression);
};

const FOLDED_OPERATORS = ["\\cup", "\\cap", "\\"];

const SIZED_SET_KINDS = new Set([
  "Set",
  "Interval",
  "Subset",
  "FunctionSet",
  "RecordSet",
  "ProductSet",
]);

const hasOperatorCall = (program: Program, expression: Expression): boolean =>
  (expression.kind === "Apply" &&
    expression.args.length > 0 &&
    getBuiltin(expression.operator, program.environment) === undefined) ||
  getChildren(expression).some((child) => hasOperatorCall(program, child));

const isCheapConstant = (
  program: Program,
  expression: Expression,
  frame: Frame,
  bound?: ReadonlySet<string>,
) =>
  isConstantExpression(program, expression, frame.scope, bound) &&
  !hasOperatorCall(program, expression);

const getCheapSize = (program: Program, set: Expression, frame: Frame) => {
  if (!isCheapConstant(program, set, frame)) return Infinity;
  const value = evaluateConstant(program, set, frame.scope);
  return typeof value === "object" && SIZED_SET_KINDS.has(value.kind) ? getSize(value) : Infinity;
};

const isFoldedKind = (program: Program, expression: Expression, frame: Frame) =>
  expression.kind === "FunctionConstruction" ||
  expression.kind === "SetMap" ||
  expression.kind === "SetFilter" ||
  (expression.kind === "SetEnumeration" && expression.elements.length > 1) ||
  (expression.kind === "Apply" &&
    expression.args.length === 2 &&
    FOLDED_OPERATORS.some((operator) => isBuiltin(program, frame, expression.operator, operator)));

// Folding evaluates at compile time what TLC evaluates only when a state reaches it, so it takes only work bounded by small constant sets.
const isCheapFold = (program: Program, expression: Expression, frame: Frame) => {
  if (expression.kind === "SetEnumeration") {
    return expression.elements.every((element) => isCheapConstant(program, element, frame));
  }
  if (expression.kind === "Apply") {
    return expression.args.every(
      (operand) => getCheapSize(program, operand, frame) <= MAXIMUM_TABLE,
    );
  }
  if (
    expression.kind !== "FunctionConstruction" &&
    expression.kind !== "SetMap" &&
    expression.kind !== "SetFilter"
  ) {
    return false;
  }
  const bounds = expression.kind === "SetFilter" ? [expression.bound] : expression.bounds;
  let size = 1;
  for (const bound of bounds) size *= getCheapSize(program, bound.set, frame);
  const body =
    expression.kind === "SetFilter"
      ? expression.predicate
      : expression.kind === "SetMap"
        ? expression.expression
        : expression.body;
  return (
    size <= MAXIMUM_TABLE && isCheapConstant(program, body, frame, new Set(getBoundNames(bounds)))
  );
};

const foldConstant = (program: Program, expression: Expression, frame: Frame) => {
  if (
    isExpressionImpure([expression], program.environment, "reevaluated") ||
    isExpressionImpure([expression], program.environment, "replayed")
  ) {
    return undefined;
  }
  try {
    if (!isCheapFold(program, expression, frame)) return undefined;
    const value = evaluateConstant(program, expression, frame.scope);
    return isTableValue(value) ? compileConstant(program, value) : undefined;
  } catch (error) {
    if (error instanceof TlaError || error === UNSUPPORTED) return undefined;
    throw error;
  }
};

interface Frame {
  scope: TierScope;
  primed: (string | undefined)[];
  variables: string[];
  isNext: boolean;
  isLevelKnown?: boolean;
  isCompiledTwice?: boolean;
  isEnumerated?: boolean;
  // TLC's operators of an INSTANCE read the substitutions that their caller in the instance bound.
  substitutions?: ReadonlyMap<Expression, Binding>;
  stateFunctions?: StateFunctionBindings[];
  isInit?: boolean;
  loop?: Loop;
}

interface Loop {
  outer: ReadonlySet<Binding>;
  names: LazyDefinition[];
  parent: Loop | undefined;
  isAction: boolean;
}

interface SetLoop {
  element: Type;
  header: (name: string) => string;
  /** Lists the elements in one array that changes, for code that keeps none of them. */
  reusedHeader?: (name: string) => string;
  /** Tests the elements during the loop, for code that visits all of them and does nothing else. */
  fusedHeader?: (name: string) => string | undefined;
  /** Whether it gives its elements once each, in the order of the set. */
  isSorted?: boolean;
  isBounded: boolean;
  /** Gives the bit of an element in the set's mask. */
  getBitCode?: (name: string) => string | undefined;
  domain?: Value;
  getSizeCode?: () => string;
  getSetCode?: () => string | undefined;
  /** Gives the header of a loop over the elements that have one value in a field. */
  select?: (name: string, test: FieldTest) => string | undefined;
  /** Gives the words of a set of numbered records. */
  getWords?: () => RecordSetWords | undefined;
}

interface RecordSetWords {
  pool: number;
  /** The words, or an array of them. */
  code: string;
  isMask: boolean;
}

interface FieldTest {
  field: string;
  value: Value;
  expression: Expression;
}

interface NamedSetLoop extends SetLoop {
  name: string;
  selection?: Selection;
}

interface StateFunctionBindings {
  variables: string[];
  names: LazyDefinition[];
  bindings: Map<Definition, Compiled>;
}

const getVariableCodes = (program: Program) =>
  program.variableTypes.map((_value, index) => `v${index}`);

const getVariableRead = (program: Program, index: number, code: string): Compiled => {
  const type = getVariableType(program, index);
  const getPool = () =>
    code === UNASSIGNED_CODE ? undefined : getWidePoolIndex(type, program.plains);
  return {
    type,
    emit: () => {
      const pool = getPool();
      if (pool === undefined) return code;
      return /^v\d+$/.test(code) ? code.replace("v", "V") : `RP[${pool}].expand(${code})`;
    },
    emitWords: () => (getPool() === undefined ? undefined : code),
  };
};

const getStoredCode = (program: Program, index: number, value: Compiled) => {
  const words = value.emitWords?.();
  if (words !== undefined) return words;
  const pool = getWidePoolIndex(getVariableType(program, index), program.plains);
  return pool === undefined ? value.emit() : `RP[${pool}].pack(${value.emit()})`;
};

const getSameVariableCode = (program: Program, index: number, left: string, right: string) => {
  const type = getVariableType(program, index);
  return getWidePoolIndex(type, program.plains) === undefined
    ? getSameCode(program, type, left, right)
    : `H.sameScalars(${left}, ${right})`;
};

const getVariableType = (program: Program, index: number) =>
  index < program.variableTypes.length
    ? program.variableTypes[index]
    : program.enabledTypes[index - program.variableTypes.length];

const getEnabledPrimed = (program: Program) =>
  [...program.variableTypes, ...program.enabledTypes].map(() => undefined);

const UNASSIGNED_CODE = "H.deopt()";

const getNextFrame = (frame: Frame): Frame => ({
  scope: frame.scope,
  primed: frame.primed.map(() => undefined),
  variables: frame.primed.map((code) => code ?? UNASSIGNED_CODE),
  isNext: true,
  isCompiledTwice: frame.isCompiledTwice,
  stateFunctions: frame.stateFunctions,
});

const withBinding = (scope: TierScope, name: string, binding: Binding): TierScope =>
  new Map(scope).set(name, binding);

const getLazyCode = (name: string) => `(${name} ??= ${name}f())`;

const mayWriteTemporary = (code: string) => /\bt\b|(?<![.\w$])[\w$]+\(|[)\]]\(/.test(code);

interface LazyDefinition {
  name: string;
  value: Compiled;
  isInline?: boolean;
}

const getDeclarations = (definitions: LazyDefinition[]) =>
  definitions
    .map((item) =>
      item.isInline
        ? `let ${item.name};`
        : `let ${item.name}; const ${item.name}f = () => ${item.value.emit()};`,
    )
    .join(" ");

const getDeclarationHeader = (program: Program, definitions: LazyDefinition[]) => {
  if (definitions.length === 0) return "";
  const pass = getName(program, "o");
  return `for (let ${definitions
    .map((item) =>
      item.isInline ? item.name : `${item.name}, ${item.name}f = () => ${item.value.emit()}`,
    )
    .join(", ")}, ${pass} = true; ${pass}; ${pass} = false) `;
};

const isBuiltin = (program: Program, frame: Frame, operator: string, name: string) =>
  getBuiltinName(operator, program.environment) === name && !frame.scope.has(operator);

const bindCode = (scope: TierScope, name: string, type: Type, code: string, domain?: Value) =>
  withBinding(scope, name, {
    kind: "Code",
    compiled: { type, emit: () => code, isInfallible: () => true },
    source: undefined,
    domain,
  });

const bindDefinition = (
  scope: TierScope,
  definition: OperatorDefinition,
  value: Compiled,
  name: string,
  frame: Frame,
) =>
  withBinding(scope, definition.name, {
    kind: "Code",
    compiled: { type: value.type, emit: () => getLazyCode(name) },
    source: frame.isNext ? undefined : { kind: "Operator", definition, scope },
  });

const compileRecursion = (
  program: Program,
  definition: OperatorDefinition,
  scope: TierScope,
  frame: Frame,
  mode: RecursionMode,
): Compiled => {
  const known = program.recursions[mode].get(definition);
  const isNested = known !== undefined && program.inlining.includes(definition);
  const isPassed = isNested
    ? known.isPassed
    : definition.params.map((param, index) => {
        const named = getNamedFunction(program, param.name, scope);
        return (
          named !== undefined &&
          isLazyFunction(program, named) &&
          isPassedOn(program, definition, index)
        );
      });
  const params = definition.params.filter((_param, index) => !isPassed[index]);
  const args = params.map((param) => {
    const binding = scope.get(param.name);
    if (binding?.kind === "Code") return binding.compiled;
    if (binding?.kind === "Operator" && binding.definition.params.length === 0)
      return (
        binding.value ??
        compileValue(program, binding.definition.body, { ...frame, scope: binding.scope })
      );
    throw UNSUPPORTED;
  });
  const getCall = (name: string) =>
    `${name}(${args.map((argument) => argument.emit()).join(", ")})`;
  if (isNested) {
    for (let index = 0; index < args.length; index++) {
      const argument = args[index];
      unify(known.params[index], argument.type);
    }
    return {
      type: known.result,
      emit: () => {
        known.declare?.();
        return getCall(known.name);
      },
    };
  }
  const isHoisted =
    !isPassed.includes(true) &&
    [...scope.keys()].every((name) => definition.params.some((param) => param.name === name)) &&
    frame.substitutions === undefined &&
    isConstantLevel(definition, program.environment) &&
    program.inlining.every(
      (inlined) =>
        program.recursions.value.get(inlined)?.isHoisted !== false &&
        program.recursions.ways.get(inlined)?.isHoisted !== false,
    );
  const shared = program.hoisted[mode].get(definition);
  if (
    isHoisted &&
    shared &&
    !isImpureDefinition(definition, program.environment) &&
    isIntOrBool(shared.recursion.result) &&
    args.every(
      (argument, index) =>
        isIntOrBool(argument.type) &&
        resolveType(shared.recursion.params[index]).kind === resolveType(argument.type).kind,
    )
  ) {
    return {
      type: shared.recursion.result,
      emit: () => {
        shared.declare();
        return getCall(shared.recursion.name);
      },
    };
  }
  const recursion: Recursion = {
    name: getName(program, "r"),
    params: args.map((argument) => argument.type),
    result: createVar(),
    isPassed,
    isHoisted,
    declare: undefined,
  };
  program.recursions[mode].set(definition, recursion);
  program.recursions[mode === "ways" ? "value" : "ways"].delete(definition);
  const names = args.map(() => getName(program, "p"));
  const bodyScope = params.reduce(
    (inner, param, index) => bindCode(inner, param.name, recursion.params[index], names[index]),
    scope,
  );
  const bodyFrame = { ...frame, scope: bodyScope, loop: isHoisted ? undefined : frame.loop };
  if (mode === "ways") unify(recursion.result, createInt());
  const body = inline(program, definition, () =>
    mode === "ways"
      ? getCount(compileWays(program, definition.body, bodyFrame))
      : expectType(compileValue(program, definition.body, bodyFrame), recursion.result),
  );
  if (!isHoisted) {
    return {
      type: recursion.result,
      emit: () =>
        `((${recursion.name}) => ((${recursion.name} = (${names.join(", ")}) => (${body.emit()})), ${getCall(recursion.name)}))()`,
    };
  }
  let isDeclared = false;
  const declare = () => {
    if (isDeclared) return;
    isDeclared = true;
    const code = `const ${recursion.name} = (${names.join(", ")}) => (${body.emit()});`;
    program.comparers.functions.push(code);
    program.operators.push({ name: recursion.name, code });
  };
  recursion.declare = declare;
  program.hoisted[mode].set(definition, { recursion, declare });
  return {
    type: recursion.result,
    emit: () => {
      declare();
      return getCall(recursion.name);
    },
  };
};

const isIntOrBool = (type: Type) => {
  const kind = resolveType(type).kind;
  return kind === "Int" || kind === "Bool";
};

const isLazyFunction = (program: Program, definition: Definition) => {
  if (isConstantLevel(definition, program.environment)) return false;
  if (definition.kind === "Function") {
    return !definition.isSelfReferential && definition.bounds.length === 1;
  }
  const body = definition.body;
  return (
    definition.params.length === 0 &&
    body.kind === "FunctionConstruction" &&
    !isRecursiveConstruction(body) &&
    body.bounds.length === 1
  );
};

const isPassedOn = (program: Program, definition: OperatorDefinition, index: number) => {
  const name = definition.params[index].name;
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "Identifier") return inner.name !== name;
    if (
      inner.kind === "FunctionApplication" &&
      inner.function.kind === "Identifier" &&
      inner.function.name === name
    ) {
      return inner.args.every(visit);
    }
    if (
      inner.kind === "Apply" &&
      (inner.operator === definition.name ||
        resolveDefinition(program, inner.operator) === definition)
    ) {
      const passed = inner.args[index];
      return (
        passed?.kind === "Identifier" &&
        passed.name === name &&
        inner.args.every((argument, position) => position === index || visit(argument))
      );
    }
    return getChildren(inner).every(visit);
  };
  return visit(definition.body);
};

const inline = <Result>(program: Program, definition: Definition, compile: () => Result) => {
  const isInnerRecursive =
    definition.isRecursive || (definition.kind === "Function" && definition.isSelfReferential);
  if (isInnerRecursive && program.inlining.includes(definition)) throw UNSUPPORTED;
  program.inlineCount++;
  if (program.inlineCount > MAXIMUM_INLINES) throw UNSUPPORTED;
  program.inlining.push(definition);
  const result = compile();
  program.inlining.pop();
  return result;
};

const isBranching = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  visited = new Set<Definition>(),
): boolean => {
  const visit = (inner: Expression): boolean => {
    const name =
      inner.kind === "Identifier"
        ? inner.name
        : inner.kind === "Apply"
          ? inner.operator
          : undefined;
    const binding = name === undefined ? undefined : scope.get(name);
    if (binding?.kind === "Operator" && !visited.has(binding.definition)) {
      visited.add(binding.definition);
      if (isBranching(program, binding.definition.body, binding.scope, visited)) return true;
    }
    return getChildren(inner).some(visit);
  };
  return hasBranches(expression, program.environment, new Set()) || visit(expression);
};

const isAction = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  visited = new Set<Definition>(),
): boolean => {
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "Prime" || inner.kind === "Unchanged" || inner.kind === "Enabled")
      return true;
    const name =
      inner.kind === "Identifier"
        ? inner.name
        : inner.kind === "Apply"
          ? inner.operator
          : undefined;
    const binding = name === undefined ? undefined : scope.get(name);
    if (binding?.kind === "Operator" && !visited.has(binding.definition)) {
      visited.add(binding.definition);
      if (isAction(program, binding.definition.body, binding.scope, visited)) return true;
    }
    const definition =
      name === undefined || binding || isLocallyResolved(inner)
        ? undefined
        : getDefinition(name, program.environment);
    if (definition && !visited.has(definition)) {
      visited.add(definition);
      if (isAction(program, definition.body, new Map(), visited)) return true;
    }
    return getChildren(inner).some(visit);
  };
  return visit(expression);
};

const isCurrentScoped = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  visited = new Set<Definition>(),
): boolean => {
  const visit = (inner: Expression): boolean => {
    const name =
      inner.kind === "Identifier"
        ? inner.name
        : inner.kind === "Apply"
          ? inner.operator
          : undefined;
    const binding = name === undefined ? undefined : scope.get(name);
    if (binding?.kind === "Operator" && !visited.has(binding.definition)) {
      visited.add(binding.definition);
      if (!isCurrentScoped(program, binding.definition.body, binding.scope, visited)) return false;
    }
    if (
      binding?.kind === "Code" &&
      binding.constant === undefined &&
      (binding.source === undefined ||
        isAction(program, binding.source.definition.body, binding.source.scope))
    ) {
      return false;
    }
    return getChildren(inner).every(visit);
  };
  return visit(expression);
};

const getLeadingParams = (program: Program, definition: OperatorDefinition, scope: TierScope) => {
  const params = definition.params.map((param) => param.name);
  const reads: string[] = [];
  const isStrict = (operator: string) =>
    !scope.has(operator) &&
    !params.includes(operator) &&
    !resolveDefinition(program, operator) &&
    !program.environment.substitutions.has(operator) &&
    STRICT_OPERATORS.has(getBuiltinName(operator, program.environment));
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "Number" || inner.kind === "String") return true;
    if (inner.kind === "Identifier") {
      const position = params.indexOf(inner.name);
      if (reads.includes(inner.name)) return true;
      if (position < 0 || position < params.indexOf(reads.at(-1) ?? "")) return false;
      reads.push(inner.name);
      return true;
    }
    if (inner.kind === "If") visit(inner.condition);
    if (inner.kind === "Apply" && isStrict(inner.operator)) inner.args.every(visit);
    return false;
  };
  visit(definition.body);
  return reads;
};

const bindArguments = (
  program: Program,
  definition: OperatorDefinition,
  args: Expression[],
  frame: Frame,
  names?: LazyDefinition[],
  eager?: { names: LazyDefinition[]; params: string[] },
): TierScope => {
  let nextLeading = 0;
  return definition.params.reduce<TierScope>((scope, param, index) => {
    const innerArgument = args[index];
    if (param.arity > 0)
      return withBinding(
        scope,
        param.name,
        getOperatorArgument(program, innerArgument, frame, param.arity),
      );
    const source: OperatorBinding = {
      kind: "Operator",
      definition: {
        kind: "Operator",
        name: param.name,
        params: [],
        body: innerArgument,
        isLocal: true,
        isRecursive: false,
        location: innerArgument.location,
      },
      scope: frame.scope,
    };
    const isByName =
      isBranching(program, innerArgument, frame.scope) ||
      hasUnassignedPrime(program, innerArgument, frame);
    if (isByName && (!names || frame.isNext || isAction(program, innerArgument, frame.scope))) {
      return withBinding(scope, param.name, source);
    }
    const value = compileValue(program, innerArgument, frame);
    const current = frame.isNext ? undefined : source;
    const isName = isNameOrLiteral(innerArgument);
    const isLeading = eager?.params[nextLeading] === param.name;
    if (isLeading) {
      nextLeading = isByName || (isName && !isInfallible(value)) ? Infinity : nextLeading + 1;
    }
    if (!names || (!isByName && isName)) {
      return withBinding(scope, param.name, { kind: "Code", compiled: value, source: current });
    }
    // TLC evaluates an argument where the body uses it, and keeps its value, as for a LET.
    const name = getName(program, "l");
    if (eager && isLeading && !isByName) {
      eager.names.push({ name, value });
      const compiled = { type: value.type, emit: () => name };
      return withBinding(scope, param.name, { kind: "Code", compiled, source: current });
    }
    names.push({ name, value });
    const compiled = { type: value.type, emit: () => getLazyCode(name) };
    return withBinding(
      scope,
      param.name,
      isByName ? { ...source, value: compiled } : { kind: "Code", compiled, source: current },
    );
  }, new Map());
};

// TLC applies an operator argument by name, in the scope of the caller.
const getOperatorArgument = (
  program: Program,
  argument: Expression,
  frame: Frame,
  arity: number,
): OperatorBinding => {
  if (argument.kind === "OperatorReference") {
    const names = Array.from({ length: arity }, (_value, index) => getArgumentName(index));
    return {
      kind: "Operator",
      definition: {
        kind: "Operator",
        name: argument.operator,
        params: names.map((name) => ({ name, arity: 0 })),
        body: {
          kind: "Apply",
          operator: argument.operator,
          args: names.map((name) => ({ kind: "Identifier", name, location: argument.location })),
          location: argument.location,
        },
        isLocal: true,
        isRecursive: false,
        location: argument.location,
      },
      scope: new Map(),
    };
  }
  if (argument.kind === "Lambda") {
    return {
      kind: "Operator",
      definition: {
        kind: "Operator",
        name: "LAMBDA",
        params: argument.params.map((name) => ({ name, arity: 0 })),
        body: argument.body,
        isLocal: true,
        isRecursive: false,
        location: argument.location,
      },
      scope: frame.scope,
    };
  }
  if (argument.kind !== "Identifier") throw UNSUPPORTED;
  const binding = frame.scope.get(argument.name);
  if (binding?.kind === "Operator") return binding;
  const definition = binding ? undefined : resolveDefinition(program, argument.name);
  if (definition) return { kind: "Operator", definition, scope: new Map() };
  throw UNSUPPORTED;
};

const resolveDefinition = (program: Program, name: string) => {
  if (program.environment.constants.has(name)) return undefined;
  const definition = getDefinition(name, program.environment);
  return definition?.kind === "Operator" ? definition : undefined;
};

const getExpansion = (
  program: Program,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
  names?: LazyDefinition[],
  eager?: LazyDefinition[],
) => {
  const binding = frame.scope.get(expression.operator);
  if (binding?.kind === "Code") throw UNSUPPORTED;
  const getEager = (definition: OperatorDefinition, scope: TierScope) =>
    eager && !definition.isRecursive
      ? { names: eager, params: getLeadingParams(program, definition, scope) }
      : undefined;
  const getNames = (definition: OperatorDefinition) =>
    eager && definition.isRecursive ? undefined : names;
  if (binding) {
    const definition = binding.definition;
    const scope = new Map([
      ...binding.scope,
      ...bindArguments(
        program,
        definition,
        expression.args,
        frame,
        getNames(definition),
        getEager(definition, binding.scope),
      ),
    ]);
    return { definition, scope };
  }
  const definition = resolveDefinition(program, expression.operator);
  if (definition)
    return {
      definition,
      scope: bindArguments(
        program,
        definition,
        expression.args,
        frame,
        getNames(definition),
        getEager(definition, new Map()),
      ),
    };
  if (
    program.environment.definitions.has(expression.operator) &&
    !program.environment.substitutions.has(expression.operator)
  )
    throw UNSUPPORTED;
  return undefined;
};

const compileIdentifier = (program: Program, name: string, frame: Frame): Compiled => {
  const code = frame.scope.get(name);
  const next = code?.kind === "Code" ? code.next : undefined;
  if (
    next &&
    frame.isNext &&
    frame.variables.every((variable, index) => variable === next.variables[index])
  ) {
    return next.compiled;
  }
  if (code?.kind === "Code" && frame.isNext && code.function?.isNext === false) throw UNSUPPORTED;
  const binding = code?.kind === "Code" && frame.isNext ? (code.source ?? code) : code;
  if (binding?.kind === "Code") return binding.compiled;
  if (binding?.kind === "Operator") {
    if (binding.definition.params.length > 0) throw UNSUPPORTED;
    if (binding.value && !frame.isNext) return binding.value;
    return inline(program, binding.definition, () =>
      compileValue(program, binding.definition.body, { ...frame, scope: binding.scope }),
    );
  }
  const global = findGlobalName(name, program.environment);
  if (global?.kind === "Variable") {
    return {
      ...getVariableRead(program, global.index, frame.variables[global.index]),
      isInfallible: () => frame.variables[global.index] !== UNASSIGNED_CODE,
    };
  }
  if (global?.kind === "Value") return compileConstant(program, global.value);
  if (global?.kind === "Definition") {
    const definition = global.definition;
    const startup = getStartupValue(definition, program.environment);
    if (definition.kind === "Function") {
      if (startup !== undefined && getFunctionClass(startup) !== "lambda") {
        return compileConstant(program, startup);
      }
      return inline(program, definition, () =>
        compileValue(
          program,
          {
            kind: "FunctionConstruction",
            bounds: definition.bounds,
            body: definition.body,
            location: definition.location,
            definition,
          },
          { ...frame, scope: new Map() },
        ),
      );
    }
    if (definition.params.length > 0) throw UNSUPPORTED;
    if (
      isConstantLevel(definition, program.environment) &&
      (startup !== undefined || !program.environment.theorems.has(name))
    ) {
      const value = startup ?? evaluateConstant(program, definition.body, new Map());
      if (!isSettledValue(value) && isImpureDefinition(definition, program.environment)) {
        throw UNSUPPORTED;
      }
      return compileConstant(program, value);
    }
    const shared =
      frame.isEnumerated || frame.isCompiledTwice
        ? undefined
        : frame.stateFunctions?.find((candidate) =>
            candidate.variables.every((variable, index) => variable === frame.variables[index]),
          );
    if (
      shared &&
      definition.kind === "Operator" &&
      !definition.isRecursive &&
      getDefinitionLevel(definition, program.environment) === VARIABLE_LEVEL &&
      !isImpureDefinition(definition, program.environment)
    ) {
      const bound = shared.bindings.get(definition);
      if (bound) return bound;
      const value = inline(program, definition, () =>
        compileValue(program, definition.body, { ...frame, scope: new Map(), loop: undefined }),
      );
      const innerName = getName(program, "l");
      shared.names.push({ name: innerName, value });
      const compiled = { type: value.type, emit: () => getLazyCode(innerName) };
      shared.bindings.set(definition, compiled);
      return compiled;
    }
    return inline(program, definition, () =>
      compileValue(program, definition.body, { ...frame, scope: new Map() }),
    );
  }
  throw UNSUPPORTED;
};

const expectBool = (compiled: Compiled): Compiled => {
  unify(compiled.type, createBool());
  return {
    type: compiled.type,
    emit: () =>
      resolveType(compiled.type).kind === "Opt" ? `H.bool(${compiled.emit()})` : compiled.emit(),
    isInfallible: () => resolveType(compiled.type).kind !== "Opt" && isInfallible(compiled),
  };
};

const expectInt = (compiled: Compiled): Compiled => {
  unify(compiled.type, createInt());
  return {
    type: compiled.type,
    emit: () =>
      resolveType(compiled.type).kind === "Mix" ? `H.int(${compiled.emit()})` : compiled.emit(),
  };
};

const expectType = (compiled: Compiled, type: Type) => {
  unify(compiled.type, type);
  return compiled;
};

const binary = (
  left: Compiled,
  right: Compiled,
  type: Type,
  format: (left: string, right: string) => string,
): Compiled => ({ type, emit: () => format(left.emit(), right.emit()) });

const withWords = (
  program: Program,
  method: "withRecord" | "withoutRecord",
  set: Compiled,
  item: Compiled,
  format: (set: string) => string,
): Compiled => {
  const emitWords = () => {
    const words = set.emitWords?.();
    if (words === undefined) return undefined;
    return `RP[${getWidePoolIndex(set.type, program.plains)}].${method}(${words}, ${item.emit()})`;
  };
  return {
    type: set.type,
    emit: () => {
      const words = emitWords();
      if (words === undefined) return format(set.emit());
      return `RP[${getWidePoolIndex(set.type, program.plains)}].expand(${words})`;
    },
    emitWords,
  };
};

const getCombinedWords = (
  program: Program,
  helper: ComparerHelper,
  left: Compiled,
  right: Compiled,
) => {
  const pool = getWidePoolIndex(left.type, program.plains);
  if (pool === undefined || helper === "intersect") return undefined;
  const words = left.emitWords?.();
  if (helper === "difference") {
    return words && `RP[${pool}].withoutRecords(${words}, ${right.emit()})`;
  }
  if (words !== undefined) return `RP[${pool}].withRecords(${words}, ${right.emit()})`;
  const others = right.emitWords?.();
  return others && `RP[${pool}].withRecords(${others}, ${left.emit()})`;
};

const getSetElement = (compiled: Compiled) => {
  const element: Type = createVar();
  unify(compiled.type, { kind: "Set", element });
  return element;
};

const getConstantBound = (program: Program, elements: Value[], isBounded = true): SetLoop => {
  const element: Type = createVar();
  for (const inner of elements) unify(element, getValueType(inner, program.plains));
  const getCode = once(() =>
    addConstant(
      program,
      elements.map((inner) => toPlain(inner, element, program.plains)),
    ),
  );
  return {
    element,
    header: (name) => getIndexedLoop(program, name, getCode()),
    isBounded,
    getSetCode: () => undefined,
  };
};

// TLC's SubsetValue#elements enumerates the subsets in normalized order.
const getSubsetsCode = (program: Program, base: Compiled) =>
  isRecMask(base.type, program.plains)
    ? `RP[${getRecPoolIndex(base.type, program.plains)}].subsetMasks(${base.emit()})`
    : isStrMask(base.type, program.plains)
      ? `H.subsetStrMasks(R, RI, ${base.emit()})`
      : `H.${isIntMask(base.type, program.plains) ? "subsetMasks" : "subsets"}(${base.emit()})`;

const getSubsetBound = (program: Program, base: Compiled): SetLoop => {
  getSetElement(base);
  return {
    element: base.type,
    header: (name) => {
      const isMasked = isMask(base.type, program.plains);
      const items = getName(program, "a");
      const count = getName(program, "u");
      const all = getName(program, "m");
      const size = getName(program, "k");
      const selection = getName(program, "s");
      const last = getName(program, "l");
      return `for (let ${items} = ${isMasked ? getMaskBitIdsCode(base.type, program.plains, base.emit()) : base.emit()}, ${count} = H.selectionCount(${items}), ${all} = (1 << ${count}) - 1, ${size} = 0, ${selection} = 0, ${last} = 0, ${name}; ${size} <= ${count} && ((${name} = H.${isMasked ? "subsetMask" : "subsetOf"}(${items}, ${selection})), true); ${selection} === ${last} ? (${size}++, ${last} = (1 << ${size}) - 1, ${selection} = ${last} << (${count} - ${size})) : (${selection} = H.nextSelection(${selection}, ${all})))`;
    },
    isBounded: false,
  };
};

const compileInitialBound = (
  program: Program,
  setExpression: Expression,
  frame: Frame,
  isFiltered = false,
): SetLoop => {
  if (
    setExpression.kind === "FunctionSet" &&
    isConstantExpression(program, setExpression.domain, frame.scope)
  ) {
    const keys = getElements(evaluateConstant(program, setExpression.domain, frame.scope));
    if (keys.length === 0) throw UNSUPPORTED;
    const range = compileValue(program, setExpression.range, frame);
    const element = getSetElement(range);
    const type = isSequenceKeys(keys)
      ? ({ kind: "Seq", element } satisfies SeqType)
      : createFnType(keys, element, program.plains);
    return getFunctionSetBound(program, range, type, () => `1, ${keys.length}`);
  }
  if (setExpression.kind === "SetFilter" && setExpression.bound.pattern.kind === "Name") {
    const base = compileInitialBound(program, setExpression.bound.set, frame, true);
    const element = getName(program, "q");
    const predicate = expectBool(
      compileValue(program, setExpression.predicate, {
        ...frame,
        scope: bindCode(frame.scope, setExpression.bound.pattern.name, base.element, element),
      }),
    );
    const pass = getName(program, "o");
    return {
      element: base.element,
      header: (name) =>
        `${base.header(element)} if (${predicate.emit()}) for (let ${name} = ${element}, ${pass} = true; ${pass}; ${pass} = false)`,
      isBounded: base.isBounded,
    };
  }
  if (
    setExpression.kind === "Apply" &&
    isBuiltin(program, frame, setExpression.operator, "SUBSET")
  ) {
    const base = setExpression.args[0];
    return getSubsetBound(
      program,
      isConstantExpression(program, base, frame.scope)
        ? compileConstant(program, evaluateConstant(program, base, frame.scope))
        : compileValue(program, base, frame),
    );
  }
  if (!isConstantExpression(program, setExpression, frame.scope)) {
    return compileBound(program, setExpression, frame);
  }
  const value = evaluateConstant(program, setExpression, frame.scope);
  if (
    typeof value !== "object" ||
    value.kind === "Set" ||
    value.kind === "Interval" ||
    !isEnumerable(value)
  ) {
    return compileBound(program, setExpression, frame);
  }
  const isStreamed = isUnenumeratedSet(value) && value.isCached !== true;
  if (isStreamed && isCartesianProduct(value) && getSize(value) > MAXIMUM_CONSTANT_SET) {
    return getStreamedBound(program, value);
  }
  const union = isStreamed && value.kind === "Union" ? getUnionBound(program, value) : undefined;
  if (union) return union;
  const definition = isStreamed ? getConstantDefinition(program, setExpression, frame) : undefined;
  if (definition) {
    return inline(program, definition.definition, () =>
      compileInitialBound(
        program,
        definition.definition.body,
        { ...frame, scope: definition.scope },
        isFiltered,
      ),
    );
  }
  if (isFiltered) throw UNSUPPORTED;
  if (getStreamedSize(value) > getMaximumListedValues()) throw DEOPT;
  return getConstantBound(program, getStreamedElements(value), false);
};

const getUnionBound = (program: Program, union: UnionValue): SetLoop | undefined => {
  const sets =
    typeof union.base === "object" && union.base.kind === "Set" ? union.base.elements : [];
  const first = sets[0];
  if (
    typeof first !== "object" ||
    first.kind !== "FunctionSet" ||
    typeof first.range !== "object" ||
    (first.range.kind !== "Set" && first.range.kind !== "Interval")
  ) {
    return undefined;
  }
  const lengths: number[] = [];
  for (const set of sets) {
    if (
      typeof set !== "object" ||
      set.kind !== "FunctionSet" ||
      !isSameValue(set.range, first.range) ||
      typeof set.domain !== "object" ||
      set.domain.kind !== "Interval" ||
      (set.domain.low !== 1 && set.domain.high >= set.domain.low)
    ) {
      return undefined;
    }
    lengths.push(Math.max(0, set.domain.high - set.domain.low + 1));
  }
  const range = toFiniteSet(first.range).elements;
  const element: Type = createVar();
  for (const inner of range) unify(element, getValueType(inner, program.plains));
  const getRange = once(() =>
    addConstant(
      program,
      range.map((inner) => toPlain(inner, element, program.plains)),
    ),
  );
  const getLengths = once(() => addConstant(program, lengths));
  return {
    element: { kind: "Seq", element } satisfies SeqType,
    header: (name) => {
      const length = getName(program, "n");
      return `${getIndexedLoop(program, length, getLengths())} ${getSequenceLoop(program, name, getRange(), `1, ${length}`)}`;
    },
    isBounded: false,
  };
};

const getConstantDefinition = (program: Program, expression: Expression, frame: Frame) => {
  if (expression.kind === "Apply") return getExpansion(program, expression, frame);
  if (expression.kind !== "Identifier" || frame.scope.has(expression.name)) return undefined;
  const definition = resolveDefinition(program, expression.name);
  return definition?.params.length === 0 ? { definition, scope: new Map() } : undefined;
};

const getFunctionSetBound = (
  program: Program,
  range: Compiled,
  type: SeqType | FnType,
  getLimits: () => string,
): SetLoop => {
  const getRangeCode = () =>
    isMask(range.type, program.plains)
      ? getMaskElementsCode(range.type, program.plains, range.emit())
      : range.emit();
  const isListed = !getMap(type) && getFnPack(type, program.plains) === undefined;
  return {
    element: type,
    reusedHeader: isListed
      ? (name: string) => {
          const items = getName(program, "a");
          const positions = getName(program, "p");
          return `for (let ${items} = ${getRangeCode()}, ${positions} = H.odometer(${items}, ${getLimits()}), ${name} = H.pickFirst(${items}, ${positions}); ${positions} !== undefined; ${positions} = H.advanceItems(${positions}, ${items}, ${name}))`;
        }
      : undefined,
    header: (name: string) => {
      const elements = getRangeCode();
      const map = getMap(type);
      if (map && type.kind === "Fn") throw UNSUPPORTED;
      if (!map) {
        const pack = getFnPack(type, program.plains);
        if (pack !== undefined) {
          const items = getName(program, "a");
          const positions = getName(program, "p");
          return `for (let ${items} = ${elements}, ${positions} = H.odometer(${items}, ${getLimits()}), ${name}; ${positions} !== undefined && ((${name} = H.packPick(${items}, ${positions}, ${pack.bits}, ${pack.mask}, ${pack.isBool})), true); ${positions} = H.advance(${positions}, ${items}.length))`;
        }
        return getSequenceLoop(program, name, elements, getLimits());
      }
      const functions = isMapKeyMask(map.keys, program.plains) ? "functionsMask" : "functions";
      return getIndexedLoop(program, name, `H.${functions}(${elements}, ${getLimits()})`);
    },
    isBounded: true,
    isSorted: isListed && type.kind === "Seq" && resolveType(type.element).kind === "Int",
    getSizeCode: () => `H.countFunctions(${getRangeCode()}, ${getLimits()})`,
  };
};

const getSequenceLoop = (program: Program, name: string, elements: string, limits: string) => {
  const items = getName(program, "a");
  const positions = getName(program, "p");
  return `for (let ${items} = ${elements}, ${positions} = H.odometer(${items}, ${limits}), ${name}; ${positions} !== undefined && ((${name} = H.pick(${items}, ${positions})), true); ${positions} = H.advance(${positions}, ${items}.length))`;
};

const getRecordCode = (program: Program, type: Type, names: string[], items: string[]) => {
  const record = resolveType(type);
  if (record.kind === "Rec") {
    const tag = record.shapes.length > 1 ? [getShapeIndex(record, names)] : [];
    return `[${[...tag, ...items].join(", ")}]`;
  }
  if (record.kind !== "Fn") throw UNSUPPORTED;
  const fields = new Map<Value, string>(names.map((name, index) => [name, items[index]]));
  const values = record.domain.flatMap((key) => fields.get(key) ?? []);
  const pack = getFnPack(record, program.plains);
  if (pack === undefined) return `[${values.join(", ")}]`;
  return values.reduce(
    (packed, value, index) =>
      pack.isBool
        ? `H.packSetBool(${packed}, ${index}, ${value}, ${pack.len})`
        : `H.packSet(${packed}, ${index}, ${value}, ${pack.len}, ${pack.bits}, ${pack.mask})`,
    "0",
  );
};

const getRecordHeader = (
  program: Program,
  element: Type,
  fieldNames: string[],
  loops: NamedSetLoop[],
  name: string,
) => {
  const record = getRecordCode(
    program,
    element,
    fieldNames,
    loops.map((loop) => loop.name),
  );
  const nested = fieldNames
    .toSorted((left, right) => compareValues(left, right))
    .map((field) => loops[fieldNames.indexOf(field)]);
  return getNestedHeader(program, nested, name, record);
};

const getNestedHeader = (
  program: Program,
  loops: NamedSetLoop[],
  name: string,
  element: string,
) => {
  const pass = getName(program, "o");
  return `${loops.map((loop) => loop.header(loop.name)).join(" ")} for (let ${name} = ${element}, ${pass} = true; ${pass}; ${pass} = false)`;
};

const getIntervalBound = (program: Program, interval: IntervalValue): SetLoop => {
  const end = interval.low + getIntervalSize(interval.low, interval.high);
  return {
    element: createInt(),
    header: (name) => {
      if (interval.low < end) program.intRanges.set(name, [interval.low, end - 1]);
      return `for (let ${name} = ${interval.low}; ${name} < ${end}; ${name}++)`;
    },
    isBounded: end - interval.low <= getMaximumSetSize(),
    domain: interval,
  };
};

const getStreamedBound = (program: Program, value: Value): SetLoop => {
  if (typeof value !== "object") throw UNSUPPORTED;
  if (value.kind === "Interval") return getIntervalBound(program, value);
  if (getSize(value) <= MAXIMUM_CONSTANT_SET) {
    return getConstantBound(program, getStreamedElements(value), false);
  }
  if (value.kind === "Subset") return getSubsetBound(program, compileConstant(program, value.base));
  if (value.kind === "ProductSet") {
    const loops = value.factors.map((factor) => ({
      name: getName(program, "q"),
      ...getStreamedBound(program, factor),
    }));
    const element = createSequenceType(
      program,
      loops.map((loop) => loop.element),
    );
    return {
      element,
      header: (name) =>
        getNestedHeader(
          program,
          loops,
          name,
          writeSequence(program, element, `[${loops.map((loop) => loop.name).join(", ")}]`),
        ),
      isBounded: false,
    };
  }
  if (value.kind !== "RecordSet") throw UNSUPPORTED;
  const fields = value.names
    .map((name, index) => ({ name, set: value.sets[index] }))
    .sort((left, right) => (left.name < right.name ? -1 : 1));
  const fieldNames = fields.map((field) => field.name);
  const loops = fields.map((field) => ({
    name: getName(program, "q"),
    ...getStreamedBound(program, field.set),
  }));
  const element = createRecord(
    fieldNames,
    loops.map((loop) => loop.element),
  );
  return {
    element,
    header: (name) => getRecordHeader(program, element, fieldNames, loops, name),
    isBounded: false,
  };
};

const createSequenceType = (program: Program, types: Type[]): Type => {
  if (program.plains.isTupled && types.length > 0) return createTupleType(types);
  const element: Type = createVar();
  unifyElements(types, element);
  return { kind: "Seq", element };
};

const compileBound = (program: Program, setExpression: Expression, frame: Frame): SetLoop => {
  if (
    !(program.isRunOnce && setExpression.kind === "FunctionSet") &&
    isConstantExpression(program, setExpression, frame.scope)
  ) {
    const value = evaluateConstant(program, setExpression, frame.scope);
    if (typeof value === "object" && value.kind === "Interval") {
      return getIntervalBound(program, value);
    }
    if (
      typeof value === "object" &&
      value.kind === "Subset" &&
      getSize(value) > MAXIMUM_CONSTANT_SET
    ) {
      return getSubsetBound(program, compileConstant(program, value.base));
    }
    const isStreamedOnce =
      program.isRunOnce &&
      typeof value === "object" &&
      value.kind === "FilteredSet" &&
      getSize(value.base) > MAXIMUM_CONSTANT_SET;
    if (!isStreamedOnce) {
      if (getSize(value) > MAXIMUM_CONSTANT_SET || hasStreamedDuplicates(value)) throw UNSUPPORTED;
      return { ...getConstantBound(program, getElements(value)), domain: value };
    }
  }
  const table =
    setExpression.kind === "Apply" ? compileTable(program, setExpression, frame) : undefined;
  if (table) return getSetBound(program, table, true);
  const names: LazyDefinition[] = [];
  const expansion =
    setExpression.kind === "Apply" ? getExpansion(program, setExpression, frame, names) : undefined;
  if (expansion) {
    const loop = inline(program, expansion.definition, () =>
      compileBound(program, expansion.definition.body, { ...frame, scope: expansion.scope }),
    );
    return names.length === 0
      ? loop
      : {
          ...loop,
          header: (name) => `${getDeclarationHeader(program, names)}${loop.header(name)}`,
          getSetCode: undefined,
        };
  }
  // TLC enumerates a set of records with its fields in TLC's order of names, the last one varying fastest.
  if (setExpression.kind === "RecordSet") {
    const fields = [...setExpression.fields].sort((left, right) =>
      left.name < right.name ? -1 : 1,
    );
    const fieldNames = fields.map((field) => field.name);
    const loops = fields.map((field) => ({
      name: getName(program, "q"),
      ...compileBound(program, field.value, frame),
    }));
    const element = createRecord(
      fieldNames,
      loops.map((loop) => loop.element),
    );
    return {
      element,
      header: (name) => {
        const counted = getName(program, "o");
        const sizes = loops.map((loop) => {
          if (loop.domain !== undefined) return String(getSize(loop.domain));
          if (loop.getSizeCode) return loop.getSizeCode();
          const count = getName(program, "j");
          return `(() => { let ${count} = 0; ${loop.header(getName(program, "e"))} ${count}++; return ${count}; })()`;
        });
        // TLC's Tool#contexts builds a set of records with toSetEnum, which fails past -maxSetSize before any record is tried.
        return `for (let ${counted} = ${sizes.join(" * ")} <= ${getMaximumSetSize()} || H.deopt(); ${counted}; ${counted} = false) ${getRecordHeader(program, element, fieldNames, loops, name)}`;
      },
      isBounded: false,
    };
  }
  if (setExpression.kind === "Apply" && isBuiltin(program, frame, setExpression.operator, "..")) {
    const [low, high] = setExpression.args.map((argument) =>
      expectInt(compileValue(program, argument, frame)),
    );
    return {
      element: createInt(),
      header: (name) => {
        const end = getName(program, "e");
        return `for (let ${name} = ${low.emit()}, ${end} = ${name} + H.intervalSize(${name}, ${high.emit()}); ${name} < ${end}; ${name}++)`;
      },
      isBounded: false,
      getSetCode: () =>
        isInfallible(low) && isInfallible(high) ? undefined : `${low.emit()}, ${high.emit()}`,
    };
  }
  if (
    setExpression.kind === "Apply" &&
    isBuiltin(program, frame, setExpression.operator, "SUBSET")
  ) {
    return getSubsetBound(program, compileInvariantValue(program, setExpression.args[0], frame));
  }
  const isInterval =
    setExpression.kind === "FunctionSet" &&
    setExpression.domain.kind === "Apply" &&
    isBuiltin(program, frame, setExpression.domain.operator, "..");
  if (
    setExpression.kind === "FunctionSet" &&
    !isInterval &&
    program.plains.isSparse &&
    !isConstantExpression(program, setExpression.domain, frame.scope)
  ) {
    const keys = compileValue(program, setExpression.domain, frame);
    const range = compileValue(program, setExpression.range, frame);
    const map = createMap();
    unify(map.keys, keys.type);
    unify(map.values.element, getSetElement(range));
    return {
      element: map,
      header: (name) => {
        isMapKeyMask(map.keys, program.plains);
        const elements = isMask(range.type, program.plains)
          ? getMaskElementsCode(range.type, program.plains, range.emit())
          : range.emit();
        return getIndexedLoop(program, name, `H.functionsOn(${elements}, ${keys.emit()})`);
      },
      isBounded: true,
    };
  }
  if (
    setExpression.kind === "FunctionSet" &&
    (isInterval || !isConstantExpression(program, setExpression.domain, frame.scope))
  ) {
    const domain = setExpression.domain;
    const getLimits = (): (() => string) => {
      if (isInterval && domain.kind === "Apply") {
        const [low, high] = domain.args.map((argument) =>
          expectInt(compileValue(program, argument, frame)),
        );
        return () => `${low.emit()}, ${high.emit()}`;
      }
      const set = compileValue(program, domain, frame);
      unify(getSetElement(set), createInt());
      return () =>
        `1, H.intervalEnd(${isMask(set.type, program.plains) ? `H.bits(${set.emit()})` : set.emit()})`;
    };
    const limits = getLimits();
    const range = compileValue(program, setExpression.range, frame);
    return getFunctionSetBound(
      program,
      range,
      { kind: "Seq", element: getSetElement(range) },
      limits,
    );
  }
  if (setExpression.kind === "Apply" && setExpression.operator === "DOMAIN") {
    const target = compileValue(program, setExpression.args[0], frame);
    const keys = compileKeys(target);
    if (keys) return getSetBound(program, keys, false);
    const type = resolveType(target.type);
    if (type.kind === "Var") {
      guessFunction(program, type);
      return compileBound(program, setExpression, frame);
    }
    if (type.kind !== "Seq" && type.kind !== "Fn") throw UNSUPPORTED;
    return {
      element: type.kind === "Seq" ? createInt(true) : type.key,
      header: (name) => {
        const resolved = resolveType(type);
        if (resolved.kind === "Map") {
          return getSetHeader(
            program,
            { type: resolved.keys, emit: () => `(${target.emit()})[0]` },
            name,
          );
        }
        if (resolved.kind === "Fn") {
          return getIndexedLoop(
            program,
            name,
            `(${target.emit()}, ${addConstant(program, getKeys(program, resolved))})`,
          );
        }
        const end = getName(program, "e");
        return `for (let ${name} = 1, ${end} = (${target.emit()}).length; ${name} <= ${end}; ${name}++)`;
      },
      isBounded: false,
    };
  }
  return getSetBound(program, compileInvariantValue(program, setExpression, frame), true);
};

const compileInvariantValue = (
  program: Program,
  expression: Expression,
  frame: Frame,
): Compiled => {
  const target = getInvariantLoop(program, expression, frame);
  if (!target) return compileValue(program, expression, frame);
  const value = compileValue(program, expression, {
    ...frame,
    scope: getByNameScope(frame.scope, target.outer, new Map()),
    loop: target.parent,
  });
  const name = getName(program, "l");
  target.names.push({ name, value });
  return {
    type: value.type,
    emit: () => getLazyCode(name),
    isInfallible: () => isInfallible(value),
  };
};

const isNameOrLiteral = (expression: Expression) =>
  expression.kind === "Identifier" || expression.kind === "Number" || expression.kind === "String";

const getInvariantLoop = (program: Program, expression: Expression, frame: Frame) => {
  if (
    expression.kind === "FunctionApplication" ||
    expression.kind === "FieldAccess" ||
    (expression.kind === "Identifier" && frame.scope.get(expression.name)?.kind !== "Operator") ||
    frame.isEnumerated ||
    frame.isInit ||
    frame.isNext ||
    frame.isCompiledTwice ||
    (frame.substitutions?.size ?? 0) > 0
  ) {
    return undefined;
  }
  let target: Loop | undefined;
  for (let loop = frame.loop; loop; loop = loop.parent) {
    if (
      (loop.isAction && !isEnumerating(program, expression, frame.scope)) ||
      !isLoopInvariant(program, expression, frame.scope, loop, new Set())
    ) {
      break;
    }
    target = loop;
  }
  return target;
};

const ENUMERATING_KINDS = new Set<Expression["kind"]>([
  "Forall",
  "Exists",
  "Choose",
  "SetFilter",
  "SetMap",
  "FunctionConstruction",
  "FunctionSet",
  "RecordSet",
  "Product",
]);

const isEnumerating = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  visited = new Set<Definition>(),
): boolean => {
  const visit = (inner: Expression): boolean => {
    if (ENUMERATING_KINDS.has(inner.kind)) return true;
    const name = getReferencedName(inner);
    const binding = name === undefined ? undefined : scope.get(name);
    if (binding?.kind === "Operator" && !visited.has(binding.definition)) {
      visited.add(binding.definition);
      if (isEnumerating(program, binding.definition.body, binding.scope, visited)) return true;
    }
    const definition =
      name === undefined ||
      binding ||
      isLocallyResolved(inner) ||
      getBuiltin(name, program.environment) !== undefined
        ? undefined
        : getDefinition(name, program.environment);
    if (definition && !visited.has(definition)) {
      visited.add(definition);
      if (isEnumerating(program, definition.body, new Map(), visited)) return true;
    }
    return getChildren(inner).some(visit);
  };
  return visit(expression);
};

const isLoopInvariant = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  loop: Loop,
  visited: Set<Binding>,
): boolean => {
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "ExceptAt" || inner.kind === "Subexpression" || inner.kind === "Selection") {
      return false;
    }
    const name = getReferencedName(inner);
    const binding = name === undefined ? undefined : scope.get(name);
    if (
      binding &&
      !visited.has(binding) &&
      (binding.kind === "Operator" || (!loop.outer.has(binding) && binding.constant === undefined))
    ) {
      visited.add(binding);
      const source = binding.kind === "Operator" ? binding : binding.source;
      if (
        !source ||
        (binding.kind === "Code" && loop.isAction && !isNameOrLiteral(source.definition.body)) ||
        !isLoopInvariant(program, source.definition.body, source.scope, loop, visited)
      ) {
        return false;
      }
    }
    return getChildren(inner).every(visit);
  };
  return (
    visit(expression) &&
    !isExpressionImpure([expression], program.environment, "reevaluated") &&
    !isAction(program, expression, scope)
  );
};

const getByNameScope = (
  scope: TierScope,
  outer: ReadonlySet<Binding>,
  converted: Map<TierScope, TierScope>,
): TierScope => {
  const known = converted.get(scope);
  if (known) return known;
  const result = new Map<string, Binding>();
  converted.set(scope, result);
  for (const [name, binding] of scope) {
    const source = binding.kind === "Operator" ? binding : binding.source;
    result.set(
      name,
      outer.has(binding) || !source || (binding.kind === "Code" && binding.constant !== undefined)
        ? binding
        : {
            kind: "Operator",
            definition: source.definition,
            scope: getByNameScope(source.scope, outer, converted),
          },
    );
  }
  return result;
};

const getIndexedLoop = (program: Program, name: string, array: string) => {
  program.recordIds.delete(name);
  const match = /^K\[(\d+)\]$/.exec(array);
  if (match !== null) {
    const constant = program.constants[Number(match[1])];
    if (Array.isArray(constant) && constant.length > 0) {
      const first = constant[0];
      if (typeof first === "number" && Number.isInteger(first)) {
        let isContiguous = true;
        for (let offset = 1; offset < constant.length; offset++) {
          if (constant[offset] !== first + offset) {
            isContiguous = false;
            break;
          }
        }
        if (isContiguous) {
          const last = first + constant.length - 1;
          program.intRanges.set(name, [first, last]);
          return `for (let ${name} = ${first}; ${name} <= ${last}; ${name}++)`;
        }
      }
    }
  }
  const index = getName(program, "i");
  const items = getName(program, "a");
  return `for (let ${index} = 0, ${items} = ${array}, ${name}; ${index} < ${items}.length && ((${name} = ${items}[${index}]), true); ${index}++)`;
};

// TLC's ValueVec fails as it adds the element past -maxSetSize, before it drops any duplicates.
const getBoundedPush = (result: string, element: string) =>
  `${result}.length === ${getMaximumSetSize()} ? H.deopt() : ${result}.push(${element})`;

const isOnlyRead = (code: string, name: string) => {
  const mentions = code.split(new RegExp(`\\b${name}\\b`));
  return mentions.every(
    (rest, index) =>
      index === 0 || (mentions[index - 1].endsWith("(") && /^\)(?:\[|\.length\b)/.test(rest)),
  );
};

const getFilterParts = (
  bounds: ReturnType<typeof compileBounds>,
  predicate: Compiled,
  isFused: boolean,
) => {
  const loop = bounds.loops[0];
  if (loop.reusedHeader === undefined) {
    const headers = bounds.getHeaders(false, isFused);
    return { isReused: false, headers, test: predicate.emit() };
  }
  const test = predicate.emit();
  const isReused = isOnlyRead(test, loop.name);
  return { isReused, headers: bounds.getHeaders(isReused, isFused), test };
};

const getFilterCode = (
  bounds: ReturnType<typeof compileBounds>,
  result: string,
  predicate: Compiled,
  stop: string,
) => {
  const loop = bounds.loops[0];
  const parts = getFilterParts(bounds, predicate, stop === "");
  const element = parts.isReused ? `${loop.name}.slice()` : loop.name;
  const push = loop.isBounded ? `${result}.push(${element})` : getBoundedPush(result, element);
  return `(() => { const ${result} = []; ${parts.headers} { if (${parts.test}) ${push};${stop} } return ${result}; })()`;
};

const getFilterSizeCode = (
  bounds: ReturnType<typeof compileBounds>,
  result: string,
  predicate: Compiled,
  stop: string,
) => {
  const loop = bounds.loops[0];
  const parts = getFilterParts(bounds, predicate, stop === "");
  const limit = loop.isBounded ? "" : `if (${result} === ${getMaximumSetSize()}) H.deopt(); `;
  return `(() => { let ${result} = 0; ${parts.headers} { if (${parts.test}) { ${limit}${result}++; }${stop} } return ${result}; })()`;
};

const getSizeCode = (set: Compiled) => set.emitSize?.() ?? `(${set.emit()}).length`;

const getIdName = (record: string) => `${record}_id`;

const getSetHeader = (program: Program, set: Compiled, name: string) => {
  if (!isMask(set.type, program.plains)) return getIndexedLoop(program, name, set.emit());
  const mask = getName(program, "m");
  if (isRecMask(set.type, program.plains)) {
    const poolIndex = getRecPoolIndex(set.type, program.plains);
    const pool = `RP[${poolIndex}]`;
    const id = getIdName(name);
    program.recordIds.set(name, { pool: poolIndex, id });
    return `for (let ${mask} = ${set.emit()}, ${id}, ${name}; ${mask} !== 0 && ((${id} = ${pool}.getFirstId(${mask})), (${name} = ${pool}.records[${id}]), true); ${mask} ^= 1 << ${id})`;
  }
  if (isStrMask(set.type, program.plains)) {
    return `for (let ${mask} = H.rankMask(R, ${set.emit()}), ${name}; ${mask} !== 0 && ((${name} = RI[31 - Math.clz32(${mask} & -${mask})]), true); ${mask} &= ${mask} - 1)`;
  }
  return `for (let ${mask} = ${set.emit()}, ${name} = 0; ${mask} !== 0; ${mask} >>>= 1, ${name}++) if ((${mask} & 1) !== 0)`;
};

const getSelectedHeader = (program: Program, set: Compiled, name: string, ids: string) => {
  const pool = getWidePoolIndex(set.type, program.plains);
  if (pool === undefined) throw UNSUPPORTED;
  const index = getName(program, "i");
  const items = getName(program, "a");
  const id = getIdName(name);
  program.recordIds.set(name, { pool, id });
  return `for (let ${index} = 0, ${items} = ${ids}, ${id}, ${name}; ${index} < ${items}.length && ((${id} = ${items}[${index}]), (${name} = RP[${pool}].records[${id}]), true); ${index}++)`;
};

const dropUnusedRecords = (code: string) => {
  const counts = new Map<string, number>();
  for (const match of code.matchAll(/\bq\d+\b/g)) {
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  for (const match of code.matchAll(/, (q\d+); [^;]*, \(\1 = RP\[\d+\]\.records\[q\d+_id\]\)/g)) {
    counts.set(match[1], (counts.get(match[1]) ?? 0) - 2);
  }
  return code.replace(
    /, (q\d+)(; [^;]*), \(\1 = RP\[\d+\]\.records\[q\d+_id\]\)/g,
    (header, name: string, test: string) => (counts.get(name) === 0 ? test : header),
  );
};

const getSetBound = (program: Program, set: Compiled, isBounded: boolean): SetLoop => ({
  element: getSetElement(set),
  header: (name: string) => getSetHeader(program, set, name),
  getBitCode: (name: string) =>
    isMask(set.type, program.plains) && isRecMask(set.type, program.plains)
      ? `1 << ${getIdName(name)}`
      : undefined,
  fusedHeader: set.emitLoop,
  isBounded,
  getSetCode: () => (isInfallible(set) ? undefined : set.emit()),
  getWords: () => {
    if (isMask(set.type, program.plains)) {
      if (!isRecMask(set.type, program.plains)) return undefined;
      return { pool: getRecPoolIndex(set.type, program.plains), code: set.emit(), isMask: true };
    }
    const pool = getWidePoolIndex(set.type, program.plains);
    const code = pool === undefined ? undefined : set.emitWords?.();
    return pool === undefined || code === undefined ? undefined : { pool, code, isMask: false };
  },
  select: (name, test) => {
    const ids = getSelectionCode(program, set, test);
    return ids === undefined ? undefined : getSelectedHeader(program, set, name, ids);
  },
});

const getSelectionCode = (program: Program, set: Compiled, test: FieldTest) => {
  const words = set.emitWords?.();
  const pool = getWidePoolIndex(set.type, program.plains);
  if (words === undefined || pool === undefined) return undefined;
  const element = closeType(getSetElement(set));
  if (element.kind !== "Rec") return undefined;
  const offset = element.shapes.length > 1 ? 1 : 0;
  const positions = element.shapes.map((shape) => shape.indexOf(test.field));
  if (positions.includes(-1)) return undefined;
  const type = closeType(getFieldType(element, test.field));
  const isComparable =
    (type.kind === "Int" && typeof test.value === "number") ||
    (type.kind === "Bool" && typeof test.value === "boolean") ||
    (type.kind === "Str" && typeof test.value === "string");
  if (!isComparable) return undefined;
  const filter = program.plains.recPoolList[pool].getFilter(
    positions.map((position) => position + offset),
    toPlain(test.value, type, program.plains),
  );
  return /^v\d+$/.test(words)
    ? `${words.replace("v", "V")}_${filter}`
    : `RP[${pool}].selectIds(${words}, ${filter})`;
};

const getFieldTest = (
  program: Program,
  bounds: Bound[],
  predicate: Expression,
  frame: Frame,
): FieldTest | undefined => {
  const pattern = bounds[0].pattern;
  if (bounds.length !== 1 || pattern.kind !== "Name") return undefined;
  let test = predicate;
  while (test.kind === "And") test = test.operands[0];
  if (test.kind !== "Apply" || !isBuiltin(program, frame, test.operator, "=")) return undefined;
  const read = test.args[0];
  const isRead =
    read.kind === "FieldAccess" &&
    read.record.kind === "Identifier" &&
    read.record.name === pattern.name;
  if (!isRead || !isConstantExpression(program, test.args[1], frame.scope)) return undefined;
  return {
    field: read.field,
    value: evaluateConstant(program, test.args[1], frame.scope),
    expression: test,
  };
};

// TLC evaluates every bound before it enumerates the first, so one after an empty set can still fail.
const getInnerSetsHeader = (program: Program, inner: readonly SetLoop[]) => {
  const codes = inner.flatMap((loop) => {
    if (loop.domain !== undefined) return [];
    const code = loop.getSetCode
      ? loop.getSetCode()
      : `(() => { ${loop.header(getName(program, "q"))} return; })()`;
    return code === undefined ? [] : [code];
  });
  if (codes.length === 0) return "";
  const pass = getName(program, "o");
  return `for (let ${pass} = (${codes.join(", ")}, true); ${pass}; ${pass} = false) `;
};

const compileKeys = (target: Compiled): Compiled | undefined => {
  const map = expectMap(target.type);
  return map && { type: map.keys, emit: () => `(${target.emit()})[0]` };
};

const isCollectedSet = (
  expression: Expression,
  environment: Environment,
  seen = new Set<Definition>(),
): boolean => {
  switch (expression.kind) {
    case "SetMap":
    case "SetEnumeration":
      return true;
    case "Let":
    case "Label":
      return isCollectedSet(expression.body, environment, seen);
    case "If":
      return (
        isCollectedSet(expression.consequent, environment, seen) &&
        isCollectedSet(expression.alternative, environment, seen)
      );
    case "Case":
      return (
        expression.arms.every((arm) => isCollectedSet(arm.body, environment, seen)) &&
        (expression.other === undefined || isCollectedSet(expression.other, environment, seen))
      );
    case "Identifier":
    case "Apply": {
      if (isLocallyResolved(expression)) return false;
      const global = findGlobalName(
        expression.kind === "Identifier" ? expression.name : expression.operator,
        environment,
      );
      if (global?.kind !== "Definition" || global.definition.kind !== "Operator") return false;
      if (seen.has(global.definition)) return false;
      seen.add(global.definition);
      return isCollectedSet(global.definition.body, environment, seen);
    }
    default:
      return false;
  }
};

const isStreamedFirst = (
  expression: Expression,
  environment: Environment,
  seen = new Set<Definition>(),
): boolean => {
  switch (expression.kind) {
    case "And":
      return (
        expression.operands.length > 0 && isStreamedFirst(expression.operands[0], environment, seen)
      );
    case "Or":
      return expression.operands.some((operand) => isStreamedFirst(operand, environment, seen));
    case "Exists":
    case "Label":
      return isStreamedFirst(expression.body, environment, seen);
    case "Identifier":
    case "Apply": {
      const set =
        expression.kind === "Apply" && expression.operator === "\\in"
          ? expression.args[1]
          : undefined;
      const target = expression.kind === "Apply" ? expression.args[0] : undefined;
      if (
        set !== undefined &&
        target?.kind === "Prime" &&
        target.expression.kind === "Identifier" &&
        environment.variableIndex.has(target.expression.name)
      ) {
        const isStateful = (node: Expression): boolean =>
          (node.kind === "Identifier" && environment.variableIndex.has(node.name)) ||
          getChildren(node).some(isStateful);
        return (
          isStateful(set) &&
          !isCollectedSet(set, environment) &&
          isExpressionImpure([set], environment, "streamed")
        );
      }
      const name = expression.kind === "Identifier" ? expression.name : expression.operator;
      if (isLocallyResolved(expression)) return false;
      const global = findGlobalName(name, environment);
      if (global?.kind !== "Definition" || global.definition.kind !== "Operator") return false;
      if (seen.has(global.definition)) return false;
      seen.add(global.definition);
      return isStreamedFirst(global.definition.body, environment, seen);
    }
    default:
      return false;
  }
};

const rejectStreamedBound = (program: Program, set: Expression, scope: TierScope) => {
  if (isConstantExpression(program, set, scope)) return;
  // TLC's SubsetValue#elements normalizes the base before it enumerates subsets, so none repeats.
  if (set.kind === "Apply" && set.operator === "SUBSET") return;
  if (isCollectedSet(set, program.environment)) return;
  const visited = new Set<OperatorDefinition>();
  const check = (root: Expression, inner: TierScope) => {
    if (isExpressionImpure([root], program.environment, "streamed")) throw UNSUPPORTED;
    const findLocals = (expression: Expression): void => {
      const name =
        expression.kind === "Identifier" || expression.kind === "Apply"
          ? expression.kind === "Identifier"
            ? expression.name
            : expression.operator
          : undefined;
      const binding = name === undefined ? undefined : inner.get(name);
      const local = binding?.kind === "Code" ? binding.source : binding;
      if (local && !visited.has(local.definition)) {
        visited.add(local.definition);
        check(local.definition.body, local.scope);
      }
      for (const item of getChildren(expression)) findLocals(item);
    };
    findLocals(root);
  };
  check(set, scope);
};

// TLC enumerates the bounds of an action's \E with the first varying fastest.
const compileBounds = (
  program: Program,
  bounds: Bound[],
  frame: Frame,
  isFirstFastest = false,
  predicate?: Expression,
) => {
  const loops: NamedSetLoop[] = [];
  const sets: SetLoop[] = [];
  const scope = bounds.reduce<TierScope>((current, bound) => {
    const loop = compileBound(
      program,
      bound.set,
      isFirstFastest ? frame : { ...frame, scope: current },
    );
    sets.push(loop);
    const name = getName(program, "q");
    const pattern = bound.pattern;
    if (pattern.kind === "Name") {
      loops.push({ name, ...loop });
      return bindCode(current, pattern.name, loop.element, name, loop.domain);
    }
    // TLC fails to bind a tuple pattern to a value that isn't a tuple of its length.
    const element = createVar();
    unify(loop.element, { kind: "Seq", element });
    loops.push({
      name,
      element: loop.element,
      header: (loopName) =>
        `${loop.header(loopName)} if ((${readSequence(program, loop.element, loopName)}).length === ${pattern.names.length} || H.deopt())`,
      isBounded: loop.isBounded,
    });
    return bindPattern(current, pattern.names, element, loop.element, name);
  }, frame.scope);
  const test = predicate && getFieldTest(program, bounds, predicate, { ...frame, scope });
  if (test !== undefined && loops[0].select !== undefined) {
    const whole = loops[0];
    const selection = { test: test.expression, isDone: false };
    for (const [name, binding] of scope) {
      const isLoopName = isFirstFastest && binding !== frame.scope.get(name);
      if (isLoopName) program.selections.set(binding, selection);
    }
    loops[0] = {
      ...whole,
      selection,
      header: (name) => {
        const selected = whole.select?.(name, test);
        selection.isDone = selected !== undefined;
        return selected ?? whole.header(name);
      },
    };
  }
  const loop: Loop = {
    outer: new Set(frame.scope.values()),
    names: [],
    parent: frame.loop,
    isAction: isFirstFastest,
  };
  const getHeaders = (isReused = false, isFused = false) => {
    const getHeader = (inner: NamedSetLoop) => {
      if (inner.selection !== undefined) inner.selection.isDone = false;
      program.recordIds.delete(inner.name);
      const fused = isFused && loops.length === 1 ? inner.fusedHeader?.(inner.name) : undefined;
      return fused ?? ((isReused ? inner.reusedHeader : undefined) ?? inner.header)(inner.name);
    };
    return `${getDeclarationHeader(program, loop.names)}${getInnerSetsHeader(program, isFirstFastest ? sets.slice(0, -1) : sets.slice(1))}${(isFirstFastest ? loops.toReversed() : loops).map(getHeader).join(" ")}`;
  };
  return { scope, loops, getHeaders, frame: { ...frame, scope, loop } };
};

const bindPattern = (scope: TierScope, names: string[], element: Type, tuple: Type, code: string) =>
  names.reduce(
    (inner, name, index) =>
      withBinding(inner, name, {
        kind: "Code",
        compiled: {
          type: element,
          emit: () => `${getMap(tuple) ? `${code}[1]` : code}[${index}]`,
        },
        source: undefined,
      }),
    scope,
  );

const hasNonEmptyConstantBounds = (program: Program, bounds: readonly Bound[], scope: TierScope) =>
  bounds.every((bound) => {
    if (!isConstantExpression(program, bound.set, scope)) return false;
    try {
      return getSize(evaluateConstant(program, bound.set, scope)) > 0;
    } catch {
      // HACK: a set that can't be evaluated here keeps the general path, which reports the error
      return false;
    }
  });

const getClosedBinding = (
  program: Program,
  binding: Binding,
): (CodeBinding & { constant: Value }) | (CodeBinding & { domain: Value }) | undefined => {
  if (binding.kind === "Code") {
    if (binding.constant !== undefined) return { ...binding, constant: binding.constant };
    if (binding.domain !== undefined) return { ...binding, domain: binding.domain };
    const argument = binding.source && getClosedBinding(program, binding.source);
    return argument && { ...argument, compiled: binding.compiled };
  }
  if (binding.definition.params.length > 0) return undefined;
  const body = binding.definition.body;
  if (isConstantExpression(program, body, binding.scope)) {
    const constant = evaluateConstant(program, body, binding.scope);
    return {
      kind: "Code",
      compiled: { type: createVar(), emit: () => UNASSIGNED_CODE },
      source: undefined,
      constant,
    };
  }
  const inner = body.kind === "Identifier" ? binding.scope.get(body.name) : undefined;
  return inner && getClosedBinding(program, inner);
};

interface RecordGroupSearch {
  program: Program;
  frame: Frame;
  /** The variable that the records are looked for in. */
  set: Expression | undefined;
  left: number;
}

const getConstantItems = (search: RecordGroupSearch, bounds: Bound[], scope: TierScope) =>
  bounds.reduce<TierScope[]>(
    (scopes, bound) =>
      scopes.flatMap((inner) => {
        const pattern = bound.pattern;
        if (pattern.kind !== "Name" || !isConstantExpression(search.program, bound.set, scope)) {
          throw UNSUPPORTED;
        }
        const value = evaluateConstant(search.program, bound.set, scope);
        if (!isSetValue(value) || !isEnumerable(value)) throw UNSUPPORTED;
        search.left -= getSize(value);
        if (search.left < 0) throw UNSUPPORTED;
        return getElements(value).map((constant) =>
          withBinding(inner, pattern.name, {
            kind: "Code",
            compiled: { type: createVar(), emit: () => UNASSIGNED_CODE },
            source: undefined,
            constant,
          }),
        );
      }),
    [scope],
  );

const getNeededRecords = (
  search: RecordGroupSearch,
  expression: Expression,
  scope: TierScope,
): Value[] => {
  if (expression.kind === "Forall") {
    return getConstantItems(search, expression.bounds, scope).flatMap((inner) =>
      getNeededRecords(search, expression.body, inner),
    );
  }
  if (expression.kind === "And") {
    return expression.operands.flatMap((operand) => getNeededRecords(search, operand, scope));
  }
  if (expression.kind !== "Apply" || expression.args.length !== 2) throw UNSUPPORTED;
  const element = expression.args[0];
  const set = expression.args[1];
  const isMember =
    isBuiltin(search.program, search.frame, expression.operator, "\\in") &&
    set.kind === "Identifier" &&
    !scope.has(set.name) &&
    findGlobalName(set.name, search.program.environment)?.kind === "Variable" &&
    (search.set === undefined ||
      (search.set.kind === "Identifier" && search.set.name === set.name)) &&
    isConstantExpression(search.program, element, scope);
  if (!isMember) throw UNSUPPORTED;
  search.set = set;
  return [evaluateConstant(search.program, element, scope)];
};

const getRecordGroups = (
  search: RecordGroupSearch,
  expression: Expression,
  scope: TierScope,
): Value[][] =>
  expression.kind === "Exists"
    ? getConstantItems(search, expression.bounds, scope).flatMap((inner) =>
        getRecordGroups(search, expression.body, inner),
      )
    : [getNeededRecords(search, expression, scope)];

const findRecordGroups = (program: Program, expression: Expression, frame: Frame) => {
  if (
    program.isRunOnce ||
    frame.substitutions !== undefined ||
    isExpressionImpure([expression], program.environment, "any") ||
    isExpressionImpure([expression], program.environment, "replayed")
  ) {
    return undefined;
  }
  try {
    const search: RecordGroupSearch = { program, frame, set: undefined, left: MAXIMUM_TABLE };
    const loops: { name: string; binding: CodeBinding; keys: Value[] }[] = [];
    const names = new Set<string>();
    const visit = (inner: Expression) => {
      const name = getReferencedName(inner);
      if (name !== undefined) names.add(name);
      for (const item of getChildren(inner)) visit(item);
    };
    visit(expression);
    let scopes: TierScope[] = [new Map()];
    for (const name of names) {
      const outer = frame.scope.get(name);
      if (outer === undefined) continue;
      const binding = getClosedBinding(program, outer);
      if (binding === undefined) return undefined;
      const domain = binding.constant === undefined ? binding.domain : undefined;
      if (domain === undefined) {
        scopes = scopes.map((scope) => withBinding(scope, name, binding));
        continue;
      }
      if (getSize(domain) * scopes.length > MAXIMUM_TABLE) return undefined;
      const keys = getElements(domain);
      loops.push({ name, binding, keys });
      scopes = scopes.flatMap((scope) =>
        keys.map((constant) => withBinding(scope, name, { ...binding, constant })),
      );
    }
    const tables = scopes.map((scope) => getRecordGroups(search, expression, scope));
    if (search.set === undefined) return undefined;
    return { loops, tables, set: search.set };
  } catch (error) {
    if (error instanceof TlaError || error === UNSUPPORTED) return undefined;
    throw error;
  }
};

const compileRecordGroups = (
  program: Program,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
  isCounted: boolean,
  compileLoops: () => Compiled,
): Compiled => {
  const loops = compileLoops();
  const found = findRecordGroups(program, expression, frame);
  if (found === undefined) return loops;
  const count = found.tables[0].length;
  if (found.tables.some((table) => table.length !== count)) return loops;
  const set = compileValue(program, found.set, frame);
  const element = getSetElement(set);
  const known = new Set<Value>();
  for (const table of found.tables) {
    for (const group of table) {
      for (const record of group) {
        if (typeof record !== "object" || record.kind !== "Function") return loops;
        known.add(record);
      }
    }
  }
  for (const record of known) unify(compileConstant(program, record).type, element);
  const strides = found.loops.map((_loop, index) =>
    found.loops.slice(index + 1).reduce((product, loop) => product * loop.keys.length, count),
  );
  const offsets = found.loops.map((loop, index) =>
    compileApplication(
      program,
      compileConstant(
        program,
        createSortedFunction(
          loop.keys,
          loop.keys.map((_key, position) => position * strides[index]),
        ),
      ),
      loop.binding.compiled,
    ),
  );
  return {
    type: loops.type,
    emit: () => {
      const isMasked = isMask(set.type, program.plains);
      const words = isMasked
        ? isRecMask(set.type, program.plains)
          ? set.emit()
          : undefined
        : set.emitWords?.();
      const pool = isMasked
        ? words === undefined
          ? undefined
          : getRecPoolIndex(set.type, program.plains)
        : getWidePoolIndex(set.type, program.plains);
      if (words === undefined || pool === undefined) return loops.emit();
      const members = found.tables.flatMap((table) =>
        table.map((group) => {
          const plains = new Map<string, Plain[]>();
          for (const record of group) {
            const plain = toPlain(record, element, program.plains);
            if (!Array.isArray(plain)) throw UNSUPPORTED;
            plains.set(JSON.stringify(plain), plain);
          }
          return [...plains.values()];
        }),
      );
      const first = program.plains.recPoolList[pool].getGroups(members);
      const start = [String(first), ...offsets.map((offset) => offset.emit())].join(" + ");
      const code = `RP[${pool}].${isMasked ? "countMaskGroups" : "countGroups"}(${words}, ${start}, ${count})`;
      return isCounted ? code : `(${code} !== 0)`;
    },
  };
};

interface RecordTestCode {
  field: string;
  value: Compiled;
  constant: Value | undefined;
}

const getConjuncts = (expression: Expression): Expression[] =>
  expression.kind === "And" ? expression.operands.flatMap(getConjuncts) : [expression];

const compileRecordTests = (
  program: Program,
  bounds: ReturnType<typeof compileBounds>,
  bound: Bound,
  predicate: Expression,
  frame: Frame,
) => {
  const pattern = bound.pattern;
  const loop = bounds.frame.loop;
  const getWords = bounds.loops[0].getWords;
  if (!program.plains.areTestsUsed || getWords === undefined) return undefined;
  if (pattern.kind !== "Name" || loop === undefined) return undefined;
  const isRead = (expression: Expression) =>
    expression.kind === "FieldAccess" &&
    expression.record.kind === "Identifier" &&
    expression.record.name === pattern.name;
  const inner: Frame = { ...bounds.frame, loop: frame.loop };
  const tests: RecordTestCode[] = [];
  for (const conjunct of getConjuncts(predicate)) {
    if (conjunct.kind !== "Apply" || conjunct.args.length !== 2) return undefined;
    if (!isBuiltin(program, inner, conjunct.operator, "=")) return undefined;
    const read = conjunct.args.find(isRead);
    const other = conjunct.args.find((argument) => argument !== read);
    if (read?.kind !== "FieldAccess" || other === undefined) return undefined;
    if (!isLoopInvariant(program, other, inner.scope, loop, new Set())) return undefined;
    tests.push({
      field: read.field,
      value: compileValue(program, other, inner),
      constant: isConstantExpression(program, other, inner.scope)
        ? evaluateConstant(program, other, inner.scope)
        : undefined,
    });
  }
  return (isCounted: boolean) =>
    getRecordTestsCode(program, closeType(bounds.loops[0].element), getWords, tests, isCounted);
};

const getRecordTestsCode = (
  program: Program,
  element: Type,
  getWords: () => RecordSetWords | undefined,
  tests: RecordTestCode[],
  isCounted: boolean,
) => {
  const set = getWords();
  if (set === undefined || element.kind !== "Rec") return undefined;
  const pool = program.plains.recPoolList[set.pool];
  const offset = element.shapes.length > 1 ? 1 : 0;
  const places = tests.map((test) =>
    element.shapes.map((shape) =>
      shape.includes(test.field) ? shape.indexOf(test.field) + offset : -1,
    ),
  );
  const isKnown = tests.every((test, index) => {
    if (places[index].every((position) => position === -1)) return false;
    const field = closeType(getFieldType(element, test.field));
    return (
      field.kind === closeType(test.value.type).kind &&
      (isWordField(field) || (field.kind === "Mix" && !isClashingScalar(field)))
    );
  });
  if (!isKnown) return undefined;
  const constants: RecordGuard["tests"] = [];
  const isNone = isCounted ? "0" : "false";
  const lines: string[] = [];
  const isNamed = set.isMask || /^v\d+$/.test(set.code);
  const name = isNamed ? set.code : getName(program, "w");
  if (!isNamed) lines.push(`const ${name} = ${set.code};`);
  let words = set.isMask
    ? [name]
    : Array.from({ length: pool.words }, (_word, index) => `${name}[${index}]`);
  for (const [index, test] of tests.entries()) {
    const positions = places[index];
    const field = closeType(getFieldType(element, test.field));
    if (positions.includes(-1)) pool.addGuard({ positions, tests: constants.slice() });
    const first = pool.getTest(positions, field.kind === "Mix");
    if (index > 0 && test.constant === undefined && !isInfallible(test.value)) {
      lines.push(`if ((${words.join(" | ")}) === 0) return ${isNone};`);
    }
    let row: string;
    if (test.constant === undefined) {
      const value = test.value.emit();
      const place =
        field.kind === "Mix"
          ? `H.getTestRow(${value})`
          : field.kind === "Bool"
            ? `((${value}) ? ${TEST_ROW_START + 1} : ${TEST_ROW_START})`
            : `(${value}) + ${TEST_ROW_START}`;
      row = getName(program, "t");
      lines.push(`const ${row} = ${place};`);
    } else {
      const plain = toPlain(test.constant, field, program.plains);
      constants.push({ positions, value: plain });
      row = String(field.kind === "Mix" ? getTestRow(plain) : Number(plain) + TEST_ROW_START);
    }
    words = words.map((word, place) => {
      const next = getName(program, "w");
      lines.push(`const ${next} = ${word} & RP[${set.pool}].testTables[${first + place}][${row}];`);
      return next;
    });
  }
  const result = isCounted
    ? words.map((word) => `H.count(${word})`).join(" + ")
    : `(${words.join(" | ")}) !== 0`;
  return `(() => { ${lines.join(" ")} return ${result}; })()`;
};

const compileQuantifier = (
  program: Program,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
): Compiled =>
  compileRecordGroups(program, expression, frame, false, () =>
    compileQuantifierLoops(program, expression, frame),
  );

const compileQuantifierLoops = (
  program: Program,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
): Compiled => {
  const isForall = expression.kind === "Forall";
  if (
    expression.bounds.length >= 2 &&
    hasNonEmptyConstantBounds(program, expression.bounds.slice(1), frame.scope)
  ) {
    const firstBounds = compileBounds(program, [expression.bounds[0]], frame);
    const restBounds = compileBounds(program, expression.bounds.slice(1), firstBounds.frame);
    const innerLoop = restBounds.frame.loop;
    const isOuterOnly = (candidate: Expression) =>
      innerLoop !== undefined &&
      isLoopInvariant(program, candidate, restBounds.frame.scope, innerLoop, new Set());
    const bodyExpr = expression.body;
    let hoisted:
      | { guard: Expression; isNegatedGuard: boolean; rest: Expression; isNegatedRest: boolean }
      | undefined;
    if (isForall) {
      if (
        bodyExpr.kind === "Apply" &&
        bodyExpr.args.length === 1 &&
        (isBuiltin(program, restBounds.frame, bodyExpr.operator, "~") ||
          isBuiltin(program, restBounds.frame, bodyExpr.operator, "\\lnot") ||
          isBuiltin(program, restBounds.frame, bodyExpr.operator, "\\neg")) &&
        bodyExpr.args[0].kind === "And" &&
        bodyExpr.args[0].operands.length === 2 &&
        isOuterOnly(bodyExpr.args[0].operands[0])
      ) {
        hoisted = {
          guard: bodyExpr.args[0].operands[0],
          isNegatedGuard: false,
          rest: bodyExpr.args[0].operands[1],
          isNegatedRest: true,
        };
      } else if (
        bodyExpr.kind === "Apply" &&
        bodyExpr.args.length === 2 &&
        isBuiltin(program, restBounds.frame, bodyExpr.operator, "=>") &&
        isOuterOnly(bodyExpr.args[0])
      ) {
        hoisted = {
          guard: bodyExpr.args[0],
          isNegatedGuard: false,
          rest: bodyExpr.args[1],
          isNegatedRest: false,
        };
      } else if (
        bodyExpr.kind === "Or" &&
        bodyExpr.operands.length === 2 &&
        isOuterOnly(bodyExpr.operands[0])
      ) {
        hoisted = {
          guard: bodyExpr.operands[0],
          isNegatedGuard: true,
          rest: bodyExpr.operands[1],
          isNegatedRest: false,
        };
      }
    } else if (
      bodyExpr.kind === "And" &&
      bodyExpr.operands.length === 2 &&
      isOuterOnly(bodyExpr.operands[0])
    ) {
      hoisted = {
        guard: bodyExpr.operands[0],
        isNegatedGuard: false,
        rest: bodyExpr.operands[1],
        isNegatedRest: false,
      };
    }
    if (hoisted !== undefined) {
      const guard = expectBool(compileValue(program, hoisted.guard, firstBounds.frame));
      const rest = expectBool(compileValue(program, hoisted.rest, restBounds.frame));
      const isNegatedGuard = hoisted.isNegatedGuard;
      const isCheckFailNegated = isForall ? !hoisted.isNegatedRest : hoisted.isNegatedRest;
      const outerLoop = firstBounds.frame.loop;
      const isRestIndependent =
        outerLoop !== undefined &&
        isLoopInvariant(program, hoisted.rest, restBounds.frame.scope, outerLoop, new Set());
      return {
        type: createBool(),
        emit: () =>
          `(() => { ${firstBounds.getHeaders()} { if (${isNegatedGuard ? "!" : ""}(${guard.emit()})) { ${restBounds.getHeaders()} { if (${isCheckFailNegated ? "!" : ""}(${rest.emit()})) return ${!isForall}; }${isRestIndependent ? ` return ${isForall};` : ""} } } return ${isForall}; })()`,
      };
    }
  }
  const condition =
    isForall &&
    expression.body.kind === "Apply" &&
    isBuiltin(program, frame, expression.body.operator, "=>")
      ? expression.body.args[0]
      : undefined;
  const bounds = compileBounds(
    program,
    expression.bounds,
    frame,
    false,
    isForall ? condition : expression.body,
  );
  const body = expectBool(compileValue(program, expression.body, bounds.frame));
  const emitTests =
    isForall || expression.bounds.length !== 1
      ? undefined
      : compileRecordTests(program, bounds, expression.bounds[0], expression.body, frame);
  return {
    type: createBool(),
    emit: () =>
      emitTests?.(false) ??
      `(() => { ${bounds.getHeaders()} { if (${isForall ? "!" : ""}(${body.emit()})) return ${!isForall}; } return ${isForall}; })()`,
  };
};

const getDefinitionBody = (program: Program, expression: Expression, frame: Frame) => {
  if (expression.kind !== "Identifier") return undefined;
  const binding = frame.scope.get(expression.name);
  if (binding) {
    return binding.kind === "Operator" && binding.definition.params.length === 0
      ? { body: binding.definition.body, scope: binding.scope }
      : undefined;
  }
  const global = findGlobalName(expression.name, program.environment);
  return global?.kind === "Definition" &&
    global.definition.kind === "Operator" &&
    global.definition.params.length === 0 &&
    !program.environment.bodyValues.has(global.definition.body)
    ? { body: global.definition.body, scope: new Map<string, Binding>() }
    : undefined;
};

const isUnion = (program: Program, expression: Expression & { kind: "Apply" }, frame: Frame) =>
  expression.args.length === 2 && isBuiltin(program, frame, expression.operator, "\\cup");

const getApplied = (program: Program, expression: Expression, frame: Frame) =>
  expression.kind === "Apply" && !frame.scope.has(expression.operator)
    ? resolveDefinition(program, expression.operator)
    : undefined;

const isTableValue = (value: Value): boolean => {
  if (typeof value !== "object" || value.kind === "ModelValue") return true;
  if (value.kind === "Function") return value.range.every(isTableValue);
  if (value.kind === "LazyFunction" || !isEnumerable(value)) return false;
  if (getSize(value) > MAXIMUM_CONSTANT_SET) return false;
  const elements = getElements(value);
  const streamed = getStreamedElements(value);
  return (
    streamed.length === elements.length &&
    streamed.every((element, index) => isSameValue(element, elements[index])) &&
    elements.every(isTableValue)
  );
};

const compileTable = (
  program: Program,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
): Compiled | undefined => {
  const argument = expression.args[0];
  const binding = argument?.kind === "Identifier" ? frame.scope.get(argument.name) : undefined;
  const definition = getApplied(program, expression, frame);
  if (
    program.isRunOnce ||
    expression.args.length !== 1 ||
    argument.kind !== "Identifier" ||
    binding?.kind !== "Code" ||
    binding.domain === undefined ||
    frame.substitutions !== undefined ||
    !definition ||
    definition.isRecursive ||
    definition.params[0].arity !== 0 ||
    !isConstantLevel(definition, program.environment) ||
    isExpressionImpure([expression], program.environment, "any") ||
    isExpressionImpure([expression], program.environment, "replayed") ||
    getSize(binding.domain) > MAXIMUM_TABLE
  ) {
    return undefined;
  }
  const keys = getElements(binding.domain);
  const values: Value[] = [];
  for (const key of keys) {
    try {
      values.push(
        evaluateConstant(
          program,
          expression,
          withBinding(new Map(), argument.name, { ...binding, constant: key }),
        ),
      );
    } catch (error) {
      if (error instanceof TlaError || error === UNSUPPORTED) return undefined;
      throw error;
    }
  }
  if (!values.every((value) => isTableValue(value) && !isKindHidden(value))) return undefined;
  return compileApplication(
    program,
    compileConstant(program, createSortedFunction(keys, values)),
    binding.compiled,
  );
};

const isUnenumerableConstant = (
  program: Program,
  givenExpression: Expression,
  frame: Frame,
): boolean => {
  let expression = givenExpression;
  let scope = frame.scope;
  for (;;) {
    const binding = expression.kind === "Identifier" ? scope.get(expression.name) : undefined;
    if (binding?.kind === "Operator" && binding.definition.params.length === 0) {
      expression = binding.definition.body;
      scope = binding.scope;
      continue;
    }
    if (!isConstantExpression(program, expression, scope)) return false;
    const value = evaluateConstant(program, expression, scope);
    return typeof value === "object" && !isEnumerable(value);
  }
};

const rejectHiddenKind = (program: Program, expression: Expression, frame: Frame): void => {
  if (expression.kind === "SetFilter") {
    return rejectHiddenKind(program, expression.bound.set, frame);
  }
  if (isConstantExpression(program, expression, frame.scope)) {
    if (isKindHidden(evaluateConstant(program, expression, frame.scope))) throw UNSUPPORTED;
    return;
  }
  const parts =
    expression.kind === "RecordSet"
      ? expression.fields.map((field) => field.value)
      : expression.kind === "FunctionSet"
        ? [expression.range]
        : expression.kind === "Product"
          ? expression.factors
          : [];
  for (const part of parts) rejectHiddenKind(program, part, frame);
};

const isInfiniteConstant = (program: Program, expression: Expression, frame: Frame) => {
  if (!isConstantExpression(program, expression, frame.scope)) return false;
  const value = evaluateConstant(program, expression, frame.scope);
  return typeof value === "object" && value.kind === "InfiniteSet";
};

const isStructural = (program: Program, expression: Expression, frame: Frame): boolean => {
  const definition = getDefinitionBody(program, expression, frame);
  if (definition) {
    return isStructural(program, definition.body, { ...frame, scope: definition.scope });
  }
  const applied = getApplied(program, expression, frame);
  if (applied) return isStructural(program, applied.body, { ...frame, scope: new Map() });
  if (expression.kind === "Apply" && isUnion(program, expression, frame)) {
    return expression.args.some((set) => isStructural(program, set, frame));
  }
  if (expression.kind === "If") {
    return (
      isStructural(program, expression.consequent, frame) ||
      isStructural(program, expression.alternative, frame)
    );
  }
  if (expression.kind === "Let") {
    const operators = expression.definitions.filter(
      (innerDefinition) => innerDefinition.kind === "Operator",
    );
    return (
      expression.instances === undefined &&
      operators.length === expression.definitions.length &&
      isStructural(program, expression.body, {
        ...frame,
        scope: operators.reduce(bindOperator, frame.scope),
      })
    );
  }
  // TLC filters an enumerated set as it builds the filter, and any other set lazily.
  if (expression.kind === "SetFilter") {
    const base = expression.bound.set;
    return isStructural(program, base, frame) || base.kind === "Product";
  }
  if (
    expression.kind === "Apply" &&
    expression.args.length === 2 &&
    isBuiltin(program, frame, expression.operator, "\\")
  ) {
    return (
      isStructural(program, expression.args[0], frame) &&
      isConstantExpression(program, expression.args[1], frame.scope)
    );
  }
  return (
    expression.kind === "RecordSet" ||
    expression.kind === "FunctionSet" ||
    (expression.kind === "Apply" &&
      (expression.operator === "SUBSET" ||
        getBuiltinName(expression.operator, program.environment) === "Seq" ||
        (expression.args.length === 1 &&
          expression.args[0].kind === "SetMap" &&
          isStructural(program, expression.args[0].expression, frame) &&
          isBuiltin(program, frame, expression.operator, "UNION")))) ||
    isUnenumerableConstant(program, expression, frame)
  );
};

interface HoistedValue {
  name: string;
  value: Compiled;
}

// TLC builds a set's parts with the set, so a part whose test may be skipped is built up front.
const hoistValue = (
  program: Program,
  value: Compiled,
  expression: Expression,
  frame: Frame,
  hoisted: HoistedValue[] | undefined,
): Compiled => {
  if (!hoisted) return value;
  if (isConstantExpression(program, expression, frame.scope)) {
    evaluateConstant(program, expression, frame.scope);
    return value;
  }
  const name = getName(program, "s");
  hoisted.push({ name, value });
  return { type: value.type, emit: () => name, isInfallible: () => true };
};

const compileHoisting = (
  hoisted: HoistedValue[] | undefined,
  compile: (inner: HoistedValue[]) => Compiled,
): Compiled => {
  if (hoisted) return compile(hoisted);
  const values: HoistedValue[] = [];
  const test = compile(values);
  return values.length === 0
    ? test
    : {
        type: createBool(),
        emit: () =>
          `((${values.map((value) => value.name).join(", ")}) => ${test.emit()})(${values.map((value) => value.value.emit()).join(", ")})`,
      };
};

const compileMembership = (
  program: Program,
  element: Compiled,
  setExpression: Expression,
  frame: Frame,
  hoisted?: HoistedValue[],
): Compiled => {
  if (
    frame.isEnumerated &&
    !["FunctionSet", "If", "Identifier", "Apply"].includes(setExpression.kind)
  ) {
    return compileSetMembership(
      program,
      element,
      hoistValue(
        program,
        compileValue(program, setExpression, frame),
        setExpression,
        frame,
        hoisted,
      ),
    );
  }
  // TLC tests membership in the set an IF chooses.
  if (setExpression.kind === "If" && !hoisted) {
    const condition = expectBool(compileValue(program, setExpression.condition, frame));
    const [consequent, alternative] = [setExpression.consequent, setExpression.alternative].map(
      (branch) => compileMembership(program, element, branch, frame),
    );
    return {
      type: createBool(),
      emit: () => `(${condition.emit()} ? ${consequent.emit()} : ${alternative.emit()})`,
    };
  }
  if (
    setExpression.kind === "Apply" &&
    isBuiltin(program, frame, setExpression.operator, "..") &&
    !hoisted
  ) {
    const value = expectInt(element);
    const [low, high] = setExpression.args.map((argument) =>
      expectInt(compileValue(program, argument, frame)),
    );
    return {
      type: createBool(),
      emit: () => `H.isInInterval(${value.emit()}, ${low.emit()}, ${high.emit()})`,
    };
  }
  if (
    setExpression.kind === "FunctionSet" &&
    !isConstantExpression(program, setExpression.domain, frame.scope)
  ) {
    const domain = setExpression.domain;
    if (domain.kind !== "Apply" || !isBuiltin(program, frame, domain.operator, "..")) {
      throw UNSUPPORTED;
    }
    const [low, high] = domain.args.map((argument) =>
      expectInt(
        hoistValue(program, compileValue(program, argument, frame), argument, frame, hoisted),
      ),
    );
    const range: Type = createVar();
    unify(element.type, { kind: "Seq", element: range });
    const name = getName(program, "e");
    const [sequence, first, last] = (["s", "l", "h"] satisfies UnreservedPrefix[]).map((prefix) =>
      getName(program, prefix),
    );
    return compileHoisting(hoisted, (values) => {
      const inner = compileMembership(
        program,
        { type: range, emit: () => name },
        setExpression.range,
        frame,
        values,
      );
      return {
        type: createBool(),
        emit: () => {
          const map = getMap(element.type);
          if (map) {
            const keys = isMapKeyMask(map.keys, program.plains) ? "range" : "interval";
            return `((${sequence}, ${first}, ${last}) => H.same(${sequence}[0], H.${keys}(${first}, ${last})) && ${sequence}[1].every((${name}) => ${inner.emit()}))(${element.emit()}, ${low.emit()}, ${high.emit()})`;
          }
          return `((${sequence}, ${first}, ${last}) => (${last} < ${first} ? ${sequence}.length === 0 : ${first} === 1 && ${sequence}.length === ${last}) && ${sequence}.every((${name}) => ${inner.emit()}))(${element.emit()}, ${low.emit()}, ${high.emit()})`;
        },
      };
    });
  }
  if (setExpression.kind === "FunctionSet") {
    const range: Type = createVar();
    const domain = getConstantElements(
      evaluateConstant(program, setExpression.domain, frame.scope),
    );
    if (domain.length === 0) throw UNSUPPORTED;
    unify(element.type, createFnType(domain, range, program.plains));
    const name = getName(program, "e");
    return compileHoisting(hoisted, (values) => {
      const inner = compileMembership(
        program,
        { type: range, emit: () => name },
        setExpression.range,
        frame,
        values,
      );
      return {
        type: createBool(),
        emit: () => {
          const map = getMap(element.type);
          if (!map && resolveType(element.type).kind === "Seq") {
            const sequence = getName(program, "s");
            return `((${sequence}) => ${sequence}.length === ${domain.length} && ${sequence}.every((${name}) => ${inner.emit()}))(${element.emit()})`;
          }
          if (!map) {
            const innerCode = inner.emit();
            const pack = getFnPack(element.type, program.plains);
            const hasPrefix = "H.has(";
            const hasSuffix = `, ${name})`;
            if (innerCode.startsWith(hasPrefix) && innerCode.endsWith(hasSuffix)) {
              const maskExpr = innerCode.slice(hasPrefix.length, -hasSuffix.length);
              if (!maskExpr.includes(name)) {
                return pack !== undefined && !pack.isBool
                  ? `H.allPackedInMask(${element.emit()}, ${pack.len}, ${pack.bits}, ${pack.mask}, ${maskExpr})`
                  : `H.allInMask(${element.emit()}, ${maskExpr})`;
              }
            }
            const stripped =
              innerCode.startsWith("(") && innerCode.endsWith(")")
                ? innerCode.slice(1, -1)
                : innerCode;
            const eqPrefix = `${name} === `;
            const clauses = stripped.split(" || ");
            let constMask = 0;
            let isSmallConstMask = clauses.length > 0;
            for (let clauseIndex = 0; clauseIndex < clauses.length; clauseIndex++) {
              const clause = clauses[clauseIndex];
              if (!clause.startsWith(eqPrefix)) {
                isSmallConstMask = false;
                break;
              }
              const literal = clause.slice(eqPrefix.length);
              if (!/^\d+$/.test(literal)) {
                isSmallConstMask = false;
                break;
              }
              const value = Number(literal);
              if (value < 0 || value >= MASK_BITS) {
                isSmallConstMask = false;
                break;
              }
              constMask |= 1 << value;
            }
            if (isSmallConstMask) {
              if (pack !== undefined && !pack.isBool) {
                const elemCode = element.emit();
                if (/^v\d+$/.test(elemCode) && pack.len <= 8 && pack.mask <= 30) {
                  const checks: string[] = [];
                  for (let slot = 0; slot < pack.len; slot++) {
                    const shift = slot * pack.bits;
                    const item =
                      shift === 0
                        ? `(${elemCode} & ${pack.mask})`
                        : `((${elemCode} >>> ${shift}) & ${pack.mask})`;
                    checks.push(`(((${constMask} >>> ${item}) & 1) !== 0)`);
                  }
                  return `(${checks.join(" && ")})`;
                }
                return `H.allPackedInMask(${elemCode}, ${pack.len}, ${pack.bits}, ${pack.mask}, ${constMask})`;
              }
              return `H.allInMask(${element.emit()}, ${constMask})`;
            }
            if (pack !== undefined) {
              if (innerCode === "true") return `((${element.emit()}), true)`;
              const packedVar = getName(program, "p");
              const index = getName(program, "i");
              const read = pack.isBool
                ? `(((${packedVar} >>> ${index}) & 1) !== 0)`
                : `((${packedVar} >>> (${index} * ${pack.bits})) & ${pack.mask})`;
              return `((${packedVar}) => { for (let ${index} = 0; ${index} < ${pack.len}; ${index}++) { const ${name} = ${read}; if (!(${innerCode})) return false; } return true; })(${element.emit()})`;
            }
            return `${element.emit()}.every((${name}) => ${innerCode})`;
          }
          const pair = getName(program, "p");
          return `((${pair}) => H.same(${pair}[0], ${getDomainCode(program, map, domain)}) && ${pair}[1].every((${name}) => ${inner.emit()}))(${element.emit()})`;
        },
      };
    });
  }
  // TLC tests a tuple's membership in a product by its length and then by each of its elements.
  if (setExpression.kind === "Product") {
    const types = setExpression.factors.map((): Type => createVar());
    const inner: Type = createVar();
    if (!program.plains.isTupled) unifyElements(types, inner);
    unify(
      element.type,
      program.plains.isTupled ? createTupleType(types) : { kind: "Seq", element: inner },
    );
    const name = getName(program, "e");
    return compileHoisting(hoisted, (values) => {
      const tests = setExpression.factors.map((factor, index) =>
        compileMembership(
          program,
          { type: types[index], emit: () => `${name}[${index}]` },
          factor,
          frame,
          values,
        ),
      );
      return {
        type: createBool(),
        emit: () =>
          `((${name}) => ${name}.length === ${tests.length}${tests.map((test) => ` && ${test.emit()}`).join("")})(${readSequence(program, element.type, element.emit())})`,
      };
    });
  }
  const definition = getDefinitionBody(program, setExpression, frame);
  if (definition && isStructural(program, definition.body, { ...frame, scope: definition.scope })) {
    return compileMembership(
      program,
      element,
      definition.body,
      { ...frame, scope: definition.scope },
      hoisted,
    );
  }
  const table =
    setExpression.kind === "Apply" ? compileTable(program, setExpression, frame) : undefined;
  if (table) return compileSetMembership(program, element, table);
  const applied = getApplied(program, setExpression, frame);
  if (
    setExpression.kind === "Apply" &&
    applied &&
    isStructural(program, applied.body, { ...frame, scope: new Map() })
  ) {
    const expansion = getExpansion(program, setExpression, frame);
    if (expansion) {
      return inline(program, expansion.definition, () =>
        compileMembership(
          program,
          element,
          expansion.definition.body,
          { ...frame, scope: expansion.scope },
          hoisted,
        ),
      );
    }
  }
  if (setExpression.kind === "SetFilter" && isStructural(program, setExpression, frame)) {
    return compileFilterTest(program, element, setExpression, frame, hoisted).test;
  }
  // TLC tests membership in the set a LET's body is, its definitions bound lazily.
  if (setExpression.kind === "Let" && isStructural(program, setExpression, frame)) {
    const bindings = bindLet(program, setExpression, frame);
    const test = compileMembership(program, element, setExpression.body, {
      ...frame,
      scope: bindings.scope,
      substitutions: bindings.substitutions,
    });
    return {
      type: test.type,
      emit: () => `(() => { ${getDeclarations(bindings.names)} return ${test.emit()}; })()`,
    };
  }
  const sets =
    setExpression.kind !== "Apply"
      ? undefined
      : isUnion(program, setExpression, frame) && isStructural(program, setExpression, frame)
        ? setExpression.args
        : setExpression.args.length === 1 &&
            isBuiltin(program, frame, setExpression.operator, "UNION") &&
            setExpression.args[0].kind === "SetEnumeration" &&
            setExpression.args[0].elements.length < 2
          ? setExpression.args[0].elements
          : undefined;
  if (sets) {
    return compileMemberships(
      program,
      element,
      sets,
      frame,
      (tests) => (tests.length === 0 ? "false" : tests.join(" || ")),
      hoisted,
    );
  }
  // TLC tests membership in a set less another in the first set, then in the other.
  if (
    setExpression.kind === "Apply" &&
    setExpression.args.length === 2 &&
    isBuiltin(program, frame, setExpression.operator, "\\") &&
    (isConstantExpression(program, setExpression.args[1], frame.scope) ||
      isInfiniteConstant(program, setExpression.args[0], frame))
  ) {
    return compileMemberships(
      program,
      element,
      setExpression.args,
      frame,
      (tests) => `${tests[0]} && !${tests[1]}`,
      hoisted,
    );
  }
  // TLC tests membership in a set of records field by field, without enumerating it.
  if (setExpression.kind === "RecordSet") {
    const fields = [...setExpression.fields].sort((left, right) =>
      left.name < right.name ? -1 : 1,
    );
    const names = fields.map((field) => field.name);
    const types = fields.map((): Type => createVar());
    unify(element.type, createRecord(names, types));
    const record = getName(program, "r");
    const getShape = () => {
      const resolved = resolveType(element.type);
      if (resolved.kind === "Rec" || resolved.kind === "Fn") return resolved;
      throw UNSUPPORTED;
    };
    return compileHoisting(hoisted, (values) => {
      const tests = fields.map((field, index) =>
        compileMembership(
          program,
          {
            type: types[index],
            emit: () => {
              const resolved = getShape();
              if (resolved.kind === "Fn") {
                const bound = { type: resolved, emit: () => record };
                return compileFieldApplication(program, bound, field.name).emit();
              }
              const offset = resolved.shapes.length === 1 ? 0 : 1;
              return `${record}[${resolved.shapes[getShapeIndex(resolved, names)].indexOf(field.name) + offset}]`;
            },
          },
          field.value,
          frame,
          values,
        ),
      );
      return {
        type: createBool(),
        emit: () => {
          const resolved = getShape();
          const isShape =
            resolved.kind === "Fn" || resolved.shapes.length === 1
              ? []
              : [`${record}[0] === ${getShapeIndex(resolved, names)}`];
          const checks = [...isShape, ...tests.map((test) => test.emit())];
          return `((${record}) => ${checks.join(" && ")})(${element.emit()})`;
        },
      };
    });
  }
  if (setExpression.kind === "Apply" && setExpression.args.length === 1) {
    const operator = setExpression.operator;
    const isInnerBuiltin = resolveDefinition(program, operator) === undefined;
    if (
      isInnerBuiltin &&
      getBuiltinName(operator, program.environment) === "Seq" &&
      !frame.isEnumerated
    ) {
      const inner: Type = createVar();
      unify(element.type, { kind: "Seq", element: inner });
      const name = getName(program, "e");
      return compileHoisting(hoisted, (values) => {
        const test = compileMembership(
          program,
          { type: inner, emit: () => name },
          setExpression.args[0],
          frame,
          values,
        );
        return {
          type: createBool(),
          emit: () => {
            const seqCode = readSequence(program, element.type, element.emit());
            const testCode = test.emit();
            const stripped =
              testCode.startsWith("(") && testCode.endsWith(")") ? testCode.slice(1, -1) : testCode;
            const eqPrefix = `${name} === `;
            const clauses = stripped.split(" || ");
            let constMask = 0;
            let isSmallConstMask = clauses.length > 0;
            for (let clauseIndex = 0; clauseIndex < clauses.length; clauseIndex++) {
              const clause = clauses[clauseIndex];
              if (!clause.startsWith(eqPrefix)) {
                isSmallConstMask = false;
                break;
              }
              const literal = clause.slice(eqPrefix.length);
              const value = parseSmallNonNegInt(literal, MASK_BITS);
              if (value === undefined) {
                isSmallConstMask = false;
                break;
              }
              constMask |= 1 << value;
            }
            if (isSmallConstMask) return `H.allInMask(${seqCode}, ${constMask})`;
            return `${seqCode}.every((${name}) => ${testCode})`;
          },
        };
      });
    }
    if (isInnerBuiltin && operator === "DOMAIN") {
      const target = compileValue(program, setExpression.args[0], frame);
      const keys = compileKeys(target);
      if (keys)
        return compileSetMembership(
          program,
          element,
          hoistValue(program, keys, setExpression.args[0], frame, hoisted),
        );
      const type = resolveType(target.type);
      const name = getName(program, "e");
      if (type.kind === "Seq") {
        if (!["Var", "Int", "Mix"].includes(resolveType(element.type).kind)) throw SPARSE;
        const index = expectInt(element);
        const sequence = hoistValue(program, target, setExpression.args[0], frame, hoisted);
        return {
          type: createBool(),
          emit: () => {
            const code = readSequence(program, target.type, sequence.emit());
            if (isInfallible(sequence)) {
              const bound = getBinding(program, "e", index.emit());
              return bound.wrap(`${bound.name} >= 1 && ${bound.name} <= (${code}).length`);
            }
            return `((${name}, ${name}s) => ${name} >= 1 && ${name} <= ${name}s.length)(${index.emit()}, ${code})`;
          },
        };
      }
      const known = resolveType(element.type);
      if (type.kind === "Var" && (known.kind !== "Str" || !known.hasString)) {
        guessFunction(program, type);
        return compileMembership(program, element, setExpression, frame, hoisted);
      }
      expectRecord(type);
      const atom = createStr();
      unify(element.type, atom);
      const recordValue = hoistValue(program, target, setExpression.args[0], frame, hoisted);
      return {
        type: createBool(),
        emit: () => {
          const record = resolveType(type);
          if (record.kind !== "Rec") throw UNSUPPORTED;
          const names = addConstant(
            program,
            record.shapes.map((shape) =>
              shape.map((field) => toPlain(field, atom, program.plains)),
            ),
          );
          rejectClashingKeys(element.type);
          const shape = record.shapes.length > 1 ? `${name}r[0]` : "0";
          const test = `${names}[${shape}].includes(${name})`;
          // TLC fails to take the domain of a model value.
          const tag = getShapeIndex(record, [NULL_FIELD]);
          const guarded = tag === -1 ? test : `${shape} === ${tag} ? H.deopt() : ${test}`;
          return `((${name}r, ${name}) => ${guarded})(${recordValue.emit()}, ${element.emit()})`;
        },
      };
    }
    // TLC tests membership in SUBSET S as membership in S of each element.
    if (
      isInnerBuiltin &&
      operator === "SUBSET" &&
      !frame.isEnumerated &&
      isStructural(program, setExpression.args[0], frame)
    ) {
      const inner: Type = createVar();
      unify(element.type, { kind: "Set", element: inner });
      const name = getName(program, "e");
      return compileHoisting(hoisted, (values) => {
        const test = compileMembership(
          program,
          { type: inner, emit: () => name },
          setExpression.args[0],
          frame,
          values,
        );
        return {
          type: createBool(),
          emit: () => {
            const elements = isMask(element.type, program.plains)
              ? getMaskElementsCode(element.type, program.plains, element.emit())
              : element.emit();
            return `${elements}.every((${name}) => ${test.emit()})`;
          },
        };
      });
    }
    if (isInnerBuiltin && operator === "SUBSET" && !frame.isEnumerated) {
      const base = hoistValue(
        program,
        compileValue(program, setExpression.args[0], frame),
        setExpression.args[0],
        frame,
        hoisted,
      );
      getSetElement(base);
      unify(element.type, base.type);
      return compileSubset(program, element, base);
    }
  }
  if (isConstantExpression(program, setExpression, frame.scope)) {
    const value = evaluateConstant(program, setExpression, frame.scope);
    if (typeof value === "object" && value.kind === "InfiniteSet") {
      if ((value.name !== "Nat" && value.name !== "Int") || frame.isEnumerated) {
        throw UNSUPPORTED;
      }
      unify(element.type, createInt());
      // TLC's Int and Nat hold no untyped model value.
      return {
        type: createBool(),
        emit: () => {
          const bound = getBinding(program, "e", element.emit());
          const checks = [
            ...getIntegerChecks(element.type, bound.name),
            ...(value.name === "Nat" ? [`${bound.name} >= 0`] : []),
          ];
          return bound.wrap(checks.length === 0 ? "true" : checks.join(" && "));
        },
      };
    }
    if (typeof value === "object" && value.kind === "Interval") {
      unify(element.type, createInt());
      return {
        type: createBool(),
        emit: () => {
          const bound = getBinding(program, "e", element.emit());
          return bound.wrap(
            [
              ...getIntegerChecks(element.type, bound.name),
              `${bound.name} >= ${value.low} && ${bound.name} <= ${value.high}`,
            ].join(" && "),
          );
        },
      };
    }
    if (isKindHidden(value)) throw UNSUPPORTED;
    const elements = getConstantElements(value);
    // TLC evaluates the element before it finds that the empty set holds nothing.
    if (elements.length === 0) {
      return {
        type: createBool(),
        emit: () => (isInfallible(element) ? "false" : `(${element.emit()}, false)`),
      };
    }
    for (const inner of elements) unify(element.type, getValueType(inner, program.plains));
    const bounds = getIntervalBounds(elements);
    if (bounds) {
      return {
        type: createBool(),
        emit: () => {
          const bound = getBinding(program, "e", element.emit());
          return bound.wrap(
            [
              ...getIntegerChecks(element.type, bound.name),
              `${bound.name} >= ${bounds.low} && ${bound.name} <= ${bounds.high}`,
            ].join(" && "),
          );
        },
      };
    }
    const getTest = once((): ((name: string) => string) => {
      const type = closeType(element.type);
      const plains = elements.map((inner) => toPlain(inner, type, program.plains));
      rejectClashingSets(type);
      const bitmap = getRecordBitmap(type, plains);
      if (bitmap) {
        const code = `B[${program.bitmaps.push(bitmap.bits) - 1}]`;
        return (name) => {
          const fields = bitmap.fields.map((field, position) => ({
            ...field,
            code: `${name}[${position}]${field.isBool ? " ? 1 : 0" : ""}`,
          }));
          const isInRange = fields.map(
            (field) => `${field.code} >= ${field.low} && ${field.code} <= ${field.high}`,
          );
          const offset = fields.map((field) => `(${field.code} - ${field.low}) * ${field.stride}`);
          return `${isInRange.join(" && ")} && ${code}[${offset.join(" + ")}] === 1`;
        };
      }
      const isScalar =
        type.kind === "Int" ||
        type.kind === "Str" ||
        type.kind === "Mix" ||
        type.kind === "Bool" ||
        (type.kind === "Set" && isMask(type, program.plains));
      if (isClashingScalar(type)) {
        const hasInteger = elements.some((inner) => typeof inner === "number");
        if (hasInteger && elements.some((inner) => typeof inner === "string")) throw UNSUPPORTED;
        const isAtomExpected = typeof elements[0] !== "number";
        const set = `S[${program.constantSets.push(new Map(plains.map((plain) => [Number(plain), [plain]]))) - 1}]`;
        return (name) => `${getClashGuard(name, isAtomExpected)} && ${set}.has(${name})`;
      }
      if (isClashing(type)) {
        const member = getComparerHelperCode(program, type, "member");
        const set = addConstant(program, plains);
        return (name) => `${member}(${set}, ${name})`;
      }
      if (isScalar && plains.length <= MAXIMUM_COMPARISONS) {
        return (name) => plains.map((plain) => `${name} === ${plain}`).join(" || ");
      }
      const buckets = new Map<number, Plain[]>();
      for (const plain of plains) {
        const hash = hashPlain(plain);
        buckets.set(hash, [...(buckets.get(hash) ?? []), plain]);
      }
      const code = `S[${program.constantSets.push(buckets) - 1}]`;
      return isScalar ? (name) => `${code}.has(${name})` : (name) => `H.isIn(${code}, ${name})`;
    });
    return {
      type: createBool(),
      emit: () => {
        const bound = getBinding(program, "e", element.emit());
        return bound.wrap(getTest()(bound.name));
      },
    };
  }
  // TLC tests membership in UNION S in each set of S.
  if (
    setExpression.kind === "Apply" &&
    setExpression.args.length === 1 &&
    isBuiltin(program, frame, setExpression.operator, "UNION")
  ) {
    const images = setExpression.args[0];
    const item = getName(program, "e");
    const named = { type: element.type, emit: () => item };
    // TLC builds each set of {e : v \in T} before it tests any, and enumerates each to normalize them.
    if (images.kind === "SetMap" && !hoisted) {
      const bounds = compileBounds(program, images.bounds, frame);
      const test = compileMembership(program, named, images.expression, {
        ...frame,
        scope: bounds.scope,
        isEnumerated: true,
      });
      const found = getName(program, "f");
      return {
        type: createBool(),
        emit: () =>
          `((${item}) => { let ${found} = false; ${bounds.getHeaders()} { if (${test.emit()}) ${found} = true; } return ${found}; })(${element.emit()})`,
      };
    }
    const innerSets = hoistValue(
      program,
      compileValue(program, setExpression.args[0], frame),
      setExpression.args[0],
      frame,
      hoisted,
    );
    const name = getName(program, "u");
    const test = compileSetMembership(program, named, {
      type: getSetElement(innerSets),
      emit: () => name,
    });
    return {
      type: createBool(),
      emit: () =>
        `((${item}) => (${innerSets.emit()}).some((${name}) => ${test.emit()}))(${element.emit()})`,
    };
  }
  if (hoisted || frame.isCompiledTwice || !isFilter(program, setExpression, frame)) {
    return compileSetMembership(
      program,
      element,
      hoistValue(
        program,
        compileValue(program, setExpression, frame),
        setExpression,
        frame,
        hoisted,
      ),
    );
  }
  const twice = { ...frame, isCompiledTwice: true };
  const built = compileSetMembership(program, element, compileValue(program, setExpression, twice));
  const filter = compileFilter(program, element, setExpression, twice);
  return filter
    ? {
        type: createBool(),
        emit: () => (isInfallible(filter.predicate) ? filter.test : built).emit(),
      }
    : built;
};

interface FilterTest {
  test: Compiled;
  predicate: Compiled;
}

const compileFilterTest = (
  program: Program,
  element: Compiled,
  filter: Expression & { kind: "SetFilter" },
  frame: Frame,
  hoisted?: HoistedValue[],
): FilterTest => {
  const name = getName(program, "e");
  const isInSet = compileMembership(
    program,
    { type: element.type, emit: () => name },
    filter.bound.set,
    frame,
    hoisted,
  );
  const pattern = filter.bound.pattern;
  const item = createVar();
  if (pattern.kind === "Tuple") unify(element.type, { kind: "Seq", element: item });
  const predicate = expectBool(
    compileValue(program, filter.predicate, {
      ...frame,
      scope:
        pattern.kind === "Name"
          ? bindCode(frame.scope, pattern.name, element.type, name)
          : bindPattern(frame.scope, pattern.names, item, element.type, name),
    }),
  );
  const getMatch = () =>
    pattern.kind === "Name"
      ? ""
      : ` && ((${readSequence(program, element.type, name)}).length === ${pattern.names.length} || H.deopt())`;
  return {
    test: {
      type: createBool(),
      emit: () =>
        `((${name}) => ${isInSet.emit()}${getMatch()} && ${predicate.emit()})(${element.emit()})`,
    },
    predicate,
  };
};

const isFilter = (program: Program, givenExpression: Expression, frame: Frame): boolean => {
  let expression = givenExpression;
  const currentFrame = { ...frame };
  for (;;) {
    const definition = getDefinitionBody(program, expression, currentFrame);
    if (definition) {
      expression = definition.body;
      currentFrame.scope = definition.scope;
      continue;
    }
    const applied = getApplied(program, expression, currentFrame);
    if (applied && !applied.isRecursive) {
      expression = applied.body;
      currentFrame.scope = new Map();
      continue;
    }
    return expression.kind === "SetFilter" && expression.bound.pattern.kind === "Name";
  }
};

const compileFilter = (
  program: Program,
  element: Compiled,
  setExpression: Expression,
  frame: Frame,
): FilterTest | undefined => {
  const definition = getDefinitionBody(program, setExpression, frame);
  if (definition) {
    return compileFilter(program, element, definition.body, { ...frame, scope: definition.scope });
  }
  const expansion =
    setExpression.kind === "Apply" && getApplied(program, setExpression, frame)
      ? getExpansion(program, setExpression, frame)
      : undefined;
  if (expansion) {
    return inline(program, expansion.definition, () =>
      compileFilter(program, element, expansion.definition.body, {
        ...frame,
        scope: expansion.scope,
      }),
    );
  }
  return setExpression.kind === "SetFilter" && setExpression.bound.pattern.kind === "Name"
    ? compileFilterTest(program, element, setExpression, frame)
    : undefined;
};

// TLC builds each of the sets that isn't lazy before it tests membership in any of them.
const compileMemberships = (
  program: Program,
  element: Compiled,
  sets: Expression[],
  frame: Frame,
  format: (tests: string[]) => string,
  hoisted?: HoistedValue[],
): Compiled => {
  const name = getName(program, "e");
  const named = { type: element.type, emit: () => name };
  const built: HoistedValue[] = [];
  const values = hoisted ?? built;
  const tests = sets.map((set) =>
    isStructural(program, set, frame) || isConstantExpression(program, set, frame.scope)
      ? compileMembership(program, named, set, frame, values)
      : compileSetMembership(
          program,
          named,
          hoistValue(program, compileValue(program, set, frame), set, frame, values),
        ),
  );
  return {
    type: createBool(),
    emit: () => {
      rejectClashingKeys(element.type);
      const parameters = [name, ...built.map((value) => value.name)];
      const codes = [element.emit(), ...built.map((value) => value.value.emit())];
      return `((${parameters.join(", ")}) => ${format(tests.map((test) => test.emit()))})(${codes.join(", ")})`;
    },
  };
};

const SIMPLE_EXPR = /^(?:[A-Za-z_$][A-Za-z0-9_$]*|-?\d+|true|false)$/;

const getIntegerChecks = (type: Type, name: string) => {
  const resolved = resolveType(type);
  if (resolved.kind !== "Mix") return [];
  return [isClashingScalar(resolved) ? getClashGuard(name, false) : `${name} < ${ATOM_BASE}`];
};

const compileSetMembership = (program: Program, element: Compiled, set: Compiled): Compiled => {
  unify(set.type, { kind: "Set", element: element.type });
  return {
    type: createBool(),
    emit: () => {
      rejectClashingSets(element.type);
      if (isMask(set.type, program.plains)) {
        return getMaskHasExpr(program, set.type, set.emit(), element);
      }
      const words = set.emitWords?.();
      if (words !== undefined) {
        const pool = getWidePoolIndex(set.type, program.plains);
        return `RP[${pool}].hasRecord(${words}, ${element.emit()})`;
      }
      const memberFn = getComparerHelperCode(program, element.type, "member");
      const setCode = set.emit();
      const parts =
        element.recordParts && SIMPLE_EXPR.test(setCode) ? element.recordParts() : undefined;
      if (parts !== undefined && parts.items.every((item) => SIMPLE_EXPR.test(item))) {
        const init: string[] = parts.prefix.map(String);
        const updates: string[] = [];
        const scratch = getName(program, "m");
        for (let index = 0; index < parts.items.length; index++) {
          const item = parts.items[index];
          if (item === "true" || item === "false" || /^-?\d+$/.test(item)) {
            init.push(item);
          } else {
            init.push("0");
            updates.push(`${scratch}[${parts.prefix.length + index}] = ${item}`);
          }
        }
        if (updates.length > 0) {
          program.comparers.functions.push(`const ${scratch} = [${init.join(", ")}];`);
          return withRule(
            `${memberFn}(${setCode}, [${[...parts.prefix, ...parts.items].join(", ")}])`,
            `(${updates.join(", ")}, ${memberFn}(${setCode}, ${scratch}))`,
          );
        }
      }
      return `${memberFn}(${setCode}, ${element.emit()})`;
    },
    isInfallible: () => isInfallible(element) && isInfallible(set),
  };
};

const compileSubset = (program: Program, left: Compiled, right: Compiled): Compiled => ({
  type: createBool(),
  emit: () => {
    rejectClashingSets(left.type);
    return isMask(left.type, program.plains)
      ? `((${left.emit()}) & ~(${right.emit()})) === 0`
      : `${getComparerHelperCode(program, getSetElement(left), "subset")}(${left.emit()}, ${right.emit()})`;
  },
});

const MAXIMUM_BITMAP = 1 << 20;

const getRecordBitmap = (type: Type, plains: Plain[]) => {
  if (type.kind !== "Rec" || type.shapes.length !== 1 || plains.length === 0) return undefined;
  const isScalar = type.shapes[0].every((name) => {
    const kind = resolveType(getFieldType(type, name)).kind;
    return kind === "Int" || kind === "Str" || kind === "Bool";
  });
  if (!isScalar) return undefined;
  const rows = plains.map((plain) => {
    if (Array.isArray(plain)) return plain.map(Number);
    throw UNSUPPORTED;
  });
  const fields = type.shapes[0].map((name, position) => {
    const values = rows.map((row) => row[position]);
    return {
      isBool: resolveType(getFieldType(type, name)).kind === "Bool",
      low: Math.min(...values),
      high: Math.max(...values),
      stride: 1,
    };
  });
  const size = fields.reduce((product, field) => {
    field.stride = product;
    return product * (field.high - field.low + 1);
  }, 1);
  if (size > MAXIMUM_BITMAP) return undefined;
  const bits = new Uint8Array(size);
  for (const row of rows) {
    bits[
      row.reduce(
        (index, value, position) =>
          index + (value - fields[position].low) * fields[position].stride,
        0,
      )
    ] = 1;
  }
  return { fields, bits };
};

const isPrimitive = (type: Type) =>
  ["Int", "Mix", "Str", "Bool", "Opt"].includes(resolveType(type).kind);

const getLookupCode = (program: Program, map: MapType, code: string, key: string) => {
  rejectClashingKeys(map.keys);
  if (isMapKeyMask(map.keys, program.plains)) return `H.lookupMask(${code}, ${key})`;
  const helper = isPrimitive(map.keys.element) ? "lookupScanned" : "lookup";
  return `${getComparerHelperCode(program, map.keys.element, helper)}(${code}, ${key})`;
};

const readSequence = (program: Program, type: Type, code: string) => {
  const map = getMap(type);
  if (!map) return code;
  return `H.toSequence${isMapKeyMask(map.keys, program.plains) ? "Mask" : ""}(${code})`;
};

const writeSequence = (program: Program, type: Type, code: string) => {
  const map = getMap(type);
  if (!map) return code;
  return `H.fromSequence${isMapKeyMask(map.keys, program.plains) ? "Mask" : ""}(${code})`;
};

const getFindCode = (program: Program, map: MapType, keys: string, key: string) => {
  if (isMapKeyMask(map.keys, program.plains)) return `H.findMaskKey(${keys}, ${key})`;
  const helper = isPrimitive(map.keys.element) ? "findScannedKey" : "findKey";
  return `${getComparerHelperCode(program, map.keys.element, helper)}(${keys}, ${key})`;
};

const compileFieldApplication = (program: Program, record: Compiled, field: string) =>
  compileApplication(program, record, compileConstant(program, field));

const compileField = (program: Program, record: Compiled, field: string): Compiled => {
  if (resolveType(record.type).kind === "Fn") {
    return compileFieldApplication(program, record, field);
  }
  const type = expectRecord(record.type);
  return {
    type: getFieldType(type, field),
    emit: () => {
      const resolved = resolveType(record.type);
      if (resolved.kind === "Fn") return compileFieldApplication(program, record, field).emit();
      const code = record.emit();
      const id = program.recordIds.get(code);
      if (id !== undefined && resolved.kind === "Rec") {
        const column = getColumnCode(program, resolved, field, id);
        if (column !== undefined) return column;
      }
      if (resolved.kind === "Rec" && resolved.shapes.length === 1) {
        const position = resolved.shapes[0].indexOf(field);
        return position === -1 ? "H.deopt()" : `(${code})[${position}]`;
      }
      const bound = getBinding(program, "r", code);
      const index = getFieldIndexCode(program, record.type, field, bound.name);
      if (resolved.kind === "Rec" && resolved.shapes.every((shape) => shape.includes(field))) {
        return bound.wrap(`${bound.name}[${index}]`);
      }
      return bound.wrap(`${index} >= 0 ? ${bound.name}[${index}] : H.deopt()`);
    },
  };
};

const getFieldName = (type: Type, args: Expression[]) => {
  const argument = args[0];
  const kind = resolveType(type).kind;
  return args.length === 1 && argument.kind === "String" && (kind === "Rec" || kind === "Empty")
    ? argument.value
    : undefined;
};

const getRecordFieldNames = (record: RecType) =>
  [...new Set(record.shapes.flat())].filter((name) => name !== NULL_FIELD);

const compileRecordKey = (recordType: Type, keyType: Type) => {
  const record = expectRecord(recordType);
  if (resolveType(keyType).kind === "Var") unify(keyType, createStr());
  const range = createVar();
  for (const name of getRecordFieldNames(record)) unify(range, getFieldType(record, name));
  return range;
};

const getRecordKeyCode = (
  program: Program,
  types: { record: Type; key: Type; range: Type },
  key: string,
  getFieldCode: (name: string) => string,
  missing: string,
) => {
  const record = expectRecord(types.record);
  if (resolveType(types.key).kind !== "Str") throw UNSUPPORTED;
  const names = getRecordFieldNames(record);
  const range = resolveType(types.range);
  if (names.some((name) => resolveType(getFieldType(record, name)) !== range)) throw UNSUPPORTED;
  return names.reduceRight(
    (rest, name) => `${key} === ${getAtom(program.plains, name)} ? ${getFieldCode(name)} : ${rest}`,
    missing,
  );
};

const compileRecordApplication = (
  program: Program,
  recordCode: Compiled,
  argument: Compiled,
): Compiled => {
  const range = compileRecordKey(recordCode.type, argument.type);
  return {
    type: range,
    emit: () => {
      if (resolveType(recordCode.type).kind === "Fn") {
        return compileApplication(program, recordCode, argument).emit();
      }
      const record = getBinding(program, "r", recordCode.emit());
      const key = getBinding(program, "k", argument.emit());
      const bound = { type: recordCode.type, emit: () => record.name };
      const code = getRecordKeyCode(
        program,
        { record: recordCode.type, key: argument.type, range },
        key.name,
        (name) => compileField(program, bound, name).emit(),
        "H.deopt()",
      );
      return record.wrap(key.wrap(code));
    },
  };
};

const guessFunction = (program: Program, type: Type) => {
  if (!program.isGuessing) throw UNKNOWN;
  unify(type, createMap());
};

const resolveApplied = (program: Program, type: Type) => {
  for (;;) {
    const resolved = resolveType(type);
    if (resolved.kind === "Tup") toSequence(resolved);
    else if (resolved.kind === "Var") guessFunction(program, resolved);
    else return resolved;
  }
};

const compileApplication = (
  program: Program,
  functionCode: Compiled,
  argument: Compiled,
): Compiled => {
  const type = resolveApplied(program, functionCode.type);
  if (type.kind === "Lambda") {
    unify(argument.type, type.argument);
    return { type: type.result, emit: () => `(${functionCode.emit()})(${argument.emit()})` };
  }
  if (type.kind === "Fn") {
    unify(argument.type, type.key);
    return {
      type: type.range,
      emit: () => {
        const map = getMap(type);
        if (map) return getLookupCode(program, map, functionCode.emit(), argument.emit());
        const pack = getFnPack(type, program.plains);
        if (pack !== undefined) {
          const idxCode = getIndexCode(program, type, argument.emit());
          if (/^[A-Za-z0-9_$[\]()+\- ]+$/.test(idxCode)) {
            const shift =
              pack.bits === 1
                ? `(${idxCode})`
                : pack.bits === 2
                  ? `((${idxCode}) << 1)`
                  : pack.bits === 4
                    ? `((${idxCode}) << 2)`
                    : pack.bits === 8
                      ? `((${idxCode}) << 3)`
                      : `((${idxCode}) * ${pack.bits})`;
            const read = pack.isBool
              ? `(((${functionCode.emit()} >>> (${idxCode})) & 1) !== 0)`
              : `((${functionCode.emit()} >>> ${shift}) & ${pack.mask})`;
            const idxRange = getIndexRange(program, idxCode);
            if (idxRange !== undefined && idxRange[0] >= 0 && idxRange[1] < pack.len) {
              return read;
            }
            return `((((${idxCode}) >>> 0) < ${pack.len}) ? ${read} : H.deopt())`;
          }
          const fnCode = functionCode.emit();
          if (!/\bt\b/.test(idxCode) && !mayWriteTemporary(fnCode)) {
            const tShift =
              pack.bits === 1
                ? "t"
                : pack.bits === 2
                  ? "(t << 1)"
                  : pack.bits === 4
                    ? "(t << 2)"
                    : pack.bits === 8
                      ? "(t << 3)"
                      : `(t * ${pack.bits})`;
            const read = pack.isBool
              ? `(((${fnCode} >>> t) & 1) !== 0)`
              : `((${fnCode} >>> ${tShift}) & ${pack.mask})`;
            return `(((t = (${idxCode})) >>> 0) < ${pack.len} ? ${read} : H.deopt())`;
          }
          return pack.isBool
            ? `H.packGetBool(${fnCode}, ${idxCode}, ${pack.len})`
            : `H.packGet(${fnCode}, ${idxCode}, ${pack.len}, ${pack.bits}, ${pack.mask})`;
        }
        return `((${functionCode.emit()})[${getIndexCode(program, type, argument.emit())}] ?? H.deopt())`;
      },
    };
  }
  if (type.kind === "Seq") {
    unify(argument.type, createInt());
    return {
      type: type.element,
      emit: () => {
        const map = getMap(type);
        return map
          ? getLookupCode(program, map, functionCode.emit(), argument.emit())
          : `((${functionCode.emit()})[(${argument.emit()}) - 1] ?? H.deopt())`;
      },
    };
  }
  if (type.kind === "Rec") return compileRecordApplication(program, functionCode, argument);
  const map = expectMap(type);
  if (map) {
    unify(argument.type, map.keys.element);
    return {
      type: map.values.element,
      emit: () => getLookupCode(program, map, functionCode.emit(), argument.emit()),
    };
  }
  throw UNSUPPORTED;
};

// TLC goes on once for each way that the body of an applied function holds.
const rejectSelfBranching = (
  program: Program,
  expression: Expression & { kind: "FunctionApplication" },
  frame: Frame,
) => {
  if (expression.function.kind !== "Identifier") return;
  const definition = getNamedFunction(program, expression.function.name, frame.scope);
  if (
    definition?.kind === "Function" &&
    definition.isSelfReferential === true &&
    isBranching(program, definition.body, frame.scope)
  ) {
    throw UNSUPPORTED;
  }
};

const getFunctionExpansion = (
  program: Program,
  expression: Expression & { kind: "FunctionApplication" },
  frame: Frame,
) => {
  const target = expression.function;
  if (target.kind !== "Identifier") return undefined;
  const isBound = frame.scope.has(target.name);
  const definition = getNamedFunction(program, target.name, frame.scope);
  if (!definition || isConstantLevel(definition, program.environment)) return undefined;
  if (definition.kind === "Operator") {
    const construction = definition.body;
    const isExpanded =
      definition.params.length === 0 &&
      construction.kind === "FunctionConstruction" &&
      !isRecursiveConstruction(construction) &&
      isExpandable(construction.bounds, expression.args);
    return isExpanded
      ? expandFunction(program, expression, frame, definition, construction)
      : undefined;
  }
  if (definition.isSelfReferential) return undefined;
  if (!isExpandable(definition.bounds, expression.args)) {
    if (isBound) return undefined;
    throw UNSUPPORTED;
  }
  return expandFunction(program, expression, frame, definition, definition);
};

const getNamedFunction = (
  program: Program,
  givenName: string,
  givenScope: TierScope,
): Definition | undefined => {
  let name = givenName;
  let scope = givenScope;
  for (;;) {
    const binding = scope.get(name);
    if (binding) {
      if (binding.kind === "Code" && binding.next) return undefined;
      const source = binding.kind === "Code" ? binding.source : binding;
      if (!source || source.definition.params.length > 0) return undefined;
      const body = source.definition.body;
      if (body.kind === "Identifier") {
        name = body.name;
        scope = source.scope;
        continue;
      }
      return undefined;
    }
    const global = findGlobalName(name, program.environment);
    return global?.kind === "Definition" ? global.definition : undefined;
  }
};

// TLC's Tool#getFcnContext binds a tuple's names to the elements of the function's one argument.
const isExpandable = (bounds: Bound[], args: Expression[]) =>
  bounds.length === 1 ||
  (args.length === bounds.length && bounds.every((bound) => bound.pattern.kind === "Name"));

const expandFunction = (
  program: Program,
  expression: Expression & { kind: "FunctionApplication" },
  frame: Frame,
  definition: Definition,
  construction: FunctionConstructionExpression | FunctionDefinition,
) => {
  const bounds = construction.bounds;
  const args =
    bounds.length === 1 ? [getArgument(expression.args, expression.location)] : expression.args;
  const parameters = bounds.map((bound, index) => {
    const argument = compileValue(program, args[index], frame);
    const name = getName(program, "a");
    const isInDomain = compileMembership(
      program,
      { type: argument.type, emit: () => name },
      bound.set,
      { ...frame, scope: new Map() },
    );
    const pattern = bound.pattern;
    if (pattern.kind === "Name") {
      return {
        bind: (scope: TierScope) => bindCode(scope, pattern.name, argument.type, name),
        argument,
        name,
        getDomainCode: () => isInDomain.emit(),
      };
    }
    const element: Type = createVar();
    unify(argument.type, { kind: "Seq", element });
    return {
      bind: (scope: TierScope) => bindPattern(scope, pattern.names, element, argument.type, name),
      argument,
      name,
      // TLC fails to bind the names of a tuple to an argument of another length.
      getDomainCode: () =>
        `${isInDomain.emit()} && ${readSequence(program, argument.type, name)}.length === ${pattern.names.length}`,
    };
  });
  const names = parameters.map((parameter) => parameter.name).join(", ");
  const getInnerDomainCode = () =>
    parameters.map((parameter) => `(${parameter.getDomainCode()})`).join(" && ");
  return {
    definition,
    body: construction.body,
    scope: parameters.reduce<TierScope>((scope, parameter) => parameter.bind(scope), new Map()),
    apply: (body: () => string) =>
      `((${names}) => (${getInnerDomainCode()} ? ${body()} : H.deopt()))(${parameters.map((parameter) => parameter.argument.emit()).join(", ")})`,
    declare: () =>
      `${parameters.map((parameter) => `const ${parameter.name} = ${parameter.argument.emit()};`).join(" ")} if (!(${getInnerDomainCode()})) H.deopt();`,
  };
};

// TLC applies a function to several arguments as to the tuple of them.
const getArgument = (args: Expression[], location: SourceLocation): Expression =>
  args.length === 1 ? args[0] : { kind: "Tuple", elements: args, location };

interface Step {
  index: string;
  isSparse: boolean;
  pack: FnPack | undefined;
  /** How many items the container always has. */
  size?: number;
}

const getBoundsCheck = (program: Program, step: Step, index: string, length: string) => {
  const literal = /^\d+$/.test(step.index) ? Number(step.index) : undefined;
  const range =
    literal === undefined ? getIndexRange(program, step.index) : ([literal, literal] as const);
  const isInside =
    step.size !== undefined && range !== undefined && range[0] >= 0 && range[1] < step.size;
  return isInside ? "" : ` if (${index} < 0 || ${index} >= ${length}) H.deopt();`;
};

const getFunctionStep = (program: Program, type: FnType, key: Compiled): Step => ({
  index: getIndexCode(program, type, key.emit()),
  isSparse: false,
  pack: getFnPack(type, program.plains),
  size: type.domain.length,
});

const usesExceptAt = (expression: Expression): boolean => {
  if (expression.kind === "ExceptAt") return true;
  if (expression.kind === "Except") return usesExceptAt(expression.function);
  const children = getChildren(expression);
  for (let index = 0; index < children.length; index++) {
    if (usesExceptAt(children[index])) return true;
  }
  return false;
};

const isSameRead = (left: Expression, right: Expression): boolean => {
  if (left.kind === "Identifier" && right.kind === "Identifier") {
    return left.name === right.name;
  }
  if (left.kind === "Number" && right.kind === "Number") return left.value === right.value;
  if (left.kind === "String" && right.kind === "String") return left.value === right.value;
  if (left.kind === "FieldAccess" && right.kind === "FieldAccess") {
    return left.field === right.field && isSameRead(left.record, right.record);
  }
  return (
    left.kind === "FunctionApplication" &&
    right.kind === "FunctionApplication" &&
    isSameRead(left.function, right.function) &&
    left.args.length === right.args.length &&
    left.args.every((argument, index) => isSameRead(argument, right.args[index]))
  );
};

const isSamePathStep = (left: ExceptPathStep, right: ExceptPathStep) => {
  if (left.kind === "Field" || right.kind === "Field") {
    return left.kind === "Field" && right.kind === "Field" && left.name === right.name;
  }
  return (
    left.args.length === right.args.length &&
    left.args.every((argument, index) => isSameRead(argument, right.args[index]))
  );
};

const compileExcept = (
  program: Program,
  expression: Expression & { kind: "Except" },
  frame: Frame,
): Compiled => {
  const base = compileValue(program, expression.function, frame);
  const updates = expression.updates.map((update, position) => {
    const steps: ((container: string) => Step)[] = [];
    const leaf = update.path.reduce<Type>((type, step) => {
      const resolved = resolveType(type);
      const field = step.kind === "Field" ? step.name : getFieldName(type, step.args);
      if (field !== undefined) {
        if (resolved.kind === "Fn") unify(resolved.key, createText());
        const range =
          resolved.kind === "Fn" ? resolved.range : getFieldType(expectRecord(type), field);
        steps.push((container) => {
          const current = resolveType(type);
          if (current.kind === "Fn") {
            return getFunctionStep(program, current, compileConstant(program, field));
          }
          return {
            index: getFieldIndexCode(program, type, field, container),
            isSparse: false,
            pack: undefined,
            size:
              current.kind === "Rec" && current.shapes.length === 1
                ? current.shapes[0].length
                : undefined,
          };
        });
        return range;
      }
      if (step.kind === "Field") throw UNSUPPORTED;
      if (resolved.kind === "Var") guessFunction(program, type);
      const place =
        step.args.length === 1 && step.args[0].kind === "Number" ? step.args[0].value : 0;
      if (resolved.kind === "Tup" && place >= 1 && place <= resolved.elements.length) {
        steps.push(() => {
          const tuple = resolveType(type);
          if (tuple.kind === "Tup" && (tuple.isNullable || place > tuple.minimum))
            throw UNSUPPORTED;
          return { index: String(place - 1), isSparse: false, pack: undefined };
        });
        return resolved.elements[place - 1];
      }
      const argument = compileValue(program, getArgument(step.args, expression.location), frame);
      if (resolved.kind === "Rec") {
        const range = compileRecordKey(type, argument.type);
        steps.push((container) => {
          const current = resolveType(type);
          if (current.kind === "Fn") return getFunctionStep(program, current, argument);
          const key = getBinding(program, "k", argument.emit());
          const code = getRecordKeyCode(
            program,
            { record: type, key: argument.type, range },
            key.name,
            (name) => getFieldIndexCode(program, type, name, container),
            "-1",
          );
          return { index: key.wrap(code), isSparse: false, pack: undefined };
        });
        return range;
      }
      const known = resolveType(type);
      if (known.kind === "Fn" || known.kind === "Map") {
        unify(argument.type, known.kind === "Fn" ? known.key : known.keys.element);
        steps.push((container) => {
          const map = getMap(type);
          if (map) {
            return {
              index: getFindCode(program, map, `${container}[0]`, argument.emit()),
              isSparse: true,
              pack: undefined,
            };
          }
          if (known.kind === "Fn") return getFunctionStep(program, known, argument);
          throw UNSUPPORTED;
        });
        return known.kind === "Fn" ? known.range : known.values.element;
      }
      unify(argument.type, createInt());
      if (known.kind === "Seq") {
        steps.push((container) => {
          const map = getMap(type);
          return map
            ? {
                index: getFindCode(program, map, `${container}[0]`, argument.emit()),
                isSparse: true,
                pack: undefined,
              }
            : { index: `(${argument.emit()}) - 1`, isSparse: false, pack: undefined };
        });
        return known.element;
      }
      throw UNSUPPORTED;
    }, base.type);
    const old = getName(program, "o");
    const value = expectType(
      compileValue(program, update.value, {
        ...frame,
        scope: withBinding(frame.scope, "@", {
          kind: "Code",
          compiled: { type: leaf, emit: () => old, isInfallible: () => true },
          source: {
            kind: "Operator",
            definition: {
              kind: "Operator",
              name: "@",
              params: [],
              body: getExceptAtExpression(expression, position),
              isLocal: true,
              isRecursive: false,
              location: expression.location,
            },
            scope: frame.scope,
          },
          domain: undefined,
        }),
      }),
      leaf,
    );
    return { steps, old, value };
  });
  const isShareable = !isExpressionImpure([expression], program.environment, "any");
  const emitKept = () => {
    const paths = expression.updates.map((update) => update.path);
    const depth = paths[0].length - 1;
    const isShared =
      isShareable &&
      expression.updates.every(
        (update, position) =>
          position === 0 ||
          (!usesExceptAt(update.value) &&
            update.path.length === depth + 1 &&
            update.path.every(
              (step, index) => index === depth || isSamePathStep(step, paths[0][index]),
            )),
      );
    if (!isShared) return undefined;
    const result = getName(program, "x");
    const reads: string[] = [];
    const copies: string[] = [];
    const root = getName(program, "s");
    let source = root;
    let copied = `${root}.slice()`;
    let slot: string | undefined;
    reads.push(`const ${source} = (${base.emit()});`);
    const enter = (located: Step) => {
      const container = slot === undefined ? result : getName(program, "z");
      copies.push(`const ${container} = ${copied};`);
      if (slot !== undefined) copies.push(`${slot} = ${container};`);
      if (!located.isSparse) return { values: source, target: container };
      const values = getName(program, "y");
      const target = getName(program, "y");
      reads.push(`const ${values} = ${source}[1];`);
      copies.push(`const ${target} = ${container}[1].slice(); ${container}[1] = ${target};`);
      return { values, target };
    };
    for (const step of updates[0].steps.slice(0, depth)) {
      const located = step(source);
      if (located.pack !== undefined) return undefined;
      const entered = enter(located);
      const index = getName(program, "i");
      const bounds = getBoundsCheck(program, located, index, `${entered.values}.length`);
      reads.push(`const ${index} = ${located.index};${bounds}`);
      source = getName(program, "z");
      reads.push(`const ${source} = ${entered.values}[${index}];`);
      slot = `${entered.target}[${index}]`;
      copied = `${slot}.slice()`;
    }
    const tests: string[] = [];
    const writes: string[] = [];
    let entered: ReturnType<typeof enter> | undefined;
    for (const [position, update] of updates.entries()) {
      const located = update.steps[depth](source);
      if (located.pack !== undefined) return undefined;
      entered ??= enter(located);
      const index = getName(program, "i");
      const value = getName(program, "e");
      const item = `${entered.values}[${index}]`;
      const bounds = getBoundsCheck(program, located, index, `${entered.values}.length`);
      const isOldRead = usesExceptAt(expression.updates[position].value);
      reads.push(
        `const ${index} = ${located.index};${bounds}`,
        isOldRead ? `const ${update.old} = ${item};` : "",
        `const ${value} = ${update.value.emit()};`,
      );
      tests.push(`${item} === ${value}`);
      writes.push(`${entered.target}[${index}] = ${value};`);
    }
    return `(() => { ${reads.join(" ")} if (${tests.join(" && ")}) return ${root}; ${copies.join(" ")} ${writes.join(" ")} return ${result}; })()`;
  };
  return {
    type: base.type,
    emit: () => {
      if (updates.length === 1 && updates[0].steps.length === 1) {
        const update = updates[0];
        const source = getName(program, "s");
        const located = update.steps[0](source);
        const index = getName(program, "i");
        const nextValue = getName(program, "e");
        const result = getName(program, "x");
        if (!located.isSparse && located.pack !== undefined) {
          const pack = located.pack;
          if (
            !usesExceptAt(expression.updates[0].value) &&
            !located.index.includes(source) &&
            isInfallible(update.value)
          ) {
            if (pack.isBool) {
              return `H.packSetBool(${base.emit()}, ${located.index}, ${update.value.emit()}, ${pack.len})`;
            }
            const baseCode = base.emit();
            const valCode = update.value.emit();
            const idxCode = located.index;
            const valNum = Number(valCode);
            const bitShift =
              pack.bits === 1
                ? 0
                : pack.bits === 2
                  ? 1
                  : pack.bits === 4
                    ? 2
                    : pack.bits === 8
                      ? 3
                      : -1;
            if (
              /^v\d+$/.test(baseCode) &&
              /^\d+$/.test(valCode) &&
              valNum >= 0 &&
              valNum <= pack.mask &&
              !/\bt\b/.test(idxCode)
            ) {
              const idxRange = getIndexRange(program, idxCode);
              if (idxRange !== undefined && idxRange[0] >= 0 && idxRange[1] < pack.len) {
                const directShift =
                  bitShift === 0
                    ? `(${idxCode})`
                    : bitShift > 0
                      ? `((${idxCode}) << ${bitShift})`
                      : `((${idxCode}) * ${pack.bits})`;
                return `((${baseCode} & ~(${pack.mask} << ${directShift})) | (${valNum} << ${directShift}))`;
              }
              const shiftExpr =
                bitShift === 0 ? "t" : bitShift > 0 ? `(t << ${bitShift})` : `(t * ${pack.bits})`;
              return `(((t = (${idxCode})) >>> 0) < ${pack.len} ? ((${baseCode} & ~(${pack.mask} << ${shiftExpr})) | (${valNum} << ${shiftExpr})) : H.deopt())`;
            }
            return `H.packSet(${baseCode}, ${idxCode}, ${valCode}, ${pack.len}, ${pack.bits}, ${pack.mask})`;
          }
          if (pack.isBool) {
            return `(() => { const ${source} = (${base.emit()}); const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${pack.len}) H.deopt(); const ${update.old} = ((${source} >>> ${index}) & 1) !== 0; const ${nextValue} = ${update.value.emit()}; return ${nextValue} ? ${source} | (1 << ${index}) : ${source} & ~(1 << ${index}); })()`;
          }
          const shift = getName(program, "k");
          return `(() => { const ${source} = (${base.emit()}); const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${pack.len}) H.deopt(); const ${shift} = ${index} * ${pack.bits}; const ${update.old} = (${source} >>> ${shift}) & ${pack.mask}; const ${nextValue} = ${update.value.emit()}; if (${nextValue} < 0 || ${nextValue} > ${pack.mask}) H.fnWide(); return (${source} & ~(${pack.mask} << ${shift})) | (${nextValue} << ${shift}); })()`;
        }
        if (!located.isSparse) {
          if (
            !usesExceptAt(expression.updates[0].value) &&
            !located.index.includes(source) &&
            isInfallible(update.value)
          ) {
            return `H.setAt(${base.emit()}, ${located.index}, ${update.value.emit()})`;
          }
          return `(() => { const ${source} = (${base.emit()}); const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${source}.length) H.deopt(); const ${update.old} = ${source}[${index}]; const ${nextValue} = ${update.value.emit()}; if (${update.old} === ${nextValue}) return ${source}; const ${result} = ${source}.slice(); ${result}[${index}] = ${nextValue}; return ${result}; })()`;
        }
        const values = getName(program, "y");
        return `(() => { const ${source} = (${base.emit()}); const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${source}[1].length) H.deopt(); const ${update.old} = ${source}[1][${index}]; const ${nextValue} = ${update.value.emit()}; if (${update.old} === ${nextValue}) return ${source}; const ${result} = ${source}.slice(); const ${values} = ${result}[1].slice(); ${result}[1] = ${values}; ${values}[${index}] = ${nextValue}; return ${result}; })()`;
      }
      const rootPack = getFnPack(base.type, program.plains);
      if (rootPack !== undefined) {
        const result = getName(program, "x");
        const statements = updates.map((update) => {
          if (update.steps.length !== 1) throw UNSUPPORTED;
          const located = update.steps[0](result);
          const index = getName(program, "i");
          const nextValue = getName(program, "e");
          if (rootPack.isBool) {
            return `{ const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${rootPack.len}) H.deopt(); const ${update.old} = ((${result} >>> ${index}) & 1) !== 0; const ${nextValue} = ${update.value.emit()}; ${result} = ${nextValue} ? ${result} | (1 << ${index}) : ${result} & ~(1 << ${index}); }`;
          }
          const shift = getName(program, "k");
          return `{ const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${rootPack.len}) H.deopt(); const ${shift} = ${index} * ${rootPack.bits}; const ${update.old} = (${result} >>> ${shift}) & ${rootPack.mask}; const ${nextValue} = ${update.value.emit()}; if (${nextValue} < 0 || ${nextValue} > ${rootPack.mask}) H.fnWide(); ${result} = (${result} & ~(${rootPack.mask} << ${shift})) | (${nextValue} << ${shift}); }`;
        });
        return `(() => { let ${result} = (${base.emit()}); ${statements.join(" ")} return ${result}; })()`;
      }
      const kept = emitKept();
      if (kept !== undefined) return kept;
      const result = getName(program, "x");
      let shared: string | undefined;
      const getOldCode = (position: number, target: string) =>
        usesExceptAt(expression.updates[position].value)
          ? `const ${updates[position].old} = ${target}; `
          : "";
      const statements: string[] = [];
      for (const [position, update] of updates.entries()) {
        const path = expression.updates[position].path;
        const earlier = position > 0 ? expression.updates[position - 1].path : [];
        const isShared =
          shared !== undefined &&
          path.length === earlier.length &&
          path.every(
            (step, index) => index === path.length - 1 || isSamePathStep(step, earlier[index]),
          );
        if (isShared && shared !== undefined) {
          const located = update.steps[update.steps.length - 1](shared);
          if (!located.isSparse && located.pack === undefined) {
            const index = getName(program, "i");
            const target = `${shared}[${index}]`;
            const code = `{ const ${index} = ${located.index};${getBoundsCheck(program, located, index, `${shared}.length`)} ${getOldCode(position, target)}${target} = ${update.value.emit()}; }`;
            const block = statements[statements.length - 1];
            statements[statements.length - 1] = `${block.slice(0, -1)}${code} }`;
            continue;
          }
        }
        shared = undefined;
        const prefix = update.steps
          .slice(0, -1)
          .reduce<{ code: string; target: string | undefined }>(
            (current, step) => {
              const container = current.target === undefined ? result : getName(program, "z");
              const copy =
                current.target === undefined
                  ? ""
                  : `const ${container} = ${current.target}.slice(); ${current.target} = ${container}; `;
              const located = step(container);
              const values = located.isSparse ? getName(program, "y") : container;
              const copyValues = located.isSparse
                ? `const ${values} = ${container}[1].slice(); ${container}[1] = ${values}; `
                : "";
              const index = getName(program, "i");
              return {
                code: `${current.code}${copy}${copyValues}const ${index} = ${located.index};${getBoundsCheck(program, located, index, `${values}.length`)} `,
                target: `${values}[${index}]`,
              };
            },
            { code: "", target: undefined },
          );
        const lastStep = update.steps[update.steps.length - 1];
        const container = prefix.target === undefined ? result : getName(program, "z");
        const located = lastStep(container);
        if (!located.isSparse && located.pack !== undefined && prefix.target !== undefined) {
          const pack = located.pack;
          const index = getName(program, "i");
          const nextValue = getName(program, "e");
          if (pack.isBool) {
            statements.push(
              `{ ${prefix.code}const ${container} = ${prefix.target}; const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${pack.len}) H.deopt(); const ${update.old} = ((${container} >>> ${index}) & 1) !== 0; const ${nextValue} = ${update.value.emit()}; ${prefix.target} = ${nextValue} ? ${container} | (1 << ${index}) : ${container} & ~(1 << ${index}); }`,
            );
            continue;
          }
          const shift = getName(program, "k");
          statements.push(
            `{ ${prefix.code}const ${container} = ${prefix.target}; const ${index} = ${located.index}; if (${index} < 0 || ${index} >= ${pack.len}) H.deopt(); const ${shift} = ${index} * ${pack.bits}; const ${update.old} = (${container} >>> ${shift}) & ${pack.mask}; const ${nextValue} = ${update.value.emit()}; if (${nextValue} < 0 || ${nextValue} > ${pack.mask}) H.fnWide(); ${prefix.target} = (${container} & ~(${pack.mask} << ${shift})) | (${nextValue} << ${shift}); }`,
          );
          continue;
        }
        if (isShareable && !located.isSparse && prefix.target !== undefined) shared = container;
        const copy =
          prefix.target === undefined
            ? ""
            : `const ${container} = ${prefix.target}.slice(); ${prefix.target} = ${container}; `;
        const values = located.isSparse ? getName(program, "y") : container;
        const copyValues = located.isSparse
          ? `const ${values} = ${container}[1].slice(); ${container}[1] = ${values}; `
          : "";
        const index = getName(program, "i");
        const target = `${values}[${index}]`;
        statements.push(
          `{ ${prefix.code}${copy}${copyValues}const ${index} = ${located.index};${getBoundsCheck(program, located, index, `${values}.length`)} ${getOldCode(position, target)}${target} = ${update.value.emit()}; }`,
        );
      }
      return `(() => { const ${result} = (${base.emit()}).slice(); ${statements.join(" ")} return ${result}; })()`;
    },
    emitEqualTo: (other) => {
      const resolved = closeType(base.type);
      if (
        updates.length !== 1 ||
        updates[0].steps.length !== 1 ||
        (resolved.kind !== "Fn" && resolved.kind !== "Seq") ||
        getMap(resolved) ||
        getFnPack(resolved, program.plains) !== undefined
      )
        return undefined;
      const update = updates[0];
      const element = resolved.kind === "Fn" ? resolved.range : resolved.element;
      const left = getName(program, "t");
      const right = getName(program, "x");
      const index = getName(program, "i");
      const value = getName(program, "e");
      const position = getName(program, "j");
      const same = getSameCode(
        program,
        element,
        `${left}[${position}]`,
        `${position} === ${index} ? ${value} : ${right}[${position}]`,
      );
      return `(() => { const ${left} = (${other}); const ${right} = (${base.emit()}); const ${index} = ${update.steps[0](right).index}; if (${index} < 0 || ${index} >= ${right}.length) H.deopt(); const ${update.old} = ${right}[${index}]; const ${value} = ${update.value.emit()}; if (${left}.length !== ${right}.length) return false; for (let ${position} = 0; ${position} < ${right}.length; ${position}++) { if (!(${same})) return false; } return true; })()`;
    },
  };
};

const ARITHMETIC = new Map([
  ["+", "H.add"],
  ["-", "H.subtract"],
  ["*", "H.multiply"],
  ["^", "H.power"],
  ["%", "H.modulo"],
  ["\\div", "H.divide"],
]);

const BITWISE_OPERATIONS = new Map([
  ["And", "&"],
  ["Or", "|"],
  ["Xor", "^"],
]);

const COMPARISONS = new Map([
  ["<", "<"],
  ["<=", "<="],
  ["=<", "<="],
  ["\\leq", "<="],
  [">", ">"],
  [">=", ">="],
  ["\\geq", ">="],
]);

const STRICT_OPERATORS = new Set([...ARITHMETIC.keys(), ...COMPARISONS.keys(), "=", "#", "/="]);

const SET_OPERATIONS = new Map<string, { mask: string; helper: ComparerHelper }>([
  ["\\cup", { mask: "|", helper: "union" }],
  ["\\union", { mask: "|", helper: "union" }],
  ["\\cap", { mask: "&", helper: "intersect" }],
  ["\\intersect", { mask: "&", helper: "intersect" }],
  ["\\", { mask: "& ~", helper: "difference" }],
]);

const getExtremeItem = (program: Program, expression: Expression & { kind: "Choose" }) => {
  const body = expression.body;
  const set = expression.set;
  const environment = program.environment;
  if (environment.coverage || set?.kind !== "Identifier" || body.kind !== "Forall")
    return undefined;
  const test = body.body;
  const bound = body.bounds[0];
  const isSameSet =
    body.bounds.length === 1 && bound.set.kind === "Identifier" && bound.set.name === set.name;
  if (!isSameSet || test.kind !== "Apply" || test.args.length !== 2) return undefined;
  if (expression.pattern.kind !== "Name" || bound.pattern.kind !== "Name") return undefined;
  const chosen = expression.pattern.name;
  const other = bound.pattern.name;
  const names = test.args.map((side) => (side.kind === "Identifier" ? side.name : undefined));
  const isForward = names[0] === chosen && names[1] === other;
  const isBackward = names[0] === other && names[1] === chosen;
  if (chosen === other || (!isForward && !isBackward)) return undefined;
  const isDefined =
    isLocallyResolved(test) || findGlobalName(test.operator, environment)?.kind === "Definition";
  const operator = COMPARISONS.get(test.operator);
  if (isDefined || (operator !== ">=" && operator !== "<=")) return undefined;
  return (operator === ">=") === isForward ? "last" : "first";
};

const compileBuiltin = (
  program: Program,
  expression: Expression & { kind: "Apply" },
  frame: Frame,
): Compiled => {
  const args = expression.args;
  // TLC takes an operator the model overrides with a value as that value, without its arguments.
  const global = program.environment.substitutions.has(expression.operator)
    ? findGlobalName(expression.operator, program.environment)
    : undefined;
  if (global?.kind === "Value") return compileConstant(program, global.value);
  const operator = getBuiltinName(expression.operator, program.environment);
  // TLC's TLCEval enumerates its argument, which the tier's values already are.
  if (args.length === 1 && isBuiltin(program, frame, expression.operator, "TLCEval")) {
    return compileValue(program, args[0], frame);
  }
  if (args.length === 2 && (operator === "\\in" || operator === "\\notin")) {
    const test = compileMembership(program, compileValue(program, args[0], frame), args[1], frame);
    return operator === "\\in"
      ? test
      : {
          type: createBool(),
          emit: () => `!(${test.emit()})`,
          isInfallible: () => isInfallible(test),
        };
  }
  const domain = args[0];
  if (
    operator === "Cardinality" &&
    args.length === 1 &&
    domain.kind === "Apply" &&
    domain.operator === "DOMAIN" &&
    domain.args.length === 1
  ) {
    const target = compileValue(program, domain.args[0], frame);
    return {
      type: createInt(),
      emit: () => {
        const resolved = closeType(target.type);
        const code = target.emit();
        if (resolved.kind === "Seq") return `(${code}).length`;
        if (resolved.kind === "Fn") return `(${code}, ${resolved.domain.length})`;
        if (resolved.kind === "Map") {
          return isMapKeyMask(resolved.keys, program.plains)
            ? `H.count((${code})[0])`
            : `(${code})[0].length`;
        }
        if (resolved.kind !== "Rec" || getShapeIndex(resolved, [NULL_FIELD]) !== -1) {
          throw UNSUPPORTED;
        }
        const sizes = resolved.shapes.map((shape) => shape.length);
        return resolved.shapes.length === 1
          ? `(${code}, ${sizes[0]})`
          : `${addConstant(program, sizes)}[(${code})[0]]`;
      },
    };
  }
  if (operator === "DOMAIN" && args.length === 1) {
    const target = compileValue(program, args[0], frame);
    const keys = compileKeys(target);
    if (keys) return keys;
    const resolved = resolveType(target.type);
    if (resolved.kind !== "Seq" && resolved.kind !== "Fn") throw UNSUPPORTED;
    const type: SetType = {
      kind: "Set",
      element: resolved.kind === "Fn" ? resolved.key : createInt(true),
    };
    return {
      type,
      emit: () => {
        const current = resolveType(target.type);
        if (current.kind === "Map") return `(${target.emit()})[0]`;
        if (current.kind === "Fn") {
          const innerDomain = toPlain(createSet(current.domain), type, program.plains);
          return `(${target.emit()}, ${getPlainCode(program, innerDomain)})`;
        }
        return `H.${isMask(type, program.plains) ? "range" : "interval"}(1, (${target.emit()}).length)`;
      },
    };
  }
  if (operator === ":>" && args.length === 2) {
    const key = compileValue(program, args[0], frame);
    const value = compileValue(program, args[1], frame);
    const type = createMap();
    unify(type.keys.element, key.type);
    unify(type.values.element, value.type);
    return {
      type,
      emit: () =>
        `[${isMapKeyMask(type.keys, program.plains) ? `H.bit(${key.emit()})` : `[${key.emit()}]`}, [${value.emit()}]]`,
    };
  }
  // TLC's f @@ g takes the value of f where both are defined.
  if (operator === "@@" && args.length === 2) {
    const [left, right] = args.map((argument) => compileValue(program, argument, frame));
    const getRecords = () =>
      [left, right]
        .map((side) => resolveType(side.type))
        .filter((record): record is RecType => record.kind === "Rec" && record.shapes.length === 1);
    const records = getRecords();
    // TLC merges two records into a function from their field names, which equals the record.
    if (records.length === 2) {
      const shapes = records.map((record) => record.shapes[0]);
      const names = [...new Set(shapes.flat())].sort((leftName, rightName) =>
        leftName < rightName ? -1 : 1,
      );
      const sources = names.map((name) => {
        const side = shapes[0].includes(name) ? 0 : 1;
        return { side, position: shapes[side].indexOf(name) };
      });
      const type = createRecord(
        names,
        sources.map((source, index) => getFieldType(records[source.side], names[index])),
      );
      const sides = [getName(program, "l"), getName(program, "r")];
      return {
        type,
        emit: () => {
          const current = getRecords();
          if (
            current.length !== 2 ||
            current.some((record, index) => getShapeIndex(record, shapes[index]) !== 0)
          ) {
            throw UNSUPPORTED;
          }
          const items = sources.map((source) => `${sides[source.side]}[${source.position}]`);
          return `((${sides.join(", ")}) => ${getRecordCode(program, type, names, items)})(${left.emit()}, ${right.emit()})`;
        },
      };
    }
    const type = createMap();
    for (const side of [left, right]) unify(side.type, type);
    return {
      type,
      emit: () =>
        isMapKeyMask(type.keys, program.plains)
          ? `H.combineMasks(${left.emit()}, ${right.emit()})`
          : `${getComparerHelperCode(program, type.keys.element, "combine")}(${left.emit()}, ${right.emit()})`,
    };
  }
  if (operator === "Assert" && args.length === 2) {
    const condition = expectBool(compileValue(program, args[0], frame));
    const message = compileValue(program, args[1], frame);
    return {
      type: createBool(),
      emit: () =>
        isInfallible(message)
          ? `((${condition.emit()}) || H.deopt())`
          : `((${condition.emit()}) ? ((${message.emit()}), true) : H.deopt())`,
    };
  }
  if ((operator === "Print" && args.length === 2) || (operator === "PrintT" && args.length === 1)) {
    const type = operator === "Print" ? compileValue(program, args[1], frame).type : createBool();
    return { type, emit: () => "H.deopt()" };
  }
  if (operator === "SelectSeq" && args.length === 2) {
    const sequence = compileValue(program, args[0], frame);
    const element: Type = createVar();
    unify(sequence.type, { kind: "Seq", element });
    const binding = getOperatorArgument(program, args[1], frame, 1);
    if (binding.definition.params.length !== 1) throw UNSUPPORTED;
    const name = getName(program, "e");
    const scope = bindCode(binding.scope, binding.definition.params[0].name, element, name);
    const test = inline(program, binding.definition, () =>
      expectBool(compileValue(program, binding.definition.body, { ...frame, scope })),
    );
    return {
      type: sequence.type,
      emit: () =>
        writeSequence(
          program,
          sequence.type,
          `(${readSequence(program, sequence.type, sequence.emit())}).filter((${name}) => ${test.emit()})`,
        ),
    };
  }
  if (operator === "SortSeq" && args.length === 2) {
    const sequence = compileValue(program, args[0], frame);
    const element: Type = createVar();
    unify(sequence.type, { kind: "Seq", element });
    const binding = getOperatorArgument(program, args[1], frame, 2);
    const params = binding.definition.params;
    if (params.length !== 2) throw UNSUPPORTED;
    const left = getName(program, "e");
    const right = getName(program, "e");
    const scope = bindCode(
      bindCode(binding.scope, params[0].name, element, left),
      params[1].name,
      element,
      right,
    );
    const isBefore = inline(program, binding.definition, () =>
      expectBool(compileValue(program, binding.definition.body, { ...frame, scope })),
    );
    return {
      type: sequence.type,
      emit: () =>
        writeSequence(
          program,
          sequence.type,
          `H.sortSeq(${readSequence(program, sequence.type, sequence.emit())}, (${left}, ${right}) => ${isBefore.emit()})`,
        ),
    };
  }
  const isSubSeq = (argument: Expression): argument is ApplyExpression =>
    argument.kind === "Apply" &&
    argument.args.length === 3 &&
    isBuiltin(program, frame, argument.operator, "SubSeq");
  if ((operator === "=" || operator === "#" || operator === "/=") && args.every(isSubSeq)) {
    const element = createVar();
    const ranges = args.map((argument) => {
      const [sequence, start, end] = argument.args.map((inner) =>
        compileValue(program, inner, frame),
      );
      unify(sequence.type, { kind: "Seq", element });
      const first = expectInt(start);
      const last = expectInt(end);
      return () =>
        `${readSequence(program, sequence.type, sequence.emit())}, ${first.emit()}, ${last.emit()}`;
    });
    return {
      type: createBool(),
      emit: () =>
        `${operator === "=" ? "" : "!"}H.sameSubSeqs(${ranges.map((range) => range()).join(", ")})`,
    };
  }
  // TLC's isSubsetEq tests each element for membership in the other set, which needn't be enumerable.
  if (
    operator === "\\subseteq" &&
    args.length === 2 &&
    isUnenumerableConstant(program, args[1], frame)
  ) {
    const name = "@subseteq";
    const location = expression.location;
    return compileValue(
      program,
      {
        kind: "Forall",
        bounds: [{ pattern: { kind: "Name", name }, set: args[0] }],
        body: {
          kind: "Apply",
          operator: "\\in",
          args: [{ kind: "Identifier", name, location }, args[1]],
          location,
        },
        location,
      },
      frame,
    );
  }
  const set = args[0];
  const singleton = args[1];
  if (
    operator === "\\" &&
    singleton?.kind === "SetEnumeration" &&
    singleton.elements.length === 1
  ) {
    const left = compileValue(program, set, frame);
    const element = getSetElement(left);
    const right = expectType(compileValue(program, singleton.elements[0], frame), element);
    return withWords(program, "withoutRecord", left, right, (leftCode) =>
      isMask(left.type, program.plains)
        ? `((${leftCode}) & ~${getMaskExcludeExpr(program, left.type, right)})`
        : `${getComparerHelperCode(program, element, "exclude")}(${leftCode}, ${right.emit()})`,
    );
  }
  if (operator === "\\cup" || operator === "\\union") {
    if (singleton?.kind === "SetEnumeration" && singleton.elements.length === 1) {
      const left = compileValue(program, set, frame);
      const element = getSetElement(left);
      const item = expectType(compileValue(program, singleton.elements[0], frame), element);
      return withWords(program, "withRecord", left, item, (leftCode) =>
        isMask(left.type, program.plains)
          ? `((${leftCode}) | ${getMaskBitExpr(program, left.type, item)})`
          : `${getComparerHelperCode(program, element, "union")}Add(${leftCode}, ${item.emit()})`,
      );
    }
    if (set?.kind === "SetEnumeration" && set.elements.length === 1 && singleton) {
      const right = compileValue(program, singleton, frame);
      const element = getSetElement(right);
      const item = expectType(compileValue(program, set.elements[0], frame), element);
      return withWords(program, "withRecord", right, item, (rightCode) =>
        isMask(right.type, program.plains)
          ? `(${getMaskBitExpr(program, right.type, item)} | (${rightCode}))`
          : `${getComparerHelperCode(program, element, "union")}Add(${rightCode}, ${item.emit()})`,
      );
    }
  }
  const interval = args[1];
  if (
    operator === "\\subseteq" &&
    interval?.kind === "Apply" &&
    isBuiltin(program, frame, interval.operator, "..")
  ) {
    const left = compileValue(program, set, frame);
    unify(left.type, { kind: "Set", element: createInt() });
    const [low, high] = interval.args.map((argument) =>
      expectInt(compileValue(program, argument, frame)),
    );
    return {
      type: createBool(),
      emit: () =>
        isMask(left.type, program.plains)
          ? `((${left.emit()}) & ~H.range(${low.emit()}, ${high.emit()})) === 0`
          : `H.isSubsetOfInterval(${left.emit()}, ${low.emit()}, ${high.emit()})`,
    };
  }
  const values = args.map((argument) => compileValue(program, argument, frame));
  // TLC evaluates all four arguments of Bitwise's And, Or and Xor, which compute from the first two.
  const bitwise = BITWISE_OPERATIONS.get(operator);
  if (bitwise && values.length === 4) {
    const [left, right, position, mask] = values.map(expectInt);
    return {
      type: createInt(),
      emit: () =>
        `(${position.emit()}, ${mask.emit()}, (${left.emit()}) ${bitwise} (${right.emit()}))`,
    };
  }
  if (operator === "Not" && values.length === 1) {
    const integer = expectInt(values[0]);
    return { type: createInt(), emit: () => `H.invertBits(${integer.emit()})` };
  }
  if (operator === "shiftR" && values.length === 2) {
    return binary(
      expectInt(values[0]),
      expectInt(values[1]),
      createInt(),
      (leftCode, rightCode) => `H.shiftRight(${leftCode}, ${rightCode})`,
    );
  }
  if (operator === "SubSeq" && values.length === 3) {
    const sequence = values[0];
    const start = values[1];
    const end = values[2];
    unify(sequence.type, { kind: "Seq", element: createVar() });
    const first = expectInt(start);
    const last = expectInt(end);
    return {
      type: sequence.type,
      emit: () =>
        writeSequence(
          program,
          sequence.type,
          `H.subSeq(${readSequence(program, sequence.type, sequence.emit())}, ${first.emit()}, ${last.emit()})`,
        ),
    };
  }
  if (values.length === 2) {
    const left = values[0];
    const right = values[1];
    if (operator === "=" || operator === "#" || operator === "/=") {
      const isEqual = operator === "=";
      const leftKind = resolveType(left.type).kind;
      const rightKind = resolveType(right.type).kind;
      // TLC finds a tuple unequal to a record of another size, and a record unequal to <<>>.
      if (leftKind === "Seq" && rightKind === "Rec") {
        return binary(left, right, createBool(), (leftCode, rightCode) => {
          const count = getFieldCountCode(program, right.type, rightCode);
          return `${isEqual ? "" : "!"}((${readSequence(program, left.type, leftCode)}).length !== ${count} ? false : H.deopt())`;
        });
      }
      if (leftKind === "Rec" && rightKind === "Seq") {
        return binary(
          left,
          right,
          createBool(),
          (leftCode, rightCode) =>
            `(${leftCode}, ${isEqual ? "" : "!"}((${readSequence(program, right.type, rightCode)}).length === 0 ? false : H.deopt()))`,
        );
      }
      unify(left.type, right.type);
      const empty = [args[0], args[1]].findIndex(
        (argument) =>
          (argument.kind === "Tuple" || argument.kind === "SetEnumeration") &&
          argument.elements.length === 0,
      );
      if (empty !== -1) {
        const other = values[1 - empty];
        return {
          type: createBool(),
          emit: () => {
            const resolved = closeType(other.type);
            if (resolved.kind === "Rec") {
              return `${isEqual ? "" : "!"}H.same(${other.emit()}, ${getEmptyRecordCode(program, resolved)})`;
            }
            if (resolved.kind === "Set" && isMask(resolved, program.plains)) {
              return `(${other.emit()}) ${isEqual ? "===" : "!=="} 0`;
            }
            const size =
              resolved.kind === "Map" ? `(${other.emit()})[1].length` : getSizeCode(other);
            return `${size} ${isEqual ? "===" : "!=="} 0`;
          },
        };
      }
      const constant = [args[0], args[1]].findIndex(
        (argument) =>
          argument.kind === "Tuple" && isConstantExpression(program, argument, frame.scope),
      );
      if (constant !== -1) {
        const other = values[1 - constant];
        const tuple = evaluateConstant(program, args[constant], frame.scope);
        return {
          type: createBool(),
          emit: () => {
            const resolved = closeType(other.type);
            rejectMixedKeys(resolved);
            const plain = toPlain(tuple, resolved, program.plains);
            rejectClashingSets(resolved);
            if (isClashing(resolved)) {
              const same = getSameCode(
                program,
                resolved,
                other.emit(),
                getPlainCode(program, plain),
              );
              return `${isEqual ? "" : "!"}(${same})`;
            }
            if (
              (resolved.kind !== "Seq" && resolved.kind !== "Tup") ||
              getMap(resolved) ||
              !Array.isArray(plain) ||
              plain.some((item) => Array.isArray(item))
            ) {
              return `${isEqual ? "" : "!"}H.same(${other.emit()}, ${getPlainCode(program, plain)})`;
            }
            const bound = getBinding(program, "t", other.emit());
            const items = plain.map((item, index) => ` && ${bound.name}[${index}] === ${item}`);
            return bound.wrap(
              `${isEqual ? "" : "!"}(${bound.name}.length === ${plain.length}${items.join("")})`,
            );
          },
        };
      }
      return {
        type: createBool(),
        emit: () => {
          // TLC finds an untyped model value unequal to any function or set.
          const other = left.isUnheldAtom?.() ? right : right.isUnheldAtom?.() ? left : undefined;
          if (other) return `(${other.emit()}, ${!isEqual})`;
          const leftCode = left.emit();
          rejectClashingSets(left.type);
          const same =
            right.emitEqualTo?.(leftCode) ??
            getSameCode(program, left.type, leftCode, right.emit());
          return `${isEqual ? "" : "!"}(${same})`;
        },
      };
    }
    const arithmetic = ARITHMETIC.get(operator);
    if (arithmetic) {
      return binary(
        expectInt(left),
        expectInt(right),
        createInt(),
        (leftCode, rightCode) => `${arithmetic}(${leftCode}, ${rightCode})`,
      );
    }
    const comparison = COMPARISONS.get(operator);
    if (comparison) {
      return binary(
        expectInt(left),
        expectInt(right),
        createBool(),
        (leftCode, rightCode) => `(${leftCode}) ${comparison} (${rightCode})`,
      );
    }
    if (operator === "=>") {
      return binary(
        expectBool(left),
        expectBool(right),
        createBool(),
        (leftCode, rightCode) => `(!(${leftCode}) || (${rightCode}))`,
      );
    }
    if (operator === "<=>" || operator === "\\equiv") {
      return binary(
        expectBool(left),
        expectBool(right),
        createBool(),
        (leftCode, rightCode) => `((${leftCode}) === (${rightCode}))`,
      );
    }
    const setOperation = SET_OPERATIONS.get(operator);
    if (setOperation) {
      const element = getSetElement(left);
      unify(right.type, left.type);
      const combined = binary(left, right, left.type, (leftCode, rightCode) =>
        isMask(left.type, program.plains)
          ? `((${leftCode}) ${setOperation.mask} (${rightCode}))`
          : `${getComparerHelperCode(program, element, setOperation.helper)}(${leftCode}, ${rightCode})`,
      );
      combined.emitWords = () => getCombinedWords(program, setOperation.helper, left, right);
      return combined;
    }
    if (operator === "\\subseteq") {
      getSetElement(left);
      unify(right.type, left.type);
      return compileSubset(program, left, right);
    }
    if (operator === "..") {
      const type: SetType = { kind: "Set", element: createInt() };
      return binary(expectInt(left), expectInt(right), type, (leftCode, rightCode) =>
        isMask(type, program.plains)
          ? `H.range(${leftCode}, ${rightCode})`
          : `H.interval(${leftCode}, ${rightCode})`,
      );
    }
    if (operator === "Append") {
      unify(left.type, { kind: "Seq", element: right.type });
      return binary(left, right, left.type, (leftCode, rightCode) =>
        writeSequence(
          program,
          left.type,
          `H.append(${readSequence(program, left.type, leftCode)}, ${rightCode})`,
        ),
      );
    }
    if (operator === "\\o" || operator === "\\circ") {
      if (isString(left.type) || isString(right.type)) {
        const type = createText();
        unify(left.type, type);
        unify(right.type, type);
        return binary(left, right, type, (leftCode, rightCode) => {
          if (!isString(type)) throw UNSUPPORTED;
          return `H.join(TX, ${leftCode}, ${rightCode})`;
        });
      }
      unify(left.type, { kind: "Seq", element: createVar() });
      unify(right.type, left.type);
      return binary(left, right, left.type, (leftCode, rightCode) =>
        writeSequence(
          program,
          left.type,
          `(${readSequence(program, left.type, leftCode)}).concat(${readSequence(program, right.type, rightCode)})`,
        ),
      );
    }
  }
  if (values.length === 1) {
    const operand = values[0];
    if (operator === "~" || operator === "\\lnot" || operator === "\\neg") {
      const condition = expectBool(operand);
      return { type: createBool(), emit: () => `!(${condition.emit()})` };
    }
    if (operator === "-.") {
      const integer = expectInt(operand);
      return { type: createInt(), emit: () => `H.subtract(0, ${integer.emit()})` };
    }
    const sequence: Type = createVar();
    if (operator === "Len") {
      if (isString(operand.type)) {
        unify(operand.type, createText());
        return {
          type: createInt(),
          emit: () => {
            if (!isString(operand.type)) throw UNSUPPORTED;
            return `H.textLength(TX, ${operand.emit()})`;
          },
        };
      }
      unify(operand.type, { kind: "Seq", element: sequence });
      return {
        type: createInt(),
        emit: () => `(${readSequence(program, operand.type, operand.emit())}).length`,
      };
    }
    if (operator === "Head") {
      unify(operand.type, { kind: "Seq", element: sequence });
      return {
        type: sequence,
        emit: () => `((${readSequence(program, operand.type, operand.emit())})[0] ?? H.deopt())`,
      };
    }
    if (operator === "Tail") {
      unify(operand.type, { kind: "Seq", element: sequence });
      return {
        type: operand.type,
        emit: () =>
          writeSequence(
            program,
            operand.type,
            `H.tail(${readSequence(program, operand.type, operand.emit())})`,
          ),
      };
    }
    if (operator === "SUBSET") {
      getSetElement(operand);
      return {
        type: { kind: "Set", element: operand.type },
        emit: () => getSubsetsCode(program, operand),
      };
    }
    if (operator === "UNION") {
      const innerSet = getSetElement(operand);
      const element: Type = createVar();
      unify(innerSet, { kind: "Set", element });
      return {
        type: innerSet,
        emit: () =>
          isMask(innerSet, program.plains)
            ? `(${operand.emit()}).reduce((union, mask) => union | mask, 0)`
            : `${getComparerHelperCode(program, element, "normalize")}((${operand.emitUnsorted?.() ?? operand.emit()}).flat())`,
      };
    }
    if (operator === "Cardinality") {
      getSetElement(operand);
      return {
        type: createInt(),
        emit: () =>
          isMask(operand.type, program.plains)
            ? (operand.emitSize?.() ?? `H.count(${operand.emit()})`)
            : getSizeCode(operand),
      };
    }
    if (operator === "IsFiniteSet") {
      getSetElement(operand);
      return { type: createBool(), emit: () => `(${operand.emit()}, true)` };
    }
  }
  throw UNSUPPORTED;
};

const getSelection = (program: Program, expression: Expression, scope: TierScope) => {
  const read = expression.kind === "Apply" ? expression.args[0] : undefined;
  if (read?.kind !== "FieldAccess" || read.record.kind !== "Identifier") return undefined;
  const binding = scope.get(read.record.name);
  const selection = binding && program.selections.get(binding);
  return selection?.test === expression ? selection : undefined;
};

const compileValue = (program: Program, expression: Expression, frame: Frame): Compiled => {
  const selection = getSelection(program, expression, frame.scope);
  if (selection === undefined) return compileOperation(program, expression, frame);
  const test = compileOperation(program, expression, frame);
  return { ...test, emit: () => (selection.isDone ? "true" : test.emit()) };
};

const compileOperation = (program: Program, expression: Expression, frame: Frame): Compiled => {
  if (frame.isEnumerated) {
    return compileValue(program, expression, { ...frame, isEnumerated: false });
  }
  const bodyValue = program.environment.bodyValues.get(expression);
  if (bodyValue !== undefined) return compileConstant(program, bodyValue);
  const folded = isFoldedKind(program, expression, frame)
    ? foldConstant(program, expression, frame)
    : undefined;
  if (folded) return folded;
  switch (expression.kind) {
    case "Selection":
      return compileValue(program, expression.expression, frame);
    case "Number":
      if (expression.value <= MAXIMUM_INTEGER) {
        return {
          type: createInt(),
          emit: () => String(expression.value),
          isInfallible: () => true,
        };
      }
      throw UNSUPPORTED;
    case "String":
      return compileConstant(program, expression.value);
    case "Identifier": {
      const binding = frame.scope.get(expression.name);
      if (expression.resolution?.isSelf && (binding?.kind !== "Code" || !binding.isSelf)) {
        throw UNSUPPORTED;
      }
      return compileIdentifier(program, expression.name, frame);
    }
    case "Apply": {
      const [key] = expression.args;
      if (
        expression.operator === "TLCGet" &&
        !isLocallyResolved(expression) &&
        expression.args.length === 1 &&
        key.kind === "String" &&
        key.value === "level"
      ) {
        // TLC 1.7.4 reads the level of the state it explores rather than of the one it checks.
        if (frame.isLevelKnown && program.environment.runtime.version !== "1.7.4")
          return { type: createInt(), emit: () => "J.value" };
        throw UNSUPPORTED;
      }
      const table = compileTable(program, expression, frame);
      if (table) return table;
      const names: LazyDefinition[] = [];
      const eager: LazyDefinition[] = [];
      const expansion = getExpansion(program, expression, frame, names, eager);
      if (!expansion) return compileBuiltin(program, expression, frame);
      const definition = expansion.definition;
      if (
        definition.name === "FlattenSeq" &&
        definition.location.range?.module === "SequencesExt" &&
        expression.args.length === 1
      ) {
        const element: Type = createVar();
        const inner: SeqType = { kind: "Seq", element };
        const sequences = expectType(compileValue(program, expression.args[0], frame), {
          kind: "Seq",
          element: inner,
        });
        const type: SeqType = { kind: "Seq", element };
        const items = getName(program, "s");
        return {
          type,
          emit: () =>
            writeSequence(
              program,
              type,
              `(${readSequence(program, sequences.type, sequences.emit())}).flatMap((${items}) => ${readSequence(program, inner, items)})`,
            ),
        };
      }
      const body =
        definition.kind === "Operator" && definition.isRecursive
          ? compileRecursion(program, definition, expansion.scope, frame, "value")
          : inline(program, definition, () =>
              compileValue(program, definition.body, { ...frame, scope: expansion.scope }),
            );
      if (names.length === 0 && eager.length === 0) return body;
      return {
        type: body.type,
        emit: () => {
          const result =
            names.length === 0
              ? `(${body.emit()})`
              : `{ ${getDeclarations(names)} return ${body.emit()}; }`;
          return `((${eager.map((item) => item.name).join(", ")}) => ${result})(${eager.map((item) => item.value.emit()).join(", ")})`;
        },
      };
    }
    case "And":
    case "Or": {
      const operands = expression.operands.map((operand) =>
        expectBool(compileValue(program, operand, frame)),
      );
      const joiner = expression.kind === "And" ? " && " : " || ";
      return {
        type: createBool(),
        emit: () => `(${operands.map((operand) => `(${operand.emit()})`).join(joiner)})`,
      };
    }
    case "If": {
      const condition = expectBool(compileValue(program, expression.condition, frame));
      const consequent = compileValue(program, expression.consequent, frame);
      const alternative = expectType(
        compileValue(program, expression.alternative, frame),
        consequent.type,
      );
      return {
        type: consequent.type,
        emit: () => `((${condition.emit()}) ? (${consequent.emit()}) : (${alternative.emit()}))`,
      };
    }
    // TLC takes the first arm whose condition holds, then OTHER, and fails when there is neither.
    case "Case": {
      const type: Type = createVar();
      const arms = expression.arms.map((arm) => ({
        condition: expectBool(compileValue(program, arm.condition, frame)),
        body: expectType(compileValue(program, arm.body, frame), type),
      }));
      const other =
        expression.other && expectType(compileValue(program, expression.other, frame), type);
      return {
        type,
        emit: () =>
          `(${arms.map((arm) => `(${arm.condition.emit()}) ? (${arm.body.emit()}) : `).join("")}${other ? `(${other.emit()})` : "H.deopt()"})`,
      };
    }
    case "Let": {
      const bindings = bindLet(program, expression, frame);
      const body = compileValue(program, expression.body, {
        ...frame,
        scope: bindings.scope,
        substitutions: bindings.substitutions,
      });
      return {
        type: body.type,
        emit: () => `(() => { ${getDeclarations(bindings.names)} return ${body.emit()}; })()`,
      };
    }
    case "Forall":
    case "Exists":
      return compileQuantifier(program, expression, frame);
    case "Choose": {
      if (!expression.set) throw UNSUPPORTED;
      const bounds = compileBounds(
        program,
        [{ pattern: expression.pattern, set: expression.set }],
        frame,
        false,
        expression.body,
      );
      const predicate = expectBool(compileValue(program, expression.body, bounds.frame));
      const stop = isUniformPredicate(expression.pattern, expression.body, program.environment)
        ? " else return H.deopt();"
        : "";
      const extreme = getExtremeItem(program, expression);
      const set = extreme && compileValue(program, expression.set, frame);
      const element = bounds.loops[0].element;
      if (set !== undefined) unify(getSetElement(set), element);
      const numbers = getName(program, "s");
      const getExtremeCode = () => {
        if (set === undefined || resolveType(element).kind !== "Int") return undefined;
        if (isMask(set.type, program.plains)) {
          const bit = extreme === "last" ? numbers : `${numbers} & -${numbers}`;
          return `((${numbers}) => ${numbers} === 0 ? H.deopt() : 31 - Math.clz32(${bit}))(${set.emit()})`;
        }
        const index = extreme === "last" ? `${numbers}.length - 1` : "0";
        return `((${numbers}) => ${numbers}[${index}] ?? H.deopt())(${set.emit()})`;
      };
      // TLC chooses the first element, in its order, that satisfies the predicate.
      return {
        type: element,
        emit: () =>
          getExtremeCode() ??
          `(() => { ${bounds.getHeaders()} { if (${predicate.emit()}) return ${bounds.loops[0].name};${stop} } return H.deopt(); })()`,
      };
    }
    case "SetEnumeration": {
      const element: Type = createVar();
      const elements = expression.elements.map((inner) =>
        expectType(compileValue(program, inner, frame), element),
      );
      const type: SetType = { kind: "Set", element };
      return {
        type,
        emit: () => {
          if (isMask(type, program.plains)) {
            return elements.length === 0
              ? "0"
              : `(${elements.map((inner) => getMaskBitExpr(program, type, inner)).join(" | ")})`;
          }
          const items = elements.map((inner) => inner.emit()).join(", ");
          if (elements.length < 2) return `[${items}]`;
          return elements.length === 2
            ? `${getComparerHelperCode(program, element, "pair")}(${items})`
            : `${getComparerHelperCode(program, element, "normalize")}([${items}])`;
        },
      };
    }
    case "SetFilter": {
      rejectHiddenKind(program, expression, frame);
      const bounds = compileBounds(program, [expression.bound], frame, false, expression.predicate);
      const loop = bounds.loops[0];
      const predicate = expectBool(compileValue(program, expression.predicate, bounds.frame));
      const emitTests = compileRecordTests(
        program,
        bounds,
        expression.bound,
        expression.predicate,
        frame,
      );
      const result = getName(program, "r");
      const stop = isUniformPredicate(
        expression.bound.pattern,
        expression.predicate,
        program.environment,
      )
        ? ` else return ${result};`
        : "";
      const type: SetType = { kind: "Set", element: loop.element };
      return {
        type,
        emit: () =>
          isMask(type, program.plains)
            ? `(() => { let ${result} = 0; ${bounds.getHeaders()} { if (${predicate.emit()}) ${result} |= ${loop.getBitCode?.(loop.name) ?? (isRecMask(type, program.plains) ? `RP[${getRecPoolIndex(type, program.plains)}].bit(${loop.name})` : `H.bit(${loop.name})`)};${stop} } return ${result}; })()`
            : getFilterCode(bounds, result, predicate, stop),
        emitSize: () =>
          emitTests?.(true) ??
          (isMask(type, program.plains)
            ? undefined
            : getFilterSizeCode(bounds, result, predicate, stop)),
        emitLoop: (name) => {
          const isFused =
            stop === "" &&
            loop.isBounded &&
            !isMask(type, program.plains) &&
            !isExpressionImpure([expression.predicate], program.environment, "varying");
          if (!isFused) return undefined;
          const header = `${bounds.getHeaders(false, true)} if (${predicate.emit()})`;
          const id = program.recordIds.get(loop.name);
          if (id !== undefined) program.recordIds.set(name, id);
          return header.replaceAll(new RegExp(`\\b${loop.name}\\b`, "gu"), name);
        },
      };
    }
    case "SetMap": {
      const bounds = compileBounds(program, expression.bounds, frame);
      const element = compileValue(program, expression.expression, bounds.frame);
      const result = getName(program, "r");
      const isBounded = bounds.loops.length === 1 && bounds.loops[0].isBounded;
      const type: SetType = { kind: "Set", element: element.type };
      const getCollected = (code: string) =>
        `(() => { const ${result} = []; ${bounds.getHeaders()} { ${isBounded ? `${result}.push(${element.emit()})` : getBoundedPush(result, element.emit())}; } return ${code}; })()`;
      return {
        type,
        emitUnsorted: () => (isMask(type, program.plains) ? undefined : getCollected(result)),
        emit: () => {
          if (!isMask(type, program.plains)) {
            return getCollected(
              `${getComparerHelperCode(program, element.type, "normalize")}(${result})`,
            );
          }
          const bitCode = getMaskBitExpr(program, type, element);
          if (isBounded) {
            return `(() => { let ${result} = 0; ${bounds.getHeaders()} { ${result} |= ${bitCode}; } return ${result}; })()`;
          }
          const count = getName(program, "j");
          return `(() => { let ${result} = 0, ${count} = 0; ${bounds.getHeaders()} { if (${count}++ === ${getMaximumSetSize()}) H.deopt(); ${result} |= ${bitCode}; } return ${result}; })()`;
        },
      };
    }
    case "Product": {
      rejectHiddenKind(program, expression, frame);
      const loops = expression.factors.map((factor) => ({
        name: getName(program, "q"),
        ...compileBound(program, factor, frame),
      }));
      const types = loops.map((loop) => loop.element);
      const element: Type = createVar();
      if (!program.plains.isTupled) unifyElements(types, element);
      const tuple: Type = program.plains.isTupled
        ? createTupleType(types)
        : { kind: "Seq", element };
      const result = getName(program, "r");
      return {
        type: { kind: "Set", element: tuple },
        emit: () => {
          const headers = `${getInnerSetsHeader(program, loops.slice(1))}${loops.map((loop) => loop.header(loop.name)).join(" ")}`;
          const code = writeSequence(
            program,
            tuple,
            `[${loops.map((loop) => loop.name).join(", ")}]`,
          );
          return `(() => { const ${result} = []; ${headers} { ${getBoundedPush(result, code)}; } return ${getComparerHelperCode(program, tuple, "normalize")}(${result}); })()`;
        },
      };
    }
    case "Tuple": {
      if (expression.elements.length === 0 && program.plains.isSparse) {
        const type: Type = { kind: "Empty", target: undefined };
        return {
          type,
          emit: () => {
            const resolved = closeType(type);
            if (resolved.kind === "Rec") return getEmptyRecordCode(program, resolved);
            return resolved.kind === "Map"
              ? addConstant(program, getEmptyMap(resolved, program.plains))
              : "H.EMPTY";
          },
        };
      }
      const elements = expression.elements.map((inner) => compileValue(program, inner, frame));
      const type = createSequenceType(
        program,
        elements.map((inner) => inner.type),
      );
      return {
        type,
        emit: () =>
          writeSequence(
            program,
            type,
            elements.length === 0
              ? "H.EMPTY"
              : `[${elements.map((inner) => inner.emit()).join(", ")}]`,
          ),
        isInfallible: () => getMap(type) === undefined && elements.every(isInfallible),
      };
    }
    case "Record": {
      const fields = [...expression.fields].sort((left, right) =>
        left.name < right.name ? -1 : 1,
      );
      const values = fields.map((field) => compileValue(program, field.value, frame));
      const names = fields.map((field) => field.name);
      const type = createRecord(
        names,
        values.map((value) => value.type),
      );
      return {
        type,
        emit: () => {
          const items = values.map((value) => value.emit());
          const record = resolveType(type);
          if (record.kind !== "Rec") return getRecordCode(program, record, names, items);
          const isTagged = record.shapes.length > 1;
          const prefix = isTagged ? [getShapeIndex(record, names)] : [];
          let constant: Plain[] | undefined = prefix.slice();
          for (let index = 0; index < items.length; index++) {
            const item = items[index];
            if (item === "true") constant.push(true);
            else if (item === "false") constant.push(false);
            else if (/^-?\d+$/.test(item)) constant.push(Number(item));
            else {
              constant = undefined;
              break;
            }
          }
          if (constant !== undefined) return addConstant(program, constant);
          if (!isTagged) return `[${items.join(", ")}]`;
          return `[${[...prefix, ...items].join(", ")}]`;
        },
        isInfallible: () => values.every(isInfallible),
        recordParts: () => {
          const record = resolveType(type);
          if (record.kind !== "Rec") return undefined;
          return {
            prefix: record.shapes.length > 1 ? [getShapeIndex(record, names)] : [],
            items: values.map((value) => value.emit()),
            itemTypes: values.map((value) => resolveType(value.type).kind),
          };
        },
      };
    }
    case "FieldAccess":
      return compileField(
        program,
        compileValue(program, expression.record, frame),
        expression.field,
      );
    case "FunctionApplication": {
      const expansion = getFunctionExpansion(program, expression, frame);
      if (expansion) {
        const body = inline(program, expansion.definition, () =>
          compileValue(program, expansion.body, { ...frame, scope: expansion.scope }),
        );
        return { type: body.type, emit: () => expansion.apply(body.emit) };
      }
      const target = compileValue(program, expression.function, frame);
      const field = getFieldName(target.type, expression.args);
      if (field !== undefined) return compileField(program, target, field);
      const tuple = resolveType(target.type);
      // A sequence applied to a string may be <<>>, TLC's empty function, which is also a record.
      if (
        tuple.kind === "Seq" &&
        expression.args[0]?.kind === "String" &&
        !program.plains.isSparse
      ) {
        throw SPARSE;
      }
      const [position] = expression.args;
      const index =
        expression.args.length === 1 &&
        position.kind === "Number" &&
        Number.isInteger(position.value) &&
        position.value >= 1
          ? position.value
          : undefined;
      if (index !== undefined && index <= MAXIMUM_OPENED_TUPLE && program.plains.isTupled) {
        openTuple(tuple, index);
      }
      const positioned = resolveType(target.type);
      if (positioned.kind === "Tup" && index !== undefined && index <= positioned.elements.length) {
        const isPresent = () => {
          const resolved = resolveType(target.type);
          return resolved.kind === "Tup" && !resolved.isNullable && index <= resolved.minimum;
        };
        return {
          type: positioned.elements[index - 1],
          emit: () =>
            isPresent()
              ? `(${target.emit()})[${index - 1}]`
              : `((${readSequence(program, target.type, target.emit())})[${index - 1}] ?? H.deopt())`,
          isInfallible: () => isPresent() && isInfallible(target),
        };
      }
      return compileApplication(
        program,
        target,
        compileValue(program, getArgument(expression.args, expression.location), frame),
      );
    }
    case "FunctionConstruction": {
      const bounds = expression.bounds;
      const bound = bounds[0];
      const pattern = bound.pattern;
      if (isRecursiveConstruction(expression)) {
        return compileSelfLambda(program, expression, frame);
      }
      if (bounds.length === 1 && !isConstantExpression(program, bound.set, frame.scope)) {
        if (pattern.kind === "Name")
          return compileSequenceConstruction(
            program,
            pattern.name,
            bound.set,
            expression.body,
            frame,
          );
        throw UNSUPPORTED;
      }
      if (
        bounds.length > 1 &&
        bounds.some((item) => !isConstantExpression(program, item.set, frame.scope))
      ) {
        throw UNSUPPORTED;
      }
      const names =
        bounds.length > 1
          ? bounds.map((item) => {
              if (item.pattern.kind === "Name") return item.pattern.name;
              throw UNSUPPORTED;
            })
          : pattern.kind === "Tuple"
            ? pattern.names
            : [];
      const domain = getConstantElements(
        bounds.length === 1
          ? evaluateConstant(program, bound.set, frame.scope)
          : createProductSet(
              mapBoundSets(bounds, (set) => evaluateConstant(program, set, frame.scope)),
              undefined,
            ),
      );
      if (domain.length === 0) throw UNSUPPORTED;
      const name = getName(program, "f");
      const range: Type = createVar();
      const type = createFnType(domain, range, program.plains);
      const element = createVar();
      if (names.length > 0) {
        const isTuple = (key: Value) =>
          typeof key === "object" &&
          key.kind === "Function" &&
          key.functionClass === "tuple" &&
          key.domain.length === names.length;
        if (!domain.every(isTuple)) throw UNSUPPORTED;
        unify(type.key, { kind: "Seq", element });
      }
      const body = expectType(
        compileValue(program, expression.body, {
          ...frame,
          scope:
            pattern.kind === "Name" && bounds.length === 1
              ? bindCode(frame.scope, pattern.name, type.key, name)
              : bindPattern(frame.scope, names, element, type.key, name),
        }),
        range,
      );
      return {
        type,
        emit: () => {
          const map = getMap(type);
          const pack = map ? undefined : getFnPack(type, program.plains);
          if (pack !== undefined) {
            const keysConst = addConstant(program, getKeys(program, type));
            const result = getName(program, "r");
            const keys = getName(program, "k");
            const index = getName(program, "i");
            if (pack.isBool) {
              return `(() => { let ${result} = 0; const ${keys} = ${keysConst}; for (let ${index} = 0; ${index} < ${pack.len}; ${index}++) { const ${name} = ${keys}[${index}]; if (${body.emit()}) ${result} |= 1 << ${index}; } return ${result}; })()`;
            }
            const value = getName(program, "e");
            return `(() => { let ${result} = 0; const ${keys} = ${keysConst}; for (let ${index} = 0; ${index} < ${pack.len}; ${index}++) { const ${name} = ${keys}[${index}]; const ${value} = ${body.emit()}; if (${value} < 0 || ${value} > ${pack.mask}) H.fnWide(); ${result} |= ${value} << (${index} * ${pack.bits}); } return ${result}; })()`;
          }
          const values = `${addConstant(program, getKeys(program, type))}.map((${name}) => ${body.emit()})`;
          return map ? `[${getDomainCode(program, map, domain)}, ${values}]` : values;
        },
      };
    }
    case "Except":
      return compileExcept(program, expression, frame);
    case "ExceptAt":
      return compileIdentifier(program, "@", frame);
    case "Prime": {
      const target = expression.expression;
      if (target.kind !== "Identifier") return compileValue(program, target, getNextFrame(frame));
      const global = findGlobalName(target.name, program.environment);
      const binding = frame.scope.get(target.name);
      if (
        binding?.kind === "Code"
          ? binding.source !== undefined
          : binding !== undefined || global?.kind === "Definition"
      ) {
        return compileIdentifier(program, target.name, getNextFrame(frame));
      }
      if (binding || global?.kind !== "Variable") throw UNSUPPORTED;
      const code = frame.primed[global.index];
      if (code === undefined) throw UNSUPPORTED;
      return getVariableRead(program, global.index, code);
    }
    case "Unchanged":
      return compileUnchanged(program, expression.expression, frame);
    case "EnabledVariable": {
      if (!frame.isNext) return compileValue(program, expression.substitution, frame);
      const index = program.environment.variableIndex.get(expression.name);
      if (index === undefined) throw UNSUPPORTED;
      return getVariableRead(program, index, frame.variables[index]);
    }
    case "Enabled": {
      if (
        frame.isNext ||
        frame.isInit ||
        (frame.primed.some((code) => code !== undefined) &&
          !isCurrentScoped(program, expression.expression, frame.scope))
      ) {
        throw UNSUPPORTED;
      }
      const step = compileStep(
        program,
        [{ expression: expression.expression, scope: frame.scope, inlining: [] }],
        getEnabledPrimed(program),
        "Enabled",
      );
      return { type: createBool(), emit: () => getEnabledCode(step) };
    }
    // TLC evaluates [A]_e as A, or else e unchanged, and <<A>>_e as A and e changed.
    case "BoxAction":
    case "AngleAction": {
      const action = expectBool(compileValue(program, expression.action, frame));
      const unchanged = compileUnchanged(program, expression.subscript, frame);
      const isBox = expression.kind === "BoxAction";
      return {
        type: createBool(),
        emit: () =>
          isBox
            ? `((${action.emit()}) || (${unchanged.emit()}))`
            : `((${action.emit()}) && !(${unchanged.emit()}))`,
      };
    }
    case "Label":
      return compileValue(program, expression.body, frame);
    // A set of functions or records is every element its enumeration gives, in TLC's order of sets.
    case "FunctionSet":
    case "RecordSet": {
      rejectHiddenKind(program, expression, frame);
      const loop = compileBound(program, expression, frame);
      const type: Type = { kind: "Set", element: loop.element };
      const result = getName(program, "r");
      const element = getName(program, "e");
      return {
        type,
        emit: () =>
          isMask(type, program.plains)
            ? `(() => { let ${result} = 0; ${loop.header(element)} { ${result} |= ${isRecMask(type, program.plains) ? `RP[${getRecPoolIndex(type, program.plains)}].bit(${element})` : `H.bit(${element})`}; } return ${result}; })()`
            : `(() => { const ${result} = []; ${loop.header(element)} { ${loop.isBounded ? `${result}.push(${element})` : getBoundedPush(result, element)}; } return ${loop.isSorted === true ? result : `${getComparerHelperCode(program, loop.element, "normalize")}(${result})`}; })()`,
      };
    }
    default:
      throw UNSUPPORTED;
  }
};

const getEnabledCode = (step: () => string, emit = "() => true") =>
  `(() => { const emit = ${emit}; enabled: { ${step()} return false; } return true; })()`;

const createLambda = (): LambdaType => ({
  kind: "Lambda",
  argument: createVar(),
  result: createVar(),
});

const compileLambda = (
  program: Program,
  type: LambdaType,
  bounds: Bound[],
  body: Expression,
  frame: Frame,
): Compiled => {
  const argument = getName(program, "a");
  const names = bounds.map((bound) => {
    if (bound.pattern.kind === "Name") return bound.pattern.name;
    throw UNSUPPORTED;
  });
  const isTuple = names.length > 1;
  const element = createVar();
  if (isTuple) unify(type.argument, { kind: "Seq", element });
  const getTuple = () => readSequence(program, type.argument, argument);
  const memberships = bounds.map((bound, index) =>
    compileMembership(
      program,
      isTuple
        ? { type: element, emit: () => `(${getTuple()})[${index}]` }
        : { type: type.argument, emit: () => argument },
      bound.set,
      frame,
    ),
  );
  const result = expectType(
    compileValue(program, body, {
      ...frame,
      scope: isTuple
        ? bindPattern(frame.scope, names, element, type.argument, argument)
        : bindCode(frame.scope, names[0], type.argument, argument),
    }),
    type.result,
  );
  return {
    type,
    emit: () =>
      `((${argument}) => ${isTuple ? `(${getTuple()}).length === ${names.length} && ` : ""}${memberships.map((membership) => `(${membership.emit()})`).join(" && ")} ? ${result.emit()} : H.deopt())`,
  };
};

const compileSelfLambda = (
  program: Program,
  construction: FunctionConstructionExpression,
  frame: Frame,
): Compiled => {
  const definition = construction.definition;
  if (definition === undefined) throw UNSUPPORTED;
  const isHoisted =
    frame.scope.size === 0 &&
    frame.substitutions === undefined &&
    isConstantLevel(definition, program.environment) &&
    !isImpureDefinition(definition, program.environment);
  const known = isHoisted ? program.lambdas.get(definition) : undefined;
  if (known !== undefined) return known;
  const name = getName(program, "r");
  const type = createLambda();
  const compiled: Compiled = { type, emit: () => name };
  const lambda = compileLambda(program, type, construction.bounds, construction.body, {
    ...frame,
    scope: withBinding(frame.scope, definition.name, {
      kind: "Code",
      compiled,
      source: undefined,
      isSelf: true,
    }),
    loop: isHoisted ? undefined : frame.loop,
  });
  if (!isHoisted) return { type, emit: () => `((${name}) => (${name} = ${lambda.emit()}))()` };
  const declare = once(() => {
    const code = `const ${name} = ${lambda.emit()};`;
    program.comparers.functions.push(code);
    program.operators.push({ name, code });
    return name;
  });
  const hoisted: Compiled = { type, emit: declare };
  program.lambdas.set(definition, hoisted);
  return hoisted;
};

const bindFunction = (
  program: Program,
  definition: FunctionDefinition,
  frame: Frame,
  names: LazyDefinition[],
) => {
  const name = getName(program, "l");
  const type = createLambda();
  const getInnerBinding = (isSelf: boolean): CodeBinding => ({
    kind: "Code",
    compiled: { type, emit: () => getLazyCode(name) },
    source: undefined,
    function: { definition, type, getScope: () => body, isNext: frame.isNext },
    isSelf,
  });
  const body = withBinding(frame.scope, definition.name, getInnerBinding(true));
  names.push({
    name,
    value: compileLambda(program, type, definition.bounds, definition.body, {
      ...frame,
      scope: body,
    }),
  });
  return withBinding(frame.scope, definition.name, getInnerBinding(false));
};

// A LET of an INSTANCE binds each definition of the module, which TLC evaluates only once used.
const getUsedNames = (expression: LetExpression) => {
  const definitions = new Map(
    expression.definitions.map((definition) => [definition.name, definition]),
  );
  const names = new Set<string>();
  const visit = (inner: Expression): void => {
    const name = getReferencedName(inner);
    if (name !== undefined && !names.has(name)) {
      names.add(name);
      const definition = definitions.get(name);
      if (definition) for (const item of getDefinitionExpressions(definition)) visit(item);
    }
    for (const item of getChildren(inner)) visit(item);
  };
  visit(expression.body);
  return names;
};

const bindOperator = (scope: TierScope, definition: OperatorDefinition): TierScope => {
  const inner = new Map(scope);
  return inner.set(definition.name, {
    kind: "Operator",
    definition,
    scope: definition.isRecursive ? inner : scope,
  });
};

const bindLet = (program: Program, expression: LetExpression, frame: Frame) => {
  const names: LazyDefinition[] = [];
  const usedNames = getUsedNames(expression);
  const owner = program.environment.boundSubstitutions.lets.get(expression);
  const isShared = owner !== undefined && owner.params.length === 0 && !frame.isNext;
  const substitutions = new Map(frame.substitutions);
  const scope = expression.definitions.reduce<TierScope>((current, definition) => {
    const shared = isShared ? substitutions.get(definition.body) : undefined;
    if (shared) return withBinding(current, definition.name, shared);
    if (definition.kind === "Function") {
      return bindFunction(program, definition, { ...frame, scope: current }, names);
    }
    const isUsed = usedNames.has(definition.name);
    const constant =
      isUsed &&
      definition.params.length === 0 &&
      isConstantExpression(program, definition.body, current)
        ? evaluateConstant(program, definition.body, current)
        : undefined;
    if (
      !isUsed ||
      definition.params.length > 0 ||
      (typeof constant === "object" && !isEnumerable(constant))
    ) {
      return bindOperator(current, definition);
    }
    if (constant !== undefined) {
      return withBinding(current, definition.name, {
        kind: "Code",
        compiled: compileConstant(program, constant),
        source: undefined,
        constant,
      });
    }
    const value = compileValue(program, definition.body, { ...frame, scope: current });
    const name = getName(program, "l");
    names.push({ name, value });
    const bound = bindDefinition(current, definition, value, name, frame);
    const binding = bound.get(definition.name);
    if (isShared && binding && !isAction(program, definition.body, current)) {
      substitutions.set(definition.body, binding);
    }
    return bound;
  }, frame.scope);
  return { names, scope, substitutions };
};

interface Unchanged extends Compiled {
  getCompared: () => string[];
}

const compileUnchanged = (program: Program, expression: Expression, frame: Frame): Unchanged => {
  const definition = getDefinitionBody(program, expression, frame);
  if (definition?.body.kind === "Tuple" || definition?.body.kind === "Let")
    return compileUnchanged(program, definition.body, { ...frame, scope: definition.scope });
  if (expression.kind === "Let") {
    const bindings = bindLet(program, expression, frame);
    const body = compileUnchanged(program, expression.body, {
      ...frame,
      scope: bindings.scope,
      substitutions: bindings.substitutions,
    });
    return {
      type: createBool(),
      emit: () => `(() => { ${getDeclarations(bindings.names)} return ${body.emit()}; })()`,
      getCompared: () => [],
    };
  }
  if (expression.kind === "Tuple") {
    const elements = expression.elements.map((element) =>
      compileUnchanged(program, element, frame),
    );
    return {
      type: createBool(),
      getCompared: () => elements.flatMap((element) => element.getCompared()),
      emit: () =>
        elements.length === 0
          ? "true"
          : `((${["1", ...elements.map((element) => `(${element.emit()})`)].join(" & ")}) === 1)`,
    };
  }
  const current = compileValue(program, expression, frame);
  const next = compileValue(program, expression, getNextFrame(frame));
  unify(current.type, next.type);
  return {
    type: createBool(),
    emit: () => getSameCode(program, current.type, next.emit(), current.emit()),
    getCompared: () => [next.emit()],
  };
};

const compileSequenceConstruction = (
  program: Program,
  name: string,
  set: Expression,
  bodyExpression: Expression,
  frame: Frame,
): Compiled => {
  const getLength = (): Compiled | undefined => {
    if (set.kind !== "Apply") return undefined;
    if (set.operator === "DOMAIN") {
      const sequence = compileValue(program, set.args[0], frame);
      if (resolveType(sequence.type).kind !== "Seq") return undefined;
      return {
        type: createInt(),
        emit: () => `(${readSequence(program, sequence.type, sequence.emit())}).length`,
      };
    }
    const [low, high] = set.args;
    if (
      !isBuiltin(program, frame, set.operator, "..") ||
      low.kind !== "Number" ||
      low.value !== 1
    ) {
      return undefined;
    }
    const end = expectInt(compileValue(program, high, frame));
    return { type: createInt(), emit: () => `H.getSequenceLength(${end.emit()})` };
  };
  const length = getLength();
  if (!length) return compileMapConstruction(program, name, set, bodyExpression, frame);
  const element: Type = createVar();
  const index = getName(program, "f");
  const body = expectType(
    compileValue(program, bodyExpression, {
      ...frame,
      scope: bindCode(frame.scope, name, createInt(), index),
    }),
    element,
  );
  const items = getName(program, "a");
  const type: SeqType = { kind: "Seq", element };
  return {
    type,
    emit: () =>
      writeSequence(
        program,
        type,
        `((${items}) => { for (let ${index} = 1; ${index} <= ${items}.length; ${index}++) ${items}[${index} - 1] = ${body.emit()}; return ${items}; })(new Array(${length.emit()}))`,
      ),
  };
};

// TLC builds a function on a set that changes as one whose domain is that set.
const compileMapConstruction = (
  program: Program,
  name: string,
  setExpression: Expression,
  bodyExpression: Expression,
  frame: Frame,
): Compiled => {
  const set = compileValue(program, setExpression, frame);
  const type = createMap();
  unify(set.type, type.keys);
  const key = getName(program, "k");
  const body = expectType(
    compileValue(program, bodyExpression, {
      ...frame,
      scope: bindCode(frame.scope, name, type.keys.element, key),
    }),
    type.values.element,
  );
  const keys = getName(program, "s");
  const values = getName(program, "y");
  const mask = getName(program, "m");
  return {
    type,
    emit: () =>
      isMapKeyMask(type.keys, program.plains)
        ? `((${keys}) => { const ${values} = []; for (let ${mask} = ${keys}, ${key} = 0; ${mask} !== 0; ${mask} >>>= 1, ${key}++) if ((${mask} & 1) !== 0) ${values}.push(${body.emit()}); return [${keys}, ${values}]; })(${set.emit()})`
        : `((${keys}) => [${keys}, ${keys}.map((${key}) => ${body.emit()})])(${set.emit()})`,
  };
};

const bindActionLet = (program: Program, expression: LetExpression, frame: Frame) => {
  const names: LazyDefinition[] = [];
  const usedNames = getUsedNames(expression);
  const scope = expression.definitions.reduce<TierScope>((current, definition) => {
    if (definition.kind === "Function") {
      return bindFunction(program, definition, { ...frame, scope: current }, names);
    }
    if (
      !usedNames.has(definition.name) ||
      definition.params.length > 0 ||
      hasPrime(definition.body) ||
      isBranching(program, definition.body, current)
    ) {
      return bindOperator(current, definition);
    }
    const value = compileValue(program, definition.body, { ...frame, scope: current });
    const name = getName(program, "l");
    names.push({ name, value });
    return bindDefinition(current, definition, value, name, frame);
  }, frame.scope);
  return { scope, names };
};

const hasOneWay = (ways: Compiled) => ways.type.kind === "Bool";

const getCount = (ways: Compiled): Compiled =>
  hasOneWay(ways) ? { type: createInt(), emit: () => `(${ways.emit()} ? 1 : 0)` } : ways;

const repeatStep = (program: Program, ways: Compiled, tail: () => string) => () => {
  if (hasOneWay(ways)) return `if (${ways.emit()}) { ${tail()} }`;
  const count = getName(program, "w");
  return `for (let ${count} = ${ways.emit()}; ${count} > 0; ${count}--) { ${tail()} }`;
};

const getBranchingFunction = (
  program: Program,
  expression: Expression & { kind: "FunctionApplication" },
  frame: Frame,
) => {
  const target = expression.function;
  if (target.kind !== "Identifier") return undefined;
  const binding = frame.scope.get(target.name);
  const letFunction = binding?.kind === "Code" ? binding.function : undefined;
  return letFunction && isBranching(program, letFunction.definition.body, letFunction.getScope())
    ? letFunction
    : undefined;
};

const compileFunctionWays = (
  program: Program,
  letFunction: NonNullable<CodeBinding["function"]>,
  expression: Expression & { kind: "FunctionApplication" },
  frame: Frame,
): Compiled => {
  const definition = letFunction.definition;
  const bound = definition.bounds[0];
  if (definition.bounds.length !== 1 || bound.pattern.kind !== "Name") throw UNSUPPORTED;
  const type = letFunction.type;
  const argument = expectType(
    compileValue(program, getArgument(expression.args, expression.location), frame),
    type.argument,
  );
  const known = program.ways.get(definition);
  if (known) return { type: createInt(), emit: () => `${known}(${argument.emit()})` };
  const name = getName(program, "z");
  const parameter = getName(program, "a");
  const scope = letFunction.getScope();
  const isInDomain = compileMembership(
    program,
    { type: type.argument, emit: () => parameter },
    bound.set,
    { ...frame, scope },
  );
  program.ways.set(definition, name);
  const body = compileWays(program, definition.body, {
    ...frame,
    scope: bindCode(scope, bound.pattern.name, type.argument, parameter),
  });
  program.ways.delete(definition);
  return {
    type: createInt(),
    emit: () =>
      `((${name}) => ((${name} = (${parameter}) => (${isInDomain.emit()} ? ${body.emit()} : H.deopt())), ${name}(${argument.emit()})))()`,
  };
};

const canCall = (code: string) => /[\w$\])]\s*\(/.test(code);

const compileQuantifierWays = (
  program: Program,
  expression: Expression & { kind: "Forall" | "Exists" },
  frame: Frame,
): Compiled => {
  const bounds = compileBounds(program, expression.bounds, frame);
  const body = compileWays(program, expression.body, { ...frame, scope: bounds.scope });
  const total = getName(program, "t");
  if (expression.kind === "Exists") {
    return {
      type: createInt(),
      emit: () =>
        `(() => { let ${total} = 0; ${bounds.getHeaders(false, true)} { ${total} += ${body.emit()}; } return ${total}; })()`,
    };
  }
  // TLC runs the first element and then the rest from last to first, so an element after a false one can still fail.
  const isFirst = getName(program, "f");
  return {
    type: hasOneWay(body) ? createBool() : createInt(),
    emit: () => {
      const headers = bounds.getHeaders();
      const code = body.emit();
      const step = canCall(code)
        ? `if (!(${total} *= ${code}) && ${isFirst}) return ${total}; ${isFirst} = false;`
        : `if (!(${total} *= ${code})) return ${total};`;
      return `(() => { let ${total} = 1, ${isFirst} = true; ${headers} { ${step} } return ${total}; })()`;
    },
  };
};

// The number of ways an action that assigns no variable holds, as TLC branches on it, or a boolean if it never branches.
const compileWays = (program: Program, expression: Expression, frame: Frame): Compiled => {
  if (hasStep(program, expression, frame)) throw UNSUPPORTED;
  const getWays = (inner: Expression, scope: TierScope) =>
    compileWays(program, inner, { ...frame, scope });
  const counted = (emit: () => string): Compiled => ({ type: createInt(), emit });
  const combine = (parts: Compiled[], emit: () => string): Compiled => ({
    type: parts.every(hasOneWay) ? createBool() : createInt(),
    emit,
  });
  switch (expression.kind) {
    case "Selection":
      return getWays(expression.expression, frame.scope);
    case "Label":
      return getWays(expression.body, frame.scope);
    case "Or": {
      const operands = expression.operands.map((operand) => getWays(operand, frame.scope));
      return counted(() => `(${operands.map((operand) => operand.emit()).join(" + ")})`);
    }
    case "And": {
      const operands = expression.operands.map((operand) => getWays(operand, frame.scope));
      if (operands.every(hasOneWay)) {
        return {
          type: createBool(),
          emit: () => `(${operands.map((operand) => operand.emit()).join(" && ")})`,
        };
      }
      const product = getName(program, "p");
      return counted(
        () =>
          `(() => { let ${product} = 1; ${operands.map((operand) => `${product} *= ${operand.emit()}; if (${product} === 0) return 0;`).join(" ")} return ${product}; })()`,
      );
    }
    case "Exists":
    case "Forall":
      return compileRecordGroups(program, expression, frame, expression.kind === "Exists", () =>
        compileQuantifierWays(program, expression, frame),
      );
    case "Let": {
      const bindings = bindActionLet(program, expression, frame);
      const body = getWays(expression.body, bindings.scope);
      return combine(
        [body],
        () => `(() => { ${getDeclarations(bindings.names)} return ${body.emit()}; })()`,
      );
    }
    case "If": {
      const condition = expectBool(compileValue(program, expression.condition, frame));
      const consequent = getWays(expression.consequent, frame.scope);
      const alternative = getWays(expression.alternative, frame.scope);
      return combine(
        [consequent, alternative],
        () => `(${condition.emit()} ? ${consequent.emit()} : ${alternative.emit()})`,
      );
    }
    case "Identifier": {
      const binding = frame.scope.get(expression.name);
      if (binding?.kind === "Operator" && binding.definition.params.length === 0) {
        const definition = binding.definition;
        return inline(program, definition, () => getWays(definition.body, binding.scope));
      }
      const definition = binding ? undefined : resolveDefinition(program, expression.name);
      if (
        definition &&
        definition.params.length === 0 &&
        !isConstantLevel(definition, program.environment)
      ) {
        return inline(program, definition, () => getWays(definition.body, new Map()));
      }
      break;
    }
    case "Apply": {
      const expansion = getExpansion(program, expression, frame);
      if (expansion?.definition.isRecursive === true) {
        return compileRecursion(program, expansion.definition, expansion.scope, frame, "ways");
      }
      if (expansion) {
        return inline(program, expansion.definition, () =>
          getWays(expansion.definition.body, expansion.scope),
        );
      }
      if (expression.operator === "=>") {
        const condition = expectBool(compileValue(program, expression.args[0], frame));
        const consequent = getWays(expression.args[1], frame.scope);
        return combine([consequent], () => `(${condition.emit()} ? ${consequent.emit()} : true)`);
      }
      break;
    }
    case "FunctionApplication": {
      const letFunction = getBranchingFunction(program, expression, frame);
      if (letFunction) return compileFunctionWays(program, letFunction, expression, frame);
      const expansion = getFunctionExpansion(program, expression, frame);
      if (!expansion) {
        rejectSelfBranching(program, expression, frame);
        break;
      }
      const ways = inline(program, expansion.definition, () =>
        getWays(expansion.body, expansion.scope),
      );
      return combine([ways], () => expansion.apply(ways.emit));
    }
    case "Case": {
      const arms = expression.arms.map((arm) => ({
        condition: expectBool(compileValue(program, arm.condition, frame)),
        body: getWays(arm.body, frame.scope),
      }));
      const other = expression.other && getWays(expression.other, frame.scope);
      return combine(
        [...arms.map((arm) => arm.body), ...(other ? [other] : [])],
        () =>
          `(${arms.map((arm) => `${arm.condition.emit()} ? ${arm.body.emit()} : `).join("")}${other ? other.emit() : "H.deopt()"})`,
      );
    }
    default:
      break;
  }
  const guard = expectBool(compileValue(program, expression, frame));
  return { type: guard.type, emit: () => `(${guard.emit()})` };
};

interface Pending {
  expression: Expression;
  scope: TierScope;
  inlining: Definition[];
  variables?: string[];
  stateFunctions?: StateFunctionBindings[];
  loop?: Loop;
}

type StepMode = "Next" | "Enabled" | "Init";

const getStepFrame = (
  program: Program,
  item: Pending,
  primed: (string | undefined)[],
  mode: StepMode,
): Frame =>
  mode === "Init"
    ? {
        scope: item.scope,
        primed: primed.map(() => undefined),
        variables: primed.map((code) => code ?? UNASSIGNED_CODE),
        isNext: false,
        isInit: true,
      }
    : {
        scope: item.scope,
        primed,
        variables: item.variables ?? getVariableCodes(program),
        isNext: false,
        stateFunctions: item.stateFunctions,
        loop: item.loop,
      };

// TLC finds an action enabled where its conjuncts hold, whatever variables it leaves unassigned.
const compileStep = (
  program: Program,
  pending: Pending[],
  primed: (string | undefined)[],
  mode: StepMode,
): (() => string) => {
  const isEnabled = mode === "Enabled";
  const getEmitCode = (codes: (string | undefined)[]) => {
    if (isEnabled) {
      const successor = `[${codes.map((code) => code ?? "undefined").join(", ")}]`;
      return `if (emit(${successor})) break enabled;`;
    }
    if (mode === "Init") {
      const successor = `[${codes.map((code) => code ?? "undefined").join(", ")}]`;
      return `emit(${successor});`;
    }
    const isUnchanged = codes.flatMap((code, index) =>
      code === `v${index}`
        ? []
        : [code !== undefined && /^\w+$/.test(code) ? `${code} === v${index}` : "false"],
    );
    const unchangedExpr = isUnchanged.length === 0 ? "true" : isUnchanged.join(" && ");
    if (program.isScalarEmit) {
      const values = codes.map((code, index) => {
        if (code === undefined) return "undefined";
        return isNumberPlain(program.variableTypes[index], program.plains) ? `(${code}) | 0` : code;
      });
      return `emit(${values.join(", ")}, ${unchangedExpr});`;
    }
    const assigns = codes.map((code, index) => `S0[${index}] = ${code ?? "undefined"};`).join(" ");
    return `${assigns} emit(S0, ${unchangedExpr});`;
  };
  if (pending.length === 0) {
    // TLC fails on a step that leaves a variable unassigned only where it reaches the step.
    if (!isEnabled && primed.some((code) => code === undefined)) return () => "H.deopt();";
    return () => getEmitCode(primed);
  }
  // TLC with warnings on evaluates a step without branching once every variable is assigned.
  if (
    (mode === "Init" || (mode === "Next" && program.environment.runtime.isWarningEnabled)) &&
    primed.every((code) => code !== undefined)
  ) {
    const guards = pending.map((item) => {
      const frame = getStepFrame(program, item, primed, mode);
      if (item.expression.kind !== "Unchanged") {
        return expectBool(compileValue(program, item.expression, frame));
      }
      if (mode === "Init") throw UNSUPPORTED;
      const indexes = getProjectedVariables(program, item.expression.expression, item.scope);
      return {
        type: createBool(),
        emit: () => {
          const checks = indexes.map((index) =>
            getSameVariableCode(program, index, `${primed[index]}`, frame.variables[index]),
          );
          return checks.length === 0 ? "true" : `(${checks.join(" && ")} || H.deopt())`;
        },
      };
    });
    return () =>
      `if (${guards.map((guard) => `(${guard.emit()})`).join(" && ")}) { ${getEmitCode(primed)} }`;
  }
  const [first, ...rest] = pending;
  const expression = first.expression;
  const frame = getStepFrame(program, first, primed, mode);
  const continueWith = (
    scope: TierScope,
    expressions: Expression[],
    inlining = first.inlining,
    loop = first.loop,
  ) =>
    compileStep(
      program,
      [
        ...expressions.map((inner) => ({
          expression: inner,
          scope,
          inlining,
          variables: first.variables,
          stateFunctions: first.stateFunctions,
          loop,
        })),
        ...rest,
      ],
      primed,
      mode,
    );
  const continueInto = (definition: Definition, body: Expression, scope: TierScope) => {
    if (first.inlining.includes(definition)) throw UNSUPPORTED;
    return continueWith(scope, [body], [...first.inlining, definition]);
  };
  switch (expression.kind) {
    case "Selection":
      return continueWith(first.scope, [expression.expression]);
    case "And":
      return continueWith(first.scope, expression.operands);
    case "Or": {
      const depth = program.inlining.length;
      const compileBranch = (operand: Expression) => {
        const hoisted: [Loop, number][] = [];
        for (let loop = first.loop; loop; loop = loop.parent)
          hoisted.push([loop, loop.names.length]);
        try {
          return continueWith(first.scope, [operand]);
        } catch (error) {
          if (error !== UNKNOWN) throw error;
          program.inlining.length = depth;
          for (const [loop, length] of hoisted) loop.names.length = length;
          return undefined;
        }
      };
      const compileBranches = (branches: ((() => string) | undefined)[]): (() => string)[] => {
        let current = branches;
        for (;;) {
          const compiled = current.map(
            (branch, index) => branch ?? compileBranch(expression.operands[index]),
          );
          const waiting = compiled.filter((branch) => branch === undefined).length;
          if (waiting === 0) return compiled.filter((branch) => branch !== undefined);
          if (waiting === current.filter((branch) => branch === undefined).length) {
            if (program.isGuessing) throw UNKNOWN;
            const index = compiled.indexOf(undefined);
            program.isGuessing = true;
            try {
              compiled[index] = continueWith(first.scope, [expression.operands[index]]);
            } finally {
              program.isGuessing = false;
            }
          }
          current = compiled;
        }
      };
      const branches = compileBranches(expression.operands.map(() => undefined));
      return () => branches.map((branch) => `{ ${branch()} }`).join(" ");
    }
    case "Exists": {
      if (program.environment.runtime.version === "1.7.4") {
        for (const bound of expression.bounds) rejectStreamedBound(program, bound.set, frame.scope);
      }
      if (
        !hasStep(program, expression, frame) &&
        findRecordGroups(program, expression, frame) !== undefined
      ) {
        return repeatStep(
          program,
          compileWays(program, expression, frame),
          compileStep(program, rest, primed, mode),
        );
      }
      const bounds = compileBounds(program, expression.bounds, frame, true, expression.body);
      const body = continueWith(bounds.scope, [expression.body], first.inlining, bounds.frame.loop);
      return () => `${bounds.getHeaders()} { ${body()} }`;
    }
    case "If": {
      const condition = expectBool(compileValue(program, expression.condition, frame));
      const consequent = continueWith(first.scope, [expression.consequent]);
      const alternative = continueWith(first.scope, [expression.alternative]);
      return () => `if (${condition.emit()}) { ${consequent()} } else { ${alternative()} }`;
    }
    case "Case": {
      const arms = expression.arms.map((arm) => ({
        condition: expectBool(compileValue(program, arm.condition, frame)),
        body: continueWith(first.scope, [arm.body]),
      }));
      const other = expression.other && continueWith(first.scope, [expression.other]);
      return () =>
        `${arms.map((arm) => `if (${arm.condition.emit()}) { ${arm.body()} } else `).join("")}{ ${other ? other() : "H.deopt();"} }`;
    }
    case "Let": {
      const bindings = bindActionLet(program, expression, frame);
      const body = continueWith(bindings.scope, [expression.body]);
      return () => `{ ${getDeclarations(bindings.names)} ${body()} }`;
    }
    case "Label":
      return continueWith(first.scope, [expression.body]);
    case "BoxAction":
      return continueWith(first.scope, [
        {
          kind: "Or",
          operands: [
            expression.action,
            {
              kind: "Unchanged",
              expression: expression.subscript,
              location: expression.subscript.location,
            },
          ],
          location: expression.location,
        },
      ]);
    case "AngleAction":
      return continueWith(first.scope, [
        expression.action,
        {
          kind: "Apply",
          operator: "~",
          args: [
            {
              kind: "Unchanged",
              expression: expression.subscript,
              location: expression.subscript.location,
            },
          ],
          location: expression.subscript.location,
        },
      ]);
    case "Identifier": {
      const binding = first.scope.get(expression.name);
      if (binding?.kind === "Operator" && binding.definition.params.length === 0) {
        return continueInto(binding.definition, binding.definition.body, binding.scope);
      }
      const definition = binding ? undefined : resolveDefinition(program, expression.name);
      if (
        definition &&
        definition.params.length === 0 &&
        !isConstantLevel(definition, program.environment)
      ) {
        return continueInto(definition, definition.body, new Map());
      }
      break;
    }
    case "FunctionApplication": {
      const letFunction = getBranchingFunction(program, expression, frame);
      if (letFunction) {
        return repeatStep(
          program,
          compileFunctionWays(program, letFunction, expression, frame),
          compileStep(program, rest, primed, mode),
        );
      }
      const expansion = getFunctionExpansion(program, expression, frame);
      if (!expansion) {
        rejectSelfBranching(program, expression, frame);
        break;
      }
      const body = continueInto(expansion.definition, expansion.body, expansion.scope);
      return () => `{ ${expansion.declare()} ${body()} }`;
    }
    case "Forall": {
      // TLC conjoins the body for each element, so it goes on once for each way the conjunction holds.
      return repeatStep(
        program,
        compileWays(program, expression, frame),
        compileStep(program, rest, primed, mode),
      );
    }
    case "Apply": {
      const expansion = getExpansion(program, expression, frame);
      if (
        expansion?.definition.isRecursive === true &&
        !isAction(program, expression, frame.scope)
      ) {
        return repeatStep(
          program,
          compileRecursion(program, expansion.definition, expansion.scope, frame, "ways"),
          compileStep(program, rest, primed, mode),
        );
      }
      if (expansion) {
        return continueInto(expansion.definition, expansion.definition.body, expansion.scope);
      }
      const args = expression.args;
      if (expression.operator === "\\cdot" && args.length === 2) {
        if (mode !== "Next" || !isActionCompositionEnabled(program.environment.runtime)) {
          throw UNSUPPORTED;
        }
        const steps = compileStep(
          program,
          [{ ...first, expression: args[0] }],
          primed.map((code, index) => (code === undefined ? undefined : frame.variables[index])),
          mode,
        );
        const intermediates = getName(program, "s");
        const position = getName(program, "i");
        const intermediate = getName(program, "t");
        const variables = program.variableTypes.map(() => getName(program, "n"));
        const composed = compileStep(
          program,
          [{ ...first, expression: args[1], variables }, ...rest],
          primed,
          mode,
        );
        const reads = variables.map((name, index) => `${name} = ${intermediate}[${index}]`);
        return () => {
          const emitCollector = program.isScalarEmit
            ? `(${program.variableTypes.map((_type, index) => `_v${index}`).join(", ")}) => { ${intermediates}.push([${program.variableTypes.map((_type, index) => `_v${index}`).join(", ")}]); }`
            : `(successor) => { ${intermediates}.push(successor.slice()); }`;
          return `{ const ${intermediates} = []; { const emit = ${emitCollector}; ${steps()} } G[0] += ${intermediates}.length; for (let ${position} = 0; ${position} < ${intermediates}.length; ${position}++) { const ${intermediate} = ${intermediates}[${position}]; const ${reads.join(", ")}; ${composed()} } }`;
        };
      }
      // TLC runs the right side of A => B as an action where A holds.
      if (
        expression.operator === "=>" &&
        (hasPrime(args[1]) || isBranching(program, args[1], frame.scope))
      ) {
        const condition = expectBool(compileValue(program, args[0], frame));
        const consequent = continueWith(first.scope, [args[1]]);
        const alternative = compileStep(program, rest, primed, mode);
        return () => `if (${condition.emit()}) { ${consequent()} } else { ${alternative()} }`;
      }
      if (expression.operator === "=>") {
        return repeatStep(
          program,
          compileWays(program, expression, frame),
          compileStep(program, rest, primed, mode),
        );
      }
      if (args.length === 2 && (expression.operator === "=" || expression.operator === "\\in")) {
        const index =
          mode === "Init"
            ? getVariable(program, args[0], first.scope)
            : getPrimedVariable(program, args[0], first.scope);
        if (index !== undefined && primed[index] === undefined) {
          return compileAssignment(program, expression, index, frame, primed, rest, mode);
        }
      }
      break;
    }
    case "Unchanged": {
      if (mode === "Init") throw UNSUPPORTED;
      const substitutions = new Map<number, Substitution>();
      const indexes = getVariables(
        getProjection(program, expression.expression, first.scope, substitutions),
      );
      const values = [...substitutions].map((entry) => {
        const value = compileValue(program, entry[1].expression, {
          ...frame,
          scope: entry[1].scope,
        });
        unify(getVariableType(program, entry[0]), value.type);
        return { index: entry[0], name: getName(program, "n"), value };
      });
      const getCurrent = (index: number) =>
        values.find((value) => value.index === index)?.name ?? frame.variables[index];
      const assigned = primed.map((code, index) =>
        indexes.includes(index) && code === undefined ? getCurrent(index) : code,
      );
      const tail = compileStep(program, rest, assigned, mode);
      const checked = indexes.flatMap((index) => {
        const code = primed[index];
        return code === undefined ? [] : [{ index, code }];
      });
      return () => {
        const checks = checked.map((check) =>
          getSameVariableCode(program, check.index, check.code, getCurrent(check.index)),
        );
        return `{ ${values.map((value) => getConstantStatement(value.name, getStoredCode(program, value.index, value.value))).join(" ")} ${
          checks.length === 0 ? tail() : `if (${checks.join(" && ")}) { ${tail()} } else H.deopt();`
        } }`;
      };
    }
    default:
      break;
  }
  let guardTarget: Loop | undefined;
  if (
    frame.loop &&
    !frame.isEnumerated &&
    !frame.isInit &&
    !frame.isNext &&
    !frame.isCompiledTwice &&
    (frame.substitutions?.size ?? 0) === 0 &&
    !hasPrime(expression)
  ) {
    const builtin =
      expression.kind === "Apply"
        ? getBuiltinName(expression.operator, program.environment)
        : undefined;
    const isHoistable =
      builtin === "\\in" ||
      builtin === "\\notin" ||
      builtin === "\\subseteq" ||
      isEnumerating(program, expression, frame.scope);
    if (isHoistable) {
      for (let loop: Loop | undefined = frame.loop; loop; loop = loop.parent) {
        if (!isLoopInvariant(program, expression, frame.scope, loop, new Set())) break;
        guardTarget = loop;
      }
    }
  }
  const guard = guardTarget
    ? (() => {
        const value = expectBool(
          compileValue(program, expression, {
            ...frame,
            scope: getByNameScope(frame.scope, guardTarget.outer, new Map()),
            loop: guardTarget.parent,
          }),
        );
        const name = getName(program, "l");
        guardTarget.names.push({ name, value, isInline: true });
        return { type: value.type, emit: () => `(${name} ??= (${value.emit()}))` };
      })()
    : expectBool(compileValue(program, expression, frame));
  const tail = compileStep(program, rest, primed, mode);
  return () => `if (${guard.emit()}) { ${tail()} }`;
};

const hasUnassignedPrime = (program: Program, expression: Expression, frame: Frame) => {
  const visited = new Set<Definition>();
  const visit = (inner: Expression): boolean => {
    if (inner.kind === "Enabled") return false;
    if (inner.kind === "Prime" && inner.expression.kind === "Identifier") {
      const name = inner.expression.name;
      const global = frame.scope.has(name) ? undefined : findGlobalName(name, program.environment);
      return global?.kind === "Variable" && frame.primed[global.index] === undefined;
    }
    const name =
      inner.kind === "Identifier"
        ? inner.name
        : inner.kind === "Apply"
          ? inner.operator
          : undefined;
    const binding = name === undefined ? undefined : frame.scope.get(name);
    if (binding?.kind === "Operator" && !visited.has(binding.definition)) {
      visited.add(binding.definition);
      if (visit(binding.definition.body)) return true;
    }
    const definition =
      name === undefined || binding || isLocallyResolved(inner)
        ? undefined
        : getDefinition(name, program.environment);
    if (definition && !visited.has(definition)) {
      visited.add(definition);
      if (visit(definition.body)) return true;
    }
    return getChildren(inner).some(visit);
  };
  return visit(expression);
};

const isAssignedVariable = (program: Program, expression: Expression, frame: Frame) => {
  if (expression.kind !== "Identifier" || frame.scope.has(expression.name)) return false;
  const global = findGlobalName(expression.name, program.environment);
  return global?.kind === "Variable" && frame.primed[global.index] !== undefined;
};

// TLC evaluates a primed variable that the step has assigned as the value it assigned.
const hasStep = (program: Program, expression: Expression, frame: Frame): boolean =>
  expression.kind === "Prime"
    ? !isAssignedVariable(program, expression.expression, frame)
    : expression.kind === "Unchanged" ||
      expression.kind === "Enabled" ||
      getChildren(expression).some((child) => hasStep(program, child, frame));

const hasPrime = (expression: Expression): boolean =>
  expression.kind === "Prime" ||
  expression.kind === "Unchanged" ||
  expression.kind === "Enabled" ||
  getChildren(expression).some(hasPrime);

// TLC follows a name without parameters to the argument or definition it stands for.
const getNamedOperator = (program: Program, name: string, scope: TierScope) => {
  const binding = scope.get(name);
  const source = binding?.kind === "Code" ? binding.source : binding;
  if (source?.kind === "Operator")
    return source.definition.params.length === 0 ? source : undefined;
  if (binding) return undefined;
  const global = findGlobalName(name, program.environment);
  return global?.kind === "Definition" &&
    global.definition.kind === "Operator" &&
    global.definition.params.length === 0
    ? { definition: global.definition, scope: new Map() }
    : undefined;
};

const getVariable = (
  program: Program,
  givenExpression: Expression,
  givenScope: TierScope,
): number | undefined => {
  let expression = givenExpression;
  let scope = givenScope;
  for (let link = 0; link < TAIL_CALL_LIMIT; link++) {
    if (expression.kind !== "Identifier") return undefined;
    const operator = getNamedOperator(program, expression.name, scope);
    if (operator) {
      expression = operator.definition.body;
      scope = operator.scope;
      continue;
    }
    if (scope.has(expression.name)) return undefined;
    const global = findGlobalName(expression.name, program.environment);
    return global?.kind === "Variable" ? global.index : undefined;
  }
  throw createTailCallOverflow();
};

const getPrimedVariable = (
  program: Program,
  givenExpression: Expression,
  givenScope: TierScope,
): number | undefined => {
  let expression = givenExpression;
  let scope = givenScope;
  for (;;) {
    if (expression.kind === "Prime") return getVariable(program, expression.expression, scope);
    const operator =
      expression.kind === "Identifier"
        ? getNamedOperator(program, expression.name, scope)
        : undefined;
    if (!operator) return undefined;
    expression = operator.definition.body;
    scope = operator.scope;
  }
};

const compileAssignment = (
  program: Program,
  expression: Expression & { kind: "Apply" },
  index: number,
  frame: Frame,
  primed: (string | undefined)[],
  rest: Pending[],
  mode: StepMode,
): (() => string) => {
  const name = getName(program, "n");
  const assigned = primed.map((code, position) => (position === index ? name : code));
  const type = getVariableType(program, index);
  if (expression.operator === "=") {
    const value = expectType(compileValue(program, expression.args[1], frame), type);
    const tail = compileStep(program, rest, assigned, mode);
    return () =>
      `{ ${getConstantStatement(name, getStoredCode(program, index, value))} ${tail()} }`;
  }
  rejectStreamedBound(program, expression.args[1], frame.scope);
  const loop = (mode === "Init" ? compileInitialBound : compileBound)(
    program,
    expression.args[1],
    frame,
  );
  unify(loop.element, type);
  const tail = compileStep(program, rest, assigned, mode);
  return () => {
    const pool = getWidePoolIndex(type, program.plains);
    if (pool === undefined) return `${loop.header(name)} { ${tail()} }`;
    const records = getName(program, "q");
    return `${loop.header(records)} { const ${name} = RP[${pool}].pack(${records}); ${tail()} }`;
  };
};

type Projection = number | Projection[];

interface Substitution {
  expression: Expression;
  scope: TierScope;
}

const getProjection = (
  program: Program,
  expression: Expression,
  scope: TierScope,
  substitutions?: Map<number, Substitution>,
): Projection => {
  if (expression.kind === "Tuple") {
    return expression.elements.map((element) =>
      getProjection(program, element, scope, substitutions),
    );
  }
  if (expression.kind === "EnabledVariable" && substitutions) {
    const index = program.environment.variableIndex.get(expression.name);
    if (index === undefined || substitutions.has(index)) throw UNSUPPORTED;
    substitutions.set(index, { expression: expression.substitution, scope });
    return index;
  }
  if (expression.kind !== "Identifier" || scope.has(expression.name)) throw UNSUPPORTED;
  const global = findGlobalName(expression.name, program.environment);
  if (global?.kind === "Variable") return global.index;
  if (
    global?.kind === "Definition" &&
    global.definition.kind === "Operator" &&
    global.definition.params.length === 0
  ) {
    return getProjection(program, global.definition.body, new Map(), substitutions);
  }
  throw UNSUPPORTED;
};

const getVariables = (projection: Projection): number[] =>
  typeof projection === "number" ? [projection] : projection.flatMap(getVariables);

const getProjectedVariables = (program: Program, expression: Expression, scope: TierScope) =>
  getVariables(getProjection(program, expression, scope));

interface Words {
  data: Int32Array;
  size: number;
}

const growWords = (words: Words) => {
  const grown = new Int32Array(words.data.length * 2);
  grown.set(words.data);
  words.data = grown;
};

interface Bytes {
  data: Uint8Array;
  size: number;
}

const growBytes = (bytes: Bytes) => {
  const grown = new Uint8Array(bytes.data.length * 2);
  grown.set(bytes.data);
  bytes.data = grown;
};

const FINGERPRINT_PAGE_SIZE = 1 << 18;

const copyPairs = (
  lows: Int32Array,
  highs: Int32Array,
  count: number,
  target: Int32Array,
  start: number,
) => {
  let place = start | 0;
  for (let index = 0; index < count; index++) {
    target[place] = lows[index] | 0;
    target[place + 1] = highs[index] | 0;
    place = (place + 2) | 0;
  }
};
const LEAST_SHARED_FINGERPRINTS = 1 << 16;
const TABLE_LOAD = 7 / 8;
const INITIAL_TABLE_MASK = (1 << 17) - 1;
const SMALL_TABLE_MASK = (1 << 18) - 1;
const LEAST_RESERVED_SLOTS = 1 << 22;
const EMPTY_PAGE = new Uint8Array(0);
const NO_STATE: Plain[] = [];

const writeScalar = (bytes: Bytes, scalar: number) => {
  if (bytes.size + MAXIMUM_SCALAR_BYTES > bytes.data.length) growBytes(bytes);
  if (scalar >= 0 && scalar < 128) bytes.data[bytes.size++] = scalar;
  else bytes.size = writeVarint(bytes.data, bytes.size, scalar);
};

const SIZE_BASE = 4;

const writeValue = (bytes: Bytes, value: Value, plains: Plains): void => {
  if (typeof value === "boolean") return writeScalar(bytes, value ? 3 : 2);
  if (typeof value === "number") {
    writeScalar(bytes, 0);
    return writeScalar(bytes, value);
  }
  if (typeof value === "string" || value.kind === "ModelValue") {
    writeScalar(bytes, 1);
    return writeScalar(bytes, getAtom(plains, value));
  }
  if (value.kind === "LazyFunction") return writeValue(bytes, toFiniteFunction(value), plains);
  const items = value.kind === "Function" ? value.range : getElements(value);
  writeScalar(bytes, items.length + SIZE_BASE);
  if (value.kind === "Function") for (const inner of value.domain) writeValue(bytes, inner, plains);
  for (const inner of items) writeValue(bytes, inner, plains);
};

const readScalar = (cursor: Cursor) => {
  const first = cursor.data[cursor.position++];
  if (first < 128) return first;
  let zigzag = first & 127;
  for (let shift = 7; ; shift += 7) {
    const byte = cursor.data[cursor.position++];
    zigzag |= (byte & 127) << shift;
    if (byte < 128) return (zigzag >>> 1) ^ -(zigzag & 1);
  }
};

type PlainReader = (cursor: Cursor) => Plain;

const readPlains = (cursor: Cursor, length: number, read: PlainReader) => {
  // eslint-disable-next-line unicorn/no-new-array
  const items = new Array<Plain>(length);
  for (let index = 0; index < length; index++) items[index] = read(cursor);
  return items;
};

// V8 slows a function that meets arrays of several elements kinds, so copies are holey too.
const copyAsRead = (plains: Plain[]): Plain[] => {
  // eslint-disable-next-line unicorn/no-new-array
  const items = new Array<Plain>(plains.length);
  for (let index = 0; index < plains.length; index++) {
    const plain = plains[index];
    items[index] = Array.isArray(plain) ? copyAsRead(plain) : plain;
  }
  return items;
};

const readSize = (cursor: Cursor) => readScalar(cursor) - SIZE_BASE;

const readScalars = (cursor: Cursor, length: number, read: PlainReader) => {
  for (let index = 0; index < length; index++) read(cursor);
};

interface FieldLayout {
  position: number;
  read: PlainReader;
}

interface RecordLayout {
  blank: Plain[];
  fields: Map<Value, FieldLayout>;
}

const getRecordLayout = (layouts: RecordLayout[], names: Value[]) => {
  const layout = layouts.find(
    (candidate) =>
      candidate.fields.size === names.length && names.every((name) => candidate.fields.has(name)),
  );
  if (layout === undefined) throw UNSUPPORTED;
  return layout;
};

const getPlainReader = (
  type: Type,
  plains: Plains,
  readers: Map<Type, PlainReader>,
): PlainReader => {
  const resolved = resolveType(type);
  const known = readers.get(resolved);
  if (known) return known;
  switch (resolved.kind) {
    case "Bool":
      return (cursor) => readScalar(cursor) === 3;
    case "Opt":
      return (cursor) => {
        const tag = readScalar(cursor);
        return tag >= 2 ? tag === 3 : getOptionAtom(plains, plains.values[readScalar(cursor)]);
      };
    case "Int":
      return (cursor) => {
        readScalar(cursor);
        return readScalar(cursor);
      };
    case "Str":
      return (cursor) => {
        readScalar(cursor);
        return addAtom(resolved, plains, plains.values[readScalar(cursor)]);
      };
    case "Mix":
      return (cursor) => {
        const isAtom = readScalar(cursor) === 1;
        const scalar = readScalar(cursor);
        return isAtom ? getMixedAtom(resolved, plains, plains.values[scalar]) : scalar;
      };
    case "Map": {
      const readKey = getPlainReader(resolved.keys.element, plains, readers);
      const readValue = getPlainReader(resolved.values.element, plains, readers);
      const isKeyMask = isMapKeyMask(resolved.keys, plains);
      return (cursor) => {
        const length = readSize(cursor);
        const keys = readPlains(cursor, length, readKey);
        const values = readPlains(cursor, length, readValue);
        return [
          isKeyMask ? keys.reduce<number>((mask, key) => mask | HELPERS.bit(Number(key)), 0) : keys,
          values,
        ];
      };
    }
    case "Rec": {
      const layouts: RecordLayout[] = [];
      const read: PlainReader = (cursor) => {
        const first = readScalar(cursor);
        if (first === 1) return toPlain(plains.values[readScalar(cursor)], resolved, plains);
        const length = first - SIZE_BASE;
        // eslint-disable-next-line unicorn/no-new-array
        const names = new Array<Value>(length);
        for (let index = 0; index < length; index++) {
          readScalar(cursor);
          names[index] = plains.values[readScalar(cursor)];
        }
        const layout = layouts.length === 1 ? layouts[0] : getRecordLayout(layouts, names);
        const items = layout.blank.slice();
        for (let index = 0; index < length; index++) {
          const field = layout.fields.get(names[index]);
          if (field === undefined) throw UNSUPPORTED;
          items[field.position] = field.read(cursor);
        }
        return items;
      };
      readers.set(resolved, read);
      for (let index = 0; index < resolved.shapes.length; index++) {
        const shape = resolved.shapes[index];
        const tag = resolved.shapes.length === 1 ? [] : [index];
        layouts.push({
          blank: [...tag, ...shape.map(() => 0)],
          fields: new Map(
            shape.map((name, position) => [
              name,
              {
                position: tag.length + position,
                read: getPlainReader(getFieldType(resolved, name), plains, readers),
              },
            ]),
          ),
        });
      }
      return read;
    }
    case "Set": {
      const readElement = getPlainReader(resolved.element, plains, readers);
      if (!isMask(resolved, plains)) {
        return (cursor) => readPlains(cursor, readSize(cursor), readElement);
      }
      if (isRecMask(resolved, plains)) {
        const pool = getRecPool(resolved, plains);
        return (cursor) => {
          const length = readSize(cursor);
          let mask = 0;
          for (let index = 0; index < length; index++) {
            const plainRec = readElement(cursor);
            if (!Array.isArray(plainRec)) throw UNSUPPORTED;
            mask |= pool.bit(plainRec);
          }
          return mask;
        };
      }
      return (cursor) => {
        const length = readSize(cursor);
        let mask = 0;
        for (let index = 0; index < length; index++) {
          mask |= HELPERS.bit(Number(readElement(cursor)));
        }
        return mask;
      };
    }
    case "Fn": {
      const readKey = getPlainReader(resolved.key, plains, readers);
      const readRange = getPlainReader(resolved.range, plains, readers);
      const pack = getFnPack(resolved, plains);
      if (pack !== undefined) {
        return (cursor) => {
          const length = readSize(cursor);
          readScalars(cursor, length, readKey);
          let packed = 0;
          for (let index = 0; index < length; index++) {
            const item = readRange(cursor);
            if (pack.isBool) {
              if (item) packed |= 1 << index;
            } else {
              const scalar = Number(item);
              if (scalar < 0 || scalar > pack.mask) throw FN_WIDE;
              packed |= scalar << (index * pack.bits);
            }
          }
          return packed;
        };
      }
      return (cursor) => {
        const length = readSize(cursor);
        readScalars(cursor, length, readKey);
        return readPlains(cursor, length, readRange);
      };
    }
    case "Seq": {
      const readIndex = getPlainReader(createInt(), plains, readers);
      const readElement = getPlainReader(resolved.element, plains, readers);
      return (cursor) => {
        const length = readSize(cursor);
        readScalars(cursor, length, readIndex);
        return readPlains(cursor, length, readElement);
      };
    }
    case "Tup": {
      const readIndex = getPlainReader(createInt(), plains, readers);
      const elementReaders = resolved.elements.map((element) =>
        getPlainReader(element, plains, readers),
      );
      return (cursor) => {
        const first = readScalar(cursor);
        if (first === 1) return toPlain(plains.values[readScalar(cursor)], resolved, plains);
        const length = first - SIZE_BASE;
        if (length < resolved.minimum || length > elementReaders.length) throw UNSUPPORTED;
        readScalars(cursor, length, readIndex);
        // eslint-disable-next-line unicorn/no-new-array
        const items = new Array<Plain>(length);
        for (let index = 0; index < length; index++) items[index] = elementReaders[index](cursor);
        return items;
      };
    }
    default:
      return () => {
        throw UNSUPPORTED;
      };
  }
};

const setBits = (data: Int32Array, start: number, count: number) => {
  let word = start >>> 5;
  let offset = start & 31;
  let remaining = count | 0;
  while (remaining > 0) {
    const space = (32 - offset) | 0;
    const taken = remaining < space ? remaining : space;
    data[word] = data[word] | ((-1 >>> (32 - taken)) << offset);
    remaining = (remaining - taken) | 0;
    word = (word + 1) | 0;
    offset = 0;
  }
};

const pushFinds = (bits: Words, count: number) => {
  const end = bits.size + count + 1;
  while (end > bits.data.length * 32) growWords(bits);
  setBits(bits.data, bits.size, count);
  bits.size = end;
};

const pushAllFinds = (bits: Words, freshEnds: Int32Array, parents: number) => {
  const total = bits.size + freshEnds[parents - 1] + parents;
  while (total > bits.data.length * 32) growWords(bits);
  const data = bits.data;
  let start = bits.size | 0;
  let first = 0;
  for (let parent = 0; parent < parents; parent++) {
    const end = freshEnds[parent] | 0;
    const count = (end - first) | 0;
    const offset = start & 31;
    if (count + offset < 32) {
      const word = start >>> 5;
      data[word] = data[word] | (((1 << count) - 1) << offset);
    } else {
      setBits(data, start, count);
    }
    start = (start + count + 1) | 0;
    first = end;
  }
  bits.size = total;
};

const countOutDegrees = (outDegrees: number[], freshEnds: Int32Array, parents: number) => {
  let first = 0;
  for (let parent = 0; parent < parents; parent++) {
    const end = freshEnds[parent] | 0;
    const count = (end - first) | 0;
    outDegrees[count < OUT_DEGREE_BUCKETS ? count : OUT_DEGREE_BUCKETS - 1]++;
    first = end;
  }
};

const pushWord = (words: Words, word: number) => {
  if (words.size === words.data.length) growWords(words);
  words.data[words.size++] = word;
};

const MAXIMUM_WRITTEN_SIZE = 16;
const MAXIMUM_SCALAR_BYTES = 6;

const hasVariableSize = (type: Type): boolean => {
  const resolved = resolveType(type);
  if (resolved.kind === "Seq" || resolved.kind === "Set" || resolved.kind === "Map") return true;
  if (resolved.kind === "Rec") {
    return isRecursive(resolved) || [...resolved.fields.values()].some(hasVariableSize);
  }
  if (resolved.kind === "Tup") {
    return !isFixedTuple(resolved) || resolved.elements.some(hasVariableSize);
  }
  return resolved.kind === "Fn" && hasVariableSize(resolved.range);
};

const getFixedSize = (type: Type): number => {
  const resolved = resolveType(type);
  if (resolved.kind === "Seq" || resolved.kind === "Set") return 1;
  if (resolved.kind === "Mix" || resolved.kind === "Map") return 2;
  if (resolved.kind === "Rec") return isRecursive(resolved) ? 1 : getRecordSize(resolved);
  if (resolved.kind === "Fn") return resolved.domain.length * getFixedSize(resolved.range);
  if (resolved.kind === "Tup") {
    return resolved.elements.reduce(
      (sum, element) => sum + getFixedSize(element),
      isFixedTuple(resolved) ? 0 : 1,
    );
  }
  return 1;
};

const getRecordSize = (record: RecType) => {
  const sizes = record.shapes.map((shape) =>
    shape.reduce((sum, name) => sum + getFixedSize(getFieldType(record, name)), 0),
  );
  return Math.max(...sizes) + (sizes.length === 1 ? 0 : 1);
};

const getParts = (type: Type): Type[] => {
  if (type.kind === "Rec") return type.shapes[0].map((name) => getFieldType(type, name));
  if (type.kind === "Fn") return type.domain.map(() => type.range);
  if (type.kind === "Map") return [type.keys, type.values];
  if (type.kind === "Tup" && isFixedTuple(type)) return type.elements;
  throw UNSUPPORTED;
};

interface Codec {
  plains: Plains;
  functions: string[];
  names: { count: number };
  writers: Map<Type, string>;
  readers: Map<Type, string>;
  keyWriters: [Map<Type, string>, Map<Type, string>];
}

const RESERVE_CODE = `if (n + ${RESERVED_BYTES} > d.length) { W.size = n; H.addPage(W); d = W.data; n = W.size; }`;

const getWriter = (codec: Codec, type: Type, code: string, isInline = false): string => {
  const resolved = resolveType(type);
  if (resolved.kind === "Rec" && !isInline && isRecursive(resolved)) {
    const known = codec.writers.get(resolved);
    if (known) return `${known}(${code});`;
    if (getRecordSize(resolved) * MAXIMUM_SCALAR_BYTES > RESERVED_BYTES) throw UNSUPPORTED;
    const writer = getName(codec, "w");
    codec.writers.set(resolved, writer);
    codec.functions.push(
      `const ${writer} = (x) => { ${RESERVE_CODE} ${getWriter(codec, resolved, "x", true)} };`,
    );
    return `${writer}(${code});`;
  }
  if (getFixedSize(resolved) * MAXIMUM_SCALAR_BYTES > RESERVED_BYTES) throw UNSUPPORTED;
  if (resolved.kind === "Bool") return `d[n++] = ${code} ? 1 : 0;`;
  if (resolved.kind === "Opt") {
    return `t = ${code}; t = t === false ? 0 : t === true ? 1 : t + 2; if (t < 128) d[n++] = t; else n = H.varint(d, n, t);`;
  }
  const fnPack = getFnPack(resolved, codec.plains);
  if (fnPack !== undefined) {
    const byteCount = (fnPack.len * fnPack.bits + 7) >> 3;
    if (byteCount === 1) return `d[n++] = ${code};`;
    if (byteCount === 2) return `t = ${code}; d[n++] = t; d[n++] = t >>> 8;`;
    if (byteCount === 3) return `t = ${code}; d[n++] = t; d[n++] = t >>> 8; d[n++] = t >>> 16;`;
    return `t = ${code}; d[n++] = t; d[n++] = t >>> 8; d[n++] = t >>> 16; d[n++] = t >>> 24;`;
  }
  if (resolved.kind === "Int" || resolved.kind === "Str" || isMaskType(codec, resolved)) {
    return `t = ${code}; if (t >= 0 && t < 128) d[n++] = t; else n = H.varint(d, n, t);`;
  }
  if (resolved.kind === "Mix") {
    return `t = ${code}; if (t >= 0 && t < 64) d[n++] = t; else if (t >= ${ATOM_BASE} && t < ${ATOM_BASE + 64}) d[n++] = t - ${ATOM_BASE - 64}; else { if (t >= ${ATOM_BASE}) { d[n++] = ${ATOM_ESCAPE}; t -= ${ATOM_BASE}; } else d[n++] = ${INTEGER_ESCAPE}; if (t >= 0 && t < 128) d[n++] = t; else n = H.varint(d, n, t); }`;
  }
  if (resolved.kind === "Seq" || resolved.kind === "Set") {
    return `${getSequenceWriter(codec, resolved)}(${code});`;
  }
  const name = getName(codec, "p");
  if (resolved.kind === "Rec" && resolved.shapes.length > 1) {
    const cases = resolved.shapes.map((shape, tag) => {
      const fields = shape.map((field, index) =>
        getWriter(codec, getFieldType(resolved, field), `${name}[${index + 1}]`),
      );
      return `case ${tag}: ${fields.join(" ")} break;`;
    });
    return `{ const ${name} = ${code}; d[n++] = ${name}[0]; switch (${name}[0]) { ${cases.join(" ")} } }`;
  }
  if (resolved.kind === "Tup" && !isFixedTuple(resolved)) {
    const elements = resolved.elements.map((element, index) => {
      const writer = getWriter(codec, element, `${name}[${index}]`);
      return index < resolved.minimum ? writer : `if (${name}.length > ${index}) { ${writer} }`;
    });
    const tuple = `t = ${name}.length + 1; if (t < 128) d[n++] = t; else n = H.varint(d, n, t); ${elements.join(" ")}`;
    return `{ const ${name} = ${code}; ${resolved.isNullable ? `if (typeof ${name} === "number") { d[n++] = 0; t = ${name}; if (t < 128) d[n++] = t; else n = H.varint(d, n, t); } else { ${tuple} }` : tuple} }`;
  }
  const parts = getParts(resolved).map((part, index) =>
    getWriter(codec, part, `${name}[${index}]`),
  );
  return `{ const ${name} = ${code}; ${parts.join(" ")} }`;
};

const isMaskType = (codec: Codec, type: Type) => type.kind === "Set" && isMask(type, codec.plains);
const isPackedFnType = (codec: Codec, type: Type) => getFnPack(type, codec.plains) !== undefined;

const getSequenceWriter = (codec: Codec, type: SeqType | SetType) => {
  const known = codec.writers.get(type);
  if (known) return known;
  const name = getName(codec, "w");
  codec.writers.set(type, name);
  const element = `${name}e`;
  codec.functions.push(
    `const ${name} = (${name}s) => { t = ${name}s.length; if (t < 128) d[n++] = t; else n = H.varint(d, n, t); for (let ${name}i = 0; ${name}i < ${name}s.length; ${name}i++) { const ${element} = ${name}s[${name}i]; ${RESERVE_CODE} ${getWriter(codec, type.element, element)} } };`,
  );
  return name;
};

const getReader = (codec: Codec, type: Type): string => {
  const resolved = resolveType(type);
  if (resolved.kind === "Bool") return "(d[i++] !== 0)";
  if (resolved.kind === "Opt")
    return "((t = (t = d[i++]) < 128 ? t : rv(t)) < 2 ? t === 1 : t - 2)";
  const fnPack = getFnPack(resolved, codec.plains);
  if (fnPack !== undefined) {
    const byteCount = (fnPack.len * fnPack.bits + 7) >> 3;
    if (byteCount === 1) return "d[i++]";
    if (byteCount === 2) return "(d[i++] | (d[i++] << 8))";
    if (byteCount === 3) return "(d[i++] | (d[i++] << 8) | (d[i++] << 16))";
    return "(d[i++] | (d[i++] << 8) | (d[i++] << 16) | (d[i++] << 24))";
  }
  if (resolved.kind === "Int" || resolved.kind === "Str" || isMaskType(codec, resolved))
    return "((t = d[i++]) < 128 ? t : rv(t))";
  if (resolved.kind === "Mix") {
    return `((t = d[i++]) < 64 ? t : t < 128 ? t + ${ATOM_BASE - 64} : t === ${ATOM_ESCAPE} ? ${ATOM_BASE} + ((t = d[i++]) < 128 ? t : rv(t)) : ((t = d[i++]) < 128 ? t : rv(t)))`;
  }
  if (resolved.kind === "Seq" || resolved.kind === "Set") {
    const known = codec.readers.get(resolved);
    if (known) return `${known}()`;
    const name = getName(codec, "r");
    codec.readers.set(resolved, name);
    codec.functions.push(
      `const ${name} = () => { const length = (t = d[i++]) < 128 ? t : rv(t); const items = new Array(length); for (let index = 0; index < length; index++) items[index] = ${getReader(codec, resolved.element)}; return items; };`,
    );
    return `${name}()`;
  }
  if (resolved.kind === "Rec" && resolved.shapes.length > 1) {
    const known = codec.readers.get(resolved);
    if (known) return `${known}()`;
    const name = getName(codec, "r");
    codec.readers.set(resolved, name);
    const cases = resolved.shapes.map((shape, tag) => {
      const fields = shape.map((field) => getReader(codec, getFieldType(resolved, field)));
      return `case ${tag}: return [${[tag, ...fields].join(", ")}];`;
    });
    codec.functions.push(`const ${name} = () => { switch (d[i++]) { ${cases.join(" ")} } };`);
    return `${name}()`;
  }
  if (resolved.kind === "Tup" && !isFixedTuple(resolved)) {
    const known = codec.readers.get(resolved);
    if (known) return `${known}()`;
    const name = `r${codec.names.count++}`;
    codec.readers.set(resolved, name);
    const elements = resolved.elements.map((element) => getReader(codec, element));
    const cases = elements
      .slice(resolved.minimum - 1)
      .map(
        (_element, index) =>
          `case ${resolved.minimum + index + 1}: return [${elements.slice(0, resolved.minimum + index).join(", ")}];`,
      );
    const atom = resolved.isNullable ? "case 0: return (t = d[i++]) < 128 ? t : rv(t); " : "";
    codec.functions.push(
      `const ${name} = () => { switch ((t = d[i++]) < 128 ? t : rv(t)) { ${atom}${cases.join(" ")} } };`,
    );
    return `${name}()`;
  }
  return `[${getParts(resolved)
    .map((part) => getReader(codec, part))
    .join(", ")}]`;
};

const getStatePlan = (codec: Codec, type: Type, plans: Map<Type, StatePlan>): StatePlan => {
  const resolved = resolveType(type);
  const known = plans.get(resolved);
  if (known !== undefined) return known;
  const pack = getFnPack(resolved, codec.plains);
  const plan: StatePlan = {
    kind: PlanKind.Fixed,
    byteCount: pack === undefined ? 0 : (pack.len * pack.bits + 7) >> 3,
    isRecursive: false,
    items: [],
    shapes: [],
  };
  plans.set(resolved, plan);
  const getInner = (inner: Type) => getStatePlan(codec, inner, plans);
  if (resolved.kind === "Bool") {
    plan.kind = PlanKind.Boolean;
  } else if (resolved.kind === "Opt") {
    plan.kind = PlanKind.Option;
  } else if (pack !== undefined) {
    plan.kind = PlanKind.Packed;
  } else if (resolved.kind === "Int" || resolved.kind === "Str" || isMaskType(codec, resolved)) {
    plan.kind = PlanKind.Scalar;
  } else if (resolved.kind === "Mix") {
    plan.kind = PlanKind.Mixed;
  } else if (resolved.kind === "Seq" || resolved.kind === "Set") {
    plan.kind = PlanKind.List;
    plan.items = [getInner(resolved.element)];
  } else if (resolved.kind === "Rec" && resolved.shapes.length > 1) {
    plan.kind = PlanKind.Tagged;
    plan.isRecursive = isRecursive(resolved);
    plan.shapes = resolved.shapes.map((shape) =>
      shape.map((field) => getInner(getFieldType(resolved, field))),
    );
  } else if (resolved.kind === "Tup" && !isFixedTuple(resolved)) {
    plan.kind = PlanKind.Tuple;
    plan.items = resolved.elements.map(getInner);
  } else {
    plan.items = getParts(resolved).map(getInner);
  }
  return plan;
};

const getMovedPositions = (images: Images[], domain: Value[]) => {
  const positions = images.map((table) =>
    Int32Array.from(domain, (key) => {
      const image = permuteValue(key, table);
      const position = domain.findIndex((other) => isSameValue(other, image));
      if (position === -1) throw UNSUPPORTED;
      return position;
    }),
  );
  return positions.some((table) => table.some((position, index) => position !== index))
    ? positions
    : undefined;
};

const getSources = (targets: Int32Array) => {
  const sources = new Int32Array(targets.length);
  for (let source = 0; source < targets.length; source++) {
    const target = targets[source];
    sources[target] = source;
  }
  return sources;
};

const isPermutable = (images: Images[], type: Type, visited = new Set<Type>()): boolean => {
  const resolved = resolveType(type);
  if (visited.has(resolved)) return false;
  visited.add(resolved);
  const isInner = (inner: Type) => isPermutable(images, inner, visited);
  switch (resolved.kind) {
    case "Str":
    case "Mix":
    case "Opt":
      return true;
    case "Seq":
    case "Set":
      return isInner(resolved.element);
    case "Map":
      return isInner(resolved.keys) || isInner(resolved.values);
    case "Fn":
      return getMovedPositions(images, resolved.domain) !== undefined || isInner(resolved.range);
    case "Rec":
      return resolved.shapes.some((shape) =>
        shape.some((field) => isInner(getFieldType(resolved, field))),
      );
    case "Tup":
      return resolved.isNullable || resolved.elements.some(isInner);
    default:
      return false;
  }
};

const getKeyWriter = (
  program: Program,
  codec: Codec,
  images: Images[],
  type: Type,
  code: string,
  isPermuted: boolean,
): string => {
  const resolved = resolveType(type);
  if (!isPermutable(images, resolved)) return getWriter(codec, resolved, code);
  const getInner = (inner: Type, innerCode: string) =>
    getKeyWriter(program, codec, images, inner, innerCode, isPermuted);
  const varint = `if (t >= 0 && t < 128) d[n++] = t; else n = H.varint(d, n, t);`;
  const getSum = (length: string, element: string) => {
    const [first, second, start, aligned] = (["h", "h", "h", "h"] satisfies UnreservedPrefix[]).map(
      (prefix) => getName(program, prefix),
    );
    const word = (sum: string) =>
      [0, 8, 16, 24].map((shift) => `d[n++] = (${sum} >>> ${shift}) & 255;`).join(" ");
    return `let ${first} = 0, ${second} = 0; for (let j = 0; j < ${length}; j++) { ${RESERVE_CODE} const ${start} = n - W.start; while ((n & 3) !== 0) d[n++] = 0; const ${aligned} = n - W.start; ${element} while ((n & 3) !== 0) d[n++] = 0; H.hashWords(W.words, (W.start + ${aligned}) >> 2, n >> 2, U); ${first} = (${first} + U[0]) | 0; ${second} = (${second} + U[1]) | 0; n = W.start + ${start}; } t = ${length}; ${varint} ${word(first)} ${word(second)}`;
  };
  const name = getName(program, "k");
  const getRecordKeyWriter = (record: RecType, recordCode = code) => {
    if (record.shapes.length === 1) {
      return `{ const ${name} = ${recordCode}; ${getParts(record)
        .map((part, index) => getInner(part, `${name}[${index}]`))
        .join(" ")} }`;
    }
    const cases = record.shapes.map((shape, tag) => {
      const fields = shape.map((field, index) =>
        getInner(getFieldType(record, field), `${name}[${index + 1}]`),
      );
      return `case ${tag}: ${fields.join(" ")} break;`;
    });
    return `{ const ${name} = ${recordCode}; d[n++] = ${name}[0]; switch (${name}[0]) { ${cases.join(" ")} } }`;
  };
  switch (resolved.kind) {
    case "Str":
      return `t = ${isPermuted ? `P[${code}]` : code}; ${varint}`;
    case "Opt":
      return `t = ${code}; t = t === false ? 0 : t === true ? 1 : ${isPermuted ? "P[t]" : "t"} + 2; ${varint}`;
    case "Mix":
      return `{ let ${name} = ${code}; ${isPermuted ? `if (${name} >= ${ATOM_BASE}) ${name} = ${ATOM_BASE} + P[${name} - ${ATOM_BASE}];` : ""} ${getWriter(codec, resolved, name)} }`;
    case "Seq":
    case "Set":
    case "Map":
    case "Rec": {
      if (resolved.kind === "Rec" && !isRecursive(resolved)) return getRecordKeyWriter(resolved);
      const known = codec.keyWriters[Number(isPermuted)].get(resolved);
      const call = (writer: string) => `${writer}(${code}${isPermuted ? ", P, G" : ""});`;
      if (known) return call(known);
      const writer = getName(codec, "kw");
      codec.keyWriters[Number(isPermuted)].set(resolved, writer);
      const body =
        resolved.kind === "Rec"
          ? `${RESERVE_CODE} ${getRecordKeyWriter(resolved, "x")}`
          : resolved.kind === "Seq"
            ? `t = x.length; ${varint} for (let j = 0; j < x.length; j++) { ${RESERVE_CODE} ${getInner(resolved.element, "x[j]")} }`
            : resolved.kind === "Set"
              ? getSum("x.length", getInner(resolved.element, "x[j]"))
              : isPermutable(images, resolved.keys)
                ? getSum(
                    "x[0].length",
                    `${getInner(resolved.keys.element, "x[0][j]")} ${getInner(resolved.values.element, "x[1][j]")}`,
                  )
                : `${getWriter(codec, resolved.keys, "x[0]")} ${getInner(resolved.values, "x[1]")}`;
      codec.functions.push(`const ${writer} = (x${isPermuted ? ", P, G" : ""}) => { ${body} };`);
      return call(writer);
    }
    case "Fn": {
      const positions = isPermuted && getMovedPositions(images, resolved.domain);
      if (!positions) {
        return `{ const ${name} = ${code}; ${resolved.domain.map((_value, index) => getInner(resolved.range, `${name}[${index}]`)).join(" ")} }`;
      }
      const base = program.indexes.length;
      program.indexes.push(...positions.map(getSources));
      const sources = getName(program, "s");
      return `{ const ${name} = ${code}; const ${sources} = D[${base} + G]; ${resolved.domain.map((_value, index) => getInner(resolved.range, `${name}[${sources}[${index}]]`)).join(" ")} }`;
    }
    case "Tup":
      return `{ const ${name} = ${code}; ${getParts(resolved)
        .map((part, index) => getInner(part, `${name}[${index}]`))
        .join(" ")} }`;
    default:
      throw UNSUPPORTED;
  }
};

const getKeyPlan = (
  codec: Codec,
  images: Images[],
  type: Type,
  statePlans: Map<Type, StatePlan>,
  plans: Map<Type, KeyPlan>,
): KeyPlan => {
  const resolved = resolveType(type);
  const known = plans.get(resolved);
  if (known !== undefined) return known;
  const plan: KeyPlan = {
    kind: KeyKind.Fixed,
    plain: undefined,
    items: [],
    shapes: [],
    sources: undefined,
  };
  plans.set(resolved, plan);
  const getInner = (inner: Type) => getKeyPlan(codec, images, inner, statePlans, plans);
  if (images.length === 0 || !isPermutable(images, resolved)) {
    plan.kind = KeyKind.Plain;
    plan.plain = getStatePlan(codec, resolved, statePlans);
  } else if (resolved.kind === "Str") {
    plan.kind = KeyKind.Atom;
  } else if (resolved.kind === "Opt") {
    plan.kind = KeyKind.Option;
  } else if (resolved.kind === "Mix") {
    plan.kind = KeyKind.Mixed;
  } else if (resolved.kind === "Seq" || resolved.kind === "Set") {
    plan.kind = resolved.kind === "Seq" ? KeyKind.List : KeyKind.Set;
    plan.items = [getInner(resolved.element)];
  } else if (resolved.kind === "Map" && isPermutable(images, resolved.keys)) {
    plan.kind = KeyKind.Map;
    plan.items = [getInner(resolved.keys.element), getInner(resolved.values.element)];
  } else if (resolved.kind === "Rec" && resolved.shapes.length > 1) {
    plan.kind = KeyKind.Tagged;
    plan.shapes = resolved.shapes.map((shape) =>
      shape.map((field) => getInner(getFieldType(resolved, field))),
    );
  } else {
    plan.items = getParts(resolved).map(getInner);
    const positions =
      resolved.kind === "Fn" ? getMovedPositions(images, resolved.domain) : undefined;
    plan.sources = positions?.map(getSources);
  }
  return plan;
};

const getImagePlan = (
  program: Program,
  images: Images[],
  type: Type,
  orders: Map<Type, PlainOrder>,
  plans: Map<Type, ImagePlan>,
): ImagePlan => {
  const resolved = resolveType(type);
  const known = plans.get(resolved);
  if (known !== undefined) return known;
  const plan: ImagePlan = {
    kind: ImageKind.Same,
    order: getPlainOrder(resolved, program.plains, orders),
    items: [],
    shapes: [],
    positions: [],
    sources: undefined,
  };
  plans.set(resolved, plan);
  if (!isPermuted(program, images, resolved)) return plan;
  const getInner = (inner: Type) => getImagePlan(program, images, inner, orders, plans);
  switch (resolved.kind) {
    case "Str":
      plan.kind = ImageKind.Atom;
      break;
    case "Opt":
      plan.kind = ImageKind.Option;
      break;
    case "Mix":
      plan.kind = ImageKind.Mixed;
      break;
    case "Seq":
      plan.kind = ImageKind.List;
      plan.items = [getInner(resolved.element)];
      break;
    case "Set":
      plan.kind = closeType(resolved.element).kind === "Str" ? ImageKind.AtomSet : ImageKind.Set;
      plan.items = [getInner(resolved.element)];
      break;
    case "Fn":
      plan.kind = ImageKind.Function;
      plan.items = [getInner(resolved.range)];
      plan.sources = getMovedPositions(images, resolved.domain)?.map(getSources);
      break;
    case "Tup":
      plan.kind = isFixedTuple(resolved) ? ImageKind.Fields : ImageKind.Tuple;
      plan.items = resolved.elements.map(getInner);
      plan.positions = resolved.elements.map((_element, position) => position);
      break;
    case "Map":
      plan.kind = isPermuted(program, images, resolved.keys) ? ImageKind.Map : ImageKind.Values;
      plan.items = [getInner(resolved.keys), getInner(resolved.values)];
      plan.positions = [0, 1];
      break;
    case "Rec":
      if (resolved.shapes.length > 1) {
        plan.kind = ImageKind.Tagged;
        plan.shapes = resolved.shapes.map((shape) =>
          shape.map((field) => getInner(getFieldType(resolved, field))),
        );
        break;
      }
      plan.kind = ImageKind.Fields;
      plan.items = resolved.shapes[0].map((field) => getInner(getFieldType(resolved, field)));
      plan.positions = resolved.shapes[0]
        .toSorted((left, right) => compareValues(left, right))
        .map((field) => resolved.shapes[0].indexOf(field));
      break;
    default:
      throw UNSUPPORTED;
  }
  return plan;
};

const getStateImagePlan = (
  program: Program,
  images: Images[],
  variableOrder: number[],
): StateImagePlan => {
  const variables = variableOrder.filter((index) =>
    isPermuted(program, images, program.variableTypes[index]),
  );
  const orders = new Map<Type, PlainOrder>();
  const plans = new Map<Type, ImagePlan>();
  return {
    variables,
    plans: variables.map((index) =>
      getImagePlan(program, images, program.variableTypes[index], orders, plans),
    ),
  };
};

const getPermuteCode = (
  program: Program,
  images: Images[],
  type: Type,
  code: string,
): string | undefined => {
  const resolved = resolveType(type);
  const getElementCode = (element: Type, wrap: (name: string, inner: string) => string) => {
    const name = getName(program, "p");
    const inner = getPermuteCode(program, images, element, name);
    return inner && wrap(name, inner);
  };
  switch (resolved.kind) {
    case "Tup": {
      const tuple = getBinding(program, "t", code);
      const elements = resolved.elements.map((element, index) =>
        getPermuteCode(program, images, element, `${tuple.name}[${index}]`),
      );
      if (elements.every((element) => element === undefined) && !resolved.isNullable) {
        return undefined;
      }
      const permuted = elements.map((element, index) => element ?? `${tuple.name}[${index}]`);
      if (isFixedTuple(resolved)) return tuple.wrap(`[${permuted.join(", ")}]`);
      const atom = resolved.isNullable
        ? `typeof ${tuple.name} === "number" ? P[${tuple.name}] : `
        : "";
      const shorter = permuted
        .slice(resolved.minimum - 1, -1)
        .map(
          (_element, index) =>
            `${tuple.name}.length === ${resolved.minimum + index} ? [${permuted.slice(0, resolved.minimum + index).join(", ")}] : `,
        );
      return tuple.wrap(`${atom}${shorter.join("")}[${permuted.join(", ")}]`);
    }
    case "Str":
      return `P[${code}]`;
    case "Mix":
      return `((p) => (p >= ${ATOM_BASE} ? ${ATOM_BASE} + P[p - ${ATOM_BASE}] : p))(${code})`;
    case "Opt":
      return `((p) => (typeof p === "number" ? P[p] : p))(${code})`;
    case "Seq":
      return getElementCode(
        resolved.element,
        (name, inner) => `(${code}).map((${name}) => ${inner})`,
      );
    case "Set":
      if (isMask(resolved, program.plains)) return undefined;
      return getElementCode(
        resolved.element,
        (name, inner) =>
          `${getComparerHelperCode(program, resolved.element, "sortImage")}((${code}).map((${name}) => ${inner}))`,
      );
    case "Rec": {
      if (isRecursive(resolved)) {
        if (!isPermuted(program, images, resolved)) return undefined;
        const known = program.permuters.get(resolved);
        if (known) return `${known}(${code}, P, G)`;
        const permuter = getName(program, "q");
        program.permuters.set(resolved, permuter);
        const record = getName(program, "r");
        const cases = resolved.shapes.map((shape, tag) => {
          const fields = shape.map(
            (name, index) =>
              getPermuteCode(
                program,
                images,
                getFieldType(resolved, name),
                `${record}[${index + 1}]`,
              ) ?? `${record}[${index + 1}]`,
          );
          return `case ${tag}: return [${tag}, ${fields.join(", ")}];`;
        });
        program.comparers.functions.push(
          `const ${permuter} = (${record}, P, G) => { switch (${record}[0]) { ${cases.join(" ")} } };`,
        );
        return `${permuter}(${code}, P, G)`;
      }
      const offset = resolved.shapes.length === 1 ? 0 : 1;
      const record = getBinding(program, "r", code);
      const shapes = resolved.shapes.map((shape) =>
        shape.map(
          (name, index) =>
            getPermuteCode(
              program,
              images,
              getFieldType(resolved, name),
              `${record.name}[${index + offset}]`,
            ) ?? `${record.name}[${index + offset}]`,
        ),
      );
      if (
        shapes.every((fields) =>
          fields.every((field, index) => field === `${record.name}[${index + offset}]`),
        )
      ) {
        return undefined;
      }
      if (offset === 0) return record.wrap(`[${shapes[0].join(", ")}]`);
      const cases = shapes.map(
        (fields, tag) => `${record.name}[0] === ${tag} ? [${tag}, ${fields.join(", ")}] : `,
      );
      return record.wrap(`${cases.join("")}${record.name}`);
    }
    case "Fn": {
      const positions = getMovedPositions(images, resolved.domain);
      if (!positions) {
        return getElementCode(
          resolved.range,
          (name, inner) => `(${code}).map((${name}) => ${inner})`,
        );
      }
      const base = program.indexes.length;
      program.indexes.push(...positions);
      const name = getName(program, "p");
      const permuted = getPermuteCode(program, images, resolved.range, name) ?? name;
      return `((f) => { const t = D[${base} + G]; const o = new Array(f.length); for (let j = 0; j < f.length; j++) { const ${name} = f[j]; o[t[j]] = ${permuted}; } return o; })(${code})`;
    }
    case "Map": {
      const map = getBinding(program, "m", code);
      const values = getPermuteCode(program, images, resolved.values, `${map.name}[1]`);
      const keys = getElementCode(
        resolved.keys.element,
        (name, inner) => `(${map.name}[0]).map((${name}) => ${inner})`,
      );
      if (keys === undefined) return values && map.wrap(`[${map.name}[0], ${values}]`);
      return map.wrap(
        `${getComparerHelperCode(program, resolved.keys.element, "sortMap")}(${keys}, ${values ?? `${map.name}[1]`})`,
      );
    }
    default:
      return undefined;
  }
};

const getImageCompareCode = (
  program: Program,
  images: Images[],
  type: Type,
  code: string,
  other: string,
): string => {
  const resolved = resolveType(type);
  if (!isPermuted(program, images, resolved)) return getCompareCode(program, type, code, other);
  if (resolved.kind === "Set" && closeType(resolved.element).kind === "Str") {
    return `H.compareAtomImage(R, P, V, ${code}, ${other})`;
  }
  if (!isComparedInPlace(program, images, resolved)) {
    return getCompareCode(
      program,
      type,
      getPermuteCode(program, images, type, code) ?? code,
      other,
    );
  }
  const [value, against, index] = (["f", "r", "k"] satisfies UnreservedPrefix[]).map((prefix) =>
    getName(program, prefix),
  );
  const getLoop = (length: string, source: string, element: Type) =>
    `((${value}, ${against}) => { ${length} for (let ${index} = 0; ${index} < ${value}.length; ${index}++) { const c = ${getImageCompareCode(program, images, element, `${value}[${source}]`, `${against}[${index}]`)}; if (c !== 0) return c; } return 0; })(${code}, ${other})`;
  if (resolved.kind === "Seq") {
    return getLoop(
      `if (${value}.length !== ${against}.length) return ${value}.length - ${against}.length;`,
      index,
      resolved.element,
    );
  }
  if (resolved.kind === "Fn") {
    const positions = getMovedPositions(images, resolved.domain);
    if (!positions) return getLoop("", index, resolved.range);
    const base = program.indexes.length;
    program.indexes.push(...positions.map(getSources));
    const sources = getName(program, "s");
    return getLoop(`const ${sources} = D[${base} + G];`, `${sources}[${index}]`, resolved.range);
  }
  if (resolved.kind !== "Tup" && resolved.kind !== "Map" && resolved.kind !== "Rec") {
    throw UNSUPPORTED;
  }
  const fields =
    resolved.kind === "Tup"
      ? resolved.elements.map((element, position) => ({ type: element, position }))
      : resolved.kind === "Map"
        ? [
            { type: resolved.keys, position: 0 },
            { type: resolved.values, position: 1 },
          ]
        : resolved.shapes[0]
            .toSorted((left, right) => compareValues(left, right))
            .map((name) => ({
              type: getFieldType(resolved, name),
              position: resolved.shapes[0].indexOf(name),
            }));
  const chain = fields.map(
    (field) =>
      `c = ${getImageCompareCode(program, images, field.type, `${value}[${field.position}]`, `${against}[${field.position}]`)}; if (c !== 0) return c;`,
  );
  return `((${value}, ${against}) => { let c; ${chain.join(" ")} return 0; })(${code}, ${other})`;
};

interface KeyField {
  kind: "Int" | "Bool" | "Str" | "Mix";
  access: string;
}

interface KeyShape {
  rank: number;
  fields: KeyField[];
}

interface KeyedImage {
  prepare: string;
  compare: string;
  take: string;
}

const getKeyFields = (fields: { type: Type; access: string }[]) => {
  const keyFields: KeyField[] = [];
  for (const field of fields) {
    const kind = closeType(field.type).kind;
    if (kind !== "Int" && kind !== "Bool" && kind !== "Str" && kind !== "Mix") return undefined;
    keyFields.push({ kind, access: field.access });
  }
  return keyFields;
};

const getKeyShapes = (element: Type): KeyShape[] | undefined => {
  const resolved = closeType(element);
  if (resolved.kind === "Str" || resolved.kind === "Mix") {
    return [{ rank: 0, fields: [{ kind: resolved.kind, access: "" }] }];
  }
  if (resolved.kind === "Tup" && isFixedTuple(resolved)) {
    const fields = getKeyFields(
      resolved.elements.map((innerType, position) => ({
        type: innerType,
        access: `[${position}]`,
      })),
    );
    return fields && [{ rank: 0, fields }];
  }
  if (resolved.kind !== "Rec") return undefined;
  const offset = resolved.shapes.length === 1 ? 0 : 1;
  const orders = resolved.shapes.map((shape) =>
    shape.toSorted((left, right) => compareValues(left, right)),
  );
  const shapes: KeyShape[] = [];
  for (const [tag, order] of orders.entries()) {
    const fields = getKeyFields(
      order.map((name) => ({
        type: getFieldType(resolved, name),
        access: `[${offset + resolved.shapes[tag].indexOf(name)}]`,
      })),
    );
    if (fields === undefined) return undefined;
    shapes.push({
      rank: orders.filter((other) => compareShapes(order, other) > 0).length,
      fields,
    });
  }
  return shapes;
};

const getKeyedImage = (program: Program, type: Type): KeyedImage | undefined => {
  const resolved = resolveType(type);
  if (resolved.kind !== "Set" || isMask(resolved, program.plains)) return undefined;
  const shapes = getKeyShapes(resolved.element);
  if (shapes === undefined) return undefined;
  const [
    offset,
    radix,
    span,
    keys,
    smallestKeys,
    keyedImage,
    keyOf,
    keyOfSmallest,
    fill,
    prepare,
    compare,
    take,
  ] = Array.from({ length: 12 }, () => getName(program, "x"));
  const radices = { Str: "R.length", Int: radix, Bool: "2", Mix: `(R.length + ${radix})` };
  const getKey = (shape: KeyShape, getRank: (code: string) => string) =>
    shape.fields.reduce((key, field, index) => {
      const code = `e${field.access}`;
      const digits = {
        Str: getRank(code),
        Int: `(${code} + ${offset})`,
        Bool: `(${code} ? 1 : 0)`,
        Mix: `((p) => (p >= ${ATOM_BASE} ? ${getRank(`p - ${ATOM_BASE}`)} : R.length + p + ${offset}))(${code})`,
      };
      return index === 0
        ? digits[field.kind]
        : `(${key}) * ${radices[field.kind]} + ${digits[field.kind]}`;
    }, "0");
  const getKeyOf = (parameters: string, getRank: (code: string) => string) =>
    shapes.length === 1
      ? `(${parameters}) => ${getKey(shapes[0], getRank)}`
      : `(${parameters}) => { switch (e[0]) { ${shapes.map((shape, tag) => `${tag === shapes.length - 1 ? "default" : `case ${tag}`}: return ${shape.rank} * ${span} + ${getKey(shape, getRank)};`).join(" ")} } }`;
  const scans = shapes.map((shape) =>
    shape.fields
      .filter((field) => field.kind === "Int" || field.kind === "Mix")
      .map(
        (field) =>
          `{ const v = e${field.access}; ${field.kind === "Mix" ? `if (v < ${ATOM_BASE}) ` : ""}{ if (v < l) l = v; if (v > h) h = v; } }`,
      )
      .join(" "),
  );
  const scan = scans.every((code) => code === "")
    ? ""
    : `let l = Infinity, h = -Infinity; for (let j = 0; j < set.length; j++) { const e = set[j]; ${shapes.length === 1 ? scans[0] : `switch (e[0]) { ${scans.map((code, tag) => `case ${tag}: ${code} break;`).join(" ")} }`} } ${offset} = h < l ? 0 : -l; ${radix} = h < l ? 1 : h - l + 1;`;
  const spans = shapes.map(
    (shape) => shape.fields.map((field) => radices[field.kind]).join(" * ") || "1",
  );
  program.comparers.functions.push(
    `let ${offset} = 0, ${radix} = 1, ${span} = 1, ${keys} = new Float64Array(16), ${smallestKeys} = new Float64Array(16), ${keyedImage} = -2;`,
    `const ${keyOf} = ${getKeyOf("e, P", (code) => `R[P[${code}]]`)};`,
    `const ${keyOfSmallest} = ${getKeyOf("e", (code) => `R[${code}]`)};`,
    `const ${fill} = (K, set, P) => { let moves = 0; for (let j = 0; j < set.length; j++) { const key = ${keyOf}(set[j], P); let p = j; for (; p > 0 && key < K[p - 1]; p--) K[p] = K[p - 1]; K[p] = key; moves += j - p; if (moves > set.length * ${MAXIMUM_MOVES_PER_ELEMENT}) { for (let rest = j + 1; rest < set.length; rest++) K[rest] = ${keyOf}(set[rest], P); K.subarray(0, set.length).sort(); return; } } };`,
    `const ${prepare} = (set) => { ${scan} ${span} = ${spans.length === 1 ? spans[0] : `Math.max(${spans.join(", ")})`}; if (${keys}.length < set.length) { ${keys} = new Float64Array(2 * set.length); ${smallestKeys} = new Float64Array(2 * set.length); } ${keyedImage} = -2; return ${span} * ${shapes.length} <= ${2 ** 53}; };`,
    `const ${compare} = (set, P, G) => { if (${keyedImage} !== G) { if (G === -1) { for (let j = 0; j < set.length; j++) ${smallestKeys}[j] = ${keyOfSmallest}(set[j]); } else ${fill}(${smallestKeys}, set, A[G]); ${keyedImage} = G; } ${fill}(${keys}, set, P); for (let j = 0; j < set.length; j++) { const c = ${keys}[j] - ${smallestKeys}[j]; if (c !== 0) return c; } return 0; };`,
    `const ${take} = (G) => { const K = ${keys}; ${keys} = ${smallestKeys}; ${smallestKeys} = K; ${keyedImage} = G; };`,
  );
  return { prepare, compare, take };
};

const isComparedInPlace = (program: Program, images: Images[], resolved: Type) =>
  resolved.kind === "Seq" ||
  resolved.kind === "Fn" ||
  (resolved.kind === "Tup" && isFixedTuple(resolved)) ||
  (resolved.kind === "Map" && !isPermuted(program, images, resolved.keys)) ||
  (resolved.kind === "Rec" && resolved.shapes.length === 1);

const isPermuted = (
  program: Program,
  images: Images[],
  type: Type,
  visited = new Set<Type>(),
): boolean => {
  const resolved = resolveType(type);
  if (visited.has(resolved)) return false;
  visited.add(resolved);
  const isElementPermuted = (element: Type) => isPermuted(program, images, element, visited);
  switch (resolved.kind) {
    case "Str":
    case "Mix":
    case "Opt":
      return true;
    case "Tup":
      return resolved.isNullable || resolved.elements.some(isElementPermuted);
    case "Seq":
      return isElementPermuted(resolved.element);
    case "Set":
      return !isMask(resolved, program.plains) && isElementPermuted(resolved.element);
    case "Rec":
      return [...resolved.fields.values()].some(isElementPermuted);
    case "Fn":
      return (
        getMovedPositions(images, resolved.domain) !== undefined ||
        isElementPermuted(resolved.range)
      );
    case "Map":
      return isElementPermuted(resolved.keys.element) || isElementPermuted(resolved.values);
    default:
      return false;
  }
};

const getSignatureCode = (
  program: Program,
  sites: { count: number },
  type: Type,
  code: string,
  scale = "1",
): string | undefined => {
  const resolved = resolveType(type);
  const getWeight = () => Math.imul(++sites.count, 0x9e3779b1);
  const getLoop = (element: Type, elements: string) => {
    const name = getName(program, "e");
    const inner = getSignatureCode(program, sites, element, name, scale);
    return inner && `${getIndexedLoop(program, name, elements)} { ${inner} }`;
  };
  const getScalarCode = (scalar: Type, scalarCode: string) => {
    const resolvedScalar = resolveType(scalar);
    if (resolvedScalar.kind === "Bool") return `(${scalarCode} ? 2 : 1)`;
    return resolvedScalar.kind === "Int" ||
      (resolvedScalar.kind === "Set" && isMask(resolvedScalar, program.plains))
      ? `(${scalarCode} + 1)`
      : undefined;
  };
  switch (resolved.kind) {
    case "Str":
      return `Z[${code}] += Math.imul(${getWeight()}, ${scale});`;
    case "Mix":
      return `if (${code} >= ${ATOM_BASE}) Z[${code} - ${ATOM_BASE}] += Math.imul(${getWeight()}, ${scale});`;
    case "Opt":
      return `if (typeof ${code} === "number") Z[${code}] += Math.imul(${getWeight()}, ${scale});`;
    case "Seq":
      return getLoop(resolved.element, code);
    case "Set":
      return isMask(resolved, program.plains) ? undefined : getLoop(resolved.element, code);
    case "Rec": {
      if (isRecursive(resolved)) throw UNSUPPORTED;
      const record = getName(program, "r");
      const hash = getName(program, "h");
      const offset = resolved.shapes.length === 1 ? 0 : 1;
      const shapes = resolved.shapes.map((shape) => {
        const fields = shape.map((field, index) => ({
          type: getFieldType(resolved, field),
          code: `${record}[${index + offset}]`,
        }));
        const scalars = fields.flatMap((field) => getScalarCode(field.type, field.code) ?? []);
        const signatures = fields.flatMap(
          (field) =>
            getSignatureCode(
              program,
              sites,
              field.type,
              field.code,
              scalars.length === 0 ? scale : hash,
            ) ?? [],
        );
        if (signatures.length === 0) return "";
        const hashing = scalars.reduce(
          (previous, scalar) => `Math.imul(${previous} ^ ${scalar}, 16777619)`,
          scale,
        );
        return `${scalars.length === 0 ? "" : `const ${hash} = ${hashing};`} ${signatures.join(" ")}`;
      });
      if (shapes.every((shape) => shape === "")) return undefined;
      if (offset === 0) return `{ const ${record} = ${code}; ${shapes[0]} }`;
      const cases = shapes.map((shape, tag) => `case ${tag}: { ${shape} } break;`);
      return `{ const ${record} = ${code}; switch (${record}[0]) { ${cases.join(" ")} } }`;
    }
    case "Fn": {
      const functionValue = getName(program, "f");
      const weight = getWeight();
      const keys = resolved.domain.flatMap((key, position) => {
        const id =
          typeof key === "object" && key.kind === "ModelValue"
            ? program.plains.ids.get(key)
            : undefined;
        const value = getScalarCode(resolved.range, `${functionValue}[${position}]`);
        return id === undefined || value === undefined
          ? []
          : [`Z[${id}] += Math.imul(Math.imul(${weight}, ${scale}), ${value});`];
      });
      const values = getLoop(resolved.range, functionValue);
      if (keys.length === 0 && values === undefined) return undefined;
      return `{ const ${functionValue} = ${code}; ${keys.join(" ")} ${values ?? ""} }`;
    }
    case "Map": {
      const parts = [
        getSignatureCode(program, sites, resolved.keys, `(${code})[0]`, scale),
        getSignatureCode(program, sites, resolved.values, `(${code})[1]`, scale),
      ].filter((part) => part !== undefined);
      return parts.length === 0 ? undefined : parts.join(" ");
    }
    default:
      return undefined;
  }
};

const getSignaturePlan = (
  program: Program,
  sites: { count: number },
  type: Type,
): SignaturePlan | undefined => {
  const resolved = resolveType(type);
  const getWeight = () => Math.imul(++sites.count, 0x9e3779b1);
  const createPlan = (kind: number, fields: Partial<SignaturePlan>): SignaturePlan => ({
    kind,
    weight: 0,
    positions: [],
    items: [],
    shapes: [],
    atoms: [],
    ...fields,
  });
  const isScalar = (scalar: Type) => {
    const resolvedScalar = resolveType(scalar);
    return (
      resolvedScalar.kind === "Bool" ||
      resolvedScalar.kind === "Int" ||
      (resolvedScalar.kind === "Set" && isMask(resolvedScalar, program.plains))
    );
  };
  const getInner = (inner: Type) => getSignaturePlan(program, sites, inner);
  switch (resolved.kind) {
    case "Str":
      return createPlan(SignatureKind.Atom, { weight: getWeight() });
    case "Mix":
      return createPlan(SignatureKind.Mixed, { weight: getWeight() });
    case "Opt":
      return createPlan(SignatureKind.Option, { weight: getWeight() });
    case "Seq":
    case "Set": {
      if (resolved.kind === "Set" && isMask(resolved, program.plains)) return undefined;
      const item = getInner(resolved.element);
      return item && createPlan(SignatureKind.List, { items: [item] });
    }
    case "Rec": {
      const offset = resolved.shapes.length === 1 ? 0 : 1;
      const shapes = resolved.shapes.map((shape) => {
        const types = shape.map((field) => getFieldType(resolved, field));
        const signatures = types.map(getInner);
        const kept = types.flatMap((_field, index) =>
          signatures[index] === undefined ? [] : [index + offset],
        );
        return {
          scalars: types.flatMap((field, index) => (isScalar(field) ? [index + offset] : [])),
          positions: kept,
          items: signatures.filter((signature) => signature !== undefined),
        };
      });
      if (shapes.every((shape) => shape.items.length === 0)) return undefined;
      return createPlan(SignatureKind.Record, { shapes });
    }
    case "Fn": {
      const weight = getWeight();
      const atoms: number[] = [];
      const positions: number[] = [];
      for (const [position, key] of resolved.domain.entries()) {
        const isAtom = typeof key === "object" && key.kind === "ModelValue";
        const id = isAtom ? program.plains.ids.get(key) : undefined;
        if (id === undefined || !isScalar(resolved.range)) continue;
        atoms.push(id);
        positions.push(position);
      }
      const values = getInner(resolved.range);
      if (atoms.length === 0 && values === undefined) return undefined;
      return createPlan(SignatureKind.Function, {
        weight,
        atoms,
        positions,
        items: values === undefined ? [] : [values],
      });
    }
    case "Map": {
      const parts = [getInner(resolved.keys), getInner(resolved.values)];
      const items = parts.filter((part) => part !== undefined);
      if (items.length === 0) return undefined;
      const positions = parts.flatMap((part, position) => (part === undefined ? [] : [position]));
      return createPlan(SignatureKind.Map, { items, positions });
    }
    default:
      return undefined;
  }
};

const getBoundValues = (program: Program, scope: Scope | undefined) => {
  const bound = new Map<string, BoundValue>();
  for (let current = scope; current !== undefined; current = current.parent) {
    const binding = current.binding;
    if (bound.has(current.name)) continue;
    if (
      binding.kind === "Thunk" &&
      binding.control === "Clear" &&
      (binding.cache !== undefined ||
        (isUnassigned(binding.state) && isUnassigned(binding.next)) ||
        getLevel(binding.expression, binding.scope, program.environment) === CONSTANT_LEVEL)
    ) {
      bound.set(current.name, { name: current.name, value: undefined, thunk: binding });
      continue;
    }
    if (binding.kind !== "Value" || binding.argument !== undefined) throw UNSUPPORTED;
    bound.set(current.name, { name: current.name, value: binding.value, thunk: undefined });
  }
  return [...bound.values()];
};

type ThunkBinding = Extract<Scope["binding"], { kind: "Thunk" }>;

interface BoundValue {
  name: string;
  value: Value | undefined;
  thunk: ThunkBinding | undefined;
}

const getAtomScope = (
  program: Program,
  bound: BoundValue[],
  parameters: Map<number, LiveParameter>,
) => {
  const atomScope = new Map<string, Binding>();
  for (let index = 0; index < bound.length; index++) {
    const item = bound[index];

    const thunk = item.thunk;
    if (thunk) {
      atomScope.set(item.name, {
        kind: "Operator",
        definition: {
          kind: "Operator",
          name: item.name,
          params: [],
          body: thunk.expression,
          isLocal: true,
          isRecursive: false,
          location: thunk.expression.location,
        },
        scope: getCheckScope(program, thunk.scope),
      });
      continue;
    }
    const value = item.value;
    if (value === undefined) throw UNSUPPORTED;
    const parameter = parameters.get(index);
    atomScope.set(item.name, {
      kind: "Code",
      compiled: parameter?.compiled ?? compileConstant(program, value),
      source: undefined,
      constant: parameter ? undefined : value,
    });
  }
  return atomScope;
};

const getCheckScope = (program: Program, scope: Scope | undefined): TierScope =>
  getAtomScope(program, getBoundValues(program, scope), new Map());

interface LiveParameter {
  compiled: Compiled;
  code: string;
  getPlain: (value: Value) => Plain;
}

const compileParameter = (program: Program, value: Value): LiveParameter => {
  const type = getConstantType(program, value);
  const code = getName(program, "w");
  const isStandIn = type.kind === "Str" && type.isStandIn;
  const isDeopted = () => isStandIn && isStructure(resolveType(type));
  return {
    compiled: { type, emit: () => (isDeopted() ? "H.deopt()" : code) },
    code,
    getPlain: (bound) => (isDeopted() ? 0 : toPlain(bound, type, program.plains)),
  };
};

const isSameScalarKind = (left: Value, right: Value) =>
  typeof left === "object"
    ? left.kind === "ModelValue" &&
      typeof right === "object" &&
      right.kind === "ModelValue" &&
      left.type === right.type
    : typeof left === typeof right;

const getAtomNodes = (atom: LiveAtom) => {
  if (atom.kind === "Enabled") {
    const step = atom.step;
    return step.kind === "AngleAction"
      ? { node: step.action, subscript: step.subscript }
      : { node: step, subscript: undefined };
  }
  return { node: atom.expression, subscript: atom.kind === "Action" ? atom.subscript : undefined };
};

const getLiveGroups = (
  atoms: LiveAtom[],
  boundValues: BoundValue[][],
  scope: Scope | undefined,
) => {
  const groups: number[][] = [];
  const byNode = new Map<Expression, number[][]>();
  for (let position = 0; position < atoms.length; position++) {
    const atom = atoms[position];

    const nodes = getAtomNodes(atom);
    const bound = boundValues[position];
    const candidates = byNode.get(nodes.node) ?? [];
    const found = candidates.find((members) => {
      const leader = atoms[members[0]];
      const leaderBound = boundValues[members[0]];
      return (
        leader.kind === atom.kind &&
        getAtomNodes(leader).subscript === nodes.subscript &&
        (leader.scope === scope) === (atom.scope === scope) &&
        leaderBound.length === bound.length &&
        leaderBound.every((item, index) => {
          const other = bound[index];
          return (
            item.name === other.name &&
            item.thunk === other.thunk &&
            (item.value === other.value ||
              (item.value !== undefined &&
                other.value !== undefined &&
                isSameScalarKind(item.value, other.value)))
          );
        })
      );
    });
    if (found) {
      found.push(position);
      continue;
    }
    const members = [position];
    groups.push(members);
    byNode.set(nodes.node, [...candidates, members]);
  }
  return groups;
};

const bindSubstitutions = (program: Program, frame: Frame) => {
  const names: LazyDefinition[] = [];
  const scope = new Map(frame.scope);
  const substitutions = new Map(frame.substitutions);
  for (const [name, binding] of frame.scope) {
    if (binding.kind !== "Operator") continue;
    const body = binding.definition.body;
    if (
      isConstantExpression(program, body, binding.scope) ||
      isAction(program, body, binding.scope)
    ) {
      continue;
    }
    const nextFrame = getNextFrame(frame);
    const [current, next] = [frame, nextFrame].map((inner) => {
      const value = inline(program, binding.definition, () =>
        compileValue(program, body, { ...inner, scope: binding.scope }),
      );
      const lazy = getName(program, "l");
      names.push({ name: lazy, value });
      return { type: value.type, emit: () => getLazyCode(lazy) };
    });
    unify(current.type, next.type);
    const shared: CodeBinding = {
      kind: "Code",
      compiled: current,
      source: binding,
      next: { compiled: next, variables: nextFrame.variables },
    };
    scope.set(name, shared);
    substitutions.set(body, shared);
  }
  return { ...frame, scope, substitutions, names };
};

const compileInit = (program: Program, check: TypedCheck, unprimed: undefined[]) => {
  try {
    return compileStep(
      program,
      [{ expression: check.init, scope: getCheckScope(program, check.scope), inlining: [] }],
      unprimed,
      "Init",
    );
  } catch (error) {
    throw isRetried(error) ? INIT : error;
  }
};

const isVariableList = (program: Program, view: Expression) => {
  try {
    return getProjectedVariables(program, view, new Map()).length > 0;
  } catch (error) {
    if (error === UNSUPPORTED) return false;
    throw error;
  }
};

const compileView = (program: Program, view: Expression, unprimed: undefined[]) => {
  if (
    isExpressionImpure([view], program.environment, "any") ||
    isExpressionImpure([view], program.environment, "replayed")
  ) {
    throw UNSUPPORTED;
  }
  const compiled = compileValue(program, view, {
    scope: new Map(),
    primed: unprimed,
    variables: getVariableCodes(program),
    isNext: false,
  });
  program.viewType = compiled.type;
  return compiled;
};

const compileSpec = (
  program: Program,
  check: TypedCheck,
  temporalAtoms: LiveAtom[],
  stepPositions: number[],
  actions: SpecAction[] | undefined,
): CompiledSpec => {
  const unprimed = program.variableTypes.map(() => undefined);
  const init = program.plains.isInitCompiled ? compileInit(program, check, unprimed) : undefined;
  const nextFunctions: StateFunctionBindings = {
    variables: getVariableCodes(program),
    names: [],
    bindings: new Map(),
  };
  const next = (actions ?? [{ expression: check.next, scope: check.scope }]).map((action) =>
    compileStep(
      program,
      [
        {
          expression: action.expression,
          scope: getCheckScope(program, action.scope),
          inlining: [],
          stateFunctions: [nextFunctions],
        },
      ],
      unprimed,
      "Next",
    ),
  );
  const compilePredicate = (expression: Expression, scope: TierScope = new Map()): Compiled[] => {
    const frame = {
      scope,
      primed: unprimed,
      variables: getVariableCodes(program),
      isNext: false,
      isLevelKnown: true,
    };
    const definition = getDefinitionBody(program, expression, frame);
    const body = definition?.body ?? expression;
    return body.kind === "And"
      ? body.operands.flatMap((operand) => compilePredicate(operand, definition?.scope ?? scope))
      : [expectBool(compileValue(program, expression, frame))];
  };
  const isViewListed = check.view !== undefined && isVariableList(program, check.view);
  const view =
    check.view === undefined || isViewListed
      ? undefined
      : compileView(program, check.view, unprimed);
  const invariants = check.invariants.map((expression) => compilePredicate(expression));
  const constraints = check.constraints.map((expression) => compilePredicate(expression));
  const successor = program.variableTypes.map(() => getName(program, "n"));
  const getStateFunctionBindings = (variables: string[]): StateFunctionBindings[] =>
    [variables, successor].map((codes) => ({ variables: codes, names: [], bindings: new Map() }));
  const getStateFunctionNames = (stateFunctions: StateFunctionBindings[]) =>
    stateFunctions.flatMap((shared) => shared.names);
  const propertyFunctions = getStateFunctionBindings(getVariableCodes(program));
  const actionProperties = check.actionProperties.map((property) => {
    const frame = bindSubstitutions(program, {
      scope: getCheckScope(program, property.scope),
      primed: successor,
      variables: getVariableCodes(program),
      isNext: false,
      stateFunctions: propertyFunctions,
    });
    return {
      names: frame.names,
      action: expectBool(compileValue(program, property.action, frame)),
      unchanged: compileUnchanged(program, property.subscript, frame),
    };
  });
  const actionConstraints = check.actionConstraints.map((expression) => {
    const frame = {
      scope: new Map(),
      primed: successor,
      variables: getVariableCodes(program),
      isNext: false,
      stateFunctions: getStateFunctionBindings(getVariableCodes(program)),
    };
    return { frame, action: expectBool(compileValue(program, expression, frame)) };
  });
  const stepFunctions = getStateFunctionBindings(getVariableCodes(program));
  const compileAtom = (
    atom: LiveAtom,
    scope: TierScope,
    stateFunctions = getStateFunctionBindings(getVariableCodes(program)),
  ) => {
    const variables = getVariableCodes(program);
    if (atom.kind === "State") {
      const holds = expectBool(
        compileValue(program, atom.expression, {
          scope,
          primed: unprimed,
          variables,
          isNext: false,
          stateFunctions,
        }),
      );
      return { stateFunctions, emit: () => holds.emit() };
    }
    const frame = { scope, primed: successor, variables, isNext: false, stateFunctions };
    if (atom.kind === "Enabled") {
      const angle = atom.step.kind === "AngleAction" ? atom.step : undefined;
      const action = angle?.action ?? atom.step;
      const step = compileStep(
        program,
        [{ expression: action, scope, inlining: [] }],
        getEnabledPrimed(program),
        "Enabled",
      );
      const names = [...successor, ...program.enabledTypes.map(() => getName(program, "n"))];
      // TLC fails to evaluate a subscript that reads a variable the step leaves unassigned.
      const assigned = names.map((name) => `(${name} ?? H.deopt())`);
      const unchanged =
        angle && compileUnchanged(program, angle.subscript, { ...frame, primed: assigned });
      return {
        stateFunctions,
        emit: () => {
          if (!unchanged) return getEnabledCode(step);
          const tuple = getName(program, "t");
          const changed = `!(${unchanged.emit()})`;
          return getEnabledCode(
            step,
            `(${tuple}) => { ${getReads(changed, names, tuple)} return ${changed}; }`,
          );
        },
      };
    }
    const unchanged = atom.subscript && compileUnchanged(program, atom.subscript, frame);
    const isNext =
      atom.scope === check.scope &&
      atom.expression.kind === "Identifier" &&
      check.next.kind === "Identifier" &&
      atom.expression.name === check.next.name &&
      !isExpressionImpure([check.next], program.environment, "any") &&
      !isExpressionImpure([check.next], program.environment, "replayed");
    const emitUnchanged = unchanged?.emit;
    if (unchanged && isNext) {
      return {
        stateFunctions,
        emitUnchanged,
        emit: (code = unchanged.emit()) => `!(${code})`,
      };
    }
    const action = expectBool(compileValue(program, atom.expression, frame));
    return {
      stateFunctions,
      emitUnchanged,
      emitAction: () => action.emit(),
      emit: (code = unchanged?.emit()) =>
        code === undefined ? action.emit() : `!(${code}) && (${action.emit()})`,
    };
  };
  const boundValues = temporalAtoms.map((atom) => getBoundValues(program, atom.scope));
  const groups = getLiveGroups(temporalAtoms, boundValues, check.scope)
    .map((members) => members.filter((member) => !stepPositions.includes(member)))
    .filter((members) => members.length > 0);
  const stepAtoms = stepPositions.map((position) =>
    compileAtom(
      temporalAtoms[position],
      getCheckScope(program, temporalAtoms[position].scope),
      stepFunctions,
    ),
  );
  const templates = groups.map((members) => {
    const bound = boundValues[members[0]];
    const parameters = new Map<number, LiveParameter>();
    for (let index = 0; index < bound.length; index++) {
      const item = bound[index];

      const value = item.value;
      if (
        value !== undefined &&
        members.some((member) => boundValues[member][index].value !== value)
      ) {
        parameters.set(index, compileParameter(program, value));
      }
    }
    const holds = compileAtom(temporalAtoms[members[0]], getAtomScope(program, bound, parameters));
    for (const member of members.slice(1)) {
      for (const [index, parameter] of parameters) {
        const value = boundValues[member][index].value;
        if (value === undefined) throw UNSUPPORTED;
        unify(parameter.compiled.type, getConstantType(program, value));
      }
    }
    return { holds, parameters };
  });
  const liveChanges = actions
    ? temporalAtoms.map((atom) => {
        if (atom.kind !== "Action" || !atom.subscript) return () => "true";
        const unchanged = compileUnchanged(program, atom.subscript, {
          scope: getCheckScope(program, atom.scope),
          primed: successor,
          variables: getVariableCodes(program),
          isNext: false,
        });
        return () => `!(${unchanged.emit()})`;
      })
    : [];
  for (const type of program.variableTypes) closeType(type);
  for (const type of program.enabledTypes) closeType(type);
  const liveBindings: LiveBinding[] = [];
  for (let index = 0; index < stepPositions.length; index++) {
    const position = stepPositions[index];

    liveBindings[position] = { template: templates.length + index, bound: [] };
  }
  for (let template = 0; template < groups.length; template++) {
    const members = groups[template];
    {
      for (const member of members) {
        liveBindings[member] = {
          template,
          bound: [...templates[template].parameters].map((entry) => {
            const value = boundValues[member][entry[0]].value;
            if (value === undefined) throw UNSUPPORTED;
            return entry[1].getPlain(value);
          }),
        };
      }
    }
  }
  const storedTypes = program.variableTypes.map((type) => getStoredType(type, program.plains));
  const widePools = program.variableTypes.map((type) => getWidePoolIndex(type, program.plains));
  for (const [index, pool] of widePools.entries()) {
    const type = resolveType(program.variableTypes[index]);
    if (pool === undefined || type.kind !== "Set") continue;
    program.plains.recPoolList[pool].shape = getRuleShapes([type], program.plains)[0];
  }
  const parameters = program.variableTypes.map((_value, index) => `v${index}`);
  // V8's interpreter destructures an array through its iterator, so unpack only what a body names.
  const getReads = (body: string, names: string[], source: string) => {
    const used = new Set(
      body.match(/\b[nvV]\d+(?:_\d+)?\b/g)?.map((name) => name.replace("V", "v").split("_")[0]),
    );
    const reads = names.flatMap((name, index) => {
      if (!used.has(name)) return [];
      const read = `${source}[${index}]`;
      const isAssigned = source === "state";
      return [
        `${name} = ${isAssigned ? castPlain(storedTypes[index], read, program.plains) : read}`,
      ];
    });
    if (source === "state") {
      const wideReads = [...body.matchAll(/\bV(\d+)(?:_(\d+))?\b/g)];
      for (const [index, pool] of widePools.entries()) {
        const found = wideReads.filter((match) => Number(match[1]) === index);
        const filters = new Set<string | undefined>(found.map((match) => match[2]));
        if (filters.delete(undefined)) reads.push(`V${index} = RP[${pool}].expand(v${index})`);
        for (const filter of filters) {
          reads.push(`V${index}_${filter} = RP[${pool}].selectIds(v${index}, ${filter})`);
        }
      }
    }
    return reads.length === 0 ? "" : `const ${reads.join(", ")};`;
  };
  const unpack = (body: string) => getReads(body, parameters, "state");
  const getStep = (body: string) => `${unpack(body)} ${getReads(body, successor, "next")} ${body}`;
  const getReadVariables = (body: string) => {
    if (/\b(state|parent|J)\b/.test(body)) return undefined;
    const reads = new Set(
      [...body.matchAll(/\b[vV](\d+)(?:_\d+)?\b/g)]
        .map((match) => Number(match[1]))
        .filter((index) => index < program.variableTypes.length),
    );
    return [...reads];
  };
  const getUnchanged = (body: string, hasParentVar?: string, isUnpacked?: boolean) => {
    const reads = getReadVariables(body);
    const parentCheck = hasParentVar ?? "parent !== undefined";
    return reads === undefined
      ? undefined
      : `${parentCheck}${reads.map((index) => ` && ${isUnpacked ? `v${index}` : `state[${index}]`} === parent[${index}]`).join("")}`;
  };
  const getAddedCheck = (body: string, hasParent: string) => {
    const read = /^\(*[vV](\d+)\.every\(/.exec(body);
    if (read === null || getUnchanged(body) === undefined) return body;
    if (body.match(/\b[vV]\d+(?:_\d+)?\b/g)?.length !== 1) return body;
    const start = read[0].length;
    if (!/^\)*$/.test(body.slice(findClosing(body, start) + 1))) return body;
    const index = Number(read[1]);
    if (!body.includes("V")) {
      const type = program.variableTypes[index];
      const shorter = skipSameItems(body, type, `parent[${index}]`, program.plains);
      return shorter === body ? body : `(${hasParent} ? ${shorter} : ${body})`;
    }
    const pool = `RP[${widePools[index]}]`;
    const records = `(${hasParent} ? ${pool}.subtract(v${index}, parent[${index}]) : ${pool}.expand(v${index}))`;
    return body.replace(`V${index}.`, () => `${records}.`);
  };
  const predicateReads: (number[] | undefined)[] = [];
  const getStatePredicate = (conjuncts: Compiled[]) => {
    const bodies = conjuncts.map((conjunct) => conjunct.emit());
    const joined = bodies.join(" ");
    const unchanged = getUnchanged(joined);
    predicateReads.push(getReadVariables(joined));
    if (bodies.length === 1) {
      const guard = unchanged === undefined ? "" : `if (${unchanged}) return true;`;
      const body = getAddedCheck(bodies[0], "parent !== undefined");
      const unwrapped = unwrapIife(body);
      return unwrapped !== undefined
        ? `(state/*: Plain[]*/, parent/*?: Plain[]*/) => { ${guard} ${unpack(unwrapped)} ${unchanged === undefined ? unwrapped : skipSameRows(unwrapped)} }`
        : `(state/*: Plain[]*/, parent/*?: Plain[]*/) => { ${guard} ${unpack(body)} return ${body}; }`;
    }
    const guard =
      unchanged === undefined
        ? ""
        : `const _hp = parent !== undefined; if (${getUnchanged(joined, "_hp", true)}) return true;`;
    const checks =
      unchanged === undefined ? bodies : bodies.map((body) => getAddedCheck(body, "_hp"));
    const body = bodies
      .map((inner, index) => {
        const kept = getUnchanged(inner, unchanged !== undefined ? "_hp" : undefined, true);
        return kept === undefined ? `(${inner})` : `(${kept} || (${checks[index]}))`;
      })
      .join(" && ");
    return `(state/*: Plain[]*/, parent/*?: Plain[]*/) => { ${unpack(`${joined.replaceAll("V", "v")} ${checks.join(" ")}`)} ${guard} return ${body}; }`;
  };
  const codec: Codec = {
    plains: program.plains,
    functions: [],
    names: program.names,
    writers: new Map(),
    readers: new Map(),
    keyWriters: [new Map(), new Map()],
  };
  const writers = storedTypes.map((type, index) => getWriter(codec, type, `v${index}`));
  const readers = storedTypes.map((type) => getReader(codec, type));
  let isStateSliceUsed = false;
  const stateWriterCode = storedTypes
    .map((type, index) => {
      const isSmall = !hasVariableSize(type) && getFixedSize(type) <= MAXIMUM_WRITTEN_SIZE;
      if (
        isSmall ||
        isMaskType(codec, resolveType(type)) ||
        isPackedFnType(codec, resolveType(type))
      )
        return writers[index];
      isStateSliceUsed = true;
      const from = `X[${index}]`;
      const target = `X[${index + 1}]`;
      return `if (v${index} === E[${index}]) { t = ${target} - ${from}; if (n + t + ${RESERVED_BYTES} > d.length) { W.size = n; H.addPage(W, t + ${RESERVED_BYTES}); d = W.data; n = W.size; } for (let k = ${from}; k < ${target}; k++) d[n++] = Y[k]; } else { ${writers[index]} }`;
    })
    .join(" ");
  const getInlineScalar = (type: Type, value: string): string | undefined => {
    const resolved = resolveType(type);
    if (resolved.kind === "Bool") return `(${value} ? 1 : 0)`;
    if (resolved.kind === "Opt") return `((t = ${value}) === false ? 0 : t === true ? 1 : t + 2)`;
    if (
      resolved.kind === "Int" ||
      resolved.kind === "Str" ||
      isMaskType(codec, resolved) ||
      isPackedFnType(codec, resolved)
    )
      return value;
    return undefined;
  };
  const isIntLikeType = (type: Type) => {
    const resolved = resolveType(type);
    return (
      resolved.kind === "Int" ||
      resolved.kind === "Str" ||
      isMaskType(codec, resolved) ||
      isPackedFnType(codec, resolved)
    );
  };
  const isIntArrayType = (resolved: Type): boolean => {
    if (resolved.kind === "Fn" && !isPackedFnType(codec, resolved)) {
      return isIntLikeType(resolved.range);
    }
    if (resolved.kind === "Seq") return isIntLikeType(resolved.element);
    if (resolved.kind === "Set" && !isMaskType(codec, resolved)) {
      return isIntLikeType(resolved.element);
    }
    if (resolved.kind === "Tup" && isFixedTuple(resolved) && !resolved.isNullable) {
      return resolved.elements.every(isIntLikeType);
    }
    if (resolved.kind === "Rec" && !isRecursive(resolved)) {
      return resolved.shapes.every((shape) =>
        shape.every((field) => isIntLikeType(getFieldType(resolved, field))),
      );
    }
    return false;
  };
  const getDirectHashHelper = (resolved: Type): string | undefined => {
    if (
      resolved.kind === "Fn" &&
      !isPackedFnType(codec, resolved) &&
      resolveType(resolved.range).kind === "Bool"
    ) {
      return "hashBoolArray";
    }
    if (
      (resolved.kind === "Seq" || (resolved.kind === "Set" && !isMaskType(codec, resolved))) &&
      resolveType(resolved.element).kind === "Bool"
    ) {
      return "hashBoolArray";
    }
    if (isIntArrayType(resolved)) return "hashIntArray";
    if (
      (resolved.kind === "Seq" || (resolved.kind === "Set" && !isMaskType(codec, resolved))) &&
      isIntArrayType(resolveType(resolved.element))
    ) {
      return "hashIntMatrix";
    }
    if (
      resolved.kind === "Fn" &&
      !isPackedFnType(codec, resolved) &&
      isIntArrayType(resolveType(resolved.range))
    ) {
      return "hashIntMatrix";
    }
    return undefined;
  };
  const getHashKind = (type: Type) => {
    if (getInlineScalar(type, "") !== undefined) return HashKind.Word;
    const resolved = resolveType(type);
    if (
      resolved.kind === "Rec" &&
      resolved.shapes.length === 1 &&
      resolved.shapes[0].length <= 16 &&
      resolved.shapes[0].every(
        (field) => getInlineScalar(getFieldType(resolved, field), "") !== undefined,
      )
    ) {
      return HashKind.Fields;
    }
    const helper = getDirectHashHelper(resolved);
    if (helper === "hashIntArray") return HashKind.Integers;
    if (helper === "hashBoolArray") return HashKind.Booleans;
    return helper === "hashIntMatrix" ? HashKind.Matrix : HashKind.Bytes;
  };
  let isHashUsingArena = false;
  const allInlineScalars = storedTypes.map((type, index) => getInlineScalar(type, `v${index}`));
  const isAllScalarHash =
    allInlineScalars.length > 0 &&
    allInlineScalars.every((item): item is string => item !== undefined);
  const hashInitCode = isAllScalarHash
    ? "let a = -2128831035, b = -1756908916;"
    : "let a = 0, b = 0;";
  const hashWriterCode = isAllScalarHash
    ? allInlineScalars.length === 1
      ? `{ const w0 = ${allInlineScalars[0]}; a = Math.imul(a ^ w0, 0x85ebca6b); a ^= a >>> 16; b = Math.imul(b ^ ((w0 + 0x9e3779b9) | 0), 0x27d4eb2d); b ^= b >>> 15; a = Math.imul(a ^ b, 0xc2b2ae35); a ^= a >>> 16; b = Math.imul(b ^ a, 0x165667b1); b ^= b >>> 15; }`
      : allInlineScalars.length === 2
        ? `a = Math.imul(a ^ (${allInlineScalars[0]}), 0x85ebca6b); b = Math.imul(b ^ (${allInlineScalars[1]}), 0x27d4eb2d); a ^= a >>> 16; b ^= b >>> 15; a = Math.imul(a ^ b, 0xc2b2ae35); a ^= a >>> 16; b = Math.imul(b ^ a, 0x165667b1); b ^= b >>> 15;`
        : `${allInlineScalars
            .map((scalar) => {
              const word = getName(program, "w");
              const first = getName(program, "h");
              const second = getName(program, "k");
              return `{ const ${word} = ${scalar}; const ${first} = Math.imul(${word}, 0xcc9e2d51); a ^= Math.imul((${first} << 15) | (${first} >>> 17), 0x1b873593); a = (Math.imul((a << 13) | (a >>> 19), 5) + 0xe6546b64) | 0; const ${second} = Math.imul(${word}, 0x85ebca77); b ^= Math.imul((${second} << 13) | (${second} >>> 19), 0xc2b2ae3d); b = (Math.imul((b << 17) | (b >>> 15), 9) + 0x27d4eb2f) | 0; }`;
            })
            .join(
              " ",
            )} a = Math.imul(a ^ (a >>> 16), 0x85ebca6b); a = Math.imul(a ^ (a >>> 13), 0xc2b2ae35); a ^= a >>> 16; b = Math.imul(b ^ (b >>> 16), 0x85ebca6b); b = Math.imul(b ^ (b >>> 13), 0xc2b2ae35); b ^= b >>> 16;`
    : writers
        .map((writer, index) => {
          const firstSeed = mixHash(0x811c9dc5 ^ index);
          const secondSeed = mixHash(0x9747b28c ^ index);
          const scalar = allInlineScalars[index];
          if (scalar !== undefined) {
            const word = getName(program, "w");
            return `{ const ${word} = ${scalar}; t = Math.imul(${word} ^ ${firstSeed}, 0x85ebca6b); t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35); a = (a + (t ^ (t >>> 16))) | 0; t = Math.imul(${word} ^ ${secondSeed}, 0x27d4eb2d); t = Math.imul(t ^ (t >>> 15), 0x165667b1); b = (b + (t ^ (t >>> 16))) | 0; }`;
          }
          const resolved = resolveType(storedTypes[index]);
          isStateSliceUsed = true;
          if (
            resolved.kind === "Rec" &&
            resolved.shapes.length === 1 &&
            !isRecursive(resolved) &&
            resolved.shapes[0].length <= 16
          ) {
            const shape = resolved.shapes[0];
            const fields: string[] = [];
            let isAllScalar = true;
            for (let fieldIndex = 0; fieldIndex < shape.length; fieldIndex++) {
              const item = getInlineScalar(
                getFieldType(resolved, shape[fieldIndex]),
                `v${index}[${fieldIndex}]`,
              );
              if (item === undefined) {
                isAllScalar = false;
                break;
              }
              fields.push(item);
            }
            if (isAllScalar) {
              const firstHash = getName(program, "h");
              const secondHash = getName(program, "k");
              const word = getName(program, "w");
              const steps = fields
                .map(
                  (item) =>
                    `${word} = ${item}; t = Math.imul(${word}, 0xcc9e2d51); ${firstHash} ^= Math.imul((t << 15) | (t >>> 17), 0x1b873593); ${firstHash} = (Math.imul((${firstHash} << 13) | (${firstHash} >>> 19), 5) + 0xe6546b64) | 0; t = Math.imul(${word}, 0x85ebca77); ${secondHash} ^= Math.imul((t << 13) | (t >>> 19), 0xc2b2ae3d); ${secondHash} = (Math.imul((${secondHash} << 17) | (${secondHash} >>> 15), 9) + 0x27d4eb2f) | 0;`,
                )
                .join(" ");
              const mix = `let ${firstHash} = ${firstSeed}, ${secondHash} = ${secondSeed}, ${word} = 0; ${steps} ${firstHash} = Math.imul(${firstHash} ^ (${firstHash} >>> 16), 0x85ebca6b); ${firstHash} = Math.imul(${firstHash} ^ (${firstHash} >>> 13), 0xc2b2ae35); ${firstHash} ^= ${firstHash} >>> 16; ${secondHash} = Math.imul(${secondHash} ^ (${secondHash} >>> 16), 0x85ebca6b); ${secondHash} = Math.imul(${secondHash} ^ (${secondHash} >>> 13), 0xc2b2ae35); ${secondHash} ^= ${secondHash} >>> 16;`;
              return `if (v${index} === E[${index}]) { if (N[${index}] !== e) { ${mix} O[${2 * index}] = ${firstHash}; O[${2 * index + 1}] = ${secondHash}; N[${index}] = e; } a = (a + O[${2 * index}]) | 0; b = (b + O[${2 * index + 1}]) | 0; } else { ${mix} a = (a + ${firstHash}) | 0; b = (b + ${secondHash}) | 0; }`;
            }
          }
          const directHashHelper = getDirectHashHelper(resolved);
          if (directHashHelper !== undefined) {
            const seeds = `${firstSeed}, ${secondSeed}`;
            return `if (v${index} === E[${index}]) { if (N[${index}] !== e) { H.${directHashHelper}(v${index}, ${seeds}, U); O[${2 * index}] = U[0]; O[${2 * index + 1}] = U[1]; N[${index}] = e; } a = (a + O[${2 * index}]) | 0; b = (b + O[${2 * index + 1}]) | 0; } else { H.${directHashHelper}(v${index}, ${seeds}, U); a = (a + U[0]) | 0; b = (b + U[1]) | 0; }`;
          }
          isHashUsingArena = true;
          const start = getName(program, "s");
          const seeds = `${firstSeed}, ${secondSeed}`;
          return `if (v${index} === E[${index}]) { if (N[${index}] !== e) { H.hashBytes(Y, X[${index}], X[${index + 1}], ${seeds}, U); O[${2 * index}] = U[0]; O[${2 * index + 1}] = U[1]; N[${index}] = e; } a = (a + O[${2 * index}]) | 0; b = (b + O[${2 * index + 1}]) | 0; } else { const ${start} = n - W.start; ${writer} H.hashBytes(d, W.start + ${start}, n, ${seeds}, U); a = (a + U[0]) | 0; b = (b + U[1]) | 0; }`;
        })
        .join(" ");
  const images = check.symmetry ?? [];
  const isSymmetricKey = images.length > 0 && !check.view;
  const getKeyCost = (index: number) =>
    !isPermutable(images, program.variableTypes[index])
      ? Infinity
      : (hasVariableSize(program.variableTypes[index]) ? MAXIMUM_INTEGER : 0) +
        getFixedSize(program.variableTypes[index]);
  const keyOrder = check.view
    ? isViewListed
      ? [...new Set(getProjectedVariables(program, check.view, new Map()))]
      : []
    : program.variableTypes
        .map((_value, index) => index)
        .sort((left, right) => getKeyCost(left) - getKeyCost(right));
  const getKeyWriters = (isInnerPermuted: boolean) =>
    keyOrder.map((index) =>
      getKeyWriter(
        program,
        codec,
        images,
        program.variableTypes[index],
        `v${index}`,
        isInnerPermuted,
      ),
    );
  const keyWriters = isSymmetricKey
    ? getKeyWriters(false)
    : keyOrder.map((index) => writers[index]);
  const sites = { count: 0 };
  const signatures = isSymmetricKey
    ? program.variableTypes.map((type, index) =>
        getSignatureCode(program, sites, type, `v${index}`),
      )
    : [];
  const imageWriters = (isSymmetricKey ? getKeyWriters(true) : []).map(
    (writer) =>
      `{ const b = n - W.start - m; ${writer} if (c === 0) { c = H.compareBytes(d, W.start + m + b, n, d, W.start + b); if (c > 0) continue images; } }`,
  );
  const smallest = program.variableTypes.map(() => getName(program, "u"));
  const viewCode = view?.emit();
  const viewBody =
    viewCode === undefined ? undefined : `${unpack(viewCode)} emit([${viewCode}], false);`;
  const represented = `[${smallest.join(", ")}]`;
  const viewed = getName(program, "w");
  const viewWriters =
    view === undefined
      ? keyOrder.map((index) => getWriter(codec, program.variableTypes[index], smallest[index]))
      : [`const ${viewed} = getView(${represented}); ${getWriter(codec, view.type, viewed)}`];
  const pending = program.variableTypes.map(() => getName(program, "g"));
  const built = getName(program, "b");
  const imageComparisons = (images.length === 0 ? [] : check.variableOrder).map((index) => {
    const type = program.variableTypes[index];
    const permute = getPermuteCode(program, images, type, `v${index}`);
    const build = permute
      ? `if (${pending[index]} !== -1) { const G = ${pending[index]}; const P = A[G]; ${smallest[index]} = ${permute}; ${pending[index]} = -1; }`
      : "";
    const isBuilt = permute !== undefined && !isComparedInPlace(program, images, resolveType(type));
    const keyed = isBuilt ? getKeyedImage(program, type) : undefined;
    const isKeyed = keyed && getName(program, "x");
    const builtComparison = getCompareCode(
      program,
      type,
      `(${built} = ${permute})`,
      smallest[index],
    );
    const comparison = isBuilt
      ? keyed
        ? `${isKeyed} ? ${keyed.compare}(v${index}, P, ${pending[index]}) : ${builtComparison}`
        : builtComparison
      : getImageCompareCode(program, images, type, `v${index}`, smallest[index]);
    const choose = isBuilt
      ? keyed
        ? `if (${isKeyed}) { ${pending[index]} = G; ${keyed.take}(G); } else ${smallest[index]} = ${built};`
        : `${smallest[index]} = ${built};`
      : permute
        ? `${pending[index]} = G;`
        : "";
    return {
      comparison,
      build,
      buildBeforeCompare: keyed ? `if (!${isKeyed}) { ${build} }` : build,
      choose,
      note: permute ? `${pending[index]} = G;` : "",
      prepare: keyed ? `const ${isKeyed} = ${keyed.prepare}(v${index});` : "",
    };
  });
  const smallestCode = `${smallest.map((name, index) => `${name} = v${index}; ${pending[index]} = -1;`).join(" ")}
      ${imageComparisons.map((item) => item.prepare).join(" ")}
      let ${built};
      images: for (let G = 0; G < A.length; G++) {
        const P = A[G];
        let c = 0;
        let k = -1;
        compare: { ${imageComparisons.map((item, position) => `${item.buildBeforeCompare} c = ${item.comparison}; if (c > 0) continue images; if (c < 0) { k = ${position}; ${item.choose} break compare; }`).join(" ")} }
        switch (k) { ${imageComparisons.map((_value, position) => `case ${position}: ${imageComparisons[position + 1]?.note ?? ""}`).join(" ")} }
      }
      ${imageComparisons.map((item) => item.build).join(" ")}`;
  const viewKeyCode = `${smallestCode} ${viewWriters.join(" ")}`;
  const symmetricKeyCode = `Z.fill(0);
      ${signatures.join(" ")}
      let F = 0;
      let ties = 0;
      if (M) {
        ties = H.findSmallestImages(Z, M, T);
        F = M.first;
      } else {
        for (let G = 1; G < Q.length; G++) {
          const c = H.compareSignatures(Z, Q[G], Q[F]);
          if (c < 0) { F = G; ties = 0; }
          if (c <= 0) T[ties++] = G - 1;
        }
      }
      if (F === 0) { ${keyWriters.join(" ")} }
      let m = n - W.start;
      images: for (let tie = 0; tie < ties; tie++) {
        const G = T[tie];
        const P = A[G];
        let c = m === 0 && F > 0 ? -1 : 0;
        n = W.start + m;
        if (n + ${RESERVED_BYTES} > d.length) { W.size = n; H.addPage(W); d = W.data; n = W.size; }
        ${imageWriters.join(" ")}
        if (c < 0) { d.copyWithin(W.start, W.start + m, n); m = n - W.start - m; }
      }
      n = W.start + m;`;
  const isAllScalarWords =
    program.variableTypes.length > 0 &&
    !isStateSliceUsed &&
    storedTypes.every((type) => isIntLikeType(type) || resolveType(type).kind === "Bool");
  const scalarWordBytes = program.variableTypes.length * 4;
  const isScalarEmit = isAllScalarWords && program.variableTypes.length <= 8 && !isHashUsingArena;
  program.isScalarEmit = isScalarEmit;
  const scalarParams = program.variableTypes.map((_type, index) => `v${index}`).join(", ");
  const typedScalarParams = program.variableTypes
    .map((type, index) =>
      resolveType(type).kind === "Bool" ? `v${index}/*: boolean*/` : `v${index}/*: int32*/`,
    )
    .join(", ");
  const scalarToS0 = program.variableTypes
    .map((_type, index) => `S0[${index}] = v${index};`)
    .join(" ");
  const scalarArenaWrite = (arenaVar: string) =>
    `if (${arenaVar}.size + ${scalarWordBytes} > ${arenaVar}.data.length) H.addPage(${arenaVar}); const _w = ${arenaVar}.words; const _n = ${arenaVar}.size >>> 2; ${program.variableTypes
      .map((type, index) => {
        const expression = resolveType(type).kind === "Bool" ? `(v${index} ? 1 : 0)` : `v${index}`;
        return `_w[_n + ${index}] = ${expression};`;
      })
      .join(" ")} ${arenaVar}.size = (_n + ${program.variableTypes.length}) << 2;`;
  const scalarBytesWrite = `while (_bytes.size + ${scalarWordBytes} > _bytes.data.length) _growBytes(_bytes); if (_bytes.data !== _wld) { _wld = _bytes.data; _wlw = new Int32Array(_wld.buffer, _wld.byteOffset, _wld.byteLength >>> 2); } const _start = _bytes.size; const _n = _start >>> 2; ${program.variableTypes
    .map((type, index) => {
      const expression = resolveType(type).kind === "Bool" ? `(v${index} ? 1 : 0)` : `v${index}`;
      return `_wlw[_n + ${index}] = ${expression};`;
    })
    .join(" ")} _bytes.size = (_n + ${program.variableTypes.length}) << 2;`;
  const scalarDecodeExpr = (index: number) =>
    resolveType(program.variableTypes[index]).kind === "Bool"
      ? `(_lw[_i + ${index}] !== 0)`
      : `(_lw[_i + ${index}] | 0)`;
  const initCode = init?.();
  const getChosenStep = (start: number, end: number): string => {
    if (end - start === 1) return `{ ${next[start]()} }`;
    const middle = (start + end) >> 1;
    return `if (C[0] < ${middle}) { ${getChosenStep(start, middle)} } else { ${getChosenStep(middle, end)} }`;
  };
  const stepCode = check.isActionChosen
    ? getChosenStep(0, next.length)
    : next.map((step, position) => `{ C[0] = ${position}; ${step()} }`).join(" ");
  const nextCode = dropUnusedRecords(`${getDeclarations(nextFunctions.names)} ${stepCode}`);
  const invariantCodes = invariants.map(getStatePredicate);
  const constraintCodes = constraints.map(getStatePredicate);
  const liveStep = getName(program, "s");
  const liveAtomCodes = [
    ...templates.map((template) => {
      const names = [...template.parameters.values()].map((parameter) => parameter.code);
      const body = getStep(
        `${getDeclarations(getStateFunctionNames(template.holds.stateFunctions))} return ${template.holds.emit()};`,
      );
      return names.length === 0
        ? `(state, next) => { ${body} }`
        : `(state, next, bound) => { ${names.map((name, index) => `const ${name} = bound[${index}];`).join(" ")} ${body} }`;
    }),
    ...stepPositions.map(
      (position) =>
        `(state, next) => { const results = new Int8Array(${temporalAtoms.length}).fill(${UNDECIDED}); ${liveStep}(state, next, results); return results[${position}] === 1; }`,
    ),
  ];
  const unchangedNames = new Map<string, string>();
  const stepCodes = stepPositions.map((position, index) => {
    const atom = stepAtoms[index];
    const unchanged = atom.emitUnchanged?.();
    const guard = stepPositions.length > 1 ? `if (results[${position}] > 1) ` : "";
    const start = `${guard}results[${position}] =`;
    if (unchanged === undefined) return `${start} (${atom.emit()}) ? 1 : 0;`;
    const known = unchangedNames.get(unchanged);
    const name = known ?? getName(program, "u");
    unchangedNames.set(unchanged, name);
    return `${known === undefined ? `const ${name} = ${unchanged}; ` : ""}${start} (${atom.emit(name)}) ? 1 : 0;`;
  });
  const liveStepCode = `(state, next, results) => { ${getStep(`${getDeclarations(getStateFunctionNames(stepFunctions))} ${stepCodes.join(" ")}`)} }`;
  const emitStepBits = () => {
    if (stepPositions.length === 0 || stepPositions.length > MAXIMUM_KNOWN_ATOMS) return undefined;
    const checks = stepAtoms.map((atom, bit) => {
      const unchanged = atom.emitUnchanged?.();
      const holds = [
        `(known & ${1 << bit}) === 0`,
        ...(atom.emitAction === undefined ? [] : [`(${atom.emitAction()})`]),
        ...(unchanged === undefined ? [] : [`!(${unchanged})`]),
      ];
      return `if (${holds.join(" && ")}) bits |= ${1 << bit};`;
    });
    return `(state, next, known) => { ${getStep(`${getDeclarations(getStateFunctionNames(stepFunctions))} let bits = 0; ${checks.join(" ")} return bits;`)} }`;
  };
  const liveChangeCodes = liveChanges.map(
    (change) => `(state, next) => { ${getStep(`return ${change()};`)} }`,
  );
  const actionConstraintCodes = actionConstraints.map(
    (constraint) =>
      `(state, next) => { ${getStep(`${getDeclarations(getStateFunctionNames(constraint.frame.stateFunctions))} return ${constraint.action.emit()};`)} }`,
  );
  const getPropertyChecks = () =>
    actionProperties
      .map((property) => `((${property.action.emit()}) || (${property.unchanged.emit()}))`)
      .join(" && ");
  const [propertyDeclarations, propertyStep] =
    actionProperties.length === 0
      ? ["", ""]
      : [
          getDeclarations(propertyFunctions[0].names),
          `${getDeclarations([...propertyFunctions[1].names, ...actionProperties.flatMap((property) => property.names)])} return ${getPropertyChecks()};`,
        ];
  const propertySource = `${unpack(`${propertyDeclarations} ${propertyStep}`)} ${propertyDeclarations}`;
  const propertyCheck = `${getReads(propertyStep, successor, "next")} ${propertyStep}`;
  const hasActionProperties = actionProperties.length > 0;
  const actionPropertyCode = hasActionProperties
    ? `(state) => { ${propertySource} return (next) => { ${propertyCheck} }; }`
    : "undefined";
  const nextFunctionsRead = [
    ...propertyFunctions[1].names,
    ...actionProperties.flatMap((property) => property.names),
  ];
  const nextDefinitions = new Map(nextFunctionsRead.map((item) => [item.name, item]));
  const isSteady = (code: string, compared: Set<string>): boolean =>
    [...new Set(code.match(/\b[a-zA-Z]\w*/g))].every((name) => {
      if (compared.has(name)) return true;
      if (name === "next" || successor.includes(name)) return false;
      const definition = nextDefinitions.get(name);
      return definition === undefined || isSteady(definition.value.emit(), compared);
    });
  const isPropertySteady = actionProperties.every((property) => {
    const compared = property.unchanged
      .getCompared()
      .map((code) => /^\(*([a-zA-Z]\w*)(?: \?\?= \1f\(\))?\)*$/.exec(code)?.[1])
      .filter((name) => name !== undefined);
    return isSteady(property.action.emit(), new Set(compared));
  });
  const getPropertyRule = () => {
    const unchanged = actionProperties.map((property) => property.unchanged.emit()).join(" && ");
    const rejection = `if (!(${getPropertyChecks()})) return false;`;
    const checkOnce = `const isKept = ${unchanged}; if (!isKept || isUnchecked) { ${rejection} if (isKept) isUnchecked = false; }`;
    const body = `${getDeclarations(nextFunctionsRead)} ${isPropertySteady ? checkOnce : rejection}`;
    return `let isUnchecked = true; for (let place = 0, listed = successors, next; place < listed.length && ((next = listed[place]), true); place++) { ${getReads(body, successor, "next")} ${body} } return true;`;
  };
  const actionPropertyRule = hasActionProperties
    ? `(state, successors) => { ${propertySource} ${getPropertyRule()} }`
    : undefined;
  const keyCode =
    view !== undefined || (check.view && images.length > 0) ? viewKeyCode : symmetricKeyCode;
  const isDecodeInPlace = check.liveness === undefined;
  const hasWorkers = check.workers > 1 && check.liveness === undefined;
  const isFastWorkerEmit = !isHashUsingArena && !/\bW\b/.test(stateWriterCode);
  const decodeBody = isAllScalarWords
    ? `if (d !== _ld) { _ld = d; _lw = new Int32Array(_ld.buffer, _ld.byteOffset, _ld.byteLength >>> 2); } const _i = i >>> 2; ${
        isDecodeInPlace
          ? `${program.variableTypes.map((_type, index) => `E[${index}] = ${scalarDecodeExpr(index)};`).join(" ")} cursor.position = (_i + ${program.variableTypes.length}) << 2; return E;`
          : `const out = [${program.variableTypes.map((_type, index) => scalarDecodeExpr(index)).join(", ")}]; cursor.position = (_i + ${program.variableTypes.length}) << 2; return out;`
      }`
    : isStateSliceUsed
      ? `Y = d; e++; X[0] = i; ${readers.map((reader, index) => `const value${index} = ${reader}; X[${index + 1}] = i;`).join(" ")} cursor.position = (i + 3) & ~3; ${
          isDecodeInPlace
            ? `${readers.map((_value, index) => `E[${index}] = value${index};`).join(" ")} return E;`
            : `E = [${readers.map((_value, index) => `value${index}`).join(", ")}]; return E;`
        }`
      : isDecodeInPlace
        ? `${readers.map((reader, index) => `E[${index}] = ${reader};`).join(" ")} cursor.position = (i + 3) & ~3; return E;`
        : `const out = [${readers.join(", ")}]; cursor.position = (i + 3) & ~3; return out;`;
  const buildWorkerEmitBody = (isScalar: boolean) => `
      const _sent = _ctx.sent;
      const _records = _ctx.records;
      const _bytes = _ctx.bytes;
      const _growSent = _ctx.growSent;
      const _growRecords = _ctx.growRecords;
      const _growBytes = _ctx.growBytes;
      const _emit = (${isScalar ? `${typedScalarParams}, isUnchanged/*: boolean*/` : "state/*: Plain[]*/, isUnchanged/*: boolean*/"}) => {
        _ctx.successors++;
        if (isUnchanged) return;
        ${isScalar ? "" : unpack(`${hashWriterCode} ${stateWriterCode}`)}
        ${hashInitCode}
        ${hashWriterCode}
        if ((a | b) === 0) {
          if (_sent.hasZero) return;
          _sent.hasZero = true;
        } else {
          const _ch = _ctx.coordHashes;
          if (_ch !== undefined && a !== 0 && b !== 0) {
            const _cm = _ctx.coordMask;
            const _cm2 = (_cm << 1) | 1;
            for (let _cb = (a & _cm) << 1, _step = 2; ; _cb = (_step & 15) === 0 ? (_cb + _step) & _cm2 : (_cb & -16) | ((_cb + 2) & 15), _step = (_step + 2) | 0) {
              const _cl = _ch[_cb] | 0;
              const _chv = _ch[_cb + 1] | 0;
              if (_cl === a && _chv === b) return;
              if ((_cl | _chv) === 0) break;
            }
          }
          const _slots = _sent.slots;
          const _smask = _sent.mask;
          const _smask2 = (_smask << 1) | 1;
          for (let _sb = (a & _smask) << 1; ; _sb = (_sb + 2) & _smask2) {
            const _sl = _slots[_sb] | 0;
            const _sh = _slots[_sb + 1] | 0;
            if (_sl === a && _sh === b) return;
            if ((_sl | _sh) === 0) {
              _slots[_sb] = a;
              _slots[_sb + 1] = b;
              if (++_ctx.sentCount * 2 > _smask + 1) _growSent(_sent);
              break;
            }
          }
        }
        ${
          invariantCodes.length === 0
            ? ""
            : `${isScalar ? `${scalarToS0} const state = S0; ` : ""}${`if (${invariantCodes.map((_code, index) => `!_inv${index}(state, _ctx.parent)`).join(" || ")}) H.deopt();`}`
        }
        ${
          isAllScalarWords
            ? `${scalarBytesWrite}
        if (_records.size + 3 > _records.data.length) _growRecords(_records);
        const _rec = _records.data;
        const _r = _records.size;
        _rec[_r] = ${scalarWordBytes};
        _rec[_r + 1] = a;
        _rec[_r + 2] = b;
        _records.size = _r + 3;`
            : `while (_bytes.size + ${RESERVED_BYTES} > _bytes.data.length) _growBytes(_bytes);
        d = _bytes.data;
        const _start = _bytes.size;
        n = _start;
        ${stateWriterCode}
        while ((n & 3) !== 0) d[n++] = 0;
        _bytes.size = n;
        if (_records.size + 3 > _records.data.length) _growRecords(_records);
        const _rec = _records.data;
        const _r = _records.size;
        _rec[_r] = n - _start;
        _rec[_r + 1] = a;
        _rec[_r + 2] = b;
        _records.size = _r + 3;`
        }
      };`;
  const workerEmitCode =
    !hasWorkers || !isFastWorkerEmit
      ? "undefined"
      : `(_ctx/*: WorkerEmitContext*/) => {${buildWorkerEmitBody(false)} return _emit; }`;
  const workerNextCode =
    !hasWorkers || !isFastWorkerEmit
      ? "undefined"
      : `(_ctx/*: WorkerEmitContext*/) => {${buildWorkerEmitBody(isScalarEmit)} const emit = _emit; return (state/*: Plain[]*/) => { ${unpack(nextCode)} ${nextCode} }; }`;
  const nextMethodCode = isScalarEmit
    ? `(state, _cb) => { ${unpack(nextCode)} const emit = (${scalarParams}, _u) => { ${scalarToS0} _cb(S0, _u); }; ${nextCode} }`
    : `(state, emit) => { ${unpack(nextCode)} ${nextCode} }`;
  const buildFastEmitBody = (isScalar: boolean) => `
      const _table = _ctx.table;
      const _arena = _ctx.keys;
      const _stats = _ctx.statistics;
      const _exp = _ctx.expansion;
      const _lvl = _ctx.level;
      ${invariantCodes.length > 0 ? "const _cur = _ctx.expanding; const _stop = _ctx.stopOnViolation;" : ""}
      const _grow = _ctx.growTable;
      let _hashes = _table.hashes;
      let _mask = _table.mask;
      let _mask2 = (_mask << 1) | 1;
      let _capacity = _table.capacity;
      const _onNew = (${isScalar ? typedScalarParams : "state/*: Plain[]*/"}, _distinct/*: number*/) => {
        if (++_stats.distinct > _capacity) {
          _grow(_table);
          _hashes = _table.hashes;
          _mask = _table.mask;
          _mask2 = (_mask << 1) | 1;
          _capacity = _table.capacity;
        }
        _exp.newStates++;
        if (_lvl.depth >= _stats.depth) _stats.depth = _lvl.depth + 1;
        ${
          isAllScalarWords
            ? `${isScalar ? "" : unpack(scalarParams)} _arena.start = _arena.size; ${scalarArenaWrite("_arena")}`
            : `${isScalar ? "" : unpack(stateWriterCode)}
        W = _arena;
        _arena.start = _arena.size;
        if (_arena.size + ${RESERVED_BYTES} > _arena.data.length) H.addPage(_arena);
        d = _arena.data;
        n = _arena.size;
        ${stateWriterCode}
        while ((n & 3) !== 0) d[n++] = 0;
        _arena.size = n;`
        }
        ${
          invariantCodes.length === 0
            ? ""
            : `${isScalar ? `${scalarToS0} const state = S0; ` : ""}${`if (${invariantCodes.map((_code, index) => `!_inv${index}(state, _cur.state)`).join(" || ")}) _stop(state, _distinct);`}`
        }
      };
      const _emit = (${isScalar ? `${typedScalarParams}, isUnchanged/*: boolean*/` : "state/*: Plain[]*/, isUnchanged/*: boolean*/"}) => {
        _exp.successors++;
        if (isUnchanged) return;
        ${isScalar ? "" : unpack(hashWriterCode)}
        ${hashInitCode}
        ${hashWriterCode}
        if ((a | b) === 0) {
          if (_table.zeroIndex !== -1) return;
          const _distinct = _stats.distinct;
          _table.zeroIndex = _distinct;
          _onNew(${isScalar ? scalarParams : "state"}, _distinct);
          return;
        }
        const _slots = _hashes;
        const _wrap = _mask2;
        for (let _base = (a & _mask) << 1, _step = 2; ; _base = (_step & 15) === 0 ? (_base + _step) & _wrap : (_base & -16) | ((_base + 2) & 15), _step = (_step + 2) | 0) {
          const _storedLow = _slots[_base] | 0;
          const _storedHigh = _slots[_base + 1] | 0;
          if (_storedLow === a && _storedHigh === b) return;
          if ((_storedLow | _storedHigh) === 0) {
            const _distinct = _stats.distinct;
            _slots[_base] = a;
            _slots[_base + 1] = b;
            _onNew(${isScalar ? scalarParams : "state"}, _distinct);
            return;
          }
        }
      };`;
  const preamble = `let d/*: Uint8Array*/, n = 0, i = 0, t, W/*: Arena*/, Y, _ld/*: Uint8Array*/, _lw/*: Int32Array*/, _wld/*: Uint8Array*/, _wlw/*: Int32Array*/, E/*: Plain[]*/ = new Array(${program.variableTypes.length}), e = 0;
  const S0/*: Plain[]*/ = new Array(${program.variableTypes.length});
  const U = new Int32Array(2);
  const O = new Int32Array(${2 * program.variableTypes.length});
  const N = new Int32Array(${program.variableTypes.length});
  const C = new Int32Array(1);
  const G = new Int32Array(1);
  let ${smallest.join(", ")}, ${pending.join(", ")};
  const X = new Int32Array(${program.variableTypes.length + 1});
  const T = new Int32Array(Q.length);
  const V = new Int32Array(R.length);
  const rv = (first) => { let zigzag = first & 127; let shift = 7; let byte; do { byte = d[i++]; zigzag |= (byte & 127) << shift; shift += 7; } while (byte >= 128); return (zigzag >>> 1) ^ -(zigzag & 1); };
  ${codec.functions.join("\n")}
  ${program.comparers.functions.join("\n")}
  ${viewCode === undefined ? "" : `const getView = (state) => { ${unpack(viewCode)} return ${viewCode}; };`}
  ${invariantCodes.map((invariant, index) => `const _inv${index} = ${invariant};`).join("\n  ")}
  const _invs = [${invariantCodes.map((_code, index) => `_inv${index}`).join(", ")}];`;
  const source = `${preamble}
  const ${liveStep} = ${liveStepCode};
  return {
    init: ${initCode === undefined ? "undefined" : `(emit) => { ${initCode} }`},
    next: ${nextMethodCode},
    invariants: _invs,
    actionProperties: ${actionPropertyCode},
    liveAtoms: [${liveAtomCodes.join(", ")}],
    liveStep: ${liveStep},
    liveChanges: [${liveChangeCodes.join(", ")}],
    taken: C,
    composed: G,
    constraints: [${constraintCodes.join(", ")}],
    actionConstraints: [${actionConstraintCodes.join(", ")}],
    encode: (state/*: Plain[]*/, arena/*: Arena*/) => {
      ${unpack(isAllScalarWords ? scalarParams : stateWriterCode)}
      ${
        isAllScalarWords
          ? `arena.start = arena.size; ${scalarArenaWrite("arena")}`
          : `W = arena;
      arena.start = arena.size;
      if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena);
      d = arena.data;
      n = arena.size;
      ${stateWriterCode}
      while ((n & 3) !== 0) d[n++] = 0;
      arena.size = n;`
      }
    },
    hash: (state/*: Plain[]*/, arena/*: Arena*/, hash/*: Int32Array*/) => {
      ${unpack(hashWriterCode)}
      ${
        isHashUsingArena
          ? `W = arena; arena.start = arena.size; if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena); d = arena.data; n = arena.size;`
          : ""
      }
      ${hashInitCode}
      ${hashWriterCode}
      ${isHashUsingArena ? "arena.size = arena.start;" : ""}
      hash[0] = a;
      hash[1] = b;
    },
    createFastEmit: ${isHashUsingArena ? "undefined" : `(_ctx/*: FastEmitContext*/) => {${buildFastEmitBody(false)} return _emit; }`},
    createFastNext: ${isHashUsingArena ? "undefined" : `(_ctx/*: FastEmitContext*/) => {${buildFastEmitBody(isScalarEmit)} const emit = _emit; return (state/*: Plain[]*/) => { _hashes = _table.hashes; _mask = _table.mask; _mask2 = (_mask << 1) | 1; _capacity = _table.capacity; ${unpack(nextCode)} ${nextCode} }; }`},
    decode: (cursor/*: Cursor*/) => {
      d = cursor.data;
      i = cursor.position;
      ${decodeBody}
    },
    writeKey: (state/*: Plain[]*/, arena/*: Arena*/) => {
      ${unpack(keyCode)}
      W = arena;
      arena.start = arena.size;
      if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena);
      d = arena.data;
      n = arena.size;
      ${keyCode}
      while ((n & 3) !== 0) d[n++] = 0;
      arena.size = n;
    },
    represent: (state) => {
      ${unpack(smallestCode)}
      ${smallestCode}
      return ${view === undefined ? represented : `[getView(${represented})]`};
    },
    ${viewBody === undefined ? "" : `view: (state, emit) => { ${viewBody} },`}
  };`;
  const isMinimalWorker =
    isFastWorkerEmit &&
    images.length === 0 &&
    check.view === undefined &&
    constraintCodes.length === 0 &&
    actionConstraintCodes.length === 0 &&
    actionProperties.length === 0;
  const workerSource = !hasWorkers
    ? undefined
    : isMinimalWorker
      ? `${preamble}
  return {
    next: ${nextMethodCode},
    invariants: _invs,
    actionProperties: undefined,
    taken: C,
    composed: G,
    constraints: [],
    actionConstraints: [],
    createWorkerEmit: ${workerEmitCode},
    createWorkerNext: ${workerNextCode},
    decode: (cursor/*: Cursor*/) => {
      d = cursor.data;
      i = cursor.position;
      ${decodeBody}
    },
  };`
      : `${preamble}
  return {
    next: ${nextMethodCode},
    invariants: _invs,
    actionProperties: ${actionPropertyCode},
    taken: C,
    composed: G,
    constraints: [${constraintCodes.join(", ")}],
    actionConstraints: [${actionConstraintCodes.join(", ")}],
    encode: (state/*: Plain[]*/, arena/*: Arena*/) => {
      ${unpack(isAllScalarWords ? scalarParams : stateWriterCode)}
      ${
        isAllScalarWords
          ? `arena.start = arena.size; ${scalarArenaWrite("arena")}`
          : `W = arena;
      arena.start = arena.size;
      if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena);
      d = arena.data;
      n = arena.size;
      ${stateWriterCode}
      while ((n & 3) !== 0) d[n++] = 0;
      arena.size = n;`
      }
    },
    hash: (state/*: Plain[]*/, arena/*: Arena*/, hash/*: Int32Array*/) => {
      ${unpack(hashWriterCode)}
      ${
        isHashUsingArena
          ? `W = arena; arena.start = arena.size; if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena); d = arena.data; n = arena.size;`
          : ""
      }
      ${hashInitCode}
      ${hashWriterCode}
      ${isHashUsingArena ? "arena.size = arena.start;" : ""}
      hash[0] = a;
      hash[1] = b;
    },
    createWorkerEmit: ${workerEmitCode},
    createWorkerNext: ${workerNextCode},
    decode: (cursor/*: Cursor*/) => {
      d = cursor.data;
      i = cursor.position;
      ${decodeBody}
    },
    writeKey: (state/*: Plain[]*/, arena/*: Arena*/) => {
      ${unpack(keyCode)}
      W = arena;
      arena.start = arena.size;
      if (arena.size + ${RESERVED_BYTES} > arena.data.length) H.addPage(arena);
      d = arena.data;
      n = arena.size;
      ${keyCode}
      while ((n & 3) !== 0) d[n++] = 0;
      arena.size = n;
    },
    represent: (state) => {
      ${unpack(smallestCode)}
      ${smallestCode}
      return ${view === undefined ? represented : `[getView(${represented})]`};
    },
    ${viewBody === undefined ? "" : `view: (state, emit) => { ${viewBody} },`}
  };`;
  const atoms = images.map((table) =>
    Int32Array.from(program.plains.values, (value, id) => {
      const image = typeof value === "object" ? table.get(value.name) : undefined;
      if (image === undefined) return id;
      const imageId = program.plains.ids.get(image);
      if (imageId === undefined) throw UNSUPPORTED;
      return imageId;
    }),
  );
  const moved = Int32Array.from(
    program.plains.values.flatMap((_value, id) =>
      atoms.some((table) => table[id] !== id) ? [id] : [],
    ),
  );
  const preimages = [
    moved,
    ...atoms.map((table) => moved.map((atom) => table.findIndex((image) => image === atom))),
  ];
  const code = {
    source: dropUnusedRecords(source),
    inputs: getCodeInputs(program, atoms, preimages),
  };
  const unit = runSource<CompiledSpec>(code, program.level, program.plains.recPoolList);
  const createFastNext = unit.createFastNext;
  const engine = areRulesUsed(getSpecUnit(code)) ? check.engine : undefined;
  const isInterpreted = engine !== undefined;
  if (images.length > 0 && program.plains.recordWords > 0 && !isInterpreted) throw REC_WIDE;
  const isRuled =
    createFastNext !== undefined &&
    isScalarEmit &&
    isAllScalarHash &&
    isInterpreted &&
    !nextCode.includes("G[0]");
  const plans = new Map<Type, StatePlan>();
  const areWordsBooleans = program.variableTypes.map((type) => resolveType(type).kind === "Bool");
  const isCodecGenerated = isAllScalarHash && !isAllScalarWords;
  const codecPlan: CodecPlan | undefined = isCodecGenerated
    ? undefined
    : {
        areWordsBooleans: isAllScalarWords ? areWordsBooleans : undefined,
        variables: isAllScalarWords
          ? []
          : storedTypes.map((type, index) => ({
              plan: getStatePlan(codec, type, plans),
              hashKind: getHashKind(type),
              recordWords:
                getWidePoolIndex(program.variableTypes[index], program.plains) === undefined
                  ? 0
                  : program.plains.recordWords,
            })),
        isInPlace: isDecodeInPlace,
      };
  const isKeyWritten = images.length > 0 || check.view !== undefined;
  const keyPlans = new Map<Type, KeyPlan>();
  const planSites = { count: 0 };
  const keyPlan: StateKeyPlan | undefined =
    !isInterpreted || !isKeyWritten
      ? undefined
      : {
          variables: view === undefined ? keyOrder : [0],
          plans: (view === undefined
            ? keyOrder.map((index) => program.variableTypes[index])
            : [view.type]
          ).map((type) => getKeyPlan(codec, isSymmetricKey ? images : [], type, plans, keyPlans)),
          signatures: isSymmetricKey
            ? program.variableTypes.map((type) => getSignaturePlan(program, planSites, type))
            : [],
          pools: isSymmetricKey
            ? keyOrder.map((index) =>
                getWidePoolIndex(program.variableTypes[index], program.plains),
              )
            : [],
          isSymmetric: isSymmetricKey,
        };
  const level = new RuleLevel(program.level);
  const rules: SpecRules = {
    init: initCode,
    next: `${unpack(nextCode)} ${nextCode}`,
    invariants: invariantCodes,
    invariantReads: predicateReads.slice(0, invariants.length),
    constraints: constraintCodes,
    constraintReads: predicateReads.slice(invariants.length),
    actionConstraints: actionConstraintCodes,
    actionProperties: actionPropertyRule,
    liveAtoms: liveAtomCodes,
    liveStep: liveStepCode,
    liveStepBits: isInterpreted ? emitStepBits() : undefined,
    stepPositions,
    liveChanges: liveChangeCodes,
    liveChangeReads: temporalAtoms.map((atom) =>
      atom.kind === "Action" && !program.variableTypes.some(isClashing)
        ? atom.subscriptVariables
        : undefined,
    ),
    areWordsBooleans,
    isWordSearch: isRuled,
    fasterRules: [],
    shapes: getRuleShapes(storedTypes, program.plains),
    functions: isInterpreted ? getPlainFunctions(program) : [],
    operators: program.operators,
    codec: codecPlan,
    rows: undefined,
    key: keyPlan,
    view:
      view === undefined || viewBody === undefined
        ? undefined
        : { source: viewBody, shapes: getRuleShapes([view.type], program.plains) },
    image:
      isInterpreted && images.length > 0
        ? getStateImagePlan(program, images, check.variableOrder)
        : undefined,
  };
  const spec =
    engine?.createRuledSpec(rules, code.inputs, program.plains.recPoolList, unit, level) ?? unit;
  const rows = program.plains.rows;
  const packed =
    rows &&
    engine?.createPackedSearch(rules, code.inputs, program.plains.recPoolList, spec, level, rows);
  return {
    ...spec,
    ...(isRuled && {
      createFastNext,
      createWordNext: (context: FastEmitContext) =>
        engine?.createRuleNext(
          rules,
          code.inputs,
          program.plains.recPoolList,
          unit,
          level,
          context,
        ),
    }),
    liveBindings,
    code,
    workerSource,
    rules: isInterpreted ? { ...rules, rows: packed && rows } : undefined,
    stateBytes: isAllScalarWords ? scalarWordBytes : undefined,
    ...packed,
  };
};

const getCodeInputs = (
  program: Program,
  atoms: Int32Array[],
  preimages: Int32Array[],
): CodeInputs => {
  if (program.plains.isStrMaskUsed && program.plains.values.length > MASK_BITS) throw STR_WIDE;
  const ranks = getRanks(program.plains.values);
  return {
    constants: program.constants,
    constantSets: program.constantSets,
    bitmaps: program.bitmaps,
    ranks,
    rankOrder: getRankOrder(ranks),
    indexes: program.indexes,
    lookups: program.lookups,
    atoms,
    preimages,
    texts: program.plains.values.map((value) => (typeof value === "string" ? value : undefined)),
  };
};

const MINIMUM_RECORD_WORDS = 2;
const MAXIMUM_RECORD_WORDS = 4;

const getTableCapacity = (mask: number) => (mask + 1) * TABLE_LOAD;

const MAXIMUM_STEP_BITS = 32;
const MAXIMUM_KNOWN_ATOMS = 30;
const MAXIMUM_SOURCE_BITS = 16;

const getLivePlan = (
  solutions: Solution[],
  atoms: LiveAtom[],
  bindings: LiveBinding[],
  sharedAtoms: number[],
  takers: { position: number; change: number }[][],
  isTakingSteps: boolean,
  isStepDecided: boolean,
  isIndexExact: boolean,
): LivePlan | undefined => {
  const successorAtoms = getSuccessorAtoms(solutions);
  const stateAtoms: number[] = [];
  const sourceAtoms: number[] = [];
  const stepAtoms: number[] = [];
  const takenAtoms: number[] = [];
  const taken = new Set(isTakingSteps ? takers.flat().map((taker) => taker.position) : []);
  for (let position = 0; position < atoms.length; position++) {
    const atom = atoms[position];
    if (atom.kind === "Action") {
      if (successorAtoms.has(atom)) return undefined;
      if (!sharedAtoms.includes(position)) stepAtoms.push(position);
    } else if (atom.kind === "State" || successorAtoms.has(atom)) {
      stateAtoms.push(position);
    } else if (taken.has(position)) {
      takenAtoms.push(position);
    } else {
      sourceAtoms.push(position);
    }
  }
  if (
    stateAtoms.length > MAXIMUM_STEP_BITS ||
    stepAtoms.length + sharedAtoms.length > MAXIMUM_STEP_BITS ||
    sourceAtoms.length > MAXIMUM_SOURCE_BITS ||
    takenAtoms.length > MAXIMUM_SOURCE_BITS
  ) {
    return undefined;
  }
  return {
    isIndexExact,
    bindings,
    stateAtoms,
    sourceAtoms,
    takenAtoms,
    stepAtoms,
    sharedAtoms,
    takers: isTakingSteps
      ? takers.map((action) =>
          action.flatMap((taker) => {
            const bit = takenAtoms.indexOf(taker.position);
            return bit === -1 ? [] : [{ bit, change: taker.change }];
          }),
        )
      : [],
    isStepDecided,
    isStutterFalse:
      isStepDecided &&
      [...stepAtoms, ...sharedAtoms].every((position) => {
        const atom = atoms[position];
        return atom.kind === "Action" && atom.subscriptVariables !== undefined;
      }),
  };
};

interface LiveWords {
  states: Words;
  /** What holds in the step from the expanded state to each of its successors. */
  steps: Int32Array;
  /** What holds in each successor and what tells it from the others, if its index doesn't. */
  successorStates: Int32Array;
  identities: Int32Array;
  successors: Plain[][] | undefined;
  expanded: number;
  source: number;
  /** The index of the first state in each page. */
  pageFirsts: number[];
  starts: Words;
}

const LEAST_LOOKED_UP_STATES = 4;

const keepUnknown = (
  table: StateTable,
  hashes: Int32Array,
  places: Int32Array,
  count: number,
): number => {
  const slots = table.hashes;
  const mask = table.mask | 0;
  const wrap = (mask << 1) | 1;
  let touched = 0;
  for (let place = 0; place < count; place = (place + 1) | 0) {
    touched ^= slots[(hashes[place << 1] & mask) << 1];
  }
  table.touched = touched;
  let kept = 0;
  for (let place = 0; place < count; place = (place + 1) | 0) {
    const low = hashes[place << 1] | 0;
    const high = hashes[(place << 1) | 1] | 0;
    let isKnown = false;
    if ((low | high) === 0) {
      isKnown = table.zeroIndex !== -1;
    } else {
      for (
        let base = (low & mask) << 1, step = 2;
        ;
        base = getNextSlot(base, step, wrap), step = (step + 2) | 0
      ) {
        const storedLow = slots[base] | 0;
        const storedHigh = slots[base + 1] | 0;
        isKnown = storedLow === low && storedHigh === high;
        if (isKnown || (storedLow | storedHigh) === 0) break;
      }
    }
    if (isKnown) continue;
    hashes[kept << 1] = low;
    hashes[(kept << 1) | 1] = high;
    places[kept] = places[place] | 0;
    kept = (kept + 1) | 0;
  }
  return kept;
};

const touchSlots = (
  records: Int32Array,
  count: number,
  headWords: number,
  stepWords: number,
  hashes: Int32Array,
  mask: number,
) => {
  let touched = 0;
  let record = 0;
  for (let index = 0; index < count; index++) {
    const end = (record + headWords + Math.imul(records[record + 3], stepWords)) | 0;
    for (record = (record + headWords) | 0; record < end; record = (record + stepWords) | 0) {
      touched ^= hashes[(records[record + 1] & mask) << 1];
    }
  }
  return touched;
};

const growTable = (table: StateTable) => {
  const grown = table.memory && growSlots(table.memory, table.mask);
  if (grown !== undefined) {
    table.hashes = grown;
    if (table.sharedHashes !== undefined) table.sharedHashes = grown;
    table.mask = table.mask * 2 + 1;
    table.capacity = getTableCapacity(table.mask);
    return;
  }
  const growth = table.mask < SMALL_TABLE_MASK ? 4 : 2;
  const oldHashes = table.hashes;
  const oldIndices = table.indices;
  const count = (table.mask + 1) * growth;
  const isReserved = oldIndices === undefined && count >= LEAST_RESERVED_SLOTS;
  table.memory = isReserved ? reserveSlots(count) : undefined;
  const reserved = getSharedSlots(table.memory);
  const sharedHashes =
    table.sharedHashes &&
    (reserved ?? new Int32Array(new SharedArrayBuffer(oldHashes.byteLength * growth)));
  const hashes = sharedHashes ?? reserved ?? new Int32Array(oldHashes.length * growth);
  const indices = oldIndices && new Int32Array(oldIndices.length * growth);
  const mask = count - 1;
  const mask2 = (mask << 1) | 1;
  table.hashes = hashes;
  table.sharedHashes = sharedHashes;
  table.indices = indices;
  table.mask = mask;
  table.capacity = getTableCapacity(mask);
  for (let position = 0; position < oldHashes.length; position += 2) {
    const low = oldHashes[position];
    const high = oldHashes[position + 1];
    if (low === 0 && high === 0) continue;
    let base = (low & mask) << 1;
    for (let step = 2; hashes[base] !== 0 || hashes[base + 1] !== 0; step += 2) {
      base = getNextSlot(base, step, mask2);
    }
    hashes[base] = low;
    hashes[base + 1] = high;
    if (oldIndices && indices) indices[base >> 1] = oldIndices[position >> 1];
  }
  if (oldIndices) freeArray(oldIndices);
  freeArray(oldHashes);
};

const SUMMARY_WORDS = 4;

const findFreeSlot = (
  hashes: Int32Array,
  low: number,
  high: number,
  first: number,
  wrap: number,
): number => {
  let base = first | 0;
  for (let step = 2; ; step = (step + 2) | 0) {
    const storedLow = hashes[base] | 0;
    const storedHigh = hashes[(base + 1) | 0] | 0;
    if (storedLow === low && storedHigh === high) return -1;
    if ((storedLow | storedHigh) === 0) return base;
    base = getNextSlot(base, step, wrap);
  }
};

const countRecords = (records: Int32Array, count: number, stepWords: number): number => {
  let total = 0;
  let record = 0;
  for (let index = 0; index < count; index = (index + 1) | 0) {
    const steps = records[(record + 3) | 0] | 0;
    total = (total + steps) | 0;
    record = (record + 4 + Math.imul(steps, stepWords)) | 0;
  }
  return total;
};

const reserveWords = (words: Words, count: number) => {
  while (words.size + count > words.data.length) growWords(words);
};

const addPageFirst = (pageFirsts: number[], page: number, index: number) => {
  while (pageFirsts.length <= page) pageFirsts.push(index);
};

const findStatePage = (pageFirsts: number[], from: number, index: number): number => {
  let page = from;
  while (page + 1 < pageFirsts.length && pageFirsts[page + 1] <= index) page++;
  return page;
};

const mergeStates = (
  records: Int32Array,
  count: number,
  source: Int32Array,
  table: StateTable,
  keys: Arena,
  starts: Words,
  pageFirsts: number[],
  known: number,
  summaries: Int32Array,
) => {
  const total = countRecords(records, count, 3) | 0;
  reserveWords(starts, total);
  const startData = starts.data;
  let limit = (keys.data.length - RESERVED_BYTES) >> 2;
  let hashes = table.hashes;
  let mask = table.mask | 0;
  let wrap = (mask << 1) | 1;
  let capacity = table.capacity | 0;
  let target = keys.words;
  let size = keys.size >> 2;
  addPageFirst(pageFirsts, keys.pages.length - 1, known);
  let stored = starts.size | 0;
  let distinct = known | 0;
  let record = 0;
  let position = 0;
  for (let index = 0; index < count; index = (index + 1) | 0) {
    const summary = index << 2;
    const before = distinct;
    summaries[(summary + 1) | 0] = records[(record + 2) | 0];
    summaries[(summary + 2) | 0] = records[record];
    summaries[(summary + 3) | 0] = records[(record + 1) | 0];
    const end = (record + 4 + Math.imul(records[(record + 3) | 0], 3)) | 0;
    for (record = (record + 4) | 0; record < end; record = (record + 3) | 0) {
      const low = records[(record + 1) | 0] | 0;
      const high = records[(record + 2) | 0] | 0;
      const length = records[record] >> 2;
      const from = position;
      position = (position + length) | 0;
      if ((low | high) === 0) {
        if (table.zeroIndex !== -1) continue;
        table.zeroIndex = distinct;
      } else {
        const base = findFreeSlot(hashes, low, high, (low & mask) << 1, wrap) | 0;
        if (base === -1) continue;
        hashes[base] = low;
        hashes[(base + 1) | 0] = high;
      }
      distinct = (distinct + 1) | 0;
      if (distinct > capacity) {
        growTable(table);
        hashes = table.hashes;
        mask = table.mask | 0;
        wrap = (mask << 1) | 1;
        capacity = table.capacity | 0;
      }
      if (((size + length) | 0) > limit) {
        keys.size = size << 2;
        keys.start = keys.size;
        addPage(keys, (length << 2) + RESERVED_BYTES);
        target = keys.words;
        limit = (keys.data.length - RESERVED_BYTES) >> 2;
        size = 0;
        addPageFirst(pageFirsts, keys.pages.length - 1, distinct - 1);
      }
      startData[stored] = size << 2;
      stored = (stored + 1) | 0;
      for (let word = 0; word < length; word = (word + 1) | 0) {
        target[(size + word) | 0] = source[(from + word) | 0];
      }
      size = (size + length) | 0;
    }
    summaries[summary] = (distinct - before) | 0;
  }
  keys.size = size << 2;
  starts.size = stored;
  return distinct;
};

const createProgram = (
  environment: Environment,
  plains: Plains,
  variableTypes: Type[],
  enabledTypes: Type[],
  isRunOnce = false,
): Program => {
  typing.isSparse = plains.isSparse;
  typing.isVaried = plains.isVaried;
  typing.isMixed = plains.isMixed;
  typing.isMixWanted = false;
  return {
    environment,
    plains,
    constants: [],
    constantSets: [],
    bitmaps: [],
    comparers: { names: new Map(), equalities: new Map(), helpers: new Map(), functions: [] },
    permuters: new Map(),
    indexes: [],
    lookups: [],
    variableTypes,
    enabledTypes,
    names: { count: 0 },
    inlining: [],
    inlineCount: 0,
    recursions: { value: new Map(), ways: new Map() },
    hoisted: { value: new Map(), ways: new Map() },
    lambdas: new Map(),
    operators: [],
    ways: new Map(),
    viewType: undefined,
    isGuessing: plains.isGuessed,
    level: { value: 1 },
    isRunOnce,
    intRanges: new Map(),
    selections: new Map(),
    recordIds: new Map(),
    isScalarEmit: false,
  };
};

const getRanks = (values: (string | ModelValue)[]) => {
  const ranks = new Int32Array(values.length);
  const ids = values
    .map((_value, id) => id)
    .sort((left, right) => compareAtoms(values[left], values[right]));
  for (let rank = 0; rank < ids.length; rank++) ranks[ids[rank]] = rank;
  return ranks;
};

const getRankOrder = (ranks: Int32Array) => {
  const order = new Int32Array(ranks.length);
  for (let id = 0; id < ranks.length; id++) order[ranks[id]] = id;
  return order;
};

const getUnsortedSets = (value: Value): SetValue[] =>
  typeof value === "object" && value.kind === "Set" && !isNormalizedSet(value)
    ? [value, ...value.elements.flatMap(getUnsortedSets)]
    : [];

const runPasses = <Result>(
  environment: Environment,
  pass: (plains: Plains) => Result,
): Result | undefined => {
  const runtime = environment.runtime;
  const warn = runtime.warn;
  runtime.warn = HELPERS.deopt;
  // TLC keeps the set a configuration gives a definition as written until something enumerates it.
  const unsortedSets = [
    ...environment.constants.values(),
    ...environment.bodyValues.values(),
  ].flatMap(getUnsortedSets);
  const runUnsorted = (plains: Plains) => {
    try {
      return pass(plains);
    } finally {
      for (const set of unsortedSets) setNormalized(set, false);
    }
  };
  const run = (plains: Plains): Result => {
    for (const text of plains.joined) getAtom(plains, rankString(text));
    try {
      return runUnsorted(plains);
    } catch (error) {
      const retry = (flags: Partial<Plains>) => {
        if (plains.statistics.distinct >= LEAST_DISCARDED_STATES) collectGarbage();
        return run({
          ...plains,
          ids: new Map(),
          values: [],
          recPools: new Map(),
          recPoolList: [],
          isInitCompiled: false,
          statistics: createSearchCounts(),
          ...flags,
        });
      };
      if (error === INIT) return retry({});
      if (error instanceof PackedRowsFound) {
        const rows = error.rows;
        const states = error.states;
        return retry({
          rows,
          packedStates: states,
          packings: plains.packings + 1,
          isInitCompiled: plains.isInitCompiled,
        });
      }
      if (error instanceof NewString) {
        const states = plains.statistics.distinct;
        const discardedStates = plains.discardedStates + states;
        if (
          plains.joined.length < MAXIMUM_JOINED_STRINGS &&
          discardedStates <= MAXIMUM_DISCARDED_PASSES * states + MINIMUM_DISCARDED_STATES
        ) {
          return retry({ joined: [...plains.joined, error.text], discardedStates });
        }
      }
      if (error === FN_WIDE && plains.isPackedFnUsed) return retry({ isPackedFnUsed: false });
      if (error === REC_WIDE && plains.isRecMaskUsed) {
        return retry({ isRecMaskUsed: false, recordWords: MINIMUM_RECORD_WORDS });
      }
      if (error === REC_WIDE && plains.recordWords > 0) {
        const words = 2 * plains.recordWords;
        return retry({ recordWords: words > MAXIMUM_RECORD_WORDS ? 0 : words });
      }
      if (error === TEST_WIDE && plains.areTestsUsed) return retry({ areTestsUsed: false });
      if (error === WIDE && plains.isMaskUsed) return retry({ isMaskUsed: false });
      const isStringWide = error === STR_WIDE || error === WIDE;
      if (isStringWide && plains.isStrMaskUsed) return retry({ isStrMaskUsed: false });
      if (error === SPARSE && !plains.isSparse) return retry({ isSparse: true });
      if (error === UNSUPPORTED) {
        const isMixWanted = plains.isMixWanted || typing.isMixWanted;
        if (!plains.isTupled && !plains.isMixed) return retry({ isTupled: true, isMixWanted });
        if (plains.isTupled && !plains.isVaried) return retry({ isVaried: true, isMixWanted });
        if (!plains.isMixed && isMixWanted) return retry({ isVaried: false, isMixed: true });
        if (plains.isTupled && plains.isMixed) return retry({ isTupled: false, isVaried: false });
      }
      if (error === UNKNOWN && !plains.isGuessed) return retry({ isGuessed: true });
      throw error;
    }
  };
  try {
    return run({
      joined: [],
      discardedStates: 0,
      statistics: createSearchCounts(),
      ids: new Map(),
      values: [],
      isMaskUsed: true,
      isStrMaskUsed: true,
      isRecMaskUsed: true,
      recordWords: 0,
      areTestsUsed: true,
      isMixKept: false,
      isPackedFnUsed: true,
      recPools: new Map(),
      recPoolList: [],
      isSparse: false,
      isTupled: false,
      isVaried: false,
      isMixed: false,
      isMixWanted: false,
      isGuessed: false,
      isInitCompiled: true,
      rows: undefined,
      packedStates: [],
      packings: 0,
    });
  } catch (error) {
    if (
      error === UNSUPPORTED ||
      error === UNKNOWN ||
      error === SPARSE ||
      error === DEOPT ||
      error instanceof NewString ||
      (error instanceof TlaError && !(error instanceof TlaStoreLimitError)) ||
      isStackOverflow(error) ||
      isErrorNamed(error, "EvalError")
    ) {
      return undefined;
    }
    throw error;
  } finally {
    runtime.warn = warn;
  }
};

const getLazyFunctions = (environment: Environment) =>
  environment.startupValues.flatMap((value) =>
    typeof value === "object" && value.kind === "LazyFunction" && !value.enumerated ? [value] : [],
  );

const search = (
  environment: Environment,
  check: TypedCheck,
  given: Plains,
  workers: TypedWorkers | undefined,
  lazyFunctions: LazyFunctionValue[],
): TypedResult | TlaError => {
  const plains = { ...given, isMixKept: check.engine !== undefined };
  try {
    return searchStates(environment, check, plains, workers, lazyFunctions, undefined);
  } catch (error) {
    if (!(error instanceof PackedRowsFound) || error.progress === undefined) throw error;
    const packed = {
      ...plains,
      rows: error.rows,
      packedStates: error.states,
      packings: plains.packings + 1,
    };
    return searchStates(environment, check, packed, workers, lazyFunctions, error.progress);
  }
};

export const runTypedSearch = (
  environment: Environment,
  check: TypedCheck,
): TypedResult | TlaError | undefined => {
  const lazyFunctions = getLazyFunctions(environment);
  const threads =
    check.workers === 1 || check.liveness ? getLiveHelperThreads(check.workers) : check.workers;
  const workers = threads > 0 ? createTypedWorkers(threads) : undefined;
  try {
    const result = runPasses(environment, (plains) =>
      search(environment, check, plains, workers, lazyFunctions),
    );
    if (workers !== undefined && result !== undefined && !(result instanceof TlaError)) {
      const isFailed = result.deadlock ?? result.violation ?? result.lasso;
      if (check.isFingerprintDistanceTaken && isFailed === undefined) {
        result.fingerprintDistance = result.findFingerprintDistance(workers);
      }
    }
    if (result !== undefined) return result;
  } finally {
    workers?.stop();
  }
  // The interpreter searches again from the start, where TLC hasn't enumerated a lazy function yet.
  for (const value of lazyFunctions) value.enumerated = undefined;
  return undefined;
};

const isKeptOrder = (left: Value[], right: Value[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

/** Whether evaluating an expression leaves a value as it prints, since TLC sorts a set or a function in place when it reads one. */
const isPrintedSorted = (value: Value): boolean => {
  if (typeof value !== "object") return true;
  switch (value.kind) {
    case "ModelValue":
    case "Interval":
    case "InfiniteSet":
      return true;
    case "Set":
      return isPrintedSet(value) && value.elements.every(isPrintedSorted);
    case "Function":
      return (
        isPrintedFunction(value) &&
        value.domain.every(isPrintedSorted) &&
        value.range.every(isPrintedSorted)
      );
    default:
      return false;
  }
};

const isPrintedSet = (value: SetValue) =>
  value.writtenElements === undefined ||
  isNormalizedSet(value) ||
  isKeptOrder(value.writtenElements, value.elements);

const isPrintedFunction = (value: FunctionValue) =>
  (value.flags & (VALUE_UNSORTED | VALUE_LAZY_RANGE)) === 0 &&
  (value.writtenKeys === undefined || isKeptOrder(value.writtenKeys, value.domain));

type PlainEncoder = (value: Value) => Plain;

const getKnownAtom = (plains: Plains, value: string | ModelValue) => {
  const atom = plains.ids.get(value);
  if (atom === undefined) throw UNSUPPORTED;
  return atom;
};

const getPrintedElements = (value: Value) => {
  if (typeof value !== "object") throw UNSUPPORTED;
  if (value.kind === "Interval") return getElements(value);
  if (value.kind !== "Set" || !isPrintedSet(value)) throw UNSUPPORTED;
  return value.elements;
};

const getPrintedFunction = (value: Value) => {
  if (typeof value !== "object" || value.kind !== "Function" || !isPrintedFunction(value)) {
    throw UNSUPPORTED;
  }
  return value;
};

const encodeItems = (items: Value[], encode: PlainEncoder) => {
  // eslint-disable-next-line unicorn/no-new-array
  const encoded = new Array<Plain>(items.length);
  for (let index = 0; index < items.length; index++) encoded[index] = encode(items[index]);
  return encoded;
};

const encodeBits = (items: Value[], encode: PlainEncoder) => {
  let mask = 0;
  for (let index = 0; index < items.length; index++) {
    mask |= HELPERS.bit(Number(encode(items[index])));
  }
  return mask;
};

/** Reads the interpreter's values as a compiled type holds them, or throws for a value that doesn't fit or that TLC would sort. Unlike toPlain, it changes neither the type nor the value. */
const getPlainEncoder = (
  type: Type,
  plains: Plains,
  encoders: Map<Type, PlainEncoder>,
): PlainEncoder => {
  const resolved = resolveType(type);
  const known = encoders.get(resolved);
  if (known) return known;
  switch (resolved.kind) {
    case "Bool":
      return (value) => {
        if (typeof value !== "boolean") throw UNSUPPORTED;
        return value;
      };
    case "Int":
      return (value) => {
        if (typeof value !== "number") throw UNSUPPORTED;
        return value;
      };
    case "Opt":
      return (value) => {
        if (typeof value === "boolean") return value;
        if (typeof value !== "object" || value.kind !== "ModelValue") throw UNSUPPORTED;
        if (value.type !== undefined) throw UNSUPPORTED;
        return getKnownAtom(plains, value);
      };
    case "Str":
      return (value) => {
        if (typeof value === "string") {
          if (!resolved.hasString) throw UNSUPPORTED;
          return getKnownAtom(plains, value);
        }
        if (typeof value !== "object" || value.kind !== "ModelValue") throw UNSUPPORTED;
        if (value.type !== undefined && !resolved.modelValueTypes.has(value.type)) {
          throw UNSUPPORTED;
        }
        return getKnownAtom(plains, value);
      };
    case "Mix":
      return (value) => {
        if (typeof value === "number") return value;
        if (typeof value === "string") {
          if (!resolved.hasString) throw UNSUPPORTED;
          return ATOM_BASE + getKnownAtom(plains, value);
        }
        if (typeof value !== "object" || value.kind !== "ModelValue") throw UNSUPPORTED;
        if (value.type !== undefined) throw UNSUPPORTED;
        return ATOM_BASE + getKnownAtom(plains, value);
      };
    case "Set": {
      const encodeElement = getPlainEncoder(resolved.element, plains, encoders);
      if (!isMask(resolved, plains)) {
        return (value) => encodeItems(getPrintedElements(value), encodeElement);
      }
      if (!isRecMask(resolved, plains)) {
        return (value) => encodeBits(getPrintedElements(value), encodeElement);
      }
      const pool = getRecPool(resolved, plains);
      return (value) => {
        const elements = getPrintedElements(value);
        let mask = 0;
        for (let index = 0; index < elements.length; index++) {
          const record = encodeElement(elements[index]);
          if (!Array.isArray(record)) throw UNSUPPORTED;
          mask |= pool.bit(record);
        }
        return mask;
      };
    }
    case "Map": {
      const encodeKey = getPlainEncoder(resolved.keys.element, plains, encoders);
      const encodeValue = getPlainEncoder(resolved.values.element, plains, encoders);
      const encodeKeys = isMapKeyMask(resolved.keys, plains) ? encodeBits : encodeItems;
      return (value) => {
        const finite = getPrintedFunction(value);
        return [encodeKeys(finite.domain, encodeKey), encodeItems(finite.range, encodeValue)];
      };
    }
    case "Seq": {
      const encodeElement = getPlainEncoder(resolved.element, plains, encoders);
      return (value) => {
        const finite = getPrintedFunction(value);
        if (!isSequenceKeys(finite.domain)) throw UNSUPPORTED;
        return encodeItems(finite.range, encodeElement);
      };
    }
    case "Fn": {
      const encodeRange = getPlainEncoder(resolved.range, plains, encoders);
      const pack = getFnPack(resolved, plains);
      const domain = resolved.domain;
      return (value) => {
        const finite = getPrintedFunction(value);
        if (!isSameDomain(finite.domain, domain) || !finite.domain.every(isPrintedSorted)) {
          throw UNSUPPORTED;
        }
        const range = finite.range;
        if (pack === undefined) return encodeItems(range, encodeRange);
        let packed = 0;
        for (let index = 0; index < range.length; index++) {
          const scalar = Number(encodeRange(range[index]));
          if (scalar < 0 || scalar > pack.mask) throw FN_WIDE;
          packed |= scalar << (index * pack.bits);
        }
        return packed;
      };
    }
    case "Tup": {
      const itemEncoders = resolved.elements.map((element) =>
        getPlainEncoder(element, plains, encoders),
      );
      return (value) => {
        if (typeof value === "object" && value.kind === "ModelValue") {
          if (!resolved.isNullable || value.type !== undefined) throw UNSUPPORTED;
          return getKnownAtom(plains, value);
        }
        const finite = getPrintedFunction(value);
        const range = finite.range;
        if (
          finite.functionClass !== "tuple" ||
          range.length < resolved.minimum ||
          range.length > itemEncoders.length
        ) {
          throw UNSUPPORTED;
        }
        return range.map((item, index) => itemEncoders[index](item));
      };
    }
    case "Rec": {
      const shapes: { tag: number; names: string[]; encoders: PlainEncoder[] }[] = [];
      const nullTag = getShapeIndex(resolved, [NULL_FIELD]);
      const isTagged = resolved.shapes.length > 1;
      const encode: PlainEncoder = (value) => {
        if (typeof value === "object" && value.kind === "ModelValue") {
          if (nullTag === -1 || value.type !== undefined) throw UNSUPPORTED;
          const atom = getKnownAtom(plains, value);
          return isTagged ? [nullTag, atom] : [atom];
        }
        const finite = getPrintedFunction(value);
        const domain = finite.domain;
        for (const shape of shapes) {
          if (shape.names.length !== domain.length) continue;
          const fields: Plain[] = isTagged ? [shape.tag] : [];
          for (let index = 0; index < domain.length; index++) {
            const position = domain.indexOf(shape.names[index]);
            if (position === -1) break;
            fields.push(shape.encoders[index](finite.range[position]));
          }
          if (fields.length === domain.length + (isTagged ? 1 : 0)) return fields;
        }
        throw UNSUPPORTED;
      };
      encoders.set(resolved, encode);
      for (let tag = 0; tag < resolved.shapes.length; tag++) {
        if (tag === nullTag) continue;
        const names = resolved.shapes[tag];
        shapes.push({
          tag,
          names,
          encoders: names.map((name) =>
            getPlainEncoder(getFieldType(resolved, name), plains, encoders),
          ),
        });
      }
      return encode;
    }
    default:
      throw UNSUPPORTED;
  }
};

const getLastName = (name: string) => name.slice(name.lastIndexOf("!") + 1);

/** Whether the definitions only ever apply a function, which leaves it as TLC first evaluated it. */
const isOnlyApplied = (
  definition: Definition,
  environment: Environment,
  reached: ReadonlySet<Definition>,
) => {
  const name = getLastName(definition.name);
  const isRead = (node: Expression): boolean => {
    if (node.kind === "FunctionApplication" && node.function.kind === "Identifier") {
      return node.args.some(isRead);
    }
    const read = getReferencedName(node);
    if (read !== undefined) {
      const target = environment.substitutions.get(read) ?? read;
      if (getLastName(read) === name || getLastName(target) === name) return true;
    }
    return someChild(node, isRead);
  };
  for (const reader of reached) if (isRead(reader.body)) return false;
  return true;
};

/** Whether TLC's evaluation leaves every constant that a simulation can print as it is. */
const areReachedSorted = (environment: Environment, reached: ReadonlySet<Definition>) => {
  const isShownSorted = (definition: Definition) => {
    const value =
      environment.bodyValues.get(definition.body) ?? getStartupValue(definition, environment);
    return (
      value === undefined ||
      isPrintedSorted(value) ||
      (typeof value === "object" &&
        value.kind === "LazyFunction" &&
        value.enumerated === undefined &&
        isOnlyApplied(definition, environment, reached))
    );
  };
  return (
    [...environment.constants.values()].every(isPrintedSorted) && [...reached].every(isShownSorted)
  );
};

const createStepProgram = (environment: Environment, plains: Plains, states: Value[][]) => {
  const program = createProgram(
    environment,
    plains,
    environment.variables.map(createVar),
    Array.from(
      { length: environment.variableIndex.size - environment.variables.length },
      createVar,
    ),
  );
  for (const state of states) {
    for (let index = 0; index < state.length; index++) {
      unifyValue(program.variableTypes[index], state[index], plains);
    }
  }
  return program;
};

export type HoldsStep = (state: Value[], next: Value[]) => boolean;

export type StepExpressions = Pick<TypedCheck, "invariants" | "actionProperties">;

/** Compiles the invariants and the action properties for a search that expands states in the interpreter. The result is true only if they all hold in a step and TLC's evaluation would change nothing it prints. */
export const compileStepChecks = (
  environment: Environment,
  reached: ReadonlySet<Definition>,
  checks: StepExpressions,
  steps: Value[][][],
  engine: RuleEngine | undefined,
): HoldsStep | undefined => {
  if (!areReachedSorted(environment, reached)) return undefined;
  const never = createIdentifier("FALSE");
  return runPasses(environment, (plains) => {
    if (plains.isInitCompiled) throw INIT;
    if (plains.recordWords > 0) throw REC_WIDE;
    const program = createStepProgram(environment, plains, steps.flat());
    const compiled = compileSpec(
      program,
      {
        invariants: checks.invariants,
        actionProperties: checks.actionProperties,
        constraints: [],
        actionConstraints: [],
        holdsInitialPredicates: undefined,
        acceptsInitialState: () => true,
        init: never,
        initPredicates: new Map(),
        next: never,
        scope: undefined,
        isDeadlockChecked: false,
        isFingerprintDistanceTaken: false,
        symmetry: undefined,
        view: undefined,
        variableOrder: environment.variables.map((_name, index) => index),
        liveness: undefined,
        actions: undefined,
        livenessCheck: "off",
        workers: 1,
        engine,
        captureInitialOutput: () => {},
        reportInitialStates: () => {},
        reportProgress: undefined,
      },
      [],
      [],
      undefined,
    );
    const encoders = new Map<Type, PlainEncoder>();
    const variableEncoders = program.variableTypes.map((type) =>
      getPlainEncoder(type, plains, encoders),
    );
    const encodeState = (state: Value[]) =>
      variableEncoders.map((encode, index) => encode(state[index]));
    let source: Value[] | undefined;
    let plainSource: Plain[] = [];
    const holds: HoldsStep = (state, next) => {
      if (state !== source) {
        source = undefined;
        plainSource = encodeState(state);
        source = state;
      }
      const plainNext = encodeState(next);
      for (let index = 0; index < compiled.invariants.length; index++) {
        if (!compiled.invariants[index](plainNext)) return false;
      }
      return compiled.actionProperties?.(plainSource)(plainNext) !== false;
    };
    for (const step of steps) holds(step[0], step[1]);
    return holds;
  });
};

export type SteppedCheck = Omit<
  TypedCheck,
  | "isActionChosen"
  | "isDeadlockChecked"
  | "isFingerprintDistanceTaken"
  | "livenessCheck"
  | "workers"
  | "engine"
  | "captureInitialOutput"
  | "reportInitialStates"
  | "reportProgress"
>;

/** Takes the steps of a behavior, which a simulation picks one by one. Every method may throw where only the interpreter can go on. */
export interface CompiledSteps {
  start: (initial: number) => void;
  /** Finds the successors of the current state by an action. The result is false if one breaks a property. */
  expand: (action: number, level: number) => boolean;
  /** The states that the last call of `expand` generated, and those of them in the model. */
  counts: { generated: number; kept: number };
  take: (position: number) => void;
  readState: () => Value[];
  /** Absent if the interpreter checks the temporal properties. */
  trace?: {
    /** Adds the current state, unless it repeats the last one, and returns whether it did. */
    addState: () => boolean;
    getLength: () => number;
    /** Whether the states since `start` break a temporal property. */
    hasLasso: () => boolean;
  };
}

/** Compiles the steps of a simulation, or returns undefined if TLC's evaluation could change what it prints. */
export const compileSteps = (
  environment: Environment,
  reached: ReadonlySet<Definition>,
  checks: SteppedCheck,
  initialStates: Value[][],
  tryBehaviors: (steps: CompiledSteps) => void,
  engine: RuleEngine | undefined,
): CompiledSteps | undefined => {
  if (!areReachedSorted(environment, reached) || environment.variables.length === 0) {
    return undefined;
  }
  const lazyFunctions = getLazyFunctions(environment);
  const compiledSteps = runPasses(environment, (plains) => {
    if (plains.isInitCompiled) throw INIT;
    if (plains.recordWords > 0) throw REC_WIDE;
    const program = createStepProgram(environment, plains, initialStates);
    const solutions = checks.liveness ?? [];
    const atoms = getLiveAtoms(solutions);
    const compiled = compileSpec(
      program,
      {
        ...checks,
        symmetry: undefined,
        view: solutions.length === 0 ? undefined : checks.view,
        isActionChosen: true,
        isDeadlockChecked: false,
        isFingerprintDistanceTaken: false,
        livenessCheck: "off",
        workers: 1,
        engine,
        captureInitialOutput: () => {},
        reportInitialStates: () => {},
        reportProgress: undefined,
      },
      atoms,
      [],
      checks.actions,
    );
    const encoders = new Map<Type, PlainEncoder>();
    const variableEncoders = program.variableTypes.map((type) =>
      getPlainEncoder(type, plains, encoders),
    );
    const plainInitials = initialStates.map((state) =>
      variableEncoders.map((encode, index) => encode(state[index])),
    );
    const readers = program.variableTypes.map((type) => createValueReader(type, plains));
    const width = readers.length;
    const counts = { generated: 0, kept: 0 };
    const kept: Plain[][] = [];
    let current: Plain[] = [];
    let holdsProperties: ((next: Plain[]) => boolean) | undefined;
    let isHeld = true;
    const onSuccessor = (successor: Plain[], isUnchanged: boolean) => {
      if (!isHeld) return;
      counts.generated++;
      const state = isUnchanged ? current : successor;
      if (
        !holdsInvariants(compiled, state, current) ||
        (holdsProperties !== undefined && !holdsProperties(state))
      ) {
        isHeld = false;
        return;
      }
      if (!isInModel(compiled, state, current)) return;
      const target = (kept[counts.kept++] ??= []);
      for (let index = 0; index < width; index++) target[index] = state[index];
    };
    const positions = new Map(atoms.map((atom, position) => [atom, position]));
    const holdsAtom = (atom: LiveAtom, state: Plain[], next: Plain[]) => {
      const position = positions.get(atom);
      if (position === undefined) throw DEOPT;
      const binding = compiled.liveBindings[position];
      return compiled.liveAtoms[binding.template](state, next, binding.bound);
    };
    const liveAtoms: LiveAtoms<Plain[]> = {
      holdsState: (atom, state) => holdsAtom(atom, state, state),
      holdsAction: holdsAtom,
    };
    const trace: Plain[][] = [];
    const arena = createArena();
    const hash = new Int32Array(2);
    const getHash = (state: Plain[]) => {
      hashState(compiled, checks.view === undefined, state, arena, hash);
      return (BigInt(hash[0]) << 32n) | BigInt.asUintN(32, BigInt(hash[1]));
    };
    const steps: CompiledSteps = {
      start: (initial) => {
        current = plainInitials[initial].slice();
        trace.length = 0;
      },
      expand: (action, level) => {
        counts.generated = 0;
        counts.kept = 0;
        isHeld = true;
        program.level.value = level + 1;
        compiled.taken[0] = action;
        const runtime = environment.runtime;
        const warn = runtime.warn;
        runtime.warn = HELPERS.deopt;
        try {
          holdsProperties = compiled.actionProperties?.(current);
          compiled.next(current, onSuccessor);
        } finally {
          runtime.warn = warn;
        }
        return isHeld;
      },
      counts,
      take: (position) => {
        const taken = kept[position];
        kept[position] = current;
        current = taken;
      },
      readState: () => readers.map((read, index) => read(current[index])),
      ...(solutions.length > 0 && {
        trace: {
          addState: () => {
            if (trace.length > 0 && isSame(trace[trace.length - 1], current)) return false;
            trace.push(current.slice());
            return true;
          },
          getLength: () => trace.length,
          hasLasso: () =>
            findTraceLasso(trace, getHash, isSame, solutions, liveAtoms, true, undefined) !==
            undefined,
        },
      }),
    };
    tryBehaviors(steps);
    return steps;
  });
  // The interpreter goes on where TLC hasn't enumerated a lazy function yet.
  for (const value of lazyFunctions) value.enumerated = undefined;
  return compiledSteps;
};

const isCompiledConstant = (environment: Environment, expression: Expression) =>
  !isNonconstant(expression, environment) &&
  !isExpressionImpure([expression], environment, "any") &&
  !isExpressionImpure([expression], environment, "replayed") &&
  !hasReplayedConstant(environment) &&
  !hasReplayedStartupValue(environment);

const compileConstantExpression = (program: Program, expression: Expression) =>
  compileValue(program, expression, { scope: new Map(), primed: [], variables: [], isNext: false });

const runConstant = (program: Program, compiled: Compiled, engine?: RuleEngine) => {
  const body = compiled.emit();
  const source = `let d, n, i, t, W, Y, E = [], e = 0;
  const U = new Int32Array(2);
  const C = new Int32Array(1);
  const T = new Int32Array(Q.length);
  const V = new Int32Array(R.length);
  ${program.comparers.functions.join("\n")}
  return ${body};`;
  const code = { source, inputs: getCodeInputs(program, [], []) };
  const recPools = program.plains.recPoolList;
  const holds =
    engine !== undefined && areRulesUsed(getSpecUnit(code))
      ? engine.evaluateRule(
          `return ${body};`,
          { functions: getPlainFunctions(program), operators: program.operators },
          code.inputs,
          recPools,
          new RuleLevel(program.level),
        )
      : undefined;
  return holds ?? runSource<Plain>(code, program.level, recPools);
};

export const holdsTypedAssumption = (
  environment: Environment,
  expression: Expression,
  engine: RuleEngine | undefined,
): boolean =>
  isCompiledConstant(environment, expression) &&
  runPasses(environment, (plains): unknown => {
    const program = createProgram(environment, plains, [], [], true);
    const compiled = expectBool(compileConstantExpression(program, expression));
    return runConstant(program, compiled, engine);
  }) === true;

export const enumerateTypedFilter = (
  environment: Environment,
  filter: Expression,
): SetValue | undefined => {
  if (!isCompiledConstant(environment, filter)) return undefined;
  const value = runPasses(environment, (plains) => {
    const program = createProgram(environment, plains, [], [], true);
    const compiled = compileConstantExpression(program, filter);
    return createValueReader(compiled.type, plains)(runConstant(program, compiled));
  });
  return typeof value === "object" && value.kind === "Set" ? value : undefined;
};

type ChunkExpander = ReturnType<typeof createChunkExpander>;

const CHUNK_STATES = 512;
const WORKER_HANDOFF_CHUNK = 128;
const MINIMUM_MERGING_WORKERS = 4;
const MAXIMUM_PENDING_CHUNKS = 4;
const NEAR_GROWTH_STATES = 8 * CHUNK_STATES;
const GROWTH_STATE_MS = 8e-5;
const MAXIMUM_GROWTH_CHUNKS = 64;
const SECOND_THREAD_HANDOFF = 512;
const LEAST_MS_BEFORE_THREADS = isBun ? 300 : 0;
const SECOND_THREAD_PENDING_CHUNKS = 2;
const SECOND_THREAD_HANDOFF_MS = 20;
const SHARED_ROWS_HANDOFF = 1 << 15;
const SHARED_ROW_MS = 2e-3;
const LONG_SEARCH_MS = 30;
const LONG_SEARCH_HANDOFF = 256;
const LIVE_HANDOFF_MS = 5;
const SECOND_THREAD_CHUNK_MS = 8;
const GROWTH_STEPS = 2;
const MINIMUM_PREPARED_WORKERS = 3;
const MINIMUM_CHUNK_STATES = 8;
const MINIMUM_CHUNK_MS = 0.1;
const WAITING_CHUNK_MS = 1;
const WAITING_EXPANDER_MS = 40;
const MINIMUM_OWN_SHARE = 0.05;
const MAXIMUM_OWN_SHARE = 8;
const FINGERPRINT_LEAD = 8;
const MAXIMUM_UNMERGED_CHUNKS = 64;
const LEAST_DISCARDED_STATES = 1 << 10;

interface StatePages {
  pages: Uint8Array[];
  ends: number[];
  decode: (cursor: Cursor) => Plain[];
}

interface SearchProgress {
  program: Program;
  compiled: ReturnType<typeof compileSpec>;
  initialBytes: Bytes;
  initialStarts: Words;
  initialStates: { generated: number; distinct: number };
  /** Every state in the order of their numbers. */
  states: StatePages;
  expanded: number;
  finds: Words;
  fingerprints: { pages: Int32Array[]; current: Int32Array; size: number };
  isFingerprintedOnRead: boolean;
  level: { depth: number; end: number };
  depthEnds: Words;
  outDegrees: number[];
  startedAt: number;
}

const forEachKeptState = (kept: StatePages, visit: (state: Plain[], index: number) => void) => {
  let index = 0;
  for (let page = 0; page < kept.pages.length; page++) {
    const cursor: Cursor = { data: kept.pages[page], position: 0 };
    while (cursor.position < kept.ends[page]) visit(kept.decode(cursor), index++);
  }
};

const searchStates = (
  environment: Environment,
  check: TypedCheck,
  plains: Plains,
  startedWorkers: TypedWorkers | undefined,
  lazyFunctions: LazyFunctionValue[],
  progress: SearchProgress | undefined,
): TypedResult | TlaError => {
  if ((check.symmetry?.length ?? 0) > 0 && plains.isPackedFnUsed) throw FN_WIDE;
  if ((check.symmetry?.length ?? 0) > 0 && plains.isRecMaskUsed) throw REC_WIDE;
  const isImageKept = check.engine !== undefined && check.view === undefined;
  const isSymmetric = (check.symmetry?.length ?? 0) > 0;
  const areWordsRefused = check.view !== undefined || (isSymmetric && !isImageKept);
  if (areWordsRefused && plains.recordWords > 0) throw REC_WIDE;
  if ((check.symmetry?.length ?? 0) > 0 && plains.isStrMaskUsed) throw STR_WIDE;
  // TLC's permute can swap a model value for one of another type, whose comparisons with the state's other values throw.
  for (const images of check.symmetry ?? []) {
    for (const [name, image] of images) {
      if (createModelValue(name).type !== image.type) throw UNSUPPORTED;
    }
  }
  const program =
    progress?.program ??
    createProgram(
      environment,
      plains,
      environment.variables.map(createVar),
      Array.from(
        { length: environment.variableIndex.size - environment.variables.length },
        createVar,
      ),
    );
  // Every variable of such a spec is assigned before TLC branches on the next-state relation.
  if (environment.variables.length === 0) throw UNSUPPORTED;
  if (isStreamedFirst(check.next, environment)) throw UNSUPPORTED;
  const initialBytes: Bytes = {
    data: progress?.initialBytes.data ?? new Uint8Array(1 << 16),
    size: (progress?.initialBytes.size ?? 0) | 0,
  };
  const initialStarts: Words = {
    data: progress?.initialStarts.data ?? new Int32Array(1 << 10),
    size: (progress?.initialStarts.size ?? 0) | 0,
  };
  if (!plains.isInitCompiled && progress === undefined) {
    const isInterpreterStart = lazyFunctions.every((value) => value.enumerated === undefined);
    let isStateVisited = false;
    try {
      check.captureInitialOutput((markState) =>
        forEachInitialState(
          check.init,
          environment,
          (state) => {
            isStateVisited = true;
            markState();
            if (!check.acceptsInitialState(state)) throw DEOPT;
            pushWord(initialStarts, initialBytes.size);
            for (let index = 0; index < state.length; index++) {
              const value = state[index];

              unifyValue(program.variableTypes[index], value, program.plains);
              writeValue(initialBytes, value, program.plains);
            }
            return false;
          },
          check.scope,
          check.initPredicates,
        ),
      );
    } catch (error) {
      if (
        isStateVisited ||
        !isInterpreterStart ||
        !(error instanceof TlaError) ||
        error instanceof TlaStoreLimitError
      ) {
        throw error;
      }
      return error;
    }
  }
  const images = check.symmetry ?? [];
  for (const table of images) {
    for (const image of table.values()) {
      if (image) getAtom(program.plains, image);
    }
  }
  const atoms = getLiveAtoms(check.liveness ?? []);
  const actions = check.actions ?? [];
  const [takers, enabledTakers] = getStepTakers(atoms, check.actions, environment);
  const isTakingSteps = takers.some((taken) => taken.length > 0);
  const stepAtoms = getStepAtoms(check.liveness ?? []);
  const stepPositions = atoms.flatMap((atom, position) => (stepAtoms.has(atom) ? [position] : []));
  const isPathKept =
    check.isDeadlockChecked ||
    check.invariants.length > 0 ||
    check.actionProperties.length > 0 ||
    (check.liveness !== undefined && check.livenessCheck !== "off");
  const isFingerprinted = check.isFingerprintDistanceTaken || isPathKept;
  const compiled =
    progress?.compiled ??
    compileSpec(program, check, atoms, stepPositions, isTakingSteps ? actions : undefined);
  const stepTakers = actions.map((action) =>
    (enabledTakers.get(action) ?? []).map((taker) => ({
      position: taker.position,
      change: atoms.indexOf(taker.atom),
      changes: compiled.liveChanges[atoms.indexOf(taker.atom)],
    })),
  );
  const enabled = new Uint8Array(atoms.length);
  let isTaken = false;
  const readers = new Map<Type, PlainReader>();
  const variableReaders = program.variableTypes.map((type) =>
    getPlainReader(type, program.plains, readers),
  );
  const readInitialState = (cursor: Cursor) => {
    // eslint-disable-next-line unicorn/no-new-array
    const state = new Array<Plain>(variableReaders.length);
    for (let variable = 0; variable < state.length; variable++) {
      state[variable] = packRecords(
        program.variableTypes[variable],
        program.plains,
        variableReaders[variable](cursor),
      );
    }
    return state;
  };
  const forEachInitial = (emit: (state: Plain[]) => void) => {
    if (compiled.init) return compiled.init((state) => emit(copyAsRead(state)));
    const cursor: Cursor = { data: initialBytes.data, position: 0 };
    for (let initial = 0; initial < initialStarts.size; initial++) emit(readInitialState(cursor));
  };
  const keys = createArena();
  const reader = { page: 0, data: keys.data, position: 0 };
  const finds: Words = {
    data: progress?.finds.data ?? new Int32Array(isPathKept ? 1 << 11 : 0),
    size: (progress?.finds.size ?? 0) | 0,
  };
  const noFingerprints: Int32Array = new Int32Array(0);
  const fingerprints = {
    pages: progress?.fingerprints.pages ?? new Array<Int32Array>(),
    current: progress?.fingerprints.current ?? noFingerprints,
    size: (progress?.fingerprints.size ?? 0) | 0,
  };
  const expanding: { state: Plain[]; index: number } = { state: [], index: -1 };
  const isEncoded = images.length === 0 && check.view === undefined;
  const isImaged = images.length > 0;
  const isRepresented = isImaged || program.viewType !== undefined;
  const projection =
    check.view !== undefined && program.viewType === undefined
      ? getProjection(program, check.view, new Map())
      : undefined;
  const isIndexExact =
    isEncoded ||
    (!isImaged &&
      projection !== undefined &&
      new Set(getVariables(projection)).size === program.variableTypes.length);
  const isMainExpanding =
    check.workers === 1 ||
    check.liveness !== undefined ||
    (compiled.rules !== undefined &&
      getHelperThreads() > 0 &&
      check.workers < MINIMUM_MERGING_WORKERS);
  const livePlan =
    check.liveness && startedWorkers
      ? getLivePlan(
          check.liveness,
          atoms,
          compiled.liveBindings,
          stepPositions,
          stepTakers.map((action) =>
            action.map((taker) => ({ position: taker.position, change: taker.change })),
          ),
          isTakingSteps,
          // TLC evaluates an action again on its own step, and fails to compare values of other types.
          !program.variableTypes.some(isClashing),
          isIndexExact,
        )
      : undefined;
  const workers =
    (isMainExpanding && compiled.rules === undefined) || (check.liveness && livePlan === undefined)
      ? undefined
      : startedWorkers;
  const isSharedHashes = workers !== undefined && typeof SharedArrayBuffer === "function";
  const initialSharedHashes = isSharedHashes
    ? new Int32Array(new SharedArrayBuffer((INITIAL_TABLE_MASK + 1) * 8))
    : undefined;
  const table: StateTable = {
    hashes: initialSharedHashes ?? new Int32Array((INITIAL_TABLE_MASK + 1) * 2),
    sharedHashes: initialSharedHashes,
    indices: check.liveness && new Int32Array(INITIAL_TABLE_MASK + 1),
    mask: INITIAL_TABLE_MASK,
    capacity: getTableCapacity(INITIAL_TABLE_MASK),
    zeroIndex: -1,
    touched: 0,
    memory: undefined,
  };
  const keyHash = new Int32Array(2);
  const statistics = plains.statistics;
  const outDegrees = Array.from({ length: OUT_DEGREE_BUCKETS }, () => 0);
  if (progress !== undefined) outDegrees.splice(0, outDegrees.length, ...progress.outDegrees);
  let holdsActionProperties: ((next: Plain[]) => boolean) | undefined;
  let isStutterHeld = false;
  const violations: { state: Plain[]; queued: number; composed: number }[] = [];
  const stopOnViolation = (state: Plain[], distinct: number): never => {
    violations.push({
      state: state.slice(),
      queued: distinct - expanding.index - 1,
      composed: compiled.composed[0],
    });
    throw STOP;
  };
  const findState = (isAdded: boolean) => {
    const low = keyHash[0];
    const high = keyHash[1];
    if (low === 0 && high === 0) {
      if (table.zeroIndex !== -1) return table.zeroIndex;
      if (!isAdded) return -1;
      table.zeroIndex = statistics.distinct;
      if (++statistics.distinct > table.capacity) growTable(table);
      return -1;
    }
    const hashes = table.hashes;
    const mask = table.mask;
    const wrap = (mask << 1) | 1;
    for (
      let base = (low & mask) << 1, step = 2;
      ;
      base = getNextSlot(base, step, wrap), step = (step + 2) | 0
    ) {
      const storedLow = hashes[base];
      if (storedLow === low && hashes[base + 1] === high) {
        return table.indices ? table.indices[base >> 1] : 0;
      }
      if (storedLow === 0 && hashes[base + 1] === 0) {
        if (!isAdded) return -1;
        hashes[base] = low;
        hashes[base + 1] = high;
        if (table.indices) table.indices[base >> 1] = statistics.distinct;
        if (++statistics.distinct > table.capacity) growTable(table);
        return -1;
      }
    }
  };
  // TLC fingerprints the view of a state in place of the state.
  const stateFingerprinter = createStateFingerprinter(
    program.viewType === undefined ? program.variableTypes : [program.viewType],
    program.viewType !== undefined
      ? [0]
      : projection === undefined
        ? check.variableOrder
        : [projection],
    program.plains,
    check.engine,
  );
  const addFingerprintWords = (low: number, high: number) => {
    const offset = fingerprints.size & (FINGERPRINT_PAGE_SIZE - 1);
    if (offset === 0) {
      fingerprints.current =
        workers === undefined
          ? new Int32Array(FINGERPRINT_PAGE_SIZE)
          : new Int32Array(new SharedArrayBuffer(4 * FINGERPRINT_PAGE_SIZE));
      fingerprints.pages.push(fingerprints.current);
    }
    fingerprints.current[offset] = low;
    fingerprints.current[offset + 1] = high;
    fingerprints.size += 2;
  };
  const fingerprintState = (state: Plain[]) =>
    stateFingerprinter.fingerprint(isRepresented ? compiled.represent(state) : state);
  const addFingerprint = (state: Plain[]) => {
    fingerprintState(state);
    addFingerprintWords(stateFingerprinter.words[0], stateFingerprinter.words[1]);
  };
  const workerFingerprinter = isFingerprinted ? stateFingerprinter.code : undefined;
  const isWorkerUsed = !isFingerprinted || workerFingerprinter !== undefined;
  const isPackedAlone = compiled.packedStates !== undefined && check.liveness !== undefined;
  let pool = isWorkerUsed && !isPackedAlone ? workers : undefined;
  let workerProgram: TypedWorkerProgram | undefined;
  const createWorkerProgram = (): TypedWorkerProgram => ({
    code: {
      source:
        compiled.rules === undefined
          ? (compiled.workerSource ?? compiled.code.source)
          : compiled.code.source,
      inputs: compiled.code.inputs,
    },
    rules: compiled.rules,
    hasRecords: program.plains.recPoolList.length > 0,
    fingerprinter: workerFingerprinter,
    isEncoded,
    isRepresented,
    isDeadlockChecked: check.isDeadlockChecked,
    live: livePlan,
    maximumSetSize: getMaximumSetSize(),
  });
  let isFingerprintedOnRead = progress?.isFingerprintedOnRead ?? false;
  let isPageKept = pool !== undefined && livePlan !== undefined;
  const expandedPages: Uint8Array[] = [];
  let isExpandedKept = false;
  const releasePage = (page: number) => {
    if (isPageKept) return;
    if (isExpandedKept) expandedPages.push(keys.pages[page]);
    else keys.spares.push(keys.pages[page]);
    keys.pages[page] = EMPTY_PAGE;
  };
  const fingerprinterCode = stateFingerprinter.code;
  const stateWords =
    compiled.packedStates !== undefined && compiled.stateBytes !== undefined
      ? compiled.stateBytes / 4
      : program.variableTypes.length;
  const fingerprintRow = (states: Int32Array, start: number) => {
    const data = new Uint8Array(states.buffer, states.byteOffset, states.byteLength);
    fingerprintState(compiled.decode({ data, position: start << 2 }));
    return stateFingerprinter.words;
  };
  const getWordFingerprinter = () => {
    const isPlainUsed = isRepresented && compiled.rowImages === undefined;
    if (compiled.createWordNext === undefined || isPlainUsed) return undefined;
    const steps = fingerprinterCode?.steps;
    if (fingerprinterCode === undefined || steps === undefined) {
      return undefined;
    }
    if (compiled.packedStates === undefined) {
      return check.engine?.createWordFingerprinter(
        steps,
        fingerprinterCode,
        program.plains.recPoolList,
        stateWords,
      );
    }
    return check.engine?.createImageFingerprinter(
      steps,
      fingerprinterCode,
      program.plains.recPoolList,
      compiled.packedStates,
      fingerprintRow,
      compiled.rowImages,
    );
  };
  const wordFingerprinter = getWordFingerprinter();
  let wordPage = keys.data;
  let pageWords = keys.words;
  const readWords = () => {
    if (wordPage !== reader.data) {
      wordPage = reader.data;
      pageWords = new Int32Array(wordPage.buffer, wordPage.byteOffset, wordPage.byteLength >>> 2);
    }
    return pageWords;
  };
  const addWordFingerprints = (states: Int32Array, start: number, count: number) => {
    if (wordFingerprinter === undefined) {
      const end = (start + count * stateWords) << 2;
      const cursor: Cursor = { data: reader.data, position: start << 2 };
      while (cursor.position < end) addFingerprint(compiled.decode(cursor));
      return;
    }
    wordFingerprinter.fingerprint(states, start, count);
    const lows = wordFingerprinter.lows;
    const highs = wordFingerprinter.highs;
    const offset = fingerprints.size & (FINGERPRINT_PAGE_SIZE - 1);
    if (offset === 0 || offset + 2 * count > FINGERPRINT_PAGE_SIZE) {
      for (let lane = 0; lane < count; lane++) addFingerprintWords(lows[lane], highs[lane]);
      return;
    }
    copyPairs(lows, highs, count, fingerprints.current, offset);
    fingerprints.size += 2 * count;
  };
  const addFingerprints = (start: number, end: number) => {
    reader.position = start;
    if (wordFingerprinter !== undefined) {
      const states = readWords();
      while (reader.position < end) {
        const place = reader.position >>> 2;
        const count = Math.min(((end >>> 2) - place) / stateWords, 64);
        addWordFingerprints(states, place, count);
        reader.position += (count * stateWords) << 2;
      }
      return;
    }
    while (reader.position < end) addFingerprint(compiled.decode(reader));
  };
  const liveFingerprints = { data: new Int32Array(check.liveness ? 1024 : 0), size: 0 };
  const addLiveFingerprint = (state: Plain[]) => {
    if (liveFingerprints.size === liveFingerprints.data.length) {
      const data = new Int32Array(liveFingerprints.data.length * 2);
      data.set(liveFingerprints.data);
      liveFingerprints.data = data;
    }
    fingerprintState(state);
    liveFingerprints.data[liveFingerprints.size++] = stateFingerprinter.words[0];
  };
  let ahead: ReturnType<typeof createAhead> | undefined;
  const pendingIndexes = new Map<bigint, number>();
  const pendingFingerprints: number[] = [];
  const getKeyHash = () => (BigInt(keyHash[1]) << 32n) | BigInt(keyHash[0] >>> 0);
  const getPendingIndex = (state: Plain[]) => {
    const hash = getKeyHash();
    const known = pendingIndexes.get(hash);
    if (known !== undefined) return known;
    const pending = -2 - pendingFingerprints.length;
    pendingIndexes.set(hash, pending);
    fingerprintState(state);
    pendingFingerprints.push(stateFingerprinter.words[0]);
    return pending;
  };
  const visit = (state: Plain[], parent?: Plain[], isUnchanged = false) => {
    if (!isInModel(compiled, state, parent)) return -1;
    if (isUnchanged) return expanding.index;
    hashState(compiled, isEncoded, state, keys, keyHash);
    const found = findState(true);
    if (found !== -1) return found;
    if (check.liveness) addLiveFingerprint(state);
    if (pendingIndexes.size > 0) {
      const pending = pendingIndexes.get(getKeyHash());
      if (pending !== undefined) live?.storeState(pending, statistics.distinct - 1);
    }
    compiled.encode(state, keys);
    ahead?.addStart();
    return statistics.distinct - 1;
  };
  const readState = () => {
    if (reader.position === keys.ends[reader.page]) {
      if (isFingerprinted && !isFingerprintedOnRead) addFingerprints(0, reader.position);
      releasePage(reader.page);
      reader.page++;
      reader.data = keys.pages[reader.page];
      reader.position = 0;
    }
    if (
      !isFingerprintedOnRead &&
      isFingerprinted &&
      isActualProbabilityShown(statistics.distinct, statistics.generated)
    ) {
      addFingerprints(0, reader.position);
      isFingerprintedOnRead = true;
    }
    const state = compiled.decode(reader);
    if (isFingerprintedOnRead) addFingerprint(state);
    return state;
  };
  const getPathIndexes = (index: number, expanded: number) => {
    const indexes = [index];
    let bit = finds.size;
    let zeros = expanded;
    let ones = finds.size - expanded;
    for (let last = index; last >= initialStates.distinct; last = zeros) {
      const found = last - initialStates.distinct;
      for (;;) {
        bit--;
        if (((finds.data[bit >> 5] >>> (bit & 31)) & 1) === 0) zeros--;
        else if (--ones === found) break;
      }
      indexes.push(zeros);
    }
    return indexes.reverse();
  };
  const isStateAt = (state: Plain[], index: number) => {
    const page = fingerprints.pages[Math.floor((2 * index) / FINGERPRINT_PAGE_SIZE)];
    const offset = (2 * index) & (FINGERPRINT_PAGE_SIZE - 1);
    fingerprintState(state);
    return (
      page[offset] === stateFingerprinter.words[0] &&
      page[offset + 1] === stateFingerprinter.words[1]
    );
  };
  const getPath = (indexes: number[], first?: Plain[]) => {
    if (!isFingerprintedOnRead) addFingerprints(0, reader.position);
    isFingerprintedOnRead = true;
    const depth = getDepth(indexes[0]);
    const findFirst = (
      states: (emit: (state: Plain[]) => void) => void,
      target: number,
      parent?: Plain[],
    ) => {
      program.level.value = depth + path.length;
      const found: Plain[][] = [];
      states((state) => {
        if (found.length > 0 || !isInModel(compiled, state, parent)) return;
        if (isStateAt(state, target)) found.push(state.slice());
      });
      return found[0];
    };
    const path: Plain[][] = [];
    path.push(first ?? findFirst(forEachInitial, indexes[0]));
    for (const target of indexes.slice(1)) {
      const parent = path[path.length - 1];
      path.push(findFirst((emit) => compiled.next(parent, emit), target, parent));
    }
    return path;
  };
  let liveWords: LiveWords | undefined;
  const livePlaces = Int32Array.from(atoms, (_atom, position) => {
    if (livePlan === undefined) return LIVE_STATE_WORD;
    const state = livePlan.stateAtoms.indexOf(position);
    if (state !== -1) return (isIndexExact ? LIVE_STATE_WORD : LIVE_SUCCESSOR_WORD) | state;
    const source = livePlan.sourceAtoms.indexOf(position);
    if (source !== -1) return LIVE_SOURCE_WORD | (source + MAXIMUM_SOURCE_BITS);
    const taken = livePlan.takenAtoms.indexOf(position);
    if (taken !== -1) return LIVE_SOURCE_WORD | taken;
    const shared = livePlan.sharedAtoms.indexOf(position);
    const step = livePlan.sharedAtoms.length + livePlan.stepAtoms.indexOf(position);
    return LIVE_STEP_WORD | (shared === -1 ? step : shared);
  });
  const isLiveBitSet = (words: LiveWords, position: number, index: number) => {
    const place = livePlaces[position] | 0;
    const kind = place & LIVE_WORD_KINDS;
    let word = words.source | 0;
    if (kind === LIVE_STEP_WORD) word = words.steps[index] | 0;
    else if (kind === LIVE_STATE_WORD) word = words.states.data[index] | 0;
    else if (kind === LIVE_SUCCESSOR_WORD) word = words.successorStates[index] | 0;
    return ((word >>> (place & 31)) & 1) === 1;
  };
  const readKeptState = (index: number) => {
    if (liveWords === undefined) throw DEOPT;
    return compiled.decode({
      data: keys.pages[findStatePage(liveWords.pageFirsts, 0, index)],
      position: liveWords.starts.data[index],
    });
  };
  const getSuccessorState = (position: number) => {
    if (liveWords === undefined) throw DEOPT;
    if (liveWords.successors === undefined) {
      const state = readKeptState(liveWords.expanded);
      const successors: Plain[][] = [];
      program.level.value = getDepth(liveWords.expanded) + 1;
      compiled.next(state, (successor) => {
        if (isInModel(compiled, successor, state)) successors.push(successor.slice());
      });
      successors.push(state);
      liveWords.successors = successors;
    }
    return liveWords.successors[position];
  };
  const isSameState = (left: Plain[] | number, right: Plain[] | number) => {
    if (typeof left !== "number" && typeof right !== "number") return isSame(left, right);
    if (typeof left !== "number" || typeof right !== "number") throw DEOPT;
    if (liveWords === undefined) throw DEOPT;
    const identities = liveWords.identities;
    return (
      identities[2 * left] === identities[2 * right] &&
      identities[2 * left + 1] === identities[2 * right + 1]
    );
  };
  const live =
    check.liveness &&
    createLiveGraph<Plain[] | number>(
      check.liveness,
      {
        holds: (position, state, next) => {
          if (typeof next === "number") {
            return liveWords !== undefined && isLiveBitSet(liveWords, position, next);
          }
          if (typeof state === "number") throw DEOPT;
          if (isTaken && state === expanding.state && takers[position].length > 0) {
            return enabled[position] === 1;
          }
          const binding = compiled.liveBindings[position];
          return compiled.liveAtoms[binding.template](state, next, binding.bound);
        },
        holdsStep:
          stepPositions.length > 0
            ? (state, next, results) => {
                if (typeof state !== "number" && typeof next !== "number") {
                  results.fill(UNDECIDED);
                  compiled.liveStep(state, next, results);
                }
              }
            : undefined,
        isShared: true,
        isLevelRead: false,
        isIndexExact,
        evaluated:
          livePlan !== undefined && isIndexExact
            ? { places: livePlaces, readState: readKeptState }
            : undefined,
        isSame: isIndexExact ? () => true : isSameState,
        setSource: () => {},
      },
      {
        getFingerprint: (successor) =>
          successor.index < 0
            ? pendingFingerprints[-2 - successor.index]
            : liveFingerprints.data[successor.index],
        getLevel: (index) => getDepth(index),
        readState: (index, state) => {
          if (typeof state !== "number") return state;
          return isIndexExact ? readKeptState(index) : getSuccessorState(state);
        },
        forEachActionSuccessors: (source, onSuccessors) => {
          const state = source.state;
          if (typeof state === "number") throw DEOPT;
          const successors: LiveSuccessor<Plain[] | number>[] = [];
          program.level.value = source.level + 1;
          compiled.next(state, (successor) => {
            if (!isInModel(compiled, successor, state)) return;
            hashState(compiled, isEncoded, successor, keys, keyHash);
            const found = findState(false);
            const innerIndex = found === -1 ? getPendingIndex(successor) : found;
            successors.push({ index: innerIndex, state: successor.slice() });
          });
          onSuccessors(successors);
        },
      },
      environment.runtime.version !== "1.7.4",
    );
  const holdsInitialPredicates = compiled.init ? check.holdsInitialPredicates : undefined;
  const valueReaders = holdsInitialPredicates
    ? program.variableTypes.map((type) => createStoredReader(type, program.plains))
    : [];
  const areChecksShared =
    progress === undefined &&
    pool !== undefined &&
    isEncoded &&
    compiled.invariants.length > 0 &&
    program.plains.recPoolList.length === 0;
  const initialProgram = areChecksShared ? createWorkerProgram() : undefined;
  const initialsStartedAt = initialProgram === undefined ? 0 : performance.now();
  const initialChecks =
    pool &&
    initialProgram &&
    createInitialChecks(pool, initialProgram, {
      keys,
      decode: compiled.decode,
      check: (state) => {
        if (!holdsInvariants(compiled, state)) throw STOP;
      },
      isLong: () => performance.now() - initialsStartedAt >= LEAST_MS_BEFORE_THREADS,
    });
  const visitInitialStates = () => {
    program.level.value = 1;
    let collectInitialAt = COLLECTION_STATES;
    try {
      forEachInitial((state) => {
        const values =
          holdsInitialPredicates && state.map((plain, index) => valueReaders[index](plain));
        if (values && !holdsInitialPredicates(values)) throw DEOPT;
        const distinct = statistics.distinct;
        statistics.generated++;
        const stateIndex = visit(state);
        const isNew = statistics.distinct > distinct;
        const isChecked = isNew ? initialChecks?.add() !== true : stateIndex === -1;
        if (isChecked && !holdsInvariants(compiled, state)) throw STOP;
        if (!isNew) return;
        statistics.depth = 1;
        live?.addInitialState(stateIndex, state);
        if (statistics.distinct >= collectInitialAt) {
          collectGarbage();
          collectInitialAt += COLLECTION_STATES;
        }
      });
      initialChecks?.finish();
      if (initialChecks?.isLoaded() === true) {
        workerProgram = initialProgram;
        collectGarbage();
      }
    } catch (error) {
      if (error === STOP) throw DEOPT;
      throw compiled.init && (error === DEOPT || isRetried(error)) ? INIT : error;
    }
    if (!isPathKept) {
      initialBytes.data = new Uint8Array(0);
      initialStarts.data = new Int32Array(0);
    }
    const counts = { generated: statistics.generated, distinct: statistics.distinct };
    check.reportInitialStates(
      counts,
      live && {
        branches: live.branches,
        getStateCounts: live.getStateCounts,
        findViolation: live.findViolation,
      },
    );
    return counts;
  };
  const restoreStates = (given: SearchProgress) => {
    const distinct = statistics.distinct;
    statistics.distinct = 0;
    forEachKeptState(given.states, (state, index) => {
      hashState(compiled, isEncoded, state, keys, keyHash);
      findState(true);
      if (index >= given.expanded) compiled.encode(state, keys);
    });
    if (statistics.distinct !== distinct) throw new PackedRowsFound(undefined, [], undefined);
    if (compiled.packedStates !== undefined) compiled.packedStates.escapes = 0;
    return given.initialStates;
  };
  const initialStates = progress === undefined ? visitInitialStates() : restoreStates(progress);
  const level = {
    depth: (progress?.level.depth ?? 1) | 0,
    end: (progress?.level.end ?? statistics.distinct) | 0,
  };
  const depthEnds: Words = {
    data: progress?.depthEnds.data ?? new Int32Array(1 << 10),
    size: (progress?.depthEnds.size ?? 0) | 0,
  };
  const getDepth = (index: number) => {
    const last = (depthEnds.size - 1) | 0;
    if (last >= 0 && index >= depthEnds.data[last]) return last + 2;
    let low = 0;
    let high = depthEnds.size;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (index >= depthEnds.data[middle]) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  const expansion = { successors: 0, newStates: 0 };
  const liveSuccessors: LiveSuccessor<Plain[] | number>[] = [];
  let isSuccessorSeen = false;
  const onSuccessor = (successor: Plain[], isUnchanged: boolean) => {
    if (isTakingSteps && !isUnchanged) {
      const takersOfStep = stepTakers[compiled.taken[0]];
      for (let position = 0; position < takersOfStep.length; position++) {
        const taker = takersOfStep[position];
        if (enabled[taker.position] === 0 && taker.changes(expanding.state, successor)) {
          enabled[taker.position] = 1;
        }
      }
    }
    expansion.successors++;
    const distinct = statistics.distinct;
    const index = visit(successor, expanding.state, isUnchanged);
    const isNew = statistics.distinct > distinct;
    if (isNew) {
      expansion.newStates++;
      statistics.depth = Math.max(statistics.depth, level.depth + 1);
    }
    isSuccessorSeen = !isNew && index !== -1;
    const isStepChecked = holdsActionProperties !== undefined && !(isUnchanged && isStutterHeld);
    const isViolated =
      (!isSuccessorSeen && !holdsInvariants(compiled, successor, expanding.state)) ||
      (isStepChecked && holdsActionProperties?.(successor) === false);
    if (isUnchanged) isStutterHeld = true;
    if (live && index !== -1) liveSuccessors.push({ index, state: successor.slice() });
    if (isViolated) stopOnViolation(successor, distinct);
  };
  const isPackable =
    check.view === undefined &&
    !isTakingSteps &&
    live === undefined &&
    compiled.actionConstraints.length === 0 &&
    compiled.actionProperties === undefined;
  if (!isPackable) console.error('NOROWS unpackable');
  const canExpandWords = isPackable && (isEncoded || compiled.packedStates !== undefined);
  const useFastSuccessor =
    canExpandWords && (compiled.constraints.length === 0 || compiled.packedStates !== undefined);
  const invariantCount = compiled.invariants.length;
  const firstInvariant = invariantCount === 1 ? compiled.invariants[0] : undefined;
  const addSuccessor = (successor: Plain[], low: number, high: number, isChecked: boolean) => {
    let distinct: number;
    if ((low | high) === 0) {
      if (table.zeroIndex !== -1) return;
      distinct = statistics.distinct;
      table.zeroIndex = distinct;
      if (++statistics.distinct > table.capacity) growTable(table);
    } else {
      const hashes = table.hashes;
      const mask = table.mask;
      const wrap = (mask << 1) | 1;
      for (
        let base = (low & mask) << 1, step = 2;
        ;
        base = getNextSlot(base, step, wrap), step = (step + 2) | 0
      ) {
        const storedLow = hashes[base];
        const storedHigh = hashes[base + 1];
        if (storedLow === low && storedHigh === high) return;
        if ((storedLow | storedHigh) === 0) {
          distinct = statistics.distinct;
          hashes[base] = low;
          hashes[base + 1] = high;
          if (++statistics.distinct > table.capacity) growTable(table);
          break;
        }
      }
    }
    expansion.newStates++;
    if (level.depth + 1 > statistics.depth) statistics.depth = level.depth + 1;
    compiled.encode(successor, keys);
    ahead?.addStart();
    const isOk =
      isChecked || invariantCount === 0
        ? true
        : firstInvariant !== undefined
          ? firstInvariant(successor, expanding.state)
          : holdsInvariants(compiled, successor, expanding.state);
    if (!isOk) stopOnViolation(successor, distinct);
  };
  const fastOnSuccessor = (successor: Plain[], isUnchanged: boolean) => {
    expansion.successors++;
    if (isUnchanged) return;
    compiled.hash(successor, keys, keyHash);
    addSuccessor(successor, keyHash[0], keyHash[1], false);
  };
  const holdInAll = invariantCount === 0 ? undefined : compiled.holdInAll;
  let batchHashes = new Int32Array(128);
  let batchPlaces = new Int32Array(64);
  const fastOnSuccessors: EmitStates = (states, unchanged, count) => {
    if (count < LEAST_LOOKED_UP_STATES) {
      for (let index = 0; index < count; index = (index + 1) | 0) {
        fastOnSuccessor(states[index], unchanged[index] !== 0);
      }
      return;
    }
    if (batchPlaces.length < count) {
      batchHashes = new Int32Array(2 * count);
      batchPlaces = new Int32Array(count);
    }
    const hashes = batchHashes;
    const places = batchPlaces;
    let size = 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      if (unchanged[index] !== 0) continue;
      compiled.hash(states[index], keys, keyHash);
      hashes[size << 1] = keyHash[0];
      hashes[(size << 1) | 1] = keyHash[1];
      places[size] = index;
      size = (size + 1) | 0;
    }
    const kept = keepUnknown(table, hashes, places, size) | 0;
    const isChecked =
      kept > 0 && holdInAll !== undefined && holdInAll(states, places, kept, expanding.state);
    const before = expansion.successors;
    for (let place = 0; place < kept; place = (place + 1) | 0) {
      const index = places[place] | 0;
      expansion.successors = before + index + 1;
      addSuccessor(states[index], hashes[place << 1], hashes[(place << 1) | 1], isChecked);
    }
    expansion.successors = before + count;
  };
  const fastEmitCtx =
    useFastSuccessor &&
    (compiled.createFastNext !== undefined ||
      compiled.createFastEmit !== undefined ||
      compiled.createWordNext !== undefined)
      ? {
          table,
          keys,
          statistics,
          expansion,
          level,
          expanding,
          stopOnViolation,
          growTable,
        }
      : undefined;
  const wordExpander = fastEmitCtx && compiled.createWordNext?.(fastEmitCtx);
  if (useFastSuccessor && compiled.constraints.length > 0 && wordExpander === undefined) {
    throw DEOPT;
  }
  const fastNext =
    wordExpander === undefined && fastEmitCtx !== undefined && compiled.createFastNext !== undefined
      ? compiled.createFastNext(fastEmitCtx)
      : undefined;
  const stepEmit = useFastSuccessor
    ? fastNext === undefined && fastEmitCtx !== undefined && compiled.createFastEmit !== undefined
      ? compiled.createFastEmit(fastEmitCtx)
      : fastOnSuccessor
    : onSuccessor;
  const holdPropertiesInAll = compiled.holdPropertiesInAll;
  let stepPlaces = new Int32Array(64);
  const arePropertiesHeld = (states: Plain[][], unchanged: Int32Array, count: number) => {
    if (holdPropertiesInAll === undefined) return false;
    if (stepPlaces.length < count) stepPlaces = new Int32Array(count);
    let size = 0;
    let isStutterListed = isStutterHeld;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      if (unchanged[index] !== 0) {
        if (isStutterListed) continue;
        isStutterListed = true;
      }
      stepPlaces[size] = index;
      size = (size + 1) | 0;
    }
    try {
      return holdPropertiesInAll(states, stepPlaces, size, expanding.state);
    } catch {
      // HACK: the search tests these steps one at a time next, which raises the error in order
      return false;
    }
  };
  const onSuccessors: EmitStates = (states, unchanged, count, taken) => {
    const holdsProperties = holdsActionProperties;
    if (arePropertiesHeld(states, unchanged, count)) holdsActionProperties = undefined;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      compiled.taken[0] = taken[index] | 0;
      onSuccessor(states[index], unchanged[index] !== 0);
    }
    holdsActionProperties = holdsProperties;
  };
  const getStepEmitAll = () => {
    if (stepEmit === fastOnSuccessor) return fastOnSuccessors;
    return stepEmit === onSuccessor && holdPropertiesInAll !== undefined ? onSuccessors : undefined;
  };
  const stepEmitAll = getStepEmitAll();
  const isPlainState = (plain: Plain[], values: Value[]) =>
    values.every((value, variable) =>
      isSame(
        packRecords(
          program.variableTypes[variable],
          program.plains,
          toPlain(value, program.variableTypes[variable], program.plains),
        ),
        plain[variable],
      ),
    );
  const getTypedPath = (path: Plain[][]): TypedPath => ({
    length: path.length,
    isPathState: (position, values) => isPlainState(path[position], values),
  });
  let isWaitingForDistance = false;
  const finishThreads = (threads: TypedWorkers, merged: number) => {
    isWaitingForDistance =
      check.isFingerprintDistanceTaken &&
      live === undefined &&
      merged === statistics.distinct &&
      merged >= LEAST_SHARED_FINGERPRINTS &&
      isActualProbabilityShown(merged, statistics.generated);
    if (!isWaitingForDistance) threads.stop();
  };
  const addLastFingerprints = () => {
    for (let page = reader.page; page < keys.pages.length; page++) {
      const start = page === reader.page && isFingerprintedOnRead ? reader.position : 0;
      reader.data = keys.pages[page];
      addFingerprints(start, keys.ends[page] ?? keys.size);
    }
    reader.page = keys.pages.length;
  };
  const getResult = (
    queued: number,
    paths: Pick<TypedResult, "deadlock" | "violation" | "lasso">,
  ): TypedResult => ({
    generatedStates: statistics.generated,
    distinctStates: statistics.distinct,
    queuedStates: queued,
    depth: statistics.depth,
    initialStates,
    outDegrees,
    graphStates: live?.getStateCounts().reduce((sum, count) => sum + count, 0) ?? 0,
    ...paths,
    findFingerprintDistance: (threads) => {
      if (!isWaitingForDistance) return undefined;
      addLastFingerprints();
      const isMerging = threads.count >= MINIMUM_MERGING_WORKERS;
      const shared = divideFingerprints(fingerprints, threads.count + (isMerging ? 0 : 1));
      return joinRanges(threads.searchFingerprints(shared, !isMerging));
    },
    forEachFingerprintRun: (innerVisit) => {
      addLastFingerprints();
      freeArray(table.hashes);
      visitRuns(fingerprints, innerVisit);
    },
  });
  const readLiveWords = (plan: LivePlan): LiveWords => {
    const evaluator = createLiveEvaluator(compiled, plan);
    const words: LiveWords = {
      states: { data: new Int32Array(1 << 12), size: 0 },
      steps: new Int32Array(1 << 12),
      successorStates: new Int32Array(isIndexExact ? 0 : 1 << 12),
      identities: new Int32Array(isIndexExact ? 0 : 1 << 13),
      successors: undefined,
      expanded: -1,
      source: 0,
      pageFirsts: [0],
      starts: { data: new Int32Array(1 << 12), size: 0 },
    };
    const cursor = { data: keys.pages[0], position: 0 };
    for (let index = 0, page = 0; index < statistics.distinct; index++) {
      if (cursor.position === keys.ends[page]) {
        page++;
        cursor.data = keys.pages[page];
        cursor.position = 0;
        addPageFirst(words.pageFirsts, page, index);
      }
      pushWord(words.starts, cursor.position);
      pushWord(words.states, evaluator.getStateBits(compiled.decode(cursor)));
    }
    return words;
  };
  const findSentState = (records: Int32Array, record: number) => {
    if (records[record] === MERGED_LENGTH) return records[record + 1] | 0;
    keyHash[0] = records[record + 1];
    keyHash[1] = records[record + 2];
    const target = findState(false);
    if (target === -1) throw DEOPT;
    return target;
  };
  const addLiveState = (
    words: LiveWords,
    graph: NonNullable<typeof live>,
    index: number,
    records: Int32Array,
    start: number,
    count: number,
  ) => {
    if (words.steps.length < statistics.distinct) {
      words.steps = new Int32Array(2 * Math.max(words.steps.length, statistics.distinct));
    }
    const steps = words.steps;
    words.source = records[start + 4];
    steps[index] = records[start + 5];
    liveSuccessors.length = 0;
    for (let step = 0, record = start + LIVE_HEAD_WORDS; step < count; step++) {
      const isUnchanged = records[record] === UNCHANGED_LENGTH;
      let target = index;
      if (!isUnchanged) {
        target = findSentState(records, record);
        steps[target] = records[record + 3];
      }
      liveSuccessors.push({ index: target, state: target });
      record += LIVE_STEP_WORDS;
    }
    if (graph.addState(index, index, liveSuccessors)) throw DEOPT;
  };
  const setSuccessorWords = (
    words: LiveWords,
    position: number,
    step: number,
    state: number,
    first: number,
    second: number,
  ) => {
    words.steps[position] = step;
    words.successorStates[position] = state;
    words.identities[2 * position] = first;
    words.identities[2 * position + 1] = second;
  };
  const addSharedLiveState = (
    words: LiveWords,
    graph: NonNullable<typeof live>,
    index: number,
    records: Int32Array,
    start: number,
    count: number,
  ) => {
    if (words.steps.length <= count) {
      words.steps = new Int32Array(2 * count);
      words.successorStates = new Int32Array(2 * count);
      words.identities = new Int32Array(4 * count);
    }
    words.source = records[start + 4];
    words.expanded = index;
    words.successors = undefined;
    const ownStep = records[start + 5];
    const ownState = words.states.data[index];
    const ownFirst = records[start + LIVE_HEAD_WORDS];
    const ownSecond = records[start + LIVE_HEAD_WORDS + 1];
    setSuccessorWords(words, count, ownStep, ownState, ownFirst, ownSecond);
    liveSuccessors.length = 0;
    let record = start + LIVE_HEAD_WORDS + IDENTITY_WORDS;
    for (let step = 0; step < count; step++) {
      let target = index;
      if (records[record] === UNCHANGED_LENGTH) {
        setSuccessorWords(words, step, ownStep, ownState, ownFirst, ownSecond);
      } else {
        target = findSentState(records, record);
        setSuccessorWords(
          words,
          step,
          records[record + 3],
          records[record + 4],
          records[record + LIVE_STEP_WORDS],
          records[record + LIVE_STEP_WORDS + 1],
        );
      }
      liveSuccessors.push({ index: target, state: step });
      record += LIVE_STEP_WORDS + IDENTITY_WORDS;
    }
    if (graph.addState(index, count, liveSuccessors)) throw DEOPT;
  };
  const evaluated: EvaluatedState = {
    index: 0,
    source: 0,
    targets: new Int32Array(64),
    steps: new Int32Array(64),
    successors: 0,
  };
  const addEvaluatedState = (
    words: LiveWords,
    graph: NonNullable<typeof live>,
    index: number,
    records: Int32Array,
    start: number,
    count: number,
  ) => {
    if (graph.addEvaluatedState === undefined) {
      addLiveState(words, graph, index, records, start, count);
      return;
    }
    if (evaluated.targets.length <= count) {
      evaluated.targets = new Int32Array(2 * count);
      evaluated.steps = new Int32Array(2 * count);
    }
    const targets = evaluated.targets;
    const steps = evaluated.steps;
    const ownSteps = records[start + 5] | 0;
    targets[count] = index;
    steps[count] = ownSteps;
    let record = (start + LIVE_HEAD_WORDS) | 0;
    for (let step = 0; step < count; step = (step + 1) | 0) {
      const isUnchanged = records[record] === UNCHANGED_LENGTH;
      targets[step] = isUnchanged ? index : findSentState(records, record);
      steps[step] = isUnchanged ? ownSteps : records[record + 3] | 0;
      record = (record + LIVE_STEP_WORDS) | 0;
    }
    evaluated.index = index;
    evaluated.source = records[start + 4] | 0;
    evaluated.successors = count;
    if (graph.addEvaluatedState(evaluated, words.states.data, liveFingerprints.data)) throw DEOPT;
  };
  const addWorkerState = isIndexExact ? addEvaluatedState : addSharedLiveState;
  const startedAt = progress?.startedAt ?? (workers === undefined ? 0 : performance.now());
  let stateMs = 0;
  let isHandoffRetried = false;
  let earliestHandoff = 0;
  let mergeAt = -1;
  const periodic: { lasso: Lasso | undefined } = { lasso: undefined };
  const getRecordCount = () =>
    program.plains.recPoolList.reduce((count, recPool) => count + recPool.count, 0);
  let sentRules = 0;
  const sendRecords = (active: TypedWorkers) => {
    const recPools = program.plains.recPoolList.map((recPool) => recPool.getWorkerData());
    const fasterRules = compiled.rules?.fasterRules.slice(sentRules) ?? [];
    sentRules += fasterRules.length;
    if (recPools.length + fasterRules.length > 0) active.loadRecords(recPools, fasterRules);
    return recPools;
  };
  const shareFasterRules = (active: TypedWorkers) => {
    const fasterRules = compiled.rules?.fasterRules;
    if (fasterRules === undefined) return;
    if (fasterRules.length > sentRules) sendRecords(active);
    const received = active.takeFasterRules();
    fasterRules.push(...received);
    if (active.count === 1) sentRules += received.length;
  };
  const createAhead = (
    first: number,
    active: TypedWorkers,
    mainExpander: ChunkExpander | undefined,
    createWaitExpander: () => ChunkExpander,
  ) => {
    const room = Math.max(1 << 12, Math.ceil(1.25 * (statistics.distinct - first)));
    const starts: Words = { data: new Int32Array(room), size: 0 };
    const pageFirsts: number[] = [];
    addPageFirst(pageFirsts, reader.page, 0);
    const unread = { page: reader.page, data: reader.data, position: reader.position };
    const chunks = new Map<number, number>();
    const freeChunks: TypedChunkResult[] = [];
    let slots = 0;
    let summaries = new Int32Array(SUMMARY_WORDS * CHUNK_STATES);
    const claims = createStateClaims();
    const words = liveWords;
    const identityWords = isIndexExact ? 0 : IDENTITY_WORDS;
    const headWords = words === undefined ? 4 : LIVE_HEAD_WORDS + identityWords;
    const stepWords = words === undefined ? 3 : LIVE_STEP_WORDS + identityWords;
    const lead = isImaged ? 1 : FINGERPRINT_LEAD;
    const parties = isMainExpanding ? active.count + 1 : active.count;
    const maximumPending = isMainExpanding ? SECOND_THREAD_PENDING_CHUNKS : MAXIMUM_PENDING_CHUNKS;
    let unmergedLimit = MAXIMUM_UNMERGED_CHUNKS;
    let recordCount = getRecordCount();
    let base = first;
    let dispatched = first;
    let ownShare = 1;
    let ownFirst = -1;
    let ownStartedAt = 0;
    let waits = 0;
    let waitedMs = 0;
    let waitExpander: ChunkExpander | undefined;
    const addStart = () => {
      addPageFirst(pageFirsts, keys.pages.length - 1, base + starts.size);
      pushWord(starts, keys.start);
    };
    const readStarts = () => {
      while (base + starts.size < statistics.distinct) {
        if (unread.position === keys.ends[unread.page]) {
          unread.page++;
          unread.data = keys.pages[unread.page];
          unread.position = 0;
          addPageFirst(pageFirsts, unread.page, base + starts.size);
        }
        pushWord(starts, unread.position);
        if (compiled.stateBytes === undefined) compiled.decode(unread);
        else unread.position += compiled.stateBytes;
      }
    };
    const moveReader = (merged: number) => {
      const isQueueEmpty = merged >= statistics.distinct;
      const page = isQueueEmpty
        ? keys.pages.length - 1
        : findStatePage(pageFirsts, reader.page, merged);
      const position = isQueueEmpty ? keys.size : starts.data[merged - base];
      const isDue =
        page > reader.page ||
        isActualProbabilityShown(statistics.distinct * lead, statistics.generated * lead);
      const isFingerprintedNow = isFingerprinted && !isFingerprintedOnRead && isDue;
      while (reader.page < page) {
        if (isFingerprintedNow) addFingerprints(0, keys.ends[reader.page]);
        releasePage(reader.page);
        reader.page++;
        reader.data = keys.pages[reader.page];
      }
      if (isFingerprintedNow) {
        addFingerprints(0, position);
        isFingerprintedOnRead = true;
      }
      reader.position = position;
      if (merged - base <= starts.size >> 1) return;
      starts.data.copyWithin(0, merged - base, starts.size);
      starts.size -= merged - base;
      base = merged;
    };
    const getLevelEnd = () => (dispatched < level.end ? level.end : statistics.distinct);
    const getStatesIn = (milliseconds: number) =>
      Math.min(CHUNK_STATES, Math.ceil(milliseconds / Math.max(stateMs, 1e-4)));
    const chunkStates = () =>
      isMainExpanding
        ? Math.max(MINIMUM_CHUNK_STATES, getStatesIn(SECOND_THREAD_CHUNK_MS))
        : CHUNK_STATES;
    const takeChunk = (size: number, isPartial: boolean): TypedChunk | undefined => {
      if (dispatched >= statistics.distinct || chunks.size >= unmergedLimit) {
        return undefined;
      }
      const levelEnd = getLevelEnd();
      const chunkPage = findStatePage(pageFirsts, reader.page, dispatched);
      const pageEnd = pageFirsts[chunkPage + 1] ?? statistics.distinct;
      const end = Math.min(levelEnd, dispatched + size, pageEnd);
      if (!isPartial && end - dispatched < size && end === statistics.distinct) return undefined;
      const byteStart = starts.data[dispatched - base];
      const byteEnd =
        end < pageEnd
          ? starts.data[end - base]
          : chunkPage === keys.pages.length - 1
            ? keys.size
            : keys.ends[chunkPage];
      const byteLength = byteEnd - byteStart;
      const buffers = freeChunks.pop();
      let inputBytes = buffers?.inputBytes;
      if (inputBytes === undefined || inputBytes.length < byteLength) {
        let capacity = 1 << 14;
        while (capacity < byteLength) capacity *= 2;
        inputBytes = new Uint8Array(new SharedArrayBuffer(capacity));
      }
      inputBytes.set(keys.pages[chunkPage].subarray(byteStart, byteEnd));
      const chunk: TypedChunk = {
        kind: "chunk",
        first: dispatched,
        count: end - dispatched,
        depth: dispatched < level.end ? level.depth : level.depth + 1,
        isFingerprinted: isFingerprintedOnRead,
        slot: buffers?.slot ?? slots++,
        bytes: inputBytes,
        coordHashes: table.sharedHashes,
        coordMask: table.mask,
        claims,
        recycledRecords: buffers?.records,
        recycledBytes: buffers?.bytes,
      };
      chunks.set(dispatched, end);
      dispatched = end;
      return chunk;
    };
    const getIdlestWorker = () => {
      let worker = 0;
      for (let other = 1; other < active.count; other++) {
        if (active.getPending(other) < active.getPending(worker)) worker = other;
      }
      return worker;
    };
    const packedStates = compiled.packedStates;
    const sentValues = new Int32Array(active.count + 1);
    const addHashedValues = (thread: number, chunk: TypedChunk) => {
      const values = packedStates?.values.list;
      if (values === undefined || values.length === sentValues[thread]) return;
      chunk.hashedValues = values.slice(sentValues[thread]);
      sentValues[thread] = values.length;
    };
    const sendChunk = (worker: number, chunk: TypedChunk) => {
      addHashedValues(worker, chunk);
      shareFasterRules(active);
      active.send(worker, chunk);
    };
    const expandOwnChunk = (expander: ChunkExpander, chunk: TypedChunk) => {
      addHashedValues(active.count, chunk);
      active.keep(expander.expand(chunk));
    };
    const createdAt = performance.now();
    const getPendingLimit = () => {
      const isGrowing =
        !isMainExpanding &&
        table.mask >= FIRST_UNCACHED_MASK &&
        table.capacity - statistics.distinct < NEAR_GROWTH_STATES;
      if (!isGrowing) return maximumPending;
      const workerMs = (performance.now() - createdAt) * active.count;
      const chunkMs = (CHUNK_STATES * workerMs) / Math.max(1, dispatched - first);
      const growthMs = table.capacity * GROWTH_STATE_MS;
      return maximumPending + Math.min(MAXIMUM_GROWTH_CHUNKS, Math.ceil(growthMs / chunkMs));
    };
    const dispatch = (isPartial: boolean) => {
      const limit = getPendingLimit();
      unmergedLimit = Math.max(unmergedLimit, 2 * limit * active.count);
      for (;;) {
        const worker = getIdlestWorker();
        if (active.getPending(worker) >= limit) return;
        const chunk = takeChunk(isPartial ? getPartSize() : chunkStates(), isPartial);
        if (chunk === undefined) return;
        sendChunk(worker, chunk);
      }
    };
    const getPartSize = () =>
      Math.min(chunkStates(), Math.ceil((getLevelEnd() - dispatched) / parties));
    const expandWhileWaiting = () => {
      dispatch(false);
      const chunk = mainExpander && takeChunk(getPartSize(), true);
      if (mainExpander === undefined || chunk === undefined) return false;
      const expandedAt = performance.now();
      expandOwnChunk(mainExpander, chunk);
      stateMs = (stateMs + (performance.now() - expandedAt) / chunk.count) / 2;
      return true;
    };
    let collectAt = (GROWTH_BEFORE_COLLECTION / 2) * statistics.distinct;
    let collectAfter = first + COLLECTION_STATES;
    const finishChunk = (result: TypedChunkResult, chunkEnd: number) => {
      freeChunks.push(result);
      if (statistics.distinct >= collectAt || chunkEnd >= collectAfter) {
        collectGarbage();
        collectAt = GROWTH_BEFORE_COLLECTION * statistics.distinct;
        collectAfter = chunkEnd + COLLECTION_STATES;
      }
      unread.page = keys.pages.length - 1;
      unread.data = keys.pages[unread.page];
      unread.position = keys.size;
      moveReader(chunkEnd);
    };
    const addStates = (result: TypedChunkResult, merged: number, source: Int32Array) => {
      const count = result.count;
      if (merged === level.end) {
        pushWord(depthEnds, level.end);
        level.depth++;
        level.end = statistics.distinct;
      }
      if (summaries.length < SUMMARY_WORDS * count) {
        summaries = new Int32Array(SUMMARY_WORDS * count);
      }
      let distinct = statistics.distinct;
      statistics.distinct = mergeStates(
        result.records,
        count,
        source,
        table,
        keys,
        starts,
        pageFirsts,
        distinct,
        summaries,
      );
      if (statistics.distinct > distinct && level.depth >= statistics.depth) {
        statistics.depth = level.depth + 1;
      }
      let generated = statistics.generated;
      for (let index = 0; index < count; index++) {
        const summary = index << 2;
        const newStates = summaries[summary] | 0;
        distinct += newStates;
        generated += summaries[summary + 1];
        outDegrees[newStates < OUT_DEGREE_BUCKETS ? newStates : OUT_DEGREE_BUCKETS - 1]++;
        if (isPathKept) pushFinds(finds, newStates);
        if (result.isFingerprinted) {
          addFingerprintWords(summaries[summary + 2], summaries[summary + 3]);
        }
        if (((merged + index) & 63) === 63) {
          check.reportProgress?.(
            generated,
            distinct,
            Math.max(distinct - merged - index - 2, 0),
            statistics.depth,
          );
        }
      }
      statistics.generated = generated;
    };
    const mergeChunk = (merged: number, onWait: () => boolean) => {
      const result = active.receive(merged, onWait);
      const isRestExpanded = result.isRecordMissing && isMainExpanding && live === undefined;
      if (result.isFailed && !isRestExpanded) {
        isHandoffRetried = result.isRecordMissing && (livePlan === undefined || isPageKept);
        return merged;
      }
      chunks.delete(merged);
      const chunkEnd = merged + result.count;
      if (packedStates !== undefined) {
        packedStates.escapes += result.escapes ?? 0;
        for (const value of result.hashedValues ?? []) packedStates.values.add(value);
      }
      const records = result.records;
      const bytes = result.bytes;
      const srcWords = new Int32Array(bytes.buffer);
      let hashes = table.hashes;
      let mask = table.mask;
      let mask2 = (mask << 1) | 1;
      const merging = { data: result.inputBytes, position: 0 };
      if (mask >= FIRST_UNCACHED_MASK) {
        table.touched = touchSlots(records, result.count, headWords, stepWords, hashes, mask);
      }
      if (live === undefined && result.isFingerprinted === isFingerprintedOnRead) {
        addStates(result, merged, srcWords);
        finishChunk(result, chunkEnd);
        return chunkEnd;
      }
      let record = 0;
      let byte = 0;
      for (let index = merged; index < chunkEnd; index++) {
        if (index === level.end) {
          pushWord(depthEnds, level.end);
          level.depth++;
          level.end = statistics.distinct;
        }
        if (result.isFingerprinted) addFingerprintWords(records[record], records[record + 1]);
        else if (isFingerprintedOnRead) addFingerprint(compiled.decode(merging));
        statistics.generated += records[record + 2];
        const sentStates = records[record + 3];
        const head = record;
        record += headWords;
        let newStates = 0;
        for (let sent = 0; sent < sentStates; sent++) {
          const length = records[record] | 0;
          const low = records[record + 1] | 0;
          const high = records[record + 2] | 0;
          const step = record;
          record += stepWords;
          if (words !== undefined && length <= 0) continue;
          let isNew = false;
          let target = statistics.distinct;
          if ((low | high) === 0) {
            if (table.zeroIndex !== -1) target = table.zeroIndex;
            else {
              table.zeroIndex = statistics.distinct;
              if (++statistics.distinct > table.capacity) {
                growTable(table);
                hashes = table.hashes;
                mask = table.mask;
                mask2 = (mask << 1) | 1;
              }
              isNew = true;
            }
          } else {
            for (
              let slotBase = (low & mask) << 1, stride = 2;
              ;
              slotBase = getNextSlot(slotBase, stride, mask2), stride = (stride + 2) | 0
            ) {
              const storedLow = hashes[slotBase] | 0;
              const storedHigh = hashes[slotBase + 1] | 0;
              if (storedLow === low && storedHigh === high) {
                if (table.indices) target = table.indices[slotBase >> 1];
                break;
              }
              if ((storedLow | storedHigh) === 0) {
                hashes[slotBase] = low;
                hashes[slotBase + 1] = high;
                if (table.indices) table.indices[slotBase >> 1] = statistics.distinct;
                if (++statistics.distinct > table.capacity) {
                  growTable(table);
                  hashes = table.hashes;
                  mask = table.mask;
                  mask2 = (mask << 1) | 1;
                }
                isNew = true;
                break;
              }
            }
          }
          if (isNew) {
            keys.start = keys.size;
            const most = Math.max(length, RESERVED_BYTES);
            if (keys.size + most > keys.data.length) addPage(keys, most);
            const dstWords = keys.words;
            const wDst = keys.size >> 2;
            const wSrc = byte >> 2;
            const wLen = length >> 2;
            for (let offset = 0; offset < wLen; offset++) {
              dstWords[wDst + offset] = srcWords[wSrc + offset];
            }
            addPageFirst(pageFirsts, keys.pages.length - 1, base + starts.size);
            pushWord(starts, keys.size);
            if (words !== undefined) {
              addPageFirst(words.pageFirsts, keys.pages.length - 1, words.starts.size);
              pushWord(words.starts, keys.size);
              pushWord(words.states, records[step + 4]);
              pushWord(liveFingerprints, records[step + 5]);
            }
            if (pendingIndexes.size > 0) {
              keyHash[0] = low;
              keyHash[1] = high;
              const pending = pendingIndexes.get(getKeyHash());
              if (pending !== undefined) live?.storeState(pending, statistics.distinct - 1);
            }
            keys.size += length;
            newStates++;
            if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
          }
          byte += length;
          if (words !== undefined) {
            records[step] = MERGED_LENGTH;
            records[step + 1] = target;
          }
        }
        if (live && words !== undefined) {
          addWorkerState(words, live, index, records, head, sentStates);
        }
        outDegrees[newStates < OUT_DEGREE_BUCKETS ? newStates : OUT_DEGREE_BUCKETS - 1]++;
        if (isPathKept) pushFinds(finds, newStates);
      }
      finishChunk(result, chunkEnd);
      periodic.lasso = check.reportProgress?.(
        statistics.generated,
        statistics.distinct,
        Math.max(statistics.distinct - chunkEnd - 1, 0),
        statistics.depth,
      );
      return chunkEnd;
    };
    const mergeAll = () => {
      let merged = first;
      readStarts();
      moveReader(merged);
      while (merged < statistics.distinct) {
        dispatch(merged === dispatched);
        if (!chunks.has(merged)) break;
        const chunkEnd = mergeChunk(merged, expandWhileWaiting);
        if (chunkEnd === merged) break;
        merged = chunkEnd;
        if (periodic.lasso !== undefined) break;
        if (isPackingDue(merged)) {
          moveReader(merged);
          packStates(merged);
        }
      }
      finishThreads(active, merged);
      return merged;
    };
    const dispatchAhead = (merged: number) => {
      if (chunks.size > 0 && active.getPending(getIdlestWorker()) === 0) {
        ownShare = Math.max(ownShare * 0.9, MINIMUM_OWN_SHARE);
      }
      for (;;) {
        const worker = getIdlestWorker();
        if (active.getPending(worker) >= maximumPending) return;
        const levelEnd = getLevelEnd();
        const left = levelEnd - dispatched;
        const waiting = statistics.distinct - merged;
        const share = Math.floor(waiting / (maximumPending * (active.count + ownShare)));
        const minimum = Math.max(MINIMUM_CHUNK_STATES, getStatesIn(MINIMUM_CHUNK_MS));
        const part = Math.min(chunkStates(), Math.max(share, minimum), left);
        if (part < minimum) {
          if (levelEnd === statistics.distinct) return;
          dispatched = levelEnd;
          continue;
        }
        dispatched += Math.min(left - part, Math.ceil((part * ownShare) / active.count));
        const chunk = takeChunk(part, true);
        if (chunk === undefined) return;
        sendChunk(worker, chunk);
      }
    };
    const mergeAhead = (from: number) => {
      let merged = from;
      const helpWhileWaiting = () => {
        waits++;
        dispatchAhead(merged);
        if (waitExpander === undefined) return false;
        const chunk = takeChunk(
          Math.max(MINIMUM_CHUNK_STATES, getStatesIn(WAITING_CHUNK_MS)),
          true,
        );
        if (chunk === undefined) return false;
        expandOwnChunk(waitExpander, chunk);
        return true;
      };
      readStarts();
      if (merged > ownFirst && ownFirst !== -1) {
        stateMs = (stateMs + (performance.now() - ownStartedAt) / (merged - ownFirst)) / 2;
      }
      while (merged < statistics.distinct) {
        if (getRecordCount() !== recordCount) {
          recordCount = getRecordCount();
          const recPools = sendRecords(active);
          waitExpander?.loadRecords(structuredClone(recPools));
        }
        dispatched = Math.max(dispatched, merged);
        moveReader(merged);
        dispatchAhead(merged);
        if (!chunks.has(merged)) {
          const [next] = chunks.keys();
          ownFirst = merged;
          ownStartedAt = performance.now();
          mergeAt = next ?? merged + Math.max(MINIMUM_CHUNK_STATES, getStatesIn(MINIMUM_CHUNK_MS));
          return merged;
        }
        waits = 0;
        const waitedFrom = performance.now();
        const chunkEnd = mergeChunk(merged, helpWhileWaiting);
        if (waits > 0 && waitExpander === undefined) {
          waitedMs += performance.now() - waitedFrom;
          if (waitedMs > WAITING_EXPANDER_MS) waitExpander = createWaitExpander();
        }
        if (chunks.has(merged)) break;
        merged = chunkEnd;
        if (waits > 0) ownShare = Math.min(ownShare * 1.1, MAXIMUM_OWN_SHARE);
      }
      finishThreads(active, merged);
      mergeAt = -1;
      return merged;
    };
    return { addStart, mergeAll, mergeAhead };
  };
  const finishAhead = (merged: number) => {
    if (isHandoffRetried) {
      pool = workers;
      workerProgram = undefined;
      earliestHandoff = 2 * merged;
    }
    if (mergeAt === -1) ahead = undefined;
    return merged - 1;
  };
  const skipMerged = (index: number) =>
    ahead === undefined ? index : finishAhead(ahead.mergeAhead(index + 1));
  const expandInWorkers = (index: number, active: TypedWorkers) => {
    const waiting = statistics.distinct - index - 1;
    const elapsed = performance.now() - startedAt;
    const secondHandoff = elapsed < LONG_SEARCH_MS ? SECOND_THREAD_HANDOFF : LONG_SEARCH_HANDOFF;
    const handoff = isMainExpanding ? secondHandoff : WORKER_HANDOFF_CHUNK * active.count;
    stateMs = elapsed / (index + 1);
    const isWorthwhile =
      waiting >= handoff || (isMainExpanding && waiting * stateMs >= SECOND_THREAD_HANDOFF_MS);
    if (index < earliestHandoff || !isWorthwhile) return index;
    const isSharingRows = isMainExpanding && compiled.packedStates !== undefined;
    if (isSharingRows && (index < SHARED_ROWS_HANDOFF || stateMs < SHARED_ROW_MS)) return index;
    if (workerProgram === undefined) {
      if (elapsed < LEAST_MS_BEFORE_THREADS) return index;
      workerProgram = createWorkerProgram();
      collectGarbage();
      active.load(workerProgram);
      sentRules = 0;
      if (active.count >= MINIMUM_PREPARED_WORKERS) {
        compiled.prepareRules?.((statistics.distinct / (index + 1)) ** GROWTH_STEPS);
      }
      return index;
    }
    if (!active.isReady()) return index;
    if (isMainExpanding && live && waiting * stateMs < LIVE_HANDOFF_MS) return index;
    const recPools = sendRecords(active);
    const loadedProgram = workerProgram;
    const createWaitExpander = () => {
      sendRecords(active);
      const ownProgram = structuredClone(loadedProgram);
      if (ownProgram.rules !== undefined && compiled.rules !== undefined) {
        ownProgram.rules.fasterRules = compiled.rules.fasterRules;
      }
      const expander = createChunkExpander(ownProgram, check.engine?.replaceSearch);
      expander.loadRecords(
        structuredClone(program.plains.recPoolList.map((recPool) => recPool.getWorkerData())),
      );
      return expander;
    };
    const mainExpander =
      isMainExpanding && live
        ? createChunkExpander(workerProgram, check.engine?.replaceSearch)
        : undefined;
    if (mainExpander !== undefined) {
      mainExpander.loadRecords(recPools);
      collectGarbage();
    }
    pool = undefined;
    if (livePlan !== undefined) {
      liveWords = readLiveWords(livePlan);
      isPageKept = check.liveness?.some((solution) => solution.tableau !== undefined) === true;
    }
    isHandoffRetried = false;
    ahead = createAhead(index + 1, active, mainExpander, createWaitExpander);
    return isMainExpanding && !live ? skipMerged(index) : finishAhead(ahead.mergeAll());
  };
  const getLassoResult = (lasso: Lasso, queued: number) => {
    const parents = new Int32Array(statistics.distinct);
    let expanded = 0;
    let child = initialStates.distinct;
    for (let bit = 0; bit < finds.size; bit++) {
      if (((finds.data[bit >> 5] >>> (bit & 31)) & 1) === 0) expanded++;
      else parents[child++] = expanded;
    }
    const found = new Map<number, { index: number; parent: number; state: Plain[] }>();
    for (const target of [...lasso.prefix, ...lasso.cycle]) {
      if (found.has(target)) continue;
      const indexes = [target];
      let last = target;
      while (last >= initialStates.distinct && !found.has(last)) {
        last = parents[last];
        indexes.push(last);
      }
      indexes.reverse();
      const known = found.get(indexes[0]);
      for (const [position, state] of getPath(indexes, known?.state).entries()) {
        if (position === 0 && known) continue;
        found.set(indexes[position], {
          index: indexes[position],
          parent: indexes[position - 1] ?? -1,
          state,
        });
      }
    }
    return getResult(queued, {
      deadlock: undefined,
      violation: undefined,
      lasso: {
        ...lasso,
        states: [...found.values()]
          .toSorted((left, right) => left.index - right.index)
          .map((entry) => ({
            index: entry.index,
            parent: entry.parent,
            isState: (values: Value[]) => isPlainState(entry.state, values),
          })),
      },
    });
  };
  const sampleStates = (first: number) => {
    const step = Math.ceil((statistics.distinct - first) / PACKED_SAMPLE_STATES);
    const cursor = { data: reader.data, position: reader.position };
    const states: Plain[][] = [];
    let index = 0;
    for (let page = reader.page; page < keys.pages.length; page++) {
      if (page > reader.page) {
        cursor.data = keys.pages[page];
        cursor.position = 0;
      }
      const end = keys.ends[page] ?? keys.size;
      for (; cursor.position < end; index++) {
        const isSampled = index % step === 0;
        if (!isSampled && compiled.stateBytes !== undefined) cursor.position += compiled.stateBytes;
        else {
          const state = compiled.decode(cursor);
          if (isSampled) states.push(state.map(copyPlain));
        }
      }
    }
    return states;
  };
  const sampleExpanded = (count: number) => {
    const states: Plain[][] = [];
    if (expandedPages.length !== reader.page) return states;
    const pages = [...expandedPages, reader.data];
    const ends = [...keys.ends.slice(0, reader.page), reader.position];
    const step = Math.ceil(count / PACKED_SAMPLE_STATES);
    forEachKeptState({ pages, ends, decode: compiled.decode }, (state, index) => {
      if (index % step === 0) states.push(state.map(copyPlain));
    });
    return states;
  };
  const getProgress = (
    expanded: number,
    rows: RowPlan,
    packed: PackedSearchCodec,
  ): SearchProgress | undefined => {
    const rules = compiled.rules;
    if (rules === undefined || expandedPages.length !== reader.page) return undefined;
    if (isFingerprinted && !isFingerprintedOnRead) addFingerprints(0, reader.position);
    if (isFingerprinted && fingerprints.size !== 2 * expanded) return undefined;
    return {
      program,
      compiled: { ...compiled, rules: { ...rules, rows }, ...packed },
      initialBytes,
      initialStarts,
      initialStates,
      states: {
        pages: [...expandedPages, ...keys.pages.slice(reader.page)],
        ends: [...keys.ends, keys.size],
        decode: compiled.decode,
      },
      expanded,
      finds,
      fingerprints,
      isFingerprintedOnRead,
      level,
      depthEnds,
      outDegrees,
      startedAt,
    };
  };
  const packStates = (first: number) => {
    const rules = compiled.rules;
    const isPacked = compiled.packedStates !== undefined;
    packingLook = Infinity;
    if (rules === undefined) return;
    if (!isPacked) {
      if (compiled.stateBytes !== undefined) return;
      if (statistics.distinct > MAXIMUM_PACKED_SEARCH_STATES) return;
    }
    const earlier = isPacked ? plains.packedStates : sampleExpanded(first);
    const states = [...earlier, ...sampleStates(first)];
    const found =
      plains.packings === MAXIMUM_PACKINGS
        ? undefined
        : check.engine?.findPackedSearch(
            rules,
            compiled.code.inputs,
            program.plains.recPoolList,
            compiled,
            new RuleLevel(program.level),
            states,
            earlier.length >>> 1,
          );
    const rows = found?.rows;
    if (isPacked || rows !== undefined) {
      const kept = states.filter((_state, index) => index % KEPT_SAMPLE_STEP === 0);
      throw new PackedRowsFound(
        rows,
        kept,
        found && !isPacked ? getProgress(first, found.rows, found.search) : undefined,
      );
    }
    isExpandedKept = false;
    expandedPages.length = 0;
  };
  const isPackingPossible = plains.rows !== undefined || plains.packings === 0;
  const packingCheck =
    isPackable && isPackingPossible && compiled.packedStates === undefined
      ? PACKED_SEARCH_STATES
      : Infinity;
  isExpandedKept = packingCheck !== Infinity;
  let packingLook = packingCheck / 2;
  let lastWaiting = 0;
  const isPackingDue = (expanded: number) => {
    const escapes = compiled.packedStates?.escapes ?? 0;
    if (escapes >= MINIMUM_ESCAPES && escapes >= statistics.distinct * MAXIMUM_ESCAPED_SHARE) {
      return true;
    }
    if (statistics.distinct < packingLook) return false;
    const waiting = statistics.distinct - expanded;
    const isQueueGrowing = waiting > lastWaiting;
    const isDue = packingLook > packingCheck || (packingLook === packingCheck && isQueueGrowing);
    lastWaiting = waiting;
    packingLook *= 2;
    return isDue;
  };
  if (useFastSuccessor) {
    const finishExpansion = (last: number) => {
      let index = last;
      if ((index & 63) === 63) {
        if (isPackingDue(index + 1)) packStates(index + 1);
        check.reportProgress?.(
          statistics.generated,
          statistics.distinct,
          Math.max(statistics.distinct - index - 2, 0),
          statistics.depth,
        );
        if (pool) index = expandInWorkers(index, pool);
      }
      return index + 1 === mergeAt ? skipMerged(index) : index;
    };
    const isDeadlockChecked = check.isDeadlockChecked;
    const decodeState = compiled.decode;
    const nextState = compiled.next;
    for (let index = progress?.expanded ?? 0; index < statistics.distinct; index++) {
      if (index === level.end) {
        pushWord(depthEnds, level.end);
        level.depth++;
        level.end = statistics.distinct;
      }
      if (reader.position === keys.ends[reader.page]) {
        if (isFingerprinted && !isFingerprintedOnRead) addFingerprints(0, reader.position);
        releasePage(reader.page);
        reader.page++;
        reader.data = keys.pages[reader.page];
        reader.position = 0;
      }
      if (
        !isFingerprintedOnRead &&
        isFingerprinted &&
        isActualProbabilityShown(statistics.distinct, statistics.generated)
      ) {
        addFingerprints(0, reader.position);
        isFingerprintedOnRead = true;
      }
      const position = reader.position;
      program.level.value = level.depth + 1;
      let following = 0;
      if (wordExpander !== undefined) {
        const pageEnd = keys.ends[reader.page] ?? keys.size;
        const inPage = ((pageEnd - position) >>> 2) / stateWords;
        const last = mergeAt > index ? Math.min(level.end, mergeAt) : level.end;
        following = Math.min(last - index, inPage, 64 - (index & 63));
        const states = readWords();
        const start = position >>> 2;
        const expanded = wordExpander.expandAll(states, start, index, following, isDeadlockChecked);
        if (expanded > 0) {
          if (isFingerprintedOnRead) addWordFingerprints(states, start, expanded);
          reader.position = position + ((expanded * stateWords) << 2);
          const freshEnds = wordExpander.freshEnds;
          countOutDegrees(outDegrees, freshEnds, expanded);
          if (isPathKept) pushAllFinds(finds, freshEnds, expanded);
          index = finishExpansion(index + expanded - 1);
          continue;
        }
      }
      const isExpandedAsWords = wordExpander !== undefined;
      const state = isExpandedAsWords ? NO_STATE : decodeState(reader);
      if (isExpandedAsWords) reader.position = position + (stateWords << 2);
      if (isFingerprintedOnRead) {
        if (isExpandedAsWords) addWordFingerprints(readWords(), position >>> 2, 1);
        else addFingerprint(state);
      }
      expanding.state = state;
      expanding.index = index;
      expansion.successors = 0;
      expansion.newStates = 0;
      compiled.composed[0] = 0;
      try {
        if (wordExpander !== undefined) {
          wordExpander.expandOne(readWords(), position >>> 2, index, following);
        } else if (fastNext !== undefined) fastNext(state);
        else nextState(state, stepEmit, stepEmitAll);
      } catch (error) {
        if (error !== STOP) throw error;
      }
      statistics.generated += expansion.successors;
      if (violations.length > 0) {
        statistics.generated += violations[0].composed;
        return getResult(violations[0].queued, {
          deadlock: undefined,
          violation: {
            ...getTypedPath([
              ...getPath(getPathIndexes(index, expanding.index)),
              violations[0].state,
            ]),
            isStateSeen: false,
          },
          lasso: undefined,
        });
      }
      if (expansion.successors === 0 && isDeadlockChecked) {
        return getResult(statistics.distinct - index - 1, {
          deadlock: getTypedPath(getPath(getPathIndexes(index, expanding.index))),
          violation: undefined,
          lasso: undefined,
        });
      }
      statistics.generated += compiled.composed[0];
      outDegrees[Math.min(expansion.newStates, OUT_DEGREE_BUCKETS - 1)]++;
      if (isPathKept) pushFinds(finds, expansion.newStates);
      index = finishExpansion(index);
    }
  } else {
    for (let index = 0; index < statistics.distinct; index++) {
      if (index === level.end) {
        pushWord(depthEnds, level.end);
        level.depth++;
        level.end = statistics.distinct;
      }
      const state = readState();
      expanding.state = state;
      expanding.index = index;
      holdsActionProperties = compiled.actionProperties?.(state);
      isStutterHeld = false;
      program.level.value = level.depth + 1;
      expansion.successors = 0;
      expansion.newStates = 0;
      liveSuccessors.length = 0;
      enabled.fill(0);
      compiled.composed[0] = 0;
      try {
        compiled.next(state, stepEmit, stepEmitAll);
      } catch (error) {
        if (error !== STOP) throw error;
      }
      statistics.generated += expansion.successors;
      if (violations.length > 0) {
        if (live?.addState(index, state, liveSuccessors)) throw DEOPT;
        statistics.generated += violations[0].composed;
        return getResult(violations[0].queued, {
          deadlock: undefined,
          violation: {
            ...getTypedPath([
              ...getPath(getPathIndexes(index, expanding.index)),
              violations[0].state,
            ]),
            isStateSeen: isSuccessorSeen,
          },
          lasso: undefined,
        });
      }
      const isDeadlocked = expansion.successors === 0 && check.isDeadlockChecked;
      if (!isDeadlocked) statistics.generated += compiled.composed[0];
      isTaken = isTakingSteps;
      const isLiveViolated = live?.addState(index, state, liveSuccessors);
      isTaken = false;
      if (isLiveViolated) throw DEOPT;
      if (isDeadlocked) {
        return getResult(statistics.distinct - index - 1, {
          deadlock: getTypedPath(getPath(getPathIndexes(index, expanding.index))),
          violation: undefined,
          lasso: undefined,
        });
      }
      outDegrees[Math.min(expansion.newStates, OUT_DEGREE_BUCKETS - 1)]++;
      if (isPathKept) pushFinds(finds, expansion.newStates);
      if ((index & 63) === 63) {
        if (isPackingDue(index + 1)) packStates(index + 1);
        const lasso = check.reportProgress?.(
          statistics.generated,
          statistics.distinct,
          // TLC reports progress while its worker expands the next state, which has left the queue.
          Math.max(statistics.distinct - index - 2, 0),
          statistics.depth,
        );
        if (lasso) return getLassoResult(lasso, statistics.distinct - index - 1);
        if (pool) index = expandInWorkers(index, pool);
        if (periodic.lasso !== undefined) {
          return getLassoResult(periodic.lasso, statistics.distinct - index - 1);
        }
      }
      if (index + 1 === mergeAt) index = skipMerged(index);
    }
  }
  const lasso = check.livenessCheck === "off" ? undefined : live?.findViolation();
  if (lasso === undefined) {
    return getResult(0, { deadlock: undefined, violation: undefined, lasso: undefined });
  }
  return getLassoResult(lasso, 0);
};
