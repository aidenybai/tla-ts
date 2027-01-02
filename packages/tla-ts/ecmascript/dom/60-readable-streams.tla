\* Streams, https://streams.spec.whatwg.org. A stream's algorithms are records that StreamRun runs, a
\* read request is a record that StreamChunk, StreamClosed and StreamFailed answer, and what an
\* algorithm does later is a step: a built-in function whose name and data say what it runs.
StreamNewPromise(s) ==
  Alloc(s, MakeObject(Intrinsic(s, "PromisePrototype"), "promise",
                      [state |-> "pending", result |-> Undefined, fulfillReactions |-> <<>>, rejectReactions |-> <<>>, isHandled |-> FALSE] @@ LoafMaker(s)))
StreamIsPending(s, promise) == Slots(s, promise).state = "pending"
StreamResolve(s, promise, v) == IF StreamIsPending(s, promise) THEN ResolvePromiseWith(LoafPromise(s, promise, TRUE), promise, v).s ELSE s
StreamReject(s, promise, e) == IF StreamIsPending(s, promise) THEN RejectPromise(LoafPromise(s, promise, FALSE), promise, e) ELSE s
StreamResolved(s, v) == LET p == StreamNewPromise(s) IN [s |-> StreamResolve(p.s, p.v, v), v |-> p.v]
StreamRejected(s, e) == LET p == StreamNewPromise(s) IN [s |-> StreamReject(p.s, p.v, e), v |-> p.v]
StreamHandled(s, promise) == SetSlots(s, promise, [isHandled |-> TRUE])
StreamRejectedHandled(s, e) == LET p == StreamRejected(s, e) IN [s |-> StreamHandled(p.s, p.v), v |-> p.v]
StreamTypeError(s) == LET r == ThrowTypeError(s) IN [s |-> r.s, v |-> r.c.value]
StreamRejectType(s) == LET e == StreamTypeError(s) IN StreamRejected(e.s, e.v)
WebStep(s, name, data) == LET f == CreateBuiltinFunction(s, <<"WebStep", name>>, 1, <<>>, data) IN [s |-> f.s, v |-> Val(f)]
WebStepOrNone(s, name, data) == IF name = "" THEN [s |-> s, v |-> Undefined] ELSE WebStep(s, name, data)
\* Runs one step where a promise is fulfilled and another where it's rejected.
StreamUpon(s, promise, fulfilled, rejected, data) ==
  LET f == WebStepOrNone(s, fulfilled, data)
      g == WebStepOrNone(f.s, rejected, data)
  IN AddPromiseReactions(g.s, promise, f.v, g.v, Empty).s
\* The same, with the promise of what the step returns.
StreamThen(s, promise, fulfilled, rejected, data) ==
  LET f == WebStepOrNone(s, fulfilled, data)
      g == WebStepOrNone(f.s, rejected, data)
      cap == NewPromiseCapability(g.s, Intrinsic(g.s, "Promise"))
  IN [s |-> AddPromiseReactions(cap.s, promise, f.v, g.v, Val(cap)).s, v |-> Val(cap).promise]
StreamMicrotask(s, name, data, argument) ==
  LET f == WebStep(s, name, data)
  IN EnqueueJob(f.s, [kind |-> "reaction", reaction |-> [capability |-> Empty, type |-> "fulfill", handler |-> f.v], argument |-> argument])
StreamCell(s, slots) == AllocCell(s, slots)
StreamNone == [kind |-> "none"]
StreamCallback(options, name, type, this, after) == IF name \in DOMAIN options THEN [kind |-> "callback", f |-> options[name], type |-> type, this |-> this, after |-> after] ELSE StreamNone
StreamCall(s, f, type, this, args) == WebLeaveScript(Call(WebEnterCallback(s, f, type), f, this, args))
\* Runs an algorithm, whose value is a promise.
StreamRun(s, algorithm, args) ==
  CASE algorithm.kind = "none" -> StreamResolved(s, Undefined)
    [] algorithm.kind = "callback" ->
         LET r == StreamCall(s, algorithm.f, algorithm.type, algorithm.this, args \o algorithm.after) IN IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE StreamResolved(r.s, Val(r))
    [] algorithm.kind = "tee" -> IF algorithm.op = "pull" THEN TeePull(s, algorithm.cell, algorithm.branch) ELSE TeeCancel(s, algorithm.cell, algorithm.branch, args[1])
    [] algorithm.kind = "transform" -> TransformRun(s, algorithm.stream, algorithm.op, args)
    [] algorithm.kind = "iterate" -> StreamIterate(s, algorithm, args)
    [] algorithm.kind = "fs" -> FsRun(s, algorithm, args)
    [] algorithm.kind = "port" -> StreamPortRun(s, algorithm, args)
    [] algorithm.kind = "markup" -> InsertionRun(s, algorithm, args)
    [] algorithm.kind = "feed" -> FeedRun(s, algorithm, args)
    [] algorithm.kind = "parts" -> StreamResolved(IF algorithm.op = "cancel" THEN NetGone(s, Slots(s, algorithm.cell).rest) ELSE s, Undefined)
    [] algorithm.kind = "duct" -> StreamResolved(DuctTell(s, algorithm.cell, "from", [step |-> IF algorithm.op = "pull" THEN "read" ELSE "shut"]), Undefined)
    [] algorithm.kind = "bytes" -> IF algorithm.op = "pull" THEN StreamGiveBytes(s, algorithm.cell) ELSE StreamResolved(s, Undefined)
    [] algorithm.kind = "enqueue" ->
         LET r == TransformEnqueue(s, algorithm.controller, args[1]) IN IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE StreamResolved(r.s, Undefined)
    [] OTHER -> StreamCodecRun(s, algorithm, args)
\* Runs a start algorithm, whose value is any value.
StreamStart(s, algorithm) ==
  CASE algorithm.kind = "callback" -> StreamCall(s, algorithm.f, algorithm.type, algorithm.this, algorithm.after)
    [] algorithm.kind = "value" -> Ok(s, algorithm.v)
    [] OTHER -> Ok(s, Undefined)
StreamSize(s, size, chunk) ==
  IF size = Absent THEN Ok(s, IntV(1)) ELSE
  LET r == StreamCall(s, size, N("QueuingStrategySize"), Undefined, <<chunk>>) IN IF IsAbrupt(r) THEN r ELSE ToNumber(r.s, Val(r))
StreamHighWater(s, strategy, default) ==
  LET mark == strategy["highWaterMark"] IN
  IF "highWaterMark" \notin DOMAIN strategy THEN Ok(s, NumFromInt(default))
  ELSE IF NumIsNaN(mark.value) \/ NumLess(mark.value, PosZero) THEN ThrowError(s, "RangeError") ELSE Ok(s, mark.value)
StreamSizeOf(strategy) == IF "size" \in DOMAIN strategy THEN strategy["size"] ELSE Absent
\* EnqueueValueWithSize and DequeueValue (§8.1), of a controller's queue.
StreamPut(s, c, v, size) ==
  IF NumIsNaN(size) \/ NumLess(size, PosZero) \/ size = PosInf THEN ThrowError(s, "RangeError")
  ELSE Ok(SetSlots(s, c, [queue |-> Append(Slots(s, c).queue, [v |-> v, size |-> size]), total |-> NumAdd(Slots(s, c).total, size)]), Undefined)
StreamTake(s, c) ==
  LET slots == Slots(s, c)
      total == NumSubtract(slots.total, Head(slots.queue).size)
  IN SetSlots(s, c, [queue |-> Tail(slots.queue), total |-> IF NumLess(total, PosZero) THEN PosZero ELSE total])
StreamIsBytes(s, c) == WebIs(s, c, "ReadableByteStreamController")
StreamResetQueue(s, c) == SetSlots(s, c, [queue |-> <<>>, total |-> IF StreamIsBytes(s, c) THEN 0 ELSE PosZero])

\* The readable stream operations (§4.9.1, §4.9.2).
ReadableStart == [state |-> "readable", reader |-> Undefined, storedError |-> Undefined, isDisturbed |-> FALSE, controller |-> Undefined]
ReadableIsLocked(s, stream) == Slots(s, stream).reader # Undefined
ReadableRequests(s, stream) == IF ReadableIsLocked(s, stream) THEN Len(Slots(s, Slots(s, stream).reader).requests) ELSE 0
ReadableHasReader(s, stream, name) == ReadableIsLocked(s, stream) /\ WebIs(s, Slots(s, stream).reader, name)
ReadableAddRequest(s, stream, request) ==
  LET reader == Slots(s, stream).reader IN SetSlots(s, reader, [requests |-> Append(Slots(s, reader).requests, request)])
\* The first request of a stream's reader is done, with a chunk or closed with one.
ReadableAnswer(s, stream, chunk, isDone) ==
  LET reader == Slots(s, stream).reader
      requests == Slots(s, reader).requests
      s1 == SetSlots(s, reader, [requests |-> Tail(requests)])
  IN IF isDone THEN StreamClosed(s1, Head(requests), chunk) ELSE StreamChunk(s1, Head(requests), chunk)
StreamCloseEach(s, requests, chunk) == IF requests = <<>> THEN s ELSE StreamCloseEach(StreamClosed(s, Head(requests), chunk), Tail(requests), chunk)
StreamFailEach(s, requests, e) == IF requests = <<>> THEN s ELSE StreamFailEach(StreamFailed(s, Head(requests), e), Tail(requests), e)
ReadableClose(s, stream) ==
  LET reader == Slots(s, stream).reader
      s1 == SetSlots(s, stream, [state |-> "closed"])
      s2 == StreamResolve(s1, Slots(s1, reader).closed, Undefined)
  IN IF reader = Undefined THEN s1
     ELSE IF ~WebIs(s, reader, "ReadableStreamDefaultReader") THEN s2
     ELSE StreamCloseEach(SetSlots(s2, reader, [requests |-> <<>>]), Slots(s2, reader).requests, Undefined)
ReadableError(s, stream, e) ==
  LET reader == Slots(s, stream).reader
      s1 == SetSlots(s, stream, [state |-> "errored", storedError |-> e])
      closed == Slots(s1, reader).closed
  IN IF reader = Undefined THEN s1 ELSE ReaderFail(StreamHandled(StreamReject(s1, closed, e), closed), reader, e)
ReaderFail(s, reader, e) == StreamFailEach(SetSlots(s, reader, [requests |-> <<>>]), Slots(s, reader).requests, e)
ReadableCancel(s, stream, reason) ==
  LET slots == Slots(s, stream)
      s0 == SetSlots(s, stream, [isDisturbed |-> TRUE])
      s1 == ReadableClose(s0, stream)
      requests == Slots(s1, slots.reader).requests
      s2 == IF slots.reader # Undefined /\ WebIs(s, slots.reader, "ReadableStreamBYOBReader")
            THEN StreamCloseEach(SetSlots(s1, slots.reader, [requests |-> <<>>]), requests, Undefined) ELSE s1
      canceled == ControllerCancel(s2, slots.controller, reason)
  IN CASE slots.state = "closed" -> StreamResolved(s0, Undefined)
       [] slots.state = "errored" -> StreamRejected(s0, slots.storedError)
       [] OTHER -> StreamThen(canceled.s, canceled.v, "nothing", "", Undefined)

\* Readers (§4.9.3).
ReaderSetUp(s, reader, stream) ==
  LET slots == Slots(s, stream)
      closed == CASE slots.state = "readable" -> StreamNewPromise(s)
                  [] slots.state = "closed" -> StreamResolved(s, Undefined)
                  [] OTHER -> StreamRejectedHandled(s, slots.storedError)
  IN IF slots.reader # Undefined THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(SetSlots(closed.s, reader, [stream |-> stream, closed |-> closed.v, requests |-> <<>>]), stream, [reader |-> reader]), reader)
ReaderAcquire(s, stream, name) ==
  LET reader == WebInPage(s, WebHomeOf(s, stream), LAMBDA t : WebAlloc(t, name, <<>>)) IN ReaderSetUp(reader.s, reader.v, stream)
ReaderSetUpBytes(s, reader, stream) == IF StreamIsBytes(s, Slots(s, stream).controller) THEN ReaderSetUp(s, reader, stream) ELSE ThrowTypeError(s)
ReaderRelease(s, reader) ==
  LET stream == Slots(s, reader).stream
      e == StreamTypeError(s)
      failed == StreamRejected(e.s, e.v)
      s1 == IF Slots(s, stream).state = "readable" THEN StreamReject(e.s, Slots(s, reader).closed, e.v) ELSE SetSlots(failed.s, reader, [closed |-> failed.v])
      s2 == ControllerRelease(StreamHandled(s1, Slots(s1, reader).closed), Slots(s, stream).controller)
      again == StreamTypeError(SetSlots(SetSlots(s2, stream, [reader |-> Undefined]), reader, [stream |-> Undefined]))
  IN ReaderFail(again.s, reader, again.v)
ReaderRead(s, reader, request) ==
  LET stream == Slots(s, reader).stream
      slots == Slots(s, stream)
      s1 == SetSlots(s, stream, [isDisturbed |-> TRUE])
  IN CASE slots.state = "closed" -> StreamClosed(s1, request, Undefined)
       [] slots.state = "errored" -> StreamFailed(s1, request, slots.storedError)
       [] OTHER -> ControllerPull(s1, slots.controller, request)
\* Answers to a read request, by its kind.
StreamChunk(s, request, chunk) ==
  CASE request.kind = "read" -> LET result == CreateIterResultObject(s, chunk, FALSE) IN StreamResolve(result.s, request.promise, Val(result))
    [] request.kind = "next" -> FulfillPromise(s, request.promise, [item |-> chunk])
    [] request.kind = "tee" -> StreamMicrotask(s, "teeChunk", request, chunk)
    [] request.kind = "pipe" -> PipeChunk(s, request.cell, chunk)
    [] request.kind = "duct" -> DuctChunk(s, request.duct, chunk)
    [] request.kind = "all" -> StreamAllChunk(s, request, chunk)
    [] request.kind = "still" -> StillChunk(s, request, chunk)
StreamClosed(s, request, chunk) ==
  CASE request.kind = "read" -> LET result == CreateIterResultObject(s, chunk, TRUE) IN StreamResolve(result.s, request.promise, Val(result))
    [] request.kind = "next" -> FulfillPromise(ReaderRelease(s, request.reader), request.promise, Empty)
    [] request.kind = "tee" -> TeeClosed(s, request, chunk)
    [] request.kind = "pipe" -> s
    [] request.kind = "duct" -> DuctEnded(s, request.duct)
    [] request.kind = "all" -> FulfillPromise(s, request.promise, [item |-> Slots(s, request.cell).bytes])
    [] request.kind = "still" -> StillFilled(s, request.decoder)
StreamFailed(s, request, e) ==
  CASE request.kind = "read" -> StreamReject(s, request.promise, e)
    [] request.kind = "next" -> StreamReject(ReaderRelease(s, request.reader), request.promise, e)
    [] request.kind = "tee" -> SetSlots(s, request.cell, [isReading |-> FALSE])
    [] request.kind = "pipe" -> s
    [] request.kind = "duct" -> DuctFailed(s, request.duct)
    [] request.kind = "all" -> StreamReject(s, request.promise, e)
    [] request.kind = "still" -> StillTask(s, request.decoder, [step |-> "end", name |-> "NotReadableError"])
\* Reads all of a stream's bytes, with which, as an item, the promise is fulfilled.
StreamReadAll(s, reader, hasText) ==
  LET promise == StreamNewPromise(s)
      cell == StreamCell(promise.s, [bytes |-> <<>>])
  IN [s |-> ReaderRead(cell.s, reader, [kind |-> "all", promise |-> promise.v, cell |-> cell.v, reader |-> reader, hasText |-> hasText]), v |-> promise.v]
StreamAllChunk(s, request, chunk) ==
  LET isBytes == IF IsObject(chunk) THEN O(s, chunk).class = "typedArray" /\ O(s, chunk).slots.name = "Uint8Array" ELSE FALSE
      view == StreamViewOf(s, chunk)
      e == StreamTypeError(s)
      isText == request.hasText /\ IsString(chunk)
      bytes == IF isText THEN WebUtf8Encode(chunk.value) ELSE BufferBytes(s, view.buffer, view.offset, view.length)
      s1 == SetSlots(s, request.cell, [bytes |-> Slots(s, request.cell).bytes \o bytes])
  IN IF isBytes \/ isText THEN ReaderRead(s1, request.reader, request) ELSE StreamReject(e.s, request.promise, e.v)

\* What both kinds of controller do (§4.9.4, §4.9.5).
ControllerCanEnqueue(s, c) == ~Slots(s, c).isCloseRequested /\ Slots(s, Slots(s, c).stream).state = "readable"
ControllerDesiredSize(s, c) ==
  LET slots == Slots(s, c)
      state == Slots(s, slots.stream).state
  IN CASE state = "errored" -> Null
       [] state = "closed" -> Num(PosZero)
       [] OTHER -> Num(NumSubtract(slots.mark, IF StreamIsBytes(s, c) THEN NumFromInt(slots.total) ELSE slots.total))
ControllerShouldPull(s, c) ==
  /\ ControllerCanEnqueue(s, c)
  /\ Slots(s, c).isStarted
  /\ ReadableRequests(s, Slots(s, c).stream) > 0 \/ NumLess(PosZero, ControllerDesiredSize(s, c).value)
ControllerCallPull(s, c) ==
  LET pulled == StreamRun(SetSlots(s, c, [isPulling |-> TRUE]), Slots(s, c).pull, <<>>) IN
  IF ~ControllerShouldPull(s, c) THEN s ELSE IF Slots(s, c).isPulling THEN SetSlots(s, c, [isPullAgain |-> TRUE])
  ELSE StreamUpon(pulled.s, pulled.v, "pulled", "controllerFailed", c)
ControllerPulled(s, c) ==
  LET s1 == SetSlots(s, c, [isPulling |-> FALSE, isPullAgain |-> FALSE]) IN IF Slots(s, c).isPullAgain THEN ControllerCallPull(s1, c) ELSE s1
ControllerClear(s, c) == SetSlots(s, c, [pull |-> StreamNone, cancel |-> StreamNone, size |-> Absent])
ControllerFail(s, c, e) ==
  LET stream == Slots(s, c).stream
      s1 == IF StreamIsBytes(s, c) THEN SetSlots(ByteInvalidate(s, c), c, [pulls |-> <<>>]) ELSE s
  IN IF Slots(s, stream).state # "readable" THEN s ELSE ReadableError(ControllerClear(StreamResetQueue(s1, c), c), stream, e)
\* Sets a controller up, with its algorithms and strategy in slots.
ControllerSetUp(s, stream, c, start, slots) ==
  LET s1 == SetSlots(s, c, slots @@ [stream |-> stream, isStarted |-> FALSE, isCloseRequested |-> FALSE, isPullAgain |-> FALSE, isPulling |-> FALSE, size |-> Absent])
      r == StreamStart(SetSlots(StreamResetQueue(s1, c), stream, [controller |-> c]), start)
      started == StreamResolved(r.s, Val(r))
  IN IF IsAbrupt(r) THEN r ELSE Ok(StreamUpon(started.s, started.v, "readableStarted", "controllerFailed", c), stream)
ReadableCreate(s, start, pull, cancel, mark, size) ==
  LET stream == WebAlloc(s, "ReadableStream", ReadableStart)
      c == WebAlloc(stream.s, "ReadableStreamDefaultController", <<>>)
  IN [s |-> ControllerSetUp(c.s, stream.v, c.v, start, [pull |-> pull, cancel |-> cancel, mark |-> mark, size |-> size]).s, v |-> stream.v]
ByteStart == [byobRequest |-> Null, pulls |-> <<>>, autoSize |-> 0]
ReadableCreateBytes(s, pull, cancel, mark) ==
  LET stream == WebAlloc(s, "ReadableStream", ReadableStart)
      c == WebAlloc(stream.s, "ReadableByteStreamController", ByteStart)
  IN [s |-> ControllerSetUp(c.s, stream.v, c.v, StreamNone, [pull |-> pull, cancel |-> cancel, mark |-> mark]).s, v |-> stream.v]
\* A stream of some bytes, as one chunk.
ReadableOfBytes(s, bytes) ==
  LET cell == StreamCell(s, [bytes |-> bytes, stream |-> Null])
      stream == ReadableCreateBytes(cell.s, [kind |-> "bytes", op |-> "pull", cell |-> cell.v], [kind |-> "bytes", op |-> "cancel"], PosZero)
  IN [s |-> SetSlots(stream.s, cell.v, [stream |-> stream.v]), v |-> stream.v]
StreamGiveBytes(s, cell) ==
  LET slots == Slots(s, cell)
      c == Slots(s, slots.stream).controller
      view == StreamBytes(s, slots.bytes)
      s1 == IF slots.bytes = <<>> THEN s ELSE ByteEnqueue(SetSlots(view.s, cell, [bytes |-> <<>>]), c, view.v).s
      closed == ByteClose(s1, c).s
  IN StreamResolved(IF Slots(closed, c).pulls = <<>> THEN closed ELSE ByteRespond(closed, c, 0).s, Undefined)
ControllerCancel(s, c, reason) ==
  LET s1 == IF StreamIsBytes(s, c) THEN SetSlots(ByteInvalidate(s, c), c, [pulls |-> <<>>]) ELSE s
      r == StreamRun(StreamResetQueue(s1, c), Slots(s, c).cancel, <<reason>>)
  IN [s |-> ControllerClear(r.s, c), v |-> r.v]
ControllerPull(s, c, request) ==
  LET slots == Slots(s, c)
      s1 == StreamTake(s, c)
      s2 == IF slots.isCloseRequested /\ Slots(s1, c).queue = <<>> THEN ReadableClose(ControllerClear(s1, c), slots.stream) ELSE ControllerCallPull(s1, c)
  IN IF StreamIsBytes(s, c) THEN BytePull(s, c, request)
     ELSE IF slots.queue # <<>> THEN StreamChunk(s2, request, Head(slots.queue).v)
     ELSE ControllerCallPull(ReadableAddRequest(s, slots.stream, request), c)
ControllerRelease(s, c) ==
  IF ~StreamIsBytes(s, c) THEN s ELSE IF Slots(s, c).pulls = <<>> THEN s ELSE SetSlots(s, c, [pulls |-> <<[Head(Slots(s, c).pulls) EXCEPT !.reader = "none"]>>])

\* A default controller's operations.
DefaultClose(s, c) ==
  LET s1 == SetSlots(s, c, [isCloseRequested |-> TRUE]) IN
  IF ~ControllerCanEnqueue(s, c) THEN s ELSE IF Slots(s, c).queue # <<>> THEN s1 ELSE ReadableClose(ControllerClear(s1, c), Slots(s, c).stream)
DefaultEnqueue(s, c, chunk) ==
  LET slots == Slots(s, c)
      size == StreamSize(s, slots.size, chunk)
      put == IF IsAbrupt(size) THEN size ELSE StreamPut(size.s, c, chunk, Val(size).value)
  IN IF ~ControllerCanEnqueue(s, c) THEN Ok(s, Undefined)
     ELSE IF ReadableRequests(s, slots.stream) > 0 THEN Ok(ControllerCallPull(ReadableAnswer(s, slots.stream, chunk, FALSE), c), Undefined)
     ELSE IF IsAbrupt(put) THEN [put EXCEPT !.s = ControllerFail(@, c, put.c.value)]
     ELSE Ok(ControllerCallPull(put.s, c), Undefined)

ReadableStream_new(s, this, a) ==
  LET source == IF a[1] = Absent THEN Null ELSE a[1]
      dict == WebConvert(s, source, [k |-> "dictionary", name |-> "UnderlyingSource"])
      options == Val(dict)
      isBytes == "type" \in DOMAIN options
      s1 == SetSlots(dict.s, this, ReadableStart)
      mark == StreamHighWater(s1, a[2], IF isBytes THEN 0 ELSE 1)
      c == WebAlloc(mark.s, IF isBytes THEN "ReadableByteStreamController" ELSE "ReadableStreamDefaultController", IF isBytes THEN ByteStart ELSE <<>>)
      auto == IF "autoAllocateChunkSize" \in DOMAIN options THEN NumToSmallInt(options["autoAllocateChunkSize"].value) ELSE 0
      slots == [pull |-> StreamCallback(options, "pull", N("UnderlyingSourcePullCallback"), source, <<c.v>>), cancel |-> StreamCallback(options, "cancel", N("UnderlyingSourceCancelCallback"), source, <<>>), mark |-> Val(mark)]
  IN IF IsAbrupt(dict) THEN dict
     ELSE IF isBytes /\ "size" \in DOMAIN a[2] THEN ThrowError(s1, "RangeError")
     ELSE IF IsAbrupt(mark) THEN mark
     ELSE IF "autoAllocateChunkSize" \in DOMAIN options /\ auto = 0 THEN ThrowTypeError(mark.s)
     ELSE ControllerSetUp(c.s, this, c.v, StreamCallback(options, "start", N("UnderlyingSourceStartCallback"), source, <<c.v>>),
                          slots @@ (IF isBytes THEN [autoSize |-> auto] ELSE [size |-> StreamSizeOf(a[2])]))
ReadableStream_get_locked(s, this) == Ok(s, Bool(ReadableIsLocked(s, this)))
StreamAsResult(p) == Ok(p.s, p.v)
ReadableStream_cancel(s, this, a) == StreamAsResult(IF ReadableIsLocked(s, this) THEN StreamRejectType(s) ELSE ReadableCancel(s, this, IF a[1] = Absent THEN Undefined ELSE a[1]))
ReadableStream_getReader(s, this, a) ==
  LET reader == WebAlloc(s, "ReadableStreamBYOBReader", <<>>)
  IN IF "mode" \in DOMAIN a[1] THEN ReaderSetUpBytes(reader.s, reader.v, this) ELSE ReaderAcquire(s, this, "ReadableStreamDefaultReader")
StreamSignalOf(options) == IF "signal" \in DOMAIN options THEN options["signal"] ELSE Undefined
StreamPrevents(options) == [close |-> options["preventClose"] = True, abort |-> options["preventAbort"] = True, cancel |-> options["preventCancel"] = True]
ReadableStream_pipeThrough(s, this, a) ==
  LET piped == ReadablePipe(s, this, a[1]["writable"], StreamPrevents(a[2]), StreamSignalOf(a[2])) IN
  IF ReadableIsLocked(s, this) \/ WritableIsLocked(s, a[1]["writable"]) THEN ThrowTypeError(s) ELSE Ok(StreamHandled(piped.s, piped.v), a[1]["readable"])
ReadableStream_pipeTo(s, this, a) ==
  StreamAsResult(IF ReadableIsLocked(s, this) \/ WritableIsLocked(s, a[1]) THEN StreamRejectType(s)
                 ELSE ReadablePipe(s, this, a[1], StreamPrevents(a[2]), StreamSignalOf(a[2])))
ReadableStream_tee(s, this, a) ==
  LET branches == WebInPage(s, WebHomeOf(s, this), LAMBDA t : ReadableTee(t, this, FALSE)) IN IF IsAbrupt(branches) THEN branches ELSE CreateArrayFromList(branches.s, Val(branches))
ReadableStream_from(s, this, a) ==
  LET iterator == GetIterator(s, a[1], "async")
      cell == StreamCell(iterator.s, [iterator |-> Val(iterator), stream |-> Null])
      Run(op) == [kind |-> "iterate", op |-> op, cell |-> cell.v]
      stream == ReadableCreate(cell.s, StreamNone, Run("pull"), Run("cancel"), PosZero, Absent)
  IN IF IsAbrupt(iterator) THEN iterator ELSE Ok(SetSlots(stream.s, cell.v, [stream |-> stream.v]), stream.v)
StreamIterate(s, algorithm, args) ==
  LET iterator == Slots(s, algorithm.cell).iterator
      next == Call(s, iterator.next, iterator.iterator, <<>>)
      pulled == StreamResolved(next.s, Val(next))
      method == GetMethod(s, iterator.iterator, SV("return"))
      returned == Call(method.s, Val(method), iterator.iterator, args)
      done == StreamResolved(returned.s, Val(returned))
  IN IF algorithm.op = "pull" THEN IF IsAbrupt(next) THEN StreamRejected(next.s, next.c.value) ELSE StreamThen(pulled.s, pulled.v, "iterated", "", algorithm.cell)
     ELSE IF IsAbrupt(method) THEN StreamRejected(method.s, method.c.value)
     ELSE IF Val(method) = Undefined THEN StreamResolved(method.s, Undefined)
     ELSE IF IsAbrupt(returned) THEN StreamRejected(returned.s, returned.c.value) ELSE StreamThen(done.s, done.v, "returned", "", Undefined)
StreamIterated(s, cell, result) ==
  LET done == IteratorComplete(s, result)
      value == Get(done.s, result, SV("value"))
      c == Slots(s, Slots(s, cell).stream).controller
  IN IF ~IsObject(result) THEN ThrowTypeError(s) ELSE IF IsAbrupt(done) THEN done
     ELSE IF Val(done) THEN Ok(DefaultClose(done.s, c), Undefined) ELSE IF IsAbrupt(value) THEN value ELSE DefaultEnqueue(value.s, c, Val(value))

ReadableStreamGenericReader_get_closed(s, this) == Ok(s, Slots(s, this).closed)
ReadableStreamGenericReader_cancel(s, this, a) ==
  LET stream == Slots(s, this).stream
  IN StreamAsResult(IF stream = Undefined THEN StreamRejectType(s) ELSE ReadableCancel(s, stream, IF a[1] = Absent THEN Undefined ELSE a[1]))
ReadableStreamDefaultReader_new(s, this, a) == ReaderSetUp(s, this, a[1])
ReadableStreamDefaultReader_read(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  IF Slots(s, this).stream = Undefined THEN StreamAsResult(StreamRejectType(s)) ELSE Ok(ReaderRead(promise.s, this, [kind |-> "read", promise |-> promise.v]), promise.v)
ReadableStreamDefaultReader_releaseLock(s, this, a) == Ok(IF Slots(s, this).stream = Undefined THEN s ELSE ReaderRelease(s, this), Undefined)
ReadableStreamBYOBReader_releaseLock(s, this, a) == ReadableStreamDefaultReader_releaseLock(s, this, a)
ReadableStreamBYOBReader_new(s, this, a) == ReaderSetUpBytes(s, this, a[1])
ReadableStreamDefaultController_get_desiredSize(s, this) == Ok(s, ControllerDesiredSize(s, this))
ReadableStreamDefaultController_close(s, this, a) == IF ControllerCanEnqueue(s, this) THEN Ok(DefaultClose(s, this), Undefined) ELSE ThrowTypeError(s)
ReadableStreamDefaultController_enqueue(s, this, a) ==
  IF ControllerCanEnqueue(s, this) THEN DefaultEnqueue(s, this, IF a[1] = Absent THEN Undefined ELSE a[1]) ELSE ThrowTypeError(s)
ReadableStreamDefaultController_error(s, this, a) == Ok(ControllerFail(s, this, IF a[1] = Absent THEN Undefined ELSE a[1]), Undefined)

\* A stream's asynchronous iterator (§4.2.5).
ReadableStream_iterate(s, stream, options) ==
  LET reader == ReaderAcquire(s, stream, "ReadableStreamDefaultReader") IN IF IsAbrupt(reader) THEN reader ELSE Ok(reader.s, [reader |-> Val(reader), isKept |-> options["preventCancel"] = True])
ReadableStreamNext(s, state) ==
  LET promise == StreamNewPromise(s) IN [s |-> ReaderRead(promise.s, state.reader, [kind |-> "next", promise |-> promise.v, reader |-> state.reader]), v |-> promise.v]
ReadableStreamReturn(s, state, v) ==
  LET canceled == ReadableCancel(s, Slots(s, state.reader).stream, v)
  IN IF state.isKept THEN StreamResolved(ReaderRelease(s, state.reader), Undefined) ELSE [canceled EXCEPT !.s = ReaderRelease(@, state.reader)]

\* The branches of a stream (§4.9.1), whose shared state is in a cell.
ReadableTee(s, stream, isCloned) ==
  LET isBytes == StreamIsBytes(s, Slots(s, stream).controller)
      reader == ReaderAcquire(s, stream, "ReadableStreamDefaultReader")
      canceled == StreamNewPromise(reader.s)
      cell == StreamCell(canceled.s, [stream |-> stream, reader |-> Val(reader), isReading |-> FALSE, again |-> 0, isCanceled |-> <<FALSE, FALSE>>, isCloned |-> isCloned,
                                      isBytes |-> isBytes, reasons |-> <<Undefined, Undefined>>, branches |-> <<Undefined, Undefined>>, canceled |-> canceled.v])
      Run(op, branch) == [kind |-> "tee", op |-> op, branch |-> branch, cell |-> cell.v]
      Branch(state, i) == IF isBytes THEN ReadableCreateBytes(state, Run("pull", i), Run("cancel", i), PosZero)
                          ELSE ReadableCreate(state, StreamNone, Run("pull", i), Run("cancel", i), NumFromInt(1), Absent)
      first == Branch(cell.s, 1)
      second == Branch(first.s, 2)
      s1 == SetSlots(second.s, cell.v, [branches |-> <<first.v, second.v>>])
  IN IF IsAbrupt(reader) THEN reader ELSE Ok(TeeWatch(s1, cell.v), <<first.v, second.v>>)
TeeWatch(s, cell) == LET reader == Slots(s, cell).reader IN StreamUpon(s, Slots(s, reader).closed, "", "teeFailed", [cell |-> cell, reader |-> reader])
TeeController(s, cell, branch) == Slots(s, Slots(s, cell).branches[branch]).controller
TeeIsOpen(s, cell) == ~(Slots(s, cell).isCanceled[1] /\ Slots(s, cell).isCanceled[2])
TeeSettle(s, cell) == IF TeeIsOpen(s, cell) THEN StreamResolve(s, Slots(s, cell).canceled, Undefined) ELSE s
TeeFailed(s, cell, reader, e) ==
  IF Slots(s, cell).reader # reader THEN s ELSE TeeSettle(ControllerFail(ControllerFail(s, TeeController(s, cell, 1), e), TeeController(s, cell, 2), e), cell)
\* The cell's again is the set of branches that pulled while a read was on, as 1, 2 or 3.
TeePull(s, cell, branch) ==
  LET slots == Slots(s, cell)
      again == IF slots.again \in {0, branch} THEN branch ELSE 3
      s1 == SetSlots(s, cell, [isReading |-> TRUE])
      request == ByteGetRequest(s1, TeeController(s1, cell, branch))
      s2 == TeeReader(s1, cell, "ReadableStreamDefaultReader")
      s3 == TeeReader(request.s, cell, "ReadableStreamDefaultReader")
      s4 == TeeReader(request.s, cell, "ReadableStreamBYOBReader")
      Into(state, kind) == [kind |-> "tee", cell |-> cell, branch |-> branch, isInto |-> kind]
  IN IF slots.isReading THEN StreamResolved(SetSlots(s, cell, [again |-> again]), Undefined)
     ELSE StreamResolved(CASE ~slots.isBytes -> ReaderRead(s2, Slots(s2, cell).reader, Into(s2, FALSE))
                           [] request.v = Null -> ReaderRead(s3, Slots(s3, cell).reader, Into(s3, FALSE))
                           [] OTHER -> ByteReaderRead(s4, Slots(s4, cell).reader, Slots(s4, request.v).view, 1, Into(s4, TRUE)), Undefined)
\* Changes the kind of reader that a cell has where it's another.
TeeReader(s, cell, name) ==
  LET reader == Slots(s, cell).reader
      next == ReaderAcquire(ReaderRelease(s, reader), Slots(s, cell).stream, name)
  IN IF WebIs(s, reader, name) THEN s ELSE TeeWatch(SetSlots(next.s, cell, [reader |-> Val(next)]), cell)
TeeCancel(s, cell, branch, reason) ==
  LET slots == Slots(s, cell)
      s1 == SetSlots(s, cell, [isCanceled |-> [slots.isCanceled EXCEPT ![branch] = TRUE], reasons |-> [slots.reasons EXCEPT ![branch] = reason]])
      both == CreateArrayFromList(s1, Slots(s1, cell).reasons)
      canceled == ReadableCancel(both.s, slots.stream, Val(both))
  IN [s |-> IF slots.isCanceled[3 - branch] THEN StreamResolve(canceled.s, slots.canceled, canceled.v) ELSE s1, v |-> slots.canceled]
TeeChunk(s, request, chunk) ==
  LET cell == request.cell
      slots == Slots(s, cell)
      s0 == SetSlots(s, cell, [again |-> 0])
      other == 3 - request.branch
      needsCopy == IF request.isInto THEN ~slots.isCanceled[other] ELSE (slots.isBytes \/ slots.isCloned) /\ ~slots.isCanceled[1] /\ ~slots.isCanceled[2]
      copy == CASE ~needsCopy -> Ok(s0, chunk)
                [] slots.isBytes -> ByteCopy(s0, chunk)
                [] OTHER -> Window_structuredClone(s0, Null, <<chunk, <<>>>>)
      Give(state, branch, v) ==
        IF slots.isCanceled[branch] THEN state ELSE IF slots.isBytes THEN ByteEnqueue(state, TeeController(state, cell, branch), v).s ELSE DefaultEnqueue(state, TeeController(state, cell, branch), v).s
      s1 == IF ~request.isInto THEN Give(Give(copy.s, 1, chunk), 2, Val(copy))
            ELSE Give(IF slots.isCanceled[request.branch] THEN copy.s ELSE ByteRespondWith(copy.s, TeeController(copy.s, cell, request.branch), chunk).s, other, Val(copy))
      again == Slots(s1, cell).again
      s2 == SetSlots(s1, cell, [isReading |-> FALSE])
      failed == ControllerFail(ControllerFail(copy.s, TeeController(s, cell, 1), copy.c.value), TeeController(s, cell, 2), copy.c.value)
      canceled == ReadableCancel(failed, slots.stream, copy.c.value)
  IN IF IsAbrupt(copy) THEN StreamResolve(canceled.s, slots.canceled, canceled.v)
     ELSE IF again = 0 THEN s2 ELSE TeePull(s2, cell, IF again = 2 THEN 2 ELSE 1).s
TeeClosed(s, request, chunk) ==
  LET cell == request.cell
      slots == Slots(s, cell)
      Close(state, branch) ==
        IF slots.isCanceled[branch] THEN state ELSE IF slots.isBytes THEN ByteClose(state, TeeController(state, cell, branch)).s ELSE DefaultClose(state, TeeController(state, cell, branch))
      Drain(state, branch) ==
        LET c == TeeController(state, cell, branch) IN IF ~slots.isBytes THEN state ELSE IF Slots(state, c).pulls = <<>> THEN state ELSE ByteRespond(state, c, 0).s
      other == 3 - request.branch
      s1 == Close(Close(SetSlots(s, cell, [isReading |-> FALSE]), IF request.isInto THEN request.branch ELSE 1), IF request.isInto THEN other ELSE 2)
      s2 == IF slots.isCanceled[request.branch] THEN s1 ELSE ByteRespondWith(s1, TeeController(s1, cell, request.branch), chunk).s
  IN TeeSettle(CASE ~request.isInto -> Drain(Drain(s1, 1), 2)
                 [] chunk = Undefined -> s1
                 [] OTHER -> IF slots.isCanceled[other] THEN s2 ELSE Drain(s2, other), cell)

\* Pipes a stream to a writable one (§4.9.1), whose shared state is in a cell.
ReadablePipe(s, source, dest, prevents, signal) ==
  LET reader == ReaderAcquire(s, source, "ReadableStreamDefaultReader")
      writer == WriterAcquire(reader.s, dest)
      written == StreamResolved(SetSlots(writer.s, source, [isDisturbed |-> TRUE]), Undefined)
      promise == StreamNewPromise(written.s)
      cell == StreamCell(promise.s, [source |-> source, dest |-> dest, reader |-> Val(reader), writer |-> Val(writer), prevents |-> prevents, signal |-> signal,
                                     isShutting |-> FALSE, written |-> written.v, promise |-> promise.v, action |-> "none", hasError |-> FALSE, error |-> Undefined])
      algorithm == [kind |-> "pipe", cell |-> cell.v]
      s1 == IF signal = Undefined THEN cell.s ELSE WebAddAbort(cell.s, signal, algorithm)
      s2 == PipeWatchError(s1, cell.v, source, Slots(s1, Val(reader)).closed, "source")
      s3 == PipeWatchError(s2, cell.v, dest, Slots(s2, Val(writer)).closed, "dest")
      s4 == IF Slots(s3, source).state = "closed" THEN PipeSourceClosed(s3, cell.v) ELSE StreamUpon(s3, Slots(s3, Val(reader)).closed, "pipeSourceClosed", "", cell.v)
      e == StreamTypeError(s4)
      s5 == IF WritableIsClosing(s4, dest) \/ Slots(s4, dest).state = "closed" THEN PipeShut(e.s, cell.v, IF prevents.cancel THEN "none" ELSE "cancel", TRUE, e.v) ELSE s4
      isAborted == IF signal = Undefined THEN FALSE ELSE WebIsAborted(s, signal)
  IN [s |-> IF isAborted THEN PipeAbort(cell.s, cell.v) ELSE PipeLoop(s5, cell.v), v |-> promise.v]
PipeWatchError(s, cell, stream, closed, side) ==
  IF Slots(s, stream).state = "errored" THEN PipeFailed(s, cell, side, Slots(s, stream).storedError) ELSE StreamUpon(s, closed, "", "pipeFailed", [cell |-> cell, side |-> side])
PipeFailed(s, cell, side, e) ==
  LET prevents == Slots(s, cell).prevents
  IN PipeShut(s, cell, IF side = "source" THEN (IF prevents.abort THEN "none" ELSE "abort") ELSE (IF prevents.cancel THEN "none" ELSE "cancel"), TRUE, e)
PipeSourceClosed(s, cell) == PipeShut(s, cell, IF Slots(s, cell).prevents.close THEN "none" ELSE "close", FALSE, Undefined)
PipeAbort(s, cell) ==
  LET slots == Slots(s, cell)
      action == IF slots.prevents.abort THEN (IF slots.prevents.cancel THEN "settle" ELSE "cancelOpen") ELSE (IF slots.prevents.cancel THEN "abortOpen" ELSE "both")
  IN PipeShut(s, cell, action, TRUE, Slots(s, slots.signal).reason)
PipeLoop(s, cell) == IF Slots(s, cell).isShutting THEN s ELSE StreamUpon(s, Slots(s, Slots(s, cell).writer).ready, "pipeReady", "nothing", cell)
PipeReady(s, cell) == IF Slots(s, cell).isShutting THEN s ELSE ReaderRead(s, Slots(s, cell).reader, [kind |-> "pipe", cell |-> cell])
\* The write is a microtask later, as a source's enqueue() mustn't run the destination's code.
PipeChunk(s, cell, chunk) ==
  LET now == StreamResolved(s, Undefined)
      settled == StreamThen(now.s, now.v, "pipeWrite", "", [cell |-> cell, chunk |-> chunk])
  IN SetSlots(settled.s, cell, [written |-> settled.v])
PipeWrite(s, cell, chunk) ==
  LET wrote == WriterWrite(s, Slots(s, cell).writer, chunk)
      settled == StreamThen(wrote.s, wrote.v, "nothing", "nothing", Undefined)
  IN Ok(PipeLoop(settled.s, cell), settled.v)
PipeShut(s, cell, action, hasError, e) ==
  LET slots == Slots(s, cell)
      s1 == SetSlots(s, cell, [isShutting |-> TRUE, action |-> action, hasError |-> hasError, error |-> e])
  IN IF slots.isShutting THEN s ELSE IF Slots(s, slots.dest).state = "writable" /\ ~WritableIsClosing(s, slots.dest) THEN PipeWait(s1, cell) ELSE PipeRest(s1, cell)
PipeWait(s, cell) == LET written == Slots(s, cell).written IN StreamUpon(s, written, "pipeWaited", "", [cell |-> cell, written |-> written])
PipeRest(s, cell) ==
  LET slots == Slots(s, cell)
      aborted(state, isAlways) == IF isAlways \/ Slots(state, slots.dest).state = "writable" THEN WritableAbort(state, slots.dest, slots.error) ELSE StreamResolved(state, Undefined)
      stopped(state, isAlways) == IF isAlways \/ Slots(state, slots.source).state = "readable" THEN ReadableCancel(state, slots.source, slots.error) ELSE StreamResolved(state, Undefined)
      first == aborted(s, FALSE)
      second == stopped(first.s, FALSE)
      r == CASE slots.action = "abort" -> aborted(s, TRUE)
             [] slots.action = "cancel" -> stopped(s, TRUE)
             [] slots.action = "abortOpen" -> first
             [] slots.action = "cancelOpen" -> stopped(s, FALSE)
             [] slots.action = "both" -> StreamBoth(second.s, first.v, second.v)
             [] slots.action = "close" -> WriterCloseOrFail(s, slots.writer)
             [] OTHER -> StreamResolved(s, Undefined)
  IN IF slots.action = "none" THEN PipeEnd(s, cell, slots.hasError, slots.error) ELSE StreamUpon(r.s, r.v, "pipeActed", "pipeActFailed", cell)
StreamBoth(s, first, second) ==
  LET promise == StreamNewPromise(s)
      cell == StreamCell(promise.s, [promise |-> promise.v, count |-> 2])
  IN [s |-> StreamUpon(StreamUpon(cell.s, first, "oneDone", "oneFailed", cell.v), second, "oneDone", "oneFailed", cell.v), v |-> promise.v]
PipeEnd(s, cell, hasError, e) ==
  LET slots == Slots(s, cell)
      s1 == ReaderRelease(WriterRelease(s, slots.writer), slots.reader)
      algorithms == Slots(s1, slots.signal).algorithms
      s2 == IF slots.signal = Undefined THEN s1 ELSE SetSlots(s1, slots.signal, [algorithms |-> SelectSeq(algorithms, LAMBDA x : x # [kind |-> "pipe", cell |-> cell])])
  IN IF hasError THEN StreamReject(s2, slots.promise, e) ELSE StreamResolve(s2, slots.promise, Undefined)

\* The steps, by name.
WebStepBuiltin(s, f, m, this, args, nt) ==
  LET data == O(s, f).slots.data
      v == Arg(args, 1)
      Finished(state) == Ok(state, Undefined)
  IN CASE m = "nothing" -> Ok(s, Undefined)
       [] m \in {"wasmModule", "wasmInstance", "wasmFail", "wasmResponse", "wasmBytes", "wasmDone"} -> WasmWhenStep(s, m, data, v)
       [] m = "audioStats" -> Finished(SetSlots(s, data, [isTold |-> FALSE]))
       [] m = "captureWheel" -> Finished(CaptureWheel(s, data, v))
       [] m = "capturePressed" -> Finished(CapturePressed(s, data, v))
       [] m = "peerDone" -> Finished(PeerNext(s, data.peer, data.isGood, v))
       [] m = "peerGood" -> Finished(StreamCall(s, data.good, data.type, Undefined, IF v = Undefined THEN <<>> ELSE <<v>>).s)
       [] m = "peerBad" -> Finished(StreamCall(s, data.bad, "RTCPeerConnectionErrorCallback", Undefined, <<v>>).s)
       [] m = "gateSeen" -> Finished(GateSeen(s, data, v))
       [] m = "gateFound" -> Finished(GateFound(s, data, v, Null))
       [] m = "gateMissed" -> Finished(GateFound(s, data, Null, v))
       [] m = "captureMissed" -> Finished(CaptureMissed(s, data, v))
       [] m = "credDone" -> Finished(CredDone(s, data))
       [] m = "parserRead" -> ParserParsed(s, data, WebUtf8Decode(v.item))
       [] m = "payUpdated" -> Finished(PayUpdated(s, data, v))
       [] m = "payFailed" -> Finished(PayFailed(s, data))
       [] m = "fontReady" -> Finished(FontNext(s, data))
       [] m = "fontFailed" -> Finished(FontPromised(s, O(s, data).slots.capability.reject, v))
       [] m = "observed" -> ObservedTrap(s, this, data, args)
       [] m = "userActs" -> UserAsked(s, v)
       [] m = "moduleFailed" -> Finished(WebReport(s, v))
       [] m = "metaResolve" -> ScriptMetaResolve(s, data, v)
       [] m = "naviKept" -> Finished(NaviKept(s, data))
       [] m = "naviBroken" -> Finished(NaviBroken(s, data, v))
       [] m = "pulled" -> Finished(ControllerPulled(s, data))
       [] m = "controllerFailed" -> Finished(ControllerFail(s, data, v))
       [] m = "readableStarted" -> Finished(ControllerCallPull(SetSlots(s, data, [isStarted |-> TRUE]), data))
       [] m = "iterated" -> StreamIterated(s, data, v)
       [] m = "returned" -> IF IsObject(v) THEN Ok(s, Undefined) ELSE ThrowTypeError(s)
       [] m = "teeChunk" -> Finished(TeeChunk(s, data, v))
       [] m = "teeFailed" -> Finished(TeeFailed(s, data.cell, data.reader, v))
       [] m = "pipeFailed" -> Finished(PipeFailed(s, data.cell, data.side, v))
       [] m = "pipeSourceClosed" -> Finished(PipeSourceClosed(s, data))
       [] m = "pipeWrite" -> PipeWrite(s, data.cell, data.chunk)
       [] m = "pipeReady" -> Finished(PipeReady(s, data))
       [] m = "pipeWaited" -> Finished(IF Slots(s, data.cell).written = data.written THEN PipeRest(s, data.cell) ELSE PipeWait(s, data.cell))
       [] m = "pipeActed" -> Finished(PipeEnd(s, data, Slots(s, data).hasError, Slots(s, data).error))
       [] m = "pipeActFailed" -> Finished(PipeEnd(s, data, TRUE, v))
       [] m = "oneDone" -> Finished(IF Slots(s, data).count = 1 THEN StreamResolve(s, Slots(s, data).promise, Undefined) ELSE SetSlots(s, data, [count |-> 1]))
       [] m = "oneFailed" -> Finished(StreamReject(s, Slots(s, data).promise, v))
       [] m = "byteSize" -> LET o == ToObject(s, v) IN IF IsAbrupt(o) THEN o ELSE GetV(o.s, Val(o), SV("byteLength"), v)
       [] m = "countSize" -> Ok(s, IntV(1))
       [] m \in WritableSteps -> WritableStep(s, m, data, v)
       [] m \in AsyncSteps -> AsyncStep(s, m, data, v)
       [] OTHER -> WebOtherStep(s, m, data, args)
