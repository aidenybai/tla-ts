\* Hit testing (CSSOM View §5). The order that boxes paint in is that of CSS 2's appendix E, as a sequence of numbers that sorts.
\* A stacking context's own box comes before all that is in it. The parts of a context are its contexts with a negative z-index, its
\* blocks, its floats, its lines, its positioned boxes and its contexts with a positive z-index.
MaxOrder == 2147483647
\* An integer of a style as one that fits (CSS Values 4 §5.1).
LayoutWhole(text) == LET whole == WebParseInteger(text) IN IF NumLess(NumFromInt(MaxOrder), NumAbs(whole)) THEN IF NumLess(whole, PosZero) THEN 0 - MaxOrder ELSE MaxOrder ELSE NumToInt(whole)
\* Whether a node's box is an item of a flex or grid container, which paints as an inline block does.
ViewIsItem(s, got, node) ==
  LET up == LayoutUp(s, node)
      display == IF up = Null THEN <<>> ELSE IF LayoutTarget(up) \in DOMAIN got.cx.known THEN LayoutValues(got, up)[N("display")] ELSE <<>>
  IN IF display = N("contents") THEN ViewIsItem(s, got, up) ELSE display \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")}
\* A node's place in the order-modified document order (CSS Flexbox 1 §5.4), as numbers that sort: the "order" and the document position of each
\* node from the root down, and a least number, so that no place starts another one. Without an "order" the document position does.
ViewPlaces(s, got, node) ==
  LET up == LayoutUp(s, node)
      above == IF up = Null THEN <<>> ELSE ViewPlaces(s, got, up)
      own == got.cx.known[LayoutTarget(node)]
      \* A positioned child counts as one with the order 0 (§4.1).
      isApart == own.used[N("position")] \in {N("absolute"), N("fixed")}
  IN IF LayoutTarget(node) \notin DOMAIN got.cx.known THEN above ELSE above \o <<IF ~isApart /\ ViewIsItem(s, got, node) THEN LayoutWhole(own.used[N("order")]) ELSE 0, own.order>>
\* A marker comes before all else in its list item (https://drafts.csswg.org/css-pseudo-4/#marker-pseudo).
ViewPlace(s, got, node) == IF (IF node.type = "pseudo" THEN PseudoLast(node.name) = N("marker") ELSE FALSE) THEN ViewPlaceOf(s, got, LayoutOwner(s, node)) \o <<-1>> ELSE ViewPlaceOf(s, got, node)
ViewPlaceOf(s, got, node) == IF got.isReordered THEN ViewPlaces(s, got, node) \o <<0 - MaxOrder - 1>> ELSE <<got.cx.known[LayoutTarget(node)].order>>
\* Whether an element is an inline-level box whose parts paint together (CSS 2 Appendix E).
ViewIsAtom(s, node, v) == v[N("display")] \in {N("inline-block"), N("inline-flex"), N("inline-table"), N("inline-grid"), N("inline-grid-lanes")} \/ (IF v[N("display")] = N("inline") /\ node.type # "pseudo" THEN LayoutIsReplaced(s, node) ELSE FALSE)
\* What a replaced block shows paints with the lines, above the backgrounds of the blocks after it.
ViewWithLines(s, got, node, key) == key \o <<0, -1>> \o ViewPlace(s, got, node)
ViewKey(s, got, node) ==
  LET order == ViewPlace(s, got, node)
      v == LayoutValues(got, node)
      up == LayoutUp(s, node)
      around == IF up = Null THEN [context |-> <<>>, own |-> <<>>] ELSE ViewKey(s, got, up)
      isContent == IF up = Null \/ ShapeLocal(s, node) = <<>> THEN FALSE ELSE IF ShapeIsOuter(s, node) \/ ~ShapeIsOuter(s, up) THEN FALSE ELSE ~ViewStartsLayer(got, up)
      above == IF isContent THEN [around EXCEPT !.own = ViewWithLines(s, got, up, @)] ELSE around
      isPlaced == v[N("position")] # N("static")
      isItem == ~isPlaced /\ ViewIsItem(s, got, node)
      z == IF v[N("z-index")] = N("auto") \/ ~(isPlaced \/ isItem) THEN 0 ELSE LayoutWhole(v[N("z-index")])
      isAtom == isItem \/ ViewIsAtom(s, node, v)
  IN IF node.type # "pseudo" /\ (IF node.type = "pseudo" THEN FALSE ELSE ~WebIs(s, node, "Element")) THEN above
     \* The view transition layer is above the top layer, and one of an element above all in it (CSS View Transitions 2 §view-transition-stacking-layer).
     ELSE IF WebState(s).morphs # <<>> /\ node = WebState(s).capturing THEN [context |-> <<0, 1>>, own |-> <<0, 1>>]
     ELSE IF (IF node.type = "pseudo" THEN node.name = N("::view-transition") ELSE FALSE) THEN LET inner == (IF up = Null THEN <<>> ELSE above.context) \o <<MaxOrder, 3>> IN [context |-> inner, own |-> inner]
     ELSE IF LayoutIsTop(s, node) THEN
       LET list == WebTopLayer(s, got.doc)
           inner == <<MaxOrder, 2, 2 * WebIndexIn(list, LayoutElement(node)) + (IF node.type = "pseudo" THEN 0 ELSE 1)>>
       IN [context |-> inner, own |-> inner]
     ELSE IF up = Null \/ LayoutTarget(node) \notin DOMAIN got.cx.known THEN above ELSE IF v[N("display")] = N("contents") THEN above
     \* SVG elements paint in document order, and what's in a foreignObject paints at its place (SVG 2 §3.4.1).
     ELSE IF RimIsDrawn(s, node) THEN above
     ELSE IF ShapeLocal(s, node) = N("foreignObject") THEN
       LET inner == above.own \o <<0, -3>> \o (IF \E i \in DOMAIN got.frags : got.frags[i].node = node THEN <<CHOOSE i \in DOMAIN got.frags : got.frags[i].node = node /\ \A k \in 1..(i - 1) : got.frags[k].node # node>> ELSE <<0>>)
       IN [context |-> inner, own |-> inner]
     ELSE IF LayoutIsStacked(v) \/ (isItem /\ (v[N("z-index")] # N("auto") \/ LayoutWillChange(v, {N("z-index")}))) THEN LET inner == above.context \o <<z, 1>> \o order IN [context |-> inner, own |-> inner]
     ELSE IF isPlaced THEN [above EXCEPT !.own = above.context \o <<0, 1>> \o order]
     ELSE IF v[N("float")] # N("none") /\ ~isItem THEN [above EXCEPT !.own = @ \o <<0, -2>> \o order] ELSE IF isAtom THEN [above EXCEPT !.own = @ \o <<0, -1>> \o order] ELSE above
ViewStartsLayer(got, node) == LET v == LayoutValues(got, node) IN IF RimIsDrawn(got.s, node) THEN FALSE ELSE node = WebDocumentElement(got.s, got.doc) \/ LayoutIsStacked(v) \/ v[N("position")] # N("static") \/ v[N("float")] # N("none") \/ ViewIsAtom(got.s, node, v) \/ ViewIsItem(got.s, got, node)
\* The element that takes a hit on a fragment.
ViewTaker(s, frag) == IF frag.node.type = "pseudo" THEN frag.node.of ELSE IF frag.k = "text" THEN LET up == WebFlatParent(s, frag.node) IN IF WebIsShadowRoot(s, up) THEN O(s, up).slots.host ELSE up ELSE frag.node
\* The last element before a node in its parent, with the last one in it, whose box paints before the node's text.
ViewElementBefore(s, node) ==
  LET prev == WebChildren(s, O(s, node).slots.parent)
      at == CHOOSE i \in DOMAIN prev : prev[i] = node
      elements == SelectSeq(SubSeq(prev, 1, at - 1), LAMBDA one : WebIs(s, one, "Element"))
      Deepest(one) == LET inner == SelectSeq(WebDescendants(s, one), LAMBDA x : WebIs(s, x, "Element")) IN IF inner = <<>> THEN one ELSE inner[Len(inner)]
  IN IF elements = <<>> THEN Null ELSE Deepest(elements[Len(elements)])
\* The first letters that a text is in, the innermost first.
ViewLetters(frag) == IF "worn" \notin DOMAIN frag THEN <<>> ELSE IF frag.worn = Absent THEN <<>> ELSE WebFieldOr(frag.worn, N("-letters"), <<>>)
\* The fragments of the blocks that split an inline box before one of its pieces, which paints after them (CSS 2 Appendix E, step 7).
ViewSplit(got, frag, at) ==
  LET Apart(node) == LET ups == LayoutUps(got.s, node) IN IF frag.node \notin Range(ups) THEN <<>> ELSE SubSeq(ups, 1, (CHOOSE i \in DOMAIN ups : ups[i] = frag.node /\ \A k \in 1..(i - 1) : ups[k] # frag.node) - 1)
      IsSplitter(i) == IF got.frags[i].k # "box" THEN FALSE ELSE LET inner == Apart(got.frags[i].node) IN inner # <<>> /\ \A k \in DOMAIN inner : ~ViewStartsLayer(got, inner[k])
      blocks == {got.frags[i].node : i \in {k \in 1..(at - 1) : IsSplitter(k)}}
  IN IF frag.k # "inline" \/ frag.node.type = "pseudo" THEN {} ELSE IF (frag.ends[1] /\ frag.ends[2]) \/ blocks = {} THEN {} ELSE {i \in 1..(at - 1) : Range(Apart(got.frags[i].node)) \cap blocks # {}}
\* Where the fragment at an index paints, as a sequence of numbers that sorts.
ViewOrder(got, frag, at, Stand(_)) ==
  LET s == got.s
      TextPlace(text) ==
        LET before == IF text.node.type = "pseudo" THEN Null ELSE ViewElementBefore(s, text.node)
            \* Generated text is over the box that it's generated in.
            isMade == text.node.type = "pseudo" /\ LayoutTarget(text.node) \in DOMAIN got.cx.known
            own == ViewPlace(s, got, IF isMade THEN text.node ELSE ViewTaker(s, text))
            isAfter == IF before = Null THEN FALSE ELSE IF LayoutTarget(before) \notin DOMAIN got.cx.known THEN FALSE ELSE LexLess(own, ViewPlace(s, got, before))
        \* What a line ends with where a box is clamped is over its other text.
        IN IF (IF text.node.type = "pseudo" THEN text.node.name = <<>> ELSE FALSE) THEN <<LayoutLimit>> ELSE IF isAfter THEN ViewPlace(s, got, before) ELSE own
      \* The box of a first line is under all of the text in it.
      isLine == IF frag.node.type = "pseudo" THEN PseudoLast(frag.node.name) = N("first-line") ELSE FALSE
      \* The box of a first letter, whose fragment follows the one of its text, is right under it.
      isLetter == IF frag.node.type = "pseudo" /\ at > 1 THEN PseudoLast(frag.node.name) = N("first-letter") /\ got.frags[at - 1].k = "text" ELSE FALSE
      Place(i) == LET one == got.frags[i] IN IF one.k = "text" THEN TextPlace(one) ELSE ViewPlace(s, got, one.node)
      split == ViewSplit(got, frag, at)
      final == CHOOSE i \in split : \A k \in split : k <= i
      BoxPlace == IF split # {} THEN WebFold(LAMBDA acc, i : IF LexLess(acc, Place(i)) THEN Place(i) ELSE acc, <<>>, SetToSeqFrom(split, <<>>)) \o <<1, final, 1>> \o ViewPlace(s, got, frag.node) \o <<at>> ELSE IF isLetter THEN TextPlace(got.frags[at - 1]) \o <<0, LayoutLimit>> ELSE ViewPlace(s, got, IF isLine THEN frag.node.of ELSE frag.node) \o <<0, at>>
      letters == ViewLetters(frag)
      isLayered == IF letters = <<>> THEN FALSE ELSE ViewStartsLayer(got, letters[1])
      taker == IF isLayered THEN letters[1] ELSE IF frag.k = "text" /\ frag.node.type # "pseudo" THEN ViewTaker(s, frag) ELSE frag.node
  IN Stand(taker) \o (IF RimIsDrawn(s, taker) THEN <<0, -3, at>> ELSE IF frag.k = "text" THEN <<0, -1>> \o TextPlace(frag) \o <<1, at>> ELSE IF frag.k # "box" THEN <<0, -1>> \o BoxPlace ELSE IF ViewStartsLayer(got, frag.node) THEN <<0 - LayoutLimit>> ELSE IF "stands" \in DOMAIN frag THEN <<0, -1>> \o ViewPlace(s, got, frag.node) \o <<1, at>> ELSE <<0, -3, at>>)
\* The line that a block takes up in the inline boxes that it splits, as a piece of each of them, the outermost first.
ViewCovers(got, frag) ==
  LET ups == LayoutUps(got.s, frag.node)
      Display(at) == LayoutValues(got, ups[at])[N("display")]
      isSplitter == IF frag.k # "box" \/ frag.node.type = "pseudo" \/ "lin" \in DOMAIN frag \/ Len(ups) < 2 THEN FALSE ELSE ViewIsSplitting(LayoutValues(got, frag.node)) /\ Display(2) = N("inline") /\ ShapeLocal(got.s, ups[2]) = <<>>
      count == CHOOSE i \in 1..(Len(ups) - 1) : (\A k \in 2..(i + 1) : Display(k) = N("inline")) /\ (IF i + 2 > Len(ups) THEN TRUE ELSE Display(i + 2) # N("inline"))
  IN IF ~isSplitter THEN <<>>
     ELSE [i \in 1..count |-> [node |-> ups[count + 2 - i], k |-> "inline", x |-> frag.x - frag.margin[4], y |-> frag.y, w |-> frag.w + frag.margin[4] + frag.margin[2], h |-> frag.h, clip |-> frag.clip, ends |-> <<FALSE, FALSE>>]] \o <<>>
\* The fragments at a point of a viewport, the topmost first.
ViewHitFrags(got, x, y) ==
  LET s == got.s
      At(node) == LET turn == LayoutTurnOf(got, got.frags, node, Null) IN IF turn = Absent THEN <<x, y>> ELSE LET point == LayoutPointAt(MatrixInverse(turn), x, y) IN <<CssSixPlaces(point[1]), CssSixPlaces(point[2])>>
      IsLetter(frag) == IF frag.k = "text" /\ frag.node.type # "pseudo" THEN ShapeLocal(s, WebFlatParent(s, frag.node)) # <<>> ELSE FALSE
      \* An SVG shape takes its points a little around it.
      IsIn(frag, point) == IF "lin" \in DOMAIN frag THEN RimIsInside(RimOut(RimEdge(frag), <<LayoutNum(1), LayoutNum(1), LayoutNum(1), LayoutNum(1)>>), point) ELSE IF frag.k = "text" THEN RimIsInside(RimEdge(frag), point) ELSE RimHolds(got, frag, point)
      IsCut(up) == LET cut == RimCut(got, up) IN IF cut = Absent THEN FALSE ELSE ~RimIsInside(cut, At(up))
      IsShown(up) == IF IsCut(up) THEN FALSE ELSE IF LayoutValues(got, up)[N("clip-path")] = N("none") THEN TRUE ELSE IF RimFrags(got, up) = <<>> THEN TRUE
                     ELSE LET own == RimFrags(got, up)[1] IN IF ~RimIsDrawn(s, up) THEN RimIsClipped(got, up, At(up), RimSize(RimEdge(own)), {}) ELSE RimIsClipped(got, up, ShapePointAt(own, At(up)), ShapeSpace(got, up).view, {})
      Holds(frag) == ~IsLetter(frag) /\ IsIn(frag, At(frag.node)) /\ (\A i \in DOMAIN frag.clip : RimKeeps(got, frag.clip[i], At(frag.clip[i][1]))) /\ LET ups == LayoutUps(s, frag.node) IN \A i \in DOMAIN ups : IsShown(ups[i])
      Takes(frag) == IF "lin" \in DOMAIN frag THEN ShapeIsHit(got, frag, At(frag.node)) ELSE LET v == LayoutValues(got, IF frag.k = "text" THEN ViewTaker(s, frag) ELSE frag.node) IN v[N("pointer-events")] # N("none") /\ v[N("visibility")] = N("visible") /\ v[N("display")] \notin {N("table-column"), N("table-column-group"), N("table-row")} \cup TableGroups
      Found(all) == SelectSeq(all, LAMBDA one : SkipAt(got, one.frag.node) = "none" /\ Holds(one.frag) /\ Takes(one.frag) /\ ~ViewIsAway(got, one.frag.node) /\ ~MorphHides(got, one.frag) /\ ~WebIsInert(s, ViewTaker(s, one.frag)))
      hit == Found([i \in DOMAIN got.frags |-> [frag |-> got.frags[i], at |-> i]] \o <<>>)
      Stand(node) == ViewDeepened(got, node, ViewKey(s, got, node).own, At)
      Covered(i) == LET covers == ViewCovers(got, got.frags[i]) IN IF covers = <<>> THEN <<>> ELSE Found([k \in DOMAIN covers |-> [frag |-> covers[k], key |-> Stand(covers[k].node) \o <<0, -3, i - 1, k>>]] \o <<>>)
      keyed == [i \in DOMAIN hit |-> [frag |-> hit[i].frag, key |-> ViewOrder(got, hit[i].frag, hit[i].at, Stand)]] \o ConcatMap([i \in DOMAIN got.frags |-> i] \o <<>>, Covered)
      Insert(acc, one) == LET k == Cardinality({i \in DOMAIN acc : LexLess(one.key, acc[i].key)}) IN SubSeq(acc, 1, k) \o <<one>> \o SubSeq(acc, k + 1, Len(acc))
      sorted == WebFold(Insert, <<>>, keyed)
  IN [i \in DOMAIN sorted |-> sorted[i].frag] \o <<>>
ViewIsOut(got, x, y) == got.cx = Absent \/ NumLess(x, PosZero) \/ NumLess(y, PosZero) \/ LayoutUnits(x) > got.view[1] \/ LayoutUnits(y) > got.view[2]
ViewHits(s, doc, x, y) ==
  LET got == ViewOf(s, doc)
      frags == ViewHitFrags(got, x, y)
      Mapped(frag) ==
        LET up == IF frag.k = "text" /\ frag.node.type # "pseudo" THEN O(got.s, frag.node).slots.parent ELSE Null
            node == IF up = Null THEN ViewTaker(got.s, frag) ELSE IF WebIsShadowRoot(got.s, up) THEN O(got.s, up).slots.host ELSE up
            turn == LayoutTurnOf(got, got.frags, node, Null)
        IN IF frag.k # "box" \/ ~WebIsHtml(s, node, {N("img")}) THEN node ELSE MapHit(got, node, frag, IF turn = Absent THEN <<x, y>> ELSE LayoutPointAt(MatrixInverse(turn), x, y))
      nodes == ViewMerged([i \in DOMAIN frags |-> Mapped(frags[i])] \o <<>>)
      root == WebDocumentElement(s, doc)
  IN [s |-> got.s, nodes |-> IF ViewIsOut(got, x, y) THEN <<>> ELSE IF nodes = <<>> \/ (WebState(s).morphs # <<>> /\ MorphHolds(s, WebPageOf(s, doc))) THEN <<root>> ELSE IF nodes[Len(nodes)] = root THEN nodes ELSE Append(nodes, root)]
\* What a tree shows of the elements of the shadow trees in it.
ViewRetarget(s, nodes, root) == ViewMerged([i \in DOMAIN nodes |-> WebRetarget(s, nodes[i], root)] \o <<>>)
ViewMerged(nodes) == ConcatMap([i \in DOMAIN nodes |-> i] \o <<>>, LAMBDA i : IF i > 1 /\ (IF i > 1 THEN nodes[i - 1] = nodes[i] ELSE FALSE) THEN <<>> ELSE <<nodes[i]>>)
DocumentOrShadowRoot_elementFromPoint(s, this, a) == LET hits == ViewHits(s, ViewDocument(s, this), a[1].value, a[2].value) IN LET nodes == ViewRetarget(hits.s, hits.nodes, this) IN Ok(hits.s, IF nodes = <<>> THEN Null ELSE nodes[1])
DocumentOrShadowRoot_elementsFromPoint(s, this, a) == LET hits == ViewHits(s, ViewDocument(s, this), a[1].value, a[2].value) IN CreateArrayFromList(hits.s, ViewRetarget(hits.s, hits.nodes, this))
\* A node here is an object, or the record of the pseudo-element that a CSSPseudoElement stands for.
ViewNode(s, v) == IF WebIs(s, v, "CSSPseudoElement") THEN LayoutPseudo(O(s, v).slots.element, O(s, v).slots.path) ELSE v
ViewIs(s, node, iface) == node.type # "pseudo" /\ (IF node.type = "pseudo" THEN FALSE ELSE WebIs(s, node, iface))
ViewDocument(s, node) == IF ViewIs(s, node, "Document") THEN node ELSE O(s, LayoutElement(node)).slots.doc

\* Carets: the place in the text of the topmost box that is nearest to a point, or a control.
ViewOutside(s, node, offset, roots) ==
  LET root == WebRoot(s, node)
      host == O(s, root).slots.host
  IN IF ~WebIsShadowRoot(s, root) THEN <<node, offset>> ELSE IF \E i \in DOMAIN roots : WebIsIncludingAncestor(s, root, roots[i]) THEN <<node, offset>> ELSE ViewOutside(s, O(s, host).slots.parent, WebIndex(s, host), roots)
WebSlots_CaretPosition == {"offsetNode", "offset"}
\* How many units of a text come before the place in its fragments that is nearest to a point.
ViewNearest(s, units, texts, x, y) ==
  LET px == LayoutUnits(x)
      py == LayoutUnits(y)
      Away(frag) == LayoutMax(LayoutMax(frag.y - py, py - frag.y - frag.h), 0) * 16 + LayoutMax(LayoutMax(frag.x - px, px - frag.x - frag.w), 0) \div 64
      near == texts[CHOOSE i \in DOMAIN texts : \A k \in DOMAIN texts : Away(texts[i]) < Away(texts[k]) \/ (Away(texts[i]) = Away(texts[k]) /\ i <= k)]
      data == IF units = Absent THEN O(s, near.node).slots.data ELSE units
      Gap(at) == LET far == LayoutAdvance(s, data, near, at)
                     along == IF near.isBack THEN LayoutAdvance(s, data, near, near.to) - far ELSE far
                     offset == IF ~ModeIsTall(near.mode) THEN near.x + along - px ELSE IF near.mode = N("sideways-lr") THEN near.y + near.h - along - py ELSE near.y + along - py
                 IN IF offset < 0 THEN 0 - offset ELSE offset
      best == CHOOSE at \in near.from..near.to : \A other \in near.from..near.to : Gap(at) < Gap(other) \/ (Gap(at) = Gap(other) /\ at <= other)
  IN <<near.node, best - 1>>
\* The fragments of the text that a user edits in a control.
ViewTyped(got, node) == LET name == FieldName(got.s, node) IN IF name \in {Absent, N("::placeholder")} THEN <<>> ELSE SelectSeq(got.frags, LAMBDA one : one.k = "text" /\ one.node = LayoutPseudo(node, name))
\* The caret at a point as <<node, offset>>, or Absent outside the viewport.
ViewCaret(s, this, x, y, roots) ==
  LET got == ViewOf(s, this)
      frags == ViewHitFrags(got, x, y)
      top == IF frags = <<>> THEN WebDocumentElement(s, this) ELSE ViewTaker(got.s, frags[1])
      isControl == WebIsHtml(s, top, {N("input"), N("textarea")})
      isReplaced == WebIsHtml(s, top, {N("audio"), N("video"), N("img"), N("canvas"), N("iframe"), N("embed"), N("object")}) /\ ~EmbedIsPlain(s, top) /\ O(s, top).slots.parent # Null
      hasSkips == WebState(got.s).hasSkips
      texts == SelectSeq(got.frags, LAMBDA one : one.k = "text" /\ (IF one.k = "text" THEN one.node.type # "pseudo" /\ WebIsIncludingAncestor(got.s, top, one.node) /\ (~hasSkips \/ SkipAt(got, one.node) = "none") ELSE FALSE))
      near == ViewNearest(got.s, Absent, texts, x, y)
      place == IF EditIsText(s, top) THEN ViewOutside(got.s, top, EditPointAt(got.s, ViewOf(got.s, top), top, x, y), roots)
               ELSE IF isReplaced THEN ViewOutside(got.s, O(s, top).slots.parent, WebIndex(s, top) + (IF frags[1].x + (frags[1].w \div 2) < LayoutUnits(x) THEN 1 ELSE 0), roots)
               ELSE IF isControl \/ texts = <<>> THEN ViewOutside(got.s, top, 0, roots) ELSE ViewOutside(got.s, near[1], near[2], roots)
  IN [s |-> got.s, place |-> IF ViewIsOut(got, x, y) THEN Absent ELSE place]
Document_caretPositionFromPoint(s, this, a) ==
  LET caret == ViewCaret(s, this, a[1].value, a[2].value, a[3]["shadowRoots"])
  IN IF caret.place = Absent THEN Ok(caret.s, Null) ELSE GeometryMake(caret.s, "CaretPosition", [offsetNode |-> caret.place[1], offset |-> IntV(caret.place[2])])
\* A range can't reach into a control's text, so it starts at the control.
Document_caretRangeFromPoint(s, this, a) ==
  LET caret == ViewCaret(s, this, a[1].value, a[2].value, <<>>)
      point == WebPoint(caret.place[1], IF EditIsText(s, caret.place[1]) THEN 0 ELSE caret.place[2])
  IN IF caret.place = Absent THEN Ok(caret.s, Null) ELSE WebNewRange(caret.s, point, point)
CaretPosition_getClientRect(s, this, a) ==
  LET slots == Slots(s, this)
      got == ViewOf(s, slots.offsetNode)
      typed == IF EditIsText(s, slots.offsetNode) THEN ViewTyped(got, slots.offsetNode) ELSE <<>>
      node == IF typed = <<>> THEN slots.offsetNode ELSE typed[1].node
      boxes == ViewBoxes(got, IF typed # <<>> \/ WebIs(s, slots.offsetNode, "Text") THEN ViewTextBoxes(got, got.s, node, slots.offset.value.i, slots.offset.value.i) ELSE got.own)
      made == ViewRect(got.s, <<boxes[1][1], boxes[1][2], boxes[1][1], boxes[1][4]>>)
  IN IF boxes = <<>> THEN Ok(got.s, Null) ELSE Ok(made.s, made.v)

\* Mouse events (§9). A page's position is its viewport's with its scroll when the event was made.
ViewMouse(s, this, i) == MouseSide(s, this, IF i = 1 THEN "clientX" ELSE "clientY").value
ViewMousePage(s, this, i) ==
  LET scroll == ViewPosition(s, WebPageAt(s, WebHomeOf(s, this)).document, i)
  IN Ok(scroll.s, Num(NumAdd(ViewMouse(s, this, i), Val(scroll).value)))
MouseEvent_get_x(s, this) == MouseEvent_get_clientX(s, this)
MouseEvent_get_y(s, this) == MouseEvent_get_clientY(s, this)
MouseEvent_get_pageX(s, this) == ViewMousePage(s, this, 1)
MouseEvent_get_pageY(s, this) == ViewMousePage(s, this, 2)
\* A mouse event's place from the padding edge of an element's first box, or its content edge, as a number or Absent.
ViewMouseWithin(s, this, given, i, isContent) ==
  LET target == IF WebIs(s, given, "SVGElement") THEN ShapeOuter(s, given) ELSE given
      got == ViewOf(s, target)
      box == got.own[1]
      turn == LayoutTurnOf(got, got.frags, target, Null)
      point == <<ViewMouse(s, this, 1), ViewMouse(s, this, 2)>>
      own == IF turn = Absent THEN point ELSE LayoutPointAt(MatrixInverse(turn), point[1], point[2])
      side == IF i = 1 THEN 4 ELSE 1
      start == (IF i = 1 THEN box.x ELSE box.y) + (IF box.k = "box" THEN box.border[side] + (IF isContent THEN box.padding[side] ELSE 0) ELSE 0)
  IN [s |-> got.s, n |-> IF got.own = <<>> THEN Absent ELSE NumSub(own[i], LayoutNum(start))]
ViewMouseOffset(s, this, i) ==
  LET given == Val(Event_get_target(s, this))
      isNode == IF given = Null THEN FALSE ELSE WebIs(s, given, "Element")
      within == ViewMouseWithin(s, this, given, i, FALSE)
      isPlaceless == O(s, this).slots.isTrusted /\ Val(WebEventGet(s, this, "pointerId", Null)) = IntV(-1)
  IN IF isPlaceless THEN Ok(s, IntV(0)) ELSE IF ~O(s, this).slots.isDispatched \/ ~isNode THEN ViewMousePage(s, this, i) ELSE IF within.n = Absent THEN ViewMousePage(s, this, i) ELSE Ok(within.s, Num(within.n))
MouseEvent_get_offsetX(s, this) == ViewMouseOffset(s, this, 1)
MouseEvent_get_offsetY(s, this) == ViewMouseOffset(s, this, 2)

\* Quads (§10). A space is a node's own coordinates as [turn, x, y], with the origin of one of its boxes in its viewport.
ViewInset(got, frag, kind) ==
  LET isBox == frag.k = "box"
      edges == LayoutEdges(LayoutValues(got, frag.node), 0)
      Of(i) == CASE kind = N("margin") -> 0 - (IF isBox THEN frag.margin[i] ELSE LayoutOr(edges.margin[i], 0)) [] kind = N("padding") -> IF isBox THEN frag.border[i] ELSE edges.border[i]
                 [] kind = N("content") -> IF isBox THEN frag.border[i] + frag.padding[i] ELSE LayoutInset(edges, i) [] OTHER -> 0
  IN [i \in 1..4 |-> Of(i)] \o <<>>
ViewQuadBox(got, frag, kind) == LET inset == ViewInset(got, frag, kind) IN [frag EXCEPT !.x = @ + inset[4], !.y = @ + inset[1], !.w = @ - inset[2] - inset[4], !.h = @ - inset[1] - inset[3]]
ViewSpace(got, node, kind) ==
  LET box == IF ViewIs(got.s, node, "Text") THEN SelectSeq(got.frags, LAMBDA one : one.node = node)[1] ELSE ViewQuadBox(got, got.own[1], kind)
      move == MatrixMove(LayoutNum(box.x), LayoutNum(box.y), PosZero)
      turn == LayoutTurnOf(got, got.frags, node, Null)
  IN IF ViewIs(got.s, node, "Document") THEN MatrixIdentity ELSE IF turn = Absent THEN move ELSE MatrixTimes(turn, move)
ViewHasSpace(got, node) == ViewIs(got.s, node, "Document") \/ \E i \in DOMAIN got.frags : got.frags[i].node = node
\* The matrix from one node's coordinates to another's, as [s, m, c].
\* A pseudo-element without a box has the coordinates of its element.
ViewConverter(s, target, source, options) ==
  LET Placed(one) == IF one.type # "pseudo" THEN one ELSE LET view == ViewOf(s, one) IN IF ViewHasSpace(view, one) THEN one ELSE LayoutElement(one)
      node == Placed(ViewNode(s, target))
      from == Placed(ViewNode(s, source))
      doc == ViewDocument(s, node)
      other == ViewDocument(s, from)
      isSame == NavSameOrigin(NavOriginAt(s, WebPageOf(s, doc)), NavOriginAt(s, WebPageOf(s, other)))
      got == ViewOf(s, node)
      there == [ViewOf(got.s, from) EXCEPT !.s = got.s]
      Kind(name) == WebFieldOr(options, name, SV("border")).value
      m == MatrixTimes(MatrixInverse(ViewSpace(got, node, Kind("toBox"))), ViewSpace(there, from, Kind("fromBox")))
  IN IF doc # other THEN IF isSame THEN WebStopWhere("a conversion of coordinates between two documents") ELSE [s |-> s, m |-> Absent, c |-> WebThrow(s, "SecurityError")]
     ELSE IF ~ViewHasSpace(got, node) \/ ~ViewHasSpace(there, from) THEN [s |-> got.s, m |-> Absent, c |-> WebThrow(got.s, "NotFoundError")] ELSE [s |-> got.s, m |-> m, c |-> Absent]
ViewPoint(point) == GeometryPoint(<<Num(point[1]), Num(point[2]), IntV(0), IntV(1)>>)
ViewConvertPoints(s, node, from, options, points) ==
  LET by == ViewConverter(s, node, from, options) IN IF by.m = Absent THEN by.c ELSE GeometryQuad(by.s, [i \in 1..4 |-> ViewPoint(LayoutPointAt(by.m, points[i][1], points[i][2]))] \o <<>>)
GeometryUtils_convertQuadFromNode(s, this, a) ==
  LET Point(name) == IF name \in DOMAIN a[1] THEN <<a[1][name]["x"].value, a[1][name]["y"].value>> ELSE <<PosZero, PosZero>> IN ViewConvertPoints(s, this, a[2], a[3], <<Point("p1"), Point("p2"), Point("p3"), Point("p4")>>)
GeometryUtils_convertRectFromNode(s, this, a) ==
  LET slots == Slots(s, a[1])
      right == NumAdd(slots.x.value, slots.width.value)
      bottom == NumAdd(slots.y.value, slots.height.value)
  IN ViewConvertPoints(s, this, a[2], a[3], <<<<slots.x.value, slots.y.value>>, <<right, slots.y.value>>, <<right, bottom>>, <<slots.x.value, bottom>>>>)
GeometryUtils_convertPointFromNode(s, this, a) ==
  LET by == ViewConverter(s, this, a[2], a[3]) IN IF by.m = Absent THEN by.c ELSE GeometryMake(by.s, "DOMPoint", ViewPoint(LayoutPointAt(by.m, a[1]["x"].value, a[1]["y"].value)))
GeometryUtils_getBoxQuads(s, this, a) ==
  LET node == ViewNode(s, this)
      doc == ViewDocument(s, node)
      relative == WebFieldOr(a[1], "relativeTo", doc)
      got == ViewOf(s, node)
      by == ViewConverter(got.s, relative, doc, a[1])
      size == IF WebIs(s, this, "Text") THEN Len(O(s, this).slots.data) ELSE 0
      Moved(point) == LayoutPointAt(by.m, point[1], point[2])
      frags == CASE ViewIs(s, node, "Document") -> <<LayoutBorderBox(Null, 0, 0, got.view[1], got.view[2])>> [] ViewIs(s, node, "Text") -> ViewTextBoxes(got, got.s, this, 0, size)
                 [] OTHER -> [i \in DOMAIN got.own |-> ViewQuadBox(got, got.own[i], a[1]["box"].value)] \o <<>>
      Add(acc, frag) ==
        LET corners == LayoutCorners(LayoutTurnOf(got, got.frags, frag.node, Null), frag)
            quad == GeometryQuad(acc.s, [i \in 1..4 |-> ViewPoint(Moved(corners[i]))] \o <<>>)
        IN [s |-> quad.s, list |-> Append(acc.list, Val(quad))]
      made == WebFold(Add, [s |-> by.s, list |-> <<>>], frags)
  IN IF got.own = <<>> /\ frags = <<>> THEN CreateArrayFromList(got.s, <<>>) ELSE IF by.m = Absent THEN by.c ELSE CreateArrayFromList(made.s, made.list)
