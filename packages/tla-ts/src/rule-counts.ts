import { getEffect, getEffects, Liveness } from "./rule-liveness";
import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import type { RuleRegisters } from "./rule-operands";

interface CountedLoop {
  test: number;
  step: number;
  index: number;
  place: number;
}

const getCountedLoop = (
  code: number[],
  jump: number,
  constants: Map<number, number>,
): CountedLoop | undefined => {
  const test = code[jump + 5];
  const step = jump - OP_STRIDE;
  const body = test + OP_STRIDE;
  if (code[jump] !== Operation.Jump || body >= step) return undefined;
  if (code[test] !== Operation.JumpLess || code[body] !== Operation.Subtract) return undefined;
  const limit = code[test + 1];
  const index = code[test + 2];
  const place = code[body + 1];
  const added = code[step + 3];
  const isStep =
    code[step] === Operation.Add && code[step + 1] === index && code[step + 2] === index;
  if (!isStep || code[body + 2] !== index || constants.get(code[body + 3]) !== 1) return undefined;
  if (limit === index || added === index || place === index) return undefined;

  return { test, step, index, place };
};

const isEnteredAtTest = (code: number[], loop: CountedLoop) => {
  const jump = loop.step + OP_STRIDE;
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (!hasTarget(code[offset]) || offset === jump) continue;
    const target = code[offset + 5];
    if (target < loop.test || target > jump) continue;
    const isInside = offset > loop.test && offset < loop.step;
    const isAllowed = isInside ? target > loop.test + OP_STRIDE : target === loop.test;
    if (!isAllowed) return false;
  }
  return true;
};

const IS_ENDING = new Uint8Array(129);
for (const operation of [
  Operation.Jump,
  Operation.Return,
  Operation.Call,
  Operation.CallArray,
  Operation.EmitState,
  Operation.SaveFrame,
  Operation.RestoreFrame,
]) {
  IS_ENDING[operation] = 1;
}

const getIndexStart = (code: number[], loop: CountedLoop, registers: RuleRegisters) => {
  for (let offset = loop.test + 2 * OP_STRIDE; offset < loop.step; offset += OP_STRIDE) {
    if (getEffect(code, offset, registers).used.includes(loop.index)) return offset;
    if (IS_ENDING[code[offset]] === 1) return offset;
    if (hasTarget(code[offset]) && code[offset + 5] !== loop.step) return offset;
  }
  return loop.step;
};

const addOperations = (
  code: number[],
  before: Map<number, number[]>,
  after: Map<number, number[]>,
) => {
  const positions = new Int32Array(code.length + OP_STRIDE);
  const result: number[] = [];
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    positions[offset] = result.length;
    const first = before.get(offset);
    if (first !== undefined) result.push(...first);
    for (let field = 0; field < OP_STRIDE; field++) result.push(code[offset + field]);
    const last = after.get(offset);
    if (last !== undefined) result.push(...last);
  }
  positions[code.length] = result.length;
  for (let offset = 0; offset < result.length; offset += OP_STRIDE) {
    if (hasTarget(result[offset])) result[offset + 5] = positions[result[offset + 5]];
  }
  return result;
};

/** Steps the loops from 1 that read items at `index - 1` by that place, and finds the index only after the first tests. */
export const countFromZero = (
  code: number[],
  registers: RuleRegisters,
  constants: Map<number, number>,
) => {
  const loops: CountedLoop[] = [];
  const tracked = new Uint8Array(registers.size);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] !== Operation.Jump) continue;
    const loop = getCountedLoop(code, offset, constants);
    if (loop === undefined || !isEnteredAtTest(code, loop)) continue;
    loops.push(loop);
    tracked[loop.index] = 1;
    tracked[loop.place] = 1;
  }
  if (loops.length === 0) return code;
  const effects = getEffects(code, registers);
  const live = new Liveness(code, tracked, effects);
  const changed = code.slice();
  const before = new Map<number, number[]>();
  const after = new Map<number, number[]>();
  for (const loop of loops) {
    const body = loop.test + OP_STRIDE;
    const jump = loop.step + OP_STRIDE;
    const end = code[loop.test + 5];
    if (live.has(end / OP_STRIDE, loop.index) || live.has(end / OP_STRIDE, loop.place)) continue;
    const inside = effects.slice(body / OP_STRIDE + 1, loop.step / OP_STRIDE);
    const isChanged = inside.some(
      (effect) => effect.changed.includes(loop.index) || effect.changed.includes(loop.place),
    );
    if (isChanged) continue;
    for (let offset = body + OP_STRIDE; offset < loop.step; offset += OP_STRIDE) {
      const isPlace =
        code[offset] === Operation.Subtract &&
        code[offset + 2] === loop.index &&
        constants.get(code[offset + 3]) === 1;
      if (!isPlace) continue;
      changed[offset] = Operation.Move;
      changed[offset + 2] = loop.place;
      changed[offset + 3] = 0;
    }
    const start = getIndexStart(changed, loop, registers);
    if (start !== loop.step) {
      before.set(start, [Operation.Add, loop.index, loop.place, code[body + 3], 0, 0]);
    }
    changed[loop.step + 1] = loop.place;
    changed[loop.step + 2] = loop.place;
    changed[jump] = Operation.JumpLess;
    changed[jump + 1] = loop.place;
    changed[jump + 2] = code[loop.test + 1];
    changed[jump + 5] = body + OP_STRIDE;
    after.set(jump, [Operation.Jump, 0, 0, 0, 0, end]);
  }
  return after.size === 0 ? code : addOperations(changed, before, after);
};
