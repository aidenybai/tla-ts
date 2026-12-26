// The native engine leaves only the reads of process.nextTick and its calls to the program, so stream's two reads of the host go through them.
const isCall = (name: string) =>
  String.raw`id = <<"Module", "processGet">> /\ Arg(args, 2) = SV("nextTick") /\ Arg(args, 3) = SV("tla-ts:${name}")`;

export const STREAM_BUILTINS = String.raw`  IF ${isCall("frame")} THEN Ok(s, s.contextFrame) ELSE
  IF ${isCall("stack")} THEN HostMethod(s, N("stack"), 1, TRUE, N("process.nextTick"), "nextTick", N("stack")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.data = N("stack") THEN StreamStack(s, args) ELSE`;

// destroy.js reads an error's stack only to make V8 format it, which a program can observe unless the stack is V8's own.
export const STREAM_DEFINITIONS = [
  {
    name: "StreamStack",
    arity: 2,
    text: String.raw`StreamStack(s, args) ==
  LET error == OrdinaryGetOwnProperty(O(s, Arg(args, 3)), SV("0")).value
      d == IF IsObject(error) /\ O(s, error).class # "proxy" THEN OrdinaryGetOwnProperty(O(s, error), SV("stack")) ELSE Absent IN
  IF d # Absent /\ ~IsDataDescriptor(d) /\ d.get = O(s, Intrinsic(s, "ErrorPrototype")).slots.stackGet
     /\ OrdinaryGetOwnProperty(O(s, Intrinsic(s, "Error")), SV("prepareStackTrace")) = Absent
  THEN Ok(s, Undefined) ELSE GetValueProperty(s, error, SV("stack"))`,
  },
];
