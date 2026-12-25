(* VP8 (RFC 6386). A frame is a data block with its three planes, whose sides are whole macroblocks. *)
VpLumaTree == <<0, 2, 4, 6, -1, -2, -3, -4>>
VpLumaOdds == <<112, 86, 140, 37>>
VpChromaTree == <<0, 2, -1, 4, -2, -3>>
VpChromaOdds == <<162, 101, 204>>
VpKeyLumaTree == <<-4, 2, 4, 6, 0, -1, -2, -3>>
VpKeyLumaOdds == <<145, 156, 163, 128>>
VpKeyChromaOdds == <<142, 114, 183>>
VpBlockTree == <<0, 2, -1, 4, -2, 6, 8, 12, -3, 10, -5, -6, -4, 14, -7, 16, -8, -9>>
VpBlockOdds == <<120, 90, 79, 133, 87, 85, 80, 111, 151>>
VpSmallTree == <<2, 8, 4, 6, 0, -1, -2, -3, 10, 12, -4, -5, -6, -7>>
VpVectorTree == <<-7, 2, -5, 4, -6, 6, -8, -9>>
VpVectorOdds == <<<<7, 1, 1, 143>>, <<14, 18, 14, 107>>, <<135, 64, 57, 68>>, <<60, 56, 128, 65>>, <<159, 134, 128, 34>>, <<234, 188, 128, 28>>>>
VpPartOdds == <<<<147, 136, 18>>, <<106, 145, 1>>, <<179, 121, 1>>, <<223, 1, 34>>, <<208, 1, 1>>>>
VpSplitTree == <<-3, 2, -2, 4, 0, -1>>
VpSplitOdds == <<110, 111, 150>>
VpSplits == <<<<0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1>>, <<0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1>>, <<0, 0, 1, 1, 0, 0, 1, 1, 2, 2, 3, 3, 2, 2, 3, 3>>, <<0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15>>>>
VpBands == <<0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7>>
VpZigzag == <<0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15>>
VpExtras == <<<<159>>, <<165, 145>>, <<173, 148, 140>>, <<176, 155, 140, 135>>, <<180, 157, 141, 134, 130>>, <<254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129>>>>
VpExtraStarts == <<5, 7, 11, 19, 35, 67>>
VpSmoothFilters == <<<<0, 0, 128, 0, 0, 0>>, <<0, -6, 123, 12, -1, 0>>, <<2, -11, 108, 36, -8, 1>>, <<0, -9, 93, 50, -6, 0>>, <<3, -16, 77, 77, -16, 3>>, <<0, -6, 50, 93, -9, 0>>, <<1, -8, 36, 108, -11, 2>>, <<0, -1, 12, 123, -6, 0>>>>
VpFilter(version, part) == IF version = 0 THEN VpSmoothFilters[part + 1] ELSE <<0, 0, 128 - 16 * part, 16 * part, 0, 0>>
VpOctet(n) == IF n < 0 THEN 0 ELSE IF n > 255 THEN 255 ELSE n
VpSigned(n) == IF n < -128 THEN -128 ELSE IF n > 127 THEN 127 ELSE n
VpShort(n) == ((n + 32768) % 65536) - 32768
VpWithin(n, low, high) == IntegerMin(IntegerMax(n, low), high)
VpSize(n) == IF n < 0 THEN -n ELSE n

\* The reader of booleans. Each step gives a reader with the boolean in bit. Others give [r, v].
VpReader(bytes, from, to) ==
  LET hasStart == to - from >= 2 IN
  [bytes |-> bytes, at |-> IF hasStart THEN from + 3 ELSE to + 1, end |-> to, value |-> IF hasStart THEN bytes[from + 1] * 256 + bytes[from + 2] ELSE 0, range |-> 255, shifted |-> 0, bit |-> 0]
VpShift(range) == IF range >= 128 THEN 0 ELSE IF range >= 64 THEN 1 ELSE IF range >= 32 THEN 2 ELSE IF range >= 16 THEN 3 ELSE IF range >= 8 THEN 4 ELSE IF range >= 4 THEN 5 ELSE IF range >= 2 THEN 6 ELSE 7
VpBool(r, odds) ==
  LET split == 1 + ((r.range - 1) * odds) \div 256
      isSet == r.value >= split * 256
      range == IF isSet THEN r.range - split ELSE split
      value == IF isSet THEN r.value - split * 256 ELSE r.value
      shift == VpShift(range)
      total == r.shifted + shift
      isFed == total >= 8
      fed == IF isFed /\ r.at <= r.end THEN r.bytes[r.at] * 2 ^ (total - 8) ELSE 0
  IN [bytes |-> r.bytes, at |-> IF isFed THEN r.at + 1 ELSE r.at, end |-> r.end, value |-> value * 2 ^ shift + fed, range |-> range * 2 ^ shift, shifted |-> total % 8, bit |-> IF isSet THEN 1 ELSE 0]
VpBitsFrom(r, count, n) == IF count = 0 THEN [r |-> r, v |-> n] ELSE LET next == VpBool(r, 128) IN VpBitsFrom(next, count - 1, 2 * n + next.bit)
VpBits(r, count) == VpBitsFrom(r, count, 0)
VpBitsIf(isGiven, r, count) == IF isGiven THEN VpBits(r, count) ELSE [r |-> r, v |-> 0]
VpNumber(r, count) == LET size == VpBits(r, count) sign == VpBits(size.r, 1) IN [r |-> sign.r, v |-> IF sign.v = 1 THEN -size.v ELSE size.v]
VpNumberOr(r, count, default) == LET flag == VpBits(r, 1) IN IF flag.v = 1 THEN VpNumber(flag.r, count) ELSE [r |-> flag.r, v |-> default]
VpEach(r, list, Read(_, _)) == WebFold(LAMBDA got, item : LET next == Read(got.r, item) IN [r |-> next.r, v |-> Append(got.v, next.v)], [r |-> r, v |-> <<>>], list)
VpTreeFrom(r, tree, odds, from, at) == LET next == VpBool(r, odds[from + at \div 2 + 1]) leaf == tree[at + next.bit + 1] IN IF leaf > 0 THEN VpTreeFrom(next, tree, odds, from, leaf) ELSE [r |-> next, v |-> -leaf]
VpTree(r, tree, odds, from) == VpTreeFrom(r, tree, odds, from, 0)

\* The head of a frame (section 9), or Absent for one that is cut off.
VpParts(bytes, at, count) ==
  LET Size(i) == bytes[at + 3 * i - 2] + bytes[at + 3 * i - 1] * 256 + bytes[at + 3 * i] * 65536
      Add(got, i) == IF got = Absent THEN Absent ELSE LET end == IF i = count THEN Len(bytes) ELSE got.at + Size(i) IN IF end > Len(bytes) THEN Absent ELSE [at |-> end, list |-> Append(got.list, VpReader(bytes, got.at, end))]
      from == at + 3 * (count - 1)
      parts == WebFold(Add, [at |-> from, list |-> <<>>], [i \in 1..count |-> i])
  IN IF from > Len(bytes) THEN Absent ELSE IF parts = Absent THEN Absent ELSE parts.list
VpScales(tables, quantizer, deltas) ==
  LET Steady(n) == tables.steadyQuantizers[VpWithin(n, 0, 127) + 1]
      Other(n) == tables.otherQuantizers[VpWithin(n, 0, 127) + 1]
  IN <<Steady(quantizer + deltas[1]), Other(quantizer), Steady(quantizer + deltas[2]) * 2, IntegerMax((Other(quantizer + deltas[3]) * 155) \div 100, 8), IntegerMin(Steady(quantizer + deltas[4]), 132), Other(quantizer + deltas[5])>>
VpChanged(r, odds, updates, count) ==
  VpEach(r, [i \in DOMAIN odds |-> i], LAMBDA q, i : LET flag == VpBool(q, updates[i]) got == VpBits(flag, count) IN IF flag.bit = 0 THEN [r |-> flag, v |-> odds[i]] ELSE [r |-> got.r, v |-> IF count = 8 THEN got.v ELSE IF got.v = 0 THEN 1 ELSE 2 * got.v])
VpGiven(r, isGiven, old) == LET flag == VpBitsIf(isGiven, r, 1) IN IF flag.v = 0 THEN [r |-> flag.r, v |-> old] ELSE VpEach(flag.r, old, LAMBDA q, item : VpBits(q, 8))
VpHead(tables, m, bytes, isKey, start, firstSize) ==
  LET plain == VpReader(bytes, start, start + firstSize)
      isOn == VpBits(IF isKey THEN VpBits(plain, 2).r ELSE plain, 1)
      hasMap == VpBitsIf(isOn.v = 1, isOn.r, 1)
      hasData == VpBitsIf(isOn.v = 1, hasMap.r, 1)
      absolute == VpBitsIf(hasData.v = 1, hasData.r, 1)
      four == IF hasData.v = 1 THEN <<0, 0, 0, 0>> ELSE <<>>
      quantizers == VpEach(absolute.r, four, LAMBDA q, item : VpNumberOr(q, 7, 0))
      levels == VpEach(quantizers.r, four, LAMBDA q, item : VpNumberOr(q, 6, 0))
      mapOdds == VpEach(levels.r, IF hasMap.v = 1 THEN <<0, 0, 0>> ELSE <<>>, LAMBDA q, item : LET flag == VpBits(q, 1) IN IF flag.v = 1 THEN VpBits(flag.r, 8) ELSE [r |-> flag.r, v |-> 255])
      isPlain == VpBits(mapOdds.r, 1)
      level == VpBits(isPlain.r, 6)
      sharpness == VpBits(level.r, 3)
      hasDeltas == VpBits(sharpness.r, 1)
      isDelta == VpBitsIf(hasDeltas.v = 1, hasDeltas.r, 1)
      deltas == IF isDelta.v = 0 THEN [r |-> isDelta.r, v |-> m.deltas] ELSE VpEach(isDelta.r, m.deltas, LAMBDA q, item : VpNumberOr(q, 6, item))
      count == VpBits(deltas.r, 2)
      quantizer == VpBits(count.r, 7)
      steps == VpEach(quantizer.r, <<0, 0, 0, 0, 0>>, LAMBDA q, item : VpNumberOr(q, 4, 0))
      isAbsolute == IF hasData.v = 1 THEN absolute.v = 1 ELSE m.isAbsolute
      segmentQuantizers == IF hasData.v = 1 THEN quantizers.v ELSE m.segmentQuantizers
      newGolden == VpBitsIf(~isKey, steps.r, 1)
      newOther == VpBitsIf(~isKey, newGolden.r, 1)
      goldenFrom == VpBitsIf(~isKey /\ newGolden.v = 0, newOther.r, 2)
      otherFrom == VpBitsIf(~isKey /\ newOther.v = 0, goldenFrom.r, 2)
      goldenSign == VpBitsIf(~isKey, otherFrom.r, 1)
      otherSign == VpBitsIf(~isKey, goldenSign.r, 1)
      isKept == VpBits(otherSign.r, 1)
      newLast == VpBitsIf(~isKey, isKept.r, 1)
      coefficients == VpChanged(newLast.r, m.coefficients, tables.coefficientUpdates, 8)
      hasSkips == VpBits(coefficients.r, 1)
      skipOdds == VpBitsIf(hasSkips.v = 1, hasSkips.r, 8)
      odds == VpEach(skipOdds.r, IF isKey THEN <<>> ELSE <<0, 0, 0>>, LAMBDA q, item : VpBits(q, 8))
      lumaModes == VpGiven(odds.r, ~isKey, m.lumaModes)
      chromaModes == VpGiven(lumaModes.r, ~isKey, m.chromaModes)
      vectors == IF isKey THEN [r |-> chromaModes.r, v |-> m.vectors] ELSE VpChanged(chromaModes.r, m.vectors, tables.vectorUpdates, 7)
      parts == VpParts(bytes, start + firstSize, 2 ^ count.v)
      used == [coefficients |-> coefficients.v, lumaModes |-> lumaModes.v, chromaModes |-> chromaModes.v, vectors |-> vectors.v]
  IN IF parts = Absent THEN Absent
     ELSE [r |-> vectors.r, parts |-> parts, isKey |-> isKey, hasSegments |-> isOn.v = 1, mapOdds |-> mapOdds.v, isPlain |-> isPlain.v = 1, level |-> level.v, sharpness |-> sharpness.v, hasDeltas |-> hasDeltas.v = 1,
           scales |-> [i \in 1..4 |-> VpScales(tables, IF isOn.v = 0 THEN quantizer.v ELSE IF isAbsolute THEN segmentQuantizers[i] ELSE quantizer.v + segmentQuantizers[i], steps.v)] \o <<>>,
           hasNewGolden |-> isKey \/ newGolden.v = 1, hasNewOther |-> isKey \/ newOther.v = 1, hasNewLast |-> isKey \/ newLast.v = 1, goldenFrom |-> goldenFrom.v, otherFrom |-> otherFrom.v, signs |-> <<0, goldenSign.v, otherSign.v>>,
           skipOdds |-> IF hasSkips.v = 1 THEN skipOdds.v ELSE Absent, odds |-> odds.v, used |-> used, blockModes |-> tables.blockModes,
           next |-> (IF isKept.v = 1 THEN used ELSE [name \in DOMAIN used |-> m[name]]) @@ [isAbsolute |-> isAbsolute, segmentQuantizers |-> segmentQuantizers, segmentLevels |-> IF hasData.v = 1 THEN levels.v ELSE m.segmentLevels, deltas |-> deltas.v]]

\* The coefficients of a block (section 13): [r, values, isUsed], where values are quantized steps times their scale.
VpExtraBits(r, extra) == WebFold(LAMBDA got, odds : LET next == VpBool(got.r, odds) IN [r |-> next, v |-> 2 * got.v + next.bit], [r |-> r, v |-> 0], extra)
VpAmount(r, odds, at) ==
  LET isMore == VpBool(r, odds[at + 3])
      isHigh == VpBool(isMore, odds[at + 4])
      isThree == VpBool(isHigh, odds[at + 5])
      isFour == VpBool(isThree, odds[at + 6])
      isWide == VpBool(isHigh, odds[at + 7])
      low == VpBool(isWide, odds[at + 8])
      upper == VpBool(isWide, odds[at + 9])
      last == VpBool(upper, odds[at + 10 + upper.bit])
      kind == IF isWide.bit = 0 THEN [r |-> low, v |-> low.bit] ELSE [r |-> last, v |-> 2 + 2 * upper.bit + last.bit]
      extra == VpExtraBits(kind.r, VpExtras[kind.v + 1])
  IN IF isMore.bit = 0 THEN [r |-> isMore, v |-> 1] ELSE IF isHigh.bit = 0 THEN IF isThree.bit = 0 THEN [r |-> isThree, v |-> 2] ELSE [r |-> isFour, v |-> 3 + isFour.bit]
     ELSE [r |-> extra.r, v |-> VpExtraStarts[kind.v + 1] + extra.v]
VpValuesFrom(r, odds, base, index, context, isAfterZero, first, scales, values) ==
  LET at == base + VpBands[index + 1] * 33 + context * 11
      goes == IF isAfterZero THEN r ELSE VpBool(r, odds[at + 1])
      isSet == VpBool(goes, odds[at + 2])
      amount == VpAmount(isSet, odds, at)
      sign == VpBool(amount.r, 128)
      value == VpShort((IF sign.bit = 1 THEN -amount.v ELSE amount.v) * scales[IF index = 0 THEN 1 ELSE 2])
      place == VpZigzag[index + 1] + 1
      next == [values EXCEPT ![place] = value]
  IN IF ~isAfterZero /\ goes.bit = 0 THEN [r |-> goes, values |-> values, isUsed |-> index # first]
     ELSE IF isSet.bit = 0 THEN IF index = 15 THEN [r |-> isSet, values |-> values, isUsed |-> TRUE] ELSE VpValuesFrom(isSet, odds, base, index + 1, 0, TRUE, first, scales, values)
     ELSE IF index = 15 THEN [r |-> sign, values |-> next, isUsed |-> TRUE] ELSE VpValuesFrom(sign, odds, base, index + 1, IF amount.v = 1 THEN 1 ELSE 2, FALSE, first, scales, next)
VpNone == <<0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0>>
VpUnused == <<0, 0, 0, 0, 0, 0, 0, 0, 0>>
VpValues(r, odds, type, context, scales) == LET first == IF type = 0 THEN 1 ELSE 0 IN VpValuesFrom(r, odds, type * 264, first, context, FALSE, first, scales, VpNone)
\* The contexts of block 0 to 24 in the lists of nine to the left and above.
VpLeftOf(block) == IF block = 24 THEN 9 ELSE IF block < 16 THEN block \div 4 + 1 ELSE 5 + (block - 16) \div 2
VpAboveOf(block) == IF block = 24 THEN 9 ELSE IF block < 16 THEN (block % 4) + 1 ELSE 5 + (block % 2) + 2 * ((block - 16) \div 4)
VpIsWhole(mode) == mode \notin {4, 9}
\* All 25 blocks of a macroblock, the last with the first luma coefficients: [r, blocks, left, above, hasValues].
VpAllValues(r, odds, mode, scales, left, above) ==
  LET order == IF VpIsWhole(mode) THEN <<24>> ELSE <<>>
      Step(got, block) ==
        LET type == IF block = 24 THEN 1 ELSE IF block > 15 THEN 2 ELSE IF VpIsWhole(mode) THEN 0 ELSE 3
            from == CASE type = 1 -> 3 [] type = 2 -> 5 [] OTHER -> 1
            one == VpValues(got.r, odds, type, got.left[VpLeftOf(block)] + got.above[VpAboveOf(block)], <<scales[from], scales[from + 1]>>)
            mark == IF one.isUsed THEN 1 ELSE 0
        IN [r |-> one.r, blocks |-> [got.blocks EXCEPT ![block + 1] = one.values], left |-> [got.left EXCEPT ![VpLeftOf(block)] = mark], above |-> [got.above EXCEPT ![VpAboveOf(block)] = mark], hasValues |-> got.hasValues \/ one.isUsed]
  IN WebFold(Step, [r |-> r, blocks |-> [i \in 1..25 |-> VpNone] \o <<>>, left |-> left, above |-> above, hasValues |-> FALSE], order \o [i \in 1..24 |-> i - 1])

\* The transforms (section 14).
VpSine(n) == (n * 35468) \div 65536
VpCosine(n) == n + (n * 20091) \div 65536
VpWalshed(a, b, c, d) == <<a + d + b + c, b - c + a - d, a + d - b - c, a - d - b + c>>
VpUnwalsh(values) ==
  LET columns == [i \in 1..4 |-> VpWalshed(values[i], values[i + 4], values[i + 8], values[i + 12])] \o <<>>
      rows == [j \in 1..4 |-> VpWalshed(VpShort(columns[1][j]), VpShort(columns[2][j]), VpShort(columns[3][j]), VpShort(columns[4][j]))] \o <<>>
  IN [i \in 1..16 |-> VpShort((rows[(i - 1) \div 4 + 1][((i - 1) % 4) + 1] + 3) \div 8)] \o <<>>
VpTurned(a, b, c, d) == LET lower == VpSine(b) - VpCosine(d) upper == VpCosine(b) + VpSine(d) IN <<a + c + upper, a - c + lower, a - c - lower, a + c - upper>>
VpResidue(values) ==
  LET columns == [i \in 1..4 |-> VpTurned(values[i], values[i + 4], values[i + 8], values[i + 12])] \o <<>>
      rows == [j \in 1..4 |-> VpTurned(VpShort(columns[1][j]), VpShort(columns[2][j]), VpShort(columns[3][j]), VpShort(columns[4][j]))] \o <<>>
  IN [i \in 1..16 |-> (rows[(i - 1) \div 4 + 1][((i - 1) % 4) + 1] + 4) \div 8] \o <<>>
VpUnfolded(blocks, isWhole) == LET first == VpUnwalsh(blocks[25]) IN IF ~isWhole THEN blocks ELSE [i \in 1..24 |-> IF i > 16 THEN blocks[i] ELSE [blocks[i] EXCEPT ![1] = first[i]]] \o <<>>

\* Planes under work are lists of rows.
VpPlanes(columns, rows) == <<<<0, 16 * columns, 16 * rows>>, <<256 * columns * rows, 8 * columns, 8 * rows>>, <<320 * columns * rows, 8 * columns, 8 * rows>>>>
VpRowsOf(block, columns, rows) == [i \in 1..3 |-> LET plane == VpPlanes(columns, rows)[i] IN [y \in 1..plane[3] |-> BlockBytes(block, plane[1] + (y - 1) * plane[2], plane[2])] \o <<>>] \o <<>>
VpBlockOf(planes) == LET bytes == FoldLeftSeq([i \in 1..3 |-> FoldLeftSeq(planes[i])] \o <<>>) IN BlockStore(ZeroBlock(Len(bytes)), 0, bytes)
VpSplice(row, left, values) == SubSeq(row, 1, left) \o values \o SubSeq(row, left + Len(values) + 1, Len(row))
VpPut(rows, left, top, size, values) == [y \in DOMAIN rows |-> IF y <= top \/ y > top + size THEN rows[y] ELSE VpSplice(rows[y], left, SubSeq(values, (y - top - 1) * size + 1, (y - top) * size))] \o <<>>
VpBox(rows, left, top, size) == FoldLeftSeq([y \in 1..size |-> SubSeq(rows[top + y], left + 1, left + size)] \o <<>>)
VpAdded(rows, left, top, residue) == VpPut(rows, left, top, 4, [i \in 1..16 |-> VpOctet(rows[top + (i - 1) \div 4 + 1][left + ((i - 1) % 4) + 1] + residue[i])] \o <<>>)

\* Prediction from the same frame (section 12). Outside it lies 127 above and 129 to the left.
VpAbove(rows, left, top, size) == IF top = 0 THEN [i \in 1..size |-> 127] \o <<>> ELSE SubSeq(rows[top], left + 1, left + size)
VpLeft(rows, left, top, size) == [i \in 1..size |-> IF left = 0 THEN 129 ELSE rows[top + i][left]] \o <<>>
VpCorner(rows, left, top) == IF top = 0 THEN 127 ELSE IF left = 0 THEN 129 ELSE rows[top][left]
VpWhole(rows, left, top, size, mode) ==
  LET above == VpAbove(rows, left, top, size)
      beside == VpLeft(rows, left, top, size)
      corner == VpCorner(rows, left, top)
      known == (IF top = 0 THEN <<>> ELSE above) \o (IF left = 0 THEN <<>> ELSE beside)
      mean == IF known = <<>> THEN 128 ELSE (WebFold(LAMBDA sum, n : sum + n, 0, known) + Len(known) \div 2) \div Len(known)
      One(row, column) == CASE mode = 0 -> mean [] mode = 1 -> above[column] [] mode = 2 -> beside[row] [] OTHER -> VpOctet(beside[row] + above[column] - corner)
  IN VpPut(rows, left, top, size, [i \in 1..(size * size) |-> One((i - 1) \div size + 1, ((i - 1) % size) + 1)] \o <<>>)
\* Of a small block. Its edge runs from the lowest octet on the left over the corner to the eighth above.
VpSmall(rows, left, top, mode) ==
  LET line == IF left % 16 = 12 THEN top - (top % 16) ELSE top
      beyond == [i \in 1..4 |-> IF line = 0 THEN 127 ELSE rows[line][IntegerMin(left + 4 + i, Len(rows[line]))]] \o <<>>
      edge == Reverse(VpLeft(rows, left, top, 4)) \o <<VpCorner(rows, left, top)>> \o VpAbove(rows, left, top, 4) \o beyond
      Smooth(i) == (edge[i] + 2 * edge[i + 1] + edge[i + 2] + 2) \div 4
      Mean(i) == (edge[i + 1] + edge[i + 2] + 1) \div 2
      mean == (edge[1] + edge[2] + edge[3] + edge[4] + edge[6] + edge[7] + edge[8] + edge[9] + 4) \div 8
      lowest == (edge[2] + 3 * edge[1] + 2) \div 4
      One(row, column) ==
        CASE mode = 0 -> mean
          [] mode = 1 -> VpOctet(edge[4 - row] + edge[6 + column] - edge[5])
          [] mode = 2 -> Smooth(5 + column)
          [] mode = 3 -> IF row = 3 THEN lowest ELSE Smooth(3 - row)
          [] mode = 4 -> IF row + column = 6 THEN (edge[12] + 3 * edge[13] + 2) \div 4 ELSE Smooth(6 + row + column)
          [] mode = 5 -> Smooth(4 - row + column)
          [] mode = 6 -> LET place == 2 * column - row IN IF place < 0 THEN Smooth(5 + place) ELSE IF place % 2 = 0 THEN Mean(4 + place \div 2) ELSE Smooth(4 + (place + 1) \div 2)
          [] mode = 7 -> IF column = 3 /\ row > 1 THEN Smooth(8 + row) ELSE IF row % 2 = 0 THEN Mean(5 + column + row \div 2) ELSE Smooth(6 + column + row \div 2)
          [] mode = 8 -> LET place == 2 * row - column IN IF place < 0 THEN Smooth(3 - place) ELSE IF place % 2 = 0 THEN Mean(3 - place \div 2) ELSE Smooth(4 - (place + 1) \div 2)
          [] OTHER -> LET place == 2 * row + column IN IF place > 5 THEN edge[1] ELSE IF place = 5 THEN lowest ELSE IF place % 2 = 0 THEN Mean(2 - place \div 2) ELSE Smooth(2 - place \div 2)
  IN VpPut(rows, left, top, 4, [i \in 1..16 |-> One((i - 1) \div 4, (i - 1) % 4)] \o <<>>)

\* Prediction from another frame (section 18), whose outermost octets go on forever.
VpMoved(rows, source, version, left, top, size, move) ==
  LET fromX == left + move[1] \div 8 - 2
      fromY == top + move[2] \div 8 - 2
      flat == VpFilter(version, move[1] % 8)
      tall == VpFilter(version, move[2] % 8)
      Filtered(filter, At(_)) == VpOctet((filter[1] * At(0) + filter[2] * At(1) + filter[3] * At(2) + filter[4] * At(3) + filter[5] * At(4) + filter[6] * At(5) + 64) \div 128)
      across == [y \in 1..(size + 5) |->
        LET row == source[VpWithin(fromY + y, 1, Len(source))]
            near == [x \in 1..(size + 5) |-> row[VpWithin(fromX + x, 1, Len(row))]] \o <<>>
        IN [x \in 1..size |-> Filtered(flat, LAMBDA k : near[x + k])] \o <<>>] \o <<>>
  IN VpPut(rows, left, top, size, [i \in 1..(size * size) |-> LET y == (i - 1) \div size + 1 x == ((i - 1) % size) + 1 IN Filtered(tall, LAMBDA k : across[y + k][x])] \o <<>>)
\* The vector of a small block of chroma is the mean of four luma vectors.
VpMeanMove(moves, block, isWhole, version) ==
  LET first == (block % 2) * 2 + (block \div 2) * 8 + 1
      One(k) ==
        LET sum == moves[first][k] + moves[first + 1][k] + moves[first + 4][k] + moves[first + 5][k]
            size == IF isWhole THEN VpSize(moves[1][k]) \div 2 ELSE (VpSize(sum) + 4) \div 8
            move == IF (IF isWhole THEN moves[1][k] ELSE sum) < 0 THEN -size ELSE size
        IN IF version = 3 THEN move - (move % 8) ELSE move
  IN <<One(1), One(2)>>
VpInter(planes, source, version, column, row, isWhole, moves) ==
  LET luma == IF isWhole THEN VpMoved(planes[1], source[1], version, 16 * column, 16 * row, 16, moves[1])
              ELSE WebFold(LAMBDA got, block : VpMoved(got, source[1], version, 16 * column + 4 * (block % 4), 16 * row + 4 * (block \div 4), 4, moves[block + 1]), planes[1], [i \in 1..16 |-> i - 1])
      Tint(i) == IF isWhole THEN VpMoved(planes[i], source[i], version, 8 * column, 8 * row, 8, VpMeanMove(moves, 0, TRUE, version))
                 ELSE WebFold(LAMBDA got, block : VpMoved(got, source[i], version, 8 * column + 4 * (block % 2), 8 * row + 4 * (block \div 2), 4, VpMeanMove(moves, block, FALSE, version)), planes[i], <<0, 1, 2, 3>>)
  IN <<luma, Tint(2), Tint(3)>>

\* The planes with a macroblock, from what its head says and its coefficients.
VpRebuilt(planes, part, source, version, column, row, blocks) ==
  LET isWhole == VpIsWhole(part.mode)
      moved == VpInter(planes, source, version, column, row, isWhole, part.moves)
      residues == [i \in 1..24 |-> VpResidue(VpUnfolded(blocks, isWhole)[i])] \o <<>>
      start == IF part.source > 0 THEN moved[1] ELSE IF part.mode = 4 THEN planes[1] ELSE VpWhole(planes[1], 16 * column, 16 * row, 16, part.mode)
      Luma(got, block) ==
        LET left == 16 * column + 4 * (block % 4) top == 16 * row + 4 * (block \div 4)
        IN VpAdded(IF part.mode = 4 THEN VpSmall(got, left, top, part.blocks[block + 1]) ELSE got, left, top, residues[block + 1])
      Tint(i) ==
        WebFold(LAMBDA got, block : VpAdded(got, 8 * column + 4 * (block % 2), 8 * row + 4 * (block \div 2), residues[4 * i + 9 + block]),
                IF part.source > 0 THEN moved[i] ELSE VpWhole(planes[i], 8 * column, 8 * row, 8, part.tint), <<0, 1, 2, 3>>)
  IN <<WebFold(Luma, start, [i \in 1..16 |-> i - 1]), Tint(2), Tint(3)>>

\* The head of a macroblock (section 19.3). Parts outside of the frame are predicted from it and have no vectors.
VpStill == <<<<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>, <<0, 0>>>>
VpOutside == [mode |-> 0, tint |-> 0, source |-> 0, blocks |-> <<>>, moves |-> VpStill]
VpModeAt(part, block) == CASE part.mode = 4 -> part.blocks[block + 1] [] part.mode = 0 -> 0 [] part.mode = 1 -> 2 [] part.mode = 2 -> 3 [] OTHER -> 1
VpKeyPart(r, h, above, left) ==
  LET mode == VpTree(r, VpKeyLumaTree, VpKeyLumaOdds, 0)
      Step(got, block) ==
        LET up == IF block > 3 THEN got.v[block - 3] ELSE VpModeAt(above, block + 12)
            beside == IF block % 4 > 0 THEN got.v[block] ELSE VpModeAt(left, block + 3)
            one == VpTree(got.r, VpBlockTree, h.blockModes, (up * 10 + beside) * 9)
        IN [r |-> one.r, v |-> Append(got.v, one.v)]
      blocks == WebFold(Step, [r |-> mode.r, v |-> <<>>], IF mode.v = 4 THEN [i \in 1..16 |-> i - 1] ELSE <<>>)
      tint == VpTree(blocks.r, VpChromaTree, VpKeyChromaOdds, 0)
  IN [r |-> tint.r, part |-> [VpOutside EXCEPT !.mode = mode.v, !.tint = tint.v, !.blocks = blocks.v]]
VpPlainPart(r, h) ==
  LET mode == VpTree(r, VpLumaTree, h.used.lumaModes, 0)
      blocks == VpEach(mode.r, IF mode.v = 4 THEN VpNone ELSE <<>>, LAMBDA q, item : VpTree(q, VpBlockTree, VpBlockOdds, 0))
      tint == VpTree(blocks.r, VpChromaTree, h.used.chromaModes, 0)
  IN [r |-> tint.r, part |-> [VpOutside EXCEPT !.mode = mode.v, !.tint = tint.v, !.blocks = blocks.v]]
VpAxis(r, odds, from) ==
  LET isLong == VpBool(r, odds[from + 1])
      some == WebFold(LAMBDA got, bit : LET next == VpBool(got.r, odds[from + 10 + bit]) IN [r |-> next, v |-> got.v + next.bit * 2 ^ bit], [r |-> isLong, v |-> 0], <<0, 1, 2, 9, 8, 7, 6, 5, 4>>)
      three == VpBool(some.r, odds[from + 13])
      size == IF isLong.bit = 0 THEN VpTree(isLong, VpSmallTree, odds, from + 2) ELSE IF some.v < 16 THEN [r |-> some.r, v |-> some.v + 8] ELSE [r |-> three, v |-> some.v + 8 * three.bit]
      sign == VpBool(size.r, odds[from + 2])
  IN IF size.v = 0 THEN size ELSE [r |-> sign, v |-> IF sign.bit = 1 THEN -2 * size.v ELSE 2 * size.v]
VpVector(r, odds, start) == LET y == VpAxis(r, odds, 0) x == VpAxis(y.r, odds, 19) IN [r |-> x.r, v |-> <<start[1] + x.v, start[2] + y.v>>]
VpSplit(r, odds, above, left, best) ==
  LET kind == VpTree(r, VpSplitTree, VpSplitOdds, 0)
      split == VpSplits[kind.v + 1]
      Step(got, k) ==
        LET block == CHOOSE i \in 1..16 : split[i] = k /\ \A j \in 1..(i - 1) : split[j] # k
            beside == IF block % 4 # 1 THEN got.v[block - 1] ELSE left.moves[block + 3]
            up == IF block > 4 THEN got.v[block - 4] ELSE above.moves[block + 12]
            context == IF beside = up THEN IF up = <<0, 0>> THEN 5 ELSE 4 ELSE IF up = <<0, 0>> THEN 3 ELSE IF beside = <<0, 0>> THEN 2 ELSE 1
            way == VpTree(got.r, VpChromaTree, VpPartOdds[context], 0)
            move == CASE way.v = 0 -> [r |-> way.r, v |-> beside] [] way.v = 1 -> [r |-> way.r, v |-> up] [] way.v = 2 -> [r |-> way.r, v |-> <<0, 0>>] [] OTHER -> VpVector(way.r, odds, best)
        IN [r |-> move.r, v |-> [i \in 1..16 |-> IF split[i] = k THEN move.v ELSE got.v[i]] \o <<>>]
  IN WebFold(Step, [r |-> kind.r, v |-> VpStill], [k \in 1..(split[16] + 1) |-> k - 1])
VpMovedPart(r, h, above, left, corner, column, row, columns, rows) ==
  LET isOld == VpBool(r, h.odds[2])
      isOther == VpBool(isOld, h.odds[3])
      source == IF isOld.bit = 0 THEN 1 ELSE 2 + isOther.bit
      Near(got, item) ==
        LET raw == item.part.moves[16]
            isTurned == IF item.part.source = 0 THEN FALSE ELSE h.signs[item.part.source] # h.signs[source]
            move == IF isTurned THEN <<-raw[1], -raw[2]>> ELSE raw
            isNew == IF got.list = <<>> THEN TRUE ELSE got.list[Len(got.list)] # move
            found == IF isNew THEN Append(got.list, move) ELSE got.list
        IN IF item.part.source = 0 THEN got ELSE IF raw = <<0, 0>> THEN [got EXCEPT !.counts[1] = @ + item.weight] ELSE [list |-> found, counts |-> [got.counts EXCEPT ![Len(found) + 1] = @ + item.weight]]
      near == WebFold(Near, [list |-> <<>>, counts |-> <<0, 0, 0, 0>>], <<[part |-> above, weight |-> 2], [part |-> left, weight |-> 2], [part |-> corner, weight |-> 1]>>)
      moves == near.list \o <<<<0, 0>>, <<0, 0>>>>
      isJoined == IF Len(near.list) = 3 THEN near.list[3] = near.list[1] ELSE FALSE
      firsts == near.counts[2] + (IF isJoined THEN 1 ELSE 0)
      isSwapped == near.counts[3] > firsts
      nearest == IF isSwapped THEN <<near.counts[3], moves[2]>> ELSE <<firsts, moves[1]>>
      second == IF isSwapped THEN <<firsts, moves[1]>> ELSE <<near.counts[3], moves[2]>>
      best == IF nearest[1] >= near.counts[1] THEN nearest[2] ELSE <<0, 0>>
      splits == (IF above.mode = 9 THEN 2 ELSE 0) + (IF left.mode = 9 THEN 2 ELSE 0) + (IF corner.mode = 9 THEN 1 ELSE 0)
      odds == <<VpVectorOdds[near.counts[1] + 1][1], VpVectorOdds[nearest[1] + 1][2], VpVectorOdds[second[1] + 1][3], VpVectorOdds[splits + 1][4]>>
      mode == VpTree(IF isOld.bit = 0 THEN isOld ELSE isOther, VpVectorTree, odds, 0)
      Kept(move) == <<VpWithin(move[1], -128 * (column + 1), 128 * (columns - column)), VpWithin(move[2], -128 * (row + 1), 128 * (rows - row))>>
      new == VpVector(mode.r, h.used.vectors, Kept(best))
      split == VpSplit(mode.r, h.used.vectors, above, left, Kept(best))
      All(move) == [i \in 1..16 |-> move] \o <<>>
      got == CASE mode.v = 5 -> [r |-> mode.r, v |-> All(Kept(nearest[2]))] [] mode.v = 6 -> [r |-> mode.r, v |-> All(Kept(second[2]))] [] mode.v = 7 -> [r |-> mode.r, v |-> VpStill] [] mode.v = 8 -> [r |-> new.r, v |-> All(new.v)] [] OTHER -> split
  IN [r |-> got.r, part |-> [VpOutside EXCEPT !.mode = mode.v, !.source = source, !.moves = got.v]]

\* A macroblock: the state has the readers, the parts so far, the contexts of the coefficients and the planes.
VpMacroblock(g, h, version, sources, columns, rows, index) ==
  LET column == index % columns
      row == index \div columns
      above == IF row = 0 THEN VpOutside ELSE g.list[index - columns + 1]
      left == IF column = 0 THEN VpOutside ELSE g.list[index]
      corner == IF row = 0 \/ column = 0 THEN VpOutside ELSE g.list[index - columns]
      upper == VpBool(g.r, h.mapOdds[1])
      lower == VpBool(upper, h.mapOdds[2 + upper.bit])
      mapped == IF h.mapOdds = <<>> THEN [r |-> g.r, v |-> g.segments[index + 1]] ELSE [r |-> lower, v |-> 2 * upper.bit + lower.bit]
      skip == IF h.skipOdds = Absent THEN [mapped.r EXCEPT !.bit = 0] ELSE VpBool(mapped.r, h.skipOdds)
      isInter == VpBool(skip, h.odds[1])
      head == IF h.isKey THEN VpKeyPart(skip, h, above, left) ELSE IF isInter.bit = 0 THEN VpPlainPart(isInter, h) ELSE VpMovedPart(isInter, h, above, left, corner, column, row, columns, rows)
      part == head.part
      place == (row % Len(h.parts)) + 1
      beside == IF column = 0 THEN VpUnused ELSE g.left
      Cleared(marks) == IF VpIsWhole(part.mode) THEN VpUnused ELSE [i \in 1..9 |-> IF i = 9 THEN marks[9] ELSE 0] \o <<>>
      values == IF skip.bit = 1 THEN [r |-> g.parts[place], blocks |-> [i \in 1..25 |-> VpNone] \o <<>>, left |-> Cleared(beside), above |-> Cleared(g.above[column + 1]), hasValues |-> FALSE]
                ELSE VpAllValues(g.parts[place], h.used.coefficients, part.mode, h.scales[mapped.v + 1], beside, g.above[column + 1])
  IN [r |-> head.r, parts |-> [g.parts EXCEPT ![place] = values.r], left |-> values.left, above |-> [g.above EXCEPT ![column + 1] = values.above], segments |-> [g.segments EXCEPT ![index + 1] = mapped.v],
      list |-> Append(g.list, part @@ [hasDetail |-> values.hasValues \/ ~VpIsWhole(part.mode), segment |-> mapped.v]),
      planes |-> VpRebuilt(g.planes, part, IF part.source = 0 THEN Absent ELSE sources[part.source], version, column, row, values.blocks)]

\* The loop filter (section 15). It changes the eight octets across an edge.
VpSmoothed(e, limits, isOuter, isPlain) ==
  LET edgeLimit == IF isOuter THEN limits.edge + 2 ELSE limits.edge
      Apart(i, k) == VpSize(e[i] - e[k])
      isCalm == Apart(4, 5) * 2 + Apart(3, 6) \div 2 <= 2 * edgeLimit + limits.inner
      isEven == isPlain \/ \A i \in {1, 2, 3, 5, 6, 7} : Apart(i, i + 1) <= limits.inner
      hasPeak == isPlain \/ Apart(3, 4) > limits.sharp \/ Apart(5, 6) > limits.sharp
      base == 3 * (e[5] - e[4])
      change == VpSigned(IF hasPeak THEN base + VpSigned(e[3] - e[6]) ELSE base)
      down == IntegerMin(change + 4, 127) \div 8
      up == IntegerMin(change + 3, 127) \div 8
      outer == IF hasPeak THEN 0 ELSE (down + 1) \div 2
      weight == VpSigned(VpSigned(e[3] - e[6]) + base)
      Part(k) == (k * weight + 63) \div 128
  IN IF ~isCalm \/ ~isEven THEN e
     ELSE IF isOuter /\ ~hasPeak THEN <<e[1], VpOctet(e[2] + Part(9)), VpOctet(e[3] + Part(18)), VpOctet(e[4] + Part(27)), VpOctet(e[5] - Part(27)), VpOctet(e[6] - Part(18)), VpOctet(e[7] - Part(9)), e[8]>>
     ELSE <<e[1], e[2], VpOctet(e[3] + outer), VpOctet(e[4] + up), VpOctet(e[5] - down), VpOctet(e[6] - outer), e[7], e[8]>>
VpEdge(rows, left, top, count, isAcross, Smooth(_)) ==
  LET lines == [i \in 1..count |-> Smooth([k \in 1..8 |-> rows[top - 4 + k][left + i]] \o <<>>)] \o <<>> IN
  [y \in DOMAIN rows |-> IF isAcross THEN IF y > top /\ y <= top + count THEN VpSplice(rows[y], left - 4, Smooth(SubSeq(rows[y], left - 3, left + 4))) ELSE rows[y]
                         ELSE IF y > top - 4 /\ y <= top + 4 THEN VpSplice(rows[y], left, [i \in 1..count |-> lines[i][y - top + 4]] \o <<>>) ELSE rows[y]] \o <<>>
VpFiltered(planes, h, part, column, row) ==
  LET base == IF ~h.hasSegments THEN h.level ELSE IF h.next.isAbsolute THEN h.next.segmentLevels[part.segment + 1] ELSE h.level + h.next.segmentLevels[part.segment + 1]
      ofMode == IF part.source = 0 THEN IF part.mode = 4 THEN h.next.deltas[5] ELSE 0 ELSE h.next.deltas[CASE part.mode = 7 -> 6 [] part.mode = 9 -> 8 [] OTHER -> 7]
      level == IF h.hasDeltas THEN VpWithin(VpWithin(base, 0, 63) + h.next.deltas[part.source + 1] + ofMode, 0, 63) ELSE VpWithin(base, 0, 63)
      inner == IF h.sharpness = 0 THEN level ELSE IntegerMin(level \div (IF h.sharpness > 4 THEN 4 ELSE 2), 9 - h.sharpness)
      limits == [edge |-> level, inner |-> IntegerMax(inner, 1), sharp |-> (IF level >= 15 THEN 1 ELSE 0) + (IF level >= 40 THEN 1 ELSE 0) + (IF level >= 20 /\ ~h.isKey THEN 1 ELSE 0)]
      Edges(rows, size, isAcross) ==
        WebFold(LAMBDA got, at : VpEdge(got, size * column + (IF isAcross THEN at ELSE 0), size * row + (IF isAcross THEN 0 ELSE at), size, isAcross, LAMBDA e : VpSmoothed(e, limits, at = 0, h.isPlain)), rows,
                (IF (IF isAcross THEN column ELSE row) = 0 THEN <<>> ELSE <<0>>) \o (IF ~part.hasDetail THEN <<>> ELSE IF size = 16 THEN <<4, 8, 12>> ELSE <<4>>))
      Plane(rows, size) == Edges(Edges(rows, size, TRUE), size, FALSE)
  IN IF level = 0 THEN planes ELSE <<Plane(planes[1], 16), IF h.isPlain THEN planes[2] ELSE Plane(planes[2], 8), IF h.isPlain THEN planes[3] ELSE Plane(planes[3], 8)>>

\* The memory of a decoder after its last frame, or Absent before the first key frame.
VpFresh(tables, width, height) ==
  [width |-> width, height |-> height, coefficients |-> tables.coefficients, lumaModes |-> VpLumaOdds, chromaModes |-> VpChromaOdds, vectors |-> tables.vectors, isAbsolute |-> FALSE, segmentQuantizers |-> <<0, 0, 0, 0>>,
   segmentLevels |-> <<0, 0, 0, 0>>, segments |-> [i \in 1..(FrameUp(width, 16) * FrameUp(height, 16)) |-> 0] \o <<>>, deltas |-> <<0, 0, 0, 0, 0, 0, 0, 0>>, last |-> Absent, golden |-> Absent, other |-> Absent]
\* Decodes a frame: [memory, frame, isShown], or Absent for one that is broken.
VpRun(tables, memory, bytes) ==
  LET isKey == bytes[1] % 2 = 0
      version == (bytes[1] \div 2) % 8
      firstSize == (bytes[1] + bytes[2] * 256 + bytes[3] * 65536) \div 32
      start == IF isKey THEN 10 ELSE 3
      isCut == start + firstSize > Len(bytes)
      isMarked == SubSeq(bytes, 4, 6) = <<157, 1, 42>>
      m == IF isKey THEN VpFresh(tables, (bytes[7] + bytes[8] * 256) % 16384, (bytes[9] + bytes[10] * 256) % 16384) ELSE memory
      columns == FrameUp(m.width, 16)
      rows == FrameUp(m.height, 16)
      h == VpHead(tables, m, bytes, isKey, start, firstSize)
      sources == IF isKey THEN <<>> ELSE <<VpRowsOf(m.last, columns, rows), VpRowsOf(m.golden, columns, rows), VpRowsOf(m.other, columns, rows)>>
      count == columns * rows
      blank == [i \in 1..3 |-> Repeat(Repeat(0, VpPlanes(columns, rows)[i][2]), VpPlanes(columns, rows)[i][3])] \o <<>>
      begun == [r |-> h.r, parts |-> h.parts, left |-> VpUnused, above |-> Repeat(VpUnused, columns) \o <<>>, segments |-> m.segments, list |-> <<>>, planes |-> blank]
      built == WebFold(LAMBDA g, index : VpMacroblock(g, h, version, sources, columns, rows, index), begun, [i \in 1..count |-> i - 1])
      planes == IF h.level = 0 THEN built.planes ELSE WebFold(LAMBDA got, index : VpFiltered(got, h, built.list[index + 1], index % columns, index \div columns), built.planes, [i \in 1..count |-> i - 1])
      frame == VpBlockOf(planes)
      other == CASE h.otherFrom = 1 -> m.last [] h.otherFrom = 2 -> m.golden [] OTHER -> m.other
      golden == CASE h.goldenFrom = 1 -> m.last [] h.goldenFrom = 2 -> other [] OTHER -> m.golden
      next == h.next @@ [width |-> m.width, height |-> m.height, segments |-> built.segments, last |-> IF h.hasNewLast THEN frame ELSE m.last, golden |-> IF h.hasNewGolden THEN frame ELSE golden, other |-> IF h.hasNewOther THEN frame ELSE other]
  IN IF Len(bytes) < 3 THEN Absent ELSE IF version > 3 \/ isCut \/ (~isKey /\ memory = Absent) THEN Absent ELSE IF isKey /\ ~isMarked THEN Absent ELSE IF m.width = 0 \/ m.height = 0 THEN Absent ELSE IF h = Absent THEN Absent
     ELSE [memory |-> next, frame |-> frame, isShown |-> (bytes[1] \div 16) % 2 = 1]
VpDecode(memory, bytes) == VpRun(VpTables, memory, bytes)

\* The writer of booleans. The octets written so far take a carry.
VpWriter == [bytes |-> <<>>, low |-> 0, range |-> 255, shifted |-> 0]
VpCarried(bytes, value) ==
  LET last == CHOOSE i \in DOMAIN bytes : bytes[i] # 255 /\ \A k \in (i + 1)..Len(bytes) : bytes[k] = 255 IN
  IF value < 256 THEN Append(bytes, value) ELSE SubSeq(bytes, 1, last - 1) \o <<bytes[last] + 1>> \o Repeat(0, Len(bytes) - last) \o <<value - 256>>
VpWrite(w, odds, bit) ==
  LET split == 1 + ((w.range - 1) * odds) \div 256
      range == IF bit = 1 THEN w.range - split ELSE split
      low == IF bit = 1 THEN w.low + split ELSE w.low
      shift == VpShift(range)
      total == w.shifted + shift
      full == low * 2 ^ (8 - w.shifted)
  IN IF total < 8 THEN [bytes |-> w.bytes, low |-> low * 2 ^ shift, range |-> range * 2 ^ shift, shifted |-> total]
     ELSE [bytes |-> VpCarried(w.bytes, full \div 256), low |-> (full % 256) * 2 ^ (total - 8), range |-> range * 2 ^ shift, shifted |-> total - 8]
VpWriteBits(w, value, count) == WebFold(LAMBDA got, k : VpWrite(got, 128, (value \div 2 ^ (count - k)) % 2), w, [k \in 1..count |-> k])
VpWayTo(tree, place) == IF place < 2 THEN <<place>> ELSE Append(VpWayTo(tree, (CHOOSE i \in DOMAIN tree : tree[i] = place - (place % 2)) - 1), place)
VpWriteTree(w, tree, odds, value) == WebFold(LAMBDA got, place : VpWrite(got, odds[place \div 2 + 1], place % 2), w, VpWayTo(tree, (CHOOSE i \in DOMAIN tree : tree[i] = -value) - 1))
VpWritten(w) == LET low == w.low * 2 ^ (8 - w.shifted) IN Append(VpCarried(w.bytes, low \div 256), low % 256)
VpWriteAmount(w, odds, at, size) ==
  LET more == VpWrite(w, odds[at + 3], IF size > 1 THEN 1 ELSE 0)
      high == VpWrite(more, odds[at + 4], IF size > 4 THEN 1 ELSE 0)
      three == VpWrite(high, odds[at + 5], IF size > 2 THEN 1 ELSE 0)
      kind == Cardinality({i \in DOMAIN VpExtraStarts : VpExtraStarts[i] <= size}) - 1
      wide == VpWrite(high, odds[at + 7], IF kind > 1 THEN 1 ELSE 0)
      upper == VpWrite(wide, odds[at + 9], IF kind > 3 THEN 1 ELSE 0)
      named == IF kind < 2 THEN VpWrite(wide, odds[at + 8], kind) ELSE VpWrite(upper, odds[at + (IF kind > 3 THEN 11 ELSE 10)], kind % 2)
      extra == VpExtras[kind + 1]
      rest == size - VpExtraStarts[kind + 1]
  IN IF size = 1 THEN more ELSE IF size = 2 THEN three ELSE IF size < 5 THEN VpWrite(three, odds[at + 6], size - 3)
     ELSE WebFold(LAMBDA got, i : VpWrite(got, extra[i], (rest \div 2 ^ (Len(extra) - i)) % 2), named, [i \in DOMAIN extra |-> i])
VpWriteBlock(w, odds, values, type, context) ==
  LET first == IF type = 0 THEN 1 ELSE 0
      used == {i \in first..15 : values[VpZigzag[i + 1] + 1] # 0}
      last == IF used = {} THEN first - 1 ELSE CHOOSE i \in used : \A k \in used : k <= i
      At(index, near) == type * 264 + VpBands[index + 1] * 33 + near * 11
      Size(index) == VpSize(values[VpZigzag[index + 1] + 1])
      Near(index) == IF index = first THEN context ELSE IntegerMin(Size(index - 1), 2)
      Step(got, index) ==
        LET at == At(index, Near(index))
            size == Size(index)
            begun == IF index > first /\ Near(index) = 0 THEN got ELSE VpWrite(got, odds[at + 1], 1)
            zero == VpWrite(begun, odds[at + 2], IF size > 0 THEN 1 ELSE 0)
        IN IF size = 0 THEN zero ELSE VpWrite(VpWriteAmount(zero, odds, at, size), 128, IF values[VpZigzag[index + 1] + 1] < 0 THEN 1 ELSE 0)
      written == WebFold(Step, w, [i \in 1..(last - first + 1) |-> first + i - 1])
  IN [w |-> IF last = 15 THEN written ELSE VpWrite(written, odds[At(last + 1, Near(last + 1)) + 1], 0), isUsed |-> used # {}]

\* The transforms to coefficients, which undo those above.
VpPressed(a, b, c, d) == <<a + d + b + c, VpCosine(a - d) + VpSine(b - c), a + d - b - c, VpSine(a - d) - VpCosine(b - c)>>
VpTransformed(values) ==
  LET rows == [i \in 1..4 |-> VpPressed(8 * values[4 * i - 3], 8 * values[4 * i - 2], 8 * values[4 * i - 1], 8 * values[4 * i])] \o <<>>
      columns == [j \in 1..4 |-> VpPressed(rows[1][j], rows[2][j], rows[3][j], rows[4][j])] \o <<>>
  IN [i \in 1..16 |-> (columns[((i - 1) % 4) + 1][(i - 1) \div 4 + 1] + 8) \div 16] \o <<>>
VpWalshOf(blocks) ==
  LET Spread(a, b, c, d) == <<a + b + c + d, a + b - c - d, a - b - c + d, a - b + c - d>>
      rows == [i \in 1..4 |-> Spread(blocks[4 * i - 3][1], blocks[4 * i - 2][1], blocks[4 * i - 1][1], blocks[4 * i][1])] \o <<>>
      columns == [j \in 1..4 |-> Spread(rows[1][j], rows[2][j], rows[3][j], rows[4][j])] \o <<>>
  IN [i \in 1..16 |-> (columns[((i - 1) % 4) + 1][(i - 1) \div 4 + 1] + 1) \div 2] \o <<>>

\* Encodes a frame. Its macroblocks are the ones of the last frame or are predicted as a whole, whatever is nearest.
VpError(one, other, left, top, size) == WebFold(LAMBDA sum, y : WebFold(LAMBDA part, x : part + VpSize(one[y][x] - other[y][x]), sum, [x \in 1..size |-> left + x]), 0, [y \in 1..size |-> top + y])
VpLeast(list) == LET best == CHOOSE i \in DOMAIN list : \A k \in DOMAIN list : list[i].error < list[k].error \/ (list[i].error = list[k].error /\ i <= k) IN list[best]
VpCoded(g, source, last, scales, odds, columns, index) ==
  LET column == index % columns
      row == index \div columns
      beside == IF column = 0 THEN VpUnused ELSE g.left
      Same(i, size) == VpPut(g.planes[i], size * column, size * row, size, VpBox(last[i], size * column, size * row, size))
      Error(rows, i, size) == VpError(rows, source[i], size * column, size * row, size)
      Luma(mode) == LET rows == VpWhole(g.planes[1], 16 * column, 16 * row, 16, mode) IN [mode |-> mode, rows |-> rows, error |-> Error(rows, 1, 16)]
      Tint(mode) == LET one == VpWhole(g.planes[2], 8 * column, 8 * row, 8, mode) other == VpWhole(g.planes[3], 8 * column, 8 * row, 8, mode) IN [mode |-> mode, rows |-> <<one, other>>, error |-> Error(one, 2, 8) + Error(other, 3, 8)]
      still == IF last = Absent THEN <<>> ELSE LET rows == Same(1, 16) IN <<[mode |-> 7, rows |-> rows, error |-> Error(rows, 1, 16)]>>
      luma == VpLeast(still \o <<Luma(0), Luma(1), Luma(2), Luma(3)>>)
      tint == IF luma.mode = 7 THEN [mode |-> 0, rows |-> <<Same(2, 8), Same(3, 8)>>] ELSE VpLeast(<<Tint(0), Tint(1), Tint(2), Tint(3)>>)
      guess == <<luma.rows, tint.rows[1], tint.rows[2]>>
      Residue(block) ==
        LET i == IF block < 16 THEN 1 ELSE IF block < 20 THEN 2 ELSE 3
            left == IF i = 1 THEN 16 * column + 4 * (block % 4) ELSE 8 * column + 4 * (block % 2)
            top == IF i = 1 THEN 16 * row + 4 * (block \div 4) ELSE 8 * row + 4 * ((block \div 2) % 2)
        IN VpTransformed([k \in 1..16 |-> LET y == top + (k - 1) \div 4 + 1 x == left + ((k - 1) % 4) + 1 IN source[i][y][x] - guess[i][y][x]] \o <<>>)
      blocks == [i \in 1..24 |-> Residue(i - 1)] \o <<>>
      whole == [i \in 1..25 |-> IF i = 25 THEN VpWalshOf(blocks) ELSE IF i < 17 THEN [blocks[i] EXCEPT ![1] = 0] ELSE blocks[i]] \o <<>>
      Scale(i, k) == scales[(IF i = 25 THEN 3 ELSE IF i < 17 THEN 1 ELSE 5) + (IF k = 1 THEN 0 ELSE 1)]
      Step(value, scale) == LET size == IntegerMin((VpSize(value) + scale \div 2) \div scale, 2047) IN IF value < 0 THEN -size ELSE size
      steps == [i \in 1..25 |-> [k \in 1..16 |-> Step(whole[i][k], Scale(i, k))] \o <<>>] \o <<>>
      isEmpty == \A i \in 1..25 : steps[i] = VpNone
      Write(got, block) ==
        LET one == VpWriteBlock(got.w, odds, steps[block + 1], IF block = 24 THEN 1 ELSE IF block < 16 THEN 0 ELSE 2, got.left[VpLeftOf(block)] + got.above[VpAboveOf(block)])
            mark == IF one.isUsed THEN 1 ELSE 0
        IN [w |-> one.w, left |-> [got.left EXCEPT ![VpLeftOf(block)] = mark], above |-> [got.above EXCEPT ![VpAboveOf(block)] = mark]]
      written == IF isEmpty THEN [w |-> g.w, left |-> VpUnused, above |-> VpUnused] ELSE WebFold(Write, [w |-> g.w, left |-> beside, above |-> g.above[column + 1]], [i \in 1..25 |-> IF i = 1 THEN 24 ELSE i - 2])
      residues == VpUnfolded([i \in 1..25 |-> [k \in 1..16 |-> VpShort(steps[i][k] * Scale(i, k))] \o <<>>] \o <<>>, TRUE)
      Put(i, size) ==
        WebFold(LAMBDA got, block : VpAdded(got, size * column + 4 * (block % (size \div 4)), size * row + 4 * (block \div (size \div 4)), VpResidue(residues[IF i = 1 THEN block + 1 ELSE 4 * i + 9 + block])),
                guess[i], IF i = 1 THEN [k \in 1..16 |-> k - 1] ELSE <<0, 1, 2, 3>>)
  IN [w |-> written.w, left |-> written.left, above |-> [g.above EXCEPT ![column + 1] = written.above], list |-> Append(g.list, [mode |-> luma.mode, tint |-> tint.mode, isEmpty |-> isEmpty]), planes |-> <<Put(1, 16), Put(2, 8), Put(3, 8)>>]
VpHeadOf(tables, list, isKey, source, columns) ==
  LET count == Len(list)
      Odds(part) == VpWithin((part * 256) \div count, 1, 255)
      skipOdds == Odds(Cardinality({i \in 1..count : ~list[i].isEmpty}))
      interOdds == Odds(Cardinality({i \in 1..count : list[i].mode # 7}))
      Unchanged(w, updates) == WebFold(LAMBDA got, odds : VpWrite(got, odds, 0), w, updates)
      Bits(w, pairs) == WebFold(LAMBDA got, pair : VpWriteBits(got, pair[1], pair[2]), w, pairs)
      begun == Bits(VpWriter, (IF isKey THEN <<<<0, 2>>>> ELSE <<>>) \o <<<<0, 14>>, <<source.quantizer, 7>>, <<0, 5>>>> \o (IF isKey THEN <<<<1, 1>>>> ELSE <<<<0, 8>>, <<IF source.isKept THEN 3 ELSE 2, 2>>>>))
      skips == Bits(Unchanged(begun, tables.coefficientUpdates), <<<<1, 1>>, <<skipOdds, 8>>>>)
      known == IF isKey THEN skips ELSE Unchanged(Bits(skips, <<<<interOdds, 8>>, <<255, 8>>, <<128, 8>>, <<0, 2>>>>), tables.vectorUpdates)
      Weight(i, by, isIn, weight) == IF ~isIn THEN 0 ELSE IF list[i - by].mode = 7 THEN weight ELSE 0
      One(got, i) ==
        LET part == list[i]
            hasLeft == (i - 1) % columns > 0
            weight == Weight(i, columns, i > columns, 2) + Weight(i, 1, hasLeft, 2) + Weight(i, columns + 1, hasLeft /\ i > columns, 1)
            begins == VpWrite(got, skipOdds, IF part.isEmpty THEN 1 ELSE 0)
            named == IF isKey THEN VpWriteTree(begins, VpKeyLumaTree, VpKeyLumaOdds, part.mode) ELSE VpWriteTree(VpWrite(begins, interOdds, 0), VpLumaTree, VpLumaOdds, part.mode)
        IN IF part.mode = 7 THEN VpWrite(VpWrite(VpWrite(begins, interOdds, 1), 255, 0), VpVectorOdds[weight + 1][1], 0) ELSE VpWriteTree(named, VpChromaTree, IF isKey THEN VpKeyChromaOdds ELSE VpChromaOdds, part.tint)
  IN VpWritten(WebFold(One, known, [i \in 1..count |-> i]))
\* Gives [bytes, frame], where frame is what a decoder makes of it. The source has a width, height, quantizer and frame, and isKept says whether the next frame
\* builds on this one. There is no last frame before a key frame.
VpPack(tables, last, source) ==
  LET columns == FrameUp(source.width, 16)
      rows == FrameUp(source.height, 16)
      given == VpRowsOf(source.frame, columns, rows)
      before == IF last = Absent THEN Absent ELSE VpRowsOf(last, columns, rows)
      scales == VpScales(tables, source.quantizer, <<0, 0, 0, 0, 0>>)
      blank == [i \in 1..3 |-> Repeat(Repeat(0, VpPlanes(columns, rows)[i][2]), VpPlanes(columns, rows)[i][3])] \o <<>>
      begun == [w |-> VpWriter, left |-> VpUnused, above |-> Repeat(VpUnused, columns) \o <<>>, list |-> <<>>, planes |-> blank]
      built == WebFold(LAMBDA g, index : VpCoded(g, given, before, scales, tables.coefficients, columns, index), begun, [i \in 1..(columns * rows) |-> i - 1])
      head == VpHeadOf(tables, built.list, last = Absent, source, columns)
      tag == (IF last = Absent THEN 0 ELSE 1) + 16 + 32 * Len(head)
      sides == IF last # Absent THEN <<>> ELSE <<157, 1, 42, source.width % 256, source.width \div 256, source.height % 256, source.height \div 256>>
  IN [bytes |-> <<tag % 256, (tag \div 256) % 256, tag \div 65536>> \o sides \o head \o VpWritten(built.w), frame |-> VpBlockOf(built.planes)]
VpEncode(last, source) == VpPack(VpTables, last, source)

\* The planes Y, U and V of BT.601 for pixels of four octets, each [width, height, bytes]. The average color of four pixels gives U and V.
VpShaded(octets, width, height) ==
  LET across == FrameUp(width, 2)
      down == FrameUp(height, 2)
      Mean(x, y, k) ==
        LET right == IntegerMin(2 * x + 1, width - 1)
            low == IntegerMin(2 * y + 1, height - 1)
            At(column, row) == octets[4 * (row * width + column) + k]
        IN (At(2 * x, 2 * y) + At(right, 2 * y) + At(2 * x, low) + At(right, low) + 2) \div 4
      Luma(i) == (66 * octets[4 * i + 1] + 129 * octets[4 * i + 2] + 25 * octets[4 * i + 3] + 4224) \div 256
      Tint(red, green, blue) == [i \in 1..(across * down) |-> LET x == (i - 1) % across y == (i - 1) \div across IN (red * Mean(x, y, 1) + green * Mean(x, y, 2) + blue * Mean(x, y, 3) + 32896) \div 256] \o <<>>
  IN <<[width |-> width, height |-> height, bytes |-> [i \in 1..(width * height) |-> Luma(i - 1)] \o <<>>], [width |-> across, height |-> down, bytes |-> Tint(-38, -74, 112)], [width |-> across, height |-> down, bytes |-> Tint(112, -94, -18)]>>
\* The block of a frame from planes, which are scaled to the size of the frame and go on as their edges do. A place between two samples counts in sixteenths.
VpFitted(planes, width, height) ==
  LET columns == FrameUp(width, 16)
      rows == FrameUp(height, 16)
      Plane(i) ==
        LET plane == planes[i]
            size == IF i = 1 THEN 16 ELSE 8
            wide == IF i = 1 THEN width ELSE FrameUp(width, 2)
            high == IF i = 1 THEN height ELSE FrameUp(height, 2)
            Places(count, from, to) == [k \in 1..count |-> VpWithin(((2 * IntegerMin(k, to) - 1) * from * 8) \div to - 8, 0, 16 * (from - 1))] \o <<>>
            across == Places(columns * size, plane.width, wide)
            down == Places(rows * size, plane.height, high)
            At(x, y) == plane.bytes[IntegerMin(y, plane.height - 1) * plane.width + IntegerMin(x, plane.width - 1) + 1]
            Mixed(x, y, part) == At(x, y) * (16 - part) + At(x + 1, y) * part
            One(x, y) == (Mixed(x \div 16, y \div 16, x % 16) * (16 - (y % 16)) + Mixed(x \div 16, y \div 16 + 1, x % 16) * (y % 16) + 128) \div 256
        IN [row \in DOMAIN down |-> [column \in DOMAIN across |-> One(across[column], down[row])] \o <<>>] \o <<>>
  IN VpBlockOf([i \in 1..3 |-> Plane(i)] \o <<>>)
