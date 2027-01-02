\* Validation of WebAssembly's instructions (WebAssembly 3.0 §3.4 and the algorithm of appendix A.3), which also gives the code to run. In that code
\* an instruction is a tuple with its number first (1000, 2000 or 3000 is added after the prefixes 0xFB, 0xFC and 0xFD), blocks are gone,
\* indexes start at 1, and a branch is <<label, how many values it keeps, the height of the stack below them>>. A label is a place in the code.
\* A check has the types of the stack's values, the open blocks (the last is the innermost), the locals without a value yet and the code so far.
WasmBlock(op, starts, ends, height, unset, isDead, label) ==
  [op |-> op, starts |-> starts, ends |-> ends, height |-> height, unset |-> unset, isUnreachable |-> FALSE, isDead |-> isDead, label |-> label, other |-> 0, from |-> 0, catches |-> <<>>]
WasmTop(v) == v.blocks[Len(v.blocks)]
WasmFault(v, text) == [v EXCEPT !.fault = IF @ = <<>> THEN text ELSE @]
WasmEmit(v, code) == LET top == WasmTop(v) IN IF top.isDead \/ top.isUnreachable THEN v ELSE [v EXCEPT !.code = ChunkAppend(@, code)]
WasmPush(v, type) == [v EXCEPT !.stack = Append(@, type)]
WasmPushAll(v, types) == [v EXCEPT !.stack = @ \o types]
\* Pops a value of a type, or of any type if that is 1.
WasmPop(module, v, type) ==
  LET top == WasmTop(v)
      size == Len(v.stack)
      isEmpty == size = top.height
      got == IF isEmpty THEN 0 ELSE v.stack[size]
  IN IF isEmpty /\ ~top.isUnreachable THEN WasmFault(v, N("not enough arguments on the stack"))
     ELSE IF type # 1 /\ ~WasmSub(module.types, got, type) THEN WasmFault(v, N("type error in an operand"))
     ELSE [v EXCEPT !.stack = IF isEmpty THEN @ ELSE SubSeq(@, 1, size - 1), !.got = got]
WasmPopAll(module, v, types) ==
  LET size == Len(types)
      from == Len(v.stack) - size
  IN IF size = 0 THEN v
     ELSE IF from >= WasmTop(v).height /\ SubSeq(v.stack, from + 1, Len(v.stack)) = types THEN [v EXCEPT !.stack = SubSeq(@, 1, from)]
     ELSE WasmPopAll(module, WasmPop(module, v, types[size]), SubSeq(types, 1, size - 1))
WasmPopRef(module, v) ==
  LET done == WasmPop(module, v, 1) IN
  IF done.fault # <<>> THEN done
  ELSE IF done.got = 0 THEN [done EXCEPT !.got = WasmRef(104, FALSE)]
  ELSE IF WasmIsRef(done.got) THEN done ELSE WasmFault(done, N("expected a reference"))
WasmApply(module, v, ins, outs, code) == WasmEmit(WasmPushAll(WasmPopAll(module, v, ins), outs), code)
WasmStopHere(v) ==
  LET last == Len(v.blocks) IN [v EXCEPT !.stack = SubSeq(@, 1, v.blocks[last].height), !.blocks[last].isUnreachable = TRUE]
WasmLabel(v) == [v EXCEPT !.labels = HeapAppend(@, 0)]
WasmMark(v, label) == [v EXCEPT !.labels = HeapSet(@, label, ChunkLen(v.code) + 1)]
\* Opens a block, whose parameters are on the stack.
WasmOpen(module, v, op, type) ==
  LET popped == WasmLabel(WasmPopAll(module, v, type[1]))
      top == WasmTop(v)
      block == WasmBlock(op, type[1], type[2], Len(popped.stack), popped.unset, top.isDead \/ top.isUnreachable, popped.labels.size)
  IN IF popped.fault # <<>> THEN popped ELSE [popped EXCEPT !.blocks = Append(@, block), !.stack = @ \o type[1]]
WasmClose(module, v) ==
  LET top == WasmTop(v)
      popped == WasmPopAll(module, v, top.ends)
  IN CASE popped.fault # <<>> -> popped
       [] Len(popped.stack) # top.height -> WasmFault(popped, N("values are left on the stack at the end of a block"))
       [] OTHER -> [popped EXCEPT !.blocks = SubSeq(@, 1, Len(@) - 1), !.unset = top.unset]
WasmLabelTypes(block) == IF block.op = 3 THEN block.starts ELSE block.ends
WasmHasLabel(v, depth) == depth >= 0 /\ depth < Len(v.blocks)
WasmLabelAt(v, depth) == WasmLabelTypes(v.blocks[Len(v.blocks) - depth])
WasmTarget(v, depth) == LET block == v.blocks[Len(v.blocks) - depth] IN <<block.label, Len(WasmLabelTypes(block)), block.height>>
\* <<the parameters' and results' types, the place after them>>.
WasmBlockType(module, at) ==
  LET first == WasmByte(module.bytes, at)
      index == WasmS33(module.bytes, at)
      value == WasmValueType(module, at)
      row == module.types.rows[module.ids[index[1] + 1]]
  IN CASE first[2] = 0 -> WasmFail
       [] first[1] = 64 -> <<<<<<>>, <<>>>>, first[2]>>
       [] first[1] > 64 /\ first[1] < 128 -> IF value[2] = 0 THEN WasmFail ELSE <<<<<<>>, <<value[1]>>>>, value[2]>>
       [] ~WasmIndexIn(index, module.ids) -> WasmFail
       [] row.kind # "func" -> WasmFail
       [] OTHER -> <<<<row.params, row.results>>, index[2]>>
\* The memory, the offset and the width in octets of an access. An offset of 2^31 or more, which no memory of this host has, is 0 - 1.
WasmAccess(module, at, width) ==
  LET align == WasmU32(module.bytes, at)
      isNamed == align[1] >= 64
      memory == IF isNamed THEN WasmU32(module.bytes, align[2]) ELSE <<0, align[2]>>
      offset == WasmU64(module.bytes, memory[2])
      is64 == module.memories[memory[1] + 1].is64
      power == IF isNamed THEN align[1] - 64 ELSE align[1]
  IN IF offset[2] = 0 \/ align[1] < 0 \/ align[1] > 127 \/ ~WasmIndexIn(memory, module.memories) THEN [at |-> 0]
     ELSE IF power > 4 \/ (~is64 /\ BNBitLength(offset[1]) > 32) THEN [at |-> 0]
     ELSE IF 2 ^ power > width THEN [at |-> 0]
     ELSE [at |-> offset[2], memory |-> memory[1] + 1, offset |-> IF BNFits(offset[1]) THEN BNToInt(offset[1]) ELSE 0 - 1, address |-> IF is64 THEN 126 ELSE 127]
WasmAddress(limits) == IF limits.is64 THEN 126 ELSE 127
WasmLeastAddress(one, two) == IF one.is64 /\ two.is64 THEN 126 ELSE 127

\* The numbers of the instructions that a constant expression may have.
WasmConstants == {11, 35, 65, 66, 67, 68, 106, 107, 108, 124, 125, 126, 208, 210, 1000, 1001, 1006, 1007, 1008, 1026, 1027, 1028, 3012}
WasmLoadWidths == <<4, 8, 4, 8, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4, 4, 8, 4, 8, 1, 2, 1, 2, 4>>
WasmLoadTypes == <<127, 126, 125, 124, 127, 127, 127, 127, 126, 126, 126, 126, 126, 126, 127, 126, 125, 124, 127, 127, 126, 126, 126>>

WasmCheckBlock(module, v, op, at) ==
  LET type == WasmBlockType(module, at)
      tested == IF op = 4 THEN WasmPop(module, v, 127) ELSE v
      opened == WasmOpen(module, tested, op, type[1])
      label == Len(opened.blocks)
      chosen == WasmLabel(opened)
      other == chosen.labels.size
  IN IF type[2] = 0 THEN WasmFault(v, N("invalid block type"))
     ELSE IF opened.fault # <<>> THEN opened
     ELSE CASE op = 2 -> [opened EXCEPT !.at = type[2]]
            [] op = 3 -> [WasmMark(opened, WasmTop(opened).label) EXCEPT !.at = type[2]]
            [] op = 4 -> [WasmEmit([chosen EXCEPT !.blocks[label].other = other], <<4, other>>) EXCEPT !.at = type[2]]
WasmCheckElse(module, v) ==
  LET top == WasmTop(v)
      closed == WasmClose(module, WasmEmit(v, <<5, top.label>>))
      block == [top EXCEPT !.op = 5, !.isUnreachable = FALSE]
  IN IF top.op # 4 THEN WasmFault(v, N("else doesn't match an if"))
     ELSE IF closed.fault # <<>> THEN closed
     ELSE WasmMark([closed EXCEPT !.blocks = Append(@, block), !.stack = @ \o top.starts], top.other)
WasmCheckEnd(module, v) ==
  LET top == WasmTop(v)
      closed == WasmClose(module, v)
      isLast == Len(v.blocks) = 1
      other == IF top.op = 4 THEN WasmMark(closed, top.other) ELSE closed
      marked == IF top.op = 3 THEN other ELSE WasmMark(other, top.label)
      caught == IF top.op = 31 THEN [marked EXCEPT !.handlers = Append(@, <<top.from, ChunkLen(marked.code), top.catches>>)] ELSE marked
  IN CASE closed.fault # <<>> -> closed
       [] top.op = 4 /\ ~WasmSubAll(module.types, top.starts, top.ends) -> WasmFault(v, N("an if without else must have results that match its parameters"))
       [] isLast -> [marked EXCEPT !.code = ChunkAppend(@, <<15>>)]
       [] OTHER -> [caught EXCEPT !.stack = @ \o top.ends]
\* The catch clauses of a try_table, whose labels are those outside it: <<kind, tag, target>>.
WasmCatches(module, v, at, left, list) ==
  LET form == WasmByte(module.bytes, at)
      tag == IF form[1] < 2 THEN WasmU32(module.bytes, form[2]) ELSE <<0, form[2]>>
      label == WasmU32(module.bytes, tag[2])
      given == (IF form[1] < 2 THEN module.types.rows[module.tags[tag[1] + 1]].params ELSE <<>>) \o (IF form[1] % 2 = 1 THEN <<WasmRef(105, FALSE)>> ELSE <<>>)
      isGood == IF label[2] = 0 \/ form[1] > 3 \/ ~WasmHasLabel(v, label[1]) \/ (form[1] < 2 /\ ~WasmIndexIn(tag, module.tags)) THEN FALSE
                ELSE WasmSubAll(module.types, given, WasmLabelAt(v, label[1]))
  IN IF left = 0 \/ at = 0 THEN <<list, at>>
     ELSE IF ~isGood THEN WasmFail
     ELSE WasmCatches(module, v, label[2], left - 1, Append(list, <<form[1], tag[1] + 1, WasmTarget(v, label[1])>>))
WasmCheckTry(module, v, at) ==
  LET type == WasmBlockType(module, at)
      count == WasmU32(module.bytes, type[2])
      catches == WasmCatches(module, v, count[2], count[1], <<>>)
      opened == WasmOpen(module, v, 31, type[1])
      last == Len(opened.blocks)
  IN IF type[2] = 0 \/ count[2] = 0 \/ count[1] < 0 \/ count[1] > Len(module.bytes) THEN WasmFault(v, N("invalid try_table"))
     ELSE IF catches[2] = 0 THEN WasmFault(v, N("invalid catch clause"))
     ELSE IF opened.fault # <<>> THEN opened
     ELSE [opened EXCEPT !.at = catches[2], !.blocks[last].from = ChunkLen(opened.code) + 1, !.blocks[last].catches = IF opened.blocks[last].isDead THEN <<>> ELSE catches[1]]

WasmCheckBranch(module, v, op, at) ==
  LET label == WasmU32(module.bytes, at)
      types == WasmLabelAt(v, label[1])
      target == WasmTarget(v, label[1])
      tested == WasmPop(module, v, 127)
      ref == WasmPopRef(module, v)
      heap == WasmHeap(ref.got)
      last == Len(types)
      Kept(state, list) == WasmPushAll(WasmPopAll(module, state, list), list)
  IN IF label[2] = 0 \/ ~WasmHasLabel(v, label[1]) THEN WasmFault(v, N("invalid branch depth"))
     ELSE [CASE op = 12 -> WasmStopHere(WasmEmit(WasmPopAll(module, v, types), <<12, target>>))
             [] op = 13 -> WasmEmit(Kept(tested, types), <<13, target>>)
             [] op = 213 -> IF ref.fault # <<>> THEN ref ELSE WasmEmit(WasmPush(Kept(ref, types), WasmRef(heap, FALSE)), <<213, target>>)
             [] op = 214 ->
                  IF ref.fault # <<>> THEN ref
                  ELSE IF last = 0 THEN WasmFault(v, N("br_on_non_null needs a reference"))
                  ELSE IF ~WasmIsRef(types[last]) THEN WasmFault(v, N("br_on_non_null needs a reference"))
                  ELSE LET kept == Kept(WasmPush(ref, WasmRef(heap, FALSE)), types) IN WasmEmit([kept EXCEPT !.stack = SubSeq(@, 1, Len(@) - 1)], <<214, target>>)
           EXCEPT !.at = label[2]]
WasmCheckTable(module, v, at) ==
  LET list == WasmList("index", module, at)
      default == WasmU32(module.bytes, list[2])
      labels == Append(list[1], default[1])
      distinct == Range(labels)
      popped == WasmPop(module, v, 127)
      size == Len(WasmLabelAt(v, default[1]))
      Fits(label) == Len(WasmLabelAt(v, label)) = size /\ WasmPopAll(module, popped, WasmLabelAt(v, label)).fault = <<>>
      done == WasmPopAll(module, popped, WasmLabelAt(v, default[1]))
      targets == [i \in DOMAIN labels |-> WasmTarget(v, labels[i])] \o <<>>
  IN CASE default[2] = 0 -> WasmFault(v, WasmMalformed)
       [] \E label \in distinct : ~WasmHasLabel(v, label) -> WasmFault(v, N("invalid branch depth"))
       [] popped.fault # <<>> -> popped
       [] \E label \in distinct : ~Fits(label) -> WasmFault(v, N("type error in a branch table"))
       [] OTHER -> [WasmStopHere(WasmEmit(done, <<14, targets>>)) EXCEPT !.at = default[2]]
\* call, call_indirect, their tail calls (18 and 19), call_ref and its tail call. An indirect call has its type first, then its table.
WasmCheckCall(module, v, op, results, at) ==
  LET index == WasmU32(module.bytes, at)
      table == WasmU32(module.bytes, index[2])
      form == IF op >= 20 THEN 2 ELSE op % 2
      isTail == op \in {18, 19, 21}
      id == IF form = 0 THEN module.funcs[index[1] + 1] ELSE module.ids[index[1] + 1]
      row == module.types.rows[id]
      taken == CASE form = 0 -> v
                 [] form = 1 -> WasmPop(module, v, WasmAddress(module.tables[table[1] + 1]))
                 [] form = 2 -> WasmPop(module, v, WasmTypeRef(id, TRUE))
      popped == WasmPopAll(module, taken, row.params)
      code == CASE form = 0 -> <<op, index[1] + 1>> [] form = 1 -> <<op, id, table[1] + 1, module.tables[table[1] + 1].is64>> [] form = 2 -> <<op>>
      done == IF isTail THEN WasmStopHere(WasmEmit(popped, code)) ELSE WasmEmit(WasmPushAll(popped, row.results), code)
  IN CASE ~WasmIndexIn(index, IF form = 0 THEN module.funcs ELSE module.ids) -> WasmFault(v, N("invalid function or type index"))
       [] form = 1 /\ ~WasmIndexIn(table, module.tables) -> WasmFault(v, N("invalid table index"))
       [] form = 1 /\ ~WasmSub(module.types, module.tables[table[1] + 1].element, WasmFuncRef) -> WasmFault(v, N("call_indirect needs a table of functions"))
       [] row.kind # "func" -> WasmFault(v, N("a call needs a function type"))
       [] isTail /\ ~WasmSubAll(module.types, row.results, results) -> WasmFault(v, N("a tail call's results don't match the function's"))
       [] OTHER -> [done EXCEPT !.at = IF form = 1 THEN table[2] ELSE index[2]]
WasmCheckVariable(module, body, v, op, at) ==
  LET index == WasmU32(module.bytes, at)
      place == index[1] + 1
      isGlobal == op >= 35
      type == IF isGlobal THEN module.globals[place].value ELSE body.locals[place]
      code == <<op, place>>
      popped == WasmPop(module, v, type)
      set == [popped EXCEPT !.unset = @ \ {place}]
  IN IF ~WasmIndexIn(index, IF isGlobal THEN module.globals ELSE body.locals) THEN WasmFault(v, N("invalid local or global index"))
     ELSE [CASE op = 32 -> IF place \in v.unset THEN WasmFault(v, N("a local is read before it has a value")) ELSE WasmEmit(WasmPush(v, type), code)
             [] op = 33 -> WasmEmit(set, code)
             [] op = 34 -> WasmEmit(WasmPush(set, type), code)
             [] op = 35 -> IF body.isConstant /\ module.globals[place].isMutable THEN WasmFault(v, N("mutable globals cannot be used in constant expressions")) ELSE WasmEmit(WasmPush(v, type), code)
             [] op = 36 -> IF ~module.globals[place].isMutable THEN WasmFault(v, N("an immutable global can't be set")) ELSE WasmEmit(popped, code)
           EXCEPT !.at = index[2]]
WasmCheckAccess(module, v, op, at) ==
  LET n == op - 39
      access == WasmAccess(module, at, WasmLoadWidths[n])
      type == WasmLoadTypes[n]
      code == <<op, access.memory, access.offset>>
  IN IF access.at = 0 THEN WasmFault(v, N("invalid memory access"))
     ELSE [IF op < 54 THEN WasmApply(module, v, <<access.address>>, <<type>>, code) ELSE WasmApply(module, v, <<access.address, type>>, <<>>, code) EXCEPT !.at = access.at]
WasmCheckMemory(module, v, op, at) ==
  LET index == WasmU32(module.bytes, at)
      address == WasmAddress(module.memories[index[1] + 1])
      code == <<op, index[1] + 1>>
  IN IF ~WasmIndexIn(index, module.memories) THEN WasmFault(v, N("invalid memory index"))
     ELSE [IF op = 63 THEN WasmApply(module, v, <<>>, <<address>>, code) ELSE WasmApply(module, v, <<address>>, <<address>>, code) EXCEPT !.at = index[2]]
WasmCheckConstant(module, v, op, at) ==
  LET bytes == module.bytes
      number == CASE op = 65 -> WasmS32(bytes, at)
                  [] op = 66 -> WasmS64(bytes, at)
                  [] op = 67 -> IF at + 3 > Len(bytes) THEN WasmFail ELSE <<WasmWord(bytes[at + 2] + 256 * bytes[at + 3], bytes[at] + 256 * bytes[at + 1]), at + 4>>
                  [] op = 68 -> IF at + 7 > Len(bytes) THEN WasmFail ELSE <<BytesBigNat(SubSeq(bytes, at, at + 7)), at + 8>>
  IN IF number[2] = 0 THEN WasmFault(v, WasmMalformed) ELSE [WasmEmit(WasmPush(v, 192 - op), <<65, number[1]>>) EXCEPT !.at = number[2]]
WasmCheckSelect(module, v) ==
  LET tested == WasmPop(module, v, 127)
      one == WasmPop(module, tested, 1)
      two == WasmPop(module, one, 1)
      type == IF one.got = 0 THEN two.got ELSE one.got
  IN CASE two.fault # <<>> -> two
       [] WasmIsRef(one.got) \/ WasmIsRef(two.got) -> WasmFault(v, N("select without a type needs numbers"))
       [] one.got # two.got /\ one.got # 0 /\ two.got # 0 -> WasmFault(v, N("type error in select"))
       [] OTHER -> WasmEmit(WasmPush(two, type), <<27>>)
WasmCheckReference(module, v, op, at) ==
  LET heap == WasmHeapType(module, at)
      index == WasmU32(module.bytes, at)
      ref == WasmPopRef(module, v)
      eq == WasmRef(109, TRUE)
  IN CASE op = 208 -> IF heap[2] = 0 THEN WasmFault(v, N("invalid heap type")) ELSE [WasmEmit(WasmPush(v, WasmRef(heap[1], TRUE)), <<65, WasmNull>>) EXCEPT !.at = heap[2]]
       [] op = 209 -> IF ref.fault # <<>> THEN ref ELSE WasmEmit(WasmPush(ref, 127), <<209>>)
       [] op = 210 ->
            IF ~WasmIndexIn(index, module.funcs) THEN WasmFault(v, N("invalid function index"))
            ELSE IF ~v.isConstant /\ index[1] + 1 \notin module.refs THEN WasmFault(v, N("undeclared reference to a function"))
            ELSE [WasmEmit(WasmPush(v, WasmTypeRef(module.funcs[index[1] + 1], FALSE)), <<210, index[1] + 1>>) EXCEPT !.at = index[2], !.refs = IF v.isConstant THEN @ \cup {index[1] + 1} ELSE @]
       [] op = 211 -> WasmApply(module, v, <<eq, eq>>, <<127>>, <<211>>)
       [] op = 212 -> IF ref.fault # <<>> THEN ref ELSE WasmEmit(WasmPush(ref, WasmRef(WasmHeap(ref.got), FALSE)), <<212>>)
\* The instructions with the prefix 0xFC.
WasmCheckBulk(module, v, n, at) ==
  LET one == WasmU32(module.bytes, at)
      two == WasmU32(module.bytes, one[2])
      code == <<2000 + n, one[1] + 1, two[1] + 1>>
      isPair == n \in {8, 10, 12, 14}
      memory == module.memories[(IF n = 8 THEN two[1] ELSE one[1]) + 1]
      table == module.tables[(IF n = 12 THEN two[1] ELSE one[1]) + 1]
      wide == WasmAddress(IF n < 12 THEN memory ELSE table)
      memoryTwo == module.memories[two[1] + 1]
      tableTwo == module.tables[two[1] + 1]
      HasData(index) == index[2] # 0 /\ index[1] >= 0 /\ index[1] < module.dataCount
      isGood ==
        CASE n = 8 -> HasData(one) /\ WasmIndexIn(two, module.memories)
          [] n = 9 -> HasData(one)
          [] n = 10 -> WasmIndexIn(one, module.memories) /\ WasmIndexIn(two, module.memories)
          [] n = 11 -> WasmIndexIn(one, module.memories)
          [] n = 12 -> IF WasmIndexIn(one, module.elements) /\ WasmIndexIn(two, module.tables) THEN WasmSub(module.types, module.elements[one[1] + 1].type, table.element) ELSE FALSE
          [] n = 13 -> WasmIndexIn(one, module.elements)
          [] n = 14 -> IF WasmIndexIn(one, module.tables) /\ WasmIndexIn(two, module.tables) THEN WasmSub(module.types, tableTwo.element, table.element) ELSE FALSE
          [] OTHER -> WasmIndexIn(one, module.tables)
      ins == CASE n \in {8, 12} -> <<wide, 127, 127>>
               [] n \in {9, 13, 16} -> <<>>
               [] n = 10 -> <<wide, WasmAddress(memoryTwo), WasmLeastAddress(memory, memoryTwo)>>
               [] n = 14 -> <<wide, WasmAddress(tableTwo), WasmLeastAddress(table, tableTwo)>>
               [] n = 11 -> <<wide, 127, wide>>
               [] n = 15 -> <<table.element, wide>>
               [] n = 17 -> <<wide, table.element, wide>>
  IN IF n < 8 THEN WasmApply(module, v, <<IF n % 4 < 2 THEN 125 ELSE 124>>, <<IF n < 4 THEN 127 ELSE 126>>, <<2000 + n>>)
     ELSE IF n > 17 THEN WasmFault(v, N("invalid opcode"))
     ELSE IF ~isGood THEN WasmFault(v, N("invalid index or type of a bulk instruction"))
     ELSE [WasmApply(module, v, ins, IF n \in {15, 16} THEN <<wide>> ELSE <<>>, IF isPair THEN code ELSE SubSeq(code, 1, 2)) EXCEPT !.at = IF isPair THEN two[2] ELSE one[2]]
WasmCheckTableItem(module, v, op, at) ==
  LET index == WasmU32(module.bytes, at)
      table == module.tables[index[1] + 1]
      code == <<op, index[1] + 1>>
  IN IF ~WasmIndexIn(index, module.tables) THEN WasmFault(v, N("invalid table index"))
     ELSE [IF op = 37 THEN WasmApply(module, v, <<WasmAddress(table)>>, <<table.element>>, code) ELSE WasmApply(module, v, <<WasmAddress(table), table.element>>, <<>>, code) EXCEPT !.at = index[2]]
\* The instructions with the prefix 0xFB, on structures, arrays, casts and i31.
WasmCheckObject(module, v, n, at) ==
  LET one == WasmU32(module.bytes, at)
      two == WasmU32(module.bytes, one[2])
      id == module.ids[one[1] + 1]
      row == module.types.rows[id]
      kind == IF n < 6 THEN "struct" ELSE "array"
      other == module.ids[two[1] + 1]
      otherRow == module.types.rows[other]
      field == IF n < 6 THEN row.fields[two[1] + 1] ELSE row.fields[1]
      value == WasmUnpacked(field[1])
      isPacked == field[1] \in {119, 120}
      own == WasmTypeRef(id, TRUE)
      made == <<WasmTypeRef(id, FALSE)>>
      HasRow == IF WasmIndexIn(one, module.ids) THEN row.kind = kind ELSE FALSE
      isBytes == value < 256
      element == module.elements[two[1] + 1].type
      Apply(ins, outs, code, next) == [WasmApply(module, v, ins, outs, code) EXCEPT !.at = next]
      Invalid == WasmFault(v, N("invalid type or index of an object's instruction"))
      values == [i \in DOMAIN row.fields |-> WasmUnpacked(row.fields[i][1])] \o <<>>
  IN IF n \in {15, 26, 27, 28, 29, 30} THEN WasmCheckPlain(module, v, n)
     ELSE IF n \in 20..25 THEN WasmCheckCast(module, v, n, at)
     ELSE IF n > 30 \/ ~HasRow THEN Invalid
     ELSE CASE n = 0 -> Apply(values, made, <<1000, id, Len(values)>>, one[2])
            [] n = 1 -> IF \A i \in DOMAIN values : WasmHasDefault(values[i]) THEN Apply(<<>>, made, <<1001, id>>, one[2]) ELSE Invalid
            [] n \in {2, 3, 4} -> IF ~WasmIndexIn(two, row.fields) THEN Invalid ELSE IF isPacked # (n # 2) THEN Invalid ELSE Apply(<<own>>, <<value>>, <<1000 + n, two[1] + 1, field[1]>>, two[2])
            [] n = 5 -> IF ~WasmIndexIn(two, row.fields) THEN Invalid ELSE IF ~field[2] THEN Invalid ELSE Apply(<<own, value>>, <<>>, <<1005, two[1] + 1, field[1]>>, two[2])
            [] n = 6 -> Apply(<<value, 127>>, made, <<1006, id, field[1]>>, one[2])
            [] n = 7 -> IF WasmHasDefault(value) THEN Apply(<<127>>, made, <<1007, id, WasmDefault(value)>>, one[2]) ELSE Invalid
            [] n = 8 -> IF two[2] = 0 \/ two[1] < 0 \/ two[1] > 10000 THEN Invalid ELSE Apply(Repeat(value, two[1]), made, <<1008, id, two[1], field[1]>>, two[2])
            [] n = 9 -> IF ~isBytes \/ two[2] = 0 \/ two[1] < 0 \/ two[1] >= module.dataCount THEN Invalid ELSE Apply(<<127, 127>>, made, <<1009, id, two[1] + 1, field[1]>>, two[2])
            [] n = 10 -> IF ~WasmIndexIn(two, module.elements) THEN Invalid ELSE IF ~WasmSub(module.types, element, field[1]) THEN Invalid ELSE Apply(<<127, 127>>, made, <<1010, id, two[1] + 1>>, two[2])
            [] n \in {11, 12, 13} -> IF isPacked # (n # 11) THEN Invalid ELSE Apply(<<own, 127>>, <<value>>, <<1000 + n, field[1]>>, one[2])
            [] n = 14 -> IF ~field[2] THEN Invalid ELSE Apply(<<own, 127, value>>, <<>>, <<1014, field[1]>>, one[2])
            [] n = 16 -> IF ~field[2] THEN Invalid ELSE Apply(<<own, 127, value, 127>>, <<>>, <<1016, field[1]>>, one[2])
            [] n = 17 ->
                 IF ~field[2] \/ ~WasmIndexIn(two, module.ids) THEN Invalid
                 ELSE IF otherRow.kind # "array" THEN Invalid
                 ELSE IF ~WasmSub(module.types, otherRow.fields[1][1], field[1]) THEN Invalid
                 ELSE Apply(<<own, 127, WasmTypeRef(other, TRUE), 127, 127>>, <<>>, <<1017>>, two[2])
            [] n = 18 -> IF ~field[2] \/ ~isBytes \/ two[2] = 0 \/ two[1] < 0 \/ two[1] >= module.dataCount THEN Invalid ELSE Apply(<<own, 127, 127, 127>>, <<>>, <<1018, two[1] + 1, field[1]>>, two[2])
            [] n = 19 -> IF ~field[2] \/ ~WasmIndexIn(two, module.elements) THEN Invalid ELSE IF ~WasmSub(module.types, element, field[1]) THEN Invalid ELSE Apply(<<own, 127, 127, 127>>, <<>>, <<1019, two[1] + 1>>, two[2])
WasmCheckPlain(module, v, n) ==
  LET ref == WasmPopRef(module, v)
      isNull == WasmIsNullable(ref.got)
      Convert(from, to) ==
        IF ref.fault # <<>> THEN ref
        ELSE IF ~WasmSub(module.types, ref.got, WasmRef(from, TRUE)) THEN WasmFault(v, N("type error in a conversion"))
        ELSE WasmEmit(WasmPush(ref, WasmRef(to, isNull)), <<1000 + n>>)
  IN CASE n = 15 -> WasmApply(module, v, <<WasmRef(106, TRUE)>>, <<127>>, <<1015>>)
       [] n = 26 -> Convert(111, 110)
       [] n = 27 -> Convert(110, 111)
       [] n = 28 -> WasmApply(module, v, <<127>>, <<WasmRef(108, FALSE)>>, <<1028>>)
       [] OTHER -> WasmApply(module, v, <<WasmRef(108, TRUE)>>, <<127>>, <<1000 + n>>)
WasmTopHeap(types, heap) ==
  CASE heap > 128 -> IF types.rows[heap - 128].kind = "func" THEN 112 ELSE 110
    [] heap \in {112, 115} -> 112
    [] heap \in {111, 114} -> 111
    [] heap \in {105, 116} -> 105
    [] OTHER -> 110
WasmCheckCast(module, v, n, at) ==
  LET heap == WasmHeapType(module, at)
      type == WasmRef(heap[1], n % 2 = 1)
      super == WasmRef(WasmTopHeap(module.types, heap[1]), TRUE)
      flags == WasmByte(module.bytes, at)
      label == WasmU32(module.bytes, flags[2])
      from == WasmHeapType(module, label[2])
      to == WasmHeapType(module, from[2])
      one == WasmRef(from[1], flags[1] % 2 = 1)
      two == WasmRef(to[1], flags[1] >= 2)
      rest == WasmRef(from[1], flags[1] % 2 = 1 /\ flags[1] < 2)
      types == WasmLabelAt(v, label[1])
      sent == IF n = 24 THEN two ELSE rest
      left == IF n = 24 THEN rest ELSE two
      popped == WasmPop(module, v, one)
      kept == WasmPushAll(WasmPopAll(module, WasmPush(popped, sent), types), types)
  IN IF n < 24 THEN
       IF heap[2] = 0 THEN WasmFault(v, N("invalid heap type"))
       ELSE [WasmApply(module, v, <<super>>, <<IF n < 22 THEN 127 ELSE type>>, <<1000 + n - (n % 2), type>>) EXCEPT !.at = heap[2]]
     ELSE IF to[2] = 0 \/ flags[1] > 3 \/ ~WasmHasLabel(v, label[1]) THEN WasmFault(v, N("invalid cast"))
     ELSE IF types = <<>> \/ ~WasmSub(module.types, two, one) THEN WasmFault(v, N("invalid types of a cast"))
     ELSE IF popped.fault # <<>> \/ kept.fault # <<>> THEN WasmFault(v, N("type error in a cast"))
     ELSE [WasmEmit(WasmPush([kept EXCEPT !.stack = SubSeq(@, 1, Len(@) - 1)], left), <<1000 + n, WasmTarget(v, label[1]), two>>) EXCEPT !.at = to[2]]

\* The instructions with the prefix 0xFD.
WasmVectorWidths == [n \in 0..93 |->
  CASE n \in {0, 11} -> 16 [] n \in (1..6) \cup {10, 87, 91, 93} -> 8 [] n \in {7, 84, 88} -> 1 [] n \in {8, 85, 89} -> 2 [] n \in {9, 86, 90, 92} -> 4 [] OTHER -> 0] @@ <<>>
WasmVectorTypes(n) ==
  CASE n \in {77} \cup (96..98) \cup (103..106) \cup {94, 95, 116, 117, 122, 148} \cup (124..129) \cup (135..138) \cup {160, 161} \cup (167..170) \cup {192, 193} \cup (199..202)
          \cup {224, 225, 227, 236, 237, 239} \cup (248..255) \cup (257..260) -> <<<<123>>, <<123>>>>
    [] n \in {83, 99, 100, 131, 132, 163, 164, 195, 196} -> <<<<123>>, <<127>>>>
    [] n \in (107..109) \cup (139..141) \cup (171..173) \cup (203..205) -> <<<<123, 127>>, <<123>>>>
    [] n \in {82, 275} \cup (261..268) -> <<<<123, 123, 123>>, <<123>>>>
    [] n \in {14, 256} \cup (35..76) \cup (78..81) \cup {101, 102} \cup (110..115) \cup (118..121) \cup {123, 130, 133, 134} \cup (142..147) \cup (149..153) \cup (155..159)
          \cup {174, 177} \cup (181..186) \cup (188..191) \cup {206, 209} \cup (213..223) \cup (228..235) \cup (240..247) \cup (269..274) -> <<<<123, 123>>, <<123>>>>
    [] n \in 15..20 -> <<<<<<127, 127, 127, 126, 125, 124>>[n - 14]>>, <<123>>>>
    [] OTHER -> <<>>
WasmLaneCounts == <<16, 16, 16, 8, 8, 8, 4, 4, 2, 2, 4, 4, 2, 2>>
WasmLaneTypes == <<127, 127, 127, 127, 127, 127, 127, 127, 126, 126, 125, 125, 124, 124>>
WasmCheckVector(module, v, n, at) ==
  LET bytes == module.bytes
      access == WasmAccess(module, at, WasmVectorWidths[n])
      isAccess == n <= 11 \/ (n >= 84 /\ n <= 93)
      hasLane == n >= 84 /\ n <= 91
      lane == WasmByte(bytes, IF isAccess THEN access.at ELSE at)
      spot == n - 20
      type == WasmLaneTypes[spot]
      isReplacing == n \in {23, 26, 28, 30, 32, 34}
      types == WasmVectorTypes(n)
      octets == SubSeq(bytes, at, at + 15)
      ins == CASE n = 11 \/ hasLane -> <<access.address, 123>> [] OTHER -> <<access.address>>
      outs == IF n = 11 \/ (n >= 88 /\ n <= 91) THEN <<>> ELSE <<123>>
  IN CASE n < 0 \/ n > 275 -> WasmFault(v, N("invalid opcode"))
       [] isAccess ->
            IF access.at = 0 THEN WasmFault(v, N("invalid memory access"))
            ELSE IF hasLane /\ (lane[2] = 0 \/ lane[1] * WasmVectorWidths[n] >= 16) THEN WasmFault(v, N("invalid lane index"))
            ELSE [WasmApply(module, v, ins, outs, IF hasLane THEN <<3000 + n, access.memory, access.offset, lane[1]>> ELSE <<3000 + n, access.memory, access.offset>>) EXCEPT !.at = IF hasLane THEN lane[2] ELSE access.at]
       [] n \in {12, 13} ->
            IF at + 15 > Len(bytes) THEN WasmFault(v, WasmMalformed)
            ELSE IF n = 13 /\ (\E i \in 1..16 : octets[i] >= 32) THEN WasmFault(v, N("invalid lane index"))
            ELSE [IF n = 12 THEN WasmApply(module, v, <<>>, <<123>>, <<65, octets>>) ELSE WasmApply(module, v, <<123, 123>>, <<123>>, <<3013, octets>>) EXCEPT !.at = at + 16]
       [] n \in 21..34 ->
            IF lane[2] = 0 \/ lane[1] >= WasmLaneCounts[spot] THEN WasmFault(v, N("invalid lane index"))
            ELSE [WasmApply(module, v, IF isReplacing THEN <<123, type>> ELSE <<123>>, <<IF isReplacing THEN 123 ELSE type>>, <<3000 + n, lane[1]>>) EXCEPT !.at = lane[2]]
       [] types = <<>> -> WasmFault(v, N("invalid opcode"))
       [] OTHER -> WasmApply(module, v, types[1], types[2], <<3000 + n>>)

WasmCheckControl(module, body, start, op, at) ==
  LET v == [start EXCEPT !.at = at]
      index == WasmU32(module.bytes, at)
      params == module.types.rows[module.tags[index[1] + 1]].params
      list == WasmList("value", module, at)
  IN CASE op = 0 -> WasmStopHere(WasmEmit(v, <<0>>))
       [] op = 1 -> v
       [] op \in {2, 3, 4} -> WasmCheckBlock(module, v, op, at)
       [] op = 5 -> WasmCheckElse(module, v)
       [] op = 8 -> IF ~WasmIndexIn(index, module.tags) THEN WasmFault(v, N("invalid tag index")) ELSE [WasmStopHere(WasmEmit(WasmPopAll(module, v, params), <<8, index[1] + 1, Len(params)>>)) EXCEPT !.at = index[2]]
       [] op = 10 -> WasmStopHere(WasmEmit(WasmPop(module, v, WasmExnRef), <<10>>))
       [] op = 11 -> WasmCheckEnd(module, v)
       [] op \in {12, 13} -> WasmCheckBranch(module, v, op, at)
       [] op = 14 -> WasmCheckTable(module, v, at)
       [] op = 15 -> WasmStopHere(WasmEmit(WasmPopAll(module, v, body.results), <<15>>))
       [] op \in 16..21 -> WasmCheckCall(module, v, op, body.results, at)
       [] op = 26 -> WasmEmit(WasmPop(module, v, 1), <<26>>)
       [] op = 27 -> WasmCheckSelect(module, v)
       [] op = 28 -> IF list[2] = 0 THEN WasmFault(v, WasmMalformed) ELSE IF Len(list[1]) # 1 THEN WasmFault(v, N("select must have one type")) ELSE [WasmApply(module, v, <<list[1][1], list[1][1], 127>>, list[1], <<27>>) EXCEPT !.at = list[2]]
       [] op = 31 -> WasmCheckTry(module, v, at)
       [] op \in 32..36 -> WasmCheckVariable(module, body, v, op, at)
       [] op \in {37, 38} -> WasmCheckTableItem(module, v, op, at)
       [] op \in 40..62 -> WasmCheckAccess(module, v, op, at)
       [] op \in {63, 64} -> WasmCheckMemory(module, v, op, at)
       [] op \in 65..68 -> WasmCheckConstant(module, v, op, at)
       [] OTHER -> WasmFault(v, N("invalid opcode"))
WasmCheckOne(module, body, v) ==
  LET first == WasmByte(module.bytes, v.at)
      isPrefixed == first[1] >= 251 /\ first[1] <= 253
      second == WasmU32(module.bytes, first[2])
      op == IF isPrefixed THEN 1000 * (first[1] - 250) + second[1] ELSE first[1]
      at == IF isPrefixed THEN second[2] ELSE first[2]
      next == [v EXCEPT !.at = at]
      one == WasmUnaryTable[op]
      two == WasmBinaryTable[op]
  IN CASE at = 0 -> WasmFault(v, N("function body must end with \"end\" opcode"))
       [] v.isConstant /\ op \notin WasmConstants -> WasmFault(v, N("an opcode is not allowed in constant expressions"))
       [] isPrefixed /\ (second[1] < 0 \/ second[1] > 999) -> WasmFault(v, N("invalid opcode"))
       [] op < 69 -> WasmCheckControl(module, body, v, op, at)
       [] op <= 196 ->
            IF two # <<>> THEN WasmApply(module, next, <<two[1], two[1]>>, <<two[2]>>, <<op>>)
            ELSE WasmApply(module, next, <<one[1]>>, <<one[2]>>, <<op>>)
       [] op \in 208..212 -> WasmCheckReference(module, next, op, at)
       [] op \in {213, 214} -> WasmCheckBranch(module, next, op, at)
       [] op < 1000 -> WasmFault(v, N("invalid opcode"))
       [] op < 2000 -> WasmCheckObject(module, next, op - 1000, at)
       [] op < 3000 -> WasmCheckBulk(module, next, op - 2000, at)
       [] OTHER -> WasmCheckVector(module, next, op - 3000, at)
WasmCheckAll(module, body, v) == IF v.fault # <<>> \/ v.blocks = <<>> THEN v ELSE WasmCheckAll(module, body, WasmCheckOne(module, body, v))
\* Checks the body of a function whose first locals are its parameters, or a constant expression. Its code has the values that its other locals
\* start with, the instructions, the labels' places, and the ranges of try_table, innermost first, as <<first, last, catches>>.
WasmBody(module, at, locals, count, results, isConstant) ==
  LET block == WasmBlock(2, <<>>, results, 0, {}, FALSE, 1)
      unset == {i \in (count + 1)..Len(locals) : ~WasmHasDefault(locals[i])}
      start == [at |-> at, stack |-> <<>>, blocks |-> <<block>>, unset |-> unset, code |-> NoChunks, labels |-> HeapOf(<<0>>), handlers |-> <<>>, refs |-> {}, got |-> 0, fault |-> <<>>, isConstant |-> isConstant]
      done == WasmCheckAll(module, [locals |-> locals, results |-> results, isConstant |-> isConstant], start)
      code == [id |-> 0, index |-> 0, count |-> count, results |-> Len(results), locals |-> [i \in 1..(Len(locals) - count) |-> WasmDefault(locals[count + i])] \o <<>>,
               code |-> ChunkValues(done.code), labels |-> FoldLeftSeq(done.labels.pages), handlers |-> done.handlers]
  IN IF at = 0 THEN [at |-> 0, fault |-> WasmMalformed, code |-> Empty, refs |-> {}]
     ELSE IF done.fault # <<>> THEN [at |-> 0, fault |-> done.fault, code |-> Empty, refs |-> {}]
     ELSE [at |-> done.at, fault |-> <<>>, code |-> code, refs |-> done.refs]
WasmConstant(module, at, type) == WasmBody(module, at, <<>>, 0, <<type>>, TRUE)
