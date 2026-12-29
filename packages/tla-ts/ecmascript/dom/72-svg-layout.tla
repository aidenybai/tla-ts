\* The layout of SVG (SVG 2 §8, §10 and §11), whose outer svg element is a replaced box in the page. A matrix maps an element's
\* coordinates, and a view is the width and height of its viewport as Numbers. g is a layout, whose cx is Absent outside of a page.
ShapeGeometry == {N("rect"), N("circle"), N("ellipse"), N("line"), N("polyline"), N("polygon"), N("path")}
ShapeGroups == {N("g"), N("a"), N("switch"), N("svg"), N("symbol")}
ShapeSpans == {N("tspan"), N("textPath"), N("a")}
ShapeDrawn == ShapeGeometry \cup {N("g"), N("a"), N("switch"), N("svg"), N("use"), N("text"), N("image"), N("foreignObject")}
ShapeLocal(s, node) == IF node = Null THEN <<>> ELSE IF WebIs(s, node, "SVGElement") THEN O(s, node).slots.local ELSE <<>>
ShapeIsOuter(s, node) == ShapeLocal(s, node) = N("svg") /\ (LET up == WebFlatParent(s, node) IN ShapeLocal(s, up) \in {<<>>, N("foreignObject")})
ShapeValue(g, node, name) ==
  LET known == CssKnown(g.cx, LayoutTarget(node)).values
      hints == SelectSeq(CssSvgHints(g.s, node), LAMBDA one : one.name = name)
  IN IF g.cx = Absent THEN IF hints = <<>> THEN CssInitialOf(name) ELSE hints[Len(hints)].value
     ELSE IF name \in DOMAIN known THEN known[name] ELSE CssComputed(g.s, g.cx, LayoutTarget(node), name)
ShapeFontSize(g, node) ==
  LET text == ShapeValue(g, node, N("font-size")) IN IF g.cx = Absent THEN NumFromInt(16) ELSE CssPixelsOf(text)
\* A number in some unit, whose percentages are of base.
ShapeMeasured(g, node, n, unit, base) ==
  LET Times(top, bottom) == NumDiv(NumMul(n, top), NumFromInt(bottom))
      window == IF g.cx = Absent THEN <<PosZero, PosZero>> ELSE g.cx.view
  IN CASE unit \in {<<>>, N("px")} -> n
       [] unit = <<37>> -> Times(base, 100)
       [] unit \in DOMAIN MatrixUnits -> NumDiv(NumMul(n, NumFromInt(MatrixUnits[unit][1])), NumFromInt(MatrixUnits[unit][2]))
       [] unit = N("em") -> Times(ShapeFontSize(g, node), 1)
       [] unit \in {N("ex"), N("ch"), N("cap")} -> IF g.cx = Absent THEN Times(ShapeFontSize(g, node), 2) ELSE Times(NumMul(ShapeFontSize(g, node), FontShare(g.s, g.cx, LayoutTarget(node), unit)), 1)
       [] unit = N("rem") -> Times(IF g.cx = Absent THEN NumFromInt(16) ELSE ShapeFontSize(g, WebDocumentElement(g.s, O(g.s, node).slots.doc)), 1)
       [] unit = N("vw") -> Times(window[1], 100)
       [] unit = N("vh") -> Times(window[2], 100)
       [] unit = N("vmin") -> Times(MathMin2(window[1], window[2]), 100)
       [] unit = N("vmax") -> Times(MathMax2(window[1], window[2]), 100)
       [] OTHER -> PosZero
ShapeDiagonal(view) == NumDiv(MathHypot(view), MathSqrt(NumFromInt(2)))
ShapeBase(name, view) ==
  CASE name \in {<<120>>, N("width"), N("cx"), N("rx"), N("x1"), N("x2"), N("dx")} -> view[1]
    [] name \in {<<121>>, N("height"), N("cy"), N("ry"), N("y1"), N("y2"), N("dy")} -> view[2]
    [] OTHER -> ShapeDiagonal(view)
\* A property's length, which is Absent for a word.
ShapeLength(g, node, name, view) ==
  LET text == ShapeValue(g, node, name)
      ts == CssTokensOf(text)
      parts == CssPartsOfText(name, text)
      units == (<<37>> :> <<NumDiv(ShapeBase(name, view), NumFromInt(100)), N("px")>>) @@ CssAbsolute
      tree == CssSimplified(parts[1].tree, units)
  IN CASE ts[1].t = "dimension" -> ShapeMeasured(g, node, StrToNum(ts[1].raw), WebLower(ts[1].v), PosZero)
       [] ts[1].t = "number" -> StrToNum(ts[1].raw)
       [] ts[1].t = "percentage" -> ShapeMeasured(g, node, StrToNum(ts[1].raw), <<37>>, ShapeBase(name, view))
       [] ts[1].t = "function" -> IF parts = Absent THEN Absent ELSE IF parts[1].t # "math" THEN Absent ELSE IF tree.k # "num" THEN Absent ELSE tree.n
       [] OTHER -> Absent
ShapeSide(g, node, name, view) == LET length == ShapeLength(g, node, name, view) IN IF length = Absent THEN PosZero ELSE length
\* The size of an image or a viewport on an axis, where auto is all of its viewport or its own size.
\* The width and height properties apply to no svg, use or symbol element in an image, whose attributes count (SVG 2 §7.8).
ShapeGiven(g, node, name, view) ==
  LET length == SvgParseLength(SmilSeenOr(g.s, node, name, <<>>)) IN IF length = Absent THEN Absent ELSE IF NumLess(length.n, PosZero) THEN Absent ELSE ShapeMeasured(g, node, length.n, length.unit, ShapeBase(name, view))
ShapeExtent(g, node, name, view) ==
  LET length == IF ShapeLocal(g.s, node) \in {N("svg"), N("symbol")} THEN ShapeGiven(g, node, name, view) ELSE ShapeLength(g, node, name, view)
      natural == ImageNatural(g.s, node)
      i == IF name = N("width") THEN 1 ELSE 2
      \* One side that's auto follows the other by the ratio of the image (CSS Images 3 §4.3).
      other == ShapeLength(g, node, IF i = 1 THEN N("height") ELSE N("width"), view)
      ratio == IF other = Absent THEN Absent ELSE ImageOf(g.s, node).current.data.ratio
  IN IF length # Absent THEN length ELSE IF ShapeLocal(g.s, node) = N("foreignObject") THEN PosZero ELSE IF ShapeLocal(g.s, node) # N("image") THEN view[i] ELSE IF natural = Absent THEN PosZero
     ELSE IF ratio # Absent THEN (IF i = 1 THEN NumMul(other, ratio) ELSE NumDiv(other, ratio)) ELSE IF i = 1 THEN natural.width ELSE natural.height
\* The numbers of an attribute that lists lengths.
ShapeList(g, node, local, view) ==
  LET base == ShapeBase(local, view)
      shown == IF WebState(g.s).smiling = <<>> THEN Absent ELSE SmilAttrIn(g.s, node, local, <<48>>, LAMBDA n, unit : ShapeMeasured(g, node, n, unit, base), LAMBDA n, unit : [n |-> n, unit |-> <<>>])
      text == IF shown = Absent THEN WebAttrOrAbsent(g.s, node, local) ELSE shown
      list == IF text = Absent THEN Absent ELSE SvgParseMany(text, SvgAllLengths)
  IN IF list = Absent THEN <<>> ELSE [i \in DOMAIN list |-> ShapeMeasured(g, node, list[i].n, list[i].unit, base)] \o <<>>
ShapeAttr(g, node, local, view) == LET list == ShapeList(g, node, local, view) IN IF list = <<>> THEN PosZero ELSE list[1]

\* The path of a shape in its own coordinates (§10).
ShapeSegments(g, node, view) ==
  LET local == ShapeLocal(g.s, node)
      One(type, values) == [type |-> type, values |-> values]
      Side(name) == ShapeSide(g, node, name, view)
      Radius(name) == LET length == ShapeLength(g, node, name, view) IN IF length = Absent THEN Absent ELSE IF NumLess(length, PosZero) THEN Absent ELSE length
      x == Side(<<120>>)
      y == Side(<<121>>)
      w == Side(N("width"))
      h == Side(N("height"))
      Half(size) == NumMul(size, PathHalf)
      own == <<Radius(N("rx")), Radius(N("ry"))>>
      both == IF own[1] = Absent THEN IF own[2] = Absent THEN <<PosZero, PosZero>> ELSE <<own[2], own[2]>> ELSE IF own[2] = Absent THEN <<own[1], own[1]>> ELSE own
      rx == MathMin2(both[1], Half(w))
      ry == MathMin2(both[2], Half(h))
      isRound == NumLess(PosZero, rx) /\ NumLess(PosZero, ry)
      Arc(a, b, px, py) == One(65, <<a, b, PosZero, PosZero, OneNum, px, py>>)
      right == NumAdd(x, w)
      bottom == NumAdd(y, h)
      box == IF ~isRound THEN <<One(77, <<x, y>>), One(72, <<right>>), One(86, <<bottom>>), One(72, <<x>>), One(90, <<>>)>>
             ELSE <<One(77, <<NumAdd(x, rx), y>>), One(72, <<NumSub(right, rx)>>), Arc(rx, ry, right, NumAdd(y, ry)), One(86, <<NumSub(bottom, ry)>>), Arc(rx, ry, NumSub(right, rx), bottom),
                    One(72, <<NumAdd(x, rx)>>), Arc(rx, ry, x, NumSub(bottom, ry)), One(86, <<NumAdd(y, ry)>>), Arc(rx, ry, NumAdd(x, rx), y), One(90, <<>>)>>
      Round(cx, cy, a, b) ==
        IF ~NumLess(PosZero, a) \/ ~NumLess(PosZero, b) THEN <<>>
        ELSE <<One(77, <<NumAdd(cx, a), cy>>), Arc(a, b, cx, NumAdd(cy, b)), Arc(a, b, NumSub(cx, a), cy), Arc(a, b, cx, NumSub(cy, b)), Arc(a, b, NumAdd(cx, a), cy), One(90, <<>>)>>
      At(name) == ShapeAttr(g, node, name, view)
      numbers == LET list == SvgParseNumbers(SmilSeenOr(g.s, node, N("points"), <<>>)) IN IF list = Absent THEN <<>> ELSE list
      points == [i \in 1..(Len(numbers) \div 2) |-> One(IF i = 1 THEN 77 ELSE 76, <<numbers[2 * i - 1], numbers[2 * i]>>)] \o <<>>
      data == CssTokensOf(ShapeValue(g, node, <<100>>))[1]
      strings == IF data.t = "function" THEN SelectSeq(data.args, LAMBDA one : one.t = "string") ELSE <<>>
  \* A size of zero disables the rendering of a shape (§10.2 to §10.4).
  IN CASE local = N("rect") -> IF ~NumLess(PosZero, w) \/ ~NumLess(PosZero, h) THEN <<>> ELSE box
       [] local = N("circle") -> LET r == Side(<<114>>) IN Round(Side(N("cx")), Side(N("cy")), r, r)
       [] local = N("ellipse") -> Round(Side(N("cx")), Side(N("cy")), both[1], both[2])
       [] local = N("line") -> <<One(77, <<At(N("x1")), At(N("y1"))>>), One(76, <<At(N("x2")), At(N("y2"))>>)>>
       [] local \in {N("polyline"), N("polygon")} -> IF points = <<>> \/ local = N("polyline") THEN points ELSE Append(points, One(90, <<>>))
       [] local = N("path") -> IF strings = <<>> THEN <<>> ELSE PathParse(strings[1].v)
       [] OTHER -> <<>>
ShapePieces(g, node, view) == PathPieces(ShapeSegments(g, node, view))

\* Coordinate systems. Aspect is what SvgAspect gives.
ShapeFit(box, size, aspect) ==
  LET sx == NumDiv(size[1], box[3])
      sy == NumDiv(size[2], box[4])
      one == IF aspect[2] = 1 THEN MathMin2(sx, sy) ELSE MathMax2(sx, sy)
      isFree == aspect[1] = 1
      kx == IF isFree THEN sx ELSE one
      ky == IF isFree THEN sy ELSE one
      Share(part, room) == IF isFree THEN PosZero ELSE NumDiv(NumMul(NumFromInt(part), room), NumFromInt(2))
      dx == NumSub(Share((aspect[1] - 2) % 3, NumSub(size[1], NumMul(box[3], kx))), NumMul(box[1], kx))
      dy == NumSub(Share((aspect[1] - 2) \div 3, NumSub(size[2], NumMul(box[4], ky))), NumMul(box[2], ky))
  IN MatrixTimes(MatrixMove(dx, dy, PosZero), MatrixScale(kx, ky, OneNum))
\* What a viewport of some size gives its content: [m, view], where m is Absent for a viewBox that shows nothing.
ShapeViewport(s, node, size) ==
  LET box == SvgBoxOf(s, node) IN
  IF box = Absent THEN [m |-> MatrixIdentity, view |-> size]
  ELSE [m |-> IF NumIsZero(box[3]) \/ NumIsZero(box[4]) THEN Absent ELSE ShapeFit(box, size, SvgAspectSeen(s, node)), view |-> <<box[3], box[4]>>]
\* The same for an outer svg element, whose zoom scales what it shows.
ShapePort(g, node, size) ==
  LET zoom == IF g.cx = Absent THEN OneNum ELSE IF LayoutTarget(node) \in DOMAIN g.cx.known THEN LayoutValues(g, node)[N("-zoom")] ELSE OneNum
      port == ShapeViewport(g.s, node, <<NumDiv(size[1], zoom), NumDiv(size[2], zoom)>>)
  IN IF zoom = OneNum \/ port.m = Absent THEN port ELSE [port EXCEPT !.m = MatrixTimes(MatrixScale(zoom, zoom, OneNum), @)]
ShapeTurnNames == {N("transform"), N("translate"), N("rotate"), N("scale"), N("transform-origin")} \cup RouteNames
\* An element's own transforms (CSS Transforms 1 §4).
ShapeTurnBox(g, node, view) ==
  LET kind == ShapeValue(g, node, N("transform-box"))
      own == ShapeBoxIn(g, node, view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = kind \in {N("stroke-box"), N("border-box")}])
  IN IF kind = N("view-box") \/ own = Absent THEN <<PosZero, PosZero, view[1], view[2]>> ELSE own
ShapeTurn(g, node, view) ==
  LET moved == IF WebState(g.s).smiling = <<>> THEN Absent ELSE SmilMoved(g, node, view) IN IF moved = Absent THEN ShapeOwnTurn(g, node, view) ELSE LET own == ShapeOwnTurn(g, node, view) IN IF own = Absent THEN own ELSE MatrixTimes(moved, own)
ShapeOwnTurn(g, node, view) ==
  LET v == [name \in ShapeTurnNames |-> ShapeValue(g, node, name)]
      kind == ShapeValue(g, node, N("transform-box"))
      box == ShapeTurnBox(g, node, view)
      Wide(i) == LayoutUnits(NumSub(box[i + 2], box[i]))
      Along(origin) == IF v[N("offset-path")] = N("none") THEN Absent ELSE RouteTurn(g, node, v, box, <<PosZero, PosZero, view[1], view[2]>>, origin, PathPieces(RimCorners(<<PosZero, PosZero, view[1], view[2]>>, RimSquare)), OneNum)
      isSimple == v[N("translate")] = N("none") /\ v[N("rotate")] = N("none") /\ v[N("scale")] = N("none") /\ v[N("offset-path")] = N("none") /\ v[N("transform-origin")] \in {N("0px 0px"), N("0 0"), N("50% 50%")} /\ kind = N("view-box")
  IN IF isSimple /\ v[N("transform")] = N("none") THEN MatrixIdentity ELSE IF isSimple THEN LayoutMatrix(v[N("transform")], Wide(1), Wide(2))
     ELSE LayoutTurnAt(v, LayoutUnits(box[1]), LayoutUnits(box[2]), Wide(1), Wide(2), Along)
\* The coordinate system of an element in its parent's, as [m, view].
ShapeOwn(g, node, view) ==
  LET turn == ShapeTurn(g, node, view)
      size == <<ShapeExtent(g, node, N("width"), view), ShapeExtent(g, node, N("height"), view)>>
      port == ShapeViewport(g.s, node, size)
      move == MatrixMove(ShapeSide(g, node, <<120>>, view), ShapeSide(g, node, <<121>>, view), PosZero)
  IN IF ShapeLocal(g.s, node) # N("svg") THEN [m |-> turn, view |-> view]
     ELSE [m |-> IF port.m = Absent THEN Absent ELSE MatrixTimes(turn, MatrixTimes(move, port.m)), view |-> port.view]
ShapeIsShown(g, node) == ShapeValue(g, node, N("display")) # N("none")
ShapeKids(g, node) ==
  LET kids == SelectSeq(LayoutKids(g.s, node), LAMBDA kid : ShapeLocal(g.s, kid) \in ShapeDrawn)
      shown == SelectSeq(IF ShapeLocal(g.s, node) = N("switch") THEN SubSeq(kids, 1, LayoutMin(1, Len(kids))) ELSE kids, LAMBDA kid : ShapeIsShown(g, kid))
  IN shown

\* Bounding boxes (§8.10), as <<left, top, right, bottom>> of what an element draws after a matrix. how is what counts,
\* and has the use elements that the box is in.
\* host turns the element's coordinates into the outer svg element's, for strokes that keep their width there.
ShapeHow == [fill |-> TRUE, stroke |-> FALSE, markers |-> FALSE, clipped |-> FALSE, users |-> {}, host |-> MatrixIdentity]
ShapeBoxIn(g, node, view, m, how) ==
  LET local == ShapeLocal(g.s, node)
      \* A size of zero disables the rendering of an image or a foreignObject (SVG 2 §8.10).
      IsFlat(kid) == ShapeLocal(g.s, kid) \in {N("image"), N("foreignObject")} /\ \E side \in {N("width"), N("height")} : NumIsZero(ShapeExtent(g, kid, side, view))
      Kid(kid) == LET own == ShapeOwn(g, kid, view) IN IF own.m = Absent \/ IsFlat(kid) THEN Absent ELSE ShapeBoxIn(g, kid, own.view, MatrixTimes(m, own.m), [how EXCEPT !.host = MatrixTimes(@, own.m)])
      union == WebFold(LAMBDA acc, kid : PathUnion(acc, Kid(kid)), Absent, ShapeKids(g, node))
      x == ShapeSide(g, node, <<120>>, view)
      y == ShapeSide(g, node, <<121>>, view)
      rect == ShapeMapped(m, <<x, y, NumAdd(x, ShapeExtent(g, node, N("width"), view)), NumAdd(y, ShapeExtent(g, node, N("height"), view))>>)
      pieces == PathMappedAll(m, ShapePieces(g, node, view))
      isStroked == how.stroke /\ ShapeIsStroked(g, node)
      isFixed == ShapeIsFixed(g, node)
      drawing == IF isFixed THEN PathMappedAll(how.host, ShapePieces(g, node, view)) ELSE ShapePieces(g, node, view)
      outline == ShapeOutline(PathSubpaths(drawing), ShapeStroke(g, node, view))
      out == IF isFixed THEN MatrixTimes(m, MatrixInverse(how.host)) ELSE m
      half == NumMul(ShapeSide(g, node, N("stroke-width"), view), PathHalf)
      plain == PathBox(ShapePieces(g, node, view))
      \* The stroke of a box or an ellipse reaches as far on each side, which chords would only come close to.
      isEven == local \in {N("rect"), N("circle"), N("ellipse")} /\ ShapeIsPlain(m) /\ plain # Absent /\ ~isFixed
      edge == IF isEven THEN IF plain[1] = plain[3] /\ plain[2] = plain[4] THEN Absent ELSE ShapeMapped(m, <<NumSub(plain[1], half), NumSub(plain[2], half), NumAdd(plain[3], half), NumAdd(plain[4], half)>>)
              ELSE PathBoxOf([i \in DOMAIN outline |-> PathMapped(out, outline[i])] \o <<>>)
      drawn == PathUnion(IF how.fill THEN PathBox(pieces) ELSE Absent, IF isStroked THEN edge ELSE Absent)
      whole == CASE local \in ShapeGroups -> union
                 [] local \in ShapeGeometry -> IF how.markers THEN PathUnion(drawn, MarkersBox(g, node, view, m, how)) ELSE drawn
                 [] local = N("use") -> ShapeUsedBox(g, node, view, m, how)
                 [] local \in {N("text"), N("tspan"), N("textPath")} -> ShapeTextBox(g, node, view, m, isStroked)
                 [] local \in {N("image"), N("foreignObject")} -> rect
                 [] OTHER -> Absent
      clip == IF how.clipped THEN ShapeClip(g, node, view, m) ELSE Absent
  IN IF clip = Absent \/ whole = Absent THEN whole ELSE ShapeCross(whole, clip)
ShapeCross(a, b) ==
  LET left == MathMax2(a[1], b[1])
      top == MathMax2(a[2], b[2])
  IN <<left, top, MathMax2(left, MathMin2(a[3], b[3])), MathMax2(top, MathMin2(a[4], b[4]))>>
ShapeMapped(m, box) == PathBoxOf(<<PathMapped(m, <<box[1], box[2]>>), PathMapped(m, <<box[3], box[2]>>), PathMapped(m, <<box[3], box[4]>>), PathMapped(m, <<box[1], box[4]>>)>>)
\* The element that a reference such as #name or url(#name) names, or Null.
ShapeReferent(s, node, text) ==
  LET doc == O(s, node).slots.doc
      read == WebEncodingParse(s, doc, text)
      id == IF text[1] = 35 THEN Tail(text) ELSE IF ~read.ok THEN <<>> ELSE IF WebWriteUrlWithout(read.url) # WebWriteUrlWithout(WebDocumentUrl(s, doc)) THEN <<>> ELSE WebUrlPart(read.url.fragment)
      found == SelectSeq(WebDescendants(s, WebRoot(s, node)), LAMBDA one : WebIs(s, one, "SVGElement") /\ WebAttrOf(s, one, N("id")) = id)
  IN IF Len(text) < 2 \/ ~WebIsConnected(s, node) THEN Null ELSE IF id = <<>> THEN Null ELSE IF found = <<>> THEN Null ELSE found[1]
ShapeUrl(text) ==
  LET token == CssTokensOf(text)[1]
      strings == IF token.t = "function" THEN SelectSeq(token.args, LAMBDA one : one.t = "string") ELSE <<>>
  IN IF token.t = "url" THEN token.v ELSE IF token.t = "function" /\ WebLower(token.v) = N("url") /\ strings # <<>> THEN strings[1].v ELSE <<>>
\* The box of a clipping path's shapes, or Absent where nothing clips.
ShapeClip(g, node, view, m) ==
  LET text == ShapeValue(g, node, N("clip-path"))
      clip == IF text = N("none") THEN Null ELSE ShapeReferent(g.s, node, ShapeUrl(text))
      own == ShapeBoxIn(g, node, view, MatrixIdentity, ShapeHow)
      isBoxed == SmilSeen(g.s, clip, N("clipPathUnits")) = N("objectBoundingBox")
      unit == MatrixTimes(MatrixMove(own[1], own[2], PosZero), MatrixScale(NumSub(own[3], own[1]), NumSub(own[4], own[2]), OneNum))
      inner == MatrixTimes(m, IF ~isBoxed THEN MatrixIdentity ELSE unit)
      Kid(kid) == ShapeBoxIn(g, kid, view, MatrixTimes(inner, ShapeTurn(g, kid, view)), ShapeHow)
      union == WebFold(LAMBDA acc, kid : PathUnion(acc, Kid(kid)), Absent, ShapeKids(g, clip))
  IN IF clip = Null THEN Absent ELSE IF ShapeLocal(g.s, clip) # N("clipPath") THEN Absent ELSE IF union = Absent \/ (isBoxed /\ own = Absent) THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE union
\* What a use element shows, as [of, m, view], with its matrix from the element's own coordinates, or Absent.
ShapeUse(g, node, view, users) ==
  LET of == OuterReferent(g.s, node)
      moved == MatrixMove(ShapeSide(g, node, <<120>>, view), ShapeSide(g, node, <<121>>, view), PosZero)
      Size(name) == LET own == ShapeGiven(g, node, name, view) IN IF own # Absent THEN own ELSE ShapeExtent(g, of, name, view)
      port == ShapeViewport(g.s, of, <<Size(N("width")), Size(N("height"))>>)
      isPort == ShapeLocal(g.s, of) \in {N("svg"), N("symbol")}
  IN IF of = Null THEN Absent
     ELSE IF node \in users \/ WebIsIncludingAncestor(g.s, of, node) \/ ShapeLocal(g.s, of) \notin (ShapeDrawn \cup {N("symbol")}) THEN Absent
     ELSE IF ~isPort THEN IF ShapeIsShown(g, of) THEN [of |-> of, m |-> MatrixTimes(moved, ShapeTurn(g, of, view)), view |-> view, port |-> Absent] ELSE Absent
     ELSE IF port.m = Absent THEN Absent ELSE [of |-> of, m |-> MatrixTimes(MatrixTimes(moved, ShapeTurn(g, of, view)), port.m), view |-> port.view, port |-> [m |-> MatrixTimes(moved, ShapeTurn(g, of, view)), size |-> <<Size(N("width")), Size(N("height"))>>]]
ShapeUsedBox(g, node, view, m, how) ==
  LET use == ShapeUse(g, node, view, how.users)
  IN IF use = Absent THEN Absent ELSE ShapeBoxIn(g, use.of, use.view, MatrixTimes(m, use.m), [how EXCEPT !.users = @ \cup {node}, !.host = MatrixTimes(@, use.m)])

\* Strokes (§13.5).
ShapeIsFixed(g, node) == ShapeValue(g, node, N("vector-effect")) = N("non-scaling-stroke")
ShapeIsStroked(g, node) == ShapeValue(g, node, N("stroke")) # N("none") /\ NumLess(PosZero, ShapeSide(g, node, N("stroke-width"), <<OneNum, OneNum>>))
ShapeStroke(g, node, view) ==
  LET Word(name, words) == LET text == ShapeValue(g, node, name) IN CASE text = N("round") -> "round" [] text = N("square") -> "square" [] text = N("bevel") -> "bevel" [] text = N("miter") -> "miter" [] OTHER -> words
      dashes == LET text == ShapeValue(g, node, N("stroke-dasharray"))
                    list == SvgParseMany(text, SvgAllLengths)
                IN IF text = N("none") \/ list = Absent THEN <<>> ELSE [i \in DOMAIN list |-> ShapeMeasured(g, node, list[i].n, list[i].unit, ShapeDiagonal(view))] \o <<>>
      twice == IF Len(dashes) % 2 = 1 THEN dashes \o dashes ELSE dashes
  IN [width |-> ShapeSide(g, node, N("stroke-width"), view), cap |-> Word(N("stroke-linecap"), "butt"), join |-> Word(N("stroke-linejoin"), "miter"), miter |-> StrToNum(ShapeValue(g, node, N("stroke-miterlimit"))),
      dashes |-> IF \E i \in DOMAIN twice : NumLess(twice[i], PosZero) THEN <<>> ELSE twice, offset |-> ShapeSide(g, node, N("stroke-dashoffset"), view)]
\* The corners of what a stroke covers.
ShapeOutline(subpaths, style) ==
  LET half == NumMul(style.width, PathHalf)
      Around(p) == <<<<NumSub(p[1], half), NumSub(p[2], half)>>, <<NumAdd(p[1], half), NumAdd(p[2], half)>>>>
      Edge(e, before, after) ==
        LET u == PathUnitOf(e)
            out == <<NumMul(u[2], half), NumNeg(NumMul(u[1], half))>>
            start == PathMinus(e[1], PathTimes(u, before))
            end == PathAdd(e[2], PathTimes(u, after))
        IN <<PathAdd(start, out), PathMinus(start, out), PathAdd(end, out), PathMinus(end, out)>>
      Join(e, f) ==
        LET u == PathUnitOf(e)
            w == PathUnitOf(f)
            ratio == NumDiv(OneNum, MathSqrt(NumDiv(NumAdd(OneNum, PathDot(u, w)), NumFromInt(2))))
            side == IF NumLess(PosZero, PathCross(u, w)) THEN OneNum ELSE NumNeg(OneNum)
            middle == <<NumMul(side, NumAdd(u[2], w[2])), NumNeg(NumMul(side, NumAdd(u[1], w[1])))>>
        IN CASE style.join = "round" -> Around(e[2])
             [] style.join # "miter" \/ NumIsZero(PathCross(u, w)) \/ NumLess(style.miter, ratio) -> <<>>
             [] OTHER -> <<PathAdd(e[2], PathTimes(middle, NumDiv(NumMul(half, ratio), MathHypot(middle))))>>
      Of(subpath) ==
        LET edges == SelectSeq(IF subpath.isClosed THEN PathLoop(subpath) ELSE PathEdges(subpath), PathIsLong)
            n == Len(edges)
            Extra(isEnd) == IF isEnd /\ ~subpath.isClosed /\ style.cap = "square" THEN half ELSE PosZero
            ends == IF style.cap = "round" /\ ~subpath.isClosed THEN Around(edges[1][1]) \o Around(edges[n][2]) ELSE <<>>
            all == [i \in 1..n |-> i] \o <<>>
        IN IF n = 0 THEN IF style.cap = "butt" THEN <<>> ELSE Around(subpath.points[1])
           ELSE ConcatMap(all, LAMBDA i : Edge(edges[i], Extra(i = 1), Extra(i = n)) \o (IF i < n THEN Join(edges[i], edges[i + 1]) ELSE IF subpath.isClosed THEN Join(edges[n], edges[1]) ELSE <<>>)) \o ends
  IN ConcatMap(subpaths, Of)

\* Text (§11.5). A letter is [node, at, c, up, isOpen, isTail] and, once it's placed, also x, y, turn, w and font. An open letter is one that
\* positions address, and a tail is the second unit of a surrogate pair.
ShapeLetters(g, node) ==
  ConcatMap(LayoutKids(g.s, node), LAMBDA kid :
    IF WebIs(g.s, kid, "Text") THEN LET data == O(g.s, kid).slots.data IN [i \in DOMAIN data |-> [node |-> kid, at |-> i - 1, c |-> data[i], up |-> node, isOpen |-> TRUE, isTail |-> FALSE]] \o <<>>
    ELSE IF ShapeLocal(g.s, kid) \notin ShapeSpans THEN <<>> ELSE IF ShapeIsShown(g, kid) THEN ShapeLetters(g, kid) ELSE <<>>)
ShapeClosed(g, letters) ==
  LET Step(acc, one) ==
        LET isKept == ShapeValue(g, one.up, N("white-space")) \in {N("pre"), N("pre-wrap"), N("break-spaces")}
            isSpace == one.c \in {9, 10, 13, 32} /\ ~isKept
            isTail == one.c \in 56320..57343 /\ acc.last \in 55296..56319
        IN [out |-> Append(acc.out, [one EXCEPT !.isOpen = ~isSpace \/ acc.last # 32, !.isTail = isTail]), last |-> IF isSpace THEN 32 ELSE IF one.c = 32 THEN 0 ELSE one.c]
      out == WebFold(Step, [out |-> <<>>, last |-> 32], letters).out
      open == {i \in DOMAIN out : out[i].isOpen}
      last == CHOOSE i \in open : \A other \in open : other <= i
      isHung == IF open = {} THEN FALSE ELSE out[last].c \in {9, 10, 13, 32} /\ ShapeValue(g, out[last].up, N("white-space")) \notin {N("pre"), N("pre-wrap"), N("break-spaces")}
  IN IF isHung THEN [out EXCEPT ![last].isOpen = FALSE] ELSE out
ShapeIsWithin(s, one, node) == WebIsInclusiveAncestor(s, node, one.up)
ShapeText(g, root, view) ==
  LET s == g.s
      raw == ShapeClosed(g, ShapeLetters(g, root))
      spans == SelectSeq(WebInclusiveDescendants(s, root), LAMBDA one : ShapeLocal(s, one) \in (ShapeSpans \cup {N("text")}))
      fonts == WebFold(LAMBDA acc, one : (one :> LayoutFont([name \in {N("font-size"), N("font-family"), N("line-height")} |-> ShapeValue(g, one, name)])) @@ acc, <<>>, spans)
      gaps == WebFold(LAMBDA acc, one : (one :> ShapeSide(g, one, N("letter-spacing"), view)) @@ acc, <<>>, spans)
      Wide(one) == IF ~one.isOpen \/ one.isTail THEN PosZero ELSE NumAdd(LayoutNum(IF fonts[one.up].faces = <<>> THEN FontFlatWidth(fonts[one.up], CodePointsToUnits(<<one.c>>), 1, Len(CodePointsToUnits(<<one.c>>)) + 1) ELSE FontWide(fonts[one.up].faces, fonts[one.up].size, <<one.c>>)), gaps[one.up])
      widths == [i \in DOMAIN raw |-> Wide(raw[i])] \o <<>>
      all == [i \in DOMAIN raw |-> i] \o <<>>
      Addressed(node) == SelectSeq(all, LAMBDA i : raw[i].isOpen /\ ShapeIsWithin(s, raw[i], node))
      \* The numbers of an attribute by letter, where an inner element's come before an outer's.
      Given(local, hasMore) ==
        WebFold(LAMBDA acc, node :
          LET list == IF ShapeLocal(s, node) \in {N("text"), N("tspan")} THEN ShapeList(g, node, local, view) ELSE <<>>
              at == Addressed(node)
              n == IF hasMore /\ list # <<>> THEN Len(at) ELSE LayoutMin(Len(at), Len(list))
          IN WebFold(LAMBDA inner, k : (at[k] :> list[LayoutMin(k, Len(list))]) @@ inner, acc, [k \in 1..n |-> k] \o <<>>), <<>>, spans)
      xs == Given(<<120>>, FALSE)
      ys == Given(<<121>>, FALSE)
      dxs == Given(N("dx"), FALSE)
      dys == Given(N("dy"), FALSE)
      turns == Given(N("rotate"), TRUE)
      Or(list, i) == IF i \in DOMAIN list THEN list[i] ELSE PosZero
      Flow(acc, i) ==
        LET dx == NumAdd(acc.dx, Or(dxs, i))
            dy == NumAdd(acc.dy, Or(dys, i))
        IN [x |-> NumAdd(acc.x, widths[i]), dx |-> dx, dy |-> dy, out |-> Append(acc.out, <<NumAdd(acc.x, dx), dy>>)]
      flowed == WebFold(Flow, [x |-> PosZero, dx |-> PosZero, dy |-> PosZero, out |-> <<>>], all).out
      \* Adjusts the letters of an element to its textLength.
      Stretch(places, node) ==
        LET text == IF ShapeLocal(s, node) = N("a") THEN Absent ELSE WebAttrOrAbsent(s, node, N("textLength"))
            asked == ShapeAttr(g, node, N("textLength"), view)
            at == SelectSeq(Addressed(node), LAMBDA i : ~raw[i].isTail)
            ends == PathBoxOf(ConcatMap(at, LAMBDA i : <<places[i], <<NumAdd(places[i][1], widths[i]), places[i][2]>>>>))
            step == NumDiv(NumSub(asked, NumSub(ends[3], ends[1])), NumFromInt(Len(at) - 1))
            Rank(i) == Cardinality({k \in DOMAIN at : at[k] < i})
        IN IF text = Absent \/ Len(at) < 2 THEN places ELSE IF ShapeList(g, node, N("textLength"), view) = <<>> \/ NumLess(asked, PosZero) THEN places
           ELSE [i \in DOMAIN places |-> IF ShapeIsWithin(s, raw[i], node) THEN <<NumAdd(places[i][1], NumMul(step, NumFromInt(Rank(i)))), places[i][2]>> ELSE places[i]] \o <<>>
      stretched == WebFold(Stretch, flowed, Reverse(spans))
      Put(acc, i) ==
        LET x == IF i \in DOMAIN xs THEN NumSub(xs[i], stretched[i][1]) ELSE acc.x
            y == IF i \in DOMAIN ys THEN NumSub(ys[i], stretched[i][2]) ELSE acc.y
        IN [x |-> x, y |-> y, out |-> Append(acc.out, <<NumAdd(stretched[i][1], x), NumAdd(stretched[i][2], y)>>)]
      put == WebFold(Put, [x |-> PosZero, y |-> PosZero, out |-> <<>>], all).out
      open == SelectSeq(all, LAMBDA i : raw[i].isOpen)
      starts == SelectSeq(open, LAMBDA i : i = open[1] \/ i \in (DOMAIN xs \cup DOMAIN ys))
      Anchored(places, k) ==
        LET chunk == SelectSeq(open, LAMBDA i : i >= starts[k] /\ (IF k = Len(starts) THEN TRUE ELSE i < starts[k + 1]))
            ends == PathBoxOf(ConcatMap(chunk, LAMBDA i : <<places[i], <<NumAdd(places[i][1], widths[i]), places[i][2]>>>>))
            anchor == ShapeValue(g, raw[starts[k]].up, N("text-anchor"))
            from == IF anchor = N("middle") THEN NumMul(NumAdd(ends[1], ends[3]), PathHalf) ELSE IF anchor = N("end") THEN ends[3] ELSE ends[1]
            shift == NumSub(places[starts[k]][1], from)
        IN IF NumIsZero(shift) THEN places ELSE [i \in DOMAIN places |-> IF i \in Range(chunk) THEN <<NumAdd(places[i][1], shift), places[i][2]>> ELSE places[i]] \o <<>>
      placed == WebFold(Anchored, put, [k \in DOMAIN starts |-> k] \o <<>>)
  IN IF \E i \in DOMAIN spans : ShapeLocal(s, spans[i]) = N("textPath") THEN WebStopWhere("a page that lays out text on a path")
     ELSE [i \in DOMAIN raw |-> raw[i] @@ [x |-> placed[i][1], y |-> placed[i][2], turn |-> Or(turns, i), w |-> widths[i], font |-> fonts[raw[i].up]]] \o <<>>
\* The corners of a letter's cell.
ShapeCell(one) ==
  LET top == NumNeg(LayoutNum(one.font.ascent))
      bottom == LayoutNum(one.font.descent)
      turn == IF NumIsZero(one.turn) THEN MatrixIdentity ELSE MatrixTurn(one.turn)
      At(x, y) == PathAdd(<<one.x, one.y>>, PathMapped(turn, <<x, y>>))
  IN <<At(PosZero, top), At(one.w, top), At(one.w, bottom), At(PosZero, bottom)>>
ShapeTextRoot(s, node) == IF node = Null THEN Null ELSE IF ShapeLocal(s, node) = N("text") THEN node ELSE ShapeTextRoot(s, WebFlatParent(s, node))
\* The open letters of a text element or an element in one.
ShapeOpenLetters(g, node, view) ==
  LET root == ShapeTextRoot(g.s, node) IN IF root = Null THEN <<>> ELSE SelectSeq(ShapeText(g, root, view), LAMBDA one : one.isOpen /\ ShapeIsWithin(g.s, one, node))
ShapeTextBox(g, node, view, m, isStroked) ==
  LET half == NumMul(ShapeSide(g, node, N("stroke-width"), view), PathHalf)
      Grown(box) == IF box = Absent \/ ~isStroked THEN box ELSE <<NumSub(box[1], half), NumSub(box[2], half), NumAdd(box[3], half), NumAdd(box[4], half)>>
      cells == Grown(PathBoxOf(ConcatMap(ShapeOpenLetters(g, node, view), ShapeCell)))
      points == ConcatMap(ShapeOpenLetters(g, node, view), ShapeCell)
  IN IF isStroked THEN IF cells = Absent THEN Absent ELSE ShapeMapped(m, cells) ELSE PathBoxOf([i \in DOMAIN points |-> PathMapped(m, points[i])] \o <<>>)

\* Fragments. One of an SVG element also has at, the corner of its box in its own coordinates, lin, its matrix without what moves it,
\* and turn, which is lin where the fragment isn't scaled by it already.
ShapeIsPlain(m) == NumIsZero(m.m[2]) /\ NumIsZero(m.m[5]) /\ ~NumLess(m.m[1], PosZero) /\ ~NumLess(m.m[6], PosZero)
ShapeLinear(m) == [m EXCEPT !.m = [@ EXCEPT ![13] = PosZero, ![14] = PosZero]]
ShapeNoEdges == [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]
ShapeFrag(g, node, m, box, clip) ==
  LET corner == PathMapped(m, <<box[1], box[2]>>)
      Side(i, k) == LayoutUnits(NumMul(NumSub(box[i + 2], box[i]), IF ShapeIsPlain(m) THEN m.m[k] ELSE OneNum))
  IN [LayoutFrame(node, LayoutValues(g, node), LayoutUnits(corner[1]), LayoutUnits(corner[2]), Side(1, 1), Side(2, 6), ShapeNoEdges) EXCEPT !.clip = clip]
     @@ [at |-> <<box[1], box[2]>>, lin |-> ShapeLinear(m), turn |-> IF ShapeIsPlain(m) THEN Absent ELSE ShapeLinear(m)]
\* A rectangle that hides what is outside of it, in the coordinates of the outer svg element's box.
ShapeHides(g, box) == <<g.outer, LayoutUnits(box[1]), LayoutUnits(box[2]), LayoutUnits(box[3]), LayoutUnits(box[4])>>
ShapeWalk(g, node, m, view, clip) ==
  LET local == ShapeLocal(g.s, node)
      own == ShapeOwn(g, node, view)
      inner == MatrixTimes(m, own.m)
      box == ShapeBoxIn(g, node, own.view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = TRUE, !.host = inner])
      path == ShapeClip(g, node, own.view, inner)
      clips == IF path = Absent THEN clip ELSE <<ShapeHides(g, path)>> \o clip
      port == ShapeMapped(MatrixTimes(m, ShapeTurn(g, node, view)), LET x == ShapeSide(g, node, <<120>>, view) IN LET y == ShapeSide(g, node, <<121>>, view) IN
                <<x, y, NumAdd(x, ShapeExtent(g, node, N("width"), view)), NumAdd(y, ShapeExtent(g, node, N("height"), view))>>)
      within == IF local = N("svg") /\ ShapeValue(g, node, N("overflow-x")) # N("visible") THEN <<ShapeHides(g, port)>> \o clips ELSE clips
      one == IF box = Absent THEN <<>> ELSE <<ShapeFrag(g, node, inner, box, clips)>>
  IN CASE own.m = Absent -> <<>>
       [] local \in ShapeGroups -> one \o ConcatMap(ShapeKids(g, node), LAMBDA kid : ShapeWalk(g, kid, inner, own.view, within))
       [] local = N("text") -> IF ModeIsTall(LayoutValues(g, node)[N("writing-mode")]) THEN WebStopWhere("a page that lays out vertical text in an image") ELSE one \o ShapeTextFrags(g, node, inner, own.view, clips)
       [] local = N("foreignObject") -> ShapeForeign(g, node, inner, box, clips)
       [] OTHER -> one
\* The fragments of the elements in a text element, and of the runs of letters that follow each other.
ShapeTextFrags(g, node, m, view, clip) ==
  LET letters == ShapeText(g, node, view)
      spans == SelectSeq(Tail(WebInclusiveDescendants(g.s, node)), LAMBDA one : ShapeLocal(g.s, one) \in ShapeSpans)
      Span(one) == LET box == ShapeTextBox(g, one, view, MatrixIdentity, ShapeIsStroked(g, one)) IN IF box = Absent THEN <<>> ELSE <<ShapeFrag(g, one, m, box, clip)>>
      Step(acc, one) ==
        LET last == acc[Len(acc)]
            isNext == IF acc = <<>> THEN FALSE ELSE last.node = one.node /\ last.y = one.y /\ last.to = one.at + 1 /\ last.right = one.x /\ last.turn = one.turn /\ NumIsZero(one.turn)
        IN IF ~one.isOpen THEN acc ELSE IF isNext THEN [acc EXCEPT ![Len(acc)].to = one.at + 2, ![Len(acc)].right = NumAdd(one.x, one.w)]
           ELSE Append(acc, [node |-> one.node, up |-> one.up, x |-> one.x, y |-> one.y, right |-> NumAdd(one.x, one.w), from |-> one.at + 1, to |-> one.at + 2, font |-> one.font, turn |-> one.turn])
      Run(run) ==
        LET whole == ShapeTextBox(g, run.up, view, MatrixIdentity, ShapeIsStroked(g, run.up))
            top == NumSub(run.y, LayoutNum(run.font.ascent))
            corner == PathMapped(m, <<whole[1], whole[2]>>)
            plain == PathMapped(m, <<run.x, top>>)
            Scale(size, k) == IF ShapeIsPlain(m) THEN NumMul(size, m.m[k]) ELSE size
            Place(i, at) == LayoutUnits(IF ShapeIsPlain(m) THEN plain[i] ELSE NumAdd(corner[i], NumSub(at, whole[i])))
        IN [node |-> run.node, k |-> "text", isBack |-> FALSE, x |-> Place(1, run.x), y |-> Place(2, top), w |-> LayoutUnits(Scale(NumSub(run.right, run.x), 1)), h |-> LayoutUnits(Scale(LayoutNum(run.font.ascent + run.font.descent), 6)),
            clip |-> clip, mode |-> N("horizontal-tb"), isShut |-> FALSE, hyphen |-> 0, font |-> run.font, case |-> N("none"), told |-> O(g.s, run.node).slots.data, from |-> run.from, to |-> run.to, rises |-> <<>>]
      runs == WebFold(Step, <<>>, letters)
  IN ConcatMap(spans, Span) \o [i \in DOMAIN runs |-> Run(runs[i])]
\* The boxes in a foreignObject, whose matrix turns them as a transform would.
ShapeForeign(g, node, m, area, clip) ==
  LET v == [LayoutValues(g, node) EXCEPT ![N("position")] = N("relative")]
      kids == TableAdopted(ConcatMap(LayoutKids(g.s, node), LAMBDA kid : LayoutBoxes(g, kid, v)), v, FALSE)
      corner == PathMapped(m, <<area[1], area[2]>>)
      w == LayoutUnits(NumSub(area[3], area[1]))
      mode == v[N("writing-mode")]
      box == ModeSeen([k |-> "block", node |-> node, v |-> ModeValues(ModeWay(N("horizontal-tb"), mode), v), kids |-> LayoutRuns(kids, v), flow |-> "flow", display |-> N("flow-root")], ModeOut(mode))
      placed == LayoutPlace(g, box, LayoutUnits(corner[1]), LayoutUnits(corner[2]), w, LayoutUnits(NumSub(area[4], area[2])), <<>>, w)
      turn == ShapeLinear(m)
      Clipped(frag) == [frag EXCEPT !.clip = @ \o clip]
  IN [i \in DOMAIN placed.frags |-> IF i > 1 THEN Clipped(placed.frags[i]) ELSE Clipped(placed.frags[1]) @@ [at |-> <<area[1], area[2]>>, lin |-> turn, turn |-> IF turn = MatrixIdentity THEN Absent ELSE turn]] \o <<>>
\* The fragments in an outer svg element, whose content box is given.
ShapesOf(g, box, x, y, w, h) ==
  LET size == <<LayoutNum(w), LayoutNum(h)>>
      port == ShapePort(g, box.node, size)
      inner == g @@ [outer |-> box.node]
      clip == IF box.v[N("overflow-x")] = N("visible") THEN <<>> ELSE <<<<box.node, x, y, x + w, y + h>>>>
      m == MatrixTimes(MatrixMove(LayoutNum(x), LayoutNum(y), PosZero), port.m)
  IN IF ShapeLocal(g.s, box.node) # N("svg") \/ box.node \in g.cx.open THEN <<>> ELSE IF port.m = Absent THEN <<>> ELSE ConcatMap(ShapeKids(g, box.node), LAMBDA kid : ShapeWalk(inner, kid, m, port.view, clip))
