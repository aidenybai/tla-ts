\* Path data (SVG §9.3). A segment holds its command's code unit and its numbers.
PathUpper(c) == IF c \in 97..122 THEN c - 32 ELSE c
PathCount(c) ==
  LET u == PathUpper(c) IN
  CASE u \in {77, 76, 84} -> 2 [] u \in {72, 86} -> 1 [] u = 67 -> 6 [] u \in {83, 81} -> 4 [] u = 65 -> 7 [] u = 90 -> 0 [] OTHER -> -1
PathSkip(units, i) == IF i > Len(units) THEN i ELSE IF units[i] \in WebSpaces THEN PathSkip(units, i + 1) ELSE i
PathSkipComma(units, i) == LET j == PathSkip(units, i) IN IF j <= Len(units) /\ units[j] = 44 THEN PathSkip(units, j + 1) ELSE j
PathDigits(units, i) == IF i > Len(units) THEN i ELSE IF units[i] \in 48..57 THEN PathDigits(units, i + 1) ELSE i
PathIs(units, i, set) == i <= Len(units) /\ units[i] \in set
\* The end of the number at i, or i where there's none.
PathNumberEnd(units, i) ==
  LET start == IF PathIs(units, i, {43, 45}) THEN i + 1 ELSE i
      whole == PathDigits(units, start)
      fraction == IF PathIs(units, whole, {46}) THEN PathDigits(units, whole + 1) ELSE whole
      mantissa == IF fraction = whole + 1 THEN whole ELSE fraction
      sign == IF PathIs(units, mantissa + 1, {43, 45}) THEN mantissa + 2 ELSE mantissa + 1
  IN IF whole = start /\ fraction <= whole + 1 THEN i
     ELSE IF PathIs(units, mantissa, {69, 101}) /\ PathDigits(units, sign) > sign THEN PathDigits(units, sign) ELSE mantissa
PathNumbers(units, i, command, acc) ==
  LET end == IF command = 65 /\ Len(acc) \in {3, 4} THEN IF PathIs(units, i, {48, 49}) THEN i + 1 ELSE i ELSE PathNumberEnd(units, i)
      text == IF PathIs(units, i, {43}) THEN SubSeq(units, i + 1, end - 1) ELSE SubSeq(units, i, end - 1)
      next == Append(acc, SvgFloat(StrToNum(text)))
  IN CASE Len(acc) = PathCount(command) -> [i |-> i, v |-> acc]
       [] end = i -> [i |-> i, v |-> Absent]
       [] OTHER -> PathNumbers(units, IF Len(next) = PathCount(command) THEN PathSkip(units, end) ELSE PathSkipComma(units, end), command, next)
PathSegments(units, start, acc, repeated) ==
  LET i == PathSkip(units, start)
      isRepeat == repeated # 0 /\ i <= Len(units) /\ units[i] \in ({43, 44, 45, 46} \cup 48..57)
      c == IF isRepeat THEN repeated ELSE units[i]
      read == PathNumbers(units, IF ~isRepeat THEN PathSkip(units, i + 1) ELSE IF units[i] = 44 THEN PathSkip(units, i + 1) ELSE i, PathUpper(c), <<>>)
  IN IF i > Len(units) THEN acc
     ELSE IF PathCount(c) < 0 \/ (acc = <<>> /\ PathUpper(c) # 77) THEN acc
     ELSE IF read.v = Absent THEN acc
     ELSE PathSegments(units, read.i, Append(acc, [type |-> c, values |-> read.v]), CASE c = 77 -> 76 [] c = 109 -> 108 [] PathUpper(c) = 90 -> 0 [] OTHER -> c)
PathParse(units) == IF WebStrip(units) = N("none") THEN <<>> ELSE PathSegments(units, 1, <<>>, 0)
PathText(segments) == SvgJoin([i \in DOMAIN segments |-> SvgJoin(<<<<IF segments[i].type = 122 THEN 90 ELSE segments[i].type>>>> \o [k \in DOMAIN segments[i].values |-> SvgNumberText(segments[i].values[k])], <<32>>)], <<32>>)

PathAbsolute(segments) ==
  LET Next(acc, one) ==
        LET u == PathUpper(one.type)
            base == IF one.type = u THEN PathOrigin ELSE acc.at
            size == Len(one.values)
            values == [k \in DOMAIN one.values |-> IF u = 65 /\ k < 6 THEN one.values[k] ELSE NumAdd(one.values[k], base[IF u = 72 THEN 1 ELSE IF u = 86 THEN 2 ELSE IF u = 65 THEN k - 5 ELSE 2 - (k % 2)])] \o <<>>
            to == CASE u = 90 -> acc.start [] u = 72 -> <<values[1], acc.at[2]>> [] u = 86 -> <<acc.at[1], values[1]>> [] OTHER -> <<values[size - 1], values[size]>>
        IN [at |-> to, start |-> IF u = 77 THEN to ELSE acc.start, list |-> Append(acc.list, [type |-> u, values |-> values])]
  IN WebFold(Next, [at |-> PathOrigin, start |-> PathOrigin, list |-> <<>>], segments).list
\* Points are pairs of numbers. PathPlain turns segments into absolute moves, lines, cubic curves and closes,
\* each of which starts where the one before it ends: [kind, from, points, i], with i the segment's number.
PathAdd(p, q) == <<NumAdd(p[1], q[1]), NumAdd(p[2], q[2])>>
PathMinus(p, q) == <<NumSub(p[1], q[1]), NumSub(p[2], q[2])>>
PathTimes(p, k) == <<NumMul(p[1], k), NumMul(p[2], k)>>
PathMix(p, q, t) == PathAdd(p, PathTimes(PathMinus(q, p), t))
PathDistance(p, q) == MathHypot(PathMinus(q, p))
PathDot(p, q) == NumAdd(NumMul(p[1], q[1]), NumMul(p[2], q[2]))
PathCross(p, q) == NumSub(NumMul(p[1], q[2]), NumMul(p[2], q[1]))
PathOrigin == <<PosZero, PosZero>>
PathHalf == StrToNum(N("0.5"))
PathThird == NumDiv(OneNum, NumFromInt(3))
PathElevated(from, control, to) == <<PathMix(control, from, PathThird), PathMix(control, to, PathThird), to>>
PathPlain(segments, i, from, start, last, acc) ==
  LET segment == segments[i]
      u == PathUpper(segment.type)
      base == IF segment.type = u THEN PathOrigin ELSE from
      v == segment.values
      Point(k) == PathAdd(<<v[k], v[k + 1]>>, base)
      before == IF i = 1 THEN 0 ELSE PathUpper(segments[i - 1].type)
      mirrored == IF (u = 83 /\ before \in {67, 83}) \/ (u = 84 /\ before \in {81, 84}) THEN PathMinus(PathTimes(from, NumFromInt(2)), last) ELSE from
      Piece(kind, points) == [kind |-> kind, from |-> from, points |-> points, i |-> i]
      Next(to, control, pieces) == PathPlain(segments, i + 1, to, IF u = 77 THEN to ELSE start, control, acc \o pieces)
      Line(to) == Next(to, to, <<Piece("line", <<to>>)>>)
  IN IF i > Len(segments) THEN acc
     ELSE CASE u = 77 -> Next(Point(1), Point(1), <<Piece("move", <<Point(1)>>)>>)
            [] u = 76 -> Line(Point(1))
            [] u = 72 -> Line(<<NumAdd(v[1], base[1]), from[2]>>)
            [] u = 86 -> Line(<<from[1], NumAdd(v[1], base[2])>>)
            [] u = 90 -> Next(start, start, <<Piece("close", <<start>>)>>)
            [] u = 67 -> Next(Point(5), Point(3), <<Piece("curve", <<Point(1), Point(3), Point(5)>>)>>)
            [] u = 83 -> Next(Point(3), Point(1), <<Piece("curve", <<mirrored, Point(1), Point(3)>>)>>)
            [] u = 81 -> Next(Point(3), Point(1), <<Piece("curve", PathElevated(from, Point(1), Point(3)))>>)
            [] u = 84 -> Next(Point(1), mirrored, <<Piece("curve", PathElevated(from, mirrored, Point(1)))>>)
            [] OTHER -> Next(Point(6), Point(6), PathArc(from, v, Point(6), i))
PathPieces(segments) == PathPlain(segments, 1, PathOrigin, PathOrigin, PathOrigin, <<>>)
\* The curves of an arc by its center, radii, rotation, first angle and sweep, whose ends are given.
PathSpan(center, radii, cosine, sine, theta, sweep, from, to, i) ==
  LET quarters == NumDiv(NumAbs(sweep), NumDiv(MatrixPi, NumFromInt(2)))
      Below(k) == NumLess(NumAdd(NumFromInt(k), StrToNum(N("1e-7"))), quarters)
      count == IF Below(3) THEN 4 ELSE IF Below(2) THEN 3 ELSE IF Below(1) THEN 2 ELSE 1
      step == NumDiv(sweep, NumFromInt(count))
      kappa == NumMul(NumDiv(NumFromInt(4), NumFromInt(3)), MathTan(NumDiv(step, NumFromInt(4))))
      Angle(k) == NumAdd(theta, NumMul(step, NumFromInt(k)))
      Place(p) ==
        LET along == NumMul(p[1], radii[1])
            aside == NumMul(p[2], radii[2])
        IN PathAdd(<<NumSub(NumMul(cosine, along), NumMul(sine, aside)), NumAdd(NumMul(sine, along), NumMul(cosine, aside))>>, center)
      On(k) == <<MathCos(Angle(k)), MathSin(Angle(k))>>
      Tangent(k) == <<NumNeg(MathSin(Angle(k))), MathCos(Angle(k))>>
      End(k) == IF k = 0 THEN from ELSE IF k = count THEN to ELSE Place(On(k))
      Curve(k) ==
        [kind |-> "curve", from |-> End(k - 1), i |-> i,
         points |-> <<Place(PathAdd(On(k - 1), PathTimes(Tangent(k - 1), kappa))), Place(PathMinus(On(k), PathTimes(Tangent(k), kappa))), End(k)>>]
  IN [k \in 1..count |-> Curve(k)] \o <<>>
\* An elliptical arc as cubic curves of at most a quarter turn each (SVG §B.2.4).
PathArc(from, v, to, i) ==
  LET phi == MatrixRadians(v[3])
      cosine == MathCos(phi)
      sine == MathSin(phi)
      Unturn(p) == <<NumAdd(NumMul(cosine, p[1]), NumMul(sine, p[2])), NumSub(NumMul(cosine, p[2]), NumMul(sine, p[1]))>>
      Turn(p) == <<NumSub(NumMul(cosine, p[1]), NumMul(sine, p[2])), NumAdd(NumMul(sine, p[1]), NumMul(cosine, p[2]))>>
      half == Unturn(PathTimes(PathMinus(from, to), PathHalf))
      excess == NumAdd(NumMul(NumDiv(half[1], v[1]), NumDiv(half[1], v[1])), NumMul(NumDiv(half[2], v[2]), NumDiv(half[2], v[2])))
      growth == IF NumLess(OneNum, excess) THEN MathSqrt(excess) ELSE OneNum
      rx == NumMul(NumAbs(v[1]), growth)
      ry == NumMul(NumAbs(v[2]), growth)
      a == <<NumDiv(half[1], rx), NumDiv(half[2], ry)>>
      norm == PathDot(a, a)
      root == IF NumLess(norm, OneNum) THEN MathSqrt(NumDiv(NumSub(OneNum, norm), norm)) ELSE PosZero
      factor == IF NumIsZero(v[4]) = NumIsZero(v[5]) THEN NumNeg(root) ELSE root
      unit == <<NumMul(factor, a[2]), NumNeg(NumMul(factor, a[1]))>>
      center == PathAdd(Turn(<<NumMul(unit[1], rx), NumMul(unit[2], ry)>>), PathTimes(PathAdd(from, to), PathHalf))
      begin == PathMinus(a, unit)
      finish == PathMinus(PathTimes(a, NumNeg(OneNum)), unit)
      theta == MathAtan2(begin[2], begin[1])
      raw == MathAtan2(PathCross(begin, finish), PathDot(begin, finish))
      full == NumMul(NumFromInt(2), MatrixPi)
      sweep == IF NumIsZero(v[5]) THEN IF NumLess(PosZero, raw) THEN NumSub(raw, full) ELSE raw ELSE IF NumLess(raw, PosZero) THEN NumAdd(raw, full) ELSE raw
  IN IF from = to THEN <<>>
     ELSE IF NumIsZero(v[1]) \/ NumIsZero(v[2]) THEN <<[kind |-> "line", from |-> from, points |-> <<to>>, i |-> i]>>
     ELSE PathSpan(center, <<rx, ry>>, cosine, sine, theta, sweep, from, to, i)

\* The length of a curve, by quadrature over halves until they agree.
PathQuadrature ==
  LET Node(text, weight, sign) == [t |-> NumMul(NumAdd(OneNum, NumMul(StrToNum(text), NumFromInt(sign))), PathHalf), w |-> NumMul(StrToNum(weight), PathHalf)] IN
  <<Node(N("0"), N("0.5688888888888889"), 1), Node(N("0.5384693101056831"), N("0.47862867049936647"), 1), Node(N("0.5384693101056831"), N("0.47862867049936647"), -1),
    Node(N("0.906179845938664"), N("0.23692688505618908"), 1), Node(N("0.906179845938664"), N("0.23692688505618908"), -1)>>
PathSlope(c, t) ==
  LET u == NumSub(OneNum, t) IN
  PathTimes(PathAdd(PathAdd(PathTimes(PathMinus(c[2], c[1]), NumMul(u, u)), PathTimes(PathMinus(c[3], c[2]), NumMul(NumFromInt(2), NumMul(u, t)))), PathTimes(PathMinus(c[4], c[3]), NumMul(t, t))), NumFromInt(3))
PathRough(c) == WebFold(LAMBDA sum, node : NumAdd(sum, NumMul(node.w, MathHypot(PathSlope(c, node.t)))), PosZero, PathQuadrature)
PathSplit(c, t) ==
  LET ab == PathMix(c[1], c[2], t)
      bc == PathMix(c[2], c[3], t)
      cd == PathMix(c[3], c[4], t)
      abc == PathMix(ab, bc, t)
      bcd == PathMix(bc, cd, t)
      middle == PathMix(abc, bcd, t)
  IN <<<<c[1], ab, abc, middle>>, <<middle, bcd, cd, c[4]>>>>
PathMeasured(c, rough, depth) ==
  LET halves == PathSplit(c, PathHalf)
      left == PathRough(halves[1])
      right == PathRough(halves[2])
      sum == NumAdd(left, right)
  IN IF depth = 0 \/ ~NumLess(NumMul(sum, StrToNum(N("1e-7"))), NumAbs(NumSub(sum, rough))) THEN sum
     ELSE NumAdd(PathMeasured(halves[1], left, depth - 1), PathMeasured(halves[2], right, depth - 1))
PathCurve(piece) == <<piece.from>> \o piece.points
PathPieceLength(piece) ==
  CASE piece.kind = "move" -> PosZero [] piece.kind = "curve" -> PathMeasured(PathCurve(piece), PathRough(PathCurve(piece)), 10) [] OTHER -> PathDistance(piece.from, piece.points[1])
PathLength(pieces) == WebFold(LAMBDA sum, piece : NumAdd(sum, PathPieceLength(piece)), PosZero, pieces)
\* The point at a length along a curve, halved until it's found.
PathAlong(c, length, distance, depth) ==
  LET halves == PathSplit(c, PathHalf)
      left == PathMeasured(halves[1], PathRough(halves[1]), 10)
  IN IF depth = 0 \/ NumIsZero(length) THEN PathMix(c[1], c[4], IF NumIsZero(length) THEN PosZero ELSE NumDiv(distance, length))
     ELSE IF NumLess(left, distance) THEN PathAlong(halves[2], NumSub(length, left), NumSub(distance, left), depth - 1) ELSE PathAlong(halves[1], left, distance, depth - 1)
\* The piece at a length along a path, with what's left of the length.
PathFind(pieces, i, distance) ==
  LET length == PathPieceLength(pieces[i]) IN
  IF i = Len(pieces) THEN [piece |-> pieces[i], length |-> length, distance |-> MathMin2(distance, length)]
  ELSE IF NumLess(length, distance) \/ (pieces[i].kind = "move" /\ pieces[i + 1].kind # "move" /\ ~NumIsZero(distance)) THEN PathFind(pieces, i + 1, NumSub(distance, length)) ELSE [piece |-> pieces[i], length |-> length, distance |-> distance]
PathPointAt(pieces, distance) ==
  LET found == PathFind(pieces, 1, MathMax2(distance, PosZero))
      piece == found.piece
      part == IF NumIsZero(found.length) THEN PosZero ELSE NumDiv(found.distance, found.length)
  IN IF pieces = <<>> THEN PathOrigin
     ELSE IF piece.kind = "move" THEN piece.points[1] ELSE IF piece.kind = "curve" THEN PathAlong(PathCurve(piece), found.length, found.distance, 16) ELSE PathMix(piece.from, piece.points[1], part)

\* Boxes: <<left, top, right, bottom>>, or Absent for none.
PathUnion(a, b) ==
  IF a = Absent THEN b ELSE IF b = Absent THEN a ELSE <<MathMin2(a[1], b[1]), MathMin2(a[2], b[2]), MathMax2(a[3], b[3]), MathMax2(a[4], b[4])>>
PathBoxOf(points) == WebFold(LAMBDA box, p : PathUnion(box, <<p[1], p[2], p[1], p[2]>>), Absent, points)
\* Where a curve turns back along an axis.
PathTurns(c, axis) ==
  LET d1 == NumSub(c[2][axis], c[1][axis])
      d2 == NumSub(c[3][axis], c[2][axis])
      d3 == NumSub(c[4][axis], c[3][axis])
      a == NumAdd(NumSub(d1, NumMul(NumFromInt(2), d2)), d3)
      b == NumMul(NumFromInt(2), NumSub(d2, d1))
      disc == NumSub(NumMul(b, b), NumMul(NumMul(NumFromInt(4), a), d1))
      root == MathSqrt(disc)
      Inside(t) == NumLess(PosZero, t) /\ NumLess(t, OneNum)
      double == NumMul(NumFromInt(2), a)
      isLine == NumLess(NumAbs(a), StrToNum(N("1e-12")))
      list == IF isLine THEN IF NumIsZero(b) THEN <<>> ELSE <<NumNeg(NumDiv(d1, b))>>
              ELSE IF NumLess(disc, PosZero) THEN <<>> ELSE <<NumDiv(NumSub(root, b), double), NumDiv(NumNeg(NumAdd(root, b)), double)>>
  IN SelectSeq(list, Inside)
PathPieceBox(piece) ==
  LET c == PathCurve(piece)
      turns == PathTurns(c, 1) \o PathTurns(c, 2)
  IN IF piece.kind = "move" THEN PathBoxOf(piece.points) ELSE IF piece.kind = "curve" THEN PathBoxOf(<<c[1], c[4]>> \o [i \in DOMAIN turns |-> PathSplit(c, turns[i])[1][4]]) ELSE PathBoxOf(<<piece.from, piece.points[1]>>)
PathBox(pieces) == WebFold(LAMBDA box, piece : PathUnion(box, PathPieceBox(piece)), Absent, pieces)
PathMapped(matrix, p) ==
  LET m == matrix.m IN <<NumAdd(NumAdd(NumMul(m[1], p[1]), NumMul(m[5], p[2])), m[13]), NumAdd(NumAdd(NumMul(m[2], p[1]), NumMul(m[6], p[2])), m[14])>>
PathMappedAll(matrix, pieces) ==
  IF matrix = MatrixIdentity THEN pieces ELSE
  [i \in DOMAIN pieces |-> [pieces[i] EXCEPT !.from = PathMapped(matrix, pieces[i].from), !.points = [k \in DOMAIN pieces[i].points |-> PathMapped(matrix, pieces[i].points[k])]]]

\* Subpaths as lists of points, whose curves become chords: [points, isClosed, smooth], with smooth the places of the points inside curves.
PathChords(c, depth) ==
  LET halves == PathSplit(c, PathHalf)
      chord == PathMinus(c[4], c[1])
      size == NumAdd(NumAbs(chord[1]), NumAbs(chord[2]))
      Off(p) == IF NumIsZero(size) THEN PathDistance(p, c[1]) ELSE NumDiv(NumAbs(PathCross(chord, PathMinus(p, c[1]))), size)
  IN IF depth = 0 \/ (NumLess(Off(c[2]), StrToNum(N("0.01"))) /\ NumLess(Off(c[3]), StrToNum(N("0.01")))) THEN <<c[4]>> ELSE PathChords(halves[1], depth - 1) \o PathChords(halves[2], depth - 1)
PathSubpaths(pieces) ==
  LET Step(list, piece) ==
        LET last == list[Len(list)]
            fresh == IF list = <<>> THEN TRUE ELSE last.isClosed
            open == IF fresh THEN Append(list, [points |-> <<piece.from>>, isClosed |-> FALSE, smooth |-> {}]) ELSE list
            now == open[Len(open)]
            size == Len(now.points)
            More(points) == [open EXCEPT ![Len(open)] = [now EXCEPT !.points = @ \o points, !.smooth = @ \cup (size + 1)..(size + Len(points) - 1)]]
        IN CASE piece.kind = "move" -> Append(list, [points |-> piece.points, isClosed |-> FALSE, smooth |-> {}])
             [] piece.kind = "line" -> More(piece.points)
             [] piece.kind = "curve" -> More(PathChords(PathCurve(piece), 8))
             [] OTHER -> [open EXCEPT ![Len(open)].isClosed = TRUE]
  IN WebFold(Step, <<>>, pieces)
PathNear(p, a, b) ==
  LET along == PathMinus(b, a)
      square == PathDot(along, along)
      t == IF NumIsZero(square) THEN PosZero ELSE MathMin2(OneNum, MathMax2(PosZero, NumDiv(PathDot(PathMinus(p, a), along), square)))
  IN PathDistance(p, PathMix(a, b, t))
PathEdges(subpath) ==
  LET points == subpath.points IN [i \in 1..(Len(points) - 1) |-> <<points[i], points[i + 1]>>]
PathLoop(subpath) == PathEdges(subpath) \o <<<<subpath.points[Len(subpath.points)], subpath.points[1]>>>>
PathWinding(p, edges) ==
  WebFold(LAMBDA sum, e : LET side == PathCross(PathMinus(e[2], e[1]), PathMinus(p, e[1]))
                              isUp == ~NumLess(p[2], e[1][2]) /\ NumLess(p[2], e[2][2])
                              isDown == ~NumLess(p[2], e[2][2]) /\ NumLess(p[2], e[1][2])
                          IN IF isUp /\ NumLess(PosZero, side) THEN sum + 1 ELSE IF isDown /\ NumLess(side, PosZero) THEN sum - 1 ELSE sum, 0, edges)
\* How far from an edge a point still is on it.
PathSlack == StrToNum(N("0.001"))
PathIsFilled(pieces, p, isEvenOdd) ==
  LET edges == ConcatMap(PathSubpaths(pieces), PathLoop)
      winding == PathWinding(p, edges)
  IN \/ IF isEvenOdd THEN winding % 2 = 1 ELSE winding # 0
     \/ \E i \in DOMAIN edges : ~NumLess(PathSlack, PathNear(p, edges[i][1], edges[i][2]))

\* Whether a line from a to b touches a box.
PathCrosses(a, b, box) ==
  LET d == PathMinus(b, a)
      Cut(range, axis) ==
        LET low == NumSub(box[axis], a[axis])
            high == NumSub(box[axis + 2], a[axis])
            first == NumDiv(IF NumLess(d[axis], PosZero) THEN high ELSE low, d[axis])
            last == NumDiv(IF NumLess(d[axis], PosZero) THEN low ELSE high, d[axis])
        IN IF NumIsZero(d[axis]) THEN IF NumLess(PosZero, low) \/ NumLess(high, PosZero) THEN <<OneNum, PosZero>> ELSE range ELSE <<MathMax2(range[1], first), MathMin2(range[2], last)>>
      range == Cut(Cut(<<PosZero, OneNum>>, 1), 2)
  IN ~NumLess(range[2], range[1])
\* The stroke's shape (§13.5.7): a box for each edge, a join between two edges and a cap at each end.
\* style is [width, cap, join, miter, dashes, offset].
PathUnitOf(e) == LET d == PathMinus(e[2], e[1]) IN PathTimes(d, NumDiv(OneNum, MathHypot(d)))
PathIsInBox(p, e, half, before, after) ==
  LET u == PathUnitOf(e)
      along == PathDot(PathMinus(p, e[1]), u)
  IN /\ ~NumLess(half, NumAbs(PathCross(u, PathMinus(p, e[1]))))
     /\ ~NumLess(along, NumSub(NumNeg(before), PathSlack)) /\ ~NumLess(NumAdd(NumAdd(PathDistance(e[1], e[2]), after), PathSlack), along)
PathIsInJoin(p, e, f, half, style) ==
  LET u == PathUnitOf(e)
      w == PathUnitOf(f)
      turn == PathCross(u, w)
      side == IF NumLess(PosZero, turn) THEN OneNum ELSE NumNeg(OneNum)
      Outer(d) == <<NumMul(NumMul(d[2], side), half), NumNeg(NumMul(NumMul(d[1], side), half))>>
      c == e[2]
      a == PathAdd(c, Outer(u))
      b == PathAdd(c, Outer(w))
      cosine == PathDot(u, w)
      ratio == NumDiv(OneNum, MathSqrt(NumDiv(NumAdd(OneNum, cosine), NumFromInt(2))))
      middle == PathMinus(PathTimes(PathAdd(a, b), PathHalf), c)
      size == MathHypot(middle)
      tip == PathAdd(c, PathTimes(middle, NumDiv(NumMul(half, ratio), size)))
      Covers(points) == PathIsFilled([i \in 1..(Len(points) + 1) |-> [kind |-> IF i = 1 THEN "move" ELSE "line", from |-> points[IF i = 1 THEN 1 ELSE i - 1], points |-> <<points[IF i > Len(points) THEN 1 ELSE i]>>, i |-> 1]], p, FALSE)
  IN CASE style.join = "round" -> ~NumLess(half, PathDistance(p, c))
       [] NumIsZero(turn) -> FALSE
       [] style.join = "miter" /\ ~NumLess(style.miter, ratio) -> Covers(<<c, a, tip, b>>)
       [] OTHER -> Covers(<<c, a, b>>)
PathIsLong(e) == e[1] # e[2]
PathIsStroked(subpath, p, style) ==
  LET edges == SelectSeq(IF subpath.isClosed THEN PathLoop(subpath) ELSE PathEdges(subpath), PathIsLong)
      n == Len(edges)
      half == NumDiv(style.width, NumFromInt(2))
      Extra(isEnd) == IF isEnd /\ ~subpath.isClosed /\ style.cap = "square" THEN half ELSE PosZero
  IN IF n = 0 THEN CASE style.cap = "round" -> ~NumLess(half, PathDistance(p, subpath.points[1]))
                     [] style.cap = "square" -> LET d == PathMinus(p, subpath.points[1]) IN ~NumLess(half, NumAbs(d[1])) /\ ~NumLess(half, NumAbs(d[2]))
                     [] OTHER -> FALSE
     ELSE \/ \E i \in 1..n : PathIsInBox(p, edges[i], half, Extra(i = 1), Extra(i = n))
          \/ \E i \in 1..(n - 1) : PathIsInJoin(p, edges[i], edges[i + 1], half, style)
          \/ subpath.isClosed /\ PathIsInJoin(p, edges[n], edges[1], half, style)
          \/ /\ ~subpath.isClosed /\ style.cap = "round"
             /\ ~NumLess(half, PathDistance(p, edges[1][1])) \/ ~NumLess(half, PathDistance(p, edges[n][2]))
\* Cuts a subpath into its dashes (§13.5.6).
PathDashed(edges, dashes, k, left, open, acc) ==
  LET e == edges[1]
      length == PathDistance(e[1], e[2])
      isOn == k % 2 = 1
      next == (k % Len(dashes)) + 1
      cut == PathMix(e[1], e[2], NumDiv(left, length))
      kept == IF ~isOn THEN <<>> ELSE IF open = <<>> THEN <<e[1]>> ELSE open
      closed == IF kept = <<>> THEN acc ELSE Append(acc, [points |-> Append(kept, cut), isClosed |-> FALSE])
  IN CASE edges = <<>> -> IF open = <<>> THEN acc ELSE Append(acc, [points |-> open, isClosed |-> FALSE])
       [] NumLess(left, length) -> PathDashed(<<<<cut, e[2]>>>> \o Tail(edges), dashes, next, dashes[next], <<>>, closed)
       [] OTHER -> PathDashed(Tail(edges), dashes, k, NumSub(left, length), IF isOn THEN Append(kept, e[2]) ELSE <<>>, acc)
PathDashStart(dashes, k, offset) ==
  IF NumLess(offset, dashes[k]) THEN [k |-> k, left |-> NumSub(dashes[k], offset)] ELSE PathDashStart(dashes, (k % Len(dashes)) + 1, NumSub(offset, dashes[k]))
PathStrokes(pieces, style) ==
  LET subpaths == PathSubpaths(pieces)
      total == WebFold(NumAdd, PosZero, style.dashes)
      offset == NumSub(style.offset, NumMul(total, MathFloor(NumDiv(style.offset, total))))
      first == PathDashStart(style.dashes, 1, offset)
      Cut(subpath) == PathDashed(SelectSeq(IF subpath.isClosed THEN PathLoop(subpath) ELSE PathEdges(subpath), PathIsLong), style.dashes, first.k, first.left, <<>>, <<>>)
  IN IF NumIsZero(total) THEN subpaths ELSE ConcatMap(subpaths, Cut)
