\* The messaging and diagnostics_channel bindings (node_messaging.cc, node_diagnostics_channel.cc).
\* The state's ports has each port's data by its number, [owner, queue, group], where owner is the MessagePort that has it, or Absent, and
\* queue the messages that wait. Absent in a queue tells the port to close. groups has the ports that send to each other, [name, members].
NodeExport(s, name) == LET r == Get(s, IF s.realmId \in DOMAIN NodeState(s).contexts THEN NodeState(s).contexts[s.realmId].exports ELSE NodeState(s).exports, Str(name)) IN [s |-> r.s, v |-> Val(r)]
\* What Node's own files for each context (per_context) give the context of a vm script, which only a port that moves there needs.
NodeContextExports(s, id) ==
  LET objects == NodeBare(EnterRealm(s, id), <<>>)
      exports == NodeBare(objects.s, <<>>)
      contextual == <<Val(exports), Val(objects), NodeField(s, "util", N("privateSymbols")), NodeState(s).bindings["symbols"]>>
      ready == NodeSet(exports.s, Val(exports), N("primordials"), Val(objects))
      ran == NodeSteps(Ok(ready, Undefined), <<<<N("internal/per_context/primordials"), contextual>>, <<N("internal/per_context/domexception"), contextual>>, <<N("internal/per_context/messageport"), contextual>>>>, 1)
      members == NodeShapes["messaging"].members
      class == NodeMake(ran.s, "WebNode_messaging", "MessagePort", SV("MessagePort"), members[CHOOSE i \in DOMAIN members : members[i][1] = SV("MessagePort")][2])
  IN IF id \in DOMAIN NodeState(s).contexts THEN Ok(s, Undefined) ELSE IF IsAbrupt(ran) THEN ran
     ELSE Ok(EnterRealm(SetNode(class.s, [contexts |-> (id :> [exports |-> Val(exports), port |-> class.v]) @@ NodeState(class.s).contexts]), s.realmId), Undefined)
NodePortClass(s) == IF s.realmId \in DOMAIN NodeState(s).contexts THEN NodeState(s).contexts[s.realmId].port ELSE NodeField(s, "messaging", N("MessagePort"))
NodeInContextOf(s, v, Do(_)) == LET r == Do(EnterRealm(s, Slots(s, v).context)) IN [r EXCEPT !.s = EnterRealm(@, s.realmId)]
NodeDetachPort(s, v) ==
  LET id == Slots(s, v).port
      closed == SetSlots(NodeCloseHandle(s, v, Undefined), v, [port |-> Absent])
  IN IF id = Absent THEN s ELSE NodePutPort(closed, id, [owner |-> Absent])
Node_messaging_moveMessagePortToContext(s, this, a) ==
  LET v == Arg(a, 1)
      holder == Arg(a, 2)
      isContext == IF IsObject(holder) THEN IsObject(NodeHidden(s, holder, "contextify_context_private_symbol")) ELSE FALSE
      id == NodeContextOf(s, holder).context
      filled == NodeContextExports(s, id)
      port == Slots(s, v).port
      moved == NodeNewPort(EnterRealm(NodeDetachPort(filled.s, v), id), port)
  IN IF ~NodeIsPort(s, v) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"port\" argument must be a MessagePort instance"))
     ELSE IF Slots(s, v).handle # "open" THEN NodeThrow(s, "Error", N("ERR_CLOSED_MESSAGE_PORT"), N("Cannot send data on closed MessagePort"))
     ELSE IF ~isContext THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("Invalid context argument"))
     ELSE IF IsAbrupt(filled) THEN filled ELSE [moved EXCEPT !.s = EnterRealm(@, s.realmId)]
NodeValue_messaging_DOMException(s) == NodeExport(s, N("DOMException"))
NodeValue_messaging_QuotaExceededError(s) == NodeExport(s, N("QuotaExceededError"))
Node_messaging_exposeLazyDOMExceptionProperty(s, this, a) ==
  LET class == NodeExport(s, N("DOMException")) IN Ok(SetO(class.s, a[1], PutProp(O(class.s, a[1]), SV("DOMException"), DataDesc(class.v, TRUE, FALSE, TRUE))), Undefined)
NodeDataClone(s, message) ==
  LET class == NodeExport(s, N("DOMException"))
      made == Construct(class.s, class.v, <<Str(message), SV("DataCloneError")>>, class.v)
  IN IF IsAbrupt(made) THEN made ELSE ThrowValue(made.s, Val(made))

\* What V8 and Node do with each object: a host's own object clones, moves with the transfer list or does neither.
NodeModeOf(s, v) ==
  LET slots == Slots(s, v)
      own == OrdinaryGetOwnProperty(O(s, v), NodeSymbol("transfer_mode_private_symbol"))
  IN IF "port" \in DOMAIN slots THEN IF slots.port = Absent \/ slots.handle # "open" THEN 0 ELSE 1
     ELSE IF "isReading" \in DOMAIN slots /\ "closing" \in DOMAIN slots THEN IF slots.isReading \/ slots.closing # Absent THEN 0 ELSE 1
     ELSE IF "mode" \in DOMAIN slots THEN slots.mode ELSE IF DOMAIN slots \cap {"keyHandle", "cryptoHandle"} # {} THEN 2 ELSE IF "certificate" \in DOMAIN slots THEN (IF own = Absent THEN 2 ELSE IF (NodeInt(own.value) \div 2) % 2 = 0 THEN 0 ELSE 2) ELSE IF own = Absent THEN 0 ELSE NodeInt(own.value)
NodeIsTransferable(s, v) == IF O(s, v).class \notin {"ordinary", "error"} THEN FALSE ELSE OrdinaryGetOwnProperty(O(s, v), NodeSymbol("transfer_mode_private_symbol")) # Absent
NodeCloneText(s, v) == LET text == Node_errors_noSideEffectsToString(s, Undefined, <<v>>) IN [s |-> text.s, units |-> Val(text).value \o N(" could not be cloned.")]
NodeRefuseClone(r, message) == WebCloneWith(r, NodeDataClone(r.s, message))
NodeCloneError(r, v) ==
  LET slots == IF IsObject(v) THEN Slots(r.s, v) ELSE <<>>
      buffer == IF "buffer" \in DOMAIN slots THEN slots.buffer ELSE v
      isDetached == IF NodeHasSlot(r.s, buffer, "detached") THEN Slots(r.s, buffer).detached ELSE FALSE
      text == NodeCloneText(r.s, v)
  IN IF isDetached THEN NodeRefuseClone(r, N("An ArrayBuffer is detached and could not be cloned.")) ELSE NodeRefuseClone([r EXCEPT !.s = text.s], text.units)
NodeHostClone(r, v) ==
  LET o == O(r.s, v)
      mode == NodeModeOf(r.s, v)
  IN IF v = NodeState(r.s).envObject THEN WebSerializeOwn(WebCloneAdd(r, v, [kind |-> "object", entries |-> <<>>]), Len(r.records) + 1, v)
     ELSE IF SerIsHost(o.slots) \/ NodeIsTransferable(r.s, v)
     THEN IF mode = 0 THEN NodeRefuseClone(r, N("Cannot clone object of unsupported type."))
          ELSE IF mode % 2 = 1 THEN NodeRefuseClone(r, N("Object that needs transfer was found in message but not listed in transferList"))
          ELSE WebCloneAdd(r, v, [kind |-> "host", what |-> "clone", target |-> v])
     ELSE IF o.class = "error" THEN NodeCloneFailure(r, v)
     ELSE IF o.class = "arrayBuffer" THEN IF o.slots.shared THEN WebCloneAdd(r, v, [kind |-> "host", what |-> "memory", owner |-> NodeOwnerOf(r.s, v)]) ELSE Absent
     ELSE Absent
\* An error's clone keeps its message, cause and stack.
NodeCloneFailure(r, v) ==
  LET n == Len(r.records) + 1
      message == OrdinaryGetOwnProperty(O(r.s, v), SV("message"))
      cause == OrdinaryGetOwnProperty(O(r.s, v), SV("cause"))
      IsData(desc) == IF desc = Absent THEN FALSE ELSE IsDataDescriptor(desc)
      name == Get(r.s, v, SV("name"))
      named == ToStr(name.s, Val(name))
      text == IF IsData(message) THEN ToStr(named.s, message.value) ELSE Ok(named.s, Undefined)
      stack == Get(text.s, v, SV("stack"))
      known == {one \in DOMAIN WebErrorNames : WebErrorNames[one] = Val(named)}
      record == [kind |-> "host", what |-> "error", name |-> IF known = {} THEN "Error" ELSE CHOOSE one \in known : TRUE, message |-> Val(text), stack |-> Val(stack), cause |-> Absent]
      added == WebCloneAdd([r EXCEPT !.s = stack.s], v, record)
      caused == WebSerialize(added, cause.value)
  IN IF IsAbrupt(name) THEN WebCloneWith(r, name) ELSE IF IsAbrupt(named) THEN WebCloneWith(r, named) ELSE IF IsAbrupt(text) THEN WebCloneWith(r, text)
     ELSE IF IsAbrupt(stack) THEN WebCloneWith(r, stack) ELSE IF ~IsData(cause) THEN added ELSE IF IsAbrupt(caused) THEN caused
     ELSE [caused EXCEPT !.records[n].cause = Val(caused), !.c = NormalCompletion(WebCloneAt(n))]
NodeHostRestore(d, at, record) ==
  LET fns == O(d.s, Intrinsic(d.s, "ErrorPrototype")).slots
      made == Alloc(d.s, PutProp(MakeObject(Intrinsic(d.s, record.name \o "Prototype"), "error", [data |-> Empty, stack |-> record.stack]),
                                 SV("stack"), AccessorDesc(fns.stackGet, fns.stackSet, FALSE, TRUE)))
      o == IF record.message = Undefined THEN O(made.s, made.v) ELSE PutProp(O(made.s, made.v), SV("message"), DataDesc(record.message, TRUE, FALSE, TRUE))
      r == WebMade(d, at, [made EXCEPT !.s = SetO(@, made.v, o)])
      cause == WebDeserialize(r.d, record.cause)
  IN IF record.what # "error" THEN Assert(FALSE, "tla-ts can't restore a clone before Node makes it") ELSE IF record.cause = Absent THEN r
     ELSE [r EXCEPT !.d = [cause.d EXCEPT !.s = SetO(@, r.v, PutProp(O(@, r.v), SV("cause"), DataDesc(cause.v, TRUE, FALSE, TRUE)))]]

\* The checks of a transfer list (Message::Serialize), as Ok(s, the places of what moves).
NodeCheckTransfer(s, done, v, source) ==
  LET slots == Slots(s, v)
      isBuffer == O(s, v).class = "arrayBuffer"
      isHost == SerIsHost(slots) \/ NodeIsTransferable(s, v)
  IN IF ~IsObject(v) THEN NodeDataClone(s, N("Found invalid value in transferList."))
     ELSE IF OrdinaryGetOwnProperty(O(s, v), NodeSymbol("untransferable_object_private_symbol")) # Absent THEN NodeDataClone(s, N("Cannot transfer object of unsupported type."))
     ELSE IF isBuffer /\ (IF isBuffer THEN ~slots.shared ELSE FALSE)
     THEN IF slots.detached \/ slots.immutable THEN NodeDataClone(s, N("Cannot transfer object of unsupported type."))
          ELSE IF v \in Range(done) THEN NodeDataClone(s, N("Transfer list contains duplicate ArrayBuffer")) ELSE Ok(s, Append(done, v))
     ELSE IF v = source THEN NodeDataClone(s, N("Transfer list contains source port"))
     ELSE IF ~isHost THEN NodeDataClone(s, N("Found invalid value in transferList."))
     ELSE IF "port" \in DOMAIN slots /\ NodeModeOf(s, v) = 0 THEN NodeDataClone(s, N("MessagePort in transfer list is already detached"))
     ELSE IF v \in Range(done) THEN NodeDataClone(s, N("Transfer list contains duplicate ") \o ConstructorName(s, v))
     ELSE IF NodeModeOf(s, v) # 1 THEN NodeDataClone(s, N("Found invalid value in transferList.")) ELSE Ok(s, Append(done, v))
\* What moves with the objects of the list, such as the port of a stream.
NodeNestedTransfers(s, done, i) ==
  LET v == done[i]
      isAsked == IF i > Len(done) THEN FALSE ELSE NodeIsTransferable(s, v)
      method == Get(s, v, NodeSymbol("messaging_transfer_list_symbol"))
      listed == Call(method.s, Val(method), v, <<>>)
      values == CreateListFromArrayLike(listed.s, Val(listed), "all")
      hosts == SelectSeq(Val(values), LAMBDA one : IF IsObject(one) THEN SerIsHost(Slots(values.s, one)) \/ NodeIsTransferable(values.s, one) ELSE FALSE)
  IN IF i > Len(done) THEN Ok(s, done) ELSE IF ~isAsked THEN NodeNestedTransfers(s, done, i + 1)
     ELSE IF IsAbrupt(method) THEN method ELSE IF ~IsCallable(s, Val(method)) THEN NodeNestedTransfers(method.s, done, i + 1)
     ELSE IF IsAbrupt(listed) THEN listed ELSE IF Val(IsArray(listed.s, Val(listed))) # True THEN NodeNestedTransfers(listed.s, done, i + 1)
     ELSE IF IsAbrupt(values) THEN values ELSE IF Range(hosts) \cap Range(done) # {} THEN NodeDataClone(values.s, N("The transfer list is invalid."))
     ELSE NodeNestedTransfers(values.s, done \o hosts, i + 1)
\* A message, [value, records], or Absent where an object gives nothing to send.
NodeSerialize(s, value, transfer, source) ==
  LET checked == WebFold(LAMBDA got, v : IF IsAbrupt(got) THEN got ELSE NodeCheckTransfer(got.s, Val(got), v, source), Ok(s, <<>>), transfer)
      nested == NodeNestedTransfers(checked.s, Val(checked), 1)
      moved == Val(nested)
      isGone == [i \in DOMAIN moved |-> SerIsHost(Slots(nested.s, moved[i])) /\ NodeModeOf(nested.s, moved[i]) = 0]
      start == [WebCloneStart(nested.s) EXCEPT !.known = [id \in {moved[i].id : i \in {n \in DOMAIN moved : ~isGone[n]}} |-> CHOOSE i \in DOMAIN moved : moved[i].id = id],
                                               !.records = [i \in DOMAIN moved |-> [kind |-> "host", what |-> "transfer", target |-> moved[i]]]]
      r == WebSerialize(start, value)
      root == Val(r)
      sent == NodeSendHosts(WebFold(LAMBDA got, i : NodeSendBuffer(got, i), r, [i \in DOMAIN moved |-> i]), 1)
  IN IF IsAbrupt(checked) THEN checked ELSE IF IsAbrupt(nested) THEN nested ELSE IF IsAbrupt(r) THEN Abrupt(r.s, r.c)
     ELSE IF IsAbrupt(sent) THEN Abrupt(sent.s, sent.c) ELSE Ok(sent.s, IF Val(sent) = Absent THEN Absent ELSE [value |-> root, records |-> sent.records])
NodeSendBuffer(r, i) ==
  LET v == r.records[i].target
      slots == Slots(r.s, v)
  IN IF O(r.s, v).class # "arrayBuffer" THEN r ELSE [r EXCEPT !.s = DetachArrayBuffer(@, v), !.records[i] = [kind |-> "host", what |-> "buffer", data |-> slots.data, max |-> slots.max]]
NodeSendHosts(r, i) ==
  LET record == r.records[i]
      sent == NodeSendHost(r, i, record)
  IN IF i > Len(r.records) THEN [r EXCEPT !.c = NormalCompletion(Undefined)] ELSE IF record.kind # "host" THEN NodeSendHosts(r, i + 1)
     ELSE IF record.what \notin {"transfer", "clone"} THEN NodeSendHosts(r, i + 1)
     ELSE IF IsAbrupt(sent) \/ Val(sent) = Absent THEN sent ELSE NodeSendHosts(sent, i + 1)
NodeSendHost(r, i, record) ==
  LET v == record.target
      slots == Slots(r.s, v)
      method == Get(r.s, v, NodeSymbol(IF record.what = "clone" THEN "messaging_clone_symbol" ELSE "messaging_transfer_symbol"))
      given == Call(method.s, Val(method), v, <<>>)
      data == Get(given.s, Val(given), SV("data"))
      info == Get(data.s, Val(given), SV("deserializeInfo"))
      text == ToStr(info.s, Val(info))
      written == WebSerialize([r EXCEPT !.s = text.s], Val(data))
      Nothing(state) == [r EXCEPT !.s = state, !.c = NormalCompletion(Absent)]
  IN IF (IF "port" \in DOMAIN slots THEN slots.port = Absent ELSE FALSE) THEN Nothing(r.s)
     ELSE IF "port" \in DOMAIN slots THEN [r EXCEPT !.s = NodeDetachPort(@, v), !.records[i] = [kind |-> "host", what |-> "port", port |-> slots.port], !.c = NormalCompletion(Undefined)]
     ELSE IF "fd" \in DOMAIN slots THEN [r EXCEPT !.s = SetSlots(@, v, [fd |-> 0 - 1, closing |-> Undefined]), !.records[i] = [kind |-> "host", what |-> "file", fd |-> slots.fd], !.c = NormalCompletion(Undefined)]
     ELSE IF "keyHandle" \in DOMAIN slots THEN [r EXCEPT !.records[i] = [kind |-> "host", what |-> "key", key |-> Slots(r.s, slots.keyHandle)], !.c = NormalCompletion(Undefined)]
     ELSE IF "certificate" \in DOMAIN slots THEN [r EXCEPT !.records[i] = [kind |-> "host", what |-> "certificate", chain |-> slots.certificate], !.c = NormalCompletion(Undefined)]
     ELSE IF "cryptoHandle" \in DOMAIN slots THEN NodeSendCryptoKey(r, i, slots, WebSerialize(r, slots.algorithm))
     ELSE IF SerIsHost(slots) THEN [r EXCEPT !.records[i] = [kind |-> "host", what |-> "shared", slots |-> slots], !.c = NormalCompletion(Undefined)]
     ELSE IF IsAbrupt(method) THEN WebCloneWith(r, method) ELSE IF ~IsCallable(r.s, Val(method)) THEN Nothing(method.s)
     ELSE IF IsAbrupt(given) THEN WebCloneWith(r, given) ELSE IF ~IsObject(Val(given)) THEN Nothing(given.s)
     ELSE IF IsAbrupt(data) THEN WebCloneWith(r, data) ELSE IF IsAbrupt(info) THEN WebCloneWith(r, info) ELSE IF IsAbrupt(text) THEN WebCloneWith(r, text)
     ELSE IF IsAbrupt(written) THEN written
     ELSE [written EXCEPT !.records[i] = [kind |-> "host", what |-> "object", info |-> Val(text), data |-> Val(written)], !.c = NormalCompletion(Undefined)]
NodeSendCryptoKey(r, i, slots, written) ==
  LET sent == [kind |-> "host", what |-> "cryptoKey", key |-> Slots(r.s, slots.cryptoHandle), data |-> Val(written), uses |-> slots.usages, isExtractable |-> slots.isExtractable,
               secondary |-> IF IsObject(slots.secondary) THEN Slots(r.s, slots.secondary) ELSE Absent, seed |-> IF IsObject(slots.seed) THEN WebSourceBytes(r.s, slots.seed) ELSE Absent]
  IN IF IsAbrupt(written) THEN written ELSE [written EXCEPT !.records[i] = sent, !.c = NormalCompletion(Undefined)]
\* The receiver's key of a message. That of Web Crypto gets its algorithm later.
NodeReceiveKey(s, record) ==
  LET loaded == Call(s, NodeState(s).loaders[2], Undefined, <<SV("internal/crypto/keys")>>)
      handle == NodeKeyHandle(loaded.s, record.key)
      other == IF record.what = "key" THEN handle ELSE IF record.secondary = Absent THEN [s |-> handle.s, v |-> Undefined] ELSE NodeKeyHandle(handle.s, record.secondary)
      seed == IF record.what = "key" THEN handle ELSE IF record.seed = Absent THEN [s |-> other.s, v |-> Undefined] ELSE NodeBuffer(other.s, record.seed)
      class == NodeKept(seed.s, IF record.what = "cryptoKey" THEN "cryptoKeyClass" ELSE <<"secretKeyClass", "publicKeyClass", "privateKeyClass">>[record.key.type + 1])
  IN IF IsAbrupt(loaded) THEN loaded ELSE Construct(seed.s, class, IF record.what = "key" THEN <<handle.v>> ELSE <<handle.v, Undefined, record.uses, record.isExtractable, other.v, seed.v>>, class)
NodeHasTransfers(message) == \E i \in DOMAIN message.records : NodeIsSentObject(message.records[i])
NodeIsSentObject(record) == IF record.kind = "host" THEN record.what \in {"port", "file", "shared", "object", "key", "cryptoKey", "certificate"} ELSE FALSE
\* The message's value and the list of its ports, which is undefined where the message has no objects of the host, as Ok(s, [value, ports]).
NodeDeserialize(s, message) ==
  LET made == WebFold(LAMBDA got, i : NodeReceiveHost(got, i, message.records[i]), [s |-> s, c |-> NormalCompletion(Undefined), made |-> <<>>, ports |-> <<>>], [i \in DOMAIN message.records |-> i])
      r == WebDeserialize([s |-> made.s, made |-> made.made, records |-> message.records], message.value)
      finished == WebFold(LAMBDA got, i : NodeFinishHost(got, i, message.records[i]), [s |-> r.d.s, c |-> NormalCompletion(Undefined), d |-> r.d], [i \in DOMAIN message.records |-> i])
      list == CreateArrayFromList(finished.s, made.ports)
  IN IF IsAbrupt(made) THEN Abrupt(made.s, made.c) ELSE IF IsAbrupt(finished) THEN Abrupt(finished.s, finished.c)
     ELSE IF NodeHasTransfers(message) THEN Ok(list.s, [value |-> r.v, ports |-> Val(list)]) ELSE Ok(finished.s, [value |-> r.v, ports |-> Undefined])
NodeReceiveHost(got, i, record) ==
  LET s == got.s
      buffer == Alloc(s, MakeObject(Intrinsic(s, "ArrayBufferPrototype"), "arrayBuffer", [data |-> record.data, detached |-> FALSE, immutable |-> FALSE, shared |-> FALSE, max |-> record.max]))
      port == NodeNewPort(s, record.port)
      file == NodeFileHandle(s, record.fd)
      lost == NodeThrow(s, "Error", N("ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE"), N("A message object could not be deserialized successfully in the target vm.Context"))
      shared == IF s.realmId # 1 /\ "entries" \in DOMAIN record.slots THEN lost ELSE NodeShareHandle(s, record.slots)
      object == IF s.realmId # 1 THEN lost ELSE Call(s, NodeKept(s, "createClone"), Null, <<record.info>>)
      key == IF s.realmId # 1 THEN lost ELSE IF record.what = "certificate" THEN NodeReceiveCertificate(s, record) ELSE NodeReceiveKey(s, record)
      memory == NodeShareBuffer(s, record.owner)
      Made(state, v) == [got EXCEPT !.s = state, !.made = (i :> v) @@ @]
  IN IF IsAbrupt(got) \/ record.kind # "host" THEN got
     ELSE CASE record.what = "buffer" -> Made(buffer.s, buffer.v)
            [] record.what = "memory" -> Made(memory.s, memory.v)
            [] record.what = "port" -> IF IsAbrupt(port) THEN [got EXCEPT !.s = port.s, !.c = port.c] ELSE [Made(port.s, Val(port)) EXCEPT !.ports = Append(@, Val(port))]
            [] record.what = "file" -> Made(file.s, Val(file))
            [] record.what = "shared" -> IF IsAbrupt(shared) THEN [got EXCEPT !.s = shared.s, !.c = shared.c] ELSE Made(shared.s, Val(shared))
            [] record.what \in {"key", "cryptoKey", "certificate"} -> IF IsAbrupt(key) THEN [got EXCEPT !.s = key.s, !.c = key.c] ELSE Made(key.s, Val(key))
            [] record.what = "object" -> IF IsAbrupt(object) THEN [got EXCEPT !.s = object.s, !.c = object.c] ELSE Made(object.s, Val(object))
            [] OTHER -> got
NodeFinishHost(got, i, record) ==
  LET data == WebDeserialize([got.d EXCEPT !.s = got.s], record.data)
      v == got.d.made[i]
      method == Get(data.d.s, v, NodeSymbol("messaging_deserialize_symbol"))
      told == Call(method.s, Val(method), v, <<data.v>>)
      Left(r) == [s |-> r.s, c |-> r.c, d |-> data.d]
  IN IF IsAbrupt(got) \/ ~NodeIsSentObject(record) THEN got
     ELSE IF record.what = "cryptoKey" THEN Left(Ok(SetSlots(data.d.s, v, [algorithm |-> data.v]), Undefined)) ELSE IF record.what # "object" THEN got
     ELSE IF IsAbrupt(method) \/ ~IsCallable(method.s, Val(method)) THEN Left(method) ELSE Left(told)

\* The transfer list of an argument, a list or the member transfer of an object, as Ok(s, values).
NodeTransferList(s, v) ==
  LET listed == NodeReadIterable(s, v)
      option == Get(listed.s, v, SV("transfer"))
      given == NodeReadIterable(option.s, Val(option))
      Refuse(state, message) == NodeThrow(state, "TypeError", N("ERR_INVALID_ARG_TYPE"), message)
  IN IF v \in {Undefined, Null} THEN Ok(s, <<>>) ELSE IF ~IsObject(v) THEN Refuse(s, N("Optional transferList argument must be an iterable"))
     ELSE IF IsAbrupt(listed) \/ Val(listed) # Absent THEN listed ELSE IF IsAbrupt(option) THEN option ELSE IF Val(option) = Undefined THEN Ok(option.s, <<>>)
     ELSE IF IsAbrupt(given) \/ Val(given) # Absent THEN given ELSE Refuse(given.s, N("Optional options.transfer argument must be an iterable"))
NodeReadIterable(s, v) ==
  LET method == Get(s, v, SymIterator)
      iterator == GetIteratorFromMethod(method.s, v, Val(method))
  IN IF ~IsObject(v) THEN Ok(s, Absent) ELSE IF O(s, v).class = "array" THEN CreateListFromArrayLike(s, v, "all")
     ELSE IF IsAbrupt(method) THEN method ELSE IF ~IsCallable(s, Val(method)) THEN Ok(method.s, Absent)
     ELSE IF IsAbrupt(iterator) THEN iterator ELSE IteratorToList(iterator.s, Val(iterator), <<>>)
Node_messaging_structuredClone(s, this, a) ==
  LET option == Get(s, a[2], SV("transfer"))
      list == CreateListFromArrayLike(option.s, Val(option), "all")
      message == NodeSerialize(list.s, a[1], Val(list), Absent)
      r == NodeDeserialize(message.s, Val(message))
  IN IF IsAbrupt(option) THEN option ELSE IF IsAbrupt(list) THEN list ELSE IF IsAbrupt(message) THEN message
     ELSE IF Val(message) = Absent THEN Ok(message.s, Undefined) ELSE IF IsAbrupt(r) THEN r ELSE Ok(r.s, Val(r).value)

NodePortOf(s, id) == NodeState(s).ports[id]
NodePutPort(s, id, fields) == SetNode(s, [ports |-> [NodeState(s).ports EXCEPT ![id] = fields @@ @]])
\* A new MessagePort, of the data that it gets, or with data of its own.
NodeNewPort(s, id) ==
  LET n == IF id = Absent THEN Len(NodeState(s).ports) + 1 ELSE id
      s1 == IF id = Absent THEN SetNode(s, [ports |-> Append(NodeState(s).ports, [owner |-> Absent, queue |-> <<>>, group |-> 0])]) ELSE s
      made == NodeHandle(s1, NodePortClass(s), N("MESSAGEPORT"), [port |-> n, context |-> s.realmId, isActive |-> TRUE, isReferenced |-> FALSE, isReceiving |-> FALSE, isTold |-> FALSE])
      v == Val(made)
      s2 == NodePutPort(made.s, n, [owner |-> v])
      init == Get(s2, v, NodeSymbol("oninit"))
      told == IF IsAbrupt(init) \/ ~IsCallable(init.s, Val(init)) THEN init ELSE Call(init.s, Val(init), v, <<>>)
  IN IF IsAbrupt(made) THEN made ELSE IF IsAbrupt(told) THEN [told EXCEPT !.s = NodeCloseHandle(@, v, Undefined)] ELSE Ok(IF id = Absent THEN told.s ELSE NodePortTell(told.s, v), v)
NodeEntangle(s, name, ids) ==
  LET groups == NodeState(s).groups
      found == {g \in DOMAIN groups : name # <<>> /\ groups[g].name = name /\ groups[g].process = NodeProcessOf(s)}
      g == IF found = {} THEN Len(groups) + 1 ELSE CHOOSE one \in found : TRUE
      s1 == SetNode(s, [groups |-> IF found = {} THEN Append(groups, [name |-> name, members |-> ids, process |-> NodeProcessOf(s)]) ELSE [groups EXCEPT ![g].members = @ \o ids]])
  IN WebFold(LAMBDA state, id : NodePutPort(state, id, [group |-> g]), s1, ids)
NodeDisentangle(s, id) ==
  LET g == NodePortOf(s, id).group
      group == NodeState(s).groups[g]
      members == SelectSeq(group.members, LAMBDA one : one # id)
      s1 == SetNode(NodePutPort(s, id, [group |-> 0]), [groups |-> [NodeState(s).groups EXCEPT ![g].members = members]])
      s2 == NodePortAdd(s1, id, Absent)
  IN IF g = 0 THEN s ELSE IF Len(members) = 1 /\ group.name = <<>> THEN NodePortAdd(s2, members[1], Absent) ELSE s2
NodePortAdd(s, id, message) ==
  LET port == NodePortOf(s, id)
      s1 == NodePutPort(s, id, [queue |-> Append(port.queue, message)])
  IN IF port.owner = Absent THEN s1 ELSE NodePortTell(s1, port.owner)
NodePortTell(s, v) == IF Slots(s, v).handle # "open" \/ Slots(s, v).isTold THEN s ELSE NodeTellProcess(SetSlots(s, v, [isTold |-> TRUE]), Slots(s, v).process, [kind |-> "port", port |-> v])
NodePortClosed(s, v) ==
  LET id == Slots(s, v).port IN IF id = Absent THEN s
  ELSE WebFold(NodeDropMessage, NodeDisentangle(NodePutPort(SetSlots(s, v, [port |-> Absent]), id, [owner |-> Absent, queue |-> <<>>]), id), NodePortOf(s, id).queue)
\* A pass over the ports that something told, in the order they were made (uv__async_io). One told in the pass runs in it if its turn is still to
\* come, and in the next pass otherwise. told is Absent where no pass is due.
NodeTell(s, v) ==
  LET told == NodeState(s).told IN IF told = Absent THEN NodeLater(SetNode(s, [told |-> <<v>>]), 0, [kind |-> "ports"]) ELSE SetNode(s, [told |-> Append(told, v)])
NodeRunPorts(s, last) ==
  LET told == NodeState(s).told
      later == {v \in Range(told) : v.id > last}
      next == CHOOSE v \in later : \A other \in later : v.id <= other.id
  IN IF IsExiting(s) THEN s ELSE IF told = <<>> THEN SetNode(s, [told |-> Absent]) ELSE IF later = {} THEN NodeLater(s, 0, [kind |-> "ports"])
     ELSE NodeRunPorts(NodeRunPort(SetNode(s, [told |-> SelectSeq(told, LAMBDA v : v # next)]), next), next.id)
NodeRunPort(s, v) ==
  LET s1 == SetSlots(s, v, [isTold |-> FALSE])
      waiting == Len(NodePortOf(s, Slots(s, v).port).queue)
  IN IF NodeModeOf(s, v) = 0 THEN s1 ELSE NodeInContextOf(s1, v, LAMBDA state : [s |-> NodeReadPort(state, v, FALSE, IF waiting > 1000 THEN waiting ELSE 1000)]).s
\* Takes the next message of a port, as [s, kind, r], where kind is none, message or error.
NodeTakeMessage(s, v, isForced) ==
  LET slots == Slots(s, v)
      queue == NodePortOf(s, slots.port).queue
      s1 == NodePutPort(s, slots.port, [queue |-> Tail(queue)])
      r == NodeDeserialize(s1, Head(queue))
  IN IF queue = <<>> THEN [s |-> s, kind |-> "none"] ELSE IF Head(queue) = Absent THEN [s |-> NodeCloseHandle(s1, v, Undefined), kind |-> "none"]
     ELSE IF ~isForced /\ ~slots.isReceiving THEN [s |-> s, kind |-> "none"] ELSE [s |-> IF IsAbrupt(r) THEN NodeDropMessage(r.s, Head(queue)) ELSE r.s, kind |-> IF IsAbrupt(r) THEN "error" ELSE "message", r |-> r]
NodeReadPort(s, v, isForced, left) ==
  LET got == NodeTakeMessage(s, v, isForced)
      emit == NodeExport(got.s, N("emitMessage"))
      told == NodeCallWith(emit.s, v, emit.v, IF got.kind = "error" THEN <<got.r.c.value, Undefined, SV("messageerror")>> ELSE <<Val(got.r).value, Val(got.r).ports, SV("message")>>)
  IN IF IsExiting(s) THEN s ELSE IF Slots(s, v).port = Absent THEN s ELSE IF left = 0 THEN NodePortTell(s, v)
     ELSE IF got.kind = "none" THEN got.s ELSE IF got.kind = "message" THEN NodeReadPort(NodeSpend(told.s), v, isForced, left - 1)
     ELSE IF IsExiting(told.s) \/ Slots(told.s, v).port = Absent THEN told.s ELSE NodePortTell(told.s, v)

NodeBases_messaging_MessagePort == <<"Handle", "Async">>
Node_messaging_MessagePort_new(s, nt, a) == NodeThrow(s, "TypeError", N("ERR_CONSTRUCT_CALL_INVALID"), N("Constructor cannot be called"))
Node_messaging_MessageChannel_new(s, nt, a) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [none |-> TRUE])
      first == NodeNewPort(made.s, Absent)
      second == NodeNewPort(first.s, Absent)
      joined == NodeEntangle(second.s, <<>>, <<Slots(second.s, Val(first)).port, Slots(second.s, Val(second)).port>>)
  IN IF ~IsConstructor(s, nt) THEN NodeThrow(s, "TypeError", N("ERR_CONSTRUCT_CALL_REQUIRED"), N("Class constructor MessageChannel cannot be invoked without `new`"))
     ELSE IF IsAbrupt(made) THEN made ELSE IF IsAbrupt(first) THEN first ELSE IF IsAbrupt(second) THEN second
     ELSE Ok(NodeGive(joined, Val(made), <<<<N("port1"), Val(first)>>, <<N("port2"), Val(second)>>>>), Val(made))
Node_messaging_broadcastChannel(s, this, a) ==
  LET made == NodeNewPort(s, Absent) IN IF IsAbrupt(made) THEN made ELSE Ok(NodeEntangle(made.s, a[1].value, <<Slots(made.s, Val(made)).port>>), Val(made))
NodeIsPort(s, v) == NodeHasSlot(s, v, "port")
Node_messaging_MessagePort_postMessage(s, this, a) ==
  LET list == NodeTransferList(s, Arg(a, 2))
      sent == NodeSerialize(list.s, a[1], Val(list), this)
      id == Slots(sent.s, this).port
      port == NodePortOf(sent.s, id)
      members == NodeState(sent.s).groups[port.group].members
      others == SelectSeq(members, LAMBDA one : one # id)
      moved == Range(NodeSentPorts(Val(sent)))
      Send(state, one) == IF one \in moved THEN NodeWarn(NodeDropMessage(state, Val(sent)), N("The target port was posted to itself, and the communication channel was lost")) ELSE NodePortAdd(state, one, Val(sent))
  IN IF Len(a) = 0 THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("Not enough arguments to MessagePort.postMessage"))
     ELSE IF IsAbrupt(list) THEN list ELSE IF IsAbrupt(sent) THEN sent ELSE IF Val(sent) = Absent THEN Ok(sent.s, Undefined)
     ELSE IF id = Absent \/ Slots(s, this).handle # "open" THEN Ok(NodeDropMessage(sent.s, Val(sent)), Undefined) ELSE IF port.group = 0 THEN Ok(NodeDropMessage(sent.s, Val(sent)), Undefined)
     ELSE IF others = <<>> THEN Ok(NodeDropMessage(sent.s, Val(sent)), False) ELSE IF Len(members) > 2 /\ NodeHasTransfers(Val(sent)) THEN Ok(sent.s, Undefined)
     ELSE Ok(WebFold(Send, sent.s, others), True)
NodeSentPorts(message) == ConcatMap(message.records, LAMBDA one : IF one.kind # "host" THEN <<>> ELSE IF one.what = "port" THEN <<one.port>> ELSE <<>>)
\* The ports and files of a message that nobody gets close.
NodeDropMessage(s, message) ==
  LET files == SelectSeq(message.records, LAMBDA one : IF one.kind = "host" THEN one.what = "file" ELSE FALSE)
  IN IF message = Absent THEN s ELSE WebFold(NodeDisentangle, WebFold(LAMBDA state, one : NodeCloseFd(state, one.fd).s, s, files), NodeSentPorts(message))
NodeWarn(s, text) ==
  LET process == NodeState(s).process
      emit == Get(s, process, SV("emitWarning"))
  IN Call(emit.s, Val(emit), process, <<Str(text)>>).s
Node_messaging_MessagePort_start(s, this, a) ==
  LET slots == Slots(s, this)
      s1 == SetSlots(s, this, [isReceiving |-> TRUE])
  IN IF ~NodeIsPort(s, this) THEN Ok(s, Undefined) ELSE IF slots.port = Absent THEN Ok(s, Undefined)
     ELSE Ok(IF NodePortOf(s, slots.port).queue = <<>> THEN s1 ELSE NodePortTell(s1, this), Undefined)
Node_messaging_stopMessagePort(s, this, a) == Ok(IF NodeIsPort(s, a[1]) THEN SetSlots(s, a[1], [isReceiving |-> FALSE]) ELSE s, Undefined)
Node_messaging_drainMessagePort(s, this, a) ==
  Ok(IF ~NodeIsPort(s, a[1]) THEN s ELSE IF NodeModeOf(s, a[1]) = 0 THEN s ELSE NodeInContextOf(s, a[1], LAMBDA state : [s |-> NodeReadPort(state, a[1], TRUE, 0 - 1)]).s, Undefined)
Node_messaging_receiveMessageOnPort(s, this, a) ==
  LET v == Arg(a, 1)
      got == NodeInContextOf(s, v, LAMBDA state : NodeTakeMessage(state, v, TRUE))
      isPort == IF NodeIsPort(s, v) THEN TRUE ELSE IF IsObject(v) THEN InstanceofOperator(s, v, NodeField(s, "messaging", N("MessagePort"))).c.value = True ELSE FALSE
  IN IF NodeState(s).isPolling THEN Assert(FALSE, "tla-ts can't run a loop that waits for a message")
     ELSE IF ~isPort THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"port\" argument must be a MessagePort instance"))
     ELSE IF ~NodeIsPort(s, v) THEN Ok(s, NodeSymbol("no_message_symbol")) ELSE IF Slots(s, v).port = Absent THEN Ok(s, NodeSymbol("no_message_symbol"))
     ELSE IF got.kind = "none" THEN Ok(got.s, NodeSymbol("no_message_symbol")) ELSE IF got.kind = "error" THEN got.r ELSE Ok(got.s, Val(got.r).value)

Node_diagnostics_channel_linkNativeChannel(s, this, a) == NodeKeep(s, "linkChannel", a[1])
Node_diagnostics_channel_notifyChannelActive(s, this, a) == Ok(s, Undefined)
Node_diagnostics_channel_notifyChannelInactive(s, this, a) == Ok(s, Undefined)
Node_http2_setCallbackFunctions(s, this, a) ==
  Ok(SetNode(s, [http2 |-> a]), Undefined)
