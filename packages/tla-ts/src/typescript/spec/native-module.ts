import { foldNames } from "./library";

export const NATIVE_MODULE = foldNames(String.raw`---- MODULE ESNative ----
EXTENDS ESRuntime
LBail == [type |-> "bail"]
\* A lowered function's plain form computes on the integers of "int" Numbers, strictly within
\* IntLimit, and on a boolean as 1 or 0. Each operation gives what JavaScript's gives, or PlainBail
\* where that isn't an "int" Number, such as -0 or a result past IntLimit, which passes the call on
\* to the function's lowered form.
PlainBail == -IntLimit
PlainInt(r) == IF -IntLimit < r /\ r < IntLimit THEN r ELSE PlainBail
PlainAdd(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainInt(a + b)
PlainSub(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainInt(a - b)
\* A product of operands within 2^15, which stays within IntLimit as TLC computes it, and which is
\* -0 where an operand is 0 and the other negative.
PlainMul(a, b) ==
  IF a = PlainBail \/ b = PlainBail \/ ~(-32768 < a /\ a < 32768 /\ -32768 < b /\ b < 32768) \/
     ((a = 0 \/ b = 0) /\ (a < 0 \/ b < 0))
  THEN PlainBail ELSE a * b
\* The remainder of a dividend that isn't negative by a positive divisor, as JavaScript's takes the
\* dividend's sign.
PlainMod(a, b) == IF a = PlainBail \/ b = PlainBail \/ a < 0 \/ b <= 0 THEN PlainBail ELSE a % b
\* Math.floor(a / b) for a positive divisor. Where a / b isn't an integer it's at least 1/b from
\* each integer, and the double nearest it is within |a / b| * 2^-53 < 2^-23 / b of it, so the
\* double's floor is the quotient's.
PlainFloorDiv(a, b) == IF a = PlainBail \/ b = PlainBail \/ b <= 0 THEN PlainBail ELSE a \div b
\* The greatest base whose power of each exponent from 1 to 29 is within IntLimit.
PlainPowerBound == <<1073741823, 32767, 1023, 181, 63, 31, 19, 13, 10, 7, 6, 5, 4, 4, 3, 3, 3, 3,
                     2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2>>
PlainPow(a, b) ==
  IF a = PlainBail \/ b = PlainBail \/ b < 0 THEN PlainBail
  ELSE IF b = 0 THEN 1
  ELSE IF a \in -1..1 \/ (b <= 29 /\ -PlainPowerBound[b] <= a /\ a <= PlainPowerBound[b]) THEN a ^ b
  ELSE PlainBail
PlainNeg(a) == IF a = PlainBail \/ a = 0 THEN PlainBail ELSE -a
PlainNot(a) == IF a = PlainBail THEN PlainBail ELSE 1 - a
PlainEqual(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE IF a = b THEN 1 ELSE 0
PlainLt(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE IF a < b THEN 1 ELSE 0
PlainLe(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE IF a <= b THEN 1 ELSE 0
PlainGt(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE IF a > b THEN 1 ELSE 0
PlainGe(a, b) == IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE IF a >= b THEN 1 ELSE 0
IsLComposite(v) == v.type \in {"lobject", "larray", "lset", "lmap"}
LIsPrimitive(v) == v.type \in {"undefined", "null", "boolean", "number", "string"}
\* A value that a call stores or passes, which mustn't be an object the state holds.
LOwn(v) == IF IsLComposite(v) THEN LBail ELSE v
LTruthy(v) == IF IsLComposite(v) THEN TRUE ELSE ToBooleanValue(v)
LNot(v) == IF v.type = "bail" THEN v ELSE Bool(~LTruthy(v))
LValue(r) == IF r.type = "bail" THEN r ELSE r.v
LNumber(v) == v.type = "number"
LTypeOf(v) ==
  CASE v.type = "null" \/ IsLComposite(v) -> Str(N("object"))
    [] v.type = "undefined" -> Str(N("undefined"))
    [] v.type = "boolean" -> Str(N("boolean"))
    [] v.type = "number" -> Str(N("number"))
    [] v.type = "string" -> Str(N("string"))
    [] OTHER -> LBail
\* [[Get]] of an own data property, an array's or a string's length, and the size of a Set or a Map.
LGet(v, k) ==
  CASE v.type = "lobject" -> IF k \in DOMAIN v.vals THEN v.vals[k] ELSE LBail
    [] v.type = "larray" /\ k = N("length") -> IntV(Len(v.elems))
    [] v.type = "string" /\ k = N("length") -> IntV(Len(v.value))
    [] v.type = "lset" /\ k = N("size") -> IntV(Len(v.elems))
    [] v.type = "lmap" /\ k = N("size") -> IntV(Len(v.keys))
    [] OTHER -> LBail
\* The names that an object or an array inherits a property of, from the prototypes as the module's
\* top level leaves them, which no step changes.
LInheritedNames(s) ==
  LET names(prototype) == SelectSeq(OwnKeysOf(O(s, Intrinsic(s, prototype))), IsString)
      keys == names("ObjectPrototype") \o names("ArrayPrototype")
  IN {keys[i].value : i \in DOMAIN keys}
LIsIndex(v, i, n) == i.type = "number" /\ i.value.k = "int" /\ i.value.i >= 0 /\ i.value.i < n
LIndex(v, i) ==
  CASE v.type = "larray" /\ LIsIndex(v, i, Len(v.elems)) -> v.elems[i.value.i + 1]
    [] v.type = "lobject" /\ i.type = "string" -> IF i.value \in DOMAIN v.vals THEN v.vals[i.value] ELSE LBail
    [] OTHER -> LBail
\* [[Get]] of a property that v may not have, which reads undefined where nothing v inherits from
\* has it either, or of one of a string's code units.
LRead(v, i, inherited) ==
  CASE v.type = "lobject" /\ i.type = "string" ->
         IF i.value \in DOMAIN v.vals THEN v.vals[i.value] ELSE IF i.value \in inherited THEN LBail ELSE Undefined
    [] v.type = "larray" /\ LIsIndex(v, i, Len(v.elems)) -> v.elems[i.value.i + 1]
    [] v.type = "larray" /\ i.type = "number" /\ i.value.k = "int" ->
         IF NumToString(i.value) \in inherited THEN LBail ELSE Undefined
    [] v.type = "string" /\ LIsIndex(v, i, Len(v.value)) -> Str(<<v.value[i.value.i + 1]>>)
    [] i.type = "string" -> LGet(v, i.value)
    [] OTHER -> LBail
\* The element at i of an array that an array pattern takes apart.
LElement(v, i) == IF v.type # "larray" THEN LBail ELSE IF i <= Len(v.elems) THEN v.elems[i] ELSE Undefined
LAreText(a, b) == (a.type = "string" \/ b.type = "string") /\ LIsPrimitive(a) /\ LIsPrimitive(b)
LArith(op, a, b) ==
  IF LNumber(a) /\ LNumber(b) THEN Num(NumberOperation(a.value, op, b.value))
  ELSE IF op = "+" /\ LAreText(a, b) THEN Str(PrimitiveToUnits(a) \o PrimitiveToUnits(b))
  ELSE LBail
LRelation(op, a, b) ==
  CASE LNumber(a) /\ LNumber(b) -> NumberRelation(a.value, op, b.value)
    [] a.type = "string" /\ b.type = "string" ->
         Bool(CASE op = "<" -> LexLess(a.value, b.value)
                [] op = ">" -> LexLess(b.value, a.value)
                [] op = "<=" -> ~LexLess(b.value, a.value)
                [] op = ">=" -> ~LexLess(a.value, b.value))
    [] OTHER -> LBail
\* A template literal of strings and the primitives between them.
LTemplate(parts) ==
  IF \E i \in DOMAIN parts : ~LIsPrimitive(parts[i]) THEN LBail ELSE Str(ConcatMap(parts, PrimitiveToUnits))
LStrict(a, b) ==
  IF LIsPrimitive(a) /\ LIsPrimitive(b) THEN Bool(IsStrictlyEqual(a, b))
  ELSE IF (LIsPrimitive(a) /\ IsLComposite(b)) \/ (IsLComposite(a) /\ LIsPrimitive(b)) THEN False
  ELSE LBail
LLoose(a, b) ==
  IF LIsPrimitive(a) /\ LIsPrimitive(b) /\ a.type = b.type THEN Bool(IsStrictlyEqual(a, b))
  ELSE IF a.type \in {"undefined", "null"} /\ b.type \in {"undefined", "null"} THEN True
  ELSE LBail
LNegate(v) == IF LNumber(v) THEN Num(NumUnaryMinus(v.value)) ELSE LBail
LPlus(v) == IF LNumber(v) THEN v ELSE LBail
LBitwiseNot(v) == IF LNumber(v) THEN Num(NumBitwiseNOT(v.value)) ELSE LBail
LIncrement(v, d) == IF LNumber(v) THEN Num(NumAdd(v.value, NumFromInt(d))) ELSE LBail
LEmptyObject == [type |-> "lobject", keys |-> <<>>, vals |-> <<>>]
\* An object literal of distinct names and their values.
LLiteral(names, values) ==
  IF \E i \in DOMAIN values : values[i].type = "bail" THEN LBail
  ELSE [type |-> "lobject", keys |-> names,
        vals |-> [name \in {names[i] : i \in DOMAIN names} |-> values[CHOOSE i \in DOMAIN names : names[i] = name]]]
\* CreateDataProperty on an ordinary object, which keeps a key where it was, or adds it last.
LPut(o, k, v) ==
  IF o.type # "lobject" \/ v.type = "bail" THEN LBail
  ELSE IF k \in DOMAIN o.vals THEN [o EXCEPT !.vals[k] = v]
  ELSE [o EXCEPT !.keys = Append(@, k), !.vals = @ @@ (k :> v)]
\* LPut of a computed key.
LPutKey(o, k, v) ==
  IF k.type = "string" /\ ~IsArrayIndexUnits(k.value) /\ k.value # N("__proto__") THEN LPut(o, k.value, v) ELSE LBail
RECURSIVE LCopyKeys(_, _, _)
LCopyKeys(o, a, keys) == IF keys = <<>> THEN o ELSE LCopyKeys(LPut(o, Head(keys), a.vals[Head(keys)]), a, Tail(keys))
\* CopyDataProperties from a primitive, which gives no keys but a string's, or from an object. LSpread
\* takes an object of primitives, but for the properties that the literal replaces after the spread.
LSpreadShared(o, a) ==
  CASE o.type # "lobject" -> LBail
    [] a.type \in {"undefined", "null", "boolean", "number"} -> o
    [] a.type = "lobject" ->
         IF o.keys = <<>> THEN a
         ELSE IF \E i \in DOMAIN a.keys : IsArrayIndexUnits(a.keys[i]) THEN LBail
         ELSE LCopyKeys(o, a, a.keys)
    [] OTHER -> LBail
LSpread(o, a, replaced) ==
  IF a.type = "lobject" /\ \E i \in DOMAIN a.keys : a.keys[i] \notin replaced /\ IsLComposite(a.vals[a.keys[i]]) THEN LBail
  ELSE LSpreadShared(o, a)
LArray(list) == IF \E i \in DOMAIN list : list[i].type = "bail" THEN LBail ELSE [type |-> "larray", elems |-> list]
\* The elements that a spread of an array or a Set gives an array literal, in the order their
\* iterators give them, which must be primitives, or <<LBail>>.
LSpreadElems(v) ==
  IF v.type \in {"larray", "lset"} /\ \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v.elems
  ELSE <<LBail>>
\* The elements of an array or a Set that the array that takes them replaces, so that each
\* object among them still has one holder.
LElems(v) == IF v.type \in {"larray", "lset"} THEN v.elems ELSE <<LBail>>
\* The object that a spread of an object first in an object literal starts from, where the literal
\* replaces that object, and with it what holds the objects among its values.
LFields(v) == LSpreadShared(LEmptyObject, v)
\* The elements that a for...of statement gives of a value that nothing changes while it runs.
LIterated(v) ==
  IF v.type = "lmap" THEN [i \in DOMAIN v.keys |-> LArray(<<v.keys[i], v.vals[i]>>)] ELSE LElems(v)
\* Array.prototype.concat, of an array and the lists that its arguments add: an array's elements, or
\* the argument itself. LCopied is an argument that the new array may hold beside what holds it now.
LCopied(v) == IF v.type = "larray" /\ \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v ELSE LOwn(v)
LArrayElems(v) == IF v.type = "larray" THEN v.elems ELSE <<LBail>>
LConcatPart(v) == IF v.type = "larray" THEN v.elems ELSE <<v>>
\* PutValue of a property: an ordinary object's own data property or a new one that no prototype
\* sets, or an array's element within it or just after it.
LAssign(c, k, v) ==
  CASE v.type = "bail" -> LBail
    [] c.type = "lobject" /\ k.type = "string" ->
         IF k.value \in DOMAIN c.vals \/ (~IsArrayIndexUnits(k.value) /\ k.value # N("__proto__")) THEN LPut(c, k.value, v) ELSE LBail
    [] c.type = "larray" /\ LIsIndex(c, k, Len(c.elems) + 1) ->
         IF k.value.i = Len(c.elems) THEN [c EXCEPT !.elems = Append(@, v)] ELSE [c EXCEPT !.elems[k.value.i + 1] = v]
    [] OTHER -> LBail
\* Whether a method takes its argument at an index as a composite: push its elements, a Map's set
\* its value and a Set's add its element where the lowering knows the composite just made, which
\* the collection then owns, and is distinct from every element it holds.
LIsOwnedArgument(m, i) == m \in {"push", "unshift"} \/ (m = "splice" /\ i > 2) \/ (m = "setOwned" /\ i = 2) \/ m = "addOwned"
\* Whether a Set's or an array's elements are all primitives, which SameValueZero compares as they are.
LPrimitives(v) == \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i])
\* An index of Array.prototype.slice or splice, relative to the end where it's negative, or -1 where it
\* isn't an integer.
LRelative(v, n, default) ==
  CASE v.type = "undefined" -> default
    [] v.type = "number" /\ v.value.k = "int" ->
         IF v.value.i < 0 THEN (IF n + v.value.i < 0 THEN 0 ELSE n + v.value.i)
         ELSE IF v.value.i < n THEN v.value.i ELSE n
    [] OTHER -> -1
\* The built-in methods on a lowered receiver, as [c, v]: the receiver after the call and its result,
\* each LBail where the call bails.
LJoined(v) == IF v.type \in {"undefined", "null"} THEN <<>> ELSE PrimitiveToUnits(v)
LMethod(c, m, args) ==
  LET a == IF args = <<>> THEN Undefined ELSE args[1] IN
  CASE \E i \in DOMAIN args : args[i].type = "bail" \/ (IsLComposite(args[i]) /\ ~LIsOwnedArgument(m, i)) -> [c |-> LBail, v |-> LBail]
    [] c.type = "lset" /\ (m = "add" \/ (m = "addOwned" /\ LIsPrimitive(a))) ->
         [c |-> IF KeyIndex(c.elems, a) # 0 THEN c ELSE [c EXCEPT !.elems = Append(@, CanonicalizeKeyedCollectionKey(a))], v |-> c]
    [] c.type = "lset" /\ m = "addOwned" -> [c |-> [c EXCEPT !.elems = Append(@, a)], v |-> c]
    [] c.type = "larray" /\ m = "push" -> [c |-> [c EXCEPT !.elems = @ \o args], v |-> IntV(Len(c.elems) + Len(args))]
    [] c.type = "larray" /\ m = "pop" ->
         IF c.elems = <<>> THEN [c |-> c, v |-> Undefined] ELSE [c |-> [c EXCEPT !.elems = SubSeq(@, 1, Len(@) - 1)], v |-> c.elems[Len(c.elems)]]
    [] c.type = "larray" /\ m = "shift" ->
         IF c.elems = <<>> THEN [c |-> c, v |-> Undefined] ELSE [c |-> [c EXCEPT !.elems = Tail(@)], v |-> Head(c.elems)]
    [] c.type = "larray" /\ m = "includes" /\ Len(args) = 1 -> [c |-> c, v |-> Bool(KeyIndex(c.elems, a) # 0)]
    [] c.type = "larray" /\ m = "unshift" -> [c |-> [c EXCEPT !.elems = args \o @], v |-> IntV(Len(c.elems) + Len(args))]
    [] c.type = "larray" /\ m = "splice" /\ args # <<>> ->
         LET n == Len(c.elems)
             k == LRelative(a, n, 0)
             count == IF Len(args) = 1 THEN n
                      ELSE IF args[2].type = "number" /\ args[2].value.k = "int" THEN args[2].value.i ELSE -1
             d == IF count > n - k THEN n - k ELSE count
         IN IF k < 0 \/ count < 0 THEN [c |-> LBail, v |-> LBail]
            ELSE [c |-> [c EXCEPT !.elems = SubSeq(@, 1, k) \o SubSeq(args, 3, Len(args)) \o SubSeq(@, k + d + 1, n)],
                  v |-> LArray(SubSeq(c.elems, k + 1, k + d))]
    [] c.type = "larray" /\ m = "indexOf" /\ Len(args) = 1 ->
         LET at == {i \in DOMAIN c.elems : IsStrictlyEqual(c.elems[i], a)} IN
         [c |-> c, v |-> IF at = {} THEN IntV(-1) ELSE IntV((CHOOSE i \in at : \A j \in at : i <= j) - 1)]
    [] c.type = "larray" /\ m = "at" /\ Len(args) = 1 /\ a.type = "number" /\ a.value.k = "int" ->
         LET k == IF a.value.i < 0 THEN Len(c.elems) + a.value.i ELSE a.value.i IN
         [c |-> c, v |-> IF k < 0 \/ k >= Len(c.elems) THEN Undefined ELSE c.elems[k + 1]]
    [] c.type = "larray" /\ m = "join" /\ (a.type = "string" \/ args = <<>>) ->
         LET separator == IF args = <<>> THEN <<44>> ELSE a.value
             units == [i \in DOMAIN c.elems |-> IF i = 1 THEN LJoined(c.elems[i]) ELSE separator \o LJoined(c.elems[i])]
         IN [c |-> c, v |-> IF LPrimitives(c) THEN Str(ConcatMap(units, LAMBDA u : u)) ELSE LBail]
    [] c.type = "lset" /\ m = "has" -> [c |-> c, v |-> Bool(KeyIndex(c.elems, a) # 0)]
    [] c.type = "lset" /\ m = "delete" ->
         LET i == KeyIndex(c.elems, a) IN
         IF i = 0 THEN [c |-> c, v |-> False]
         ELSE [c |-> [c EXCEPT !.elems = SubSeq(@, 1, i - 1) \o SubSeq(@, i + 1, Len(@))], v |-> True]
    [] c.type = "lmap" /\ m = "has" -> [c |-> c, v |-> Bool(KeyIndex(c.keys, a) # 0)]
    [] c.type = "lmap" /\ m = "get" -> LET i == KeyIndex(c.keys, a) IN [c |-> c, v |-> IF i = 0 THEN Undefined ELSE c.vals[i]]
    [] c.type = "lmap" /\ m \in {"set", "setOwned"} ->
         LET i == KeyIndex(c.keys, a)
             value == IF Len(args) < 2 THEN Undefined ELSE args[2]
         IN [c |-> IF i # 0 THEN [c EXCEPT !.vals[i] = value]
                   ELSE [c EXCEPT !.keys = Append(@, CanonicalizeKeyedCollectionKey(a)), !.vals = Append(@, value)],
             v |-> c]
    [] c.type = "lmap" /\ m = "delete" ->
         LET i == KeyIndex(c.keys, a) IN
         IF i = 0 THEN [c |-> c, v |-> False]
         ELSE [c |-> [c EXCEPT !.keys = SubSeq(@, 1, i - 1) \o SubSeq(@, i + 1, Len(@)),
                               !.vals = SubSeq(@, 1, i - 1) \o SubSeq(@, i + 1, Len(@))], v |-> True]
    [] OTHER -> [c |-> LBail, v |-> LBail]
\* A callback's results on an array's elements and their indices, in order.
LResults(elems, F(_, _)) == [i \in DOMAIN elems |-> F(elems[i], IntV(i - 1))]
\* The index of the first result that bails or fails test, or 0, where the method that calls the
\* callback stops.
LFirst(rs, test(_)) ==
  LET stops == {i \in DOMAIN rs : rs[i].type = "bail" \/ ~test(rs[i])} IN
  IF stops = {} THEN 0 ELSE CHOOSE i \in stops : \A k \in stops : i <= k
\* Array.prototype.every and some, which stop at the first result that fails or passes.
LEvery(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F)
      i == LFirst(rs, LTruthy)
  IN IF i = 0 THEN True ELSE IF rs[i].type = "bail" THEN LBail ELSE False
LSome(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F)
      i == LFirst(rs, LAMBDA r : ~LTruthy(r))
  IN IF i = 0 THEN False ELSE IF rs[i].type = "bail" THEN LBail ELSE True
\* Array.prototype.map and filter, whose array ArraySpeciesCreate makes an array's constructor's.
\* filter's, as slice's, holds the elements of the array it's called on, which a store then owns.
LMap(c, F(_, _)) == IF c.type # "larray" THEN LBail ELSE LArray(LResults(c.elems, F))
LFilter(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F) IN
  IF \E i \in DOMAIN rs : rs[i].type = "bail" THEN LBail ELSE
  LET kept == SelectSeq([i \in DOMAIN rs |-> i], LAMBDA i : LTruthy(rs[i]))
  IN LArray([j \in DOMAIN kept |-> c.elems[kept[j]]])
LSlice(c, start, end) ==
  IF c.type \notin {"larray", "string"} THEN LBail ELSE
  LET list == IF c.type = "string" THEN c.value ELSE c.elems
      n == Len(list)
      k == LRelative(start, n, 0)
      f == LRelative(end, n, n)
  IN IF k < 0 \/ f < 0 THEN LBail
     ELSE LET kept == [j \in 1..(IF f > k THEN f - k ELSE 0) |-> list[k + j]] IN
          IF c.type = "string" THEN Str(kept) ELSE LArray(kept)
\* Array.prototype.with, a new array of an array's elements with one at an index, relative to the
\* end where it's negative, replaced: of primitives alone, so that no two arrays hold one object, and
\* LBail where the index isn't an integer or lies outside the array, where with throws.
LWith(c, i, v) ==
  IF c.type # "larray" \/ v.type = "bail" \/ IsLComposite(v) \/ ~(i.type = "number" /\ i.value.k = "int")
     \/ \E k \in DOMAIN c.elems : IsLComposite(c.elems[k]) THEN LBail
  ELSE LET n == Len(c.elems)
           k == IF i.value.i < 0 THEN n + i.value.i ELSE i.value.i
       IN IF k < 0 \/ k >= n THEN LBail ELSE LArray([c.elems EXCEPT ![k + 1] = v])
\* Array.prototype.sort of an array that nothing else holds, by the comparator a - b, b - a, or
\* none: of finite Numbers for a comparator and of strings for none, so that the comparator is
\* consistent and the stable sort that ES2019 makes it has one result, each element at the count of
\* those that sort before it. LBail for any other element, among them NaN, where a - b isn't
\* consistent.
LSortLess(order, a, b) ==
  CASE order = "ascending" -> NumCompare(a.value, b.value) < 0
    [] order = "descending" -> NumCompare(b.value, a.value) < 0
    [] OTHER -> LexLess(a.value, b.value)
LSortable(order, v) == IF order = "string" THEN v.type = "string" ELSE v.type = "number" /\ NumIsFinite(v.value)
LSort(c, order) ==
  IF c.type # "larray" \/ \E i \in DOMAIN c.elems : ~LSortable(order, c.elems[i]) THEN LBail
  ELSE LET e == c.elems
           rank(i) == Cardinality({j \in DOMAIN e : LSortLess(order, e[j], e[i]) \/ (j < i /\ ~LSortLess(order, e[i], e[j]))})
       IN LArray([k \in DOMAIN e |-> e[CHOOSE i \in DOMAIN e : rank(i) = k - 1]])
\* Array.prototype.sort of an array that nothing else holds, by a comparator that subtracts one
\* element's keys from the other's, in order, up to the first difference that isn't 0. isAscending
\* tells which way each key sorts. LBail where a key isn't a finite Number.
RECURSIVE LKeysLess(_, _, _, _)
LKeysLess(isAscending, a, b, k) ==
  k <= Len(a) /\ LET order == NumCompare(a[k].value, b[k].value) IN
    IF order = 0 THEN LKeysLess(isAscending, a, b, k + 1) ELSE (order < 0) = isAscending[k]
LSortKeys(c, isAscending, F(_, _)) ==
  IF c.type # "larray" THEN LBail
  ELSE LET e == c.elems
           keys == [i \in DOMAIN e |-> [k \in DOMAIN isAscending |-> F(e[i], k)]]
           rank(i) == Cardinality({j \in DOMAIN e : LKeysLess(isAscending, keys[j], keys[i], 1) \/ (j < i /\ ~LKeysLess(isAscending, keys[i], keys[j], 1))})
       IN IF \E i \in DOMAIN e : e[i].type = "undefined" \/ \E k \in DOMAIN isAscending : ~(LNumber(keys[i][k]) /\ NumIsFinite(keys[i][k].value)) THEN LBail
          ELSE LArray([k \in DOMAIN e |-> e[CHOOSE i \in DOMAIN e : rank(i) = k - 1]])
\* Array.prototype.sort by any comparator, of an array that nothing else holds. An element goes at the
\* count of those before it, where the comparator orders every two elements the same way round and
\* these counts are distinct, which leaves a stable sort one result. LBail for any other comparator,
\* an undefined element, which sort puts last, or over 100 elements.
LSign(v) ==
  IF ~LNumber(v) THEN 2 ELSE IF NumIsNaN(v.value) THEN 0
  ELSE LET order == NumCompare(v.value, NumFromInt(0)) IN IF order < 0 THEN -1 ELSE IF order > 0 THEN 1 ELSE 0
LSortBy(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail
  ELSE IF Len(c.elems) > 100 \/ \E i \in DOMAIN c.elems : c.elems[i].type = "undefined" THEN LBail
  ELSE LET e == c.elems
           signs == [i \in DOMAIN e |-> [j \in DOMAIN e |-> IF i = j THEN 0 ELSE LSign(F(e[i], e[j]))]]
           isBefore(j, i) == signs[j][i] < 0 \/ (signs[j][i] = 0 /\ j < i)
           ranks == [i \in DOMAIN e |-> Cardinality({j \in DOMAIN e \ {i} : isBefore(j, i)}) + 1]
       IN IF \E i, j \in DOMAIN e : signs[i][j] = 2 \/ signs[i][j] # -signs[j][i] \/ (i # j /\ ranks[i] = ranks[j]) THEN LBail
          ELSE LArray([k \in DOMAIN e |-> e[CHOOSE i \in DOMAIN e : ranks[i] = k]])
\* Array.from of an array-like object of a length alone, which reads undefined at each index.
LFrom(length, F(_, _)) ==
  IF length.type = "number" /\ length.value.k = "int" /\ length.value.i >= 0 /\ length.value.i <= 65536
  THEN LArray([i \in 1..length.value.i |-> F(Undefined, IntV(i - 1))])
  ELSE LBail
\* Array.prototype.find, and an iterator's find, which stops at the first result that passes.
LFind(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F)
      i == LFirst(rs, LAMBDA r : ~LTruthy(r))
  IN IF i = 0 THEN Undefined ELSE IF rs[i].type = "bail" THEN LBail ELSE c.elems[i]
\* The element that find gives of an array, at the index that findIndex gives.
LFound(v, i) == IF i = IntV(-1) THEN Undefined ELSE LIndex(v, i)
LFindIndex(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F)
      i == LFirst(rs, LAMBDA r : ~LTruthy(r))
  IN IF i = 0 THEN IntV(-1) ELSE IF rs[i].type = "bail" THEN LBail ELSE IntV(i - 1)
\* Array.prototype.reduce of an array of at most 1,000 elements, with an initial value or from the
\* first element, which an empty array lacks.
LReduceFrom(c, first, start, F(_, _, _)) ==
  LET RECURSIVE step(_, _)
      step(i, acc) == IF acc.type = "bail" \/ i > Len(c.elems) THEN acc ELSE step(i + 1, F(acc, c.elems[i], IntV(i - 1)))
  IN step(first, start)
LReduce(c, start, F(_, _, _)) ==
  IF c.type # "larray" THEN LBail ELSE IF Len(c.elems) > 1000 THEN LBail ELSE LReduceFrom(c, 1, start, F)
LReduceElements(c, F(_, _, _)) ==
  IF c.type # "larray" THEN LBail ELSE IF Len(c.elems) \notin 1..1000 THEN LBail ELSE LReduceFrom(c, 2, c.elems[1], F)
\* The values that a Set's, an array's or a Map's values() iterator gives, and the keys that a Set's
\* or a Map's keys() iterator gives, as an array, which only iterator helpers and new Set read.
LValues(v) ==
  CASE v.type \in {"larray", "lset"} -> [type |-> "larray", elems |-> v.elems]
    [] v.type = "lmap" -> [type |-> "larray", elems |-> v.vals]
    [] OTHER -> LBail
LKeys(v) ==
  CASE v.type = "lset" -> [type |-> "larray", elems |-> v.elems]
    [] v.type = "lmap" -> [type |-> "larray", elems |-> v.keys]
    [] OTHER -> LBail
\* A Math function of one Number, which ToNumber gives back as it is.
LMath(m, a) == IF LNumber(a) THEN Num(MathOf(m, a.value)) ELSE LBail
\* Math.min or Math.max of a list of Numbers.
LExtreme(m, list) ==
  IF \E i \in DOMAIN list : ~LNumber(list[i]) THEN LBail
  ELSE LET numbers == [i \in DOMAIN list |-> list[i].value] IN
       Num(IF m = "min" THEN MathMin(numbers) ELSE MathMax(numbers))
\* Object.values of an ordinary object: its data properties' values in its keys' order.
LObjectValues(o) == IF o.type = "lobject" THEN LArray([i \in DOMAIN o.keys |-> o.vals[o.keys[i]]]) ELSE LBail
LObjectKeys(o) == IF o.type = "lobject" THEN LArray([i \in DOMAIN o.keys |-> Str(o.keys[i])]) ELSE LBail
LObjectEntries(o) ==
  IF o.type = "lobject" THEN LArray([i \in DOMAIN o.keys |-> LArray(<<Str(o.keys[i]), o.vals[o.keys[i]]>>)]) ELSE LBail
LSet(list) == [type |-> "lset", elems |-> list]
LHas(list, v) == KeyIndex(list, v) # 0
\* The elements of a list of primitives that Set.prototype.add keeps: each once, canonicalized, in
\* order.
RECURSIVE LDistinct(_, _)
LDistinct(list, kept) ==
  IF list = <<>> THEN kept
  ELSE LDistinct(Tail(list), IF LHas(kept, Head(list)) THEN kept ELSE Append(kept, CanonicalizeKeyedCollectionKey(Head(list))))
\* new Set(v): of an array's or a Set's primitives in the order their iterators give them, or of
\* none where v is undefined or null.
LNewSet(v) ==
  CASE v.type \in {"undefined", "null"} -> LSet(<<>>)
    [] v.type \in {"larray", "lset"} /\ LPrimitives(v) -> LSet(LDistinct(v.elems, <<>>))
    [] OTHER -> LBail
\* Set.prototype's methods that take another Set (§24.2.4), of primitives: each iterates the
\* smaller Set where the specification lets the sizes decide, which intersection's order shows.
LSetMethod(c, m, o) ==
  IF c.type # "lset" \/ o.type # "lset" \/ ~LPrimitives(c) \/ ~LPrimitives(o) THEN LBail ELSE
  LET a == c.elems
      b == o.elems
  IN CASE m = "union" -> LSet(a \o SelectSeq(b, LAMBDA e : ~LHas(a, e)))
       [] m = "intersection" ->
            LSet(IF Len(a) <= Len(b) THEN SelectSeq(a, LAMBDA e : LHas(b, e)) ELSE SelectSeq(b, LAMBDA e : LHas(a, e)))
       [] m = "difference" -> LSet(SelectSeq(a, LAMBDA e : ~LHas(b, e)))
       [] m = "symmetricDifference" -> LSet(SelectSeq(a, LAMBDA e : ~LHas(b, e)) \o SelectSeq(b, LAMBDA e : ~LHas(a, e)))
       [] m = "isSubsetOf" -> Bool(Len(a) <= Len(b) /\ \A i \in DOMAIN a : LHas(b, a[i]))
       [] m = "isSupersetOf" -> Bool(Len(a) >= Len(b) /\ \A i \in DOMAIN b : LHas(a, b[i]))
       [] m = "isDisjointFrom" -> Bool(~\E i \in DOMAIN a : LHas(b, a[i]))
       [] OTHER -> LBail
====
`);
