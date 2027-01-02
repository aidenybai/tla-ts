\* Media streams and their tracks (Media Capture and Streams §4). A source is a cell with slots kind (camera, microphone, canvas, element or audio), type (audio or video),
\* label, device, page (the one that made it), tracks (its live ones), isStopped, isMuted, modes (the sizes and rates that it gives by itself, each
\* <<width, height, rate>>), fixed (its settings that never change), image (its last frame, or Absent), count (its frames so far), owner and more of its kind.
CaptureSource(s, fields) ==
  StreamCell(s, fields @@ [label |-> <<>>, device |-> Absent, page |-> s.realmId, tracks |-> <<>>, isStopped |-> FALSE, isMuted |-> FALSE, modes |-> <<>>, fixed |-> <<>>, image |-> Absent, count |-> 0, owner |-> Null])
CaptureUuid(s) == LET made == Crypto_randomUUID(s, Null, <<>>) IN [s |-> made.s, v |-> Val(made).value]
CaptureFace(from) ==
  IF from.kind = "canvas" THEN "CanvasCaptureMediaStreamTrack" ELSE IF from.kind # "screen" \/ from.type = "audio" THEN "MediaStreamTrack"
  ELSE IF from.surface = N("browser") THEN "BrowserCaptureMediaStreamTrack" ELSE "MediaStreamTrack"
\* Creates a track of a source (§4.3).
CaptureTrack(s, source) ==
  LET from == O(s, source).slots
      id == CaptureUuid(s)
      settings == CaptureSelect(from, <<>>).settings
      made == WebAlloc(id.s, CaptureFace(from),
                       [source |-> source, id |-> id.v, kind |-> from.type, label |-> from.label, isLive |-> TRUE, isEnabled |-> TRUE, isMuted |-> from.isMuted, constraints |-> <<>>, settings |-> settings,
                        hint |-> <<>>, streams |-> <<>>, isDetached |-> FALSE, passed |-> <<0, 0>>, mark |-> CaptureCount(s, from.kind), crop |-> Null, bound |-> Null, sinks |-> <<>>, actions |-> IF CaptureFace(from) = "BrowserCaptureMediaStreamTrack" THEN WebPageAt(s, WebTopPage(s, from.page)).capture.actions ELSE <<>>, listeners |-> <<>>, handlers |-> <<>>])
  IN [s |-> SetSlots(made.s, source, [tracks |-> Append(from.tracks, made.v)]), v |-> made.v]
CaptureClone(s, track) ==
  LET old == O(s, track).slots
      made == CaptureTrack(s, old.source)
      s1 == SetSlots(made.s, made.v, [isLive |-> old.isLive, isEnabled |-> old.isEnabled, isMuted |-> old.isMuted, constraints |-> old.constraints, settings |-> old.settings, hint |-> old.hint])
  IN [s |-> IF old.isLive THEN s1 ELSE CaptureDrop(s1, made.v), v |-> made.v]
\* Tells a track's source that the track has ended, which stops a source without others.
CaptureDrop(s, track) ==
  LET source == O(s, track).slots.source
      rest == SelectSeq(O(s, source).slots.tracks, LAMBDA one : one # track)
  IN FeedEnd(SetSlots(s, source, [tracks |-> rest, isStopped |-> rest = <<>>]), track)
\* Media elements notice in a task that the tracks of their stream changed.
CaptureNoted(s, stream) == WebFold(LAMBDA t, element : MediaIn(t, element, LAMBDA u : MediaTask(u, element, [step |-> "stream"])), s, O(s, stream).slots.players)
CaptureTold(s, track) == WebFold(CaptureNoted, s, O(s, track).slots.streams)
CaptureStopped(s, track) == CaptureTold(CaptureDrop(CaptureChange(s, track, [isLive |-> FALSE]), track), track)
CaptureTask(s, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "capture"] @@ task).s
\* Queues a task in the page of a track.
CaptureLater(s, track, task) == LET id == WebHomeOf(s, track) IN IF WebPageAt(s, id).isClosed THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> CaptureTask(t, [track |-> track] @@ task)]).s
\* Ends a track for a reason other than stop().
CaptureEnd(s, track) == CaptureLater(s, track, [step |-> "end"])
CaptureEnded(s, track) == IF ~O(s, track).slots.isLive THEN s ELSE WebFire(CaptureStopped(s, track), track, N("ended")).s
CaptureMute(s, track, isMuted) == IF O(s, track).slots.isMuted = isMuted THEN s ELSE WebFire(CaptureChange(s, track, [isMuted |-> isMuted]), track, IF isMuted THEN N("mute") ELSE N("unmute")).s
CaptureMuteAll(s, source, isMuted) ==
  WebFold(LAMBDA t, track : CaptureLater(t, track, [step |-> "mute", isMuted |-> isMuted]), SetSlots(s, source, [isMuted |-> isMuted]), O(s, source).slots.tracks)
\* Stops the sources of a page that goes, with the tracks of theirs that live elsewhere, and the tracks that came to it.
CaptureLeave(s, id) ==
  LET own == WebPageAt(s, id).capture
      Stop(t, source) ==
        LET tracks == O(t, source).slots.tracks
            Quit(u, track) == IF WebHomeOf(u, track) = id THEN SetSlots(u, track, [isLive |-> FALSE]) ELSE CaptureEnd(u, track)
        IN SetSlots(WebFold(Quit, t, tracks), source, [tracks |-> <<>>, isStopped |-> TRUE])
      Lose(t, track) == IF O(t, track).slots.isLive THEN CaptureDrop(SetSlots(t, track, [isLive |-> FALSE]), track) ELSE t
  IN IF own.sources = <<>> /\ own.guests = <<>> THEN s ELSE SetWebPageAt(WebFold(Lose, WebFold(Stop, s, own.sources), own.guests), id, [capture |-> [own EXCEPT !.sources = <<>>, !.guests = <<>>]])
CaptureOwn(s) == WebPage(s).capture
CaptureOwnPut(s, fields) == SetWebPage(s, [capture |-> fields @@ CaptureOwn(s)])
CaptureTied(s, source) == CaptureOwnPut(s, [sources |-> Append(SelectSeq(CaptureOwn(s).sources, LAMBDA one : ~O(s, one).slots.isStopped), source)])

\* Constraints (§11). Settings are records of script values. What a constraint asks for is [min, max, exact, ideal], each Absent or a list of values, any of which will do.
CaptureInherent == {"deviceId", "groupId", "facingMode"}
CaptureVideoNames ==
  <<"deviceId", "groupId", "facingMode", "resizeMode", "width", "height", "aspectRatio", "frameRate", "backgroundBlur", "gestureReactions", "faceFraming", "eyeGazeCorrection", "humanFaceDetectionMode", "backgroundSegmentationMask", "displaySurface", "logicalSurface", "cursor",
  "whiteBalanceMode", "exposureMode", "focusMode", "pointsOfInterest", "exposureCompensation", "exposureTime", "colorTemperature", "iso", "brightness", "contrast", "saturation", "sharpness", "focusDistance", "pan", "tilt", "zoom", "torch">>
CaptureAudioNames == <<"deviceId", "groupId", "sampleRate", "sampleSize", "echoCancellation", "autoGainControl", "noiseSuppression", "latency", "channelCount", "voiceIsolation", "restrictOwnAudio", "suppressLocalAudioPlayback">>
CaptureUnits(name) == CASE name = "deviceId" -> N("deviceId") [] name = "whiteBalanceMode" -> N("whiteBalanceMode") [] name = "exposureMode" -> N("exposureMode") [] name = "focusMode" -> N("focusMode") [] name = "pointsOfInterest" -> N("pointsOfInterest") [] name = "exposureCompensation" -> N("exposureCompensation") [] name = "exposureTime" -> N("exposureTime") [] name = "colorTemperature" -> N("colorTemperature") [] name = "iso" -> N("iso") [] name = "brightness" -> N("brightness") [] name = "contrast" -> N("contrast") [] name = "saturation" -> N("saturation") [] name = "sharpness" -> N("sharpness") [] name = "focusDistance" -> N("focusDistance") [] name = "pan" -> N("pan") [] name = "tilt" -> N("tilt") [] name = "zoom" -> N("zoom") [] name = "torch" -> N("torch") [] name = "groupId" -> N("groupId") [] name = "facingMode" -> N("facingMode") [] name = "resizeMode" -> N("resizeMode") [] name = "width" -> N("width") [] name = "height" -> N("height") [] name = "aspectRatio" -> N("aspectRatio") [] name = "frameRate" -> N("frameRate") [] name = "backgroundBlur" -> N("backgroundBlur") [] name = "gestureReactions" -> N("gestureReactions") [] name = "faceFraming" -> N("faceFraming") [] name = "eyeGazeCorrection" -> N("eyeGazeCorrection") [] name = "humanFaceDetectionMode" -> N("humanFaceDetectionMode") [] name = "backgroundSegmentationMask" -> N("backgroundSegmentationMask") [] name = "sampleRate" -> N("sampleRate") [] name = "sampleSize" -> N("sampleSize") [] name = "echoCancellation" -> N("echoCancellation") [] name = "autoGainControl" -> N("autoGainControl") [] name = "noiseSuppression" -> N("noiseSuppression") [] name = "latency" -> N("latency") [] name = "channelCount" -> N("channelCount") [] name = "voiceIsolation" -> N("voiceIsolation") [] name = "displaySurface" -> N("displaySurface") [] name = "logicalSurface" -> N("logicalSurface") [] name = "cursor" -> N("cursor") [] name = "restrictOwnAudio" -> N("restrictOwnAudio") [] name = "suppressLocalAudioPlayback" -> N("suppressLocalAudioPlayback") [] OTHER -> <<>>
CaptureNames(type) == IF type = "video" THEN CaptureVideoNames ELSE CaptureAudioNames
CaptureNone == [min |-> Absent, max |-> Absent, exact |-> Absent, ideal |-> Absent]
CaptureRatio(x) == NumDivide(MathRound(NumMul(x, StrToNum(N("1e10")))), StrToNum(N("1e10")))
CaptureWant(constraint, name, isAdvanced) ==
  LET Rounded(v) == IF name = "aspectRatio" THEN Num(CaptureRatio(v.value)) ELSE v
      Items(v) == LET list == IF v.type = "sequence" THEN v.items ELSE <<v>> IN IF list = <<>> THEN Absent ELSE [i \in DOMAIN list |-> Rounded(list[i])] \o <<>>
      At(side) == IF side \notin DOMAIN constraint THEN Absent ELSE IF name = "pointsOfInterest" THEN constraint[side] ELSE Items(constraint[side])
  IN IF "type" \in DOMAIN constraint THEN IF isAdvanced THEN [CaptureNone EXCEPT !.exact = Items(constraint)] ELSE [CaptureNone EXCEPT !.ideal = Items(constraint)]
     ELSE [min |-> At("min"), max |-> At("max"), exact |-> At("exact"), ideal |-> At("ideal")]
\* The constraints of a set that apply to a type of track, each <<name, what it asks for>>.
CaptureWants(set, type, isAdvanced) ==
  LET names == SelectSeq(CaptureNames(type), LAMBDA name : name \in DOMAIN set) IN [i \in DOMAIN names |-> <<names[i], CaptureWant(set[names[i]], names[i], isAdvanced)>>] \o <<>>
CaptureIsRequired(want) == want.min # Absent \/ want.max # Absent \/ want.exact # Absent
CaptureIsOne(v, list) == \E i \in DOMAIN list : IF list[i].type = v.type THEN IF v.type = "number" THEN NumEqual(list[i].value, v.value) ELSE list[i] = v ELSE FALSE
CaptureMeets(settings, one) ==
  LET want == one[2]
      v == settings[one[1]]
  IN IF ~CaptureIsRequired(want) THEN TRUE ELSE IF one[1] \notin DOMAIN settings THEN FALSE
     ELSE /\ (IF want.min = Absent THEN TRUE ELSE ~NumLess(v.value, want.min[1].value))
          /\ (IF want.max = Absent THEN TRUE ELSE ~NumLess(want.max[1].value, v.value))
          /\ (IF want.exact = Absent THEN TRUE ELSE CaptureIsOne(v, want.exact))
CaptureDistance(settings, one) ==
  LET ideal == one[2].ideal
      v == settings[one[1]]
      Far(x, y) == IF NumEqual(x, y) THEN PosZero ELSE NumDivide(NumAbs(NumSubtract(x, y)), MathMax2(NumAbs(x), NumAbs(y)))
  IN IF ideal = Absent THEN PosZero ELSE IF one[1] \notin DOMAIN settings THEN OneNum
     ELSE IF v.type = "number" THEN Far(v.value, ideal[1].value) ELSE IF CaptureIsOne(v, ideal) THEN PosZero ELSE OneNum
\* The settings that a source can have, those that it prefers first. Of the sizes that it can crop and scale to, only ones that a constraint can tell apart are listed.
CaptureCandidates(from, wants) ==
  LET Of(name) == SelectSeq(wants, LAMBDA one : one[1] = name)
      Mentioned(name) == ConcatMap(Of(name), LAMBDA one : ConcatMap(<<"ideal", "exact", "max", "min">>, LAMBDA side : IF one[2][side] = Absent THEN <<>> ELSE one[2][side]))
      most == from.modes[CHOOSE i \in DOMAIN from.modes : \A j \in DOMAIN from.modes : from.modes[j][1] <= from.modes[i][1]]
      Within(name, limit) == LET list == Mentioned(name) IN
                             [i \in DOMAIN list |-> LET x == list[i].value IN IF ~NumLess(x, NumFromInt(limit)) THEN limit ELSE IF NumLess(x, OneNum) THEN 1 ELSE NumToSmallInt(MathCeil(x))] \o <<>>
      wide == Within("width", most[1])
      high == Within("height", most[2])
      ratios == Mentioned("aspectRatio")
      Whole(x) == IF NumLess(x, OneNum) \/ ~NumLess(x, NumFromInt(65536)) THEN 0 ELSE NumToSmallInt(MathRound(x))
      Shaped(width) == ConcatMap(from.modes, LAMBDA mode : <<<<width, (width * mode[2] + mode[1] \div 2) \div mode[1]>>>>)
      Tall(height) == ConcatMap(from.modes, LAMBDA mode : <<<<(height * mode[1] + mode[2] \div 2) \div mode[2], height>>>>)
      Ratioed(ratio) == ConcatMap(wide \o [i \in DOMAIN from.modes |-> from.modes[i][1]], LAMBDA width : <<<<width, Whole(NumDivide(NumFromInt(width), ratio.value))>>>>)
                        \o ConcatMap(high \o [i \in DOMAIN from.modes |-> from.modes[i][2]], LAMBDA height : <<<<Whole(NumMul(NumFromInt(height), ratio.value)), height>>>>)
      isWhole == from.kind = "screen"
      crops == SelectSeq((IF wide # <<>> /\ high # <<>> /\ ~isWhole THEN ConcatMap(wide, LAMBDA width : [i \in DOMAIN high |-> <<width, high[i]>>]) ELSE <<>>) \o ConcatMap(wide, Shaped) \o ConcatMap(high, Tall) \o (IF isWhole THEN <<>> ELSE ConcatMap(ratios, Ratioed)),
                         LAMBDA size : size[1] >= 1 /\ size[1] <= most[1] /\ size[2] >= 1 /\ size[2] <= most[2])
      rates == ConcatMap(Mentioned("frameRate"), LAMBDA v : IF ~NumLess(PosZero, v.value) THEN <<>> ELSE IF NumLess(v.value, most[3]) THEN <<v.value>> ELSE <<most[3]>>)
      Sized(width, height, rate, mode) ==
        [width |-> IntV(width), height |-> IntV(height), aspectRatio |-> Num(CaptureRatio(NumDivide(NumFromInt(width), NumFromInt(height)))), frameRate |-> Num(rate), resizeMode |-> mode] @@ from.fixed
      Rated(width, height) == ConcatMap(rates, LAMBDA rate : <<Sized(width, height, rate, SV("crop-and-scale"))>>)
      native == [i \in DOMAIN from.modes |-> Sized(from.modes[i][1], from.modes[i][2], from.modes[i][3], SV("none"))] \o <<>>
      scaled == [i \in DOMAIN from.modes |-> Sized(from.modes[i][1], from.modes[i][2], from.modes[i][3], SV("crop-and-scale"))] \o <<>>
      IsAsked(name) == Mentioned(name) # <<>>
      Choices(name, list) == IF IsAsked(name) THEN list ELSE SubSeq(list, 1, 1)
      Each(settings, name, list) == ConcatMap(settings, LAMBDA one : [i \in DOMAIN list |-> [one EXCEPT ![name] = list[i]]] \o <<>>)
      Toggled(list) == WebFold(LAMBDA acc, name : Each(acc, name, Choices(name, <<False, True>>)), list, IF from.kind = "camera" THEN <<"backgroundBlur", "faceFraming", "eyeGazeCorrection", "backgroundSegmentationMask">> ELSE <<>>)
      Pointed(list) == IF isWhole THEN Each(list, "cursor", Choices("cursor", CaptureCursors)) ELSE Toggled(list)
  IN IF from.type = "video" THEN Pointed(native \o scaled \o ConcatMap(from.modes, LAMBDA mode : Rated(mode[1], mode[2])) \o ConcatMap(crops, LAMBDA size : <<Sized(size[1], size[2], most[3], SV("crop-and-scale"))>> \o Rated(size[1], size[2])))
     ELSE IF isWhole THEN Each(Each(<<from.fixed>>, "restrictOwnAudio", Choices("restrictOwnAudio", <<False, True>>)), "suppressLocalAudioPlayback", Choices("suppressLocalAudioPlayback", <<False, True>>))
     ELSE IF from.kind # "microphone" THEN <<from.fixed>>
     ELSE Each(Each(Each(Each(Each(<<from.fixed>>, "echoCancellation", Choices("echoCancellation", CaptureEchoes)), "autoGainControl", Choices("autoGainControl", <<True, False>>)),
                    "noiseSuppression", Choices("noiseSuppression", <<True, False>>)), "channelCount", Choices("channelCount", <<IntV(1), IntV(2)>>)), "voiceIsolation", Choices("voiceIsolation", <<False, True>>))
\* What the camera can do to its picture, which is black, and leave.
CaptureToggles == [name \in {"backgroundBlur", "faceFraming", "eyeGazeCorrection", "backgroundSegmentationMask"} |-> <<False, True>>]
CaptureCursors == <<SV("always"), SV("motion"), SV("never")>>
CaptureEchoes == <<True, False, SV("all"), SV("remote-only")>>
\* The SelectSettings algorithm, as [settings, failed], with the name of a constraint that can't be met if settings is Absent.
\* A source without modes yet, such as a canvas before its first frame, meets everything.
CaptureSelect(from, constraints) ==
  LET basic == SelectSeq(CaptureWants(constraints, from.type, FALSE), LAMBDA one : from.kind # "screen" \/ one[1] # "displaySurface")
      sets == IF "advanced" \in DOMAIN constraints THEN constraints["advanced"] ELSE <<>>
      advanced == [i \in DOMAIN sets |-> CaptureWants(sets[i], from.type, TRUE)] \o <<>>
      Keep(acc, one) == IF acc.failed # "" THEN acc ELSE LET rest == SelectSeq(acc.list, LAMBDA settings : CaptureMeets(settings, one)) IN IF rest = <<>> THEN [acc EXCEPT !.failed = one[1]] ELSE [acc EXCEPT !.list = rest]
      met == WebFold(Keep, [list |-> CaptureCandidates(from, basic \o FoldLeftSeq(advanced)), failed |-> ""], basic)
      Narrow(list, set) == LET rest == SelectSeq(list, LAMBDA settings : \A i \in DOMAIN set : CaptureMeets(settings, set[i])) IN IF rest = <<>> THEN list ELSE rest
      left == WebFold(Narrow, met.list, advanced)
      Total(settings) == WebFold(LAMBDA sum, one : NumAdd(sum, CaptureDistance(settings, one)), PosZero, basic)
      Nearer(acc, settings) == LET far == Total(settings) IN IF acc.settings = Absent THEN [settings |-> settings, far |-> far] ELSE IF NumLess(far, acc.far) THEN [settings |-> settings, far |-> far] ELSE acc
  IN IF from.type = "video" /\ from.modes = <<>> THEN [settings |-> from.fixed, failed |-> ""]
     ELSE IF met.failed # "" THEN [settings |-> Absent, failed |-> met.failed] ELSE [settings |-> WebFold(Nearer, [settings |-> Absent, far |-> PosZero], left).settings, failed |-> ""]
CaptureFailure(s, constraint, message) == WebAlloc(s, "OverconstrainedError", [name |-> N("OverconstrainedError"), message |-> message, constraint |-> constraint])
CaptureCapabilities(from) ==
  LET most == from.modes[CHOOSE i \in DOMAIN from.modes : \A j \in DOMAIN from.modes : from.modes[j][1] <= from.modes[i][1]]
      Upto(least, limit) == [max |-> Num(limit), min |-> Num(least)]
      Listed(name) == IF name \in {"deviceId", "groupId", "displaySurface", "logicalSurface"} THEN from.fixed[name] ELSE IF from.fixed[name].type = "number" THEN Upto(from.fixed[name].value, from.fixed[name].value) ELSE <<from.fixed[name]>>
      own == [name \in DOMAIN from.fixed |-> Listed(name)]
      video == [width |-> Upto(OneNum, NumFromInt(most[1])), height |-> Upto(OneNum, NumFromInt(most[2])), frameRate |-> Upto(PosZero, most[3]), resizeMode |-> <<SV("none"), SV("crop-and-scale")>>,
                aspectRatio |-> Upto(CaptureRatio(NumDivide(OneNum, NumFromInt(most[2]))), NumFromInt(most[1]))]
      ratio == CaptureRatio(NumDivide(NumFromInt(most[1]), NumFromInt(most[2])))
      audio == [echoCancellation |-> CaptureEchoes, autoGainControl |-> <<True, False>>, noiseSuppression |-> <<True, False>>, voiceIsolation |-> <<False, True>>, channelCount |-> Upto(OneNum, NumFromInt(2))]
  IN IF from.type = "video" THEN IF from.kind = "generator" THEN FeedCapabilities @@ own ELSE IF from.modes = <<>> THEN own ELSE IF from.kind = "camera" THEN video @@ CaptureToggles @@ own ELSE IF from.kind = "screen" THEN [aspectRatio |-> Upto(ratio, ratio), cursor |-> CaptureCursors] @@ video @@ own ELSE video @@ own ELSE IF from.kind = "microphone" THEN audio @@ own ELSE own
CaptureGive(s, name, dictionary) == LET made == WebOfDictionary(s, name, dictionary) IN Ok(made.s, made.v)

MediaStreamTrack_get_kind(s, this) == Ok(s, IF O(s, this).slots.kind = "audio" THEN SV("audio") ELSE SV("video"))
MediaStreamTrack_get_id(s, this) == Ok(s, Str(O(s, this).slots.id))
MediaStreamTrack_get_label(s, this) == Ok(s, Str(O(s, this).slots.label))
MediaStreamTrack_get_enabled(s, this) == Ok(s, Bool(O(s, this).slots.isEnabled))
MediaStreamTrack_set_enabled(s, this, v) == Ok(CaptureChange(s, this, [isEnabled |-> v = True]), Undefined)
MediaStreamTrack_get_muted(s, this) == Ok(s, Bool(O(s, this).slots.isMuted))
MediaStreamTrack_get_readyState(s, this) == Ok(s, IF O(s, this).slots.isLive THEN SV("live") ELSE SV("ended"))
MediaStreamTrack_clone(s, this, a) == LET made == CaptureClone(s, this) IN Ok(made.s, made.v)
MediaStreamTrack_stop(s, this, a) == Ok(IF O(s, this).slots.isLive THEN CaptureStopped(s, this) ELSE s, Undefined)
MediaStreamTrack_getCapabilities(s, this, a) == CaptureGive(s, "MediaTrackCapabilities", CaptureCapabilities(O(s, O(s, this).slots.source).slots))
MediaStreamTrack_getConstraints(s, this, a) == CaptureGive(s, "MediaTrackConstraints", O(s, this).slots.constraints)
MediaStreamTrack_getSettings(s, this, a) ==
  LET slots == O(s, this).slots IN CaptureGive(s, "MediaTrackSettings", IF slots.isLive THEN slots.settings ELSE [name \in DOMAIN slots.settings \cap CaptureInherent |-> slots.settings[name]])
MediaStreamTrack_applyConstraints(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  IF ~O(s, this).slots.isLive THEN WebResolved(s, Undefined) ELSE Ok(CaptureTask(promise.s, [step |-> "apply", track |-> this, promise |-> promise.v, constraints |-> a[1]]), promise.v)
CaptureApplied(s, task) ==
  LET slots == O(s, task.track).slots
      chosen == CaptureSelect(O(s, slots.source).slots, task.constraints)
      failure == CaptureFailure(s, CaptureUnits(chosen.failed), <<>>)
      s1 == CaptureChange(s, task.track, [constraints |-> task.constraints, settings |-> chosen.settings])
  IN IF chosen.settings = Absent THEN StreamReject(failure.s, task.promise, failure.v) ELSE CaptureTold(StreamResolve(s1, task.promise, Undefined), task.track)
\* Content hints (MediaStreamTrack Content Hints §3).
CaptureHints(type) == IF type = "audio" THEN {<<>>, N("speech"), N("speech-recognition"), N("music")} ELSE {<<>>, N("motion"), N("detail"), N("text")}
MediaStreamTrack_get_contentHint(s, this) == Ok(s, Str(O(s, this).slots.hint))
MediaStreamTrack_set_contentHint(s, this, v) == Ok(IF v.value \in CaptureHints(O(s, this).slots.kind) THEN SetSlots(s, this, [hint |-> v.value]) ELSE s, Undefined)
OverconstrainedError_new(s, this, a) == Ok(SetSlots(s, this, [name |-> N("OverconstrainedError"), message |-> a[2].value, constraint |-> a[1].value]), this)
OverconstrainedError_get_constraint(s, this) == Ok(s, Str(O(s, this).slots.constraint))
MediaStreamTrackEvent_get_track(s, this) == WebEventGet(s, this, "track", Null)

\* Streams (§4.2), with slots id, tracks and players, the media elements that play them.
CaptureStreamInit(s, this, tracks) ==
  LET id == CaptureUuid(s)
      s1 == SetSlots(id.s, this, [id |-> id.v, tracks |-> <<>>, players |-> <<>>, recorders |-> <<>>, listeners |-> <<>>, handlers |-> <<>>])
  IN WebFold(LAMBDA t, track : CaptureJoin(t, this, track), s1, tracks)
CaptureStream(s, tracks) == LET made == WebAlloc(s, "MediaStream", <<>>) IN [s |-> CaptureStreamInit(made.s, made.v, tracks), v |-> made.v]
CaptureJoin(s, stream, track) ==
  LET list == O(s, stream).slots.tracks IN
  IF track \in Range(list) THEN s ELSE MuxChanged(CaptureNoted(SetSlots(SetSlots(s, stream, [tracks |-> Append(list, track)]), track, [streams |-> Append(O(s, track).slots.streams, stream)]), stream), stream)
CapturePart(s, stream, track) ==
  LET list == O(s, stream).slots.tracks
      Without(items, item) == SelectSeq(items, LAMBDA one : one # item)
  IN IF track \notin Range(list) THEN s ELSE MuxChanged(CaptureNoted(SetSlots(SetSlots(s, stream, [tracks |-> Without(list, track)]), track, [streams |-> Without(O(s, track).slots.streams, stream)]), stream), stream)
CaptureTracks(s, stream, type) == SelectSeq(O(s, stream).slots.tracks, LAMBDA track : O(s, track).slots.kind = type)
CaptureLive(s, stream, type) == SelectSeq(CaptureTracks(s, stream, type), LAMBDA track : O(s, track).slots.isLive)
CaptureIsActive(s, stream) == LET list == O(s, stream).slots.tracks IN \E i \in DOMAIN list : O(s, list[i]).slots.isLive
MediaStream_new(s, this, a) ==
  LET given == IF a = <<>> THEN <<>> ELSE IF a[1] = Absent THEN <<>> ELSE IF a[1].type = "sequence" THEN a[1].items ELSE O(s, a[1]).slots.tracks IN Ok(CaptureStreamInit(s, this, given), this)
MediaStream_get_id(s, this) == Ok(s, Str(O(s, this).slots.id))
MediaStream_get_active(s, this) == Ok(s, Bool(CaptureIsActive(s, this)))
MediaStream_getAudioTracks(s, this, a) == CreateArrayFromList(s, CaptureTracks(s, this, "audio"))
MediaStream_getVideoTracks(s, this, a) == CreateArrayFromList(s, CaptureTracks(s, this, "video"))
MediaStream_getTracks(s, this, a) == CreateArrayFromList(s, O(s, this).slots.tracks)
MediaStream_getTrackById(s, this, a) == LET found == SelectSeq(O(s, this).slots.tracks, LAMBDA track : O(s, track).slots.id = a[1].value) IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
MediaStream_addTrack(s, this, a) == Ok(CaptureJoin(s, this, a[1]), Undefined)
MediaStream_removeTrack(s, this, a) == Ok(CapturePart(s, this, a[1]), Undefined)
MediaStream_clone(s, this, a) ==
  LET Copy(got, track) == LET made == CaptureClone(got.s, track) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      copies == WebFold(Copy, [s |-> s, list |-> <<>>], O(s, this).slots.tracks)
      made == CaptureStream(copies.s, copies.list)
  IN Ok(made.s, made.v)

\* The transfer of a track (§4.3.5). The one that was sent stands for the track on its way.
CaptureIsMoved(s, v) == WebIs(s, v, "MediaStreamTrack") \/ WebIs(s, v, "MediaStreamTrackHandle")
CaptureSend(s, track) ==
  LET slots == O(s, track).slots
      holder == [kind |-> "track", old |-> track, isLive |-> slots.isLive, source |-> slots.source, settings |-> slots.settings, constraints |-> slots.constraints,
                 kept |-> [id |-> slots.id, kind |-> slots.kind, label |-> slots.label, isEnabled |-> slots.isEnabled, isMuted |-> slots.isMuted, hint |-> slots.hint]]
  IN IF slots.iface = "MediaStreamTrackHandle" THEN Ok(SetSlots(s, track, [track |-> Null, detached |-> TRUE]), [kind |-> "track", handled |-> slots.track])
     ELSE IF slots.isDetached THEN WebThrow(s, "DataCloneError") ELSE Ok(FeedEnd(CaptureTold(SetSlots(s, track, [isDetached |-> TRUE, isLive |-> FALSE]), track), track), holder)
CaptureReceive(s, holder) ==
  LET made == WebAlloc(s, "MediaStreamTrack", [source |-> holder.source, isLive |-> holder.isLive, settings |-> holder.settings, constraints |-> holder.constraints, streams |-> <<>>, sinks |-> <<>>, isDetached |-> FALSE, passed |-> <<0, 0>>, mark |-> CaptureCount(s, O(s, holder.source).slots.kind),
                                               listeners |-> <<>>, handlers |-> <<>>] @@ holder.kept)
      from == O(made.s, holder.source).slots
      s1 == IF ~holder.isLive THEN made.s ELSE SetSlots(made.s, holder.source, [tracks |-> [i \in DOMAIN from.tracks |-> IF from.tracks[i] = holder.old THEN made.v ELSE from.tracks[i]] \o <<>>])
      own == CaptureOwn(s1)
      s2 == IF ~holder.isLive \/ from.page = s1.realmId THEN s1 ELSE CaptureOwnPut(s1, [guests |-> Append(SelectSeq(own.guests, LAMBDA one : O(s1, one).slots.isLive), made.v)])
  IN IF "handled" \in DOMAIN holder THEN WebAlloc(s, "MediaStreamTrackHandle", [track |-> holder.handled, detached |-> FALSE]) ELSE [s |-> CaptureTask(s2, [step |-> "came", track |-> made.v]), v |-> made.v]
CaptureCame(s, track) ==
  LET slots == O(s, track).slots
      from == O(s, slots.source).slots
  IN IF ~slots.isLive THEN s ELSE IF from.isStopped THEN CaptureEnded(s, track) ELSE CaptureMute(s, track, from.isMuted)
CaptureRunTask(s, task) ==
  CASE task.step = "end" -> CaptureEnded(s, task.track)
    [] task.step = "share" -> CaptureShared(s, task)
    [] task.step = "decide" -> SetSlots(s, task.controller, [isDecided |-> TRUE])
    [] task.step = "wheel" -> CaptureWheeled(s, task)
    [] task.step = "act" -> CaptureActed(s, task)
    [] task.step = "actions" -> SetSlots(s, task.track, [actions |-> task.actions])
    [] task.step = "mute" -> IF O(s, task.track).slots.isLive THEN CaptureMute(s, task.track, task.isMuted) ELSE s
    [] task.step = "apply" -> CaptureApplied(s, task)
    [] task.step = "came" -> CaptureCame(s, task.track)
    [] task.step = "list" -> CaptureListed(s, task)
    [] task.step = "ask" -> CaptureAsked(s, task)
    [] task.step = "sink" -> CaptureSinkGot(s, task)
    [] task.step = "paint" -> CapturePainted(s, task.canvas)
    [] task.step = "tick" -> FeedTick(s, task.feed)
    [] task.step = "read" -> FeedRead(s, task.feed)
    [] task.step = "settle" -> FeedSettled(s, task.generator)
    [] task.step = "grab" -> FeedGrabbed(s, task)
    [] task.step = "mux" -> MuxRunTask(s, task)
    [] task.step = "photo" -> FeedTold(s, task)
    [] task.step = "frame" -> WebFold(LAMBDA t, track : CaptureTold(t, track), s, O(s, task.source).slots.tracks)
