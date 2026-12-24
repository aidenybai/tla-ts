\* Zstandard (RFC 8878; zstd_decompress.c, zstd_decompress_block.c, entropy_common.c and node_zlib.cc). The decoder takes and gives octets as
\* zstd does and names the same faults. The encoder writes the frame headers and blocks where zstd does, but finds other matches.
ZstdFaultOf(name) ==
  CASE name = "prefix_unknown" -> <<10, N("ZSTD_error_prefix_unknown"), N("Unknown frame descriptor")>>
    [] name = "frameParameter_unsupported" -> <<14, N("ZSTD_error_frameParameter_unsupported"), N("Unsupported frame parameter")>>
    [] name = "frameParameter_windowTooLarge" -> <<16, N("ZSTD_error_frameParameter_windowTooLarge"), N("Frame requires too much memory for decoding")>>
    [] name = "corruption_detected" -> <<20, N("ZSTD_error_corruption_detected"), N("Data corruption detected")>>
    [] name = "checksum_wrong" -> <<22, N("ZSTD_error_checksum_wrong"), N("Restored data doesn't match checksum")>>
    [] name = "literals_headerWrong" -> <<24, N("ZSTD_error_literals_headerWrong"), N("Header of Literals' block doesn't respect format specification")>>
    [] name = "dictionary_corrupted" -> <<30, N("ZSTD_error_dictionary_corrupted"), N("Dictionary is corrupted")>>
    [] name = "dictionary_wrong" -> <<32, N("ZSTD_error_dictionary_wrong"), N("Dictionary mismatch")>>
    [] name = "memory_allocation" -> <<64, N("ZSTD_error_memory_allocation"), N("Allocation error : not enough memory")>>
    [] name = "dstSize_tooSmall" -> <<70, N("ZSTD_error_dstSize_tooSmall"), N("Destination buffer is too small")>>
    [] name = "srcSize_wrong" -> <<72, N("ZSTD_error_srcSize_wrong"), N("Src size is incorrect")>>
    [] name = "noForwardProgress_destFull" -> <<80, N("ZSTD_error_noForwardProgress_destFull"), N("Operation made no progress over multiple calls, due to output buffer being full")>>
    [] name = "noForwardProgress_inputEmpty" -> <<82, N("ZSTD_error_noForwardProgress_inputEmpty"), N("Operation made no progress over multiple calls, due to input being empty")>>
ZstdError(name) == [text |-> ZstdFaultOf(name)[3], code |-> ZstdFaultOf(name)[2], number |-> ZstdFaultOf(name)[1]]
ZstdLog(number) == BNIntBitLength(number) - 1
ZstdLeast(one, other) == IF one < other THEN one ELSE other

\* XXH64, whose words are big naturals.
ZstdWord(octets) == BytesBigNat(octets)
ZstdPrimes == [i \in 1..5 |-> ZstdWord(Reverse(DigestHexOctets(CASE i = 1 -> N("9E3779B185EBCA87") [] i = 2 -> N("C2B2AE3D27D4EB4F") [] i = 3 -> N("165667B19E3779F9") [] i = 4 -> N("85EBCA77C2B2AE63") [] i = 5 -> N("27D4EB2F165667C5"))))] \o <<>>
ZstdPlus(one, other) == BNLowBits(BNAdd(one, other), 64)
ZstdTimes(one, place) == BNLowBits(BNMul(one, ZstdPrimes[place]), 64)
ZstdTurn(word, count) == BNAdd(BNShiftLeft(BNLowBits(word, 64 - count), count), BNShiftRight(word, 64 - count))
ZstdXor(one, other) == BNNorm([i \in 1..5 |-> BitwiseInt("xor", BNLimb(one, i), BNLimb(other, i))] \o <<>>)
ZstdRound(sum, word) == ZstdTimes(ZstdTurn(ZstdPlus(sum, ZstdTimes(word, 2)), 31), 1)
ZstdLanes(octets, at, sums) ==
  IF Len(sums[1]) >= 0 /\ at + 32 > Len(octets) THEN sums ELSE ZstdLanes(octets, at + 32, [i \in 1..4 |-> ZstdRound(sums[i], ZstdWord(FetchAt(octets, at + 8 * i - 7, 8)))] \o <<>>)
ZstdHashEnd(octets, at, sum) ==
  LET left == Len(octets) - at
      four == ZstdXor(sum, ZstdTimes(ZstdWord(FetchAt(octets, at + 1, 4)), 1))
  IN IF BNLimb(sum, 1) >= 0 /\ left = 0 THEN sum ELSE IF left >= 8 THEN ZstdHashEnd(octets, at + 8, ZstdPlus(ZstdTimes(ZstdTurn(ZstdXor(sum, ZstdRound(<<>>, ZstdWord(FetchAt(octets, at + 1, 8)))), 27), 1), ZstdPrimes[4]))
     ELSE IF left >= 4 THEN ZstdHashEnd(octets, at + 4, ZstdPlus(ZstdTimes(ZstdTurn(four, 23), 2), ZstdPrimes[3]))
     ELSE ZstdHashEnd(octets, at + 1, ZstdTimes(ZstdTurn(ZstdXor(sum, ZstdTimes(BNFromInt(octets[at + 1]), 5)), 11), 1))
\* The four low octets of the hash, as frames have it.
ZstdHash(octets) ==
  LET size == Len(octets)
      sums == ZstdLanes(octets, 0, <<ZstdPlus(ZstdPrimes[1], ZstdPrimes[2]), ZstdPrimes[2], <<>>, BNSub(BNPow2(64), ZstdPrimes[1])>>)
      Joined(sum, i) == ZstdPlus(ZstdTimes(ZstdXor(sum, ZstdRound(<<>>, sums[i])), 1), ZstdPrimes[4])
      turned == ZstdPlus(ZstdPlus(ZstdTurn(sums[1], 1), ZstdTurn(sums[2], 7)), ZstdPlus(ZstdTurn(sums[3], 12), ZstdTurn(sums[4], 18)))
      start == IF size < 32 THEN ZstdPrimes[5] ELSE WebFold(Joined, turned, <<1, 2, 3, 4>>)
      ended == ZstdHashEnd(octets, 32 * (size \div 32), ZstdPlus(start, BNFromInt(size)))
      one == ZstdTimes(ZstdXor(ended, BNShiftRight(ended, 33)), 2)
      two == ZstdTimes(ZstdXor(one, BNShiftRight(one, 29)), 3)
  IN BigNatBytes(BNLowBits(ZstdXor(two, BNShiftRight(two, 32)), 32), 4)

\* Bits that are read from the end of a stream to its start, which comes after the first octets of the block. There are zeros before the start.
ZstdBack(octets, from, at, count) ==
  IF at >= count THEN PackBits(octets, 8 * from + at - count, count) ELSE IF at <= 0 THEN 0 ELSE PackBits(octets, 8 * from, at) * PackPowers[count - at]
\* The bits of a stream before the mark at its end, or -1.
ZstdTop(octets, from, to) == IF to <= from THEN 0 - 1 ELSE IF octets[to] = 0 THEN 0 - 1 ELSE 8 * (to - from - 1) + ZstdLog(octets[to])

\* The counts of a table's symbols, as [norm, log, end], or Empty.
ZstdCounts(octets, from, most) ==
  LET log == PackBits(octets, 8 * from, 4) + 5 IN
  IF log > 15 THEN Empty ELSE ZstdCountsFrom(octets, from, log, most + 1, [at |-> 8 * from + 4, left |-> PackPowers[log] + 1, bound |-> PackPowers[log], size |-> log + 1, norm |-> <<>>, isZero |-> FALSE])
ZstdCountsFrom(octets, from, log, limit, r) ==
  LET zeros == PackBits(octets, r.at, 2)
      filled == r.norm \o Repeat(0, zeros)
      top == 2 * r.bound - 1 - r.left
      low == PackBits(octets, r.at, r.size - 1)
      wide == PackBits(octets, r.at, r.size)
      isLow == low < top
      count == (IF isLow THEN low ELSE IF wide >= r.bound THEN wide - top ELSE wide) - 1
      left == r.left - (IF count < 0 THEN 1 ELSE count)
      at == r.at + r.size - (IF isLow THEN 1 ELSE 0)
      size == IF left < r.bound THEN ZstdLog(left) + 1 ELSE r.size
      norm == Append(r.norm, count)
      end == (at + 7) \div 8
  IN IF r.isZero THEN (IF Len(filled) >= limit THEN Empty ELSE ZstdCountsFrom(octets, from, log, limit, [r EXCEPT !.norm = filled, !.at = @ + 2, !.isZero = zeros = 3]))
     ELSE IF left <= 1 THEN (IF left # 1 \/ end > Len(octets) THEN Empty ELSE [norm |-> norm, log |-> log, end |-> end])
     ELSE IF Len(norm) >= limit THEN Empty ELSE ZstdCountsFrom(octets, from, log, limit, [at |-> at, left |-> left, bound |-> PackPowers[size - 1], size |-> size, norm |-> norm, isZero |-> count = 0])
\* The cells of a table, <<next, bits, symbol>>: a state's symbol, and the bits to add to next for the state after it.
ZstdCells(norm, log) ==
  LET size == PackPowers[log]
      places == [i \in DOMAIN norm |-> i] \o <<>>
      rare == SelectSeq(places, LAMBDA i : norm[i] < 0)
      high == size - Len(rare)
      Place(acc, symbol) == [cells |-> [acc.cells EXCEPT ![acc.at + 1] = symbol], at |-> ZstdNextCell(acc.at, size, high)]
      Row(acc, symbol) ==
        LET next == acc.next[symbol + 1]
            bits == log - ZstdLog(next)
        IN [rows |-> Append(acc.rows, <<next * PackPowers[bits] - size, bits, symbol>>), next |-> [acc.next EXCEPT ![symbol + 1] = @ + 1]]
      cells == WebFold(Place, [cells |-> [i \in 1..size |-> IF i > high THEN rare[size + 1 - i] - 1 ELSE 0] \o <<>>, at |-> 0], ConcatMap(places, LAMBDA i : IF norm[i] > 0 THEN Repeat(i - 1, norm[i]) ELSE <<>>)).cells
  IN WebFold(Row, [rows |-> <<>>, next |-> [i \in DOMAIN norm |-> IF norm[i] < 0 THEN 1 ELSE norm[i]] \o <<>>], cells).rows
ZstdNextCell(at, size, high) == LET next == (at + size \div 2 + size \div 8 + 3) % size IN IF next >= high THEN ZstdNextCell(next, size, high) ELSE next
ZstdTable(norm, log) == [log |-> log, rows |-> ZstdCells(norm, log)]

ZstdLengthBases == <<0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536>>
ZstdLengthExtras == (Repeat(0, 16) \o <<>>) \o <<1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16>>
ZstdMatchBases == ([i \in 1..32 |-> i + 2] \o <<>>) \o <<35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539>>
ZstdMatchExtras == (Repeat(0, 32) \o <<>>) \o <<1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16>>
ZstdRare(count) == Repeat(0 - 1, count) \o <<>>
ZstdLengthTable == ZstdTable(<<4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1>> \o ZstdRare(4), 6)
ZstdMatchTable == ZstdTable(<<1, 4, 3, 2, 2, 2, 2, 2, 2>> \o Repeat(1, 37) \o ZstdRare(7), 6)
ZstdOffsetTable == ZstdTable(<<1, 1, 1, 1, 1, 1, 2, 2, 2>> \o Repeat(1, 15) \o ZstdRare(5), 5)

\* The weights of a Huffman code's symbols but the last, as [weights, end], or Empty.
ZstdWeights(octets, from, to) ==
  LET first == octets[from + 1]
      count == first - 127
      size == (count + 1) \div 2
      packed == SubSeq(octets, from + 2, from + 1 + first)
      counts == ZstdCounts(packed, 0, 255)
      cells == ZstdCells(counts.norm, counts.log)
      top == ZstdTop(packed, counts.end, first)
      start == [at |-> top - 2 * counts.log, one |-> ZstdBack(packed, counts.end, top, counts.log), two |-> ZstdBack(packed, counts.end, top - counts.log, counts.log), acc |-> <<>>]
      weights == ZstdWeightsFrom(packed, counts.end, cells, start)
      Nibble(i) == LET octet == octets[from + 1 + ((i + 1) \div 2)] IN IF i % 2 = 1 THEN octet \div 16 ELSE octet % 16
  IN IF from >= to THEN Empty
     ELSE IF first >= 128 THEN (IF from + size + 1 > to THEN Empty ELSE [weights |-> [i \in 1..count |-> Nibble(i)] \o <<>>, end |-> from + 1 + size])
     ELSE IF from + 1 + first > to THEN Empty ELSE IF counts = Empty THEN Empty ELSE IF counts.log > 6 \/ top < 2 * counts.log THEN Empty
     ELSE IF weights = Empty THEN Empty ELSE [weights |-> weights, end |-> from + 1 + first]
\* Two states take turns, until the bits don't reach for the next one.
ZstdWeightsFrom(octets, from, cells, r) ==
  LET row == cells[r.one + 1]
      acc == Append(r.acc, row[3])
  IN IF Len(r.acc) > 253 THEN Empty ELSE IF r.at < row[2] THEN Append(acc, cells[r.two + 1][3])
     ELSE ZstdWeightsFrom(octets, from, cells, [at |-> r.at - row[2], one |-> r.two, two |-> row[1] + ZstdBack(octets, from, r.at, row[2]), acc |-> acc])
\* A Huffman code as [log, cells], where a cell has 16 times the symbol of the next bits and the size of its code, or Empty.
ZstdTree(weights) ==
  LET total == WebFold(LAMBDA sum, weight : sum + PackPowers[weight] \div 2, 0, weights)
      log == ZstdLog(total) + 1
      rest == PackPowers[log] - total
      all == Append(weights, ZstdLog(rest) + 1)
      places == [i \in DOMAIN all |-> i] \o <<>>
      ones == Len(SelectSeq(all, LAMBDA weight : weight = 1))
      Row(weight) == LET mine == SelectSeq(places, LAMBDA i : all[i] = weight) IN ConcatMap(mine, LAMBDA i : Repeat(16 * (i - 1) + log + 1 - weight, PackPowers[weight - 1]))
  IN IF \E i \in DOMAIN weights : weights[i] > 12 THEN Empty ELSE IF total = 0 THEN Empty ELSE IF log > 12 THEN Empty ELSE IF PackPowers[ZstdLog(rest)] # rest \/ ones < 2 \/ ones % 2 = 1 THEN Empty
     ELSE [log |-> log, cells |-> ConcatMap([i \in 1..log |-> i] \o <<>>, Row)]
\* The octets of a stream of a Huffman code after those of acc, or Empty.
ZstdDecode(octets, from, to, tree, count, acc) == LET top == ZstdTop(octets, from, to) IN IF acc = Empty \/ top < 0 THEN Empty ELSE ZstdDecodeFrom(octets, from, top, tree, count, acc)
\* Deviation from zstd: its fast path takes a stream that doesn't end with its last symbol, which RFC 8878 (section 4.2.2) calls corrupted.
ZstdDecodeFrom(octets, from, at, tree, left, acc) ==
  LET cell == tree.cells[ZstdBack(octets, from, at, tree.log) + 1] IN
  IF Len(acc.chunk) >= 0 /\ left = 0 THEN (IF at = 0 THEN acc ELSE Empty) ELSE IF at < 0 THEN Empty ELSE ZstdDecodeFrom(octets, from, at - (cell % 16), tree, left - 1, ChunkAppend(acc, cell \div 16))
ZstdDecodeAll(octets, from, to, tree, size, isSingle) ==
  LET Size(i) == octets[from + 2 * i - 1] + 256 * octets[from + 2 * i]
      part == (size + 3) \div 4
      one == from + 6 + Size(1)
      two == one + Size(2)
      three == two + Size(3)
      first == ZstdDecode(octets, from + 6, one, tree, part, NoChunks)
      second == ZstdDecode(octets, one, two, tree, part, first)
      third == ZstdDecode(octets, two, three, tree, part, second)
  IN IF isSingle THEN ZstdDecode(octets, from, to, tree, size, NoChunks) ELSE IF to - from < 10 THEN Empty ELSE IF three > to THEN Empty ELSE ZstdDecode(octets, three, to, tree, size - 3 * part, third)

ZstdBadBlock(fault) == [fault |-> fault]
\* The literals of a block, as [fault, literals, end, tree, isInPlace]: room is what the output may take, and most a block's limit.
ZstdLiterals(tree, octets, room, most, isWhole) ==
  LET kind == octets[1] % 4
      form == (octets[1] \div 4) % 4
      head == IF kind >= 2 THEN (IF form < 2 THEN 3 ELSE form + 2) ELSE CASE form = 1 -> 2 [] form = 3 -> 3 [] OTHER -> 1
      size == IF kind >= 2 THEN PackBits(octets, 4, CASE form < 2 -> 10 [] form = 2 -> 14 [] OTHER -> 18) ELSE IF head = 1 THEN octets[1] \div 8 ELSE PackBits(octets, 4, 8 * head - 4)
      packed == CASE form < 2 -> PackBits(octets, 14, 10) [] form = 2 -> PackBits(octets, 18, 14) [] OTHER -> PackBits(octets, 22, 18)
      end == CASE kind = 0 -> head + size [] kind = 1 -> head + 1 [] OTHER -> head + packed
      least == CASE kind = 0 -> head [] kind = 1 -> head + 1 [] OTHER -> 5
      weights == ZstdWeights(octets, head, end)
      made == IF kind = 3 THEN tree ELSE IF weights = Empty THEN Empty ELSE IF weights.end >= end THEN Empty ELSE ZstdTree(weights.weights)
      from == IF kind = 3 THEN head ELSE weights.end
      read == IF made = Empty THEN Empty ELSE ZstdDecodeAll(octets, from, end, made, size, form = 0)
      isInPlace == isWhole /\ room > most + size + 64 /\ (kind # 0 \/ end + 32 > Len(octets))
      Good(literals, now) == [fault |-> "", literals |-> literals, size |-> size, end |-> end, tree |-> now, isInPlace |-> isInPlace]
  IN IF Len(octets) < 2 THEN ZstdBadBlock("corruption_detected") ELSE IF kind = 3 /\ tree = Absent THEN ZstdBadBlock("dictionary_corrupted") ELSE IF Len(octets) < least \/ size > most THEN ZstdBadBlock("corruption_detected")
     ELSE IF kind >= 2 /\ form # 0 /\ size < 6 THEN ZstdBadBlock("literals_headerWrong") ELSE IF kind >= 2 /\ end > Len(octets) THEN ZstdBadBlock("corruption_detected")
     ELSE IF size > room THEN ZstdBadBlock("dstSize_tooSmall") ELSE IF end > Len(octets) THEN ZstdBadBlock("corruption_detected")
     ELSE IF kind = 0 THEN Good(SubSeq(octets, head + 1, end), tree) ELSE IF kind = 1 THEN Good(Repeat(octets[end], size), tree) ELSE IF read = Empty THEN ZstdBadBlock("corruption_detected") ELSE Good(ChunkValues(read), made)
\* A table for a kind of code, as [table, end], or Empty.
ZstdTableAt(octets, from, kind, before, usual, most, log) ==
  LET counts == ZstdCounts(octets, from, most) IN
  CASE kind = 0 -> [table |-> usual, end |-> from]
    [] kind = 1 -> IF from >= Len(octets) THEN Empty ELSE IF octets[from + 1] > most THEN Empty ELSE [table |-> [log |-> 0, rows |-> <<<<0, 0, octets[from + 1]>>>>], end |-> from + 1]
    [] kind = 2 -> IF counts = Empty THEN Empty ELSE IF counts.log > log THEN Empty ELSE [table |-> ZstdTable(counts.norm, counts.log), end |-> counts.end]
    [] OTHER -> IF before = Absent THEN Empty ELSE [table |-> before, end |-> from]
\* Runs a compressed block for the decoder: its literals, then its sequences, each some literals and a copy of earlier octets.
ZstdBlock(z, octets, room) ==
  LET most == z.frame.most
      literals == ZstdLiterals(z.tree, octets, room, most, z.isWhole)
      from == literals.end
      left == Len(octets) - from
      first == octets[from + 1]
      isShort == left < (IF first = 255 THEN 3 ELSE IF first > 127 THEN 2 ELSE 1)
      count == IF first = 255 THEN octets[from + 2] + 256 * octets[from + 3] + 32512 ELSE IF first > 127 THEN 256 * (first - 128) + octets[from + 2] ELSE first
      at == from + (IF first = 255 THEN 3 ELSE IF first > 127 THEN 2 ELSE 1)
      kinds == octets[at + 1]
      lengths == ZstdTableAt(octets, at + 1, kinds \div 64, z.lengths, ZstdLengthTable, 35, 9)
      offsets == ZstdTableAt(octets, lengths.end, (kinds \div 16) % 4, z.offsets, ZstdOffsetTable, 31, 8)
      matches == ZstdTableAt(octets, offsets.end, (kinds \div 4) % 4, z.matches, ZstdMatchTable, 52, 9)
      isBad == IF lengths = Empty THEN TRUE ELSE IF offsets = Empty THEN TRUE ELSE matches = Empty
      top == ZstdTop(octets, matches.end, Len(octets))
      seen == [octets |-> octets, from |-> matches.end, lengths |-> lengths.table, offsets |-> offsets.table, matches |-> matches.table, literals |-> literals.literals, size |-> literals.size, end |-> z.out.size + (IF literals.isInPlace THEN most + 32 ELSE room)]
      two == top - seen.lengths.log
      three == two - seen.offsets.log
      ran == ZstdSequences(seen, [at |-> three - seen.matches.log, length |-> ZstdBack(octets, seen.from, top, seen.lengths.log), offset |-> ZstdBack(octets, seen.from, two, seen.offsets.log), match |-> ZstdBack(octets, seen.from, three, seen.matches.log),
                                      recent |-> z.recent, used |-> 0, out |-> z.out], count)
  IN IF literals.fault # "" THEN [z EXCEPT !.fault = literals.fault] ELSE IF left < 1 THEN [z EXCEPT !.fault = "srcSize_wrong"] ELSE IF isShort THEN [z EXCEPT !.fault = "srcSize_wrong"]
     ELSE IF count = 0 THEN (IF at # Len(octets) THEN [z EXCEPT !.fault = "corruption_detected"] ELSE [z EXCEPT !.tree = literals.tree, !.out = HeapAppendFrom(@, literals.literals, 1)])
     ELSE IF at >= Len(octets) THEN [z EXCEPT !.fault = "srcSize_wrong"] ELSE IF kinds % 4 # 0 THEN [z EXCEPT !.fault = "corruption_detected"] ELSE IF isBad THEN [z EXCEPT !.fault = "corruption_detected"]
     ELSE IF room = 0 THEN [z EXCEPT !.fault = "dstSize_tooSmall"] ELSE IF top < 0 THEN [z EXCEPT !.fault = "corruption_detected"] ELSE IF ran.fault # "" THEN [z EXCEPT !.fault = ran.fault]
     ELSE [z EXCEPT !.tree = literals.tree, !.lengths = lengths.table, !.offsets = offsets.table, !.matches = matches.table, !.recent = ran.recent, !.out = ran.out]
ZstdSequences(b, r, left) ==
  LET length == b.lengths.rows[r.length + 1]
      offset == b.offsets.rows[r.offset + 1]
      match == b.matches.rows[r.match + 1]
      wide == offset[3]
      read == ZstdBack(b.octets, b.from, r.at, wide)
      far == IF wide > 27 THEN 536870912 ELSE PackPowers[wide] - 3 + read
      pick == (IF wide = 0 THEN 1 ELSE 2 + read) + (IF length[3] = 0 THEN 1 ELSE 0)
      distance == IF wide > 1 THEN far ELSE IF pick = 4 THEN r.recent[1] - 1 ELSE r.recent[pick]
      recent == IF wide > 1 \/ pick > 2 THEN <<distance, r.recent[1], r.recent[2]>> ELSE IF pick = 2 THEN <<distance, r.recent[1], r.recent[3]>> ELSE r.recent
      two == r.at - wide
      copied == ZstdMatchBases[match[3] + 1] + ZstdBack(b.octets, b.from, two, ZstdMatchExtras[match[3] + 1])
      three == two - ZstdMatchExtras[match[3] + 1]
      count == ZstdLengthBases[length[3] + 1] + ZstdBack(b.octets, b.from, three, ZstdLengthExtras[length[3] + 1])
      four == three - ZstdLengthExtras[length[3] + 1]
      five == four - length[2]
      six == five - match[2]
      out == PackCopy(HeapAppendFrom(r.out, SubSeq(b.literals, r.used + 1, r.used + count), 1), distance, copied)
      next == [at |-> six - offset[2], length |-> length[1] + ZstdBack(b.octets, b.from, four, length[2]), match |-> match[1] + ZstdBack(b.octets, b.from, five, match[2]), offset |-> offset[1] + ZstdBack(b.octets, b.from, six, offset[2]),
               recent |-> recent, used |-> r.used + count, out |-> out]
  IN IF r.out.size >= 0 /\ left = 0 THEN
       (IF r.at # 0 THEN ZstdBadBlock("corruption_detected") ELSE IF b.size - r.used > b.end - r.out.size THEN ZstdBadBlock("dstSize_tooSmall")
        ELSE [fault |-> "", recent |-> r.recent, out |-> HeapAppendFrom(r.out, SubSeq(b.literals, r.used + 1, b.size), 1)])
     ELSE IF count + copied > b.end - r.out.size THEN ZstdBadBlock("dstSize_tooSmall") ELSE IF count > b.size - r.used \/ distance = 0 \/ distance > r.out.size + count THEN ZstdBadBlock("corruption_detected")
     ELSE ZstdSequences(b, IF left = 1 THEN [next EXCEPT !.at = four, !.length = 0, !.match = 0, !.offset = 0] ELSE next, left - 1)

\* Sizes that may be past 2^31 are <<high, low>>, with 16 bits in low.
ZstdSize(octets) ==
  LET Octet(i) == IF i > Len(octets) THEN 0 ELSE octets[i]
      isFar == Octet(6) + Octet(7) + Octet(8) > 0 \/ Octet(5) > 127
  IN <<IF isFar THEN 1073741824 ELSE Octet(3) + 256 * Octet(4) + 65536 * Octet(5), Octet(1) + 256 * Octet(2)>>
ZstdSizeOf(number) == <<number \div 65536, number % 65536>>
ZstdIsOver(one, other) == one[1] > other[1] \/ (one[1] = other[1] /\ one[2] > other[2])
ZstdNear(size) == IF size[1] >= 16384 THEN 1073741824 ELSE 65536 * size[1] + size[2]
ZstdMagic == <<40, 181, 47, 253>>
\* Whether octets may start a skippable frame.
ZstdIsSkipped(octets) == \A i \in 1..ZstdLeast(Len(octets), 4) : IF i = 1 THEN octets[1] \div 16 = 5 ELSE octets[i] = <<80, 42, 77, 24>>[i]
\* A frame's header as [need, fault], with the rest once need is 0.
ZstdHeader(head) ==
  LET size == Len(head)
      isNamed == \A i \in 1..ZstdLeast(size, 4) : head[i] = ZstdMagic[i]
      flags == head[5]
      isSingle == (flags \div 32) % 2 = 1
      idSize == <<0, 1, 2, 4>>[(flags % 4) + 1]
      sizeSize == IF flags < 64 THEN (IF isSingle THEN 1 ELSE 0) ELSE <<2, 4, 8>>[flags \div 64]
      at == IF isSingle THEN 5 ELSE 6
      need == at + idSize + sizeSize
      window == head[6]
      log == 10 + (window \div 8)
      read == ZstdSize(SubSeq(head, at + idSize + 1, need))
      content == CASE sizeSize = 0 -> Absent [] sizeSize = 2 -> ZstdSizeOf(ZstdNear(read) + 256) [] OTHER -> read
      reach == IF isSingle THEN content ELSE IF log >= 19 THEN <<PackPowers[log - 16] + PackPowers[log - 19] * (window % 8), 0>> ELSE ZstdSizeOf(PackPowers[log] + PackPowers[log - 3] * (window % 8))
      Bad(fault) == [need |-> 0, fault |-> fault]
  IN IF ~isNamed /\ ~ZstdIsSkipped(head) THEN Bad("prefix_unknown") ELSE IF size < 5 THEN [need |-> 5, fault |-> ""]
     ELSE IF ~isNamed THEN (IF size < 8 THEN [need |-> 8, fault |-> ""] ELSE [need |-> 0, fault |-> "", isSkipped |-> TRUE, count |-> ZstdNear(ZstdSize(SubSeq(head, 5, 8))), id |-> <<0, 0>>, content |-> Absent, window |-> <<0, 0>>, most |-> 0, hasSum |-> FALSE])
     ELSE IF size < need THEN [need |-> need, fault |-> ""] ELSE IF (flags \div 8) % 2 = 1 THEN Bad("frameParameter_unsupported") ELSE IF ~isSingle /\ log > 31 THEN Bad("frameParameter_windowTooLarge")
     ELSE [need |-> 0, fault |-> "", isSkipped |-> FALSE, count |-> 0, id |-> ZstdSize(SubSeq(head, at + 1, at + idSize)), content |-> content, window |-> reach, most |-> ZstdLeast(ZstdNear(reach), 131072), hasSum |-> (flags \div 4) % 2 = 1]
\* Where the frame at a position ends, or 0 if the input doesn't have all of it.
ZstdFrameEnd(input, at, hasSum) ==
  LET head == input[at + 1] + 256 * input[at + 2] + 65536 * input[at + 3]
      kind == (head \div 2) % 4
      end == at + 3 + (IF kind = 1 THEN 1 ELSE head \div 8)
  IN IF at + 3 > Len(input) THEN 0 ELSE IF kind = 3 \/ end > Len(input) THEN 0 ELSE IF head % 2 = 0 THEN ZstdFrameEnd(input, end, hasSum) ELSE IF ~hasSum THEN end ELSE IF end + 4 > Len(input) THEN 0 ELSE end + 4

\* A dictionary, which has tables of its own if it starts with the magic number, or Empty.
ZstdPlain(content) == [id |-> <<0, 0>>, content |-> content, tree |-> Absent, lengths |-> Absent, offsets |-> Absent, matches |-> Absent, recent |-> <<1, 4, 8>>]
ZstdDictionary(octets) ==
  LET size == Len(octets)
      weights == ZstdWeights(octets, 8, size)
      tree == ZstdTree(weights.weights)
      offsets == ZstdTableAt(octets, weights.end, 2, Absent, Absent, 31, 8)
      matches == ZstdTableAt(octets, offsets.end, 2, Absent, Absent, 52, 9)
      lengths == ZstdTableAt(octets, matches.end, 2, Absent, Absent, 35, 9)
      end == lengths.end + 12
      recent == [i \in 1..3 |-> ZstdNear(ZstdSize(FetchAt(octets, lengths.end + 4 * i - 3, 4)))] \o <<>>
  IN IF size < 8 THEN ZstdPlain(octets) ELSE IF SubSeq(octets, 1, 4) # <<55, 164, 48, 236>> THEN ZstdPlain(octets)
     ELSE IF size = 8 THEN Empty ELSE IF weights = Empty THEN Empty ELSE IF tree = Empty THEN Empty ELSE IF offsets = Empty THEN Empty ELSE IF matches = Empty THEN Empty ELSE IF lengths = Empty THEN Empty
     ELSE IF end > size THEN Empty ELSE IF \E i \in 1..3 : recent[i] = 0 \/ recent[i] > size - end THEN Empty
     ELSE [id |-> ZstdSize(SubSeq(octets, 5, 8)), content |-> SubSeq(octets, end + 1, size), tree |-> tree, lengths |-> lengths.table, offsets |-> offsets.table, matches |-> matches.table, recent |-> recent]

\* The decoder. Its part says what it does with the input next, and stage what the next expected octets are. The frame's octets come after the
\* dictionary's in out, and given is how many of them all the program has.
ZstdNewDecoder(dictionary, window) ==
  [part |-> "header", stage |-> "start", head |-> <<>>, frame |-> Absent, expected |-> 5, held |-> <<>>, skipped |-> 0, isLast |-> FALSE, kind |-> 0, count |-> 0, dictionary |-> dictionary, window |-> window, isWhole |-> FALSE,
   out |-> PackHeap(<<>>), base |-> 0, given |-> 0, place |-> 0, sizes |-> <<0, 0>>, tree |-> Absent, lengths |-> Absent, offsets |-> Absent, matches |-> Absent, recent |-> <<1, 4, 8>>, isHostage |-> FALSE, idle |-> 0, fault |-> ""]
ZstdEndFrame(z) ==
  IF z.frame.content # Absent /\ z.frame.content # ZstdSizeOf(z.out.size - z.base) THEN [z EXCEPT !.fault = "corruption_detected"]
  ELSE IF z.frame.hasSum THEN [z EXCEPT !.stage = "sum", !.expected = 4] ELSE [z EXCEPT !.stage = "start", !.expected = 0]
\* Takes the expected octets.
ZstdContinue(z, octets, room) ==
  LET head == octets[1] + 256 * octets[2] + 65536 * octets[3]
      kind == (head \div 2) % 4
      size == IF kind = 1 THEN 1 ELSE head \div 8
      named == [z EXCEPT !.isLast = head % 2 = 1, !.kind = kind, !.count = head \div 8, !.stage = "block", !.expected = size]
      isOver == (IF z.kind = 1 THEN z.count ELSE Len(octets)) > room
      done == CASE z.kind = 2 -> ZstdBlock(z, octets, room) [] isOver -> [z EXCEPT !.fault = "dstSize_tooSmall"] [] z.kind = 1 -> [z EXCEPT !.out = HeapAppendFrom(@, Repeat(octets[1], z.count), 1)] [] OTHER -> [z EXCEPT !.out = HeapAppendFrom(@, octets, 1)]
      left == IF z.kind = 0 THEN z.expected - Len(octets) ELSE 0
      sum == ZstdHash([i \in 1..(z.out.size - z.base) |-> HeapGet(z.out, z.base + i)] \o <<>>)
  IN CASE z.stage = "head" ->
            (IF kind = 3 \/ size > z.frame.most THEN [z EXCEPT !.fault = "corruption_detected"] ELSE IF size > 0 THEN named ELSE IF kind # 0 THEN [z EXCEPT !.fault = "corruption_detected"] ELSE IF named.isLast THEN ZstdEndFrame(named) ELSE z)
       [] z.stage = "block" ->
            (IF done.fault # "" THEN done ELSE IF done.out.size - z.out.size > z.frame.most THEN [done EXCEPT !.fault = "corruption_detected"] ELSE IF left > 0 THEN [done EXCEPT !.expected = left]
             ELSE IF z.isLast THEN ZstdEndFrame(done) ELSE [done EXCEPT !.stage = "head", !.expected = 3])
       [] z.stage = "sum" -> IF sum # octets THEN [z EXCEPT !.fault = "checksum_wrong"] ELSE [z EXCEPT !.stage = "start", !.expected = 0]
\* The start of a frame, once all of its header is there.
ZstdBegin(z, frame, isWhole) ==
  LET dictionary == z.dictionary
      size == Len(dictionary.content)
      window == IF ZstdIsOver(<<0, 1024>>, frame.window) THEN <<0, 1024>> ELSE frame.window
      wide == ZstdNear(window) + 2 * frame.most + 64
      needs == <<IF frame.most > 4 THEN frame.most ELSE 4, IF frame.content = Absent THEN wide ELSE ZstdLeast(ZstdNear(frame.content), wide)>>
  IN IF frame.isSkipped THEN [z EXCEPT !.frame = frame, !.stage = "skip", !.expected = frame.count, !.part = "read"]
     ELSE IF frame.id # <<0, 0>> /\ frame.id # dictionary.id THEN [z EXCEPT !.fault = "dictionary_wrong"] ELSE IF ~isWhole /\ ZstdIsOver(window, z.window) THEN [z EXCEPT !.fault = "frameParameter_windowTooLarge"]
     ELSE [z EXCEPT !.frame = frame, !.stage = "head", !.expected = 3, !.part = "read", !.isWhole = isWhole, !.out = PackHeap(dictionary.content), !.base = size, !.given = size, !.sizes = IF @[1] < needs[1] \/ @[2] < needs[2] THEN needs ELSE @,
            !.tree = dictionary.tree, !.lengths = dictionary.lengths, !.offsets = dictionary.offsets, !.matches = dictionary.matches, !.recent = dictionary.recent]
\* Runs the decoder on a call's input from a start, with r the decoder z, the octets at that it took, the room and what it gave as out.
ZstdRun(r, input, start) ==
  LET z == r.z
      left == Len(input) - r.at
      frame == ZstdHeader(z.head)
      loads == ZstdLeast(frame.need - Len(z.head), left)
      head == z.head \o SubSeq(input, r.at + 1, r.at + loads)
      isWhole == r.at - start = Len(z.head) /\ (IF frame.isSkipped \/ frame.content = Absent THEN FALSE ELSE ~ZstdIsOver(frame.content, ZstdSizeOf(r.room)) /\ ZstdFrameEnd(input, r.at, frame.hasSum) # 0)
      skips == ZstdLeast(z.expected - z.skipped, left)
      wants == IF z.stage = "block" /\ z.kind = 0 THEN ZstdLeast(IF left > 1 THEN left ELSE 1, z.expected) ELSE z.expected - Len(z.held)
      takes == ZstdLeast(wants, left)
      octets == z.held \o SubSeq(input, r.at + 1, r.at + takes)
      room == IF z.isWhole THEN r.room ELSE z.sizes[2] - z.place
      did == ZstdContinue(z, octets, room)
      next == [did EXCEPT !.held = <<>>, !.part = IF did.out.size > z.out.size THEN "flush" ELSE "read"]
      count == ZstdLeast(z.out.size - z.given, r.room)
      place == IF z.isWhole THEN z.place ELSE z.place + count
      isFull == (z.frame.content = Absent \/ ZstdIsOver(z.frame.content, ZstdSizeOf(z.sizes[2]))) /\ place + z.frame.most > z.sizes[2]
      given == [z EXCEPT !.given = @ + count, !.place = place]
      isGiven == count = z.out.size - z.given
      Stop(now, at) == [r EXCEPT !.z = now, !.at = at, !.isStopped = TRUE]
      Go(now, at) == ZstdRun([r EXCEPT !.z = now, !.at = at], input, start)
  IN IF r.isStopped \/ z.fault # "" THEN r
     ELSE CASE z.part = "header" ->
                 (IF frame.fault # "" THEN Stop([z EXCEPT !.fault = frame.fault], r.at)
                  ELSE IF frame.need = 0 THEN Go(ZstdBegin(z, frame, isWhole), r.at)
                  ELSE IF loads = frame.need - Len(z.head) THEN Go([z EXCEPT !.head = head], r.at + loads)
                  ELSE [Stop([z EXCEPT !.head = head, !.fault = ZstdHeader(head).fault], r.at + loads) EXCEPT !.isShort = TRUE])
            [] z.part = "read" ->
                 (IF z.stage = "skip" /\ skips < z.expected - z.skipped THEN Stop([z EXCEPT !.skipped = @ + skips], r.at + skips)
                  ELSE IF z.stage = "skip" THEN Go([z EXCEPT !.skipped = 0, !.stage = "start", !.expected = 0], r.at + skips)
                  ELSE IF z.expected = 0 THEN Stop([z EXCEPT !.part = "header", !.head = <<>>, !.place = 0], r.at)
                  ELSE IF takes < wants THEN Stop([z EXCEPT !.held = octets], r.at + takes) ELSE Go(next, r.at + takes))
            [] z.part = "flush" ->
                 LET now == [r EXCEPT !.z = IF isGiven THEN [given EXCEPT !.part = "read", !.place = IF isFull THEN 0 ELSE @] ELSE given, !.room = @ - count, !.out = @ \o ([i \in 1..count |-> HeapGet(z.out, z.given + i)] \o <<>>)]
                 IN IF isGiven THEN ZstdRun(now, input, start) ELSE [now EXCEPT !.isStopped = TRUE]
\* A call of the decoder, with isDone as it says that a frame is over. It holds back the frame's last octet until the program has all of its output.
ZstdCall(z, input, start, room) ==
  LET ran == ZstdRun([z |-> IF z.part = "header" /\ z.head = <<>> THEN [z EXCEPT !.isHostage = FALSE] ELSE z, at |-> start, room |-> room, out |-> <<>>, isStopped |-> FALSE, isShort |-> FALSE], input, start)
      now == ran.z
      isIdle == ran.at = start /\ ran.out = <<>>
      idle == IF isIdle THEN now.idle + 1 ELSE 0
      isLost == idle >= 16 /\ (ran.room = 0 \/ ran.at = Len(input))
      counted == [now EXCEPT !.idle = idle, !.fault = IF ~isLost THEN @ ELSE IF ran.room = 0 THEN "noForwardProgress_destFull" ELSE "noForwardProgress_inputEmpty"]
      Give(it, at, isDone) == [z |-> it, at |-> at, room |-> ran.room, out |-> ran.out, isDone |-> isDone]
  IN IF now.fault # "" \/ ran.isShort THEN Give(now, ran.at, FALSE) ELSE IF counted.fault # "" \/ now.expected # 0 THEN Give(counted, ran.at, FALSE)
     ELSE IF now.given < now.out.size THEN (IF now.isHostage THEN Give(counted, ran.at, FALSE) ELSE Give([counted EXCEPT !.isHostage = TRUE], ran.at - 1, FALSE))
     ELSE IF ~now.isHostage THEN Give(counted, ran.at, TRUE) ELSE IF ran.at >= Len(input) THEN Give([counted EXCEPT !.part = "read"], ran.at, FALSE) ELSE Give(counted, ran.at + 1, TRUE)

\* The binding's part of decoding: several frames, and what comes after them.
ZstdJunk(number) == [text |-> N("Trailing junk found after the end of the compressed stream"), code |-> N("ERR_TRAILING_JUNK_AFTER_STREAM_END"), number |-> number]
ZstdDecoderStream(zlib) ==
  LET window == IF 100 \notin DOMAIN zlib.params THEN 0 ELSE zlib.params[100] IN
  [z |-> ZstdNewDecoder(ZstdDictionary(zlib.dictionary), IF window = 0 THEN <<2048, 1>> ELSE ZstdSizeOf(PackPowers[ZstdLeast(window, 30)])), isDone |-> FALSE, isAfter |-> FALSE, prefix |-> <<>>, isIgnoring |-> FALSE, error |-> Absent]
ZstdFrames(t, input, at, room, out) ==
  LET isAfter == t.isDone \/ t.isAfter
      before == IF t.isDone THEN <<>> ELSE t.prefix
      prefix == IF isAfter THEN before \o SubSeq(input, at + 1, at + ZstdLeast(4 - Len(before), Len(input) - at)) ELSE before
      isFrame == (\A i \in DOMAIN prefix : prefix[i] = ZstdMagic[i]) \/ ZstdIsSkipped(prefix)
      did == ZstdCall(t.z, input, at, room)
      now == [t EXCEPT !.z = did.z, !.isDone = did.isDone, !.isAfter = isAfter /\ ~did.isDone, !.prefix = prefix, !.error = IF did.z.fault = "" THEN Absent ELSE ZstdError(did.z.fault)]
  IN IF isAfter /\ ~isFrame THEN [t |-> [t EXCEPT !.isDone = TRUE, !.isAfter = FALSE, !.isIgnoring = TRUE], at |-> at, room |-> room, out |-> out]
     ELSE IF did.isDone /\ did.at < Len(input) /\ did.room > 0 THEN ZstdFrames(now, input, did.at, did.room, out \o did.out) ELSE [t |-> now, at |-> did.at, room |-> did.room, out |-> out \o did.out]
ZstdUnpacked(zlib, input, room, flush) ==
  LET t == IF zlib.stream = Absent THEN ZstdDecoderStream(zlib) ELSE zlib.stream
      did == ZstdFrames(t, input, 0, room, <<>>)
      isIdle == t.isIgnoring \/ (t.isDone /\ input = <<>>)
      now == IF isIdle THEN [t |-> t, at |-> 0, room |-> room, out |-> <<>>] ELSE did
  IN [zlib EXCEPT !.stream = IF now.t.isIgnoring /\ zlib.rejects THEN [now.t EXCEPT !.isIgnoring = FALSE, !.error = ZstdJunk(1)] ELSE now.t, !.out = now.out, !.left = Len(input) - now.at, !.room = now.room, !.flush = flush]
ZstdUnpackFault(zlib) ==
  LET t == zlib.stream IN
  IF t.error # Absent THEN t.error ELSE IF zlib.flush # 2 \/ t.isDone \/ zlib.left # 0 \/ zlib.room = 0 THEN Absent ELSE IF t.isAfter /\ Len(t.prefix) < 4 THEN (IF zlib.rejects THEN ZstdJunk(0 - 1) ELSE Absent)
  ELSE [text |-> N("unexpected end of file"), code |-> N("Z_BUF_ERROR"), number |-> 0 - 5]

\* The encoder's codes. A Huffman code is written with weights, from the depths of its symbols.
ZstdOctets(number, count) == [i \in 1..count |-> (number \div PackPowers[8 * (i - 1)]) % 256] \o <<>>
ZstdNoBits == [octets |-> NoChunks, held |-> 0, count |-> 0]
ZstdSealed(w) == ChunkValues(PackPad(PackWrite(w, 1, 1)).octets)
\* For a table's cells, the cell of a symbol from which a state can follow: a row for each symbol, by the state.
ZstdBefore(cells, symbols) ==
  LET size == Len(cells)
      Mark(rows, i) == LET cell == cells[i] IN [rows EXCEPT ![cell[3] + 1] = [state \in 1..size |-> IF state > cell[1] /\ state <= cell[1] + PackPowers[cell[2]] THEN i ELSE @[state]] \o <<>>]
  IN WebFold(Mark, Repeat(Repeat(0, size) \o <<>>, symbols) \o <<>>, [i \in 1..size |-> i] \o <<>>)
\* Goes to the state that is before another: [w, cell], with cells numbered from 1.
ZstdStep(w, cells, before, symbol, cell) == LET from == before[symbol + 1][cell] IN [w |-> PackWrite(w, cell - 1 - cells[from][1], cells[from][2]), cell |-> from]
ZstdFirst(cells, symbol) == CHOOSE i \in DOMAIN cells : cells[i][3] = symbol /\ \A j \in 1..(i - 1) : cells[j][3] # symbol
ZstdLengthBefore == ZstdBefore(ZstdLengthTable.rows, 36)
ZstdMatchBefore == ZstdBefore(ZstdMatchTable.rows, 53)
ZstdOffsetBefore == ZstdBefore(ZstdOffsetTable.rows, 29)
\* Counts whose sum is 64 for a few symbols, where none that is there has 0.
ZstdScaled(counts) ==
  LET total == WebFold(LAMBDA sum, count : sum + count, 0, counts)
      scaled == [i \in DOMAIN counts |-> IF counts[i] = 0 THEN 0 ELSE IF 64 * counts[i] < total THEN 1 ELSE (64 * counts[i]) \div total] \o <<>>
      most == CHOOSE i \in DOMAIN scaled : \A j \in DOMAIN scaled : scaled[i] >= scaled[j]
  IN [scaled EXCEPT ![most] = @ + 64 - WebFold(LAMBDA sum, count : sum + count, 0, scaled)]
\* Writes the counts of a table of 64 cells, as ZstdCounts reads them.
ZstdPutCounts(w, norm, i, left, bound, size) ==
  LET zeros == ZstdZeros(norm, i)
      value == norm[i] + 1
      top == 2 * bound - 1 - left
      isLow == value < top
      put == PackWrite(w, IF ~isLow /\ value >= bound THEN value + top ELSE value, IF isLow THEN size - 1 ELSE size)
      next == left - norm[i]
      wide == IF next < bound THEN ZstdLog(next) + 1 ELSE size
      run == ZstdZeros(norm, i + 1)
      filled == PackWriteAll(put, (Repeat(<<3, 2>>, run \div 3) \o <<>>) \o <<<<run % 3, 2>>>>)
  IN IF next = 1 THEN put ELSE IF norm[i] = 0 THEN ZstdPutCounts(filled, norm, i + 1 + run, next, PackPowers[wide - 1], wide) ELSE ZstdPutCounts(put, norm, i + 1, next, PackPowers[wide - 1], wide)
ZstdZeros(norm, i) == IF i > Len(norm) THEN 0 ELSE IF norm[i] = 0 THEN 1 + ZstdZeros(norm, i + 1) ELSE 0
ZstdPutWeights(weights) ==
  LET size == Len(weights)
      counts == [i \in 1..13 |-> Len(SelectSeq(weights, LAMBDA weight : weight = i - 1))] \o <<>>
      norm == ZstdScaled(counts)
      cells == ZstdCells(norm, 6)
      before == ZstdBefore(cells, 13)
      Put(acc, i) == LET did == ZstdStep(acc.w, cells, before, weights[i], acc.far) IN [w |-> did.w, near |-> did.cell, far |-> acc.near]
      ran == WebFold(Put, [w |-> ZstdNoBits, near |-> ZstdFirst(cells, weights[size - 1]), far |-> ZstdFirst(cells, weights[size])], [i \in 1..(size - 2) |-> size - 1 - i] \o <<>>)
      head == ChunkValues(PackPad(ZstdPutCounts(PackWrite(ZstdNoBits, 1, 4), norm, 1, 65, 64, 7)).octets)
      packed == head \o ZstdSealed(PackWrite(PackWrite(ran.w, ran.far - 1, 6), ran.near - 1, 6))
      padded == weights \o <<0>>
  IN IF size > 2 /\ Cardinality({i \in 1..13 : counts[i] > 0}) > 1 /\ Len(packed) < 128 /\ (size > 128 \/ Len(packed) < size \div 2) THEN <<Len(packed)>> \o packed
     ELSE IF size > 128 THEN Empty ELSE <<127 + size>> \o ([i \in 1..((size + 1) \div 2) |-> 16 * padded[2 * i - 1] + padded[2 * i]] \o <<>>)
\* The literals of a block, with a Huffman code if that is shorter.
ZstdPutLiterals(literals) ==
  LET size == Len(literals)
      counts == WebFold(LAMBDA acc, octet : [acc EXCEPT ![octet + 1] = @ + 1], Repeat(0, 256) \o <<>>, literals)
      used == {i \in 1..256 : counts[i] > 0}
      last == CHOOSE i \in used : \A j \in used : i >= j
      depths == BrotliDepthsOf(counts, 11, 1)
      log == CHOOSE i \in Range(depths) : \A j \in Range(depths) : i >= j
      weights == [i \in 1..last |-> IF depths[i] = 0 THEN 0 ELSE log + 1 - depths[i]] \o <<>>
      Next(acc, weight) == LET mine == SelectSeq([i \in 1..last |-> i] \o <<>>, LAMBDA i : weights[i] = weight) IN
        [at |-> acc.at + Len(mine) * PackPowers[weight - 1], codes |-> WebFold(LAMBDA codes, k : [codes EXCEPT ![mine[k]] = <<acc.at \div PackPowers[weight - 1] + k - 1, log + 1 - weight>>], acc.codes, [k \in DOMAIN mine |-> k] \o <<>>)]
      codes == WebFold(Next, [at |-> 0, codes |-> Repeat(<<0, 0>>, last) \o <<>>], [i \in 1..log |-> i] \o <<>>).codes
      Stream(from, to) == ZstdSealed(ZstdPutCodes(ZstdNoBits, codes, literals, to, from))
      part == (size + 3) \div 4
      parts == [i \in 1..4 |-> Stream(part * (i - 1) + 1, IF i = 4 THEN size ELSE part * i)] \o <<>>
      streams == IF size < 256 THEN Stream(1, size) ELSE ConcatMap(<<1, 2, 3>>, LAMBDA i : ZstdOctets(Len(parts[i]), 2)) \o FoldLeftSeq(parts)
      head == ZstdPutWeights(SubSeq(weights, 1, last - 1))
      packed == head \o streams
      wide == IF size < 1024 THEN 10 ELSE IF size < 16384 THEN 14 ELSE 18
      form == IF size < 256 THEN 0 ELSE IF size < 1024 THEN 1 ELSE IF size < 16384 THEN 2 ELSE 3
      plain == (IF size < 32 THEN <<8 * size>> ELSE IF size < 4096 THEN ZstdOctets(16 * size + 4, 2) ELSE ZstdOctets(16 * size + 12, 3)) \o literals
  IN IF size < 32 \/ Cardinality(used) < 2 THEN plain ELSE IF head = Empty THEN plain ELSE IF Len(packed) + 5 >= size THEN plain
     ELSE ChunkValues(PackWriteAll(ZstdNoBits, <<<<2 + 4 * form, 4>>, <<size, wide>>, <<Len(packed), wide>>>>).octets) \o packed
ZstdPutCodes(w, codes, literals, i, from) == IF w.count >= 0 /\ i < from THEN w ELSE LET code == codes[literals[i] + 1] IN ZstdPutCodes(PackWrite(w, code[1], code[2]), codes, literals, i - 1, from)
\* The sequences of a block, each <<literals, copied, distance>>, with the usual tables. The last one is written first.
ZstdPutSequences(sequences) ==
  LET size == Len(sequences)
      lengths == ZstdLengthTable.rows
      matches == ZstdMatchTable.rows
      offsets == ZstdOffsetTable.rows
      Codes(one) == [length |-> PackLast(ZstdLengthBases, one[1]) - 1, match |-> PackLast(ZstdMatchBases, one[2]) - 1, offset |-> ZstdLog(one[3] + 3)]
      Extra(w, one, codes) ==
        PackWriteAll(w, <<<<one[1] - ZstdLengthBases[codes.length + 1], ZstdLengthExtras[codes.length + 1]>>, <<one[2] - ZstdMatchBases[codes.match + 1], ZstdMatchExtras[codes.match + 1]>>, <<one[3] + 3 - PackPowers[codes.offset], codes.offset>>>>)
      last == Codes(sequences[size])
      Put(acc, i) ==
        LET one == sequences[i]
            codes == Codes(one)
            offset == ZstdStep(acc.w, offsets, ZstdOffsetBefore, codes.offset, acc.offset)
            match == ZstdStep(offset.w, matches, ZstdMatchBefore, codes.match, acc.match)
            length == ZstdStep(match.w, lengths, ZstdLengthBefore, codes.length, acc.length)
        IN [w |-> Extra(length.w, one, codes), offset |-> offset.cell, match |-> match.cell, length |-> length.cell]
      start == [w |-> Extra(ZstdNoBits, sequences[size], last), offset |-> ZstdFirst(offsets, last.offset), match |-> ZstdFirst(matches, last.match), length |-> ZstdFirst(lengths, last.length)]
      ran == WebFold(Put, start, [i \in 1..(size - 1) |-> size - i] \o <<>>)
      head == IF size < 128 THEN <<size>> ELSE IF size < 32512 THEN <<128 + size \div 256, size % 256>> ELSE <<255>> \o ZstdOctets(size - 32512, 2)
  IN IF size = 0 THEN <<0>> ELSE head \o <<0>> \o ZstdSealed(PackWriteAll(ran.w, <<<<ran.match - 1, 6>>, <<ran.offset - 1, 5>>, <<ran.length - 1, 6>>>>))

\* The encoder. Its data are the dictionary's octets and the frame's, heads has the last place for each hash and links the place before each.
ZstdNewEncoder(zlib) ==
  LET dictionary == ZstdDictionary(zlib.dictionary) IN
  [isStarted |-> FALSE, isBad |-> dictionary = Empty, id |-> IF dictionary = Empty THEN <<0, 0>> ELSE dictionary.id, data |-> <<>>, base |-> 0, dictionary |-> IF dictionary = Empty \/ Len(zlib.dictionary) < 8 THEN <<>> ELSE dictionary.content, heads |-> Absent, links |-> Absent,
   pending |-> <<>>, out |-> <<>>, given |-> 0, taken |-> 0, pledged |-> zlib.pledged, window |-> 0, hasHead |-> FALSE, isLastPut |-> FALSE, isEnded |-> FALSE, isFull |-> FALSE, fault |-> ""]
ZstdOption(params, key, default) == IF key \in DOMAIN params THEN params[key] ELSE default
ZstdLevel(params) == LET level == ZstdOption(params, 100, 3) IN IF level = 0 THEN 3 ELSE IF level < 0 THEN 0 ELSE ZstdLeast(level, 22)
ZstdWindows == <<19, 19, 20, 21, 21, 21, 21, 21, 21, 22, 22, 22, 22, 22, 22, 22, 22, 23, 23, 23, 25, 26, 27>>
\* The binary logarithm of a frame's window, for the size that the program promised or Absent.
ZstdWindowFor(params, pledged) ==
  LET Upto(count) == IF pledged = Absent THEN FALSE ELSE ~NumLess(NumFromInt(count), pledged)
      asked == ZstdOption(params, 101, 0)
      window == IF asked # 0 THEN asked ELSE CASE Upto(16384) -> 14 [] Upto(131072) -> 17 [] Upto(262144) -> 18 [] OTHER -> ZstdWindows[ZstdLevel(params) + 1]
      least == IF Upto(64) THEN 6 ELSE IF Upto(1073741824) THEN ZstdLog(NumToInt(pledged) - 1) + 1 ELSE window
      fitted == ZstdLeast(window, least)
  IN IF fitted < 10 THEN 10 ELSE fitted
ZstdNumberOctets(number, count) == IF count = 0 THEN <<>> ELSE <<NumToInt(NumRem(number, NumFromInt(256)))>> \o ZstdNumberOctets(MathFloor(NumDivide(number, NumFromInt(256))), count - 1)
ZstdPutHeader(e, params) ==
  LET hasSize == e.pledged # Absent /\ ZstdOption(params, 200, 1) # 0
      IsUnder(number) == NumLess(e.pledged, StrToNum(number))
      isSingle == hasSize /\ (IF e.pledged = Absent THEN FALSE ELSE ~NumLess(NumFromInt(PackPowers[ZstdLeast(e.window, 30)]), e.pledged))
      form == IF ~hasSize THEN 0 ELSE IF IsUnder(N("256")) THEN 0 ELSE IF IsUnder(N("65792")) THEN 1 ELSE IF IsUnder(N("4294967295")) THEN 2 ELSE 3
      idForm == IF e.id = <<0, 0>> \/ ZstdOption(params, 202, 1) = 0 THEN 0 ELSE IF e.id[1] > 0 THEN 3 ELSE IF e.id[2] > 255 THEN 2 ELSE 1
      id == SubSeq(ZstdOctets(e.id[2], 2) \o ZstdOctets(e.id[1], 2), 1, <<0, 1, 2, 4>>[idForm + 1])
      size == CASE form = 0 -> IF isSingle THEN ZstdNumberOctets(e.pledged, 1) ELSE <<>> [] form = 1 -> ZstdNumberOctets(NumSub(e.pledged, NumFromInt(256)), 2) [] form = 2 -> ZstdNumberOctets(e.pledged, 4) [] form = 3 -> ZstdNumberOctets(e.pledged, 8)
  IN ZstdMagic \o <<idForm + (IF ZstdOption(params, 201, 0) # 0 THEN 4 ELSE 0) + (IF isSingle THEN 32 ELSE 0) + 64 * form>> \o (IF isSingle THEN <<>> ELSE <<8 * (e.window - 10)>>) \o id \o size
ZstdDepth(params) == LET level == ZstdLevel(params) IN IF level < 3 THEN 1 ELSE IF level < 6 THEN 2 ELSE IF level < 13 THEN 4 ELSE 8
ZstdKey(data, i) == 1 + (((HeapGet(data, i) * 2654 + HeapGet(data, i + 1) * 40503 + HeapGet(data, i + 2) * 10007 + HeapGet(data, i + 3) * 30011) % 65521) % 8192)
ZstdSame(data, one, other, count, most) == IF count = most THEN count ELSE IF HeapGet(data, one + count) # HeapGet(data, other + count) THEN count ELSE ZstdSame(data, one, other, count + 1, most)
\* The best earlier place for the octets at a position, as <<copied, distance, gain>>, from a place of its hash on.
ZstdFindBest(e, at, end, place, depth, least, best) ==
  LET count == ZstdSame(e.data, place, at, 0, ZstdLeast(end - at + 1, 65538))
      gain == 6 * count - ZstdLog(at - place) - 8
  IN IF depth = 0 \/ place < least THEN best ELSE ZstdFindBest(e, at, end, HeapGet(e.links, place), depth - 1, least, IF count >= 4 /\ gain > best[3] THEN <<count, at - place, gain>> ELSE best)
ZstdLearn(e, at, end, last) ==
  LET key == ZstdKey(e.data, at) IN
  IF e.links.size >= 0 /\ at > end THEN e ELSE IF at + 3 > last THEN ZstdLearn([e EXCEPT !.links = HeapAppend(@, 0)], at + 1, end, last)
  ELSE ZstdLearn([e EXCEPT !.links = HeapAppend(@, HeapGet(e.heads, key)), !.heads = HeapSet(@, key, at)], at + 1, end, last)
\* Splits the data from a position to an end in sequences: [e, sequences, literals].
ZstdSplit(e, params, at, end, from, sequences, literals) ==
  LET size == at - e.base
      least == IF size <= PackPowers[ZstdLeast(e.window, 30)] THEN 1 ELSE at - PackPowers[e.window]
      best == IF at + 3 > end THEN <<0, 0, 0>> ELSE ZstdFindBest(e, at, end, HeapGet(e.heads, ZstdKey(e.data, at)), ZstdDepth(params), least, <<0, 0, 0>>)
      next == at + (IF best[1] = 0 THEN 1 ELSE best[1])
      learned == ZstdLearn(e, at, next - 1, end)
  IN IF Len(literals.chunk) + Len(sequences.chunk) + e.links.size >= 0 /\ at > end THEN [e |-> e, sequences |-> ChunkValues(sequences), literals |-> ChunkValues(literals)]
     ELSE IF best[1] = 0 THEN ZstdSplit(learned, params, next, end, from, sequences, ChunkAppend(literals, HeapGet(e.data, at))) ELSE ZstdSplit(learned, params, next, end, next, ChunkAppend(sequences, <<at - from, best[1], best[2]>>), literals)
\* Adds blocks for octets to the output.
ZstdPutBlocks(e, params, octets, isLast) ==
  LET most == ZstdLeast(PackPowers[ZstdLeast(e.window, 17)], 131072)
      mine == SubSeq(octets, 1, ZstdLeast(most, Len(octets)))
      rest == SubSeq(octets, Len(mine) + 1, Len(octets))
      size == Len(mine)
      split == ZstdSplit([e EXCEPT !.data = HeapAppendFrom(@, mine, 1)], params, e.data.size + 1, e.data.size + size, e.data.size + 1, NoChunks, NoChunks)
      isRun == e.data.size > e.base /\ \A i \in 2..size : mine[i] = mine[1]
      packed == ZstdPutLiterals(split.literals) \o ZstdPutSequences(split.sequences)
      isPacked == size >= 7 /\ Len(packed) < size - (size \div 64) - 2
      HeadOf(kind, count) == ZstdOctets((IF isLast /\ rest = <<>> THEN 1 ELSE 0) + 2 * kind + 8 * count, 3)
      body == IF isRun THEN HeadOf(1, size) \o <<mine[1]>> ELSE IF isPacked THEN HeadOf(2, Len(packed)) \o packed ELSE HeadOf(0, size) \o mine
  IN IF octets = <<>> THEN e ELSE ZstdPutBlocks([split.e EXCEPT !.out = @ \o body, !.isLastPut = isLast /\ rest = <<>>], params, rest, isLast)
ZstdPut(e, params, octets, isLast) ==
  LET headed == IF e.hasHead THEN e ELSE [e EXCEPT !.hasHead = TRUE, !.out = @ \o ZstdPutHeader(e, params)]
      did == ZstdPutBlocks(headed, params, octets, isLast)
      taken == NumFromInt(did.data.size - did.base)
      sum == IF ZstdOption(params, 201, 0) = 0 THEN <<>> ELSE ZstdHash([i \in 1..(did.data.size - did.base) |-> HeapGet(did.data, did.base + i)] \o <<>>)
      isWrong == IF e.pledged = Absent THEN FALSE ELSE NumLess(e.pledged, taken) \/ (isLast /\ NumLess(taken, e.pledged))
  IN IF isWrong THEN [did EXCEPT !.fault = "srcSize_wrong"] ELSE IF ~isLast THEN did ELSE [did EXCEPT !.out = @ \o (IF did.isLastPut THEN <<>> ELSE <<1, 0, 0>>) \o sum, !.isEnded = TRUE]
\* Runs the encoder on the rest of a write's input, with r the encoder e, the octets at that it took, the room and what it gave as out.
ZstdEncode(r, params, input, flush) ==
  LET e == r.e
      left == Len(input) - r.at
      most == ZstdLeast(PackPowers[ZstdLeast(e.window, 17)], 131072)
      goal == most + (IF e.data.size > e.base \/ e.pledged = Absent THEN 0 ELSE IF e.pledged = NumFromInt(most) THEN 1 ELSE 0)
      isDirect == flush = 2 /\ e.pending = <<>> /\ r.room >= left + left \div 256 + (IF left < 131072 THEN (131072 - left) \div 2048 ELSE 0)
      loads == ZstdLeast(goal - Len(e.pending), left)
      pending == e.pending \o SubSeq(input, r.at + 1, r.at + loads)
      isWaiting == (flush = 0 /\ Len(pending) < goal) \/ (flush = 1 /\ pending = <<>>)
      did == IF isDirect THEN ZstdPut(e, params, SubSeq(input, r.at + 1, Len(input)), TRUE) ELSE ZstdPut([e EXCEPT !.pending = <<>>], params, pending, flush = 2 /\ loads = left)
      at == IF isDirect THEN Len(input) ELSE r.at + loads
      count == ZstdLeast(Len(e.out), r.room)
      given == [r EXCEPT !.e.out = SubSeq(@, count + 1, Len(@)), !.out = @ \o SubSeq(e.out, 1, count), !.room = @ - count]
  IN IF e.fault # "" THEN r ELSE IF e.out # <<>> THEN (IF count < Len(e.out) THEN given ELSE ZstdEncode(given, params, input, flush))
     ELSE IF e.isEnded THEN [r EXCEPT !.isDone = TRUE] ELSE IF ~isDirect /\ isWaiting THEN [r EXCEPT !.e.pending = pending, !.at = @ + loads] ELSE ZstdEncode([r EXCEPT !.e = did, !.at = at], params, input, flush)
ZstdStartFrame(e, params, size, flush) ==
  LET pledged == IF flush = 2 THEN NumFromInt(size) ELSE e.pledged
      learned == ZstdLearn([e EXCEPT !.data = PackHeap(e.dictionary), !.heads = PackHeap(Repeat(0, 8192)), !.links = PackHeap(<<>>)], 1, Len(e.dictionary), Len(e.dictionary))
  IN IF e.isBad THEN [e EXCEPT !.fault = "memory_allocation"]
     ELSE [learned EXCEPT !.isStarted = TRUE, !.base = Len(e.dictionary), !.pledged = pledged, !.window = ZstdWindowFor(params, pledged), !.hasHead = FALSE, !.isLastPut = FALSE, !.isEnded = FALSE]
\* A write for the binding. A pledge that the first write overrode is checked at the end.
ZstdCompressed(zlib, input, room, flush) ==
  LET e == IF zlib.stream = Absent THEN ZstdNewEncoder(zlib) ELSE zlib.stream
      started == IF e.isStarted THEN e ELSE ZstdStartFrame(e, zlib.params, Len(input), flush)
      did == ZstdEncode([e |-> started, at |-> 0, room |-> room, out |-> <<>>, isDone |-> FALSE], zlib.params, input, flush)
      taken == e.taken + did.at
      isDone == did.isDone /\ flush = 2
      isWrong == isDone /\ e.given = 0 /\ zlib.pledged # Absent /\ zlib.pledged # NumFromInt(taken)
      now == [did.e EXCEPT !.taken = taken, !.isStarted = ~isDone, !.pledged = IF isDone THEN Absent ELSE @, !.given = IF isDone THEN 1 ELSE @, !.isFull = isDone, !.fault = IF isWrong THEN "srcSize_wrong" ELSE @]
  IN IF e.isFull /\ input = <<>> THEN [zlib EXCEPT !.out = <<>>, !.left = 0, !.room = room, !.flush = flush]
     ELSE [zlib EXCEPT !.stream = now, !.out = did.out, !.left = Len(input) - did.at, !.room = did.room, !.flush = flush, !.isComplete = isDone, !.hasOutput = IF isDone THEN FALSE ELSE @ \/ did.out # <<>>]
ZstdHalfFrame == [text |-> N("Cannot reset a zstd stream with an incomplete frame; end the frame or discard the output produced so far"), code |-> N("ERR_ZLIB_INCOMPLETE_FRAME"), number |-> 60]
ZstdFault(zlib) == IF zlib.mode = "zstd decompress" THEN ZstdUnpackFault(zlib) ELSE IF zlib.stream.fault = "" THEN Absent ELSE ZstdError(zlib.stream.fault)

NodeBases_zlib_ZstdCompress == <<"Compression", "Async">>
NodeBases_zlib_ZstdDecompress == <<"Compression", "Async">>
Node_zlib_ZstdCompress_new(s, nt, a) == NodeZstdWrap(s, nt, "zstd compress")
Node_zlib_ZstdDecompress_new(s, nt, a) == NodeZstdWrap(s, nt, "zstd decompress")
NodeZstdWrap(s, nt, mode) ==
  NodeZlibWrap(s, nt, [mode |-> mode, isUnzip |-> FALSE, params |-> <<>>, dictionary |-> <<>>, pledged |-> Absent, rejects |-> FALSE, stream |-> Absent, flush |-> 0, isComplete |-> TRUE, hasOutput |-> FALSE, out |-> <<>>, left |-> 0, room |-> 0])
Node_zlib_ZstdCompress_params(s, this, a) == Ok(s, Undefined)
Node_zlib_ZstdDecompress_params(s, this, a) == Ok(s, Undefined)
\* The parameters that a context takes: those without a bound here are clamped.
ZstdIsOption(key, value) ==
  LET Within(low, high) == value = 0 \/ value \in low..high IN
  CASE key \in {100, 200, 201, 202, 400, 401, 402} -> TRUE [] key = 101 -> Within(10, 31) [] key \in {102, 103, 161} -> Within(6, 30) [] key = 104 -> Within(1, 30) [] key = 105 -> Within(3, 7) [] key = 106 -> value \in 0..131072
    [] key = 107 -> Within(1, 9) [] key = 130 -> value <= 131072 [] key = 160 -> value \in 0..2 [] key = 162 -> Within(4, 4096) [] key = 163 -> Within(1, 8) [] key = 164 -> Within(0, 25) [] OTHER -> FALSE
Node_zlib_ZstdCompress_init(s, this, a) == NodeZstdInit(s, this, a, ZstdIsOption)
Node_zlib_ZstdDecompress_init(s, this, a) == NodeZstdInit(s, this, a, LAMBDA key, value : key = 100 /\ (value = 0 \/ value \in 10..31))
NodeZstdInit(s, this, a, IsRight(_, _)) ==
  LET params == NodeZlibParams(s, a[1])
      size == Arg(a, 2)
      dictionary == IF Arg(a, 5) = Undefined THEN <<>> ELSE NodeOctets(s, a[5], NodeRaw)
      zlib == Slots(s, this).zlib
      s1 == SetSlots(s, this, [zlib |-> [zlib EXCEPT !.params = params, !.dictionary = dictionary, !.pledged = IF size = Undefined THEN Absent ELSE size.value, !.rejects = Arg(a, 6) = True], result |-> a[3], told |-> a[4]])
      Fail(text, code) == NodeThrow(NodeZlibFail(s1, this, [text |-> text, code |-> code, number |-> 0 - 1]), "Error", N("ERR_ZLIB_INITIALIZATION_FAILED"), text)
      isSafe == LET top == StrToNum(N("9007199254740991")) IN size.value = MathFloor(size.value) /\ ~NumLess(top, NumAbs(size.value))
  IN IF size # Undefined /\ ~IsNumber(size) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("pledgedSrcSize must be a number"))
     ELSE IF size # Undefined /\ ~isSafe THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), N("pledgedSrcSize must be a safe integer"))
     ELSE IF size # Undefined /\ NumLess(size.value, PosZero) THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), N("pledgedSrcSize must be non-negative"))
     ELSE IF Arg(a, 5) # Undefined /\ ~SerIsView(s, Arg(a, 5)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("dictionary must be an ArrayBufferView if provided"))
     ELSE IF zlib.mode = "zstd decompress" /\ ZstdDictionary(dictionary) = Empty THEN Fail(N("Failed to load zstd dictionary"), N("ERR_ZLIB_DICTIONARY_LOAD_FAILED"))
     ELSE IF \E key \in DOMAIN params : ~IsRight(key, params[key]) THEN Fail(N("Setting parameter failed"), N("ERR_ZSTD_PARAM_SET_FAILED")) ELSE Ok(s1, Undefined)
