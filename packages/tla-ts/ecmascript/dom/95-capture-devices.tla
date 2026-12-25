\* Media devices (Media Capture and Streams §9 and §10, Audio Output Devices API). The host has a camera whose shutter is closed, a microphone in a silent room and speakers, and a user who accepts each prompt for them.
\* The last two are one physical device. A page's capture is [canSeeCamera, canSeeMicrophone, outputs, groups, sources, guests]: which devices it may list,
\* the speakers that its user chose for it, the groups of its devices, the sources of its tracks, and the tracks that came from elsewhere.
CaptureStart == [canSeeCamera |-> FALSE, canSeeMicrophone |-> FALSE, outputs |-> {}, groups |-> <<>>, sources |-> <<>>, guests |-> <<>>, handle |-> Absent, actions |-> <<>>, hasActions |-> FALSE, controllers |-> <<>>]
CaptureGear ==
  <<[name |-> "microphone", iface |-> "InputDeviceInfo", kind |-> N("audioinput"), label |-> N("Built-in microphone"), group |-> 1], [name |-> "camera", iface |-> "InputDeviceInfo", kind |-> N("videoinput"), label |-> N("Built-in camera"), group |-> 2],
    [name |-> "speakers", iface |-> "MediaDeviceInfo", kind |-> N("audiooutput"), label |-> N("Built-in speakers"), group |-> 1]>>
CaptureGearOf(name) == CaptureGear[CHOOSE i \in DOMAIN CaptureGear : CaptureGear[i].name = name]
CaptureHexId(s) ==
  LET octets == CryptoRandom(s, 32)
      Digit(x) == IF x < 10 THEN 48 + x ELSE 87 + x
  IN [s |-> octets.s, v |-> ConcatMap(octets.v, LAMBDA octet : <<Digit(octet \div 16), Digit(octet % 16)>>)]
\* The identifier of a device for a storage partition, and the one of its group for a document.
CaptureDeviceId(s, name) ==
  LET key == <<StorageKey(s), name>>
      known == SelectSeq(WebState(s).gear, LAMBDA one : one[1] = key)
      made == CaptureHexId(s)
  IN IF known # <<>> THEN [s |-> s, v |-> known[1][2]] ELSE [s |-> SetWebState(made.s, [gear |-> Append(WebState(made.s).gear, <<key, made.v>>)]), v |-> made.v]
CaptureGroupId(s, group) ==
  LET first == CaptureHexId(s)
      second == CaptureHexId(first.s)
      groups == <<first.v, second.v>>
  IN IF CaptureOwn(s).groups # <<>> THEN [s |-> s, v |-> CaptureOwn(s).groups[group]] ELSE [s |-> CaptureOwnPut(second.s, [groups |-> groups]), v |-> groups[group]]
CaptureHasLive(s, kind) == LET list == CaptureOwn(s).sources IN \E i \in DOMAIN list : LET slots == O(s, list[i]).slots IN slots.kind = kind /\ ~slots.isStopped
CaptureCanSee(s, name) == IF name = "camera" THEN CaptureOwn(s).canSeeCamera \/ CaptureHasLive(s, "camera") ELSE CaptureOwn(s).canSeeMicrophone \/ CaptureHasLive(s, "microphone")
\* A device as the page may see it (§9.4).
CaptureInfo(s, gear, isShown) ==
  LET id == CaptureDeviceId(s, gear.name)
      group == CaptureGroupId(id.s, gear.group)
      bare == [kind |-> Str(gear.kind), label |-> EmptyStr, deviceId |-> EmptyStr, groupId |-> EmptyStr, gear |-> gear.name]
  IN IF isShown THEN WebAlloc(group.s, gear.iface, [bare EXCEPT !.label = Str(gear.label), !.deviceId = Str(id.v), !.groupId = Str(group.v)]) ELSE WebAlloc(s, gear.iface, bare)
CaptureSeesOutput(s, isChosen) == PolicyAllows(s, s.realmId, N("speaker-selection")) /\ (isChosen \/ CaptureCanSee(s, "microphone"))
\* The list of devices (§9.2.1), as [s, list].
CaptureInfos(s) ==
  LET Add(got, name) ==
        LET isAllowed == IF name = "speakers" THEN CaptureSeesOutput(got.s, "speakers" \in CaptureOwn(got.s).outputs) ELSE PolicyAllows(got.s, got.s.realmId, IF name = "camera" THEN N("camera") ELSE N("microphone"))
            made == CaptureInfo(got.s, CaptureGearOf(name), name = "speakers" \/ CaptureCanSee(got.s, name))
            first == CaptureInfo(got.s, CaptureGearOf(name), TRUE)
            second == CaptureInfo(SetSlots(first.s, first.v, [deviceId |-> SV("default"), label |-> SV("Default - Built-in speakers")]), CaptureGearOf(name), TRUE)
        IN IF ~isAllowed THEN got ELSE IF name = "speakers" THEN [s |-> second.s, list |-> got.list \o <<second.v, first.v>>] ELSE [s |-> made.s, list |-> Append(got.list, made.v)]
  IN WebFold(Add, [s |-> s, list |-> <<>>], <<"microphone", "camera", "speakers">>)
Navigator_get_mediaDevices(s, this) == WebSame(s, this, "mediaDevices", "MediaDevices", DeviceTarget)
MediaDeviceInfo_get_deviceId(s, this) == Ok(s, O(s, this).slots.deviceId)
MediaDeviceInfo_get_kind(s, this) == Ok(s, O(s, this).slots.kind)
MediaDeviceInfo_get_label(s, this) == Ok(s, O(s, this).slots.label)
MediaDeviceInfo_get_groupId(s, this) == Ok(s, O(s, this).slots.groupId)
InputDeviceInfo_getCapabilities(s, this, a) ==
  LET slots == O(s, this).slots
      fields == CaptureFields(s, slots.gear)
  IN IF slots.deviceId = EmptyStr THEN CaptureGive(s, "MediaTrackCapabilities", <<>>) ELSE CaptureGive(fields.s, "MediaTrackCapabilities", CaptureCapabilities(fields.v))
\* What a source of the camera or the microphone starts with.
CaptureFields(s, name) ==
  LET gear == CaptureGearOf(name)
      id == CaptureDeviceId(s, name)
      group == CaptureGroupId(id.s, gear.group)
      ids == [deviceId |-> Str(id.v), groupId |-> Str(group.v)]
      rate == NumFromInt(30)
      video == [facingMode |-> SV("user"), backgroundBlur |-> False, gestureReactions |-> False, faceFraming |-> False, eyeGazeCorrection |-> False, humanFaceDetectionMode |-> SV("none"), backgroundSegmentationMask |-> False,
                powerEfficient |-> False, powerEfficientPixelFormat |-> True]
      audio == [sampleRate |-> IntV(48000), sampleSize |-> IntV(16), latency |-> Num(StrToNum(N("0.01"))), channelCount |-> IntV(1), echoCancellation |-> True, autoGainControl |-> True, noiseSuppression |-> True, voiceIsolation |-> False]
  IN [s |-> group.s, v |-> IF name = "camera" THEN [kind |-> "camera", type |-> "video", label |-> gear.label, device |-> id.v, modes |-> <<<<640, 480, rate>>, <<1280, 720, rate>>>>, fixed |-> ids @@ video, image |-> CanvasImage(1280, 720, [CanvasPlain EXCEPT !.isOpaque = TRUE])]
                           ELSE [kind |-> "microphone", type |-> "audio", label |-> gear.label, device |-> id.v, modes |-> <<>>, fixed |-> ids @@ audio]]
\* Whether a page is in view, and its window has the focus of the system (§9.5). A page that waits for either looks again as that changes.
CaptureIsInView(s, id) == DeviceIsLive(s, id) /\ ~DeviceIsHidden(s, id)
CaptureHasFocus(s, id) == WebState(s).front = WebTopPage(s, id)
CaptureHeld(s, task) == SetWebState(s, [seekers |-> Append(WebState(s).seekers, <<s.realmId, task>>)])
CaptureWake(s) ==
  LET seekers == WebState(s).seekers
      Again(t, one) == IF WebPageAt(t, one[1]).isClosed THEN t ELSE WebInPage(t, one[1], LAMBDA u : [s |-> CaptureTask(u, one[2])]).s
  IN IF seekers = <<>> THEN s ELSE WebFold(Again, SetWebState(s, [seekers |-> <<>>]), seekers)
MediaDevices_enumerateDevices(s, this, a) ==
  LET promise == StreamNewPromise(s)
      home == WebHomeOf(s, this)
  IN IF WebPageAt(s, home).isClosed THEN Ok(promise.s, promise.v) ELSE Ok(WebInPage(promise.s, home, LAMBDA t : [s |-> CaptureTask(t, [step |-> "list", promise |-> promise.v])]).s, promise.v)
CaptureListed(s, task) ==
  LET infos == CaptureInfos(s)
      array == CreateArrayFromList(infos.s, infos.list)
      canProceed == CaptureCanSee(s, "camera") \/ CaptureCanSee(s, "microphone") \/ CaptureIsInView(s, s.realmId)
  IN IF ~canProceed THEN CaptureHeld(s, task) ELSE StreamResolve(array.s, task.promise, Val(array))
MediaDevices_getSupportedConstraints(s, this, a) == LET made == WebConvert(s, Undefined, [k |-> "dictionary", name |-> "MediaTrackSupportedConstraints"]) IN CaptureGive(made.s, "MediaTrackSupportedConstraints", Val(made))
MediaDevices_get_defaultSemantics(s, this) == Ok(s, SV("browser-chooses"))

\* Asking for streams (§10.2).
CaptureRequired ==
  {"width", "height", "aspectRatio", "frameRate", "facingMode", "resizeMode", "sampleRate", "sampleSize", "echoCancellation", "autoGainControl", "noiseSuppression", "latency", "channelCount", "deviceId", "groupId"}
MediaDevices_getUserMedia(s, this, a) ==
  LET home == WebHomeOf(s, this)
      Asks(v) == IF "type" \in DOMAIN v THEN v = True ELSE TRUE
      Given(v) == IF "type" \in DOMAIN v THEN <<>> ELSE v
      wanted == (IF Asks(a[1]["audio"]) THEN <<<<"microphone", Given(a[1]["audio"])>>>> ELSE <<>>) \o (IF Asks(a[1]["video"]) THEN <<<<"camera", Given(a[1]["video"])>>>> ELSE <<>>)
      Allowed(one) == PolicyAllows(s, home, IF one[1] = "camera" THEN N("camera") ELSE N("microphone"))
      promise == StreamNewPromise(s)
  IN IF wanted = <<>> THEN DeviceBad(s)
     ELSE IF ~DeviceIsLive(s, home) THEN WebInPage(s, home, LAMBDA t : WebRejectedWith(t, "InvalidStateError"))
     ELSE IF \E i \in DOMAIN wanted : ~Allowed(wanted[i]) THEN WebRejectedWith(s, "NotAllowedError")
     ELSE Ok(CaptureTask(promise.s, [step |-> "ask", promise |-> promise.v, wanted |-> wanted]), promise.v)
WebRejectedWith(s, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN WebRejected(e.s, e.v)
CapturePermission(s, name) == PermissionAt(s, s.realmId, IF name = "camera" THEN N("camera") ELSE N("microphone"))
CaptureAsked(s, task) ==
  LET wanted == task.wanted
      Fail(t, name) == LET e == WebException(t, name, WebExceptionNames[name]) IN StreamReject(e.s, task.promise, e.v)
      Look(acc, one) == LET fields == CaptureFields(acc.s, one[1]) IN [s |-> fields.s, list |-> Append(acc.list, [fields |-> fields.v, chosen |-> CaptureSelect(fields.v, one[2])])]
      looked == WebFold(Look, [s |-> s, list |-> <<>>], wanted)
      IsStrange(one) == LET wants == CaptureWants(one[2], IF one[1] = "camera" THEN "video" ELSE "audio", FALSE) IN \E i \in DOMAIN wants : CaptureIsRequired(wants[i][2]) /\ wants[i][1] \notin CaptureRequired
      failed == SelectSeq(looked.list, LAMBDA one : one.chosen.settings = Absent)
      isDenied == \E i \in DOMAIN wanted : CapturePermission(s, wanted[i][1]) = N("denied") /\ ~CaptureHasLive(s, wanted[i][1])
      isExposed == CaptureCanSee(s, "camera") \/ CaptureCanSee(s, "microphone")
      failure == CaptureFailure(looked.s, IF isExposed THEN CaptureUnits(failed[1].chosen.failed) ELSE <<>>, <<>>)
      bad == StreamTypeError(s)
      names == {wanted[i][1] : i \in DOMAIN wanted}
      Shown(name) == name \in names \/ CapturePermission(s, name) = N("granted")
      shown == CaptureOwnPut(looked.s, [canSeeCamera |-> CaptureOwn(s).canSeeCamera \/ Shown("camera"), canSeeMicrophone |-> CaptureOwn(s).canSeeMicrophone \/ Shown("microphone")])
      Make(acc, i) ==
        LET source == CaptureSource(acc.s, looked.list[i].fields)
            track == CaptureTrack(CaptureTied(source.s, source.v), source.v)
        IN [s |-> SetSlots(track.s, track.v, [constraints |-> wanted[i][2], settings |-> looked.list[i].chosen.settings]), list |-> Append(acc.list, track.v)]
      made == WebFold(Make, [s |-> shown, list |-> <<>>], [i \in DOMAIN wanted |-> i] \o <<>>)
      stream == CaptureStream(made.s, made.list)
  IN IF ~CaptureIsInView(s, s.realmId) THEN CaptureHeld(s, task) ELSE IF \E i \in DOMAIN wanted : IsStrange(wanted[i]) THEN StreamReject(bad.s, task.promise, bad.v)
     ELSE IF isDenied THEN Fail(s, "NotAllowedError") ELSE IF failed # <<>> THEN StreamReject(failure.s, task.promise, failure.v)
     ELSE IF ~CaptureHasFocus(s, s.realmId) THEN CaptureHeld(s, task) ELSE StreamResolve(stream.s, task.promise, stream.v)
DeviceChangeEvent_get_devices(s, this) == WebKeptArray(s, this, "devicesShown", Val(WebEventGet(s, this, "devices", <<>>)))
DeviceChangeEvent_get_userInsertedDevices(s, this) == WebKeptArray(s, this, "devicesInserted", <<>>)

\* Audio outputs (Audio Output Devices API §2 and §3).
CaptureKnowsSink(s, sink) == CaptureSeesOutput(s, "speakers" \in CaptureOwn(s).outputs) /\ sink.value \in {N("default"), CaptureDeviceId(s, "speakers").v}
MediaDevices_selectAudioOutput(s, this, a) ==
  LET info == CaptureInfo(s, CaptureGearOf("speakers"), TRUE)
      shown == CaptureOwnPut(info.s, [outputs |-> {"speakers"}])
      state == PermissionAt(s, s.realmId, N("speaker-selection"))
  IN IF ~UserIsActive(s, s.realmId) THEN WebRejectedWith(s, "InvalidStateError") ELSE IF state = N("denied") THEN DeviceRefused(s, "NotAllowedError") ELSE DeviceAnswer(shown, info.v)
HTMLMediaElement_get_sinkId(s, this) == Ok(s, WebSlotOr(s, this, "sinkId", EmptyStr))
HTMLMediaElement_setSinkId(s, this, a) ==
  LET promise == StreamNewPromise(s) IN
  IF ~PolicyAllows(s, s.realmId, N("speaker-selection")) THEN WebRejectedWith(s, "NotAllowedError") ELSE IF a[1] = WebSlotOr(s, this, "sinkId", EmptyStr) THEN WebResolved(s, Undefined)
  ELSE Ok(CaptureTask(promise.s, [step |-> "sink", element |-> this, sink |-> a[1], promise |-> promise.v]), promise.v)
CaptureSinkGot(s, task) ==
  LET e == WebException(s, "NotFoundError", WebExceptionNames["NotFoundError"]) IN
  IF task.sink # EmptyStr /\ ~CaptureKnowsSink(s, task.sink) THEN StreamReject(e.s, task.promise, e.v) ELSE StreamResolve(SetSlots(s, task.element, [sinkId |-> task.sink]), task.promise, Undefined)
