\* WebAssembly's vector instructions (WebAssembly 3.0 §4.3.7 and §4.6.4), by their number after the prefix 0xFD. A lane of one or two octets is an
\* integer, with or without its sign, and one of four or eight is an i32 or i64 (or its float's bits), so that most instructions run a scalar one
\* on each lane. Where a relaxed instruction has a choice, it does as V8 does on
\* arm64: as the one that isn't relaxed, or with one rounding for madd and nmadd.
WasmLanes(vector, width, isSigned) ==
  LET Lane(i) == LET part == SubSeq(vector, width * (i - 1) + 1, width * i)
                     x == WasmLittle(part)
                 IN IF width = 8 THEN BytesBigNat(part) ELSE IF isSigned /\ width < 4 THEN WasmExtend32(x, 8 * width) ELSE x
  IN [i \in 1..(Len(vector) \div width) |-> Lane(i)] \o <<>>
WasmLaneOctets(width, x) == IF width = 8 THEN BigNatBytes(x, 8) \o <<>> ELSE WasmOctets(x, width)
WasmVector(width, lanes) == LET parts == [i \in DOMAIN lanes |-> WasmLaneOctets(width, lanes[i])] \o <<>> IN FoldLeftSeq(parts)
WasmHalf(lanes, isHigh) == LET half == Len(lanes) \div 2 IN IF isHigh THEN SubSeq(lanes, half + 1, 2 * half) ELSE SubSeq(lanes, 1, half)
WasmEight == Repeat(0, 8) \o <<>>

\* The scalar relation and the width of 35 to 76 and 214 to 219.
WasmRelationOf(n) ==
  CASE n <= 44 -> <<n + 35, 1>>
    [] n <= 54 -> <<n + 25, 2>>
    [] n <= 64 -> <<n + 15, 4>>
    [] n <= 70 -> <<n + 26, 4>>
    [] n <= 76 -> <<n + 26, 8>>
    [] n <= 216 -> <<n - 133, 8>>
    [] OTHER -> <<2 * n - 349, 8>>
WasmRelate(n, x, y) ==
  LET row == WasmRelationOf(n)
      isSigned == n % 2 = 1
      ones == WasmLanes(x, row[2], isSigned)
      twos == WasmLanes(y, row[2], isSigned)
      parts == [i \in DOMAIN ones |-> Repeat(IF WasmBinary(row[1], ones[i], twos[i]) = 1 THEN 255 ELSE 0, row[2]) \o <<>>] \o <<>>
  IN FoldLeftSeq(parts)
WasmBits(op, x, y) == [i \in 1..16 |-> BitwiseInt(op, x[i], y[i])] \o <<>>
WasmFlip(x) == [i \in 1..16 |-> 255 - x[i]] \o <<>>
WasmSelect(x, y, mask) == WasmBits("or", WasmBits("and", x, mask), WasmBits("and", y, WasmFlip(mask)))
WasmClamp(x, least, most) == IF x < least THEN least ELSE IF x > most THEN most ELSE x

\* The scalar instruction, the width it takes and the width it gives, of those that work on each lane of one vector.
WasmFloatUnaryOf(n) ==
  CASE n \in 103..106 -> <<n + 38, 4, 4>>
    [] n \in {224, 225} -> <<n - 85, 4, 4>>
    [] n = 227 -> <<145, 4, 4>>
    [] n \in {116, 117} -> <<n + 39, 8, 8>>
    [] n = 122 -> <<157, 8, 8>>
    [] n = 148 -> <<158, 8, 8>>
    [] n \in {236, 237} -> <<n - 83, 8, 8>>
    [] n = 239 -> <<159, 8, 8>>
    [] n \in {250, 251} -> <<n - 72, 4, 4>>
    [] n = 94 -> <<182, 8, 4>>
    [] OTHER -> <<>>
WasmAbs(x) == IF x < 0 THEN 0 - x ELSE x
WasmCount(x) == IF x = 0 THEN 0 ELSE (x % 2) + WasmCount(x \div 2)
WasmVectorUnary(n, v) ==
  LET row == WasmFloatUnaryOf(n)
      Each(width, isSigned, given, Do(_)) == LET lanes == WasmLanes(v, width, isSigned) IN WasmVector(given, [i \in DOMAIN lanes |-> Do(lanes[i])] \o <<>>)
      narrow == IF n < 99 THEN 1 ELSE 2
      Pairs(width, isSigned) == LET lanes == WasmLanes(v, width, isSigned) IN WasmVector(2 * width, [i \in 1..(Len(lanes) \div 2) |-> lanes[2 * i - 1] + lanes[2 * i]] \o <<>>)
      extended == CASE n < 139 -> 1 [] n < 171 -> 2 [] OTHER -> 4
      part == (n - (CASE extended = 1 -> 135 [] extended = 2 -> 167 [] extended = 4 -> 199))
      half == WasmHalf(WasmLanes(v, extended, part < 2), part % 2 = 1)
      wide == IF extended < 4 THEN half ELSE [i \in DOMAIN half |-> IF part < 2 THEN WasmLong(half[i]) ELSE WasmNatOf(half[i])] \o <<>>
      saturated == IF n >= 257 THEN n - 257 ELSE IF n < 252 THEN n - 248 ELSE n - 250
  IN CASE n = 94 -> Each(8, FALSE, 4, LAMBDA x : WasmUnary(182, x)) \o WasmEight
       [] row # <<>> -> Each(row[2], TRUE, row[3], LAMBDA x : WasmUnary(row[1], x))
       [] n = 77 -> WasmFlip(v)
       [] n = 95 -> LET low == WasmHalf(WasmLanes(v, 4, TRUE), FALSE) IN WasmVector(8, <<WasmUnary(187, low[1]), WasmUnary(187, low[2])>>)
       [] n \in {96, 128} -> Each(narrow, TRUE, narrow, WasmAbs)
       [] n \in {97, 129} -> Each(narrow, TRUE, narrow, LAMBDA x : 0 - x)
       [] n = 98 -> Each(1, FALSE, 1, WasmCount)
       [] n = 160 -> Each(4, TRUE, 4, LAMBDA x : IF x < 0 THEN WasmBinary(107, 0, x) ELSE x)
       [] n = 161 -> Each(4, TRUE, 4, LAMBDA x : WasmBinary(107, 0, x))
       [] n = 192 -> Each(8, TRUE, 8, LAMBDA x : IF WasmIsNegative64(x) THEN WasmBinary(125, <<>>, x) ELSE x)
       [] n = 193 -> Each(8, TRUE, 8, LAMBDA x : WasmBinary(125, <<>>, x))
       [] n \in {124, 125} -> Pairs(1, n = 124)
       [] n \in {126, 127} -> Pairs(2, n = 126)
       [] n \in (135..138) \cup (167..170) \cup (199..202) -> WasmVector(2 * extended, wide)
       [] n \in {254, 255} -> LET low == WasmHalf(WasmLanes(v, 4, TRUE), FALSE) IN WasmVector(8, <<WasmUnary(n - 71, low[1]), WasmUnary(n - 71, low[2])>>)
       [] OTHER -> IF saturated < 2 THEN Each(4, TRUE, 4, LAMBDA x : WasmSaturated(saturated, x)) ELSE Each(8, TRUE, 4, LAMBDA x : WasmSaturated(saturated, x)) \o WasmEight

\* The integer instructions on lanes of one and two octets, numbered as those of one.
WasmNarrowBinary(k, bits, x, y) ==
  LET most == 2 ^ (bits - 1) IN
  CASE k = 110 -> x + y
    [] k = 111 -> WasmClamp(x + y, 0 - most, most - 1)
    [] k = 112 -> WasmClamp(x + y, 0, 2 * most - 1)
    [] k = 113 -> x - y
    [] k = 114 -> WasmClamp(x - y, 0 - most, most - 1)
    [] k = 115 -> WasmClamp(x - y, 0, 2 * most - 1)
    [] k = 117 -> x * y
    [] k \in {118, 119} -> IF y < x THEN y ELSE x
    [] k \in {120, 121} -> IF y > x THEN y ELSE x
    [] k = 123 -> (x + y + 1) \div 2
    [] k = 98 -> WasmClamp((x * y + 16384) \div 32768, 0 - 32768, 32767)
WasmWideBinaryOf(n) ==
  CASE n = 174 -> <<106, 4>> [] n = 177 -> <<107, 4>> [] n = 181 -> <<108, 4>>
    [] n = 206 -> <<124, 8>> [] n = 209 -> <<125, 8>> [] n = 213 -> <<126, 8>>
    [] n \in 228..233 -> <<n - 82, 4>>
    [] n \in 240..245 -> <<n - 80, 8>>
    [] n \in {269, 270} -> <<n - 119, 4>>
    [] n \in {271, 272} -> <<n - 107, 8>>
    [] OTHER -> <<>>
WasmVectorBinary(n, x, y) ==
  LET row == WasmWideBinaryOf(n)
      Each(width, isSigned, given, Do(_, _)) ==
        LET ones == WasmLanes(x, width, isSigned)
            twos == WasmLanes(y, width, isSigned)
        IN WasmVector(given, [i \in DOMAIN ones |-> Do(ones[i], twos[i])] \o <<>>)
      isByte == n < 128
      k == IF isByte THEN n ELSE IF n = 273 THEN 98 ELSE n - 32
      \* How extmul names its half and its sign.
      part == (n % 32) - 28
      from == CASE n < 188 -> 1 [] n < 220 -> 2 [] OTHER -> 4
      Halves(v) == WasmHalf(WasmLanes(v, from, part < 2), part % 2 = 1)
      Product(a, b) == IF from < 4 THEN WasmBinary(108, a, b) ELSE IF part < 2 THEN WasmBinary(126, WasmLong(a), WasmLong(b)) ELSE WasmBinary(126, WasmNatOf(a), WasmNatOf(b))
      products == [i \in 1..(8 \div from) |-> Product(Halves(x)[i], Halves(y)[i])] \o <<>>
      Dots(width) ==
        LET ones == WasmLanes(x, width, TRUE)
            twos == WasmLanes(y, width, TRUE)
        IN WasmVector(2 * width, [i \in 1..(8 \div width) |-> WasmBinary(106, ones[2 * i - 1] * twos[2 * i - 1], ones[2 * i] * twos[2 * i])] \o <<>>)
      wide == IF n < 128 THEN 2 ELSE 4
      least == IF n % 2 = 1 THEN 0 - (2 ^ (4 * wide - 1)) ELSE 0
      most == IF n % 2 = 1 THEN 2 ^ (4 * wide - 1) - 1 ELSE 2 ^ (4 * wide) - 1
      both == WasmLanes(x, wide, TRUE) \o WasmLanes(y, wide, TRUE)
      relation == IF n \in 234..235 THEN 93 ELSE 99
      size == IF n \in 234..235 THEN 4 ELSE 8
  IN CASE n \in (35..76) \cup (214..219) -> WasmRelate(n, x, y)
       [] n \in {14, 256} -> [i \in 1..16 |-> IF y[i] < 16 THEN x[y[i] + 1] ELSE 0] \o <<>>
       [] n = 78 -> WasmBits("and", x, y)
       [] n = 79 -> WasmBits("and", x, WasmFlip(y))
       [] n = 80 -> WasmBits("or", x, y)
       [] n = 81 -> WasmBits("xor", x, y)
       [] row # <<>> -> Each(row[2], TRUE, row[2], LAMBDA a, b : WasmBinary(row[1], a, b))
       [] n \in {101, 102, 133, 134} -> WasmVector(wide \div 2, [i \in DOMAIN both |-> WasmClamp(both[i], least, most)] \o <<>>)
       [] n \in 182..185 -> Each(4, TRUE, 4, LAMBDA a, b : IF (WasmBinary(IF n % 2 = 0 THEN 72 ELSE 73, b, a) = 1) = (n < 184) THEN b ELSE a)
       [] n = 186 -> Dots(2)
       [] n = 274 -> Dots(1)
       [] n \in (156..159) \cup (188..191) \cup (220..223) -> WasmVector(2 * from, products)
       [] n \in {234, 246} -> Each(size, TRUE, size, LAMBDA a, b : IF WasmBinary(relation, b, a) = 1 THEN b ELSE a)
       [] n \in {235, 247} -> Each(size, TRUE, size, LAMBDA a, b : IF WasmBinary(relation, a, b) = 1 THEN b ELSE a)
       [] OTHER -> LET width == IF isByte THEN 1 ELSE 2 IN Each(width, k \in {98, 110, 111, 113, 114, 117, 118, 120}, width, LAMBDA a, b : WasmNarrowBinary(k, 8 * width, a, b))
WasmVectorShift(n, v, count) ==
  LET base == CASE n < 110 -> 107 [] n < 142 -> 139 [] n < 174 -> 171 [] OTHER -> 203
      width == CASE base = 107 -> 1 [] base = 139 -> 2 [] base = 171 -> 4 [] base = 203 -> 8
      bits == count % (8 * width)
      lanes == WasmLanes(v, width, n - base = 1)
      Shift(x) == IF width = 8 THEN WasmBinary(134 + n - base, x, BNFromInt(bits)) ELSE WasmBinary(116 + n - base, x, bits)
  IN WasmVector(width, [i \in DOMAIN lanes |-> Shift(lanes[i])] \o <<>>)
WasmVectorTernary(n, x, y, z) ==
  LET width == IF n < 263 THEN 4 ELSE 8
      ones == WasmLanes(x, width, TRUE)
      twos == WasmLanes(y, width, TRUE)
      threes == WasmLanes(z, width, TRUE)
      Fused(i) ==
        LET one == IF width = 4 THEN WasmNum32(ones[i]) ELSE WasmNum64(ones[i])
            two == IF width = 4 THEN WasmNum32(twos[i]) ELSE WasmNum64(twos[i])
            three == IF width = 4 THEN WasmNum32(threes[i]) ELSE WasmNum64(threes[i])
            fused == WasmFused(IF n % 2 = 1 THEN one ELSE NumNeg(one), two, three, width = 8)
        IN IF width = 4 THEN WasmBits32(fused) ELSE WasmBits64(fused)
      bytes == WasmLanes(x, 1, TRUE)
      others == WasmLanes(y, 1, TRUE)
      sums == WasmLanes(z, 4, TRUE)
      Dot(i) == bytes[4 * i - 3] * others[4 * i - 3] + bytes[4 * i - 2] * others[4 * i - 2] + bytes[4 * i - 1] * others[4 * i - 1] + bytes[4 * i] * others[4 * i]
  IN CASE n \in {82} \cup (265..268) -> WasmSelect(x, y, z)
       [] n = 275 -> WasmVector(4, [i \in 1..4 |-> WasmBinary(106, Dot(i), sums[i])] \o <<>>)
       [] OTHER -> WasmVector(width, [i \in DOMAIN ones |-> Fused(i)] \o <<>>)
\* any_true, all_true and bitmask.
WasmVectorTest(n, v) ==
  LET width == CASE n \in {99, 100} -> 1 [] n \in {131, 132} -> 2 [] n \in {163, 164} -> 4 [] n \in {195, 196} -> 8 [] OTHER -> 1
      count == 16 \div width
      Mask[i \in 0..count] == IF i = 0 THEN 0 ELSE Mask[i - 1] + (IF v[width * i] >= 128 THEN 2 ^ (i - 1) ELSE 0)
  IN CASE n = 83 -> WasmBool(v # WasmZeros)
       [] n \in {99, 131, 163, 195} -> WasmBool(\A i \in 1..count : \E j \in 1..width : v[width * (i - 1) + j] # 0)
       [] OTHER -> Mask[count]

WasmWithLane(v, width, lane, octets) == SubSeq(v, 1, width * lane) \o octets \o SubSeq(v, width * (lane + 1) + 1, 16)
WasmLaneAt(v, width, lane) == SubSeq(v, width * lane + 1, width * (lane + 1))
\* What a load of octets gives, where v is the vector that a load of one lane changes.
WasmVectorLoaded(n, octets, v, lane) ==
  LET count == Len(octets)
      width == CASE n <= 2 -> 1 [] n <= 4 -> 2 [] OTHER -> 4
      lanes == WasmLanes(octets, width, n % 2 = 1)
  IN CASE n = 0 -> octets
       [] n \in 1..4 -> WasmVector(2 * width, lanes)
       [] n \in {5, 6} -> WasmVector(8, [i \in DOMAIN lanes |-> IF n = 5 THEN WasmLong(lanes[i]) ELSE WasmNatOf(lanes[i])] \o <<>>)
       [] n \in 7..10 -> FoldLeftSeq(Repeat(octets, 16 \div count) \o <<>>)
       [] n \in {92, 93} -> octets \o SubSeq(WasmZeros, 1, 16 - count)
       [] OTHER -> WasmWithLane(v, count, lane, octets)
WasmStepVectorAccess(m, code, n) ==
  LET address == m.here.memories[code[2]]
      block == m.blocks[address]
      size == Len(m.stack)
      width == WasmVectorWidths[n]
      hasVector == n = 11 \/ (n >= 84 /\ n <= 91)
      isStore == n = 11 \/ (n >= 88 /\ n <= 91)
      taken == IF hasVector THEN 2 ELSE 1
      v == IF hasVector THEN m.stack[size] ELSE <<>>
      lane == IF n >= 84 /\ n <= 91 THEN code[4] ELSE 0
      at == WasmPlace(m.stack[size - taken + 1], HeapGet(m.w.memories, address).type.is64, code[3], width, block.size)
  IN IF at < 0 THEN WasmTrap(m, WasmOutside)
     ELSE IF isStore THEN [m EXCEPT !.blocks[address] = BlockStore(@, at, WasmLaneAt(v, width, lane)), !.stack = WasmLess(@, 2), !.pc = @ + 1]
     ELSE WasmGive(m, taken, WasmVectorLoaded(n, BlockBytes(block, at, width), v, lane))
WasmSplatWidths == <<1, 2, 4, 8, 4, 8>>
WasmStepLane(m, code, n) ==
  LET size == Len(m.stack)
      top == m.stack[size]
      width == 16 \div WasmLaneCounts[n - 20]
      isReplacing == n \in {23, 26, 28, 30, 32, 34}
      octets == WasmLaneAt(top, width, code[2])
      x == IF width = 8 THEN BytesBigNat(octets) ELSE WasmLittle(octets)
  IN IF isReplacing THEN WasmGive(m, 2, WasmWithLane(m.stack[size - 1], width, code[2], WasmLaneOctets(width, top)))
     ELSE WasmGive(m, 1, IF n \in {21, 24} THEN WasmExtend32(x, 8 * width) ELSE x)
WasmStepVector(m, code, n) ==
  LET size == Len(m.stack)
      top == m.stack[size]
      types == WasmVectorTypes(n)
      both == m.stack[size - 1] \o top
      width == WasmSplatWidths[n - 14]
  IN CASE n <= 11 \/ (n >= 84 /\ n <= 93) -> WasmStepVectorAccess(m, code, n)
       [] n = 13 -> WasmGive(m, 2, [i \in 1..16 |-> both[code[2][i] + 1]] \o <<>>)
       [] n \in 15..20 -> WasmGive(m, 1, FoldLeftSeq(Repeat(WasmLaneOctets(width, top), 16 \div width) \o <<>>))
       [] n \in 21..34 -> WasmStepLane(m, code, n)
       [] Len(types[1]) = 3 -> WasmGive(m, 3, WasmVectorTernary(n, m.stack[size - 2], m.stack[size - 1], top))
       [] types[2] = <<127>> -> WasmGive(m, 1, WasmVectorTest(n, top))
       [] types[1] = <<123, 127>> -> WasmGive(m, 2, WasmVectorShift(n, m.stack[size - 1], top))
       [] Len(types[1]) = 2 -> WasmGive(m, 2, WasmVectorBinary(n, m.stack[size - 1], top))
       [] OTHER -> WasmGive(m, 1, WasmVectorUnary(n, top))
