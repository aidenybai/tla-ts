\* Sequential focus navigation (HTML §6.6.3 and §6.6.4). A scope is what an owner's tabindexes order: a document, a shadow tree, a slot in any tree, the
\* popovers that an element showed, or a box in a reading flow.
FocusShownBy(s, element) == SelectSeq(WebTopLayer(s, O(s, element).slots.doc), LAMBDA one : WebIsShowing(s, one) /\ WebSlotOr(s, one, "trigger", Null) = element)
FocusIsOwned(s, node) == WebState(s).hasOverlays /\ WebIs(s, node, "HTMLElement") /\ WebIsShowing(s, node) /\ WebSlotOr(s, node, "trigger", Null) # Null
\* The containers that have a reading flow in a page's layout, each with the boxes that it orders, in turn (CSS Display 4, the reading-flow property).
FocusMap(s, doc) ==
  LET got == ViewOf(s, doc)
      Word(frag) == IF frag.k # "box" THEN N("normal") ELSE IF LayoutIsPseudo(frag.node) THEN N("normal") ELSE IF ~WebIs(s, frag.node, "Element") THEN N("normal")
                    ELSE IF CssIsDeclared(got.cx, LayoutTarget(frag.node), N("reading-flow")) THEN CssComputed(got.s, got.cx, LayoutTarget(frag.node), N("reading-flow")) ELSE N("normal")
      Add(acc, frag) ==
        LET word == Word(frag)
            held == IF word = N("normal") THEN Absent ELSE FocusBoxes(word, frag, LayoutValues(got, frag.node))
        IN IF frag.node \in DOMAIN acc \/ held = Absent THEN acc ELSE (frag.node :> held) @@ acc
  IN [s |-> got.s, cx |-> got.cx, start |-> Null, flows |-> IF got.cx = Absent THEN <<>> ELSE WebFold(Add, <<>>, got.frags)]
\* The boxes of a container in the order of a value, or Absent where the value doesn't apply to it.
FocusBoxes(word, frag, v) ==
  LET display == v[N("display")]
      isLanes == display \in {N("grid-lanes"), N("inline-grid-lanes")}
      isGrid == "grid" \in DOMAIN frag
      isFlex == "flexed" \in DOMAIN frag
      Turned(list, isBack) == IF isBack THEN Reverse(list) ELSE list
      Line(line) == Turned(line, v[N("flex-direction")] \in {N("row-reverse"), N("column-reverse")})
      axis == LanesAxis([v |-> v])
      By(first) ==
        LET firsts == frag.grid.firsts
            Key(i) == <<firsts[i][first], firsts[i][3 - first], i>>
            order == SortSeq(GridUpTo(Len(firsts)), LAMBDA one, other : FocusIsBefore(Key(one), Key(other)))
        IN [i \in DOMAIN order |-> frag.grid.items[order[i]]] \o <<>>
  IN CASE word = N("source-order") -> IF isGrid \/ isFlex \/ display \in {N("block"), N("flow-root"), N("list-item"), N("flow-root list-item"), N("inline-block"), N("inline flow-root list-item")} THEN <<>> ELSE Absent
       [] word = N("flex-flow") -> IF isFlex THEN GridJoined(frag.flexed) ELSE Absent
       [] word = N("flex-visual") -> IF isFlex THEN ConcatMap(Turned(frag.flexed, v[N("flex-wrap")] = N("wrap-reverse")), Line) ELSE Absent
       [] word = N("grid-order") -> IF isGrid /\ ~isLanes THEN frag.grid.items ELSE Absent
       [] word = N("grid-rows") -> IF isGrid /\ ~isLanes THEN By(2) ELSE Absent
       [] word = N("grid-columns") -> IF isGrid /\ ~isLanes THEN By(1) ELSE Absent
       [] word = N("grid-lanes-order") -> IF isLanes THEN frag.grid.items ELSE Absent
       [] word = N("grid-lanes-track") -> IF isLanes THEN By(axis) ELSE Absent
       [] word = N("grid-lanes-flow") -> IF isLanes THEN By(3 - axis) ELSE Absent
\* Whether a list of whole numbers sorts before another one as long.
FocusIsBefore(one, other) == \E i \in DOMAIN one : one[i] < other[i] /\ \A k \in 1..(i - 1) : one[k] = other[k]
\* What a container's reading flow visits: each box with what is in it as a scope of its own, where a positive tabindex of the box tells
\* nothing. Boxes out of flow come last, and an element without a box goes with the first one in it.
FocusRead(f, holder) == ConcatMap(FocusSorted(f, f.flows[holder], FocusKids(f, holder)), LAMBDA node : FocusVisit(f, f.flows[holder], node))
FocusIsBare(f, node) == IF LayoutTarget(node) \in DOMAIN f.cx.known THEN f.cx.known[LayoutTarget(node)].used[N("display")] = N("contents") ELSE FALSE
\* The elements that are children of another in the flat tree, where a slot without a box stands for its own.
FocusKids(f, node) ==
  ConcatMap(LayoutKids(f.s, node), LAMBDA kid : IF ~WebIs(f.s, kid, "Element") THEN <<>> ELSE IF FocusIsOwned(f.s, kid) THEN <<>> ELSE IF WebIsSlot(f.s, kid) /\ FocusIsBare(f, kid) THEN FocusKids(f, kid) ELSE <<kid>>)
FocusKey(f, boxes, node) ==
  LET at == WebIndexIn(boxes, node)
      keys == ConcatMap(FocusKids(f, node), LAMBDA kid : <<FocusKey(f, boxes, kid)>>)
  IN IF ~FocusIsBare(f, node) THEN <<LayoutWhole(CssComputed(f.s, f.cx, LayoutTarget(node), N("reading-order"))), IF at = 0 THEN Len(boxes) + 1 ELSE at>>
     ELSE IF keys = <<>> THEN <<0, Len(boxes) + 1>> ELSE WebFold(LAMBDA least, key : IF FocusIsBefore(key, least) THEN key ELSE least, keys[1], keys)
FocusSorted(f, boxes, kids) ==
  LET keys == [i \in DOMAIN kids |-> Append(FocusKey(f, boxes, kids[i]), i)] \o <<>>
      order == SortSeq(GridUpTo(Len(kids)), LAMBDA one, other : FocusIsBefore(keys[one], keys[other]))
  IN [i \in DOMAIN order |-> kids[order[i]]] \o <<>>
FocusVisit(f, boxes, node) ==
  LET isShut == WebShadowOf(f.s, node) # Null /\ NumLess(WebTabIndex(f.s, node), PosZero)
  IN IF FocusIsBare(f, node) /\ ~isShut THEN (IF FocusIsArea(f.s, node) THEN <<node>> ELSE <<>>) \o ConcatMap(FocusSorted(f, boxes, FocusKids(f, node)), LAMBDA kid : FocusVisit(f, boxes, kid)) \o FocusShown(f, node)
     ELSE FocusFlat(f, <<node>>) \o (IF FocusIsScope(f, node) THEN <<>> ELSE FocusFlat(f, FocusWalk(f, WebChildren(f.s, node))))
FocusIsScope(f, node) == WebShadowOf(f.s, node) # Null \/ WebIsSlot(f.s, node) \/ node \in DOMAIN f.flows
FocusWalk(f, nodes) ==
  ConcatMap(nodes, LAMBDA node : IF ~WebIs(f.s, node, "Element") THEN <<>> ELSE IF FocusIsOwned(f.s, node) THEN <<>> ELSE <<node>> \o (IF FocusIsScope(f, node) THEN <<>> ELSE FocusWalk(f, WebChildren(f.s, node))))
FocusShown(f, node) ==
  LET Whole(one) == <<one>> \o (IF WebShadowOf(f.s, one) # Null \/ one \in DOMAIN f.flows THEN <<>> ELSE FocusWalk(f, WebChildren(f.s, one)))
  IN IF WebState(f.s).hasOverlays THEN ConcatMap(FocusShownBy(f.s, node), LAMBDA one : FocusFlat(f, Whole(one))) ELSE <<>>
FocusInner(f, node) ==
  LET s == f.s
      held == IF ~WebIsSlot(s, node) THEN <<>> ELSE IF WebSlotNodes(s, node) = <<>> THEN WebChildren(s, node) ELSE WebSlotNodes(s, node)
  IN (IF node \in DOMAIN f.flows THEN FocusRead(f, node) ELSE FocusFlat(f, FocusWalk(f, IF WebShadowOf(s, node) # Null THEN WebChildren(s, WebShadowOf(s, node)) ELSE held))) \o FocusShown(f, node)
\* Whether a details element has the summary that HTML makes for one without its own, whose focus is then its host's (§15.5.5).
FocusIsSummed(s, element) == IF WebIsHtml(s, element, {N("details")}) THEN WebIsRendered(s, element) /\ ~(\E kid \in Range(WebChildren(s, element)) : WebIsHtml(s, kid, {N("summary")})) ELSE FALSE
\* Whether an element takes the focus in turn. A slot without a box takes none, as in every browser.
FocusIsArea(s, element) ==
  LET isMuted == WebIsHtml(s, element, {N("dialog")}) /\ WebAttrOrAbsent(s, element, N("tabindex")) = Absent /\ ~WebIsEditingHost(s, element)
  IN ~NumLess(WebTabIndex(s, element), PosZero) /\ ~WebDelegates(s, element) /\ ~isMuted /\ (~WebIsSlot(s, element) \/ WebIsRendered(s, element)) /\ (WebIsFocusable(s, element) \/ FocusIsSummed(s, element))
FocusFlat(f, elements) ==
  LET s == f.s
      Rank(element) == LET own == NumToInt(WebTabIndex(s, element)) IN IF own < 0 /\ element \in DOMAIN f.flows /\ WebShadowOf(s, element) = Null THEN 0 ELSE own
      index == [i \in DOMAIN elements |-> Rank(elements[i])] \o <<>>
      above == SortNumbers({index[i] : i \in {k \in DOMAIN index : index[k] > 0}})
      Of(n) == ConcatMap([i \in DOMAIN elements |-> i] \o <<>>, LAMBDA i : IF index[i] = n THEN <<elements[i]>> ELSE <<>>)
  IN ConcatMap(ConcatMap(above, Of) \o Of(0), LAMBDA element : (IF element = f.start \/ FocusIsArea(s, element) THEN <<element>> ELSE <<>>) \o FocusInner(f, element))
\* The areas of a document in turn. A container with a reading flow has a place among them as the start, even if it takes no focus.
FocusOrder(s, doc, start) ==
  LET map == FocusMap(s, doc)
      f == [map EXCEPT !.start = IF start \in DOMAIN map.flows THEN start ELSE Null]
  IN FocusFlat(f, FocusWalk(f, WebChildren(s, doc)))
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
      order == FocusOrder(s, doc, start)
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
