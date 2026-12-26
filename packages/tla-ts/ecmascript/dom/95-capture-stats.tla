\* What the devices of a host deliver to a track, and its statistics (Media Capture Extensions §3). A camera or a screen makes 30 frames a second and a microphone 100 buffers,
\* counted from the start of the clock. A track's mark is that count when it last started to get them, and passed the <<delivered, total>> ones before that.
CaptureCount(s, kind) == NumToInt(MathFloor(NumDivide(WebClockNumber(s), IF kind \in {"camera", "screen"} THEN NumDivide(NumFromInt(1000), NumFromInt(30)) ELSE NumFromInt(10))))
CaptureFlows(slots) == slots.isLive /\ slots.isEnabled /\ ~slots.isMuted
\* The frames that a track has got, where a camera leaves some out for a lower rate.
CapturePassed(s, track) ==
  LET slots == O(s, track).slots
      kind == O(s, slots.source).slots.kind
      now == CaptureCount(s, kind)
      Kept(count) == IF slots.kind = "audio" THEN count ELSE NumToInt(MathFloor(NumDivide(NumMul(NumFromInt(count), slots.settings["frameRate"].value), NumFromInt(30))))
  IN IF kind \notin {"camera", "microphone", "screen"} \/ ~CaptureFlows(slots) THEN slots.passed ELSE <<slots.passed[1] + Kept(now) - Kept(slots.mark), slots.passed[2] + now - slots.mark>>
\* Changes the slots of a track that the flow of its frames depends on.
CaptureChange(s, track, fields) ==
  LET s1 == MuxBefore(s, track) IN MuxAfter(SetSlots(s1, track, [passed |-> CapturePassed(s1, track), mark |-> CaptureCount(s1, O(s1, O(s1, track).slots.source).slots.kind)] @@ fields), track)
MediaStreamTrack_get_stats(s, this) ==
  LET kind == O(s, O(s, this).slots.source).slots.kind
      slots == [track |-> this, isTold |-> FALSE, told |-> <<0, 0>>, isolation |-> Null]
  IN IF kind = "microphone" THEN WebSame(s, this, "stats", "MediaStreamTrackAudioStats", slots) ELSE IF kind \in {"camera", "screen"} /\ O(s, this).slots.kind = "video" THEN WebSame(s, this, "stats", "MediaStreamTrackVideoStats", slots) ELSE Ok(s, Null)
\* The statistics stay as they are until the script's turn ends. In a silent room voice isolation has nothing to remove.
CaptureTell(s, stats, Of(_)) ==
  LET slots == O(s, stats).slots
      s1 == WebClockTick(s)
      settings == O(s, slots.track).slots.settings
      isIsolated == IF "voiceIsolation" \in DOMAIN settings THEN settings["voiceIsolation"] = True ELSE FALSE
      told == StreamMicrotask(SetSlots(s1, stats, [isTold |-> TRUE, told |-> CapturePassed(s1, slots.track), isolation |-> IF isIsolated THEN IntV(0) ELSE Null]), "audioStats", stats, Undefined)
      now == IF slots.isTold THEN s ELSE told
  IN Ok(now, Of(O(now, stats).slots))
MediaStreamTrackVideoStats_get_deliveredFrames(s, this) == CaptureTell(s, this, LAMBDA slots : IntV(slots.told[1]))
MediaStreamTrackVideoStats_get_discardedFrames(s, this) == CaptureTell(s, this, LAMBDA slots : IntV(slots.told[2] - slots.told[1]))
MediaStreamTrackVideoStats_get_totalFrames(s, this) == CaptureTell(s, this, LAMBDA slots : IntV(slots.told[2]))
CaptureLatency(s, stats) == CaptureTell(s, stats, LAMBDA slots : IntV(IF slots.told[2] = 0 THEN 0 ELSE 10))
CaptureIsolation(s, stats) == CaptureTell(s, stats, LAMBDA slots : slots.isolation)
CaptureHeard(s, stats) == CaptureTell(s, stats, LAMBDA slots : Num(NumMul(NumFromInt(480), NumFromInt(slots.told[2]))))
CaptureLasted(s, stats) == CaptureTell(s, stats, LAMBDA slots : Num(NumMul(NumFromInt(10), NumFromInt(slots.told[2]))))
MediaStreamTrackAudioStats_get_deliveredFrames(s, this) == CaptureHeard(s, this)
MediaStreamTrackAudioStats_get_deliveredFramesDuration(s, this) == CaptureLasted(s, this)
MediaStreamTrackAudioStats_get_totalFrames(s, this) == CaptureHeard(s, this)
MediaStreamTrackAudioStats_get_totalFramesDuration(s, this) == CaptureLasted(s, this)
MediaStreamTrackAudioStats_get_latency(s, this) == CaptureLatency(s, this)
MediaStreamTrackAudioStats_get_averageLatency(s, this) == CaptureLatency(s, this)
MediaStreamTrackAudioStats_get_minimumLatency(s, this) == CaptureLatency(s, this)
MediaStreamTrackAudioStats_get_maximumLatency(s, this) == CaptureLatency(s, this)
MediaStreamTrackAudioStats_resetLatency(s, this, a) == Ok(CaptureLatency(s, this).s, Undefined)
MediaStreamTrackAudioStats_get_voiceIsolationEffort(s, this) == CaptureIsolation(s, this)
MediaStreamTrackAudioStats_get_averageVoiceIsolationEffort(s, this) == CaptureIsolation(s, this)
MediaStreamTrackAudioStats_get_minimumVoiceIsolationEffort(s, this) == CaptureIsolation(s, this)
MediaStreamTrackAudioStats_get_maximumVoiceIsolationEffort(s, this) == CaptureIsolation(s, this)
MediaStreamTrackAudioStats_resetVoiceIsolationEffort(s, this, a) == Ok(CaptureIsolation(s, this).s, Undefined)

\* The camera, microphone and usermedia elements (§14). A click of the user asks for the devices.
CaptureButtons == {N("camera"), N("microphone"), N("usermedia")}
\* Such an element is a button in a secure context, and shows its fallback content in others.
CaptureIsButton(s, element) == WebIsSecure(s) /\ WebIsHtml(s, element, CaptureButtons)
CaptureLoosen(constraints) ==
  LET IsLoose(v) == IF "type" \in DOMAIN v THEN TRUE ELSE DOMAIN v \cap {"exact", "min", "max"} = {}
  IN [name \in {x \in DOMAIN constraints : x # "advanced" /\ IsLoose(constraints[x])} |-> constraints[name]] @@ <<>>
CapturePress(s, element, event) ==
  LET name == O(s, element).slots.local
      held == WebSlotOr(s, element, "constraints", <<>>)
      Side(side) == CaptureLoosen(WebFieldOr(held, side, <<>>))
      wanted == CASE name = N("camera") -> [audio |-> False, video |-> CaptureLoosen(held)] [] name = N("microphone") -> [audio |-> CaptureLoosen(held), video |-> False] [] OTHER -> [audio |-> Side("audio"), video |-> Side("video")]
      error == WebException(s, "InvalidStateError", WebExceptionNames["InvalidStateError"])
      navigator == Window_get_navigator(s, WebWindowAt(s, s.realmId))
      devices == Navigator_get_mediaDevices(navigator.s, Val(navigator))
      asked == MediaDevices_getUserMedia(devices.s, Val(devices), <<wanted>>)
  IN IF ~WebIsSecure(s) \/ ~UserIsActive(s, s.realmId) THEN s
     ELSE IF ~O(s, event).slots.isTrusted THEN DeviceFireLater(SetSlots(error.s, element, [captureError |-> error.v]), element, N("error"))
     ELSE IF WebSlotOr(s, element, "captured", Null) # Null THEN s ELSE StreamUpon(asked.s, Val(asked), "capturePressed", "captureMissed", element)
CapturePressed(s, element, stream) ==
  LET isWhole == O(s, element).slots.local = N("usermedia") IN
  DeviceFireLater(SetSlots(s, element, [captured |-> IF isWhole THEN stream ELSE O(s, stream).slots.tracks[1]]), element, IF isWhole THEN N("stream") ELSE N("track"))
CaptureMissed(s, element, reason) ==
  IF WebSlotOr(s, reason, "name", <<>>) = N("NotAllowedError") THEN DeviceFireLater(s, element, N("cancel")) ELSE DeviceFireLater(SetSlots(s, element, [captureError |-> reason]), element, N("error"))
HTMLCameraElement_get_track(s, this) == Ok(s, WebSlotOr(s, this, "captured", Null))
HTMLCameraElement_get_error(s, this) == Ok(s, WebSlotOr(s, this, "captureError", Null))
HTMLCameraElement_setConstraints(s, this, a) == Ok(SetSlots(s, this, [constraints |-> a[1]]), Undefined)
HTMLMicrophoneElement_get_track(s, this) == HTMLCameraElement_get_track(s, this)
HTMLMicrophoneElement_get_error(s, this) == HTMLCameraElement_get_error(s, this)
HTMLMicrophoneElement_setConstraints(s, this, a) == HTMLCameraElement_setConstraints(s, this, a)
HTMLUserMediaElement_get_stream(s, this) == HTMLCameraElement_get_track(s, this)
HTMLUserMediaElement_get_error(s, this) == HTMLCameraElement_get_error(s, this)
HTMLUserMediaElement_setConstraints(s, this, a) == HTMLCameraElement_setConstraints(s, this, a)
