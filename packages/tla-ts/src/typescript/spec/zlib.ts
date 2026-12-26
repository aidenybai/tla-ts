import { getStreamCall } from "./stream";

export const ZLIB_BUILTINS = String.raw`  IF ${getStreamCall("work")} THEN HostMethod(s, N("work"), 2, TRUE, N("process.nextTick"), "nextTick", N("work")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.data = N("work") THEN ZlibWork(s, args) ELSE`;

export const ZLIB_DEFINITIONS = [
  {
    name: "ZlibWork",
    arity: 2,
    text: String.raw`ZlibWork(s, args) ==
  LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
  Ok([list.s EXCEPT !.tasks = Append(@, [kind |-> "work", callback |-> Arg(Val(list), 1), this |-> Undefined, args |-> <<>>, contextFrame |-> Arg(Val(list), 2)])], Undefined)`,
  },
];
