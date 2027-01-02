\* Structured cloning (HTML §2.7). A serialized value is a primitive or [type |-> "clone", at |-> n],
\* the place of its record in records, which holds everything that the value refers to. known maps
\* the ids of the objects serialized so far to their places. Every operator here takes and returns
\* the whole of that, with the state s and the completion c, whose value is the serialized value.
WebCloneStart(s, isStored) == [s |-> s, c |-> NormalCompletion(Undefined), known |-> <<>>, records |-> <<>>, isStored |-> isStored]
WebCloneAt(n) == [type |-> "clone", at |-> n]
WebCloneWith(r, completed) == [r EXCEPT !.s = completed.s, !.c = completed.c]
WebCloneError(r) == WebCloneWith(r, WebThrow(r.s, "DataCloneError"))
WebCloneAdd(r, v, record) ==
  LET n == Len(r.records) + 1 IN
  [r EXCEPT !.known = (v.id :> n) @@ @, !.records = Append(@, record), !.c = NormalCompletion(WebCloneAt(n))]
WebErrorNames ==
  [Error |-> SV("Error"), EvalError |-> SV("EvalError"), RangeError |-> SV("RangeError"), ReferenceError |-> SV("ReferenceError"),
   SyntaxError |-> SV("SyntaxError"), TypeError |-> SV("TypeError"), URIError |-> SV("URIError")]
WebSerialize(r, v) ==
  IF v.type = "symbol" THEN WebCloneError(r)
  ELSE IF v.type # "object" THEN [r EXCEPT !.c = NormalCompletion(v)]
  ELSE IF v.id \in DOMAIN r.known THEN [r EXCEPT !.c = NormalCompletion(WebCloneAt(r.known[v.id]))]
  ELSE LET o == O(r.s, v)
           slots == o.slots
       IN CASE "iface" \in DOMAIN slots -> WebSerializePlatform(r, v, slots)
            [] o.class \in {"boolean", "number", "bigint", "string", "date"} -> WebCloneAdd(r, v, [kind |-> o.class, data |-> slots.data])
            [] o.class = "regexp" -> WebCloneAdd(r, v, [kind |-> "regexp", source |-> slots.source, flags |-> slots.flags])
            [] o.class = "arrayBuffer" ->
                 IF slots.shared THEN IF r.isStored \/ ~SealIsIsolated(r.s) THEN WebCloneError(r) ELSE WebCloneAdd(r, v, [kind |-> "sharedBuffer", home |-> SealHome(r.s, v), max |-> slots.max])
                 ELSE IF slots.detached THEN WebCloneError(r)
                 ELSE WebCloneAdd(r, v, [kind |-> "arrayBuffer", data |-> slots.data, max |-> slots.max])
            [] o.class \in {"typedArray", "dataView"} -> WebSerializeView(r, v, o)
            [] o.class = "map" -> WebSerializeMap(WebCloneAdd(r, v, [kind |-> "map", entries |-> <<>>]), Len(r.records) + 1, MapData(r.s, v), 1, <<>>)
            [] o.class = "set" -> WebSerializeSet(WebCloneAdd(r, v, [kind |-> "set", entries |-> <<>>]), Len(r.records) + 1, slots.setData, 1, <<>>)
            [] o.class = "error" -> WebSerializeError(r, v)
            [] o.class = "array" ->
                 WebSerializeOwn(WebCloneAdd(r, v, [kind |-> "array", length |-> OrdinaryGetOwnProperty(o, SV("length")).value, entries |-> <<>>]),
                                 Len(r.records) + 1, v)
            [] IsCallable(r.s, v) \/ o.class \notin {"ordinary", "immutableProto"} -> WebCloneError(r)
            [] OTHER -> WebSerializeOwn(WebCloneAdd(r, v, [kind |-> "object", entries |-> <<>>]), Len(r.records) + 1, v)
WebCloneEntries(r, n, entries) == [r EXCEPT !.records[n].entries = entries, !.c = NormalCompletion(WebCloneAt(n))]
WebSerializeView(r, v, o) ==
  LET slots == o.slots
      isTyped == o.class = "typedArray"
      size == ArrayBufferByteLength(r.s, slots.buffer)
      end == slots.byteOffset + (IF slots.byteLength = Empty THEN 0 ELSE slots.byteLength)
      buffer == WebSerialize(r, IF isTyped THEN ViewedBuffer(r.s, v) ELSE slots.buffer)
      isOutside == IF isTyped THEN IsTypedArrayOutOfBounds(r.s, v) ELSE IsDetachedBuffer(r.s, slots.buffer) \/ slots.byteOffset > size \/ end > size
  IN IF isOutside THEN WebCloneError(r) ELSE IF IsAbrupt(buffer) THEN buffer
     ELSE WebCloneAdd(buffer, v, [kind |-> o.class, slots |-> slots, buffer |-> Val(buffer)])
WebSerializeMap(r, n, data, i, acc) ==
  IF i > Len(data) THEN WebCloneEntries(r, n, acc)
  ELSE IF data[i] = Empty THEN WebSerializeMap(r, n, data, i + 1, acc)
  ELSE LET key == WebSerialize(r, data[i].key) IN IF IsAbrupt(key) THEN key ELSE
       LET value == WebSerialize(key, data[i].value) IN IF IsAbrupt(value) THEN value ELSE WebSerializeMap(value, n, data, i + 1, Append(acc, <<Val(key), Val(value)>>))
WebSerializeSet(r, n, data, i, acc) ==
  IF i > Len(data) THEN WebCloneEntries(r, n, acc)
  ELSE IF data[i] = Empty THEN WebSerializeSet(r, n, data, i + 1, acc)
  ELSE LET value == WebSerialize(r, data[i]) IN IF IsAbrupt(value) THEN value ELSE WebSerializeSet(value, n, data, i + 1, Append(acc, Val(value)))
WebSerializeError(r, v) ==
  LET name == Get(r.s, v, SV("name")) IN IF IsAbrupt(name) THEN WebCloneWith(r, name) ELSE
  LET known == {one \in DOMAIN WebErrorNames : Val(name) = WebErrorNames[one]}
      desc == GetOwnProperty(name.s, v, SV("message")) IN IF IsAbrupt(desc) THEN WebCloneWith(r, desc) ELSE
  LET hasMessage == Val(desc) # Absent /\ IsDataDescriptor(Val(desc))
      message == IF hasMessage THEN ToStr(desc.s, Val(desc).value) ELSE Ok(desc.s, Undefined)
  IN IF IsAbrupt(message) THEN WebCloneWith(r, message)
     ELSE WebSerializeCause(WebCloneAdd([r EXCEPT !.s = message.s], v, [kind |-> "error", name |-> IF known = {} THEN "Error" ELSE CHOOSE one \in known : TRUE, message |-> Val(message), entries |-> <<>>, stackOf |-> v]), Len(r.records) + 1, v)
\* Browsers attach an error's cause, where it is a plain property.
WebSerializeCause(r, n, v) ==
  LET desc == GetOwnProperty(r.s, v, SV("cause")) IN
  IF IsAbrupt(desc) THEN WebCloneWith(r, desc) ELSE IF Val(desc) = Absent THEN r ELSE IF ~IsDataDescriptor(Val(desc)) THEN r ELSE
  LET cause == WebSerialize([r EXCEPT !.s = desc.s], Val(desc).value) IN IF IsAbrupt(cause) THEN cause ELSE WebCloneEntries(cause, n, <<<<SV("cause"), Val(cause)>>>>)
WebSerializeOwn(r, n, v) ==
  LET keys == EnumerableOwnProperties(r.s, v, "key") IN
  IF IsAbrupt(keys) THEN WebCloneWith(r, keys) ELSE WebSerializeKeys([r EXCEPT !.s = keys.s], n, v, Val(keys), 1, <<>>)
WebSerializeKeys(r, n, v, keys, i, acc) ==
  IF i > Len(keys) THEN WebCloneEntries(r, n, acc) ELSE
  LET own == GetOwnProperty(r.s, v, keys[i])
      value == Get(own.s, v, keys[i])
      item == WebSerialize([r EXCEPT !.s = value.s], Val(value))
  IN IF IsAbrupt(own) THEN WebCloneWith(r, own) ELSE IF Val(own) = Absent THEN WebSerializeKeys([r EXCEPT !.s = own.s], n, v, keys, i + 1, acc)
     ELSE IF IsAbrupt(value) THEN WebCloneWith(r, value) ELSE IF IsAbrupt(item) THEN item
     ELSE WebSerializeKeys(item, n, v, keys, i + 1, Append(acc, <<keys[i], Val(item)>>))
\* The serializable objects. All but a few have slots without any object, which their clones share,
\* and WebNestedSlots names the slots of the others that hold objects, and whether each holds a sequence.
WebSerializables ==
  {"DOMException", "QuotaExceededError", "Blob", "File", "FileList", "DOMPoint", "DOMPointReadOnly", "DOMRect", "DOMRectReadOnly",
   "DOMMatrix", "DOMMatrixReadOnly", "DOMQuad", "ImageData", "CryptoKey", "Module", "FileSystemFileHandle", "FileSystemDirectoryHandle", "ImageBitmap", "CropTarget", "RestrictionTarget"} \cup FrameIfaces
WebNestedSlots == [DOMQuad |-> <<[name |-> "points", isMany |-> TRUE]>>, FileList |-> <<[name |-> "files", isMany |-> TRUE]>>, ImageData |-> <<[name |-> "data", isMany |-> FALSE]>>, VideoFrame |-> <<[name |-> "metadata", isMany |-> TRUE]>>]
WebSerializePlatform(r, v, slots) ==
  LET nested == IF slots.iface \in DOMAIN WebNestedSlots THEN WebNestedSlots[slots.iface] ELSE <<>>
      \* A 2D matrix keeps only its six elements (Geometry 1 §7).
      kept == IF slots.iface \in {"DOMMatrix", "DOMMatrixReadOnly"} THEN IF slots.is2D THEN MatrixOf2D([k \in 1..6 |-> slots.m[MatrixPlane[k]]]) @@ slots ELSE slots ELSE slots
      plain == [name \in (DOMAIN slots \ {"realm", "algorithmObject", "usagesObject", "spaceObject"}) \ {nested[i].name : i \in DOMAIN nested} |-> kept[name]]
  IN IF slots.iface \notin WebSerializables \/ (slots.iface \in {"Module", "CropTarget", "RestrictionTarget"} \cup FrameIfaces /\ r.isStored) \/ (slots.iface \in {"VideoFrame", "AudioData"} /\ WebFieldOr(slots, "detached", FALSE)) \/ (slots.iface = "ImageBitmap" /\ ~CanvasIsSendable(slots)) THEN WebCloneError(r)
     ELSE WebSerializeSlots(WebCloneAdd(r, v, [kind |-> "platform", slots |-> plain, entries |-> <<>>]), Len(r.records) + 1, slots, nested, <<>>)
WebSerializeSlots(r, n, slots, nested, acc) ==
  IF nested = <<>> THEN WebCloneEntries(r, n, acc) ELSE
  LET slot == Head(nested)
      value == slots[slot.name]
      items == WebSerializeEach(r, IF slot.isMany THEN value ELSE <<value>>, <<>>)
  IN IF IsAbrupt(items) THEN items ELSE WebSerializeSlots(items, n, slots, Tail(nested), Append(acc, [name |-> slot.name, isMany |-> slot.isMany, items |-> Val(items)]))
WebSerializeEach(r, values, acc) ==
  IF values = <<>> THEN [r EXCEPT !.c = NormalCompletion(acc)] ELSE
  LET item == WebSerialize(r, Head(values)) IN IF IsAbrupt(item) THEN item ELSE WebSerializeEach(item, Tail(values), Append(acc, Val(item)))

\* Deserializes in the current realm. d is [s, made, records], where made maps a record's place to its value,
\* and the result is [d, v].
WebMade(d, n, made) == [d |-> [d EXCEPT !.s = made.s, !.made = (n :> made.v) @@ @], v |-> made.v]
WebDeserialize(d, v) ==
  IF v.type # "clone" THEN [d |-> d, v |-> v]
  ELSE IF v.at \in DOMAIN d.made THEN [d |-> d, v |-> d.made[v.at]]
  ELSE LET record == d.records[v.at]
           s == d.s
           Make(proto, class, slots) == WebMade(d, v.at, Alloc(s, MakeObject(Intrinsic(s, proto), class, slots)))
           Of(r) == WebMade(d, v.at, [s |-> r.s, v |-> Val(r)])
       IN CASE record.kind \in {"boolean", "number", "bigint"} -> Of(ToObject(s, record.data))
            [] record.kind = "string" -> Of(ToObject(s, Str(record.data)))
            [] record.kind = "date" -> Make("DatePrototype", "date", [data |-> record.data])
            [] record.kind = "regexp" -> Of(RegExpCreate(s, Str(record.source), Str(record.flags)))
            [] record.kind = "arrayBuffer" ->
                 Make("ArrayBufferPrototype", "arrayBuffer", [data |-> record.data, detached |-> FALSE, immutable |-> FALSE, shared |-> FALSE, max |-> record.max])
            [] record.kind = "sharedBuffer" ->
                 Make("SharedArrayBufferPrototype", "arrayBuffer", [data |-> ZeroBlock(0), detached |-> FALSE, immutable |-> FALSE, shared |-> TRUE, max |-> record.max, home |-> record.home])
            [] record.kind \in {"typedArray", "dataView"} ->
                 LET buffer == WebDeserialize(d, record.buffer)
                     proto == IF record.kind = "dataView" THEN "DataViewPrototype" ELSE record.slots.name \o "Prototype"
                 IN WebMade(buffer.d, v.at, Alloc(buffer.d.s, MakeObject(Intrinsic(s, proto), record.kind, IF record.kind = "dataView" THEN [record.slots EXCEPT !.buffer = buffer.v] ELSE SealViewSlots(buffer.d.s, record.slots, buffer.v))))
            [] record.kind = "error" ->
                 LET made == Alloc(s, MakeObject(Intrinsic(s, record.name \o "Prototype"), "error", [data |-> Empty, stackOf |-> record.stackOf]))
                     told == WebMade(d, v.at, [made EXCEPT !.s = IF record.message = Undefined THEN @
                                                                 ELSE SetO(@, made.v, PutProp(O(@, made.v), SV("message"), DataDesc(record.message, TRUE, FALSE, TRUE)))])
                     cause == WebDeserialize(told.d, record.entries[1][2])
                 IN IF record.entries = <<>> THEN told
                    ELSE [told EXCEPT !.d = [cause.d EXCEPT !.s = SetO(@, told.v, PutProp(O(@, told.v), record.entries[1][1], DataDesc(cause.v, TRUE, FALSE, TRUE)))]]
            [] record.kind = "map" -> WebDeserializeMap(Make("MapPrototype", "map", [mapData |-> <<>>]), record.entries, 1, <<>>)
            [] record.kind = "set" -> WebDeserializeSet(Make("SetPrototype", "set", [setData |-> <<>>]), record.entries)
            [] record.kind = "array" -> 
                 WebDeserializeOwn(WebMade(d, v.at, Alloc(s, PutProp(MakeObject(Intrinsic(s, "ArrayPrototype"), "array", [none |-> TRUE]), SV("length"),
                                                                     DataDesc(record.length, TRUE, FALSE, FALSE)))), record.entries, 1)
            [] record.kind = "object" -> WebDeserializeOwn(Of(OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))), record.entries, 1)
            [] record.kind = "platform" ->
                 WebDeserializeSlots(WebMade(d, v.at, WebAlloc(s, record.slots.iface, record.slots)), record.entries)
WebDeserializeMap(r, entries, i, acc) ==
  IF i > Len(entries) THEN [r EXCEPT !.d.s = SetMapData(@, r.v, acc)] ELSE
  LET key == WebDeserialize(r.d, entries[i][1])
      value == WebDeserialize(key.d, entries[i][2])
  IN WebDeserializeMap([r EXCEPT !.d = value.d], entries, i + 1, Append(acc, [key |-> key.v, value |-> value.v]))
WebDeserializeEach(r, items, acc) ==
  IF items = <<>> THEN [d |-> r, v |-> acc] ELSE LET one == WebDeserialize(r, Head(items)) IN WebDeserializeEach(one.d, Tail(items), Append(acc, one.v))
WebDeserializeSet(r, entries) ==
  LET all == WebDeserializeEach(r.d, entries, <<>>) IN [r EXCEPT !.d = [all.d EXCEPT !.s = SetSlots(@, r.v, [setData |-> all.v])]]
WebDeserializeOwn(r, entries, i) ==
  IF i > Len(entries) THEN r ELSE
  LET value == WebDeserialize(r.d, entries[i][2])
      put == SetO(value.d.s, r.v, PutProp(O(value.d.s, r.v), entries[i][1], DataDesc(value.v, TRUE, TRUE, TRUE)))
  IN WebDeserializeOwn([r EXCEPT !.d = [value.d EXCEPT !.s = put]], entries, i + 1)
WebDeserializeSlots(r, entries) ==
  IF entries = <<>> THEN r ELSE
  LET entry == Head(entries)
      all == WebDeserializeEach(r.d, entry.items, <<>>)
  IN WebDeserializeSlots([r EXCEPT !.d = [all.d EXCEPT !.s = SetSlots(@, r.v, (entry.name :> (IF entry.isMany THEN all.v ELSE all.v[1])))]], Tail(entries))

\* Serializes with a list of objects to transfer (§2.7.7), whose value is [value, records, holders], and holders
\* gives the place and the content of each.
WebIsTransferable(s, v) == IsBuffer(s, v, FALSE) \/ WebIs(s, v, "MessagePort") \/ CanvasIsMoved(s, v) \/ CaptureIsMoved(s, v) \/ FrameIsMoved(s, v) \/ WebIs(s, v, "RTCDataChannel") \/ StreamIsTransferable(s, v)
WebSerializeWith(s, value, transfer) == WebSerializeFrom(s, value, transfer, FALSE)
\* StructuredSerializeForStorage (§2.7.5).
WebSerializeStored(s, value) == WebSerializeFrom(s, value, <<>>, TRUE)
WebSerializeFrom(s, value, transfer, isStored) ==
  LET n == Len(transfer)
      start == [WebCloneStart(s, isStored) EXCEPT !.known = [id \in {transfer[i].id : i \in 1..n} |-> CHOOSE i \in 1..n : transfer[i].id = id],
                                        !.records = [i \in 1..n |-> [kind |-> "transferred"]]]
      r == WebSerialize(start, value)
      isBad == (\E i \in 1..n : ~WebIsTransferable(s, transfer[i])) \/ Cardinality(DOMAIN start.known) # n
      isGone == \E i \in 1..n : ~StreamIsTransferable(s, transfer[i]) /\ WebSlotOr(r.s, transfer[i], "detached", FALSE)
  IN IF isBad THEN WebThrow(s, "DataCloneError") ELSE IF IsAbrupt(r) THEN Abrupt(r.s, r.c) ELSE IF isGone THEN WebThrow(r.s, "DataCloneError")
     ELSE LET taken == WebTakeEach(r.s, transfer, <<>>)
          IN IF IsAbrupt(taken) THEN taken ELSE Ok(taken.s, [value |-> Val(r), records |-> r.records, holders |-> Val(taken), from |-> s.realmId])
WebTakeEach(s, transfer, acc) ==
  IF transfer = <<>> THEN Ok(s, acc) ELSE
  LET v == Head(transfer)
      slots == O(s, v).slots
      sent == StreamSend(s, v)
      moved == CanvasSend(s, v)
      played == CaptureSend(s, v)
      raw == FrameSend(s, v)
      channel == ChannelSend(s, v)
  IN IF StreamIsTransferable(s, v) THEN IF IsAbrupt(sent) THEN sent ELSE WebTakeEach(sent.s, Tail(transfer), Append(acc, Val(sent)))
     ELSE IF WebIs(s, v, "MessagePort") THEN WebTakeEach(WebPutPort(SetSlots(s, v, [detached |-> TRUE]), slots.port, [WebPorts(s)[slots.port] EXCEPT !.isEnabled = FALSE]), Tail(transfer), Append(acc, [kind |-> "port", port |-> slots.port]))
     ELSE IF CanvasIsMoved(s, v) THEN IF IsAbrupt(moved) THEN moved ELSE WebTakeEach(moved.s, Tail(transfer), Append(acc, Val(moved)))
     ELSE IF CaptureIsMoved(s, v) THEN IF IsAbrupt(played) THEN played ELSE WebTakeEach(played.s, Tail(transfer), Append(acc, Val(played)))
     ELSE IF FrameIsMoved(s, v) THEN IF IsAbrupt(raw) THEN raw ELSE WebTakeEach(raw.s, Tail(transfer), Append(acc, Val(raw)))
     ELSE IF WebIs(s, v, "RTCDataChannel") THEN IF IsAbrupt(channel) THEN channel ELSE WebTakeEach(channel.s, Tail(transfer), Append(acc, Val(channel)))
     ELSE IF slots.immutable THEN ThrowTypeError(s)
     ELSE IF HasDetachKey(s, v) THEN ThrowTypeError(s)
     ELSE WebTakeEach(DetachArrayBuffer(s, v), Tail(transfer), Append(acc, [kind |-> "arrayBuffer", data |-> slots.data, max |-> slots.max]))
WebReceiveEach(s, holders, acc) ==
  IF holders = <<>> THEN [s |-> s, v |-> acc] ELSE
  LET holder == Head(holders)
      made == IF holder.kind = "port" THEN WebReceivePort(s, holder.port)
              ELSE IF holder.kind \in {"readable", "writable", "transform"} THEN StreamReceive(s, holder)
              ELSE IF holder.kind \in {"bitmap", "offscreen"} THEN CanvasReceive(s, holder) ELSE IF holder.kind = "track" THEN CaptureReceive(s, holder) ELSE IF holder.kind = "raw" THEN FrameReceive(s, holder) ELSE IF holder.kind = "channel" THEN ChannelReceive(s, holder)
              ELSE Alloc(s, MakeObject(Intrinsic(s, "ArrayBufferPrototype"), "arrayBuffer",
                                       [data |-> holder.data, detached |-> FALSE, immutable |-> FALSE, shared |-> FALSE, max |-> holder.max]))
  IN WebReceiveEach(made.s, Tail(holders), Append(acc, made.v))
\* Whether two realms are of one agent cluster (§8.1.2).
WebClusterPage(s, id) == LET worker == WebPageAt(s, id).worker IN IF worker = Absent THEN id ELSE IF worker.kind # "DedicatedWorker" \/ worker.owners = {} THEN id ELSE WebClusterPage(s, CHOOSE owner \in worker.owners : TRUE)
WebSharesCluster(s, one, two) ==
  LET first == WebClusterPage(s, one)
      second == WebClusterPage(s, two)
      from == WebOriginUrl(EnterRealm(s, first))
      to == WebOriginUrl(EnterRealm(s, second))
      home == WebPageAt(s, first)
      away == WebPageAt(s, second)
  IN IF first = second THEN TRUE ELSE IF home.worker # Absent \/ away.worker # Absent \/ home.group # away.group THEN FALSE
     ELSE NavSameOrigin(from, to) \/ (~home.isKeyed /\ ~away.isKeyed /\ WebWriteOrigin(from) # N("null") /\ WebWriteOrigin(to) # N("null") /\ WebSameSite(from, to))
\* The value is [value, transferred].
WebDeserializeWith(s, message) ==
  LET received == WebReceiveEach(s, message.holders, <<>>)
      r == WebDeserialize([s |-> received.s, made |-> received.v, records |-> message.records], message.value)
      hasModule == \E i \in DOMAIN message.records : LET record == message.records[i] IN IF record.kind = "platform" THEN record.slots.iface \in {"Module"} \cup FrameIfaces ELSE record.kind = "sharedBuffer"
      hasForeign == \E i \in DOMAIN message.records : LET record == message.records[i] IN IF record.kind # "platform" THEN FALSE ELSE
                      IF record.slots.iface \in {"FileSystemFileHandle", "FileSystemDirectoryHandle", "CryptoKey"} /\ ~WebIsSecure(s) THEN TRUE ELSE
                      IF record.slots.iface \in {"FileSystemFileHandle", "FileSystemDirectoryHandle"} THEN WebSplitOn(record.slots.key[1], 32)[1] # WebUrlOrigin(WebOriginUrl(s)) ELSE FALSE
      isBound == hasModule \/ \E i \in DOMAIN message.holders : message.holders[i].kind \in {"offscreen", "track", "raw", "channel"}
  IN IF hasForeign THEN WebThrow(received.s, "DataCloneError") ELSE IF isBound /\ ~WebSharesCluster(s, message.from, s.realmId) THEN WebThrow(received.s, "DataCloneError") ELSE Ok(r.d.s, [value |-> r.v, transferred |-> received.v])
WebTransferOf(options) == IF "transfer" \in DOMAIN options THEN options["transfer"] ELSE <<>>
Window_structuredClone(s, this, a) ==
  LET message == WebSerializeWith(s, a[1], WebTransferOf(a[2]))
      r == WebDeserializeWith(message.s, Val(message))
  IN IF IsAbrupt(message) THEN message ELSE Ok(r.s, Val(r).value)
