\* Drag and drop (HTML §6.11.5). While the mouse drags, the user's drag is [source, store, allowed, target, over, operation]: the source node,
\* the items and the effect that dragstart left, the current target element, the immediate user selection, and the current drag operation.
\* The model takes an iteration each time that the user does something, and none in between.
DragSlop == 4
\* The element that a press on a target could drag, or Null.
DragSource(s, target) ==
  LET line == SelectSeq(UserLine(s, target), LAMBDA one : IF WebIs(s, one, "HTMLElement") THEN Val(HTMLElement_get_draggable(s, one)) = True ELSE FALSE) IN IF line = <<>> THEN Null ELSE line[1]
DragItems(s, source) ==
  LET doc == O(s, source).slots.doc
      name == IF WebIsHtml(s, source, {N("a")}) THEN N("href") ELSE N("src")
      given == IF WebIsHtml(s, source, {N("a"), N("img")}) THEN WebAttrOrAbsent(s, source, name) ELSE Absent
      parsed == WebEncodingParse(s, doc, given)
  IN IF given = Absent THEN <<>> ELSE IF ~parsed.ok THEN <<>> ELSE <<WebDragItem("string", N("text/uri-list"), WebWriteUrl(parsed.url))>>
\* The effect that dragenter and dragover begin with.
DragUsual(s, drag) ==
  CASE drag.allowed = N("none") -> N("none") [] drag.allowed \in {N("link"), N("linkMove")} -> N("link") [] drag.allowed = N("move") -> N("move")
    [] drag.allowed = N("uninitialized") /\ WebIsHtml(s, drag.source, {N("a")}) /\ WebAttrOrAbsent(s, drag.source, N("href")) # Absent -> N("link") [] OTHER -> N("copy")
DragAllows(allowed, effect) ==
  CASE effect = N("copy") -> allowed \in {N("uninitialized"), N("copy"), N("copyLink"), N("copyMove"), N("all")} [] effect = N("link") -> allowed \in {N("uninitialized"), N("link"), N("copyLink"), N("linkMove"), N("all")}
    [] effect = N("move") -> allowed \in {N("uninitialized"), N("move"), N("copyMove"), N("linkMove"), N("all")} [] OTHER -> FALSE
\* Fires an event of the drag, as [s, isKept, effect], where isKept is whether nobody canceled it.
DragFire(s, i, type, target, related) ==
  LET drag == UserOf(s).drag
      effect == CASE type \in {N("dragstart"), N("drag"), N("dragleave")} -> N("none") [] type \in {N("drop"), N("dragend")} -> drag.operation [] OTHER -> DragUsual(s, drag)
      mode == IF type = N("dragstart") THEN "write" ELSE IF type = N("drop") THEN "read" ELSE "protected"
      made == WebAlloc(EnterRealm(s, WebPageOfNode(s, target)), "DataTransfer", [dropEffect |-> Str(effect), effectAllowed |-> Str(drag.allowed), store |-> drag.store, mode |-> mode])
      sent == UserSend(EnterRealm(made.s, s.realmId), UserOf(s).pointers[i], target, type, [UserPlain EXCEPT !.related = related, !.cancelable = type \notin {N("dragleave"), N("dragend")}, !.data = made.v])
      after == O(sent.s, made.v).slots
      items == [k \in DOMAIN after.store |-> [after.store[k] EXCEPT !.object = Null]] \o <<>>
      freed == SetUser(SetSlots(sent.s, made.v, [mode |-> "none", types |-> Null]), [drag |-> [UserOf(sent.s).drag EXCEPT !.allowed = after.effectAllowed.value, !.store = items]])
  IN IF WebPageOfNode(s, target) = 0 THEN [s |-> s, isKept |-> TRUE, effect |-> effect] ELSE [s |-> freed, isKept |-> Val(sent) = True, effect |-> after.dropEffect.value]
\* Whether an element takes the drag's text without a listener that says so.
DragIsText(s, element) ==
  LET isTyped == EditIsText(s, element) \/ (WebIs(s, element, "HTMLElement") /\ WebIsMutable(s, element) /\ ~WebIsHtml(s, element, {N("input"), N("textarea"), N("select"), N("button")}))
  IN isTyped /\ \E item \in Range(UserOf(s).drag.store) : item.kind = "string" /\ item.type = N("text/plain")
\* Begins the drag of what a press may drag, once the mouse has moved far enough.
DragMay(s, i) ==
  LET user == UserOf(s)
      pointer == user.pointers[i]
      Far(axis, now) == ~NumLess(NumAbs(NumSub(now, pointer.start[axis])), NumFromInt(DragSlop))
      begun == SetUser(s, [dragged |-> Null, drag |-> [source |-> user.dragged, store |-> DragItems(s, user.dragged), allowed |-> N("uninitialized"), target |-> Null, over |-> Null, operation |-> N("none")]])
      started == DragFire(begun, i, N("dragstart"), user.dragged, Null)
      stopped == SetPointer(UserCancel(started.s, i), i, [isThere |-> TRUE])
  IN IF user.dragged = Null \/ pointer.kind # N("mouse") \/ ~(Far(1, pointer.x) \/ Far(2, pointer.y)) THEN s
     ELSE IF ~WebIsConnected(s, user.dragged) THEN SetUser(s, [dragged |-> Null])
     ELSE IF ~started.isKept THEN SetUser(started.s, [drag |-> Absent]) ELSE DragStep(stopped, i, FALSE, FALSE)
\* Brings the current target element to the immediate user selection.
DragEnter(s, i, over) ==
  LET was == UserOf(s).drag.target
      told == DragFire(s, i, N("dragenter"), over, was)
      doc == O(s, over).slots.doc
      body == WebBody(s, doc)
      above == IF body = Null THEN WebDocumentElement(s, doc) ELSE body
      next == IF over = Null THEN [s |-> s, target |-> Null] ELSE IF ~told.isKept \/ DragIsText(told.s, over) THEN [s |-> told.s, target |-> over] ELSE IF over = body THEN [s |-> told.s, target |-> was]
              ELSE [s |-> DragFire(told.s, i, N("dragenter"), above, was).s, target |-> above]
      moved == SetUser(next.s, [drag |-> [UserOf(next.s).drag EXCEPT !.target = next.target, !.over = over]])
  IN IF was # Null /\ next.target # was THEN DragFire(moved, i, N("dragleave"), was, next.target).s ELSE moved
\* An iteration, the last one where the user has ended the drag.
DragStep(s, i, isEnded, isRefused) ==
  LET Put(state, operation) == SetUser(state, [drag |-> [UserOf(state).drag EXCEPT !.operation = operation]])
      told == DragFire(s, i, N("drag"), UserOf(s).drag.source, Null)
      pointer == UserOf(told.s).pointers[i]
      hit == UserHit(told.s, pointer.top, pointer.x, pointer.y)
      drag == UserOf(told.s).drag
      entered == IF hit.node = drag.over \/ hit.node = drag.target THEN SetUser(hit.s, [drag |-> [drag EXCEPT !.over = hit.node]]) ELSE DragEnter(hit.s, i, hit.node)
      target == UserOf(entered).drag.target
      over == DragFire(entered, i, N("dragover"), target, Null)
      allowed == UserOf(over.s).drag.allowed
      next == Put(over.s, IF over.isKept THEN IF DragIsText(over.s, target) THEN N("copy") ELSE N("none") ELSE IF DragAllows(allowed, over.effect) THEN over.effect ELSE N("none"))
  IN IF ~told.isKept THEN DragEnd(Put(told.s, N("none")), i, TRUE) ELSE IF isEnded THEN DragEnd(told.s, i, isRefused) ELSE IF target = Null THEN Put(entered, N("none")) ELSE next
DragEnd(s, i, isRefused) ==
  LET drag == UserOf(s).drag
      isFailed == isRefused \/ drag.operation = N("none") \/ drag.target = Null
      left == IF drag.target = Null THEN s ELSE DragFire(s, i, N("dragleave"), drag.target, Null).s
      dropped == DragFire(s, i, N("drop"), drag.target, Null)
      Ends(state, operation) ==
        LET last == DragFire(SetUser(state, [drag |-> [UserOf(state).drag EXCEPT !.operation = operation]]), i, N("dragend"), drag.source, Null).s
        IN SetPointer(SetUser(last, [drag |-> Absent, active |-> Null, downs |-> <<>>, isSelecting |-> FALSE]), i, [buttons |-> {}, home |-> 0])
      isText == DragIsText(dropped.s, drag.target)
  IN IF isFailed THEN Ends(left, N("none")) ELSE IF ~dropped.isKept THEN Ends(dropped.s, dropped.effect) ELSE IF isText THEN Ends(DragInserts(dropped.s, i, drag.target), drag.operation) ELSE Ends(dropped.s, N("none"))
\* Puts the drag's text where the user dropped it.
DragInserts(s, i, target) ==
  LET units == SelectSeq(UserOf(s).drag.store, LAMBDA item : item.kind = "string" /\ item.type = N("text/plain"))[1].data
      focused == WebInPage(s, WebPageOfNode(s, target), LAMBDA t : WebFocusOn(t, target, <<<<>>>>)).s
      placed == UserCaret(focused, UserOf(focused).pointers[i], FALSE)
  IN IF ~EditIsText(s, target) THEN WebStopWhere("a drop of text in an editing host") ELSE EditInsert(placed, target, N("insertFromDrop"), units, units)
\* What the user does while the mouse drags, which no page hears of as input.
DragAct(s, i, act) ==
  LET moved == SetPointer(s, i, [x |-> act.x, y |-> act.y, raw |-> <<act.x, act.y>>]) IN
  CASE act.kind = N("move") -> DragStep(moved, i, FALSE, FALSE)
    [] act.kind = N("up") /\ act.button = 0 -> DragStep(s, i, TRUE, FALSE)
    [] act.kind = N("keydown") /\ KeyShown(act.key).name = N("Escape") -> DragStep(s, i, TRUE, TRUE)
    [] act.kind = N("keydown") -> SetUser(s, [keys |-> UserOf(s).keys \cup {act.key[1]}])
    [] act.kind = N("keyup") -> SetUser(s, [keys |-> UserOf(s).keys \ {act.key[1]}])
    [] OTHER -> s
