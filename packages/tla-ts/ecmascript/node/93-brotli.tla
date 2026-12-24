\* Brotli's streams (deps/brotli 1.2). The decoder is the web layer's. The encoder is the reference's for quality 3. Another quality gives
\* streams that are right, but not the reference's octets, because it takes the same way with fewer or more places to look at.

\* The names of the decoder's faults, with their numbers.
BrotliFaults ==
  <<N("_ERROR_FORMAT_EXUBERANT_NIBBLE"), N("_ERROR_FORMAT_RESERVED"), N("_ERROR_FORMAT_EXUBERANT_META_NIBBLE"), N("_ERROR_FORMAT_SIMPLE_HUFFMAN_ALPHABET"), N("_ERROR_FORMAT_SIMPLE_HUFFMAN_SAME"),
    N("_ERROR_FORMAT_CL_SPACE"), N("_ERROR_FORMAT_HUFFMAN_SPACE"), N("_ERROR_FORMAT_CONTEXT_MAP_REPEAT"), N("_ERROR_FORMAT_BLOCK_LENGTH_1"), N("_ERROR_FORMAT_BLOCK_LENGTH_2"), N("_ERROR_FORMAT_TRANSFORM"),
    N("_ERROR_FORMAT_DICTIONARY"), N("_ERROR_FORMAT_WINDOW_BITS"), N("_ERROR_FORMAT_PADDING_1"), N("_ERROR_FORMAT_PADDING_2"), N("_ERROR_FORMAT_DISTANCE"), N("_ERROR_FORMAT_BLOCK_SWITCH"), N("_ERROR_COMPOUND_DICTIONARY")>>
BrotliFaultAt(fault) ==
  LET names == <<"EXUBERANT_NIBBLE", "RESERVED", "EXUBERANT_META_NIBBLE", "SIMPLE_HUFFMAN_ALPHABET", "SIMPLE_HUFFMAN_SAME", "CL_SPACE", "HUFFMAN_SPACE", "CONTEXT_MAP_REPEAT", "BLOCK_LENGTH_1", "BLOCK_LENGTH_2", "TRANSFORM",
                 "DICTIONARY", "WINDOW_BITS", "PADDING_1", "PADDING_2", "DISTANCE", "BLOCK_SWITCH", "COMPOUND_DICTIONARY">>
  IN CHOOSE i \in DOMAIN names : names[i] = fault

BrotliLog(number) == CHOOSE n \in 0..30 : PackPowers[n] <= number /\ (n = 30 \/ PackPowers[n + 1] > number)
\* Codes. The leaves are in the order of their counts, and the later symbol comes first among equals. A count is at least the limit, which
\* doubles until no code is longer than what is allowed.
BrotliDepthsOf(counts, limit, least) ==
  LET size == Len(counts)
      Row(i) == LET count == IF counts[i] < least THEN least ELSE counts[i] IN <<count \div 65536, count % 65536, size - i>>
      leaves == SortCodeUnits({Row(i) : i \in {place \in 1..size : counts[place] # 0}})
      number == Len(leaves)
      weights == [i \in 1..number |-> 65536 * leaves[i][1] + leaves[i][2]] \o <<>>
      pairs == BrotliPairs(weights, 1, 1, <<>>, <<>>)
      inner == BrotliInnerDepths(pairs, number - 1, [i \in 1..(number - 1) |-> 0] \o <<>>)
      Child(k, side) == LET child == pairs[k][side] IN IF child > 0 THEN <<<<size - leaves[child][3], inner[k] + 1>>>> ELSE <<>>
      set == ConcatMap([k \in 1..(number - 1) |-> k], LAMBDA k : Child(k, 1) \o Child(k, 2))
      depths == WebFold(LAMBDA acc, one : [acc EXCEPT ![one[1]] = one[2]], Repeat(0, size) \o <<>>, set)
  IN IF number = 1 THEN [Repeat(0, size) \o <<>> EXCEPT ![size - leaves[1][3]] = 1] ELSE IF \A i \in DOMAIN set : set[i][2] <= limit THEN depths ELSE BrotliDepthsOf(counts, limit, 2 * least)
\* Each pair is of the two lightest nodes that are left: a leaf's place, or an earlier pair's below zero.
BrotliPairs(weights, i, j, sums, acc) ==
  LET size == Len(weights)
      IsLeaf(leaf, pair) == leaf <= size /\ (pair > Len(sums) \/ weights[leaf] <= sums[pair])
      isFirst == IsLeaf(i, j)
      i2 == IF isFirst THEN i + 1 ELSE i
      j2 == IF isFirst THEN j ELSE j + 1
      isSecond == IsLeaf(i2, j2)
      sum == (IF isFirst THEN weights[i] ELSE sums[j]) + (IF isSecond THEN weights[i2] ELSE sums[j2])
      pair == <<IF isFirst THEN i ELSE 0 - j, IF isSecond THEN i2 ELSE 0 - j2>>
  IN IF Len(acc) >= size - 1 THEN acc ELSE BrotliPairs(weights, IF isSecond THEN i2 + 1 ELSE i2, IF isSecond THEN j2 ELSE j2 + 1, Append(sums, sum), Append(acc, pair))
BrotliInnerDepths(pairs, k, depths) ==
  LET Down(acc, child) == IF child < 0 THEN [acc EXCEPT ![0 - child] = depths[k] + 1] ELSE acc
  IN IF k = 0 THEN depths ELSE BrotliInnerDepths(pairs, k - 1, Down(Down(depths, pairs[k][1]), pairs[k][2]))
\* The codes for depths, with the bits in the order they are written.
BrotliBits(depths) ==
  LET counts == WebFold(LAMBDA acc, depth : IF depth = 0 THEN acc ELSE [acc EXCEPT ![depth] = @ + 1], Repeat(0, 15) \o <<>>, depths)
      firsts == WebFold(LAMBDA acc, size : Append(acc, 2 * (acc[size - 1] + counts[size - 1])), <<0>>, [i \in 1..14 |-> i + 1])
      Step(acc, depth) == IF depth = 0 THEN [acc EXCEPT !.all = ChunkAppend(@, 0)] ELSE [all |-> ChunkAppend(acc.all, PackTurned(acc.next[depth], depth)), next |-> [acc.next EXCEPT ![depth] = @ + 1]]
  IN ChunkValues(WebFold(Step, [all |-> NoChunks, next |-> firsts], depths).all)

\* The lengths of a code as a list of symbols with their extra bits (entropy_encode.c).
BrotliRepeated(value, count, before) ==
  LET first == IF before = value THEN <<>> ELSE <<<<value, 0>>>>
      left == count - Len(first)
      second == IF left = 7 THEN Append(first, <<value, 0>>) ELSE first
  IN IF left - (IF left = 7 THEN 1 ELSE 0) < 3 THEN second \o Repeat(<<value, 0>>, left) ELSE second \o BrotliRunOf(16, 4, (IF left = 7 THEN 6 ELSE left) - 3, <<>>)
BrotliZeros(count) ==
  LET first == IF count = 11 THEN <<<<0, 0>>>> ELSE <<>>
      left == count - Len(first)
  IN IF left < 3 THEN first \o Repeat(<<0, 0>>, left) ELSE first \o BrotliRunOf(17, 8, left - 3, <<>>)
BrotliRunOf(symbol, base, left, acc) ==
  LET next == <<<<symbol, left % base>>>> \o acc IN IF left \div base = 0 THEN next ELSE BrotliRunOf(symbol, base, left \div base - 1, next)
\* The runs of equal depths, <<depth, count>>.
BrotliRuns(depths, i, acc) ==
  LET end == BrotliRunEnd(depths, i) IN IF i > Len(depths) THEN acc ELSE BrotliRuns(depths, end, Append(acc, <<depths[i], end - i>>))
BrotliRunEnd(depths, i) == IF i >= Len(depths) THEN Len(depths) + 1 ELSE IF depths[i + 1] = depths[i] THEN BrotliRunEnd(depths, i + 1) ELSE i + 1
BrotliUsedSize(depths, size) == IF size = 0 THEN 0 ELSE IF depths[size] = 0 THEN BrotliUsedSize(depths, size - 1) ELSE size
BrotliTreeOf(depths) ==
  LET runs == BrotliRuns(SubSeq(depths, 1, BrotliUsedSize(depths, Len(depths))), 1, <<>>)
      zeros == SelectSeq(runs, LAMBDA run : run[1] = 0 /\ run[2] >= 3)
      others == SelectSeq(runs, LAMBDA run : run[1] # 0 /\ run[2] >= 4)
      Total(list) == WebFold(LAMBDA sum, run : sum + run[2], 0, list)
      isZeroRun == Len(depths) > 50 /\ Total(zeros) > 2 * (Len(zeros) + 1)
      isOtherRun == Len(depths) > 50 /\ Total(others) > 2 * (Len(others) + 1)
      One(acc, run) ==
        IF run[1] = 0 THEN [acc EXCEPT !.all = @ \o (IF isZeroRun THEN BrotliZeros(run[2]) ELSE Repeat(<<0, 0>>, run[2]))]
        ELSE [all |-> acc.all \o (IF isOtherRun THEN BrotliRepeated(run[1], run[2], acc.before) ELSE Repeat(<<run[1], 0>>, run[2])), before |-> run[1]]
  IN WebFold(One, [all |-> <<>>, before |-> 8], runs).all
BrotliPutTree(w, depths) ==
  LET list == BrotliTreeOf(depths)
      counts == WebFold(LAMBDA acc, one : [acc EXCEPT ![one[1] + 1] = @ + 1], Repeat(0, 18) \o <<>>, list)
      isSingle == Cardinality({i \in 1..18 : counts[i] # 0}) = 1
      sizes == BrotliDepthsOf(counts, 5, 1)
      bits == BrotliBits(sizes)
      IsNone(i) == sizes[BrotliSizeOrder[i] + 1] = 0
      stored == IF isSingle THEN 18 ELSE CHOOSE i \in 1..18 : ~IsNone(i) /\ \A other \in (i + 1)..18 : IsNone(other)
      skipped == IF ~IsNone(1) \/ ~IsNone(2) THEN 0 ELSE IF IsNone(3) THEN 3 ELSE 2
      heads == [i \in 1..(stored - skipped) |-> <<<<0, 2>>, <<7, 4>>, <<3, 3>>, <<2, 2>>, <<1, 2>>, <<15, 4>>>>[sizes[BrotliSizeOrder[skipped + i] + 1] + 1]]
      Body(one) == (IF isSingle THEN <<>> ELSE <<<<bits[one[1] + 1], sizes[one[1] + 1]>>>>) \o (IF one[1] = 16 THEN <<<<one[2], 2>>>> ELSE IF one[1] = 17 THEN <<<<one[2], 3>>>> ELSE <<>>)
  IN PackWriteAll(w, <<<<skipped, 2>>>> \o heads \o ConcatMap(list, Body))
\* Makes a code for counts and writes it, as [w, sizes, bits]. The space is the size of the alphabet, which a symbol's own bits come from.
BrotliPutCode(w, counts, space) ==
  LET used == SelectSeq([i \in DOMAIN counts |-> i], LAMBDA i : counts[i] # 0)
      width == BrotliLog(space - 1) + 1
      depths == BrotliDepthsOf(counts, 15, 1)
      Swap(list, pair) == IF pair[2] > Len(list) THEN list ELSE IF depths[list[pair[2]]] < depths[list[pair[1]]] THEN [list EXCEPT ![pair[1]] = list[pair[2]], ![pair[2]] = list[pair[1]]] ELSE list
      sorted == WebFold(Swap, used, <<<<1, 2>>, <<1, 3>>, <<1, 4>>, <<2, 3>>, <<2, 4>>, <<3, 4>>>>)
      few == <<<<1, 2>>, <<Len(used) - 1, 2>>>> \o [i \in DOMAIN sorted |-> <<sorted[i] - 1, width>>] \o (IF Len(used) = 4 THEN <<<<IF depths[sorted[1]] = 1 THEN 1 ELSE 0, 1>>>> ELSE <<>>)
      none == Repeat(0, Len(counts)) \o <<>>
  IN IF Len(used) <= 1 THEN [w |-> PackWriteAll(w, <<<<1, 4>>, <<IF used = <<>> THEN 0 ELSE used[1] - 1, width>>>>), sizes |-> none, bits |-> none]
     ELSE [w |-> IF Len(used) <= 4 THEN PackWriteAll(w, few) ELSE BrotliPutTree(w, depths), sizes |-> depths, bits |-> BrotliBits(depths)]

\* The hash of five octets: the 16 bits on top of the product's lower 40, from the products of each octet as halves of 20 bits.
BrotliKeyRows ==
  LET Turned(half) == <<(256 * half[1] + (256 * half[2]) \div 1048576) % 1048576, (256 * half[2]) % 1048576>>
      First(octet) == <<(octet * 507189 + (octet * 498643) \div 1048576) % 1048576, (octet * 498643) % 1048576>>
      Row(octet, place) == WebFold(LAMBDA half, one : Turned(half), First(octet), [i \in 1..place |-> i])
  IN [place \in 1..5 |-> [octet \in 1..256 |-> Row(octet - 1, place - 1)] \o <<>>] \o <<>>
BrotliKey(data, at) ==
  LET rows == BrotliKeyRows
      one == rows[1][data[at + 1] + 1]
      two == rows[2][data[at + 2] + 1]
      three == rows[3][data[at + 3] + 1]
      four == rows[4][data[at + 4] + 1]
      five == rows[5][data[at + 5] + 1]
  IN ((one[1] + two[1] + three[1] + four[1] + five[1] + (one[2] + two[2] + three[2] + four[2] + five[2]) \div 1048576) % 1048576) \div 16
BrotliStoreAt(heads, data, at, sweep) == HeapSet(heads, ((BrotliKey(data, at) + 8 * ((at % (8 * sweep)) \div 8)) % 65536) + 1, at)
BrotliStoreRange(heads, data, at, end, sweep) == IF heads.size >= 0 /\ at >= end THEN heads ELSE BrotliStoreRange(BrotliStoreAt(heads, data, at, sweep), data, at + 1, end, sweep)
BrotliSame(data, one, other, count, most) == IF count = most THEN count ELSE IF data[one + count + 1] # data[other + count + 1] THEN count ELSE BrotliSame(data, one, other, count + 1, most)
BrotliScore(count, distance) == 1920 + 135 * count - 30 * BrotliLog(distance)
BrotliNoMatch == [size |-> 0, distance |-> 0, score |-> 2020]
\* The best earlier place for what comes at a position, as [heads, best]: the last distance, the hash's places and then the dictionary.
BrotliFindBest(z, heads, recent, at, most, start) ==
  LET data == z.data
      furthest == IF at < z.reach THEN at ELSE z.reach
      key == BrotliKey(data, at)
      places == [i \in 1..z.sweep |-> ((key + 8 * (i - 1)) % 65536) + 1]
      Octet(i) == IF i < Len(data) THEN data[i + 1] ELSE 0
      Try(best, from, score(_)) ==
        LET size == BrotliSame(data, from, at, 0, most)
        IN IF Octet(at + best.size) # Octet(from + best.size) THEN best ELSE IF size >= 4 /\ score(size) > best.score THEN [size |-> size, distance |-> at - from, score |-> score(size)] ELSE best
      none == [BrotliNoMatch EXCEPT !.size = start]
      last == IF recent[1] > at \/ recent[1] <= 0 THEN none ELSE Try(none, at - recent[1], LAMBDA size : 1935 + 135 * size)
      Look(best, place) == LET from == HeapGet(heads, place) IN IF from = at \/ at - from > furthest THEN best ELSE Try(best, from, LAMBDA size : BrotliScore(size, at - from))
      found == WebFold(Look, last, places)
  IN [heads |-> HeapSet(heads, places[((at \div 8) % z.sweep) + 1], at), best |-> IF z.shared = <<>> THEN found ELSE BrotliFindShared(z, key, at, most, furthest, found)]
\* A dictionary that both sides have lies further back than the window.
BrotliFindShared(z, key, at, most, furthest, best) ==
  LET from == HeapGet(z.places, key + 1)
      total == Len(z.shared)
      size == BrotliSameShared(z, from, at, 0, IF total - from < most THEN total - from ELSE most)
      distance == furthest + total - from
  IN IF from < 0 THEN best ELSE IF size >= 4 /\ BrotliScore(size, distance) > best.score THEN [size |-> size, distance |-> distance, score |-> BrotliScore(size, distance)] ELSE best
BrotliSameShared(z, from, at, count, most) == IF count >= most THEN count ELSE IF z.shared[from + count + 1] # z.data[at + count + 1] THEN count ELSE BrotliSameShared(z, from, at, count + 1, most)

\* Commands, [insert, copy, symbol, far, extra, count]: a distance's symbol and its extra bits.
BrotliDistanceCode(distance, recent) ==
  LET near == distance + 3 - recent[1]
      next == distance + 3 - recent[2]
  IN CASE distance = recent[1] -> 0 [] distance = recent[2] -> 1 [] near \in 0..6 -> <<8, 6, 4, 0, 5, 7, 9>>[near + 1] [] next \in 0..6 -> <<14, 12, 10, 1, 11, 13, 15>>[next + 1]
       [] distance = recent[3] -> 2 [] distance = recent[4] -> 3 [] OTHER -> distance + 15
BrotliLengthSymbol(insert, copy, isLast) ==
  LET first == PackLast(BrotliInsertBases, insert) - 1
      second == PackLast(BrotliCopyBases, copy) - 1
      cell == CHOOSE i \in 3..11 : BrotliCells[i] = <<8 * (first \div 8), 8 * (second \div 8)>>
      low == 8 * (first % 8) + (second % 8)
  IN IF isLast /\ first < 8 /\ second < 16 THEN (IF second < 8 THEN low ELSE low + 64) ELSE 64 * (cell - 1) + low
BrotliCommandOf(insert, copy, code) ==
  LET far == code - 12
      bucket == BrotliLog(far) - 1
      half == (far \div PackPowers[bucket]) % 2
  IN IF code < 16 THEN [insert |-> insert, copy |-> copy, symbol |-> BrotliLengthSymbol(insert, copy, code = 0), far |-> code, extra |-> 0, count |-> 0]
     ELSE [insert |-> insert, copy |-> copy, symbol |-> BrotliLengthSymbol(insert, copy, FALSE), far |-> 14 + 2 * bucket + half, extra |-> far - (2 + half) * PackPowers[bucket], count |-> bucket]
BrotliLastCommand(insert) == [insert |-> insert, copy |-> 0, symbol |-> BrotliLengthSymbol(insert, 4, FALSE), far |-> 16, extra |-> 0, count |-> 0]

\* Finds the commands for the octets from a position (CreateBackwardReferences). State r has at, insert, sparse (from where on places are
\* skipped), heads, recent, commands and literals.
BrotliReferences(z, r, end) ==
  LET found == BrotliFindBest(z, r.heads, r.recent, r.at, end - r.at, 0)
      near == BrotliDelay(z, [r EXCEPT !.heads = found.heads], found.best, end, 0)
      best == near.best
      at == near.r.at
      from == LET least == at + best.size - 4 * best.distance IN IF best.distance < best.size \div 4 /\ least > at + 2 THEN least ELSE at + 2
      stored == IF at + best.size < end - 7 THEN at + best.size ELSE end - 7
      code == BrotliDistanceCode(best.distance, near.r.recent)
      went == [near.r EXCEPT !.at = at + best.size, !.insert = 0, !.sparse = at + 2 * best.size + 64, !.heads = BrotliStoreRange(@, z.data, from, stored, z.sweep),
                 !.recent = IF code = 0 THEN @ ELSE <<best.distance, @[1], @[2], @[3]>>, !.commands = Append(@, BrotliCommandOf(near.r.insert, best.size, code)), !.literals = @ + near.r.insert]
      next == [r EXCEPT !.heads = found.heads, !.at = @ + 1, !.insert = @ + 1]
      isFar == next.at > r.sparse + 256
      limit == LET far == next.at + (IF isFar THEN 16 ELSE 8) IN IF far < end - 7 THEN far ELSE end - 7
  IN IF r.at + 8 >= end THEN r ELSE IF found.best.score > 2020 THEN BrotliReferences(z, went, end) ELSE IF next.at > r.sparse THEN BrotliReferences(z, BrotliJump(z, next, limit, IF isFar THEN 4 ELSE 2), end) ELSE BrotliReferences(z, next, end)
BrotliJump(z, r, limit, step) == IF r.at >= limit THEN r ELSE BrotliJump(z, [r EXCEPT !.heads = BrotliStoreAt(@, z.data, r.at, z.sweep), !.at = @ + step, !.insert = @ + step], limit, step)
\* A match that starts one octet later takes over where it is better by enough.
BrotliDelay(z, r, best, end, count) ==
  LET most == end - r.at - 1
      found == BrotliFindBest(z, r.heads, r.recent, r.at + 1, most, IF best.size - 1 < most THEN best.size - 1 ELSE most)
      here == [r EXCEPT !.heads = found.heads]
      next == [here EXCEPT !.at = @ + 1, !.insert = @ + 1]
  IN IF found.best.score < best.score + 175 THEN [r |-> here, best |-> best] ELSE IF count < 3 /\ next.at + 8 < end THEN BrotliDelay(z, next, found.best, end, count + 1) ELSE [r |-> next, best |-> found.best]

\* Meta-blocks (brotli_bit_stream.c).
BrotliPutSize(w, count) == LET nibbles == IF count <= 65536 THEN 4 ELSE BrotliLog(count - 1) \div 4 + 1 IN PackWriteAll(w, <<<<nibbles - 4, 2>>, <<count - 1, 4 * nibbles>>>>)
BrotliPutStored(w, data, from, count, isLast) ==
  LET put == PackRaw(PackPad(PackWrite(BrotliPutSize(PackWrite(w, 0, 1), count), 1, 1)), data, from + 1, from + count) IN IF isLast THEN PackPad(PackWrite(put, 3, 2)) ELSE put
BrotliPutBlock(w, z, from, count, isLast) ==
  LET data == z.data
      started == BrotliPutSize(IF isLast THEN PackWrite(w, 1, 2) ELSE PackWrite(w, 0, 1), count)
      head == PackWrite(IF isLast THEN started ELSE PackWrite(started, 0, 1), 0, 13)
      Add(counts, symbol) == [counts EXCEPT ![symbol + 1] = @ + 1]
      Count(acc, one) ==
        [literals |-> WebFold(Add, acc.literals, SubSeq(data, acc.at + 1, acc.at + one.insert)), commands |-> Add(acc.commands, one.symbol),
         distances |-> IF one.copy # 0 /\ one.symbol >= 128 THEN Add(acc.distances, one.far) ELSE acc.distances, at |-> acc.at + one.insert + one.copy]
      counts == WebFold(Count, [literals |-> Repeat(0, 256) \o <<>>, commands |-> Repeat(0, 704) \o <<>>, distances |-> Repeat(0, 140) \o <<>>, at |-> from], z.commands)
      literals == BrotliPutCode(head, counts.literals, 256)
      commands == BrotliPutCode(literals.w, counts.commands, 704)
      distances == BrotliPutCode(commands.w, counts.distances, IF z.isLarge THEN 140 ELSE 64)
      Put(acc, one) ==
        LET first == PackLast(BrotliInsertBases, one.insert)
            second == PackLast(BrotliCopyBases, IF one.copy = 0 THEN 4 ELSE one.copy)
            coded == PackWriteAll(acc.w, <<<<commands.bits[one.symbol + 1], commands.sizes[one.symbol + 1]>>, <<one.insert - BrotliInsertBases[first], BrotliInsertExtras[first]>>,
                       <<IF one.copy = 0 THEN 0 ELSE one.copy - BrotliCopyBases[second], BrotliCopyExtras[second]>>>>)
            body == BrotliPutLiterals(coded, data, acc.at + 1, acc.at + one.insert, literals)
        IN [at |-> acc.at + one.insert + one.copy,
            w |-> IF one.copy = 0 \/ one.symbol < 128 THEN body ELSE PackWriteAll(body, <<<<distances.bits[one.far + 1], distances.sizes[one.far + 1]>>, <<one.extra, one.count>>>>)]
      put == WebFold(Put, [at |-> from, w |-> distances.w], z.commands).w
  IN IF isLast THEN PackPad(put) ELSE put
BrotliPutLiterals(w, data, i, end, code) == IF w.count >= 0 /\ i > end THEN w ELSE BrotliPutLiterals(PackWrite(w, code.bits[data[i] + 1], code.sizes[data[i] + 1]), data, i + 1, end, code)
\* Octets that are nearly all literals are written as they are where a sample of them looks random (ShouldCompress).
BrotliIsDense(z, from, count) ==
  LET sample == [i \in 1..((count + 12) \div 13) |-> z.data[from + 13 * (i - 1) + 1]]
      counts == WebFold(LAMBDA acc, octet : [acc EXCEPT ![octet + 1] = @ + 1], Repeat(0, 256) \o <<>>, sample)
      Bits(number) == NumMul(NumFromInt(number), MathLogarithm("log2", NumFromInt(number)))
      entropy == WebFold(LAMBDA sum, number : IF number = 0 THEN sum ELSE NumSub(sum, Bits(number)), Bits(Len(sample)), counts)
  IN Len(z.commands) < count \div 256 + 2 /\ 100 * z.literals > 99 * count /\ NumLess(NumDivide(NumMul(NumFromInt(count), StrToNum(N("7.92"))), NumFromInt(13)), entropy)

\* The encoder's state: what data it has, how much of it has commands (at) and how much is written (from), and the octets that wait in out.
BrotliNewEncoder(params, shared) ==
  LET Param(key, default) == IF key \in DOMAIN params THEN params[key] ELSE default
      given == Param(1, 11)
      quality == IF given \in 0..11 THEN given ELSE IF given < 0 THEN 0 ELSE 11
      isLarge == Param(6, 0) # 0 /\ quality > 2
      most == IF isLarge THEN 30 ELSE 24
      window == LET size == Param(2, 22) IN IF size < 10 THEN 10 ELSE IF size > most THEN most ELSE size
      block == Param(3, 0)
      bits == IF quality < 2 THEN window ELSE IF quality < 4 THEN 14 ELSE IF block = 0 THEN (IF quality >= 9 /\ window > 16 THEN (IF window < 18 THEN window ELSE 18) ELSE 16) ELSE IF block < 16 THEN 16 ELSE IF block > 24 THEN 24 ELSE block
      shown == IF quality < 2 /\ window < 18 THEN 18 ELSE window
      head == IF isLarge THEN <<256 * shown + 17, 14>> ELSE IF shown = 16 THEN <<0, 1>> ELSE IF shown = 17 THEN <<1, 7>> ELSE IF shown > 17 THEN <<2 * (shown - 17) + 1, 4>> ELSE <<16 * (shown - 8) + 1, 7>>
      total == Len(shared)
      Place(heap, at) == HeapSet(heap, BrotliKey(shared, at) + 1, at)
  IN [quality |-> quality, sweep |-> IF quality < 3 THEN 1 ELSE IF quality = 3 THEN 2 ELSE 8, reach |-> PackPowers[window] - 16, block |-> PackPowers[bits], most |-> PackPowers[IF window < bits THEN (IF bits > 23 THEN 24 ELSE bits + 1) ELSE IF window > 23 THEN 24 ELSE window + 1],
      isLarge |-> isLarge, shared |-> shared, places |-> IF shared = <<>> THEN <<>> ELSE WebFold(Place, PackHeap(Repeat(0 - 1, 65536)), [i \in 1..(IF total < 5 THEN 0 ELSE total - 4) |-> i - 1]),
      data |-> <<>>, at |-> 0, from |-> 0, heads |-> PackHeap(Repeat(0, 65536)), recent |-> <<4, 11, 15, 16>>, saved |-> <<4, 11, 15, 16>>, commands |-> <<>>, insert |-> 0, literals |-> 0,
      w |-> PackWrite(PackNoBits, head[1], head[2]), out |-> <<>>, state |-> "open", isLost |-> FALSE]
\* Moves the whole octets of the writer to the output.
BrotliDrained(z) == [z EXCEPT !.out = @ \o ChunkValues(z.w.octets), !.w.octets = NoChunks]
\* A match that ends where the last block did goes on into this one.
BrotliExtended(z) ==
  LET size == Len(z.commands)
      last == z.commands[size]
      before == z.at - last.copy
      distance == z.recent[1]
      code == IF last.far < 16 THEN last.far ELSE (2 + (last.far % 2)) * PackPowers[last.count] + last.extra + 12
      furthest == IF before < z.reach THEN before ELSE z.reach
      more == BrotliSame(z.data, z.at - distance, z.at, 0, Len(z.data) - z.at)
  IN IF size = 0 \/ z.insert # 0 THEN z ELSE IF (code >= 16 /\ code - 15 # distance) \/ distance > furthest THEN z
     ELSE [z EXCEPT !.at = @ + more, !.commands[size].copy = @ + more, !.commands[size].symbol = BrotliLengthSymbol(last.insert, last.copy + more, last.far = 0)]
\* EncodeData: finds commands for what is new, and writes a meta-block at the end, for a flush or once there is enough.
BrotliEncode(z, isLast, isFlush) ==
  LET count == Len(z.data) - z.at
      stitched == IF count >= 7 /\ z.at >= 3 THEN [z EXCEPT !.heads = BrotliStoreRange(@, z.data, z.at - 3, z.at, z.sweep)] ELSE z
      ready == BrotliExtended(stitched)
      found == BrotliReferences(ready, [at |-> ready.at, insert |-> ready.insert, sparse |-> ready.at + 64, heads |-> ready.heads, recent |-> ready.recent, commands |-> ready.commands, literals |-> ready.literals], Len(z.data))
      did == [ready EXCEPT !.insert = found.insert + Len(z.data) - found.at, !.at = Len(z.data), !.heads = found.heads, !.recent = found.recent, !.commands = found.commands, !.literals = found.literals]
      whole == Len(z.data) - z.from
      waits == ~isLast /\ ~isFlush /\ whole + z.block <= z.most /\ (z.quality >= 4 \/ did.literals + Len(did.commands) < 12287) /\ did.literals < z.most \div 8 /\ Len(did.commands) < z.most \div 8
      full == IF did.insert = 0 THEN did ELSE [did EXCEPT !.commands = Append(@, BrotliLastCommand(did.insert)), !.literals = @ + did.insert, !.insert = 0]
      stored == [full EXCEPT !.recent = z.saved, !.w = BrotliPutStored(z.w, z.data, z.from, whole, isLast)]
      coded == [full EXCEPT !.w = BrotliPutBlock(z.w, full, z.from, whole, isLast)]
      put == IF whole = 0 THEN [full EXCEPT !.w = PackPad(PackWrite(@, 3, 2))] ELSE IF whole <= 2 THEN stored ELSE IF BrotliIsDense(full, z.from, whole) THEN stored ELSE IF whole + 4 < ChunkLen(coded.w.octets) THEN stored ELSE coded
  IN IF count = 0 /\ ~isLast /\ ~isFlush THEN z ELSE IF waits THEN did ELSE IF ~isLast /\ whole = 0 THEN full
     ELSE BrotliDrained([put EXCEPT !.from = Len(z.data), !.commands = <<>>, !.literals = 0, !.saved = put.recent])
\* BrotliEncoderCompressStream with operation 0 to process, 1 to flush, 2 to finish and 3 for metadata, which it takes all input for.
BrotliTake(z, input, i, operation) ==
  LET room == z.block - (Len(z.data) - z.at)
      count == IF Len(input) - i + 1 < room THEN Len(input) - i + 1 ELSE room
      next == [z EXCEPT !.data = @ \o SubSeq(input, i, i + count - 1)]
      isOver == i + count > Len(input)
      did == BrotliEncode(next, isOver /\ operation = 2, isOver /\ operation = 1)
  IN IF isOver /\ operation = 0 /\ count < room THEN next ELSE IF isOver THEN did ELSE BrotliTake(did, input, i + count, operation)
BrotliPadded(z) == IF z.w.count = 0 THEN z ELSE BrotliDrained([z EXCEPT !.w = PackPad(PackWrite(@, 6, 6))])
BrotliMetadata(z, input) ==
  LET flushed == IF Len(z.data) = z.from THEN z ELSE BrotliEncode(z, FALSE, TRUE)
      size == Len(input)
      octets == IF size <= 1 THEN size ELSE BrotliLog(size - 1) \div 8 + 1
      head == PackWriteAll(flushed.w, <<<<6, 4>>, <<octets, 2>>>> \o (IF size = 0 THEN <<>> ELSE <<<<size - 1, 8 * octets>>>>))
  IN BrotliDrained([flushed EXCEPT !.w = PackRaw(PackPad(head), input, 1, size)])
BrotliCompress(z, input, operation) ==
  LET done == BrotliTake(z, input, 1, operation)
  IN IF z.out # <<>> /\ input = <<>> THEN z ELSE IF z.state = "over" THEN [z EXCEPT !.isLost = input # <<>> \/ operation = 3]
     ELSE CASE operation = 3 -> BrotliMetadata(z, input) [] operation = 2 -> [done EXCEPT !.state = "over"] [] operation = 1 -> BrotliPadded(done) [] OTHER -> done

\* What a write does for the binding, as the slot zlib with out, left and room.
BrotliStream(zlib) ==
  IF zlib.stream # Absent THEN zlib.stream ELSE IF zlib.mode = "brotli encode" THEN BrotliNewEncoder(zlib.params, zlib.dictionary)
  ELSE [d |-> [PackStart("brotli") EXCEPT !.takesLarge = IF 1 \in DOMAIN zlib.params THEN zlib.params[1] # 0 ELSE FALSE, !.shared = zlib.dictionary], input |-> <<>>, given |-> 0]
BrotliCompressed(zlib, input, room, flush) ==
  LET did == BrotliCompress(BrotliStream(zlib), input, flush)
      count == IF Len(did.out) < room THEN Len(did.out) ELSE room
  IN [zlib EXCEPT !.stream = [did EXCEPT !.out = SubSeq(@, count + 1, Len(@))], !.out = SubSeq(did.out, 1, count), !.left = 0, !.room = room - count, !.flush = flush]
BrotliUnpacked(zlib, input, room, flush) ==
  LET stream == BrotliStream(zlib)
      all == stream.input \o input
      read == PackRun(stream.d, all)
      ran == IF read.mode \in {"done", "bad"} \/ read.left >= (IF read.mode = "literal" THEN read.insert ELSE 0) THEN read ELSE BrotliBad(read, read.at, "BLOCK_LENGTH_1")
      used == ran.at \div 8
      size == ran.out.size - stream.given
      count == IF size < room THEN size ELSE room
      rest == SubSeq(all, used + 1, Len(all))
      isDone == ran.mode = "done"
  IN [zlib EXCEPT !.stream = [d |-> [ran EXCEPT !.at = @ % 8], input |-> IF isDone THEN <<>> ELSE rest, given |-> stream.given + count], !.out = [i \in 1..count |-> HeapGet(ran.out, stream.given + i)] \o <<>>,
       !.left = IF isDone THEN Len(rest) ELSE 0, !.room = room - count, !.flush = flush, !.isComplete = isDone \/ count < size]
BrotliFault(zlib) ==
  LET stream == zlib.stream
      place == BrotliFaultAt(stream.d.fault)
  IN IF zlib.mode = "brotli encode" THEN (IF stream.isLost THEN [text |-> N("Compression failed"), code |-> N("ERR_BROTLI_COMPRESSION_FAILED"), number |-> 0 - 1] ELSE Absent)
     ELSE IF stream.d.mode = "bad" THEN [text |-> N("Decompression failed"), code |-> N("ERR_") \o BrotliFaults[place], number |-> 0 - place]
     ELSE IF zlib.flush = 2 /\ ~zlib.isComplete THEN [text |-> N("unexpected end of file"), code |-> N("Z_BUF_ERROR"), number |-> 0 - 5] ELSE Absent

NodeBases_zlib_BrotliEncoder == <<"Compression", "Async">>
NodeBases_zlib_BrotliDecoder == <<"Compression", "Async">>
Node_zlib_BrotliEncoder_new(s, nt, a) == NodeBrotliWrap(s, nt, "brotli encode")
Node_zlib_BrotliDecoder_new(s, nt, a) == NodeBrotliWrap(s, nt, "brotli decode")
NodeBrotliWrap(s, nt, mode) ==
  NodeZlibWrap(s, nt, [mode |-> mode, isUnzip |-> FALSE, params |-> <<>>, dictionary |-> <<>>, stream |-> Absent, flush |-> 0, isComplete |-> TRUE, hasOutput |-> FALSE, out |-> <<>>, left |-> 0, room |-> 0])
Node_zlib_BrotliEncoder_init(s, this, a) == NodeBrotliInit(s, this, a, LAMBDA key, value : key \in 0..8 /\ (key # 4 \/ value \in {0, 1}))
Node_zlib_BrotliDecoder_init(s, this, a) == NodeBrotliInit(s, this, a, LAMBDA key, value : key \in 0..1)
Node_zlib_BrotliEncoder_params(s, this, a) == Ok(s, Undefined)
Node_zlib_BrotliDecoder_params(s, this, a) == Ok(s, Undefined)
\* The parameters that a program gave, by their numbers. Those that it didn't are 2^32 - 1.
NodeZlibParams(s, v) ==
  LET octets == NodeBytesIn(s, v, 0, NodeLengthOf(s, v))
      Octet(key, i) == octets[4 * key + i]
      given == {key \in 0..(Len(octets) \div 4 - 1) : \E i \in 1..4 : Octet(key, i) # 255}
  IN [key \in given |-> Octet(key, 1) + 256 * Octet(key, 2) + 65536 * Octet(key, 3) + 16777216 * (IF Octet(key, 4) > 127 THEN Octet(key, 4) - 256 ELSE Octet(key, 4))] @@ <<>>
NodeBrotliInit(s, this, a, IsRight(_, _)) ==
  LET params == NodeZlibParams(s, a[1])
      dictionary == IF IsObject(Arg(a, 4)) THEN NodeOctets(s, a[4], NodeRaw) ELSE <<>>
      s1 == SetSlots(s, this, [zlib |-> [Slots(s, this).zlib EXCEPT !.params = params, !.dictionary = dictionary], result |-> a[2], told |-> a[3]])
      failed == NodeZlibFail(s1, this, [text |-> N("Setting parameter failed"), code |-> N("ERR_BROTLI_PARAM_SET_FAILED"), number |-> 0 - 1])
  IN IF \A key \in DOMAIN params : IsRight(key, params[key]) THEN Ok(s1, Undefined) ELSE NodeThrow(failed, "Error", N("ERR_ZLIB_INITIALIZATION_FAILED"), N("Initialization failed"))
