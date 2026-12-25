\* The nodes that write to media streams and read from them (§1.25 to §1.27 of Web Audio). A node that writes keeps what it got in its memory, [first, blocks]:
\* the frame of the first block and the streams of the quanta from there on. Those who read it are two quanta late, so that another context has rendered what they need.
MediaStreamAudioDestinationNode_new(s, this, a) ==
  LET r == AudioNodeInit(s, this, [AudioNodeSlots("output", a[1], 1, 0) EXCEPT !.mode = N("explicit")], <<>>, a[2])
      source == CaptureSource(r.s, [kind |-> "audio", type |-> "audio", owner |-> this, fixed |-> [sampleRate |-> Num(O(s, a[1]).slots.rate), channelCount |-> IntV(O(r.s, this).slots.count)]])
      track == CaptureTrack(CaptureTied(source.s, source.v), source.v)
      stream == CaptureStream(track.s, <<track.v>>)
  IN IF IsAbrupt(r) THEN r ELSE Ok(AudioPull(SetSlots(stream.s, this, [stream |-> stream.v]), a[1], this), this)
WebSlots_MediaStreamAudioDestinationNode == {"stream"}
AudioContext_createMediaStreamDestination(s, this, a) == AudioMake(s, "MediaStreamAudioDestinationNode", MediaStreamAudioDestinationNode_new, <<this, AudioOptions(s, "AudioNodeOptions")>>)
MediaStreamAudioSourceNode_new(s, this, a) ==
  LET stream == a[2]["mediaStream"]
      tracks == CaptureTracks(s, stream, "audio")
      Before(one, other) == LexLess(O(s, one).slots.id, O(s, other).slots.id)
      first == WebFold(LAMBDA found, track : IF Before(track, found) THEN track ELSE found, tracks[1], tracks)
  IN IF tracks = <<>> THEN WebThrow(s, "InvalidStateError") ELSE AudioNodeInit(s, this, [mediaStream |-> stream, track |-> first] @@ AudioNodeSlots("stream", a[1], 0, 1), <<>>, <<>>)
WebSlots_MediaStreamAudioSourceNode == {"mediaStream"}
AudioContext_createMediaStreamSource(s, this, a) == AudioMake(s, "MediaStreamAudioSourceNode", MediaStreamAudioSourceNode_new, <<this, "mediaStream" :> a[1]>>)
MediaStreamTrackAudioSourceNode_new(s, this, a) ==
  LET track == a[2]["mediaStreamTrack"] IN
  IF O(s, track).slots.kind # "audio" THEN WebThrow(s, "InvalidStateError") ELSE AudioNodeInit(s, this, [track |-> track] @@ AudioNodeSlots("stream", a[1], 0, 1), <<>>, <<>>)
AudioContext_createMediaStreamTrackSource(s, this, a) == AudioMake(s, "MediaStreamTrackAudioSourceNode", MediaStreamTrackAudioSourceNode_new, <<this, "mediaStreamTrack" :> a[1]>>)

\* The track that a node hears, or Absent. An element plays the enabled audio tracks of its stream, of which the host has at most one that isn't silent.
AudioTrackOf(s, slots) ==
  IF slots.kind = "stream" THEN IF O(s, slots.track).slots.isLive THEN slots.track ELSE Absent ELSE
  LET list == CaptureLive(s, HTMLMediaElement_get_srcObject(s, slots.mediaElement).c.value, "audio")
      loud == SelectSeq(list, LAMBDA track : AudioWriter(s, track) # Absent)
  IN IF ~MediaOf(s, slots.mediaElement).isStream THEN Absent ELSE IF ~MediaIsPlaying(s, slots.mediaElement) \/ list = <<>> THEN Absent ELSE (loud \o list)[1]
\* The node that writes what a track gives, or Absent for silence.
AudioWriter(s, track) ==
  LET slots == O(s, track).slots
      source == O(s, slots.source).slots
  IN IF ~slots.isEnabled \/ slots.isMuted \/ source.isStopped \/ source.kind # "audio" THEN Absent ELSE source.owner
\* What the entry of a node that reads needs of the state: the track and the writer, the place of the writer in the same plan or 0, its memory and clock otherwise, and the volume.
AudioHeard(s, context, slots, place) ==
  LET track == AudioTrackOf(s, slots)
      writer == IF track = Absent THEN Absent ELSE AudioWriter(s, track)
      from == O(s, O(s, writer).slots.context).slots
      element == slots.mediaElement
      gain == IF slots.kind = "stream" THEN OneNum ELSE IF Val(HTMLMediaElement_get_muted(s, element)) = True THEN PosZero ELSE Val(HTMLMediaElement_get_volume(s, element)).value
  IN IF writer = Absent THEN [isLive |-> track # Absent, isSilent |-> TRUE]
     ELSE [isLive |-> TRUE, isSilent |-> from.since = Absent \/ NumIsZero(gain), writer |-> writer, at |-> IF writer.id \in DOMAIN place THEN place[writer.id] ELSE 0, memory |-> O(s, writer).slots.memory, from |-> from,
           to |-> O(s, context).slots, gain |-> gain]
AudioSampled(samples, place, step, count) ==
  LET At(i) ==
        LET at == NumAdd(place, NumMul(NumFromInt(i - 1), step))
            low == NumToInt(MathFloor(at))
            part == NumSub(at, NumFromInt(low))
        IN IF NumIsZero(part) THEN samples[low + 1] ELSE MathFround(NumAdd(NumMul(samples[low + 1], NumSub(OneNum, part)), NumMul(samples[low + 2], part)))
  IN [i \in 1..count |-> At(i)] \o <<>>
AudioHear(run, entry, quantum) ==
  LET heard == entry.heard
      from == heard.from
      to == heard.to
      memory == IF heard.at = 0 THEN heard.memory ELSE run.memories[heard.at]
      step == NumDivide(from.rate, to.rate)
      ahead == NumAdd(NumDivide(NumMul(NumFromInt(to.since - from.since), from.rate), NumFromInt(1000)), NumMul(NumFromInt(run.frame - to.base), step))
      exact == NumAdd(NumFromInt(from.base - 2 * from.quantum), ahead)
      start == IF step = OneNum THEN MathRound(exact) ELSE exact
      low == NumToInt(MathFloor(start))
      most == NumToInt(MathFloor(NumAdd(start, NumMul(NumFromInt(quantum - 1), step)))) + 1
      Floor(at) == IF at >= 0 THEN at \div from.quantum ELSE -((from.quantum - 1 - at) \div from.quantum)
      Piece(i) == LET at == Floor(low) + i - 1 - memory.first \div from.quantum + 1 IN IF at \in DOMAIN memory.blocks THEN memory.blocks[at] ELSE <<Empty>>
      pieces == [i \in 1..(Floor(most) - Floor(low) + 1) |-> Piece(i)] \o <<>>
      size == WebFold(LAMBDA t, piece : IntegerMax(t, Len(piece)), 1, pieces)
      wide == [i \in DOMAIN pieces |-> WaveMixed(pieces[i], size, TRUE)] \o <<>>
      Channel(k) == IF \A i \in DOMAIN wide : wide[i][k] = Empty THEN Empty
                    ELSE WaveScaled(AudioSampled(WaveJoined(wide, k, from.quantum), NumSub(start, NumFromInt(Floor(low) * from.quantum)), step, quantum), <<heard.gain>>)
  IN IF ~heard.isLive THEN AudioIdle(entry, Absent) ELSE IF heard.isSilent THEN AudioDone(<<<<Empty>>>>, Absent, TRUE) ELSE IF memory = Absent THEN AudioDone(<<<<Empty>>>>, Absent, TRUE)
     ELSE AudioDone(<<[k \in 1..size |-> Channel(k)] \o <<>>>>, Absent, TRUE)
AudioWrite(run, in, memory, quantum) ==
  LET isNext == IF memory = Absent THEN FALSE ELSE memory.first + Len(memory.blocks) * quantum = run.frame
      kept == IF isNext THEN memory.blocks ELSE <<>>
      gone == IntegerMax(0, Len(kept) + 1 - WaveCeiling(32768, quantum))
  IN AudioDone(<<>>, [first |-> run.frame - (Len(kept) - gone) * quantum, blocks |-> Append(SubSeq(kept, gone + 1, Len(kept)), in.stream)], in.isLive)
\* Lets the contexts whose nodes a plan hears render up to now.
AudioHearOthers(s, context, plan) ==
  LET Hear(t, entry) ==
        LET other == O(t, entry.heard.writer).slots.context IN
        IF O(t, other).slots.since = Absent \/ O(t, other).slots.isRendering THEN t ELSE AudioCatchUp(t, other)
      heard == SelectSeq(plan, LAMBDA entry : IF entry.heard = Absent THEN FALSE ELSE "writer" \in DOMAIN entry.heard /\ (IF "writer" \in DOMAIN entry.heard THEN entry.heard.at = 0 ELSE FALSE))
  IN IF heard = <<>> THEN s ELSE SetSlots(WebFold(Hear, SetSlots(s, context, [isRendering |-> TRUE]), heard), context, [isRendering |-> FALSE])
