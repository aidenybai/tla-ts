\* Numbers of CSS Typed OM. A unit value has a value and a unit; a math value has the slot items, what it works on.

\* A type (§4.3.2): the power of each base type, and the base type that its percentages stand for.
TypedBases == <<"length", "angle", "time", "frequency", "resolution", "flex", "percent">>
TypedBaseNames ==
  [length |-> SV("length"), angle |-> SV("angle"), time |-> SV("time"), frequency |-> SV("frequency"), resolution |-> SV("resolution"), flex |-> SV("flex"), percent |-> SV("percent")]
TypedPure == [powers |-> [base \in DOMAIN TypedBaseNames |-> 0], hint |-> Absent]
TypedUnitType(unit) ==
  LET lower == WebLower(unit)
      Of(name) == [TypedPure EXCEPT !.powers[name] = 1]
  IN CASE unit = N("number") -> TypedPure [] unit = N("percent") -> Of("percent") [] lower \in {<<>>, <<37>>} \/ lower \notin DOMAIN CssBases -> Absent [] OTHER -> Of(CssBases[lower])
TypedHinted(type, hint) ==
  [powers |-> IF hint = "percent" THEN type.powers ELSE [type.powers EXCEPT ![hint] = @ + type.powers["percent"], !["percent"] = 0], hint |-> hint]
\* Two types with one hint, or Absent.
TypedAligned(one, two) ==
  CASE one = Absent \/ two = Absent -> Absent
    [] one.hint # Absent /\ two.hint # Absent -> IF one.hint = two.hint THEN <<one, two>> ELSE Absent
    [] one.hint # Absent -> <<one, TypedHinted(two, one.hint)>>
    [] two.hint # Absent -> <<TypedHinted(one, two.hint), two>>
    [] OTHER -> <<one, two>>
TypedAdd(one, two) ==
  LET both == TypedAligned(one, two)
      Holds(Test(_)) == \E i \in {1, 2} : \E base \in DOMAIN TypedBaseNames : Test(base) /\ both[i].powers[base] # 0
      hasMix == both[1].hint = Absent /\ Holds(LAMBDA base : base = "percent") /\ Holds(LAMBDA base : base # "percent")
      hints == SelectSeq(TypedBases, LAMBDA base : base # "percent" /\ TypedHinted(both[1], base).powers = TypedHinted(both[2], base).powers)
  IN CASE both = Absent -> Absent [] both[1].powers = both[2].powers -> both[1] [] ~hasMix -> Absent [] hints = <<>> -> Absent [] OTHER -> TypedHinted(both[1], hints[1])
TypedTimes(one, two) ==
  LET both == TypedAligned(one, two) IN IF both = Absent THEN Absent ELSE [both[1] EXCEPT !.powers = [base \in DOMAIN TypedBaseNames |-> both[1].powers[base] + both[2].powers[base]]]
TypedInverse(type) == IF type = Absent THEN Absent ELSE [type EXCEPT !.powers = [base \in DOMAIN TypedBaseNames |-> 0 - type.powers[base]]]
TypedTypeOf(s, v) ==
  LET slots == O(s, v).slots
      types == [i \in DOMAIN slots.items |-> TypedTypeOf(s, slots.items[i])] \o <<>>
  IN CASE slots.iface = "CSSUnitValue" -> TypedUnitType(slots.unit) [] slots.iface = "CSSMathNegate" -> types[1] [] slots.iface = "CSSMathInvert" -> TypedInverse(types[1])
       [] slots.iface = "CSSMathProduct" -> WebFold(TypedTimes, types[1], Tail(types)) [] OTHER -> WebFold(TypedAdd, types[1], Tail(types))
\* Whether a value matches a base type or number, or a percentage of one where isMixed.
TypedFits(s, v, base, isMixed) ==
  LET type == TypedTypeOf(s, v)
      IsOnly(name) == \A other \in DOMAIN TypedBaseNames : type.powers[other] = IF other = name THEN 1 ELSE 0
  IN IF type = Absent THEN FALSE ELSE (IsOnly(base) /\ (type.hint = Absent \/ (isMixed /\ type.hint = base))) \/ (isMixed /\ IsOnly("percent") /\ type.hint \in {Absent, "percent"})

TypedIsNumeric(s, v) == IF "id" \notin DOMAIN v THEN FALSE ELSE O(s, v).slots.iface \in {"CSSUnitValue", "CSSMathSum", "CSSMathProduct", "CSSMathNegate", "CSSMathInvert", "CSSMathMin", "CSSMathMax", "CSSMathClamp"}
TypedIsUnit(s, v) == O(s, v).slots.iface = "CSSUnitValue"
TypedUnit(s, n, unit) == GeometryMake(s, "CSSUnitValue", [value |-> n, unit |-> unit, text |-> Absent])
TypedMath(s, iface, items) == GeometryMake(s, iface, [items |-> items, text |-> Absent])
\* Rectifies a numberish value, to [s, v].
TypedNumberish(s, v) == IF v.type = "number" THEN WebAlloc(s, "CSSUnitValue", [value |-> v.value, unit |-> N("number"), text |-> Absent]) ELSE [s |-> s, v |-> v]
\* Makes each of a list, where Make gives [s, v].
TypedEach(s, list, Make(_, _)) == WebFold(LAMBDA acc, one : LET made == Make(acc.s, one) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], list)

CSSUnitValue_new(s, this, a) ==
  IF TypedUnitType(a[2].value) = Absent THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [value |-> a[1].value, unit |-> WebLower(a[2].value), text |-> Absent]), this)
CSSUnitValue_get_value(s, this) == Ok(s, Num(O(s, this).slots.value))
CSSUnitValue_set_value(s, this, v) == Ok(SetSlots(s, this, [value |-> v.value, text |-> Absent]), Undefined)
CSSUnitValue_get_unit(s, this) == Ok(s, Str(O(s, this).slots.unit))
TypedMathNew(s, this, list) ==
  LET items == TypedEach(s, list, TypedNumberish)
      made == SetSlots(items.s, this, [items |-> items.v, text |-> Absent])
  IN IF list = <<>> THEN WebThrow(s, "SyntaxError") ELSE IF TypedTypeOf(made, this) = Absent THEN ThrowTypeError(s) ELSE Ok(made, this)
CSSMathSum_new(s, this, a) == TypedMathNew(s, this, a[1])
CSSMathProduct_new(s, this, a) == TypedMathNew(s, this, a[1])
CSSMathMin_new(s, this, a) == TypedMathNew(s, this, a[1])
CSSMathMax_new(s, this, a) == TypedMathNew(s, this, a[1])
CSSMathNegate_new(s, this, a) == TypedMathNew(s, this, a)
CSSMathInvert_new(s, this, a) == TypedMathNew(s, this, a)
CSSMathClamp_new(s, this, a) == TypedMathNew(s, this, a)
TypedOperators ==
  [CSSMathSum |-> SV("sum"), CSSMathProduct |-> SV("product"), CSSMathNegate |-> SV("negate"), CSSMathInvert |-> SV("invert"), CSSMathMin |-> SV("min"), CSSMathMax |-> SV("max"), CSSMathClamp |-> SV("clamp")]
CSSMathValue_get_operator(s, this) == Ok(s, TypedOperators[O(s, this).slots.iface])
TypedValues(s, this) == WebSame(s, this, "values", "CSSNumericArray", [items |-> O(s, this).slots.items])
CSSMathSum_get_values(s, this) == TypedValues(s, this)
CSSMathProduct_get_values(s, this) == TypedValues(s, this)
CSSMathMin_get_values(s, this) == TypedValues(s, this)
CSSMathMax_get_values(s, this) == TypedValues(s, this)
CSSMathNegate_get_value(s, this) == Ok(s, O(s, this).slots.items[1])
CSSMathInvert_get_value(s, this) == Ok(s, O(s, this).slots.items[1])
CSSMathClamp_get_lower(s, this) == Ok(s, O(s, this).slots.items[1])
CSSMathClamp_get_value(s, this) == Ok(s, O(s, this).slots.items[2])
CSSMathClamp_get_upper(s, this) == Ok(s, O(s, this).slots.items[3])
CSSNumericArray_count(s, this) == Len(O(s, this).slots.items)
CSSNumericArray_at(s, this, i) == Ok(s, O(s, this).slots.items[i + 1])
CSSNumericArray_get_length(s, this) == Ok(s, IntV(CSSNumericArray_count(s, this)))

\* The operations of a value and others.
TypedCombine(s, this, iface, others, Of(_, _)) ==
  LET slots == O(s, this).slots
      items == (IF slots.iface = iface THEN slots.items ELSE <<this>>) \o others
      At(i) == O(s, items[i]).slots
      areUnits == \A i \in DOMAIN items : TypedIsUnit(s, items[i])
      powered == SelectSeq([i \in DOMAIN items |-> At(i).unit], LAMBDA unit : unit # N("number"))
      isSingle == areUnits /\ (IF ~areUnits THEN FALSE ELSE IF iface = "CSSMathProduct" THEN Len(powered) < 2 ELSE \A i \in DOMAIN items : At(i).unit = At(1).unit)
      made == TypedMath(s, iface, items)
  IN IF isSingle THEN TypedUnit(s, WebFold(LAMBDA n, item : Of(n, O(s, item).slots.value), At(1).value, Tail(items)), IF powered = <<>> THEN N("number") ELSE powered[1])
     ELSE IF TypedTypeOf(made.s, Val(made)) = Absent THEN ThrowTypeError(s) ELSE made
TypedNegated(s, v) ==
  LET slots == O(s, v).slots IN
  CASE slots.iface = "CSSMathNegate" -> [s |-> s, v |-> slots.items[1]] [] slots.iface = "CSSUnitValue" -> WebAlloc(s, "CSSUnitValue", [value |-> NumNeg(slots.value), unit |-> slots.unit, text |-> Absent])
    [] OTHER -> WebAlloc(s, "CSSMathNegate", [items |-> <<v>>, text |-> Absent])
TypedIsPure(s, v) == TypedIsUnit(s, v) /\ (IF TypedIsUnit(s, v) THEN O(s, v).slots.unit = N("number") ELSE FALSE)
TypedInverted(s, v) ==
  LET slots == O(s, v).slots IN
  CASE slots.iface = "CSSMathInvert" -> [s |-> s, v |-> slots.items[1]] [] TypedIsPure(s, v) -> WebAlloc(s, "CSSUnitValue", [value |-> NumDiv(OneNum, slots.value), unit |-> slots.unit, text |-> Absent])
    [] OTHER -> WebAlloc(s, "CSSMathInvert", [items |-> <<v>>, text |-> Absent])
CSSNumericValue_add(s, this, a) == LET list == TypedEach(s, a[1], TypedNumberish) IN TypedCombine(list.s, this, "CSSMathSum", list.v, NumAdd)
CSSNumericValue_sub(s, this, a) ==
  LET list == TypedEach(s, a[1], LAMBDA t, v : LET one == TypedNumberish(t, v) IN TypedNegated(one.s, one.v)) IN TypedCombine(list.s, this, "CSSMathSum", list.v, NumAdd)
CSSNumericValue_mul(s, this, a) == LET list == TypedEach(s, a[1], TypedNumberish) IN TypedCombine(list.s, this, "CSSMathProduct", list.v, NumMul)
CSSNumericValue_div(s, this, a) ==
  LET list == TypedEach(s, a[1], TypedNumberish)
      turned == TypedEach(list.s, list.v, TypedInverted)
      hasZero == \E i \in DOMAIN list.v : TypedIsPure(list.s, list.v[i]) /\ (IF TypedIsPure(list.s, list.v[i]) THEN NumIsZero(O(list.s, list.v[i]).slots.value) ELSE FALSE)
  IN IF hasZero THEN ThrowError(s, "RangeError") ELSE TypedCombine(turned.s, this, "CSSMathProduct", turned.v, NumMul)
CSSNumericValue_min(s, this, a) == LET list == TypedEach(s, a[1], TypedNumberish) IN TypedCombine(list.s, this, "CSSMathMin", list.v, MathMin2)
CSSNumericValue_max(s, this, a) == LET list == TypedEach(s, a[1], TypedNumberish) IN TypedCombine(list.s, this, "CSSMathMax", list.v, MathMax2)
TypedIsEqual(s, one, two) ==
  LET left == O(s, one).slots
      right == O(s, two).slots
  IN IF left.iface # right.iface THEN FALSE ELSE IF left.iface = "CSSUnitValue" THEN left.unit = right.unit /\ NumSameValueZero(left.value, right.value)
     ELSE Len(left.items) = Len(right.items) /\ \A i \in DOMAIN left.items : TypedIsEqual(s, left.items[i], right.items[i])
CSSNumericValue_equals(s, this, a) ==
  LET list == TypedEach(s, a[1], TypedNumberish) IN Ok(list.s, Bool(\A i \in DOMAIN list.v : TypedIsEqual(list.s, this, list.v[i])))
CSSNumericValue_type(s, this, a) ==
  LET type == TypedTypeOf(s, this)
      used == SelectSeq(TypedBases, LAMBDA base : type.powers[base] # 0)
      made == WebRecord(s, [i \in DOMAIN used |-> <<TypedBaseNames[used[i]], IntV(type.powers[used[i]])>>] \o (IF type.hint = Absent THEN <<>> ELSE <<<<SV("percentHint"), TypedBaseNames[type.hint]>>>>))
  IN Ok(made.s, made.v)

\* A sum value (§4.3.1): terms [n, units], units the power of each unit, or Absent.
TypedNoUnits == [unit \in {} |-> 0]
TypedAreAlike(one, two) == DOMAIN one = DOMAIN two /\ \A unit \in DOMAIN one : one[unit] = two[unit]
TypedUnitsTimes(one, two) ==
  LET Power(units, unit) == IF unit \in DOMAIN units THEN units[unit] ELSE 0
      all == [unit \in DOMAIN one \cup DOMAIN two |-> Power(one, unit) + Power(two, unit)]
  IN [unit \in {unit \in DOMAIN all : all[unit] # 0} |-> all[unit]]
TypedUnitsType(units) ==
  WebFold(LAMBDA type, unit : TypedTimes(type, LET one == TypedUnitType(unit) IN [one EXCEPT !.powers = [base \in DOMAIN TypedBaseNames |-> one.powers[base] * units[unit]]]), TypedPure, SetToSeqFrom(DOMAIN units, <<>>))
TypedSum(s, v) ==
  LET slots == O(s, v).slots
      sums == [i \in DOMAIN slots.items |-> TypedSum(s, slots.items[i])] \o <<>>
      isBad == \E i \in DOMAIN sums : sums[i] = Absent
      isPlain == \A i \in DOMAIN sums : Len(sums[i]) = 1 /\ TypedAreAlike(sums[i][1].units, sums[1][1].units)
      canonical == CssCanonical(CssAbsolute, slots.value, slots.unit)
      Put(acc, term) ==
        LET same == {i \in DOMAIN acc : TypedAreAlike(acc[i].units, term.units)} IN IF same = {} THEN Append(acc, term) ELSE [acc EXCEPT ![CHOOSE i \in same : TRUE].n = NumAdd(@, term.n)]
      added == WebFold(Put, <<>>, FoldLeftSeq(sums))
      type == WebFold(LAMBDA acc, term : TypedAdd(acc, TypedUnitsType(term.units)), TypedUnitsType(added[1].units), Tail(added))
      Cross(acc, sum) == ConcatMap(acc, LAMBDA one : [i \in DOMAIN sum |-> [n |-> NumMul(one.n, sum[i].n), units |-> TypedUnitsTimes(one.units, sum[i].units)]])
      Pick(Of(_, _), first, rest) == <<[first EXCEPT !.n = WebFold(LAMBDA n, sum : Of(n, sum[1].n), first.n, rest)]>>
      inner == sums[1][1]
  IN CASE slots.iface = "CSSUnitValue" -> <<[n |-> canonical.n, units |-> IF slots.unit = N("number") THEN TypedNoUnits ELSE canonical.unit :> 1]>>
       [] isBad -> Absent
       [] slots.iface = "CSSMathSum" -> IF type = Absent THEN Absent ELSE added
       [] slots.iface = "CSSMathNegate" -> [i \in DOMAIN sums[1] |-> [sums[1][i] EXCEPT !.n = NumNeg(@)]]
       [] slots.iface = "CSSMathProduct" -> WebFold(Cross, <<[n |-> OneNum, units |-> TypedNoUnits]>>, sums)
       [] slots.iface = "CSSMathInvert" -> IF Len(sums[1]) > 1 THEN Absent ELSE <<[n |-> NumDiv(OneNum, inner.n), units |-> [unit \in DOMAIN inner.units |-> 0 - inner.units[unit]]]>>
       [] ~isPlain -> Absent
       [] slots.iface = "CSSMathMin" -> Pick(MathMin2, inner, Tail(sums))
       [] slots.iface = "CSSMathMax" -> Pick(MathMax2, inner, Tail(sums))
       [] OTHER -> <<[inner EXCEPT !.n = MathMax2(inner.n, MathMin2(sums[2][1].n, sums[3][1].n))]>>
\* The single unit of a term, number for none, or Absent.
TypedTermUnit(term) ==
  LET units == DOMAIN term.units
      only == CHOOSE unit \in units : TRUE
  IN IF units = {} THEN N("number") ELSE IF Cardinality(units) > 1 THEN Absent ELSE IF term.units[only] # 1 THEN Absent ELSE only
\* A term in a unit that is in lower case, or Absent.
TypedTermIn(term, unit) ==
  LET from == TypedTermUnit(term) IN
  IF from = Absent THEN Absent ELSE IF from = unit THEN term.n
  ELSE IF unit \notin DOMAIN CssAbsolute THEN Absent ELSE IF CssAbsolute[unit][2] # from THEN Absent ELSE NumDiv(term.n, CssAbsolute[unit][1])
\* A value in a unit, or Absent.
TypedIn(s, v, unit) == LET sum == TypedSum(s, v) IN IF sum = Absent THEN Absent ELSE IF Len(sum) # 1 THEN Absent ELSE TypedTermIn(sum[1], unit)
CSSNumericValue_to(s, this, a) ==
  LET unit == IF TypedUnitType(a[1].value) = Absent THEN Absent ELSE WebLower(a[1].value)
      slots == O(s, this).slots
      n == IF TypedIsUnit(s, this) /\ (IF TypedIsUnit(s, this) THEN slots.unit = unit ELSE FALSE) THEN slots.value ELSE TypedIn(s, this, unit)
  IN IF unit = Absent THEN WebThrow(s, "SyntaxError") ELSE IF n = Absent THEN ThrowTypeError(s) ELSE TypedUnit(s, n, unit)
CSSNumericValue_toSum(s, this, a) ==
  LET units == [i \in DOMAIN a[1] |-> WebLower(a[1][i].value)]
      sum == TypedSum(s, this)
      isBad == sum = Absent \/ (IF sum = Absent THEN FALSE ELSE \E i \in DOMAIN sum : TypedTermUnit(sum[i]) = Absent)
      own == SortCodeUnits({TypedTermUnit(sum[i]) : i \in DOMAIN sum})
      \* Each asked unit takes all the terms that it can hold.
      Take(acc, unit) ==
        LET Fits(term) == TypedTermIn(term, unit) # Absent
            mine == SelectSeq(acc.left, Fits)
        IN [left |-> SelectSeq(acc.left, LAMBDA term : ~Fits(term)), got |-> Append(acc.got, <<WebFold(LAMBDA n, term : NumAdd(n, TypedTermIn(term, unit)), PosZero, mine), unit>>)]
      taken == WebFold(Take, [left |-> sum, got |-> <<>>], IF units = <<>> THEN own ELSE units)
      made == TypedEach(s, taken.got, LAMBDA t, pair : WebAlloc(t, "CSSUnitValue", [value |-> pair[1], unit |-> pair[2], text |-> Absent]))
  IN IF \E i \in DOMAIN a[1] : TypedUnitType(a[1][i].value) = Absent THEN WebThrow(s, "SyntaxError") ELSE IF isBad THEN ThrowTypeError(s) ELSE IF taken.left # <<>> THEN ThrowTypeError(s)
     ELSE TypedMath(made.s, "CSSMathSum", made.v)

\* The texts of numbers (§6.3).
TypedUnitText(slots) ==
  LET unit == CASE slots.unit = N("number") -> <<>> [] slots.unit = N("percent") -> <<37>> [] OTHER -> slots.unit IN
  IF NumIsFinite(slots.value) THEN CssNumberText(slots.value) \o unit ELSE CssMathText(CssNum(slots.value, unit), "number")
TypedMathText(s, v, isNested, isBare) ==
  LET slots == O(s, v).slots
      items == slots.items
      At(item) == TypedMathText(s, item, TRUE, FALSE)
      Inner(item) == O(s, item).slots.items[1]
      IsA(item, iface) == O(s, item).slots.iface = iface
      Wrapped(text) == IF isBare THEN text ELSE (IF isNested THEN <<40>> ELSE N("calc(")) \o text \o <<41>>
      Listed(name) == name \o <<40>> \o SvgJoin([i \in DOMAIN items |-> TypedMathText(s, items[i], TRUE, TRUE)], N(", ")) \o <<41>>
      Chain(iface, turned, plain) == At(items[1]) \o ConcatMap(Tail(items), LAMBDA item : IF IsA(item, iface) THEN turned \o At(Inner(item)) ELSE plain \o At(item))
  IN CASE slots.iface = "CSSUnitValue" -> TypedUnitText(slots)
       [] slots.iface = "CSSMathMin" -> Listed(N("min")) [] slots.iface = "CSSMathMax" -> Listed(N("max")) [] slots.iface = "CSSMathClamp" -> Listed(N("clamp"))
       [] slots.iface = "CSSMathSum" -> Wrapped(Chain("CSSMathNegate", N(" - "), N(" + ")))
       [] slots.iface = "CSSMathProduct" -> Wrapped(Chain("CSSMathInvert", N(" / "), N(" * ")))
       [] slots.iface = "CSSMathNegate" -> Wrapped(<<45>> \o At(items[1]))
       [] OTHER -> Wrapped(N("1 / ") \o At(items[1]))

\* Reified numbers (§5.5), each [s, v] where v is Absent for one that has no object.
TypedOfTree(s, node) ==
  LET kids == IF node.k \in {"negate", "invert"} THEN <<node.item>> ELSE node.items
      items == TypedEach(s, kids, TypedOfTree)
      calls == (N("min") :> "CSSMathMin") @@ (N("max") :> "CSSMathMax") @@ (N("clamp") :> "CSSMathClamp")
      Make(iface) == IF \E i \in DOMAIN items.v : items.v[i] = Absent THEN [s |-> s, v |-> Absent] ELSE WebAlloc(items.s, iface, [items |-> items.v, text |-> Absent])
  IN CASE node.k = "num" -> IF node.unit = Absent THEN [s |-> s, v |-> Absent]
                            ELSE WebAlloc(s, "CSSUnitValue", [value |-> node.n, unit |-> CASE node.unit = <<>> -> N("number") [] node.unit = <<37>> -> N("percent") [] OTHER -> node.unit, text |-> Absent])
       [] node.k = "sum" -> Make("CSSMathSum") [] node.k = "product" -> Make("CSSMathProduct") [] node.k = "negate" -> Make("CSSMathNegate") [] node.k = "invert" -> Make("CSSMathInvert")
       [] node.k = "call" -> IF node.name \in DOMAIN calls THEN Make(calls[node.name]) ELSE [s |-> s, v |-> Absent]
       [] OTHER -> [s |-> s, v |-> Absent]
\* A token, where a zero without a unit has the unit zero.
TypedOfToken(s, token, zero) ==
  LET n == StrToNum(token.raw)
      unit == WebLower(token.v)
      tree == CssMathOf(token, "percentage")
      simple == CssSimplified(tree, CssAbsolute)
      made == TypedOfTree(s, simple)
      Of(value, name) == WebAlloc(s, "CSSUnitValue", [value |-> value, unit |-> name, text |-> Absent])
      none == [s |-> s, v |-> Absent]
  IN CASE token.t = "number" -> Of(n, IF NumIsZero(n) THEN zero ELSE N("number"))
       [] token.t = "percentage" -> Of(n, N("percent"))
       [] token.t = "dimension" -> IF TypedUnitType(unit) = Absent THEN none ELSE Of(n, unit)
       [] token.t = "function" -> IF unit \notin CssMathNames THEN none ELSE IF tree = Absent THEN none ELSE IF made.v = Absent THEN made ELSE IF TypedTypeOf(made.s, made.v) = Absent THEN none
                                  ELSE IF simple.k = "num" THEN WebAlloc(made.s, "CSSMathSum", [items |-> <<made.v>>, text |-> Absent]) ELSE made
       [] OTHER -> none
CSSNumericValue_parse(s, this, a) ==
  LET ts == CssTrim(CssTokensOf(a[1].value))
      made == TypedOfToken(s, ts[1], N("number"))
  IN IF Len(ts) # 1 THEN WebThrow(s, "SyntaxError") ELSE IF made.v = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(SetSlots(made.s, made.v, [text |-> a[1].value]), made.v)

CSS_number(s, this, a) == TypedUnit(s, a[1].value, N("number"))
CSS_percent(s, this, a) == TypedUnit(s, a[1].value, N("percent"))
CSS_cap(s, this, a) == TypedUnit(s, a[1].value, N("cap"))
CSS_ch(s, this, a) == TypedUnit(s, a[1].value, N("ch"))
CSS_em(s, this, a) == TypedUnit(s, a[1].value, N("em"))
CSS_ex(s, this, a) == TypedUnit(s, a[1].value, N("ex"))
CSS_ic(s, this, a) == TypedUnit(s, a[1].value, N("ic"))
CSS_lh(s, this, a) == TypedUnit(s, a[1].value, N("lh"))
CSS_rcap(s, this, a) == TypedUnit(s, a[1].value, N("rcap"))
CSS_rch(s, this, a) == TypedUnit(s, a[1].value, N("rch"))
CSS_rem(s, this, a) == TypedUnit(s, a[1].value, N("rem"))
CSS_rex(s, this, a) == TypedUnit(s, a[1].value, N("rex"))
CSS_ric(s, this, a) == TypedUnit(s, a[1].value, N("ric"))
CSS_rlh(s, this, a) == TypedUnit(s, a[1].value, N("rlh"))
CSS_vw(s, this, a) == TypedUnit(s, a[1].value, N("vw"))
CSS_vh(s, this, a) == TypedUnit(s, a[1].value, N("vh"))
CSS_vi(s, this, a) == TypedUnit(s, a[1].value, N("vi"))
CSS_vb(s, this, a) == TypedUnit(s, a[1].value, N("vb"))
CSS_vmin(s, this, a) == TypedUnit(s, a[1].value, N("vmin"))
CSS_vmax(s, this, a) == TypedUnit(s, a[1].value, N("vmax"))
CSS_svw(s, this, a) == TypedUnit(s, a[1].value, N("svw"))
CSS_svh(s, this, a) == TypedUnit(s, a[1].value, N("svh"))
CSS_svi(s, this, a) == TypedUnit(s, a[1].value, N("svi"))
CSS_svb(s, this, a) == TypedUnit(s, a[1].value, N("svb"))
CSS_svmin(s, this, a) == TypedUnit(s, a[1].value, N("svmin"))
CSS_svmax(s, this, a) == TypedUnit(s, a[1].value, N("svmax"))
CSS_lvw(s, this, a) == TypedUnit(s, a[1].value, N("lvw"))
CSS_lvh(s, this, a) == TypedUnit(s, a[1].value, N("lvh"))
CSS_lvi(s, this, a) == TypedUnit(s, a[1].value, N("lvi"))
CSS_lvb(s, this, a) == TypedUnit(s, a[1].value, N("lvb"))
CSS_lvmin(s, this, a) == TypedUnit(s, a[1].value, N("lvmin"))
CSS_lvmax(s, this, a) == TypedUnit(s, a[1].value, N("lvmax"))
CSS_dvw(s, this, a) == TypedUnit(s, a[1].value, N("dvw"))
CSS_dvh(s, this, a) == TypedUnit(s, a[1].value, N("dvh"))
CSS_dvi(s, this, a) == TypedUnit(s, a[1].value, N("dvi"))
CSS_dvb(s, this, a) == TypedUnit(s, a[1].value, N("dvb"))
CSS_dvmin(s, this, a) == TypedUnit(s, a[1].value, N("dvmin"))
CSS_dvmax(s, this, a) == TypedUnit(s, a[1].value, N("dvmax"))
CSS_cqw(s, this, a) == TypedUnit(s, a[1].value, N("cqw"))
CSS_cqh(s, this, a) == TypedUnit(s, a[1].value, N("cqh"))
CSS_cqi(s, this, a) == TypedUnit(s, a[1].value, N("cqi"))
CSS_cqb(s, this, a) == TypedUnit(s, a[1].value, N("cqb"))
CSS_cqmin(s, this, a) == TypedUnit(s, a[1].value, N("cqmin"))
CSS_cqmax(s, this, a) == TypedUnit(s, a[1].value, N("cqmax"))
CSS_cm(s, this, a) == TypedUnit(s, a[1].value, N("cm"))
CSS_mm(s, this, a) == TypedUnit(s, a[1].value, N("mm"))
CSS_Q(s, this, a) == TypedUnit(s, a[1].value, N("q"))
CSS_in(s, this, a) == TypedUnit(s, a[1].value, N("in"))
CSS_pt(s, this, a) == TypedUnit(s, a[1].value, N("pt"))
CSS_pc(s, this, a) == TypedUnit(s, a[1].value, N("pc"))
CSS_px(s, this, a) == TypedUnit(s, a[1].value, N("px"))
CSS_deg(s, this, a) == TypedUnit(s, a[1].value, N("deg"))
CSS_grad(s, this, a) == TypedUnit(s, a[1].value, N("grad"))
CSS_rad(s, this, a) == TypedUnit(s, a[1].value, N("rad"))
CSS_turn(s, this, a) == TypedUnit(s, a[1].value, N("turn"))
CSS_s(s, this, a) == TypedUnit(s, a[1].value, N("s"))
CSS_ms(s, this, a) == TypedUnit(s, a[1].value, N("ms"))
CSS_Hz(s, this, a) == TypedUnit(s, a[1].value, N("hz"))
CSS_kHz(s, this, a) == TypedUnit(s, a[1].value, N("khz"))
CSS_dpi(s, this, a) == TypedUnit(s, a[1].value, N("dpi"))
CSS_dpcm(s, this, a) == TypedUnit(s, a[1].value, N("dpcm"))
CSS_dppx(s, this, a) == TypedUnit(s, a[1].value, N("dppx"))
CSS_fr(s, this, a) == TypedUnit(s, a[1].value, N("fr"))
