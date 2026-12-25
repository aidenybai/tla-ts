\* BaseAudioContext, AudioContext and OfflineAudioContext (§1.1 to §1.3). The host's device plays 48,000 frames a second.
AudioDeviceRate == NumFromInt(48000)
AudioContextSlots(rate, quantum, isOffline) ==
  [rate |-> rate, quantum |-> quantum, isOffline |-> isOffline, state |-> N("suspended"), wants |-> N("suspended"), frame |-> 0, since |-> Absent, base |-> 0, pulled |-> <<>>, isQuiet |-> FALSE, isTicking |-> FALSE, isRendering |-> FALSE]
AudioContextInit(s, this, slots, channels) ==
  LET s1 == SetSlots(s, this, slots)
      destination == WebAlloc(s1, "AudioDestinationNode", [AudioNodeSlots("destination", this, 1, 1) EXCEPT !.count = channels, !.mode = N("explicit")])
      listener == AudioListenerMake(SetSlots(destination.s, this, [destination |-> destination.v]), this)
  IN SetSlots(listener.s, this, [listener |-> listener.v])
\* The quantum that a hint asks for, or 0 for one that isn't allowed.
AudioQuantumOf(hint, rate) ==
  LET size == AudioCount(hint.value) IN IF hint.type = "string" THEN 128 ELSE IF size = 0 \/ NumLess(NumMul(NumFromInt(6), rate), NumFromInt(size)) THEN 0 ELSE size
WebSlots_BaseAudioContext == {"destination", "listener"}
BaseAudioContext_get_sampleRate(s, this) == Ok(s, Num(O(s, this).slots.rate))
BaseAudioContext_get_currentTime(s, this) == Ok(s, Num(AudioNow(s, this)))
\* A page that goes away closes its contexts.
BaseAudioContext_get_state(s, this) == Ok(s, IF WebPageAt(s, WebHomeOf(s, this)).isClosed THEN SV("closed") ELSE Str(O(s, this).slots.state))
BaseAudioContext_get_renderQuantumSize(s, this) == Ok(s, IntV(O(s, this).slots.quantum))
AudioIsHome(s, this) == DeviceIsLive(s, WebHomeOf(s, this))
AudioIsClosed(s, this) == O(s, this).slots.wants = N("closed")
AudioTask(s, context, step, promise) == WebAddTimer(s, NumFromInt(0), [kind |-> "audio", step |-> step, context |-> context, promise |-> promise]).s
\* Moves a context to a state in a task, which settles the promise and tells of the change.
AudioReach(s, context, state, promise) ==
  LET settled == IF promise = Absent THEN s ELSE StreamResolve(s, promise, Undefined) IN
  IF O(s, context).slots.state = state THEN settled ELSE DeviceFireLater(SetSlots(settled, context, [state |-> state]), context, N("statechange"))

AudioContext_new(s, this, a) ==
  LET o == a[1]
      rate == IF "sampleRate" \in DOMAIN o THEN o["sampleRate"].value ELSE AudioDeviceRate
      quantum == AudioQuantumOf(o["renderSizeHint"], rate)
      hint == o["latencyHint"]
      frames == CASE hint = SV("interactive") -> 512
                  [] hint = SV("balanced") -> 1024
                  [] hint = SV("playback") -> 4096
                  [] OTHER -> NumToInt(MathCeil(NumMul(WaveLimit(hint.value, NumDivide(NumFromInt(512), rate), NumDivide(NumFromInt(8192), rate)), rate)))
      sink == WebFieldOr(o, "sinkId", SV(""))
      made == AudioContextInit(s, this, [latency |-> WaveCeiling(frames, quantum) * quantum, sink |-> SV(""), resumes |-> <<>>] @@ AudioContextSlots(rate, quantum, FALSE), 2)
      chosen == AudioSinkMake(made, sink)
      isBad == ~AudioIsSink(s, sink)
  IN IF ~DeviceIsLive(s, s.realmId) THEN WebThrow(s, "InvalidStateError")
     ELSE IF ~AudioIsRate(rate) \/ quantum = 0 THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(CASE ~MediaIsAllowed(s) -> SetSlots(chosen.s, this, [sink |-> chosen.v])
               [] isBad -> DeviceFireLater(made, this, N("error"))
               [] OTHER -> AudioTask(SetSlots(chosen.s, this, [sink |-> chosen.v, wants |-> N("running")]), this, "run", Absent), this)
\* A sink is the identifier of a device, or a dictionary for none (§1.2.5).
AudioSinkIsNamed(sink) == "value" \in DOMAIN sink
AudioIsSink(s, sink) == PolicyAllows(s, s.realmId, N("speaker-selection")) /\ (IF AudioSinkIsNamed(sink) THEN sink = EmptyStr \/ CaptureKnowsSink(s, sink) ELSE TRUE)
AudioSinkMake(s, sink) == IF AudioSinkIsNamed(sink) THEN [s |-> s, v |-> IF AudioIsSink(s, sink) THEN sink ELSE EmptyStr] ELSE WebAlloc(s, "AudioSinkInfo", [type |-> sink["type"]])
WebSlots_AudioSinkInfo == {"type"}
AudioContext_get_sinkId(s, this) == Ok(s, O(s, this).slots.sink)
AudioLatency(s, this) == NumDivide(NumFromInt(O(s, this).slots.latency), O(s, this).slots.rate)
AudioContext_get_baseLatency(s, this) == Ok(s, Num(AudioLatency(s, this)))
AudioContext_get_outputLatency(s, this) == Ok(s, Num(IF O(s, this).slots.since = Absent THEN PosZero ELSE AudioLatency(s, this)))
AudioContext_getOutputTimestamp(s, this, a) ==
  LET latency == AudioLatency(s, this)
      now == AudioNow(s, this)
      told == IF NumIsZero(now) THEN <<PosZero, PosZero>> ELSE <<MathMax2(PosZero, NumSub(now, latency)), MathMax2(PosZero, NumSub(WebClockSince(s, WebPageAt(s, WebHomeOf(s, this)).born), NumMul(NumFromInt(1000), latency)))>>
      made == WebOfDictionary(s, "AudioTimestamp", [name \in {"contextTime", "performanceTime"} |-> Num(IF name = "contextTime" THEN told[1] ELSE told[2])])
  IN Ok(made.s, made.v)
AudioRefused(s, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN WebRejected(e.s, e.v)
AudioContext_resume(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) THEN AudioRefused(s, "InvalidStateError")
  ELSE IF ~MediaIsAllowed(s) THEN Ok(SetSlots(promise.s, this, [resumes |-> Append(O(s, this).slots.resumes, promise.v)]), promise.v)
  ELSE Ok(AudioTask(SetSlots(promise.s, this, [wants |-> N("running")]), this, "run", promise.v), promise.v)
AudioContext_suspend(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) THEN AudioRefused(s, "InvalidStateError")
  ELSE Ok(AudioTask(SetSlots(promise.s, this, [wants |-> N("suspended")]), this, "rest", promise.v), promise.v)
AudioClose(s, this) ==
  LET promise == StreamNewPromise(s) IN
  IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) THEN AudioRefused(s, "InvalidStateError")
  ELSE Ok(AudioTask(SetSlots(promise.s, this, [wants |-> N("closed")]), this, "close", promise.v), promise.v)
AudioContext_close(s, this, a) == AudioClose(s, this)
AudioContext_setSinkId(s, this, a) ==
  LET sink == a[1]
      now == O(s, this).slots.sink
      isSame == IF IsObject(now) THEN ~AudioSinkIsNamed(sink) ELSE IF AudioSinkIsNamed(sink) THEN sink = now ELSE FALSE
      promise == StreamNewPromise(s)
  IN IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) THEN AudioRefused(s, "InvalidStateError") ELSE IF isSame THEN WebResolved(s, Undefined) ELSE IF ~AudioIsSink(s, sink) THEN AudioRefused(s, "NotAllowedError")
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "audio", step |-> "sink", context |-> this, promise |-> promise.v, sink |-> sink]).s, promise.v)
AudioRest(s, context) == LET t == AudioCatchUp(s, context) IN SetSlots(t, context, [since |-> Absent])
AudioGo(s, context) == IF O(s, context).slots.since # Absent THEN s ELSE AudioWake(SetSlots(s, context, [since |-> WebState(s).time, base |-> O(s, context).slots.frame]), context)
AudioContext_get_playbackStats(s, this) == WebSame(s, this, "stats", "AudioPlaybackStats", [context |-> this, total |-> PosZero, isTold |-> FALSE])
AudioPlaybackStats_get_underrunDuration(s, this) == Ok(s, Num(PosZero))
AudioPlaybackStats_get_underrunEvents(s, this) == Ok(s, IntV(0))
\* The stats change at most once per second, only while the page is visible, and never within a script's turn.
AudioPlaybackStats_get_totalDuration(s, this) ==
  LET slots == O(s, this).slots
      total == IF NumLess(NumSub(AudioNow(s, slots.context), slots.total), OneNum) \/ DeviceIsHidden(s, WebHomeOf(s, this)) THEN slots.total ELSE AudioNow(s, slots.context)
  IN IF slots.isTold THEN Ok(s, Num(slots.total)) ELSE Ok(StreamMicrotask(SetSlots(s, this, [isTold |-> TRUE, total |-> total]), "audioStats", this, Undefined), Num(total))
AudioPlaybackStats_get_averageLatency(s, this) == AudioContext_get_outputLatency(s, AudioContextOf(s, this))
AudioPlaybackStats_get_minimumLatency(s, this) == AudioContext_get_outputLatency(s, AudioContextOf(s, this))
AudioPlaybackStats_get_maximumLatency(s, this) == AudioContext_get_outputLatency(s, AudioContextOf(s, this))
AudioPlaybackStats_resetLatency(s, this, a) == Ok(s, Undefined)

\* MediaElementAudioSourceNode (§1.24). The host decodes no media, so the node is silent.
MediaElementAudioSourceNode_new(s, this, a) ==
  LET element == a[2]["mediaElement"]
      r == AudioNodeInit(s, this, [mediaElement |-> element] @@ AudioNodeSlots("element", a[1], 0, 1), <<>>, <<>>)
  IN IF WebSlotOr(s, element, "audioSource", Absent) # Absent THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(r.s, element, [audioSource |-> this]), this)
WebSlots_MediaElementAudioSourceNode == {"mediaElement"}
AudioContext_createMediaElementSource(s, this, a) == AudioMake(s, "MediaElementAudioSourceNode", MediaElementAudioSourceNode_new, <<this, "mediaElement" :> a[1]>>)

\* OfflineAudioContext. renders has what each call of startRendering still has to render, [promise, end, sums], and stops the
\* frames at which a script suspends the rendering, [frame, promise].
OfflineAudioContext_new(s, this, a) ==
  LET o == IF "type" \in DOMAIN a[1] THEN [x \in {"numberOfChannels", "length", "sampleRate", "renderSizeHint"} |-> CASE x = "numberOfChannels" -> a[1] [] x = "length" -> a[2] [] x = "sampleRate" -> a[3] [] OTHER -> SV("default")] ELSE a[1]
      channels == AudioCount(o["numberOfChannels"].value)
      isOpen == o["length"] = Null
      size == IF isOpen THEN 1 ELSE AudioCount(o["length"].value)
      rate == o["sampleRate"].value
      quantum == AudioQuantumOf(o["renderSizeHint"], rate)
      slots == [length |-> IF isOpen THEN Absent ELSE size, committed |-> 0, renders |-> <<>>, stops |-> <<>>, isHeld |-> FALSE, hasStarted |-> FALSE]
  IN IF ~DeviceIsLive(s, s.realmId) THEN WebThrow(s, "InvalidStateError")
     ELSE IF channels \notin 1..32 \/ size = 0 \/ ~AudioIsRate(rate) \/ quantum = 0 THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(AudioContextInit(s, this, slots @@ AudioContextSlots(rate, quantum, TRUE), channels), this)
OfflineAudioContext_get_length(s, this) == LET size == O(s, this).slots.length IN Ok(s, IF size = Absent THEN Null ELSE IntV(size))
OfflineAudioContext_startRendering(s, this, a) ==
  LET c == O(s, this).slots
      chunk == IF a[1] = Null \/ a[1] = Absent THEN Absent ELSE AudioCount(a[1].value)
      Up(size) == WaveCeiling(size, c.quantum) * c.quantum
      isPart == IF c.length = Absent THEN TRUE ELSE IF chunk = Absent THEN FALSE ELSE chunk < c.length - c.committed
      size == IF isPart THEN Up(IF chunk = Absent THEN c.quantum ELSE chunk) ELSE c.length - c.committed
      end == IF c.length = Absent THEN c.committed + size ELSE IntegerMin(c.committed + size, c.length)
      promise == StreamNewPromise(s)
      isIdle == c.renders = <<>> /\ ~c.isHeld
      s1 == SetSlots(promise.s, this, [committed |-> end, hasStarted |-> TRUE, wants |-> N("running"), renders |-> Append(c.renders, [promise |-> promise.v, start |-> c.committed, end |-> end, sums |-> <<>>])])
  IN IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) \/ (IF c.length = Absent THEN FALSE ELSE c.committed >= c.length) THEN AudioRefused(s, "InvalidStateError")
     ELSE IF size = 0 THEN AudioRefused(s, "NotSupportedError")
     ELSE Ok(IF isIdle THEN AudioTask(AudioReach(s1, this, N("running"), Absent), this, "render", Absent) ELSE s1, promise.v)
OfflineAudioContext_resume(s, this, a) ==
  LET c == O(s, this).slots
      promise == StreamNewPromise(s)
  IN IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) \/ ~c.hasStarted THEN AudioRefused(s, "InvalidStateError")
     ELSE Ok(AudioTask(promise.s, this, "continue", promise.v), promise.v)
OfflineAudioContext_close(s, this, a) == AudioClose(s, this)
\* The first frame of a quantum at or after a time.
AudioFrameBy(at, rate, quantum) ==
  LET place == NumMul(at, rate)
      near == MathRound(place)
      frame == IF NumDivide(near, rate) = at THEN near ELSE MathCeil(place)
  IN IF ~NumLess(frame, NumFromInt(1073741824)) THEN 1073741824 ELSE WaveCeiling(NumToInt(frame), quantum) * quantum
OfflineAudioContext_suspend(s, this, a) ==
  LET c == O(s, this).slots
      frame == AudioFrameBy(a[1].value, c.rate, c.quantum)
      promise == StreamNewPromise(s)
      isTaken == \E i \in DOMAIN c.stops : c.stops[i].frame = frame
  IN IF ~AudioIsHome(s, this) \/ AudioIsClosed(s, this) \/ NumLess(a[1].value, PosZero) \/ frame <= c.frame \/ isTaken \/ (IF c.length = Absent THEN FALSE ELSE frame >= c.length) THEN AudioRefused(s, "InvalidStateError")
     ELSE Ok(SetSlots(promise.s, this, [stops |-> Append(c.stops, [frame |-> frame, promise |-> promise.v])]), promise.v)
\* Renders up to the next frame where a script has a say.
AudioRenderSome(s, context) ==
  LET c == O(s, context).slots
      job == c.renders[1]
      begun == IF c.state = N("suspended") THEN AudioReach(s, context, N("running"), Absent) ELSE s
      stop == SelectSeq(c.stops, LAMBDA one : one.frame = c.frame)
      held == SetSlots(s, context, [isHeld |-> TRUE, wants |-> N("suspended"), stops |-> SelectSeq(c.stops, LAMBDA one : one.frame # c.frame)])
      last == WaveCeiling(job.end, c.quantum) * c.quantum
      next == WebFold(LAMBDA t, one : IF one.frame > c.frame THEN IntegerMin(t, one.frame) ELSE t, last, c.stops)
      due == AudioNextStop(s, context, c.frame, next)
      ran == AudioRender(begun, context, (due - c.frame) \div c.quantum)
      kept == SetSlots(ran.s, context, [renders |-> [O(ran.s, context).slots.renders EXCEPT ![1].sums = @ \o ran.sums]])
      told == WebFold(LAMBDA acc, node : AudioTell(acc, node, O(kept, node).slots.memory.taken, due), kept, AudioAsks(kept, context))
  IN IF c.renders = <<>> \/ c.isHeld \/ AudioIsClosed(s, context) THEN s
     ELSE IF stop # <<>> THEN AudioReach(held, context, N("suspended"), stop[1].promise)
     ELSE IF due = last THEN AudioFinish(told, context) ELSE AudioTask(told, context, "render", Absent)
AudioFinish(s, context) ==
  LET c == O(s, context).slots
      job == c.renders[1]
      size == job.end - job.start
      Channel(k) == IF \A i \in DOMAIN job.sums : job.sums[i][k] = Empty THEN Empty ELSE SubSeq(WaveJoined(job.sums, k, c.quantum), 1, size)
      made == AudioBufferMake(s, size, c.rate, [k \in 1..O(s, c.destination).slots.count |-> Channel(k)] \o <<>>)
      \* Resolving reads the buffer's then, whose getter can ask for another chunk.
      settled == StreamResolve(SetSlots(made.s, context, [renders |-> Tail(c.renders)]), job.promise, made.v)
      isLast == IF c.length = Absent THEN FALSE ELSE job.end >= c.length
      closed == AudioReach(SetSlots(settled, context, [wants |-> N("closed")]), context, N("closed"), Absent)
      next == IF isLast THEN closed ELSE IF Len(c.renders) > 1 THEN AudioTask(settled, context, "render", Absent) ELSE settled
  IN IF c.length = Absent THEN next ELSE WebAddTimer(next, NumFromInt(0), [kind |-> "audio", step |-> "complete", context |-> context, buffer |-> made.v]).s
OfflineAudioCompletionEvent_new(s, this, a) == WebEventNew(s, this, a)
OfflineAudioCompletionEvent_get_renderedBuffer(s, this) == WebEventGet(s, this, "renderedBuffer", Null)

AudioRunTask(s, task) ==
  CASE task.step = "tick" -> AudioWake(AudioCatchUp(SetSlots(s, task.context, [isTicking |-> FALSE]), task.context), task.context)
    [] task.step = "tell" -> AudioTell(s, task.node, task.taken, task.at)
    [] task.step = "run" ->
         LET c == O(s, task.context).slots
             settled == WebFold(LAMBDA acc, promise : StreamResolve(acc, promise, Undefined), SetSlots(s, task.context, [resumes |-> <<>>]), c.resumes)
         IN IF c.state = N("closed") THEN s ELSE AudioReach(AudioGo(settled, task.context), task.context, N("running"), task.promise)
    [] task.step = "rest" -> IF O(s, task.context).slots.state = N("closed") THEN s ELSE AudioReach(AudioRest(s, task.context), task.context, N("suspended"), task.promise)
    [] task.step = "close" ->
         \* The standard leaves the promises of the chunks that weren't rendered pending, and browsers reject them and those of the suspensions to come.
         LET Drop(acc, job) == LET error == WebException(acc, "AbortError", N("The context was closed")) IN StreamReject(error.s, job.promise, error.v)
             Quit(acc, stop) == LET error == WebException(acc, "InvalidStateError", N("The context was closed")) IN StreamReject(error.s, stop.promise, error.v)
             renders == WebSlotOr(s, task.context, "renders", <<>>)
             stops == WebSlotOr(s, task.context, "stops", <<>>)
         IN AudioReach(AudioRest(WebFold(Quit, WebFold(Drop, IF renders \o stops = <<>> THEN s ELSE SetSlots(s, task.context, [renders |-> <<>>, stops |-> <<>>]), renders), stops), task.context), task.context, N("closed"), task.promise)
    [] task.step = "sink" ->
         LET wasRunning == O(s, task.context).slots.since # Absent
             s1 == IF wasRunning THEN AudioReach(AudioRest(s, task.context), task.context, N("suspended"), Absent) ELSE s
             sink == AudioSinkMake(s1, task.sink)
             closed == WebException(s, "InvalidStateError", WebExceptionNames["InvalidStateError"])
             s2 == DeviceFireLater(StreamResolve(SetSlots(sink.s, task.context, [sink |-> sink.v]), task.promise, Undefined), task.context, N("sinkchange"))
         IN IF AudioIsClosed(s, task.context) THEN StreamReject(closed.s, task.promise, closed.v) ELSE IF wasRunning THEN AudioTask(s2, task.context, "run", Absent) ELSE s2
    [] task.step = "render" -> AudioRenderSome(s, task.context)
    [] task.step = "continue" -> AudioTask(AudioReach(SetSlots(s, task.context, [isHeld |-> FALSE, wants |-> N("running")]), task.context, N("running"), task.promise), task.context, "render", Absent)
    [] task.step = "complete" -> WebFireWith(s, task.context, "OfflineAudioCompletionEvent", N("complete"), [renderedBuffer |-> task.buffer]).s
    [] task.step = "decode" -> AudioDecoded(s, task)
    [] task.step = "construct" -> AudioConstruct(s, task)
    [] task.step = "broken" -> WebFireWith(s, task.node, "ErrorEvent", N("processorerror"), task.fields).s

\* decodeAudioData reads the samples of a WAVE file.
WavInteger(bytes, at, count) == WebFold(LAMBDA sum, i : sum * 256 + bytes[at + count - i], 0, [i \in 1..count |-> i])
WavSize(bytes, at) == IF at + 3 > Len(bytes) \/ bytes[at + 3] > 63 THEN 1073741823 ELSE WavInteger(bytes, at, 4)
\* The place and the size of a chunk that a file has from a place on, or Absent.
WavChunk(bytes, name, at) ==
  LET size == WavSize(bytes, at + 4) IN
  IF at + 7 > Len(bytes) THEN Absent ELSE IF SubSeq(bytes, at, at + 3) = name THEN [at |-> at + 8, size |-> IntegerMin(size, Len(bytes) - at - 7)]
  ELSE IF size > Len(bytes) THEN Absent ELSE WavChunk(bytes, name, at + 8 + size + (size % 2))
WavSample(bytes, at, format, width) ==
  LET Signed(top, rest, scale) == NumDivide(NumAdd(NumMul(NumFromInt(IF top > 127 THEN top - 256 ELSE top), NumFromInt(scale)), NumFromInt(rest)), NumMul(NumFromInt(128), NumFromInt(scale))) IN
  CASE format = 3 /\ width = 4 -> FloatFromBytes(SubSeq(bytes, at, at + 3), FloatFormat("float32"))
    [] format = 3 -> MathFround(FloatFromBytes(SubSeq(bytes, at, at + 7), FloatFormat("float64")))
    [] width = 1 -> NumDivide(NumFromInt(bytes[at] - 128), NumFromInt(128))
    [] OTHER -> MathFround(Signed(bytes[at + width - 1], WavInteger(bytes, at, width - 1), 256 ^ (width - 1)))
WavRead(bytes) ==
  LET isWave == IF Len(bytes) < 12 THEN FALSE ELSE SubSeq(bytes, 1, 4) = N("RIFF") /\ SubSeq(bytes, 9, 12) = N("WAVE")
      fmt == WavChunk(bytes, N("fmt "), 13)
      data == WavChunk(bytes, N("data"), 13)
      told == WavInteger(bytes, fmt.at, 2)
      format == IF told = 65534 /\ fmt.size >= 26 THEN WavInteger(bytes, fmt.at + 24, 2) ELSE told
      channels == WavInteger(bytes, fmt.at + 2, 2)
      rate == WavSize(bytes, fmt.at + 4)
      width == WavInteger(bytes, fmt.at + 14, 2) \div 8
      isKnown == (format = 1 /\ width \in 1..4) \/ (format = 3 /\ width \in {4, 8})
      frames == data.size \div (channels * width)
      Channel(k) == [i \in 1..frames |-> WavSample(bytes, data.at + ((i - 1) * channels + k - 1) * width, format, width)] \o <<>>
  IN IF ~isWave \/ fmt = Absent \/ data = Absent THEN Absent ELSE IF fmt.size < 16 THEN Absent
     ELSE IF ~isKnown \/ channels \notin 1..32 \/ ~AudioIsRate(NumFromInt(rate)) \/ frames = 0 THEN Absent
     ELSE [rate |-> NumFromInt(rate), size |-> frames, data |-> [k \in 1..channels |-> Channel(k)] \o <<>>]
AudioIsCompressed(bytes) ==
  LET Starts(sign) == Len(bytes) >= Len(sign) /\ SubSeq(bytes, 1, Len(sign)) = sign IN
  Starts(N("OggS")) \/ Starts(N("ID3")) \/ Starts(N("fLaC")) \/ Starts(<<26, 69, 223, 163>>) \/ (IF Len(bytes) < 8 THEN FALSE ELSE SubSeq(bytes, 5, 8) = N("ftyp") \/ (bytes[1] = 255 /\ bytes[2] >= 224))
BaseAudioContext_decodeAudioData(s, this, a) ==
  LET slots == O(s, a[1]).slots
      bytes == BufferBytes(s, a[1], 0, ArrayBufferByteLength(s, a[1]))
      promise == StreamNewPromise(DetachArrayBuffer(s, a[1]))
      Callback(i) == IF Len(a) < i THEN Null ELSE IF a[i] = Absent THEN Null ELSE a[i]
      e == WebException(s, "DataCloneError", WebExceptionNames["DataCloneError"])
      refused == WebRejected(e.s, e.v)
      told == IF Callback(3) = Null THEN refused.s ELSE WebAddTimer(refused.s, NumFromInt(0), AudioCallback(Callback(3), e.v)).s
  IN IF ~AudioIsHome(s, this) THEN AudioRefused(s, "InvalidStateError")
     ELSE IF slots.detached THEN Ok(told, Val(refused))
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "audio", step |-> "decode", context |-> this, promise |-> promise.v, bytes |-> bytes, onDone |-> Callback(2), onError |-> Callback(3)]).s, promise.v)
AudioCallback(callback, value) == [kind |-> "timer", handler |-> callback, args |-> <<value>>, handle |-> 0, isRepeating |-> FALSE]
AudioDecoded(s, task) ==
  LET rate == O(s, task.context).slots.rate
      sound == WavRead(task.bytes)
      size == NumDivide(NumMul(NumFromInt(sound.size), rate), sound.rate)
      isLong == ~NumLess(size, NumFromInt(1073741824))
      data == [k \in DOMAIN sound.data |-> WaveResampled(sound.data[k], sound.rate, rate)] \o <<>>
      made == AudioBufferMake(s, Len(data[1]), rate, data)
      e == WebException(s, "EncodingError", N("Unable to decode audio data"))
      Told(t, callback, value) == IF callback = Null THEN t ELSE WebAddTimer(t, NumFromInt(0), AudioCallback(callback, value)).s
  IN IF sound = Absent /\ AudioIsCompressed(task.bytes) THEN WebStopWhere("a decoder of compressed audio")
     ELSE IF (IF sound = Absent THEN TRUE ELSE isLong) THEN Told(StreamReject(e.s, task.promise, e.v), task.onError, e.v)
     ELSE Told(StreamResolve(made.s, task.promise, made.v), task.onDone, made.v)
