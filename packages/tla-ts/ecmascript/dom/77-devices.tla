\* Devices and the host around the page. The host runs on mains power with one screen, a mouse and a keyboard, and has none of the devices,
\* fonts, contacts and share targets that these interfaces give access to. The agent's posture is what a driver set.
DeviceIsLive(s, id) == IF id = 0 THEN FALSE ELSE ~WebPageAt(s, id).isClosed
DeviceIsHidden(s, id) == LET doc == WebPageAt(s, id).document IN IF doc = Null THEN FALSE ELSE Val(Document_get_hidden(s, doc)) = True
\* The page that a page or a dedicated worker belongs to, and whether it's of the origin of the page that has the focus.
DeviceOwner(s, id) == LET worker == WebPageAt(s, id).worker IN IF worker = Absent THEN id ELSE IF worker.owners = {} THEN id ELSE DeviceOwner(s, CHOOSE owner \in worker.owners : TRUE)
DeviceHasFocus(s, id) ==
  LET owner == DeviceOwner(s, id)
      top == WebTopPage(s, owner)
      chain == FocusNow(s, top)
  IN top = WebState(s).front /\ NavIsNear(s, owner, IF chain = <<>> THEN top ELSE chain[1].id)
DeviceAfter(s, promise, value) == WebAddTimer(s, NumFromInt(0), [kind |-> "resolve", promise |-> promise, value |-> value]).s
DeviceAnswer(s, value) == LET promise == StreamNewPromise(s) IN Ok(DeviceAfter(promise.s, promise.v, value), promise.v)
DeviceRefusal(s, promise, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN WebAddTimer(e.s, NumFromInt(0), [kind |-> "settle", isDone |-> FALSE, promise |-> promise, value |-> e.v]).s
DeviceRefused(s, name) == LET promise == StreamNewPromise(s) IN Ok(DeviceRefusal(promise.s, promise.v, name), promise.v)
DeviceBad(s) == LET r == StreamRejectType(s) IN Ok(r.s, r.v)
DeviceFireLater(s, target, type) == WebAddTimer(s, NumFromInt(0), [kind |-> "device", step |-> "fire", target |-> target, type |-> type]).s
DeviceList(s, values) == LET list == CreateArrayFromList(s, values) IN DeviceAnswer(list.s, Val(list))
DeviceTarget == [listeners |-> <<>>, handlers |-> <<>>]
DeviceRunTask(s, task) ==
  CASE task.step = "fire" -> WebFire(s, task.target, task.type).s
    [] task.step = "wake" -> WebInPage(s, task.page, LAMBDA t : [s |-> WakeGot(t, task)]).s
    [] task.step = "measure" -> SealMeasured(s, task.promise)
    [] task.step = "pick" -> PickGot(s, task)
    [] task.step = "refill" -> RefillRun(s, task)
    [] task.step = "voucher" -> VoucherAnswer(s, task)
    [] task.step = "portalGo" -> PortalActivated(s, task)
    [] task.step = "portalBound" -> PortalBound(s)
    [] task.step = "portalSay" -> PortalHeard(s, task)
    [] task.step = "gate" -> GateTell(s, task.element)
    [] task.step = "gateDone" -> GateDone(s, task)
    [] task.step = "crashReady" -> CrashReady(s, task)
    [] task.step = "credGet" -> CredGot(s, task)
    [] task.step = "credCreate" -> CredCreated(s, task)
    [] task.step = "credStore" -> CredStored(s, task)
    [] task.step = "access" -> AccessGot(s, task)
    [] task.step \in IdpSteps -> IdpRunTask(s, task)
    [] task.step = "walletRefused" -> WalletRefused(s, task)
    [] task.step = "walletGiven" -> WalletGiven(s, task)
    [] task.step = "authnMake" -> AuthnMade(s, task)
    [] task.step = "authnGet" -> AuthnGot(s, task)
    [] task.step = "payFail" -> PayClose(s, task.request, task.value)
    [] task.step = "payAbort" -> PayAborted(s, task)
    [] task.step = "spcReady" -> SpcReady(s, task)
    [] task.step = "spcGo" -> SpcGo(s, task.request)
    [] task.step = "keys" -> KeyboardGot(s, task)
    [] task.step = "turn" -> TurnGot(s, task)
    [] task.step = "turned" -> TurnTold(s, task)
    [] task.step = "orient" -> OrientRun(s, task)
    [] task.step = "share" -> ShareGot(s, task)
    [] task.step = "mapped" -> GpuMapped(s, task)
    [] task.step = "idle" -> IdleGot(s, task)
    [] task.step = "dropper" -> DropperGot(s, task)
    [] task.step = "entries" -> SetSlots(s, task.reader, [isReading |-> FALSE])
    [] task.step = "pip" -> PipGot(s, task)
    [] task.step = "pipLeft" -> WebFireWith(s, task.element, "PictureInPictureEvent", N("leavepictureinpicture"), [bubbles |-> True, pictureInPictureWindow |-> task.window]).s
    [] task.step = "clip" -> ClipFire(s, task.client)
    [] task.step = "speech" -> IF task.act \in {"start", "stop", "silence", "deny"} THEN SpeechRun(s, task) ELSE SpeechSay(s, task)
    [] task.step = "speechError" -> SpeechRefused(s, task.target, task.code, task.text)
    [] task.step = "speechFailed" -> SpeechFailed(s, task)
    [] task.step = "soundType" -> SoundApply(s, task.client)
    [] task.step \in {"soundOn", "soundOff"} -> SoundTold(s, task.client, IF task.step = "soundOn" THEN N("active") ELSE N("inactive"))

\* Battery Status §4.
Navigator_getBattery(s, this, a) ==
  LET kept == WebSlotOr(s, this, "battery", Absent)
      use == PolicyUse(s, WebHomeOf(s, this), N("battery"))
      promise == StreamNewPromise(use.s)
      s1 == SetSlots(promise.s, this, [battery |-> promise.v])
      made == WebAlloc(s1, "BatteryManager", DeviceTarget)
      e == WebException(s1, "NotAllowedError", WebExceptionNames["NotAllowedError"])
  IN IF kept # Absent THEN Ok(s, kept) ELSE Ok(IF use.v THEN StreamResolve(made.s, promise.v, made.v) ELSE StreamReject(e.s, promise.v, e.v), promise.v)
BatteryManager_get_charging(s, this) == Ok(s, True)
BatteryManager_get_chargingTime(s, this) == Ok(s, IntV(0))
BatteryManager_get_dischargingTime(s, this) == Ok(s, Num(PosInf))
BatteryManager_get_level(s, this) == Ok(s, IntV(1))

\* Screen Wake Lock. A document's slot wakes is its active locks.
Navigator_get_wakeLock(s, this) == WebSame(s, this, "wakeLock", "WakeLock", [realm |-> WebHomeOf(s, this)])
WakeLock_request(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("screen-wake-lock"))
      promise == StreamNewPromise(use.s)
  IN CASE ~DeviceIsLive(s, id) -> LockRefused(s, "InvalidStateError")
       [] ~use.v -> LockRefused(use.s, "NotAllowedError")
       [] DeviceIsHidden(s, id) -> LockRefused(use.s, "InvalidStateError")
       [] PermissionAt(use.s, id, N("screen-wake-lock")) = N("denied") -> DeviceRefused(use.s, "NotAllowedError")
       [] OTHER -> Ok(WebInPage(promise.s, WebTopPage(s, id), LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(0), [kind |-> "device", step |-> "wake", promise |-> promise.v, type |-> a[1], page |-> id]).s]).s, promise.v)
WakeGot(s, task) ==
  LET doc == WebPageAt(s, task.page).document
      made == WebAlloc(s, "WakeLockSentinel", DeviceTarget @@ [isReleased |-> FALSE, type |-> task.type, doc |-> doc])
      Refused(name) == LET e == WebException(s, name, WebExceptionNames[name]) IN StreamReject(e.s, task.promise, e.v)
  IN IF ~DeviceIsLive(s, task.page) THEN Refused("AbortError") ELSE IF DeviceIsHidden(s, task.page) THEN Refused("InvalidStateError")
     ELSE StreamResolve(SetSlots(made.s, doc, [wakes |-> Append(WebSlotOr(s, doc, "wakes", <<>>), made.v)]), task.promise, made.v)
WakeFree(s, sentinel) ==
  LET doc == O(s, sentinel).slots.doc
      s1 == SetSlots(SetSlots(s, doc, [wakes |-> SelectSeq(WebSlotOr(s, doc, "wakes", <<>>), LAMBDA one : one # sentinel)]), sentinel, [isReleased |-> TRUE])
  IN WebFire(s1, sentinel, N("release")).s
WakeFreeAll(s, doc) == WebFold(WakeFree, s, WebSlotOr(s, doc, "wakes", <<>>))
WakeLockSentinel_get_released(s, this) == Ok(s, Bool(O(s, this).slots.isReleased))
WakeLockSentinel_get_type(s, this) == Ok(s, O(s, this).slots.type)
WakeLockSentinel_release(s, this, a) == LET promise == StreamResolved(IF O(s, this).slots.isReleased THEN s ELSE WakeFree(s, this), Undefined) IN Ok(promise.s, promise.v)

\* Badging. Nothing shows the badge.
BadgeSet(s, this) ==
  LET id == WebHomeOf(s, this) IN
  IF WebPageAt(s, id).worker # Absent THEN DeviceAnswer(s, Undefined)
  ELSE IF ~DeviceIsLive(s, id) THEN LockRefused(s, "InvalidStateError") ELSE IF ~NavIsNear(s, id, WebTopPage(s, id)) THEN LockRefused(s, "SecurityError") ELSE DeviceAnswer(s, Undefined)
NavigatorBadge_setAppBadge(s, this, a) == BadgeSet(s, this)
NavigatorBadge_clearAppBadge(s, this, a) == BadgeSet(s, this)

\* Web Share, without a target to share with.
ShareIsWell(s, id, data) ==
  LET files == IF "files" \in DOMAIN data THEN data["files"] ELSE <<>>
      doc == WebPageAt(s, id).document
      parsed == WebEncodingParse(s, doc, data["url"].value)
      isShown == "title" \in DOMAIN data \/ "text" \in DOMAIN data \/ "url" \in DOMAIN data
  IN /\ isShown \/ files # <<>>
     /\ (IF "url" \in DOMAIN data THEN parsed.ok /\ (IF parsed.ok THEN parsed.url.scheme \in {N("http"), N("https")} ELSE FALSE) ELSE TRUE)
Navigator_canShare(s, this, a) ==
  LET id == WebHomeOf(s, this) IN Ok(s, Bool(IF ~DeviceIsLive(s, id) THEN FALSE ELSE PolicyAllows(s, id, N("web-share")) /\ ShareIsWell(s, id, a[1])))
Navigator_share(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("web-share"))
      spent == UserConsume(use.s, id)
      promise == StreamNewPromise(spent)
  IN CASE ~DeviceIsLive(s, id) -> LockRefused(s, "InvalidStateError")
       [] ~use.v -> LockRefused(use.s, "NotAllowedError")
       [] WebSlotOr(s, this, "isSharing", FALSE) -> LockRefused(use.s, "InvalidStateError")
       [] ~UserIsActive(s, id) -> LockRefused(use.s, "NotAllowedError")
       [] ~ShareIsWell(s, id, a[1]) -> DeviceBad(spent)
       [] OTHER -> Ok(WebAddTimer(SetSlots(promise.s, this, [isSharing |-> TRUE]), NumFromInt(0), [kind |-> "device", step |-> "share", promise |-> promise.v, navigator |-> this]).s, promise.v)
ShareGot(s, task) == LET e == WebException(s, "AbortError", N("There is nothing to share with")) IN StreamReject(SetSlots(e.s, task.navigator, [isSharing |-> FALSE]), task.promise, e.v)

\* Idle Detection. The user stays active at an unlocked screen, so a detector hears of no change.
IdleDetector_new(s, this, a) == Ok(SetSlots(s, this, DeviceTarget @@ [idle |-> "stopped"]), this)
IdleDetector_get_userState(s, this) == Ok(s, IF O(s, this).slots.idle = "started" THEN SV("active") ELSE Null)
IdleDetector_get_screenState(s, this) == Ok(s, IF O(s, this).slots.idle = "started" THEN SV("unlocked") ELSE Null)
IdleDetector_requestPermission(s, this, a) ==
  CASE ~DeviceIsLive(s, s.realmId) -> LockRefused(s, "InvalidStateError")
    [] ~UserIsActive(s, s.realmId) -> LockRefused(s, "NotAllowedError")
    [] OTHER -> DeviceAnswer(s, IF PermissionIsGiven(s, s.realmId, N("idle-detection")) THEN SV("granted") ELSE SV("denied"))
IdleDetector_start(s, this, a) ==
  LET id == WebHomeOf(s, this)
      isWorker == WebPageAt(s, id).worker # Absent
      use == IF isWorker THEN [s |-> s, v |-> TRUE] ELSE PolicyUse(s, id, N("idle-detection"))
      signal == IF "signal" \in DOMAIN a[1] THEN a[1]["signal"] ELSE Absent
      promise == StreamNewPromise(use.s)
      s1 == SetSlots(promise.s, this, [idle |-> "starting", starting |-> promise.v])
      s2 == IF signal = Absent THEN s1 ELSE WebAddAbort(s1, signal, [kind |-> "device", step |-> "idle", detector |-> this, signal |-> signal])
  IN CASE ~DeviceIsLive(s, id) -> LockRefused(s, "InvalidStateError")
       [] ~use.v -> LockRefused(use.s, "NotAllowedError")
       [] O(s, this).slots.idle # "stopped" -> LockRefused(use.s, "InvalidStateError")
       [] (IF "threshold" \in DOMAIN a[1] THEN NumLess(a[1]["threshold"].value, NumFromInt(60000)) ELSE FALSE) -> DeviceBad(use.s)
       [] (IF signal = Absent THEN FALSE ELSE WebIsAborted(s, signal)) -> LET refused == StreamRejected(use.s, O(s, signal).slots.reason) IN Ok(refused.s, refused.v)
       [] OTHER -> Ok(WebAddTimer(s2, NumFromInt(0), [kind |-> "device", step |-> "idle", detector |-> this, page |-> id, promise |-> promise.v]).s, promise.v)
IdleGot(s, task) ==
  LET e == WebException(s, "NotAllowedError", WebExceptionNames["NotAllowedError"]) IN
  IF O(s, task.detector).slots.idle # "starting" THEN s
  ELSE IF PermissionAt(s, task.page, N("idle-detection")) # N("granted") THEN StreamReject(SetSlots(e.s, task.detector, [idle |-> "stopped"]), task.promise, e.v)
  ELSE StreamResolve(SetSlots(s, task.detector, [idle |-> "started"]), task.promise, Undefined)
DeviceAborted(s, algorithm) ==
  LET slots == O(s, algorithm.detector).slots
      reason == O(s, algorithm.signal).slots.reason
  IN CASE algorithm.step = "idle" -> LET s1 == SetSlots(s, algorithm.detector, [idle |-> "stopped"]) IN IF StreamIsPending(s, slots.starting) THEN StreamReject(s1, slots.starting, reason) ELSE s1
       [] algorithm.step = "dropper" -> IF StreamIsPending(s, algorithm.promise) THEN StreamReject(s, algorithm.promise, reason) ELSE s

\* Device Posture.
Navigator_get_devicePosture(s, this) == WebSame(s, this, "devicePosture", "DevicePosture", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
DevicePosture_get_type(s, this) == Ok(s, Str(WebState(s).posture))
DevicePostureSet(s, posture) ==
  LET Tell(t, id) ==
        LET navigator == IF WebPageAt(t, id).isClosed THEN Absent ELSE WebSlotOr(t, Intrinsic(EnterRealm(t, id), "GlobalObject"), "navigator", Absent)
            own == IF navigator = Absent THEN Absent ELSE WebSlotOr(t, navigator, "devicePosture", Absent)
        IN IF own = Absent THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> DeviceFireLater(u, own, N("change"))]).s
  IN IF posture = WebState(s).posture THEN s ELSE WebFold(Tell, WebUnlaid(SetWebState(s, [posture |-> posture])), [i \in 1..Len(s.realms) |-> i] \o <<>>)

\* Keyboard Lock and Keyboard Map, of a keyboard with the US layout.
KeyboardPairs ==
  LET Letter(i) == <<N("Key") \o <<64 + i>>, <<96 + i>>>>
      Digit(i) == <<N("Digit") \o <<47 + i>>, <<47 + i>>>>
  IN [i \in 1..26 |-> Letter(i)] \o [i \in 1..10 |-> Digit(i)]
     \o <<<<N("Backquote"), <<96>>>>, <<N("Backslash"), <<92>>>>, <<N("BracketLeft"), <<91>>>>, <<N("BracketRight"), <<93>>>>, <<N("Comma"), <<44>>>>, <<N("Equal"), <<61>>>>,
          <<N("IntlBackslash"), <<92>>>>, <<N("Minus"), <<45>>>>, <<N("Period"), <<46>>>>, <<N("Quote"), <<39>>>>, <<N("Semicolon"), <<59>>>>, <<N("Slash"), <<47>>>>>>
KeyboardCodes ==
  {KeyboardPairs[i][1] : i \in DOMAIN KeyboardPairs} \cup {N("F") \o IntUnits(i) : i \in 1..24} \cup {N("Numpad") \o IntUnits(i) : i \in 0..9} \cup {N("Lang") \o IntUnits(i) : i \in 1..5}
  \cup {N("IntlRo"), N("IntlYen"), N("AltLeft"), N("AltRight"), N("Backspace"), N("CapsLock"), N("ContextMenu"), N("ControlLeft"), N("ControlRight"), N("Enter"), N("MetaLeft"), N("MetaRight"),
        N("ShiftLeft"), N("ShiftRight"), N("Space"), N("Tab"), N("Convert"), N("KanaMode"), N("NonConvert"), N("Delete"), N("End"), N("Help"), N("Home"), N("Insert"), N("PageDown"), N("PageUp"),
        N("ArrowDown"), N("ArrowLeft"), N("ArrowRight"), N("ArrowUp"), N("NumLock"), N("NumpadAdd"), N("NumpadBackspace"), N("NumpadClear"), N("NumpadClearEntry"), N("NumpadComma"),
        N("NumpadDecimal"), N("NumpadDivide"), N("NumpadEnter"), N("NumpadEqual"), N("NumpadHash"), N("NumpadMemoryAdd"), N("NumpadMemoryClear"), N("NumpadMemoryRecall"), N("NumpadMemoryStore"),
        N("NumpadMemorySubtract"), N("NumpadMultiply"), N("NumpadParenLeft"), N("NumpadParenRight"), N("NumpadStar"), N("NumpadSubtract"), N("Escape"), N("Fn"), N("FnLock"), N("PrintScreen"),
        N("ScrollLock"), N("Pause"), N("BrowserBack"), N("BrowserFavorites"), N("BrowserForward"), N("BrowserHome"), N("BrowserRefresh"), N("BrowserSearch"), N("BrowserStop"), N("Eject"),
        N("LaunchApp1"), N("LaunchApp2"), N("LaunchMail"), N("MediaPlayPause"), N("MediaSelect"), N("MediaStop"), N("MediaTrackNext"), N("MediaTrackPrevious"), N("Power"), N("Sleep"),
        N("AudioVolumeDown"), N("AudioVolumeMute"), N("AudioVolumeUp"), N("WakeUp"), N("Hyper"), N("Super"), N("Turbo"), N("Abort"), N("Resume"), N("Suspend"), N("Again"), N("Copy"), N("Cut"),
        N("Find"), N("Open"), N("Paste"), N("Props"), N("Select"), N("Undo"), N("Hiragana"), N("Katakana"), N("Unidentified")}
Navigator_get_keyboard(s, this) == WebSame(s, this, "keyboard", "Keyboard", DeviceTarget @@ [realm |-> WebHomeOf(s, this), lock |-> Null])
Keyboard_lock(s, this, a) ==
  LET id == WebHomeOf(s, this)
      codes == IF Len(a) = 0 THEN <<>> ELSE a[1]
      before == O(s, this).slots.lock
      e == WebException(s, "AbortError", WebExceptionNames["AbortError"])
      freed == IF before = Null THEN s ELSE IF StreamIsPending(s, before) THEN StreamReject(e.s, before, e.v) ELSE s
      promise == StreamNewPromise(freed)
  IN IF ~DeviceIsLive(s, id) THEN LockRefused(s, "InvalidStateError") ELSE IF WebTopPage(s, id) # id THEN LockRefused(s, "InvalidStateError")
     ELSE IF \E i \in DOMAIN codes : codes[i].value \notin KeyboardCodes THEN LockRefused(freed, "InvalidAccessError")
     ELSE Ok(WebAddTimer(SetSlots(promise.s, this, [lock |-> promise.v]), NumFromInt(0), [kind |-> "device", step |-> "keys", promise |-> promise.v]).s, promise.v)
KeyboardGot(s, task) == IF StreamIsPending(s, task.promise) THEN StreamResolve(s, task.promise, Undefined) ELSE s
Keyboard_unlock(s, this, a) == Ok(SetSlots(s, this, [lock |-> Null]), Undefined)
Keyboard_getLayoutMap(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("keyboard-map"))
      made == WebAlloc(use.s, "KeyboardLayoutMap", [none |-> TRUE])
      Put(t, pair) == WebLikeCall(t, made.v, TRUE, "set", <<Str(pair[1]), Str(pair[2])>>).s
  IN IF ~DeviceIsLive(s, id) THEN LockRefused(s, "InvalidStateError") ELSE IF ~use.v THEN LockRefused(use.s, "SecurityError") ELSE DeviceAnswer(WebFold(Put, made.s, KeyboardPairs), made.v)

\* Virtual Keyboard, which a host with a keyboard doesn't show.
Navigator_get_virtualKeyboard(s, this) == WebSame(s, this, "virtualKeyboard", "VirtualKeyboard", DeviceTarget @@ [isOver |-> FALSE])
VirtualKeyboard_show(s, this, a) == Ok(s, Undefined)
VirtualKeyboard_hide(s, this, a) == Ok(s, Undefined)
VirtualKeyboard_get_boundingRect(s, this) == WebSame(s, this, "boundingRect", "DOMRect", [x |-> IntV(0), y |-> IntV(0), width |-> IntV(0), height |-> IntV(0)])
VirtualKeyboard_get_overlaysContent(s, this) == Ok(s, Bool(O(s, this).slots.isOver))
VirtualKeyboard_set_overlaysContent(s, this, v) == Ok(SetSlots(s, this, [isOver |-> v = True]), Undefined)
ElementContentEditable_get_virtualKeyboardPolicy(s, this) ==
  LET given == WebLower(WebAttrOr(s, this, N("virtualkeyboardpolicy"), <<>>)) IN Ok(s, IF given = N("manual") THEN SV("manual") ELSE IF given \in {<<>>, N("auto")} THEN SV("auto") ELSE EmptyStr)
ElementContentEditable_set_virtualKeyboardPolicy(s, this, v) == Ok(WebPutAttr(s, this, Null, Null, N("virtualkeyboardpolicy"), v.value), Undefined)

\* Vibration (§7), of a device that can't.
Navigator_vibrate(s, this, a) == LET id == WebHomeOf(s, this) IN Ok(s, Bool(IF ~DeviceIsLive(s, id) THEN FALSE ELSE ~DeviceIsHidden(s, id) /\ UserHasActed(s, id)))

\* Contact Picker, whose user picks none.
Navigator_get_contacts(s, this) == WebSame(s, this, "contacts", "ContactsManager", [realm |-> WebHomeOf(s, this)])
ContactsManager_getProperties(s, this, a) == DeviceList(s, <<SV("address"), SV("email"), SV("icon"), SV("name"), SV("tel")>>)
ContactsManager_select(s, this, a) ==
  LET id == WebHomeOf(s, this)
      spent == UserConsume(s, id)
  IN CASE ~DeviceIsLive(s, id) -> LockRefused(s, "InvalidStateError") [] WebTopPage(s, id) # id -> LockRefused(s, "InvalidStateError")
       [] ~UserIsActive(s, id) -> LockRefused(s, "SecurityError")
       [] a[1] = <<>> -> DeviceBad(spent)
       [] OTHER -> DeviceList(spent, <<>>)

\* Network Information, of a fast connection.
NavigatorNetworkInformation_get_connection(s, this) == WebSame(s, this, "connection", "NetworkInformation", DeviceTarget)
NetworkInformation_get_type(s, this) == Ok(s, SV("unknown"))
NetworkInformation_get_effectiveType(s, this) == Ok(s, SV("4g"))
NetworkInformation_get_downlinkMax(s, this) == Ok(s, Num(PosInf))
NetworkInformation_get_downlink(s, this) == Ok(s, IntV(10))
NetworkInformation_get_rtt(s, this) == Ok(s, IntV(0))
NetworkInformationSaveData_get_saveData(s, this) == Ok(s, Bool(TasteAt(s, WebHomeOf(s, this), "reducedData") = N("reduce")))

\* Gamepad, EyeDropper, Local Font Access, Managed Configuration and Device Attributes.
Navigator_getGamepads(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("gamepad"))
  IN IF ~DeviceIsLive(s, id) THEN CreateArrayFromList(s, <<>>) ELSE IF ~use.v THEN WebThrow(use.s, "SecurityError") ELSE CreateArrayFromList(use.s, <<>>)
EyeDropper_new(s, this, a) == Ok(SetSlots(s, this, [realm |-> s.realmId]), this)
EyeDropper_open(s, this, a) ==
  LET id == WebHomeOf(s, this)
      signal == IF "signal" \in DOMAIN a[1] THEN a[1]["signal"] ELSE Absent
      promise == StreamNewPromise(s)
      s1 == IF signal = Absent THEN promise.s ELSE WebAddAbort(promise.s, signal, [kind |-> "device", step |-> "dropper", promise |-> promise.v, signal |-> signal, detector |-> this])
  IN CASE ~UserIsActive(s, id) -> LockRefused(s, "NotAllowedError")
       [] WebPageAt(s, id).isDropping -> LockRefused(s, "InvalidStateError")
       [] (IF signal = Absent THEN FALSE ELSE WebIsAborted(s, signal)) -> LET refused == StreamRejected(s, O(s, signal).slots.reason) IN Ok(refused.s, refused.v)
       [] OTHER -> Ok(WebAddTimer(SetWebPageAt(s1, id, [isDropping |-> TRUE]), NumFromInt(0), [kind |-> "device", step |-> "dropper", promise |-> promise.v, page |-> id]).s, promise.v)
DropperGot(s, task) ==
  LET s1 == SetWebPageAt(s, task.page, [isDropping |-> FALSE])
      e == WebException(s1, "AbortError", N("The user canceled the selection."))
  IN IF StreamIsPending(s, task.promise) THEN StreamReject(e.s, task.promise, e.v) ELSE s1
Window_queryLocalFonts(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("local-fonts"))
  IN IF WebUrlOrigin(NavOriginAt(s, id)) = <<>> THEN LockRefused(s, "SecurityError") ELSE IF ~use.v \/ ~UserIsActive(s, id) THEN LockRefused(use.s, "SecurityError")
     ELSE IF PermissionIsGiven(s, id, N("local-fonts")) THEN DeviceList(use.s, <<>>) ELSE DeviceRefused(use.s, "NotAllowedError")
Navigator_get_managed(s, this) == WebSame(s, this, "managed", "NavigatorManagedData", DeviceTarget)
NavigatorManagedData_getManagedConfiguration(s, this, a) == DeviceRefused(s, "NotAllowedError")
NavigatorManagedData_getAnnotatedAssetId(s, this, a) == DeviceRefused(s, "NotAllowedError")
NavigatorManagedData_getAnnotatedLocation(s, this, a) == DeviceRefused(s, "NotAllowedError")
NavigatorManagedData_getDirectoryId(s, this, a) == DeviceRefused(s, "NotAllowedError")
NavigatorManagedData_getHostname(s, this, a) == DeviceRefused(s, "NotAllowedError")
NavigatorManagedData_getSerialNumber(s, this, a) == DeviceRefused(s, "NotAllowedError")

\* Window Management. Pages aren't installed apps, so they can't change their window's state.
Window_getScreenDetails(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("window-management"))
      same == WebSame(use.s, Intrinsic(EnterRealm(s, id), "GlobalObject"), "screenDetails", "ScreenDetails", DeviceTarget @@ [realm |-> id])
  IN IF ~use.v THEN LockRefused(use.s, "NotAllowedError") ELSE IF PermissionIsGiven(s, id, N("window-management")) THEN DeviceAnswer(same.s, Val(same)) ELSE DeviceRefused(use.s, "NotAllowedError")
Window_minimize(s, this, a) == LockRefused(s, "NotAllowedError")
Window_maximize(s, this, a) == LockRefused(s, "NotAllowedError")
Window_restore(s, this, a) == LockRefused(s, "NotAllowedError")
Window_setResizable(s, this, a) == LockRefused(s, "NotAllowedError")
Window_get_alwaysOnTopPopup(s, this) == Ok(s, False)
ScreenDetails_get_currentScreen(s, this) == WebSame(s, this, "currentScreen", "ScreenDetailed", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
ScreenDetails_get_screens(s, this) == LET own == ScreenDetails_get_currentScreen(s, this) IN WebKeptArray(own.s, this, "screens", <<Val(own)>>)
ScreenDetailed_get_availLeft(s, this) == Ok(s, IntV(0))
ScreenDetailed_get_availTop(s, this) == Ok(s, IntV(0))
ScreenDetailed_get_left(s, this) == Ok(s, IntV(0))
ScreenDetailed_get_top(s, this) == Ok(s, IntV(0))
ScreenDetailed_get_isPrimary(s, this) == Ok(s, True)
ScreenDetailed_get_isInternal(s, this) == Ok(s, False)
ScreenDetailed_get_devicePixelRatio(s, this) == Ok(s, IntV(1))
ScreenDetailed_get_label(s, this) == Ok(s, EmptyStr)
