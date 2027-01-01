\* Drawing (OpenGL ES 2.0 §2.8 to §2.13, §3 and §4.1, and the same of OpenGL ES 3.0). All vertices of a draw are shaded at once. A primitive is then
\*   [corners, planes, depth, isFront, spans, point], with the numbers of its three vertices, where a line has the second one twice and a point has one. Each of
\* planes is [x, y, c], a function of a pixel's column and row: the weights of the three vertices, divided by w, and the sum of the three. depth is another one. A span
\* is <<row, column, count>>, and point is the center and the size of a point, or Absent.
\* The fragments of some primitives are shaded at once too, and then put into the framebuffer in order. Pixels are covered by the rule of their centers, where vertices
\* are first moved to the nearest of 16 places in a pixel.
GlModesDrawn == {GLenum.POINTS, GLenum.LINES, GLenum.LINE_LOOP, GLenum.LINE_STRIP, GLenum.TRIANGLES, GLenum.TRIANGLE_STRIP, GLenum.TRIANGLE_FAN}
GlPlane(x, y, c) == [x |-> x, y |-> y, c |-> c]
GlPlaneAt(plane, x, y) == NumAdd(NumAdd(NumMul(plane.x, x), NumMul(plane.y, y)), plane.c)
GlPlaneSum(planes, shares) ==
  LET Of(field) == WebFold(LAMBDA sum, k : NumAdd(sum, NumMul(planes[k][field], shares[k])), PosZero, GlslSpan(1, Len(planes))) IN GlPlane(Of("x"), Of("y"), Of("c"))

\* Attributes: the value of one for a vertex and an instance, as the components of its kind.
GlAttributeKind(one) == IF ~one.isInteger THEN "float" ELSE IF one.type \in {GLenum.BYTE, GLenum.SHORT, GLenum.INT} THEN "int" ELSE "uint"
GlVertexBytes(one) == IF one.type \in GlPackedTypes THEN 4 ELSE one.size * ElementSize(GlMoreAttributeTypes[one.type])
GlStride(one) == IF one.stride = 0 THEN GlVertexBytes(one) ELSE one.stride
GlNormals == (GLenum.BYTE :> 127) @@ (GLenum.UNSIGNED_BYTE :> 255) @@ (GLenum.SHORT :> 32767) @@ (GLenum.UNSIGNED_SHORT :> 65535) @@ (GLenum.INT :> 2147483647)
GlNormalized(n, most) == MathFround(MathMax2(NumFromInt(-1), NumDiv(n, most)))
GlUnpackedVertex(one, bytes) ==
  LET word == RawBytesToNumeric("uint32", bytes, TRUE).value
      isSigned == one.type = GLenum.INT_2_10_10_10_REV
      Bits(shift, width) ==
        LET n == NumToInt(NumBitwiseAND(NumUnsignedRightShift(word, NumFromInt(shift)), NumFromInt(2 ^ width - 1)))
            whole == IF isSigned /\ n >= 2 ^ (width - 1) THEN n - 2 ^ width ELSE n
        IN IF one.isNormalized THEN GlNormalized(NumFromInt(whole), NumFromInt(IF isSigned THEN 2 ^ (width - 1) - 1 ELSE 2 ^ width - 1)) ELSE NumFromInt(whole)
  IN <<Bits(0, 10), Bits(10, 10), Bits(20, 10), Bits(30, 2)>>
GlVertexAt(one, block, at) ==
  LET type == GlMoreAttributeTypes[one.type]
      size == ElementSize(type)
      bytes == BlockBytes(block, one.offset + at * GlStride(one), GlVertexBytes(one))
      most == IF one.type = GLenum.UNSIGNED_INT THEN GlOnes ELSE NumFromInt(GlNormals[one.type])
      Part(k) == LET n == RawBytesToNumeric(type, SubSeq(bytes, (k - 1) * size + 1, k * size), TRUE).value IN IF one.isNormalized /\ one.type \in DOMAIN GlNormals \cup {GLenum.UNSIGNED_INT} THEN GlNormalized(n, most) ELSE IF one.isInteger THEN n ELSE MathFround(n)
  IN IF one.type \in GlPackedTypes THEN GlUnpackedVertex(one, bytes) ELSE [k \in 1..4 |-> IF k <= one.size THEN Part(k) ELSE IF k = 4 THEN OneNum ELSE PosZero] \o <<>>
\* The greatest vertex of an array's data and one more: as many as its buffer has.
GlVertexRoom(s, one) ==
  LET rest == Slots(s, one.buffer).block.size - one.offset - GlVertexBytes(one) IN IF rest < 0 THEN 0 ELSE rest \div GlStride(one) + 1

\* Primitives: the three corners of each, as places in the list of vertices.
GlPrimitives(mode, n) ==
  LET Every(count, One(_)) == [i \in 1..count |-> One(i)] \o <<>> IN
  CASE mode = GLenum.POINTS -> Every(n, LAMBDA i : <<i, i, i>>)
    [] mode = GLenum.LINES -> Every(n \div 2, LAMBDA i : <<2 * i - 1, 2 * i, 2 * i>>)
    [] mode = GLenum.LINE_STRIP -> Every(IntegerMax(0, n - 1), LAMBDA i : <<i, i + 1, i + 1>>)
    [] mode = GLenum.LINE_LOOP -> IF n < 2 THEN <<>> ELSE Every(n, LAMBDA i : LET next == (i % n) + 1 IN <<i, next, next>>)
    [] mode = GLenum.TRIANGLES -> Every(n \div 3, LAMBDA i : <<3 * i - 2, 3 * i - 1, 3 * i>>)
    [] mode = GLenum.TRIANGLE_STRIP -> Every(IntegerMax(0, n - 2), LAMBDA i : IF i % 2 = 1 THEN <<i, i + 1, i + 2>> ELSE <<i + 1, i, i + 2>>)
    [] OTHER -> Every(IntegerMax(0, n - 2), LAMBDA i : <<1, i + 1, i + 2>>)
\* Clipping (§2.13). A corner is [p, shares], its position and the weights of the three vertices. Each plane is a function of a position that isn't negative inside. The
\* sides of the volume are far outside of the viewport, whose own sides cut the spans.
GlGuard == NumFromInt(8)
GlInside(k, p) ==
  CASE k = 1 -> NumAdd(p[4], p[3]) [] k = 2 -> NumSub(p[4], p[3]) [] k = 3 -> NumAdd(NumMul(GlGuard, p[4]), p[1]) [] k = 4 -> NumSub(NumMul(GlGuard, p[4]), p[1]) [] k = 5 -> NumAdd(NumMul(GlGuard, p[4]), p[2]) [] OTHER -> NumSub(NumMul(GlGuard, p[4]), p[2])
GlCut(corners, k) ==
  LET n == Len(corners)
      Far(i) == GlInside(k, corners[i].p)
      Mix(one, other, t) == LET Of(a, b) == [i \in DOMAIN a |-> NumAdd(NumMul(a[i], NumSub(OneNum, t)), NumMul(b[i], t))] \o <<>> IN [p |-> Of(one.p, other.p), shares |-> Of(one.shares, other.shares)]
      Side(i) ==
        LET next == (i % n) + 1
            a == Far(i)
            b == Far(next)
            isIn == ~NumLess(a, PosZero)
            isNextIn == ~NumLess(b, PosZero)
            edge == IF isIn THEN Mix(corners[i], corners[next], NumDiv(a, NumSub(a, b))) ELSE Mix(corners[next], corners[i], NumDiv(b, NumSub(b, a)))
        IN (IF isIn THEN <<corners[i]>> ELSE <<>>) \o (IF isIn # isNextIn THEN <<edge>> ELSE <<>>)
  IN FoldLeftSeq([i \in 1..n |-> Side(i)] \o <<>>)
\* The corners of a primitive inside of the volume. One with a position that is no number isn't drawn.
GlClip(corners) ==
  LET outside == {k \in 1..6 : \E i \in DOMAIN corners : NumLess(GlInside(k, corners[i].p), PosZero)}
      isOdd == \E i \in DOMAIN corners : \E k \in 1..4 : ~NumIsFinite(corners[i].p[k])
      cut == WebFold(LAMBDA held, k : IF k \in outside /\ held # <<>> THEN GlCut(held, k) ELSE held, corners, GlslSpan(1, 6))
  IN IF isOdd THEN <<>> ELSE IF \E i \in DOMAIN cut : ~NumLess(PosZero, cut[i].p[4]) THEN <<>> ELSE cut

\* Where a corner is in the window: [x, y, z, w], with x and y in sixteenths of a pixel, and w the inverse of the position's.
GlSixteen == NumFromInt(16)
GlInWindow(view, corner) ==
  LET p == corner.p
      w == NumDiv(OneNum, p[4])
      Side(k) == NumToInt(MathRound(NumMul(GlSixteen, NumAdd(NumMul(NumAdd(NumMul(p[k], w), OneNum), view.half[k]), view.from[k]))))
  IN [x |-> Side(1), y |-> Side(2), z |-> NumAdd(NumMul(NumMul(p[3], w), view.deep[1]), view.deep[2]), w |-> w, shares |-> corner.shares]
\* The first row or column whose center isn't before a place in sixteenths.
GlFirst(n) == -((8 - n) \div 16)
\* The spans of a triangle within a box.
GlTriangleSpans(a, b, c, box) ==
  LET low == IntegerMin(a.y, IntegerMin(b.y, c.y))
      high == IntegerMax(a.y, IntegerMax(b.y, c.y))
      from == IntegerMax(box[2], GlFirst(low))
      to == IntegerMin(box[2] + box[4], GlFirst(high))
      Edge(one, other) == IF one.y < other.y THEN [low |-> one.y, high |-> other.y, x |-> one.x, run |-> NumFromInt(other.x - one.x), rise |-> NumFromInt(16 * (other.y - one.y)), down |-> NumFromInt(other.y - one.y)] ELSE [low |-> other.y, high |-> one.y, x |-> other.x, run |-> NumFromInt(one.x - other.x), rise |-> NumFromInt(16 * (one.y - other.y)), down |-> NumFromInt(one.y - other.y)]
      edges == SelectSeq(<<Edge(a, b), Edge(b, c), Edge(c, a)>>, LAMBDA edge : edge.low # edge.high)
      \* The first column whose center isn't left of an edge in a row.
      Column(edge, y) == NumToInt(MathCeil(NumDiv(NumAdd(NumMul(NumFromInt(edge.x - 8), edge.down), NumMul(NumFromInt(y - edge.low), edge.run)), edge.rise)))
      Row(row) ==
        LET y == 16 * row + 8
            met == SelectSeq(edges, LAMBDA edge : edge.low <= y /\ y < edge.high)
            one == Column(met[1], y)
            other == Column(met[2], y)
            start == IntegerMax(box[1], IntegerMin(one, other))
            end == IntegerMin(box[1] + box[3], IntegerMax(one, other))
        IN IF Len(met) < 2 THEN <<>> ELSE IF start >= end THEN <<>> ELSE <<<<row, start, end - start>>>>
  IN FoldLeftSeq([i \in 1..IntegerMax(0, to - from) |-> Row(from + i - 1)] \o <<>>)
\* Twice the area of a triangle, in pixels.
GlArea(a, b, c) == NumDiv(NumSub(NumMul(NumFromInt(b.x - a.x), NumFromInt(c.y - a.y)), NumMul(NumFromInt(c.x - a.x), NumFromInt(b.y - a.y))), NumFromInt(256))
\* The planes of the weights of three places in the window, at the centers of pixels.
GlWeights(a, b, c, area) ==
  LET Of(one, other) ==
        LET dx == NumDiv(NumFromInt(one.y - other.y), GlSixteen)
            dy == NumDiv(NumFromInt(other.x - one.x), GlSixteen)
            At(n) == NumDiv(NumFromInt(8 - n), GlSixteen)
        IN GlPlane(NumDiv(dx, area), NumDiv(dy, area), NumDiv(NumAdd(NumMul(dx, At(one.x)), NumMul(dy, At(one.y))), area))
  IN <<Of(b, c), Of(c, a), Of(a, b)>>
\* A primitive of some places in the window, whose own weights are planes.
GlMade(corners, places, planes, isFront, spans, point) ==
  LET Share(k) == GlPlaneSum(planes, [i \in DOMAIN places |-> NumMul(places[i].w, places[i].shares[k])] \o <<>>)
      isEven == \A i \in DOMAIN places : places[i].w = places[1].w
      \* Without perspective the weights are the plain ones.
      Plain(k) == GlPlaneSum(planes, [i \in DOMAIN places |-> places[i].shares[k]] \o <<>>)
  IN [corners |-> corners, shares |-> IF isEven THEN <<Plain(1), Plain(2), Plain(3)>> ELSE <<Share(1), Share(2), Share(3)>>, isEven |-> isEven, inverse |-> GlPlaneSum(planes, [i \in DOMAIN places |-> places[i].w] \o <<>>),
      depth |-> GlPlaneSum(planes, [i \in DOMAIN places |-> places[i].z] \o <<>>), isFront |-> isFront, spans |-> spans, point |-> point]
\* The fragments of a line, of which each column has one, or each row of a steep one. The last end isn't drawn.
GlLineSpans(a, b, box) ==
  LET isWide == NumToInt(NumAbs(NumFromInt(b.x - a.x))) >= NumToInt(NumAbs(NumFromInt(b.y - a.y)))
      Long(p) == IF isWide THEN p.x ELSE p.y
      Short(p) == IF isWide THEN p.y ELSE p.x
      isForward == Long(a) < Long(b)
      from == IF isForward THEN GlFirst(Long(a)) ELSE GlFirst(Long(b) + 1)
      to == IF isForward THEN GlFirst(Long(b)) ELSE GlFirst(Long(a) + 1)
      length == NumFromInt(Long(b) - Long(a))
      At(n) == NumToInt(MathFloor(NumDiv(NumAdd(NumFromInt(Short(a)), NumDiv(NumMul(NumFromInt((16 * n) + 8 - Long(a)), NumFromInt(Short(b) - Short(a))), length)), GlSixteen)))
      side == IF isWide THEN 1 ELSE 2
      first == IntegerMax(from, box[side])
      last == IntegerMin(to, box[side] + box[side + 2])
      One(n) ==
        LET other == At(n)
            x == IF isWide THEN n ELSE other
            y == IF isWide THEN other ELSE n
        IN IF x \in box[1]..(box[1] + box[3] - 1) /\ y \in box[2]..(box[2] + box[4] - 1) THEN <<<<y, x, 1>>>> ELSE <<>>
  IN FoldLeftSeq([i \in 1..IntegerMax(0, last - first) |-> One(first + i - 1)] \o <<>>)
GlLinePlanes(a, b) ==
  LET isWide == NumToInt(NumAbs(NumFromInt(b.x - a.x))) >= NumToInt(NumAbs(NumFromInt(b.y - a.y)))
      long == IF isWide THEN NumFromInt(b.x - a.x) ELSE NumFromInt(b.y - a.y)
      step == NumDiv(GlSixteen, long)
      start == NumDiv(NumFromInt(8 - (IF isWide THEN a.x ELSE a.y)), long)
      other == IF isWide THEN GlPlane(step, PosZero, start) ELSE GlPlane(PosZero, step, start)
  IN <<GlPlane(NumNeg(other.x), NumNeg(other.y), NumSub(OneNum, other.c)), other>>
GlUnitShares == <<<<OneNum, PosZero, PosZero>>, <<PosZero, OneNum, PosZero>>, <<PosZero, PosZero, OneNum>>>>
\* The primitives to draw for three vertices: none, one, or more where it is clipped. positions has the lanes of the four components, and sizes those of points.
GlAssembled(view, mode, corners, positions, sizes) ==
  LET count == CASE mode = GLenum.POINTS -> 1 [] mode \in {GLenum.LINES, GLenum.LINE_LOOP, GLenum.LINE_STRIP} -> 2 [] OTHER -> 3
      ends == [i \in 1..count |-> [p |-> [k \in 1..4 |-> GlslOne(positions[k], corners[i])] \o <<>>, shares |-> GlUnitShares[i]]] \o <<>>
      kept == IF count = 3 THEN GlClip(ends) ELSE IF count = 2 THEN GlLineClip(ends) ELSE IF GlIsPointIn(ends[1].p) THEN ends ELSE <<>>
      places == [i \in DOMAIN kept |-> GlInWindow(view, kept[i])] \o <<>>
      box == view.box
      size == GlslOne(sizes, corners[1])
      held == IF NumIsNaN(size) THEN OneNum ELSE MathMin2(NumFromInt(GlMost), MathMax2(OneNum, size))
      half == NumMul(held, GlslHalf)
      x == NumDiv(NumFromInt(places[1].x), GlSixteen)
      y == NumDiv(NumFromInt(places[1].y), GlSixteen)
      First(at) == NumToInt(MathCeil(NumSub(at, GlslHalf)))
      square == CanvasMeet(box, <<First(NumSub(x, half)), First(NumSub(y, half)), First(NumAdd(x, half)) - First(NumSub(x, half)), First(NumAdd(y, half)) - First(NumSub(y, half))>>)
      rows == IF square = Absent THEN <<>> ELSE [i \in 1..square[4] |-> <<square[2] + i - 1, square[1], square[3]>>] \o <<>>
      One(i) ==
        LET a == places[1]
            b == places[i + 1]
            c == places[i + 2]
            area == GlArea(a, b, c)
            isFront == NumLess(PosZero, area) = (view.front = GLenum.CCW)
            isCulled == view.cull \in {GLenum.FRONT_AND_BACK, IF isFront THEN GLenum.FRONT ELSE GLenum.BACK}
            spans == GlTriangleSpans(a, b, c, box)
            made == GlMade(corners, <<a, b, c>>, GlWeights(a, b, c, area), isFront, spans, Absent)
            slope == MathMax2(NumAbs(made.depth.x), NumAbs(made.depth.y))
            moved == [made EXCEPT !.depth.c = NumAdd(@, NumAdd(NumMul(slope, view.offset[1]), NumMul(view.unit, view.offset[2])))]
        IN IF NumIsZero(area) \/ isCulled THEN <<>> ELSE IF spans = <<>> THEN <<>> ELSE <<IF view.offset = Absent THEN made ELSE moved>>
      spans == GlLineSpans(places[1], places[2], box)
      flat == GlPlane(PosZero, PosZero, OneNum)
  IN CASE kept = <<>> \/ box = Absent -> <<>>
       [] count = 3 -> IF Len(places) < 3 THEN <<>> ELSE FoldLeftSeq([i \in 1..(Len(places) - 2) |-> One(i)] \o <<>>)
       [] count = 2 -> IF spans = <<>> THEN <<>> ELSE <<GlMade(corners, places, GlLinePlanes(places[1], places[2]), TRUE, spans, Absent)>>
       [] OTHER -> IF rows = <<>> THEN <<>> ELSE <<GlMade(corners, places, <<flat>>, TRUE, rows, [x |-> x, y |-> y, size |-> held])>>
GlIsPointIn(p) == (\A k \in 1..4 : NumIsFinite(p[k])) /\ NumLess(PosZero, p[4]) /\ \A k \in 1..6 : ~NumLess(GlInside(k, p), PosZero)
\* A line is a polygon of two corners that are cut once.
GlLineClip(ends) ==
  LET Cut(held, k) ==
        LET a == GlInside(k, held[1].p)
            b == GlInside(k, held[2].p)
            isIn == ~NumLess(a, PosZero)
            isNextIn == ~NumLess(b, PosZero)
            At(one, other, t) == LET Of(x, y) == [i \in DOMAIN x |-> NumAdd(NumMul(x[i], NumSub(OneNum, t)), NumMul(y[i], t))] \o <<>> IN [p |-> Of(one.p, other.p), shares |-> Of(one.shares, other.shares)]
        IN IF held = <<>> THEN <<>> ELSE IF isIn /\ isNextIn THEN held ELSE IF ~isIn /\ ~isNextIn THEN <<>> ELSE IF isIn THEN <<held[1], At(held[1], held[2], NumDiv(a, NumSub(a, b)))>> ELSE <<At(held[2], held[1], NumDiv(b, NumSub(b, a))), held[2]>>
      isOdd == \E i \in DOMAIN ends : \E k \in 1..4 : ~NumIsFinite(ends[i].p[k])
      cut == WebFold(Cut, ends, GlslSpan(1, 6))
  IN IF isOdd \/ cut = <<>> THEN <<>> ELSE IF \E i \in DOMAIN cut : ~NumLess(PosZero, cut[i].p[4]) THEN <<>> ELSE cut

\* Fragments: pieces are [primitive, span], whose fragments follow each other. A lane of them is made piece by piece.
GlLane(pieces, Of(_, _, _)) == FoldLeftSeq([i \in DOMAIN pieces |-> LET piece == pieces[i] span == piece.span IN [j \in 1..span[3] |-> Of(piece.primitive, span[2] + j - 1, span[1])]] \o <<>>)
\* A lane of a plane's values.
GlPlaneLane(pieces, Pick(_)) ==
  FoldLeftSeq([i \in DOMAIN pieces |-> LET piece == pieces[i] span == piece.span plane == Pick(piece.primitive) step == plane.x base == NumAdd(NumMul(plane.y, NumFromInt(span[1])), plane.c) IN [j \in 1..span[3] |-> NumAdd(NumMul(step, NumFromInt(span[2] + j - 1)), base)]] \o <<>>)
GlEvenLane(pieces, Of(_)) ==
  LET values == [i \in DOMAIN pieces |-> Of(pieces[i].primitive)] \o <<>> IN
  IF \A i \in DOMAIN values : values[i] = values[1] THEN <<values[1]>> ELSE FoldLeftSeq([i \in DOMAIN pieces |-> Repeat(values[i], pieces[i].span[3])] \o <<>>)
\* The pieces that cover squares of two by two, for derivatives: the four fragments of each square that a piece touches, in rows of their own.
GlSquares(pieces) ==
  FoldLeftSeq([i \in DOMAIN pieces |->
    LET span == pieces[i].span
        row == span[1] - (span[1] % 2)
        first == span[2] \div 2
        last == (span[2] + span[3] - 1) \div 2
    IN FoldLeftSeq([k \in 1..(last - first + 1) |-> LET x == 2 * (first + k - 1) IN <<[primitive |-> pieces[i].primitive, span |-> <<row, x, 2>>], [primitive |-> pieces[i].primitive, span |-> <<row + 1, x, 2>>]>>] \o <<>>)] \o <<>>)
\* Where the fragments of pieces are in the lanes of their squares.
GlInSquares(pieces) ==
  LET Widths(i) == LET span == pieces[i].span IN 4 * ((span[2] + span[3] - 1) \div 2 - span[2] \div 2 + 1)
      Next(held, i) ==
        LET span == pieces[i].span
            first == span[2] \div 2
            high == 2 * (span[1] % 2)
        IN [start |-> held.start + Widths(i), list |-> Append(held.list, [j \in 1..span[3] |-> LET x == span[2] + j - 1 IN held.start + 4 * (x \div 2 - first) + high + (x % 2) + 1])]
  IN FoldLeftSeq(WebFold(Next, [start |-> 0, list |-> <<>>], GlslSpan(1, Len(pieces))).list)
GlGather(lane, places) == IF Len(lane) = 1 THEN lane ELSE [i \in DOMAIN places |-> lane[places[i]]] \o <<>>

\* The machine for the fragments of some pieces. varyings has the lanes of each one by the vertices.
GlFragments(job, pieces) ==
  LET code == job.made.fragment
      count == WebFold(LAMBDA sum, piece : sum + piece.span[3], 0, pieces)
      isEven == \A i \in DOMAIN pieces : pieces[i].primitive.isEven
      raw == [k \in 1..3 |-> GlPlaneLane(pieces, LAMBDA one : one.shares[k])] \o <<>>
      whole == GlPlaneLane(pieces, LAMBDA one : IF one.isEven THEN GlPlane(PosZero, PosZero, OneNum) ELSE one.inverse)
      shares == IF isEven THEN raw ELSE [k \in 1..3 |-> GlslBoth(LAMBDA x, y : NumDiv(x, y), raw[k], whole)] \o <<>>
      Mixed(lane) ==
        IF Len(lane) = 1 THEN lane
        ELSE LET ends == [k \in 1..3 |-> GlEvenLane(pieces, LAMBDA one : lane[one.corners[k]])] \o <<>> IN
             IF Len(ends[1]) = 1 /\ ends[1] = ends[2] /\ ends[2] = ends[3] THEN ends[1]
             ELSE [i \in 1..count |-> MathFround(NumAdd(NumAdd(NumMul(shares[1][i], GlslOne(ends[1], i)), NumMul(shares[2][i], GlslOne(ends[2], i))), NumMul(shares[3][i], GlslOne(ends[3], i))))]
      Flat(lane) == IF Len(lane) = 1 THEN lane ELSE GlEvenLane(pieces, LAMBDA one : lane[one.corners[3]])
      Vary(mem, k) ==
        LET one == job.made.varyings[k] IN WebFold(LAMBDA held, j : [held EXCEPT ![one.to[j]] = IF one.isFlat THEN Flat(job.varied[k][j]) ELSE Mixed(job.varied[k][j])], mem, GlslSpan(1, Len(one.to)))
      varied == WebFold(Vary, Repeat(<<PosZero>>, code.mem) \o <<>>, GlslSpan(1, Len(job.made.varyings)))
      builtins == code.builtins
      Is(name) == name \in code.used
      Put(mem, name, lanes) == IF ~Is(name) THEN mem ELSE WebFold(LAMBDA held, j : [held EXCEPT ![builtins[name][j]] = lanes[j]], mem, GlslSpan(1, Len(lanes)))
      half == GlslHalf
      coord == <<GlLane(pieces, LAMBDA one, x, y : NumAdd(NumFromInt(x), half)), GlLane(pieces, LAMBDA one, x, y : NumAdd(NumFromInt(y), half)), GlslEach(LAMBDA x : MathFround(x), GlPlaneLane(pieces, LAMBDA one : one.depth)),
                 GlslEach(LAMBDA x : MathFround(x), GlPlaneLane(pieces, LAMBDA one : one.inverse))>>
      Point(one, n, isAcross) ==
        LET far == NumDiv(NumSub(NumAdd(NumFromInt(n), half), IF isAcross THEN one.point.x ELSE one.point.y), one.point.size) IN IF one.point = Absent THEN PosZero ELSE MathFround(IF isAcross THEN NumAdd(half, far) ELSE NumSub(half, far))
      one == Put(varied, N("gl_FragCoord"), coord)
      two == Put(one, N("gl_FrontFacing"), <<GlslFlat(GlEvenLane(pieces, LAMBDA p : p.isFront))>>)
      three == Put(two, N("gl_PointCoord"), <<GlLane(pieces, LAMBDA p, x, y : Point(p, x, TRUE)), GlLane(pieces, LAMBDA p, x, y : Point(p, y, FALSE))>>)
      four == IF code.version = 300 THEN Put(three, N("gl_FragDepth"), <<coord[3]>>) ELSE three
  IN GlslMain([GlslIdle EXCEPT !.mem = four, !.uni = job.uniforms[2], !.funcs = code.funcs, !.count = count, !.looks = job.looks, !.isQuad = job.isQuad], code)

\* Tests and blending (§4.1), for the fragments of one piece. A frame is [colors, depth, stencil, passed], with the images that the draw changes.
GlStencilled(op, mark, ref) ==
  CASE op = GLenum.KEEP -> mark [] op = GLenum.ZERO -> 0 [] op = GLenum.REPLACE -> ref [] op = GLenum.INCR -> IntegerMin(255, mark + 1) [] op = GLenum.DECR -> IntegerMax(0, mark - 1) [] op = GLenum.INVERT -> 255 - mark [] op = GLenum.INCR_WRAP -> (mark + 1) % 256
    [] OTHER -> (mark + 255) % 256
GlFactor(name, source, target, constant, k) ==
  LET Less(x) == NumSub(OneNum, x) IN
  CASE name = GLenum.ZERO -> PosZero [] name = GLenum.ONE -> OneNum [] name = GLenum.SRC_COLOR -> source[k] [] name = GLenum.ONE_MINUS_SRC_COLOR -> Less(source[k]) [] name = GLenum.DST_COLOR -> target[k] [] name = GLenum.ONE_MINUS_DST_COLOR -> Less(target[k])
    [] name = GLenum.SRC_ALPHA -> source[4] [] name = GLenum.ONE_MINUS_SRC_ALPHA -> Less(source[4]) [] name = GLenum.DST_ALPHA -> target[4] [] name = GLenum.ONE_MINUS_DST_ALPHA -> Less(target[4]) [] name = GLenum.CONSTANT_COLOR -> constant[k]
    [] name = GLenum.ONE_MINUS_CONSTANT_COLOR -> Less(constant[k]) [] name = GLenum.CONSTANT_ALPHA -> constant[4] [] name = GLenum.ONE_MINUS_CONSTANT_ALPHA -> Less(constant[4]) [] OTHER -> IF k = 4 THEN OneNum ELSE MathMin2(source[4], Less(target[4]))
GlBlended(rules, source, target) ==
  LET One(k) ==
        LET isAlpha == k = 4
            way == IF isAlpha THEN rules.alpha ELSE rules.color
            a == NumMul(source[k], GlFactor(way[2], source, target, rules.constant, k))
            b == NumMul(target[k], GlFactor(way[3], source, target, rules.constant, k))
        IN CASE way[1] = GLenum.FUNC_ADD -> NumAdd(a, b) [] way[1] = GLenum.FUNC_SUBTRACT -> NumSub(a, b) [] way[1] = GLenum.FUNC_REVERSE_SUBTRACT -> NumSub(b, a) [] way[1] = GLenum.MIN -> MathMin2(source[k], target[k]) [] OTHER -> MathMax2(source[k], target[k])
  IN <<One(1), One(2), One(3), One(4)>>
\* The entries of a piece in one color buffer, where alive is the lane of those that are drawn. lanes has the color, from the fragment at start.
GlColored(job, image, layer, span, alive, lanes, start) ==
  LET form == GlFormats[image.format]
      count == span[3]
      isFixed == form.kind \in {"unorm", "srgb"}
      At(k, j) == IF Len(lanes[k]) = 1 THEN lanes[k][1] ELSE lanes[k][start + j]
      Cut(c) == IF isFixed THEN <<GlClamped(c[1]), GlClamped(c[2]), GlClamped(c[3]), GlClamped(c[4])>> ELSE c
      Source(j) == Cut(<<At(1, j), At(2, j), At(3, j), At(4, j)>>)
      isOne == \A k \in 1..4 : Len(lanes[k]) = 1
      even == GlPacked(form, Source(1))
      rules == IF form.kind \in {"int", "uint"} THEN Absent ELSE job.blend
      old == GlRun(image, "plane", layer, span[2], span[1], count)
      \* A format without alpha blends as if it were 1.
      New(j) == IF rules # Absent THEN GlPacked(form, GlBlended(rules, Source(j), GlColorAt(form, old, 4 * j - 4))) ELSE IF isOne THEN even ELSE GlPacked(form, Source(j))
      mask == job.mask
      isFree == mask[1] /\ mask[2] /\ mask[3] /\ mask[4]
      Kept(j, k) == old[4 * j - 4 + k]
      Entry(j) == IF ~GlslOne(alive, j) THEN <<Kept(j, 1), Kept(j, 2), Kept(j, 3), Kept(j, 4)>> ELSE LET new == New(j) IN IF isFree THEN new ELSE <<IF mask[1] THEN new[1] ELSE Kept(j, 1), IF mask[2] THEN new[2] ELSE Kept(j, 2), IF mask[3] THEN new[3] ELSE Kept(j, 3), IF mask[4] THEN new[4] ELSE Kept(j, 4)>>
      entries == IF isOne /\ rules = Absent /\ isFree /\ GlslIsAll(alive, TRUE) THEN FoldLeftSeq(Repeat(even, count) \o <<>>) ELSE FoldLeftSeq([j \in 1..count |-> Entry(j)] \o <<>>)
  IN IF GlslIsAll(alive, FALSE) \/ ~(mask[1] \/ mask[2] \/ mask[3] \/ mask[4]) THEN image ELSE [image EXCEPT !.plane = BlockStore(@, 4 * GlPlaceAt(image, layer, span[2], span[1]), entries)]
\* One piece, whose fragments start after start in the lanes of out: dead, depths and colors.
GlMergePiece(job, frame, piece, out, start) ==
  LET span == piece.span
      count == span[3]
      Part(lane) == IF Len(lane) = 1 THEN lane ELSE SubSeq(lane, start + 1, start + count)
      born == GlslNot(GlslFlat(Part(out.dead)))
      stencil == IF piece.primitive.isFront THEN job.stencils[1] ELSE job.stencils[2]
      marks == GlRun(frame.stencil, "marks", job.layers.stencil, span[2], span[1], count)
      And(x, y) == BitwiseInt("and", x, y)
      ref == And(stencil.ref, stencil.look)
      fits == IF job.stencils = Absent THEN <<TRUE>> ELSE GlslFlat(GlslEach(LAMBDA mark : GlPasses(stencil.test, NumFromInt(ref), NumFromInt(And(mark, stencil.look))), marks))
      depths == GlRun(frame.depth, "plane", job.layers.depth, span[2], span[1], count)
      form == GlFormats[frame.depth.format]
      plane == piece.primitive.depth
      base == NumAdd(NumMul(plane.y, NumFromInt(span[1])), plane.c)
      own == IF out.depths = Absent THEN [j \in 1..count |-> NumAdd(NumMul(plane.x, NumFromInt(span[2] + j - 1)), base)] ELSE LET lane == Part(out.depths) IN [j \in 1..count |-> GlslOne(lane, j)]
      news == [j \in 1..count |-> GlDepthPacked(form, GlClamped(own[j]))]
      isNear == IF job.depth = Absent THEN <<TRUE>> ELSE IF job.depth.test = GLenum.ALWAYS THEN <<TRUE>> ELSE GlslFlat([j \in 1..count |-> GlPasses(job.depth.test, news[j], depths[j])])
      tried == GlslAnd(born, fits)
      alive == GlslAnd(tried, isNear)
      Mark(j) ==
        LET mark == marks[j] IN
        IF ~GlslOne(born, j) THEN mark ELSE GlMarked(mark, GlStencilled(IF ~GlslOne(fits, j) THEN stencil.ops[1] ELSE IF ~GlslOne(isNear, j) THEN stencil.ops[2] ELSE stencil.ops[3], mark, stencil.ref), stencil.write)
      marked == IF job.stencils = Absent THEN frame.stencil ELSE [frame.stencil EXCEPT !.marks = BlockStore(@, GlPlaceAt(frame.stencil, job.layers.stencil, span[2], span[1]), [j \in 1..count |-> Mark(j)] \o <<>>)]
      isDeep == job.depth # Absent /\ (IF job.depth = Absent THEN FALSE ELSE job.depth.isWritten) /\ ~GlslIsAll(alive, FALSE)
      deep == IF isDeep THEN [frame.depth EXCEPT !.plane = BlockStore(@, GlPlaceAt(frame.depth, job.layers.depth, span[2], span[1]), [j \in 1..count |-> IF GlslOne(alive, j) THEN news[j] ELSE depths[j]] \o <<>>)] ELSE frame.depth
      colors == [i \in DOMAIN frame.colors |-> IF frame.colors[i] = Absent \/ out.colors[i] = Absent THEN frame.colors[i] ELSE GlColored(job, frame.colors[i], job.layers.colors[i], span, alive, out.colors[i], start)] \o <<>>
      \* With both depth and stencil in one image, the two parts are put together at the end.
  IN [colors |-> colors, depth |-> deep, stencil |-> marked, passed |-> frame.passed \/ ~GlslIsAll(alive, FALSE)]
\* What the shader gave for the pieces: the components of each color buffer, from the built-in variables or the outputs.
GlOutputs(job, m, pieces) ==
  LET code == job.made.fragment
      places == IF job.isQuad THEN GlInSquares(pieces) ELSE <<>>
      Of(at) == IF job.isQuad THEN GlGather(m.mem[at], places) ELSE m.mem[at]
      outputs == GlDeclared(code, "output")
      From(i) ==
        IF code.version = 100 THEN IF N("gl_FragColor") \in code.used THEN IF i = 1 THEN code.builtins[N("gl_FragColor")] ELSE <<>> ELSE IF N("gl_FragData") \in code.used THEN SubSeq(code.builtins[N("gl_FragData")], 4 * i - 3, 4 * i) ELSE <<>>
        ELSE LET found == SelectSeq(outputs, LAMBDA one : GlOutputPlace(one, i) # Absent) IN IF found = <<>> THEN <<>> ELSE GlOutputPlace(found[1], i)
      Lanes(i) == LET picks == From(i) IN IF picks = <<>> THEN Absent ELSE [k \in 1..4 |-> IF k <= Len(picks) THEN Of(picks[k]) ELSE <<IF k = 4 THEN OneNum ELSE PosZero>>] \o <<>>
      isDeep == IF code.version = 300 THEN N("gl_FragDepth") \in code.used ELSE FALSE
  IN [dead |-> IF job.isQuad THEN GlGather(m.dead, places) ELSE m.dead, depths |-> IF isDeep THEN Of(code.builtins[N("gl_FragDepth")][1]) ELSE Absent, colors |-> [i \in DOMAIN job.places.colors |-> Lanes(i)] \o <<>>]
\* The addresses of what an output gives for the color buffer i, or Absent.
GlOutputPlace(one, i) ==
  LET first == IF GlslLocationOf(one) = Absent THEN 0 ELSE GlslLocationOf(one)
      item == IF one.type.k = "array" THEN one.type.item ELSE one.type
      count == IF one.type.k = "array" THEN one.type.n ELSE 1
      at == i - 1 - first
  IN IF at \in 0..(count - 1) THEN SubSeq(one.picks, at * item.n + 1, (at + 1) * item.n) ELSE Absent
GlBatch == 4096
\* The pieces of primitives in lists of about as many fragments as a batch has.
GlBatches(primitives) ==
  LET pieces == ConcatMap(primitives, LAMBDA one : [i \in DOMAIN one.spans |-> [primitive |-> one, span |-> one.spans[i]]] \o <<>>)
      Next(held, i) ==
        LET count == held.count + pieces[i].span[3] IN
        IF count > GlBatch /\ held.count > 0 THEN [from |-> i, count |-> pieces[i].span[3], lists |-> Append(held.lists, SubSeq(pieces, held.from, i - 1))] ELSE [held EXCEPT !.count = count]
      all == WebFold(Next, [from |-> 1, count |-> 0, lists |-> <<>>], GlslSpan(1, Len(pieces)))
  IN IF pieces = <<>> THEN <<>> ELSE Append(all.lists, SubSeq(pieces, all.from, Len(pieces)))
GlShadeBatch(job, frame, pieces) ==
  LET m == GlFragments(job, IF job.isQuad THEN GlSquares(pieces) ELSE pieces)
      out == GlOutputs(job, m, pieces)
      Next(held, piece) == [start |-> held.start + piece.span[3], frame |-> GlMergePiece(job, held.frame, piece, out, held.start)]
  IN WebFold(Next, [start |-> 0, frame |-> frame], pieces).frame

\* The draw as a whole. elements is the list of the vertices in order, and count that of the instances.
GlStencilOf(s, this, names, bits) ==
  LET Of(i) == GlGet(s, this, names[i]) IN
  [test |-> Of(1), ref |-> IntegerMin(255, IntegerMax(0, Of(2))), look |-> GlLowByte(Of(3)), write |-> GlLowByte(Of(4)), ops |-> <<Of(5), Of(6), Of(7)>>]
GlStencilNames ==
  << <<GLenum.STENCIL_FUNC, GLenum.STENCIL_REF, GLenum.STENCIL_VALUE_MASK, GLenum.STENCIL_WRITEMASK, GLenum.STENCIL_FAIL, GLenum.STENCIL_PASS_DEPTH_FAIL, GLenum.STENCIL_PASS_DEPTH_PASS>>,
     <<GLenum.STENCIL_BACK_FUNC, GLenum.STENCIL_BACK_REF, GLenum.STENCIL_BACK_VALUE_MASK, GLenum.STENCIL_BACK_WRITEMASK, GLenum.STENCIL_BACK_FAIL, GLenum.STENCIL_BACK_PASS_DEPTH_FAIL, GLenum.STENCIL_BACK_PASS_DEPTH_PASS>> >>
\* The units and the kinds of the samplers that a program uses, as <<unit, dim>>, each with the types.
GlSamplersOf(slots) ==
  LET made == slots.made
      Cells(one) == IF one.type.k # "sampler" THEN <<>> ELSE [k \in 1..one.size |-> [unit |-> NumToInt(slots.values[one.variable][one.at + k][1]), type |-> one.type]] \o <<>>
  IN ConcatMap(SelectSeq(made.uniforms, LAMBDA one : one.variable # <<>>), Cells)
GlUniformsOf(s, this, slots, code) ==
  LET range == GlGet(s, this, GLenum.DEPTH_RANGE)
      start == <<<<MathFround(range[1])>>, <<MathFround(range[2])>>, <<MathFround(NumSub(range[2], range[1]))>>>> \o Repeat(<<PosZero>>, code.uni - 3)
      Put(uni, one) == LET values == slots.values[one.name] IN WebFold(LAMBDA held, k : [held EXCEPT ![one.picks[k]] = values[k]], uni, GlslSpan(1, Len(one.picks)))
  IN WebFold(Put, GlBlockValues(s, this, slots, code, start), GlUsed(code, "uniform"))
\* What each attribute reads: [one, values], where an instanced array has a value for each instance alone.
GlAttributeLanes(s, this, location, elements, instance, type, n) ==
  LET one == GlArrays(s, this).list[location + 1]
      current == Slots(s, this).currents[location + 1]
      block == Slots(s, one.buffer).block
      value == GlVertexAt(one, block, instance \div IntegerMax(1, one.divisor))
      all == [i \in DOMAIN elements |-> GlVertexAt(one, block, elements[i])]
  IN IF ~one.isEnabled THEN [k \in 1..n |-> <<current.list[k]>>] \o <<>> ELSE IF one.divisor > 0 THEN [k \in 1..n |-> <<value[k]>>] \o <<>> ELSE [k \in 1..n |-> [i \in DOMAIN all |-> all[i][k]] \o <<>>] \o <<>>
\* Shades the vertices elements, each once: [positions, sizes, varied, m].
GlVertices(s, this, slots, job, elements, instance) ==
  LET code == slots.made.vertex
      Attribute(mem, one) ==
        LET columns == GlColumns(one.type)
            n == GlslSize(one.type) \div columns
            lanes == FoldLeftSeq([c \in 1..columns |-> GlAttributeLanes(s, this, one.location + c - 1, elements, instance, one.type, n)] \o <<>>)
        IN WebFold(LAMBDA held, k : [held EXCEPT ![one.picks[k]] = lanes[k]], mem, GlslSpan(1, Len(lanes)))
      given == WebFold(Attribute, Repeat(<<PosZero>>, code.mem) \o <<>>, slots.made.attributes)
      Put(mem, name, lane) == IF name \notin code.used THEN mem ELSE [mem EXCEPT ![code.builtins[name][1]] = lane]
      full == IF code.version = 300 THEN Put(Put(given, N("gl_VertexID"), [i \in DOMAIN elements |-> NumFromInt(elements[i])]), N("gl_InstanceID"), <<NumFromInt(instance)>>) ELSE given
      m == GlslMain([GlslIdle EXCEPT !.mem = full, !.uni = job.uniforms[1], !.funcs = code.funcs, !.count = Len(elements), !.looks = job.looks], code)
      Lanes(picks) == [k \in DOMAIN picks |-> m.mem[picks[k]]] \o <<>>
  IN [positions |-> Lanes(code.builtins[N("gl_Position")]), sizes |-> m.mem[code.builtins[N("gl_PointSize")][1]], varied |-> [k \in DOMAIN slots.made.varyings |-> Lanes(slots.made.varyings[k].from)] \o <<>>, mem |-> m.mem]
GlJob(s, this, slots) ==
  LET state == Slots(s, this).state
      targets == GlTargets(s, this)
      samplers == GlSamplersOf(slots)
      looks == WebFold(LAMBDA held, one : (<<one.unit, one.type.dim>> :> GlLookAt(s, this, one.unit + 1, one.type.dim)) @@ held, <<>>, samplers)
      Of(place) == IF place = Absent THEN Absent ELSE GlImageAt(s, place)
      depth == Of(targets.depth)
      stencil == Of(targets.stencil)
      port == state[GLenum.VIEWPORT]
      range == state[GLenum.DEPTH_RANGE]
      reach == GlReach(s, this)
      Half(n) == NumDiv(NumFromInt(n), GlslTwo)
      fragment == slots.made.fragment
      isOffset == state[GLenum.POLYGON_OFFSET_FILL]
      view == [half |-> <<Half(port[3]), Half(port[4])>>, from |-> <<NumFromInt(port[1]), NumFromInt(port[2])>>, deep |-> <<NumDiv(NumSub(range[2], range[1]), GlslTwo), NumDiv(NumAdd(range[1], range[2]), GlslTwo)>>,
               box |-> IF reach = Absent THEN Absent ELSE CanvasMeet(reach, port), front |-> state[GLenum.FRONT_FACE], cull |-> IF state[GLenum.CULL_FACE] THEN state[GLenum.CULL_FACE_MODE] ELSE GLenum.NONE,
               offset |-> IF isOffset THEN <<state[GLenum.POLYGON_OFFSET_FACTOR], state[GLenum.POLYGON_OFFSET_UNITS]>> ELSE Absent, unit |-> NumDiv(OneNum, IF depth = Absent THEN OneNum ELSE NumFromInt(2 ^ IntegerMin(24, GlFormats[depth.format].bits[5])))]
      Layer(place) == IF place = Absent THEN 0 ELSE place.layer
  IN [made |-> slots.made, looks |-> looks, samplers |-> samplers, view |-> view, places |-> targets, frame |-> [colors |-> [i \in DOMAIN targets.colors |-> Of(targets.colors[i])] \o <<>>, depth |-> depth, stencil |-> stencil, passed |-> FALSE],
      layers |-> [colors |-> [i \in DOMAIN targets.colors |-> Layer(targets.colors[i])] \o <<>>, depth |-> Layer(targets.depth), stencil |-> Layer(targets.stencil)],
      uniforms |-> <<GlUniformsOf(s, this, slots, slots.made.vertex), GlUniformsOf(s, this, slots, fragment)>>, isQuad |-> fragment.hasSlopes \/ (fragment.hasLooks /\ \E key \in DOMAIN looks : GlHasDetail(looks[key])),
      mask |-> state[GLenum.COLOR_WRITEMASK], depth |-> IF state[GLenum.DEPTH_TEST] /\ depth # Absent THEN [test |-> state[GLenum.DEPTH_FUNC], isWritten |-> state[GLenum.DEPTH_WRITEMASK]] ELSE Absent,
      stencils |-> IF state[GLenum.STENCIL_TEST] /\ stencil # Absent THEN <<GlStencilOf(s, this, GlStencilNames[1], 8), GlStencilOf(s, this, GlStencilNames[2], 8)>> ELSE Absent,
      blend |-> IF state[GLenum.BLEND] THEN [color |-> <<state[GLenum.BLEND_EQUATION_RGB], state[GLenum.BLEND_SRC_RGB], state[GLenum.BLEND_DST_RGB]>>, alpha |-> <<state[GLenum.BLEND_EQUATION_ALPHA], state[GLenum.BLEND_SRC_ALPHA], state[GLenum.BLEND_DST_ALPHA]>>, constant |-> state[GLenum.BLEND_COLOR]] ELSE Absent]
\* Draws one instance. Where the list names most of the vertices between its least and its greatest, each of those is shaded once.
GlInstance(s, this, slots, job, mode, elements, frame, instance) ==
  LET list == elements.list
      least == WebFold(LAMBDA held, n : IntegerMin(held, n), list[1], list)
      most == WebFold(LAMBDA held, n : IntegerMax(held, n), list[1], list)
      isDense == ~elements.isPlain /\ most - least < Len(list)
      At(i) == IF isDense THEN list[i] - least + 1 ELSE i
      shaded == GlVertices(s, this, slots, job, IF isDense THEN GlslSpan(least, most - least + 1) ELSE list, instance)
      corners == elements.corners
      assembled == FoldLeftSeq([i \in DOMAIN corners |-> GlAssembled(job.view, mode, <<At(corners[i][1]), At(corners[i][2]), At(corners[i][3])>>, shaded.positions, shaded.sizes)] \o <<>>)
      drawn == WebFold(LAMBDA held, pieces : GlShadeBatch([varied |-> shaded.varied] @@ job, held, pieces), frame, GlBatches(assembled))
  IN [frame |-> IF job.isIdle THEN frame ELSE drawn, mem |-> shaded.mem, At |-> [i \in DOMAIN elements.list |-> At(i)] \o <<>>]
\* Errors of a draw ("Enabled Vertex Attributes and Range Checking", "Feedback Loops Between Textures and the Framebuffer" and §6 of both specifications). last is the
\* greatest vertex that it reads, or -1.
GlDrawError(s, this, program, last, instances) ==
  LET slots == Slots(s, program)
      arrays == GlArrays(s, this).list
      made == slots.made
      used == UNION {LET one == made.attributes[k] IN {one.location + c : c \in 0..(GlColumns(one.type) - 1)} : k \in DOMAIN made.attributes}
      isTwo == GlIsTwo(s, this)
      Kind(location) == IF arrays[location + 1].isEnabled THEN GlAttributeKind(arrays[location + 1]) ELSE Slots(s, this).currents[location + 1].kind
      isMixed == isTwo /\ \E k \in DOMAIN made.attributes : LET one == made.attributes[k] IN \E c \in 0..(GlColumns(one.type) - 1) : Kind(one.location + c) # one.type.of
      bare == \E i \in DOMAIN arrays : arrays[i].isEnabled /\ arrays[i].buffer = Null
      read == {location \in used : arrays[location + 1].isEnabled}
      isShort == \E location \in read : LET one == arrays[location + 1] IN (IF one.divisor > 0 THEN (instances - 1) \div one.divisor ELSE last) >= GlVertexRoom(s, one)
      front == [i \in 2..4 |-> GlGet(s, this, GlStencilNames[1][i])]
      back == [i \in 2..4 |-> GlGet(s, this, GlStencilNames[2][i])]
      Near(ref) == IntegerMin(255, IntegerMax(0, ref))
      isApart == Near(front[2]) # Near(back[2]) \/ GlLowByte(front[3]) # GlLowByte(back[3]) \/ GlLowByte(front[4]) # GlLowByte(back[4])
      samplers == GlSamplersOf(slots)
      clash == \E i \in DOMAIN samplers, j \in DOMAIN samplers : samplers[i].unit = samplers[j].unit /\ samplers[i].type # samplers[j].type
      targets == GlTargets(s, this)
      levels == {place \in Range(targets.colors) \cup {targets.depth, targets.stencil} : IF place = Absent THEN FALSE ELSE place.way = "level"}
      Loops(one) ==
        LET look == GlLookAt(s, this, one.unit + 1, one.type.dim) IN \E place \in levels : place.holder = look.texture /\ (~isTwo \/ (place.key % 64) \in look.base..look.top)
      outputs == GlDeclared(made.fragment, "output")
      \* A color buffer needs an output of its own kind ("Draw Buffers").
      OutKind(i) == IF made.fragment.version = 100 THEN IF i = 1 /\ {N("gl_FragColor"), N("gl_FragData")} \cap made.fragment.used # {} THEN "float" ELSE Absent ELSE LET found == SelectSeq(outputs, LAMBDA one : GlOutputPlace(one, i) # Absent) IN IF found = <<>> THEN Absent ELSE LET type == found[1].type IN IF type.k = "array" THEN type.item.of ELSE type.of
      FormKind(i) == LET kind == GlFormats[GlImageAt(s, targets.colors[i]).format].kind IN IF kind \in {"int", "uint"} THEN kind ELSE "float"
      mask == GlGet(s, this, GLenum.COLOR_WRITEMASK)
      isOther == isTwo /\ ~GlIsIdle(s, this) /\ (\E i \in DOMAIN mask : mask[i]) /\ \E i \in DOMAIN targets.colors : IF targets.colors[i] = Absent THEN FALSE ELSE OutKind(i) # FormKind(i)
  IN CASE program = Null -> GLenum.INVALID_OPERATION
       [] made = Absent -> GLenum.INVALID_OPERATION
       [] bare -> GLenum.INVALID_OPERATION
       [] ~GlCanUse(s, this, GLenum.FRAMEBUFFER_BINDING) -> GLenum.INVALID_FRAMEBUFFER_OPERATION
       [] isApart \/ clash \/ isMixed -> GLenum.INVALID_OPERATION
       [] last >= 0 /\ isShort -> GLenum.INVALID_OPERATION
       [] \E i \in DOMAIN samplers : Loops(samplers[i]) -> GLenum.INVALID_OPERATION
       [] isOther -> GLenum.INVALID_OPERATION
       [] OTHER -> GlBlockErrorOf(s, this, slots)
\* elements has the list of vertices, isPlain, whether none comes twice, and the corners of the primitives.
GlDraw(s, this, mode, elements, instances) ==
  LET program == GlGet(s, this, GLenum.CURRENT_PROGRAM)
      last == WebFold(LAMBDA most, n : IntegerMax(most, n), -1, elements.list)
      error == GlDrawError(s, this, program, last, instances)
      begun == GlBegun(s, this, GLenum.FRAMEBUFFER_BINDING)
      slots == Slots(s, program)
      job == [isIdle |-> GlIsTwo(s, this) /\ GlIsIdle(s, this)] @@ GlJob(begun, this, slots)
      \* A depth and a stencil buffer that are one image are kept apart until the end.
      isJoined == job.places.depth # Absent /\ job.places.depth = job.places.stencil
      One(held, k) ==
        LET ran == GlInstance(held.s, this, slots, job, mode, elements, held.frame, k - 1) IN [s |-> GlCaptureDraw(held.s, this, slots, mode, elements, ran), frame |-> ran.frame]
      done == WebFold(One, [s |-> begun, frame |-> job.frame], GlslSpan(1, instances))
      Put(t, place, image) == IF place = Absent THEN t ELSE GlPutImage(t, place, image)
      colored == WebFold(LAMBDA t, i : Put(t, job.places.colors[i], done.frame.colors[i]), done.s, GlslSpan(1, Len(job.places.colors)))
      deep == Put(colored, job.places.depth, IF isJoined THEN [done.frame.depth EXCEPT !.marks = done.frame.stencil.marks] ELSE done.frame.depth)
      whole == IF isJoined THEN deep ELSE Put(deep, job.places.stencil, done.frame.stencil)
  IN IF error # Absent THEN GlFail(s, this, error) ELSE IF elements.list = <<>> \/ instances = 0 THEN Ok(s, Undefined)
     ELSE IF GlIsCaptureShort(s, this, program, mode, Len(elements.corners), instances) THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE Ok(IF job.isIdle THEN done.s ELSE GlEnded(GlCounted(whole, this, done.frame.passed), this), Undefined)
GlArraysDraw(s, this, mode, first, count, instances) ==
  LET error == GlCaptureError(s, this, mode, FALSE) IN
  CASE mode \notin GlModesDrawn -> GlFail(s, this, GLenum.INVALID_ENUM)
    [] first < 0 \/ count < 0 \/ instances < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
    [] error # Absent -> GlFail(s, this, error)
    [] count > 0 /\ first - 1 > 2147483647 - count -> GlFail(s, this, GLenum.INVALID_OPERATION)
    [] count > GlLargest -> GlDraw(s, this, mode, [list |-> <<first + count - 1>>, isPlain |-> TRUE, corners |-> <<>>], instances)
    [] OTHER -> GlDraw(s, this, mode, [list |-> GlslSpan(first, count), isPlain |-> TRUE, corners |-> GlPrimitives(mode, count)], instances)
WebGLRenderingContextBase_drawArrays(s, this, a) == GlArraysDraw(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), 1)
GlIndexTypes == (GLenum.UNSIGNED_BYTE :> "uint8") @@ (GLenum.UNSIGNED_SHORT :> "uint16")
\* The indices of a draw. In WebGL 2.0 the greatest index ends a primitive and starts the next one.
GlElementsDraw(s, this, mode, count, type, offset, instances) ==
  LET types == IF GlIsTwo(s, this) \/ GlHas(s, this, "OES_element_index_uint") THEN GlIndexTypes @@ (GLenum.UNSIGNED_INT :> "uint32") ELSE GlIndexTypes
      size == ElementSize(types[type])
      buffer == GlArrays(s, this).elements
      block == Slots(s, buffer).block
      bytes == BlockBytes(block, offset, count * size)
      Whole(n) == IF n.k = "int" THEN n.i ELSE 2147483647
      list == [i \in 1..count |-> Whole(RawBytesToNumeric(types[type], SubSeq(bytes, (i - 1) * size + 1, i * size), TRUE).value)] \o <<>>
      most == CASE size = 1 -> 255 [] size = 2 -> 65535 [] OTHER -> 2147483647
      breaks == IF GlIsTwo(s, this) THEN SelectSeq(GlslSpan(1, count), LAMBDA i : list[i] = most) ELSE <<>>
      Part(from, to) == LET corners == GlPrimitives(mode, to - from + 1) IN [i \in DOMAIN corners |-> <<corners[i][1] + from - 1, corners[i][2] + from - 1, corners[i][3] + from - 1>>] \o <<>>
      ends == Append(breaks, count + 1)
      corners == IF breaks = <<>> THEN GlPrimitives(mode, count) ELSE FoldLeftSeq([i \in DOMAIN ends |-> Part(IF i = 1 THEN 1 ELSE ends[i - 1] + 1, ends[i] - 1)] \o <<>>)
      \* An index that ends a primitive stands for a vertex that is there.
      some == WebFold(LAMBDA least, n : IF n = most THEN least ELSE IntegerMin(least, n), 2147483647, list)
      kept == IF breaks = <<>> THEN list ELSE [i \in DOMAIN list |-> IF list[i] = most THEN some ELSE list[i]] \o <<>>
      error == GlCaptureError(s, this, mode, TRUE)
  IN CASE mode \notin GlModesDrawn -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] count < 0 \/ offset < 0 \/ instances < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] type \notin DOMAIN types -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] offset % size # 0 \/ buffer = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] error # Absent -> GlFail(s, this, error)
       [] count > block.size \/ (IF count > block.size THEN FALSE ELSE offset > block.size - count * size) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlDraw(s, this, mode, [list |-> IF Len(breaks) = count THEN <<>> ELSE kept, isPlain |-> FALSE, corners |-> corners], instances)
WebGLRenderingContextBase_drawElements(s, this, a) == GlElementsDraw(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlBytes(a[4]), 1)
