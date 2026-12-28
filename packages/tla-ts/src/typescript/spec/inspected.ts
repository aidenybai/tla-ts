import { foldNames } from "./library";

export const INSPECTED_TEXT =
  foldNames(String.raw`ShortEscapes == (8 :> "b") @@ (9 :> "t") @@ (10 :> "n") @@ (12 :> "f") @@ (13 :> "r") @@ (39 :> "'") @@ (92 :> "\\")
EscapedUnits == 0..31 \cup 127..159 \cup {39, 92}
RECURSIVE EscapedText(_, _)
EscapedText(units, escaped) ==
  IF units = <<>> THEN "" ELSE
  LET unit == Head(units)
      hex(length) == UnitsText([i \in 1..length |-> HexDigit((unit \div (16 ^ (length - i))) % 16)])
  IN (IF unit \in escaped THEN "\\" \o (IF unit \in DOMAIN ShortEscapes THEN ShortEscapes[unit] ELSE "x" \o hex(2))
      ELSE IF unit \in Range(CharacterUnits) THEN UnitsText(<<unit>>) ELSE "\\u" \o hex(4)) \o EscapedText(Tail(units), escaped)
QuotedText(units) ==
  LET held == Range(units)
      quote == IF 39 \notin held THEN 39
               ELSE IF 34 \notin held THEN 34
               ELSE IF 96 \notin held /\ ~(\E i \in 2..Len(units) : units[i - 1] = 36 /\ units[i] = 123) THEN 96
               ELSE 39
  IN UnitsText(<<quote>>) \o EscapedText(units, IF quote = 39 THEN EscapedUnits ELSE EscapedUnits \ {39}) \o UnitsText(<<quote>>)
InspectedKey(s, k) ==
  IF IsSymbol(k) THEN EscapedText(SymbolDescriptiveString(s, k).value, EscapedUnits)
  ELSE IF k.value = N("__proto__") THEN "['__proto__']"
  ELSE IF k.value # <<>> /\ k.value[1] \notin 48..57 /\ Range(k.value) \subseteq (48..57 \cup 65..90 \cup {95} \cup 97..122) THEN UnitsText(k.value)
  ELSE QuotedText(k.value)
RECURSIVE ListedText(_)
ListedText(parts) == Head(parts) \o (IF Len(parts) = 1 THEN "" ELSE ", " \o ListedText(Tail(parts)))
\* A value that Shown can't show, in the form that Node's util.inspect gives it, where path holds the objects around it.
RECURSIVE InspectedText(_, _, _)
InspectedText(s, v, path) ==
  CASE IsRandomValue(v) -> RandomShowStop(<<v>>)
    [] IsClock(v) -> ClockShownText(s.time, v)
    [] v.type \in {"undefined", "null"} -> v.type
    [] v.type = "boolean" -> IF v.value THEN "true" ELSE "false"
    [] v.type = "number" -> IF v.value = NegZero THEN "-0" ELSE UnitsText(NumToString(v.value))
    [] v.type = "bigint" -> UnitsText(BigIntToString(v.value, 10)) \o "n"
    [] v.type = "string" -> QuotedText(v.value)
    [] v.type = "symbol" -> EscapedText(SymbolDescriptiveString(s, v).value, {})
    [] v.type = "object" ->
         LET o == O(s, v)
             inner(value) == InspectedText(s, value, path \cup {v.id})
             data(k) == IF HasProp(o, k) THEN o.props[PropBucket(k)][k].value ELSE Undefined
             part(k) ==
               LET property == o.props[PropBucket(k)][k]
                   isGiven(accessor) == accessor # Absent /\ accessor # Undefined
               IN CASE ~IsAccessorDescriptor(property) -> inner(property.value)
                    [] isGiven(property.get) -> IF isGiven(property.set) THEN "[Getter/Setter]" ELSE "[Getter]"
                    [] OTHER -> IF isGiven(property.set) THEN "[Setter]" ELSE "undefined"
             count(n) == "(" \o UnitsText(IntUnits(n)) \o ") {"
             listed(open, parts, close) == IF parts = <<>> THEN open \o close ELSE open \o " " \o ListedText(parts) \o " " \o close
         IN CASE v.id \in path -> "[Circular]"
              [] o.class = "array" ->
                   LET length == NumToInt(data(SV("length")).value)
                       key(i) == Str(NumToString(NumFromInt(i - 1)))
                       isHeld(i) == HasProp(o, key(i))
                       starts == SelectSeq([i \in 1..length |-> i], LAMBDA i : isHeld(i) \/ i = 1 \/ isHeld(i - 1))
                       holes(i) == Cardinality({j \in i..length : \A between \in i..j : ~isHeld(between)})
                   IN listed("[", [i \in DOMAIN starts |->
                        IF isHeld(starts[i]) THEN part(key(starts[i]))
                        ELSE "<" \o UnitsText(IntUnits(holes(starts[i]))) \o " empty item" \o (IF holes(starts[i]) = 1 THEN "" ELSE "s") \o ">"], "]")
              [] o.class = "set" ->
                   LET elements == SelectSeq(o.slots.setData, LAMBDA e : e # Empty)
                   IN listed("Set" \o count(Len(elements)), [i \in DOMAIN elements |-> inner(elements[i])], "}")
              [] o.class = "map" ->
                   LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                   IN listed("Map" \o count(Len(entries)), [i \in DOMAIN entries |-> inner(entries[i].key) \o " => " \o inner(entries[i].value)], "}")
              [] o.class \in {"function", "builtin", "bound"} ->
                   LET name == data(SV("name"))
                   IN IF name = Absent \/ ~IsString(name) \/ name.value = <<>> THEN "[Function (anonymous)]" ELSE "[Function: " \o EscapedText(name.value, {}) \o "]"
              [] "randomKeys" \in DOMAIN o ->
                   Assert(FALSE, "tla-ts can't show an object with a key made from Math.random, which the host picks at random")
              [] OTHER ->
                   LET keys == SelectSeq(OwnKeysOf(o), LAMBDA k : o.props[PropBucket(k)][k].enumerable = True)
                   IN listed("{", [i \in DOMAIN keys |-> InspectedKey(s, keys[i]) \o ": " \o part(keys[i])], "}")
\* The field of a trace state that shows the variable name of the module of file, or none where the state holds no such variable.
ModuleVariable(s, file, name, label, show(_, _)) ==
  IF <<s.realmId, file>> \notin DOMAIN s.moduleIds THEN <<>> ELSE
  LET module == ModuleAt(s, s.moduleIds[<<s.realmId, file>>]) IN
  IF module.kind # "source" \/ module.env = 0 \/ name \notin DOMAIN E(s, module.env).b THEN <<>> ELSE
  LET v == GetBindingValue(s, module.env, name, TRUE) IN
  IF IsAbrupt(v) THEN <<>>
  ELSE label :> ShownOr(show(s, Val(v)), "tla-ts can't show this value")`);

export const OBSERVED_VALUE =
  foldNames(String.raw`\* The parts of a value, each under its kind, for a comparison with a value that real code recorded.
RECURSIVE ObservedPart(_, _, _)
ObservedPart(s, v, path) ==
  CASE IsRandomValue(v) \/ IsClock(v) -> <<"other">>
    [] v.type \in {"undefined", "null"} -> <<v.type>>
    [] v.type = "boolean" -> <<"boolean", v.value>>
    [] v.type = "number" -> <<"number", IF v.value = NegZero THEN "0" ELSE UnitsText(NumToString(v.value))>>
    [] v.type = "bigint" -> <<"bigint", UnitsText(BigIntToString(v.value, 10))>>
    [] v.type = "string" -> <<"string", v.value>>
    [] v.type = "object" ->
         LET o == O(s, v)
             inner(value) == ObservedPart(s, value, path \cup {v.id})
             part(k) ==
               LET property == o.props[PropBucket(k)][k]
               IN IF IsAccessorDescriptor(property) THEN <<"other">> ELSE inner(property.value)
         IN CASE v.id \in path \/ "randomKeys" \in DOMAIN o -> <<"other">>
              [] o.class = "array" ->
                   LET key(i) == Str(NumToString(NumFromInt(i - 1)))
                       length == NumToInt(o.props[PropBucket(SV("length"))][SV("length")].value.value)
                   IN <<"array", [i \in 1..length |-> IF HasProp(o, key(i)) THEN part(key(i)) ELSE <<"undefined">>]>>
              [] o.class = "set" ->
                   LET elements == SelectSeq(o.slots.setData, LAMBDA e : e # Empty)
                   IN <<"set", [i \in DOMAIN elements |-> inner(elements[i])]>>
              [] o.class = "map" ->
                   LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                   IN <<"map", [i \in DOMAIN entries |-> <<inner(entries[i].key), inner(entries[i].value)>>]>>
              [] o.class = "ordinary" ->
                   LET keys == SelectSeq(OwnKeysOf(o), LAMBDA k : IsString(k) /\ o.props[PropBucket(k)][k].enumerable = True)
                   IN <<"object", [i \in DOMAIN keys |-> <<keys[i].value, part(keys[i])>>]>>
              [] OTHER -> <<"other">>
    [] OTHER -> <<"other">>
ObservedValue(s, v) == ObservedPart(s, v, {})
ObservedBinding(s, name) == LET v == BindingValue(s, name) IN IF IsAbrupt(v) THEN <<"other">> ELSE ObservedValue(v.s, Val(v))`);
