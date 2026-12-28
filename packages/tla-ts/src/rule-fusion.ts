import { getEffects, Liveness } from "./rule-liveness";
import { ItemKind, OP_STRIDE, Operation } from "./rule-operations";
import type { RuleRegisters } from "./rule-operands";

const isMixedJump = (operation: number) =>
  operation === Operation.JumpMixedLess || operation === Operation.JumpMixedAtLeast;

/**
 * Lets one operation do the work of the ones after it. The later operations stay where they are,
 * for the jumps that lead to them.
 */
export const fuseOperations = (code: number[], registers: RuleRegisters) => {
  const words = registers.words;
  const effects = getEffects(code, registers);
  const live = new Liveness(code, new Uint8Array(registers.size).fill(1), effects);
  const isUnread = (offset: number, reference: number) =>
    !live.has(offset / OP_STRIDE, words + reference);
  const result = code.slice();
  const end = code.length - 3 * OP_STRIDE;
  for (let offset = 0; offset < end; offset += OP_STRIDE) {
    const [operation, target, first, second] = code.slice(offset, offset + 4);
    const next = offset + OP_STRIDE;
    const last = next + OP_STRIDE;
    const following = code[next];
    if (operation === Operation.LoadArray && code[next + 2] === target) {
      const isItem = following === Operation.LoadItem;
      if (!isItem && following !== Operation.LoadArray) continue;
      const inner = code[next + 1];
      if (!isUnread(last, target) && (isItem || inner !== target)) continue;
      const isDeep =
        !isItem &&
        code[last] === Operation.LoadItem &&
        code[last + 2] === inner &&
        isUnread(last + OP_STRIDE, inner) &&
        isUnread(last + OP_STRIDE, target);
      const fused = isDeep
        ? [Operation.LoadDeepItem, code[last + 1], first, second, code[next + 3], code[last + 3]]
        : [isItem ? Operation.LoadNestedItem : Operation.LoadNestedArray, inner, first, second];
      if (!isDeep) fused.push(code[next + 3], 0);
      for (let field = 0; field < OP_STRIDE; field++) result[offset + field] = fused[field];
      continue;
    }
    if (
      operation === Operation.Box &&
      second === ItemKind.Number &&
      isMixedJump(following) &&
      code[next + 2] === target &&
      code[next + 1] !== target &&
      isUnread(last, target) &&
      isUnread(code[next + 5], target)
    ) {
      const isLess = following === Operation.JumpMixedLess;
      result[offset] = isLess ? Operation.JumpMixedLessWord : Operation.JumpMixedAtLeastWord;
      result[offset + 1] = code[next + 1];
      result[offset + 2] = first;
      result[offset + 5] = code[next + 5];
      continue;
    }
    if (operation === Operation.Move && following === Operation.Jump) {
      result[offset] = Operation.MoveAndJump;
      result[offset + 5] = code[next + 5];
      continue;
    }
    if (
      operation === Operation.Unbox &&
      following === Operation.StoreItem &&
      code[next + 3] === target &&
      code[next + 4] === ItemKind.Number
    ) {
      result[offset] = Operation.UnboxAndStore;
    }
  }
  return result;
};
