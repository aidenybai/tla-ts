import { RepeatedSteps } from "./repeated-steps";
import type { PackedStates } from "./packed-states";
import type { RowImages } from "./row-images";
import { keepUnsent, type SentStates, touchClaims } from "./state-claims";
import { createGenerated, type GeneratedUnit } from "./generated-code";
import type { EmitStates, FasterRule } from "./rule-engine";
import type { RuleShape } from "./rule-program";
import type { SpecRules } from "./rule-search";
import type { HashStep } from "./state-hasher";
import { advancePermutation, countOrbitPermutations, getOrbits } from "./permutation";

export type Plain = number | boolean | Plain[];

export interface Cursor {
  data: Uint8Array;
  position: number;
}

export interface Arena {
  pages: Uint8Array[];
  ends: number[];
  spares: Uint8Array[];
  data: Uint8Array;
  words: Int32Array;
  size: number;
  start: number;
}

const RUN_TABLE_SIZE = 4096;

/** The start of the table for each length of a run of zeros. */
export type ZeroRuns = Map<number, number>;

export const addZeroRunLength = (runs: ZeroRuns, length: number) => {
  if (!runs.has(length)) runs.set(length, runs.size * RUN_TABLE_SIZE);
};

/** Marks the records of a pool that have one value in a field, whose position depends on their shape. */
export interface RecordFilter {
  positions: number[];
  value: Plain;
  words: Int32Array;
}

/** The value of one field by record, or MISSING_FIELD. */
export interface RecordColumn {
  /** Where records of each shape keep the field, or -1. */
  positions: number[];
  /** What is subtracted from the field, for one that is an index. */
  least: number;
  values: Int32Array;
}

/** For each value that a field can have, the records that have it. */
export interface RecordTest {
  /** Where records of each shape keep the field, or -1. */
  positions: number[];
  isMixed: boolean;
}

/** A field that a rule reads in the records that have some other values. */
export interface RecordGuard {
  positions: number[];
  tests: { positions: number[]; value: Plain }[];
}

/** Groups of records that a rule looks for together, each as the words of a set. */
export interface RecordGroups {
  key: string;
  first: number;
  members: Plain[][][];
}

export interface RecPoolData {
  tests: RecordTest[];
  testTables: Int32Array[];
  guards: RecordGuard[];
  isMixed: boolean;
  records: Plain[][];
  keys: Int32Array;
  lens: Uint8Array;
  order: Int32Array;
  ranks: Int32Array;
  slots: Int32Array;
  fpExt: Int32Array;
  fpChunkMode: number;
  fullLen: Int32Array;
  fullExt: Int32Array;
  nibLen: Int32Array;
  nibExt: Int32Array;
  runLengths: number[];
  runTables: Int32Array[];
  count: number;
  maxLen: number;
  words: number;
  shape: RuleShape | undefined;
  filters: RecordFilter[];
  columns: RecordColumn[];
  groups: RecordGroups[];
  groupWords: number[];
  groupMissing: number[];
}

export interface KeyPosition {
  key: Plain;
  position: number;
}

export interface LiveBinding {
  template: number;
  bound: Plain[];
}

export interface CodeInputs {
  constants: Plain[];
  constantSets: Map<number, Plain[]>[];
  bitmaps: Uint8Array[];
  ranks: Int32Array;
  rankOrder: Int32Array;
  indexes: Int32Array[];
  lookups: Map<number, KeyPosition[]>[];
  atoms: Int32Array[];
  preimages: Int32Array[];
  texts: (string | undefined)[];
}

export interface SpecCode {
  source: string;
  inputs: CodeInputs;
}

export interface FingerprinterCode {
  source: string;
  slices: Int32Array;
  atoms: Int32Array;
  domains: Int32Array[];
  /** The word, shift, mask and table offset of each term, for the rule engine. */
  terms: Int32Array[];
  zeroRuns: Int32Array;
  zeroRunStarts: Int32Array;
  ranks: Int32Array;
  rankOrder: Int32Array;
  shapes: RuleShape[];
  /** How to fingerprint a state without the generated code. */
  steps: HashStep[] | undefined;
}

export interface StateTable {
  hashes: Int32Array;
  sharedHashes?: Int32Array<SharedArrayBuffer>;
  indices: Int32Array | undefined;
  mask: number;
  capacity: number;
  zeroIndex: number;
  /** The slots of a chunk's states, read together so that the CPU loads them at the same time, and combined so that the compiler keeps the reads. */
  touched: number;
  /** The memory of the shared hashes of a large table, which then grows where it is. */
  memory: WebAssembly.Memory | undefined;
}

export interface FastEmitContext {
  table: StateTable;
  keys: Arena;
  statistics: { generated: number; distinct: number; depth: number };
  expansion: { successors: number; newStates: number };
  level: { depth: number; end: number };
  expanding: { state: Plain[]; index: number };
  stopOnViolation: (state: Plain[], distinct: number) => never;
  growTable: (table: StateTable) => void;
}

export interface WorkerEmitContext extends SentStates {
  sent: HashSetTable;
  sentCount: number;
  records: { data: Int32Array<SharedArrayBuffer>; size: number };
  bytes: { data: Uint8Array<SharedArrayBuffer>; size: number };
  parent: Plain[];
  successors: number;
  /** The slots of a batch's states, as in `StateTable`. */
  touched: number;
  growSent: (table: HashSetTable) => void;
  growRecords: (words: { data: Int32Array<SharedArrayBuffer>; size: number }) => void;
  growBytes: (bytes: { data: Uint8Array<SharedArrayBuffer>; size: number }) => void;
}

/** Fingerprints up to 64 states that follow each other. */
export interface WordFingerprinter {
  lows: Int32Array;
  highs: Int32Array;
  fingerprint: (states: Int32Array, start: number, count: number) => void;
}

/** Expands the state at an index, whose words start at a position, and may expand the ones after it too. */
export type ExpandWords = (
  states: Int32Array,
  start: number,
  index: number,
  following: number,
) => void;

export interface WordExpander {
  /** Expands a run of states and adds what it finds, or returns 0 if they must be expanded one at a time. */
  expandAll: (
    states: Int32Array,
    start: number,
    index: number,
    following: number,
    isDeadlockChecked: boolean,
  ) => number;
  expandOne: ExpandWords;
  /** Where the new states of each state of the run end. */
  freshEnds: Int32Array;
}

export interface CompiledSpec {
  init: ((emit: (state: Plain[]) => void) => void) | undefined;
  next: (
    state: Plain[],
    emit: (successor: Plain[], isUnchanged: boolean) => void,
    emitAll?: EmitStates,
  ) => void;
  invariants: ((state: Plain[], parent?: Plain[]) => boolean)[];
  /** Whether all invariants hold in the successors at the places in a list. */
  holdInAll?: (states: Plain[][], order: Int32Array, count: number, parent: Plain[]) => boolean;
  actionProperties: ((state: Plain[]) => (next: Plain[]) => boolean) | undefined;
  /** Whether the action properties hold in the steps to the successors at the places in a list. */
  holdPropertiesInAll?: (
    states: Plain[][],
    order: Int32Array,
    count: number,
    parent: Plain[],
  ) => boolean;
  liveAtoms: ((state: Plain[], next: Plain[], bound: Plain[]) => boolean)[];
  liveBindings: LiveBinding[];
  /** Evaluates the step atoms whose results are `UNDECIDED`. */
  liveStep: (state: Plain[], next: Plain[], results: Int8Array) => void;
  /** Gives the bits of the step atoms that hold in the steps to the successors at the places in a list, except for those that a step already has. */
  liveStepsInAll?: (
    states: Plain[][],
    order: Int32Array,
    count: number,
    parent: Plain[],
    known: Int32Array,
    results: Int32Array,
  ) => void;
  liveChanges: ((state: Plain[], next: Plain[]) => boolean)[];
  taken: Int32Array;
  // TLC counts the states that the first action of A \cdot B reaches as generated.
  composed: Int32Array;
  constraints: ((state: Plain[], parent?: Plain[]) => boolean)[];
  actionConstraints: ((state: Plain[], next: Plain[]) => boolean)[];
  encode: (state: Plain[], arena: Arena) => void;
  hash: (state: Plain[], arena: Arena, hash: Int32Array) => void;
  createFastEmit?: (context: FastEmitContext) => (successor: Plain[], isUnchanged: boolean) => void;
  createFastNext?: (context: FastEmitContext) => (state: Plain[]) => void;
  createWorkerEmit?: (
    context: WorkerEmitContext,
  ) => (successor: Plain[], isUnchanged: boolean) => void;
  createWorkerNext?: (context: WorkerEmitContext) => ((state: Plain[]) => void) | undefined;
  /** Expand states that are 32-bit words without decoding them. */
  createWordNext?: (context: FastEmitContext) => WordExpander | undefined;
  createWordWorkerNext?: (context: WorkerEmitContext) => ExpandWords | undefined;
  decode: (cursor: Cursor) => Plain[];
  writeKey: (state: Plain[], arena: Arena) => void;
  /** Hashes the key of a state without writing it. */
  hashKey?: (state: Plain[], arena: Arena, hash: Int32Array) => void;
  /** What TLC fingerprints for a state: the view, if any, of its smallest image. */
  represent: (state: Plain[]) => Plain[];
  view?: (state: Plain[], emit: (state: Plain[], isUnchanged: boolean) => void) => void;
  code: SpecCode;
  workerSource?: string;
  /** What the rule engine runs in place of the generated code. */
  rules?: SpecRules;
  /** Makes the faster code of the rules that will run often, for the workers to have from the start. */
  prepareRules?: (growth: number) => void;
  /** The length of every encoded state, when all have the same. */
  stateBytes?: number;
  /** Set if each state is a row of packed values, instead of a word for each variable. */
  packedStates?: PackedStates;
  /** Set if `SYMMETRY` maps packed states to each other. */
  rowImages?: RowImages;
}

/** The atoms of temporal properties by where they are evaluated, each with a bit of its own in the word for that place. */
export interface LivePlan {
  /** Whether two states with the same index are always the same state. */
  isIndexExact: boolean;
  bindings: LiveBinding[];
  stateAtoms: number[];
  sourceAtoms: number[];
  /** The atoms that the steps of a state decide, and not an evaluation of their own. */
  takenAtoms: number[];
  stepAtoms: number[];
  /** The step atoms that `liveStep` evaluates together. */
  sharedAtoms: number[];
  /** For each action, the taken atoms that a step of it can make true. */
  takers: { bit: number; change: number }[][];
  /** Whether a step of an action decides the step atoms of that action. */
  isStepDecided: boolean;
  /** Whether no step atom holds in a step from a state to itself. */
  isStutterFalse: boolean;
}

/** The result of a step atom that `liveStep` has yet to evaluate. */
export const UNDECIDED = 2;

export interface TypedWorkerProgram {
  code: SpecCode;
  rules: SpecRules | undefined;
  /** Whether the pools of records follow in a message of their own. */
  hasRecords: boolean;
  fingerprinter: FingerprinterCode | undefined;
  isEncoded: boolean;
  isRepresented: boolean;
  isDeadlockChecked: boolean;
  live: LivePlan | undefined;
  maximumSetSize?: number;
}

export interface TypedChunk {
  kind: "chunk";
  /** Whether to check only the invariants of the states, which are initial. */
  isInitial?: boolean;
  first: number;
  count: number;
  depth: number;
  isFingerprinted: boolean;
  /** Names its buffers, which a later chunk with the same slot uses again. */
  slot: number;
  bytes: Uint8Array<SharedArrayBuffer>;
  /** Left out, as are the claims, when the worker has them from an earlier chunk. */
  coordHashes?: Int32Array<SharedArrayBuffer>;
  coordMask?: number;
  claims?: Int32Array<SharedArrayBuffer>;
  /** What the rows of its states can hold by hash and the worker doesn't know yet. */
  hashedValues?: Plain[];
  recycledRecords?: Int32Array<SharedArrayBuffer>;
  recycledBytes?: Uint8Array<SharedArrayBuffer>;
}

export interface TypedChunkResult {
  first: number;
  /** How many of its states the worker expanded, which are all if it didn't fail. */
  count: number;
  isFailed: boolean;
  /** Whether a state had a record that the worker's pools don't have yet. */
  isRecordMissing: boolean;
  isFingerprinted: boolean;
  slot: number;
  records: Int32Array<SharedArrayBuffer>;
  bytes: Uint8Array<SharedArrayBuffer>;
  inputBytes: Uint8Array<SharedArrayBuffer>;
  /** What the rows of its states can hold by hash and the worker found itself. */
  hashedValues?: Plain[];
  /** How many states didn't fit in their rows. */
  escapes?: number;
}

export interface Orbits {
  atoms: Int32Array;
  starts: Int32Array;
  order: Int32Array;
  images: Int32Array;
  first: number;
}

export interface HashSetTable {
  slots: Int32Array;
  mask: number;
  hasZero: boolean;
}

export const UNSUPPORTED = { reason: "unsupported" };
export const DEOPT = { reason: "deopt" };
export const WIDE = { reason: "wide" };
export const STR_WIDE = { reason: "str-wide" };
export const REC_WIDE = { reason: "rec-wide" };
export const TEST_WIDE = { reason: "test-wide" };
export const FN_WIDE = { reason: "fn-wide" };
export const SPARSE = { reason: "sparse" };
/** Thrown for a state that the layout of packed states has no room for. */
export const ESCAPED = { reason: "escaped" };

export class NewString {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

interface AtomTexts {
  texts: (string | undefined)[];
  ids: Map<string | undefined, number>;
}

export const ATOM_BASE = 2 ** 32;
export const MAXIMUM_SUBSET_BASE = 20;
export const MAXIMUM_SELECTION_BITS = 30;
export const MAXIMUM_MOVES_PER_ELEMENT = 8;
const MAXIMUM_LISTED_VALUES = 1 << 20;
export const MASK_BITS = 31;
export const MAXIMUM_INTEGER = 2147483647;
export const MINIMUM_INTEGER = -2147483648;

/** Stands for a field that a record doesn't have, or whose value a word can't hold. */
export const MISSING_FIELD = MINIMUM_INTEGER;
export const MAXIMUM_ARRAY_LENGTH = 2 ** 27;
const FIRST_PAGE_SIZE = 1 << 21;
const PAGE_SIZE = 1 << 24;
export const RESERVED_BYTES = 1 << 18;
const REC_POOL_SLOTS = 64;
const MINIMUM_SORTED_IMAGES = 24;

let activeMaximumSetSize = 1_000_000;
let activeIntervalSize = (low: number, high: number) => {
  const size = Math.max(0, high - low + 1);
  if (size > MAXIMUM_INTEGER) throw DEOPT;
  return size;
};
let activeGetMaximumSetSize = () => activeMaximumSetSize;
let activeGetZeroRunTable: ((length: number) => Int32Array | undefined) | undefined;
let activeGetZeroRunTableBatch:
  | ((lengths: readonly number[]) => Map<number, Int32Array>)
  | undefined;
let activeGetExtension: ((value: unknown) => readonly number[]) | undefined;
let activeCombineExtensions:
  | ((
      firstLen: number,
      firstHigh: number,
      firstLow: number,
      secondLen: number,
      secondHigh: number,
      secondLow: number,
    ) => [number, number, number])
  | undefined;
let activeGetSetHeaderExtension: ((length: number) => [number, number, number]) | undefined;

export const configureTypedTierRuntime = (hooks: {
  getMaximumSetSize: () => number;
  getIntervalSize: (low: number, high: number) => number;
  getZeroRunTable: (length: number) => Int32Array | undefined;
  getZeroRunTableBatch: (lengths: readonly number[]) => Map<number, Int32Array>;
  getExtension: (value: unknown) => readonly number[];
  combineExtensions: (
    firstLen: number,
    firstHigh: number,
    firstLow: number,
    secondLen: number,
    secondHigh: number,
    secondLow: number,
  ) => [number, number, number];
  getSetHeaderExtension: (length: number) => [number, number, number];
}) => {
  activeGetMaximumSetSize = hooks.getMaximumSetSize;
  activeIntervalSize = hooks.getIntervalSize;
  activeGetZeroRunTable = hooks.getZeroRunTable;
  activeGetZeroRunTableBatch = hooks.getZeroRunTableBatch;
  activeGetExtension = hooks.getExtension;
  activeCombineExtensions = hooks.combineExtensions;
  activeGetSetHeaderExtension = hooks.getSetHeaderExtension;
};

export const getMaximumListedValues = () =>
  Math.min(MAXIMUM_LISTED_VALUES, activeGetMaximumSetSize());

const invertBits = (value: number) => ~value & (0x7fffffff >> (Math.clz32(value) - 1));
const shiftRight = (value: number, shift: number) => (value >>> shift) | 0;

export const countBits = (mask: number) => {
  let x = mask - ((mask >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

export const findMaskKey = (mask: number, key: number) =>
  key >= 0 && key < MASK_BITS && ((mask >>> key) & 1) !== 0
    ? countBits(mask & ((1 << key) - 1))
    : -1;

export const fillRankByteTable = (
  table: Int32Array,
  ranks: Int32Array,
  count: number,
  bitOffset: number,
) => {
  table[0] = 0;
  for (let mask = 1; mask < 256; mask++) {
    const bit = 31 - Math.clz32(mask & -mask);
    const id = bitOffset + bit;
    table[mask] = table[mask & (mask - 1)] | (id < count ? 1 << ranks[id] : 0);
  }
};

export const TEST_ROW_START = 8;
const TEST_ROWS = 256;
const ATOM_ROW = TEST_ROWS / 2;

/** Where a test keeps the records whose field has a value, or 0 if it can't. */
export const getTestRow = (value: Plain): number => {
  if (typeof value !== "number") return value === true ? TEST_ROW_START + 1 : TEST_ROW_START;
  const isAtom = value >= ATOM_BASE;
  const row = isAtom ? value - ATOM_BASE + ATOM_ROW : value + TEST_ROW_START;
  return row > 0 && row < (isAtom ? TEST_ROWS : ATOM_ROW) ? row : 0;
};

export const toKeyInt = (value: Plain): number =>
  value === true ? 1 : value === false ? 0 : (value as number) | 0;

const areItemsSame = (left: Plain[], right: Plain[]) => {
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

export class RecPool {
  records: Plain[][];
  keys: Int32Array;
  lens: Uint8Array;
  order: Int32Array;
  ranks: Int32Array;
  slots: Int32Array;
  fpExt: Int32Array;
  rankTable0: Int32Array;
  rankTable1: Int32Array;
  rankTable2: Int32Array;
  rankTable3: Int32Array;
  rankFpExt: Int32Array;
  rankFpLen: Int32Array;
  rankRuns: Int32Array;
  fast2: Int32Array;
  fast3: Int32Array;
  fpChunkMode: number;
  fpDirty: boolean;
  tablesVersion: number;
  fullLen: Int32Array;
  fullExt: Int32Array;
  fullRuns: Int32Array;
  nibLen: Int32Array;
  nibExt: Int32Array;
  nibRuns: Int32Array;
  runLengths: number[];
  runTables: Int32Array[];
  count: number;
  maxLen: number;
  words: number;
  shape: RuleShape | undefined;
  filters: RecordFilter[];
  columns: RecordColumn[];
  tests: RecordTest[];
  testTables: Int32Array[];
  guards: RecordGuard[];
  groups: RecordGroups[];
  groupWords: number[];
  groupMissing: number[];
  frozen: boolean;
  readonly ranked: Int32Array;
  readonly pushed: Int32Array;
  readonly #compare: ((left: Plain[], right: Plain[]) => number) | undefined;
  readValue: ((plain: Plain) => unknown) | undefined;
  isMixed: boolean;

  constructor(
    maxLen: number,
    compare?: (left: Plain[], right: Plain[]) => number,
    data?: RecPoolData,
    words = data?.words ?? 1,
  ) {
    this.#compare = compare;
    this.isMixed = data?.isMixed ?? false;
    const capacity = words === 1 ? MASK_BITS : words * 32;
    this.rankTable0 = new Int32Array(256);
    this.rankTable1 = new Int32Array(256);
    this.rankTable2 = new Int32Array(256);
    this.rankTable3 = new Int32Array(256);
    this.rankFpExt = new Int32Array(capacity * 2);
    this.rankFpLen = new Int32Array(capacity);
    this.rankRuns = new Int32Array(capacity).fill(-1);
    this.ranked = new Int32Array(words);
    this.pushed = new Int32Array(maxLen);
    this.fast2 = new Int32Array(128);
    this.fast3 = new Int32Array(1024);
    this.fpChunkMode = 0;
    this.fpDirty = false;
    this.tablesVersion = 0;
    this.fullLen = new Int32Array(0);
    this.fullExt = new Int32Array(0);
    this.fullRuns = new Int32Array(0);
    this.nibLen = new Int32Array(0);
    this.nibExt = new Int32Array(0);
    this.nibRuns = new Int32Array(0);
    if (data !== undefined) {
      this.records = data.records;
      this.keys = data.keys;
      this.lens = data.lens;
      this.order = data.order;
      this.ranks = data.ranks;
      this.slots = data.slots;
      this.fpExt = data.fpExt;
      this.runLengths = data.runLengths;
      this.runTables = data.runTables;
      this.count = data.count;
      this.maxLen = data.maxLen;
      this.words = words;
      this.shape = data.shape;
      this.filters = data.filters.map((filter) => ({
        positions: filter.positions,
        value: filter.value,
        words: filter.words,
      }));
      this.columns = data.columns.map((column) => ({
        positions: column.positions,
        least: column.least,
        values: column.values,
      }));
      this.tests = data.tests;
      this.testTables = data.testTables;
      this.guards = data.guards;
      this.groups = data.groups.map((group) => ({
        key: group.key,
        first: group.first,
        members: group.members,
      }));
      this.groupWords = data.groupWords;
      this.groupMissing = data.groupMissing;
      this.frozen = true;
      this.#loadTables(data);
    } else {
      this.records = [];
      this.maxLen = Math.max(1, maxLen);
      this.words = words;
      this.shape = undefined;
      this.filters = [];
      this.columns = [];
      this.tests = [];
      this.testTables = [];
      this.guards = [];
      this.groups = [];
      this.groupWords = [];
      this.groupMissing = [];
      this.keys = new Int32Array(capacity * this.maxLen);
      this.lens = new Uint8Array(capacity);
      this.order = new Int32Array(capacity);
      this.ranks = new Int32Array(capacity);
      this.slots = new Int32Array(words === 1 ? REC_POOL_SLOTS : words * 128).fill(-1);
      this.fpExt = new Int32Array(capacity * 3);
      this.runLengths = [];
      this.runTables = [];
      this.count = 0;
      this.frozen = false;
    }
  }

  #addToFastTables(record: Plain[], id: number) {
    const first = record[0];
    const second = record[1];
    const third = record[2];
    if (typeof first !== "number" || typeof second !== "number" || first >>> 0 >= 4) return;
    if (record.length === 2 && second >>> 0 < 32) this.fast2[(first << 5) | second] = 1 << id;
    if (record.length !== 3 || typeof third !== "number") return;
    if (second >>> 0 < 16 && third >>> 0 < 16) {
      this.fast3[(first << 8) | (second << 4) | third] = 1 << id;
    }
  }

  #loadTables(data: RecPoolData) {
    this.#rebuildRanks(false);
    for (let id = 0; id < this.count; id++) this.#addToFastTables(this.records[id], id);
    this.fpChunkMode = data.fpChunkMode;
    this.fullLen = data.fullLen;
    this.fullExt = data.fullExt;
    this.nibLen = data.nibLen;
    this.nibExt = data.nibExt;
    if (this.fpChunkMode === 1) {
      this.fullRuns = this.fullLen.map((length) => this.#getRunStart(length, false));
    } else if (this.fpChunkMode === 2) {
      this.nibRuns = this.nibLen.map((length) => this.#getRunStart(length, false));
    }
    this.fpDirty = false;
  }

  grow(data: RecPoolData) {
    for (let id = this.count; id < data.count; id++) {
      this.records.push(data.records[id]);
      for (const column of this.columns) this.#readField(column, id);
    }
    this.count = data.count;
    this.isMixed = data.isMixed;
    this.keys.set(data.keys);
    this.lens.set(data.lens);
    this.order.set(data.order);
    this.ranks.set(data.ranks);
    this.slots.set(data.slots);
    this.fpExt.set(data.fpExt);
    this.runLengths = data.runLengths;
    this.runTables = data.runTables;
    for (let index = 0; index < this.filters.length; index++) {
      this.filters[index].words.set(data.filters[index].words);
    }
    for (let index = 0; index < this.testTables.length; index++) {
      this.testTables[index].set(data.testTables[index]);
    }
    for (let index = 0; index < this.groupWords.length; index++) {
      this.groupWords[index] = data.groupWords[index];
    }
    for (let index = 0; index < this.groupMissing.length; index++) {
      this.groupMissing[index] = data.groupMissing[index];
    }
    this.#loadTables(data);
    this.tablesVersion++;
  }

  getWorkerData(): RecPoolData {
    if (this.readValue !== undefined && this.fpDirty) this.ensureChunkTables();
    return {
      isMixed: this.isMixed,
      records: this.records,
      keys: this.keys,
      lens: this.lens,
      order: this.order,
      ranks: this.ranks,
      slots: this.slots,
      fpExt: this.fpExt,
      fpChunkMode: this.fpChunkMode,
      fullLen: this.fullLen,
      fullExt: this.fullExt,
      nibLen: this.nibLen,
      nibExt: this.nibExt,
      runLengths: this.runLengths,
      runTables: this.runTables,
      count: this.count,
      maxLen: this.maxLen,
      words: this.words,
      shape: this.shape,
      filters: this.filters,
      columns: this.columns,
      tests: this.tests,
      testTables: this.testTables,
      guards: this.guards,
      groups: this.groups,
      groupWords: this.groupWords,
      groupMissing: this.groupMissing,
    };
  }

  #ensureRunTablesBatch(lengths: readonly number[]) {
    if (activeGetZeroRunTableBatch === undefined) return;
    const missing: number[] = [];
    for (let index = 0; index < lengths.length; index++) {
      const length = lengths[index];
      if (length < 8 || length > 512) continue;
      let found = false;
      for (let existing = 0; existing < this.runLengths.length; existing++) {
        if (this.runLengths[existing] === length) {
          found = true;
          break;
        }
      }
      if (!found) missing.push(length);
    }
    if (missing.length === 0) return;
    const batch = activeGetZeroRunTableBatch(missing);
    for (const [length, table] of batch) {
      this.runLengths.push(length);
      this.runTables.push(table);
    }
  }

  ensureChunkTables() {
    this.fpDirty = false;
    const count = this.count;
    if (count === 0) {
      this.fpChunkMode = 0;
      return;
    }
    if (
      this.words > 1 ||
      activeCombineExtensions === undefined ||
      activeGetSetHeaderExtension === undefined
    ) {
      this.fpChunkMode = 3;
      return;
    }
    const combine = activeCombineExtensions;
    const rankFpLen = this.rankFpLen;
    const rankFpExt = this.rankFpExt;
    for (let rank = 0; rank < count; rank++) {
      if (rankFpLen[rank] === 0) {
        this.fpChunkMode = 3;
        return;
      }
    }
    if (count <= 10) {
      const size = 1 << count;
      const rankedLen = new Int32Array(size);
      const rankedExt = new Int32Array(size * 2);
      const distinct = new Set<number>();
      let maxTotalLen = 5;
      for (let rm = 1; rm < size; rm++) {
        const highBit = 31 - Math.clz32(rm);
        const prev = rm ^ (1 << highBit);
        const elemLen = rankFpLen[highBit];
        const elemHigh = rankFpExt[highBit << 1];
        const elemLow = rankFpExt[(highBit << 1) | 1];
        if (prev === 0) {
          rankedLen[rm] = elemLen;
          rankedExt[rm << 1] = elemHigh;
          rankedExt[(rm << 1) | 1] = elemLow;
        } else {
          const ext = combine(
            rankedLen[prev],
            rankedExt[prev << 1],
            rankedExt[(prev << 1) | 1],
            elemLen,
            elemHigh,
            elemLow,
          );
          rankedLen[rm] = ext[0];
          rankedExt[rm << 1] = ext[1];
          rankedExt[(rm << 1) | 1] = ext[2];
        }
        const total = 5 + rankedLen[rm];
        distinct.add(total);
        if (total > maxTotalLen) maxTotalLen = total;
      }
      if (distinct.size <= 64 && maxTotalLen <= 512) {
        this.#ensureRunTablesBatch([...distinct]);
        const headers: [number, number, number][] = [];
        for (let bits = 0; bits <= count; bits++) {
          headers.push(activeGetSetHeaderExtension(bits));
        }
        const fullLen = new Int32Array(size);
        const fullExt = new Int32Array(size * 2);
        const fullRuns = new Int32Array(size).fill(-1);
        const rankTable0 = this.rankTable0;
        const rankTable1 = this.rankTable1;
        for (let raw = 0; raw < size; raw++) {
          const header = headers[countBits(raw)];
          const rm = raw < 256 ? rankTable0[raw] : rankTable0[raw & 255] | rankTable1[raw >>> 8];
          if (rm === 0) {
            fullLen[raw] = header[0];
            fullExt[raw << 1] = header[1];
            fullExt[(raw << 1) | 1] = header[2];
          } else {
            const ext = combine(
              header[0],
              header[1],
              header[2],
              rankedLen[rm],
              rankedExt[rm << 1],
              rankedExt[(rm << 1) | 1],
            );
            fullLen[raw] = ext[0];
            fullExt[raw << 1] = ext[1];
            fullExt[(raw << 1) | 1] = ext[2];
            fullRuns[raw] = this.#getRunStart(ext[0], false);
          }
        }
        this.fullLen = fullLen;
        this.fullExt = fullExt;
        this.fullRuns = fullRuns;
        this.fpChunkMode = 1;
        return;
      }
    }
    const nibbleCount = (count + 3) >> 2;
    const totalSlots = nibbleCount * 16;
    const nibLen = new Int32Array(totalSlots);
    const nibExt = new Int32Array(totalSlots * 2);
    const distinct = new Set<number>();
    for (let group = 0; group < nibbleCount; group++) {
      const rankBase = group * 4;
      const bits = Math.min(4, count - rankBase);
      const limit = 1 << bits;
      const slotBase = group * 16;
      for (let mask = 1; mask < limit; mask++) {
        const highBit = 31 - Math.clz32(mask);
        const prev = mask ^ (1 << highBit);
        const rank = rankBase + highBit;
        const elemLen = rankFpLen[rank];
        const elemHigh = rankFpExt[rank << 1];
        const elemLow = rankFpExt[(rank << 1) | 1];
        const slot = slotBase + mask;
        if (prev === 0) {
          nibLen[slot] = elemLen;
          nibExt[slot << 1] = elemHigh;
          nibExt[(slot << 1) | 1] = elemLow;
        } else {
          const prevSlot = slotBase + prev;
          const ext = combine(
            nibLen[prevSlot],
            nibExt[prevSlot << 1],
            nibExt[(prevSlot << 1) | 1],
            elemLen,
            elemHigh,
            elemLow,
          );
          nibLen[slot] = ext[0];
          nibExt[slot << 1] = ext[1];
          nibExt[(slot << 1) | 1] = ext[2];
        }
        if (nibLen[slot] >= 8 && nibLen[slot] <= 512) distinct.add(nibLen[slot]);
      }
    }
    this.#ensureRunTablesBatch([...distinct]);
    const nibRuns = nibLen.map((length) => this.#getRunStart(length, false));
    this.nibLen = nibLen;
    this.nibExt = nibExt;
    this.nibRuns = nibRuns;
    this.fpChunkMode = 2;
  }

  getRunWords(): Int32Array {
    const words = new Int32Array(this.runTables.length * RUN_TABLE_SIZE);
    for (let index = 0; index < this.runTables.length; index++) {
      words.set(this.runTables[index], index * RUN_TABLE_SIZE);
    }
    return words;
  }

  #getRunStart(length: number, shouldCreate: boolean): number {
    if (length < 8) return -1;
    for (let index = 0; index < this.runLengths.length; index++) {
      if (this.runLengths[index] === length) return index * RUN_TABLE_SIZE;
    }
    if (!shouldCreate || activeGetZeroRunTable === undefined) return -1;
    const table = activeGetZeroRunTable(length);
    if (table === undefined) return -1;
    this.runLengths.push(length);
    this.runTables.push(table);
    return (this.runTables.length - 1) * RUN_TABLE_SIZE;
  }

  #rebuildRanks(shouldCreate: boolean) {
    const count = this.count;
    if (this.words === 1) {
      fillRankByteTable(this.rankTable0, this.ranks, count, 0);
      if (count > 8) fillRankByteTable(this.rankTable1, this.ranks, count, 8);
      if (count > 16) fillRankByteTable(this.rankTable2, this.ranks, count, 16);
      if (count > 24) fillRankByteTable(this.rankTable3, this.ranks, count, 24);
    }
    for (let rank = 0; rank < count; rank++) {
      const id = this.order[rank];
      const base = id * 3;
      const byteLen = this.fpExt[base];
      this.rankFpLen[rank] = byteLen;
      this.rankFpExt[rank << 1] = this.fpExt[base + 1];
      this.rankFpExt[(rank << 1) | 1] = this.fpExt[base + 2];
      this.rankRuns[rank] = this.#getRunStart(byteLen, shouldCreate);
    }
  }

  ensureFingerprints(readValue: (plain: Plain) => unknown, runs: ZeroRuns) {
    this.readValue = readValue;
    let longest = 0;
    for (let id = 0; id < this.count; id++) {
      if (this.fpExt[id * 3] === 0 && activeGetExtension !== undefined) {
        const ext = activeGetExtension(readValue(this.records[id]));
        this.fpExt[id * 3] = ext[0];
        this.fpExt[id * 3 + 1] = ext[1];
        this.fpExt[id * 3 + 2] = ext[2];
      }
      const byteLen = this.fpExt[id * 3];
      addZeroRunLength(runs, byteLen);
      if (byteLen > longest) longest = byteLen;
    }
    this.#rebuildRanks(true);
    this.fpDirty = true;
    this.tablesVersion++;
    return longest;
  }

  #mark(filter: RecordFilter, id: number) {
    const record = this.records[id];
    const positions = filter.positions;
    const position = positions[positions.length === 1 ? 0 : Number(record[0])];
    if (record[position] === filter.value) filter.words[id >>> 5] |= 1 << (id & 31);
  }

  getFilter(positions: number[], value: Plain): number {
    const known = this.filters.findIndex(
      (filter) =>
        filter.value === value &&
        filter.positions.every((position, tag) => position === positions[tag]),
    );
    if (known !== -1) return known;
    const filter = { positions, value, words: new Int32Array(this.words) };
    for (let id = 0; id < this.count; id++) this.#mark(filter, id);
    return this.filters.push(filter) - 1;
  }

  #readField(column: RecordColumn, id: number) {
    const record = this.records[id];
    const positions = column.positions;
    const position = positions[positions.length === 1 ? 0 : Number(record[0])];
    const value = position === -1 ? MISSING_FIELD : Number(record[position]) - column.least;
    column.values[id] = value === (value | 0) ? value : MISSING_FIELD;
  }

  getColumn(positions: number[], least: number): number {
    const known = this.columns.findIndex(
      (column) =>
        column.least === least &&
        column.positions.every((position, tag) => position === positions[tag]),
    );
    if (known !== -1) return known;
    const column = { positions, least, values: new Int32Array(this.lens.length) };
    for (let id = 0; id < this.count; id++) this.#readField(column, id);
    return this.columns.push(column) - 1;
  }

  #addToTest(test: number, id: number) {
    const record = this.records[id];
    const positions = this.tests[test].positions;
    const position = positions[positions.length === 1 ? 0 : Number(record[0])];
    if (position === -1) return;
    const value = record[position];
    const row = this.tests[test].isMixed ? getTestRow(value) : Number(value) + TEST_ROW_START;
    const isHeld = Number.isInteger(row) && row > 0 && row < TEST_ROWS;
    if (!isHeld) throw TEST_WIDE;
    this.testTables[test * this.words + (id >>> 5)][row] |= 1 << (id & 31);
  }

  #checkGuard(guard: RecordGuard, id: number) {
    const record = this.records[id];
    const getItem = (positions: number[]) => {
      const position = positions[positions.length === 1 ? 0 : Number(record[0])];
      return position === -1 ? undefined : record[position];
    };
    const isRead = guard.tests.every((test) => getItem(test.positions) === test.value);
    if (isRead && getItem(guard.positions) === undefined) throw TEST_WIDE;
  }

  getTest(positions: number[], isMixed: boolean): number {
    const known = this.tests.findIndex((test) =>
      test.positions.every((position, tag) => position === positions[tag]),
    );
    if (known !== -1) return known * this.words;
    const test = this.tests.push({ positions, isMixed }) - 1;
    for (let index = 0; index < this.words; index++) {
      this.testTables.push(new Int32Array(TEST_ROWS));
    }
    for (let id = 0; id < this.count; id++) this.#addToTest(test, id);
    return test * this.words;
  }

  addGuard(guard: RecordGuard) {
    for (let id = 0; id < this.count; id++) this.#checkGuard(guard, id);
    this.guards.push(guard);
  }

  getField(column: number, id: number): number {
    const value = this.columns[column].values[id];
    if (value === MISSING_FIELD) throw DEOPT;
    return value;
  }

  #join(groups: RecordGroups, id: number) {
    const record = this.records[id];
    for (let index = 0; index < groups.members.length; index++) {
      const group = groups.first + index;
      for (const member of groups.members[index]) {
        const isSame =
          member.length === record.length &&
          member.every((item, position) => item === record[position]);
        if (!isSame) continue;
        this.groupWords[group * this.words + (id >>> 5)] |= 1 << (id & 31);
        this.groupMissing[group]--;
      }
    }
  }

  getGroups(members: Plain[][][]): number {
    const key = JSON.stringify(members);
    const known = this.groups.find((groups) => groups.key === key);
    if (known !== undefined) return known.first;
    const groups = { key, first: this.groupMissing.length, members };
    for (const group of members) {
      this.groupMissing.push(group.length);
      for (let index = 0; index < this.words; index++) this.groupWords.push(0);
    }
    for (let id = 0; id < this.count; id++) this.#join(groups, id);
    this.groups.push(groups);
    return groups.first;
  }

  countGroups(set: Plain[], first: number, count: number): number {
    const missing = this.groupMissing;
    const groupWords = this.groupWords;
    const words = this.words;
    let total = 0;
    for (let group = first; group < first + count; group++) {
      if (missing[group] !== 0) continue;
      let absent = 0;
      for (let index = 0; index < words; index++) {
        absent |= groupWords[group * words + index] & ~Number(set[index]);
      }
      if (absent === 0) total++;
    }
    return total;
  }

  countMaskGroups(mask: number, first: number, count: number): number {
    const missing = this.groupMissing;
    const groupWords = this.groupWords;
    let total = 0;
    for (let group = first; group < first + count; group++) {
      if ((groupWords[group] & ~mask) === 0 && missing[group] === 0) total++;
    }
    return total;
  }

  #insert(record: Plain[], hash: number): number {
    const isFull = this.count >= (this.words === 1 ? MASK_BITS : this.words * 32);
    if (this.frozen || isFull || this.#compare === undefined) throw REC_WIDE;
    const id = this.count++;
    const length = record.length;
    for (const item of record) this.isMixed ||= typeof item === "number" && item >= ATOM_BASE;
    this.records.push(record);
    this.lens[id] = length;
    for (const filter of this.filters) this.#mark(filter, id);
    for (const column of this.columns) this.#readField(column, id);
    for (let test = 0; test < this.tests.length; test++) this.#addToTest(test, id);
    for (const guard of this.guards) this.#checkGuard(guard, id);
    for (const groups of this.groups) this.#join(groups, id);
    const base = id * this.maxLen;
    for (let index = 0; index < length; index++) this.keys[base + index] = toKeyInt(record[index]);
    const slotMask = this.slots.length - 1;
    let slot = hash & slotMask;
    while (this.slots[slot] !== -1) slot = (slot + 1) & slotMask;
    this.slots[slot] = id;
    this.#addToFastTables(record, id);
    let position = id;
    while (position > 0 && this.#compare(record, this.records[this.order[position - 1]]) < 0) {
      const moved = this.order[position - 1];
      this.order[position] = moved;
      this.ranks[moved] = position;
      position--;
    }
    this.order[position] = id;
    this.ranks[id] = position;
    if (this.readValue !== undefined && activeGetExtension !== undefined) {
      const ext = activeGetExtension(this.readValue(record));
      this.fpExt[id * 3] = ext[0];
      this.fpExt[id * 3 + 1] = ext[1];
      this.fpExt[id * 3 + 2] = ext[2];
    }
    this.#rebuildRanks(true);
    this.fpDirty = true;
    this.tablesVersion++;
    return id;
  }

  lookup(record: Plain[]): number {
    const length = record.length;
    let hash = length;
    for (let index = 0; index < length; index++) {
      hash = Math.imul(hash ^ toKeyInt(record[index]), 0x01000193);
    }
    const slots = this.slots;
    const slotMask = slots.length - 1;
    const keys = this.keys;
    const lens = this.lens;
    const stride = this.maxLen;
    for (let slot = hash & slotMask; ; slot = (slot + 1) & slotMask) {
      const id = slots[slot];
      if (id === -1) return -1;
      if (lens[id] !== length) continue;
      const base = id * stride;
      let match = true;
      for (let index = 0; index < length; index++) {
        if (keys[base + index] !== toKeyInt(record[index])) {
          match = false;
          break;
        }
      }
      if (match && (!this.isMixed || areItemsSame(this.records[id], record))) return id;
    }
  }

  lookup2(first: Plain, second: Plain): number {
    const firstKey = toKeyInt(first);
    const secondKey = toKeyInt(second);
    const hash = Math.imul(Math.imul(2 ^ firstKey, 0x01000193) ^ secondKey, 0x01000193);
    const slots = this.slots;
    const slotMask = slots.length - 1;
    const keys = this.keys;
    const lens = this.lens;
    const stride = this.maxLen;
    for (let slot = hash & slotMask; ; slot = (slot + 1) & slotMask) {
      const id = slots[slot];
      if (id === -1) return -1;
      const base = id * stride;
      if (lens[id] === 2 && keys[base] === firstKey && keys[base + 1] === secondKey) return id;
    }
  }

  lookup3(first: Plain, second: Plain, third: Plain): number {
    const firstKey = toKeyInt(first);
    const secondKey = toKeyInt(second);
    const thirdKey = toKeyInt(third);
    const hash = Math.imul(
      Math.imul(Math.imul(3 ^ firstKey, 0x01000193) ^ secondKey, 0x01000193) ^ thirdKey,
      0x01000193,
    );
    const slots = this.slots;
    const slotMask = slots.length - 1;
    const keys = this.keys;
    const lens = this.lens;
    const stride = this.maxLen;
    for (let slot = hash & slotMask; ; slot = (slot + 1) & slotMask) {
      const id = slots[slot];
      if (id === -1) return -1;
      const base = id * stride;
      if (
        lens[id] === 3 &&
        keys[base] === firstKey &&
        keys[base + 1] === secondKey &&
        keys[base + 2] === thirdKey
      ) {
        return id;
      }
    }
  }

  getId(record: Plain[]): number {
    const known = this.lookup(record);
    if (known !== -1) return known;
    const length = record.length;
    let hash = length;
    for (let index = 0; index < length; index++) {
      hash = Math.imul(hash ^ toKeyInt(record[index]), 0x01000193);
    }
    return this.#insert(record, hash);
  }

  withRecord(set: Plain[], record: Plain[]): Plain[] {
    return this.withId(set, this.getId(record));
  }

  withId(set: Plain[], id: number): Plain[] {
    const word = Number(set[id >>> 5]) | 0;
    const joined = word | (1 << (id & 31));
    if (joined === word) return set;
    const words = set.slice();
    words[id >>> 5] = joined;
    return words;
  }

  withoutRecord(set: Plain[], record: Plain[]): Plain[] {
    const id = this.lookup(record);
    if (id === -1) return set;
    const word = Number(set[id >>> 5]) | 0;
    const rest = word & ~(1 << (id & 31));
    if (rest === word) return set;
    const words = set.slice();
    words[id >>> 5] = rest;
    return words;
  }

  withRecords(set: Plain[], records: Plain[]): Plain[] {
    let words = set;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!Array.isArray(record)) throw REC_WIDE;
      const id = this.getId(record);
      const word = Number(words[id >>> 5]) | 0;
      const joined = word | (1 << (id & 31));
      if (joined === word) continue;
      if (words === set) words = set.slice();
      words[id >>> 5] = joined;
    }
    return words;
  }

  withoutRecords(set: Plain[], records: Plain[]): Plain[] {
    let words = set;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!Array.isArray(record)) throw REC_WIDE;
      const id = this.lookup(record);
      if (id === -1) continue;
      const word = Number(words[id >>> 5]) | 0;
      const rest = word & ~(1 << (id & 31));
      if (rest === word) continue;
      if (words === set) words = set.slice();
      words[id >>> 5] = rest;
    }
    return words;
  }

  hasRecord(set: Plain[], record: Plain[]): boolean {
    return this.hasId(set, this.lookup(record));
  }

  hasId(set: Plain[], id: number): boolean {
    return id !== -1 && ((Number(set[id >>> 5]) >>> (id & 31)) & 1) !== 0;
  }

  pack(records: Plain[]): Plain[] {
    const words: number[] = [];
    for (let index = 0; index < this.words; index++) words.push(0);
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!Array.isArray(record)) throw REC_WIDE;
      const id = this.getId(record);
      words[id >>> 5] |= 1 << (id & 31);
    }
    return words;
  }

  packKnown(records: Plain[]): Plain[] {
    const words: number[] = [];
    for (let index = 0; index < this.words; index++) words.push(0);
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!Array.isArray(record)) throw REC_WIDE;
      const id = this.lookup(record);
      if (id !== -1) words[id >>> 5] |= 1 << (id & 31);
    }
    return words;
  }

  rankWords(set: Plain[], ranked: Int32Array): number {
    const ranks = this.ranks;
    ranked.fill(0);
    let count = 0;
    for (let index = 0; index < ranked.length; index++) {
      for (let rest = Number(set[index]) | 0; rest !== 0; rest &= rest - 1) {
        const rank = ranks[(index << 5) + 31 - Math.clz32(rest & -rest)];
        ranked[rank >>> 5] |= 1 << (rank & 31);
        count++;
      }
    }
    return count;
  }

  /** The records of a set in TLC's order. */
  expand(set: Plain[]): Plain[] {
    this.rankWords(set, this.ranked);
    return this.#getRanked();
  }

  /** The ids of the records of a set that a filter keeps, in TLC's order. */
  selectIds(set: Plain[], filter: number): number[] {
    const ids: number[] = [];
    this.writeIds(set, filter, ids);
    return ids;
  }

  writeIds(set: Plain[], filter: number, ids: Int32Array | number[]): number {
    const words = this.filters[filter].words;
    const ranks = this.ranks;
    const ranked = this.ranked;
    ranked.fill(0);
    for (let index = 0; index < ranked.length; index++) {
      for (let rest = Number(set[index]) & words[index]; rest !== 0; rest &= rest - 1) {
        const rank = ranks[(index << 5) + 31 - Math.clz32(rest & -rest)];
        ranked[rank >>> 5] |= 1 << (rank & 31);
      }
    }
    const order = this.order;
    let count = 0;
    for (let index = 0; index < ranked.length; index++) {
      for (let rest = ranked[index]; rest !== 0; rest &= rest - 1) {
        ids[count++] = order[(index << 5) + 31 - Math.clz32(rest & -rest)];
      }
    }
    return count;
  }

  copyIds(ids: Int32Array, count: number): number[] {
    return Array.from(ids.subarray(0, count));
  }

  countRecords(set: Plain[]): number {
    let count = 0;
    for (let index = 0; index < this.words; index++) count += countBits(Number(set[index]) | 0);
    return count;
  }

  getRecords(set: Plain[]): Plain[] {
    const items: Plain[] = [];
    for (let index = 0; index < this.words; index++) {
      for (let rest = Number(set[index]) | 0; rest !== 0; rest &= rest - 1) {
        items.push(this.records[(index << 5) + 31 - Math.clz32(rest & -rest)]);
      }
    }
    return items;
  }

  subtract(set: Plain[], other: Plain[]): Plain[] {
    const items: Plain[] = [];
    for (let index = 0; index < this.words; index++) {
      for (let rest = Number(set[index]) & ~Number(other[index]); rest !== 0; rest &= rest - 1) {
        items.push(this.records[(index << 5) + 31 - Math.clz32(rest & -rest)]);
      }
    }
    return items;
  }

  #getRanked(): Plain[] {
    const ranked = this.ranked;
    const items: Plain[] = [];
    const order = this.order;
    const records = this.records;
    for (let index = 0; index < ranked.length; index++) {
      for (let rest = ranked[index]; rest !== 0; rest &= rest - 1) {
        items.push(records[order[(index << 5) + 31 - Math.clz32(rest & -rest)]]);
      }
    }
    return items;
  }

  has(mask: number, record: Plain[]): boolean {
    if (mask === 0) return false;
    const id = this.lookup(record);
    return id !== -1 && ((mask >>> id) & 1) !== 0;
  }

  has2(mask: number, first: Plain, second: Plain): boolean {
    if (mask === 0) return false;
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 32
    ) {
      return (mask & this.fast2[(first << 5) | second]) !== 0;
    }
    const id = this.lookup2(first, second);
    return id !== -1 && ((mask >>> id) & 1) !== 0;
  }

  has3(mask: number, first: Plain, second: Plain, third: Plain): boolean {
    if (mask === 0) return false;
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      typeof third === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 16 &&
      third >>> 0 < 16
    ) {
      return (mask & this.fast3[(first << 8) | (second << 4) | third]) !== 0;
    }
    const id = this.lookup3(first, second, third);
    return id !== -1 && ((mask >>> id) & 1) !== 0;
  }

  maskOf(record: Plain[]): number {
    const id = this.lookup(record);
    return id === -1 ? 0 : 1 << id;
  }

  maskOf2(first: Plain, second: Plain): number {
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 32
    ) {
      return this.fast2[(first << 5) | second];
    }
    const id = this.lookup2(first, second);
    return id === -1 ? 0 : 1 << id;
  }

  maskOf3(first: Plain, second: Plain, third: Plain): number {
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      typeof third === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 16 &&
      third >>> 0 < 16
    ) {
      return this.fast3[(first << 8) | (second << 4) | third];
    }
    const id = this.lookup3(first, second, third);
    return id === -1 ? 0 : 1 << id;
  }

  bit(record: Plain[]): number {
    const existing = this.lookup(record);
    if (existing !== -1) return 1 << existing;
    const length = record.length;
    let hash = length;
    for (let index = 0; index < length; index++) {
      hash = Math.imul(hash ^ toKeyInt(record[index]), 0x01000193);
    }
    return 1 << this.#insert(record, hash);
  }

  bit2(first: Plain, second: Plain): number {
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 32
    ) {
      const bit = this.fast2[(first << 5) | second];
      if (bit !== 0) return bit;
    }
    const existing = this.lookup2(first, second);
    if (existing !== -1) return 1 << existing;
    const hash = Math.imul(
      Math.imul(2 ^ toKeyInt(first), 0x01000193) ^ toKeyInt(second),
      0x01000193,
    );
    return 1 << this.#insert([first, second], hash);
  }

  bit3(first: Plain, second: Plain, third: Plain): number {
    if (
      typeof first === "number" &&
      typeof second === "number" &&
      typeof third === "number" &&
      first >>> 0 < 4 &&
      second >>> 0 < 16 &&
      third >>> 0 < 16
    ) {
      const bit = this.fast3[(first << 8) | (second << 4) | third];
      if (bit !== 0) return bit;
    }
    const existing = this.lookup3(first, second, third);
    if (existing !== -1) return 1 << existing;
    const hash = Math.imul(
      Math.imul(Math.imul(3 ^ toKeyInt(first), 0x01000193) ^ toKeyInt(second), 0x01000193) ^
        toKeyInt(third),
      0x01000193,
    );
    return 1 << this.#insert([first, second, third], hash);
  }

  rankMask(mask: number): number {
    return mask < 256
      ? this.rankTable0[mask]
      : mask < 65536
        ? this.rankTable0[mask & 255] | this.rankTable1[mask >>> 8]
        : this.rankTable0[mask & 255] |
          this.rankTable1[(mask >>> 8) & 255] |
          this.rankTable2[(mask >>> 16) & 255] |
          this.rankTable3[mask >>> 24];
  }

  getFirstId(mask: number): number {
    const ranked = this.rankMask(mask);
    return this.order[31 - Math.clz32(ranked & -ranked)];
  }

  bitIds(mask: number): number[] {
    const ranked = this.rankMask(mask);
    const ids: number[] = [];
    const order = this.order;
    for (let rest = ranked; rest !== 0; rest &= rest - 1) {
      ids.push(order[31 - Math.clz32(rest & -rest)]);
    }
    return ids;
  }

  elements(mask: number): Plain[] {
    const ranked = this.rankMask(mask);
    const items: Plain[] = [];
    const order = this.order;
    const records = this.records;
    for (let rest = ranked; rest !== 0; rest &= rest - 1) {
      items.push(records[order[31 - Math.clz32(rest & -rest)]]);
    }
    return items;
  }

  compareMasks(left: number, right: number): number {
    if (left === right) return 0;
    return HELPERS.compareMasks(this.rankMask(left), this.rankMask(right));
  }

  subsetMasks(mask: number): number[] {
    const bits = this.bitIds(mask);
    return getSelections(bits.length).map((selection) => getSubsetMask(bits, selection));
  }
}

export const hashPlain = (plain: Plain): number => {
  if (!Array.isArray(plain)) return plain === true ? 1 : plain === false ? 0 : plain;
  let hash = plain.length;
  for (const item of plain) hash = Math.imul(hash ^ hashPlain(item), 0x01000193);
  return hash;
};

export const isSame = (left: Plain, right: Plain): boolean => {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const leftItem = left[index];
    const rightItem = right[index];
    if (leftItem !== rightItem && !isSame(leftItem, rightItem)) return false;
  }
  return true;
};

export const isKeyClash = (left: number[], right: number[]) =>
  left.length === right.length && left.length > 0 && left[0] >= ATOM_BASE !== right[0] >= ATOM_BASE;

export const getSubSeqLength = (target: Plain[], start: number, end: number) => {
  if (start > end) return 0;
  if (start < 1 || start > target.length || end > target.length) throw DEOPT;
  return end - start + 1;
};

export const checkInteger = (value: number) =>
  value > MAXIMUM_INTEGER || value < MINIMUM_INTEGER ? HELPERS.deopt() : value;

export const createArena = (): Arena => {
  const page = new Uint8Array(FIRST_PAGE_SIZE);
  return {
    pages: [page],
    ends: [],
    spares: [],
    data: page,
    words: new Int32Array(page.buffer),
    size: 0,
    start: 0,
  };
};

/** Goes on in a new page, which has room for the state that the arena is writing and for more bytes after it. */
export const addPage = (arena: Arena, more = RESERVED_BYTES) => {
  const length = arena.size - arena.start;
  const least = length + more;
  if (least > PAGE_SIZE) throw DEOPT;
  let size = Math.min(Math.max(arena.data.length, FIRST_PAGE_SIZE) * 2, PAGE_SIZE);
  while (size < least) size *= 2;
  const spare = arena.spares.pop();
  const page = spare !== undefined && spare.length >= least ? spare : new Uint8Array(size);
  page.set(arena.data.subarray(arena.start, arena.size));
  arena.ends.push(arena.start);
  arena.pages.push(page);
  arena.data = page;
  arena.words = new Int32Array(page.buffer);
  arena.start = 0;
  arena.size = length;
};

export const writeVarint = (data: Uint8Array, offset: number, value: number) => {
  let zigzag = ((value << 1) ^ (value >> 31)) >>> 0;
  let cursor = offset;
  data[cursor++] = 128 | (zigzag & 127);
  zigzag >>>= 7;
  while (zigzag >= 128) {
    data[cursor++] = 128 | (zigzag & 127);
    zigzag >>>= 7;
  }
  data[cursor++] = zigzag;
  return cursor;
};

export const getNextSelection = (selection: number, all: number) => {
  const rest = ~selection & all;
  const lowest = rest & -rest;
  const ripple = rest + lowest;
  return ~((((ripple ^ rest) >>> 2) / lowest) | ripple) & all;
};

export const getSelections = (count: number) => {
  if (count > MAXIMUM_SUBSET_BASE || 2 ** count > activeGetMaximumSetSize()) throw DEOPT;
  const all = (1 << count) - 1;
  const selections = [0];
  for (let size = 1; size <= count; size++) {
    const last = (1 << size) - 1;
    let selection = last << (count - size);
    selections.push(selection);
    while (selection !== last) {
      selection = getNextSelection(selection, all);
      selections.push(selection);
    }
  }
  return selections;
};

export const getSubsetOf = (base: Plain[], selection: number) => {
  const subset: Plain[] = [];
  for (let rest = selection; rest !== 0;) {
    const bit = 31 - Math.clz32(rest);
    subset.push(base[base.length - 1 - bit]);
    rest ^= 1 << bit;
  }
  return subset;
};

export const getSubsetMask = (bits: number[], selection: number) => {
  let subset = 0;
  for (let rest = selection; rest !== 0; rest &= rest - 1) {
    subset |= 1 << bits[bits.length - 1 - (31 - Math.clz32(rest & -rest))];
  }
  return subset;
};

export const getBits = (mask: number) => {
  const bits: number[] = [];
  for (let bit = 0; bit < MASK_BITS; bit++) {
    if ((mask & (1 << bit)) !== 0) bits.push(bit);
  }
  return bits;
};

export const advanceOdometer = (positions: Int32Array, base: number) => {
  for (let index = positions.length - 1; index >= 0; index--) {
    positions[index]++;
    if (positions[index] < base) return true;
    positions[index] = 0;
  }
  return false;
};

export const mixHash = (hash: number) => {
  const mixed = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  const remixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  return remixed ^ (remixed >>> 16);
};

export const hashWords = (words: Int32Array, start: number, end: number, hash: Int32Array) => {
  let first = 0x811c9dc5;
  let second = 0x9747b28c;
  for (let index = start; index < end; index++) {
    const word = words[index];
    const firstWord = Math.imul(word, 0xcc9e2d51);
    first ^= Math.imul((firstWord << 15) | (firstWord >>> 17), 0x1b873593);
    first = (Math.imul((first << 13) | (first >>> 19), 5) + 0xe6546b64) | 0;
    const secondWord = Math.imul(word, 0x85ebca77);
    second ^= Math.imul((secondWord << 13) | (secondWord >>> 19), 0xc2b2ae3d);
    second = (Math.imul((second << 17) | (second >>> 15), 9) + 0x27d4eb2f) | 0;
  }
  hash[0] = mixHash(first ^ (end - start));
  hash[1] = mixHash(second ^ (end - start));
};

export const hashBytes = (
  data: Uint8Array,
  start: number,
  end: number,
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  let first = firstSeed | 0;
  let second = secondSeed | 0;
  let index = start;
  for (; index + 4 <= end; index += 4) {
    const word =
      data[index] | (data[index + 1] << 8) | (data[index + 2] << 16) | (data[index + 3] << 24);
    const firstWord = Math.imul(word, 0xcc9e2d51);
    first ^= Math.imul((firstWord << 15) | (firstWord >>> 17), 0x1b873593);
    first = (Math.imul((first << 13) | (first >>> 19), 5) + 0xe6546b64) | 0;
    const secondWord = Math.imul(word, 0x85ebca77);
    second ^= Math.imul((secondWord << 13) | (secondWord >>> 19), 0xc2b2ae3d);
    second = (Math.imul((second << 17) | (second >>> 15), 9) + 0x27d4eb2f) | 0;
  }
  let tail = 0;
  for (let shift = 0; index < end; index++, shift += 8) tail |= data[index] << shift;
  const firstTail = Math.imul(tail, 0xcc9e2d51);
  first ^= Math.imul((firstTail << 15) | (firstTail >>> 17), 0x1b873593);
  const secondTail = Math.imul(tail, 0x85ebca77);
  second ^= Math.imul((secondTail << 13) | (secondTail >>> 19), 0xc2b2ae3d);
  hash[0] = mixHash(first ^ (end - start));
  hash[1] = mixHash(second ^ (end - start));
};

export const hashIntArray = (
  items: number[],
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  let first = firstSeed | 0;
  let second = secondSeed | 0;
  const length = items.length;
  for (let index = 0; index < length; index++) {
    const word = items[index] | 0;
    first = Math.imul(first ^ (first >>> 15) ^ word, 0x9e3779b1);
    second = Math.imul(second ^ (second >>> 13) ^ word, 0x85ebca77);
  }
  hash[0] = mixHash(first ^ length);
  hash[1] = mixHash(second ^ length ^ (first >>> 16));
};

export const hashBoolArray = (
  items: boolean[],
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  let first = firstSeed | 0;
  let second = secondSeed | 0;
  const length = items.length;
  for (let index = 0; index < length; index++) {
    const word = items[index] ? 1 : 0;
    first = Math.imul(first ^ (first >>> 15) ^ word, 0x9e3779b1);
    second = Math.imul(second ^ (second >>> 13) ^ word, 0x85ebca77);
  }
  hash[0] = mixHash(first ^ length);
  hash[1] = mixHash(second ^ length ^ (first >>> 16));
};

export const hashIntMatrix = (
  rows: number[][],
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  let first = firstSeed | 0;
  let second = secondSeed | 0;
  const count = rows.length;
  for (let rowIndex = 0; rowIndex < count; rowIndex++) {
    const row = rows[rowIndex];
    const rowLength = row.length;
    first = Math.imul(first ^ (first >>> 15) ^ rowLength, 0x9e3779b1);
    second = Math.imul(second ^ (second >>> 13) ^ rowLength, 0x85ebca77);
    for (let index = 0; index < rowLength; index++) {
      const word = row[index] | 0;
      first = Math.imul(first ^ (first >>> 15) ^ word, 0x9e3779b1);
      second = Math.imul(second ^ (second >>> 13) ^ word, 0x85ebca77);
    }
  }
  hash[0] = mixHash(first ^ count);
  hash[1] = mixHash(second ^ count ^ (first >>> 16));
};

const getArrangementRank = (arrangement: Int32Array, starts: Int32Array) => {
  const orbitCount = (starts.length - 1) | 0;
  let rank = 0;
  for (let orbit = 0; orbit < orbitCount; orbit++) {
    const end = starts[(orbit + 1) | 0] | 0;
    for (let index = starts[orbit] | 0; index < end; index = (index + 1) | 0) {
      const place = arrangement[index] | 0;
      let smaller = 0;
      for (let later = (index + 1) | 0; later < end; later = (later + 1) | 0) {
        if (arrangement[later] < place) smaller = (smaller + 1) | 0;
      }
      rank = (Math.imul(rank, (end - index) | 0) + smaller) | 0;
    }
  }
  return rank;
};

const permuteTies = (sums: Int32Array, order: Int32Array, starts: Int32Array) => {
  for (let orbit = starts.length - 2; orbit >= 0; orbit--) {
    for (let end = starts[orbit + 1]; end > starts[orbit];) {
      let start = end - 1;
      while (start > starts[orbit] && sums[order[start - 1]] === sums[order[end - 1]]) start--;
      if (end - start > 1 && advancePermutation(order, start, end)) return true;
      end = start;
    }
  }
  return false;
};

export const getFullOrbits = (preimages: Int32Array[]): Orbits | undefined => {
  if (preimages.length < MINIMUM_SORTED_IMAGES) return undefined;
  const moved = preimages[0];
  const orbits = getOrbits(moved, preimages);
  const positions = orbits.flat();
  const starts = new Int32Array(orbits.length + 1);
  for (let index = 0; index < orbits.length; index++) {
    const orbit = orbits[index];
    starts[index + 1] = starts[index] + orbit.length;
  }
  const count = countOrbitPermutations(orbits);
  if (count !== preimages.length) return undefined;
  const images = new Int32Array(count).fill(-1);
  for (let image = 0; image < preimages.length; image++) {
    const preimage = preimages[image];
    const arrangement = Int32Array.from(positions, (position) => preimage[position]);
    images[getArrangementRank(arrangement, starts)] = image;
  }
  if (images.includes(-1)) return undefined;
  const atoms = Int32Array.from(positions, (position) => moved[position]);
  return { atoms, starts, order: new Int32Array(atoms.length), images, first: 0 };
};

const SHORT_SEQUENCE = 16;
const SEQUENCE_KEYS = Array.from({ length: SHORT_SEQUENCE }, (_keys, last) =>
  Array.from({ length: last + 1 }, (_key, index): Plain => index + 1),
);

export const HELPERS = {
  hashWords,
  hashBytes,
  hashIntArray,
  hashBoolArray,
  hashIntMatrix,
  setAt: <Item>(source: Item[], index: number, value: Item) => {
    if (index < 0 || index >= source.length) throw DEOPT;
    if (source[index] === value) return source;
    const copy = source.slice();
    copy[index] = value;
    return copy;
  },
  EMPTY: Object.freeze([]),
  subsets: (base: Plain[]) =>
    getSelections(base.length).map((selection) => getSubsetOf(base, selection)),
  subsetOf: getSubsetOf,
  subsetMask: getSubsetMask,
  nextSelection: getNextSelection,
  selectionCount: (base: unknown[]) => {
    if (base.length > MAXIMUM_SELECTION_BITS) throw DEOPT;
    return base.length;
  },
  bits: getBits,
  findSmallestImages: (sums: Int32Array, orbits: Orbits, tied: Int32Array) => {
    const order = orbits.order;
    const starts = orbits.starts;
    const atoms = orbits.atoms;
    const orbitCount = (starts.length - 1) | 0;
    let isTied = true;
    let hasTies = false;
    for (let orbit = 0; orbit < orbitCount; orbit++) {
      const start = starts[orbit] | 0;
      const end = starts[(orbit + 1) | 0] | 0;
      const firstSum = sums[atoms[start]] | 0;
      for (let index = start; index < end; index = (index + 1) | 0) {
        const atom = atoms[index] | 0;
        const sum = sums[atom] | 0;
        if (sum !== firstSum) isTied = false;
        let position = index;
        while (position > start) {
          const before = (position - 1) | 0;
          const previous = order[before] | 0;
          const previousSum = sums[previous] | 0;
          if (previousSum < sum) break;
          if (previousSum === sum) {
            hasTies = true;
            if (previous < atom) break;
          }
          order[position] = previous;
          position = before;
        }
        order[position] = atom;
      }
    }
    const images = orbits.images;
    if (isTied) {
      const last = (images.length - 1) | 0;
      for (let image = 0; image < last; image++) tied[image] = image;
      orbits.first = 0;
      return last;
    }
    if (!hasTies) {
      const image = images[getArrangementRank(order, starts)] | 0;
      orbits.first = image;
      if (image === 0) return 0;
      tied[0] = (image - 1) | 0;
      return 1;
    }
    let ties = 0;
    orbits.first = -1;
    do {
      const image = images[getArrangementRank(order, starts)] | 0;
      if (image === 0) orbits.first = 0;
      else tied[ties++] = image - 1;
    } while (permuteTies(sums, order, starts));
    if (orbits.first === -1) orbits.first = tied[0] + 1;
    return ties;
  },
  compareSignatures: (sums: Int32Array, left: Int32Array, right: Int32Array) => {
    for (let index = 0; index < left.length; index++) {
      const difference = sums[left[index]] - sums[right[index]];
      if (difference !== 0) return difference;
    }
    return 0;
  },
  compareBytes: (data: Uint8Array, start: number, end: number, other: Uint8Array, from: number) => {
    for (let index = start; index < end; index++) {
      const difference = data[index] - other[from + index - start];
      if (difference !== 0) return difference;
    }
    return 0;
  },
  compareAtomImage: (
    ranks: Int32Array,
    image: Int32Array,
    scratch: Int32Array,
    set: number[],
    other: number[],
  ) => {
    if (set.length !== other.length) return set.length - other.length;
    let moves = 0;
    for (let index = 0; index < set.length; index++) {
      const rank = ranks[image[set[index]]];
      let position = index;
      for (; position > 0 && rank < scratch[position - 1]; position--) {
        scratch[position] = scratch[position - 1];
      }
      scratch[position] = rank;
      moves += index - position;
      if (moves > set.length * MAXIMUM_MOVES_PER_ELEMENT) {
        for (let rest = index + 1; rest < set.length; rest++)
          scratch[rest] = ranks[image[set[rest]]];
        scratch.subarray(0, set.length).sort();
        break;
      }
    }
    for (let index = 0; index < set.length; index++) {
      const difference = scratch[index] - ranks[other[index]];
      if (difference !== 0) return difference;
    }
    return 0;
  },
  sortSeq: (sequence: Plain[], isBefore: (left: Plain, right: Plain) => boolean) => {
    const sorted = sequence.slice();
    for (let index = 1; index < sorted.length; index++) {
      const element = sorted[index];
      let position = index;
      for (; position > 0 && isBefore(element, sorted[position - 1]); position--) {
        sorted[position] = sorted[position - 1];
      }
      sorted[position] = element;
    }
    return sorted;
  },
  subsetMasks: (mask: number) => {
    const bits = getBits(mask);
    return getSelections(bits.length).map((selection) => getSubsetMask(bits, selection));
  },
  rankMask: (ranks: Int32Array, mask: number) => {
    let out = 0;
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      out |= 1 << ranks[31 - Math.clz32(rest & -rest)];
    }
    return out;
  },
  strBits: (ranks: Int32Array, order: Int32Array, mask: number) => {
    const ranked = HELPERS.rankMask(ranks, mask);
    const elements: number[] = [];
    for (let rest = ranked; rest !== 0; rest &= rest - 1) {
      elements.push(order[31 - Math.clz32(rest & -rest)]);
    }
    return elements;
  },
  compareStrMasks: (ranks: Int32Array, left: number, right: number) => {
    if (left === right) return 0;
    return HELPERS.compareMasks(HELPERS.rankMask(ranks, left), HELPERS.rankMask(ranks, right));
  },
  subsetStrMasks: (ranks: Int32Array, order: Int32Array, mask: number) => {
    const bits = HELPERS.strBits(ranks, order, mask);
    return getSelections(bits.length).map((selection) => getSubsetMask(bits, selection));
  },
  allInMask: (items: number[], mask: number) => {
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (item < 0 || item >= MASK_BITS || ((mask >>> item) & 1) === 0) return false;
    }
    return true;
  },
  allPackedInMask: (
    packed: number,
    length: number,
    bits: number,
    fieldMask: number,
    setMask: number,
  ) => {
    for (let index = 0, shift = 0; index < length; index++, shift += bits) {
      const item = (packed >>> shift) & fieldMask;
      if (item >= MASK_BITS || ((setMask >>> item) & 1) === 0) return false;
    }
    return true;
  },
  packGet: (packed: number, index: number, length: number, bits: number, mask: number) => {
    if (index < 0 || index >= length) return HELPERS.deopt();
    return (packed >>> (index * bits)) & mask;
  },
  packGetBool: (packed: number, index: number, length: number) => {
    if (index < 0 || index >= length) return HELPERS.deopt();
    return ((packed >>> index) & 1) !== 0;
  },
  packSet: (
    packed: number,
    index: number,
    value: number,
    length: number,
    bits: number,
    mask: number,
  ) => {
    if (index < 0 || index >= length) return HELPERS.deopt();
    if (value < 0 || value > mask) return HELPERS.fnWide();
    const shift = index * bits;
    return (packed & ~(mask << shift)) | (value << shift);
  },
  packSetBool: (packed: number, index: number, value: boolean, length: number) => {
    if (index < 0 || index >= length) return HELPERS.deopt();
    return value ? packed | (1 << index) : packed & ~(1 << index);
  },
  packPick: (
    elements: Plain[],
    positions: Int32Array,
    bits: number,
    mask: number,
    isBool: boolean,
  ) => {
    let packed = 0;
    if (isBool) {
      for (let index = 0; index < positions.length; index++) {
        if (elements[positions[index]]) packed |= 1 << index;
      }
      return packed;
    }
    for (let index = 0; index < positions.length; index++) {
      const value = Number(elements[positions[index]]);
      if (value < 0 || value > mask) return HELPERS.fnWide();
      packed |= value << (index * bits);
    }
    return packed;
  },
  join: (atoms: AtomTexts, left: number, right: number) => {
    const leftText = atoms.texts[left];
    const rightText = atoms.texts[right];
    if (leftText === undefined || rightText === undefined) throw DEOPT;
    const text = leftText + rightText;
    const id = atoms.ids.get(text);
    if (id === undefined) throw new NewString(text);
    return id;
  },
  textLength: (atoms: AtomTexts, atom: number) => {
    const text = atoms.texts[atom];
    if (text === undefined) throw DEOPT;
    return text.length;
  },
  fnWide: (): never => {
    throw FN_WIDE;
  },
  intervalEnd: (elements: Plain[]) => {
    if (elements.every((element, index) => element === index + 1)) return elements.length;
    throw SPARSE;
  },
  countFunctions: (elements: Plain[], low: number, high: number) =>
    elements.length ** Math.max(0, high - low + 1),
  odometer: (elements: Plain[], low: number, high: number) => {
    const length = Math.max(0, high - low + 1);
    if ((length > 0 && low !== 1) || length > MAXIMUM_ARRAY_LENGTH) throw DEOPT;
    if (elements.length ** length > getMaximumListedValues()) throw DEOPT;
    return length > 0 && elements.length === 0 ? undefined : new Int32Array(length);
  },
  pick: (elements: Plain[], positions: Int32Array) => {
    // eslint-disable-next-line unicorn/no-new-array
    const sequence = new Array<Plain>(positions.length);
    for (let index = 0; index < positions.length; index++) {
      sequence[index] = elements[positions[index]];
    }
    return sequence;
  },
  advance: (positions: Int32Array<ArrayBuffer>, base: number) =>
    advanceOdometer(positions, base) ? positions : undefined,
  pickFirst: (elements: Plain[], positions: Int32Array | undefined) =>
    positions === undefined ? [] : HELPERS.pick(elements, positions),
  advanceItems: (positions: Int32Array<ArrayBuffer>, elements: Plain[], picked: Plain[]) => {
    for (let index = positions.length - 1; index >= 0; index--) {
      const next = positions[index] + 1;
      if (next < elements.length) {
        positions[index] = next;
        picked[index] = elements[next];
        return positions;
      }
      positions[index] = 0;
      picked[index] = elements[0];
    }
    return undefined;
  },
  sequences: (elements: Plain[], low: number, high: number) => {
    const sequences: Plain[][] = [];
    for (
      let positions = HELPERS.odometer(elements, low, high);
      positions !== undefined;
      positions = HELPERS.advance(positions, elements.length)
    ) {
      sequences.push(HELPERS.pick(elements, positions));
    }
    return sequences;
  },
  same: isSame,
  isKeyClash,
  sameScalars: (left: Plain[], right: Plain[]) => {
    if (left === right) return true;
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  },
  countShared: (left: Plain[], right: Plain[]): number => {
    const length = Math.min(left.length, right.length);
    let index = 0;
    while (index < length && left[index] === right[index]) index++;
    return index;
  },
  countKept: (items: Plain[], earlier: Plain[]): number => {
    const shift = earlier.length > 1 && items.length > 0 && items[0] === earlier[1] ? 1 : 0;
    const length = Math.min(items.length, earlier.length - shift);
    let index = 0;
    while (index < length && items[index] === earlier[index + shift]) index++;
    return index;
  },
  deopt: (): never => {
    throw DEOPT;
  },
  tail: (target: Plain[]) => (target.length === 0 ? HELPERS.deopt() : target.slice(1)),
  subSeq: (target: Plain[], start: number, end: number) =>
    start === 1 && end === target.length
      ? target
      : target.slice(start - 1, start - 1 + getSubSeqLength(target, start, end)),
  sameSubSeqs: (
    left: Plain[],
    leftStart: number,
    leftEnd: number,
    right: Plain[],
    rightStart: number,
    rightEnd: number,
  ) => {
    const length = getSubSeqLength(left, leftStart, leftEnd);
    if (length !== getSubSeqLength(right, rightStart, rightEnd)) return false;
    for (let index = 0; index < length; index++) {
      if (!isSame(left[leftStart - 1 + index], right[rightStart - 1 + index])) return false;
    }
    return true;
  },
  append: (target: Plain[], element: Plain) => {
    const copy = target.slice();
    copy.push(element);
    return copy;
  },
  bit: (element: number) => {
    if (element >= 0 && element < MASK_BITS) return 1 << element;
    throw WIDE;
  },
  range: (low: number, high: number) => {
    if (low > high) return 0;
    if (low >= 0 && high < MASK_BITS) return ((2 ** (high - low + 1) - 1) << low) | 0;
    throw WIDE;
  },
  intervalSize: (low: number, high: number) => activeIntervalSize(low, high),
  getSequenceLength: (end: number) => {
    if (end > MAXIMUM_ARRAY_LENGTH) throw DEOPT;
    return Math.max(0, end);
  },
  isInInterval: (element: number, low: number, high: number) => element >= low && element <= high,
  isSubsetOfInterval: (elements: number[], low: number, high: number) =>
    elements.length === 0 || (elements[0] >= low && elements[elements.length - 1] <= high),
  interval: (low: number, high: number) => {
    if (high - low + 1 > getMaximumListedValues()) throw DEOPT;
    return Array.from({ length: Math.max(0, high - low + 1) }, (_value, index) => low + index);
  },
  index: (index: Int32Array, offset: number) =>
    offset >= 0 && offset < index.length ? index[offset] : -1,
  has: (mask: number, element: number) =>
    element >= 0 && element < MASK_BITS && ((mask >>> element) & 1) !== 0,
  count: countBits,
  getTestRow,
  int: (value: number) => (value < ATOM_BASE ? value : HELPERS.deopt()),
  bool: (value: Plain) => (typeof value === "boolean" ? value : HELPERS.deopt()),
  compareMixed: (ranks: Int32Array, left: number, right: number) => {
    const isLeftAtom = left >= ATOM_BASE;
    const isRightAtom = right >= ATOM_BASE;
    if (isLeftAtom && isRightAtom) return ranks[left - ATOM_BASE] - ranks[right - ATOM_BASE];
    if (isLeftAtom || isRightAtom) return isLeftAtom ? -1 : 1;
    return left - right;
  },
  sameClashing: (left: number, right: number) =>
    left === right || (left >= ATOM_BASE !== right >= ATOM_BASE ? HELPERS.deopt() : false),
  compareClashing: (ranks: Int32Array, left: number, right: number) =>
    left >= ATOM_BASE !== right >= ATOM_BASE
      ? HELPERS.deopt()
      : HELPERS.compareMixed(ranks, left, right),
  compareOption: (ranks: Int32Array, left: Plain, right: Plain) => {
    if (typeof left === "number" && typeof right === "number") return ranks[left] - ranks[right];
    if (typeof left === "number" || typeof right === "number") {
      return typeof left === "number" ? -1 : 1;
    }
    return Number(left) - Number(right);
  },
  compareMasks: (left: number, right: number) => {
    const sizes = countBits(left) - countBits(right);
    const difference = left ^ right;
    return sizes !== 0 || difference === 0
      ? sizes
      : (left & difference & -difference) !== 0
        ? -1
        : 1;
  },
  invertBits,
  shiftRight,
  add: (left: number, right: number) => checkInteger(left + right),
  subtract: (left: number, right: number) => checkInteger(left - right),
  multiply: (left: number, right: number) => checkInteger(left * right),
  power: (base: number, exponent: number) => {
    if (exponent < 0 || (base === 0 && exponent === 0)) throw DEOPT;
    return checkInteger(base ** exponent);
  },
  modulo: (left: number, right: number) => {
    if (right > 0) return ((left % right) + right) % right;
    throw DEOPT;
  },
  divide: (left: number, right: number) => {
    if (right !== 0) return checkInteger(Math.floor(left / right));
    throw DEOPT;
  },
  findMaskKey,
  toSequence: (map: Plain[][]) => {
    if (map[0].every((key, index) => key === index + 1)) return map[1];
    throw DEOPT;
  },
  toSequenceMask: (map: [number, Plain[]]) => {
    if (map[0] === HELPERS.range(1, map[1].length)) return map[1];
    throw DEOPT;
  },
  sequenceKeys: SEQUENCE_KEYS,
  fromSequence: (values: Plain[]) => {
    if (values.length > activeGetMaximumSetSize()) throw DEOPT;
    const keys = SEQUENCE_KEYS[values.length - 1] ?? values.map((_value, index) => index + 1);
    return [keys, values];
  },
  fromSequenceMask: (values: Plain[]) => [HELPERS.range(1, values.length), values],
  functions: (elements: Plain[], low: number, high: number) => {
    const keys = HELPERS.interval(low, high);
    return HELPERS.sequences(elements, 1, keys.length).map((values) => [keys, values]);
  },
  functionsMask: (elements: Plain[], low: number, high: number) => {
    const keys = HELPERS.range(low, high);
    return HELPERS.sequences(elements, 1, high - low + 1).map((values) => [keys, values]);
  },
  functionsOn: (elements: Plain[], keys: number | Plain[]) =>
    HELPERS.sequences(elements, 1, typeof keys === "number" ? countBits(keys) : keys.length).map(
      (values) => [keys, values],
    ),
  lookupMask: (map: [number, Plain[]], key: number) => {
    const index = findMaskKey(map[0], key);
    if (index === -1) throw DEOPT;
    return map[1][index];
  },
  combineMasks: (left: [number, Plain[]], right: [number, Plain[]]) => {
    const keys = left[0] | right[0];
    const values: Plain[] = [];
    for (let rest = keys; rest !== 0; rest &= rest - 1) {
      const bit = rest & -rest;
      values.push(
        (left[0] & bit) !== 0
          ? left[1][countBits(left[0] & (bit - 1))]
          : right[1][countBits(right[0] & (bit - 1))],
      );
    }
    return [keys, values];
  },
  maximumSetSize: () => activeGetMaximumSetSize(),
  position: (lookup: Map<number, KeyPosition[]>, key: Plain) =>
    lookup.get(hashPlain(key))?.find((entry) => isSame(entry.key, key))?.position ?? -1,
  isIn: (buckets: Map<number, Plain[]>, plain: Plain) =>
    buckets.get(hashPlain(plain))?.some((item) => isSame(item, plain)) === true,
  addPage,
  varint: writeVarint,
};

export const getSpecUnit = (code: SpecCode): GeneratedUnit => ({
  parameters:
    "K/*: Plain[]*/, S/*: Map<number, Plain[]>[]*/, B/*: Uint8Array[]*/, R/*: Int32Array*/, RI/*: Int32Array*/, RP/*: RecPool[]*/, D/*: Int32Array[]*/, L, A/*: Int32Array[]*/, Q/*: Int32Array[]*/, Z/*: Int32Array*/, M, H/*: typeof HELPERS*/, J/*: { value: number }*/, TX",
  source: code.source,
});

export const getFingerprinterUnit = (source: string): GeneratedUnit => ({
  parameters:
    "slices/*: Int32Array*/, atoms/*: Int32Array*/, D/*: Int32Array[]*/, X, W/*: Int32Array*/, H/*: typeof HELPERS*/, runs/*: Int32Array*/, runStarts/*: Int32Array*/, R/*: Int32Array*/, RI/*: Int32Array*/, RP/*: RecPool[]*/",
  source,
});

export const runSource = <Result = CompiledSpec>(
  code: SpecCode,
  level: { value: number },
  recPools: RecPool[],
): Result =>
  createGenerated<unknown[], Result>(getSpecUnit(code))(
    code.inputs.constants,
    code.inputs.constantSets,
    code.inputs.bitmaps,
    code.inputs.ranks,
    code.inputs.rankOrder,
    recPools,
    code.inputs.indexes,
    code.inputs.lookups,
    code.inputs.atoms,
    code.inputs.preimages,
    new Int32Array(code.inputs.texts.length),
    getFullOrbits(code.inputs.preimages),
    HELPERS,
    level,
    {
      texts: code.inputs.texts,
      ids: new Map(code.inputs.texts.map((text, id) => [text, id])),
    } satisfies AtomTexts,
  );

export const runFingerprinter = (
  code: FingerprinterCode,
  fallbacks: ((plain: Plain) => void)[],
  words: Int32Array,
  recPools: RecPool[],
): ((state: Plain[]) => void) =>
  createGenerated<unknown[], (state: Plain[]) => void>(getFingerprinterUnit(code.source))(
    code.slices,
    code.atoms,
    code.domains,
    fallbacks,
    words,
    HELPERS,
    code.zeroRuns,
    code.zeroRunStarts,
    code.ranks,
    code.rankOrder,
    recPools,
  );

export const isInModel = (compiled: CompiledSpec, state: Plain[], parent?: Plain[]) => {
  const constraints = compiled.constraints;
  for (let index = 0; index < constraints.length; index++) {
    if (!constraints[index](state, parent)) return false;
  }
  if (parent === undefined) return true;
  const actionConstraints = compiled.actionConstraints;
  for (let index = 0; index < actionConstraints.length; index++) {
    if (!actionConstraints[index](parent, state)) return false;
  }
  return true;
};

export const holdsInvariants = (compiled: CompiledSpec, state: Plain[], parent?: Plain[]) => {
  const invariants = compiled.invariants;
  for (let index = 0; index < invariants.length; index++) {
    if (!invariants[index](state, parent)) return false;
  }
  return true;
};

export const hashState = (
  compiled: CompiledSpec,
  isEncoded: boolean,
  state: Plain[],
  arena: Arena,
  hash: Int32Array,
) => {
  if (isEncoded) {
    compiled.hash(state, arena, hash);
    return;
  }
  if (compiled.hashKey !== undefined) {
    compiled.hashKey(state, arena, hash);
    return;
  }
  compiled.writeKey(state, arena);
  hashWords(arena.words, arena.start >> 2, arena.size >> 2, hash);
  arena.size = arena.start;
};

export const growHashSetTable = (table: HashSetTable) => {
  const old = table.slots;
  const slots = new Int32Array(old.length * 2);
  const mask = table.mask * 2 + 1;
  table.slots = slots;
  table.mask = mask;
  for (let position = 0; position < old.length; position += 2) {
    const low = old[position];
    const high = old[position + 1];
    if (low === 0 && high === 0) continue;
    let slot = low & mask;
    while (slots[slot << 1] !== 0 || slots[(slot << 1) + 1] !== 0) slot = (slot + 1) & mask;
    const base = slot << 1;
    slots[base] = low;
    slots[base + 1] = high;
  }
};

const growSharedWords = (words: { data: Int32Array<SharedArrayBuffer>; size: number }) => {
  const grown = new Int32Array(new SharedArrayBuffer(words.data.byteLength * 2));
  grown.set(words.data);
  words.data = grown;
};

const growSharedBytes = (bytes: { data: Uint8Array<SharedArrayBuffer>; size: number }) => {
  const grown = new Uint8Array(new SharedArrayBuffer(bytes.data.byteLength * 2));
  grown.set(bytes.data);
  bytes.data = grown;
};

const LEAST_SHARED_BYTES = 1 << 12;

const createSharedBuffer = (least: number) => {
  let size = LEAST_SHARED_BYTES;
  while (size < least) size *= 2;
  return new SharedArrayBuffer(size);
};

const shareWords = (
  words: { data: Int32Array<SharedArrayBuffer>; size: number },
  recycled: Int32Array<SharedArrayBuffer> | undefined,
) => {
  const isReused = recycled !== undefined && recycled.length >= words.size;
  const shared = isReused ? recycled : new Int32Array(createSharedBuffer(words.size * 4));
  shared.set(words.data.subarray(0, words.size));
  return shared;
};

const shareBytes = (
  bytes: { data: Uint8Array<SharedArrayBuffer>; size: number },
  recycled: Uint8Array<SharedArrayBuffer> | undefined,
) => {
  const isReused = recycled !== undefined && recycled.length >= bytes.size;
  const shared = isReused ? recycled : new Uint8Array(createSharedBuffer(bytes.size));
  shared.set(bytes.data.subarray(0, bytes.size));
  return shared;
};

/** What a worker runs in place of the generated code. */
export interface WorkerSearch {
  compiled: CompiledSpec;
  fingerprint: ((state: Plain[]) => void) | undefined;
  /** Fingerprints the state at a position, for states that are their words. */
  wordFingerprinter?: WordFingerprinter;
}

export type ReplaceSearch = (
  worker: TypedWorkerProgram,
  compiled: CompiledSpec,
  words: Int32Array,
  recPools: RecPool[],
  level: { value: number },
) => WorkerSearch;

/** The mask of the smallest state table that a CPU's cache doesn't hold. */
export const FIRST_UNCACHED_MASK = 2 ** 19 - 1;
const MAXIMUM_SKIPPED_CHUNKS = 15;
const LEAST_TOUCHED_STATES = 3;
const MINIMUM_FOUND_RATIO = 8;
export const LIVE_HEAD_WORDS = 6;
export const LIVE_STEP_WORDS = 6;
export const IDENTITY_WORDS = 2;
export const UNCHANGED_LENGTH = -1;
/** The length of a step whose state is merged, with the index of that state in place of its hash. */
export const MERGED_LENGTH = -2;

export const createLiveEvaluator = (compiled: CompiledSpec, plan: LivePlan) => {
  const results = new Int8Array(plan.bindings.length);
  const evaluateAtoms = (atoms: number[], state: Plain[], next: Plain[]) => {
    let bits = 0;
    for (let bit = 0; bit < atoms.length; bit++) {
      const binding = plan.bindings[atoms[bit]];
      if (compiled.liveAtoms[binding.template](state, next, binding.bound)) bits |= 1 << bit;
    }
    return bits;
  };
  const shared = plan.sharedAtoms;
  let undecided = 0;
  const startStep = () => {
    undecided = shared.length;
    for (let bit = 0; bit < shared.length; bit++) results[shared[bit]] = UNDECIDED;
  };
  let heldBits = 0;
  let knownBits = 0;
  const sharedBits = new Int32Array(plan.bindings.length);
  for (let bit = 0; bit < shared.length; bit++) sharedBits[shared[bit]] = 1 << bit;
  return {
    startStep,
    isBatched: compiled.liveStepsInAll !== undefined && plan.stepAtoms.length === 0,
    getHeldBits: () => heldBits,
    getKnownBits: () => knownBits,
    takeStep: (state: Plain[], next: Plain[]) => {
      let held = 0;
      let known = 0;
      let bits = 0;
      const takers = plan.takers[compiled.taken[0]];
      for (let position = 0; position < takers.length; position++) {
        const taker = takers[position];
        const shareBit = sharedBits[taker.change] | 0;
        known |= shareBit;
        if (!compiled.liveChanges[taker.change](state, next)) continue;
        held |= shareBit;
        bits |= 1 << taker.bit;
      }
      heldBits = plan.isStepDecided ? held : 0;
      knownBits = plan.isStepDecided ? known : 0;
      return bits;
    },
    getStateBits: (state: Plain[]) => evaluateAtoms(plan.stateAtoms, state, state),
    getSourceBits: (state: Plain[]) => evaluateAtoms(plan.sourceAtoms, state, state),
    getStepBits: (state: Plain[], next: Plain[]) => {
      let bits = 0;
      if (undecided > 0) compiled.liveStep(state, next, results);
      for (let bit = 0; bit < shared.length; bit++) {
        if (results[shared[bit]] === 1) bits |= 1 << bit;
      }
      return plan.stepAtoms.length === 0
        ? bits
        : bits | (evaluateAtoms(plan.stepAtoms, state, next) << shared.length);
    },
    getTakenBits: (state: Plain[], next: Plain[]) => {
      let bits = 0;
      const takers = plan.takers[compiled.taken[0]];
      for (let position = 0; position < takers.length; position++) {
        const taker = takers[position];
        const isChanged = compiled.liveChanges[taker.change](state, next);
        if (isChanged) bits |= 1 << taker.bit;
        if (plan.isStepDecided) {
          if (results[taker.change] === UNDECIDED) undecided--;
          results[taker.change] = isChanged ? 1 : 0;
        }
      }
      return bits;
    },
  };
};

export const createChunkExpander = (
  worker: TypedWorkerProgram,
  replace: ReplaceSearch | undefined,
) => {
  const recPools: RecPool[] = [];
  let knownRules = worker.rules?.fasterRules.length ?? 0;
  const create = () => createExpand(worker, recPools, replace);
  let expand = worker.hasRecords && worker.rules !== undefined ? undefined : create();
  return {
    expand: (chunk: TypedChunk) => {
      expand ??= create();
      return expand(chunk);
    },
    loadRecords: (pools: RecPoolData[], fasterRules: FasterRule[] = []) => {
      worker.rules?.fasterRules.push(...fasterRules);
      knownRules += fasterRules.length;
      for (let index = 0; index < pools.length; index++) {
        const data = pools[index];
        if (index < recPools.length) recPools[index].grow(data);
        else recPools.push(new RecPool(data.maxLen, undefined, data));
      }
    },
    takeFasterRules: (): FasterRule[] => {
      const fasterRules = worker.rules?.fasterRules.slice(knownRules) ?? [];
      knownRules += fasterRules.length;
      return fasterRules;
    },
  };
};

const touchSlots = (slots: Int32Array, mask: number, hashes: Int32Array, count: number): number => {
  let touched = 0;
  for (let index = 0; index < count; index = (index + 1) | 0) {
    touched ^= slots[(hashes[index << 1] & mask) << 1];
  }
  return touched;
};

const createExpand = (
  worker: TypedWorkerProgram,
  recPools: RecPool[],
  replace: ReplaceSearch | undefined,
): ((chunk: TypedChunk) => TypedChunkResult) => {
  if (worker.maximumSetSize !== undefined) activeMaximumSetSize = worker.maximumSetSize;
  const level = { value: 1 };
  const words = new Int32Array(2);
  const code = worker.fingerprinter;
  const generated = runSource<CompiledSpec>(worker.code, level, recPools);
  const search = replace?.(worker, generated, words, recPools, level);
  const compiled = search?.compiled ?? generated;
  const fingerprint = search?.fingerprint ?? (code && runFingerprinter(code, [], words, recPools));
  const scratch = createArena();
  const hash = new Int32Array(2);
  const records = { data: new Int32Array(new SharedArrayBuffer(1 << 17)), size: 0 };
  const bytes = { data: new Uint8Array(new SharedArrayBuffer(1 << 19)), size: 0 };
  const sent: HashSetTable = {
    slots: new Int32Array(2 << 14),
    mask: (1 << 14) - 1,
    hasZero: false,
  };
  const hasModelConstraints =
    compiled.constraints.length > 0 || compiled.actionConstraints.length > 0;
  const hasActionProperties = compiled.actionProperties !== undefined;
  const invariantCount = compiled.invariants.length;
  const isEncoded = worker.isEncoded;
  const isRepresented = worker.isRepresented;
  const isDeadlockChecked = worker.isDeadlockChecked;
  const workerCtx: WorkerEmitContext = {
    sent,
    sentCount: 0,
    coordHashes: undefined,
    coordMask: 0,
    found: 0,
    claims: new Int32Array(0),
    first: 0,
    records,
    bytes,
    parent: [],
    successors: 0,
    touched: 0,
    growSent: growHashSetTable,
    growRecords: growSharedWords,
    growBytes: growSharedBytes,
  };
  const createWorkerNext = compiled.createWorkerNext;
  const fastWorkerNext =
    isEncoded && !hasModelConstraints && !hasActionProperties && createWorkerNext !== undefined
      ? createWorkerNext(workerCtx)
      : undefined;
  const createWordWorkerNext = compiled.createWordWorkerNext;
  const packedStates = compiled.packedStates;
  const canExpandWords =
    !hasActionProperties && (packedStates !== undefined || (isEncoded && !hasModelConstraints));
  const expandWords = canExpandWords ? createWordWorkerNext?.(workerCtx) : undefined;
  const wordFingerprinter = search?.wordFingerprinter;
  const stateWords = packedStates?.plan.width ?? worker.rules?.areWordsBooleans.length ?? 0;
  const createWorkerEmit = compiled.createWorkerEmit;
  const fastWorkerEmit =
    fastWorkerNext === undefined &&
    isEncoded &&
    !hasModelConstraints &&
    !hasActionProperties &&
    createWorkerEmit !== undefined
      ? createWorkerEmit(workerCtx)
      : undefined;
  let holdsActionProperties: ((next: Plain[]) => boolean) | undefined;
  let isStutterChecked = false;
  const checkActionProperties = (
    holds: (next: Plain[]) => boolean,
    successor: Plain[],
    isUnchanged: boolean,
  ) => {
    if (isUnchanged) {
      if (isStutterChecked) return;
      isStutterChecked = true;
    }
    if (!holds(successor)) throw DEOPT;
  };
  let steps = new Int32Array(64);
  const checkPropertiesInAll = (
    holds: (next: Plain[]) => boolean,
    states: Plain[][],
    unchanged: Int32Array,
    count: number,
  ) => {
    if (steps.length < count) steps = new Int32Array(count);
    let size = 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      if (unchanged[index] !== 0) {
        if (isStutterChecked) continue;
        isStutterChecked = true;
      }
      steps[size] = index;
      size = (size + 1) | 0;
    }
    checkPropertiesIn(holds, states, steps, size);
  };
  const checkPropertiesIn = (
    holds: (next: Plain[]) => boolean,
    states: Plain[][],
    order: Int32Array,
    size: number,
  ) => {
    if (size === 0) return;
    if (compiled.holdPropertiesInAll !== undefined) {
      if (!compiled.holdPropertiesInAll(states, order, size, workerCtx.parent)) throw DEOPT;
      return;
    }
    for (let place = 0; place < size; place = (place + 1) | 0) {
      if (!holds(states[order[place]])) throw DEOPT;
    }
  };
  const single = new Int32Array(1);
  const isSent = () => keepUnsent(workerCtx, hash, single, 1) === 0;
  const outgoing: Arena = {
    pages: [],
    ends: [],
    spares: [],
    data: bytes.data,
    words: new Int32Array(bytes.data.buffer),
    size: 0,
    start: 0,
  };
  const encodeSent = (successor: Plain[]): number => {
    while (bytes.size + RESERVED_BYTES > bytes.data.length) growSharedBytes(bytes);
    const page = bytes.data;
    if (outgoing.data !== page) {
      outgoing.data = page;
      outgoing.words = new Int32Array(page.buffer);
    }
    outgoing.size = bytes.size;
    compiled.encode(successor, outgoing);
    scratch.size = scratch.start;
    const length = outgoing.size - outgoing.start;
    if (outgoing.data !== page) {
      while (bytes.size + length > bytes.data.length) growSharedBytes(bytes);
      bytes.data.set(outgoing.data.subarray(outgoing.start, outgoing.size), bytes.size);
      outgoing.pages.length = 0;
      outgoing.ends.length = 0;
    }
    bytes.size += length;
    return length;
  };
  const emit = (successor: Plain[], isUnchanged: boolean) => {
    workerCtx.successors++;
    if (hasActionProperties && holdsActionProperties !== undefined) {
      checkActionProperties(holdsActionProperties, successor, isUnchanged);
    }
    if (hasModelConstraints) {
      const isOutOfModel = !isInModel(compiled, successor, workerCtx.parent);
      if (isOutOfModel || isUnchanged) {
        if (isOutOfModel && !holdsInvariants(compiled, successor, workerCtx.parent)) throw DEOPT;
        return;
      }
    } else if (isUnchanged) {
      return;
    }
    hashState(compiled, isEncoded, successor, scratch, hash);
    if (isSent()) return;
    if (!holdsInvariants(compiled, successor, workerCtx.parent)) throw DEOPT;
    addSent(successor, hash[0], hash[1]);
  };
  const addSent = (successor: Plain[], low: number, high: number) => {
    const length = encodeSent(successor);
    if (records.size + 3 > records.data.length) growSharedWords(records);
    const rec = records.data;
    const r = records.size;
    rec[r] = length;
    rec[r + 1] = low;
    rec[r + 2] = high;
    records.size = r + 3;
  };
  let hashes = new Int32Array(128);
  let places = new Int32Array(64);
  const holdInAll = compiled.holdInAll;
  const keepNew = (states: Plain[][], found: Int32Array, order: Int32Array, size: number) => {
    if (size === 0) return 0;
    if (size >= LEAST_TOUCHED_STATES) {
      const slots = workerCtx.coordHashes;
      const touched =
        slots === undefined ? 0 : touchSlots(slots, workerCtx.coordMask | 0, found, size);
      workerCtx.touched ^= touched ^ touchClaims(workerCtx.claims, found, size);
    }
    const kept = keepUnsent(workerCtx, found, order, size) | 0;
    if (kept === 0) return 0;
    const parent = workerCtx.parent;
    if (holdInAll !== undefined && invariantCount !== 0) {
      if (!holdInAll(states, order, kept, parent)) throw DEOPT;
    } else {
      for (let place = 0; place < kept; place = (place + 1) | 0) {
        if (!holdsInvariants(compiled, states[order[place]], parent)) throw DEOPT;
      }
    }
    return kept;
  };
  const emitAll: EmitStates = (states, unchanged, count) => {
    const parent = workerCtx.parent;
    workerCtx.successors += count;
    if (holdsActionProperties !== undefined) {
      checkPropertiesInAll(holdsActionProperties, states, unchanged, count);
    }
    if (places.length < count) {
      hashes = new Int32Array(2 * count);
      places = new Int32Array(count);
    }
    const found = hashes;
    const order = places;
    let size = 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      if (unchanged[index] !== 0) continue;
      const successor = states[index];
      if (hasModelConstraints && !isInModel(compiled, successor, parent)) {
        if (!holdsInvariants(compiled, successor, parent)) throw DEOPT;
        continue;
      }
      hashState(compiled, isEncoded, successor, scratch, hash);
      found[size << 1] = hash[0];
      found[(size << 1) | 1] = hash[1];
      order[size] = index;
      size = (size + 1) | 0;
    }
    const kept = keepNew(states, found, order, size) | 0;
    for (let place = 0; place < kept; place = (place + 1) | 0) {
      addSent(states[order[place]], found[place << 1], found[(place << 1) | 1]);
    }
  };
  const live = worker.live && createLiveEvaluator(compiled, worker.live);
  const isTakingSteps = worker.live !== undefined && worker.live.takers.length > 0;
  const isStutterFalse = worker.live?.isStutterFalse === true;
  let takenBits = 0;
  const isIndexExact = worker.live?.isIndexExact !== false;
  const identityWords = isIndexExact ? 0 : IDENTITY_WORDS;
  const headWords = live === undefined ? 4 : LIVE_HEAD_WORDS + identityWords;
  const stepWords = live === undefined ? 3 : LIVE_STEP_WORDS + identityWords;
  const identity = new Int32Array(2);
  const pushIdentity = (start: number, state: Plain[]) => {
    compiled.hash(state, scratch, identity);
    records.data[start] = identity[0];
    records.data[start + 1] = identity[1];
  };
  const pushLiveStep = (length: number, stepBits: number, stateBits: number, print: number) => {
    if (records.size + stepWords > records.data.length) growSharedWords(records);
    const data = records.data;
    const start = records.size;
    data[start] = length;
    data[start + 1] = hash[0];
    data[start + 2] = hash[1];
    data[start + 3] = stepBits;
    data[start + 4] = stateBits;
    data[start + 5] = print;
    records.size = start + stepWords;
  };
  const emitLive = (evaluator: ReturnType<typeof createLiveEvaluator>) => {
    return (successor: Plain[], isUnchanged: boolean) => {
      const parent = workerCtx.parent;
      workerCtx.successors++;
      if (!isUnchanged) {
        evaluator.startStep();
        if (isTakingSteps) takenBits |= evaluator.getTakenBits(parent, successor);
      }
      if (holdsActionProperties !== undefined) {
        checkActionProperties(holdsActionProperties, successor, isUnchanged);
      }
      if (hasModelConstraints && !isInModel(compiled, successor, parent)) {
        if (!holdsInvariants(compiled, successor, parent)) throw DEOPT;
        return;
      }
      if (isUnchanged) {
        pushLiveStep(UNCHANGED_LENGTH, 0, 0, 0);
        return;
      }
      const stepBits = evaluator.getStepBits(parent, successor);
      hashState(compiled, isEncoded, successor, scratch, hash);
      if (isSent()) {
        const seenBits = isIndexExact ? 0 : evaluator.getStateBits(successor);
        pushLiveStep(0, stepBits, seenBits, 0);
        if (!isIndexExact) pushIdentity(records.size - IDENTITY_WORDS, successor);
        return;
      }
      if (!holdsInvariants(compiled, successor, parent)) throw DEOPT;
      const stateBits = evaluator.getStateBits(successor);
      fingerprint?.(isRepresented ? compiled.represent(successor) : successor);
      const length = encodeSent(successor);
      pushLiveStep(length, stepBits, stateBits, words[0]);
      if (!isIndexExact) pushIdentity(records.size - IDENTITY_WORDS, successor);
    };
  };
  let bits = new Int32Array(64);
  let prints = new Int32Array(128);
  let skips = new Uint8Array(64);
  let knownBits = new Int32Array(64);
  const repeats = new RepeatedSteps();
  const emitAllLive = (evaluator: ReturnType<typeof createLiveEvaluator>): EmitStates => {
    const stepsInAll = evaluator.isBatched ? compiled.liveStepsInAll : undefined;
    return (states, unchanged, count, taken) => {
      const parent = workerCtx.parent;
      workerCtx.successors += count;
      if (places.length < count) {
        hashes = new Int32Array(2 * count);
        places = new Int32Array(count);
      }
      if (steps.length < count) steps = new Int32Array(count);
      if (bits.length < count) {
        bits = new Int32Array(count);
        prints = new Int32Array(2 * count);
        skips = new Uint8Array(count);
        knownBits = new Int32Array(count);
      }
      const own = prints;
      const stepBits = bits;
      const isSkipped = skips;
      const known = knownBits;
      const checked = steps;
      let checkedSize = 0;
      let isStutterSent = false;
      repeats.start(count);
      for (let index = 0; index < count; index = (index + 1) | 0) {
        if (unchanged[index] !== 0) {
          isSkipped[index] = isStutterSent ? 1 : 0;
          isStutterSent = true;
          if (isStutterChecked) continue;
          isStutterChecked = true;
        } else {
          hashState(compiled, isEncoded, states[index], scratch, hash);
          own[index << 1] = hash[0];
          own[(index << 1) | 1] = hash[1];
          const isRepeated = repeats.has(own, taken, index);
          isSkipped[index] = isRepeated ? 1 : 0;
          if (isRepeated) continue;
        }
        checked[checkedSize] = index;
        checkedSize = (checkedSize + 1) | 0;
      }
      if (holdsActionProperties !== undefined) {
        checkPropertiesIn(holdsActionProperties, states, checked, checkedSize);
      }
      const found = hashes;
      const order = places;
      let size = 0;
      for (let index = 0; index < count; index = (index + 1) | 0) {
        if (isSkipped[index] !== 0) continue;
        const successor = states[index];
        const isUnchanged = unchanged[index] !== 0;
        if (!isUnchanged) {
          compiled.taken[0] = taken[index] | 0;
          if (stepsInAll === undefined) {
            evaluator.startStep();
            if (isTakingSteps) takenBits |= evaluator.getTakenBits(parent, successor);
          } else if (isTakingSteps) {
            takenBits |= evaluator.takeStep(parent, successor);
          }
        }
        if (hasModelConstraints && !isInModel(compiled, successor, parent)) {
          if (!holdsInvariants(compiled, successor, parent)) throw DEOPT;
          isSkipped[index] = 1;
          continue;
        }
        if (isUnchanged) continue;
        if (stepsInAll === undefined) {
          stepBits[index] = evaluator.getStepBits(parent, successor);
        } else {
          stepBits[index] = evaluator.getHeldBits();
          known[size] = evaluator.getKnownBits();
        }
        found[size << 1] = own[index << 1];
        found[(size << 1) | 1] = own[(index << 1) | 1];
        order[size] = index;
        size = (size + 1) | 0;
      }
      if (stepsInAll !== undefined && size > 0) {
        stepsInAll(states, order, size, parent, known, checked);
        for (let place = 0; place < size; place = (place + 1) | 0) {
          stepBits[order[place]] |= checked[place];
        }
      }
      const kept = keepNew(states, found, order, size) | 0;
      let place = 0;
      for (let index = 0; index < count; index = (index + 1) | 0) {
        if (isSkipped[index] !== 0) continue;
        if (unchanged[index] !== 0) {
          pushLiveStep(UNCHANGED_LENGTH, 0, 0, 0);
          continue;
        }
        hash[0] = own[index << 1];
        hash[1] = own[(index << 1) | 1];
        if (place === kept || order[place] !== index) {
          pushLiveStep(0, stepBits[index], 0, 0);
          continue;
        }
        place = (place + 1) | 0;
        const successor = states[index];
        const stateBits = evaluator.getStateBits(successor);
        fingerprint?.(isRepresented ? compiled.represent(successor) : successor);
        const length = encodeSent(successor);
        pushLiveStep(length, stepBits[index], stateBits, words[0]);
      }
    };
  };
  const getStepEmitAll = () => {
    if (live !== undefined) return isIndexExact ? emitAllLive(live) : undefined;
    return fastWorkerEmit === undefined ? emitAll : undefined;
  };
  const stepEmitAll = getStepEmitAll();
  const stepEmit = live === undefined ? (fastWorkerEmit ?? emit) : emitLive(live);
  const checkInitialStates = (chunk: TypedChunk): TypedChunkResult => {
    const cursor = { data: chunk.bytes, position: 0 };
    let isFailed = false;
    level.value = 1;
    try {
      for (let offset = 0; offset < chunk.count; offset++) {
        if (!holdsInvariants(compiled, compiled.decode(cursor))) throw DEOPT;
      }
    } catch {
      // HACK: the main thread stops using this tier after a failed chunk and reports the error itself
      isFailed = true;
    }
    return {
      first: chunk.first,
      count: 0,
      isFailed,
      isRecordMissing: false,
      isFingerprinted: false,
      slot: chunk.slot,
      records: new Int32Array(new SharedArrayBuffer(0)),
      bytes: new Uint8Array(new SharedArrayBuffer(0)),
      inputBytes: chunk.bytes,
    };
  };
  const isFoundCounted = search !== undefined && live === undefined;
  let mergedHashes: Int32Array<SharedArrayBuffer> | undefined;
  let skippedChunks = MAXIMUM_SKIPPED_CHUNKS;
  const expand = (chunk: TypedChunk): TypedChunkResult => {
    mergedHashes = chunk.coordHashes ?? mergedHashes;
    workerCtx.claims = chunk.claims ?? workerCtx.claims;
    if (chunk.isInitial === true) return checkInitialStates(chunk);
    for (const value of chunk.hashedValues ?? []) packedStates?.values.add(value);
    const knownValues = packedStates?.values.list.length;
    const knownEscapes = packedStates?.escapes ?? 0;
    records.size = 0;
    bytes.size = 0;
    workerCtx.coordMask = chunk.coordMask ?? 0;
    workerCtx.found = 0;
    const isLookupWorthwhile =
      !isFoundCounted ||
      workerCtx.coordMask < FIRST_UNCACHED_MASK ||
      skippedChunks === MAXIMUM_SKIPPED_CHUNKS;
    if (isLookupWorthwhile) skippedChunks = 0;
    else skippedChunks++;
    workerCtx.coordHashes = isLookupWorthwhile ? mergedHashes : undefined;
    workerCtx.first = chunk.first;
    const stateCount = chunk.count;
    let isFailed = false;
    let isRecordMissing = false;
    let count = 0;
    const cursor = { data: chunk.bytes, position: 0 };
    try {
      if (expandWords !== undefined) {
        const parents = new Int32Array(
          chunk.bytes.buffer,
          chunk.bytes.byteOffset,
          chunk.bytes.byteLength >>> 2,
        );
        level.value = chunk.depth + 1;
        for (; count < stateCount; count++) {
          const start = count * stateWords;
          if (chunk.isFingerprinted) {
            if (wordFingerprinter !== undefined) {
              const lane = count & 63;
              if (lane === 0) {
                wordFingerprinter.fingerprint(parents, start, Math.min(stateCount - count, 64));
              }
              words[0] = wordFingerprinter.lows[lane];
              words[1] = wordFingerprinter.highs[lane];
            } else {
              cursor.position = start << 2;
              const state = compiled.decode(cursor);
              fingerprint?.(isRepresented ? compiled.represent(state) : state);
            }
          }
          if (records.size + headWords > records.data.length) growSharedWords(records);
          const head = records.size;
          records.data[head] = words[0];
          records.data[head + 1] = words[1];
          records.size = head + headWords;
          expandWords(parents, start, count, stateCount - count);
          if (workerCtx.successors === 0 && isDeadlockChecked) throw DEOPT;
          records.data[head + 2] = workerCtx.successors;
          records.data[head + 3] = (records.size - head - headWords) / stepWords;
        }
      }
      const composed = compiled.composed;
      const addFingerprint = chunk.isFingerprinted ? fingerprint : undefined;
      const firstStep = headWords | 0;
      level.value = chunk.depth + 1;
      for (; count < stateCount; count++) {
        const state = compiled.decode(cursor);
        if (addFingerprint !== undefined) {
          addFingerprint(isRepresented ? compiled.represent(state) : state);
        }
        workerCtx.parent = state;
        if (hasActionProperties) {
          holdsActionProperties = compiled.actionProperties?.(state);
          isStutterChecked = false;
        }
        composed[0] = 0;
        workerCtx.successors = 0;
        const head = records.size | 0;
        const start = (head + firstStep) | 0;
        if (start > records.data.length) growSharedWords(records);
        const heads = records.data;
        heads[head] = words[0];
        heads[head + 1] = words[1];
        records.size = start;
        if (live !== undefined) {
          takenBits = 0;
          compiled.next(state, stepEmit, stepEmitAll);
          const sourceBits = live.getSourceBits(state);
          let stepBits = 0;
          if (!isStutterFalse) {
            live.startStep();
            stepBits = live.getStepBits(state, state);
          }
          records.data[head + 4] = (sourceBits << 16) | takenBits;
          records.data[head + 5] = stepBits;
          if (!isIndexExact) pushIdentity(head + LIVE_HEAD_WORDS, state);
        } else if (fastWorkerNext !== undefined) fastWorkerNext(state);
        else compiled.next(state, stepEmit, stepEmitAll);
        const successors = workerCtx.successors | 0;
        if (successors === 0 && isDeadlockChecked) throw DEOPT;
        const filled = records.data;
        filled[head + 2] = composed[0] + successors;
        filled[head + 3] = ((records.size - start) / stepWords) | 0;
      }
    } catch (error) {
      isFailed = true;
      isRecordMissing = error === REC_WIDE;
    }
    if (isLookupWorthwhile && isFoundCounted) {
      const sentStates = (records.size - count * headWords) / stepWords;
      if (workerCtx.found * MINIMUM_FOUND_RATIO > sentStates)
        skippedChunks = MAXIMUM_SKIPPED_CHUNKS;
    }
    return {
      first: chunk.first,
      count,
      isFailed,
      isRecordMissing,
      isFingerprinted: chunk.isFingerprinted,
      slot: chunk.slot,
      records: shareWords(records, chunk.recycledRecords),
      bytes: shareBytes(bytes, chunk.recycledBytes),
      inputBytes: chunk.bytes,
      hashedValues: packedStates?.values.list.slice(knownValues),
      escapes: (packedStates?.escapes ?? 0) - knownEscapes,
    };
  };
  return expand;
};
