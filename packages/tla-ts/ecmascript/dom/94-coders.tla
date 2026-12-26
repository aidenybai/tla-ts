\* Decoders and encoders (WebCodecs), which share the slots state, count, queue, isBlocked, onOutput, onError, isKeyNeeded, flushes, isTelling, run, config, told, facing,
\* skip and inner. A reset makes a new run, and the tasks of older ones do nothing. The host codes PCM and VP8, and it decodes FLAC.
CoderNew(s, this, init) ==
  Ok(SetSlots(s, this, [state |-> SV("unconfigured"), count |-> 0, queue |-> <<>>, isBlocked |-> FALSE, onOutput |-> init["output"], onError |-> init["error"], isKeyNeeded |-> TRUE, flushes |-> <<>>, isTelling |-> FALSE,
                        run |-> 0, config |-> Absent, told |-> Absent, facing |-> Absent, skip |-> 0, inner |-> Absent]), this)
CoderTask(s, this, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "coder", coder |-> this, run |-> Slots(s, this).run] @@ task).s
CoderTell(s, this) == IF Slots(s, this).isTelling THEN s ELSE CoderTask(SetSlots(s, this, [isTelling |-> TRUE]), this, [step |-> "dequeue"])
\* Calls one of the callbacks that a coder got.
CoderCall(s, this, callback, type, args) ==
  LET called == WebLeaveScript(Call(WebEnterCallback(s, callback, type), callback, Undefined, args)) IN IF called.c.type = "throw" THEN WebReportFor(called.s, callback, called.c.value) ELSE called.s
CoderIs(s, this, state) == Slots(s, this).state = state
\* Reset and close, which take a reason from the names of DOM exceptions.
CoderReset(s, this, reason) ==
  LET slots == Slots(s, this)
      s1 == SetSlots(s, this, [state |-> SV("unconfigured"), queue |-> <<>>, count |-> 0, isBlocked |-> FALSE, flushes |-> <<>>, run |-> slots.run + 1, config |-> Absent, told |-> Absent, skip |-> 0, inner |-> Absent])
  IN WebFold(LAMBDA t, promise : StreamReject(t, promise, reason), IF slots.count > 0 THEN CoderTell(s1, this) ELSE s1, slots.flushes)
CoderEnd(s, this, reason) == SetSlots(CoderReset(s, this, reason), this, [state |-> SV("closed")])
CoderAbort(s, this, End(_, _, _)) == LET reason == WebException(s, "AbortError", N("The codec was reset.")) IN IF CoderIs(s, this, SV("closed")) THEN WebThrow(s, "InvalidStateError") ELSE Ok(End(reason.s, this, reason.v), Undefined)
CoderFail(s, this, name) ==
  LET reason == WebException(s, name, IF name = "NotSupportedError" THEN N("The configuration isn't supported.") ELSE N("The data can't be coded.")) IN CoderCall(CoderEnd(reason.s, this, reason.v), this, Slots(s, this).onError, N("WebCodecsErrorCallback"), <<reason.v>>)
\* The messages of a queue: configure [config], code [item] and flush [promise].
CoderSend(s, this, message) == CoderWork(SetSlots(s, this, [queue |-> Append(Slots(s, this).queue, message)]), this)
CoderWork(s, this) ==
  LET slots == Slots(s, this)
      message == slots.queue[1]
      s1 == SetSlots(s, this, [queue |-> Tail(slots.queue)])
      s2 == CoderTell(SetSlots(s1, this, [count |-> slots.count - 1]), this)
      done == CoderDo(slots, message.item)
      s3 == SetSlots(s2, this, [inner |-> done.inner])
  IN IF slots.isBlocked \/ slots.queue = <<>> THEN s ELSE IF message.kind = "configure" THEN CoderTask(SetSlots(s1, this, [isBlocked |-> TRUE]), this, [step |-> "configured", config |-> message.config])
     ELSE IF message.kind = "flush" THEN CoderWork(CoderTask(s1, this, [step |-> "flushed", promise |-> message.promise]), this)
     ELSE CoderWork(IF done = Absent THEN CoderTask(s2, this, [step |-> "fail"]) ELSE IF done.list = <<>> THEN s3 ELSE CoderTask(s3, this, [step |-> "output", list |-> done.list]), this)
CoderRunTask(s, task) ==
  LET this == task.coder
      slots == Slots(s, this)
      isOld == task.run # slots.run
      inner == CoderOpen(slots.iface, task.config)
      Give(t, output) == IF Slots(t, this).run # task.run THEN t ELSE CoderGive(t, this, output)
      s1 == SetSlots(s, this, [flushes |-> SelectSeq(slots.flushes, LAMBDA promise : promise # task.promise)])
  IN CASE task.step = "dequeue" -> SetSlots(WebFire(s, this, N("dequeue")).s, this, [isTelling |-> FALSE])
       [] isOld -> s
       [] task.step = "configured" -> IF inner = Absent THEN CoderFail(s, this, "NotSupportedError") ELSE CoderTask(SetSlots(s, this, [isBlocked |-> FALSE, config |-> task.config, inner |-> inner]), this, [step |-> "work"])
       [] task.step = "work" -> CoderWork(s, this)
       [] task.step = "fail" -> CoderFail(s, this, "EncodingError")
       [] task.step = "output" -> WebFold(Give, s, task.list)
       [] task.step = "flushed" -> StreamResolve(s1, task.promise, Undefined)

\* Configurations: a converted dictionary whose description is its octets.
CoderIsZero(config, name) == IF name \in DOMAIN config THEN NumIsZero(config[name].value) ELSE FALSE
CoderIsSplit(config, one, other) == (one \in DOMAIN config) # (other \in DOMAIN config)
CoderIsLost(s, config) == IF "description" \in DOMAIN config THEN IsDetachedBuffer(s, FrameSource(s, config["description"]).buffer) ELSE FALSE
\* Whether the options of an encoder of one codec are valid (WebCodecs' registrations of Opus and FLAC).
CoderIsOpus(options) ==
  options["frameDuration"].value \in {NumFromInt(n) : n \in {2500, 5000, 10000, 20000, 40000, 60000, 80000, 100000, 120000}} /\ ~(IF "complexity" \in DOMAIN options THEN NumLess(NumFromInt(10), options["complexity"].value) ELSE FALSE)
  /\ ~NumLess(NumFromInt(100), options["packetlossperc"].value)
CoderIsFlac(options) == LET size == options["blockSize"].value IN (NumIsZero(size) \/ (~NumLess(size, NumFromInt(16)) /\ ~NumLess(NumFromInt(65535), size))) /\ ~NumLess(NumFromInt(8), options["compressLevel"].value)
CoderIsValid(s, iface, config) ==
  LET HasZero(names) == \E name \in names : CoderIsZero(config, name) IN
  IF WebStrip(config["codec"].value) = <<>> THEN FALSE
  ELSE CASE iface = "AudioDecoder" -> ~CoderIsLost(s, config) /\ ~HasZero({"sampleRate", "numberOfChannels"})
         [] iface = "VideoDecoder" -> ~CoderIsSplit(config, "codedWidth", "codedHeight") /\ ~CoderIsSplit(config, "displayAspectWidth", "displayAspectHeight")
                                      /\ ~HasZero({"codedWidth", "codedHeight", "displayAspectWidth", "displayAspectHeight"}) /\ ~CoderIsLost(s, config)
         [] iface = "AudioEncoder" -> IF "opus" \in DOMAIN config THEN CoderIsOpus(config["opus"]) ELSE IF "flac" \in DOMAIN config THEN CoderIsFlac(config["flac"]) ELSE ~HasZero({"sampleRate", "numberOfChannels"})
         [] OTHER -> ~HasZero({"width", "height", "displayWidth", "displayHeight", "bitrate"})
CoderCopied(s, config) == LET source == FrameSource(s, config["description"]) IN IF "description" \in DOMAIN config THEN [config EXCEPT !["description"] = BufferBytes(s, source.buffer, source.offset, source.length)] ELSE config
\* A configuration as a script's object, with a new buffer for its description.
CoderShown(s, name, config) ==
  LET made == StreamBufferOf(s, config["description"]) IN IF "description" \in DOMAIN config THEN WebOfDictionary(made.s, name, [config EXCEPT !["description"] = made.v]) ELSE WebOfDictionary(s, name, config)
\* The octets of a sample of PCM.
CoderPcm(codec) == CASE codec = N("pcm-u8") -> 1 [] codec = N("pcm-s16") -> 2 [] codec = N("pcm-s24") -> 3 [] codec \in {N("pcm-s32"), N("pcm-f32")} -> 4 [] codec \in {N("ulaw"), N("alaw")} -> 1 [] OTHER -> 0
\* Whether the host has a codec for a configuration.
CoderIsKnown(iface, config) ==
  LET codec == config["codec"].value
      size == CoderPcm(codec)
      rate == NumMul(NumMul(config["sampleRate"].value, config["numberOfChannels"].value), NumFromInt(8 * size))
  IN CASE iface = "AudioDecoder" -> size > 0 \/ codec = N("flac") [] iface = "AudioEncoder" -> IF size = 0 THEN FALSE ELSE IF "bitrate" \in DOMAIN config THEN NumEqual(config["bitrate"].value, rate) ELSE TRUE [] OTHER -> CoderIsVideo(iface, config)
\* The state that a coder starts with, or Absent for a configuration that the host's codec doesn't take.
CoderOpen(iface, config) ==
  LET info == IF "description" \in DOMAIN config THEN FlacInfo(config["description"]) ELSE Absent IN
  IF ~CoderIsKnown(iface, config) THEN Absent ELSE IF iface \in {"VideoDecoder", "VideoEncoder"} THEN CoderVideo(iface) ELSE IF CoderPcm(config["codec"].value) > 0 THEN Empty ELSE IF info = Absent THEN Absent ELSE IF info.depth > 24 THEN Absent ELSE info
CoderConfigure(s, this, config) ==
  LET message == [kind |-> "configure", config |-> CoderCopied(s, config)] IN
  IF ~CoderIsValid(s, Slots(s, this).iface, config) THEN ThrowTypeError(s) ELSE IF CoderIs(s, this, SV("closed")) THEN WebThrow(s, "InvalidStateError")
  ELSE Ok(CoderSend(SetSlots(s, this, [state |-> SV("configured"), isKeyNeeded |-> TRUE, facing |-> Absent]), this, message), Undefined)
CoderFlush(s, this) ==
  LET promise == StreamNewPromise(s)
      slots == Slots(s, this)
  IN WebPromise(IF slots.state # SV("configured") THEN WebThrow(s, "InvalidStateError") ELSE Ok(CoderSend(SetSlots(promise.s, this, [isKeyNeeded |-> TRUE, flushes |-> Append(slots.flushes, promise.v)]), this, [kind |-> "flush", promise |-> promise.v]), promise.v))
CoderCheck(s, iface, config) ==
  LET made == CoderShown(s, iface \o "Config", CoderCopied(s, config))
      support == WebRecord(made.s, <<<<SV("supported"), Bool(CoderIsKnown(iface, config))>>, <<SV("config"), made.v>>>>)
      promise == StreamNewPromise(support.s)
  IN WebPromise(IF ~CoderIsValid(s, iface, config) THEN ThrowTypeError(s) ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "settle", isDone |-> TRUE, promise |-> promise.v, value |-> support.v]).s, promise.v))
\* Queues a chunk, or a copy of the slots of a frame or audio data.
CoderPush(s, this, item) == Ok(CoderSend(SetSlots(s, this, [count |-> Slots(s, this).count + 1]), this, [kind |-> "code", item |-> item]), Undefined)
CoderDecode(s, this, chunk) ==
  LET slots == Slots(s, this) IN
  IF slots.state # SV("configured") THEN WebThrow(s, "InvalidStateError") ELSE IF slots.isKeyNeeded /\ Slots(s, chunk).type # SV("key") THEN WebThrow(s, "DataError")
  ELSE CoderPush(SetSlots(s, this, [isKeyNeeded |-> FALSE]), this, Slots(s, chunk))
CoderEncode(s, this, data, options) ==
  LET slots == Slots(s, this)
      item == Slots(s, data)
      isVideo == item.iface = "VideoFrame"
      facing == IF isVideo THEN <<item.turn, item.isFlipped>> ELSE Absent
  IN IF item.detached THEN ThrowTypeError(s) ELSE IF slots.state # SV("configured") THEN WebThrow(s, "InvalidStateError") ELSE IF slots.facing # Absent /\ slots.facing # facing THEN WebThrow(s, "DataError")
     ELSE CoderPush(SetSlots(s, this, [facing |-> facing]), this, IF isVideo THEN [frame |-> FramePlain(item), isKey |-> options["keyFrame"] = True] ELSE FramePlain(item))

\* What a codec does with an item: [inner, list], or Absent for an error. Samples of G.711 are coded by its tables 1 and 2.
CoderOfMu(byte) == LET n == 255 - byte size == ((n % 16) * 8 + 132) * 2 ^ ((n \div 16) % 8) - 132 IN IF n >= 128 THEN -size ELSE size
CoderOfA(byte) == LET n == BitwiseInt("xor", byte, 85) part == (n \div 16) % 8 size == IF part = 0 THEN (n % 16) * 16 + 8 ELSE ((n % 16) * 16 + 264) * 2 ^ (part - 1) IN IF n >= 128 THEN size ELSE -size
CoderPart(n, limit) == Cardinality({i \in 0..6 : n >= limit * 2 ^ i})
CoderToMu(n) == LET size == IntegerMin(IF n < 0 THEN -n ELSE n, 32635) + 132 part == CoderPart(size, 256) IN 255 - ((IF n < 0 THEN 128 ELSE 0) + part * 16 + ((size \div 2 ^ (part + 3)) % 16))
CoderToA(n) == LET size == (IF n < 0 THEN -n - 1 ELSE n) \div 8 part == CoderPart(size, 32) IN BitwiseInt("xor", (IF n < 0 THEN 0 ELSE 128) + part * 16 + ((size \div 2 ^ IntegerMax(part, 1)) % 16), 85)
CoderShort(n) == <<n % 256, (n \div 256) % 256>>
CoderMuTable == [i \in 1..256 |-> CoderShort(CoderOfMu(i - 1))] \o <<>>
CoderATable == [i \in 1..256 |-> CoderShort(CoderOfA(i - 1))] \o <<>>
CoderWide(n) == <<n % 256, (n \div 256) % 256, (n \div 65536) % 256, (n \div 16777216) % 256>>
\* Audio data from a chunk.
CoderSound(slots, chunk) ==
  LET codec == slots.config["codec"].value
      size == CoderPcm(codec)
      rate == slots.config["sampleRate"].value
      channels == NumToInt(slots.config["numberOfChannels"].value)
      bytes == BlockBytes(chunk.block, chunk.at, chunk.size)
      Made(format, octets, frames, count, speed) == [inner |-> slots.inner, list |-> <<[format |-> format, bytes |-> octets, frames |-> frames, channels |-> count, rate |-> speed, timestamp |-> chunk.timestamp]>>]
      frames == chunk.size \div IntegerMax(1, size * channels)
      turned == CASE codec = N("ulaw") -> FoldLeftSeq([i \in DOMAIN bytes |-> CoderMuTable[bytes[i] + 1]] \o <<>>) [] codec = N("alaw") -> FoldLeftSeq([i \in DOMAIN bytes |-> CoderATable[bytes[i] + 1]] \o <<>>)
                  [] codec = N("pcm-s24") -> FoldLeftSeq([i \in 1..(Len(bytes) \div 3) |-> <<0>> \o SubSeq(bytes, 3 * i - 2, 3 * i)] \o <<>>) [] OTHER -> bytes
      format == CASE codec = N("pcm-u8") -> N("u8") [] codec \in {N("pcm-s24"), N("pcm-s32")} -> N("s32") [] codec = N("pcm-f32") -> N("f32") [] OTHER -> N("s16")
      flac == FlacFrame(bytes, 0, slots.inner)
      isShort == flac.depth <= 16
      wide == Len(flac.lists)
      long == Len(flac.lists[1])
      One(i) == LET n == flac.lists[((i - 1) % wide) + 1][(i - 1) \div wide + 1] IN IF isShort THEN CoderShort(n * 2 ^ (16 - flac.depth)) ELSE CoderWide(n * 2 ^ (24 - flac.depth) * 256)
  IN IF size > 0 THEN IF chunk.size % (size * channels) # 0 THEN Absent ELSE IF frames = 0 THEN [inner |-> slots.inner, list |-> <<>>] ELSE Made(format, turned, frames, channels, rate)
     ELSE IF flac = Absent THEN Absent ELSE Made(IF isShort THEN N("s16") ELSE N("s32"), FoldLeftSeq([i \in 1..(wide * long) |-> One(i)] \o <<>>), long, wide, NumFromInt(flac.rate))
\* A chunk from audio data.
CoderPacked(slots, data) ==
  LET codec == slots.config["codec"].value
      size == CoderPcm(codec)
      format == CASE codec = N("pcm-u8") -> N("u8") [] codec \in {N("pcm-s24"), N("pcm-s32")} -> N("s32") [] codec = N("pcm-f32") -> N("f32") [] OTHER -> N("s16")
      octets == SampleOctets(data, [format |-> format, from |-> 0, count |-> data.frames, size |-> data.frames * data.channels * SampleSize(format)], 0)
      Short(i) == LET n == octets[2 * i - 1] + 256 * octets[2 * i] IN IF n >= 32768 THEN n - 65536 ELSE n
      count == data.frames * data.channels
      bytes == CASE codec = N("ulaw") -> [i \in 1..count |-> CoderToMu(Short(i))] \o <<>> [] codec = N("alaw") -> [i \in 1..count |-> CoderToA(Short(i))] \o <<>>
                 [] codec = N("pcm-s24") -> FoldLeftSeq([i \in 1..count |-> SubSeq(octets, 4 * i - 2, 4 * i)] \o <<>>) [] OTHER -> octets
      duration == MathFloor(NumMul(NumDiv(NumFromInt(data.frames), data.rate), NumFromInt(1000000)))
  IN IF ~NumEqual(data.rate, slots.config["sampleRate"].value) \/ data.channels # NumToInt(slots.config["numberOfChannels"].value) THEN Absent
     ELSE [inner |-> slots.inner, list |-> <<[bytes |-> bytes, timestamp |-> data.timestamp, duration |-> Num(duration)]>>]
CoderDo(slots, item) == CASE slots.iface = "AudioDecoder" -> CoderSound(slots, item) [] slots.iface = "AudioEncoder" -> CoderPacked(slots, item) [] slots.iface = "VideoDecoder" -> CoderSeen(slots, item) [] OTHER -> CoderFilmed(slots, item)
\* Gives an output to the callback.
CoderGive(s, this, output) ==
  LET slots == Slots(s, this)
      block == StreamBufferOf(s, output.bytes)
      sound == SampleMake(block.s, [block |-> BufferBlock(block.s, block.v), at |-> 0, format |-> output.format, rate |-> output.rate, frames |-> output.frames, channels |-> output.channels, timestamp |-> output.timestamp, detached |-> FALSE])
      chunk == WebAlloc(block.s, "EncodedAudioChunk", [type |-> SV("key"), timestamp |-> output.timestamp, duration |-> output.duration, block |-> BufferBlock(block.s, block.v), at |-> 0, size |-> Len(output.bytes)])
      config == [name \in {"codec", "sampleRate", "numberOfChannels"} |-> slots.config[name]] @@ <<>>
      shown == WebOfDictionary(chunk.s, "EncodedAudioChunkMetadata", IF slots.told = config THEN [none \in {} |-> 0] ELSE [name \in {"decoderConfig"} |-> config])
      frame == FrameMake(s, output)
  IN IF slots.iface = "VideoDecoder" THEN CoderCall(frame.s, this, slots.onOutput, N("VideoFrameOutputCallback"), <<frame.v>>) ELSE IF slots.iface = "VideoEncoder" THEN CoderGiveFilm(s, this, output)
     ELSE IF slots.iface = "AudioDecoder" THEN CoderCall(sound.s, this, slots.onOutput, N("AudioDataOutputCallback"), <<sound.v>>) ELSE CoderCall(SetSlots(shown.s, this, [told |-> config]), this, slots.onOutput, N("EncodedAudioChunkOutputCallback"), <<chunk.v, shown.v>>)

WebSlots_AudioDecoder == {"state"}
AudioDecoder_new(s, this, a) == CoderNew(s, this, a[1])
AudioDecoder_get_decodeQueueSize(s, this) == Ok(s, IntV(Slots(s, this).count))
AudioDecoder_configure(s, this, a) == CoderConfigure(s, this, a[1])
AudioDecoder_decode(s, this, a) == CoderDecode(s, this, a[1])
AudioDecoder_flush(s, this, a) == CoderFlush(s, this)
AudioDecoder_reset(s, this, a) == CoderAbort(s, this, CoderReset)
AudioDecoder_close(s, this, a) == CoderAbort(s, this, CoderEnd)
AudioDecoder_isConfigSupported(s, this, a) == CoderCheck(s, "AudioDecoder", a[1])
WebSlots_VideoDecoder == {"state"}
VideoDecoder_new(s, this, a) == CoderNew(s, this, a[1])
VideoDecoder_get_decodeQueueSize(s, this) == Ok(s, IntV(Slots(s, this).count))
VideoDecoder_configure(s, this, a) == CoderConfigure(s, this, a[1])
VideoDecoder_decode(s, this, a) == CoderDecode(s, this, a[1])
VideoDecoder_flush(s, this, a) == CoderFlush(s, this)
VideoDecoder_reset(s, this, a) == CoderAbort(s, this, CoderReset)
VideoDecoder_close(s, this, a) == CoderAbort(s, this, CoderEnd)
VideoDecoder_isConfigSupported(s, this, a) == CoderCheck(s, "VideoDecoder", a[1])
WebSlots_AudioEncoder == {"state"}
AudioEncoder_new(s, this, a) == CoderNew(s, this, a[1])
AudioEncoder_get_encodeQueueSize(s, this) == Ok(s, IntV(Slots(s, this).count))
AudioEncoder_configure(s, this, a) == CoderConfigure(s, this, a[1])
AudioEncoder_encode(s, this, a) == CoderEncode(s, this, a[1], Absent)
AudioEncoder_flush(s, this, a) == CoderFlush(s, this)
AudioEncoder_reset(s, this, a) == CoderAbort(s, this, CoderReset)
AudioEncoder_close(s, this, a) == CoderAbort(s, this, CoderEnd)
AudioEncoder_isConfigSupported(s, this, a) == CoderCheck(s, "AudioEncoder", a[1])
WebSlots_VideoEncoder == {"state"}
VideoEncoder_new(s, this, a) == CoderNew(s, this, a[1])
VideoEncoder_get_encodeQueueSize(s, this) == Ok(s, IntV(Slots(s, this).count))
VideoEncoder_configure(s, this, a) == CoderConfigure(s, this, a[1])
VideoEncoder_encode(s, this, a) == CoderEncode(s, this, a[1], a[2])
VideoEncoder_flush(s, this, a) == CoderFlush(s, this)
VideoEncoder_reset(s, this, a) == CoderAbort(s, this, CoderReset)
VideoEncoder_close(s, this, a) == CoderAbort(s, this, CoderEnd)
VideoEncoder_isConfigSupported(s, this, a) == CoderCheck(s, "VideoEncoder", a[1])
