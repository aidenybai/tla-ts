\* The util and types bindings (node_util.cc, node_types.cc), which look into objects as no script can.
Node_util_getPromiseDetails(s, this, a) ==
  LET slots == Slots(s, a[1])
      state == CASE slots.state = "pending" -> 0 [] slots.state = "fulfilled" -> 1 [] OTHER -> 2
  IN IF ~IsPromise(s, Arg(a, 1)) THEN Ok(s, Undefined) ELSE CreateArrayFromList(s, IF state = 0 THEN <<IntV(0)>> ELSE <<IntV(state), slots.result>>)
Node_util_getProxyDetails(s, this, a) ==
  LET slots == Slots(s, a[1]) IN
  IF ~NodeIsClass(s, Arg(a, 1), {"proxy"}) THEN Ok(s, Undefined)
  ELSE IF Len(a) = 1 \/ Arg(a, 2) = True THEN CreateArrayFromList(s, <<slots.target, slots.handler>>) ELSE Ok(s, slots.target)
Node_util_getCallerLocation(s, this, a) ==
  LET sites == NodeHere(s, 2) IN
  IF Len(sites) < 2 THEN Ok(s, Undefined) ELSE CreateArrayFromList(s, <<IntV(NodeLineOf(s, sites[2].pos)), IntV(NodeColumnOf(s, sites[2].pos)), Str(NodeFileOf(s, sites[2].pos))>>)
\* The frames of the functions that called, up to a count of them.
NodeHere(s, count) ==
  LET trace == [callers |-> s.callers.next, target |-> Empty, limit |-> count, task |-> StackTask(s), realm |-> s.realmId, at |-> s.callers.site]
  IN NodeFramesOf(s, trace)
Node_util_getCallSites(s, this, a) ==
  LET sites == NodeHere(s, NodeInt(a[1]) + 1)
      Step(got, site) ==
        LET pos == IF site.kind \in {"function", "top"} THEN site.pos ELSE <<>>
            made == NodeBare(got.s, <<<<SV("functionName"), Str(IF site.kind = "top" THEN <<>> ELSE FunctionName(s, site.f))>>, <<SV("scriptId"), Str(IF pos = <<>> THEN N("0") ELSE IntUnits(PositionFile(pos)))>>,
                                     <<SV("scriptName"), Str(NodeFileOf(s, pos))>>, <<SV("lineNumber"), IntV(IF pos = <<>> THEN 0 ELSE NodeLineOf(s, pos))>>, <<SV("columnNumber"), IntV(IF pos = <<>> THEN 0 ELSE NodeColumnOf(s, pos))>>,
                                     <<SV("column"), IntV(IF pos = <<>> THEN 0 ELSE NodeColumnOf(s, pos))>>>>)
        IN [s |-> made.s, list |-> Append(got.list, Val(made))]
      made == WebFold(Step, [s |-> s, list |-> <<>>], Tail(sites))
  IN CreateArrayFromList(made.s, made.list)
Node_util_isInsideNodeModules(s, this, a) ==
  LET files == SelectSeq([i \in DOMAIN NodeHere(s, 10) |-> NodeSiteFile(s, NodeHere(s, 10)[i])], LAMBDA file : file # <<>> /\ ~FetchStarts(file, N("node:")))
  IN Ok(s, Bool(files # <<>> /\ (IF files = <<>> THEN FALSE ELSE FetchFind(files[1], N("/node_modules/"), 1) # 0)))
NodeSiteFile(s, site) == IF site.kind \in {"function", "top"} THEN NodeFileOf(s, site.pos) ELSE <<>>
\* The entries that a collection or an iterator has left, without running it.
Node_util_previewEntries(s, this, a) ==
  LET class == O(s, a[1]).class
      slots == Slots(s, a[1])
      isMap == class \in {"map", "weakMap"} \/ (class = "mapIterator" /\ (IF class = "mapIterator" THEN slots.kind = "key+value" ELSE FALSE))
      list == NodeEntriesOf(s, a[1])
      entries == CreateArrayFromList(s, list)
  IN IF ~IsObject(Arg(a, 1)) THEN Ok(s, Undefined)
     ELSE IF class \notin {"map", "set", "weakMap", "weakSet", "mapIterator", "setIterator"} THEN Ok(s, Undefined)
     ELSE IF Len(a) = 1 THEN entries ELSE CreateArrayFromList(entries.s, <<Val(entries), Bool(isMap)>>)
NodeEntriesOf(s, v) ==
  LET class == O(s, v).class
      slots == Slots(s, v)
      Pair(entry) == IF entry = Empty THEN <<>> ELSE <<entry.key, entry.value>>
      Flat(entries) == ConcatMap(entries, Pair)
      Live(list) == SelectSeq(list, LAMBDA one : one # Empty)
      Keys(entries) == [i \in DOMAIN Live(entries) |-> Live(entries)[i].key]
      Values(entries) == [i \in DOMAIN Live(entries) |-> Live(entries)[i].value]
      Both(list) == ConcatMap(list, LAMBDA one : <<one, one>>)
      Left(list) == SubSeq(list, slots.index + 1, Len(list))
      weak == IF class = "weakMap" THEN NodeListFrom(DOMAIN slots.weakMapData) ELSE NodeListFrom(slots.weakSetData)
  IN CASE class = "map" -> Flat(slots.mapData)
       [] class = "set" -> Live(slots.setData)
       [] class = "weakSet" -> weak
       [] class = "weakMap" -> ConcatMap(weak, LAMBDA key : <<key, slots.weakMapData[key]>>)
       [] slots.collection = Undefined -> <<>>
       [] class = "mapIterator" ->
            LET left == Left(MapData(s, slots.collection)) IN
            CASE slots.kind = "key" -> Keys(left) [] slots.kind = "value" -> Values(left) [] OTHER -> Flat(left)
       [] OTHER -> LET left == Live(Left(SetData(s, slots.collection))) IN IF slots.kind = "key+value" THEN Both(left) ELSE left
\* What a file descriptor is: TCP 0, TTY 1, UDP 2, FILE 3, PIPE 4, UNKNOWN 5 (uv_guess_handle).
NodeGuess(s, fd) ==
  IF NodeIsStd(s, fd) \/ NodeIsOpen(s, fd) THEN 3 ELSE IF ~NodeIsSocketFd(s, fd) THEN 5
  ELSE LET kind == NodeSocketAt(s, NodeSocketOf(s, fd)).kind IN IF kind = "tcp" THEN 0 ELSE IF kind = "udp" THEN 2 ELSE 4
Node_util_getOwnNonIndexProperties(s, this, a) ==
  LET keys == OwnPropertyKeys(s, a[1])
      isEnumerable == NodeInt(a[2]) = 2
      Step(got, key) ==
        LET desc == GetOwnProperty(got.s, a[1], key) IN
        IF IsAbrupt(got) \/ (IF IsString(key) THEN IsArrayIndex(key) ELSE FALSE) THEN got ELSE IF ~isEnumerable THEN Ok(got.s, Append(Val(got), key))
        ELSE IF IsAbrupt(desc) THEN desc ELSE Ok(desc.s, IF Val(desc) = Absent THEN Val(got) ELSE IF Val(desc).enumerable = True THEN Append(Val(got), key) ELSE Val(got))
      kept == WebFold(Step, Ok(keys.s, <<>>), Val(keys))
  IN IF IsAbrupt(keys) THEN keys ELSE IF IsAbrupt(kept) THEN kept ELSE CreateArrayFromList(kept.s, Val(kept))
Node_util_getConstructorName(s, this, a) == Ok(s, Str(ConstructorName(s, a[1])))
Node_util_guessHandleType(s, this, a) == Ok(s, IntV(NodeGuess(s, NodeInt(a[1]))))
Node_util_sleep(s, this, a) == Ok(SetWebState(s, [time |-> WebState(s).time + NodeInt(a[1])]), Undefined)
Node_util_arrayBufferViewHasBuffer(s, this, a) == Ok(s, True)
Node_util_markPromiseAsHandled(s, this, a) == Ok(SetSlots(s, a[1], [isHandled |-> TRUE]), Undefined)
Node_util_constructSharedArrayBuffer(s, this, a) == Construct(s, Intrinsic(s, "SharedArrayBuffer"), <<a[1]>>, Intrinsic(s, "SharedArrayBuffer"))
Node_util_getSharedArrayBufferGrowable(s, this, a) == Ok(s, Bool(Slots(s, a[1]).max # Empty))
\* A property that becomes the value of a library module's export at its first read. V8 shows it as a data property from the start.
Node_util_defineLazyProperties(s, this, a) ==
  LET keys == CreateListFromArrayLike(s, a[3], "all")
      isEnumerable == Len(a) < 4 \/ Arg(a, 4) = True
      Step(state, key) ==
        LET id == IF IsString(a[2]) THEN Ok(state, a[2]) ELSE Get(state, a[2], key)
            data == [id |-> Val(id).value, key |-> key, isWhole |-> ~IsString(a[2]), target |-> a[1], isEnumerable |-> isEnumerable]
            get == CreateBuiltinFunction(id.s, <<"WebNodeLazy", "get">>, 0, key.value, data)
            set == CreateBuiltinFunction(get.s, <<"WebNodeLazy", "set">>, 1, key.value, data)
        IN SetO(set.s, a[1], PutProp(O(set.s, a[1]), key, AccessorDesc(Val(get), Val(set), isEnumerable, TRUE)))
  IN IF IsAbrupt(keys) THEN keys ELSE Ok(WebFold(Step, keys.s, Val(keys)), Undefined)
WebNodeLazyBuiltin(s, f, m, this, a, nt) ==
  LET data == Slots(s, f).data
      module == Call(s, NodeState(s).loaders[2], Undefined, <<Str(data.id)>>)
      value == IF data.isWhole THEN module ELSE Get(module.s, Val(module), data.key)
      Put(state, v) == SetO(state, data.target, PutProp(O(state, data.target), data.key, DataDesc(v, TRUE, data.isEnumerable, TRUE)))
  IN IF m = "set" THEN (IF SameValue(this, data.target) THEN Ok(Put(s, a[1]), Undefined) ELSE CreateDataProperty(s, this, data.key, a[1]))
     ELSE IF IsAbrupt(module) THEN module ELSE IF IsAbrupt(value) THEN value ELSE Ok(Put(value.s, Val(value)), Val(value))
\* A .env file (node_dotenv.cc), as an object.
Node_util_parseEnv(s, this, a) == NodeRecord(s, NodeEnvPairs(a[1].value))
NodeEnvPairs(units) == NodeEnvFrom(SelectSeq(units, LAMBDA c : c # 13), 1, <<>>)
NodeEnvFrom(units, i, pairs) ==
  LET from == WebSkip(units, i, {32, 9, 10})
      rest == WebFrom(units, from)
      isExport == FetchStarts(rest, N("export "))
      start == IF isExport THEN from + 7 ELSE from
      line == WebFirstOf(units, {10}, from)
      equals == WebFirstOf(units, {61, 10}, start)
      key == WebStripSpaces(SubSeq(units, start, equals - 1))
      at == WebSkip(units, equals + 1, {32, 9})
      quote == IF at > Len(units) THEN 0 ELSE units[at]
      close == IF quote \in {34, 39, 96} THEN WebFirstOf(units, {quote}, at + 1) ELSE Len(units) + 1
      end == WebFirstOf(units, {10}, at)
      hash == WebFirstOf(units, {35, 10}, at)
      quoted == SubSeq(units, at + 1, close - 1)
      Put(value) == Append(SelectSeq(pairs, LAMBDA pair : pair[1] # Str(key)), <<Str(key), Str(value)>>)
  IN IF from > Len(units) THEN pairs
     ELSE IF units[from] = 35 \/ equals > Len(units) \/ (IF equals > Len(units) THEN TRUE ELSE units[equals] = 10) \/ key = <<>> THEN NodeEnvFrom(units, line + 1, pairs)
     ELSE IF close <= Len(units) THEN NodeEnvFrom(units, WebFirstOf(units, {10}, close) + 1, Put(IF quote = 34 THEN NodeEnvLines(quoted) ELSE quoted))
     ELSE NodeEnvFrom(units, end + 1, Put(WebStripSpaces(SubSeq(units, at, hash - 1))))
NodeEnvLines(units) ==
  LET at == FetchFind(units, <<92, 110>>, 1) IN IF at = 0 THEN units ELSE SubSeq(units, 1, at - 1) \o <<10>> \o NodeEnvLines(WebFrom(units, at + 2))

NodeIsClass(s, v, classes) == IF IsObject(v) THEN O(s, v).class \in classes ELSE FALSE
NodeIs(s, a, classes) == Ok(s, Bool(NodeIsClass(s, Arg(a, 1), classes)))
NodeIsKind(s, a, kinds) == Ok(s, Bool(IF NodeIsClass(s, Arg(a, 1), {"function"}) THEN Slots(s, a[1]).kind \in kinds ELSE FALSE))
NodeIsBuffer(s, a, isShared) == Ok(s, Bool(IF NodeIsClass(s, Arg(a, 1), {"arrayBuffer"}) THEN Slots(s, a[1]).shared = isShared ELSE FALSE))
Node_types_isArgumentsObject(s, this, a) == NodeIs(s, a, {"arguments"})
Node_types_isArrayBuffer(s, this, a) == NodeIsBuffer(s, a, FALSE)
Node_types_isSharedArrayBuffer(s, this, a) == NodeIsBuffer(s, a, TRUE)
Node_types_isAnyArrayBuffer(s, this, a) == NodeIs(s, a, {"arrayBuffer"})
Node_types_isAsyncFunction(s, this, a) == NodeIsKind(s, a, {"async", "asyncGenerator"})
Node_types_isGeneratorFunction(s, this, a) == NodeIsKind(s, a, {"generator", "asyncGenerator"})
Node_types_isGeneratorObject(s, this, a) == NodeIs(s, a, {"generator", "asyncGenerator"})
Node_types_isBigIntObject(s, this, a) == NodeIs(s, a, {"bigint"})
Node_types_isBooleanObject(s, this, a) == NodeIs(s, a, {"boolean"})
Node_types_isNumberObject(s, this, a) == NodeIs(s, a, {"number"})
Node_types_isStringObject(s, this, a) == NodeIs(s, a, {"string"})
Node_types_isSymbolObject(s, this, a) == NodeIs(s, a, {"symbol"})
Node_types_isBoxedPrimitive(s, this, a) == NodeIs(s, a, {"bigint", "boolean", "number", "string", "symbol"})
Node_types_isDate(s, this, a) == NodeIs(s, a, {"date"})
Node_types_isExternal(s, this, a) == Ok(s, Bool(IF IsObject(Arg(a, 1)) THEN "isExternal" \in DOMAIN O(s, a[1]).slots ELSE FALSE))
Node_types_isMap(s, this, a) == NodeIs(s, a, {"map"})
Node_types_isMapIterator(s, this, a) == NodeIs(s, a, {"mapIterator"})
Node_types_isModuleNamespaceObject(s, this, a) == NodeIs(s, a, {"namespace"})
Node_types_isNativeError(s, this, a) == NodeIs(s, a, {"error"})
Node_types_isPromise(s, this, a) == NodeIs(s, a, {"promise"})
Node_types_isProxy(s, this, a) == NodeIs(s, a, {"proxy"})
Node_types_isRegExp(s, this, a) == NodeIs(s, a, {"regexp"})
Node_types_isSet(s, this, a) == NodeIs(s, a, {"set"})
Node_types_isSetIterator(s, this, a) == NodeIs(s, a, {"setIterator"})
Node_types_isWeakMap(s, this, a) == NodeIs(s, a, {"weakMap"})
Node_types_isWeakSet(s, this, a) == NodeIs(s, a, {"weakSet"})
Node_util_isArrayBuffer(s, this, a) == NodeIsBuffer(s, a, FALSE)
Node_util_isArrayBufferView(s, this, a) == NodeIs(s, a, {"typedArray", "dataView"})
Node_util_isAsyncFunction(s, this, a) == NodeIsKind(s, a, {"async", "asyncGenerator"})
Node_util_isDataView(s, this, a) == NodeIs(s, a, {"dataView"})
Node_util_isDate(s, this, a) == NodeIs(s, a, {"date"})
Node_util_isExternal(s, this, a) == Node_types_isExternal(s, this, a)
Node_util_isMap(s, this, a) == NodeIs(s, a, {"map"})
Node_util_isMapIterator(s, this, a) == NodeIs(s, a, {"mapIterator"})
Node_util_isNativeError(s, this, a) == NodeIs(s, a, {"error"})
Node_util_isPromise(s, this, a) == NodeIs(s, a, {"promise"})
Node_util_isRegExp(s, this, a) == NodeIs(s, a, {"regexp"})
Node_util_isSet(s, this, a) == NodeIs(s, a, {"set"})
Node_util_isSetIterator(s, this, a) == NodeIs(s, a, {"setIterator"})
Node_util_isTypedArray(s, this, a) == NodeIs(s, a, {"typedArray"})
Node_util_isUint8Array(s, this, a) == Ok(s, Bool(IF NodeIsClass(s, Arg(a, 1), {"typedArray"}) THEN Slots(s, a[1]).name = "Uint8Array" ELSE FALSE))
Node_util_isAnyArrayBuffer(s, this, a) == NodeIs(s, a, {"arrayBuffer"})
NodeListFrom(set) == SetToSeqFrom(set, <<>>)
