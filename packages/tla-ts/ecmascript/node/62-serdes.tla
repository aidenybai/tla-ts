\* The serdes binding: Node's delegate (node_serdes.cc) over V8's serializer (value-serializer.cc), in version 15 of its format.
\* A serializer's slots have the octets so far in pieces, their number, the ids of the objects it wrote and the buffers it transfers.
Node_serdes_Serializer_new(s, nt, a) ==
  OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [pieces |-> NoChunks, size |-> 0, written |-> <<>>, transfers |-> <<>>, isHostViews |-> FALSE])
SerPut(s, this, bytes) == LET slots == Slots(s, this) IN Ok(SetSlots(s, this, [pieces |-> ChunkAppend(slots.pieces, bytes), size |-> slots.size + Len(bytes)]), True)
SerVarint(n) == IF n < 128 THEN <<n>> ELSE <<128 + (n % 128)>> \o SerVarint(n \div 128)
SerVarintOf(big) == IF BNFits(big) THEN SerVarint(BNToInt(big)) ELSE <<128 + BNToInt(BNLowBits(big, 7))>> \o SerVarintOf(BNShiftRight(big, 7))
SerZigZag(n) == SerVarintOf(BNAdd(BNShiftLeft(BNFromInt(IF n < 0 THEN 0 - (n + 1) ELSE n), 1), IF n < 0 THEN <<1>> ELSE <<>>))
SerDouble(v) == NumericToRawBytes("float64", v, TRUE)
SerUint(v) == BytesBigNat(NumericToRawBytes("uint32", v, TRUE))
SerIsSmall(s, v) == Val(ToInt32(s, v)) = v
SerBig(b) == LET count == 8 * ((BNBitLength(b.mag) + 63) \div 64) IN SerVarint(2 * count + (IF b.neg THEN 1 ELSE 0)) \o BigNatBytes(b.mag, count)
SerText(units, size) ==
  LET count == SerVarint(2 * Len(units)) IN
  IF \A i \in DOMAIN units : units[i] < 256 THEN <<34>> \o SerVarint(Len(units)) \o units
  ELSE (IF (size + 1 + Len(count)) % 2 = 1 THEN <<0>> ELSE <<>>) \o <<99>> \o count \o FoldLeftSeq([i \in DOMAIN units |-> <<units[i] % 256, units[i] \div 256>>])
SerWriteText(s, this, units) == SerPut(s, this, SerText(units, Slots(s, this).size))
\* ThrowDataCloneError, whose error comes from the serializer's own _getDataCloneError.
SerRefuse(s, this, message) ==
  LET plain == NodePlainError(s, "Error", message)
      maker == Get(s, this, SV("_getDataCloneError"))
      made == Call(maker.s, Val(maker), this, <<Str(message)>>)
  IN IF "ipc" \in DOMAIN Slots(s, this) THEN ThrowValue(plain.s, plain.v) ELSE IF IsAbrupt(maker) THEN maker ELSE IF IsAbrupt(made) THEN made ELSE ThrowValue(made.s, Val(made))
SerRefuseValue(s, this, v) == LET text == Node_errors_noSideEffectsToString(s, this, <<v>>) IN SerRefuse(text.s, this, Val(text).value \o N(" could not be cloned."))
SerThen(r, Next(_)) == IF IsAbrupt(r) THEN r ELSE Next(r.s)
SerIsHost(slots) == DOMAIN slots \cap {"provider", "keyHandle", "cryptoHandle", "certificate", "isHosted"} # {}
SerWrite(s, this, v) ==
  LET slots == Slots(s, this) IN
  CASE v = Undefined -> SerPut(s, this, <<95>>)
    [] v = Null -> SerPut(s, this, <<48>>)
    [] IsBoolean(v) -> SerPut(s, this, IF v = True THEN <<84>> ELSE <<70>>)
    [] IsNumber(v) -> SerPut(s, this, IF SerIsSmall(s, v) THEN <<73>> \o SerZigZag(NumToInt(v.value)) ELSE <<78>> \o SerDouble(v))
    [] IsBigInt(v) -> SerPut(s, this, <<90>> \o SerBig(v.value))
    [] IsString(v) -> SerWriteText(s, this, v.value)
    [] IsSymbol(v) -> SerRefuseValue(s, this, v)
    [] OTHER ->
         IF O(s, v).class \in {"typedArray", "dataView"} /\ ~slots.isHostViews /\ v \notin Range(slots.written)
         THEN SerThen(SerWriteObject(s, this, O(s, v).slots.buffer), LAMBDA t : SerWriteObject(t, this, v)) ELSE SerWriteObject(s, this, v)
SerWriteObject(s0, this, v) ==
  LET written == Slots(s0, this).written
      o == O(s0, v)
      s == SetSlots(s0, this, [written |-> Append(written, v)])
      isView == o.class \in {"typedArray", "dataView"}
      own == EnumerableOwnProperties(s, v, "key")
      Pairs(state, close) == SerWriteOwn(state, this, v, Val(own), 0, close)
  IN IF v \in Range(written) THEN SerPut(s0, this, <<94>> \o SerVarint((CHOOSE i \in DOMAIN written : written[i] = v) - 1))
     ELSE IF IsCallable(s, v) THEN SerRefuseValue(s, this, v)
     ELSE CASE SerIsHost(o.slots) \/ (isView /\ Slots(s, this).isHostViews) -> SerWriteHost(s, this, v)
            [] o.class \in {"ordinary", "immutableProto"} -> IF IsAbrupt(own) THEN own ELSE SerThen(SerPut(own.s, this, <<111>>), LAMBDA t : Pairs(t, <<123>>))
            [] o.class = "array" -> SerWriteArray(s, this, v)
            [] o.class = "date" -> SerPut(s, this, <<68>> \o SerDouble(o.slots.data))
            [] o.class = "boolean" -> SerPut(s, this, IF o.slots.data = True THEN <<121>> ELSE <<120>>)
            [] o.class = "number" -> SerPut(s, this, <<110>> \o SerDouble(o.slots.data))
            [] o.class = "bigint" -> SerPut(s, this, <<122>> \o SerBig(o.slots.data.value))
            [] o.class = "string" -> SerThen(SerPut(s, this, <<115>>), LAMBDA t : SerWriteText(t, this, o.slots.data))
            [] o.class = "regexp" ->
                 LET flags == WebFold(LAMBDA sum, i : sum + (IF SerFlags[i] \in Range(o.slots.flags) THEN 2 ^ (i - 1) ELSE 0), 0, [i \in DOMAIN SerFlags |-> i])
                 IN SerThen(SerPut(s, this, <<82>>), LAMBDA t : SerThen(SerWriteText(t, this, o.slots.source), LAMBDA u : SerPut(u, this, SerVarint(flags))))
            [] o.class = "map" ->
                 LET pairs == SelectSeq(MapData(s, v), LAMBDA entry : entry # Empty) IN
                 SerThen(SerPut(s, this, <<59>>), LAMBDA t : SerWriteEach(t, this, FoldLeftSeq([i \in DOMAIN pairs |-> <<pairs[i].key, pairs[i].value>>]), <<58>> \o SerVarint(2 * Len(pairs))))
            [] o.class = "set" ->
                 LET items == SelectSeq(o.slots.setData, LAMBDA item : item # Empty) IN
                 SerThen(SerPut(s, this, <<39>>), LAMBDA t : SerWriteEach(t, this, items, <<44>> \o SerVarint(Len(items))))
            [] o.class = "arrayBuffer" -> SerWriteBuffer(s, this, v, o.slots)
            [] isView -> SerWriteView(s, this, v, o)
            [] o.class = "error" -> SerWriteError(s, this, v)
            [] OTHER -> SerRefuseValue(s, this, v)
\* The flags of a regular expression by their bits: g, i, m, y, u, s, l, d and v.
SerFlags == N("gimyusldv")
SerWriteEach(s, this, values, close) ==
  IF values = <<>> THEN SerPut(s, this, close) ELSE SerThen(SerWrite(s, this, Head(values)), LAMBDA t : SerWriteEach(t, this, Tail(values), close))
SerKey(key) == IF IsArrayIndex(key) THEN Num(StrToNum(key.value)) ELSE key
SerWriteOwn(s, this, v, keys, count, close) ==
  IF keys = <<>> THEN SerPut(s, this, <<close[1]>> \o SerVarint(count) \o Tail(close)) ELSE
  LET own == GetOwnProperty(s, v, Head(keys))
      value == Get(own.s, v, Head(keys))
  IN IF IsAbrupt(own) THEN own ELSE IF Val(own) = Absent THEN SerWriteOwn(own.s, this, v, Tail(keys), count, close)
     ELSE IF IsAbrupt(value) THEN value
     ELSE SerThen(SerWrite(value.s, this, SerKey(Head(keys))), LAMBDA t : SerThen(SerWrite(t, this, Val(value)), LAMBDA u : SerWriteOwn(u, this, v, Tail(keys), count + 1, close)))
\* An array without holes is dense. One of numbers that aren't all small integers has them all as doubles.
SerWriteArray(s, this, v) ==
  LET size == NumToInt(OrdinaryGetOwnProperty(O(s, v), SV("length")).value.value)
      items == [i \in 1..size |-> OrdinaryGetOwnProperty(O(s, v), Index(NumFromInt(i - 1)))]
      isPlain == \A i \in 1..size : items[i] # Absent /\ (IF items[i] = Absent THEN FALSE ELSE items[i].value # Absent /\ items[i].enumerable = True)
      isDouble == isPlain /\ \A i \in 1..size : IsNumber(items[i].value)
      isSmall == isDouble /\ \A i \in 1..size : SerIsSmall(s, items[i].value)
      close(tag) == <<tag>> \o SerVarint(size)
  IN IF ~isPlain
     THEN LET keys == EnumerableOwnProperties(s, v, "key") IN
          IF IsAbrupt(keys) THEN keys ELSE SerThen(SerPut(keys.s, this, <<97>> \o SerVarint(size)), LAMBDA t : SerWriteOwn(t, this, v, Val(keys), 0, close(64)))
     ELSE SerThen(SerPut(s, this, <<65>> \o SerVarint(size) \o (IF isDouble /\ ~isSmall THEN FoldLeftSeq([i \in 1..size |-> <<78>> \o SerDouble(items[i].value)]) ELSE <<>>)),
                  LAMBDA t : SerThen(IF isDouble /\ ~isSmall THEN Ok(t, True) ELSE SerWriteItems(t, this, v, 0, size),
                                     LAMBDA u : LET keys == EnumerableOwnProperties(u, v, "key") IN
                                                IF IsAbrupt(keys) THEN keys ELSE SerWriteOwn(keys.s, this, v, SelectSeq(Val(keys), LAMBDA key : ~IsArrayIndex(key)), 0, close(36))))
SerWriteItems(s, this, v, i, size) ==
  LET own == GetOwnProperty(s, v, Index(NumFromInt(i)))
      value == Get(own.s, v, Index(NumFromInt(i)))
  IN IF i = size THEN Ok(s, True) ELSE IF IsAbrupt(own) THEN own ELSE IF IsAbrupt(value) THEN value
     ELSE SerThen(IF Val(own) = Absent THEN SerPut(own.s, this, <<45>>) ELSE SerWrite(value.s, this, Val(value)), LAMBDA t : SerWriteItems(t, this, v, i + 1, size))
SerWriteBuffer(s, this, v, slots) ==
  LET transfers == SelectSeq(Slots(s, this).transfers, LAMBDA pair : pair[1] = v)
      size == slots.data.size
      bytes == BlockBytes(slots.data, 0, size)
      getter == Get(s, this, SV("_getSharedArrayBufferId"))
      id == Call(getter.s, Val(getter), this, <<v>>)
      number == ToNumber(id.s, Val(id))
  IN CASE slots.shared ->
            IF IsAbrupt(getter) THEN getter
            ELSE IF ~IsCallable(getter.s, Val(getter)) THEN LET made == NodePlainError(getter.s, "Error", N("#<SharedArrayBuffer> could not be cloned.")) IN ThrowValue(made.s, made.v)
            ELSE IF IsAbrupt(id) THEN id ELSE IF IsAbrupt(number) THEN number ELSE SerPut(number.s, this, <<117>> \o SerVarintOf(SerUint(Val(number))))
       [] transfers # <<>> -> SerPut(s, this, <<116>> \o SerVarintOf(transfers[1][2]))
       [] slots.detached -> SerRefuse(s, this, N("An ArrayBuffer is detached and could not be cloned."))
       [] slots.max # Empty -> SerPut(s, this, <<126>> \o SerVarint(size) \o SerVarint(NumToInt(slots.max)) \o bytes)
       [] OTHER -> SerPut(s, this, <<IF slots.immutable THEN 67 ELSE 66>> \o SerVarint(size) \o bytes)
SerViewTags ==
  [Int8Array |-> 98, Uint8Array |-> 66, Uint8ClampedArray |-> 67, Int16Array |-> 119, Uint16Array |-> 87, Int32Array |-> 100, Uint32Array |-> 68, Float16Array |-> 104,
   Float32Array |-> 102, Float64Array |-> 70, BigInt64Array |-> 113, BigUint64Array |-> 81, DataView |-> 63]
SerWriteView(s, this, v, o) ==
  LET view == StreamViewOf(s, v)
      isOut == IF o.class = "typedArray" THEN IsTypedArrayOutOfBounds(s, v) ELSE IsViewOutOfBounds(s, v)
      flags == (IF o.slots.byteLength = Empty THEN 1 ELSE 0) + (IF Slots(s, o.slots.buffer).max # Empty /\ ~Slots(s, o.slots.buffer).shared THEN 2 ELSE 0)
  IN IF isOut THEN SerRefuseValue(s, this, v)
     ELSE SerPut(s, this, <<86>> \o SerVarint(SerViewTags[IF o.class = "dataView" THEN "DataView" ELSE o.slots.name]) \o SerVarint(view.offset) \o SerVarint(view.length) \o SerVarint(flags))
SerErrorTags == <<<<69, N("EvalError"), "EvalError">>, <<82, N("RangeError"), "RangeError">>, <<70, N("ReferenceError"), "ReferenceError">>, <<83, N("SyntaxError"), "SyntaxError">>,
                  <<84, N("TypeError"), "TypeError">>, <<85, N("URIError"), "URIError">>>>
SerWriteError(s, this, v) ==
  LET message == OrdinaryGetOwnProperty(O(s, v), SV("message"))
      cause == OrdinaryGetOwnProperty(O(s, v), SV("cause"))
      name == Get(SerPut(s, this, <<114>>).s, v, SV("name"))
  IN IF IsAbrupt(name) THEN name ELSE SerWriteErrorRest(name.s, this, v, Val(name), message, cause)
SerWriteErrorRest(s, this, v, name, message, cause) ==
  LET IsData(desc) == IF desc = Absent THEN FALSE ELSE desc.value # Absent
      named == ToStr(s, name)
      tags == SelectSeq(SerErrorTags, LAMBDA tag : tag[2] = Val(named).value)
      text == IF IsData(message) THEN ToStr(named.s, message.value) ELSE Ok(named.s, Undefined)
      told == SerPut(text.s, this, (IF tags = <<>> THEN <<>> ELSE <<tags[1][1]>>) \o (IF IsData(message) THEN <<109>> ELSE <<>>))
      worded == IF IsData(message) THEN SerWriteText(told.s, this, Val(text).value) ELSE told
      stack == Get(worded.s, v, SV("stack"))
      stacked == IF ~IsString(Val(stack)) THEN stack ELSE SerThen(SerPut(stack.s, this, <<115>>), LAMBDA t : SerWriteText(t, this, Val(stack).value))
      caused == IF ~IsData(cause) THEN stacked ELSE SerThen(SerPut(stacked.s, this, <<99>>), LAMBDA t : SerWrite(t, this, cause.value))
  IN IF IsAbrupt(named) THEN named ELSE IF IsAbrupt(text) THEN text ELSE IF IsAbrupt(stack) THEN stack ELSE SerThen(caused, LAMBDA t : SerPut(t, this, <<46>>))
SerWriteHost(s, this, v) ==
  LET tagged == SerPut(s, this, <<92>>).s
      writer == Get(tagged, this, SV("_writeHostObject"))
      text == Node_errors_noSideEffectsToString(writer.s, this, <<v>>)
      made == NodePlainError(text.s, "Error", Val(text).value \o N(" could not be cloned."))
      ran == Call(writer.s, Val(writer), this, <<v>>)
  IN IF "ipc" \in DOMAIN Slots(s, this) THEN SerWriteIpc(tagged, this, v) ELSE IF IsAbrupt(writer) THEN writer ELSE IF ~IsCallable(writer.s, Val(writer)) THEN ThrowValue(made.s, made.v) ELSE IF IsAbrupt(ran) THEN ran ELSE Ok(ran.s, True)
NodePlainError(s, class, message) == LET made == Construct(s, Intrinsic(s, class), <<Str(message)>>, Intrinsic(s, class)) IN [s |-> made.s, v |-> Val(made)]

SerDone(r) == IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)
Node_serdes_Serializer_writeHeader(s, this, a) == SerDone(SerPut(s, this, <<255, 15>>))
Node_serdes_Serializer_writeValue(s, this, a) == SerWrite(s, this, Arg(a, 1))
Node_serdes_Serializer__setTreatArrayBufferViewsAsHostObjects(s, this, a) == Ok(SetSlots(s, this, [isHostViews |-> NodeIsTrue(Arg(a, 1))]), Undefined)
Node_serdes_Serializer_releaseBuffer(s, this, a) ==
  LET made == NodeBuffer(SetSlots(s, this, [pieces |-> NoChunks, size |-> 0]), FoldLeftSeq(ChunkValues(Slots(s, this).pieces))) IN Ok(made.s, made.v)
Node_serdes_Serializer_transferArrayBuffer(s, this, a) ==
  LET id == ToNumber(s, Arg(a, 1)) IN
  IF IsAbrupt(id) THEN id ELSE IF ~IsBuffer(id.s, Arg(a, 2), FALSE) THEN NodeThrow(id.s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("arrayBuffer must be an ArrayBuffer"))
  ELSE Ok(SetSlots(id.s, this, [transfers |-> Append(Slots(id.s, this).transfers, <<a[2], SerUint(Val(id))>>)]), Undefined)
Node_serdes_Serializer_writeUint32(s, this, a) == LET n == ToNumber(s, Arg(a, 1)) IN IF IsAbrupt(n) THEN n ELSE SerDone(SerPut(n.s, this, SerVarintOf(SerUint(Val(n)))))
Node_serdes_Serializer_writeUint64(s, this, a) ==
  LET high == ToNumber(s, Arg(a, 1))
      low == ToNumber(high.s, Arg(a, 2))
  IN IF IsAbrupt(high) THEN high ELSE IF IsAbrupt(low) THEN low ELSE SerDone(SerPut(low.s, this, SerVarintOf(BNAdd(BNShiftLeft(SerUint(Val(high)), 32), SerUint(Val(low))))))
Node_serdes_Serializer_writeDouble(s, this, a) == LET n == ToNumber(s, Arg(a, 1)) IN IF IsAbrupt(n) THEN n ELSE SerDone(SerPut(n.s, this, SerDouble(Val(n))))
SerIsView(s, v) == IF IsObject(v) THEN O(s, v).class \in {"typedArray", "dataView"} ELSE FALSE
Node_serdes_Serializer_writeRawBytes(s, this, a) ==
  IF ~SerIsView(s, Arg(a, 1)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("source must be a TypedArray or a DataView")) ELSE SerDone(SerPut(s, this, WebSourceBytes(s, a[1])))

\* A deserializer's slots have its octets, how many it has read, its version, the objects read so far by their ids, and the buffers it gets.
\* A read that fails without an exception of its own is abrupt with the value Absent.
Node_serdes_Deserializer_new(s, nt, a) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [octets |-> WebSourceBytes(s, a[1]), at |-> 0, version |-> 0, read |-> <<>>, transfers |-> <<>>, isBroken |-> FALSE]) IN
  IF ~SerIsView(s, Arg(a, 1)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("buffer must be a TypedArray or a DataView"))
  ELSE IF IsAbrupt(made) THEN made ELSE Ok(NodeSet(made.s, Val(made), N("buffer"), a[1]), Val(made))
SerBad(s) == ThrowValue(s, Absent)
SerTake(s, this, count) ==
  LET slots == Slots(s, this) IN IF count > Len(slots.octets) - slots.at THEN SerBad(s) ELSE Ok(SetSlots(s, this, [at |-> slots.at + count]), SubSeq(slots.octets, slots.at + 1, slots.at + count))
SerVarEnd(octets, i, last) == IF i > Len(octets) THEN 0 ELSE IF octets[i] < 128 \/ i = last THEN i ELSE SerVarEnd(octets, i + 1, last)
\* ReadVarint of a type of some bits, as a BigNat.
SerReadBig(s, this, bits) ==
  LET slots == Slots(s, this)
      end == SerVarEnd(slots.octets, slots.at + 1, slots.at + (bits + 6) \div 7)
      Step(big, i) == BNAdd(BNShiftLeft(big, 7), BNFromInt(slots.octets[end + 1 - i] % 128))
  IN IF end = 0 THEN SerBad(s) ELSE Ok(SetSlots(s, this, [at |-> end]), BNLowBits(WebFold(Step, <<>>, [i \in 1..(end - slots.at) |-> i]), bits))
SerReadInt(s, this) == LET big == SerReadBig(s, this, 32) IN IF IsAbrupt(big) THEN big ELSE IF BNFits(Val(big)) THEN Ok(big.s, BNToInt(Val(big))) ELSE SerBad(big.s)
SerReadDouble(s, this) == LET bytes == SerTake(s, this, 8) IN IF IsAbrupt(bytes) THEN bytes ELSE Ok(bytes.s, RawBytesToNumeric("float64", Val(bytes), TRUE))
SerTagFrom(octets, i) == IF i > Len(octets) THEN 0 ELSE IF octets[i] = 0 THEN SerTagFrom(octets, i + 1) ELSE i
SerPeek(s, this) ==
  LET slots == Slots(s, this)
      at == SerTagFrom(slots.octets, slots.at + 1)
  IN IF at = 0 THEN [tag |-> 0, at |-> 0] ELSE [tag |-> slots.octets[at], at |-> at]
SerSkipTag(s, this) == SetSlots(s, this, [at |-> SerPeek(s, this).at])
\* An object gets its id before what it holds is read.
SerReserve(s, this) == LET read == Slots(s, this).read IN [s |-> SetSlots(s, this, [read |-> Append(read, Absent)]), id |-> Len(read) + 1]
SerKeep(s, this, id, v) == SetSlots(s, this, [read |-> [Slots(s, this).read EXCEPT ![id] = v]])
SerKept(r, this, id) == IF IsAbrupt(r) THEN r ELSE Ok(SerKeep(r.s, this, id, Val(r)), Val(r))
SerRead(s, this) ==
  LET first == SerReadTagged(s, this)
      isViewed == IF IsAbrupt(first) THEN FALSE ELSE IF ~IsObject(Val(first)) THEN FALSE ELSE O(first.s, Val(first)).class = "arrayBuffer"
  IN IF isViewed /\ SerPeek(first.s, this).tag = 86 THEN SerReadView(SerSkipTag(first.s, this), this, Val(first)) ELSE first
SerReadTagged(s0, this) ==
  LET peek == SerPeek(s0, this)
      tag == peek.tag
      s == SerSkipTag(s0, this)
      version == Slots(s0, this).version
      big == SerReadBig(s, this, 32)
      odd == Val(big) # <<>> /\ BNIsOdd(Val(big))
      half == BNToInt(BNShiftRight(Val(big), 1))
      slot == SerReserve(s, this)
      date == SerReadDouble(s, this)
      transfers == SelectSeq(Slots(s, this).transfers, LAMBDA pair : pair[1] = Val(big))
      Plain(proto, class, slots) == LET made == Alloc(slot.s, MakeObject(Intrinsic(s, proto), class, slots)) IN Ok(SerKeep(made.s, this, slot.id, made.v), made.v)
      Wrapped(r) == IF IsAbrupt(r) THEN r ELSE SerKept(ToObject(r.s, Val(r)), this, slot.id)
  IN CASE peek.at = 0 -> SerBad(s0)
       [] tag = 63 -> IF IsAbrupt(big) THEN big ELSE SerRead(big.s, this)
       [] tag = 95 -> Ok(s, Undefined)
       [] tag = 48 -> Ok(s, Null)
       [] tag = 84 -> Ok(s, True)
       [] tag = 70 -> Ok(s, False)
       [] tag = 73 -> IF IsAbrupt(big) THEN big ELSE Ok(big.s, IntV(IF odd THEN 0 - half - 1 ELSE half))
       [] tag = 85 -> IF IsAbrupt(big) THEN big ELSE Ok(big.s, RawBytesToNumeric("uint32", BigNatBytes(Val(big), 4), TRUE))
       [] tag = 78 -> date
       [] tag = 90 -> SerReadBigInt(s, this)
       [] tag \in {83, 34, 99} -> SerReadString(s, this, tag)
       [] tag = 94 ->
            LET id == SerReadInt(s, this)
                read == Slots(s, this).read
            IN IF IsAbrupt(id) THEN id ELSE IF Val(id) >= Len(read) THEN SerBad(s) ELSE IF read[Val(id) + 1] = Absent THEN SerBad(s) ELSE Ok(id.s, read[Val(id) + 1])
       [] tag = 111 -> LET made == Plain("ObjectPrototype", "ordinary", [none |-> TRUE]) IN SerReadOwn(made.s, this, Val(made), 123, 0, Absent)
       [] tag \in {97, 65} -> SerReadArray(s, this, tag = 65)
       [] tag = 68 -> LET value == SerReadDouble(slot.s, this) IN IF IsAbrupt(value) THEN value ELSE SerKept(Construct(value.s, Intrinsic(s, "Date"), <<Val(value)>>, Intrinsic(s, "Date")), this, slot.id)
       [] tag \in {121, 120} -> Wrapped(Ok(slot.s, Bool(tag = 121)))
       [] tag = 110 -> Wrapped(SerReadDouble(slot.s, this))
       [] tag = 122 -> Wrapped(SerReadBigInt(slot.s, this))
       [] tag = 115 -> Wrapped(SerReadText(slot.s, this))
       [] tag = 82 ->
            LET source == SerReadText(slot.s, this)
                flags == SerReadInt(source.s, this)
                chosen == SelectSeq([i \in DOMAIN SerFlags |-> IF (Val(flags) \div 2 ^ (i - 1)) % 2 = 1 THEN SerFlags[i] ELSE 0], LAMBDA c : c # 0)
                made == RegExpCreate(flags.s, Val(source), Str(chosen))
            IN IF IsAbrupt(source) THEN source ELSE IF IsAbrupt(flags) THEN flags ELSE IF Val(flags) >= 512 \/ 108 \in Range(chosen) \/ IsAbrupt(made) THEN SerBad(flags.s) ELSE SerKept(made, this, slot.id)
       [] tag = 59 -> LET made == Plain("MapPrototype", "map", [mapData |-> <<>>]) IN SerReadMap(made.s, this, Val(made), 0)
       [] tag = 39 -> LET made == Plain("SetPrototype", "set", [setData |-> <<>>]) IN SerReadSet(made.s, this, Val(made), 0)
       [] tag \in {66, 67, 126} -> SerReadBuffer(slot.s, this, slot.id, tag)
       [] tag = 116 -> IF IsAbrupt(big) THEN big ELSE IF transfers = <<>> THEN SerBad(big.s) ELSE LET kept == SerReserve(big.s, this) IN Ok(SerKeep(kept.s, this, kept.id, transfers[1][2]), transfers[1][2])
       [] tag = 114 -> SerReadError(slot.s, this, slot.id)
       [] tag = 92 -> SerReadHost(slot.s, this, slot.id)
       [] tag # 117 /\ version < 13 -> LET back == SerReserve(SetSlots(s0, this, [at |-> peek.at - 1]), this) IN SerReadHost(back.s, this, back.id)
       [] OTHER -> SerBad(s)
SerReadBigInt(s, this) ==
  LET field == SerReadInt(s, this)
      bytes == SerTake(field.s, this, Val(field) \div 2)
  IN IF IsAbrupt(field) THEN field ELSE IF (Val(field) \div 2) % 8 # 0 THEN SerBad(field.s) ELSE IF IsAbrupt(bytes) THEN bytes ELSE Ok(bytes.s, BigInt(BigIntOf(Val(field) % 2 = 1, BytesBigNat(Val(bytes)))))
SerReadString(s, this, tag) ==
  LET size == SerReadInt(s, this)
      bytes == SerTake(size.s, this, Val(size))
      read == Val(bytes)
  IN IF IsAbrupt(size) THEN size ELSE IF tag = 99 /\ Val(size) % 2 = 1 THEN SerBad(size.s) ELSE IF IsAbrupt(bytes) THEN bytes
     ELSE Ok(bytes.s, Str(CASE tag = 83 -> WebUtf8Decode(read) [] tag = 34 -> read [] OTHER -> [i \in 1..(Len(read) \div 2) |-> read[2 * i - 1] + 256 * read[2 * i]]))
SerReadText(s, this) ==
  LET v == SerRead(s, this) IN IF Slots(s, this).version < 12 THEN SerReadString(s, this, 83) ELSE IF IsAbrupt(v) THEN v ELSE IF IsString(Val(v)) THEN v ELSE SerBad(v.s)
\* Reads properties up to a tag, their number, and for an array its length once more.
SerReadOwn(s, this, v, end, count, size) ==
  LET told == SerReadInt(SerSkipTag(s, this), this)
      again == IF size = Absent THEN told ELSE SerReadInt(told.s, this)
      key == SerRead(s, this)
      value == SerRead(key.s, this)
      name == IF IsNumber(Val(key)) THEN Val(ToStr(key.s, Val(key))) ELSE Val(key)
  IN IF SerPeek(s, this).tag = end
     THEN IF IsAbrupt(told) THEN told ELSE IF IsAbrupt(again) THEN again ELSE IF Val(told) # count \/ (size # Absent /\ Val(again) # size) THEN SerBad(again.s) ELSE Ok(again.s, v)
     ELSE IF IsAbrupt(key) THEN key ELSE IF ~IsString(Val(key)) /\ ~IsNumber(Val(key)) THEN SerBad(key.s) ELSE IF IsAbrupt(value) THEN value
     ELSE IF OrdinaryGetOwnProperty(O(value.s, v), name) # Absent THEN SerBad(value.s) ELSE SerReadOwn(CreateDataProperty(value.s, v, name, Val(value)).s, this, v, end, count + 1, size)
SerReadArray(s, this, isDense) ==
  LET size == SerReadInt(s, this)
      slot == SerReserve(size.s, this)
      made == ArrayCreate(slot.s, Val(size), Intrinsic(s, "ArrayPrototype"))
      filled == SerReadItems(SerKeep(made.s, this, slot.id, Val(made)), this, Val(made), 0, IF isDense THEN Val(size) ELSE 0)
      slots == Slots(size.s, this)
  IN IF IsAbrupt(size) THEN size ELSE IF isDense /\ Val(size) > Len(slots.octets) - slots.at THEN SerBad(size.s)
     ELSE IF IsAbrupt(filled) THEN filled ELSE SerReadOwn(filled.s, this, Val(made), IF isDense THEN 36 ELSE 64, 0, Val(size))
SerReadItems(s, this, v, i, size) ==
  LET item == SerRead(s, this)
      isHole == Slots(s, this).version < 11 /\ Val(item) = Undefined
  IN IF i = size THEN Ok(s, v) ELSE IF SerPeek(s, this).tag = 45 THEN SerReadItems(SerSkipTag(s, this), this, v, i + 1, size)
     ELSE IF IsAbrupt(item) THEN item ELSE SerReadItems(IF isHole THEN item.s ELSE CreateDataProperty(item.s, v, Index(NumFromInt(i)), Val(item)).s, this, v, i + 1, size)
SerReadMap(s, this, v, count) ==
  LET told == SerReadInt(SerSkipTag(s, this), this)
      key == SerRead(s, this)
      value == SerRead(key.s, this)
  IN IF SerPeek(s, this).tag = 58 THEN IF IsAbrupt(told) THEN told ELSE IF Val(told) # count THEN SerBad(told.s) ELSE Ok(told.s, v)
     ELSE IF IsAbrupt(key) THEN key ELSE IF IsAbrupt(value) THEN value ELSE SerReadMap(MapBuiltin(value.s, v, "set", v, <<Val(key), Val(value)>>, Undefined).s, this, v, count + 2)
SerReadSet(s, this, v, count) ==
  LET told == SerReadInt(SerSkipTag(s, this), this)
      value == SerRead(s, this)
  IN IF SerPeek(s, this).tag = 44 THEN IF IsAbrupt(told) THEN told ELSE IF Val(told) # count THEN SerBad(told.s) ELSE Ok(told.s, v)
     ELSE IF IsAbrupt(value) THEN value ELSE SerReadSet(SetBuiltin(value.s, v, "add", v, <<Val(value)>>, Undefined).s, this, v, count + 1)
SerReadBuffer(s, this, id, tag) ==
  LET size == SerReadInt(s, this)
      most == IF tag = 126 THEN SerReadInt(size.s, this) ELSE size
      bytes == SerTake(most.s, this, Val(size))
      made == StreamBufferOf(bytes.s, Val(bytes))
  IN IF IsAbrupt(size) THEN size ELSE IF IsAbrupt(most) THEN most ELSE IF Val(size) > Val(most) THEN SerBad(most.s) ELSE IF IsAbrupt(bytes) THEN bytes
     ELSE Ok(SerKeep(SetSlots(made.s, made.v, [immutable |-> tag = 67, max |-> IF tag = 126 THEN NumFromInt(Val(most)) ELSE Empty]), this, id, made.v), made.v)
SerReadView(s, this, buffer) ==
  LET tag == SerReadInt(s, this)
      offset == SerReadInt(tag.s, this)
      size == SerReadInt(offset.s, this)
      hasFlags == Slots(s, this).version >= 14 \/ Slots(s, this).isBroken
      flags == IF hasFlags THEN SerReadInt(size.s, this) ELSE Ok(size.s, 0)
      names == {name \in DOMAIN SerViewTags : SerViewTags[name] = Val(tag)}
      name == CHOOSE one \in names : TRUE
      unit == IF name = "DataView" THEN 1 ELSE ElementSize(TypedArrayElementType(name))
      slot == SerReserve(flags.s, this)
      room == Slots(s, buffer)
      isTracking == Val(flags) % 2 = 1
      isResizable == room.max # Empty
      Length(n) == IF isTracking THEN Empty ELSE n
      made == Alloc(slot.s, MakeObject(Intrinsic(s, name \o "Prototype"), IF name = "DataView" THEN "dataView" ELSE "typedArray",
                                       [buffer |-> buffer, byteOffset |-> Val(offset), byteLength |-> Length(Val(size))]
                                       @@ (IF name = "DataView" THEN [none |-> TRUE] ELSE [name |-> name, arrayLength |-> Length(Val(size) \div unit)])))
  IN IF IsAbrupt(tag) THEN tag ELSE IF IsAbrupt(offset) THEN offset ELSE IF IsAbrupt(size) THEN size ELSE IF Val(offset) + Val(size) > room.data.size THEN SerBad(size.s)
     ELSE IF IsAbrupt(flags) THEN flags ELSE IF names = {} THEN SerBad(flags.s) ELSE IF Val(offset) % unit # 0 \/ Val(size) % unit # 0 THEN SerBad(flags.s)
     ELSE IF (Val(flags) % 4 # 0 /\ ~isResizable) \/ (isResizable /\ ~room.shared /\ (Val(flags) \div 2) % 2 = 0) THEN SerBad(flags.s)
     ELSE Ok(SerKeep(made.s, this, slot.id, made.v), made.v)
SerReadError(s, this, id) ==
  LET first == SerReadInt(s, this)
      kinds == SelectSeq(SerErrorTags, LAMBDA tag : tag[1] = Val(first))
      Next(r, isTaken) == IF IsAbrupt(r) \/ ~isTaken THEN r ELSE SerReadInt(r.s, this)
      second == Next(first, kinds # <<>>)
      hasMessage == ~IsAbrupt(second) /\ Val(second) = 109
      message == IF hasMessage THEN SerReadText(second.s, this) ELSE second
      third == Next(message, hasMessage)
      hasStack == ~IsAbrupt(third) /\ Val(third) = 115
      stack == IF hasStack THEN SerReadText(third.s, this) ELSE third
      fourth == Next(stack, hasStack)
      name == IF kinds = <<>> THEN "Error" ELSE kinds[1][3]
      fns == O(s, Intrinsic(s, "ErrorPrototype")).slots
      blank == PutProp(MakeObject(Intrinsic(s, name \o "Prototype"), "error", [data |-> Empty, stack |-> IF hasStack THEN Val(stack) ELSE Undefined]),
                       SV("stack"), AccessorDesc(fns.stackGet, fns.stackSet, FALSE, TRUE))
      made == Alloc(fourth.s, IF hasMessage THEN PutProp(blank, SV("message"), DataDesc(Val(message), TRUE, FALSE, TRUE)) ELSE blank)
      kept == SerKeep(made.s, this, id, made.v)
      hasCause == Val(fourth) = 99
      cause == IF hasCause THEN SerRead(kept, this) ELSE Ok(kept, Undefined)
      last == IF hasCause THEN SerReadInt(cause.s, this) ELSE Ok(kept, Val(fourth))
      full == IF hasCause THEN SetO(last.s, made.v, PutProp(O(last.s, made.v), SV("cause"), DataDesc(Val(cause), TRUE, FALSE, TRUE))) ELSE last.s
  IN IF IsAbrupt(fourth) THEN fourth ELSE IF IsAbrupt(cause) THEN cause ELSE IF IsAbrupt(last) THEN last ELSE IF Val(last) # 46 THEN SerBad(last.s) ELSE Ok(full, made.v)
SerReadHost(s, this, id) ==
  LET reader == Get(s, this, SV("_readHostObject"))
      made == Call(reader.s, Val(reader), this, <<>>)
      wrong == NodePlainError(made.s, "TypeError", N("readHostObject must return an object"))
  IN IF "ipc" \in DOMAIN Slots(s, this) THEN SerKept(SerReadIpc(s, this), this, id) ELSE IF IsAbrupt(reader) THEN reader ELSE IF ~IsCallable(reader.s, Val(reader)) THEN SerBad(reader.s)
     ELSE IF IsAbrupt(made) THEN made ELSE IF ~IsObject(Val(made)) THEN ThrowValue(wrong.s, wrong.v) ELSE Ok(SerKeep(made.s, this, id, Val(made)), Val(made))

SerFail(s, message) == LET made == NodePlainError(s, "Error", message) IN ThrowValue(made.s, made.v)
Node_serdes_Deserializer_readHeader(s, this, a) ==
  LET slots == Slots(s, this)
      version == SerReadBig(SetSlots(s, this, [at |-> SerPeek(s, this).at]), this, 32)
      isGiven == IF slots.at < Len(slots.octets) THEN slots.octets[slots.at + 1] = 255 ELSE FALSE
      isKnown == IF IsAbrupt(version) THEN FALSE ELSE BNFits(Val(version)) /\ BNCompare(Val(version), <<15>>) <= 0
  IN IF ~isGiven THEN Ok(s, True) ELSE IF ~isKnown THEN SerFail(version.s, N("Unable to deserialize cloned data due to invalid or unsupported version."))
     ELSE Ok(SetSlots(version.s, this, [version |-> BNToInt(Val(version))]), True)
Node_serdes_Deserializer_readValue(s, this, a) ==
  LET IsLost(r) == IF IsAbrupt(r) THEN r.c.value = Absent ELSE FALSE
      first == SerRead(s, this)
      again == SerRead(SetSlots(first.s, this, [at |-> Slots(s, this).at, isBroken |-> TRUE]), this)
      r == IF IsLost(first) /\ Slots(s, this).version = 13 THEN again ELSE first
  IN IF IsLost(r) THEN SerFail(r.s, N("Unable to deserialize cloned data.")) ELSE r
Node_serdes_Deserializer_getWireFormatVersion(s, this, a) == Ok(s, IntV(Slots(s, this).version))
Node_serdes_Deserializer_transferArrayBuffer(s, this, a) ==
  LET id == ToNumber(s, Arg(a, 1)) IN
  IF IsAbrupt(id) THEN id ELSE IF (IF IsObject(Arg(a, 2)) THEN O(s, a[2]).class # "arrayBuffer" ELSE TRUE)
  THEN NodeThrow(id.s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("arrayBuffer must be an ArrayBuffer or SharedArrayBuffer"))
  ELSE Ok(SetSlots(id.s, this, [transfers |-> <<<<SerUint(Val(id)), a[2]>>>> \o Slots(id.s, this).transfers]), Undefined)
SerUintOf(big) == RawBytesToNumeric("uint32", BigNatBytes(big, 4), TRUE)
Node_serdes_Deserializer_readUint32(s, this, a) == LET big == SerReadBig(s, this, 32) IN IF IsAbrupt(big) THEN SerFail(s, N("ReadUint32() failed")) ELSE Ok(big.s, SerUintOf(Val(big)))
Node_serdes_Deserializer_readUint64(s, this, a) ==
  LET big == SerReadBig(s, this, 64) IN IF IsAbrupt(big) THEN SerFail(s, N("ReadUint64() failed")) ELSE CreateArrayFromList(big.s, <<SerUintOf(BNShiftRight(Val(big), 32)), SerUintOf(BNLowBits(Val(big), 32))>>)
Node_serdes_Deserializer_readDouble(s, this, a) == LET v == SerReadDouble(s, this) IN IF IsAbrupt(v) THEN SerFail(s, N("ReadDouble() failed")) ELSE v
Node_serdes_Deserializer__readRawBytes(s, this, a) ==
  LET count == ToIntegerOrInfinity(s, Arg(a, 1))
      slots == Slots(s, this)
      isIn == ~NumLess(Val(count).value, NumFromInt(0)) /\ ~NumLess(NumFromInt(Len(slots.octets) - slots.at), Val(count).value)
  IN IF IsAbrupt(count) THEN count ELSE IF ~isIn THEN SerFail(count.s, N("ReadRawBytes() failed")) ELSE Ok(SetSlots(count.s, this, [at |-> slots.at + NumToInt(Val(count).value)]), IntV(slots.at))

\* The ipc_serdes binding (node_ipc_serdes.cc), whose delegate has slot ipc: a writer's is the Buffer constructor, and a reader's the view that it reads.
SerIpcViews == <<"Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "DataView", "Buffer", "BigInt64Array", "BigUint64Array", "Float16Array">>
SerWriteIpc(s, this, v) ==
  LET o == O(s, v)
      class == Get(s, v, SV("constructor"))
      name == IF o.class = "dataView" THEN "DataView" ELSE o.slots.name
      index == IF Val(class) = Slots(s, this).ipc THEN 10 ELSE (CHOOSE i \in DOMAIN SerIpcViews : SerIpcViews[i] = name) - 1
      bytes == WebSourceBytes(s, v)
      keys == EnumerableOwnProperties(SerPut(s, this, <<1>>).s, v, "key")
      Copy(r, key) == LET value == Get(r.s, v, key) IN IF IsAbrupt(r) THEN r ELSE IF IsAbrupt(value) THEN value ELSE LET made == CreateDataProperty(value.s, Val(r), key, Val(value)) IN Ok(made.s, Val(r))
      copied == WebFold(Copy, NodeBare(keys.s, <<>>), Val(keys))
      plain == [copied EXCEPT !.s = SetO(@, Val(copied), [O(@, Val(copied)) EXCEPT !.proto = Intrinsic(s, "ObjectPrototype")])]
  IN IF SerIsView(s, v) THEN IF IsAbrupt(class) THEN class ELSE SerPut(class.s, this, <<0>> \o SerVarint(index) \o SerVarint(Len(bytes)) \o bytes)
     ELSE IF IsAbrupt(keys) THEN keys ELSE IF IsAbrupt(copied) THEN copied ELSE SerWrite(plain.s, this, Val(copied))
SerReadIpc(s, this) ==
  LET tag == SerReadInt(s, this)
      value == SerRead(tag.s, this)
      index == SerReadInt(tag.s, this)
      size == SerReadInt(index.s, this)
      bytes == SerTake(size.s, this, Val(size))
      name == IF Val(index) < Len(SerIpcViews) THEN SerIpcViews[Val(index) + 1] ELSE ""
      class == IF name = "Buffer" THEN "Uint8Array" ELSE name
      unit == IF name = "DataView" THEN 1 ELSE ElementSize(TypedArrayElementType(class))
      source == StreamViewOf(s, Slots(s, this).ipc)
      start == source.offset + Slots(size.s, this).at
      copy == StreamBufferOf(bytes.s, Val(bytes))
      whole == Val(size) - (Val(size) % unit)
      view == IF start % unit = 0 THEN StreamView(bytes.s, class, source.buffer, start, whole, unit) ELSE StreamView(copy.s, class, copy.v, 0, whole, unit)
      Wrong(state, message) == NodeThrow(state, "Error", N("ERR_INVALID_STATE"), message)
  IN IF IsAbrupt(tag) THEN tag
     ELSE IF Val(tag) = 1 THEN IF IsAbrupt(value) \/ IsObject(Val(value)) THEN value ELSE Wrong(value.s, N("Host object must be an object"))
     ELSE IF Val(tag) # 0 THEN Wrong(tag.s, N("Invalid host object tag"))
     ELSE IF IsAbrupt(index) THEN index ELSE IF IsAbrupt(size) THEN size ELSE IF IsAbrupt(bytes) THEN bytes ELSE IF name = "" THEN Wrong(bytes.s, N("Invalid host object type index"))
     ELSE Ok(IF name = "Buffer" THEN SetO(view.s, view.v, [O(view.s, view.v) EXCEPT !.proto = NodeState(s).bufferPrototype]) ELSE view.s, view.v)
Node_ipc_serdes_serialize(s, this, a) ==
  LET made == Alloc(s, MakeObject(Null, "ordinary", [pieces |-> ChunkAppend(NoChunks, <<255, 15>>), size |-> 6, written |-> <<>>, transfers |-> <<>>, isHostViews |-> TRUE, ipc |-> a[2]]))
      wrote == SerWrite(made.s, made.v, a[1])
      octets == FoldLeftSeq(ChunkValues(Slots(wrote.s, made.v).pieces))
      buffer == NodeBuffer(wrote.s, Reverse(BigNatBytes(BNFromInt(Len(octets)), 4)) \o octets)
  IN IF IsAbrupt(wrote) THEN wrote ELSE Ok(buffer.s, buffer.v)
Node_ipc_serdes_deserialize(s, this, a) ==
  LET made == Alloc(s, MakeObject(Null, "ordinary", [octets |-> WebSourceBytes(s, a[1]), at |-> 0, version |-> 0, read |-> <<>>, transfers |-> <<>>, isBroken |-> FALSE, ipc |-> a[1]]))
      headed == Node_serdes_Deserializer_readHeader(made.s, made.v, <<>>)
  IN IF IsAbrupt(headed) THEN headed ELSE Node_serdes_Deserializer_readValue(headed.s, made.v, <<>>)
