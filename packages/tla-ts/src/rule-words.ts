import { hashByte, hashRun, hashScalar, hashTagged, hashTerms, hashWord } from "./rule-hash";
import {
  advanceDigits,
  advanceItems,
  findSame,
  hasEvery,
  pickItems,
  withoutItem,
} from "./plain-order";
import { ItemKind, type Operation, OP_STRIDE } from "./rule-operations";
import {
  ATOM_BASE,
  countBits,
  DEOPT,
  getTestRow,
  isSame,
  MASK_BITS,
  toKeyInt,
  type Plain,
  type RecPool,
} from "./typed-tier-runtime";

const HAS_PUSHED = 127 satisfies typeof Operation.HasPushed;
const STORE_ITEM = 52 satisfies typeof Operation.StoreItem;
const ADD = 25 satisfies typeof Operation.Add;
const JUMP_ITEM_NOT_EQUAL = 76 satisfies typeof Operation.JumpItemNotEqual;
export const MAXIMUM_SHORT_SET = 8;
export const MAXIMUM_SCANNED_SET = 16;

// Bun's AOT compiler knows the type of a parameter, but not of a typed array it reads from an array.
export const readWord = (table: Int32Array, index: number): number => table[index] | 0;

export const getFirstId = (
  first: Int32Array,
  second: Int32Array,
  third: Int32Array,
  fourth: Int32Array,
  order: Int32Array,
  mask: number,
): number => {
  const ranked =
    first[mask & 255] |
    second[(mask >>> 8) & 255] |
    third[(mask >>> 16) & 255] |
    fourth[mask >>> 24];
  return order[31 - Math.clz32(ranked & -ranked)] | 0;
};

/** Writes the numbers of the records that a set and a filter share, in the order of their ranks. */
export const selectIds = (
  sets: Int32Array,
  first: number,
  ids: Int32Array,
  start: number,
  step: number,
  filter: Int32Array,
  ranks: Int32Array,
  count: number,
): number => {
  let end = start | 0;
  for (let word = 0; word < count; word = (word + 1) | 0) {
    let rest = sets[(first + Math.imul(word, step)) | 0] & filter[word];
    while (rest !== 0) {
      const id = ((word << 5) + 31 - Math.clz32(rest & -rest)) | 0;
      const rank = ranks[id] | 0;
      let place = end;
      while (place > start && (ranks[ids[place - step]] | 0) > rank) {
        ids[place] = ids[place - step];
        place = (place - step) | 0;
      }
      ids[place] = id;
      end = (end + step) | 0;
      rest &= rest - 1;
    }
  }
  return end;
};

export const countShared = (left: Plain, right: Plain, mostShift: number): number => {
  if (!Array.isArray(left) || !Array.isArray(right)) return 0;
  const count = left.length | 0;
  const known = right.length | 0;
  const shift = mostShift !== 0 && known > 1 && count > 0 && left[0] === right[1] ? 1 : 0;
  const length = Math.min(count, known - shift) | 0;
  let index = 0;
  while (index < length && Object.is(left[index], right[(index + shift) | 0])) {
    index = (index + 1) | 0;
  }
  return index;
};

/** An operation of a rule, with what follows it. Reading a field takes one instruction, and an item of an array takes seven. */
export class RuleStep {
  readonly kind: number;
  readonly target: number;
  readonly first: number;
  readonly second: number;
  readonly third: number;
  readonly fourth: number;
  readonly offset: number;
  next: RuleStep;
  jump: RuleStep;

  constructor(code: Int32Array, offset: number) {
    this.kind = offset < code.length ? code[offset] | 0 : -1;
    this.target = code[offset + 1] | 0;
    this.first = code[offset + 2] | 0;
    this.second = code[offset + 3] | 0;
    this.third = code[offset + 4] | 0;
    this.fourth = code[offset + 5] | 0;
    this.offset = offset | 0;
    this.next = this;
    this.jump = this;
  }
}

export const createSteps = (code: Int32Array): RuleStep[] => {
  const steps: RuleStep[] = [];
  for (let offset = 0; offset <= code.length; offset += OP_STRIDE) {
    steps.push(new RuleStep(code, offset));
  }
  const last = steps.length - 1;
  for (let index = 0; index < last; index++) {
    const step = steps[index];
    step.next = steps[index + 1];
    const target = step.fourth / OP_STRIDE;
    if (target >= 0 && target <= last && target === (target | 0)) step.jump = steps[target];
  }
  return steps;
};

const findRecord = (
  list: Plain[],
  current: RuleStep,
  registers: Int32Array,
  references: Plain[],
): RuleStep => {
  const target = current.target;
  const place = current.second;
  const next = current.jump;
  const counter = next.first;
  const test = current.next;
  const isSumRead = current.third !== 0;
  const isCounted = next.kind === (73 satisfies typeof Operation.NextWord);
  const length = isCounted ? registers[counter] | 0 : list.length | 0;
  const step = registers[next.second] | 0;
  const position = ((registers[test.first] | 0) + test.second) | 0;
  const wanted = registers[test.third] | 0;
  const check = test.next;
  let index = registers[place] | 0;
  for (;;) {
    const item = list[index];
    if (!Array.isArray(item)) return current;
    const value = item[position];
    if (typeof value !== "number" || value !== (value | 0)) return current;
    if ((value | 0) === wanted) {
      registers[place] = index;
      registers[counter] = length;
      let end = check;
      let isFound = true;
      while (isFound) {
        if (end.kind === JUMP_ITEM_NOT_EQUAL) {
          if (end.target !== target || end.jump !== next) break;
          const tested = item[((registers[end.first] | 0) + end.second) | 0];
          if (typeof tested !== "number" || tested !== (tested | 0)) break;
          isFound = (tested | 0) === (registers[end.third] | 0);
        } else if (end.kind === ADD && isSumRead) {
          const sum = (registers[end.first] | 0) + (registers[end.second] | 0);
          if (sum !== (sum | 0)) break;
          registers[end.target] = sum;
        } else {
          break;
        }
        end = end.next;
      }
      if (isFound) {
        references[target] = item;
        return end;
      }
    }
    const following = index + step;
    index = following | 0;
    if (following !== index) return current;
    if (index < length) continue;
    references[target] = item;
    registers[place] = index;
    registers[counter] = length;
    return next.next;
  }
};

export const getItem = (
  registers: Int32Array,
  references: Plain[],
  kind: number,
  index: number,
) => {
  if (kind === ItemKind.Array) return references[index];
  return kind === ItemKind.Boolean ? registers[index] !== 0 : registers[index];
};

/** The states that a rule has emitted since its caller last took them. */
export class StateBatch {
  readonly states: Plain[][];
  readonly unchanged: Int32Array;
  readonly taken: Int32Array;
  readonly action: Int32Array;
  readonly width: number;
  readonly capacity: number;
  count: number;
  checked: Plain[][];
  order: Int32Array;
  unchecked: number;
  arrays: Int32Array;
  words: Int32Array;
  isCollected: boolean;
  known: Int32Array;
  results: Int32Array;

  constructor(width: number, capacity: number, action: Int32Array) {
    this.states = Array.from({ length: Math.max(capacity, 1) }, () => []);
    this.unchanged = new Int32Array(this.states.length);
    this.taken = new Int32Array(this.states.length);
    this.action = action;
    this.width = width | 0;
    this.capacity = capacity | 0;
    this.count = 0;
    this.checked = [];
    this.order = new Int32Array(0);
    this.unchecked = 0;
    this.arrays = this.order;
    this.words = this.order;
    this.isCollected = false;
    this.known = this.order;
    this.results = this.order;
  }
}

/** Loads a state that a rule checks. */
export const loadState = (
  batch: StateBatch,
  registers: Int32Array,
  references: Plain[],
  position: number,
) => {
  const state = batch.checked[batch.order[position]];
  const arrays = batch.arrays;
  for (let place = 0; place < arrays.length; place = (place + 1) | 0) {
    const index = arrays[place] | 0;
    references[index] = state[index];
  }
  const words = batch.words;
  for (let place = 0; place < words.length; place = (place + 1) | 0) {
    const index = words[place] | 0;
    const value = state[index];
    registers[index] = typeof value === "number" ? value : value ? 1 : 0;
  }
  if (batch.isCollected) registers[batch.width << 1] = batch.known[position];
};

/** Adds the state that an operation emits. */
export const addState = (
  batch: StateBatch,
  emits: Int32Array,
  registers: Int32Array,
  references: Plain[],
  start: number,
  isUnchanged: number,
) => {
  const count = batch.count | 0;
  const state = batch.states[count];
  const width = batch.width | 0;
  let entry = start | 0;
  for (let index = 0; index < width; index = (index + 1) | 0) {
    const place = emits[entry] | 0;
    const kind = emits[entry + 1] | 0;
    state[index] =
      kind === ItemKind.Array
        ? references[place]
        : kind === ItemKind.Boolean
          ? registers[place] !== 0
          : registers[place];
    entry = (entry + 2) | 0;
  }
  batch.unchanged[count] = isUnchanged;
  batch.taken[count] = batch.action[0] | 0;
  batch.count = (count + 1) | 0;
};

const makeArray = (
  current: RuleStep,
  registers: Int32Array,
  references: Plain[],
  count: number,
): Plain[] => {
  const getPushed = (place: number) => {
    let push = current;
    for (let step = 0; step < place; step = (step + 1) | 0) push = push.next;
    return getItem(registers, references, push.second, push.first);
  };
  switch (count) {
    case 1:
      return [getPushed(1)];
    case 2:
      return [getPushed(1), getPushed(2)];
    case 3:
      return [getPushed(1), getPushed(2), getPushed(3)];
    case 4:
      return [getPushed(1), getPushed(2), getPushed(3), getPushed(4)];
    case 5:
      return [getPushed(1), getPushed(2), getPushed(3), getPushed(4), getPushed(5)];
  }
  const items = [
    getPushed(1),
    getPushed(2),
    getPushed(3),
    getPushed(4),
    getPushed(5),
    getPushed(6),
  ];
  for (let place = 7; place <= count; place++) items.push(getPushed(place));
  return items;
};

const isRecordPushed = (
  pool: RecPool,
  id: number,
  current: RuleStep,
  references: Plain[],
): boolean => {
  const record = pool.records[id];
  let push = current;
  for (let index = 0; index < record.length; index++) {
    push = push.next;
    const isAtom = push.second === ItemKind.Array;
    const item = record[index];
    const isHeld = isAtom ? item === references[push.first] : !(Number(item) >= ATOM_BASE);
    if (!isHeld) return false;
  }
  return true;
};

const findPushed = (
  pool: RecPool,
  current: RuleStep,
  registers: Int32Array,
  references: Plain[],
  count: number,
): number => {
  const pushed = pool.pushed;
  let hash = count;
  let push = current;
  for (let index = 0; index < count; index++) {
    push = push.next;
    const item = push.first;
    const kind = push.second;
    const key =
      kind === ItemKind.Array
        ? toKeyInt(references[item])
        : kind === ItemKind.Boolean && registers[item] !== 0
          ? 1
          : registers[item] | 0;
    pushed[index] = key;
    hash = Math.imul(hash ^ key, 0x01000193);
  }
  const slots = pool.slots;
  const keys = pool.keys;
  const mask = slots.length - 1;
  for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
    const id = slots[slot] | 0;
    if (id === -1) return -1;
    if (pool.lens[id] !== count) continue;
    const base = Math.imul(id, pool.maxLen);
    let index = 0;
    while (index < count && keys[base + index] === pushed[index]) index++;
    if (index === count && (!pool.isMixed || isRecordPushed(pool, id, current, references))) {
      return id;
    }
  }
};

const emitWords = (
  emitted: Int32Array,
  emits: Int32Array,
  registers: Int32Array,
  start: number,
  width: number,
): boolean => {
  const size = emits[0] | 0;
  for (let word = 0; word < width; word++) {
    emitted[size + word] = registers[emits[start + word]] | 0;
  }
  const end = (size + width) | 0;
  emits[0] = end;
  return end > (emits[1] | 0);
};

/** Runs operations until one that calls other code or fails, and returns its offset. */
export const runWords = (
  code: Int32Array,
  steps: RuleStep[],
  registers: Int32Array,
  references: Plain[],
  tables: Int32Array[],
  slices: Int32Array,
  runs: Int32Array,
  runStarts: Int32Array,
  calls: (() => unknown)[],
  pools: (RecPool | undefined)[],
  start: number,
  batch: StateBatch,
): number => {
  let current = steps[(start / OP_STRIDE) | 0];
  for (;;) {
    const target = current.target | 0;
    const first = current.first | 0;
    const second = current.second | 0;
    switch (current.kind | 0) {
      case 0 satisfies typeof Operation.Jump:
        current = current.jump;
        continue;
      case 1 satisfies typeof Operation.JumpEqual:
        if ((registers[target] | 0) === (registers[first] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 2 satisfies typeof Operation.JumpNotEqual:
        if ((registers[target] | 0) !== (registers[first] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 3 satisfies typeof Operation.JumpLess:
        if ((registers[target] | 0) < (registers[first] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 4 satisfies typeof Operation.JumpAtLeast:
        if ((registers[target] | 0) >= (registers[first] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 5 satisfies typeof Operation.JumpBelow:
        if ((registers[target] ^ -2147483648) < (registers[first] ^ -2147483648)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 6 satisfies typeof Operation.JumpNotBelow:
        if ((registers[target] ^ -2147483648) >= (registers[first] ^ -2147483648)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 7 satisfies typeof Operation.JumpFieldEqual:
        if (((registers[target] >>> first) & second) === (current.third | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 8 satisfies typeof Operation.JumpFieldNotEqual:
        if (((registers[target] >>> first) & second) !== (current.third | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 9 satisfies typeof Operation.JumpNoBits:
        if ((registers[target] & registers[first]) === 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 10 satisfies typeof Operation.JumpAnyBits:
        if ((registers[target] & registers[first]) !== 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 11 satisfies typeof Operation.JumpMaskEqual:
        if ((registers[target] & registers[first]) === (registers[second] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 12 satisfies typeof Operation.JumpMaskNotEqual:
        if ((registers[target] & registers[first]) !== (registers[second] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 13 satisfies typeof Operation.JumpNoTableBits:
        if ((registers[target] & readWord(tables[first], registers[second])) === 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 14 satisfies typeof Operation.JumpAnyTableBits:
        if ((registers[target] & readWord(tables[first], registers[second])) !== 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 15 satisfies typeof Operation.JumpFieldInMask:
        if (((current.third >>> ((registers[target] >>> first) & second)) & 1) !== 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 16 satisfies typeof Operation.JumpFieldNotInMask:
        if (((current.third >>> ((registers[target] >>> first) & second)) & 1) === 0) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 17 satisfies typeof Operation.JumpSameArray:
        if (references[target] === references[first]) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 19 satisfies typeof Operation.JumpMixedLess: {
        const left = references[target];
        const right = references[first];
        if (typeof left !== "number" || typeof right !== "number") return current.offset;
        if (left < right) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 20 satisfies typeof Operation.JumpMixedAtLeast: {
        const left = references[target];
        const right = references[first];
        if (typeof left !== "number" || typeof right !== "number") return current.offset;
        if (left >= right) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 58 satisfies typeof Operation.Call: {
        const value = calls[first]();
        const word = typeof value === "boolean" ? (value ? 1 : 0) : value;
        if (typeof word !== "number" || word !== (word | 0)) throw DEOPT;
        registers[target] = word;
        current = current.next;
        continue;
      }
      case 62 satisfies typeof Operation.CallArray: {
        const value = calls[first]();
        const isPlain =
          Array.isArray(value) || typeof value === "number" || typeof value === "boolean";
        if (!isPlain) throw DEOPT;
        references[target] = value;
        current = current.next;
        continue;
      }
      case 67 satisfies typeof Operation.MixedSubtract: {
        const left = references[first];
        const right = references[second];
        if (typeof left !== "number" || typeof right !== "number") return current.offset;
        const value = left - right;
        if (value !== (value | 0)) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 53 satisfies typeof Operation.AppendItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const copy = items.slice();
        copy.push(getItem(registers, references, current.third | 0, second));
        references[target] = copy;
        current = current.next;
        continue;
      }
      case 55 satisfies typeof Operation.TailArray: {
        const items = references[first];
        if (!Array.isArray(items) || items.length === 0) return current.offset;
        references[target] = items.slice(1);
        current = current.next;
        continue;
      }
      case 18 satisfies typeof Operation.JumpDifferentArray:
        if (references[target] !== references[first]) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      case 21 satisfies typeof Operation.Move:
        registers[target] = registers[first] | 0;
        current = current.next;
        continue;
      case 22 satisfies typeof Operation.BitAnd:
        registers[target] = registers[first] & registers[second];
        current = current.next;
        continue;
      case 23 satisfies typeof Operation.BitOr:
        registers[target] = registers[first] | registers[second];
        current = current.next;
        continue;
      case 24 satisfies typeof Operation.BitXor:
        registers[target] = registers[first] ^ registers[second];
        current = current.next;
        continue;
      case 25 satisfies typeof Operation.Add: {
        const value = (registers[first] | 0) + (registers[second] | 0);
        if (value !== (value | 0)) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 26 satisfies typeof Operation.Subtract: {
        const value = (registers[first] | 0) - (registers[second] | 0);
        if (value !== (value | 0)) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 27 satisfies typeof Operation.Multiply: {
        const left = registers[first] | 0;
        const right = registers[second] | 0;
        const value = Math.imul(left, right);
        if (left * right !== value) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 28 satisfies typeof Operation.ShiftLeft:
        registers[target] = registers[first] << registers[second];
        current = current.next;
        continue;
      case 29 satisfies typeof Operation.ShiftRight:
        registers[target] = registers[first] >> registers[second];
        current = current.next;
        continue;
      case 30 satisfies typeof Operation.ShiftRightUnsigned:
        registers[target] = registers[first] >>> registers[second];
        current = current.next;
        continue;
      case 31 satisfies typeof Operation.BitNot:
        registers[target] = ~registers[first];
        current = current.next;
        continue;
      case 32 satisfies typeof Operation.Field:
        registers[target] = (registers[first] >>> second) & current.third;
        current = current.next;
        continue;
      case 33 satisfies typeof Operation.FieldAt:
        registers[target] = (registers[first] >>> registers[second]) & current.third;
        current = current.next;
        continue;
      case 34 satisfies typeof Operation.MultiplyAddField: {
        const field = current.fourth | 0;
        const item = (registers[current.third] >>> (field & 31)) & ((1 << (field >>> 5)) - 1);
        const value = (registers[first] | 0) * (registers[second] | 0) + item;
        if (value !== (value | 0)) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 35 satisfies typeof Operation.Replace:
        registers[target] = (registers[first] & registers[second]) | current.third;
        current = current.next;
        continue;
      case 36 satisfies typeof Operation.Load:
        registers[target] = readWord(tables[first], registers[second]);
        current = current.next;
        continue;
      case 37 satisfies typeof Operation.LoadOrCall: {
        const value = readWord(tables[first], registers[second]);
        if (value === (current.fourth | 0)) return current.offset;
        registers[target] = value;
        current = current.next;
        continue;
      }
      case 38 satisfies typeof Operation.CountLeadingZeros:
        registers[target] = Math.clz32(registers[first]);
        current = current.next;
        continue;
      case 45 satisfies typeof Operation.LoadChecked: {
        const item = tables[first][registers[second]];
        if (item === undefined) return current.offset;
        registers[target] = item;
        current = current.next;
        continue;
      }
      case 46 satisfies typeof Operation.LoadItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next;
        continue;
      }
      case 47 satisfies typeof Operation.LoadArray: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (!Array.isArray(item)) return current.offset;
        references[target] = item;
        current = current.next;
        continue;
      }
      case 130 satisfies typeof Operation.JumpSameItems: {
        const items = references[first];
        const others = references[current.next.first];
        if (!Array.isArray(items) || !Array.isArray(others)) return current.offset;
        const item = items[registers[second]];
        const other = others[registers[current.next.second]];
        if (!Array.isArray(item) || !Array.isArray(other)) return current.offset;
        references[target] = item;
        references[current.third] = other;
        current = item === other ? current.jump : current.next.next.next;
        continue;
      }
      case 48 satisfies typeof Operation.Length: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        registers[target] = items.length;
        current = current.next;
        continue;
      }
      case 49 satisfies typeof Operation.MoveArray:
        references[target] = references[first];
        current = current.next;
        continue;
      case 57 satisfies typeof Operation.Store:
        tables[target][registers[first]] = registers[second] | 0;
        current = current.next;
        continue;
      case 63 satisfies typeof Operation.LoadMixed: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (item === undefined) return current.offset;
        references[target] = item;
        current = current.next;
        continue;
      }
      case 65 satisfies typeof Operation.Unbox: {
        const item = references[first];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next;
        continue;
      }
      case 111 satisfies typeof Operation.UnboxOperand: {
        const item = references[first];
        if (typeof item === "boolean") {
          registers[target] = item ? 1 : 0;
          break;
        }
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next;
        continue;
      }
      case 70 satisfies typeof Operation.LoadBoolean: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (typeof item !== "boolean") return current.offset;
        registers[target] = item ? 1 : 0;
        current = current.next;
        continue;
      }
      case 71 satisfies typeof Operation.NextBit: {
        const bits = registers[first] | 0;
        if (bits === 0) {
          current = current.jump;
          continue;
        }
        registers[target] = 31 - Math.clz32(bits & -bits);
        registers[first] = bits & (bits - 1);
        current = current.next;
        continue;
      }
      case 72 satisfies typeof Operation.NextItem: {
        const items = references[current.third];
        if (!Array.isArray(items)) return current.offset;
        const index = (registers[target] | 0) + (registers[second] | 0);
        if (index !== (index | 0)) return current.offset;
        registers[target] = index;
        registers[first] = items.length;
        if (index < items.length) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 73 satisfies typeof Operation.NextWord: {
        const index = (registers[target] | 0) + (registers[second] | 0);
        if (index !== (index | 0)) return current.offset;
        registers[target] = index;
        if (index < (registers[first] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 74 satisfies typeof Operation.LoadItemNear: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[(registers[second] | 0) + current.third];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next;
        continue;
      }
      case 75 satisfies typeof Operation.JumpItemEqual: {
        const items = references[target];
        if (!Array.isArray(items)) return current.offset;
        const item = items[(registers[first] | 0) + second];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        if ((item | 0) === (registers[current.third] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 76 satisfies typeof Operation.JumpItemNotEqual: {
        const items = references[target];
        if (!Array.isArray(items)) return current.offset;
        const item = items[(registers[first] | 0) + second];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        if ((item | 0) !== (registers[current.third] | 0)) {
          current = current.jump;
          continue;
        }
        current = current.next;
        continue;
      }
      case 77 satisfies typeof Operation.LoadTableItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = readWord(tables[current.third], item);
        current = current.next;
        continue;
      }
      case 79 satisfies typeof Operation.LoadTagged: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const tag = items[registers[second]];
        if (typeof tag !== "number" || tag !== (tag | 0)) return current.offset;
        const item = items[readWord(tables[current.third], tag)];
        if (item === undefined) return current.offset;
        references[target] = item;
        current = current.next;
        continue;
      }
      case 80 satisfies typeof Operation.FindEqualItem:
      case 81 satisfies typeof Operation.FindOtherItem: {
        const items = references[current.next.target];
        if (!Array.isArray(items)) return current.offset;
        const distance = current.next.second | 0;
        const wanted = registers[current.next.third] | 0;
        const isEqual = current.kind === (80 satisfies typeof Operation.FindEqualItem);
        let bits = registers[first] | 0;
        let position = registers[target] | 0;
        let isFound = false;
        while (bits !== 0 && !isFound) {
          position = 31 - Math.clz32(bits & -bits);
          bits &= bits - 1;
          const item = items[position + distance];
          if (typeof item !== "number" || item !== (item | 0)) return current.offset;
          isFound = ((item | 0) === wanted) === isEqual;
        }
        registers[target] = position;
        registers[first] = bits;
        current = isFound ? current.next.next : current.jump;
        continue;
      }
      case 82 satisfies typeof Operation.FindTagged: {
        const list = references[first];
        if (!Array.isArray(list)) return current.offset;
        const next = current.jump;
        const isCounted = next.kind === (73 satisfies typeof Operation.NextWord);
        const length = isCounted ? registers[next.first] | 0 : list.length;
        const step = registers[next.second] | 0;
        const position = registers[current.next.second] | 0;
        const table = tables[current.next.third];
        const wanted = references[current.third];
        let index = registers[second] | 0;
        let isFound = false;
        for (;;) {
          const item = list[index];
          if (!Array.isArray(item)) return current.offset;
          const tag = item[position];
          if (typeof tag !== "number" || tag !== (tag | 0)) return current.offset;
          const value = item[readWord(table, tag)];
          if (value === undefined) return current.offset;
          isFound = value === wanted;
          if (!isFound) {
            index += step;
            if (index !== (index | 0)) return current.offset;
            if (index < length) continue;
          }
          references[target] = item;
          references[current.next.target] = value;
          break;
        }
        registers[second] = index;
        registers[next.first] = length;
        current = isFound ? current.next.next.next : next.next;
        continue;
      }
      case 102 satisfies typeof Operation.FindTaggedPair: {
        const list = references[first];
        if (!Array.isArray(list)) return current.offset;
        const next = current.jump;
        const isCounted = next.kind === (73 satisfies typeof Operation.NextWord);
        const length = isCounted ? registers[next.first] | 0 : list.length;
        const step = registers[next.second] | 0;
        const position = registers[current.next.second] | 0;
        const table = tables[current.next.third];
        const wanted = references[current.third];
        const placePosition = registers[current.next.next.next.second] | 0;
        const placeTable = tables[current.next.next.next.third];
        const limit = registers[current.next.next.next.next.first] | 0;
        const otherPosition = registers[current.next.next.next.next.next.second] | 0;
        const otherTable = tables[current.next.next.next.next.next.third];
        const other = current.next.next.next.next.next.target | 0;
        const isFirst = (current.next.next.next.next.next.next.target | 0) === other;
        const otherWanted =
          references[
            isFirst
              ? current.next.next.next.next.next.next.first
              : current.next.next.next.next.next.next.target
          ];
        let index = registers[second] | 0;
        let found = 0;
        for (;;) {
          const item = list[index];
          if (!Array.isArray(item)) return current.offset;
          const tag = item[position];
          if (typeof tag !== "number" || tag !== (tag | 0)) return current.offset;
          const value = item[readWord(table, tag)];
          if (value === undefined) return current.offset;
          if (value === wanted) {
            const placeTag = item[placePosition];
            const otherTag = item[otherPosition];
            found = 3;
            if (
              typeof placeTag === "number" &&
              typeof otherTag === "number" &&
              placeTag === (placeTag | 0) &&
              otherTag === (otherTag | 0)
            ) {
              const place = readWord(placeTable, placeTag);
              const otherValue = item[readWord(otherTable, otherTag)];
              if (place >= limit && otherValue !== undefined) {
                found = otherValue === otherWanted ? 7 : 0;
                registers[current.next.next.next.target] = place;
                references[other] = otherValue;
              }
            }
          }
          if (found === 0) {
            index += step;
            if (index !== (index | 0)) return current.offset;
            if (index < length) continue;
          }
          references[target] = item;
          references[current.next.target] = value;
          break;
        }
        registers[second] = index;
        registers[next.first] = length;
        if (found === 0) current = next.next;
        else for (; found > 0; found = (found - 1) | 0) current = current.next;
        continue;
      }
      case 83 satisfies typeof Operation.FindRecord: {
        const list = references[first];
        if (!Array.isArray(list)) return current.offset;
        const end = findRecord(list, current, registers, references);
        if (end === current) return current.offset;
        current = end;
        continue;
      }
      case 39 satisfies typeof Operation.HashByte:
        hashByte(registers, target, first, slices, registers[second] | 0);
        current = current.next;
        continue;
      case 40 satisfies typeof Operation.HashWord:
        hashWord(registers, target, first, slices, registers[second] | 0);
        current = current.next;
        continue;
      case 88 satisfies typeof Operation.HashTagged:
        hashTagged(registers, target, first, slices, second, registers[current.third] | 0);
        current = current.next;
        continue;
      case 41 satisfies typeof Operation.HashRun:
        hashRun(registers, target, first, runs, registers[second] | 0);
        current = current.next;
        continue;
      case 42 satisfies typeof Operation.HashScalar:
        hashScalar(
          registers,
          target,
          first,
          slices,
          runs,
          runStarts,
          tables[second],
          registers[current.third],
        );
        current = current.next;
        continue;
      case 43 satisfies typeof Operation.HashTerms:
        hashTerms(registers, target, first, tables[second], tables[current.third]);
        current = current.next;
        continue;
      case 78 satisfies typeof Operation.HashItem: {
        const entry = (registers[current.third] | 0) * 3;
        if (entry !== (entry | 0)) return current.offset;
        hashScalar(registers, target, first, slices, runs, runStarts, tables[second], entry);
        current = current.next;
        continue;
      }
      case 56 satisfies typeof Operation.NewArray:
        references[target] = [];
        current = current.next;
        continue;
      case 54 satisfies typeof Operation.PushItem: {
        const items = references[target];
        if (!Array.isArray(items)) return current.offset;
        items.push(
          second === ItemKind.Array
            ? references[first]
            : second === ItemKind.Boolean
              ? registers[first] !== 0
              : registers[first],
        );
        current = current.next;
        continue;
      }
      case 64 satisfies typeof Operation.Box:
        references[target] =
          second === ItemKind.Array
            ? references[first]
            : second === ItemKind.Boolean
              ? registers[first] !== 0
              : registers[first];
        current = current.next;
        continue;
      case 52 satisfies typeof Operation.StoreItem: {
        const items = references[target];
        if (!Array.isArray(items)) return current.offset;
        let store = current;
        do {
          const kind = store.third | 0;
          const source = store.second | 0;
          items[registers[store.first]] =
            kind === ItemKind.Array
              ? references[source]
              : kind === ItemKind.Boolean
                ? registers[source] !== 0
                : registers[source];
          store = store.next;
        } while (store.kind === STORE_ITEM && store.target === target);
        current = store;
        continue;
      }
      case 119 satisfies typeof Operation.LoadNestedArray: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const inner = items[registers[second]];
        if (!Array.isArray(inner)) return current.offset;
        const item = inner[registers[current.third]];
        if (!Array.isArray(item)) return current.offset;
        references[target] = item;
        current = current.next.next;
        continue;
      }
      case 120 satisfies typeof Operation.LoadNestedItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const inner = items[registers[second]];
        if (!Array.isArray(inner)) return current.offset;
        const item = inner[registers[current.third]];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next.next;
        continue;
      }
      case 121 satisfies typeof Operation.LoadDeepItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const outer = items[registers[second]];
        if (!Array.isArray(outer)) return current.offset;
        const inner = outer[registers[current.third]];
        if (!Array.isArray(inner)) return current.offset;
        const item = inner[registers[current.fourth]];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        registers[target] = item;
        current = current.next.next.next;
        continue;
      }
      case 122 satisfies typeof Operation.JumpMixedLessWord: {
        const left = references[target];
        if (typeof left !== "number") return current.offset;
        const isLess = left < registers[first];
        current = isLess ? current.jump : current.next.next;
        continue;
      }
      case 123 satisfies typeof Operation.JumpMixedAtLeastWord: {
        const left = references[target];
        if (typeof left !== "number") return current.offset;
        const isAtLeast = left >= registers[first];
        current = isAtLeast ? current.jump : current.next.next;
        continue;
      }
      case 128 satisfies typeof Operation.JumpMixedNotWord: {
        const left = references[target];
        const isEqual = typeof left === "number" && left === registers[first];
        current = isEqual ? current.next.next : current.jump;
        continue;
      }
      case 124 satisfies typeof Operation.MoveAndJump:
        registers[target] = registers[first] | 0;
        current = current.jump;
        continue;
      case 125 satisfies typeof Operation.UnboxAndStore: {
        const item = references[first];
        const items = references[current.next.target | 0];
        if (typeof item !== "number" || item !== (item | 0) || !Array.isArray(items))
          return current.offset;
        registers[target] = item;
        items[registers[current.next.first]] = item;
        current = current.next.next;
        continue;
      }
      case 50 satisfies typeof Operation.CopyArray: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        references[target] = items.slice();
        current = current.next;
        continue;
      }
      case 89 satisfies typeof Operation.AdvanceDigits: {
        const digits = references[first];
        if (!Array.isArray(digits)) return current.offset;
        references[target] = advanceDigits(digits, registers[second] | 0);
        current = current.next;
        continue;
      }
      case 90 satisfies typeof Operation.PickItems: {
        const items = references[first];
        const digits = references[second];
        if (!Array.isArray(items) || !Array.isArray(digits)) return current.offset;
        references[target] = pickItems(items, digits);
        current = current.next;
        continue;
      }
      case 96 satisfies typeof Operation.AdvanceItems: {
        const digits = references[first];
        const items = references[second];
        const picked = references[current.third];
        if (!Array.isArray(digits) || !Array.isArray(items) || !Array.isArray(picked)) {
          return current.offset;
        }
        references[target] = advanceItems(digits, items, picked);
        current = current.next;
        continue;
      }
      case 91 satisfies typeof Operation.Same:
        registers[target] = isSame(references[first], references[second]) ? 1 : 0;
        current = current.next;
        continue;
      case 129 satisfies typeof Operation.CountShared:
        registers[target] = countShared(references[first], references[second], current.third) | 0;
        current = current.next;
        continue;
      case 92 satisfies typeof Operation.RankMask: {
        const ranks = tables[first];
        let ranked = 0;
        for (let rest = registers[second] | 0; rest !== 0; rest &= rest - 1) {
          ranked |= 1 << readWord(ranks, 31 - Math.clz32(rest & -rest));
        }
        registers[target] = ranked;
        current = current.next;
        continue;
      }
      case 132 satisfies typeof Operation.GetTestRow:
        registers[target] = getTestRow(references[first]) | 0;
        current = current.next;
        continue;
      case 131 satisfies typeof Operation.SelectIds:
        registers[target] = selectIds(
          registers,
          first,
          tables[second],
          0,
          1,
          tables[second + 1],
          tables[second + 2],
          current.third | 0,
        );
        current = current.next;
        continue;
      case 103 satisfies typeof Operation.FirstId:
        registers[target] = getFirstId(
          tables[second],
          tables[second + 1],
          tables[second + 2],
          tables[second + 3],
          tables[second + 4],
          registers[first],
        );
        current = current.next;
        continue;
      case 93 satisfies typeof Operation.SubsetMask: {
        const bits = references[first];
        if (!Array.isArray(bits)) return current.offset;
        const last = bits.length - 1;
        let subset = 0;
        for (let rest = registers[second] | 0; rest !== 0; rest &= rest - 1) {
          const bit = bits[last - 31 + Math.clz32(rest & -rest)];
          if (typeof bit !== "number") return current.offset;
          subset |= 1 << bit;
        }
        registers[target] = subset;
        current = current.next;
        continue;
      }
      case 94 satisfies typeof Operation.PackSetBool: {
        const index = registers[second] | 0;
        if (index < 0 || index >= (current.fourth | 0)) return current.offset;
        const bit = 1 << index;
        const isSet = (registers[current.third] | 0) !== 0;
        registers[target] = isSet ? registers[first] | bit : registers[first] & ~bit;
        current = current.next;
        continue;
      }
      case 95 satisfies typeof Operation.PackSet: {
        const layout = current.fourth | 0;
        const bits = layout >>> 8;
        const mask = (1 << bits) - 1;
        const index = registers[second] | 0;
        const value = registers[current.third] | 0;
        if (index < 0 || index >= (layout & 255) || value < 0 || value > mask)
          return current.offset;
        const shift = index * bits;
        registers[target] = (registers[first] & ~(mask << shift)) | (value << shift);
        current = current.next;
        continue;
      }
      case 84 satisfies typeof Operation.Modulo: {
        const right = registers[second] | 0;
        if (right <= 0) return current.offset;
        const rest = ((registers[first] | 0) % right) | 0;
        registers[target] = rest < 0 ? (rest + right) | 0 : rest;
        current = current.next;
        continue;
      }
      case 85 satisfies typeof Operation.Divide: {
        const left = registers[first] | 0;
        const right = registers[second] | 0;
        if (right === 0 || (right === -1 && left === -2147483648)) return current.offset;
        const quotient = (left / right) | 0;
        const isRounded = quotient * right !== left && left < 0 !== right < 0;
        registers[target] = isRounded ? quotient - 1 : quotient;
        current = current.next;
        continue;
      }
      case 86 satisfies typeof Operation.HasBit: {
        const bit = registers[second] | 0;
        registers[target] = bit >= 0 && bit < MASK_BITS ? (registers[first] >>> bit) & 1 : 0;
        current = current.next;
        continue;
      }
      case 87 satisfies typeof Operation.CountBits:
        registers[target] = countBits(registers[first] | 0);
        current = current.next;
        continue;
      case 51 satisfies typeof Operation.SetItem: {
        const items = references[first];
        const index = registers[second] | 0;
        if (!Array.isArray(items) || index < 0 || index >= items.length) return current.offset;
        const kind = current.fourth | 0;
        const from = current.third | 0;
        const item =
          kind === ItemKind.Array
            ? references[from]
            : kind === ItemKind.Boolean
              ? registers[from] !== 0
              : registers[from];
        if (items[index] === item) {
          references[target] = items;
        } else {
          const copy = items.slice();
          copy[index] = item;
          references[target] = copy;
        }
        current = current.next;
        continue;
      }
      case 97 satisfies typeof Operation.HasItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > MAXIMUM_SHORT_SET) return current.offset;
        const item = getItem(registers, references, current.third | 0, second);
        registers[target] = findSame(items, item) === -1 ? 0 : 1;
        current = current.next;
        continue;
      }
      case 98 satisfies typeof Operation.HasItems: {
        const wanted = references[first];
        const items = references[second];
        if (!Array.isArray(items) || !Array.isArray(wanted)) return current.offset;
        if (items.length > MAXIMUM_SHORT_SET && wanted.length > 0) return current.offset;
        registers[target] = hasEvery(items, wanted) ? 1 : 0;
        current = current.next;
        continue;
      }
      case 99 satisfies typeof Operation.WithoutItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > MAXIMUM_SCANNED_SET) return current.offset;
        const item = getItem(registers, references, current.third | 0, second);
        references[target] = withoutItem(items, item);
        current = current.next;
        continue;
      }
      case 68 satisfies typeof Operation.SaveFrame: {
        const words = (target + 2) | 0;
        const arrays = (words + (code[target] | 0)) | 0;
        const end = (arrays + (code[target + 1] | 0)) | 0;
        let top = registers[first] | 0;
        if (top + (arrays - words) + 2 > registers.length) return current.offset;
        for (let index = words; index < arrays; index++) {
          registers[top] = registers[code[index] | 0] | 0;
          top = (top + 1) | 0;
        }
        registers[top] = target;
        registers[top + 1] = current.fourth | 0;
        registers[first] = top + 2;
        let saved = registers[first + 1] | 0;
        for (let index = arrays; index < end; index++) {
          references[saved] = references[code[index] | 0];
          saved = (saved + 1) | 0;
        }
        registers[first + 1] = saved;
        current = current.next;
        continue;
      }
      case 69 satisfies typeof Operation.RestoreFrame: {
        let top = ((registers[first] | 0) - 2) | 0;
        const site = registers[top] | 0;
        current = steps[(registers[top + 1] / OP_STRIDE) | 0];
        const words = (site + 2) | 0;
        const arrays = (words + (code[site] | 0)) | 0;
        for (let index = (arrays - 1) | 0; index >= words; index--) {
          top = (top - 1) | 0;
          registers[code[index] | 0] = registers[top] | 0;
        }
        registers[first] = top;
        let saved = registers[first + 1] | 0;
        for (let index = (arrays + (code[site + 1] | 0) - 1) | 0; index >= arrays; index--) {
          saved = (saved - 1) | 0;
          references[code[index] | 0] = references[saved];
        }
        registers[first + 1] = saved;
        continue;
      }
      case 100 satisfies typeof Operation.WithItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > 0) return current.offset;
        references[target] = [getItem(registers, references, current.third | 0, second)];
        current = current.next;
        continue;
      }
      case 104 satisfies typeof Operation.StartList: {
        const index = registers[first] | 0;
        registers[target] = index;
        const items = references[current.next.first | 0];
        if (!Array.isArray(items)) break;
        const length = items.length;
        registers[current.next.target | 0] = length;
        current = index >= length ? current.next.next.jump : current.next.next.next;
        continue;
      }
      case 105 satisfies typeof Operation.StartListCopy: {
        const index = registers[first] | 0;
        registers[target] = index;
        const items = references[current.next.first | 0];
        if (!Array.isArray(items)) break;
        references[current.next.target | 0] = items;
        const length = items.length;
        registers[current.next.next.target | 0] = length;
        current = index >= length ? current.next.next.next.jump : current.next.next.next.next;
        continue;
      }
      case 106 satisfies typeof Operation.LoadMixedPair:
      case 107 satisfies typeof Operation.JumpDifferentItem: {
        const list = references[first];
        if (!Array.isArray(list)) return current.offset;
        const item = list[registers[second]];
        if (!Array.isArray(item)) return current.offset;
        const value = item[registers[current.next.second | 0]];
        if (value === undefined) return current.offset;
        references[target] = item;
        references[current.next.target | 0] = value;
        if (current.kind === (106 satisfies typeof Operation.LoadMixedPair)) {
          current = current.next.next;
          continue;
        }
        const isSameItem =
          references[current.next.next.target | 0] === references[current.next.next.first | 0];
        current = isSameItem ? current.next.next.next : current.next.next.jump;
        continue;
      }
      case 108 satisfies typeof Operation.AddBit: {
        const bit = (registers[first] | 0) << (registers[second] | 0);
        registers[target] = bit;
        registers[current.next.target | 0] = registers[current.next.first | 0] | 0 | bit;
        current = current.next.next;
        continue;
      }
      case 109 satisfies typeof Operation.FlipBit: {
        const bit = (registers[first] | 0) << (registers[second] | 0);
        registers[target] = bit;
        registers[current.next.target | 0] = (registers[current.next.first | 0] | 0) ^ bit;
        current = current.next.next;
        continue;
      }
      case 110 satisfies typeof Operation.FlipBitAndJump: {
        const bit = (registers[first] | 0) << (registers[second] | 0);
        registers[target] = bit;
        const rest = (registers[current.next.first | 0] | 0) ^ bit;
        registers[current.next.target | 0] = rest;
        const isDone = rest === (registers[current.next.next.first | 0] | 0);
        current = isDone ? current.next.next.next : current.next.next.jump;
        continue;
      }
      case 112 satisfies typeof Operation.JumpOutside: {
        const value = registers[target] | 0;
        if (value < (registers[first] | 0)) current = current.jump;
        else if ((registers[current.next.target | 0] | 0) < value) current = current.next.jump;
        else current = current.next.next;
        continue;
      }
      case 113 satisfies typeof Operation.JumpFieldOutside: {
        const value = (registers[first] >>> second) & current.third;
        registers[target] = value;
        if (value < (registers[current.next.first | 0] | 0)) current = current.next.jump;
        else if ((registers[current.next.next.target | 0] | 0) < value)
          current = current.next.next.jump;
        else current = current.next.next.next;
        continue;
      }
      case 114 satisfies typeof Operation.JumpItemOutside: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const item = items[registers[second]];
        if (typeof item !== "number" || item !== (item | 0)) return current.offset;
        const value = item | 0;
        registers[target] = value;
        if (value < (registers[current.next.first | 0] | 0)) current = current.next.jump;
        else if ((registers[current.next.next.target | 0] | 0) < value)
          current = current.next.next.jump;
        else current = current.next.next.next;
        continue;
      }
      case 115 satisfies typeof Operation.LoadField: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const tag = items[registers[second]];
        if (typeof tag !== "number" || tag !== (tag | 0)) return current.offset;
        const place = readWord(tables[current.third], tag);
        registers[target] = place;
        if (place < (registers[current.next.first | 0] | 0)) {
          current = current.next.jump;
          continue;
        }
        const item = items[place];
        if (item === undefined) return current.offset;
        references[current.next.next.target | 0] = item;
        current = current.next.next.next;
        continue;
      }
      case 116 satisfies typeof Operation.MakeArray:
        references[target] = makeArray(current, registers, references, first);
        for (let place = 0; place <= first; place = (place + 1) | 0) current = current.next;
        continue;
      case 126 satisfies typeof Operation.WithPushed:
      case 127 satisfies typeof Operation.HasPushed: {
        const pool = pools[current.third];
        const set = references[second];
        if (pool === undefined || !Array.isArray(set)) return current.offset;
        const id = findPushed(pool, current, registers, references, first);
        let call = current;
        for (let place = 0; place <= first; place = (place + 1) | 0) call = call.next;
        if (id === -1) {
          references[target] = makeArray(current, registers, references, first);
          current = call;
          continue;
        }
        const result = call.target | 0;
        if (current.kind === HAS_PUSHED) registers[result] = pool.hasId(set, id) ? 1 : 0;
        else references[result] = pool.withId(set, id);
        current = call.next;
        continue;
      }
      case 117 satisfies typeof Operation.CopyItem: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const index = registers[second] | 0;
        const item = items[index];
        if (!Array.isArray(item)) return current.offset;
        const copy = item.slice();
        references[target] = item;
        references[current.next.target | 0] = copy;
        items[index] = copy;
        current = current.next.next.next;
        continue;
      }
      case 118 satisfies typeof Operation.JumpShorter: {
        const items = references[first];
        if (!Array.isArray(items)) return current.offset;
        const length = items.length;
        registers[target] = length;
        const isInside = (registers[current.next.target | 0] | 0) < length;
        current = isInside ? current.next.jump : current.next.next;
        continue;
      }
      case 59 satisfies typeof Operation.Emit: {
        const last = tables.length - 1;
        if (emitWords(tables[last], tables[last - 1], registers, target + 2, first))
          return current.offset;
        current = current.next;
        continue;
      }
      case 60 satisfies typeof Operation.EmitState:
        if (batch.count >= batch.capacity) return current.offset;
        addState(
          batch,
          tables[tables.length - 2],
          registers,
          references,
          (target + 2) | 0,
          registers[first] | 0,
        );
        current = current.next;
        continue;
      case 61 satisfies typeof Operation.Return: {
        const unchecked = batch.unchecked | 0;
        if (unchecked === 0) return current.offset;
        if (batch.isCollected) batch.results[unchecked] = registers[target];
        else if ((registers[target] | 0) === 0) return current.offset;
        batch.unchecked = (unchecked - 1) | 0;
        loadState(batch, registers, references, (unchecked - 1) | 0);
        current = steps[0];
        continue;
      }
      default:
        return current.offset;
    }
    current = current.next;
  }
};
