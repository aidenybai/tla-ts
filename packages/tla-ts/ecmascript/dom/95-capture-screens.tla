\* Display capture (Screen Capture §5). The user shares the kind of surface that the page prefers, their tab at first, always one of this browser.
\* A page's capture also has handle (what setCaptureHandleConfig gave, or Absent), actions (the capture actions that it answers) and controllers.
\* A source of kind screen has the slot surface, and its page is one of the tab that it shows.
CaptureShareNames(type) == IF type = "video" THEN <<"resizeMode", "width", "height", "aspectRatio", "frameRate", "deviceId", "displaySurface", "logicalSurface", "cursor">> ELSE <<"restrictOwnAudio", "suppressLocalAudioPlayback">>
CaptureGiven(v) == IF "type" \in DOMAIN v THEN <<>> ELSE v
CaptureAsks(v) == IF "type" \in DOMAIN v THEN v = True ELSE TRUE
CaptureAvoids(options, name) == IF name \in DOMAIN options THEN options[name] = SV("exclude") ELSE FALSE
CaptureWish(options) ==
  LET set == CaptureGiven(options["video"])
      ideal == IF "displaySurface" \in DOMAIN set THEN CaptureWant(set["displaySurface"], "displaySurface", FALSE).ideal ELSE Absent
  IN IF ideal = Absent THEN N("browser") ELSE ideal[1].value
CaptureSurface(options) ==
  LET wish == CaptureWish(options) IN
  IF wish \in {N("window"), N("monitor")} THEN wish ELSE IF CaptureAvoids(options, "selfBrowserSurface") THEN N("window") ELSE N("browser")
\* Why a set of constraints can't be used, as "TypeError", the name of the constraint whose maximum is too low, or "".
CaptureFault(v, type) ==
  LET set == CaptureGiven(v)
      names == SelectSeq(CaptureShareNames(type), LAMBDA name : name \in DOMAIN set)
      IsForced(name) == IF "type" \in DOMAIN set[name] THEN FALSE ELSE DOMAIN set[name] \cap {"min", "exact"} # {}
      IsLow(name) == name \in {"width", "height", "aspectRatio", "frameRate"} /\ (LET most == CaptureWant(set[name], name, FALSE).max IN IF most = Absent THEN FALSE ELSE NumLess(most[1].value, IF name = "aspectRatio" THEN StrToNum(N("1e-10")) ELSE OneNum))
      low == SelectSeq(names, IsLow)
  IN IF "advanced" \in DOMAIN set \/ (\E i \in DOMAIN names : IsForced(names[i])) THEN "TypeError" ELSE IF low = <<>> THEN "" ELSE low[1]
MediaDevices_getDisplayMedia(s, this, a) ==
  LET home == WebHomeOf(s, this)
      options == a[1]
      controller == IF "controller" \in DOMAIN options THEN options["controller"] ELSE Null
      isTaken == IF controller = Null THEN FALSE ELSE O(s, controller).slots.isBound
      s1 == IF controller = Null THEN s ELSE SetSlots(s, controller, [isBound |-> TRUE])
      faults == SelectSeq(<<CaptureFault(options["audio"], "audio"), CaptureFault(options["video"], "video")>>, LAMBDA fault : fault # "")
      isMixed == CaptureWish(options) = N("monitor") /\ CaptureAvoids(options, "monitorTypeSurfaces")
      over == CaptureFailure(s1, CaptureUnits(faults[1]), <<>>)
      promise == StreamNewPromise(UserSpend(s1, home, N("display-capture")))
  IN IF isTaken \/ ~DeviceIsLive(s, home) THEN WebInPage(s, home, LAMBDA t : WebRejectedWith(t, "InvalidStateError"))
     ELSE IF ~UserMay(s, home, N("display-capture")) THEN WebRejectedWith(s1, "InvalidStateError")
     ELSE IF ~CaptureAsks(options["video"]) \/ isMixed \/ (IF faults = <<>> THEN FALSE ELSE faults[1] = "TypeError") THEN DeviceBad(s1)
     ELSE IF faults # <<>> THEN WebRejected(over.s, over.v)
     ELSE IF ~CaptureHasFocus(s, home) THEN WebRejectedWith(s1, "InvalidStateError")
     ELSE Ok(CaptureTask(promise.s, [step |-> "share", promise |-> promise.v, options |-> options, controller |-> controller]), promise.v)
CaptureShare(s, surface, type) ==
  LET id == CaptureUuid(s)
      size == [i \in 1..2 |-> NumToInt(MathRound(TurnSize(s)[i]))]
      label == CASE surface = N("browser") -> N("This tab") [] surface = N("window") -> N("This window") [] OTHER -> N("Entire screen")
      video == [deviceId |-> Str(id.v), displaySurface |-> Str(surface), logicalSurface |-> Bool(surface # N("monitor")), cursor |-> SV("always"), screenPixelRatio |-> IntV(1)]
      audio == [deviceId |-> Str(id.v), restrictOwnAudio |-> False, suppressLocalAudioPlayback |-> False]
  IN CaptureSource(id.s, [kind |-> "screen", type |-> type, label |-> label, device |-> id.v, surface |-> surface, modes |-> IF type = "video" THEN <<<<size[1], size[2], NumFromInt(30)>>>> ELSE <<>>,
                          fixed |-> IF type = "video" THEN video ELSE audio, image |-> IF type = "video" THEN [k |-> "frame", width |-> size[1], height |-> size[2], space |-> N("srgb")] ELSE Absent])
CaptureShared(s, task) ==
  LET options == task.options
      surface == CaptureSurface(options)
      hasSound == CaptureAsks(options["audio"]) /\ ~(surface = N("monitor") /\ CaptureAvoids(options, "systemAudio")) /\ ~(surface = N("window") /\ CaptureAvoids(options, "windowAudio"))
      Make(acc, type) ==
        LET source == CaptureShare(acc.s, surface, type)
            constraints == CaptureGiven(options[type])
            chosen == CaptureSelect(O(source.s, source.v).slots, constraints)
            track == CaptureTrack(CaptureTied(source.s, source.v), source.v)
        IN IF acc.failed # "" THEN acc ELSE IF chosen.settings = Absent THEN [acc EXCEPT !.s = source.s, !.failed = chosen.failed]
           ELSE [acc EXCEPT !.s = SetSlots(track.s, track.v, [constraints |-> constraints, settings |-> chosen.settings]), !.list = Append(@, track.v)]
      made == WebFold(Make, [s |-> s, list |-> <<>>, failed |-> ""], IF hasSound THEN <<"audio", "video">> ELSE <<"video">>)
      failure == CaptureFailure(made.s, CaptureUnits(made.failed), <<>>)
      refusal == WebException(s, "NotAllowedError", WebExceptionNames["NotAllowedError"])
      stream == CaptureStream(made.s, made.list)
      source == O(stream.s, made.list[Len(made.list)]).slots.source
      s1 == IF task.controller = Null THEN stream.s
            ELSE CaptureOwnPut(SetSlots(stream.s, task.controller, [source |-> source, surface |-> surface]), [controllers |-> Append(CaptureOwn(stream.s).controllers, task.controller)])
      s2 == StreamResolve(SetWebPage(s1, [usedAt |-> WebState(s1).time]), task.promise, stream.v)
  IN IF PermissionAt(s, s.realmId, N("display-capture")) = N("denied") THEN StreamReject(refusal.s, task.promise, refusal.v)
     ELSE IF made.failed # "" THEN StreamReject(failure.s, task.promise, failure.v)
     ELSE IF task.controller = Null THEN s2 ELSE CaptureTask(s2, [step |-> "decide", controller |-> task.controller])

\* Controllers (§5.4), with slots isBound, source, surface and isDecided. Every surface is the browser's own, so a decision about the focus moves none.
CaptureController_new(s, this, a) == Ok(SetSlots(s, this, [isBound |-> FALSE, source |-> Null, surface |-> <<>>, isDecided |-> FALSE, wheel |-> Null, forward |-> Null, seen |-> Absent] @@ DeviceTarget), this)
CaptureIsOn(s, controller) == LET source == O(s, controller).slots.source IN IF source = Null THEN FALSE ELSE ~O(s, source).slots.isStopped
CaptureController_setFocusBehavior(s, this, a) ==
  LET slots == O(s, this).slots IN
  IF slots.source = Null THEN Ok(s, Undefined) ELSE IF ~CaptureIsOn(s, this) \/ slots.surface = N("monitor") \/ slots.isDecided THEN WebThrow(s, "InvalidStateError")
  ELSE Ok(SetSlots(s, this, [isDecided |-> TRUE]), Undefined)

\* Captured Surface Control. This host shows every tab at its full size only, and a page can't control the tab that it's in.
CaptureControlFault(s, controller) ==
  LET home == WebHomeOf(s, controller) IN
  IF ~CaptureIsOn(s, controller) THEN "InvalidStateError" ELSE IF O(s, controller).slots.surface = N("browser") /\ WebTopPage(s, home) = home THEN "InvalidStateError"
  ELSE IF O(s, controller).slots.surface # N("browser") THEN "NotSupportedError" ELSE ""
CaptureController_getSupportedZoomLevels(s, this, a) ==
  IF ~CaptureIsOn(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF O(s, this).slots.surface # N("browser") THEN WebThrow(s, "NotSupportedError") ELSE CreateArrayFromList(s, <<IntV(100)>>)
CaptureController_get_zoomLevel(s, this) == Ok(s, IF O(s, this).slots.surface = N("browser") THEN IntV(100) ELSE Null)
CaptureZoom(s, controller, isReset) ==
  LET fault == CaptureControlFault(s, controller)
      event == WebPage(s).currentEvent
      isActed == IF event = Undefined THEN FALSE ELSE O(s, event).slots.isTrusted /\ O(s, event).slots.type \in {N("click"), N("input")}
  IN IF fault # "" THEN WebRejectedWith(s, fault) ELSE IF ~isActed \/ ~isReset THEN WebRejectedWith(s, "InvalidStateError")
     ELSE IF PermissionAt(s, s.realmId, N("captured-surface-control")) = N("denied") THEN DeviceRefused(s, "NotAllowedError") ELSE DeviceAnswer(s, Undefined)
CaptureController_increaseZoomLevel(s, this, a) == CaptureZoom(s, this, FALSE)
CaptureController_decreaseZoomLevel(s, this, a) == CaptureZoom(s, this, FALSE)
CaptureController_resetZoomLevel(s, this, a) == CaptureZoom(s, this, TRUE)
CaptureController_forwardWheel(s, this, a) ==
  LET fault == CaptureControlFault(s, this)
      state == PermissionAt(s, s.realmId, N("captured-surface-control"))
      slots == O(s, this).slots
      Listen(f) == <<SV("wheel"), f, False>>
      s1 == IF slots.wheel = Null THEN s ELSE EventTarget_removeEventListener(s, slots.wheel, Listen(slots.forward)).s
      f == WebStep(s1, "captureWheel", this)
      s2 == IF a[1] = Null THEN SetSlots(s1, this, [wheel |-> Null, forward |-> Null]) ELSE SetSlots(EventTarget_addEventListener(f.s, a[1], Listen(f.v)).s, this, [wheel |-> a[1], forward |-> f.v])
  IN IF fault # "" THEN WebRejectedWith(s, fault) ELSE IF state # N("granted") /\ ~UserIsActive(s, s.realmId) THEN DeviceRefused(s, "InvalidStateError")
     ELSE IF state = N("denied") THEN DeviceRefused(s, "NotAllowedError") ELSE DeviceAnswer(s2, Undefined)
CaptureWheel(s, controller, event) ==
  LET element == O(s, controller).slots.wheel
      size == TurnSize(s)
      x == MouseEvent_get_offsetX(s, event)
      y == MouseEvent_get_offsetY(x.s, event)
      box == Element_getBoundingClientRect(y.s, element, <<>>)
      rect == O(box.s, Val(box)).slots
      Scaled(at, side, whole) == NumMul(NumDivide(at.value, side), whole)
      slots == O(s, event).slots
      Delta(name) == Val(WebEventGet(s, event, name, IntV(0)))
      task == [kind |-> "capture", step |-> "wheel", x |-> Scaled(Val(x), rect.width, size[1]), y |-> Scaled(Val(y), rect.height, size[2]), deltaX |-> Delta("deltaX"), deltaY |-> Delta("deltaY")]
      top == WebTopPage(s, s.realmId)
  IN IF CaptureControlFault(s, controller) # "" \/ ~slots.isTrusted THEN s ELSE WebInPage(box.s, top, LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(0), task).s]).s
CaptureWheeled(s, task) ==
  LET hit == DocumentOrShadowRoot_elementFromPoint(s, WebPage(s).document, <<Num(task.x), Num(task.y)>>)
      init == [bubbles |-> True, cancelable |-> True, composed |-> True, clientX |-> Num(task.x), clientY |-> Num(task.y), deltaX |-> task.deltaX, deltaY |-> task.deltaY]
  IN IF Val(hit) = Null THEN hit.s ELSE WebFireWith(hit.s, Val(hit), "WheelEvent", N("wheel"), init).s

\* Captured Mouse Events: the mouse moves over the tab that a controller of any of its pages captures.
CaptureMouse(s, x, y) ==
  LET at == <<NumToInt(MathFloor(x)), NumToInt(MathFloor(y))>>
      Tell(t, controller) == IF ~CaptureIsOn(t, controller) \/ O(t, controller).slots.seen = at THEN t
                             ELSE WebAddTimer(SetSlots(t, controller, [seen |-> at]), NumFromInt(0), [kind |-> "event", target |-> controller, iface |-> "CapturedMouseEvent", type |-> N("capturedmousechange"),
                                                                                                    init |-> [surfaceX |-> IntV(at[1]), surfaceY |-> IntV(at[2])]]).s
      In(t, id) == WebInPage(t, id, LAMBDA u : [s |-> WebFold(Tell, u, CaptureOwn(u).controllers)]).s
      ids == SelectSeq(UserPagesIn(s, WebTopPage(s, s.realmId)), LAMBDA id : WebPageAt(s, id).capture.controllers # <<>>)
  IN WebFold(In, s, ids)
CapturedMouseEvent_new(s, this, a) ==
  LET x == a[2]["surfaceX"]
      y == a[2]["surfaceY"]
      IsBelow(v) == NumLess(v.value, PosZero)
  IN IF (IsBelow(x) \/ IsBelow(y)) /\ ~(x = IntV(-1) /\ y = IntV(-1)) THEN ThrowError(s, "RangeError") ELSE WebEventNew(s, this, a)
CapturedMouseEvent_get_surfaceX(s, this) == WebEventGet(s, this, "surfaceX", IntV(-1))
CapturedMouseEvent_get_surfaceY(s, this) == WebEventGet(s, this, "surfaceY", IntV(-1))

\* Region Capture and Element Capture. A track of a tab has slots crop and bound, the element that it's cropped or restricted to, or Null.
CropTarget_fromElement(s, this, a) == LET made == WebAlloc(s, "CropTarget", [element |-> a[1]]) IN DeviceAnswer(made.s, made.v)
RestrictionTarget_fromElement(s, this, a) == LET made == WebAlloc(s, "RestrictionTarget", [element |-> a[1]]) IN DeviceAnswer(made.s, made.v)
CaptureTarget(s, target) == IF target = Null THEN Null ELSE O(s, target).slots.element
BrowserCaptureMediaStreamTrack_cropTo(s, this, a) ==
  LET element == CaptureTarget(s, a[1]) IN
  IF (IF element = Null THEN FALSE ELSE WebPageOfNode(s, element) = 0) THEN WebRejectedWith(s, "UnknownError") ELSE DeviceAnswer(SetSlots(s, this, [crop |-> element]), Undefined)
BrowserCaptureMediaStreamTrack_restrictTo(s, this, a) ==
  IF ~O(s, this).slots.isLive THEN WebRejectedWith(s, "NotSupportedError") ELSE DeviceAnswer(SetSlots(s, this, [crop |-> Null, bound |-> CaptureTarget(s, a[1])]), Undefined)
BrowserCaptureMediaStreamTrack_clone(s, this, a) == MediaStreamTrack_clone(s, this, a)

\* Capture Handle: what a tab tells of itself to those who capture it.
CaptureWatchers(s) ==
  LET Of(id) == ConcatMap(WebPageAt(s, id).capture.sources, LAMBDA source : LET slots == O(s, source).slots IN IF slots.kind = "screen" /\ slots.type = "video" /\ slots.surface # N("monitor") THEN slots.tracks ELSE <<>>)
  IN ConcatMap(UserPagesIn(s, WebTopPage(s, s.realmId)), Of)
CaptureHandleOf(s, track) ==
  LET slots == O(s, track).slots
      source == O(s, slots.source).slots
      config == WebPageAt(s, WebTopPage(s, source.page)).capture.handle
      allowed == config["permittedOrigins"]
      own == WebWriteOrigin(NavOriginAt(s, WebHomeOf(s, track)))
  IN IF source.kind # "screen" \/ slots.kind # "video" \/ ~slots.isLive THEN Absent ELSE IF source.surface = N("monitor") \/ WebPageAt(s, source.page).isClosed THEN Absent
     ELSE IF config = Absent THEN Absent ELSE IF ~(\E i \in DOMAIN allowed : allowed[i].value \in {N("*"), own}) THEN Absent
     ELSE [handle |-> config["handle"]] @@ (IF config["exposeOrigin"] = True THEN [origin |-> Str(WebWriteOrigin(NavOriginAt(s, WebTopPage(s, source.page))))] ELSE <<>>)
MediaStreamTrack_getCaptureHandle(s, this, a) == LET handle == CaptureHandleOf(s, this) IN IF handle = Absent THEN Ok(s, Null) ELSE CaptureGive(s, "CaptureHandle", handle)
CaptureIsOrigin(units) == LET parsed == WebParseUrl(units, Empty) IN IF parsed.ok THEN WebWriteOrigin(parsed.url) = units ELSE FALSE
MediaDevices_setCaptureHandleConfig(s, this, a) ==
  LET home == WebHomeOf(s, this)
      config == a[1]
      list == config["permittedOrigins"]
      isEmpty == config["exposeOrigin"] = False /\ config["handle"] = EmptyStr /\ list = <<>>
      tracks == CaptureWatchers(s)
      s1 == CaptureOwnPut(s, [handle |-> IF isEmpty THEN Absent ELSE config])
      moved == SelectSeq(tracks, LAMBDA track : CaptureHandleOf(s, track) # CaptureHandleOf(s1, track))
      Tell(t, track) == WebInPage(t, WebHomeOf(t, track), LAMBDA u : [s |-> DeviceFireLater(u, track, N("capturehandlechange"))]).s
  IN IF Len(config["handle"].value) > 1024 THEN ThrowTypeError(s)
     ELSE IF ~(list = <<SV("*")>> \/ (\A i \in DOMAIN list : CaptureIsOrigin(list[i].value))) THEN WebThrow(s, "NotSupportedError")
     ELSE IF ~DeviceIsLive(s, home) \/ WebTopPage(s, home) # home THEN WebThrow(s, "InvalidStateError") ELSE Ok(WebFold(Tell, s1, moved), Undefined)

\* Capture Actions: what a page that captures a tab may ask of it.
CaptureActions == {N("next"), N("previous"), N("first"), N("last")}
MediaDevices_setSupportedCaptureActions(s, this, a) ==
  LET home == WebHomeOf(s, this)
      actions == WebUnique(SelectSeq(a[1], LAMBDA action : action.value \in CaptureActions), 1, <<>>)
      tracks == SelectSeq(CaptureWatchers(s), LAMBDA track : O(s, O(s, track).slots.source).slots.surface = N("browser"))
      Tell(t, track) == WebInPage(t, WebHomeOf(t, track), LAMBDA u : [s |-> CaptureTask(u, [step |-> "actions", track |-> track, actions |-> actions])]).s
      s1 == CaptureOwnPut(s, [actions |-> actions, hasActions |-> CaptureOwn(s).hasActions \/ a[1] # <<>>])
  IN IF ~DeviceIsLive(s, home) \/ WebTopPage(s, home) # home THEN WebThrow(s, "InvalidAccessError")
     ELSE IF a[1] # <<>> /\ CaptureOwn(s).hasActions THEN WebThrow(s, "InvalidStateError") ELSE Ok(WebFold(Tell, s1, tracks), Undefined)
MediaStreamTrack_getSupportedCaptureActions(s, this, a) == CreateArrayFromList(s, WebSlotOr(s, this, "actions", <<>>))
MediaStreamTrack_sendCaptureAction(s, this, a) ==
  LET home == s.realmId
      promise == StreamNewPromise(UserConsume(s, home))
      top == WebTopPage(s, O(s, O(s, this).slots.source).slots.page)
      task == [kind |-> "capture", step |-> "act", action |-> a[1], promise |-> promise.v]
  IN IF ~UserIsActive(s, home) THEN WebRejectedWith(s, "InvalidStateError")
     ELSE IF a[1] \notin Range(WebSlotOr(s, this, "actions", <<>>)) THEN WebRejectedWith(UserConsume(s, home), "NotFoundError")
     ELSE Ok(WebInPage(promise.s, top, LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(0), task).s]).s, promise.v)
CaptureActed(s, task) ==
  LET navigator == Window_get_navigator(s, WebWindowAt(s, s.realmId))
      devices == Navigator_get_mediaDevices(navigator.s, Val(navigator))
      fired == IF task.action \in Range(CaptureOwn(s).actions) THEN WebFireWith(devices.s, Val(devices), "CaptureActionEvent", N("captureaction"), [action |-> task.action]).s ELSE s
  IN StreamResolve(fired, task.promise, Undefined)
CaptureActionEvent_new(s, this, a) == WebEventNew(s, this, <<SV("captureaction"), a[1]>>)
CaptureActionEvent_get_action(s, this) == WebEventGet(s, this, "action", EmptyStr)

\* Viewport Capture needs a page that is isolated from other origins, which none is here.
MediaDevices_getViewportMedia(s, this, a) == WebRejectedWith(s, "SecurityError")
