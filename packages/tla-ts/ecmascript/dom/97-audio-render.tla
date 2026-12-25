\* The rendering of an audio graph (§2.4). A plan has an entry for each node that can affect the destination or that a
\* script can observe, in an order in which each one comes after the nodes that feed it. feeds in an entry has pairs of the
\* place of an entry and an output. A run is what the quanta before the current one left: s, the outputs outs and flags lives
\* of the entries in the current quantum, their memories, and sums, what the destination got in each quantum.
AudioFeedNodes(list) == [i \in DOMAIN list |-> list[i][1]]
AudioParamsOf(s, node) == LET params == O(s, node).slots.params IN [name \in DOMAIN params |-> O(s, params[name]).slots]
AudioListenerParams(s, node) == O(s, O(s, O(s, node).slots.context).slots.listener).slots.params
AudioAllParams(s, node) ==
  LET own == AudioParamsOf(s, node)
      heard == AudioListenerParams(s, node)
      all == own @@ [name \in {"L" \o x : x \in DOMAIN heard} |-> O(s, heard[CHOOSE x \in DOMAIN heard : "L" \o x = name]).slots]
      isFlat == O(s, node).slots.panningModel.value = N("HRTF")
  IN IF O(s, node).slots.kind # "panner" THEN own ELSE IF isFlat THEN [name \in DOMAIN all |-> [all[name] EXCEPT !.isSteady = TRUE]] ELSE all
AudioParamFeeds(s, node) == LET params == AudioAllParams(s, node) IN FoldLeftSeq([i \in 1..Cardinality(DOMAIN params) |-> AudioFeedNodes(params[SetToSeqFrom(DOMAIN params, <<>>)[i]].feeds)])
AudioInputFeeds(s, node) == LET feeds == O(s, node).slots.feeds IN FoldLeftSeq([i \in DOMAIN feeds |-> AudioFeedNodes(feeds[i])])
\* The nodes that feed the ones of a list, after them.
AudioReached(s, list, i, seen) ==
  IF i > Len(list) THEN list ELSE
  LET fresh == WebFold(LAMBDA acc, node : IF node.id \in seen \/ node \in Range(acc) THEN acc ELSE Append(acc, node), <<>>, AudioInputFeeds(s, list[i]) \o AudioParamFeeds(s, list[i])) IN
  AudioReached(s, list \o fresh, i + 1, seen \cup {fresh[j].id : j \in DOMAIN fresh})
\* Whether a node feeds itself over the nodes that needs gives for each number.
AudioLoops(needs, id, found, seen) ==
  LET next == (UNION {needs[one] : one \in found}) \ seen IN
  IF id \in next THEN TRUE ELSE IF next = {} THEN FALSE ELSE AudioLoops(needs, id, next, seen \cup next)
AudioVisit(needs, acc, id) ==
  IF id \in acc.seen THEN acc ELSE
  LET done == WebFold(LAMBDA t, one : AudioVisit(needs, t, one), [acc EXCEPT !.seen = @ \cup {id}], SetToSeqFrom(needs[id], <<>>)) IN [done EXCEPT !.order = Append(@, id)]
AudioPlan(s, context) ==
  LET c == O(s, context).slots
      nodes == AudioReached(s, <<c.destination>> \o c.pulled, 1, {c.destination.id} \cup {c.pulled[i].id : i \in DOMAIN c.pulled})
      ids == {nodes[i].id : i \in DOMAIN nodes}
      Ids(list) == {list[i].id : i \in DOMAIN list}
      all == [id \in ids |-> Ids(AudioInputFeeds(s, Obj(id))) \cup Ids(AudioParamFeeds(s, Obj(id)))] @@ <<>>
      looped == {id \in ids : O(s, Obj(id)).slots.kind = "delay" /\ AudioLoops(all, id, {id}, {})}
      needs == [id \in ids |-> IF id \in looped THEN Ids(AudioParamFeeds(s, Obj(id))) ELSE all[id]] @@ <<>>
      order == WebFold(LAMBDA acc, id : AudioVisit(needs, acc, id), [order |-> <<>>, seen |-> {}], SetToSeqFrom(looped, <<>>) \o [i \in DOMAIN nodes |-> nodes[i].id]).order
      mayLoop == \E i \in DOMAIN order : \E id \in needs[order[i]] : \A j \in 1..(i - 1) : order[j] # id
      place == [id \in ids |-> CHOOSE i \in DOMAIN order : order[i] = id] @@ <<>>
      Pairs(list) == [i \in DOMAIN list |-> <<place[list[i][1].id], list[i][2]>>] \o <<>>
      Param(slots) == [events |-> AudioSettled(slots.events, slots.base), base |-> slots.base, default |-> slots.defaultValue, least |-> slots.minValue, most |-> slots.maxValue, isSteady |-> slots.isSteady, feeds |-> Pairs(slots.feeds)]
      Entry(id) ==
        LET slots == O(s, Obj(id)).slots
            params == AudioAllParams(s, Obj(id))
        IN [node |-> Obj(id), slots |-> slots, kind |-> IF mayLoop /\ AudioLoops(needs, id, {id}, {}) THEN "muted" ELSE slots.kind, isLooped |-> id \in looped,
            feeds |-> [i \in DOMAIN slots.feeds |-> Pairs(slots.feeds[i])] \o <<>>, params |-> [name \in DOMAIN params |-> Param(params[name])] @@ <<>>,
            wave |-> IF slots.kind = "oscillator" THEN AudioWaveOf(s, slots) ELSE Absent,
            heard |-> IF slots.kind \in {"stream", "element"} THEN AudioHeard(s, context, slots, place) ELSE Absent]
  IN [i \in DOMAIN order |-> Entry(order[i])] \o <<>>

\* The mixed input (§4) that some pairs give in the current quantum, as [stream, isLive].
AudioMixed(run, pairs, count, mode, isSpeakers) ==
  LET streams == [i \in DOMAIN pairs |-> run.outs[pairs[i][1]][pairs[i][2]]] \o <<>>
      most == WebFold(LAMBDA t, stream : IntegerMax(t, Len(stream)), 1, streams)
      size == CASE mode = N("max") -> most [] mode = N("explicit") -> count [] OTHER -> IntegerMin(most, count)
  IN [stream |-> IF pairs = <<>> THEN WaveSilence(IF mode = N("explicit") THEN count ELSE 1) ELSE WaveSummed(streams, size, isSpeakers), isLive |-> \E i \in DOMAIN pairs : run.lives[pairs[i][1]]]
AudioInput(run, entry, i) == AudioMixed(run, entry.feeds[i], entry.slots.count, entry.slots.mode, entry.slots.interpretation = N("speakers"))
AudioTimeline(run, param, rate, quantum) ==
  LET line == WaveLine(param.events, param.base, run.frame, rate, IF param.isSteady THEN 1 ELSE quantum)
      input == IF param.feeds = <<>> THEN Empty ELSE AudioMixed(run, param.feeds, 1, N("explicit"), TRUE).stream[1]
  IN WaveParam(line, IF param.isSteady /\ input # Empty THEN <<input[1]>> ELSE input, param.least, param.most, param.default)
AudioDone(outs, memory, isLive) == [outs |-> outs, memory |-> memory, isLive |-> isLive]
AudioIdle(entry, memory) == AudioDone(Repeat(<<Empty>>, entry.slots.outputs) \o <<>>, memory, FALSE)
AudioIsTiny(x) == NumLess(NumAbs(x), NumExp(NumFromInt(2), NumFromInt(-126)))
\* What one entry gives for a quantum.
AudioStep(run, entry, memory, rate, quantum) ==
  LET slots == entry.slots
      in == IF entry.isLooped THEN [stream |-> <<Empty>>, isLive |-> FALSE] ELSE AudioInput(run, entry, 1)
      Param(name) == AudioTimeline(run, entry.params[name], rate, quantum)
  IN CASE entry.kind = "gain" -> IF ~in.isLive THEN AudioIdle(entry, memory) ELSE LET gains == Param("gain") IN AudioDone(<<[k \in DOMAIN in.stream |-> WaveScaled(in.stream[k], gains)] \o <<>>>>, memory, TRUE)
       [] entry.kind = "destination" -> AudioDone(<<in.stream>>, in.stream, in.isLive)
       [] entry.kind = "delay" -> AudioDelay(entry, in, rate, Param("delayTime"), memory, quantum)
       [] entry.kind \in {"biquad", "iir"} -> AudioFilter(entry, in, IF entry.kind = "iir" THEN <<slots.filter>> ELSE AudioFilters(slots.type, Param("frequency"), Param("detune"), Param("Q"), Param("gain"), rate), memory, quantum)
       [] entry.kind = "merger" ->
            LET all == [i \in DOMAIN entry.feeds |-> AudioInput(run, entry, i)] \o <<>> IN
            IF \A i \in DOMAIN all : ~all[i].isLive THEN AudioIdle(entry, memory) ELSE AudioDone(<<[i \in DOMAIN all |-> all[i].stream[1]] \o <<>>>>, memory, TRUE)
       [] entry.kind = "splitter" -> IF in.isLive THEN AudioDone([i \in 1..slots.outputs |-> <<in.stream[i]>>] \o <<>>, memory, TRUE) ELSE AudioIdle(entry, memory)
       [] entry.kind = "stereo" -> IF in.isLive THEN LET pans == Param("pan") IN AudioDone(<<WavePanned(in.stream, [i \in DOMAIN pans |-> AudioPanGain(pans[i], Len(in.stream) = 1)] \o <<>>, quantum)>>, memory, TRUE) ELSE AudioIdle(entry, memory)
       [] entry.kind = "panner" -> IF in.isLive THEN AudioDone(<<AudioSpatial(entry, in.stream, [name \in DOMAIN entry.params |-> Param(name)] @@ <<>>, rate, quantum)>>, memory, TRUE) ELSE AudioIdle(entry, memory)
       [] entry.kind = "shaper" -> AudioShape(entry, in, memory, quantum)
       [] entry.kind = "convolver" -> AudioConvolve(entry, in, memory, quantum)
       [] entry.kind = "compressor" -> AudioCompress(entry, in, [name \in DOMAIN entry.params |-> Param(name)[1]] @@ <<>>, memory, rate, quantum)
       [] entry.kind = "analyser" ->
            LET kept == IF memory = Absent THEN <<>> ELSE memory
                most == WaveCeiling(32768, quantum)
            IN AudioDone(<<in.stream>>, Append(SubSeq(kept, IntegerMax(1, Len(kept) + 2 - most), Len(kept)), WaveMixed(in.stream, 1, TRUE)[1]), in.isLive)
       [] entry.kind \in {"constant", "oscillator", "buffer"} -> AudioPlay(run, entry, Param, memory, rate, quantum)
       [] entry.kind \in {"stream", "element"} -> AudioHear(run, entry, quantum)
       [] entry.kind = "output" -> AudioWrite(run, in, memory, quantum)
       [] entry.kind = "worklet" -> AudioProcess(run, entry, memory, rate, quantum)
       [] entry.kind = "script" -> AudioScript(run, entry, in, memory, quantum)
       [] OTHER -> AudioIdle(entry, memory)

AudioDelay(entry, in, rate, times, memory, quantum) ==
  LET kept == IF memory = Absent THEN [blocks |-> <<>>, idle |-> 1] ELSE memory
      size == IF in.isLive \/ kept.blocks = <<>> THEN Len(in.stream) ELSE Len(kept.blocks[1])
      Fit(stream) == WaveMixed(stream, size, entry.slots.interpretation = N("speakers"))
      most == NumToInt(MathCeil(NumDivide(NumMul(entry.slots.most, rate), NumFromInt(quantum)))) + 2
      old == IF kept.blocks = <<>> THEN <<>> ELSE IF Len(kept.blocks[1]) = size THEN kept.blocks ELSE [i \in DOMAIN kept.blocks |-> Fit(kept.blocks[i])] \o <<>>
      now == IF entry.isLooped THEN WaveSilence(size) ELSE Fit(in.stream)
      blocks == Append(SubSeq(old, IntegerMax(1, Len(old) + 2 - most), Len(old)), now)
      least == IF entry.isLooped THEN NumFromInt(quantum) ELSE PosZero
      delays == [i \in DOMAIN times |-> MathMax2(least, NumMul(times[i], rate))] \o <<>>
      longest == WebFold(LAMBDA t, x : MathMax2(t, x), PosZero, delays)
      idle == IF in.isLive THEN 0 ELSE kept.idle + 1
      isLive == IF kept.blocks = <<>> /\ ~in.isLive THEN FALSE ELSE NumLess(NumFromInt((idle - 1) * quantum), longest)
      stream == [k \in 1..size |-> WaveDelayed(blocks, k, delays, quantum)] \o <<>>
  IN IF ~isLive /\ ~entry.isLooped THEN AudioIdle(entry, Absent)
     ELSE AudioDone(<<IF isLive THEN stream ELSE <<Empty>>>>, [blocks |-> blocks, idle |-> idle], isLive)
\* Puts into a delay of a cycle what its input got in the quantum.
AudioDelayFed(run, entry, memory) ==
  LET in == AudioInput(run, entry, 1)
      last == Len(memory.blocks)
      size == IF in.isLive THEN Len(in.stream) ELSE Len(memory.blocks[last])
      isSpeakers == entry.slots.interpretation = N("speakers")
      blocks == IF size = Len(memory.blocks[last]) THEN memory.blocks ELSE [i \in DOMAIN memory.blocks |-> WaveMixed(memory.blocks[i], size, isSpeakers)] \o <<>>
  IN [blocks |-> [blocks EXCEPT ![last] = WaveMixed(in.stream, size, isSpeakers)], idle |-> IF in.isLive THEN 0 ELSE memory.idle]

AudioFilters(type, freqs, detunes, qs, gains, rate) ==
  LET count == WebFold(LAMBDA t, list : IntegerMax(t, Len(list)), 1, <<freqs, detunes, qs, gains>>) IN
  [i \in 1..count |-> AudioBiquad(type, WaveOf(freqs, i), WaveOf(detunes, i), WaveOf(qs, i), WaveOf(gains, i), rate)] \o <<>>
AudioFilter(entry, in, filters, memory, quantum) ==
  LET order == IntegerMax(Len(filters[1][1]), Len(filters[1][2])) - 1
      kept == IF memory = Absent THEN <<>> ELSE memory
      isRest == \A k \in DOMAIN kept : \A part \in {1, 2} : \A i \in DOMAIN kept[k][part] : AudioIsTiny(kept[k][part][i])
      size == IF in.isLive THEN Len(in.stream) ELSE Len(kept)
      done == [k \in 1..size |-> WaveFiltered(IF k <= Len(in.stream) THEN in.stream[k] ELSE Empty, filters, quantum, IF k <= Len(kept) THEN kept[k] ELSE <<WaveZeros(order), WaveZeros(order)>>)] \o <<>>
  IN IF ~in.isLive /\ isRest THEN AudioIdle(entry, Absent) ELSE AudioDone(<<[k \in DOMAIN done |-> done[k][1]] \o <<>>>>, [k \in DOMAIN done |-> done[k][2]] \o <<>>, TRUE)

\* The gains of a pan from -1 to 1.
AudioPanGain(pan, isMono) ==
  LET isLeft == ~NumLess(PosZero, pan)
      x == IF isMono THEN NumMul(NumAdd(pan, OneNum), WaveHalf) ELSE IF isLeft THEN NumAdd(pan, OneNum) ELSE pan
      angle == NumMul(NumMul(x, MatrixPi), WaveHalf)
  IN <<MathCos(angle), MathSin(angle), isLeft>>
AudioDot(a, b) == NumAdd(NumAdd(NumMul(a[1], b[1]), NumMul(a[2], b[2])), NumMul(a[3], b[3]))
AudioLength(a) == MathHypot(<<a[1], a[2], a[3]>>)
AudioLess(a, b) == <<NumSub(a[1], b[1]), NumSub(a[2], b[2]), NumSub(a[3], b[3])>>
AudioTimes(a, x) == <<NumMul(a[1], x), NumMul(a[2], x), NumMul(a[3], x)>>
AudioUnit(a) == LET size == AudioLength(a) IN IF NumIsZero(size) THEN a ELSE <<NumDivide(a[1], size), NumDivide(a[2], size), NumDivide(a[3], size)>>
AudioCross(a, b) == <<NumSub(NumMul(a[2], b[3]), NumMul(a[3], b[2])), NumSub(NumMul(a[3], b[1]), NumMul(a[1], b[3])), NumSub(NumMul(a[1], b[2]), NumMul(a[2], b[1]))>>
AudioAngle(cos) == NumDivide(NumMul(NumFromInt(180), MathAcos(WaveLimit(cos, NumFromInt(-1), OneNum))), MatrixPi)
\* The azimuth of a source (§6.2), in degrees from -180 to 180.
AudioAzimuth(source, listener, forward, up) ==
  LET toward == AudioUnit(AudioLess(source, listener))
      right == AudioCross(forward, up)
      side == AudioUnit(right)
      ahead == AudioUnit(forward)
      above == AudioCross(side, ahead)
      flat == AudioUnit(AudioLess(toward, AudioTimes(above, AudioDot(toward, above))))
      raw == AudioAngle(AudioDot(flat, side))
      turned == IF NumLess(AudioDot(flat, ahead), PosZero) THEN NumSub(NumFromInt(360), raw) ELSE raw
  IN IF NumIsZero(AudioLength(toward)) \/ NumIsZero(AudioLength(right)) THEN PosZero
     ELSE IF ~NumLess(NumFromInt(270), turned) THEN NumSub(NumFromInt(90), turned) ELSE NumSub(NumFromInt(450), turned)
AudioDistanceGain(slots, distance) ==
  LET model == slots.distanceModel.value
      ref == slots.refDistance.value
      far == slots.maxDistance.value
      roll == IF model = N("linear") THEN WaveLimit(slots.rolloffFactor.value, PosZero, OneNum) ELSE slots.rolloffFactor.value
      near == MathMin2(ref, far)
      last == MathMax2(ref, far)
  IN CASE model = N("linear") -> IF near = last THEN NumSub(OneNum, roll) ELSE NumSub(OneNum, NumDivide(NumMul(roll, NumSub(WaveLimit(distance, near, last), near)), NumSub(last, near)))
       [] NumIsZero(ref) -> PosZero
       [] model = N("inverse") -> NumDivide(ref, NumAdd(ref, NumMul(roll, NumSub(MathMax2(distance, ref), ref))))
       [] OTHER -> NumExp(NumDivide(MathMax2(distance, ref), ref), NumNeg(roll))
AudioConeGain(slots, facing, source, listener) ==
  LET inner == NumMul(NumAbs(slots.coneInnerAngle.value), WaveHalf)
      outer == NumMul(NumAbs(slots.coneOuterAngle.value), WaveHalf)
      full == NumFromInt(180)
      angle == AudioAngle(AudioDot(AudioUnit(AudioLess(listener, source)), AudioUnit(facing)))
      x == NumDivide(NumSub(angle, inner), NumSub(outer, inner))
      least == slots.coneOuterGain.value
  IN CASE NumIsZero(AudioLength(facing)) \/ (slots.coneInnerAngle.value = NumFromInt(360) /\ slots.coneOuterAngle.value = NumFromInt(360)) -> OneNum
       [] ~NumLess(inner, angle) -> OneNum
       [] ~NumLess(angle, outer) -> least
       [] OTHER -> NumAdd(NumSub(OneNum, x), NumMul(least, x))
\* A panner's output. The host has no measured head, so its HRTF model pans as equalpower does.
AudioSpatial(entry, stream, values, rate, quantum) ==
  LET slots == entry.slots
      isSteady == \A name \in DOMAIN values : Len(values[name]) = 1
      At(name, i) == WaveOf(values[name], i)
      Point(x, y, z, i) == <<At(x, i), At(y, i), At(z, i)>>
      Gain(i) ==
        LET source == Point("positionX", "positionY", "positionZ", i)
            listener == Point("LpositionX", "LpositionY", "LpositionZ", i)
            raw == AudioAzimuth(source, listener, Point("LforwardX", "LforwardY", "LforwardZ", i), Point("LupX", "LupY", "LupZ", i))
            quarter == NumFromInt(90)
            half == NumFromInt(180)
            azimuth == CASE NumLess(raw, NumNeg(quarter)) -> NumSub(NumNeg(half), raw) [] NumLess(quarter, raw) -> NumSub(half, raw) [] OTHER -> raw
            total == NumMul(AudioConeGain(slots, Point("orientationX", "orientationY", "orientationZ", i), source, listener), AudioDistanceGain(slots, AudioLength(AudioLess(source, listener))))
        IN <<AudioPanGain(NumDivide(azimuth, quarter), Len(stream) = 1), total>>
      gains == [i \in 1..(IF isSteady THEN 1 ELSE quantum) |-> Gain(i)] \o <<>>
      panned == WavePanned(stream, [i \in DOMAIN gains |-> gains[i][1]] \o <<>>, quantum)
      totals == [i \in DOMAIN gains |-> gains[i][2]] \o <<>>
  IN <<WaveScaled(panned[1], totals), WaveScaled(panned[2], totals)>>

\* A shaper runs its curve at two or four times the rate when it oversamples.
AudioShape(entry, in, memory, quantum) ==
  LET curve == entry.slots.curve
      times == CASE entry.slots.oversample = N("2x") -> 1 [] entry.slots.oversample = N("4x") -> 2 [] OTHER -> 0
      kept == IF memory = Absent THEN <<>> ELSE memory
      Start == Repeat(WaveBandStart, 2 * times) \o <<>>
      Up(acc, level) == LET r == WaveFaster(acc.x, acc.count, acc.memory[level]) IN [x |-> r[1], count |-> 2 * acc.count, memory |-> [acc.memory EXCEPT ![level] = r[2]]]
      Down(acc, level) == LET r == WaveSlower(acc.x, acc.count \div 2, acc.memory[level]) IN [x |-> r[1], count |-> acc.count \div 2, memory |-> [acc.memory EXCEPT ![level] = r[2]]]
      One(k) ==
        LET up == WebFold(Up, [x |-> in.stream[k], count |-> quantum, memory |-> IF k <= Len(kept) THEN kept[k] ELSE Start], [i \in 1..times |-> i])
            down == WebFold(Down, [up EXCEPT !.x = WaveShaped(@, curve, up.count)], [i \in 1..times |-> times + i])
        IN IF times = 0 THEN <<WaveShaped(in.stream[k], curve, quantum), Start>> ELSE <<down.x, down.memory>>
      done == [k \in DOMAIN in.stream |-> One(k)] \o <<>>
      isLoud == \E k \in DOMAIN done : done[k][1] # Empty
  IN IF curve = Absent THEN IF in.isLive THEN AudioDone(<<in.stream>>, memory, TRUE) ELSE AudioIdle(entry, memory)
     ELSE IF ~in.isLive /\ ~isLoud THEN AudioIdle(entry, Absent) ELSE AudioDone(<<[k \in DOMAIN done |-> done[k][1]] \o <<>>>>, [k \in DOMAIN done |-> done[k][2]] \o <<>>, TRUE)

AudioConvolve(entry, in, memory, quantum) ==
  LET response == entry.slots.response
      kept == IF memory = Absent THEN [past |-> <<>>, idle |-> 0] ELSE memory
      length == IF response = <<>> THEN 0 ELSE WebFold(LAMBDA t, channel : IF channel = Empty THEN t ELSE Len(channel), 0, response)
      idle == IF in.isLive THEN 0 ELSE kept.idle + quantum
      stream == IF in.isLive \/ kept.past = <<>> THEN in.stream ELSE WaveSilence(Len(kept.past))
      old == IF kept.past = <<>> THEN [k \in DOMAIN stream |-> <<>>] ELSE IF Len(kept.past) = Len(stream) THEN kept.past ELSE IF Len(stream) = 2 THEN <<kept.past[1], kept.past[1]>>
             ELSE <<[i \in DOMAIN kept.past[1] |-> NumMul(WaveHalf, NumAdd(kept.past[1][i], kept.past[2][i]))] \o <<>>>>
      Keep(list) == SubSeq(list, IntegerMax(1, Len(list) + 1 - (length + quantum)), Len(list))
      past == [k \in DOMAIN stream |-> Keep(old[k] \o WaveWhole(stream[k], quantum))] \o <<>>
      One(k, j) == IF response[j] = Empty THEN Empty ELSE WaveConvolved(past[k], response[j], quantum)
      Two(first, second) == WaveBlend(<<<<OneNum, first>>, <<OneNum, second>>>>)
      right == Len(past)
      out == CASE Len(response) = 1 -> [k \in DOMAIN past |-> One(k, 1)] \o <<>>
               [] Len(response) = 2 -> <<One(1, 1), One(right, 2)>>
               [] OTHER -> <<Two(One(1, 1), One(right, 3)), Two(One(1, 2), One(right, 4))>>
  IN IF response = <<>> \/ length = 0 \/ (~in.isLive /\ (kept.past = <<>> \/ idle >= length + quantum)) THEN AudioIdle(entry, Absent)
     ELSE AudioDone(<<out>>, [past |-> past, idle |-> idle], TRUE)

\* A compressor looks ahead by 6 milliseconds (§1.19.4).
AudioCompress(entry, in, values, memory, rate, quantum) ==
  LET ahead == NumToInt(MathRound(NumMul(rate, NumDivide(NumFromInt(6), NumFromInt(1000)))))
      kept == IF memory = Absent THEN [past |-> <<>>, state |-> <<OneNum, OneNum>>, reduction |-> PosZero, idle |-> 0] ELSE memory
      idle == IF in.isLive THEN 0 ELSE kept.idle + quantum
      stream == IF in.isLive \/ kept.past = <<>> THEN in.stream ELSE WaveSilence(Len(kept.past))
      Old(k) == IF kept.past = <<>> THEN WaveZeros(ahead) ELSE kept.past[IntegerMin(k, Len(kept.past))]
      whole == [k \in DOMAIN stream |-> Old(k) \o WaveWhole(stream[k], quantum)] \o <<>>
      peaks == [i \in 1..quantum |-> WebFold(LAMBDA t, channel : MathMax2(t, NumAbs(WaveAt(channel, i))), PosZero, stream)] \o <<>>
      look == [name \in {"threshold", "knee", "ratio", "attack", "release"} |-> values[name]] @@ [makeup |-> IF entry.slots.isAutomatic THEN Absent ELSE values["makeupGain"]]
      done == WaveSqueezed(look, peaks, rate, kept.state)
      out == [k \in DOMAIN whole |-> WaveScaled(SubSeq(whole[k], 1, quantum), done.gains)] \o <<>>
  IN IF ~in.isLive /\ (kept.past = <<>> \/ idle >= ahead + quantum) THEN AudioIdle(entry, [kept EXCEPT !.past = <<>>, !.idle = 0])
     ELSE AudioDone(<<out>>, [past |-> [k \in DOMAIN whole |-> SubSeq(whole[k], quantum + 1, Len(whole[k]))] \o <<>>, state |-> done.memory, reduction |-> done.reduction, idle |-> idle], TRUE)

\* The scheduled sources. Their memory has isDone once they have ended.
AudioPlay(run, entry, Param(_), memory, rate, quantum) ==
  LET slots == entry.slots
      Time(i) == NumDivide(NumFromInt(run.frame + i), rate)
      isDone == IF memory = Absent THEN FALSE ELSE memory.isDone
      isOver == ~NumLess(Time(quantum - 1), slots.until)
      hasSound == IF entry.kind = "buffer" THEN slots.sound # Absent ELSE TRUE
      Freqs == LET freqs == Param("frequency")
                   detunes == Param("detune")
                   half == NumMul(rate, WaveHalf)
               IN [i \in 1..IntegerMax(Len(freqs), Len(detunes)) |-> WaveLimit(AudioDetuned(WaveOf(freqs, i), WaveOf(detunes, i)), NumNeg(half), half)] \o <<>>
      spun == WaveSpun(entry.wave, Freqs, slots.when, slots.until, run.frame, rate, quantum, IF memory = Absent THEN Empty ELSE memory.phase)
      pace == NumMul(NumDivide(slots.sound.rate, rate), AudioDetuned(Param("playbackRate")[1], Param("detune")[1]))
      \* No sound is as long as the limit, so a faster pace leaves it at once too.
      steps == IF NumIsNaN(pace) THEN PosZero ELSE WaveLimit(pace, NumFromInt(-268435456), NumFromInt(268435456))
      played == WavePlayed(AudioSound(slots, rate), steps, run.frame, quantum, IF memory = Absent THEN [place |-> Empty, spent |-> PosZero, hasLooped |-> FALSE, isDone |-> FALSE] ELSE memory)
  IN CASE slots.when = Absent \/ isDone -> AudioIdle(entry, memory)
       [] ~NumLess(Time(0), slots.until) -> AudioIdle(entry, [phase |-> Empty, isDone |-> TRUE])
       \* A source without a buffer ends at once, even before its start.
       [] ~hasSound -> AudioIdle(entry, [phase |-> Empty, isDone |-> TRUE])
       [] NumLess(Time(quantum - 1), slots.when) -> AudioIdle(entry, IF isOver THEN [phase |-> Empty, isDone |-> TRUE] ELSE memory)
       [] entry.kind = "constant" -> AudioDone(<<<<WaveGated(Param("offset"), slots.when, slots.until, run.frame, rate, quantum)>>>>, [phase |-> Empty, isDone |-> isOver], TRUE)
       [] entry.kind = "oscillator" -> AudioDone(<<<<spun[1]>>>>, [phase |-> spun[2], isDone |-> isOver], TRUE)
       [] slots.sound.size = 0 -> AudioIdle(entry, [phase |-> Empty, isDone |-> TRUE])
       [] OTHER -> AudioDone(<<played[1]>>, played[2], TRUE)
AudioSound(slots, rate) ==
  LET sound == slots.sound
      size == NumFromInt(sound.size)
      from == MathMax2(PosZero, slots.loopStart.value)
      to == slots.loopEnd.value
      isPart == NumLess(PosZero, to) /\ NumLess(from, to)
  IN [channels |-> sound.data, size |-> sound.size, start |-> slots.when, end |-> slots.until, isLooping |-> slots.loop = True, rate |-> rate,
      from |-> IF isPart THEN MathMin2(NumMul(from, sound.rate), size) ELSE PosZero, to |-> IF isPart THEN MathMin2(NumMul(to, sound.rate), size) ELSE size,
      span |-> NumMul(slots.duration, sound.rate), offset |-> MathMin2(NumMul(slots.offset, sound.rate), size)]

\* A script processor plays what an event wrote after one more buffer, and asks for an event once it has a whole buffer.
AudioScript(run, entry, in, memory, quantum) ==
  LET slots == entry.slots
      kept == IF memory = Absent THEN [taken |-> <<>>, playing |-> Absent, next |-> Absent] ELSE memory
      at == run.frame % slots.size
      playing == IF at = 0 THEN kept.next ELSE kept.playing
      next == IF at = 0 THEN WebFieldOr(slots, "written", Absent) ELSE kept.next
      isLinked == entry.feeds[1] # <<>> \/ slots.targets # <<>>
      out == IF playing = Absent \/ slots.plays = 0 THEN WaveSilence(IntegerMax(1, slots.plays)) ELSE [k \in DOMAIN playing |-> IF playing[k] = Empty THEN Empty ELSE SubSeq(playing[k], at + 1, at + quantum)] \o <<>>
      taken == Append(IF at = 0 THEN <<>> ELSE kept.taken, in.stream)
  IN IF ~isLinked THEN AudioIdle(entry, kept) ELSE AudioDone(<<out>>, [taken |-> taken, playing |-> playing, next |-> next], TRUE)

\* Renders count quanta. Each entry's memory goes back into its node, and a source that ended leaves the context.
AudioQuantum(plan, rate, quantum, run) ==
  LET Step(acc, i) ==
        LET done == AudioStep(acc, plan[i], acc.memories[i], rate, quantum) IN
        [acc EXCEPT !.s = WebFieldOr(done, "s", @), !.outs = Append(@, done.outs), !.lives = Append(@, done.isLive), !.memories = [@ EXCEPT ![i] = done.memory]]
      stepped == WebFold(Step, [run EXCEPT !.outs = <<>>, !.lives = <<>>], [i \in DOMAIN plan |-> i])
      looped == SelectSeq([i \in DOMAIN plan |-> i], LAMBDA i : plan[i].isLooped)
      fed == WebFold(LAMBDA acc, i : [acc EXCEPT !.memories = [@ EXCEPT ![i] = AudioDelayFed(acc, plan[i], @)]], stepped, looped)
      last == CHOOSE i \in DOMAIN plan : plan[i].slots.kind = "destination"
  IN [fed EXCEPT !.frame = @ + quantum, !.sums = Append(@, fed.memories[last])]
AudioRender(state, context, count) ==
  LET s == AudioHearOthers(state, context, AudioPlan(state, context))
      c == O(s, context).slots
      plan == AudioPlan(s, context)
      start == [s |-> s, frame |-> c.frame, outs |-> <<>>, lives |-> <<>>, memories |-> [i \in DOMAIN plan |-> plan[i].slots.memory] \o <<>>, sums |-> <<>>]
      run == WebFold(LAMBDA acc, i : AudioQuantum(plan, c.rate, c.quantum, acc), start, [i \in 1..count |-> i])
      Ends(i) == plan[i].kind \in {"constant", "oscillator", "buffer"} /\ (IF run.memories[i] = Absent THEN FALSE ELSE run.memories[i].isDone)
      ended == SelectSeq([i \in DOMAIN plan |-> i], Ends)
      Left(acc, i) == DeviceFireLater(SetSlots(acc, plan[i].node, [hasEnded |-> TRUE]), plan[i].node, N("ended"))
      kept == WebFold(LAMBDA acc, i : SetSlots(acc, plan[i].node, [memory |-> IF plan[i].slots.kind = "destination" THEN Absent ELSE run.memories[i]]), run.s, [i \in DOMAIN plan |-> i])
      gone == {plan[ended[i]].node.id : i \in DOMAIN ended}
      done == SetSlots(WebFold(Left, kept, ended), context, [frame |-> run.frame, pulled |-> SelectSeq(c.pulled, LAMBDA node : node.id \notin gone), isQuiet |-> \A i \in DOMAIN run.lives : ~run.lives[i]])
  IN [s |-> done, sums |-> run.sums]

\* The script processors that have a buffer to tell of at a frame, and the frame of the next such buffer.
AudioScripts(s, context) == SelectSeq(O(s, context).slots.pulled, LAMBDA node : O(s, node).slots.kind = "script" /\ (O(s, node).slots.feeds[1] # <<>> \/ O(s, node).slots.targets # <<>>))
AudioNextStop(s, context, frame, last) == WebFold(LAMBDA t, node : LET size == O(s, node).slots.size IN IntegerMin(t, ((frame \div size) + 1) * size), last, AudioScripts(s, context))
AudioAsks(s, context) ==
  LET frame == O(s, context).slots.frame IN SelectSeq(AudioScripts(s, context), LAMBDA node : frame % O(s, node).slots.size = 0 /\ O(s, node).slots.memory # Absent)
\* Tells a script processor of the input that it took, and keeps what the script writes.
AudioTell(s, node, taken, at) ==
  LET slots == O(s, node).slots
      c == O(s, slots.context).slots
      input == AudioBufferMake(s, slots.size, c.rate, [k \in 1..slots.takes |-> IF taken = <<>> THEN Empty ELSE IF \A i \in DOMAIN taken : taken[i][k] = Empty THEN Empty ELSE WaveJoined(taken, k, c.quantum)] \o <<>>)
      output == AudioBufferMake(input.s, slots.size, c.rate, WaveSilence(slots.plays))
      fired == WebFireWith(output.s, node, "AudioProcessingEvent", N("audioprocess"), [playbackTime |-> Num(NumDivide(NumFromInt(at), c.rate)), inputBuffer |-> input.v, outputBuffer |-> output.v])
  IN SetSlots(fired.s, node, [written |-> [k \in 1..slots.plays |-> LET channel == AudioChannel(fired.s, output.v, k) IN IF channel = <<>> THEN Empty ELSE channel] \o <<>>])

\* Renders a running context up to now. It works in the steps between the buffers of its script processors.
AudioCatchUp(s, context) == LET due == AudioFrame(s, context) IN IF O(s, context).slots.frame = due THEN s ELSE AudioAdvance(s, context, due)
AudioAdvance(s, context, due) ==
  LET c == O(s, context).slots
      stop == AudioNextStop(s, context, c.frame, due)
      isStill == c.isQuiet /\ (\A i \in DOMAIN c.pulled : LET slots == O(s, c.pulled[i]).slots IN slots.kind \notin {"script", "worklet"} /\ (IF slots.kind \in {"constant", "oscillator", "buffer"} THEN slots.when = Absent ELSE TRUE))
      most == WaveCeiling(32768, c.quantum) + 1
      count == (stop - c.frame) \div c.quantum
      begun == IF isStill /\ count > most THEN SetSlots(s, context, [frame |-> stop - most * c.quantum]) ELSE s
      ran == AudioRender(begun, context, IF isStill THEN IntegerMin(count, most) ELSE count).s
      Ask(acc, node) == WebAddTimer(acc, NumFromInt(0), [kind |-> "audio", step |-> "tell", node |-> node, taken |-> O(acc, node).slots.memory.taken, at |-> stop + O(acc, node).slots.size]).s
      told == WebFold(Ask, ran, AudioAsks(ran, context))
  IN IF c.frame >= due THEN s ELSE AudioAdvance(told, context, due)

\* A running context ticks every 10 milliseconds while a script can see what it renders: an event of a source that ends, a
\* script processor or a worklet's processor.
AudioIsWatched(s, context) ==
  LET pulled == O(s, context).slots.pulled
      Can(slots) == CASE slots.kind = "script" -> slots.feeds[1] # <<>> \/ slots.targets # <<>>
                      [] slots.kind = "worklet" -> TRUE
                      [] slots.kind = "buffer" -> slots.when # Absent /\ slots.sound # Absent /\ (slots.loop = False \/ slots.until # PosInf \/ slots.duration # PosInf)
                      [] slots.kind \in {"constant", "oscillator"} -> slots.when # Absent /\ slots.until # PosInf
                      [] OTHER -> FALSE
  IN \E i \in DOMAIN pulled : Can(O(s, pulled[i]).slots)
AudioWake(s, context) ==
  LET c == O(s, context).slots IN
  IF c.isOffline \/ c.since = Absent \/ c.isTicking THEN s ELSE IF ~AudioIsWatched(s, context) THEN s
  ELSE WebAddTimer(SetSlots(s, context, [isTicking |-> TRUE]), NumFromInt(10), [kind |-> "audio", step |-> "tick", context |-> context]).s
