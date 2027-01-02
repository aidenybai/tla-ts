
\* Motion paths (CSS Motion Path 1), which place a box or a shape at a point of a path before its transform. A box's path is
\* in the coordinates of the layout, in pixels. Boxes are <<left, top, right, bottom>>.
RouteNames == {N("offset-path"), N("offset-distance"), N("offset-position"), N("offset-anchor"), N("offset-rotate")}
RouteShapes == {N("path"), N("rect"), N("circle"), N("ellipse"), N("line"), N("polyline"), N("polygon")}
RouteSizes == {N("closest-side"), N("closest-corner"), N("farthest-side"), N("farthest-corner"), N("sides")}
\* The time at a length along a curve, which is between two times of it.
RouteTime(c, length, distance, depth, from, span) ==
  LET halves == PathSplit(c, PathHalf)
      left == PathMeasured(halves[1], PathRough(halves[1]), 10)
      half == NumMul(span, PathHalf)
  IN IF depth = 0 \/ NumIsZero(length) \/ NumIsZero(distance) \/ distance = length THEN NumAdd(from, IF NumIsZero(length) THEN PosZero ELSE NumMul(span, NumDiv(distance, length)))
     ELSE IF NumLess(left, distance) THEN RouteTime(halves[2], NumSub(length, left), NumSub(distance, left), depth - 1, NumAdd(from, half), half) ELSE RouteTime(halves[1], left, distance, depth - 1, from, half)
RoutePoint(p, d) == [point |-> p, way |-> LET size == MathHypot(d) IN IF NumIsZero(size) THEN <<OneNum, PosZero>> ELSE PathTimes(d, NumDiv(OneNum, size))]
\* The place at a distance along a path, with its direction. A segment doesn't have its end point (SVG 2 §9.4).
RouteAlong(pieces, i, last, distance) ==
  LET piece == pieces[i]
      length == PathPieceLength(piece)
      c == PathCurve(piece)
      time == RouteTime(c, length, MathMin2(distance, length), 24, PosZero, OneNum)
      slope == PathSlope(c, time)
  IN IF i < last /\ ~NumLess(distance, length) THEN RouteAlong(pieces, i + 1, last, NumSub(distance, length))
     ELSE IF piece.kind = "move" THEN RoutePoint(piece.points[1], PathOrigin)
     ELSE IF piece.kind = "curve" THEN RoutePoint(PathSplit(c, time)[1][4], IF NumIsZero(MathHypot(slope)) THEN PathMinus(c[4], c[1]) ELSE slope)
     ELSE RoutePoint(PathMix(piece.from, piece.points[1], IF NumIsZero(length) THEN PosZero ELSE MathMin2(OneNum, NumDiv(distance, length))), PathMinus(piece.points[1], piece.from))
\* The distance that is used on a path of some length (§2.2.1).
RouteUsed(distance, length, isClosed) ==
  LET left == NumRemainder(distance, length)
  IN IF ~isClosed THEN MathMin2(MathMax2(distance, PosZero), length) ELSE IF NumIsZero(length) \/ NumIsZero(left) THEN PosZero ELSE IF NumLess(left, PosZero) THEN NumAdd(left, length) ELSE left
RouteOnPath(pieces, Distance(_)) ==
  LET lengths == [i \in DOMAIN pieces |-> PathPieceLength(pieces[i])] \o <<>>
      whole == WebFold(NumAdd, PosZero, lengths)
      long == {i \in DOMAIN pieces : ~NumIsZero(lengths[i])}
      last == IF long = {} THEN 1 ELSE CHOOSE i \in long : \A other \in long : other <= i
  IN IF pieces = <<>> THEN RoutePoint(PathOrigin, PathOrigin) ELSE RouteAlong(pieces, 1, last, RouteUsed(Distance(whole), whole, pieces[Len(pieces)].kind = "close"))
\* How long a ray is, from its origin in a box of some size (§2.1.1).
RouteReach(asked, origin, way, size) ==
  LET Until(i) == IF NumIsZero(way[i]) THEN PosInf ELSE NumDiv(IF NumLess(PosZero, way[i]) THEN NumSub(size[i], origin[i]) ELSE NumNeg(origin[i]), way[i])
      isWithin == \A i \in 1..2 : NumLess(PosZero, origin[i]) /\ NumLess(origin[i], size[i])
  IN IF asked # N("sides") THEN RimReach(asked, TRUE, TRUE, origin, size, 1) ELSE IF isWithin THEN MathMin2(Until(1), Until(2)) ELSE PosZero
RouteOnRay(tokens, start, own, size, Distance(_)) ==
  LET cut == RimAt(tokens, <<97, 116>>)
      given == SubSeq(tokens, 1, cut - 1)
      words == {WebLower(given[i].v) : i \in {k \in DOMAIN given : given[k].t = "ident"}}
      angles == SelectSeq(given, LAMBDA one : one.t # "ident")
      origin == IF cut <= Len(tokens) THEN RimPlace(SubSeq(tokens, cut + 1, Len(tokens)), size) ELSE IF start = Absent THEN PathTimes(size, PathHalf) ELSE start
      turn == MatrixTurn(NumSub(MatrixAngle(angles[1]), NumFromInt(90))).m
      way == <<turn[1], turn[2]>>
      asked == IF words \cap RouteSizes = {} THEN N("closest-side") ELSE CHOOSE word \in words \cap RouteSizes : TRUE
      sides == RimSize(own)
      whole == RouteReach(asked, origin, way, size)
      isHeld == N("contain") \in words
      length == IF isHeld THEN MathMax2(PosZero, NumSub(whole, NumMul(MathMax2(sides[1], sides[2]), PathHalf))) ELSE whole
      at == IF isHeld THEN RouteUsed(Distance(length), length, FALSE) ELSE Distance(length)
  IN [point |-> PathAdd(origin, PathTimes(way, at)), way |-> way]
\* The offset transform of a node (§3). own is its reference box, base the one that its path is in, and origin its transform's.
\* v has the values of RouteNames, and edge the contour of the base.
RouteTurn(g, node, v, own, base, origin, edge, zoom) ==
  LET Tokens(name) == CssNoSpace(CssTokensOf(v[name]))
      size == RimSize(base)
      Pixels(text, whole) == LayoutNum(LayoutOr(LayoutLength(N("left"), text, LayoutUnits(whole)), 0))
      far == Tokens(N("offset-distance"))[1]
      Distance(whole) == IF far.t = "percentage" THEN NumMul(whole, MatrixFactor(far)) ELSE Pixels(v[N("offset-distance")], whole)
      start == CASE v[N("offset-position")] = N("normal") -> Absent [] v[N("offset-position")] = N("auto") -> <<NumSub(own[1], base[1]), NumSub(own[2], base[2])>> [] OTHER -> RimPlace(Tokens(N("offset-position")), size)
      shapes == SelectSeq(Tokens(N("offset-path")), LAMBDA one : one.t = "function" /\ WebLower(one.v) # N("url"))
      shape == shapes[1]
      name == WebLower(shape.v)
      Px(n) == N(" ") \o CssNumberText(n) \o N("px")
      \* A circle or an ellipse without a center has the starting position for one.
      placed == IF name \notin {N("circle"), N("ellipse")} \/ start = Absent \/ RimAt(shape.args, <<97, 116>>) <= Len(shape.args) THEN shape ELSE [shape EXCEPT !.args = @ \o CssTokensOf(N(" at") \o Px(start[1]) \o Px(start[2]))]
      url == ShapeUrl(v[N("offset-path")])
      other == ShapeReferent(g.s, LayoutElement(node), url)
      isShape == other # Null /\ (IF other = Null THEN FALSE ELSE ShapeLocal(g.s, other) \in RouteShapes)
      \* A url that refers to no shape acts as path("m 0 0").
      drawn == IF isShape THEN ShapePieces(g, other, <<NumDiv(size[1], zoom), NumDiv(size[2], zoom)>>) ELSE PathPieces(<<RimMove(PathOrigin)>>)
      moved == MatrixMove(base[1], base[2], PosZero)
      ray == RouteOnRay(CssNoSpace(shape.args), start, own, size, Distance)
      found == IF url # <<>> THEN RouteOnPath(PathMappedAll(MatrixTimes(moved, MatrixScale(zoom, zoom, OneNum)), drawn), Distance)
               ELSE IF shapes = <<>> THEN RouteOnPath(edge, Distance)
               ELSE IF name = N("ray") THEN [ray EXCEPT !.point = PathAdd(@, <<base[1], base[2]>>)] ELSE RouteOnPath(RimShape(placed, base, zoom).pieces, Distance)
      anchor == IF v[N("offset-anchor")] = N("auto") THEN origin ELSE PathAdd(<<own[1], own[2]>>, RimPlace(Tokens(N("offset-anchor")), RimSize(own)))
      turns == Tokens(N("offset-rotate"))
      words == {WebLower(turns[i].v) : i \in {k \in DOMAIN turns : turns[k].t = "ident"}}
      angles == SelectSeq(turns, LAMBDA one : one.t # "ident")
      angle == NumAdd(IF angles = <<>> THEN PosZero ELSE MatrixAngle(angles[1]), IF N("reverse") \in words THEN NumFromInt(180) ELSE PosZero)
      led == IF words = {} THEN MatrixIdentity ELSE MatrixOf2D(<<found.way[1], found.way[2], NumNeg(found.way[2]), found.way[1], PosZero, PosZero>>)
      turn == IF NumIsZero(angle) THEN led ELSE MatrixTimes(led, MatrixTurn(angle))
  IN MatrixTimes(MatrixTimes(MatrixMove(found.point[1], found.point[2], PosZero), turn), MatrixMove(NumNeg(anchor[1]), NumNeg(anchor[2]), PosZero))
\* The element whose box is the containing block of a node, or Null.
RouteHolder(g, frags, node) ==
  LET position == LayoutValues(g, node)[N("position")]
      Is(up) == LET v == LayoutValues(g, up) IN IF position = N("fixed") THEN LayoutHoldsAll(v) ELSE IF position = N("absolute") THEN LayoutHolds(v) ELSE \E i \in DOMAIN frags : frags[i].node = up /\ frags[i].k = "box"
      ups == SelectSeq(Tail(LayoutUps(g.s, node)), Is)
  IN IF LayoutUps(g.s, node) = <<>> THEN Null ELSE IF ups = <<>> THEN Null ELSE ups[1]
\* The offset transform of a box, or Absent.
RouteOf(g, frags, node, box, origin) ==
  LET path == LayoutValues(g, node)[N("offset-path")]
      v == [name \in RouteNames |-> RimValue(g, node, name)]
      words == SelectSeq(CssNoSpace(CssTokensOf(path)), LAMBDA one : one.t = "ident")
      word == IF words = <<>> THEN N("border-box") ELSE WebLower(words[1].v)
      holder == RouteHolder(g, frags, node)
      seen == [frags |-> frags] @@ g
      held == IF holder = Null THEN Absent ELSE RimBox(seen, holder, PathOrigin, word)
      border == RimBox(seen, holder, PathOrigin, N("border-box"))
      \* What scrolls in the containing block moves with its path.
      scrolls == SelectSeq(frags, LAMBDA one : one.node = holder /\ one.k = "box")
      scroll == IF scrolls = <<>> THEN <<0, 0>> ELSE scrolls[1].scroll
      \* No element makes the initial containing block, so a path without a size of its own starts at the box (mine).
      isLone == ShapeUrl(path) # <<>> \/ \E i \in DOMAIN CssTokensOf(path) : LET token == CssTokensOf(path)[i] IN token.t = "function" /\ WebLower(token.v) \in {N("path"), N("shape")}
      base == IF held = Absent THEN IF isLone THEN RimEdge(box) ELSE <<PosZero, PosZero, g.cx.icb[1], g.cx.icb[2]>> ELSE RimOut(held, [i \in 1..4 |-> LayoutNum(IF i = 1 THEN scroll[2] ELSE IF i = 2 THEN 0 - scroll[1] ELSE IF i = 3 THEN 0 - scroll[2] ELSE scroll[1])] \o <<>>)
      moved == MatrixMove(NumNeg(LayoutNum(scroll[1])), NumNeg(LayoutNum(scroll[2])), PosZero)
      edge == IF held = Absent THEN PathPieces(RimCorners(base, RimSquare)) ELSE PathMappedAll(moved, RimContour(seen, RimWhole(holder), border, RimPast(border, held)))
  IN IF path = N("none") THEN Absent ELSE RouteTurn(seen, node, v, RimEdge(box), base, origin, edge, LayoutValues(g, node)[N("-zoom")])
\* The fragments in a box with one for the box itself, whose padding box is given, for the paths that are in it.
RouteFramed(g, frags, node, box) ==
  LET v == LayoutValues(g, node)
      Side(kind, i) == LayoutOr(LayoutLength(N("left"), v[kind \o LayoutSides[i] \o (IF kind = N("border-") THEN N("-width") ELSE <<>>)], box[3] - box[1]), 0)
      border == [i \in 1..4 |-> Side(N("border-"), i)] \o <<>>
  IN IF g.turners = {} \/ node = Null THEN frags
     ELSE Append(frags, [node |-> node, k |-> "box", x |-> box[1] - border[4], y |-> box[2] - border[1], w |-> box[3] - box[1] + border[2] + border[4], h |-> box[4] - box[2] + border[1] + border[3], clip |-> <<>>, scroll |-> <<0, 0>>,
                       border |-> border, padding |-> [i \in 1..4 |-> Side(N("padding-"), i)] \o <<>>, margin |-> <<0, 0, 0, 0>>])
