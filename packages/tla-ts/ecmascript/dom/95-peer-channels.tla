\* Data channels (WebRTC §6). A channel's slots are peer, label, protocol, isOrdered, lifetime, retransmits, isNegotiated, id (-1 before it has one), state, buffered, threshold, binaryType, far, the one
\* at the other end, isMovable, whether the task that made it goes on, and next. What one channel sends comes to the other in a task, in order. Where a channel is transferred, another one that no script sees takes its place,
\* and keeps the tasks that come, until the receiver makes its own: next is the channel that took the place of one, or Null, and waiting holds these tasks, or Absent for a channel that isn't on its way.
ChannelMost == 65535
RTCPeerConnection_createDataChannel(s, this, a) ==
  LET slots == Slots(s, this)
      init == a[2]
      label == a[1].value
      protocol == init["protocol"].value
      isNegotiated == init["negotiated"] = True
      Given(name) == IF name \in DOMAIN init THEN NumToInt(init[name].value) ELSE -1
      id == IF isNegotiated THEN Given("id") ELSE -1
      made == ChannelMake(s, this, [label |-> label, protocol |-> protocol, isOrdered |-> init["ordered"] = True, lifetime |-> Given("maxPacketLifeTime"), retransmits |-> Given("maxRetransmits"), isNegotiated |-> isNegotiated, id |-> id])
      given == IF slots.sctp = Null THEN [s |-> made.s, isGood |-> TRUE] ELSE ChannelNumber(made.s, this, made.v)
      isReady == IF slots.sctp = Null THEN FALSE ELSE Slots(s, slots.sctp).state = N("connected")
      kept == SetSlots(given.s, this, [hasChannels |-> TRUE])
      opened == IF isReady THEN ChannelOpen(kept, this, made.v) ELSE kept
  IN IF slots.isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF Len(WebUtf8Encode(label)) > ChannelMost \/ Len(WebUtf8Encode(protocol)) > ChannelMost THEN ThrowTypeError(s)
     ELSE IF isNegotiated /\ id < 0 THEN ThrowTypeError(s) ELSE IF {"maxPacketLifeTime", "maxRetransmits"} \subseteq DOMAIN init THEN ThrowTypeError(s)
     ELSE IF id = 65535 THEN ThrowTypeError(s)
     ELSE IF id >= 0 /\ ((slots.sctp # Null /\ id >= 1024) \/ \E i \in DOMAIN slots.channels : Slots(s, slots.channels[i]).id = id) THEN WebThrow(s, "OperationError")
     ELSE IF ~given.isGood THEN WebThrow(s, "OperationError") ELSE Ok(IF slots.hasChannels THEN opened ELSE PeerUpdate(opened, this), made.v)
ChannelMake(s, this, fields) ==
  LET made == WebAlloc(s, "RTCDataChannel", fields @@ [peer |-> this, state |-> N("connecting"), buffered |-> 0, threshold |-> IntV(0), binaryType |-> SV("arraybuffer"), far |-> Null, number |-> Len(Slots(s, this).said) + 1, outCount |-> 0, outBytes |-> 0, inCount |-> 0, inBytes |-> 0, isMovable |-> TRUE, next |-> Null, waiting |-> Absent])
      kept == Slots(made.s, this)
  IN [s |-> ChannelTask(SetSlots(made.s, this, [channels |-> Append(kept.channels, made.v), said |-> Append(kept.said, made.v)]), made.v, 0, [step |-> "settled"]), v |-> made.v]
\* The DTLS role of a transport, which the descriptions agree on.
PeerRole(s, wire) ==
  LET own == Slots(s, wire) IN
  IF own.setup = N("active") \/ own.theirs = N("passive") THEN N("client") ELSE IF own.setup = N("passive") \/ own.theirs = N("active") THEN N("server") ELSE N("unknown")
\* Gives a channel the next number of its side's (RFC 8832 §6), once the DTLS roles are known: the client has the even ones.
ChannelNumber(s, this, channel) ==
  LET slots == Slots(s, this)
      wire == IF slots.sctp = Null THEN Null ELSE Slots(s, slots.sctp).wire
      role == IF wire = Null THEN Absent ELSE PeerRole(s, wire)
      taken == {Slots(s, slots.channels[i]).id : i \in DOMAIN slots.channels}
      free == {n \in 0..1023 : n % 2 = (IF role = N("client") THEN 0 ELSE 1) /\ n \notin taken}
  IN IF Slots(s, channel).id >= 0 \/ role \in {Absent, N("unknown")} THEN [s |-> s, isGood |-> TRUE] ELSE IF free = {} THEN [s |-> s, isGood |-> FALSE]
     ELSE [s |-> SetSlots(s, channel, [id |-> CHOOSE n \in free : \A k \in free : n <= k]), isGood |-> TRUE]
ChannelTask(s, channel, delay, task) ==
  LET id == WebHomeOf(s, channel) IN
  IF WebPageAt(s, id).isClosed THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(delay), [kind |-> "peer", peer |-> Slots(s, channel).peer, channel |-> channel] @@ task).s]).s
\* The transfer of a channel (§6.2.6).
ChannelTwin(s, channel, fields) ==
  LET slots == Slots(s, channel)
      made == WebAlloc(s, "RTCDataChannel", fields @@ [name \in {"peer", "label", "protocol", "isOrdered", "lifetime", "retransmits", "isNegotiated", "id", "state", "far", "number", "outCount", "outBytes", "inCount", "inBytes"} |-> slots[name]]
                                            @@ [buffered |-> 0, threshold |-> IntV(0), binaryType |-> SV("arraybuffer"), isMovable |-> FALSE, next |-> Null, waiting |-> Absent])
      Put(list) == [i \in DOMAIN list |-> IF list[i] = channel THEN made.v ELSE list[i]]
      owner == Slots(s, slots.peer)
      s1 == SetSlots(SetSlots(made.s, channel, [next |-> made.v, isMovable |-> FALSE]), slots.peer, [channels |-> Put(owner.channels), said |-> Put(owner.said)])
  IN [s |-> IF slots.far = Null THEN s1 ELSE SetSlots(s1, slots.far, [far |-> made.v]), v |-> made.v]
ChannelSend(s, channel) ==
  LET held == ChannelTwin(s, channel, [waiting |-> <<>>])
  IN IF ~Slots(s, channel).isMovable THEN WebThrow(s, "DataCloneError") ELSE Ok(SetSlots(held.s, channel, [state |-> N("closed")]), [kind |-> "channel", held |-> held.v])
ChannelReceive(s, holder) ==
  LET made == ChannelTwin(s, holder.held, <<>>)
  IN [s |-> WebFold(LAMBDA t, task : ChannelTask(t, made.v, 0, [name \in DOMAIN task \ {"kind", "peer", "channel"} |-> task[name]]), made.s, Slots(s, holder.held).waiting), v |-> made.v]
\* The channel that has the place of one now.
ChannelNow(s, channel) ==
  LET next == Slots(s, channel).next IN IF next = Null THEN channel ELSE IF Slots(s, next).next = Null THEN next ELSE Slots(s, next).next
\* Opens a channel on an association that there is. The other side hears of one that wasn't negotiated.
ChannelOpen(s, this, channel) ==
  LET slots == Slots(s, channel)
      wire == Slots(s, Slots(s, this).sctp).wire
      other == PeerAcross(s, wire)
      peer == Slots(s, other).peer
      twins == SelectSeq(Slots(s, peer).channels, LAMBDA one : LET far == Slots(s, one) IN far.isNegotiated /\ far.id = slots.id)
      opened == ChannelTask(s, channel, 0, [step |-> "open"])
  IN IF other = Null THEN s ELSE IF slots.isNegotiated THEN IF twins = <<>> THEN opened ELSE SetSlots(SetSlots(opened, channel, [far |-> twins[1]]), twins[1], [far |-> channel])
     ELSE PeerLater(opened, peer, 1, [step |-> "announced", channel |-> channel])
RTCPeerConnection_get_sctp(s, this) == Ok(s, Slots(s, this).sctp)
RTCSctpTransport_get_transport(s, this) == Ok(s, Slots(s, this).wire)
RTCSctpTransport_get_state(s, this) == Ok(s, Str(Slots(s, this).state))
RTCSctpTransport_get_maxMessageSize(s, this) == Ok(s, Slots(s, this).most)
RTCSctpTransport_get_maxChannels(s, this) == Ok(s, Slots(s, this).count)
\* What a description does to the association and its channels.
ChannelsSet(s, this, parsed, type) ==
  LET slots == Slots(s, this)
      at == SelectSeq([i \in DOMAIN parsed.media |-> i], LAMBDA i : SdpIsData(parsed.media[i]) /\ ~SdpIsRejected(parsed.media[i]))
      wire == slots.wires[at[1]]
      remote == PeerParsed(s, PeerOr(slots.pendingRemote, slots.currentRemote))
      size == SdpFirst(remote.media[at[1]].lines, N("max-message-size"))
      most == IF size = Absent THEN IntV(65536) ELSE IF WebDigitsOf(size) = 0 THEN IntV(262144) ELSE Num(MathMin2(StrToNum(size), NumFromInt(262144)))
      made == WebAlloc(s, "RTCSctpTransport", [state |-> N("connecting"), count |-> Null])
      s1 == IF slots.sctp = Null THEN SetSlots(SetSlots(made.s, made.v, [wire |-> wire, most |-> IntV(65536)]), this, [sctp |-> made.v]) ELSE s
      sctp == Slots(s1, this).sctp
      s2 == SetSlots(s1, sctp, [wire |-> wire, most |-> most])
      Name(t, channel) ==
        LET got == ChannelNumber(t, this, channel) IN IF got.isGood THEN got.s ELSE ChannelTask(SetSlots(t, channel, [state |-> N("closed")]), channel, 0, [step |-> "refused"])
      isShared == Slots(s2, wire).state = N("connected") /\ Slots(s2, sctp).state = N("connecting")
      named == WebFold(Name, s2, Slots(s2, this).channels)
  IN IF type = N("offer") THEN IF at = <<>> THEN s ELSE s1 ELSE IF at = <<>> THEN IF type = N("answer") /\ slots.sctp # Null THEN SetSlots(ChannelsBroken(s, this, Slots(s, slots.sctp).wire), this, [sctp |-> Null]) ELSE s
     ELSE IF isShared THEN PeerLater(named, this, 2, [step |-> "ready", wire |-> wire]) ELSE named
\* The association is there, once both sides have it.
ChannelsReady(s, this, wire) ==
  LET sctp == Slots(s, this).sctp
      isOwn == IF sctp = Null THEN FALSE ELSE Slots(s, sctp).wire = wire /\ Slots(s, sctp).state = N("connecting") /\ Slots(s, this).signaling # N("have-remote-offer")
      s1 == WebFire(SetSlots(s, sctp, [state |-> N("connected"), count |-> IntV(1024)]), sctp, N("statechange")).s
  IN IF isOwn THEN WebFold(LAMBDA t, channel : ChannelOpen(t, this, channel), s1, SelectSeq(Slots(s1, this).channels, LAMBDA channel : Slots(s1, channel).state = N("connecting"))) ELSE s
ChannelsLost(s, this) ==
  LET slots == Slots(s, this)
      s1 == WebFold(LAMBDA t, channel : SetSlots(t, channel, [state |-> N("closed"), isMovable |-> FALSE]), s, slots.channels)
  IN IF slots.sctp = Null THEN s1 ELSE SetSlots(s1, slots.sctp, [state |-> N("closed")])
ChannelsBroken(s, this, wire) ==
  LET sctp == Slots(s, this).sctp
      isOwn == IF sctp = Null THEN FALSE ELSE Slots(s, sctp).wire = wire /\ Slots(s, sctp).state # N("closed")
      s1 == WebFire(SetSlots(s, sctp, [state |-> N("closed")]), sctp, N("statechange")).s
  IN IF isOwn THEN WebFold(LAMBDA t, channel : ChannelTask(t, channel, 0, [step |-> "broken"]), s1, Slots(s1, this).channels) ELSE s
ChannelError(s, detail) ==
  WebAlloc(s, "RTCError", [name |-> N("OperationError"), message |-> N("The data channel failed"), trace |-> Absent, detail |-> detail, line |-> Null, cause |-> IF detail = SV("sctp-failure") THEN IntV(12) ELSE Null, received |-> Null, sent |-> Null])
ChannelDrop(s, channel) == LET this == Slots(s, channel).peer IN SetSlots(s, this, [channels |-> SelectSeq(Slots(s, this).channels, LAMBDA one : one # channel), ended |-> Slots(s, this).ended + 1])
ChannelEnd(s, channel, detail) ==
  LET e == ChannelError(s, detail)
      failed == IF detail = Null THEN s ELSE WebFireWith(e.s, channel, "RTCErrorEvent", N("error"), [error |-> e.v]).s
  IN WebFire(failed, channel, N("close")).s
\* Runs a task of a channel. One that the other side announces comes with that side's channel.
ChannelRun(s, task) ==
  LET channel == ChannelNow(s, task.channel)
      slots == Slots(s, channel)
      this == task.peer
      made == ChannelMake(s, this, [label |-> slots.label, protocol |-> slots.protocol, isOrdered |-> slots.isOrdered, lifetime |-> slots.lifetime, retransmits |-> slots.retransmits, isNegotiated |-> FALSE, id |-> slots.id])
      tied == SetSlots(SetSlots(made.s, made.v, [state |-> N("open"), far |-> channel]), channel, [far |-> made.v])
      told == WebFireWith(tied, this, "RTCDataChannelEvent", N("datachannel"), [channel |-> made.v]).s
      left == slots.buffered - task.size
      isLow == slots.buffered > NumToInt(slots.threshold.value) /\ left <= NumToInt(slots.threshold.value)
      sent == SetSlots(s, channel, [buffered |-> left])
      buffer == StreamBufferOf(s, task.bytes)
      blob == BlobMake(s, task.bytes, <<>>)
      data == IF task.isText THEN [s |-> s, v |-> Str(WebUtf8Decode(task.bytes))] ELSE IF slots.binaryType = SV("blob") THEN blob ELSE buffer
      shut == ChannelDrop(SetSlots(s, channel, [state |-> N("closed")]), channel)
      warned == WebFire(SetSlots(s, channel, [state |-> N("closing")]), channel, N("closing")).s
  IN CASE task.step = "settled" -> SetSlots(s, task.channel, [isMovable |-> FALSE])
       [] task.step # "announced" /\ slots.waiting # Absent -> SetSlots(s, channel, [waiting |-> Append(slots.waiting, task)])
       [] task.step # "announced" /\ channel # task.channel -> ChannelTask(s, channel, 0, [name \in DOMAIN task \ {"kind", "peer", "channel"} |-> task[name]])
       [] task.step = "announced" -> IF slots.state \in {N("closing"), N("closed")} /\ Slots(s, slots.peer).isClosed THEN s ELSE ChannelTask(told, made.v, 0, [step |-> "open"])
       [] task.step = "open" -> IF slots.state \in {N("closing"), N("closed")} THEN s ELSE WebFire(SetSlots(SetSlots(s, channel, [state |-> N("open")]), this, [opened |-> Slots(s, this).opened + 1]), channel, N("open")).s
       [] task.step = "sent" -> IF isLow THEN WebFire(sent, channel, N("bufferedamountlow")).s ELSE sent
       [] task.step = "message" -> IF slots.state = N("closed") THEN s ELSE WebFireWith(SetSlots(data.s, channel, [inCount |-> slots.inCount + 1, inBytes |-> slots.inBytes + Len(task.bytes)]), channel, "MessageEvent", N("message"), [data |-> data.v, origin |-> EmptyStr]).s
       [] task.step = "late" -> IF slots.far = Null THEN s ELSE ChannelTask(s, slots.far, 0, [step |-> "message", isText |-> task.isText, bytes |-> task.bytes])
       [] task.step = "refused" -> ChannelEnd(s, channel, SV("data-channel-failure"))
       [] task.step = "broken" -> IF slots.state = N("closed") THEN s ELSE ChannelEnd(shut, channel, SV("sctp-failure"))
       \* The side that closes a channel tells the other one, which closes its own and answers.
       [] task.step = "closing" -> IF slots.far = Null THEN ChannelEnd(shut, channel, Null) ELSE ChannelTask(s, slots.far, 1, [step |-> "left"])
       [] task.step = "left" -> IF slots.state \in {N("closing"), N("closed")} THEN ChannelTask(s, slots.far, 1, [step |-> "closed"]) ELSE ChannelTask(ChannelTask(warned, channel, 0, [step |-> "closed"]), slots.far, 1, [step |-> "closed"])
       [] task.step = "closed" -> IF slots.state = N("closed") THEN s ELSE ChannelEnd(shut, channel, Null)

ChannelOr(s, n) == Ok(s, IF n < 0 THEN Null ELSE IntV(n))
RTCDataChannel_get_label(s, this) == Ok(s, Str(Slots(s, this).label))
RTCDataChannel_get_ordered(s, this) == Ok(s, Bool(Slots(s, this).isOrdered))
RTCDataChannel_get_maxPacketLifeTime(s, this) == ChannelOr(s, Slots(s, this).lifetime)
RTCDataChannel_get_maxRetransmits(s, this) == ChannelOr(s, Slots(s, this).retransmits)
RTCDataChannel_get_protocol(s, this) == Ok(s, Str(Slots(s, this).protocol))
RTCDataChannel_get_negotiated(s, this) == Ok(s, Bool(Slots(s, this).isNegotiated))
RTCDataChannel_get_id(s, this) == ChannelOr(s, Slots(s, this).id)
RTCDataChannel_get_readyState(s, this) == Ok(s, Str(Slots(s, this).state))
RTCDataChannel_get_bufferedAmount(s, this) == Ok(s, IntV(Slots(s, this).buffered))
RTCDataChannel_get_bufferedAmountLowThreshold(s, this) == Ok(s, Slots(s, this).threshold)
RTCDataChannel_set_bufferedAmountLowThreshold(s, this, v) == Ok(SetSlots(s, this, [threshold |-> v]), Undefined)
RTCDataChannel_get_binaryType(s, this) == Ok(s, Slots(s, this).binaryType)
RTCDataChannel_set_binaryType(s, this, v) == Ok(SetSlots(s, this, [binaryType |-> v]), Undefined)
RTCDataChannel_send(s, this, a) ==
  LET slots == Slots(s, this)
      v == a[1]
      isText == IsString(v)
      bytes == IF isText THEN WebUtf8Encode(v.value) ELSE IF WebIs(s, v, "Blob") THEN O(s, v).slots.bytes ELSE WebSourceBytes(s, v)
      most == Slots(s, Slots(s, slots.peer).sctp).most
      queued == ChannelTask(SetSlots(s, this, [buffered |-> slots.buffered + Len(bytes), outCount |-> slots.outCount + 1, outBytes |-> slots.outBytes + Len(bytes)]), this, 1, [step |-> "sent", size |-> Len(bytes)])
      \* A channel that was negotiated on one side only has nobody who listens.
      far == IF slots.far # Null THEN slots.far ELSE Null
  IN IF slots.state # N("open") THEN WebThrow(s, "InvalidStateError") ELSE IF NumLess(most.value, NumFromInt(Len(bytes))) THEN ThrowTypeError(s) ELSE IF slots.buffered + Len(bytes) > 16777216 THEN WebThrow(s, "OperationError")
     ELSE Ok(IF far = Null THEN PeerLater(queued, slots.peer, 1, [step |-> "late", channel |-> this, isText |-> isText, bytes |-> bytes]) ELSE ChannelTask(queued, far, 1, [step |-> "message", isText |-> isText, bytes |-> bytes]), Undefined)
RTCDataChannel_close(s, this, a) ==
  LET slots == Slots(s, this)
      closing == SetSlots(s, this, [state |-> N("closing")])
  IN Ok(IF slots.state \in {N("closing"), N("closed")} THEN s ELSE ChannelTask(closing, this, IF slots.buffered > 0 THEN 2 ELSE 0, [step |-> "closing"]), Undefined)

\* Errors (§11).
RTCError_new(s, this, a) ==
  LET init == a[1]
      Given(name) == IF name \in DOMAIN init THEN init[name] ELSE Null
  IN Ok(SetSlots(s, this, [name |-> N("OperationError"), message |-> a[2].value, trace |-> Absent, detail |-> init["errorDetail"], line |-> Given("sdpLineNumber"), cause |-> Given("sctpCauseCode"), received |-> Given("receivedAlert"), sent |-> Given("sentAlert")]), this)
RTCError_get_errorDetail(s, this) == Ok(s, Slots(s, this).detail)
RTCError_get_sdpLineNumber(s, this) == Ok(s, Slots(s, this).line)
RTCError_get_sctpCauseCode(s, this) == Ok(s, Slots(s, this).cause)
RTCError_get_receivedAlert(s, this) == Ok(s, Slots(s, this).received)
RTCError_get_sentAlert(s, this) == Ok(s, Slots(s, this).sent)
