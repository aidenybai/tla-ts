\* Image decoders (WebCodecs, "Image Decoding"), with slots type, bytes, isComplete, completed, tracks, waiting, pending, isBlocked, isSet, isClosed and seen. Every
\* image that the host decodes has one track. What is seen of a file is [frames, count, loops, isAnimated], whose frames are the ones that have all their octets.
StillKind(units) ==
  LET mime == MimeParse(units)
      name == MimeEssence(mime)
  IN IF mime = Absent THEN Absent ELSE CASE name \in {N("image/png"), N("image/apng")} -> "png" [] name = N("image/gif") -> "gif" [] name \in {N("image/jpeg"), N("image/jpg")} -> "jpeg" [] name \in {N("image/bmp"), N("image/x-ms-bmp")} -> "bmp" [] name = N("image/webp") -> "webp" [] OTHER -> "none"
StillIsImage(units) == LET mime == MimeParse(units) IN IF mime = Absent THEN FALSE ELSE mime.type = N("image")
StillTime(count, rate) == NumDiv(NumMul(NumFromInt(count), NumFromInt(1000000)), NumFromInt(IF rate = 0 THEN 100 ELSE rate))
\* The octet after a list of blocks of a GIF, or 0 where it doesn't end.
StillGifEnd(bytes, at) == IF at > Len(bytes) THEN 0 ELSE IF bytes[at] = 0 THEN at + 1 ELSE StillGifEnd(bytes, at + bytes[at] + 1)
\* Reads the frames of a GIF, which are [from, left, top, width, height, dispose, delay]. The blocks before an image belong to it.
StillGif(bytes, at, acc) ==
  LET kind == bytes[at]
      isImage == kind = 44
      start == IF isImage THEN IF at + 9 > Len(bytes) THEN Len(bytes) ELSE at + 11 + GifTable(bytes[at + 9]) ELSE at + 2
      end == StillGifEnd(bytes, start)
      label == bytes[at + 1]
      isLoop == end > at + 18 /\ (IF end > at + 18 THEN SubSeq(bytes, at + 3, at + 13) = N("NETSCAPE2.0") /\ bytes[at + 14] = 3 ELSE FALSE)
      control == [acc EXCEPT !.dispose = (bytes[at + 3] \div 4) % 8, !.delay = StillTime(ImageLittle(bytes, at + 4, 2), 100)]
      frame == [from |-> acc.from, left |-> ImageLittle(bytes, at + 1, 2), top |-> ImageLittle(bytes, at + 3, 2), width |-> ImageLittle(bytes, at + 5, 2), height |-> ImageLittle(bytes, at + 7, 2), dispose |-> acc.dispose, delay |-> acc.delay]
  IN IF at > Len(bytes) THEN acc ELSE IF ~isImage /\ kind # 33 THEN acc ELSE IF end = 0 THEN acc
     ELSE IF isImage THEN StillGif(bytes, end, [acc EXCEPT !.frames = Append(@, frame), !.from = end, !.dispose = 0, !.delay = PosZero])
     ELSE StillGif(bytes, end, IF label = 249 /\ end > at + 7 THEN control ELSE IF label = 255 /\ isLoop THEN [acc EXCEPT !.loops = ImageLittle(bytes, at + 16, 2)] ELSE acc)
\* Reads the frames of a PNG (§11.3.6.1), which have the parts data and isOver too. The last one is open until another chunk follows its data.
StillPng(chunks, i, acc) ==
  LET chunk == chunks[i]
      data == chunk.data
      Whole(at) == ImageBig(data, at + 1, 3)
      Pair(at) == ImageBig(data, at, 2)
      control == [left |-> Whole(13), top |-> Whole(17), width |-> Whole(5), height |-> Whole(9), dispose |-> data[25] + 1, delay |-> StillTime(Pair(21), Pair(23)), isOver |-> data[26] = 1, data |-> <<>>]
      isData == chunk.name = N("IDAT") \/ chunk.name = N("fdAT")
      part == IF chunk.name = N("IDAT") THEN data ELSE WebFrom(data, 5)
      last == Len(acc.frames)
      closed == IF last = 0 THEN acc ELSE IF acc.frames[last].data = <<>> THEN acc ELSE [acc EXCEPT !.ready = last]
  IN IF i > Len(chunks) THEN acc ELSE IF chunk.name = N("fcTL") /\ acc.isAnimated /\ Len(data) = 26 THEN StillPng(chunks, i + 1, [closed EXCEPT !.frames = Append(@, control)])
     ELSE IF isData THEN StillPng(chunks, i + 1, IF last = 0 THEN acc ELSE [acc EXCEPT !.frames[last].data = @ \o part]) ELSE StillPng(chunks, i + 1, closed)
StillScan(kind, bytes, isComplete) ==
  LET gif == StillGif(bytes, 14 + GifTable(bytes[11]), [frames |-> <<>>, from |-> 14 + GifTable(bytes[11]), dispose |-> 0, delay |-> PosZero, loops |-> -1])
      chunks == PngChunks(bytes, 9, <<>>)
      Named(name) == SelectSeq(chunks, LAMBDA chunk : chunk.name = name)
      start == WebFold(LAMBDA got, i : IF got = 0 /\ chunks[i].name = N("IDAT") THEN i ELSE got, 0, [i \in DOMAIN chunks |-> i])
      marks == SelectSeq(IF start = 0 THEN chunks ELSE SubSeq(chunks, 1, start), LAMBDA chunk : chunk.name = N("acTL") /\ Len(chunk.data) = 8)
      isMoving == marks # <<>>
      head == chunks[1].data
      plain == [left |-> 0, top |-> 0, width |-> ImageBig(head, 2, 3), height |-> ImageBig(head, 6, 3), dispose |-> 0, delay |-> Absent, isOver |-> FALSE, data |-> <<>>]
      png == StillPng(chunks, 1, [frames |-> IF isMoving THEN <<>> ELSE <<plain>>, ready |-> 0, isAnimated |-> isMoving])
      plays == ImageBig(marks[1].data, 6, 3)
      Still(isWhole) == [frames |-> IF isWhole \/ isComplete THEN <<[delay |-> Absent]>> ELSE <<>>, count |-> 1, loops |-> PosZero, isAnimated |-> FALSE]
      size == Len(bytes)
      webp == IF WebpIsFile(bytes) THEN WebpFile(bytes) ELSE Absent
  IN CASE kind = "gif" -> IF size < 14 THEN Absent ELSE IF ~FetchStarts(bytes, N("GIF8")) THEN Absent ELSE IF gif.frames = <<>> THEN Absent
                          ELSE [frames |-> gif.frames, count |-> Len(gif.frames), loops |-> IF gif.loops = 0 THEN PosInf ELSE NumFromInt(IntegerMax(0, gif.loops)), isAnimated |-> Len(gif.frames) > 1 \/ gif.loops >= 0]
       [] kind = "png" -> IF ~FetchStarts(bytes, <<137, 80, 78, 71>>) \/ chunks = <<>> THEN Absent ELSE IF chunks[1].name # N("IHDR") \/ Len(head) # 13 \/ (start = 0 /\ ~isComplete) THEN Absent
                          ELSE [frames |-> SubSeq(png.frames, 1, png.ready), count |-> IF isMoving THEN ImageBig(marks[1].data, 2, 3) ELSE 1, loops |-> IF ~isMoving THEN PosZero ELSE IF plays = 0 THEN PosInf ELSE NumFromInt(plays - 1), isAnimated |-> isMoving]
       [] kind = "jpeg" -> IF ~FetchStarts(bytes, <<255, 216, 255>>) THEN Absent ELSE Still(SubSeq(bytes, size - 1, size) = <<255, 217>>)
       [] kind = "webp" -> IF webp = Absent THEN Absent ELSE IF ~webp.isAnimated THEN Still(webp.frames # <<>>) ELSE IF webp.frames = <<>> THEN Absent
                           ELSE [frames |-> webp.frames, count |-> Len(webp.frames), loops |-> IF webp.loops = 0 THEN PosInf ELSE NumFromInt(webp.loops - 1), isAnimated |-> TRUE]
       [] OTHER -> IF size < 30 THEN Absent ELSE IF ~FetchStarts(bytes, N("BM")) THEN Absent ELSE Still(size >= ImageLittle(bytes, 3, 3))
\* An animation's screen after some frames. Each is put over what the one before it left (GIF89a §23, PNG §11.3.6.2).
StillShown(kind, bytes, frames, width, height) ==
  LET table == GifTable(bytes[11])
      chunks == PngChunks(bytes, 9, <<>>)
      head == chunks[1].data
      plain == SelectSeq(chunks, LAMBDA chunk : chunk.name \in {N("PLTE"), N("tRNS"), N("cICP"), N("iCCP"), N("sRGB"), N("gAMA"), N("cHRM")})
      Word(n) == <<n \div 16777216, (n \div 65536) % 256, (n \div 256) % 256, n % 256>>
      Png(frame) == PngPicture(<<[name |-> N("IHDR"), data |-> Word(frame.width) \o Word(frame.height) \o WebFrom(head, 9)]>> \o plain \o <<[name |-> N("IDAT"), data |-> frame.data]>>)
      none == <<0, 0, 0, 0>>
      IsIn(i, frame) == LET x == ((i - 1) % width) - frame.left y == (i - 1) \div width - frame.top IN x \in 0..(frame.width - 1) /\ y \in 0..(frame.height - 1)
      Cleared(pixels, frame) == [i \in DOMAIN pixels |-> IF IsIn(i, frame) THEN none ELSE pixels[i]] \o <<>>
      Step(got, frame) ==
        LET picture == CASE kind = "png" -> Png(frame) [] kind = "webp" -> WebpPicture(bytes, frame.part, frame.width, frame.height) [] OTHER -> Absent
            gif == GifFrame(bytes, frame.from, SubSeq(bytes, 14, 13 + table), -1)
            under == IF kind # "gif" THEN IF frame.isOver THEN got.left ELSE Cleared(got.left, frame) ELSE got.left
            shown == PictureLaid(under, width, frame, IF kind = "gif" THEN GifPixels(gif) ELSE WebpPixels(picture))
        IN IF got = Absent THEN Absent ELSE IF kind # "gif" /\ picture = Absent THEN Absent ELSE IF kind = "png" /\ (IF kind = "png" THEN picture.k = "halves" ELSE FALSE) THEN WebStopWhere("an animated PNG with samples of 16 bits")
           ELSE [shown |-> shown, left |-> IF frame.dispose = 2 THEN Cleared(shown, frame) ELSE IF frame.dispose = 3 THEN got.left ELSE shown, space |-> IF kind = "gif" THEN N("srgb") ELSE picture.space]
      done == WebFold(Step, [shown |-> <<>>, left |-> Repeat(none, width * height), space |-> N("srgb")], frames)
  IN IF done = Absent THEN Absent ELSE [PictureOf(width, height, FoldLeftSeq(done.shown)) EXCEPT !.space = done.space]
\* The slots of a frame of the image, or Absent for damaged data. The orientation of a JPEG is left to the frame.
StillFrame(kind, bytes, seen, index) ==
  LET frames == SubSeq(seen.frames, 1, index + 1)
      head == PngChunks(bytes, 9, <<>>)[1].data
      read == IF kind = "jpeg" THEN JpegRead(bytes) ELSE Absent
      planes == IF read = Absent THEN Absent ELSE JpegPlanes(read)
      film == IF kind = "webp" THEN WebpFilm(WebpFile(bytes), bytes) ELSE Absent
      picture == CASE kind = "gif" -> StillShown(kind, bytes, frames, ImageLittle(bytes, 7, 2), ImageLittle(bytes, 9, 2)) [] kind = "jpeg" -> IF planes = Absent THEN JpegPicture(bytes) ELSE [width |-> read.width, height |-> read.height] [] kind = "bmp" -> BmpDecode(bytes)
                   [] kind = "webp" -> IF film # Absent THEN [width |-> film.memory.width, height |-> film.memory.height] ELSE IF seen.isAnimated THEN StillShown(kind, bytes, frames, WebpSides(bytes)[1], WebpSides(bytes)[2]) ELSE WebpDecode(bytes)
                   [] OTHER -> IF seen.isAnimated THEN StillShown(kind, bytes, frames, ImageBig(head, 2, 3), ImageBig(head, 6, 3)) ELSE PngDecode(bytes)
      isPlain == planes = Absent /\ film = Absent
      places == VpPlanes(FrameUp(film.memory.width, 16), FrameUp(film.memory.height, 16))
      turn == IF kind = "jpeg" THEN JpegTurn(bytes, 3) ELSE 1
      angle == CASE turn \in {3, 4} -> 180 [] turn \in {5, 6} -> 90 [] turn \in {7, 8} -> 270 [] OTHER -> 0
      delay == frames[index + 1].delay
      time == WebFold(LAMBDA got, i : IF frames[i].delay = Absent THEN got ELSE NumAdd(got, frames[i].delay), PosZero, [i \in 1..index |-> i])
      sizes == [i \in 1..3 |-> Len(planes.planes[i])] \o <<>>
      filmed == [k |-> "planes", block |-> film.frame, planes |-> [i \in 1..3 |-> [offset |-> places[i][1], stride |-> places[i][2]]] \o <<>>]
      stored == [k |-> "planes", block |-> BlockStore(ZeroBlock(sizes[1] + 2 * sizes[2]), 0, FoldLeftSeq(planes.planes)),
                 planes |-> <<[offset |-> 0, stride |-> read.width], [offset |-> sizes[1], stride |-> FrameUp(read.width, FramePlanes(planes.format)[2].across)], [offset |-> sizes[1] + sizes[2], stride |-> FrameUp(read.width, FramePlanes(planes.format)[2].across)]>>]
      made == FrameOf(IF isPlain THEN picture ELSE CanvasImage(picture.width, picture.height, CanvasPlain), FrameTurned(angle, <<NumFromInt(picture.width), NumFromInt(picture.height)>>), Num(MathRound(time)), IF delay = Absent THEN Null ELSE Num(MathRound(delay)))
      shown == [made EXCEPT !.turn = angle, !.isFlipped = turn \in {2, 4, 5, 7}, !.format = IF kind \in {"jpeg", "bmp"} THEN N("RGBX") ELSE @]
  \* The colors of JFIF and WebP are those of BT.601, with the whole range for JFIF, for the primaries and the transfer function of sRGB.
  IN IF picture = Absent THEN Absent ELSE IF isPlain THEN shown
     ELSE [shown EXCEPT !.resource = IF film = Absent THEN stored ELSE filmed, !.format = IF film = Absent THEN planes.format ELSE N("I420"), !.space = [primaries |-> SV("bt709"), transfer |-> SV("iec61966-2-1"), matrix |-> SV("smpte170m"), fullRange |-> Bool(film = Absent)]]

StillTask(s, this, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "still", decoder |-> this] @@ task).s
StillAbort(s, this, reason) == LET slots == Slots(s, this) IN WebFold(LAMBDA t, promise : StreamReject(t, promise, reason), SetSlots(s, this, [waiting |-> <<>>, pending |-> <<>>]), slots.pending)
StillEnd(s, this, reason) ==
  LET slots == Slots(s, this)
      list == Slots(s, slots.tracks)
      s1 == SetSlots(StillAbort(s, this, reason), this, [isClosed |-> TRUE])
      s2 == IF list.list = <<>> THEN StreamReject(s1, list.ready, reason) ELSE SetSlots(s1, slots.tracks, [list |-> <<>>, selectedIndex |-> IntV(-1)])
  IN IF slots.isComplete THEN s2 ELSE StreamReject(s2, slots.completed, reason)
StillReason(s, name) == WebException(s, name, IF name = "AbortError" THEN N("The decoder was reset.") ELSE N("The image can't be decoded."))
StillEndWith(s, this, name) == LET reason == StillReason(s, name) IN StillEnd(reason.s, this, reason.v)
\* Looks at the data that a decoder has, for its track (Establish Tracks) or for more frames (Update Tracks), and goes on with the waiting decodes.
StillLook(s, this) ==
  LET slots == Slots(s, this)
      seen == StillScan(StillKind(slots.type.value), slots.bytes, slots.isComplete)
      s1 == SetSlots(s, this, [isSet |-> TRUE, seen |-> seen])
      isMore == IF slots.isSet THEN seen.count > slots.seen.count ELSE TRUE
  IN IF slots.isClosed THEN s ELSE IF seen = Absent THEN IF slots.isComplete THEN StillTask(s, this, [step |-> "end", name |-> "InvalidStateError"]) ELSE s
     ELSE StillWork(IF isMore THEN StillTask(s1, this, [step |-> IF slots.isSet THEN "more" ELSE "tracks", seen |-> seen]) ELSE s1, this)
\* Decodes the first of the waiting frames when its data is there. A file that ends within a frame is damaged.
StillWork(s, this) ==
  LET slots == Slots(s, this)
      item == slots.waiting[1]
      index == NumToInt(item.index)
      isFar == ~NumLess(item.index, NumFromInt(slots.seen.count))
      frame == IF isFar \/ index >= Len(slots.seen.frames) THEN Absent ELSE StillFrame(StillKind(slots.type.value), slots.bytes, slots.seen, index)
      s1 == SetSlots(s, this, [waiting |-> Tail(slots.waiting)])
      isLate == IF isFar THEN TRUE ELSE index >= Len(slots.seen.frames)
  IN IF slots.isClosed \/ slots.isBlocked \/ ~slots.isSet \/ slots.waiting = <<>> THEN s ELSE IF isLate /\ ~slots.isComplete THEN s
     ELSE IF isFar THEN StillWork(StillTask(s1, this, [step |-> "far", promise |-> item.promise]), this)
     ELSE IF frame = Absent THEN StillTask(SetSlots(s, this, [waiting |-> <<>>]), this, [step |-> "end", name |-> "EncodingError"])
     ELSE StillWork(StillTask(s1, this, [step |-> "done", promise |-> item.promise, frame |-> frame]), this)
StillRunTask(s, task) ==
  LET this == task.decoder
      slots == Slots(s, this)
      seen == task.seen
      isGone == slots.isClosed \/ (task.step \in {"far", "done"} /\ (IF task.step \in {"far", "done"} THEN \A i \in DOMAIN slots.pending : slots.pending[i] # task.promise ELSE FALSE))
      s1 == SetSlots(s, this, [pending |-> SelectSeq(slots.pending, LAMBDA promise : promise # task.promise)])
      far == ThrowError(s1, "RangeError")
      image == FrameMake(s1, task.frame)
      result == WebRecord(image.s, <<<<SV("image"), image.v>>, <<SV("complete"), True>>>>)
      track == WebAlloc(s, "ImageTrack", [decoder |-> this, animated |-> Bool(seen.isAnimated), frameCount |-> IntV(seen.count), repetitionCount |-> Num(seen.loops), selected |-> True])
      list == Slots(s, slots.tracks)
  IN IF isGone THEN s
     ELSE CASE task.step = "end" -> StillEndWith(s, this, task.name)
            [] task.step = "ready" -> LET ready == SetSlots(s, this, [isBlocked |-> FALSE]) IN IF slots.isSet THEN StillWork(ready, this) ELSE StillLook(ready, this)
            [] task.step = "tracks" -> StreamResolve(SetSlots(track.s, slots.tracks, [list |-> <<track.v>>, selectedIndex |-> IntV(0)]), list.ready, Undefined)
            [] task.step = "more" -> SetSlots(s, list.list[1], [frameCount |-> IntV(seen.count)])
            [] task.step = "far" -> StreamReject(far.s, task.promise, far.c.value)
            [] task.step = "done" -> StreamResolve(result.s, task.promise, result.v)
\* The steps for a chunk, the end and an error of the stream that a decoder reads.
StillChunk(s, request, chunk) ==
  LET this == request.decoder
      isBytes == IF IsObject(chunk) THEN O(s, chunk).class = "typedArray" /\ (IF O(s, chunk).class = "typedArray" THEN O(s, chunk).slots.name = "Uint8Array" ELSE FALSE) ELSE FALSE
      s1 == SetSlots(s, this, [bytes |-> Slots(s, this).bytes \o WebSourceBytes(s, chunk)])
  IN IF Slots(s, this).isClosed THEN s ELSE IF ~isBytes THEN StillTask(s, this, [step |-> "end", name |-> "DataError"]) ELSE ReaderRead(StillLook(s1, this), request.reader, request)
StillFilled(s, this) == IF Slots(s, this).isClosed THEN s ELSE StillLook(StreamResolve(SetSlots(s, this, [isComplete |-> TRUE]), Slots(s, this).completed, Undefined), this)

ImageDecoder_new(s, this, a) ==
  LET init == a[1]
      data == init["data"]
      type == init["type"]
      isStream == Slots(s, data).iface = "ReadableStream"
      isShort == IF WebIsSource(s, data) THEN FrameSource(s, data).length = 0 ELSE Slots(s, data).isDisturbed \/ ReadableIsLocked(s, data)
      isOdd == ("desiredWidth" \in DOMAIN init) # ("desiredHeight" \in DOMAIN init)
      ready == StreamNewPromise(s)
      completed == StreamNewPromise(StreamHandled(ready.s, ready.v))
      tracks == WebAlloc(StreamHandled(completed.s, completed.v), "ImageTrackList", [ready |-> ready.v, list |-> <<>>, selectedIndex |-> IntV(-1)])
      isWhole == WebIsSource(s, data)
      s1 == SetSlots(tracks.s, this, [type |-> type, bytes |-> IF isWhole THEN WebSourceBytes(s, data) ELSE <<>>, isComplete |-> isWhole, completed |-> completed.v, tracks |-> tracks.v, waiting |-> <<>>, pending |-> <<>>, isBlocked |-> TRUE,
                                      isSet |-> FALSE, isClosed |-> FALSE, seen |-> Absent])
      s2 == IF isWhole THEN FrameDetached(StreamResolve(s1, completed.v, Undefined), init["transfer"]) ELSE FrameDetached(s1, init["transfer"])
      s3 == IF StillKind(type.value) = "none" THEN StillEndWith(s2, this, "NotSupportedError") ELSE StillTask(s2, this, [step |-> "ready"])
      reader == ReaderAcquire(s3, data, "ReadableStreamDefaultReader")
  IN IF ~StillIsImage(type.value) \/ isShort \/ isOdd THEN ThrowTypeError(s) ELSE IF FrameIsBadTransfer(s, init["transfer"]) THEN WebThrow(s, "DataCloneError") ELSE IF isWhole THEN Ok(s3, this)
     ELSE Ok(ReaderRead(reader.s, Val(reader), [kind |-> "still", decoder |-> this, reader |-> Val(reader)]), this)
WebSlots_ImageDecoder == {"type", "completed", "tracks"}
ImageDecoder_get_complete(s, this) == Ok(s, Bool(Slots(s, this).isComplete))
ImageDecoder_decode(s, this, a) ==
  LET slots == Slots(s, this)
      promise == StreamNewPromise(s)
      s1 == SetSlots(promise.s, this, [pending |-> Append(slots.pending, promise.v), waiting |-> Append(slots.waiting, [promise |-> promise.v, index |-> a[1]["frameIndex"].value])])
      list == Slots(s, slots.tracks)
  \* The standard refuses a decode before the tracks are known too, though its steps for a decode wait for them.
  IN WebPromise(IF slots.isClosed \/ (list.list # <<>> /\ list.selectedIndex = IntV(-1)) THEN WebThrow(s, "InvalidStateError") ELSE Ok(StillWork(s1, this), promise.v))
ImageDecoder_reset(s, this, a) == LET reason == StillReason(s, "AbortError") IN Ok(StillAbort(reason.s, this, reason.v), Undefined)
ImageDecoder_close(s, this, a) == Ok(StillEndWith(s, this, "AbortError"), Undefined)
ImageDecoder_isTypeSupported(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  WebPromise(IF ~StillIsImage(a[1].value) THEN ThrowTypeError(s) ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "settle", isDone |-> TRUE, promise |-> promise.v, value |-> Bool(StillKind(a[1].value) # "none")]).s, promise.v))
WebSlots_ImageTrackList == {"ready", "selectedIndex"}
ImageTrackList_count(s, this) == Len(Slots(s, this).list)
ImageTrackList_at(s, this, index) == Ok(s, Slots(s, this).list[index + 1])
ImageTrackList_get_length(s, this) == Ok(s, IntV(Len(Slots(s, this).list)))
ImageTrackList_get_selectedTrack(s, this) == LET slots == Slots(s, this) IN Ok(s, IF slots.selectedIndex = IntV(-1) THEN Null ELSE slots.list[1])
WebSlots_ImageTrack == {"animated", "frameCount", "repetitionCount", "selected"}
ImageTrack_set_selected(s, this, v) ==
  LET slots == Slots(s, this)
      tracks == Slots(s, slots.decoder).tracks
      reason == StillReason(SetSlots(SetSlots(s, this, [selected |-> v]), tracks, [selectedIndex |-> IntV(IF v = True THEN 0 ELSE -1)]), "AbortError")
  IN IF Slots(s, slots.decoder).isClosed \/ slots.selected = v THEN Ok(s, Undefined) ELSE Ok(StillAbort(reason.s, slots.decoder, reason.v), Undefined)
