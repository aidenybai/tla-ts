import { type Operation, OP_STRIDE, type RuleCall, type RuleProgram } from "./rule-program";
import { countBits, DEOPT, type Plain } from "./typed-tier-runtime";
import { createRecordHash, hashByte, hashRun, hashScalar, hashTerms, hashWord } from "./rule-hash";

export interface RuleRunner {
  /** The words of the states that the rule reads, and what it computes. */
  registers: Int32Array;
  /** The arrays of those states. */
  references: Plain[][];
  run: () => number;
}

const EMPTY = new Int32Array(0);
const EMPTY_ARRAY: Plain[] = [];

const toWord = (value: number) => {
  if (value !== (value | 0)) throw DEOPT;
  return value;
};

const createCall = (call: RuleCall, registers: Int32Array): (() => number) => {
  const target = call.target;
  const inputs = call.inputs;
  const method: (...values: unknown[]) => unknown = Reflect.get(target, call.method);
  const first = inputs[0];
  const second = inputs[1];
  const third = inputs[2];
  if (inputs.length === 1 && typeof first === "number") {
    return () => toWord(Number(method.call(target, registers[first])));
  }
  if (inputs.length === 2 && typeof first === "number" && typeof second === "number") {
    return () => toWord(Number(method.call(target, registers[first], registers[second])));
  }
  if (
    inputs.length === 3 &&
    typeof first === "number" &&
    typeof second === "number" &&
    typeof third === "number"
  ) {
    return () =>
      toWord(Number(method.call(target, registers[first], registers[second], registers[third])));
  }
  return () => {
    const values = inputs.map((input) =>
      typeof input === "number" ? registers[input] : input.value,
    );
    return toWord(Number(Reflect.apply(method, target, values)));
  };
};

/** Runs a rule in one loop, because an executable can't compile code that it generates. */
export const createRuleRunner = (
  program: RuleProgram,
  emitted: Int32Array,
  onEmit: () => void,
): RuleRunner => {
  const code = new Int32Array(program.code);
  const registers = new Int32Array(program.registers);
  const references = program.references.map((reference) => reference ?? EMPTY_ARRAY);
  const emits = new Int32Array(program.emits);
  const tables = program.tables.map((table) =>
    table instanceof Int32Array ? table : new Int32Array(table),
  );
  const calls = program.calls.map((call) => createCall(call, registers));
  const slices = program.hashTables?.slices ?? EMPTY;
  const runs = program.hashTables?.runs ?? EMPTY;
  const runStarts = program.hashTables?.runStarts ?? EMPTY;
  const recordHashes = program.pools.map((pool) => createRecordHash(pool, slices));
  const width = emitted.length;
  const run = (): number => {
    let offset = 0;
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
        case 17 satisfies typeof Operation.Move:
          registers[target] = registers[first] | 0;
          break;
        case 18 satisfies typeof Operation.BitAnd:
          registers[target] = registers[first] & registers[second];
          break;
        case 19 satisfies typeof Operation.BitOr:
          registers[target] = registers[first] | registers[second];
          break;
        case 20 satisfies typeof Operation.BitXor:
          registers[target] = registers[first] ^ registers[second];
          break;
        case 21 satisfies typeof Operation.Add:
          registers[target] = toWord((registers[first] | 0) + (registers[second] | 0));
          break;
        case 22 satisfies typeof Operation.Subtract:
          registers[target] = toWord((registers[first] | 0) - (registers[second] | 0));
          break;
        case 23 satisfies typeof Operation.Multiply:
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0));
          break;
        case 24 satisfies typeof Operation.ShiftLeft:
          registers[target] = registers[first] << registers[second];
          break;
        case 25 satisfies typeof Operation.ShiftRight:
          registers[target] = registers[first] >> registers[second];
          break;
        case 26 satisfies typeof Operation.ShiftRightUnsigned:
          registers[target] = registers[first] >>> registers[second];
          break;
        case 27 satisfies typeof Operation.BitNot:
          registers[target] = ~registers[first];
          break;
        case 28 satisfies typeof Operation.Field:
          registers[target] = (registers[first] >>> second) & code[offset + 4];
          break;
        case 29 satisfies typeof Operation.FieldAt:
          registers[target] = (registers[first] >>> registers[second]) & code[offset + 4];
          break;
        case 30 satisfies typeof Operation.MultiplyAddField: {
          const field = code[offset + 5] | 0;
          const item = (registers[code[offset + 4]] >>> (field & 31)) & ((1 << (field >>> 5)) - 1);
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0) + item);
          break;
        }
        case 31 satisfies typeof Operation.Replace:
          registers[target] = (registers[first] & registers[second]) | code[offset + 4];
          break;
        case 32 satisfies typeof Operation.Load:
          registers[target] = tables[first][registers[second]] | 0;
          break;
        case 33 satisfies typeof Operation.LoadOrCall: {
          const value = tables[first][registers[second]] | 0;
          registers[target] = value === 0 ? calls[code[offset + 4]]() : value;
          break;
        }
        case 34 satisfies typeof Operation.CountLeadingZeros:
          registers[target] = Math.clz32(registers[first]);
          break;
        case 35 satisfies typeof Operation.HashByte:
          hashByte(registers, target, first, slices, registers[second] | 0);
          break;
        case 36 satisfies typeof Operation.HashWord:
          hashWord(registers, target, first, slices, registers[second] | 0);
          break;
        case 37 satisfies typeof Operation.HashRun:
          hashRun(registers, target, first, runs, registers[second] | 0);
          break;
        case 38 satisfies typeof Operation.HashScalar:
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
        case 39 satisfies typeof Operation.HashTerms:
          hashTerms(registers, target, first, tables[second], tables[code[offset + 4]]);
          break;
        case 40 satisfies typeof Operation.HashRecords: {
          const records = registers[code[offset + 4]] | 0;
          recordHashes[second](registers, target, first, records, countBits(records));
          break;
        }
        case 41 satisfies typeof Operation.LoadChecked: {
          const item = tables[first][registers[second]];
          if (item === undefined) throw DEOPT;
          registers[target] = item;
          break;
        }
        case 42 satisfies typeof Operation.LoadItem: {
          const item = references[first][registers[second]];
          if (typeof item === "number") registers[target] = item;
          else if (typeof item === "boolean") registers[target] = item ? 1 : 0;
          else throw DEOPT;
          break;
        }
        case 43 satisfies typeof Operation.LoadArray: {
          const item = references[first][registers[second]];
          if (!Array.isArray(item)) throw DEOPT;
          references[target] = item;
          break;
        }
        case 44 satisfies typeof Operation.Length:
          registers[target] = references[first].length;
          break;
        case 45 satisfies typeof Operation.Store:
          tables[target][registers[first]] = registers[second] | 0;
          break;
        case 46 satisfies typeof Operation.Call:
          registers[target] = calls[first]();
          break;
        case 47 satisfies typeof Operation.Emit:
          for (let word = 0; word < width; word++)
            emitted[word] = registers[emits[target + word]] | 0;
          onEmit();
          break;
        case 48 satisfies typeof Operation.Return:
          return registers[target] | 0;
      }
      offset = (offset + OP_STRIDE) | 0;
    }
  };
  return { registers, references, run };
};
