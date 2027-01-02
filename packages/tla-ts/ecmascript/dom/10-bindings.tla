\* Web IDL's JavaScript binding (https://webidl.spec.whatwg.org/#javascript-binding). A platform
\* object has class "platform", or "exotic" for a legacy platform object, whose slots hold iface, the
\* name of its primary interface, and the state that its interface's standard gives it.
\* The build writes WebInterfaces, WebRealmMembers, WebDictionaries and WebEnums, and one built-in
\* family for each interface, from the IDL of the standards. A family converts the arguments of an
\* operation and calls the operator named after it, such as Node_appendChild(s, this, a), a getter's
\* Node_get_firstChild(s, this), or a setter's Node_set_nodeValue(s, this, v).

\* The interfaces that each interface inherits from, with itself.
WebParents ==
  LET interfaces == WebInterfaces
      names == [i \in DOMAIN interfaces |-> interfaces[i].name]
  IN [name \in Range(names) |-> interfaces[CHOOSE i \in DOMAIN names : names[i] = name].parent]
WebChain(name) == IF name = "" THEN {} ELSE {name} \cup WebChain(WebParents[name])
WebAncestors == [name \in DOMAIN WebParents |-> WebChain(name)]

WebIsPlatform(s, v) == IsObject(v) /\ "iface" \in DOMAIN O(s, v).slots
\* Whether a value implements an interface.
WebIs(s, v, name) == IsObject(v) /\ "iface" \in DOMAIN O(s, v).slots /\ name \in WebAncestors[O(s, v).slots.iface]
WebGlobalThis(s, this) == IF IsNullish(this) THEN Intrinsic(s, "GlobalObject") ELSE this

\* A new platform object of an interface, with the properties that [LegacyUnforgeable] puts on it.
WebAllocWith(s, name, proto, class, slots) ==
  LET own == O(s, Intrinsic(s, "WebOwn" \o name))
      held == IF s.realmId = 1 THEN [iface |-> name] ELSE [iface |-> name, realm |-> s.realmId]
  IN Alloc(s, [MakeObject(proto, class, held @@ slots) EXCEPT !.props = own.props, !.keys = own.keys])
\* The page whose realm made an object.
WebHomeOf(s, v) == LET slots == O(s, v).slots IN IF "realm" \in DOMAIN slots THEN slots.realm ELSE 1
WebClass(name) == IF name \in DOMAIN WebExotics THEN "exotic" ELSE "platform"
WebAlloc(s, name, slots) == WebAllocWith(s, name, Intrinsic(s, "Web" \o name \o "Prototype"), WebClass(name), slots)

WebStop(id) == Assert(FALSE, "tla-ts can't run the browser's " \o id[1] \o "." \o id[2] \o " yet")
WebText(units) == IF units = <<>> THEN "" ELSE (CHOOSE c \in DOMAIN CharacterUnits : CharacterUnits[c] = Head(units)) \o WebText(Tail(units))
WebStopWhere(what) == Assert(FALSE, "tla-ts can't run " \o what \o " yet")

\* Web IDL's DOMException names table (§2.8.1), with the legacy code of each.
WebExceptionCodes ==
  [IndexSizeError |-> 1, HierarchyRequestError |-> 3, WrongDocumentError |-> 4, InvalidCharacterError |-> 5,
   NoModificationAllowedError |-> 7, NotFoundError |-> 8, NotSupportedError |-> 9, InUseAttributeError |-> 10,
   InvalidStateError |-> 11, SyntaxError |-> 12, InvalidModificationError |-> 13, NamespaceError |-> 14,
   InvalidAccessError |-> 15, TypeMismatchError |-> 17, SecurityError |-> 18, NetworkError |-> 19, AbortError |-> 20,
   URLMismatchError |-> 21, QuotaExceededError |-> 22, TimeoutError |-> 23, InvalidNodeTypeError |-> 24, DataCloneError |-> 25]
WebExceptionNames ==
  [IndexSizeError |-> N("IndexSizeError"), HierarchyRequestError |-> N("HierarchyRequestError"),
   WrongDocumentError |-> N("WrongDocumentError"), InvalidCharacterError |-> N("InvalidCharacterError"),
   NoModificationAllowedError |-> N("NoModificationAllowedError"), NotFoundError |-> N("NotFoundError"),
   NotSupportedError |-> N("NotSupportedError"), InUseAttributeError |-> N("InUseAttributeError"),
   InvalidStateError |-> N("InvalidStateError"), SyntaxError |-> N("SyntaxError"),
   InvalidModificationError |-> N("InvalidModificationError"), NamespaceError |-> N("NamespaceError"),
   InvalidAccessError |-> N("InvalidAccessError"), TypeMismatchError |-> N("TypeMismatchError"),
   SecurityError |-> N("SecurityError"), NetworkError |-> N("NetworkError"), AbortError |-> N("AbortError"),
   URLMismatchError |-> N("URLMismatchError"), TimeoutError |-> N("TimeoutError"),
   InvalidNodeTypeError |-> N("InvalidNodeTypeError"), DataCloneError |-> N("DataCloneError"),
   NotAllowedError |-> N("NotAllowedError"), NotReadableError |-> N("NotReadableError"),
   EncodingError |-> N("EncodingError"), OperationError |-> N("OperationError"),
   ConstraintError |-> N("ConstraintError"), DataError |-> N("DataError"),
   UnknownError |-> N("UnknownError"), VersionError |-> N("VersionError"),
   ReadOnlyError |-> N("ReadOnlyError"), TransactionInactiveError |-> N("TransactionInactiveError"),
   OptOutError |-> N("OptOutError"), QuotaExceededError |-> N("QuotaExceededError")]
\* A new DOMException of a name, and one thrown.
WebException(s, name, message) ==
  WebAlloc(s, "DOMException", [name |-> WebExceptionNames[name], message |-> message, trace |-> WebTraceAt(s, <<>>)])
\* The host's record of the calls that made an exception, which an error's stack tells.
WebTraceAt(s, pos) == Absent
WebThrow(s, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN ThrowValue(e.s, e.v)

DOMException_new(s, this, a) ==
  Ok(SetSlots(s, this, [message |-> a[1].value, name |-> a[2].value, trace |-> WebTraceAt(s, <<>>)]), this)
DOMException_get_name(s, this) == Ok(s, Str(Slots(s, this).name))
DOMException_get_message(s, this) == Ok(s, Str(Slots(s, this).message))
DOMException_get_code(s, this) ==
  LET known == {name \in DOMAIN WebExceptionCodes : WebExceptionNames[name] = Slots(s, this).name}
  IN Ok(s, IntV(IF known = {} THEN 0 ELSE WebExceptionCodes[CHOOSE name \in known : TRUE]))

\* Type conversion (§3.2). A JavaScript value converts to itself, but a sequence to a TLA+ sequence of
\* converted values, a record to a sequence of <<key, value>> pairs, and a dictionary to a function
\* from the names of the members it has.
WebConvert(s, v, t) ==
  CASE t.k = "any" -> Ok(s, v)
    [] t.k = "undefined" -> Ok(s, Undefined)
    [] t.k = "boolean" -> Ok(s, ToBoolean(v))
    [] t.k = "integer" -> WebConvertInteger(s, v, t)
    [] t.k = "float" -> WebConvertFloat(s, v, t)
    [] t.k = "DOMString" -> IF t.isNullEmpty /\ v = Null THEN Ok(s, EmptyStr) ELSE ToStr(s, v)
    [] t.k = "USVString" ->
         LET r == ToStr(s, v) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Str(WebScalars(Val(r).value)))
    [] t.k = "ByteString" ->
         LET r == ToStr(s, v) IN
         IF IsAbrupt(r) THEN r ELSE IF \E i \in DOMAIN Val(r).value : Val(r).value[i] > 255 THEN ThrowTypeError(r.s) ELSE r
    [] t.k = "interface" /\ t.name = "SVGPathSegment" -> IF ~IsObject(v) THEN ThrowTypeError(s) ELSE WebConvertDictionary(s, v, PathSegmentFields, 1, <<>>)
    [] t.k = "interface" -> IF WebIs(s, v, t.name) THEN Ok(s, v) ELSE ThrowTypeError(s)
    \* TLC can't compare Null with a sequence, so a missing one is Absent.
    [] t.k = "nullable" ->
         IF t.t.k = "callback" /\ t.t.isObjectAllowed THEN Ok(s, IF IsObject(v) THEN v ELSE Null)
         ELSE IF IsNullish(v) /\ ~(v = Undefined /\ t.t.k = "union" /\ WebUnionHas(t.t, {"undefined"})) THEN Ok(s, IF t.t.k \in {"sequence", "FrozenArray"} THEN Absent ELSE Null)
         ELSE WebConvert(s, v, t.t)
    [] t.k = "callback" -> IF IsCallable(s, v) \/ (t.isObjectAllowed /\ IsObject(v)) THEN Ok(s, v) ELSE ThrowTypeError(s)
    [] t.k \in {"callbackInterface", "object"} -> IF IsObject(v) THEN Ok(s, v) ELSE ThrowTypeError(s)
    [] t.k = "enum" ->
         LET r == ToStr(s, v) IN
         IF IsAbrupt(r) THEN r ELSE IF Val(r).value \in WebEnums[t.name] THEN r ELSE ThrowTypeError(r.s)
    [] t.k = "dictionary" ->
         IF ~IsNullish(v) /\ ~IsObject(v) THEN ThrowTypeError(s) ELSE WebConvertDictionary(s, v, WebDictionaries[t.name], 1, <<>>)
    [] t.k = "union" -> WebConvertUnion(s, v, t)
    [] t.k \in {"sequence", "FrozenArray", "ObservableArray"} ->
         IF ~IsObject(v) THEN ThrowTypeError(s)
         ELSE LET method == GetMethod(s, v, SymIterator) IN
              IF IsAbrupt(method) THEN method ELSE IF Val(method) = Undefined THEN ThrowTypeError(method.s)
              ELSE WebConvertSequence(method.s, v, Val(method), t.t)
    [] t.k = "async_sequence" -> IF IsObject(v) THEN Ok(s, v) ELSE ThrowTypeError(s)
    [] t.k = "record" ->
         IF ~IsObject(v) THEN ThrowTypeError(s)
         ELSE LET keys == OwnPropertyKeys(s, v) IN IF IsAbrupt(keys) THEN keys ELSE WebConvertRecord(keys.s, v, t, Val(keys), <<>>)
    [] t.k = "Promise" -> PromiseResolve(s, Intrinsic(s, "Promise"), v)
    [] t.k = "buffer" -> WebConvertBuffer(s, v, t)
    [] t.k = "bigint" -> ToBigInt(s, v)
    [] t.k = "symbol" -> IF IsSymbol(v) THEN Ok(s, v) ELSE ThrowTypeError(s)

\* A string's scalar values, as code units (Infra §4.6).
WebScalars(units) == IF \A i \in DOMAIN units : units[i] < 55296 \/ units[i] > 57343 THEN units ELSE ToWellFormed(units, 0, <<>>)

WebIsBufferType(s, v, name) ==
  IsObject(v) /\
  CASE name = "ArrayBuffer" -> O(s, v).class = "arrayBuffer" /\ ~O(s, v).slots.shared
    [] name = "SharedArrayBuffer" -> O(s, v).class = "arrayBuffer" /\ O(s, v).slots.shared
    [] name = "DataView" -> O(s, v).class = "dataView"
    [] OTHER -> O(s, v).class = "typedArray" /\ O(s, v).slots.name = name
\* Buffers and views (§3.2.26): a type names what it allows of a view on shared memory and of memory that can be resized.
WebConvertBuffer(s, v, t) ==
  LET buffer == IF O(s, v).class = "arrayBuffer" THEN v ELSE O(s, v).slots.buffer
      isView == buffer # v
  IN IF ~WebIsBufferType(s, v, t.name) THEN ThrowTypeError(s)
     ELSE IF (isView /\ ~t.canShare /\ IsSharedArrayBuffer(s, buffer)) \/ (~t.canResize /\ ~IsFixedLengthArrayBuffer(s, buffer)) THEN ThrowTypeError(s)
     ELSE Ok(s, v)

\* ConvertToInt (§3.2.4.9).
WebConvertInteger(s, v, t) ==
  LET n == ToNumber(s, v) IN IF IsAbrupt(n) THEN n ELSE
  LET x == Val(n).value
      top == NumSub(NumExp(NumFromInt(2), NumFromInt(IF t.bits = 64 THEN 53 ELSE IF t.signed THEN t.bits - 1 ELSE t.bits)), NumFromInt(1))
      bottom == IF ~t.signed THEN PosZero ELSE IF t.bits = 64 THEN NumNeg(top) ELSE NumNeg(NumAdd(top, NumFromInt(1)))
  IN CASE t.mode = "enforce" ->
            IF ~NumIsFinite(x) THEN ThrowTypeError(n.s) ELSE
            LET i == NumToIntegerOrInfinity(x) IN
            IF NumLess(i, bottom) \/ NumLess(top, i) THEN ThrowTypeError(n.s) ELSE Ok(n.s, Num(i))
       [] t.mode = "clamp" /\ ~NumIsNaN(x) ->
            Ok(n.s, Num(IF NumLess(x, bottom) THEN bottom ELSE IF NumLess(top, x) THEN top ELSE WebRoundEven(x)))
       [] x.k = "int" /\ t.bits = 32 /\ (t.signed \/ x.i >= 0) -> n
       [] ~NumIsFinite(x) -> Ok(n.s, IntV(0))
       [] t.bits = 32 /\ t.signed -> Ok(n.s, IntV(NumToInt32(x)))
       [] t.bits = 32 -> Ok(n.s, Num(NumToUint32(x)))
       [] t.bits = 16 -> Ok(n.s, IntV(IF t.signed THEN NumToInt16(x) ELSE NumToUint16(x)))
       [] t.bits = 8 -> Ok(n.s, IntV(IF t.signed THEN NumToInt8(x) ELSE NumToUint8(x)))
       [] OTHER ->
            LET i == NumToIntegerOrInfinity(x) IN
            IF ~NumLess(i, bottom) /\ ~NumLess(top, i) THEN Ok(n.s, Num(i))
            ELSE LET wrapped == BigIntAsN(n.s, IF t.signed THEN "asIntN" ELSE "asUintN", NumFromInt(64), IntegralNumberToBigInt(i))
                 IN Ok(n.s, Num(StrToNum(BigIntToString(Val(wrapped).value, 10))))
\* The integer nearest x, and of two as near the even one.
WebRoundEven(x) ==
  LET floor == MathFloor(x)
      above == NumSub(x, floor)
      half == NumDiv(NumFromInt(1), NumFromInt(2))
      isUp == NumLess(half, above) \/ (NumEqual(half, above) /\ ~NumIsZero(NumRem(floor, NumFromInt(2))))
  IN NumAdd(IF isUp THEN NumAdd(floor, NumFromInt(1)) ELSE floor, PosZero)

WebConvertFloat(s, v, t) ==
  LET n == ToNumber(s, v) IN IF IsAbrupt(n) THEN n ELSE
  LET x == IF t.isSingle THEN FloatFromBits(FloatBits(Val(n).value, FloatFormat("float32")), FloatFormat("float32")) ELSE Val(n).value
  IN IF ~t.isUnrestricted /\ ~NumIsFinite(x) THEN ThrowTypeError(n.s) ELSE Ok(n.s, Num(x))

WebConvertSequence(s, v, method, t) ==
  LET it == GetIteratorFromMethod(s, v, method) IN
  IF IsAbrupt(it) THEN it ELSE WebConvertItems(it.s, Val(it), t, NoChunks)
WebConvertItems(s, it, t, acc) ==
  LET r == IteratorStepValue(s, it) IN
  IF IsAbrupt(r) THEN r
  ELSE IF Val(r).done THEN Ok(r.s, ChunkValues(acc))
  ELSE LET item == WebConvert(r.s, Val(r).value, t) IN
       IF IsAbrupt(item) THEN item ELSE WebConvertItems(item.s, Val(r).iterator, t, ChunkAppend(acc, Val(item)))

WebConvertRecord(s, v, t, keys, acc) ==
  IF keys = <<>> THEN Ok(s, acc) ELSE
  LET d == GetOwnProperty(s, v, Head(keys)) IN IF IsAbrupt(d) THEN d
  ELSE IF Val(d) = Absent \/ Val(d).enumerable # True THEN WebConvertRecord(d.s, v, t, Tail(keys), acc) ELSE
  LET key == WebConvert(d.s, Head(keys), t.key) IN IF IsAbrupt(key) THEN key ELSE
  LET read == Get(key.s, v, Head(keys)) IN IF IsAbrupt(read) THEN read ELSE
  LET value == WebConvert(read.s, Val(read), t.t) IN IF IsAbrupt(value) THEN value ELSE
  LET known == {i \in DOMAIN acc : acc[i][1] = Val(key)}
  IN WebConvertRecord(value.s, v, t, Tail(keys),
                      IF known = {} THEN Append(acc, <<Val(key), Val(value)>>)
                      ELSE [acc EXCEPT ![CHOOSE i \in known : TRUE] = <<Val(key), Val(value)>>])

WebConvertDictionary(s, v, fields, i, acc) ==
  IF i > Len(fields) THEN Ok(s, acc) ELSE
  LET field == fields[i]
      read == IF IsNullish(v) THEN Ok(s, Undefined) ELSE Get(s, v, field.key)
  IN IF IsAbrupt(read) THEN read
     ELSE IF Val(read) = Undefined THEN
       IF field.required THEN ThrowTypeError(read.s)
       ELSE IF field.default = Absent THEN WebConvertDictionary(read.s, v, fields, i + 1, acc)
       ELSE LET value == WebDefault(read.s, field) IN
            IF IsAbrupt(value) THEN value ELSE WebConvertDictionary(value.s, v, fields, i + 1, (field.name :> Val(value)) @@ acc)
     ELSE LET value == WebConvert(read.s, Val(read), field.t) IN
          IF IsAbrupt(value) THEN value ELSE WebConvertDictionary(value.s, v, fields, i + 1, (field.name :> Val(value)) @@ acc)

\* The script value of a converted value (§3.2): a dictionary becomes an object with the members that it has, in the order they convert in,
\* and a sequence an array.
WebOfDictionary(s, name, dictionary) ==
  LET Step(got, field) == LET value == WebOfValue(got.s, field.t, dictionary[field.name]) IN [s |-> value.s, list |-> Append(got.list, <<field.key, value.v>>)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], SelectSeq(WebDictionaries[name], LAMBDA field : field.name \in DOMAIN dictionary))
  IN WebRecord(made.s, made.list)
WebOfValue(s, t, v) ==
  LET Step(got, item) == LET value == WebOfValue(got.s, t.t, item) IN [s |-> value.s, list |-> Append(got.list, value.v)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], v)
      array == CreateArrayFromList(made.s, made.list)
      Entry(got, entry) == LET value == WebOfValue(got.s, t.t, entry[2]) IN [s |-> value.s, list |-> Append(got.list, <<entry[1], value.v>>)]
      entries == WebFold(Entry, [s |-> s, list |-> <<>>], v)
  IN CASE t.k = "dictionary" -> WebOfDictionary(s, t.name, v)
       [] t.k = "sequence" -> [s |-> array.s, v |-> Val(array)]
       [] t.k = "record" -> WebRecord(entries.s, entries.list)
       [] t.k = "union" -> IF "type" \notin DOMAIN v THEN WebOfValue(s, WebFirst(WebFlatten(t), {"dictionary"}), v) ELSE IF v.type = "sequence" THEN WebOfValue(s, WebFirst(WebFlatten(t), {"sequence"}), v.items) ELSE [s |-> s, v |-> v]
       [] OTHER -> [s |-> s, v |-> v]

\* A default value, where the default of a dictionary type or a record type is {} and of a sequence type is [].
WebEmptySequence == [type |-> "emptySequence"]
WebDefault(s, x) ==
  CASE x.default = WebEmptySequence \/ (x.t.k = "record" /\ x.default = Undefined) -> Ok(s, <<>>)
    [] x.t.k = "dictionary" -> WebConvert(s, Undefined, x.t)
    [] x.t.k = "union" /\ x.default = Undefined /\ WebUnionHas(x.t, {"dictionary"}) -> WebConvert(s, Undefined, x.t)
    [] OTHER -> Ok(s, x.default)

\* The types that a union's flattened member types have (§2.13.32).
WebFlatten(t) ==
  CASE t.k = "union" -> ConcatMap(t.ts, WebFlatten)
    [] t.k = "nullable" -> WebFlatten(t.t)
    [] OTHER -> <<t>>
WebUnionHas(t, kinds) == LET ts == WebFlatten(t) IN \E i \in DOMAIN ts : ts[i].k \in kinds
WebIsNullable(t) == t.k = "nullable" \/ (t.k = "union" /\ \E i \in DOMAIN t.ts : WebIsNullable(t.ts[i]))
WebFirst(ts, kinds) == LET found == {i \in DOMAIN ts : ts[i].k \in kinds} IN
  IF found = {} THEN Empty ELSE ts[CHOOSE i \in found : \A j \in found : i <= j]
WebStringKinds == {"DOMString", "USVString", "ByteString", "enum"}
WebNumericKinds == {"integer", "float"}

\* Conversion to a union type (§3.2.24).
\* A union's sequence or record has a type, as a string does, which tells them apart.
WebTagItems(type, r) == IF IsAbrupt(r) THEN r ELSE Ok(r.s, [type |-> type, items |-> Val(r)])
WebConvertUnion(s, v, t) ==
  LET ts == WebFlatten(t)
      Pick(kinds) == WebFirst(ts, kinds)
      HasKind(kinds) == Pick(kinds) # Empty
      Convert(kinds) == WebConvert(s, v, Pick(kinds))
      interfaces == {i \in DOMAIN ts : ts[i].k = "interface" /\ WebIs(s, v, ts[i].name)}
      buffers == {i \in DOMAIN ts : ts[i].k = "buffer" /\ WebIsBufferType(s, v, ts[i].name)}
  IN CASE v = Undefined /\ HasKind({"undefined"}) -> Ok(s, Undefined)
       [] IsNullish(v) /\ WebIsNullable(t) -> Ok(s, Null)
       [] IsNullish(v) /\ HasKind({"dictionary"}) -> Convert({"dictionary"})
       [] interfaces # {} -> Ok(s, v)
       [] buffers # {} -> WebConvertBuffer(s, v, ts[CHOOSE i \in buffers : TRUE])
       [] IsObject(v) /\ HasKind({"object"}) -> Ok(s, v)
       [] IsObject(v) /\ IsCallable(s, v) /\ HasKind({"callback"}) -> Ok(s, v)
       [] IsObject(v) /\ HasKind({"async_sequence", "sequence", "FrozenArray", "dictionary", "record", "callbackInterface"}) ->
            LET lists == {"sequence", "FrozenArray"}
                method == IF HasKind(lists) THEN GetMethod(s, v, SymIterator) ELSE Ok(s, Undefined)
            IN IF IsAbrupt(method) THEN method
               ELSE IF Val(method) # Undefined THEN WebTagItems("sequence", WebConvertSequence(method.s, v, Val(method), Pick(lists).t))
               ELSE IF HasKind({"record"}) THEN WebTagItems("record", WebConvert(method.s, v, Pick({"record"})))
               ELSE IF HasKind({"dictionary", "callbackInterface"})
               THEN WebConvert(method.s, v, Pick({"dictionary", "callbackInterface"}))
               ELSE WebConvertPrimitive(method.s, v, ts)
       [] OTHER -> WebConvertPrimitive(s, v, ts)
WebConvertPrimitive(s, v, ts) ==
  LET HasKind(kinds) == WebFirst(ts, kinds) # Empty
      Convert(kinds) == WebConvert(s, v, WebFirst(ts, kinds))
  IN CASE IsBoolean(v) /\ HasKind({"boolean"}) -> Ok(s, v)
       [] IsNumber(v) /\ HasKind(WebNumericKinds) -> Convert(WebNumericKinds)
       [] IsBigInt(v) /\ HasKind({"bigint"}) -> Ok(s, v)
       [] HasKind(WebStringKinds) -> Convert(WebStringKinds)
       [] HasKind(WebNumericKinds) -> Convert(WebNumericKinds)
       [] HasKind({"boolean"}) -> Convert({"boolean"})
       [] HasKind({"any"}) -> Ok(s, v)
       [] OTHER -> ThrowTypeError(s)

\* The arguments of a call for one overload, in the order the call evaluates them (§3.7.6), each
\* converted, a missing one its default or Absent, and the values of a variadic one a sequence.
WebArguments(s, specs, args, i, acc) ==
  IF i > Len(specs) THEN Ok(s, acc) ELSE
  LET spec == specs[i] IN
  IF spec.rest THEN
    LET rest == WebRestArguments(s, spec.t, Rest(args, i), <<>>) IN IF IsAbrupt(rest) THEN rest ELSE Ok(rest.s, Append(acc, Val(rest)))
  ELSE
    LET value == IF spec.opt /\ (i > Len(args) \/ args[i] = Undefined)
                 THEN IF spec.default = Absent /\ spec.t.k # "dictionary" THEN Ok(s, Absent) ELSE WebDefault(s, spec)
                 ELSE WebConvert(s, args[i], spec.t)
    IN IF IsAbrupt(value) THEN value ELSE WebArguments(value.s, specs, args, i + 1, Append(acc, Val(value)))
WebRestArguments(s, t, args, acc) ==
  IF args = <<>> THEN Ok(s, acc)
  ELSE LET value == WebConvert(s, Head(args), t) IN
       IF IsAbrupt(value) THEN value ELSE WebRestArguments(value.s, t, Tail(args), Append(acc, Val(value)))

WebRequired(specs) == Len(SelectSeq(specs, LAMBDA spec : ~spec.opt /\ ~spec.rest))
WebTakes(specs, count) ==
  count >= WebRequired(specs) /\ (count <= Len(specs) \/ (specs # <<>> /\ specs[Len(specs)].rest))
WebLongest(overloads) ==
  LET counts == {Len(overloads[i]) : i \in DOMAIN overloads} IN CHOOSE n \in counts : \A other \in counts : other <= n

\* The type of the argument at i of an overload, past its last where that is variadic.
WebTypeAt(specs, i) == IF i <= Len(specs) THEN specs[i].t ELSE specs[Len(specs)].t
\* The overload resolution algorithm (§3.6). The candidates take as many arguments as the call has, or
\* as the longest overload where it has more.
WebOverload(s, overloads, args) ==
  LET isRest == \E i \in DOMAIN overloads : overloads[i] # <<>> /\ overloads[i][Len(overloads[i])].rest
      count == IF isRest \/ Len(args) <= WebLongest(overloads) THEN Len(args) ELSE WebLongest(overloads)
      candidates == SelectSeq(overloads, LAMBDA specs : WebTakes(specs, count))
  IN IF candidates = <<>> THEN ThrowTypeError(s)
     ELSE IF Len(candidates) = 1 THEN Ok(s, candidates[1])
     ELSE WebDistinguish(s, candidates, args, 1, count)
\* The candidate whose type at the first index where the candidates differ accepts the argument.
WebDistinguish(s, candidates, args, i, count) ==
  IF i > count THEN Ok(s, candidates[1])
  ELSE IF \A j \in DOMAIN candidates : WebTypeAt(candidates[j], i) = WebTypeAt(candidates[1], i)
  THEN WebDistinguish(s, candidates, args, i + 1, count) ELSE
  LET v == args[i]
      Accepts(specs, Test(_)) == LET ts == WebFlatten(WebTypeAt(specs, i)) IN \E j \in DOMAIN ts : Test(ts[j])
      Find(Test(_)) == SelectSeq(candidates, LAMBDA specs : Accepts(specs, Test))
      optional == SelectSeq(candidates, LAMBDA specs : i <= Len(specs) /\ specs[i].opt)
      nullable == SelectSeq(candidates, LAMBDA specs : WebIsNullable(WebTypeAt(specs, i)) \/ Accepts(specs, LAMBDA t : t.k = "dictionary"))
      platform == Find(LAMBDA t : (t.k = "interface" /\ WebIs(s, v, t.name)) \/ (t.k = "buffer" /\ WebIsBufferType(s, v, t.name)) \/ t.k = "object")
      callable == IF IsCallable(s, v) THEN Find(LAMBDA t : t.k = "callback") ELSE <<>>
      lists == Find(LAMBDA t : t.k \in {"sequence", "FrozenArray"})
      records == Find(LAMBDA t : t.k \in {"dictionary", "record", "callbackInterface"})
      booleans == Find(LAMBDA t : t.k = "boolean")
      numbers == Find(LAMBDA t : t.k \in WebNumericKinds)
      strings == Find(LAMBDA t : t.k \in WebStringKinds)
      anys == Find(LAMBDA t : t.k = "any")
      plain == IF strings # <<>> THEN strings ELSE IF numbers # <<>> THEN numbers ELSE IF booleans # <<>> THEN booleans ELSE anys
      Primitive(state) == IF plain = <<>> THEN ThrowTypeError(state) ELSE Ok(state, plain[1])
  IN CASE v = Undefined /\ optional # <<>> -> Ok(s, optional[1])
       [] IsNullish(v) /\ nullable # <<>> -> Ok(s, nullable[1])
       [] IsObject(v) /\ platform # <<>> -> Ok(s, platform[1])
       [] callable # <<>> -> Ok(s, callable[1])
       [] IsObject(v) /\ lists # <<>> ->
            LET method == GetMethod(s, v, SymIterator) IN
            IF IsAbrupt(method) THEN method
            ELSE IF Val(method) # Undefined THEN Ok(method.s, lists[1])
            ELSE IF records # <<>> THEN Ok(method.s, records[1]) ELSE Primitive(method.s)
       [] IsObject(v) /\ records # <<>> -> Ok(s, records[1])
       [] IsBoolean(v) /\ booleans # <<>> -> Ok(s, booleans[1])
       [] IsNumber(v) /\ numbers # <<>> -> Ok(s, numbers[1])
       [] OTHER -> Primitive(s)

\* Steps of an operation's function (§3.7.6) up to its method steps: the receiver and the arguments.
\* A static operation has no receiver, and another's defaults to the global object.
WebOperation(s, name, isStatic, this, args, overloads) ==
  LET self == IF isStatic THEN this ELSE WebGlobalThis(s, this) IN
  IF ~isStatic /\ ~WebIs(s, self, name) THEN ThrowTypeError(s) ELSE
  LET specs == IF Len(overloads) = 1
               THEN IF Len(args) < WebRequired(overloads[1]) THEN ThrowTypeError(s) ELSE Ok(s, overloads[1])
               ELSE WebOverload(s, overloads, args)
  IN IF IsAbrupt(specs) THEN specs ELSE
     LET converted == WebArguments(specs.s, Val(specs), args, 1, <<>>) IN
     IF IsAbrupt(converted) THEN converted ELSE Ok(converted.s, [this |-> self, args |-> Val(converted)])
\* A promise-returning operation turns an exception into a rejected promise.
WebPromise(r) == IF r.c.type # "throw" THEN r ELSE WebRejected(r.s, r.c.value)
WebRejected(s, reason) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      rejected == Call(cap.s, Val(cap).reject, Undefined, <<reason>>)
  IN Ok(rejected.s, Val(cap).promise)
WebResolved(s, value) == PromiseResolve(s, Intrinsic(s, "Promise"), value)

\* A constructor's steps up to its constructor steps (§3.7.1), with the new object as this.
WebConstruct(s, f, name, args, nt, overloads) ==
  IF nt = Undefined THEN ThrowTypeError(s) ELSE
  LET r == WebOperation(s, name, TRUE, Undefined, args, overloads) IN IF IsAbrupt(r) THEN r ELSE
  LET proto == GetPrototypeFromConstructor(r.s, nt, "Web" \o name \o "Prototype") IN IF IsAbrupt(proto) THEN proto ELSE
  LET o == WebAllocWith(proto.s, name, Val(proto), WebClass(name), <<>>)
  IN Ok(o.s, [this |-> o.v, args |-> Val(r).args])

\* An attribute setter's conversion (§3.7.5), which ends the setter where the value isn't one of an
\* enumeration's.
WebConvertSetter(s, args, t) ==
  IF t.k = "enum" THEN
    LET r == ToStr(s, Arg(args, 1)) IN
    IF IsAbrupt(r) \/ Val(r).value \in WebEnums[t.name] THEN r ELSE Abrupt(r.s, Completion("return", Undefined, Empty))
  ELSE WebConvert(s, Arg(args, 1), t)
\* The setter of a [PutForwards] attribute.
WebPutForwards(s, this, name, target, args) ==
  LET q == Get(s, this, Str(name)) IN
  IF IsAbrupt(q) THEN q ELSE IF ~IsObject(Val(q)) THEN ThrowTypeError(q.s) ELSE Set(q.s, Val(q), Str(target), Arg(args, 1), FALSE)
\* The setter of a [Replaceable] attribute.
WebReplace(s, this, name, args) ==
  LET r == CreateDataPropertyOrThrow(s, this, Str(name), Arg(args, 1)) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)

\* The default toJSON steps (#js-default-tojson) of the attributes with JSON types that the interface and its parents declare.
WebDefaultToJson(s, this, keys) ==
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype")) IN WebJsonFrom(o.s, this, Val(o), keys)
WebJsonFrom(s, this, o, keys) ==
  IF keys = <<>> THEN Ok(s, o) ELSE
  LET v == Get(s, this, Head(keys)) IN IF IsAbrupt(v) THEN v ELSE WebJsonFrom(CreateDataProperty(v.s, o, Head(keys), Val(v)).s, this, o, Tail(keys))

\* Calls a callback interface's operation on a value (§3.11), which is the callback where it's a
\* function, and otherwise the object that has the operation.
WebCallInterface(s, callback, name, this, args) ==
  WebInPage(s, WebPageOfCallback(s, callback), LAMBDA t :
    IF IsCallable(t, callback) THEN Call(t, callback, this, args) ELSE
    LET f == Get(t, callback, name) IN
    IF IsAbrupt(f) THEN f ELSE IF ~IsCallable(f.s, Val(f)) THEN ThrowTypeError(f.s) ELSE Call(f.s, Val(f), callback, args))

\* The pair iterator of an iterable declaration (§3.7.10), whose pairs X_pairs gives at each step.
WebPairIteration(s, this, name, m, args) ==
  IF ~WebIs(s, this, name) THEN ThrowTypeError(s)
  ELSE IF m = "forEach" THEN
    IF ~IsCallable(s, Arg(args, 1)) THEN ThrowTypeError(s) ELSE WebForEachPair(s, this, name, Arg(args, 1), Arg(args, 2), 1)
  ELSE LET proto == WebIteratorPrototype(s, name, "")
           it == Alloc(proto.s, MakeObject(proto.v, "webIterator", [target |-> this, name |-> name, kind |-> m, index |-> 1])) IN Ok(it.s, it.v)
\* The iterator prototype object of an interface, made where a script first iterates, for which kind is
\* "" or "Async". A directory's asynchronous iterator has no steps for its return, so it lacks that method.
WebIteratorPrototype(s, name, kind) ==
  LET known == WebPage(s).iteratorPrototypes
      key == kind \o name
      family == "Web" \o kind \o "Iterator"
      tag == O(s, Intrinsic(s, "Web" \o name \o "Prototype")).props[NamedBucket][SymToStringTag].value.value
      made == Alloc(s, PutProp(MakeObject(Intrinsic(s, kind \o "IteratorPrototype"), "ordinary", [none |-> TRUE]), SymToStringTag,
                               DataDesc(Str(tag \o (IF kind = "" THEN N(" Iterator") ELSE N(" AsyncIterator"))), FALSE, FALSE, TRUE)))
      Put(state, k, f) == SetO(state, made.v, PutProp(O(state, made.v), k, DataDesc(f, TRUE, TRUE, TRUE)))
      next == BuiltinForKey(made.s, <<family, "next">>, 0, SV("next"), <<>>)
      s1 == Put(next.s, SV("next"), next.v)
      back == BuiltinForKey(s1, <<family, "return">>, 1, SV("return"), <<>>)
      s2 == IF kind = "" \/ name = "FileSystemDirectoryHandle" THEN s1 ELSE Put(back.s, SV("return"), back.v)
  IN IF key \in DOMAIN known THEN [s |-> s, v |-> known[key]]
     ELSE [s |-> SetWebPage(s2, [iteratorPrototypes |-> (key :> made.v) @@ known]), v |-> made.v]
WebForEachPair(s, this, name, callback, thisArg, i) ==
  LET pairs == WebPairs(s, this, name) IN
  IF i > Len(pairs) THEN Ok(s, Undefined) ELSE
  LET pair == WebPairMade(s, pairs[i])
      r == Call(pair.s, callback, thisArg, <<pair.v[2], pair.v[1], this>>) IN
  IF IsAbrupt(r) THEN r ELSE WebForEachPair(r.s, this, name, callback, thisArg, i + 1)
WebIteratorBuiltin(s, f, m, this, args, nt) ==
  IF ~IsObject(this) \/ O(s, this).class # "webIterator" THEN ThrowTypeError(s) ELSE
  LET slots == Slots(s, this)
      pairs == WebPairs(s, slots.target, slots.name)
      pair == IF slots.name = "StylePropertyMapReadOnly" THEN TypedPairAt(s, slots.target, slots.index) ELSE IF slots.index > Len(pairs) THEN Absent ELSE pairs[slots.index]
      s1 == SetSlots(s, this, [index |-> slots.index + 1])
      made == WebPairMade(s1, pair)
  IN CASE pair = Absent -> CreateIterResultObject(s, Undefined, TRUE)
       [] slots.kind = "keys" -> CreateIterResultObject(s1, pair[1], FALSE)
       [] slots.kind = "values" -> CreateIterResultObject(made.s, made.v[2], FALSE)
       [] OTHER -> LET entry == CreateArrayFromList(made.s, made.v) IN CreateIterResultObject(entry.s, Val(entry), FALSE)
