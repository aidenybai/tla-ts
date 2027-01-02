\* The markers of shapes (SVG 2 §13.7): where they go on a path, and the coordinates that their content is drawn in.
MarkerNames == <<N("marker-start"), N("marker-mid"), N("marker-end")>>
MarkerShapes == {N("path"), N("line"), N("polyline"), N("polygon")}
\* The marker elements that a shape refers to for its first vertex, those between and its last one, each Null where there is none.
MarkersOf(g, node) ==
  LET Of(name) ==
        LET text == ShapeValue(g, node, name)
            one == IF text = N("none") THEN Null ELSE IF ShapeUrl(text) = <<>> THEN Null ELSE ShapeReferent(g.s, node, ShapeUrl(text))
        IN IF ShapeLocal(g.s, one) = N("marker") THEN one ELSE Null
  IN IF ShapeLocal(g.s, node) \in MarkerShapes THEN <<Of(MarkerNames[1]), Of(MarkerNames[2]), Of(MarkerNames[3])>> ELSE <<Null, Null, Null>>
\* The segments of a path: [isMove, isClose, from, to, leave, enter, sub], with the directions at its ends, Absent for one without length, and
\* the number of its subpath.
MarkerSegments(pieces) ==
  LET Way(from, points) == LET far == SelectSeq(points, LAMBDA p : p # from) IN IF far = <<>> THEN Absent ELSE PathMinus(far[1], from)
      Back(piece) ==
        LET all == PathCurve(piece)
            size == Len(all)
            way == Way(all[size], [i \in 1..(size - 1) |-> all[size - i]] \o <<>>)
        IN IF way = Absent THEN Absent ELSE PathMinus(PathOrigin, way)
      Step(list, piece) ==
        LET size == Len(list)
            last == list[size]
            isMove == piece.kind = "move"
            isSame == IF size = 0 THEN FALSE ELSE last.i = piece.i
            sub == IF size = 0 THEN 1 ELSE IF isMove \/ last.isClose THEN last.sub + 1 ELSE last.sub
            leave == IF isMove THEN Absent ELSE Way(piece.from, piece.points)
            enter == IF isMove THEN Absent ELSE Back(piece)
        IN IF isSame THEN [list EXCEPT ![size] = [@ EXCEPT !.to = piece.points[Len(piece.points)], !.leave = IF @ = Absent THEN leave ELSE @, !.enter = IF enter = Absent THEN @ ELSE enter]]
           ELSE Append(list, [i |-> piece.i, isMove |-> isMove, isClose |-> piece.kind = "close", from |-> piece.from, to |-> piece.points[Len(piece.points)], leave |-> leave, enter |-> enter, sub |-> sub])
  IN WebFold(Step, <<>>, pieces)
\* The vertices of a path, as [at, angle] with the angle in degrees that "auto" gives (§13.7.4 and §9.6.2).
MarkerVertices(pieces) ==
  LET segments == MarkerSegments(pieces)
      east == <<OneNum, PosZero>>
      Drawn(sub) == SelectSeq(segments, LAMBDA one : one.sub = sub /\ ~one.isMove)
      Far(sub) == SelectSeq(Drawn(sub), LAMBDA one : one.leave # Absent)
      Before(one) == LET list == SelectSeq(Far(one.sub), LAMBDA other : other.i < one.i) IN IF list = <<>> THEN Absent ELSE list[Len(list)].enter
      After(one) == LET list == SelectSeq(Far(one.sub), LAMBDA other : other.i > one.i) IN IF list = <<>> THEN Absent ELSE list[1].leave
      First(a, b, c) == IF a # Absent THEN a ELSE IF b # Absent THEN b ELSE IF c # Absent THEN c ELSE east
      Leave(one) == First(one.leave, Before(one), After(one))
      Enter(one) == First(one.enter, After(one), Before(one))
      Degrees(way) == NumDiv(NumMul(MathAtan2(way[2], way[1]), NumFromInt(180)), MatrixPi)
      Middle(a, b) ==
        LET into == Degrees(a)
            out == Degrees(b)
            gap == NumAbs(NumSub(into, out))
            isFar == NumLess(NumFromInt(180), gap)
        \* Half way of a turn back is on its left, where Chromium and Firefox have it.
        IN IF gap = NumFromInt(180) THEN NumSub(into, NumFromInt(90)) ELSE NumDiv(NumAdd(IF isFar THEN NumAdd(into, NumFromInt(IF NumLess(into, out) THEN 360 ELSE 0 - 360)) ELSE into, out), NumFromInt(2))
      Angle(k) ==
        LET one == segments[k]
            next == IF k < Len(segments) THEN segments[k + 1] ELSE one
            drawn == Drawn(one.sub)
            isLast == next.sub # one.sub \/ k = Len(segments)
            isClosed == IF drawn = <<>> THEN FALSE ELSE drawn[Len(drawn)].isClose
        IN CASE drawn = <<>> -> PosZero
             [] one.isMove -> IF isClosed THEN Middle(Enter(drawn[Len(drawn)]), Leave(drawn[1])) ELSE Degrees(Leave(drawn[1]))
             [] one.isClose -> Middle(Enter(one), Leave(drawn[1]))
             [] isLast -> Degrees(Enter(one))
             [] OTHER -> Middle(Enter(one), Leave(next))
  IN [k \in DOMAIN segments |-> [at |-> segments[k].to, angle |-> Angle(k)]] \o <<>>
MarkerSpots == (N("left") :> N("0%")) @@ (N("top") :> N("0%")) @@ (N("center") :> N("50%")) @@ (N("right") :> N("100%")) @@ (N("bottom") :> N("100%"))
\* The markers of a shape in the order that they're drawn in, as [of, m, view, port, size]. The matrices are to the coordinates of the shape, m
\* from those of the content and port from those of its viewport. Scale is how much wider the shape gets.
MarkersPlaced(g, node, view, scale) ==
  LET markers == MarkersOf(g, node)
      vertices == IF \A i \in 1..3 : markers[i] = Null THEN <<>> ELSE MarkerVertices(ShapePieces(g, node, view))
      stroke == ShapeSide(g, node, N("stroke-width"), view)
      width == IF ShapeIsFixed(g, node) THEN NumDiv(stroke, scale) ELSE stroke
      Of(k) == markers[IF k = 1 THEN 1 ELSE IF k = Len(vertices) THEN 3 ELSE 2]
      Placed(k, i) ==
        LET of == markers[i]
            Told(name, default) == LET length == SvgParseLength(SmilSeenOr(g.s, of, name, default)) IN IF length = Absent THEN SvgParseLength(default) ELSE length
            Measured(length, base) == ShapeMeasured(g, of, length.n, length.unit, base)
            Side(name, base) == LET own == Told(name, <<51>>) IN Measured(IF NumLess(own.n, PosZero) THEN SvgParseLength(<<51>>) ELSE own, base)
            size == <<Side(N("markerWidth"), view[1]), Side(N("markerHeight"), view[2])>>
            port == ShapeViewport(g.s, of, size)
            Spot(name, base) == LET text == WebLower(WebStripSpaces(SmilSeenOr(g.s, of, name, <<48>>))) IN Measured(IF text \in DOMAIN MarkerSpots THEN SvgParseLength(MarkerSpots[text]) ELSE Told(name, <<48>>), base)
            way == WebStripSpaces(SmilSeenOr(g.s, of, N("orient"), <<48>>))
            fixed == SvgParseAngle(way)
            angle == CASE way = N("auto") -> vertices[k].angle
                       [] way = N("auto-start-reverse") -> IF i = 1 THEN NumAdd(vertices[k].angle, NumFromInt(180)) ELSE vertices[k].angle
                       [] OTHER -> IF fixed = Absent THEN PosZero ELSE SvgDegrees(fixed.n, fixed.unit)
            grown == IF SmilSeen(g.s, of, N("markerUnits")) = N("userSpaceOnUse") THEN OneNum ELSE width
            spot == PathMapped(port.m, <<Spot(N("refX"), port.view[1]), Spot(N("refY"), port.view[2])>>)
            turned == MatrixTimes(MatrixTimes(MatrixMove(vertices[k].at[1], vertices[k].at[2], PosZero), MatrixTurn(angle)), MatrixScale(grown, grown, OneNum))
            whole == MatrixTimes(turned, MatrixMove(NumNeg(spot[1]), NumNeg(spot[2]), PosZero))
        IN IF of = Null THEN <<>> ELSE IF port.m = Absent \/ ~NumLess(PosZero, size[1]) \/ ~NumLess(PosZero, size[2]) \/ ~NumLess(PosZero, grown) THEN <<>>
           ELSE <<[of |-> of, m |-> MatrixTimes(whole, port.m), view |-> port.view, port |-> whole, size |-> size]>>
      middle == [k \in 1..(Len(vertices) - 2) |-> k + 1] \o <<>>
  IN IF vertices = <<>> THEN <<>> ELSE Placed(1, 1) \o ConcatMap(middle, LAMBDA k : Placed(k, 2)) \o Placed(Len(vertices), 3)
MarkerScale(m) == MathHypot(<<NumDiv(m.m[1], MathSqrt(NumFromInt(2))), NumDiv(m.m[2], MathSqrt(NumFromInt(2))), NumDiv(m.m[5], MathSqrt(NumFromInt(2))), NumDiv(m.m[6], MathSqrt(NumFromInt(2)))>>)
\* The box of a shape's markers.
MarkersBox(g, node, view, m, how) ==
  LET Box(one) ==
        LET whole == MatrixTimes(m, one.m)
            Kid(kid) == LET own == ShapeOwn(g, kid, one.view) IN IF own.m = Absent THEN Absent ELSE ShapeBoxIn(g, kid, own.view, MatrixTimes(whole, own.m), [how EXCEPT !.users = @ \cup {one.of}, !.host = MatrixTimes(MatrixTimes(@, one.m), own.m)])
            union == WebFold(LAMBDA acc, kid : PathUnion(acc, Kid(kid)), Absent, ShapeKids(g, one.of))
        IN IF one.of \in how.users \/ union = Absent THEN Absent
           ELSE IF ShapeValue(g, one.of, N("overflow-x")) = N("visible") THEN union ELSE ShapeCross(union, ShapeMapped(MatrixTimes(m, one.port), <<PosZero, PosZero, one.size[1], one.size[2]>>))
  IN WebFold(LAMBDA acc, one : PathUnion(acc, Box(one)), Absent, MarkersPlaced(g, node, view, MarkerScale(how.host)))
\* What the markers of a shape draw. Their content doesn't inherit from the shape, but can take its paints (§13.2).
VectorMarkers(g, node, view, m, users, image) ==
  LET inside == [context |-> [g |-> g, node |-> node, view |-> view, m |-> m]] @@ g
      Drawn(one) ==
        LET kids == VectorKids(inside, one.of, one.view, MatrixTimes(m, one.m), users \cup {one.of}, image)
        IN IF one.of \in users THEN <<>> ELSE IF ShapeValue(g, one.of, N("overflow-x")) = N("visible") THEN kids ELSE VectorCut(kids, MatrixTimes(m, one.port), one.size)
  IN ConcatMap(MarkersPlaced(g, node, view, MarkerScale(m)), Drawn)
VectorCut(ops, m, size) ==
  LET port == CanvasBoxShape(m, PosZero, PosZero, size[1], size[2]) IN [i \in DOMAIN ops |-> [ops[i] EXCEPT !.clips = Append(@, port)]] \o <<>>
\* The parts of a shape in the order that paint-order gives (§13.8).
VectorOrder(g, node) ==
  LET normal == <<N("fill"), N("stroke"), N("markers")>>
      told == SelectSeq(WebSplit(ShapeValue(g, node, N("paint-order")), 1, 1, <<>>), LAMBDA word : word \in Range(normal))
  IN told \o SelectSeq(normal, LAMBDA word : word \notin Range(told))
\* What the elements that an element draws with are: what a use element shows, and markers and patterns.
VectorLinks(g, node) ==
  LET Paint(name) ==
        LET url == ShapeUrl(ShapeValue(g, node, name))
            server == IF url = <<>> THEN Null ELSE ShapeReferent(g.s, node, url)
        IN IF ShapeLocal(g.s, server) = N("pattern") THEN Range(VectorServers(g, server, {N("pattern")}, <<>>)) ELSE {}
      local == ShapeLocal(g.s, node)
  IN ((IF local = N("use") THEN {OuterReferent(g.s, node)} ELSE IF local \in ShapeGeometry THEN Paint(N("fill")) \cup Paint(N("stroke")) \cup Range(MarkersOf(g, node)) ELSE {}) \cup Range(VectorMasks(g, node, ShapeValue(g, node, N("mask-image"))))) \ {Null}
\* Whether an element, what's in it and what it's drawn with are all shapes and pictures that the painter reads.
VectorIsKnown(g, node) == VectorIsKnownIn(g, node, {}, FALSE)
\* A mask's own elements may have filters, unlike those of what they refer to.
VectorIsVeil(g, mask) == VectorIsKnownIn(g, mask, {}, TRUE)
VectorIsKnownIn(g, node, seen, isVeil) ==
  LET parts == WebInclusiveDescendants(g.s, node)
      IsKnown(one) ==
        LET local == ShapeLocal(g.s, one) IN
        IF local = N("foreignObject") THEN FALSE ELSE IF (CASE local = N("image") -> ~VectorIsRead(g.s, one) [] local = N("text") -> ~TextIsShaped(g, one) [] OTHER -> FALSE) THEN FALSE ELSE IF local \notin ShapeDrawn THEN TRUE
        ELSE (isVeil \/ ShapeValue(g, one, N("filter")) = N("none")) /\ (LET text == ShapeValue(g, one, N("mask-image")) url == ShapeUrl(text) IN text = N("none") \/ (Len(VectorMasks(g, one, text)) = 1 /\ (IF url = <<>> THEN FALSE ELSE url[1] = 35))) /\ \A other \in VectorLinks(g, one) : VectorIsKnownIn(g, other, seen \cup {node}, FALSE)
  IN node \in seen \/ \A i \in DOMAIN parts : IsKnown(parts[i])
