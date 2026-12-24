\* zlib's decompressor (inflate.c, inftrees.c). A step reads whole codes from the bits at hand: at is the next one, and what a step couldn't
\* use yet waits in hold with the part of an octet that is taken already.
InflateNew(bits, wrap) == InflateReset([bits |-> bits, wrap |-> wrap])
InflateReset(z) ==
  [bits |-> z.bits, wrap |-> z.wrap, window |-> z.bits, mode |-> "head", message |-> <<>>, hold |-> <<>>, skipped |-> 0, before |-> <<>>, isLast |-> FALSE, hasDictionary |-> FALSE,
   sum |-> FlateNoAdler, isGzip |-> FALSE, flags |-> 0, total |-> 0, size |-> 0, count |-> 0, distance |-> 0, sizes |-> <<>>, counts |-> <<0, 0, 0>>, codes |-> Absent, distances |-> Absent,
   input |-> <<>>, at |-> 0, room |-> 0, out |-> InflateNone, flush |-> 0, ended |-> ""]
InflateNone == [size |-> 0, pages |-> <<>>]
InflateBad(z, message) == [z EXCEPT !.mode = "bad", !.message = message]
InflateHas(z, count) == z.at + count <= 8 * Len(z.input)
InflateBits(z, count) == PackBits(z.input, z.at, count)
InflateWant(z) == [z EXCEPT !.ended = "want"]
InflateStop(z) == [z EXCEPT !.ended = "stop"]
InflateGo(z, mode, count) == [z EXCEPT !.mode = mode, !.at = @ + count]
InflateOctet(z, i) == z.input[z.at \div 8 + i]

\* A code from the lengths of its symbols, or Absent where they fit no code. Only a code for one symbol, or for none, may be incomplete.
InflateCode(sizes, needsAll) ==
  LET counts == WebFold(LAMBDA acc, size : IF size = 0 THEN acc ELSE [acc EXCEPT ![size] = @ + 1], Repeat(0, 15), sizes)
      left == WebFold(LAMBDA space, size : IF space < 0 THEN space ELSE 2 * space - counts[size], 1, [i \in 1..15 |-> i])
      longest == IF \A i \in 1..15 : counts[i] = 0 THEN 0 ELSE CHOOSE i \in 1..15 : counts[i] # 0 /\ \A j \in (i + 1)..15 : counts[j] = 0
      symbols == FoldLeftSeq([size \in 1..15 |-> IF counts[size] = 0 THEN <<>> ELSE SelectSeq([i \in DOMAIN sizes |-> i - 1] \o <<>>, LAMBDA i : sizes[i + 1] = size)])
  IN IF left < 0 \/ (longest > 0 /\ left > 0 /\ (needsAll \/ longest # 1)) THEN Absent ELSE [counts |-> counts, symbols |-> symbols, longest |-> longest]
\* The next symbol as [v, size], with v -1 where no symbol has the bits, or Empty where more bits must come.
InflateSymbol(z, code) == InflateSymbolFrom(z, code, 1, 0, 0, 0)
InflateSymbolFrom(z, code, size, value, first, index) ==
  LET next == value + InflateBits([z EXCEPT !.at = @ + size - 1], 1)
      count == code.counts[size]
  IN IF ~InflateHas(z, size) THEN Empty ELSE IF code.longest <= 1 /\ (code.longest = 0 \/ next - first >= count) THEN [v |-> 0 - 1, size |-> 1]
     ELSE IF next - first < count THEN [v |-> code.symbols[index + next - first + 1], size |-> size] ELSE InflateSymbolFrom(z, code, size + 1, 2 * next, 2 * (first + count), index + count)
InflateFixed == InflateCode(PackFixedSizes, TRUE)
InflateFixedDistances == InflateCode(Repeat(5, 32), TRUE)

\* The part of a gzip header that ends with a zero, or what there is of it.
InflateName(z, flag, next) ==
  LET from == z.at \div 8 + 1
      zero == InflateZero(z.input, from)
      end == IF zero = 0 THEN Len(z.input) ELSE zero
      sum == IF InflateHasFlag(z, 2) THEN FlateCrc(z.sum, SubSeq(z.input, from, end)) ELSE z.sum
      read == [z EXCEPT !.at = 8 * end, !.sum = sum]
  IN IF ~InflateHasFlag(z, flag) THEN [z EXCEPT !.mode = next] ELSE IF from > Len(z.input) THEN InflateWant(z) ELSE IF zero = 0 THEN InflateWant(read) ELSE [read EXCEPT !.mode = next]
InflateZero(octets, i) == IF i > Len(octets) THEN 0 ELSE IF octets[i] = 0 THEN i ELSE InflateZero(octets, i + 1)
InflateHasFlag(z, flag) == (z.flags \div flag) % 2 = 1
InflateHead(z) ==
  LET one == InflateOctet(z, 1)
      two == InflateOctet(z, 2)
      window == one \div 16 + 8
      zlib == [InflateGo(z, IF (two \div 32) % 2 = 1 THEN "dictionary" ELSE "type", 16) EXCEPT !.window = IF @ = 0 THEN window ELSE @, !.sum = FlateNoAdler, !.isGzip = FALSE]
  IN IF z.wrap = 0 THEN [z EXCEPT !.mode = "block"] ELSE IF ~InflateHas(z, 16) THEN InflateWant(z)
     ELSE IF z.wrap \in {2, 3} /\ one = 31 /\ two = 139 THEN [InflateGo(z, "flags", 16) EXCEPT !.window = IF @ = 0 THEN 15 ELSE @, !.sum = FlateCrc(FlateNoCrc, <<31, 139>>)]
     ELSE IF z.wrap = 2 \/ (256 * one + two) % 31 # 0 THEN InflateBad(z, N("incorrect header check")) ELSE IF one % 16 # 8 THEN InflateBad(z, N("unknown compression method"))
     ELSE IF window > 15 \/ (z.window # 0 /\ window > z.window) THEN InflateBad(z, N("invalid window size")) ELSE zlib
\* A part of the header of a known size, which its checksum has too.
InflatePart(z, count, next) ==
  LET octets == SubSeq(z.input, z.at \div 8 + 1, z.at \div 8 + count) IN [InflateGo(z, next, 8 * count) EXCEPT !.sum = IF InflateHasFlag(z, 2) THEN FlateCrc(@, octets) ELSE @]
InflateFlags(z) ==
  LET read == InflatePart([z EXCEPT !.flags = InflateOctet(z, 2)], 2, "time")
  IN IF ~InflateHas(z, 16) THEN InflateWant(z) ELSE IF InflateOctet(z, 1) # 8 THEN InflateBad(z, N("unknown compression method")) ELSE IF InflateOctet(z, 2) >= 32 THEN InflateBad(z, N("unknown header flags set")) ELSE read
InflateExtra(z) ==
  LET left == Len(z.input) - z.at \div 8
      count == FlateLess(z.size, left)
      read == [InflatePart(z, count, IF count = z.size THEN "name" ELSE "extra") EXCEPT !.size = @ - count]
  IN IF read.mode = "extra" THEN InflateWant(read) ELSE read
InflateHeadSum(z) ==
  IF ~InflateHasFlag(z, 2) THEN [z EXCEPT !.mode = "type", !.sum = FlateNoCrc, !.isGzip = TRUE] ELSE IF ~InflateHas(z, 16) THEN InflateWant(z)
  ELSE IF InflateOctet(z, 1) + 256 * InflateOctet(z, 2) # 65535 - z.sum[2] THEN InflateBad(z, N("header crc mismatch")) ELSE [InflateGo(z, "type", 16) EXCEPT !.sum = FlateNoCrc, !.isGzip = TRUE]
InflateDictionaryId(z) ==
  LET octets == SubSeq(z.input, z.at \div 8 + 1, z.at \div 8 + 4) IN
  IF ~InflateHas(z, 32) THEN InflateWant(z) ELSE [InflateGo(z, "learn", 32) EXCEPT !.sum = <<256 * octets[1] + octets[2], 256 * octets[3] + octets[4]>>]

InflateBlock(z) ==
  LET kind == InflateBits([z EXCEPT !.at = @ + 1], 2)
      read == [z EXCEPT !.at = @ + 3, !.isLast = InflateBits(z, 1) = 1]
  IN IF z.isLast THEN [z EXCEPT !.mode = "check", !.at = PackAlign(@)] ELSE IF ~InflateHas(z, 3) THEN InflateWant(z)
     ELSE CASE kind = 0 -> [read EXCEPT !.mode = "stored"] [] kind = 1 -> [read EXCEPT !.mode = "codes", !.codes = InflateFixed, !.distances = InflateFixedDistances]
            [] kind = 2 -> [read EXCEPT !.mode = "table"] [] OTHER -> InflateBad(read, N("invalid block type"))
InflateStored(z) ==
  LET now == [z EXCEPT !.at = PackAlign(@)]
      size == InflateOctet(now, 1) + 256 * InflateOctet(now, 2)
  IN IF ~InflateHas(now, 32) THEN InflateWant(now) ELSE IF size + InflateOctet(now, 3) + 256 * InflateOctet(now, 4) # 65535
     THEN InflateBad(now, N("invalid stored block lengths")) ELSE [InflateGo(now, "copy", 32) EXCEPT !.size = size]
InflateCopy(z) ==
  LET from == z.at \div 8
      count == FlateLess(z.size, FlateLess(Len(z.input) - from, z.room))
      octets == SubSeq(z.input, from + 1, from + count)
  IN IF z.size = 0 THEN [z EXCEPT !.mode = "type"] ELSE IF count = 0 THEN InflateStop(z)
     ELSE [z EXCEPT !.at = @ + 8 * count, !.size = @ - count, !.room = @ - count, !.out = HeapAppendFrom(@, octets, 1)]
InflateTable(z) ==
  LET counts == <<InflateBits(z, 5) + 257, InflateBits([z EXCEPT !.at = @ + 5], 5) + 1, InflateBits([z EXCEPT !.at = @ + 10], 4) + 4>>
  IN IF ~InflateHas(z, 14) THEN InflateWant(z) ELSE IF counts[1] > 286 \/ counts[2] > 30 THEN InflateBad(z, N("too many length or distance symbols")) ELSE [InflateGo(z, "sizes", 14) EXCEPT !.counts = counts]
InflateSizes(z) ==
  LET read == [i \in 1..z.counts[3] |-> InflateBits([z EXCEPT !.at = @ + 3 * (i - 1)], 3)]
      sizes == [symbol \in 1..19 |-> LET i == CHOOSE j \in 1..19 : PackSizeOrder[j] = symbol - 1 IN IF i <= z.counts[3] THEN read[i] ELSE 0] \o <<>>
      code == InflateCode(sizes, TRUE)
  IN IF ~InflateHas(z, 3 * z.counts[3]) THEN InflateWant(z) ELSE IF code = Absent THEN InflateBad(z, N("invalid code lengths set")) ELSE [InflateGo(z, "lengths", 3 * z.counts[3]) EXCEPT !.codes = code, !.sizes = <<>>]
InflateLengths(z) ==
  LET all == z.counts[1] + z.counts[2]
      symbol == InflateSymbol(z, z.codes)
      extra == CASE symbol.v = 16 -> 2 [] symbol.v = 17 -> 3 [] symbol.v = 18 -> 7 [] OTHER -> 0
      value == IF symbol.v < 0 THEN 0 ELSE symbol.v
      count == IF value < 16 THEN 1 ELSE (IF value = 18 THEN 11 ELSE 3) + InflateBits([z EXCEPT !.at = @ + symbol.size], extra)
      size == IF value < 16 THEN value ELSE IF value = 16 THEN z.sizes[Len(z.sizes)] ELSE 0
      isBad == value = 16 /\ z.sizes = <<>>
      codes == InflateCode(SubSeq(z.sizes, 1, z.counts[1]), FALSE)
      distances == InflateCode(SubSeq(z.sizes, z.counts[1] + 1, all), FALSE)
  IN IF Len(z.sizes) = all THEN
       (IF z.sizes[257] = 0 THEN InflateBad(z, N("invalid code -- missing end-of-block")) ELSE IF codes = Absent THEN InflateBad(z, N("invalid literal/lengths set"))
        ELSE IF distances = Absent THEN InflateBad(z, N("invalid distances set")) ELSE [z EXCEPT !.mode = "codes", !.codes = codes, !.distances = distances])
     ELSE IF symbol = Empty THEN InflateWant(z) ELSE IF ~InflateHas(z, symbol.size + extra) THEN InflateWant(z)
     ELSE IF isBad THEN InflateBad(z, N("invalid bit length repeat")) ELSE IF Len(z.sizes) + count > all THEN InflateBad(z, N("invalid bit length repeat"))
     ELSE [z EXCEPT !.at = @ + symbol.size + extra, !.sizes = @ \o Repeat(size, count)]
\* A literal, a match or the end of a block. A match waits for room before its distance is looked at.
InflateCodes(z) ==
  LET symbol == InflateSymbol(z, z.codes)
      after == [z EXCEPT !.at = @ + symbol.size]
      i == symbol.v - 256
      sized == [after EXCEPT !.at = @ + PackSizeExtras[i]]
      size == PackSizeBases[i] + InflateBits(after, PackSizeExtras[i])
      far == InflateSymbol(sized, z.distances)
      then == [sized EXCEPT !.at = @ + far.size]
      extra == PackDistanceExtra(far.v)
      distance == PackDistanceBases[far.v + 1] + InflateBits(then, extra)
  IN IF symbol = Empty THEN InflateWant(z)
     ELSE CASE symbol.v = 0 - 1 \/ symbol.v > 285 -> InflateBad(after, N("invalid literal/length code"))
            [] symbol.v < 256 -> IF z.room = 0 THEN [after EXCEPT !.mode = "literal", !.size = symbol.v] ELSE [after EXCEPT !.out = HeapAppend(@, symbol.v), !.room = @ - 1]
            [] symbol.v = 256 -> [after EXCEPT !.mode = "type"]
            [] OTHER -> IF ~InflateHas(after, PackSizeExtras[i]) THEN InflateWant(z) ELSE IF far = Empty THEN InflateWant(z)
                        ELSE IF far.v < 0 \/ far.v > 29 THEN InflateBad(then, N("invalid distance code")) ELSE IF ~InflateHas(then, extra) THEN InflateWant(z)
                        ELSE [then EXCEPT !.at = @ + extra, !.mode = "match", !.size = size, !.distance = distance]
InflateMatch(z) ==
  LET octets == InflateMatched(z, FlateLess(z.size, z.room), 1, <<>>) IN
  IF z.room = 0 THEN InflateStop(z) ELSE IF z.distance > z.out.size + Len(z.before) THEN InflateBad(z, N("invalid distance too far back"))
  ELSE [z EXCEPT !.out = HeapAppendFrom(@, octets, 1), !.room = @ - Len(octets), !.size = @ - Len(octets), !.mode = IF z.size = Len(octets) THEN "codes" ELSE "match"]
InflateMatched(z, count, i, acc) ==
  LET place == z.out.size + i - z.distance
      octet == IF i > z.distance THEN acc[i - z.distance] ELSE IF place > 0 THEN HeapGet(z.out, place) ELSE z.before[Len(z.before) + place]
  IN IF i > count THEN acc ELSE InflateMatched(z, count, i + 1, Append(acc, octet))
InflateCheck(z) ==
  LET sum == InflateSummed(z)
      from == z.at \div 8
      octets == SubSeq(z.input, from + 1, from + 4)
      right == IF z.isGzip THEN Reverse(FlateOctets(<<65535 - sum[1], 65535 - sum[2]>>)) ELSE FlateOctets(sum)
  IN IF z.wrap = 0 THEN [z EXCEPT !.mode = "done"] ELSE IF ~InflateHas(z, 32) THEN InflateWant(z) ELSE IF octets # right THEN InflateBad(z, N("incorrect data check")) ELSE InflateGo(z, IF z.isGzip THEN "total" ELSE "done", 32)
InflateTotal(z) ==
  LET size == z.total + z.out.size
      from == z.at \div 8
  IN IF ~InflateHas(z, 32) THEN InflateWant(z) ELSE IF SubSeq(z.input, from + 1, from + 4) # <<size % 256, (size \div 256) % 256, (size \div 65536) % 256, size \div 16777216>> THEN InflateBad(z, N("incorrect length check"))
     ELSE InflateGo(z, "done", 32)
InflateSummed(z) == IF z.wrap = 0 \/ z.out.size = 0 THEN z.sum ELSE IF z.isGzip THEN FlateCrc(z.sum, FoldLeftSeq(z.out.pages)) ELSE FlateAdler(z.sum, FoldLeftSeq(z.out.pages))
InflateStep(z) ==
  CASE z.mode = "codes" -> InflateCodes(z)
    [] z.mode = "match" -> InflateMatch(z)
    [] z.mode = "literal" -> IF z.room = 0 THEN InflateStop(z) ELSE [z EXCEPT !.out = HeapAppend(@, z.size), !.room = @ - 1, !.mode = "codes"]
    [] z.mode = "head" -> InflateHead(z)
    [] z.mode = "flags" -> InflateFlags(z)
    [] z.mode = "time" -> IF InflateHas(z, 32) THEN InflatePart(z, 4, "system") ELSE InflateWant(z)
    [] z.mode = "system" -> IF InflateHas(z, 16) THEN InflatePart(z, 2, "extra size") ELSE InflateWant(z)
    [] z.mode = "extra size" -> IF ~InflateHasFlag(z, 4) THEN [z EXCEPT !.mode = "name"] ELSE IF InflateHas(z, 16) THEN [InflatePart(z, 2, "extra") EXCEPT !.size = InflateOctet(z, 1) + 256 * InflateOctet(z, 2)] ELSE InflateWant(z)
    [] z.mode = "extra" -> InflateExtra(z)
    [] z.mode = "name" -> InflateName(z, 8, "comment")
    [] z.mode = "comment" -> InflateName(z, 16, "head sum")
    [] z.mode = "head sum" -> InflateHeadSum(z)
    [] z.mode = "dictionary" -> InflateDictionaryId(z)
    [] z.mode = "learn" -> IF z.hasDictionary THEN [z EXCEPT !.mode = "type", !.sum = FlateNoAdler] ELSE [z EXCEPT !.ended = "learn"]
    [] z.mode = "type" -> IF z.flush = 5 THEN InflateStop(z) ELSE [z EXCEPT !.mode = "block"]
    [] z.mode = "block" -> InflateBlock(z)
    [] z.mode = "stored" -> InflateStored(z)
    [] z.mode = "copy" -> InflateCopy(z)
    [] z.mode = "table" -> InflateTable(z)
    [] z.mode = "sizes" -> InflateSizes(z)
    [] z.mode = "lengths" -> InflateLengths(z)
    [] z.mode = "check" -> InflateCheck(z)
    [] z.mode = "total" -> InflateTotal(z)
    [] z.mode = "done" -> [z EXCEPT !.ended = "end"]
    [] z.mode = "bad" -> [z EXCEPT !.ended = "bad"]
InflateLoop(z) == IF z.ended # "" THEN z ELSE InflateLoop(InflateStep(z))
\* inflate(): as [z, code], where z has the output, how many octets of the input it took (at) and the room left.
InflateRun(z, input, room, flush) ==
  LET did == InflateLoop([z EXCEPT !.input = z.hold \o input, !.at = z.skipped, !.room = room, !.out = InflateNone, !.flush = flush, !.ended = "", !.mode = IF @ = "type" THEN "block" ELSE @])
      octets == FoldLeftSeq(did.out.pages)
      taken == IF did.ended = "want" THEN Len(did.input) ELSE (did.at + 7) \div 8
      from == did.at \div 8
      all == z.before \o octets
      size == 2^did.window
      used == taken - Len(z.hold)
      isIdle == used = 0 /\ octets = <<>>
      code == CASE did.ended = "learn" -> 2 [] did.ended = "end" -> 1 [] did.ended = "bad" -> 0 - 3 [] isIdle \/ flush = 4 -> 0 - 5 [] OTHER -> 0
      next == [did EXCEPT !.hold = SubSeq(did.input, from + 1, taken), !.skipped = did.at % 8, !.input = <<>>, !.at = used, !.out = octets, !.total = @ + Len(octets),
                 !.sum = IF did.mode \in {"dictionary", "learn", "total", "done", "bad"} THEN did.sum ELSE InflateSummed(did), !.before = IF Len(all) > size THEN SubSeq(all, Len(all) - size + 1, Len(all)) ELSE all]
  IN [z |-> next, code |-> code]
InflateLearn(z, octets) ==
  LET all == z.before \o octets
      size == 2^z.window
      learned == [z EXCEPT !.hasDictionary = TRUE, !.before = IF Len(all) > size THEN SubSeq(all, Len(all) - size + 1, Len(all)) ELSE all]
  IN IF z.wrap # 0 /\ z.mode # "learn" THEN [z |-> z, code |-> 0 - 2] ELSE IF z.mode = "learn" /\ FlateAdler(FlateNoAdler, octets) # z.sum THEN [z |-> z, code |-> 0 - 3] ELSE [z |-> learned, code |-> 0]
