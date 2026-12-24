\* Compression streams, https://compression.spec.whatwg.org, with DEFLATE (RFC 1951), zlib (RFC 1950), gzip (RFC 1952) and Brotli
\* (RFC 7932). A decoder is a record that a step takes on: at is the next bit of input, out a heap of the octets so far, and mode what
\* comes next. A step that reads past the input is taken again once there's more of it.
PackPowers == [n \in 0..30 |-> 2^n]
PackBitsNear(input, at, count) ==
  LET first == at \div 8
      Octet(i) == IF first + i <= Len(input) THEN input[first + i] ELSE 0
  IN ((Octet(1) + 256 * Octet(2) + 65536 * Octet(3)) \div PackPowers[at % 8]) % PackPowers[count]
PackBits(input, at, count) == IF count <= 16 THEN PackBitsNear(input, at, count) ELSE PackBitsNear(input, at, 16) + 65536 * PackBitsNear(input, at + 16, count - 16)
PackAlign(at) == ((at + 7) \div 8) * 8
\* A prefix code from the lengths of its symbols' codes: rows has for each length the first code and the symbols in order, and only is
\* the single symbol of a code without bits, or -1.
PackCode(lengths) ==
  LET places == [i \in DOMAIN lengths |-> i]
      most == IF lengths = <<>> THEN 0 ELSE CHOOSE n \in Range(lengths) : \A other \in Range(lengths) : n >= other
  IN [only |-> -1, rows |-> PackCodeFrom(lengths, SelectSeq(places, LAMBDA i : lengths[i] > 0), 1, most, 0, <<>>)]
PackCodeFrom(lengths, places, size, most, first, acc) ==
  IF size > most THEN acc
  ELSE LET mine == SelectSeq(places, LAMBDA i : lengths[i] = size)
           rest == SelectSeq(places, LAMBDA i : lengths[i] # size)
       IN PackCodeFrom(lengths, rest, size + 1, most, 2 * (first + Len(mine)), Append(acc, [first |-> first, symbols |-> [i \in DOMAIN mine |-> mine[i] - 1]]))
\* What is left of the space of codes of 15 bits, which is 0 for a complete code and less for one that can't be.
PackSpace(lengths) == PackSpaceFrom(lengths, 1, 32768)
PackSpaceFrom(lengths, i, space) == IF i > Len(lengths) THEN space ELSE PackSpaceFrom(lengths, i + 1, IF lengths[i] = 0 THEN space ELSE space - PackPowers[15 - lengths[i]])
\* The next symbol as [v, at], where v is -1 for a code that no symbol has.
PackSymbol(input, at, code) == IF code.only >= 0 THEN [v |-> code.only, at |-> at] ELSE PackSymbolFrom(input, at, code, 1, 0)
PackSymbolFrom(input, at, code, size, value) ==
  IF size > Len(code.rows) THEN [v |-> -1, at |-> at]
  ELSE LET next == 2 * value + PackBitsNear(input, at, 1)
           row == code.rows[size]
       IN IF next - row.first < Len(row.symbols) THEN [v |-> row.symbols[next - row.first + 1], at |-> at + 1] ELSE PackSymbolFrom(input, at + 1, code, size + 1, next)
PackBad(d, at) == [d EXCEPT !.mode = "bad", !.at = at]
BrotliBad(d, at, fault) == [d EXCEPT !.mode = "bad", !.at = at, !.fault = fault]
PackHeap(octets) == [size |-> Len(octets), pages |-> [i \in 1..((Len(octets) + HeapPageSize - 1) \div HeapPageSize) |-> FetchAt(octets, HeapPageSize * (i - 1) + 1, HeapPageSize)]]
\* Copies octets from a distance back.
PackCopy(out, distance, count) == IF out.size >= 0 /\ count = 0 THEN out ELSE PackCopy(HeapAppend(out, HeapGet(out, out.size - distance + 1)), distance, count - 1)
PackPutAll(d, octets, at, mode) == [d EXCEPT !.out = HeapAppendFrom(@, octets, 1), !.at = at, !.mode = mode]

\* Checksums, as <<high, low>> halves. A loop's condition reads what it adds up, so that each step works it out rather than the last.
PackAdler(out, i, one, two) == IF one + two >= 0 /\ i > out.size THEN <<two, one>> ELSE LET next == (one + HeapGet(out, i)) % 65521 IN PackAdler(out, i + 1, next, (two + next) % 65521)
PackCrcRow(high, low, bit) ==
  IF bit = 8 THEN <<high, low>>
  ELSE LET h == high \div 2
           l == low \div 2 + 32768 * (high % 2)
       IN IF low % 2 = 1 THEN PackCrcRow(BitwiseInt("xor", h, 60856), BitwiseInt("xor", l, 33568), bit + 1) ELSE PackCrcRow(h, l, bit + 1)
PackCrcRows == [i \in 1..256 |-> PackCrcRow(0, i - 1, 0)]
PackCrc(out, i, high, low) ==
  IF high + low >= 0 /\ i > out.size THEN <<65535 - high, 65535 - low>>
  ELSE LET row == PackCrcRows[BitwiseInt("xor", low % 256, HeapGet(out, i)) + 1]
       IN PackCrc(out, i + 1, BitwiseInt("xor", high \div 256, row[1]), BitwiseInt("xor", low \div 256 + 256 * (high % 256), row[2]))

\* DEFLATE.
PackSizeBases == <<3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258>>
PackSizeExtras == <<0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0>>
PackDistanceBases == <<1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577>>
PackDistanceExtra(symbol) == IF symbol < 4 THEN 0 ELSE symbol \div 2 - 1
PackFixedSizes == Repeat(8, 144) \o Repeat(9, 112) \o Repeat(7, 24) \o Repeat(8, 8)
PackFixed == PackCode(PackFixedSizes)
PackFixedDistances == PackCode(Repeat(5, 30))
PackSizeOrder == <<16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15>>
PackStart(format) ==
  [format |-> format, at |-> 0, mode |-> IF format = "deflate-raw" THEN "block" ELSE "head", out |-> [size |-> 0, pages |-> <<>>], isLast |-> FALSE, literals |-> <<>>, distances |-> <<>>, left |-> 0,
   window |-> 0, isLarge |-> FALSE, recent |-> <<4, 11, 15, 16>>, meta |-> Absent, insert |-> 0, copy |-> 0, isSame |-> FALSE, takesLarge |-> FALSE, shared |-> <<>>, fault |-> ""]
PackStep(d, input) ==
  LET at == d.at
      Bits(offset, count) == PackBits(input, at + offset, count)
  IN CASE d.mode = "head" /\ d.format = "deflate" ->
            LET cmf == Bits(0, 8)
                flags == Bits(8, 8)
            IN IF cmf % 16 # 8 \/ cmf \div 16 > 7 \/ (256 * cmf + flags) % 31 # 0 \/ (flags \div 32) % 2 = 1 THEN PackBad(d, at + 16) ELSE [d EXCEPT !.mode = "block", !.at = at + 16]
       [] d.mode = "head" /\ d.format = "gzip" -> PackGzipHead(d, input)
       [] d.mode = "block" ->
            LET kind == Bits(1, 2)
                next == [d EXCEPT !.isLast = Bits(0, 1) = 1, !.at = at + 3]
                start == PackAlign(at + 3)
                size == PackBits(input, start, 16)
            IN CASE kind = 0 -> IF size + PackBits(input, start + 16, 16) # 65535 THEN PackBad(d, start + 32) ELSE [next EXCEPT !.mode = "stored", !.left = size, !.at = start + 32]
                 [] kind = 1 -> [next EXCEPT !.mode = "symbols", !.literals = PackFixed, !.distances = PackFixedDistances]
                 [] kind = 2 -> PackCodes(next, input)
                 [] OTHER -> PackBad(d, at + 3)
       [] d.mode = "symbols" -> PackSymbols(d, input)
       [] d.mode = "stored" ->
            LET first == at \div 8 + 1
                count == IF Len(input) - first + 1 < d.left THEN Len(input) - first + 1 ELSE d.left
            IN IF d.left = 0 THEN [d EXCEPT !.mode = PackAfter(d)]
               ELSE IF count = 0 THEN [d EXCEPT !.at = at + 8]
               ELSE [PackPutAll(d, SubSeq(input, first, first + count - 1), at + 8 * count, "stored") EXCEPT !.left = @ - count]
       [] d.mode = "tail" -> PackTail(d, input)
       [] OTHER -> BrotliStep(d, input)
PackAfter(d) == IF d.format = "brotli" THEN "meta" ELSE IF d.isLast THEN "tail" ELSE "block"
PackSymbols(d, input) ==
  LET symbol == PackSymbol(input, d.at, d.literals)
      size == symbol.v - 256
      extra == PackSizeExtras[size]
      count == PackSizeBases[size] + PackBits(input, symbol.at, extra)
      far == PackSymbol(input, symbol.at + extra, d.distances)
      more == PackDistanceExtra(far.v)
      distance == PackDistanceBases[far.v + 1] + PackBits(input, far.at, more)
  IN CASE symbol.v < 0 \/ symbol.v > 285 -> PackBad(d, symbol.at)
       [] symbol.v < 256 -> [d EXCEPT !.out = HeapAppend(@, symbol.v), !.at = symbol.at]
       [] symbol.v = 256 -> [d EXCEPT !.mode = PackAfter(d), !.at = symbol.at]
       [] far.v < 0 \/ far.v > 29 -> PackBad(d, far.at)
       [] distance > d.out.size -> PackBad(d, far.at + more)
       [] OTHER -> [d EXCEPT !.out = PackCopy(@, distance, count), !.at = far.at + more]
\* The codes of a block with its own (§3.2.7).
PackCodes(d, input) ==
  LET literals == PackBits(input, d.at, 5) + 257
      distances == PackBits(input, d.at + 5, 5) + 1
      given == PackBits(input, d.at + 10, 4) + 4
      start == d.at + 14
      order == [i \in 1..19 |-> CHOOSE place \in 1..19 : PackSizeOrder[place] = i - 1]
      sizes == [i \in 1..19 |-> IF order[i] <= given THEN PackBits(input, start + 3 * (order[i] - 1), 3) ELSE 0]
      read == PackLengths(input, start + 3 * given, PackCode(sizes), literals + distances, <<>>)
      first == SubSeq(read.v, 1, literals)
      second == SubSeq(read.v, literals + 1, literals + distances)
      used == SelectSeq(second, LAMBDA size : size > 0)
      space == PackSpace(second)
  IN IF literals > 286 \/ distances > 30 \/ PackSpace(sizes) # 0 THEN PackBad(d, start + 3 * given)
     ELSE IF read.v = <<>> THEN PackBad(d, read.at)
     ELSE IF first[257] = 0 \/ PackSpace(first) # 0 \/ space < 0 \/ (space > 0 /\ used \notin {<<>>, <<1>>}) THEN PackBad(d, read.at)
     ELSE [d EXCEPT !.mode = "symbols", !.literals = PackCode(first), !.distances = PackCode(second), !.at = read.at]
\* The lengths of codes, or <<>> where they can't be.
PackLengths(input, at, code, total, acc) ==
  LET symbol == PackSymbol(input, at, code)
      extra == CASE symbol.v = 16 -> 2 [] symbol.v = 17 -> 3 [] OTHER -> 7
      count == PackBits(input, symbol.at, extra) + (IF symbol.v = 18 THEN 11 ELSE 3)
  IN CASE Len(acc) = total -> [v |-> acc, at |-> at]
       [] symbol.v < 0 -> [v |-> <<>>, at |-> symbol.at]
       [] symbol.v < 16 -> PackLengths(input, symbol.at, code, total, Append(acc, symbol.v))
       [] (symbol.v = 16 /\ acc = <<>>) \/ Len(acc) + count > total -> [v |-> <<>>, at |-> symbol.at + extra]
       [] OTHER -> PackLengths(input, symbol.at + extra, code, total, acc \o Repeat(IF symbol.v = 16 THEN acc[Len(acc)] ELSE 0, count))
\* The header of a gzip member (§2.3).
PackGzipHead(d, input) ==
  LET from == d.at \div 8 + 1
      Octet(i) == IF i <= Len(input) THEN input[i] ELSE 0
      flags == Octet(from + 3)
      IsSet(bit) == (flags \div bit) % 2 = 1
      extra == from + 10
      name == IF IsSet(4) THEN extra + 2 + Octet(extra) + 256 * Octet(extra + 1) ELSE extra
      comment == IF IsSet(8) THEN WebFirstOf(input, {0}, name) + 1 ELSE name
      check == IF IsSet(16) THEN WebFirstOf(input, {0}, comment) + 1 ELSE comment
      crc == PackCrc(PackHeap(SubSeq(input, from, check - 1)), 1, 65535, 65535)
      end == IF IsSet(2) THEN check + 2 ELSE check
      isWhole == end - 1 <= Len(input)
  IN CASE Len(input) - from + 1 >= 4 /\ (Octet(from) # 31 \/ Octet(from + 1) # 139 \/ Octet(from + 2) # 8 \/ flags > 31) -> PackBad(d, d.at + 32)
       [] ~isWhole -> [d EXCEPT !.at = 8 * Len(input) + 8]
       [] IsSet(2) /\ Octet(check) + 256 * Octet(check + 1) # crc[2] -> PackBad(d, 8 * (end - 1))
       [] OTHER -> [d EXCEPT !.mode = "block", !.at = 8 * (end - 1)]
PackTail(d, input) ==
  LET at == PackAlign(d.at)
      Half(offset) == PackBits(input, at + offset, 16)
      Turned(offset) == 256 * (Half(offset) % 256) + Half(offset) \div 256
      size == d.out.size
      isRight == IF d.format = "deflate" THEN <<Turned(0), Turned(16)>> = PackAdler(d.out, 1, 1, 0)
                 ELSE <<Half(16), Half(0)>> = PackCrc(d.out, 1, 65535, 65535) /\ <<Half(48), Half(32)>> = <<size \div 65536, size % 65536>>
      end == at + (IF d.format = "deflate" THEN 32 ELSE 64)
  IN IF d.format = "deflate-raw" THEN [d EXCEPT !.mode = "done", !.at = at]
     ELSE IF end > 8 * Len(input) THEN [d EXCEPT !.at = end] ELSE IF isRight THEN [d EXCEPT !.mode = "done", !.at = end] ELSE PackBad(d, end)
PackRun(d, input) ==
  LET next == PackStep(d, input) IN
  IF d.mode \in {"done", "bad"} THEN d ELSE IF next.at > 8 * Len(input) THEN d ELSE PackRun(next, input)

\* Brotli. Codes are read as [v, at], where v is Absent for one that isn't valid, with the name
\* that the reference decoder has for the fault.
BrotliCode(input, at, size) ==
  LET kind == PackBits(input, at, 2)
      count == PackBits(input, at + 2, 2) + 1
      width == CHOOSE n \in 0..30 : PackPowers[n] >= size /\ (n = 0 \/ PackPowers[n - 1] < size)
      symbols == [i \in 1..count |-> PackBits(input, at + 4 + (i - 1) * width, width)]
      end == at + 4 + count * width
      lengths == CASE count = 1 -> <<0>> [] count = 2 -> <<1, 1>> [] count = 3 -> <<1, 2, 2>> [] PackBits(input, end, 1) = 0 -> <<2, 2, 2, 2>> [] OTHER -> <<1, 2, 3, 3>>
      Size(symbol) == IF symbol \in Range(symbols) THEN lengths[CHOOSE i \in 1..count : symbols[i] = symbol] ELSE 0
      isRight == Cardinality(Range(symbols)) = count /\ \A i \in 1..count : symbols[i] < size
      inner == BrotliSizes(input, at + 2, kind + 1, Repeat(0, 18), 32, 0)
      read == BrotliLengths(input, inner.at, inner.v, size, [acc |-> <<>>, last |-> 8, repeated |-> 0, of |-> 0, space |-> 32768])
  IN IF kind = 1 THEN [v |-> IF ~isRight THEN Absent ELSE IF count = 1 THEN [only |-> symbols[1], rows |-> <<>>] ELSE PackCode([i \in 1..size |-> Size(i - 1)]), at |-> IF count = 4 THEN end + 1 ELSE end,
          fault |-> IF \E i \in 1..count : symbols[i] >= size THEN "SIMPLE_HUFFMAN_ALPHABET" ELSE "SIMPLE_HUFFMAN_SAME"]
     ELSE IF inner.v = Absent THEN inner ELSE [v |-> IF read.v = Absent THEN Absent ELSE PackCode(read.v), at |-> read.at, fault |-> "HUFFMAN_SPACE"]
BrotliSizeOrder == <<1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15>>
\* The code of the lengths of a complex prefix code (§3.5).
BrotliSizes(input, at, i, sizes, space, count) ==
  LET v == PackBits(input, at, 4)
      size == CASE v % 4 = 0 -> <<0, 2>> [] v % 4 = 2 -> <<3, 2>> [] v % 4 = 1 -> <<4, 2>> [] v % 8 = 3 -> <<2, 3>> [] v = 7 -> <<1, 4>> [] OTHER -> <<5, 4>>
      symbol == BrotliSizeOrder[i]
  IN IF i <= 18 /\ space > 0
     THEN BrotliSizes(input, at + size[2], i + 1, [sizes EXCEPT ![symbol + 1] = size[1]], IF size[1] = 0 THEN space ELSE space - 32 \div PackPowers[size[1]], IF size[1] = 0 THEN count ELSE count + 1)
     ELSE [v |-> CASE count = 1 -> [only |-> (CHOOSE place \in 1..18 : sizes[place] > 0) - 1, rows |-> <<>>] [] space = 0 -> PackCode(sizes) [] OTHER -> Absent, at |-> at, fault |-> "CL_SPACE"]
BrotliLengths(input, at, code, size, r) ==
  LET symbol == PackSymbol(input, at, code)
      extra == symbol.v - 14
      of == IF symbol.v = 16 THEN r.last ELSE 0
      old == IF r.of = of THEN r.repeated ELSE 0
      repeated == (IF old > 0 THEN (old - 2) * PackPowers[extra] ELSE 0) + PackBits(input, symbol.at, extra) + 3
      added == repeated - old
  IN CASE Len(r.acc) >= size \/ r.space = 0 -> [v |-> IF r.space = 0 THEN r.acc \o Repeat(0, size - Len(r.acc)) ELSE Absent, at |-> at]
       [] symbol.v < 0 -> [v |-> Absent, at |-> symbol.at]
       [] symbol.v < 16 ->
            BrotliLengths(input, symbol.at, code, size, [r EXCEPT !.acc = Append(@, symbol.v), !.repeated = 0, !.last = IF symbol.v = 0 THEN @ ELSE symbol.v, !.space = IF symbol.v = 0 THEN @ ELSE @ - PackPowers[15 - symbol.v]])
       [] Len(r.acc) + added > size -> [v |-> Absent, at |-> symbol.at + extra]
       [] OTHER -> BrotliLengths(input, symbol.at + extra, code, size, [r EXCEPT !.acc = @ \o Repeat(of, added), !.of = of, !.repeated = repeated, !.space = IF of = 0 THEN @ ELSE @ - added * PackPowers[15 - of]])
\* A number from 1 to 256 (§9.2).
BrotliCount(input, at) ==
  LET n == PackBits(input, at + 1, 3) IN IF PackBits(input, at, 1) = 0 THEN [v |-> 1, at |-> at + 1] ELSE [v |-> PackPowers[n] + 1 + PackBits(input, at + 4, n), at |-> at + 4 + n]
BrotliBlockBases == <<1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625>>
BrotliBlockExtras == <<2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24>>
BrotliBlockCount(input, at, code) ==
  LET symbol == PackSymbol(input, at, code) IN
  IF symbol.v < 0 THEN symbol ELSE LET extra == BrotliBlockExtras[symbol.v + 1] IN [v |-> BrotliBlockBases[symbol.v + 1] + PackBits(input, symbol.at, extra), at |-> symbol.at + extra]
\* The blocks of a category: how many types it has, the codes of types and counts, and the current block.
BrotliBlocks(input, at) ==
  LET types == BrotliCount(input, at)
      kinds == BrotliCode(input, types.at, types.v + 2)
      counts == BrotliCode(input, kinds.at, 26)
      first == BrotliBlockCount(input, counts.at, counts.v)
      blocks == [types |-> types.v, kinds |-> Absent, counts |-> Absent, left |-> 16777216, type |-> 0, before |-> 1]
  IN CASE types.v = 1 -> [v |-> blocks, at |-> types.at]
       [] kinds.v = Absent -> kinds
       [] counts.v = Absent -> counts
       [] first.v < 0 -> [v |-> Absent, at |-> first.at, fault |-> "BLOCK_SWITCH"]
       [] OTHER -> [v |-> [blocks EXCEPT !.kinds = kinds.v, !.counts = counts.v, !.left = first.v], at |-> first.at]
\* Goes on to the next block where the current one is over (§6), and takes one from what is left.
BrotliNext(input, at, blocks) ==
  LET symbol == PackSymbol(input, at, blocks.kinds)
      count == BrotliBlockCount(input, symbol.at, blocks.counts)
      type == CASE symbol.v = 0 -> blocks.before [] symbol.v = 1 -> (blocks.type + 1) % blocks.types [] OTHER -> symbol.v - 2
  IN IF blocks.left > 0 THEN [v |-> [blocks EXCEPT !.left = @ - 1], at |-> at]
     ELSE IF symbol.v < 0 \/ count.v < 0 THEN [v |-> Absent, at |-> count.at]
     ELSE [v |-> [blocks EXCEPT !.left = count.v - 1, !.before = blocks.type, !.type = type], at |-> count.at]
\* A context map (§7.3) with the number of its codes.
BrotliMap(input, at, size) ==
  LET trees == BrotliCount(input, at)
      hasRuns == PackBits(input, trees.at, 1) = 1
      runs == IF hasRuns THEN 1 + PackBits(input, trees.at + 1, 4) ELSE 0
      code == BrotliCode(input, trees.at + (IF hasRuns THEN 5 ELSE 1), trees.v + runs)
      read == BrotliMapFrom(input, code.at, code.v, runs, size, <<>>)
      isMoved == PackBits(input, read.at, 1) = 1
  IN CASE trees.v = 1 -> [v |-> Repeat(0, size), trees |-> 1, at |-> trees.at]
       [] code.v = Absent -> [v |-> Absent, trees |-> 1, at |-> code.at, fault |-> code.fault]
       [] read.v = Absent -> [v |-> Absent, trees |-> 1, at |-> read.at, fault |-> "CONTEXT_MAP_REPEAT"]
       [] OTHER -> [v |-> IF isMoved THEN BrotliUnmove(read.v, 1, [i \in 1..trees.v |-> i - 1], <<>>) ELSE read.v, trees |-> trees.v, at |-> read.at + 1]
BrotliMapFrom(input, at, code, runs, size, acc) ==
  LET symbol == PackSymbol(input, at, code)
      count == PackPowers[symbol.v] + PackBits(input, symbol.at, symbol.v)
  IN CASE Len(acc) = size -> [v |-> acc, at |-> at]
       [] symbol.v < 0 -> [v |-> Absent, at |-> symbol.at]
       [] symbol.v = 0 \/ symbol.v > runs -> BrotliMapFrom(input, symbol.at, code, runs, size, Append(acc, IF symbol.v = 0 THEN 0 ELSE symbol.v - runs))
       [] Len(acc) + count > size -> [v |-> Absent, at |-> symbol.at + symbol.v]
       [] OTHER -> BrotliMapFrom(input, symbol.at + symbol.v, code, runs, size, acc \o Repeat(0, count))
BrotliUnmove(values, i, order, acc) ==
  IF i > Len(values) THEN acc
  ELSE LET place == values[i] + 1 IN BrotliUnmove(values, i + 1, <<order[place]>> \o SubSeq(order, 1, place - 1) \o SubSeq(order, place + 1, Len(order)), Append(acc, order[place]))
BrotliCodes(input, at, size, count, acc) ==
  LET code == BrotliCode(input, at, size) IN
  IF count = 0 THEN [v |-> acc, at |-> at] ELSE IF code.v = Absent THEN code ELSE BrotliCodes(input, code.at, size, count - 1, Append(acc, code.v))
\* The header of a compressed meta-block (§9.2).
BrotliHead(d, input, start) ==
  LET literals == BrotliBlocks(input, start)
      commands == BrotliBlocks(input, literals.at)
      distances == BrotliBlocks(input, commands.at)
      postfix == PackBits(input, distances.at, 2)
      direct == PackBits(input, distances.at + 2, 4) * PackPowers[postfix]
      modes == [i \in 1..literals.v.types |-> PackBits(input, distances.at + 4 + 2 * i, 2)]
      literalMap == BrotliMap(input, distances.at + 6 + 2 * literals.v.types, 64 * literals.v.types)
      distanceMap == BrotliMap(input, literalMap.at, 4 * distances.v.types)
      literalCodes == BrotliCodes(input, distanceMap.at, 256, literalMap.trees, <<>>)
      commandCodes == BrotliCodes(input, literalCodes.at, 704, commands.v.types, <<>>)
      distanceCodes == BrotliCodes(input, commandCodes.at, 16 + direct + (IF d.isLarge THEN 124 ELSE 48) * PackPowers[postfix], distanceMap.trees, <<>>)
      meta == [literals |-> literals.v, commands |-> commands.v, distances |-> distances.v, postfix |-> postfix, direct |-> direct, modes |-> modes, literalMap |-> literalMap.v, distanceMap |-> distanceMap.v,
               literalCodes |-> literalCodes.v, commandCodes |-> commandCodes.v, distanceCodes |-> distanceCodes.v]
  IN CASE literals.v = Absent -> BrotliBad(d, literals.at, literals.fault)
       [] commands.v = Absent -> BrotliBad(d, commands.at, commands.fault)
       [] distances.v = Absent -> BrotliBad(d, distances.at, distances.fault)
       [] literalMap.v = Absent -> BrotliBad(d, literalMap.at, literalMap.fault)
       [] distanceMap.v = Absent -> BrotliBad(d, distanceMap.at, distanceMap.fault)
       [] literalCodes.v = Absent -> BrotliBad(d, literalCodes.at, literalCodes.fault)
       [] commandCodes.v = Absent -> BrotliBad(d, commandCodes.at, commandCodes.fault)
       [] distanceCodes.v = Absent -> BrotliBad(d, distanceCodes.at, distanceCodes.fault)
       [] OTHER -> [d EXCEPT !.mode = "command", !.meta = meta, !.at = distanceCodes.at]
BrotliStep(d, input) ==
  LET at == d.at
      Bits(offset, count) == PackBits(input, at + offset, count)
      IsClear(from) == PackBits(input, from, PackAlign(from) - from) = 0
  IN CASE d.mode = "head" ->
            LET Window(bits, size) == [d EXCEPT !.window = PackPowers[bits] - 16, !.mode = "meta", !.at = at + size] IN
            CASE Bits(0, 1) = 0 -> Window(16, 1)
              [] Bits(1, 3) # 0 -> Window(17 + Bits(1, 3), 4)
              [] Bits(4, 3) = 0 -> Window(17, 7)
              [] Bits(4, 3) > 1 -> Window(8 + Bits(4, 3), 7)
              [] ~d.takesLarge -> BrotliBad(d, at + 7, "WINDOW_BITS")
              [] Bits(7, 1) = 1 \/ Bits(8, 6) \notin 10..30 -> BrotliBad(d, at + 14, "WINDOW_BITS")
              [] OTHER -> [Window(Bits(8, 6), 14) EXCEPT !.isLarge = TRUE]
       [] d.mode = "meta" ->
            LET isLast == Bits(0, 1) = 1
                start == IF isLast THEN 2 ELSE 1
                nibbles == Bits(start, 2) + 4
                size == Bits(start + 2, 4 * nibbles) + 1
                after == start + 2 + 4 * nibbles
                skip == Bits(start + 3, 2)
                filled == at + start + 5 + 8 * skip
                next == [d EXCEPT !.isLast = isLast, !.left = size]
            IN CASE d.isLast -> IF IsClear(at) THEN [d EXCEPT !.mode = "done", !.at = PackAlign(at)] ELSE BrotliBad(d, PackAlign(at), "PADDING_2")
                 [] isLast /\ Bits(1, 1) = 1 -> [d EXCEPT !.isLast = TRUE, !.at = at + 2]
                 [] nibbles = 7 ->
                      IF Bits(start + 2, 1) = 1 THEN BrotliBad(d, at + start + 3, "RESERVED") ELSE IF skip > 1 /\ Bits(start + 5 + 8 * (skip - 1), 8) = 0 THEN BrotliBad(d, filled, "EXUBERANT_META_NIBBLE")
                      ELSE IF ~IsClear(filled) THEN BrotliBad(d, PackAlign(filled), "PADDING_1") ELSE [next EXCEPT !.mode = "skip", !.left = IF skip = 0 THEN 0 ELSE Bits(start + 5, 8 * skip) + 1, !.at = PackAlign(filled)]
                 [] nibbles > 4 /\ Bits(after - 4, 4) = 0 -> BrotliBad(d, at + after, "EXUBERANT_NIBBLE")
                 [] ~isLast /\ Bits(after, 1) = 1 -> IF IsClear(at + after + 1) THEN [next EXCEPT !.mode = "stored", !.at = PackAlign(at + after + 1)] ELSE BrotliBad(d, PackAlign(at + after + 1), "PADDING_1")
                 [] OTHER -> BrotliHead(next, input, IF isLast THEN at + after ELSE at + after + 1)
       [] d.mode = "skip" -> [d EXCEPT !.mode = "meta", !.at = at + 8 * d.left]
       [] d.mode = "command" -> BrotliCommand(d, input)
       [] d.mode = "literal" -> BrotliLiteral(d, input)
       [] d.mode = "distance" -> BrotliDistance(d, input)
BrotliInsertBases == <<0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210, 22594>>
BrotliInsertExtras == <<0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24>>
BrotliCopyBases == <<2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118>>
BrotliCopyExtras == <<0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24>>
\* The first codes of insert and copy lengths in each 64 commands (§5).
BrotliCells == <<<<0, 0>>, <<0, 8>>, <<0, 0>>, <<0, 8>>, <<8, 0>>, <<8, 8>>, <<0, 16>>, <<16, 0>>, <<8, 16>>, <<16, 8>>, <<16, 16>>>>
BrotliCommand(d, input) ==
  LET blocks == BrotliNext(input, d.at, d.meta.commands)
      symbol == PackSymbol(input, blocks.at, d.meta.commandCodes[blocks.v.type + 1])
      cell == BrotliCells[symbol.v \div 64 + 1]
      inserted == cell[1] + ((symbol.v \div 8) % 8) + 1
      copied == cell[2] + (symbol.v % 8) + 1
      insert == BrotliInsertBases[inserted] + PackBits(input, symbol.at, BrotliInsertExtras[inserted])
      middle == symbol.at + BrotliInsertExtras[inserted]
      end == middle + BrotliCopyExtras[copied]
  IN CASE blocks.v = Absent \/ symbol.v < 0 -> BrotliBad(d, blocks.at, "BLOCK_SWITCH")
       [] OTHER -> [d EXCEPT !.mode = "literal", !.meta.commands = blocks.v, !.insert = insert, !.copy = BrotliCopyBases[copied] + PackBits(input, middle, BrotliCopyExtras[copied]), !.isSame = symbol.v < 128, !.at = end]
BrotliLiteral(d, input) ==
  LET blocks == BrotliNext(input, d.at, d.meta.literals)
      size == d.out.size
      last == IF size > 0 THEN HeapGet(d.out, size) ELSE 0
      before == IF size > 1 THEN HeapGet(d.out, size - 1) ELSE 0
      mode == d.meta.modes[blocks.v.type + 1]
      Signed(octet) == CASE octet = 0 -> 0 [] octet < 16 -> 1 [] octet < 64 -> 2 [] octet < 128 -> 3 [] octet < 192 -> 4 [] octet < 240 -> 5 [] octet < 255 -> 6 [] OTHER -> 7
      context == CASE mode = 0 -> last % 64 [] mode = 1 -> last \div 4 [] mode = 2 -> BitwiseInt("or", BrotliText[last + 1], BrotliTextBefore[before + 1]) [] OTHER -> 8 * Signed(last) + Signed(before)
      symbol == PackSymbol(input, blocks.at, d.meta.literalCodes[d.meta.literalMap[64 * blocks.v.type + context + 1] + 1])
  IN CASE d.insert = 0 -> IF d.left < 0 THEN BrotliBad(d, d.at, "BLOCK_LENGTH_2") ELSE [d EXCEPT !.mode = IF d.left = 0 THEN "meta" ELSE "distance"]
       [] blocks.v = Absent \/ symbol.v < 0 -> BrotliBad(d, blocks.at, "BLOCK_SWITCH")
       [] OTHER -> [d EXCEPT !.out = HeapAppend(@, symbol.v), !.at = symbol.at, !.insert = @ - 1, !.left = @ - 1, !.meta.literals = blocks.v]
BrotliDistance(d, input) ==
  LET meta == d.meta
      blocks == IF d.isSame THEN [v |-> meta.distances, at |-> d.at] ELSE BrotliNext(input, d.at, meta.distances)
      context == IF d.copy > 4 THEN 3 ELSE d.copy - 2
      symbol == IF d.isSame THEN [v |-> 0, at |-> d.at] ELSE PackSymbol(input, blocks.at, meta.distanceCodes[meta.distanceMap[4 * blocks.v.type + context + 1] + 1])
      code == symbol.v
      Near(place, offset) == d.recent[place] + (IF offset % 2 = 0 THEN 0 - (offset \div 2 + 1) ELSE offset \div 2 + 1)
      far == code - meta.direct - 16
      high == far \div PackPowers[meta.postfix]
      extra == 1 + high \div 2
      distance == CASE code < 4 -> d.recent[code + 1]
                    [] code < 10 -> Near(1, code - 4)
                    [] code < 16 -> Near(2, code - 10)
                    [] code < 16 + meta.direct -> code - 15
                    [] OTHER -> ((2 + (high % 2)) * PackPowers[extra] - 4 + PackBits(input, symbol.at, extra)) * PackPowers[meta.postfix] + (far % PackPowers[meta.postfix]) + meta.direct + 1
      end == IF code >= 16 + meta.direct THEN symbol.at + extra ELSE symbol.at
      most == IF d.window < d.out.size THEN d.window ELSE d.out.size
      size == Len(d.shared)
      past == distance - most - 1
      word == BrotliWord(d.copy, past - size)
      next == [d EXCEPT !.mode = "command", !.meta.distances = blocks.v, !.at = end, !.recent = IF code = 0 THEN @ ELSE <<distance>> \o SubSeq(@, 1, 3)]
      Went(gone, count) == IF count > d.left THEN BrotliBad(d, end, "BLOCK_LENGTH_2") ELSE [gone EXCEPT !.left = @ - count, !.mode = IF d.left = count THEN "meta" ELSE "command"]
  IN CASE blocks.v = Absent \/ code < 0 -> BrotliBad(d, blocks.at, "BLOCK_SWITCH")
       [] (code >= 16 + meta.direct /\ extra + meta.postfix > 28) \/ distance <= 0 -> BrotliBad(d, end, "DISTANCE")
       [] distance <= most -> Went([next EXCEPT !.out = IF d.copy > d.left THEN @ ELSE PackCopy(@, distance, d.copy)], d.copy)
       [] past < size -> IF d.copy > past + 1 THEN BrotliBad(d, end, "COMPOUND_DICTIONARY") ELSE Went([next EXCEPT !.out = HeapAppendFrom(@, SubSeq(d.shared, size - past, size - past + d.copy - 1), 1)], d.copy)
       [] d.copy \notin 4..24 -> BrotliBad(d, end, "DICTIONARY")
       [] (IF word = Absent THEN TRUE ELSE word = <<>> /\ distance <= 120) -> BrotliBad(d, end, "TRANSFORM")
       [] OTHER -> Went([next EXCEPT !.out = HeapAppendFrom(@, word, 1), !.recent = d.recent], Len(word))
\* A word of the static dictionary (§8), or Absent.
BrotliDepths == <<0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5>>
BrotliOffsets == [size \in 4..24 |-> WebFold(LAMBDA total, before : total + before * PackPowers[BrotliDepths[before]], 0, [i \in 1..(size - 4) |-> i + 3])]
BrotliWord(size, id) ==
  LET depth == BrotliDepths[size]
      from == BrotliOffsets[size] + (id % PackPowers[depth]) * size
      Digit(place) == EncodingDigits[SubSeq(BrotliRows[place \div 4096 + 1], (place % 4096) + 1, (place % 4096) + 1)]
      word == [i \in 1..size |-> 16 * Digit(2 * (from + i - 1)) + Digit(2 * (from + i - 1) + 1)]
      transform == BrotliTransforms[id \div PackPowers[depth] + 1]
      kind == transform[2]
      changed == CASE kind = 0 -> word
                   [] kind < 3 -> BrotliCapital(word, 1, kind = 2)
                   [] kind < 12 -> SubSeq(word, kind - 1, size)
                   [] OTHER -> SubSeq(word, 1, size - kind + 11)
  IN IF size \notin 4..24 THEN Absent ELSE IF id \div PackPowers[depth] > 120 THEN Absent ELSE transform[1] \o changed \o transform[3]
BrotliCapital(word, i, isAll) ==
  LET octet == word[i]
      count == CASE octet < 192 -> 1 [] octet < 224 -> 2 [] OTHER -> 3
      Turn(place, mask) == IF place > Len(word) THEN word ELSE [word EXCEPT ![place] = BitwiseInt("xor", @, mask)]
      next == CASE count = 1 -> IF octet \in 97..122 THEN Turn(i, 32) ELSE word [] count = 2 -> Turn(i + 1, 32) [] OTHER -> Turn(i + 2, 5)
  IN IF i > Len(word) THEN word ELSE IF isAll THEN BrotliCapital(next, i + count, TRUE) ELSE next

\* Compression. The input is cut into groups of commands, <<first, count, copied, distance>>: the literals and then what is copied. A
\* group is written with a code that is the same for every group, or as it is where that takes fewer bits.
PackGroup == 4096
PackSame(bytes, one, other, count, most) == IF count = most \/ other + count > Len(bytes) THEN count ELSE IF bytes[one + count] # bytes[other + count] THEN count ELSE PackSame(bytes, one, other, count + 1, most)
PackFind(bytes, i, first, start, seen, commands, groups) ==
  LET key == ((961 * bytes[i] + 31 * bytes[i + 1] + bytes[i + 2]) % 4096) + 1
      last == HeapGet(seen, key)
      count == IF last = 0 \/ i - last > 32000 THEN 0 ELSE PackSame(bytes, last, i, 0, 258)
      isOver == i > Len(bytes)
      done == IF i = first THEN commands ELSE Append(commands, <<first, i - first, 0, 0>>)
      next == IF i + 2 > Len(bytes) THEN seen ELSE HeapSet(seen, key, i)
      copied == Append(commands, <<first, i - first, count, i - last>>)
      size == IF i + 2 > Len(bytes) THEN 0 ELSE count
  IN CASE isOver -> IF start = i THEN groups ELSE Append(groups, [first |-> start, count |-> i - start, commands |-> done])
       [] i - start >= PackGroup -> PackFind(bytes, i, i, i, seen, <<>>, Append(groups, [first |-> start, count |-> i - start, commands |-> done]))
       [] size >= 4 -> PackFind(bytes, i + size, i + size, start, next, copied, groups)
       [] OTHER -> PackFind(bytes, i + 1, first, start, next, commands, groups)
\* A writer of bits: the octets that are whole, and the bits after them.
PackNoBits == [octets |-> NoChunks, held |-> 0, count |-> 0]
PackWrite(w, value, count) ==
  IF count > 16 THEN PackWrite(PackWrite(w, value % 65536, 16), value \div 65536, count - 16)
  ELSE LET held == w.held + value * PackPowers[w.count]
           total == w.count + count
       IN CASE total < 8 -> [octets |-> w.octets, held |-> held, count |-> total]
            [] total < 16 -> [octets |-> ChunkAppend(w.octets, held % 256), held |-> held \div 256, count |-> total - 8]
            [] OTHER -> [octets |-> ChunkAppend(ChunkAppend(w.octets, held % 256), (held \div 256) % 256), held |-> held \div 65536, count |-> total - 16]
PackWriteAll(w, parts) == WebFold(LAMBDA acc, part : PackWrite(acc, part[1], part[2]), w, parts)
PackPad(w) == IF w.count = 0 THEN w ELSE PackWrite(w, 0, 8 - w.count)
PackRaw(w, bytes, i, end) == IF w.count >= 0 /\ i > end THEN w ELSE PackRaw([w EXCEPT !.octets = ChunkAppend(@, bytes[i])], bytes, i + 1, end)
PackTurned(value, count) == IF count = 0 THEN 0 ELSE (value % 2) * PackPowers[count - 1] + PackTurned(value \div 2, count - 1)
\* The bits of DEFLATE's fixed codes, <<value, count>> for each symbol.
PackFixedBits ==
  [i \in 1..288 |-> CASE i <= 144 -> <<PackTurned(47 + i, 8), 8>> [] i <= 256 -> <<PackTurned(255 + i, 9), 9>> [] i <= 280 -> <<PackTurned(i - 257, 7), 7>> [] OTHER -> <<PackTurned(i - 89, 8), 8>>]
PackLast(bases, value) == CHOOSE i \in DOMAIN bases : bases[i] <= value /\ (i = Len(bases) \/ bases[i + 1] > value)
PackCopyBits(command) ==
  LET size == PackLast(PackSizeBases, command[3])
      far == PackLast(PackDistanceBases, command[4])
  IN <<PackFixedBits[size + 257], <<command[3] - PackSizeBases[size], PackSizeExtras[size]>>, <<PackTurned(far - 1, 5), 5>>, <<command[4] - PackDistanceBases[far], PackDistanceExtra(far - 1)>>>>
\* A command's insert and copy lengths, and its distance, in Brotli's flat codes.
BrotliCommandBits(command) ==
  LET insert == PackLast(BrotliInsertBases, command[2])
      copy == IF command[3] = 0 THEN 1 ELSE PackLast(BrotliCopyBases, command[3])
      cell == CHOOSE i \in 3..11 : BrotliCells[i] = <<8 * ((insert - 1) \div 8), 8 * ((copy - 1) \div 8)>>
      symbol == 64 * (cell - 1) + 8 * ((insert - 1) % 8) + ((copy - 1) % 8)
      isShort == symbol < 320
  IN <<<<IF isShort THEN PackTurned(symbol, 9) ELSE PackTurned(symbol + 320, 10), IF isShort THEN 9 ELSE 10>>, <<command[2] - BrotliInsertBases[insert], BrotliInsertExtras[insert]>>,
       <<IF command[3] = 0 THEN 0 ELSE command[3] - BrotliCopyBases[copy], BrotliCopyExtras[copy]>>>>
BrotliDistanceBits(command) ==
  LET value == command[4] + 3
      extra == CHOOSE n \in 1..24 : value \div PackPowers[n] \in {2, 3}
      half == value \div PackPowers[extra] - 2
  IN IF command[3] = 0 THEN <<>> ELSE <<<<PackTurned(16 + 2 * (extra - 1) + half, 6), 6>>, <<value % PackPowers[extra], extra>>>>
\* One block type for each category, no direct distances, one code for each, and those codes: 256 literals of 8 bits, 320 commands of 9
\* bits and 384 of 10, and 64 distances of 6.
BrotliFlatHead ==
  <<<<0, 3>>, <<0, 6>>, <<0, 2>>, <<0, 2>>,
    <<0, 2>>, <<0, 16>>, <<7, 4>>, <<0, 16>>, <<0, 2>>, <<2, 2>>, <<2, 2>>, <<2, 2>>, <<1, 2>>,
    <<0, 2>>, <<0, 16>>, <<7, 4>>, <<0, 4>>, <<3, 3>>, <<3, 3>>,
    <<1, 2>>, <<0, 1>>, <<3, 2>>, <<0, 1>>, <<2, 2>>, <<0, 1>>, <<2, 2>>, <<0, 1>>, <<0, 2>>,
    <<3, 2>>, <<0, 1>>, <<0, 2>>, <<0, 1>>, <<0, 2>>, <<0, 1>>, <<2, 2>>, <<0, 1>>, <<2, 2>>, <<0, 1>>, <<0, 2>>,
    <<0, 2>>, <<0, 14>>, <<7, 4>>, <<7, 4>>, <<0, 1>>, <<1, 1>>, <<2, 2>>, <<1, 1>>, <<2, 2>>, <<1, 1>>, <<0, 2>>>>
PackSum(parts) == WebFold(LAMBDA total, part : total + part[2], 0, parts)
PackCost(bytes, command, isBrotli) ==
  IF isBrotli THEN 8 * command[2] + PackSum(BrotliCommandBits(command)) + PackSum(BrotliDistanceBits(command))
  ELSE PackSum([i \in 1..command[2] |-> PackFixedBits[bytes[command[1] + i - 1] + 1]]) + (IF command[3] = 0 THEN 0 ELSE PackSum(PackCopyBits(command)))
PackLiterals(w, bytes, i, end, isBrotli) ==
  IF w.count >= 0 /\ i > end THEN w ELSE LET bits == PackFixedBits[bytes[i] + 1] IN PackLiterals(IF isBrotli THEN PackWrite(w, PackTurned(bytes[i], 8), 8) ELSE PackWrite(w, bits[1], bits[2]), bytes, i + 1, end, isBrotli)
PackCommands(w, bytes, commands, i, isBrotli) ==
  IF w.count >= 0 /\ i > Len(commands) THEN w ELSE
  LET command == commands[i]
      before == IF isBrotli THEN PackWriteAll(w, BrotliCommandBits(command)) ELSE w
      middle == PackLiterals(before, bytes, command[1], command[1] + command[2] - 1, isBrotli)
      after == IF command[3] = 0 THEN middle ELSE PackWriteAll(middle, IF isBrotli THEN BrotliDistanceBits(command) ELSE PackCopyBits(command))
  IN PackCommands(after, bytes, commands, i + 1, isBrotli)
PackGroups(w, bytes, groups, i, isBrotli) ==
  IF w.count >= 0 /\ i > Len(groups) THEN w ELSE
  LET group == groups[i]
      cost == WebFold(LAMBDA total, command : total + PackCost(bytes, command, isBrotli), IF isBrotli THEN 160 ELSE 10, group.commands)
      isRaw == cost >= 8 * group.count + 40
      size == group.count
      start == IF isBrotli THEN <<<<0, 3>>, <<size - 1, 16>>>> ELSE <<>>
      raw == IF isBrotli THEN PackPad(PackWriteAll(w, Append(start, <<1, 1>>))) ELSE PackWriteAll(PackPad(PackWrite(w, 0, 3)), <<<<size, 16>>, <<65535 - size, 16>>>>)
      coded == PackWriteAll(w, IF isBrotli THEN start \o <<<<0, 1>>>> \o BrotliFlatHead ELSE <<<<2, 3>>>>)
      written == PackCommands(coded, bytes, group.commands, 1, isBrotli)
      next == IF isRaw THEN PackRaw(raw, bytes, group.first, group.first + size - 1) ELSE IF isBrotli THEN written ELSE PackWrite(written, 0, 7)
  IN PackGroups(next, bytes, groups, i + 1, isBrotli)
PackAll(format, bytes) ==
  LET isBrotli == format = "brotli"
      groups == PackFind(bytes, 1, 1, 1, PackHeap(Repeat(0, 4096)), <<>>, <<>>)
      body == PackGroups(IF isBrotli THEN PackWrite(PackNoBits, 0, 1) ELSE PackNoBits, bytes, groups, 1, isBrotli)
      octets == ChunkValues(PackPad(PackWrite(body, 3, IF isBrotli THEN 2 ELSE 10)).octets)
      out == PackHeap(bytes)
      Low(half) == <<half % 256, half \div 256>>
      High(half) == <<half \div 256, half % 256>>
      adler == PackAdler(out, 1, 1, 0)
      crc == PackCrc(out, 1, 65535, 65535)
  IN CASE format = "deflate" -> <<120, 156>> \o octets \o High(adler[1]) \o High(adler[2])
       [] format = "gzip" -> <<31, 139, 8, 0, 0, 0, 0, 0, 0, 255>> \o octets \o Low(crc[2]) \o Low(crc[1]) \o Low(Len(bytes) % 65536) \o Low(Len(bytes) \div 65536)
       [] OTHER -> octets

\* The interfaces. A CompressionStream's slot held keeps the chunks until the end. A DecompressionStream's slot decoder has the decoder,
\* and input what it hasn't used of the input.
PackName(v) == CASE v = SV("deflate") -> "deflate" [] v = SV("deflate-raw") -> "deflate-raw" [] v = SV("gzip") -> "gzip" [] OTHER -> "brotli"
CompressionStream_new(s, this, a) == CodecStream(SetSlots(s, this, [format |-> PackName(a[1]), held |-> <<>>]), this, "compress")
DecompressionStream_new(s, this, a) == CodecStream(SetSlots(s, this, [decoder |-> PackStart(PackName(a[1])), input |-> <<>>]), this, "decompress")
CodecCompress(s, this, op, chunk) ==
  LET slots == Slots(s, this)
      made == StreamBytes(s, PackAll(slots.format, FoldLeftSeq(slots.held)))
  IN IF op = "end" THEN CodecPut(made.s, this, made.v) ELSE IF ~WebIsSource(s, chunk) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [held |-> Append(slots.held, WebSourceBytes(s, chunk))]), Undefined)
CodecDecompress(s, this, op, chunk) ==
  LET slots == Slots(s, this)
      input == slots.input \o WebSourceBytes(s, chunk)
      before == slots.decoder.out.size
      ran == PackRun(slots.decoder, input)
      used == ran.at \div 8
      size == ran.out.size
      s1 == SetSlots(s, this, [decoder |-> [ran EXCEPT !.at = @ % 8], input |-> WebFrom(input, used + 1)])
      made == StreamBytes(s1, [i \in 1..(size - before) |-> HeapGet(ran.out, before + i)])
      put == IF size = before THEN Ok(s1, Undefined) ELSE CodecPut(made.s, this, made.v)
  IN CASE op = "end" -> IF slots.decoder.mode = "done" THEN Ok(s, Undefined) ELSE ThrowTypeError(s)
       [] ~WebIsSource(s, chunk) -> ThrowTypeError(s)
       [] ran.mode = "bad" \/ IsAbrupt(put) -> IF IsAbrupt(put) THEN put ELSE ThrowTypeError(put.s)
       [] ran.mode = "done" /\ used < Len(input) -> ThrowTypeError(put.s)
       [] OTHER -> put
