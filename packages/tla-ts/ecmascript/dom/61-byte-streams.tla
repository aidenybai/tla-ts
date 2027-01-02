\* Readable byte streams (Streams §4.7, §4.9.5). A controller's queue holds [buffer, offset, length],
\* and its pulls the pull-into descriptors, [buffer, capacity, offset, length, filled, minimum, size,
\* name, reader], where size is that of an element of name's views.
StreamViewOf(s, v) ==
  LET o == O(s, v)
      isOut == IF o.class = "typedArray" THEN IsTypedArrayOutOfBounds(s, v) ELSE IsViewOutOfBounds(s, v)
      isTracking == o.slots.byteLength = Empty
      length == CASE isOut -> 0
                  [] o.class = "typedArray" -> TypedArrayByteLength(s, v)
                  [] isTracking -> ArrayBufferByteLength(s, o.slots.buffer) - o.slots.byteOffset
                  [] OTHER -> o.slots.byteLength
  IN [buffer |-> o.slots.buffer, offset |-> IF isOut THEN 0 ELSE o.slots.byteOffset, length |-> length,
      name |-> IF o.class = "typedArray" THEN o.slots.name ELSE "DataView", size |-> IF o.class = "typedArray" THEN TypedArraySize(s, v) ELSE 1]
StreamView(s, name, buffer, offset, length, size) ==
  Alloc(s, IF name = "DataView" THEN MakeObject(Intrinsic(s, "DataViewPrototype"), "dataView", [buffer |-> buffer, byteOffset |-> offset, byteLength |-> length])
           ELSE MakeObject(Intrinsic(s, name \o "Prototype"), "typedArray",
                           [buffer |-> buffer, name |-> name, byteLength |-> length, byteOffset |-> offset, arrayLength |-> length \div size]))
StreamBuffer(s, block) ==
  Alloc(s, MakeObject(Intrinsic(s, "ArrayBufferPrototype"), "arrayBuffer",
                      [data |-> block, detached |-> FALSE, immutable |-> FALSE, shared |-> FALSE, max |-> Empty]))
\* A new ArrayBuffer or Uint8Array of some bytes.
StreamBufferOf(s, bytes) == StreamBuffer(s, BlockStore(ZeroBlock(Len(bytes)), 0, bytes))
StreamBytes(s, bytes) == LET buffer == StreamBufferOf(s, bytes) IN StreamView(buffer.s, "Uint8Array", buffer.v, 0, Len(bytes), 1)
StreamCanTransfer(s, buffer) == ~O(s, buffer).slots.detached /\ ~O(s, buffer).slots.immutable /\ ~O(s, buffer).slots.shared /\ ~HasDetachKey(s, buffer)
StreamTransfer(s, buffer) ==
  LET block == O(s, buffer).slots.data
      made == StreamBuffer(DetachArrayBuffer(s, buffer), block)
  IN IF StreamCanTransfer(s, buffer) THEN Ok(made.s, made.v) ELSE ThrowTypeError(s)
ByteCopy(s, chunk) == LET view == StreamViewOf(s, chunk)
                          made == StreamBytes(s, BufferBytes(s, view.buffer, view.offset, view.length)) IN Ok(made.s, made.v)

ByteInvalidate(s, c) ==
  LET request == Slots(s, c).byobRequest IN
  IF request = Null THEN s ELSE SetSlots(SetSlots(s, request, [controller |-> Undefined, view |-> Null]), c, [byobRequest |-> Null])
ByteGetRequest(s, c) ==
  LET slots == Slots(s, c)
      first == Head(slots.pulls)
      view == StreamView(s, "Uint8Array", first.buffer, first.offset + first.filled, first.length - first.filled, 1)
      request == WebAlloc(view.s, "ReadableStreamBYOBRequest", [controller |-> c, view |-> view.v])
  IN IF ~StreamIsBytes(s, c) THEN [s |-> s, v |-> Null]
     ELSE IF slots.byobRequest # Null \/ slots.pulls = <<>> THEN [s |-> s, v |-> slots.byobRequest]
     ELSE [s |-> SetSlots(request.s, c, [byobRequest |-> request.v]), v |-> request.v]
ByteClose(s, c) ==
  LET slots == Slots(s, c)
      first == Head(slots.pulls)
      e == StreamTypeError(s)
      closed == Ok(ReadableClose(ControllerClear(s, c), slots.stream), Undefined)
  IN CASE ~ControllerCanEnqueue(s, c) -> Ok(s, Undefined)
       [] slots.total > 0 -> Ok(SetSlots(s, c, [isCloseRequested |-> TRUE]), Undefined)
       [] slots.pulls = <<>> -> closed
       [] first.filled % first.size # 0 -> ThrowValue(ControllerFail(e.s, c, e.v), e.v)
       [] OTHER -> closed
ByteShift(s, c) == SetSlots(s, c, [pulls |-> Tail(Slots(s, c).pulls)])
BytePut(s, c, buffer, offset, length) ==
  SetSlots(s, c, [queue |-> Append(Slots(s, c).queue, [buffer |-> buffer, offset |-> offset, length |-> length]), total |-> Slots(s, c).total + length])
BytePutCopy(s, c, buffer, offset, length) ==
  LET made == StreamBufferOf(s, BufferBytes(s, buffer, offset, length)) IN BytePut(made.s, c, made.v, 0, length)
BytePutDetached(s, c, first) == ByteShift(IF first.filled = 0 THEN s ELSE BytePutCopy(s, c, first.buffer, first.offset, first.filled), c)
\* Gives a filled descriptor's view to the first request of the stream's reader.
ByteCommit(s, stream, d) ==
  LET buffer == StreamTransfer(s, d.buffer)
      view == StreamView(buffer.s, d.name, Val(buffer), d.offset, d.filled, d.size)
      isDone == Slots(s, stream).state = "closed"
  IN ReadableAnswer(view.s, stream, IF isDone /\ d.reader = "default" THEN Undefined ELSE view.v, isDone)
ByteCommitEach(s, stream, filled) == IF filled = <<>> THEN s ELSE ByteCommitEach(ByteCommit(s, stream, Head(filled)), stream, Tail(filled))
\* Fills a descriptor from the queue, giving it and whether it has enough.
ByteFill(s, c, d) ==
  LET count == IntegerMin(Slots(s, c).total, d.length - d.filled)
      most == d.filled + count
      aligned == most - (most % d.size)
      isReady == aligned >= d.minimum
      r == ByteCopyQueue(s, c, d, IF isReady THEN aligned - d.filled ELSE count)
  IN [s |-> r.s, d |-> r.d, isReady |-> isReady]
ByteCopyQueue(s, c, d, count) ==
  LET slots == Slots(s, c)
      first == Head(slots.queue)
      n == IntegerMin(count, first.length)
      s1 == CopyBufferBytes(s, d.buffer, d.offset + d.filled, first.buffer, first.offset, n)
      rest == IF n = first.length THEN Tail(slots.queue) ELSE [slots.queue EXCEPT ![1].offset = @ + n, ![1].length = @ - n]
  IN IF count = 0 THEN [s |-> s, d |-> d]
     ELSE ByteCopyQueue(SetSlots(s1, c, [queue |-> rest, total |-> slots.total - n]), c, [d EXCEPT !.filled = @ + n], count - n)
\* Fills the descriptors that the queue can, giving those.
ByteFillEach(s, c, filled) ==
  LET slots == Slots(s, c)
      r == ByteFill(s, c, Head(slots.pulls))
  IN IF slots.pulls = <<>> \/ slots.total = 0 THEN [s |-> s, filled |-> filled]
     ELSE IF r.isReady THEN ByteFillEach(ByteShift(r.s, c), c, Append(filled, r.d))
     ELSE [s |-> SetSlots(r.s, c, [pulls |-> <<r.d>> \o Tail(slots.pulls)]), filled |-> filled]
ByteDrain(s, c) ==
  IF Slots(s, c).total = 0 /\ Slots(s, c).isCloseRequested THEN ReadableClose(ControllerClear(s, c), Slots(s, c).stream) ELSE ControllerCallPull(s, c)
ByteGive(s, c, request) ==
  LET slots == Slots(s, c)
      first == Head(slots.queue)
      s1 == ByteDrain(SetSlots(s, c, [queue |-> Tail(slots.queue), total |-> slots.total - first.length]), c)
      view == StreamView(s1, "Uint8Array", first.buffer, first.offset, first.length, 1)
  IN StreamChunk(view.s, request, view.v)
ByteGiveEach(s, c) ==
  LET reader == Slots(s, Slots(s, c).stream).reader
      requests == Slots(s, reader).requests
  IN IF requests = <<>> \/ Slots(s, c).total = 0 THEN s ELSE ByteGiveEach(ByteGive(SetSlots(s, reader, [requests |-> Tail(requests)]), c, Head(requests)), c)
BytePull(s, c, request) ==
  LET slots == Slots(s, c)
      buffer == StreamBuffer(s, ZeroBlock(slots.autoSize))
      d == [buffer |-> buffer.v, capacity |-> slots.autoSize, offset |-> 0, length |-> slots.autoSize, filled |-> 0, minimum |-> 1, size |-> 1,
            name |-> "Uint8Array", reader |-> "default"]
      s1 == IF slots.autoSize = 0 THEN s ELSE SetSlots(buffer.s, c, [pulls |-> Append(slots.pulls, d)])
  IN IF slots.total > 0 THEN ByteGive(s, c, request) ELSE ControllerCallPull(ReadableAddRequest(s1, slots.stream, request), c)
ByteEnqueue(s, c, chunk) ==
  LET slots == Slots(s, c)
      view == StreamViewOf(s, chunk)
      moved == StreamTransfer(s, view.buffer)
      first == Head(slots.pulls)
      s1 == ByteInvalidate(moved.s, c)
      again == StreamTransfer(s1, first.buffer)
      d == [first EXCEPT !.buffer = Val(again)]
      s2 == IF slots.pulls = <<>> THEN moved.s
            ELSE LET held == SetSlots(again.s, c, [pulls |-> <<d>> \o Tail(slots.pulls)]) IN IF d.reader = "none" THEN BytePutDetached(held, c, d) ELSE held
      s3 == ByteGiveEach(s2, c)
      s4 == IF Slots(s3, c).pulls = <<>> THEN s3 ELSE ByteShift(s3, c)
      whole == StreamView(s4, "Uint8Array", Val(moved), view.offset, view.length, 1)
      put == BytePut(s2, c, Val(moved), view.offset, view.length)
      filled == ByteFillEach(put, c, <<>>)
      s5 == CASE ReadableHasReader(s2, slots.stream, "ReadableStreamDefaultReader") ->
                   IF ReadableRequests(s3, slots.stream) = 0 THEN BytePut(s3, c, Val(moved), view.offset, view.length) ELSE ReadableAnswer(whole.s, slots.stream, whole.v, FALSE)
              [] ReadableHasReader(s2, slots.stream, "ReadableStreamBYOBReader") -> ByteCommitEach(filled.s, slots.stream, filled.filled)
              [] OTHER -> put
  IN IF ~ControllerCanEnqueue(s, c) THEN Ok(s, Undefined) ELSE IF IsAbrupt(moved) THEN moved
     ELSE IF slots.pulls # <<>> /\ IsAbrupt(again) THEN ThrowTypeError(moved.s)
     ELSE Ok(ControllerCallPull(s5, c), Undefined)
ByteReaderRead(s, reader, view, min, request) ==
  LET stream == Slots(s, reader).stream
      s1 == SetSlots(s, stream, [isDisturbed |-> TRUE])
  IN IF Slots(s, stream).state = "errored" THEN StreamFailed(s1, request, Slots(s, stream).storedError)
     ELSE BytePullInto(s1, Slots(s, stream).controller, StreamViewOf(s, view), min, request)
BytePullInto(s, c, view, min, request) ==
  LET slots == Slots(s, c)
      buffer == StreamTransfer(s, view.buffer)
      d == [buffer |-> Val(buffer), capacity |-> ArrayBufferByteLength(s, view.buffer), offset |-> view.offset, length |-> view.length, filled |-> 0,
            minimum |-> min * view.size, size |-> view.size, name |-> view.name, reader |-> "byob"]
      none == StreamView(buffer.s, d.name, d.buffer, d.offset, 0, d.size)
      filled == ByteFill(buffer.s, c, d)
      whole == StreamTransfer(filled.s, d.buffer)
      full == StreamView(whole.s, d.name, Val(whole), d.offset, filled.d.filled, d.size)
      e == StreamTypeError(filled.s)
      Hold(state, held) == ReadableAddRequest(SetSlots(state, c, [pulls |-> Append(slots.pulls, held)]), slots.stream, request)
  IN CASE IsAbrupt(buffer) -> StreamFailed(buffer.s, request, buffer.c.value)
       [] slots.pulls # <<>> -> Hold(buffer.s, d)
       [] Slots(s, slots.stream).state = "closed" -> StreamClosed(none.s, request, none.v)
       [] slots.total = 0 -> ControllerCallPull(Hold(buffer.s, d), c)
       [] filled.isReady -> StreamChunk(ByteDrain(full.s, c), request, full.v)
       [] slots.isCloseRequested -> StreamFailed(ControllerFail(e.s, c, e.v), request, e.v)
       [] OTHER -> ControllerCallPull(Hold(filled.s, filled.d), c)
\* The answers to a BYOB request, with count bytes in its descriptor's buffer.
ByteRespond(s, c, count) ==
  LET first == Head(Slots(s, c).pulls)
      isClosed == Slots(s, Slots(s, c).stream).state = "closed"
      buffer == StreamTransfer(s, first.buffer)
  IN IF isClosed # (count = 0) THEN ThrowTypeError(s) ELSE IF first.filled + count > first.length THEN ThrowError(s, "RangeError")
     ELSE ByteAnswer(buffer.s, c, [first EXCEPT !.buffer = Val(buffer)], count)
ByteRespondWith(s, c, chunk) ==
  LET first == Head(Slots(s, c).pulls)
      view == StreamViewOf(s, chunk)
      isClosed == Slots(s, Slots(s, c).stream).state = "closed"
      buffer == StreamTransfer(s, view.buffer)
  IN CASE isClosed # (view.length = 0) -> ThrowTypeError(s)
       [] \/ first.offset + first.filled # view.offset
          \/ first.capacity # ArrayBufferByteLength(s, view.buffer)
          \/ first.filled + view.length > first.length -> ThrowError(s, "RangeError")
       [] IsAbrupt(buffer) -> buffer
       [] OTHER -> ByteAnswer(buffer.s, c, [first EXCEPT !.buffer = Val(buffer)], view.length)
ByteAnswer(s, c, first, count) ==
  LET stream == Slots(s, c).stream
      d == [first EXCEPT !.filled = @ + count]
      s1 == ByteInvalidate(SetSlots(s, c, [pulls |-> <<d>> \o Tail(Slots(s, c).pulls)]), c)
      s2 == IF d.reader = "none" THEN ByteShift(s1, c) ELSE s1
      pulls == Slots(s2, c).pulls
      n == IF ReadableHasReader(s2, stream, "ReadableStreamBYOBReader") THEN ReadableRequests(s2, stream) ELSE 0
      closed == ByteCommitEach(SetSlots(s2, c, [pulls |-> SubSeq(pulls, n + 1, Len(pulls))]), stream, SubSeq(pulls, 1, n))
      detached == ByteFillEach(BytePutDetached(s1, c, d), c, <<>>)
      extra == d.filled % d.size
      s3 == ByteShift(s1, c)
      s4 == IF extra = 0 THEN s3 ELSE BytePutCopy(s3, c, d.buffer, d.offset + d.filled - extra, extra)
      filled == ByteFillEach(s4, c, <<>>)
      s5 == CASE Slots(s, stream).state = "closed" -> closed
              [] d.reader = "none" -> ByteCommitEach(detached.s, stream, detached.filled)
              [] d.filled < d.minimum -> s1
              [] OTHER -> ByteCommitEach(filled.s, stream, <<[d EXCEPT !.filled = @ - extra]>> \o filled.filled)
  IN Ok(ControllerCallPull(s5, c), Undefined)

ReadableStreamBYOBReader_read(s, this, a) ==
  LET view == StreamViewOf(s, a[1])
      count == IF a[2] = Absent THEN IntV(1) ELSE a[2]["min"]
      units == view.length \div view.size
      promise == StreamNewPromise(s)
      e == ThrowError(s, "RangeError")
  IN StreamAsResult(CASE view.length = 0 \/ ArrayBufferByteLength(s, view.buffer) = 0 \/ count.value = PosZero -> StreamRejectType(s)
                      [] NumLess(NumFromInt(units), count.value) -> StreamRejected(e.s, e.c.value)
                      [] Slots(s, this).stream = Undefined -> StreamRejectType(s)
                      [] OTHER -> [s |-> ByteReaderRead(promise.s, this, a[1], NumToSmallInt(count.value), [kind |-> "read", promise |-> promise.v]), v |-> promise.v])
ReadableByteStreamController_get_byobRequest(s, this) == LET request == ByteGetRequest(s, this) IN Ok(request.s, request.v)
ReadableByteStreamController_get_desiredSize(s, this) == Ok(s, ControllerDesiredSize(s, this))
ReadableByteStreamController_close(s, this, a) == IF ControllerCanEnqueue(s, this) THEN ByteClose(s, this) ELSE ThrowTypeError(s)
ReadableByteStreamController_enqueue(s, this, a) ==
  LET view == StreamViewOf(s, a[1]) IN
  IF view.length = 0 \/ ArrayBufferByteLength(s, view.buffer) = 0 \/ ~ControllerCanEnqueue(s, this) THEN ThrowTypeError(s) ELSE ByteEnqueue(s, this, a[1])
ReadableByteStreamController_error(s, this, a) == ReadableStreamDefaultController_error(s, this, a)
ReadableStreamBYOBRequest_get_view(s, this) == Ok(s, Slots(s, this).view)
ReadableStreamBYOBRequest_respond(s, this, a) ==
  LET slots == Slots(s, this)
      count == IF NumLess(a[1].value, NumFromInt(1073741824)) THEN NumToSmallInt(a[1].value) ELSE 1073741824
  IN IF slots.controller = Undefined THEN ThrowTypeError(s) ELSE IF IsDetachedBuffer(s, O(s, slots.view).slots.buffer) THEN ThrowTypeError(s) ELSE ByteRespond(s, slots.controller, count)
ReadableStreamBYOBRequest_respondWithNewView(s, this, a) ==
  IF Slots(s, this).controller = Undefined THEN ThrowTypeError(s) ELSE IF IsDetachedBuffer(s, O(s, a[1]).slots.buffer) THEN ThrowTypeError(s)
  ELSE ByteRespondWith(s, Slots(s, this).controller, a[1])
