import { getFlowOrder, getSuccessors } from "./rule-liveness";
import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";

const LAST_PAIRED_JUMP = Operation.JumpFieldNotInMask;

interface Blocks {
  starts: number[];
  ends: number[];
  successors: number[][];
}

const getBlocks = (code: number[]): Blocks => {
  const count = code.length / OP_STRIDE;
  const following = getSuccessors(code);
  const isStart = new Uint8Array(count + 1);
  isStart[0] = 1;
  isStart[count] = 1;
  for (let index = 0; index < count; index++) {
    const operation = code[index * OP_STRIDE];
    if (!hasTarget(operation) && operation !== Operation.Return) continue;
    isStart[index + 1] = 1;
    for (const next of following[index]) isStart[next] = 1;
  }
  const blocks = new Int32Array(count + 1);
  const starts: number[] = [];
  for (let index = 0; index <= count; index++) {
    if (isStart[index] === 1) starts.push(index);
    blocks[index] = starts.length - 1;
  }
  const ends = starts.slice(1);
  starts.pop();
  const successors = ends.map((end) =>
    following[end - 1].filter((next) => next < count).map((next) => blocks[next]),
  );
  return { starts, ends, successors };
};

const getLoops = (successors: number[][], ranks: Int32Array): Uint8Array[] => {
  const previous = successors.map((): number[] => []);
  const loops = new Map<number, number[]>();
  for (const [block, following] of successors.entries()) {
    if (ranks[block] === -1) continue;
    for (const next of following) {
      previous[next].push(block);
      if (ranks[next] > ranks[block]) continue;
      const turns = loops.get(next) ?? [];
      loops.set(next, turns);
      turns.push(block);
    }
  }
  const found: { isInside: Uint8Array; size: number }[] = [];
  for (const [first, turns] of loops) {
    const isInside = new Uint8Array(successors.length);
    isInside[first] = 1;
    let size = 1;
    const pending = turns.slice();
    for (let block = pending.pop(); block !== undefined; block = pending.pop()) {
      if (isInside[block] === 1) continue;
      isInside[block] = 1;
      size++;
      pending.push(...previous[block]);
    }
    found.push({ isInside, size });
  }
  found.sort((left, right) => left.size - right.size);
  return found.map((loop) => loop.isInside);
};

/** The blocks with each one after all that lead to it, and each loop in one piece. */
const orderBlocks = (successors: number[][]): number[] => {
  const ranks = new Int32Array(successors.length).fill(-1);
  const flow = getFlowOrder(successors);
  for (const [rank, block] of flow.entries()) ranks[block] = rank;
  const loops = getLoops(successors, ranks);
  const waits = new Int32Array(successors.length);
  for (const block of flow) {
    for (const next of successors[block]) if (ranks[next] > ranks[block]) waits[next]++;
  }
  const isPlaced = new Uint8Array(successors.length);
  const ready = new Set([0]);
  const order: number[] = [];
  const choose = (last: number) => {
    const choices = [...ready];
    const loop = loops.find(
      (isInside) => isInside[last] === 1 && choices.some((block) => isInside[block] === 1),
    );
    const inner = loop === undefined ? choices : choices.filter((block) => loop[block] === 1);
    if (inner.length === 0) return flow.find((block) => isPlaced[block] === 0) ?? 0;
    return inner.reduce((best, block) => (ranks[block] < ranks[best] ? block : best));
  };
  for (let last = 0; order.length < flow.length;) {
    const block = choose(last);
    ready.delete(block);
    isPlaced[block] = 1;
    order.push(block);
    last = block;
    for (const next of successors[block]) {
      if (ranks[next] <= ranks[block]) continue;
      if (--waits[next] === 0 && isPlaced[next] === 0) ready.add(next);
    }
  }
  return order;
};

/** Puts code in the order in which lanes that took different paths meet again soonest. */
export const orderForLanes = (source: Int32Array): Int32Array => {
  const code = Array.from(source);
  const blocks = getBlocks(code);
  const order = orderBlocks(blocks.successors);
  const numbers = new Map(blocks.starts.map((start, block) => [start, block]));
  const positions = new Int32Array(blocks.starts.length);
  const result: number[] = [];
  const jumps: number[] = [];
  const addJump = (operation: number[], block: number) => {
    jumps.push(result.length, block);
    result.push(...operation);
  };
  for (const [place, block] of order.entries()) {
    positions[block] = result.length;
    const following = order[place + 1];
    const last = (blocks.ends[block] - 1) * OP_STRIDE;
    const operation = code[last];
    const next = numbers.get(blocks.ends[block]);
    const target = numbers.get(code[last + 5] / OP_STRIDE);
    for (let offset = blocks.starts[block] * OP_STRIDE; offset < last; offset++) {
      result.push(code[offset]);
    }
    const tail = code.slice(last, last + OP_STRIDE);
    if (operation === Operation.Return) {
      result.push(...tail);
      continue;
    }
    if (operation === Operation.Jump && target !== undefined) {
      if (target !== following) addJump(tail, target);
      continue;
    }
    if (hasTarget(operation) && target !== undefined) {
      const isTurned =
        target === following &&
        next !== undefined &&
        next !== following &&
        operation <= LAST_PAIRED_JUMP;
      if (isTurned) {
        tail[0] = operation % 2 === 1 ? operation + 1 : operation - 1;
        addJump(tail, next);
        continue;
      }
      addJump(tail, target);
    } else {
      result.push(...tail);
    }
    if (next === undefined) result.push(Operation.Fail, 0, 0, 0, 0, 0);
    else if (next !== following) addJump([Operation.Jump, 0, 0, 0, 0, 0], next);
  }
  for (let index = 0; index < jumps.length; index += 2) {
    result[jumps[index] + 5] = positions[jumps[index + 1]];
  }
  return Int32Array.from(result);
};
