\* The digests that OpenSSL has and the web lacks: MD5 (RFC 1321), RIPEMD-160, SM3 (GB/T 32905), BLAKE2 (RFC 7693), SHA-224 and
\* the short forms of SHA-2 (FIPS 180-4), SHA3-224 and the first Keccak.
\* Each digest's name, by its number in the binding's cache, with the size of its block and of its output.
NodeDigestTable ==
  <<<<"MD5", 64, 16>>, <<"RIPEMD-160", 64, 20>>, <<"SHA-1", 64, 20>>, <<"SHA-224", 64, 28>>, <<"SHA-256", 64, 32>>, <<"SHA3-224", 144, 28>>, <<"SHA3-256", 136, 32>>, <<"SHA3-384", 104, 48>>,
    <<"SHA3-512", 72, 64>>, <<"SHA-384", 128, 48>>, <<"SHA-512", 128, 64>>, <<"SHA-512/224", 128, 28>>, <<"SHA-512/256", 128, 32>>, <<"SM3", 64, 32>>, <<"BLAKE2b", 128, 64>>, <<"BLAKE2s", 64, 32>>,
    <<"MD5-SHA1", 64, 36>>, <<"SHAKE128", 168, 0>>, <<"SHAKE256", 136, 0>>, <<"SHA-256/192", 64, 24>>, <<"KECCAK-224", 144, 28>>, <<"KECCAK-256", 136, 32>>, <<"KECCAK-384", 104, 48>>, <<"KECCAK-512", 72, 64>>,
    <<"KECCAK-KMAC-128", 168, 32>>, <<"KECCAK-KMAC-256", 136, 64>>>>
NodeDigestAt(name) == NodeDigestTable[CHOOSE i \in DOMAIN NodeDigestTable : NodeDigestTable[i][1] = name]
NodeDigestSizes == [x \in {NodeDigestTable[i][1] : i \in DOMAIN NodeDigestTable} |-> <<NodeDigestAt(x)[2], NodeDigestAt(x)[3]>>] @@ <<>>
\* The digests of any size.
NodeDigestLong == {"SHAKE128", "SHAKE256", "KECCAK-KMAC-128", "KECCAK-KMAC-256"}
\* The names of digests that only the legacy provider has, which isn't loaded.
NodeDigestLegacy == {N("MD4"), N("RSA-MD4"), N("MD4WITHRSAENCRYPTION"), N("MDC2"), N("RSA-MDC2"), N("MDC2WITHRSA"), N("WHIRLPOOL")}
NodeDigestAliases == LET pairs == NodeShape_crypto_getCachedAliases.members IN [i \in DOMAIN pairs |-> <<WebUpper(pairs[i][1].value), NodeInt(pairs[i][2].v) + 1>>] \o <<<<N("DSS1"), 3>>>>
\* A digest by one of its names, "legacy" for one that the loaded providers lack and "" for none.
NodeDigestNamed(units) ==
  LET upper == WebUpper(units)
      found == SelectSeq(NodeDigestAliases, LAMBDA pair : pair[1] = upper)
  IN IF found # <<>> THEN NodeDigestTable[found[1][2]][1] ELSE IF upper \in NodeDigestLegacy THEN "legacy" ELSE ""

NodeLeft(word, count) == WebWhole(DigestShift(word, 32 - count, TRUE))
NodeOr(one, other) == [i \in DOMAIN one |-> BitwiseInt("or", one[i], other[i])]
\* Words whose lowest octet is the first.
NodeLowWords(bytes, at) == [i \in 1..16 |-> LET k == at + 4 * (i - 1) IN <<bytes[k + 3] * 256 + bytes[k + 2], bytes[k + 1] * 256 + bytes[k]>>]
NodeLowOctets(words) == ConcatMap(words, LAMBDA word : <<word[2] % 256, word[2] \div 256, word[1] % 256, word[1] \div 256>>)
NodeLowPad(bytes) == LET padded == DigestPad(bytes, 64) IN SubSeq(padded, 1, Len(padded) - 8) \o Reverse(SubSeq(padded, Len(padded) - 7, Len(padded)))
NodeDigestBlocks(padded, start, Step(_, _)) == WebFold(Step, start, [i \in 1..(Len(padded) \div 64) |-> 64 * (i - 1) + 1])

NodeMd5Roots ==
  DigestWords(DigestHex(N("d76aa478e8c7b756242070dbc1bdceeef57c0faf4787c62aa8304613fd469501698098d88b44f7afffff5bb1895cd7be6b901122fd987193a679438e49b40821") \o
    N("f61e2562c040b340265e5a51e9b6c7aad62f105d02441453d8a1e681e7d3fbc821e1cde6c33707d6f4d50d87455a14eda9e3e905fcefa3f8676f02d98d2a4c8a") \o
    N("fffa39428771f6816d9d6122fde5380ca4beea444bdecfa9f6bb4b60bebfbc70289b7ec6eaa127fad4ef308504881d05d9d4d039e6db99e51fa27cf8c4ac5665") \o
    N("f4292244432aff97ab9423a7fc93a039655b59c38f0ccc92ffeff47d85845dd16fa87e4ffe2ce6e0a30143144e0811a1f7537e82bd3af2352ad7d2bbeb86d391")), 2, 1, 2)
NodeMd5Turns == <<<<7, 12, 17, 22>>, <<5, 9, 14, 20>>, <<4, 11, 16, 23>>, <<6, 10, 15, 21>>>>
NodeMd5Start == <<<<26437, 8961>>, <<61389, 43913>>, <<39098, 56574>>, <<4146, 21622>>>>
NodeMd5Round(v, i, words) ==
  LET turn == i \div 16
      mixed == CASE turn = 0 -> DigestChoose(v[2], v[3], v[4]) [] turn = 1 -> DigestChoose(v[4], v[2], v[3]) [] turn = 2 -> DigestXor(DigestXor(v[2], v[3]), v[4]) [] OTHER -> DigestXor(v[3], NodeOr(v[2], DigestNot(v[4])))
      at == CASE turn = 0 -> i [] turn = 1 -> (5 * i + 1) % 16 [] turn = 2 -> (3 * i + 5) % 16 [] OTHER -> (7 * i) % 16
      sum == DigestSum(<<mixed, v[1], NodeMd5Roots[i + 1], words[at + 1]>>)
  IN <<v[4], DigestSum(<<v[2], NodeLeft(sum, NodeMd5Turns[turn + 1][(i % 4) + 1])>>), v[2], v[3]>>
NodeMd5(bytes) ==
  LET padded == NodeLowPad(bytes)
      Step(state, at) ==
        LET words == NodeLowWords(padded, at)
            run == WebFold(LAMBDA v, i : NodeMd5Round(v, i - 1, words), state, [i \in 1..64 |-> i])
        IN [i \in 1..4 |-> DigestSum(<<state[i], run[i]>>)]
  IN NodeLowOctets(NodeDigestBlocks(padded, NodeMd5Start, Step))

\* The two lines of RIPEMD-160: the word and the turn of each step, and the constant of each round.
NodeRipeWords ==
  <<<<0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
      1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13>>,
    <<5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
      8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11>>>>
NodeRipeTurns ==
  <<<<11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
      11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6>>,
    <<8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
      15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11>>>>
NodeRipeRoots ==
  <<<<<<0, 0>>, <<23170, 31129>>, <<28377, 60321>>, <<36635, 48348>>, <<43347, 64846>>>>, <<<<20642, 35814>>, <<23629, 53540>>, <<28016, 16115>>, <<31341, 30441>>, <<0, 0>>>>>>
NodeRipeMix(round, x, y, z) ==
  CASE round = 0 -> DigestXor(DigestXor(x, y), z) [] round = 1 -> DigestChoose(x, y, z) [] round = 2 -> DigestXor(NodeOr(x, DigestNot(y)), z)
    [] round = 3 -> DigestChoose(z, x, y) [] OTHER -> DigestXor(x, NodeOr(y, DigestNot(z)))
NodeRipeRound(v, i, words, line) ==
  LET round == (i - 1) \div 16
      sum == DigestSum(<<v[1], NodeRipeMix(IF line = 1 THEN round ELSE 4 - round, v[2], v[3], v[4]), words[NodeRipeWords[line][i] + 1], NodeRipeRoots[line][round + 1]>>)
  IN <<v[5], DigestSum(<<NodeLeft(sum, NodeRipeTurns[line][i]), v[5]>>), v[2], NodeLeft(v[3], 10), v[4]>>
NodeRipe(bytes) ==
  LET padded == NodeLowPad(bytes)
      Step(state, at) ==
        LET words == NodeLowWords(padded, at)
            Line(line) == WebFold(LAMBDA v, i : NodeRipeRound(v, i, words, line), state, [i \in 1..80 |-> i])
            left == Line(1)
            right == Line(2)
        IN [i \in 1..5 |-> DigestSum(<<state[(i % 5) + 1], left[((i + 1) % 5) + 1], right[((i + 2) % 5) + 1]>>)]
  IN NodeLowOctets(NodeDigestBlocks(padded, Append(NodeMd5Start, <<50130, 57840>>), Step))

NodeSmStart == DigestWords(DigestHex(N("7380166f4914b2b9172442d7da8a0600a96f30bc163138aae38dee4db0fb0e4e")), 2, 1, 2)
NodeSmFold(word, first, second) == WebWhole(DigestXor(DigestXor(word, NodeLeft(word, first)), NodeLeft(word, second)))
NodeSmSchedule(words) ==
  LET i == Len(words) + 1
      mixed == NodeSmFold(DigestXor(DigestXor(words[i - 16], words[i - 9]), NodeLeft(words[i - 3], 15)), 15, 23)
  IN IF i > 68 THEN words ELSE NodeSmSchedule(Append(words, WebWhole(DigestXor(DigestXor(mixed, NodeLeft(words[i - 13], 7)), words[i - 6]))))
NodeSmRound(v, i, words) ==
  LET isEarly == i <= 16
      top == NodeLeft(v[1], 12)
      root == IF isEarly THEN <<31180, 17689>> ELSE <<31367, 40330>>
      turned == IF (i - 1) % 32 = 0 THEN root ELSE NodeLeft(root, (i - 1) % 32)
      first == NodeLeft(DigestSum(<<top, v[5], turned>>), 7)
      Plain(x, y, z) == DigestXor(DigestXor(x, y), z)
      high == DigestSum(<<IF isEarly THEN Plain(v[1], v[2], v[3]) ELSE DigestMajority(v[1], v[2], v[3]), v[4], DigestXor(first, top), DigestXor(words[i], words[i + 4])>>)
      low == DigestSum(<<IF isEarly THEN Plain(v[5], v[6], v[7]) ELSE DigestChoose(v[5], v[6], v[7]), v[8], first, words[i]>>)
  IN <<high, v[1], NodeLeft(v[2], 9), v[3], NodeSmFold(low, 9, 17), v[5], NodeLeft(v[6], 19), v[7]>>
NodeSm(bytes) ==
  LET padded == DigestPad(bytes, 64)
      Step(state, at) ==
        LET words == NodeSmSchedule(DigestBlock(padded, at, 2))
            run == WebFold(LAMBDA v, i : NodeSmRound(v, i, words), state, [i \in 1..64 |-> i])
        IN WebWhole([i \in 1..8 |-> WebWhole(DigestXor(state[i], run[i]))])
  IN DigestOctets(NodeDigestBlocks(padded, NodeSmStart, Step), 32)

NodeBlakeTurn(v, places, first, second) ==
  LET Turned(word, other, count) == WebWhole(DigestShift(DigestXor(word, other), count, TRUE))
      a == DigestSum(<<v[places[1]], v[places[2]], first>>)
      d == Turned(v[places[4]], a, 16)
      c == DigestSum(<<v[places[3]], d>>)
      b == Turned(v[places[2]], c, 12)
      nextA == DigestSum(<<a, b, second>>)
      nextD == Turned(d, nextA, 8)
      nextC == DigestSum(<<c, nextD>>)
  IN [v EXCEPT ![places[1]] = nextA, ![places[2]] = Turned(b, nextC, 7), ![places[3]] = nextC, ![places[4]] = nextD]
NodeBlakeFrom(bytes, size, asked) ==
  LET mixed == DigestWords(DigestStart, 2, 1, 4)
      count == IF bytes = <<>> THEN 1 ELSE (Len(bytes) + 63) \div 64
      filled == bytes \o Repeat(0, 64 * count - Len(bytes))
      Step(sums, at) ==
        LET words == NodeLowWords(filled, at)
            isLast == at + 63 = Len(filled)
            read == IF isLast THEN Len(bytes) ELSE at + 63
            start == sums \o [i \in 1..8 |-> CASE i = 5 -> DigestXor(mixed[i], <<read \div 65536, read % 65536>>) [] i = 7 /\ isLast -> DigestNot(mixed[i]) [] OTHER -> mixed[i]]
            Turn(v, i) == LET order == BlakeOrders[((i - 1) \div 8) + 1] IN NodeBlakeTurn(v, ChaPlaces[((i - 1) % 8) + 1], words[order[2 * ((i - 1) % 8) + 1]], words[order[2 * ((i - 1) % 8) + 2]])
            done == WebFold(Turn, start, [i \in 1..80 |-> i])
        IN WebWhole([i \in 1..8 |-> WebWhole(DigestXor(DigestXor(sums[i], done[i]), done[i + 8]))])
      begun == NodeLowWords(asked \o Repeat(0, 32), 1)
  IN SubSeq(NodeLowOctets(NodeDigestBlocks(filled, [i \in 1..8 |-> WebWhole(DigestXor(mixed[i], begun[i]))], Step)), 1, size)
NodeBlake(bytes) == NodeBlakeFrom(bytes, 32, <<32, 0, 1, 1>> \o Repeat(0, 28))

NodeShortStart(units) == DigestWords(DigestHex(units), 4, 1, 4)
NodeStart224 == NodeShortStart(N("8c3d37c819544da273e1996689dcd4d61dfab7ae32ff9c82679dd514582f9fcf0f6d2b697bd44da877e36f7304c489423f9d85a86a1d36c81112e6ad91d692a1"))
NodeStart256 == NodeShortStart(N("22312194fc2bf72c9f555fa3c84c64c22393b86b6f53b151963877195940eabd96283ee2a88effe3be5e1e25538639922b0199fc2c85b8aa0eb72ddc81c52ca2"))
NodeDigestOf(name, bytes) == NodeDigestSized(name, bytes, NodeDigestSizes[name][2])
\* A digest of a size that only the long ones choose.
NodeDigestSized(name, bytes, size) ==
  LET Sponge(suffix) == SpongeRun(bytes, NodeDigestSizes[name][1], suffix, 24, size) IN
  CASE size = 0 -> <<>>
    [] name = "MD5" -> NodeMd5(bytes)
    [] name = "MD5-SHA1" -> NodeMd5(bytes) \o DigestOf("SHA-1", bytes)
    [] name = "RIPEMD-160" -> NodeRipe(bytes)
    [] name = "SM3" -> NodeSm(bytes)
    [] name = "BLAKE2b" -> BlakeOf(bytes, 64)
    [] name = "BLAKE2s" -> NodeBlake(bytes)
    [] name = "SHA-256/192" -> SubSeq(DigestOf("SHA-256", bytes), 1, 24)
    [] name = "SHA-512/224" -> DigestOctets(DigestBlocks(bytes, NodeStart224, DigestRoots64, DigestCounts64), 28)
    [] name = "SHA-512/256" -> DigestOctets(DigestBlocks(bytes, NodeStart256, DigestRoots64, DigestCounts64), 32)
    [] name \in {"SHA3-224", "SHA3-256", "SHA3-384", "SHA3-512"} -> Sponge(6)
    [] name \in {"SHAKE128", "SHAKE256"} -> Sponge(31)
    [] name \in {"KECCAK-224", "KECCAK-256", "KECCAK-384", "KECCAK-512"} -> Sponge(1)
    [] name \in {"KECCAK-KMAC-128", "KECCAK-KMAC-256"} -> Sponge(4)
    [] OTHER -> DigestOf(name, bytes)
\* The start of a DigestInfo (RFC 8017) in hexadecimal.
NodeDigestPrefix(name) ==
  CASE name = "MD5" -> N("3020300c06082a864886f70d020505000410")
    [] name = "RIPEMD-160" -> N("3021300906052b2403020105000414")
    [] name = "SHA-224" -> N("302d300d06096086480165030402040500041c")
    [] name = "SHA-512/224" -> N("302d300d06096086480165030402050500041c")
    [] name = "SHA-512/256" -> N("3031300d060960864801650304020605000420")
    [] name = "SHA3-224" -> N("302d300d06096086480165030402070500041c")
    [] name = "SHA3-256" -> N("3031300d060960864801650304020805000420")
    [] name = "SHA3-384" -> N("3041300d060960864801650304020905000430")
    [] name = "SHA3-512" -> N("3051300d060960864801650304020a05000440")
    [] name = "SM3" -> N("3030300c06082a811ccf5501837805000420")
    [] OTHER -> <<>>
