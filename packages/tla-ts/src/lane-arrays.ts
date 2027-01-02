import {
  advanceDigits,
  advanceItems,
  findSame,
  hasEvery,
  pickItems,
  withoutItem,
} from "./plain-order";
import type { Operation } from "./rule-operations";
import {
  countShared,
  getFirstId,
  getItem,
  MAXIMUM_SCANNED_SET,
  MAXIMUM_SHORT_SET,
  readWord,
  selectIds,
} from "./rule-words";
import { isSame, type Plain } from "./typed-tier-runtime";

export const LANE_SHIFT = 7;

/** A call that a rule makes, and what it reads and writes besides its result. */
export interface LaneCall {
  run: () => unknown;
  words: Int32Array;
  references: Int32Array;
  /** The tables that the call reads, which each lane has its own copy of. */
  reads: Int32Array;
  /** The tables that the call writes, which each lane has its own copy of. */
  writes: Int32Array;
}

/** The arrays of the states that a rule runs for together, and the calls that it makes for each. */
export class LaneArrays {
  readonly references: Plain[];
  readonly tables: Int32Array[];
  /** The copies that the lanes have of the tables that they write. */
  readonly copies: (Int32Array | undefined)[];
  private readonly calls: (LaneCall | undefined)[];
  private readonly registers: Int32Array;
  private readonly inputs: Plain[];

  constructor(
    references: Plain[],
    tables: Int32Array[],
    calls: (LaneCall | undefined)[],
    registers: Int32Array,
    inputs: Plain[],
    written: Set<number>,
  ) {
    this.references = references.flatMap((reference) =>
      Array.from({ length: 1 << LANE_SHIFT }, () => reference),
    );
    this.tables = tables;
    this.copies = tables.map((table, index) =>
      written.has(index) ||
      calls.some((call) => call?.reads.includes(index) || call?.writes.includes(index))
        ? Int32Array.from(
            { length: table.length << LANE_SHIFT },
            (_word, place) => table[place >> LANE_SHIFT],
          )
        : undefined,
    );
    this.calls = calls;
    this.registers = registers;
    this.inputs = inputs;
  }

  private copyTable(index: number, lane: number, isRead: boolean) {
    const table = this.tables[index];
    const copies = this.copies[index];
    if (copies === undefined) return;
    for (let word = 0; word < table.length; word++) {
      const place = (word << LANE_SHIFT) | lane;
      if (isRead) table[word] = copies[place] | 0;
      else copies[place] = table[word] | 0;
    }
  }

  private call(index: number, lane: number, columns: Int32Array): unknown {
    const call = this.calls[index];
    if (call === undefined) return undefined;
    const registers = this.registers;
    const inputs = this.inputs;
    const words = call.words;
    const references = call.references;
    const reads = call.reads;
    const writes = call.writes;
    for (let input = 0; input < words.length; input++) {
      const register = words[input] | 0;
      registers[register] = columns[(register << LANE_SHIFT) | lane] | 0;
    }
    for (let input = 0; input < references.length; input++) {
      const reference = references[input] | 0;
      inputs[reference] = this.references[(reference << LANE_SHIFT) | lane];
    }
    for (let place = 0; place < reads.length; place++) this.copyTable(reads[place], lane, true);
    const value = call.run();
    for (let place = 0; place < writes.length; place++) this.copyTable(writes[place], lane, false);
    return value;
  }

  private callWord(index: number, lane: number, columns: Int32Array, target: number): boolean {
    const value = this.call(index, lane, columns);
    const word = typeof value === "boolean" ? (value ? 1 : 0) : value;
    if (typeof word !== "number" || word !== (word | 0)) return false;
    columns[target + lane] = word;
    return true;
  }

  private callArray(index: number, lane: number, columns: Int32Array, target: number): boolean {
    const value = this.call(index, lane, columns);
    const isScalar = typeof value === "number" || typeof value === "boolean";
    if (!isScalar && !Array.isArray(value)) return false;
    this.references[target + lane] = value;
    return true;
  }

  /** Makes a call for each lane, drops the lanes whose calls fail, and returns how many are left. */
  callAll(
    index: number,
    columns: Int32Array,
    active: Int32Array,
    count: number,
    target: number,
    isArray: boolean,
    dropped: Int32Array,
  ): number {
    let kept = 0;
    for (let place = 0; place < count; place++) {
      const lane = active[place] | 0;
      let isDone = false;
      try {
        isDone = isArray
          ? this.callArray(index, lane, columns, target)
          : this.callWord(index, lane, columns, target);
      } catch {
        // HACK: the rule runs for this state on its own next, which raises the error in order
      }
      if (isDone) active[kept++] = lane;
      else dropped[lane] = 1;
    }
    return kept;
  }

  /** Tests each lane, drops the lanes that the operation can't test, and returns how many are left. */
  test(
    operation: number,
    columns: Int32Array,
    active: Int32Array,
    count: number,
    target: number,
    first: number,
    second: number,
    operand: number,
    tests: Int32Array,
    dropped: Int32Array,
  ): number {
    const references = this.references;
    const third = operand << LANE_SHIFT;
    const distance = second >> LANE_SHIFT;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const lane = active[index] | 0;
      let test = -1;
      switch (operation) {
        case 17 satisfies typeof Operation.JumpSameArray:
          test = references[target + lane] === references[first + lane] ? 1 : 0;
          break;
        case 18 satisfies typeof Operation.JumpDifferentArray:
          test = references[target + lane] === references[first + lane] ? 0 : 1;
          break;
        case 19 satisfies typeof Operation.JumpMixedLess:
          test = Number(references[target + lane]) < Number(references[first + lane]) ? 1 : 0;
          break;
        case 20 satisfies typeof Operation.JumpMixedAtLeast:
          test = Number(references[target + lane]) >= Number(references[first + lane]) ? 1 : 0;
          break;
        case 72 satisfies typeof Operation.NextItem: {
          const items = references[third + lane];
          if (!Array.isArray(items)) break;
          const next = (columns[target + lane] | 0) + (columns[second + lane] | 0);
          if (next !== (next | 0)) break;
          const length = items.length | 0;
          columns[target + lane] = next;
          columns[first + lane] = length;
          test = next < length ? 1 : 0;
          break;
        }
        case 75 satisfies typeof Operation.JumpItemEqual:
        case 76 satisfies typeof Operation.JumpItemNotEqual: {
          const items = references[target + lane];
          if (!Array.isArray(items)) break;
          const item = items[(columns[first + lane] | 0) + distance];
          if (typeof item !== "number" || item !== (item | 0)) break;
          const isEqual = (item | 0) === (columns[third + lane] | 0);
          test = isEqual === (operation === 75) ? 1 : 0;
          break;
        }
      }
      if (test === -1) dropped[lane] = 1;
      else {
        tests[kept] = test;
        active[kept++] = lane;
      }
    }
    return kept;
  }

  /** Selects records for each lane, which has its own copy of the table that holds them. */
  select(
    columns: Int32Array,
    active: Int32Array,
    count: number,
    target: number,
    first: number,
    table: number,
    words: number,
  ) {
    const copies = this.copies[table];
    if (copies === undefined) return;
    const filter = this.tables[table + 1];
    const ranks = this.tables[table + 2];
    for (let index = 0; index < count; index++) {
      const lane = active[index] | 0;
      const step = 1 << LANE_SHIFT;
      const end = selectIds(columns, first + lane, copies, lane, step, filter, ranks, words);
      columns[target + lane] = (end - lane) >> LANE_SHIFT;
    }
  }

  /** Runs an operation for each lane, drops the lanes that it fails for, and returns how many are left. */
  run(
    operation: number,
    columns: Int32Array,
    active: Int32Array,
    count: number,
    target: number,
    first: number,
    second: number,
    operand: number,
    place: number,
    dropped: Int32Array,
  ): number {
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const lane = active[index] | 0;
      let isDone = false;
      try {
        isDone = this.runOne(
          operation,
          columns,
          lane,
          target + lane,
          first + lane,
          second + lane,
          operand,
          place,
        );
      } catch {
        // HACK: the rule runs for this state on its own next, which raises the error in order
      }
      if (isDone) active[kept++] = lane;
      else dropped[lane] = 1;
    }
    return kept;
  }

  private runOne(
    operation: number,
    columns: Int32Array,
    lane: number,
    target: number,
    first: number,
    second: number,
    operand: number,
    place: number,
  ): boolean {
    const references = this.references;
    const third = (operand << LANE_SHIFT) | lane;
    const kind = second >> LANE_SHIFT;
    switch (operation) {
      case 46 satisfies typeof Operation.LoadItem:
      case 74 satisfies typeof Operation.LoadItemNear: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const distance = operation === 74 ? operand : 0;
        const item = items[(columns[second] | 0) + distance];
        if (typeof item !== "number" || item !== (item | 0)) return false;
        columns[target] = item;
        return true;
      }
      case 47 satisfies typeof Operation.LoadArray: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const item = items[columns[second]];
        if (!Array.isArray(item)) return false;
        references[target] = item;
        return true;
      }
      case 48 satisfies typeof Operation.Length: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        columns[target] = items.length;
        return true;
      }
      case 49 satisfies typeof Operation.MoveArray:
        references[target] = references[first];
        return true;
      case 50 satisfies typeof Operation.CopyArray: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        references[target] = items.slice();
        return true;
      }
      case 51 satisfies typeof Operation.SetItem: {
        const items = references[first];
        const index = columns[second] | 0;
        if (!Array.isArray(items) || index < 0 || index >= items.length) return false;
        const item = getItem(columns, references, place, third);
        if (items[index] === item) references[target] = items;
        else {
          const copy = items.slice();
          copy[index] = item;
          references[target] = copy;
        }
        return true;
      }
      case 52 satisfies typeof Operation.StoreItem: {
        const items = references[target];
        if (!Array.isArray(items)) return false;
        items[columns[first]] = getItem(columns, references, operand, second);
        return true;
      }
      case 53 satisfies typeof Operation.AppendItem: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const copy = items.slice();
        copy.push(getItem(columns, references, operand, second));
        references[target] = copy;
        return true;
      }
      case 54 satisfies typeof Operation.PushItem: {
        const items = references[target];
        if (!Array.isArray(items)) return false;
        items.push(getItem(columns, references, kind, first));
        return true;
      }
      case 55 satisfies typeof Operation.TailArray: {
        const items = references[first];
        if (!Array.isArray(items) || items.length === 0) return false;
        references[target] = items.slice(1);
        return true;
      }
      case 56 satisfies typeof Operation.NewArray:
        references[target] = [];
        return true;
      case 63 satisfies typeof Operation.LoadMixed: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const item = items[columns[second]];
        if (item === undefined) return false;
        references[target] = item;
        return true;
      }
      case 64 satisfies typeof Operation.Box:
        references[target] = getItem(columns, references, kind, first);
        return true;
      case 65 satisfies typeof Operation.Unbox: {
        const item = references[first];
        if (typeof item !== "number" || item !== (item | 0)) return false;
        columns[target] = item;
        return true;
      }
      case 66 satisfies typeof Operation.Truth:
        columns[target] = references[first] ? 1 : 0;
        return true;
      case 67 satisfies typeof Operation.MixedSubtract: {
        const value = Number(references[first]) - Number(references[second]);
        if (value !== (value | 0)) return false;
        columns[target] = value;
        return true;
      }
      case 70 satisfies typeof Operation.LoadBoolean: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const item = items[columns[second]];
        if (typeof item !== "boolean") return false;
        columns[target] = item ? 1 : 0;
        return true;
      }
      case 77 satisfies typeof Operation.LoadTableItem: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const item = items[columns[second]];
        if (typeof item !== "number" || item !== (item | 0)) return false;
        columns[target] = readWord(this.tables[operand], item);
        return true;
      }
      case 79 satisfies typeof Operation.LoadTagged: {
        const items = references[first];
        if (!Array.isArray(items)) return false;
        const tag = items[columns[second]];
        if (typeof tag !== "number" || tag !== (tag | 0)) return false;
        const item = items[readWord(this.tables[operand], tag)];
        if (item === undefined) return false;
        references[target] = item;
        return true;
      }
      case 89 satisfies typeof Operation.AdvanceDigits: {
        const digits = references[first];
        if (!Array.isArray(digits)) return false;
        references[target] = advanceDigits(digits, columns[second] | 0);
        return true;
      }
      case 90 satisfies typeof Operation.PickItems: {
        const items = references[first];
        const digits = references[second];
        if (!Array.isArray(items) || !Array.isArray(digits)) return false;
        references[target] = pickItems(items, digits);
        return true;
      }
      case 96 satisfies typeof Operation.AdvanceItems: {
        const digits = references[first];
        const items = references[second];
        const picked = references[third];
        if (!Array.isArray(digits) || !Array.isArray(items) || !Array.isArray(picked)) return false;
        references[target] = advanceItems(digits, items, picked);
        return true;
      }
      case 91 satisfies typeof Operation.Same:
        columns[target] = isSame(references[first], references[second]) ? 1 : 0;
        return true;
      case 129 satisfies typeof Operation.CountShared:
        columns[target] = countShared(references[first], references[second], operand) | 0;
        return true;
      case 92 satisfies typeof Operation.RankMask: {
        const ranks = this.tables[first >> LANE_SHIFT];
        let ranked = 0;
        for (let rest = columns[second] | 0; rest !== 0; rest &= rest - 1) {
          ranked |= 1 << readWord(ranks, 31 - Math.clz32(rest & -rest));
        }
        columns[target] = ranked;
        return true;
      }
      case 103 satisfies typeof Operation.FirstId:
        columns[target] = getFirstId(
          this.tables[kind],
          this.tables[kind + 1],
          this.tables[kind + 2],
          this.tables[kind + 3],
          this.tables[kind + 4],
          columns[first],
        );
        return true;
      case 93 satisfies typeof Operation.SubsetMask: {
        const bits = references[first];
        if (!Array.isArray(bits)) return false;
        const last = bits.length - 1;
        let subset = 0;
        for (let rest = columns[second] | 0; rest !== 0; rest &= rest - 1) {
          const bit = bits[last - 31 + Math.clz32(rest & -rest)];
          if (typeof bit !== "number") return false;
          subset |= 1 << bit;
        }
        columns[target] = subset;
        return true;
      }
      case 97 satisfies typeof Operation.HasItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > MAXIMUM_SHORT_SET) {
          return this.callWord(place, lane, columns, target - lane);
        }
        const item = getItem(columns, references, operand, second);
        columns[target] = findSame(items, item) === -1 ? 0 : 1;
        return true;
      }
      case 98 satisfies typeof Operation.HasItems: {
        const wanted = references[first];
        const items = references[second];
        const isShort =
          Array.isArray(items) &&
          Array.isArray(wanted) &&
          (items.length <= MAXIMUM_SHORT_SET || wanted.length === 0);
        if (!isShort) return this.callWord(place, lane, columns, target - lane);
        columns[target] = hasEvery(items, wanted) ? 1 : 0;
        return true;
      }
      case 99 satisfies typeof Operation.WithoutItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > MAXIMUM_SCANNED_SET) {
          return this.callArray(place, lane, columns, target - lane);
        }
        references[target] = withoutItem(items, getItem(columns, references, operand, second));
        return true;
      }
      case 100 satisfies typeof Operation.WithItem: {
        const items = references[first];
        if (!Array.isArray(items) || items.length > 0) {
          return this.callArray(place, lane, columns, target - lane);
        }
        references[target] = [getItem(columns, references, operand, second)];
        return true;
      }
    }
    return false;
  }
}
