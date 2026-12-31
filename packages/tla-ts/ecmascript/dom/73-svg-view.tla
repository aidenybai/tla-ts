\* What a page reads of the layout of SVG (SVG 2 §4.6, §5.10, §10.7 and §11.10).
ShapeGot(s, node) == ViewOf(s, node)
\* The coordinate system of what is in an element, in the box of its outermost svg element.
ShapeSpace(g, node) ==
  LET up == ShapeSpace(g, WebFlatParent(g.s, node))
      own == ShapeOwn(g, node, up.view)
      flat == IF own.m = Absent THEN MatrixIdentity ELSE own.m
      port == ShapePanned(g, node, ShapeBoxSize(g, node))
  IN IF ShapeLocal(g.s, node) = <<>> THEN [m |-> MatrixIdentity, view |-> <<PosZero, PosZero>>]
     ELSE IF ShapeIsOuter(g.s, node) THEN [m |-> IF port.m = Absent THEN MatrixIdentity ELSE port.m, view |-> port.view]
     ELSE [m |-> MatrixTimes(up.m, flat), view |-> own.view]
\* Whether an element's own width and height set its size (SVG §8.2).
ShapeIsSized(s, node) == ShapeLocal(s, node) \in {N("rect"), N("image"), N("foreignObject")}
ShapeUsed(got, node, name) ==
  LET view == ShapeSpace(got, node).view
  IN CssNumberText(IF ShapeLocal(got.s, node) = N("image") THEN ShapeExtent(got, node, name, view) ELSE ShapeSide(got, node, name, view)) \o N("px")
\* The content box of an outermost svg element, or what its attributes ask for outside of a page.
ShapeContent(g, node) ==
  LET own == SelectSeq(g.frags, LAMBDA one : one.node = node /\ one.k = "box")
      box == own[1]
      Edge(i) == box.border[i] + box.padding[i]
  IN IF own = <<>> THEN Absent ELSE <<LayoutNum(box.x + Edge(4)), LayoutNum(box.y + Edge(1)), LayoutNum(box.w - Edge(2) - Edge(4)), LayoutNum(box.h - Edge(1) - Edge(3))>>
ShapeBoxSize(g, node) ==
  LET box == ShapeContent(g, node)
      Asked(name, default) == LET length == ShapeLength(g, node, name, <<NumFromInt(100), NumFromInt(100)>>) IN IF length = Absent THEN NumFromInt(default) ELSE length
  IN IF box # Absent THEN <<box[3], box[4]>> ELSE <<Asked(N("width"), 300), Asked(N("height"), 150)>>
ShapeOuter(s, node) == IF node = Null THEN Null ELSE IF ShapeLocal(s, node) = <<>> THEN Null ELSE IF ShapeIsOuter(s, node) THEN node ELSE ShapeOuter(s, WebFlatParent(s, node))
ShapeBoxOf(got, node, how) == ShapeBoxIn(got, node, ShapeSpace(got, node).view, MatrixIdentity, how)
ShapeRect(s, iface, box) ==
  LET all == IF box = Absent THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE box
  IN GeometryMake(s, iface, [x |-> Num(all[1]), y |-> Num(all[2]), width |-> Num(SvgFloat(NumSub(all[3], all[1]))), height |-> Num(SvgFloat(NumSub(all[4], all[2])))])
SVGGraphicsElement_getBBox(s, this, a) ==
  LET got == ShapeGot(s, this)
      Is(name) == a[1][name] = True
  IN ShapeRect(got.s, "DOMRect", ShapeBoxOf(got, this, [ShapeHow EXCEPT !.fill = Is("fill"), !.stroke = Is("stroke"), !.markers = Is("markers"), !.clipped = Is("clipped")]))
\* The matrix to the nearest element that makes a viewport, with that one's own.
ShapeRise(g, node, isFirst) ==
  LET up == WebFlatParent(g.s, node)
      own == ShapeOwn(g, node, ShapeSpace(g, up).view).m
      flat == IF own = Absent THEN MatrixIdentity ELSE own
      port == ShapePort(g, node, ShapeBoxSize(g, node)).m
  IN IF ShapeIsOuter(g.s, node) THEN IF isFirst THEN ShapeSpace(g, node).m ELSE IF port = Absent THEN MatrixIdentity ELSE port ELSE IF ShapeLocal(g.s, node) = <<>> THEN MatrixIdentity
     ELSE IF ShapeLocal(g.s, node) = N("svg") /\ ~isFirst THEN flat ELSE MatrixTimes(ShapeRise(g, up, FALSE), flat)
SVGGraphicsElement_getCTM(s, this, a) ==
  LET got == ShapeGot(s, this) IN IF got.cx = Absent THEN Ok(got.s, Null) ELSE GeometryMake(got.s, "DOMMatrix", ShapeRise(got, this, TRUE))
SVGGraphicsElement_getScreenCTM(s, this, a) ==
  LET got == ShapeGot(s, this)
      outer == ShapeOuter(got.s, this)
      box == IF outer = Null THEN Absent ELSE ShapeContent(got, outer)
      turn == LayoutTurnOf(got, got.frags, outer, Null)
      placed == IF box = Absent THEN MatrixIdentity ELSE MatrixMove(box[1], box[2], PosZero)
      whole == MatrixTimes(IF turn = Absent THEN placed ELSE MatrixTimes(turn, placed), ShapeSpace(got, this).m)
  IN IF got.cx = Absent THEN Ok(got.s, Null) ELSE GeometryMake(got.s, "DOMMatrix", whole)

\* Shapes (§10.7).
ShapePathOf(got, node) == ShapePieces(got, node, ShapeSpace(got, node).view)
ShapeCovers(got, node, p) == PathIsFilled(ShapePathOf(got, node), p, ShapeValue(got, node, N("fill-rule")) = N("evenodd"))
ShapeEdges(got, node, p) ==
  LET space == ShapeSpace(got, node)
      style == ShapeStroke(got, node, space.view)
      isFixed == ShapeIsFixed(got, node)
      host == ShapeHost(got, node, space.m)
      pieces == IF isFixed THEN PathMappedAll(host, ShapePathOf(got, node)) ELSE ShapePathOf(got, node)
      at == IF isFixed THEN PathMapped(host, p) ELSE p
      subpaths == IF style.dashes = <<>> THEN PathSubpaths(pieces) ELSE PathStrokes(pieces, style)
  IN NumLess(PosZero, style.width) /\ \E i \in DOMAIN subpaths : PathIsStroked(subpaths[i], at, style)
ShapeIsEmpty(box) == IF box = Absent THEN TRUE ELSE box[1] = box[3] \/ box[2] = box[4]
ShapeAsk(s, this, init, Test(_, _)) ==
  LET got == ShapeGot(s, this)
      p == <<init["x"].value, init["y"].value>>
  IN Ok(got.s, IF NumIsFinite(p[1]) /\ NumIsFinite(p[2]) THEN Bool(Test(got, p)) ELSE False)
SVGGeometryElement_isPointInFill(s, this, a) == ShapeAsk(s, this, a[1], LAMBDA got, p : ShapeCovers(got, this, p))
SVGGeometryElement_isPointInStroke(s, this, a) == ShapeAsk(s, this, a[1], LAMBDA got, p : ShapeEdges(got, this, p))
SVGGeometryElement_getTotalLength(s, this, a) == LET got == ShapeGot(s, this) IN Ok(got.s, Num(SvgFloat(PathLength(ShapePathOf(got, this)))))
ShapePoint(s, p) == GeometryMake(s, "DOMPoint", SvgPointAt(Num(SvgFloat(p[1])), Num(SvgFloat(p[2]))))
SVGGeometryElement_getPointAtLength(s, this, a) ==
  LET got == ShapeGot(s, this)
      pieces == ShapePathOf(got, this)
  IN IF pieces = <<>> THEN WebThrow(got.s, "InvalidStateError") ELSE ShapePoint(got.s, PathPointAt(pieces, a[1].value))

\* What an svg element draws in a rectangle of its own coordinates (§5.10.1).
ShapeLeaves(got, node) == SelectSeq(WebDescendants(got.s, node), LAMBDA one : ShapeLocal(got.s, one) \in (ShapeGeometry \cup {N("text"), N("image"), N("use")}) /\ LayoutTarget(one) \in DOMAIN got.cx.known)
ShapeMeets(got, outer, node, init, isWhole) ==
  LET m == MatrixTimes(MatrixInverse(ShapeSpace(got, outer).m), ShapeSpace(got, node).m)
      box == ShapeBoxIn(got, node, ShapeSpace(got, node).view, m, ShapeHow)
      left == init.x.value
      top == init.y.value
      right == NumAdd(left, init.width.value)
      bottom == NumAdd(top, init.height.value)
      path == PathMappedAll(m, ShapePathOf(got, node))
      edges == ConcatMap(PathSubpaths(path), PathLoop)
      half == IF ShapeIsStroked(got, node) THEN NumMul(ShapeSide(got, node, N("stroke-width"), <<OneNum, OneNum>>), PathHalf) ELSE PosZero
      grown == <<NumSub(left, half), NumSub(top, half), NumAdd(right, half), NumAdd(bottom, half)>>
      clip == ShapeClip(got, node, ShapeSpace(got, node).view, m)
      isDrawn == \/ ShapeLocal(got.s, node) \notin ShapeGeometry
                 \/ ShapeValue(got, node, N("fill")) # N("none") /\ (PathIsFilled(path, <<left, top>>, FALSE) \/ \E i \in DOMAIN edges : PathCrosses(edges[i][1], edges[i][2], <<left, top, right, bottom>>))
                 \/ ShapeIsStroked(got, node) /\ \E i \in DOMAIN edges : PathCrosses(edges[i][1], edges[i][2], grown)
  IN IF box = Absent THEN FALSE
     ELSE IF isWhole THEN ~NumLess(box[1], left) /\ ~NumLess(box[2], top) /\ ~NumLess(right, box[3]) /\ ~NumLess(bottom, box[4])
     ELSE NumLess(box[1], grown[3]) /\ NumLess(grown[1], box[3]) /\ NumLess(box[2], grown[4]) /\ NumLess(grown[2], box[4]) /\ isDrawn
          /\ (IF clip = Absent THEN TRUE ELSE NumLess(clip[1], right) /\ NumLess(left, clip[3]) /\ NumLess(clip[2], bottom) /\ NumLess(top, clip[4]))
ShapeFound(s, this, a, isWhole) ==
  LET got == ShapeGot(s, this)
      rect == Slots(got.s, a[1])
      nodes == IF got.cx = Absent THEN <<>> ELSE SelectSeq(ShapeLeaves(got, this), LAMBDA one : (a[2] = Null \/ WebIsIncludingAncestor(got.s, a[2], one)) /\ ShapeValue(got, one, N("pointer-events")) # N("none") /\ ShapeMeets(got, this, one, rect, isWhole))
  IN GeometryMake(got.s, "NodeList", [filter |-> [kind |-> "static", nodes |-> nodes], root |-> this])
SVGSVGElement_getIntersectionList(s, this, a) == ShapeFound(s, this, a, FALSE)
SVGSVGElement_getEnclosureList(s, this, a) == ShapeFound(s, this, a, TRUE)
ShapeChecked(s, this, a, isWhole) ==
  LET got == ShapeGot(s, this) IN Ok(got.s, Bool(got.cx # Absent /\ (LET leaves == SelectSeq(ShapeLeaves(got, this), LAMBDA one : WebIsIncludingAncestor(got.s, a[1], one)) IN
                                          leaves # <<>> /\ \A i \in DOMAIN leaves : ShapeMeets(got, this, leaves[i], Slots(got.s, a[2]), isWhole))))
SVGSVGElement_checkIntersection(s, this, a) == ShapeChecked(s, this, a, FALSE)
SVGSVGElement_checkEnclosure(s, this, a) == ShapeChecked(s, this, a, TRUE)

\* Text (§11.10.1).
ShapeRead(s, this) ==
  LET got == ShapeGot(s, this) IN [s |-> got.s, got |-> got, letters |-> IF got.cx = Absent THEN <<>> ELSE IF LayoutTarget(this) \notin DOMAIN got.cx.known THEN <<>> ELSE IF \E up \in Range(LayoutUps(got.s, this)) : WebIs(got.s, up, "SVGElement") /\ (IF WebIs(got.s, up, "SVGElement") THEN ~ShapeIsShown(got, up) ELSE FALSE) THEN <<>> ELSE ShapeOpenLetters(got, this, ShapeSpace(got, this).view)]
SVGTextContentElement_getNumberOfChars(s, this, a) == LET read == ShapeRead(s, this) IN Ok(read.s, IntV(Len(read.letters)))
ShapeAdvances(letters) == SvgFloat(WebFold(LAMBDA sum, one : NumAdd(sum, one.w), PosZero, letters))
SVGTextContentElement_getComputedTextLength(s, this, a) == LET read == ShapeRead(s, this) IN Ok(read.s, Num(ShapeAdvances(read.letters)))
\* An index that is a Number, as an integer no more than a length.
ShapeIndex(v, length) == IF v.value.k = "int" THEN LayoutMin(v.value.i, length) ELSE length
SVGTextContentElement_getSubStringLength(s, this, a) ==
  LET read == ShapeRead(s, this)
      n == Len(read.letters)
      at == ShapeIndex(a[1], n)
      count == ShapeIndex(a[2], n)
  IN IF at >= n THEN WebThrow(read.s, "IndexSizeError") ELSE Ok(read.s, Num(ShapeAdvances(SubSeq(read.letters, at + 1, LayoutMin(n, at + count)))))
\* The letter that a tail goes with, or the letter itself.
ShapeCluster(letters, at) == IF letters[at].isTail /\ at > 1 THEN ShapeCluster(letters, at - 1) ELSE letters[at]
\* Where the baseline of a letter starts or ends.
ShapeEdge(one, isEnd) ==
  IF isEnd = one.isBack THEN <<one.x, one.y>> ELSE PathAdd(<<one.x, one.y>>, PathMapped(IF NumIsZero(one.way) THEN MatrixIdentity ELSE MatrixTurn(one.way), <<one.w, PosZero>>))
ShapeLetterAt(s, this, v, Give(_, _)) ==
  LET read == ShapeRead(s, this)
      at == ShapeIndex(v, Len(read.letters))
  IN IF at >= Len(read.letters) THEN WebThrow(read.s, "IndexSizeError") ELSE Give(read.s, ShapeCluster(read.letters, at + 1))
SVGTextContentElement_getStartPositionOfChar(s, this, a) == ShapeLetterAt(s, this, a[1], LAMBDA t, one : ShapePoint(t, ShapeEdge(one, FALSE)))
SVGTextContentElement_getEndPositionOfChar(s, this, a) == ShapeLetterAt(s, this, a[1], LAMBDA t, one : ShapePoint(t, ShapeEdge(one, TRUE)))
SVGTextContentElement_getExtentOfChar(s, this, a) == ShapeLetterAt(s, this, a[1], LAMBDA t, one : ShapeRect(t, "DOMRect", PathBoxOf(ShapeCell(one))))
SVGTextContentElement_getRotationOfChar(s, this, a) == ShapeLetterAt(s, this, a[1], LAMBDA t, one : Ok(t, Num(SvgFloat(one.turn))))
ShapeIsInCell(one, p) ==
  LET cell == ShapeCell(one) IN \A i \in 1..4 : LET next == cell[(i % 4) + 1] IN ~NumLess(PathCross(PathMinus(next, cell[i]), PathMinus(p, cell[i])), PosZero)
SVGTextContentElement_getCharNumAtPosition(s, this, a) ==
  LET read == ShapeRead(s, this)
      found == {i \in DOMAIN read.letters : ~read.letters[i].isTail /\ ShapeIsInCell(read.letters[i], <<a[1]["x"].value, a[1]["y"].value>>)}
  IN Ok(read.s, IntV(IF found = {} THEN -1 ELSE (CHOOSE i \in found : \A other \in found : other <= i) - 1))
SVGTextContentElement_selectSubString(s, this, a) ==
  LET read == ShapeRead(s, this)
      n == Len(read.letters)
      at == ShapeIndex(a[1], n)
      last == read.letters[LayoutMax(1, LayoutMin(n, at + ShapeIndex(a[2], n)))]
      selection == Document_getSelection(read.s, O(read.s, this).slots.doc, <<>>)
  IN IF at >= n THEN WebThrow(read.s, "IndexSizeError")
     ELSE Selection_setBaseAndExtent(selection.s, Val(selection), <<read.letters[at + 1].node, IntV(read.letters[at + 1].at), last.node, IntV(last.at + (IF ShapeIndex(a[2], n) = 0 THEN 0 ELSE 1))>>)

\* A point of a fragment of an SVG element, in the element's own coordinates.
ShapePointAt(frag, point) ==
  LET offset == <<NumSub(point[1], LayoutNum(frag.x)), NumSub(point[2], LayoutNum(frag.y))>>
  IN PathAdd(frag.at, PathMapped(MatrixInverse(frag.lin), offset))
\* Whether a point takes the pointer for a fragment of an SVG element (§15.5). The point is one in the fragment's own coordinates.
ShapeIsHit(got, frag, point) ==
  LET node == frag.node
      local == ShapeLocal(got.s, node)
  IN IF local \in ShapeGroups THEN ShapeValue(got, node, N("pointer-events")) = N("bounding-box")
     ELSE ShapeTakes(got, node, ShapePointAt(frag, point), ShapeSpace(got, node).view, {})
\* Whether what an element shows is at a point of its own coordinates. users has the use elements that show it.
ShapeTakes(got, node, p, view, users) ==
  LET local == ShapeLocal(got.s, node)
      use == ShapeUse(got, node, view, users)
      Kid(kid) == LET own == ShapeOwn(got, kid, view) IN IF own.m = Absent THEN FALSE ELSE ShapeTakes(got, kid, PathMapped(MatrixInverse(own.m), p), own.view, users)
      events == ShapeValue(got, node, N("pointer-events"))
      isShown == ShapeValue(got, node, N("visibility")) = N("visible")
      isPainted == events \in {N("auto"), N("visiblepainted"), N("painted")}
      hasFill == IF isPainted THEN ShapeValue(got, node, N("fill")) # N("none") ELSE events \in {N("visiblefill"), N("fill"), N("visible"), N("all")}
      hasEdge == IF isPainted THEN ShapeValue(got, node, N("stroke")) # N("none") ELSE events \in {N("visiblestroke"), N("stroke"), N("visible"), N("all")}
      isOpen == events \in {N("painted"), N("fill"), N("stroke"), N("all")} \/ isShown
      letters == SelectSeq(ShapeOpenLetters(got, node, view), LAMBDA one : users # {} \/ one.up = node)
  IN CASE events = N("none") -> FALSE
       [] events = N("bounding-box") -> TRUE
       [] local \in ShapeGroups \cup {N("symbol")} -> \E i \in DOMAIN ShapeKids(got, node) : Kid(ShapeKids(got, node)[i])
       [] local = N("use") -> IF use = Absent THEN FALSE ELSE ShapeTakes(got, use.of, PathMapped(MatrixInverse(use.m), p), use.view, users \cup {node})
       [] ~isOpen -> FALSE
       [] local \in {N("rect"), N("circle"), N("ellipse")} /\ (IF local \in {N("rect"), N("circle"), N("ellipse")} THEN ShapeIsEmpty(PathBox(ShapePathOf(got, node))) ELSE FALSE) -> FALSE
       [] local \in ShapeGeometry -> (hasFill /\ ShapeCovers(got, node, p)) \/ (hasEdge /\ ShapeEdges(got, node, p))
       [] local \in {N("text"), N("tspan")} -> (hasFill \/ hasEdge) /\ \E i \in DOMAIN letters : ShapeIsInCell(letters[i], p)
       [] OTHER -> TRUE
SVGPathElement_getTotalLength(s, this, a) == SVGGeometryElement_getTotalLength(s, this, a)
SVGPathElement_getPointAtLength(s, this, a) == SVGGeometryElement_getPointAtLength(s, this, a)
\* Path data (SVG Paths §7.2). Browsers take any object with a type and values for a segment.
PathSegmentFields ==
  <<[name |-> "type", key |-> SV("type"), t |-> [k |-> "DOMString", isNullEmpty |-> FALSE], required |-> TRUE, default |-> Absent],
    [name |-> "values", key |-> SV("values"), t |-> [k |-> "sequence", t |-> [k |-> "float", isSingle |-> TRUE, isUnrestricted |-> TRUE]], required |-> TRUE, default |-> Absent]>>
PathSegmentMake(s, segment) ==
  LET values == WebFrozenArray(s, [i \in DOMAIN segment.values |-> Num(segment.values[i])] \o <<>>) IN WebAlloc(values.s, "SVGPathSegment", [type |-> Str(<<segment.type>>), values |-> Val(values)])
WebSlots_SVGPathSegment == {"type", "values"}
PathOwnData(s, node) == PathParse(WebAttrOf(s, node, <<100>>))
SVGPathData_getPathData(s, this, a) ==
  LET own == PathOwnData(s, this)
      pieces == PathPieces(own)
      Flat(piece) ==
        [type |-> CASE piece.kind = "move" -> 77 [] piece.kind = "line" -> 76 [] piece.kind = "curve" -> 67 [] OTHER -> 90,
         values |-> IF piece.kind = "close" THEN <<>> ELSE [i \in 1..(2 * Len(piece.points)) |-> SvgFloat(piece.points[(i + 1) \div 2][IF i % 2 = 1 THEN 1 ELSE 2])] \o <<>>]
      list == IF a[1]["normalize"] = True THEN [i \in DOMAIN pieces |-> Flat(pieces[i])] \o <<>> ELSE own
      made == WebFold(LAMBDA acc, segment : LET one == PathSegmentMake(acc.s, segment) IN [s |-> one.s, list |-> Append(acc.list, one.v)], [s |-> s, list |-> <<>>], list)
  IN CreateArrayFromList(made.s, made.list)
SVGPathData_setPathData(s, this, a) ==
  LET given == a[1]
      IsGood(i) ==
        LET type == given[i]["type"].value
            values == given[i]["values"]
        IN IF Len(type) # 1 THEN FALSE ELSE PathCount(type[1]) = Len(values) /\ (\A k \in DOMAIN values : NumIsFinite(values[k].value)) /\ (i > 1 \/ PathUpper(type[1]) = 77)
              /\ (PathUpper(type[1]) # 65 \/ (IF Len(values) = 7 THEN \A k \in {4, 5} : NumIsZero(values[k].value) \/ values[k].value = OneNum ELSE FALSE))
      bad == {i \in DOMAIN given : ~IsGood(i)}
      kept == IF bad = {} THEN given ELSE SubSeq(given, 1, (CHOOSE i \in bad : \A other \in bad : i <= other) - 1)
  IN IF kept = <<>> THEN Element_removeAttribute(s, this, <<SV("d")>>) ELSE WebSetText(s, this, <<100>>, PathText([i \in DOMAIN kept |-> [type |-> kept[i]["type"].value[1], values |-> [k \in DOMAIN kept[i]["values"] |-> kept[i]["values"][k].value]]]))
SVGPathElement_getPathSegmentAtLength(s, this, a) ==
  LET own == PathOwnData(s, this)
      made == PathSegmentMake(s, own[PathFind(PathPieces(own), 1, MathMax2(a[1].value, PosZero)).piece.i])
  IN IF own = <<>> THEN Ok(s, Null) ELSE Ok(made.s, made.v)
