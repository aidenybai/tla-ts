export const OP_STRIDE = 6;

export const Operation = {
  Jump: 0,
  JumpEqual: 1,
  JumpNotEqual: 2,
  JumpLess: 3,
  JumpAtLeast: 4,
  JumpBelow: 5,
  JumpNotBelow: 6,
  JumpFieldEqual: 7,
  JumpFieldNotEqual: 8,
  JumpNoBits: 9,
  JumpAnyBits: 10,
  JumpMaskEqual: 11,
  JumpMaskNotEqual: 12,
  JumpNoTableBits: 13,
  JumpAnyTableBits: 14,
  JumpFieldInMask: 15,
  JumpFieldNotInMask: 16,
  JumpSameArray: 17,
  JumpDifferentArray: 18,
  JumpMixedLess: 19,
  JumpMixedAtLeast: 20,
  Move: 21,
  BitAnd: 22,
  BitOr: 23,
  BitXor: 24,
  Add: 25,
  Subtract: 26,
  Multiply: 27,
  ShiftLeft: 28,
  ShiftRight: 29,
  ShiftRightUnsigned: 30,
  BitNot: 31,
  Field: 32,
  FieldAt: 33,
  MultiplyAddField: 34,
  Replace: 35,
  Load: 36,
  LoadOrCall: 37,
  CountLeadingZeros: 38,
  HashByte: 39,
  HashWord: 40,
  HashRun: 41,
  HashScalar: 42,
  HashTerms: 43,
  HashRecords: 44,
  LoadChecked: 45,
  LoadItem: 46,
  LoadArray: 47,
  Length: 48,
  MoveArray: 49,
  CopyArray: 50,
  SetItem: 51,
  StoreItem: 52,
  AppendItem: 53,
  PushItem: 54,
  TailArray: 55,
  NewArray: 56,
  Store: 57,
  Call: 58,
  Emit: 59,
  EmitState: 60,
  Return: 61,
  CallArray: 62,
  LoadMixed: 63,
  Box: 64,
  Unbox: 65,
  Truth: 66,
  MixedSubtract: 67,
  SaveFrame: 68,
  RestoreFrame: 69,
  LoadBoolean: 70,
  NextBit: 71,
  NextItem: 72,
  NextWord: 73,
  LoadItemNear: 74,
  JumpItemEqual: 75,
  JumpItemNotEqual: 76,
  LoadTableItem: 77,
  HashItem: 78,
  LoadTagged: 79,
  FindEqualItem: 80,
  FindOtherItem: 81,
  FindTagged: 82,
  FindRecord: 83,
  Modulo: 84,
  Divide: 85,
  HasBit: 86,
  CountBits: 87,
  HashTagged: 88,
  AdvanceDigits: 89,
  PickItems: 90,
  Same: 91,
  RankMask: 92,
  SubsetMask: 93,
  PackSetBool: 94,
  PackSet: 95,
  AdvanceItems: 96,
  HasItem: 97,
  HasItems: 98,
  WithoutItem: 99,
  WithItem: 100,
  Fail: 101,
  FindTaggedPair: 102,
  FirstId: 103,
  StartList: 104,
  StartListCopy: 105,
  LoadMixedPair: 106,
  JumpDifferentItem: 107,
  AddBit: 108,
  FlipBit: 109,
  FlipBitAndJump: 110,
  UnboxOperand: 111,
  JumpOutside: 112,
  JumpFieldOutside: 113,
  JumpItemOutside: 114,
  LoadField: 115,
  MakeArray: 116,
  CopyItem: 117,
  JumpShorter: 118,
  LoadNestedArray: 119,
  LoadNestedItem: 120,
  LoadDeepItem: 121,
  JumpMixedLessWord: 122,
  JumpMixedAtLeastWord: 123,
  MoveAndJump: 124,
  UnboxAndStore: 125,
  WithPushed: 126,
  HasPushed: 127,
  JumpMixedNotWord: 128,
  CountShared: 129,
  JumpSameItems: 130,
  SelectIds: 131,
  GetTestRow: 132,
} as const;

export const ItemKind = { Number: 0, Boolean: 1, Array: 2 } as const;

export const isJump = (operation: number) => operation <= Operation.JumpMixedAtLeast;

export const hasTarget = (operation: number) =>
  isJump(operation) ||
  operation === Operation.SaveFrame ||
  operation === Operation.NextBit ||
  operation === Operation.FindEqualItem ||
  operation === Operation.FindOtherItem ||
  operation === Operation.FindTagged ||
  operation === Operation.FindTaggedPair ||
  operation === Operation.FindRecord ||
  operation === Operation.NextItem ||
  operation === Operation.NextWord ||
  operation === Operation.JumpItemEqual ||
  operation === Operation.JumpItemNotEqual;

export const WORD_RESULTS = new Uint8Array(133);
for (const operation of [
  Operation.BitAnd,
  Operation.BitOr,
  Operation.BitXor,
  Operation.Add,
  Operation.Subtract,
  Operation.Multiply,
  Operation.Modulo,
  Operation.Divide,
  Operation.HasBit,
  Operation.Same,
  Operation.RankMask,
  Operation.FirstId,
  Operation.SubsetMask,
  Operation.PackSetBool,
  Operation.PackSet,
  Operation.CountBits,
  Operation.ShiftLeft,
  Operation.ShiftRight,
  Operation.ShiftRightUnsigned,
  Operation.BitNot,
  Operation.Field,
  Operation.FieldAt,
  Operation.Load,
  Operation.LoadChecked,
  Operation.LoadItem,
  Operation.LoadBoolean,
  Operation.Length,
  Operation.CountShared,
  Operation.Unbox,
  Operation.UnboxOperand,
  Operation.Call,
  Operation.HasItem,
  Operation.HasItems,
  Operation.SelectIds,
  Operation.GetTestRow,
]) {
  WORD_RESULTS[operation] = 1;
}

/** Shortens chains of jumps, and removes operations that no path reaches. */
export const simplifyJumps = (source: number[]) => {
  let code = source;
  for (;;) {
    const length = code.length;
    const isTarget = new Uint8Array(length + OP_STRIDE);
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      if (!hasTarget(code[offset])) continue;
      let target = code[offset + 5];
      for (let step = 0; step < 100 && code[target] === Operation.Jump; step++)
        target = code[target + 5];
      code[offset + 5] = target;
      isTarget[target] = 1;
    }
    const isKept = new Uint8Array(length);
    let isReached = true;
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      isReached ||= isTarget[offset] === 1;
      if (!isReached) continue;
      const next = offset + OP_STRIDE;
      const operation: number = code[offset];
      if (isJump(operation) && code[offset + 5] === next) continue;
      isKept[offset] = 1;
      const isOverJump =
        isJump(operation) &&
        operation !== Operation.Jump &&
        code[next] === Operation.Jump &&
        code[offset + 5] === next + OP_STRIDE &&
        isTarget[next] === 0;
      if (isOverJump) {
        code[offset] = operation % 2 === 1 ? operation + 1 : operation - 1;
        code[offset + 5] = code[next + 5];
        offset = next;
      }
      isReached =
        operation !== Operation.Jump &&
        operation !== Operation.Return &&
        operation !== Operation.RestoreFrame;
    }
    const positions = new Int32Array(length + OP_STRIDE);
    let size = 0;
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      positions[offset] = size;
      if (isKept[offset] === 1) size += OP_STRIDE;
    }
    if (size === length) return code;
    const result: number[] = [];
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      if (isKept[offset] === 0) continue;
      const target = hasTarget(code[offset]) ? positions[code[offset + 5]] : code[offset + 5];
      result.push(...code.slice(offset, offset + 5), target);
    }
    code = result;
  }
};
