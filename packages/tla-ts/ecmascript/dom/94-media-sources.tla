\* Media Source Extensions. A MediaSource has the slots state, duration, element (the media element that it's attached to), buffers, active and range (its live seekable range,
\* or Absent). A SourceBuffer has source (Null once it's removed), type, format, isUpdating, isRemoving, mode, isMade (whether its
\* timestamps are generated), offset, low and high (its append window), input, done and phase (see MseRead), init, isPending (whether an initialization segment must come next),
\* groupStart, groupEnd, lanes, and audio and video (its tracks).
\* A lane is a track buffer: [number, isSound, sides, frames (in decode order, each with whether its coded frame group goes on), spans (the times that they cover), last, span, top (the highest end of the group, or Absent),
\* most (the highest end of all), isWanting (whether it needs a random access point)].
MseSourceStart == [state |-> "closed", duration |-> NaN, element |-> Null, buffers |-> <<>>, active |-> <<>>, range |-> Absent]
MseBufferStart ==
  [isUpdating |-> FALSE, isRemoving |-> FALSE, offset |-> PosZero, low |-> PosZero, high |-> PosInf, input |-> <<>>, done |-> 0, phase |-> "waiting", init |-> Absent, isPending |-> TRUE,
   groupStart |-> Absent, groupEnd |-> PosZero, lanes |-> <<>>, audio |-> <<>>, video |-> <<>>]
MseTyped(type) == [type |-> type, format |-> MseFormat(type), isMade |-> MseFormat(type) = "mpeg", mode |-> IF MseFormat(type) = "mpeg" THEN "sequence" ELSE "segments"]
\* How many octets of frames a SourceBuffer holds before it's full.
MseRoom == 1048576
MseTell(s, target, type) == WebAddTimer(s, NumFromInt(0), [kind |-> "mse", step |-> "fire", target |-> target, type |-> type]).s
MseList(s, source, which) == WebSame(s, source, which \o "List", "SourceBufferList", [source |-> source, which |-> which])
\* Takes back the task that would end a buffer's operation.
MseDrop(s, buffer) ==
  SetWebState(s, [tasks |-> SelectSeq(WebState(s).tasks, LAMBDA one : IF one.task.kind # "mse" THEN TRUE ELSE IF one.task.step = "fire" THEN TRUE ELSE one.task.buffer # buffer)])
MseTellList(s, source, which, type) == LET list == MseList(s, source, which) IN MseTell(list.s, Val(list), type)
\* The MediaSource that a media resource names, or Null.
MseNamed(s, input) ==
  LET entry == BlobUrlEntry(s, input)
      given == IF "type" \in DOMAIN input THEN input ELSE IF entry = Absent THEN Null ELSE entry.object
  IN IF given = Null THEN Null ELSE IF WebIs(s, given, "MediaSource") THEN given ELSE Null

\* Time ranges, as lists of a start and an end.
MseMet(one, other) ==
  LET With(range) == SelectSeq([i \in DOMAIN other |-> <<MathMax2(range[1], other[i][1]), MathMin2(range[2], other[i][2])>>] \o <<>>, LAMBDA part : NumLess(part[1], part[2]))
  IN ConcatMap(one, With)
MseEnd(spans) == IF spans = <<>> THEN PosZero ELSE spans[Len(spans)][2]
\* What several lists have in common, whose last ranges all reach the highest end once the source has ended (§5.1 and §10).
MseShared(lists, isEnded) ==
  LET most == ReelMost([i \in DOMAIN lists |-> MseEnd(lists[i])])
      Whole(spans) == IF isEnded /\ spans # <<>> THEN [spans EXCEPT ![Len(spans)] = <<@[1], most>>] ELSE spans
  IN IF lists = <<>> \/ most = PosZero THEN <<>> ELSE WebFold(LAMBDA acc, spans : MseMet(acc, Whole(spans)), <<<<PosZero, most>>>>, lists)
MseIsEnded(s, source) == O(s, source).slots.state = "ended"
MseBuffered(s, buffer) == LET own == O(s, buffer).slots IN MseShared([i \in DOMAIN own.lanes |-> own.lanes[i].spans] \o <<>>, MseIsEnded(s, own.source))
MsePlayable(s, source) == LET active == O(s, source).slots.active IN MseShared([i \in DOMAIN active |-> MseBuffered(s, active[i])] \o <<>>, MseIsEnded(s, source))
MseSeekable(s, source) ==
  LET own == O(s, source).slots
      ranges == MsePlayable(s, source)
      end == MseEnd(ranges)
  IN IF NumIsNaN(own.duration) THEN <<>> ELSE IF own.duration # PosInf THEN <<<<PosZero, own.duration>>>>
     ELSE IF own.range # Absent THEN <<IF ranges = <<>> THEN own.range ELSE <<MathMin2(own.range[1], ranges[1][1]), MathMax2(own.range[2], end)>>>> ELSE IF ranges = <<>> THEN <<>> ELSE <<<<PosZero, end>>>>
\* Frames that lie less than two frames apart play without a stall, so that they make one range (§5.3).
MseSpans(frames) ==
  LET sorted == SortSeq(frames, LAMBDA one, other : NumLess(one.pts, other.pts))
      gap == NumMul(NumFromInt(2), ReelMost([i \in DOMAIN frames |-> frames[i].span]))
      Join(acc, frame) ==
        LET end == NumAdd(frame.pts, frame.span)
        IN IF acc = <<>> THEN <<<<frame.pts, end>>>> ELSE IF NumLess(NumSubtract(frame.pts, MseEnd(acc)), gap) THEN [acc EXCEPT ![Len(acc)] = <<@[1], MathMax2(@[2], end)>>] ELSE Append(acc, <<frame.pts, end>>)
  IN WebFold(Join, <<>>, sorted)
\* Leaves out the frames that start in a range, and those that need them to decode, but maybe keeps the group that goes on.
MseCut(frames, from, to, isKeeping) ==
  LET Step(acc, frame) ==
        LET isIn == ~NumLess(frame.pts, from) /\ NumLess(frame.pts, to)
        IN IF isKeeping /\ frame.isGoing THEN [acc EXCEPT !.list = Append(@, frame)] ELSE IF isIn \/ (acc.isCut /\ ~frame.isKey) THEN [acc EXCEPT !.isCut = TRUE] ELSE [list |-> Append(acc.list, frame), isCut |-> FALSE]
  IN WebFold(Step, [list |-> <<>>, isCut |-> FALSE], frames).list

\* Attaches a source to an element (§3.15.1), and detaches it (§3.15.2).
MseAttach(s, element, source) ==
  LET opened == SetSlots(s, source, [state |-> "open", element |-> element])
      empty == [duration |-> NaN, width |-> 0, height |-> 0, audio |-> <<>>, video |-> <<>>, texts |-> <<>>, isShared |-> TRUE, begin |-> PosZero, size |-> 0]
  IN IF O(s, source).slots.state # "closed" THEN MediaFailed(s, element) ELSE MseTell(MediaDelays(MediaPut(opened, element, [feed |-> source, limit |-> PosInf, file |-> empty]), element, FALSE), source, N("sourceopen"))
MseDetach(s, element) ==
  LET source == MediaOf(s, element).feed
      own == O(s, source).slots
      Leave(t, buffer) == SetSlots(MseDrop(MseUntracked(t, buffer, element), buffer), buffer, [source |-> Null, isUpdating |-> FALSE])
      left == WebFold(Leave, s, own.buffers)
      s1 == SetSlots(MediaPut(left, element, [feed |-> Null, limit |-> PosInf]), source, [state |-> "closed", duration |-> NaN, element |-> Null, buffers |-> <<>>, active |-> <<>>])
      s2 == IF own.active = <<>> THEN s1 ELSE MseTellList(s1, source, "active", N("removesourcebuffer"))
      s3 == IF own.buffers = <<>> THEN s2 ELSE MseTellList(s2, source, "buffers", N("removesourcebuffer"))
  IN IF source = Null THEN s ELSE MseTell(s3, source, N("sourceclose"))

\* Looks at what an element holds for its position, which sets its ready state (§3.15.4) and ends a seek that waited for frames.
MseLook(s, element) ==
  LET wasPlaying == MediaIsPlaying(s, element)
      s1 == MediaSettle(s, element)
      m == MediaOf(s1, element)
      now == m.position
      ranges == MsePlayable(s1, m.feed)
      isEnded == MseIsEnded(s1, m.feed)
      \* As in browsers, playback may start up to a second before the first frame, and passes gaps of up to an eighth of one.
      IsNear(range) == IF NumLess(now, range[1]) THEN ~NumLess(IF range = ranges[1] THEN OneNum ELSE StrToNum(N("0.125")), NumSubtract(range[1], now)) ELSE ~NumLess(range[2], now)
      met == SelectSeq(ranges, IsNear)
      end == IF met = <<>> THEN now ELSE MseEnd(met)
      isAt == end = now
      isLong == ~NumLess(end, MediaDuration(m)) \/ ~NumLess(NumSubtract(end, now), NumFromInt(3))
      ready == IF met = <<>> \/ (m.isSeeking /\ isAt /\ ~isEnded) THEN 1 ELSE IF isAt \/ MediaIsPending(s1, element) THEN 2 ELSE IF isLong THEN 4 ELSE 3
      s2 == MediaPut(s1, element, [limit |-> end])
      s3 == MediaSetReady(IF met = <<>> THEN s2 ELSE MseSized(s2, element, now), element, ready)
      s4 == IF wasPlaying /\ ready < 3 /\ ~MediaHasEnded(s3, element) THEN MediaFire(MediaFire(s3, element, N("timeupdate")), element, N("waiting")) ELSE s3
  IN IF MediaOf(s, element).ready = 0 THEN s ELSE IF m.isSeeking /\ ready >= 2 THEN MediaTask(s4, element, [step |-> "sought", seek |-> m.seek]) ELSE MediaSettle(s4, element)
\* Gives a video the size of the frame at a time.
MseSized(s, element, now) ==
  LET lanes == ConcatMap(O(s, MediaOf(s, element).feed).slots.active, LAMBDA buffer : SelectSeq(O(s, buffer).slots.lanes, LAMBDA lane : ~lane.isSound /\ lane.frames # <<>>))
      Later(best, frame) == IF NumLess(now, frame.pts) THEN best ELSE IF NumLess(frame.pts, best.pts) THEN best ELSE frame
      sides == WebFold(Later, [lanes[1].frames[1] EXCEPT !.pts = NumNeg(PosInf)], lanes[1].frames).sides
  IN IF lanes = <<>> THEN s ELSE MseResized(s, element, sides)
MseResized(s, element, sides) ==
  LET file == MediaOf(s, element).file
  IN IF <<file.width, file.height>> = sides \/ ~WebIs(s, element, "HTMLVideoElement") THEN s ELSE MediaFire(MediaPut(s, element, [file |-> [file EXCEPT !.width = sides[1], !.height = sides[2]]]), element, N("resize"))

\* Duration change (§3.15.6).
MseLanes(s, source) == ConcatMap(O(s, source).slots.buffers, LAMBDA buffer : O(s, buffer).slots.lanes)
MseDuration(s, source, value) ==
  LET own == O(s, source).slots
      element == own.element
      lanes == MseLanes(s, source)
      most == ReelMost([i \in DOMAIN lanes |-> MseEnd(lanes[i].spans)])
      duration == IF NumLess(value, most) THEN most ELSE value
      s1 == MediaSettle(SetSlots(s, source, [duration |-> duration]), element)
      m == MediaOf(s1, element)
      s2 == MediaFire(MediaPut(s1, element, [file |-> [m.file EXCEPT !.duration = duration]]), element, N("durationchange"))
  IN IF own.duration = duration THEN s ELSE IF NumLess(duration, m.position) THEN MediaSeek(s2, element, duration) ELSE MediaSettle(s2, element)
\* End of stream (§3.15.7), whose error is network, decode or Absent.
MseFinish(s, source, error) ==
  LET element == O(s, source).slots.element
      lanes == MseLanes(s, source)
      most == ReelMost([i \in DOMAIN lanes |-> MseEnd(lanes[i].spans)])
      ended == MseTell(SetSlots(s, source, [state |-> "ended"]), source, N("sourceended"))
      looked == MseLook(MseDuration(ended, source, most), element)
      isOver == MediaHasEnded(looked, element) /\ ~MediaOf(looked, element).isSeeking
  IN IF error # Absent THEN IF MediaOf(s, element).ready = 0 THEN MediaFailed(ended, element) ELSE MediaTask(ended, element, [step |-> "broken", code |-> IF error = "network" THEN 2 ELSE 3])
     ELSE IF isOver THEN MediaReached(looked, element) ELSE looked
MseBroke(s, element, code) ==
  LET error == WebAlloc(s, "MediaError", [code |-> code]) IN WebFire(MediaDelays(MediaPut(MediaSettle(error.s, element), element, [error |-> error.v, network |-> 1]), element, FALSE), element, N("error")).s

\* Brings activeSourceBuffers up to date with the tracks that are on (§3.15.5).
MseTracked(s, source) ==
  LET own == O(s, source).slots
      IsOn(buffer) == LET slots == O(s, buffer).slots IN \E track \in Range(slots.audio \o slots.video) : O(s, track).slots.isOn
      active == SelectSeq(own.buffers, IsOn)
      s1 == SetSlots(s, source, [active |-> active])
      gained == IF Range(active) \subseteq Range(own.active) THEN s1 ELSE MseTellList(s1, source, "active", N("addsourcebuffer"))
  IN IF Range(own.active) \subseteq Range(active) THEN gained ELSE MseTellList(gained, source, "active", N("removesourcebuffer"))
MseTrackChanged(s, track) ==
  LET buffer == WebSlotOr(s, track, "feed", Null)
      source == IF buffer = Null THEN Null ELSE O(s, buffer).slots.source
  IN IF source = Null THEN s ELSE MseLook(MseTracked(s, source), O(s, source).slots.element)
MseTrackList(s, buffer, kind) == WebSame(s, buffer, kind \o "List", IF kind = "audio" THEN "AudioTrackList" ELSE "VideoTrackList", [media |-> Null, feed |-> buffer])
\* Adds the tracks of an initialization segment to a SourceBuffer and to its element.
MseTracks(s, buffer, element, kind, list) ==
  LET before == Len(MediaOf(s, element)[kind])
      s1 == MediaTracks(s, element, kind, list)
      made == WebFrom(MediaOf(s1, element)[kind], before + 1)
      own == MseTrackList(SetSlots(s1, buffer, kind :> made), buffer, kind)
      Add(t, track) == WebFireWith(SetSlots(t, track, [feed |-> buffer]), Val(own), "TrackEvent", N("addtrack"), [track |-> track]).s
  IN IF list = <<>> THEN s ELSE WebFold(Add, own.s, made)
MseUntrack(s, buffer, element, kind) ==
  LET gone == O(s, buffer).slots[kind]
      own == MseTrackList(s, buffer, kind)
      all == IF kind = "audio" THEN HTMLMediaElement_get_audioTracks(own.s, element) ELSE HTMLMediaElement_get_videoTracks(own.s, element)
      s1 == SetSlots(MediaPut(all.s, element, kind :> SelectSeq(MediaOf(s, element)[kind], LAMBDA track : track \notin Range(gone))), buffer, kind :> <<>>)
      Told(t, track) == MediaTask(MediaTask(t, element, [step |-> "event", target |-> Val(own), type |-> N("removetrack"), track |-> track]), element, [step |-> "event", target |-> Val(all), type |-> N("removetrack"), track |-> track])
      isChanged == \E i \in DOMAIN gone : O(s, gone[i]).slots.isOn
      s2 == WebFold(LAMBDA t, track : SetSlots(Told(t, track), track, [feed |-> Null]), s1, gone)
  IN IF gone = <<>> THEN s ELSE IF isChanged THEN MediaTask(s2, element, [step |-> "fire", target |-> Val(all), type |-> N("change")]) ELSE s2
MseUntracked(s, buffer, element) == MseUntrack(MseUntrack(s, buffer, element, "audio"), buffer, element, "video")

\* Appending (§5.5).
MseReset(own) ==
  [own EXCEPT !.input = <<>>, !.done = 0, !.phase = "waiting", !.groupStart = IF own.mode = "sequence" THEN own.groupEnd ELSE @,
              !.lanes = [i \in DOMAIN @ |-> [@[i] EXCEPT !.last = Absent, !.span = Absent, !.top = Absent, !.isWanting = TRUE, !.frames = [j \in DOMAIN @ |-> [@[j] EXCEPT !.isGoing = FALSE]] \o <<>>]] \o <<>>]
\* An initialization segment, which gives Absent where it doesn't fit the earlier ones (§5.5.7).
MseInit(s, buffer, init) ==
  LET own == O(s, buffer).slots
      source == own.source
      element == O(s, source).slots.element
      sides == <<init.file.width, init.file.height>>
      Of(list, isSound) == SelectSeq(list, LAMBDA one : one.isSound = isSound)
      Numbers(list) == [i \in DOMAIN list |-> list[i].number] \o <<>>
      Fits(isSound) == LET was == Of(own.lanes, isSound)
                           now == Of(init.tracks, isSound)
                       IN Len(was) = Len(now) /\ (Len(now) < 2 \/ Numbers(was) = Numbers(now))
      Fresh(track) == [number |-> track.number, isSound |-> track.isSound, sides |-> sides, frames |-> <<>>, spans |-> <<>>, last |-> Absent, span |-> Absent, top |-> Absent, most |-> PosZero, isWanting |-> TRUE]
      Kept(track) ==
        LET was == Of(own.lanes, track.isSound)
            at == Len(Of(SubSeq(init.tracks, 1, CHOOSE i \in DOMAIN init.tracks : init.tracks[i] = track), track.isSound))
        IN [was[at] EXCEPT !.number = track.number, !.sides = sides, !.isWanting = TRUE]
      isFirst == own.lanes = <<>>
      lanes == [i \in DOMAIN init.tracks |-> IF isFirst THEN Fresh(init.tracks[i]) ELSE Kept(init.tracks[i])] \o <<>>
      timed == IF NumIsNaN(O(s, source).slots.duration) THEN MseDuration(s, source, init.file.duration) ELSE s
      s1 == SetSlots(timed, buffer, [lanes |-> lanes, init |-> init, isPending |-> FALSE])
      s2 == IF isFirst THEN MseTracked(MseTracks(MseTracks(s1, buffer, element, "audio", init.file.audio), buffer, element, "video", init.file.video), source) ELSE s1
      isReady == \A other \in Range(O(s2, source).slots.buffers) : O(s2, other).slots.lanes # <<>>
      m == MediaOf(s2, element)
      s3 == MediaPut(MediaSetReady(IF init.file.video = <<>> THEN s2 ELSE MseResized(s2, element, sides), element, 1), element, [start |-> PosZero])
  IN IF ~isFirst /\ ~(Fits(TRUE) /\ Fits(FALSE)) THEN Absent
     ELSE IF ~isReady \/ m.ready # 0 THEN s2 ELSE IF NumLess(PosZero, m.start) THEN MediaSeek(s3, element, m.start) ELSE s3
\* Coded frame processing (§5.5.8), for one frame.
MseTake(given, frame) ==
  LET raw == IF given.isMade THEN PosZero ELSE frame.pts
      isStart == given.mode = "sequence" /\ given.groupStart # Absent
      Wanting(lanes) == [i \in DOMAIN lanes |-> [lanes[i] EXCEPT !.isWanting = TRUE]] \o <<>>
      own == IF isStart THEN [given EXCEPT !.offset = NumSubtract(given.groupStart, raw), !.groupEnd = given.groupStart, !.groupStart = Absent, !.lanes = Wanting(@)] ELSE given
      pts == NumAdd(raw, own.offset)
      dts == NumAdd(IF own.isMade THEN PosZero ELSE frame.dts, own.offset)
      end == NumAdd(pts, frame.span)
      at == CHOOSE i \in DOMAIN own.lanes : own.lanes[i].number = frame.number
      lane == own.lanes[at]
      isBreak == IF lane.last = Absent THEN FALSE ELSE NumLess(dts, lane.last) \/ NumLess(NumMul(NumFromInt(2), lane.span), NumSubtract(dts, lane.last))
      broken == [MseReset([own EXCEPT !.groupEnd = IF own.mode = "segments" THEN pts ELSE @]) EXCEPT !.input = own.input, !.done = own.done, !.phase = own.phase]
      isOut == NumLess(pts, own.low) \/ NumLess(own.high, end)
      \* A frame that starts within a microsecond before this one is replaced too.
      from == IF lane.top = Absent THEN NumSubtract(pts, NumDivide(OneNum, NumFromInt(1000000))) ELSE IF NumLess(pts, lane.top) THEN Absent ELSE lane.top
      isClear == IF from = Absent THEN TRUE ELSE ~NumLess(from, lane.most)
      kept == IF isClear THEN lane.frames ELSE MseCut(lane.frames, from, end, TRUE)
      made == [pts |-> pts, dts |-> dts, span |-> frame.span, isKey |-> frame.isKey, size |-> frame.size, sides |-> lane.sides, isGoing |-> TRUE]
      isLast == IF kept = <<>> THEN TRUE ELSE ~NumLess(dts, kept[Len(kept)].dts)
      frames == IF isLast THEN Append(kept, made) ELSE SelectSeq(kept, LAMBDA one : ~NumLess(dts, one.dts)) \o <<made>> \o SelectSeq(kept, LAMBDA one : NumLess(dts, one.dts))
      next == [lane EXCEPT !.frames = frames, !.last = dts, !.span = frame.span, !.top = IF @ = Absent THEN end ELSE MathMax2(@, end), !.most = MathMax2(@, end), !.isWanting = FALSE]
  IN IF isBreak THEN MseTake(broken, frame) ELSE IF isOut THEN [own EXCEPT !.lanes[at].isWanting = TRUE] ELSE IF lane.isWanting /\ ~frame.isKey THEN own
     ELSE [own EXCEPT !.lanes[at] = next, !.groupEnd = MathMax2(@, end), !.offset = IF own.isMade THEN end ELSE @]
MseFrames(s, buffer, frames) ==
  LET own == WebFold(MseTake, O(s, buffer).slots, frames)
      s1 == SetSlots(s, buffer, [own EXCEPT !.lanes = [i \in DOMAIN @ |-> [@[i] EXCEPT !.spans = MseSpans(own.lanes[i].frames)]] \o <<>>])
  IN IF NumLess(O(s, own.source).slots.duration, own.groupEnd) THEN MseDuration(s1, own.source, own.groupEnd) ELSE s1
MseFed(s, buffer) ==
  LET own == O(s, buffer).slots
      source == own.source
      reading == MseRead(own.format, own.input, IF own.isPending THEN Absent ELSE own.init, own.done)
      Step(acc, step) ==
        LET done == IF "init" \in DOMAIN step THEN MseInit(acc.s, buffer, step.init) ELSE MseFrames(acc.s, buffer, step.frames)
        IN IF acc.isBad THEN acc ELSE IF done = Absent THEN [acc EXCEPT !.isBad = TRUE] ELSE [acc EXCEPT !.s = done]
      fed == WebFold(Step, [s |-> s, isBad |-> FALSE], reading.steps)
      held == SetSlots(fed.s, buffer, [input |-> reading.rest, done |-> reading.done, phase |-> reading.phase, isUpdating |-> FALSE])
      failed == MseTell(MseTell(SetSlots(fed.s, buffer, [MseReset(O(fed.s, buffer).slots) EXCEPT !.isUpdating = FALSE]), buffer, N("error")), buffer, N("updateend"))
  IN IF fed.isBad \/ reading.isBad THEN MseFinish(failed, source, "decode") ELSE MseTell(MseTell(MseLook(held, O(s, source).slots.element), buffer, N("update")), buffer, N("updateend"))
\* Coded frame removal (§5.5.9).
MseRemoved(s, buffer, from, to) ==
  LET own == O(s, buffer).slots
      Left(lane) ==
        LET keys == SelectSeq(lane.frames, LAMBDA frame : frame.isKey /\ ~NumLess(frame.pts, to))
            end == IF keys = <<>> THEN PosInf ELSE WebFold(LAMBDA least, frame : MathMin2(least, frame.pts), PosInf, keys)
            frames == MseCut(lane.frames, from, end, FALSE)
        IN [lane EXCEPT !.frames = frames, !.spans = MseSpans(frames)]
      s1 == SetSlots(s, buffer, [lanes |-> [i \in DOMAIN own.lanes |-> Left(own.lanes[i])] \o <<>>, isUpdating |-> FALSE, isRemoving |-> FALSE])
  IN MseTell(MseTell(MseLook(s1, O(s, own.source).slots.element), buffer, N("update")), buffer, N("updateend"))
MseRunTask(s, task) ==
  CASE task.step = "fire" -> WebFire(s, task.target, task.type).s
    [] task.step = "fed" -> MseFed(s, task.buffer)
    [] OTHER -> MseRemoved(s, task.buffer, task.from, task.to)
\* Starts an operation of a SourceBuffer, which a task ends.
MseStart(s, buffer, fields, task) ==
  WebAddTimer(MseTell(SetSlots(s, buffer, fields @@ [isUpdating |-> TRUE]), buffer, N("updatestart")), NumFromInt(0), [kind |-> "mse", buffer |-> buffer] @@ task).s
MseStop(s, buffer) ==
  LET own == O(s, buffer).slots IN IF ~own.isUpdating THEN s ELSE MseTell(MseTell(SetSlots(MseDrop(s, buffer), buffer, [isUpdating |-> FALSE, isRemoving |-> FALSE]), buffer, N("abort")), buffer, N("updateend"))
\* An operation on a source that had ended opens it again.
MseReopen(s, source) == IF MseIsEnded(s, source) THEN MseTell(SetSlots(s, source, [state |-> "open"]), source, N("sourceopen")) ELSE s
MseIsBusy(s, buffer) == LET own == O(s, buffer).slots IN own.source = Null \/ own.isUpdating

MediaSource_new(s, this, a) == Ok(SetSlots(s, this, MseSourceStart), this)
MediaSource_get_sourceBuffers(s, this) == MseList(s, this, "buffers")
MediaSource_get_activeSourceBuffers(s, this) == MseList(s, this, "active")
MediaSource_get_readyState(s, this) == LET state == O(s, this).slots.state IN Ok(s, Str(CASE state = "closed" -> N("closed") [] state = "open" -> N("open") [] OTHER -> N("ended")))
MediaSource_get_duration(s, this) == Ok(s, Num(O(s, this).slots.duration))
MediaSource_set_duration(s, this, v) ==
  LET own == O(s, this).slots
      frames == ConcatMap(MseLanes(s, this), LAMBDA lane : lane.frames)
      isBusy == own.state # "open" \/ \E buffer \in Range(own.buffers) : O(s, buffer).slots.isUpdating
  IN IF NumIsNaN(v.value) \/ NumLess(v.value, PosZero) THEN ThrowTypeError(s) ELSE IF isBusy \/ NumLess(v.value, ReelMost([i \in DOMAIN frames |-> frames[i].pts])) THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(MseLook(MseDuration(s, this, v.value), own.element), Undefined)
\* Only a window's MediaSource can be attached on this host.
MediaSource_get_canConstructInDedicatedWorker(s, this) == Ok(s, False)
MediaSource_isTypeSupported(s, this, a) == Ok(s, Bool(MseFormat(a[1].value) # Absent))
MediaSource_addSourceBuffer(s, this, a) ==
  LET own == O(s, this).slots
      type == a[1].value
      made == WebAlloc(s, "SourceBuffer", [source |-> this] @@ MseTyped(type) @@ MseBufferStart)
  IN IF type = <<>> THEN ThrowTypeError(s) ELSE IF MseFormat(type) = Absent THEN WebThrow(s, "NotSupportedError") ELSE IF own.state # "open" THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(MseTellList(SetSlots(made.s, this, [buffers |-> Append(own.buffers, made.v)]), this, "buffers", N("addsourcebuffer")), made.v)
MediaSource_removeSourceBuffer(s, this, a) ==
  LET own == O(s, this).slots
      s1 == MseUntracked(MseStop(s, a[1]), a[1], own.element)
      s2 == MseTracked(s1, this)
      s3 == MseTellList(SetSlots(SetSlots(s2, a[1], [source |-> Null]), this, [buffers |-> SelectSeq(own.buffers, LAMBDA buffer : buffer # a[1])]), this, "buffers", N("removesourcebuffer"))
  IN IF a[1] \notin Range(own.buffers) THEN WebThrow(s, "NotFoundError") ELSE Ok(MseLook(s3, own.element), Undefined)
MediaSource_endOfStream(s, this, a) ==
  LET own == O(s, this).slots
      isBusy == own.state # "open" \/ \E buffer \in Range(own.buffers) : O(s, buffer).slots.isUpdating
  IN IF isBusy THEN WebThrow(s, "InvalidStateError") ELSE Ok(MseFinish(s, this, IF a[1] = Absent THEN Absent ELSE IF a[1].value = N("network") THEN "network" ELSE "decode"), Undefined)
MediaSource_setLiveSeekableRange(s, this, a) ==
  IF O(s, this).slots.state # "open" THEN WebThrow(s, "InvalidStateError") ELSE IF NumLess(a[1].value, PosZero) \/ NumLess(a[2].value, a[1].value) THEN ThrowTypeError(s)
  ELSE Ok(SetSlots(s, this, [range |-> <<a[1].value, a[2].value>>]), Undefined)
MediaSource_clearLiveSeekableRange(s, this, a) == IF O(s, this).slots.state # "open" THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(s, this, [range |-> Absent]), Undefined)
MseListed(s, this) == LET slots == O(s, this).slots IN O(s, slots.source).slots[slots.which]
SourceBufferList_count(s, this) == Len(MseListed(s, this))
SourceBufferList_at(s, this, i) == Ok(s, MseListed(s, this)[i + 1])
SourceBufferList_get_length(s, this) == Ok(s, IntV(SourceBufferList_count(s, this)))

SourceBuffer_get_mode(s, this) == Ok(s, Str(IF O(s, this).slots.mode = "segments" THEN N("segments") ELSE N("sequence")))
SourceBuffer_set_mode(s, this, v) ==
  LET own == O(s, this).slots
      isSequence == v.value = N("sequence")
      s1 == MseReopen(s, own.source)
  IN IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF own.isMade /\ ~isSequence THEN ThrowTypeError(s) ELSE IF own.phase = "media" THEN WebThrow(s1, "InvalidStateError")
     ELSE Ok(SetSlots(s1, this, IF isSequence THEN [mode |-> "sequence", groupStart |-> own.groupEnd] ELSE [mode |-> "segments"]), Undefined)
SourceBuffer_get_updating(s, this) == Ok(s, Bool(O(s, this).slots.isUpdating))
SourceBuffer_get_buffered(s, this) ==
  LET ranges == MseBuffered(s, this)
      last == WebSlotOr(s, this, "ranges", Null)
      isSame == IF last = Null THEN FALSE ELSE O(s, last).slots.ranges = ranges
      made == MediaRanges(s, ranges)
  IN IF O(s, this).slots.source = Null THEN WebThrow(s, "InvalidStateError") ELSE IF isSame THEN Ok(s, last) ELSE Ok(SetSlots(made.s, this, [ranges |-> Val(made)]), Val(made))
SourceBuffer_get_timestampOffset(s, this) == Ok(s, Num(O(s, this).slots.offset))
SourceBuffer_set_timestampOffset(s, this, v) ==
  LET own == O(s, this).slots
      s1 == MseReopen(s, own.source)
  IN IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF own.phase = "media" THEN WebThrow(s1, "InvalidStateError")
     ELSE Ok(SetSlots(s1, this, [offset |-> v.value, groupStart |-> IF own.mode = "sequence" THEN v.value ELSE own.groupStart]), Undefined)
SourceBuffer_get_audioTracks(s, this) == MseTrackList(s, this, "audio")
SourceBuffer_get_videoTracks(s, this) == MseTrackList(s, this, "video")
SourceBuffer_get_textTracks(s, this) == WebSame(s, this, "textList", "TextTrackList", [media |-> Null])
SourceBuffer_get_appendWindowStart(s, this) == Ok(s, Num(O(s, this).slots.low))
SourceBuffer_set_appendWindowStart(s, this, v) ==
  IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF NumLess(v.value, PosZero) \/ ~NumLess(v.value, O(s, this).slots.high) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [low |-> v.value]), Undefined)
SourceBuffer_get_appendWindowEnd(s, this) == Ok(s, Num(O(s, this).slots.high))
SourceBuffer_set_appendWindowEnd(s, this, v) ==
  IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF ~NumLess(O(s, this).slots.low, v.value) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [high |-> v.value]), Undefined)
SourceBuffer_appendBuffer(s, this, a) ==
  LET own == O(s, this).slots
      source == FrameSource(s, a[1])
      bytes == BufferBytes(s, source.buffer, source.offset, source.length)
      element == O(s, own.source).slots.element
      held == WebFold(LAMBDA total, lane : WebFold(LAMBDA sum, frame : sum + frame.size, total, lane.frames), 0, own.lanes)
      s1 == MseReopen(s, own.source)
  IN IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF MediaOf(s, element).error # Null THEN WebThrow(s, "InvalidStateError") ELSE IF held >= MseRoom THEN WebThrowQuota(s1, Null, Null)
     ELSE Ok(MseStart(s1, this, [input |-> own.input \o bytes], [step |-> "fed"]), Undefined)
SourceBuffer_abort(s, this, a) ==
  LET own == O(s, this).slots
      s1 == MseStop(s, this)
  IN IF own.source = Null THEN WebThrow(s, "InvalidStateError") ELSE IF O(s, own.source).slots.state # "open" \/ own.isRemoving THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(SetSlots(s1, this, [MseReset(O(s1, this).slots) EXCEPT !.low = PosZero, !.high = PosInf]), Undefined)
SourceBuffer_changeType(s, this, a) ==
  LET own == O(s, this).slots
      type == a[1].value
      changed == MseTyped(type) @@ [MseReset(own) EXCEPT !.isPending = TRUE]
      mode == IF MseTyped(type).isMade THEN "sequence" ELSE own.mode
  IN IF type = <<>> THEN ThrowTypeError(s) ELSE IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF MseFormat(type) = Absent THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(SetSlots(MseReopen(s, own.source), this, [changed EXCEPT !.mode = mode, !.groupStart = IF mode = "sequence" THEN own.groupEnd ELSE @]), Undefined)
SourceBuffer_remove(s, this, a) ==
  LET own == O(s, this).slots
      duration == O(s, own.source).slots.duration
      from == a[1].value
  IN IF MseIsBusy(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF NumIsNaN(duration) \/ NumLess(from, PosZero) \/ NumLess(duration, from) \/ ~NumLess(from, a[2].value) THEN ThrowTypeError(s)
     ELSE Ok(MseStart(MseReopen(s, own.source), this, [isRemoving |-> TRUE], [step |-> "cut", from |-> from, to |-> a[2].value]), Undefined)
AudioTrack_get_sourceBuffer(s, this) == Ok(s, WebSlotOr(s, this, "feed", Null))
VideoTrack_get_sourceBuffer(s, this) == Ok(s, WebSlotOr(s, this, "feed", Null))
TextTrack_get_sourceBuffer(s, this) == Ok(s, Null)
