\* DEFLATE's compressor as Node.js has it: Chromium's zlib 1.4 (deflate.c, trees.c), whose hash of four octets chooses other matches than
\* the original's. Positions count from 0, as there. The window, head and prev are heaps.
FlatePage == WebWhole([i \in 1..HeapPageSize |-> 0])
FlateZeros(size) == [size |-> size, pages |-> WebWhole([i \in 1..((size + HeapPageSize - 1) \div HeapPageSize) |-> FlatePage])]
FlateAt(heap, i) == HeapGet(heap, i + 1)
\* Octets written over a heap from a position on, and a stretch of one.
FlatePut(heap, at, octets) == IF octets = <<>> THEN heap ELSE [heap EXCEPT !.pages = FlatePutFrom(@, at \div HeapPageSize + 1, at % HeapPageSize, octets, 1)]
FlatePutFrom(pages, page, at, octets, i) ==
  LET left == Len(octets) - i + 1
      count == IF left < HeapPageSize - at THEN left ELSE HeapPageSize - at
      next == [pages EXCEPT ![page] = SubSeq(@, 1, at) \o SubSeq(octets, i, i + count - 1) \o SubSeq(@, at + count + 1, HeapPageSize)]
  IN IF left = 0 THEN pages ELSE FlatePutFrom(next, page + 1, 0, octets, i + count)
FlateTake(heap, from, count) ==
  LET first == from \div HeapPageSize + 1
      last == (from + count - 1) \div HeapPageSize + 1
      whole == FoldLeftSeq(SubSeq(heap.pages, first, last))
      skipped == from % HeapPageSize
  IN IF count <= 0 THEN <<>> ELSE SubSeq(whole, skipped + 1, skipped + count)

\* The running checksum of octets as <<high, low>>: a gzip member's CRC-32 before its last inversion, or Adler-32.
FlateAdler(sum, octets) == FlateAdlerFrom(octets, 1, sum[2], sum[1])
FlateAdlerFrom(octets, i, one, two) == IF one + two >= 0 /\ i > Len(octets) THEN <<two, one>> ELSE LET next == (one + octets[i]) % 65521 IN FlateAdlerFrom(octets, i + 1, next, (two + next) % 65521)
FlateCrc(sum, octets) == FlateCrcFrom(octets, 1, sum[1], sum[2])
FlateCrcFrom(octets, i, high, low) ==
  IF high + low >= 0 /\ i > Len(octets) THEN <<high, low>>
  ELSE LET row == PackCrcRows[BitwiseInt("xor", low % 256, octets[i]) + 1]
       IN FlateCrcFrom(octets, i + 1, BitwiseInt("xor", high \div 256, row[1]), BitwiseInt("xor", low \div 256 + 256 * (high % 256), row[2]))
FlateNoCrc == <<65535, 65535>>
FlateNoAdler == <<0, 1>>
FlateOctets(sum) == <<sum[1] \div 256, sum[1] % 256, sum[2] \div 256, sum[2] % 256>>

\* What a level does: from which length on it searches less, up to which length it looks for a better match, which length is enough, and how
\* many places it tries.
FlateLevels == <<<<0, 0, 0, 0>>, <<4, 4, 8, 4>>, <<4, 5, 16, 8>>, <<4, 6, 32, 32>>, <<4, 4, 16, 16>>, <<8, 16, 32, 32>>, <<8, 16, 128, 128>>, <<8, 32, 128, 256>>, <<32, 128, 258, 1024>>, <<32, 258, 258, 4096>>>>
FlateWay(level) == IF level = 0 THEN "stored" ELSE IF level < 4 THEN "fast" ELSE "slow"
FlateLevel(level) == IF level = 0 - 1 THEN 6 ELSE level

\* A compressor, or Empty for sizes that zlib refuses. wrap is 0 for DEFLATE alone, 1 for zlib and 2 for gzip.
FlateNew(level, bits, memory, strategy, wrap) ==
  LET windowBits == IF bits = 8 THEN 9 ELSE bits
      size == 2^windowBits
      hashBits == IF memory + 7 < 15 THEN 15 ELSE memory + 7
  IN IF bits = 8 /\ wrap # 1 THEN Empty
     ELSE FlateReset([level |-> FlateLevel(level), strategy |-> strategy, wrap |-> wrap, bits |-> windowBits, size |-> size, hashSize |-> 2^hashBits, most |-> 2^(memory + 6) - 1,
       held |-> 4 * 2^(memory + 6), window |-> FlateZeros(2 * size + HeapPageSize), prev |-> FlateZeros(size), high |-> 0])
\* A new stream keeps the window and prev as they are.
FlateReset(z) ==
  [level |-> z.level, strategy |-> z.strategy, wrap |-> z.wrap, bits |-> z.bits, size |-> z.size, hashSize |-> z.hashSize, most |-> z.most, held |-> z.held,
   window |-> z.window, prev |-> z.prev, head |-> FlateZeros(z.hashSize), high |-> z.high, message |-> <<>>, slid |-> 0, input |-> <<>>, at |-> 0, room |-> 0, out |-> <<>>, flush |-> 0,
   ended |-> "", found |-> 0, status |-> IF z.wrap = 2 THEN "gzip" ELSE "init", isClosed |-> FALSE, sum |-> IF z.wrap = 2 THEN FlateNoCrc ELSE FlateNoAdler, total |-> 0, lastFlush |-> 0 - 2,
   pending |-> <<>>, writer |-> PackNoBits, symbols |-> NoChunks, count |-> 0, start |-> 0, block |-> 0, ahead |-> 0, insert |-> 0, length |-> 2, place |-> 0, before |-> 2, beforePlace |-> 0,
   isAvailable |-> FALSE]
FlateLeft(z) == Len(z.input) - z.at
FlateFar(z) == z.size - 262

\* The hash of the four octets from a position on, and the position's entry in the chain of its hash. found is the last one before.
FlateHash(z, i) ==
  LET low == FlateAt(z.window, i) + 256 * FlateAt(z.window, i + 1) + 1
      high == FlateAt(z.window, i + 2) + 256 * FlateAt(z.window, i + 3)
  IN ((low * 985) \div 65536 + high * 985 + low) % z.hashSize
FlateInsert(z, i) ==
  LET hash == FlateHash(z, i)
      was == FlateAt(z.head, hash)
  IN [z EXCEPT !.prev = HeapSet(@, (i % z.size) + 1, was), !.head = HeapSet(@, hash + 1, i), !.found = was]
FlateInsertAll(z, i, end) == IF z.found >= 0 /\ i > end THEN z ELSE FlateInsertAll(FlateInsert(z, i), i + 1, end)
FlateSlide(z) ==
  LET Slid(heap) == [heap EXCEPT !.pages = WebWhole([i \in DOMAIN @ |-> WebWhole([j \in 1..HeapPageSize |-> IF @[i][j] >= z.size THEN @[i][j] - z.size ELSE 0])])]
  IN [z EXCEPT !.head = Slid(@), !.prev = Slid(@)]

\* Takes input into the window, or straight to the output, with its checksum.
FlateSummed(z, octets) == IF z.wrap = 2 THEN FlateCrc(z.sum, octets) ELSE IF z.wrap = 1 THEN FlateAdler(z.sum, octets) ELSE z.sum
FlateRead(z, to, most) ==
  LET count == IF FlateLeft(z) < most THEN FlateLeft(z) ELSE most
      octets == SubSeq(z.input, z.at + 1, z.at + count)
  IN IF count <= 0 THEN z ELSE [z EXCEPT !.window = FlatePut(@, to, octets), !.sum = FlateSummed(z, octets), !.at = @ + count, !.total = @ + count]
\* The first half of the window goes once the position is far in the second one.
FlateMoved(z) ==
  LET more == 2 * z.size - z.ahead - z.start
      start == z.start - z.size
      moved == [z EXCEPT !.window = FlatePut(@, 0, FlateTake(@, z.size, z.size - more)), !.place = @ - z.size, !.start = start, !.block = @ - z.size, !.insert = IF @ > start THEN start ELSE @]
  IN IF z.start >= z.size + FlateFar(z) THEN FlateSlide(moved) ELSE z
FlateCatchUp(z, i) ==
  IF z.insert = 0 \/ z.ahead + z.insert <= 3 THEN z ELSE FlateCatchUp([FlateInsert(z, i) EXCEPT !.insert = @ - 1], i + 1)
FlateFill(z) ==
  LET moved == FlateMoved(z)
      read == FlateRead(moved, moved.start + moved.ahead, 2 * moved.size - moved.ahead - moved.start)
      full == [read EXCEPT !.ahead = @ + read.at - moved.at]
      next == FlateCatchUp(full, full.start - full.insert)
  IN IF FlateLeft(z) = 0 THEN FlateClean(moved) ELSE IF next.ahead < 262 /\ FlateLeft(next) > 0 THEN FlateFill(next) ELSE FlateClean(next)
\* The octets after the input that a search reads are 0 where nothing was before.
FlateClean(z) ==
  LET end == z.start + z.ahead
      left == 2 * z.size - end
      near == end + 258 - z.high
      rest == 2 * z.size - z.high
      from == IF z.high < end THEN end ELSE z.high
      count == IF z.high < end THEN (IF left > 258 THEN 258 ELSE left) ELSE IF near > rest THEN rest ELSE near
  IN IF z.high >= 2 * z.size \/ z.high >= end + 258 THEN z ELSE [z EXCEPT !.window = FlatePut(@, from, Repeat(0, count)), !.high = from + count]

\* The longest match for the position among the places of a chain, as <<length, place>>.
FlateSame(window, one, two, count) == IF count = 256 THEN 256 ELSE IF FlateAt(window, one + count) # FlateAt(window, two + count) THEN count ELSE FlateSame(window, one, two, count + 1)
FlateLongest(z) ==
  LET enough == FlateLevels[z.level + 1][3]
      most == FlateLevels[z.level + 1][4]
      far == IF z.start > FlateFar(z) THEN z.start - FlateFar(z) ELSE 0
      best == FlateSearch(z, z.found, z.before, z.place, IF z.before >= FlateLevels[z.level + 1][1] THEN most \div 4 ELSE most, IF enough > z.ahead THEN z.ahead ELSE enough, far)
  IN [z EXCEPT !.length = IF best[1] <= z.ahead THEN best[1] ELSE z.ahead, !.place = best[2]]
FlateSearch(z, i, best, place, tries, enough, far) ==
  LET isSame == /\ FlateAt(z.window, i + best) = FlateAt(z.window, z.start + best)
                /\ FlateAt(z.window, i + best - 1) = FlateAt(z.window, z.start + best - 1)
                /\ FlateAt(z.window, i) = FlateAt(z.window, z.start)
                /\ FlateAt(z.window, i + 1) = FlateAt(z.window, z.start + 1)
      size == IF isSame THEN 2 + FlateSame(z.window, z.start + 2, i + 2, 0) ELSE 0
      isBetter == size > best
      next == FlateAt(z.prev, i % z.size)
      length == IF isBetter THEN size ELSE best
      from == IF isBetter THEN i ELSE place
  IN IF (isBetter /\ size >= enough) \/ next <= far \/ tries = 1 THEN <<length, from>> ELSE FlateSearch(z, next, length, from, tries - 1, enough, far)

\* A block's symbols: 256 times the distance, or 0 for a literal, and the octet or the length less 3.
FlateTally(z, distance, value) == [z EXCEPT !.symbols = ChunkAppend(@, 256 * distance + value), !.count = @ + 1]
FlateIsFull(z) == z.count = z.most
FlateLiteral(z, i) == FlateTally(z, 0, FlateAt(z.window, i))

\* Gives what is ready to the output.
FlateGive(z) ==
  LET ready == z.pending \o ChunkValues(z.writer.octets)
      count == IF Len(ready) > z.room THEN z.room ELSE Len(ready)
  IN [z EXCEPT !.out = @ \o SubSeq(ready, 1, count), !.room = @ - count, !.pending = SubSeq(ready, count + 1, Len(ready)), !.writer.octets = NoChunks]
FlatePuts(z, octets) == [z EXCEPT !.writer = PackRaw(@, octets, 1, Len(octets))]
\* Ends a block, and says how the compressor goes on: ended is "" unless there is no more room.
FlateEnd(z, isLast) ==
  LET size == z.start - z.block
      did == FlateGive([z EXCEPT !.writer = FlateBlock(z, IF z.block >= 0 THEN FlateTake(z.window, z.block, size) ELSE Absent, size, isLast), !.symbols = NoChunks, !.count = 0, !.block = z.start])
  IN IF did.room > 0 THEN did ELSE IF ~isLast THEN [did EXCEPT !.ended = "more"] ELSE IF did.pending # <<>> \/ did.wrap # 0 THEN [did EXCEPT !.ended = "finishing"] ELSE did
FlateFinish(z, insert) ==
  LET kept == [z EXCEPT !.insert = insert]
      last == FlateEnd(kept, z.flush = 4)
  IN IF z.flush = 4 THEN (IF last.ended = "" THEN [last EXCEPT !.ended = "finished"] ELSE last)
     ELSE IF z.count = 0 THEN [kept EXCEPT !.ended = "block"] ELSE IF last.ended = "" THEN [last EXCEPT !.ended = "block"] ELSE last
FlateKept(z) == IF z.start < 2 THEN z.start ELSE 2

\* The compressors of the levels and strategies. Each goes on until ended says why it stopped.
FlateNeeds(z, least) == IF z.ahead < least THEN FlateFill(z) ELSE z
FlateFast(z) ==
  LET full == FlateNeeds(z, 262)
      seen == IF full.ahead >= 3 THEN FlateInsert(full, full.start) ELSE [full EXCEPT !.found = 0]
      tried == IF seen.found # 0 /\ seen.start - seen.found <= FlateFar(seen) THEN FlateLongest(seen) ELSE seen
      size == tried.length
      told == [FlateTally(tried, tried.start - tried.place, size - 3) EXCEPT !.ahead = @ - size]
      isShort == size <= FlateLevels[z.level + 1][2] /\ told.ahead >= 3
      passed == [(IF isShort THEN FlateInsertAll(told, told.start + 1, told.start + size - 1) ELSE told) EXCEPT !.start = @ + size, !.length = 0]
      next == IF size >= 3 THEN passed ELSE [FlateLiteral(tried, tried.start) EXCEPT !.ahead = @ - 1, !.start = @ + 1]
      flushed == IF FlateIsFull(next) THEN FlateEnd(next, FALSE) ELSE next
  IN IF z.ended # "" THEN z ELSE IF full.ahead < 262 /\ z.flush = 0 THEN [full EXCEPT !.ended = "more"] ELSE IF full.ahead = 0 THEN FlateFinish(full, FlateKept(full)) ELSE FlateFast(flushed)
FlateSlow(z) ==
  LET full == FlateNeeds(z, 262)
      seen == IF full.ahead >= 3 THEN FlateInsert(full, full.start) ELSE [full EXCEPT !.found = 0]
      last == [seen EXCEPT !.before = seen.length, !.beforePlace = seen.place, !.length = 2]
      tried == IF last.found # 0 /\ last.before < FlateLevels[z.level + 1][2] /\ last.start - last.found <= FlateFar(last) THEN FlateLongest(last) ELSE last
      isPoor == tried.length <= 5 /\ (tried.strategy = 1 \/ (tried.length = 3 /\ tried.start - tried.place > 4096))
      now == IF isPoor THEN [tried EXCEPT !.length = 2] ELSE tried
      size == now.before
      end == now.start + now.ahead - 3
      told == FlateTally(now, now.start - 1 - now.beforePlace, size - 3)
      stop == now.start + size - 2
      passed == [FlateInsertAll(told, now.start + 1, IF stop < end THEN stop ELSE end) EXCEPT !.ahead = @ - (size - 1), !.before = 0, !.isAvailable = FALSE, !.length = 2, !.start = @ + size - 1]
      literal == FlateLiteral(now, now.start - 1)
      put == IF FlateIsFull(literal) THEN [FlateEnd(literal, FALSE) EXCEPT !.ended = ""] ELSE literal
      moved == [put EXCEPT !.start = @ + 1, !.ahead = @ - 1]
      next == IF size >= 3 /\ now.length <= size THEN (IF FlateIsFull(passed) THEN FlateEnd(passed, FALSE) ELSE passed)
              ELSE IF now.isAvailable THEN (IF moved.room = 0 THEN [moved EXCEPT !.ended = "more"] ELSE moved)
              ELSE [now EXCEPT !.isAvailable = TRUE, !.start = @ + 1, !.ahead = @ - 1]
      rest == IF full.isAvailable THEN [FlateLiteral(full, full.start - 1) EXCEPT !.isAvailable = FALSE] ELSE full
  IN IF z.ended # "" THEN z ELSE IF full.ahead < 262 /\ z.flush = 0 THEN [full EXCEPT !.ended = "more"] ELSE IF full.ahead = 0 THEN FlateFinish(rest, FlateKept(rest)) ELSE FlateSlow(next)
FlateRepeated(z, i, end) == IF i < end /\ FlateAt(z.window, i) = FlateAt(z.window, z.start - 1) THEN FlateRepeated(z, i + 1, end) ELSE i - z.start
FlateRuns(z) ==
  LET full == FlateNeeds(z, 259)
      same == IF full.ahead >= 3 /\ full.start > 0 THEN FlateRepeated(full, full.start, full.start + 258) ELSE 0
      size == IF same > full.ahead THEN full.ahead ELSE same
      next == IF size >= 3 THEN [FlateTally(full, 1, size - 3) EXCEPT !.ahead = @ - size, !.start = @ + size, !.length = 0] ELSE [FlateLiteral(full, full.start) EXCEPT !.ahead = @ - 1, !.start = @ + 1, !.length = 0]
      flushed == IF FlateIsFull(next) THEN FlateEnd(next, FALSE) ELSE next
  IN IF z.ended # "" THEN z ELSE IF full.ahead < 259 /\ z.flush = 0 THEN [full EXCEPT !.ended = "more"] ELSE IF full.ahead = 0 THEN FlateFinish(full, 0) ELSE FlateRuns(flushed)
FlateLiterals(z) ==
  LET full == FlateNeeds(z, 1)
      next == [FlateLiteral(full, full.start) EXCEPT !.ahead = @ - 1, !.start = @ + 1, !.length = 0]
      flushed == IF FlateIsFull(next) THEN FlateEnd(next, FALSE) ELSE next
  IN IF z.ended # "" THEN z ELSE IF full.ahead = 0 THEN (IF z.flush = 0 THEN [full EXCEPT !.ended = "more"] ELSE FlateFinish(full, 0)) ELSE FlateLiterals(flushed)

\* Level 0: stored blocks, straight from the input to the output where they can be.
FlateStoredHead(writer, size, isLast) == LET head == PackPad(PackWrite(writer, IF isLast THEN 1 ELSE 0, 3)) IN PackRaw(head, <<size % 256, size \div 256, 255 - (size % 256), 255 - size \div 256>>, 1, 4)
FlateLess(one, two) == IF one > two THEN two ELSE one
FlateBitRoom(z) == (z.writer.count + 42) \div 8
FlateDirect(z) ==
  LET room == z.room - FlateBitRoom(z)
      left == z.start - z.block
      all == FlateLess(65535, left + FlateLeft(z))
      size == FlateLess(all, room)
      isAll == size >= left /\ size - left = FlateLeft(z)
      isLast == z.flush = 4 /\ isAll
      told == FlateGive([z EXCEPT !.writer = FlateStoredHead(@, size, isLast)])
      old == FlateLess(left, size)
      octets == SubSeq(z.input, z.at + 1, z.at + size - old)
      next == [told EXCEPT !.out = @ \o FlateTake(z.window, z.block, old) \o octets, !.room = @ - size, !.block = @ + old, !.at = @ + Len(octets), !.total = @ + Len(octets), !.sum = FlateSummed(z, octets),
                 !.ended = IF isLast THEN "finished" ELSE ""]
  IN IF z.ended # "" \/ room < 0 \/ (size < FlateLess(z.held - 5, z.size) /\ ((size = 0 /\ z.flush # 4) \/ z.flush = 0 \/ ~isAll)) THEN z ELSE FlateDirect(next)
\* The window keeps the last octets that went straight to the output, for a level that looks for matches later.
FlateStoredKeep(z, used) ==
  LET isWide == 2 * z.size - z.start <= used
      start == IF isWide THEN z.start - z.size ELSE z.start
      window == IF isWide THEN FlatePut(z.window, 0, FlateTake(z.window, z.size, start)) ELSE z.window
      insert == IF isWide THEN FlateLess(z.insert, start) ELSE z.insert
      kept == IF used >= z.size THEN [z EXCEPT !.slid = 2, !.window = FlatePut(@, 0, SubSeq(z.input, z.at - z.size + 1, z.at)), !.start = z.size, !.insert = z.size, !.block = z.size]
              ELSE [z EXCEPT !.window = FlatePut(window, start, SubSeq(z.input, z.at - used + 1, z.at)), !.slid = IF isWide THEN FlateLess(@ + 1, 2) ELSE @, !.start = start + used,
                      !.insert = insert + FlateLess(used, z.size - insert), !.block = start + used]
      done == IF used = 0 THEN z ELSE kept
  IN [done EXCEPT !.high = IF @ < done.start THEN done.start ELSE @]
FlateStored(z) ==
  LET direct == FlateDirect(z)
      kept == FlateStoredKeep(direct, direct.at - z.at)
      isTight == FlateLeft(kept) > 2 * kept.size - kept.start /\ kept.block >= kept.size
      start == kept.start - kept.size
      moved == IF isTight THEN [kept EXCEPT !.block = @ - kept.size, !.start = start, !.window = FlatePut(@, 0, FlateTake(@, kept.size, start)), !.slid = FlateLess(@ + 1, 2), !.insert = FlateLess(@, start)] ELSE kept
      read == FlateRead(moved, moved.start, 2 * moved.size - moved.start)
      count == read.at - moved.at
      now == [read EXCEPT !.start = @ + count, !.insert = @ + FlateLess(count, read.size - @), !.high = IF @ < read.start + count THEN read.start + count ELSE @]
      most == FlateLess(now.held - FlateBitRoom(now), 65535)
      left == now.start - now.block
      size == FlateLess(left, most)
      isLast == now.flush = 4 /\ FlateLeft(now) = 0 /\ size = left
      isReady == left >= FlateLess(most, now.size) \/ ((left > 0 \/ now.flush = 4) /\ now.flush # 0 /\ FlateLeft(now) = 0 /\ left <= most)
      wrote == FlateGive([now EXCEPT !.writer = PackRaw(FlateStoredHead(@, size, isLast), FlateTake(now.window, now.block, size), 1, size), !.block = @ + size])
  IN IF kept.ended # "" THEN kept ELSE IF kept.flush \notin {0, 4} /\ FlateLeft(kept) = 0 /\ kept.start = kept.block THEN [kept EXCEPT !.ended = "block"]
     ELSE IF isReady THEN [wrote EXCEPT !.ended = IF isLast THEN "finishing" ELSE "more"] ELSE [now EXCEPT !.ended = "more"]

\* The codes of a block (trees.c). A tree is built from the heap of its nodes: heap has them, order those taken so far.
FlateSizeCodes == [i \in 1..256 |-> IF i = 256 THEN 29 ELSE PackLast(PackSizeBases, i + 2)]
FlateNearCodes == [i \in 1..256 |-> PackLast(PackDistanceBases, i)]
FlateFarCodes == [i \in 1..256 |-> IF i <= 2 THEN 0 ELSE PackLast(PackDistanceBases, 128 * (i - 1) + 1)]
FlateDistanceCode(distance) == IF distance <= 256 THEN FlateNearCodes[distance] ELSE FlateFarCodes[(distance - 1) \div 128 + 1]
FlateIsSmaller(t, one, two) == t.counts[one + 1] < t.counts[two + 1] \/ (t.counts[one + 1] = t.counts[two + 1] /\ t.depths[one + 1] <= t.depths[two + 1])
FlateSift(t, node, i) ==
  LET left == 2 * i
      down == IF left < t.size /\ FlateIsSmaller(t, t.heap[left + 1], t.heap[left]) THEN left + 1 ELSE left
  IN IF left > t.size THEN [t EXCEPT !.heap[i] = node] ELSE IF FlateIsSmaller(t, node, t.heap[down]) THEN [t EXCEPT !.heap[i] = node] ELSE FlateSift([t EXCEPT !.heap[i] = t.heap[down]], node, down)
FlateHeapify(t, i) == IF i = 0 THEN t ELSE FlateHeapify(FlateSift(t, t.heap[i], i), i - 1)
FlateJoinNodes(t, node) ==
  LET one == t.heap[1]
      less == [t EXCEPT !.size = @ - 1]
      down == FlateSift(less, t.heap[t.size], 1)
      two == down.heap[1]
      depth == IF down.depths[one + 1] >= down.depths[two + 1] THEN down.depths[one + 1] ELSE down.depths[two + 1]
      joined == [down EXCEPT !.counts[node + 1] = down.counts[one + 1] + down.counts[two + 1], !.depths[node + 1] = depth + 1, !.above[one + 1] = node, !.above[two + 1] = node, !.order = @ \o <<one, two>>]
  IN IF t.size < 2 THEN [t EXCEPT !.order = Append(@, one)] ELSE FlateJoinNodes(FlateSift(joined, node, 1), node + 1)
\* A tree needs two codes: the first two symbols that have none stand in.
FlateTwoCodes(t) == LET node == IF t.last < 2 THEN t.last + 1 ELSE 0 IN IF t.size >= 2 THEN t ELSE FlateTwoCodes([t EXCEPT !.heap = Append(@, node), !.size = @ + 1, !.counts[node + 1] = 1, !.last = IF @ < 2 THEN node ELSE @, !.added = Append(@, node)])
\* The lengths of the codes from the root on. counts has how many codes have each length, and over how many were cut to the longest one.
FlateLengths(t, nodes, i, most, acc) ==
  LET node == nodes[i]
      size == IF i = 1 THEN 0 ELSE acc.sizes[t.above[node + 1] + 1] + 1
      cut == IF size > most THEN most ELSE size
      next == [sizes |-> [acc.sizes EXCEPT ![node + 1] = cut], over |-> IF size > most THEN acc.over + 1 ELSE acc.over, counts |-> IF node > t.last \/ i = 1 THEN acc.counts ELSE [acc.counts EXCEPT ![cut] = @ + 1]]
  IN IF i > Len(nodes) THEN acc ELSE FlateLengths(t, nodes, i + 1, most, next)
FlateRelieve(counts, over, most) ==
  LET size == CHOOSE i \in 1..(most - 1) : counts[i] > 0 /\ \A j \in (i + 1)..(most - 1) : counts[j] = 0
      next == [counts EXCEPT ![size] = @ - 1, ![size + 1] = @ + 2]
  IN IF over <= 0 THEN counts ELSE FlateRelieve([next EXCEPT ![most] = @ - 1], over - 2, most)
FlateReassign(sizes, leaves, i, counts, size) ==
  IF i > Len(leaves) \/ size = 0 THEN sizes ELSE IF counts[size] = 0 THEN FlateReassign(sizes, leaves, i, counts, size - 1)
  ELSE FlateReassign([sizes EXCEPT ![leaves[i] + 1] = size], leaves, i + 1, [counts EXCEPT ![size] = @ - 1], size)
\* A tree for the counts of symbols: last is the last symbol with a code, and sizes has the codes' lengths, of most bits at the most.
FlateTree(counts, most) ==
  LET all == Len(counts)
      used == SelectSeq([i \in 1..all |-> i - 1] \o <<>>, LAMBDA i : counts[i + 1] # 0)
      start == [heap |-> used, size |-> Len(used), counts |-> counts \o Repeat(0, all), depths |-> Repeat(0, 2 * all), above |-> Repeat(0, 2 * all), order |-> <<>>, last |-> IF used = <<>> THEN 0 - 1 ELSE used[Len(used)], added |-> <<>>]
      two == FlateTwoCodes(start)
      t == FlateJoinNodes(FlateHeapify(two, two.size \div 2), all)
      nodes == Reverse(t.order)
      made == FlateLengths(t, nodes, 1, most, [sizes |-> Repeat(0, 2 * all), over |-> 0, counts |-> Repeat(0, most)])
      sizes == IF made.over = 0 THEN made.sizes ELSE FlateReassign(made.sizes, SelectSeq(t.order, LAMBDA node : node <= t.last), 1, FlateRelieve(made.counts, made.over, most), most)
  IN [last |-> t.last, sizes |-> SubSeq(sizes, 1, all), counts |-> [i \in 1..all |-> IF \E j \in DOMAIN t.added : t.added[j] = i - 1 THEN 0 ELSE counts[i]] \o <<>>]
\* The codes of a tree's symbols as <<bits, count>>, the bits as they are written.
FlateCodes(sizes) ==
  LET counts == WebFold(LAMBDA acc, size : IF size = 0 THEN acc ELSE [acc EXCEPT ![size] = @ + 1], Repeat(0, 15), sizes)
      Next(acc, i) == Append(acc, IF i = 1 THEN 0 ELSE (acc[i - 1] + counts[i - 1]) * 2)
      Give(acc, size) == IF size = 0 THEN [acc EXCEPT !.codes = Append(@, <<0, 0>>)] ELSE [codes |-> Append(acc.codes, <<PackTurned(acc.next[size], size), size>>), next |-> [acc.next EXCEPT ![size] = @ + 1]]
  IN WebFold(Give, [codes |-> <<>>, next |-> WebFold(Next, <<>>, [i \in 1..15 |-> i])], sizes).codes
FlateFixedSizes == Repeat(5, 30)
FlateFixedCodes == FlateCodes(PackFixedSizes)
FlateFixedDistances == [i \in 1..30 |-> <<PackTurned(i - 1, 5), 5>>] \o <<>>
\* The lengths of the first codes of a tree as symbols of the third one: <<symbol, bits, count>>.
FlateWritten(sizes, i, run, last, acc) ==
  LET size == sizes[i]
      next == IF i = Len(sizes) THEN 0 - 1 ELSE sizes[i + 1]
      most == IF size = 0 THEN 138 ELSE IF size = last THEN 6 ELSE 7
      least == IF size = 0 \/ size = last THEN 3 ELSE 4
      count == run + 1
      One == <<size, 0, 0>>
      told == IF count < least THEN acc \o Repeat(One, count) ELSE IF size # 0 THEN (IF size = last THEN Append(acc, <<16, count - 3, 2>>) ELSE acc \o <<One, <<16, count - 4, 2>>>>)
              ELSE IF count <= 10 THEN Append(acc, <<17, count - 3, 3>>) ELSE Append(acc, <<18, count - 11, 7>>)
  IN IF i > Len(sizes) THEN acc ELSE IF count < most /\ size = next THEN FlateWritten(sizes, i + 1, count, last, acc) ELSE FlateWritten(sizes, i + 1, 0, size, told)
FlateBits(counts, sizes, Extra(_)) == WebFold(LAMBDA total, i : IF counts[i] = 0 THEN total ELSE total + counts[i] * (sizes[i] + Extra(i)), 0, [i \in DOMAIN counts |-> i])
FlateSizeExtra(i) == IF i > 257 THEN PackSizeExtras[i - 257] ELSE 0
FlateDistanceExtra(i) == PackDistanceExtra(i - 1)
FlateCodeExtra(i) == CASE i = 17 -> 2 [] i = 18 -> 3 [] i = 19 -> 7 [] OTHER -> 0
FlateWriteSymbols(w, symbols, codes, distances) ==
  LET Put(acc, symbol) ==
        LET distance == symbol \div 256
            value == symbol % 256
            sizeCode == FlateSizeCodes[value + 1]
            distanceCode == FlateDistanceCode(distance)
            long == PackWrite(acc, codes[257 + sizeCode][1], codes[257 + sizeCode][2])
            sized == IF PackSizeExtras[sizeCode] = 0 THEN long ELSE PackWrite(long, value + 3 - PackSizeBases[sizeCode], PackSizeExtras[sizeCode])
            far == PackWrite(sized, distances[distanceCode][1], distances[distanceCode][2])
        IN IF distance = 0 THEN PackWrite(acc, codes[value + 1][1], codes[value + 1][2])
           ELSE IF distanceCode <= 4 THEN far ELSE PackWrite(far, distance - PackDistanceBases[distanceCode], PackDistanceExtra(distanceCode - 1))
      done == WebFold(Put, w, symbols)
  IN PackWrite(done, codes[257][1], codes[257][2])
\* Writes a block in the way that takes the fewest bits: as it is, with the fixed codes or with its own.
FlateBlock(z, octets, size, isLast) ==
  LET symbols == ChunkValues(z.symbols)
      first == [i \in 1..286 |-> IF i = 257 THEN 1 ELSE 0] \o <<>>
      Count(acc, symbol) == IF symbol < 256 THEN [acc EXCEPT !.one[symbol + 1] = @ + 1] ELSE [acc EXCEPT !.one[257 + FlateSizeCodes[(symbol % 256) + 1]] = @ + 1, !.two[FlateDistanceCode(symbol \div 256)] = @ + 1]
      counts == WebFold(Count, [one |-> first, two |-> Repeat(0, 30)], symbols)
      one == FlateTree(counts.one, 15)
      two == FlateTree(counts.two, 15)
      written == FlateWritten(SubSeq(one.sizes, 1, one.last + 1), 1, 0, 0 - 1, <<>>) \o FlateWritten(SubSeq(two.sizes, 1, two.last + 1), 1, 0, 0 - 1, <<>>)
      three == FlateTree(WebFold(LAMBDA acc, part : [acc EXCEPT ![part[1] + 1] = @ + 1], Repeat(0, 19), written), 7)
      most == CHOOSE i \in 4..19 : (i = 4 \/ three.sizes[PackSizeOrder[i] + 1] # 0) /\ \A j \in (i + 1)..19 : three.sizes[PackSizeOrder[j] + 1] = 0
      own == FlateBits(one.counts, one.sizes, FlateSizeExtra) + FlateBits(two.counts, two.sizes, FlateDistanceExtra) + FlateBits(three.counts, three.sizes, FlateCodeExtra) + 3 * most + 14
      fixed == FlateBits(one.counts, PackFixedSizes, FlateSizeExtra) + FlateBits(two.counts, FlateFixedSizes, FlateDistanceExtra)
      fixedSize == (fixed + 10) \div 8
      ownSize == IF fixedSize <= (own + 10) \div 8 \/ z.strategy = 4 THEN fixedSize ELSE (own + 10) \div 8
      codes == FlateCodes(three.sizes)
      LastBit(value) == value + (IF isLast THEN 1 ELSE 0)
      sizes == PackWriteAll(PackWriteAll(z.writer, <<<<LastBit(4), 3>>, <<one.last - 256, 5>>, <<two.last, 5>>, <<most - 4, 4>>>>), [i \in 1..most |-> <<three.sizes[PackSizeOrder[i] + 1], 3>>])
      Told(acc, part) == LET put == PackWrite(acc, codes[part[1] + 1][1], codes[part[1] + 1][2]) IN IF part[3] = 0 THEN put ELSE PackWrite(put, part[2], part[3])
      done == IF octets # Absent /\ size + 4 <= ownSize THEN PackRaw(FlateStoredHead(z.writer, size, isLast), octets, 1, size)
              ELSE IF fixedSize = ownSize THEN FlateWriteSymbols(PackWrite(z.writer, LastBit(2), 3), symbols, FlateFixedCodes, FlateFixedDistances)
              ELSE FlateWriteSymbols(WebFold(Told, sizes, written), symbols, FlateCodes(one.sizes), FlateCodes(two.sizes))
  IN IF isLast THEN PackPad(done) ELSE done

\* deflate(): takes input, a flush and room for output, and gives [z, code], where z has the output, the position in the input and the room left.
FlateRank(flush) == 2 * flush - (IF flush > 4 THEN 9 ELSE 0)
FlateFail(z, code) == [z |-> [z EXCEPT !.message = IF code = 0 - 5 THEN N("buffer error") ELSE N("stream error")], code |-> code]
FlateRun(z, input, room, flush) ==
  LET taken == [z EXCEPT !.input = input, !.at = 0, !.room = room, !.out = <<>>, !.flush = flush, !.lastFlush = flush, !.ended = ""]
      hasPending == z.pending # <<>>
      given == IF hasPending THEN FlateGive(taken) ELSE taken
      headed == FlateHead(given)
  IN IF z.status = "finish" /\ flush # 4 THEN FlateFail([z EXCEPT !.input = input, !.at = 0, !.room = room, !.out = <<>>], 0 - 2)
     ELSE IF room = 0 THEN FlateFail([z EXCEPT !.input = input, !.at = 0, !.room = room, !.out = <<>>], 0 - 5)
     ELSE IF hasPending /\ given.room = 0 THEN [z |-> [given EXCEPT !.lastFlush = 0 - 1], code |-> 0]
     ELSE IF ~hasPending /\ input = <<>> /\ FlateRank(flush) <= FlateRank(z.lastFlush) /\ flush # 4 THEN FlateFail(taken, 0 - 5)
     ELSE IF z.status = "finish" /\ input # <<>> THEN FlateFail(given, 0 - 5)
     ELSE IF headed.pending # <<>> THEN [z |-> [headed EXCEPT !.lastFlush = 0 - 1], code |-> 0]
     ELSE FlateBody(headed)
FlateHead(z) ==
  LET rank == IF z.strategy >= 2 \/ z.level < 2 THEN 0 ELSE IF z.level < 6 THEN 1 ELSE IF z.level = 6 THEN 2 ELSE 3
      head == (8 + 16 * (z.bits - 8)) * 256 + 64 * rank + (IF z.start # 0 THEN 32 ELSE 0)
      full == head + 31 - (head % 31)
      zlib == <<full \div 256, full % 256>> \o (IF z.start # 0 THEN FlateOctets(z.sum) ELSE <<>>)
      gzip == <<31, 139, 8, 0, 0, 0, 0, 0, IF z.level = 9 THEN 2 ELSE IF z.strategy >= 2 \/ z.level < 2 THEN 4 ELSE 0, 19>>
      busy == [z EXCEPT !.status = "busy"]
  IN CASE z.status = "gzip" -> FlateGive(FlatePuts([busy EXCEPT !.sum = FlateNoCrc], gzip))
       [] z.status = "init" /\ z.wrap # 0 -> FlateGive(FlatePuts([busy EXCEPT !.sum = FlateNoAdler], zlib))
       [] z.status = "init" -> busy
       [] OTHER -> z
FlateBody(z) ==
  LET did == CASE z.level = 0 -> FlateStored(z) [] z.strategy = 2 -> FlateLiterals(z) [] z.strategy = 3 -> FlateRuns(z) [] z.level < 4 -> FlateFast(z) [] OTHER -> FlateSlow(z)
      ended == [did EXCEPT !.status = IF did.ended \in {"finishing", "finished"} THEN "finish" ELSE @]
      cleared == [ended EXCEPT !.head = FlateZeros(ended.hashSize)]
      full == IF ended.ahead = 0 THEN [cleared EXCEPT !.start = 0, !.block = 0, !.insert = 0] ELSE cleared
      aligned == [ended EXCEPT !.writer = PackWrite(PackWrite(@, 2, 3), 0, 7)]
      mark == FlateStoredHead(ended.writer, 0, FALSE)
      flushed == FlateGive(CASE z.flush = 1 -> aligned [] z.flush = 5 -> ended [] z.flush = 3 -> [full EXCEPT !.writer = mark] [] OTHER -> [ended EXCEPT !.writer = mark])
      now == IF ended.ended = "block" THEN flushed ELSE ended
      isStopped == ended.ended \in {"more", "finishing"} \/ (ended.ended = "block" /\ flushed.room = 0)
      isRunning == FlateLeft(z) > 0 \/ z.ahead > 0 \/ (z.flush # 0 /\ z.status # "finish")
  IN IF isRunning /\ isStopped THEN [z |-> IF now.room = 0 THEN [now EXCEPT !.lastFlush = 0 - 1] ELSE now, code |-> 0] ELSE FlateTail(IF isRunning THEN now ELSE z)
FlateTail(z) ==
  LET crc == <<65535 - z.sum[1], 65535 - z.sum[2]>>
      size == <<z.total % 256, (z.total \div 256) % 256, (z.total \div 65536) % 256, z.total \div 16777216>>
      ended == [FlateGive(FlatePuts(z, IF z.wrap = 2 THEN Reverse(FlateOctets(crc)) \o size ELSE FlateOctets(z.sum))) EXCEPT !.isClosed = TRUE]
  IN IF z.flush # 4 THEN [z |-> z, code |-> 0] ELSE IF z.wrap = 0 \/ z.isClosed THEN [z |-> z, code |-> 1] ELSE [z |-> ended, code |-> IF ended.pending # <<>> THEN 0 ELSE 1]

\* deflateSetDictionary() and deflateParams(), as [z, code].
FlateDictionary(z, octets) ==
  LET isLong == Len(octets) >= z.size
      raw == IF isLong /\ z.wrap = 0 THEN [z EXCEPT !.head = FlateZeros(z.hashSize), !.start = 0, !.block = 0, !.insert = 0] ELSE z
      sum == IF z.wrap = 1 THEN FlateAdler(z.sum, octets) ELSE z.sum
      filled == FlateFill([raw EXCEPT !.input = IF isLong THEN SubSeq(octets, Len(octets) - z.size + 1, Len(octets)) ELSE octets, !.at = 0, !.wrap = 0])
      learned == FlateLearn(filled)
      start == learned.start + learned.ahead
  IN IF z.wrap = 2 \/ (z.wrap = 1 /\ z.status # "init") \/ z.ahead # 0 \/ (z.wrap = 0 /\ z.start # z.block) THEN [z |-> z, code |-> 0 - 2]
     ELSE [z |-> [learned EXCEPT !.start = start, !.block = start, !.insert = learned.ahead, !.ahead = 0, !.length = 2, !.before = 2, !.isAvailable = FALSE, !.wrap = z.wrap, !.sum = sum, !.total = z.total, !.input = <<>>, !.at = 0], code |-> 0]
FlateLearn(z) == IF z.ahead < 3 THEN z ELSE FlateLearn(FlateFill([FlateInsertAll(z, z.start, z.start + z.ahead - 3) EXCEPT !.start = @ + z.ahead - 2, !.ahead = 2]))
FlateParams(z, level, strategy, input, room) ==
  LET next == FlateLevel(level)
      isOther == strategy # z.strategy \/ FlateWay(next) # FlateWay(z.level)
      ran == FlateRun(z, input, room, 5)
      now == IF isOther /\ z.lastFlush # 0 - 2 THEN ran.z ELSE [z EXCEPT !.input = input, !.at = 0, !.room = room, !.out = <<>>]
      clean == IF now.level # 0 \/ now.slid = 0 \/ next = 0 THEN now ELSE IF now.slid = 1 THEN FlateSlide(now) ELSE [now EXCEPT !.head = FlateZeros(now.hashSize)]
      isBusy == isOther /\ z.lastFlush # 0 - 2 /\ (FlateLeft(now) > 0 \/ now.start - now.block + now.ahead # 0)
  IN IF isOther /\ z.lastFlush # 0 - 2 /\ ran.code = 0 - 2 THEN ran ELSE IF isBusy THEN [z |-> now, code |-> 0 - 5]
     ELSE [z |-> [clean EXCEPT !.level = next, !.strategy = strategy, !.slid = IF next # now.level THEN 0 ELSE @], code |-> 0]
