\* Points, rectangles and quads (Geometry Interfaces §2 to §5), whose slots hold Number values.
WebSlots_DOMPointReadOnly == {"x", "y", "z", "w"}
WebSlots_DOMPoint == {"x", "y", "z", "w"}
WebSlots_DOMRectReadOnly == {"x", "y", "width", "height"}
WebSlots_DOMRect == {"x", "y", "width", "height"}
DOMPoint_set(s, this, name, v) == SvgWrite(s, this, name :> v, Undefined)
DOMRect_set(s, this, name, v) == SvgWrite(s, this, name :> v, Undefined)
GeometryPoint(a) == [x |-> a[1], y |-> a[2], z |-> a[3], w |-> a[4]]
DOMPointReadOnly_new(s, this, a) == Ok(SetSlots(s, this, GeometryPoint(a)), this)
DOMPoint_new(s, this, a) == DOMPointReadOnly_new(s, this, a)
GeometryPointOf(init) == [x |-> init["x"], y |-> init["y"], z |-> init["z"], w |-> init["w"]]
GeometryMake(s, iface, slots) == LET made == WebAlloc(s, iface, slots) IN Ok(made.s, made.v)
DOMPointReadOnly_fromPoint(s, this, a) == GeometryMake(s, "DOMPointReadOnly", GeometryPointOf(a[1]))
DOMPoint_fromPoint(s, this, a) == GeometryMake(s, "DOMPoint", GeometryPointOf(a[1]))
DOMRectReadOnly_new(s, this, a) == Ok(SetSlots(s, this, [x |-> a[1], y |-> a[2], width |-> a[3], height |-> a[4]]), this)
DOMRect_new(s, this, a) == DOMRectReadOnly_new(s, this, a)
GeometryRectOf(init) == [x |-> init["x"], y |-> init["y"], width |-> init["width"], height |-> init["height"]]
DOMRectReadOnly_fromRect(s, this, a) == GeometryMake(s, "DOMRectReadOnly", GeometryRectOf(a[1]))
DOMRect_fromRect(s, this, a) == GeometryMake(s, "DOMRect", GeometryRectOf(a[1]))
GeometryLeast(x, y) == IF NumIsNaN(x) \/ NumIsNaN(y) THEN NaN ELSE MathMin2(x, y)
GeometryMost(x, y) == IF NumIsNaN(x) \/ NumIsNaN(y) THEN NaN ELSE MathMax2(x, y)
GeometryEdge(s, this, start, size, Pick(_, _)) ==
  LET slots == Slots(s, this) IN Ok(s, Num(Pick(slots[start].value, NumAdd(slots[start].value, slots[size].value))))
DOMRectReadOnly_get_top(s, this) == GeometryEdge(s, this, "y", "height", GeometryLeast)
DOMRectReadOnly_get_right(s, this) == GeometryEdge(s, this, "x", "width", GeometryMost)
DOMRectReadOnly_get_bottom(s, this) == GeometryEdge(s, this, "y", "height", GeometryMost)
DOMRectReadOnly_get_left(s, this) == GeometryEdge(s, this, "x", "width", GeometryLeast)
DOMRectList_count(s, this) == Len(Slots(s, this).rects)
DOMRectList_at(s, this, i) == Ok(s, Slots(s, this).rects[i + 1])
DOMRectList_get_length(s, this) == Ok(s, IntV(DOMRectList_count(s, this)))
DOMRectList_item(s, this, a) == WebItemOr(s, this, a[1])
\* Allocates several objects of one interface, into [s, v] with the sequence of them.
WebFold(Step(_, _), start, list) ==
  LET FoldRun(begun, from, size) ==
        LET result[i \in 0..size] ==
              IF i = 0 THEN begun ELSE LET before == result[i - 1] IN IF Len(<<before>>) = 1 THEN Step(before, list[from + i]) ELSE start
        IN result[size]
      \* In runs of 64, so that a list of thousands doesn't nest as deep.
      runs[k \in 0..(Len(list) \div 64)] == IF k = 0 THEN start ELSE LET before == runs[k - 1] IN IF Len(<<before>>) = 1 THEN FoldRun(before, 64 * (k - 1), 64) ELSE start
      last == Len(list) \div 64
  IN IF Len(list) <= 64 THEN FoldRun(start, 0, Len(list)) ELSE FoldRun(runs[last], 64 * last, Len(list) % 64)
GeometryMakeAll(s, iface, list) ==
  WebFold(LAMBDA acc, slots : LET made == WebAlloc(acc.s, iface, slots) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], list)
GeometryQuadSlots(s, points) == LET made == GeometryMakeAll(s, "DOMPoint", points) IN [s |-> made.s, v |-> [points |-> made.v]]
GeometryQuad(s, points) == LET made == GeometryQuadSlots(s, points) IN GeometryMake(made.s, "DOMQuad", made.v)
DOMQuad_new(s, this, a) ==
  LET made == GeometryQuadSlots(s, [i \in 1..4 |-> GeometryPointOf(a[i])]) IN Ok(SetSlots(made.s, this, made.v), this)
DOMQuad_fromRect(s, this, a) ==
  LET rect == GeometryRectOf(a[1])
      right == Num(NumAdd(rect.x.value, rect.width.value))
      bottom == Num(NumAdd(rect.y.value, rect.height.value))
      Point(x, y) == [x |-> x, y |-> y, z |-> IntV(0), w |-> IntV(1)]
  IN GeometryQuad(s, <<Point(rect.x, rect.y), Point(right, rect.y), Point(right, bottom), Point(rect.x, bottom)>>)
DOMQuad_fromQuad(s, this, a) ==
  LET Point(name) == IF name \in DOMAIN a[1] THEN GeometryPointOf(a[1][name]) ELSE [x |-> IntV(0), y |-> IntV(0), z |-> IntV(0), w |-> IntV(1)]
  IN GeometryQuad(s, <<Point("p1"), Point("p2"), Point("p3"), Point("p4")>>)
DOMQuad_get_p1(s, this) == Ok(s, Slots(s, this).points[1])
DOMQuad_get_p2(s, this) == Ok(s, Slots(s, this).points[2])
DOMQuad_get_p3(s, this) == Ok(s, Slots(s, this).points[3])
DOMQuad_get_p4(s, this) == Ok(s, Slots(s, this).points[4])
DOMQuad_getBounds(s, this, a) ==
  LET points == Slots(s, this).points
      Side(name, Pick(_, _)) ==
        LET At(i) == Slots(s, points[i])[name].value IN Pick(Pick(Pick(At(1), At(2)), At(3)), At(4))
      left == Side("x", GeometryLeast)
      top == Side("y", GeometryLeast)
  IN GeometryMake(s, "DOMRect", [x |-> Num(left), y |-> Num(top), width |-> Num(NumSub(Side("x", GeometryMost), left)), height |-> Num(NumSub(Side("y", GeometryMost), top))])

\* Matrices (§6) as [m, is2D], where m has the Numbers of m11, m12, … m44, column by column.
MatrixNames ==
  [a |-> 1, b |-> 2, c |-> 5, d |-> 6, e |-> 13, f |-> 14, m11 |-> 1, m12 |-> 2, m13 |-> 3, m14 |-> 4, m21 |-> 5, m22 |-> 6, m23 |-> 7, m24 |-> 8,
   m31 |-> 9, m32 |-> 10, m33 |-> 11, m34 |-> 12, m41 |-> 13, m42 |-> 14, m43 |-> 15, m44 |-> 16]
MatrixUnit == [i \in 1..16 |-> IF i % 5 = 1 THEN OneNum ELSE PosZero]
MatrixIdentity == [m |-> MatrixUnit, is2D |-> TRUE]
MatrixPlane == <<1, 2, 5, 6, 13, 14>>
MatrixOf2D(list) == [m |-> [i \in 1..16 |-> IF \E k \in 1..6 : MatrixPlane[k] = i THEN list[CHOOSE k \in 1..6 : MatrixPlane[k] = i] ELSE MatrixUnit[i]], is2D |-> TRUE]
MatrixOf3D(list) == [m |-> list, is2D |-> FALSE]
MatrixCell(a, b, column, row) ==
  LET Term(k) == NumMul(a[4 * k - 4 + row], b[4 * column - 4 + k]) IN NumAdd(NumAdd(NumAdd(Term(1), Term(2)), Term(3)), Term(4))
MatrixTimes(a, b) ==
  LET x == a.m
      y == b.m
      Plane(p, q) == NumAdd(NumMul(x[p], y[q]), NumMul(x[p + 4], y[q + 1]))
      m == [i \in 1..16 |-> MatrixCell(x, y, ((i - 1) \div 4) + 1, ((i - 1) % 4) + 1)]
  IN IF a.is2D /\ b.is2D THEN MatrixOf2D(<<Plane(1, 1), Plane(2, 1), Plane(1, 5), Plane(2, 5), NumAdd(Plane(1, 13), x[13]), NumAdd(Plane(2, 13), x[14])>>)
     ELSE [m |-> m, is2D |-> FALSE]
MatrixPower(sign) == IF sign % 2 = 0 THEN OneNum ELSE NumNeg(OneNum)
\* The determinant of the 3 by 3 matrix without a column and a row.
MatrixMinor(m, column, row) ==
  LET columns == SelectSeq(<<1, 2, 3, 4>>, LAMBDA k : k # column)
      rows == SelectSeq(<<1, 2, 3, 4>>, LAMBDA k : k # row)
      At(i, j) == m[4 * columns[i] - 4 + rows[j]]
      Pair(i, j) == NumSub(NumMul(At(2, i), At(3, j)), NumMul(At(2, j), At(3, i)))
  IN NumAdd(NumSub(NumMul(At(1, 1), Pair(2, 3)), NumMul(At(1, 2), Pair(1, 3))), NumMul(At(1, 3), Pair(1, 2)))
MatrixInverse(a) ==
  LET m == a.m
      plane == NumSub(NumMul(m[1], m[6]), NumMul(m[2], m[5]))
      Cofactor(column, row) == NumMul(MatrixPower(column + row), MatrixMinor(m, column, row))
      Part(k) == NumMul(m[k], Cofactor(1, k))
      whole == NumAdd(NumAdd(NumAdd(Part(1), Part(2)), Part(3)), Part(4))
      size == IF a.is2D THEN plane ELSE whole
      Over(x) == NumDiv(x, size)
  IN CASE ~NumIsFinite(size) \/ NumIsZero(size) -> [m |-> [i \in 1..16 |-> NaN], is2D |-> FALSE]
       [] a.is2D -> MatrixOf2D(<<Over(m[6]), Over(NumNeg(m[2])), Over(NumNeg(m[5])), Over(m[1]), Over(NumSub(NumMul(m[5], m[14]), NumMul(m[6], m[13]))),
                                 Over(NumSub(NumMul(m[2], m[13]), NumMul(m[1], m[14])))>>)
       [] OTHER -> [m |-> [i \in 1..16 |-> Over(Cofactor(((i - 1) % 4) + 1, ((i - 1) \div 4) + 1))], is2D |-> FALSE]
MatrixPi == StrToNum(N("3.141592653589793"))
MatrixRadians(degrees) == NumDiv(NumMul(degrees, MatrixPi), NumFromInt(180))
MatrixMove(x, y, z) == [m |-> [MatrixUnit EXCEPT ![13] = x, ![14] = y, ![15] = z], is2D |-> NumIsZero(z)]
MatrixScale(x, y, z) == [m |-> [MatrixUnit EXCEPT ![1] = x, ![6] = y, ![11] = z], is2D |-> z = OneNum]
MatrixTurn(degrees) ==
  LET angle == MatrixRadians(degrees) IN MatrixOf2D(<<MathCos(angle), MathSin(angle), NumNeg(MathSin(angle)), MathCos(angle), PosZero, PosZero>>)
MatrixSkew(x, y) == MatrixOf2D(<<OneNum, MathTan(MatrixRadians(y)), MathTan(MatrixRadians(x)), OneNum, PosZero, PosZero>>)
MatrixSpin(x, y, z, degrees) ==
  LET size == MathHypot(<<x, y, z>>)
      u == NumDiv(x, size)
      v == NumDiv(y, size)
      w == NumDiv(z, size)
      half == NumDiv(MatrixRadians(degrees), NumFromInt(2))
      sc == NumMul(MathSin(half), MathCos(half))
      sq == NumMul(MathSin(half), MathSin(half))
      Twice(n) == NumMul(NumFromInt(2), n)
      Diagonal(p, q) == NumSub(OneNum, Twice(NumMul(NumAdd(NumMul(p, p), NumMul(q, q)), sq)))
      Plus(p, q, r) == Twice(NumAdd(NumMul(NumMul(p, q), sq), NumMul(r, sc)))
      Minus(p, q, r) == Twice(NumSub(NumMul(NumMul(p, q), sq), NumMul(r, sc)))
  IN IF NumIsZero(size) THEN MatrixIdentity
     ELSE IF NumIsZero(x) /\ NumIsZero(y) THEN MatrixTurn(IF NumLess(z, PosZero) THEN NumNeg(degrees) ELSE degrees)
     ELSE MatrixOf3D(<<Diagonal(v, w), Plus(u, v, w), Minus(u, w, v), PosZero, Minus(u, v, w), Diagonal(u, w), Plus(v, w, u), PosZero,
                       Plus(u, w, v), Minus(v, w, u), Diagonal(u, v), PosZero, PosZero, PosZero, PosZero, OneNum>>)

\* A dictionary's matrix (§6.1), or Absent where it contradicts itself.
MatrixOfInit(init) ==
  LET pairs == <<<<"a", "m11">>, <<"b", "m12">>, <<"c", "m21">>, <<"d", "m22">>, <<"e", "m41">>, <<"f", "m42">>>>
      IsGiven(name) == name \in DOMAIN init
      isWrong == \E i \in 1..6 : IsGiven(pairs[i][1]) /\ IsGiven(pairs[i][2]) /\ ~NumSameValueZero(init[pairs[i][1]].value, init[pairs[i][2]].value)
      plane == [i \in 1..6 |-> IF IsGiven(pairs[i][2]) THEN init[pairs[i][2]].value ELSE IF IsGiven(pairs[i][1]) THEN init[pairs[i][1]].value ELSE IF i \in {1, 4} THEN OneNum ELSE PosZero]
      flat == MatrixOf2D(plane)
      rest == [m13 |-> 3, m14 |-> 4, m23 |-> 7, m24 |-> 8, m31 |-> 9, m32 |-> 10, m33 |-> 11, m34 |-> 12, m43 |-> 15, m44 |-> 16]
      isFlat == \A name \in DOMAIN rest : ~IsGiven(name) \/ NumSameValueZero(init[name].value, MatrixUnit[rest[name]])
      names == [i \in 1..16 |-> <<"m11", "m12", "m13", "m14", "m21", "m22", "m23", "m24", "m31", "m32", "m33", "m34", "m41", "m42", "m43", "m44">>[i]]
      full == [i \in 1..16 |-> IF names[i] \in DOMAIN rest /\ IsGiven(names[i]) THEN init[names[i]].value ELSE flat.m[i]]
  IN IF isWrong \/ (IsGiven("is2D") /\ init["is2D"] = True /\ ~isFlat) THEN Absent
     ELSE IF (IsGiven("is2D") /\ init["is2D"] = False) \/ ~isFlat THEN MatrixOf3D(full) ELSE flat

\* Transform functions (CSS Transforms) as matrices, or Absent for one with a relative length or a wrong value.
MatrixUnits ==
  (N("px") :> <<1, 1>>) @@ (N("in") :> <<96, 1>>) @@ (N("cm") :> <<9600, 254>>) @@ (N("mm") :> <<960, 254>>) @@ (N("q") :> <<240, 254>>) @@ (N("pt") :> <<4, 3>>) @@ (N("pc") :> <<16, 1>>)
MatrixAngles == {N("deg"), N("grad"), N("rad"), N("turn")}
MatrixLength(token) ==
  LET n == StrToNum(token.raw)
      unit == WebLower(token.v)
      ratio == MatrixUnits[unit]
  IN CASE token.t = "number" -> IF NumIsZero(n) THEN n ELSE Absent
       [] token.t = "dimension" /\ unit \in DOMAIN MatrixUnits -> IF ratio[2] = 1 THEN NumMul(n, NumFromInt(ratio[1])) ELSE NumDiv(NumMul(n, NumFromInt(ratio[1])), NumFromInt(ratio[2]))
       [] OTHER -> Absent
MatrixAngle(token) ==
  LET n == StrToNum(token.raw)
      unit == WebLower(token.v)
  IN CASE token.t = "number" -> IF NumIsZero(n) THEN n ELSE Absent
       [] token.t # "dimension" -> Absent
       [] unit = N("deg") -> n
       [] unit = N("grad") -> NumMul(n, NumDiv(NumFromInt(9), NumFromInt(10)))
       [] unit = N("rad") -> NumDiv(NumMul(n, NumFromInt(180)), MatrixPi)
       [] unit = N("turn") -> NumMul(n, NumFromInt(360))
       [] OTHER -> Absent
MatrixPlain(token) == IF token.t = "number" THEN StrToNum(token.raw) ELSE Absent
MatrixFactor(token) == IF token.t = "percentage" THEN NumDiv(StrToNum(token.raw), NumFromInt(100)) ELSE MatrixPlain(token)
\* The kinds of a function's arguments, with the fewest that it takes: l length, a angle, n number, f number or percentage.
MatrixFunctions ==
  (N("matrix") :> <<"nnnnnn", 6>>) @@ (N("matrix3d") :> <<"nnnnnnnnnnnnnnnn", 16>>) @@ (N("translate") :> <<"ll", 1>>) @@ (N("translatex") :> <<"l", 1>>)
  @@ (N("translatey") :> <<"l", 1>>) @@ (N("translatez") :> <<"l", 1>>) @@ (N("translate3d") :> <<"lll", 3>>) @@ (N("scale") :> <<"ff", 1>>)
  @@ (N("scalex") :> <<"f", 1>>) @@ (N("scaley") :> <<"f", 1>>) @@ (N("scalez") :> <<"f", 1>>) @@ (N("scale3d") :> <<"fff", 3>>) @@ (N("rotate") :> <<"a", 1>>)
  @@ (N("rotatex") :> <<"a", 1>>) @@ (N("rotatey") :> <<"a", 1>>) @@ (N("rotatez") :> <<"a", 1>>) @@ (N("rotate3d") :> <<"nnna", 4>>) @@ (N("skew") :> <<"aa", 1>>)
  @@ (N("skewx") :> <<"a", 1>>) @@ (N("skewy") :> <<"a", 1>>) @@ (N("perspective") :> <<"l", 1>>)
MatrixMathed(kind, token) ==
  LET hint == CASE kind = "l" -> "length" [] kind = "a" -> "angle" [] OTHER -> "number"
      tree == IF WebLower(token.v) \in CssMathNames THEN CssMathOf(token, hint) ELSE Absent
      base == IF tree = Absent THEN Absent ELSE CssMathBase(tree, hint)
      known == CssWorkedOut(CssSimplified(tree, CssAbsolute))
      isShare == kind = "f" /\ base = "percentage"
  IN IF base # hint /\ ~isShare THEN Absent ELSE IF known.k # "num" THEN Absent ELSE IF isShare THEN NumDiv(known.n, NumFromInt(100)) ELSE IF known.unit # (CASE kind = "l" -> N("px") [] kind = "a" -> N("deg") [] OTHER -> <<>>) THEN Absent ELSE known.n
MatrixArgument(kind, token) ==
  CASE token.t = "function" -> MatrixMathed(kind, token) [] kind = "l" -> MatrixLength(token) [] kind = "a" -> MatrixAngle(token) [] kind = "n" -> MatrixPlain(token) [] OTHER -> MatrixFactor(token)
MatrixKind(name, i) == LET kinds == MatrixFunctions[name][1] IN SubSeq(kinds, i, i)
MatrixArguments(tokens, isSvg) ==
  LET items == CssSplit(tokens, 1, 1, <<>>) IN
  IF CssTrim(tokens) = <<>> \/ \E i \in DOMAIN items : Len(items[i]) # 1 THEN Absent ELSE [i \in DOMAIN items |-> items[i][1]]
MatrixFunction(token) ==
  LET name == WebLower(token.v)
      tokens == MatrixArguments(token.args, FALSE)
      size == Len(MatrixFunctions[name][1])
      v == [i \in DOMAIN tokens |-> MatrixArgument(MatrixKind(name, i), tokens[i])]
      Second(default) == IF Len(v) > 1 THEN v[2] ELSE default
      depth == IF NumLess(v[1], OneNum) THEN OneNum ELSE v[1]
      isNone == name = N("perspective") /\ tokens # Absent /\ Len(tokens) = 1 /\ CssIsWord(tokens, 1, N("none"))
      Solid(a) == [a EXCEPT !.is2D = FALSE]
  IN IF token.t # "function" THEN Absent ELSE IF name \notin DOMAIN MatrixFunctions \/ tokens = Absent THEN Absent
     ELSE IF isNone THEN Solid(MatrixIdentity)
     ELSE IF Len(tokens) > size \/ Len(tokens) < MatrixFunctions[name][2] \/ \E i \in DOMAIN v : v[i] = Absent THEN Absent
     ELSE CASE name = N("matrix") -> MatrixOf2D(v)
            [] name = N("matrix3d") -> MatrixOf3D(v)
            [] name = N("translate") -> MatrixMove(v[1], Second(PosZero), PosZero)
            [] name = N("translatex") -> MatrixMove(v[1], PosZero, PosZero)
            [] name = N("translatey") -> MatrixMove(PosZero, v[1], PosZero)
            [] name = N("translatez") -> Solid(MatrixMove(PosZero, PosZero, v[1]))
            [] name = N("translate3d") -> Solid(MatrixMove(v[1], v[2], v[3]))
            [] name = N("scale") -> MatrixScale(v[1], Second(v[1]), OneNum)
            [] name = N("scalex") -> MatrixScale(v[1], OneNum, OneNum)
            [] name = N("scaley") -> MatrixScale(OneNum, v[1], OneNum)
            [] name = N("scalez") -> Solid(MatrixScale(OneNum, OneNum, v[1]))
            [] name = N("scale3d") -> Solid(MatrixScale(v[1], v[2], v[3]))
            [] name = N("rotate") -> MatrixTurn(v[1])
            [] name = N("rotatex") -> Solid(MatrixSpin(OneNum, PosZero, PosZero, v[1]))
            [] name = N("rotatey") -> Solid(MatrixSpin(PosZero, OneNum, PosZero, v[1]))
            [] name = N("rotatez") -> Solid(MatrixTurn(v[1]))
            [] name = N("rotate3d") -> Solid(MatrixSpin(v[1], v[2], v[3], v[4]))
            [] name = N("skew") -> MatrixSkew(v[1], Second(PosZero))
            [] name = N("skewx") -> MatrixSkew(v[1], PosZero)
            [] name = N("skewy") -> MatrixSkew(PosZero, v[1])
            [] name = N("perspective") -> IF NumLess(v[1], PosZero) THEN Absent ELSE [m |-> [MatrixUnit EXCEPT ![12] = NumNeg(NumDiv(OneNum, depth))], is2D |-> FALSE]
MatrixParse(units) ==
  LET tokens == SelectSeq(CssTokens(CssPrepared(units), 1, 0, <<>>).v, LAMBDA x : x.t # "space")
      list == [i \in DOMAIN tokens |-> MatrixFunction(tokens[i])]
      isFlat == \A i \in DOMAIN list : list[i].is2D
      product == WebFold(LAMBDA acc, x : MatrixTimes(acc, x), MatrixIdentity, list)
  IN IF units = <<>> \/ (Len(tokens) = 1 /\ CssIsWord(tokens, 1, N("none"))) THEN MatrixIdentity
     ELSE IF tokens = <<>> \/ \E i \in DOMAIN list : list[i] = Absent THEN Absent
     ELSE [product EXCEPT !.is2D = isFlat]

\* The matrix interfaces.
WebSlots_DOMMatrixReadOnly ==
  {"a", "b", "c", "d", "e", "f", "m11", "m12", "m13", "m14", "m21", "m22", "m23", "m24", "m31", "m32", "m33", "m34", "m41", "m42", "m43", "m44"}
WebSlots_DOMMatrix ==
  {"a", "b", "c", "d", "e", "f", "m11", "m12", "m13", "m14", "m21", "m22", "m23", "m24", "m31", "m32", "m33", "m34", "m41", "m42", "m43", "m44"}
DOMMatrixReadOnly_get(s, this, name) == Ok(s, Num(Slots(s, this).m[MatrixNames[name]]))
DOMMatrix_get(s, this, name) == DOMMatrixReadOnly_get(s, this, name)
DOMMatrix_set(s, this, name, v) ==
  LET i == MatrixNames[name]
      slots == Slots(s, this)
      isKept == name \in {"a", "b", "c", "d", "e", "f"} \/ i \in Range(MatrixPlane) \/ NumSameValueZero(v.value, MatrixUnit[i])
  IN SvgWrite(s, this, [m |-> [slots.m EXCEPT ![i] = v.value], is2D |-> slots.is2D /\ isKept], Undefined)
DOMMatrixReadOnly_get_is2D(s, this) == Ok(s, Bool(Slots(s, this).is2D))
DOMMatrixReadOnly_get_isIdentity(s, this) == Ok(s, Bool(\A i \in 1..16 : NumSameValueZero(Slots(s, this).m[i], MatrixUnit[i])))
MatrixSlots(s, this) == LET slots == Slots(s, this) IN [m |-> slots.m, is2D |-> slots.is2D]
MatrixOfList(list) == CASE Len(list) = 6 -> MatrixOf2D(list) [] Len(list) = 16 -> MatrixOf3D(list) [] OTHER -> Absent
DOMMatrixReadOnly_new(s, this, a) ==
  LET isText == a[1] # Absent /\ "value" \in DOMAIN a[1]
      matrix == CASE a[1] = Absent -> MatrixIdentity
                  [] isText -> MatrixParse(a[1].value)
                  [] OTHER -> MatrixOfList([i \in DOMAIN a[1].items |-> a[1].items[i].value])
  IN IF matrix # Absent THEN Ok(SetSlots(s, this, matrix), this) ELSE IF isText THEN WebThrow(s, "SyntaxError") ELSE ThrowTypeError(s)
DOMMatrix_new(s, this, a) == DOMMatrixReadOnly_new(s, this, a)
MatrixMake(s, iface, matrix) == IF matrix = Absent THEN ThrowTypeError(s) ELSE GeometryMake(s, iface, matrix)
DOMMatrixReadOnly_fromMatrix(s, this, a) == MatrixMake(s, "DOMMatrixReadOnly", MatrixOfInit(a[1]))
DOMMatrix_fromMatrix(s, this, a) == MatrixMake(s, "DOMMatrix", MatrixOfInit(a[1]))
MatrixArrayList(s, v) == LET size == O(s, v).slots.arrayLength IN IF size > 16 THEN <<>> ELSE [i \in 1..size |-> TypedArrayGetElement(s, v, NumFromInt(i - 1)).value]
DOMMatrixReadOnly_fromFloat32Array(s, this, a) == MatrixMake(s, "DOMMatrixReadOnly", MatrixOfList(MatrixArrayList(s, a[1])))
DOMMatrixReadOnly_fromFloat64Array(s, this, a) == DOMMatrixReadOnly_fromFloat32Array(s, this, a)
DOMMatrix_fromFloat32Array(s, this, a) == MatrixMake(s, "DOMMatrix", MatrixOfList(MatrixArrayList(s, a[1])))
DOMMatrix_fromFloat64Array(s, this, a) == DOMMatrix_fromFloat32Array(s, this, a)
MatrixToArray(s, this, name) ==
  LET made == AllocateTypedArray(s, name, Intrinsic(s, name), NumFromInt(16))
      m == Slots(s, this).m
  IN Ok(WebFold(LAMBDA t, i : TypedArrayStore(t, Val(made), NumFromInt(i - 1), Num(m[i])), made.s, [i \in 1..16 |-> i]), Val(made))
DOMMatrixReadOnly_toFloat32Array(s, this, a) == MatrixToArray(s, this, "Float32Array")
DOMMatrixReadOnly_toFloat64Array(s, this, a) == MatrixToArray(s, this, "Float64Array")
\* A matrix as one of the plane, where it leaves the third axis alone.
MatrixFlattened(matrix) == [matrix EXCEPT !.is2D = @ \/ \A i \in 1..16 : i \in Range(MatrixPlane) \/ NumIsZero(NumSub(matrix.m[i], MatrixUnit[i]))]
\* The text of a computed matrix, whose numbers have up to six decimals (CSSOM, "serialize a CSS component value").
MatrixShown(matrix) == MatrixText(MatrixFlattened([matrix EXCEPT !.m = [i \in DOMAIN @ |-> CssSixPlaces(@[i])] \o <<>>]))
MatrixText(matrix) ==
  LET list == IF matrix.is2D THEN [i \in 1..6 |-> matrix.m[MatrixPlane[i]]] ELSE matrix.m
      text == [i \in DOMAIN list |-> (IF i = 1 THEN <<>> ELSE N(", ")) \o NumToString(list[i])]
  IN (IF matrix.is2D THEN N("matrix(") ELSE N("matrix3d(")) \o FoldLeftSeq(text) \o N(")")
DOMMatrixReadOnly_toString(s, this, a) ==
  LET matrix == MatrixSlots(s, this) IN
  IF \E i \in 1..16 : ~NumIsFinite(matrix.m[i]) THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Str(MatrixText(matrix)))
\* Each method that makes a matrix, by the change to the current one, and its twin that changes the current one.
MatrixMade(s, this, Step(_)) == GeometryMake(s, "DOMMatrix", Step(MatrixSlots(s, this)))
MatrixChanged(s, this, Step(_)) == SvgWrite(s, this, Step(MatrixSlots(s, this)), this)
MatrixTranslated(a, x) == MatrixTimes(x, MatrixMove(a[1].value, a[2].value, a[3].value))
MatrixScaled(a, x) ==
  LET y == IF a[2] = Absent THEN a[1].value ELSE a[2].value IN MatrixAround(x, MatrixScale(a[1].value, y, a[3].value), a[4].value, a[5].value, a[6].value)
MatrixAround(x, step, px, py, pz) == MatrixTimes(MatrixTimes(MatrixTimes(x, MatrixMove(px, py, pz)), step), MatrixMove(NumNeg(px), NumNeg(py), NumNeg(pz)))
MatrixScaled3d(a, x) == MatrixAround(x, MatrixScale(a[1].value, a[1].value, a[1].value), a[2].value, a[3].value, a[4].value)
MatrixRotated(a, x) ==
  LET isFlat == a[2] = Absent /\ a[3] = Absent
      At(i) == IF a[i] = Absent THEN PosZero ELSE a[i].value
      turned == MatrixTimes(x, MatrixTurn(IF isFlat THEN a[1].value ELSE At(3)))
      pitched == IF NumIsZero(At(2)) THEN turned ELSE MatrixTimes(turned, MatrixSpin(PosZero, OneNum, PosZero, At(2)))
  IN IF isFlat THEN turned ELSE IF NumIsZero(a[1].value) THEN pitched ELSE MatrixTimes(pitched, MatrixSpin(OneNum, PosZero, PosZero, a[1].value))
MatrixAimed(a, x) ==
  MatrixTimes(x, MatrixTurn(NumDiv(NumMul(MathAtan2(a[2].value, a[1].value), NumFromInt(180)), MatrixPi)))
MatrixSpun(a, x) == MatrixTimes(x, MatrixSpin(a[1].value, a[2].value, a[3].value, a[4].value))
DOMMatrixReadOnly_translate(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTranslated(a, x))
DOMMatrixReadOnly_scale(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixScaled(a, x))
DOMMatrixReadOnly_scaleNonUniform(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTimes(x, MatrixScale(a[1].value, a[2].value, OneNum)))
DOMMatrixReadOnly_scale3d(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixScaled3d(a, x))
DOMMatrixReadOnly_rotate(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixRotated(a, x))
DOMMatrixReadOnly_rotateFromVector(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixAimed(a, x))
DOMMatrixReadOnly_rotateAxisAngle(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixSpun(a, x))
DOMMatrixReadOnly_skewX(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTimes(x, MatrixSkew(a[1].value, PosZero)))
DOMMatrixReadOnly_skewY(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTimes(x, MatrixSkew(PosZero, a[1].value)))
DOMMatrixReadOnly_flipX(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTimes(x, MatrixScale(NumNeg(OneNum), OneNum, OneNum)))
DOMMatrixReadOnly_flipY(s, this, a) == MatrixMade(s, this, LAMBDA x : MatrixTimes(x, MatrixScale(OneNum, NumNeg(OneNum), OneNum)))
DOMMatrixReadOnly_inverse(s, this, a) == MatrixMade(s, this, MatrixInverse)
DOMMatrixReadOnly_multiply(s, this, a) ==
  LET other == MatrixOfInit(a[1]) IN IF other = Absent THEN ThrowTypeError(s) ELSE MatrixMade(s, this, LAMBDA x : MatrixTimes(x, other))
DOMMatrix_translateSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixTranslated(a, x))
DOMMatrix_scaleSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixScaled(a, x))
DOMMatrix_scale3dSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixScaled3d(a, x))
DOMMatrix_rotateSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixRotated(a, x))
DOMMatrix_rotateFromVectorSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixAimed(a, x))
DOMMatrix_rotateAxisAngleSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixSpun(a, x))
DOMMatrix_skewXSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixTimes(x, MatrixSkew(a[1].value, PosZero)))
DOMMatrix_skewYSelf(s, this, a) == MatrixChanged(s, this, LAMBDA x : MatrixTimes(x, MatrixSkew(PosZero, a[1].value)))
DOMMatrix_invertSelf(s, this, a) == MatrixChanged(s, this, MatrixInverse)
DOMMatrix_multiplySelf(s, this, a) ==
  LET other == MatrixOfInit(a[1]) IN IF other = Absent THEN ThrowTypeError(s) ELSE MatrixChanged(s, this, LAMBDA x : MatrixTimes(x, other))
DOMMatrix_preMultiplySelf(s, this, a) ==
  LET other == MatrixOfInit(a[1]) IN IF other = Absent THEN ThrowTypeError(s) ELSE MatrixChanged(s, this, LAMBDA x : MatrixTimes(other, x))
DOMMatrix_setMatrixValue(s, this, a) ==
  LET matrix == MatrixParse(a[1].value) IN IF matrix = Absent THEN WebThrow(s, "SyntaxError") ELSE SvgWrite(s, this, matrix, this)
MatrixPoint(s, point, matrix) ==
  LET p == <<point.x.value, point.y.value, point.z.value, point.w.value>>
      At(row) == Num(NumAdd(NumAdd(NumAdd(NumMul(matrix.m[row], p[1]), NumMul(matrix.m[row + 4], p[2])), NumMul(matrix.m[row + 8], p[3])), NumMul(matrix.m[row + 12], p[4])))
  IN GeometryMake(s, "DOMPoint", [x |-> At(1), y |-> At(2), z |-> At(3), w |-> At(4)])
DOMMatrixReadOnly_transformPoint(s, this, a) == MatrixPoint(s, GeometryPointOf(a[1]), MatrixSlots(s, this))
DOMPointReadOnly_matrixTransform(s, this, a) ==
  LET matrix == MatrixOfInit(a[1]) IN IF matrix = Absent THEN ThrowTypeError(s) ELSE MatrixPoint(s, Slots(s, this), matrix)
