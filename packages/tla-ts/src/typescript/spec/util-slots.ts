import { type GeneratedDefinition, getGeneratedDefinition } from "./library";

const DEFINITIONS = String.raw`HasHostTrap(s, handler) ==
  \E b \in DOMAIN handler.props : \E k \in DOMAIN handler.props[b] :
    LET trap == handler.props[b][k].value IN IsObject(trap) /\ IsHostCode(s, trap)
IsProgramProxy(s, handler) ==
  IF handler = Null THEN TRUE
  ELSE IF handler = s.hostHandler \/ HasHostTrap(s, O(s, handler)) THEN FALSE
  ELSE IF \A i \in DOMAIN CommonJsTraps : HasProp(O(s, handler), CommonJsTraps[i])
  THEN Assert(FALSE, "tla-ts can't tell a proxy with every trap from its stand-in for a part of Node that it doesn't model yet")
  ELSE TRUE
IsNodeType(s, v, type) ==
  IF ~IsObject(v) THEN FALSE ELSE
  LET o == O(s, v) IN
  CASE type = SV("ArgumentsObject") -> o.class = "arguments" \/ (o.class = "ordinary" /\ "argumentsData" \in DOMAIN o.slots)
    [] type = SV("ArrayBuffer") -> o.class = "arrayBuffer" /\ ~o.slots.shared
    [] type = SV("SharedArrayBuffer") -> o.class = "arrayBuffer" /\ o.slots.shared
    [] type = SV("AsyncFunction") -> o.class = "function" /\ o.slots.kind \in {"async", "asyncGenerator"}
    [] type = SV("GeneratorFunction") -> o.class = "function" /\ o.slots.kind \in {"generator", "asyncGenerator"}
    [] type = SV("GeneratorObject") -> o.class \in {"generator", "asyncGenerator"}
    [] type = SV("BigIntObject") -> o.class = "bigint"
    [] type = SV("BooleanObject") -> o.class = "boolean"
    [] type = SV("NumberObject") -> o.class = "number"
    [] type = SV("StringObject") -> o.class = "string"
    [] type = SV("SymbolObject") -> o.class = "symbol"
    [] type = SV("Date") -> o.class = "date"
    [] type = SV("Map") -> o.class = "map"
    [] type = SV("Set") -> o.class = "set"
    [] type = SV("WeakMap") -> o.class = "weakMap"
    [] type = SV("WeakSet") -> o.class = "weakSet"
    [] type = SV("MapIterator") -> o.class = "mapIterator"
    [] type = SV("SetIterator") -> o.class = "setIterator"
    [] type = SV("ModuleNamespaceObject") -> o.class = "namespace"
    [] type = SV("NativeError") -> o.class = "error"
    [] type = SV("Promise") -> o.class = "promise"
    [] type = SV("Proxy") -> o.class = "proxy" /\ IsProgramProxy(s, o.slots.handler)
    [] type = SV("RegExp") -> o.class = "regexp"
    [] type = SV("External") -> FALSE
NodeEntries(list, kind) ==
  LET live == SelectSeq(list, LAMBDA e : e # Empty) IN
  CASE kind = "entries" -> [i \in 1..(2 * Len(live)) |-> LET e == live[(i + 1) \div 2] IN IF i % 2 = 1 THEN e.key ELSE e.value]
    [] kind = "key" -> MapSeq(live, LAMBDA e : e.key)
    [] kind = "value" -> MapSeq(live, LAMBDA e : e.value)
    [] kind = "twice" -> [i \in 1..(2 * Len(live)) |-> live[(i + 1) \div 2]]
    [] OTHER -> live
NodeObject(s, v, what) ==
  CASE what = SV("slots") -> NodeSlots(s, v)
    [] what = SV("constructor") -> Ok(s, Str(ConstructorName(s, v)))
    [] OTHER -> Ok(s, Bool(IsNodeType(s, v, what)))
NodeSlots(s, v) ==
  LET o == O(s, v)
      Entries(list, kind) == LET entries == CreateArrayFromList(s, NodeEntries(list, kind)) IN
                             CreateArrayFromList(entries.s, <<Val(entries), Bool(kind \in {"entries", "twice"})>>)
      Remaining(list) == SubSeq(list, o.slots.index + 1, Len(list))
  IN CASE o.class = "proxy" -> CreateArrayFromList(s, <<o.slots.target, o.slots.handler>>)
       [] o.class = "promise" ->
            CreateArrayFromList(s, IF o.slots.state = "pending" THEN <<IntV(0)>>
                                   ELSE <<IntV(IF o.slots.state = "fulfilled" THEN 1 ELSE 2), o.slots.result>>)
       [] o.class = "map" -> Entries(o.slots.mapData, "entries")
       [] o.class = "set" -> Entries(o.slots.setData, "elements")
       [] o.class \in {"mapIterator", "setIterator"} /\ o.slots.collection = Undefined -> Entries(<<>>, "elements")
       [] o.class = "mapIterator" ->
            Entries(Remaining(MapData(s, o.slots.collection)), IF o.slots.kind = "key+value" THEN "entries" ELSE o.slots.kind)
       [] o.class = "setIterator" ->
            Entries(Remaining(SetData(s, o.slots.collection)), IF o.slots.kind = "key+value" THEN "twice" ELSE "elements")`;

export const UTIL_SLOT_DEFINITIONS: GeneratedDefinition[] =
  DEFINITIONS.split(/\n(?=[A-Z])/).map(getGeneratedDefinition);
