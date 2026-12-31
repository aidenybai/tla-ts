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
PlainOfNumber(x) == IF x.k = "int" THEN x.i ELSE PlainBail
PlainAnd(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumBitwiseAND(NumIntNum(a), NumIntNum(b)))
PlainOr(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumBitwiseOR(NumIntNum(a), NumIntNum(b)))
PlainXor(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumBitwiseXOR(NumIntNum(a), NumIntNum(b)))
PlainShiftLeft(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumLeftShift(NumIntNum(a), NumIntNum(b)))
PlainShiftRight(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumSignedRightShift(NumIntNum(a), NumIntNum(b)))
PlainShiftRightZero(a, b) ==
  IF a = PlainBail \/ b = PlainBail THEN PlainBail ELSE PlainOfNumber(NumUnsignedRightShift(NumIntNum(a), NumIntNum(b)))
\* An element of an array's lowered values, and one of a tuple of integers.
PlainElement(list, i) ==
  IF i < 0 \/ i >= Len(list) THEN PlainBail
  ELSE LET v == list[i + 1] IN IF v.type = "number" THEN PlainOfNumber(v.value) ELSE PlainBail
PlainEntry(list, i) == IF i < 0 \/ i >= Len(list) THEN PlainBail ELSE list[i + 1]
IsLComposite(v) == v.type \in {"lobject", "larray", "lset", "lmap"}
LIsPrimitive(v) == v.type \in {"undefined", "null", "boolean", "number", "string"}
\* A value that a call stores or passes, which mustn't be an object the state holds.
LOwn(v) == IF IsLComposite(v) THEN LBail ELSE v
\* structuredClone. Nothing else holds a copy, and a value here has no identity, so it is the value.
LClone(v) == v
\* A write of the host's console, which JS.tla stops at an object after a string with a format.
LWrite(args) ==
  IF \E i \in DOMAIN args : args[i].type = "bail" THEN LBail
  ELSE IF (\E i \in DOMAIN args : IsLComposite(args[i])) /\ args[1].type = "string" /\ 37 \in Range(args[1].value) THEN LBail
  ELSE Undefined
LTruthy(v) == IF IsLComposite(v) \/ v.type = "object" THEN TRUE ELSE ToBooleanValue(v)
LNot(v) == IF v.type = "bail" THEN v ELSE Bool(~LTruthy(v))
LIsNullish(v) == IF v.type = "bail" THEN v ELSE Bool(v.type \in {"undefined", "null"})
LValue(r) == IF r.type = "bail" THEN r ELSE r.v
LNumber(v) == v.type = "number"
LTypeOf(v) ==
  CASE v.type = "undefined" -> Str(N("undefined"))
    [] v.type = "boolean" -> Str(N("boolean"))
    [] v.type = "number" -> Str(N("number"))
    [] v.type = "string" -> Str(N("string"))
    [] v.type = "bigint" -> Str(N("bigint"))
    [] v.type \in {"null", "lobject", "larray", "lset", "lmap"} -> Str(N("object"))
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
\* ToPropertyKey of a string or of a number, which leaves any other value as it is.
LPropertyKey(k) == IF k.type = "number" THEN Str(NumToString(k.value)) ELSE k
LIsIndex(v, i, n) == i.type = "number" /\ i.value.k = "int" /\ i.value.i >= 0 /\ i.value.i < n
LIndex(v, i) ==
  CASE v.type = "larray" /\ LIsIndex(v, i, Len(v.elems)) -> v.elems[i.value.i + 1]
    [] v.type = "lobject" /\ i.type = "string" -> IF i.value \in DOMAIN v.vals THEN v.vals[i.value] ELSE LBail
    [] v.type = "lmap" /\ i.type = "lkey" -> LET k == KeyIndex(v.keys, i.key) IN IF k = 0 THEN LBail ELSE v.vals[k]
    [] v.type = "lobject" /\ i.type = "number" -> LGet(v, NumToString(i.value))
    [] OTHER -> LBail
\* [[Get]] of a property that v may not have, which reads undefined where nothing v inherits from
\* has it either, or of one of a string's code units.
LRead(v, i, inherited) ==
  CASE v.type = "lobject" /\ i.type \in {"string", "number"} ->
         LET k == LPropertyKey(i).value
         IN IF k \in DOMAIN v.vals THEN v.vals[k] ELSE IF k \in inherited THEN LBail ELSE Undefined
    [] v.type = "larray" /\ LIsIndex(v, i, Len(v.elems)) -> v.elems[i.value.i + 1]
    [] v.type = "larray" /\ i.type = "number" /\ i.value.k = "int" ->
         IF NumToString(i.value) \in inherited THEN LBail ELSE Undefined
    [] v.type = "string" /\ LIsIndex(v, i, Len(v.value)) -> Str(<<v.value[i.value.i + 1]>>)
    [] i.type = "string" -> LGet(v, i.value)
    [] OTHER -> LBail
\* The element at i of an array, a Set or a Map that an array pattern takes apart.
LElement(v, i) ==
  IF v.type \in {"larray", "lset"} THEN IF i <= Len(v.elems) THEN v.elems[i] ELSE Undefined
  ELSE IF v.type = "lmap" THEN IF i <= Len(v.keys) THEN [type |-> "larray", elems |-> <<v.keys[i], v.vals[i]>>] ELSE Undefined
  ELSE LBail
LAreText(a, b) == (a.type = "string" \/ b.type = "string") /\ LIsPrimitive(a) /\ LIsPrimitive(b)
LArith(op, a, b) ==
  IF LNumber(a) /\ LNumber(b) THEN IF IsCount(a) \/ IsCount(b) THEN LBail ELSE Num(NumberOperation(a.value, op, b.value))
  ELSE IF op = "+" /\ a.type = "string" /\ b.type = "string" THEN Str(a.value \o b.value)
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
  ELSE IF a.type = "object" /\ b.type = "object" THEN Bool(a.id = b.id)
  ELSE IF (LIsPrimitive(a) /\ b.type = "object") \/ (a.type = "object" /\ LIsPrimitive(b)) THEN False
  ELSE IF (LIsPrimitive(a) /\ IsLComposite(b)) \/ (IsLComposite(a) /\ LIsPrimitive(b)) THEN False
  ELSE LBail
LLoose(a, b) ==
  IF LIsPrimitive(a) /\ LIsPrimitive(b) /\ a.type = b.type THEN Bool(IsStrictlyEqual(a, b))
  ELSE IF a.type \in {"undefined", "null"} /\ b.type \in {"undefined", "null"} THEN True
  ELSE LBail
LNegate(v) == IF LNumber(v) THEN Num(NumUnaryMinus(v.value)) ELSE LBail
LPlus(v) == IF LNumber(v) THEN v ELSE LBail
LBitwiseNot(v) == IF LNumber(v) THEN Num(NumBitwiseNOT(v.value)) ELSE LBail
LIncrement(v, d) == IF LNumber(v) /\ ~IsCount(v) THEN Num(NumAdd(v.value, NumFromInt(d))) ELSE LBail
LEmptyObject == [type |-> "lobject", keys |-> <<>>, vals |-> <<>>]
\* The keys of an ordinary object with a new one: an index goes among the indices, which come first
\* in ascending order, and any other key goes last.
LAddKey(keys, k) ==
  IF ~IsArrayIndexUnits(k) THEN Append(keys, k)
  ELSE LET n == Cardinality({i \in DOMAIN keys : IsArrayIndexUnits(keys[i]) /\ DigitsBelow(keys[i], k)})
       IN SubSeq(keys, 1, n) \o <<k>> \o SubSeq(keys, n + 1, Len(keys))
\* CreateDataProperty on an ordinary object, which keeps a key where it was, or adds it.
LPut(o, k, v) ==
  IF o.type # "lobject" \/ v.type = "bail" THEN LBail
  ELSE IF k \in DOMAIN o.vals THEN [o EXCEPT !.vals[k] = v]
  ELSE [o EXCEPT !.keys = LAddKey(@, k), !.vals = @ @@ (k :> v)]
\* LPut of a computed key.
LPutKey(o, k, v) ==
  IF k.type \in {"string", "number"} /\ LPropertyKey(k).value # N("__proto__") THEN LPut(o, LPropertyKey(k).value, v) ELSE LBail
\* An object literal of names and their values.
RECURSIVE LObjectPut(_, _, _)
LObjectPut(o, keys, values) ==
  IF keys = <<>> THEN o
  ELSE LObjectPut(LPut(o, Head(keys), Head(values)), Tail(keys), Tail(values))
LObject(keys, values) ==
  IF Len(keys) # Len(values) \/ \E i \in DOMAIN values : values[i].type = "bail" THEN LBail
  ELSE LObjectPut([type |-> "lobject", keys |-> <<>>, vals |-> <<>>], keys, values)
RECURSIVE LCopyKeys(_, _, _)
LCopyKeys(o, a, keys) == IF keys = <<>> THEN o ELSE LCopyKeys(LPut(o, Head(keys), a.vals[Head(keys)]), a, Tail(keys))
\* CopyDataProperties from a primitive, which gives no keys but a string's, or from an object. LSpread
\* takes an object of primitives, but for the properties that the literal replaces after the spread.
LSpreadOwned(o, a) ==
  CASE o.type # "lobject" -> LBail
    [] a.type \in {"undefined", "null", "boolean", "number"} -> o
    [] a.type = "lobject" ->
         IF o.keys = <<>> THEN a
         ELSE LCopyKeys(o, a, a.keys)
    [] OTHER -> LBail
LSpread(o, a, replaced) ==
  IF a.type = "lobject" /\ \E i \in DOMAIN a.keys : a.keys[i] \notin replaced /\ IsLComposite(a.vals[a.keys[i]]) THEN LBail
  ELSE LSpreadOwned(o, a)
\* Object.assign of one source, whose Set of __proto__ changes the prototype instead.
LAssigned(o, a, isOwned) ==
  IF a.type = "lobject" /\ N("__proto__") \in DOMAIN a.vals THEN LBail
  ELSE IF isOwned THEN LSpreadOwned(o, a) ELSE LSpread(o, a, {})
LHasOwn(o, k) ==
  IF o.type = "lobject" /\ k.type \in {"string", "number"} THEN Bool(LPropertyKey(k).value \in DOMAIN o.vals) ELSE LBail
LIn(o, k, inherited) ==
  LET has == LHasOwn(o, k)
  IN IF has = False /\ LPropertyKey(k).value \in inherited THEN LBail ELSE has
LArray(list) == IF \E i \in DOMAIN list : list[i].type = "bail" THEN LBail ELSE [type |-> "larray", elems |-> list]
\* The entries that a Map's iterator gives, each a new array of a key and its value.
LPairs(v) == [i \in DOMAIN v.keys |-> LArray(<<v.keys[i], v.vals[i]>>)]
LEntriesOf(v) == IF v.type = "lmap" THEN v ELSE LBail
\* The elements that a spread of an array, a Set or a Map gives an array literal, in the order their
\* iterators give them, which must hold no object that the source holds, or <<LBail>>.
LSpreadElems(v) ==
  IF v.type = "lmap" THEN IF \A i \in DOMAIN v.vals : ~IsLComposite(v.vals[i]) THEN LPairs(v) ELSE <<LBail>>
  ELSE IF v.type \in {"larray", "lset"} /\ \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v.elems
  ELSE <<LBail>>
\* The elements of an array, a Set or a Map that the array that takes them replaces, so that each
\* object among them still has one holder, or that a for...of statement gives of a value that
\* nothing changes while it runs.
LSpreadElemsOwned(v) ==
  IF v.type \in {"larray", "lset"} THEN v.elems ELSE IF v.type = "lmap" THEN LPairs(v) ELSE <<LBail>>
\* The place of a Map's entry of the key k, which LIndex and LAssign take.
LEntryKey(k) == IF LIsPrimitive(k) THEN [type |-> "lkey", key |-> k] ELSE LBail
\* The values that forEach passes its callback, and each value with its key or index and its place,
\* of an array, a Set or a Map that nothing resizes while it runs.
LVisited(v) == IF v.type = "lmap" THEN v.vals ELSE LSpreadElemsOwned(v)
LEntries(v) ==
  LET values == LVisited(v)
      key(i) == IF v.type = "larray" THEN IntV(i - 1) ELSE IF v.type = "lset" THEN v.elems[i] ELSE v.keys[i]
      place(i) == IF v.type = "larray" THEN IntV(i - 1) ELSE IF v.type = "lset" THEN LBail ELSE LEntryKey(v.keys[i])
  IN IF v.type \notin {"larray", "lset", "lmap"} THEN <<LBail>>
     ELSE [i \in DOMAIN values |-> [type |-> "larray", elems |-> <<values[i], key(i), place(i)>>]]
\* The entries that Object.entries and Object.values visit, each value with its key and its place.
LObjectVisited(v) ==
  IF v.type # "lobject" THEN <<LBail>>
  ELSE [i \in DOMAIN v.keys |-> [type |-> "larray", elems |-> <<v.vals[v.keys[i]], Str(v.keys[i]), Str(v.keys[i])>>]]
LMapEntries(v) == IF v.type = "lmap" THEN LEntries(v) ELSE <<LBail>>
\* The entries of an array whose elements a filter's callback F passes.
LChosenEntries(list, F(_, _)) ==
  LET rs == [i \in DOMAIN list |-> IF list[i].type = "bail" THEN LBail ELSE F(list[i].elems[1], list[i].elems[2])] IN
  IF \E i \in DOMAIN rs : rs[i].type = "bail" THEN <<LBail>>
  ELSE LET kept == SelectSeq([i \in DOMAIN rs |-> i], LAMBDA i : LTruthy(rs[i]))
       IN [j \in DOMAIN kept |-> list[kept[j]]]
\* Array.prototype.concat, of an array and the lists that its arguments add: an array's elements, or
\* the argument itself. LCopied is an argument that the new array may hold beside what holds it now.
LCopied(v) == IF v.type = "larray" /\ \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v ELSE LOwn(v)
LFlat(v) ==
  IF v.type = "larray" /\ \A i \in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v
  ELSE IF v.type = "lobject" /\ \A k \in DOMAIN v.vals : ~IsLComposite(v.vals[k]) THEN v
  ELSE LOwn(v)
LArrayElems(v) == IF v.type = "larray" THEN v.elems ELSE <<LBail>>
LConcatPart(v) == IF v.type = "larray" THEN v.elems ELSE <<v>>
\* PutValue of a property: an ordinary object's own data property or a new one that no prototype
\* sets, or an array's element within it or just after it, or a length that keeps or cuts its elements.
LAssign(c, k, v) ==
  CASE v.type = "bail" -> LBail
    [] c.type = "lobject" /\ k.type \in {"string", "number"} ->
         LET key == LPropertyKey(k).value
         IN IF key \in DOMAIN c.vals \/ key # N("__proto__") THEN LPut(c, key, v) ELSE LBail
    [] c.type = "larray" /\ k.type = "string" /\ k.value = N("length") /\ LIsIndex(c, v, Len(c.elems) + 1) ->
         [c EXCEPT !.elems = SubSeq(@, 1, v.value.i)]
    [] c.type = "larray" /\ LIsIndex(c, k, Len(c.elems) + 1) ->
         IF k.value.i = Len(c.elems) THEN [c EXCEPT !.elems = Append(@, v)] ELSE [c EXCEPT !.elems[k.value.i + 1] = v]
    [] c.type = "lmap" /\ k.type = "lkey" ->
         LET i == KeyIndex(c.keys, k.key) IN IF i = 0 THEN LBail ELSE [c EXCEPT !.vals[i] = v]
    [] OTHER -> LBail
\* A delete of an ordinary object's own data property, or of one that it lacks, which writes nothing.
LDelete(c, k) ==
  IF c.type # "lobject" \/ k.type \notin {"string", "number"} THEN [c |-> LBail, v |-> LBail, w |-> FALSE]
  ELSE LET name == LPropertyKey(k).value IN
  IF name \notin DOMAIN c.vals THEN [c |-> c, v |-> True, w |-> FALSE]
  ELSE [c |-> [c EXCEPT !.keys = SelectSeq(@, LAMBDA key : key # name),
                        !.vals = [key \in DOMAIN @ \ {name} |-> @[key]]],
        v |-> True, w |-> TRUE]
\* Whether one of two paths of keys leads through the other's end, as two that reach one object do.
LSameKey(a, b) ==
  IF a.type = "lkey" /\ b.type = "lkey" THEN KeyIndex(<<a.key>>, b.key) # 0 ELSE LPropertyKey(a) = LPropertyKey(b)
LIsWithin(a, b) == \A i \in 1..(IF Len(a) < Len(b) THEN Len(a) ELSE Len(b)) : LSameKey(a[i], b[i])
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
\* The completion's value, or LBail where a built-in throws.
LCompleted(r) == IF IsAbrupt(r) THEN LBail ELSE Val(r)
\* The methods of a string or a number that JS.tla runs on primitives, which change no state.
LText(s, v, m, args) ==
  IF \E i \in DOMAIN args : ~LIsPrimitive(args[i]) THEN LBail
  ELSE IF m = "toString" /\ args = <<>> /\ v.type \in {"string", "number", "boolean"} THEN Str(PrimitiveToUnits(v))
  ELSE IF m \in {"toString", "toFixed"} THEN
    IF v.type = "number" THEN LCompleted(NumberBuiltin(s, Undefined, m, v, args, Undefined)) ELSE LBail
  ELSE IF v.type = "string" THEN LCompleted(StringMethod(s, v.value, m, args)) ELSE LBail
LNumberFunction(s, m, args) ==
  IF \E i \in DOMAIN args : ~LIsPrimitive(args[i]) THEN LBail
  ELSE LCompleted(NumberGlobalBuiltin(s, Undefined, m, Undefined, args, Undefined))
LNumberTest(s, m, args) ==
  IF \E i \in DOMAIN args : args[i].type = "bail" THEN LBail
  ELSE LCompleted(NumberBuiltin(s, Undefined, m, Undefined, args, Undefined))
\* The rest that a pattern takes of an object, but for the properties of keys, or of an array from i,
\* of primitives alone, so that no two objects hold one.
LRestProperties(v, keys) ==
  IF v.type # "lobject" \/ \E i \in DOMAIN keys : keys[i].type # "string" THEN LBail
  ELSE LET taken == {keys[i].value : i \in DOMAIN keys}
           kept == SelectSeq(v.keys, LAMBDA key : key \notin taken)
       IN IF \E i \in DOMAIN kept : IsLComposite(v.vals[kept[i]]) THEN LBail
          ELSE LCopyKeys([type |-> "lobject", keys |-> <<>>, vals |-> <<>>], v, kept)
LMovedElements(v, i) ==
  IF v.type \in {"larray", "lset"} THEN LArray(SubSeq(v.elems, i, Len(v.elems))) ELSE LBail
LRestElements(v, i) ==
  IF v.type \notin {"larray", "lset"} THEN LBail
  ELSE LET kept == SubSeq(v.elems, i, Len(v.elems)) IN
       IF \E k \in DOMAIN kept : IsLComposite(kept[k]) THEN LBail ELSE LArray(kept)
LJoined(v) == IF v.type \in {"undefined", "null"} THEN <<>> ELSE PrimitiveToUnits(v)
LReversed(elems) == [i \in DOMAIN elems |-> elems[Len(elems) + 1 - i]]
LIndexOf(elems, x) ==
  LET at == {i \in DOMAIN elems : IsStrictlyEqual(elems[i], x)} IN
  IF at = {} THEN IntV(-1) ELSE IntV((CHOOSE i \in at : \A j \in at : i <= j) - 1)
LJoin(elems, separator) ==
  Str(Concat([i \in DOMAIN elems |-> IF i = 1 THEN LJoined(elems[i]) ELSE separator \o LJoined(elems[i])]))
\* The built-in methods on a lowered receiver, as [c, v]: the receiver after the call and its result,
\* each LBail where the call bails.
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
    [] c.type = "larray" /\ m = "reverse" ->
         LET turned == [c EXCEPT !.elems = LReversed(@)] IN [c |-> turned, v |-> turned]
    [] c.type = "lset" /\ m = "clear" -> [c |-> [c EXCEPT !.elems = <<>>], v |-> Undefined]
    [] c.type = "lmap" /\ m = "clear" -> [c |-> [c EXCEPT !.keys = <<>>, !.vals = <<>>], v |-> Undefined]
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
         [c |-> c, v |-> LIndexOf(c.elems, a)]
    [] c.type = "larray" /\ m = "at" /\ Len(args) = 1 /\ a.type = "number" /\ a.value.k = "int" ->
         LET k == IF a.value.i < 0 THEN Len(c.elems) + a.value.i ELSE a.value.i IN
         [c |-> c, v |-> IF k < 0 \/ k >= Len(c.elems) THEN Undefined ELSE c.elems[k + 1]]
    [] c.type = "larray" /\ m = "join" /\ (a.type = "string" \/ args = <<>>) ->
         [c |-> c, v |-> IF LPrimitives(c) /\ \A i \in DOMAIN c.elems : c.elems[i].type # "object" THEN LJoin(c.elems, IF args = <<>> THEN <<44>> ELSE a.value) ELSE LBail]
    [] c.type = "string" /\ m \in {"includes", "indexOf"} /\ Len(args) = 1 /\ a.type = "string" ->
         LET at == StringIndexOf(c.value, a.value, 0) IN [c |-> c, v |-> IF m = "indexOf" THEN IntV(at) ELSE Bool(at # -1)]
    [] c.type = "string" /\ m = "at" /\ Len(args) = 1 /\ a.type = "number" /\ a.value.k = "int" ->
         LET k == IF a.value.i < 0 THEN Len(c.value) + a.value.i ELSE a.value.i IN
         [c |-> c, v |-> IF k < 0 \/ k >= Len(c.value) THEN Undefined ELSE Str(<<c.value[k + 1]>>)]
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
LPattern(source, flags) ==
  LET pattern == ParsePattern(source, 117 \in Range(flags), FALSE).pattern
  IN [flags |-> flags, groups |-> pattern.groups, foldedSingles |-> {},
      matcher |-> RxCompilePattern(pattern, [ic |-> 105 \in Range(flags), multiline |-> 109 \in Range(flags), dotAll |-> 115 \in Range(flags),
                                            u |-> 117 \in Range(flags), v |-> FALSE, groups |-> pattern.groups])]
LTest(pattern, v) ==
  IF v.type # "string" THEN LBail
  ELSE LET isUnicode == 117 \in Range(pattern.flags)
           input == RxMatchInput(pattern, v.value, isUnicode, 0)
       IN Bool(RxExecFrom(pattern, v.value, input, isUnicode, FALSE, 0) # None)
RECURSIVE LSplitUnits(_, _)
LSplitUnits(units, separator) ==
  LET at == StringIndexOf(units, separator, 0) IN
  IF at = -1 THEN <<Str(units)>>
  ELSE <<Str(SubSeq(units, 1, at))>> \o LSplitUnits(SubSeq(units, at + Len(separator) + 1, Len(units)), separator)
LSplit(v, separator) ==
  IF v.type # "string" \/ separator.type # "string" THEN LBail
  ELSE LArray(IF separator.value = <<>> THEN [i \in DOMAIN v.value |-> Str(<<v.value[i]>>)] ELSE LSplitUnits(v.value, separator.value))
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
LFlatMap(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail ELSE
  LET rs == LResults(c.elems, F) IN
  IF \E i \in DOMAIN rs : rs[i].type = "bail" THEN LBail ELSE LArray(ConcatMap(rs, LConcatPart))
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
LSortByLess(v) ==
  IF v.type # "number" THEN 2
  ELSE IF v.value.k = "nan" THEN 0
  ELSE IF NumLess(v.value, PosZero) THEN -1
  ELSE 0
LSortBySign(v) ==
  IF v.type # "number" \/ v.value.k = "nan" THEN 2
  ELSE IF NumLess(v.value, PosZero) THEN -1
  ELSE IF NumLess(PosZero, v.value) THEN 1
  ELSE 0
RECURSIVE LInsertPlace(_, _, _, _, _)
LInsertPlace(w, F(_, _), pivot, left, right) ==
  IF left >= right THEN left
  ELSE LET mid == left + (right - left) \div 2
           c == LSortByLess(F(pivot, w[mid + 1]))
       IN IF c = 2 THEN -1
          ELSE IF c < 0 THEN LInsertPlace(w, F, pivot, left, mid)
          ELSE LInsertPlace(w, F, pivot, mid + 1, right)
RECURSIVE LInsertSort(_, _, _, _)
LInsertSort(w, F(_, _), start, high) ==
  IF start >= high THEN [type |-> "ok", elems |-> w]
  ELSE LET pivot == w[start + 1]
           pos == LInsertPlace(w, F, pivot, 0, start)
       IN IF pos < 0 THEN LBail
          ELSE LInsertSort(
                 [j \in DOMAIN w |-> IF j - 1 = pos THEN pivot
                                     ELSE IF j - 1 > pos /\ j - 1 <= start THEN w[j - 1] ELSE w[j]],
                 F, start + 1, high)
LSortConsistent(w, F(_, _)) ==
  LET n == Len(w)
      s == [i \in 1..n |-> [j \in 1..n |-> LSortBySign(F(w[i], w[j]))]]
      b(i) == Cardinality({t \in 1..(i - 1) : s[t][t + 1] = -1})
  IN /\ \A i \in 1..n : s[i][i] = 0
     /\ \A i \in 1..n : \A j \in (i + 1)..n :
          IF b(i) = b(j) THEN s[i][j] = 0 /\ s[j][i] = 0 ELSE s[i][j] = -1 /\ s[j][i] = 1
\* Array.prototype.sort with a pure 2-arg comparator on an unaliased array.
LSortBy(c, F(_, _)) ==
  IF c.type # "larray" THEN LBail
  ELSE LET defined == SelectSeq(c.elems, LAMBDA v : v # Undefined)
           undefineds == [i \in 1..(Len(c.elems) - Len(defined)) |-> Undefined]
           n == Len(defined)
       IN IF n < 2 THEN LArray(defined \o undefineds)
          ELSE LET sorted == LInsertSort(defined, F, 1, n) IN
               IF sorted.type = "bail" THEN LBail
               ELSE IF n < 8 \/ LSortConsistent(sorted.elems, F) THEN LArray(sorted.elems \o undefineds)
               ELSE LBail
LOrdered(v) == [c |-> v, v |-> v]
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
\* The index of the element that Array.prototype.at gives, or -1 where it gives undefined.
LAtIndex(v, i) ==
  IF v.type # "larray" \/ i.type # "number" THEN LBail
  ELSE IF i.value.k # "int" THEN LBail
  ELSE LET k == IF i.value.i < 0 THEN Len(v.elems) + i.value.i ELSE i.value.i IN
       IF k < 0 \/ k >= Len(v.elems) THEN IntV(-1) ELSE IntV(k)
\* The element that find or at gives of an array, at the index that
\* findIndex or LAtIndex gives, or that get gives of a Map, at the entry of its key.
LFound(v, i) ==
  IF i = IntV(-1) \/ (v.type = "lmap" /\ i.type = "lkey" /\ KeyIndex(v.keys, i.key) = 0) THEN Undefined ELSE LIndex(v, i)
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
\* The entries that new Map and Object.fromEntries take of v: arrays of a primitive key and a value,
\* which is a primitive too unless the new collection is to hold it alone, or <<LBail>>.
LTakenEntries(v, isOwned) ==
  LET list == LSpreadElemsOwned(v) IN
  IF \A i \in DOMAIN list :
       /\ list[i].type = "larray"
       /\ Len(list[i].elems) = 2
       /\ ~IsLComposite(list[i].elems[1])
       /\ isOwned \/ ~IsLComposite(list[i].elems[2])
  THEN list ELSE <<LBail>>
RECURSIVE LMapPut(_, _)
LMapPut(c, list) ==
  IF list = <<>> THEN c
  ELSE IF Head(list).type = "bail" THEN LBail
  ELSE LMapPut(LMethod(c, "setOwned", Head(list).elems).c, Tail(list))
LNewMap(v, isOwned) ==
  LMapPut([type |-> "lmap", keys |-> <<>>, vals |-> <<>>],
          IF v.type \in {"undefined", "null"} THEN <<>> ELSE LTakenEntries(v, isOwned))
RECURSIVE LEntriesPut(_, _)
LEntriesPut(o, list) ==
  IF list = <<>> THEN o
  ELSE IF Head(list).type = "bail" THEN LBail
  ELSE LEntriesPut(LPutKey(o, Head(list).elems[1], Head(list).elems[2]), Tail(list))
LFromEntries(v, isOwned) == LEntriesPut(LEmptyObject, LTakenEntries(v, isOwned))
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
