import { getNextSlot } from "./state-slots";
import { LANES, type LaneRunner } from "./rule-lanes";
import { createRuleRunner, type FasterRule, type RuleRunner } from "./rule-engine";
import type { PackedStates } from "./packed-states";
import type { RowImages } from "./row-images";
import type { RuleProgram } from "./rule-program";
import { claimState, isClaimed, MERGED } from "./state-claims";
import { HASHED_WORDS, hashStateWords } from "./state-codec";
import {
  addPage,
  DEOPT,
  ESCAPED,
  FIRST_UNCACHED_MASK,
  type ExpandWords,
  type WordExpander,
  type FastEmitContext,
  type Plain,
  type StateTable,
  type WorkerEmitContext,
} from "./typed-tier-runtime";

const BATCH_STATES = LANES;
const MINIMUM_LANES = 8;
const MINIMUM_BATCH = 2;
const MAXIMUM_FAILURES = 4;
const EXPECTED_SUCCESSORS = 8;

type Invariant = (state: Plain[], parent?: Plain[]) => boolean;
type NextStates = (state: Plain[], emit: (state: Plain[], isUnchanged: boolean) => void) => void;

/** How to expand states that are rows of packed values. */
export interface PackedSearch {
  states: PackedStates;
  /** Expands a state that has a value with no room in a row, or whose successor has one. */
  next: NextStates;
  /** Absent without `SYMMETRY`. */
  images: RowImages | undefined;
}

/** What a search needs to expand states that are 32-bit words. */
export interface WordSearch {
  next: RuleProgram;
  /** Undefined for an invariant that the engine can't run. The constraints come after the invariants. */
  invariants: (RuleRunner | undefined)[];
  constraintCount: number;
  originals: Invariant[];
  areWordsBooleans: boolean[];
  fasterRules: FasterRule[];
  /** Absent when each variable is a word. */
  packed: PackedSearch | undefined;
}

const hasEscaped = (states: Int32Array, start: number, count: number, width: number): boolean => {
  let signs = 0;
  let place = start | 0;
  for (let index = 0; index < count; index++) {
    signs |= states[place];
    place = (place + width) | 0;
  }
  return signs < 0;
};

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

const collectCandidates = (
  states: Int32Array,
  ends: Int32Array,
  count: number,
  parents: Int32Array,
  start: number,
  width: number,
  candidates: Int32Array,
  candidateStarts: Int32Array,
  candidateEnds: Int32Array,
): number => {
  let candidate = 0;
  let place = 0;
  for (let parent = 0; parent < count; parent++) {
    candidateStarts[parent] = candidate;
    const end = ends[parent] | 0;
    const parentStart = (start + Math.imul(parent, width)) | 0;
    for (; place < end; place = (place + width) | 0) {
      if (isUnchanged(states, place, parents, parentStart, width)) continue;
      candidates[candidate] = place;
      candidate = (candidate + HASHED_WORDS) | 0;
    }
    candidateEnds[parent] = candidate;
  }
  return candidate;
};

const loadColumns = (
  states: Int32Array,
  start: number,
  count: number,
  width: number,
  columns: Int32Array,
) => {
  for (let word = 0; word < width; word++) {
    const column = Math.imul(word, LANES);
    let place = (start + word) | 0;
    for (let lane = 0; lane < count; lane++) {
      columns[column + lane] = states[place] | 0;
      place = (place + width) | 0;
    }
  }
};

const countOwners = (owners: Int32Array, size: number, counts: Int32Array) => {
  counts.fill(0);
  for (let index = 0; index < size; index++) counts[owners[index]]++;
};

const sortCandidates = (
  states: Int32Array,
  owners: Int32Array,
  size: number,
  successors: Int32Array,
  count: number,
  parents: Int32Array,
  start: number,
  width: number,
  candidates: Int32Array,
  candidateStarts: Int32Array,
  candidateEnds: Int32Array,
): number => {
  let first = 0;
  for (let parent = 0; parent < count; parent++) {
    candidateStarts[parent] = first;
    candidateEnds[parent] = first;
    first = (first + Math.imul(successors[parent], HASHED_WORDS)) | 0;
  }
  let place = 0;
  for (let index = 0; index < size; index++) {
    const owner = owners[index] | 0;
    const parentStart = (start + Math.imul(owner, width)) | 0;
    if (!isUnchanged(states, place, parents, parentStart, width)) {
      const candidate = candidateEnds[owner] | 0;
      candidates[candidate] = place;
      candidateEnds[owner] = (candidate + HASHED_WORDS) | 0;
    }
    place = (place + width) | 0;
  }
  return first;
};

const touchTable = (
  candidates: Int32Array,
  end: number,
  hashes: Int32Array,
  mask: number,
): number => {
  let touched = 0;
  for (let candidate = 0; candidate < end; candidate = (candidate + HASHED_WORDS) | 0) {
    touched ^= hashes[(candidates[candidate + 1] & mask) << 1];
  }
  return touched;
};

const addFresh = (
  candidates: Int32Array,
  starts: Int32Array,
  ends: Int32Array,
  count: number,
  hashes: Int32Array,
  mask: number,
  fresh: Int32Array,
  freshOwners: Int32Array,
  freshEnds: Int32Array,
  found: Int32Array,
) => {
  const wrap = (mask << 1) | 1;
  let size = 0;
  for (let parent = 0; parent < count; parent++) {
    const end = ends[parent] | 0;
    for (let candidate = starts[parent] | 0; candidate < end; candidate += HASHED_WORDS) {
      const low = candidates[candidate + 1] | 0;
      const high = candidates[candidate + 2] | 0;
      let isNew = false;
      if ((low | high) === 0) {
        isNew = found[1] === -1;
        if (isNew) found[1] = size;
      } else {
        for (
          let base = (low & mask) << 1, step = 2;
          ;
          base = getNextSlot(base, step, wrap), step = (step + 2) | 0
        ) {
          const storedLow = hashes[base] | 0;
          const storedHigh = hashes[base + 1] | 0;
          if (storedLow === low && storedHigh === high) break;
          if ((storedLow | storedHigh) !== 0) continue;
          hashes[base] = low;
          hashes[base + 1] = high;
          isNew = true;
          break;
        }
      }
      if (!isNew) continue;
      fresh[size] = candidates[candidate] | 0;
      freshOwners[size] = parent;
      size = (size + 1) | 0;
    }
    freshEnds[parent] = size;
  }
  found[0] = size;
};

const loadColumn = (
  states: Int32Array,
  places: Int32Array,
  first: number,
  count: number,
  word: number,
  columns: Int32Array,
  column: number,
) => {
  for (let lane = 0; lane < count; lane++) {
    columns[column + lane] = states[places[first + lane] + word] | 0;
  }
};

const loadParentColumn = (
  parents: Int32Array,
  start: number,
  owners: Int32Array,
  first: number,
  count: number,
  width: number,
  columns: Int32Array,
  column: number,
) => {
  for (let lane = 0; lane < count; lane++) {
    columns[column + lane] = parents[start + Math.imul(owners[first + lane], width)] | 0;
  }
};

const copyPlaces = (
  states: Int32Array,
  places: Int32Array,
  from: number,
  end: number,
  width: number,
  target: Int32Array,
  position: number,
) => {
  let next = position | 0;
  for (let index = from; index < end; index++) {
    const place = places[index] | 0;
    for (let word = 0; word < width; word++) {
      target[next] = states[place + word] | 0;
      next = (next + 1) | 0;
    }
  }
};

const areTrue = (results: Int32Array, count: number): boolean => {
  for (let lane = 0; lane < count; lane++) if (results[lane] === 0) return false;
  return true;
};

const sumWords = (words: Int32Array, count: number): number => {
  let sum = 0;
  for (let index = 0; index < count; index++) sum += words[index];
  return sum;
};

const countOwned = (owners: Int32Array, end: number, owner: number): number => {
  let count = 0;
  for (let index = 0; index < end; index++) if (owners[index] === owner) count++;
  return count;
};

const hasHash = (hashes: Int32Array, mask: number, low: number, high: number): boolean => {
  if (low === 0 || high === 0) return false;
  const wrap = (mask << 1) | 1;
  for (
    let base = (low & mask) << 1, step = 2;
    ;
    base = getNextSlot(base, step, wrap), step = (step + 2) | 0
  ) {
    const storedLow = hashes[base] | 0;
    const storedHigh = hashes[base + 1] | 0;
    if (storedLow === low && storedHigh === high) return true;
    if (storedLow === 0 && storedHigh === 0) return false;
  }
};

process.on("exit", () => console.error("CHECKED", (globalThis as any).checked, "LANED", (globalThis as any).laned ?? 0, "BAD", (globalThis as any).bad ?? 0, "INV", (globalThis as any).inv ?? 0, "INVBAD", (globalThis as any).invbad ?? 0));
class LaneChoice {
  readonly runner: RuleRunner;
  private lanes: LaneRunner | undefined;
  private isDecided: boolean;
  private failures: number;

  constructor(runner: RuleRunner) {
    this.runner = runner;
    this.lanes = undefined;
    this.isDecided = false;
    this.failures = 0;
  }

  get(count: number): LaneRunner | undefined {
    if (count < MINIMUM_LANES) return undefined;
    if (!this.isDecided && this.runner.isFaster()) {
      this.isDecided = true;
      this.lanes = process.env.ROWLANES ? this.runner.createLanes() : undefined;
    }
    if (this.lanes !== undefined && !this.lanes.isWorthwhile()) this.lanes = undefined;
    return this.lanes;
  }

  addFailure() {
    if (++this.failures > MAXIMUM_FAILURES) this.lanes = undefined;
  }
}

class WordBatch {
  readonly runner: RuleRunner;
  readonly registers: Int32Array;
  readonly width: number;
  readonly invariants: (RuleRunner | undefined)[];
  readonly originals: Invariant[];
  readonly areWordsBooleans: boolean[];
  readonly ends: Int32Array;
  readonly successors: Int32Array;
  readonly candidateStarts: Int32Array;
  readonly candidateEnds: Int32Array;
  readonly choice: LaneChoice;
  readonly predicates: (LaneChoice | undefined)[];
  readonly invariantCount: number;
  readonly outside: OutsideStates | undefined;
  readonly packed: PackedSearch | undefined;
  readonly isEscapable: boolean;
  isPlainUsed: boolean;
  candidates: Int32Array;
  states: Int32Array;
  parents: Int32Array;
  owners: Int32Array | undefined;
  start: number;
  first: number;
  count: number;
  failure: { error: unknown } | undefined;
  private written: Int32Array;

  constructor(search: WordSearch) {
    const width = search.packed?.states.plan.width ?? search.areWordsBooleans.length;
    this.width = width;
    this.packed = search.packed;
    this.isEscapable = search.packed?.states.plan.isEscapable === true;
    this.isPlainUsed = false;
    this.written = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS * width);
    this.states = this.written;
    this.runner = createRuleRunner(
      search.next,
      this.written,
      (size) => this.grow(size),
      undefined,
      search.fasterRules,
    );
    this.registers = this.runner.registers;
    this.choice = new LaneChoice(this.runner);
    this.invariants = search.invariants;
    this.predicates = search.invariants.map((invariant) => invariant && new LaneChoice(invariant));
    this.invariantCount = search.invariants.length - search.constraintCount;
    this.outside = search.constraintCount > 0 ? new OutsideStates(this) : undefined;
    this.originals = search.originals;
    this.areWordsBooleans = search.areWordsBooleans;
    this.ends = new Int32Array(BATCH_STATES);
    this.successors = new Int32Array(BATCH_STATES);
    this.candidateStarts = new Int32Array(BATCH_STATES);
    this.candidateEnds = new Int32Array(BATCH_STATES);
    this.candidates = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS * HASHED_WORDS);
    this.parents = this.written;
    this.owners = undefined;
    this.start = 0;
    this.first = 0;
    this.count = 0;
    this.failure = undefined;
  }

  grow(size: number) {
    const states = new Int32Array(this.written.length * 2);
    states.set(this.written);
    this.written = states;
    this.runner.setEmitted(states, size);
  }

  private holdCandidates(size: number) {
    const words = (size / this.width) * HASHED_WORDS;
    if (words > this.candidates.length) this.candidates = new Int32Array(words * 2);
  }

  has(index: number) {
    return index >= this.first && index < this.first + this.count;
  }

  fill(states: Int32Array, start: number, index: number, following: number): number {
    const expanded = this.expand(states, start, index, following);
    const end = this.outside === undefined ? expanded : this.outside.remove(expanded);
    this.hash(end);
    return end;
  }

  private hash(end: number) {
    const images = this.packed?.images;
    if (images === undefined) {
      hashStateWords(this.states, this.width, this.candidates, end);
      return;
    }
    for (let parent = 0; parent < this.count; parent++) {
      const from = this.candidateStarts[parent];
      const last = this.candidateEnds[parent];
      const start = this.start + parent * this.width;
      images.hash(this.parents, start, this.states, this.candidates, from, last);
    }
  }

  private expand(states: Int32Array, start: number, index: number, following: number): number {
    if (performance.now() > Number(process.env.ROWMS ?? 1e9)) process.exit(5);
    const count = Math.min(following, BATCH_STATES);
    this.parents = states;
    this.start = start;
    this.first = index;
    this.failure = undefined;
    this.isPlainUsed = false;
    const lanes = this.choice.get(count);
    const isWhole = !this.isEscapable || !hasEscaped(states, start, count, this.width);
    if (lanes !== undefined && isWhole) {
      loadColumns(states, start, count, this.width, lanes.columns);
      if (lanes.run(count) && this.expandDropped(lanes, states, start, count)) {
        if (this.packed !== undefined) this.compareLanes(lanes, states, start, count);
        return this.sort(lanes, count);
      }
      this.choice.addFailure();
    }
    return this.expandEach(states, start, count);
  }

  private expandDropped(
    lanes: LaneRunner,
    states: Int32Array,
    start: number,
    count: number,
  ): boolean {
    if (lanes.droppedCount === 0) return true;
    try {
      for (let lane = 0; lane < count; lane++) {
        if (lanes.dropped[lane] === 0) continue;
        this.runner.setEmitted(this.written, 0);
        this.runOne(states, start + lane * this.width);
        lanes.addEmitted(lane, this.written, this.runner.getEmittedSize());
      }
      return true;
    } catch {
      // HACK: the search takes these states one at a time next, which raises the error in order
      this.isPlainUsed = false;
      return false;
    }
  }

  fillOne(states: Int32Array, start: number): number {
    const width = this.width;
    const runner = this.runner;
    this.parents = states;
    this.start = start;
    this.count = 0;
    this.failure = undefined;
    this.owners = undefined;
    this.isPlainUsed = false;
    runner.setEmitted(this.written, 0);
    try {
      this.runOne(states, start);
    } catch (error) {
      this.failure = { error };
    }
    const size = runner.getEmittedSize() | 0;
    const written = this.written;
    this.states = written;
    this.holdCandidates(size);
    const candidates = this.candidates;
    let end = 0;
    let successors = 0;
    for (let place = 0; place < size; place = (place + width) | 0) {
      successors = (successors + 1) | 0;
      if (isUnchanged(written, place, states, start, width)) continue;
      candidates[end] = place;
      end = (end + HASHED_WORDS) | 0;
    }
    this.successors[0] = successors;
    const images = this.packed?.images;
    if (images === undefined) hashStateWords(written, width, candidates, end);
    else images.hash(states, start, written, candidates, 0, end);
    return end;
  }

  private runOne(states: Int32Array, start: number) {
    const runner = this.runner;
    if (!this.isEscapable) {
      const before = runner.getEmittedSize();
      copyWords(states, start, this.width, this.registers, 0);
      runner.run();
      if (this.packed !== undefined) this.compare(states, start, before);
      return;
    }
    if (states[start] < 0) {
      this.runPlain(states, start);
      return;
    }
    const size = runner.getEmittedSize();
    copyWords(states, start, this.width, this.registers, 0);
    try {
      runner.run();
      this.compare(states, start, size);
    } catch (error) {
      if (error !== ESCAPED) throw error;
      runner.setEmitted(this.written, size);
      this.runPlain(states, start);
    }
  }

  private compare(states: Int32Array, start: number, from: number) {
    const packed = this.packed!;
    const rows = packed.states;
    const width = this.width;
    const end = this.runner.getEmittedSize();
    const wanted: string[] = [];
    packed.next(rows.read(states, start).map((v) => structuredClone(v)) as never, (state: never) => { wanted.push(JSON.stringify(state)); });
    const found: string[] = [];
    for (let place = from; place < end; place += width) found.push(JSON.stringify(rows.read(this.written, place)));
    const g = globalThis as any; g.checked = (g.checked ?? 0) + 1;
    if (found.length === wanted.length && found.every((v, i) => v === wanted[i])) return;
    g.bad = (g.bad ?? 0) + 1;
    if (g.bad > 3) return;
    console.error('DIFF parent', JSON.stringify(rows.read(states, start)), found.length, wanted.length);
    for (let i = 0; i < Math.max(found.length, wanted.length); i++) if (found[i] !== wanted[i]) { console.error('  at', i, '\n   got ', found[i], '\n   want', wanted[i]); break; }
  }

  private runPlain(states: Int32Array, start: number) {
    const packed = this.packed;
    if (packed === undefined) return;
    const rows = packed.states;
    const width = this.width;
    this.isPlainUsed = true;
    let size = this.runner.getEmittedSize();
    try {
      packed.next(rows.read(states, start), (state) => {
        rows.write(state, this.written, size);
        size += width;
        if (size + width > this.written.length) this.grow(size);
      });
    } finally {
      this.runner.setEmitted(this.written, size);
    }
  }

  private compareLanes(lanes: LaneRunner, states: Int32Array, start: number, count: number) {
    const rows = this.packed!.states;
    const width = this.width;
    const found: string[][] = Array.from({ length: count }, () => []);
    for (let place = 0; place * width < lanes.emittedSize; place++) found[lanes.owners[place]].push(JSON.stringify(rows.read(lanes.emitted, place * width)));
    const g = globalThis as any;
    for (let lane = 0; lane < count; lane++) {
      const wanted: string[] = [];
      this.packed!.next(rows.read(states, start + lane * width), (state) => { wanted.push(JSON.stringify(state)); });
      g.laned = (g.laned ?? 0) + 1;
      if (wanted.sort().join() === found[lane].sort().join()) continue;
      g.bad = (g.bad ?? 0) + 1;
      if (g.bad < 3) console.error('DIFF lanes', JSON.stringify(rows.read(states, start + lane * width)), '\n   got ', found[lane].find((v, i) => v !== wanted[i]), '\n   want', wanted.find((v, i) => v !== found[lane][i]));
    }
  }

  private sort(lanes: LaneRunner, count: number): number {
    const width = this.width;
    const size = (lanes.emittedSize / width) | 0;
    this.count = count;
    this.states = lanes.emitted;
    this.owners = lanes.owners;
    this.holdCandidates(lanes.emittedSize);
    countOwners(lanes.owners, size, this.successors);
    return sortCandidates(
      lanes.emitted,
      lanes.owners,
      size,
      this.successors,
      count,
      this.parents,
      this.start,
      width,
      this.candidates,
      this.candidateStarts,
      this.candidateEnds,
    );
  }

  private expandEach(states: Int32Array, start: number, count: number): number {
    const width = this.width;
    const runner = this.runner;
    const ends = this.ends;
    runner.setEmitted(this.written, 0);
    let parent = 0;
    let end = 0;
    try {
      for (; parent < count; parent++) {
        this.runOne(states, start + parent * width);
        const next = runner.getEmittedSize();
        ends[parent] = next;
        this.successors[parent] = ((next - end) / width) | 0;
        end = next;
      }
    } catch (error) {
      this.failure = { error };
      const next = runner.getEmittedSize();
      ends[parent] = next;
      this.successors[parent++] = ((next - end) / width) | 0;
      end = next;
    }
    this.count = parent;
    this.states = this.written;
    this.owners = undefined;
    this.holdCandidates(end);
    return collectCandidates(
      this.states,
      ends,
      parent,
      states,
      start,
      width,
      this.candidates,
      this.candidateStarts,
      this.candidateEnds,
    );
  }

  countUntil(place: number, parent: number): number {
    const end = place / this.width + 1;
    if (this.owners !== undefined) return countOwned(this.owners, end, parent);
    return end - (parent === 0 ? 0 : this.ends[parent - 1] / this.width);
  }

  getState(words: Int32Array, start: number): Plain[] {
    if (this.packed !== undefined) return this.packed.states.read(words, start);
    return this.areWordsBooleans.map((isBoolean, index) =>
      isBoolean ? words[start + index] !== 0 : words[start + index],
    );
  }

  holds(index: number, place: number, parent: number): boolean {
    const invariant = this.invariants[index];
    const width = this.width;
    const parentStart = this.start + parent * width;
    const isEscaped = this.isEscapable && (this.states[place] < 0 || this.parents[parentStart] < 0);
    if (invariant === undefined || isEscaped) return this.holdsPlain(index, place, parentStart);
    const registers = invariant.registers;
    copyWords(this.states, place, width, registers, 0);
    copyWords(this.parents, parentStart, width, registers, width);
    if (!this.isEscapable) return invariant.run() !== 0;
    try {
      const held = invariant.run() !== 0;
      const g = globalThis as any; g.inv = (g.inv ?? 0) + 1;
      if (held !== this.holdsPlain(index, place, parentStart)) { g.invbad = (g.invbad ?? 0) + 1; if (g.invbad < 4) console.error('INVDIFF', index, held, JSON.stringify(this.getState(this.states, place))); }
      return held;
    } catch (error) {
      if (error !== ESCAPED) throw error;
      return this.holdsPlain(index, place, parentStart);
    }
  }

  private holdsPlain(index: number, place: number, parentStart: number): boolean {
    const state = this.getState(this.states, place);
    return this.originals[index](state, this.getState(this.parents, parentStart));
  }

  getLanes(index: number, count: number): LaneRunner | undefined {
    return this.isPlainUsed ? undefined : this.predicates[index]?.get(count);
  }

  test(
    lanes: LaneRunner,
    index: number,
    places: Int32Array,
    owners: Int32Array,
    first: number,
    count: number,
  ): Int32Array | undefined {
    const choice = this.predicates[index];
    if (choice === undefined) return undefined;
    const width = this.width;
    const inputs = choice.runner.readInputs;
    for (let input = 0; input < inputs.length; input++) {
      const register = inputs[input];
      const column = register * LANES;
      if (register < width) {
        loadColumn(this.states, places, first, count, register, lanes.columns, column);
      } else {
        const start = this.start + register - width;
        loadParentColumn(this.parents, start, owners, first, count, width, lanes.columns, column);
      }
    }
    if (!lanes.run(count)) {
      choice.addFailure();
      return undefined;
    }
    for (let lane = 0; lane < count && lanes.droppedCount > 0; lane++) {
      if (lanes.dropped[lane] === 0) continue;
      const place = first + lane;
      lanes.results[lane] = this.holds(index, places[place], owners[place]) ? 1 : 0;
    }
    const gg = globalThis as any;
    for (let lane = 0; lane < count; lane++) {
      const place = first + lane;
      gg.inv = (gg.inv ?? 0) + 1;
      const held = this.holdsPlain(index, places[place], this.start + owners[place] * width);
      if (held === (lanes.results[lane] !== 0)) continue;
      gg.invbad = (gg.invbad ?? 0) + 1;
      if (gg.invbad < 4) console.error('INVDIFF lanes', index, held, JSON.stringify(this.getState(this.states, places[place])));
    }
    return lanes.results;
  }

  areAllHeld(index: number, places: Int32Array, owners: Int32Array, count: number): boolean {
    const lanes = this.getLanes(index, count);
    try {
      if (lanes === undefined) {
        for (let place = 0; place < count; place++) {
          if (!this.holds(index, places[place], owners[place])) return false;
        }
        return true;
      }
      for (let first = 0; first < count; first += LANES) {
        const size = Math.min(count - first, LANES);
        const results = this.test(lanes, index, places, owners, first, size);
        if (results === undefined || !areTrue(results, size)) return false;
      }
      return true;
    } catch {
      // HACK: the search tests these states one at a time next, which raises the error in order
      return false;
    }
  }

  finish(parent: number) {
    if (this.failure !== undefined && parent === this.count - 1) throw this.failure.error;
  }
}

class OutsideStates {
  readonly batch: WordBatch;
  readonly ends: Int32Array;
  places: Int32Array;
  owners: Int32Array;
  count: number;
  isChecked: boolean;
  private tested: Int32Array;
  private testedOwners: Int32Array;
  private isInside: Uint8Array;

  constructor(batch: WordBatch) {
    this.batch = batch;
    this.ends = new Int32Array(BATCH_STATES);
    this.places = new Int32Array(0);
    this.owners = new Int32Array(0);
    this.count = 0;
    this.isChecked = true;
    this.tested = new Int32Array(0);
    this.testedOwners = new Int32Array(0);
    this.isInside = new Uint8Array(0);
  }

  private hold(most: number) {
    if (most <= this.places.length) return;
    this.places = new Int32Array(most * 2);
    this.owners = new Int32Array(most * 2);
    this.tested = new Int32Array(most * 2);
    this.testedOwners = new Int32Array(most * 2);
    this.isInside = new Uint8Array(most * 2);
  }

  private testConstraint(index: number, count: number) {
    const batch = this.batch;
    const tested = this.tested;
    const testedOwners = this.testedOwners;
    const isInside = this.isInside;
    const lanes = batch.getLanes(index, count);
    for (let first = 0; first < count; first += LANES) {
      const size = Math.min(count - first, LANES);
      const results = lanes && batch.test(lanes, index, tested, testedOwners, first, size);
      for (let lane = 0; lane < size; lane++) {
        const place = first + lane;
        const isHeld =
          results === undefined
            ? isInside[place] !== 0 && batch.holds(index, tested[place], testedOwners[place])
            : results[lane] !== 0;
        if (!isHeld) isInside[place] = 0;
      }
    }
  }

  remove(end: number): number {
    const batch = this.batch;
    const candidates = batch.candidates;
    const candidateStarts = batch.candidateStarts;
    const candidateEnds = batch.candidateEnds;
    const parents = batch.count;
    const invariantCount = batch.invariantCount;
    this.hold(end / HASHED_WORDS);
    const tested = this.tested;
    const testedOwners = this.testedOwners;
    const isInside = this.isInside;
    let count = 0;
    for (let parent = 0; parent < parents; parent++) {
      const last = candidateEnds[parent];
      for (let place = candidateStarts[parent]; place < last; place += HASHED_WORDS) {
        tested[count] = candidates[place];
        testedOwners[count++] = parent;
      }
    }
    isInside.fill(1, 0, count);
    try {
      for (let index = invariantCount; index < batch.invariants.length; index++) {
        this.testConstraint(index, count);
      }
    } catch {
      // HACK: another engine searches again and raises the error
      throw DEOPT;
    }
    let kept = 0;
    let removed = 0;
    let next = 0;
    for (let parent = 0; parent < parents; parent++) {
      candidateStarts[parent] = kept;
      for (; next < count && testedOwners[next] === parent; next++) {
        if (isInside[next] !== 0) {
          candidates[kept] = tested[next];
          kept += HASHED_WORDS;
        } else {
          this.places[removed] = tested[next];
          this.owners[removed++] = parent;
        }
      }
      candidateEnds[parent] = kept;
      this.ends[parent] = removed;
    }
    this.count = removed;
    this.isChecked = true;
    for (let index = 0; index < invariantCount && removed > 0 && this.isChecked; index++) {
      this.isChecked = batch.areAllHeld(index, this.places, this.owners, removed);
    }
    return kept;
  }
}

const addHash = (hashes: Int32Array, mask: number, low: number, high: number): boolean => {
  const wrap = (mask << 1) | 1;
  for (
    let base = (low & mask) << 1, step = 2;
    ;
    base = getNextSlot(base, step, wrap), step = (step + 2) | 0
  ) {
    const storedLow = hashes[base] | 0;
    const storedHigh = hashes[base + 1] | 0;
    if (storedLow === low && storedHigh === high) return false;
    if ((storedLow | storedHigh) !== 0) continue;
    hashes[base] = low;
    hashes[base + 1] = high;
    return true;
  }
};

class FreshStates {
  readonly batch: WordBatch;
  readonly ends: Int32Array;
  readonly found: Int32Array;
  places: Int32Array;
  owners: Int32Array;
  isChecked: boolean;

  constructor(batch: WordBatch) {
    this.batch = batch;
    this.ends = new Int32Array(BATCH_STATES);
    this.found = new Int32Array(2);
    this.places = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS);
    this.owners = new Int32Array(BATCH_STATES * EXPECTED_SUCCESSORS);
    this.isChecked = false;
  }

  hold(candidatesEnd: number) {
    const most = candidatesEnd / HASHED_WORDS;
    if (most <= this.places.length) return;
    this.places = new Int32Array(most * 2);
    this.owners = new Int32Array(most * 2);
  }

  add(table: StateTable, distinct: number, candidatesEnd: number) {
    const batch = this.batch;
    const found = this.found;
    this.hold(candidatesEnd);
    found[1] = table.zeroIndex === -1 ? -1 : BATCH_STATES;
    addFresh(
      batch.candidates,
      batch.candidateStarts,
      batch.candidateEnds,
      batch.count,
      table.hashes,
      table.mask,
      this.places,
      this.owners,
      this.ends,
      found,
    );
    if (table.zeroIndex === -1 && found[1] !== -1) table.zeroIndex = distinct + found[1];
    this.check(found[0]);
  }

  check(count: number) {
    this.isChecked = true;
    for (let index = 0; index < this.batch.invariantCount && this.isChecked; index++) {
      this.isChecked = this.batch.areAllHeld(index, this.places, this.owners, count);
    }
  }
}

/** Expands states in a search of one thread. */
export const createWordNext = (search: WordSearch, context: FastEmitContext): WordExpander => {
  const batch = new WordBatch(search);
  const fresh = new FreshStates(batch);
  const table = context.table;
  const keys = context.keys;
  const statistics = context.statistics;
  const expansion = context.expansion;
  const level = context.level;
  const width = batch.width;
  const byteLength = width * 4;
  const invariantCount = batch.invariantCount;
  const testState = (place: number, parent: number, distinct: number) => {
    for (let index = 0; index < invariantCount; index++) {
      if (batch.holds(index, place, parent)) continue;
      expansion.successors = batch.countUntil(place, parent);
      context.stopOnViolation(batch.getState(batch.states, place), distinct);
    }
  };
  const addState = (place: number, parent: number) => {
    const distinct = statistics.distinct++;
    expansion.newStates++;
    keys.start = keys.size;
    if (keys.size + byteLength > keys.data.length) addPage(keys);
    copyWords(batch.states, place, width, keys.words, keys.size >>> 2);
    keys.size += byteLength;
    if (!fresh.isChecked) testState(place, parent, distinct);
  };
  const addInOrder = (parent: number, outside: OutsideStates) => {
    const end = fresh.ends[parent];
    const outsideEnd = outside.ends[parent];
    let next = parent === 0 ? 0 : fresh.ends[parent - 1];
    let outer = parent === 0 ? 0 : outside.ends[parent - 1];
    while (next < end || outer < outsideEnd) {
      const isOutside =
        outer < outsideEnd && (next === end || outside.places[outer] < fresh.places[next]);
      if (isOutside) {
        testState(outside.places[outer++], parent, statistics.distinct);
      } else {
        if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
        addState(fresh.places[next++], parent);
      }
    }
  };
  const fill = (states: Int32Array, start: number, index: number, following: number) => {
    const end = batch.fill(states, start, index, following);
    const most = statistics.distinct + end / HASHED_WORDS;
    while (most > table.capacity) context.growTable(table);
    if (table.mask >= FIRST_UNCACHED_MASK) {
      table.touched = touchTable(batch.candidates, end, table.hashes, table.mask);
    }
    fresh.add(table, statistics.distinct, end);
  };
  const expandAll = (
    states: Int32Array,
    start: number,
    index: number,
    following: number,
    isDeadlockChecked: boolean,
  ): number => {
    if (following < MINIMUM_BATCH || batch.has(index)) return 0;
    fill(states, start, index, following);
    const parents = batch.count;
    const count = fresh.ends[parents - 1];
    const size = keys.size + count * byteLength;
    if (!fresh.isChecked || batch.failure !== undefined || size > keys.data.length) return 0;
    if (batch.outside?.isChecked === false) return 0;
    if (isDeadlockChecked && !areTrue(batch.successors, parents)) return 0;
    if (count > 0) {
      copyPlaces(batch.states, fresh.places, 0, count, width, keys.words, keys.size >>> 2);
      keys.size = size;
      keys.start = size - byteLength;
      statistics.distinct += count;
      if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
    }
    statistics.generated += sumWords(batch.successors, parents);
    return parents;
  };
  const expandAlone = (states: Int32Array, start: number) => {
    const end = batch.fillOne(states, start);
    while (statistics.distinct + end / HASHED_WORDS > table.capacity) context.growTable(table);
    const candidates = batch.candidates;
    const hashes = table.hashes;
    const mask = table.mask;
    fresh.isChecked = false;
    for (let candidate = 0; candidate < end; candidate = (candidate + HASHED_WORDS) | 0) {
      const low = candidates[candidate + 1] | 0;
      const high = candidates[candidate + 2] | 0;
      if ((low | high) === 0) {
        if (table.zeroIndex !== -1) continue;
        table.zeroIndex = statistics.distinct;
      } else if (!addHash(hashes, mask, low, high)) continue;
      if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
      addState(candidates[candidate] | 0, 0);
    }
    expansion.successors = batch.successors[0] | 0;
    if (batch.failure !== undefined) throw batch.failure.error;
  };
  const expandOne: ExpandWords = (states, start, index, following) => {
    const isAlone = following < MINIMUM_BATCH && batch.outside === undefined;
    if (isAlone && !batch.has(index)) return expandAlone(states, start);
    if (!batch.has(index)) fill(states, start, index, following);
    const parent = index - batch.first;
    const from = parent === 0 ? 0 : fresh.ends[parent - 1];
    const end = fresh.ends[parent];
    const count = end - from;
    if (batch.outside?.isChecked === false) {
      addInOrder(parent, batch.outside);
    } else if (count > 0) {
      if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
      const size = keys.size + count * byteLength;
      if (fresh.isChecked && size <= keys.data.length) {
        copyPlaces(batch.states, fresh.places, from, end, width, keys.words, keys.size >>> 2);
        keys.size = size;
        keys.start = size - byteLength;
        statistics.distinct += count;
        expansion.newStates += count;
      } else {
        for (let place = from; place < end; place++) addState(fresh.places[place], parent);
      }
    }
    expansion.successors = batch.successors[parent];
    batch.finish(parent);
  };
  return { expandAll, expandOne, freshEnds: fresh.ends };
};

/** Expands states in a worker, which sends the ones that no thread is known to have. */
export const createWordWorkerNext = (
  search: WordSearch,
  context: WorkerEmitContext,
): ExpandWords => {
  const batch = new WordBatch(search);
  const fresh = new FreshStates(batch);
  const sent = context.sent;
  const records = context.records;
  const bytes = context.bytes;
  const width = batch.width;
  const byteLength = width * 4;
  const invariantCount = batch.invariantCount;
  let hashes = new Int32Array(2 * BATCH_STATES * EXPECTED_SUCCESSORS);
  let page = bytes.data;
  let pageWords = new Int32Array(page.buffer);
  const claim = () => {
    const claims = context.claims;
    const first = context.first;
    const merged = context.coordHashes;
    const mask = context.coordMask;
    const candidates = batch.candidates;
    const candidateStarts = batch.candidateStarts;
    const candidateEnds = batch.candidateEnds;
    const parents = batch.count;
    const places = fresh.places;
    const owners = fresh.owners;
    const ends = fresh.ends;
    let count = 0;
    for (let parent = 0; parent < parents; parent++) {
      const end = candidateEnds[parent] | 0;
      let candidate = candidateStarts[parent] | 0;
      for (; candidate < end; candidate = (candidate + HASHED_WORDS) | 0) {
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
        places[count] = candidates[candidate] | 0;
        owners[count] = parent;
        hashes[count << 1] = low;
        hashes[(count << 1) | 1] = high;
        count = (count + 1) | 0;
      }
      ends[parent] = count;
    }
    return count;
  };
  const fill = (states: Int32Array, start: number, index: number, following: number) => {
    const candidatesEnd = batch.fill(states, start, index, following);
    const merged = context.coordHashes;
    const mask = context.coordMask;
    if (merged !== undefined && mask >= FIRST_UNCACHED_MASK) {
      context.touched = touchTable(batch.candidates, candidatesEnd, merged, mask);
    }
    fresh.hold(candidatesEnd);
    if (hashes.length < 2 * fresh.places.length) {
      hashes = new Int32Array(2 * fresh.places.length);
    }
    fresh.check(claim());
  };
  const testStates = (places: Int32Array, from: number, end: number, parent: number) => {
    for (let place = from; place < end; place++) {
      for (let index = 0; index < invariantCount; index++) {
        if (!batch.holds(index, places[place], parent)) throw DEOPT;
      }
    }
  };
  const sendStates = (from: number, end: number) => {
    const length = (end - from) * byteLength;
    while (bytes.size + length > bytes.data.length) context.growBytes(bytes);
    if (bytes.data !== page) {
      page = bytes.data;
      pageWords = new Int32Array(page.buffer);
    }
    copyPlaces(batch.states, fresh.places, from, end, width, pageWords, bytes.size >>> 2);
    bytes.size += length;
    while (records.size + (end - from) * 3 > records.data.length) context.growRecords(records);
    const data = records.data;
    let size = records.size | 0;
    for (let place = from; place < end; place++) {
      data[size] = byteLength;
      data[size + 1] = hashes[place << 1];
      data[size + 2] = hashes[(place << 1) | 1];
      size = (size + 3) | 0;
    }
    records.size = size;
  };
  return (states, start, index, following) => {
    if (index === 0 || !batch.has(index)) fill(states, start, index, following);
    const parent = index - batch.first;
    const from = parent === 0 ? 0 : fresh.ends[parent - 1];
    const end = fresh.ends[parent];
    if (end > from) {
      if (!fresh.isChecked) testStates(fresh.places, from, end, parent);
      sendStates(from, end);
    }
    const outside = batch.outside;
    if (outside?.isChecked === false) {
      const first = parent === 0 ? 0 : outside.ends[parent - 1];
      testStates(outside.places, first, outside.ends[parent], parent);
    }
    context.successors = batch.successors[parent];
    batch.finish(parent);
  };
};
