\* The initializers of events from before constructors (UI Events §9), which leave alone an event that is being dispatched.
WebInitFields(s, this, a, fields) == Ok(IF O(s, this).slots.isDispatched THEN s ELSE WebInitEvent(s, this, a[1].value, a[2], a[3], fields), Undefined)
UIEvent_initUIEvent(s, this, a) == WebInitFields(s, this, a, [view |-> a[4], detail |-> a[5]])
CompositionEvent_initCompositionEvent(s, this, a) == WebInitFields(s, this, a, [view |-> a[4], data |-> a[5]])
TextEvent_initTextEvent(s, this, a) == WebInitFields(s, this, a, [view |-> a[4], data |-> a[5]])
TextEvent_get_data(s, this) == WebEventGet(s, this, "data", Str(<<>>))
KeyboardEvent_initKeyboardEvent(s, this, a) == WebInitFields(s, this, a, [view |-> a[4], key |-> a[5], location |-> a[6], ctrlKey |-> a[7], altKey |-> a[8], shiftKey |-> a[9], metaKey |-> a[10]])
MouseEvent_initMouseEvent(s, this, a) ==
  LET made == WebInitFields(s, this, a, [view |-> a[4], detail |-> a[5], screenX |-> a[6], screenY |-> a[7], clientX |-> a[8], clientY |-> a[9], ctrlKey |-> a[10], altKey |-> a[11], shiftKey |-> a[12], metaKey |-> a[13], button |-> a[14]])
  IN IF O(s, this).slots.isDispatched THEN made ELSE Ok(SetSlots(made.s, this, [related |-> a[15]]), Undefined)

\* Whether a modifier key was down (UI Events §3.3), whose names are those of the keys.
WebModifierNames ==
  [ctrlKey |-> N("Control"), shiftKey |-> N("Shift"), altKey |-> N("Alt"), metaKey |-> N("Meta"), modifierAltGraph |-> N("AltGraph"), modifierCapsLock |-> N("CapsLock"), modifierFn |-> N("Fn"), modifierFnLock |-> N("FnLock"),
   modifierHyper |-> N("Hyper"), modifierNumLock |-> N("NumLock"), modifierScrollLock |-> N("ScrollLock"), modifierSuper |-> N("Super"), modifierSymbol |-> N("Symbol"), modifierSymbolLock |-> N("SymbolLock")]
WebModifierState(s, this, a) ==
  LET init == O(s, this).slots.init IN Ok(s, Bool(\E field \in DOMAIN WebModifierNames : WebModifierNames[field] = a[1].value /\ (IF field \in DOMAIN init THEN init[field] = True ELSE FALSE)))
MouseEvent_getModifierState(s, this, a) == WebModifierState(s, this, a)
KeyboardEvent_getModifierState(s, this, a) == WebModifierState(s, this, a)
TouchEvent_getModifierState(s, this, a) == WebModifierState(s, this, a)

\* The offset of a mouse event from the nearest box that paints as a layer (Pointer Events §13.1).
ViewMouseLayer(s, this, i) ==
  LET target == Val(Event_get_target(s, this))
      isNode == IF target = Null THEN FALSE ELSE WebIs(s, target, "Element")
      got == ViewOf(s, target)
      Holding(node) == IF ~WebIs(s, node, "Element") THEN FALSE ELSE IF ~CssHasStyle(s, LayoutTarget(node)) THEN FALSE ELSE LayoutIsStacked(LayoutValues(got, node)) \/ LayoutValues(got, node)[N("position")] # N("static")
      holder == ViewFirst(s, target, Holding)
      boxes == SelectSeq(got.frags, LAMBDA frag : frag.node = holder)
      start == IF boxes = <<>> THEN 0 ELSE IF i = 1 THEN boxes[1].x ELSE boxes[1].y
  IN IF ~O(s, this).slots.isDispatched \/ ~isNode THEN Ok(s, IntV(0)) ELSE IF got.own = <<>> THEN ViewMousePage(s, this, i) ELSE IF holder = Null \/ boxes = <<>> THEN ViewMousePage(got.s, this, i) ELSE Ok(got.s, Num(MathFloor(NumSub(ViewMouse(s, this, i), LayoutNum(start)))))
MouseEvent_get_layerX(s, this) == ViewMouseLayer(s, this, 1)
MouseEvent_get_layerY(s, this) == ViewMouseLayer(s, this, 2)
\* The coordinates of a mouse event are whole numbers, but those of a pointer are not where it isn't a click (Pointer Events §3.1).
MouseSide(s, this, key) ==
  LET slots == O(s, this).slots
      v == Val(WebEventGet(s, this, key, IntV(0)))
      isFine == slots.iface = "PointerEvent" /\ slots.type \notin {N("click"), N("auxclick"), N("contextmenu")}
  IN IF isFine THEN v ELSE Num(MathFloor(v.value))
MouseEvent_get_screenX(s, this) == Ok(s, MouseSide(s, this, "screenX"))
MouseEvent_get_screenY(s, this) == Ok(s, MouseSide(s, this, "screenY"))
MouseEvent_get_clientX(s, this) == Ok(s, MouseSide(s, this, "clientX"))
MouseEvent_get_clientY(s, this) == Ok(s, MouseSide(s, this, "clientY"))
\* A pen's direction as its tilts in degrees or as its angles in radians, of which an event is given either (Pointer Events §4.3).
PointerAngles(init) ==
  LET Of(name, default) == IF name \in DOMAIN init THEN init[name].value ELSE default
      HasAny(names) == \E name \in names : name \in DOMAIN init
      half == NumDiv(MatrixPi, NumFromInt(2))
      degree == NumDiv(MatrixPi, NumFromInt(180))
      tx == Of("tiltX", PosZero)
      ty == Of("tiltY", PosZero)
      altitude == Of("altitudeAngle", half)
      azimuth == Of("azimuthAngle", PosZero)
      Tangent(tilt) == MathTan(NumMul(tilt, degree))
      IsFlat(tilt) == NumAbs(tilt) = NumFromInt(90)
      isFlat == IsFlat(tx) \/ IsFlat(ty)
      around == MathAtan2(Tangent(ty), Tangent(tx))
      turn == IF NumIsZero(tx) THEN IF NumIsZero(ty) THEN PosZero ELSE IF NumLess(PosZero, ty) THEN half ELSE NumMul(half, NumFromInt(3))
              ELSE IF NumIsZero(ty) THEN IF NumLess(tx, PosZero) THEN MatrixPi ELSE PosZero ELSE IF isFlat THEN PosZero ELSE IF NumLess(around, PosZero) THEN NumAdd(around, NumMul(MatrixPi, NumFromInt(2))) ELSE around
      Upright(tilt) == NumSub(half, NumMul(NumAbs(tilt), degree))
      rise == IF isFlat THEN PosZero ELSE IF NumIsZero(tx) THEN Upright(ty) ELSE IF NumIsZero(ty) THEN Upright(tx) ELSE MathAtan(NumDiv(OneNum, MathHypot(<<Tangent(tx), Tangent(ty)>>)))
      Lean(side) ==
        IF NumIsZero(altitude) THEN IF NumLess(NumAbs(side), StrToNum(N("1e-9"))) THEN PosZero ELSE IF NumLess(side, PosZero) THEN NumFromInt(-90) ELSE NumFromInt(90)
        ELSE NumAdd(MathRound(NumDiv(MathAtan(NumDiv(side, MathTan(altitude))), degree)), PosZero)
      isTilted == HasAny({"tiltX", "tiltY"})
      isAngled == HasAny({"altitudeAngle", "azimuthAngle"})
  IN [tiltX |-> IF isAngled /\ ~isTilted THEN Lean(MathCos(azimuth)) ELSE tx, tiltY |-> IF isAngled /\ ~isTilted THEN Lean(MathSin(azimuth)) ELSE ty,
      altitudeAngle |-> IF isTilted /\ ~isAngled THEN rise ELSE altitude, azimuthAngle |-> IF isTilted /\ ~isAngled THEN turn ELSE azimuth]
PointerAngle(s, this, name) == Ok(s, Num(PointerAngles(O(s, this).slots.init)[name]))
PointerEvent_get_tiltX(s, this) == PointerAngle(s, this, "tiltX")
PointerEvent_get_tiltY(s, this) == PointerAngle(s, this, "tiltY")
PointerEvent_get_altitudeAngle(s, this) == PointerAngle(s, this, "altitudeAngle")
PointerEvent_get_azimuthAngle(s, this) == PointerAngle(s, this, "azimuthAngle")
InputEvent_getTargetRanges(s, this, a) == WebEventList(s, this, "targetRanges")

\* Touches (Touch Events §4 to §6).
Touch_new(s, this, a) == Ok(SetSlots(s, this, [init |-> a[1]]), this)
TouchLists == {"touches", "targetTouches", "changedTouches"}
TouchAttr(s, this, name) == Ok(s, O(s, this).slots.init[name])
Touch_get_identifier(s, this) == TouchAttr(s, this, "identifier")
\* The hosts of the shadow trees that hold a node, from the innermost.
UserHosts(s, node) == LET root == WebRoot(s, node) IN IF node = Null THEN <<>> ELSE IF WebIsShadowRoot(s, root) THEN LET host == O(s, root).slots.host IN <<host>> \o UserHosts(s, host) ELSE <<>>
\* A touch's target as its event's current target may see it. One that has left a shadow tree since is seen as the host.
Touch_get_target(s, this) ==
  LET slots == O(s, this).slots
      target == slots.init["target"]
      event == IF "event" \in DOMAIN slots THEN slots.event ELSE Null
      at == O(s, event).slots
      viewer == IF at.current # Null THEN at.current ELSE at.target
      left == SelectSeq(slots.hosts, LAMBDA host : WebIsConnected(s, host))
      from == IF WebIsConnected(s, target) \/ slots.hosts = <<>> THEN target ELSE IF left # <<>> THEN left[1] ELSE slots.hosts[Len(slots.hosts)]
  IN Ok(s, IF event = Null THEN target ELSE IF WebIsNode(s, viewer) /\ ~WebIsConnected(s, target) /\ WebRoot(s, viewer) = WebRoot(s, target) THEN target ELSE WebRetarget(s, from, viewer))
Touch_get_clientX(s, this) == TouchAttr(s, this, "clientX")
Touch_get_clientY(s, this) == TouchAttr(s, this, "clientY")
Touch_get_screenX(s, this) == TouchAttr(s, this, "screenX")
Touch_get_screenY(s, this) == TouchAttr(s, this, "screenY")
Touch_get_pageX(s, this) == TouchAttr(s, this, "pageX")
Touch_get_pageY(s, this) == TouchAttr(s, this, "pageY")
Touch_get_radiusX(s, this) == TouchAttr(s, this, "radiusX")
Touch_get_radiusY(s, this) == TouchAttr(s, this, "radiusY")
Touch_get_rotationAngle(s, this) == TouchAttr(s, this, "rotationAngle")
Touch_get_force(s, this) == TouchAttr(s, this, "force")
Touch_get_altitudeAngle(s, this) == TouchAttr(s, this, "altitudeAngle")
Touch_get_azimuthAngle(s, this) == TouchAttr(s, this, "azimuthAngle")
Touch_get_touchType(s, this) == TouchAttr(s, this, "touchType")
TouchList_count(s, this) == Len(Slots(s, this).touches)
TouchList_at(s, this, i) == Ok(s, Slots(s, this).touches[i + 1])
TouchList_get_length(s, this) == Ok(s, IntV(TouchList_count(s, this)))
TouchList_item(s, this, a) == WebItemOr(s, this, a[1])
TouchListOf(s, this, name) ==
  LET kept == WebSlotOr(s, this, name, Absent)
      init == O(s, this).slots.init
      touches == IF name \in DOMAIN init THEN init[name] ELSE <<>>
      s1 == WebFold(LAMBDA acc, touch : IF "hosts" \in DOMAIN O(acc, touch).slots THEN SetSlots(acc, touch, [event |-> this]) ELSE acc, s, touches)
      made == WebAlloc(s1, "TouchList", [touches |-> touches])
  IN IF kept # Absent THEN Ok(s, kept) ELSE Ok(SetSlots(made.s, this, (name :> made.v)), made.v)
TouchEvent_get_touches(s, this) == TouchListOf(s, this, "touches")
TouchEvent_get_targetTouches(s, this) == TouchListOf(s, this, "targetTouches")
TouchEvent_get_changedTouches(s, this) == TouchListOf(s, this, "changedTouches")
\* Tells a finger's target of what it does, in the target's own document. A finger's target is where it went down.
UserTouches(s, i, type) ==
  LET pointers == UserOf(s).pointers
      target == pointers[i].finger
      id == IF target = Null THEN 0 ELSE WebPageOfNode(s, target)
      IsOn(k) == pointers[k].kind = N("touch") /\ pointers[k].buttons # {} /\ (IF pointers[k].finger = Null THEN FALSE ELSE O(s, pointers[k].finger).slots.doc = O(s, target).slots.doc)
      Make(acc, k) ==
        LET one == pointers[k]
            at == UserPlace(acc.s, id, one.x, one.y)
            doc == WebPageAt(at.s, id).document
            left == ViewPosition(at.s, doc, 1)
            top == ViewPosition(left.s, doc, 2)
            bounds == WebBounds(s)
            made == WebAlloc(top.s, "Touch", [hosts |-> one.hosts, init |-> [identifier |-> IntV(one.id), target |-> one.finger, clientX |-> Num(at.x), clientY |-> Num(at.y), screenX |-> Num(NumAdd(one.x, NumFromInt(bounds[1]))), screenY |-> Num(NumAdd(one.y, NumFromInt(bounds[2]))),
                                                             pageX |-> Num(NumAdd(at.x, Val(left).value)), pageY |-> Num(NumAdd(at.y, Val(top).value)), radiusX |-> one.shape.width, radiusY |-> one.shape.height, rotationAngle |-> one.shape.twist,
                                                             force |-> one.shape.pressure, altitudeAngle |-> Num(PointerAngles(one.shape).altitudeAngle), azimuthAngle |-> Num(PointerAngles(one.shape).azimuthAngle), touchType |-> SV("direct")]])
        IN [s |-> made.s, v |-> (k :> made.v) @@ acc.v]
      down == SelectSeq([k \in DOMAIN pointers |-> k] \o <<>>, IsOn)
      Listed(v, places) == [k \in DOMAIN places |-> v[places[k]]] \o <<>>
      InPage(t) ==
        LET made == WebFold(Make, [s |-> t, v |-> [k \in {} |-> Null]], IF i \in Range(down) THEN down ELSE Append(down, i)) IN
        WebFireWith(made.s, target, "TouchEvent", type, [touches |-> Listed(made.v, down), targetTouches |-> Listed(made.v, SelectSeq(down, LAMBDA k : pointers[k].finger = target)), changedTouches |-> Listed(made.v, <<i>>), view |-> WebWindowAt(t, id),
                                                         bubbles |-> True, cancelable |-> Bool(type = N("touchend") \/ (type # N("touchcancel") /\ WebHears(t, target, type))), composed |-> True] @@ UserModifiers(t))
  IN IF id = 0 THEN Ok(s, True) ELSE WebInPage(s, id, InPage)

\* Pointer lock (Pointer Lock 2 §4 and §5). The agent's lock is [node, isPlain], or Absent.
LockEvent(s, doc, type) == WebAddTimer(s, NumFromInt(0), [kind |-> "event", target |-> doc, iface |-> "Event", type |-> type, init |-> [bubbles |-> False]]).s
Element_requestPointerLock(s, this, a) ==
  LET id == WebPageOfNode(s, this)
      lock == WebState(s).pointerLock
      isPlain == a[1]["unadjustedMovement"] = True
      root == WebRootHost(s, this)
      isSame == IF lock = Absent THEN FALSE ELSE WebRootHost(s, lock.node) = root
      name == CASE id = 0 \/ ~WebIsConnected(s, this) -> "WrongDocumentError"
                [] ~UserIsActive(s, id) /\ ~WebPageAt(s, id).didUnlock -> "NotAllowedError" [] "pointerLock" \in WebPageAt(s, id).flags -> "SecurityError"
                [] lock # Absent /\ ~isSame -> "InvalidStateError" [] OTHER -> "none"
      promise == StreamNewPromise(s)
      error == WebException(promise.s, name, <<>>)
      doc == O(s, this).slots.doc
  IN IF name # "none" THEN Ok(LockSettle(LockEvent(error.s, doc, N("pointerlockerror")), promise.v, FALSE, error.v), promise.v)
     ELSE Ok(LockSettle(LockEvent(UserLoosens(SetWebState(promise.s, [pointerLock |-> [node |-> this, isPlain |-> isPlain]])), doc, N("pointerlockchange")), promise.v, TRUE, Undefined), promise.v)
\* A lock lets go of what the mouse is captured by (Pointer Events §10).
UserLoosens(s) ==
  LET pointers == UserOf(s).pointers IN
  IF pointers = <<>> THEN s ELSE SetUser(s, [pointers |-> [i \in DOMAIN pointers |-> IF pointers[i].kind = N("mouse") THEN [pointers[i] EXCEPT !.pending = Null] ELSE pointers[i]] \o <<>>])
LockSettle(s, promise, isDone, value) == WebAddTimer(s, NumFromInt(0), [kind |-> "settle", promise |-> promise, isDone |-> isDone, value |-> value]).s
LockLeave(s) == LET lock == WebState(s).pointerLock IN IF lock = Absent THEN s ELSE LockEvent(SetWebState(s, [pointerLock |-> Absent]), O(s, lock.node).slots.doc, N("pointerlockchange"))
Document_exitPointerLock(s, this, a) ==
  LET lock == WebState(s).pointerLock
      id == WebPageOfNode(s, this)
  IN Ok(IF lock = Absent THEN s ELSE IF WebRootHost(s, lock.node) # this THEN s ELSE SetWebPageAt(LockLeave(s), id, [didUnlock |-> TRUE]), Undefined)
DocumentOrShadowRoot_get_pointerLockElement(s, this) ==
  LET lock == WebState(s).pointerLock
      found == IF lock = Absent THEN Null ELSE WebRetarget(s, lock.node, this)
  IN Ok(s, IF found = Null THEN Null ELSE IF WebRoot(s, found) = this THEN found ELSE Null)
