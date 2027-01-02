\* The binary format of WebAssembly's modules (WebAssembly 3.0 §5), read and validated in one pass. A reader gives <<value, the place after it>>,
\* and the place 0 if the octets are malformed, from which every reader fails.
WasmFail == <<0, 0>>
WasmByte(bytes, at) == IF at >= 1 /\ at <= Len(bytes) THEN <<bytes[at], at + 1>> ELSE WasmFail
WasmLebSize(bytes, at, count, most) ==
  CASE at < 1 \/ at + count - 1 > Len(bytes) -> 0
    [] bytes[at + count - 1] < 128 -> count
    [] count = most -> 0
    [] OTHER -> WasmLebSize(bytes, at, count + 1, most)
WasmLebInt(bytes, at, size) ==
  LET Part(i) == IF i > size THEN 0 ELSE (bytes[at + i - 1] % 128) * (2 ^ (7 * (i - 1)))
      top == IF size < 5 THEN 0 ELSE bytes[at + 4] % 16
  IN Part(1) + Part(2) + Part(3) + Part(4) + ((IF top >= 8 THEN top - 16 ELSE top) * 268435456)
WasmLebNat(bytes, at, size) ==
  IF size = 0 THEN <<>> ELSE BNAdd(BNShiftLeft(WasmLebNat(bytes, at + 1, size - 1), 7), BNFromInt(bytes[at] % 128))
\* A u32 of 2^31 or more reads as a negative integer.
WasmU32(bytes, at) ==
  LET size == WasmLebSize(bytes, at, 1, 5) IN
  CASE size = 1 -> <<bytes[at], at + 1>>
    [] size = 0 -> WasmFail
    [] size = 5 /\ bytes[at + 4] > 15 -> WasmFail
    [] OTHER -> <<WasmLebInt(bytes, at, size), at + size>>
WasmS32(bytes, at) ==
  LET size == WasmLebSize(bytes, at, 1, 5)
      last == bytes[at + size - 1]
      number == WasmLebInt(bytes, at, size)
  IN CASE size = 0 -> WasmFail
       [] size = 5 -> IF last < 8 \/ last >= 120 THEN <<number, at + 5>> ELSE WasmFail
       [] OTHER -> <<IF last >= 64 THEN number - (2 ^ (7 * size)) ELSE number, at + size>>
\* An s33 that is an index.
WasmS33(bytes, at) ==
  LET size == WasmLebSize(bytes, at, 1, 5) IN
  IF size = 0 THEN WasmFail
  ELSE IF bytes[at + size - 1] >= (IF size = 5 THEN 16 ELSE 64) THEN WasmFail
  ELSE <<WasmLebInt(bytes, at, size), at + size>>
WasmU64(bytes, at) ==
  LET size == WasmLebSize(bytes, at, 1, 10) IN
  CASE size = 0 -> WasmFail
    [] size = 10 /\ bytes[at + 9] > 1 -> WasmFail
    [] OTHER -> <<WasmLebNat(bytes, at, size), at + size>>
WasmS64(bytes, at) ==
  LET size == WasmLebSize(bytes, at, 1, 10)
      last == bytes[at + size - 1]
      nat == WasmLebNat(bytes, at, size)
  IN CASE size = 0 -> WasmFail
       [] size = 10 -> IF last \in {0, 127} THEN <<BNLowBits(nat, 64), at + 10>> ELSE WasmFail
       [] OTHER -> <<IF last >= 64 THEN BNSub(BNAdd(nat, WasmTwo64), BNPow2(7 * size)) ELSE nat, at + size>>
\* The octets of a list, as <<first, the place after it>>, and a name.
WasmSpan(bytes, at) ==
  LET size == WasmU32(bytes, at) IN
  IF size[2] = 0 \/ size[1] < 0 THEN WasmFail ELSE IF size[1] > Len(bytes) - size[2] + 1 THEN WasmFail ELSE <<size[2], size[2] + size[1]>>
WasmName(bytes, at) ==
  LET span == WasmSpan(bytes, at)
      octets == SubSeq(bytes, span[1], span[2] - 1)
      units == WebUtf8Decode(octets)
  IN IF span[2] = 0 THEN <<<<>>, 0>> ELSE IF WebUtf8Encode(units) # octets THEN <<<<>>, 0>> ELSE <<units, span[2]>>

\* A module that is being read. Its lists have the imports first, ids has the ids of its types, and refs the functions that ref.func may name.
WasmModuleOf(bytes, types) ==
  [bytes |-> bytes, at |-> 9, fault |-> <<>>, types |-> types, ids |-> <<>>, funcs |-> <<>>, tables |-> <<>>, memories |-> <<>>, globals |-> <<>>, tags |-> <<>>,
   imports |-> <<>>, exports |-> <<>>, names |-> {}, start |-> 0, elements |-> <<>>, datas |-> <<>>, dataCount |-> 0 - 1, codes |-> <<>>, customs |-> <<>>, refs |-> {},
   tableStarts |-> <<>>, globalStarts |-> <<>>]
WasmBad(module, text) == [module EXCEPT !.at = 0, !.fault = IF @ = <<>> THEN text ELSE @]
WasmMalformed == N("malformed module")
WasmHeapType(module, at) ==
  LET first == WasmByte(module.bytes, at)
      index == WasmS33(module.bytes, at)
  IN CASE first[1] \in 105..116 -> first
       [] index[2] = 0 -> WasmFail
       [] index[1] < 0 \/ index[1] >= Len(module.ids) -> WasmFail
       [] OTHER -> <<128 + module.ids[index[1] + 1], index[2]>>
WasmValueType(module, at) ==
  LET first == WasmByte(module.bytes, at)
      heap == WasmHeapType(module, first[2])
  IN CASE first[2] = 0 -> WasmFail
       [] first[1] \in 123..127 -> first
       [] first[1] \in 105..116 -> <<WasmRef(first[1], TRUE), first[2]>>
       [] first[1] \in {99, 100} -> IF heap[2] = 0 THEN WasmFail ELSE <<WasmRef(heap[1], first[1] = 99), heap[2]>>
       [] OTHER -> WasmFail
WasmRefType(module, at) == LET type == WasmValueType(module, at) IN IF WasmIsRef(type[1]) THEN type ELSE WasmFail
\* Types, fields (values with a second octet) or indexes, as many as the octets say. None is <<Absent, 0>>.
WasmListFrom(kind, module, at, left, list) ==
  IF at = 0 THEN <<Absent, 0>>
  ELSE IF Len(list.chunk) >= 0 /\ left = 0 THEN <<ChunkValues(list), at>>
  ELSE LET packed == WasmByte(module.bytes, at)
           type == CASE kind = "index" -> WasmU32(module.bytes, at)
                     [] kind = "field" /\ packed[1] \in {119, 120} -> packed
                     [] OTHER -> WasmValueType(module, at)
           flag == WasmByte(module.bytes, type[2])
       IN IF kind = "field" THEN
            IF flag[2] = 0 \/ flag[1] > 1 THEN <<Absent, 0>>
            ELSE WasmListFrom(kind, module, flag[2], left - 1, ChunkAppend(list, <<type[1], flag[1] = 1>>))
          ELSE WasmListFrom(kind, module, type[2], left - 1, ChunkAppend(list, type[1]))
WasmList(kind, module, at) ==
  LET count == WasmU32(module.bytes, at) IN
  IF count[2] = 0 \/ count[1] < 0 \/ count[1] > Len(module.bytes) THEN <<Absent, 0>> ELSE WasmListFrom(kind, module, count[2], count[1], NoChunks)

\* Type definitions.
WasmBodyType(module, at, isFinal, super) ==
  LET form == WasmByte(module.bytes, at)
      one == WasmList("value", module, form[2])
      two == WasmList("value", module, one[2])
      fields == IF form[1] = 94 THEN WasmListFrom("field", module, form[2], 1, NoChunks) ELSE WasmList("field", module, form[2])
      Row(kind, params, results, list) == [kind |-> kind, params |-> params, results |-> results, fields |-> list, isFinal |-> isFinal, super |-> super]
  IN CASE form[1] = 96 -> IF two[2] = 0 THEN <<Absent, 0>> ELSE IF Len(one[1]) > 1000 \/ Len(two[1]) > 1000 THEN <<Absent, 0>> ELSE <<Row("func", one[1], two[1], <<>>), two[2]>>
       [] form[1] \in {94, 95} ->
            IF fields[2] = 0 THEN <<Absent, 0>> ELSE IF Len(fields[1]) > 10000 THEN <<Absent, 0>>
            ELSE <<Row(IF form[1] = 94 THEN "array" ELSE "struct", <<>>, <<>>, fields[1]), fields[2]>>
       [] OTHER -> <<Absent, 0>>
WasmSubType(module, at, self) ==
  LET form == WasmByte(module.bytes, at)
      supers == WasmList("index", module, form[2])
  IN IF form[1] \notin {79, 80} THEN WasmBodyType(module, at, TRUE, 0)
     ELSE IF supers[2] = 0 THEN <<Absent, 0>>
     ELSE IF supers[1] = <<>> THEN WasmBodyType(module, supers[2], form[1] = 79, 0)
     ELSE IF Len(supers[1]) > 1 \/ supers[1][1] < 0 \/ supers[1][1] >= self THEN <<Absent, 0>>
     ELSE WasmBodyType(module, supers[2], form[1] = 79, module.ids[supers[1][1] + 1])
WasmGroupFrom(module, at, self, left, rows) ==
  IF at = 0 \/ left = 0 THEN <<rows, at>>
  ELSE LET row == WasmSubType(module, at, self) IN WasmGroupFrom(module, row[2], self + 1, left - 1, IF row[2] = 0 THEN rows ELSE Append(rows, row[1]))
WasmReadType(module) ==
  LET form == WasmByte(module.bytes, module.at)
      isGroup == form[1] = 78
      size == IF isGroup THEN WasmU32(module.bytes, form[2]) ELSE <<1, module.at>>
      base == Len(module.types.rows)
      isSized == form[2] # 0 /\ size[2] # 0 /\ size[1] >= 0 /\ size[1] <= Len(module.bytes)
      inner == [module EXCEPT !.ids = @ \o [i \in 1..size[1] |-> base + i]]
      group == WasmGroupFrom(inner, size[2], Len(module.ids), size[1], <<>>)
      added == WasmAddGroup(module.types, group[1])
  IN IF ~isSized THEN WasmBad(module, WasmMalformed)
     ELSE IF group[2] = 0 THEN WasmBad(module, N("invalid type definition"))
     ELSE IF added.base < 0 THEN WasmBad(module, N("type doesn't match its supertype"))
     ELSE [module EXCEPT !.types = added.types, !.ids = @ \o [i \in 1..size[1] |-> added.base + i], !.at = group[2]]

\* The limits of the JavaScript interface (§Implementation-defined Limits) on how many items each section has, by id.
WasmMostItems == <<1000000, 1000000, 1000000, 100000, 100, 1000000, 1000000, 1, 10000000, 1000000, 100000, 1, 1000000>>
\* Limits, whose numbers are big naturals, and the types of imports.
WasmLimits(module, at, most32, most64) ==
  LET flag == WasmByte(module.bytes, at)
      least == WasmU64(module.bytes, flag[2])
      top == WasmU64(module.bytes, least[2])
      hasTop == flag[1] % 2 = 1
      is64 == flag[1] >= 4
      most == IF is64 THEN most64 ELSE most32
      next == IF hasTop THEN top[2] ELSE least[2]
  IN CASE flag[2] = 0 \/ flag[1] \notin {0, 1, 4, 5} \/ next = 0 -> <<Absent, 0>>
       [] BNCompare(least[1], most) > 0 -> <<Absent, 0>>
       [] hasTop -> IF BNCompare(top[1], most) > 0 \/ BNCompare(least[1], top[1]) > 0 THEN <<Absent, 0>> ELSE <<[is64 |-> is64, min |-> least[1], max |-> top[1], isShared |-> FALSE], next>>
       [] OTHER -> <<[is64 |-> is64, min |-> least[1], max |-> Empty, isShared |-> FALSE], next>>
WasmMostPages32 == BNPow2(16)
WasmMostPages64 == BNSub(BNPow2(37), <<1>>)
WasmMostEntries32 == BNSub(WasmTwo32, <<1>>)
WasmMostEntries64 == BNSub(WasmTwo64, <<1>>)
WasmMemoryType(module, at) == WasmLimits(module, at, WasmMostPages32, WasmMostPages64)
WasmTableType(module, at) ==
  LET element == WasmRefType(module, at)
      limits == WasmLimits(module, element[2], WasmMostEntries32, WasmMostEntries64)
  IN IF element[2] = 0 \/ limits[2] = 0 THEN <<Absent, 0>> ELSE IF BNCompare(limits[1].min, BNFromInt(10000000)) > 0 THEN <<Absent, 0>> ELSE <<limits[1] @@ [element |-> element[1]], limits[2]>>
WasmGlobalType(module, at) ==
  LET type == WasmValueType(module, at)
      flag == WasmByte(module.bytes, type[2])
  IN IF flag[2] = 0 \/ flag[1] > 1 THEN <<Absent, 0>> ELSE <<[value |-> type[1], isMutable |-> flag[1] = 1], flag[2]>>
WasmIndexIn(index, list) == index[2] # 0 /\ index[1] >= 0 /\ index[1] < Len(list)
WasmFuncType(module, at) ==
  LET index == WasmU32(module.bytes, at) IN
  IF ~WasmIndexIn(index, module.ids) THEN <<Absent, 0>>
  ELSE IF module.types.rows[module.ids[index[1] + 1]].kind # "func" THEN <<Absent, 0>>
  ELSE <<module.ids[index[1] + 1], index[2]>>
WasmTagType(module, at) ==
  LET attribute == WasmByte(module.bytes, at)
      type == WasmFuncType(module, attribute[2])
  IN IF attribute[2] = 0 \/ attribute[1] # 0 \/ type[2] = 0 THEN <<Absent, 0>>
     ELSE IF module.types.rows[type[1]].results # <<>> THEN <<Absent, 0>> ELSE type
WasmKinds == <<"function", "table", "memory", "global", "tag">>
WasmLists == [function |-> "funcs", table |-> "tables", memory |-> "memories", global |-> "globals", tag |-> "tags"]
WasmDefine(module, kind, type) == [module EXCEPT ![WasmLists[kind]] = Append(@, type)]
WasmReadImport(module) ==
  LET one == WasmName(module.bytes, module.at)
      two == WasmName(module.bytes, one[2])
      form == WasmByte(module.bytes, two[2])
      type == CASE form[1] = 0 -> WasmFuncType(module, form[2])
                [] form[1] = 1 -> WasmTableType(module, form[2])
                [] form[1] = 2 -> WasmMemoryType(module, form[2])
                [] form[1] = 3 -> WasmGlobalType(module, form[2])
                [] form[1] = 4 -> WasmTagType(module, form[2])
      kind == WasmKinds[form[1] + 1]
  IN IF form[2] = 0 \/ form[1] > 4 THEN WasmBad(module, WasmMalformed)
     ELSE IF type[2] = 0 THEN WasmBad(module, N("invalid import"))
     ELSE [WasmDefine(module, kind, type[1]) EXCEPT !.imports = Append(@, [module |-> one[1], name |-> two[1], kind |-> kind, type |-> type[1]]), !.at = type[2]]

\* The other sections.
WasmReadFunction(module) ==
  LET type == WasmFuncType(module, module.at) IN
  IF type[2] = 0 THEN WasmBad(module, N("invalid function type")) ELSE [module EXCEPT !.funcs = Append(@, type[1]), !.at = type[2]]
WasmReadTable(module) ==
  LET hasStart == WasmByte(module.bytes, module.at)[1] = 64
      flag == WasmByte(module.bytes, module.at + 1)
      type == WasmTableType(module, IF hasStart THEN flag[2] ELSE module.at)
      start == WasmConstant(module, type[2], type[1].element)
  IN CASE type[2] = 0 \/ (hasStart /\ flag[1] # 0) -> WasmBad(module, N("invalid table"))
       [] hasStart -> IF start.at = 0 THEN WasmBad(module, start.fault) ELSE [module EXCEPT !.tables = Append(@, type[1]), !.tableStarts = Append(@, start.code), !.refs = @ \cup start.refs, !.at = start.at]
       [] ~WasmIsNullable(type[1].element) -> WasmBad(module, N("a table of non-null references needs an initializer"))
       [] OTHER -> [module EXCEPT !.tables = Append(@, type[1]), !.tableStarts = Append(@, Empty), !.at = type[2]]
WasmReadMemory(module) ==
  LET type == WasmMemoryType(module, module.at) IN
  IF type[2] = 0 THEN WasmBad(module, N("invalid memory limits")) ELSE [module EXCEPT !.memories = Append(@, type[1]), !.at = type[2]]
WasmReadTag(module) ==
  LET type == WasmTagType(module, module.at) IN
  IF type[2] = 0 THEN WasmBad(module, N("invalid tag type")) ELSE [module EXCEPT !.tags = Append(@, type[1]), !.at = type[2]]
WasmReadGlobal(module) ==
  LET type == WasmGlobalType(module, module.at)
      start == WasmConstant(module, type[2], type[1].value)
  IN IF type[2] = 0 THEN WasmBad(module, N("invalid global type"))
     ELSE IF start.at = 0 THEN WasmBad(module, start.fault)
     ELSE [module EXCEPT !.globals = Append(@, type[1]), !.globalStarts = Append(@, start.code), !.refs = @ \cup start.refs, !.at = start.at]
WasmReadExport(module) ==
  LET name == WasmName(module.bytes, module.at)
      form == WasmByte(module.bytes, name[2])
      index == WasmU32(module.bytes, form[2])
      kind == WasmKinds[form[1] + 1]
      list == module[WasmLists[kind]]
  IN IF index[2] = 0 \/ form[1] > 4 THEN WasmBad(module, WasmMalformed)
     ELSE IF ~WasmIndexIn(index, list) THEN WasmBad(module, N("invalid export index"))
     ELSE IF name[1] \in module.names THEN WasmBad(module, N("duplicate export name"))
     ELSE [module EXCEPT !.exports = Append(@, [name |-> name[1], kind |-> kind, index |-> index[1] + 1, type |-> list[index[1] + 1]]), !.names = @ \cup {name[1]},
                         !.refs = IF kind = "function" THEN @ \cup {index[1] + 1} ELSE @, !.at = index[2]]
WasmReadStart(module) ==
  LET index == WasmU32(module.bytes, module.at)
      row == module.types.rows[module.funcs[index[1] + 1]]
  IN IF ~WasmIndexIn(index, module.funcs) THEN WasmBad(module, N("invalid start function index"))
     ELSE IF row.params # <<>> \/ row.results # <<>> THEN WasmBad(module, N("invalid start function type"))
     ELSE [module EXCEPT !.start = index[1] + 1, !.at = index[2]]
WasmConstantsFrom(module, at, type, left, codes, refs) ==
  IF at = 0 \/ left = 0 THEN [at |-> at, codes |-> codes, refs |-> refs]
  ELSE LET start == WasmConstant(module, at, type) IN WasmConstantsFrom(module, start.at, type, left - 1, Append(codes, start.code), refs \cup start.refs)
\* An element segment. Its items are function indexes or constant expressions.
WasmReadElement(module) ==
  LET form == WasmU32(module.bytes, module.at)
      isActive == form[1] % 2 = 0
      isNamed == (form[1] \div 2) % 2 = 1
      hasCodes == form[1] >= 4
      table == IF isActive /\ isNamed THEN WasmU32(module.bytes, form[2]) ELSE <<0, form[2]>>
      place == WasmConstant(module, table[2], IF module.tables[table[1] + 1].is64 THEN 126 ELSE 127)
      from == IF isActive THEN place.at ELSE table[2]
      hasType == ~isActive \/ isNamed
      kind == WasmByte(module.bytes, from)
      type == CASE ~hasType -> <<IF hasCodes THEN WasmFuncRef ELSE WasmRef(112, FALSE), from>>
                [] hasCodes -> WasmRefType(module, from)
                [] OTHER -> IF kind[1] = 0 THEN <<WasmRef(112, FALSE), kind[2]>> ELSE WasmFail
      count == WasmU32(module.bytes, type[2])
      codes == WasmConstantsFrom(module, count[2], type[1], count[1], <<>>, {})
      indexes == WasmList("index", module, type[2])
      list == IF hasCodes THEN codes.codes ELSE [i \in DOMAIN indexes[1] |-> indexes[1][i] + 1] \o <<>>
      row == [type |-> type[1], hasCodes |-> hasCodes, items |-> list, mode |-> IF isActive THEN "active" ELSE IF isNamed THEN "declared" ELSE "passive",
              table |-> table[1] + 1, place |-> IF isActive THEN place.code ELSE Empty]
      refs == (IF hasCodes THEN codes.refs ELSE Range(list)) \cup (IF isActive THEN place.refs ELSE {})
      Add(at) == [module EXCEPT !.elements = Append(@, row), !.refs = @ \cup refs, !.at = at]
  IN CASE form[2] = 0 \/ form[1] < 0 \/ form[1] > 7 -> WasmBad(module, WasmMalformed)
       [] isActive /\ ~WasmIndexIn(table, module.tables) -> WasmBad(module, N("invalid table index"))
       [] isActive /\ place.at = 0 -> WasmBad(module, place.fault)
       [] type[2] = 0 \/ count[2] = 0 \/ count[1] < 0 \/ count[1] > Len(module.bytes) -> WasmBad(module, WasmMalformed)
       [] isActive /\ ~WasmSub(module.types, type[1], module.tables[table[1] + 1].element) -> WasmBad(module, N("element segment doesn't match its table"))
       [] hasCodes -> IF codes.at = 0 THEN WasmBad(module, N("invalid element segment")) ELSE Add(codes.at)
       [] OTHER -> IF indexes[2] = 0 THEN WasmBad(module, WasmMalformed) ELSE IF \E x \in Range(indexes[1]) : x < 0 \/ x >= Len(module.funcs) THEN WasmBad(module, N("invalid function index")) ELSE Add(indexes[2])
WasmReadData(module) ==
  LET form == WasmU32(module.bytes, module.at)
      memory == IF form[1] = 2 THEN WasmU32(module.bytes, form[2]) ELSE <<0, form[2]>>
      place == WasmConstant(module, memory[2], IF module.memories[memory[1] + 1].is64 THEN 126 ELSE 127)
      isActive == form[1] # 1
      span == WasmSpan(module.bytes, IF isActive THEN place.at ELSE memory[2])
  IN CASE form[2] = 0 \/ form[1] < 0 \/ form[1] > 2 -> WasmBad(module, WasmMalformed)
       [] isActive /\ ~WasmIndexIn(memory, module.memories) -> WasmBad(module, N("invalid memory index"))
       [] isActive /\ place.at = 0 -> WasmBad(module, place.fault)
       [] span[2] = 0 -> WasmBad(module, WasmMalformed)
       [] OTHER -> [module EXCEPT !.datas = Append(@, [from |-> span[1], to |-> span[2] - 1, isActive |-> isActive, memory |-> memory[1] + 1, place |-> IF isActive THEN place.code ELSE Empty]),
                                  !.refs = IF isActive THEN @ \cup place.refs ELSE @, !.at = span[2]]
WasmReadCount(module) == LET count == WasmU32(module.bytes, module.at) IN IF count[2] = 0 \/ count[1] < 0 THEN WasmBad(module, WasmMalformed) ELSE [module EXCEPT !.dataCount = count[1], !.at = count[2]]
\* A function's locals, as runs of a type, then its body.
WasmLocalsFrom(module, at, left, runs, total) ==
  IF at = 0 \/ left = 0 THEN <<runs, at>>
  ELSE LET count == WasmU32(module.bytes, at)
           type == WasmValueType(module, count[2])
           isGood == type[2] # 0 /\ count[1] >= 0 /\ count[1] <= 50000 - total
       IN WasmLocalsFrom(module, IF isGood THEN type[2] ELSE 0, left - 1, IF isGood THEN Append(runs, Repeat(type[1], count[1])) ELSE runs, IF isGood THEN total + count[1] ELSE total)
WasmReadCode(module) ==
  LET span == WasmSpan(module.bytes, module.at)
      groups == WasmU32(module.bytes, span[1])
      index == Len(module.funcs) - module.ownCount + Len(module.codes) + 1
      id == module.funcs[index]
      row == module.types.rows[id]
      runs == WasmLocalsFrom(module, groups[2], groups[1], <<>>, Len(row.params))
      own == FoldLeftSeq(runs[1])
      body == WasmBody(module, runs[2], row.params \o own, Len(row.params), row.results, FALSE)
  IN CASE span[2] = 0 \/ groups[2] = 0 \/ groups[1] < 0 \/ span[2] - span[1] > 7654321 -> WasmBad(module, WasmMalformed)
       [] runs[2] = 0 -> WasmBad(module, N("invalid locals"))
       [] body.at = 0 -> WasmBad(module, body.fault)
       [] body.at # span[2] -> WasmBad(module, N("function body must end with its last \"end\""))
       [] OTHER -> [module EXCEPT !.codes = Append(@, [body.code EXCEPT !.id = id, !.index = index]), !.at = body.at]

\* The order of the sections, by id.
WasmSectionRanks == <<1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 11, 6>>
WasmReadItem(section, module) ==
  CASE section = 1 -> WasmReadType(module)
    [] section = 2 -> WasmReadImport(module)
    [] section = 3 -> WasmReadFunction(module)
    [] section = 4 -> WasmReadTable(module)
    [] section = 5 -> WasmReadMemory(module)
    [] section = 6 -> WasmReadGlobal(module)
    [] section = 7 -> WasmReadExport(module)
    [] section = 8 -> WasmReadStart(module)
    [] section = 9 -> WasmReadElement(module)
    [] section = 10 -> WasmReadCode(module)
    [] section = 11 -> WasmReadData(module)
    [] section = 12 -> WasmReadCount(module)
    [] section = 13 -> WasmReadTag(module)
WasmReadItems(section, module, left) == IF module.at = 0 \/ left = 0 THEN module ELSE WasmReadItems(section, WasmReadItem(section, module), left - 1)
WasmReadSection(section, module, span) ==
  LET count == IF section \in {8, 12} THEN <<1, span[1]>> ELSE WasmU32(module.bytes, span[1])
      imported == Len(SelectSeq(module.imports, LAMBDA import : import.kind = "function"))
      own == Len(module.funcs) - imported
      start == [module EXCEPT !.at = count[2]]
      done == WasmReadItems(section, IF section = 10 THEN start @@ [ownCount |-> own] ELSE start, count[1])
  IN CASE count[2] = 0 -> WasmBad(module, WasmMalformed)
       [] section \notin {8, 12} /\ count[1] < 0 -> WasmBad(module, WasmMalformed)
       [] count[1] > WasmMostItems[section] -> WasmBad(module, N("a section has too many items"))
       [] section = 10 /\ count[1] # own -> WasmBad(module, N("function and code section have inconsistent lengths"))
       [] section = 11 /\ module.dataCount >= 0 /\ count[1] # module.dataCount -> WasmBad(module, N("data segments count doesn't match the data count section"))
       [] done.at = 0 -> done
       [] done.at # span[2] -> WasmBad(module, N("section was not as long as its size"))
       [] OTHER -> IF section = 10 THEN [name \in DOMAIN module |-> done[name]] @@ <<>> ELSE done
WasmReadSections(module, rank) ==
  LET section == WasmByte(module.bytes, module.at)
      span == WasmSpan(module.bytes, section[2])
      name == WasmName(module.bytes, span[1])
  IN IF module.at = 0 \/ module.at > Len(module.bytes) THEN module
     ELSE IF section[1] > 13 \/ span[2] = 0 THEN WasmBad(module, WasmMalformed)
     ELSE IF section[1] = 0 THEN
       IF name[2] = 0 \/ name[2] > span[2] THEN WasmBad(module, WasmMalformed)
       ELSE WasmReadSections([module EXCEPT !.customs = Append(@, [name |-> name[1], from |-> name[2], to |-> span[2] - 1]), !.at = span[2]], rank)
     ELSE IF WasmSectionRanks[section[1]] <= rank THEN WasmBad(module, N("unexpected section"))
     ELSE WasmReadSections(WasmReadSection(section[1], module, span), WasmSectionRanks[section[1]])
\* module_decode and module_validate (§A.1.2): a module, whose place is 0 if it isn't valid.
WasmRead(bytes, types) ==
  LET module == WasmModuleOf(bytes, types)
      done == WasmReadSections(module, 0)
      imported == Len(SelectSeq(done.imports, LAMBDA import : import.kind = "function"))
  IN IF Len(bytes) < 8 THEN WasmBad(module, N("BufferSource argument is empty or too short"))
     ELSE IF SubSeq(bytes, 1, 4) # <<0, 97, 115, 109>> THEN WasmBad(module, N("expected magic word 00 61 73 6d"))
     ELSE IF SubSeq(bytes, 5, 8) # <<1, 0, 0, 0>> THEN WasmBad(module, N("expected version 01 00 00 00"))
     ELSE IF done.at = 0 THEN done
     ELSE IF Len(done.funcs) - imported # Len(done.codes) THEN WasmBad(done, N("function count is not the code count"))
     ELSE IF Len(done.memories) > 100 \/ Len(done.tables) > 100000 THEN WasmBad(done, N("a module has too many memories or tables"))
     ELSE IF done.dataCount > 0 /\ done.datas = <<>> THEN WasmBad(done, N("data segments count doesn't match the data count section"))
     ELSE done
