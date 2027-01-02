\* Focus (HTML §6.6). The agent's focused is the element whose document's focused area it is, or
\* Null for the viewport, and focusWay whether :focus-visible matches it. The agent's front is the
\* top page whose window has the system focus, or 0.
WebFlatParent(s, node) ==
  LET slot == WebLink(s, node, "assigned")
      parent == WebLink(s, node, "parent")
  IN IF slot # Null THEN slot ELSE IF WebIsShadowRoot(s, node) THEN O(s, node).slots.host ELSE parent
\* Whether an element is being rendered. An SVG one also is only where SVG draws it.
WebIsRendered(s, element) == WebHasRendering(s, element, FALSE)
\* The same, or else, where isDelegating, whether it delegates its rendering to its children (§15.1).
WebHasRendering(s, element, isDelegating) ==
  LET target == LayoutTarget(element)
      ready == CssReady(s, element)
  IN IF ~WebIsActive(s, WebRootHost(s, element)) \/ ~CssHasStyle(s, target) THEN FALSE ELSE (IF isDelegating THEN CssIsShown(ready.s, ready.cx, target) ELSE CssHasBox(ready.s, ready.cx, target)) /\ ShapeIsPlaced(s, element)
ShapeIsPlaced(s, node) ==
  LET local == ShapeLocal(s, node) IN local = <<>> \/ ((local \in ShapeDrawn \/ local \in ShapeSpans) /\ ShapeIsPlaced(s, WebFlatParent(s, node)))
\* Whether a node is inert (HTML §6.3): outside the dialog that blocks its document, or under an inert attribute, which such a dialog escapes.
WebIsInert(s, node) ==
  LET blocker == WebBlocker(s, node) IN
  IF node = Null THEN FALSE ELSE (IF blocker = Null THEN FALSE ELSE ~WebIsFlatWithin(s, node, blocker)) \/ WebIsInertUnder(s, node, blocker)
WebIsInertUnder(s, node, blocker) ==
  IF node = Null THEN FALSE
  ELSE (WebIs(s, node, "HTMLElement") /\ WebAttrAt(s, node, Null, N("inert")) # 0) \/ (node # blocker /\ WebIsInertUnder(s, WebFlatParent(s, node), blocker))
WebIsEditingHost(s, element) ==
  LET word == WebAttrOrAbsent(s, element, N("contenteditable"))
      isMarked == IF word = Absent THEN FALSE ELSE WebLower(word) \in {<<>>, N("true"), N("plaintext-only")}
  IN WebIs(s, element, "HTMLElement") /\ (ScribeOf(s, element) # Null \/ isMarked)
WebIsFocusable(s, element) ==
  LET text == WebAttrOrAbsent(s, element, N("tabindex"))
      isIndexed == text # Absent /\ LET n == WebParseInteger(text) IN n # Absent /\ n.k = "int"
      isNative == CASE WebIsLink(s, element) -> WebLinkHref(s, element) # Absent
                    [] WebIsHtml(s, element, {N("input")}) -> WebLower(WebAttrOr(s, element, N("type"), N("text"))) # N("hidden")
                    [] WebIsHtml(s, element, {N("button"), N("select"), N("textarea"), N("iframe"), N("dialog")} \cup GateNames) \/ CaptureIsButton(s, element) -> TRUE
                    [] WebIsHtml(s, element, {N("object"), N("embed")}) -> WebFrameOf(s, element) # 0
                    [] WebIsHtml(s, element, {N("summary")}) -> Val(HTMLOrSVGOrMathMLElement_get_tabIndex(s, element)) = IntV(0)
                    [] OTHER -> WebIsEditingHost(s, element)
  IN (isIndexed \/ isNative) /\ ~WebIsDisabled(s, element) /\ (IF WebIsHtml(s, element, {N("area")}) THEN MapIsShown(s, element) ELSE WebHasRendering(s, element, TRUE)) /\ ~WebIsInert(s, element) /\ (WebIsHtml(s, element, {N("area")}) \/ FocusIsVisible(s, element))
FocusIsVisible(s, element) == LET ready == CssReady(s, element) IN CssComputed(ready.s, ready.cx, LayoutTarget(element), N("visibility")) = N("visible") /\ SkipStyled(ready.s, ready.cx, LayoutTarget(element)) # "hidden"
\* Whether an element has a region that a user can scroll, which only a script or a driver focuses (§6.6.2).
FocusScrolls(s, element) ==
  LET ready == CssReady(s, element)
      Asks(name) == CssComputed(ready.s, ready.cx, LayoutTarget(element), name) \in {N("auto"), N("scroll")}
      got == ViewOf(s, element)
      own == SelectSeq(got.own, LAMBDA one : one.k = "box")
  IN IF ~WebIsRendered(s, element) \/ WebIsInert(s, element) THEN FALSE ELSE IF ~(Asks(N("overflow-x")) \/ Asks(N("overflow-y"))) THEN FALSE
     ELSE IF own = <<>> THEN FALSE ELSE own[1].range[1] # own[1].range[3] \/ own[1].range[2] # own[1].range[4]
\* The focusable area of an element (§6.6.4), which a shadow host may delegate, or Null.
WebDelegates(s, element) == LET shadow == WebShadowOf(s, element) IN shadow # Null /\ O(s, shadow).slots.delegates = True
WebFocusArea(s, element) ==
  LET shadow == WebShadowOf(s, element) IN
  IF WebDelegates(s, element) THEN IF WebFocusedOf(s, element) # Null /\ WebIsIncludingAncestor(s, shadow, WebFocusedOf(s, element)) THEN WebFocusedOf(s, element) ELSE WebFocusDelegate(s, shadow)
  ELSE IF WebIsFocusable(s, element) THEN element ELSE Null
WebFocusDelegate(s, shadow) ==
  LET nodes == SelectSeq(WebInclusiveDescendants(s, shadow), LAMBDA x : WebIs(s, x, "Element"))
      marked == SelectSeq(nodes, LAMBDA x : WebAttrAt(s, x, Null, N("autofocus")) # 0 /\ WebFocusArea(s, x) # Null)
      areas == SelectSeq(nodes, LAMBDA x : WebFocusArea(s, x) # Null)
  IN IF marked # <<>> THEN WebFocusArea(s, marked[1]) ELSE IF areas # <<>> THEN WebFocusArea(s, areas[1]) ELSE Null

WebFireFocus(s, target, type, related, bubbles) ==
  WebFireWith(s, target, "FocusEvent", type, [relatedTarget |-> related, bubbles |-> bubbles, composed |-> True, view |-> Intrinsic(s, "GlobalObject")]).s
\* A focus chain (§6.6.4) is of entries [id, node], from what has the focus out to the top page, whose node is Null for a page's document.
FocusAbove(s, id) ==
  LET container == WebPageAt(s, id).container
      outer == IF container = Null THEN 0 ELSE WebPageOfNode(s, container)
  IN <<[id |-> id, node |-> Null]>> \o (IF outer = 0 THEN <<>> ELSE <<[id |-> outer, node |-> container]>> \o FocusAbove(s, outer))
FocusChain(s, id, node) == (IF node = Null THEN <<>> ELSE <<[id |-> id, node |-> node]>>) \o FocusAbove(s, id)
FocusNow(s, top) == IF top = 0 THEN <<>> ELSE LET at == UserFocus(s, top) IN FocusChain(s, at.id, at.focused)
FocusOuter(chain) == IF chain = <<>> THEN Null ELSE chain[Len(chain)].node
\* Tells the entries of a chain that they lose the focus, or that they get it. Those who listen may move it meanwhile, which ends that.
FocusBlurred(s, chain, to) ==
  LET Tell(acc, i) ==
        LET entry == chain[i]
            related == IF i = Len(chain) /\ entry.node # Null THEN to ELSE Null
            Blur(t) == [s |-> IF entry.node = Null THEN WebFireFocus(t, WebWindowAt(t, entry.id), N("blur"), Null, False)
                              ELSE WebFireFocus(WebFireFocus(FieldRewound(WebChangeOnBlur(t, entry.node), entry.node), entry.node, N("blur"), related, False), entry.node, N("focusout"), related, True)]
        IN IF WebPageAt(acc, entry.id).isClosed THEN acc ELSE WebInPage(acc, entry.id, Blur).s
  IN WebFold(Tell, s, [i \in DOMAIN chain |-> i] \o <<>>)
FocusGained(s, chain, top, from) ==
  LET Tell(acc, i) ==
        LET entry == chain[Len(chain) + 1 - i]
            related == IF i = 1 /\ entry.node # Null THEN from ELSE Null
            placed == IF entry.node = Null THEN acc.s ELSE SetWebPageAt(acc.s, entry.id, [focused |-> entry.node])
            now == FocusNow(placed, top)
            HasLeft(t) == WebPageAt(t, entry.id).isClosed \/ FocusNow(t, top) # now
            Focus(t) ==
              LET told == WebFireFocus(t, IF entry.node = Null THEN WebWindowAt(t, entry.id) ELSE entry.node, N("focus"), related, False)
              IN [s |-> IF entry.node = Null \/ HasLeft(told) THEN told ELSE WebFireFocus(told, entry.node, N("focusin"), related, True)]
            done == WebInPage(placed, entry.id, Focus).s
        IN IF acc.isOver THEN acc ELSE [s |-> done, isOver |-> HasLeft(done)]
  IN WebFold(Tell, [s |-> s, isOver |-> FALSE], [i \in DOMAIN chain |-> i] \o <<>>).s
\* Moves the focus to an element of the current page, or to its viewport for Null, with the focus update steps, and with focusout and
\* focusin as browsers order them (UI Events §3.3.2). A window without the system focus hears of none of it.
WebMoveFocus(s, to) ==
  LET id == s.realmId
      top == WebTopPage(s, id)
      was == FocusNow(s, top)
      goal == FocusChain(s, id, to)
      least == LayoutMin(Len(was), Len(goal))
      same == CHOOSE k \in 0..least : (\A i \in 0..(k - 1) : was[Len(was) - i] = goal[Len(goal) - i]) /\ (k = least \/ (IF k = least THEN TRUE ELSE was[Len(was) - k] # goal[Len(goal) - k]))
      old == SubSeq(was, 1, Len(was) - same)
      new == SubSeq(goal, 1, Len(goal) - same)
      nav == NaviOf(s)
      noted == IF nav = Null THEN s ELSE NaviSet(s, nav, [isFocusMoved |-> TRUE])
      turn == WebNextId(noted)
      Turned(acc, entry) == IF entry.node = Null THEN SetWebPageAt(acc, entry.id, [focusedAt |-> turn.v]) ELSE acc
      cleared == WebFold(LAMBDA acc, entry : SetWebPageAt(acc, entry.id, [focused |-> Null]), SetWebState(SkipStale(WebFold(Turned, turn.s, goal)), [isFocusing |-> TRUE]), old)
      freed == IF was = <<>> THEN cleared ELSE IF goal = <<>> THEN DeedsUnkeyed(cleared, was[1].id) ELSE IF was[1].id # goal[1].id THEN DeedsUnkeyed(cleared, was[1].id) ELSE cleared
      blurred == FocusBlurred(freed, old, FocusOuter(new))
      quiet == WebFold(LAMBDA acc, entry : IF entry.node = Null THEN acc ELSE SetWebPageAt(acc, entry.id, [focused |-> entry.node]), cleared, new)
  IN IF was = goal THEN s ELSE IF WebState(s).front # top THEN SkipStale(quiet)
     ELSE IF FocusNow(blurred, top) # SubSeq(was, Len(old) + 1, Len(was)) \/ WebPageAt(blurred, id).isClosed \/ (to # Null /\ ~WebIsConnected(blurred, to)) THEN blurred ELSE ClipSeen(FocusGained(blurred, new, top, FocusOuter(old)))
\* Gives the system focus to a window, or to none for 0.
FocusFront(s, top) ==
  LET front == WebState(s).front
      left == IF front = 0 THEN s ELSE IF WebPageAt(s, front).isClosed THEN s ELSE WebFold(DeedsReset, FocusBlurred(s, FocusNow(s, front), Null), UserPagesIn(s, front))
      turn == WebNextId(left)
      moved == IF top = 0 THEN SetWebState(left, [front |-> 0]) ELSE SetWebPageAt(SetWebState(turn.s, [front |-> top]), top, [focusedAt |-> turn.v])
  IN IF front = top THEN s ELSE IF top = 0 THEN moved ELSE IF WebPageAt(moved, top).isClosed THEN moved ELSE CaptureWake(ClipSeen(FocusGained(moved, FocusNow(moved, top), top, Null)))
\* The window that comes to the front as one closes: its opener's, or the last one that is open.
FocusBehind(s, gone) ==
  LET opener == WebPageAt(s, gone).opener
      from == IF opener = Null THEN 0 ELSE WebPageOf(s, opener)
      opens == SelectSeq([id \in DOMAIN s.realms |-> id] \o <<>>, LAMBDA id : LET page == WebPageAt(s, id) IN ~page.isClosed /\ page.worker = Absent /\ page.container = Null /\ page.portalled = "none")
      next == IF from # 0 /\ (IF from = 0 THEN FALSE ELSE ~WebPageAt(s, from).isClosed) THEN WebTopPage(s, from) ELSE IF opens = <<>> THEN 0 ELSE opens[Len(opens)]
  IN IF WebState(s).front # gone THEN s ELSE IF next = 0 THEN SetWebState(s, [front |-> 0]) ELSE FocusSoon(s, next)
FocusSoon(s, top) == WebInPage(s, top, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "front", top |-> top])).s
\* The allow focus steps (HTML §6.6.6): whether a page may move the focus.
FocusMay(s, id) == id = 0 \/ (IF id = 0 THEN TRUE ELSE UserIsActive(s, id) \/ PolicyAllows(s, id, N("focus-without-user-activation")))
HTMLOrSVGOrMathMLElement_focus(s, this, a) ==
  LET control == IF WebIsHtml(s, this, {N("label")}) THEN WebLabeled(s, this) ELSE Null
      \* A label that can't have the focus gives it to its control, as in every browser.
      target == IF control # Null /\ WebFocusArea(s, this) = Null THEN control ELSE this
  IN IF FocusMay(s, WebPageOfNode(s, this)) THEN WebInPage(s, WebPageOfNode(s, this), LAMBDA t : WebFocusOn(t, target, a)) ELSE Ok(s, Undefined)
\* What has the focus already neither moves it nor scrolls (https://html.spec.whatwg.org/multipage/interaction.html#focusing-steps).
WebFocusOn(s, this, a) ==
  LET isRoot == WebIsActive(s, WebRootHost(s, this)) /\ this = WebDocumentElement(s, O(s, this).slots.doc) /\ WebFocusArea(s, this) = Null
      area == IF WebIsActive(s, WebRootHost(s, this)) THEN IF WebFocusArea(s, this) # Null \/ WebDelegates(s, this) THEN WebFocusArea(s, this) ELSE IF FocusScrolls(s, this) THEN this ELSE Null ELSE Null
      isHeld == (isRoot \/ area # Null) /\ FocusNow(s, WebTopPage(s, s.realmId)) = FocusChain(s, s.realmId, IF isRoot THEN Null ELSE area)
      way == IF "focusVisible" \in DOMAIN a[1] THEN IF a[1]["focusVisible"] = False THEN "hidden" ELSE "shown" ELSE IF WebState(s).isPointed THEN "plain" ELSE "shown"
      frame == IF area = Null THEN 0 ELSE WebFrameOf(s, area)
      noted == SetWebPage(SetWebState(s, [focusWay |-> way]), [startAt |-> area])
      isStill == IF "preventScroll" \in DOMAIN a[1] THEN a[1]["preventScroll"] = True ELSE FALSE
      Shown(state) == IF isStill \/ (~isRoot /\ WebPage(state).focused # area) THEN state ELSE
        LET how == [block |-> "center", inline |-> "center", behavior |-> N("auto"), isNearest |-> FALSE]
            shown == ViewShow(state, IF isRoot THEN this ELSE area, how).s
        IN IF isRoot THEN shown ELSE IF EditIsText(shown, area) THEN FieldShown(shown, area, [how EXCEPT !.isNearest = TRUE]) ELSE shown
  IN Ok(IF isHeld \/ (~isRoot /\ area = Null) THEN s ELSE IF isRoot THEN Shown(WebMoveFocus(SetWebPage(s, [startAt |-> Null]), Null))
        ELSE IF frame # 0 THEN Shown(WebInPage(noted, frame, LAMBDA t : [s |-> WebMoveFocus(t, Null)]).s) ELSE WebFocusSelects(Shown(WebMoveFocus(noted, area)), area), Undefined)
\* Where the selection goes as a script focuses what takes text: before a text control, or to the start of an editing host's text.
WebFocusSelects(s, area) ==
  LET doc == O(s, area).slots.doc
      selected == WebPage(s).selected
      isHost == WebIsEditingHost(s, area)
      isWithin == IF selected = Null THEN FALSE ELSE WebIsInclusiveAncestor(s, area, O(s, selected).slots.start.node)
      texts == SelectSeq(WebDescendants(s, area), LAMBDA node : WebIs(s, node, "Text"))
      selection == WebSelection(s)
      point == IF ~isHost THEN <<O(s, area).slots.parent, IntV(WebIndex(s, area))>> ELSE IF texts = <<>> THEN <<area, IntV(0)>> ELSE <<texts[1], IntV(0)>>
  IN IF WebPage(s).focused # area \/ (~isHost /\ ~EditIsText(s, area)) \/ (isHost /\ isWithin) \/ WebRoot(s, area) # doc THEN s ELSE SetUser(Selection_collapse(selection.s, Val(selection), point).s, [isSelecting |-> FALSE])
HTMLOrSVGOrMathMLElement_blur(s, this, a) == WebInPage(s, WebPageOfNode(s, this), LAMBDA t : WebBlurOn(t, this))
WebBlurOn(s, this) ==
  LET from == WebPage(s).focused
      isMine == from # Null /\ (from = this \/ (WebDelegates(s, this) /\ WebIsIncludingAncestor(s, WebShadowOf(s, this), from)))
  IN Ok(IF isMine THEN WebInPage(s, WebTopPage(s, s.realmId), LAMBDA t : [s |-> WebMoveFocus(t, Null)]).s ELSE s, Undefined)
\* Whether a script may bring a window to the front, as in Chromium: that of its opener, or one that the user acted on.
FocusMayRaise(s, id) ==
  LET from == WebCallingPage(s)
      opener == WebPageAt(s, id).opener
  IN UserIsActive(s, from) \/ (IF opener = Null THEN FALSE ELSE WebPageOf(s, opener) = from)
Window_focus(s, this, a) ==
  LET id == WebPageOf(s, this)
      top == WebTopPage(s, id)
      moved == IF \E entry \in Range(FocusNow(s, top)) : entry.id = id THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> WebMoveFocus(t, Null)]).s
      dock == DockOf(s, id)
      isCalled == IF dock = 0 THEN FALSE ELSE UserIsActive(s, dock)
  IN Ok(IF WebPageAt(s, id).isClosed THEN s ELSE IF isCalled THEN FocusSoon(UserConsume(moved, dock), id) ELSE IF ~FocusMay(s, id) THEN s ELSE IF top # id \/ WebState(s).front = id THEN moved ELSE IF FocusMayRaise(s, id) THEN FocusSoon(moved, id) ELSE moved, Undefined)
Window_blur(s, this, a) == Ok(s, Undefined)
Document_hasFocus(s, this, a) ==
  LET id == WebPageOf(s, this) IN Ok(s, Bool(id # 0 /\ WebIsActive(s, this) /\ (\E entry \in Range(FocusNow(s, WebState(s).front)) : entry.id = id)))
\* What focus fixes up in a frame: a page whose focused element can't have the focus any longer gives it to its viewport
\* (https://html.spec.whatwg.org/multipage/webappapis.html#update-the-rendering).
FocusFixed(s) ==
  LET IsLost(id) == LET page == WebPageAt(s, id) IN IF page.isClosed \/ page.focused = Null THEN FALSE ELSE ~WebIsFocusable(s, page.focused) /\ ~FocusIsSummed(s, page.focused) /\ ~FocusScrolls(s, page.focused)
      lost == SelectSeq([id \in DOMAIN s.realms |-> id] \o <<>>, IsLost)
      Fixed(acc, id) ==
        IF \E entry \in Range(FocusNow(acc, WebTopPage(acc, id))) : entry.id = id THEN WebInPage(acc, id, LAMBDA t : [s |-> WebMoveFocus(t, Null)]).s ELSE SetWebPageAt(acc, id, [focused |-> Null])
  IN IF WebState(s).isFocusing THEN WebFold(Fixed, s, lost) ELSE s
\* The focus of a page whose focused element left it, which no event tells of.
WebFocusRemoved(s, node) ==
  LET id == IF WebPageOfNode(s, node) = 0 THEN s.realmId ELSE WebPageOfNode(s, node)
      focused == WebPageAt(s, id).focused
  IN IF focused = Null THEN s ELSE IF WebIsIncludingAncestor(s, node, focused) THEN SetWebPageAt(s, id, [focused |-> Null]) ELSE s
DocumentOrShadowRoot_get_activeElement(s, this) ==
  LET focused == WebFocusedOf(s, this)
      found == IF focused = Null \/ (this # O(s, this).slots.doc /\ ~WebIsShadowRoot(s, this)) THEN Null ELSE WebRetarget(s, focused, this)
      body == WebBody(s, this)
  IN Ok(s, IF found # Null /\ WebRoot(s, found) = this THEN found
           ELSE IF WebIsShadowRoot(s, this) THEN Null ELSE IF body # Null THEN body ELSE WebDocumentElement(s, this))
\* Whether :focus matches an element: the focused one, or a host whose shadow tree has it.
WebFocusedOf(s, node) == LET id == WebPageOfNode(s, node) IN IF id = 0 THEN Null ELSE WebPageAt(s, id).focused
WebMatchesFocus(s, node) ==
  LET focused == WebFocusedOf(s, node) IN
  focused # Null /\ (focused = node \/ (WebShadowOf(s, node) # Null /\ WebIsIncludingAncestor(s, WebShadowOf(s, node), focused)))
\* Whether the focus is on an element and shown. An element that a press focused shows it only where keys type into it (HTML §6.6.4).
FocusTakesKeys(s, node) ==
  EditIsText(s, node) \/ WebIsEditingHost(s, node) \/ (IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in WebDateTypes \cup {N("datetime-local")} ELSE FALSE)
FocusIsShown(s, node) ==
  LET way == WebState(s).focusWay IN WebFocusedOf(s, node) = node /\ way # "hidden" /\ (way = "shown" \/ FocusTakesKeys(s, node))
\* Shows where the focus is once keys are used.
FocusKeyed(s) == IF WebState(s).focusWay = "shown" /\ ~WebState(s).isPointed THEN s ELSE SetWebState(WebUnstyled(s), [focusWay |-> "shown", isPointed |-> FALSE])
WebHoldsFocus(s, node) == WebFocusedOf(s, node) # Null /\ WebHoldsFlat(s, node, WebFocusedOf(s, node))
WebHoldsFlat(s, node, below) == IF below = Null THEN FALSE ELSE below = node \/ (~LayoutIsTop(s, below) /\ ~WebIsUnslotted(s, below) /\ WebHoldsFlat(s, node, WebFlatParent(s, below)))
\* Whether a shadow host's child has no slot, so that the flat tree leaves it out.
WebIsUnslotted(s, node) ==
  LET parent == WebLink(s, node, "parent") IN IF parent = Null \/ WebLink(s, node, "assigned") # Null THEN FALSE ELSE WebShadowOf(s, parent) # Null

\* innerText and outerText (HTML §3.2.7).
HTMLElement_get_innerText(s, this) ==
  IF WebIsRendered(s, this) THEN TextRendered(s, this) ELSE Node_get_textContent(s, this)
HTMLElement_get_outerText(s, this) == HTMLElement_get_innerText(s, this)
WebLinesOf(s, doc, units, fragment) ==
  LET end == WebFirstOf(units, {10, 13}, 1)
      text == WebNewText(s, doc, SubSeq(units, 1, end - 1))
      s1 == IF end = 1 THEN s ELSE WebInsert(text.s, text.v, fragment, Null)
      next == IF end < Len(units) /\ units[end] = 13 /\ units[end + 1] = 10 THEN end + 2 ELSE end + 1
      break == WebNewElement(s1, doc, WebHtmlNamespace, Null, N("br"))
  IN IF end > Len(units) THEN s1 ELSE WebLinesOf(WebInsert(break.s, break.v, fragment, Null), doc, SubSeq(units, next, Len(units)), fragment)
WebFirstOf(units, set, i) == IF i > Len(units) THEN i ELSE IF units[i] \in set THEN i ELSE WebFirstOf(units, set, i + 1)
WebTextFragment(s, doc, units) ==
  LET fragment == WebNewNode(s, "DocumentFragment", doc, <<>>) IN [s |-> WebLinesOf(fragment.s, doc, units, fragment.v), v |-> fragment.v]
HTMLElement_set_innerText(s, this, v) ==
  LET fragment == WebTextFragment(s, O(s, this).slots.doc, v.value) IN Ok(WebReplaceAll(fragment.s, fragment.v, this), Undefined)
HTMLElement_set_outerText(s, this, v) ==
  LET parent == WebLink(s, this, "parent")
      next == WebLink(s, this, "next")
      previous == WebLink(s, this, "prev")
      doc == O(s, this).slots.doc
      fragment == WebTextFragment(s, doc, v.value)
      empty == WebNewText(fragment.s, doc, <<>>)
      filled == IF WebLink(fragment.s, fragment.v, "first") = Null THEN WebInsert(empty.s, empty.v, fragment.v, Null) ELSE fragment.s
      r == Node_replaceChild(filled, parent, <<fragment.v, this>>)
      s1 == IF next = Null THEN r.s ELSE WebMergeNext(r.s, WebLink(r.s, next, "prev"))
  IN IF parent = Null THEN WebThrow(s, "NoModificationAllowedError") ELSE IF IsAbrupt(r) THEN r
     ELSE Ok(IF previous = Null THEN s1 ELSE WebMergeNext(s1, previous), Undefined)
WebMergeNext(s, node) ==
  LET next == IF node = Null THEN Null ELSE WebLink(s, node, "next") IN
  IF next = Null THEN s ELSE IF ~WebIs(s, node, "Text") \/ ~WebIs(s, next, "Text") THEN s
  ELSE WebRemove(WebReplaceData(s, node, Len(O(s, node).slots.data), 0, O(s, next).slots.data).s, next)

\* insertAdjacentElement and insertAdjacentText (DOM §4.9).
WebInsertAdjacent(s, this, where, node) ==
  LET place == WebLower(where)
      parent == WebLink(s, this, "parent")
  IN CASE place = N("beforebegin") -> IF parent = Null THEN Ok(s, Null) ELSE WebPreInsert(s, node, parent, this)
       [] place = N("afterbegin") -> WebPreInsert(s, node, this, WebLink(s, this, "first"))
       [] place = N("beforeend") -> WebPreInsert(s, node, this, Null)
       [] place = N("afterend") -> IF parent = Null THEN Ok(s, Null) ELSE WebPreInsert(s, node, parent, WebLink(s, this, "next"))
       [] OTHER -> WebThrow(s, "SyntaxError")
Element_insertAdjacentElement(s, this, a) == WebInsertAdjacent(s, this, a[1].value, a[2])
Element_insertAdjacentText(s, this, a) ==
  LET text == WebNewText(s, O(s, this).slots.doc, a[2].value)
      r == WebInsertAdjacent(text.s, this, a[1].value, text.v)
  IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)
