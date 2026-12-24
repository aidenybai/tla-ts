\* The http2 binding (node_http2.cc). A session has nghttp2's state in its slot h2 and Node's in its slot link. A stream has its own in flow.
H2Of(s, v) == Slots(s, v).h2
H2With(s, v, h) == SetSlots(s, v, [h2 |-> h])
H2Link(s, v) == Slots(s, v).link
H2Set(s, v, fields) == SetSlots(s, v, [link |-> fields @@ H2Link(s, v)])
H2Flow(s, stream) == Slots(s, stream).flow
H2SetFlow(s, stream, fields) == SetSlots(s, stream, [flow |-> fields @@ H2Flow(s, stream)])
H2StreamOf(s, v, id) == LET streams == H2Link(s, v).streams IN IF id \in DOMAIN streams THEN streams[id] ELSE Absent
H2OpenOf(s, v, id) == LET stream == H2StreamOf(s, v, id) IN IF stream = Absent THEN Absent ELSE IF H2Flow(s, stream).isDestroyed THEN Absent ELSE stream
\* The stream below, which is gone once it closed.
H2Below(s, v) == LET below == H2Link(s, v).below IN IF below = Absent THEN Absent ELSE IF Slots(s, below).handle = "closed" THEN Absent ELSE below
H2NumOf(octets) == NumAdd(NumMul(NumFromInt(octets[1] * 256 + octets[2]), NumFromInt(65536)), NumFromInt(octets[3] * 256 + octets[4]))
H2WideOf(number) ==
  LET high == NumToInt(MathFloor(NumDivide(number, NumFromInt(65536))))
      low == NumToInt(NumSub(number, NumMul(NumFromInt(high), NumFromInt(65536))))
  IN <<high \div 256, high % 256, low \div 256, low % 256>>
H2ArrayOf(s, name) == NodeField(s, "http2", name)
H2OctetsAt(s, array, i) == H2WideOf(NodeRead(s, array, i))
H2FieldAt(s, v, i) == LET octets == NodeBytesIn(s, H2Link(s, v).fields, i, 4) IN H2Narrow(<<octets[4], octets[3], octets[2], octets[1]>>)
H2HasListener(s, v, bit) == H2HasFlag(NodeReadInt(s, H2Link(s, v).fields, 0), PackPowers[bit])

\* What the library hears. A program that exits hears nothing more.
Node_http2_setCallbackFunctions(s, this, a) ==
  NodeKeep(s, "http2", [error |-> a[1], priority |-> a[2], settings |-> a[3], ping |-> a[4], headers |-> a[5], frameError |-> a[6], goaway |-> a[7], altsvc |-> a[8], origin |-> a[9], trailers |-> a[10], close |-> a[11]])
H2Tell(s, v, name, args) == IF IsExiting(s) THEN s ELSE NodeCallWith(s, v, NodeKept(s, "http2")[name], args).s
H2TellFault(s, v, error) == H2Tell(s, v, "error", <<IntV(H2FaultNumber(error))>>)
H2TellDone(s, v) ==
  LET told == NodeCall(s, v, SV("ondone"), <<>>).s
      below == H2Below(told, v)
  IN IF IsExiting(s) THEN s ELSE IF IsExiting(told) \/ below = Absent THEN told ELSE NodeReadStart(H2Set(told, v, [isReadingStopped |-> FALSE]), below).s
H2TellCalm(s, v) ==
  LET h == H2Of(s, v) IN IF IsExiting(s) \/ ~H2Link(s, v).isGraceful \/ H2Link(s, v).isGoawaySent \/ H2WantsRead(h) \/ H2WantsWrite(h) THEN s ELSE NodeCall(s, v, SV("ongracefulclosecomplete"), <<>>).s

\* A scope sends what its calls queued once the loop turns (Http2Scope).
H2Scope(s, v) == LET link == H2Link(s, v) IN IF link.isInScope \/ link.isScheduled THEN [s |-> s, isMine |-> FALSE] ELSE [s |-> H2Set(s, v, [isInScope |-> TRUE]), isMine |-> TRUE]
H2Leave(s, v, isMine) == LET left == H2Set(s, v, [isInScope |-> FALSE]) IN IF ~isMine \/ IsExiting(s) THEN s ELSE IF H2Link(s, v).isScheduled THEN left ELSE H2Schedule(left, v)
H2Schedule(s, v) == IF H2WantsWrite(H2Of(s, v)) THEN NodeImmediate(H2Set(s, v, [isScheduled |-> TRUE]), [kind |-> "http2", did |-> "send", handle |-> v], TRUE) ELSE s
H2Later(s, task) ==
  CASE task.did = "send" -> (IF H2Link(s, task.handle).isScheduled THEN NodeScoped(s, LAMBDA state : H2SendPending(state, task.handle).s) ELSE s)
    [] task.did = "clean" -> H2CleanUp(s, task.handle)
    [] task.did = "cancel" -> H2CancelQueue(s, task.handle)
    [] task.did = "ping" -> H2EndPingCall(s, task.handle, FALSE, Undefined)
    [] task.did = "entry" -> H2TellEntry(s, task)

\* What performance observers learn of sessions and streams (EmitStatistics).
H2Count(s, v, Count(_)) == H2Set(s, v, [counts |-> Count(H2Link(s, v).counts)])
H2CountFlow(s, stream, Count(_)) == H2SetFlow(s, stream, [counts |-> Count(H2Flow(s, stream).counts)])
H2IsObserved(s) == NodeReadInt(s, NodeField(s, "performance", N("observerCounts")), 2) > 0
H2AddEntry(s, name, began, details) == IF IsExiting(s) \/ ~H2IsObserved(s) THEN s ELSE NodeImmediate(s, [kind |-> "http2", did |-> "entry", name |-> name, began |-> began, lasted |-> NumSub(NodeUptime(s), began), details |-> details], TRUE)
H2TellEntry(s, task) ==
  LET details == NodeRecord(s, task.details)
      global == Intrinsic(s, "GlobalObject")
  IN IF ~H2IsObserved(s) THEN s ELSE NodeCallFrom(details.s, global, global, NodeKept(s, "observe"), <<Str(task.name), Str(N("http2")), Num(task.began), Num(task.lasted), Val(details)>>, PosZero, PosZero, s.contextFrame).s
\* Deviation from Node: it never stores when the first octet came, so its timeToFirstByte is a huge number, and so is any other time that is missing.
H2EntryTime(counts, time) == Num(IF time = Absent THEN PosZero ELSE NumSub(time, counts.began))
H2AddStreamEntry(s, stream) ==
  LET counts == H2Flow(s, stream).counts
      v == H2Flow(s, stream).session
      ended == H2Count(s, v, LAMBDA all : [all EXCEPT !.lived = NumAdd(@, NumSub(NodeUptime(s), counts.began))])
  IN H2AddEntry(ended, N("Http2Stream"), counts.began, <<<<SV("bytesRead"), IntV(counts.read)>>, <<SV("bytesWritten"), IntV(counts.written)>>, <<SV("id"), IntV(H2Flow(s, stream).id)>>, <<SV("timeToFirstByte"), H2EntryTime(counts, counts.firstRead)>>,
                <<SV("timeToFirstByteSent"), H2EntryTime(counts, counts.firstWritten)>>, <<SV("timeToFirstHeader"), H2EntryTime(counts, counts.firstHeader)>>>>)
\* Deviation from Node: its pingRTT is in nanoseconds, and its average is the duration of the last stream over the number of streams.
H2AddSessionEntry(s, v) ==
  LET counts == H2Link(s, v).counts
      average == IF counts.streams = 0 THEN PosZero ELSE NumDivide(counts.lived, NumFromInt(counts.streams))
  IN H2AddEntry(s, N("Http2Session"), counts.began, <<<<SV("bytesWritten"), IntV(counts.written)>>, <<SV("bytesRead"), IntV(counts.read)>>, <<SV("framesReceived"), IntV(counts.framesRead)>>, <<SV("framesSent"), IntV(counts.framesWritten)>>, <<SV("maxConcurrentStreams"), IntV(counts.most)>>,
                <<SV("pingRTT"), IntV(counts.ping)>>, <<SV("streamAverageDuration"), Num(average)>>, <<SV("streamCount"), IntV(counts.streams)>>, <<SV("type"), Str(IF H2Of(s, v).isServer THEN N("server") ELSE N("client"))>>>>)

\* Sends all that waits, as [s, v], where v is 1 if a write was on its way (SendPendingData).
H2SendPending(s, v) ==
  LET link == H2Link(s, v)
      ready == H2Set(s, v, [isScheduled |-> FALSE])
      sent == H2Send(H2Set(ready, v, [isSending |-> TRUE]), v)
      out == H2Link(sent, v)
      below == H2Below(sent, v)
      put == NodePut(H2Set(sent, v, [chunks |-> out.chunks + 1, isWriting |-> TRUE, counts |-> [out.counts EXCEPT !.written = @ + WebFold(LAMBDA size, part : size + Len(part.octets), 0, out.outgoing)]]), below, Absent, [i \in DOMAIN out.outgoing |-> out.outgoing[i].octets] \o <<>>, 0)
      written == IF put.isAsync THEN put.s ELSE H2TellCalm(H2ClearOutgoing(H2Set(put.s, v, [isWriting |-> FALSE]), v), v)
      stopped == H2StopReading(written, v)
      now == H2Link(stopped, v)
      calmed == H2Set(stopped, v, [isGoawaySent |-> FALSE])
  IN CASE IsExiting(s) \/ link.isDestroyed -> [s |-> s, v |-> 0]
       [] link.isSending -> [s |-> ready, v |-> 1]
       [] IsExiting(sent) -> [s |-> sent, v |-> 0]
       [] below = Absent \/ out.outgoing = <<>> -> [s |-> H2ClearOutgoing(sent, v), v |-> 0]
       [] IsExiting(written) -> [s |-> written, v |-> 0]
       [] OTHER -> [s |-> IF ~now.isGoawaySent /\ ~H2HasLost(stopped, v) THEN stopped ELSE IF now.isClosing \/ now.isDestroyed THEN calmed ELSE H2TellFault(calmed, v, "PROTO"), v |-> 0]
H2IsBusy(h) == H2WantsRead(h) \/ H2WantsWrite(h)
\* Whether nghttp2 is done while streams are still open (HasStreamsAbandonedByNghttp2).
H2HasLost(s, v) == LET streams == H2Link(s, v).streams IN ~H2IsBusy(H2Of(s, v)) /\ \E id \in DOMAIN streams : ~H2Flow(s, streams[id]).isClosed /\ ~H2Flow(s, streams[id]).isDestroyed
H2ClearOutgoing(s, v) ==
  LET Tell(state, part) == IF part.request = Absent \/ IsExiting(state) THEN state ELSE NodeDoneWrite(state, part.stream, part.request, 0)
      told == WebFold(Tell, H2Set(s, v, [isSending |-> FALSE, outgoing |-> <<>>, size |-> 0, stored |-> 0]), H2Link(s, v).outgoing)
      resets == H2Link(told, v).resets
      Reset(state, id) == LET stream == H2StreamOf(state, v, id) IN IF IsExiting(state) \/ stream = Absent THEN state ELSE H2FlushReset(state, stream)
  IN IF IsExiting(told) \/ resets = <<>> THEN told ELSE WebFold(Reset, H2SendPending(H2Set(told, v, [resets |-> <<>>]), v).s, resets)
H2PutParts(s, v, parts, size, stored) == LET link == H2Link(s, v) IN H2Set(s, v, [outgoing |-> link.outgoing \o parts, size |-> link.size + size, stored |-> link.stored + stored])
H2PutOctets(s, v, octets) == IF octets = <<>> THEN s ELSE H2PutParts(s, v, <<[octets |-> octets, request |-> Absent, stream |-> Absent]>>, Len(octets), Len(octets))
\* Takes octets from the writes that wait, as [queue, parts].
H2TakeWrites(queue, stream, count, parts) ==
  LET first == queue[1]
      left == Len(first.octets) - first.at
      Part(size, request) == [octets |-> IF size = Len(first.octets) THEN first.octets ELSE SubSeq(first.octets, first.at + 1, first.at + size), request |-> request, stream |-> stream]
  IN IF count = 0 THEN [queue |-> queue, parts |-> parts] ELSE IF left <= count THEN H2TakeWrites(Tail(queue), stream, count - left, Append(parts, Part(left, first.request)))
     ELSE [queue |-> <<[first EXCEPT !.at = @ + count]>> \o Tail(queue), parts |-> Append(parts, Part(count, Absent))]
H2PutData(s, v, id, head, count, pad) ==
  LET stream == H2StreamOf(s, v, id)
      Plain(octets) == [octets |-> octets, request |-> Absent, stream |-> Absent]
      took == H2TakeWrites(H2Flow(s, stream).queue, stream, count, <<Plain(head)>> \o (IF pad = 0 THEN <<>> ELSE <<Plain(<<pad - 1>>)>>))
      parts == took.parts \o (IF pad = 0 THEN <<>> ELSE <<Plain(Repeat(0, pad - 1) \o <<>>)>>)
  IN IF stream = Absent THEN s ELSE H2PutParts(H2SetFlow(s, stream, [queue |-> took.queue]), v, parts, 9 + count + pad, IF pad = 0 THEN 9 ELSE 10)
H2AfterWrite(s, v) ==
  LET cleared == H2ClearOutgoing(H2Set(H2TellCalm(s, v), v, [isWriting |-> FALSE]), v)
      started == H2StartReading(cleared, v)
      link == H2Link(started, v)
  IN IF IsExiting(s) THEN s ELSE IF IsExiting(started) THEN started ELSE IF link.isDestroyed THEN H2TellDone(started, v) ELSE IF link.isScheduled THEN started ELSE H2Schedule(started, v)

\* Reading stops while a session has more than its memory allows, and while it sends its last frames.
H2IsFlushing(s, v) == H2Link(s, v).isGraceful /\ ~H2WantsRead(H2Of(s, v)) /\ (H2WantsWrite(H2Of(s, v)) \/ H2Link(s, v).isWriting)
H2StopReading(s, v) ==
  LET link == H2Link(s, v) IN
  IF IsExiting(s) \/ H2Below(s, v) = Absent \/ link.isReadingStopped \/ link.isClosing THEN s ELSE IF H2IsFlushing(s, v) \/ link.inbound >= link.most THEN NodeReadStop(H2Set(s, v, [isReadingStopped |-> TRUE]), link.below).s ELSE s
H2StartReading(s, v) ==
  LET link == H2Link(s, v) IN
  IF IsExiting(s) \/ H2Below(s, v) = Absent \/ ~link.isReadingStopped \/ link.isClosing \/ link.isDestroyed THEN s
  ELSE IF ~H2IsFlushing(s, v) /\ ~link.isWriting /\ link.inbound < link.most THEN NodeReadStart(H2Set(s, v, [isReadingStopped |-> FALSE]), link.below).s ELSE s

\* A session starts with the options that the library left in the shared arrays.
H2Option(s, i, default) == LET options == H2ArrayOf(s, N("optionsBuffer")) IN IF H2HasFlag(NodeReadInt(s, options, 14), PackPowers[i]) THEN H2Narrow(H2OctetsAt(s, options, i)) ELSE default
Node_http2_Http2Session_new(s, nt, a) ==
  LET isServer == NodeInt(a[1]) = 0
      options == H2ArrayOf(s, N("optionsBuffer"))
      custom == H2ArrayOf(s, N("settingsBuffer"))
      memory == H2Option(s, 8, 10)
      pairs == H2Option(s, 5, 128)
      fewest == IF isServer THEN 4 ELSE 1
      burst == H2Option(s, 11, 0 - 1)
      rate == H2Option(s, 10, 0 - 1)
      isLimited == burst >= 0 /\ rate >= 0
      h == H2NewSession(isServer, [table |-> H2Option(s, 0, 4096), concurrent |-> IF H2Option(s, 3, 0 - 1) < 0 THEN H2Wide(100) ELSE H2OctetsAt(s, options, 3), burst |-> IF isLimited THEN burst ELSE 1000, rate |-> IF isLimited THEN rate ELSE 33,
                                   reserved |-> H2Option(s, 1, 200), block |-> H2Option(s, 2, 65536), settings |-> H2Option(s, 9, 32), keepsBlanks |-> H2Option(s, 12, 0) # 0, padding |-> <<"none", "aligned", "max">>[H2Option(s, 4, 0) + 1]])
      fields == NodeTyped(s, "Uint8Array", 12)
      link == [fields |-> fields.v, below |-> Absent, streams |-> <<>>, isInScope |-> FALSE, isScheduled |-> FALSE, isSending |-> FALSE, isWriting |-> FALSE, isReceiving |-> FALSE, isAborted |-> FALSE, isReadingStopped |-> FALSE, isClosing |-> FALSE,
               closing |-> Absent, isDestroyed |-> FALSE, isGraceful |-> FALSE, isGoawaySent |-> FALSE, goaways |-> 0, fault |-> "", memory |-> 0, inbound |-> 0, outbound |-> 0, most |-> IF memory > 2000 THEN 2000000000 ELSE memory * 1000000,
               pairs |-> IF pairs < fewest THEN fewest ELSE pairs, mostPings |-> H2Option(s, 6, 10), mostSettings |-> H2Option(s, 7, 10), pings |-> <<>>, settings |-> <<>>, localCustom |-> <<>>,
               remoteCustom |-> [i \in 1 .. NodeReadInt(s, custom, 8) |-> [id |-> NodeReadInt(s, custom, 2 * i + 7) % 65536, value |-> H2Wide(0), isSeen |-> FALSE]] \o <<>>, chunks |-> 0, rejected |-> 0, invalid |-> 0, outgoing |-> <<>>, size |-> 0, stored |-> 0,
               resets |-> <<>>, counts |-> [began |-> NodeUptime(s), ping |-> 0, written |-> 0, read |-> 0, framesWritten |-> 0, framesRead |-> 0, streams |-> 0, most |-> 0, lived |-> PosZero]]
      made == NodeWrap(NodePutBytes(fields.s, fields.v, 4, <<232, 3, 0, 0, 100, 0, 0, 0>>), nt, N("HTTP2SESSION"), [h2 |-> H2SetWindow(h, H2Option(s, 13, 65535)).h, link |-> link])
  IN IF IsAbrupt(made) THEN made ELSE Ok(NodeSet(made.s, Val(made), N("fields"), fields.v), Val(made))
NodeBases_http2_Http2Session == <<"Async">>
NodeBases_http2_Http2Stream == <<"Stream", "Async">>
Node_http2_Http2Stream_new(s, nt, a) == NodeLazyWrap(s, nt)
Node_http2_Http2Session_consume(s, this, a) == Ok(H2Set(SetSlots(s, a[1], [listener |-> this]), this, [below |-> a[1]]), Undefined)
Node_http2_Http2Session_setGracefulClose(s, this, a) == Ok(H2Set(s, this, [isGraceful |-> TRUE]), Undefined)
Node_http2_Http2Session_hasPendingData(s, this, a) == Ok(s, Bool(H2IsBusy(H2Of(s, this))))
\* Whether a session has the memory for some more octets. Its own size and that of nghttp2's tables are those of a real session.
H2Fits(s, v, size, ignoresSent) == LET link == H2Link(s, v) IN link.memory + 22704 + link.stored - (IF ignoresSent THEN link.outbound ELSE 0) + size <= link.most

\* The end of a session. While it receives, that waits (Close, FinishClose).
Node_http2_Http2Session_destroy(s, this, a) == Ok(H2CloseSession(s, this, H2WideOf(Val(ToUint32(s, a[1])).value), Arg(a, 2) = True), Undefined)
H2CloseSession(s, v, reason, isLost) ==
  LET link == H2Link(s, v)
      closing == H2Set(s, v, [isClosing |-> TRUE, closing |-> IF link.isReceiving THEN [reason |-> reason, isLost |-> isLost] ELSE Absent])
  IN IF link.isClosing THEN s ELSE IF link.isReceiving THEN closing ELSE H2FinishClose(closing, v, reason, isLost)
H2FinishClose(s, v, reason, isLost) ==
  LET below == H2Below(s, v)
      stopped == IF below = Absent THEN s ELSE NodeReadStop(H2Set(s, v, [isReadingStopped |-> TRUE]), below).s
      ended == IF ~isLost THEN H2SendPending(H2Edit(stopped, v, LAMBDA h : H2Terminate(h, reason, <<>>)), v).s ELSE IF below = Absent THEN stopped ELSE H2Set(SetSlots(stopped, below, [listener |-> Absent]), v, [below |-> Absent])
      gone == H2Set(ended, v, [isDestroyed |-> TRUE])
      told == IF ~H2Link(gone, v).isWriting \/ H2Below(gone, v) = Absent THEN H2TellDone(gone, v) ELSE gone
      pings == H2Link(told, v).pings
      Drop(state, ping) == NodeImmediate(state, [kind |-> "http2", did |-> "ping", handle |-> ping], TRUE)
  IN IF IsExiting(ended) THEN ended ELSE IF IsExiting(told) THEN told ELSE H2AddSessionEntry(WebFold(Drop, H2Set(told, v, [pings |-> <<>>, memory |-> H2Link(told, v).memory - H2PingSize * Len(pings)]), pings), v)

\* What the stream below read (OnStreamRead).
H2OnRead(s, v, octets) ==
  LET entered == H2Scope(s, v)
      below == H2Below(s, v)
      closing == IF below = Absent THEN [s |-> entered.s, v |-> TRUE] ELSE NodeIsStreamClosing(entered.s, below)
      isIgnored == H2Link(s, v).isAborted \/ closing.v
      did == IF isIgnored THEN closing.s ELSE H2StopReading(H2Digest(H2Count(closing.s, v, LAMBDA counts : [counts EXCEPT !.read = @ + Len(octets)]), v, octets), v)
  IN IF IsExiting(closing.s) THEN closing.s ELSE H2Leave(did, v, entered.isMine)
H2OnReadError(s, v, below, error) == LET entered == H2Scope(s, v) IN H2Leave(NodeTellFault(entered.s, below, error), v, entered.isMine)
H2Digest(s, v, octets) ==
  LET size == Len(octets)
      ready == H2Set(H2Edit(s, v, LAMBDA h : [h EXCEPT !.now = TlsSeconds(s)]), v, [fault |-> "", isReceiving |-> TRUE, memory |-> H2Link(s, v).memory + size])
      did == H2Read(ready, v, octets)
      read == H2Set(did.s, v, [isReceiving |-> FALSE, memory |-> H2Link(did.s, v).memory - size])
      closing == H2Link(read, v).closing
      closed == IF closing = Absent \/ H2Link(read, v).isDestroyed THEN read ELSE H2FinishClose(H2Set(read, v, [closing |-> Absent]), v, closing.reason, closing.isLost)
      link == H2Link(closed, v)
  IN IF IsExiting(did.s) THEN did.s ELSE IF IsExiting(closed) \/ link.isAborted THEN closed
     ELSE IF did.e # "" THEN H2Tell(closed, v, "error", <<IntV(H2FaultNumber(did.e)), IF link.fault = "" THEN Null ELSE Str(N("ERR_HTTP2_TOO_MANY_INVALID_FRAMES"))>>)
     ELSE IF link.isDestroyed THEN closed ELSE H2SendPending(closed, v).s
Node_http2_Http2Session_receive(s, this, a) == LET octets == NodeBytesIn(s, a[1], 0, NodeLengthOf(s, a[1])) IN Ok(IF octets = <<>> THEN s ELSE H2OnRead(s, this, octets), Undefined)
H2AskBegin(s, v) ==
  LET below == H2Below(s, v)
      closing == IF below = Absent THEN [s |-> s, v |-> TRUE] ELSE NodeIsStreamClosing(s, below)
  IN IF closing.v THEN H2Failed(H2Set(closing.s, v, [isAborted |-> TRUE]), "CALLBACK_FAILURE") ELSE H2Did(closing.s)
H2CategoryNumbers == [request |-> 0, response |-> 1, headers |-> 3] @@ ("push response" :> 2)
H2TellBegin(s, v, id, category) ==
  LET stream == H2StreamOf(s, v, id)
      link == H2Link(s, v)
      isOpen == Cardinality(DOMAIN link.streams) < H2Local(H2Of(s, v), 3) /\ H2Fits(s, v, H2StreamSize, FALSE)
      flow == H2Flow(s, stream)
      Refuse(state, name) == H2Failed(H2Edit(state, v, LAMBDA h : H2AddRst(h, id, H2Reasons[name], FALSE)), "TEMPORAL_CALLBACK_FAILURE")
      counted == H2Set(s, v, [rejected |-> link.rejected + 1])
      cleared == H2SetFlow(H2Set(s, v, [memory |-> link.memory - flow.size]), stream, [size |-> 0, headers |-> <<>>, category |-> H2CategoryNumbers[category]])
  IN IF stream # Absent THEN H2Did(IF flow.isDestroyed THEN s ELSE cleared) ELSE IF link.isClosing THEN Refuse(s, "REFUSED_STREAM")
     ELSE IF isOpen THEN H2Did(H2Set(H2MakeStream(s, v, id, H2CategoryNumbers[category], 0).s, v, [rejected |-> 0]))
     ELSE IF link.rejected > H2FieldAt(s, v, 8) THEN H2Failed(counted, "CALLBACK_FAILURE") ELSE Refuse(counted, "ENHANCE_YOUR_CALM")
H2TellHeader(s, v, id, header) ==
  LET stream == H2StreamOf(s, v, id)
      flow == H2Flow(s, stream)
      size == Len(header.name) + Len(header.value) + 32
      isFull == ~H2Fits(s, v, size, ~H2Of(s, v).isServer /\ id % 2 = 1) \/ Len(flow.headers) = flow.pairs \/ flow.size + size > flow.most
  IN IF stream = Absent THEN H2Failed(s, "TEMPORAL_CALLBACK_FAILURE") ELSE IF flow.isDestroyed \/ header.name = <<>> THEN H2Did(s)
     ELSE IF isFull THEN H2Failed(H2ResetWith(s, stream, H2Reasons["ENHANCE_YOUR_CALM"]), "TEMPORAL_CALLBACK_FAILURE")
     ELSE H2Did(H2SetFlow(H2Set(s, v, [memory |-> H2Link(s, v).memory + size]), stream, [headers |-> Append(flow.headers, header), size |-> flow.size + size, counts |-> [flow.counts EXCEPT !.firstHeader = IF @ = Absent THEN NodeUptime(s) ELSE @]]))
\* Counts a frame that is no good, and fails once there were too many of them.
H2CountInvalid(s, v) ==
  LET link == H2Link(s, v)
      counted == H2Set(s, v, [invalid |-> link.invalid + 1])
  IN IF link.invalid > H2FieldAt(s, v, 4) THEN H2Failed(H2Set(counted, v, [fault |-> "too many"]), "CALLBACK_FAILURE") ELSE H2Did(counted)
H2TellBadFrame(s, v, frame, error) == LET did == H2CountInvalid(s, v) IN IF did.e = "" /\ (error \in H2Fatal \/ error \in {"STREAM_CLOSED", "FLOW_CONTROL", "PROTO"}) THEN H2Did(H2TellFault(did.s, v, error)) ELSE did
H2TellUnexpected(s, v) == H2TellFault(s, v, "PROTO")
H2TellFrame(s, v, frame) == H2ShowFrame(H2Count(s, v, LAMBDA counts : [counts EXCEPT !.framesRead = @ + 1]), v, frame)
H2ShowFrame(s, v, frame) ==
  LET stream == H2StreamOf(s, v, frame.id)
      open == H2OpenOf(s, v, frame.id)
      Text(octets) == Str(octets)
      data == IF frame.data = <<>> THEN [s |-> s, v |-> Undefined] ELSE NodeBuffer(s, frame.data)
      origins == CreateArrayFromList(s, [i \in DOMAIN frame.origins |-> Str(frame.origins[i])])
  IN CASE frame.type = 0 -> (IF open # Absent /\ frame.flags % 2 = 1 THEN H2Did(NodeGiveError(s, open, "EOF")) ELSE IF frame.size = 0 THEN H2CountInvalid(s, v) ELSE H2Did(s))
       [] frame.type \in {1, 5} -> H2Did(IF open = Absent THEN s ELSE H2GiveHeaders(s, v, open, frame))
       [] frame.type = 3 -> H2Did(IF stream = Absent THEN s ELSE H2SetFlow(s, stream, [isPeerReset |-> TRUE]))
       [] frame.type = 4 -> H2Did(IF frame.flags % 2 = 1 THEN H2TellAck(s, v) ELSE H2TellSettings(s, v, frame.entries))
       [] frame.type = 6 -> H2Did(H2TellPing(s, v, frame))
       [] frame.type = 7 -> H2Did(H2Tell(data.s, v, "goaway", <<Num(H2NumOf(frame.reason)), IntV(frame.last), data.v>>))
       [] frame.type = 10 -> H2Did(IF H2HasListener(s, v, 3) THEN H2Tell(s, v, "altsvc", <<IntV(frame.id), Text(frame.origin), Text(frame.value)>>) ELSE s)
       [] frame.type = 12 -> H2Did(H2Tell(origins.s, v, "origin", <<Val(origins)>>))
       [] OTHER -> H2Did(s)
H2GiveHeaders(s, v, stream, frame) ==
  LET flow == H2Flow(s, stream)
      headers == CreateArrayFromList(s, FoldLeftSeq([i \in DOMAIN flow.headers |-> <<Str(flow.headers[i].name), Str(flow.headers[i].value)>>]))
      hidden == SelectSeq(flow.headers, LAMBDA header : header.isSecret)
      secrets == CreateArrayFromList(headers.s, [i \in DOMAIN hidden |-> Str(hidden[i].name)])
      given == H2SetFlow(secrets.s, stream, [headers |-> <<>>, size |-> 0, kept |-> flow.kept + flow.size])
  IN H2Tell(given, v, "headers", <<stream, IntV(frame.id), IntV(flow.category), IntV(frame.flags), Val(headers), Val(secrets)>>)
H2TellNotSent(s, v, item, error) ==
  LET id == IF item.type = 5 THEN item.promised ELSE item.id
      stream == H2OpenOf(s, v, id)
      isGone == error \in {"SESSION_CLOSING", "STREAM_CLOSED", "STREAM_CLOSING"}
      size == H2Flow(s, stream).size
      freed == IF ~isGone \/ stream = Absent THEN s ELSE IF H2Flow(s, stream).headers = <<>> THEN s ELSE H2SetFlow(H2Set(s, v, [memory |-> H2Link(s, v).memory - size]), stream, [headers |-> <<>>, size |-> 0])
      reason == CASE error \in {"STREAM_CLOSED", "REFUSED_STREAM"} -> H2Reasons[error] [] error = "HEADER_COMP" -> H2Reasons["COMPRESSION_ERROR"] [] error = "FRAME_SIZE_ERROR" -> H2Reasons["FRAME_SIZE_ERROR"]
                  [] error = "FLOW_CONTROL" -> H2Reasons["FLOW_CONTROL_ERROR"] [] error \in {"PROTO", "HTTP_HEADER", "HTTP_MESSAGING"} -> H2Reasons["PROTOCOL_ERROR"] [] OTHER -> H2Reasons["INTERNAL_ERROR"]
  IN IF isGone /\ item.type # 7 THEN freed ELSE H2Tell(freed, v, "frameError", <<IntV(item.id), IntV(item.type), Num(H2NumOf(reason))>>)
H2TellSent(state, v, item) ==
  LET s == H2Count(state, v, LAMBDA counts : [counts EXCEPT !.framesWritten = @ + 1])
      link == H2Link(s, v)
  IN IF item.type # 7 THEN s ELSE IF link.goaways > 0 THEN H2Set(s, v, [goaways |-> link.goaways - 1]) ELSE IF link.isClosing \/ link.isDestroyed THEN s ELSE H2Set(s, v, [isGoawaySent |-> TRUE])
H2TellClose(s, v, id, reason) ==
  LET stream == H2OpenOf(s, v, id)
      closed == H2SetFlow(s, stream, [isClosed |-> TRUE, reason |-> reason])
      slots == Slots(closed, stream)
      told == NodeCallTold(closed, stream, stream, NodeKept(s, "http2").close, <<Num(H2NumOf(reason)), Bool(slots.flow.isPeerReset)>>, slots.asyncId, slots.triggerId, slots.frame)
  IN IF IsExiting(s) \/ stream = Absent THEN s ELSE IF IsExiting(told.s) THEN told.s ELSE IF Val(told) = Empty THEN H2Destroy(told.s, stream) ELSE IF Val(told) = False THEN H2Destroy(told.s, stream) ELSE told.s
H2TellData(s, v, id, octets) ==
  LET stream == H2OpenOf(s, v, id)
      consumed == H2Edit(s, v, LAMBDA h : H2ConsumeOf(h, 0, Len(octets)))
  IN IF octets = <<>> \/ IsExiting(s) THEN s ELSE IF stream = Absent THEN consumed
     ELSE H2Deliver(H2CountFlow(consumed, stream, LAMBDA counts : [counts EXCEPT !.read = @ + Len(octets), !.firstRead = IF @ = Absent THEN NodeUptime(s) ELSE @]), v, stream, id, octets)
H2Deliver(s, v, stream, id, octets) ==
  LET link == H2Link(s, v)
      flow == H2Flow(s, stream)
      room == NodeRoomOf(s, Slots(s, stream).given, Len(octets))
      count == IF room < Len(octets) THEN room ELSE Len(octets)
      counted == H2SetFlow(H2Set(s, v, [memory |-> link.memory + count + 128, inbound |-> link.inbound + count + 128]), stream, [gotten |-> flow.gotten + count, chunks |-> Append(flow.chunks, count), memory |-> flow.memory + count + 128])
      told == NodeGiveRead(SetSlots(counted, stream, [bytesRead |-> Slots(s, stream).bytesRead + count]), stream, IF count = Len(octets) THEN octets ELSE SubSeq(octets, 1, count))
      after == H2Flow(told, stream)
      taken == IF after.isReading THEN H2Edit(told, v, LAMBDA h : H2ConsumeStream(h, id, count)) ELSE H2SetFlow(told, stream, [paused |-> after.paused + count])
      sent == IF H2Link(taken, v).size > 4096 \/ after.available > 4096 THEN H2SendPending(taken, v).s ELSE taken
  IN IF IsExiting(told) \/ after.isDestroyed THEN told ELSE IF count = Len(octets) \/ IsExiting(sent) THEN sent ELSE H2Deliver(sent, v, stream, id, SubSeq(octets, count + 1, Len(octets)))

\* The streams of a session.
H2StreamSize == 424
H2MakeStream(s, v, id, category, options) ==
  LET most == H2Local(H2Of(s, v), 6)
      flow == [session |-> v, id |-> id, reason |-> H2Wide(0), category |-> category, headers |-> <<>>, size |-> 0, kept |-> 0, most |-> IF most > 16777215 THEN 16777215 ELSE most, pairs |-> H2Link(s, v).pairs, isWritable |-> TRUE, isReading |-> FALSE,
               isClosed |-> FALSE, isDestroyed |-> FALSE, hasTrailers |-> H2HasFlag(options, 2), isPeerReset |-> FALSE, gotten |-> 0, chunks |-> <<>>, paused |-> 0, memory |-> 0, queue |-> <<>>, available |-> 0, pipe |-> Absent,
               counts |-> [began |-> NodeUptime(s), written |-> 0, read |-> 0, firstRead |-> Absent, firstWritten |-> Absent, firstHeader |-> Absent]]
      made == NodeWrap(s, H2ArrayOf(s, N("Http2Stream")), N("HTTP2STREAM"), [transport |-> "http2", handle |-> "open", flow |-> flow] @@ NodeStreamStart)
      shut == IF H2HasFlag(options, 1) THEN H2ShutStream(made.s, Val(made)).s ELSE made.s
      link == H2Link(shut, v)
      streams == (id :> Val(made)) @@ link.streams
      Count(counts) == [counts EXCEPT !.streams = @ + 1, !.most = IF @ > Cardinality(DOMAIN streams) THEN @ ELSE Cardinality(DOMAIN streams)]
  IN [s |-> H2Set(shut, v, [streams |-> streams, counts |-> Count(link.counts), memory |-> link.memory + H2StreamSize]), v |-> Val(made)]
\* Runs a change of nghttp2's state in a scope of the session.
H2Resumed(s, stream) == LET flow == H2Flow(s, stream) IN H2Edit(s, flow.session, LAMBDA h : H2ResumeData(h, flow.id))
\* The end of what a stream writes, as [s, error]. The library calls back at once for 1.
H2ShutStream(s, stream) ==
  LET v == H2Flow(s, stream).session
      entered == H2Scope(s, v)
  IN IF H2Flow(s, stream).isDestroyed THEN [s |-> s, error |-> NodeInt(NodeErrno("EPIPE"))] ELSE [s |-> H2Leave(H2Resumed(H2SetFlow(entered.s, stream, [isWritable |-> FALSE]), stream), v, entered.isMine), error |-> 1]
H2WriteStream(s, stream, request, octets) ==
  LET flow == H2Flow(s, stream)
      entered == H2Scope(s, flow.session)
      link == H2Link(s, flow.session)
      queued == H2SetFlow(H2Set(entered.s, flow.session, [memory |-> link.memory + Len(octets), outbound |-> link.outbound + Len(octets)]), stream,
                          [queue |-> Append(flow.queue, [octets |-> octets, at |-> 0, request |-> request]), available |-> flow.available + Len(octets)])
  IN IF ~flow.isWritable \/ flow.isDestroyed THEN [s |-> H2Leave(entered.s, flow.session, entered.isMine), error |-> NodeInt(NodeErrno("EOF"))] ELSE [s |-> H2Leave(H2Resumed(queued, stream), flow.session, entered.isMine), error |-> 0]
H2SpendOutbound(s, stream, count) ==
  LET flow == H2Flow(s, stream)
      link == H2Link(s, flow.session)
  IN H2SetFlow(H2Set(s, flow.session, [memory |-> link.memory - count, outbound |-> link.outbound - count]), stream, [available |-> flow.available - count])
H2ReadStream(s, stream) ==
  LET flow == H2Flow(s, stream)
      entered == H2Scope(s, flow.session)
      reading == H2SetFlow(H2Edit(entered.s, flow.session, LAMBDA h : H2ConsumeStream(h, flow.id, flow.paused)), stream, [isReading |-> TRUE, paused |-> 0])
  IN Ok(IF flow.isDestroyed THEN s ELSE H2Leave(H2StartReading(reading, flow.session), flow.session, entered.isMine), IntV(0))
H2PauseStream(s, stream) == Ok(H2SetFlow(s, stream, [isReading |-> FALSE]), IntV(0))
\* The octets that the library no longer holds.
H2DropChunks(chunks, count, memory) ==
  IF count = 0 THEN [chunks |-> chunks, memory |-> memory] ELSE IF count < chunks[1] THEN [chunks |-> <<chunks[1] - count>> \o Tail(chunks), memory |-> memory] ELSE H2DropChunks(Tail(chunks), count - chunks[1], memory + 128)
Node_http2_Http2Stream_consumeInbound(s, this, a) ==
  LET flow == H2Flow(s, this)
      link == H2Link(s, flow.session)
      isWhole == IF NumLess(a[1].value, PosZero) \/ ~NumLess(a[1].value, NumFromInt(flow.gotten)) THEN FALSE ELSE MathFloor(a[1].value) = a[1].value
      remaining == NodeInt(a[1])
      dropped == H2DropChunks(flow.chunks, flow.gotten - remaining, flow.gotten - remaining)
      freed == H2SetFlow(H2Set(s, flow.session, [memory |-> link.memory - dropped.memory, inbound |-> link.inbound - dropped.memory]), this, [gotten |-> remaining, chunks |-> dropped.chunks, memory |-> flow.memory - dropped.memory])
  IN Ok(IF flow.isDestroyed \/ ~isWhole THEN s ELSE H2StartReading(freed, flow.session), Undefined)
\* The data of a stream for its next frame. A write of nothing is done at once.
H2SkipEmpty(s, stream) ==
  LET flow == H2Flow(s, stream)
      first == flow.queue[1]
      popped == H2SetFlow(s, stream, [queue |-> Tail(flow.queue)])
  IN IF IsExiting(s) \/ flow.queue = <<>> THEN s ELSE IF Len(first.octets) > first.at THEN s ELSE H2SkipEmpty(IF first.request = Absent THEN popped ELSE NodeDoneWrite(popped, stream, first.request, 0), stream)
H2None(s, error) == [s |-> s, error |-> error, count |-> 0, isEnd |-> FALSE, endsLater |-> FALSE]
H2AskData(s, v, id, most) ==
  LET stream == H2StreamOf(s, v, id)
      ready == H2SkipEmpty(H2CountFlow(s, stream, LAMBDA counts : [counts EXCEPT !.firstWritten = IF @ = Absent THEN NodeUptime(s) ELSE @]), stream)
      flow == H2Flow(ready, stream)
      count == IF flow.queue = <<>> THEN 0 ELSE H2Least(flow.available, most)
      spent == IF count = 0 THEN ready ELSE H2CountFlow(H2SpendOutbound(ready, stream, count), stream, LAMBDA counts : [counts EXCEPT !.written = @ + count])
      isEnd == flow.available = count /\ ~flow.isWritable
      endsLater == isEnd /\ flow.hasTrailers
      told == IF endsLater THEN H2Tell(H2SetFlow(spent, stream, [hasTrailers |-> FALSE]), stream, "trailers", <<>>) ELSE spent
      wanted == IF flow.pipe = Absent THEN ready ELSE NodePipeWants(ready, flow.pipe)
      now == H2Flow(wanted, stream)
  IN IF stream = Absent THEN H2None(s, "TEMPORAL_CALLBACK_FAILURE") ELSE IF IsExiting(ready) THEN H2None(ready, "DEFERRED") ELSE IF count = 0 /\ flow.isWritable THEN IF ~IsExiting(wanted) /\ (now.available > 0 \/ ~now.isWritable) THEN H2AskData(wanted, v, id, most) ELSE H2None(wanted, "DEFERRED")
     ELSE [s |-> told, error |-> "", count |-> count, isEnd |-> isEnd, endsLater |-> endsLater]

\* The end of a stream. While its session receives, what is left of it waits for the loop (Destroy, CompleteDestroyCleanup).
Node_http2_Http2Stream_destroy(s, this, a) == Ok(H2Destroy(s, this), Undefined)
H2Destroy(s, stream) ==
  LET flow == H2Flow(s, stream)
      gone == H2SetFlow(s, stream, [isDestroyed |-> TRUE])
  IN IF flow.isDestroyed THEN s ELSE IF H2Link(s, flow.session).isReceiving THEN NodeImmediate(gone, [kind |-> "http2", did |-> "clean", handle |-> stream], TRUE) ELSE H2CleanUp(gone, stream)
H2IsResetDue(s, stream) == LET flow == H2Flow(s, stream) IN \E i \in DOMAIN H2Link(s, flow.session).resets : H2Link(s, flow.session).resets[i] = flow.id
H2CleanUp(s, stream) ==
  LET flow == H2Flow(s, stream)
      v == flow.session
      flushed == IF H2IsResetDue(s, stream) THEN H2FlushReset(s, stream) ELSE s
      link == H2Link(flushed, v)
      size == flow.size + flow.kept + flow.memory + H2StreamSize
      removed == H2Set(flushed, v, [streams |-> [id \in DOMAIN link.streams \ {flow.id} |-> link.streams[id]] @@ <<>>, memory |-> link.memory - size, inbound |-> link.inbound - flow.memory])
      emptied == H2SetFlow(removed, stream, [headers |-> <<>>, size |-> 0, kept |-> 0, memory |-> 0, gotten |-> 0, paused |-> 0, chunks |-> <<>>])
  IN IF H2StreamOf(s, v, flow.id) = Absent THEN flushed ELSE H2AddStreamEntry(NodeImmediate(H2StartReading(emptied, v), [kind |-> "http2", did |-> "cancel", handle |-> stream], TRUE), stream)
H2CancelQueue(s, stream) ==
  LET flow == H2Flow(s, stream)
      Cancel(state, one) == IF IsExiting(state) \/ one.request = Absent THEN state ELSE NodeDoneWrite(state, stream, one.request, NodeInt(NodeErrno("ECANCELED")))
      canceled == WebFold(Cancel, H2SetFlow(H2SpendOutbound(s, stream, flow.available), stream, [queue |-> <<>>]), flow.queue)
      pipe == H2Flow(canceled, stream).pipe
      isSent == \E i \in DOMAIN H2Link(canceled, flow.session).outgoing : H2Link(canceled, flow.session).outgoing[i].stream = stream
  IN IF IsExiting(canceled) \/ isSent THEN canceled ELSE NodeEmitDestroy(IF pipe = Absent THEN canceled ELSE NodeLosePipe(canceled, pipe), Slots(canceled, stream).asyncId)
Node_http2_Http2Stream_rstStream(s, this, a) == Ok(H2ResetWith(s, this, H2WideOf(Val(ToUint32(s, a[1])).value)), Undefined)
\* A cancellation waits until what was written is sent (SubmitRstStream).
H2ResetWith(s, stream, reason) ==
  LET v == H2Flow(s, stream).session
      link == H2Link(s, v)
      marked == H2SetFlow(s, stream, [reason |-> reason])
      sent == H2SendPending(marked, v)
      isCancel == reason = H2Reasons["CANCEL"]
      isIdle == link.isReceiving /\ H2Flow(s, stream).available = 0
  IN IF H2Flow(s, stream).isDestroyed THEN s
     ELSE IF isCancel /\ (isIdle \/ link.isInScope) THEN H2AwaitReset(marked, stream) ELSE IF isIdle \/ (link.isInScope /\ reason = H2Reasons["REFUSED_STREAM"]) THEN H2FlushReset(marked, stream)
     ELSE IF IsExiting(sent.s) THEN sent.s ELSE IF sent.v # 0 THEN H2AwaitReset(sent.s, stream) ELSE H2FlushReset(sent.s, stream)
H2AwaitReset(s, stream) == LET flow == H2Flow(s, stream) IN IF H2IsResetDue(s, stream) THEN s ELSE H2Set(s, flow.session, [resets |-> Append(H2Link(s, flow.session).resets, flow.id)])
H2FlushReset(s, stream) ==
  LET flow == H2Flow(s, stream)
      entered == H2Scope(H2Set(s, flow.session, [resets |-> SelectSeq(H2Link(s, flow.session).resets, LAMBDA id : id # flow.id)]), flow.session)
  IN H2Leave(H2Edit(entered.s, flow.session, LAMBDA h : H2AddRst(h, flow.id, flow.reason, FALSE)), flow.session, entered.isMine)

\* The headers that the library packs into a string and a count (NgHeaders).
H2UpTo(units, from) == LET end == WebFirstOf(units, {0}, from) IN [text |-> SubSeq(units, from, end - 1), next |-> end + 1]
H2ReadHeaders(units, from, acc) ==
  LET name == H2UpTo(units, from)
      value == H2UpTo(units, name.next)
  IN IF from > Len(units) THEN acc ELSE H2ReadHeaders(units, value.next + 1, Append(acc, [name |-> name.text, value |-> value.text, isSecret |-> units[value.next] % 2 = 1]))
H2HeadersOf(s, packed) ==
  LET headers == H2ReadHeaders(NodeBytesOf(Val(Get(s, packed, SV("0"))).value, NodeLatin1), 1, <<>>)
  IN IF Len(headers) > NodeInt(Val(Get(s, packed, SV("1")))) THEN <<[name |-> <<0>>, value |-> <<0>>, isSecret |-> FALSE]>> ELSE headers
\* Queues something of nghttp2's in a scope, where Submit gives [h, v].
H2Submit(s, v, Submit(_)) ==
  LET entered == H2Scope(s, v)
      did == Submit(H2Of(entered.s, v))
  IN [s |-> H2With(entered.s, v, did.h), v |-> did.v, isMine |-> entered.isMine]
H2Submitted(did, v) == Ok(H2Leave(did.s, v, did.isMine), IntV(did.v))
\* A stream for what was queued, or the error.
H2WithStream(did, v, options) == LET made == H2MakeStream(did.s, v, did.v, 3, options) IN IF did.v <= 0 THEN H2Submitted(did, v) ELSE Ok(H2Leave(made.s, v, did.isMine), made.v)
Node_http2_Http2Session_request(s, this, a) ==
  LET headers == H2HeadersOf(s, a[1])
      options == NodeInt(a[2])
      isEmpty == H2HasFlag(options, 1)
  IN H2WithStream(H2Submit(s, this, LAMBDA h : H2SubmitHeaders(h, isEmpty, 0, headers, ~isEmpty)), this, options)
Node_http2_Http2Stream_respond(s, this, a) ==
  LET flow == H2Flow(s, this)
      headers == H2HeadersOf(s, a[1])
      options == NodeInt(a[2])
      isEmpty == H2HasFlag(options, 1) \/ ~flow.isWritable
      did == H2Submit(IF H2HasFlag(options, 2) THEN H2SetFlow(s, this, [hasTrailers |-> TRUE]) ELSE s, flow.session, LAMBDA h : H2SubmitHeaders(h, isEmpty, flow.id, headers, ~isEmpty))
  IN H2Submitted(did, flow.session)
Node_http2_Http2Stream_info(s, this, a) ==
  LET flow == H2Flow(s, this)
      headers == H2HeadersOf(s, a[1])
  IN H2Submitted(H2Submit(s, flow.session, LAMBDA h : H2SubmitHeaders(h, FALSE, flow.id, headers, FALSE)), flow.session)
Node_http2_Http2Stream_trailers(s, this, a) ==
  LET flow == H2Flow(s, this)
      headers == H2HeadersOf(s, a[1])
  IN H2Submitted(H2Submit(s, flow.session, LAMBDA h : IF headers = <<>> THEN H2SubmitData(h, flow.id) ELSE H2SubmitHeaders(h, TRUE, flow.id, headers, FALSE)), flow.session)
Node_http2_Http2Stream_pushPromise(s, this, a) ==
  LET flow == H2Flow(s, this)
      headers == H2HeadersOf(s, a[1])
  IN H2WithStream(H2Submit(s, flow.session, LAMBDA h : H2SubmitPromise(h, flow.id, headers)), flow.session, NodeInt(a[2]))
Node_http2_Http2Stream_priority(s, this, a) == LET v == H2Flow(s, this).session IN Ok(H2Submitted(H2Submit(s, v, LAMBDA h : [h |-> h, v |-> 0]), v).s, Undefined)
Node_http2_Http2Stream_id(s, this, a) == Ok(s, IntV(H2Flow(s, this).id))
Node_http2_Http2Stream_refreshState(s, this, a) ==
  LET id == H2Flow(s, this).id
      h == H2Of(s, H2Flow(s, this).session)
      stream == h.streams[id]
      state == CASE stream.isPush /\ stream.isReadShut -> 3 [] stream.isPush /\ stream.isWriteShut -> 4 [] stream.isReadShut -> 6 [] stream.isWriteShut -> 5 [] OTHER -> 2
      window == stream.localWindow - stream.received
  IN Ok(NodeFillWith(s, H2ArrayOf(s, N("streamState")), IF ~H2HasStream(h, id) THEN <<1, 0, 0, 0, 0, 0>> ELSE <<state, 16, 0, IF stream.isWriteShut THEN 1 ELSE 0, IF stream.isReadShut THEN 1 ELSE 0, IF window < 0 THEN 0 ELSE window>>), Undefined)
Node_http2_Http2Session_refreshState(s, this, a) ==
  LET h == H2Of(s, this)
      told == NodeFillWith(s, H2ArrayOf(s, N("sessionState")), <<h.localWindow, IF h.received < 0 THEN 0 ELSE h.received, h.next, h.localWindow - h.received, h.lastProcessed, h.remoteWindow, H2QueueSize(h), h.encoder.size, h.decoder.size>>)
  IN Ok(IF h.next = 0 THEN NodeWrite(told, H2ArrayOf(s, N("sessionState")), 2, H2NumOf(<<128, 0, 0, 0>>)) ELSE told, Undefined)
Node_http2_Http2Session_setNextStreamID(s, this, a) == LET h == H2SetNextId(H2Of(s, this), NodeInt(a[1])) IN IF h = Empty THEN Ok(s, False) ELSE Ok(H2With(s, this, h), True)
Node_http2_Http2Session_setLocalWindowSize(s, this, a) == LET did == H2SetWindow(H2Of(s, this), NodeInt(a[1])) IN Ok(H2With(s, this, did.h), IntV(did.v))
Node_http2_Http2Session_updateChunksSent(s, this, a) == LET chunks == IntV(H2Link(s, this).chunks) IN Ok(NodeSet(s, this, N("chunksSentSinceLastWrite"), chunks), chunks)
Node_http2_Http2Session_goaway(s, this, a) ==
  LET h == H2Of(s, this)
      last == NodeInt(a[2])
      data == IF Len(a) < 3 THEN <<>> ELSE IF SerIsView(s, a[3]) THEN NodeBytesIn(s, a[3], 0, NodeLengthOf(s, a[3])) ELSE <<>>
      did == H2Submit(s, this, LAMBDA one : [h |-> H2SubmitGoaway(one, IF last <= 0 THEN one.lastProcessed ELSE last, H2WideOf(Val(ToUint32(s, a[1])).value), data), v |-> 0])
      counted == IF H2QueueSize(H2Of(did.s, this)) > H2QueueSize(h) THEN H2Set(did.s, this, [goaways |-> H2Link(s, this).goaways + 1]) ELSE did.s
  IN Ok(IF H2Link(s, this).isDestroyed THEN s ELSE H2Leave(counted, this, did.isMine), Undefined)
Node_http2_Http2Session_altsvc(s, this, a) ==
  LET item == [type |-> 10, flags |-> 0, id |-> NodeInt(a[1]), origin |-> NodeBytesOf(a[2].value, NodeLatin1), value |-> NodeBytesOf(a[3].value, NodeLatin1)] IN Ok(H2Submitted(H2Submit(s, this, LAMBDA h : [h |-> H2AddItem(h, item), v |-> 0]), this).s, Undefined)
H2OriginsFrom(units, from, acc) == LET one == H2UpTo(units, from) IN IF from > Len(units) THEN acc ELSE H2OriginsFrom(units, one.next, Append(acc, one.text))
Node_http2_Http2Session_origin(s, this, a) ==
  LET read == H2OriginsFrom(NodeBytesOf(a[1].value, NodeLatin1), 1, <<>>)
      item == [type |-> 12, flags |-> 0, id |-> 0, origins |-> IF Len(read) > NodeInt(a[2]) THEN <<<<0>>>> ELSE read]
  IN Ok(H2Submitted(H2Submit(s, this, LAMBDA h : [h |-> H2AddItem(h, item), v |-> 0]), this).s, Undefined)

\* Pings and settings that wait for an answer. Each is a resource of its own.
H2PingSize == 104
H2SettingsSize == 240
H2MakeWait(s, provider, v, callback) ==
  LET made == Alloc(s, MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [provider |-> provider, asyncId |-> OneNum, triggerId |-> PosZero, frame |-> s.contextFrame, isHandle |-> FALSE, callback |-> callback, start |-> NodeNow(s)]))
  IN [s |-> NodeAsyncInit(made.s, made.v, made.v), v |-> made.v]
H2EndWait(s, wait, args) == LET told == NodeCallWith(s, wait, Slots(s, wait).callback, args).s IN IF IsExiting(s) THEN s ELSE IF IsExiting(told) THEN told ELSE NodeEmitDestroy(told, Slots(told, wait).asyncId)
H2EndPingCall(s, ping, isAck, payload) == H2EndWait(s, ping, <<Bool(isAck), IntV(NodeNow(s) - Slots(s, ping).start), payload>>)
H2EndSettingsCall(s, settings, isAck) == H2EndWait(s, settings, <<Bool(isAck), IntV(NodeNow(s) - Slots(s, settings).start)>>)
Node_http2_Http2Session_ping(s, this, a) ==
  LET link == H2Link(s, this)
      made == H2MakeWait(s, N("HTTP2PING"), this, a[2])
      payload == IF SerIsView(s, a[1]) THEN NodeBytesIn(s, a[1], 0, 8) ELSE Reverse(H2Wide(NodeNow(s))) \o <<0, 0, 0, 0>>
      did == H2Submit(H2Set(made.s, this, [memory |-> link.memory + H2PingSize]), this, LAMBDA h : [h |-> H2AddPing(h, FALSE, payload), v |-> 0])
  IN IF Len(link.pings) = link.mostPings THEN Ok(H2EndPingCall(made.s, made.v, FALSE, Undefined), False) ELSE Ok(H2Set(H2Leave(did.s, this, did.isMine), this, [pings |-> Append(link.pings, made.v)]), True)
H2TellPing(s, v, frame) ==
  LET link == H2Link(s, v)
      buffer == NodeBuffer(s, frame.octets)
      popped == H2Set(buffer.s, v, [pings |-> Tail(link.pings), memory |-> link.memory - H2PingSize, counts |-> [link.counts EXCEPT !.ping = NodeNow(s) - Slots(s, link.pings[1]).start]])
  IN IF frame.flags % 2 = 1 THEN IF link.pings = <<>> THEN H2TellFault(s, v, "PROTO") ELSE H2EndPingCall(popped, link.pings[1], TRUE, buffer.v)
     ELSE IF H2HasListener(s, v, 2) THEN H2Tell(buffer.s, v, "ping", <<buffer.v>>) ELSE s
\* The place of each setting in the shared array, and its number.
H2SettingRows == <<<<0, 1>>, <<1, 2>>, <<4, 3>>, <<2, 4>>, <<3, 5>>, <<5, 6>>, <<6, 8>>>>
H2GivenSettings(s) ==
  LET array == H2ArrayOf(s, N("settingsBuffer"))
      given == SelectSeq(H2SettingRows, LAMBDA row : H2HasFlag(NodeReadInt(s, array, 7), PackPowers[row[1]]))
  IN [i \in DOMAIN given |-> [id |-> given[i][2], value |-> H2OctetsAt(s, array, given[i][1])]] \o [i \in 1 .. NodeReadInt(s, array, 8) |-> [id |-> NodeReadInt(s, array, 2 * i + 7), value |-> H2OctetsAt(s, array, 2 * i + 8)]]
Node_http2_packSettings(s, this, a) ==
  LET entries == H2GivenSettings(s)
      made == NodeBuffer(s, ConcatMap(entries, H2ToldSetting))
  IN IF H2AreSettings(entries) THEN Ok(made.s, made.v) ELSE Ok(s, Undefined)
Node_http2_refreshDefaultSettings(s, this, a) ==
  LET array == H2ArrayOf(s, N("settingsBuffer")) IN Ok(NodeWrite(NodeFillWith(s, array, <<4096, 1, 65535, 16384, 0, 65535, 0, 127, 0>>), array, 4, H2NumOf(<<255, 255, 255, 255>>)), Undefined)
H2KeepCustom(custom, entry) ==
  LET known == {i \in DOMAIN custom : custom[i].id = entry.id}
  IN IF entry.id < 7 THEN custom ELSE IF known # {} THEN [custom EXCEPT ![CHOOSE i \in known : TRUE].value = entry.value] ELSE IF Len(custom) = 10 THEN custom ELSE Append(custom, [id |-> entry.id, value |-> entry.value, isSeen |-> TRUE])
Node_http2_Http2Session_settings(s, this, a) ==
  LET link == H2Link(s, this)
      entries == H2GivenSettings(s)
      made == H2MakeWait(s, N("HTTP2SETTINGS"), this, a[1])
      did == H2Submit(H2Set(made.s, this, [memory |-> link.memory + H2SettingsSize, localCustom |-> WebFold(H2KeepCustom, link.localCustom, entries)]), this, LAMBDA h : [h |-> H2AddSettings(h, entries), v |-> 0])
  IN IF Len(link.settings) = link.mostSettings THEN Ok(H2EndSettingsCall(made.s, made.v, FALSE), False) ELSE Ok(H2Set(H2Leave(did.s, this, did.isMine), this, [settings |-> Append(link.settings, made.v)]), True)
H2TellAck(s, v) ==
  LET link == H2Link(s, v) IN IF link.settings = <<>> THEN H2TellFault(s, v, "PROTO") ELSE H2EndSettingsCall(H2Set(s, v, [settings |-> Tail(link.settings), memory |-> link.memory - H2SettingsSize]), link.settings[1], TRUE)
H2SeeCustom(custom, entry) == IF entry.id < 7 THEN custom ELSE [i \in DOMAIN custom |-> IF custom[i].id = entry.id THEN [custom[i] EXCEPT !.value = entry.value, !.isSeen = TRUE] ELSE custom[i]] \o <<>>
H2TellSettings(s, v, entries) ==
  LET link == H2Link(s, v)
      bits == NodeReadInt(s, link.fields, 0)
      stale == NodeWriteInt(H2Set(s, v, [remoteCustom |-> WebFold(H2SeeCustom, link.remoteCustom, entries)]), link.fields, 0, IF H2HasFlag(bits, 2) THEN bits - 2 ELSE bits)
  IN IF H2HasFlag(bits, 1) THEN H2Tell(stale, v, "settings", <<>>) ELSE stale
H2ShowSettings(s, settings, custom) ==
  LET array == H2ArrayOf(s, N("settingsBuffer"))
      seen == SelectSeq(custom, LAMBDA one : one.isSeen)
      Show(state, row) == NodeWrite(state, array, row[1], H2NumOf(settings[row[2]]))
      ShowCustom(state, i) == NodeWrite(NodeWriteInt(state, array, 2 * i + 7, seen[i].id), array, 2 * i + 8, H2NumOf(seen[i].value))
  IN Ok(NodeWriteInt(WebFold(ShowCustom, WebFold(Show, s, H2SettingRows), [i \in DOMAIN seen |-> i]), array, 8, Len(seen)), Undefined)
Node_http2_Http2Session_localSettings(s, this, a) == H2ShowSettings(s, H2Of(s, this).local, H2Link(s, this).localCustom)
Node_http2_Http2Session_remoteSettings(s, this, a) == H2ShowSettings(s, H2Of(s, this).remote, H2Link(s, this).remoteCustom)
Node_http2_nghttp2ErrorString(s, this, a) ==
  LET number == NodeInt(Val(ToInt32(s, a[1])))
      rows == SelectSeq(H2ErrorTexts, LAMBDA row : row[1] = 0 - number)
  IN Ok(s, Str(IF rows = <<>> THEN N("Unknown error code") ELSE rows[1][2]))
