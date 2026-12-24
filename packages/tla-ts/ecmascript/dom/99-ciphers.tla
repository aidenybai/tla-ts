\* The secret-key algorithms of the Web Cryptography API: AES (FIPS 197) and its modes of operation
\* (SP 800-38A and 800-38D, RFC 3394), HMAC (RFC 2104), HKDF (RFC 5869) and PBKDF2 (RFC 8018).
CipherDouble(x) == IF x < 128 THEN 2 * x ELSE BitwiseInt("xor", 2 * x - 256, 27)
\* The powers of 3, which reach every octet but 0.
CipherPowersFrom(powers) ==
  LET last == powers[Len(powers)] IN
  IF Len(powers) = 255 THEN powers ELSE CipherPowersFrom(Append(powers, BitwiseInt("xor", last, CipherDouble(last))))
CipherPowers == CipherPowersFrom(<<1>>)
CipherTurn(x, count) == ((x * 2 ^ count) % 256) + (x \div 2 ^ (8 - count))
CipherAffine(x) == WebFold(LAMBDA sum, count : BitwiseInt("xor", sum, CipherTurn(x, count)), 99, <<0, 1, 2, 3, 4>>)
CipherBox ==
  LET powers == CipherPowers
      places == SortNumbers({powers[i] * 256 + CipherAffine(powers[IF i = 1 THEN 1 ELSE 257 - i]) : i \in 1..255})
  IN <<99>> \o [i \in 1..255 |-> places[i] % 256]
CipherUnbox ==
  LET places == SortNumbers({CipherBox[i] * 256 + i - 1 : i \in 1..256}) IN [i \in 1..256 |-> places[i] % 256]
CipherDoubles == [i \in 1..256 |-> CipherDouble(i - 1)]
CipherGrow(words, size, total, power) ==
  LET i == Len(words)
      last == words[i]
      Boxed(word) == [j \in 1..4 |-> CipherBox[word[j] + 1]]
      turned == Boxed(<<last[2], last[3], last[4], last[1]>>)
      mixed == CASE i % size = 0 -> <<BitwiseInt("xor", turned[1], power), turned[2], turned[3], turned[4]>>
                 [] size = 8 /\ i % 8 = 4 -> Boxed(last)
                 [] OTHER -> last
  IN IF i >= total THEN words
     ELSE CipherGrow(Append(words, DigestXor(words[i - size + 1], mixed)), size, total, IF i % size = 0 THEN CipherDouble(power) ELSE power)
\* The round keys of a key of 16, 24 or 32 octets.
CipherKeys(key) ==
  LET size == Len(key) \div 4
      words == CipherGrow([i \in 1..size |-> SubSeq(key, 4 * i - 3, 4 * i)], size, 4 * (size + 7), 1)
  IN WebWhole([i \in 1..(size + 7) |-> words[4 * i - 3] \o words[4 * i - 2] \o words[4 * i - 1] \o words[4 * i]])
CipherPlaces == [i \in 1..16 |-> ((i - 1 + 4 * ((i - 1) % 4)) % 16) + 1]
CipherUnplaces == [i \in 1..16 |-> ((i - 1 + 12 * ((i - 1) % 4)) % 16) + 1]
CipherMixColumns(state) ==
  LET sums == WebWhole([c \in 1..4 |-> BitwiseInt("xor", BitwiseInt("xor", state[4 * c - 3], state[4 * c - 2]), BitwiseInt("xor", state[4 * c - 1], state[4 * c]))])
      Next(i) == IF i % 4 = 0 THEN i - 3 ELSE i + 1
  IN [i \in 1..16 |-> BitwiseInt("xor", BitwiseInt("xor", state[i], sums[(i + 3) \div 4]), CipherDoubles[BitwiseInt("xor", state[i], state[Next(i)]) + 1])]
CipherUnmixColumns(state) ==
  LET Far(x) == CipherDoubles[CipherDoubles[x + 1] + 1]
      halves == WebWhole([i \in 1..8 |-> LET at == 4 * ((i - 1) \div 2) + ((i - 1) % 2) + 1 IN Far(BitwiseInt("xor", state[at], state[at + 2]))])
  IN CipherMixColumns(WebWhole([i \in 1..16 |-> BitwiseInt("xor", state[i], halves[2 * ((i - 1) \div 4) + ((i - 1) % 2) + 1])]))
CipherRound(state, keys, i) ==
  LET boxed == WebWhole([j \in 1..16 |-> CipherBox[state[CipherPlaces[j]] + 1]]) IN
  IF i = Len(keys) THEN WebWhole(DigestXor(boxed, keys[i])) ELSE CipherRound(WebWhole(DigestXor(CipherMixColumns(boxed), keys[i])), keys, i + 1)
CipherUnround(state, keys, i) ==
  LET opened == WebWhole(DigestXor([j \in 1..16 |-> CipherUnbox[state[CipherUnplaces[j]] + 1]], keys[i])) IN
  IF i = 1 THEN opened ELSE CipherUnround(WebWhole(CipherUnmixColumns(opened)), keys, i - 1)
CipherBlock(keys, block) == CipherRound(DigestXor(block, keys[1]), keys, 2)
CipherUnblock(keys, block) == CipherUnround(DigestXor(block, keys[Len(keys)]), keys, Len(keys) - 1)

CipherParts(bytes) == [i \in 1..((Len(bytes) + 15) \div 16) |-> FetchAt(bytes, 16 * i - 15, 16)]
CipherJoined(parts) == ConcatMap(parts, LAMBDA part : part)
CipherChain(keys, iv, bytes) ==
  LET Step(acc, part) == LET block == CipherBlock(keys, DigestXor(part, acc.last)) IN [last |-> block, out |-> ChunkAppend(acc.out, block)]
  IN CipherJoined(ChunkValues(WebFold(Step, [last |-> iv, out |-> NoChunks], CipherParts(bytes)).out))
CipherUnchain(keys, iv, bytes) ==
  LET parts == CipherParts(bytes) IN CipherJoined([i \in DOMAIN parts |-> DigestXor(CipherUnblock(keys, parts[i]), IF i = 1 THEN iv ELSE parts[i - 1])])
\* Adds count to the number in a block's last bits.
CipherCount(block, i, bits, count) ==
  LET span == IF bits >= 8 THEN 256 ELSE 2 ^ bits
      sum == (block[i] % span) + (count % 256)
      next == [block EXCEPT ![i] = @ - (@ % span) + (sum % span)]
  IN IF bits <= 0 \/ i = 0 \/ count = 0 THEN block ELSE CipherCount(next, i - 1, bits - 8, (count \div 256) + (sum \div 256))
CipherCounter(keys, first, bits, bytes) ==
  LET parts == CipherParts(bytes)
      Covered(i) == LET mask == CipherBlock(keys, CipherCount(first, 16, bits, i - 1)) IN [j \in DOMAIN parts[i] |-> BitwiseInt("xor", parts[i][j], mask[j])]
  IN CipherJoined([i \in DOMAIN parts |-> Covered(i)])

\* The authentication of Galois/Counter Mode: products in GF(2^128) as eight halves, four bits at a time.
GaloisRests == [i \in 1..16 |-> WebFold(LAMBDA sum, j : IF ((i - 1) \div 2 ^ j) % 2 = 1 THEN BitwiseInt("xor", sum, 57600 \div 2 ^ (3 - j)) ELSE sum, 0, <<0, 1, 2, 3>>)]
GaloisShift(x, count) == WebWhole([i \in 1..8 |-> (x[i] \div 2 ^ count) + (IF i = 1 THEN 0 ELSE (x[i - 1] % 2 ^ count) * 2 ^ (16 - count))])
GaloisHalf(x) == LET moved == GaloisShift(x, 1) IN IF x[8] % 2 = 0 THEN moved ELSE [moved EXCEPT ![1] = BitwiseInt("xor", @, 57600)]
GaloisTable(key) ==
  LET first == GaloisHalf(key)
      second == GaloisHalf(first)
      third == GaloisHalf(second)
      Part(i, bit, one) == IF (i \div bit) % 2 = 1 THEN one ELSE [j \in 1..8 |-> 0]
  IN WebWhole([i \in 1..16 |-> WebWhole(DigestXor(DigestXor(Part(i - 1, 8, key), Part(i - 1, 4, first)), DigestXor(Part(i - 1, 2, second), Part(i - 1, 1, third))))])
GaloisTimes(x, table) ==
  LET Step(acc, i) ==
        LET digit == (x[(i + 3) \div 4] \div 16 ^ ((4 - (i % 4)) % 4)) % 16
            moved == GaloisShift(acc, 4)
        IN WebWhole(DigestXor([moved EXCEPT ![1] = BitwiseInt("xor", @, GaloisRests[(acc[8] % 16) + 1])], table[digit + 1]))
  IN WebFold(Step, [i \in 1..8 |-> 0], [i \in 1..32 |-> 33 - i])
GaloisHalves(block) == WebWhole([i \in 1..8 |-> LET At(j) == IF j > Len(block) THEN 0 ELSE block[j] IN At(2 * i - 1) * 256 + At(2 * i)])
GaloisSize(bytes) == LET bits == Len(bytes) * 8 IN <<0, 0, bits \div 65536, bits % 65536>>
GaloisHash(table, extra, bytes) ==
  LET blocks == [i \in 1..((Len(extra) + 15) \div 16) |-> GaloisHalves(FetchAt(extra, 16 * i - 15, 16))]
                \o [i \in 1..((Len(bytes) + 15) \div 16) |-> GaloisHalves(FetchAt(bytes, 16 * i - 15, 16))] \o <<GaloisSize(extra) \o GaloisSize(bytes)>>
  IN WebFold(LAMBDA sum, block : GaloisTimes(DigestXor(sum, block), table), [i \in 1..8 |-> 0], blocks)
GaloisOctets(x) == [i \in 1..16 |-> IF i % 2 = 1 THEN x[(i + 1) \div 2] \div 256 ELSE x[i \div 2] % 256]
\* What a mode's key and vector give: its first counter block, and the tag of a ciphertext.
GaloisStart(key, iv) ==
  LET keys == CipherKeys(key)
      table == GaloisTable(GaloisHalves(CipherBlock(keys, Repeat(0, 16))))
  IN [keys |-> keys, table |-> table, first |-> IF Len(iv) = 12 THEN iv \o <<0, 0, 0, 1>> ELSE GaloisOctets(GaloisHash(table, <<>>, iv))]
GaloisCover(start, bytes) == CipherCounter(start.keys, CipherCount(start.first, 16, 32, 1), 32, bytes)
GaloisTag(start, extra, bytes, size) == SubSeq(DigestXor(CipherBlock(start.keys, start.first), GaloisOctets(GaloisHash(start.table, extra, bytes))), 1, size)

\* Key wrapping. Each step takes [head, parts], where the parts have 8 octets.
WrapStart == Repeat(166, 8)
WrapSteps(bytes, isBack) == LET size == Len(bytes) \div 8 IN [i \in 1..(6 * size) |-> IF isBack THEN 6 * size + 1 - i ELSE i]
WrapCount(head, step) == [i \in 1..8 |-> CASE i = 8 -> BitwiseInt("xor", head[8], step % 256) [] i = 7 -> BitwiseInt("xor", head[7], (step \div 256) % 256) [] OTHER -> head[i]]
\* The steps for some keys, whose blocks an inverse form turns the other way.
WrapRun(keys, head, bytes, isBack, isInverse) ==
  LET size == Len(bytes) \div 8
      Turned(block) == IF isBack = isInverse THEN CipherBlock(keys, block) ELSE CipherUnblock(keys, block)
      Step(acc, step) ==
        LET i == ((step - 1) % size) + 1
            block == Turned((IF isBack THEN WrapCount(acc.head, step) ELSE acc.head) \o acc.parts[i])
            first == SubSeq(block, 1, 8)
        IN [head |-> IF isBack THEN first ELSE WrapCount(first, step), parts |-> [acc.parts EXCEPT ![i] = SubSeq(block, 9, 16)]]
      done == WebFold(Step, [head |-> head, parts |-> [i \in 1..size |-> SubSeq(bytes, 8 * i - 7, 8 * i)]], WrapSteps(bytes, isBack))
  IN [head |-> done.head, body |-> CipherJoined(done.parts)]
WrapKey(key, bytes) == LET done == WrapRun(CipherKeys(key), WrapStart, bytes, FALSE, FALSE) IN done.head \o done.body
\* Empty where the wrapped key isn't whole.
UnwrapKey(key, wrapped) ==
  LET done == WrapRun(CipherKeys(key), SubSeq(wrapped, 1, 8), SubSeq(wrapped, 9, Len(wrapped)), TRUE, FALSE)
  IN IF Len(wrapped) < 24 \/ Len(wrapped) % 8 # 0 THEN Empty ELSE IF done.head # WrapStart THEN Empty ELSE done.body

\* Digests by name, with the octets of a block and of a result.
DigestSizes == [x \in {"SHA-1", "SHA-256", "SHA-384", "SHA-512"} |-> CASE x = "SHA-1" -> <<64, 20>> [] x = "SHA-256" -> <<64, 32>> [] x = "SHA-384" -> <<128, 48>> [] OTHER -> <<128, 64>>] @@ DigestHostSizes
MacPad(name, key) == LET size == DigestSizes[name][1]
                         short == IF Len(key) > size THEN DigestOf(name, key) ELSE key
                     IN short \o Repeat(0, size - Len(short))
MacWith(name, padded, bytes) ==
  LET Masked(mask) == [i \in DOMAIN padded |-> BitwiseInt("xor", padded[i], mask)] IN DigestOf(name, Masked(92) \o DigestOf(name, Masked(54) \o bytes))
MacOf(name, key, bytes) == MacWith(name, MacPad(name, key), bytes)
ExpandFrom(name, padded, info, last, i, size, acc) ==
  LET next == MacWith(name, padded, last \o info \o <<i>>) IN
  IF Len(acc) >= size THEN SubSeq(acc, 1, size) ELSE ExpandFrom(name, padded, info, next, i + 1, size, acc \o next)
ExpandKey(name, secret, salt, info, size) ==
  LET key == MacOf(name, IF salt = <<>> THEN Repeat(0, DigestSizes[name][2]) ELSE salt, secret) IN ExpandFrom(name, MacPad(name, key), info, <<>>, 1, size, <<>>)
\* The rounds of PBKDF2 after the first, whose result is last, added to sum.
StretchFrom(name, padded, last, sum, count) ==
  LET next == MacWith(name, padded, last) IN IF count = 0 THEN sum ELSE StretchFrom(name, padded, next, DigestXor(sum, next), count - 1)
StretchKey(name, password, salt, rounds, size) ==
  LET padded == MacPad(name, password)
      Part(i) == LET first == MacWith(name, padded, salt \o <<0, (i \div 65536) % 256, (i \div 256) % 256, i % 256>>) IN StretchFrom(name, padded, first, first, rounds - 1)
      octets == DigestSizes[name][2]
  IN SubSeq(CipherJoined([i \in 1..((size + octets - 1) \div octets) |-> Part(i)]), 1, size)
