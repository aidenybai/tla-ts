\* What a page's user does with pointers (Pointer Events §4 and §11, UI Events §3.4). The agent's user is
\* [pointers, mouse, downs, active, clicked, keys, nextPointer]: mouse is the element that the legacy mouse is over, downs has the element
\* that each pressed mouse button went down on, isMouseAgain is whether what the mouse was over is gone, mouseLine is the elements that the mouse has entered, and active is the element being activated. A pointer's x and y are in the viewport of the top
\* page top.
UserStart == [slider |-> Absent, pointers |-> <<>>, over |-> Null, mouse |-> Null, isMouseAgain |-> FALSE, mouseLine |-> <<>>, downs |-> <<>>, active |-> Null, clicked |-> Absent, keys |-> {}, nextPointer |-> 2, isSelecting |-> FALSE, dragged |-> Null, drag |-> Absent, panned |-> <<>>, picking |-> Null, wheeled |-> Absent]
UserOf(s) == WebState(s).user
\* Styles read only what the mouse is over and what is pressed.
SetUser(s, fields) ==
  LET was == UserOf(s)
      user == fields @@ was
      next == SetWebState(s, [user |-> user])
  IN IF user.over = was.over /\ user.active = was.active /\ user.panned = was.panned /\ WebState(s).timelines = <<>> THEN next ELSE WebUnstyled(next)
SetPointer(s, i, fields) == SetUser(s, [pointers |-> [UserOf(s).pointers EXCEPT ![i] = fields @@ UserOf(s).pointers[i]]])
\* The elements that hold a node in the flat tree, from it up.
UserLine(s, node) ==
  IF node = Null THEN <<>> ELSE (IF WebIs(s, node, "Element") THEN <<node>> ELSE <<>>) \o UserLine(s, WebFlatParent(s, node))
\* An element and those above it that a user action pseudo-class also matches, up to the first in the top layer (Selectors 4 §9).
UserChain(s, node) ==
  LET isElement == WebIs(s, node, "Element")
      isTop == IF isElement THEN LayoutIsTop(s, node) ELSE FALSE
  IN IF node = Null THEN <<>> ELSE (IF isElement THEN <<node>> ELSE <<>>) \o (IF isTop THEN <<>> ELSE UserChain(s, WebFlatParent(s, node)))
\* An element with the frame elements that its page is in, and all that the pointer is in with it.
UserHolder(s, node) == LET id == WebPageOfNode(s, node) IN IF id = 0 THEN Null ELSE WebPageAt(s, id).container
UserHeads(s, node) == IF node = Null THEN <<>> ELSE <<node>> \o UserHeads(s, UserHolder(s, node))
UserDeep(s, node) == ConcatMap(UserHeads(s, node), LAMBDA head : UserLine(s, head))
UserHovers(s, node) ==
  LET line == ConcatMap(UserHeads(s, UserOf(s).over), LAMBDA head : UserChain(s, head)) IN \E one \in Range(line) : one = node \/ (WebIsHtml(s, one, {N("label")}) /\ WebLabeled(s, one) = node)
UserPresses(s, node) == node \in Range(UserChain(s, UserOf(s).active)) \/ (\E one \in Range(UserChain(s, UserOf(s).active)) : WebIsHtml(s, one, {N("label")}) /\ WebLabeled(s, one) = node)

\* Where the viewport of a frame's page is in the viewport of the page that embeds it: at a point of the frame's box, which turn moves.
UserFrameAt(s, container) ==
  LET outer == ViewOf(s, container)
      corner == EmbedCorner(outer, container)
      turn == LayoutTurnOf(outer, outer.frags, container, Null)
  IN IF outer.own = <<>> THEN [s |-> outer.s, x |-> PosZero, y |-> PosZero, turn |-> Absent]
     ELSE [s |-> outer.s, x |-> corner[1], y |-> corner[2], turn |-> turn]
UserInFrame(at, x, y) ==
  LET point == IF at.turn = Absent THEN <<x, y>> ELSE LayoutPointAt(MatrixInverse(at.turn), x, y) IN [s |-> at.s, x |-> NumSub(point[1], at.x), y |-> NumSub(point[2], at.y)]
UserPlace(s, id, x, y) ==
  LET container == WebPageAt(s, id).container
      above == UserPlace(s, WebPageOfNode(s, container), x, y)
  IN IF container = Null THEN [s |-> s, x |-> x, y |-> y] ELSE IF WebPageOfNode(s, container) = 0 THEN [s |-> s, x |-> x, y |-> y] ELSE UserInFrame(UserFrameAt(above.s, container), above.x, above.y)
\* A point of a page in the viewport of its top page.
UserRaise(s, id, x, y) ==
  LET container == WebPageAt(s, id).container
      at == UserFrameAt(s, container)
      point == LET inside == <<NumAdd(x, at.x), NumAdd(y, at.y)>> IN IF at.turn = Absent THEN inside ELSE LayoutPointAt(at.turn, inside[1], inside[2])
  IN IF container = Null THEN [s |-> s, x |-> x, y |-> y] ELSE IF WebPageOfNode(s, container) = 0 THEN [s |-> s, x |-> x, y |-> y] ELSE UserRaise(at.s, WebPageOfNode(s, container), point[1], point[2])
\* The innermost element at a point, its page, and the point in that page's viewport.
UserHit(s, id, x, y) ==
  LET doc == WebPageAt(s, id).document
      hits == ViewHits(s, doc, x, y)
      node == IF hits.nodes = <<>> THEN Null ELSE hits.nodes[1]
      frame == IF node = Null THEN 0 ELSE WebFrameOf(s, node)
      at == UserInFrame(UserFrameAt(hits.s, node), x, y)
      size == CssViewOf(at.s, WebPageAt(at.s, frame).document)
      isInside == ~NumLess(at.x, PosZero) /\ ~NumLess(at.y, PosZero) /\ NumLess(at.x, size[1]) /\ NumLess(at.y, size[2])
  IN IF (IF frame = 0 THEN TRUE ELSE ~isInside) THEN [s |-> hits.s, id |-> id, node |-> node, x |-> x, y |-> y] ELSE UserHit(at.s, frame, at.x, at.y)
\* What a pointer is over. While a mouse's or a pen's buttons are down, that is in the frame where they went down, whose document element stands for what is outside.
UserFind(s, pointer) ==
  LET home == pointer.home
      isHeld == IF pointer.kind = N("touch") \/ home \in {0, pointer.top} THEN FALSE ELSE ~WebPageAt(s, home).isClosed /\ WebIsActive(s, WebPageAt(s, home).document) /\ WebTopPage(s, home) = pointer.top
      at == UserPlace(s, home, pointer.x, pointer.y)
      hit == UserHit(at.s, home, at.x, at.y)
  IN IF ~isHeld THEN UserHit(s, pointer.top, pointer.x, pointer.y) ELSE IF hit.node = Null THEN [hit EXCEPT !.node = WebDocumentElement(s, WebPageAt(s, home).document)] ELSE hit

\* What the events of a user have in common: the keys that are held and the time at which the user acted.
UserModifiers(s) ==
  LET Holding(left, right) == Bool(UserOf(s).keys \cap {left, right} # {}) IN
  [shiftKey |-> Holding(57352, 57424), ctrlKey |-> Holding(57353, 57425), altKey |-> Holding(57354, 57426), metaKey |-> Holding(57405, 57427), actedAt |-> IF WebState(s).actedAt = Absent THEN WebClockNumber(s) ELSE WebState(s).actedAt]
UserButtons(buttons) ==
  LET Bit(button) == IF button \in buttons THEN CASE button = 0 -> 1 [] button = 1 -> 4 [] button = 2 -> 2 [] button = 3 -> 8 [] button = 4 -> 16 [] OTHER -> 32 ELSE 0
  IN Bit(0) + Bit(1) + Bit(2) + Bit(3) + Bit(4) + Bit(5)
\* Sends an event of a pointer or of the mouse it stands for. how is [button, detail, related, bubbles, cancelable, data], whose data is Null except for a drag.
UserPlain == [button |-> 0, detail |-> 0, related |-> Null, bubbles |-> TRUE, cancelable |-> TRUE, data |-> Null]
UserSend(s, pointer, target, type, how) ==
  LET id == IF target = Null THEN 0 ELSE WebPageOfNode(s, target)
      isMouse == Len(type) >= 5 /\ SubSeq(type, 1, 5) = N("mouse")
      isClick == type \in {N("click"), N("auxclick"), N("dblclick"), N("contextmenu")}
      isMove == type \in {N("mousemove"), N("pointermove")}
      at == UserPlace(s, id, pointer.x, pointer.y)
      Side(n) == Num(IF isMouse \/ isClick THEN MathFloor(n) ELSE n)
      near == SelectSeq(UserHeads(s, how.related), LAMBDA head : WebPageOfNode(s, head) = id)
      related == IF near = <<>> THEN Null ELSE near[1]
      bounds == WebBounds(s)
      mouse == [clientX |-> Side(at.x), clientY |-> Side(at.y), screenX |-> Side(NumAdd(pointer.x, NumFromInt(bounds[1]))), screenY |-> Side(NumAdd(pointer.y, NumFromInt(bounds[2]))),
                movementX |-> Side(IF isMove THEN pointer.movement[1] ELSE PosZero), movementY |-> Side(IF isMove THEN pointer.movement[2] ELSE PosZero), button |-> IntV(how.button), buttons |-> IntV(UserButtons(pointer.buttons)), detail |-> IntV(how.detail), relatedTarget |-> related, view |-> WebWindowAt(s, id),
                bubbles |-> Bool(how.bubbles), cancelable |-> Bool(how.cancelable), composed |-> Bool(how.bubbles)] @@ UserModifiers(s)
      own == [pointerId |-> IntV(pointer.id), pointerType |-> Str(pointer.kind), isPrimary |-> Bool(pointer.isPrimary /\ ~isClick)] @@ (IF isClick THEN mouse ELSE pointer.shape @@ mouse)
  IN IF id = 0 THEN Ok(s, True)
     ELSE IF how.data # Null THEN WebFireWith(at.s, target, "DragEvent", type, [dataTransfer |-> how.data] @@ mouse)
     ELSE IF isMouse \/ type = N("dblclick") THEN WebFireWith(at.s, target, "MouseEvent", type, mouse)
     ELSE WebFireWith(at.s, target, "PointerEvent", type, own)
\* The events of a pointer or a mouse that goes from an element to another. isAgain is whether the element that it left is gone.
UserCross(s, pointer, prefix, from, to, isAgain, line) ==
  LET Quiet(related) == [UserPlain EXCEPT !.button = IF prefix = N("mouse") THEN 0 ELSE -1, !.related = related, !.bubbles = FALSE, !.cancelable = FALSE]
      Loud(related) == [Quiet(related) EXCEPT !.bubbles = TRUE, !.cancelable = TRUE]
      old == UserHeads(s, from)
      new == UserHeads(s, to)
      gone == SelectSeq(old, LAMBDA one : one \notin Range(new))
      come == Reverse(SelectSeq(new, LAMBDA one : one \notin Range(old) \/ (isAgain /\ one = to)))
      deep == UserDeep(s, to)
      Out(acc, head) ==
        LET told == IF isAgain /\ head = from THEN acc ELSE UserSend(acc, pointer, head, prefix \o N("out"), Loud(to)).s
        IN WebFold(LAMBDA t, one : UserSend(t, pointer, one, prefix \o N("leave"), Quiet(to)).s, told, SelectSeq(UserLine(s, head), LAMBDA one : one \notin Range(deep)))
      Over(acc, head) ==
        WebFold(LAMBDA t, one : UserSend(t, pointer, one, prefix \o N("enter"), Quiet(from)).s, UserSend(acc, pointer, head, prefix \o N("over"), Loud(from)).s,
                Reverse(SelectSeq(UserLine(s, head), LAMBDA one : one \notin Range(line))))
  IN IF from = to /\ ~isAgain THEN s ELSE WebFold(Over, WebFold(Out, s, gone), come)

\* Brings a pointer from what it was over to an element.
UserPointerTo(s, i, target) ==
  LET pointer == UserOf(s).pointers[i]
      hovered == IF pointer.isPrimary /\ pointer.kind # N("touch") THEN SetUser(s, [over |-> target]) ELSE s
      placed == SetPointer(hovered, i, [target |-> target, isAgain |-> FALSE, line |-> UserDeep(s, target)])
  IN IF pointer.target = target /\ ~pointer.isAgain THEN s ELSE UserCross(placed, pointer, N("pointer"), pointer.target, target, pointer.isAgain, pointer.line)
\* Processes a pointer's pending capture (Pointer Events §4.1.3.2 and §9). An element that gets it is entered first.
UserCaptured(s, i) ==
  LET was == UserOf(s).pointers[i]
      how == [UserPlain EXCEPT !.cancelable = FALSE]
      lost == IF was.capture = Null \/ was.capture = was.pending THEN s ELSE UserSend(SetPointer(s, i, [capture |-> Null]), was, was.capture, N("lostpointercapture"), how).s
      now == UserOf(lost).pointers[i]
      entered == UserPointerTo(lost, i, now.pending)
      held == UserOf(entered).pointers[i]
  IN IF now.pending = Null \/ now.pending = now.capture \/ now.pending # was.pending THEN lost ELSE IF held.pending # now.pending THEN entered
     ELSE UserSend(SetPointer(entered, i, [capture |-> held.pending]), held, held.pending, N("gotpointercapture"), how).s
PointerAt(s, id) == LET pointers == UserOf(s).pointers IN IF \E i \in DOMAIN pointers : pointers[i].isThere /\ IntV(pointers[i].id) = id THEN CHOOSE i \in DOMAIN pointers : pointers[i].isThere /\ IntV(pointers[i].id) = id ELSE 0
Element_hasPointerCapture(s, this, a) == LET i == PointerAt(s, a[1]) IN Ok(s, Bool(i # 0 /\ (IF i = 0 THEN FALSE ELSE UserOf(s).pointers[i].pending = this)))
Element_setPointerCapture(s, this, a) ==
  LET i == PointerAt(s, a[1])
      pointer == UserOf(s).pointers[i]
      lock == WebState(s).pointerLock
      isLocked == IF lock = Absent THEN FALSE ELSE O(s, lock.node).slots.doc = O(s, this).slots.doc
      isIdle == pointer.buttons = {} \/ pointer.doc # O(s, this).slots.doc
  IN CASE i = 0 -> WebThrow(s, "NotFoundError") [] ~WebIsConnected(s, this) \/ isLocked -> WebThrow(s, "InvalidStateError")
       [] OTHER -> Ok(IF isIdle THEN s ELSE SetPointer(s, i, [pending |-> this]), Undefined)
Element_releasePointerCapture(s, this, a) ==
  LET i == PointerAt(s, a[1]) IN
  IF i = 0 THEN WebThrow(s, "NotFoundError") ELSE Ok(IF UserOf(s).pointers[i].pending = this THEN SetPointer(s, i, [pending |-> Null]) ELSE s, Undefined)
Navigator_get_maxTouchPoints(s, this) == Ok(s, IntV(0))
\* The browser gives each move of a pointer an event of its own, which is all that its list then has.
PointerEvent_getCoalescedEvents(s, this, a) ==
  LET slots == O(s, this).slots
      kept == WebSlotOr(s, this, "coalesced", Absent)
      isMove == slots.isTrusted /\ slots.type \in {N("pointermove"), N("pointerrawupdate")}
      made == WebCreateEvent(s, "PointerEvent", slots.type, [slots.init EXCEPT !.bubbles = False, !.cancelable = False])
      one == SetSlots(made.s, made.v, [target |-> slots.target, coalesced |-> <<>>])
  IN IF kept # Absent THEN CreateArrayFromList(s, kept) ELSE IF ~isMove THEN WebEventList(s, this, "coalescedEvents") ELSE CreateArrayFromList(SetSlots(one, this, [coalesced |-> <<made.v>>]), <<made.v>>)
PointerEvent_getPredictedEvents(s, this, a) == WebEventList(s, this, "predictedEvents")
WebEventList(s, this, name) == LET init == O(s, this).slots.init IN CreateArrayFromList(s, IF name \in DOMAIN init THEN init[name] ELSE <<>>)
\* What pointers were over and captured by moves up from nodes that leave the tree.
UserLeft(s, node) ==
  LET user == UserOf(s)
      up == O(s, node).slots.parent
      above == IF up = Null THEN Null ELSE IF WebIsShadowRoot(s, up) THEN O(s, up).slots.host ELSE up
      Holds(one) == IF one = Null THEN FALSE ELSE WebIsIncludingAncestor(s, node, one)
      Kept(line) == SelectSeq(line, LAMBDA one : ~Holds(one))
      Stays(line) == IF Kept(line) = <<>> THEN above ELSE Kept(line)[1]
      Moved(pointer) ==
        [pointer EXCEPT !.line = Kept(@), !.target = IF Holds(@) THEN Stays(pointer.line) ELSE @, !.isAgain = @ \/ Holds(pointer.target), !.capture = IF Holds(@) THEN pointer.doc ELSE @, !.pending = IF Holds(@) THEN Null ELSE @]
      lock == WebState(s).pointerLock
      ended == IF user.wheeled = Absent THEN s ELSE IF Holds(user.wheeled.node) THEN SetUser(s, [wheeled |-> Absent]) ELSE s
      freed == IF lock = Absent THEN ended ELSE IF Holds(lock.node) THEN LockLeave(ended) ELSE ended
  IN IF user.pointers = <<>> THEN freed
     ELSE SetUser(freed, [pointers |-> [i \in DOMAIN user.pointers |-> Moved(user.pointers[i])] \o <<>>, over |-> IF Holds(user.over) THEN Stays(user.mouseLine) ELSE user.over, mouse |-> IF Holds(user.mouse) THEN Stays(user.mouseLine) ELSE user.mouse, isMouseAgain |-> user.isMouseAgain \/ Holds(user.mouse), mouseLine |-> Kept(user.mouseLine), active |-> IF Holds(user.active) THEN above ELSE user.active])

\* The pointer of a source of the user's, which is there from its first use. A contact of a finger is a pointer of its own.
UserPointer(s, act, top) ==
  LET pointers == UserOf(s).pointers
      found == {i \in DOMAIN pointers : pointers[i].source = act.source}
      isMouse == act.pointer = N("mouse")
      isFirst == \A i \in DOMAIN pointers : pointers[i].kind # act.pointer \/ ~pointers[i].isThere
      made == [source |-> act.source, kind |-> act.pointer, id |-> IF isMouse THEN 1 ELSE UserOf(s).nextPointer, top |-> top, x |-> PosZero, y |-> PosZero, buttons |-> {}, target |-> Null, capture |-> Null,
               pending |-> Null, isPrimary |-> isMouse \/ isFirst, isMuted |-> FALSE, isTapless |-> FALSE, finger |-> Null, hosts |-> <<>>, home |-> 0, pans |-> {}, press |-> 0, start |-> <<PosZero, PosZero>>, pan |-> Absent, movement |-> <<PosZero, PosZero>>, raw |-> <<PosZero, PosZero>>, isAgain |-> FALSE, line |-> <<>>, aim |-> Null, isThere |-> act.pointer # N("touch"), doc |-> Null, shape |-> act.shape]
      i == CHOOSE i \in found : TRUE
  IN IF found # {} THEN [s |-> IF pointers[i].top = top \/ pointers[i].buttons # {} \/ act.kind # N("move") THEN s ELSE SetPointer(s, i, [top |-> top]), i |-> i]
     ELSE [s |-> SetUser(s, [pointers |-> Append(pointers, made), nextPointer |-> UserOf(s).nextPointer + (IF isMouse THEN 0 ELSE 1)]), i |-> Len(pointers) + 1]
UserShape(pointer, act) ==
  LET isDown == pointer.buttons # {} IN [act.shape EXCEPT !.pressure = IF ~isDown THEN IntV(0) ELSE IF @ = Absent THEN Num(StrToNum(N("0.5"))) ELSE @]
\* Brings a pointer to what it is over now, or to what captured it, which is its target then.
UserArrive(s, i, act) ==
  LET before == UserOf(s).pointers[i]
      lock == WebState(s).pointerLock
      isLocked == lock # Absent /\ before.kind = N("mouse")
      first == UserCaptured(SetPointer(s, i, [shape |-> UserShape(before, act)]), i)
      isLost == LET one == UserOf(first).pointers[i] IN one.capture # Null /\ one.pending = Null /\ WebIs(first, one.capture, "Document")
      ready == IF isLost THEN UserCaptured(first, i) ELSE first
      held == UserOf(ready).pointers[i].capture
      hit == IF isLocked THEN [s |-> ready, node |-> lock.node] ELSE IF held # Null THEN [s |-> ready, node |-> held] ELSE UserFind(ready, UserOf(ready).pointers[i])
      noted == SetPointer(hit.s, i, [aim |-> hit.node, doc |-> IF hit.node = Null THEN Null ELSE O(hit.s, hit.node).slots.doc])
  IN IF isLocked THEN SetPointer(noted, i, [target |-> hit.node, isAgain |-> FALSE, line |-> UserDeep(noted, hit.node)]) ELSE UserPointerTo(noted, i, hit.node)
\* What an event of a pointer is at: what the pointer arrived at, unless those who heard of that have removed it.
UserAim(s, i) == LET pointer == UserOf(s).pointers[i] IN IF pointer.aim = Null THEN pointer.target ELSE IF WebIsConnected(s, pointer.aim) THEN pointer.aim ELSE pointer.target
\* Whether a node or what holds it listens for a type.
UserHears(s, node, type) ==
  LET doc == IF WebIs(s, node, "Document") THEN WebWindowAt(s, WebPageOf(s, node)) ELSE Null
      up == IF doc # Null THEN doc ELSE IF WebIsShadowRoot(s, node) THEN O(s, node).slots.host ELSE O(s, node).slots.parent
  IN (\E heard \in Range(WebListeners(s, node)) : heard.type = type) \/ (IF doc # Null THEN \E heard \in Range(WebListeners(s, doc)) : heard.type = type ELSE up # Null /\ UserHears(s, up, type))
\* Tells of a pointer's raw change, which only secure pages hear of (Pointer Events §4.2.5), if they listen for it.
UserRaws(s, i, act, button) ==
  LET pointer == UserOf(s).pointers[i]
      target == UserAim(s, i)
      page == IF target = Null THEN 0 ELSE WebPageOfNode(s, target)
      isRaw == IF page = 0 THEN FALSE ELSE WebIsSecure(EnterRealm(s, page))
  IN IF isRaw /\ UserHears(s, target, N("pointerrawupdate")) THEN UserArrive(UserSend(s, pointer, target, N("pointerrawupdate"), [UserPlain EXCEPT !.button = button, !.cancelable = FALSE]).s, i, act) ELSE s
\* Brings the mouse that a pointer stands for to the pointer's target.
UserMouseArrive(s, i) ==
  LET pointer == UserOf(s).pointers[i] IN
  IF ~pointer.isPrimary \/ pointer.kind = N("touch") THEN s ELSE IF WebState(s).pointerLock # Absent /\ pointer.kind = N("mouse") THEN SetUser(s, [over |-> pointer.target, mouse |-> pointer.target, isMouseAgain |-> FALSE, mouseLine |-> pointer.line]) ELSE UserMouseTo(s, pointer, pointer.target)
\* Tells what a still pointer is over once a frame has changed what is under it (Pointer Events §5.3).
UserSettled(s) ==
  LET pointers == UserOf(s).pointers
      Settled(acc, i) ==
        LET one == UserOf(acc).pointers[i]
            hit == UserFind(acc, one)
        IN IF ~one.isThere \/ one.capture # Null \/ one.pending # Null \/ one.kind = N("touch") \/ WebState(acc).pointerLock # Absent \/ WebPageAt(acc, one.top).isClosed THEN acc
           ELSE IF hit.node = one.target /\ ~one.isAgain THEN hit.s ELSE UserMouseArrive(UserPointerTo(hit.s, i, hit.node), i)
  IN WebFold(Settled, s, [i \in DOMAIN pointers |-> i] \o <<>>)
UserMouseTo(s, pointer, target) ==
  LET user == UserOf(s) IN IF user.mouse = target /\ ~user.isMouseAgain THEN s ELSE UserCross(SetUser(s, [over |-> target, mouse |-> target, isMouseAgain |-> FALSE, mouseLine |-> UserDeep(s, target)]), pointer, N("mouse"), user.mouse, target, user.isMouseAgain, user.mouseLine)

\* What the mouse events that follow a pointer's event are at, as those who listened to it may have changed what is under the mouse.
UserMouseAgain(s, i) ==
  LET pointer == UserOf(s).pointers[i]
      hit == UserFind(s, pointer)
  IN IF ~pointer.isPrimary \/ pointer.isMuted \/ pointer.kind = N("touch") \/ pointer.capture # Null \/ WebState(s).pointerLock # Absent THEN s ELSE UserMouseTo(hit.s, pointer, hit.node)
\* The last press, with the presses of the same button at the same place shortly before it. It counts toward no more once the pointer has left the place.
UserPressLeft(last, x, y) == IF last = Absent THEN Absent ELSE IF last.at = <<x, y>> THEN last ELSE [last EXCEPT !.at = <<>>]
UserPressCount(last, button, x, y, time) == IF last = Absent THEN 1 ELSE IF last.button = button /\ last.at = <<x, y>> /\ time - last.time < 500 THEN last.count + 1 ELSE 1
UserMove(s, i, act) ==
  LET was == UserOf(s).pointers[i]
      isLocked == WebState(s).pointerLock # Absent /\ was.kind = N("mouse")
      moving == [raw |-> <<act.x, act.y>>, movement |-> <<NumSub(act.x, was.raw[1]), NumSub(act.y, was.raw[2])>>] @@ (IF isLocked THEN <<>> ELSE [x |-> act.x, y |-> act.y])
      how == [UserPlain EXCEPT !.button = -1]
      placed == SetPointer(s, i, moving)
      now == UserOf(placed).pointers[i]
      came == UserArrive(SetUser(placed, [clicked |-> UserPressLeft(UserOf(s).clicked, now.x, now.y)]), i, act)
      ready == UserMouseArrive(UserRaws(came, i, act, -1), i)
      pointer == UserOf(ready).pointers[i]
      sent == UserSend(ready, pointer, UserAim(ready, i), N("pointermove"), how).s
      told == IF UserOf(ready).isMouseAgain THEN sent ELSE UserMouseAgain(sent, i)
      isMouse == pointer.isPrimary /\ ~pointer.isMuted /\ pointer.kind # N("touch")
      touched == IF pointer.kind = N("touch") THEN UserTouches(told, i, N("touchmove")) ELSE Ok(told, True)
      moved == IF isMouse THEN CaptureMouse(UserSend(told, pointer, UserOf(told).mouse, N("mousemove"), UserPlain).s, pointer.x, pointer.y) ELSE touched.s
  IN IF was.pan = "pan" THEN UserPans(SetPointer(s, i, moving), i) ELSE IF was.kind = N("touch") /\ ~was.isThere THEN SetPointer(s, i, moving)
     ELSE IF pointer.kind = N("touch") THEN UserMayPan(moved, i, Val(touched) = False) ELSE DragMay(IF UserOf(moved).slider # Absent THEN SliderMove(moved, pointer) ELSE IF UserOf(moved).isSelecting THEN UserCaret(moved, pointer, TRUE) ELSE moved, i)
\* Whether the press that opens a context menu puts the caret there first: in text that the user can edit, unless some of it is selected.
UserMayPoint(s, target) ==
  LET range == WebPageAt(s, WebPageOfNode(s, target)).selected
  IN IF EditIsText(s, target) THEN EditRange(s, target).start = EditRange(s, target).end
     ELSE CaretHost(s, target) # Null /\ (IF range = Null THEN TRUE ELSE O(s, range).slots.start = O(s, range).slots.end)
\* The mouse's button that goes down on a target, with what it does unless a listener cancels it.
UserMouseDown(s, pointer, target, button) ==
  LET user == UserOf(s)
      count == UserPressCount(user.clicked, button, pointer.x, pointer.y, WebState(s).time)
      s1 == SetUser(s, [downs |-> Append(SelectSeq(user.downs, LAMBDA one : one.button # button), [button |-> button, target |-> target]), active |-> IF user.active = Null THEN target ELSE user.active,
                        clicked |-> [button |-> button, at |-> <<pointer.x, pointer.y>>, time |-> WebState(s).time, count |-> count]])
      told == UserSend(s1, pointer, target, N("mousedown"), [UserPlain EXCEPT !.button = button, !.detail = count])
      focused == UserFocusAt(told.s, target)
      link == WebClosestHtml(told.s, target, N("a"))
      isExtending == UserModifiers(s).shiftKey = True /\ (IF link = Null THEN TRUE ELSE ~WebHasAttr(told.s, link, N("href")))
      caret == IF button = 0 THEN UserCaret(RowPressed(focused, target), pointer, isExtending)
               ELSE IF button = 1 \/ (button = 2 /\ UserMayPoint(focused, target)) THEN SetUser(UserCaret(focused, pointer, isExtending), [isSelecting |-> FALSE]) ELSE focused
      placed == IF button = 0 /\ count > 1 /\ ~isExtending THEN UserPicked(caret, pointer, count = 2) ELSE caret
      dragged == IF button = 0 THEN DragSource(told.s, target) ELSE Null
      s2 == IF Val(told) = False THEN told.s ELSE IF dragged = Null THEN IF button = 0 THEN SliderBegin(placed, pointer, target) ELSE placed ELSE SetUser(placed, [dragged |-> dragged, isSelecting |-> FALSE])
  IN IF target = Null \/ pointer.isMuted THEN SetUser(s, [downs |-> Append(SelectSeq(user.downs, LAMBDA one : one.button # button), [button |-> button, target |-> target]), clicked |-> [button |-> button, at |-> <<pointer.x, pointer.y>>, time |-> WebState(s).time, count |-> count]]) ELSE s2
UserFocusAt(s, target) ==
  LET line == SelectSeq(UserLine(s, target), LAMBDA one : (IF WebIsHtml(s, one, {N("dialog")}) THEN WebHasAttr(s, one, N("tabindex")) ELSE TRUE) /\ (WebFocusArea(s, one) # Null \/ (WebDelegates(s, one) /\ WebFocusedOf(s, one) # Null)))
      found == IF line = <<>> THEN Null ELSE WebFocusArea(s, line[1])
      id == WebPageOfNode(s, target)
      noted == SetWebPageAt(SetWebState(s, [isPointed |-> found # Null]), id, [startAt |-> target])
  IN IF target = Null \/ id = 0 THEN s ELSE IF line # <<>> /\ found = Null THEN noted
     ELSE WebInPage(noted, id, LAMBDA t : [s |-> WebMoveFocus(IF found = WebPage(t).focused THEN t ELSE SetWebState(t, [focusWay |-> "plain"]), found)]).s
UserPress(s, i, act) ==
  LET button == act.button
      was == UserOf(s).pointers[i]
      isFirst == was.buttons = {}
      isTouch == was.kind = N("touch")
      isAlone == \A k \in DOMAIN UserOf(s).pointers : k = i \/ UserOf(s).pointers[k].kind # was.kind \/ ~UserOf(s).pointers[k].isThere
      begun == SetPointer(s, i, [home |-> IF isFirst THEN 0 ELSE was.home, buttons |-> was.buttons \cup {button}, press |-> was.press + 1, start |-> <<was.x, was.y>>] @@ (IF isTouch THEN [isThere |-> TRUE, isPrimary |-> isAlone, pan |-> Absent] ELSE <<>>))
      came == UserArrive(begun, i, act)
      at == UserMouseArrive(IF isFirst THEN came ELSE UserRaws(came, i, act, button), i)
      target == UserAim(at, i)
      id == IF target = Null THEN 0 ELSE WebPageOfNode(at, target)
      pressed == IF was.isPrimary /\ ~isTouch THEN SetUser(at, [active |-> target]) ELSE at
      acted == IF id = 0 \/ was.kind # N("mouse") THEN pressed ELSE UserActivated(pressed, id)
      held == SetPointer(acted, i, [home |-> IF isFirst THEN id ELSE was.home, pending |-> IF isTouch THEN target ELSE UserOf(acted).pointers[i].pending, pans |-> IF isTouch THEN UserPanWords(at, target) ELSE {}])
      dismissed == IF id = 0 \/ ~isFirst THEN held ELSE DismissByUser(held, target, UserIsInside(held, target, UserOf(held).pointers[i]), TRUE)
      pointer == UserOf(dismissed).pointers[i]
      told == UserSend(dismissed, pointer, target, IF isFirst THEN N("pointerdown") ELSE N("pointermove"), [UserPlain EXCEPT !.button = button])
      touched == IF isTouch THEN UserTouches(SetPointer(told.s, i, [finger |-> target, hosts |-> UserHosts(told.s, target)]), i, N("touchstart")) ELSE told
      s1 == SetPointer(touched.s, i, [isMuted |-> IF isFirst THEN Val(told) = False ELSE was.isMuted, isTapless |-> isTouch /\ Val(touched) = False])
      ready == UserMouseAgain(s1, i)
      s2 == IF pointer.isPrimary /\ ~isTouch THEN UserMouseDown(ready, UserOf(ready).pointers[i], UserOf(ready).mouse, button) ELSE s1
      waiting == IF id = 0 THEN s1 ELSE WebInPage(s1, id, LAMBDA t : WebAddTimer(t, NumFromInt(UserHoldTime), [kind |-> "hold", pointer |-> i, press |-> was.press + 1])).s
  IN IF button \in was.buttons THEN s ELSE IF WebState(s).front # was.top THEN UserPress(FocusFront(s, was.top), i, act) ELSE IF isTouch THEN waiting ELSE s2
\* The host opens a menu as the button goes up, and shows none.
UserMenu(s, pointer, target) == UserSend(s, pointer, target, N("contextmenu"), [UserPlain EXCEPT !.button = 2]).s
UserIsInside(s, target, pointer) ==
  LET got == ViewOf(s, target)
      at == UserPlace(s, WebPageOfNode(s, target), pointer.x, pointer.y)
      box == ViewAround(got, got.own[1])
  IN IF got.own = <<>> THEN FALSE ELSE ~NumLess(at.x, box[1]) /\ ~NumLess(at.y, box[2]) /\ ~NumLess(box[3], at.x) /\ ~NumLess(box[4], at.y)
UserRelease(s, i, act) ==
  LET button == act.button
      was == UserOf(s).pointers[i]
      isTouch == was.kind = N("touch")
      isLast == was.buttons \ {button} = {}
      came == UserArrive(SetPointer(s, i, [buttons |-> was.buttons \ {button}]), i, act)
      at == UserMouseArrive(IF isLast THEN came ELSE UserRaws(came, i, act, button), i)
      target == UserAim(at, i)
      id == IF target = Null THEN 0 ELSE WebPageOfNode(at, target)
      risen == IF isLast /\ was.isPrimary THEN SetUser(at, [active |-> Null]) ELSE at
      acted == IF id = 0 \/ was.kind = N("mouse") THEN risen ELSE UserActivated(risen, id)
      dismissed == IF id = 0 \/ ~isLast THEN acted ELSE DismissByUser(acted, target, UserIsInside(acted, target, UserOf(acted).pointers[i]), FALSE)
      pointer == UserOf(dismissed).pointers[i]
      told == UserMouseAgain(UserSend(dismissed, pointer, target, IF isLast THEN N("pointerup") ELSE N("pointermove"), [UserPlain EXCEPT !.button = button]).s, i)
      count == IF UserOf(told).clicked = Absent THEN 1 ELSE UserOf(told).clicked.count
      below == UserOf(told).mouse
      up == IF isTouch \/ pointer.isMuted \/ ~pointer.isPrimary THEN told ELSE UserSend(told, pointer, below, N("mouseup"), [UserPlain EXCEPT !.button = button, !.detail = count]).s
      freed == SetUser(SetPointer(IF button = 0 THEN SliderEnd(RowReleased(up)) ELSE up, i, [isMuted |-> IF isLast THEN FALSE ELSE pointer.isMuted]), [isSelecting |-> FALSE, dragged |-> Null])
      wasCaptured == pointer.capture # Null
      loosed == IF ~isLast THEN freed ELSE UserCaptured(SetPointer(freed, i, [pending |-> Null]), i)
      ended == UserTouches(UserGone(loosed, i), i, N("touchend"))
      next == UserAnew(ended.s, i)
      clicked == UserClicked(loosed, UserOf(loosed).pointers[i], IF wasCaptured THEN target ELSE Null, IF pointer.isMuted \/ ~pointer.isPrimary THEN target ELSE below, button)
      menu == IF button = 2 THEN UserMenu(clicked, UserOf(clicked).pointers[i], IF wasCaptured THEN target ELSE below) ELSE clicked
      free == IF isLast THEN SetPointer(menu, i, [home |-> 0]) ELSE menu
  IN CASE button \notin was.buttons -> s
       [] was.pan = "pan" -> UserPanned(UserAnew(UserTouches(SetPointer(s, i, [buttons |-> {}]), i, N("touchend")).s, i))
       [] isTouch -> IF pointer.isTapless \/ was.pan # Absent \/ Val(ended) = False THEN next ELSE UserTapped(next, pointer, target)
       [] OTHER -> IF wasCaptured /\ isLast THEN UserMouseArrive(UserArrive(free, i, act), i) ELSE free
UserGone(s, i) ==
  LET pointer == UserOf(s).pointers[i] IN SetPointer(UserPointerTo(s, i, Null), i, [isThere |-> FALSE])
\* A finger's next contact is another pointer.
UserAnew(s, i) == LET next == UserOf(s).nextPointer IN SetPointer(SetUser(s, [nextPointer |-> next + 1]), i, [id |-> next, pan |-> Absent])

\* Ends the events of a pointer that the browser itself takes over (Pointer Events §4.1.3.3).
UserCancel(s, i) ==
  LET at == UserArrive(s, i, UserOf(s).pointers[i])
      pointer == UserOf(at).pointers[i]
      told == UserSend(at, pointer, pointer.target, N("pointercancel"), [UserPlain EXCEPT !.cancelable = FALSE]).s
  IN UserGone(UserCaptured(SetPointer(told, i, [pending |-> Null]), i), i)
\* Touch panning (Pointer Events §8). A finger pans once it has moved this far, unless the page has cancelled its touches or the touch-action
\* of what it's on, up to the box that scrolls along an axis, forbids it. It then scrolls along the axes that these allow.
UserPanSlop == 15
UserHoldTime == 500
UserPanWords(s, node) ==
  LET got == ViewOf(s, node)
      isElement == WebIs(s, node, "Element")
      target == LayoutTarget(node)
      word == IF ~isElement THEN N("auto") ELSE IF ~CssHasStyle(s, target) THEN N("auto") ELSE CssComputed(got.s, got.cx, target, N("touch-action"))
      isSpan == IF ~isElement \/ got.own = <<>> THEN FALSE ELSE got.own[1].k = "inline"
      sides == {N("pan-left"), N("pan-right"), N("pan-up"), N("pan-down")}
      words == Range(WebSplit(word, 1, 1, <<>>))
      Whole(axis, one, other) == IF axis \in words THEN {one, other} ELSE {}
      own == IF isSpan \/ word \in {N("auto"), N("manipulation")} THEN sides \cup {N("pinch-zoom")}
             ELSE (words \cap (sides \cup {N("pinch-zoom")})) \cup Whole(N("pan-x"), N("pan-left"), N("pan-right")) \cup Whole(N("pan-y"), N("pan-up"), N("pan-down"))
      isEnd == IF ~isElement \/ got.own = <<>> THEN FALSE ELSE ViewIsScroller(got, node)
      Ends(axis) == IF isEnd THEN got.own[1].range[axis] # got.own[1].range[axis + 2] ELSE FALSE
      above == UserPanWords(got.s, WebFlatParent(s, node))
      Lasts(side) == IF side = N("pinch-zoom") THEN side \in above ELSE Ends(IF side \in {N("pan-left"), N("pan-right")} THEN 1 ELSE 2) \/ side \in above
  IN IF node = Null THEN {N("pinch-zoom"), N("pan-left"), N("pan-right"), N("pan-up"), N("pan-down")} ELSE {side \in own : Lasts(side)}
UserMayPan(s, i, isKept) ==
  LET pointers == UserOf(s).pointers
      pointer == pointers[i]
      down == SelectSeq([k \in DOMAIN pointers |-> k] \o <<>>, LAMBDA k : pointers[k].kind = N("touch") /\ pointers[k].isThere)
      dx == NumSub(pointer.x, pointer.start[1])
      dy == NumSub(pointer.y, pointer.start[2])
      slop == NumFromInt(UserPanSlop)
      isWide == ~NumLess(NumAbs(dx), NumAbs(dy))
      side == IF isWide THEN IF NumLess(dx, PosZero) THEN N("pan-right") ELSE N("pan-left") ELSE IF NumLess(dy, PosZero) THEN N("pan-down") ELSE N("pan-up")
      isPan == Len(down) = 1 /\ side \in pointer.pans
      isZoom == Len(down) > 1 /\ \A k \in Range(down) : N("pinch-zoom") \in pointers[k].pans
      Take(acc, k) == SetPointer(UserCancel(acc, k), k, [pan |-> "pan"])
      \* The pan starts where the finger leaves the slop on its way. It stays on the axis that the finger mostly went along, if there's one.
      far == IF isWide THEN NumAbs(dx) ELSE NumAbs(dy)
      along == IF isWide THEN {N("pan-left"), N("pan-right")} ELSE {N("pan-up"), N("pan-down")}
      isStraight == ~NumLess(far, NumMul(NumFromInt(2), IF isWide THEN NumAbs(dy) ELSE NumAbs(dx)))
      Past(delta) == NumSub(delta, NumDiv(NumMul(delta, slop), far))
      past == <<Past(dx), Past(dy)>>
  IN IF ~pointer.isThere \/ pointer.pan # Absent \/ (NumLess(NumAbs(dx), slop) /\ NumLess(NumAbs(dy), slop)) THEN s
     ELSE IF isKept \/ pointer.isTapless \/ ~(isPan \/ isZoom) THEN SetPointer(s, i, [pan |-> "kept"])
     ELSE IF isZoom THEN WebFold(Take, s, down) ELSE UserPansBy(SetPointer(Take(s, i), i, [movement |-> past, pans |-> IF isStraight THEN pointer.pans \cap along ELSE pointer.pans]), i)
UserPans(s, i) == UserPansBy(IF UserOf(s).pointers[i].finger = Null THEN s ELSE UserTouches(s, i, N("touchmove")).s, i)
UserPansBy(s, i) ==
  LET pointer == UserOf(s).pointers[i]
      Along(delta, one, other) == IF one \in pointer.pans \/ other \in pointer.pans THEN LayoutUnits(NumNeg(delta)) ELSE 0
  IN IF pointer.finger = Null THEN s ELSE UserScrollBy(s, pointer.finger, Along(pointer.movement[1], N("pan-left"), N("pan-right")), Along(pointer.movement[2], N("pan-up"), N("pan-down")), N("pan"))
\* A finger that has stayed for a while opens a menu.
UserHeld(s, task) ==
  LET pointer == UserOf(s).pointers[task.pointer]
      menu == UserMenu(s, pointer, pointer.target)
  IN IF ~pointer.isThere \/ pointer.press # task.press \/ pointer.pan # Absent \/ ~pointer.isPrimary THEN s ELSE SetPointer(UserCancel(menu, task.pointer), task.pointer, [pan |-> "pan"])
\* The mouse events and the click that a finger's tap makes.
UserTapped(s, pointer, target) ==
  LET Now(state) == UserOf(state).mouse
      At(state) == LET hit == UserFind(state, pointer) IN UserMouseTo(hit.s, pointer, hit.node)
      over == At(s)
      moved == At(UserSend(over, pointer, Now(over), N("mousemove"), UserPlain).s)
      down == UserMouseDown(moved, [pointer EXCEPT !.buttons = {0}], Now(moved), 0)
      above == At(down)
      up == SetUser(SliderEnd(RowReleased(UserSend(above, pointer, Now(above), N("mouseup"), [UserPlain EXCEPT !.detail = UserOf(above).clicked.count]).s)), [active |-> Null, isSelecting |-> FALSE])
  IN IF ~pointer.isPrimary \/ target = Null THEN s ELSE UserClicked(IF pointer.isMuted THEN UserMouseDown(s, pointer, target, 0) ELSE up, pointer, target, target, 0)
\* Whether a pointer is on what stands for the summary of a details element without one.
UserIsOnSummary(s, pointer, node) ==
  LET got == ViewOf(s, node)
      at == UserPlace(s, WebPageOfNode(s, node), pointer.x, pointer.y)
  IN IF node = Null THEN FALSE ELSE LayoutIsUnsummed(s, node) /\ \E frag \in Range(ViewHitFrags(got, at.x, at.y)) : frag.node = LayoutPseudo(node, N("::marker"))
UserClicked(s, pointer, taken, target, button) ==
  LET user == UserOf(s)
      down == SelectSeq(user.downs, LAMBDA one : one.button = button)
      from == IF down = <<>> THEN Null ELSE down[1].target
      shared == SelectSeq(UserLine(s, target), LAMBDA one : one \in Range(UserLine(s, from)))
      found == IF taken # Null THEN taken ELSE IF from = Null \/ target = Null \/ shared = <<>> THEN Null ELSE shared[1]
      count == IF user.clicked = Absent THEN 1 ELSE user.clicked.count
      s1 == SetUser(s, [downs |-> SelectSeq(user.downs, LAMBDA one : one.button # button)])
      isBarred == IF found = Null THEN TRUE ELSE WebIsHtml(s, found, WebCanDisable \ {N("optgroup"), N("option")}) /\ WebIsDisabled(s, found)
      how == [UserPlain EXCEPT !.button = button, !.detail = count]
      sent == UserSend(s1, pointer, found, IF button = 0 THEN N("click") ELSE N("auxclick"), how)
      s2 == IF button = 0 /\ Val(sent) = True /\ UserIsOnSummary(s, pointer, found) THEN WebToggleDetails(sent.s, found) ELSE sent.s
  IN IF down = <<>> \/ isBarred THEN s1 ELSE IF button = 0 /\ count % 2 = 0 THEN UserSend(s2, pointer, found, N("dblclick"), how).s ELSE s2

\* The place in a text control's text that is nearest to a point of the viewport.
EditPointAt(s, got, node, x, y) ==
  LET box == got.own[1]
      texts == ViewTyped(got, node)
      py == LayoutUnits(y)
      above == SelectSeq(texts, LAMBDA one : one.y + one.h <= py)
      last == above[Len(above)]
      \* A point on an empty line, which has no text.
      isEmpty == (\E i \in DOMAIN texts : texts[i].y > py) /\ ~\E i \in DOMAIN texts : texts[i].y <= py /\ py < texts[i].y + texts[i].h
      rows == (py - (IF above = <<>> THEN box.y + box.border[1] + box.padding[1] ELSE last.y + last.h)) \div LayoutFont(LayoutValues(got, node)).line
  IN IF texts = <<>> \/ py < box.y THEN 0
     ELSE IF isEmpty /\ WebIsHtml(s, node, {N("textarea")}) THEN LayoutMax(0, rows) + (IF above = <<>> THEN 0 ELSE last.to)
     ELSE LayoutMin(Len(EditTextOf(s, node)), ViewNearest(s, FieldTold(s, node), texts, x, y)[2])
\* The caret that a mouse puts at a point, or to which it extends the selection.
UserCaret(s, pointer, isExtending) ==
  LET hit == UserFind(s, pointer)
      node == hit.node
      doc == O(s, node).slots.doc
      got == ViewOf(hit.s, node)
      isBare == IF node = Null THEN TRUE ELSE got.own = <<>> \/ WebIsHtml(s, node, {N("button"), N("select"), N("option"), N("optgroup"), N("iframe")}) \/ (WebIsHtml(s, node, {N("input")}) /\ ~EditIsText(s, node))
      at == EditPointAt(s, got, node, hit.x, hit.y)
      InPage(t) ==
        LET place == Document_caretPositionFromPoint(t, doc, <<Num(hit.x), Num(hit.y), [shadowRoots |-> <<>>]>>)
            selection == WebSelection(place.s)
            slots == O(place.s, Val(place)).slots
            point == <<slots.offsetNode, slots.offset>>
        IN IF Val(place) = Null THEN place ELSE IF slots.offsetNode = Null THEN place
           ELSE IF isExtending /\ WebPage(t).selected # Null THEN Selection_extend(selection.s, Val(selection), point) ELSE Selection_collapse(selection.s, Val(selection), point)
      isUnselectable == UserIsUnselectable(got.s, got.cx, node)
  IN IF isBare THEN s ELSE IF EditIsText(s, node) THEN IF isExtending /\ UserOf(s).isSelecting THEN hit.s ELSE EditCaretTo(hit.s, node, at, isExtending)
     ELSE IF isUnselectable THEN hit.s ELSE SetUser(WebInPage(hit.s, hit.id, InPage).s, [isSelecting |-> TRUE])

\* Selects the word at the caret that the second press of a double click put, or the paragraph after more presses.
UserPicked(s, pointer, isWord) ==
  LET hit == UserFind(s, pointer)
      Span(units, at) == IF isWord THEN CaretSpan(units, at) ELSE CaretParagraph(units, at)
      InField == LET text == EditTextOf(hit.s, hit.node)
                     span == Span(text, LayoutMin(Len(text), EditRange(hit.s, hit.node).start))
                 IN EditSelect(hit.s, hit.node, span[1], span[2])
      InPage(t) ==
        LET selection == WebSelection(t)
            point == WebSelectionPoint(selection.s, Val(selection), FALSE)
            got == ViewOf(selection.s, point.node)
            lines == CaretLinesAround(got, point.node)
            caret == CaretOf(got.s, lines, point)
            items == lines[caret.line].items
            span == Span(CaretUnits(lines[caret.line]), caret.at)
        IN IF WebPage(t).selected = Null THEN Ok(t, Undefined) ELSE IF got.cx = Absent THEN Ok(t, Undefined) ELSE IF lines = <<>> THEN Ok(t, Undefined) ELSE IF span[1] = span[2] THEN Ok(t, Undefined)
           ELSE WebSelectPoints(got.s, Val(selection), items[span[1] + 1].from, items[span[2]].to, FALSE, FALSE)
  IN IF hit.node = Null THEN s ELSE IF EditIsText(hit.s, hit.node) THEN InField ELSE IF UserOf(s).isSelecting THEN WebInPage(hit.s, hit.id, InPage).s ELSE s
\* Whether user-select keeps a node from selection: its own none, or that of its parents while it's auto. What the user can edit ignores it (CSS UI 4 §6.1).
UserIsUnselectable(s, cx, node) ==
  LET target == LayoutTarget(node)
      word == IF WebIs(s, node, "Element") /\ CssHasStyle(s, target) THEN CssComputed(s, cx, target, N("user-select")) ELSE N("auto")
  IN IF node = Null THEN FALSE ELSE IF WebIsEditingHost(s, node) THEN FALSE ELSE word = N("none") \/ (word = N("auto") /\ UserIsUnselectable(s, cx, WebFlatParent(s, node)))
\* What a wheel turns over: that of the last one while its transaction goes on, which here is for 1.5 s at the same point or until the element
\* leaves its place or isn't rendered.
UserWheelLasts(last, top, x, y, time) == IF last = Absent THEN FALSE ELSE last.top = top /\ last.x = x /\ last.y = y /\ time <= last.until
UserWheelHit(s, top, x, y) ==
  LET last == UserOf(s).wheeled
      isLasting == UserWheelLasts(last, top, x, y, WebState(s).time) /\ WebIsRendered(s, last.node)
      at == UserPlace(s, WebPageOfNode(s, last.node), x, y)
      hit == IF isLasting THEN [s |-> at.s, id |-> WebPageOfNode(s, last.node), node |-> last.node, x |-> at.x, y |-> at.y] ELSE UserHit(s, top, x, y)
  IN IF hit.node = Null THEN hit ELSE [hit EXCEPT !.s = SetUser(@, [wheeled |-> [node |-> hit.node, top |-> top, x |-> x, y |-> y, until |-> WebState(s).time + 1500]])]
\* Wheels, whose event scrolls the nearest box that can still move.
UserWheel(s, id, act) ==
  LET at == UserRaise(s, id, act.x, act.y)
      top == WebTopPage(s, id)
      hit == UserWheelHit(at.s, top, at.x, at.y)
      lock == WebState(s).pointerLock
      target == IF lock = Absent THEN hit.node ELSE lock.node
      fields == [deltaX |-> act.deltaX, deltaY |-> act.deltaY, deltaMode |-> IntV(0), clientX |-> Num(MathFloor(hit.x)), clientY |-> Num(MathFloor(hit.y)), screenX |-> Num(MathFloor(at.x)), screenY |-> Num(MathFloor(at.y)),
                 view |-> WebWindowAt(s, hit.id), bubbles |-> True, cancelable |-> Bool(WebHears(s, target, N("wheel"))), composed |-> True] @@ UserModifiers(s)
      told == WebFireWith(hit.s, target, "WheelEvent", N("wheel"), fields)
      moves == <<LayoutUnits(act.deltaX.value), LayoutUnits(act.deltaY.value)>>
      inner == IF lock = Absent /\ UserHit(told.s, hit.id, hit.x, hit.y).node = hit.node /\ WebIsActive(told.s, WebPageAt(told.s, hit.id).document) THEN UserScrollInner(told.s, WebPageAt(told.s, hit.id).document, <<hit.x, hit.y>>, moves) ELSE Absent
  IN IF target = Null THEN hit.s ELSE IF Val(told) = False THEN told.s ELSE IF inner # Absent THEN inner ELSE UserScroll(told.s, target, moves[1], moves[2])
\* Scrolls the box of a pseudo-element at a point, whose element gets the events, or Absent where none there can move.
UserScrollInner(s, doc, at, moves) ==
  LET got == ViewOf(s, doc)
      frags == ViewHitFrags(got, at[1], at[2])
      nodes == SelectSeq(LayoutUps(got.s, frags[1].node), LAMBDA one : one.type = "pseudo" /\ LayoutElement(one) = LayoutElement(frags[1].node) /\ ViewHasBox(got, one))
      Next(node) ==
        LET own == ViewFrameOf(got, node)
            Moved(axis) == own.scroll[axis] + (IF own.v[IF axis = 1 THEN N("overflow-x") ELSE N("overflow-y")] \in {N("auto"), N("scroll")} THEN moves[axis] ELSE 0)
        IN LayoutWithin(<<Moved(1), Moved(2)>>, own.range)
      open == SelectSeq(nodes, LAMBDA one : Next(one) # ViewFrameOf(got, one).scroll)
      element == open[1].of
      set == SetSlots(got.s, element, [innerScrolls |-> (open[1].name :> Next(open[1])) @@ WebSlotOr(got.s, element, "innerScrolls", <<>>)])
  IN IF got.cx = Absent THEN Absent ELSE IF frags = <<>> THEN Absent ELSE IF open = <<>> THEN Absent
     ELSE ViewScrolled(ViewTell(set, doc, element, [isEnd |-> TRUE, isMoved |-> TRUE, isChanging |-> FALSE, isChanged |-> FALSE])).s
UserScroll(s, node, dx, dy) == UserScrollBy(s, node, dx, dy, N("instant"))
\* Ends a user's scroll of a target, which snaps from where it is.
UserLifted(s, doc, target) ==
  LET got == ViewOf(s, doc)
      isView == target = doc
      isLaid == got.cx # Absent /\ (isView \/ \E i \in DOMAIN got.frags : got.frags[i].node = target /\ got.frags[i].k = "box")
      now == IF isView THEN got.scroll ELSE ViewFrameOf(got, target).scroll
      c == SnapPort([marks |-> SnapMarks(got)] @@ got, IF isView THEN Null ELSE target)
      at == SnapAim(c, now, <<0, 0>>)
      noted == SnapNoted(got.s, got, c, at, <<<<>>, <<>>>>, at = now)
      told == [isEnd |-> at = now, isMoved |-> FALSE, isChanging |-> noted.isChanging, isChanged |-> noted.isChanged]
      shown == ViewTell(noted.s, doc, target, told)
      ended == IF ~isLaid THEN got.s ELSE IF at = now THEN shown ELSE ViewGlides(shown, doc, target, at, Absent).s
  IN SetUser(ended, [panned |-> SelectSeq(UserOf(ended).panned, LAMBDA one : one # <<doc, target>>)])
\* Ends the scrolls that a finger made, each <<doc, target>>.
UserPanned(s) ==
  LET End(acc, one) == WebInPage(acc, WebPageOf(acc, one[1]), LAMBDA t : [s |-> UserLifted(t, one[1], one[2])]).s
  IN SetUser(WebFold(End, s, SelectSeq(UserOf(s).panned, LAMBDA one : WebIsActive(s, one[1]))), [panned |-> <<>>])
\* A scroll by pages keeps an eighth of what a container shows and what its scroll padding covers, and dy is its direction.
UserScrollBy(s, node, dx, dy, how) ==
  LET got == ViewOf(s, node)
      isPaged == how = N("pages")
      isView == WebIs(s, node, "Document")
      target == IF got.cx = Absent \/ (~isView /\ ~WebIs(s, node, "Element")) THEN Absent ELSE ViewTargetOf(got, node)
      own == IF isView THEN got ELSE got.own[1]
      v == LayoutValues(got, node)
      Moves(axis) == isView \/ v[axis] \in {N("auto"), N("scroll")}
      port == ViewPort(got, IF target = got.doc THEN Null ELSE target)
      height == IF isView THEN got.view[2] ELSE own.h - own.border[1] - own.border[3]
      down == IF isPaged THEN dy * LayoutMax(port[4] - port[2] - height \div 8, 64) ELSE dy
      next == LayoutWithin(<<own.scroll[1] + (IF Moves(N("overflow-x")) THEN dx ELSE 0), own.scroll[2] + (IF Moves(N("overflow-y")) THEN down ELSE 0)>>, own.range)
      isStuck == IF target = Absent THEN TRUE ELSE IF ~isView /\ target = got.doc THEN TRUE ELSE next = own.scroll
      container == WebPageAt(s, WebPageOf(s, got.doc)).container
      above == IF isView THEN container ELSE WebFlatParent(s, node)
      isHeaded == how # N("jump")
      \* A wheel scrolls to where it asks for, and the container snaps from there.
      isWheel == how = N("instant") /\ WebState(got.s).hasSnaps
      moved == ViewMove(IF isHeaded THEN StandHeaded(got, target, next[1] - own.scroll[1], next[2] - own.scroll[2]) ELSE got.s, got, target, next[1], next[2], IF isWheel THEN N("pan") ELSE IF isPaged THEN N("keys") ELSE how, IF how = N("pan") \/ isWheel THEN "none" ELSE IF isPaged THEN "page" ELSE IF how = N("keys") THEN "way" ELSE "end", Null).s
      \* CSS Overscroll Behavior 1 §3: a scroll container that keeps an axis passes no scroll on.
      Keeps(delta, axis, behavior) == delta # 0 /\ v[axis] \in {N("auto"), N("scroll"), N("hidden")} /\ CssComputed(got.s, got.cx, LayoutTarget(node), behavior) # N("auto")
      isKept == IF target = Absent \/ isView THEN FALSE ELSE Keeps(dx, N("overflow-x"), N("overscroll-behavior-x")) \/ Keeps(dy, N("overflow-y"), N("overscroll-behavior-y"))
      held == SetUser(moved, [panned |-> WebUnique(Append(UserOf(moved).panned, <<got.doc, target>>), 1, <<>>)])
      isGliding == IF target = Absent \/ how \notin {N("keys"), N("pages")} THEN FALSE ELSE IF ~isView /\ target = got.doc THEN FALSE ELSE WebSlotOr(got.s, target, "glide", Absent) # Absent
  IN IF node = Null THEN s ELSE IF isStuck /\ isGliding THEN ViewTell(ViewHalt(got.s, target), got.doc, target, [isEnd |-> TRUE, isMoved |-> FALSE, isChanging |-> FALSE, isChanged |-> FALSE]) ELSE IF ~isStuck THEN IF isWheel THEN UserLifted(held, got.doc, target) ELSE IF how = N("pan") THEN held ELSE moved
     ELSE IF isKept THEN got.s ELSE UserScrollBy(got.s, above, dx, dy, how)
