\* Progressive JPEG (ITU-T T.81 Annex G), whose scans each make the coefficients of blocks more exact. A block is its 64 coefficients in zigzag order, and a
\* part's blocks are a heap in the order of the baseline's units. d is [run, at, before, rest, heaps], where rest counts the blocks to come without bands.
JpegScanEnd(bytes, at) ==
  IF at >= Len(bytes) THEN Len(bytes) + 1 ELSE IF bytes[at] = 255 /\ bytes[at + 1] \notin {0, 255} \cup (208..215) THEN at ELSE JpegScanEnd(bytes, at + 1)
\* The scans of a file from the first one's header on, as heads of JpegHead with band [first, last, before, after] in place of the frame's other tables.
JpegScans(bytes, j, acc) ==
  LET i == j.at - 3
      scan == j @@ [band |-> [first |-> bytes[i], last |-> bytes[i + 1], high |-> bytes[i + 2] \div 16, low |-> bytes[i + 2] % 16]]
      next == JpegHead(bytes, JpegScanEnd(bytes, j.at), [j EXCEPT !.scan = Absent])
  IN IF j.scan = Absent THEN acc ELSE JpegScans(bytes, next, Append(acc, scan))
\* The correction bits of the coefficients from k on that aren't 0, past skip ones that are. Gives [at, k, block], where k is after the last one that's skipped.
JpegRefined(data, at, block, k, last, skip, step) ==
  LET isSet == block[k + 1] # 0
      grown == IF JpegBits(data, at, 1) = 0 THEN block ELSE [block EXCEPT ![k + 1] = IF @ < 0 THEN @ - step ELSE @ + step]
  IN IF k > last THEN [at |-> at, k |-> k, block |-> block]
     ELSE IF isSet THEN JpegRefined(data, at + 1, grown, k + 1, last, skip, step)
     ELSE IF skip = 0 THEN [at |-> at, k |-> k, block |-> block] ELSE JpegRefined(data, at, block, k + 1, last, skip - 1, step)
\* The bands of a block, as [at, rest, block].
JpegBands(data, at, rows, band, k, block) ==
  LET symbol == JpegSymbol(data, at, rows, 1, 0)
      run == symbol.v \div 16
      size == symbol.v % 16
      rest == 2 ^ run + (IF run = 0 THEN 0 ELSE JpegBits(data, symbol.at, run))
      place == k + run
      value == JpegValue(data, symbol.at, size) * 2 ^ band.low
  IN IF k > band.last THEN [at |-> at, rest |-> 0, block |-> block]
     ELSE IF size = 0 THEN IF run < 15 THEN [at |-> symbol.at + run, rest |-> rest - 1, block |-> block] ELSE JpegBands(data, symbol.at, rows, band, k + 16, block)
     ELSE JpegBands(data, symbol.at + size, rows, band, place + 1, IF place > 63 THEN block ELSE [block EXCEPT ![place + 1] = value])
JpegBandsAgain(data, at, rows, band, k, block) ==
  LET symbol == JpegSymbol(data, at, rows, 1, 0)
      run == symbol.v \div 16
      size == symbol.v % 16
      step == 2 ^ band.low
      rest == 2 ^ run + (IF run = 0 THEN 0 ELSE JpegBits(data, symbol.at, run))
      isLast == size = 0 /\ run < 15
      sign == IF JpegBits(data, symbol.at, 1) = 1 THEN step ELSE 0 - step
      walked == IF isLast THEN JpegRefined(data, symbol.at + run, block, k, band.last, 64, step) ELSE JpegRefined(data, IF size = 0 THEN symbol.at ELSE symbol.at + 1, block, k, band.last, run, step)
      put == IF size = 0 \/ walked.k > band.last THEN walked.block ELSE [walked.block EXCEPT ![walked.k + 1] = sign]
  IN IF k > band.last THEN [at |-> at, rest |-> 0, block |-> block] ELSE IF isLast THEN [at |-> walked.at, rest |-> rest - 1, block |-> walked.block] ELSE JpegBandsAgain(data, walked.at, rows, band, walked.k + 1, put)
\* The blocks of each part of a frame after some scans. sides is the size of the frame's units: [wide, high, across, down].
JpegProgressed(bytes, frame, sides, scans) ==
  LET Place(part, x, y) == ((y \div part.high) * sides.across + x \div part.wide) * part.wide * part.high + (y % part.high) * part.wide + (x % part.wide) + 1
      Scan(heaps, j) ==
        LET parts == [k \in DOMAIN j.scan |-> CHOOSE i \in DOMAIN frame.parts : frame.parts[i].id = j.scan[k].id] \o <<>>
            band == j.band
            runs == JpegRuns(bytes, j.at, NoChunks, <<>>)
            alone == frame.parts[parts[1]]
            columns == ((frame.width * alone.wide + sides.wide - 1) \div sides.wide + 7) \div 8
            rows == ((frame.height * alone.high + sides.high - 1) \div sides.high + 7) \div 8
            isAlone == Len(parts) = 1
            count == IF isAlone THEN columns * rows ELSE sides.across * sides.down
            order == IF isAlone THEN <<<<1, 0, 0>>>>
                     ELSE FoldLeftSeq([k \in DOMAIN parts |-> LET part == frame.parts[parts[k]] IN [i \in 1..(part.wide * part.high) |-> <<k, (i - 1) % part.wide, (i - 1) \div part.wide>>] \o <<>>] \o <<>>)
            Unit(d, unit) ==
              LET isFresh == IF j.every = 0 \/ unit = 0 THEN FALSE ELSE unit % j.every = 0
                  start == IF isFresh THEN [d EXCEPT !.run = @ + 1, !.at = 0, !.rest = 0, !.before = [k \in DOMAIN @ |-> 0] \o <<>>] ELSE d
                  data == IF start.run > Len(runs) THEN <<>> ELSE runs[start.run]
                  Block(acc, one) ==
                    LET k == one[1]
                        part == frame.parts[parts[k]]
                        place == IF isAlone THEN Place(part, unit % columns, unit \div columns) ELSE unit * part.wide * part.high + one[3] * part.wide + one[2] + 1
                        old == HeapGet(acc.heaps[parts[k]], place)
                        size == JpegSymbol(data, acc.at, j.codes[j.scan[k].direct], 1, 0)
                        direct == acc.before[k] + JpegValue(data, size.at, size.v)
                        codes == j.codes[16 + j.scan[k].other]
                        done == IF band.first = 0
                                THEN IF band.high = 0 THEN [at |-> size.at + size.v, rest |-> 0, block |-> [old EXCEPT ![1] = direct * 2 ^ band.low]]
                                     ELSE [at |-> acc.at + 1, rest |-> 0, block |-> [old EXCEPT ![1] = @ + JpegBits(data, acc.at, 1) * 2 ^ band.low]]
                                ELSE IF acc.rest > 0 THEN LET kept == IF band.high = 0 THEN [at |-> acc.at, block |-> old] ELSE JpegRefined(data, acc.at, old, band.first, band.last, 64, 2 ^ band.low)
                                                          IN [at |-> kept.at, rest |-> acc.rest - 1, block |-> kept.block]
                                ELSE IF band.high = 0 THEN JpegBands(data, acc.at, codes, band, band.first, old) ELSE JpegBandsAgain(data, acc.at, codes, band, band.first, old)
                        heap == HeapSet(acc.heaps[parts[k]], place, done.block)
                    IN IF done.at >= 0 /\ heap.size >= 0 THEN [acc EXCEPT !.at = done.at, !.rest = done.rest, !.heaps[parts[k]] = heap, !.before[k] = IF band.first = 0 /\ band.high = 0 THEN direct ELSE @] ELSE acc
              IN WebFold(Block, start, order)
        IN WebFold(Unit, [run |-> 1, at |-> 0, before |-> Repeat(0, Len(parts)) \o <<>>, rest |-> 0, heaps |-> heaps], [i \in 1..count |-> i - 1]).heaps
      empty == Repeat(0, 64) \o <<>>
      heaps == WebFold(Scan, [i \in DOMAIN frame.parts |-> HeapOf(Repeat(empty, sides.across * sides.down * frame.parts[i].wide * frame.parts[i].high) \o <<>>)] \o <<>>, scans)
      quants == scans[Len(scans)].quants
      Shown(coefficients, quant) == JpegBlock(coefficients[1], SelectSeq([k \in 1..63 |-> <<k, coefficients[k + 1]>>] \o <<>>, LAMBDA one : one[2] # 0), quant)
  IN [i \in DOMAIN frame.parts |-> LET list == FoldLeftSeq(heaps[i].pages) IN [n \in DOMAIN list |-> Shown(list[n], quants[frame.parts[i].quant])] \o <<>>] \o <<>>
