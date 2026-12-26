import {
  ItemKind,
  type Operation,
  OP_STRIDE,
  type RuleCall,
  type RuleProgram,
} from "./rule-program";
import { countBits, DEOPT, HELPERS, type Plain } from "./typed-tier-runtime";
import { createRecordHash, hashByte, hashRun, hashScalar, hashTerms, hashWord } from "./rule-hash";

export interface RuleRunner {
  /** The words of the states that the rule reads, and what it computes. */
  registers: Int32Array;
  /** The arrays of those states. */
  references: Plain[];
  run: () => number;
}

const EMPTY = new Int32Array(0);
const EMPTY_ARRAY: Plain[] = [];

const toWord = (value: number) => {
  if (value !== (value | 0)) throw DEOPT;
  return value;
};

const toPlain = (value: unknown): Plain => {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const toArray = (value: Plain): Plain[] => {
  if (typeof value !== "object") throw DEOPT;
  return value;
};

const InputKind = { Constant: 0, Word: 1, Reference: 2, Boolean: 3 } as const;

const createCall = (
  call: RuleCall,
  registers: Int32Array,
  references: Plain[],
): (() => unknown) => {
  const target = call.target;
  const inputs = call.inputs;
  const method: (...values: unknown[]) => unknown = Reflect.get(target, call.method);
  const first = inputs[0];
  const second = inputs[1];
  const third = inputs[2];
  if (inputs.length === 1 && typeof first === "number") {
    return () => method.call(target, registers[first]);
  }
  if (inputs.length === 1 && typeof first === "object" && "reference" in first) {
    const reference = first.reference;
    return () => method.call(target, references[reference]);
  }
  if (inputs.length === 2 && typeof first === "object" && "reference" in first) {
    const reference = first.reference;
    if (typeof second === "number") {
      return () => method.call(target, references[reference], registers[second]);
    }
    if ("reference" in second) {
      const other = second.reference;
      return () => method.call(target, references[reference], references[other]);
    }
  }
  if (inputs.length === 2 && typeof first === "number" && typeof second === "number") {
    return () => method.call(target, registers[first], registers[second]);
  }
  if (
    inputs.length === 3 &&
    typeof first === "number" &&
    typeof second === "number" &&
    typeof third === "number"
  ) {
    return () => method.call(target, registers[first], registers[second], registers[third]);
  }
  const values: unknown[] = inputs.map((input) =>
    typeof input === "object" && "value" in input ? input.value : undefined,
  );
  const kinds = new Int32Array(inputs.length);
  const indexes = new Int32Array(inputs.length);
  for (const [position, input] of inputs.entries()) {
    if (typeof input === "number") {
      kinds[position] = InputKind.Word;
      indexes[position] = input;
    } else if ("reference" in input) {
      kinds[position] = InputKind.Reference;
      indexes[position] = input.reference;
    } else if ("boolean" in input) {
      kinds[position] = InputKind.Boolean;
      indexes[position] = input.boolean;
    }
  }
  return () => {
    for (let position = 0; position < kinds.length; position++) {
      const kind = kinds[position];
      const index = indexes[position];
      if (kind === InputKind.Word) values[position] = registers[index];
      else if (kind === InputKind.Reference) values[position] = references[index];
      else if (kind === InputKind.Boolean) values[position] = registers[index] !== 0;
    }
    return method.apply(target, values);
  };
};

const MAXIMUM_STACK = 1 << 20;

/** Runs a rule in one loop, because an executable can't compile code that it generates. */
export const createRuleRunner = (
  program: RuleProgram,
  emitted: Int32Array,
  onEmit: () => void,
  onState: (state: Plain[], isUnchanged: boolean) => void = onEmit,
): RuleRunner => {
  const code = new Int32Array(program.code);
  const registers = new Int32Array(program.registers);
  const references = program.references.map((reference) => reference ?? EMPTY_ARRAY);
  const emits = new Int32Array(program.emits);
  const tables = program.tables.map((table) =>
    table instanceof Int32Array ? table : new Int32Array(table),
  );
  const calls = program.calls.map((call) => createCall(call, registers, references));
  const slices = program.hashTables?.slices ?? EMPTY;
  const runs = program.hashTables?.runs ?? EMPTY;
  const runStarts = program.hashTables?.runStarts ?? EMPTY;
  const recordHashes = program.pools.map((pool) => createRecordHash(pool, slices));
  const width = emitted.length;
  const stateWidth = program.stateWidth;
  const state: Plain[] = [];
  const getItem = (kind: number, index: number): Plain => {
    if (kind === ItemKind.Array) return references[index];
    return kind === ItemKind.Boolean ? registers[index] !== 0 : registers[index];
  };
  const frames = new Int32Array(program.frames);
  let savedWords = EMPTY;
  let wordTop = 0;
  let referenceTop = 0;
  const savedReferences: Plain[] = [];
  const run = (): number => {
    let offset = 0;
    wordTop = 0;
    referenceTop = 0;
    for (;;) {
      const target = code[offset + 1] | 0;
      const first = code[offset + 2] | 0;
      const second = code[offset + 3] | 0;
      switch (code[offset] | 0) {
        case 0 satisfies typeof Operation.Jump:
          offset = code[offset + 5] | 0;
          continue;
        case 1 satisfies typeof Operation.JumpEqual:
          if ((registers[target] | 0) === (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 2 satisfies typeof Operation.JumpNotEqual:
          if ((registers[target] | 0) !== (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 3 satisfies typeof Operation.JumpLess:
          if ((registers[target] | 0) < (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 4 satisfies typeof Operation.JumpAtLeast:
          if ((registers[target] | 0) >= (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 5 satisfies typeof Operation.JumpBelow:
          if ((registers[target] ^ -2147483648) < (registers[first] ^ -2147483648)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 6 satisfies typeof Operation.JumpNotBelow:
          if ((registers[target] ^ -2147483648) >= (registers[first] ^ -2147483648)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 7 satisfies typeof Operation.JumpFieldEqual:
          if (((registers[target] >>> first) & second) === (code[offset + 4] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 8 satisfies typeof Operation.JumpFieldNotEqual:
          if (((registers[target] >>> first) & second) !== (code[offset + 4] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 9 satisfies typeof Operation.JumpNoBits:
          if ((registers[target] & registers[first]) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 10 satisfies typeof Operation.JumpAnyBits:
          if ((registers[target] & registers[first]) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 11 satisfies typeof Operation.JumpMaskEqual:
          if ((registers[target] & registers[first]) === (registers[second] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 12 satisfies typeof Operation.JumpMaskNotEqual:
          if ((registers[target] & registers[first]) !== (registers[second] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 13 satisfies typeof Operation.JumpNoTableBits:
          if ((registers[target] & tables[first][registers[second]]) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 14 satisfies typeof Operation.JumpAnyTableBits:
          if ((registers[target] & tables[first][registers[second]]) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 15 satisfies typeof Operation.JumpFieldInMask:
          if (((code[offset + 4] >>> ((registers[target] >>> first) & second)) & 1) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 16 satisfies typeof Operation.JumpFieldNotInMask:
          if (((code[offset + 4] >>> ((registers[target] >>> first) & second)) & 1) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 21 satisfies typeof Operation.Move:
          registers[target] = registers[first] | 0;
          break;
        case 22 satisfies typeof Operation.BitAnd:
          registers[target] = registers[first] & registers[second];
          break;
        case 23 satisfies typeof Operation.BitOr:
          registers[target] = registers[first] | registers[second];
          break;
        case 24 satisfies typeof Operation.BitXor:
          registers[target] = registers[first] ^ registers[second];
          break;
        case 25 satisfies typeof Operation.Add:
          registers[target] = toWord((registers[first] | 0) + (registers[second] | 0));
          break;
        case 26 satisfies typeof Operation.Subtract:
          registers[target] = toWord((registers[first] | 0) - (registers[second] | 0));
          break;
        case 27 satisfies typeof Operation.Multiply:
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0));
          break;
        case 28 satisfies typeof Operation.ShiftLeft:
          registers[target] = registers[first] << registers[second];
          break;
        case 29 satisfies typeof Operation.ShiftRight:
          registers[target] = registers[first] >> registers[second];
          break;
        case 30 satisfies typeof Operation.ShiftRightUnsigned:
          registers[target] = registers[first] >>> registers[second];
          break;
        case 31 satisfies typeof Operation.BitNot:
          registers[target] = ~registers[first];
          break;
        case 32 satisfies typeof Operation.Field:
          registers[target] = (registers[first] >>> second) & code[offset + 4];
          break;
        case 33 satisfies typeof Operation.FieldAt:
          registers[target] = (registers[first] >>> registers[second]) & code[offset + 4];
          break;
        case 34 satisfies typeof Operation.MultiplyAddField: {
          const field = code[offset + 5] | 0;
          const item = (registers[code[offset + 4]] >>> (field & 31)) & ((1 << (field >>> 5)) - 1);
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0) + item);
          break;
        }
        case 35 satisfies typeof Operation.Replace:
          registers[target] = (registers[first] & registers[second]) | code[offset + 4];
          break;
        case 17 satisfies typeof Operation.JumpSameArray:
          if (references[target] === references[first]) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 18 satisfies typeof Operation.JumpDifferentArray:
          if (references[target] !== references[first]) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 19 satisfies typeof Operation.JumpMixedLess:
          if (Number(references[target]) < Number(references[first])) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 20 satisfies typeof Operation.JumpMixedAtLeast:
          if (Number(references[target]) >= Number(references[first])) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case 36 satisfies typeof Operation.Load:
          registers[target] = tables[first][registers[second]] | 0;
          break;
        case 37 satisfies typeof Operation.LoadOrCall: {
          const value = tables[first][registers[second]] | 0;
          registers[target] = value === 0 ? toWord(Number(calls[code[offset + 4]]())) : value;
          break;
        }
        case 38 satisfies typeof Operation.CountLeadingZeros:
          registers[target] = Math.clz32(registers[first]);
          break;
        case 39 satisfies typeof Operation.HashByte:
          hashByte(registers, target, first, slices, registers[second] | 0);
          break;
        case 40 satisfies typeof Operation.HashWord:
          hashWord(registers, target, first, slices, registers[second] | 0);
          break;
        case 41 satisfies typeof Operation.HashRun:
          hashRun(registers, target, first, runs, registers[second] | 0);
          break;
        case 42 satisfies typeof Operation.HashScalar:
          hashScalar(
            registers,
            target,
            first,
            slices,
            runs,
            runStarts,
            tables[second],
            registers[code[offset + 4]],
          );
          break;
        case 43 satisfies typeof Operation.HashTerms:
          hashTerms(registers, target, first, tables[second], tables[code[offset + 4]]);
          break;
        case 44 satisfies typeof Operation.HashRecords: {
          const records = registers[code[offset + 4]] | 0;
          recordHashes[second](registers, target, first, records, countBits(records));
          break;
        }
        case 45 satisfies typeof Operation.LoadChecked: {
          const item = tables[first][registers[second]];
          if (item === undefined) throw DEOPT;
          registers[target] = item;
          break;
        }
        case 46 satisfies typeof Operation.LoadItem: {
          const item = toArray(references[first])[registers[second]];
          if (typeof item !== "number") throw DEOPT;
          registers[target] = toWord(item);
          break;
        }
        case 71 satisfies typeof Operation.NextBit: {
          const bits = registers[first] | 0;
          if (bits === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          registers[target] = 31 - Math.clz32(bits & -bits);
          registers[first] = bits & (bits - 1);
          break;
        }
        case 80 satisfies typeof Operation.FindEqualItem:
        case 81 satisfies typeof Operation.FindOtherItem: {
          const items = toArray(references[code[offset + 7]]);
          const distance = code[offset + 9] | 0;
          const wanted = registers[code[offset + 10]] | 0;
          const isEqual = code[offset] === (80 satisfies typeof Operation.FindEqualItem);
          let bits = registers[first] | 0;
          let position = registers[target] | 0;
          let isFound = false;
          while (bits !== 0 && !isFound) {
            position = 31 - Math.clz32(bits & -bits);
            bits &= bits - 1;
            const item = items[position + distance];
            if (typeof item !== "number") throw DEOPT;
            isFound = (toWord(item) === wanted) === isEqual;
          }
          registers[target] = position;
          registers[first] = bits;
          offset = (isFound ? offset + 2 * OP_STRIDE : code[offset + 5]) | 0;
          continue;
        }
        case 82 satisfies typeof Operation.FindTagged: {
          const list = toArray(references[first]);
          const length = list.length;
          const next = code[offset + 5] | 0;
          const step = registers[code[next + 3]] | 0;
          const position = registers[code[offset + 9]] | 0;
          const table = tables[code[offset + 10]];
          const wanted = references[code[offset + 4]];
          let index = registers[second] | 0;
          let isFound = false;
          while (!isFound) {
            const item = list[index];
            if (!Array.isArray(item)) throw DEOPT;
            const tag = item[position];
            if (typeof tag !== "number") throw DEOPT;
            const value = item[table[toWord(tag)] | 0];
            if (value === undefined) throw DEOPT;
            if (value === wanted) {
              isFound = true;
              references[target] = item;
              references[code[offset + 7]] = value;
            } else {
              index = toWord(index + step);
              if (index >= length) break;
            }
          }
          registers[second] = index;
          registers[code[next + 2]] = length;
          offset = (isFound ? offset + 3 * OP_STRIDE : next + OP_STRIDE) | 0;
          continue;
        }
        case 83 satisfies typeof Operation.FindRecord: {
          const list = toArray(references[first]);
          const length = list.length;
          const next = code[offset + 5] | 0;
          const step = registers[code[next + 3]] | 0;
          const position = ((registers[code[offset + 8]] | 0) + code[offset + 9]) | 0;
          const wanted = registers[code[offset + 10]] | 0;
          let index = registers[second] | 0;
          let isFound = false;
          while (!isFound) {
            const item = list[index];
            if (!Array.isArray(item)) throw DEOPT;
            const value = item[position];
            if (typeof value !== "number") throw DEOPT;
            if (toWord(value) === wanted) {
              isFound = true;
              references[target] = item;
            } else {
              index = toWord(index + step);
              if (index >= length) break;
            }
          }
          registers[second] = index;
          registers[code[next + 2]] = length;
          offset = (isFound ? offset + 2 * OP_STRIDE : next + OP_STRIDE) | 0;
          continue;
        }
        case 72 satisfies typeof Operation.NextItem: {
          const length = toArray(references[code[offset + 4]]).length;
          const index = toWord((registers[target] | 0) + (registers[second] | 0));
          registers[target] = index;
          registers[first] = length;
          if (index < length) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        }
        case 74 satisfies typeof Operation.LoadItemNear: {
          const item = toArray(references[first])[(registers[second] | 0) + code[offset + 4]];
          if (typeof item !== "number") throw DEOPT;
          registers[target] = toWord(item);
          break;
        }
        case 75 satisfies typeof Operation.JumpItemEqual: {
          const item = toArray(references[target])[(registers[first] | 0) + second];
          if (typeof item !== "number") throw DEOPT;
          if (toWord(item) === (registers[code[offset + 4]] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        }
        case 76 satisfies typeof Operation.JumpItemNotEqual: {
          const item = toArray(references[target])[(registers[first] | 0) + second];
          if (typeof item !== "number") throw DEOPT;
          if (toWord(item) !== (registers[code[offset + 4]] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        }
        case 77 satisfies typeof Operation.LoadTableItem: {
          const item = toArray(references[first])[registers[second]];
          if (typeof item !== "number") throw DEOPT;
          registers[target] = tables[code[offset + 4]][toWord(item)] | 0;
          break;
        }
        case 79 satisfies typeof Operation.LoadTagged: {
          const items = toArray(references[first]);
          const tag = items[registers[second]];
          if (typeof tag !== "number") throw DEOPT;
          const item = items[tables[code[offset + 4]][toWord(tag)] | 0];
          if (item === undefined) throw DEOPT;
          references[target] = item;
          break;
        }
        case 78 satisfies typeof Operation.HashItem:
          hashScalar(
            registers,
            target,
            first,
            slices,
            runs,
            runStarts,
            tables[second],
            toWord((registers[code[offset + 4]] | 0) * 3),
          );
          break;
        case 73 satisfies typeof Operation.NextWord: {
          const index = toWord((registers[target] | 0) + (registers[second] | 0));
          registers[target] = index;
          if (index < (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        }
        case 70 satisfies typeof Operation.LoadBoolean: {
          const item = toArray(references[first])[registers[second]];
          if (typeof item !== "boolean") throw DEOPT;
          registers[target] = item ? 1 : 0;
          break;
        }
        case 47 satisfies typeof Operation.LoadArray: {
          const item = toArray(references[first])[registers[second]];
          if (!Array.isArray(item)) throw DEOPT;
          references[target] = item;
          break;
        }
        case 48 satisfies typeof Operation.Length:
          registers[target] = toArray(references[first]).length;
          break;
        case 49 satisfies typeof Operation.MoveArray:
          references[target] = references[first];
          break;
        case 50 satisfies typeof Operation.CopyArray:
          references[target] = toArray(references[first]).slice();
          break;
        case 56 satisfies typeof Operation.NewArray:
          references[target] = [];
          break;
        case 55 satisfies typeof Operation.TailArray:
          if (toArray(references[first]).length === 0) throw DEOPT;
          references[target] = toArray(references[first]).slice(1);
          break;
        case 51 satisfies typeof Operation.SetItem:
          references[target] = HELPERS.setAt(
            toArray(references[first]),
            registers[second],
            getItem(code[offset + 5] | 0, code[offset + 4] | 0),
          );
          break;
        case 53 satisfies typeof Operation.AppendItem:
          references[target] = HELPERS.append(
            toArray(references[first]),
            getItem(code[offset + 4] | 0, second),
          );
          break;
        case 52 satisfies typeof Operation.StoreItem:
          toArray(references[target])[registers[first]] = getItem(code[offset + 4] | 0, second);
          break;
        case 54 satisfies typeof Operation.PushItem:
          toArray(references[target]).push(getItem(second, first));
          break;
        case 57 satisfies typeof Operation.Store:
          tables[target][registers[first]] = registers[second] | 0;
          break;
        case 58 satisfies typeof Operation.Call:
          registers[target] = toWord(Number(calls[first]()));
          break;
        case 59 satisfies typeof Operation.Emit:
          for (let word = 0; word < width; word++)
            emitted[word] = registers[emits[target + word]] | 0;
          onEmit();
          break;
        case 60 satisfies typeof Operation.EmitState:
          for (let index = 0; index < stateWidth; index++) {
            const entry = target + (index << 1);
            state[index] = getItem(emits[entry + 1], emits[entry]);
          }
          onState(state, registers[first] !== 0);
          break;
        case 62 satisfies typeof Operation.CallArray: {
          references[target] = toPlain(calls[first]());
          break;
        }
        case 63 satisfies typeof Operation.LoadMixed: {
          const item = toArray(references[first])[registers[second]];
          if (item === undefined) throw DEOPT;
          references[target] = item;
          break;
        }
        case 64 satisfies typeof Operation.Box:
          references[target] = getItem(second, first);
          break;
        case 65 satisfies typeof Operation.Unbox: {
          const item = references[first];
          if (typeof item !== "number") throw DEOPT;
          registers[target] = toWord(item);
          break;
        }
        case 67 satisfies typeof Operation.MixedSubtract:
          registers[target] = toWord(Number(references[first]) - Number(references[second]));
          break;
        case 66 satisfies typeof Operation.Truth:
          registers[target] = references[first] ? 1 : 0;
          break;
        case 68 satisfies typeof Operation.SaveFrame: {
          const count = frames[target] | 0;
          const end = (wordTop + count + 2) | 0;
          if (end > MAXIMUM_STACK) throw DEOPT;
          if (end > savedWords.length) {
            const larger = new Int32Array(end * 2);
            larger.set(savedWords);
            savedWords = larger;
          }
          const words = (target + 2) | 0;
          for (let index = 0; index < count; index++) {
            savedWords[wordTop + index] = registers[frames[words + index]];
          }
          savedWords[end - 2] = target;
          savedWords[end - 1] = code[offset + 5];
          wordTop = end;
          const last = (words + count + frames[target + 1]) | 0;
          for (let index = (words + count) | 0; index < last; index++) {
            savedReferences[referenceTop++] = references[frames[index]];
          }
          break;
        }
        case 69 satisfies typeof Operation.RestoreFrame: {
          offset = savedWords[wordTop - 1] | 0;
          const site = savedWords[wordTop - 2] | 0;
          const count = frames[site] | 0;
          const words = (site + 2) | 0;
          wordTop = (wordTop - count - 2) | 0;
          for (let index = 0; index < count; index++) {
            registers[frames[words + index]] = savedWords[wordTop + index];
          }
          const start = (words + count) | 0;
          for (let index = (start + frames[site + 1] - 1) | 0; index >= start; index--) {
            references[frames[index]] = savedReferences[--referenceTop];
          }
          continue;
        }
        case 61 satisfies typeof Operation.Return:
          return registers[target] | 0;
      }
      offset = (offset + OP_STRIDE) | 0;
    }
  };
  return { registers, references, run };
};
