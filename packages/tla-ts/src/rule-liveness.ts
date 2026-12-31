import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";

/** The numbers of the operations that can run after each operation. */
export const getSuccessors = (code: number[]) => {
  const returns = new Map<number, number[]>();
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] !== Operation.SaveFrame) continue;
    const targets = returns.get(code[offset + 1]) ?? [];
    returns.set(code[offset + 1], targets);
    targets.push(code[offset + 5] / OP_STRIDE);
  }
  const successors: number[][] = [];
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const operation = code[offset];
    const next = offset / OP_STRIDE + 1;
    const target = code[offset + 5] / OP_STRIDE;
    if (operation === Operation.Return) successors.push([]);
    else if (operation === Operation.RestoreFrame)
      successors.push(returns.get(code[offset + 1]) ?? []);
    else if (operation === Operation.Jump) successors.push([target]);
    else successors.push(hasTarget(operation) ? [next, target] : [next]);
  }
  return successors;
};

/** The numbers of the operations that the first can reach, each after all that lead to it outside of loops. */
export const getFlowOrder = (successors: number[][]) => {
  const order: number[] = [];
  const isReached = new Uint8Array(successors.length + 1);
  const places = new Int32Array(successors.length);
  const path = [0];
  isReached[0] = 1;
  while (path.length > 0) {
    const index = path[path.length - 1];
    const following = successors[index];
    if (places[index] === following.length) {
      order.push(index);
      path.pop();
      continue;
    }
    const next = following[places[index]++];
    if (next >= successors.length || isReached[next] === 1) continue;
    isReached[next] = 1;
    path.push(next);
  }
  return order.reverse();
};

export interface Effect {
  used: number[];
  changed: number[];
  /** Set if the operation only matters when something reads what it changes. */
  isPure: boolean;
}

/** Which registers something can still read, before each operation. */
export class Liveness {
  readonly words: Int32Array;
  readonly width: number;
  readonly bits: Int32Array;

  constructor(code: number[], tracked: Uint8Array, effects: Effect[]) {
    const bits = new Int32Array(tracked.length).fill(-1);
    let bitCount = 0;
    for (let item = 0; item < tracked.length; item++) {
      if (tracked[item] === 1) bits[item] = bitCount++;
    }
    const count = effects.length;
    const width = (bitCount + 31) >>> 5;
    const words = new Int32Array(width * count);
    const current = new Int32Array(width);
    const successors = getSuccessors(code);
    this.words = words;
    this.width = width;
    this.bits = bits;
    const visits = new Int32Array(count);
    const changes = new Int32Array(count + 1);
    let visit = 0;
    for (let isChanged = true; isChanged;) {
      isChanged = false;
      for (let index = count - 1; index >= 0; index--) {
        const following = successors[index];
        let isStale = visits[index] === 0;
        for (let place = 0; !isStale && place < following.length; place++) {
          isStale = changes[following[place]] >= visits[index];
        }
        if (!isStale) continue;
        visits[index] = ++visit;
        current.fill(0);
        for (let place = 0; place < following.length; place++) {
          const from = following[place] * width;
          if (from >= words.length) continue;
          for (let word = 0; word < width; word++) current[word] |= words[from + word];
        }
        const used = effects[index].used;
        const changed = effects[index].changed;
        let isNeeded = !effects[index].isPure;
        for (let position = 0; position < changed.length; position++) {
          const bit = bits[changed[position]];
          isNeeded ||= bit === -1;
          if (bit === -1) continue;
          isNeeded ||= ((current[bit >>> 5] >>> (bit & 31)) & 1) === 1;
          current[bit >>> 5] &= ~(1 << (bit & 31));
        }
        for (let position = 0; isNeeded && position < used.length; position++) {
          const bit = bits[used[position]];
          if (bit !== -1) current[bit >>> 5] |= 1 << (bit & 31);
        }
        const start = index * width;
        for (let word = 0; word < width; word++) {
          if (words[start + word] === current[word]) continue;
          words[start + word] = current[word];
          changes[index] = visit;
          isChanged = true;
        }
      }
    }
  }

  has(index: number, item: number) {
    const bit = this.bits[item];
    return bit !== -1 && ((this.words[index * this.width + (bit >>> 5)] >>> (bit & 31)) & 1) === 1;
  }
}

/** Whether something can still read a register before an operation. */
export const isReadFrom = (code: number[], effects: Effect[], first: number, register: number) => {
  const isSeen = new Uint8Array(effects.length + 1);
  const pending = [first];
  while (pending.length > 0) {
    let index: number = pending.pop() ?? effects.length;
    while (index < effects.length && isSeen[index] === 0) {
      isSeen[index] = 1;
      const effect = effects[index];
      const isChanged = effect.changed.includes(register);
      const isUsed = effect.used.includes(register);
      if (isUsed && !(isChanged && effect.isPure)) return true;
      if (isChanged && !isUsed) break;
      const offset = index * OP_STRIDE;
      const operation = code[offset];
      if (operation === Operation.Return) break;
      if (operation === Operation.RestoreFrame) {
        pending.push(...getSuccessors(code)[index]);
        break;
      }
      const target: number = code[offset + 5] / OP_STRIDE;
      if (operation === Operation.Jump) {
        index = target;
        continue;
      }
      if (hasTarget(operation)) pending.push(target);
      index++;
    }
  }
  return false;
};

const IS_PURE = new Uint8Array(128);
for (const operation of [
  Operation.Move,
  Operation.BitAnd,
  Operation.BitOr,
  Operation.BitXor,
  Operation.BitNot,
  Operation.ShiftLeft,
  Operation.ShiftRight,
  Operation.ShiftRightUnsigned,
  Operation.Field,
  Operation.Replace,
  Operation.MoveArray,
  Operation.NewArray,
  Operation.Box,
  Operation.Length,
]) {
  IS_PURE[operation] = 1;
}

const addFound = (
  code: number[],
  offset: number,
  registers: RuleRegisters,
  used: number[],
  changed: number[],
) => {
  const operation = code[offset];
  const isPair = operation === Operation.FindTaggedPair;
  const isTagged = isPair || operation === Operation.FindTagged;
  if (!isTagged && operation !== Operation.FindRecord) return;
  const found = [registers.words + code[offset + 1], code[code[offset + 5] + 2]];
  if (isTagged) found.push(registers.words + code[offset + 7]);
  if (isPair) found.push(code[offset + 19], registers.words + code[offset + 31]);
  used.push(...found);
  changed.push(...found);
};

/** What an operation reads and changes. It also reads what it only changes on some paths. */
export const getEffect = (code: number[], offset: number, registers: RuleRegisters): Effect => {
  const operation = code[offset];
  const used = registers.getHiddenReads(code, offset);
  const changed: number[] = [];
  for (let field = 1; field < 5; field++) {
    const kind = getOperandKind(code, offset, field);
    if (kind === OperandKind.Number) continue;
    const isArray = kind === OperandKind.Array || kind === OperandKind.ArrayResult;
    const register = (isArray ? registers.words : 0) + code[offset + field];
    const isResult = kind === OperandKind.WordResult || kind === OperandKind.ArrayResult;
    if (!isResult) used.push(register);
    if (isResult || kind === OperandKind.ChangedWord) changed.push(register);
  }
  addFound(code, offset, registers, used, changed);
  if (operation === Operation.RestoreFrame) {
    const frame = code[offset + 1];
    const [firstWord, lastWord, firstItem, lastItem] = registers.frames.slice(frame, frame + 4);
    for (let word = firstWord; word < lastWord; word++) changed.push(word);
    for (let item = firstItem; item < lastItem; item++) changed.push(registers.words + item);
  }
  return { used, changed, isPure: IS_PURE[operation] === 1 };
};

export const getEffects = (code: number[], registers: RuleRegisters) => {
  const effects: Effect[] = [];
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    effects.push(getEffect(code, offset, registers));
  }
  return effects;
};

/** Updates the effects of the operations in a range that was rewritten. */
export const updateEffects = (
  effects: Effect[],
  code: number[],
  registers: RuleRegisters,
  start: number,
  end: number,
) => {
  for (let offset = start; offset < end; offset += OP_STRIDE) {
    effects[offset / OP_STRIDE] = getEffect(code, offset, registers);
  }
};

/** Removes the operations that `isKept` refuses. */
export const removeOperations = (code: number[], isKept: (offset: number) => boolean) => {
  const positions = new Int32Array(code.length + OP_STRIDE);
  const kept: number[] = [];
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    positions[offset] = kept.length * OP_STRIDE;
    if (isKept(offset)) kept.push(offset);
  }
  positions[code.length] = kept.length * OP_STRIDE;
  const result: number[] = [];
  for (const offset of kept) {
    for (let field = 0; field < 5; field++) result.push(code[offset + field]);
    result.push(hasTarget(code[offset]) ? positions[code[offset + 5]] : code[offset + 5]);
  }
  return result;
};

/** Removes the operations whose results nothing reads. */
export const removeUnused = (code: number[], registers: RuleRegisters) => {
  const effects = getEffects(code, registers);
  const tracked = new Uint8Array(registers.size);
  for (const effect of effects) {
    if (effect.isPure) tracked[effect.changed[0]] = 1;
  }
  const live = new Liveness(code, tracked, effects);
  return removeOperations(code, (offset) => {
    const effect = effects[offset / OP_STRIDE];
    return !effect.isPure || live.has(offset / OP_STRIDE + 1, effect.changed[0]);
  });
};
