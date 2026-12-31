import {
  type Effect,
  getEffects,
  isReadFrom,
  removeOperations,
  updateEffects,
} from "./rule-liveness";
import { hasTarget, isJump, ItemKind, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";

const stepLoop = (code: number[], offset: number) => {
  const step = offset - OP_STRIDE;
  const start = code[offset + 5];
  const index = code[step + 1];
  if (step < 0 || code[step] !== Operation.Add || code[step + 2] !== index) return false;
  const isItem = code[start] === Operation.Length;
  const test = isItem ? start + OP_STRIDE : start;
  if (code[test] !== Operation.JumpAtLeast || code[test + 1] !== index) return false;
  const limit = code[test + 2];
  const added = code[step + 3];
  if (limit === index || added === index || added === limit) return false;
  if (isItem && code[start + 1] !== limit) return false;
  code[step] = isItem ? Operation.NextItem : Operation.NextWord;
  code[step + 2] = limit;
  code[step + 3] = added;
  code[step + 4] = isItem ? code[start + 2] : 0;
  code[step + 5] = test + OP_STRIDE;
  code[offset + 5] = code[test + 5];
  return true;
};

const fuseStep = (code: number[], offset: number) => {
  const step = offset - OP_STRIDE;
  if (code[offset] !== Operation.JumpLess || code[step] !== Operation.Add) return;
  const index = code[offset + 1];
  const limit = code[offset + 2];
  const added = code[step + 3];
  const isBack = code[offset + 5] < step;
  if (!isBack || code[step + 1] !== index || code[step + 2] !== index) return;
  if (limit === index || added === index || added === limit) return;
  code[step] = Operation.NextWord;
  code[step + 2] = limit;
  code[step + 5] = code[offset + 5];
};

const isTestedBefore = (code: number[], offset: number) => {
  const step = offset - OP_STRIDE;
  return (
    code[offset] === Operation.JumpLess &&
    code[step] === Operation.NextWord &&
    code[step + 1] === code[offset + 1] &&
    code[step + 2] === code[offset + 2] &&
    code[step + 5] === code[offset + 5]
  );
};

const searchBits = (code: number[], offset: number) => {
  const test = offset + OP_STRIDE;
  const operation = code[test];
  const isItem = operation === Operation.JumpItemNotEqual || operation === Operation.JumpItemEqual;
  const position = code[offset + 1];
  if (!isItem || code[test + 2] !== position || code[test + 5] !== offset) return;
  if (code[test + 4] === position || code[test + 4] === code[offset + 2]) return;
  const isEqual = operation === Operation.JumpItemNotEqual;
  code[offset] = isEqual ? Operation.FindEqualItem : Operation.FindOtherItem;
};

const MAXIMUM_ITEM_TESTS = 8;

const IS_ITEM_TEST = new Uint8Array(128);
for (const operation of [
  Operation.LoadArray,
  Operation.LoadTagged,
  Operation.LoadTableItem,
  Operation.LoadField,
  Operation.JumpLess,
  Operation.JumpDifferentArray,
]) {
  IS_ITEM_TEST[operation] = 1;
}

const moveBox = (
  code: number[],
  next: number,
  isTarget: Uint8Array,
  registers: RuleRegisters,
  getKnownEffects: () => Effect[],
) => {
  const start = code[next + 5];
  const last = Math.min(next, start + MAXIMUM_ITEM_TESTS * OP_STRIDE);
  for (let offset = start; offset < last; offset += OP_STRIDE) {
    if (offset !== start && isTarget[offset] === 1) return;
    if (code[offset] === Operation.Box) {
      if (offset === start || code[offset + 3] === ItemKind.Array) return;
      const boxed = registers.words + code[offset + 1];
      const word = code[offset + 2];
      if (word === code[next + 1]) return;
      const effects = getKnownEffects();
      for (let test = start; test < offset; test += OP_STRIDE) {
        const effect = effects[test / OP_STRIDE];
        if (effect.used.includes(boxed) || effect.changed.includes(boxed)) return;
        if (effect.changed.includes(word)) return;
        if (!hasTarget(code[test])) continue;
        if (isReadFrom(code, effects, code[test + 5] / OP_STRIDE, boxed)) return;
      }
      const box = code.slice(offset, offset + OP_STRIDE);
      code.copyWithin(start + OP_STRIDE, start, offset);
      for (let field = 0; field < OP_STRIDE; field++) code[start + field] = box[field];
      return;
    }
    if (IS_ITEM_TEST[code[offset]] === 0) return;
  }
};

const getListStart = (code: number[], next: number) => {
  const start = code[next + 5];
  return code[start] === Operation.Box ? start + OP_STRIDE : start;
};

const isSeparate = (written: number[], read: number[]) =>
  written.every((register, place) => written.indexOf(register) === place) &&
  !read.some((register) => written.includes(register));

const getSecondTest = (code: number[], start: number, next: number, item: number) => {
  const less = start + OP_STRIDE;
  const load = less + OP_STRIDE;
  const jump = load + OP_STRIDE;
  const place = code[start + 1];
  const value = code[load + 1];
  const isRead =
    (code[start] === Operation.LoadTableItem || code[start] === Operation.LoadField) &&
    code[less] === Operation.JumpLess &&
    code[load] === Operation.LoadTagged &&
    code[jump] === Operation.JumpDifferentArray &&
    code[jump + 5] === next &&
    code[less + 1] === place &&
    code[start + 2] === item &&
    code[load + 2] === item;
  if (!isRead || (code[jump + 1] !== value && code[jump + 2] !== value)) return undefined;
  return {
    place,
    value,
    wanted: code[jump + 1] === value ? code[jump + 2] : code[jump + 1],
    positions: [code[start + 3], code[less + 2], code[load + 3]],
  };
};

const isWritten = (code: number[], start: number, end: number, registers: number[]) => {
  for (let offset = start; offset < end; offset += OP_STRIDE) {
    for (let field = 1; field <= 4; field++) {
      const kind = getOperandKind(code, offset, field);
      const isResult = kind === OperandKind.WordResult || kind === OperandKind.ChangedWord;
      if (isResult && registers.includes(code[offset + field])) return true;
    }
  }
  return false;
};

const searchItems = (code: number[], next: number) => {
  const index = code[next + 1];
  const length = code[next + 2];
  const step = code[next + 3];
  const start = getListStart(code, next);
  const list = code[start + 2];
  const test = start + OP_STRIDE;
  const item = code[start + 1];
  const isLoaded =
    code[start] === Operation.LoadArray &&
    (code[next] === Operation.NextWord || code[next + 4] === list) &&
    code[start + 3] === index;
  if (!isLoaded) return;
  const box = code[next + 5];
  const words = [step];
  const lists = [list];
  if (box !== start) {
    lists.push(code[box + 1]);
    (code[box + 3] === ItemKind.Array ? lists : words).push(code[box + 2]);
  }
  if (code[test] === Operation.JumpItemNotEqual) {
    if (code[test + 1] !== item || code[test + 5] !== next) return;
    if (!isSeparate([index, length], [...words, code[test + 2], code[test + 4]])) return;
    if (!isSeparate([item], lists)) return;
    const held = [index, length, ...words, code[test + 2], code[test + 4]];
    code[start] = Operation.FindRecord;
    code[start + 4] = isWritten(code, test, next, held) ? 0 : 1;
    code[start + 5] = next;
    return;
  }
  const jump = test + OP_STRIDE;
  const value = code[test + 1];
  const position = code[test + 3];
  if (code[test] !== Operation.LoadTagged || code[jump] !== Operation.JumpDifferentArray) return;
  if (code[test + 2] !== item || code[jump + 5] !== next) return;
  if (code[jump + 1] !== value && code[jump + 2] !== value) return;
  const wanted = code[jump + 1] === value ? code[jump + 2] : code[jump + 1];
  if (!isSeparate([index, length], [...words, position])) return;
  if (!isSeparate([item, value], [...lists, wanted])) return;
  const second = getSecondTest(code, jump + OP_STRIDE, next, item);
  const isPair =
    second !== undefined &&
    isSeparate([index, length, second.place], [...words, position, ...second.positions]) &&
    isSeparate([item, value, second.value], [...lists, wanted, second.wanted]);
  code[start] = isPair ? Operation.FindTaggedPair : Operation.FindTagged;
  code[start + 4] = wanted;
  code[start + 5] = next;
};

/** Tests loops at their end, and finds the next item that passes the first tests in one operation. */
export const testLoopsLast = (code: number[], registers: RuleRegisters) => {
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] === Operation.NextBit) searchBits(code, offset);
    fuseStep(code, offset);
    const start = code[offset + 5];
    if (code[offset] !== Operation.Jump || stepLoop(code, offset)) continue;
    const operation = code[start];
    if (!isJump(operation) || operation === Operation.Jump) continue;
    if (code[start + 5] !== offset + OP_STRIDE) continue;
    for (let field = 1; field < 5; field++) code[offset + field] = code[start + field];
    code[offset] = operation % 2 === 1 ? operation + 1 : operation - 1;
    code[offset + 5] = start + OP_STRIDE;
  }
  let effects: Effect[] | undefined;
  const getKnownEffects = () => (effects ??= getEffects(code, registers));
  const isTarget = new Uint8Array(code.length + OP_STRIDE);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (hasTarget(code[offset])) isTarget[code[offset + 5]] = 1;
  }
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] !== Operation.NextItem && code[offset] !== Operation.NextWord) continue;
    moveBox(code, offset, isTarget, registers, getKnownEffects);
    searchItems(code, offset);
    if (effects !== undefined) {
      updateEffects(effects, code, registers, code[offset + 5], offset + OP_STRIDE);
    }
  }
  return removeOperations(
    code,
    (offset) => isTarget[offset] === 1 || !isTestedBefore(code, offset),
  );
};
