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
ShapeLength(g, node, name, view) == ShapeLengthOf(g, node, name, ShapeValue(g, node, name), view)
ShapeLengthOf(g, node, name, text, view) ==
  LET ts == CssTokensOf(text)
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
      natural == ImageShown(g, node)
      i == IF name = N("width") THEN 1 ELSE 2
      \* One side that's auto follows the other by the ratio of the image (CSS Images 3 §4.3).
      other == ShapeLength(g, node, IF i = 1 THEN N("height") ELSE N("width"), view)
      ratio == IF other = Absent THEN Absent ELSE ImageFacing(g, LayoutTarget(node), ImageOf(g.s, node).current.data).ratio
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
ShapeZoom(g, node) == IF g.cx = Absent THEN OneNum ELSE IF LayoutTarget(node) \in DOMAIN g.cx.known THEN LayoutValues(g, node)[N("-zoom")] ELSE OneNum
\* The same for an outer svg element, whose zoom scales what it shows.
ShapePort(g, node, size) ==
  LET zoom == ShapeZoom(g, node)
      port == ShapeViewport(g.s, node, <<NumDiv(size[1], zoom), NumDiv(size[2], zoom)>>)
  IN IF zoom = OneNum \/ port.m = Absent THEN port ELSE [port EXCEPT !.m = MatrixTimes(MatrixScale(zoom, zoom, OneNum), @)]
\* The same as a script has magnified and panned it (SVG 2 §5.13.2).
ShapePanned(g, node, size) ==
  LET port == ShapePort(g, node, size)
      scale == WebSlotOr(g.s, node, "scale", IntV(1)).value
      pan == WebSlotOr(g.s, node, "pan", <<PosZero, PosZero>>)
  IN IF port.m = Absent \/ (scale = OneNum /\ pan = <<PosZero, PosZero>>) THEN port
     ELSE [port EXCEPT !.m = MatrixTimes(MatrixOf2D(<<scale, PosZero, PosZero, scale, pan[1], pan[2]>>), @)]
ShapeTurnNames == {N("transform"), N("translate"), N("rotate"), N("scale"), N("transform-origin")} \cup RouteNames
\* An element's own transforms (CSS Transforms 1 §4).
ShapeTurnBox(g, node, view) ==
  LET kind == ShapeValue(g, node, N("transform-box"))
      \* https://github.com/w3c/csswg-drafts/issues/9640
      own == ShapeBoxIn(g, node, view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = kind \in {N("stroke-box"), N("border-box")} /\ ~ShapeIsFixed(g, node)])
  IN IF kind = N("view-box") \/ own = Absent THEN <<PosZero, PosZero, view[1], view[2]>> ELSE own
ShapeTurn(g, node, view) ==
  LET moved == IF WebState(g.s).smiling = <<>> THEN Absent ELSE SmilMoved(g, node, view) IN IF moved = Absent THEN ShapeOwnTurn(g, node, view) ELSE LET own == ShapeOwnTurn(g, node, view) IN IF own = Absent THEN own ELSE MatrixTimes(moved, own)
ShapeOwnTurn(g, node, view) ==
  LET v == [name \in ShapeTurnNames |-> IF g.cx = Absent /\ name = N("transform-origin") THEN N("0 0") ELSE ShapeValue(g, node, name)]
      kind == ShapeValue(g, node, N("transform-box"))
      box == ShapeTurnBox(g, node, view)
      Wide(i) == LayoutUnits(NumSub(box[i + 2], box[i]))
      Along(origin) == IF v[N("offset-path")] = N("none") THEN Absent ELSE RouteTurn(g, node, v, box, <<PosZero, PosZero, view[1], view[2]>>, origin, PathPieces(RimCorners(<<PosZero, PosZero, view[1], view[2]>>, RimSquare)), OneNum)
      isSimple == v[N("translate")] = N("none") /\ v[N("rotate")] = N("none") /\ v[N("scale")] = N("none") /\ v[N("offset-path")] = N("none") /\ v[N("transform-origin")] \in {N("0px 0px"), N("0 0")} /\ kind = N("view-box")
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
  LET kids == SelectSeq(LayoutKids(g.s, node), LAMBDA kid : ShapeLocal(g.s, kid) \in ShapeDrawn /\ SmilIsFit(g.s, kid))
      shown == SelectSeq(IF ShapeLocal(g.s, node) = N("switch") THEN SubSeq(kids, 1, LayoutMin(1, Len(kids))) ELSE kids, LAMBDA kid : ShapeIsShown(g, kid))
  IN shown

\* Bounding boxes (§8.10), as <<left, top, right, bottom>> of what an element draws after a matrix. how is what counts,
\* and has the use elements that the box is in.
\* host turns the element's coordinates into the outer svg element's, for strokes that keep their width there.
ShapeHow == [fill |-> TRUE, stroke |-> FALSE, markers |-> FALSE, clipped |-> FALSE, users |-> {}, host |-> MatrixIdentity]
\* A size of zero disables the rendering of an image or a foreignObject (SVG 2 §8.10).
ShapeIsFlat(g, node, view) == ShapeLocal(g.s, node) \in {N("image"), N("foreignObject")} /\ \E side \in {N("width"), N("height")} : NumIsZero(ShapeExtent(g, node, side, view))
ShapeBoxIn(g, node, view, m, how) ==
  LET local == ShapeLocal(g.s, node)
      Kid(kid) == LET own == ShapeOwn(g, kid, view) IN IF own.m = Absent \/ ShapeIsFlat(g, kid, view) THEN Absent ELSE ShapeBoxIn(g, kid, own.view, MatrixTimes(m, own.m), [how EXCEPT !.host = MatrixTimes(@, own.m)])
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
\* The element that a reference such as #name or url(#name) names, or Null. One to another document names an element of the file that the styles
\* of the page asked for.
ShapeReferent(s, node, text) ==
  LET doc == O(s, node).slots.doc
      read == WebEncodingParse(s, doc, text)
      isHere == text[1] = 35 \/ (IF read.ok THEN WebWriteUrlWithout(read.url) = WebWriteUrlWithout(WebDocumentUrl(s, doc)) ELSE TRUE)
      page == WebPageOfNode(s, node)
      referred == IF isHere \/ page = 0 THEN <<>> ELSE WebPageAt(s, page).referred
      tree == IF isHere THEN WebRoot(s, node) ELSE referred[WebWriteUrlWithout(read.url)]
      id == IF text[1] = 35 THEN Tail(text) ELSE IF ~read.ok THEN <<>> ELSE IF ~isHere /\ WebWriteUrlWithout(read.url) \notin DOMAIN referred THEN <<>> ELSE WebUrlPart(read.url.fragment)
      Named(name) == SelectSeq(WebDescendants(s, tree), LAMBDA one : WebIs(s, one, "SVGElement") /\ WebAttrOf(s, one, N("id")) = name)
      found == LET own == Named(id) IN IF own # <<>> \/ WebIndexIn(id, 37) = 0 THEN own ELSE Named(WebPercentDecode(id))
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
      inner == MatrixTimes(MatrixTimes(m, IF ~isBoxed THEN MatrixIdentity ELSE unit), ShapeTurn(g, clip, view))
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

\* From an element's coordinates to those of the outermost viewport, in which a stroke that doesn't scale is worked out (SVG 2 §13.6).
ShapeHost(g, node, m) == LET zoom == ShapeZoom(g, node) IN IF zoom = OneNum THEN m ELSE MatrixTimes(MatrixScale(NumDiv(OneNum, zoom), NumDiv(OneNum, zoom), OneNum), m)
\* Strokes (§13.5).
ShapeIsFixed(g, node) == ShapeValue(g, node, N("vector-effect")) = N("non-scaling-stroke")
ShapeIsStroked(g, node) == ShapeValue(g, node, N("stroke")) # N("none") /\ NumLess(PosZero, ShapeSide(g, node, N("stroke-width"), <<OneNum, OneNum>>))
ShapeStroke(g, node, view) ==
  LET Word(name, words) == LET text == ShapeValue(g, node, name) IN CASE text = N("round") -> "round" [] text = N("square") -> "square" [] text = N("bevel") -> "bevel" [] text = N("miter") -> "miter" [] OTHER -> words
      isDashed == ShapeValue(g, node, N("stroke-dasharray")) # N("none") /\ ShapeLocal(g.s, node) \in ShapeGeometry
      scale == IF isDashed THEN IF ShapeValue(g, node, N("path-length")) = N("none") THEN OneNum ELSE ShapeStretch(g, node, view, PathLength(ShapePieces(g, node, view))) ELSE OneNum
      Scaled(size) == IF NumIsZero(size) THEN size ELSE NumMul(size, scale)
      start == ShapeSide(g, node, N("stroke-dashoffset"), view)
      dashes == LET text == ShapeValue(g, node, N("stroke-dasharray"))
                    list == SvgParseMany(text, SvgAllLengths)
                    given == CssCommas(CssTokensOf(text))
                    Worked(one) == LET size == ShapeLengthOf(g, node, N("stroke-dasharray"), CssRawText(one), view) IN IF size = Absent THEN PosZero ELSE IF FetchFind(CssRawText(one), <<37>>, 1) = 0 THEN Scaled(size) ELSE size
                IN IF text = N("none") THEN <<>> ELSE IF list = Absent THEN [i \in DOMAIN given |-> Worked(CssNoSpace(given[i]))] \o <<>>
                   ELSE [i \in DOMAIN list |-> LET size == ShapeMeasured(g, node, list[i].n, list[i].unit, ShapeDiagonal(view)) IN IF list[i].unit = <<37>> THEN size ELSE Scaled(size)] \o <<>>
      twice == IF Len(dashes) % 2 = 1 THEN dashes \o dashes ELSE dashes
  IN [width |-> ShapeSide(g, node, N("stroke-width"), view), cap |-> Word(N("stroke-linecap"), "butt"), join |-> Word(N("stroke-linejoin"), "miter"), miter |-> StrToNum(ShapeValue(g, node, N("stroke-miterlimit"))),
      dashes |-> IF \E i \in DOMAIN twice : NumLess(twice[i], PosZero) \/ ~NumIsFinite(twice[i]) THEN <<>> ELSE twice, offset |-> IF FetchFind(ShapeValue(g, node, N("stroke-dashoffset")), <<37>>, 1) = 0 THEN Scaled(start) ELSE start]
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

\* Text (§11.5). A letter is [node, at, c, up, isOpen, isTail] and, once it's placed, also x, y, turn, way, which is where its
\* line goes, a and b, its place along and under its line, w, wide, how much lengthAdjust stretches it, over and under, its font's sizes, rise, which is how far its own baseline is under
\* its place, isBack for one that goes from right to left, isLined for one that nothing turns, and isHidden for one off its path. An open letter is one that
\* positions address, and a tail is a mark or the second unit of a surrogate pair, which goes with the letter before it.
ShapeLetters(g, node) ==
  ConcatMap(LayoutKids(g.s, node), LAMBDA kid :
    IF WebIs(g.s, kid, "Text") THEN LET data == O(g.s, kid).slots.data IN [i \in DOMAIN data |-> [node |-> kid, at |-> i - 1, c |-> data[i], up |-> node, isOpen |-> TRUE, isTail |-> FALSE]] \o <<>>
    ELSE IF ShapeLocal(g.s, kid) \notin ShapeSpans THEN <<>> ELSE IF SmilIsFit(g.s, kid) /\ ShapeIsShown(g, kid) THEN ShapeLetters(g, kid) ELSE <<>>)
ShapeClosed(g, letters) ==
  LET Step(acc, one) ==
        LET isKept == ShapeValue(g, one.up, N("white-space")) \in {N("pre"), N("pre-wrap"), N("break-spaces")}
            isSpace == one.c \in {9, 10, 13, 32} /\ ~isKept
            isMark == IF one.c < 768 \/ acc.last = 32 THEN FALSE ELSE one.c = 8205 \/ WebClassOf(BidiClasses, one.c, "L") = "NSM"
            isTail == isMark \/ (one.c \in 56320..57343 /\ acc.last \in 55296..56319)
        IN [out |-> Append(acc.out, [one EXCEPT !.isOpen = ~isSpace \/ acc.last # 32, !.isTail = isTail]), last |-> IF isSpace THEN 32 ELSE IF one.c = 32 THEN 0 ELSE one.c]
      out == WebFold(Step, [out |-> <<>>, last |-> 32], letters).out
      open == {i \in DOMAIN out : out[i].isOpen}
      last == CHOOSE i \in open : \A other \in open : other <= i
      isHung == IF open = {} THEN FALSE ELSE out[last].c \in {9, 10, 13, 32} /\ ShapeValue(g, out[last].up, N("white-space")) \notin {N("pre"), N("pre-wrap"), N("break-spaces")}
  IN IF isHung THEN [out EXCEPT ![last].isOpen = FALSE] ELSE out
\* The index of the last tail of a letter before an index.
ShapeTailed(letters, i) == IF i > Len(letters) THEN i - 1 ELSE IF letters[i].isTail THEN ShapeTailed(letters, i + 1) ELSE i - 1
\* The bidirectional levels of open letters, or nothing where all of them go from left to right.
ShapeLevels(g, root, spans, open) ==
  LET Style(one) == [name \in {N("direction"), N("unicode-bidi")} |-> ShapeValue(g, one, name)]
      v == [one \in Range(spans) |-> Style(one)]
      nodes == SetToSeqFrom({open[i].node : i \in DOMAIN open}, <<>>)
      Text(node) == LET told == O(g.s, node).slots.data IN [k |-> "text", told |-> told, from |-> 1, to |-> Len(told) + 1]
      items == [i \in 2..Len(spans) |-> [k |-> "open", box |-> [v |-> v[spans[i]]]]]
      isMixed == BidiIsMixed(v[root], [i \in DOMAIN nodes |-> Text(nodes[i])] \o ConcatMap([i \in DOMAIN spans |-> i], LAMBDA i : IF i = 1 THEN <<>> ELSE <<items[i]>>))
      PathOf(one) == Reverse(SelectSeq(LayoutUps(g.s, one.up), LAMBDA up : up \in DOMAIN v /\ up # root))
      Cell(i) ==
        LET unit == open[i].c
            isPair == unit \in 55296..56319 /\ i < Len(open)
        IN IF unit \in 56320..57343 /\ open[i].isTail THEN BidiControl("BN") ELSE BidiCell(IF isPair THEN WebCodePoints(<<unit, open[i + 1].c>>)[1] ELSE unit)
      Step(acc, i) ==
        LET path == PathOf(open[i])
            same == Cardinality({k \in DOMAIN path : k <= Len(acc.path) /\ (IF k <= Len(acc.path) THEN SubSeq(path, 1, k) = SubSeq(acc.path, 1, k) ELSE FALSE)})
            shut == ConcatMap(Reverse(SubSeq(acc.path, same + 1, Len(acc.path))), LAMBDA one : BidiClosing(v[one]))
            cells == acc.cells \o shut \o ConcatMap(SubSeq(path, same + 1, Len(path)), LAMBDA one : BidiOpening(v[one]))
        IN [path |-> path, cells |-> Append(cells, Cell(i)), at |-> Append(acc.at, Len(cells) + 1)]
      whole == WebFold(Step, [path |-> <<>>, cells |-> IF BidiIsRoot(v[root]) THEN SubSeq(BidiOpening(v[root]), Len(BidiOpening(v[root])), Len(BidiOpening(v[root]))) ELSE <<>>, at |-> <<>>], [i \in DOMAIN open |-> i] \o <<>>)
      strong == IF BidiWordOf(v[root]) = N("plaintext") THEN BidiFirst(whole.cells, 1, 0, FALSE) ELSE IF BidiIsRight(v[root]) THEN 1 ELSE 0
      levels == BidiLevels(whole.cells, IF strong = Absent THEN 0 ELSE strong)
  IN IF open = <<>> \/ ~isMixed THEN <<>> ELSE [i \in DOMAIN open |-> levels[whole.at[i]]] \o <<>>
ShapeIsWithin(s, one, node) == WebIsInclusiveAncestor(s, node, one.up)
\* How much longer a path is than its author says (§9.6.1).
ShapeStretch(g, node, view, length) == LET whole == ShapeLength(g, node, N("path-length"), view) IN IF whole = Absent THEN OneNum ELSE NumDiv(length, whole)
\* The path of a textPath (§11.8), with its length and where its text starts.
ShapeWay(g, node, view) ==
  LET at == SvgHref(g.s, node)
      href == IF at = 0 THEN WebAttrOr(g.s, node, N("href"), <<>>) ELSE O(g.s, node).slots.attrs[at].value
      own == PathPieces(PathParse(SmilSeenOr(g.s, node, N("path"), <<>>)))
      of == IF own # <<>> \/ href = <<>> THEN Null ELSE ShapeReferent(g.s, node, href)
      isKnown == IF of = Null THEN FALSE ELSE ShapeLocal(g.s, of) \in ShapeGeometry
      pieces == IF isKnown THEN PathMappedAll(ShapeTurn(g, of, view), ShapePieces(g, of, view)) ELSE own
      length == PathLength(pieces)
      scale == IF isKnown THEN ShapeStretch(g, of, view, length) ELSE OneNum
      asked == SvgParseLength(SmilSeenOr(g.s, node, N("startOffset"), N("0")))
      given == IF asked = Absent THEN PosZero ELSE IF asked.unit = <<37>> THEN NumMul(length, NumDiv(asked.n, NumFromInt(100))) ELSE ShapeMeasured(g, node, asked.n, asked.unit, length)
      isScaled == ~NumIsZero(given) /\ (IF asked = Absent THEN FALSE ELSE asked.unit # <<37>>)
  IN [pieces |-> pieces, length |-> length, offset |-> IF isScaled THEN NumMul(given, scale) ELSE given, isBack |-> SmilSeen(g.s, node, N("side")) = N("right"),
      isClosed |-> pieces # <<>> /\ (IF pieces = <<>> THEN FALSE ELSE pieces[Len(pieces)].kind = "close") /\ Cardinality({i \in DOMAIN pieces : pieces[i].kind = "move"}) < 2]
\* The place at a distance along it, with its direction.
ShapeWayAt(way, distance) ==
  LET spot == RouteOnPath(way.pieces, LAMBDA length : IF way.isBack THEN NumSub(length, distance) ELSE distance) IN IF way.isBack THEN [spot EXCEPT !.way = PathTimes(@, NumNeg(OneNum))] ELSE spot
\* Where a letter of some width goes whose place on a straight path is given, or Absent for none (§11.8.3).
ShapeOnWay(way, place, width, anchor) ==
  LET middle == NumAdd(place[1], NumMul(width, PathHalf))
      from == IF anchor = N("end") THEN NumNeg(way.length) ELSE IF anchor = N("middle") THEN NumNeg(NumMul(way.length, PathHalf)) ELSE PosZero
      along == NumAdd(middle, way.offset)
      isOff == IF way.isClosed THEN NumLess(middle, from) \/ NumLess(NumAdd(from, way.length), middle) ELSE NumLess(along, PosZero) \/ NumLess(way.length, along)
      spot == ShapeWayAt(way, IF way.isClosed THEN RouteUsed(along, way.length, TRUE) ELSE along)
      t == spot.way
  IN IF way.pieces = <<>> \/ isOff \/ ~NumIsFinite(along) THEN Absent
     ELSE [at |-> PathAdd(PathMinus(spot.point, PathTimes(t, NumMul(width, PathHalf))), PathTimes(<<NumNeg(t[2]), t[1]>>, place[2])), turn |-> NumDiv(NumMul(MathAtan2(t[2], t[1]), NumFromInt(180)), MatrixPi)]
\* How far under its place the own baseline of each element's letters is, in units. In SVG the alignment baseline is on the text position
\* itself, not on the parent's (CSS Inline 3 §4.2.2).
ShapeRises(g, spans, fonts, styles, scales) ==
  LET Next(acc, one) ==
        LET shift == ShapeValue(g, one, N("baseline-shift"))
            length == SvgParseLength(shift)
            isFixed == IF length = Absent THEN FALSE ELSE length.unit = N("px")
            v == [name \in {N("dominant-baseline"), N("alignment-baseline")} |-> ShapeValue(g, one, name)] @@ (N("baseline-shift") :> IF isFixed THEN CssNumberText(NumMul(length.n, scales[one])) \o N("px") ELSE shift) @@ styles[one]
            up == WebFlatParent(g.s, one)
            how == v[N("alignment-baseline")]
            moved == IF up \in DOMAIN acc THEN NumAdd(acc[up].moved, NumDiv(LayoutNum(BaselineMoved(fonts[up], v)), scales[IF isFixed THEN one ELSE up])) ELSE PosZero
        IN (one :> [moved |-> moved, shift |-> NumAdd(moved, NumDiv(LayoutNum(BaselineAt(v, fonts[one], IF how = N("baseline") THEN BaselineMain(v, fonts[one]) ELSE how)), scales[one]))]) @@ acc
  IN WebFold(Next, <<>>, spans)
\* The glyphs of letters whose fonts come from files, each with the letter that it starts at. Another letter of a ligature has none.
ShapeShaped(letters, fonts, Shown(_)) ==
  LET IsOf(i) == letters[i].isOpen /\ ShapeIsFiled(fonts[letters[i].up])
      Step(runs, i) == IF ~IsOf(i) THEN runs ELSE IF (IF runs = <<>> THEN TRUE ELSE letters[runs[Len(runs)][1]].node # letters[i].node) THEN Append(runs, <<i>>) ELSE [runs EXCEPT ![Len(runs)] = Append(@, i)]
      Shape(acc, run) ==
        LET units == ConcatMap(run, LAMBDA i : Shown(letters[i]))
            owners == ConcatMap(run, LAMBDA i : LET own == Shown(letters[i]) IN [k \in DOMAIN own |-> i] \o <<>>)
            starts == SelectSeq([k \in DOMAIN units |-> k] \o <<>>, LAMBDA k : ~(units[k] \in 56320..57343 /\ (IF k = 1 THEN FALSE ELSE units[k - 1] \in 55296..56319)))
            Take(taken, item) == [at |-> taken.at + item.count, lists |-> [taken.lists EXCEPT ![owners[starts[taken.at]]] = Append(@, item)]]
        IN WebFold(Take, [at |-> 1, lists |-> acc], FontShaped(fonts[letters[run[1]].up].faces, WebCodePoints(units), FontAlone)).lists
  IN WebFold(Shape, [i \in DOMAIN letters |-> <<>>] \o <<>>, WebFold(Step, <<>>, [i \in DOMAIN letters |-> i] \o <<>>))
ShapeIsFiled(font) == font.faces # <<>> /\ font.up = "none"
ShapeText(g, root, view) ==
  LET s == g.s
      typed == ShapeClosed(g, ShapeLetters(g, root))
      spans == SelectSeq(WebInclusiveDescendants(s, root), LAMBDA one : ShapeLocal(s, one) \in (ShapeSpans \cup {N("text")}))
      mode == ShapeValue(g, root, N("writing-mode"))
      isTall == ModeIsTall(mode)
      isRising == mode = N("sideways-lr")
      \* A small font is measured at a larger size, since its sizes are whole numbers of pixels there.
      Larger(size) == IF ~NumLess(size, NumFromInt(8)) THEN OneNum ELSE NumFromInt(IF NumLess(size, CssRatio(8, 1024)) THEN 1048576 ELSE 1024)
      scales == WebFold(LAMBDA acc, one : (one :> Larger(ShapeFontSize(g, one))) @@ acc, <<>>, spans)
      faces == WebFold(LAMBDA acc, one : (one :> IF g.cx = Absent THEN <<>> ELSE FontFacesFor(s, g.cx, LayoutTarget(one), FontFamilies(ShapeValue(g, one, N("font-family"))))) @@ acc, <<>>, spans)
      Style(one, scale) == [name \in {N("font-family"), N("line-height"), N("text-orientation"), N("writing-mode")} |-> ShapeValue(g, one, name)] @@ (IF faces[one] = <<>> THEN <<>> ELSE N("-faces") :> faces[one]) @@ (N("font-size") :> CssNumberText(NumMul(ShapeFontSize(g, one), scale)) \o N("px"))
      styles == WebFold(LAMBDA acc, one : (one :> Style(one, scales[one])) @@ acc, <<>>, spans)
      fonts == WebFold(LAMBDA acc, one : (one :> LayoutFont(styles[one])) @@ acc, <<>>, spans)
      gaps == WebFold(LAMBDA acc, one : (one :> ShapeSide(g, one, N("letter-spacing"), view)) @@ acc, <<>>, spans)
      spaces == WebFold(LAMBDA acc, one : (one :> ShapeSide(g, one, N("word-spacing"), view)) @@ acc, <<>>, spans)
      cases == WebFold(LAMBDA acc, i : IF typed[i].node \in DOMAIN acc THEN acc ELSE (typed[i].node :> CasingShown(s, typed[i].node, O(s, typed[i].node).slots.data, [name \in {N("text-transform"), N("white-space-collapse")} |-> ShapeValue(g, typed[i].up, name)])) @@ acc, <<>>, [i \in DOMAIN typed |-> i] \o <<>>)
      Shown(one) == IF cases[one.node] = <<>> THEN <<one.c>> ELSE cases[one.node][one.at + 1]
      glyphs == IF \A one \in Range(spans) : ~ShapeIsFiled(fonts[one]) THEN [i \in DOMAIN typed |-> <<>>] \o <<>> ELSE ShapeShaped(typed, fonts, Shown)
      raw == [i \in DOMAIN typed |-> [typed[i] EXCEPT !.isTail = @ \/ (typed[i].isOpen /\ glyphs[i] = <<>> /\ ShapeIsFiled(fonts[typed[i].up]))]] \o <<>>
      Wide(i) ==
        LET one == raw[i]
            font == fonts[one.up]
            own == FoldLeftSeq(SubSeq(glyphs, i, ShapeTailed(raw, i + 1)))
            units == ConcatMap(SubSeq(raw, i, ShapeTailed(raw, i + 1)), Shown)
        IN IF ~one.isOpen \/ one.isTail THEN PosZero ELSE NumAdd(NumAdd(NumDiv(LayoutNum(IF ShapeIsFiled(font) THEN LayoutSum([k \in DOMAIN own |-> FontGlyphWide(font.size, own[k]) + FontKerned(font.size, own[k])]) ELSE FontRunWidth(font, units, 1, Len(units) + 1)), scales[one.up]), gaps[one.up]), IF one.c \in {32, 160} THEN spaces[one.up] ELSE PosZero)
      widths == [i \in DOMAIN raw |-> Wide(i)] \o <<>>
      all == [i \in DOMAIN raw |-> i] \o <<>>
      Addressed(node) == SelectSeq(all, LAMBDA i : raw[i].isOpen /\ ShapeIsWithin(s, raw[i], node))
      \* The numbers of an attribute by letter, where an inner element's come before an outer's.
      Given(local, hasMore) ==
        WebFold(LAMBDA acc, node :
          LET list == IF ShapeLocal(s, node) \in {N("text"), N("tspan")} THEN ShapeList(g, node, local, view) ELSE <<>>
              at == Addressed(node)
              n == IF hasMore /\ list # <<>> THEN Len(at) ELSE LayoutMin(Len(at), Len(list))
          IN WebFold(LAMBDA inner, k : (at[k] :> list[LayoutMin(k, Len(list))]) @@ inner, acc, [k \in 1..n |-> k] \o <<>>), <<>>, spans)
      ways == WebFold(LAMBDA acc, one : (one :> ShapeWay(g, one, view)) @@ acc, <<>>, SelectSeq(spans, LAMBDA one : ShapeLocal(s, one) = N("textPath")))
      holders == [i \in DOMAIN raw |-> IF ways = <<>> THEN Null ELSE LET on == SelectSeq(LayoutUps(s, raw[i].up), LAMBDA up : up \in DOMAIN ways) IN IF on = <<>> THEN Null ELSE on[1]] \o <<>>
      \* The text of each path starts at its start, and has no y of its own (§11.5).
      firsts == {i \in DOMAIN raw : raw[i].isOpen /\ holders[i] # Null /\ \A k \in 1..(i - 1) : holders[k] # holders[i] \/ ~raw[k].isOpen}
      AtStart == [i \in firsts |-> PosZero]
      open == SelectSeq(all, LAMBDA i : raw[i].isOpen)
      origin == IF open = <<>> THEN <<>> ELSE open[1] :> PosZero
      \* A place that is given to a tail is lost.
      Signed(given, isLess) == IF isLess THEN [i \in DOMAIN given |-> NumNeg(given[i])] ELSE given
      \* The attributes of the axis along the lines, and those of the one across them.
      Along(names) == Signed(Given(names[IF isTall THEN 2 ELSE 1], FALSE), isRising)
      Across(names) == Signed(Given(names[IF isTall THEN 1 ELSE 2], FALSE), isTall /\ ~isRising)
      Placed(given) == [i \in {k \in DOMAIN given : ~raw[k].isTail} |-> given[i]]
      xs == Placed(Along(<<<<120>>, <<121>>>>)) @@ AtStart @@ origin
      ys == LET given == Placed(Across(<<<<120>>, <<121>>>>)) IN AtStart @@ (IF ways = <<>> THEN given ELSE [i \in {k \in DOMAIN given : holders[k] = Null} |-> given[i]]) @@ origin
      dxs == Along(<<N("dx"), N("dy")>>)
      dys == Across(<<N("dx"), N("dy")>>)
      turns == Given(N("rotate"), TRUE)
      Or(list, i) == IF i \in DOMAIN list THEN list[i] ELSE PosZero
      levels == ShapeLevels(g, root, spans, [k \in DOMAIN open |-> raw[open[k]]] \o <<>>)
      \* Where letters are from left to right when no attribute moves them.
      seats == IF levels = <<>> THEN <<>>
               ELSE WebFold(LAMBDA acc, k : [x |-> NumAdd(acc.x, widths[open[k]]), n |-> acc.n + 1, out |-> (open[k] :> [x |-> acc.x, n |-> acc.n]) @@ acc.out], [x |-> PosZero, n |-> 0, out |-> <<>>], BidiOrder(levels)).out
      backs == {open[k] : k \in {i \in DOMAIN levels : levels[i] % 2 = 1}}
      Flow(acc, i) ==
        LET dx == NumAdd(acc.dx, Or(dxs, i))
            dy == NumAdd(acc.dy, Or(dys, i))
        IN [x |-> NumAdd(acc.x, widths[i]), dx |-> dx, dy |-> dy, out |-> Append(acc.out, <<NumAdd(IF levels = <<>> \/ i \notin DOMAIN seats THEN acc.x ELSE seats[i].x, dx), dy>>)]
      flowed == WebFold(Flow, [x |-> PosZero, dx |-> PosZero, dy |-> PosZero, out |-> <<>>], all).out
      \* Adjusts the letters of an element to its textLength. The state is [places, widths].
      Stretch(acc, node) ==
        LET text == IF ShapeLocal(s, node) = N("a") THEN Absent ELSE WebAttrOrAbsent(s, node, N("textLength"))
            asked == ShapeAttr(g, node, N("textLength"), view)
            at == SelectSeq(Addressed(node), LAMBDA i : ~raw[i].isTail)
            places == acc.places
            ends == PathBoxOf(ConcatMap(at, LAMBDA i : <<places[i], <<NumAdd(places[i][1], acc.widths[i]), places[i][2]>>>>))
            isWide == WebAttrOr(s, node, N("lengthAdjust"), <<>>) = N("spacingAndGlyphs")
            scale == NumDiv(asked, NumSub(ends[3], ends[1]))
            In(i) == ShapeIsWithin(s, raw[i], node)
            step == NumDiv(NumSub(asked, NumSub(ends[3], ends[1])), NumFromInt(Len(at) - 1))
            Rank(i) == Cardinality({k \in DOMAIN at : IF levels = <<>> \/ i \notin DOMAIN seats THEN at[k] < i ELSE seats[at[k]].n < seats[i].n})
        IN IF text = Absent \/ at = <<>> \/ (~isWide /\ Len(at) < 2) THEN acc ELSE IF ShapeList(g, node, N("textLength"), view) = <<>> \/ NumLess(asked, PosZero) THEN acc
           ELSE IF ~isWide THEN [acc EXCEPT !.places = [i \in DOMAIN places |-> IF In(i) THEN <<NumAdd(places[i][1], NumMul(step, NumFromInt(Rank(i)))), places[i][2]>> ELSE places[i]] \o <<>>]
           ELSE IF ends[1] = ends[3] THEN acc
           ELSE [places |-> [i \in DOMAIN places |-> IF In(i) THEN <<NumAdd(ends[1], NumMul(scale, NumSub(places[i][1], ends[1]))), places[i][2]>> ELSE places[i]] \o <<>>,
                 widths |-> [i \in DOMAIN places |-> IF In(i) THEN NumMul(scale, acc.widths[i]) ELSE acc.widths[i]] \o <<>>]
      fitted == WebFold(Stretch, [places |-> flowed, widths |-> widths], Reverse(spans))
      stretched == fitted.places
      wides == fitted.widths
      \* A letter's own dx and dy move it from its x and y.
      Put(acc, i) ==
        LET x == IF i \in DOMAIN xs THEN NumSub(NumAdd(xs[i], Or(dxs, i)), stretched[i][1]) ELSE acc.x
            y == IF i \in DOMAIN ys THEN NumSub(NumAdd(ys[i], Or(dys, i)), stretched[i][2]) ELSE acc.y
        IN [x |-> x, y |-> y, out |-> Append(acc.out, <<NumAdd(stretched[i][1], x), NumAdd(stretched[i][2], y)>>)]
      put == WebFold(Put, [x |-> PosZero, y |-> PosZero, out |-> <<>>], all).out
      starts == SelectSeq(open, LAMBDA i : i = open[1] \/ i \in (DOMAIN xs \cup DOMAIN ys))
      Anchored(places, k) ==
        LET chunk == SelectSeq(open, LAMBDA i : i >= starts[k] /\ (IF k = Len(starts) THEN TRUE ELSE i < starts[k + 1]))
            ends == PathBoxOf(ConcatMap(chunk, LAMBDA i : <<places[i], <<NumAdd(places[i][1], wides[i]), places[i][2]>>>>))
            anchor == ShapeValue(g, raw[starts[k]].up, N("text-anchor"))
            isRight == ShapeValue(g, raw[starts[k]].up, N("direction")) = N("rtl")
            from == IF anchor = N("middle") THEN NumMul(NumAdd(ends[1], ends[3]), PathHalf) ELSE IF (anchor = N("end")) # isRight THEN ends[3] ELSE ends[1]
            shift == NumSub(places[starts[k]][1], from)
        IN IF NumIsZero(shift) THEN places ELSE [i \in DOMAIN places |-> IF i \in Range(chunk) THEN <<NumAdd(places[i][1], shift), places[i][2]>> ELSE places[i]] \o <<>>
      placed == WebFold(Anchored, put, [k \in DOMAIN starts |-> k] \o <<>>)
      base == IF ~isTall THEN PosZero ELSE NumFromInt(IF isRising THEN -90 ELSE 90)
      Seen(at) == IF ~isTall THEN at ELSE IF isRising THEN <<at[2], NumNeg(at[1])>> ELSE <<NumNeg(at[2]), at[1]>>
      seen == [i \in DOMAIN placed |-> Seen(placed[i])] \o <<>>
      IsUpright(i) == LET font == fonts[raw[i].up] IN CASE font.up = "none" -> FALSE [] font.up = "all" -> TRUE [] OTHER -> LET units == ConcatMap(SubSeq(raw, i, ShapeTailed(raw, i + 1)), LAMBDA one : <<one.c>>) IN WebClassOf(UprightClasses, WebCodePoints(units)[1], "R") = "U"
      Bend(acc, i) ==
        LET way == ways[holders[i]]
            anchor == ShapeValue(g, raw[i].up, N("text-anchor"))
            isRight == ShapeValue(g, raw[i].up, N("direction")) = N("rtl")
            on == ShapeOnWay(way, placed[i], wides[i], IF ~isRight \/ anchor = N("middle") THEN anchor ELSE IF anchor = N("end") THEN N("start") ELSE N("end"))
            isAfter == acc.end # Absent /\ i \notin Range(starts)
            end == IF acc.way = Null THEN acc.end ELSE LET last == ways[acc.way] IN PathMinus(ShapeWayAt(last, last.length).point, seen[i])
            Told(at, turn, isHidden) == Append(acc.out, [at |-> at, turn |-> turn, isHidden |-> isHidden])
        IN CASE ~raw[i].isOpen -> [acc EXCEPT !.out = Told(seen[i], base, FALSE)]
             [] holders[i] # Null /\ raw[i].isTail /\ acc.out # <<>> -> [acc EXCEPT !.out = Append(@, @[Len(@)])]
             [] holders[i] # Null -> [way |-> holders[i], end |-> Absent, out |-> IF on = Absent THEN Told(seen[i], base, TRUE) ELSE Told(on.at, IF isRising THEN NumAdd(on.turn, NumFromInt(180)) ELSE on.turn, FALSE)]
             [] acc.way # Null /\ i \notin Range(starts) -> [way |-> Null, end |-> end, out |-> Told(PathAdd(seen[i], end), base, FALSE)]
             [] OTHER -> [way |-> Null, end |-> IF isAfter THEN acc.end ELSE Absent, out |-> Told(IF isAfter THEN PathAdd(seen[i], acc.end) ELSE seen[i], base, FALSE)]
      bent == IF ways = <<>> THEN [i \in DOMAIN raw |-> [at |-> seen[i], turn |-> base, isHidden |-> FALSE]] \o <<>> ELSE WebFold(Bend, [way |-> Null, end |-> Absent, out |-> <<>>], all).out
      rises == ShapeRises(g, spans, fonts, styles, scales)
      \* The font that paints them.
      plain == [one \in DOMAIN fonts |-> IF scales[one] = OneNum THEN fonts[one] ELSE LayoutFont(Style(one, OneNum))]
      Letter(i) ==
        LET up == raw[i].up
            way == NumAdd(Or(turns, i), bent[i].turn)
        IN raw[i] @@ [x |-> bent[i].at[1], y |-> bent[i].at[2], turn |-> IF isTall /\ raw[i].isOpen /\ (IF isTall THEN IsUpright(i) ELSE FALSE) THEN NumSub(way, NumFromInt(90)) ELSE way, way |-> way, a |-> placed[i][1], b |-> placed[i][2], w |-> wides[i],
                      wide |-> IF NumIsZero(widths[i]) THEN OneNum ELSE NumDiv(wides[i], widths[i]), font |-> plain[up], over |-> NumDiv(LayoutNum(fonts[up].ascent), scales[up]), under |-> NumDiv(LayoutNum(fonts[up].descent), scales[up]), rise |-> rises[up].shift,
                      shown |-> Shown(raw[i]), glyphs |-> glyphs[i], isBack |-> i \in backs, isLined |-> holders[i] = Null /\ NumIsZero(Or(turns, i)), isHidden |-> bent[i].isHidden]
  IN [i \in DOMAIN raw |-> Letter(i)] \o <<>>
\* The corners of a letter's cell.
ShapeCell(one) ==
  LET top == NumSub(one.rise, one.over)
      bottom == NumAdd(one.rise, one.under)
      turn == IF NumIsZero(one.way) THEN MatrixIdentity ELSE MatrixTurn(one.way)
      At(x, y) == PathAdd(<<one.x, one.y>>, PathMapped(turn, <<x, y>>))
  IN <<At(PosZero, top), At(one.w, top), At(one.w, bottom), At(PosZero, bottom)>>
ShapeTextRoot(s, node) == IF node = Null THEN Null ELSE IF ShapeLocal(s, node) = N("text") THEN node ELSE ShapeTextRoot(s, WebFlatParent(s, node))
\* The letters that show of a text element or an element in one, and all of its open ones.
ShapeSeenLetters(g, node, view) == SelectSeq(ShapeOpenLetters(g, node, view), LAMBDA one : ~one.isHidden)
ShapeOpenLetters(g, node, view) ==
  LET root == ShapeTextRoot(g.s, node) IN IF root = Null THEN <<>> ELSE SelectSeq(ShapeText(g, root, view), LAMBDA one : one.isOpen /\ ShapeIsWithin(g.s, one, node))
ShapeTextBox(g, node, view, m, isStroked) ==
  LET half == NumMul(ShapeSide(g, node, N("stroke-width"), view), PathHalf)
      Grown(box) == IF box = Absent \/ ~isStroked THEN box ELSE <<NumSub(box[1], half), NumSub(box[2], half), NumAdd(box[3], half), NumAdd(box[4], half)>>
      points == ConcatMap(ShapeSeenLetters(g, node, view), ShapeCell)
      cells == Grown(PathBoxOf(points))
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
     @@ [at |-> <<box[1], box[2]>>, lin |-> IF ShapeIsPlain(m) THEN ShapeLinear(m) ELSE MatrixIdentity, turn |-> IF ShapeIsPlain(m) THEN Absent ELSE ShapeLinear(m)]
\* A rectangle that hides what is outside of it, in the coordinates of the outer svg element's box.
ShapeHides(g, box) == <<g.outer, LayoutUnits(box[1]), LayoutUnits(box[2]), LayoutUnits(box[3]), LayoutUnits(box[4])>>
\* A viewport's rectangle that clips only on the axes whose overflow isn't visible.
ShapeKept(rect, isWide, isHigh) == <<IF isWide THEN -LayoutLimit ELSE rect[1], IF isHigh THEN -LayoutLimit ELSE rect[2], IF isWide THEN LayoutLimit ELSE rect[3], IF isHigh THEN LayoutLimit ELSE rect[4]>>
ShapeWalk(g, node, m, view, clip) ==
  LET local == ShapeLocal(g.s, node)
      own == ShapeOwn(g, node, view)
      inner == MatrixTimes(m, own.m)
      box == ShapeBoxIn(g, node, own.view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = TRUE, !.host = ShapeHost(g, node, inner)])
      path == ShapeClip(g, node, own.view, inner)
      clips == IF path = Absent THEN clip ELSE <<ShapeHides(g, path)>> \o clip
      port == ShapeMapped(MatrixTimes(m, ShapeTurn(g, node, view)), LET x == ShapeSide(g, node, <<120>>, view) IN LET y == ShapeSide(g, node, <<121>>, view) IN
                <<x, y, NumAdd(x, ShapeExtent(g, node, N("width"), view)), NumAdd(y, ShapeExtent(g, node, N("height"), view))>>)
      Shows(name) == ShapeValue(g, node, name) = N("visible")
      within == IF local # N("svg") THEN clips ELSE IF Shows(N("overflow-x")) /\ Shows(N("overflow-y")) THEN clips ELSE <<<<g.outer>> \o ShapeKept(Tail(ShapeHides(g, port)), Shows(N("overflow-x")), Shows(N("overflow-y")))>> \o clips
      one == IF box = Absent THEN <<>> ELSE <<ShapeFrag(g, node, inner, box, clips)>>
  IN CASE own.m = Absent -> <<>>
       [] local \in ShapeGroups -> one \o ConcatMap(ShapeKids(g, node), LAMBDA kid : ShapeWalk(g, kid, inner, own.view, within))
       [] local = N("text") -> one \o ShapeTextFrags(g, node, inner, own.view, clips)
       [] local = N("foreignObject") -> ShapeForeign(g, node, inner, box, IF ShapeIsFlat(g, node, own.view) THEN <<ShapeHides(g, <<PosZero, PosZero, PosZero, PosZero>>)>> ELSE clips)
       [] OTHER -> one
\* The fragments of the elements in a text element, and of the runs of letters that follow each other.
ShapeTextFrags(g, node, m, view, clip) ==
  LET mode == ShapeValue(g, node, N("writing-mode"))
      letters == ShapeText(g, node, view)
      spans == SelectSeq(Tail(WebInclusiveDescendants(g.s, node)), LAMBDA one : ShapeLocal(g.s, one) \in ShapeSpans)
      Span(one) == LET box == ShapeTextBox(g, one, view, MatrixIdentity, ShapeIsStroked(g, one)) IN IF box = Absent THEN <<>> ELSE <<ShapeFrag(g, one, m, box, clip)>>
      Step(acc, one) ==
        LET last == acc[Len(acc)]
            isNext == IF acc = <<>> THEN FALSE ELSE IF last.node = one.node /\ last.to = one.at + 1 /\ one.isTail THEN TRUE ELSE last.node = one.node /\ ~one.isBack /\ ~last.isBack /\ last.b = one.b /\ last.to = one.at + 1 /\ last.end = one.a /\ last.isLined /\ one.isLined /\ last.wide = one.wide
        IN IF ~one.isOpen \/ one.isHidden THEN acc ELSE IF isNext THEN [acc EXCEPT ![Len(acc)].to = one.at + 2, ![Len(acc)].end = IF one.isTail THEN @ ELSE NumAdd(one.a, one.w), ![Len(acc)].w = NumAdd(@, one.w)]
           ELSE Append(acc, one @@ [end |-> NumAdd(one.a, one.w), from |-> one.at + 1, to |-> one.at + 2])
      Run(run) ==
        LET whole == ShapeTextBox(g, run.up, view, MatrixIdentity, ShapeIsStroked(g, run.up))
            isStanding == ModeIsTall(mode) /\ run.isLined
            cell == PathBoxOf(ShapeCell(run))
            box == IF isStanding THEN <<cell[1], cell[2], NumSub(cell[3], cell[1]), NumSub(cell[4], cell[2])>> ELSE <<run.x, NumSub(NumAdd(run.y, run.rise), run.over), run.w, NumAdd(run.over, run.under)>>
            corner == PathMapped(m, <<whole[1], whole[2]>>)
            plain == PathMapped(m, <<box[1], box[2]>>)
            rest == PathMapped(m, <<run.x, run.y>>)
            Scale(size, k) == IF ShapeIsPlain(m) THEN NumMul(size, m.m[k]) ELSE size
            Place(i, at) == LayoutUnits(IF ShapeIsPlain(m) THEN plain[i] ELSE NumAdd(corner[i], NumSub(at, whole[i])))
            pivot == IF ShapeIsPlain(m) THEN rest ELSE PathAdd(corner, PathMinus(<<run.x, run.y>>, <<whole[1], whole[2]>>))
            sizes == MatrixScale(m.m[1], m.m[6], OneNum)
            turned == IF ShapeIsPlain(m) THEN MatrixTimes(MatrixTimes(sizes, MatrixTurn(run.way)), MatrixInverse(sizes)) ELSE MatrixTurn(run.way)
            scales == IF ShapeIsPlain(m) THEN IF isStanding THEN <<m.m[6], m.m[1]>> ELSE <<m.m[1], m.m[6]>> ELSE <<OneNum, OneNum>>
            spin == IF NumIsZero(run.way) \/ isStanding THEN <<>> ELSE [spin |-> MatrixTimes(MatrixTimes(MatrixMove(pivot[1], pivot[2], PosZero), turned), MatrixMove(NumNeg(pivot[1]), NumNeg(pivot[2]), PosZero))]
        IN [node |-> run.node, k |-> "text", isBack |-> run.isBack, x |-> Place(1, box[1]), y |-> Place(2, box[2]), w |-> LayoutUnits(Scale(box[3], 1)), h |-> LayoutUnits(Scale(box[4], 6)),
            clip |-> clip, mode |-> IF isStanding THEN mode ELSE N("horizontal-tb"), isShut |-> FALSE, hyphen |-> 0, font |-> run.font, case |-> ShapeValue(g, run.up, N("text-transform")), told |-> O(g.s, run.node).slots.data, from |-> run.from, to |-> run.to, rises |-> <<>>, scale |-> <<NumMul(scales[1], run.wide), scales[2]>>] @@ (IF isStanding THEN <<>> ELSE [mount |-> Scale(run.over, 6)]) @@ spin
      runs == WebFold(Step, <<>>, letters)
  IN ConcatMap(spans, Span) \o [i \in DOMAIN runs |-> Run(runs[i])]
\* The boxes in a foreignObject, whose matrix turns them as a transform would. Their lengths already hold the zoom of the outer svg element.
ShapeForeign(g, node, m, area, clip) ==
  LET v == LayoutValues(g, node)
      kids == TableAdopted(ConcatMap(LayoutKids(g.s, node), LAMBDA kid : LayoutBoxes(g, kid, v)), v, FALSE)
      corner == PathMapped(m, <<area[1], area[2]>>)
      zoom == ShapeZoom(g, g.outer)
      w == LayoutUnits(NumMul(zoom, NumSub(area[3], area[1])))
      mode == v[N("writing-mode")]
      box == ModeSeen([k |-> "block", node |-> node, v |-> ModeValues(ModeWay(N("horizontal-tb"), mode), v), kids |-> LayoutRuns(kids, v), flow |-> "flow", display |-> N("flow-root")], ModeOut(mode))
      placed == LayoutPlace(g, box, LayoutUnits(corner[1]), LayoutUnits(corner[2]), w, LayoutUnits(NumMul(zoom, NumSub(area[4], area[2]))), <<>>, w)
      turn == IF zoom = OneNum THEN ShapeLinear(m) ELSE MatrixTimes(ShapeLinear(m), MatrixScale(NumDiv(OneNum, zoom), NumDiv(OneNum, zoom), OneNum))
      Clipped(frag) == [frag EXCEPT !.clip = @ \o clip]
  IN [i \in DOMAIN placed.frags |-> IF i > 1 THEN Clipped(placed.frags[i]) ELSE Clipped(placed.frags[1]) @@ [at |-> <<area[1], area[2]>>, lin |-> IF zoom = OneNum THEN MatrixIdentity ELSE MatrixScale(zoom, zoom, OneNum), turn |-> IF turn = MatrixIdentity THEN Absent ELSE turn]] \o <<>>
\* The fragments in an outer svg element, whose content box is given.
ShapesOf(g, box, x, y, w, h) ==
  LET size == <<LayoutNum(w), LayoutNum(h)>>
      port == ShapePanned(g, box.node, size)
      inner == g @@ [outer |-> box.node]
      \* The root of an SVG document always clips, as in browsers.
      Shows(name) == box.v[name] = N("visible") /\ WebFlatParent(g.s, box.node) # O(g.s, box.node).slots.doc
      edges == LayoutEdges(box.v, w)
      Past(i) == edges.padding[i] + LayoutClipMargin(g, box.node, i, edges, FALSE)
      clip == IF Shows(N("overflow-x")) /\ Shows(N("overflow-y")) THEN <<>> ELSE <<<<box.node>> \o ShapeKept(<<x - Past(4), y - Past(1), x + w + Past(2), y + h + Past(3)>>, Shows(N("overflow-x")), Shows(N("overflow-y")))>>
      m == MatrixTimes(MatrixMove(LayoutNum(x), LayoutNum(y), PosZero), port.m)
  IN IF ShapeLocal(g.s, box.node) # N("svg") \/ box.node \in g.cx.open THEN <<>> ELSE IF port.m = Absent THEN <<>> ELSE ConcatMap(ShapeKids(g, box.node), LAMBDA kid : ShapeWalk(inner, kid, m, port.view, clip))
