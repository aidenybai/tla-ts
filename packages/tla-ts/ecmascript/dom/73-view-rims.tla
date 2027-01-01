
\* The curved edges and clipping shapes that bound where an element is hit (CSS Borders 4, corner clipping and border shapes,
\* and CSS Masking 1, the clip-path property). Boxes are <<left, top, right, bottom>> and points <<x, y>>, in pixels. The
\* agent's hasRims says whether any style may round or shape a border.
RimRadiusNames == <<N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"), N("border-bottom-left-radius")>>
RimCornerNames == <<N("corner-top-left-shape"), N("corner-top-right-shape"), N("corner-bottom-right-shape"), N("corner-bottom-left-shape")>>
RimNames == Range(RimRadiusNames) \cup {N("border-start-start-radius"), N("border-start-end-radius"), N("border-end-start-radius"), N("border-end-end-radius"), N("border-shape")}
RimNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasRims THEN s ELSE SetWebState(s, [hasRims |-> TRUE])
RimIsInText(units) == \E part \in {N("-radius"), N("corner"), N("border-shape")} : FetchFind(units, part, 1) # 0
RimPlain(g, node, name) ==
  LET target == LayoutTarget(node)
      raw == CssComputed(g.s, g.cx, target, name)
  IN IF CssNeedsInk(name, raw) THEN CssInkSettled(name, raw, PseudoInk(g.s, g.cx, IF name = N("color") THEN CssParentOf(g.s, target) ELSE target)) ELSE raw
RimZoomed(g, node, text) == LET zoom == LayoutValues(g, node)[N("-zoom")] IN IF zoom = OneNum THEN text ELSE LayoutZoomed(text, zoom)
RimValue(g, node, name) == RimZoomed(g, node, RimPlain(g, node, name))
\* A value of a box whose color in its line is another than its element's.
RimWorn(g, node, name, color) ==
  LET raw == CssComputed(g.s, g.cx, LayoutTarget(node), name) IN RimZoomed(g, node, IF CssNeedsInk(name, raw) THEN CssInkSettled(name, raw, CssColorOfText(color, CssAbsolute)) ELSE raw)
RimLength(token, base) == LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(<<token>>), LayoutUnits(base)), 0))
RimSize(box) == <<NumSub(box[3], box[1]), NumSub(box[4], box[2])>>
RimIsInside(box, p) == ~NumLess(p[1], box[1]) /\ NumLess(p[1], box[3]) /\ ~NumLess(p[2], box[2]) /\ NumLess(p[2], box[4])
RimOut(box, outs) == <<NumSub(box[1], outs[4]), NumSub(box[2], outs[1]), NumAdd(box[3], outs[2]), NumAdd(box[4], outs[3])>>

\* Four corners from the top left one clockwise, as <<across, down>>.
RimFitted(pairs, size, curves) ==
  LET Ratio(side, one, other) == LET sum == NumAdd(one, other) IN IF NumLess(side, sum) THEN NumDiv(side, sum) ELSE OneNum
      Across(i) == IF NumLess(curves[i], PosZero) \/ NumLess(curves[i + 2], PosZero) THEN RimApart(size, pairs[i], pairs[i + 2], RimFlatness(curves[i]), RimFlatness(curves[i + 2])) ELSE OneNum
      sides == MathMin2(MathMin2(Ratio(size[1], pairs[1][1], pairs[2][1]), Ratio(size[1], pairs[4][1], pairs[3][1])), MathMin2(Ratio(size[2], pairs[1][2], pairs[4][2]), Ratio(size[2], pairs[2][2], pairs[3][2])))
      least == MathMin2(sides, MathMin2(Across(1), Across(2)))
  IN IF least = OneNum THEN pairs ELSE [i \in 1..4 |-> PathTimes(pairs[i], least)] \o <<>>
\* How far a box reaches past another one's edge on each side, from the top one clockwise.
RimPast(edge, box) == <<NumSub(edge[2], box[2]), NumSub(box[3], edge[3]), NumSub(box[4], edge[4]), NumSub(edge[1], box[1])>>
\* How much of the radii keeps the corners at both ends of a diagonal apart (CSS Borders 4 §3.9.5): the largest factor for which a line along
\* a side or a hull's slope still separates their hulls. A hull is its corner's rectangle without a triangle whose sides have the part flat.
RimApart(size, one, other, flat, far) ==
  LET Whole(x, y) == NumAdd(NumMul(size[1], x), NumMul(size[2], y))
      Most(pair, part, x, y) ==
        LET across == NumMul(pair[1], x)
            down == NumMul(pair[2], y)
        IN MathMax2(NumAdd(across, NumMul(down, part)), NumAdd(NumMul(across, part), down))
      Along(x, y) == NumDiv(Whole(x, y), NumAdd(Most(one, flat, x, y), Most(other, far, x, y)))
  IN IF \E n \in {one[1], one[2], other[1], other[2]} : NumIsZero(n) THEN OneNum
     ELSE MathMax2(MathMax2(Along(OneNum, PosZero), Along(PosZero, OneNum)), MathMax2(Along(one[2], one[1]), Along(other[2], other[1])))
RimFlatness(curve) ==
  LET far == NumExponentiate(PathHalf, NumDiv(OneNum, NumExponentiate(NumFromInt(2), NumAbs(curve)))) IN
  IF ~NumLess(curve, PosZero) THEN PosZero ELSE IF NumIsFinite(curve) THEN NumSub(NumMul(NumFromInt(2), far), OneNum) ELSE OneNum
RimSquare == <<<<PosZero, PosZero>>, <<PosZero, PosZero>>, <<PosZero, PosZero>>, <<PosZero, PosZero>>>>
\* The radii of a fragment's corners, which are those of the whole box, without the corners where the box goes on in another fragment.
RimRadii(g, frag, room) ==
  LET isLevel == LayoutValues(g, frag.node)[N("writing-mode")] = N("horizontal-tb")
      \* The axis along which the box is cut, and how large all of it is there.
      axis == IF (frag.k = "inline") = isLevel THEN 1 ELSE 2
      whole == IF frag.k = "inline" THEN LayoutSum(LET all == RimFrags(g, frag.node) IN [i \in DOMAIN all |-> IF axis = 1 THEN all[i].w ELSE all[i].h] \o <<>>) ELSE frag.piece[2]
      cuts == RimCuts(g, frag)
      size == IF cuts = {} THEN room ELSE [room EXCEPT ![axis] = LayoutNum(whole)]
      Pair(name) ==
        LET parts == CssNoSpace(CssTokensOf(RimValue(g, frag.node, name)))
        IN <<MathMax2(PosZero, RimLength(parts[1], size[1])), MathMax2(PosZero, RimLength(parts[Len(parts)], size[2]))>>
      pairs == [i \in 1..4 |-> Pair(RimRadiusNames[i])] \o <<>>
      fitted == RimFitted(pairs, size, RimCurves(g, frag.node))
  IN IF pairs = RimSquare THEN pairs ELSE IF cuts = {} THEN fitted ELSE [i \in 1..4 |-> IF Range(<<<<1, 4>>, <<1, 2>>, <<3, 2>>, <<3, 4>>>>[i]) \cap cuts = {} THEN fitted[i] ELSE <<PosZero, PosZero>>] \o <<>>
\* The radii of an edge that's outside of a border's by outs, or inside of it by negative ones.
RimGrown(pairs, size, outs) ==
  LET Cube(n) == NumMul(n, NumMul(n, n))
      Side(radius, out, coverage) ==
        IF ~NumLess(PosZero, out) THEN MathMax2(PosZero, NumAdd(radius, out)) ELSE IF NumLess(out, radius) \/ NumLess(OneNum, coverage) THEN NumAdd(radius, out)
        ELSE NumAdd(radius, NumMul(out, NumSub(OneNum, NumMul(Cube(NumSub(OneNum, NumDiv(radius, out))), NumSub(OneNum, Cube(coverage))))))
      Corner(i) ==
        LET pair == pairs[i]
            coverage == NumMul(NumFromInt(2), MathMin2(NumDiv(pair[1], size[1]), NumDiv(pair[2], size[2])))
        IN IF NumIsZero(pair[1]) \/ NumIsZero(pair[2]) THEN pair ELSE <<Side(pair[1], outs[IF i \in {1, 4} THEN 4 ELSE 2], coverage), Side(pair[2], outs[IF i <= 2 THEN 1 ELSE 3], coverage)>>
  IN [i \in 1..4 |-> Corner(i)] \o <<>>
\* Whether the radii at the first of some edges, less how far the others are in it, are those at the others.
RimIsNested(pairs, size, edges) ==
  LET first == RimGrown(pairs, size, edges[1])
      Fits(outs, corner, axis) ==
        LET side == IF axis = 1 THEN IF corner \in {1, 4} THEN 4 ELSE 2 ELSE IF corner <= 2 THEN 1 ELSE 3
            inner == MathMax2(PosZero, NumSub(first[corner][axis], NumSub(edges[1][side], outs[side])))
        IN NumLess(NumAbs(NumSub(RimGrown(pairs, size, outs)[corner][axis], inner)), NumDiv(OneNum, NumFromInt(64)))
      IsSquare(corner) == NumIsZero(pairs[corner][1]) \/ NumIsZero(pairs[corner][2])
  IN \A corner \in 1..4 : IsSquare(corner) \/ \A outs \in Range(edges) : Fits(outs, corner, 1) /\ Fits(outs, corner, 2)
\* The parameter of a corner's superellipse.
RimCurve(text) ==
  LET token == CssTokensOf(text)[1]
      word == WebLower(token.v)
      given == CssNoSpace(token.args)[1]
      infinite == IF given.t = "ident" THEN WebLower(given.v) ELSE <<>>
  IN CASE token.t = "function" -> IF infinite = N("infinity") THEN PosInf ELSE IF infinite = N("-infinity") THEN NumNeg(PosInf) ELSE LET n == MatrixFactor(given) IN IF n = Absent THEN OneNum ELSE n
       [] word = N("squircle") -> NumFromInt(2) [] word = N("square") -> PosInf [] word = N("bevel") -> PosZero
       [] word = N("scoop") -> NumNeg(OneNum) [] word = N("notch") -> NumNeg(PosInf) [] OTHER -> OneNum
RimIsRounded(box, pairs, curves, p) ==
  LET Corner(i) ==
        LET pair == pairs[i]
            across == NumDiv(IF i \in {1, 4} THEN NumSub(p[1], box[1]) ELSE NumSub(box[3], p[1]), pair[1])
            down == NumDiv(IF i <= 2 THEN NumSub(p[2], box[2]) ELSE NumSub(box[4], p[2]), pair[2])
            power == NumExponentiate(NumFromInt(2), NumAbs(curves[i]))
            Sum(x, y) == NumAdd(NumExponentiate(MathMax2(PosZero, x), power), NumExponentiate(MathMax2(PosZero, y), power))
        IN IF NumIsZero(pair[1]) \/ NumIsZero(pair[2]) THEN TRUE ELSE IF ~NumLess(across, OneNum) \/ ~NumLess(down, OneNum) THEN TRUE
           ELSE IF ~NumIsFinite(curves[i]) THEN NumLess(PosZero, curves[i])
           ELSE IF NumLess(curves[i], PosZero) THEN ~NumLess(Sum(across, down), OneNum) ELSE ~NumLess(OneNum, Sum(NumSub(OneNum, across), NumSub(OneNum, down)))
  IN RimIsInside(box, p) /\ \A i \in 1..4 : Corner(i)

\* The curve of a corner whose edges are inset from the border's (CSS Borders 4, computing a contoured path). Points are <<u, v>> from the new
\* corner along the edge where the curve starts and the one where it ends, and only the part of the curve inside of both edges is kept.
RimMeet(p, d, axis) == IF NumIsZero(d[axis]) THEN p ELSE PathAdd(p, PathTimes(d, NumNeg(NumDiv(p[axis], d[axis]))))
RimKept(points, axis) ==
  LET Step(acc, i) ==
        LET p == points[i]
            was == points[i - 1]
            isIn == ~NumLess(p[axis], PosZero)
            isCut == IF i = 1 THEN FALSE ELSE isIn # ~NumLess(was[axis], PosZero)
            cut == IF isCut THEN <<PathMix(was, p, NumDiv(was[axis], NumSub(was[axis], p[axis])))>> ELSE <<>>
        IN acc \o cut \o (IF isIn THEN <<p>> ELSE <<>>)
  IN WebFold(Step, <<>>, [i \in DOMAIN points |-> i] \o <<>>)
RimBend(startRadius, endRadius, startInset, endInset, curve) ==
  LET two == NumFromInt(2)
      power == NumExponentiate(two, NumAbs(curve))
      far == NumExponentiate(PathHalf, NumDiv(OneNum, power))
      isConcave == NumLess(curve, PosZero)
      half == IF ~isConcave THEN far ELSE IF NumIsFinite(curve) THEN NumSub(OneNum, far) ELSE PosZero
      control == MathMin2(OneNum, MathMax2(PosZero, NumSub(NumDiv(half, NumSub(MathSqrt(two), OneNum)), MathSqrt(PathHalf))))
      off == MathMin2(endRadius, MathMax2(NumNeg(startRadius), NumSub(endInset, startInset)))
      isGone == ~NumLess(PosZero, curve) /\ (NumEqual(off, endRadius) \/ NumEqual(off, NumNeg(startRadius)))
      root == MathSqrt(NumSub(NumAdd(NumMul(startRadius, startRadius), NumMul(endRadius, endRadius)), NumMul(off, off)))
      along == NumMul(endRadius, NumAdd(NumMul(endRadius, off), NumMul(startRadius, root)))
      down == NumMul(startRadius, NumSub(NumMul(endRadius, root), NumMul(startRadius, off)))
      bevel == NumDiv(down, NumAdd(down, along))
      startControl == IF NumIsZero(off) THEN control ELSE IF isConcave THEN NumMul(bevel, NumMul(two, control)) ELSE NumSub(OneNum, NumMul(NumSub(OneNum, bevel), NumMul(two, NumSub(OneNum, control))))
      endControl == NumSub(NumMul(two, control), startControl)
      Unit(p) == LET size == MathHypot(p) IN IF NumIsZero(size) THEN p ELSE PathTimes(p, NumDiv(OneNum, size))
      startNormal == Unit(<<NumMul(NumSub(OneNum, startControl), startRadius), NumMul(startControl, endRadius)>>)
      endNormal == Unit(<<NumMul(endControl, startRadius), NumMul(NumSub(OneNum, endControl), endRadius)>>)
      moved == PathAdd(<<NumSub(endRadius, endInset), NumNeg(startInset)>>, PathTimes(startNormal, startInset))
      shifted == PathAdd(<<NumNeg(endInset), NumSub(startRadius, startInset)>>, PathTimes(endNormal, endInset))
      startTangent == <<startNormal[2], NumNeg(startNormal[1])>>
      endTangent == <<endNormal[2], NumNeg(endNormal[1])>>
      miterStart == IF NumLess(startInset, PosZero) THEN RimMeet(moved, startTangent, 2) ELSE moved
      miterEnd == IF NumLess(endInset, PosZero) THEN RimMeet(shifted, endTangent, 1) ELSE shifted
      start == IF isConcave THEN moved ELSE miterStart
      end == IF isConcave THEN shifted ELSE miterEnd
      outer == <<end[1], start[2]>>
      center == <<start[1], end[2]>>
      \* Where the line through two points meets another one, as a part of the way between them.
      Cross(p, d, q, e) == NumDiv(PathCross(PathMinus(q, p), e), PathCross(d, e))
      Meets(p, to, q, e) == LET part == Cross(p, PathMinus(to, p), q, e) IN IF ~NumIsFinite(part) THEN Absent ELSE IF NumLess(part, PosZero) \/ NumLess(OneNum, part) THEN Absent ELSE PathMix(p, to, part)
      isOut == isConcave /\ NumLess(startInset, PosZero) /\ NumLess(endInset, PosZero)
      first == IF NumLess(NumNeg(endInset), startRadius) THEN Absent ELSE Meets(miterStart, start, miterEnd, PathMinus(end, miterEnd))
      met == IF ~isOut THEN Absent ELSE IF first # Absent THEN first ELSE IF NumLess(NumNeg(startInset), endRadius) THEN Absent ELSE Meets(miterEnd, end, miterStart, PathMinus(start, miterStart))
      tangents == Cross(start, startTangent, end, endTangent)
      middle == IF NumIsFinite(tangents) THEN PathAdd(start, PathTimes(startTangent, tangents)) ELSE start
      Point(x, y, from) == PathAdd(from, PathAdd(PathTimes(PathMinus(end, from), x), PathTimes(PathMinus(start, from), y)))
      count == IntegerMin(64, IntegerMax(4, NumToInt(MathCeil(MathSqrt(NumMul(NumFromInt(32), MathMax2(startRadius, endRadius)))))))
      isWide == ~NumLess(NumNeg(OneNum), curve) \/ NumLess(PosZero, curve)
      Curved(i) ==
        LET sine == MathSin(NumDiv(NumMul(MatrixPi, NumFromInt(i)), NumFromInt(2 * count)))
            part == IF i = count THEN OneNum ELSE NumMul(sine, sine)
            rest == NumSub(OneNum, part)
        IN IF isWide THEN Point(NumExponentiate(part, NumDiv(OneNum, power)), NumExponentiate(rest, NumDiv(OneNum, power)), IF isConcave THEN outer ELSE center)
           ELSE Point(NumSub(OneNum, MathSqrt(rest)), NumSub(OneNum, MathSqrt(part)), middle)
      between == CASE met # Absent -> <<met>> [] ~NumIsFinite(curve) -> <<center>> [] NumIsZero(curve) -> <<>> [] OTHER -> [i \in 1..(count + 1) |-> Curved(i - 1)] \o <<>>
      kept == RimKept(RimKept(<<miterStart>> \o between \o <<miterEnd>>, 1), 2)
  IN IF NumIsZero(startRadius) \/ NumIsZero(endRadius) THEN <<PathOrigin>> ELSE IF curve = PosInf \/ isGone \/ kept = <<>> THEN <<PathOrigin>> ELSE kept
RimFlat == <<PosZero, PosZero, PosZero, PosZero>>
RimAllRound == <<OneNum, OneNum, OneNum, OneNum>>
\* The points of a border's contour at an edge that's outside of it by outs, clockwise. An edge winds once around what's in it, and less often
\* around what a corner cuts out of it, also where corners meet.
RimOutline(border, pairs, curves, outs) ==
  LET box == RimOut(border, outs)
      grown == RimGrown(pairs, RimSize(border), outs)
      Corner(i) ==
        LET across == NumSub(pairs[i][1], grown[i][1])
            down == NumSub(pairs[i][2], grown[i][2])
            isLevel == i \in {1, 3}
            points == IF isLevel THEN RimBend(pairs[i][1], pairs[i][2], across, down, curves[i]) ELSE RimBend(pairs[i][2], pairs[i][1], down, across, curves[i])
            \* A curve starts on the edge before its corner, clockwise.
            Place(p) ==
              LET x == IF isLevel THEN p[2] ELSE p[1]
                  y == IF isLevel THEN p[1] ELSE p[2]
              IN <<IF i \in {1, 4} THEN NumAdd(box[1], x) ELSE NumSub(box[3], x), IF i <= 2 THEN NumAdd(box[2], y) ELSE NumSub(box[4], y)>>
        IN [k \in DOMAIN points |-> Place(points[k])] \o <<>>
  IN ConcatMap(<<2, 3, 4, 1>>, Corner)
RimCurves(g, node) == [i \in 1..4 |-> RimCurve(CssComputed(g.s, g.cx, LayoutTarget(node), RimCornerNames[i]))] \o <<>>
RimIsRound(pairs, curves) == \A i \in 1..4 : curves[i] = OneNum \/ NumIsZero(pairs[i][1]) \/ NumIsZero(pairs[i][2])
\* The contour of a fragment's border at an edge, from the end of the top left corner on.
RimContour(g, frag, border, outs) ==
  LET size == RimSize(border)
      pairs == RimRadii(g, frag, size)
      curves == RimCurves(g, frag.node)
      points == RimOutline(border, pairs, curves, outs)
  IN PathPieces(IF pairs = RimSquare THEN RimCorners(RimOut(border, outs), RimSquare) ELSE IF RimIsRound(pairs, curves) THEN RimCorners(RimOut(border, outs), RimGrown(pairs, size, outs))
                ELSE <<RimMove(points[Len(points)])>> \o [i \in DOMAIN points |-> RimLine(points[i])] \o <<RimClose>>)

\* The boxes that a shape can refer to. A node's own fragments are those of its box, or of an inline box on each line.
RimFrags(g, node) == SelectSeq(g.frags, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
RimEdge(frag) == <<LayoutNum(frag.x), LayoutNum(frag.y), LayoutNum(frag.x + frag.w), LayoutNum(frag.y + frag.h)>>
\* The sides where a fragment goes on in another one (CSS Fragmentation 3 §5.4).
RimCuts(got, frag) ==
  LET v == LayoutValues(got, frag.node)
      way == v[N("writing-mode")]
      isAcross == way = N("horizontal-tb")
      size == IF isAcross THEN frag.h ELSE frag.w
      Cut(isCut, side) == IF isCut THEN {side} ELSE {}
  IN CASE frag.k = "inline" -> Cut(~frag.ends[1], IF isAcross THEN 4 ELSE IF way = N("sideways-lr") THEN 3 ELSE 1) \cup Cut(~frag.ends[2], IF isAcross THEN 2 ELSE IF way = N("sideways-lr") THEN 1 ELSE 3)
       [] "piece" \notin DOMAIN frag -> {}
       [] v[N("box-decoration-break")] = N("clone") -> {}
       [] OTHER -> LET isLeft == way \in {N("vertical-lr"), N("sideways-lr")} IN Cut(frag.piece[1] > 0, IF isAcross THEN 1 ELSE IF isLeft THEN 4 ELSE 2) \cup Cut(frag.piece[1] + size < frag.piece[2], IF isAcross THEN 3 ELSE IF isLeft THEN 2 ELSE 4)
\* All of the box that a cut fragment is a piece of, from the corner of the fragment, or Absent. The lines of an inline box stand in a row.
RimUncut(got, frag) ==
  LET v == LayoutValues(got, frag.node)
      way == v[N("writing-mode")]
      all == RimFrags(got, frag.node)
      at == CHOOSE i \in DOMAIN all : all[i].x = frag.x /\ all[i].y = frag.y
      isInline == frag.k = "inline"
      isAcross == isInline = (way = N("horizontal-tb"))
      Size(one) == IF isAcross THEN one.w ELSE one.h
      Before == LayoutSum([i \in 1..(at - 1) |-> Size(all[i])] \o <<>>)
      whole == IF isInline THEN LayoutSum([i \in DOMAIN all |-> Size(all[i])] \o <<>>) ELSE frag.piece[2]
      from == IF isInline THEN Before ELSE frag.piece[1]
      \* A box starts at the right or at the bottom where its lines or its blocks run that way.
      isBack == IF isInline THEN (v[N("direction")] = N("rtl")) # (way = N("sideways-lr")) ELSE way \in {N("vertical-rl"), N("sideways-rl")}
      start == IF isBack THEN Size(frag) + from - whole ELSE 0 - from
      Most(i) == WebFold(LAMBDA acc, one : LayoutMax(acc, one.border[i]), 0, SelectSeq(all, LAMBDA one : one.k = "box"))
      edges == IF isInline THEN LayoutOwnEdges(v, 0) ELSE [border |-> <<Most(1), Most(2), Most(3), Most(4)>>, padding |-> frag.padding]
  IN IF RimCuts(got, frag) = {} THEN Absent
     ELSE [border |-> edges.border, padding |-> edges.padding, x |-> IF isAcross THEN start ELSE 0, y |-> IF isAcross THEN 0 ELSE start, w |-> IF isAcross THEN whole ELSE frag.w, h |-> IF isAcross THEN frag.h ELSE whole]
\* A box that isn't cut, for shapes that are about all of an element.
RimWhole(node) == [node |-> node, k |-> "box"]
RimIsDrawn(s, node) == IF node.type = "pseudo" THEN FALSE ELSE ShapeLocal(s, node) \notin {<<>>, N("foreignObject")} /\ ~ShapeIsOuter(s, node)
RimOuts(frag, word) ==
  LET edges == IF frag.k = "inline" THEN frag.edges ELSE frag
      Side(i) == CASE frag.k = "inline" /\ (frag.ends # <<TRUE, TRUE>> \/ edges = Absent) -> 0
                   [] word = N("padding-box") -> 0 - edges.border[i]
                   [] word \in {N("content-box"), N("fill-box")} -> 0 - edges.border[i] - edges.padding[i]
                   [] word = N("margin-box") -> LayoutOr(edges.margin[i], 0)
                   [] OTHER -> 0
  IN IF word = N("half-border-box") /\ frag.k = "box" THEN [i \in 1..4 |-> NumNeg(NumMul(LayoutNum(frag.border[i]), PathHalf))] \o <<>> ELSE [i \in 1..4 |-> LayoutNum(Side(i))] \o <<>>
RimBox(g, node, view, word) ==
  LET own == RimFrags(g, node)
      union == WebFold(LAMBDA acc, one : PathUnion(acc, RimEdge(one)), Absent, own)
      isFill == word \in {N("fill-box"), N("content-box"), N("padding-box")}
  IN IF word = N("view-box") /\ own # <<>> /\ ~RimIsDrawn(g.s, node) /\ InkIsShape(g, node) THEN SketchShaped(own[1], PathOrigin) \o SketchShaped(own[1], view)
     ELSE IF RimIsDrawn(g.s, node) THEN IF word = N("view-box") THEN <<PosZero, PosZero, view[1], view[2]>> ELSE ShapeBoxIn(g, node, view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = ~isFill])
     ELSE IF own = <<>> THEN Absent ELSE IF Len(own) > 1 THEN union ELSE RimOut(RimEdge(own[1]), RimOuts(own[1], word))
\* Whether a point is in a box of an element whose edge has the curves of the element's border.
RimIsCurved(g, frag, edge, outs, p) ==
  LET size == RimSize(edge)
      pairs == RimRadii(g, frag, size)
      curves == RimCurves(g, frag.node)
      outline == PathLoop([points |-> RimOutline(edge, pairs, curves, outs)])
  IN IF ~WebState(g.s).hasRims THEN RimIsInside(RimOut(edge, outs), p) ELSE IF pairs = RimSquare THEN RimIsInside(RimOut(edge, outs), p)
     ELSE IF RimIsRound(pairs, curves) THEN RimIsRounded(RimOut(edge, outs), RimGrown(pairs, size, outs), curves, p) ELSE PathWinding(p, outline) > 0

\* Basic shapes (CSS Shapes 1 §3) as [segments, pieces, isEvenOdd], whose segments are those of a path from a box's corner.
RimAt(tokens, word) == LET found == {i \in DOMAIN tokens : CssIsWord(tokens, i, word)} IN IF found = {} THEN Len(tokens) + 1 ELSE CHOOSE i \in found : \A other \in found : i <= other
RimUntil(tokens, from, words) ==
  LET stops == {i \in from..Len(tokens) : IF tokens[i].t = "ident" THEN WebLower(tokens[i].v) \in words ELSE FALSE}
  IN IF from > Len(tokens) THEN <<>> ELSE SubSeq(tokens, from, IF stops = {} THEN Len(tokens) ELSE (CHOOSE i \in stops : \A other \in stops : i <= other) - 1)
RimMove(p) == [type |-> 77, values |-> p]
RimLine(p) == [type |-> 76, values |-> p]
RimClose == [type |-> 90, values |-> <<>>]
RimTurn(radii, isLarge, isClockwise, p) == [type |-> 65, values |-> <<radii[1], radii[2], PosZero, IF isLarge THEN OneNum ELSE PosZero, IF isClockwise THEN OneNum ELSE PosZero, p[1], p[2]>>]
\* A position from the box's corner. Each side of four or three words has an offset after it.
RimPlace(tokens, size) ==
  LET Side(token) == LET word == IF token.t = "ident" THEN WebLower(token.v) ELSE <<>> IN CASE word = N("x-start") -> N("left") [] word = N("x-end") -> N("right") [] word = N("y-start") -> N("top") [] word = N("y-end") -> N("bottom") [] word # <<>> -> word [] OTHER -> CssRawText(<<token>>)
      words == [i \in DOMAIN tokens |-> Side(tokens[i])] \o <<>>
      Length(text, base) == LayoutNum(LayoutOr(LayoutLength(N("left"), text, LayoutUnits(base)), 0))
      two == LayoutOrigin(words)
      From(i, near, far) ==
        LET at == {k \in DOMAIN words : words[k] \in {near, far}}
            k == CHOOSE k \in at : TRUE
            hasOffset == k < Len(words) /\ (IF k < Len(words) THEN tokens[k + 1].t # "ident" ELSE FALSE)
            offset == IF hasOffset THEN Length(words[k + 1], size[i]) ELSE PosZero
        IN IF at = {} THEN NumMul(size[i], PathHalf) ELSE IF words[k] = near THEN offset ELSE NumSub(size[i], offset)
  IN IF Len(words) > 2 THEN <<From(1, N("left"), N("right")), From(2, N("top"), N("bottom"))>> ELSE <<Length(two[1], size[1]), Length(two[2], size[2])>>
RimDiagonal(size) == NumDiv(MathHypot(size), MathSqrt(NumFromInt(2)))
\* A rectangle by its edges with the corners that a border-radius after the word round gives it.
RimRectangle(tokens, box, size) ==
  LET slash == {i \in DOMAIN tokens : CssIsChar(tokens, i, 47)}
      cut == IF slash = {} THEN Len(tokens) + 1 ELSE CHOOSE i \in slash : TRUE
      across == SubSeq(tokens, 1, cut - 1)
      down == IF slash = {} THEN across ELSE SubSeq(tokens, cut + 1, Len(tokens))
      Of(list, i) == list[IF i <= Len(list) THEN i ELSE IF i = 4 /\ Len(list) >= 2 THEN 2 ELSE IF i = 3 THEN 1 ELSE 1]
  IN RimCorners(box, IF tokens = <<>> THEN RimSquare ELSE RimFitted([i \in 1..4 |-> <<RimLength(Of(across, i), size[1]), RimLength(Of(down, i), size[2])>>] \o <<>>, RimSize(box), RimAllRound))
RimCorners(box, pairs) ==
  LET Point(x, y) == <<x, y>>
      Round(i, p) == RimTurn(pairs[i], FALSE, TRUE, p)
  IN <<RimMove(Point(NumAdd(box[1], pairs[1][1]), box[2])), RimLine(Point(NumSub(box[3], pairs[2][1]), box[2])), Round(2, Point(box[3], NumAdd(box[2], pairs[2][2]))),
       RimLine(Point(box[3], NumSub(box[4], pairs[3][2]))), Round(3, Point(NumSub(box[3], pairs[3][1]), box[4])), RimLine(Point(NumAdd(box[1], pairs[4][1]), box[4])),
       Round(4, Point(box[1], NumSub(box[4], pairs[4][2]))), RimLine(Point(box[1], NumAdd(box[2], pairs[1][2]))), Round(1, Point(NumAdd(box[1], pairs[1][1]), box[2])), RimClose>>
\* The left, top, right and bottom edges of a rectangular shape in a box of a size.
RimEdges(name, tokens, size) ==
  LET cut == RimAt(tokens, N("round"))
      given == SubSeq(tokens, 1, cut - 1)
      Of(i) == given[IF i <= Len(given) THEN i ELSE IF i = 4 /\ Len(given) >= 2 THEN 2 ELSE 1]
      Length(i, axis) == RimLength(Of(i), size[axis])
      sums == <<NumAdd(Length(2, 1), Length(4, 1)), NumAdd(Length(1, 2), Length(3, 2))>>
      Inset(i, axis) == IF NumLess(size[axis], sums[axis]) THEN NumDiv(NumMul(Length(i, axis), size[axis]), sums[axis]) ELSE Length(i, axis)
      Edge(i, axis, default) == IF CssIsWord(given, i, N("auto")) THEN default ELSE RimLength(given[i], size[axis])
      left == Edge(4, 1, PosZero)
      top == Edge(1, 2, PosZero)
  IN CASE name = N("inset") -> <<Inset(4, 1), Inset(1, 2), NumSub(size[1], Inset(2, 1)), NumSub(size[2], Inset(3, 2))>>
       [] name = N("xywh") -> LET x == RimLength(given[1], size[1]) y == RimLength(given[2], size[2]) IN <<x, y, NumAdd(x, RimLength(given[3], size[1])), NumAdd(y, RimLength(given[4], size[2]))>>
       [] OTHER -> <<left, top, MathMax2(left, Edge(2, 1, size[1])), MathMax2(top, Edge(3, 2, size[2]))>>
RimRectangular(name, tokens, size) == RimRectangle(SubSeq(tokens, RimAt(tokens, N("round")) + 1, Len(tokens)), RimEdges(name, tokens, size), size)
\* How far a keyword reaches. Only the one that gives both radii of an ellipse keeps the ratio of its sides.
RimReach(asked, isCircle, isAlone, center, size, i) ==
  LET Near(k) == MathMin2(NumAbs(center[k]), NumAbs(NumSub(size[k], center[k])))
      Far(k) == MathMax2(NumAbs(center[k]), NumAbs(NumSub(size[k], center[k])))
  IN CASE asked = N("closest-side") -> IF isCircle THEN MathMin2(Near(1), Near(2)) ELSE Near(i)
       [] asked = N("farthest-side") -> IF isCircle THEN MathMax2(Far(1), Far(2)) ELSE Far(i)
       [] asked = N("closest-corner") -> IF isCircle \/ ~isAlone THEN MathHypot(<<Near(1), Near(2)>>) ELSE NumMul(Near(i), MathSqrt(NumFromInt(2)))
       [] OTHER -> IF isCircle \/ ~isAlone THEN MathHypot(<<Far(1), Far(2)>>) ELSE NumMul(Far(i), MathSqrt(NumFromInt(2)))
RimEllipse(name, tokens, size) ==
  LET cut == RimAt(tokens, <<97, 116>>)
      given == SubSeq(tokens, 1, cut - 1)
      center == IF cut > Len(tokens) THEN PathTimes(size, PathHalf) ELSE RimPlace(SubSeq(tokens, cut + 1, Len(tokens)), size)
      word == IF given = <<>> THEN N("closest-side") ELSE IF given[1].t = "ident" THEN WebLower(given[1].v) ELSE <<>>
      isCircle == name = N("circle")
      Reach(asked, i) == RimReach(asked, isCircle, Len(given) < 2, center, size, i)
      Radius(i) == IF word # <<>> /\ (isCircle \/ Len(given) < 2) THEN Reach(word, i) ELSE LET token == given[LayoutMin(i, Len(given))] IN IF token.t = "ident" THEN Reach(WebLower(token.v), i) ELSE MathMax2(PosZero, RimLength(token, IF isCircle THEN RimDiagonal(size) ELSE size[i]))
      radii == <<Radius(1), Radius(2)>>
      left == <<NumSub(center[1], radii[1]), center[2]>>
      right == <<NumAdd(center[1], radii[1]), center[2]>>
      Arc(at, isDown) == RimTurn(radii, FALSE, TRUE, IF isDown THEN <<center[1], at>> ELSE <<at, center[2]>>)
      \* A circle or an ellipse without an area is a point or a line, which can shape a float.
      isThin == NumIsZero(radii[1]) \/ NumIsZero(radii[2])
  IN IF isThin THEN <<RimMove(PathMinus(center, radii)), RimLine(PathAdd(center, radii)), RimClose>> ELSE <<RimMove(right), Arc(NumAdd(center[2], radii[2]), TRUE), Arc(left[1], FALSE), Arc(NumSub(center[2], radii[2]), TRUE), Arc(right[1], FALSE), RimClose>>
\* A polygon, whose corners a radius rounds up to half of each of its sides.
RimPolygon(points, radius) ==
  LET n == Len(points)
      Corner(i) ==
        LET p == points[i]
            back == PathMinus(points[IF i = 1 THEN n ELSE i - 1], p)
            on == PathMinus(points[(i % n) + 1], p)
            one == PathTimes(back, NumDiv(OneNum, MathHypot(back)))
            other == PathTimes(on, NumDiv(OneNum, MathHypot(on)))
            along == PathDot(one, other)
            slope == MathSqrt(NumDiv(NumSub(OneNum, along), NumAdd(OneNum, along)))
            reach == MathMin2(NumDiv(radius, slope), NumMul(MathMin2(MathHypot(back), MathHypot(on)), PathHalf))
            isFlat == NumIsZero(radius) \/ NumIsZero(MathHypot(back)) \/ NumIsZero(MathHypot(on)) \/ (IF NumIsZero(radius) \/ NumIsZero(MathHypot(back)) \/ NumIsZero(MathHypot(on)) THEN TRUE ELSE NumIsZero(slope) \/ ~NumIsFinite(slope))
            bend == NumMul(reach, slope)
        IN IF isFlat THEN <<RimLine(p)>> ELSE <<RimLine(PathAdd(p, PathTimes(one, reach))), RimTurn(<<bend, bend>>, FALSE, NumLess(PathCross(back, on), PosZero), PathAdd(p, PathTimes(other, reach)))>>
      lines == ConcatMap([i \in 1..n |-> i] \o <<>>, Corner)
  IN IF n = 0 THEN <<>> ELSE Append(<<[lines[1] EXCEPT !.type = 77]>> \o Tail(lines), RimClose)
\* The commands of a shape() (CSS Shapes 1 §3.1.1) as the segments of a path.
RimCommandWords == {N("with"), N("of"), N("cw"), N("ccw"), N("large"), N("small"), N("rotate")}
RimCommands(groups, start, size) ==
  LET Step(acc, tokens) ==
        LET word == WebLower(tokens[1].v)
            isTo == CssIsWord(tokens, 2, N("to"))
            Pair(list) == <<RimLength(list[1], size[1]), RimLength(list[2], size[2])>>
            given == RimUntil(tokens, 3, RimCommandWords)
            Only(axis) == LET own == IF axis = 1 THEN <<given[1]>> ELSE <<[t |-> "ident", v |-> N("left")], given[1]>> IN IF isTo THEN RimPlace(own, size)[axis] ELSE NumAdd(acc.at[axis], RimLength(given[1], size[axis]))
            end == CASE word = N("hline") -> <<Only(1), acc.at[2]>> [] word = N("vline") -> <<acc.at[1], Only(2)>> [] isTo -> RimPlace(given, size) [] OTHER -> PathAdd(acc.at, Pair(given))
            Control(list) ==
              LET from == RimAt(list, N("from"))
                  base == CASE CssIsWord(list, from + 1, N("start")) -> acc.at [] CssIsWord(list, from + 1, N("end")) -> end [] OTHER -> PathOrigin
              IN IF from <= Len(list) THEN PathAdd(base, Pair(list)) ELSE IF isTo THEN RimPlace(list, size) ELSE PathAdd(acc.at, Pair(list))
            controls == SubSeq(tokens, RimAt(tokens, N("with")) + 1, Len(tokens))
            slash == {i \in DOMAIN controls : CssIsChar(controls, i, 47)}
            cut == IF slash = {} THEN Len(controls) + 1 ELSE CHOOSE i \in slash : TRUE
            first == Control(SubSeq(controls, 1, cut - 1))
            second == Control(SubSeq(controls, cut + 1, Len(controls)))
            radii == RimUntil(tokens, RimAt(tokens, N("of")) + 1, RimCommandWords)
            isOne == Len(radii) = 1
            turn == RimAt(tokens, N("rotate"))
            arc == [RimTurn(<<RimLength(radii[1], IF isOne THEN RimDiagonal(size) ELSE size[1]), RimLength(radii[Len(radii)], IF isOne THEN RimDiagonal(size) ELSE size[2])>>, RimAt(tokens, N("large")) <= Len(tokens), RimAt(tokens, N("cw")) <= Len(tokens), end)
                    EXCEPT !.values[3] = IF turn > Len(tokens) THEN PosZero ELSE MatrixAngle(tokens[turn + 1])]
            segment == CASE word = N("move") -> RimMove(end)
                         [] word = N("curve") -> IF slash = {} THEN [type |-> 81, values |-> first \o end] ELSE [type |-> 67, values |-> first \o second \o end]
                         [] word = N("smooth") -> IF controls = <<>> THEN [type |-> 84, values |-> end] ELSE [type |-> 83, values |-> first \o end]
                         [] word = N("arc") -> arc
                         [] OTHER -> RimLine(end)
        IN IF word = N("close") THEN [acc EXCEPT !.at = acc.start, !.list = Append(@, RimClose)] ELSE [at |-> end, start |-> IF word = N("move") THEN end ELSE acc.start, list |-> Append(acc.list, segment)]
  IN WebFold(Step, [at |-> start, start |-> start, list |-> <<RimMove(start)>>], groups).list
\* What a shape's function covers in a box, as [pieces, isEvenOdd]. A path() has no units, so a zoom scales it.
\* What a basic shape or a box leaves of an element, in the element's own coordinates, as [pieces, isEvenOdd].
RimClipped(got, node, view, text, zoom) ==
  LET isDrawn == RimIsDrawn(got.s, node)
      tokens == CssNoSpace(CssTokensOf(text))
      shapes == SelectSeq(tokens, LAMBDA one : one.t = "function")
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      box == RimBox(got, node, view, IF words = <<>> THEN N("border-box") ELSE WebLower(words[1].v))
      edge == RimBox(got, node, <<PosZero, PosZero>>, N("border-box"))
  IN IF shapes # <<>> THEN RimShape(shapes[1], box, zoom) ELSE [pieces |-> IF isDrawn THEN PathPieces(RimCorners(box, RimSquare)) ELSE RimContour(got, RimWhole(node), edge, RimPast(edge, box)), isEvenOdd |-> FALSE]
RimShape(token, box, zoom) ==
  LET name == WebLower(token.v)
      size == RimSize(box)
      tokens == CssNoSpace(token.args)
      groups == LET list == CssCommas(token.args) IN [i \in DOMAIN list |-> CssNoSpace(list[i])] \o <<>>
      head == groups[1]
      isHeaded == name = N("polygon") /\ (IF head = <<>> THEN FALSE ELSE head[1].t = "ident")
      round == RimAt(head, N("round"))
      pairs == IF isHeaded THEN Tail(groups) ELSE groups
      points == [i \in DOMAIN pairs |-> <<RimLength(pairs[i][1], size[1]), RimLength(pairs[i][2], size[2])>>] \o <<>>
      from == RimAt(head, N("from"))
      strings == SelectSeq(tokens, LAMBDA one : one.t = "string")
      segments == CASE name \in {N("inset"), N("xywh"), N("rect")} -> RimRectangular(name, tokens, size)
                    [] name \in {N("circle"), N("ellipse")} -> RimEllipse(name, tokens, size)
                    [] name = N("polygon") -> RimPolygon(points, IF isHeaded /\ round < Len(head) THEN RimLength(head[round + 1], PosZero) ELSE PosZero)
                    [] name = N("path") -> PathParse(strings[1].v)
                    [] OTHER -> RimCommands(Tail(groups), RimPlace(SubSeq(head, from + 1, Len(head)), size), size)
      moved == MatrixMove(box[1], box[2], PosZero)
  IN [pieces |-> PathMappedAll(IF name = N("path") /\ zoom # OneNum THEN MatrixTimes(moved, MatrixScale(zoom, zoom, OneNum)) ELSE moved, PathPieces(segments)), isEvenOdd |-> CssIsWord(head, 1, N("evenodd"))]

\* Whether a point is in what clip-path leaves of an element, or of what's in it. A point is in the element's own
\* coordinates, view is what its percentages are of, and seen has the clipping paths that led here.
RimIsClipped(g, node, p, view, seen) == RimIsKept(g, node, IF RimIsDrawn(g.s, node) THEN ShapeValue(g, node, N("clip-path")) ELSE LayoutValues(g, node)[N("clip-path")], p, view, seen)
RimIsKept(g, node, text, p, view, seen) ==
  LET isDrawn == RimIsDrawn(g.s, node)
      tokens == CssNoSpace(CssTokensOf(text))
      shapes == SelectSeq(tokens, LAMBDA one : one.t = "function")
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      url == ShapeUrl(text)
      clip == ShapeReferent(g.s, LayoutElement(node), url)
      word == IF words = <<>> THEN N("border-box") ELSE WebLower(words[1].v)
      box == RimBox(g, node, view, word)
      edge == RimBox(g, node, view, N("border-box"))
      shape == RimShape(shapes[1], box, IF isDrawn THEN OneNum ELSE LayoutValues(g, node)[N("-zoom")])
  IN IF text = N("none") THEN TRUE
     ELSE IF url # <<>> THEN IF clip = Null THEN TRUE ELSE IF ShapeLocal(g.s, clip) # N("clipPath") THEN TRUE ELSE RimIsInPath(g, clip, node, p, view, seen)
     ELSE IF box = Absent THEN TRUE
     ELSE IF shapes # <<>> THEN PathIsFilled(shape.pieces, p, shape.isEvenOdd)
     ELSE IF isDrawn THEN RimIsInside(box, p)
     ELSE RimIsCurved(g, RimWhole(node), edge, RimPast(edge, box), p)
\* The space of a clipPath element's shapes for what refers to it, whose box and viewport are given (CSS Masking 1 §6.1).
RimSpace(g, node, clip, box, view) ==
  LET isBoxed == WebAttrOf(g.s, clip, N("clipPathUnits")) = N("objectBoundingBox")
      zoom == LayoutValues(g, node)[N("-zoom")]
      size == RimSize(box)
      sides == <<NumDiv(size[1], zoom), NumDiv(size[2], zoom)>>
      turn == ShapeTurn(g, clip, IF RimIsDrawn(g.s, node) THEN view ELSE sides)
      unit == IF isBoxed THEN VectorUnit(IF RimIsDrawn(g.s, node) THEN box ELSE <<PosZero, PosZero, sides[1], sides[2]>>) ELSE MatrixIdentity
  IN IF RimIsDrawn(g.s, node) THEN [m |-> MatrixTimes(turn, unit), view |-> view]
     ELSE [m |-> MatrixTimes(MatrixTimes(MatrixTimes(MatrixMove(box[1], box[2], PosZero), MatrixScale(zoom, zoom, OneNum)), turn), unit), view |-> sides]
\* What the clip property leaves of a positioned box and of all in it, as a box of the page, or Absent (CSS Masking 1, Appendix A).
RimCut(g, node) ==
  LET v == LayoutValues(g, node)
      token == CssNoSpace(CssTokensOf(v[N("clip")]))[1]
      box == RimBox(g, node, <<PosZero, PosZero>>, N("border-box"))
  IN IF v[N("clip")] = N("auto") \/ v[N("position")] \notin {N("absolute"), N("fixed")} THEN Absent ELSE IF RimIsDrawn(g.s, node) \/ box = Absent THEN Absent
     ELSE PathBox(RimShape([token EXCEPT !.args = SelectSeq(@, LAMBDA one : one # CssChar(44))], box, OneNum).pieces)
\* The box around what clip-path leaves of an element, or Absent where it leaves all.
RimBounds(g, node) ==
  LET v == LayoutValues(g, node)
      text == v[N("clip-path")]
      tokens == CssNoSpace(CssTokensOf(text))
      shapes == SelectSeq(tokens, LAMBDA one : one.t = "function")
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      url == ShapeUrl(text)
      clip == ShapeReferent(g.s, LayoutElement(node), url)
      edge == RimBox(g, node, <<PosZero, PosZero>>, N("border-box"))
      space == RimSpace(g, node, clip, edge, <<PosZero, PosZero>>)
      union == WebFold(LAMBDA acc, kid : PathUnion(acc, ShapeBoxIn(g, kid, space.view, MatrixTimes(space.m, ShapeTurn(g, kid, space.view)), ShapeHow)), Absent, ShapeKids(g, clip))
      box == RimBox(g, node, <<PosZero, PosZero>>, IF words = <<>> THEN N("border-box") ELSE WebLower(words[1].v))
      drawn == PathBox(RimShape(shapes[1], box, v[N("-zoom")]).pieces)
      none == <<PosZero, PosZero, PosZero, PosZero>>
  IN IF text = N("none") \/ RimIsDrawn(g.s, node) \/ edge = Absent THEN Absent
     ELSE IF url # <<>> THEN IF clip = Null THEN Absent ELSE IF ShapeLocal(g.s, clip) # N("clipPath") THEN Absent ELSE IF union = Absent THEN none ELSE union
     ELSE IF shapes = <<>> THEN box ELSE IF drawn = Absent THEN none ELSE drawn
\* Whether a clipPath element leaves a point of what refers to it.
RimIsInPath(g, clip, node, p, view, seen) ==
  LET isDrawn == RimIsDrawn(g.s, node)
      box == RimBox(g, node, view, IF isDrawn THEN N("fill-box") ELSE N("border-box"))
      isBoxed == WebAttrOf(g.s, clip, N("clipPathUnits")) = N("objectBoundingBox")
      space == RimSpace(g, node, clip, box, view)
      within == PathMapped(MatrixInverse(space.m), p)
      kids == ShapeKids(g, clip)
  IN IF clip \in seen THEN TRUE ELSE IF box = Absent THEN FALSE ELSE IF isBoxed /\ ShapeIsEmpty(box) THEN FALSE
     ELSE RimIsKept(g, node, ShapeValue(g, clip, N("clip-path")), p, view, seen \cup {clip}) /\ \E i \in DOMAIN kids : RimCovers(g, kids[i], within, space.view, seen \cup {clip})
RimCovers(g, kid, p, view, seen) ==
  LET at == PathMapped(MatrixInverse(ShapeTurn(g, kid, view)), p)
      use == ShapeUse(g, kid, view, {})
  IN IF ~NumIsFinite(at[1]) \/ ~NumIsFinite(at[2]) \/ ShapeValue(g, kid, N("visibility")) # N("visible") THEN FALSE ELSE IF ~RimIsClipped(g, kid, at, view, seen) THEN FALSE
     ELSE IF ShapeLocal(g.s, kid) # N("use") THEN RimHasPoint(g, kid, at, view) ELSE IF use = Absent THEN FALSE
     ELSE LET inner == PathMapped(MatrixInverse(use.m), at) IN RimIsClipped(g, use.of, inner, use.view, seen) /\ RimHasPoint(g, use.of, inner, use.view)
RimHasPoint(g, node, p, view) ==
  LET local == ShapeLocal(g.s, node)
      letters == ShapeOpenLetters(g, node, view)
  IN CASE local \in ShapeGeometry -> PathIsFilled(ShapePieces(g, node, view), p, ShapeValue(g, node, N("clip-rule")) = N("evenodd"))
       [] local = N("text") -> \E i \in DOMAIN letters : ShapeIsInCell(letters[i], p)
       [] OTHER -> FALSE

\* The shape of a border (CSS Borders 4, the border-shape property): <<>>, or its functions with the boxes that they're in.
RimBorder(g, node) ==
  LET text == RimValue(g, node, N("border-shape"))
      tokens == CssNoSpace(CssTokensOf(text))
      starts == {i \in DOMAIN tokens : tokens[i].t = "function"}
      count == Cardinality(starts)
      Default(i) == IF count = 1 THEN N("half-border-box") ELSE IF i = 1 THEN N("border-box") ELSE N("padding-box")
      Of(i) == [token |-> tokens[i], word |-> IF CssIsType(tokens, i + 1, "ident") THEN WebLower(tokens[i + 1].v) ELSE Default(i)]
  IN IF ~WebState(g.s).hasRims \/ RimIsDrawn(g.s, node) THEN <<>> ELSE IF text = N("none") THEN <<>> ELSE ConcatMap([i \in DOMAIN tokens |-> i] \o <<>>, LAMBDA i : IF i \in starts THEN <<Of(i)>> ELSE <<>>)
RimBorderPart(g, frag, one) == RimShape(one.token, RimOut(RimEdge(frag), RimOuts(frag, one.word)), LayoutValues(g, frag.node)[N("-zoom")])
\* The side of a border whose width and color its shapes have, which is the first one with a style.
RimSide(g, frag) ==
  LET v == LayoutValues(g, frag.node)
      sides == CssSides(v[N("writing-mode")], v[N("direction")])
      order == <<sides.block[1], sides.inline[1], sides.block[2], sides.inline[2]>>
      shown == SelectSeq(order, LAMBDA side : v[N("border-") \o side \o N("-style")] # N("none"))
  IN IF shown = <<>> THEN order[1] ELSE shown[1]
RimStroke(g, frag) == LayoutNum(frag.border[WebIndexIn(LayoutSides, RimSide(g, frag))])
\* The stroke of a shape keeps its miters, however long they are (mine).
RimPen(width) == [width |-> width, cap |-> "butt", join |-> "miter", miter |-> NumFromInt(1000000), dashes |-> <<>>, offset |-> PosZero]
\* How far in a shape a point is, below zero for one outside.
RimDepth(shape, p) ==
  LET edges == ConcatMap(PathSubpaths(shape.pieces), PathLoop)
      least == WebFold(LAMBDA acc, edge : MathMin2(acc, PathNear(p, edge[1], edge[2])), PosInf, edges)
  IN IF PathIsFilled(shape.pieces, p, shape.isEvenOdd) THEN least ELSE NumNeg(least)
RimIsOnBorder(g, frag, border, p) ==
  LET shape == RimBorderPart(g, frag, border[1])
      subpaths == PathSubpaths(shape.pieces)
      style == RimPen(RimStroke(g, frag))
  IN PathIsFilled(shape.pieces, p, shape.isEvenOdd) \/ (Len(border) = 1 /\ NumLess(PosZero, style.width) /\ \E i \in DOMAIN subpaths : PathIsStroked(subpaths[i], p, style))

\* Whether a point is in a fragment, within the curves of its border. The lines of an inline box have those at its ends only.
RimHolds(g, frag, p) ==
  LET border == IF frag.k = "box" THEN RimBorder(g, frag.node) ELSE <<>>
      edge == RimEdge(frag)
  IN IF border # <<>> THEN RimIsOnBorder(g, frag, border, p) ELSE IF ~RimIsInside(edge, p) THEN FALSE ELSE IF ~WebState(g.s).hasRims \/ frag.k \notin {"box", "inline"} \/ "lin" \in DOMAIN frag THEN TRUE
     ELSE RimIsCurved(g, frag, edge, RimOuts(frag, <<>>), p)
\* The fragment of a box whose overflow a clip hides.
RimClipper(g, clip) ==
  LET own == RimFrags(g, clip[1])
      Holds(at, size, one, other) == at <= (one + other) \div 2 /\ (one + other) \div 2 <= at + size
      found == {i \in DOMAIN own : Holds(own[i].x, own[i].w, clip[2], clip[4]) /\ Holds(own[i].y, own[i].h, clip[3], clip[5])}
  IN own[IF found = {} THEN 1 ELSE CHOOSE i \in found : \A other \in found : i <= other]
\* Whether a point is in what a box with overflow shows, whose entry in a fragment's clip is <<node, left, top, right, bottom>>.
RimKeeps(g, clip, p) ==
  LET box == <<LayoutNum(clip[2]), LayoutNum(clip[3]), LayoutNum(clip[4]), LayoutNum(clip[5])>>
      frag == RimClipper(g, clip)
      edge == RimEdge(frag)
      isWhole == clip[2] > 0 - (LayoutLimit \div 2) /\ clip[3] > 0 - (LayoutLimit \div 2)
      outs == <<NumSub(edge[2], box[2]), NumSub(box[3], edge[3]), NumSub(box[4], edge[4]), NumSub(edge[1], box[1])>>
      border == RimBorder(g, clip[1])
      inner == RimBorderPart(g, frag, border[Len(border)])
      \* How far the clipping edge is from the padding edge, which the inner edge of the shape stands for.
      spread == NumAdd(outs[1], LayoutNum(frag.border[1]))
      half == IF Len(border) = 1 THEN NumMul(RimStroke(g, frag), PathHalf) ELSE PosZero
  IN IF ~WebState(g.s).hasRims \/ clip[1] = Null THEN RimIsInside(box, p) ELSE IF RimFrags(g, clip[1]) = <<>> \/ ~isWhole \/ RimIsDrawn(g.s, clip[1]) THEN RimIsInside(box, p)
     ELSE IF border # <<>> THEN ~NumLess(RimDepth(inner, p), NumSub(half, spread)) ELSE RimIsCurved(g, frag, edge, outs, p)
