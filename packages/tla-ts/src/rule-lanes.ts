import { type Operation, OP_STRIDE } from "./rule-operations";
import { LANE_SHIFT, LaneArrays, type LaneCall } from "./lane-arrays";
import { countBits, MASK_BITS, type Plain } from "./typed-tier-runtime";

export const LANES = 1 << LANE_SHIFT;
const MAXIMUM_REGISTERS = 4096;
const MINIMUM_ACTIVE_LANES = Number(process.env.PROBE_LANES ?? 6);
const JUDGED_OPERATIONS = 1 << 15;
const JUDGED_LANES = 1 << 13;
const MAXIMUM_DROPPED_SHARE = 1 / 4;
const NOWHERE = 0x7fffffff;

/** A rule's code, and what it starts from. */
export interface LaneProgram {
  code: Int32Array;
  registers: Int32Array;
  tables: Int32Array[];
  references: Plain[];
  /** The calls that the rule makes, except those that no lane can make. */
  calls: (LaneCall | undefined)[];
  /** Where the calls read their words and arrays. */
  inputs: { registers: Int32Array; references: Plain[] };
  emits: Int32Array;
  stateWidth: number;
  level: { value: number } | undefined;
  levelRegister: number;
}

const LaneKind = {
  Compute: 1,
  Jump: 2,
  Load: 3,
  Store: 4,
  Emit: 5,
  Return: 6,
  Array: 7,
  ArrayJump: 8,
  Call: 9,
  Select: 10,
} as const;

const KINDS = new Uint8Array(132);
for (let operation = 0; operation <= 12; operation++) KINDS[operation] = LaneKind.Jump;
for (const operation of [15, 16, 71, 73]) KINDS[operation] = LaneKind.Jump;
for (let operation = 21; operation <= 35; operation++) KINDS[operation] = LaneKind.Compute;
for (const operation of [38, 84, 85, 86, 87, 94, 95]) KINDS[operation] = LaneKind.Compute;
KINDS[36 satisfies typeof Operation.Load] = LaneKind.Load;
KINDS[37 satisfies typeof Operation.LoadOrCall] = LaneKind.Load;
KINDS[45 satisfies typeof Operation.LoadChecked] = LaneKind.Load;
KINDS[57 satisfies typeof Operation.Store] = LaneKind.Store;
KINDS[58 satisfies typeof Operation.Call] = LaneKind.Call;
KINDS[62 satisfies typeof Operation.CallArray] = LaneKind.Call;
KINDS[131 satisfies typeof Operation.SelectIds] = LaneKind.Select;
KINDS[59 satisfies typeof Operation.Emit] = LaneKind.Emit;
KINDS[61 satisfies typeof Operation.Return] = LaneKind.Return;
for (const operation of [17, 18, 19, 20, 72, 75, 76]) KINDS[operation] = LaneKind.ArrayJump;
for (let operation = 46; operation <= 56; operation++) KINDS[operation] = LaneKind.Array;
for (const operation of [63, 64, 65, 66, 67, 70, 74, 77, 79, 89, 90, 91, 92, 93, 96]) {
  KINDS[operation] = LaneKind.Array;
}
for (const operation of [97, 98, 99, 100, 103, 129]) KINDS[operation] = LaneKind.Array;

const FIRST_OPERATIONS = new Uint8Array(132);
for (let operation = 0; operation < FIRST_OPERATIONS.length; operation++) {
  FIRST_OPERATIONS[operation] = operation;
}
FIRST_OPERATIONS[108 satisfies typeof Operation.AddBit] = 28 satisfies typeof Operation.ShiftLeft;
FIRST_OPERATIONS[109 satisfies typeof Operation.FlipBit] = 28 satisfies typeof Operation.ShiftLeft;
FIRST_OPERATIONS[110 satisfies typeof Operation.FlipBitAndJump] =
  28 satisfies typeof Operation.ShiftLeft;
FIRST_OPERATIONS[112 satisfies typeof Operation.JumpOutside] =
  3 satisfies typeof Operation.JumpLess;
FIRST_OPERATIONS[113 satisfies typeof Operation.JumpFieldOutside] =
  32 satisfies typeof Operation.Field;

const setFirstOperations = (first: number, operations: number[]) => {
  for (const operation of operations) FIRST_OPERATIONS[operation] = first;
};
setFirstOperations(21 satisfies typeof Operation.Move, [
  104 satisfies typeof Operation.StartList,
  105 satisfies typeof Operation.StartListCopy,
]);
setFirstOperations(46 satisfies typeof Operation.LoadItem, [
  114 satisfies typeof Operation.JumpItemOutside,
]);
setFirstOperations(47 satisfies typeof Operation.LoadArray, [
  82 satisfies typeof Operation.FindTagged,
  83 satisfies typeof Operation.FindRecord,
  102 satisfies typeof Operation.FindTaggedPair,
  117 satisfies typeof Operation.CopyItem,
]);
setFirstOperations(48 satisfies typeof Operation.Length, [
  118 satisfies typeof Operation.JumpShorter,
]);
setFirstOperations(56 satisfies typeof Operation.NewArray, [
  116 satisfies typeof Operation.MakeArray,
]);
setFirstOperations(63 satisfies typeof Operation.LoadMixed, [
  106 satisfies typeof Operation.LoadMixedPair,
  107 satisfies typeof Operation.JumpDifferentItem,
]);
setFirstOperations(71 satisfies typeof Operation.NextBit, [
  80 satisfies typeof Operation.FindEqualItem,
  81 satisfies typeof Operation.FindOtherItem,
]);
setFirstOperations(77 satisfies typeof Operation.LoadTableItem, [
  115 satisfies typeof Operation.LoadField,
]);

/** Copies code with each operation on its own. */
export const separateOperations = (code: Int32Array): Int32Array => {
  const separate = code.slice();
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    separate[offset] = FIRST_OPERATIONS[code[offset]];
  }
  return separate;
};

const computeLanes = (
  operation: number,
  columns: Int32Array,
  active: Int32Array,
  count: number,
  target: number,
  first: number,
  second: number,
  operand: number,
  extra: number,
): boolean => {
  switch (operation) {
    case 21 satisfies typeof Operation.Move:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] | 0;
      }
      return true;
    case 22 satisfies typeof Operation.BitAnd:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] & columns[second + lane];
      }
      return true;
    case 23 satisfies typeof Operation.BitOr:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] | columns[second + lane];
      }
      return true;
    case 24 satisfies typeof Operation.BitXor:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] ^ columns[second + lane];
      }
      return true;
    case 25 satisfies typeof Operation.Add: {
      let overflow = 0;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const left = columns[first + lane] | 0;
        const right = columns[second + lane] | 0;
        const value = (left + right) | 0;
        overflow |= (left ^ value) & (right ^ value);
        columns[target + lane] = value;
      }
      return overflow >= 0;
    }
    case 26 satisfies typeof Operation.Subtract: {
      let overflow = 0;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const left = columns[first + lane] | 0;
        const right = columns[second + lane] | 0;
        const value = (left - right) | 0;
        overflow |= (left ^ right) & (left ^ value);
        columns[target + lane] = value;
      }
      return overflow >= 0;
    }
    case 27 satisfies typeof Operation.Multiply:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const left = columns[first + lane] | 0;
        const right = columns[second + lane] | 0;
        const value = Math.imul(left, right);
        if (left * right !== value) return false;
        columns[target + lane] = value;
      }
      return true;
    case 28 satisfies typeof Operation.ShiftLeft:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] << columns[second + lane];
      }
      return true;
    case 29 satisfies typeof Operation.ShiftRight:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] >> columns[second + lane];
      }
      return true;
    case 30 satisfies typeof Operation.ShiftRightUnsigned:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = columns[first + lane] >>> columns[second + lane];
      }
      return true;
    case 31 satisfies typeof Operation.BitNot:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = ~columns[first + lane];
      }
      return true;
    case 32 satisfies typeof Operation.Field: {
      const shift = second >> LANE_SHIFT;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = (columns[first + lane] >>> shift) & operand;
      }
      return true;
    }
    case 33 satisfies typeof Operation.FieldAt:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = (columns[first + lane] >>> columns[second + lane]) & operand;
      }
      return true;
    case 34 satisfies typeof Operation.MultiplyAddField: {
      const added = operand << LANE_SHIFT;
      const shift = extra & 31;
      const mask = (1 << (extra >>> 5)) - 1;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const item = (columns[added + lane] >>> shift) & mask;
        const value = (columns[first + lane] | 0) * (columns[second + lane] | 0) + item;
        if (value !== (value | 0)) return false;
        columns[target + lane] = value;
      }
      return true;
    }
    case 35 satisfies typeof Operation.Replace:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = (columns[first + lane] & columns[second + lane]) | operand;
      }
      return true;
    case 38 satisfies typeof Operation.CountLeadingZeros:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = Math.clz32(columns[first + lane]);
      }
      return true;
    case 84 satisfies typeof Operation.Modulo:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const right = columns[second + lane] | 0;
        if (right <= 0) return false;
        const rest = ((columns[first + lane] | 0) % right) | 0;
        columns[target + lane] = rest < 0 ? (rest + right) | 0 : rest;
      }
      return true;
    case 85 satisfies typeof Operation.Divide:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const left = columns[first + lane] | 0;
        const right = columns[second + lane] | 0;
        if (right === 0 || (right === -1 && left === -2147483648)) return false;
        const quotient = (left / right) | 0;
        const isRounded = quotient * right !== left && left < 0 !== right < 0;
        columns[target + lane] = isRounded ? quotient - 1 : quotient;
      }
      return true;
    case 86 satisfies typeof Operation.HasBit:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const bit = columns[second + lane] | 0;
        columns[target + lane] =
          bit >= 0 && bit < MASK_BITS ? (columns[first + lane] >>> bit) & 1 : 0;
      }
      return true;
    case 87 satisfies typeof Operation.CountBits:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        columns[target + lane] = countBits(columns[first + lane] | 0);
      }
      return true;
    case 94 satisfies typeof Operation.PackSetBool: {
      const value = operand << LANE_SHIFT;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const place = columns[second + lane] | 0;
        if (place < 0 || place >= extra) return false;
        const bit = 1 << place;
        const packed = columns[first + lane] | 0;
        columns[target + lane] = columns[value + lane] === 0 ? packed & ~bit : packed | bit;
      }
      return true;
    }
    case 95 satisfies typeof Operation.PackSet: {
      const from = operand << LANE_SHIFT;
      const length = extra & 255;
      const bits = extra >>> 8;
      const mask = (1 << bits) - 1;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const place = columns[second + lane] | 0;
        const value = columns[from + lane] | 0;
        if (place < 0 || place >= length || value < 0 || value > mask) return false;
        const shift = Math.imul(place, bits);
        columns[target + lane] = (columns[first + lane] & ~(mask << shift)) | (value << shift);
      }
      return true;
    }
    default:
      return false;
  }
};

const testLanes = (
  operation: number,
  columns: Int32Array,
  active: Int32Array,
  count: number,
  target: number,
  first: number,
  second: number,
  operand: number,
  tests: Int32Array,
): boolean => {
  const shift = first >> LANE_SHIFT;
  const mask = second >> LANE_SHIFT;
  switch (operation) {
    case 0 satisfies typeof Operation.Jump:
      for (let index = 0; index < count; index++) tests[index] = 1;
      return true;
    case 1 satisfies typeof Operation.JumpEqual:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        tests[index] = (columns[target + lane] | 0) === (columns[first + lane] | 0) ? 1 : 0;
      }
      return true;
    case 2 satisfies typeof Operation.JumpNotEqual:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        tests[index] = (columns[target + lane] | 0) !== (columns[first + lane] | 0) ? 1 : 0;
      }
      return true;
    case 3 satisfies typeof Operation.JumpLess:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        tests[index] = (columns[target + lane] | 0) < (columns[first + lane] | 0) ? 1 : 0;
      }
      return true;
    case 4 satisfies typeof Operation.JumpAtLeast:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        tests[index] = (columns[target + lane] | 0) >= (columns[first + lane] | 0) ? 1 : 0;
      }
      return true;
    case 5 satisfies typeof Operation.JumpBelow:
    case 6 satisfies typeof Operation.JumpNotBelow: {
      const below = operation === (5 satisfies typeof Operation.JumpBelow) ? 1 : 0;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const isBelow =
          (columns[target + lane] ^ -2147483648) < (columns[first + lane] ^ -2147483648);
        tests[index] = isBelow ? below : below ^ 1;
      }
      return true;
    }
    case 7 satisfies typeof Operation.JumpFieldEqual:
    case 8 satisfies typeof Operation.JumpFieldNotEqual: {
      const equal = operation === (7 satisfies typeof Operation.JumpFieldEqual) ? 1 : 0;
      for (let index = 0; index < count; index++) {
        const field = (columns[target + active[index]] >>> shift) & mask;
        tests[index] = field === operand ? equal : equal ^ 1;
      }
      return true;
    }
    case 9 satisfies typeof Operation.JumpNoBits:
    case 10 satisfies typeof Operation.JumpAnyBits: {
      const none = operation === (9 satisfies typeof Operation.JumpNoBits) ? 1 : 0;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        tests[index] = (columns[target + lane] & columns[first + lane]) === 0 ? none : none ^ 1;
      }
      return true;
    }
    case 11 satisfies typeof Operation.JumpMaskEqual:
    case 12 satisfies typeof Operation.JumpMaskNotEqual: {
      const equal = operation === (11 satisfies typeof Operation.JumpMaskEqual) ? 1 : 0;
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const isEqual =
          (columns[target + lane] & columns[first + lane]) === (columns[second + lane] | 0);
        tests[index] = isEqual ? equal : equal ^ 1;
      }
      return true;
    }
    case 15 satisfies typeof Operation.JumpFieldInMask:
    case 16 satisfies typeof Operation.JumpFieldNotInMask: {
      const inside = operation === (15 satisfies typeof Operation.JumpFieldInMask) ? 1 : 0;
      for (let index = 0; index < count; index++) {
        const field = (columns[target + active[index]] >>> shift) & mask;
        tests[index] = ((operand >>> field) & 1) === inside ? 1 : 0;
      }
      return true;
    }
    case 71 satisfies typeof Operation.NextBit:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const bits = columns[first + lane] | 0;
        tests[index] = bits === 0 ? 1 : 0;
        if (bits === 0) continue;
        columns[target + lane] = 31 - Math.clz32(bits & -bits);
        columns[first + lane] = bits & (bits - 1);
      }
      return true;
    case 73 satisfies typeof Operation.NextWord:
      for (let index = 0; index < count; index++) {
        const lane = active[index] | 0;
        const next = (columns[target + lane] | 0) + (columns[second + lane] | 0);
        if (next !== (next | 0)) return false;
        columns[target + lane] = next;
        tests[index] = next < (columns[first + lane] | 0) ? 1 : 0;
      }
      return true;
    default:
      return false;
  }
};

const splitLanes = (
  active: Int32Array,
  count: number,
  tests: Int32Array,
  heads: Int32Array,
  followers: Int32Array,
  place: number,
): number => {
  let kept = 0;
  let head = heads[place] | 0;
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    if (tests[index] === 0) {
      active[kept++] = lane;
    } else {
      followers[lane] = head;
      head = (lane + 1) | 0;
    }
  }
  heads[place] = head;
  return kept;
};

const parkLanes = (
  active: Int32Array,
  count: number,
  heads: Int32Array,
  followers: Int32Array,
  place: number,
) => {
  let head = heads[place] | 0;
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    followers[lane] = head;
    head = (lane + 1) | 0;
  }
  heads[place] = head;
};

const wakeLanes = (
  active: Int32Array,
  count: number,
  heads: Int32Array,
  followers: Int32Array,
  place: number,
): number => {
  let next = count;
  let waiting = heads[place] | 0;
  heads[place] = 0;
  while (waiting !== 0) {
    const lane = (waiting - 1) | 0;
    active[next++] = lane;
    waiting = followers[lane] | 0;
  }
  return next;
};

const addPlace = (places: Int32Array, place: number) => {
  const step = (place / OP_STRIDE) | 0;
  places[step >>> 5] |= 1 << (step & 31);
};

const removePlace = (places: Int32Array, place: number) => {
  const step = (place / OP_STRIDE) | 0;
  places[step >>> 5] &= ~(1 << (step & 31));
};

const getNextPlace = (places: Int32Array, place: number): number => {
  for (let word = ((place / OP_STRIDE) | 0) >>> 5; word < places.length; word++) {
    const bits = places[word] | 0;
    if (bits === 0) continue;
    return Math.imul((word << 5) + 31 - Math.clz32(bits & -bits), OP_STRIDE);
  }
  return NOWHERE;
};

const emitLanes = (
  columns: Int32Array,
  active: Int32Array,
  count: number,
  emits: Int32Array,
  start: number,
  width: number,
  emitted: Int32Array,
  size: number,
  owners: Int32Array,
) => {
  const first = (size / width) | 0;
  for (let index = 0; index < count; index++) owners[first + index] = active[index] | 0;
  for (let word = 0; word < width; word++) {
    const column = emits[start + word] << LANE_SHIFT;
    let place = (size + word) | 0;
    for (let index = 0; index < count; index++) {
      emitted[place] = columns[column + active[index]] | 0;
      place = (place + width) | 0;
    }
  }
};

const returnLanes = (
  columns: Int32Array,
  active: Int32Array,
  count: number,
  target: number,
  results: Int32Array,
) => {
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    results[lane] = columns[target + lane] | 0;
  }
};

const loadLanes = (
  table: Int32Array,
  columns: Int32Array,
  active: Int32Array,
  count: number,
  target: number,
  second: number,
  isChecked: boolean,
  missing: number,
): boolean => {
  const length = table.length;
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    const place = columns[second + lane] | 0;
    const isInside = place >= 0 && place < length;
    if (isChecked && !isInside) return false;
    const value = isInside ? table[place] | 0 : 0;
    if (value === missing) return false;
    columns[target + lane] = value;
  }
  return true;
};

const markLanes = (active: Int32Array, count: number, marks: Int32Array) => {
  for (let index = 0; index < count; index++) marks[active[index]] = 1;
};

const loadCopies = (
  copies: Int32Array,
  columns: Int32Array,
  active: Int32Array,
  count: number,
  target: number,
  second: number,
) => {
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    columns[target + lane] = copies[(columns[second + lane] << LANE_SHIFT) | lane] | 0;
  }
};

const storeCopies = (
  copies: Int32Array,
  columns: Int32Array,
  active: Int32Array,
  count: number,
  first: number,
  second: number,
) => {
  for (let index = 0; index < count; index++) {
    const lane = active[index] | 0;
    copies[(columns[first + lane] << LANE_SHIFT) | lane] = columns[second + lane] | 0;
  }
};

/** Whether a rule can run for several states at once. A state that needs another operation drops out. */
export const isLaneProgram = (program: LaneProgram): boolean =>
  program.registers.length <= MAXIMUM_REGISTERS && (process.env.PROBE_NOARRAYS !== "1" || !hasArrays(program.code));

const hasArrays = (code: Int32Array) => {
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const kind = KINDS[code[offset]];
    if (kind === LaneKind.Array || kind === LaneKind.ArrayJump || kind === LaneKind.Call || kind === LaneKind.Select) return true;
  }
  return false;
};

const getSelectedTables = (code: Int32Array) => {
  const tables = new Set<number>();
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] !== (131 satisfies typeof Operation.SelectIds)) continue;
    tables.add(code[offset + 3]);
  }
  return tables;
};

/** Drops the lanes that write a word of their own to a table that they share. */
const failSharedStores = (
  code: Int32Array,
  registers: number,
  copies: (Int32Array | undefined)[],
) => {
  const isWritten = new Uint8Array(registers);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const operation = code[offset];
    const kind = KINDS[operation];
    const isResult = kind !== LaneKind.Jump && kind !== LaneKind.Store && kind !== LaneKind.Emit;
    const isCounter =
      operation === (71 satisfies typeof Operation.NextBit) ||
      operation === (72 satisfies typeof Operation.NextItem) ||
      operation === (73 satisfies typeof Operation.NextWord);
    if (isResult || isCounter) isWritten[code[offset + 1]] = 1;
    if (isCounter) isWritten[code[offset + 2]] = 1;
  }
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (KINDS[code[offset]] !== LaneKind.Store || copies[code[offset + 1]] !== undefined) continue;
    if (isWritten[code[offset + 2]] === 1 || isWritten[code[offset + 3]] === 1) {
      code[offset] = 101 satisfies typeof Operation.Fail;
    }
  }
};

/** Runs a rule for several states together, one operation at a time, which spares the engine from choosing the operation for each state. */
export class LaneRunner {
  readonly program: LaneProgram;
  readonly columns: Int32Array;
  readonly arrays: LaneArrays;
  readonly results: Int32Array;
  emitted: Int32Array;
  owners: Int32Array;
  emittedSize: number;
  droppedCount: number;
  readonly dropped: Int32Array;
  private readonly active: Int32Array;
  /** For each place in the code, one more than the first lane that waits there. */
  private readonly heads: Int32Array;
  /** For each lane that waits, one more than the next lane at the same place. */
  private readonly followers: Int32Array;
  /** A bit for each operation where lanes wait. */
  private readonly places: Int32Array;
  private readonly tests: Int32Array;
  private operations: number;
  private laneOperations: number;
  private laneCount: number;
  private droppedTotal: number;

  constructor(program: LaneProgram) {
    const registers = program.registers;
    this.program = program;
    this.columns = new Int32Array(registers.length << LANE_SHIFT);
    for (let register = 0; register < registers.length; register++) {
      const start = register << LANE_SHIFT;
      this.columns.fill(registers[register], start, start + LANES);
    }
    this.arrays = new LaneArrays(
      program.references,
      program.tables,
      program.calls,
      program.inputs.registers,
      program.inputs.references,
      getSelectedTables(program.code),
    );
    failSharedStores(program.code, registers.length, this.arrays.copies);
    this.results = new Int32Array(LANES);
    this.emitted = new Int32Array(LANES * 8 * program.stateWidth);
    this.owners = new Int32Array(LANES * 8);
    this.emittedSize = 0;
    this.droppedCount = 0;
    this.dropped = new Int32Array(LANES);
    this.active = new Int32Array(LANES);
    this.heads = new Int32Array(program.code.length + OP_STRIDE);
    this.followers = new Int32Array(LANES);
    this.places = new Int32Array((program.code.length >>> 5) + 1);
    this.tests = new Int32Array(LANES);
    this.operations = 0;
    this.laneOperations = 0;
    this.laneCount = 0;
    this.droppedTotal = 0;
  }

  isWorthwhile() {
    if (
      this.laneCount >= JUDGED_LANES &&
      this.droppedTotal > this.laneCount * MAXIMUM_DROPPED_SHARE
    ) {
      return false;
    }
    return (
      this.operations < JUDGED_OPERATIONS ||
      this.laneOperations >= this.operations * MINIMUM_ACTIVE_LANES
    );
  }

  private setLevel(level: number) {
    const start = this.program.levelRegister << LANE_SHIFT;
    if (this.columns[start] !== level) this.columns.fill(level, start, start + LANES);
  }

  private grow() {
    const emitted = new Int32Array(this.emitted.length * 2);
    emitted.set(this.emitted);
    this.emitted = emitted;
    const owners = new Int32Array(this.owners.length * 2);
    owners.set(this.owners);
    this.owners = owners;
  }

  private drop(lanes: number) {
    const dropped = this.dropped;
    let count = 0;
    for (let lane = 0; lane < lanes; lane++) count += dropped[lane];
    this.droppedCount = count;
    this.droppedTotal += count;
    if (count === 0) return;
    const emitted = this.emitted;
    const owners = this.owners;
    const emittedSize = this.emittedSize;
    const width = this.program.stateWidth;
    let size = 0;
    for (let place = 0, index = 0; place < emittedSize; place += width, index++) {
      const owner = owners[index];
      if (dropped[owner] !== 0) continue;
      owners[size / width] = owner;
      emitted.copyWithin(size, place, place + width);
      size += width;
    }
    this.emittedSize = size;
  }

  addEmitted(lane: number, states: Int32Array, end: number) {
    const width = this.program.stateWidth;
    const size = this.emittedSize;
    while (size + end > this.emitted.length) this.grow();
    for (let word = 0; word < end; word++) this.emitted[size + word] = states[word];
    const first = size / width;
    this.owners.fill(lane, first, first + end / width);
    this.emittedSize = size + end;
  }

  run(lanes: number): boolean {
    const code = this.program.code;
    const tables = this.program.tables;
    const emits = this.program.emits;
    const stateWidth = this.program.stateWidth;
    const columns = this.columns;
    const arrays = this.arrays;
    const copies = arrays.copies;
    const active = this.active;
    const heads = this.heads;
    const followers = this.followers;
    const places = this.places;
    const tests = this.tests;
    const level = this.program.level;
    const dropped = this.dropped;
    let hasDropped = false;
    if (level !== undefined) this.setLevel(level.value);
    dropped.fill(0);
    for (let lane = 0; lane < lanes; lane++) active[lane] = lane;
    this.emittedSize = 0;
    let count = lanes;
    let offset = 0;
    let waiting = NOWHERE;
    let operations = 0;
    let laneOperations = 0;
    for (;;) {
      if (offset < 0 || offset + 5 >= code.length) {
        heads.fill(0);
        places.fill(0);
        return false;
      }
      const operation = code[offset] | 0;
      const target = code[offset + 1] << LANE_SHIFT;
      const first = code[offset + 2] << LANE_SHIFT;
      const second = code[offset + 3] << LANE_SHIFT;
      const operand = code[offset + 4] | 0;
      const place = code[offset + 5] | 0;
      operations++;
      laneOperations += count;
      let isRun = true;
      switch (KINDS[operation]) {
        case LaneKind.Compute:
          isRun = computeLanes(
            operation,
            columns,
            active,
            count,
            target,
            first,
            second,
            operand,
            place,
          );
          break;
        case LaneKind.Jump: {
          isRun = testLanes(
            operation,
            columns,
            active,
            count,
            target,
            first,
            second,
            operand,
            tests,
          );
          if (!isRun) break;
          const kept = splitLanes(active, count, tests, heads, followers, place);
          if (kept !== count) {
            addPlace(places, place);
            if (place < waiting) waiting = place;
          }
          count = kept;
          break;
        }
        case LaneKind.ArrayJump: {
          const tested = arrays.test(
            operation,
            columns,
            active,
            count,
            target,
            first,
            second,
            operand,
            tests,
            dropped,
          );
          if (tested !== count) hasDropped = true;
          count = splitLanes(active, tested, tests, heads, followers, place);
          if (count !== tested) {
            addPlace(places, place);
            if (place < waiting) waiting = place;
          }
          break;
        }
        case LaneKind.Array: {
          const kept = arrays.run(
            operation,
            columns,
            active,
            count,
            target,
            first,
            second,
            operand,
            place,
            dropped,
          );
          if (kept !== count) hasDropped = true;
          count = kept;
          break;
        }
        case LaneKind.Select:
          arrays.select(columns, active, count, target, first, code[offset + 3], operand);
          break;
        case LaneKind.Call: {
          const call = code[offset + 2] | 0;
          const isArray = operation === (62 satisfies typeof Operation.CallArray);
          const kept = arrays.callAll(call, columns, active, count, target, isArray, dropped);
          if (kept !== count) hasDropped = true;
          count = kept;
          break;
        }
        case LaneKind.Load: {
          const copied = copies[code[offset + 2]];
          if (copied !== undefined) {
            loadCopies(copied, columns, active, count, target, second);
            break;
          }
          isRun = loadLanes(
            tables[code[offset + 2]],
            columns,
            active,
            count,
            target,
            second,
            operation === (45 satisfies typeof Operation.LoadChecked),
            operation === (37 satisfies typeof Operation.LoadOrCall) ? place : NaN,
          );
          break;
        }
        case LaneKind.Store: {
          const copied = copies[code[offset + 1]];
          if (copied !== undefined) {
            storeCopies(copied, columns, active, count, first, second);
            break;
          }
          tables[code[offset + 1]][columns[first]] = columns[second];
          break;
        }
        case LaneKind.Emit: {
          const size = this.emittedSize;
          const end = size + count * stateWidth;
          while (end > this.emitted.length) this.grow();
          const start = code[offset + 1] + 2;
          const emitted = this.emitted;
          const owners = this.owners;
          emitLanes(columns, active, count, emits, start, stateWidth, emitted, size, owners);
          this.emittedSize = end;
          break;
        }
        case LaneKind.Return:
          returnLanes(columns, active, count, target, this.results);
          count = 0;
          break;
        default:
          isRun = false;
      }
      if (!isRun) {
        markLanes(active, count, dropped);
        hasDropped = true;
        count = 0;
      }
      offset = (offset + OP_STRIDE) | 0;
      if (count === 0) {
        if (waiting === NOWHERE) break;
        offset = waiting;
      } else if (waiting < offset) {
        parkLanes(active, count, heads, followers, offset);
        addPlace(places, offset);
        count = 0;
        offset = waiting;
      }
      if (offset !== waiting) continue;
      count = wakeLanes(active, count, heads, followers, offset);
      removePlace(places, offset);
      waiting = getNextPlace(places, offset);
    }
    this.operations += operations;
    this.laneOperations += laneOperations;
    this.laneCount += lanes;
    this.droppedCount = 0;
    if (hasDropped) this.drop(lanes);
    return true;
  }
}
