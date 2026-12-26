import {
  OP_ADD,
  OP_AND,
  OP_CALL,
  OP_EMIT,
  OP_FIELD,
  OP_FIELD_AT,
  OP_JUMP,
  OP_JUMP_ANY_BITS,
  OP_JUMP_AT_LEAST,
  OP_JUMP_BELOW,
  OP_JUMP_EQUAL,
  OP_JUMP_FIELD_EQUAL,
  OP_JUMP_FIELD_NOT_EQUAL,
  OP_JUMP_LESS,
  OP_JUMP_NO_BITS,
  OP_JUMP_NOT_BELOW,
  OP_JUMP_NOT_EQUAL,
  OP_LOAD,
  OP_MOVE,
  OP_MULTIPLY,
  OP_NOT,
  OP_OR,
  OP_REPLACE,
  OP_RETURN,
  OP_SHIFT_LEFT,
  OP_SHIFT_RIGHT,
  OP_SHIFT_RIGHT_UNSIGNED,
  OP_STORE,
  OP_STRIDE,
  OP_SUBTRACT,
  OP_XOR,
  type RuleCall,
  type RuleProgram,
} from "./rule-program";
import { DEOPT, HELPERS } from "./typed-tier-runtime";

export interface RuleRunner {
  /** The words of the states that the rule reads, and what it computes. */
  registers: Int32Array;
  run: () => number;
}

const callRule = (call: RuleCall, registers: Int32Array) => {
  const inputs = call.inputs.map((input) =>
    typeof input === "number" ? registers[input] : input.value,
  );
  const method = Reflect.get(call.target, call.method) as (...inputs: unknown[]) => unknown;
  const value = Reflect.apply(method, call.target, inputs);
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "number" || value !== (value | 0)) throw DEOPT;
  return value;
};

/** Runs a rule in one loop, because an executable can't compile code that it generates. */
export const createRuleRunner = (
  program: RuleProgram,
  emitted: Int32Array,
  onEmit: () => void,
): RuleRunner => {
  const code = new Int32Array(program.code);
  const registers = new Int32Array(program.registers);
  const emits = new Int32Array(program.emits);
  const { tables, calls } = program;
  const width = emitted.length;
  const run = (): number => {
    let at = 0;
    for (;;) {
      const a = code[at + 1] | 0;
      const b = code[at + 2] | 0;
      const c = code[at + 3] | 0;
      switch (code[at] | 0) {
        case OP_JUMP:
          at = code[at + 5] | 0;
          continue;
        case OP_JUMP_EQUAL:
          if ((registers[a] | 0) === (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_NOT_EQUAL:
          if ((registers[a] | 0) !== (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_LESS:
          if ((registers[a] | 0) < (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_AT_LEAST:
          if ((registers[a] | 0) >= (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_BELOW:
          if ((registers[a] ^ -2147483648) < (registers[b] ^ -2147483648)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_NOT_BELOW:
          if ((registers[a] ^ -2147483648) >= (registers[b] ^ -2147483648)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_FIELD_EQUAL:
          if (((registers[a] >>> b) & c) === (code[at + 4] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_FIELD_NOT_EQUAL:
          if (((registers[a] >>> b) & c) !== (code[at + 4] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_NO_BITS:
          if ((registers[a] & registers[b]) === 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_JUMP_ANY_BITS:
          if ((registers[a] & registers[b]) !== 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case OP_MOVE:
          registers[a] = registers[b] | 0;
          break;
        case OP_AND:
          registers[a] = registers[b] & registers[c];
          break;
        case OP_OR:
          registers[a] = registers[b] | registers[c];
          break;
        case OP_XOR:
          registers[a] = registers[b] ^ registers[c];
          break;
        case OP_ADD:
          registers[a] = HELPERS.add(registers[b] | 0, registers[c] | 0);
          break;
        case OP_SUBTRACT:
          registers[a] = HELPERS.subtract(registers[b] | 0, registers[c] | 0);
          break;
        case OP_MULTIPLY:
          registers[a] = HELPERS.multiply(registers[b] | 0, registers[c] | 0);
          break;
        case OP_SHIFT_LEFT:
          registers[a] = registers[b] << registers[c];
          break;
        case OP_SHIFT_RIGHT:
          registers[a] = registers[b] >> registers[c];
          break;
        case OP_SHIFT_RIGHT_UNSIGNED:
          registers[a] = registers[b] >>> registers[c];
          break;
        case OP_NOT:
          registers[a] = ~registers[b];
          break;
        case OP_FIELD:
          registers[a] = (registers[b] >>> c) & code[at + 4];
          break;
        case OP_FIELD_AT:
          registers[a] = (registers[b] >>> registers[c]) & code[at + 4];
          break;
        case OP_REPLACE:
          registers[a] = (registers[b] & registers[c]) | code[at + 4];
          break;
        case OP_LOAD:
          registers[a] = tables[b][registers[c]] | 0;
          break;
        case OP_STORE:
          tables[a][registers[b]] = registers[c] | 0;
          break;
        case OP_CALL:
          registers[a] = callRule(calls[b], registers);
          break;
        case OP_EMIT:
          for (let word = 0; word < width; word++) emitted[word] = registers[emits[a + word]] | 0;
          onEmit();
          break;
        case OP_RETURN:
          return registers[a] | 0;
      }
      at = (at + OP_STRIDE) | 0;
    }
  };
  return { registers, run };
};
