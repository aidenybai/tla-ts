\* Streams in media elements (Media Capture and Streams §6) and streams of elements (Media Capture from DOM Elements). A media element's captures are the streams that
\* captureStream() gave, each with its tracks as <<the element's own track, the stream's>>. A canvas's captures are the sources of its tracks.
CaptureIsStream(s, v) == IF v = Null THEN FALSE ELSE WebIs(s, v, "MediaStream")
CapturePlayer(s, element, provider) ==
  LET old == MediaOf(s, element).provider
      Left(t) == IF CaptureIsStream(t, old) THEN SetSlots(t, old, [players |-> SelectSeq(O(t, old).slots.players, LAMBDA one : one # element)]) ELSE t
      s1 == MediaPut(Left(s), element, [provider |-> provider, isStream |-> CaptureIsStream(s, provider)])
  IN IF CaptureIsStream(s, provider) THEN SetSlots(s1, provider, [players |-> Append(O(s1, provider).slots.players, element)]) ELSE s1
\* The size of the frames that an element would show, or Absent before the first.
CaptureShown(s, tracks) ==
  LET HasFrame(track) == O(s, O(s, track).slots.source).slots.image # Absent
      ready == SelectSeq(tracks, HasFrame)
      settings == O(s, ready[1]).slots.settings
      image == O(s, O(s, ready[1]).slots.source).slots.image
  IN IF ready = <<>> THEN Absent ELSE IF "width" \in DOMAIN settings THEN [track |-> ready[1], width |-> settings["width"].value.i, height |-> settings["height"].value.i] ELSE [track |-> ready[1], width |-> image.width, height |-> image.height]
CaptureEntries(s, tracks) == [i \in DOMAIN tracks |-> [id |-> O(s, tracks[i]).slots.id, kind |-> N("main"), label |-> O(s, tracks[i]).slots.label, language |-> <<>>]] \o <<>>
\* Looks at an element's stream again: it may start, change its tracks or its size, or end.
CapturePlayed(s, element) ==
  LET m == MediaOf(s, element)
      stream == m.provider
      isVideo == WebIs(s, element, "HTMLVideoElement")
      audio == CaptureLive(s, stream, "audio")
      video == IF isVideo THEN CaptureLive(s, stream, "video") ELSE <<>>
      isActive == audio # <<>> \/ video # <<>>
      shown == CaptureShown(s, video)
      width == IF shown = Absent THEN 0 ELSE shown.width
      height == IF shown = Absent THEN 0 ELSE shown.height
      file == [duration |-> PosInf, width |-> width, height |-> height, audio |-> CaptureEntries(s, audio), video |-> CaptureEntries(s, video), texts |-> <<>>, begin |-> PosZero, isShared |-> TRUE]
      isReady == isActive /\ (video = <<>> \/ shown # Absent)
      now == MediaPosition(s, m)
      settled == MediaSettle(s, element)
      ended == MediaPut(settled, element, [file |-> [m.file EXCEPT !.duration = now], position |-> now, since |-> Absent, tick |-> MediaOf(settled, element).tick + 1])
      told == MediaFire(MediaSetReady(ended, element, 2), element, N("durationchange"))
      s1 == CaptureListTracks(CaptureListTracks(s, element, "audio", file.audio), element, "video", file.video)
      isResized == shown # Absent /\ (width # m.file.width \/ height # m.file.height)
      s2 == IF isResized THEN MediaFire(MediaPut(s1, element, [file |-> [m.file EXCEPT !.width = width, !.height = height]]), element, N("resize")) ELSE s1
      again == MediaFire(MediaPut(s2, element, [file |-> [MediaOf(s2, element).file EXCEPT !.duration = PosInf]]), element, N("durationchange"))
  IN IF ~m.isStream THEN s ELSE IF m.ready = 0 THEN IF isReady /\ m.network = 2 THEN MediaGot(s, [element |-> element, run |-> m.run, entry |-> Absent, file |-> file]) ELSE s
     ELSE IF ~isActive THEN IF MediaHasEnded(s, element) THEN s ELSE MediaEnded(told, element)
     ELSE IF ~MediaHasEnded(s, element) THEN s2 ELSE IF m.isPaused /\ ~WebHasAttr(s, element, N("autoplay")) THEN s2
     ELSE IF m.isPaused THEN MediaPlay(MediaSetReady(again, element, 4), element) ELSE MediaSetReady(again, element, 4)
\* Gives an element the tracks that its stream has now.
CaptureListTracks(s, element, kind, entries) ==
  LET own == MediaOf(s, element)[kind]
      ids == {entries[i].id : i \in DOMAIN entries}
      gone == SelectSeq(own, LAMBDA track : O(s, track).slots.id \notin ids)
      kept == {O(s, own[i]).slots.id : i \in DOMAIN own}
      fresh == SelectSeq(entries, LAMBDA entry : entry.id \notin kept)
      list == IF kind = "audio" THEN HTMLMediaElement_get_audioTracks(s, element) ELSE HTMLMediaElement_get_videoTracks(s, element)
      Lose(t, track) == MediaTask(MediaPut(t, element, kind :> SelectSeq(MediaOf(t, element)[kind], LAMBDA one : one # track)), element, [step |-> "event", target |-> Val(list), type |-> N("removetrack"), track |-> track])
  IN IF gone = <<>> /\ fresh = <<>> THEN s ELSE MediaTracks(WebFold(Lose, list.s, gone), element, kind, fresh)
\* The picture that an element with a stream shows: a track that is disabled or muted is black.
CapturePicture(s, element) == CapturePictured(s, CaptureShown(s, CaptureLive(s, MediaOf(s, element).provider, "video")))
CapturePictured(s, shown) ==
  LET slots == O(s, shown.track).slots
      image == O(s, slots.source).slots.image
      black == CanvasImage(shown.width, shown.height, [CanvasPlain EXCEPT !.isOpaque = TRUE])
      own == CanvasImage(shown.width, shown.height, CanvasPlain)
  IN IF ~slots.isEnabled \/ slots.isMuted THEN black ELSE IF image.k = "ops" /\ image.ops = <<>> /\ image.isOpaque THEN black
     ELSE IF image.width = shown.width /\ image.height = shown.height THEN image ELSE [k |-> "frame", width |-> shown.width, height |-> shown.height, space |-> N("srgb")]

\* Streams of media elements (§2.1). The tracks of a stream follow in a task the ones that the element plays.
CaptureSoon(s, element) ==
  IF WebSlotOr(s, element, "captures", <<>>) = <<>> \/ WebFlag(s, element, "isCaptureDue") THEN s
  ELSE MediaIn(SetSlots(s, element, [isCaptureDue |-> TRUE]), element, LAMBDA t : MediaTask(t, element, [step |-> "capture"]))
CaptureFollow(s, element) ==
  LET m == MediaOf(s, element)
      IsOn(track) == O(s, track).slots.isOn
      isOver == m.ready = 0 \/ MediaHasEnded(s, element)
      wanted == IF isOver THEN <<>> ELSE SelectSeq(m.audio, IsOn) \o (IF WebIs(s, element, "HTMLVideoElement") THEN SelectSeq(m.video, IsOn) ELSE <<>>)
      isMuted == ~MediaIsPlaying(s, element) \/ ~m.file.isShared \/ m.rate = PosZero
      One(t, capture) ==
        LET gone == SelectSeq(capture.pairs, LAMBDA pair : pair[1] \notin Range(wanted))
            kept == SelectSeq(capture.pairs, LAMBDA pair : pair[1] \in Range(wanted))
            known == {kept[i][1] : i \in DOMAIN kept}
            Tell(u, type, track) == WebFireWith(u, capture.stream, "MediaStreamTrackEvent", type, [track |-> track]).s
            Make(acc, own) ==
              LET isAudio == own \in Range(m.audio)
                  frame == [k |-> "frame", width |-> m.file.width, height |-> m.file.height, space |-> N("srgb")]
                  source == CaptureSource(acc.s, [kind |-> "element", type |-> IF isAudio THEN "audio" ELSE "video", label |-> O(s, own).slots.label, isMuted |-> isMuted, owner |-> element,
                                                  modes |-> IF isAudio THEN <<>> ELSE <<<<m.file.width, m.file.height, NumFromInt(30)>>>>, image |-> IF isAudio THEN Absent ELSE frame])
                  track == CaptureTrack(CaptureTied(source.s, source.v), source.v)
              IN [s |-> CaptureJoin(track.s, capture.stream, track.v), pairs |-> Append(acc.pairs, <<own, track.v>>)]
            s1 == WebFold(LAMBDA u, pair : CaptureEnded(u, pair[2]), t, gone)
            s2 == WebFold(LAMBDA u, pair : CapturePart(u, capture.stream, pair[2]), s1, gone)
            made == WebFold(Make, [s |-> s2, pairs |-> <<>>], SelectSeq(wanted, LAMBDA own : own \notin known))
            now == [capture EXCEPT !.pairs = kept \o made.pairs]
            others == [i \in DOMAIN O(made.s, element).slots.captures |-> IF O(made.s, element).slots.captures[i].stream = capture.stream THEN now ELSE O(made.s, element).slots.captures[i]] \o <<>>
            s3 == SetSlots(made.s, element, [captures |-> others])
            s4 == WebFold(LAMBDA u, pair : CaptureMuteAll(u, O(u, pair[2]).slots.source, isMuted), s3, SelectSeq(kept, LAMBDA pair : O(s, O(s, pair[2]).slots.source).slots.isMuted # isMuted))
        IN WebFold(LAMBDA u, pair : Tell(u, N("addtrack"), pair[2]), WebFold(LAMBDA u, pair : Tell(u, N("removetrack"), pair[2]), s4, gone), made.pairs)
  IN WebFold(One, SetSlots(s, element, [isCaptureDue |-> FALSE]), WebSlotOr(s, element, "captures", <<>>))
HTMLMediaElement_captureStream(s, this, a) ==
  LET made == CaptureStream(s, <<>>)
      m == MediaOf(s, this)
      s1 == SetSlots(made.s, this, [captures |-> Append(WebSlotOr(s, this, "captures", <<>>), [stream |-> made.v, pairs |-> <<>>])])
  IN Ok(CaptureCopy(s1, this, made.v), made.v)
\* A stream of an element that plays already has its tracks from the start, without events.
CaptureCopy(s, element, stream) ==
  LET list == O(s, element).slots.captures
      alone == CaptureFollow(SetSlots(s, element, [captures |-> SelectSeq(list, LAMBDA one : one.stream = stream)]), element)
  IN IF MediaOf(s, element).ready = 0 THEN s ELSE SetSlots(alone, element, [captures |-> SelectSeq(list, LAMBDA one : one.stream # stream) \o O(alone, element).slots.captures])

\* Streams of canvases (§3). A canvas is painted in a task after it was drawn to, which gives a frame to each track that asked for one.
HTMLCanvasElement_captureStream(s, this, a) ==
  LET own == CanvasOf(s, this)
      rate == IF a[1] = Absent THEN Absent ELSE a[1].value
      source == CaptureSource(s, [kind |-> "canvas", type |-> "video", owner |-> this, rate |-> rate, isAsked |-> TRUE, askedAt |-> WebState(s).time])
      track == CaptureTrack(CaptureTied(source.s, source.v), source.v)
      stream == CaptureStream(track.s, <<track.v>>)
      s1 == SetSlots(stream.s, this, [captures |-> Append(SelectSeq(WebSlotOr(s, this, "captures", <<>>), LAMBDA one : ~O(s, one).slots.isStopped), source.v)])
      isFresh == IF "drawn" \in DOMAIN own THEN WebState(s).time - own.drawn < 17 ELSE FALSE
  IN IF ~own.isClean THEN WebThrow(s, "SecurityError") ELSE IF rate # Absent /\ (IF rate = Absent THEN FALSE ELSE NumLess(rate, PosZero)) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(IF isFresh THEN CaptureDrawn(s1, this) ELSE s1, stream.v)
CaptureDrawn(s, canvas) ==
  IF WebSlotOr(s, canvas, "captures", <<>>) = <<>> \/ WebFlag(s, canvas, "isPaintDue") THEN s ELSE CaptureTask(SetSlots(s, canvas, [isPaintDue |-> TRUE]), [step |-> "paint", canvas |-> canvas])
\* Gives the tracks of a source whose frames have another size now their settings.
CaptureFitted(s, source) ==
  LET Fit(t, track) ==
        LET chosen == CaptureSelect(O(t, source).slots, O(t, track).slots.constraints).settings
            free == CaptureSelect(O(t, source).slots, <<>>).settings
        IN CaptureTold(SetSlots(t, track, [settings |-> IF chosen = Absent THEN free ELSE chosen]), track)
  IN WebFold(Fit, s, O(s, source).slots.tracks)
CapturePainted(s, canvas) ==
  LET own == CanvasOf(s, canvas)
      now == WebState(s).time
      Give(t, source) ==
        LET slots == O(t, source).slots
            isTimed == slots.rate # Absent
            isDue == IF ~isTimed THEN TRUE ELSE slots.isAsked \/ (NumLess(PosZero, slots.rate) /\ ~NumLess(NumMul(NumFromInt(now - slots.askedAt), slots.rate), NumFromInt(1000)))
            rate == IF ~isTimed THEN NumFromInt(60) ELSE IF NumIsZero(slots.rate) THEN NumFromInt(60) ELSE slots.rate
            s1 == SetSlots(t, source, [image |-> own.image, count |-> slots.count + 1, isAsked |-> FALSE, askedAt |-> now, modes |-> <<<<own.image.width, own.image.height, rate>>>>])
        IN IF slots.isStopped THEN t ELSE IF ~own.isClean THEN IF slots.isMuted THEN t ELSE CaptureMuteAll(t, source, TRUE)
           ELSE IF ~isDue \/ own.image.width = 0 \/ own.image.height = 0 THEN t ELSE FeedPlain(CaptureFitted(s1, source), source)
  IN WebFold(Give, SetSlots(s, canvas, [isPaintDue |-> FALSE]), O(s, canvas).slots.captures)
CanvasCaptureMediaStreamTrack_get_canvas(s, this) == Ok(s, O(s, O(s, this).slots.source).slots.owner)
CanvasCaptureMediaStreamTrack_requestFrame(s, this, a) == Ok(SetSlots(s, O(s, this).slots.source, [isAsked |-> TRUE]), Undefined)
