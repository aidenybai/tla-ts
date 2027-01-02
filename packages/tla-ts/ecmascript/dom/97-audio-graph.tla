\* The objects of the Web Audio API. A context has the slots rate, quantum, state, frame (the frames that it has rendered),
\* since (the agent's time when it began to run, or Absent while it doesn't) and base (its frame at that time), destination,
\* listener and pulled, the nodes that it renders without a connection to its destination: the sources that play and the
\* nodes that a script can observe.
AudioMost == NumMul(NumFromInt(16777215), NumExp(NumFromInt(2), NumFromInt(104)))
AudioLeast == NumNeg(AudioMost)
AudioRangeError(s) == ThrowError(s, "RangeError")
AudioTenth(units) == MathFround(StrToNum(units))

\* The time of a context, in frames that are whole quanta.
AudioFrame(s, this) ==
  LET c == O(s, this).slots
      due == MathFloor(NumDivide(NumMul(NumFromInt(WebState(s).time - c.since), c.rate), NumMul(NumFromInt(1000), NumFromInt(c.quantum))))
  IN IF c.since = Absent THEN c.frame ELSE c.base + NumToInt(due) * c.quantum
AudioNow(s, this) == NumDivide(NumFromInt(AudioFrame(s, this)), O(s, this).slots.rate)
AudioContextOf(s, v) == O(s, v).slots.context

\* AudioBuffer (§1.4). Its slot data has a tuple of Numbers for each channel, or Empty for silence, and its slot arrays the
\* Float32Array that a script reads the channel through, or Null.
AudioIsRate(rate) == ~NumLess(rate, NumFromInt(3000)) /\ ~NumLess(NumFromInt(768000), rate)
AudioBufferSlots(channels, size, rate, data) == [rate |-> rate, size |-> size, data |-> data, arrays |-> Repeat(Null, channels) \o <<>>]
AudioBufferMake(s, size, rate, data) == WebAlloc(s, "AudioBuffer", AudioBufferSlots(Len(data), size, rate, data))
AudioCount(num) == IF num.k = "int" THEN num.i ELSE 1073741823
AudioBuffer_new(s, this, a) ==
  LET channels == AudioCount(a[1]["numberOfChannels"].value)
      size == AudioCount(a[1]["length"].value)
      rate == a[1]["sampleRate"].value
  IN IF channels \notin 1..32 \/ size = 0 \/ ~AudioIsRate(rate) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(SetSlots(s, this, AudioBufferSlots(channels, size, rate, WaveSilence(channels))), this)
BaseAudioContext_createBuffer(s, this, a) ==
  LET made == WebAlloc(s, "AudioBuffer", <<>>) IN AudioBuffer_new(made.s, made.v, <<[x \in {"numberOfChannels", "length", "sampleRate"} |-> CASE x = "numberOfChannels" -> a[1] [] x = "length" -> a[2] [] OTHER -> a[3]]>>)
AudioBuffer_get_sampleRate(s, this) == Ok(s, Num(O(s, this).slots.rate))
AudioBuffer_get_length(s, this) == Ok(s, IntV(O(s, this).slots.size))
AudioBuffer_get_duration(s, this) == LET slots == O(s, this).slots IN Ok(s, Num(NumDivide(NumFromInt(slots.size), slots.rate)))
AudioBuffer_get_numberOfChannels(s, this) == Ok(s, IntV(Len(O(s, this).slots.data)))
\* The Numbers of a Float32Array.
AudioNumbers(s, array) == LET view == StreamViewOf(s, array) IN WaveOfBytes(BufferBytes(s, O(s, array).slots.buffer, view.offset, 4 * (view.length \div 4)))
AudioChannel(s, this, k) ==
  LET slots == O(s, this).slots IN
  IF slots.arrays[k] = Null THEN slots.data[k] ELSE AudioNumbers(s, slots.arrays[k])
AudioBuffer_getChannelData(s, this, a) ==
  LET slots == O(s, this).slots
      k == AudioCount(a[1].value) + 1
      made == StreamBufferOf(s, WaveBytes(WaveWhole(slots.data[k], slots.size)))
      view == StreamView(made.s, "Float32Array", made.v, 0, 4 * slots.size, 4)
  IN IF k > Len(slots.data) THEN WebThrow(s, "IndexSizeError")
     ELSE IF slots.arrays[k] # Null THEN Ok(s, slots.arrays[k])
     ELSE Ok(SetSlots(view.s, this, [arrays |-> [slots.arrays EXCEPT ![k] = view.v], data |-> [slots.data EXCEPT ![k] = Empty]]), view.v)
\* The first frame and the number of frames that a copy between a buffer and an array of count numbers moves.
AudioCopySpan(slots, count, offset) == LET from == AudioCount(offset.value) IN [from |-> from, count |-> IF from >= slots.size THEN 0 ELSE IntegerMin(count, slots.size - from)]
AudioBuffer_copyFromChannel(s, this, a) ==
  LET slots == O(s, this).slots
      k == AudioCount(a[2].value) + 1
      view == StreamViewOf(s, a[1])
      span == AudioCopySpan(slots, view.length \div 4, a[3])
      channel == AudioChannel(s, this, k)
      bytes == WaveBytes(SubSeq(WaveWhole(channel, slots.size), span.from + 1, span.from + span.count))
  IN IF k > Len(slots.data) THEN WebThrow(s, "IndexSizeError")
     ELSE IF span.count = 0 \/ channel = <<>> THEN Ok(s, Undefined) ELSE Ok(SetBufferBytes(s, O(s, a[1]).slots.buffer, view.offset, bytes), Undefined)
AudioBuffer_copyToChannel(s, this, a) ==
  LET slots == O(s, this).slots
      k == AudioCount(a[2].value) + 1
      view == StreamViewOf(s, a[1])
      span == AudioCopySpan(slots, view.length \div 4, a[3])
      bytes == BufferBytes(s, O(s, a[1]).slots.buffer, view.offset, 4 * span.count)
      whole == WaveWhole(slots.data[k], slots.size)
      array == StreamViewOf(s, slots.arrays[k])
  IN IF k > Len(slots.data) THEN WebThrow(s, "IndexSizeError")
     ELSE IF span.count = 0 THEN Ok(s, Undefined)
     ELSE IF slots.arrays[k] = Null THEN Ok(SetSlots(s, this, [data |-> [slots.data EXCEPT ![k] = SubSeq(whole, 1, span.from) \o WaveOfBytes(bytes) \o SubSeq(whole, span.from + span.count + 1, slots.size)]]), Undefined)
     ELSE IF array.length = 0 THEN Ok(s, Undefined)
     ELSE Ok(SetBufferBytes(s, O(s, slots.arrays[k]).slots.buffer, array.offset + 4 * span.from, bytes), Undefined)
\* The content that a node acquires (§1.4.4), which detaches the arrays that a script has. It's empty when a script detached one.
AudioAcquire(s, buffer) ==
  LET slots == O(s, buffer).slots
      seen == {k \in DOMAIN slots.arrays : slots.arrays[k] # Null}
      isLost == \E k \in seen : StreamViewOf(s, slots.arrays[k]).length = 0
      data == [k \in DOMAIN slots.data |-> AudioChannel(s, buffer, k)] \o <<>>
      freed == WebFold(LAMBDA acc, k : DetachArrayBuffer(acc, O(acc, slots.arrays[k]).slots.buffer), s, SetToSeqFrom(seen, <<>>))
  IN IF seen = {} THEN [s |-> s, data |-> slots.data] ELSE IF isLost THEN [s |-> s, data |-> <<>>]
     ELSE [s |-> SetSlots(freed, buffer, [data |-> data, arrays |-> Repeat(Null, Len(data)) \o <<>>]), data |-> data]

\* AudioParam (§1.6). base is the value before the first of its events, which was set at the frame setAt. A target has the
\* value that it starts from in from once the events are settled.
AudioParamMake(s, context, owner, spec, value) ==
  WebAlloc(s, "AudioParam", [context |-> context, owner |-> owner, name |-> spec.name, defaultValue |-> spec.default, minValue |-> spec.min, maxValue |-> spec.max,
                             isSteady |-> spec.isSteady, isRateFixed |-> spec.isFixed, base |-> value, setAt |-> 0, events |-> <<>>, feeds |-> <<>>])
AudioSpec(name, default, min, max) == [name |-> name, default |-> default, min |-> min, max |-> max, isSteady |-> FALSE, isFixed |-> FALSE]
AudioSteady(spec) == [spec EXCEPT !.isSteady = TRUE, !.isFixed = TRUE]
AudioWide(name, default) == AudioSpec(name, default, AudioLeast, AudioMost)
AudioSettled(events, base) ==
  WebFold(LAMBDA done, event : Append(done, IF event.kind # "target" THEN event ELSE [event EXCEPT !.from = IF done = <<>> THEN base ELSE MathFround(WaveHeld(done[Len(done)], event.at))]), <<>>, events)
AudioValueAt(slots, at) == WaveLineAt(AudioSettled(slots.events, slots.base), slots.base, at)
AudioParamValue(s, this) ==
  LET slots == O(s, this).slots
      last == AudioFrame(s, slots.context) - O(s, slots.context).slots.quantum
  IN IF last < slots.setAt THEN slots.base ELSE AudioValueAt(slots, NumDivide(NumFromInt(last), O(s, slots.context).slots.rate))
AudioParam_get_value(s, this) == Ok(s, Num(AudioParamValue(s, this)))
AudioParam_set_value(s, this, v) ==
  LET now == AudioNow(s, AudioContextOf(s, this))
      r == AudioParamAdd(s, this, [kind |-> "value", value |-> v.value, at |-> now, from |-> v.value])
      isFirst == IF O(s, this).slots.events = <<>> THEN TRUE ELSE NumLess(now, O(s, this).slots.events[1].at)
  IN IF IsAbrupt(r) THEN r ELSE Ok(SetSlots(r.s, this, [setAt |-> AudioFrame(s, AudioContextOf(s, this))] @@ (IF isFirst THEN [base |-> v.value] ELSE <<>>)), Undefined)
AudioParam_get_defaultValue(s, this) == Ok(s, Num(O(s, this).slots.defaultValue))
AudioParam_get_minValue(s, this) == Ok(s, Num(O(s, this).slots.minValue))
AudioParam_get_maxValue(s, this) == Ok(s, Num(O(s, this).slots.maxValue))
AudioParam_get_automationRate(s, this) == Ok(s, IF O(s, this).slots.isSteady THEN SV("k-rate") ELSE SV("a-rate"))
AudioParam_set_automationRate(s, this, v) ==
  LET isSteady == v.value = N("k-rate") IN
  IF O(s, this).slots.isRateFixed /\ ~isSteady THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(AudioCatchUp(s, AudioContextOf(s, this)), this, [isSteady |-> isSteady]), Undefined)
AudioInCurve(event, at) == event.kind = "curve" /\ ~NumLess(at, event.at) /\ NumLess(at, NumAdd(event.at, event.span))
\* Adds an event after the ones that aren't later. A ramp starts at a value event (§1.6.3).
AudioParamAdd(s0, this, event) ==
  LET context == AudioContextOf(s0, this)
      s == AudioCatchUp(s0, context)
      slots == O(s, this).slots
      now == AudioNow(s, context)
      events == slots.events
      Before(list, at) == Len(SelectSeq(list, LAMBDA one : ~NumLess(at, one.at)))
      Put(list, one) == LET k == Before(list, one.at) IN SubSeq(list, 1, k) \o <<one>> \o SubSeq(list, k + 1, Len(list))
      Value(at, value) == [kind |-> "value", at |-> at, value |-> value, from |-> value]
      k == Before(events, event.at)
      last == events[k]
      held == AudioSettled(events, slots.base)
      begun == CASE ~WaveIsRamp(event) -> events
                 [] k = 0 -> <<Value(now, AudioParamValue(s, this))>> \o events
                 [] last.kind # "target" -> events
                 [] NumLess(now, last.at) -> [events EXCEPT ![k] = Value(last.at, held[k].from)]
                 [] OTHER -> Put(events, Value(now, MathFround(WaveHeld(held[k], now))))
      after == IF event.kind = "curve" THEN Put(Put(begun, event), Value(NumAdd(event.at, event.span), event.curve[Len(event.curve)])) ELSE Put(begun, event)
      isTaken == \/ \E i \in DOMAIN events : AudioInCurve(events[i], event.at)
                 \/ (IF event.kind = "curve" THEN \E i \in DOMAIN events : NumLess(event.at, events[i].at) /\ NumLess(events[i].at, NumAdd(event.at, event.span)) ELSE FALSE)
  IN IF isTaken THEN WebThrow(s, "NotSupportedError") ELSE Ok(SetSlots(s, this, [events |-> after]), this)
AudioBadTime(at) == NumLess(at, PosZero)
AudioTimed(s, this, at) == MathMax2(at, AudioNow(s, AudioContextOf(s, this)))
AudioParam_setValueAtTime(s, this, a) ==
  IF AudioBadTime(a[2].value) THEN AudioRangeError(s) ELSE AudioParamAdd(s, this, [kind |-> "value", value |-> a[1].value, at |-> AudioTimed(s, this, a[2].value), from |-> a[1].value])
AudioParam_linearRampToValueAtTime(s, this, a) ==
  IF AudioBadTime(a[2].value) THEN AudioRangeError(s) ELSE AudioParamAdd(s, this, [kind |-> "linear", value |-> a[1].value, at |-> AudioTimed(s, this, a[2].value), from |-> a[1].value])
AudioParam_exponentialRampToValueAtTime(s, this, a) ==
  IF AudioBadTime(a[2].value) \/ NumIsZero(a[1].value) THEN AudioRangeError(s) ELSE AudioParamAdd(s, this, [kind |-> "exponential", value |-> a[1].value, at |-> AudioTimed(s, this, a[2].value), from |-> a[1].value])
AudioParam_setTargetAtTime(s, this, a) ==
  IF AudioBadTime(a[2].value) \/ NumLess(a[3].value, PosZero) THEN AudioRangeError(s) ELSE AudioParamAdd(s, this, [kind |-> "target", value |-> a[1].value, at |-> AudioTimed(s, this, a[2].value), from |-> Absent, tau |-> a[3].value])
AudioParam_setValueCurveAtTime(s, this, a) ==
  LET curve == [i \in DOMAIN a[1] |-> a[1][i].value] \o <<>> IN
  IF Len(curve) < 2 THEN WebThrow(s, "InvalidStateError")
  ELSE IF AudioBadTime(a[2].value) \/ ~NumLess(PosZero, a[3].value) THEN AudioRangeError(s)
  ELSE AudioParamAdd(s, this, [kind |-> "curve", value |-> curve[Len(curve)], at |-> AudioTimed(s, this, a[2].value), from |-> curve[1], curve |-> curve, span |-> a[3].value])
\* Leaves a parameter with the events that a script didn't cancel.
AudioParamKeep(s, this, events) ==
  Ok(SetSlots(s, this, IF events = <<>> THEN [events |-> <<>>, base |-> AudioParamValue(s, this), setAt |-> AudioFrame(s, AudioContextOf(s, this))] ELSE [events |-> events]), this)
AudioParam_cancelScheduledValues(s0, this, a) ==
  LET s == AudioCatchUp(s0, AudioContextOf(s0, this))
      at == AudioTimed(s, this, a[1].value)
      Stays(event) == NumLess(event.at, at) /\ (event.kind = "curve" => NumLess(NumAdd(event.at, event.span), at))
  IN IF AudioBadTime(a[1].value) THEN AudioRangeError(s) ELSE AudioParamKeep(s, this, SelectSeq(O(s, this).slots.events, Stays))
AudioParam_cancelAndHoldAtTime(s0, this, a) ==
  LET s == AudioCatchUp(s0, AudioContextOf(s0, this))
      slots == O(s, this).slots
      at == AudioTimed(s, this, a[1].value)
      kept == SelectSeq(slots.events, LAMBDA event : ~NumLess(at, event.at))
      k == Len(kept)
      value == AudioValueAt(slots, at)
      isRamping == IF k < Len(slots.events) THEN WaveIsRamp(slots.events[k + 1]) ELSE FALSE
      held == CASE isRamping -> Append(kept, [slots.events[k + 1] EXCEPT !.at = at, !.value = value])
                [] kept = <<>> -> <<>>
                [] kept[k].kind = "target" \/ AudioInCurve(kept[k], at) -> Append(kept, [kind |-> "value", at |-> at, value |-> value, from |-> value])
                [] OTHER -> kept
  IN IF AudioBadTime(a[1].value) THEN AudioRangeError(s) ELSE AudioParamKeep(s, this, held)

\* AudioNode (§1.5). feeds has the pairs <<node, output>> that go into each input, and targets has [to, output, input] for
\* each connection, where to is a node or a parameter and input 0 for a parameter.
AudioNodeSlots(kind, context, inputs, outputs) ==
  [kind |-> kind, context |-> context, feeds |-> Repeat(<<>>, inputs) \o <<>>, outputs |-> outputs, targets |-> <<>>, count |-> 2, mode |-> N("max"), interpretation |-> N("speakers"), params |-> <<>>, memory |-> Absent]
AudioParamsMake(s, this, context, specs, options) ==
  WebFold(LAMBDA acc, spec : LET made == AudioParamMake(acc.s, context, this, spec, IF spec.name \in DOMAIN options THEN options[spec.name].value ELSE spec.default) IN [s |-> made.s, params |-> (spec.name :> made.v) @@ acc.params], [s |-> s, params |-> <<>>], specs)
\* Initializes a node with its own slots, its parameters and the options that all nodes have.
AudioNodeInit(s, this, slots, specs, options) ==
  LET made == AudioParamsMake(s, this, slots.context, specs, options)
      s1 == SetSlots(made.s, this, [slots EXCEPT !.params = made.params])
      Choose(r, name, Do(_, _, _)) == IF IsAbrupt(r) \/ name \notin DOMAIN options THEN r ELSE Do(r.s, this, options[name])
      r1 == Choose(Ok(s1, this), "channelCount", AudioNode_set_channelCount)
      r2 == Choose(r1, "channelCountMode", AudioNode_set_channelCountMode)
      r3 == Choose(r2, "channelInterpretation", AudioNode_set_channelInterpretation)
  IN IF IsAbrupt(r3) THEN r3 ELSE Ok(r3.s, this)
AudioParamOf(s, this, name) == Ok(s, O(s, this).slots.params[name])
AudioNode_get_context(s, this) == Ok(s, AudioContextOf(s, this))
AudioNode_get_numberOfInputs(s, this) == Ok(s, IntV(Len(O(s, this).slots.feeds)))
AudioNode_get_numberOfOutputs(s, this) == Ok(s, IntV(O(s, this).slots.outputs))
AudioNode_get_channelCount(s, this) == Ok(s, IntV(O(s, this).slots.count))
AudioNode_get_channelCountMode(s, this) == Ok(s, Str(O(s, this).slots.mode))
AudioNode_get_channelInterpretation(s, this) == Ok(s, Str(O(s, this).slots.interpretation))
AudioNodeChange(s, this, fields) == Ok(SetSlots(AudioCatchUp(s, AudioContextOf(s, this)), this, fields), Undefined)
AudioPairKinds == {"convolver", "compressor", "panner", "stereo"}
AudioNode_set_channelCount(s, this, v) ==
  LET slots == O(s, this).slots
      count == AudioCount(v.value)
      Refuse(name) == WebThrow(s, name)
  IN CASE count \notin 1..32 /\ slots.kind # "destination" -> Refuse("NotSupportedError")
       [] slots.kind = "destination" -> IF O(s, slots.context).slots.isOffline THEN IF count = slots.count THEN Ok(s, Undefined) ELSE Refuse("InvalidStateError")
                                        ELSE IF count \notin 1..AudioMostChannels THEN Refuse("IndexSizeError") ELSE AudioNodeChange(s, this, [count |-> count])
       [] slots.kind \in {"merger", "splitter"} /\ count # slots.count -> Refuse("InvalidStateError")
       [] slots.kind \in AudioPairKinds /\ count > 2 -> Refuse("NotSupportedError")
       [] slots.kind = "script" /\ count # slots.count -> Refuse("NotSupportedError")
       [] OTHER -> AudioNodeChange(s, this, [count |-> count])
AudioNode_set_channelCountMode(s, this, v) ==
  LET slots == O(s, this).slots
      isNew == v.value # slots.mode
      isOffline == slots.kind = "destination" /\ O(s, slots.context).slots.isOffline
  IN CASE isNew /\ (slots.kind \in {"merger", "splitter"} \/ isOffline) -> WebThrow(s, "InvalidStateError")
       [] (slots.kind \in AudioPairKinds /\ v.value = N("max")) \/ (isNew /\ slots.kind = "script") -> WebThrow(s, "NotSupportedError")
       [] OTHER -> AudioNodeChange(s, this, [mode |-> v.value])
AudioNode_set_channelInterpretation(s, this, v) ==
  IF O(s, this).slots.kind = "splitter" /\ v.value # N("discrete") THEN WebThrow(s, "InvalidStateError") ELSE AudioNodeChange(s, this, [interpretation |-> v.value])
\* The feeds of a node or a parameter with a pair added or without the ones that don't pass.
AudioFeed(s, to, input, Change(_)) ==
  LET feeds == O(s, to).slots.feeds IN SetSlots(s, to, [feeds |-> IF input = 0 THEN Change(feeds) ELSE [feeds EXCEPT ![input] = Change(@)]])
AudioNode_connect(s0, this, a) ==
  LET s == AudioCatchUp(s0, AudioContextOf(s0, this))
      slots == O(s, this).slots
      to == a[1]
      isParam == WebIs(s, to, "AudioParam")
      output == IF a[2] = Absent THEN 1 ELSE AudioCount(a[2].value) + 1
      input == IF isParam THEN 0 ELSE IF Len(a) < 3 THEN 1 ELSE AudioCount(a[3].value) + 1
      target == [to |-> to, output |-> output, input |-> input]
      isKnown == \E i \in DOMAIN slots.targets : slots.targets[i] = target
      owner == O(s, to).slots.owner
      isAutomatic == IF isParam THEN IF WebSlotOr(s, owner, "isAutomatic", FALSE) THEN O(s, to).slots.name = "makeupGain" ELSE FALSE ELSE FALSE
      done == SetSlots(AudioFeed(s, to, input, LAMBDA list : Append(list, <<this, output>>)), this, [targets |-> Append(slots.targets, target)])
      result == IF isParam THEN Undefined ELSE to
  IN IF AudioContextOf(s, to) # slots.context THEN WebThrow(s, "InvalidAccessError")
     ELSE IF output > slots.outputs \/ (IF isParam THEN FALSE ELSE input > Len(O(s, to).slots.feeds)) THEN WebThrow(s, "IndexSizeError")
     ELSE IF isAutomatic THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(IF isKnown THEN s ELSE AudioWake(done, slots.context), result)
AudioNode_disconnect(s0, this, a) ==
  LET s == AudioCatchUp(s0, AudioContextOf(s0, this))
      slots == O(s, this).slots
      Arg1(i) == IF Len(a) < i THEN Absent ELSE a[i]
      to == IF Arg1(1) = Absent THEN Absent ELSE IF IsObject(a[1]) THEN a[1] ELSE Absent
      place == IF to = Absent THEN Arg1(1) ELSE Arg1(2)
      output == IF place = Absent THEN 0 ELSE AudioCount(place.value) + 1
      input == IF to = Absent \/ Arg1(3) = Absent THEN 0 ELSE AudioCount(a[3].value) + 1
      Goes(target) == (to = Absent \/ target.to = to) /\ output \in {0, target.output} /\ input \in {0, target.input}
      gone == SelectSeq(slots.targets, Goes)
      Without(acc, target) == AudioFeed(acc, target.to, target.input, LAMBDA list : SelectSeq(list, LAMBDA pair : pair # <<this, target.output>>))
      isNode == IF to = Absent THEN FALSE ELSE ~WebIs(s, to, "AudioParam")
  IN IF output > slots.outputs \/ (IF isNode THEN input > Len(O(s, to).slots.feeds) ELSE FALSE) THEN WebThrow(s, "IndexSizeError")
     ELSE IF to # Absent /\ gone = <<>> THEN WebThrow(s, "InvalidAccessError")
     ELSE Ok(SetSlots(WebFold(Without, s, gone), this, [targets |-> SelectSeq(slots.targets, LAMBDA target : ~Goes(target))]), Undefined)

\* The nodes. Each constructor takes the converted context and options, and each factory method of a context calls one.
AudioMake(s, name, New(_, _, _), args) == LET made == WebAlloc(s, name, <<>>) IN New(made.s, made.v, args)
AudioOptions(s, name) == Val(WebConvert(s, Undefined, [k |-> "dictionary", name |-> name]))
AudioHalfRate(s, context) == NumMul(O(s, context).slots.rate, WaveHalf)
AudioDetune(default) == LET most == MathFround(NumMul(NumFromInt(1200), MathLogarithm("log2", AudioMost))) IN AudioSpec("detune", default, NumNeg(most), most)
GainNode_new(s, this, a) == AudioNodeInit(s, this, AudioNodeSlots("gain", a[1], 1, 1), <<AudioWide("gain", OneNum)>>, a[2])
GainNode_get_gain(s, this) == AudioParamOf(s, this, "gain")
BaseAudioContext_createGain(s, this, a) == AudioMake(s, "GainNode", GainNode_new, <<this, AudioOptions(s, "GainOptions")>>)
DelayNode_new(s, this, a) ==
  LET most == a[2]["maxDelayTime"].value IN
  IF ~NumLess(PosZero, most) \/ ~NumLess(most, NumFromInt(180)) THEN WebThrow(s, "NotSupportedError")
  ELSE AudioNodeInit(s, this, [most |-> most] @@ AudioNodeSlots("delay", a[1], 1, 1), <<AudioSpec("delayTime", PosZero, PosZero, MathFround(most))>>, a[2])
DelayNode_get_delayTime(s, this) == AudioParamOf(s, this, "delayTime")
BaseAudioContext_createDelay(s, this, a) == AudioMake(s, "DelayNode", DelayNode_new, <<this, [AudioOptions(s, "DelayOptions") EXCEPT !["maxDelayTime"] = a[1]]>>)
BiquadFilterNode_new(s, this, a) ==
  LET most == MathFround(NumMul(NumFromInt(40), MathFround(MathLogarithm("log10", AudioMost))))
      specs == <<AudioSpec("frequency", NumFromInt(350), PosZero, AudioHalfRate(s, a[1])), AudioDetune(PosZero), AudioWide("Q", OneNum), AudioSpec("gain", PosZero, AudioLeast, most)>>
  IN AudioNodeInit(s, this, [type |-> a[2]["type"].value] @@ AudioNodeSlots("biquad", a[1], 1, 1), specs, a[2])
BiquadFilterNode_get_frequency(s, this) == AudioParamOf(s, this, "frequency")
BiquadFilterNode_get_detune(s, this) == AudioParamOf(s, this, "detune")
BiquadFilterNode_get_Q(s, this) == AudioParamOf(s, this, "Q")
BiquadFilterNode_get_gain(s, this) == AudioParamOf(s, this, "gain")
BiquadFilterNode_get_type(s, this) == Ok(s, Str(O(s, this).slots.type))
BiquadFilterNode_set_type(s, this, v) == AudioNodeChange(s, this, [type |-> v.value])
BaseAudioContext_createBiquadFilter(s, this, a) == AudioMake(s, "BiquadFilterNode", BiquadFilterNode_new, <<this, AudioOptions(s, "BiquadFilterOptions")>>)
\* Writes a filter's response to the frequencies of an array. NaN stands for one outside of 0 to half of the sample rate.
AudioResponse(s, this, a, filter) ==
  LET rate == O(s, AudioContextOf(s, this)).slots.rate
      freqs == AudioNumbers(s, a[1])
      At(freq) == IF ~(~NumLess(freq, PosZero) /\ ~NumLess(NumMul(rate, WaveHalf), freq)) \/ NumIsNaN(freq) THEN <<NaN, NaN>> ELSE WaveResponse(filter, NumDivide(freq, rate))
      all == [i \in DOMAIN freqs |-> At(freqs[i])] \o <<>>
      Put(t, array, part) == SetBufferBytes(t, O(t, array).slots.buffer, StreamViewOf(t, array).offset, WaveBytes([i \in DOMAIN all |-> MathFround(all[i][part])] \o <<>>))
      Size(array) == StreamViewOf(s, array).length
  IN IF Size(a[1]) # Size(a[2]) \/ Size(a[1]) # Size(a[3]) THEN WebThrow(s, "InvalidAccessError") ELSE IF freqs = <<>> THEN Ok(s, Undefined) ELSE Ok(Put(Put(s, a[2], 1), a[3], 2), Undefined)
BiquadFilterNode_getFrequencyResponse(s, this, a) ==
  LET slots == O(s, this).slots
      Value(name) == LET param == O(s, slots.params[name]).slots IN WaveLimit(AudioParamValue(s, slots.params[name]), param.minValue, param.maxValue)
  IN AudioResponse(s, this, a, AudioBiquad(slots.type, Value("frequency"), Value("detune"), Value("Q"), Value("gain"), O(s, slots.context).slots.rate))
AudioDetuned(freq, detune) == IF NumIsZero(detune) THEN freq ELSE NumMul(freq, NumExp(NumFromInt(2), NumDivide(detune, NumFromInt(1200))))
AudioBiquad(type, freq, detune, q, gain, rate) == WaveBiquad(type, WaveLimit(AudioDetuned(freq, detune), PosZero, NumMul(rate, WaveHalf)), q, gain, rate)
IIRFilterNode_new(s, this, a) ==
  LET Read(name) == [i \in DOMAIN a[2][name] |-> a[2][name][i].value] \o <<>>
      b == Read("feedforward")
      c == Read("feedback")
      Scaled(list) == [i \in DOMAIN list |-> NumDivide(list[i], c[1])] \o <<>>
  IN IF Len(b) \notin 1..20 \/ Len(c) \notin 1..20 THEN WebThrow(s, "NotSupportedError")
     ELSE IF NumIsZero(c[1]) \/ (\A i \in DOMAIN b : NumIsZero(b[i])) THEN WebThrow(s, "InvalidStateError")
     ELSE AudioNodeInit(s, this, [filter |-> <<Scaled(b), Scaled(c)>>] @@ AudioNodeSlots("iir", a[1], 1, 1), <<>>, a[2])
IIRFilterNode_getFrequencyResponse(s, this, a) == AudioResponse(s, this, a, O(s, this).slots.filter)
BaseAudioContext_createIIRFilter(s, this, a) == AudioMake(s, "IIRFilterNode", IIRFilterNode_new, <<this, [x \in {"feedforward", "feedback"} |-> IF x = "feedforward" THEN a[1] ELSE a[2]]>>)
ChannelMergerNode_new(s, this, a) ==
  LET count == AudioCount(a[2]["numberOfInputs"].value) IN
  IF count \notin 1..32 THEN WebThrow(s, "IndexSizeError")
  ELSE AudioNodeInit(s, this, [AudioNodeSlots("merger", a[1], count, 1) EXCEPT !.count = 1, !.mode = N("explicit")], <<>>, a[2])
BaseAudioContext_createChannelMerger(s, this, a) == AudioMake(s, "ChannelMergerNode", ChannelMergerNode_new, <<this, "numberOfInputs" :> a[1]>>)
ChannelSplitterNode_new(s, this, a) ==
  LET count == AudioCount(a[2]["numberOfOutputs"].value) IN
  IF count \notin 1..32 THEN WebThrow(s, "IndexSizeError")
  ELSE AudioNodeInit(s, this, [AudioNodeSlots("splitter", a[1], 1, count) EXCEPT !.count = count, !.mode = N("explicit"), !.interpretation = N("discrete")], <<>>, a[2])
BaseAudioContext_createChannelSplitter(s, this, a) == AudioMake(s, "ChannelSplitterNode", ChannelSplitterNode_new, <<this, "numberOfOutputs" :> a[1]>>)
StereoPannerNode_new(s, this, a) ==
  AudioNodeInit(s, this, [AudioNodeSlots("stereo", a[1], 1, 1) EXCEPT !.mode = N("clamped-max")], <<AudioSpec("pan", PosZero, NumFromInt(-1), OneNum)>>, a[2])
StereoPannerNode_get_pan(s, this) == AudioParamOf(s, this, "pan")
BaseAudioContext_createStereoPanner(s, this, a) == AudioMake(s, "StereoPannerNode", StereoPannerNode_new, <<this, AudioOptions(s, "StereoPannerOptions")>>)

\* WaveShaperNode (§1.31).
WaveShaperNode_new(s, this, a) ==
  LET options == a[2]
      curve == IF "curve" \in DOMAIN options THEN [i \in DOMAIN options["curve"] |-> options["curve"][i].value] \o <<>> ELSE Absent
      isShort == IF curve = Absent THEN FALSE ELSE Len(curve) < 2
  IN IF isShort THEN WebThrow(s, "InvalidStateError")
     ELSE AudioNodeInit(s, this, [curve |-> curve, array |-> Null, isCurveSet |-> curve # Absent, oversample |-> options["oversample"].value] @@ AudioNodeSlots("shaper", a[1], 1, 1), <<>>, options)
WaveShaperNode_get_curve(s, this) ==
  LET slots == O(s, this).slots
      made == StreamBufferOf(s, WaveBytes(slots.curve))
      view == StreamView(made.s, "Float32Array", made.v, 0, 4 * Len(slots.curve), 4)
  IN IF slots.curve = Absent THEN Ok(s, Null) ELSE IF slots.array # Null THEN Ok(s, slots.array) ELSE Ok(SetSlots(view.s, this, [array |-> view.v]), view.v)
WaveShaperNode_set_curve(s, this, v) ==
  LET curve == AudioNumbers(s, v) IN
  IF v = Null THEN AudioNodeChange(s, this, [curve |-> Absent, array |-> Null])
  ELSE IF Len(curve) < 2 \/ O(s, this).slots.isCurveSet THEN WebThrow(s, "InvalidStateError")
  ELSE AudioNodeChange(s, this, [curve |-> curve, array |-> Null, isCurveSet |-> TRUE])
WaveShaperNode_get_oversample(s, this) == Ok(s, Str(O(s, this).slots.oversample))
WaveShaperNode_set_oversample(s, this, v) == AudioNodeChange(s, this, [oversample |-> v.value, memory |-> Absent])
BaseAudioContext_createWaveShaper(s, this, a) == AudioMake(s, "WaveShaperNode", WaveShaperNode_new, <<this, AudioOptions(s, "WaveShaperOptions")>>)

\* ConvolverNode (§1.16), whose slot response has the samples of its buffer with their scale.
AudioResponseScale(buffer, data) ==
  LET Power(sum, channel) == IF channel = Empty THEN sum ELSE WebFold(LAMBDA t, x : NumAdd(t, NumMul(x, x)), sum, channel)
      power == MathSqrt(NumDivide(WebFold(Power, PosZero, data), NumFromInt(Len(data) * buffer.size)))
      least == StrToNum(N("0.000125"))
      scale == NumMul(NumDivide(StrToNum(N("0.00125")), IF NumIsFinite(power) THEN MathMax2(power, least) ELSE least), NumDivide(NumFromInt(44100), buffer.rate))
  IN IF Len(data) = 4 THEN NumMul(scale, WaveHalf) ELSE scale
AudioTakeResponse(s, this, buffer, isNormal) ==
  LET slots == O(s, buffer).slots
      got == AudioAcquire(s, buffer)
      scale == IF isNormal THEN AudioResponseScale(slots, got.data) ELSE OneNum
  IN IF buffer = Null THEN Ok(SetSlots(s, this, [buffer |-> Null, response |-> <<>>, memory |-> Absent]), Undefined)
     ELSE IF Len(slots.data) \notin {1, 2, 4} \/ slots.rate # O(s, AudioContextOf(s, this)).slots.rate THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(SetSlots(got.s, this, [buffer |-> buffer, memory |-> Absent, response |-> [k \in DOMAIN got.data |-> AudioScaled(got.data[k], scale)] \o <<>>]), Undefined)
AudioScaled(channel, scale) == IF channel = Empty \/ scale = OneNum THEN channel ELSE [i \in DOMAIN channel |-> NumMul(channel[i], scale)] \o <<>>
ConvolverNode_new(s, this, a) ==
  LET normalize == a[2]["disableNormalization"] = False
      r == AudioNodeInit(s, this, [buffer |-> Null, response |-> <<>>, normalize |-> Bool(normalize)] @@ [AudioNodeSlots("convolver", a[1], 1, 1) EXCEPT !.mode = N("clamped-max")], <<>>, a[2])
      taken == AudioTakeResponse(r.s, this, WebFieldOr(a[2], "buffer", Null), normalize)
  IN IF IsAbrupt(r) THEN r ELSE IF IsAbrupt(taken) THEN taken ELSE Ok(taken.s, this)
WebSlots_ConvolverNode == {"buffer", "normalize"}
ConvolverNode_set_buffer(s, this, v) == AudioTakeResponse(AudioCatchUp(s, AudioContextOf(s, this)), this, v, O(s, this).slots.normalize = True)
ConvolverNode_set_normalize(s, this, v) == Ok(SetSlots(s, this, [normalize |-> v]), Undefined)
BaseAudioContext_createConvolver(s, this, a) == AudioMake(s, "ConvolverNode", ConvolverNode_new, <<this, AudioOptions(s, "ConvolverOptions")>>)

\* DynamicsCompressorNode (§1.19).
DynamicsCompressorNode_new(s, this, a) ==
  LET options == a[2]
      isAutomatic == options["makeupGain"].type = "string"
      Spec(name, default, min, max) == AudioSteady(AudioSpec(name, default, min, max))
      specs == <<Spec("threshold", NumFromInt(-24), NumFromInt(-100), PosZero), Spec("knee", NumFromInt(30), PosZero, NumFromInt(40)), Spec("ratio", NumFromInt(12), OneNum, NumFromInt(20)),
                 Spec("attack", AudioTenth(N("0.003")), PosZero, OneNum), Spec("release", AudioTenth(N("0.25")), PosZero, OneNum), Spec("makeupGain", PosZero, AudioLeast, AudioMost)>>
      given == IF isAutomatic THEN [x \in DOMAIN options \ {"makeupGain"} |-> options[x]] ELSE options
  IN AudioNodeInit(s, this, [isAutomatic |-> isAutomatic] @@ [AudioNodeSlots("compressor", a[1], 1, 1) EXCEPT !.mode = N("clamped-max")], specs, given)
DynamicsCompressorNode_get_threshold(s, this) == AudioParamOf(s, this, "threshold")
DynamicsCompressorNode_get_knee(s, this) == AudioParamOf(s, this, "knee")
DynamicsCompressorNode_get_ratio(s, this) == AudioParamOf(s, this, "ratio")
DynamicsCompressorNode_get_attack(s, this) == AudioParamOf(s, this, "attack")
DynamicsCompressorNode_get_release(s, this) == AudioParamOf(s, this, "release")
DynamicsCompressorNode_get_makeupGain(s, this) == AudioParamOf(s, this, "makeupGain")
DynamicsCompressorNode_get_reduction(s, this) ==
  LET t == AudioCatchUp(s, AudioContextOf(s, this))
      memory == O(t, this).slots.memory
  IN Ok(t, Num(IF memory = Absent THEN PosZero ELSE MathFround(memory.reduction)))
BaseAudioContext_createDynamicsCompressor(s, this, a) == AudioMake(s, "DynamicsCompressorNode", DynamicsCompressorNode_new, <<this, AudioOptions(s, "DynamicsCompressorOptions")>>)

\* AnalyserNode (§1.8), whose memory has its last 256 blocks of one channel.
AudioIsPower(size) == size \in {32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768}
AnalyserNode_new(s, this, a) ==
  LET o == a[2]
      smoothing == o["smoothingTimeConstant"].value
      size == AudioCount(o["fftSize"].value)
  IN IF ~AudioIsPower(size) \/ ~NumLess(o["minDecibels"].value, o["maxDecibels"].value) \/ NumLess(smoothing, PosZero) \/ NumLess(OneNum, smoothing) THEN WebThrow(s, "IndexSizeError")
     ELSE AudioNodeInit(AudioPull(s, a[1], this), this, [size |-> size, least |-> o["minDecibels"].value, most |-> o["maxDecibels"].value, smoothing |-> smoothing, spectrum |-> Empty, readAt |-> -1] @@ AudioNodeSlots("analyser", a[1], 1, 1), <<>>, o)
BaseAudioContext_createAnalyser(s, this, a) == AudioMake(s, "AnalyserNode", AnalyserNode_new, <<this, AudioOptions(s, "AnalyserOptions")>>)
AnalyserNode_get_fftSize(s, this) == Ok(s, IntV(O(s, this).slots.size))
AnalyserNode_set_fftSize(s, this, v) == IF AudioIsPower(AudioCount(v.value)) THEN Ok(SetSlots(s, this, [size |-> v.value.i, spectrum |-> Empty, readAt |-> -1]), Undefined) ELSE WebThrow(s, "IndexSizeError")
AnalyserNode_get_frequencyBinCount(s, this) == Ok(s, IntV(O(s, this).slots.size \div 2))
AnalyserNode_get_minDecibels(s, this) == Ok(s, Num(O(s, this).slots.least))
AnalyserNode_get_maxDecibels(s, this) == Ok(s, Num(O(s, this).slots.most))
AnalyserNode_get_smoothingTimeConstant(s, this) == Ok(s, Num(O(s, this).slots.smoothing))
AnalyserNode_set_minDecibels(s, this, v) == IF NumLess(v.value, O(s, this).slots.most) THEN Ok(SetSlots(s, this, [least |-> v.value]), Undefined) ELSE WebThrow(s, "IndexSizeError")
AnalyserNode_set_maxDecibels(s, this, v) == IF NumLess(O(s, this).slots.least, v.value) THEN Ok(SetSlots(s, this, [most |-> v.value]), Undefined) ELSE WebThrow(s, "IndexSizeError")
AnalyserNode_set_smoothingTimeConstant(s, this, v) == IF NumLess(v.value, PosZero) \/ NumLess(OneNum, v.value) THEN WebThrow(s, "IndexSizeError") ELSE Ok(SetSlots(s, this, [smoothing |-> v.value]), Undefined)
AudioLastSamples(s, this) ==
  LET slots == O(s, this).slots
      quantum == O(s, slots.context).slots.quantum
      blocks == IF slots.memory = Absent THEN <<>> ELSE slots.memory
      needed == WaveCeiling(slots.size, quantum)
      taken == SubSeq(blocks, IntegerMax(1, Len(blocks) + 1 - needed), Len(blocks))
      all == FoldLeftSeq([i \in DOMAIN taken |-> WaveWhole(taken[i], quantum)])
  IN IF Len(all) >= slots.size THEN SubSeq(all, Len(all) + 1 - slots.size, Len(all)) ELSE WaveZeros(slots.size - Len(all)) \o all
WaveCeiling(size, unit) == (size + unit - 1) \div unit
\* Fills an array with as many of the values as fit.
AudioFill(s, array, values, isBytes) ==
  LET view == StreamViewOf(s, array)
      count == IntegerMin(Len(values), IF isBytes THEN view.length ELSE view.length \div 4)
      kept == SubSeq(values, 1, count)
  IN Ok(IF count = 0 THEN s ELSE SetBufferBytes(s, O(s, array).slots.buffer, view.offset, IF isBytes THEN kept ELSE WaveBytes(kept)), Undefined)
AudioByte(x) == IF NumIsNaN(x) \/ NumLess(x, PosZero) THEN 0 ELSE IF NumLess(NumFromInt(255), x) THEN 255 ELSE NumToInt(MathFloor(x))
AnalyserNode_getFloatTimeDomainData(s, this, a) == LET t == AudioCatchUp(s, AudioContextOf(s, this)) IN AudioFill(t, a[1], AudioLastSamples(t, this), FALSE)
AnalyserNode_getByteTimeDomainData(s, this, a) ==
  LET t == AudioCatchUp(s, AudioContextOf(s, this))
      samples == AudioLastSamples(t, this)
  IN AudioFill(t, a[1], [i \in DOMAIN samples |-> AudioByte(NumMul(NumFromInt(128), NumAdd(OneNum, samples[i])))] \o <<>>, TRUE)
\* The spectrum of the current time, which a second read in the same quantum doesn't smooth again.
AudioSpectrum(s, this) ==
  LET t == AudioCatchUp(s, AudioContextOf(s, this))
      slots == O(t, this).slots
      frame == AudioFrame(t, slots.context)
      spectrum == WaveSpectrum(AudioLastSamples(t, this), slots.spectrum, slots.smoothing)
      Decibels(x) == IF NumIsZero(x) THEN NegInf ELSE NumMul(NumFromInt(20), MathLogarithm("log10", x))
      kept == IF slots.readAt = frame THEN slots.spectrum ELSE spectrum
  IN [s |-> SetSlots(t, this, [spectrum |-> kept, readAt |-> frame]), values |-> [k \in DOMAIN kept |-> Decibels(kept[k])] \o <<>>]
AnalyserNode_getFloatFrequencyData(s, this, a) == LET got == AudioSpectrum(s, this) IN AudioFill(got.s, a[1], [k \in DOMAIN got.values |-> MathFround(got.values[k])] \o <<>>, FALSE)
AnalyserNode_getByteFrequencyData(s, this, a) ==
  LET got == AudioSpectrum(s, this)
      slots == O(s, this).slots
      scale == NumDivide(NumFromInt(255), NumSub(slots.most, slots.least))
  IN AudioFill(got.s, a[1], [k \in DOMAIN got.values |-> AudioByte(NumMul(scale, NumSub(got.values[k], slots.least)))] \o <<>>, TRUE)

\* The scheduled sources (§1.7), with the times when and until, which are Absent until a script calls start and stop.
AudioSourceSlots(kind, context) == [when |-> Absent, until |-> PosInf, hasEnded |-> FALSE] @@ AudioNodeSlots(kind, context, 0, 1)
AudioPull(s, context, node) == SetSlots(s, context, [pulled |-> Append(O(s, context).slots.pulled, node)])
AudioStart(s0, this, when, fields) ==
  LET context == AudioContextOf(s0, this)
      s == AudioCatchUp(s0, context)
  IN IF O(s, this).slots.when # Absent THEN WebThrow(s, "InvalidStateError")
     ELSE IF AudioBadTime(when) THEN AudioRangeError(s) ELSE Ok(AudioWake(AudioPull(SetSlots(s, this, [when |-> MathMax2(when, AudioNow(s, context))] @@ fields), context, this), context), Undefined)
AudioScheduledSourceNode_start(s, this, a) == AudioStart(s, this, a[1].value, <<>>)
AudioScheduledSourceNode_stop(s0, this, a) ==
  LET context == AudioContextOf(s0, this)
      s == AudioCatchUp(s0, context)
      slots == O(s, this).slots
  IN IF slots.when = Absent THEN WebThrow(s, "InvalidStateError") ELSE IF AudioBadTime(a[1].value) THEN AudioRangeError(s)
     ELSE Ok(IF slots.hasEnded THEN s ELSE AudioWake(SetSlots(s, this, [until |-> MathMax2(a[1].value, AudioNow(s, context))]), context), Undefined)
ConstantSourceNode_new(s, this, a) == AudioNodeInit(s, this, AudioSourceSlots("constant", a[1]), <<AudioWide("offset", OneNum)>>, a[2])
ConstantSourceNode_get_offset(s, this) == AudioParamOf(s, this, "offset")
BaseAudioContext_createConstantSource(s, this, a) == AudioMake(s, "ConstantSourceNode", ConstantSourceNode_new, <<this, AudioOptions(s, "ConstantSourceOptions")>>)
OscillatorNode_new(s, this, a) ==
  LET o == a[2]
      half == AudioHalfRate(s, a[1])
      wave == WebFieldOr(o, "periodicWave", Null)
      type == IF wave = Null THEN o["type"].value ELSE N("custom")
      r == AudioNodeInit(s, this, [type |-> type, wave |-> wave] @@ AudioSourceSlots("oscillator", a[1]), <<AudioSpec("frequency", NumFromInt(440), NumNeg(half), half), AudioDetune(PosZero)>>, o)
  IN IF wave = Null /\ type = N("custom") THEN WebThrow(s, "InvalidStateError") ELSE r
OscillatorNode_get_frequency(s, this) == AudioParamOf(s, this, "frequency")
OscillatorNode_get_detune(s, this) == AudioParamOf(s, this, "detune")
OscillatorNode_get_type(s, this) == Ok(s, Str(O(s, this).slots.type))
OscillatorNode_set_type(s, this, v) == IF v.value = N("custom") THEN IF O(s, this).slots.type = v.value THEN Ok(s, Undefined) ELSE WebThrow(s, "InvalidStateError") ELSE AudioNodeChange(s, this, [type |-> v.value, wave |-> Null])
OscillatorNode_setPeriodicWave(s, this, a) == AudioNodeChange(s, this, [type |-> N("custom"), wave |-> a[1]])
BaseAudioContext_createOscillator(s, this, a) == AudioMake(s, "OscillatorNode", OscillatorNode_new, <<this, AudioOptions(s, "OscillatorOptions")>>)
\* PeriodicWave (§1.28), with the coefficients and the peak that its slot wave has.
PeriodicWave_new(s, this, a) ==
  LET o == a[2]
      Knows(name) == name \in DOMAIN o
      Read(name) == [i \in DOMAIN o[name] |-> o[name][i].value] \o <<>>
      real == IF Knows("real") THEN Read("real") ELSE IF Knows("imag") THEN WaveZeros(Len(o["imag"])) ELSE WaveZeros(2)
      imag == IF Knows("imag") THEN Read("imag") ELSE IF Knows("real") THEN WaveZeros(Len(o["real"])) ELSE WaveSine
      Start(list) == [list EXCEPT ![1] = PosZero]
      isPlain == \A i \in DOMAIN real : i = 1 \/ NumIsZero(real[i])
      peak == IF o["disableNormalization"] = True THEN OneNum ELSE WavePeak(Start(real), Start(imag))
  IN IF Len(real) # Len(imag) \/ Len(real) < 2 THEN WebThrow(s, "IndexSizeError")
     ELSE Ok(SetSlots(s, this, [context |-> a[1], wave |-> [real |-> IF isPlain THEN <<>> ELSE Start(real), imag |-> Start(imag), peak |-> IF NumIsZero(peak) THEN OneNum ELSE peak]]), this)
BaseAudioContext_createPeriodicWave(s, this, a) ==
  AudioMake(s, "PeriodicWave", PeriodicWave_new, <<this, [x \in {"real", "imag", "disableNormalization"} |-> CASE x = "real" -> a[1] [] x = "imag" -> a[2] [] OTHER -> a[3]["disableNormalization"]]>>)
AudioWaveOf(s, slots) ==
  CASE slots.wave # Null -> O(s, slots.wave).slots.wave
    [] slots.type = N("sine") -> [real |-> <<>>, imag |-> WaveSine, peak |-> OneNum]
    [] slots.type = N("square") -> [real |-> <<>>, imag |-> WaveSquare, peak |-> WaveSquarePeak]
    [] slots.type = N("sawtooth") -> [real |-> <<>>, imag |-> WaveSaw, peak |-> WaveSawPeak]
    [] OTHER -> [real |-> <<>>, imag |-> WaveTriangle, peak |-> WaveTrianglePeak]

\* AudioBufferSourceNode (§1.9), whose slot sound has the samples of its buffer once it plays them.
AudioBufferSourceNode_new(s, this, a) ==
  LET o == a[2]
      specs == <<AudioSteady(AudioWide("playbackRate", OneNum)), AudioSteady(AudioWide("detune", PosZero))>>
      buffer == WebFieldOr(o, "buffer", Null)
      slots == [buffer |-> buffer, isBufferSet |-> buffer # Null, sound |-> Absent, loop |-> o["loop"], loopStart |-> o["loopStart"], loopEnd |-> o["loopEnd"], offset |-> PosZero, duration |-> PosInf]
  IN AudioNodeInit(s, this, slots @@ AudioSourceSlots("buffer", a[1]), specs, o)
WebSlots_AudioBufferSourceNode == {"buffer", "loop", "loopStart", "loopEnd"}
AudioBufferSourceNode_get_playbackRate(s, this) == AudioParamOf(s, this, "playbackRate")
AudioBufferSourceNode_get_detune(s, this) == AudioParamOf(s, this, "detune")
AudioTakeSound(s, this, buffer) ==
  LET got == AudioAcquire(s, buffer) IN IF buffer = Null THEN s ELSE SetSlots(got.s, this, [sound |-> [data |-> got.data, size |-> IF got.data = <<>> THEN 0 ELSE O(s, buffer).slots.size, rate |-> O(s, buffer).slots.rate]])
AudioBufferSourceNode_set_buffer(s0, this, v) ==
  LET s == AudioCatchUp(s0, AudioContextOf(s0, this))
      slots == O(s, this).slots
      s1 == SetSlots(s, this, [buffer |-> v, sound |-> Absent, isBufferSet |-> slots.isBufferSet \/ v # Null])
  IN IF v # Null /\ slots.isBufferSet THEN WebThrow(s, "InvalidStateError") ELSE Ok(IF slots.when = Absent THEN s1 ELSE AudioWake(AudioTakeSound(s1, this, v), slots.context), Undefined)
AudioBufferSourceNode_set_loop(s, this, v) == AudioNodeChange(s, this, [loop |-> v])
AudioBufferSourceNode_set_loopStart(s, this, v) == AudioNodeChange(s, this, [loopStart |-> v])
AudioBufferSourceNode_set_loopEnd(s, this, v) == AudioNodeChange(s, this, [loopEnd |-> v])
AudioBufferSourceNode_start(s, this, a) ==
  LET offset == IF a[2] = Absent THEN PosZero ELSE a[2].value
      duration == IF a[3] = Absent THEN PosInf ELSE a[3].value
      buffer == O(s, this).slots.buffer
  IN IF O(s, this).slots.when # Absent THEN WebThrow(s, "InvalidStateError")
     ELSE IF AudioBadTime(offset) \/ AudioBadTime(duration) \/ AudioBadTime(a[1].value) THEN AudioRangeError(s)
     ELSE AudioStart(AudioTakeSound(s, this, buffer), this, a[1].value, [offset |-> offset, duration |-> duration])
BaseAudioContext_createBufferSource(s, this, a) == AudioMake(s, "AudioBufferSourceNode", AudioBufferSourceNode_new, <<this, AudioOptions(s, "AudioBufferSourceOptions")>>)

\* PannerNode and AudioListener (§1.27 and §1.11).
AudioPlace(name) == AudioWide(name, PosZero)
PannerNode_new(s, this, a) ==
  LET o == a[2]
      Value(name) == o[name].value
      specs == <<AudioPlace("positionX"), AudioPlace("positionY"), AudioPlace("positionZ"), AudioWide("orientationX", OneNum), AudioPlace("orientationY"), AudioPlace("orientationZ")>>
      slots == [x \in {"refDistance", "maxDistance", "rolloffFactor", "coneInnerAngle", "coneOuterAngle", "coneOuterGain", "panningModel", "distanceModel"} |-> o[x]]
      isBad == NumLess(Value("refDistance"), PosZero) \/ ~NumLess(PosZero, Value("maxDistance")) \/ NumLess(Value("rolloffFactor"), PosZero)
      isLoud == NumLess(Value("coneOuterGain"), PosZero) \/ NumLess(OneNum, Value("coneOuterGain"))
  IN IF isBad THEN AudioRangeError(s) ELSE IF isLoud THEN WebThrow(s, "InvalidStateError")
     ELSE AudioNodeInit(s, this, slots @@ [AudioNodeSlots("panner", a[1], 1, 1) EXCEPT !.mode = N("clamped-max")], specs, o)
WebSlots_PannerNode == {"refDistance", "maxDistance", "rolloffFactor", "coneInnerAngle", "coneOuterAngle", "coneOuterGain", "panningModel", "distanceModel"}
PannerNode_get_positionX(s, this) == AudioParamOf(s, this, "positionX")
PannerNode_get_positionY(s, this) == AudioParamOf(s, this, "positionY")
PannerNode_get_positionZ(s, this) == AudioParamOf(s, this, "positionZ")
PannerNode_get_orientationX(s, this) == AudioParamOf(s, this, "orientationX")
PannerNode_get_orientationY(s, this) == AudioParamOf(s, this, "orientationY")
PannerNode_get_orientationZ(s, this) == AudioParamOf(s, this, "orientationZ")
PannerNode_set_panningModel(s, this, v) == AudioNodeChange(s, this, [panningModel |-> v])
PannerNode_set_distanceModel(s, this, v) == AudioNodeChange(s, this, [distanceModel |-> v])
PannerNode_set_refDistance(s, this, v) == IF NumLess(v.value, PosZero) THEN AudioRangeError(s) ELSE AudioNodeChange(s, this, [refDistance |-> v])
PannerNode_set_maxDistance(s, this, v) == IF ~NumLess(PosZero, v.value) THEN AudioRangeError(s) ELSE AudioNodeChange(s, this, [maxDistance |-> v])
PannerNode_set_rolloffFactor(s, this, v) == IF NumLess(v.value, PosZero) THEN AudioRangeError(s) ELSE AudioNodeChange(s, this, [rolloffFactor |-> v])
PannerNode_set_coneInnerAngle(s, this, v) == AudioNodeChange(s, this, [coneInnerAngle |-> v])
PannerNode_set_coneOuterAngle(s, this, v) == AudioNodeChange(s, this, [coneOuterAngle |-> v])
PannerNode_set_coneOuterGain(s, this, v) == IF NumLess(v.value, PosZero) \/ NumLess(OneNum, v.value) THEN WebThrow(s, "InvalidStateError") ELSE AudioNodeChange(s, this, [coneOuterGain |-> v])
AudioSetAll(s, this, names, a) ==
  WebFold(LAMBDA r, i : IF IsAbrupt(r) THEN r ELSE AudioParam_set_value(r.s, O(s, this).slots.params[names[i]], a[i]), Ok(s, Undefined), [i \in DOMAIN names |-> i])
PannerNode_setPosition(s, this, a) == AudioSetAll(s, this, <<"positionX", "positionY", "positionZ">>, a)
PannerNode_setOrientation(s, this, a) == AudioSetAll(s, this, <<"orientationX", "orientationY", "orientationZ">>, a)
BaseAudioContext_createPanner(s, this, a) == AudioMake(s, "PannerNode", PannerNode_new, <<this, AudioOptions(s, "PannerOptions")>>)
AudioListenerMake(s, context) ==
  LET made == WebAlloc(s, "AudioListener", [context |-> context])
      specs == <<AudioPlace("positionX"), AudioPlace("positionY"), AudioPlace("positionZ"), AudioPlace("forwardX"), AudioPlace("forwardY"), AudioWide("forwardZ", NumFromInt(-1)), AudioPlace("upX"), AudioWide("upY", OneNum), AudioPlace("upZ")>>
      done == AudioParamsMake(made.s, made.v, context, specs, <<>>)
  IN [s |-> SetSlots(done.s, made.v, [params |-> done.params]), v |-> made.v]
AudioListener_get_positionX(s, this) == AudioParamOf(s, this, "positionX")
AudioListener_get_positionY(s, this) == AudioParamOf(s, this, "positionY")
AudioListener_get_positionZ(s, this) == AudioParamOf(s, this, "positionZ")
AudioListener_get_forwardX(s, this) == AudioParamOf(s, this, "forwardX")
AudioListener_get_forwardY(s, this) == AudioParamOf(s, this, "forwardY")
AudioListener_get_forwardZ(s, this) == AudioParamOf(s, this, "forwardZ")
AudioListener_get_upX(s, this) == AudioParamOf(s, this, "upX")
AudioListener_get_upY(s, this) == AudioParamOf(s, this, "upY")
AudioListener_get_upZ(s, this) == AudioParamOf(s, this, "upZ")
AudioListener_setPosition(s, this, a) == AudioSetAll(s, this, <<"positionX", "positionY", "positionZ">>, a)
AudioListener_setOrientation(s, this, a) == AudioSetAll(s, this, <<"forwardX", "forwardY", "forwardZ", "upX", "upY", "upZ">>, a)

\* ScriptProcessorNode (§1.29), whose memory has the blocks of the input that it hasn't told and the ones that it plays.
BaseAudioContext_createScriptProcessor(s, this, a) ==
  LET quantum == O(s, this).slots.quantum
      size == IF ~NumIsZero(a[1].value) THEN AudioCount(a[1].value) ELSE IF quantum > 2048 THEN quantum ELSE 2048
      inputs == AudioCount(a[2].value)
      outputs == AudioCount(a[3].value)
      made == WebAlloc(s, "ScriptProcessorNode", <<>>)
      slots == [size |-> size, plays |-> outputs] @@ [AudioNodeSlots("script", this, 1, 1) EXCEPT !.count = IF inputs = 0 THEN 1 ELSE inputs, !.mode = N("explicit")]
  IN IF size \notin {256, 512, 1024, 2048, 4096, 8192, 16384} \/ inputs + outputs = 0 THEN WebThrow(s, "IndexSizeError")
     ELSE IF inputs > 32 \/ outputs > 32 \/ size % quantum # 0 THEN WebThrow(s, "NotSupportedError")
     ELSE AudioNodeInit(AudioPull(made.s, this, made.v), made.v, [takes |-> inputs] @@ slots, <<>>, <<>>)
ScriptProcessorNode_get_bufferSize(s, this) == Ok(s, IntV(O(s, this).slots.size))
AudioProcessingEvent_new(s, this, a) == WebEventNew(s, this, a)
AudioProcessingEvent_get_playbackTime(s, this) == WebEventGet(s, this, "playbackTime", Null)
AudioProcessingEvent_get_inputBuffer(s, this) == WebEventGet(s, this, "inputBuffer", Null)
AudioProcessingEvent_get_outputBuffer(s, this) == WebEventGet(s, this, "outputBuffer", Null)

\* AudioDestinationNode (§1.10). The host's device plays two channels.
AudioMostChannels == 2
AudioDestinationNode_get_maxChannelCount(s, this) ==
  LET slots == O(s, this).slots IN Ok(s, IntV(IF O(s, slots.context).slots.isOffline THEN slots.count ELSE AudioMostChannels))
