\* The streams of the event loop and the sockets below them (stream_base.cc, stream_wrap.cc, tcp_wrap.cc, pipe_wrap.cc and libuv's unix/stream.c).
\* The host has the loopback interface only. The state's sockets has each socket by its number:
\* [kind, local, remote, other, inbox, carried, isEnded, isReset, isListening, isShared, isRead, isFree, backlog, owner, sharers], where other is the socket at the other end, or 0,
\* inbox has the octets that came and nobody read, isEnded and isReset tell how the other end stopped, owner is the handle, or Absent, and sharers are
\* the other handles that have it. carried has the sockets that go with the octets of the inbox: [end, n], with the end of the message that brings each.
\* A stream's handle has these slots: socket, its number or 0, fault, an error that waits for the next call, isReading, isReadable, isWritable, isShut,
\* connecting and shutting, the requests or Absent, writes, a list of [request, bytes, carry], and isPolled, which tells that the loop has a task for it.
NodeSocketRoom == 524288
NodeStreamStart ==
  [socket |-> 0, fault |-> "", isReading |-> FALSE, isReadable |-> FALSE, isWritable |-> FALSE, isShut |-> FALSE, isAccepting |-> FALSE, isIpc |-> FALSE, connecting |-> Absent, shutting |-> Absent, writes |-> <<>>,
   isPolled |-> FALSE, bytesRead |-> 0, bytesWritten |-> 0, onread |-> Undefined, given |-> Absent, listener |-> Absent, service |-> 0]
NodeSocketAt(s, n) == NodeState(s).sockets[n]
NodeSetSocket(s, n, fields) == SetNode(s, [sockets |-> [NodeState(s).sockets EXCEPT ![n] = fields @@ @]])
NodeAddSocket(s, fields) ==
  [s |-> SetNode(s, [sockets |-> Append(NodeState(s).sockets, fields @@ [kind |-> "tcp", local |-> Absent, remote |-> Absent, other |-> 0, inbox |-> <<>>, isEnded |-> FALSE, isReset |-> FALSE,
                                                                          isListening |-> FALSE, isShared |-> FALSE, isRead |-> FALSE, isFree |-> FALSE, backlog |-> <<>>, owner |-> Absent, sharers |-> <<>>, carried |-> <<>>])]),
   n |-> Len(NodeState(s).sockets) + 1]
NodePollStream(s, v) == IF v = Absent THEN s ELSE IF Slots(s, v).isPolled \/ Slots(s, v).handle # "open" THEN s ELSE NodeTellProcess(SetSlots(s, v, [isPolled |-> TRUE]), Slots(s, v).process, [kind |-> "stream", handle |-> v])
\* What a stream does at the next turn before the loop looks for events (uv__io_feed).
NodeFeed(s, v) == SetNode(s, [pending |-> Append(NodeState(s).pending, v)])
NodeRunPending(s) ==
  LET pending == NodeState(s).pending
      Step(state, v) == IF IsExiting(state) \/ Slots(state, v).handle # "open" THEN state ELSE IF Slots(state, v).connecting # Absent THEN NodeEndConnect(state, v) ELSE NodeFlush(state, v)
  IN IF pending = <<>> THEN s ELSE WebFold(Step, SetNode(s, [pending |-> <<>>]), pending)
NodeSetActive(s, v) ==
  LET slots == Slots(s, v) IN SetSlots(s, v, [isActive |-> slots.isReading \/ slots.isAccepting])
NodeRequestCount(s, n) == SetNode(s, [requests |-> NodeState(s).requests + n])

\* A request starts as the call that takes it does.
NodeLazyWrap(s, nt) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [provider |-> <<>>, asyncId |-> NumNeg(OneNum), triggerId |-> NumNeg(OneNum), frame |-> Undefined, isHandle |-> FALSE])
NodeStartRequest(s, request, provider, handle) == NodeRequestCount(NodeNameRequest(s, request, provider, handle), 1)
NodeNameRequest(s, request, provider, handle) ==
  LET ids == NodeIds(s)
      before == NodeRead(s, ids, 3)
      s1 == NodeWrite(SetSlots(s, request, [provider |-> provider]), ids, 3, Slots(s, handle).asyncId)
      s2 == NodeAsyncInit(s1, request, request)
  IN NodeWrite(s2, ids, 3, before)
NodeFinishRequest(s, request, args) == NodeTellRequest(NodeRequestCount(s, 0 - 1), request, args)
NodeTellRequest(s, request, args) ==
  LET told == NodeCall(s, request, SV("oncomplete"), args).s
  IN IF IsExiting(told) THEN told ELSE NodeEmitDestroy(told, Slots(told, request).asyncId)
\* A stream's request starts with the members that Node looks at (LibuvStreamWrap::Initialize).
NodeStreamWrap(s, nt, members) ==
  LET made == NodeLazyWrap(s, nt)
      Fill(o, member) == PutProp(o, member[1], DataDesc(member[2], TRUE, TRUE, TRUE))
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetO(made.s, Val(made), WebFold(Fill, O(made.s, Val(made)), <<<<SV("oncomplete"), Null>>, <<SV("callback"), Null>>, <<SV("handle"), Null>>>> \o members)), Val(made))
NodeWriteMembers == <<<<SV("async"), False>>, <<SV("bytes"), IntV(0)>>, <<SV("buffer"), Null>>, <<SV("writeStatus"), Null>>>>
NodeBases_stream_wrap_ShutdownWrap == <<"Async">>
Node_stream_wrap_ShutdownWrap_new(s, nt, a) == NodeStreamWrap(s, nt, <<>>)
NodeBases_stream_wrap_WriteWrap == <<"Async">>
Node_stream_wrap_WriteWrap_new(s, nt, a) == NodeStreamWrap(s, nt, NodeWriteMembers)
NodeBases_tcp_wrap_TCPConnectWrap == <<"Async">>
Node_tcp_wrap_TCPConnectWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
NodeBases_pipe_wrap_PipeConnectWrap == <<"Async">>
Node_pipe_wrap_PipeConnectWrap_new(s, nt, a) == NodeLazyWrap(s, nt)

\* The methods of each stream. NodeStreamWrite, NodeStreamShut and NodeStreamRead choose what is below it.
NodeStreamState(s, i, n) == NodeWriteInt(s, NodeField(s, "stream_wrap", N("streamBaseState")), i, n)
NodeIsStreamAlive(s, v) == CASE Slots(s, v).transport = "tls" -> NodeTlsIsAlive(s, v) [] Slots(s, v).transport = "file" -> Slots(s, v).fd >= 0 [] OTHER -> Slots(s, v).handle # "closed"
NodeStream_readStart(s, this, a) == IF NodeIsStreamAlive(s, this) THEN NodeReadStart(s, this) ELSE Ok(s, NodeErrno("EINVAL"))
NodeStream_readStop(s, this, a) == IF NodeIsStreamAlive(s, this) THEN NodeReadStop(s, this) ELSE Ok(s, NodeErrno("EINVAL"))
NodeReadStart(s, v) ==
  LET slots == Slots(s, v)
      s1 == NodeSetActive(SetSlots(s, v, [isReading |-> TRUE]), v)
  IN CASE slots.transport = "js" -> NodeAskOwner(s, v, SV("onreadstart"), <<>>) [] slots.transport = "tls" -> NodeTlsReadStart(s, v) [] slots.transport = "http2" -> H2ReadStream(s, v) [] slots.transport = "file" -> NodeReadFile(s, v) [] slots.handle # "open" -> Ok(s, NodeErrno("EINVAL")) [] ~slots.isReadable -> Ok(s, NodeErrno("ENOTCONN"))
       [] OTHER -> Ok(IF NodeHasNews(s1, v) THEN NodePollStream(s1, v) ELSE s1, IntV(0))
NodeReadStop(s, v) ==
  LET slots == Slots(s, v)
  IN CASE slots.transport = "js" -> NodeAskOwner(s, v, SV("onreadstop"), <<>>) [] slots.transport = "tls" -> NodeTlsReadStop(s, v) [] slots.transport = "http2" -> H2PauseStream(s, v) [] slots.transport = "file" -> Ok(SetSlots(s, v, [isReading |-> FALSE]), IntV(0)) [] OTHER -> Ok(NodeSetActive(SetSlots(s, v, [isReading |-> FALSE]), v), IntV(0))
\* Whether a stream closes, as [s, v]. A JSStream asks its owner.
NodeIsStreamClosing(s, v) ==
  LET slots == Slots(s, v)
      told == NodeCall(s, v, SV("isClosing"), <<>>)
  IN CASE slots.transport = "js" -> [s |-> told.s, v |-> IF IsAbrupt(told) THEN FALSE ELSE Val(told) = True] [] slots.transport = "tls" -> NodeTlsIsClosing(s, v) [] OTHER -> [s |-> s, v |-> slots.handle # "open"]
NodeHasNews(s, v) == LET socket == NodeSocketAt(s, Slots(s, v).socket) IN IF Slots(s, v).socket = 0 THEN FALSE ELSE socket.inbox # <<>> \/ socket.isEnded \/ socket.isReset
NodeStream_shutdown(s, this, a) ==
  LET did == NodeShutDown(NodeNameRequest(s, a[1], N("SHUTDOWNWRAP"), this), this, a[1])
      ended == H2ShutStream(s, this)
  IN IF Slots(s, this).transport = "http2" THEN Ok(ended.s, IntV(ended.error)) ELSE IF ~NodeIsStreamAlive(s, this) THEN Ok(s, NodeErrno("EINVAL")) ELSE Ok(IF did.error = 0 \/ IsExiting(did.s) THEN did.s ELSE NodeEmitDestroy(did.s, Slots(did.s, a[1]).asyncId), IntV(did.error))
\* Shuts a stream down for a request that has its name, as [s, error] (DoShutdown).
NodeShutDown(s, v, request) ==
  LET slots == Slots(s, v)
      told == NodeAskOwner(s, v, SV("onshutdown"), <<request>>)
      started == SetSlots(NodeRequestCount(s, 1), v, [shutting |-> request, isWritable |-> FALSE])
  IN CASE slots.transport = "js" -> [s |-> told.s, error |-> NodeInt(Val(told))] [] slots.transport = "tls" -> NodeTlsShutDown(s, v, request)
       [] ~slots.isWritable \/ slots.isShut \/ slots.shutting # Absent \/ slots.handle # "open" -> [s |-> s, error |-> NodeInt(NodeErrno("ENOTCONN"))]
       [] OTHER -> [s |-> IF slots.writes = <<>> THEN NodeFeed(started, v) ELSE started, error |-> 0]
NodeStream_useUserBuffer(s, this, a) == Ok(SetSlots(s, this, [given |-> a[1]]), IntV(0))
NodeStream_writeBuffer(s, this, a) == NodeWriteWith(s, this, a, NodeBytesIn(s, a[2], 0, NodeLengthOf(s, a[2])))
NodeStream_writeAsciiString(s, this, a) == NodeWriteWith(s, this, a, NodeBytesOf(a[2].value, NodeLatin1))
NodeStream_writeLatin1String(s, this, a) == NodeWriteWith(s, this, a, NodeBytesOf(a[2].value, NodeLatin1))
NodeStream_writeUtf8String(s, this, a) == NodeWriteWith(s, this, a, NodeBytesOf(a[2].value, NodeUtf8))
NodeStream_writeUcs2String(s, this, a) == NodeWriteWith(s, this, a, NodeBytesOf(a[2].value, NodeUcs2))
NodeStream_writev(s, this, a) ==
  LET list == Val(CreateListFromArrayLike(s, a[2], "all"))
      Bytes(v, encoding) == IF IsString(v) THEN NodeBytesOf(v.value, NodeEncodingOf(encoding, NodeUtf8)) ELSE NodeBytesIn(s, v, 0, NodeLengthOf(s, v))
      parts == IF Arg(a, 3) = True THEN [i \in DOMAIN list |-> Bytes(list[i], Undefined)] ELSE [i \in 1 .. Len(list) \div 2 |-> Bytes(list[2 * i - 1], list[2 * i])]
  IN NodeWriteParts(s, this, a[1], parts, 0)
NodeStream_writeQueueSize_get(s, this) == Ok(s, IntV(NodeQueued(s, this)))
NodeQueued(s, v) == WebFold(LAMBDA sum, one : sum + Len(one.bytes), 0, Slots(s, v).writes)
NodeStream_setBlocking(s, this, a) == Ok(s, IntV(0))
NodeStream_hasPendingRead(s, this, a) == Ok(s, Bool(Slots(s, this).handle = "open" /\ NodeHasNews(s, this)))
NodeStream_fd_get(s, this) == LET slots == Slots(s, this) IN IF ~NodeIsStreamAlive(s, this) THEN Ok(s, NodeErrno("EINVAL")) ELSE IF slots.transport = "tls" THEN NodeStream_fd_get(s, slots.wrap.below) ELSE Ok(s, IntV(IF slots.socket = 0 \/ slots.handle # "open" THEN 0 - 1 ELSE NodeSocketFds + slots.socket))
NodeStream_bytesRead_get(s, this) == Ok(s, IntV(Slots(s, this).bytesRead))
NodeStream_bytesWritten_get(s, this) == Ok(s, IntV(Slots(s, this).bytesWritten))
NodeStream_onread_get(s, this) == Ok(s, Slots(s, this).onread)
NodeStream_onread_set(s, this, v) == Ok(IF IsCallable(s, v) THEN SetSlots(s, this, [onread |-> v]) ELSE s, Undefined)

\* A pipe between processes takes a handle with what it writes.
NodeWriteWith(s, v, a, bytes) ==
  LET carry == IF ~Slots(s, v).isIpc \/ ~IsObject(Arg(a, 3)) THEN 0 ELSE Slots(s, a[3]).socket
  IN NodeWriteParts(IF carry # 0 /\ IsObject(a[1]) THEN NodeSet(s, a[1], N("handle"), a[3]) ELSE s, v, a[1], <<bytes>>, carry)
NodeWriteParts(s, v, given, parts, carry) ==
  LET did == NodePut(s, v, given, parts, carry)
      told == NodeStreamState(NodeStreamState(NodeStreamState(did.s, 2, WebFold(LAMBDA sum, part : sum + Len(part), 0, parts)), 3, IF did.isAsync THEN 1 ELSE 0), 4, did.error)
  IN IF ~NodeIsStreamAlive(s, v) THEN Ok(s, NodeErrno("EINVAL")) ELSE IF IsExiting(did.s) THEN Ok(did.s, IntV(0)) ELSE Ok(told, IF did.error = 0 /\ did.isAsync /\ ~IsObject(given) THEN did.request ELSE IntV(did.error))
\* StreamBase::Write, as [s, error, isAsync, request]. What a socket doesn't take at once goes with a request, which is the one that the
\* caller gave or a new one. The other streams always take one.
NodePut(s, v, given, parts, carry) ==
  LET slots == Slots(s, v)
      isSocket == slots.transport \notin {"js", "tls", "http2"}
      bytes == ConcatMap(parts, LAMBDA part : part)
      sent == IF isSocket /\ carry = 0 THEN NodeStreamWrite(s, v, bytes) ELSE [s |-> s, error |-> "", isDone |-> FALSE, left |-> bytes]
      counted == SetSlots(sent.s, v, [bytesWritten |-> slots.bytesWritten + Len(bytes)])
      made == IF (IF given = Absent THEN FALSE ELSE IsObject(given)) THEN Ok(counted, given) ELSE NodeStreamWrap(counted, NodeField(s, "stream_wrap", N("WriteWrap")), NodeWriteMembers)
      request == Val(made)
      named == NodeNameRequest(made.s, request, N("WRITEWRAP"), v)
      waiting == SetSlots(NodeRequestCount(named, 1), v, [writes |-> Append(Slots(named, v).writes, [request |-> request, bytes |-> sent.left, carry |-> carry])])
      asked == IF slots.transport = "js" THEN NodePutJs(named, v, request, parts) ELSE IF slots.transport = "tls" THEN NodeTlsWrite(named, v, request, bytes) ELSE H2WriteStream(named, v, request, bytes)
  IN IF ~isSocket THEN [s |-> IF asked.error = 0 \/ IsExiting(asked.s) THEN asked.s ELSE NodeEmitDestroy(asked.s, Slots(asked.s, request).asyncId), error |-> asked.error, isAsync |-> asked.error = 0, request |-> request]
     ELSE IF sent.error # "" \/ sent.isDone THEN [s |-> counted, error |-> IF sent.error = "" THEN 0 ELSE NodeInt(NodeErrno(sent.error)), isAsync |-> FALSE, request |-> Absent]
     ELSE [s |-> IF carry = 0 THEN waiting ELSE NodeFeed(waiting, v), error |-> 0, isAsync |-> TRUE, request |-> request]
\* Ends a write's request, which the TLS connection above the stream takes where there is one (EmitAfterWrite).
NodeDoneWrite(s, v, request, status) ==
  LET listener == Slots(s, v).listener
      piped == IF Slots(s, v).transport = "http2" THEN H2Flow(s, v).pipe ELSE Absent
      passed == NodePipeWritten(s, piped, request, status)
      isTaken == IF listener = Absent THEN FALSE ELSE IF NodeHasSlot(s, listener, "wrap") THEN ~Slots(s, listener).wrap.hasOlder ELSE NodeHasSlot(s, listener, "h2")
      taken == IF NodeHasSlot(s, listener, "wrap") THEN NodeTlsAfterWrite(s, listener, status) ELSE H2AfterWrite(s, listener)
  IN IF piped # Absent THEN IF IsExiting(passed) THEN passed ELSE NodeEmitDestroy(passed, Slots(passed, request).asyncId) ELSE IF ~isTaken THEN NodeTellRequest(s, request, <<IntV(status), v, Undefined>>) ELSE IF IsExiting(taken) THEN taken ELSE NodeEmitDestroy(taken, Slots(taken, request).asyncId)
\* What a socket takes at once: [s, error, isDone, left].
NodeStreamWrite(s, v, bytes) ==
  LET slots == Slots(s, v) IN
  IF slots.socket = 0 \/ slots.handle # "open" THEN [s |-> s, error |-> "EBADF", isDone |-> FALSE, left |-> bytes]
  ELSE IF slots.connecting # Absent \/ slots.writes # <<>> THEN [s |-> s, error |-> IF slots.isWritable THEN "" ELSE "EPIPE", isDone |-> FALSE, left |-> bytes]
  ELSE IF ~slots.isWritable THEN [s |-> s, error |-> "EPIPE", isDone |-> FALSE, left |-> bytes]
  ELSE NodeSocketSend(s, slots.socket, bytes)
NodeSocketSend(s, n, bytes) ==
  LET socket == NodeSocketAt(s, n)
      other == NodeSocketAt(s, socket.other)
      room == NodeSocketRoom - Len(other.inbox)
      count == IF other.isRead \/ Len(bytes) <= room THEN Len(bytes) ELSE room
      s1 == NodePollReader(NodeSetSocket(s, socket.other, [inbox |-> other.inbox \o SubSeq(bytes, 1, count)]), socket.other)
  IN IF socket.isReset THEN [s |-> s, error |-> "EPIPE", isDone |-> FALSE, left |-> bytes]
     ELSE IF socket.other = 0 THEN [s |-> IF socket.kind = "pipe" THEN s ELSE NodePollReader(NodeSetSocket(s, n, [isReset |-> TRUE]), n), error |-> IF socket.kind = "pipe" THEN "EPIPE" ELSE "", isDone |-> TRUE, left |-> <<>>]
     ELSE [s |-> IF count = 0 THEN s ELSE s1, error |-> "", isDone |-> count = Len(bytes), left |-> SubSeq(bytes, count + 1, Len(bytes))]
NodePollReader(s, n) == WebFold(LAMBDA state, v : IF Slots(s, v).isReading THEN NodePollStream(state, v) ELSE state, s, NodeHolders(s, n))
NodePollWriter(s, n) == WebFold(LAMBDA state, v : IF Slots(s, v).writes # <<>> THEN NodePollStream(state, v) ELSE state, s, NodeHolders(s, n))

\* What the loop does for a stream (uv__stream_io and uv__server_io).
NodeRunStream(s, v) ==
  LET s0 == SetSlots(s, v, [isPolled |-> FALSE])
      slots == Slots(s0, v)
      socket == NodeSocketAt(s0, slots.socket)
      read == NodeReadStream(s0, v, 32)
  IN IF slots.handle # "open" THEN s0 ELSE IF slots.connecting # Absent THEN NodeEndConnect(s0, v)
     ELSE IF slots.socket = 0 THEN s0 ELSE IF socket.kind = "udp" THEN NodeReadUdp(s0, v, 32) ELSE IF socket.isListening THEN NodeAccept(s0, v)
     ELSE IF IsExiting(read) THEN read ELSE IF Slots(read, v).handle # "open" THEN read ELSE NodeFlush(read, v)
NodeReadStream(s, v, count) ==
  LET slots == Slots(s, v)
      socket == NodeSocketAt(s, slots.socket)
      size == IF slots.listener # Absent THEN (IF NodeHasSlot(s, slots.listener, "wrap") THEN 16384 ELSE 65536) ELSE NodeRoomOf(s, slots.given, 65536)
      carried == socket.carried
      most == IF carried = <<>> THEN size ELSE IF carried[1].end < size THEN carried[1].end ELSE size
      bytes == IF Len(socket.inbox) <= most THEN socket.inbox ELSE SubSeq(socket.inbox, 1, most)
      isCarrying == IF carried = <<>> THEN FALSE ELSE carried[1].end = Len(bytes)
      left == IF isCarrying THEN Tail(carried) ELSE carried
      emptied == NodeSetSocket(s, slots.socket, [inbox |-> SubSeq(socket.inbox, Len(bytes) + 1, Len(socket.inbox)), carried |-> [i \in DOMAIN left |-> [left[i] EXCEPT !.end = @ - Len(bytes)]]])
      taken == IF isCarrying THEN NodeTakeCarried(emptied, v, carried[1].n) ELSE emptied
      freed == IF socket.other = 0 THEN taken ELSE NodePollWriter(taken, socket.other)
      counted == SetSlots(freed, v, [bytesRead |-> slots.bytesRead + Len(bytes)])
      told == NodeGiveRead(IF Len(bytes) < size /\ NodeHasNews(counted, v) THEN NodePollStream(counted, v) ELSE counted, v, bytes)
      stopped == NodeSetActive(SetSlots(s, v, [isReading |-> FALSE]), v)
      failed == SetSlots(stopped, v, [isReadable |-> FALSE, isWritable |-> FALSE])
  IN IF IsExiting(s) \/ slots.handle # "open" \/ ~slots.isReading THEN s
     ELSE IF count = 0 THEN NodePollStream(s, v)
     ELSE IF size = 0 THEN NodeGiveError(s, v, "ENOBUFS")
     ELSE IF socket.inbox # <<>> THEN IF Len(bytes) < size THEN told ELSE NodeReadStream(told, v, count - 1)
     ELSE IF socket.isReset THEN NodeGiveError(failed, v, "ECONNRESET") ELSE IF socket.isEnded THEN NodeGiveError(stopped, v, "EOF") ELSE s
\* The handle of a socket, which the handle v got (AcceptHandle).
NodeHandleFor(s, v, n) ==
  LET kind == NodeSocketAt(s, n).kind
      class == IF kind = "tcp" THEN NodeField(s, "tcp_wrap", N("TCP")) ELSE IF kind = "udp" THEN NodeField(s, "udp_wrap", N("UDP")) ELSE NodeField(s, "pipe_wrap", N("Pipe"))
      ids == NodeIds(s)
      before == NodeRead(s, ids, 3)
      made == Construct(NodeWrite(s, ids, 3, Slots(s, v).asyncId), class, <<IntV(0)>>, class)
      s1 == NodeHoldSocket(NodeWrite(made.s, ids, 3, before), n, Val(made))
  IN [s |-> IF kind = "udp" THEN s1 ELSE SetSlots(s1, Val(made), [isReadable |-> TRUE, isWritable |-> TRUE]), v |-> Val(made)]
NodeHoldSocket(s, n, v) ==
  LET socket == NodeSocketAt(s, n)
  IN SetSlots(NodeSetSocket(s, n, [owner |-> v, sharers |-> IF socket.owner = Absent THEN socket.sharers ELSE Append(socket.sharers, socket.owner)]), v, [socket |-> n])
NodeHolders(s, n) == LET socket == NodeSocketAt(s, n) IN IF socket.owner = Absent THEN <<>> ELSE <<socket.owner>> \o socket.sharers
NodeTakeCarried(s, v, n) == LET made == NodeHandleFor(s, v, n) IN NodeSet(made.s, v, N("pendingHandle"), made.v)
\* Gives what a stream read to its listener, which is the program's function but for a stream that something native took.
\* What the program's own buffer takes of a read. Node.js reads elsewhere once that buffer was detached or can't change, and reports an error.
NodeIsLostBuffer(s, given) == IF given = Absent THEN FALSE ELSE LET slots == O(s, StreamViewOf(s, given).buffer).slots IN slots.detached \/ slots.immutable
NodeRoomOf(s, given, most) == IF given = Absent THEN most ELSE IF NodeIsLostBuffer(s, given) THEN most ELSE NodeLengthOf(s, given)
NodeGiveRead(s, v, bytes) ==
  LET slots == Slots(s, v)
      buffer == StreamBufferOf(s, bytes)
      state == IF slots.given = Absent THEN buffer.s ELSE NodePutBytes(s, slots.given, 0, bytes)
      told == NodeCallWith(NodeStreamState(NodeStreamState(state, 0, Len(bytes)), 1, 0), v, slots.onread, <<IF slots.given = Absent THEN buffer.v ELSE Undefined>>)
  IN IF slots.listener # Absent THEN NodeListenerRead(s, slots.listener, v, bytes) ELSE IF NodeIsLostBuffer(s, slots.given) THEN NodeTellFault(s, v, "EINVAL")
     ELSE IF slots.given # Absent /\ IsObject(Val(told)) THEN SetSlots(told.s, v, [given |-> Val(told)]) ELSE told.s
NodeGiveError(s, v, error) == IF Slots(s, v).listener # Absent THEN NodeListenerError(s, Slots(s, v).listener, v, error) ELSE NodeTellFault(s, v, error)
NodeTellFault(s, v, error) == NodeCallWith(NodeStreamState(NodeStreamState(s, 0, NumToInt(NodeErrno(error).value)), 1, 0), v, Slots(s, v).onread, <<Undefined>>).s
NodeFlush(s, v) ==
  LET slots == Slots(s, v)
      socket == NodeSocketAt(s, slots.socket)
      first == slots.writes[1]
      went == NodeSocketSend(s, slots.socket, first.bytes)
      end == Len(NodeSocketAt(went.s, socket.other).inbox)
      sent == IF first.carry = 0 \/ went.error # "" \/ ~went.isDone \/ socket.other = 0 THEN went
              ELSE [went EXCEPT !.s = NodeSetSocket(@, socket.other, [carried |-> Append(NodeSocketAt(@, socket.other).carried, [end |-> end, n |-> first.carry])])]
      rest == SetSlots(sent.s, v, [writes |-> Tail(slots.writes)])
      told == NodeDoneWrite(NodeRequestCount(rest, 0 - 1), v, first.request, IF sent.error = "" THEN 0 ELSE NodeInt(NodeErrno(sent.error)))
      ended == IF socket.other = 0 THEN s ELSE NodePollReader(NodeSetSocket(s, socket.other, [isEnded |-> TRUE]), socket.other)
      shut == NodeFinishRequest(SetSlots(ended, v, [shutting |-> Absent, isShut |-> TRUE]), slots.shutting, <<IF socket.isReset THEN NodeErrno("ENOTCONN") ELSE IntV(0), v, Undefined>>)
  IN IF IsExiting(s) \/ slots.handle # "open" THEN s
     ELSE IF slots.writes # <<>> THEN IF sent.error # "" \/ sent.isDone THEN NodeFlush(told, v) ELSE SetSlots(sent.s, v, [writes |-> <<[first EXCEPT !.bytes = sent.left]>> \o Tail(slots.writes)])
     ELSE IF slots.shutting # Absent THEN shut ELSE s
NodeEndConnect(s, v) ==
  LET slots == Slots(s, v)
      isUp == slots.fault = ""
      s1 == SetSlots(s, v, [connecting |-> Absent, fault |-> ""])
      told == NodeFinishRequest(s1, slots.connecting, <<IF isUp THEN IntV(0) ELSE NodeErrno(slots.fault), v, slots.connecting, Bool(isUp), Bool(isUp)>>)
      canceled == NodeCancelWrites(told, v)
  IN IF IsExiting(told) THEN told ELSE IF ~isUp THEN canceled ELSE IF Slots(told, v).writes # <<>> \/ Slots(told, v).shutting # Absent THEN NodePollStream(told, v) ELSE told
NodeCancelWrites(s, v) ==
  LET writes == Slots(s, v).writes
  IN IF IsExiting(s) \/ writes = <<>> THEN s ELSE NodeCancelWrites(NodeDoneWrite(NodeRequestCount(SetSlots(s, v, [writes |-> Tail(writes)]), 0 - 1), v, writes[1].request, NodeInt(NodeErrno("ECANCELED"))), v)
NodeAccept(s, v) ==
  LET n == Slots(s, v).socket
      socket == NodeSocketAt(s, n)
      s1 == NodeSetSocket(s, n, [backlog |-> Tail(socket.backlog)])
      made == NodeHandleFor(s1, v, socket.backlog[1])
      told == NodeCall(made.s, v, SV("onconnection"), <<IntV(0), made.v>>).s
  IN IF socket.backlog = <<>> THEN s ELSE IF IsExiting(told) \/ Slots(told, v).handle # "open" THEN told ELSE IF NodeSocketAt(told, n).backlog = <<>> THEN told ELSE NodePollStream(told, v)

\* A stream's socket closes at once, and its requests end as the loop closes the handle.
\* A connection wakes one of the handles that listen, and they take turns.
NodeWakeListener(s, n) ==
  LET waiting == SelectSeq(NodeHolders(s, n), LAMBDA v : Slots(s, v).isAccepting /\ Slots(s, v).handle = "open")
  IN IF waiting = <<>> THEN s ELSE NodePollStream(s, waiting[(Len(NodeState(s).sockets) % Len(waiting)) + 1])
NodeStream_open(s, this, a) ==
  LET n == NodeSocketOf(s, NodeInt(a[1]))
  IN IF n = 0 THEN Ok(s, NodeErrno("EBADF"))
     ELSE Ok(SetSlots(NodeHoldSocket(s, n, this), this, [isReadable |-> TRUE, isWritable |-> TRUE]), IntV(0))
NodeStream_close(s, this, a) == NodeHandle_close(IF Slots(s, this).handle = "open" THEN NodeReleaseSocket(s, this, FALSE) ELSE s, this, a)
NodeReleaseSocket(s, v, isAbrupt) ==
  LET slots == Slots(s, v)
      n == slots.socket
      socket == NodeSocketAt(s, n)
      self == NodeSelf(s)
      links == NodeMember(s, self).links
      unlinked == NodeSetMember(s, self, [links |-> [fd \in {other \in DOMAIN links : links[other] # n} |-> links[fd]]])
      isReset == isAbrupt \/ (socket.inbox # <<>> /\ socket.kind = "tcp")
      others == SelectSeq(NodeHolders(s, n), LAMBDA other : other # v)
      stopped == SetSlots(unlinked, v, [isReading |-> FALSE, isAccepting |-> FALSE])
      s1 == NodeSetSocket(stopped, n, [owner |-> Absent, sharers |-> <<>>, isListening |-> FALSE, local |-> Absent, backlog |-> <<>>, inbox |-> <<>>, other |-> 0])
      s2 == IF socket.other = 0 THEN s1 ELSE NodeLoseSocket(s1, socket.other, isReset)
      s3 == WebFold(LAMBDA state, waiting : NodeLoseSocket(state, NodeSocketAt(state, waiting).other, TRUE), s2, SelectSeq(socket.backlog, LAMBDA waiting : NodeSocketAt(s, waiting).other # 0))
  IN IF n = 0 THEN s ELSE IF others # <<>> THEN NodeSetSocket(stopped, n, [owner |-> others[1], sharers |-> Tail(others)]) ELSE IF NodeIsLinked(unlinked, n) THEN NodeSetSocket(stopped, n, [owner |-> Absent]) ELSE IF socket.kind = "pipe" /\ socket.isListening /\ socket.local # Absent THEN NodeRemovePath(s3, socket.local).s ELSE s3
NodeLoseSocket(s, n, isReset) == NodePollReader(NodeSetSocket(s, n, IF isReset THEN [other |-> 0, isReset |-> TRUE, inbox |-> <<>>] ELSE [other |-> 0, isEnded |-> TRUE]), n)
NodeStreamClosed(s, v) ==
  LET slots == Slots(s, v)
      connected == IF slots.connecting = Absent THEN s
                   ELSE NodeFinishRequest(SetSlots(s, v, [connecting |-> Absent]), slots.connecting, <<NodeErrno("ECANCELED"), v, slots.connecting, False, False>>)
      written == NodeCancelWrites(connected, v)
  IN IF IsExiting(written) \/ slots.shutting = Absent THEN written ELSE NodeFinishRequest(SetSlots(written, v, [shutting |-> Absent]), slots.shutting, <<NodeErrno("ECANCELED"), v, Undefined>>)

\* An address as [family, pieces], where the pieces are the octets of an IPv4 address or the eight parts of an IPv6 one, or Absent.
NodeReadIp4(units) ==
  LET parts == WebSplitOn(units, 46)
      IsPart(part) == Len(part) \in 1 .. 3 /\ (\A i \in DOMAIN part : part[i] \in 48 .. 57) /\ (Len(part) = 1 \/ (IF part = <<>> THEN FALSE ELSE part[1] # 48))
      Value(part) == WebFold(LAMBDA sum, digit : 10 * sum + digit - 48, 0, part)
  IN IF Len(parts) # 4 THEN Absent ELSE IF \E i \in 1 .. 4 : ~IsPart(parts[i]) THEN Absent ELSE IF \E i \in 1 .. 4 : Value(parts[i]) > 255 THEN Absent
     ELSE [family |-> 4, pieces |-> [i \in 1 .. 4 |-> Value(parts[i])]]
\* Deviation from Node: its libuv 1.52 reads only 39 characters of an address before a zone, which loses the end of a longer one.
NodeReadIp6(units) ==
  LET zone == WebFirstOf(units, {37}, 1)
      pieces == IF units = <<>> THEN Absent ELSE WebParseIpv6(SubSeq(units, 1, zone - 1))
  IN IF pieces = Absent THEN Absent ELSE [family |-> 6, pieces |-> pieces]
NodeReadIp(units) == LET address == NodeReadIp4(units) IN IF address = Absent THEN NodeReadIp6(units) ELSE address
NodeIp4Text(octets) == JoinUnits([i \in DOMAIN octets |-> NumToString(NumFromInt(octets[i]))], <<46>>)
NodeIsMapped(pieces) == SubSeq(pieces, 1, 6) = <<0, 0, 0, 0, 0, 65535>>
NodeIpText(address) ==
  LET pieces == address.pieces IN
  IF address.family = 4 THEN NodeIp4Text(pieces)
  ELSE IF NodeIsMapped(pieces) THEN N("::ffff:") \o NodeIp4Text(<<pieces[7] \div 256, pieces[7] % 256, pieces[8] \div 256, pieces[8] % 256>>) ELSE WebWriteIpv6(pieces)
NodeAny4 == [family |-> 4, pieces |-> <<0, 0, 0, 0>>]
NodeAny6 == [family |-> 6, pieces |-> <<0, 0, 0, 0, 0, 0, 0, 0>>]
NodeLoop4 == [family |-> 4, pieces |-> <<127, 0, 0, 1>>]
NodeLoop6 == [family |-> 6, pieces |-> <<0, 0, 0, 0, 0, 0, 0, 1>>]
NodeMapped(address) == LET p == address.pieces IN [family |-> 6, pieces |-> <<0, 0, 0, 0, 0, 65535, 256 * p[1] + p[2], 256 * p[3] + p[4]>>]
NodeUnmapped(address) ==
  LET p == address.pieces IN IF address.family = 4 THEN address ELSE IF NodeIsMapped(p) THEN [family |-> 4, pieces |-> <<p[7] \div 256, p[7] % 256, p[8] \div 256, p[8] % 256>>] ELSE address
NodeIsOurs(address) == NodeUnmapped(address) \in {NodeAny4, NodeAny6, NodeLoop4, NodeLoop6, [family |-> 6, pieces |-> <<65152, 0, 0, 0, 0, 0, 0, 1>>]}

\* An address of a socket is [address, port].
NodeBusyPorts(s, kind) == {NodeState(s).sockets[i].local.port : i \in {one \in DOMAIN NodeState(s).sockets : NodeState(s).sockets[one].kind = kind /\ NodeState(s).sockets[one].local # Absent}}
NodeFreePort(s, kind) == CHOOSE port \in 49152 + Len(NodeState(s).sockets) .. 65535 : port \notin NodeBusyPorts(s, kind)
NodeBases_tcp_wrap_TCP == <<"Stream", "Handle", "Async">>
Node_tcp_wrap_TCP_new(s, nt, a) ==
  LET made == NodeHandle(s, nt, IF NodeInt(a[1]) = 1 THEN N("TCPSERVERWRAP") ELSE N("TCPWRAP"), [transport |-> "tcp"] @@ NodeStreamStart) IN
  IF IsAbrupt(made) THEN made ELSE Ok(WebFold(LAMBDA state, pair : SetV(state, Val(made), pair[1], pair[2], Val(made)).s, made.s, <<<<SV("reading"), False>>, <<NodeSymbol("owner_symbol"), Null>>, <<SV("onconnection"), Null>>>>), Val(made))
NodeOpenSocket(s, v, fields) == LET made == NodeAddSocket(s, [owner |-> v] @@ fields) IN SetSlots(made.s, v, [socket |-> made.n])
NodeBindTcp(s, v, address, port, flags) ==
  LET slots == Slots(s, v)
      opened == IF slots.socket = 0 THEN NodeOpenSocket(s, v, [kind |-> "tcp"]) ELSE s
      n == Slots(opened, v).socket
      chosen == IF port = 0 THEN NodeFreePort(s, "tcp") ELSE port
      local == [address |-> address, port |-> chosen]
      isTaken == \E i \in DOMAIN NodeState(s).sockets : NodeState(s).sockets[i].kind = "tcp" /\ NodeState(s).sockets[i].local = local
      Do(state) == Ok(NodeSetSocket(state, n, [local |-> local, isShared |-> address.family = 6 /\ flags % 2 = 0]), IntV(0))
  IN IF slots.handle # "open" THEN Ok(s, NodeErrno("EINVAL")) ELSE IF address = Absent THEN Ok(s, NodeErrno("EINVAL"))
     ELSE IF flags % 2 = 1 /\ address.family = 4 THEN Ok(s, NodeErrno("EINVAL")) ELSE IF (flags \div 2) % 2 = 1 THEN Ok(opened, NodeErrno("ENOTSUP"))
     ELSE IF NodeSocketAt(opened, n).local # Absent THEN Ok(opened, NodeErrno("EINVAL")) ELSE IF ~NodeIsOurs(address) THEN Ok(opened, NodeErrno("EADDRNOTAVAIL"))
     ELSE IF chosen < 1024 /\ address \notin {NodeAny4, NodeAny6} THEN Ok(opened, NodeErrno("EACCES"))
     ELSE IF isTaken THEN Ok(SetSlots(opened, v, [fault |-> "EADDRINUSE"]), IntV(0)) ELSE Do(opened)
Node_tcp_wrap_TCP_bind(s, this, a) == NodeBindTcp(s, this, NodeReadIp4(ToStr(s, a[1]).c.value.value), NodeInt(a[2]), IF IsNumber(Arg(a, 3)) THEN 2 * (NodeInt(a[3]) \div 2) ELSE 0)
Node_tcp_wrap_TCP_bind6(s, this, a) == NodeBindTcp(s, this, NodeReadIp6(ToStr(s, a[1]).c.value.value), NodeInt(a[2]), IF IsNumber(Arg(a, 3)) THEN NodeInt(a[3]) ELSE 0)
NodeListen(s, v) ==
  LET n == Slots(s, v).socket
      s1 == NodeSetActive(SetSlots(NodeSetSocket(s, n, [isListening |-> TRUE]), v, [isAccepting |-> TRUE]), v)
  IN IF NodeSocketAt(s, n).backlog = <<>> THEN s1 ELSE NodePollStream(s1, v)
Node_tcp_wrap_TCP_listen(s, this, a) ==
  LET slots == Slots(s, this)
      bound == IF slots.socket = 0 THEN NodeBindTcp(s, this, NodeAny4, 0, 0).s ELSE IF NodeSocketAt(s, slots.socket).local = Absent THEN NodeBindTcp(s, this, NodeAny4, 0, 0).s ELSE s
  IN IF slots.handle # "open" THEN Ok(s, NodeErrno("EINVAL")) ELSE IF slots.fault # "" THEN Ok(s, NodeErrno(slots.fault)) ELSE Ok(NodeListen(bound, this), IntV(0))
\* The socket that listens at an address, or 0.
NodeListener(s, address, port) ==
  LET sockets == NodeState(s).sockets
      At(i, wanted) == IF sockets[i].local = Absent \/ sockets[i].kind # "tcp" THEN FALSE ELSE sockets[i].isListening /\ sockets[i].local = [address |-> wanted, port |-> port]
      Of(wanted) == {i \in DOMAIN sockets : At(i, wanted)}
      shared == {i \in Of(NodeAny6) : sockets[i].isShared}
      Pick(found) == CHOOSE i \in found : TRUE
  IN IF Of(address) # {} THEN Pick(Of(address)) ELSE IF address.family = 6 THEN IF Of(NodeAny6) # {} THEN Pick(Of(NodeAny6)) ELSE 0
     ELSE IF Of(NodeAny4) # {} THEN Pick(Of(NodeAny4)) ELSE IF shared # {} THEN Pick(shared) ELSE IF Of(NodeMapped(address)) # {} THEN Pick(Of(NodeMapped(address))) ELSE 0
\* Joins a client's socket to a new one at the listener, and tells the listener before it.
NodeJoin2(s, v, listener, remote, fields) ==
  LET n == Slots(s, v).socket
      made == NodeAddSocket(s, [other |-> n] @@ fields)
      s1 == NodeSetSocket(NodeSetSocket(made.s, n, [other |-> made.n, remote |-> remote]), listener, [backlog |-> Append(NodeSocketAt(s, listener).backlog, made.n)])
  IN NodePollStream(NodeWakeListener(s1, listener), v)
NodeStartConnect(s, v, request, provider) == SetSlots(NodeStartRequest(s, request, provider, v), v, [connecting |-> request, isReadable |-> TRUE, isWritable |-> TRUE])
NodeConnectTcp(s, v, request, given, port) ==
  LET slots == Slots(s, v)
      address == IF given = NodeAny4 THEN NodeLoop4 ELSE IF given = NodeAny6 THEN NodeLoop6 ELSE given
      plain == NodeUnmapped(address)
      opened == IF slots.socket = 0 THEN NodeOpenSocket(s, v, [kind |-> "tcp"]) ELSE s
      n == Slots(opened, v).socket
      local == [address |-> address, port |-> IF NodeSocketAt(opened, n).local = Absent THEN NodeFreePort(opened, "tcp") ELSE NodeSocketAt(opened, n).local.port]
      started == NodeSetSocket(NodeStartConnect(opened, v, request, N("TCPCONNECTWRAP")), n, [local |-> local])
      found == NodeListener(s, plain, port)
      Seen(one) == IF found = 0 THEN one ELSE IF one.family = 4 /\ NodeSocketAt(s, found).local.address.family = 6 THEN NodeMapped(one) ELSE one
      remote == [address |-> address, port |-> port]
  IN IF slots.handle # "open" THEN Ok(s, NodeErrno("EINVAL")) ELSE IF given = Absent THEN Ok(s, NodeErrno("EINVAL")) ELSE IF slots.connecting # Absent THEN Ok(s, NodeErrno("EALREADY"))
     ELSE IF slots.fault # "" THEN Ok(NodeFeed(NodeStartConnect(s, v, request, N("TCPCONNECTWRAP")), v), IntV(0))
     ELSE IF NodeSocketAt(opened, n).remote # Absent THEN Ok(s, NodeErrno("EISCONN"))
     ELSE IF ~NodeIsOurs(address) THEN Ok(opened, NodeErrno("ENETUNREACH"))
     ELSE IF found = 0 THEN Ok(NodePollStream(SetSlots(started, v, [fault |-> "ECONNREFUSED"]), v), IntV(0))
     ELSE Ok(NodeJoin2(started, v, found, remote, [kind |-> "tcp", local |-> [address |-> Seen(plain), port |-> port], remote |-> [address |-> Seen(plain), port |-> local.port]]), IntV(0))
Node_tcp_wrap_TCP_connect(s, this, a) == NodeConnectTcp(s, this, a[1], NodeReadIp4(a[2].value), NodeInt(a[3]))
Node_tcp_wrap_TCP_connect6(s, this, a) == NodeConnectTcp(s, this, a[1], NodeReadIp6(a[2].value), NodeInt(a[3]))
NodeFillAddress(s, v, end) ==
  NodeGive(s, v, <<<<N("address"), Str(NodeIpText(end.address))>>, <<N("family"), IF end.address.family = 4 THEN SV("IPv4") ELSE SV("IPv6")>>, <<N("port"), IntV(end.port)>>>>)
NodeTellAddress(s, this, a, Choose(_), missing) ==
  LET slots == Slots(s, this)
      end == Choose(NodeSocketAt(s, slots.socket))
  IN IF slots.handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE IF slots.fault # "" THEN Ok(s, NodeErrno(slots.fault)) ELSE IF slots.socket = 0 THEN Ok(s, NodeErrno("EINVAL"))
     ELSE IF end = Absent THEN IF missing = "" THEN Ok(NodeFillAddress(s, a[1], [address |-> NodeAny4, port |-> 0]), IntV(0)) ELSE Ok(s, NodeErrno(missing)) ELSE Ok(NodeFillAddress(s, a[1], end), IntV(0))
Node_tcp_wrap_TCP_getsockname(s, this, a) == NodeTellAddress(s, this, a, LAMBDA socket : socket.local, "")
Node_tcp_wrap_TCP_getpeername(s, this, a) == NodeTellAddress(s, this, a, LAMBDA socket : socket.remote, "ENOTCONN")
Node_tcp_wrap_TCP_setNoDelay(s, this, a) == Ok(s, IntV(0))
Node_tcp_wrap_TCP_setKeepAlive(s, this, a) == Ok(s, IntV(0))
Node_tcp_wrap_TCP_setTypeOfService(s, this, a) == IF Slots(s, this).socket = 0 THEN Ok(s, NodeErrno("EBADF")) ELSE Ok(SetSlots(s, this, [service |-> NodeInt(a[1])]), IntV(0))
Node_tcp_wrap_TCP_getTypeOfService(s, this, a) == Ok(s, IF Slots(s, this).socket = 0 THEN NodeErrno("EBADF") ELSE IntV(Slots(s, this).service))
Node_tcp_wrap_TCP_reset(s, this, a) ==
  LET slots == Slots(s, this) IN
  IF slots.handle # "open" THEN Ok(s, IntV(0)) ELSE IF slots.shutting # Absent THEN Ok(s, NodeErrno("EINVAL")) ELSE Ok(NodeHandle_close(NodeReleaseSocket(s, this, TRUE), this, a).s, IntV(0))

\* Pipes, whose addresses are paths of the file system.
NodeBases_pipe_wrap_Pipe == <<"Stream", "Handle", "Async">>
Node_pipe_wrap_Pipe_new(s, nt, a) ==
  NodeHandle(s, nt, IF NodeInt(a[1]) = 1 THEN N("PIPESERVERWRAP") ELSE N("PIPEWRAP"), [transport |-> "pipe", isIpc |-> NodeInt(a[1]) = 2] @@ NodeStreamStart)
Node_pipe_wrap_Pipe_bind(s, this, a) ==
  LET path == ToStr(s, a[1]).c.value.value
      found == NodeFind(s, path, TRUE)
      made == NodeMakeInode(s, found, [NodeInode("socket", NodeStamp(s)) EXCEPT !.mode = NodeMasked(s, 511)])
  IN IF Slots(s, this).handle # "open" \/ path = <<>> \/ Slots(s, this).socket # 0 \/ Len(WebUtf8Encode(path)) > 104 \/ (\E i \in DOMAIN path : path[i] = 0) THEN Ok(s, NodeErrno("EINVAL"))
     ELSE IF found.error = "" THEN Ok(s, NodeErrno("EADDRINUSE")) ELSE IF found.error = "ENOENT" /\ found.parent = 0 THEN Ok(s, NodeErrno("EACCES"))
     ELSE IF found.error # "ENOENT" THEN Ok(s, NodeErrno(found.error)) ELSE IF ~NodeMayChange(s, found.parent) THEN Ok(s, NodeErrno("EACCES"))
     ELSE Ok(NodeOpenSocket(made.s, this, [kind |-> "pipe", local |-> path]), IntV(0))
Node_pipe_wrap_Pipe_listen(s, this, a) == IF Slots(s, this).socket = 0 \/ Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EINVAL")) ELSE Ok(NodeListen(s, this), IntV(0))
NodePipeListener(s, at) ==
  LET sockets == NodeState(s).sockets
      IsAt(i) == IF sockets[i].kind = "pipe" /\ sockets[i].isListening /\ sockets[i].local # Absent THEN NodeFind(s, sockets[i].local, TRUE).at = at ELSE FALSE
      found == {i \in DOMAIN sockets : IsAt(i)}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
Node_pipe_wrap_Pipe_connect(s, this, a) ==
  LET path == a[2].value
      found == NodeFind(s, path, TRUE)
      listener == NodePipeListener(s, found.at)
      opened == IF Slots(s, this).socket = 0 THEN NodeOpenSocket(s, this, [kind |-> "pipe"]) ELSE s
      started == NodeStartConnect(opened, this, a[1], N("PIPECONNECTWRAP"))
      Fail(error) == Ok(NodeFeed(SetSlots(started, this, [fault |-> error]), this), IntV(0))
  IN IF path = <<>> \/ Len(WebUtf8Encode(path)) > 104 \/ (\E i \in DOMAIN path : path[i] = 0) THEN Ok(s, NodeErrno("EINVAL")) ELSE IF found.error # "" THEN Fail(found.error)
     ELSE IF NodeInodeAt(s, found.at).kind # "socket" THEN Fail("ENOTSOCK") ELSE IF ~NodeMay(NodeInodeAt(s, found.at), 2) THEN Fail("EACCES") ELSE IF listener = 0 THEN Fail("ECONNREFUSED")
     ELSE Ok(NodeJoin2(started, this, listener, path, [kind |-> "pipe", remote |-> path]), IntV(0))
Node_pipe_wrap_Pipe_fchmod(s, this, a) ==
  LET socket == NodeSocketAt(s, Slots(s, this).socket)
      found == NodeFind(s, socket.local, TRUE)
      inode == NodeInodeAt(s, found.at)
      want == NodeInt(a[1])
      added == (IF want % 2 = 1 THEN 292 ELSE 0) + (IF want \div 2 = 1 THEN 146 ELSE 0)
  IN IF Slots(s, this).socket = 0 THEN Ok(s, NodeErrno("EBADF")) ELSE IF want \notin 1 .. 3 THEN Ok(s, NodeErrno("EINVAL"))
     ELSE Ok(NodeSetInode(s, found.at, [inode EXCEPT !.mode = BitwiseInt("or", @, added)]), IntV(0))

\* The js_stream binding (js_stream.cc), a stream whose owner is the program's code.
NodeBases_js_stream_JSStream == <<"Stream", "Async">>
Node_js_stream_JSStream_new(s, nt, a) == NodeWrap(s, nt, N("JSSTREAM"), [transport |-> "js", handle |-> "open"] @@ NodeStreamStart)
\* What the owner's function answers with. Without an answer that is EPROTO.
NodeAskOwner(s, v, key, args) == LET told == NodeCall(s, v, key, args) IN Ok(told.s, IF IsAbrupt(told) THEN NodeErrno("EPROTO") ELSE IF IsNumber(Val(told)) THEN Val(told) ELSE IntV(0))
NodePutJs(s, v, request, parts) ==
  LET Add(got, part) == LET buffer == NodeBuffer(got.s, part) IN [s |-> buffer.s, list |-> Append(got.list, buffer.v)]
      buffers == WebFold(Add, [s |-> s, list |-> <<>>], parts)
      list == CreateArrayFromList(buffers.s, buffers.list)
      told == NodeAskOwner(list.s, v, SV("onwrite"), <<request, Val(list)>>)
  IN [s |-> told.s, error |-> NodeInt(Val(told))]
Node_js_stream_JSStream_finishWrite(s, this, a) == Ok(NodeDoneWrite(s, this, a[1], NodeInt(a[2])), Undefined)
Node_js_stream_JSStream_finishShutdown(s, this, a) == Ok(NodeTellRequest(s, a[1], <<a[2], this, Undefined>>), Undefined)
NodeReadOwner(s, v, bytes) ==
  LET slots == Slots(s, v)
      size == IF slots.listener # Absent THEN Len(bytes) ELSE NodeRoomOf(s, slots.given, Len(bytes))
      count == IF Len(bytes) < size THEN Len(bytes) ELSE size
      told == NodeGiveRead(SetSlots(s, v, [bytesRead |-> slots.bytesRead + count]), v, SubSeq(bytes, 1, count))
  IN IF bytes = <<>> \/ IsExiting(s) THEN s ELSE NodeReadOwner(told, v, SubSeq(bytes, count + 1, Len(bytes)))
Node_js_stream_JSStream_readBuffer(s, this, a) == Ok(NodeReadOwner(s, this, NodeBytesIn(s, a[1], 0, NodeLengthOf(s, a[1]))), Undefined)
Node_js_stream_JSStream_emitEOF(s, this, a) == Ok(NodeGiveError(s, this, "EOF"), Undefined)
