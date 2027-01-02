import {
  findLayout,
  getWordCount,
  LayoutKind,
  readPacked,
  writePacked,
  type LayoutKey,
  type PackedLayout,
} from "./packed-layout";
import {
  hashStateWords,
  HASHED_WORDS,
  type StateCodec,
  type StatePlan,
  type VariablePlan,
} from "./state-codec";
import { PlanKind } from "./rule-plans";
import { addPage, DEOPT, ESCAPED, type Arena, type Cursor, type Plain } from "./typed-tier-runtime";

export const RowKind = { Word: 0, Boolean: 1, Packed: 2, Hashed: 3, Records: 4 } as const;

/** Where a variable is in the words of a packed state. */
export interface RowVariable {
  kind: number;
  start: number;
  /** Absent for a variable that isn't packed. */
  layout: PackedLayout | undefined;
  /** How many words it takes. */
  width: number;
}

/** How a state is a row of words. */
export interface RowPlan {
  width: number;
  variables: RowVariable[];
  /** Whether a value can be too large for its bits. The first word of a state that fits is never negative then. */
  isEscapable: boolean;
}

const MAXIMUM_ROW_WORDS = 40;
const MAXIMUM_PLAN_DEPTH = 10;
const LEAST_ESCAPABLE_WORDS = 2;
const MAXIMUM_HASHED_SHARE = 1 / 16;

const LIST_TAG = 0x5bd1e995;
const BOOLEAN_TAG = 0x2545f491;

const finish = (hash: number) => {
  let word = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  word = Math.imul(word ^ (word >>> 13), 0xc2b2ae35);
  return word ^ (word >>> 16);
};

class ValueHasher {
  low: number;
  high: number;

  constructor() {
    this.low = 0;
    this.high = 0;
  }

  start() {
    this.low = -2128831035;
    this.high = -1756908916;
  }

  private addWord(word: number) {
    const mixed = Math.imul(word, 0xcc9e2d51);
    const next = this.low ^ Math.imul((mixed << 15) | (mixed >>> 17), 0x1b873593);
    this.low = (Math.imul((next << 13) | (next >>> 19), 5) + 0xe6546b64) | 0;
    const other = Math.imul(this.high ^ this.low, 0x9e3779b1);
    this.high = (((other << 11) | (other >>> 21)) + word) | 0;
  }

  add(value: Plain) {
    if (typeof value === "number") {
      const low = value | 0;
      this.addWord(low);
      if (low !== value) this.addWord(Math.floor(value / 2 ** 32) + 1);
    } else if (typeof value === "boolean") this.addWord(value ? BOOLEAN_TAG : ~BOOLEAN_TAG);
    else {
      this.addWord(LIST_TAG ^ value.length);
      for (let index = 0; index < value.length; index++) this.add(value[index]);
    }
  }
}

/** The values that packed states hold by their hash. */
export class HashedValues {
  readonly list: Plain[];
  readonly words: Int32Array;
  private readonly hasher: ValueHasher;
  private keys: Int32Array;
  private places: Int32Array;

  constructor() {
    this.hasher = new ValueHasher();
    this.list = [];
    this.words = new Int32Array(2);
    this.keys = new Int32Array(128);
    this.places = new Int32Array(64).fill(-1);
  }

  private findSlot(low: number, high: number) {
    const mask = this.places.length - 1;
    for (let slot = high & mask; ; slot = (slot + 1) & mask) {
      if (this.places[slot] === -1) return slot;
      if (this.keys[slot << 1] === low && this.keys[(slot << 1) | 1] === high) return slot;
    }
  }

  private grow() {
    const keys = this.keys;
    const places = this.places;
    this.keys = new Int32Array(keys.length * 2);
    this.places = new Int32Array(places.length * 2).fill(-1);
    for (let slot = 0; slot < places.length; slot++) {
      if (places[slot] !== -1) this.set(keys[slot << 1], keys[(slot << 1) | 1], places[slot]);
    }
  }

  private set(low: number, high: number, place: number) {
    const slot = this.findSlot(low, high);
    this.keys[slot << 1] = low;
    this.keys[(slot << 1) | 1] = high;
    this.places[slot] = place;
  }

  add(value: Plain): number {
    const hasher = this.hasher;
    hasher.start();
    hasher.add(value);
    const low = finish(hasher.low);
    const high = finish(hasher.high) & 0x7fffffff;
    this.words[0] = low;
    this.words[1] = high;
    if (this.places[this.findSlot(low, high)] === -1) {
      if (this.list.length * 2 >= this.places.length) this.grow();
      this.set(low, high, this.list.length);
      this.list.push(value);
    }
    return low;
  }

  find(low: number, high: number): number {
    return this.places[this.findSlot(low, high)];
  }

  get(low: number, high: number): Plain {
    const place = this.find(low, high);
    if (place === -1) throw DEOPT;
    return this.list[place];
  }
}

const toWord = (value: Plain) => {
  const word = Number(value);
  if (word !== (word | 0)) throw ESCAPED;
  return word;
};

/** Numbers the sets of records that rows hold as words. */
export class RecordSets {
  readonly list: Plain[];
  private readonly width: number;
  private words: Int32Array;
  private places: Int32Array;

  constructor(width: number) {
    this.width = width;
    this.list = [];
    this.words = new Int32Array(64 * width);
    this.places = new Int32Array(128).fill(-1);
  }

  private findSlot(states: Int32Array, start: number): number {
    const width = this.width;
    const words = this.words;
    const places = this.places;
    const mask = places.length - 1;
    let hash = 0;
    for (let word = 0; word < width; word++) hash = finish(hash ^ states[start + word]);
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const place = places[slot] | 0;
      if (place === -1) return slot;
      let word = 0;
      while (word < width && words[place * width + word] === states[start + word]) word++;
      if (word === width) return slot;
    }
  }

  private grow() {
    const words = new Int32Array(this.words.length * 2);
    words.set(this.words);
    this.words = words;
    this.places = new Int32Array(this.places.length * 2).fill(-1);
    for (let place = 0; place < this.list.length; place++) {
      this.places[this.findSlot(words, place * this.width)] = place;
    }
  }

  getPlace(states: Int32Array, start: number): number {
    const slot = this.findSlot(states, start);
    const known = this.places[slot] | 0;
    if (known !== -1) return known;
    const place = this.list.length;
    const width = this.width;
    this.words.set(states.subarray(start, start + width), place * width);
    this.places[slot] = place;
    this.list.push(readRecords(states, start, width));
    if (this.list.length * 2 >= this.places.length) this.grow();
    return place;
  }
}

/** Reads the words of a set of records. */
export const readRecords = (words: Int32Array, start: number, width: number): Plain[] =>
  Array.from(words.subarray(start, start + width));

/** Reads and writes states as rows of words. */
export class PackedStates {
  readonly plan: RowPlan;
  readonly values: HashedValues;
  escapes: number;

  constructor(plan: RowPlan) {
    this.plan = plan;
    this.escapes = 0;
    this.values = new HashedValues();
  }

  isEscaped(words: Int32Array, start: number) {
    return this.plan.isEscapable && words[start] < 0;
  }

  write(state: Plain[], words: Int32Array, start: number) {
    try {
      this.writeVariables(state, words, start);
    } catch (error) {
      if (error !== ESCAPED) throw error;
      this.escapes++;
      const values = this.values;
      words.fill(0, start, start + this.plan.width);
      const low = values.add(state.slice());
      words[start] = values.words[1] | -2147483648;
      words[start + 1] = low;
    }
  }

  private writeVariables(state: Plain[], words: Int32Array, start: number) {
    const variables = this.plan.variables;
    words.fill(0, start, start + this.plan.width);
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index];
      const place = start + variable.start;
      const value = state[index];
      if (variable.layout !== undefined) writePacked(variable.layout, value, words, place, 0);
      else if (variable.kind === RowKind.Hashed) {
        words[place] = this.values.add(value);
        words[place + 1] = this.values.words[1];
      } else if (variable.kind === RowKind.Records) {
        if (!Array.isArray(value) || value.length !== variable.width) throw DEOPT;
        for (let word = 0; word < variable.width; word++) words[place + word] = toWord(value[word]);
      } else words[place] = toWord(value);
    }
  }

  read(words: Int32Array, start: number): Plain[] {
    if (this.isEscaped(words, start)) {
      const state = this.values.get(words[start + 1], words[start] & 0x7fffffff);
      if (!Array.isArray(state)) throw DEOPT;
      return state.slice();
    }
    const variables = this.plan.variables;
    const state: Plain[] = [];
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index];
      const place = start + variable.start;
      if (variable.layout !== undefined) state.push(readPacked(variable.layout, words, place, 0));
      else if (variable.kind === RowKind.Hashed) {
        state.push(this.values.get(words[place], words[place + 1]));
      } else if (variable.kind === RowKind.Records) {
        state.push(readRecords(words, place, variable.width));
      } else state.push(variable.kind === RowKind.Boolean ? words[place] !== 0 : words[place]);
    }
    return state;
  }

  createCodec(): StateCodec {
    const width = this.plan.width;
    const input = new Int32Array(width);
    const list = new Int32Array(HASHED_WORDS);
    let data: Uint8Array = new Uint8Array(0);
    let words: Int32Array = new Int32Array(0);
    return {
      encode: (state: Plain[], arena: Arena) => {
        arena.start = arena.size;
        if (arena.size + width * 4 > arena.data.length) addPage(arena);
        const start = arena.size >>> 2;
        this.write(state, arena.words, start);
        arena.size = (start + width) << 2;
      },
      hash: (state, _arena, hash) => {
        this.write(state, input, 0);
        hashStateWords(input, width, list, HASHED_WORDS);
        hash[0] = list[1];
        hash[1] = list[2];
      },
      decode: (cursor: Cursor) => {
        if (cursor.data !== data) {
          data = cursor.data;
          words = new Int32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
        }
        const start = cursor.position >>> 2;
        cursor.position = (start + width) << 2;
        return this.read(words, start);
      },
    };
  }
}

const isLayoutFor = (layout: PackedLayout, plan: StatePlan, depth = 0): boolean => {
  if (depth > MAXIMUM_PLAN_DEPTH) return false;
  switch (layout.kind) {
    case LayoutKind.Number:
      return (
        plan.kind === PlanKind.Mixed ||
        (layout.others.length === 0 &&
          (plan.kind === PlanKind.Scalar || plan.kind === PlanKind.Packed))
      );
    case LayoutKind.Boolean:
      return plan.kind === PlanKind.Boolean;
    case LayoutKind.List:
      return plan.kind === PlanKind.List && isLayoutFor(layout.items[0], plan.items[0], depth + 1);
    case LayoutKind.Tagged:
      return (
        plan.kind === PlanKind.Tagged &&
        layout.lengths.length === plan.shapes.length &&
        plan.shapes.every(
          (shape, tag) =>
            layout.lengths[tag] === shape.length + 1 &&
            shape.every((item, index) => isLayoutFor(layout.items[index + 1], item, depth + 1)),
        )
      );
  }
  return (
    plan.kind === PlanKind.Fixed &&
    layout.items.length === plan.items.length &&
    layout.items.every((item, index) => isLayoutFor(item, plan.items[index], depth + 1))
  );
};

/** Whether states with these types can be such rows. */
export const isRowPlanFor = (rows: RowPlan, plans: VariablePlan[]) =>
  rows.variables.length === plans.length &&
  rows.variables.every((variable, index) => {
    const plan = plans[index].plan;
    const recordWords = plans[index].recordWords ?? 0;
    const isRecords = variable.kind === RowKind.Records;
    if (isRecords || recordWords > 0) return isRecords && variable.width === recordWords;
    if (variable.layout !== undefined) return isLayoutFor(variable.layout, plan);
    if (variable.kind === RowKind.Hashed) return !isWordPlan(plan);
    return (
      isWordPlan(plan) && (variable.kind === RowKind.Boolean) === (plan.kind === PlanKind.Boolean)
    );
  });

const isWordPlan = (plan: StatePlan) =>
  plan.kind === PlanKind.Scalar || plan.kind === PlanKind.Packed || plan.kind === PlanKind.Boolean;

/** Finds how to pack the states of a search from some of them, or returns undefined if they are better as they are. */
export const findRowPlan = (
  plans: VariablePlan[],
  states: Plain[][],
  keys: (LayoutKey | undefined)[] = [],
  earlier = states.length >>> 1,
): RowPlan | undefined => {
  const variables = plans.map((given, variable): RowVariable => {
    const plan = given.plan;
    const recordWords = given.recordWords ?? 0;
    const place = { start: 0, layout: undefined };
    if (recordWords > 0) return { ...place, kind: RowKind.Records, width: recordWords };
    if (isWordPlan(plan)) {
      const kind = plan.kind === PlanKind.Boolean ? RowKind.Boolean : RowKind.Word;
      return { ...place, kind, width: 1 };
    }
    const layout = findLayout(plan, states, variable, earlier, keys[variable]);
    if (layout === undefined) console.error('NOLAYOUT', variable, JSON.stringify(plan, (k, v) => k === 'byteCount' || k === 'isRecursive' ? undefined : v)?.slice(0, 400), JSON.stringify(states[states.length - 1][variable]).slice(0, 200));
    if (layout === undefined) return { ...place, kind: RowKind.Hashed, width: 2 };
    return { kind: RowKind.Packed, start: 0, layout, width: getWordCount(layout.bits) };
  });
  const values = new HashedValues();
  for (const [index, variable] of variables.entries()) {
    if (variable.kind !== RowKind.Hashed && variable.kind !== RowKind.Records) continue;
    for (const state of states) values.add(state[index]);
  }
  if (values.list.length > states.length * MAXIMUM_HASHED_SHARE) console.error('NOROWS hashed', values.list.length, states.length);
  if (values.list.length > states.length * MAXIMUM_HASHED_SHARE) return undefined;
  const isEscapable = variables.some((variable) => variable.kind === RowKind.Packed);
  const packed = variables.filter((variable) => variable.kind === RowKind.Packed);
  const others = variables.filter((variable) => variable.kind !== RowKind.Packed);
  let width = isEscapable && packed.every((variable) => variable.width === 0) ? 1 : 0;
  for (const variable of [...packed, ...others]) {
    variable.start = width;
    width += variable.width;
  }
  if (isEscapable) width = Math.max(width, LEAST_ESCAPABLE_WORDS);
  if (width > MAXIMUM_ROW_WORDS) console.error('NOROWS width', width);
  return width > MAXIMUM_ROW_WORDS ? undefined : { width, variables, isEscapable };
};
