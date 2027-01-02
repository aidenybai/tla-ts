\* What takes the frames of a track (MediaStreamTrack Insertable Media Processing using Streams, MediaStream Image Capture). A track's sinks are its processors and the
\* requests of image captures that wait for a frame. A processor's slots are track, limit, queue (of slots for frames), reads, dropped, total, isClosed and readable.
FeedIn(s, object, Op(_)) == LET id == WebHomeOf(s, object) IN IF WebPageAt(s, id).isClosed THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> Op(t)]).s
FeedJoin(s, track, sink) == SetSlots(s, track, [sinks |-> Append(O(s, track).slots.sinks, sink)])
FeedPart(s, track, sink) == SetSlots(s, track, [sinks |-> SelectSeq(O(s, track).slots.sinks, LAMBDA one : one # sink)])
\* Tells the sinks of a track that it ended, and the generator whose last track it was.
FeedEnd(s, track) ==
  LET from == O(s, O(s, track).slots.source).slots
      End(t, sink) == FeedIn(t, sink, LAMBDA u : IF WebIs(u, sink, "ImageCapture") THEN FeedMissed(u, sink) ELSE IF WebIs(u, sink, "MediaRecorder") THEN MuxEnded(u, sink) ELSE FeedClose(u, sink))
      s1 == WebFold(End, SetSlots(s, track, [sinks |-> <<>>]), O(s, track).slots.sinks)
  IN IF from.kind = "generator" /\ from.isStopped THEN FeedIn(s1, from.owner, LAMBDA u : FeedStop(u, from.owner)) ELSE s1
\* Gives a frame, as its slots, to the sinks of a track.
FeedGive(s, track, frame) ==
  LET Give(t, sink) == FeedIn(t, sink, LAMBDA u : IF WebIs(u, sink, "ImageCapture") THEN FeedCaught(u, sink) ELSE IF WebIs(u, sink, "MediaRecorder") THEN MuxFilm(u, sink, MuxLane(u, sink, track), frame) ELSE FeedTake(u, sink, frame)) IN WebFold(Give, s, O(s, track).slots.sinks)
FeedMicros(s) == Num(MathRound(NumMul(WebClockNumber(s), NumFromInt(1000))))
\* The frame that a track shows now, in the size of its settings.
FeedPicture(s, track) ==
  LET slots == O(s, track).slots
      image == O(s, slots.source).slots.image
      isSized == "width" \in DOMAIN slots.settings
  IN CapturePictured(s, [track |-> track, width |-> IF isSized THEN slots.settings["width"].value.i ELSE image.width, height |-> IF isSized THEN slots.settings["height"].value.i ELSE image.height])
FeedShot(s, track) == LET picture == FeedPicture(s, track) IN FrameOf(picture, <<NumFromInt(picture.width), NumFromInt(picture.height)>>, FeedMicros(s), Null)
\* Gives the last frame of a source to the sinks of its tracks.
FeedPlain(s, source) == WebFold(LAMBDA t, track : IF CaptureFlows(O(t, track).slots) /\ O(t, track).slots.sinks # <<>> THEN FeedGive(t, track, FeedShot(t, track)) ELSE t, s, O(s, source).slots.tracks)

FeedTask(s, this, step, delay) == WebAddTimer(s, NumFromInt(delay), [kind |-> "capture", step |-> step, feed |-> this]).s
FeedTake(s, this, frame) ==
  LET slots == Slots(s, this)
      isFull == Len(slots.queue) >= slots.limit
      s1 == SetSlots(s, this, [queue |-> Append(IF isFull THEN Tail(slots.queue) ELSE slots.queue, frame), dropped |-> slots.dropped + (IF isFull THEN 1 ELSE 0), total |-> slots.total + 1])
  IN IF slots.isClosed THEN s ELSE FeedTask(s1, this, "read", 0)
FeedRead(s, this) ==
  LET slots == Slots(s, this)
      made == WebAlloc(SetSlots(s, this, [queue |-> Tail(slots.queue), reads |-> slots.reads - 1]), IF slots.isSound THEN "AudioData" ELSE "VideoFrame", Head(slots.queue))
  IN IF slots.queue = <<>> \/ slots.reads = 0 THEN s ELSE FeedRead(DefaultEnqueue(made.s, Slots(made.s, slots.readable).controller, made.v).s, this)
FeedClose(s, this) ==
  LET slots == Slots(s, this)
      s1 == FeedPart(SetSlots(s, this, [isClosed |-> TRUE, queue |-> <<>>, track |-> Null]), slots.track, this)
  IN IF slots.isClosed THEN s ELSE IF slots.readable = Absent THEN s1 ELSE DefaultClose(s1, Slots(s1, slots.readable).controller)
\* A device or an element gives frames of its own, in time.
FeedTick(s, this) ==
  LET slots == Slots(s, this)
      own == O(s, slots.track).slots
      from == O(s, own.source).slots
      size == 480 * own.settings["channelCount"].value.i
      sound == [block |-> ZeroBlock(4 * size), at |-> 0, format |-> N("f32-planar"), rate |-> NumFromInt(48000), frames |-> 480, channels |-> own.settings["channelCount"].value.i, timestamp |-> FeedMicros(s), detached |-> FALSE]
      rate == IF slots.isSound THEN NumFromInt(100) ELSE own.settings["frameRate"].value
      delay == NumToInt(MathMax2(OneNum, MathRound(NumDivide(NumFromInt(1000), rate))))
  IN IF slots.isClosed THEN s ELSE IF slots.isSound /\ from.kind # "microphone" THEN WebStopWhere("a track processor for the sound of a page")
     ELSE FeedTask(IF ~CaptureFlows(own) THEN s ELSE IF slots.isSound THEN FeedTake(s, this, sound) ELSE IF from.image = Absent THEN s ELSE FeedTake(s, this, FeedShot(s, slots.track)), this, "tick", delay)
MediaStreamTrackHandle_new(s, this, a) == Ok(SetSlots(s, this, [track |-> a[1], detached |-> FALSE]), this)
MediaStreamTrackProcessor_new(s, this, a) ==
  LET given == a[1]["track"]
      track == IF WebIs(s, given, "MediaStreamTrackHandle") THEN Slots(s, given).track ELSE given
      own == O(s, track).slots
      limit == IF "maxBufferSize" \in DOMAIN a[1] THEN IntegerMax(1, NumToInt(a[1]["maxBufferSize"].value)) ELSE 1
      s1 == SetSlots(s, this, [track |-> track, limit |-> limit, queue |-> <<>>, reads |-> 0, dropped |-> 0, total |-> 0, isClosed |-> ~own.isLive, readable |-> Absent, isSound |-> own.kind = "audio"])
      isTimed == O(s, own.source).slots.kind \notin {"canvas", "generator"}
  IN IF track = Null THEN ThrowTypeError(s) ELSE IF own.isDetached THEN ThrowTypeError(s) ELSE IF ~own.isLive THEN Ok(s1, this)
     ELSE Ok(IF isTimed THEN FeedTask(FeedJoin(s1, track, this), this, "tick", 0) ELSE FeedJoin(s1, track, this), this)
MediaStreamTrackProcessor_get_readable(s, this) ==
  LET slots == Slots(s, this)
      Run(op) == [kind |-> "feed", feed |-> this, op |-> op]
      stream == ReadableCreate(s, StreamNone, Run("pull"), Run("cancel"), PosZero, Absent)
      s1 == SetSlots(stream.s, this, [readable |-> stream.v])
  IN IF slots.readable # Absent THEN Ok(s, slots.readable) ELSE Ok(IF slots.isClosed THEN DefaultClose(s1, Slots(s1, stream.v).controller) ELSE s1, stream.v)
MediaStreamTrackProcessor_get_discardedFrames(s, this) == Ok(s, IntV(Slots(s, this).dropped))
MediaStreamTrackProcessor_get_totalFrames(s, this) == Ok(s, IntV(Slots(s, this).total))
\* The algorithms of a processor's stream and of a generator's.
FeedRun(s, algorithm, args) ==
  LET this == algorithm.feed IN
  CASE algorithm.op = "pull" -> StreamResolved(FeedTask(SetSlots(s, this, [reads |-> Slots(s, this).reads + 1]), this, "read", 0), Undefined)
    [] algorithm.op = "cancel" -> StreamResolved(IF Slots(s, this).isClosed THEN s ELSE FeedPart(SetSlots(s, this, [isClosed |-> TRUE, queue |-> <<>>, track |-> Null]), Slots(s, this).track, this), Undefined)
    [] algorithm.op = "write" -> FeedWrite(s, this, args[1])
    [] OTHER -> StreamResolved(WebFold(CaptureEnd, s, O(s, Slots(s, this).source).slots.tracks), Undefined)

\* A generator's slots are source, track, isMuted, isDue (whether its tracks will be told) and writable.
FeedModes(width, height) == <<<<width, height, NumFromInt(30)>>>>
FeedCapabilities ==
  LET Upto(least, limit) == [max |-> Num(limit), min |-> Num(least)]
      most == NumFromInt(16384)
  IN [width |-> Upto(OneNum, most), height |-> Upto(OneNum, most), frameRate |-> Upto(PosZero, NumFromInt(60)), aspectRatio |-> Upto(CaptureRatio(NumDivide(OneNum, most)), most), resizeMode |-> <<SV("none"), SV("crop-and-scale")>>]
VideoTrackGenerator_new(s, this, a) ==
  LET source == CaptureSource(s, [kind |-> "generator", type |-> "video", owner |-> this])
      track == CaptureTrack(source.s, source.v)
  IN Ok(SetSlots(track.s, this, [source |-> source.v, track |-> track.v, isMuted |-> FALSE, isDue |-> FALSE, writable |-> Absent]), this)
WebSlots_VideoTrackGenerator == {"track"}
VideoTrackGenerator_get_writable(s, this) ==
  LET slots == Slots(s, this)
      Run(op) == [kind |-> "feed", feed |-> this, op |-> op]
      stream == WritableCreate(s, StreamNone, Run("write"), Run("close"), Run("close"), OneNum, Absent)
      s1 == SetSlots(stream.s, this, [writable |-> stream.v])
  IN IF slots.writable # Absent THEN Ok(s, slots.writable) ELSE Ok(IF O(s, slots.source).slots.isStopped THEN FeedStop(s1, this) ELSE s1, stream.v)
FeedStop(s, this) ==
  LET stream == Slots(s, this).writable
      closed == WritableClose(s, stream)
  IN IF stream = Absent THEN s ELSE IF WritableIsClosing(s, stream) \/ Slots(s, stream).state # "writable" THEN s ELSE StreamHandled(closed.s, closed.v)
FeedWrite(s, this, chunk) ==
  LET slots == Slots(s, this)
      isFrame == IF IsObject(chunk) THEN WebIs(s, chunk, "VideoFrame") ELSE FALSE
      frame == FramePlain(Slots(s, chunk))
      width == NumToInt(frame.shown[1])
      height == NumToInt(frame.shown[2])
      from == O(s, slots.source).slots
      s1 == SetSlots(s, slots.source, [image |-> FrameImage(Slots(s, chunk)), count |-> from.count + 1, modes |-> FeedModes(width, height)])
      isSame == from.modes = FeedModes(width, height)
      Give(t, track) ==
        LET own == O(t, track).slots
            isWhole == own.settings["width"] = IntV(width) /\ own.settings["height"] = IntV(height)
        IN IF ~own.isEnabled \/ own.sinks = <<>> THEN t ELSE FeedGive(t, track, IF isWhole THEN frame ELSE [FeedShot(t, track) EXCEPT !.timestamp = frame.timestamp, !.duration = frame.duration])
      s2 == IF isSame THEN s1 ELSE CaptureFitted(s1, slots.source)
      s3 == CaptureTask(WebFold(Give, s2, from.tracks), [step |-> "frame", source |-> slots.source])
  IN IF ~isFrame THEN StreamRejectType(s) ELSE IF Slots(s, chunk).detached THEN StreamRejectType(s) ELSE StreamResolved(FrameClose(IF slots.isMuted THEN s ELSE s3, chunk), Undefined)
VideoTrackGenerator_get_muted(s, this) == Ok(s, Bool(Slots(s, this).isMuted))
VideoTrackGenerator_set_muted(s, this, v) ==
  LET slots == Slots(s, this)
      s1 == SetSlots(s, this, [isMuted |-> v = True, isDue |-> TRUE])
  IN IF slots.isMuted = (v = True) THEN Ok(s, Undefined) ELSE Ok(IF slots.isDue THEN s1 ELSE CaptureTask(s1, [step |-> "settle", generator |-> this]), Undefined)
FeedSettled(s, this) == LET slots == Slots(s, this) IN CaptureMuteAll(SetSlots(s, this, [isDue |-> FALSE]), slots.source, slots.isMuted)

\* Image captures. A request is a cell of the interface with slots promise, track, isPhoto and photo (its settings).
ImageCapture_new(s, this, a) == IF O(s, a[1]).slots.kind # "video" THEN WebThrow(s, "NotSupportedError") ELSE Ok(SetSlots(s, this, [track |-> a[1]]), this)
WebSlots_ImageCapture == {"track"}
FeedAsk(s, this, step, fields) ==
  LET track == Slots(s, this).track
      promise == StreamNewPromise(s)
  IN WebPromise(IF ~O(s, track).slots.isLive THEN WebThrow(s, "InvalidStateError") ELSE Ok(CaptureTask(promise.s, [step |-> step, promise |-> promise.v, track |-> track] @@ fields), promise.v))
ImageCapture_grabFrame(s, this, a) == FeedAsk(s, this, "grab", [isPhoto |-> FALSE, photo |-> <<>>])
ImageCapture_takePhoto(s, this, a) == FeedAsk(s, this, "grab", [isPhoto |-> TRUE, photo |-> a[1]])
ImageCapture_getPhotoCapabilities(s, this, a) == FeedAsk(s, this, "photo", [isSettings |-> FALSE])
ImageCapture_getPhotoSettings(s, this, a) == FeedAsk(s, this, "photo", [isSettings |-> TRUE])
FeedRefused(s, promise, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN StreamReject(e.s, promise, e.v)
\* A frame that hasn't come yet is waited for.
FeedGrabbed(s, task) ==
  LET own == O(s, task.track).slots
      ask == WebAlloc(s, "ImageCapture", [promise |-> task.promise, track |-> task.track, isPhoto |-> task.isPhoto, photo |-> task.photo])
      isOdd == WebFieldOr(task.photo, "fillLightMode", SV("off")) = SV("flash") \/ WebFieldOr(task.photo, "redEyeReduction", False) = True
  IN IF ~own.isLive \/ isOdd THEN FeedRefused(s, task.promise, "UnknownError") ELSE IF O(s, own.source).slots.image = Absent THEN FeedJoin(ask.s, task.track, ask.v) ELSE FeedDone(s, task)
FeedCaught(s, ask) == LET slots == Slots(s, ask) IN FeedDone(FeedPart(s, slots.track, ask), slots)
FeedMissed(s, ask) == FeedRefused(s, Slots(s, ask).promise, "UnknownError")
\* The size of a camera's own that is closest to the one that a photo asks for.
FeedPhotoSize(s, track, photo) ==
  LET modes == O(s, O(s, track).slots.source).slots.modes
      Far(mode) == NumAdd(IF "imageWidth" \in DOMAIN photo THEN NumAbs(NumSubtract(photo["imageWidth"].value, NumFromInt(mode[1]))) ELSE PosZero, IF "imageHeight" \in DOMAIN photo THEN NumAbs(NumSubtract(photo["imageHeight"].value, NumFromInt(mode[2]))) ELSE PosZero)
      Better(best, mode) == IF best = <<>> THEN mode ELSE IF NumLess(Far(mode), Far(best)) \/ (NumEqual(Far(mode), Far(best)) /\ mode[1] > best[1]) THEN mode ELSE best
  IN WebFold(Better, <<>>, modes)
FeedDone(s, ask) ==
  LET size == FeedPhotoSize(s, ask.track, ask.photo)
      picture == IF ask.isPhoto THEN CapturePictured(s, [track |-> ask.track, width |-> size[1], height |-> size[2]]) ELSE FeedPicture(s, ask.track)
      blob == BlobMake(s, CanvasFile(picture), N("image/png"))
      bitmap == CanvasNewBitmap(s, picture, TRUE)
  IN IF ask.isPhoto THEN StreamResolve(blob.s, ask.promise, blob.v) ELSE StreamResolve(bitmap.s, ask.promise, bitmap.v)
\* The host's camera has no flash.
FeedTold(s, task) ==
  LET modes == O(s, O(s, task.track).slots.source).slots.modes
      best == FeedPhotoSize(s, task.track, <<>>)
      Side(k) == LET sizes == {modes[i][k] : i \in DOMAIN modes}
                     least == CHOOSE n \in sizes : \A m \in sizes : n <= m
                 IN [max |-> IntV(best[k]), min |-> IntV(least), step |-> IntV(IntegerMax(1, best[k] - least))]
      sides == IF modes = <<>> THEN <<>> ELSE [imageWidth |-> Side(1), imageHeight |-> Side(2)]
      whole == IF modes = <<>> THEN <<>> ELSE [imageWidth |-> IntV(best[1]), imageHeight |-> IntV(best[2])]
      made == IF task.isSettings THEN WebOfDictionary(s, "PhotoSettings", [redEyeReduction |-> False] @@ whole) ELSE WebOfDictionary(s, "PhotoCapabilities", [redEyeReduction |-> SV("never"), fillLightMode |-> <<>>] @@ sides)
  IN IF ~O(s, task.track).slots.isLive THEN FeedRefused(s, task.promise, "OperationError") ELSE StreamResolve(made.s, task.promise, made.v)
