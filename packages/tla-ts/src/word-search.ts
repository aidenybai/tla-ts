import { hashScalar, hashTagged } from "./rule-hash";
import { createRuleRunner, type FasterRule, type RuleRunner } from "./rule-engine";
import type { RuleProgram } from "./rule-program";
import { HashPlanKind } from "./rule-plans";
import { claimState, isClaimed, MERGED } from "./state-claims";
import { hashStateWords } from "./state-codec";
import type { FingerprintTables, HashStep } from "./state-hasher";
import { INT_VALUE } from "./tlc/value-tags";
import {
  addPage,
  DEOPT,
  FIRST_UNCACHED_MASK,
  type ExpandWords,
  type FastEmitContext,
  type Plain,
  type WorkerEmitContext,
} from "./typed-tier-runtime";

const BATCH_STATES = 64;
const EXPECTED_SUCCESSORS = 8;
const CANDIDATE_WORDS = 3;
const HIGH = 1;
const LOW = 0;

type Invariant = (state: Plain[], parent?: Plain[]) => boolean;

/** What a search needs to expand states that are 32-bit words. */
export interface WordSearch {
  next: RuleProgram;
  /** Undefined for an invariant that the engine can't run. */
  invariants: (RuleRunner | undefined)[];
  originals: Invariant[];
  areWordsBooleans: boolean[];
  fasterRules: FasterRule[];
}

const copyWords = (
  source: Int32Array,
  start: number,
  width: number,
  target: Int32Array,
  position: number,
) => {
  for (let word = 0; word < width; word++) target[position + word] = source[start + word] | 0;
};

const isUnchanged = (
  states: Int32Array,
  start: number,
  parents: Int32Array,
  parent: number,
  width: number,
): boolean => {
  for (let word = 0; word < width; word++) {
    if ((states[start + word] | 0) !== (parents[parent + word] | 0)) return false;
  }
  return true;
};

/** Lists the place and the hash of each successor that isn't its parent, and where the list ends for each parent. */
const collectCandidates = (
  states: Int32Array,
  ends: Int32Array,
  count: number,
  parents: Int32Array,
  start: number,
  width: number,
  hash: Int32Array,
  candidates: Int32Array,
  candidateEnds: Int32Array,
): number => {
  let candidate = 0;
  let place = 0;
  for (let parent = 0; parent < count; parent++) {
    const end = ends[parent] | 0;
    const parentStart = (start + Math.imul(parent, width)) | 0;
    for (; place < end; place = (place + width) | 0) {
      if (isUnchanged(states, place, parents, parentStart, width)) continue;
      hashStateWords(states, place, width, hash);
      candidates[candidate] = place;
      candidates[candidate + 1] = hash[0] | 0;
      candidates[candidate + 2] = hash[1] | 0;
      candidate = (candidate + CANDIDATE_WORDS) | 0;
    }
    candidateEnds[parent] = candidate;
  }
  return candidate;
};

/** Reads the slots of the candidates together, so that the CPU loads them at the same time. */
const touchTable = (
  candidates: Int32Array,
  end: number,
  hashes: Int32Array,
  mask: number,
): number => {
  let touched = 0;
  for (let candidate = 0; candidate < end; candidate = (candidate + CANDIDATE_WORDS) | 0) {
    touched ^= hashes[(candidates[candidate + 1] & mask) << 1];
  }
  return touched;
};

/** Adds the next candidate that the table doesn't have, and returns it or the end. */
const findNew = (
  candidates: Int32Array,
  first: number,
  end: number,
  hashes: Int32Array,
  mask: number,
): number => {
  const wrap = (mask << 1) | 1;
  for (let candidate = first; candidate < end; candidate = (candidate + CANDIDATE_WORDS) | 0) {
    const low = candidates[candidate + 1] | 0;
    const high = candidates[candidate + 2] | 0;
    if ((low | high) === 0) return candidate;
    for (let base = (low & mask) << 1; ; base = (base + 2) & wrap) {
      const storedLow = hashes[base] | 0;
      const storedHigh = hashes[base + 1] | 0;
      if (storedLow === low && storedHigh === high) break;
      if ((storedLow | storedHigh) !== 0) continue;
      hashes[base] = low;
      hashes[base + 1] = high;
      return candidate;
    }
  }
  return end;
};

const hasHash = (hashes: Int32Array, mask: number, low: number, high: number): boolean => {
  if (low === 0 || high === 0) return false;
  const wrap = (mask << 1) | 1;
  for (let base = (low & mask) << 1; ; base = (base + 2) & wrap) {
    const storedLow = hashes[base] | 0;
    const storedHigh = hashes[base + 1] | 0;
    if (storedLow === low && storedHigh === high) return true;
    if (storedLow === 0 && storedHigh === 0) return false;
  }
};

/** The successors of a run of states, which are all computed before any of them is looked up. */
class WordBatch {
  readonly runner: RuleRunner;
  readonly registers: Int32Array;
  readonly width: number;
  readonly invariants: (RuleRunner | undefined)[];
  readonly originals: Invariant[];
  readonly areWordsBooleans: boolean[];
  /** Where the successors of each state end. */
  readonly ends: Int32Array;
  readonly candidateEnds: Int32Array;
  readonly hash: Int32Array;
  candidates: Int32Array;
  states: Int32Array;
  parents: Int32Array;
  start: number;
  first: number;
  count: number;
  /** What the rule threw for the last state of the batch. */
  failure: { error: unknown } | undefined;

  constructor(search: WordSearch) {
    const width = search.areWordsBooleans.length;
    this.width = width;
    this.states = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS * width);
    this.runner = createRuleRunner(
      search.next,
      this.states,
      (size) => this.grow(size),
      undefined,
      search.fasterRules,
    );
    this.registers = this.runner.registers;
    this.invariants = search.invariants;
    this.originals = search.originals;
    this.areWordsBooleans = search.areWordsBooleans;
    this.ends = new Int32Array(BATCH_STATES);
    this.candidateEnds = new Int32Array(BATCH_STATES);
    this.hash = new Int32Array(2);
    this.candidates = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS * CANDIDATE_WORDS);
    this.parents = this.states;
    this.start = 0;
    this.first = 0;
    this.count = 0;
    this.failure = undefined;
  }

  grow(size: number) {
    const states = new Int32Array(this.states.length * 2);
    states.set(this.states);
    this.states = states;
    this.candidates = new Int32Array(this.candidates.length * 2);
    this.runner.setEmitted(states, size);
  }

  has(index: number) {
    return index >= this.first && index < this.first + this.count;
  }

  /** Computes the successors of the states from an index on, and returns the end of the candidates. */
  fill(states: Int32Array, start: number, index: number, following: number): number {
    const count = Math.min(following, BATCH_STATES);
    const width = this.width;
    const runner = this.runner;
    const registers = this.registers;
    const ends = this.ends;
    this.parents = states;
    this.start = start;
    this.first = index;
    this.count = 0;
    this.failure = undefined;
    runner.setEmitted(this.states, 0);
    let parent = 0;
    try {
      for (; parent < count; parent++) {
        copyWords(states, start + parent * width, width, registers, 0);
        runner.run();
        ends[parent] = runner.getEmittedSize();
      }
    } catch (error) {
      this.failure = { error };
      ends[parent++] = runner.getEmittedSize();
    }
    this.count = parent;
    return collectCandidates(
      this.states,
      ends,
      parent,
      states,
      start,
      width,
      this.hash,
      this.candidates,
      this.candidateEnds,
    );
  }

  getSuccessorCount(parent: number): number {
    const start = parent === 0 ? 0 : this.ends[parent - 1];
    return ((this.ends[parent] - start) / this.width) | 0;
  }

  getFirstCandidate(parent: number): number {
    return parent === 0 ? 0 : this.candidateEnds[parent - 1] | 0;
  }

  getState(words: Int32Array, start: number): Plain[] {
    return this.areWordsBooleans.map((isBoolean, index) =>
      isBoolean ? words[start + index] !== 0 : words[start + index],
    );
  }

  /** Whether an invariant holds in the successor at a place. */
  holds(index: number, place: number, parent: number): boolean {
    const invariant = this.invariants[index];
    const width = this.width;
    const parentStart = this.start + parent * width;
    if (invariant === undefined) {
      const state = this.getState(this.states, place);
      return this.originals[index](state, this.getState(this.parents, parentStart));
    }
    const registers = invariant.registers;
    copyWords(this.states, place, width, registers, 0);
    copyWords(this.parents, parentStart, width, registers, width);
    return invariant.run() !== 0;
  }

  /** Throws what the rule threw, once the successors that came before it are looked up. */
  finish(parent: number) {
    if (this.failure !== undefined && parent === this.count - 1) throw this.failure.error;
  }
}

/** Expands states in a search of one thread. */
export const createWordNext = (search: WordSearch, context: FastEmitContext): ExpandWords => {
  const batch = new WordBatch(search);
  const { table, keys, statistics, expansion, level } = context;
  const width = batch.width;
  const byteLength = width * 4;
  const invariantCount = search.invariants.length;
  const addState = (place: number, parent: number) => {
    const distinct = statistics.distinct;
    if (++statistics.distinct > table.capacity) context.growTable(table);
    expansion.newStates++;
    if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
    keys.start = keys.size;
    if (keys.size + byteLength > keys.data.length) addPage(keys);
    copyWords(batch.states, place, width, keys.words, keys.size >>> 2);
    keys.size += byteLength;
    for (let index = 0; index < invariantCount; index++) {
      if (batch.holds(index, place, parent)) continue;
      const start = parent === 0 ? 0 : batch.ends[parent - 1];
      expansion.successors = (place - start) / width + 1;
      context.stopOnViolation(batch.getState(batch.states, place), distinct);
    }
  };
  return (states, start, index, following) => {
    if (!batch.has(index)) {
      const candidatesEnd = batch.fill(states, start, index, following);
      if (table.mask >= FIRST_UNCACHED_MASK) {
        table.touched = touchTable(batch.candidates, candidatesEnd, table.hashes, table.mask);
      }
    }
    const parent = index - batch.first;
    const candidates = batch.candidates;
    const end = batch.candidateEnds[parent] | 0;
    let candidate = batch.getFirstCandidate(parent);
    for (; ; candidate += CANDIDATE_WORDS) {
      candidate = findNew(candidates, candidate, end, table.hashes, table.mask);
      if (candidate === end) break;
      if ((candidates[candidate + 1] | candidates[candidate + 2]) === 0) {
        if (table.zeroIndex !== -1) continue;
        table.zeroIndex = statistics.distinct;
      }
      addState(candidates[candidate], parent);
    }
    expansion.successors = batch.getSuccessorCount(parent);
    batch.finish(parent);
  };
};

/** Expands states in a worker, which sends the ones that no thread is known to have. */
export const createWordWorkerNext = (
  search: WordSearch,
  context: WorkerEmitContext,
): ExpandWords => {
  const batch = new WordBatch(search);
  const { sent, records, bytes } = context;
  const width = batch.width;
  const byteLength = width * 4;
  const invariantCount = search.invariants.length;
  let page = bytes.data;
  let pageWords = new Int32Array(page.buffer);
  const sendState = (candidate: number, parent: number) => {
    const candidates = batch.candidates;
    const place = candidates[candidate] | 0;
    for (let index = 0; index < invariantCount; index++) {
      if (!batch.holds(index, place, parent)) throw DEOPT;
    }
    while (bytes.size + byteLength > bytes.data.length) context.growBytes(bytes);
    if (bytes.data !== page) {
      page = bytes.data;
      pageWords = new Int32Array(page.buffer);
    }
    copyWords(batch.states, place, width, pageWords, bytes.size >>> 2);
    bytes.size += byteLength;
    if (records.size + 3 > records.data.length) context.growRecords(records);
    const data = records.data;
    const size = records.size;
    data[size] = byteLength;
    data[size + 1] = candidates[candidate + 1];
    data[size + 2] = candidates[candidate + 2];
    records.size = size + 3;
  };
  return (states, start, index, following) => {
    const { claims, first, coordHashes: merged, coordMask: mask } = context;
    if (index === 0 || !batch.has(index)) {
      const candidatesEnd = batch.fill(states, start, index, following);
      if (merged !== undefined && mask >= FIRST_UNCACHED_MASK) {
        context.touched = touchTable(batch.candidates, candidatesEnd, merged, mask);
      }
    }
    const parent = index - batch.first;
    const candidates = batch.candidates;
    const end = batch.candidateEnds[parent] | 0;
    let candidate = batch.getFirstCandidate(parent);
    for (; candidate < end; candidate += CANDIDATE_WORDS) {
      const low = candidates[candidate + 1] | 0;
      const high = candidates[candidate + 2] | 0;
      if ((low | high) === 0) {
        if (sent.hasZero) continue;
        sent.hasZero = true;
      } else {
        if (isClaimed(claims, low, high, first)) continue;
        if (merged !== undefined && hasHash(merged, mask, low, high)) {
          context.found++;
          claimState(claims, low, high, MERGED);
          continue;
        }
        claimState(claims, low, high, first);
      }
      sendState(candidate, parent);
    }
    context.successors = batch.getSuccessorCount(parent);
    batch.finish(parent);
  };
};

/** Fingerprints states of 32-bit words, or returns undefined if a variable needs more than a table or its number. */
export const createWordFingerprinter = (
  steps: HashStep[],
  tables: FingerprintTables,
  words: Int32Array,
): ((states: Int32Array, start: number) => void) | undefined => {
  const isDirect = steps.every(
    ({ plan }) =>
      plan === undefined || plan.kind === HashPlanKind.Integer || plan.kind === HashPlanKind.Entry,
  );
  if (!isDirect) return undefined;
  const { slices, zeroRuns, zeroRunStarts } = tables;
  const length = steps.length;
  const addTerms = (
    states: Int32Array,
    start: number,
    terms: Int32Array,
    table: Int32Array,
    target: Int32Array,
  ) => {
    let high = target[HIGH] | 0;
    let low = target[LOW] | 0;
    for (let term = 0; term < terms.length; term += 4) {
      const word = states[start + terms[term]] | 0;
      const entry = (((word >>> terms[term + 1]) & terms[term + 2]) << 1) + terms[term + 3];
      high ^= table[entry];
      low ^= table[entry + 1];
    }
    target[HIGH] = high;
    target[LOW] = low;
  };
  const addEntry = (table: Int32Array, entry: number) =>
    hashScalar(words, HIGH, LOW, slices, zeroRuns, zeroRunStarts, table, entry);
  return (states, start) => {
    for (let index = 0; index < length; index++) {
      const step = steps[index];
      if (step.isStart) {
        words[HIGH] = step.table[1];
        words[LOW] = step.table[2];
      } else {
        addEntry(step.table, 0);
      }
      if (step.terms.length > 0) addTerms(states, start, step.terms, step.termTable, words);
      const plan = step.plan;
      if (plan === undefined) continue;
      const word = states[start + step.variable] | 0;
      if (plan.kind === HashPlanKind.Integer) hashTagged(words, HIGH, LOW, slices, INT_VALUE, word);
      else addEntry(plan.table, word * 3);
    }
  };
};
