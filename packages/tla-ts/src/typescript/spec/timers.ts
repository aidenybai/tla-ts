import { getStreamCall } from "./stream";

export const TIMERS_BUILTINS = `  IF ${getStreamCall("timers")} THEN Ok(s, HiddenGet(s, s.hostHandler, SV("timers"))) ELSE`;

export const TIMERS_DEFINITIONS = [
  {
    name: "TimersSetup",
    arity: 1,
    text: String.raw`TimersSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET global == O(host.s, Intrinsic(host.s, "GlobalObject"))
      timers == OrdinaryObjectCreate(host.s, Null)
      names == <<SV("setTimeout"), SV("clearTimeout"), SV("setImmediate"), SV("clearImmediate"), SV("setInterval"), SV("clearInterval")>>
      filled == HiddenFields(timers.s, Val(timers), [i \in DOMAIN names |-> <<names[i], OrdinaryGetOwnProperty(global, names[i]).value>>])
  IN Ok(HiddenSet(filled, host.s.hostHandler, SV("timers"), Val(timers)), Val(host))`,
  },
];
