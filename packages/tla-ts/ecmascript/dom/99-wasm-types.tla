\* WebAssembly's types (WebAssembly 3.0 §2.3, §3.2 and §3.3). A value type is an integer: 127 is i32, 126 i64, 125 f32, 124 f64, 123 v128, 120 i8,
\* 119 i16 and 0 the bottom type. A reference type is 256 + 2 * h, plus 1 if it takes null, where the heap type h is the code of an abstract one
\* (105 exn, 106 array, 107 struct, 108 i31, 109 eq, 110 any, 111 extern, 112 func, 113 none, 114 noextern, 115 nofunc, 116 noexn, and 104 for the
\* bottom) or 128 + id for a defined type. An id is the place of a row in an agent's list of types, which has each type once, so that equal
\* types have equal ids. A row's chain has the ids of its supertypes and itself, and its fields are <<type, isMutable>>.
WasmNoTypes == [rows |-> <<>>, keys |-> <<>>]
WasmRef(heap, isNull) == 256 + 2 * heap + WasmBool(isNull)
WasmIsRef(type) == type >= 256
WasmHeap(type) == (type - 256) \div 2
WasmIsNullable(type) == type % 2 = 1
WasmTypeRef(id, isNull) == WasmRef(128 + id, isNull)
WasmAnyRef == WasmRef(110, TRUE)
WasmExternRef == WasmRef(111, TRUE)
WasmFuncRef == WasmRef(112, TRUE)
WasmExnRef == WasmRef(105, TRUE)
WasmSuperHeaps(kind) ==
  CASE kind = "func" -> {112}
    [] kind = "struct" -> {107, 109, 110}
    [] kind = "array" -> {106, 109, 110}
WasmHeapSub(types, one, two) ==
  CASE one = two \/ one = 104 -> TRUE
    [] one > 128 /\ two > 128 ->
         LET chain == types.rows[one - 128].chain
             depth == Len(types.rows[two - 128].chain)
         IN IF depth > Len(chain) THEN FALSE ELSE chain[depth] = two - 128
    [] one > 128 -> two \in WasmSuperHeaps(types.rows[one - 128].kind)
    [] one = 113 -> IF two > 128 THEN types.rows[two - 128].kind # "func" ELSE two \in 106..110
    [] one = 115 -> IF two > 128 THEN types.rows[two - 128].kind = "func" ELSE two = 112
    [] one = 109 -> two = 110
    [] one \in 106..108 -> two \in {109, 110}
    [] one = 114 -> two = 111
    [] one = 116 -> two = 105
    [] OTHER -> FALSE
WasmSub(types, one, two) ==
  one = two \/ one = 0
  \/ (one >= 256 /\ two >= 256 /\ (one % 2 <= two % 2) /\ WasmHeapSub(types, WasmHeap(one), WasmHeap(two)))
WasmSubAll(types, ones, twos) == Len(ones) = Len(twos) /\ \A i \in DOMAIN ones : WasmSub(types, ones[i], twos[i])
WasmFieldSub(types, one, two) == one[2] = two[2] /\ WasmSub(types, one[1], two[1]) /\ (~one[2] \/ WasmSub(types, two[1], one[1]))
WasmRowSub(types, one, two) ==
  /\ one.kind = two.kind
  /\ WasmSubAll(types, two.params, one.params)
  /\ WasmSubAll(types, one.results, two.results)
  /\ Len(one.fields) >= Len(two.fields)
  /\ \A i \in DOMAIN two.fields : WasmFieldSub(types, one.fields[i], two.fields[i])
WasmUnpacked(type) == IF type \in {119, 120} THEN 127 ELSE type
WasmHasDefault(type) == type < 256 \/ WasmIsNullable(type)
WasmNull == [k |-> "null"]
WasmZeros == Repeat(0, 16) \o <<>>
WasmDefault(type) ==
  CASE type \in {126, 124} -> <<>>
    [] type = 123 -> WasmZeros
    [] type < 256 -> 0
    [] OTHER -> WasmNull
WasmFuncRow(params, results) == [kind |-> "func", params |-> params, results |-> results, fields |-> <<>>, isFinal |-> TRUE, super |-> 0]

\* Adds the rows of a recursive group, which refer to each other by the ids that they get if the group is new. The key of a group names those
\* relative to it, as negative numbers. Gives the types and the id before the group's first, or 0 - 1 if a type doesn't match its supertype.
WasmRowKey(row, base) ==
  LET Place(type) == IF type >= 256 + 2 * (129 + base) THEN 256 + 2 * (128 + base) - type ELSE type
      Places(list) == <<Len(list)>> \o [i \in DOMAIN list |-> Place(list[i])]
  IN <<CASE row.kind = "func" -> 0 [] row.kind = "struct" -> 1 [] row.kind = "array" -> 2, WasmBool(row.isFinal), IF row.super > base THEN base - row.super ELSE row.super>>
     \o Places(row.params) \o Places(row.results) \o Places([i \in DOMAIN row.fields |-> row.fields[i][1]])
     \o [i \in DOMAIN row.fields |-> WasmBool(row.fields[i][2])]
WasmChained(rows, more) ==
  IF more = <<>> THEN rows
  ELSE LET row == Head(more)
           chain == (IF row.super = 0 THEN <<>> ELSE rows[row.super].chain) \o <<Len(rows) + 1>>
       IN WasmChained(Append(rows, [kind |-> row.kind, params |-> row.params, results |-> row.results, fields |-> row.fields, isFinal |-> row.isFinal, chain |-> chain]), Tail(more))
WasmAddGroup(types, group) ==
  LET base == Len(types.rows)
      key == ConcatMap(group, LAMBDA row : WasmRowKey(row, base))
      rows == WasmChained(types.rows, group)
      added == [rows |-> rows, keys |-> (key :> base) @@ types.keys]
      IsGood(row) ==
        IF row.super = 0 THEN TRUE
        ELSE ~rows[row.super].isFinal /\ Len(rows[row.super].chain) <= 63 /\ WasmRowSub(added, row @@ [chain |-> <<>>], rows[row.super])
  IN IF key \in DOMAIN types.keys THEN [types |-> types, base |-> types.keys[key]]
     ELSE IF \A i \in DOMAIN group : IsGood(group[i]) THEN [types |-> added, base |-> base]
     ELSE [types |-> types, base |-> 0 - 1]

\* Whether an import accepts a value of some kind (§3.3.12), where a type is an id or a record with the parts of the kind's type.
WasmLimitsSub(one, two) ==
  /\ one.is64 = two.is64
  /\ BNCompare(one.min, two.min) >= 0
  /\ (two.max = Empty \/ (IF one.max = Empty THEN FALSE ELSE BNCompare(one.max, two.max) <= 0))
WasmExternSub(types, kind, one, two) ==
  CASE kind = "function" -> WasmHeapSub(types, 128 + one, 128 + two)
    [] kind = "tag" -> one = two
    [] kind = "memory" -> WasmLimitsSub(one, two) /\ one.isShared = two.isShared
    [] kind = "table" -> WasmLimitsSub(one, two) /\ one.element = two.element
    [] kind = "global" -> WasmFieldSub(types, <<one.value, one.isMutable>>, <<two.value, two.isMutable>>)
