\* CSSOM View. Every member lays its page out anew.
\* The layout that a node is in, whose own is the fragments of its boxes. Its s has the sheets that the layout read.
ViewOf(s, node) ==
  LET doc == ViewDocument(s, node)
      isLaid == WebIsActive(s, doc) /\ (doc = node \/ WebIsConnected(s, LayoutElement(node)))
      laid == LayoutFor(s, doc)
  IN IF isLaid THEN laid @@ [own |-> SelectSeq(laid.frags, LAMBDA one : one.node = node /\ one.k # "marker" /\ (one.k # "text" \/ ~LayoutIsPseudo(node))), doc |-> doc]
     ELSE [s |-> s, cx |-> Absent, frags |-> <<>>, area |-> <<0, 0>>, range |-> <<0, 0, 0, 0>>, scroll |-> <<0, 0>>, view |-> <<0, 0>>, turners |-> {}, inks |-> {}, spread |-> {}, isReordered |-> FALSE, own |-> <<>>, doc |-> doc]
\* The rectangle of a fragment in its viewport after the transforms, as the Numbers <<x, y, right, bottom>>.
ViewAround(got, frag) == LayoutBounds(LayoutTurnOne(got, got.frags, frag, Null), LayoutCorners(Absent, frag))
ViewRect(s, box) == LET Side(n) == Num(SvgFloat(n)) IN WebAlloc(s, "DOMRect", [x |-> Side(box[1]), y |-> Side(box[2]), width |-> Side(NumSub(box[3], box[1])), height |-> Side(NumSub(box[4], box[2]))])
ViewRects(s, boxes) ==
  LET made == WebFold(LAMBDA acc, box : LET rect == ViewRect(acc.s, box) IN [s |-> rect.s, list |-> Append(acc.list, rect.v)], [s |-> s, list |-> <<>>], boxes) IN GeometryMake(made.s, "DOMRectList", [rects |-> made.list])
ViewBoxes(got, frags) == [i \in DOMAIN frags |-> ViewAround(got, frags[i])] \o <<>>
ViewBounds(boxes) ==
  LET solid == SelectSeq(boxes, LAMBDA box : box[1] # box[3] /\ box[2] # box[4])
      isFlat == \A i \in DOMAIN boxes : boxes[i][1] = boxes[i][3] \/ boxes[i][2] = boxes[i][4]
      Join(acc, box) == <<MathMin2(acc[1], box[1]), MathMin2(acc[2], box[2]), MathMax2(acc[3], box[3]), MathMax2(acc[4], box[4])>>
  IN IF boxes = <<>> THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE IF isFlat THEN boxes[1] ELSE WebFold(Join, solid[1], solid)
\* The rectangle around some fragments without the transforms, in units.
ViewPlain(frags) ==
  LET solid == SelectSeq(frags, LAMBDA one : one.w # 0 \/ one.h # 0)
      Join(acc, one) ==
        LET x == LayoutMin(acc.x, one.x)
            y == LayoutMin(acc.y, one.y)
        IN [acc EXCEPT !.x = x, !.y = y, !.w = LayoutMax(acc.x + acc.w, one.x + one.w) - x, !.h = LayoutMax(acc.y + acc.h, one.y + one.h) - y]
  IN IF frags = <<>> THEN LayoutBorderBox(Null, 0, 0, 0, 0) ELSE IF solid = <<>> THEN frags[1] ELSE WebFold(Join, solid[1], solid)
\* Whether a box in the flow with a display splits the inline box that it is in, which a ruby annotation or a part of a table doesn't.
ViewIsSplitting(v) ==
  LET display == v[N("display")] IN ~(display = N("none") \/ \E head \in {N("inline"), N("contents"), N("ruby"), N("table-")} : FetchStarts(display, head)) /\ v[N("float")] = N("none") /\ v[N("position")] \notin {N("absolute"), N("fixed")}
\* The blocks that split an inline box, as nodes.
ViewSplitters(got, node) ==
  LET Of(kid) ==
        LET v == LayoutValues(got, kid)
            display == v[N("display")]
        IN IF ~WebIs(got.s, kid, "Element") THEN <<>> ELSE IF display \in {N("inline"), N("contents")} THEN ViewSplitters(got, kid)
           ELSE IF ViewIsSplitting(v) THEN <<kid>> ELSE <<>>
  IN ConcatMap(LayoutKids(got.s, node), Of)
\* The fragments of an element with those of the blocks in its inline box, which stand for the anonymous blocks around them (CSSOM View 1 §6).
ViewPieces(got, node) ==
  LET splitters == IF got.own = <<>> THEN <<>> ELSE IF got.own[1].k # "inline" THEN <<>> ELSE ViewSplitters(got, node)
      all == Range(splitters)
      around == IF splitters = <<>> THEN <<>> ELSE LET ups == LayoutUps(got.s, node) IN SelectSeq(got.frags, LAMBDA one : one.k = "box" /\ one.node = SelectSeq(ups, LAMBDA up : LayoutValues(got, up)[N("display")] \notin {N("inline"), N("contents")})[1])
      \* An anonymous block is as wide as its container, and stays where its own block moves from.
      Piece(one) ==
        IF one.node \notin all \/ Len(around) # 1 THEN <<one>>
        ELSE LET box == around[1]
                 by == LayoutNudge(LayoutValues(got, one.node), box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4], Absent)[2]
                 stuck == IF "stuck" \notin DOMAIN one THEN 0 ELSE IF one.stuck[2] = Absent THEN 0 ELSE one.stuck[2].shift
             IN IF LayoutValues(got, node)[N("writing-mode")] # N("horizontal-tb") THEN <<one>>
                ELSE <<[one EXCEPT !.x = box.x + box.border[4] + box.padding[4] - box.scroll[1], !.w = box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4], !.y = @ - by - stuck]>>
  IN IF splitters = <<>> THEN got.own ELSE ConcatMap(SelectSeq(got.frags, LAMBDA one : one.node \in all \cup {node} /\ one.k # "marker"), Piece)
Element_getClientRects(s, this, a) == LET got == ViewOf(s, this) IN ViewRects(got.s, ViewBoxes(got, ViewPieces(got, this)))
Element_getBoundingClientRect(s, this, a) == LET got == ViewOf(s, this) IN LET made == ViewRect(got.s, ViewBounds(ViewBoxes(got, ViewPieces(got, this)))) IN Ok(made.s, made.v)
HTMLImageElement_get_x(s, this) == LET got == ViewOf(s, this) IN Ok(got.s, ViewPixel(ViewPlain(got.own).x + got.scroll[1]))
HTMLImageElement_get_y(s, this) == LET got == ViewOf(s, this) IN Ok(got.s, ViewPixel(ViewPlain(got.own).y + got.scroll[2]))

\* Whether a fragment is the automatic space between two characters.
ViewIsGap(one) == IF one.k = "text" THEN one.from = one.to /\ one.w # 0 /\ one.h # 0 ELSE FALSE
\* The rectangles of the text of a node between two offsets, whose fragments on one line join.
\* The part of a text fragment from one unit of its node up to another.
ViewTextCut(s, units, one, first, last) ==
  LET Along(at) == LayoutAdvance(s, units, one, at)
      Offset(at) == IF one.isBack THEN Along(one.to) - Along(first + last - at) ELSE Along(at)
      size == Offset(last) - Offset(first)
      part == IF ModeIsTall(one.mode) THEN [one EXCEPT !.y = IF one.mode = N("sideways-lr") THEN @ + one.h - Offset(last) ELSE @ + Offset(first), !.h = size] ELSE [one EXCEPT !.x = @ + Offset(first), !.w = size]
      line == IF "line" \in DOMAIN one THEN [part EXCEPT !.line = <<@[1] + one.x - part.x, @[2] + one.y - part.y, @[3], @[4]>>] ELSE part
  IN [line EXCEPT !.from = first, !.to = last, !.hyphen = IF last = one.to THEN @ ELSE 0]
ViewTextBoxes(got, s, node, from, to) ==
  LET units == IF node.type = "pseudo" THEN FieldTold(s, node.of) ELSE O(s, node).slots.data
      IsSplit(at) == at \in 1..(Len(units) - 1) /\ (IF at \in 1..(Len(units) - 1) THEN units[at] \in 55296..56319 /\ units[at + 1] \in 56320..57343 ELSE FALSE)
      start == IF IsSplit(from) THEN from - 1 ELSE from
      end == IF IsSplit(to) THEN IF from = to THEN start ELSE to + 1 ELSE to
      own == SelectSeq(got.frags, LAMBDA one : IF one.node # node THEN FALSE ELSE IF ViewIsGap(one) THEN start < one.from - 1 /\ one.from - 1 < end ELSE one.from - 1 <= end /\ start <= one.to - 1)
      Cut(one) == ViewTextCut(s, units, one, LayoutMax(start + 1, one.from), LayoutMin(end + 1, one.to))
      cuts == SelectSeq([i \in DOMAIN own |-> IF ViewIsGap(own[i]) THEN own[i] ELSE Cut(own[i])] \o <<>>, LAMBDA one : one.from < one.to \/ start = end \/ ViewIsGap(one))
      Join(acc, one) ==
        LET last == acc[Len(acc)] IN
        IF acc = <<>> \/ start = end THEN <<one>> ELSE IF ~ModeIsTall(one.mode) /\ last.y = one.y /\ last.x + last.w = one.x THEN [acc EXCEPT ![Len(acc)].w = @ + one.w]
        ELSE IF ~ModeIsTall(one.mode) /\ last.y = one.y /\ one.x + one.w = last.x THEN [acc EXCEPT ![Len(acc)].x = one.x, ![Len(acc)].w = @ + one.w]
        ELSE IF ModeIsTall(one.mode) /\ last.x = one.x /\ last.y + last.h = one.y THEN [acc EXCEPT ![Len(acc)].h = @ + one.h]
        ELSE IF one.mode = N("sideways-lr") /\ last.x = one.x /\ one.y + one.h = last.y THEN [acc EXCEPT ![Len(acc)].y = one.y, ![Len(acc)].h = @ + one.h] ELSE Append(acc, one)
  IN WebFold(Join, <<>>, cuts)
\* How far into a text fragment the unit at an index starts. Spaces that collapse are as wide as their first.
LayoutAdvance(s, given, frag, at) ==
  LET shown == IF frag.case = N("none") THEN <<>> ELSE CasingOf(given, frag.case, CasingLanguage(s, frag.node), ~frag.isShut)
      units == IF shown = <<>> THEN given ELSE CasingJoined(shown, 1, Len(shown))
      Place(i) == IF shown = <<>> THEN i ELSE 1 + Len(CasingJoined(shown, 1, i - 1))
      from == Place(frag.from)
      to == Place(frag.to)
      here == Place(at)
      all == LayoutSpots(units, from, to)
      whole == IF ModeIsTall(frag.mode) THEN frag.h ELSE frag.w
      size == whole - frag.hyphen
  IN
  IF at <= frag.from THEN 0 ELSE IF frag.isShut \/ at >= frag.to THEN whole ELSE IF all = 0 THEN FontRunWidth(frag.font, units, from, here)
  ELSE FontRunWidth(frag.font, units, from, here) + ((size - FontRunWidth(frag.font, units, from, to)) \div all) * LayoutSpots(units, from, here)
\* Ranges: the border boxes of the elements that are selected and not within another selected one, and the text (§8).
ViewRangeBoxes(got, s, node, start, end, isInner) ==
  LET size == WebNodeLength(s, node)
      isOut == WebPosition(s, WebPoint(node, 0), end) = 1 \/ WebPosition(s, WebPoint(node, size), start) = -1
      isWhole == WebIsContained(s, node, start, end)
      isElement == WebIs(s, node, "Element")
      own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker")
      kids == ConcatMap(WebChildren(s, node), LAMBDA kid : ViewRangeBoxes(got, s, kid, start, end, IF isElement /\ isWhole THEN isInner \/ own # <<>> ELSE isInner))
  IN CASE isOut -> <<>>
       [] WebIs(s, node, "Text") -> ViewTextBoxes(got, s, node, IF node = start.node THEN start.offset ELSE 0, IF node = end.node THEN end.offset ELSE size)
       [] isElement /\ isWhole /\ ~isInner -> own \o kids
       [] OTHER -> kids
ViewRange(s, this) ==
  LET slots == O(s, this).slots
      got == ViewOf(s, slots.start.node)
  IN [s |-> got.s, boxes |-> IF got.cx = Absent THEN <<>> ELSE ViewBoxes(got, ViewRangeBoxes(got, got.s, WebCommon(got.s, slots.start.node, slots.end.node), slots.start, slots.end, FALSE))]
Range_getClientRects(s, this, a) == LET ranged == ViewRange(s, this) IN ViewRects(ranged.s, ranged.boxes)
Range_getBoundingClientRect(s, this, a) == LET ranged == ViewRange(s, this) IN LET made == ViewRect(ranged.s, ViewBounds(ranged.boxes)) IN Ok(made.s, made.v)

\* Whole pixels round to the nearest, without the zoom of the element.
ViewPixel(units) == IntV((units + 32) \div 64)
ViewUnzoomed(got, element, units) == LET zoom == LayoutValues(got, element)[N("-zoom")] IN IF zoom = OneNum THEN units ELSE LayoutUnits(NumDiv(LayoutNum(units), zoom))
ViewZoomed(got, element, units) == LET zoom == LayoutValues(got, element)[N("-zoom")] IN IF zoom = OneNum THEN units ELSE LayoutUnits(NumMul(LayoutNum(units), zoom))
Element_get_currentCSSZoom(s, this) == LET got == ViewOf(s, this) IN Ok(got.s, IF got.own = <<>> THEN IntV(1) ELSE Num(LayoutValues(got, this)[N("-zoom")]))
ViewIsQuirky(s, doc) == WebMode(s, doc) = "quirks"
\* The element whose sizes and scrolling are the viewport's: the root, or the body of a page in quirks mode.
ViewStandsFor(s, got, element) ==
  LET root == WebDocumentElement(s, got.doc) IN
  IF ViewIsQuirky(s, got.doc) THEN element = WebBody(s, got.doc) /\ ~(got.own # <<>> /\ ViewHides(got, element) /\ ViewHides(got, root)) ELSE element = root
ViewHides(got, node) == LayoutScrolls(LayoutValues(got, node))
ViewIsScroller(got, node) == node \notin got.spread /\ (IF LayoutTarget(node) \in DOMAIN got.cx.known THEN ViewHides(got, node) ELSE FALSE)
ViewIsIdleRoot(s, got, element) == ViewIsQuirky(s, got.doc) /\ element = WebDocumentElement(s, got.doc)
ViewIsBlock(got) == got.own # <<>> /\ (IF got.own = <<>> THEN FALSE ELSE got.own[1].k = "box" /\ ("lin" \notin DOMAIN got.own[1] \/ ShapeLocal(got.s, got.own[1].node) = N("foreignObject")))
\* A text field scrolls its content box along the line, so its padding there is outside of what a client size covers.
ViewIsField(s, element) == WebIsHtml(s, element, {N("input")}) /\ WebLower(WebAttrOr(s, element, N("type"), N("text"))) \notin {N("checkbox"), N("radio"), N("button"), N("submit"), N("reset"), N("image"), N("file"), N("color"), N("range"), N("hidden")}
\* A box that columns or a spanner cut is as large as its pieces one after the other.
ViewStitched(got, own) ==
  LET box == own[1]
      parts == SelectSeq(own, LAMBDA one : one.k = "box")
      isDown == LayoutValues(got, box.node)[N("writing-mode")] = N("horizontal-tb")
      last == parts[Len(parts)]
      Sum(Of(_)) == LayoutSum([i \in DOMAIN parts |-> Of(parts[i])] \o <<>>)
  IN IF Len(parts) < 2 \/ box.k # "box" THEN box ELSE IF ViewIsTable(got, box.node) THEN box
     ELSE IF isDown THEN [box EXCEPT !.h = Sum(LAMBDA one : one.h), !.border[3] = last.border[3]] ELSE [box EXCEPT !.w = Sum(LAMBDA one : one.w), !.border[2] = LayoutMax(@, last.border[2]), !.border[4] = LayoutMax(@, last.border[4])]
\* The padding of a field before and after its line on a physical axis, which takes no part in its scroll and client sizes, as in browsers.
ViewFieldPadding(got, this, i) ==
  LET padding == got.own[1].padding
  IN IF ~ViewIsField(got.s, this) THEN <<0, 0>> ELSE IF ModeIsTall(LayoutValues(got, this)[N("writing-mode")]) # (i = 2) THEN <<0, 0>> ELSE IF i = 1 THEN <<padding[4], padding[2]>> ELSE <<padding[1], padding[3]>>
ViewFieldSize(got, this, i) == LET padding == ViewFieldPadding(got, this, i) IN padding[1] + padding[2]
ViewClient(s, this, i) ==
  LET got == ViewOf(s, this)
      box == ViewStitched(got, got.own)
      size == (IF i = 1 THEN box.w - box.border[2] - box.border[4] ELSE box.h - box.border[1] - box.border[3]) - ViewFieldSize(got, this, i)
      whole == ViewPlain(got.own)
  IN IF ~ViewIsBlock(got) THEN Ok(got.s, IntV(0)) ELSE Ok(got.s, ViewPixel(ViewUnzoomed(got, this, IF ViewStandsFor(got.s, got, this) THEN got.view[i] ELSE IF ViewIsTable(got, this) THEN IF i = 1 THEN whole.w ELSE whole.h ELSE size)))
Element_get_clientWidth(s, this) == ViewClient(s, this, 1)
Element_get_clientHeight(s, this) == ViewClient(s, this, 2)
\* A table's own box is the wrapper around its grid and captions, which has no border.
ViewIsTable(got, node) == LayoutValues(got, node)[N("display")] \in {N("table"), N("inline-table")}
ViewClientEdge(s, this, side) ==
  LET got == ViewOf(s, this)
      box == got.own[1]
  IN Ok(got.s, IF ViewIsBlock(got) THEN IF ViewIsTable(got, this) THEN IntV(0) ELSE ViewPixel(ViewUnzoomed(got, this, box.border[side] + ViewFieldPadding(got, this, IF side = 4 THEN 1 ELSE 2)[1])) ELSE IntV(0))
Element_get_clientTop(s, this) == ViewClientEdge(s, this, 1)
Element_get_clientLeft(s, this) == ViewClientEdge(s, this, 4)
\* An empty text area has a line to scroll to.
ViewLined(got, this, i, size) ==
  LET v == LayoutValues(got, this)
      sides == IF i = 1 THEN <<2, 4>> ELSE <<1, 3>>
  IN IF ~WebIsHtml(got.s, this, {N("textarea")}) THEN size ELSE IF ModeIsTall(v[N("writing-mode")]) # (i = 1) THEN size ELSE LayoutMax(size, LayoutFont(v).line + got.own[1].padding[sides[1]] + got.own[1].padding[sides[2]])
ViewScrollSize(s, this, i) ==
  LET got == ViewOf(s, this) IN
  IF ViewIsField(s, this) /\ (IF ViewIsBlock(got) THEN ModeIsTall(LayoutValues(got, this)[N("writing-mode")]) # (i = 2) ELSE FALSE) THEN ViewClient(s, this, i)
  ELSE IF ViewIsBlock(got) /\ (IF ViewIsBlock(got) THEN ViewIsTable(got, this) ELSE FALSE) THEN ViewTableArea(got, this, i) ELSE IF ViewStandsFor(got.s, got, this) /\ got.cx # Absent THEN Ok(got.s, ViewPixel(got.area[i])) ELSE IF ViewIsBlock(got) THEN Ok(got.s, ViewPixel(ViewUnzoomed(got, this, ViewLined(got, this, i, got.own[1].area[i] - ViewFieldSize(got, this, i))))) ELSE Ok(got.s, IntV(0))
\* What a table and its content take up.
ViewTableArea(got, this, i) ==
  LET box == ViewPlain(got.own)
      inner == SelectSeq(got.frags, LAMBDA one : one.node = this \/ this \in Range(LayoutUps(got.s, one.node)))
      reach == LayoutReach(got, inner, this, <<box.x, box.y, box.x + box.w, box.y + box.h>>, LayoutUnbound)
      isRight == LayoutValues(got, this)[N("direction")] = N("rtl")
  IN Ok(got.s, ViewPixel(ViewUnzoomed(got, this, IF i = 2 THEN reach[4] - box.y ELSE IF isRight THEN box.x + box.w - reach[1] ELSE reach[3] - box.x)))
Element_get_scrollWidth(s, this) == ViewScrollSize(s, this, 1)
Element_get_scrollHeight(s, this) == ViewScrollSize(s, this, 2)

\* Whether a node is in a shadow tree that another node isn't in, be it open or closed (https://github.com/w3c/csswg-drafts/issues/12392).
ViewIsShut(s, node, other) == LET root == WebRoot(s, node) IN WebIsShadowRoot(s, root) /\ ~WebIsIncludingAncestor(s, root, other)
\* The first element that a node is in that passes a test, or Null.
ViewFirst(s, node, Test(_)) == LET fits == SelectSeq(LayoutUps(s, LayoutUp(s, node)), Test) IN IF fits = <<>> THEN Null ELSE fits[1]
\* Whether an element is fixed to the viewport.
ViewIsPinned(s, got, node) == LayoutValues(got, node)[N("position")] = N("fixed") /\ ViewFirst(s, node, LAMBDA up : LayoutHoldsAll(LayoutValues(got, up))) = Null
\* The element that makes the containing block of an element, or Null for the initial one.
ViewHolder(s, got, node) ==
  LET position == LayoutValues(got, node)[N("position")]
      Fits(at) ==
        LET v == LayoutValues(got, at) IN
        CASE position = N("fixed") -> LayoutHoldsAll(v) [] position = N("absolute") -> LayoutHolds(v) [] OTHER -> v[N("display")] \notin {N("inline"), N("contents")} \cup (TableParts \ {N("table-cell"), N("table-caption")})
  IN ViewFirst(s, node, Fits)
ViewScrollParent(s, got, element, node) ==
  LET holder == ViewHolder(s, got, node)
      view == Val(Document_get_scrollingElement(s, got.doc))
  IN IF ViewIsPinned(s, got, node) THEN Null
     ELSE IF holder = Null THEN IF view = Null THEN Null ELSE IF ViewIsShut(s, view, element) THEN Null ELSE view
     ELSE IF ~ViewIsShut(s, holder, element) /\ ViewIsScroller(got, holder) THEN holder ELSE ViewScrollParent(s, got, element, holder)
\* The body has no scroll parent only where it is the scrolling element (https://github.com/w3c/csswg-drafts/issues/12723).
HTMLElement_scrollParent(s, this, a) ==
  LET got == ViewOf(s, this) IN Ok(got.s, IF got.own = <<>> \/ this \in {WebDocumentElement(s, got.doc), Val(Document_get_scrollingElement(got.s, got.doc))} THEN Null ELSE ViewScrollParent(got.s, got, this, this))

\* The used value of a size, a margin, a padding or an inset (CSSOM §9), from its computed text.
ViewSticksTo(got, node) == LET holder == ViewHolder(got.s, got, node) IN IF holder = Null THEN holder ELSE IF ViewIsScroller(got, holder) THEN holder ELSE ViewSticksTo(got, holder)
ViewUsed(got, node, name, text) ==
  LET own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker")
      box == ViewStitched(got, own)
      v == LayoutValues(got, node)
      holder == ViewHolder(got.s, got, node)
      lines == IF holder = Null THEN <<>> ELSE SelectSeq(got.frags, LAMBDA one : one.node = holder /\ one.k = "inline")
      frame == ViewFrameOf(got, holder)
      isAway == v[N("position")] \in {N("absolute"), N("fixed")}
      isHeld == IF box.k = "box" THEN "away" \in DOMAIN box ELSE FALSE
      Lined == LET mode == LayoutValues(got, holder)[N("writing-mode")]
                   there == ModeWay(N("horizontal-tb"), mode)
               IN ModeBounds(ModeWay(mode, N("horizontal-tb")), LayoutInlinePort(ModeValues(there, LayoutValues(got, holder)), ModeFrags(there, lines)))
      \* Percentages of a sticky box's insets are of the scrollport that it sticks to (CSS Positioned Layout 3 §3.1).
      sticks == ViewSticksTo(got, node)
      stuckIn == IF sticks = Null THEN <<got.view[1], got.view[2]>> ELSE LET outer == ViewFrameOf(got, sticks) IN <<outer.w - outer.border[2] - outer.border[4], outer.h - outer.border[1] - outer.border[3]>>
      pads == holder # Null /\ ~isAway
      Edge(i) == IF holder = Null THEN 0 ELSE frame.border[i] + (IF pads THEN frame.padding[i] ELSE 0)
      isView == holder = Null
      port == IF isHeld THEN <<box.x - box.margin[4] - box.away[4], box.y - box.margin[1] - box.away[1], box.x + box.w + box.margin[2] + box.away[2], box.y + box.h + box.margin[3] + box.away[3]>>
              ELSE IF isView THEN <<0 - got.scroll[1], 0 - got.scroll[2], got.view[1] - got.scroll[1], got.view[2] - got.scroll[2]>>
              ELSE IF lines # <<>> THEN Lined
              ELSE <<frame.x + Edge(4) - frame.scroll[1], frame.y + Edge(1) - frame.scroll[2], frame.x + frame.w - Edge(2) - frame.scroll[1], frame.y + frame.h - Edge(3) - frame.scroll[2]>>
      base == port[3] - port[1]
      \* Percentages of margins and padding are of the line length around the box, which its fragment knows where it has one.
      along == LayoutValues(got, IF isView THEN WebDocumentElement(got.s, got.doc) ELSE holder)[N("writing-mode")]
      edges == LayoutEdges(v, IF ModeIsTall(along) THEN port[4] - port[2] ELSE base)
      isShare == box.k = "box" /\ (IF box.k = "box" THEN N("-trimmed") \notin DOMAIN box.v ELSE FALSE) /\ (IF name \in DOMAIN v THEN FetchFind(v[name], <<37>>, 1) # 0 ELSE FALSE)
      Inset(i) == LayoutOfSide(v, <<>>, LayoutSides[i], <<>>, IF i \in {1, 3} THEN port[4] - port[2] ELSE base)
      across == [i \in 1..4 |-> <<3, 4, 1, 2>>[i]]
      Moved(i) == IF Inset(i) # Absent THEN Inset(i) ELSE IF Inset(across[i]) # Absent THEN 0 - Inset(across[i]) ELSE 0
      Margin(i) == IF isShare THEN box.margin[i] ELSE IF edges.margin[i] # Absent THEN edges.margin[i] ELSE IF box.k # "box" THEN 0
                   ELSE box.margin[i]
      Kept(i) == box.margin[i]
      Placed(i) == CASE i = 4 -> box.x - Kept(4) - port[1] [] i = 2 -> port[3] - box.x - box.w - Kept(2) [] i = 1 -> box.y - Kept(1) - port[2] [] OTHER -> port[4] - box.y - box.h - Kept(3)
      Side(prefix) == CHOOSE i \in 1..4 : prefix \o LayoutSides[i] = name
      isBorder == v[N("box-sizing")] = N("border-box")
      Size(whole, one, other) == IF isBorder THEN whole ELSE whole - box.border[one] - box.border[other] - box.padding[one] - box.padding[other]
      isRow == v[N("display")] \in TableParts \ {N("table-cell"), N("table-caption")}
      units == CASE name \in {N("width"), N("height")} -> IF box.k # "box" THEN Absent ELSE IF name = N("width") THEN Size(box.w, 2, 4) ELSE Size(box.h, 1, 3)
                 [] FetchStarts(name, N("margin-")) -> IF v[N("display")] \in TableParts \ {N("table-caption")} THEN Absent ELSE Margin(Side(N("margin-")))
                 [] FetchStarts(name, N("padding-")) -> IF isRow THEN Absent ELSE IF isShare THEN box.padding[Side(N("padding-"))] ELSE edges.padding[Side(N("padding-"))]
                 [] isAway -> IF (IF "zeroed" \in DOMAIN own[1] THEN name \in own[1].zeroed ELSE FALSE) THEN 0 ELSE IF Inset(Side(<<>>)) # Absent THEN Inset(Side(<<>>)) ELSE Placed(Side(<<>>))
                 [] v[N("position")] = N("relative") -> Moved(Side(<<>>))
                 [] OTHER -> LET side == Side(<<>>) IN LayoutOfSide(v, <<>>, LayoutSides[side], <<>>, IF side \in {1, 3} THEN stuckIn[2] ELSE stuckIn[1])
      zoom == v[N("-zoom")]
  IN IF own = <<>> THEN text ELSE IF units = Absent THEN text ELSE CssNumberText(IF zoom = OneNum THEN LayoutNum(units) ELSE NumDiv(LayoutNum(units), zoom)) \o N("px")

\* Offsets (§7.2). Every body element has no offset parent, not only the page's.
ViewOffsetHolder(s, got, element) ==
  LET v == LayoutValues(got, element)
      isFixed == v[N("position")] = N("fixed")
      Fits(node) ==
        LET up == LayoutValues(got, node) IN
        IF ShapeLocal(s, node) = N("foreignObject") THEN TRUE
        ELSE IF isFixed THEN LayoutHoldsAll(up)
        ELSE LayoutHolds(up) \/ node = WebBody(s, got.doc) \/ (v[N("position")] = N("static") /\ WebIsHtml(s, node, {N("td"), N("th"), N("table")})) \/ up[N("-zoom")] # v[N("-zoom")]
  IN IF element = WebDocumentElement(s, got.doc) \/ WebIsHtml(s, element, {N("body")}) THEN Null ELSE IF ViewIsPinned(s, got, element) THEN Null ELSE ViewFirst(s, element, Fits)
\* One that is hidden in a shadow tree gives way to its own, as in every browser (https://github.com/w3c/csswg-drafts/issues/12392).
ViewOffsetSeen(s, got, node, element) ==
  LET holder == ViewOffsetHolder(s, got, node)
      root == WebRoot(s, holder)
  IN IF holder = Null THEN Null ELSE IF WebIsShadowRoot(s, root) /\ ~WebIsIncludingAncestor(s, root, element) THEN ViewOffsetSeen(s, got, holder, element) ELSE holder
ViewOffsetParent(s, got, element) == IF got.own = <<>> THEN Null ELSE ViewOffsetSeen(s, got, element, element)
HTMLElement_get_offsetParent(s, this) == LET got == ViewOf(s, this) IN Ok(got.s, ViewOffsetParent(got.s, got, this))
ViewScrolledBy(got, node, up, i) ==
  LET holder == ViewHolder(got.s, got, node) IN
  IF ViewIsPinned(got.s, got, node) \/ holder \in {Null, up} THEN 0 ELSE (IF ViewIsScroller(got, holder) THEN ViewFrameOf(got, holder).scroll[i] ELSE 0) + ViewScrolledBy(got, holder, up, i)
ViewOffset(s, this, i) ==
  LET got == ViewOf(s, this)
      up == ViewOffsetParent(got.s, got, this)
      At(frag) == IF i = 1 THEN frag.x ELSE frag.y
      own == At(IF ViewIsTable(got, this) THEN ViewPlain(got.own) ELSE got.own[1])
      above == SelectSeq(got.frags, LAMBDA one : one.node = up /\ one.k # "marker")
      isBody == up # Null /\ up = WebBody(got.s, got.doc) /\ (IF up = Null THEN FALSE ELSE ~LayoutHolds(LayoutValues(got, up)))
      start == At(above[1]) + (IF above[1].k = "box" THEN above[1].border[IF i = 1 THEN 4 ELSE 1] - above[1].scroll[i] ELSE LayoutEdges(LayoutValues(got, up), 0).border[IF i = 1 THEN 4 ELSE 1])
      plain == ViewPlain(above)
      isTabled == IF up = Null THEN FALSE ELSE above # <<>> /\ ViewIsTable(got, up)
      \* Offsets are the same wherever the boxes between are scrolled to.
      away == ViewScrolledBy(got, this, up, i)
      whole == away + IF isTabled THEN own - (IF i = 1 THEN plain.x ELSE plain.y) - (IF LayoutValues(got, this)[N("display")] = N("table-caption") THEN 0 ELSE start - At(above[1])) ELSE IF up = Null \/ isBody \/ above = <<>> THEN own + got.scroll[i] ELSE own - start
  IN IF got.own = <<>> \/ this = WebBody(got.s, got.doc) THEN Ok(got.s, IntV(0)) ELSE Ok(got.s, ViewPixel(ViewUnzoomed(got, this, whole)))
HTMLElement_get_offsetLeft(s, this) == ViewOffset(s, this, 1)
HTMLElement_get_offsetTop(s, this) == ViewOffset(s, this, 2)
ViewOffsetSize(s, this, i) == LET got == ViewOf(s, this) IN LET box == IF ViewIsTable(got, this) \/ ~ViewIsBlock(got) THEN ViewPlain(ViewPieces(got, this)) ELSE ViewStitched(got, got.own) IN Ok(got.s, IF got.own = <<>> THEN IntV(0) ELSE ViewPixel(ViewUnzoomed(got, this, IF i = 1 THEN box.w ELSE box.h)))
HTMLElement_get_offsetWidth(s, this) == ViewOffsetSize(s, this, 1)
HTMLElement_get_offsetHeight(s, this) == ViewOffsetSize(s, this, 2)

\* The visibility checks of §7.1.
\* Whether an option or a group of them shows in a list box, whose rows the layout leaves to the control.
ViewIsListed(got, node) ==
  LET ups == LayoutUps(got.s, node)
      at == WebFirstOf([i \in DOMAIN ups |-> WebIsHtml(got.s, ups[i], {N("select")})] \o <<>>, {TRUE}, 1)
      select == ups[at]
  IN IF at = 1 \/ at > Len(ups) THEN FALSE
     ELSE WebIsHtml(got.s, node, {N("option"), N("optgroup")}) /\ (WebIsMultiple(got.s, select) \/ WebDisplaySize(got.s, select) # NumFromInt(1))
          /\ (\E i \in DOMAIN got.frags : got.frags[i].node = select) /\ \A i \in 1..(at - 1) : CssComputed(got.s, got.cx, [node |-> ups[i], pseudo |-> <<>>], N("display")) \notin {N("none"), N("contents")}
Element_checkVisibility(s, this, a) ==
  LET got == ViewOf(s, this)
      Asks(name) == WebHasOption(a[1], name) /\ a[1][name] = True
      IsOn(node, Test(_)) == SelectSeq(LayoutUps(got.s, node), Test) # <<>>
      isShown == (got.own # <<>> \/ (got.cx # Absent /\ (IF got.cx = Absent THEN FALSE ELSE ViewIsListed(got, this)))) /\ SkipAt(got, this) # "hidden"
      isClear == (Asks("opacityProperty") \/ Asks("checkOpacity")) /\ IsOn(this, LAMBDA at : NumIsZero(CssClamp(MatrixFactor(CssTokensOf(LayoutValues(got, at)[N("opacity")])[1]), 0, 1)))
      isInvisible == (Asks("visibilityProperty") \/ Asks("checkVisibilityCSS")) /\ LayoutValues(got, this)[N("visibility")] # N("visible")
      isSkipped == Asks("contentVisibilityAuto") /\ SkipAt(got, this) # "none"
  IN Ok(got.s, Bool(IF ~isShown THEN FALSE ELSE ~isClear /\ ~isInvisible /\ ~isSkipped))

\* The visual viewport (§11), which the host never zooms or pans on its own.
Window_get_visualViewport(s, this) == IF WebIsActive(s, WebPage(s).document) THEN WebSame(s, WebPage(s).document, "visualViewport", "VisualViewport", [doc |-> WebPage(s).document]) ELSE Ok(s, Null)
VisualViewport_get_offsetLeft(s, this) == Ok(s, IntV(0))
VisualViewport_get_offsetTop(s, this) == Ok(s, IntV(0))
VisualViewport_get_scale(s, this) == Ok(s, IntV(IF WebIsActive(s, Slots(s, this).doc) THEN 1 ELSE 0))
ViewVisual(s, this, Pick(_)) == LET doc == Slots(s, this).doc IN IF ~WebIsActive(s, doc) THEN Ok(s, IntV(0)) ELSE LET got == ViewOf(s, doc) IN Ok(got.s, Num(LayoutNum(Pick(got))))
VisualViewport_get_pageLeft(s, this) == ViewVisual(s, this, LAMBDA got : got.scroll[1])
VisualViewport_get_pageTop(s, this) == ViewVisual(s, this, LAMBDA got : got.scroll[2])
VisualViewport_get_width(s, this) == ViewVisual(s, this, LAMBDA got : got.view[1])
VisualViewport_get_height(s, this) == ViewVisual(s, this, LAMBDA got : got.view[2])
