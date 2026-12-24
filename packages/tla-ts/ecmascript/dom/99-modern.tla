\* The symmetric algorithms of the modern algorithms draft: cSHAKE and KMAC (SP 800-185), TurboSHAKE and KangarooTwelve
\* (RFC 9861), ChaCha20-Poly1305 (RFC 8439), AES-OCB (RFC 7253) and Argon2 (RFC 9106) with BLAKE2b (RFC 7693).
\* The octets of a number, the highest first and none for 0.
OctetsOf(number) == IF number = 0 THEN <<>> ELSE OctetsOf(number \div 256) \o <<number % 256>>
SpongeSize(number, isLeft) ==
  LET octets == IF number = 0 THEN <<0>> ELSE OctetsOf(number) IN IF isLeft THEN <<Len(octets)>> \o octets ELSE Append(octets, Len(octets))
SpongeText(octets, bits) == SpongeSize(bits, TRUE) \o octets
SpongeFill(octets, rate) == LET all == SpongeSize(rate, TRUE) \o octets IN all \o Repeat(0, (rate - (Len(all) % rate)) % rate)
SpongeRate(name) == IF name \in {"cSHAKE128", "TurboSHAKE128", "KT128", "KMAC128"} THEN 168 ELSE 136
\* The first bits of some octets, where an octet's lowest bit is its first.
SpongeCut(octets, bits) == IF bits % 8 = 0 THEN octets ELSE [octets EXCEPT ![Len(octets)] = @ % 2 ^ (bits % 8)]
SpongeNamed(octets, rate, function, custom, bits) ==
  LET size == (bits + 7) \div 8
      head == SpongeFill(SpongeText(function, 8 * Len(function)) \o SpongeText(custom, 8 * Len(custom)), rate)
  IN IF bits = 0 THEN <<>> ELSE SpongeCut(IF function = <<>> /\ custom = <<>> THEN SpongeRun(octets, rate, 31, 24, size) ELSE SpongeRun(head \o octets, rate, 4, 24, size), bits)
SpongeMac(name, key, keyBits, octets, custom, bits) ==
  LET rate == SpongeRate(name) IN SpongeNamed(SpongeFill(SpongeText(key, keyBits), rate) \o octets \o SpongeSize(bits, FALSE), rate, N("KMAC"), custom, bits)
SpongeTree(octets, rate, custom, size) ==
  LET all == octets \o custom \o Append(OctetsOf(Len(custom)), Len(OctetsOf(Len(custom))))
      count == (Len(all) + 8191) \div 8192
      Leaf(i) == SpongeRun(FetchAt(all, 8192 * i + 1, 8192), rate, 11, 12, IF rate = 168 THEN 32 ELSE 64)
      node == SubSeq(all, 1, 8192) \o <<3, 0, 0, 0, 0, 0, 0, 0>> \o ConcatMap([i \in 1..(count - 1) |-> i], Leaf) \o Append(OctetsOf(count - 1), Len(OctetsOf(count - 1))) \o <<255, 255>>
  IN IF count = 1 THEN SpongeRun(all, rate, 7, 12, size) ELSE SpongeRun(node, rate, 6, 12, size)

\* ChaCha20 and Poly1305. A word is two halves, the highest first.
ChaWord(octets, at) == <<octets[at + 3] * 256 + octets[at + 2], octets[at + 1] * 256 + octets[at]>>
ChaOctets(word) == <<word[2] % 256, word[2] \div 256, word[1] % 256, word[1] \div 256>>
ChaTurn(state, places) ==
  LET a == DigestSum(<<state[places[1]], state[places[2]]>>)
      d == WebWhole(DigestShift(DigestXor(state[places[4]], a), 16, TRUE))
      c == DigestSum(<<state[places[3]], d>>)
      b == WebWhole(DigestShift(DigestXor(state[places[2]], c), 20, TRUE))
      nextA == DigestSum(<<a, b>>)
      nextD == WebWhole(DigestShift(DigestXor(d, nextA), 24, TRUE))
      nextC == DigestSum(<<c, nextD>>)
      nextB == WebWhole(DigestShift(DigestXor(b, nextC), 25, TRUE))
  IN WebWhole([state EXCEPT ![places[1]] = nextA, ![places[2]] = nextB, ![places[3]] = nextC, ![places[4]] = nextD])
ChaPlaces == <<<<1, 5, 9, 13>>, <<2, 6, 10, 14>>, <<3, 7, 11, 15>>, <<4, 8, 12, 16>>, <<1, 6, 11, 16>>, <<2, 7, 12, 13>>, <<3, 8, 9, 14>>, <<4, 5, 10, 15>>>>
ChaBlock(key, iv, count) == ChaBlockFrom(key, <<<<count \div 65536, count % 65536>>>> \o [i \in 1..3 |-> ChaWord(iv, 4 * i - 3)])
ChaBlockFrom(key, counters) ==
  LET start == <<<<24944, 30821>>, <<13088, 25710>>, <<31074, 11570>>, <<27424, 25972>>>> \o [i \in 1..8 |-> ChaWord(key, 4 * i - 3)] \o counters
      done == WebFold(LAMBDA state, i : ChaTurn(state, ChaPlaces[((i - 1) % 8) + 1]), start, [i \in 1..80 |-> i])
  IN ConcatMap([i \in 1..16 |-> DigestSum(<<start[i], done[i]>>)], ChaOctets)
ChaCover(key, iv, octets) ==
  LET Part(i) == LET part == FetchAt(octets, 64 * i - 63, 64) IN DigestXor(part, ChaBlock(key, iv, i)) IN ConcatMap([i \in 1..((Len(octets) + 63) \div 64) |-> i], Part)
PolyRing == BigRing(BNSub(BNPow2(130), <<5>>))
PolyTag(key, octets) ==
  LET factor == BigFromLow([i \in 1..16 |-> CASE i \in {4, 8, 12, 16} -> key[i] % 16 [] i \in {5, 9, 13} -> key[i] - (key[i] % 4) [] OTHER -> key[i]])
      Step(sum, i) == BigTimes(PolyRing, BNAdd(sum, BigFromLow(Append(FetchAt(octets, 16 * i - 15, 16), 1))), factor)
      sum == WebFold(Step, <<>>, [i \in 1..((Len(octets) + 15) \div 16) |-> i])
  IN BigToLow(BNLowBits(BNAdd(sum, BigFromLow(SubSeq(key, 17, 32))), 128), 16)
ChaTag(key, iv, extra, covered) ==
  LET Filled(octets) == octets \o Repeat(0, (16 - (Len(octets) % 16)) % 16)
      Size(octets) == BigToLow(BNFromInt(Len(octets)), 8)
  IN PolyTag(ChaBlock(key, iv, 0), Filled(extra) \o Filled(covered) \o Size(extra) \o Size(covered))

\* AES-OCB.
OcbDouble(block) == [i \in 1..16 |-> LET twice == ((block[i] * 2) % 256) + (IF i = 16 THEN 0 ELSE block[i + 1] \div 128) IN IF i = 16 /\ block[1] >= 128 THEN BitwiseInt("xor", twice, 135) ELSE twice]
OcbZeros(i) == IF i % 2 = 1 THEN 0 ELSE 1 + OcbZeros(i \div 2)
\* The offsets of some whole blocks, after a first one.
OcbOffsets(keys, first, count) ==
  LET dollar == WebWhole(OcbDouble(CipherBlock(keys, Repeat(0, 16))))
      lows == WebFold(LAMBDA list, i : Append(list, WebWhole(OcbDouble(list[Len(list)]))), <<WebWhole(OcbDouble(dollar))>>, [i \in 1..24 |-> i])
  IN WebFold(LAMBDA list, i : Append(list, WebWhole(DigestXor(list[i], lows[OcbZeros(i) + 1]))), <<first>>, [i \in 1..count |-> i])
OcbFilled(part) == Append(part, 128) \o Repeat(0, 15 - Len(part))
OcbHash(keys, extra) ==
  LET count == Len(extra) \div 16
      star == CipherBlock(keys, Repeat(0, 16))
      offsets == OcbOffsets(keys, Repeat(0, 16), count)
      sum == WebFold(LAMBDA total, i : WebWhole(DigestXor(total, CipherBlock(keys, DigestXor(SubSeq(extra, 16 * i - 15, 16 * i), offsets[i + 1])))), Repeat(0, 16), [i \in 1..count |-> i])
      rest == SubSeq(extra, 16 * count + 1, Len(extra))
  IN IF rest = <<>> THEN sum ELSE WebWhole(DigestXor(sum, CipherBlock(keys, DigestXor(OcbFilled(rest), DigestXor(offsets[count + 1], star)))))
OcbStart(keys, iv, tagBits) ==
  LET nonce == Repeat(0, 15 - Len(iv)) \o <<1>> \o iv
      whole == [nonce EXCEPT ![1] = @ + 2 * (tagBits % 128)]
      bottom == whole[16] % 64
      top == CipherBlock(keys, [whole EXCEPT ![16] = @ - bottom])
      stretch == top \o [i \in 1..8 |-> BitwiseInt("xor", top[i], top[i + 1])]
      by == bottom % 8
  IN WebWhole([i \in 1..16 |-> LET at == i + bottom \div 8 IN ((stretch[at] * 2 ^ by) % 256) + (stretch[at + 1] \div 2 ^ (8 - by))])
\* The text of the other kind and the tag, as [octets, tag].
OcbRun(key, iv, extra, octets, tagBits, isBack) ==
  LET keys == CipherKeys(key)
      count == Len(octets) \div 16
      star == CipherBlock(keys, Repeat(0, 16))
      offsets == OcbOffsets(keys, OcbStart(keys, iv, tagBits), count)
      Block(i) == LET mixed == DigestXor(SubSeq(octets, 16 * i - 15, 16 * i), offsets[i + 1])
                  IN WebWhole(DigestXor(offsets[i + 1], IF isBack THEN CipherUnblock(keys, mixed) ELSE CipherBlock(keys, mixed)))
      rest == SubSeq(octets, 16 * count + 1, Len(octets))
      last == WebWhole(DigestXor(offsets[count + 1], star))
      final == IF rest = <<>> THEN offsets[count + 1] ELSE last
      made == KemJoined([i \in 1..count |-> Block(i)]) \o DigestXor(rest, CipherBlock(keys, last))
      plain == IF isBack THEN made ELSE octets
      sum == WebFold(LAMBDA total, i : WebWhole(DigestXor(total, SubSeq(plain, 16 * i - 15, 16 * i))), Repeat(0, 16), [i \in 1..count |-> i])
      checked == IF rest = <<>> THEN sum ELSE DigestXor(sum, OcbFilled(SubSeq(plain, 16 * count + 1, Len(plain))))
      tag == DigestXor(CipherBlock(keys, DigestXor(DigestXor(checked, final), OcbDouble(star))), OcbHash(keys, extra))
  IN [octets |-> made, tag |-> SubSeq(tag, 1, tagBits \div 8)]

\* BLAKE2b, whose words are four halves, the highest first.
BlakeOrders == <<<<1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16>>, <<15, 11, 5, 9, 10, 16, 14, 7, 2, 13, 1, 3, 12, 8, 6, 4>>, <<12, 9, 13, 1, 6, 3, 16, 14, 11, 15, 4, 7, 8, 2, 10, 5>>,
                 <<8, 10, 4, 2, 14, 13, 12, 15, 3, 7, 6, 11, 5, 1, 16, 9>>, <<10, 1, 6, 8, 3, 5, 11, 16, 15, 2, 12, 13, 7, 9, 4, 14>>, <<3, 13, 7, 11, 1, 12, 9, 4, 5, 14, 8, 6, 16, 15, 2, 10>>,
                 <<13, 6, 2, 16, 15, 14, 5, 11, 1, 8, 7, 4, 10, 3, 9, 12>>, <<14, 12, 8, 15, 13, 2, 4, 10, 6, 1, 16, 5, 9, 7, 3, 11>>, <<7, 16, 15, 10, 12, 4, 1, 9, 13, 3, 14, 8, 2, 5, 11, 6>>,
                 <<11, 3, 9, 5, 8, 7, 2, 6, 16, 12, 10, 15, 4, 13, 14, 1>>>>
\* One mixing step, with a sum that Argon2 replaces.
BlakeTurn(state, places, Sum(_, _, _), first, second) ==
  LET Turned(word, other, count) == WebWhole(DigestShift(DigestXor(word, other), count, TRUE))
      a == Sum(state[places[1]], state[places[2]], first)
      d == Turned(state[places[4]], a, 32)
      c == Sum(state[places[3]], d, Repeat(0, 4))
      b == Turned(state[places[2]], c, 24)
      nextA == Sum(a, b, second)
      nextD == Turned(d, nextA, 16)
      nextC == Sum(c, nextD, Repeat(0, 4))
      nextB == Turned(b, nextC, 63)
  IN WebWhole([state EXCEPT ![places[1]] = nextA, ![places[2]] = nextB, ![places[3]] = nextC, ![places[4]] = nextD])
BlakeMix(sums, words, count, isLast) ==
  LET mixed == DigestWords(DigestStart, 4, 1, 4)
      Low(word) == DigestXor(word, <<0, 0, count \div 65536, count % 65536>>)
      start == sums \o [i \in 1..8 |-> CASE i = 5 -> WebWhole(Low(mixed[i])) [] i = 7 /\ isLast -> WebWhole(DigestNot(mixed[i])) [] OTHER -> mixed[i]]
      Step(state, i) ==
        LET order == BlakeOrders[(((i - 1) \div 8) % 10) + 1]
            at == (i - 1) % 8
        IN BlakeTurn(state, ChaPlaces[at + 1], LAMBDA x, y, z : DigestSum(<<x, y, z>>), words[order[2 * at + 1]], words[order[2 * at + 2]])
      done == WebFold(Step, start, [i \in 1..96 |-> i])
  IN WebWhole([i \in 1..8 |-> WebWhole(DigestXor(DigestXor(sums[i], done[i]), done[i + 8]))])
BlakeOf(octets, size) == BlakeFrom(octets, size, <<size, 0, 1, 1>> \o Repeat(0, 60))
\* The 64 octets asked are the parameters (RFC 7693, §2.5): the sizes of the digest and of a key, a salt and more.
BlakeFrom(octets, size, asked) ==
  LET mixed == DigestWords(DigestStart, 4, 1, 4)
      count == IF octets = <<>> THEN 1 ELSE (Len(octets) + 127) \div 128
      filled == octets \o Repeat(0, 128 * count - Len(octets))
      start == [i \in 1..8 |-> WebWhole(DigestXor(mixed[i], SpongeLane(asked, 8 * i - 7)))]
      Step(sums, i) == BlakeMix(sums, [j \in 1..16 |-> SpongeLane(filled, 128 * (i - 1) + 8 * j - 7)], IF i = count THEN Len(octets) ELSE 128 * i, i = count)
  IN SubSeq(SpongeLanes(WebFold(Step, start, [i \in 1..count |-> i]), 64), 1, size)

\* Argon2. A block is 128 words.
ArgonLow(number) == BigToLow(number, 4)
ArgonSum(one, other, none) ==
  LET Low(word) == BigFrom(<<word[3] \div 256, word[3] % 256, word[4] \div 256, word[4] % 256>>)
      product == BigToLow(BNLowBits(BNMulSmall(BNMul(Low(one), Low(other)), 2), 64), 8)
  IN DigestSum(<<one, other, SpongeLane(product, 1)>>)
ArgonMix(one, other) ==
  LET joined == WebWhole([i \in 1..128 |-> WebWhole(DigestXor(one[i], other[i]))])
      Round(state, places) == WebFold(LAMBDA words, turn : BlakeTurn(words, [i \in 1..4 |-> places[turn[i]]], ArgonSum, <<>>, <<>>), state, ChaPlaces)
      rows == WebFold(LAMBDA state, i : Round(state, [j \in 1..16 |-> 16 * (i - 1) + j]), joined, [i \in 1..8 |-> i])
      done == WebFold(LAMBDA state, i : Round(state, [j \in 1..16 |-> 16 * ((j - 1) \div 2) + 2 * (i - 1) + ((j - 1) % 2) + 1]), rows, [i \in 1..8 |-> i])
  IN WebWhole([i \in 1..128 |-> WebWhole(DigestXor(joined[i], done[i]))])
ArgonHash(octets, size) ==
  LET count == (size + 31) \div 32 - 2
      parts == WebFold(LAMBDA list, i : Append(list, BlakeOf(list[i], 64)), <<BlakeOf(ArgonLow(BNFromInt(size)) \o octets, 64)>>, [i \in 1..(count - 1) |-> i])
  IN IF size <= 64 THEN BlakeOf(ArgonLow(BNFromInt(size)) \o octets, size)
     ELSE ConcatMap([i \in 1..count |-> SubSeq(parts[i], 1, 32)], LAMBDA part : part) \o BlakeOf(parts[count], size - 32 * count)
\* The words that choose the blocks a segment refers to, where the data doesn't.
ArgonChoices(pass, lane, slice, size, passes, type, span) ==
  LET Word(number) == <<0, 0, number \div 65536, number % 65536>>
      none == Repeat(Repeat(0, 4), 128)
      Block(i) == ArgonMix(none, ArgonMix(none, <<Word(pass), Word(lane), Word(slice), Word(size), Word(passes), Word(type), Word(i)>> \o Repeat(Repeat(0, 4), 121)))
  IN ConcatMap([i \in 1..((span + 127) \div 128) |-> i], Block)
ArgonFill(starts, lanes, columns, passes, type) ==
  LET span == columns \div 4
      Segment(memory, i) ==
        LET lane == (i - 1) % lanes
            slice == ((i - 1) \div lanes) % 4
            pass == (i - 1) \div (4 * lanes)
            isBlind == type = 1 \/ (type = 2 /\ pass = 0 /\ slice < 2)
            choices == IF isBlind THEN ArgonChoices(pass, lane, slice, lanes * columns, passes, type, span) ELSE <<>>
            Step(state, index) ==
              LET column == slice * span + index
                  before == state[lane * columns + ((column + columns - 1) % columns) + 1]
                  word == IF isBlind THEN choices[index + 1] ELSE before[1]
                  Whole(high, low) == BigFrom(<<high \div 256, high % 256, low \div 256, low % 256>>)
                  chosen == IF pass = 0 /\ slice = 0 THEN lane ELSE BNToInt(BigRest(Whole(word[1], word[2]), BNFromInt(lanes)))
                  known == (IF pass = 0 THEN slice * span ELSE columns - span) + (IF chosen = lane THEN index - 1 ELSE IF index = 0 THEN -1 ELSE 0)
                  random == Whole(word[3], word[4])
                  back == BNToInt(BNShiftRight(BNMul(BNFromInt(known), BNShiftRight(BNMul(random, random), 32)), 32))
                  place == ((IF pass = 0 \/ slice = 3 THEN 0 ELSE (slice + 1) * span) + known - 1 - back) % columns
                  made == ArgonMix(before, state[chosen * columns + place + 1])
                  at == lane * columns + column + 1
              IN [state EXCEPT ![at] = IF pass = 0 THEN made ELSE WebWhole([j \in 1..128 |-> WebWhole(DigestXor(made[j], state[at][j]))])]
        IN WebFold(Step, memory, IF pass = 0 /\ slice = 0 THEN [index \in 1..(span - 2) |-> index + 1] ELSE [index \in 1..span |-> index - 1])
      memory == WebFold(Segment, starts, [i \in 1..(4 * lanes * passes) |-> i])
  IN WebFold(LAMBDA sum, lane : WebWhole([j \in 1..128 |-> WebWhole(DigestXor(sum[j], memory[lane * columns][j]))]), memory[columns], [i \in 1..(lanes - 1) |-> i + 1])
ArgonOf(type, password, nonce, lanes, memory, passes, secret, extra, size) ==
  LET Low(number) == ArgonLow(BNFromInt(number))
      Text(octets) == Low(Len(octets)) \o octets
      seed == BlakeOf(Low(lanes) \o Low(size) \o Low(memory) \o Low(passes) \o Low(19) \o Low(type) \o Text(password) \o Text(nonce) \o Text(secret) \o Text(extra), 64)
      columns == 4 * (memory \div (4 * lanes))
      Start(lane, column) == LET octets == ArgonHash(seed \o Low(column) \o Low(lane), 1024) IN WebWhole([i \in 1..128 |-> SpongeLane(octets, 8 * i - 7)])
      starts == WebWhole([i \in 1..(lanes * columns) |-> LET column == (i - 1) % columns IN IF column < 2 THEN Start((i - 1) \div columns, column) ELSE Repeat(Repeat(0, 4), 128)])
  IN ArgonHash(SpongeLanes(ArgonFill(starts, lanes, columns, passes, type), 1024), size)
