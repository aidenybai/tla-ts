import { Op, OP_STRIDE, type RuleCall, type RuleProgram } from "./rule-program";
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
      (globalThis as any).tick(at, code);
 switch (code[at] | 0) {
        case Op.Jump:
          at = code[at + 5] | 0;
          continue;
        case Op.JumpEqual:
          if ((registers[a] | 0) === (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpNotEqual:
          if ((registers[a] | 0) !== (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpLess:
          if ((registers[a] | 0) < (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpAtLeast:
          if ((registers[a] | 0) >= (registers[b] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpBelow:
          if ((registers[a] ^ -2147483648) < (registers[b] ^ -2147483648)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpNotBelow:
          if ((registers[a] ^ -2147483648) >= (registers[b] ^ -2147483648)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpFieldEqual:
          if (((registers[a] >>> b) & c) === (code[at + 4] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpFieldNotEqual:
          if (((registers[a] >>> b) & c) !== (code[at + 4] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpNoBits:
          if ((registers[a] & registers[b]) === 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpAnyBits:
          if ((registers[a] & registers[b]) !== 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpMaskEqual:
          if ((registers[a] & registers[b]) === (registers[c] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpMaskNotEqual:
          if ((registers[a] & registers[b]) !== (registers[c] | 0)) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpNoTableBits:
          if ((registers[a] & tables[b][registers[c]]) === 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.JumpAnyTableBits:
          if ((registers[a] & tables[b][registers[c]]) !== 0) {
            at = code[at + 5] | 0;
            continue;
          }
          break;
        case Op.Move:
          registers[a] = registers[b] | 0;
          break;
        case Op.And:
          registers[a] = registers[b] & registers[c];
          break;
        case Op.Or:
          registers[a] = registers[b] | registers[c];
          break;
        case Op.Xor:
          registers[a] = registers[b] ^ registers[c];
          break;
        case Op.Add:
          registers[a] = HELPERS.add(registers[b] | 0, registers[c] | 0);
          break;
        case Op.Subtract:
          registers[a] = HELPERS.subtract(registers[b] | 0, registers[c] | 0);
          break;
        case Op.Multiply:
          registers[a] = HELPERS.multiply(registers[b] | 0, registers[c] | 0);
          break;
        case Op.ShiftLeft:
          registers[a] = registers[b] << registers[c];
          break;
        case Op.ShiftRight:
          registers[a] = registers[b] >> registers[c];
          break;
        case Op.ShiftRightUnsigned:
          registers[a] = registers[b] >>> registers[c];
          break;
        case Op.Not:
          registers[a] = ~registers[b];
          break;
        case Op.Field:
          registers[a] = (registers[b] >>> c) & code[at + 4];
          break;
        case Op.FieldAt:
          registers[a] = (registers[b] >>> registers[c]) & code[at + 4];
          break;
        case Op.Replace:
          registers[a] = (registers[b] & registers[c]) | code[at + 4];
          break;
        case Op.Load:
          registers[a] = tables[b][registers[c]] | 0;
          break;
        case Op.LoadOrCall: {
          const value = tables[b][registers[c]] | 0;
          registers[a] = value === 0 ? callRule(calls[code[at + 4]], registers) : value;
          break;
        }
        case Op.Store:
          tables[a][registers[b]] = registers[c] | 0;
          break;
        case Op.Call:
          registers[a] = callRule(calls[b], registers);
          break;
        case Op.Emit:
          for (let word = 0; word < width; word++) emitted[word] = registers[emits[a + word]] | 0;
          onEmit();
          break;
        case Op.Return:
          return registers[a] | 0;
      }
      at = (at + OP_STRIDE) | 0;
    }
  };
  return { registers, run };
};
