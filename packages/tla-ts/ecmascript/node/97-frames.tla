\* The part of a connection of HTTP/2 that calls the program (lib/nghttp2_session.c). The object v keeps the state h of its connection, which H2Of and
\* H2With read and set. It is always back there when the program runs, since what the program calls changes it too. The operators H2Tell… and
\* H2Ask… are the calls. A handler gives [s, e] with an error's name, or "".
H2Edit(s, v, Change(_)) == H2With(s, v, Change(H2Of(s, v)))
H2Did(s) == [s |-> s, e |-> ""]
H2Failed(s, error) == [s |-> s, e |-> error]
H2CloseStream(s, v, id, reason) == IF ~H2HasStream(H2Of(s, v), id) THEN s ELSE LET told == H2TellClose(s, v, id, reason) IN H2With(told, v, H2ForgetStream(H2Of(told, v), id))
H2CloseIfShut(s, v, id) == LET h == H2Of(s, v) IN IF ~H2HasStream(h, id) THEN s ELSE IF h.streams[id].isReadShut /\ h.streams[id].isWriteShut THEN H2CloseStream(s, v, id, H2Reasons["NO_ERROR"]) ELSE s
H2ShutWrite(s, v, id) == H2CloseIfShut(H2Edit(s, v, LAMBDA h : IF H2HasStream(h, id) THEN [h EXCEPT !.streams[id].isWriteShut = TRUE] ELSE h), v, id)
H2ShutRead(s, v, id) == H2CloseIfShut(H2Edit(s, v, LAMBDA h : IF H2HasStream(h, id) THEN [h EXCEPT !.streams[id].isReadShut = TRUE] ELSE h), v, id)
\* A GOAWAY closes the streams past its last one, in the opposite order of the table.
H2CloseAbove(s, v, last, isOurs) ==
  LET h == H2Of(s, v) IN H2CloseEach(s, v, Reverse(SelectSeq(H2TableOrder(h), LAMBDA id : H2IsOurs(h, id) = isOurs /\ id > last)) \o <<>>, 1)
H2CloseEach(s, v, ids, i) == IF i > Len(ids) THEN s ELSE H2CloseEach(H2CloseStream(s, v, ids[i], H2Reasons["REFUSED_STREAM"]), v, ids, i + 1)

\* Whether a frame may go now: its error, or "".
H2SendFault(h, id) == IF ~H2HasStream(h, id) THEN "STREAM_CLOSED" ELSE IF H2IsClosing(h) THEN "SESSION_CLOSING" ELSE IF h.streams[id].isWriteShut THEN "STREAM_SHUT_WR" ELSE ""
H2StateFault(h, id) ==
  LET state == h.streams[id].state IN IF state = "closing" THEN "STREAM_CLOSING" ELSE IF H2IsOurs(h, id) THEN (IF state = "reserved" THEN "INVALID_STREAM_STATE" ELSE "") ELSE IF state = "opened" THEN "" ELSE "INVALID_STREAM_STATE"
H2DataFault(h, id) == LET fault == H2SendFault(h, id) IN IF fault # "" THEN fault ELSE H2StateFault(h, id)
H2HeadersFault(h, id) ==
  LET fault == H2SendFault(h, id)
      state == h.streams[id].state
  IN IF fault # "" THEN fault ELSE IF state = "opened" THEN "" ELSE IF state = "closing" THEN "STREAM_CLOSING" ELSE IF H2IsOurs(h, id) THEN "" ELSE "INVALID_STREAM_STATE"
H2ResponseFault(h, id) ==
  LET fault == H2SendFault(h, id)
      state == h.streams[id].state
  IN IF fault # "" THEN fault ELSE IF ~h.isServer THEN "PROTO" ELSE IF H2IsOurs(h, id) THEN "INVALID_STREAM_ID" ELSE IF state = "opening" THEN "" ELSE IF state = "closing" THEN "STREAM_CLOSING" ELSE "INVALID_STREAM_STATE"
H2PushedFault(h, id) == LET fault == H2SendFault(h, id) IN IF fault # "" THEN fault ELSE IF ~h.isServer \/ h.streams[id].state # "reserved" THEN "PROTO" ELSE IF "received" \in h.goaway THEN "START_STREAM_NOT_ALLOWED" ELSE ""
H2PromiseFault(h, id) ==
  LET fault == H2SendFault(h, id) IN
  IF ~h.isServer THEN "PROTO" ELSE IF fault # "" THEN fault ELSE IF h.remote[2] = H2Wide(0) THEN "PUSH_DISABLED" ELSE IF h.streams[id].state = "closing" THEN "STREAM_CLOSING" ELSE IF "received" \in h.goaway THEN "START_STREAM_NOT_ALLOWED" ELSE ""
H2UpdateFault(h, id) ==
  IF H2IsClosing(h) THEN "SESSION_CLOSING" ELSE IF id = 0 THEN "" ELSE IF ~H2HasStream(h, id) THEN "STREAM_CLOSED" ELSE IF h.streams[id].state = "closing" THEN "STREAM_CLOSING"
  ELSE IF h.streams[id].state = "reserved" /\ H2IsOurs(h, id) THEN "INVALID_STREAM_STATE" ELSE ""

H2PadTo(h, size, most) ==
  LET rest == (size + 9) % 8
      aligned == size + 8 - rest
  IN IF size >= most \/ h.padding = "none" THEN size ELSE IF h.padding = "max" THEN most ELSE IF rest = 0 THEN size ELSE IF aligned < most THEN aligned ELSE most
H2Least(one, other) == IF one < other THEN one ELSE other
H2ToldSetting(one) == <<one.id \div 256, one.id % 256>> \o one.value
H2Counted(octets) == <<Len(octets) \div 256, Len(octets) % 256>> \o octets
\* The frames of a block of headers. What is past the first 16384 octets goes in further frames.
H2Continued(id, payload, from) ==
  LET end == H2Least(Len(payload), from + 16383) IN IF from > Len(payload) THEN <<>> ELSE H2Frame(9, IF end = Len(payload) THEN 4 ELSE 0, id, SubSeq(payload, from, end)) \o H2Continued(id, payload, end + 1)
H2BlockFrames(h, item, payload) ==
  LET size == Len(payload)
      pad == H2PadTo(h, size, H2Least(16384, size + 256)) - size
  IN IF size > 16384 THEN H2Frame(item.type, item.flags - 4, item.id, SubSeq(payload, 1, 16384)) \o H2Continued(item.id, payload, 16385)
     ELSE IF pad = 0 THEN H2Frame(item.type, item.flags, item.id, payload) ELSE H2Frame(item.type, item.flags + 8, item.id, <<pad - 1>> \o payload \o Repeat(0, pad - 1))
\* Makes the octets of a frame other than DATA: [h, item, error, octets].
H2Prepare(h, item) ==
  LET id == item.id
      Bad(now, error) == [h |-> now, item |-> item, error |-> error, octets |-> <<>>]
      Good(now, payload) == [h |-> now, item |-> item, error |-> "", octets |-> H2Frame(item.type, item.flags, id, payload)]
      acked == IF item.flags = 1 THEN [h EXCEPT !.acks = @ - 1] ELSE h
      Block(now, one, prefix) ==
        LET did == H2Encode(now.encoder, one.headers)
            sent == [now EXCEPT !.encoder = did.encoder]
        IN IF H2Bound(one.headers) + (IF one.type = 1 THEN 5 ELSE 0) > now.mostBlock THEN Bad(now, "FRAME_SIZE_ERROR") ELSE [h |-> sent, item |-> one, error |-> "", octets |-> H2BlockFrames(now, one, prefix \o did.octets)]
      Sent(did, last) == IF did.error = "" THEN [did EXCEPT !.h.lastSent = last] ELSE did
      opened == H2OpenStream(h, id, "initial")
      asked == [opened EXCEPT !.streams[id].http = H2AskedMethod(item.headers)]
      isReserved == IF H2HasStream(h, id) THEN h.streams[id].state = "reserved" ELSE FALSE
      fault == IF isReserved THEN H2PushedFault(h, id) ELSE H2HeadersFault(h, id)
      category == IF isReserved THEN "push response" ELSE IF H2ResponseFault(h, id) = "" THEN "response" ELSE "headers"
  IN CASE item.type = 1 /\ item.category = "request" ->
            (IF item.isCanceled THEN Bad(opened, "STREAM_CLOSING") ELSE IF H2IsClosing(opened) \/ "received" \in h.goaway THEN Bad(opened, "START_STREAM_NOT_ALLOWED") ELSE Sent(Block(asked, item, <<>>), id))
       [] item.type = 1 -> (IF category # "response" /\ fault # "" THEN Bad(h, fault) ELSE Block(h, [item EXCEPT !.category = category], <<>>))
       [] item.type = 3 -> (IF H2IsClosing(h) THEN Bad(h, "SESSION_CLOSING") ELSE IF ~item.needsNoStream /\ ~H2HasStream(h, id) THEN Bad(h, "STREAM_CLOSED") ELSE Good(h, item.reason))
       [] item.type = 4 -> (IF item.flags = 1 /\ H2IsClosing(acked) THEN Bad(acked, "SESSION_CLOSING") ELSE Good(acked, ConcatMap(item.entries, H2ToldSetting)))
       [] item.type = 5 -> (IF H2PromiseFault(h, id) # "" THEN Bad(h, H2PromiseFault(h, id)) ELSE Sent(Block(h, item, H2Wide(item.promised)), item.promised))
       [] item.type = 6 -> (IF "terminating" \in h.goaway THEN Bad(acked, "SESSION_CLOSING") ELSE Good(acked, item.octets))
       [] item.type = 7 -> Good([h EXCEPT !.localLast = item.last], H2Wide(item.last) \o item.reason \o item.data)
       [] item.type = 8 -> (IF H2UpdateFault(h, id) # "" THEN Bad(h, H2UpdateFault(h, id)) ELSE Good(h, H2Wide(item.size)))
       [] item.type = 10 ->
            (IF H2IsClosing(h) THEN Bad(h, "SESSION_CLOSING") ELSE IF id # 0 /\ ~H2HasStream(h, id) THEN Bad(h, "STREAM_CLOSED") ELSE IF id # 0 /\ ~H2IsLive(h, id) THEN Bad(h, "STREAM_CLOSING") ELSE Good(h, H2Counted(item.origin) \o item.value))
       [] item.type = 12 -> (IF H2IsClosing(h) THEN Bad(h, "SESSION_CLOSING") ELSE Good(h, ConcatMap(item.origins, H2Counted)))

\* Sends everything that may go now.
H2Send(s, v) ==
  LET h == H2Of(s, v)
      Pop(queue, now) == H2SendItem(H2With(s, v, now), v, queue[1])
      id == H2NextData(h)
  IN IF IsExiting(s) THEN s
     ELSE IF h.phase = "magic" THEN H2Send(H2PutOctets(H2With(s, v, [h EXCEPT !.phase = "pop"]), v, H2Magic), v)
     ELSE IF h.urgent # <<>> THEN H2Send(Pop(h.urgent, [h EXCEPT !.urgent = Tail(@)]), v)
     ELSE IF h.regular # <<>> THEN H2Send(Pop(h.regular, [h EXCEPT !.regular = Tail(@)]), v)
     ELSE IF h.requests # <<>> /\ ~H2IsSendFull(h) THEN H2Send(Pop(h.requests, [h EXCEPT !.requests = Tail(@)]), v)
     ELSE IF h.remoteWindow > 0 /\ id # 0 THEN H2Send(H2SendData(s, v, id), v)
     ELSE s
H2SendItem(s, v, item) ==
  LET did == H2Prepare(H2Of(s, v), item)
      s1 == H2With(s, v, [did.h EXCEPT !.isActive = did.error = ""])
      isAsked == IF item.type = 1 THEN item.category = "request" ELSE FALSE
      isTold == item.type # 8 /\ (item.type # 3 \/ did.error # "STREAM_CLOSED")
      told == IF isTold THEN H2TellNotSent(s1, v, item, did.error) ELSE s1
      sent == H2AfterSent(H2TellSent(H2PutOctets(s1, v, did.octets), v, did.item), v, did.item)
  IN IF did.error # "" THEN (IF isAsked THEN H2CloseStream(told, v, item.id, IF item.isCanceled THEN item.reason ELSE H2Reasons["REFUSED_STREAM"])
                             ELSE IF item.type = 5 THEN H2CloseStream(told, v, item.promised, H2Reasons["INTERNAL_ERROR"]) ELSE told)
     ELSE IF IsExiting(sent) THEN sent ELSE H2Edit(sent, v, LAMBDA h : [h EXCEPT !.isActive = FALSE])
\* What a frame changes once it is sent.
H2AfterSent(s, v, item) ==
  LET h == H2Of(s, v)
      id == item.id
      isKnown == H2HasStream(h, id)
      state == IF item.type # 1 THEN "" ELSE IF item.category = "request" THEN "opening" ELSE IF item.category = "headers" THEN h.streams[id].state ELSE "opened"
      moved == IF item.category = "push response" THEN [h EXCEPT !.streams[id].state = state, !.streams[id].isPush = FALSE, !.outgoing = @ + 1] ELSE [h EXCEPT !.streams[id].state = state]
      ended == IF H2HasFlag(item.flags, 1) THEN H2ShutWrite(H2With(s, v, moved), v, id) ELSE H2CloseIfShut(H2With(s, v, moved), v, id)
      away == H2With(s, v, [h EXCEPT !.goaway = @ \cup (IF item.kind = "terminate" THEN {"terminated", "sent"} ELSE {"sent"})])
  IN CASE IsExiting(s) -> s
       [] item.type = 1 -> (IF ~isKnown THEN s ELSE IF item.hasData THEN H2Edit(ended, v, LAMBDA now : H2SubmitData(now, id).h) ELSE ended)
       [] item.type = 3 -> H2CloseStream(s, v, id, item.reason)
       [] item.type = 7 -> H2CloseAbove(away, v, item.last, FALSE)
       [] item.type = 8 /\ id = 0 -> H2With(s, v, H2ConsumeOf([h EXCEPT !.isUpdateQueued = FALSE], 0, 0))
       [] item.type = 8 /\ isKnown -> (LET now == [h EXCEPT !.streams[id].isUpdateQueued = FALSE] IN H2With(s, v, IF h.streams[id].isReadShut THEN now ELSE H2ConsumeOf(now, id, 0)))
       [] OTHER -> s
\* Asks the program for data and sends a frame of it (nghttp2_session_pack_data).
H2SendData(s, v, id) ==
  LET h == H2Of(s, v)
      most == H2Least(H2Least(H2Least(16384, h.streams[id].remoteWindow), h.remoteWindow), H2Remote(h, 5))
      read == H2AskData(s, v, id, most)
      now == H2Of(read.s, v)
      size == H2PadTo(now, read.count, H2Least(most, read.count + 256))
      pad == size - read.count
      flags == (IF read.isEnd /\ ~read.endsLater THEN 1 ELSE 0) + (IF pad > 0 THEN 8 ELSE 0)
      packed == H2Reschedule(now, id, size)
      item == [type |-> 0, flags |-> flags, id |-> id]
      put == H2PutData(H2With(read.s, v, [packed EXCEPT !.isActive = TRUE]), v, id, H2FrameHead(size, 0, flags, id), read.count, pad)
      spent == H2Edit(put, v, LAMBDA one : [one EXCEPT !.remoteWindow = @ - size, !.streams[id].remoteWindow = @ - size])
      told == H2TellSent(IF read.isEnd THEN H2Edit(spent, v, LAMBDA one : H2Detach(one, id)) ELSE spent, v, item)
      ended == IF flags % 2 = 1 THEN H2ShutWrite(told, v, id) ELSE told
      Calmed(one) == [(IF ~read.isEnd /\ H2DataFault(one, id) # "" /\ H2HasStream(one, id) THEN H2Detach(one, id) ELSE one) EXCEPT !.isActive = FALSE]
  IN IF H2DataFault(h, id) # "" THEN H2With(s, v, H2Detach(h, id))
     ELSE IF most <= 0 THEN H2With(s, v, H2Defer(h, id, "window"))
     ELSE IF IsExiting(read.s) THEN read.s
     ELSE IF read.error = "DEFERRED" THEN H2With(read.s, v, H2Defer(now, id, "program"))
     ELSE IF read.error # "" THEN H2With(read.s, v, H2AddRst(H2Detach(now, id), id, H2Reasons["INTERNAL_ERROR"], TRUE))
     ELSE IF size = 0 /\ read.isEnd /\ read.endsLater THEN H2With(read.s, v, H2Detach(packed, id))
     ELSE IF IsExiting(ended) THEN ended ELSE H2Edit(ended, v, Calmed)

\* What the frame that comes says, for the program.
H2FrameOf(h) == [type |-> h.inbound.type, flags |-> h.inbound.flags, id |-> IF h.inbound.type = 5 THEN h.inbound.promised ELSE h.inbound.id, size |-> h.inbound.size, category |-> h.inbound.category]
H2IsStopped(s, v) == H2Of(s, v).inbound.state = "ignore all"
H2Turn(s, v, state) == H2Edit(s, v, LAMBDA h : IF h.inbound.state = "ignore all" THEN h ELSE [h EXCEPT !.inbound.state = state])
H2BadConnection(s, v, error, text) == LET told == H2TellBadFrame(s, v, H2FrameOf(H2Of(s, v)), error) IN IF told.e # "" THEN told ELSE H2Did(H2Edit(told.s, v, LAMBDA h : H2Terminate(h, H2ReasonOf(error), text)))
H2ResetStream(s, v, id, error) == H2Edit(s, v, LAMBDA h : H2AddRst(h, id, H2ReasonOf(error), TRUE))
H2BadStream(s, v, id, error) == LET reset == H2ResetStream(s, v, id, error) IN H2TellBadFrame(reset, v, H2FrameOf(H2Of(reset, v)), error)
\* The error for a block of headers that has to be read but doesn't count, unless there is a worse one.
H2Skipped(did) == IF did.e = "" THEN H2Failed(did.s, "IGN_HEADER_BLOCK") ELSE did
H2Refuse(s, v, error, text) == H2Skipped(H2BadConnection(s, v, error, N("") \o text))

\* The start of a HEADERS frame (session_process_headers_frame).
H2StartHeaders(s, v) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      isKnown == H2HasStream(h, id)
      state == IF isKnown THEN h.streams[id].state ELSE ""
      Named(category) == H2With(s, v, [h EXCEPT !.inbound.category = category])
  IN IF ~isKnown THEN H2StartRequest(Named("request"), v) ELSE IF state = "reserved" THEN H2StartPushed(Named("push response"), v) ELSE IF state = "opening" /\ H2IsOurs(h, id) THEN H2StartResponse(Named("response"), v)
     ELSE H2StartOthers(Named("headers"), v)
H2StartRequest(s, v) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      now == H2With(s, v, [h EXCEPT !.lastReceived = id])
      Refused(error, text) == H2Refuse(now, v, error, text)
      opened == H2OpenStream([h EXCEPT !.lastReceived = id, !.lastProcessed = id], id, "opening")
      ignored == H2Failed(s, "IGN_HEADER_BLOCK")
  IN IF id = 0 THEN H2Refuse(s, v, "PROTO", N("request HEADERS: stream_id == 0"))
     ELSE IF ~h.isServer THEN (IF H2IsIdle(h, id) THEN H2Refuse(s, v, "PROTO", N("request HEADERS: client received request")) ELSE ignored)
     ELSE IF ~H2IsNewPeer(h, id) THEN (IF H2IsOurs(h, id) THEN H2Refuse(s, v, "PROTO", N("request HEADERS: invalid stream_id")) ELSE ignored)
     ELSE IF h.incoming >= H2Local(h, 3) THEN Refused("PROTO", N("request HEADERS: max concurrent streams exceeded"))
     ELSE IF ~H2TakesStreams(h) THEN H2Failed(now, "IGN_HEADER_BLOCK")
     ELSE IF h.inbound.parent = id THEN Refused("PROTO", N("request HEADERS: depend on itself"))
     ELSE IF h.incoming >= h.pendingConcurrent THEN H2Skipped(H2BadStream(now, v, id, "REFUSED_STREAM"))
     ELSE H2TellBegin(H2With(s, v, opened), v, id, "request")
H2StartResponse(s, v) ==
  LET id == H2Of(s, v).inbound.id IN
  IF H2Of(s, v).streams[id].isReadShut THEN H2Refuse(s, v, "STREAM_CLOSED", N("HEADERS: stream closed")) ELSE H2TellBegin(H2Edit(s, v, LAMBDA h : [h EXCEPT !.streams[id].state = "opened"]), v, id, "response")
H2StartPushed(s, v) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      kept == [h EXCEPT !.streams[id].isPush = FALSE, !.streams[id].state = "opened", !.reserved = IF H2IsOurs(h, id) THEN @ ELSE @ - 1, !.incoming = @ + 1]
  IN IF h.isServer THEN H2Refuse(s, v, "PROTO", N("HEADERS: no HEADERS allowed from client in reserved state"))
     ELSE IF h.incoming >= H2Local(h, 3) THEN H2Refuse(s, v, "PROTO", N("push response HEADERS: max concurrent streams exceeded"))
     ELSE IF ~H2TakesStreams(h) THEN H2Failed(s, "IGN_HEADER_BLOCK") ELSE IF h.incoming >= h.pendingConcurrent THEN H2Skipped(H2BadStream(s, v, id, "REFUSED_STREAM"))
     ELSE H2TellBegin(H2With(s, v, kept), v, id, "push response")
H2StartOthers(s, v) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      stream == h.streams[id]
      glitched == H2With(s, v, H2Glitch(h))
      isTunnel == "connect" \in stream.http /\ (h.isServer \/ stream.status \in 200..299)
  IN IF stream.isReadShut THEN H2Refuse(s, v, "STREAM_CLOSED", N("HEADERS: stream closed"))
     ELSE IF isTunnel THEN (IF H2IsStopped(glitched, v) THEN H2Did(glitched) ELSE H2Skipped(H2BadStream(glitched, v, id, "PROTO")))
     ELSE IF (IF H2IsOurs(h, id) THEN stream.state = "opened" ELSE stream.state # "closing") THEN H2TellBegin(s, v, id, "headers") ELSE H2Failed(s, "IGN_HEADER_BLOCK")
H2StartPromise(s, v) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      promised == h.inbound.promised
      now == [h EXCEPT !.lastReceived = promised]
      opened == H2OpenStream([now EXCEPT !.lastProcessed = promised], promised, "reserved")
      stream == h.streams[id]
  IN IF id = 0 THEN H2Refuse(s, v, "PROTO", N("PUSH_PROMISE: stream_id == 0"))
     ELSE IF h.isServer \/ h.local[2] = H2Wide(0) THEN H2Refuse(s, v, "PROTO", N("PUSH_PROMISE: push disabled"))
     ELSE IF ~H2IsOurs(h, id) THEN H2Refuse(s, v, "PROTO", N("PUSH_PROMISE: invalid stream_id"))
     ELSE IF ~H2TakesStreams(h) THEN H2Failed(s, "IGN_HEADER_BLOCK")
     ELSE IF ~H2IsNewPeer(h, promised) THEN H2Refuse(s, v, "PROTO", N("PUSH_PROMISE: invalid promised_stream_id"))
     ELSE IF H2IsIdle(h, id) THEN H2Refuse(s, v, "PROTO", N("PUSH_PROMISE: stream in idle"))
     ELSE IF ~H2IsLive(h, id) \/ ~h.pendingPush \/ h.reserved >= h.mostReserved THEN H2Failed(H2ResetStream(H2With(s, v, now), v, promised, "PUSH_CANCEL"), "IGN_HEADER_BLOCK")
     ELSE IF stream.isReadShut THEN H2Refuse(H2With(s, v, now), v, "STREAM_CLOSED", N("PUSH_PROMISE: stream closed"))
     ELSE IF "connect" \in stream.http /\ stream.status \in 200..299 THEN H2Refuse(H2With(s, v, now), v, "PROTO", N("PUSH_PROMISE: not allowed in CONNECT stream"))
     ELSE H2TellBegin(H2With(s, v, opened), v, promised, "request")
\* Goes on to the block of headers, or to skipping it.
H2EnterBlock(did, v) ==
  LET h == H2Of(did.s, v)
      frame == H2FrameOf(h)
      glitched == H2With(did.s, v, IF frame.type = 1 THEN H2Glitch(h) ELSE h)
  IN IF did.e \in H2Fatal THEN did ELSE IF H2IsStopped(did.s, v) THEN H2Did(did.s)
     ELSE IF did.e = "TEMPORAL_CALLBACK_FAILURE" THEN H2Did(H2Turn(H2ResetStream(did.s, v, frame.id, "INTERNAL"), v, "ignore block"))
     ELSE IF did.e # "" THEN H2Did(H2Turn(glitched, v, "ignore block")) ELSE H2Did(H2Turn(did.s, v, "block"))

\* Decodes what the decoder has of a block (inflate_header_block).
H2Block(s, v, isFinal) ==
  LET h == H2Of(s, v)
      next == H2DecodeNext(h.decoder, isFinal)
      now == [h EXCEPT !.decoder = next.decoder]
      frame == H2FrameOf(h)
      isCounted == h.inbound.state = "block"
      isKnown == H2HasStream(h, frame.id)
      stream == h.streams[frame.id]
      isTrailer == frame.type = 1 /\ frame.category = "headers" /\ (h.isServer \/ "expect final" \notin stream.http)
      checked == H2CheckHeader(h, stream, next.header, h.isServer \/ frame.type = 5, isTrailer)
      s1 == H2With(s, v, IF isCounted /\ isKnown THEN H2SetStream(now, checked.stream) ELSE now)
      told == H2TellHeader(s1, v, frame.id, next.header)
      bad == H2BadStream(s1, v, frame.id, "HTTP_HEADER")
      glitched == H2Edit(bad.s, v, H2Glitch)
      Skip(one) == H2Block(H2Turn(H2ResetStream(one, v, frame.id, "INTERNAL"), v, "ignore block"), v, isFinal)
      reset == IF isCounted /\ H2IsLive(h, frame.id) THEN H2AddRst(now, frame.id, H2Reasons["COMPRESSION_ERROR"], TRUE) ELSE now
  IN CASE IsExiting(s) -> H2Did(s)
       [] next.kind = "bad" -> H2Did(H2With(s, v, H2Break(reset, "COMPRESSION_ERROR", <<>>)))
       [] next.kind = "done" -> H2Did(H2With(s, v, IF isFinal THEN [now EXCEPT !.decoder = H2EndHeaders(@)] ELSE now))
       [] ~isCounted \/ ~isKnown -> H2Block(s1, v, isFinal)
       [] checked.error \in {"IGN_HTTP_HEADER", "REMOVE_HTTP_HEADER"} -> H2Block(s1, v, isFinal)
       [] checked.error # "" -> (IF bad.e # "" THEN bad ELSE IF H2IsStopped(glitched, v) THEN H2Did(glitched) ELSE Skip(glitched))
       [] OTHER -> (IF told.e \in H2Fatal THEN told ELSE IF H2IsStopped(told.s, v) THEN H2Did(told.s) ELSE IF told.e # "" THEN Skip(told.s) ELSE H2Block(told.s, v, isFinal))
\* The end of a block that counts (session_after_header_block_received).
H2EndBlock(s, v) ==
  LET h == H2Of(s, v)
      frame == H2FrameOf(h)
      id == frame.id
      stream == h.streams[id]
      isEnd == H2HasFlag(frame.flags, 1)
      ended == IF frame.type = 5 \/ frame.category = "request" THEN H2EndRequest(stream, frame.type = 5) ELSE IF frame.category # "headers" \/ "expect final" \in stream.http THEN H2EndResponse(stream) ELSE [isGood |-> isEnd, stream |-> stream]
      isGood == ended.isGood /\ (frame.type = 1 /\ isEnd => H2EndsWell(ended.stream))
      s1 == H2With(s, v, H2SetStream(h, ended.stream))
      bad == H2BadStream(s1, v, id, "HTTP_MESSAGING")
      glitched == H2Edit(bad.s, v, H2Glitch)
      told == H2TellFrame(s1, v, frame)
      ranked == H2Edit(told.s, v, LAMBDA now : IF now.isServer /\ frame.category = "request" /\ H2HasStream(now, id) /\ "priority" \in ended.stream.http THEN H2SetPriority(now, id, ended.stream.asked) ELSE now)
  IN IF ~H2IsLive(h, h.inbound.id) \/ ~H2HasStream(h, id) THEN H2Did(s)
     ELSE IF ~isGood THEN (IF bad.e # "" THEN bad ELSE IF H2IsStopped(glitched, v) \/ frame.type = 5 \/ ~isEnd THEN H2Did(glitched) ELSE H2Did(H2Edit(glitched, v, LAMBDA now : [now EXCEPT !.streams[id].isReadShut = TRUE])))
     ELSE IF told.e # "" \/ frame.type = 5 \/ IsExiting(told.s) THEN told ELSE H2Did(IF isEnd THEN H2ShutRead(ranked, v, id) ELSE ranked)

H2EndRst(s, v, reason) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      shut == IF H2HasStream(h, id) THEN [h EXCEPT !.streams[id].isReadShut = TRUE] ELSE h
      told == H2TellFrame(H2With(s, v, shut), v, H2FrameOf(h))
  IN IF id = 0 THEN H2BadConnection(s, v, "PROTO", N("RST_STREAM: stream_id == 0")) ELSE IF H2IsIdle(h, id) THEN H2BadConnection(s, v, "PROTO", N("RST_STREAM: stream in idle"))
     ELSE IF told.e # "" THEN told ELSE LET closed == H2CloseStream(told.s, v, id, reason) IN H2Did(IF IsExiting(closed) THEN closed ELSE H2Edit(closed, v, H2CountReset))
H2EndSettings(s, v) ==
  LET h == H2Of(s, v)
      frame == H2FrameOf(h)
      entries == h.inbound.entries
      table == H2LastOf(entries, 1, Len(entries))
      isMoved == IF table = 0 THEN FALSE ELSE h.inbound.least # H2All /\ h.inbound.least # entries[table].value
      all == IF isMoved THEN Append([entries EXCEPT ![table].value = h.inbound.least], entries[table]) ELSE entries
      ours == H2ApplyLocal([h EXCEPT !.inflight = Tail(@)], Head(h.inflight))
      theirs == H2ApplyRemote(IF h.isTold THEN h ELSE [h EXCEPT !.remote[3] = H2All, !.isTold = TRUE], all, 1)
      settled == IF theirs.h.remote[9] = H2All THEN [theirs.h EXCEPT !.remote[9] = H2Wide(0)] ELSE theirs.h
      answered == IF H2IsClosing(settled) THEN settled ELSE [H2AddItem(settled, [type |-> 4, flags |-> 1, id |-> 0, entries |-> <<>>]) EXCEPT !.acks = @ + 1]
  IN IF frame.id # 0 THEN H2BadConnection(s, v, "PROTO", N("SETTINGS: stream_id != 0"))
     ELSE IF frame.flags = 1 THEN (IF h.inflight = <<>> THEN H2BadConnection(s, v, "PROTO", N("SETTINGS: unexpected ACK")) ELSE IF ours.isGood THEN H2TellFrame(H2With(s, v, ours.h), v, [entries |-> <<>>] @@ frame) ELSE H2BadConnection(H2With(s, v, ours.h), v, "FLOW_CONTROL", <<>>))
     ELSE IF theirs.error # "" THEN H2BadConnection(H2With(s, v, theirs.h), v, theirs.error, theirs.text)
     ELSE IF Len(answered.urgent) > Len(settled.urgent) /\ settled.acks >= 1000 THEN H2Failed(H2With(s, v, settled), "FLOODED") ELSE H2TellFrame(H2With(s, v, answered), v, [entries |-> all] @@ frame)
H2EndPing(s, v, octets) ==
  LET h == H2Of(s, v)
      frame == H2FrameOf(h)
      isAnswered == frame.flags = 0 /\ ~H2IsClosing(h)
  IN IF frame.id # 0 THEN H2BadConnection(s, v, "PROTO", N("PING: stream_id != 0")) ELSE IF isAnswered /\ h.acks >= 1000 THEN H2Failed(s, "FLOODED")
     ELSE H2TellFrame(H2With(s, v, IF isAnswered THEN H2AddPing(h, TRUE, octets) ELSE h), v, [octets |-> octets] @@ frame)
H2EndGoaway(s, v, octets) ==
  LET h == H2Of(s, v)
      last == H2IdAt(octets, 1)
      told == H2TellFrame(H2With(s, v, [h EXCEPT !.goaway = @ \cup {"received"}, !.remoteLast = last]), v, [last |-> last, reason |-> SubSeq(octets, 5, 8), data |-> SubSeq(octets, 9, Len(octets))] @@ H2FrameOf(h))
  IN IF h.inbound.id # 0 THEN H2BadConnection(s, v, "PROTO", N("GOAWAY: stream_id != 0")) ELSE IF (last > 0 /\ ~H2IsOurs(h, last)) \/ h.remoteLast < last THEN H2BadConnection(s, v, "PROTO", N("GOAWAY: invalid last_stream_id"))
     ELSE IF told.e # "" \/ IsExiting(told.s) THEN told ELSE H2Did(H2CloseAbove(told.s, v, last, TRUE))
H2EndUpdate(s, v, size) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      stream == h.streams[id]
      grown == [h EXCEPT !.streams[id].remoteWindow = @ + size]
      isResumed == stream.remoteWindow + size > 0 /\ stream.hasData /\ "window" \in stream.waits
      zero == N("WINDOW_UPDATE: window_size_increment == 0")
      Tell(now) == H2TellFrame(H2With(s, v, now), v, H2FrameOf(h))
  IN IF id = 0 THEN (IF size = 0 THEN H2BadConnection(s, v, "PROTO", zero) ELSE IF H2Most - size < h.remoteWindow THEN H2BadConnection(s, v, "FLOW_CONTROL", <<>>) ELSE Tell([h EXCEPT !.remoteWindow = @ + size]))
     ELSE IF H2IsIdle(h, id) THEN H2BadConnection(s, v, "PROTO", N("WINDOW_UPDATE to idle stream")) ELSE IF ~H2HasStream(h, id) THEN H2Did(s)
     ELSE IF stream.state = "reserved" /\ ~H2IsOurs(h, id) THEN H2BadConnection(s, v, "PROTO", N("WINDOW_UPADATE to reserved stream"))
     ELSE IF size = 0 THEN H2BadConnection(s, v, "PROTO", zero) ELSE IF H2Most - size < stream.remoteWindow THEN H2BadConnection(s, v, "FLOW_CONTROL", N("WINDOW_UPDATE: window size overflow"))
     ELSE Tell(IF isResumed THEN H2Resume(grown, id, "window") ELSE grown)
H2EndAltsvc(s, v, octets) ==
  LET h == H2Of(s, v)
      frame == H2FrameOf(h)
      size == octets[1] * 256 + octets[2]
      value == SubSeq(octets, 3 + size, Len(octets))
  IN IF (frame.id = 0) = (size = 0) THEN H2TellBadFrame(s, v, frame, "PROTO") ELSE IF frame.id # 0 /\ ~H2IsLive(h, frame.id) THEN H2Did(s) ELSE IF value = <<>> THEN H2TellBadFrame(s, v, frame, "PROTO")
     ELSE H2TellFrame(s, v, [origin |-> SubSeq(octets, 3, 2 + size), value |-> value] @@ frame)
\* The origins of a frame, or Empty for a bad one.
H2ReadOrigins(octets, i, acc) ==
  LET size == octets[i] * 256 + octets[i + 1] IN
  IF i > Len(octets) THEN acc ELSE IF i = Len(octets) THEN Empty ELSE IF i + 1 + size > Len(octets) THEN Empty ELSE H2ReadOrigins(octets, i + 2 + size, IF size = 0 THEN acc ELSE Append(acc, SubSeq(octets, i + 2, i + 1 + size)))
H2EndOrigin(s, v, octets) == LET origins == H2ReadOrigins(octets, 1, <<>>) IN IF origins = Empty THEN H2Did(s) ELSE H2TellFrame(s, v, [origins |-> origins] @@ H2FrameOf(H2Of(s, v)))
H2EndData(s, v) ==
  LET h == H2Of(s, v)
      frame == H2FrameOf(h)
      id == frame.id
      isEnd == H2HasFlag(frame.flags, 1)
      bad == H2BadStream(s, v, id, "HTTP_MESSAGING")
      glitched == H2Edit(bad.s, v, H2Glitch)
      told == H2TellFrame(s, v, frame)
  IN IF ~H2IsLive(h, id) THEN H2Did(s) ELSE IF isEnd /\ ~H2EndsWell(h.streams[id]) THEN (IF bad.e # "" THEN bad ELSE IF H2IsStopped(glitched, v) THEN H2Did(glitched) ELSE H2Did(H2Edit(glitched, v, LAMBDA now : [now EXCEPT !.streams[id].isReadShut = TRUE])))
     ELSE IF told.e # "" \/ ~isEnd \/ IsExiting(told.s) THEN told ELSE H2Did(H2ShutRead(told.s, v, id))

\* The head of a frame says how its body is read: the state, and how many octets have to be there first.
H2Await(h, state, mark) == [h EXCEPT !.inbound.state = state, !.inbound.short = <<>>, !.inbound.mark = mark]
H2Pass(h, state) == LET now == H2Glitch(h) IN IF now.inbound.state = "ignore all" THEN now ELSE [now EXCEPT !.inbound.state = state]
\* Counts the octets of a DATA frame against the windows.
H2CountData(h) ==
  LET size == h.inbound.size
      now == H2Receive(h, 0, size)
  IN IF size = 0 \/ now.inbound.state = "ignore all" \/ ~H2HasStream(h, h.inbound.id) THEN (IF size = 0 THEN h ELSE now) ELSE H2Receive(now, h.inbound.id, size)
H2DataHead(h) ==
  LET id == h.inbound.id
      isKnown == H2HasStream(h, id)
      stream == h.streams[id]
      now == H2CountData(h)
      isPadded == H2HasFlag(h.inbound.flags, 8)
  IN IF id = 0 THEN H2Break(h, "PROTOCOL_ERROR", N("DATA: stream_id == 0")) ELSE IF H2IsIdle(h, id) THEN H2Break(h, "PROTOCOL_ERROR", N("DATA: stream in idle"))
     ELSE IF (IF isKnown THEN stream.isReadShut ELSE FALSE) THEN H2Break(h, "STREAM_CLOSED", N("DATA: stream in half-closed(remote)"))
     ELSE IF ~H2IsLive(h, id) THEN (IF now.inbound.state = "ignore all" THEN now ELSE [now EXCEPT !.inbound.state = "ignore data"])
     ELSE IF H2IsOurs(h, id) /\ stream.state # "opened" THEN H2Break(h, "PROTOCOL_ERROR", N("DATA: stream not opened")) ELSE IF stream.state = "reserved" THEN H2Break(h, "PROTOCOL_ERROR", N("DATA: stream in reserved"))
     ELSE IF now.inbound.state = "ignore all" THEN now ELSE IF isPadded THEN (IF h.inbound.size = 0 THEN H2Break(now, "PROTOCOL_ERROR", N("DATA: insufficient padding space")) ELSE H2Await(now, "data pad", 1))
     ELSE IF h.inbound.size = 0 /\ ~H2HasFlag(h.inbound.flags, 1) THEN H2Pass(now, "data") ELSE [now EXCEPT !.inbound.state = "data"]
H2Head(h, octets) ==
  LET size == (octets[1] * 256 + octets[2]) * 256 + octets[3]
      type == octets[4]
      given == octets[5]
      Only(bits) == BitwiseInt("and", given, bits)
      flags == CASE type = 0 -> Only(9) [] type = 1 -> Only(45) [] type = 5 -> Only(12) [] type \in {4, 6} -> Only(1) [] type \in {2, 3, 7, 8} -> 0 [] OTHER -> given
      now == [h EXCEPT !.inbound = [H2FreshInbound("head", 9) EXCEPT !.type = type, !.flags = flags, !.id = H2IdAt(octets, 6), !.size = size, !.left = size]]
      isPadded == H2HasFlag(flags, 8)
      Sized(isGood, next) == IF isGood THEN next ELSE [now EXCEPT !.inbound.state = "bad size"]
      Padded(next, text) == IF ~isPadded THEN next ELSE IF size = 0 THEN H2Break(now, "PROTOCOL_ERROR", text) ELSE H2Await(now, "start", 1)
      glitched == H2Glitch(now)
  IN CASE size > H2Local(h, 5) -> H2Break(now, "FRAME_SIZE_ERROR", N("too large frame size"))
       [] type = 0 -> H2DataHead(now)
       [] type = 1 -> Padded(IF ~H2HasFlag(flags, 32) THEN H2Await(now, "start", 0) ELSE Sized(size >= 5, H2Await(now, "start", 5)), N("HEADERS: insufficient padding space"))
       [] type = 2 -> Sized(size = 5, IF glitched.inbound.state = "ignore all" THEN glitched ELSE H2Await(glitched, "start", 5))
       [] type \in {3, 8} -> Sized(size = 4, H2Await(now, "start", 4))
       [] type = 4 -> Sized(size % 6 = 0 /\ (flags = 0 \/ size = 0), IF h.acks >= 1000 /\ flags = 0 THEN [now EXCEPT !.inbound.state = "flooded"]
                        ELSE IF size \div 6 > h.mostSettings THEN H2Break(now, "ENHANCE_YOUR_CALM", N("SETTINGS: too many setting entries")) ELSE H2Await(now, "settings", IF size = 0 THEN 0 ELSE 6))
       [] type = 5 -> Padded(Sized(size >= 4, H2Await(now, "start", 4)), N("PUSH_PROMISE: insufficient padding space"))
       [] type = 6 -> Sized(size = 8, H2Await(now, "start", 8))
       [] type = 7 -> Sized(size >= 8, H2Await(now, "start", 8))
       [] type = 9 -> H2Break(now, "PROTOCOL_ERROR", N("CONTINUATION: unexpected"))
       [] type = 10 /\ ~h.isServer -> Sized(size >= 2, H2Await(now, "start", 2))
       [] type = 12 /\ ~h.isServer /\ now.inbound.id = 0 /\ given < 16 -> [now EXCEPT !.inbound.state = "body"]
       [] OTHER -> H2Pass(now, "ignore")

\* Reads what came: [s, e].
H2Read(s, v, octets) ==
  LET did == H2ReadFrom(s, v, octets, 1)
      isFull == H2QueueSize(H2Of(did.s, v)) > 5000
  IN IF ~H2WantsRead(H2Of(s, v)) THEN H2Did(s) ELSE IF did.e = "" /\ ~IsExiting(did.s) /\ isFull THEN H2Failed(did.s, "FLOODED") ELSE did
H2ReadFrom(s, v, input, at) ==
  LET did == H2ReadStep(s, v, input, at) IN
  IF IsExiting(s) THEN H2Did(s) ELSE IF H2IsStopped(s, v) THEN H2Did(s) ELSE IF did.e # "" \/ did.isWaiting THEN [s |-> did.s, e |-> did.e] ELSE H2ReadFrom(did.s, v, input, did.at)
H2ReadStep(s, v, input, at) ==
  LET h == H2Of(s, v)
      inbound == h.inbound
      rest == Len(input) - at + 1
      \* What has to be there whole first.
      lack == inbound.mark - Len(inbound.short)
      count == H2Least(lack, rest)
      short == inbound.short \o SubSeq(input, at, at + count - 1)
      isFull == count = lack
      filled == [h EXCEPT !.inbound.short = short, !.inbound.left = @ - count]
      Go(did) == [s |-> did.s, e |-> did.e, at |-> at + count, isWaiting |-> FALSE]
      Wait(now) == [s |-> H2With(s, v, now), e |-> "", at |-> at + count, isWaiting |-> TRUE]
      Put(now) == Go(H2Did(H2With(s, v, now)))
      Then(did) == Go(IF did.e # "" \/ IsExiting(did.s) THEN did ELSE H2Did(H2Edit(did.s, v, LAMBDA now : IF now.inbound.state = "ignore all" THEN now ELSE [now EXCEPT !.inbound = H2FreshInbound("head", 9)])))
      \* What may come in parts.
      size == H2Least(inbound.left, rest)
      left == inbound.left - size
      part == SubSeq(input, at, at + size - 1)
      Took(did) == [s |-> did.s, e |-> did.e, at |-> at + size, isWaiting |-> FALSE]
      taken == [h EXCEPT !.inbound.left = left]
      Ended(did) == [Then(did) EXCEPT !.at = at + size]
      Partly(now) == [s |-> H2With(s, v, now), e |-> "", at |-> at + size, isWaiting |-> TRUE]
      long == ChunkAppend(inbound.long, part)
      whole == inbound.short \o FoldLeftSeq(ChunkValues(long))
      padding == IF inbound.pad = 0 THEN 0 ELSE inbound.pad - 1
      useful == IF left >= padding THEN size ELSE IF size < padding - left THEN 0 ELSE size - (padding - left)
      spent == H2With(s, v, H2ConsumeOf(taken, 0, size))
      state == inbound.state
  IN CASE state = "magic" -> (IF short # SubSeq(H2Magic, 1, Len(short)) THEN Go(H2Failed(s, "BAD_CLIENT_MAGIC")) ELSE IF isFull THEN Put([h EXCEPT !.inbound = H2FreshInbound("first settings", 9)]) ELSE Wait(filled))
       [] state = "first settings" ->
            (IF ~isFull THEN Wait(filled) ELSE IF short[4] # 4 \/ short[5] % 2 = 1 THEN Go(H2Did(H2Edit(H2TellUnexpected(s, v), v, LAMBDA now : H2Break(now, "PROTOCOL_ERROR", N("SETTINGS expected"))))) ELSE Put([filled EXCEPT !.inbound.state = "head"]))
       [] state = "head" -> (IF ~isFull THEN Wait(filled) ELSE Go(H2BeginFrame(H2With(s, v, H2Head(h, short)), v)))
       [] state = "start" -> (IF ~isFull THEN Wait(filled) ELSE Go(H2StartFrame(H2With(s, v, filled), v, short)))
       [] state = "bad size" -> Go(H2Did(H2With(s, v, H2Break(h, "FRAME_SIZE_ERROR", <<>>))))
       [] state = "flooded" -> Go(H2Failed(s, "FLOODED"))
       [] state = "settings" ->
            (IF ~isFull THEN Wait(filled) ELSE LET told == IF count = 0 /\ inbound.mark = 0 THEN filled ELSE H2TakeSetting(filled, short) IN IF told.inbound.left > 0 THEN Put(H2Await(told, "settings", 6)) ELSE Then(H2EndSettings(H2With(s, v, told), v)))
       [] state = "body" ->
            (IF left > 0 THEN Partly([taken EXCEPT !.inbound.long = long])
             ELSE LET s1 == H2With(s, v, taken) IN Ended(IF inbound.type = 7 THEN H2EndGoaway(s1, v, whole) ELSE IF inbound.type = 10 THEN H2EndAltsvc(s1, v, whole) ELSE H2EndOrigin(s1, v, whole)))
       [] state \in {"block", "ignore block", "data"} /\ rest = 0 /\ inbound.left > 0 -> [s |-> s, e |-> "", at |-> at, isWaiting |-> TRUE]
       [] state \in {"block", "ignore block"} -> Took(H2ReadBlock(s, v, SubSeq(part, 1, useful), left, H2HasFlag(inbound.flags, 4) /\ left + size - useful = padding))
       [] state \in {"continuation", "ignore continuation"} -> (IF isFull THEN Go(H2Continue(s, v, short)) ELSE Wait([h EXCEPT !.inbound.short = short]))
       [] state = "ignore" -> (IF left > 0 THEN Partly(taken) ELSE Ended(H2Did(H2With(s, v, taken))))
       [] state = "data pad" ->
            (IF ~isFull THEN Wait(filled)
             ELSE LET now == H2Consume(filled, inbound.id, 1)
                      padded == [now EXCEPT !.inbound.pad = short[1] + 1]
                  IN Put(IF now.inbound.state = "ignore all" THEN now ELSE IF short[1] > now.inbound.left THEN H2Break(now, "PROTOCOL_ERROR", N("DATA: invalid padding"))
                         ELSE IF now.inbound.left = 0 /\ ~H2HasFlag(inbound.flags, 1) THEN H2Pass(padded, "data") ELSE [padded EXCEPT !.inbound.state = "data"]))
       [] state = "data" /\ ~H2HasStream(h, inbound.id) -> [Put([h EXCEPT !.inbound.state = "ignore data"]) EXCEPT !.at = at]
       [] state = "data" ->
            (LET did == H2ReadData(H2With(s, v, taken), v, SubSeq(part, 1, useful), size - useful)
             IN IF did.e # "" \/ left > 0 \/ IsExiting(did.s) THEN Took(did) ELSE IF H2Of(did.s, v).inbound.state # "data" THEN Took(did) ELSE Ended(H2EndData(did.s, v)))
       [] state = "ignore data" -> (IF left > 0 THEN [Took(H2Did(spent)) EXCEPT !.isWaiting = TRUE] ELSE IF H2IsStopped(spent, v) THEN Took(H2Did(spent)) ELSE Ended(H2Did(spent)))
\* Tells of a frame that counts, whose body follows.
H2BeginFrame(s, v) == IF H2Of(s, v).inbound.state \in {"ignore", "bad size", "ignore data", "ignore all", "flooded"} THEN H2Did(s) ELSE H2AskBegin(s, v)
\* Takes the first octets of a frame's body, of which some frames have no more.
H2StartFrame(s, v, short) ==
  LET h == H2Of(s, v)
      inbound == h.inbound
      isPadded == H2HasFlag(inbound.flags, 8) /\ inbound.pad = 0
      extra == IF inbound.type = 5 THEN 4 ELSE IF H2HasFlag(inbound.flags, 32) THEN 5 ELSE 0
      padded == [h EXCEPT !.inbound.pad = short[1] + 1]
      Reset(did) == IF did.e # "" \/ IsExiting(did.s) THEN did ELSE H2Did(H2Edit(did.s, v, LAMBDA now : IF now.inbound.state = "ignore all" THEN now ELSE [now EXCEPT !.inbound = H2FreshInbound("head", 9)]))
      Kept(now) == H2Did(H2With(s, v, now))
  IN CASE inbound.type \in {1, 5} /\ isPadded ->
            (IF short[1] > inbound.left \/ short[1] + 1 + extra > 1 + inbound.left THEN Kept(H2Break(h, "PROTOCOL_ERROR", IF inbound.type = 1 THEN N("HEADERS: invalid padding") ELSE N("PUSH_PROMISE: invalid padding"))) ELSE Kept(H2Await(padded, "start", extra)))
       [] inbound.type = 1 -> H2EnterBlock(H2StartHeaders(H2With(s, v, [h EXCEPT !.inbound.parent = IF short = <<>> THEN 0 - 1 ELSE H2IdAt(short, 1)]), v), v)
       [] inbound.type = 5 -> H2EnterBlock(H2StartPromise(H2With(s, v, [h EXCEPT !.inbound.promised = H2IdAt(short, 1), !.inbound.category = "request"]), v), v)
       [] inbound.type = 3 -> Reset(H2EndRst(s, v, short))
       [] inbound.type = 6 -> Reset(H2EndPing(s, v, short))
       [] inbound.type = 8 -> Reset(H2EndUpdate(s, v, H2IdAt(short, 1)))
       [] inbound.type = 7 -> Kept([h EXCEPT !.inbound.state = "body"])
       [] inbound.type = 10 -> Kept([h EXCEPT !.inbound.state = IF short[1] * 256 + short[2] > inbound.left THEN "bad size" ELSE "body"])
       [] OTHER -> Reset(H2Did(s))
\* Of the settings that this side knows only the last value of each stays, and the least size of the table.
H2TakeSetting(h, octets) ==
  LET entry == [id |-> octets[1] * 256 + octets[2], value |-> SubSeq(octets, 3, 6)]
      entries == h.inbound.entries
      at == IF entry.id \in {1, 2, 3, 4, 5, 6, 8, 9} THEN H2LastOf(entries, entry.id, Len(entries)) ELSE 0
  IN [h EXCEPT !.inbound.entries = IF at = 0 THEN Append(@, entry) ELSE [@ EXCEPT ![at] = entry], !.inbound.least = IF entry.id = 1 /\ LexLess(entry.value, @) THEN entry.value ELSE @]
H2ReadBlock(s, v, octets, left, isFinal) ==
  LET h == H2Of(s, v)
      fed == H2With(s, v, [h EXCEPT !.inbound.left = left, !.decoder = H2Feed(@, octets)])
      did == IF octets # <<>> \/ isFinal THEN H2Block(fed, v, isFinal) ELSE H2Did(fed)
      now == H2Of(did.s, v)
      ended == IF now.inbound.state = "block" THEN H2EndBlock(did.s, v) ELSE did
      fresh == H2Edit(ended.s, v, LAMBDA one : IF one.inbound.state = "ignore all" THEN one ELSE [one EXCEPT !.inbound = H2FreshInbound("head", 9), !.continuations = 0])
      next == [H2Await(now, IF now.inbound.state = "block" THEN "continuation" ELSE "ignore continuation", 9) EXCEPT !.inbound.pad = 0]
  IN IF did.e # "" \/ IsExiting(did.s) \/ H2IsStopped(did.s, v) THEN did ELSE IF left > 0 THEN did ELSE IF ~H2HasFlag(h.inbound.flags, 4) THEN H2Did(H2With(did.s, v, next))
     ELSE IF ended.e # "" \/ IsExiting(ended.s) THEN ended ELSE H2Did(fresh)
H2Continue(s, v, octets) ==
  LET h == H2Of(s, v)
      size == (octets[1] * 256 + octets[2]) * 256 + octets[3]
      now == [h EXCEPT !.continuations = @ + 1]
      isEnd == H2HasFlag(octets[5], 4)
      isCounted == h.inbound.state = "continuation"
      next == [now EXCEPT !.inbound.left = size, !.inbound.size = @ + size, !.inbound.flags = IF isEnd THEN @ + 4 ELSE @, !.inbound.state = IF isCounted THEN "block" ELSE "ignore block"]
  IN IF octets[4] # 9 \/ H2IdAt(octets, 6) # h.inbound.id THEN H2Did(H2With(s, v, H2Break(h, "PROTOCOL_ERROR", N("unexpected non-CONTINUATION frame or stream_id is invalid"))))
     ELSE IF now.continuations > 8 THEN H2Failed(s, "TOO_MANY_CONTINUATIONS") ELSE IF size > H2Local(h, 5) THEN H2Did(H2With(s, v, H2Break(now, "FRAME_SIZE_ERROR", N("too large frame size"))))
     ELSE IF isCounted THEN H2AskBegin(H2With(s, v, next), v) ELSE H2Did(H2With(s, v, next))
\* A part of the body of a DATA frame, of which some octets at the end are padding.
H2ReadData(s, v, octets, padding) ==
  LET h == H2Of(s, v)
      id == h.inbound.id
      now == IF padding > 0 THEN H2Consume(h, id, padding) ELSE h
      gotten == h.streams[id].gotten + Len(octets)
      counted == [now EXCEPT !.streams[id].gotten = gotten]
      isBad == "expect final" \in h.streams[id].http \/ (h.streams[id].length # 0 - 1 /\ gotten > h.streams[id].length)
      bad == H2BadStream(H2With(s, v, H2ConsumeOf(counted, 0, Len(octets))), v, id, "PROTO")
      glitched == H2Edit(bad.s, v, H2Glitch)
  IN IF now.inbound.state = "ignore all" \/ octets = <<>> THEN H2Did(H2With(s, v, now)) ELSE IF isBad THEN (IF bad.e # "" THEN bad ELSE H2Did(H2Turn(glitched, v, "ignore data"))) ELSE H2Did(H2TellData(H2With(s, v, counted), v, id, octets))
