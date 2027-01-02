\* The signal processing of the Web Audio API, without objects or state. A channel is a tuple of the Numbers of a render
\* quantum, or Empty when it is silent, and a stream is a tuple of channels. The values of a parameter are a tuple of
\* one Number that holds for the whole quantum, or of one for each frame.
WaveHalf == NumDivide(OneNum, NumFromInt(2))
WaveHalfRoot == MathSqrt(WaveHalf)
WaveOf(values, i) == IF Len(values) = 1 THEN values[1] ELSE values[i]
WaveAt(channel, i) == IF channel = Empty THEN PosZero ELSE channel[i]
WaveSilence(count) == [i \in 1..count |-> Empty] \o <<>>
WaveZeros(count) == Repeat(PosZero, count) \o <<>>
WaveWhole(channel, count) == IF channel = Empty THEN WaveZeros(count) ELSE channel
WaveLimit(x, low, high) == IF NumLess(x, low) THEN low ELSE IF NumLess(high, x) THEN high ELSE x
\* The sum of pairs of a gain and a channel.
WaveBlend(parts) ==
  LET live == SelectSeq(parts, LAMBDA part : part[2] # Empty)
      Sum(i) == WebFold(LAMBDA sum, part : NumAdd(sum, NumMul(part[1], part[2][i])), PosZero, live)
  IN CASE live = <<>> -> Empty
       [] Len(live) = 1 /\ live[1][1] = OneNum -> live[1][2]
       [] OTHER -> [i \in DOMAIN live[1][2] |-> MathFround(Sum(i))] \o <<>>
\* Up-mixing and down-mixing (§4 of the section on channels).
WaveMixed(stream, count, isSpeakers) ==
  LET size == Len(stream) IN
  CASE size = count -> stream
    [] isSpeakers /\ size \in {1, 2, 4, 6} /\ count \in {1, 2, 4, 6} -> WaveSpeakers(stream, count)
    [] size < count -> stream \o WaveSilence(count - size)
    [] OTHER -> SubSeq(stream, 1, count)
WaveSpeakers(x, count) ==
  LET Sum(gain, places) == WaveBlend([k \in DOMAIN places |-> <<gain, x[places[k]]>>])
      With(first, places) == WaveBlend(<<<<OneNum, x[first]>>>> \o [k \in DOMAIN places |-> <<WaveHalfRoot, x[places[k]]>>])
      size == Len(x)
  IN CASE size = 1 /\ count = 6 -> <<Empty, Empty, x[1], Empty, Empty, Empty>>
       [] size = 1 -> <<x[1], x[1]>> \o WaveSilence(count - 2)
       [] size = 2 /\ count = 1 -> <<Sum(WaveHalf, <<1, 2>>)>>
       [] size = 2 -> x \o WaveSilence(count - 2)
       [] size = 4 /\ count = 1 -> <<Sum(NumMul(WaveHalf, WaveHalf), <<1, 2, 3, 4>>)>>
       [] size = 4 /\ count = 2 -> <<Sum(WaveHalf, <<1, 3>>), Sum(WaveHalf, <<2, 4>>)>>
       [] size = 4 -> <<x[1], x[2], Empty, Empty, x[3], x[4]>>
       [] count = 1 -> <<WaveBlend(<<<<WaveHalfRoot, x[1]>>, <<WaveHalfRoot, x[2]>>, <<OneNum, x[3]>>, <<WaveHalf, x[5]>>, <<WaveHalf, x[6]>>>>)>>
       [] count = 2 -> <<With(1, <<3, 5>>), With(2, <<3, 6>>)>>
       [] OTHER -> <<With(1, <<3>>), With(2, <<3>>), x[5], x[6]>>
WaveSummed(streams, count, isSpeakers) ==
  LET mixed == [i \in DOMAIN streams |-> WaveMixed(streams[i], count, isSpeakers)] \o <<>> IN
  IF Len(streams) = 1 THEN mixed[1] ELSE [k \in 1..count |-> WaveBlend([i \in DOMAIN mixed |-> <<OneNum, mixed[i][k]>>])] \o <<>>
WaveScaled(channel, gains) ==
  IF channel = Empty \/ gains = <<OneNum>> THEN channel ELSE [i \in DOMAIN channel |-> MathFround(NumMul(channel[i], WaveOf(gains, i)))] \o <<>>

\* The timeline of a parameter. An event has a kind, its time in at, value, from, the value that the events before it give
\* at its time, tau, the time constant of a target, and the curve and span of a value curve.
WaveRamp(kind, from, to, start, end, at) ==
  LET part == NumDivide(NumSub(at, start), NumSub(end, start)) IN
  CASE kind = "linear" -> NumAdd(from, MathFround(NumMul(NumSub(to, from), part)))
    [] NumIsZero(from) \/ NumLess(from, PosZero) # NumLess(to, PosZero) -> from
    [] OTHER -> NumMul(from, NumExp(NumDivide(to, from), part))
WaveOnCurve(curve, span, since) ==
  LET last == Len(curve) - 1
      place == NumMul(NumDivide(NumFromInt(last), span), since)
      k == NumToInt(MathFloor(place))
      part == NumSub(place, NumFromInt(k))
  IN IF ~NumLess(since, span) \/ ~NumLess(place, NumFromInt(last)) THEN curve[last + 1]
     ELSE NumAdd(curve[k + 1], NumMul(NumSub(curve[k + 2], curve[k + 1]), part))
WaveHeld(event, at) ==
  LET since == NumSub(at, event.at) IN
  CASE event.kind = "target" -> IF NumIsZero(event.tau) THEN event.value ELSE NumAdd(event.value, NumMul(NumSub(event.from, event.value), MathExp(NumNeg(NumDivide(since, event.tau)))))
    [] event.kind = "curve" -> WaveOnCurve(event.curve, event.span, since)
    [] OTHER -> event.value
WaveIsRamp(event) == event.kind \in {"linear", "exponential"}
\* The last event from i on that has come by a time, or i if none after it has.
WaveEventBy(events, i, at) == IF i = Len(events) THEN i ELSE IF NumLess(at, events[i + 1].at) THEN i ELSE WaveEventBy(events, i + 1, at)
WaveEventAt(events, i, at) ==
  LET event == events[i]
      next == IF i < Len(events) THEN events[i + 1] ELSE event
  IN IF i < Len(events) /\ WaveIsRamp(next) THEN WaveRamp(next.kind, WaveHeld(event, event.at), next.value, event.at, next.at, at) ELSE WaveHeld(event, at)
WaveLineAt(events, base, at) ==
  IF events = <<>> THEN base ELSE IF NumLess(at, events[1].at) THEN base ELSE MathFround(WaveEventAt(events, WaveEventBy(events, 1, at), at))
\* The values of a timeline for count frames.
WaveLine(events, base, frame, rate, count) ==
  LET Time(i) == NumDivide(NumFromInt(frame + i), rate)
      isBefore == IF events = <<>> THEN TRUE ELSE NumLess(Time(count - 1), events[1].at)
      first == WaveEventBy(events, 1, Time(0))
      isHeld == /\ ~NumLess(Time(0), events[first].at)
                /\ first = WaveEventBy(events, first, Time(count - 1))
                /\ events[first].kind # "target"
                /\ (IF first < Len(events) THEN ~WaveIsRamp(events[first + 1]) ELSE TRUE)
                /\ (IF events[first].kind = "curve" THEN ~NumLess(Time(0), NumAdd(events[first].at, events[first].span)) ELSE TRUE)
      At(i) == IF NumLess(Time(i), events[1].at) THEN base ELSE MathFround(WaveEventAt(events, WaveEventBy(events, first, Time(i)), Time(i)))
  IN IF isBefore THEN <<base>> ELSE IF isHeld THEN <<At(0)>> ELSE [i \in 1..count |-> At(i - 1)] \o <<>>
\* The values of a parameter with an input, where NaN stands for its default value.
WaveParam(line, input, low, high, normal) ==
  LET Sum(i) == LET sum == MathFround(NumAdd(WaveOf(line, i), input[i])) IN IF NumIsNaN(sum) THEN normal ELSE sum
  IN IF input = Empty THEN [i \in DOMAIN line |-> WaveLimit(line[i], low, high)] \o <<>> ELSE [i \in DOMAIN input |-> WaveLimit(Sum(i), low, high)] \o <<>>
\* The channel of the values of a source that plays from start until end.
WaveGated(values, start, end, frame, rate, count) ==
  LET IsIn(i) == LET at == NumDivide(NumFromInt(frame + i - 1), rate) IN ~NumLess(at, start) /\ NumLess(at, end) IN
  IF IsIn(1) /\ IsIn(count) THEN [i \in 1..count |-> WaveOf(values, i)] \o <<>> ELSE [i \in 1..count |-> IF IsIn(i) THEN WaveOf(values, i) ELSE PosZero] \o <<>>

\* The Fourier transform of a power of two of complex numbers, as the tuples of the real and the imaginary parts.
WaveTurns(real, imag) ==
  LET size == Len(real)
      half == size \div 2
      Part(list, from) == [k \in 1..half |-> list[2 * k - from]] \o <<>>
      even == WaveTurns(Part(real, 1), Part(imag, 1))
      odd == WaveTurns(Part(real, 0), Part(imag, 0))
      Angle(k) == NumDivide(NumMul(MatrixPi, NumFromInt(-2 * (k - 1))), NumFromInt(size))
      Turned(k) == LET cos == MathCos(Angle(k))
                       sin == MathSin(Angle(k))
                   IN <<NumSub(NumMul(odd[1][k], cos), NumMul(odd[2][k], sin)), NumAdd(NumMul(odd[1][k], sin), NumMul(odd[2][k], cos))>>
      turned == [k \in 1..half |-> Turned(k)] \o <<>>
      Joined(part) == [k \in 1..size |-> IF k <= half THEN NumAdd(even[part][k], turned[k][part]) ELSE NumSub(even[part][k - half], turned[k - half][part])] \o <<>>
  IN IF size = 1 THEN <<real, imag>> ELSE <<Joined(1), Joined(2)>>
\* The sum of the harmonics of a wave up to one, at a phase in turns. The coefficients start with the constant term, which
\* doesn't count, and real is empty when all of it is zero.
WaveSeries(real, imag, most, phase) ==
  LET angle == NumMul(NumMul(NumFromInt(2), MatrixPi), phase)
      cos == MathCos(angle)
      twice == NumMul(NumFromInt(2), cos)
      Down(list) == WebFold(LAMBDA u, k : <<NumSub(NumAdd(list[k + 1], NumMul(twice, u[1])), u[2]), u[1]>>, <<PosZero, PosZero>>, [k \in 1..most |-> most + 1 - k])
      odd == Down(imag)
      even == Down(real)
      sines == NumMul(odd[1], MathSin(angle))
  IN IF real = <<>> THEN sines ELSE NumAdd(sines, NumSub(NumMul(even[1], cos), even[2]))
\* The largest sample of a wave, by which its samples are divided.
WavePeak(real, imag) ==
  LET size == IF Len(imag) <= 2048 THEN 4096 ELSE WaveAbove(Len(imag), 8192)
      Padded(list) == list \o WaveZeros(size - Len(list))
      samples == WaveTurns(Padded(real), Padded(imag))[1]
  IN WebFold(LAMBDA most, x : MathMax2(most, NumAbs(x)), PosZero, samples)
WaveAbove(count, size) == IF 2 * count <= size THEN size ELSE WaveAbove(count, 2 * size)
\* The coefficients of the built-in waves.
WaveTones == 2048
WaveSine == <<PosZero, OneNum>>
WaveHarmonics(Of(_)) == <<PosZero>> \o [k \in 1..(WaveTones - 1) |-> MathFround(Of(k))]
WaveSquare == WaveHarmonics(LAMBDA k : IF k % 2 = 0 THEN PosZero ELSE NumDivide(NumFromInt(4), NumMul(NumFromInt(k), MatrixPi)))
WaveSaw == WaveHarmonics(LAMBDA k : NumDivide(NumFromInt(IF k % 2 = 0 THEN -2 ELSE 2), NumMul(NumFromInt(k), MatrixPi)))
WaveTriangle == WaveHarmonics(LAMBDA k : IF k % 2 = 0 THEN PosZero ELSE LET turn == NumMul(NumFromInt(k), MatrixPi) IN NumDivide(NumFromInt(IF k % 4 = 1 THEN 8 ELSE -8), NumMul(turn, turn)))
WaveSquarePeak == WavePeak(WaveZeros(WaveTones), WaveSquare)
WaveSawPeak == WavePeak(WaveZeros(WaveTones), WaveSaw)
WaveTrianglePeak == WavePeak(WaveZeros(WaveTones), WaveTriangle)
\* An oscillator's channel and next phase. Its wave has the fields real, imag and peak, and memory is its phase, or Empty before it plays.
WaveSpun(wave, freqs, start, end, frame, rate, count, memory) ==
  LET nyquist == NumMul(rate, WaveHalf)
      Step(acc, i) ==
        LET at == NumDivide(NumFromInt(frame + i - 1), rate)
            freq == WaveOf(freqs, i)
            phase == IF acc.phase = Empty THEN NumMul(freq, NumSub(at, start)) ELSE acc.phase
            harmonics == NumDivide(nyquist, NumAbs(freq))
            most == IF NumLess(harmonics, NumFromInt(Len(wave.imag))) THEN NumToInt(MathCeil(harmonics)) - 1 ELSE Len(wave.imag) - 1
            next == NumAdd(phase, NumDivide(freq, rate))
        IN IF NumLess(at, start) \/ ~NumLess(at, end) THEN [acc EXCEPT !.channel = Append(@, PosZero)]
           ELSE [channel |-> Append(acc.channel, IF most = 0 THEN PosZero ELSE MathFround(NumDivide(WaveSeries(wave.real, wave.imag, most, phase), wave.peak))), phase |-> NumSub(next, MathFloor(next))]
      spun == WebFold(Step, [channel |-> <<>>, phase |-> memory], [i \in 1..count |-> i])
  IN <<spun.channel, spun.phase>>

\* A filter's channel and next memory. A filter is <<b, a>> with the coefficients of its transfer function, where a[1] is
\* 1, and memory is <<xs, ys>>, the last inputs and outputs, the latest first.
WaveFiltered(input, filters, count, memory) ==
  LET Step(acc, i) ==
        LET filter == WaveOf(filters, i)
            b == filter[1]
            a == filter[2]
            x == WaveAt(input, i)
            Add(sum, k) == LET more == IF k <= Len(b) THEN NumAdd(sum, NumMul(b[k], acc.xs[k - 1])) ELSE sum IN IF k <= Len(a) THEN NumSub(more, NumMul(a[k], acc.ys[k - 1])) ELSE more
            y == WebFold(Add, NumMul(b[1], x), [k \in 1..(IntegerMax(Len(b), Len(a)) - 1) |-> k + 1])
        IN [channel |-> Append(acc.channel, MathFround(y)), xs |-> SubSeq(<<x>> \o acc.xs, 1, Len(acc.xs)), ys |-> SubSeq(<<y>> \o acc.ys, 1, Len(acc.ys))]
      isRest == \A part \in {1, 2} : \A k \in DOMAIN memory[part] : NumIsZero(memory[part][k])
      done == WebFold(Step, [channel |-> <<>>, xs |-> memory[1], ys |-> memory[2]], [i \in 1..count |-> i])
  IN IF input = Empty /\ isRest THEN <<Empty, memory>> ELSE <<done.channel, <<done.xs, done.ys>>>>
\* What a delay line gives for the frames of the last of its blocks, streams of count frames, with delays in frames.
WaveDelayed(blocks, k, delays, count) ==
  LET total == Len(blocks) * count
      Sample(n) == IF n < 1 THEN PosZero ELSE WaveAt(blocks[((n - 1) \div count) + 1][k], ((n - 1) % count) + 1)
      At(i) ==
        LET place == NumSub(NumFromInt(total - count + i), WaveOf(delays, i))
            low == NumToInt(MathFloor(place))
            part == NumSub(place, NumFromInt(low))
        IN IF NumIsZero(part) THEN Sample(low) ELSE MathFround(NumAdd(NumMul(NumSub(OneNum, part), Sample(low)), NumMul(part, Sample(low + 1))))
  IN IF \A i \in DOMAIN blocks : blocks[i][k] = Empty THEN Empty ELSE [i \in 1..count |-> At(i)] \o <<>>
\* The last count frames of the convolution of past with a response.
WaveConvolved(past, response, count) ==
  LET At(i) ==
        LET last == Len(past) - count + i IN
        MathFround(WebFold(LAMBDA sum, k : NumAdd(sum, NumMul(response[k], past[last + 1 - k])), PosZero, [k \in 1..IntegerMin(Len(response), last) |-> k]))
  IN [i \in 1..count |-> At(i)] \o <<>>
WaveShaped(channel, curve, count) ==
  LET last == Len(curve) - 1
      At(x) ==
        LET v == NumMul(NumDivide(NumFromInt(last), NumFromInt(2)), NumAdd(x, OneNum))
            k == NumToInt(MathFloor(v))
            f == NumSub(v, NumFromInt(k))
        IN CASE ~NumLess(PosZero, v) -> curve[1]
             [] ~NumLess(v, NumFromInt(last)) -> curve[last + 1]
             [] OTHER -> MathFround(NumAdd(NumMul(NumSub(OneNum, f), curve[k + 1]), NumMul(f, curve[k + 2])))
      still == At(PosZero)
  IN IF channel = Empty THEN IF NumIsZero(still) THEN Empty ELSE Repeat(still, count) \o <<>> ELSE [i \in DOMAIN channel |-> At(channel[i])] \o <<>>
\* A stream that gains place left and right. A gain is <<left, right, isLeft>>, where isLeft tells which channel of a stereo
\* input goes to both sides.
WavePanned(stream, gains, count) ==
  LET left == stream[1]
      right == stream[Len(stream)]
      At(i, side) ==
        LET gain == WaveOf(gains, i)
            l == WaveAt(left, i)
            r == WaveAt(right, i)
        IN CASE Len(stream) = 1 -> NumMul(l, gain[side])
             [] gain[3] -> IF side = 1 THEN NumAdd(l, NumMul(r, gain[1])) ELSE NumMul(r, gain[2])
             [] OTHER -> IF side = 1 THEN NumMul(l, gain[1]) ELSE NumAdd(r, NumMul(l, gain[2]))
  IN IF left = Empty /\ right = Empty THEN <<Empty, Empty>> ELSE [side \in 1..2 |-> [i \in 1..count |-> MathFround(At(i, side))] \o <<>>] \o <<>>

\* The samples of a buffer that a source plays. The source has the fields channels, size, start, end, isLooping, from and
\* to (the ends of the loop), span (the most frames that it plays), offset and rate, with all but start and end in the
\* buffer's frames. Its memory has place, spent, what it has played, hasLooped and isDone. step is what a frame moves the place by.
WavePlayed(source, step, frame, count, memory) ==
  LET size == NumFromInt(source.size)
      isBack == NumLess(step, PosZero)
      loop == NumSub(source.to, source.from)
      Begun(at) == LET ahead == NumMul(NumMul(NumSub(at, source.start), source.rate), step)
                       offset == IF ~source.isLooping THEN source.offset ELSE IF isBack THEN MathMax2(source.offset, source.from) ELSE MathMin2(source.offset, source.to)
                   IN [memory EXCEPT !.place = NumAdd(offset, ahead), !.spent = NumAbs(ahead)]
      Wrapped(place) ==
        LET past == NumRemainder(NumSub(place, source.from), loop) IN
        IF ~NumLess(place, source.from) /\ NumLess(place, source.to) THEN place ELSE NumAdd(source.from, IF NumLess(past, PosZero) THEN NumAdd(past, loop) ELSE past)
      Entered(was, begun) ==
        LET hasLooped == source.isLooping /\ (was.hasLooped \/ (IF NumLess(source.offset, source.to) THEN ~NumLess(begun.place, source.from) ELSE NumLess(begun.place, source.to))) IN
        [begun EXCEPT !.hasLooped = hasLooped, !.place = IF hasLooped THEN Wrapped(begun.place) ELSE begun.place]
      Sample(channel, now) ==
        LET low == NumToInt(MathFloor(now.place))
            part == NumSub(now.place, NumFromInt(low))
            this == channel[low + 1]
            isInside == IF now.hasLooped THEN NumLess(NumFromInt(low + 1), source.to) ELSE low + 1 < source.size
            next == CASE isInside -> channel[low + 2]
                      [] now.hasLooped -> channel[NumToInt(MathFloor(source.from)) + 1]
                      [] low > 0 -> NumSub(NumMul(NumFromInt(2), this), channel[low])
                      [] OTHER -> this
        IN IF NumIsZero(part) THEN this ELSE MathFround(NumAdd(this, NumMul(part, NumSub(next, this))))
      Step(acc, i) ==
        LET at == NumDivide(NumFromInt(frame + i - 1), source.rate)
            now == Entered(acc.memory, IF acc.memory.place = Empty THEN Begun(at) ELSE acc.memory)
            isPast == ~source.isLooping /\ (IF isBack THEN NumLess(now.place, PosZero) ELSE ~NumLess(now.place, size))
            isDone == ~NumLess(at, source.end) \/ ~NumLess(now.spent, source.span) \/ (isPast /\ ~NumIsZero(step))
            isIn == ~NumLess(now.place, PosZero) /\ NumLess(now.place, size)
            next == [now EXCEPT !.place = NumAdd(@, step), !.spent = NumAdd(@, NumAbs(step))]
            Zero == [k \in DOMAIN acc.stream |-> Append(acc.stream[k], PosZero)] \o <<>>
        IN IF acc.memory.isDone \/ NumLess(at, source.start) THEN [acc EXCEPT !.stream = Zero]
           ELSE IF isDone THEN [stream |-> Zero, memory |-> [acc.memory EXCEPT !.isDone = TRUE]]
           ELSE [stream |-> [k \in DOMAIN acc.stream |-> Append(acc.stream[k], IF isIn /\ source.channels[k] # Empty THEN Sample(source.channels[k], now) ELSE PosZero)] \o <<>>, memory |-> next]
      played == WebFold(Step, [stream |-> [k \in DOMAIN source.channels |-> <<>>], memory |-> memory], [i \in 1..count |-> i])
  IN <<played.stream, played.memory>>

\* The gains of a compressor for the largest samples of a quantum, and its memory, <<detector, gain>>. The standard leaves the
\* knee, the detector and the envelope to the host. The knee is a parabola in decibels.
WaveSqueezed(look, peaks, rate, memory) ==
  LET ten == NumFromInt(10)
      Decibels(x) == NumMul(NumFromInt(20), MathLogarithm("log10", x))
      Linear(x) == NumExp(ten, NumDivide(x, NumFromInt(20)))
      slope == NumDivide(OneNum, look.ratio)
      Bent(over) ==
        IF NumLess(over, look.knee) THEN NumSub(over, NumDivide(NumMul(NumSub(OneNum, slope), NumMul(over, over)), NumMul(NumFromInt(2), look.knee)))
        ELSE NumAdd(NumSub(look.knee, NumDivide(NumMul(NumSub(OneNum, slope), look.knee), NumFromInt(2))), NumMul(NumSub(over, look.knee), slope))
      Drop(x) == LET over == NumSub(Decibels(x), look.threshold) IN IF NumLess(PosZero, over) THEN Linear(NumSub(Bent(over), over)) ELSE OneNum
      Frames(seconds) == MathMax2(OneNum, NumMul(seconds, rate))
      detect == NumSub(OneNum, MathExp(NumNeg(NumDivide(NumFromInt(400), rate))))
      attack == NumSub(OneNum, NumExp(ten, NumNeg(NumDivide(OneNum, NumMul(NumFromInt(2), Frames(look.attack))))))
      release == NumExp(ten, NumDivide(OneNum, NumMul(NumFromInt(2), Frames(look.release))))
      makeup == IF look.makeup = Absent THEN NumExp(NumDivide(OneNum, Drop(OneNum)), NumDivide(NumFromInt(3), NumFromInt(5))) ELSE Linear(look.makeup)
      Step(acc, peak) ==
        LET drop == IF NumLess(peak, NumDivide(OneNum, NumFromInt(10000))) THEN OneNum ELSE Drop(peak)
            isReleasing == NumLess(acc.gain, drop)
            detector == MathMin2(OneNum, NumAdd(acc.detector, NumMul(NumSub(drop, acc.detector), IF isReleasing THEN detect ELSE OneNum)))
            gain == IF isReleasing THEN MathMin2(OneNum, NumMul(acc.gain, release)) ELSE NumAdd(acc.gain, NumMul(NumSub(detector, acc.gain), attack))
        IN [gains |-> Append(acc.gains, NumMul(gain, makeup)), detector |-> detector, gain |-> gain]
      done == WebFold(Step, [gains |-> <<>>, detector |-> memory[1], gain |-> memory[2]], peaks)
  IN [gains |-> done.gains, memory |-> <<done.detector, done.gain>>, makeup |-> Decibels(makeup), reduction |-> Decibels(NumMul(done.gain, makeup))]

\* The coefficients <<b, a>> of a biquad filter (§1.13.5).
WaveBiquad(type, freq, q, gain, rate) ==
  LET two == NumFromInt(2)
      a == NumExp(NumFromInt(10), NumDivide(gain, NumFromInt(40)))
      w == NumDivide(NumMul(NumMul(two, MatrixPi), freq), rate)
      cos == MathCos(w)
      sin == MathSin(w)
      alpha == NumDivide(sin, NumMul(two, q))
      damped == NumDivide(sin, NumMul(two, NumExp(NumFromInt(10), NumDivide(q, NumFromInt(20)))))
      shelf == NumMul(NumMul(two, NumDivide(NumMul(sin, MathSqrt(two)), two)), MathSqrt(a))
      more == NumAdd(a, OneNum)
      less == NumSub(a, OneNum)
      minus == NumMul(NumFromInt(-2), cos)
      Half(x) == NumDivide(x, two)
      All(b0, b1, b2, a0, a1, a2) == <<<<NumDivide(b0, a0), NumDivide(b1, a0), NumDivide(b2, a0)>>, <<OneNum, NumDivide(a1, a0), NumDivide(a2, a0)>>>>
      Plus(x) == NumAdd(OneNum, x)
      Less(x) == NumSub(OneNum, x)
      Sum(x, y, z) == NumAdd(NumAdd(x, y), z)
      \* The limits of the filters whose Q is 0.
      Flat(size) == <<<<size, PosZero, PosZero>>, <<OneNum, PosZero, PosZero>>>>
  IN CASE NumIsZero(q) /\ type = N("bandpass") -> Flat(OneNum)
       [] NumIsZero(q) /\ type = N("notch") -> Flat(PosZero)
       [] NumIsZero(q) /\ type = N("allpass") -> Flat(NumFromInt(-1))
       [] NumIsZero(q) /\ type = N("peaking") -> Flat(NumMul(a, a))
       [] type = N("lowpass") -> All(Half(Less(cos)), Less(cos), Half(Less(cos)), Plus(damped), minus, Less(damped))
       [] type = N("highpass") -> All(Half(Plus(cos)), NumNeg(Plus(cos)), Half(Plus(cos)), Plus(damped), minus, Less(damped))
       [] type = N("bandpass") -> All(alpha, PosZero, NumNeg(alpha), Plus(alpha), minus, Less(alpha))
       [] type = N("notch") -> All(OneNum, minus, OneNum, Plus(alpha), minus, Less(alpha))
       [] type = N("allpass") -> All(Less(alpha), minus, Plus(alpha), Plus(alpha), minus, Less(alpha))
       [] type = N("peaking") -> All(Plus(NumMul(alpha, a)), minus, Less(NumMul(alpha, a)), Plus(NumDivide(alpha, a)), minus, Less(NumDivide(alpha, a)))
       [] type = N("lowshelf") -> All(NumMul(a, Sum(more, NumNeg(NumMul(less, cos)), shelf)), NumMul(NumMul(two, a), NumSub(less, NumMul(more, cos))), NumMul(a, Sum(more, NumNeg(NumMul(less, cos)), NumNeg(shelf))),
                                      Sum(more, NumMul(less, cos), shelf), NumMul(NumFromInt(-2), NumAdd(less, NumMul(more, cos))), Sum(more, NumMul(less, cos), NumNeg(shelf)))
       [] OTHER -> All(NumMul(a, Sum(more, NumMul(less, cos), shelf)), NumMul(NumMul(NumFromInt(-2), a), NumAdd(less, NumMul(more, cos))), NumMul(a, Sum(more, NumMul(less, cos), NumNeg(shelf))),
                       Sum(more, NumNeg(NumMul(less, cos)), shelf), NumMul(two, NumSub(less, NumMul(more, cos))), Sum(more, NumNeg(NumMul(less, cos)), NumNeg(shelf)))
\* The magnitude and the phase of a filter's response to a frequency in turns per frame.
WaveResponse(filter, freq) ==
  LET Sum(list, Of(_)) == WebFold(LAMBDA sum, k : NumAdd(sum, NumMul(list[k], Of(NumMul(NumMul(NumFromInt(-2 * (k - 1)), MatrixPi), freq)))), PosZero, [k \in DOMAIN list |-> k])
      br == Sum(filter[1], MathCos)
      bi == Sum(filter[1], MathSin)
      ar == Sum(filter[2], MathCos)
      ai == Sum(filter[2], MathSin)
      size == NumAdd(NumMul(ar, ar), NumMul(ai, ai))
      real == NumDivide(NumAdd(NumMul(br, ar), NumMul(bi, ai)), size)
      imag == NumDivide(NumSub(NumMul(bi, ar), NumMul(br, ai)), size)
  IN <<MathSqrt(NumAdd(NumMul(real, real), NumMul(imag, imag))), MathAtan2(imag, real)>>

\* An analyser's smoothed magnitudes of its last frames (§1.8.6), from the ones before.
WaveSpectrum(samples, before, smoothing) ==
  LET size == Len(samples)
      Turn(n, k) == NumDivide(NumMul(NumMul(NumFromInt(2 * k), MatrixPi), NumFromInt(n - 1)), NumFromInt(size))
      Part(x) == StrToNum(x)
      Window(n) == NumAdd(NumSub(Part(N("0.42")), NumMul(WaveHalf, MathCos(Turn(n, 1)))), NumMul(Part(N("0.08")), MathCos(Turn(n, 2))))
      turned == WaveTurns([n \in 1..size |-> NumMul(samples[n], Window(n))] \o <<>>, WaveZeros(size))
      Size(k) == NumDivide(MathSqrt(NumAdd(NumMul(turned[1][k], turned[1][k]), NumMul(turned[2][k], turned[2][k]))), NumFromInt(size))
      Smooth(k) == NumAdd(NumMul(smoothing, IF before = Empty THEN PosZero ELSE before[k]), NumMul(NumSub(OneNum, smoothing), Size(k)))
  IN [k \in 1..(size \div 2) |-> LET smooth == Smooth(k) IN IF NumIsFinite(smooth) THEN smooth ELSE PosZero] \o <<>>

\* The octets of 32-bit floating-point numbers and back.
WaveBytes(numbers) == FoldLeftSeq([i \in DOMAIN numbers |-> FloatBytes(numbers[i], FloatFormat("float32"))])
WaveOfBytes(bytes) == [i \in 1..(Len(bytes) \div 4) |-> FloatFromBytes(SubSeq(bytes, 4 * i - 3, 4 * i), FloatFormat("float32"))] \o <<>>
\* One channel of the streams of many quanta.
WaveJoined(streams, k, count) == FoldLeftSeq([i \in DOMAIN streams |-> WaveWhole(streams[i][k], count)])
WaveResampled(channel, from, to) ==
  LET size == NumToInt(MathCeil(NumDivide(NumMul(NumFromInt(Len(channel)), to), from)))
      At(i) ==
        LET place == NumDivide(NumMul(NumFromInt(i - 1), from), to)
            low == NumToInt(MathFloor(place))
            part == NumSub(place, NumFromInt(low))
            Sample(k) == channel[IntegerMin(k, Len(channel))]
        IN MathFround(NumAdd(Sample(low + 1), NumMul(part, NumSub(Sample(low + 2), Sample(low + 1)))))
  IN IF from = to THEN channel ELSE [i \in 1..size |-> At(i)] \o <<>>
\* A half-band filter that changes the rate by two, with a memory of its last inputs.
WaveBandSize == 63
WaveBand ==
  LET At(k) ==
        LET n == k - 32
            turn == NumMul(NumDivide(NumFromInt(n), NumFromInt(2)), MatrixPi)
            window == NumAdd(NumAdd(StrToNum(N("0.42")), NumMul(WaveHalf, MathCos(NumDivide(turn, NumFromInt(16))))), NumMul(StrToNum(N("0.08")), MathCos(NumDivide(turn, NumFromInt(8)))))
        IN IF n = 0 THEN WaveHalf ELSE NumMul(NumDivide(NumMul(WaveHalf, MathSin(turn)), turn), window)
  IN [k \in 1..WaveBandSize |-> At(k)] \o <<>>
WaveBandStart == <<WaveZeros(WaveBandSize - 1), <<>>>>
WaveFaster(channel, count, memory) ==
  LET spread == IF channel = Empty THEN Empty ELSE [i \in 1..(2 * count) |-> IF i % 2 = 1 THEN NumMul(NumFromInt(2), channel[(i + 1) \div 2]) ELSE PosZero] \o <<>> IN
  WaveFiltered(spread, <<<<WaveBand, <<OneNum>>>>>>, 2 * count, memory)
WaveSlower(channel, count, memory) ==
  LET done == WaveFiltered(channel, <<<<WaveBand, <<OneNum>>>>>>, 2 * count, memory) IN
  <<IF done[1] = Empty THEN Empty ELSE [i \in 1..count |-> done[1][2 * i - 1]] \o <<>>, done[2]>>
