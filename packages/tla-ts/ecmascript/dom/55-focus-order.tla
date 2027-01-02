\* Sequential focus navigation (HTML §6.6.3 and §6.6.4). A scope is what an owner's tabindexes order: a document, a shadow tree, a slot, or
\* the popovers that an element showed.
FocusShownBy(s, element) == SelectSeq(WebTopLayer(s, O(s, element).slots.doc), LAMBDA one : WebIsShowing(s, one) /\ WebSlotOr(s, one, "trigger", Null) = element)
FocusIsOwned(s, node) == WebState(s).hasOverlays /\ WebIs(s, node, "HTMLElement") /\ WebIsShowing(s, node) /\ WebSlotOr(s, node, "trigger", Null) # Null
FocusIsSlot(s, node) == WebIsSlot(s, node) /\ WebIsShadowRoot(s, WebRoot(s, node))
FocusWalk(s, nodes) ==
  ConcatMap(nodes, LAMBDA node : IF ~WebIs(s, node, "Element") THEN <<>> ELSE IF FocusIsOwned(s, node) THEN <<>> ELSE <<node>> \o (IF WebShadowOf(s, node) # Null \/ FocusIsSlot(s, node) THEN <<>> ELSE FocusWalk(s, WebChildren(s, node))))
FocusInner(s, node) ==
  LET held == IF ~FocusIsSlot(s, node) THEN <<>> ELSE IF WebSlotNodes(s, node) = <<>> THEN WebChildren(s, node) ELSE WebSlotNodes(s, node)
      shown == IF WebState(s).hasOverlays THEN FocusShownBy(s, node) ELSE <<>>
      Whole(one) == <<one>> \o (IF WebShadowOf(s, one) # Null THEN <<>> ELSE FocusWalk(s, WebChildren(s, one)))
  IN (IF WebShadowOf(s, node) # Null THEN FocusFlat(s, FocusWalk(s, WebChildren(s, WebShadowOf(s, node)))) ELSE FocusFlat(s, FocusWalk(s, held)))
     \o ConcatMap(shown, LAMBDA one : FocusFlat(s, Whole(one)))
\* Whether a details element has the summary that HTML makes for one without its own, whose focus is then its host's (§15.5.5).
FocusIsSummed(s, element) == IF WebIsHtml(s, element, {N("details")}) THEN WebIsRendered(s, element) /\ ~(\E kid \in Range(WebChildren(s, element)) : WebIsHtml(s, kid, {N("summary")})) ELSE FALSE
FocusFlat(s, elements) ==
  LET index == [i \in DOMAIN elements |-> NumToInt(WebTabIndex(s, elements[i]))] \o <<>>
      above == SortNumbers({index[i] : i \in {k \in DOMAIN index : index[k] > 0}})
      Of(n) == ConcatMap([i \in DOMAIN elements |-> i] \o <<>>, LAMBDA i : IF index[i] = n THEN <<elements[i]>> ELSE <<>>)
      IsMuted(element) == WebIsHtml(s, element, {N("dialog")}) /\ WebAttrOrAbsent(s, element, N("tabindex")) = Absent /\ ~WebIsEditingHost(s, element)
      IsArea(element) == ~WebDelegates(s, element) /\ ~IsMuted(element) /\ (WebIsFocusable(s, element) \/ FocusIsSummed(s, element))
  IN ConcatMap(ConcatMap(above, Of) \o Of(0), LAMBDA element : (IF IsArea(element) THEN <<element>> ELSE <<>>) \o FocusInner(s, element))
FocusOrder(s, doc) == FocusFlat(s, FocusWalk(s, WebChildren(s, doc)))
\* Whether the Tab key stops at an element of the order. A group of radio buttons has one stop, its checked button or else, from outside, its first.
FocusIsStop(s, order, start, element) ==
  LET group == IF WebIsRadio(s, element) THEN <<element>> \o WebRadioGroup(s, element) ELSE <<element>>
      areas == SelectSeq(order, LAMBDA one : one \in Range(group))
      checked == SelectSeq(areas, LAMBDA one : WebFlag(s, one, "isChecked"))
  IN Len(group) = 1 \/ (IF checked = <<>> THEN start \notin Range(group) /\ element = areas[1] ELSE element = checked[1])
\* The first or the last area after a start, or that of the whole document where the start is Null. It is [id, area], whose area is Null where
\* there is none, and goes into the frames that it meets.
FocusSearch(s, id, start, isForward) ==
  LET doc == WebPageAt(s, id).document
      order == FocusOrder(s, doc)
      at == WebIndexIn(order, start)
      all == WebIncludingDescendants(s, doc)
      from == WebIndexIn(all, start)
      Beyond(element) == LET here == WebIndexIn(all, element) IN IF isForward THEN here > from ELSE here < from
      later == SelectSeq(IF start = Null THEN order ELSE IF at # 0 THEN IF isForward THEN SubSeq(order, at + 1, Len(order)) ELSE SubSeq(order, 1, at - 1) ELSE SelectSeq(order, Beyond), LAMBDA one : FocusIsStop(s, order, start, one))
      Nearer(acc, element) == IF acc = Null THEN element ELSE IF (WebIndexIn(all, element) < WebIndexIn(all, acc)) = isForward THEN element ELSE acc
      found == IF later = <<>> THEN Null ELSE IF start # Null /\ at = 0 THEN WebFold(Nearer, Null, later) ELSE later[IF isForward THEN 1 ELSE Len(later)]
      frame == IF found = Null THEN 0 ELSE WebFrameOf(s, found)
      inner == FocusSearch(s, frame, Null, isForward)
  IN IF frame = 0 THEN [id |-> id, area |-> found] ELSE IF inner.area # Null THEN inner ELSE FocusSearch(s, id, found, isForward)
FocusFrom(s, id, start, isForward) ==
  LET found == FocusSearch(s, id, start, isForward)
      container == WebPageAt(s, id).container
  IN IF found.area # Null \/ container = Null THEN found ELSE FocusFrom(s, WebPageOfNode(s, container), container, isForward)
\* Focuses the target of a fragment, or the viewport where the target takes no focus, and starts the next step from it (HTML §7.4.6.4).
FocusMarked(s, target) ==
  LET area == WebFocusArea(s, target) IN NoteWebPage(IF area = WebPage(s).focused THEN s ELSE WebMoveFocus(s, area), [startAt |-> target])
\* Moves the focus as the Tab key does. After the last area the focus goes to the host's own controls, which a page sees as none.
FocusStep(s, isForward) ==
  LET page == WebPage(s)
      start == IF page.focused # Null THEN page.focused ELSE IF page.startAt = Null THEN Null ELSE IF WebIsConnected(s, page.startAt) THEN page.startAt ELSE Null
      found == FocusFrom(s, s.realmId, start, isForward)
      left == SetWebPage(s, [startAt |-> Null])
      Enter(t) == LET went == WebMoveFocus(SetWebState(t, [focusWay |-> "shown"]), found.area)
                      moved == IF WebPage(went).focused # found.area THEN went ELSE ViewShow(went, found.area, [block |-> "nearest", inline |-> "nearest", behavior |-> N("auto"), isNearest |-> FALSE]).s
                  IN
                  [s |-> IF WebIsHtml(t, found.area, {N("input")}) /\ EditIsText(t, found.area) /\ WebPage(moved).focused = found.area THEN EditSelect(moved, found.area, 0, Len(EditTextOf(t, found.area))) ELSE moved]
  IN IF found.area = Null THEN WebInPage(left, WebTopPage(s, s.realmId), LAMBDA t : [s |-> WebMoveFocus(t, Null)]).s ELSE WebInPage(left, found.id, Enter).s
\* The autofocus attribute (HTML §6.6.7), whose elements wait in the top page's autofocus for its next frame.
AutofocusNoted(s, element) ==
  LET id == WebPageOfNode(s, element)
      top == WebTopPage(s, id)
      page == WebPageAt(s, top)
      next == Append(SelectSeq(page.autofocus, LAMBDA one : one # element), element)
  IN IF id = 0 THEN s ELSE IF "scripts" \in WebPageAt(s, id).flags \/ ~FocusMay(s, id) \/ page.isAutofocused THEN s ELSE WebInPage(SetWebPageAt(s, top, [autofocus |-> next]), top, LAMBDA t : [s |-> WebFrameLater(t)]).s
AutofocusFlush(s, id) ==
  LET page == WebPageAt(s, id)
      element == page.autofocus[1]
      home == WebPageOfNode(s, element)
      rest == SetWebPageAt(s, id, [autofocus |-> Tail(page.autofocus)])
      docs == [i \in DOMAIN UserPagesAbove(s, home) |-> WebPageAt(s, UserPagesAbove(s, home)[i]).document] \o <<>>
      hasTarget == \E i \in DOMAIN docs : WebFlag(s, docs[i], "isIndicating")
      area == WebFocusArea(s, element)
      done == SetWebPageAt(s, id, [autofocus |-> <<>>, isAutofocused |-> TRUE])
  IN IF page.isAutofocused \/ page.autofocus = <<>> THEN s ELSE IF page.focused # Null \/ WebFlag(s, page.document, "isIndicating") THEN done
     ELSE IF (IF home = 0 THEN TRUE ELSE WebTopPage(s, home) # id) THEN AutofocusFlush(rest, id)
     ELSE IF SheetsWait(s, O(s, element).slots.doc, 0) > WebState(s).time THEN WebFrameLater(s) ELSE IF hasTarget \/ area = Null THEN AutofocusFlush(rest, id) ELSE WebInPage(done, WebPageOfNode(s, area), LAMBDA t : WebFocusOn(t, area, <<<<>>>>)).s
AutofocusRun(s) == WebFold(LAMBDA acc, id : IF WebPageAt(acc, id).autofocus = <<>> \/ WebPageAt(acc, id).isClosed THEN acc ELSE AutofocusFlush(acc, id), s, [i \in DOMAIN s.realms |-> i] \o <<>>)
\* The steps of the elements with an autofocus or an open attribute among nodes that enter a document.
WebConnectMarked(s, nodes) ==
  LET Marks(node, name) == \E i \in DOMAIN O(s, node).slots.attrs : O(s, node).slots.attrs[i].local = name /\ O(s, node).slots.attrs[i].ns = Null
      marked == SelectSeq(nodes, LAMBDA node : WebIs(s, node, "Element") /\ O(s, node).slots.attrs # <<>> /\ (Marks(node, N("autofocus")) \/ (WebIsHtml(s, node, {N("dialog")}) /\ Marks(node, N("open")))))
      Step(acc, node) ==
        LET opened == IF WebIsHtml(acc, node, {N("dialog")}) /\ WebIsOpen(acc, node) THEN DialogSetUp(acc, node) ELSE acc IN
        IF ~WebIsConnected(acc, node) THEN acc ELSE IF WebHasAttr(acc, node, N("autofocus")) THEN AutofocusNoted(opened, node) ELSE opened
  IN IF marked = <<>> THEN s ELSE WebFold(Step, s, marked)
