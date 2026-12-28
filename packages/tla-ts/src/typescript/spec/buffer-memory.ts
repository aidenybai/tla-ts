import {
  type DefinitionPatch,
  type GeneratedDefinition,
  getGeneratedDefinition,
  getPatchedDefinitions,
  type Library,
} from "./library";

const DEFINITIONS = String.raw`UnwrittenByte == -1
UnwrittenByteStop == Assert(FALSE, "tla-ts can't read a byte of uninitialized Buffer memory, which holds what the host left there")
HasUnwrittenByte(bytes) == \E i \in DOMAIN bytes : bytes[i] = UnwrittenByte
UnwrittenBytes(s, bytes) == IF HasUnwrittenByte(bytes) THEN UnwrittenByteStop ELSE Ok(s, bytes)
UnwrittenBlock(size) ==
  LET zero == ZeroBlock(size) IN [zero EXCEPT !.pages = [p \in DOMAIN @ |-> Repeat(UnwrittenByte, Len(@[p]))]]
UnsafeArrayBuffer(s, size) ==
  LET a == AllocateBuffer(s, Intrinsic(s, "ArrayBuffer"), size, Empty, FALSE) IN
  IF IsAbrupt(a) THEN a ELSE Ok(SetBufferBlock(a.s, Val(a), UnwrittenBlock(NumToSmallInt(size))), Val(a))
AlignedOffset(s, b, alignment) ==
  IF alignment <= 8 THEN Ok(s, IntV(0))
  ELSE Ok(SetO(s, b, [O(s, b) EXCEPT !.slots = @ @@ [isAligned |-> TRUE]]), IntV(0))
IsPoolSetting(d) ==
  d # Absent /\ d.value # Absent /\ IsNumber(d.value) /\ ~NumLess(d.value.value, NumFromInt(0)) /\ NumLess(d.value.value, NumFromInt(2147483647))
PooledArrayBuffer(s, size, constructor, class) ==
  IF ~IsPoolSetting(OrdinaryGetOwnProperty(O(s, constructor), SV("poolSize")))
  THEN Assert(FALSE, "tla-ts can't run Node's Buffer pool with this Buffer.poolSize, which it doesn't model yet")
  ELSE IF O(s, class).proto # Intrinsic(s, "Uint8Array")
  THEN Assert(FALSE, "tla-ts can't run Node's Buffer pool with another superclass of Buffer[Symbol.species], which it doesn't model yet")
  ELSE LET a == UnsafeArrayBuffer(s, size) IN IF IsAbrupt(a) THEN a ELSE LET o == AlignedOffset(a.s, Val(a), 64) IN Ok(o.s, Val(a))
IsAlignedBuffer(s, b) == "isAligned" \in DOMAIN O(s, b).slots
HidesArguments(s, c) ==
  \/ c = Intrinsic(s, "Uint8Array")
  \/ O(s, c).class = "builtin" /\ O(s, c).slots.id = <<"Class", "default">> /\ O(s, c).proto = Intrinsic(s, "Uint8Array")
AlignedBufferStop == Assert(FALSE, "tla-ts can't tell where a Buffer from Node's pool or an aligned allocation starts in its ArrayBuffer, which depends on what the host allocated before it")
LibViewGet(s, v, key, kind) ==
  IF ~IsObject(v) \/ O(s, v).class \notin {"typedArray", "dataView"}
     \/ (kind # Undefined /\ kind # (IF O(s, v).class = "typedArray" THEN SV("typedArray") ELSE SV("dataView")))
  THEN ThrowTypeError(s)
  ELSE IF key = SV("buffer") THEN Ok(s, O(s, v).slots.buffer)
  ELSE IF IF O(s, v).class = "typedArray" THEN IsTypedArrayOutOfBounds(s, v) ELSE IsViewOutOfBounds(s, v) THEN Ok(s, IntV(0))
  ELSE Ok(s, IntV(O(s, v).slots.byteOffset))`;

const PATCHES: DefinitionPatch[] = [
  {
    name: "TypedArraySpeciesCreate",
    from: "IN IF IsAbrupt(c) THEN c ELSE\n",
    to: "IN IF IsAbrupt(c) THEN c ELSE\n  IF Len(argList) > 1 /\\ IsAlignedBuffer(c.s, argList[1]) /\\ ~HidesArguments(c.s, Val(c)) THEN AlignedBufferStop ELSE\n",
  },
  {
    name: "RawBytesToNumeric",
    from: "  LET bytes == IF isLittleEndian THEN raw ELSE Reverse(raw)",
    to: "  IF HasUnwrittenByte(raw) THEN UnwrittenByteStop ELSE\n  LET bytes == IF isLittleEndian THEN raw ELSE Reverse(raw)",
  },
  {
    name: "GetUint8ArrayBytes",
    from: "  ELSE Ok(len.s, BufferBytes(",
    to: "  ELSE UnwrittenBytes(len.s, BufferBytes(",
  },
  {
    name: "TypedArrayBuiltin",
    from: "         IF ~IsTypedArray(s, this) THEN ThrowTypeError(s)\n         ELSE Ok(s, CASE",
    to: '         IF ~IsTypedArray(s, this) THEN ThrowTypeError(s)\n         ELSE IF m \\in {"buffer", "byteOffset"} /\\ IsAlignedBuffer(s, O(s, this).slots.buffer) THEN AlignedBufferStop\n         ELSE Ok(s, CASE',
  },
  {
    name: "DataViewBuiltin",
    from: "    [] ~IsDataView(s, this) -> ThrowTypeError(s)\n",
    to: '    [] ~IsDataView(s, this) -> ThrowTypeError(s)\n    [] m \\in {"buffer", "byteOffset"} /\\ IsAlignedBuffer(s, O(s, this).slots.buffer) -> AlignedBufferStop\n',
  },
];

export const getBufferMemoryDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
): GeneratedDefinition[] => [
  ...DEFINITIONS.split(/\n(?=[A-Z])/).map(getGeneratedDefinition),
  ...getPatchedDefinitions(library, overrides, PATCHES),
];
