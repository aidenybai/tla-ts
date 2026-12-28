import { getStreamCall } from "./stream";

const NODE_GLOBALS_MODULE_ID = -4;

export const NODE_GLOBALS = `const nodeGlobals = Reflect.get(process, "nextTick", "tla-ts:globals");
`;

export const getNodeGlobalNames = (text: string) =>
  Array.from(text.matchAll(/\bnodeGlobals\.(\w+)/g), (match) => match[1]);

export const NODE_GLOBALS_BUILTINS = `  IF ${getStreamCall("globals")} THEN Get(s, s.required[${NODE_GLOBALS_MODULE_ID}].module, SV("exports")) ELSE`;

export const getNodeGlobalsDefinitions = (names: readonly string[]) => [
  {
    name: "NodeGlobalsSetup",
    arity: 1,
    text: `NodeGlobalsSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET globals == OrdinaryObjectCreate(host.s, Null)
      saved == SaveNodeGlobals(globals.s, Val(globals), <<${names.map((name) => `SV("${name}")`).join(", ")}>>)
  IN Ok(HoldModule(saved, ${NODE_GLOBALS_MODULE_ID}, Val(globals)).s, Val(host))`,
  },
  {
    name: "SaveNodeGlobals",
    arity: 3,
    text: `SaveNodeGlobals(s, globals, names) ==
  IF names = <<>> THEN s ELSE
  LET value == Get(s, Intrinsic(s, "GlobalObject"), Head(names))
  IN SaveNodeGlobals(HiddenSet(value.s, globals, Head(names), Val(value)), globals, Tail(names))`,
  },
];

export const BLOB_DEFINITION = {
  name: "BlobSetup",
  arity: 1,
  text: String.raw`BlobSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET class == OrdinaryGetOwnProperty(O(host.s, Intrinsic(host.s, "GlobalObject")), SV("Blob")).value
      prototype == OwnDataValue(O(host.s, O(host.s, class).slots.target), SV("prototype"))
      target == O(host.s, prototype).slots.target
      named == SetO(host.s, target, [O(host.s, target) EXCEPT !.slots = [hostName |-> N("Blob")]])
      stream == HostMethod(named, N("stream"), 0, FALSE, N("Blob.prototype.stream"), "hostStop", N("Blob.prototype.stream"))
      get == CreateBuiltinFunction(stream.s, <<"Module", "hostGet">>, 0, <<>>, Empty)
      filled == HiddenSet(get.s, target, SV("stream"), Val(stream))
  IN Ok(HiddenSet(filled, O(filled, prototype).slots.handler, SV("get"), Val(get)), Val(host))`,
};

export const URL_BUILTINS = String.raw`  IF ${getStreamCall("unclonable")} THEN HostMethod(s, N("unclonable"), 1, TRUE, N("process.nextTick"), "nextTick", N("unclonable")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.data = N("unclonable") THEN
    (LET marked == PrivateFieldAdd(s, OrdinaryGetOwnProperty(O(s, Arg(args, 3)), SV("0")).value, UnclonableName, Undefined)
     IN IF IsAbrupt(marked) THEN marked ELSE Ok(marked.s, Undefined)) ELSE`;
