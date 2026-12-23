\* The lattice algorithms of the modern algorithms draft: ML-KEM (FIPS 203), ML-DSA (FIPS 204) and the KEMs that join
\* ML-KEM with a curve. A polynomial is a sequence of 256 numbers below its prime.
KemPrime == 3329
DsaPrime == 8380417
\* A product of large numbers is made from the octets of one, so that no step passes 2^31.
LatticeShift(high, a, octet, prime) == (((high * 256) % prime) + ((a * octet) % prime)) % prime
LatticeTimes(a, b, prime) ==
  IF prime = KemPrime THEN (a * b) % prime
  ELSE LatticeShift(LatticeShift((a * (b \div 65536)) % prime, a, (b \div 256) % 256, prime), a, b % 256, prime)
LatticeTurned(number, bits) == WebFold(LAMBDA sum, i : 2 * sum + ((number \div 2 ^ i) % 2), 0, [i \in 1..bits |-> i - 1])
LatticePowers(base, count, prime) == WebFold(LAMBDA list, i : Append(list, LatticeTimes(list[Len(list)], base, prime)), <<1>>, [i \in 1..(count - 1) |-> i])
KemRoots == LET powers == LatticePowers(17, 128, KemPrime) IN WebWhole([i \in 1..128 |-> powers[LatticeTurned(i - 1, 7) + 1]])
KemTwists == LET powers == LatticePowers(17, 256, KemPrime) IN WebWhole([i \in 1..128 |-> powers[2 * LatticeTurned(i - 1, 7) + 2]])
DsaRoots == LET powers == LatticePowers(1753, 256, DsaPrime) IN WebWhole([i \in 1..256 |-> powers[LatticeTurned(i - 1, 8) + 1]])
LatticeRoots(prime) == IF prime = KemPrime THEN KemRoots ELSE DsaRoots
\* The number theoretic transform and its inverse.
LatticeInto(poly, prime) ==
  LET roots == LatticeRoots(prime)
      Layer(w, span) ==
        WebWhole([i \in 1..256 |->
          LET root == roots[128 \div span + (i - 1) \div (2 * span) + 1] IN
          IF ((i - 1) \div span) % 2 = 0 THEN (w[i] + LatticeTimes(w[i + span], root, prime)) % prime
          ELSE (w[i - span] + prime - LatticeTimes(w[i], root, prime)) % prime])
  IN WebFold(Layer, poly, <<128, 64, 32, 16, 8, 4, 2>> \o (IF prime = KemPrime THEN <<>> ELSE <<1>>))
LatticeBack(poly, prime) ==
  LET roots == LatticeRoots(prime)
      Layer(w, span) ==
        WebWhole([i \in 1..256 |->
          LET root == roots[256 \div span - (i - 1) \div (2 * span)] IN
          IF ((i - 1) \div span) % 2 = 0 THEN (w[i] + w[i + span]) % prime ELSE LatticeTimes((w[i] + prime - w[i - span]) % prime, root, prime)])
      scale == IF prime = KemPrime THEN 3303 ELSE 8347681
      done == WebFold(Layer, poly, (IF prime = KemPrime THEN <<>> ELSE <<1>>) \o <<2, 4, 8, 16, 32, 64, 128>>)
  IN WebWhole([i \in 1..256 |-> LatticeTimes(done[i], scale, prime)])
LatticePlus(one, other, prime) == WebWhole([i \in 1..256 |-> (one[i] + other[i]) % prime])
LatticeMinus(one, other, prime) == WebWhole([i \in 1..256 |-> (one[i] + prime - other[i]) % prime])
\* The product of two transformed polynomials.
LatticeJoin(one, other, prime) ==
  IF prime # KemPrime THEN WebWhole([i \in 1..256 |-> LatticeTimes(one[i], other[i], prime)])
  ELSE WebWhole([i \in 1..256 |-> IF i % 2 = 1 THEN (one[i] * other[i] + ((one[i + 1] * other[i + 1]) % KemPrime) * KemTwists[(i + 1) \div 2]) % KemPrime
                                  ELSE (one[i - 1] * other[i] + one[i] * other[i - 1]) % KemPrime])
LatticeZero == Repeat(0, 256)
LatticeDot(row, column, prime) == WebFold(LAMBDA sum, i : LatticePlus(sum, LatticeJoin(row[i], column[i], prime), prime), LatticeZero, [i \in DOMAIN row |-> i])
LatticeEach(list, Change(_)) == WebWhole([i \in DOMAIN list |-> Change(list[i])])
LatticeMinusEach(ones, others, prime) == WebWhole([i \in DOMAIN ones |-> LatticeMinus(ones[i], others[i], prime)])
LatticePlusEach(ones, others, prime) == WebWhole([i \in DOMAIN ones |-> LatticePlus(ones[i], others[i], prime)])
\* Numbers of some bits each, the lowest bit first, as octets and back.
LatticePack(values, bits) ==
  WebWhole([k \in 1..((Len(values) * bits) \div 8) |->
    LET first == (8 * k - 8) \div bits + 1
        offset == (8 * k - 8) % bits
        Part(sum, j) ==
          LET shift == j * bits - offset IN
          IF shift >= 8 \/ first + j > Len(values) THEN sum ELSE sum + (IF shift < 0 THEN (values[first + j] \div 2 ^ (-shift)) % 256 ELSE (values[first + j] % 2 ^ (8 - shift)) * 2 ^ shift)
    IN WebFold(Part, 0, [j \in 1..(8 \div bits + 2) |-> j - 1]) % 256])
LatticeUnpack(octets, bits) ==
  WebWhole([n \in 1..((8 * Len(octets)) \div bits) |->
    LET first == ((n - 1) * bits) \div 8 + 1
        offset == ((n - 1) * bits) % 8
        Part(sum, j) ==
          LET shift == 8 * j - offset IN
          IF shift >= bits THEN sum ELSE sum + (IF shift < 0 THEN octets[first] \div 2 ^ offset ELSE (octets[first + j] % 2 ^ (IF bits - shift < 8 THEN bits - shift ELSE 8)) * 2 ^ shift)
    IN WebFold(Part, 0, [j \in 1..((bits + 14) \div 8) |-> j - 1]) % 2 ^ bits])
LatticeSlices(octets, size) == WebWhole([i \in 1..(Len(octets) \div size) |-> SubSeq(octets, (i - 1) * size + 1, i * size)])
\* The first 256 numbers that Taken finds in the output of a sponge.
LatticeSample(name, seed, size, prime) ==
  LET octets == SpongeOf(name, seed, size)
      Three(at) == IF prime = KemPrime THEN <<octets[at] + 256 * (octets[at + 1] % 16), octets[at + 1] \div 16 + 16 * octets[at + 2]>>
                   ELSE <<octets[at] + 256 * octets[at + 1] + 65536 * (octets[at + 2] % 128)>>
      found == SelectSeq(ConcatMap([i \in 1..(size \div 3) |-> 3 * i - 2], Three), LAMBDA number : number < prime)
  IN IF Len(found) >= 256 THEN SubSeq(found, 1, 256) ELSE LatticeSample(name, seed, size + 168, prime)

\* ML-KEM.
KemSizes(name) ==
  CASE name = "ML-KEM-512" -> [rank |-> 2, first |-> 3, wide |-> 10, narrow |-> 4]
    [] name = "ML-KEM-768" -> [rank |-> 3, first |-> 2, wide |-> 10, narrow |-> 4]
    [] OTHER -> [rank |-> 4, first |-> 2, wide |-> 11, narrow |-> 5]
KemMatrix(seed, rank, isTurned) ==
  WebWhole([i \in 1..rank |-> WebWhole([j \in 1..rank |-> LatticeSample("SHAKE128", seed \o (IF isTurned THEN <<i - 1, j - 1>> ELSE <<j - 1, i - 1>>), 504, KemPrime)])])
\* A polynomial of small numbers, each the difference of two counts of bits.
KemNoise(seed, at, spread) ==
  LET octets == SpongeOf("SHAKE256", Append(seed, at), 64 * spread)
      Bit(n) == (octets[n \div 8 + 1] \div 2 ^ (n % 8)) % 2
      Count(from) == IF spread = 2 THEN Bit(from) + Bit(from + 1) ELSE Bit(from) + Bit(from + 1) + Bit(from + 2)
  IN WebWhole([i \in 1..256 |-> LET from == 2 * spread * (i - 1) IN (Count(from) + KemPrime - Count(from + spread)) % KemPrime])
KemNoises(seed, from, count, spread) == WebWhole([i \in 1..count |-> KemNoise(seed, from + i - 1, spread)])
KemShrink(poly, bits) == LatticePack([i \in 1..256 |-> ((poly[i] * 2 ^ bits + 1664) \div KemPrime) % 2 ^ bits], bits)
KemGrow(octets, bits) == LET values == LatticeUnpack(octets, bits) IN WebWhole([i \in 1..256 |-> (values[i] * KemPrime + 2 ^ (bits - 1)) \div 2 ^ bits])
KemJoined(parts) == ConcatMap(parts, LAMBDA part : part)
\* The keys of a seed of 64 octets.
KemKeys(name, seed) ==
  LET rank == KemSizes(name).rank
      spread == KemSizes(name).first
      both == SpongeOf("SHA3-512", SubSeq(seed, 1, 32) \o <<rank>>, 64)
      noise == SubSeq(both, 33, 64)
      secret == LatticeEach(KemNoises(noise, 0, rank, spread), LAMBDA poly : LatticeInto(poly, KemPrime))
      error == LatticeEach(KemNoises(noise, rank, rank, spread), LAMBDA poly : LatticeInto(poly, KemPrime))
      matrix == KemMatrix(SubSeq(both, 1, 32), rank, FALSE)
      sums == [i \in 1..rank |-> LatticePlus(LatticeDot(matrix[i], secret, KemPrime), error[i], KemPrime)]
  IN [seed |-> seed, secret |-> secret, public |-> KemJoined([i \in 1..rank |-> LatticePack(sums[i], 12)]) \o SubSeq(both, 1, 32)]
KemPublicSize(name) == 384 * KemSizes(name).rank + 32
KemCipherSize(name) == LET sizes == KemSizes(name) IN 32 * (sizes.rank * sizes.wide + sizes.narrow)
KemIsPublic(name, public) ==
  IF Len(public) # KemPublicSize(name) THEN FALSE
  ELSE LET values == LatticeUnpack(SubSeq(public, 1, Len(public) - 32), 12) IN \A i \in DOMAIN values : values[i] < KemPrime
KemHide(name, public, message, coins) ==
  LET sizes == KemSizes(name)
      rank == sizes.rank
      sums == LatticeEach(LatticeSlices(SubSeq(public, 1, 384 * rank), 384), LAMBDA octets : LatticeUnpack(octets, 12))
      matrix == KemMatrix(SubSeq(public, 384 * rank + 1, 384 * rank + 32), rank, TRUE)
      once == LatticeEach(KemNoises(coins, 0, rank, sizes.first), LAMBDA poly : LatticeInto(poly, KemPrime))
      errors == KemNoises(coins, rank, rank, 2)
      heads == [i \in 1..rank |-> LatticePlus(LatticeBack(LatticeDot(matrix[i], once, KemPrime), KemPrime), errors[i], KemPrime)]
      tail == LatticePlus(LatticePlus(LatticeBack(LatticeDot(sums, once, KemPrime), KemPrime), KemNoise(coins, 2 * rank, 2), KemPrime), KemGrow(message, 1), KemPrime)
  IN KemJoined([i \in 1..rank |-> KemShrink(heads[i], sizes.wide)]) \o KemShrink(tail, sizes.narrow)
\* A shared secret and its ciphertext, from 32 random octets.
KemWrap(name, public, message) ==
  LET both == SpongeOf("SHA3-512", message \o SpongeOf("SHA3-256", public, 32), 64) IN
  [secret |-> SubSeq(both, 1, 32), cipher |-> KemHide(name, public, message, SubSeq(both, 33, 64))]
KemUnwrap(name, key, cipher) ==
  LET sizes == KemSizes(name)
      head == 32 * sizes.wide
      heads == LatticeEach(LatticeSlices(SubSeq(cipher, 1, head * sizes.rank), head), LAMBDA octets : LatticeInto(KemGrow(octets, sizes.wide), KemPrime))
      tail == KemGrow(SubSeq(cipher, head * sizes.rank + 1, Len(cipher)), sizes.narrow)
      message == KemShrink(LatticeMinus(tail, LatticeBack(LatticeDot(key.secret, heads, KemPrime), KemPrime), KemPrime), 1)
      made == KemWrap(name, key.public, message)
  IN IF made.cipher = cipher THEN made.secret ELSE SpongeOf("SHAKE256", SubSeq(key.seed, 33, 64) \o cipher, 32)

\* ML-DSA.
DsaSizes(name) ==
  CASE name = "ML-DSA-44" -> [rows |-> 4, columns |-> 4, spread |-> 2, ones |-> 39, tag |-> 32, wide |-> 17, low |-> 95232, hints |-> 80]
    [] name = "ML-DSA-65" -> [rows |-> 6, columns |-> 5, spread |-> 4, ones |-> 49, tag |-> 48, wide |-> 19, low |-> 261888, hints |-> 55]
    [] OTHER -> [rows |-> 8, columns |-> 7, spread |-> 2, ones |-> 60, tag |-> 64, wide |-> 19, low |-> 261888, hints |-> 75]
DsaMatrix(seed, sizes) == WebWhole([i \in 1..sizes.rows |-> WebWhole([j \in 1..sizes.columns |-> LatticeSample("SHAKE128", seed \o <<j - 1, i - 1>>, 840, DsaPrime)])])
\* A polynomial of numbers from -spread to spread.
DsaNoise(seed, at, spread, size) ==
  LET octets == SpongeOf("SHAKE256", seed \o <<at, 0>>, size)
      halves == [i \in 1..(2 * size) |-> LET octet == octets[(i + 1) \div 2] IN IF i % 2 = 1 THEN octet % 16 ELSE octet \div 16]
      found == SelectSeq(halves, LAMBDA half : half < (IF spread = 2 THEN 15 ELSE 9))
  IN IF Len(found) < 256 THEN DsaNoise(seed, at, spread, size + 136)
     ELSE WebWhole([i \in 1..256 |-> (DsaPrime + spread - (IF spread = 2 THEN found[i] % 5 ELSE found[i])) % DsaPrime])
\* The low part of a number, between -half and half, for a step of 2 * half.
DsaLow(number, half) == LET rest == number % (2 * half) IN IF rest > half THEN rest - 2 * half ELSE rest
\* A number's high and low parts for the step of 2 * low.
DsaParts(number, low) ==
  LET rest == DsaLow(number, low) IN IF number - rest = DsaPrime - 1 THEN <<0, rest - 1>> ELSE <<(number - rest) \div (2 * low), rest>>
DsaSigned(number) == IF number > DsaPrime \div 2 THEN number - DsaPrime ELSE number
DsaIsUnder(polys, limit) == \A i \in DOMAIN polys : \A j \in 1..256 : DsaSigned(polys[i][j]) \in (1 - limit)..(limit - 1)
DsaKeys(name, seed) ==
  LET sizes == DsaSizes(name)
      all == SpongeOf("SHAKE256", seed \o <<sizes.rows, sizes.columns>>, 128)
      noise == SubSeq(all, 33, 96)
      Noises(from, count) == WebWhole([i \in 1..count |-> DsaNoise(noise, from + i - 1, sizes.spread, 272)])
      first == Noises(0, sizes.columns)
      second == Noises(sizes.columns, sizes.rows)
      firstInto == LatticeEach(first, LAMBDA poly : LatticeInto(poly, DsaPrime))
      matrix == DsaMatrix(SubSeq(all, 1, 32), sizes)
      sums == WebWhole([i \in 1..sizes.rows |-> LatticePlus(LatticeBack(LatticeDot(matrix[i], firstInto, DsaPrime), DsaPrime), second[i], DsaPrime)])
      High(number) == (number - DsaLow(number, 4096)) \div 8192
      public == SubSeq(all, 1, 32) \o KemJoined([i \in 1..sizes.rows |-> LatticePack([j \in 1..256 |-> High(sums[i][j])], 10)])
      lows == [i \in 1..sizes.rows |-> LatticeInto([j \in 1..256 |-> (DsaLow(sums[i][j], 4096) + DsaPrime) % DsaPrime], DsaPrime)]
  IN [seed |-> seed, public |-> public, secret |-> SubSeq(all, 97, 128), matrix |-> matrix, first |-> firstInto,
      second |-> LatticeEach(second, LAMBDA poly : LatticeInto(poly, DsaPrime)), low |-> WebWhole(lows), digest |-> SpongeOf("SHAKE256", public, 64)]
DsaPublicSize(name) == 32 + 320 * DsaSizes(name).rows
DsaMessage(digest, context, octets) == SpongeOf("SHAKE256", digest \o <<0, Len(context)>> \o context \o octets, 64)
DsaNext(octets, at, top) == IF at > Len(octets) THEN at ELSE IF octets[at] <= top THEN at ELSE DsaNext(octets, at + 1, top)
\* The challenge, which has a few 1s and -1s.
DsaBall(seed, ones, size) ==
  LET octets == SpongeOf("SHAKE256", seed, size)
      Sign(i) == IF (octets[i \div 8 + 1] \div 2 ^ (i % 8)) % 2 = 1 THEN DsaPrime - 1 ELSE 1
      Step(acc, i) ==
        LET top == 256 - ones + i - 1
            at == DsaNext(octets, acc.at, top)
            place == octets[at] + 1
        IN IF at > size THEN [acc EXCEPT !.at = at] ELSE [at |-> at + 1, poly |-> WebWhole([acc.poly EXCEPT ![top + 1] = acc.poly[place], ![place] = Sign(i - 1)])]
      done == WebFold(Step, [at |-> 9, poly |-> LatticeZero], [i \in 1..ones |-> i])
  IN IF done.at > size + 1 THEN DsaBall(seed, ones, size + 136) ELSE done.poly
DsaHighPack(polys, sizes) == KemJoined([i \in DOMAIN polys |-> LatticePack(polys[i], IF sizes.low = 95232 THEN 6 ELSE 4)])
\* Where the hints are 1, as the places in each polynomial and then the count so far of each.
DsaHintPack(hints, sizes) ==
  LET places == [i \in DOMAIN hints |-> SelectSeq([j \in 1..256 |-> j - 1], LAMBDA j : hints[i][j + 1])]
      all == KemJoined(places)
      counts == WebFold(LAMBDA list, i : Append(list, (IF list = <<>> THEN 0 ELSE list[Len(list)]) + Len(places[i])), <<>>, [i \in DOMAIN places |-> i])
  IN all \o Repeat(0, sizes.hints - Len(all)) \o counts
DsaHintUnpack(octets, sizes) ==
  LET counts == [i \in 0..sizes.rows |-> IF i = 0 THEN 0 ELSE octets[sizes.hints + i]]
      isWhole == IF \E i \in 1..sizes.rows : counts[i] < counts[i - 1] \/ counts[i] > sizes.hints THEN FALSE
                 ELSE (\A i \in 1..sizes.rows : \A j \in (counts[i - 1] + 2)..counts[i] : octets[j - 1] < octets[j]) /\ \A j \in (counts[sizes.rows] + 1)..sizes.hints : octets[j] = 0
      Places(i) == {octets[j] : j \in (counts[i - 1] + 1)..counts[i]}
  IN IF ~isWhole THEN Empty ELSE WebWhole([i \in 1..sizes.rows |-> LET places == Places(i) IN WebWhole([j \in 1..256 |-> (j - 1) \in places])])
DsaTry(sizes, key, message, seed, count) ==
  LET bits == sizes.wide + 1
      top == 2 ^ sizes.wide
      Mask(i) == LET at == count + i - 1
                     values == LatticeUnpack(SpongeOf("SHAKE256", seed \o <<at % 256, at \div 256>>, 32 * bits), bits)
                 IN WebWhole([j \in 1..256 |-> (top - values[j] + DsaPrime) % DsaPrime])
      masks == WebWhole([i \in 1..sizes.columns |-> Mask(i)])
      masksInto == LatticeEach(masks, LAMBDA poly : LatticeInto(poly, DsaPrime))
      sums == WebWhole([i \in 1..sizes.rows |-> LatticeBack(LatticeDot(key.matrix[i], masksInto, DsaPrime), DsaPrime)])
      High(poly) == WebWhole([j \in 1..256 |-> DsaParts(poly[j], sizes.low)[1]])
      Low(poly) == WebWhole([j \in 1..256 |-> (DsaParts(poly[j], sizes.low)[2] + DsaPrime) % DsaPrime])
      tag == SpongeOf("SHAKE256", message \o DsaHighPack(LatticeEach(sums, High), sizes), sizes.tag)
      ball == LatticeInto(DsaBall(tag, sizes.ones, 136), DsaPrime)
      Under(polys) == LatticeEach(polys, LAMBDA poly : LatticeBack(LatticeJoin(ball, poly, DsaPrime), DsaPrime))
      answer == LatticePlusEach(masks, Under(key.first), DsaPrime)
      rests == LatticeMinusEach(sums, Under(key.second), DsaPrime)
      lows == Under(key.low)
      highs == LatticeEach(rests, High)
      moved == LatticeEach(LatticePlusEach(rests, lows, DsaPrime), High)
      hints == WebWhole([i \in 1..sizes.rows |-> WebWhole([j \in 1..256 |-> highs[i][j] # moved[i][j]])])
      total == WebFold(LAMBDA sum, i : sum + Cardinality({j \in 1..256 : hints[i][j]}), 0, [i \in 1..sizes.rows |-> i])
      slack == sizes.ones * sizes.spread
      isGood == IF ~DsaIsUnder(answer, top - slack) THEN FALSE ELSE IF ~DsaIsUnder(LatticeEach(rests, Low), sizes.low - slack) THEN FALSE
                ELSE IF ~DsaIsUnder(lows, sizes.low) THEN FALSE ELSE total <= sizes.hints
  IN IF ~isGood THEN DsaTry(sizes, key, message, seed, count + sizes.columns)
     ELSE tag \o KemJoined([i \in 1..sizes.columns |-> LatticePack([j \in 1..256 |-> top - DsaSigned(answer[i][j])], bits)]) \o DsaHintPack(hints, sizes)
DsaSign(name, key, context, octets, random) ==
  LET message == DsaMessage(key.digest, context, octets) IN DsaTry(DsaSizes(name), key, message, SpongeOf("SHAKE256", key.secret \o random \o message, 64), 0)
DsaVerify(name, public, context, octets, signature) ==
  LET sizes == DsaSizes(name)
      bits == sizes.wide + 1
      top == 2 ^ sizes.wide
      answerSize == 32 * bits * sizes.columns
      isSized == Len(signature) = sizes.tag + answerSize + sizes.hints + sizes.rows
      tag == SubSeq(signature, 1, sizes.tag)
      answer == LatticeEach(LatticeSlices(SubSeq(signature, sizes.tag + 1, sizes.tag + answerSize), 32 * bits),
                            LAMBDA slice : LET values == LatticeUnpack(slice, bits) IN WebWhole([j \in 1..256 |-> (top - values[j] + DsaPrime) % DsaPrime]))
      hints == DsaHintUnpack(SubSeq(signature, sizes.tag + answerSize + 1, Len(signature)), sizes)
      matrix == DsaMatrix(SubSeq(public, 1, 32), sizes)
      highs == LatticeEach(LatticeSlices(SubSeq(public, 33, Len(public)), 320),
                           LAMBDA slice : LET values == LatticeUnpack(slice, 10) IN LatticeInto(WebWhole([j \in 1..256 |-> values[j] * 8192]), DsaPrime))
      message == DsaMessage(SpongeOf("SHAKE256", public, 64), context, octets)
      ball == LatticeInto(DsaBall(tag, sizes.ones, 136), DsaPrime)
      answerInto == LatticeEach(answer, LAMBDA poly : LatticeInto(poly, DsaPrime))
      count == (DsaPrime - 1) \div (2 * sizes.low)
      Hinted(number, isMoved) ==
        LET parts == DsaParts(number, sizes.low) IN IF ~isMoved THEN parts[1] ELSE IF parts[2] > 0 THEN (parts[1] + 1) % count ELSE (parts[1] + count - 1) % count
      Row(i) == LET sum == LatticeBack(LatticeMinus(LatticeDot(matrix[i], answerInto, DsaPrime), LatticeJoin(ball, highs[i], DsaPrime), DsaPrime), DsaPrime)
                IN WebWhole([j \in 1..256 |-> Hinted(sum[j], hints[i][j])])
  IN IF ~isSized THEN FALSE ELSE IF hints = Empty THEN FALSE ELSE IF ~DsaIsUnder(answer, top - sizes.ones * sizes.spread) THEN FALSE
     ELSE SpongeOf("SHAKE256", message \o DsaHighPack(WebWhole([i \in 1..sizes.rows |-> Row(i)]), sizes), sizes.tag) = tag

\* The hybrids: ML-KEM with a group, joined by SHA3-256.
DuoSizes(name) ==
  CASE name = "MLKEM768-P256" -> [kem |-> "ML-KEM-768", group |-> "P-256", seed |-> 128, point |-> 65, label |-> N("MLKEM768-P256")]
    [] name = "MLKEM768-X25519" -> [kem |-> "ML-KEM-768", group |-> "X25519", seed |-> 32, point |-> 32, label |-> <<92, 46, 47, 47, 94, 92>>]
    [] OTHER -> [kem |-> "ML-KEM-1024", group |-> "P-384", seed |-> 48, point |-> 97, label |-> N("MLKEM1024-P384")]
\* The scalar of a seed, or Empty.
DuoScalar(group, seed) ==
  LET curve == CurveOf(group)
      number == BigFrom(SubSeq(seed, 1, curve.size))
  IN IF group = "X25519" THEN seed ELSE IF Len(seed) < curve.size THEN Empty
     ELSE IF number = <<>> \/ ~BigLess(number, curve.order.modulus) THEN DuoScalar(group, SubSeq(seed, curve.size + 1, Len(seed))) ELSE number
DuoElement(group, scalar) ==
  LET curve == CurveOf(group) IN IF group = "X25519" THEN LadderPublic(group, scalar) ELSE CurveWrite(curve, CurvePlain(curve, CurveTimes(curve, scalar, curve.start)))
\* The secret that a scalar and an element share, or Empty where the element isn't one.
DuoShared(group, scalar, element) ==
  LET curve == CurveOf(group)
      point == CurveRead(curve, element)
  IN IF group = "X25519" THEN LadderTimes(group, scalar, element) ELSE IF point = Empty THEN Empty ELSE BigTo(CurvePlain(curve, CurveTimes(curve, scalar, point)).x, curve.size)
DuoKeys(name, seed) ==
  LET sizes == DuoSizes(name)
      all == SpongeOf("SHAKE256", seed, 64 + sizes.seed)
      key == KemKeys(sizes.kem, SubSeq(all, 1, 64))
      scalar == DuoScalar(sizes.group, SubSeq(all, 65, 64 + sizes.seed))
  IN IF scalar = Empty THEN Empty ELSE LET element == DuoElement(sizes.group, scalar) IN [seed |-> seed, kem |-> key, scalar |-> scalar, element |-> element, public |-> key.public \o element]
DuoPublicSize(name) == LET sizes == DuoSizes(name) IN KemPublicSize(sizes.kem) + sizes.point
DuoCipherSize(name) == LET sizes == DuoSizes(name) IN KemCipherSize(sizes.kem) + sizes.point
DuoJoin(sizes, secret, shared, cipher, element) == SpongeOf("SHA3-256", secret \o shared \o cipher \o element \o sizes.label, 32)
\* Empty where the public key isn't one. The random octets are 32 for ML-KEM and then the group's seed.
DuoWrap(name, public, random) ==
  LET sizes == DuoSizes(name)
      size == KemPublicSize(sizes.kem)
      head == SubSeq(public, 1, size)
      element == SubSeq(public, size + 1, Len(public))
      scalar == DuoScalar(sizes.group, SubSeq(random, 33, 32 + sizes.seed))
      shared == DuoShared(sizes.group, scalar, element)
      cipher == DuoElement(sizes.group, scalar)
      made == KemWrap(sizes.kem, head, SubSeq(random, 1, 32))
  IN IF ~KemIsPublic(sizes.kem, head) \/ scalar = Empty THEN Empty ELSE IF shared = Empty THEN Empty
     ELSE [secret |-> DuoJoin(sizes, made.secret, shared, cipher, element), cipher |-> made.cipher \o cipher]
DuoUnwrap(name, key, cipher) ==
  LET sizes == DuoSizes(name)
      size == KemCipherSize(sizes.kem)
      element == SubSeq(cipher, size + 1, Len(cipher))
      shared == DuoShared(sizes.group, key.scalar, element)
  IN IF shared = Empty THEN Empty ELSE DuoJoin(sizes, KemUnwrap(sizes.kem, key.kem, SubSeq(cipher, 1, size)), shared, element, key.element)
