\* The shapes of a canvas (HTML §4.12.5.1.5 to §4.12.5.1.7). A path is a list of the pieces of SVG's path data, in the bitmap's coordinates.
\* A shape is what is drawn of one: [edges, isEvenOdd, box], with an edge as [top, bottom, x, run, way], where x is its place at the top and run
\* how far it moves for each row, and box the whole pixels that the edges touch, or Absent for a shape without any.
CanvasLeast == 0 - 100000000
CanvasWhole(n) ==
  LET most == NumFromInt(100000000) IN
  IF NumIsNaN(n) THEN 0 ELSE IF NumLess(most, n) THEN 100000000 ELSE IF NumLess(n, NumNeg(most)) THEN CanvasLeast ELSE NumToInt(n)
CanvasFloor(n) == IF NumIsFinite(n) THEN CanvasWhole(MathFloor(n)) ELSE CanvasWhole(n)
CanvasCeil(n) == IF NumIsFinite(n) THEN CanvasWhole(MathCeil(n)) ELSE CanvasWhole(n)
\* Boxes of pixels are <<left, top, width, height>>.
CanvasMeet(one, other) ==
  LET left == IntegerMax(one[1], other[1])
      top == IntegerMax(one[2], other[2])
      width == IntegerMin(one[1] + one[3], other[1] + other[3]) - left
      height == IntegerMin(one[2] + one[4], other[2] + other[4]) - top
  IN IF width <= 0 \/ height <= 0 THEN Absent ELSE <<left, top, width, height>>
CanvasEdge(from, to) ==
  LET run == NumDiv(NumSub(to[1], from[1]), NumSub(to[2], from[2])) IN
  IF NumLess(from[2], to[2]) THEN [top |-> from[2], bottom |-> to[2], x |-> from[1], run |-> run, way |-> 1]
  ELSE [top |-> to[2], bottom |-> from[2], x |-> to[1], run |-> run, way |-> -1]
\* The shape inside some closed outlines, each a list of points.
CanvasShape(outlines, isEvenOdd) ==
  LET Around(points) == [i \in DOMAIN points |-> <<points[i], points[(i % Len(points)) + 1]>>] \o <<>>
      pairs == ConcatMap(outlines, Around)
      sloped == SelectSeq(pairs, LAMBDA pair : ~NumEqual(pair[1][2], pair[2][2]))
      box == PathBoxOf([i \in DOMAIN sloped |-> sloped[i][1]] \o [i \in DOMAIN sloped |-> sloped[i][2]])
      left == CanvasFloor(box[1])
      top == CanvasFloor(box[2])
  IN IF sloped = <<>> THEN [edges |-> <<>>, isEvenOdd |-> isEvenOdd, box |-> Absent]
     ELSE [edges |-> [i \in DOMAIN sloped |-> CanvasEdge(sloped[i][1], sloped[i][2])] \o <<>>, isEvenOdd |-> isEvenOdd,
           box |-> <<left, top, IntegerMax(1, CanvasCeil(box[3]) - left), IntegerMax(1, CanvasCeil(box[4]) - top)>>]
CanvasFillShape(pieces, isEvenOdd) == LET subpaths == PathSubpaths(pieces) IN CanvasShape([i \in DOMAIN subpaths |-> subpaths[i].points] \o <<>>, isEvenOdd)
CanvasCorners(x, y, w, h) == LET right == NumAdd(x, w) low == NumAdd(y, h) IN <<<<x, y>>, <<right, y>>, <<right, low>>, <<x, low>>>>
CanvasBoxShape(matrix, x, y, w, h) == LET corners == CanvasCorners(x, y, w, h) IN CanvasShape(<<[i \in 1..4 |-> PathMapped(matrix, corners[i])]>>, FALSE)

\* What a shape covers of the line at a height, as spans <<from, to>>.
CanvasPut(list, one) ==
  LET n == Len(list) IN
  IF n = 0 THEN <<one>> ELSE IF ~NumLess(one[1], list[n][1]) THEN Append(list, one)
  ELSE LET i == CHOOSE k \in 1..n : NumLess(one[1], list[k][1]) /\ \A before \in 1..(k - 1) : ~NumLess(one[1], list[before][1]) IN SubSeq(list, 1, i - 1) \o <<one>> \o SubSeq(list, i, n)
CanvasSpans(shape, y) ==
  LET met == SelectSeq(shape.edges, LAMBDA edge : ~NumLess(y, edge.top) /\ NumLess(y, edge.bottom))
      sorted == WebFold(CanvasPut, <<>>, [i \in DOMAIN met |-> <<NumAdd(met[i].x, NumMul(met[i].run, NumSub(y, met[i].top))), met[i].way>>] \o <<>>)
      IsIn(count) == IF shape.isEvenOdd THEN count % 2 # 0 ELSE count # 0
      Step(acc, one) ==
        LET count == acc.count + one[2] IN
        [count |-> count, from |-> IF IsIn(acc.count) THEN acc.from ELSE one[1], list |-> IF IsIn(acc.count) /\ ~IsIn(count) THEN Append(acc.list, <<acc.from, one[1]>>) ELSE acc.list]
  IN WebFold(Step, [count |-> 0, from |-> PosZero, list |-> <<>>], sorted).list
\* How much of each pixel of a box a shape covers, in parts of 256: four lines for a pixel, each exact along itself.
CanvasLines == <<StrToNum(N("0.125")), StrToNum(N("0.375")), StrToNum(N("0.625")), StrToNum(N("0.875"))>>
CanvasShare(spans, x) ==
  LET from == NumFromInt(x)
      to == NumFromInt(x + 1)
      One(sum, span) ==
        LET start == MathMax2(from, span[1])
            end == MathMin2(to, span[2])
        IN IF NumLess(start, end) THEN NumAdd(sum, NumSub(end, start)) ELSE sum
  IN IF spans = <<>> THEN 0 ELSE NumToInt(MathRound(NumMul(WebFold(One, PosZero, spans), NumFromInt(64))))
CanvasRow(shape, y, left, width) ==
  LET lines == [k \in 1..4 |-> CanvasSpans(shape, NumAdd(NumFromInt(y), CanvasLines[k]))] \o <<>>
      isEven == lines[1] = lines[2] /\ lines[2] = lines[3] /\ lines[3] = lines[4]
      One(x) == IF isEven THEN 4 * CanvasShare(lines[1], x) ELSE CanvasShare(lines[1], x) + CanvasShare(lines[2], x) + CanvasShare(lines[3], x) + CanvasShare(lines[4], x)
  IN [i \in 1..width |-> One(left + i - 1)] \o <<>>
CanvasCover(shape, box) ==
  LET met == IF shape.box = Absent THEN Absent ELSE CanvasMeet(shape.box, box)
      none == Repeat(0, box[3]) \o <<>>
  IN IF met = Absent THEN Repeat(0, box[3] * box[4]) \o <<>>
     ELSE FoldLeftSeq([row \in 1..box[4] |-> LET y == box[2] + row - 1 IN IF y \in met[2]..(met[2] + met[4] - 1) THEN CanvasRow(shape, y, box[1], box[3]) ELSE none] \o <<>>)

\* Strokes (§4.12.5.1.4, "trace a path"). An edge of a subpath is [a, b, u, isSmooth], where u is its direction and isSmooth tells that a curve
\* goes on at a. The style is [width, cap, join, miter, dashes, offset], and all of it is in the coordinates of the pen.
CanvasRuns(subpath) ==
  LET points == subpath.points
      n == Len(points)
      long == SelectSeq([i \in 1..(IF subpath.isClosed THEN n ELSE n - 1) |-> <<points[i], points[(i % n) + 1], i \in subpath.smooth>>] \o <<>>, LAMBDA one : one[1] # one[2])
  IN [i \in DOMAIN long |-> [a |-> long[i][1], b |-> long[i][2], u |-> PathUnitOf(long[i]), isSmooth |-> long[i][3]]] \o <<>>
CanvasDashed(edges, dashes, k, left, open, acc) ==
  LET edge == edges[1]
      length == PathDistance(edge.a, edge.b)
      isOn == k % 2 = 1
      next == (k % Len(dashes)) + 1
      cut == PathMix(edge.a, edge.b, NumDiv(left, length))
      run == IF NumIsZero(left) /\ open # <<>> THEN open ELSE Append(open, [edge EXCEPT !.b = cut])
  IN CASE edges = <<>> -> IF open = <<>> THEN acc ELSE Append(acc, open)
       [] NumLess(left, length) -> CanvasDashed(<<[edge EXCEPT !.a = cut, !.isSmooth = FALSE]>> \o Tail(edges), dashes, next, dashes[next], <<>>, IF isOn THEN Append(acc, run) ELSE acc)
       [] OTHER -> CanvasDashed(Tail(edges), dashes, k, NumSub(left, length), IF isOn THEN Append(open, edge) ELSE <<>>, acc)
CanvasMoved(p, u, along, aside) == <<NumAdd(NumAdd(p[1], NumMul(u[1], along)), NumMul(u[2], aside)), NumSub(NumAdd(p[2], NumMul(u[2], along)), NumMul(u[1], aside))>>
\* The points of an arc around c, from its start by an angle, where a chord of a turn of step is near enough.
CanvasFan(c, start, angle, step) ==
  LET count == IntegerMax(1, IntegerMin(128, CanvasCeil(NumDiv(NumAbs(angle), step))))
      At(i) ==
        LET turn == NumDiv(NumMul(angle, NumFromInt(i)), NumFromInt(count))
            cosine == MathCos(turn)
            sine == MathSin(turn)
        IN <<NumAdd(c[1], NumSub(NumMul(start[1], cosine), NumMul(start[2], sine))), NumAdd(c[2], NumAdd(NumMul(start[1], sine), NumMul(start[2], cosine)))>>
  IN [i \in 1..(count + 1) |-> At(i - 1)] \o <<>>
CanvasOutlines(edges, isClosed, style, step) ==
  LET n == Len(edges)
      half == NumMul(style.width, PathHalf)
      Extra(isEnd) == IF isEnd /\ ~isClosed /\ style.cap = "square" THEN half ELSE PosZero
      Box(i) ==
        LET edge == edges[i]
            before == NumNeg(Extra(i = 1))
            after == Extra(i = n)
        IN <<CanvasMoved(edge.a, edge.u, before, half), CanvasMoved(edge.b, edge.u, after, half), CanvasMoved(edge.b, edge.u, after, NumNeg(half)), CanvasMoved(edge.a, edge.u, before, NumNeg(half))>>
      Cap(p, u) == CanvasFan(p, PathMinus(CanvasMoved(p, u, PosZero, half), p), MatrixPi, step)
      Join(one, other) ==
        LET turn == PathCross(one.u, other.u)
            along == PathDot(one.u, other.u)
            angle == MathAtan2(NumAbs(turn), along)
            aside == IF NumLess(PosZero, turn) THEN half ELSE NumNeg(half)
            c == one.b
            a == CanvasMoved(c, one.u, PosZero, aside)
            b == CanvasMoved(c, other.u, PosZero, aside)
            join == IF other.isSmooth THEN "round" ELSE style.join
            ratio == NumDiv(OneNum, MathSqrt(NumMul(NumAdd(OneNum, along), PathHalf)))
            middle == PathMinus(PathMix(a, b, PathHalf), c)
            tip == PathAdd(c, PathTimes(middle, NumDiv(NumMul(half, ratio), MathHypot(middle))))
        IN CASE NumIsZero(turn) /\ NumLess(PosZero, along) -> <<>>
             [] join = "round" -> <<<<c>> \o CanvasFan(c, PathMinus(a, c), IF NumLess(PosZero, turn) THEN angle ELSE NumNeg(angle), step)>>
             [] NumIsZero(turn) -> <<>>
             [] join = "miter" /\ ~NumLess(style.miter, ratio) -> <<<<c, a, tip, b>>>>
             [] OTHER -> <<<<c, a, b>>>>
      joins == ConcatMap([i \in 1..(IF isClosed THEN n ELSE n - 1) |-> i] \o <<>>, LAMBDA i : Join(edges[i], edges[(i % n) + 1]))
      caps == IF isClosed \/ style.cap # "round" THEN <<>> ELSE <<Cap(edges[1].a, PathTimes(edges[1].u, NumNeg(OneNum))), Cap(edges[n].b, edges[n].u)>>
  IN [i \in 1..n |-> Box(i)] \o joins \o caps
\* The outlines of what a stroke covers, in the coordinates of the pen, of which one is scale pixels large.
CanvasStrokeLines(subpaths, style, scale) ==
  LET step == MathSqrt(NumDiv(StrToNum(N("0.4")), MathMax2(OneNum, NumMul(NumMul(style.width, PathHalf), scale))))
      total == WebFold(NumAdd, PosZero, style.dashes)
      offset == NumSub(style.offset, NumMul(total, MathFloor(NumDiv(style.offset, total))))
      first == PathDashStart(style.dashes, 1, offset)
      Outlined(subpath) ==
        LET edges == CanvasRuns(subpath)
            cut == CanvasDashed(edges, style.dashes, first.k, first.left, <<>>, <<>>)
            \* The start of a closed path is a join, over which a dash goes on (HTML §4.12.5.1.4).
            isPast == subpath.isClosed /\ Len(cut) > 1 /\ (IF Len(cut) > 1 THEN cut[1][1].a = edges[1].a /\ cut[Len(cut)][Len(cut[Len(cut)])].b = edges[1].a ELSE FALSE)
            dashed == IF isPast THEN <<cut[Len(cut)] \o cut[1]>> \o SubSeq(cut, 2, Len(cut) - 1) ELSE cut
        IN CASE edges = <<>> -> <<>> [] NumIsZero(total) -> CanvasOutlines(edges, subpath.isClosed, style, step)
             [] OTHER -> ConcatMap(dashed, LAMBDA run : CanvasOutlines(run, FALSE, style, step))
  IN ConcatMap(subpaths, Outlined)
\* Outlines that all turn the same way have what's inside of any as their union.
CanvasTurned(points) ==
  LET area == WebFold(NumAdd, PosZero, [i \in DOMAIN points |-> PathCross(PathMinus(points[i], points[1]), PathMinus(points[(i % Len(points)) + 1], points[1]))])
  IN IF NumLess(area, PosZero) THEN Reverse(points) ELSE points
\* What a stroke of a path covers. The matrix takes the pen to the bitmap.
CanvasStrokeShape(pieces, style, matrix) ==
  LET inverse == MatrixInverse(matrix)
      m == matrix.m
      subpaths == PathSubpaths(pieces)
      Penned(subpath) == [subpath EXCEPT !.points = [i \in DOMAIN @ |-> PathMapped(inverse, @[i])] \o <<>>]
      lines == CanvasStrokeLines([i \in DOMAIN subpaths |-> Penned(subpaths[i])] \o <<>>, style, MathMax2(MathHypot(<<m[1], m[2]>>), MathHypot(<<m[5], m[6]>>)))
      Turned(line) == CanvasTurned([i \in DOMAIN line |-> PathMapped(matrix, line[i])] \o <<>>)
  IN IF CanvasIsFlat(matrix) THEN CanvasShape(<<>>, FALSE) ELSE CanvasShape([i \in DOMAIN lines |-> Turned(lines[i])] \o <<>>, FALSE)
\* Whether a matrix has no inverse, which draws nothing.
CanvasIsFlat(matrix) == LET m == matrix.m area == NumSub(NumMul(m[1], m[6]), NumMul(m[2], m[5])) IN NumIsZero(area) \/ ~NumIsFinite(area)
\* Whether a point is inside a shape or on an edge of it.
CanvasHolds(shape, p) ==
  \/ \E y \in {p[2], NumSub(p[2], PathSlack), NumAdd(p[2], PathSlack)} : LET spans == CanvasSpans(shape, y) IN \E i \in DOMAIN spans : ~NumLess(p[1], NumSub(spans[i][1], PathSlack)) /\ ~NumLess(NumAdd(spans[i][2], PathSlack), p[1])
  \/ \E i \in DOMAIN shape.edges : LET edge == shape.edges[i] end == NumAdd(edge.x, NumMul(edge.run, NumSub(edge.bottom, edge.top))) IN ~NumLess(PathSlack, PathNear(p, <<edge.x, edge.top>>, <<end, edge.bottom>>))

\* Building a path (§4.12.5.1.5). Path is [pieces, start], whose points have gone through the matrix by which they were given. A piece starts where the last
\* one ended.
CanvasLast(pieces) == LET points == pieces[Len(pieces)].points IN points[Len(points)]
CanvasPiece(pieces, kind, points) == Append(pieces, [kind |-> kind, from |-> IF pieces = <<>> THEN points[1] ELSE CanvasLast(pieces), points |-> points, i |-> 1])
CanvasMove(pieces, p) == CanvasPiece(pieces, "move", <<p>>)
\* A line to a point, which starts a subpath there where there's none.
CanvasLine(pieces, p) == IF pieces = <<>> THEN CanvasMove(pieces, p) ELSE CanvasPiece(pieces, "line", <<p>>)
CanvasBegun(pieces, p) == IF pieces = <<>> THEN CanvasMove(pieces, p) ELSE pieces
\* Where the last subpath starts.
CanvasStartOf(pieces) == LET i == CHOOSE k \in DOMAIN pieces : pieces[k].kind = "move" /\ \A later \in (k + 1)..Len(pieces) : pieces[later].kind # "move" IN pieces[i].points[1]
CanvasClose(pieces) ==
  IF pieces = <<>> THEN pieces ELSE IF pieces[Len(pieces)].kind \in {"move", "close"} THEN pieces ELSE CanvasPiece(pieces, "close", <<CanvasStartOf(pieces)>>)
\* An arc of an ellipse, which a line leads to. It's a whole ellipse where the angles are a turn or more apart in the arc's direction.
CanvasArc(pieces, matrix, x, y, radiusX, radiusY, rotation, start, end, isReversed) ==
  LET full == NumMul(NumFromInt(2), MatrixPi)
      apart == IF isReversed THEN NumSub(start, end) ELSE NumSub(end, start)
      rest == NumSub(apart, NumMul(full, MathFloor(NumDiv(apart, full))))
      \* Different angles of the same point go all the way round, as in every browser.
      size == IF ~NumLess(apart, full) \/ (NumIsZero(rest) /\ ~NumIsZero(apart)) THEN full ELSE rest
      sweep == IF isReversed THEN NumNeg(size) ELSE size
      \* An angle too large to add a turn to.
      begin == IF NumLess(NumMul(full, full), NumAbs(start)) THEN MathAtan2(MathSin(start), MathCos(start)) ELSE start
      cosine == MathCos(rotation)
      sine == MathSin(rotation)
      At(angle) ==
        LET along == NumMul(radiusX, MathCos(angle)) aside == NumMul(radiusY, MathSin(angle)) IN
        <<NumAdd(x, NumSub(NumMul(cosine, along), NumMul(sine, aside))), NumAdd(y, NumAdd(NumMul(sine, along), NumMul(cosine, aside)))>>
      from == At(start)
      led == CanvasLine(pieces, PathMapped(matrix, from))
      curves == PathMappedAll(matrix, PathSpan(<<x, y>>, <<radiusX, radiusY>>, cosine, sine, begin, sweep, from, At(NumAdd(begin, sweep)), 1))
  IN IF NumIsZero(size) \/ (NumIsZero(radiusX) /\ NumIsZero(radiusY)) THEN CanvasLine(led, PathMapped(matrix, At(end))) ELSE led \o curves
