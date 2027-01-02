\* Insertion carets (https://drafts.csswg.org/css-ui-4/#the-insertion-caret). Only one that caret-animation keeps from blinking shows, since
\* the host decides when others do.

\* The caret of a page as [point, element, shape], or Absent.
CaretSeen(got, id) ==
  LET s == got.s
      page == WebPageAt(s, id)
      start == Slots(s, page.selected).start
      isText == WebIs(s, start.node, "Text")
      kids == IF isText THEN <<>> ELSE WebChildren(s, start.node)
      IsText(i) == IF i \in DOMAIN kids THEN WebIs(s, kids[i], "Text") ELSE FALSE
      element == IF isText THEN WebFlatParent(s, start.node) ELSE start.node
      host == CaretHost(s, start.node)
      Value(name) == CssComputed(s, got.cx, LayoutTarget(element), name)
  IN IF got.cx = Absent \/ page.selected = Null THEN Absent
     ELSE IF start # Slots(s, page.selected).end \/ WebRangeRoot(s, page.selected) # got.doc THEN Absent
     ELSE IF host = Null \/ page.focused \notin {Null, host} THEN Absent
     ELSE IF Value(N("caret-animation")) # N("manual") \/ UserIsUnselectable(s, got.cx, element) THEN Absent
     ELSE [element |-> element, shape |-> Value(N("caret-shape")),
           point |-> CASE IsText(start.offset) -> WebPoint(kids[start.offset], Len(O(s, kids[start.offset]).slots.data)) [] IsText(start.offset + 1) -> WebPoint(kids[start.offset + 1], 0) [] OTHER -> start]
\* The units of the letter after a caret, from one to before another, or Absent.
CaretCover(got, caret) ==
  LET units == O(got.s, caret.point.node).slots.data
      from == caret.point.offset + 1
      own == SelectSeq(got.frags, LAMBDA one : IF one.node # caret.point.node \/ one.k # "text" THEN FALSE ELSE ~ViewIsGap(one) /\ ~one.isShut /\ one.from <= from /\ from < one.to)
  IN IF ~WebIs(got.s, caret.point.node, "Text") THEN Absent ELSE IF own = <<>> THEN Absent ELSE <<from, LayoutMin(BreakClusters(units, from, Len(units) + 1)[1], own[1].to)>>
\* A block caret over a letter shows as a highlight does.
CaretLayer(got, id) ==
  LET caret == CaretSeen(got, id)
      cover == CaretCover(got, caret)
      At(unit) == WebPoint(caret.point.node, unit - 1)
  IN IF caret = Absent THEN <<>> ELSE IF caret.shape # N("block") \/ cover = Absent THEN <<>> ELSE <<[pseudo |-> N("-caret"), ranges |-> <<[start |-> At(cover[1]), end |-> At(cover[2])]>>]>>
\* A caret's color and that of the letter under it, which are of the text's own color for auto. A block is half as opaque then.
CaretInks(got, element, isBlock, color) ==
  LET told == CssNoSpace(CssTokensOf(CssComputed(got.s, got.cx, LayoutTarget(element), N("caret-color"))))
      Of(i) == LET text == CssRawText(<<told[i]>>) IN IF text = N("auto") THEN Absent ELSE CssColorOfText(IF WebLower(text) = N("currentcolor") THEN color ELSE text, CssAbsolute)
      own == CssColorOfText(color, CssAbsolute)
      fill == IF Of(1) # Absent THEN Of(1) ELSE IF isBlock THEN [own EXCEPT !.alpha = NumMul(@, PathHalf)] ELSE own
      \* The color of a letter that the caret would hide is up to the host.
      ink == IF Len(told) > 1 THEN Of(2) ELSE IF fill # own THEN Absent ELSE CssColorOfText(IF CssIsDark(fill) THEN N("white") ELSE N("black"), CssAbsolute)
  IN [fill |-> CssColorText(fill), ink |-> IF ink = Absent THEN Absent ELSE CssColorText(ink)]
\* The page's fragments, where the one that a caret stands in has the field caret with the caret's box.
CaretShown(got, id) ==
  LET caret == CaretSeen(got, id)
      cover == CaretCover(got, caret)
      offset == caret.point.offset
      Holds(one) ==
        IF one.k # "text" THEN FALSE ELSE IF one.node = LayoutPseudo(caret.element, <<>>) THEN TRUE ELSE IF one.node # caret.point.node \/ ViewIsGap(one) THEN FALSE
        ELSE one.from <= offset + 1 /\ (IF cover = Absent THEN offset + 1 <= one.to ELSE offset + 1 < one.to)
      own == SelectSeq([i \in DOMAIN got.frags |-> i] \o <<>>, LAMBDA i : Holds(got.frags[i]))
  IN IF caret = Absent THEN got ELSE IF (caret.shape = N("block") /\ cover # Absent) \/ own = <<>> THEN got
     ELSE [got EXCEPT !.frags[own[Len(own)]] = [caret |-> CaretBox(got, caret, cover, @)] @@ @]
\* The place of a caret in a text fragment. One at a line's end stays where the box that clips it can show it.
CaretBox(got, caret, cover, one) ==
  LET v == LayoutValues(got, caret.element)
      isOwn == one.node # caret.point.node
      Cut(from, to) == IF isOwn THEN one ELSE ViewTextCut(got.s, O(got.s, one.node).slots.data, one, from, to)
      isTall == ModeIsTall(one.mode)
      edge == Cut(caret.point.offset + 1, caret.point.offset + 1)
      isBack == (IF isOwn THEN v[N("direction")] = N("rtl") ELSE one.isBack) # (one.mode = N("sideways-lr"))
      pixel == LayoutMax(LayoutUnits(v[N("-zoom")]), 64)
      isLine == caret.shape = N("underscore")
      size ==
        IF caret.shape \notin {N("block"), N("underscore")} THEN pixel ELSE IF cover = Absent THEN one.font.advance
        ELSE LET letter == Cut(cover[1], cover[2]) IN IF isTall THEN letter.h ELSE letter.w
      thick == LayoutMax((one.font.size \div 640) * 64, pixel)
      start == (IF isTall THEN edge.y ELSE edge.x) - (IF isBack THEN size ELSE 0)
      axis == IF isTall THEN 2 ELSE 1
      ups == SelectSeq(LayoutUps(got.s, caret.element), LAMBDA up : IF LayoutTarget(up) \notin DOMAIN got.cx.known THEN FALSE ELSE LayoutValues(got, up)[N("overflow-") \o <<119 + axis>>] # N("visible"))
      boxes == IF ups = <<>> THEN <<>> ELSE SelectSeq(got.frags, LAMBDA frag : frag.node = ups[1] /\ frag.k = "box")
      low == IF isTall THEN boxes[1].y + boxes[1].border[1] ELSE boxes[1].x + boxes[1].border[4]
      room == LayoutMax(boxes[1].scroll[axis], IF isTall THEN boxes[1].h - boxes[1].border[1] - boxes[1].border[3] ELSE boxes[1].w - boxes[1].border[2] - boxes[1].border[4])
      at == IF boxes = <<>> THEN start ELSE LayoutMax(LayoutMin(start, low + room - size), LayoutMin(start, low))
  IN IF isTall THEN <<IF isLine /\ one.mode = N("sideways-lr") THEN one.x + one.w - thick ELSE one.x, at, IF isLine THEN thick ELSE one.w, size>>
     ELSE <<at, IF isLine THEN one.y + one.h - thick ELSE one.y, size, IF isLine THEN thick ELSE one.h>>
CaretRow(got, frag, common) ==
  LET box == frag.caret
      element == IF frag.node.type = "pseudo" THEN frag.node.of ELSE WebFlatParent(got.s, frag.node)
      Value(name) == CssComputed(got.s, got.cx, LayoutTarget(element), name)
      inks == CaretInks(got, element, Value(N("caret-shape")) = N("block"), Value(N("color")))
  IN SketchBare(got, frag.node, common, [frag EXCEPT !.x = box[1], !.y = box[2], !.w = box[3], !.h = box[4]], N("fill") :> QuoteJSONString(inks.fill))
