const isCall = (name: string) =>
  String.raw`id = <<"Module", "getBuiltinModule">> /\ StreamArgument(s, args, SV("0")) = SV("tla-ts:${name}")`;

export const STREAM_BUILTINS = `  IF ${isCall("frame")} THEN Ok(s, s.contextFrame) ELSE
  IF ${isCall("stack")} THEN StreamStack(s, StreamArgument(s, args, SV("1"))) ELSE`;

// destroy.js reads an error's stack only to make V8 format it, which a program can observe unless the stack is V8's own.
export const STREAM_DEFINITIONS = [
  {
    name: "StreamArgument",
    arity: 3,
    text: String.raw`StreamArgument(s, args, key) ==
  LET d == OrdinaryGetOwnProperty(O(s, Arg(args, 3)), key) IN IF d = Absent THEN Undefined ELSE d.value`,
  },
  {
    name: "StreamStack",
    arity: 2,
    text: String.raw`StreamStack(s, error) ==
  LET d == IF IsObject(error) /\ O(s, error).class # "proxy" THEN OrdinaryGetOwnProperty(O(s, error), SV("stack")) ELSE Absent IN
  IF d # Absent /\ ~IsDataDescriptor(d) /\ d.get = O(s, Intrinsic(s, "ErrorPrototype")).slots.stackGet
     /\ OrdinaryGetOwnProperty(O(s, Intrinsic(s, "Error")), SV("prepareStackTrace")) = Absent
  THEN Ok(s, Undefined) ELSE GetValueProperty(s, error, SV("stack"))`,
  },
];
