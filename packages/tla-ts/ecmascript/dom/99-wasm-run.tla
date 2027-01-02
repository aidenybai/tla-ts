\* Running WebAssembly (WebAssembly 3.0 §4). An i32 or f32 is an integer with its 32 bits, an i64 or f64 a big natural with its 64 bits, a v128
\* a tuple of 16 octets, and a reference a record: null, func, struct, array and exn with an address, i31 with a number, host with a script value,
\* and extern with an internal reference that was made external. An address is a place in one of the lists of the agent's store.
WasmNothing == [size |-> 0, pages |-> <<>>]
WasmStoreStart ==
  [types |-> WasmNoTypes, funcs |-> WasmNothing, tables |-> WasmNothing, memories |-> WasmNothing, globals |-> WasmNothing, tags |-> WasmNothing, elements |-> WasmNothing,
   datas |-> WasmNothing, structs |-> WasmNothing, arrays |-> WasmNothing, exceptions |-> WasmNothing, instances |-> WasmNothing, objects |-> <<>>, scriptTag |-> 0,
   modules |-> <<>>, bound |-> <<>>]
WasmRefTo(kind, address) == [k |-> kind, a |-> address]
WasmStoreOf(s) == LET store == WebState(s).wasm IN IF store = Empty THEN WasmStoreStart ELSE store
WasmKeep(s, store) == SetWebState(s, [wasm |-> store])

\* A machine has the script's state and the store, and the running function's code, place, locals and stack, with its callers in frame. Its blocks
\* are the contents of the memories that it uses, by address, which it puts back into their ArrayBuffers before a script can see them.
WasmRoot == [id |-> 0, index |-> 0, count |-> 0, results |-> 0, locals |-> <<>>, code |-> <<<<999>>>>, labels |-> <<>>, handlers |-> <<>>]
WasmNowhere == [funcs |-> <<>>, tables |-> <<>>, memories |-> <<>>, globals |-> <<>>, tags |-> <<>>, elements |-> <<>>, datas |-> <<>>]
WasmMachine(s) ==
  [s |-> s, w |-> WasmStoreOf(s), code |-> WasmRoot, here |-> WasmNowhere, pc |-> 0, locals |-> <<>>, stack |-> <<>>, frame |-> Empty, depth |-> 0, blocks |-> <<>>, state |-> "run", out |-> <<>>]
WasmBlockAt(s, store, address) == BufferBlock(s, HeapGet(store.memories, address).buffer)
WasmLoad(m, address) == IF address \in DOMAIN m.blocks THEN m ELSE [m EXCEPT !.blocks = (address :> WasmBlockAt(m.s, m.w, address)) @@ @]
WasmLoadAll(m, addresses) == IF addresses = <<>> THEN m ELSE WasmLoadAll(WasmLoad(m, Head(addresses)), Tail(addresses))
WasmPutBack(s, store, blocks, left) ==
  IF left = {} THEN s
  ELSE LET address == CHOOSE x \in left : TRUE IN WasmPutBack(SetBufferBlock(s, HeapGet(store.memories, address).buffer, blocks[address]), store, blocks, left \ {address})
WasmFlush(m) == WasmKeep(WasmBind(WasmPutBack(m.s, m.w, m.blocks, DOMAIN m.blocks), m.w), m.w)
WasmReload(m, s) == LET store == WasmStoreOf(s) IN [m EXCEPT !.s = s, !.w = store, !.blocks = [address \in DOMAIN @ |-> WasmBlockAt(s, store, address)] @@ <<>>]

WasmTrap(m, text) == [m EXCEPT !.state = "trap", !.out = text]
WasmMostDepth == 12000
WasmPushFrame(m, code, here, locals) ==
  LET frame == [code |-> m.code, here |-> m.here, pc |-> m.pc, locals |-> m.locals, stack |-> m.stack, frame |-> m.frame]
  IN IF m.depth >= WasmMostDepth THEN [m EXCEPT !.state = "deep"]
     ELSE [WasmLoadAll(m, here.memories) EXCEPT !.code = code, !.here = here, !.pc = 1, !.locals = locals, !.stack = <<>>, !.frame = frame, !.depth = @ + 1]
WasmPopFrame(m) ==
  LET frame == m.frame IN
  [m EXCEPT !.code = frame.code, !.here = frame.here, !.pc = frame.pc, !.locals = frame.locals, !.stack = frame.stack, !.frame = frame.frame, !.depth = @ - 1]
WasmLast(stack, count) == SubSeq(stack, Len(stack) - count + 1, Len(stack))
WasmLess(stack, count) == SubSeq(stack, 1, Len(stack) - count)
\* Goes on with some values in place of the top ones.
WasmNext(m, taken, given) == [m EXCEPT !.stack = WasmLess(@, taken) \o given, !.pc = @ + 1]
WasmGive(m, taken, value) == [m EXCEPT !.stack = Append(WasmLess(@, taken), value), !.pc = @ + 1]
WasmReturn(m, results) == LET back == WasmPopFrame(m) IN [back EXCEPT !.stack = @ \o results, !.pc = @ + 1]
WasmJump(m, target, stack) ==
  [m EXCEPT !.pc = m.code.labels[target[1]],
            !.stack = IF target[2] + target[3] = Len(stack) THEN stack ELSE SubSeq(stack, 1, target[3]) \o WasmLast(stack, target[2])]

\* Exceptions. A clause is <<kind, tag, target>>, where an odd kind also gives the exception and a kind of 2 or more takes any.
WasmClause(clauses, i, tag, tags) ==
  IF i > Len(clauses) THEN <<>>
  ELSE IF clauses[i][1] >= 2 THEN clauses[i]
  ELSE IF tags[clauses[i][2]] = tag THEN clauses[i]
  ELSE WasmClause(clauses, i + 1, tag, tags)
WasmHandler(handlers, i, pc, tag, tags) ==
  IF i > Len(handlers) THEN <<>>
  ELSE IF pc < handlers[i][1] \/ pc > handlers[i][2] THEN WasmHandler(handlers, i + 1, pc, tag, tags)
  ELSE LET clause == WasmClause(handlers[i][3], 1, tag, tags) IN IF clause # <<>> THEN clause ELSE WasmHandler(handlers, i + 1, pc, tag, tags)
WasmRaise(m, address) ==
  LET exception == HeapGet(m.w.exceptions, address)
      clause == WasmHandler(m.code.handlers, 1, m.pc, exception.tag, m.here.tags)
      values == (IF clause[1] < 2 THEN exception.values ELSE <<>>) \o (IF clause[1] % 2 = 1 THEN <<WasmRefTo("exn", address)>> ELSE <<>>)
  IN IF clause # <<>> THEN WasmJump(m, clause[3], m.stack \o values)
     ELSE IF m.frame = Empty THEN [m EXCEPT !.state = "throw", !.out = address]
     ELSE WasmRaise(WasmPopFrame(m), address)
WasmAddException(store, tag, values) == [store EXCEPT !.exceptions = HeapAppend(@, [tag |-> tag, values |-> values])]

\* Calls a function with arguments that have left the stack. A tail call first leaves the running function.
WasmCall(m, address, args, isTail) ==
  LET function == HeapGet(m.w.funcs, address)
      from == IF isTail THEN WasmPopFrame(m) ELSE m
      here == HeapGet(m.w.instances, function.instance)
      done == WasmRunHost(WasmFlush(from), function, args)
      back == WasmReload(from, done.s)
      thrown == WasmThrown(done.s, done.c)
  IN CASE function.kind = "wasm" -> WasmPushFrame(from, function.code, here, args \o function.code.locals)
       [] ~IsAbrupt(done) -> [back EXCEPT !.stack = @ \o Val(done), !.pc = @ + 1]
       [] IsExiting(done.s) -> [back EXCEPT !.state = "stop", !.out = done]
       [] function.kind = "builtin" -> WasmTrap(back, WasmBuiltinTrap(function.name, args))
       [] OTHER -> WasmRaise(WasmReload(from, thrown.s), thrown.v)
WasmInvoke(m, address, args) == WasmRun(WasmCall([m EXCEPT !.pc = 0, !.stack = <<>>, !.state = "run"], address, args, FALSE))
WasmEvaluate(m, here, code) == WasmRun(WasmPushFrame([m EXCEPT !.pc = 0, !.stack = <<>>, !.state = "run"], code, here, <<>>))

\* An index or a size as an integer, or 0 - 1 if it is 2^31 or more.
WasmIndexOf(value, is64) == IF ~is64 THEN (IF value < 0 THEN 0 - 1 ELSE value) ELSE IF BNFits(value) THEN BNToInt(value) ELSE 0 - 1
WasmSizeAs(size, is64) == IF is64 THEN BNFromInt(size) ELSE size
WasmIsWithin(at, count, size) == at >= 0 /\ count >= 0 /\ at <= size /\ count <= size - at
\* Where an access of some octets starts, or 0 - 1.
WasmPlace(value, is64, offset, width, size) ==
  LET at == WasmIndexOf(value, is64) IN IF at < 0 \/ offset < 0 \/ offset > size - width THEN 0 - 1 ELSE IF at > size - width - offset THEN 0 - 1 ELSE at + offset
WasmOutside == N("memory access out of bounds")
WasmTableOutside == N("table index is out of bounds")

\* Values as octets, by type.
WasmWidth(type) == CASE type = 120 -> 1 [] type = 119 -> 2 [] type \in {125, 127} -> 4 [] type \in {124, 126} -> 8 [] type = 123 -> 16
WasmLittle(octets) == CASE Len(octets) = 1 -> octets[1] [] Len(octets) = 2 -> octets[1] + 256 * octets[2] [] OTHER -> WasmWord(octets[3] + 256 * octets[4], octets[1] + 256 * octets[2])
WasmOctets(x, count) ==
  LET low == x % 65536
      high == (x \div 65536) % 65536
  IN CASE count = 1 -> <<x % 256>> [] count = 2 -> <<low % 256, low \div 256>> [] OTHER -> <<low % 256, low \div 256, high % 256, high \div 256>>
WasmFromOctets(type, octets) == IF type = 123 THEN octets ELSE IF type \in {124, 126} THEN BytesBigNat(octets) ELSE WasmLittle(octets)
WasmToOctets(type, value) == IF type = 123 THEN value ELSE IF type \in {124, 126} THEN BigNatBytes(value, 8) \o <<>> ELSE WasmOctets(value, WasmWidth(type))
WasmLoaded(op, octets) ==
  CASE op \in {40, 42} -> WasmLittle(octets)
    [] op \in {41, 43} -> BytesBigNat(octets)
    [] op \in {44, 46} -> WasmExtend32(WasmLittle(octets), 8 * Len(octets))
    [] op \in {45, 47} -> WasmLittle(octets)
    [] op \in {48, 50} -> WasmLong(WasmExtend32(WasmLittle(octets), 8 * Len(octets)))
    [] op = 52 -> WasmLong(WasmLittle(octets))
    [] op \in {49, 51, 53} -> WasmNatOf(WasmLittle(octets))
WasmStored(op, value) ==
  CASE op \in {54, 56} -> WasmOctets(value, 4)
    [] op \in {55, 57} -> BigNatBytes(value, 8) \o <<>>
    [] op \in {58, 59} -> WasmOctets(value, op - 57)
    [] OTHER -> WasmOctets(WasmIntOf(value), CASE op = 60 -> 1 [] op = 61 -> 2 [] op = 62 -> 4)
WasmStepAccess(m, code, op) ==
  LET address == m.here.memories[code[2]]
      is64 == HeapGet(m.w.memories, address).type.is64
      block == m.blocks[address]
      width == WasmLoadWidths[op - 39]
      taken == IF op < 54 THEN 1 ELSE 2
      at == WasmPlace(m.stack[Len(m.stack) - taken + 1], is64, code[3], width, block.size)
  IN IF at < 0 THEN WasmTrap(m, WasmOutside)
     ELSE IF op < 54 THEN WasmGive(m, 1, WasmLoaded(op, BlockBytes(block, at, width)))
     ELSE [m EXCEPT !.blocks[address] = BlockStore(@, at, WasmStored(op, m.stack[Len(m.stack)])), !.stack = WasmLess(@, 2), !.pc = @ + 1]

\* The most pages of 65,536 octets that a memory of this host has.
WasmHostPages == 32767
\* An ArrayBuffer that is a memory's (WebAssembly JavaScript Interface §5.3).
WasmBuffer(s, address, block, max, isShared) ==
  LET proto == Intrinsic(s, IF isShared THEN "SharedArrayBufferPrototype" ELSE "ArrayBufferPrototype")
      made == MakeObject(proto, "arrayBuffer", [data |-> block, detached |-> FALSE, immutable |-> FALSE, shared |-> isShared, max |-> max, memory |-> address])
  IN Alloc(s, [made EXCEPT !.ext = ~isShared])
\* Takes a buffer from its memory, which gets another. A shared one stays on the same octets, which this port keeps in one buffer.
WasmLeaveBuffer(s, buffer) ==
  IF ~IsSharedArrayBuffer(s, buffer) THEN DetachArrayBuffer(s, buffer)
  ELSE IF ArrayBufferByteLength(s, buffer) > 0 THEN WebStopWhere("a shared WebAssembly.Memory with two buffers") ELSE s
\* Grows a memory by a number of pages, 0 - 1 if that is 2^31 or more, and says whether it could.
WasmGrow(m, address, delta) ==
  LET row == HeapGet(m.w.memories, address)
      block == m.blocks[address]
      pages == block.size \div 65536
      most == IF row.type.max = Empty THEN WasmHostPages ELSE IF BNCompare(row.type.max, BNFromInt(WasmHostPages)) < 0 THEN BNToInt(row.type.max) ELSE WasmHostPages
      grown == IF delta = 0 THEN block ELSE [size |-> block.size + 65536 * delta, pages |-> block.pages \o ZeroBlock(65536 * delta).pages]
      isFixed == O(m.s, row.buffer).slots.max = Empty
      made == WasmBuffer(WasmLeaveBuffer(m.s, row.buffer), address, grown, Empty, row.type.isShared)
      type == [row.type EXCEPT !.min = BNFromInt(pages + delta)]
  IN IF delta < 0 \/ delta > most - pages THEN [m |-> m, isGrown |-> FALSE]
     ELSE [m |-> [m EXCEPT !.s = IF isFixed THEN made.s ELSE @, !.blocks[address] = grown,
                           !.w.memories = HeapSet(@, address, [row EXCEPT !.type = type, !.buffer = IF isFixed THEN made.v ELSE @])],
           isGrown |-> TRUE]
WasmMostRows == 10000000
WasmFilled(value, size) ==
  LET rest == size % BlockPageSize
      pages == Repeat(Repeat(value, BlockPageSize), size \div BlockPageSize)
  IN [size |-> size, pages |-> IF rest = 0 THEN pages \o <<>> ELSE Append(pages, Repeat(value, rest))]
WasmGrowTable(store, address, delta, value) ==
  LET row == HeapGet(store.tables, address)
      size == row.block.size
      most == IF row.type.max = Empty THEN WasmMostRows ELSE IF BNCompare(row.type.max, BNFromInt(WasmMostRows)) < 0 THEN BNToInt(row.type.max) ELSE WasmMostRows
      grown == BlockCopy(WasmFilled(value, size + delta), 0, row.block, 0, size)
  IN IF delta < 0 \/ delta > most - size THEN Empty
     ELSE [store EXCEPT !.tables = HeapSet(@, address, [row EXCEPT !.type.min = BNFromInt(size + delta), !.block = grown])]
WasmStepMemory(m, code, op) ==
  LET address == m.here.memories[code[2]]
      is64 == HeapGet(m.w.memories, address).type.is64
      pages == m.blocks[address].size \div 65536
      grown == WasmGrow(m, address, WasmIndexOf(m.stack[Len(m.stack)], is64))
      failed == IF is64 THEN BNSub(WasmTwo64, <<1>>) ELSE 0 - 1
  IN IF op = 63 THEN WasmGive(m, 0, WasmSizeAs(pages, is64)) ELSE WasmGive(grown.m, 1, IF grown.isGrown THEN WasmSizeAs(pages, is64) ELSE failed)

WasmStepTable(m, code, op) ==
  LET address == m.here.tables[code[2]]
      row == HeapGet(m.w.tables, address)
      size == Len(m.stack)
      at == WasmIndexOf(m.stack[IF op = 37 THEN size ELSE size - 1], row.type.is64)
  IN IF at < 0 \/ at >= row.block.size THEN WasmTrap(m, WasmTableOutside)
     ELSE IF op = 37 THEN WasmGive(m, 1, BlockBytes(row.block, at, 1)[1])
     ELSE [m EXCEPT !.w.tables = HeapSet(@, address, [row EXCEPT !.block = BlockStore(@, at, <<m.stack[size]>>)]), !.stack = WasmLess(@, 2), !.pc = @ + 1]
\* memory.init to table.fill (§4.6.9 and §4.6.10).
WasmStepBulk(m, code, n) ==
  LET size == Len(m.stack)
      isTable == n >= 12
      place == IF n \in {8, 12} THEN code[3] ELSE code[2]
      address == IF isTable THEN m.here.tables[place] ELSE m.here.memories[place]
      row == HeapGet(IF isTable THEN m.w.tables ELSE m.w.memories, address)
      block == IF isTable THEN row.block ELSE m.blocks[address]
      from == IF isTable THEN m.here.tables[code[3]] ELSE m.here.memories[code[3]]
      fromRow == HeapGet(IF isTable THEN m.w.tables ELSE m.w.memories, from)
      source == IF isTable THEN fromRow.block ELSE m.blocks[from]
      to == WasmIndexOf(m.stack[size - 2], row.type.is64)
      Put(made) == IF isTable THEN [m EXCEPT !.w.tables = HeapSet(@, address, [row EXCEPT !.block = made]), !.stack = WasmLess(@, 3), !.pc = @ + 1]
                   ELSE [m EXCEPT !.blocks[address] = made, !.stack = WasmLess(@, 3), !.pc = @ + 1]
      outside == IF isTable THEN WasmTableOutside ELSE WasmOutside
      part == IF isTable THEN m.here.elements[code[2]] ELSE m.here.datas[code[2]]
      items == HeapGet(IF isTable THEN m.w.elements ELSE m.w.datas, part)
      at == WasmIndexOf(m.stack[size - 1], FALSE)
      count == WasmIndexOf(m.stack[size], FALSE)
      copyFrom == WasmIndexOf(m.stack[size - 1], fromRow.type.is64)
      copyCount == WasmIndexOf(m.stack[size], row.type.is64 /\ fromRow.type.is64)
      fillCount == WasmIndexOf(m.stack[size], row.type.is64)
      grown == WasmGrowTable(m.w, address, fillCount, m.stack[size - 1])
      value == IF isTable THEN m.stack[size - 1] ELSE m.stack[size - 1] % 256
  IN CASE n \in {8, 12} ->
            IF ~WasmIsWithin(at, count, Len(items)) THEN WasmTrap(m, IF isTable THEN N("element segment out of bounds") ELSE outside)
            ELSE IF ~WasmIsWithin(to, count, block.size) THEN WasmTrap(m, outside)
            ELSE Put(BlockStore(block, to, SubSeq(items, at + 1, at + count)))
       [] n = 9 -> [m EXCEPT !.w.datas = HeapSet(@, m.here.datas[code[2]], <<>>), !.pc = @ + 1]
       [] n = 13 -> [m EXCEPT !.w.elements = HeapSet(@, m.here.elements[code[2]], <<>>), !.pc = @ + 1]
       [] n \in {10, 14} ->
            IF ~WasmIsWithin(to, copyCount, block.size) \/ ~WasmIsWithin(copyFrom, copyCount, source.size) THEN WasmTrap(m, outside)
            ELSE Put(BlockCopy(block, to, source, copyFrom, copyCount))
       [] n \in {11, 17} -> IF ~WasmIsWithin(to, fillCount, block.size) THEN WasmTrap(m, outside) ELSE Put(BlockCopy(block, to, WasmFilled(value, fillCount), 0, fillCount))
       [] n = 15 -> WasmGive(IF grown = Empty THEN m ELSE [m EXCEPT !.w = grown], 2, IF grown # Empty THEN WasmSizeAs(block.size, row.type.is64) ELSE IF row.type.is64 THEN BNSub(WasmTwo64, <<1>>) ELSE 0 - 1)
       [] n = 16 -> WasmGive(m, 0, WasmSizeAs(block.size, row.type.is64))

\* Structures and arrays (§4.6.6). The items of an array are a block, and packed ones have no sign.
WasmPacked(type, value) == IF type = 120 THEN value % 256 ELSE IF type = 119 THEN value % 65536 ELSE value
WasmUnpackedAs(type, value, isSigned) == IF isSigned THEN WasmExtend32(value, IF type = 120 THEN 8 ELSE 16) ELSE value
WasmBlockOf(list) == BlockStore(ZeroBlock(Len(list)), 0, list)
WasmMakeArray(m, taken, type, block) ==
  [m EXCEPT !.w.arrays = HeapAppend(@, [type |-> type, block |-> block]), !.stack = Append(WasmLess(@, taken), WasmRefTo("array", m.w.arrays.size + 1)), !.pc = @ + 1]
WasmMakeStruct(m, taken, type, fields) ==
  [m EXCEPT !.w.structs = HeapAppend(@, [type |-> type, fields |-> fields]), !.stack = Append(WasmLess(@, taken), WasmRefTo("struct", m.w.structs.size + 1)), !.pc = @ + 1]
WasmMostItemsOf(type) == IF type >= 256 THEN 33554432 ELSE 134217728 \div WasmWidth(type)
WasmDataItems(octets, from, count, type) ==
  LET width == WasmWidth(type) IN
  IF width = 1 THEN SubSeq(octets, from + 1, from + count)
  ELSE [i \in 1..count |-> WasmFromOctets(type, SubSeq(octets, from + width * (i - 1) + 1, from + width * i))] \o <<>>
WasmIsOf(store, value, type) ==
  LET heap == WasmHeap(type)
      actual == CASE value.k = "func" -> 128 + HeapGet(store.funcs, value.a).type
                  [] value.k = "struct" -> 128 + HeapGet(store.structs, value.a).type
                  [] value.k = "array" -> 128 + HeapGet(store.arrays, value.a).type
                  [] value.k = "i31" -> 108
                  [] value.k = "exn" -> 105
                  [] value.k = "extern" -> 111
                  [] value.k = "host" -> IF heap \in {111, 114} THEN 111 ELSE 110
  IN IF value.k = "null" THEN WasmIsNullable(type) ELSE WasmHeapSub(store.types, actual, heap)
WasmIsNothing(value) == value.k = "null"
WasmNullTrap(m) == WasmTrap(m, N("dereferencing a null pointer"))
WasmArrayOutside == N("array element access out of bounds")
WasmStepMake(m, code, n) ==
  LET size == Len(m.stack)
      type == code[2]
      row == m.w.types.rows[type]
      fields == row.fields
      top == m.stack[size]
      count == WasmIndexOf(top, FALSE)
      item == IF row.kind = "array" THEN fields[1][1] ELSE 0
      isTooLarge == count < 0 \/ count > WasmMostItemsOf(item)
      tooLarge == WasmTrap(m, N("requested new array is too large"))
      from == WasmIndexOf(m.stack[size - 1], FALSE)
      octets == HeapGet(m.w.datas, m.here.datas[code[3]])
      items == HeapGet(m.w.elements, m.here.elements[code[3]])
      given == WasmLast(m.stack, code[3])
  IN CASE n = 0 -> WasmMakeStruct(m, code[3], type, [i \in 1..code[3] |-> WasmPacked(fields[i][1], given[i])] \o <<>>)
       [] n = 1 -> WasmMakeStruct(m, 0, type, [i \in DOMAIN fields |-> WasmDefault(WasmUnpacked(fields[i][1]))] \o <<>>)
       [] n = 6 -> IF isTooLarge THEN tooLarge ELSE WasmMakeArray(m, 2, type, WasmFilled(WasmPacked(item, m.stack[size - 1]), count))
       [] n = 7 -> IF isTooLarge THEN tooLarge ELSE WasmMakeArray(m, 1, type, WasmFilled(code[3], count))
       [] n = 8 -> WasmMakeArray(m, code[3], type, WasmBlockOf([i \in 1..code[3] |-> WasmPacked(item, given[i])] \o <<>>))
       [] n = 9 ->
            IF isTooLarge THEN tooLarge
            ELSE IF ~WasmIsWithin(from, count * WasmWidth(item), Len(octets)) THEN WasmTrap(m, N("data segment out of bounds"))
            ELSE WasmMakeArray(m, 2, type, WasmBlockOf(WasmDataItems(octets, from, count, item)))
       [] n = 10 ->
            IF isTooLarge THEN tooLarge
            ELSE IF ~WasmIsWithin(from, count, Len(items)) THEN WasmTrap(m, N("element segment out of bounds"))
            ELSE WasmMakeArray(m, 2, type, WasmBlockOf(SubSeq(items, from + 1, from + count)))
WasmStepField(m, code, n) ==
  LET size == Len(m.stack)
      ref == m.stack[IF n = 5 THEN size - 1 ELSE size]
      row == HeapGet(m.w.structs, ref.a)
      type == code[3]
  IN CASE WasmIsNothing(ref) -> WasmNullTrap(m)
       [] n = 5 -> [m EXCEPT !.w.structs = HeapSet(@, ref.a, [row EXCEPT !.fields[code[2]] = WasmPacked(type, m.stack[size])]), !.stack = WasmLess(@, 2), !.pc = @ + 1]
       [] OTHER -> WasmGive(m, 1, WasmUnpackedAs(type, row.fields[code[2]], n = 3))
WasmStepArray(m, code, n) ==
  LET size == Len(m.stack)
      taken == CASE n = 15 -> 1 [] n \in {11, 12, 13} -> 2 [] n = 14 -> 3 [] n = 17 -> 5 [] OTHER -> 4
      ref == m.stack[size - taken + 1]
      row == HeapGet(m.w.arrays, ref.a)
      block == row.block
      at == WasmIndexOf(m.stack[size - taken + 2], FALSE)
      other == m.stack[size - 2]
      source == HeapGet(m.w.arrays, other.a).block
      from == WasmIndexOf(m.stack[size - 1], FALSE)
      count == WasmIndexOf(m.stack[size], FALSE)
      octets == HeapGet(m.w.datas, m.here.datas[code[2]])
      items == HeapGet(m.w.elements, m.here.elements[code[2]])
      Put(made) == [m EXCEPT !.w.arrays = HeapSet(@, ref.a, [row EXCEPT !.block = made]), !.stack = WasmLess(@, taken), !.pc = @ + 1]
      isInside == WasmIsWithin(at, count, block.size)
      outside == WasmTrap(m, WasmArrayOutside)
  IN CASE WasmIsNothing(ref) -> WasmNullTrap(m)
       [] n = 15 -> WasmGive(m, 1, block.size)
       [] n \in {11, 12, 13} -> IF at < 0 \/ at >= block.size THEN outside ELSE WasmGive(m, 2, WasmUnpackedAs(code[2], BlockBytes(block, at, 1)[1], n = 12))
       [] n = 14 -> IF at < 0 \/ at >= block.size THEN outside ELSE Put(BlockStore(block, at, <<WasmPacked(code[2], m.stack[size])>>))
       [] n = 16 -> IF ~isInside THEN outside ELSE Put(BlockCopy(block, at, WasmFilled(WasmPacked(code[2], m.stack[size - 1]), count), 0, count))
       [] n = 17 -> IF WasmIsNothing(other) THEN WasmNullTrap(m) ELSE IF ~isInside \/ ~WasmIsWithin(from, count, source.size) THEN outside ELSE Put(BlockCopy(block, at, source, from, count))
       [] n = 18 -> IF ~isInside THEN outside ELSE IF ~WasmIsWithin(from, count * WasmWidth(code[3]), Len(octets)) THEN WasmTrap(m, WasmOutside) ELSE Put(BlockStore(block, at, WasmDataItems(octets, from, count, code[3])))
       [] n = 19 -> IF ~isInside THEN outside ELSE IF ~WasmIsWithin(from, count, Len(items)) THEN WasmTrap(m, WasmTableOutside) ELSE Put(BlockStore(block, at, SubSeq(items, from + 1, from + count)))
WasmStepCast(m, code, n) ==
  LET top == m.stack[Len(m.stack)]
      isOf == WasmIsOf(m.w, top, IF n >= 24 THEN code[3] ELSE code[2])
  IN CASE n = 20 -> WasmGive(m, 1, WasmBool(isOf))
       [] n = 22 -> IF isOf THEN [m EXCEPT !.pc = @ + 1] ELSE WasmTrap(m, N("illegal cast"))
       [] n \in {24, 25} -> IF isOf = (n = 24) THEN WasmJump(m, code[2], m.stack) ELSE [m EXCEPT !.pc = @ + 1]
       [] n = 26 -> IF top.k = "extern" THEN WasmGive(m, 1, top.a) ELSE [m EXCEPT !.pc = @ + 1]
       [] n = 27 -> IF top.k \in {"null", "host"} THEN [m EXCEPT !.pc = @ + 1] ELSE WasmGive(m, 1, WasmRefTo("extern", top))
       [] n = 28 -> WasmGive(m, 1, WasmRefTo("i31", WasmExtend32(top, 31)))
       [] n \in {29, 30} -> IF WasmIsNothing(top) THEN WasmNullTrap(m) ELSE WasmGive(m, 1, IF n = 29 \/ top.a >= 0 THEN top.a ELSE top.a + 2147483647 + 1)
WasmStepObject(m, code, n) ==
  CASE n \in {0, 1, 6, 7, 8, 9, 10} -> WasmStepMake(m, code, n)
    [] n \in 2..5 -> WasmStepField(m, code, n)
    [] n \in 11..19 -> WasmStepArray(m, code, n)
    [] OTHER -> WasmStepCast(m, code, n)

\* Calls through a table or a reference, whose tail calls are 19 and 21.
WasmStepCall(m, code, op) ==
  LET size == Len(m.stack)
      row == HeapGet(m.w.tables, m.here.tables[code[3]])
      at == WasmIndexOf(m.stack[size], code[4])
      isDirect == op \in {16, 18}
      isTail == op \in {18, 19, 21}
      isIndirect == op \in {17, 19}
      ref == IF isIndirect THEN BlockBytes(row.block, at, 1)[1] ELSE m.stack[size]
      address == IF isDirect THEN m.here.funcs[code[2]] ELSE ref.a
      function == HeapGet(m.w.funcs, address)
      left == IF isDirect THEN m.stack ELSE WasmLess(m.stack, 1)
      count == Len(m.w.types.rows[function.type].params)
      Run == WasmCall([m EXCEPT !.stack = WasmLess(left, count)], address, WasmLast(left, count), isTail)
  IN IF isDirect THEN Run
     ELSE IF isIndirect THEN
       IF at < 0 \/ at >= row.block.size THEN WasmTrap(m, WasmTableOutside)
       ELSE IF ref.k = "null" THEN WasmTrap(m, N("null function or function signature mismatch"))
       ELSE IF ~WasmHeapSub(m.w.types, 128 + function.type, 128 + code[2]) THEN WasmTrap(m, N("null function or function signature mismatch"))
       ELSE Run
     ELSE IF ref.k = "null" THEN WasmNullTrap(m) ELSE Run
WasmStepControl(m, code, op) ==
  LET size == Len(m.stack)
      top == m.stack[size]
      rest == WasmLess(m.stack, 1)
      targets == code[2]
      choice == IF top < 0 \/ top >= Len(targets) THEN Len(targets) ELSE top + 1
      raised == [m EXCEPT !.w = WasmAddException(@, m.here.tags[code[2]], WasmLast(m.stack, code[3]))]
  IN CASE op = 0 -> WasmTrap(m, N("unreachable"))
       [] op = 4 -> [m EXCEPT !.stack = rest, !.pc = IF top = 0 THEN m.code.labels[code[2]] ELSE @ + 1]
       [] op = 5 -> [m EXCEPT !.pc = m.code.labels[code[2]]]
       [] op = 8 -> WasmRaise(raised, raised.w.exceptions.size)
       [] op = 10 -> IF WasmIsNothing(top) THEN WasmTrap(m, N("rethrowing null value")) ELSE WasmRaise(m, top.a)
       [] op = 12 -> WasmJump(m, code[2], m.stack)
       [] op = 13 -> IF top = 0 THEN [m EXCEPT !.stack = rest, !.pc = @ + 1] ELSE WasmJump(m, code[2], rest)
       [] op = 14 -> WasmJump(m, targets[choice], rest)
       [] op = 15 -> WasmReturn(m, WasmLast(m.stack, m.code.results))
       [] op \in 16..21 -> WasmStepCall(m, code, op)
       [] op = 26 -> [m EXCEPT !.stack = rest, !.pc = @ + 1]
       [] op = 27 -> WasmGive(m, 3, m.stack[IF top = 0 THEN size - 1 ELSE size - 2])
WasmStepReference(m, code, op) ==
  LET size == Len(m.stack)
      top == m.stack[size]
      isNull == WasmIsNothing(top)
      rest == WasmLess(m.stack, 1)
  IN CASE op = 209 -> WasmGive(m, 1, WasmBool(isNull))
       [] op = 210 -> WasmGive(m, 0, WasmRefTo("func", m.here.funcs[code[2]]))
       [] op = 211 -> WasmGive(m, 2, WasmBool(top = m.stack[size - 1]))
       [] op = 212 -> IF isNull THEN WasmNullTrap(m) ELSE [m EXCEPT !.pc = @ + 1]
       [] op = 213 -> IF isNull THEN WasmJump(m, code[2], rest) ELSE [m EXCEPT !.pc = @ + 1]
       [] op = 214 -> IF isNull THEN [m EXCEPT !.stack = rest, !.pc = @ + 1] ELSE WasmJump(m, code[2], m.stack)
WasmStepVariable(m, code, op) ==
  LET top == m.stack[Len(m.stack)]
      address == m.here.globals[code[2]]
  IN CASE op = 32 -> [m EXCEPT !.stack = Append(@, m.locals[code[2]]), !.pc = @ + 1]
       [] op = 33 -> [m EXCEPT !.locals[code[2]] = top, !.stack = WasmLess(@, 1), !.pc = @ + 1]
       [] op = 34 -> [m EXCEPT !.locals[code[2]] = top, !.pc = @ + 1]
       [] op = 35 -> WasmGive(m, 0, HeapGet(m.w.globals, address).value)
       [] op = 36 -> [m EXCEPT !.w.globals = HeapSet(@, address, [HeapGet(@, address) EXCEPT !.value = top]), !.stack = WasmLess(@, 1), !.pc = @ + 1]
WasmStepNumber(m, op) ==
  LET size == Len(m.stack)
      top == m.stack[size]
      isBinary == WasmBinaryTable[op] # <<>>
      trap == IF isBinary THEN WasmTrapBinary(op, m.stack[size - 1], top) ELSE WasmTrapUnary(op, top)
  IN IF trap # <<>> THEN WasmTrap(m, trap)
     ELSE IF isBinary THEN WasmGive(m, 2, WasmBinary(op, m.stack[size - 1], top))
     ELSE WasmGive(m, 1, WasmUnary(op, top))
WasmStep(m) ==
  LET code == m.code.code[m.pc]
      op == code[1]
  IN IF op < 32 THEN WasmStepControl(m, code, op)
     ELSE IF op <= 36 THEN WasmStepVariable(m, code, op)
     ELSE IF op = 65 THEN WasmGive(m, 0, code[2])
     ELSE IF op >= 69 /\ op <= 196 THEN WasmStepNumber(m, op)
     ELSE IF op <= 38 THEN WasmStepTable(m, code, op)
     ELSE IF op <= 62 THEN WasmStepAccess(m, code, op)
     ELSE IF op <= 64 THEN WasmStepMemory(m, code, op)
     ELSE IF op < 999 THEN WasmStepReference(m, code, op)
     ELSE IF op = 999 THEN [m EXCEPT !.state = "done"]
     ELSE IF op < 2000 THEN WasmStepObject(m, code, op - 1000)
     ELSE IF op < 2008 THEN WasmGive(m, 1, WasmSaturated(op - 2000, m.stack[Len(m.stack)]))
     ELSE IF op < 3000 THEN WasmStepBulk(m, code, op - 2000)
     ELSE WasmStepVector(m, code, op - 3000)
WasmRun(m) == IF m.state # "run" THEN m ELSE WasmRun(WasmStep(m))
