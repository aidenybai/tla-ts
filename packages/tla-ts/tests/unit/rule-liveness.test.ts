import { describe, expect, it } from "vite-plus/test";
import { type Effect, isReadFrom, Liveness } from "../../src/rule-liveness";
import { OP_STRIDE, Operation } from "../../src/rule-operations";

const REGISTERS = 4;

const createRandom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 8) % limit;
  };
};

const OPERATIONS = [
  Operation.Move,
  Operation.Move,
  Operation.Store,
  Operation.Jump,
  Operation.JumpLess,
  Operation.JumpLess,
  Operation.SaveFrame,
  Operation.RestoreFrame,
  Operation.Return,
];

const createProgram = (random: (limit: number) => number) => {
  const count = 2 + random(14);
  const code: number[] = [];
  const effects: Effect[] = [];
  for (let index = 0; index < count; index++) {
    const operation = OPERATIONS[random(OPERATIONS.length)];
    code.push(operation, random(2), 0, 0, 0, random(count) * OP_STRIDE);
    const isPure = operation === Operation.Move;
    effects.push({
      used: random(3) === 0 ? [random(REGISTERS)] : [],
      changed: isPure || random(4) === 0 ? [random(REGISTERS)] : [],
      isPure,
    });
  }
  return { code, effects };
};

describe("isReadFrom", () => {
  it("agrees with the liveness of the whole program", () => {
    const random = createRandom(11);
    const counts = { read: 0, unread: 0 };
    for (let turn = 0; turn < 2000; turn++) {
      const program = createProgram(random);
      for (let register = 0; register < REGISTERS; register++) {
        const tracked = new Uint8Array(REGISTERS);
        tracked[register] = 1;
        const live = new Liveness(program.code, tracked, program.effects);
        for (let index = 0; index <= program.effects.length; index++) {
          const isRead = isReadFrom(program.code, program.effects, index, register);
          if (isRead !== live.has(index, register)) {
            expect({ ...program, index, register, isRead }).toBeUndefined();
          }
          counts[isRead ? "read" : "unread"]++;
        }
      }
    }
    expect(counts.read).toBeGreaterThan(5000);
    expect(counts.unread).toBeGreaterThan(5000);
  });
});
