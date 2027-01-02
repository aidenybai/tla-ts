\* A decoder of FLAC (RFC 9639), for samples of at most 24 bits. Places in the octets are counted in bits from 0, and the octets end in some zeros, so
\* that a read past the end gives bits that the caller's test of the last place refuses.
FlacBits(bytes, at, count) ==
  LET byte == at \div 8
      word == bytes[byte + 1] * 65536 + bytes[byte + 2] * 256 + bytes[byte + 3]
  IN IF count = 0 THEN 0 ELSE IF count > 16 THEN FlacBits(bytes, at, count - 16) * 65536 + FlacBits(bytes, at + count - 16, 16) ELSE (word \div 2 ^ (24 - (at % 8) - count)) % 2 ^ count
FlacSigned(bytes, at, count) == LET n == FlacBits(bytes, at, count) IN IF count = 0 THEN 0 ELSE IF n >= 2 ^ (count - 1) THEN n - 2 ^ (count - 1) - 2 ^ (count - 1) ELSE n
\* The bits that each octet from 0 takes without its leading zeros.
FlacLengths == [i \in 1..256 |-> Cardinality({j \in 0..7 : 2 ^ j < i})] \o <<>>
\* How many zero bits come before the next bit that is set.
FlacZeros(bytes, at, count) ==
  LET left == 8 - (at % 8)
      part == IF at \div 8 >= Len(bytes) THEN 1 ELSE FlacBits(bytes, at, left)
  IN IF part = 0 THEN FlacZeros(bytes, at + left, count + left) ELSE count + left - FlacLengths[part + 1]
\* The coded residual (§9.2.7): [at, list], or Absent for one that is damaged.
FlacResidual(bytes, at, size, order) ==
  LET width == FlacBits(bytes, at, 2) + 4
      parts == 2 ^ FlacBits(bytes, at + 2, 4)
      Part(got, i) ==
        LET rice == FlacBits(bytes, got.at, width)
            count == size \div parts - (IF i = 1 THEN order ELSE 0)
            raw == FlacBits(bytes, got.at + width, 5)
            Plain(have, j) == [at |-> have.at + raw, list |-> ChunkAppend(have.list, FlacSigned(bytes, have.at, raw))]
            Rice(have, j) ==
              LET high == FlacZeros(bytes, have.at, 0)
                  code == high * 2 ^ rice + FlacBits(bytes, have.at + high + 1, rice)
              IN IF have.at > 8 * Len(bytes) - 64 THEN have ELSE [at |-> have.at + high + 1 + rice, list |-> ChunkAppend(have.list, IF code % 2 = 0 THEN code \div 2 ELSE -((code + 1) \div 2))]
            steps == [j \in 1..count |-> j]
        IN IF rice = 2 ^ width - 1 THEN WebFold(Plain, [got EXCEPT !.at = @ + width + 5], steps) ELSE WebFold(Rice, [got EXCEPT !.at = @ + width], steps)
      done == WebFold(Part, [at |-> at + 6, list |-> NoChunks], [i \in 1..parts |-> i])
  IN IF width > 5 \/ size % parts # 0 \/ size \div parts < order THEN Absent ELSE [at |-> done.at, list |-> ChunkValues(done.list)]
\* The samples that a predictor gives, whose window holds the last ones, the newest first. The sum is taken in two halves, which fit in 32 bits.
FlacGuess(coefficients, window, i, high, low) ==
  IF i > Len(coefficients) THEN <<high + low \div 4096, low % 4096>> ELSE FlacGuess(coefficients, window, i + 1, high + coefficients[i] * (window[i] \div 4096), low + coefficients[i] * (window[i] % 4096))
FlacRestore(first, residual, coefficients, shift) ==
  LET Step(got, change) ==
        LET sum == FlacGuess(coefficients, got.window, 1, 0, 0)
            n == change + (IF shift <= 12 THEN sum[1] * 2 ^ (12 - shift) + sum[2] \div 2 ^ shift ELSE sum[1] \div 2 ^ (shift - 12))
        IN [window |-> <<n>> \o SubSeq(got.window, 1, Len(coefficients) - 1), list |-> ChunkAppend(got.list, n)]
  IN IF coefficients = <<>> THEN residual ELSE first \o ChunkValues(WebFold(Step, [window |-> Reverse(first), list |-> NoChunks], residual).list)
\* A subframe (§9.2): [at, list], or Absent.
FlacSubframe(bytes, start, depth, size) ==
  LET type == FlacBits(bytes, start + 1, 6)
      isShort == FlacBits(bytes, start + 7, 1) = 1
      wasted == IF isShort THEN FlacZeros(bytes, start + 8, 0) + 1 ELSE 0
      bits == depth - wasted
      at == start + 8 + wasted
      order == IF type >= 32 THEN type - 31 ELSE type - 8
      Plain(count) == [i \in 1..count |-> FlacSigned(bytes, at + (i - 1) * bits, bits)] \o <<>>
      past == at + order * bits
      precision == FlacBits(bytes, past, 4) + 1
      shift == FlacSigned(bytes, past + 4, 5)
      own == [i \in 1..order |-> FlacSigned(bytes, past + 9 + (i - 1) * precision, precision)] \o <<>>
      fixed == <<<<>>, <<1>>, <<2, -1>>, <<3, -3, 1>>, <<4, -6, 4, -1>>>>[order + 1]
      residual == FlacResidual(bytes, IF type >= 32 THEN past + 9 + order * precision ELSE past, size, order)
      got == CASE type = 0 -> [at |-> at + bits, list |-> Repeat(FlacSigned(bytes, at, bits), size)]
               [] type = 1 -> [at |-> at + size * bits, list |-> Plain(size)]
               [] type \in 8..12 -> IF residual = Absent THEN Absent ELSE [at |-> residual.at, list |-> FlacRestore(Plain(order), residual.list, fixed, 0)]
               [] type >= 32 -> IF residual = Absent \/ precision = 16 \/ shift < 0 THEN Absent ELSE [at |-> residual.at, list |-> FlacRestore(Plain(order), residual.list, own, shift)]
               [] OTHER -> Absent
  IN IF bits < 1 \/ order > size THEN Absent ELSE IF got = Absent THEN Absent ELSE IF ~isShort THEN got ELSE [got EXCEPT !.list = [i \in DOMAIN @ |-> @[i] * 2 ^ wasted] \o <<>>]
\* Checksums that shift in the highest bit first, of 8 bits with x^8 + x^2 + x + 1 and of 16 bits with x^16 + x^15 + x^2 + 1.
FlacTable(top, divisor) ==
  LET Turn(n, i) == IF n >= top THEN BitwiseInt("xor", (n - top) * 2, divisor) ELSE n * 2
  IN [i \in 1..256 |-> WebFold(Turn, (i - 1) * (top \div 128), <<1, 2, 3, 4, 5, 6, 7, 8>>)] \o <<>>
FlacTable8 == FlacTable(128, 7)
FlacTable16 == FlacTable(32768, 32773)
FlacCheck8(bytes) == WebFold(LAMBDA sum, byte : FlacTable8[BitwiseInt("xor", sum, byte) + 1], 0, bytes)
FlacCheck16(bytes) == WebFold(LAMBDA sum, byte : BitwiseInt("xor", (sum % 256) * 256, FlacTable16[BitwiseInt("xor", sum \div 256, byte) + 1]), 0, bytes)
\* The octets before the first frame, after all blocks of metadata from a place.
FlacSkip(bytes, at) ==
  LET next == at + 4 + FlacBits(bytes \o <<0, 0>>, 8 * at + 8, 24) IN IF at + 4 > Len(bytes) THEN Len(bytes) ELSE IF bytes[at + 1] >= 128 THEN next ELSE FlacSkip(bytes, next)
\* What the stream information block after the marker says (§8.2): [rate, channels, depth, from], with the octets before the first frame, or Absent.
FlacInfo(bytes) ==
  IF Len(bytes) < 42 THEN Absent ELSE IF SubSeq(bytes, 1, 4) # N("fLaC") \/ bytes[5] % 128 # 0 THEN Absent
     ELSE [rate |-> FlacBits(bytes, 144, 20), channels |-> FlacBits(bytes, 164, 3) + 1, depth |-> FlacBits(bytes, 167, 5) + 1, from |-> FlacSkip(bytes, 4)]
\* A frame (§9) after some octets: [rate, depth, lists, end], whose lists are the samples of each channel, or Absent.
FlacFrame(whole, from, info) ==
  LET bytes == SubSeq(whole, from + 1, Len(whole)) \o <<0, 0, 0, 0, 0, 0, 0, 0>>
      sizing == FlacBits(bytes, 16, 4)
      rating == FlacBits(bytes, 20, 4)
      tie == FlacBits(bytes, 24, 4)
      depth == <<info.depth, 8, 12, 0, 16, 20, 24, 32>>[FlacBits(bytes, 28, 3) + 1]
      lead == bytes[5]
      numbered == 32 + 8 * (IF lead < 128 THEN 1 ELSE IF lead < 224 THEN 2 ELSE IF lead < 240 THEN 3 ELSE IF lead < 248 THEN 4 ELSE IF lead < 252 THEN 5 ELSE IF lead < 254 THEN 6 ELSE 7)
      sized == numbered + (IF sizing = 6 THEN 8 ELSE IF sizing = 7 THEN 16 ELSE 0)
      size == IF sizing = 1 THEN 192 ELSE IF sizing \in 2..5 THEN 144 * 2 ^ sizing ELSE IF sizing >= 8 THEN 2 ^ sizing ELSE FlacBits(bytes, numbered, sized - numbered) + 1
      rated == sized + (IF rating = 12 THEN 8 ELSE IF rating \in {13, 14} THEN 16 ELSE 0)
      given == FlacBits(bytes, sized, rated - sized)
      rate == IF rating = 0 THEN info.rate ELSE IF rating < 12 THEN <<88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000>>[rating] ELSE IF rating = 12 THEN given * 1000 ELSE IF rating = 13 THEN given ELSE given * 10
      count == IF tie < 8 THEN tie + 1 ELSE 2
      Part(got, i) ==
        LET isSide == (tie \in {8, 10} /\ i = 2) \/ (tie = 9 /\ i = 1)
            one == FlacSubframe(bytes, got.at, depth + (IF isSide THEN 1 ELSE 0), size)
        IN IF got = Absent THEN Absent ELSE IF one = Absent THEN Absent ELSE IF one.at > 8 * (Len(bytes) - 8) THEN Absent ELSE [at |-> one.at, lists |-> Append(got.lists, one.list)]
      parts == WebFold(Part, [at |-> rated + 8, lists |-> <<>>], [i \in 1..count |-> i])
      end == (parts.at + 7) \div 8
      one == parts.lists[1]
      two == parts.lists[2]
      lists == CASE tie < 8 -> parts.lists [] tie = 8 -> <<one, [i \in 1..size |-> one[i] - two[i]] \o <<>>>> [] tie = 9 -> <<[i \in 1..size |-> one[i] + two[i]] \o <<>>, two>>
                 [] OTHER -> LET Mid(i) == one[i] * 2 + (two[i] % 2) IN <<[i \in 1..size |-> (Mid(i) + two[i]) \div 2] \o <<>>, [i \in 1..size |-> (Mid(i) - two[i]) \div 2] \o <<>>>>
  IN IF Len(bytes) < 16 THEN Absent ELSE IF FlacBits(bytes, 0, 15) # 32764 \/ sizing = 0 \/ rating = 15 \/ tie > 10 \/ depth \notin 4..24 \/ lead = 255 THEN Absent
     ELSE IF FlacCheck8(SubSeq(bytes, 1, rated \div 8)) # bytes[rated \div 8 + 1] THEN Absent ELSE IF parts = Absent THEN Absent
     ELSE IF end + 2 > Len(bytes) - 8 THEN Absent ELSE IF FlacCheck16(SubSeq(bytes, 1, end)) # bytes[end + 1] * 256 + bytes[end + 2] THEN Absent ELSE [rate |-> rate, depth |-> depth, lists |-> lists, end |-> from + end + 2]
