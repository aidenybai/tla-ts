import { getStreamCall } from "./stream";

export const ZLIB_CONFIG =
  "CONSTANT IsImmutableBuffer <- ZlibIsImmutable\nCONSTANT SetBufferBlock <- ZlibSetBlock";

const getZlibCall = (name: string, operator: string, arity: number) =>
  String.raw`  IF ${getStreamCall(name)} THEN HostMethod(s, N("${name}"), ${arity}, TRUE, N("process.nextTick"), "nextTick", N("${name}")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.data = N("${name}") THEN ${operator}(s, args) ELSE`;

export const ZLIB_BUILTINS = `${getZlibCall("work", "ZlibWork", 5)}\n${getZlibCall("release", "ZlibRelease", 1)}`;

// The engine leaves writes to an immutable buffer to JS.tla, so a pending call marks its input's buffer as one. Node 26 has no other.
export const ZLIB_DEFINITIONS = [
  {
    name: "ZlibWork",
    arity: 2,
    text: String.raw`ZlibWork(s, args) ==
  LET list == CreateListFromArrayLike(s, Arg(args, 3), "all")
      input == O(list.s, Arg(Val(list), 3)).slots
      marked == SetO(list.s, input.buffer, [O(list.s, input.buffer) EXCEPT !.slots.immutable = TRUE])
  IN Ok([marked EXCEPT !.time = [calls |-> OrderCalls(s, Arg(Val(list), 4), Arg(Val(list), 5))] @@ @,
                       !.tasks = Append(@, [kind |-> "work", callback |-> Arg(Val(list), 1), this |-> Arg(Val(list), 4), args |-> <<>>, contextFrame |-> Arg(Val(list), 2), input |-> input])], Undefined)`,
  },
  {
    name: "ZlibRelease",
    arity: 2,
    text: String.raw`ZlibRelease(s, args) ==
  LET list == CreateListFromArrayLike(s, Arg(args, 3), "all")
      buffer == O(list.s, Arg(Val(list), 1)).slots.buffer
  IN Ok(SetO(list.s, buffer, [O(list.s, buffer) EXCEPT !.slots.immutable = FALSE]), Undefined)`,
  },
  {
    name: "ZlibIsImmutable",
    arity: 2,
    text: "ZlibIsImmutable(s, b) == FALSE",
  },
  {
    name: "ZlibSetBlock",
    arity: 3,
    text: String.raw`ZlibSetBlock(s, b, block) ==
  IF \E i \in DOMAIN s.tasks : s.tasks[i].kind = "work" /\ s.tasks[i].input.buffer = b /\ IsZlibInputChanged(s.tasks[i].input, BufferBlock(s, b), block)
  THEN Assert(FALSE, "tla-ts can't run Node's zlib input that changes before its callback, which it doesn't model yet")
  ELSE SetO(s, b, [O(s, b) EXCEPT !.slots.data = block])`,
  },
  {
    name: "IsZlibInputChanged",
    arity: 3,
    text: String.raw`IsZlibInputChanged(input, before, after) ==
  after.size < input.byteOffset + input.arrayLength
  \/ BlockBytes(before, input.byteOffset, input.arrayLength) # BlockBytes(after, input.byteOffset, input.arrayLength)`,
  },
];
