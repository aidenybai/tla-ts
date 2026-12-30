\* Writable streams (Streams §5). A stream's pending is its pending abort request, [promise, reason,
\* isLate], or Undefined, and its writes the promises of the write requests.
WritableStart ==
  [state |-> "writable", storedError |-> Undefined, writer |-> Undefined, controller |-> Undefined, writing |-> Undefined, close |-> Undefined,
   closing |-> Undefined, pending |-> Undefined, writes |-> <<>>, isPressed |-> FALSE]
WritableIsLocked(s, stream) == Slots(s, stream).writer # Undefined
WritableIsClosing(s, stream) == Slots(s, stream).close # Undefined \/ Slots(s, stream).closing # Undefined
WriterAcquire(s, stream) == LET writer == WebAlloc(s, "WritableStreamDefaultWriter", <<>>) IN WriterSetUp(writer.s, writer.v, stream)
WriterSetUp(s, writer, stream) ==
  LET slots == Slots(s, stream)
      isErrored == slots.state \in {"erroring", "errored"}
      ready == CASE isErrored -> StreamRejectedHandled(s, slots.storedError)
                 [] slots.state = "writable" /\ ~WritableIsClosing(s, stream) /\ slots.isPressed -> StreamNewPromise(s)
                 [] OTHER -> StreamResolved(s, Undefined)
      closed == CASE slots.state = "closed" -> StreamResolved(ready.s, Undefined)
                  [] slots.state = "errored" -> StreamRejectedHandled(ready.s, slots.storedError)
                  [] OTHER -> StreamNewPromise(ready.s)
  IN IF slots.writer # Undefined THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(SetSlots(closed.s, writer, [stream |-> stream, ready |-> ready.v, closed |-> closed.v]), stream, [writer |-> writer]), writer)
WritableAbort(s, stream, reason) ==
  LET slots == Slots(s, stream)
      s1 == WebSignalAbort(s, Slots(s, slots.controller).signal, reason)
      now == Slots(s1, stream)
      isLate == now.state = "erroring"
      promise == StreamNewPromise(s1)
      s2 == SetSlots(promise.s, stream, [pending |-> [promise |-> promise.v, reason |-> IF isLate THEN Undefined ELSE reason, isLate |-> isLate]])
  IN IF slots.state \in {"closed", "errored"} THEN StreamResolved(s, Undefined) ELSE IF now.state \in {"closed", "errored"} THEN StreamResolved(s1, Undefined)
     ELSE IF now.pending # Undefined THEN [s |-> s1, v |-> now.pending.promise]
     ELSE [s |-> IF isLate THEN s2 ELSE WritableStartErroring(s2, stream, reason), v |-> promise.v]
WritableClose(s, stream) ==
  LET slots == Slots(s, stream)
      promise == StreamNewPromise(s)
      s1 == SetSlots(promise.s, stream, [close |-> promise.v])
      s2 == IF slots.writer # Undefined /\ slots.isPressed /\ slots.state = "writable" THEN StreamResolve(s1, Slots(s1, slots.writer).ready, Undefined) ELSE s1
      put == StreamPut(s2, slots.controller, Absent, PosZero)
  IN IF slots.state \in {"closed", "errored"} THEN StreamRejectType(s) ELSE [s |-> WritableAdvance(put.s, slots.controller), v |-> promise.v]
WritableStartErroring(s, stream, reason) ==
  LET slots == Slots(s, stream)
      s1 == SetSlots(s, stream, [state |-> "erroring", storedError |-> reason])
      s2 == IF slots.writer = Undefined THEN s1 ELSE WriterFail(s1, slots.writer, "ready", reason)
  IN IF slots.writing = Undefined /\ slots.closing = Undefined /\ Slots(s2, slots.controller).isStarted THEN WritableFinishErroring(s2, stream) ELSE s2
StreamRejectEach(s, promises, e) == IF promises = <<>> THEN s ELSE StreamRejectEach(StreamReject(s, Head(promises), e), Tail(promises), e)
WritableFinishErroring(s, stream) ==
  LET slots == Slots(s, stream)
      s1 == StreamResetQueue(SetSlots(s, stream, [state |-> "errored", writes |-> <<>>, pending |-> Undefined]), slots.controller)
      s2 == StreamRejectEach(s1, slots.writes, slots.storedError)
      aborted == StreamRun(s2, Slots(s2, slots.controller).abort, <<slots.pending.reason>>)
      s3 == WritableClear(aborted.s, slots.controller)
  IN IF slots.pending = Undefined THEN WritableFailClosed(s2, stream)
     ELSE IF slots.pending.isLate THEN WritableFailClosed(StreamReject(s2, slots.pending.promise, slots.storedError), stream)
     ELSE StreamUpon(s3, aborted.v, "abortDone", "abortFailed", [stream |-> stream, promise |-> slots.pending.promise])
WritableFailClosed(s, stream) ==
  LET slots == Slots(s, stream)
      s1 == IF slots.close = Undefined THEN s ELSE SetSlots(StreamReject(s, slots.close, slots.storedError), stream, [close |-> Undefined])
      closed == Slots(s1, slots.writer).closed
  IN IF slots.writer = Undefined THEN s1 ELSE StreamHandled(StreamReject(s1, closed, slots.storedError), closed)
WritableReject(s, stream, e) == IF Slots(s, stream).state = "writable" THEN WritableStartErroring(s, stream, e) ELSE WritableFinishErroring(s, stream)
WritablePress(s, stream, isPressed) ==
  LET slots == Slots(s, stream)
      ready == StreamNewPromise(s)
      s1 == CASE slots.writer = Undefined \/ slots.isPressed = isPressed -> s
              [] isPressed -> SetSlots(ready.s, slots.writer, [ready |-> ready.v])
              [] OTHER -> StreamResolve(s, Slots(s, slots.writer).ready, Undefined)
  IN SetSlots(s1, stream, [isPressed |-> isPressed])
\* Rejects a writer's ready or closed promise, or replaces it where it's settled.
WriterFail(s, writer, name, e) ==
  LET promise == Slots(s, writer)[name]
      failed == StreamRejectedHandled(s, e)
  IN IF StreamIsPending(s, promise) THEN StreamHandled(StreamReject(s, promise, e), promise) ELSE SetSlots(failed.s, writer, (name :> failed.v))
WriterCloseOrFail(s, writer) ==
  LET stream == Slots(s, writer).stream
      state == Slots(s, stream).state
  IN IF WritableIsClosing(s, stream) \/ state = "closed" THEN StreamResolved(s, Undefined)
     ELSE IF state = "errored" THEN StreamRejected(s, Slots(s, stream).storedError) ELSE WritableClose(s, stream)
WriterRelease(s, writer) ==
  LET stream == Slots(s, writer).stream
      e == StreamTypeError(s)
  IN SetSlots(SetSlots(WriterFail(WriterFail(e.s, writer, "ready", e.v), writer, "closed", e.v), stream, [writer |-> Undefined]), writer, [stream |-> Undefined])
WriterWrite(s, writer, chunk) ==
  LET stream == Slots(s, writer).stream
      c == Slots(s, stream).controller
      size == StreamSize(s, Slots(s, c).size, chunk)
      s1 == IF IsAbrupt(size) THEN WritableFail(size.s, c, size.c.value) ELSE size.s
      slots == Slots(s1, stream)
      promise == StreamNewPromise(s1)
      s2 == SetSlots(promise.s, stream, [writes |-> Append(slots.writes, promise.v)])
      put == StreamPut(s2, c, chunk, IF IsAbrupt(size) THEN NumFromInt(1) ELSE Val(size).value)
      s3 == IF IsAbrupt(put) THEN WritableFail(put.s, c, put.c.value)
            ELSE WritableAdvance(WritableMeasure(put.s, c), c)
  IN CASE Slots(s1, writer).stream # stream -> StreamRejectType(s1)
       [] slots.state = "errored" -> StreamRejected(s1, slots.storedError)
       [] WritableIsClosing(s1, stream) \/ slots.state = "closed" -> StreamRejectType(s1)
       [] slots.state = "erroring" -> StreamRejected(s1, slots.storedError)
       [] OTHER -> [s |-> s3, v |-> promise.v]

\* The default controller (§5.5.4). A queue's value that closes the stream is Absent.
WritableSetUp(s, stream, c, start, slots) ==
  LET signal == WebNewSignal(s)
      s1 == SetSlots(signal.s, c, slots @@ [stream |-> stream, queue |-> <<>>, total |-> PosZero, signal |-> signal.v, isStarted |-> FALSE])
      s2 == WritablePress(SetSlots(s1, stream, [controller |-> c]), stream, WritableIsPressed(s1, c))
      r == StreamStart(s2, start)
      started == StreamResolved(r.s, Val(r))
  IN IF IsAbrupt(r) THEN r ELSE Ok(StreamUpon(started.s, started.v, "writableStarted", "writableStartFailed", c), stream)
WritableCreate(s, start, write, close, abort, mark, size) ==
  WritableWith(WebAlloc(s, "WritableStream", WritableStart), start, write, close, abort, mark, size)
WritableWith(stream, start, write, close, abort, mark, size) ==
  LET c == WebAlloc(stream.s, "WritableStreamDefaultController", <<>>)
  IN [s |-> WritableSetUp(c.s, stream.v, c.v, start, [write |-> write, close |-> close, abort |-> abort, mark |-> mark, size |-> size]).s, v |-> stream.v]
WritableRoom(s, c) == NumSubtract(Slots(s, c).mark, Slots(s, c).total)
WritableIsPressed(s, c) == ~NumLess(PosZero, WritableRoom(s, c))
WritableMeasure(s, c) ==
  LET stream == Slots(s, c).stream IN IF WritableIsClosing(s, stream) \/ Slots(s, stream).state # "writable" THEN s ELSE WritablePress(s, stream, WritableIsPressed(s, c))
WritableClear(s, c) == SetSlots(s, c, [write |-> StreamNone, close |-> StreamNone, abort |-> StreamNone, size |-> Absent])
WritableFail(s, c, e) == LET stream == Slots(s, c).stream IN IF Slots(s, stream).state = "writable" THEN WritableStartErroring(WritableClear(s, c), stream, e) ELSE s
WritableAdvance(s, c) ==
  LET slots == Slots(s, c)
      stream == slots.stream
      now == Slots(s, stream)
      s1 == StreamTake(SetSlots(s, stream, [closing |-> now.close, close |-> Undefined]), c)
      closed == StreamRun(s1, slots.close, <<>>)
      s2 == SetSlots(s, stream, [writing |-> Head(now.writes), writes |-> Tail(now.writes)])
      written == StreamRun(s2, slots.write, <<Head(slots.queue).v>>)
  IN CASE ~slots.isStarted \/ now.writing # Undefined -> s
       [] now.state = "erroring" -> WritableFinishErroring(s, stream)
       [] slots.queue = <<>> -> s
       [] Head(slots.queue).v = Absent -> StreamUpon(WritableClear(closed.s, c), closed.v, "closeDone", "closeFailed", stream)
       [] OTHER -> StreamUpon(written.s, written.v, "writeDone", "writeFailed", c)
WritableSteps ==
  {"writableStarted", "writableStartFailed", "closeDone", "closeFailed", "writeDone", "writeFailed", "abortDone", "abortFailed",
   "transformWrite", "transformFailed", "finishDone", "finishFailed"}
WritableStep(s, m, data, v) ==
  LET Finished(state) == Ok(state, Undefined) IN
  CASE m = "writableStarted" -> Finished(WritableAdvance(SetSlots(s, data, [isStarted |-> TRUE]), data))
    [] m = "writableStartFailed" -> Finished(WritableReject(SetSlots(s, data, [isStarted |-> TRUE]), Slots(s, data).stream, v))
    [] m = "closeDone" -> Finished(WritableClosed(s, data))
    [] m = "closeFailed" ->
         LET slots == Slots(s, data)
             s1 == StreamReject(s, slots.closing, v)
             s2 == IF slots.pending = Undefined THEN s1 ELSE StreamReject(s1, slots.pending.promise, v)
         IN Finished(WritableReject(SetSlots(s2, data, [closing |-> Undefined, pending |-> Undefined]), data, v))
    [] m = "writeDone" ->
         LET stream == Slots(s, data).stream
             s1 == SetSlots(StreamResolve(s, Slots(s, stream).writing, Undefined), stream, [writing |-> Undefined])
         IN Finished(WritableAdvance(WritableMeasure(StreamTake(s1, data), data), data))
    [] m = "writeFailed" ->
         LET stream == Slots(s, data).stream
             s1 == IF Slots(s, stream).state = "writable" THEN WritableClear(s, data) ELSE s
         IN Finished(WritableReject(SetSlots(StreamReject(s1, Slots(s, stream).writing, v), stream, [writing |-> Undefined]), stream, v))
    [] m = "abortDone" -> Finished(WritableFailClosed(StreamResolve(s, data.promise, Undefined), data.stream))
    [] m = "abortFailed" -> Finished(WritableFailClosed(StreamReject(s, data.promise, v), data.stream))
    [] m = "transformWrite" ->
         LET writable == Slots(s, Slots(s, data.stream).writable)
             r == TransformChunk(s, data.stream, data.chunk)
         IN IF writable.state = "erroring" THEN ThrowValue(s, writable.storedError) ELSE Ok(r.s, r.v)
    [] m = "transformFailed" -> ThrowValue(TransformFail(s, data, v), v)
    [] m = "finishDone" -> Finished(TransformFinished(s, data))
    [] m = "finishFailed" -> Finished(TransformFinishFailed(s, data, v))
WritableClosed(s, stream) ==
  LET slots == Slots(s, stream)
      s1 == StreamResolve(s, slots.closing, Undefined)
      isErroring == slots.state = "erroring"
      s2 == IF isErroring /\ slots.pending # Undefined THEN StreamResolve(s1, slots.pending.promise, Undefined) ELSE s1
      s3 == SetSlots(s2, stream, [state |-> "closed", closing |-> Undefined, storedError |-> IF isErroring THEN Undefined ELSE slots.storedError,
                                  pending |-> IF isErroring THEN Undefined ELSE slots.pending])
  IN IF slots.writer = Undefined THEN s3 ELSE StreamResolve(s3, Slots(s3, slots.writer).closed, Undefined)

WritableStream_new(s, this, a) ==
  LET sink == IF a[1] = Absent THEN Null ELSE a[1]
      dict == WebConvert(s, sink, [k |-> "dictionary", name |-> "UnderlyingSink"])
      options == Val(dict)
      mark == StreamHighWater(SetSlots(dict.s, this, WritableStart), a[2], 1)
      c == WebAlloc(mark.s, "WritableStreamDefaultController", <<>>)
      Algorithm(name, type, after) == StreamCallback(options, name, type, sink, after)
  IN IF IsAbrupt(dict) THEN dict ELSE IF "type" \in DOMAIN options THEN ThrowError(dict.s, "RangeError") ELSE IF IsAbrupt(mark) THEN mark
     ELSE WritableSetUp(c.s, this, c.v, Algorithm("start", N("UnderlyingSinkStartCallback"), <<c.v>>),
                        [write |-> Algorithm("write", N("UnderlyingSinkWriteCallback"), <<c.v>>), close |-> Algorithm("close", N("UnderlyingSinkCloseCallback"), <<>>), abort |-> Algorithm("abort", N("UnderlyingSinkAbortCallback"), <<>>), mark |-> Val(mark), size |-> StreamSizeOf(a[2])])
WritableStream_get_locked(s, this) == Ok(s, Bool(WritableIsLocked(s, this)))
StreamGiven(v) == IF v = Absent THEN Undefined ELSE v
WritableStream_abort(s, this, a) == StreamAsResult(IF WritableIsLocked(s, this) THEN StreamRejectType(s) ELSE WritableAbort(s, this, StreamGiven(a[1])))
WritableStream_close(s, this, a) == StreamAsResult(IF WritableIsLocked(s, this) \/ WritableIsClosing(s, this) THEN StreamRejectType(s) ELSE WritableClose(s, this))
WritableStream_getWriter(s, this, a) == WriterAcquire(s, this)
WritableStreamDefaultWriter_new(s, this, a) == WriterSetUp(s, this, a[1])
WritableStreamDefaultWriter_get_closed(s, this) == Ok(s, Slots(s, this).closed)
WritableStreamDefaultWriter_get_ready(s, this) == Ok(s, Slots(s, this).ready)
WritableStreamDefaultWriter_get_desiredSize(s, this) ==
  LET stream == Slots(s, this).stream
      state == Slots(s, stream).state
  IN IF stream = Undefined THEN ThrowTypeError(s)
     ELSE Ok(s, CASE state \in {"errored", "erroring"} -> Null [] state = "closed" -> Num(PosZero) [] OTHER -> Num(WritableRoom(s, Slots(s, stream).controller)))
WritableStreamDefaultWriter_abort(s, this, a) ==
  LET stream == Slots(s, this).stream IN StreamAsResult(IF stream = Undefined THEN StreamRejectType(s) ELSE WritableAbort(s, stream, StreamGiven(a[1])))
WritableStreamDefaultWriter_close(s, this, a) ==
  LET stream == Slots(s, this).stream
  IN StreamAsResult(IF stream = Undefined THEN StreamRejectType(s) ELSE IF WritableIsClosing(s, stream) THEN StreamRejectType(s) ELSE WritableClose(s, stream))
WritableStreamDefaultWriter_releaseLock(s, this, a) == Ok(IF Slots(s, this).stream = Undefined THEN s ELSE WriterRelease(s, this), Undefined)
WritableStreamDefaultWriter_write(s, this, a) == StreamAsResult(IF Slots(s, this).stream = Undefined THEN StreamRejectType(s) ELSE WriterWrite(s, this, StreamGiven(a[1])))
WritableStreamDefaultController_get_signal(s, this) == Ok(s, Slots(s, this).signal)
WritableStreamDefaultController_error(s, this, a) == Ok(WritableFail(s, this, StreamGiven(a[1])), Undefined)

\* Transform streams (§6), whose finish is the promise of the algorithm that ends one, or Undefined.
TransformSetUp(s, this, start, slots, writableMark, writableSize, readableMark, readableSize) ==
  LET Run(op) == [kind |-> "transform", stream |-> this, op |-> op]
      from == [kind |-> "value", v |-> start]
      changed == StreamNewPromise(s)
      s1 == SetSlots(changed.s, this, [isPressed |-> TRUE, changed |-> changed.v])
      writable == WritableCreate(s1, from, Run("write"), Run("close"), Run("abort"), writableMark, writableSize)
      readable == ReadableCreate(writable.s, from, Run("pull"), Run("cancel"), readableMark, readableSize)
      c == WebAlloc(readable.s, "TransformStreamDefaultController", slots @@ [stream |-> this, finish |-> Undefined])
  IN [s |-> SetSlots(c.s, this, [writable |-> writable.v, readable |-> readable.v, controller |-> c.v]), v |-> c.v]
TransformPress(s, stream, isPressed) ==
  LET changed == StreamNewPromise(StreamResolve(s, Slots(s, stream).changed, Undefined)) IN SetSlots(changed.s, stream, [changed |-> changed.v, isPressed |-> isPressed])
TransformUnblock(s, stream) == IF Slots(s, stream).isPressed THEN TransformPress(s, stream, FALSE) ELSE s
TransformReadable(s, stream) == Slots(s, Slots(s, stream).readable).controller
TransformWritable(s, stream) == Slots(s, Slots(s, stream).writable).controller
TransformClear(s, c) == SetSlots(s, c, [transform |-> StreamNone, flush |-> StreamNone, cancel |-> StreamNone])
TransformFailWritable(s, stream, e) == TransformUnblock(WritableFail(TransformClear(s, Slots(s, stream).controller), TransformWritable(s, stream), e), stream)
TransformFail(s, stream, e) == TransformFailWritable(ControllerFail(s, TransformReadable(s, stream), e), stream, e)
TransformEnqueue(s, c, chunk) ==
  LET stream == Slots(s, c).stream
      readable == TransformReadable(s, stream)
      put == DefaultEnqueue(s, readable, chunk)
      failed == TransformFailWritable(put.s, stream, put.c.value)
      isPressed == ~ControllerShouldPull(put.s, readable)
  IN IF ~ControllerCanEnqueue(s, readable) THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(put) THEN ThrowValue(failed, Slots(failed, Slots(failed, stream).readable).storedError)
     ELSE Ok(IF isPressed # Slots(put.s, stream).isPressed THEN TransformPress(put.s, stream, TRUE) ELSE put.s, Undefined)
TransformChunk(s, stream, chunk) ==
  LET r == StreamRun(s, Slots(s, Slots(s, stream).controller).transform, <<chunk>>) IN StreamThen(r.s, r.v, "", "transformFailed", stream)
TransformRun(s, stream, op, args) ==
  LET slots == Slots(s, stream)
      s1 == TransformPress(s, stream, FALSE)
  IN CASE op = "pull" -> [s |-> s1, v |-> Slots(s1, stream).changed]
       [] op = "write" -> IF slots.isPressed THEN StreamThen(s, slots.changed, "transformWrite", "", [stream |-> stream, chunk |-> args[1]]) ELSE TransformChunk(s, stream, args[1])
       [] OTHER -> TransformFinish(s, stream, op, IF args = <<>> THEN Undefined ELSE args[1])
TransformFinish(s, stream, op, reason) ==
  LET c == Slots(s, stream).controller
      slots == Slots(s, c)
      finish == StreamNewPromise(s)
      r == StreamRun(SetSlots(finish.s, c, [finish |-> finish.v]), IF op = "close" THEN slots.flush ELSE slots.cancel, IF op = "close" THEN <<>> ELSE <<reason>>)
  IN IF slots.finish # Undefined THEN [s |-> s, v |-> slots.finish]
     ELSE [s |-> StreamUpon(TransformClear(r.s, c), r.v, "finishDone", "finishFailed", [stream |-> stream, op |-> op, reason |-> reason]), v |-> finish.v]
TransformFinished(s, data) ==
  LET stream == data.stream
      finish == Slots(s, Slots(s, stream).controller).finish
      other == Slots(s, IF data.op = "cancel" THEN Slots(s, stream).writable ELSE Slots(s, stream).readable)
      s1 == CASE data.op = "abort" -> ControllerFail(s, TransformReadable(s, stream), data.reason)
              [] data.op = "close" -> DefaultClose(s, TransformReadable(s, stream))
              [] OTHER -> TransformUnblock(WritableFail(s, TransformWritable(s, stream), data.reason), stream)
  IN IF other.state = "errored" THEN StreamReject(s, finish, other.storedError) ELSE StreamResolve(s1, finish, Undefined)
TransformFinishFailed(s, data, e) ==
  LET stream == data.stream
      s1 == IF data.op = "cancel" THEN TransformUnblock(WritableFail(s, TransformWritable(s, stream), e), stream) ELSE ControllerFail(s, TransformReadable(s, stream), e)
  IN StreamReject(s1, Slots(s, Slots(s, stream).controller).finish, e)
TransformStream_new(s, this, a) ==
  LET transformer == IF a[1] = Absent THEN Null ELSE a[1]
      dict == WebConvert(s, transformer, [k |-> "dictionary", name |-> "Transformer"])
      options == Val(dict)
      readableMark == StreamHighWater(dict.s, a[3], 0)
      writableMark == StreamHighWater(readableMark.s, a[2], 1)
      start == StreamNewPromise(writableMark.s)
      made == TransformSetUp(start.s, this, start.v, <<>>, Val(writableMark), StreamSizeOf(a[2]), Val(readableMark), StreamSizeOf(a[3]))
      Algorithm(name, type, after) == StreamCallback(options, name, type, transformer, after)
      s1 == SetSlots(made.s, made.v, [flush |-> Algorithm("flush", N("TransformerFlushCallback"), <<made.v>>), cancel |-> Algorithm("cancel", N("TransformerCancelCallback"), <<>>),
                                      transform |-> IF "transform" \in DOMAIN options THEN Algorithm("transform", N("TransformerTransformCallback"), <<made.v>>) ELSE [kind |-> "enqueue", controller |-> made.v]])
      started == StreamStart(s1, Algorithm("start", N("TransformerStartCallback"), <<made.v>>))
  IN IF IsAbrupt(dict) THEN dict ELSE IF "readableType" \in DOMAIN options \/ "writableType" \in DOMAIN options THEN ThrowError(dict.s, "RangeError")
     ELSE IF IsAbrupt(readableMark) THEN readableMark ELSE IF IsAbrupt(writableMark) THEN writableMark ELSE IF IsAbrupt(started) THEN started
     ELSE Ok(StreamResolve(started.s, start.v, Val(started)), this)
\* Sets up the transform stream of an object that has one, with its algorithms.
TransformFor(s, this, transform, flush) ==
  LET stream == WebAlloc(s, "TransformStream", <<>>)
      started == StreamResolved(stream.s, Undefined)
      made == TransformSetUp(started.s, stream.v, started.v, [transform |-> transform, flush |-> flush, cancel |-> StreamNone], NumFromInt(1), Absent, PosZero, Absent)
  IN Ok(SetSlots(made.s, this, [transform |-> stream.v]), this)
TransformStream_get_readable(s, this) == Ok(s, Slots(s, this).readable)
TransformStream_get_writable(s, this) == Ok(s, Slots(s, this).writable)
GenericTransformStream_get_readable(s, this) == Ok(s, Slots(s, Slots(s, this).transform).readable)
GenericTransformStream_get_writable(s, this) == Ok(s, Slots(s, Slots(s, this).transform).writable)
TransformStreamDefaultController_get_desiredSize(s, this) == Ok(s, ControllerDesiredSize(s, TransformReadable(s, Slots(s, this).stream)))
TransformStreamDefaultController_enqueue(s, this, a) == TransformEnqueue(s, this, StreamGiven(a[1]))
TransformStreamDefaultController_error(s, this, a) == Ok(TransformFail(s, Slots(s, this).stream, StreamGiven(a[1])), Undefined)
TransformStreamDefaultController_terminate(s, this, a) ==
  LET stream == Slots(s, this).stream
      e == StreamTypeError(DefaultClose(s, TransformReadable(s, stream)))
  IN Ok(TransformFailWritable(e.s, stream, e.v), Undefined)

\* Queuing strategies (§7), whose size function each global object has one of.
StreamSizeFunction(s, name, length) ==
  LET known == WebPage(s)
      f == CreateBuiltinFunction(s, <<"WebStep", name>>, length, SV("size").value, Undefined)
  IN IF name \in DOMAIN known THEN Ok(s, known[name]) ELSE Ok(SetWebPage(f.s, (name :> Val(f))), Val(f))
ByteLengthQueuingStrategy_new(s, this, a) == Ok(SetSlots(s, this, [mark |-> a[1]["highWaterMark"]]), this)
ByteLengthQueuingStrategy_get_highWaterMark(s, this) == Ok(s, Slots(s, this).mark)
ByteLengthQueuingStrategy_get_size(s, this) == StreamSizeFunction(s, "byteSize", 1)
CountQueuingStrategy_new(s, this, a) == Ok(SetSlots(s, this, [mark |-> a[1]["highWaterMark"]]), this)
CountQueuingStrategy_get_highWaterMark(s, this) == Ok(s, Slots(s, this).mark)
CountQueuingStrategy_get_size(s, this) == StreamSizeFunction(s, "countSize", 0)

\* Streams that move between realms (§8.2), each side with a port. A port's sink gets its messages.
StreamPost(s, port, type, v) ==
  LET o == OrdinaryObjectCreate(s, Null)
      s1 == SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), <<<<SV("type"), Str(type)>>, <<SV("value"), v>>>>))
  IN MessagePort_postMessage(s1, port, <<Val(o), [transfer |-> <<>>]>>)
StreamPostOrFail(s, port, type, v) == LET r == StreamPost(s, port, type, v) IN IF IsAbrupt(r) THEN [StreamPost(r.s, port, N("error"), r.c.value) EXCEPT !.c = r.c] ELSE r
StreamPortEnd(s, port) == MessagePort_close(s, port, <<>>).s
StreamSink(s, port, sink) ==
  LET id == Slots(s, port).port IN MessagePort_start(WebPutPort(s, id, [sink |-> sink] @@ WebPorts(s)[id]), port, <<>>).s
StreamPortReadable(s, port) ==
  LET Run(op) == [kind |-> "port", op |-> op, port |-> port]
      stream == ReadableCreate(s, StreamNone, Run("pull"), Run("cancel"), PosZero, Absent)
  IN [s |-> StreamSink(stream.s, port, [kind |-> "readable", c |-> Slots(stream.s, stream.v).controller, port |-> port]), v |-> stream.v]
StreamPortWritable(s, port) ==
  LET waiting == StreamNewPromise(s)
      cell == StreamCell(waiting.s, [waiting |-> waiting.v])
      Run(op) == [kind |-> "port", op |-> op, port |-> port, cell |-> cell.v]
      stream == WritableCreate(cell.s, StreamNone, Run("write"), Run("close"), Run("cancel"), NumFromInt(1), Absent)
  IN [s |-> StreamSink(stream.s, port, [kind |-> "writable", c |-> Slots(stream.s, stream.v).controller, port |-> port, cell |-> cell.v]), v |-> stream.v]
StreamPortRun(s, algorithm, args) ==
  LET port == algorithm.port
      failed == StreamPostOrFail(s, port, N("error"), args[1])
      ended == StreamPortEnd(failed.s, port)
      op == algorithm.op
  IN CASE op = "pull" -> StreamResolved(StreamPost(s, port, N("pull"), Undefined).s, Undefined)
       [] op = "close" -> StreamResolved(StreamPortEnd(StreamPost(s, port, N("close"), Undefined).s, port), Undefined)
       [] op = "write" -> StreamThen(s, Slots(s, algorithm.cell).waiting, "portWrite", "", [port |-> port, cell |-> algorithm.cell, chunk |-> args[1]])
       [] OTHER -> IF IsAbrupt(failed) THEN StreamRejected(ended, failed.c.value) ELSE StreamResolved(ended, Undefined)
StreamPortWrite(s, data) ==
  LET waiting == StreamNewPromise(s)
      r == StreamPostOrFail(SetSlots(waiting.s, data.cell, [waiting |-> waiting.v]), data.port, N("chunk"), data.chunk)
  IN IF IsAbrupt(r) THEN [r EXCEPT !.s = StreamPortEnd(@, data.port)] ELSE Ok(r.s, Undefined)
StreamPortMessage(s, sink, message) ==
  LET r == WebDeserializeWith(s, message)
      Read(key) == O(r.s, Val(r).value).props[NamedBucket][key].value
      type == Read(SV("type")).value
      Wake(state) == StreamResolve(state, Slots(state, sink.cell).waiting, Undefined)
      told == StreamPost(r.s, sink.port, N("error"), r.c.value).s
  IN CASE IsAbrupt(r) -> StreamPortEnd(IF sink.kind = "writable" THEN WritableFail(told, sink.c, r.c.value) ELSE ControllerFail(told, sink.c, r.c.value), sink.port)
       [] sink.kind = "writable" -> IF type = N("pull") THEN Wake(r.s) ELSE Wake(WritableFail(r.s, sink.c, Read(SV("value"))))
       [] type = N("chunk") -> DefaultEnqueue(r.s, sink.c, Read(SV("value"))).s
       [] type = N("close") -> StreamPortEnd(DefaultClose(r.s, sink.c), sink.port)
       [] OTHER -> StreamPortEnd(ControllerFail(r.s, sink.c, Read(SV("value"))), sink.port)
\* The transfer steps of the three kinds of stream, whose value is the holder.
StreamIsTransferable(s, v) == WebIs(s, v, "ReadableStream") \/ WebIs(s, v, "WritableStream") \/ WebIs(s, v, "TransformStream")
StreamSendReadable(s, stream) ==
  LET channel == WebNewChannel(s)
      writable == StreamPortWritable(channel.s, channel.port1)
      piped == ReadablePipe(writable.s, stream, writable.v, [close |-> FALSE, abort |-> FALSE, cancel |-> FALSE], Undefined)
  IN [s |-> SetSlots(StreamHandled(piped.s, piped.v), channel.port2, [detached |-> TRUE]), port |-> channel.id2]
StreamSendWritable(s, stream) ==
  LET channel == WebNewChannel(s)
      readable == StreamPortReadable(channel.s, channel.port1)
      piped == ReadablePipe(readable.s, readable.v, stream, [close |-> FALSE, abort |-> FALSE, cancel |-> FALSE], Undefined)
  IN [s |-> SetSlots(StreamHandled(piped.s, piped.v), channel.port2, [detached |-> TRUE]), port |-> channel.id2]
StreamSend(s, v) ==
  LET slots == Slots(s, v)
      isTransform == WebIs(s, v, "TransformStream")
      readable == IF isTransform THEN slots.readable ELSE v
      writable == IF isTransform THEN slots.writable ELSE v
      first == StreamSendReadable(s, readable)
      second == StreamSendWritable(IF isTransform THEN first.s ELSE s, writable)
      isLocked == IF WebIs(s, v, "WritableStream") THEN WritableIsLocked(s, v) ELSE ReadableIsLocked(s, readable) \/ (isTransform /\ WritableIsLocked(s, writable))
  IN IF isLocked THEN WebThrow(s, "DataCloneError")
     ELSE CASE isTransform -> Ok(second.s, [kind |-> "transform", readable |-> first.port, writable |-> second.port])
            [] WebIs(s, v, "ReadableStream") -> Ok(first.s, [kind |-> "readable", readable |-> first.port])
            [] OTHER -> Ok(second.s, [kind |-> "writable", writable |-> second.port])
StreamReceive(s, holder) ==
  LET port == WebReceivePort(s, holder.readable)
      readable == StreamPortReadable(port.s, port.v)
      other == WebReceivePort(IF holder.kind = "transform" THEN readable.s ELSE s, holder.writable)
      writable == StreamPortWritable(other.s, other.v)
  IN CASE holder.kind = "readable" -> readable
       [] holder.kind = "writable" -> writable
       [] OTHER -> WebAlloc(writable.s, "TransformStream", [readable |-> readable.v, writable |-> writable.v, controller |-> Undefined])

\* Asynchronous iterators of an interface (Web IDL §3.7.10.2), whose state the interface's own steps read.
AsyncSteps == {"asyncNext", "asyncReturn", "asyncItem", "asyncFailed", "asyncReturned"}
WebAsyncIteration(s, this, name, options) ==
  LET state == IF name = "ReadableStream" THEN ReadableStream_iterate(s, this, options) ELSE FileSystemDirectoryHandle_iterate(s, this, options)
      proto == WebIteratorPrototype(state.s, name, "Async")
      it == Alloc(proto.s, MakeObject(proto.v, "webAsyncIterator", [isStream |-> name = "ReadableStream", state |-> Val(state), ongoing |-> Null, isFinished |-> FALSE]))
  IN IF IsAbrupt(state) THEN state ELSE Ok(it.s, it.v)
AsyncRunNext(s, it) ==
  LET slots == Slots(s, it)
      done == CreateIterResultObject(s, Undefined, TRUE)
      next == IF slots.isStream THEN ReadableStreamNext(s, slots.state) ELSE FsNextOf(s, slots.state)
  IN IF slots.isFinished THEN StreamResolved(done.s, Val(done)) ELSE StreamThen(next.s, next.v, "asyncItem", "asyncFailed", it)
AsyncRunReturn(s, it, v) ==
  LET slots == Slots(s, it)
      done == CreateIterResultObject(s, v, TRUE)
  IN IF slots.isFinished THEN StreamResolved(done.s, Val(done)) ELSE ReadableStreamReturn(SetSlots(s, it, [isFinished |-> TRUE]), slots.state, v)
WebAsyncIteratorBuiltin(s, f, m, this, args, nt) ==
  LET v == Arg(args, 1)
      slots == Slots(s, this)
      isMine == IF IsObject(this) THEN O(s, this).class = "webAsyncIterator" ELSE FALSE
      data == [it |-> this, v |-> v]
      step == IF m = "next" THEN "asyncNext" ELSE "asyncReturn"
      r == IF slots.ongoing # Null THEN StreamThen(s, slots.ongoing, step, step, data) ELSE IF m = "next" THEN AsyncRunNext(s, this) ELSE AsyncRunReturn(s, this, v)
      held == SetSlots(r.s, this, [ongoing |-> r.v])
  IN IF ~isMine THEN StreamAsResult(StreamRejectType(s)) ELSE IF m = "next" THEN Ok(held, r.v) ELSE StreamAsResult(StreamThen(held, r.v, "asyncReturned", "", data))
AsyncStep(s, m, data, v) ==
  LET next == AsyncRunNext(s, data.it)
      back == AsyncRunReturn(s, data.it, data.v)
      isEnd == v = Empty
      s1 == SetSlots(s, data, [ongoing |-> Null, isFinished |-> isEnd])
  IN CASE m = "asyncNext" -> Ok(next.s, next.v)
       [] m = "asyncReturn" -> Ok(back.s, back.v)
       [] m = "asyncItem" -> IF isEnd THEN CreateIterResultObject(s1, Undefined, TRUE) ELSE CreateIterResultObject(s1, v.item, FALSE)
       [] m = "asyncFailed" -> ThrowValue(SetSlots(s, data, [ongoing |-> Null, isFinished |-> TRUE]), v)
       [] m = "asyncReturned" -> CreateIterResultObject(s, data.v, TRUE)

\* The steps and the algorithms of other modules.
WebOtherStep(s, m, data, args) ==
  CASE m = "portWrite" -> StreamPortWrite(s, data)
    [] m \in {"serveKept", "serveLost", "serveDown", "serveGiven", "serveRefused", "serveBody", "serveBroken", "serveRouted", "haulRead", "haulUnread"} -> WebServeStep(s, m, data, args)
    [] m \in {"clipGot", "clipLost", "clipBlob", "clipNone"} -> ClipStep(s, m, data, args)
    [] m \in {"cacheGot", "cacheBody", "cacheFailed"} -> CacheStep(s, m, data, args)
    [] m = "refill" -> RefillAsk(s, data.event)
    [] m = "scrolled" -> ViewAwaited(s, data, args[1])
    [] m = "lockDone" -> Ok(LockDone(s, data), Undefined)
    [] m \in {"morphCalled", "morphFailed", "morphKept", "morphLost", "morphWaited"} -> Ok(MorphStep(s, m, data, args), Undefined)
    [] m \in {"obsKept", "obsFailed", "obsPulled", "obsReturned"} -> ObsStep(s, m, data, args)
    [] m = "fetchSent" -> Ok(FetchSend(s, data, args[1].item), Undefined)
    [] m = "fetchUnsent" -> Ok(FetchUnsent(s, data), Undefined)
    [] m = "bodyRead" -> FetchPackage(s, data.this, data.as, args[1].item)
StreamCodecRun(s, algorithm, args) ==
  LET chunk == IF args = <<>> THEN Undefined ELSE args[1]
      r == CASE algorithm.kind = "decode" -> CodecDecode(s, algorithm.this, algorithm.op, chunk)
             [] algorithm.kind = "encode" -> CodecEncode(s, algorithm.this, algorithm.op, chunk)
             [] algorithm.kind = "compress" -> CodecCompress(s, algorithm.this, algorithm.op, chunk)
             [] algorithm.kind = "decompress" -> CodecDecompress(s, algorithm.this, algorithm.op, chunk)
  IN IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE StreamResolved(r.s, Undefined)
