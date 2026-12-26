\* Values of CSS Typed OM that aren't numbers. A plain CSSStyleValue has the slots property and value, its text. The slot
\* text of a value that a script gave as a string is that string.
TypedWord(s, units) == WebAlloc(s, "CSSKeywordValue", [value |-> units, text |-> Absent])
CSSKeywordValue_new(s, this, a) == IF a[1].value = <<>> THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [value |-> a[1].value, text |-> Absent]), this)
CSSKeywordValue_get_value(s, this) == Ok(s, Str(O(s, this).slots.value))
CSSKeywordValue_set_value(s, this, v) == IF v.value = <<>> THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [value |-> v.value, text |-> Absent]), Undefined)
\* Rectifies a keywordish value, to [s, v].
TypedWordish(s, v) == IF v.type = "string" THEN TypedWord(s, v.value) ELSE [s |-> s, v |-> v]

\* Values with substitutions, lists of strings and references to variables.
CSSUnparsedValue_new(s, this, a) == Ok(SetSlots(s, this, [items |-> a[1]]), this)
CSSUnparsedValue_count(s, this) == Len(O(s, this).slots.items)
CSSUnparsedValue_at(s, this, i) == Ok(s, O(s, this).slots.items[i + 1])
CSSUnparsedValue_get_length(s, this) == Ok(s, IntV(CSSUnparsedValue_count(s, this)))
TypedPutAt(s, this, i, v) ==
  LET items == O(s, this).slots.items IN
  IF i > Len(items) THEN ThrowError(s, "RangeError") ELSE Ok(SetSlots(s, this, [items |-> IF i = Len(items) THEN Append(items, v) ELSE [items EXCEPT ![i + 1] = v]]), Undefined)
CSSUnparsedValue_setAt(s, this, i, v) == TypedPutAt(s, this, i, v)
TypedIsVariable(units) == Len(units) > 1 /\ units[1] = 45 /\ units[2] = 45
CSSVariableReferenceValue_new(s, this, a) == IF ~TypedIsVariable(a[1].value) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [variable |-> a[1].value, fallback |-> a[2]]), this)
CSSVariableReferenceValue_get_variable(s, this) == Ok(s, Str(O(s, this).slots.variable))
CSSVariableReferenceValue_set_variable(s, this, v) == IF ~TypedIsVariable(v.value) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [variable |-> v.value]), Undefined)
CSSVariableReferenceValue_get_fallback(s, this) == Ok(s, O(s, this).slots.fallback)
TypedPiecesText(s, v) ==
  LET slots == O(s, v).slots IN
  IF slots.iface = "CSSUnparsedValue" THEN ConcatMap(slots.items, LAMBDA item : IF item.type = "string" THEN item.value ELSE TypedPiecesText(s, item))
  ELSE N("var(") \o slots.variable \o (IF slots.fallback = Null THEN <<>> ELSE N(", ") \o TypedPiecesText(s, slots.fallback)) \o <<41>>
\* Reifies a list of component values (§5.3), and its pieces.
TypedUnparsed(s, ts) == LET pieces == TypedPieces(s, ts) IN WebAlloc(pieces.s, "CSSUnparsedValue", [items |-> pieces.v])
TypedPieces(s, ts) ==
  LET Join(list, more) ==
        IF list = <<>> \/ more = <<>> THEN list \o more
        ELSE IF list[Len(list)].type = "string" /\ more[1].type = "string" THEN SubSeq(list, 1, Len(list) - 1) \o <<Str(list[Len(list)].value \o more[1].value)>> \o Tail(more) ELSE list \o more
      Whole(token) == <<Str(CssTokenText(token))>>
      Step(acc, token) ==
        LET isVar == token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) = N("var") ELSE FALSE)
            inner == TypedPieces(acc.s, token.args)
            open == IF token.t = "function" THEN CssIdentText(token.v) \o <<40>> ELSE <<token.v>>
            close == IF token.t = "function" THEN <<41>> ELSE <<CssClosers[token.v]>>
            ref == TypedReference(acc.s, token)
        IN CASE isVar -> [s |-> ref.s, v |-> Append(acc.v, ref.v)]
             [] token.t \in {"function", "block"} -> [s |-> inner.s, v |-> Join(Join(Join(acc.v, <<Str(open)>>), inner.v), <<Str(close)>>)]
             [] OTHER -> [acc EXCEPT !.v = Join(@, Whole(token))]
  IN WebFold(Step, [s |-> s, v |-> <<>>], ts)
TypedReference(s, token) ==
  LET name == CssPast(token.args, 1)
      comma == CssPast(token.args, name + 1)
      hasMore == comma <= Len(token.args)
      more == TypedUnparsed(s, SubSeq(token.args, comma + 1, Len(token.args)))
      Make(t, fallback) == WebAlloc(t, "CSSVariableReferenceValue", [variable |-> token.args[name].v, fallback |-> fallback])
  IN IF hasMore THEN Make(more.s, more.v) ELSE Make(s, Null)

\* Transforms.
CSSTransformValue_new(s, this, a) == IF a[1] = <<>> THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [items |-> a[1]]), this)
CSSTransformValue_count(s, this) == Len(O(s, this).slots.items)
CSSTransformValue_at(s, this, i) == Ok(s, O(s, this).slots.items[i + 1])
CSSTransformValue_setAt(s, this, i, v) == TypedPutAt(s, this, i, v)
CSSTransformValue_get_length(s, this) == Ok(s, IntV(CSSTransformValue_count(s, this)))
CSSTransformValue_get_is2D(s, this) == Ok(s, Bool(\A i \in DOMAIN O(s, this).slots.items : O(s, O(s, this).slots.items[i]).slots.is2D))
CSSTransformValue_toMatrix(s, this, a) ==
  LET items == O(s, this).slots.items
      list == [i \in DOMAIN items |-> TypedMatrix(s, items[i])] \o <<>>
  IN IF \E i \in DOMAIN list : list[i] = Absent THEN ThrowTypeError(s) ELSE GeometryMake(s, "DOMMatrix", WebFold(MatrixTimes, MatrixIdentity, list))
CSSTransformComponent_get_is2D(s, this) == Ok(s, Bool(O(s, this).slots.is2D))
CSSTransformComponent_set_is2D(s, this, v) ==
  IF O(s, this).slots.iface \in {"CSSSkew", "CSSSkewX", "CSSSkewY", "CSSPerspective"} THEN Ok(s, Undefined) ELSE Ok(SetSlots(s, this, [is2D |-> v = True]), Undefined)
CSSTransformComponent_toMatrix(s, this, a) == LET matrix == TypedMatrix(s, this) IN IF matrix = Absent THEN ThrowTypeError(s) ELSE GeometryMake(s, "DOMMatrix", matrix)
\* The matrix of a component, or Absent where a length has none in pixels.
TypedMatrix(s, v) ==
  LET slots == O(s, v).slots
      Px(key) == TypedIn(s, slots[key], N("px"))
      Pure(key) == TypedIn(s, slots[key], N("number"))
      Deg(key) == TypedIn(s, slots[key], N("deg"))
      Z(n, plain) == IF slots.is2D THEN plain ELSE n
      isNone == O(s, slots.length).slots.iface = "CSSKeywordValue"
      isStill == \A key \in {"x", "y", "z"} : NumIsZero(Pure(key))
      Known(keys, Of(_), matrix) == IF \E key \in keys : Of(key) = Absent THEN Absent ELSE [matrix EXCEPT !.is2D = slots.is2D]
      Flat(matrix) == IF slots.is2D THEN MatrixOf2D([i \in 1..6 |-> matrix.m[MatrixPlane[i]]]) ELSE [m |-> matrix.m, is2D |-> FALSE]
      far == [MatrixIdentity EXCEPT !.m[12] = NumNeg(NumDiv(OneNum, MathMax2(OneNum, Px("length"))))]
  IN CASE slots.iface = "CSSTranslate" -> Known(IF slots.is2D THEN {"x", "y"} ELSE {"x", "y", "z"}, Px, MatrixMove(Px("x"), Px("y"), Z(Px("z"), PosZero)))
       [] slots.iface = "CSSScale" -> Known({"x", "y", "z"}, Pure, MatrixScale(Pure("x"), Pure("y"), Z(Pure("z"), OneNum)))
       [] slots.iface = "CSSRotate" -> IF Deg("angle") = Absent THEN Absent ELSE Known({"x", "y", "z"}, Pure, IF slots.is2D THEN MatrixTurn(Deg("angle")) ELSE IF isStill THEN MatrixIdentity ELSE MatrixSpin(Pure("x"), Pure("y"), Pure("z"), Deg("angle")))
       [] slots.iface = "CSSSkew" -> Known({"ax", "ay"}, Deg, MatrixSkew(Deg("ax"), Deg("ay")))
       [] slots.iface = "CSSSkewX" -> Known({"ax"}, Deg, MatrixSkew(Deg("ax"), PosZero))
       [] slots.iface = "CSSSkewY" -> Known({"ay"}, Deg, MatrixSkew(PosZero, Deg("ay")))
       [] slots.iface = "CSSPerspective" -> IF isNone THEN [MatrixIdentity EXCEPT !.is2D = FALSE] ELSE Known({"length"}, Px, far)
       [] OTHER -> Flat(MatrixSlots(s, slots.matrix))
TypedPut(s, this, key, v, base, isMixed) ==
  LET one == TypedNumberish(s, v) IN IF ~TypedFits(one.s, one.v, base, isMixed) THEN ThrowTypeError(s) ELSE Ok(SetSlots(one.s, this, key :> one.v), Undefined)
\* Puts the fields of a component, each [key, value, base, isMixed].
TypedPutAll(s, this, is2D, fields) ==
  LET Put(r, one) == IF IsAbrupt(r) THEN r ELSE TypedPut(r.s, this, one[1], one[2], one[3], one[4])
      done == WebFold(Put, Ok(SetSlots(s, this, [is2D |-> is2D]), Undefined), fields)
  IN IF IsAbrupt(done) THEN done ELSE Ok(done.s, this)
WebSlots_CSSTranslate == {"x", "y", "z"}
CSSTranslate_set_x(s, this, v) == TypedPut(s, this, "x", v, "length", TRUE)
CSSTranslate_set_y(s, this, v) == TypedPut(s, this, "y", v, "length", TRUE)
CSSTranslate_set_z(s, this, v) == TypedPut(s, this, "z", v, "length", FALSE)
WebSlots_CSSRotate == {"x", "y", "z", "angle"}
CSSRotate_set_x(s, this, v) == TypedPut(s, this, "x", v, "number", FALSE)
CSSRotate_set_y(s, this, v) == TypedPut(s, this, "y", v, "number", FALSE)
CSSRotate_set_z(s, this, v) == TypedPut(s, this, "z", v, "number", FALSE)
CSSRotate_set_angle(s, this, v) == TypedPut(s, this, "angle", v, "angle", FALSE)
WebSlots_CSSScale == {"x", "y", "z"}
CSSScale_set_x(s, this, v) == TypedPut(s, this, "x", v, "number", FALSE)
CSSScale_set_y(s, this, v) == TypedPut(s, this, "y", v, "number", FALSE)
CSSScale_set_z(s, this, v) == TypedPut(s, this, "z", v, "number", FALSE)
WebSlots_CSSSkew == {"ax", "ay"}
CSSSkew_set_ax(s, this, v) == TypedPut(s, this, "ax", v, "angle", FALSE)
CSSSkew_set_ay(s, this, v) == TypedPut(s, this, "ay", v, "angle", FALSE)
WebSlots_CSSSkewX == {"ax"}
CSSSkewX_set_ax(s, this, v) == TypedPut(s, this, "ax", v, "angle", FALSE)
WebSlots_CSSSkewY == {"ay"}
CSSSkewY_set_ay(s, this, v) == TypedPut(s, this, "ay", v, "angle", FALSE)
CSSTranslate_new(s, this, a) ==
  LET zero == TypedUnit(s, PosZero, N("px")) IN
  TypedPutAll(zero.s, this, a[3] = Absent, <<<<"x", a[1], "length", TRUE>>, <<"y", a[2], "length", TRUE>>, <<"z", IF a[3] = Absent THEN Val(zero) ELSE a[3], "length", FALSE>>>>)
CSSRotate_new(s, this, a) ==
  LET isFlat == Len(a) = 1
      At(i, n) == IF isFlat THEN Num(n) ELSE a[i]
  IN TypedPutAll(s, this, isFlat, <<<<"x", At(1, PosZero), "number", FALSE>>, <<"y", At(2, PosZero), "number", FALSE>>, <<"z", At(3, OneNum), "number", FALSE>>, <<"angle", a[Len(a)], "angle", FALSE>>>>)
CSSScale_new(s, this, a) ==
  TypedPutAll(s, this, a[3] = Absent, <<<<"x", a[1], "number", FALSE>>, <<"y", a[2], "number", FALSE>>, <<"z", IF a[3] = Absent THEN Num(OneNum) ELSE a[3], "number", FALSE>>>>)
CSSSkew_new(s, this, a) == TypedPutAll(s, this, TRUE, <<<<"ax", a[1], "angle", FALSE>>, <<"ay", a[2], "angle", FALSE>>>>)
CSSSkewX_new(s, this, a) == TypedPutAll(s, this, TRUE, <<<<"ax", a[1], "angle", FALSE>>>>)
CSSSkewY_new(s, this, a) == TypedPutAll(s, this, TRUE, <<<<"ay", a[1], "angle", FALSE>>>>)
CSSPerspective_get_length(s, this) == Ok(s, O(s, this).slots.length)
CSSPerspective_set_length(s, this, v) ==
  LET word == TypedWordish(s, v)
      isNone == WebLower(O(word.s, word.v).slots.value) = N("none")
  IN IF v.type = "number" THEN ThrowTypeError(s) ELSE IF TypedIsNumeric(s, v) THEN TypedPut(s, this, "length", v, "length", FALSE)
     ELSE IF isNone THEN Ok(SetSlots(word.s, this, [length |-> word.v]), Undefined) ELSE ThrowTypeError(s)
CSSPerspective_new(s, this, a) == LET put == CSSPerspective_set_length(SetSlots(s, this, [is2D |-> FALSE]), this, a[1]) IN IF IsAbrupt(put) THEN put ELSE Ok(put.s, this)
WebSlots_CSSMatrixComponent == {"matrix"}
CSSMatrixComponent_new(s, this, a) ==
  LET matrix == MatrixSlots(s, a[1])
      own == IF O(s, a[1]).slots.iface = "DOMMatrix" THEN [s |-> s, v |-> a[1]] ELSE WebAlloc(s, "DOMMatrix", matrix)
      given == WebFieldOr(a[2], "is2D", Absent)
  IN Ok(SetSlots(own.s, this, [matrix |-> own.v, is2D |-> IF given = Absent THEN matrix.is2D ELSE given = True]), this)
\* The components of transform functions: the interface, whether it's flat, and what fills x, y and z, or ax and ay, from
\* the arguments, where 0 stands for the value that is left out.
TypedFunctions ==
  LET Move(isFlat, x, y, z) == <<"CSSTranslate", isFlat, <<x, y, z>>, PosZero, N("px")>>
      Grow(isFlat, x, y, z) == <<"CSSScale", isFlat, <<x, y, z>>, OneNum, N("number")>>
  IN (N("translate") :> Move(TRUE, 1, 2, 0)) @@ (N("translatex") :> Move(TRUE, 1, 0, 0)) @@ (N("translatey") :> Move(TRUE, 0, 1, 0)) @@ (N("translatez") :> Move(FALSE, 0, 0, 1))
     @@ (N("translate3d") :> Move(FALSE, 1, 2, 3)) @@ (N("scale") :> Grow(TRUE, 1, 2, 0)) @@ (N("scalex") :> Grow(TRUE, 1, 0, 0)) @@ (N("scaley") :> Grow(TRUE, 0, 1, 0))
     @@ (N("scalez") :> Grow(FALSE, 0, 0, 1)) @@ (N("scale3d") :> Grow(FALSE, 1, 2, 3))
TypedComponent(s, token) ==
  LET name == WebLower(token.v)
      groups == CssSplit(token.args, 1, 1, <<>>)
      isTurn == name \in {N("rotate"), N("rotatex"), N("rotatey"), N("rotatez"), N("rotate3d")}
      isSkew == name \in {N("skew"), N("skewx"), N("skewy")}
      Zero(i) == IF isSkew \/ (isTurn /\ i = Len(groups)) THEN N("deg") ELSE IF name \in DOMAIN TypedFunctions THEN TypedFunctions[name][5] ELSE IF name = N("perspective") THEN N("px") ELSE N("number")
      areSingle == \A i \in DOMAIN groups : Len(groups[i]) = 1
      made == TypedEach(s, [i \in DOMAIN groups |-> i], LAMBDA t, i : IF CssIsWord(groups[i], 1, N("none")) THEN TypedWord(t, N("none")) ELSE TypedOfToken(t, groups[i][1], Zero(i)))
      v == made.v
      isBad == ~areSingle \/ (IF areSingle THEN \E i \in DOMAIN v : v[i] = Absent ELSE FALSE)
      rule == TypedFunctions[name]
      fill == TypedUnit(made.s, rule[4], rule[5])
      At(i) == IF rule[3][i] = 0 \/ rule[3][i] > Len(v) THEN IF name = N("scale") /\ rule[3][i] = 2 THEN v[1] ELSE Val(fill) ELSE v[rule[3][i]]
      axis == CASE name = N("rotatex") -> <<OneNum, PosZero, PosZero>> [] name = N("rotatey") -> <<PosZero, OneNum, PosZero>> [] OTHER -> <<PosZero, PosZero, OneNum>>
      spun == TypedEach(made.s, axis, LAMBDA t, n : TypedNumberish(t, Num(n)))
      still == TypedUnit(made.s, PosZero, N("deg"))
      arePlain == \A i \in DOMAIN v : TypedIsUnit(made.s, v[i])
      list == [i \in DOMAIN v |-> O(made.s, v[i]).slots.value]
      matrix == WebAlloc(made.s, "DOMMatrix", IF Len(list) = 6 THEN MatrixOf2D(list) ELSE [m |-> list, is2D |-> FALSE])
  IN CASE isBad -> [s |-> s, v |-> Absent]
       [] name \in DOMAIN TypedFunctions -> WebAlloc(fill.s, rule[1], [is2D |-> rule[2], x |-> At(1), y |-> At(2), z |-> At(3)])
       [] name = N("rotate3d") -> WebAlloc(made.s, "CSSRotate", [is2D |-> FALSE, x |-> v[1], y |-> v[2], z |-> v[3], angle |-> v[4]])
       [] isTurn -> WebAlloc(spun.s, "CSSRotate", [is2D |-> name = N("rotate"), x |-> spun.v[1], y |-> spun.v[2], z |-> spun.v[3], angle |-> v[1]])
       [] name = N("skew") -> WebAlloc(still.s, "CSSSkew", [is2D |-> TRUE, ax |-> v[1], ay |-> IF Len(v) = 1 THEN Val(still) ELSE v[2]])
       [] name = N("skewx") -> WebAlloc(made.s, "CSSSkewX", [is2D |-> TRUE, ax |-> v[1]])
       [] name = N("skewy") -> WebAlloc(made.s, "CSSSkewY", [is2D |-> TRUE, ay |-> v[1]])
       [] name = N("perspective") -> WebAlloc(made.s, "CSSPerspective", [is2D |-> FALSE, length |-> v[1]])
       [] name \in {N("matrix"), N("matrix3d")} /\ arePlain -> WebAlloc(matrix.s, "CSSMatrixComponent", [is2D |-> Len(list) = 6, matrix |-> matrix.v])
       [] OTHER -> [s |-> s, v |-> Absent]
TypedComponentText(s, v) ==
  LET slots == O(s, v).slots
      Text(key) == TypedText(s, slots[key])
      Called(name, keys) == name \o <<40>> \o SvgJoin([i \in DOMAIN keys |-> Text(keys[i])], N(", ")) \o <<41>>
      IsPlain(key) == O(s, slots[key]).slots.iface = "CSSUnitValue"
      isStraight == IsPlain("ay") /\ (IF IsPlain("ay") THEN NumIsZero(O(s, slots.ay).slots.value) ELSE FALSE)
      isNegative == IsPlain("length") /\ (IF IsPlain("length") THEN NumLess(O(s, slots.length).slots.value, PosZero) ELSE FALSE)
      matrix == MatrixSlots(s, slots.matrix)
  IN CASE slots.iface = "CSSTranslate" -> IF slots.is2D THEN Called(N("translate"), <<"x", "y">>) ELSE Called(N("translate3d"), <<"x", "y", "z">>)
       [] slots.iface = "CSSScale" -> IF slots.is2D THEN Called(N("scale"), IF TypedIsEqual(s, slots.x, slots.y) THEN <<"x">> ELSE <<"x", "y">>) ELSE Called(N("scale3d"), <<"x", "y", "z">>)
       [] slots.iface = "CSSRotate" -> IF slots.is2D THEN Called(N("rotate"), <<"angle">>) ELSE Called(N("rotate3d"), <<"x", "y", "z", "angle">>)
       [] slots.iface = "CSSSkew" -> Called(N("skew"), IF isStraight THEN <<"ax">> ELSE <<"ax", "ay">>)
       [] slots.iface = "CSSSkewX" -> Called(N("skewX"), <<"ax">>)
       [] slots.iface = "CSSSkewY" -> Called(N("skewY"), <<"ay">>)
       [] slots.iface = "CSSPerspective" -> IF isNegative THEN N("perspective(calc(") \o Text("length") \o N("))") ELSE Called(N("perspective"), <<"length">>)
       [] OTHER -> MatrixText([m |-> matrix.m, is2D |-> slots.is2D])
CSSTransformComponent_toString(s, this, a) == Ok(s, Str(TypedComponentText(s, this)))

\* Colors, whose components are rgb, percent, number or angle, as the kinds of values that they take.
TypedChannel(s, v, kind) ==
  LET whole == NumMul(v.value, NumFromInt(100))
      word == TypedWordish(s, v)
      isNone == WebLower(O(word.s, word.v).slots.value) = N("none")
      fits == CASE kind = "rgb" -> TypedFits(s, v, "number", FALSE) \/ TypedFits(s, v, "percent", FALSE) [] OTHER -> TypedFits(s, v, kind, FALSE)
  IN CASE v.type = "number" -> IF kind \in {"rgb", "percent"} THEN TypedUnit(s, whole, N("percent")) ELSE TypedUnit(s, v.value, IF kind = "number" THEN N("number") ELSE N("deg"))
       [] TypedIsNumeric(s, v) /\ (IF TypedIsNumeric(s, v) THEN fits ELSE FALSE) -> Ok(s, v)
       [] ~TypedIsNumeric(s, v) /\ (IF TypedIsNumeric(s, v) THEN FALSE ELSE isNone) -> Ok(word.s, word.v)
       [] OTHER -> IF kind = "angle" THEN ThrowTypeError(s) ELSE WebThrow(s, "SyntaxError")
TypedColorPut(s, this, key, v, kind) == LET one == TypedChannel(s, v, kind) IN IF IsAbrupt(one) THEN one ELSE Ok(SetSlots(one.s, this, key :> Val(one)), Undefined)
TypedColorNew(s, this, a, fields) ==
  LET Put(r, i) == IF IsAbrupt(r) THEN r ELSE TypedColorPut(r.s, this, fields[i][1], a[i], fields[i][2])
      done == WebFold(Put, Ok(s, Undefined), [i \in DOMAIN fields |-> i])
  IN IF IsAbrupt(done) THEN done ELSE Ok(done.s, this)
WebSlots_CSSRGB == {"r", "g", "b", "alpha"}
CSSRGB_new(s, this, a) == TypedColorNew(s, this, a, <<<<"r", "rgb">>, <<"g", "rgb">>, <<"b", "rgb">>, <<"alpha", "percent">>>>)
CSSRGB_set_r(s, this, v) == TypedColorPut(s, this, "r", v, "rgb")
CSSRGB_set_g(s, this, v) == TypedColorPut(s, this, "g", v, "rgb")
CSSRGB_set_b(s, this, v) == TypedColorPut(s, this, "b", v, "rgb")
CSSRGB_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSHSL == {"h", "s", "l", "alpha"}
CSSHSL_new(s, this, a) == TypedColorNew(s, this, a, <<<<"h", "angle">>, <<"s", "percent">>, <<"l", "percent">>, <<"alpha", "percent">>>>)
CSSHSL_set_h(s, this, v) == TypedColorPut(s, this, "h", v, "angle")
CSSHSL_set_s(s, this, v) == TypedColorPut(s, this, "s", v, "percent")
CSSHSL_set_l(s, this, v) == TypedColorPut(s, this, "l", v, "percent")
CSSHSL_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSHWB == {"h", "w", "b", "alpha"}
CSSHWB_new(s, this, a) == TypedColorNew(s, this, a, <<<<"h", "angle">>, <<"w", "percent">>, <<"b", "percent">>, <<"alpha", "percent">>>>)
CSSHWB_set_h(s, this, v) == TypedColorPut(s, this, "h", v, "angle")
CSSHWB_set_w(s, this, v) == TypedColorPut(s, this, "w", v, "percent")
CSSHWB_set_b(s, this, v) == TypedColorPut(s, this, "b", v, "percent")
CSSHWB_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSLab == {"l", "a", "b", "alpha"}
CSSLab_new(s, this, a) == TypedColorNew(s, this, a, <<<<"l", "percent">>, <<"a", "number">>, <<"b", "number">>, <<"alpha", "percent">>>>)
CSSLab_set_l(s, this, v) == TypedColorPut(s, this, "l", v, "percent")
CSSLab_set_a(s, this, v) == TypedColorPut(s, this, "a", v, "number")
CSSLab_set_b(s, this, v) == TypedColorPut(s, this, "b", v, "number")
CSSLab_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSLCH == {"l", "c", "h", "alpha"}
CSSLCH_new(s, this, a) == TypedColorNew(s, this, a, <<<<"l", "percent">>, <<"c", "percent">>, <<"h", "angle">>, <<"alpha", "percent">>>>)
CSSLCH_set_l(s, this, v) == TypedColorPut(s, this, "l", v, "percent")
CSSLCH_set_c(s, this, v) == TypedColorPut(s, this, "c", v, "percent")
CSSLCH_set_h(s, this, v) == TypedColorPut(s, this, "h", v, "angle")
CSSLCH_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSOKLab == {"l", "a", "b", "alpha"}
CSSOKLab_new(s, this, a) == TypedColorNew(s, this, a, <<<<"l", "percent">>, <<"a", "number">>, <<"b", "number">>, <<"alpha", "percent">>>>)
CSSOKLab_set_l(s, this, v) == TypedColorPut(s, this, "l", v, "percent")
CSSOKLab_set_a(s, this, v) == TypedColorPut(s, this, "a", v, "number")
CSSOKLab_set_b(s, this, v) == TypedColorPut(s, this, "b", v, "number")
CSSOKLab_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSOKLCH == {"l", "c", "h", "alpha"}
CSSOKLCH_new(s, this, a) == TypedColorNew(s, this, a, <<<<"l", "percent">>, <<"c", "percent">>, <<"h", "angle">>, <<"alpha", "percent">>>>)
CSSOKLCH_set_l(s, this, v) == TypedColorPut(s, this, "l", v, "percent")
CSSOKLCH_set_c(s, this, v) == TypedColorPut(s, this, "c", v, "percent")
CSSOKLCH_set_h(s, this, v) == TypedColorPut(s, this, "h", v, "angle")
CSSOKLCH_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
WebSlots_CSSColor == {"alpha", "colorSpace", "channels"}
CSSColor_set_alpha(s, this, v) == TypedColorPut(s, this, "alpha", v, "percent")
CSSColor_set_colorSpace(s, this, v) == LET word == TypedWordish(s, v) IN Ok(SetSlots(word.s, this, [colorSpace |-> word.v]), Undefined)
CSSColor_set_channels(s, this, v) == ObservedFill(s, O(s, this).slots.channels, v)
CSSColor_new(s, this, a) ==
  LET array == ObservedMake(s, this, [k |-> "typedef", name |-> "CSSColorPercent"])
      named == CSSColor_set_colorSpace(SetSlots(array.s, this, [channels |-> Val(array)]), this, a[1])
      filled == CSSColor_set_channels(named.s, this, a[2])
      done == CSSColor_set_alpha(filled.s, this, a[3])
  IN IF IsAbrupt(filled) THEN filled ELSE IF IsAbrupt(done) THEN done ELSE Ok(done.s, this)
\* What an item of an observable array becomes, by whose array it is.
ObservedTaken(s, owner, v) ==
  LET iface == WebSlotOr(s, owner, "iface", "") IN
  IF iface = "CSSColor" THEN TypedChannel(s, v, "percent") ELSE IF iface = "SpeechRecognition" THEN Ok(s, v) ELSE IF CssIsConstructed(s, owner, v) THEN Ok(s, v) ELSE WebThrow(s, "NotAllowedError")
\* The functions of colors: the interface, and each component as [key, kind, what 100% is].
TypedColorFunctions ==
  LET Of(iface, one, two, three) == <<iface, <<one, two, three>>>>
      Percent(key, n) == <<key, "percent", NumFromInt(n)>>
      Number(key, n) == <<key, "number", n>>
      hue == <<"h", "angle", OneNum>>
      rgb == Of("CSSRGB", <<"r", "rgb", OneNum>>, <<"g", "rgb", OneNum>>, <<"b", "rgb", OneNum>>)
      hsl == Of("CSSHSL", hue, Percent("s", 100), Percent("l", 100))
      part == StrToNum(N("0.4"))
  IN (N("rgb") :> rgb) @@ (N("rgba") :> rgb) @@ (N("hsl") :> hsl) @@ (N("hsla") :> hsl) @@ (N("hwb") :> Of("CSSHWB", hue, Percent("w", 100), Percent("b", 100)))
     @@ (N("lab") :> Of("CSSLab", Percent("l", 100), Number("a", NumFromInt(125)), Number("b", NumFromInt(125)))) @@ (N("lch") :> Of("CSSLCH", Percent("l", 100), Percent("c", 150), hue))
     @@ (N("oklab") :> Of("CSSOKLab", Percent("l", 1), Number("a", part), Number("b", part))) @@ (N("oklch") :> Of("CSSOKLCH", Percent("l", 1), <<"c", "percent", part>>, hue))
TypedColorItem(s, token, kind, full) ==
  LET n == StrToNum(token.raw)
      hundred == NumFromInt(100)
  IN CASE token.t = "ident" -> TypedWord(s, N("none"))
       [] token.t = "number" -> LET made == CASE kind \in {"rgb", "number"} -> TypedUnit(s, n, N("number")) [] kind = "angle" -> TypedUnit(s, n, N("deg")) [] OTHER -> TypedUnit(s, NumDiv(NumMul(n, hundred), full), N("percent")) IN [s |-> made.s, v |-> Val(made)]
       [] token.t = "percentage" /\ kind = "number" -> LET made == TypedUnit(s, NumDiv(NumMul(n, full), hundred), N("number")) IN [s |-> made.s, v |-> Val(made)]
       [] OTHER -> TypedOfToken(s, token, N("number"))
\* Reifies the token of a color (§5.6), or gives Absent for one that has no object.
TypedColor(s, token) ==
  LET name == WebLower(token.v)
      given == SelectSeq(CssNoSpace(token.args), LAMBDA one : ~(one.t = "char" /\ (IF one.t = "char" THEN one.v \in {44, 47} ELSE FALSE)))
      isSpace == name = N("color")
      rule == IF isSpace THEN <<"CSSColor", [i \in 1..3 |-> <<"x", "percent", OneNum>>]>> ELSE TypedColorFunctions[name]
      ts == IF isSpace THEN Tail(given) ELSE given
      Item(t, i) == IF i > Len(ts) THEN LET one == TypedUnit(t, NumFromInt(100), N("percent")) IN [s |-> one.s, v |-> Val(one)] ELSE IF i = 4 THEN TypedColorItem(t, ts[i], "percent", OneNum) ELSE TypedColorItem(t, ts[i], rule[2][i][2], rule[2][i][3])
      items == TypedEach(s, <<1, 2, 3, 4>>, Item)
      v == items.v
      color == CssColorOfText(CssTokenText(token), CssAbsolute)
      plain == TypedEach(s, [i \in 1..3 |-> <<color.c[i], N("number")>>] \o <<<<NumMul(color.alpha, NumFromInt(100)), N("percent")>>>>, LAMBDA t, pair : WebAlloc(t, "CSSUnitValue", [value |-> pair[1], unit |-> pair[2], text |-> Absent]))
      word == TypedWord(items.s, WebLower(given[1].v))
      space == WebAlloc(word.s, "CSSColor", [colorSpace |-> word.v, alpha |-> v[4]])
      array == ObservedMake(space.s, space.v, [k |-> "typedef", name |-> "CSSColorPercent"])
      filled == ObservedFill(array.s, Val(array), SubSeq(v, 1, 3))
  IN CASE token.t # "function" -> WebAlloc(plain.s, "CSSRGB", [r |-> plain.v[1], g |-> plain.v[2], b |-> plain.v[3], alpha |-> plain.v[4]])
       [] name \notin DOMAIN TypedColorFunctions /\ ~isSpace -> [s |-> s, v |-> Absent]
       [] CssIsWord(given, 1, N("from")) \/ (\E i \in DOMAIN v : v[i] = Absent) -> [s |-> s, v |-> Absent]
       [] isSpace -> [s |-> SetSlots(filled.s, space.v, [channels |-> Val(array)]), v |-> space.v]
       [] OTHER -> WebAlloc(items.s, rule[1], (rule[2][1][1] :> v[1]) @@ (rule[2][2][1] :> v[2]) @@ (rule[2][3][1] :> v[3]) @@ [alpha |-> v[4]])
CSSColorValue_parse(s, this, a) ==
  LET ts == CssTrim(CssTokensOf(a[1].value))
      word == WebLower(ts[1].v)
      isWord == ts[1].t = "ident" /\ word \in CssSystemNames \cup {N("currentcolor")}
      keyword == TypedWord(s, word)
      made == TypedColor(s, ts[1])
      other == WebAlloc(s, "CSSStyleValue", [property |-> N("color"), value |-> CssPartText(CssColorAt(ts, 1)), text |-> Absent])
  IN IF Len(ts) # 1 THEN WebThrow(s, "SyntaxError") ELSE IF CssColorAt(ts, 1) = Absent THEN WebThrow(s, "SyntaxError")
     ELSE IF isWord THEN Ok(keyword.s, keyword.v) ELSE IF made.v = Absent THEN Ok(other.s, other.v) ELSE Ok(made.s, made.v)
TypedColorText(s, v) ==
  LET slots == O(s, v).slots
      name == CHOOSE name \in DOMAIN TypedColorFunctions : TypedColorFunctions[name][1] = slots.iface /\ name \notin {N("rgba"), N("hsla")}
      isSpace == slots.iface = "CSSColor"
      items == IF isSpace THEN <<slots.colorSpace>> \o ObservedItems(s, slots.channels) ELSE [i \in 1..3 |-> slots[TypedColorFunctions[name][2][i][1]]]
  IN (IF isSpace THEN N("color") ELSE name) \o <<40>> \o SvgJoin([i \in DOMAIN items |-> TypedText(s, items[i])], <<32>>) \o N(" / ") \o TypedText(s, slots.alpha) \o <<41>>

\* The text of any value (§6).
TypedText(s, v) ==
  LET slots == O(s, v).slots IN
  CASE WebSlotOr(s, v, "text", Absent) # Absent -> slots.text
    [] slots.iface \in {"CSSStyleValue", "CSSImageValue", "CSSKeywordValue"} -> slots.value
    [] TypedIsNumeric(s, v) -> TypedMathText(s, v, FALSE, FALSE)
    [] slots.iface = "CSSUnparsedValue" -> TypedPiecesText(s, v)
    [] slots.iface = "CSSTransformValue" -> SvgJoin([i \in DOMAIN slots.items |-> TypedComponentText(s, slots.items[i])], <<32>>)
    [] OTHER -> TypedColorText(s, v)
CSSStyleValue_toString(s, this, a) == Ok(s, Str(TypedText(s, this)))
