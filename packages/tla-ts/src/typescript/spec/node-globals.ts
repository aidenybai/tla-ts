import { getStreamCall } from "./stream";

export const NODE_GLOBALS = `const nodeGlobals = Reflect.get(process, "nextTick", "tla-ts:globals");
`;

export const getNodeGlobalNames = (text: string) =>
  Array.from(text.matchAll(/\bnodeGlobals\.(\w+)/g), (match) => match[1]);

export const NODE_GLOBALS_BUILTINS = `  IF ${getStreamCall("globals")} THEN Ok(s, HiddenGet(s, s.hostHandler, SV("globals"))) ELSE`;

export const getNodeGlobalsDefinitions = (names: readonly string[]) => [
  {
    name: "NodeGlobalsSetup",
    arity: 1,
    text: `NodeGlobalsSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET globals == OrdinaryObjectCreate(host.s, Null)
      saved == SaveNodeGlobals(globals.s, Val(globals), <<${names.map((name) => `SV("${name}")`).join(", ")}>>)
  IN Ok(HiddenSet(saved, host.s.hostHandler, SV("globals"), Val(globals)), Val(host))`,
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
