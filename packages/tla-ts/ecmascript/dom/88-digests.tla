\* Digests: SHA-1, SHA-2 (FIPS 180-4) and the integrity metadata of Subresource Integrity (§3). A word is a list of 16-bit
\* parts, the highest first, 2 of them in SHA-1, SHA-224 and SHA-256 and 4 in SHA-384 and SHA-512.
DigestHex(units) == [i \in 1..(Len(units) \div 4) |-> LET start == 4 * i - 3 IN ParseHexOctet(units, start) * 256 + ParseHexOctet(units, start + 2)]
\* The fractional parts of the cube roots of the first 80 primes. SHA-256's are the high halves of the first 64.
DigestRoots == DigestHex(N("428a2f98d728ae227137449123ef65cdb5c0fbcfec4d3b2fe9b5dba58189dbbc3956c25bf348b53859f111f1b605d019923f82a4af194f9bab1c5ed5da6d8118") \o
  N("d807aa98a303024212835b0145706fbe243185be4ee4b28c550c7dc3d5ffb4e272be5d74f27b896f80deb1fe3b1696b19bdc06a725c71235c19bf174cf692694") \o
  N("e49b69c19ef14ad2efbe4786384f25e30fc19dc68b8cd5b5240ca1cc77ac9c652de92c6f592b02754a7484aa6ea6e4835cb0a9dcbd41fbd476f988da831153b5") \o
  N("983e5152ee66dfaba831c66d2db43210b00327c898fb213fbf597fc7beef0ee4c6e00bf33da88fc2d5a79147930aa72506ca6351e003826f142929670a0e6e70") \o
  N("27b70a8546d22ffc2e1b21385c26c9264d2c6dfc5ac42aed53380d139d95b3df650a73548baf63de766a0abb3c77b2a881c2c92e47edaee692722c851482353b") \o
  N("a2bfe8a14cf10364a81a664bbc423001c24b8b70d0f89791c76c51a30654be30d192e819d6ef5218d69906245565a910f40e35855771202a106aa07032bbd1b8") \o
  N("19a4c116b8d2d0c81e376c085141ab532748774cdf8eeb9934b0bcb5e19b48a8391c0cb3c5c95a634ed8aa4ae3418acb5b9cca4f7763e373682e6ff3d6b2b8a3") \o
  N("748f82ee5defb2fc78a5636f43172f6084c87814a1f0ab728cc702081a6439ec90befffa23631e28a4506cebde82bde9bef9a3f7b2c67915c67178f2e372532b") \o
  N("ca273eceea26619cd186b8c721c0c207eada7dd6cde0eb1ef57d4f7fee6ed17806f067aa72176fba0a637dc5a2c898a6113f9804bef90dae1b710b35131c471b") \o
  N("28db77f523047d8432caab7b40c724933c9ebe0a15c9bebc431d67c49c100d4c4cc5d4becb3e42b6597f299cfc657e2a5fcb6fab3ad6faec6c44198c4a475817"))
\* The fractional parts of the square roots of the first 8 primes, and of the next 8.
DigestStart == DigestHex(N("6a09e667f3bcc908bb67ae8584caa73b3c6ef372fe94f82ba54ff53a5f1d36f1510e527fade682d19b05688c2b3e6c1f1f83d9abfb41bd6b5be0cd19137e2179"))
DigestStartNext == DigestHex(N("cbbb9d5dc1059ed8629a292a367cd5079159015a3070dd17152fecd8f70e593967332667ffc00b318eb44a8768581511db0c2e0d64f98fa747b5481dbefa4fa4"))
DigestWords(parts, size, start, step) == [i \in 1..(Len(parts) \div step) |-> SubSeq(parts, (i - 1) * step + start, (i - 1) * step + start + size - 1)]
DigestRoots64 == DigestWords(DigestRoots, 4, 1, 4)
DigestRoots32 == DigestWords(DigestRoots, 2, 1, 4)
DigestShift(word, count, isRotating) ==
  LET size == Len(word)
      whole == count \div 16
      low == 2 ^ (count % 16)
      At(i) == IF i > 0 THEN word[i] ELSE IF isRotating THEN word[i + size] ELSE 0
  IN [i \in 1..size |-> At(i - whole) \div low + (At(i - whole - 1) % low) * (65536 \div low)]
DigestXor(one, other) == [i \in DOMAIN one |-> BitwiseInt("xor", one[i], other[i])]
DigestAnd(one, other) == [i \in DOMAIN one |-> BitwiseInt("and", one[i], other[i])]
DigestNot(word) == [i \in DOMAIN word |-> 65535 - word[i]]
DigestMix(word, counts, isShifted) == DigestXor(DigestXor(DigestShift(word, counts[1], TRUE), DigestShift(word, counts[2], TRUE)), DigestShift(word, counts[3], ~isShifted))
DigestCarry(sums, i, carry, acc) == IF i = 0 THEN acc ELSE LET sum == sums[i] + carry IN DigestCarry(sums, i - 1, sum \div 65536, <<sum % 65536>> \o acc)
DigestSum(words) == DigestCarry([i \in DOMAIN words[1] |-> WebFold(LAMBDA total, word : total + word[i], 0, words)], Len(words[1]), 0, <<>>)
DigestPad(bytes, block) ==
  LET size == Len(bytes)
      field == block \div 8
      zeros == (2 * block - 1 - field - (size % block)) % block
      count == [i \in 1..field |-> CASE i = field -> (size % 32) * 8 [] i = field - 1 -> (size \div 32) % 256 [] i = field - 2 -> (size \div 8192) % 256 [] i = field - 3 -> (size \div 2097152) % 256 [] OTHER -> 0]
  IN bytes \o <<128>> \o Repeat(0, zeros) \o count
DigestBlock(bytes, at, size) == [i \in 1..16 |-> [j \in 1..size |-> LET k == at + (i - 1) * 2 * size + 2 * (j - 1) IN bytes[k] * 256 + bytes[k + 1]]]
DigestChoose(x, y, z) == DigestXor(DigestAnd(x, y), DigestAnd(DigestNot(x), z))
DigestMajority(x, y, z) == DigestXor(DigestXor(DigestAnd(x, y), DigestAnd(x, z)), DigestAnd(y, z))
DigestSchedule(words, last, counts) ==
  LET i == Len(words) + 1 IN
  IF i > last THEN words
  ELSE DigestSchedule(Append(words, DigestSum(<<DigestMix(words[i - 2], counts[4], TRUE), words[i - 7], DigestMix(words[i - 15], counts[3], TRUE), words[i - 16]>>)), last, counts)
DigestRound(v, root, word, counts) ==
  LET first == DigestSum(<<v[8], DigestMix(v[5], counts[2], FALSE), DigestChoose(v[5], v[6], v[7]), root, word>>)
      second == DigestSum(<<DigestMix(v[1], counts[1], FALSE), DigestMajority(v[1], v[2], v[3]), first>>)
  IN <<second, v[1], v[2], v[3], DigestSum(<<v[4], first>>), v[5], v[6], v[7]>>
DigestBlocks(bytes, start, roots, counts) ==
  LET size == Len(start[1])
      block == 32 * size
      padded == DigestPad(bytes, block)
      Step(state, at) ==
        LET words == DigestSchedule(DigestBlock(padded, (at - 1) * block + 1, size), IF size = 2 THEN 64 ELSE 80, counts)
            run == WebFold(LAMBDA v, i : DigestRound(v, roots[i], words[i], counts), state, [i \in DOMAIN words |-> i])
        IN [i \in 1..8 |-> DigestSum(<<state[i], run[i]>>)]
  IN WebFold(Step, start, [i \in 1..(Len(padded) \div block) |-> i])
DigestOctets(words, count) == SubSeq(ConcatMap(words, LAMBDA word : ConcatMap(word, LAMBDA part : <<part \div 256, part % 256>>)), 1, count)
DigestCounts32 == <<<<2, 13, 22>>, <<6, 11, 25>>, <<7, 18, 3>>, <<17, 19, 10>>>>
DigestCounts64 == <<<<28, 34, 39>>, <<14, 18, 41>>, <<1, 8, 7>>, <<19, 61, 6>>>>
\* SHA-1, whose schedule and rounds are its own.
DigestOldSchedule(words) ==
  LET i == Len(words) + 1 IN
  IF i > 80 THEN words ELSE DigestOldSchedule(Append(words, DigestShift(DigestXor(DigestXor(words[i - 3], words[i - 8]), DigestXor(words[i - 14], words[i - 16])), 31, TRUE)))
DigestOldRound(v, i, word) ==
  LET mixed == CASE i <= 20 -> DigestChoose(v[2], v[3], v[4]) [] i \in 41..60 -> DigestMajority(v[2], v[3], v[4]) [] OTHER -> DigestXor(DigestXor(v[2], v[3]), v[4])
      root == CASE i <= 20 -> <<23170, 31129>> [] i <= 40 -> <<28377, 60321>> [] i <= 60 -> <<36635, 48348>> [] OTHER -> <<51810, 49622>>
  IN <<DigestSum(<<DigestShift(v[1], 27, TRUE), mixed, v[5], root, word>>), v[1], DigestShift(v[2], 2, TRUE), v[3], v[4]>>
DigestOld(bytes) ==
  LET padded == DigestPad(bytes, 64)
      Step(state, at) ==
        LET words == DigestOldSchedule(DigestBlock(padded, (at - 1) * 64 + 1, 2))
            run == WebFold(LAMBDA v, i : DigestOldRound(v, i, words[i]), state, [i \in 1..80 |-> i])
        IN [i \in 1..5 |-> DigestSum(<<state[i], run[i]>>)]
  IN WebFold(Step, <<<<26437, 8961>>, <<61389, 43913>>, <<39098, 56574>>, <<4146, 21622>>, <<50130, 57840>>>>, [i \in 1..(Len(padded) \div 64) |-> i])
\* The digest of some bytes, by the algorithm's name. A host adds others with their sizes and DER prefixes.
DigestHostOf(name, bytes) == Assert(FALSE, "tla-ts has no such digest")
DigestHostSizes == <<>>
DigestHostPrefix(name) == <<>>
DigestOf(name, bytes) ==
  CASE name = "SHA-1" -> DigestOctets(DigestOld(bytes), 20)
    [] name = "SHA-224" -> DigestOctets(DigestBlocks(bytes, DigestWords(DigestStartNext, 2, 3, 4), DigestRoots32, DigestCounts32), 28)
    [] name = "SHA-256" -> DigestOctets(DigestBlocks(bytes, DigestWords(DigestStart, 2, 1, 4), DigestRoots32, DigestCounts32), 32)
    [] name = "SHA-384" -> DigestOctets(DigestBlocks(bytes, DigestWords(DigestStartNext, 4, 1, 4), DigestRoots64, DigestCounts64), 48)
    [] name = "SHA-512" -> DigestOctets(DigestBlocks(bytes, DigestWords(DigestStart, 4, 1, 4), DigestRoots64, DigestCounts64), 64)
    [] OTHER -> DigestHostOf(name, bytes)

\* Integrity metadata, as the items of its strongest algorithm, each [rank, value].
IntegrityNames == <<"SHA-256", "SHA-384", "SHA-512">>
IntegrityItems(units) ==
  LET words == WebSplit(units, 1, 1, <<>>)
      Rank(word) == CASE FetchStarts(word, N("sha256-")) -> 1 [] FetchStarts(word, N("sha384-")) -> 2 [] FetchStarts(word, N("sha512-")) -> 3 [] OTHER -> 0
      Value(word) == LET part == WebSplitOn(SubSeq(word, 8, Len(word)), 63)[1] IN [i \in DOMAIN part |-> CASE part[i] = 45 -> 43 [] part[i] = 95 -> 47 [] OTHER -> part[i]]
      items == SelectSeq([i \in DOMAIN words |-> [rank |-> Rank(words[i]), value |-> IF Rank(words[i]) = 0 THEN <<>> ELSE Value(words[i])]], LAMBDA item : item.rank # 0)
  IN SelectSeq(items, LAMBDA item : \A i \in DOMAIN items : items[i].rank <= item.rank)
IntegrityBare(value) == SelectSeq(value, LAMBDA c : c # 61)
IntegrityIsMet(units, bytes) ==
  LET items == IntegrityItems(units) IN
  IF items = <<>> THEN TRUE ELSE LET actual == IntegrityBare(EncodeBase64(DigestOf(IntegrityNames[items[1].rank], bytes), 1, Base64Digits, FALSE)) IN \E i \in DOMAIN items : IntegrityBare(items[i].value) = actual
