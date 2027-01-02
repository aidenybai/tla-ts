import { foldNames } from "./library";
import { defineConstructor, type Define } from "./view";

interface DefineRefinedValueOptions {
  isExact: boolean;
}

export const defineRefinedValue = (define: Define, options: DefineRefinedValueOptions) => {
  const defineText = (prefix: string, getText: (name: string) => string) =>
    define(prefix, (name) => foldNames(getText(name)));
  const constructorOf = defineConstructor(define);
  const inheritsNothing = defineText(
    "RefinedInherits",
    (name) => String.raw`RECURSIVE ${name}(_, _)
${name}(s, p) ==
  IF p = Null \/ p \in {Intrinsic(s, n) : n \in {"ObjectPrototype", "ArrayPrototype", "SetPrototype", "MapPrototype"}} THEN TRUE ELSE
  LET o == O(s, p)
      keys == OwnKeysOf(o)
      isShared(v) == v = Absent \/ (IsObject(v) /\ O(s, v).class \in {"function", "builtin", "bound"})
  IN /\ o.class # "proxy"
     /\ ${constructorOf}(s, p.id, o) # Empty
     /\ \A i \in DOMAIN keys : isShared(o.props[PropBucket(keys[i])][keys[i]].value)
     /\ ${name}(s, o.proto)`,
  );
  const hiddenPart = defineText(
    "RefinedHidden",
    (name) => String.raw`${name}(s, o) ==
  LET keys == OwnKeysOf(o)
      isField(k) == IsString(k) /\ o.props[PropBucket(k)][k].enumerable = True
      isShown(k) ==
        CASE o.class = "array" -> IsArrayIndex(k) \/ k = SV("length")
          [] o.class \in {"set", "map"} -> FALSE
          [] OTHER -> isField(k)
      hidden == SelectSeq(keys, LAMBDA k : ~isShown(k))
  IN CASE o.class \in {"function", "builtin", "bound"} -> "a function"
       [] o.class = "arguments" \/ "argumentsData" \in DOMAIN o.slots -> "an arguments object"
       [] o.class = "date" -> "a Date"
       [] o.class = "regexp" -> "a RegExp"
       [] o.class = "error" -> "an Error"
       [] o.class = "promise" -> "a Promise"
       [] o.class = "proxy" -> "a Proxy"
       [] o.class \in {"number", "string", "boolean", "bigint", "symbol"} -> "a " \o o.class \o " object"
       [] o.class \notin {"ordinary", "array", "set", "map"} \/ (o.class = "ordinary" /\ "none" \notin DOMAIN o.slots) -> "a built-in object of the class " \o o.class
       [] \E i \in DOMAIN o.privs : o.privs[i].kind = "field" -> "an object with a private field"
       [] hidden # <<>> ->
            IF IsSymbol(hidden[1]) THEN "an object with a symbol as a key"
            ELSE IF isField(hidden[1]) THEN "a collection with a property of its own"
            ELSE "an object with a property that isn't enumerable"
       [] ~${inheritsNothing}(s, o.proto) -> "an object that inherits a value"
       [] OTHER -> ""`,
  );
  const node = defineText("RefinedNode", (name) => {
    const getForm = (exact: string, shown: string) =>
      JSON.stringify(options.isExact ? exact : shown);
    return String.raw`RECURSIVE ${name}(_, _)
${name}(s, v) ==
  LET leaf(kind, form, value) == [kind |-> <<kind>>, shown |-> <<form, value>>, parts |-> <<>>, keys |-> <<>>]
      branch(kind, form, parts, keys) ==
        [kind |-> kind, shown |-> <<form, [k \in DOMAIN parts |-> parts[k].shown]>>, parts |-> parts, keys |-> keys]
      whole(n) == <<"integer", n>>
  IN CASE v = Absent -> leaf("a hole", ${getForm("hole", "undefined")}, "")
       [] v.type \in {"undefined", "null"} -> leaf(v.type, v.type, "")
       [] v.type = "boolean" -> leaf("a boolean", "boolean", v.value)
       [] v.type = "string" -> leaf("a string", "text", UnitsToString(v.value))
       [] v.type = "number" ->
            IF v.value = NegZero THEN leaf("-0", ${getForm("negative zero", "integer")}, 0)
            ELSE IF NumIsIntegral(v.value) /\ NumFitsInt(v.value) THEN leaf("a number", "integer", NumToInt(v.value))
            ELSE leaf("a number", ${getForm("number", "text")}, UnitsToString(NumToString(v.value)))
       [] OTHER ->
            LET o == O(s, v)
                data(k) == IF HasProp(o, k) THEN o.props[PropBucket(k)][k].value ELSE Absent
                constructor == IF o.proto = Null THEN Empty ELSE ${constructorOf}(s, o.proto.id, O(s, o.proto))
                class(text) ==
                  IF o.proto = Null THEN <<text \o " with no prototype">>
                  ELSE IF o.proto \in {Intrinsic(s, n) : n \in {"ObjectPrototype", "ArrayPrototype", "SetPrototype", "MapPrototype"}} THEN <<text>>
                  ELSE LET f == O(s, constructor)
                           title == IF HasProp(f, SV("name")) THEN f.props[NamedBucket][SV("name")].value ELSE Absent
                       IN <<text \o " of the class" \o (IF title # Absent /\ IsString(title) THEN " " \o UnitsToString(title.value) ELSE ""),
                            f.class, IF "sourceText" \in DOMAIN f.slots THEN f.slots.sourceText ELSE f.slots.id>>
            IN CASE o.class = "array" ->
                      LET key(i) == Str(NumToString(NumFromInt(i - 1)))
                      IN branch(class("an array"), ${getForm("array", "function")},
                                [k \in {whole(i) : i \in 1..NumToInt(data(SV("length")).value)} |-> ${name}(s, data(key(k[2])))], <<>>)
                 [] o.class = "set" ->
                      LET elements == SelectSeq(o.slots.setData, LAMBDA e : e # Empty)
                          nodes == [i \in DOMAIN elements |-> ${name}(s, elements[i])]
                          parts == [k \in {nodes[i].shown : i \in DOMAIN nodes} |-> nodes[CHOOSE i \in DOMAIN nodes : nodes[i].shown = k]]
                      IN [kind |-> class("a Set"), shown |-> <<"set", DOMAIN parts>>, parts |-> parts, keys |-> <<>>]
                 [] o.class = "map" ->
                      LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                          nodes == [i \in DOMAIN entries |-> ${name}(s, entries[i].key)]
                          at == [k \in {nodes[i].shown : i \in DOMAIN nodes} |-> CHOOSE i \in DOMAIN nodes : nodes[i].shown = k]
                      IN branch(class("a Map"), ${getForm("map", "function")},
                                [k \in DOMAIN at |-> ${name}(s, entries[at[k]].value)], [k \in DOMAIN at |-> nodes[at[k]]])
                 [] OTHER ->
                      LET keys == OwnKeysOf(o)
                          names == {IF IsArrayIndex(keys[i]) THEN whole(NumToInt(StrToNum(keys[i].value))) ELSE <<"text", UnitsToString(keys[i].value)>> : i \in DOMAIN keys}
                          key(k) == IF k[1] = "integer" THEN Str(NumToString(NumFromInt(k[2]))) ELSE Str(StringUnits(k[2]))
                      IN branch(class("an object"), ${getForm("object", "function")}, [k \in names |-> ${name}(s, data(key(k)))], <<>>)`;
  });
  const isWhole = defineText(
    "RefinedWhole",
    (name) => String.raw`RECURSIVE ${name}(_, _, _, _)
${name}(s, v, place, depth) ==
  IF depth > 64 THEN Assert(FALSE, "tla-ts can't show an object that holds itself") ELSE
  CASE v = Absent -> Assert(FALSE, "tla-ts can't show an accessor")
    [] IsRandomValue(v) -> RandomShowStop(<<v>>)
    [] IsClock(v) -> ClockStop
    [] v.type \in {"undefined", "null", "boolean", "string", "number"} -> TRUE
    [] v.type # "object" -> Assert(FALSE, "tla-ts can't show a symbol or a BigInt yet")
    [] OTHER ->
         LET o == O(s, v)
             hidden == ${hiddenPart}(s, o)
             keys == OwnKeysOf(o)
             all(values) == \A i \in DOMAIN values : ${name}(s, values[i], place, depth + 1)
             isApart(values) == Cardinality({${node}(s, values[i]).shown : i \in DOMAIN values}) = Len(values)
             apart(values, text) ==
               all(values) /\ (isApart(values) \/ Assert(FALSE, "tla-ts can't show " \o place \o ": it holds a " \o text \o " that have one TLA+ value"))
         IN IF hidden # "" THEN Assert(FALSE, "tla-ts can't show " \o place \o ": it holds " \o hidden \o ", and its TLA+ value would leave out a part of it")
            ELSE CASE o.class = "set" -> apart(SelectSeq(o.slots.setData, LAMBDA e : e # Empty), "Set with elements")
                   [] o.class = "map" ->
                        LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                        IN apart([i \in DOMAIN entries |-> entries[i].key], "Map with keys") /\ all([i \in DOMAIN entries |-> entries[i].value])
                   [] OTHER -> all([i \in DOMAIN keys |-> o.props[PropBucket(keys[i])][keys[i]].value])`,
  );
  const kinds = define(
    "RefinedKinds",
    (name) => `${name}(s, v, place) == KindsOf(s, v, ${isWhole}(s, v, place, 0))`,
  );
  const field = define(
    "RefinedField",
    (name) => String.raw`${name}(s, v, units) ==
  LET o == O(s, v)
      k == Str(units)
  IN IF o.class = "map" THEN o.slots.mapData[CHOOSE i \in DOMAIN o.slots.mapData : o.slots.mapData[i] # Empty /\ o.slots.mapData[i].key = k].value
     ELSE o.props[PropBucket(k)][k].value`,
  );
  return { kinds, node, field };
};

export const defineAbstractValues = (define: Define, place: string) => {
  const refined = defineRefinedValue(define, { isExact: true });
  const binding = define(
    "RefinedBinding",
    (name) => String.raw`${name}(s, units) ==
  LET v == BindingValue(s, units)
      value == IF IsAbrupt(v) THEN Undefined ELSE Val(v)
  IN IF {${refined.kinds}(v.s, value, UnitsToString(units) \o ${JSON.stringify(place)})} = {} THEN Empty ELSE ${refined.node}(v.s, value).shown`,
  );
  const view = define(
    "RefinedView",
    (name) => String.raw`${name}(s, v, depth) ==
  LET shown == Shown(s, v, depth)
      o == O(s, v)
      keys == IF ~IsObject(v) THEN <<>>
              ELSE IF o.class = "map" THEN LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty) IN [i \in DOMAIN entries |-> entries[i].key]
              ELSE IF o.class = "ordinary" THEN OwnKeysOf(o) ELSE <<>>
  IN IF keys # <<>> /\ \A i \in DOMAIN keys : IsString(keys[i]) /\ ~IsArrayIndex(keys[i])
     THEN [f \in DOMAIN shown |->
             LET value == ${refined.field}(s, v, StringUnits(f))
             IN IF {${refined.kinds}(s, value, f \o ${JSON.stringify(place)})} = {} THEN Empty ELSE ${refined.node}(s, value).shown]
     ELSE shown`,
  );
  return { binding, view };
};

export const defineRefinedSwap = (define: Define) =>
  define(
    "RefinedSwap",
    (name) => String.raw`RECURSIVE ${name}(_, _)
${name}(a, b) ==
  IF a = b THEN <<>>
  ELSE IF a.shown = b.shown /\ a.kind # b.kind THEN <<a.kind[1], b.kind[1]>>
  ELSE LET inside(f, g) == {${name}(f[k], g[k]) : k \in DOMAIN f \cap DOMAIN g}
           swaps == (inside(a.parts, b.parts) \cup inside(a.keys, b.keys)) \ {<<>>}
       IN IF swaps = {} THEN <<>> ELSE CHOOSE pair \in swaps : TRUE`,
  );
