import { Operation, OP_STRIDE, type RuleCall, type RuleProgram } from "./rule-program";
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
        case Operation.Jump:
          offset = code[offset + 5] | 0;
          continue;
        case Operation.JumpEqual:
          if ((registers[target] | 0) === (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpNotEqual:
          if ((registers[target] | 0) !== (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpLess:
          if ((registers[target] | 0) < (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpAtLeast:
          if ((registers[target] | 0) >= (registers[first] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpBelow:
          if ((registers[target] ^ -2147483648) < (registers[first] ^ -2147483648)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpNotBelow:
          if ((registers[target] ^ -2147483648) >= (registers[first] ^ -2147483648)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpFieldEqual:
          if (((registers[target] >>> first) & second) === (code[offset + 4] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpFieldNotEqual:
          if (((registers[target] >>> first) & second) !== (code[offset + 4] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpNoBits:
          if ((registers[target] & registers[first]) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpAnyBits:
          if ((registers[target] & registers[first]) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpMaskEqual:
          if ((registers[target] & registers[first]) === (registers[second] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpMaskNotEqual:
          if ((registers[target] & registers[first]) !== (registers[second] | 0)) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpNoTableBits:
          if ((registers[target] & tables[first][registers[second]]) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpAnyTableBits:
          if ((registers[target] & tables[first][registers[second]]) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpFieldInMask:
          if (((code[offset + 4] >>> ((registers[target] >>> first) & second)) & 1) !== 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.JumpFieldNotInMask:
          if (((code[offset + 4] >>> ((registers[target] >>> first) & second)) & 1) === 0) {
            offset = code[offset + 5] | 0;
            continue;
          }
          break;
        case Operation.Move:
          registers[target] = registers[first] | 0;
          break;
        case Operation.BitAnd:
          registers[target] = registers[first] & registers[second];
          break;
        case Operation.BitOr:
          registers[target] = registers[first] | registers[second];
          break;
        case Operation.BitXor:
          registers[target] = registers[first] ^ registers[second];
          break;
        case Operation.Add:
          registers[target] = toWord((registers[first] | 0) + (registers[second] | 0));
          break;
        case Operation.Subtract:
          registers[target] = toWord((registers[first] | 0) - (registers[second] | 0));
          break;
        case Operation.Multiply:
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0));
          break;
        case Operation.ShiftLeft:
          registers[target] = registers[first] << registers[second];
          break;
        case Operation.ShiftRight:
          registers[target] = registers[first] >> registers[second];
          break;
        case Operation.ShiftRightUnsigned:
          registers[target] = registers[first] >>> registers[second];
          break;
        case Operation.BitNot:
          registers[target] = ~registers[first];
          break;
        case Operation.Field:
          registers[target] = (registers[first] >>> second) & code[offset + 4];
          break;
        case Operation.FieldAt:
          registers[target] = (registers[first] >>> registers[second]) & code[offset + 4];
          break;
        case Operation.MultiplyAddField: {
          const field = code[offset + 5] | 0;
          const item = (registers[code[offset + 4]] >>> (field & 31)) & ((1 << (field >>> 5)) - 1);
          registers[target] = toWord((registers[first] | 0) * (registers[second] | 0) + item);
          break;
        }
        case Operation.Replace:
          registers[target] = (registers[first] & registers[second]) | code[offset + 4];
          break;
        case Operation.Load:
          registers[target] = tables[first][registers[second]] | 0;
          break;
        case Operation.LoadOrCall: {
          const value = tables[first][registers[second]] | 0;
          registers[target] = value === 0 ? calls[code[offset + 4]]() : value;
          break;
        }
        case Operation.CountLeadingZeros:
          registers[target] = Math.clz32(registers[first]);
          break;
        case Operation.HashByte:
          hashByte(registers, target, first, slices, registers[second] | 0);
          break;
        case Operation.HashWord:
          hashWord(registers, target, first, slices, registers[second] | 0);
          break;
        case Operation.HashRun:
          hashRun(registers, target, first, runs, registers[second] | 0);
          break;
        case Operation.HashScalar:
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
        case Operation.HashTerms:
          hashTerms(registers, target, first, tables[second], tables[code[offset + 4]]);
          break;
        case Operation.HashRecords: {
          const records = registers[code[offset + 4]] | 0;
          recordHashes[second](registers, target, first, records, countBits(records));
          break;
        }
        case Operation.LoadChecked: {
          const item = tables[first][registers[second]];
          if (item === undefined) throw DEOPT;
          registers[target] = item;
          break;
        }
        case Operation.LoadItem: {
          const item = references[first][registers[second]];
          if (typeof item === "number") registers[target] = item;
          else if (typeof item === "boolean") registers[target] = item ? 1 : 0;
          else throw DEOPT;
          break;
        }
        case Operation.LoadArray: {
          const item = references[first][registers[second]];
          if (!Array.isArray(item)) throw DEOPT;
          references[target] = item;
          break;
        }
        case Operation.Length:
          registers[target] = references[first].length;
          break;
        case Operation.Store:
          tables[target][registers[first]] = registers[second] | 0;
          break;
        case Operation.Call:
          registers[target] = calls[first]();
          break;
        case Operation.Emit:
          for (let word = 0; word < width; word++)
            emitted[word] = registers[emits[target + word]] | 0;
          onEmit();
          break;
        case Operation.Return:
          return registers[target] | 0;
      }
      offset = (offset + OP_STRIDE) | 0;
    }
  };
  return { registers, references, run };
};
