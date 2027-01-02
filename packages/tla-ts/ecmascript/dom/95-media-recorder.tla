\* MediaStream Recording. A recorder writes WebM or Matroska (RFC 9559) with VP8 and samples of 32 bits. Its slots are those of its attributes and given (the type that a
\* script asked for), total and gap and many (bits per second and key frames, or Absent), run (which grows with each start and stop), lanes, began, shown (the type of its
\* blobs), isHeaded, isCut, isDue, slice and first (the time of its first blob). Times are milliseconds of the recording, which stand still while it's paused.
\* A lane of a track is [track, number, isSound, chunks, count (of samples), last, planes, resource, sides, coder, keyed, since], where a chunk is [at, isKey, bytes].
MuxSounds == {N("opus"), N("pcm"), N("vorbis"), N("mp4a"), N("flac"), N("mp3"), N("aac")}
MuxPictures == {N("vp8"), N("vp9"), N("h264"), N("avc1"), N("avc3"), N("av1"), N("av01"), N("hvc1"), N("hev1")}
\* The codecs that isTypeSupported() may tell about. A recorder finds out about others when it starts.
MuxExposed == MuxPictures \cup {N("opus"), N("pcm")}
MuxFormats == {N("webm"), N("matroska"), N("x-matroska")}
MuxCodecs(mime) ==
  LET given == MimeParameter(mime, N("codecs"))
      parts == WebSplitOn(given, 44)
  IN IF given = Absent THEN <<>> ELSE [i \in DOMAIN parts |-> WebLower(WebStripSpaces(WebSplitOn(parts[i], 46)[1]))] \o <<>>
MuxWrites(mime, codec) == codec = N("pcm") \/ (codec = N("vp8") /\ mime.type = N("video"))
MuxIsSupported(units, isDeferred) ==
  LET mime == MimeParse(units)
      codecs == MuxCodecs(mime)
      Count(names) == Len(SelectSeq(codecs, LAMBDA codec : codec \in names))
      exposed == SelectSeq(codecs, LAMBDA codec : codec \in MuxExposed)
  IN IF units = <<>> THEN TRUE ELSE IF ~MimeIsValid(units) THEN FALSE ELSE IF mime.type \notin {N("audio"), N("video")} \/ mime.subtype \notin MuxFormats THEN FALSE
     ELSE IF Count(MuxSounds) > 1 \/ Count(MuxPictures) > 1 \/ (\E i \in DOMAIN exposed : ~MuxWrites(mime, exposed[i])) THEN FALSE ELSE exposed = codecs \/ isDeferred
\* What MediaCapabilities tells of a recording with one codec.
MuxEncodes(units) == LET mime == MimeParse(units) IN MuxIsSupported(units, FALSE) /\ (IF mime = Absent THEN FALSE ELSE \A i \in DOMAIN MuxCodecs(mime) : MuxWrites(mime, MuxCodecs(mime)[i]))
\* The type of a recording of some kinds of tracks, or Absent for tracks that the given type can't hold.
MuxTypeOf(given, hasSound, hasPicture) ==
  LET mime == MimeParse(given)
      codecs == MuxCodecs(mime)
      wanted == (IF hasPicture THEN <<N("vp8")>> ELSE <<>>) \o (IF hasSound THEN <<N("pcm")>> ELSE <<>>)
      Whole(own) == MimeWrite([own EXCEPT !.parameters = Append(@, [name |-> N("codecs"), value |-> JoinUnits(wanted, <<44>>)])])
  IN IF given = <<>> THEN Whole([type |-> IF hasPicture THEN N("video") ELSE N("audio"), subtype |-> N("webm"), parameters |-> <<>>])
     ELSE IF hasPicture /\ mime.type = N("audio") THEN Absent ELSE IF codecs = <<>> THEN Whole(mime)
     ELSE IF \E i \in DOMAIN wanted : wanted[i] \notin Range(codecs) THEN Absent ELSE given

\* The file. A number of an element has four octets, and so has the size of an element.
MuxNumber(n) == <<n \div 16777216, (n \div 65536) % 256, (n \div 256) % 256, n % 256>>
MuxElement(id, bytes) == LET size == MuxNumber(Len(bytes)) IN id \o <<16 + size[1], size[2], size[3], size[4]>> \o bytes
MuxTrack(s, lane) ==
  LET own == O(s, lane.track).slots
      image == O(s, own.source).slots.image
      sides == IF lane.sides # Absent THEN lane.sides ELSE IF "width" \in DOMAIN own.settings THEN <<own.settings["width"].value.i, own.settings["height"].value.i>> ELSE IF image = Absent THEN <<1, 1>> ELSE <<image.width, image.height>>
      sound == MuxElement(<<181>>, Reverse(FloatBytes(MuxRate(s, lane.track), FloatFormat("float64")))) \o MuxElement(<<159>>, <<MuxWidth(s, lane.track)>>) \o MuxElement(<<98, 100>>, <<32>>)
      picture == MuxElement(<<176>>, MuxNumber(sides[1])) \o MuxElement(<<186>>, MuxNumber(sides[2]))
  IN MuxElement(<<174>>, MuxElement(<<215>>, <<lane.number>>) \o MuxElement(<<115, 197>>, <<lane.number>>) \o MuxElement(<<131>>, <<IF lane.isSound THEN 2 ELSE 1>>) \o MuxElement(<<156>>, <<0>>)
       \o MuxElement(<<34, 181, 156>>, N("und")) \o MuxElement(<<134>>, IF lane.isSound THEN N("A_PCM/FLOAT/IEEE") ELSE N("V_VP8")) \o (IF lane.isSound THEN MuxElement(<<225>>, sound) ELSE MuxElement(<<224>>, picture)))
MuxHead(s, slots) ==
  LET name == IF MimeParse(slots.shown).subtype = N("webm") THEN N("webm") ELSE N("matroska")
      kinds == MuxElement(<<66, 134>>, <<1>>) \o MuxElement(<<66, 247>>, <<1>>) \o MuxElement(<<66, 242>>, <<4>>) \o MuxElement(<<66, 243>>, <<8>>) \o MuxElement(<<66, 130>>, name) \o MuxElement(<<66, 135>>, <<4>>) \o MuxElement(<<66, 133>>, <<2>>)
      info == MuxElement(<<42, 215, 177>>, MuxNumber(1000000)) \o MuxElement(<<77, 128>>, N("tla-ts")) \o MuxElement(<<87, 65>>, N("tla-ts"))
      tracks == FoldLeftSeq([i \in DOMAIN slots.lanes |-> MuxTrack(s, slots.lanes[i])] \o <<>>)
  \* The size of the segment isn't known while it's recorded.
  IN MuxElement(<<26, 69, 223, 163>>, kinds) \o <<24, 83, 128, 103, 1, 255, 255, 255, 255, 255, 255, 255>> \o MuxElement(<<21, 73, 169, 102>>, info) \o MuxElement(<<22, 84, 174, 107>>, tracks)
\* The chunks of all lanes in the order of their times.
MuxMerged(lists, acc) ==
  LET live == SelectSeq(lists, LAMBDA list : list # <<>>)
      first == WebFold(LAMBDA best, i : IF live[i][1].at < live[best][1].at THEN i ELSE best, 1, [i \in DOMAIN live |-> i])
  IN IF live = <<>> \/ Len(acc) < 0 THEN acc ELSE MuxMerged([live EXCEPT ![first] = Tail(@)], Append(acc, live[first][1]))
\* A cluster holds what comes within the 30 seconds after its first chunk.
MuxClusters(chunks, acc) ==
  LET start == chunks[1].at
      end == WebFold(LAMBDA got, i : IF got = i - 1 /\ chunks[i].at - start <= 30000 THEN i ELSE got, 0, [i \in DOMAIN chunks |-> i])
      Block(chunk) == MuxElement(<<163>>, <<128 + chunk.number, (chunk.at - start) \div 256, (chunk.at - start) % 256, IF chunk.isKey THEN 128 ELSE 0>> \o chunk.bytes)
      cluster == MuxElement(<<31, 67, 182, 117>>, MuxElement(<<231>>, MuxNumber(start)) \o FoldLeftSeq([i \in 1..end |-> Block(chunks[i])] \o <<>>))
  IN IF chunks = <<>> THEN acc ELSE MuxClusters(WebFrom(chunks, end + 1), acc \o cluster)

\* The time of a recording, which goes on while it gathers.
MuxTime(s, this) == LET slots == Slots(s, this) IN IF slots.state = SV("paused") THEN slots.began ELSE WebState(s).time - slots.began
MuxGathers(slots) == slots.state = SV("recording") /\ ~slots.isCut
MuxLane(s, this, track) == LET lanes == Slots(s, this).lanes IN CHOOSE i \in DOMAIN lanes : lanes[i].track = track
MuxPut(s, this, i, fields) == LET lanes == Slots(s, this).lanes IN SetSlots(s, this, [lanes |-> [lanes EXCEPT ![i] = fields @@ @]])
MuxTask(s, this, op, delay, fields) == WebAddTimer(s, delay, fields @@ [kind |-> "capture", step |-> "mux", op |-> op, recorder |-> this, run |-> Slots(s, this).run]).s

\* The event start comes once the host has opened its coder, 50 milliseconds after start(), or before the next thing that a recorder tells of.
MuxHasten(s, this) == IF Slots(s, this).isDue THEN MuxTask(SetSlots(s, this, [isDue |-> FALSE]), this, "begin", PosZero, [lane |-> 0]) ELSE s

\* Pictures. A frame of the same picture as the last one is only coded again.
MuxFilm(s, this, i, frame) ==
  LET slots == Slots(s, this)
      lane == slots.lanes[i]
      width == frame.box[3]
      height == frame.box[4]
      now == MuxTime(s, this)
      isSame == lane.resource = frame.resource /\ lane.sides = <<width, height>>
      planes == IF isSame THEN lane.planes ELSE VpFitted(CoderPicture(frame).planes, width, height)
      isLate == CASE slots.gap # Absent -> ~NumLess(NumFromInt(now - lane.keyed), slots.gap) [] slots.many # Absent -> ~NumLess(NumFromInt(lane.since), slots.many) [] OTHER -> lane.since >= 100
      isKey == lane.last = Absent \/ lane.sides # <<width, height>> \/ isLate
      coded == VpEncode(IF isKey THEN Absent ELSE lane.last, [width |-> width, height |-> height, quantizer |-> lane.coder, frame |-> planes, isKept |-> TRUE])
      pictures == Len(SelectSeq(slots.lanes, LAMBDA one : ~one.isSound))
      config == ("bitrate" :> Num(NumDivide(slots.videoBitsPerSecond.value, NumFromInt(pictures)))) @@ ("framerate" :> IntV(30))
  IN IF ~MuxGathers(slots) THEN s ELSE IF frame.turn # 0 \/ frame.isFlipped THEN WebStopWhere("a recording of a turned frame")
     ELSE MuxPut(s, this, i, [last |-> coded.frame, planes |-> planes, resource |-> frame.resource, sides |-> <<width, height>>, coder |-> CoderNextQuantizer(config, lane.coder, Len(coded.bytes)), keyed |-> IF isKey THEN now ELSE lane.keyed,
                              since |-> IF isKey THEN 1 ELSE lane.since + 1, chunks |-> Append(lane.chunks, [at |-> now, number |-> lane.number, isKey |-> isKey, bytes |-> coded.bytes])])
\* Films what a track shows now, which is black while it's muted or disabled.
MuxShoot(s, this, i) ==
  LET track == Slots(s, this).lanes[i].track IN
  IF ~O(s, track).slots.isLive \/ O(s, O(s, track).slots.source).slots.image = Absent THEN s ELSE MuxFilm(s, this, i, FeedShot(s, track))
MuxIsTimed(s, track) == O(s, O(s, track).slots.source).slots.kind \notin {"canvas", "generator"}

\* Sound. A track gives samples at the rate of its source, all silent but for those that an audio context writes.
MuxOf(s, track, name, default) == LET fixed == O(s, O(s, track).slots.source).slots.fixed IN IF name \in DOMAIN fixed THEN fixed[name].value ELSE default
MuxRate(s, track) == MuxOf(s, track, "sampleRate", NumFromInt(48000))
MuxWidth(s, track) == IF "channelCount" \in DOMAIN O(s, track).slots.settings THEN O(s, track).slots.settings["channelCount"].value.i ELSE NumToInt(MuxOf(s, track, "channelCount", OneNum))
\* Some samples of each channel that a node wrote, from a frame of its context on.
MuxHeard(memory, quantum, start, count, width) ==
  LET Floor(at) == IF at >= 0 THEN at \div quantum ELSE -((quantum - 1 - at) \div quantum)
      first == Floor(start)
      Piece(i) == LET at == first + i - 1 - memory.first \div quantum + 1 IN WaveMixed(IF at \in DOMAIN memory.blocks THEN memory.blocks[at] ELSE <<Empty>>, width, TRUE)
      pieces == [i \in 1..(Floor(start + count - 1) - first + 1) |-> Piece(i)] \o <<>>
  IN [k \in 1..width |-> SubSeq(WaveJoined(pieces, k, quantum), start - first * quantum + 1, start - first * quantum + count)] \o <<>>
\* The octets of samples whose channels take turns.
MuxWoven(channels) == LET width == Len(channels) IN WaveBytes([i \in 1..(width * Len(channels[1])) |-> channels[((i - 1) % width) + 1][(i - 1) \div width + 1]] \o <<>>)
MuxHear(s, this, i) ==
  LET slots == Slots(s, this)
      lane == slots.lanes[i]
      own == O(s, lane.track).slots
      kind == O(s, own.source).slots.kind
      rate == MuxRate(s, lane.track)
      width == MuxWidth(s, lane.track)
      due == NumToInt(MathFloor(NumDivide(NumMul(NumFromInt(MuxTime(s, this)), rate), NumFromInt(1000))))
      count == due - lane.count
      writer == AudioWriter(s, lane.track)
      context == O(s, writer).slots.context
      isAwake == IF writer = Absent THEN FALSE ELSE O(s, context).slots.since # Absent
      s1 == IF ~isAwake THEN s ELSE IF O(s, context).slots.isRendering THEN s ELSE AudioCatchUp(s, context)
      from == O(s1, context).slots
      quantum == from.quantum
      memory == O(s1, writer).slots.memory
      \* A node's samples are two quanta late, as for the others who hear it.
      start == from.base + NumToInt(MathFloor(NumDivide(NumMul(NumFromInt(slots.began - from.since), rate), NumFromInt(1000)))) + lane.count - 2 * quantum
      isSilent == ~isAwake \/ (IF isAwake THEN memory = Absent ELSE TRUE)
      bytes == IF isSilent THEN Repeat(0, 4 * width * count) \o <<>> ELSE MuxWoven(MuxHeard(memory, quantum, start, count, width))
      step == NumToInt(rate) \div 10
      Chunk(k) == [at |-> NumToInt(MathFloor(NumDivide(NumMul(NumFromInt(lane.count + (k - 1) * step), NumFromInt(1000)), rate))), number |-> lane.number, isKey |-> TRUE, bytes |-> FetchAt(bytes, 4 * width * (k - 1) * step + 1, 4 * width * step)]
  IN IF ~MuxGathers(slots) \/ count <= 0 \/ ~own.isLive THEN s ELSE IF CaptureFlows(own) /\ kind \in {"element", "screen"} THEN WebStopWhere("a recording of the sound of a media file or a tab")
     ELSE MuxPut(s1, this, i, [count |-> due, chunks |-> lane.chunks \o [k \in 1..((count + step - 1) \div step) |-> Chunk(k)]])
MuxHearAll(s, this) == WebFold(LAMBDA t, i : IF Slots(t, this).lanes[i].isSound THEN MuxHear(t, this, i) ELSE t, s, [i \in DOMAIN Slots(s, this).lanes |-> i])
\* A track's recorders hear its sound before it changes, and film it after.
MuxBefore(s, track) == WebFold(LAMBDA t, sink : IF WebIs(t, sink, "MediaRecorder") THEN MuxHearAll(t, sink) ELSE t, s, O(s, track).slots.sinks)
MuxAfter(s, track) ==
  WebFold(LAMBDA t, sink : IF WebIs(t, sink, "MediaRecorder") /\ O(s, track).slots.kind = "video" THEN MuxShoot(t, sink, MuxLane(t, sink, track)) ELSE t, s, O(s, track).slots.sinks)

\* Takes what a recorder has gathered, as [s, bytes, at, type] with the time of its first chunk.
MuxTake(s, this) ==
  LET s1 == MuxHearAll(s, this)
      slots == Slots(s1, this)
      chunks == MuxMerged([i \in DOMAIN slots.lanes |-> slots.lanes[i].chunks] \o <<>>, <<>>)
      bytes == IF chunks = <<>> THEN <<>> ELSE (IF slots.isHeaded THEN <<>> ELSE MuxHead(s1, slots)) \o MuxClusters(chunks, <<>>)
      at == IF chunks = <<>> THEN MuxTime(s1, this) ELSE chunks[1].at
      first == IF slots.first = Absent THEN at ELSE slots.first
  IN [s |-> SetSlots(s1, this, [isHeaded |-> slots.isHeaded \/ chunks # <<>>, first |-> first, lanes |-> [i \in DOMAIN slots.lanes |-> [slots.lanes[i] EXCEPT !.chunks = <<>>]] \o <<>>]), bytes |-> bytes, at |-> at - first, type |-> slots.shown]
MuxGive(s, this, taken) ==
  LET blob == BlobMake(s, taken.bytes, taken.type)
      plain == [name \in {"bubbles", "cancelable", "composed"} |-> False]
  IN WebFireWith(blob.s, this, "BlobEvent", N("dataavailable"), [data |-> blob.v, timecode |-> IntV(taken.at)] @@ plain).s
\* Ends a recording with its last events, unless its page went away meanwhile.
MuxFinish(s, this, taken, name) ==
  LET error == WebException(s, name, IF name = "NotSupportedError" THEN N("The recorder doesn't support this type.") ELSE N("The tracks of the stream changed."))
      s1 == IF name = "" THEN s ELSE WebFireWith(error.s, this, "ErrorEvent", N("error"), [error |-> error.v, message |-> Str(IF name = "NotSupportedError" THEN N("The recorder doesn't support this type.") ELSE N("The tracks of the stream changed."))]).s
      IsHere(t) == ~WebPageAt(t, WebHomeOf(t, this)).isClosed
      s2 == IF taken = Absent \/ ~IsHere(s1) THEN s1 ELSE MuxGive(s1, this, taken)
  IN IF IsHere(s2) THEN WebFire(s2, this, N("stop")).s ELSE s2
MuxSplit(total) == LET sound == WaveLimit(MathFloor(NumDivide(total, NumFromInt(10))), NumFromInt(6000), NumFromInt(128000)) IN [videoBitsPerSecond |-> Num(MathMax2(NumSub(total, sound), NumFromInt(10000))), audioBitsPerSecond |-> Num(sound)]
\* The rates of a recording that has one kind of tracks only.
MuxShare(total, hasSound, hasPicture) ==
  IF hasSound /\ hasPicture THEN MuxSplit(total) ELSE IF hasSound THEN [videoBitsPerSecond |-> IntV(0), audioBitsPerSecond |-> Num(total)] ELSE [videoBitsPerSecond |-> Num(total), audioBitsPerSecond |-> IntV(0)]
\* Inactivate the recorder.
MuxHalt(s, this) ==
  LET slots == Slots(s, this)
      s1 == WebFold(LAMBDA t, lane : IF this \in Range(O(t, lane.track).slots.sinks) THEN FeedPart(t, lane.track, this) ELSE t, s, slots.lanes)
      stream == slots.stream
      s2 == SetSlots(s1, stream, [recorders |-> SelectSeq(O(s1, stream).slots.recorders, LAMBDA one : one # this)])
  IN SetSlots(s2, this, [state |-> SV("inactive"), mimeType |-> Str(slots.given), run |-> slots.run + 1, lanes |-> <<>>] @@ (IF slots.total = Absent THEN <<>> ELSE MuxSplit(slots.total)))
\* What a recorder does when the tracks of its stream are others, and when one of its tracks ends.
MuxChanged(s, stream) == WebFold(LAMBDA t, this : FeedIn(t, this, LAMBDA u : SetSlots(MuxTask(MuxHasten(MuxHearAll(u, this), this), this, "changed", PosZero, [lane |-> 0]), this, [isCut |-> TRUE])), s, O(s, stream).slots.recorders)
MuxEnded(s, this) == MuxTask(MuxHasten(s, this), this, "ended", PosZero, [lane |-> 0])

MuxRunTask(s, task) ==
  LET this == task.recorder
      slots == Slots(s, this)
      isPast == task.run # slots.run
      taken == MuxTake(s, this)
      i == task.lane
      track == slots.lanes[i].track
      rate == IF "frameRate" \in DOMAIN O(s, track).slots.settings THEN O(s, track).slots.settings["frameRate"].value ELSE NumFromInt(30)
      Again(t, delay) == MuxTask(t, this, task.op, delay, [lane |-> i])
      isLive == \E k \in DOMAIN slots.lanes : O(s, slots.lanes[k].track).slots.isLive
      isEmpty == taken.bytes = <<>>
      kept == SetSlots(taken.s, this, [first |-> slots.first])
  IN CASE task.op = "begin" -> WebFire(IF isPast THEN s ELSE SetSlots(s, this, [mimeType |-> Str(slots.shown)]), this, N("start")).s
       [] task.op \in {"pause", "resume"} -> WebFire(s, this, IF task.op = "pause" THEN N("pause") ELSE N("resume")).s
       [] task.op = "stop" -> MuxFinish(s, this, task.taken, "")
       [] isPast -> s
       [] task.op = "due" -> MuxHasten(s, this)
       [] task.op = "refuse" -> MuxFinish(MuxHalt(s, this), this, Absent, "NotSupportedError")
       [] task.op = "changed" -> MuxFinish(MuxHalt(taken.s, this), this, taken, "InvalidModificationError")
       [] task.op = "ended" -> IF isLive THEN s ELSE MuxFinish(MuxHalt(taken.s, this), this, taken, "")
       [] task.op = "ask" -> MuxGive(taken.s, this, taken)
       [] task.op = "slice" -> IF isEmpty THEN Again(kept, slots.slice) ELSE MuxGive(Again(taken.s, slots.slice), this, taken)
       [] task.op = "hear" -> IF O(s, track).slots.isLive THEN Again(MuxHear(s, this, i), NumFromInt(250)) ELSE s
       [] OTHER -> IF O(s, track).slots.isLive THEN Again(MuxShoot(s, this, i), MathMax2(OneNum, MathRound(NumDivide(NumFromInt(1000), rate)))) ELSE s

WebSlots_MediaRecorder == {"stream", "mimeType", "state", "videoBitsPerSecond", "audioBitsPerSecond", "audioBitrateMode"}
MediaRecorder_new(s, this, a) ==
  LET options == a[2]
      Given(name) == IF name \in DOMAIN options THEN options[name].value ELSE Absent
      total == Given("bitsPerSecond")
      Bits(name, default) == IF name \in DOMAIN options THEN options[name] ELSE IntV(default)
      bits == IF total = Absent THEN [videoBitsPerSecond |-> Bits("videoBitsPerSecond", 2500000), audioBitsPerSecond |-> Bits("audioBitsPerSecond", 128000)] ELSE MuxSplit(total)
      given == options["mimeType"].value
  IN IF ~MuxIsSupported(given, TRUE) \/ ~DeviceIsLive(s, WebHomeOf(s, this)) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(SetSlots(s, this, bits @@ [stream |-> a[1], given |-> given, mimeType |-> Str(given), state |-> SV("inactive"), audioBitrateMode |-> options["audioBitrateMode"], total |-> total, gap |-> Given("videoKeyFrameIntervalDuration"),
                                        many |-> Given("videoKeyFrameIntervalCount"), run |-> 0, lanes |-> <<>>, shown |-> <<>>, isHeaded |-> FALSE, isCut |-> FALSE, isDue |-> FALSE, slice |-> Absent, first |-> Absent, began |-> 0]), this)
MediaRecorder_start(s, this, a) ==
  LET slots == Slots(s, this)
      stream == slots.stream
      tracks == SelectSeq(O(s, stream).slots.tracks, LAMBDA track : O(s, track).slots.isLive)
      Is(kind) == \E i \in DOMAIN tracks : O(s, tracks[i]).slots.kind = kind
      type == MuxTypeOf(slots.given, Is("audio"), Is("video"))
      isKnown == MuxIsSupported(slots.given, FALSE)
      Lane(i) == [track |-> tracks[i], number |-> i, isSound |-> O(s, tracks[i]).slots.kind = "audio", chunks |-> <<>>, count |-> 0, last |-> Absent, planes |-> Absent, resource |-> Absent, sides |-> Absent, coder |-> 24, keyed |-> 0, since |-> 0]
      begun == SetSlots(s, this, [state |-> SV("recording"), run |-> slots.run + 1, lanes |-> IF isKnown THEN [i \in DOMAIN tracks |-> Lane(i)] \o <<>> ELSE <<>>, shown |-> type, isHeaded |-> FALSE, isCut |-> FALSE, isDue |-> isKnown, first |-> Absent, began |-> WebState(s).time,
                                  slice |-> IF a[1] = Absent THEN Absent ELSE WaveLimit(a[1].value, NumFromInt(5), NumFromInt(1073741824))] @@ (IF slots.total = Absent THEN <<>> ELSE MuxShare(slots.total, Is("audio"), Is("video"))))
      Join(t, i) ==
        LET track == tracks[i]
            joined == FeedJoin(t, track, this)
        IN IF O(t, track).slots.kind = "audio" THEN IF O(t, O(t, track).slots.source).slots.kind = "audio" THEN MuxTask(joined, this, "hear", NumFromInt(250), [lane |-> i]) ELSE joined
           ELSE IF MuxIsTimed(t, track) THEN MuxTask(joined, this, "film", PosZero, [lane |-> i]) ELSE MuxShoot(joined, this, i)
      Run(t) ==
        LET s1 == MuxTask(SetSlots(t, stream, [recorders |-> Append(O(t, stream).slots.recorders, this)]), this, "due", NumFromInt(50), [lane |-> 0])
            s2 == WebFold(Join, s1, [i \in DOMAIN tracks |-> i])
        IN IF a[1] = Absent THEN s2 ELSE MuxTask(s2, this, "slice", Slots(s2, this).slice, [lane |-> 0])
  IN IF slots.state # SV("inactive") THEN WebThrow(s, "InvalidStateError") ELSE IF tracks = <<>> \/ (slots.gap # Absent /\ slots.many # Absent) \/ (isKnown /\ type = Absent) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(FeedIn(begun, this, LAMBDA t : IF isKnown THEN Run(t) ELSE MuxTask(SetSlots(t, stream, [recorders |-> Append(O(t, stream).slots.recorders, this)]), this, "refuse", PosZero, [lane |-> 0])), Undefined)
MediaRecorder_stop(s, this, a) ==
  LET taken == MuxTake(s, this) IN
  IF Slots(s, this).state = SV("inactive") THEN Ok(s, Undefined) ELSE Ok(FeedIn(taken.s, this, LAMBDA t : MuxTask(MuxHalt(MuxHasten(t, this), this), this, "stop", PosZero, [taken |-> [bytes |-> taken.bytes, at |-> taken.at, type |-> taken.type]])), Undefined)
MuxTurn(s, this, isPaused) ==
  LET slots == Slots(s, this)
      state == IF isPaused THEN SV("paused") ELSE SV("recording")
      \* While it's paused, began holds the time of the recording.
      s1 == SetSlots(MuxHearAll(s, this), this, [state |-> state, began |-> IF isPaused THEN MuxTime(s, this) ELSE WebState(s).time - slots.began])
  IN IF slots.state = SV("inactive") THEN WebThrow(s, "InvalidStateError") ELSE IF slots.state = state THEN Ok(s, Undefined) ELSE Ok(FeedIn(s1, this, LAMBDA t : MuxTask(MuxHasten(t, this), this, IF isPaused THEN "pause" ELSE "resume", PosZero, [lane |-> 0])), Undefined)
MediaRecorder_pause(s, this, a) == MuxTurn(s, this, TRUE)
MediaRecorder_resume(s, this, a) == MuxTurn(s, this, FALSE)
MediaRecorder_requestData(s, this, a) == IF Slots(s, this).state = SV("inactive") THEN WebThrow(s, "InvalidStateError") ELSE Ok(FeedIn(s, this, LAMBDA t : MuxTask(MuxHasten(t, this), this, "ask", PosZero, [lane |-> 0])), Undefined)
MediaRecorder_isTypeSupported(s, this, a) == Ok(s, Bool(MuxIsSupported(a[1].value, FALSE)))
BlobEvent_get_timecode(s, this) == WebEventGet(s, this, "timecode", Num(NaN))
