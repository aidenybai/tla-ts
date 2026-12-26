import { ItemKind, type Operation, OP_STRIDE } from "./rule-operations";
import type { RuleCall, RuleProgram } from "./rule-program";
import { countBits, DEOPT, HELPERS, type Plain } from "./typed-tier-runtime";
import { createRecordHash } from "./rule-hash";
import { runWords } from "./rule-words";

export interface RuleRunner {
  /** The words of the states that the rule reads, and what it computes. */
  registers: Int32Array;
  /** The arrays of those states. */
  references: Plain[];
  /** Which states the rule reads, one bit for each. */
  readStates: number;
  /** How many operations the rule has. */
  size: number;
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
const RUNS_UNTIL_FASTER = 2000;

/** Runs a rule in one loop, because an executable can't compile code that it generates. */
export const createRuleRunner = (
  program: RuleProgram,
  emitted: Int32Array,
  onEmit: () => void,
  onState: (state: Plain[], isUnchanged: boolean) => void = onEmit,
): RuleRunner => {
  let code = new Int32Array(program.code);
  let runsUntilFaster = RUNS_UNTIL_FASTER;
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
  const level = program.level;
  const levelRegister = program.levelRegister;
  const run = (): number => {
    if (level !== undefined) registers[levelRegister] = level.value;
    if (--runsUntilFaster === 0) code = new Int32Array(program.getFasterCode());
    let offset = 0;
    wordTop = 0;
    referenceTop = 0;
    for (;;) {
      offset = runWords(code, registers, references, tables, slices, runs, runStarts, offset);
      const target = code[offset + 1] | 0;
      const first = code[offset + 2] | 0;
      const second = code[offset + 3] | 0;
      switch (code[offset] | 0) {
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
        case 37 satisfies typeof Operation.LoadOrCall: {
          const value = tables[first][registers[second]] | 0;
          registers[target] = value === 0 ? toWord(Number(calls[code[offset + 4]]())) : value;
          break;
        }
        case 44 satisfies typeof Operation.HashRecords: {
          const records = registers[code[offset + 4]] | 0;
          recordHashes[second](registers, target, first, records, countBits(records));
          break;
        }
        case 53 satisfies typeof Operation.AppendItem:
          references[target] = HELPERS.append(
            toArray(references[first]),
            getItem(code[offset + 4] | 0, second),
          );
          break;
        case 55 satisfies typeof Operation.TailArray:
          if (toArray(references[first]).length === 0) throw DEOPT;
          references[target] = toArray(references[first]).slice(1);
          break;
        case 58 satisfies typeof Operation.Call:
          registers[target] = toWord(Number(calls[first]()));
          break;
        case 97 satisfies typeof Operation.HasItem:
        case 98 satisfies typeof Operation.HasItems:
          registers[target] = toWord(Number(calls[code[offset + 5]]()));
          break;
        case 99 satisfies typeof Operation.WithoutItem:
        case 100 satisfies typeof Operation.WithItem:
          references[target] = toPlain(calls[code[offset + 5]]());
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
        case 61 satisfies typeof Operation.Return:
          return registers[target] | 0;
        case 62 satisfies typeof Operation.CallArray: {
          references[target] = toPlain(calls[first]());
          break;
        }
        case 66 satisfies typeof Operation.Truth:
          registers[target] = references[first] ? 1 : 0;
          break;
        case 67 satisfies typeof Operation.MixedSubtract:
          registers[target] = toWord(Number(references[first]) - Number(references[second]));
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
        case 95 satisfies typeof Operation.PackSet: {
          const layout = code[offset + 5] | 0;
          const bits = layout >>> 8;
          const value = registers[code[offset + 4]];
          registers[target] = HELPERS.packSet(
            registers[first],
            registers[second],
            value,
            layout & 255,
            bits,
            (1 << bits) - 1,
          );
          break;
        }
        default:
          throw DEOPT;
      }
      offset = (offset + OP_STRIDE) | 0;
    }
  };
  const size = code.length / OP_STRIDE;
  return { registers, references, readStates: program.readStates, size, run };
};
