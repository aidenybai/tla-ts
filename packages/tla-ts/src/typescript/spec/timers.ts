import { getStreamCall } from "./stream";

export const TIMERS_BUILTINS = `  IF ${getStreamCall("timers")} THEN Ok(s, HiddenGet(s, s.hostHandler, SV("timers"))) ELSE`;

const TIMER_VALUE =
  /(?<!\btypeof\s+)\bset(?:Timeout|Immediate)\b(?!\s*\()|\bset(?:Timeout|Immediate)\s*(?:\?\.|[.[])/;

export const isTimerValueRead = (text: string) => TIMER_VALUE.test(text);

export const TIMER_CUSTOM_BUILTINS = String.raw`  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.initialName = N("get") THEN TimerCustom(s, N("setTimeout")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.initialName = N("setImmediate") THEN
    CASE Arg(args, 2) = SymHasInstance -> Get(s, Intrinsic(s, "FunctionPrototype"), SymHasInstance)
      [] Arg(args, 2) \in {SV("name"), SV("length")} -> Get(s, Arg(args, 1), Arg(args, 2))
      [] \E i \in DOMAIN s.symbolRegistry : s.symbolRegistry[i].key = TimerCustomKey /\ s.symbolRegistry[i].symbol = Arg(args, 2) -> TimerCustom(s, N("setImmediate"))
      [] OTHER -> HostStop(N("setImmediate")) ELSE`;

export const getTimerCustomDefinitions = (file: number) => [
  {
    name: "TimerCustomKey",
    arity: 0,
    text: 'TimerCustomKey == SV("nodejs.util.promisify.custom")',
  },
  {
    name: "TimerCustomSetup",
    arity: 1,
    text: String.raw`TimerCustomSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET global == O(host.s, Intrinsic(host.s, "GlobalObject"))
      timer == OrdinaryGetOwnProperty(global, SV("setTimeout"))
      immediate == OrdinaryGetOwnProperty(global, SV("setImmediate"))
      symbol == NewSymbol(host.s, TimerCustomKey)
      registered == [symbol.s EXCEPT !.symbolRegistry = Append(@, [key |-> TimerCustomKey, symbol |-> symbol.v])]
      getter == CreateBuiltinFunction(registered, <<"Module", "nextTick">>, 0, N("get"), Empty)
      defined == DefinePropertyOrThrow(getter.s, timer.value, symbol.v, AccessorDesc(Val(getter), Undefined, TRUE, FALSE))
      trap == CreateBuiltinFunction(defined.s, <<"Module", "nextTick">>, 0, N("setImmediate"), Empty)
  IN Ok(IF immediate = Absent THEN defined.s
        ELSE CreateDataProperty(trap.s, O(trap.s, immediate.value).slots.handler, SV("get"), Val(trap)).s, Val(host))`,
  },
  {
    name: "TimerCustom",
    arity: 2,
    text:
      file === 0
        ? `TimerCustom(s, name) == Assert(FALSE, "tla-ts can't run Node's timers/promises, which it doesn't model yet")`
        : `TimerCustom(s, name) == LET exports == RequireFile(s, ${file}, 0) IN IF IsAbrupt(exports) THEN exports ELSE Get(exports.s, Val(exports), Str(name))`,
  },
];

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
