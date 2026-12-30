
\* The areas of floats with a shape, which lines wrap around (CSS Shapes 1 §2 and §5). A contour is [edges, grow]: the edges of the
\* shape, as pairs of points from the corner of the float's margin box in pixels, and how far shape-margin takes them outward.
\* Only what is farthest towards the lines counts, so the edges of an image are those of each of its rows.
ContourGradients == CssLinearGradients \cup CssRadialGradients \cup CssConicGradients
ContourNoBox == <<PosZero, PosZero, PosZero, PosZero>>
ContourLoop(points) == [i \in DOMAIN points |-> <<points[i], points[(i % Len(points)) + 1]>>] \o <<>>
ContourOf(g, kid, w, h, base) ==
  LET tokens == CssNoSpace(CssTokensOf(kid.v[N("shape-outside")]))
      calls == SelectSeq(tokens, LAMBDA one : one.t \in {"function", "url"})
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      name == IF calls[1].t = "url" THEN N("url") ELSE WebLower(calls[1].v)
      isShape == name \in {N("inset"), N("xywh"), N("rect"), N("circle"), N("ellipse"), N("polygon"), N("path"), N("shape")}
      way == ModeWay(g.mode, N("horizontal-tb"))
      back == ModeWay(N("horizontal-tb"), g.mode)
      size == ModeSize(way, <<w, h>>)
      edges == ModeEdges(way, LayoutEdges(kid.v, base))
      Side(list, i) == LayoutNum(LayoutOr(list[i], 0))
      border == <<Side(edges.margin, 4), Side(edges.margin, 1), NumSub(LayoutNum(size[1]), Side(edges.margin, 2)), NumSub(LayoutNum(size[2]), Side(edges.margin, 3))>>
      Outs(word) ==
        LET Of(i) == CASE word = N("margin-box") -> Side(edges.margin, i)
                       [] word = N("half-border-box") -> NumNeg(NumMul(Side(edges.border, i), PathHalf))
                       [] word = N("padding-box") -> NumNeg(Side(edges.border, i))
                       [] word = N("content-box") -> NumNeg(NumAdd(Side(edges.border, i), Side(edges.padding, i)))
                       [] OTHER -> PosZero
        IN [i \in 1..4 |-> Of(i)] \o <<>>
      word == IF words = <<>> THEN N("margin-box") ELSE WebLower(words[1].v)
      drawn == IF calls = <<>> THEN ContourLoops(PathSubpaths(RimContour(g, kid.node, border, Outs(word))))
               ELSE IF isShape THEN ContourLoops(PathSubpaths(RimShape(calls[1], RimOut(border, Outs(word)), kid.v[N("-zoom")]).pieces))
               ELSE ContourImage(g, kid.node, calls[1], name, RimOut(border, Outs(N("content-box"))), IF way.isCrossed THEN 2 ELSE 1)
      Into(p) ==
        LET q == IF back.isCrossed THEN <<p[2], p[1]>> ELSE p
        IN <<IF back.a = 1 THEN q[1] ELSE NumSub(LayoutNum(w), q[1]), IF back.b = 1 THEN q[2] ELSE NumSub(LayoutNum(h), q[2])>>
      grow == LayoutNum(LayoutOr(LayoutLength(N("shape-margin"), RimValue(g, kid.node, N("shape-margin")), base), 0))
  IN IF kid.v[N("shape-outside")] = N("none") THEN Absent ELSE IF drawn = Absent THEN Absent
     ELSE [edges |-> [i \in DOMAIN drawn |-> <<Into(drawn[i][1]), Into(drawn[i][2])>>] \o <<>>, grow |-> grow]
ContourLoops(subpaths) == ConcatMap(subpaths, PathLoop)

\* How far to the right an edge that has grown reaches between two heights, or Absent. That's a concave function of the height, whose
\* greatest value is at the height of the edge's own farthest point.
ContourEdgeReach(edge, grow, top, bottom) ==
  LET one == edge[1]
      other == edge[2]
      isDown == ~NumLess(other[2], one[2])
      low == NumSub(IF isDown THEN one[2] ELSE other[2], grow)
      high == NumAdd(IF isDown THEN other[2] ELSE one[2], grow)
      far == IF NumLess(one[1], other[1]) THEN other ELSE one
      at == MathMin2(MathMax2(far[2], top), bottom)
      Disc(p) ==
        LET off == NumSub(at, p[2]) IN IF NumLess(grow, NumAbs(off)) THEN Absent ELSE NumAdd(p[1], MathSqrt(NumSub(NumMul(grow, grow), NumMul(off, off))))
      along == PathMinus(other, one)
      tall == NumAbs(along[2])
      out == NumDiv(grow, MathHypot(along))
      shift == <<NumMul(tall, out), NumMul(IF isDown THEN NumNeg(along[1]) ELSE along[1], out)>>
      share == NumDiv(NumSub(NumSub(at, shift[2]), one[2]), along[2])
      side == IF NumIsZero(tall) THEN Absent ELSE IF NumLess(share, PosZero) \/ NumLess(OneNum, share) THEN Absent ELSE NumAdd(NumAdd(one[1], shift[1]), NumMul(along[1], share))
      Most(p, q) == IF p = Absent THEN q ELSE IF q = Absent THEN p ELSE MathMax2(p, q)
  IN IF ~NumLess(low, high) \/ ~NumLess(low, bottom) \/ ~NumLess(top, high) THEN Absent ELSE Most(Most(Disc(one), Disc(other)), side)
\* The edge that a float's shape has for a line at y of a height h, or Absent where the shape isn't beside it.
ContourReach(float, y, h) ==
  LET top == LayoutNum(LayoutMax(y - float.y, 0))
      bottom == LayoutNum(LayoutMin(y + LayoutMax(h, 1) - float.y, float.h))
      isLeft == float.side = "left"
      Faced(p) == IF isLeft THEN p ELSE <<NumNeg(p[1]), p[2]>>
      Step(acc, edge) ==
        LET reach == ContourEdgeReach(<<Faced(edge[1]), Faced(edge[2])>>, float.contour.grow, top, bottom)
        IN IF reach = Absent THEN acc ELSE IF acc = Absent THEN reach ELSE MathMax2(acc, reach)
      reach == WebFold(Step, Absent, float.contour.edges)
      at == LayoutUnits(NumAdd(IF isLeft THEN reach ELSE NumNeg(reach), StrToNum(N("0.0078125"))))
  IN IF reach = Absent THEN Absent ELSE IF isLeft THEN IF at < 0 THEN Absent ELSE float.x + LayoutMin(at, float.w) ELSE IF at > float.w THEN Absent ELSE float.x + LayoutMax(at, 0)

\* The edges of an image's opaque parts in a box (CSS Shapes 1 §4), or Absent for one that didn't come. An axis of 2 is for lines that run down.
ContourImage(g, node, token, name, box, axis) ==
  LET size == RimSize(box)
      isSet == name \in {N("image-set"), N("-webkit-image-set")}
      best == DrawnBest(token)
      urls == DrawnIn(<<token>>)
      threshold == StrToNum(RimValue(g, node, N("shape-image-threshold")))
      sides == IF axis = 1 THEN size ELSE <<size[2], size[1]>>
      runs == IF name \in ContourGradients THEN ContourGradient(g, node, token, name, size, axis, threshold) ELSE IF urls = <<>> THEN Absent ELSE ContourPicture(g, urls[1].url, size, axis, threshold)
      Point(x, y) == IF axis = 1 THEN <<NumAdd(box[1], x), NumAdd(box[2], y)>> ELSE <<NumAdd(box[1], y), NumAdd(box[2], x)>>
      thick == NumDiv(sides[2], NumFromInt(runs.count))
      Edges(run) ==
        LET from == NumMul(NumFromInt(run.from), thick)
            to == NumMul(NumFromInt(run.to), thick)
        IN <<<<Point(run.span[1], from), Point(run.span[1], to)>>, <<Point(run.span[2], from), Point(run.span[2], to)>>>>
  IN IF isSet /\ best # <<>> THEN ContourImage(g, node, best[1], IF best[1].t = "url" THEN N("url") ELSE WebLower(best[1].v), box, axis)
     ELSE IF isSet THEN Absent
     ELSE IF name \notin ContourGradients \cup {N("url"), N("src")} THEN WebStopWhere("a page that shapes a float by this kind of image")
     ELSE IF ~NumLess(PosZero, size[1]) \/ ~NumLess(PosZero, size[2]) THEN <<>>
     ELSE IF runs = Absent THEN Absent ELSE ConcatMap(runs.list, Edges)
\* Joins the rows that have the same span, which is <<>> for a clear one, as [count, list] with each [span, from, to].
ContourRuns(count, Span(_)) ==
  LET Step(acc, i) ==
        LET span == Span(i)
            last == acc[Len(acc)]
            isSame == IF acc = <<>> THEN FALSE ELSE last.to = i - 1 /\ last.span = span
        IN IF span = <<>> THEN acc ELSE IF isSame THEN [acc EXCEPT ![Len(acc)].to = i] ELSE Append(acc, [span |-> span, from |-> i - 1, to |-> i])
  IN [count |-> count, list |-> WebFold(Step, <<>>, [i \in 1..count |-> i] \o <<>>)]
ContourSeek(row, i, step, least) == IF i < 1 \/ i > Len(row) THEN 0 ELSE IF row[i] > least THEN i ELSE ContourSeek(row, i + step, step, least)
ContourPicture(g, url, size, axis, threshold) ==
  LET answer == TallyPicture(g, url)
      data == ImageData(g.s, answer, url)
      Side(i) == IntegerMax(1, CanvasCeil(size[i]))
      picture == IF data.isVector THEN VectorPicture(g.s, [k |-> "vector", width |-> Side(1), height |-> Side(2), bytes |-> data.bytes, view |-> <<>>, params |-> <<>>], size, Side(1), Side(2), N("srgb")) ELSE PictureDecode(data.bytes)
      wide == picture.width
      high == picture.height
      pixels == CanvasPixels(picture, <<0, 0, wide, high>>, N("srgb"))
      Row(y) ==
        LET bytes == BlockBytes(picture.block, 4 * (y - 1) * wide, 4 * wide)
        IN IF picture.k = "octets" THEN [x \in 1..wide |-> bytes[4 * x]] \o <<>> ELSE [x \in 1..wide |-> CanvasOctet(pixels[(y - 1) * wide + x][4])] \o <<>>
      rows == [y \in 1..high |-> Row(y)] \o <<>>
      least == NumToInt(MathFloor(NumMul(threshold, CanvasByte)))
      along == IF axis = 1 THEN wide ELSE high
      pixel == NumDiv(size[axis], NumFromInt(along))
      Span(i) ==
        LET row == IF axis = 1 THEN rows[i] ELSE [y \in 1..high |-> rows[y][i]] \o <<>>
            first == ContourSeek(row, 1, 1, least)
        IN IF first = 0 THEN <<>> ELSE <<NumMul(NumFromInt(first - 1), pixel), NumMul(NumFromInt(ContourSeek(row, along, 0 - 1, least)), pixel)>>
  IN IF answer = Absent THEN Absent ELSE IF data = Absent THEN Absent ELSE ContourRuns(IF axis = 1 THEN high ELSE wide, Span)

\* The stops of a gradient as [at, alpha], where a hint has no alpha (CSS Images 4 §3.5.3). Place gives a position as a part of the gradient's line.
ContourStops(groups, ink, Place(_)) ==
  LET Of(group) ==
        LET colors == {i \in DOMAIN group : CssColorAt(group, i) # Absent}
            i == CHOOSE i \in colors : TRUE
            color == CssColorOfText(CssRawText(<<group[i]>>), (CssChannelKey(N("currentcolor")) :> ink) @@ CssAbsolute)
            alpha == IF colors = {} THEN Absent ELSE IF color = Absent THEN OneNum ELSE IF color.alpha = Absent THEN PosZero ELSE color.alpha
            places == IF colors = {} THEN group ELSE SubSeq(group, 1, i - 1) \o SubSeq(group, i + 1, Len(group))
        IN IF places = <<>> THEN <<[at |-> Absent, alpha |-> alpha]>> ELSE [k \in DOMAIN places |-> [at |-> Place(places[k]), alpha |-> alpha]] \o <<>>
      given == ConcatMap(groups, Of)
      size == Len(given)
      ended == [i \in DOMAIN given |-> IF given[i].at # Absent THEN given[i] ELSE IF i = 1 THEN [given[i] EXCEPT !.at = PosZero] ELSE IF i = size THEN [given[i] EXCEPT !.at = OneNum] ELSE given[i]] \o <<>>
      Rise(acc, one) == IF one.at = Absent \/ acc = <<>> THEN [list |-> Append(IF acc = <<>> THEN <<>> ELSE acc.list, one), most |-> IF acc = <<>> THEN one.at ELSE acc.most] ELSE LET most == MathMax2(acc.most, one.at) IN [list |-> Append(acc.list, [one EXCEPT !.at = most]), most |-> most]
      risen == WebFold(Rise, <<>>, ended).list
      known == {i \in DOMAIN risen : risen[i].at # Absent}
      Between(i) ==
        LET low == CHOOSE k \in known : k < i /\ \A other \in known : other < i => other <= k
            high == CHOOSE k \in known : k > i /\ \A other \in known : other > i => other >= k
        IN NumAdd(risen[low].at, NumMul(NumSub(risen[high].at, risen[low].at), NumDiv(NumFromInt(i - low), NumFromInt(high - low))))
  IN [i \in DOMAIN risen |-> IF i \in known THEN risen[i] ELSE [risen[i] EXCEPT !.at = Between(i)]] \o <<>>
\* Where a gradient's line is more opaque than the threshold, as pairs of places from start to end.
ContourOpen(stops, threshold, isRepeating, start, end) ==
  LET solid == SelectSeq([i \in DOMAIN stops |-> i] \o <<>>, LAMBDA i : stops[i].alpha # Absent)
      first == stops[1]
      last == stops[Len(stops)]
      Over(alpha) == NumLess(threshold, alpha)
      Piece(k) ==
        LET one == stops[solid[k]]
            other == stops[solid[k + 1]]
            length == NumSub(other.at, one.at)
            share == NumDiv(NumSub(one.alpha, threshold), NumSub(one.alpha, other.alpha))
            hint == IF solid[k + 1] = solid[k] + 1 THEN PathHalf ELSE NumDiv(NumSub(stops[solid[k] + 1].at, one.at), length)
            cut == NumAdd(one.at, NumMul(length, IF hint = PathHalf THEN share ELSE NumExponentiate(share, NumDiv(MathLogarithm("log", hint), MathLogarithm("log", PathHalf)))))
        IN IF NumIsZero(length) THEN <<>> ELSE IF Over(one.alpha) THEN IF Over(other.alpha) THEN <<<<one.at, other.at>>>> ELSE <<<<one.at, cut>>>> ELSE IF Over(other.alpha) THEN <<<<cut, other.at>>>> ELSE <<>>
      inner == ConcatMap([k \in 1..(Len(solid) - 1) |-> k] \o <<>>, Piece)
      period == NumSub(last.at, first.at)
      Turn(at) == NumToInt(MathFloor(NumDiv(NumSub(at, first.at), period)))
      turns == [i \in 1..(Turn(end) - Turn(start) + 1) |-> NumMul(NumFromInt(Turn(start) + i - 1), period)] \o <<>>
  IN IF isRepeating /\ NumIsZero(period) THEN IF Over(last.alpha) THEN <<<<NumNeg(PosInf), PosInf>>>> ELSE <<>>
     ELSE IF isRepeating THEN ConcatMap(turns, LAMBDA by : [i \in DOMAIN inner |-> <<NumAdd(inner[i][1], by), NumAdd(inner[i][2], by)>>] \o <<>>)
     ELSE (IF Over(first.alpha) THEN <<<<NumNeg(PosInf), first.at>>>> ELSE <<>>) \o inner \o (IF Over(last.alpha) THEN <<<<last.at, PosInf>>>> ELSE <<>>)
\* The spans of a gradient's rows (CSS Images 4 §3.1 to §3.4), which are computed from its shape but for a conic one's, whose pixels are read.
ContourGradient(g, node, token, name, size, axis, threshold) ==
  LET list == CssCommas(token.args)
      groups == [i \in DOMAIN list |-> CssNoSpace(list[i])] \o <<>>
      isLed == ~\E i \in DOMAIN groups[1] : CssColorAt(groups[1], i) # Absent
      lead == IF isLed THEN SubSeq(groups[1], 1, RimAt(groups[1], N("in")) - 1) ELSE <<>>
      at == RimAt(lead, <<97, 116>>)
      form == SubSeq(lead, 1, at - 1)
      kind == IF name \in CssLinearGradients THEN "linear" ELSE IF name \in CssRadialGradients THEN "radial" ELSE "conic"
      isRepeating == FetchStarts(name, N("repeating-"))
      center == IF at > Len(lead) THEN PathTimes(size, PathHalf) ELSE RimPlace(SubSeq(lead, at + 1, Len(lead)), size)
      IsSaid(word) == RimAt(form, word) <= Len(form)
      angle == MatrixRadians(MatrixAngle(form[Len(form)]))
      toward == <<IF IsSaid(N("left")) THEN NumNeg(OneNum) ELSE IF IsSaid(N("right")) THEN OneNum ELSE PosZero, IF IsSaid(N("top")) THEN NumNeg(OneNum) ELSE IF IsSaid(N("bottom")) THEN OneNum ELSE PosZero>>
      slant == <<NumMul(toward[1], size[2]), NumMul(toward[2], size[1])>>
      isCornered == ~NumIsZero(toward[1]) /\ ~NumIsZero(toward[2])
      way == IF form = <<>> THEN <<PosZero, OneNum>> ELSE IF form[1].t # "ident" THEN <<MathSin(angle), NumNeg(MathCos(angle))>> ELSE IF isCornered THEN PathTimes(slant, NumDiv(OneNum, MathHypot(slant))) ELSE toward
      length == NumAdd(NumAbs(NumMul(size[1], way[1])), NumAbs(NumMul(size[2], way[2])))
      sizes == SelectSeq(form, LAMBDA one : ~(one.t = "ident" /\ (IF one.t = "ident" THEN WebLower(one.v) \in {N("circle"), N("ellipse")} ELSE FALSE)))
      asked == IF sizes = <<>> THEN N("farthest-corner") ELSE IF sizes[1].t = "ident" THEN WebLower(sizes[1].v) ELSE <<>>
      isCircle == IsSaid(N("circle")) \/ (asked = <<>> /\ Len(sizes) = 1)
      Radius(i) == MathMax2(StrToNum(N("1e-5")), IF asked = <<>> THEN RimLength(sizes[IF isCircle THEN 1 ELSE i], size[i]) ELSE RimReach(asked, isCircle, center, size, i))
      radii == <<Radius(1), Radius(2)>>
      Place(one) ==
        CASE kind = "linear" -> NumDiv(RimLength(one, length), length)
          [] kind = "radial" -> NumDiv(RimLength(one, radii[1]), radii[1])
          [] one.t = "percentage" -> NumDiv(StrToNum(one.raw), NumFromInt(100))
          [] OTHER -> LET turn == MatrixAngle(one) IN IF turn = Absent THEN WebStopWhere("a page that shapes a float by a conic gradient with this position") ELSE NumDiv(turn, NumFromInt(360))
      ink == CssColorOfText(RimValue(g, node, N("color")), CssAbsolute)
      stops == ContourStops(IF isLed THEN Tail(groups) ELSE groups, ink, Place)
      Swap(p) == IF axis = 1 THEN p ELSE <<p[2], p[1]>>
      sides == Swap(size)
      middle == Swap(IF kind = "linear" THEN PathTimes(size, PathHalf) ELSE center)
      slope == Swap(way)
      round == Swap(radii)
      reach == MathHypot(<<NumDiv(MathMax2(NumAbs(middle[1]), NumAbs(NumSub(sides[1], middle[1]))), round[1]), NumDiv(MathMax2(NumAbs(middle[2]), NumAbs(NumSub(sides[2], middle[2]))), round[2])>>)
      open == ContourOpen(stops, threshold, isRepeating, PosZero, IF kind = "radial" THEN reach ELSE OneNum)
      isFlat == kind = "linear" /\ NumLess(NumAbs(slope[2]), StrToNum(N("1e-9")))
      isLevel == kind = "linear" /\ NumLess(NumAbs(slope[1]), StrToNum(N("1e-9")))
      count == IF isFlat THEN 1 ELSE IntegerMax(1, CanvasCeil(sides[2]))
      columns == IntegerMax(1, CanvasCeil(sides[1]))
      start == IF form = <<>> THEN PosZero ELSE NumDiv(MatrixAngle(form[Len(form)]), NumFromInt(360))
      Middle(i, axisSide, n) == NumMul(NumSub(NumFromInt(i), PathHalf), NumDiv(axisSide, NumFromInt(n)))
      \* Whether a conic gradient's pixel is opaque.
      Opaque(x, y) ==
        LET p == Swap(<<NumSub(x, middle[1]), NumSub(y, middle[2])>>)
            turn == NumSub(NumDiv(MathAtan2(p[1], NumNeg(p[2])), NumMul(NumFromInt(2), MatrixPi)), start)
            part == NumSub(turn, MathFloor(turn))
        IN \E i \in DOMAIN open : ~NumLess(part, open[i][1]) /\ NumLess(part, open[i][2])
      Span(i) ==
        LET y == Middle(i, sides[2], count)
            off == NumSub(y, middle[2])
            up == NumDiv(off, round[2])
            Across(t) == NumAdd(middle[1], NumDiv(NumSub(NumMul(NumSub(t, PathHalf), length), NumMul(off, slope[2])), slope[1]))
            level == NumAdd(NumDiv(NumMul(off, slope[2]), length), PathHalf)
            Out(t) == NumMul(round[1], MathSqrt(MathMax2(PosZero, NumSub(NumMul(MathMax2(PosZero, t), MathMax2(PosZero, t)), NumMul(up, up)))))
            Ranges(pair) ==
              CASE isLevel -> IF ~NumLess(level, pair[1]) /\ NumLess(level, pair[2]) THEN <<<<PosZero, sides[1]>>>> ELSE <<>>
                [] kind = "linear" -> IF NumLess(slope[1], PosZero) THEN <<<<Across(pair[2]), Across(pair[1])>>>> ELSE <<<<Across(pair[1]), Across(pair[2])>>>>
                [] OTHER -> <<<<NumSub(middle[1], Out(pair[2])), NumSub(middle[1], Out(pair[1]))>>, <<NumAdd(middle[1], Out(pair[1])), NumAdd(middle[1], Out(pair[2]))>>>>
            ranges == ConcatMap(open, Ranges)
            Join(acc, range) ==
              LET low == MathMax2(PosZero, range[1])
                  high == MathMin2(sides[1], range[2])
              IN IF ~NumLess(low, high) THEN acc ELSE IF acc = <<>> THEN <<low, high>> ELSE <<MathMin2(acc[1], low), MathMax2(acc[2], high)>>
            row == [x \in 1..columns |-> IF Opaque(Middle(x, sides[1], columns), y) THEN 1 ELSE 0] \o <<>>
            first == ContourSeek(row, 1, 1, 0)
            pixel == NumDiv(sides[1], NumFromInt(columns))
        IN IF kind # "conic" THEN WebFold(Join, <<>>, ranges) ELSE IF first = 0 THEN <<>> ELSE <<NumMul(NumFromInt(first - 1), pixel), NumMul(NumFromInt(ContourSeek(row, columns, 0 - 1, 0)), pixel)>>
  IN ContourRuns(count, Span)
