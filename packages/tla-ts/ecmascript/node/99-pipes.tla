\* The stream side of a FileHandle (node_file.cc). It reads a part of the file at a time while its listener wants more.
NodeFileStart(fd, from, length) == [fd |-> fd, closing |-> Absent, from |-> from, length |-> length, isBusy |-> FALSE, transport |-> "file", handle |-> "open"] @@ NodeStreamStart
NodeReadFile(s, v) ==
  LET slots == Slots(s, v)
      size == IF slots.length >= 0 /\ slots.length < 65536 THEN slots.length ELSE 65536
      read == NodeReadFd(s, slots.fd, size, slots.from)
      count == IF read.error = "" THEN Len(read.fields) ELSE 0
      moved == SetSlots(read.s, v, [isReading |-> TRUE, isBusy |-> TRUE, length |-> IF slots.length >= 0 THEN slots.length - count ELSE slots.length, from |-> IF slots.from >= 0 THEN slots.from + count ELSE slots.from])
  IN IF slots.closing # Absent THEN Ok(s, NodeErrno("EOF")) ELSE IF slots.isBusy THEN Ok(SetSlots(s, v, [isReading |-> TRUE]), IntV(0)) ELSE IF slots.length = 0 THEN Ok(NodeGiveError(SetSlots(s, v, [isReading |-> TRUE]), v, "EOF"), IntV(0))
     ELSE Ok(NodeRequest(moved, [kind |-> "pipe", did |-> "read", handle |-> v, error |-> read.error, octets |-> IF read.error = "" THEN read.fields ELSE <<>>]), IntV(0))
NodeEndFileRead(s, task) ==
  LET v == task.handle
      s0 == SetSlots(SetNode(s, [requests |-> NodeState(s).requests - 1]), v, [isBusy |-> FALSE, bytesRead |-> Slots(s, v).bytesRead + Len(task.octets)])
      told == IF task.error # "" THEN NodeGiveError(s0, v, task.error) ELSE IF task.octets = <<>> THEN NodeGiveError(s0, v, "EOF") ELSE NodeGiveRead(s0, v, task.octets)
  IN IF IsExiting(told) \/ ~Slots(told, v).isReading THEN told ELSE NodeReadFile(told, v).s

\* The stream_pipe binding (stream_pipe.cc), which the library uses to send a file on an Http2Stream.
Node_stream_pipe_StreamPipe_new(s, nt, a) ==
  LET made == NodeWrap(s, nt, N("STREAMPIPE"), [pipe |-> [source |-> a[1], sink |-> a[2], isClosed |-> TRUE, isReading |-> FALSE, isEnded |-> FALSE, writes |-> 0]])
      v == Val(made)
      linked == NodeSet(NodeSet(NodeSet(NodeSet(made.s, v, N("source"), a[1]), a[1], N("pipeTarget"), v), v, N("sink"), a[2]), a[2], N("pipeSource"), v)
  IN IF Slots(s, a[1]).transport # "file" \/ Slots(s, a[2]).transport # "http2" THEN NodeStop(N("stream_pipe"), "a pipe other than from a file to an Http2Stream")
     ELSE IF IsAbrupt(made) THEN made ELSE Ok(H2SetFlow(SetSlots(linked, a[1], [listener |-> v]), a[2], [pipe |-> v]), v)
NodeBases_stream_pipe_StreamPipe == <<"Async">>
NodePipe(s, v) == Slots(s, v).pipe
NodeSetPipe(s, v, fields) == SetSlots(s, v, [pipe |-> fields @@ NodePipe(s, v)])
Node_stream_pipe_StreamPipe_start(s, this, a) == Ok(NodePipeWants(NodeSetPipe(s, this, [isClosed |-> FALSE]), this), Undefined)
Node_stream_pipe_StreamPipe_unpipe(s, this, a) == Ok(NodeUnpipe(s, this), Undefined)
Node_stream_pipe_StreamPipe_isClosed(s, this, a) == Ok(s, Bool(NodePipe(s, this).isClosed))
Node_stream_pipe_StreamPipe_pendingWrites(s, this, a) == Ok(s, IntV(NodePipe(s, this).writes))
NodePipeWants(s, v) ==
  LET pipe == NodePipe(s, v) IN IF pipe.isReading \/ pipe.isClosed THEN s ELSE NodeDeepen(NodeReadFile(NodeDeepen(NodeSetPipe(s, v, [isReading |-> TRUE]), 1), pipe.source).s, 0 - 1)
NodePipeRead(s, v, octets) ==
  LET pipe == NodePipe(s, v)
      put == NodePut(NodeSetPipe(s, v, [writes |-> pipe.writes + 1]), pipe.sink, Absent, <<octets>>, 0)
      paused == NodeSetPipe(put.s, v, [isReading |-> FALSE])
  IN IF IsExiting(put.s) THEN put.s ELSE IF ~put.isAsync THEN NodePipeWritten(put.s, v, Absent, put.error) ELSE SetSlots(paused, pipe.source, [isReading |-> FALSE])
NodePipeError(s, v, error) ==
  LET pipe == NodePipe(s, v)
      told == NodeTellFault(SetSlots(NodeSetPipe(s, v, [isEnded |-> TRUE]), pipe.source, [isReading |-> FALSE]), pipe.source, error)
  IN IF IsExiting(told) \/ NodePipe(told, v).writes # 0 THEN told ELSE NodeUnpipe(H2ShutStream(told, pipe.sink).s, v)
NodePipeWritten(s, v, request, status) ==
  LET pipe == NodePipe(s, v)
      counted == NodeSetPipe(s, v, [writes |-> pipe.writes - 1])
      told == NodeCall(counted, v, SV("oncomplete"), <<>>).s
      failed == NodeUnpipe(counted, v)
  IN IF pipe.isClosed THEN (IF pipe.writes # 1 THEN counted ELSE IF IsExiting(told) THEN told ELSE H2SetFlow(told, pipe.sink, [pipe |-> Absent]))
     ELSE IF pipe.isEnded THEN NodeUnpipe(H2ShutStream(counted, pipe.sink).s, v)
     ELSE IF status = 0 THEN counted ELSE IF request = Absent THEN failed ELSE NodeCall(failed, request, SV("oncomplete"), <<IntV(status), pipe.sink, Undefined>>).s
NodeUnpipe(s, v) ==
  LET pipe == NodePipe(s, v)
      closed == SetSlots(NodeSetPipe(s, v, [isClosed |-> TRUE, isReading |-> FALSE]), pipe.source, [isReading |-> FALSE, listener |-> Absent])
  IN IF pipe.isClosed THEN s ELSE NodeImmediate(IF pipe.writes = 0 THEN H2SetFlow(closed, pipe.sink, [pipe |-> Absent]) ELSE closed, [kind |-> "pipe", did |-> "unpipe", handle |-> v], TRUE)
\* The stream that the pipe writes to is gone.
NodeLosePipe(s, v) == NodeUnpipe(NodeSetPipe(s, v, [isEnded |-> TRUE, writes |-> 0]), v)
NodeEndPipe(s, v) ==
  LET callback == Get(s, v, SV("onunpipe"))
      slots == Slots(s, v)
      told == NodeCallTold(s, v, v, Val(callback), <<>>, slots.asyncId, slots.triggerId, slots.frame)
      now == IF IsCallable(s, Val(callback)) THEN told ELSE Ok(s, Undefined)
      pipe == slots.pipe
  IN IF IsExiting(now.s) \/ (IF IsAbrupt(now) THEN TRUE ELSE Val(now) = Empty) THEN now.s
     ELSE NodeSet(NodeSet(NodeSet(NodeSet(now.s, v, N("source"), Null), v, N("sink"), Null), pipe.source, N("pipeTarget"), Null), pipe.sink, N("pipeSource"), Null)
NodeRunPipe(s, task) == IF task.did = "read" THEN NodeEndFileRead(s, task) ELSE NodeEndPipe(s, task.handle)
