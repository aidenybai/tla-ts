import { getEffects, Liveness } from "./rule-liveness";
import { ItemKind, OP_STRIDE, Operation } from "./rule-operations";
import type { RuleCall } from "./rule-program";
import type { RuleRegisters } from "./rule-operands";

const MIXED_JUMPS = new Map<number, number>([
  [Operation.JumpMixedLess, Operation.JumpMixedLessWord],
  [Operation.JumpMixedAtLeast, Operation.JumpMixedAtLeastWord],
  [Operation.JumpDifferentArray, Operation.JumpMixedNotWord],
]);

/** Lets one operation do the work of the ones after it, which stay for the jumps to them. */
export const fuseOperations = (
  code: number[],
  source: number[],
  registers: RuleRegisters,
  calls: Pick<RuleCall, "method" | "inputs">[],
) => {
  const words = registers.words;
  const effects = getEffects(source, registers);
  const live = new Liveness(source, new Uint8Array(registers.size).fill(1), effects);
  const isUnread = (offset: number, reference: number) =>
    !live.has(offset / OP_STRIDE, words + reference);
  const result = code.slice();
  const end = source.length - 3 * OP_STRIDE;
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
      operation === Operation.LoadArray &&
      following === Operation.LoadArray &&
      code[last] === Operation.JumpSameArray &&
      code[next + 1] !== target &&
      Math.min(code[last + 1], code[last + 2]) === Math.min(target, code[next + 1]) &&
      Math.max(code[last + 1], code[last + 2]) === Math.max(target, code[next + 1])
    ) {
      result[offset] = Operation.JumpSameItems;
      result[offset + 4] = code[next + 1];
      result[offset + 5] = code[last + 5];
      continue;
    }
    const mixedJump = MIXED_JUMPS.get(following);
    if (operation === Operation.Box && second === ItemKind.Number && mixedJump !== undefined) {
      const isTurned = following === Operation.JumpDifferentArray && code[next + 1] === target;
      const compared = code[next + (isTurned ? 2 : 1)];
      if (code[next + (isTurned ? 1 : 2)] !== target || compared === target) continue;
      if (!isUnread(last, target) || !isUnread(code[next + 5], target)) continue;
      result[offset] = mixedJump;
      result[offset + 1] = compared;
      result[offset + 2] = first;
      result[offset + 5] = code[next + 5];
      continue;
    }
    if (operation === Operation.MakeArray) {
      const call = offset + (first + 1) * OP_STRIDE;
      const isWord = code[call] === Operation.Call;
      if (!isWord && code[call] !== Operation.CallArray) continue;
      const called = calls[code[call + 2]];
      if (called.method !== (isWord ? "hasRecord" : "withRecord")) continue;
      const set = called.inputs[0];
      const record = called.inputs[1];
      const isPushed =
        typeof record === "object" && "reference" in record && record.reference === target;
      if (!isPushed || typeof set !== "object" || !("reference" in set)) continue;
      if (!isUnread(call + OP_STRIDE, target)) continue;
      result[offset] = isWord ? Operation.HasPushed : Operation.WithPushed;
      result[offset + 3] = set.reference;
      result[offset + 4] = code[call + 2];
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
