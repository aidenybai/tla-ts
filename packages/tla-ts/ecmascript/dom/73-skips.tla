\* What content-visibility skips (CSS Containment 2 §4). A target's used values have, where that applies, -skips, which tells how its box treats its
\* contents: "hidden", "auto" while they aren't relevant to the user, or "kept" where auto shows them; and -skipped, which is "hidden" or "auto" for
\* what is in a box that skips its contents. The contents are laid out all the same, so that a script can measure them.
DetailsContent == N("::details-content")
\* Whether a kid of a details element is in the slot after its summary (HTML §15.5.5).
SkipIsSlotted(s, up, node) == IF ~WebIsHtml(s, up, {N("details")}) THEN FALSE ELSE WebShadowOf(s, up) = Null /\ node # WebHtmlFrom(s, O(s, up).slots.first, {N("summary")})
SkipWay(s, target, word, display) ==
  IF word = N("visible") \/ target.pseudo \notin {<<>>, DetailsContent} THEN "none"
  ELSE IF display = N("none") \/ (target.pseudo = <<>> /\ ~LayoutCanContain(s, target.node, display)) \/ (target.pseudo # <<>> /\ display \in {N("contents"), N("inline")}) THEN "none"
  ELSE IF word = N("hidden") THEN "hidden" ELSE IF target.pseudo # <<>> THEN "kept" ELSE IF WebSlotOr(s, target.node, "isNear", FALSE) \/ SkipIsUsed(s, target.node) THEN "kept" ELSE "auto"
SkipWithin(way, outer) == IF way = "hidden" \/ outer = "hidden" THEN "hidden" ELSE IF way = "auto" \/ outer = "auto" THEN "auto" ELSE "none"
SkipOf(v, name) == IF name \in DOMAIN v THEN v[name] ELSE "none"
SkipSizes == <<N("contain-intrinsic-width"), N("contain-intrinsic-height")>>
SkipNames == {N("content-visibility"), N("contain-intrinsic-width"), N("contain-intrinsic-height"), N("contain-intrinsic-inline-size"), N("contain-intrinsic-block-size"), N("position-try-fallbacks")}
\* The inline axis, 1, or the block axis, 2, that a physical one is, or the other way around.
SkipFlow(values, axis) == IF values[N("writing-mode")] = N("horizontal-tb") THEN axis ELSE 3 - axis
SkipRecalls(values, axis) == FetchStarts(values[SkipSizes[axis]], N("auto"))
\* The used values that skipping changes.
SkipUsed(s, target, values, above) ==
  LET way == SkipWay(s, target, values[N("content-visibility")], values[N("display")])
      outer == IF above = Absent THEN "none" ELSE IF target.pseudo = N("::backdrop") THEN SkipOf(above.used, N("-skipped")) ELSE SkipWithin(SkipOf(above.used, N("-skips")), SkipOf(above.used, N("-skipped")))
      last == WebSlotOr(s, target.node, "remembered", Absent)
      Recalled(i) == IF way \notin {"hidden", "auto"} \/ last = Absent THEN <<>> ELSE IF last[SkipFlow(values, i)] = Absent \/ ~SkipRecalls(values, i) THEN <<>> ELSE SkipSizes[i] :> CssNumberText(LayoutNum(last[SkipFlow(values, i)])) \o N("px")
      contained == (IF values[N("contain")] = N("none") THEN <<>> ELSE values[N("contain")] \o <<32>>) \o N("layout style paint") \o (IF way = "kept" THEN <<>> ELSE N(" size"))
  \* In the top layer, what is in a hidden element makes no box (§4.4).
  IN (IF outer = "hidden" /\ LayoutIsTop(s, target.node) THEN N("display") :> N("none") ELSE <<>>) @@ (IF way = "none" THEN <<>> ELSE (N("-skips") :> way) @@ (N("contain") :> contained) @@ Recalled(1) @@ Recalled(2)) @@ (IF outer = "none" THEN <<>> ELSE N("-skipped") :> outer)
\* How a node of a layout is skipped, if it is.
SkipAt(got, node) ==
  LET target == LayoutTarget(node)
      up == CssParentOf(got.s, target)
  IN IF got.cx = Absent THEN "none" ELSE IF target \in DOMAIN got.cx.known THEN SkipOf(got.cx.known[target].used, N("-skipped"))
     ELSE IF up = Absent THEN "none" ELSE IF up \notin DOMAIN got.cx.known THEN "none" ELSE LET v == got.cx.known[up].used IN SkipWithin(SkipOf(v, N("-skips")), SkipOf(v, N("-skipped")))
\* The same by the styles alone.
SkipStyled(s, cx, target) ==
  LET up == CssParentOf(s, target) IN
  IF up = Absent THEN "none" ELSE SkipWithin(SkipWay(s, up, CssComputed(s, cx, up, N("content-visibility")), CssComputed(s, cx, up, N("display"))), SkipStyled(s, cx, up))
\* Whether an animation of CSS rests, since what it animates is skipped (§4.4).
SkipRests(s, anim) ==
  LET owner == O(s, anim).slots.owner
      state == WebState(s)
      ready == CssReady(s, owner.node)
  IN IF MorphStills(s, anim) THEN TRUE ELSE IF owner = Absent \/ ~(state.hasSkips \/ state.hasForms) THEN FALSE ELSE IF ~WebIsConnected(s, owner.node) THEN FALSE ELSE SkipStyled(ready.s, ready.cx, owner) # "none"
\* Whether content-visibility: hidden holds back the events of a media element, which may be on a frame that it hides.
SkipMutes(s, element) ==
  LET ready == CssReady(s, element)
      target == LayoutTarget(element)
      doc == O(s, element).slots.doc
      container == WebPageAt(s, WebPageOf(s, doc)).container
      isOwn == SkipWay(ready.s, target, CssComputed(ready.s, ready.cx, target, N("content-visibility")), CssComputed(ready.s, ready.cx, target, N("display"))) = "hidden"
  IN IF ~WebIsConnected(s, element) \/ ~WebIsActive(s, doc) THEN FALSE ELSE isOwn \/ SkipStyled(ready.s, ready.cx, target) = "hidden" \/ (IF container = Null THEN FALSE ELSE SkipMutes(s, container))
SkipHold(s, task) == SkipNoticed(SetWebState(s, [muted |-> Append(WebState(s).muted, task)]), TRUE)
\* Sends what was held back of the elements that aren't skipped anymore.
SkipSent(s) ==
  LET muted == WebState(s).muted
      Send(acc, task) == WebInPage(acc, WebPageOfNode(acc, task.element), LAMBDA t : [s |-> WebAddTimer(t, PosZero, task).s]).s
      free == SelectSeq(muted, LAMBDA task : WebPageOfNode(s, task.element) # 0 /\ ~SkipMutes(s, task.element))
  IN IF muted = <<>> \/ free = <<>> THEN s ELSE WebFold(Send, SetWebState(s, [muted |-> SelectSeq(muted, LAMBDA task : task \notin Range(free))]), free)

\* Notes that the pages may have elements whose visibility is auto from now on, which frames look at.
SkipNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasSkips THEN s ELSE ViewWatch(SetWebState(s, [hasSkips |-> TRUE]))
\* Whether an element is close to the viewport. As in Chromium, its clip edge counts with a margin of 150% of the viewport's sides around it,
\* before anything that the element is in cuts it.
SkipIsClose(got, node) ==
  LET s == got.s
      views == ViewsOf(s, ViewDocs(s, got.doc))
      top == views[Len(views)]
      Half(units) == [n |-> NumDiv(NumMul(LayoutNum(units), NumFromInt(3)), NumFromInt(2)), isPart |-> FALSE]
      box == LET own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k = "box") IN IF own = <<>> THEN Absent ELSE own[1]
      \* How far past its box the edge is that the element clips at.
      Past(i) == LET edge == IF box = Absent THEN 0 ELSE LayoutClipMargin(got, node, i, box, FALSE) IN IF edge = 0 THEN 0 ELSE edge - box.border[i]
      Room(i, units) == LET half == Half(units) IN [half EXCEPT !.n = NumAdd(@, LayoutNum(Past(i)))]
      reach == <<Room(1, top.view[2]), Room(2, top.view[1]), Room(3, top.view[2]), Room(4, top.view[1])>>
  IN ViewFound(views, s, [root |-> Null, home |-> WebPageOf(s, got.doc), rootMargin |-> ViewMargin(<<>>), scrollMargin |-> ViewMargin(<<>>), reach |-> reach], node).isIn
\* A focus, a selection or an overlay makes an element relevant at once, and only its place waits for a frame.
SkipStale(s) == IF WebState(s).hasSkips THEN WebUnstyled(s) ELSE s
SkipIsUsed(s, node) ==
  LET tops == WebTopLayer(s, O(s, node).slots.doc)
  IN WebHoldsFocus(s, node) \/ (\E i \in DOMAIN tops : WebHoldsAny(s, node, tops[i])) \/ SkipIsSelected(s, node)
SkipIsSelected(s, node) ==
  LET id == WebPageOfNode(s, node)
      range == IF id = 0 THEN Null ELSE WebPageAt(s, id).selected
      start == O(s, range).slots.start
      end == O(s, range).slots.end
      at == WebPoint(node, 0)
  IN IF range = Null THEN FALSE ELSE IF start = end THEN FALSE
     ELSE WebHoldsAny(s, node, start.node) \/ WebHoldsAny(s, node, end.node) \/ (IF WebRoot(s, node) # WebRoot(s, start.node) THEN FALSE ELSE WebPosition(s, at, start) = 1 /\ WebPosition(s, at, end) = -1)
WebHoldsAny(s, node, below) == IF below = Null THEN FALSE ELSE below = node \/ WebHoldsAny(s, node, WebFlatParent(s, below))
\* The host chooses whether the event bubbles and can be canceled, and Chromium does both.
SkipTell(s, node, isSkipped) ==
  WebInPage(s, WebPageOfNode(s, node), LAMBDA t : [s |-> WebAddTimer(t, PosZero, [kind |-> "event", target |-> node, iface |-> "ContentVisibilityAutoStateChangeEvent", type |-> N("contentvisibilityautostatechange"), init |-> [skipped |-> Bool(isSkipped), bubbles |-> True, cancelable |-> True]]).s]).s
\* The inner size of an element that shows its contents, on the axes whose keyword asks for it (CSS Sizing 4 §5.2.1).
\* https://github.com/w3c/csswg-drafts/issues/7807
SkipRemember(s, got, node) ==
  LET v == got.cx.known[LayoutTarget(node)].used
      own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k = "box")
      isSkipped == SkipOf(v, N("-skips")) \in {"hidden", "auto"}
      known == WebSlotOr(s, node, "remembered", Absent)
      last == IF known = Absent THEN <<Absent, Absent>> ELSE known
      Inner(box, axis) == IF axis = 1 THEN box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4] ELSE box.h - box.border[1] - box.border[3] - box.padding[1] - box.padding[3]
      Size(flow) == LET axis == SkipFlow(v, flow) IN IF ~SkipRecalls(got.cx.known[LayoutTarget(node)].values, axis) THEN Absent ELSE IF own = <<>> \/ isSkipped THEN last[flow] ELSE IF flow = 1 THEN Inner(own[1], axis) ELSE WebFold(LAMBDA sum, box : sum + Inner(box, axis), 0, own)
      size == <<Size(1), Size(2)>>
  IN IF size = last THEN s ELSE SetSlots(s, node, [remembered |-> size])
\* Records the sizes in a document, and forgets those of the elements that no longer ask for it.
SkipSized(s, doc) ==
  LET got == ViewOf(s, doc)
      now == IF got.cx = Absent THEN <<>> ELSE got.cx.sizers
      IsHere(node) == O(got.s, node).slots.doc = doc
      sizers == WebState(got.s).sizers
      Asks(node, axis) == FetchStarts(CssComputed(got.s, got.cx, LayoutTarget(node), SkipSizes[axis]), N("auto"))
      IsLost(node) == IF got.cx = Absent THEN FALSE ELSE ~(Asks(node, 1) \/ Asks(node, 2))
      others == SelectSeq(sizers, LAMBDA node : IsHere(node) /\ node \notin Range(now))
      lost == SelectSeq(others, IsLost)
      kept == SelectSeq(sizers, LAMBDA node : node \notin Range(now) /\ node \notin Range(lost))
      cleared == WebFold(LAMBDA acc, node : SetSlots(acc, node, [remembered |-> Absent]), got.s, lost)
      tried == FallKept(got.s, got, doc)
  IN IF now = <<>> /\ sizers = <<>> THEN tried ELSE WebFold(LAMBDA acc, node : SkipRemember(acc, got, node), SetWebState(cleared, [sizers |-> kept \o now, tries |-> WebState(tried).tries]), now)
\* An element that left its document has no style that asks to remember.
SkipParted(s) ==
  LET gone == SelectSeq(WebState(s).sizers, LAMBDA node : ~WebIsConnected(s, node))
  IN IF gone = <<>> THEN s ELSE WebFold(LAMBDA acc, node : SetSlots(acc, node, [remembered |-> Absent]), SetWebState(s, [sizers |-> SelectSeq(WebState(s).sizers, LAMBDA node : WebIsConnected(s, node))]), gone)
\* Tells an element of whether it's relevant to the user, once that has changed.
SkipNote(s, node, isNew) ==
  LET isNow == WebSlotOr(s, node, "isNear", FALSE) \/ SkipIsUsed(s, node) IN
  IF ~isNew /\ isNow = WebSlotOr(s, node, "isRelevant", FALSE) THEN s ELSE SkipTell(SetSlots(s, node, [isRelevant |-> isNow]), node, ~isNow)
\* Scrolling to a node makes what holds it relevant at once, until a frame finds it away from the viewport.
\* https://github.com/w3c/csswg-drafts/issues/9337
SkipOpened(s, node) ==
  LET got == ViewOf(s, node)
      ups == IF got.cx = Absent THEN {} ELSE IF got.cx.skippers = <<>> THEN {} ELSE Range(LayoutUps(got.s, node))
      skipped == IF ups = {} THEN <<>> ELSE SelectSeq(got.cx.skippers, LAMBDA one : one \in ups /\ SkipOf(LayoutValues(got, one), N("-skips")) = "auto")
      Open(acc, one) == LET near == SetSlots(acc, one, [isNear |-> TRUE, isClose |-> TRUE]) IN IF one \in Range(WebState(acc).skippers) THEN SkipNote(near, one, FALSE) ELSE near
  IN IF skipped = <<>> \/ SkipAt(got, node) = "hidden" THEN got ELSE ViewOf(WebFrameLater(WebUnstyled(WebFold(Open, got.s, skipped))), node)
\* Applies what the last frame found of the elements that it knew (update content relevancy for a document).
SkipTurn(s) ==
  LET Turn(acc, node) ==
        LET isClose == WebSlotOr(acc, node, "isClose", FALSE) IN SkipNote(IF isClose = WebSlotOr(acc, node, "isNear", FALSE) THEN acc ELSE WebUnstyled(SetSlots(acc, node, [isNear |-> isClose])), node, FALSE)
  IN WebFold(Turn, s, SelectSeq(WebState(s).skippers, LAMBDA node : WebIsConnected(s, node)))
\* Finds how near the elements are. What is found first for one takes effect at once, and may show others (HTML §8.1.7.3).
SkipLook(s) == IF ~WebState(s).hasSkips THEN s ELSE SkipSent(WebFold(LAMBDA acc, doc : WebInPage(acc, WebPageOf(acc, doc), LAMBDA t : [s |-> SkipFind(t, doc)]).s, SkipParted(s), MotionDocuments(s)))
SkipFind(s, doc) ==
  LET got == ViewOf(s, doc)
      now == IF got.cx = Absent THEN <<>> ELSE got.cx.skippers
      state == WebState(got.s)
      IsHere(node) == O(got.s, node).slots.doc = doc
      known == Range(SelectSeq(state.skippers, IsHere))
      Forget(acc, node) == SetSlots(acc, node, [isRelevant |-> FALSE, isNear |-> FALSE, isClose |-> FALSE])
      gone == SelectSeq(state.skippers, LAMBDA node : IsHere(node) /\ node \notin Range(now))
      left == WebFold(Forget, SetWebState(got.s, [skippers |-> SelectSeq(state.skippers, LAMBDA node : ~IsHere(node)) \o now]), gone)
      Find(acc, node) ==
        LET isClose == SkipIsClose(got, node)
            isShown == SkipOf(LayoutValues(got, node), N("-skips")) = "kept"
            noted == SetSlots(acc.s, node, [isClose |-> isClose])
        IN IF node \notin known THEN [s |-> SkipNote(SetSlots(noted, node, [isNear |-> isClose]), node, TRUE), isAgain |-> acc.isAgain \/ (isClose /\ ~isShown), isLate |-> acc.isLate]
           ELSE [acc EXCEPT !.s = noted, !.isLate = @ \/ isClose # WebSlotOr(noted, node, "isNear", FALSE) \/ isShown # WebSlotOr(noted, node, "isRelevant", FALSE)]
      found == WebFold(Find, [s |-> left, isAgain |-> FALSE, isLate |-> FALSE], now)
  IN IF found.isAgain THEN SkipFind(WebUnstyled(found.s), doc) ELSE IF found.isLate THEN SkipSized(WebFrameLater(found.s), doc) ELSE SkipSized(found.s, doc)
