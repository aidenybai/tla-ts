import { ItemKind, Operation, WORD_RESULTS } from "./rule-operations";

/** The operations that write one register, and don't read it. */
export const TARGET_ONLY = WORD_RESULTS.slice();
for (const operation of [
  Operation.Move,
  Operation.LoadOrCall,
  Operation.LoadItemNear,
  Operation.LoadTableItem,
  Operation.CountLeadingZeros,
  Operation.MultiplyAddField,
  Operation.Replace,
  Operation.Truth,
  Operation.MixedSubtract,
]) {
  TARGET_ONLY[operation] = 1;
}

export const WRITES_NOTHING = new Uint8Array(133);
for (const operation of [
  Operation.JumpItemEqual,
  Operation.JumpItemNotEqual,
  Operation.Emit,
  Operation.EmitState,
  Operation.Return,
  Operation.Store,
  Operation.PushItem,
  Operation.StoreItem,
  Operation.SetItem,
  Operation.NewArray,
  Operation.MoveArray,
  Operation.LoadArray,
  Operation.LoadMixed,
  Operation.LoadTagged,
  Operation.CopyArray,
  Operation.CallArray,
  Operation.Box,
  Operation.SaveFrame,
  Operation.RestoreFrame,
]) {
  WRITES_NOTHING[operation] = 1;
}

export const ARRAY_RESULTS = new Uint8Array(133);
for (const operation of [
  Operation.LoadArray,
  Operation.LoadMixed,
  Operation.CopyArray,
  Operation.TailArray,
  Operation.NewArray,
  Operation.CallArray,
  Operation.AdvanceDigits,
  Operation.PickItems,
  Operation.AdvanceItems,
  Operation.WithoutItem,
  Operation.WithItem,
  Operation.Box,
  Operation.LoadTagged,
]) {
  ARRAY_RESULTS[operation] = 1;
}

export const isArrayResult = (operation: number) =>
  ARRAY_RESULTS[operation] === 1 ||
  operation === Operation.MoveArray ||
  operation === Operation.SetItem ||
  operation === Operation.AppendItem;

const ITEM_FIELDS = new Uint8Array(133);
ITEM_FIELDS[Operation.PushItem] = 2;
ITEM_FIELDS[Operation.Box] = 2;
ITEM_FIELDS[Operation.AppendItem] = 3;
ITEM_FIELDS[Operation.StoreItem] = 3;
ITEM_FIELDS[Operation.SetItem] = 4;
ITEM_FIELDS[Operation.HasItem] = 3;
ITEM_FIELDS[Operation.WithoutItem] = 3;
ITEM_FIELDS[Operation.WithItem] = 3;

const REFERENCE_FIELDS = new Uint8Array(133);
for (const [operation, fields] of [
  [Operation.NewArray, 0b10],
  [Operation.PushItem, 0b10],
  [Operation.StoreItem, 0b10],
  [Operation.Box, 0b10],
  [Operation.LoadItem, 0b100],
  [Operation.LoadBoolean, 0b100],
  [Operation.Length, 0b100],
  [Operation.Unbox, 0b100],
  [Operation.UnboxOperand, 0b100],
  [Operation.GetTestRow, 0b100],
  [Operation.Truth, 0b100],
  [Operation.JumpSameArray, 0b110],
  [Operation.JumpDifferentArray, 0b110],
  [Operation.JumpMixedLess, 0b110],
  [Operation.JumpMixedAtLeast, 0b110],
  [Operation.MoveArray, 0b110],
  [Operation.CopyArray, 0b110],
  [Operation.TailArray, 0b110],
  [Operation.LoadArray, 0b110],
  [Operation.LoadMixed, 0b110],
  [Operation.SetItem, 0b110],
  [Operation.AppendItem, 0b110],
  [Operation.CallArray, 0b10],
  [Operation.AdvanceDigits, 0b110],
  [Operation.PickItems, 0b1110],
  [Operation.AdvanceItems, 0b11110],
  [Operation.Same, 0b1100],
  [Operation.CountShared, 0b1100],
  [Operation.LoadTagged, 0b110],
  [Operation.LoadTableItem, 0b100],
  [Operation.LoadItemNear, 0b100],
  [Operation.JumpItemEqual, 0b10],
  [Operation.JumpItemNotEqual, 0b10],
  [Operation.NextItem, 0b10000],
  [Operation.FindRecord, 0b110],
  [Operation.FindTagged, 0b10110],
  [Operation.FindTaggedPair, 0b10110],
  [Operation.HasItem, 0b100],
  [Operation.HasItems, 0b1100],
  [Operation.WithoutItem, 0b110],
  [Operation.WithItem, 0b110],
  [Operation.SubsetMask, 0b100],
  [Operation.MixedSubtract, 0b1100],
]) {
  REFERENCE_FIELDS[operation] = fields;
}

const NUMBER_FIELDS = new Uint8Array(133);
for (const [operation, fields] of [
  [Operation.HashTagged, 0b1000],
  [Operation.CountShared, 0b10000],
  [Operation.Store, 0b10],
  [Operation.Emit, 0b110],
  [Operation.EmitState, 0b10],
  [Operation.SaveFrame, 0b10],
  [Operation.RestoreFrame, 0b10],
  [Operation.JumpNoTableBits, 0b100],
  [Operation.JumpAnyTableBits, 0b100],
  [Operation.Load, 0b100],
  [Operation.LoadChecked, 0b100],
  [Operation.Call, 0b100],
  [Operation.CallArray, 0b100],
  [Operation.LoadTagged, 0b10000],
  [Operation.LoadTableItem, 0b10000],
  [Operation.LoadItemNear, 0b10000],
  [Operation.JumpItemEqual, 0b1000],
  [Operation.JumpItemNotEqual, 0b1000],
  [Operation.HashItem, 0b1000],
  [Operation.HasItems, 0b10000],
  [Operation.FindRecord, 0b10000],
  [Operation.RankMask, 0b100],
  [Operation.FirstId, 0b1000],
  [Operation.SelectIds, 0b11000],
  [Operation.HashScalar, 0b1000],
  [Operation.HashRecords, 0b1000],
  [Operation.FieldAt, 0b10000],
  [Operation.Replace, 0b10000],
  [Operation.LoadOrCall, 0b10100],
  [Operation.Field, 0b11000],
  [Operation.HashTerms, 0b11000],
  [Operation.JumpFieldEqual, 0b11100],
  [Operation.JumpFieldNotEqual, 0b11100],
  [Operation.JumpFieldInMask, 0b11100],
  [Operation.JumpFieldNotInMask, 0b11100],
]) {
  NUMBER_FIELDS[operation] = fields;
}

const CHANGED_FIELDS = new Uint8Array(133);
for (const [operation, fields] of [
  [Operation.HashByte, 0b110],
  [Operation.HashWord, 0b110],
  [Operation.HashRun, 0b110],
  [Operation.HashScalar, 0b110],
  [Operation.HashTerms, 0b110],
  [Operation.HashRecords, 0b110],
  [Operation.HashItem, 0b110],
  [Operation.HashTagged, 0b110],
  [Operation.NextBit, 0b110],
  [Operation.NextItem, 0b110],
  [Operation.NextWord, 0b10],
  [Operation.FindEqualItem, 0b110],
  [Operation.FindOtherItem, 0b110],
  [Operation.FindRecord, 0b1000],
  [Operation.FindTagged, 0b1000],
  [Operation.FindTaggedPair, 0b1000],
]) {
  CHANGED_FIELDS[operation] = fields;
}

export const OperandKind = {
  Number: 0,
  Word: 1,
  Array: 2,
  WordResult: 3,
  ArrayResult: 4,
  ChangedWord: 5,
} as const;

/** What a field of an operation holds, for the fields from 1 to 4. */
export const getOperandKind = (code: number[], offset: number, field: number) => {
  const operation = code[offset];
  const itemField = ITEM_FIELDS[operation];
  if (itemField !== 0 && field === itemField + 1) return OperandKind.Number;
  if (itemField !== 0 && field === itemField) {
    const isArray = code[offset + field + 1] === ItemKind.Array;
    return isArray ? OperandKind.Array : OperandKind.Word;
  }
  if (((NUMBER_FIELDS[operation] >>> field) & 1) === 1) return OperandKind.Number;
  if (((REFERENCE_FIELDS[operation] >>> field) & 1) === 1) {
    return field === 1 && isArrayResult(operation) ? OperandKind.ArrayResult : OperandKind.Array;
  }
  if (((CHANGED_FIELDS[operation] >>> field) & 1) === 1) return OperandKind.ChangedWord;
  return field === 1 && TARGET_ONLY[operation] === 1 ? OperandKind.WordResult : OperandKind.Word;
};

/** The registers of a rule. The references come after the words. */
export interface RuleRegisters {
  words: number;
  size: number;
  constants: Uint8Array;
  /** The first and last register of each frame, for the words and then for the references. */
  frames: number[];
  /** The tables that nothing changes. */
  fixedTables: Uint8Array;
  /** The calls that never return. */
  throwingCalls: Uint8Array;
  /** The calls that give an array that nothing changes. */
  sharedCalls: Uint8Array;
  /** What an operation reads through a table, such as the values of a state that it emits. */
  getHiddenReads: (code: number[], offset: number) => number[];
}
