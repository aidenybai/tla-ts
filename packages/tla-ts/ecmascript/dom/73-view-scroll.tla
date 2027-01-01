\* Scrolling (CSSOM View §4.2, §7.1 and §13). A scroll container keeps its position in its slot scroll, and a document has its viewport's.
\* A smooth scroll takes two frames, whose slot glide is [to, promise, isHalf].
ViewGiven(got, target, v) ==
  LET units == LayoutUnits(v.value) IN IF v = Absent THEN Absent ELSE IF ~NumIsFinite(v.value) THEN 0 ELSE IF WebIs(got.s, target, "Document") THEN units ELSE ViewZoomed(got, target, units)
ViewResult(s, isInterrupted) == WebRecord(s, <<<<SV("interrupted"), Bool(isInterrupted)>>>>)
\* The promise that an operation gives of a result or the promise of one.
ViewAnswer(r) == LET promise == StreamResolved(r.s, Val(r)) IN IF IsPromise(r.s, Val(r)) THEN r ELSE Ok(promise.s, promise.v)
ViewScrolled(s) == LET made == ViewResult(s, FALSE) IN Ok(made.s, made.v)
\* Ends a target's smooth scroll before another one.
ViewHalt(s, target) ==
  LET glide == WebSlotOr(s, target, "glide", Absent)
      made == ViewResult(DropSlot(s, target, "glide"), TRUE)
  IN IF glide = Absent THEN s ELSE StreamResolve(made.s, glide.promise, made.v)
\* Starts a smooth scroll, and completes with its promise. One to where the former one already went keeps its pace.
ViewGlides(s, doc, target, next, former) ==
  LET promise == StreamNewPromise(s)
      isSame == IF former = Absent THEN FALSE ELSE former.to = next
      key == IF isSame THEN former.key ELSE promise.v
      begun == SetSlots(promise.s, target, [glide |-> [to |-> next, promise |-> promise.v, key |-> key, isHalf |-> isSame /\ former.isHalf]])
  IN Ok(IF isSame THEN begun ELSE WebAddTimer(begun, NumFromInt(16), [kind |-> "scroll", doc |-> doc, glide |-> target, key |-> key]).s, promise.v)
\* Waits for some smooth scrolls, and completes with the promise of whether any was interrupted.
ViewAwait(s, waits) ==
  LET promise == StreamNewPromise(s)
      cell == StreamCell(promise.s, [promise |-> promise.v, count |-> Len(waits), isInterrupted |-> FALSE])
  IN Ok(WebFold(LAMBDA acc, wait : StreamUpon(acc, wait, "scrolled", "", cell.v), cell.s, waits), promise.v)
ViewAwaited(s, cell, result) ==
  LET was == O(s, cell).slots
      isInterrupted == was.isInterrupted \/ Val(Get(s, result, SV("interrupted"))) = True
      made == ViewResult(s, isInterrupted)
  IN Ok(IF was.count > 1 THEN SetSlots(s, cell, [count |-> was.count - 1, isInterrupted |-> isInterrupted]) ELSE StreamResolve(made.s, was.promise, made.v), Undefined)
\* Scrolls a target of a layout, and completes with a result or the promise of one. SnapTo tells what the kind and the area are.
ViewMove(s, got, target, x, y, behavior, kind, area) ==
  LET isView == target = got.doc
      own == IF isView THEN got ELSE ViewFrameOf(got, target)
      aim == SnapTo(got, target, <<LayoutOr(x, own.scroll[1]), LayoutOr(y, own.scroll[2])>>, kind, area)
      next == aim.at
      root == WebDocumentElement(s, got.doc)
      \* A user sees how a container goes on to where it snaps.
      isDrawn == behavior = N("keys") /\ kind # "none" /\ area = Null /\ next # LayoutWithin(<<LayoutOr(x, own.scroll[1]), LayoutOr(y, own.scroll[2])>>, own.range)
      isSmooth == isDrawn \/ behavior = N("smooth") \/ (behavior = N("auto") /\ LayoutValues(got, IF isView THEN root ELSE target)[N("scroll-behavior")] = N("smooth"))
      freed == ViewHalt(s, target)
      halted == IF "isInitial" \in DOMAIN O(freed, target).slots THEN DropSlot(freed, target, "isInitial") ELSE freed
      isStill == next = own.scroll
      isGliding == isSmooth /\ ~isStill
      \* A finger that still scrolls tells what its container would snap to.
      isPanned == behavior = N("pan")
      noted == SnapNoted(halted, got, aim.port, IF isPanned THEN SnapTo(got, target, next, "end", Null).at ELSE next, <<<<>>, <<>>>>, ~isGliding /\ ~isPanned)
      told == [isEnd |-> ~isPanned /\ ~isStill, isMoved |-> ~isStill, isChanging |-> noted.isChanging, isChanged |-> noted.isChanged]
      hinted == IF noted.isChanging THEN ViewTell(noted.s, got.doc, target, [told EXCEPT !.isEnd = FALSE, !.isMoved = FALSE]) ELSE noted.s
      put == IF WebSlotOr(noted.s, target, "scroll", Absent) = next THEN noted.s ELSE SetSlots(noted.s, target, [scroll |-> next])
  IN IF isGliding THEN ViewGlides(SnapWatch(hinted, got.doc), got.doc, target, next, WebSlotOr(s, target, "glide", Absent)) ELSE ViewScrolled(IF isStill /\ ~noted.isChanging /\ ~noted.isChanged THEN put ELSE ViewTell(SnapWatch(IF isStill THEN put ELSE MoorAt(put, got, target, next), got.doc), got.doc, target, told))
ViewHasBox(got, node) == \E i \in DOMAIN got.frags : got.frags[i].node = node /\ got.frags[i].k = "box"
ViewFrameOf(got, node) == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k = "box")[1]
\* The events of a scroll fire at the page's next chance to render (§13.1). Each target that waits is [node, from, isEnd, isMoved, isChanging, isChanged],
\* where from is the position that adjustments alone moved it from, which tell nothing once they're undone, or Absent.
ViewTell(s, doc, target, told) ==
  LET waiting == WebSlotOr(s, doc, "scrolled", <<>>)
      from == WebFieldOr(told, "from", Absent)
      at == {i \in DOMAIN waiting : waiting[i].node = target}
      Join(was) == [was EXCEPT !.from = IF from = Absent THEN Absent ELSE @, !.isEnd = @ \/ told.isEnd, !.isMoved = @ \/ told.isMoved, !.isChanging = @ \/ told.isChanging, !.isChanged = @ \/ told.isChanged]
      next == IF at = {} THEN Append(waiting, [node |-> target, from |-> from] @@ told) ELSE [i \in DOMAIN waiting |-> IF i \in at THEN Join(waiting[i]) ELSE waiting[i]] \o <<>>
      set == SetSlots(s, doc, [scrolled |-> next])
  IN IF waiting # <<>> THEN set ELSE WebAddTimer(set, PosZero, [kind |-> "scroll", doc |-> doc, glide |-> Absent]).s
ViewRunTask(given, task) ==
  LET isMoored == \E i \in DOMAIN WebSlotOr(given, task.doc, "scrolled", <<>>) : WebSlotOr(given, task.doc, "scrolled", <<>>)[i].from # Absent
      s == IF isMoored THEN LayoutFor(given, task.doc).s ELSE given
      targets == SelectSeq(WebSlotOr(s, task.doc, "scrolled", <<>>), LAMBDA one : one.from = Absent \/ one.from # WebSlotOr(s, one.node, "scroll", <<0, 0>>))
      Tell(acc, target, type) == WebFireWith(acc, target, "Event", type, [bubbles |-> Bool(WebIs(acc, target, "Document"))]).s
      Snap(acc, target, type, slot) == WebFireWith(acc, target, "SnapEvent", type, SnapEventFields(acc, task.doc, target, slot)).s
      begun == SetSlots(s, task.doc, [scrolled |-> <<>>])
      Shown(acc, one) == IF one.isChanging THEN Snap(acc, one.node, N("scrollsnapchanging"), "snapping") ELSE acc
      Moved(acc, one) == IF one.isMoved THEN Tell(acc, one.node, N("scroll")) ELSE acc
      Changed(acc, one) == IF one.isChanged THEN Snap(acc, one.node, N("scrollsnapchange"), "snapped") ELSE acc
      Ended(acc, one) == IF one.isEnd THEN Tell(acc, one.node, N("scrollend")) ELSE acc
      moved == WebFold(Moved, WebFold(Shown, IF targets = <<>> THEN begun ELSE SightsOver(begun), targets), targets)
  IN IF task.glide # Absent THEN ViewGlide(s, task) ELSE WebFold(Ended, WebFold(Changed, moved, targets), targets)
ViewGlide(s, task) ==
  LET doc == task.doc
      target == task.glide
      glide == WebSlotOr(s, target, "glide", Absent)
      now == WebSlotOr(s, target, "scroll", <<0, 0>>)
      half == <<(now[1] + glide.to[1]) \div 2, (now[2] + glide.to[2]) \div 2>>
      Slid(to) == MoorSlid(s, ViewOf(s, doc), target, <<to[1] - now[1], to[2] - now[2]>>)
      later == WebAddTimer(SetSlots(Slid(half), target, [scroll |-> half, glide |-> [glide EXCEPT !.isHalf = TRUE]]), NumFromInt(16), task).s
      told == [isEnd |-> FALSE, isMoved |-> TRUE, isChanging |-> FALSE, isChanged |-> FALSE]
      targets == WebSlotOr(s, target, "snapping", <<Null, Null>>)
      isChanged == targets # WebSlotOr(s, target, "snapped", <<Null, Null>>)
      made == ViewResult(DropSlot(SetSlots(Slid(glide.to), target, [scroll |-> glide.to] @@ (IF isChanged THEN [snapped |-> targets] ELSE <<>>)), target, "glide"), FALSE)
      \* No scroll ends where the scrolling box is gone.
      isGone == WebIs(s, target, "Element") /\ ~WebIsRendered(s, target)
  IN IF glide = Absent THEN s ELSE IF glide.key # task.key THEN s ELSE IF isGone THEN ViewHalt(s, target) ELSE IF ~glide.isHalf THEN ViewTell(later, doc, target, told) ELSE ViewTell(StreamResolve(made.s, glide.promise, made.v), doc, target, [told EXCEPT !.isEnd = TRUE, !.isChanged = isChanged])

\* What a scroll of an element or a document moves, or Absent.
ViewTargetOf(got, this) ==
  LET isView == IF WebIs(got.s, this, "Document") THEN TRUE ELSE ViewStandsFor(got.s, got, this) IN
  IF got.cx = Absent THEN Absent ELSE IF isView THEN got.doc ELSE IF ViewIsIdleRoot(got.s, got, this) \/ ~ViewIsBlock(got) THEN Absent ELSE IF ViewHides(got, this) THEN this ELSE Absent
ViewScroll(s, this, X(_), Y(_), behavior, kind) ==
  LET got == ViewOf(s, this)
      target == ViewTargetOf(got, this)
      now == IF target = got.doc THEN got.scroll ELSE got.own[1].scroll
      x == X([got |-> got, at |-> now[1]])
      y == Y([got |-> got, at |-> now[2]])
  IN IF target = Absent THEN ViewScrolled(got.s) ELSE ViewMove(IF kind = "way" THEN StandHeaded(got, target, LayoutOr(x, now[1]) - now[1], LayoutOr(y, now[2]) - now[2]) ELSE got.s, got, target, x, y, behavior, kind, Null)
ViewScrollArgs(s, this, a, isBy) ==
  LET options == a[1]
      left == IF Len(a) = 1 THEN WebFieldOr(options, "left", Absent) ELSE a[1]
      top == IF Len(a) = 1 THEN WebFieldOr(options, "top", Absent) ELSE a[2]
      Side(v, now) == LET given == ViewGiven(now.got, this, v) IN IF given = Absent THEN Absent ELSE IF isBy THEN now.at + given ELSE given
  IN ViewAnswer(ViewScroll(s, this, LAMBDA now : Side(left, now), LAMBDA now : Side(top, now), IF Len(a) = 1 THEN WebFieldOr(options, "behavior", SV("auto")).value ELSE N("auto"), IF isBy THEN "way" ELSE "end"))
Element_scroll(s, this, a) == ViewScrollArgs(s, this, a, FALSE)
Element_scrollTo(s, this, a) == ViewScrollArgs(s, this, a, FALSE)
Element_scrollBy(s, this, a) == ViewScrollArgs(s, this, a, TRUE)
ViewPosition(s, this, i) ==
  LET got == ViewOf(s, this)
      isView == IF WebIs(s, this, "Document") THEN TRUE ELSE ViewStandsFor(got.s, got, this)
  IN IF got.cx = Absent THEN Ok(got.s, IntV(0)) ELSE IF isView THEN Ok(got.s, Num(LayoutNum(got.scroll[i]))) ELSE IF ViewIsBlock(got) THEN Ok(got.s, Num(LayoutNum(ViewUnzoomed(got, this, got.own[1].scroll[i])))) ELSE Ok(got.s, IntV(0))
Element_get_scrollTop(s, this) == ViewPosition(s, this, 2)
Element_get_scrollLeft(s, this) == ViewPosition(s, this, 1)
ViewSetPosition(s, this, X(_), Y(_)) == Ok(ViewScroll(s, this, X, Y, N("auto"), "end").s, Undefined)
Element_set_scrollTop(s, this, v) == ViewSetPosition(s, this, LAMBDA now : Absent, LAMBDA now : ViewGiven(now.got, this, v))
Element_set_scrollLeft(s, this, v) == ViewSetPosition(s, this, LAMBDA now : ViewGiven(now.got, this, v), LAMBDA now : Absent)
Window_scroll(s, this, a) == ViewScrollArgs(s, WebPage(s).document, a, FALSE)
Window_scrollTo(s, this, a) == ViewScrollArgs(s, WebPage(s).document, a, FALSE)
Window_scrollBy(s, this, a) == ViewScrollArgs(s, WebPage(s).document, a, TRUE)
Window_get_scrollX(s, this) == ViewPosition(s, WebPage(s).document, 1)
Window_get_scrollY(s, this) == ViewPosition(s, WebPage(s).document, 2)
Window_get_pageXOffset(s, this) == Window_get_scrollX(s, this)
Window_get_pageYOffset(s, this) == Window_get_scrollY(s, this)
Document_get_scrollingElement(s, this) ==
  LET got == ViewOf(s, this)
      body == WebBody(s, this)
      root == WebDocumentElement(s, this)
      hasBox == body # Null /\ got.cx # Absent /\ (\E i \in DOMAIN got.frags : got.frags[i].node = body)
      Scrolls(axis) == LayoutValues(got, body)[axis] \notin {N("visible"), N("clip")} /\ LayoutValues(got, root)[axis] # N("visible")
  IN IF ~ViewIsQuirky(s, this) THEN Ok(s, root) ELSE Ok(got.s, IF body = Null THEN Null ELSE IF ~hasBox THEN body ELSE IF Scrolls(N("overflow-x")) \/ Scrolls(N("overflow-y")) THEN Null ELSE body)
\* Scrolls to the part of a page that its URL's fragment names (HTML §7.4.6.4).
ViewToFragment(s, doc) ==
  LET passage == WebPage(s).passage
      \* The document may not tell whether a passage that can't scroll is there, so its element comes into view all the same.
      found == IF passage.isAllowed THEN PassageLook(s, doc, passage.list) ELSE [s |-> s, ranges |-> <<>>]
      isEarly == found.ranges = <<>> /\ O(s, doc).slots.readiness = "loading"
      cleared == IF passage.list = <<>> \/ isEarly THEN found.s ELSE NoteWebPage(found.s, [passage |-> [passage EXCEPT !.list = <<>>, !.marks = found.ranges, !.isAllowed = FALSE]])
  IN IF found.ranges = <<>> THEN ViewToPart(WebTargetSet(cleared, doc, Absent), doc)
     ELSE IF DeviceIsHidden(s, s.realmId) THEN s ELSE PassageShow(cleared, doc, found.ranges[1])
ViewToPart(s, doc) ==
  LET target == WebTarget(s, doc)
      fragment == WebDocumentUrl(s, doc).fragment
      isTop == target = Null /\ (IF fragment = Empty THEN FALSE ELSE WebLower(fragment) \in {<<>>, N("top")}) /\ WebSlotOr(s, doc, "scroll", <<0, 0>>) # <<0, 0>>
      noted == IF WebFlag(s, doc, "isIndicating") = (target # Null) THEN s ELSE SetSlots(s, doc, [isIndicating |-> target # Null])
      revealed == WebReveal(noted, target)
  IN IF target # Null THEN FocusMarked(ViewShow(revealed, target, [block |-> "start", inline |-> "nearest", behavior |-> N("auto"), isNearest |-> FALSE]).s, target)
     ELSE IF isTop THEN ViewScroll(s, doc, LAMBDA now : 0, LAMBDA now : 0, N("auto"), "end").s ELSE noted

\* Scrolls each scroll container around an element, the innermost first, until the element is in view (§7.1.1).
ViewAligned(mode, start, size, from, room) ==
  LET end == start + size
      isPast == start < from
      isBeyond == end > from + room
  IN CASE mode = "start" -> start - from [] mode = "end" -> end - from - room [] mode = "center" -> start + size \div 2 - from - room \div 2
       [] OTHER -> IF isPast = isBeyond THEN 0 ELSE IF isPast = (size <= room) THEN start - from ELSE end - from - room
\* The modes across and down of a box, from those along its block and inline axes.
ViewModes(v, how) ==
  LET Flip(mode) == CASE mode = "start" -> "end" [] mode = "end" -> "start" [] OTHER -> mode
      isRight == (v[N("direction")] = N("rtl")) # (v[N("writing-mode")] = N("sideways-lr"))
      inline == IF isRight THEN Flip(how.inline) ELSE how.inline
      mode == v[N("writing-mode")]
  IN IF mode = N("horizontal-tb") THEN <<inline, how.block>> ELSE <<IF mode \in {N("vertical-rl"), N("sideways-rl")} THEN Flip(how.block) ELSE how.block, inline>>
ViewInsets(v, before, w, h) == [i \in 1..4 |-> LayoutOr(LayoutOfSide(v, before, LayoutSides[i], <<>>, IF i \in {1, 3} THEN h ELSE w), 0)] \o <<>>
\* The box that an element scrolls its target into, without its scroll padding, as <<x, y, right, bottom>>.
ViewPort(got, node) ==
  LET box == ViewFrameOf(got, node)
      root == WebDocumentElement(got.s, got.doc)
      whole == IF node = Null THEN <<0, 0, got.view[1], got.view[2]>> ELSE <<box.x + box.border[4], box.y + box.border[1], box.x + box.w - box.border[2], box.y + box.h - box.border[3]>>
      insets == ViewInsets(LayoutValues(got, IF node = Null THEN root ELSE node), N("scroll-padding-"), whole[3] - whole[1], whole[4] - whole[2])
  IN <<whole[1] + insets[4], whole[2] + insets[1], whole[3] - insets[2], whole[4] - insets[3]>>
\* How far to scroll for a target to come an amount nearer to the start of its container, when a sticky box in the container holds
\* it: the least where the box is at its place there (CSS Positioned Layout 3 §3.4.1).
ViewStickBy(got, holder, node, i, by) ==
  LET ups == IF node = Null THEN <<>> ELSE LayoutUps(got.s, node)
      ends == {k \in DOMAIN ups : ups[k] = holder}
      chain == Reverse(IF ends = {} THEN ups ELSE SubSeq(ups, 1, (CHOOSE k \in ends : TRUE) - 1))
      isShut == [k \in DOMAIN chain |-> ViewIsScroller(got, chain[k]) /\ (IF ViewIsScroller(got, chain[k]) THEN LayoutScrollsOn(LayoutValues(got, chain[k]), i) ELSE FALSE)]
      shuts == {k \in DOMAIN chain : isShut[k]}
      near == IF shuts = {} THEN chain ELSE SubSeq(chain, 1, CHOOSE k \in shuts : \A other \in shuts : k <= other)
      stuck == ConcatMap(near, LAMBDA up : SelectSeq(got.frags, LAMBDA one : one.node = up /\ (IF "stuck" \in DOMAIN one THEN one.stuck[i] # Absent ELSE FALSE)))
      box == stuck[Len(stuck)]
      how == box.stuck[i]
      own == ViewFrameOf(got, holder)
      port == IF holder = Null THEN <<0, got.view[i]>> ELSE IF i = 1 THEN <<own.x + own.border[4], own.x + own.w - own.border[2]>> ELSE <<own.y + own.border[1], own.y + own.h - own.border[3]>>
      start == (IF i = 1 THEN box.x ELSE box.y) - how.shift
      \* The box moves on with its container from this scroll distance on, and up to that one.
      begins == start - port[1] - LayoutOr(how.from, 0)
      stops == start + (IF i = 1 THEN box.w ELSE box.h) - port[2] + LayoutOr(how.to, 0)
      Kept(low, high) == LayoutMax(low, LayoutMin(0, high))
      \* The place that the target gets, as minus the distance that would bring it there without the sticky box.
      goal == by - how.shift
  IN IF stuck = <<>> \/ by = 0 THEN by ELSE IF how.from # Absent /\ goal >= begins THEN IF goal = begins THEN Kept(begins, begins + how.down) ELSE goal + how.down
     ELSE IF how.to # Absent /\ goal <= stops THEN IF goal = stops THEN Kept(stops - how.up, stops) ELSE goal - how.up ELSE goal
\* Scrolls what holds a node, for a rectangle in the node's viewport. The state is [s, promises].
ViewReveal(state, got, node, rect, how) ==
  LET anchor == IF ViewIsPinned(got.s, got, node) THEN AnchorDefault(got, got.frags, node) ELSE Null
      still == {axis \in 1..2 : ~ViewFollows(got, node, anchor, axis)}
  IN IF ~ViewIsPinned(got.s, got, node) THEN ViewRevealIn(state, got, ViewHolder(got.s, got, node), rect, how)
     ELSE IF anchor = Null \/ still = {1, 2} THEN ViewRevealFrame(state, got, rect, how)
     ELSE ViewReveal(state, got, anchor, rect, [still |-> still \cup WebFieldOr(how, "still", {})] @@ how)
\* Whether a box that is fixed to the viewport moves with the scrolling of its anchor on an axis (https://drafts.csswg.org/css-anchor-position-1/#scroll).
ViewFollows(got, node, anchor, axis) ==
  LET own == LayoutValues(got, node)
      isTurned == ModeIsTall(LayoutValues(got, WebDocumentElement(got.s, got.doc))[N("writing-mode")])
      insets == IF axis = 1 THEN <<N("left"), N("right")>> ELSE <<N("top"), N("bottom")>>
  IN IF anchor = Null THEN FALSE
     ELSE CssComputed(got.s, got.cx, LayoutTarget(node), N("position-area")) # N("none") \/ LayoutWord(own, IF (axis = 1) # isTurned THEN N("justify-self") ELSE N("align-self")) = N("anchor-center")
          \/ \E i \in 1..2 : ViewRefers(got, node, anchor, insets[i], CssTokensOf(own[insets[i]]))
\* Whether an inset's tokens refer to an anchor that scrolls with a box's own one.
ViewRefers(got, node, anchor, name, ts) ==
  LET Found(args) == LET told == AnchorRead(args).name IN IF told = Absent THEN anchor ELSE AnchorFound(got, got.frags, node, told, AnchorTreeOf(got, node, name))
      Fits(found) == IF found = Null THEN FALSE ELSE found = anchor \/ SnapNear(got, found) = SnapNear(got, anchor)
  IN \E i \in DOMAIN ts : IF ts[i].t \notin {"function", "block"} THEN FALSE ELSE IF ts[i].t = "function" /\ (IF ts[i].t = "function" THEN WebLower(ts[i].v) = N("anchor") ELSE FALSE) THEN Fits(Found(ts[i].args)) ELSE ViewRefers(got, node, anchor, name, ts[i].args)
\* Scrolls a box, or the viewport where it is Null, and what holds that.
ViewRevealIn(state, got, holder, rect, how) ==
  LET isScroller == IF holder = Null THEN TRUE ELSE ViewIsScroller(got, holder)
      port == ViewPort(got, holder)
      own == IF holder = Null THEN got ELSE ViewFrameOf(got, holder)
      style == LayoutValues(got, IF holder = Null THEN WebDocumentElement(got.s, got.doc) ELSE holder)
      modes == ViewModes(style, how)
      area == WebFieldOr(how, "area", Null)
      \* A call's own alignment wins over the target's where the container doesn't snap.
      snapped == IF WebFieldOr(how, "isTold", FALSE) /\ style[N("scroll-snap-type")] = N("none") THEN Null ELSE area
      By(i, amount) == IF i \in WebFieldOr(how, "still", {}) THEN 0 ELSE ViewStickBy(got, holder, area, i, amount)
      x == own.scroll[1] + By(1, ViewAligned(modes[1], rect[1], rect[3] - rect[1], port[1], port[3] - port[1]))
      y == own.scroll[2] + By(2, ViewAligned(modes[2], rect[2], rect[4] - rect[2], port[2], port[4] - port[2]))
      target == IF holder = Null THEN got.doc ELSE holder
      to == SnapTo(got, target, <<x, y>>, "end", snapped).at
      moved == ViewMove(state.s, got, target, x, y, how.behavior, "end", snapped)
      dx == own.scroll[1] - to[1]
      dy == own.scroll[2] - to[2]
      shifted == <<rect[1] + dx, rect[2] + dy, rect[3] + dx, rect[4] + dy>>
      \* What the port hides of the target counts no more further out, but its scroll margins do.
      edges == WebFieldOr(how, "margins", <<0, 0, 0, 0>>)
      clipped == <<LayoutMax(shifted[1] + edges[4], port[1]) - edges[4], LayoutMax(shifted[2] + edges[1], port[2]) - edges[1], LayoutMin(shifted[3] - edges[2], port[3]) + edges[2], LayoutMin(shifted[4] - edges[3], port[4]) + edges[3]>>
      next == IF holder = Null \/ clipped[1] >= clipped[3] \/ clipped[2] >= clipped[4] THEN shifted ELSE clipped
      after == [s |-> moved.s, promises |-> Append(state.promises, Val(moved))]
  IN IF ~isScroller THEN ViewReveal(state, got, holder, rect, how)
     ELSE IF how.isNearest THEN after
     ELSE IF holder = Null THEN ViewRevealFrame(after, got, next, how) ELSE ViewReveal(after, got, holder, next, how)
\* Goes on in the page of the frame that a page is in, when their origins are the same.
ViewRevealFrame(state, got, rect, how) ==
  LET container == WebPageAt(state.s, WebPageOf(state.s, got.doc)).container
      isSame == NavSameOrigin(NavOriginAt(state.s, WebPageOf(state.s, got.doc)), NavOriginAt(state.s, WebPageOf(state.s, O(state.s, container).slots.doc)))
      outer == ViewOf(state.s, container)
      corner == EmbedCorner(outer, container)
      dx == LayoutUnits(corner[1])
      dy == LayoutUnits(corner[2])
  IN IF container = Null THEN state ELSE IF ~isSame \/ outer.own = <<>> THEN state ELSE ViewReveal([state EXCEPT !.s = outer.s], outer, container, <<rect[1] + dx, rect[2] + dy, rect[3] + dx, rect[4] + dy>>, [still |-> {}] @@ how)
Element_scrollIntoView(s, this, a) ==
  LET arg == a[1]
      isBoolean == arg \in {True, False}
      Mode(units) == CASE units = N("end") -> "end" [] units = N("center") -> "center" [] units = N("nearest") -> "nearest" [] OTHER -> "start"
      how == IF isBoolean THEN [block |-> IF arg = True THEN "start" ELSE "end", inline |-> "nearest", behavior |-> N("auto"), isNearest |-> FALSE]
             ELSE [block |-> Mode(WebFieldOr(arg, "block", SV("start")).value), inline |-> Mode(WebFieldOr(arg, "inline", SV("nearest")).value), behavior |-> WebFieldOr(arg, "behavior", SV("auto")).value,
                   isNearest |-> WebFieldOr(arg, "container", SV("all")) = SV("nearest"), isTold |-> DOMAIN arg \cap {"block", "inline"} # {}]
  IN ViewAnswer(ViewShow(s, this, how))
ViewShow(s, this, how) ==
  LET got == SkipOpened(s, this)
      around == ViewBounds(ViewBoxes(got, got.own))
      margins == ViewInsets(LayoutValues(got, this), N("scroll-margin-"), 0, 0)
      rect == <<LayoutUnits(around[1]) - margins[4], LayoutUnits(around[2]) - margins[1], LayoutUnits(around[3]) + margins[2], LayoutUnits(around[4]) + margins[3]>>
      done == ViewReveal([s |-> got.s, promises |-> <<>>], got, this, rect, [area |-> this, margins |-> margins] @@ how)
      waits == SelectSeq(done.promises, LAMBDA v : IsPromise(done.s, v))
  IN IF got.own = <<>> \/ SkipAt(got, this) = "hidden" THEN ViewScrolled(got.s) ELSE IF waits = <<>> THEN ViewScrolled(done.s) ELSE IF Len(waits) = 1 THEN Ok(done.s, waits[1]) ELSE ViewAwait(done.s, waits)
\* Scrolls until a box of what an element holds, as <<left, top, right, bottom>> in its viewport, is in view.
ViewShowWithin(got, element, box, how) ==
  LET rect == [i \in 1..4 |-> LayoutUnits(box[i])] \o <<>>
      start == [s |-> got.s, promises |-> <<>>]
  IN IF LayoutValues(got, element)[N("display")] \in {N("inline"), N("contents")} THEN ViewReveal(start, got, element, rect, how) ELSE ViewRevealIn(start, got, element, rect, how)
