\* Legacy platform objects (Web IDL §3.9), whose indexed and named properties come from what they
\* represent. The build writes WebExotics, which holds what each such interface supports, and the
\* dispatchers to an interface's operators: X_count(s, this) and X_at(s, this, i), whose i counts from
\* zero, for its items, X_names(s, this) and X_named(s, this, name) for its named properties, and
\* X_setAt, X_setNamed and X_deleteNamed. X_at and the last four return results.
WebExoticOf(s, v) == WebExotics[O(s, v).slots.iface]
\* Whether a key is the index of an item, whose number is then an integer of TLA+'s.
WebHasItem(s, v, k) == LET index == StrToNum(k.value) IN index.k = "int" /\ index.i < WebItemCount(s, v)
WebIsOnChain(s, p, k) == IF p = Null THEN FALSE ELSE HasProp(O(s, p), k) \/ WebIsOnChain(s, O(s, p).proto, k)
\* The named property visibility algorithm, for a key that is a string.
WebIsVisible(s, v, k) ==
  /\ ~HasProp(O(s, v), k)
  /\ k.value \in Range(WebItemNames(s, v))
  /\ WebExoticOf(s, v).isOverriding \/ ~WebIsOnChain(s, O(s, v).proto, k)
WebExoticGetOwn(s, v, k, isNamedIgnored) ==
  LET kind == WebExoticOf(s, v)
      isIndex == kind.isIndexed /\ IsArrayIndex(k)
  IN IF isIndex /\ WebHasItem(s, v, k)
     THEN LET item == WebItemAt(s, v, StrToNum(k.value).i) IN IF IsAbrupt(item) THEN item ELSE Ok(item.s, DataDesc(Val(item), kind.itemType # Absent, TRUE, TRUE))
     ELSE IF kind.isNamed /\ ~isIndex /\ ~isNamedIgnored /\ IsString(k) /\ WebIsVisible(s, v, k)
     THEN LET item == WebItemNamed(s, v, k.value) IN IF IsAbrupt(item) THEN item ELSE Ok(item.s, DataDesc(Val(item), kind.nameType # Absent, ~kind.isHidden, TRUE))
     ELSE Ok(s, OrdinaryGetOwnProperty(O(s, v), k))
WebExoticSetAt(s, v, k, value) ==
  LET r == WebConvert(s, value, WebExoticOf(s, v).itemType) IN IF IsAbrupt(r) THEN r ELSE
  LET index == StrToNum(k.value)
      set == IF index.k # "int" THEN WebStopWhere("an item at an index of 2^31 or more") ELSE WebSetItemAt(r.s, v, index.i, Val(r))
  IN IF IsAbrupt(set) THEN set ELSE Ok(set.s, True)
WebExoticSetNamed(s, v, k, value) ==
  LET r == WebConvert(s, value, WebExoticOf(s, v).nameType) IN IF IsAbrupt(r) THEN r ELSE
  LET set == WebSetItemNamed(r.s, v, k.value, Val(r)) IN IF IsAbrupt(set) THEN set ELSE Ok(set.s, True)
WebExoticDefine(s, v, k, d) ==
  LET kind == WebExoticOf(s, v) IN
  CASE kind.isIndexed /\ IsArrayIndex(k) ->
         IF ~IsDataDescriptor(d) \/ kind.itemType = Absent THEN Ok(s, False) ELSE WebExoticSetAt(s, v, k, d.value)
    [] kind.isNamed /\ IsString(k) /\ (kind.isOverriding \/ ~HasProp(O(s, v), k)) /\ (kind.nameType # Absent \/ k.value \in Range(WebItemNames(s, v))) ->
         IF ~IsDataDescriptor(d) \/ kind.nameType = Absent THEN Ok(s, False) ELSE WebExoticSetNamed(s, v, k, d.value)
    [] OTHER -> OrdinaryDefineOwnProperty(s, v, k, d)
WebExoticSet(s, v, k, value, receiver) ==
  LET kind == WebExoticOf(s, v) IN
  IF v = receiver /\ kind.itemType # Absent /\ IsArrayIndex(k) THEN WebExoticSetAt(s, v, k, value)
  ELSE IF v = receiver /\ kind.nameType # Absent /\ IsString(k) THEN WebExoticSetNamed(s, v, k, value)
  ELSE LET own == WebExoticGetOwn(s, v, k, TRUE) IN IF IsAbrupt(own) THEN own ELSE OrdinarySetWithOwnDescriptor(own.s, v, k, value, receiver, Val(own))
WebExoticDelete(s, v, k) ==
  LET kind == WebExoticOf(s, v)
      own == OrdinaryGetOwnProperty(O(s, v), k)
  IN CASE kind.isIndexed /\ IsArrayIndex(k) -> Ok(s, Bool(~WebHasItem(s, v, k)))
       [] kind.isNamed /\ IsString(k) /\ WebIsVisible(s, v, k) ->
            IF ~kind.isDeleted THEN Ok(s, False)
            ELSE LET r == WebDeleteItemNamed(s, v, k.value) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, True)
       [] own = Absent -> Ok(s, True)
       [] own.configurable = False -> Ok(s, False)
       [] OTHER -> Ok(SetO(s, v, DropProp(O(s, v), k)), True)
WebExoticKeys(s, v) ==
  LET kind == WebExoticOf(s, v)
      names == IF kind.isNamed THEN WebItemNames(s, v) ELSE <<>>
      visible == SelectSeq([i \in DOMAIN names |-> Str(names[i])], LAMBDA k : WebIsVisible(s, v, k))
  IN Ok(s, (IF kind.isIndexed THEN [i \in 1..WebItemCount(s, v) |-> Index(NumFromInt(i - 1))] ELSE <<>>) \o visible \o OwnKeysOf(O(s, v)))
\* The named properties object of a Window (§3.7.4).
WebWindowGetOwn(s, v, k) == WebInPage(s, O(s, v).slots.page, LAMBDA t : WebWindowOwn(t, v, k))
WebWindowOwn(s, v, k) ==
  LET global == Intrinsic(s, "GlobalObject")
      found == IF ~IsString(k) \/ HasProp(O(s, global), k) \/ WebIsOnChain(s, O(s, global).proto, k) THEN <<>> ELSE WebWindowNamed(s, k.value)
      made == IF Len(found) = 1 THEN Ok(s, found[1]) ELSE WebCollection(s, "HTMLCollection", WebPage(s).document, [kind |-> "window", name |-> k.value])
  IN IF found = <<>> THEN Ok(s, OrdinaryGetOwnProperty(O(s, v), k)) ELSE Ok(made.s, DataDesc(Val(made), TRUE, FALSE, TRUE))
\* OrdinarySetPrototypeOf, but for the objects whose prototype never changes.
WebExoticSetProto(s, v, proto) ==
  LET now == GetPrototypeOf(s, v)
      isFixed == IF "isWindowProperties" \in DOMAIN O(s, v).slots THEN TRUE ELSE O(s, v).slots.iface \in {"Window", "Location"}
  IN IF SameValue(proto, Val(now)) THEN Ok(s, True) ELSE IF isFixed \/ ~O(s, v).ext THEN Ok(s, False)
     ELSE IF PrototypeChainHas(s, proto, v) THEN Ok(s, False) ELSE Ok(SetO(s, v, [O(s, v) EXCEPT !.proto = proto]), True)
WebExoticBuiltin(s, f, m, this, args, nt) ==
  CASE "wasm" \in DOMAIN O(s, this).slots -> WasmExotic(s, m)
    [] m = "setProto" -> WebExoticSetProto(s, this, args[1])
    [] "isWindowProperties" \in DOMAIN O(s, this).slots ->
         CASE m = "getOwn" -> WebWindowGetOwn(s, this, args[1])
           [] m = "keys" -> Ok(s, OwnKeysOf(O(s, this)))
           [] m = "proto" -> Ok(s, O(s, this).proto)
           [] m = "set" ->
                LET own == WebWindowGetOwn(s, this, args[1]) IN OrdinarySetWithOwnDescriptor(own.s, this, args[1], args[2], args[3], Val(own))
           [] OTHER -> Ok(s, False)
    [] m = "unreadable" -> IF O(s, this).slots.iface \notin {"Window", "Location"} THEN Ok(s, Undefined) ELSE NavUnreadable(s, this)
    [] m = "proto" /\ O(s, this).slots.iface \notin {"Window", "Location"} -> Ok(s, O(s, this).proto)
    [] O(s, this).slots.iface \in {"Window", "Location"} -> NavForeign(s, m, this, args)
    [] m = "call" -> AllCalled(s, this, args)
    [] m = "getOwn" -> WebExoticGetOwn(s, this, args[1], FALSE)
    [] m = "define" -> WebExoticDefine(s, this, args[1], args[2])
    [] m = "set" -> WebExoticSet(s, this, args[1], args[2], args[3])
    [] m = "delete" -> WebExoticDelete(s, this, args[1])
    [] m = "keys" -> WebExoticKeys(s, this)

\* The item at an index that an operation was given, or Null.
WebItemOr(s, this, index) ==
  IF index.value.k = "int" /\ index.value.i < WebItemCount(s, this) THEN WebItemAt(s, this, index.value.i) ELSE Ok(s, Null)
\* The object that a [SameObject] attribute of this returns, which its first read makes.
WebSame(s, this, key, name, slots) ==
  LET same == O(s, this).slots
      made == WebAlloc(s, name, slots)
  IN IF key \in DOMAIN same THEN Ok(s, same[key]) ELSE Ok(WebRemember(made.s, this, key :> made.v), made.v)

\* Maplike and setlike objects (§3.7.11 and §3.7.12), whose entries an ECMAScript Map or Set holds in the slot
\* backing.
WebLikeNew(s, isMap) ==
  IF isMap THEN Alloc(s, MakeObject(Intrinsic(s, "MapPrototype"), "map", [mapData |-> <<>>])) ELSE Alloc(s, MakeObject(Intrinsic(s, "SetPrototype"), "set", [setData |-> <<>>]))
WebLikeBacking(s, this, isMap) ==
  LET made == WebLikeNew(s, isMap)
      kept == WebSlotOr(s, this, "backing", Absent)
  IN IF WebIs(s, this, "FontFaceSet") THEN FontSetBacking(s, this) ELSE IF kept # Absent THEN [s |-> s, v |-> kept] ELSE [s |-> SetSlots(made.s, this, [backing |-> made.v]), v |-> made.v]
WebLikeItems(s, this) ==
  LET kept == WebSlotOr(s, this, "backing", Absent) IN
  IF kept = Absent THEN <<>> ELSE SelectSeq(IF O(s, kept).class = "map" THEN MapData(s, kept) ELSE SetData(s, kept), LAMBDA one : one # Empty)
WebLikeEach(s, this, backing, isMap, callback, thisArg, i) ==
  LET list == IF isMap THEN MapData(s, backing) ELSE SetData(s, backing)
      r == Call(s, callback, thisArg, IF isMap THEN <<list[i].value, list[i].key, this>> ELSE <<list[i], list[i], this>>)
  IN IF i > Len(list) THEN Ok(s, Undefined) ELSE IF list[i] = Empty THEN WebLikeEach(s, this, backing, isMap, callback, thisArg, i + 1)
     ELSE IF IsAbrupt(r) THEN r ELSE WebLikeEach(r.s, this, backing, isMap, callback, thisArg, i + 1)
\* An operation on such an object, which another operation can call with converted values.
WebLikeCall(s, this, isMap, m, args) ==
  LET kept == WebLikeBacking(s, this, isMap)
      r == IF isMap THEN MapBuiltin(kept.s, Undefined, m, kept.v, args, Undefined) ELSE SetBuiltin(kept.s, Undefined, m, kept.v, args, Undefined)
      noted == IF (WebIs(s, this, "CustomStateSet") \/ WebIs(s, this, "ViewTransitionTypeSet")) /\ m \in {"add", "delete", "clear"} THEN WebUnstyled(r.s) ELSE r.s
  IN IF m \in {"set", "add"} THEN Ok(noted, this) ELSE [r EXCEPT !.s = noted]
WebLikeOperation(s, this, name, kind, m, args, keyType, valueType) ==
  LET isMap == kind = "maplike"
      kept == WebLikeBacking(s, this, isMap)
      needed == IF m = "set" THEN 2 ELSE IF m \in {"has", "get", "delete", "add", "forEach"} THEN 1 ELSE 0
      key == WebConvert(s, Arg(args, 1), keyType)
      value == WebConvert(key.s, Arg(args, 2), valueType)
      Real(v) == IF IsNumber(v) THEN CanonicalizeKeyedCollectionKey(v) ELSE v
  IN CASE ~WebIs(s, this, name) \/ Len(args) < needed -> ThrowTypeError(s)
       [] m = "forEach" -> IF IsCallable(s, args[1]) THEN WebLikeEach(kept.s, this, kept.v, isMap, args[1], Arg(args, 2), 1) ELSE ThrowTypeError(s)
       [] needed = 0 -> WebLikeCall(s, this, isMap, m, <<>>)
       [] IsAbrupt(key) -> key
       [] m = "set" -> IF IsAbrupt(value) THEN value ELSE WebLikeCall(value.s, this, isMap, m, <<Real(Val(key)), Val(value)>>)
       [] OTHER -> WebLikeCall(key.s, this, isMap, m, <<Real(Val(key))>>)
