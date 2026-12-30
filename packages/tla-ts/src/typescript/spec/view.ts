import { foldNames } from "./library";

export type Define = (prefix: string, getText: (name: string) => string) => string;

export const defineConstructor = (define: Define) =>
  define("ViewConstructor", (name) =>
    foldNames(String.raw`${name}(s, id, o) ==
  IF ~HasProp(o, SV("constructor")) THEN Empty ELSE
  LET v == o.props[NamedBucket][SV("constructor")].value IN
  IF v = Absent \/ ~IsObject(v) THEN Empty ELSE
  LET f == O(s, v) IN
  IF f.class \in {"function", "builtin"} /\ HasProp(f, SV("prototype")) /\ f.props[NamedBucket][SV("prototype")].value = Obj(id) THEN v ELSE Empty`),
  );

export const defineViewValue = (define: Define, isSymmetric: boolean) => {
  const defineText = (prefix: string, getText: (name: string) => string) =>
    define(prefix, (name) => foldNames(getText(name)));
  const realm = define(
    "ViewRealm",
    (name) =>
      `${name} == [objects |-> InitialState.objs.size, environments |-> InitialState.envs.size, tag |-> ""]`,
  );
  const shows = define(
    "ViewShows",
    (name) => String.raw`${name}(v) ==
  CASE v = Absent \/ v = Empty -> TRUE
    [] IsRandomValue(v) -> RandomShowStop(<<v>>)
    [] IsClock(v) -> ClockStop [] IsTaskNumber(v) -> TaskStop
    [] OTHER -> TRUE`,
  );
  const descriptorValues = define(
    "ViewDescriptors",
    (name) => String.raw`${name}(o, keys) ==
  ConcatMap(keys, LAMBDA k : LET d == o.props[PropBucket(k)][k] IN <<d.value, d.get, d.set>>)`,
  );
  const constructorOf = defineConstructor(define);
  const isClass = define(
    "ViewIsClass",
    (name) => String.raw`${name}(o) ==
  \/ o.class = "function" /\ o.slots.classCtor
  \/ o.class = "builtin" /\ o.slots.id = <<"Class", "default">>`,
  );
  const code = define(
    "ViewCode",
    (name) =>
      String.raw`${name}(o) == IF "sourceText" \in DOMAIN o.slots THEN o.slots.sourceText ELSE o.slots.id`,
  );
  const scopes = define(
    "ViewScopes",
    (name) => String.raw`${name}(o) == IF o.class = "function" THEN <<o.slots.env>> ELSE <<>>`,
  );
  const functionNode = define(
    "ViewFunction",
    (name) => String.raw`${name}(s, o) ==
  [node |-> "function",
   code |-> <<${code}(o), IF o.class = "function" THEN o.slots.priv ELSE Empty>>,
   keys |-> <<OwnKeysOf(o), [i \in DOMAIN o.privs |-> o.privs[i].key]>>,
   values |-> <<o.proto, IF o.class = "function" /\ o.slots.home # Undefined THEN O(s, o.slots.home).proto ELSE Undefined>>
              \o ${descriptorValues}(o, OwnKeysOf(o)) \o ConcatMap(o.privs, LAMBDA e : <<e.value, e.get, e.set>>),
   scopes |-> ${scopes}(o)]`,
  );
  const prototypeNode = defineText(
    "ViewPrototype",
    (name) => String.raw`${name}(s, o, constructor) ==
  LET f == O(s, constructor)
      keys == SelectSeq(OwnKeysOf(o), LAMBDA k : k # SV("constructor"))
      parts == ${descriptorValues}(o, keys)
      isMethod(v) ==
        IF v = Absent \/ ~IsObject(v) \/ v.id <= ${realm}.objects THEN FALSE
        ELSE LET m == O(s, v) IN m.class = "function" /\ Len(m.keys) <= 2 /\ m.privs = <<>>
      fields == IF ${isClass}(f) THEN f.slots.fields ELSE <<>>
      initializers == ConcatMap(fields, LAMBDA e : IF e.init = Empty THEN <<>> ELSE <<O(s, e.init)>>)
      codes == <<f>> \o ConcatMap(parts, LAMBDA v : IF isMethod(v) THEN <<O(s, v)>> ELSE <<>>) \o initializers
  IN [node |-> "prototype",
      code |-> [i \in DOMAIN codes |-> ${code}(codes[i])],
      keys |-> <<keys, [i \in DOMAIN fields |-> fields[i].key]>>,
      values |-> <<o.proto>> \o [i \in DOMAIN parts |-> IF isMethod(parts[i]) THEN Empty ELSE parts[i]],
      scopes |-> ConcatMap(codes, ${scopes})]`,
  );
  const objectNode = define(
    "ViewObject",
    (name) => String.raw`${name}(o) ==
  IF "randomKeys" \in DOMAIN o
  THEN Assert(FALSE, "tla-ts can't show an object with a key made from Math.random, which the host picks at random")
  ELSE [node |-> "object", object |-> o]`,
  );
  const nodeOf = defineText(
    "ViewNode",
    (name) => String.raw`${name}(s, n) ==
  IF n < 0 THEN [node |-> "scope", scope |-> E(s, -n)] ELSE
  LET o == HeapGet(s.objs, n)
      constructor == ${constructorOf}(s, n, o)
  IN CASE constructor # Empty -> ${prototypeNode}(s, o, constructor)
       [] ${isClass}(o) ->
            [node |-> "class", code |-> <<${code}(o)>>, keys |-> <<>>,
             values |-> <<o.props[NamedBucket][SV("prototype")].value>>, scopes |-> ${scopes}(o)]
       [] o.class = "function" -> ${functionNode}(s, o)
       [] OTHER -> ${objectNode}(o)`,
  );
  const weakKeys = define(
    "ViewWeakKeys",
    (name) => String.raw`${name}(o) ==
  LET keys == IF o.class = "weakMap" THEN DOMAIN o.slots.weakMapData ELSE o.slots.weakSetData
      ids == SortInts({k.id : k \in keys})
  IN [i \in DOMAIN ids |-> Obj(ids[i])]`,
  );
  const nodeRefs = define(
    "ViewNodeRefs",
    (name) => String.raw`${name}(node) ==
  LET r == ${realm} IN
  CASE node.node = "scope" -> EnvironmentRefs(node.scope, r)
    [] node.node = "object" ->
         LET o == node.object IN
         ObjectRefs(o, r)
         \o (CASE o.class = "weakMap" -> ConcatMap(${weakKeys}(o), LAMBDA k : ObjectRef(k, r) \o MaybeRef(o.slots.weakMapData[k], r))
               [] o.class = "weakSet" -> ValueRefs(${weakKeys}(o), r)
               [] o.class = "weakRef" -> MaybeRef(o.slots.weakRefTarget, r)
               [] OTHER -> <<>>)
    [] OTHER -> ValueRefs(node.values, r) \o ConcatMap(node.scopes, LAMBDA e : EnvironmentRef(e, r))`,
  );
  const showsObject = define(
    "ViewShowsObject",
    (name) => String.raw`${name}(s, o) ==
  /\ \A b \in DOMAIN o.props : \A k \in DOMAIN o.props[b] : ${shows}(o.props[b][k].value)
  /\ \A i \in DOMAIN o.privs : ${shows}(o.privs[i].value)
  /\ CASE o.class \in {"number", "date"} -> ${shows}(o.slots.data)
       [] o.class \in PlainClasses \cup ViewClasses \cup IntlClasses \cup {"weakSet", "weakRef", "proxy"} -> TRUE
       [] o.class = "bound" -> ${shows}(o.slots.this) /\ \A i \in DOMAIN o.slots.args : ${shows}(o.slots.args[i])
       [] o.class = "map" -> \A i \in DOMAIN o.slots.mapData :
            LET e == o.slots.mapData[i] IN e = Empty \/ (${shows}(e.key) /\ ${shows}(e.value))
       [] o.class = "set" -> \A i \in DOMAIN o.slots.setData : ${shows}(o.slots.setData[i])
       [] o.class = "weakMap" -> \A k \in DOMAIN o.slots.weakMapData : ${shows}(o.slots.weakMapData[k])
       [] o.class = "promise" -> ${shows}(o.slots.result)
       [] o.class = "cell" /\ "value" \in DOMAIN o.slots -> ${shows}(o.slots.value)
       [] o.class = "builtin" /\ o.slots.data = Empty -> TRUE
       [] OTHER ->
            /\ (ObjectRefs(o, TagRealm(s, "clock")) = <<>> \/ ClockStop) /\ (ObjectRefs(o, TagRealm(s, "task")) = <<>> \/ TaskStop)
            /\ \/ "randoms" \notin DOMAIN O(s, Intrinsic(s, "Math")).slots
               \/ Assert(FALSE, "tla-ts can't show a suspended function in a TLA.view of a model that calls Math.random")`,
  );
  const showsNode = define(
    "ViewShowsNode",
    (name) => String.raw`${name}(s, node) ==
  CASE node.node = "scope" ->
         /\ "b" \in DOMAIN node.scope => \A x \in DOMAIN node.scope.b : ${shows}(node.scope.b[x].value)
         /\ "this" \in DOMAIN node.scope => ${shows}(node.scope.this)
    [] node.node = "object" -> ${showsObject}(s, node.object)
    [] OTHER -> \A i \in DOMAIN node.values : ${shows}(node.values[i])`,
  );
  const walk = define(
    "ViewWalk",
    (name) => String.raw`RECURSIVE ${name}(_, _, _, _)
${name}(s, queue, nodes, number) ==
  IF queue = <<>> THEN [nodes |-> nodes, number |-> number]
  ELSE IF Head(queue) \in DOMAIN number THEN ${name}(s, Tail(queue), nodes, number)
  ELSE LET node == ${nodeOf}(s, Head(queue)) IN
       ${name}(s, Tail(queue) \o ${nodeRefs}(node), Append(nodes, node), (Head(queue) :> ${realm}.objects + Len(nodes) + 1) @@ number)`,
  );
  const renamed = define(
    "ViewRenamed",
    (name) => String.raw`${name}(node, number) ==
  LET r == ${realm} IN
  CASE node.node = "scope" -> RenameEnvironmentRecord(node.scope, number, r)
    [] node.node = "object" -> RenameObject(node.object, number, r)
    [] OTHER -> [node EXCEPT !.values = RenameValues(@, number, r), !.scopes = [i \in DOMAIN @ |-> RenameEnvironment(@[i], number, r)]]`,
  );
  const graph = define(
    "ViewGraph",
    (name) => String.raw`${name}(s, root) ==
  LET modules == {i \in DOMAIN s.modules : s.modules[i].env # 0}
      moduleOf(n) == CHOOSE i \in modules : s.modules[i].env = -n
      reached == ${walk}(s, ${nodeRefs}(root), <<root>>, [n \in {-s.modules[i].env : i \in modules} |-> -moduleOf(n)])
  IN IF \A i \in DOMAIN reached.nodes : ${showsNode}(s, reached.nodes[i])
     THEN [i \in DOMAIN reached.nodes |-> ${renamed}(reached.nodes[i], reached.number)]
     ELSE <<>>`,
  );
  const hidden = defineText(
    "ViewHidden",
    (name) => String.raw`${name}(s, o, isShown(_)) ==
  LET keys == SelectSeq(OwnKeysOf(o), LAMBDA k : ~isShown(k))
      isListed == o.class \in {"array", "set", "map", "date"}
      prototypes == [ordinary |-> "ObjectPrototype", array |-> "ArrayPrototype", set |-> "SetPrototype", map |-> "MapPrototype", date |-> "DatePrototype"]
      kept ==
        [o EXCEPT !.ext = TRUE, !.keys = SelectSeq(@, LAMBDA k : ~isShown(k)),
                  !.props = [b \in {PropBucket(keys[i]) : i \in DOMAIN keys} |-> [k \in {x \in DOMAIN @[b] : ~isShown(x)} |-> @[b][k]]],
                  !.class = IF isListed THEN "ordinary" ELSE @, !.slots = IF isListed THEN [none |-> TRUE] ELSE @]
  IN CASE ${isClass}(o) \/ o.class = "function" -> <<${graph}(s, ${functionNode}(s, o))>>
       [] /\ keys = <<>> /\ o.privs = <<>>
          /\ o.class \in DOMAIN prototypes /\ o.proto = Intrinsic(s, prototypes[o.class])
          /\ isListed \/ o.slots = [none |-> TRUE] -> <<>>
       [] OTHER -> <<${graph}(s, ${objectNode}(kept))>>`,
  );
  return defineText(
    "ViewValue",
    (name) => String.raw`RECURSIVE ${name}(_, _, _)
${name}(s, v, depth) ==
  IF depth > 64 THEN Assert(FALSE, "tla-ts can't show an object that holds itself") ELSE
  LET text(units) == ${isSymmetric ? "LET sym == SymmetricOf(units) IN IF sym # Empty THEN sym ELSE units" : "units"}
      part(w) == ${name}(s, w, depth + 1)
  IN CASE IsRandomValue(v) -> RandomShowStop(<<v>>)
    [] IsClock(v) -> ClockStop [] IsTaskNumber(v) -> TaskStop
    [] v.type \in {"undefined", "null"} -> <<v.type>>
    [] v.type = "string" -> <<"string", text(v.value)>>
    [] v.type \in {"boolean", "number", "bigint"} -> <<v.type, v.value>>
    [] v.type = "object" ->
         LET o == O(s, v)
             data(k) == o.props[PropBucket(k)][k].value
             shown(k) == IF data(k) = Absent THEN Assert(FALSE, "tla-ts can't show an accessor") ELSE part(data(k))
             bag(values) ==
               LET kept == Range(values) IN
               IF Cardinality(kept) = Len(values) THEN <<kept>>
               ELSE <<kept, [x \in kept |-> Cardinality({i \in DOMAIN values : values[i] = x})]>>
             isField(k) == IsString(k) /\ o.props[PropBucket(k)][k].enumerable = True
             fields ==
               LET keys == SelectSeq(OwnKeysOf(o), isField)
               IN {<<text(keys[i].value), shown(keys[i])>> : i \in DOMAIN keys}
             isNone(k) == FALSE
             isElement(k) == IsArrayIndex(k) \/ k = SV("length")
         IN CASE o.class = "array" ->
                   LET key(i) == Str(NumToString(NumFromInt(i - 1)))
                   IN <<"array", [i \in 1..NumToInt(data(SV("length")).value) |-> IF HasProp(o, key(i)) THEN shown(key(i)) ELSE <<"hole">>]>>
                      \o ${hidden}(s, o, isElement)
              [] o.class = "set" ->
                   LET elements == SelectSeq(o.slots.setData, LAMBDA e : e # Empty)
                   IN <<"set", bag([i \in DOMAIN elements |-> part(elements[i])])>> \o ${hidden}(s, o, isNone)
              [] o.class = "map" ->
                   LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                   IN <<"map", bag([i \in DOMAIN entries |-> <<part(entries[i].key), part(entries[i].value)>>])>> \o ${hidden}(s, o, isNone)
              [] o.class \in {"function", "builtin", "bound"} -> <<"function">> \o ${hidden}(s, o, isNone)
              [] "randomKeys" \in DOMAIN o ->
                   Assert(FALSE, "tla-ts can't show an object with a key made from Math.random, which the host picks at random")
              [] o.class = "date" -> <<"date", part(o.slots.data), fields>> \o ${hidden}(s, o, isField)
              [] o.class = "namespace" ->
                   <<"namespace", {<<o.slots.exports[i], part(Val(Get(s, v, Str(o.slots.exports[i]))))>> : i \in DOMAIN o.slots.exports}>>
                   \o ${hidden}(s, o, isField)
              [] OTHER -> <<o.class, fields>> \o ${hidden}(s, o, isField)
    [] OTHER -> Assert(FALSE, "tla-ts can't show a symbol yet")`,
  );
};
