\* The ciphers of the crypto binding (crypto_cipher.cc, crypto_aes.cc): AES, Triple DES (FIPS 46-3), SM4 (GB/T 32907) and
\* ChaCha20 (RFC 8439) with OpenSSL's modes of operation.
NodeCipherModes ==
  <<<<N("cbc"), "cbc">>, <<N("ccm"), "ccm">>, <<N("cfb"), "cfb">>, <<N("ctr"), "ctr">>, <<N("ecb"), "ecb">>, <<N("gcm"), "gcm">>, <<N("gcm-siv"), "gcm-siv">>, <<N("ocb"), "ocb">>, <<N("ofb"), "ofb">>, <<N("siv"), "siv">>,
    <<N("wrap"), "wrap">>, <<N("xts"), "xts">>, <<N("stream"), "stream">>>>
\* Each name that OpenSSL lists, with what getCipherInfo tells about it, a length or number being 0 where it tells none.
NodeCipherTable ==
  LET listed == NodeShape_crypto_getCiphers.items
      known == {listed[i].v.value : i \in DOMAIN listed}
      Read(item) ==
        LET pairs == item[2].members
            Field(name) == LET found == SelectSeq(pairs, LAMBDA pair : pair[1].value = name) IN IF found = <<>> THEN Undefined ELSE found[1][2].v
            name == Field(N("name")).value
            Names(part) == FetchFind(name, part, 1) > 0
            label == Field(N("mode")).value
        IN [upper |-> WebUpper(item[1].v.value), name |-> name, mode |-> SelectSeq(NodeCipherModes, LAMBDA pair : pair[1] = label)[1][2], nid |-> NodeInt(Field(N("nid"))), keyLength |-> NodeInt(Field(N("keyLength"))),
            block |-> NodeInt(Field(N("blockSize"))), ivLength |-> NodeInt(Field(N("ivLength"))),
            family |-> CASE name \notin known -> "legacy" [] Names(N("aes")) -> "aes" [] FetchStarts(name, N("des")) \/ Names(N("3des")) -> "des" [] Names(N("sm4")) -> "sm4" [] Names(N("poly1305")) -> "poly" [] Names(N("chacha")) -> "chacha" [] OTHER -> "other",
            isStolen |-> Names(N("-cts")), isInverse |-> Names(N("-inv")), isPadded |-> Names(N("-pad")), unit |-> CASE Names(N("cfb1")) -> 1 [] Names(N("cfb8")) -> 8 [] OTHER -> 128]
      items == NodeShape_crypto_getCipherInfo.items
  IN [i \in DOMAIN items |-> Read(items[i].items)] @@ <<>>
NodeCipherNamed(v) ==
  LET upper == IF IsString(v) THEN WebUpper(v.value) ELSE <<>>
      found == SelectSeq(NodeCipherTable, LAMBDA one : IF IsString(v) THEN one.upper = upper ELSE one.nid # 0 /\ one.nid = NodeInt(v))
  IN IF found = <<>> THEN Absent ELSE found[1]
\* The sizes that a mode takes for its vector and its tag.
NodeCipherTakesIv(cipher, size) ==
  CASE cipher.mode = "ccm" -> size \in 7..13 [] cipher.mode = "gcm" -> size \in 1..128 [] cipher.mode = "ocb" -> size \in 1..15 [] OTHER -> size = cipher.ivLength
NodeCipherIsSealed(cipher) == cipher.mode \in {"ccm", "gcm", "ocb", "siv", "gcm-siv"} \/ cipher.family = "poly"
NodeCipherTakesTag(cipher, size) == CASE cipher.mode = "gcm" -> size \in {4, 8} \cup 12..16 [] cipher.mode = "ccm" -> size \in {4, 6, 8, 10, 12, 14, 16} [] cipher.mode \in {"siv", "gcm-siv"} -> size = 16 [] OTHER -> size \in 1..16
Node_crypto_getMacs(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getMacs)
Node_crypto_getCachedMacAliases(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getCachedMacAliases)
Node_crypto_getCipherInfo(s, this, a) ==
  LET cipher == NodeCipherNamed(a[1])
      keyLength == IF NodeIsGiven(a, 2) THEN NodeInt(a[2]) ELSE cipher.keyLength
      ivLength == IF NodeIsGiven(a, 3) THEN NodeInt(a[3]) ELSE cipher.ivLength
      isIvGood == cipher.mode = "gcm" \/ NodeCipherTakesIv(cipher, ivLength)
      Known(name, number) == IF number = 0 THEN <<>> ELSE <<<<name, IntV(number)>>>>
      label == SelectSeq(NodeCipherModes, LAMBDA pair : pair[2] = cipher.mode)[1][1]
  IN IF cipher = Absent THEN Ok(s, Undefined) ELSE IF keyLength # cipher.keyLength \/ ~isIvGood THEN Ok(s, Undefined)
     ELSE NodeBare(s, <<<<SV("mode"), Str(label)>>, <<SV("name"), Str(cipher.name)>>>> \o Known(SV("nid"), cipher.nid) \o Known(SV("keyLength"), keyLength) \o Known(SV("blockSize"), cipher.block) \o Known(SV("ivLength"), ivLength))

\* DES, whose words are lists of bits.
DesBits(octets) == [i \in 1..(8 * Len(octets)) |-> (octets[(i + 7) \div 8] \div 2 ^ ((8 - (i % 8)) % 8)) % 2]
DesOctets(bits) == [i \in 1..(Len(bits) \div 8) |-> LET At(j) == bits[8 * (i - 1) + j] * 2 ^ (8 - j) IN At(1) + At(2) + At(3) + At(4) + At(5) + At(6) + At(7) + At(8)]
DesTake(bits, table) == WebWhole([i \in DOMAIN table |-> bits[table[i]]])
DesXor(one, other) == WebWhole([i \in DOMAIN one |-> (one[i] + other[i]) % 2])
DesFirst == [i \in 1..64 |-> LET row == (i - 1) \div 8 IN IF row < 4 THEN 58 + 2 * row - 8 * ((i - 1) % 8) ELSE 57 + 2 * (row - 4) - 8 * ((i - 1) % 8)]
DesLast == [i \in 1..64 |-> LET column == (i - 1) % 8 IN (IF column % 2 = 0 THEN 40 ELSE 8) + 8 * (column \div 2) - ((i - 1) \div 8)]
DesWide == [i \in 1..48 |-> ((4 * ((i - 1) \div 6) + ((i - 1) % 6) + 31) % 32) + 1]
DesSpread == <<16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25>>
DesKeyFirst == <<57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4>>
DesKeyLast == <<14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32>>
DesBoxes ==
  <<<<14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13>>,
    <<15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9>>,
    <<10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12>>,
    <<7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14>>,
    <<2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3>>,
    <<12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13>>,
    <<4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12>>,
    <<13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11>>>>
DesKeys(key) ==
  LET start == DesTake(DesBits(key), DesKeyFirst)
      Turned(half, count) == [i \in 1..28 |-> half[((i + count - 1) % 28) + 1]]
      Key(round) == LET count == 2 * round - (CASE round = 1 -> 1 [] round < 9 -> 2 [] round < 16 -> 3 [] OTHER -> 4) IN DesTake(Turned(SubSeq(start, 1, 28), count) \o Turned(SubSeq(start, 29, 56), count), DesKeyLast)
  IN WebWhole([round \in 1..16 |-> Key(round)])
DesRound(halves, key) ==
  LET mixed == DesXor(DesTake(halves[2], DesWide), key)
      Boxed(i) == LET at == 6 * (i - 1)
                      box == DesBoxes[i][32 * mixed[at + 1] + 16 * mixed[at + 6] + 8 * mixed[at + 2] + 4 * mixed[at + 3] + 2 * mixed[at + 4] + mixed[at + 5] + 1]
                  IN <<box \div 8, (box \div 4) % 2, (box \div 2) % 2, box % 2>>
  IN <<halves[2], DesXor(halves[1], DesTake(ConcatMap(<<1, 2, 3, 4, 5, 6, 7, 8>>, Boxed), DesSpread))>>
DesRun(bits, keys) == LET done == WebFold(DesRound, <<SubSeq(bits, 1, 32), SubSeq(bits, 33, 64)>>, keys) IN done[2] \o done[1]
DesBlock(keys, block, isBack) ==
  LET order == IF isBack THEN <<Reverse(keys[3]), keys[2], Reverse(keys[1])>> ELSE <<keys[1], Reverse(keys[2]), keys[3]>>
  IN WebWhole(DesOctets(DesTake(WebFold(DesRun, DesTake(DesBits(block), DesFirst), order), DesLast)))

SmBox == DigestHexOctets(
  N("d690e9fecce13db716b614c228fb2c052b679a762abe04c3aa441326498606999c4250f491ef987a33540b43edcfac62e4b31ca9c908e89580df94fa758f3fa6") \o
  N("4707a7fcf37317ba83593c19e6854fa8686b81b27164da8bf8eb0f4b70569d351e240e5e6358d1a225227c3b01217887d40046579fd327524c3602e7a0c4c89e") \o
  N("eabf8ad240c738b5a3f7f2cef96115a1e0ae5da49b341a55ad933230f58cb1e31df6e22e8266ca60c02923ab0d534e6fd5db3745defd8e2f03ff6a726d6c5b51") \o
  N("8d1baf92bbddbc7f11d95c411f105ad80ac13188a5cd7bbd2d74d012b8e5b4b08969974a0c96777e65b9f109c56ec68418f07dec3adc4d2079ee5f3ed7cb3948")) @@ <<>>
SmWords(octets) == WebWhole([i \in 1..(Len(octets) \div 4) |-> <<octets[4 * i - 3] * 256 + octets[4 * i - 2], octets[4 * i - 1] * 256 + octets[4 * i]>>])
SmBoxed(word) == WebWhole([i \in 1..2 |-> SmBox[(word[i] \div 256) + 1] * 256 + SmBox[(word[i] % 256) + 1]])
SmMix(words, i, key) == SmBoxed(WebWhole(DigestXor(DigestXor(words[i + 1], words[i + 2]), DigestXor(words[i + 3], key))))
SmKeys(key) ==
  LET first == SmWords(DigestHexOctets(N("a3b1bac656aa3350677d9197b27022dc")))
      Fixed(i) == <<((28 * i) % 256) * 256 + ((28 * i + 7) % 256), ((28 * i + 14) % 256) * 256 + ((28 * i + 21) % 256)>>
      Step(words, i) == Append(words, WebWhole(DigestXor(words[i], NodeSmFold(SmMix(words, i, Fixed(i - 1)), 13, 23))))
      start == SmWords(key)
  IN SubSeq(WebFold(Step, WebWhole([i \in 1..4 |-> WebWhole(DigestXor(start[i], first[i]))]), [i \in 1..32 |-> i]), 5, 36)
SmBlock(keys, block, isBack) ==
  LET Spread(word) == WebWhole(DigestXor(NodeSmFold(word, 2, 10), WebWhole(DigestXor(NodeLeft(word, 18), NodeLeft(word, 24)))))
      Step(words, i) == Append(words, WebWhole(DigestXor(words[i], Spread(SmMix(words, i, keys[IF isBack THEN 33 - i ELSE i])))))
      done == WebFold(Step, SmWords(block), [i \in 1..32 |-> i])
  IN DigestOctets(<<done[36], done[35], done[34], done[33]>>, 16)

\* A cipher's prepared keys and its work on one block.
NodeBlockKeys(cipher, key) ==
  CASE cipher.family = "aes" -> CipherKeys(key) [] cipher.family = "sm4" -> SmKeys(key)
    [] cipher.family = "des" -> LET Part(i) == DesKeys(SubSeq(key, 8 * i - 7, 8 * i)) IN <<Part(1), Part(2), Part(IF Len(key) = 24 THEN 3 ELSE 1)>>
    [] OTHER -> key
NodeBlockSize(cipher) == CASE cipher.family = "des" -> 8 [] cipher.family \in {"chacha", "poly"} -> 64 [] OTHER -> 16
NodeBlockTurned(cipher, keys, block, isBack) ==
  CASE cipher.family = "aes" -> (IF isBack THEN CipherUnblock(keys, block) ELSE CipherBlock(keys, block)) [] cipher.family = "sm4" -> SmBlock(keys, block, isBack) [] OTHER -> DesBlock(keys, block, isBack)
NodeBlockParts(bytes, size) == [i \in 1..((Len(bytes) + size - 1) \div size) |-> FetchAt(bytes, size * (i - 1) + 1, size)]
\* The next of a counter whose lowest octet is the first.
NodeCountLow(block, i) == IF i > 8 THEN block ELSE IF block[i] = 255 THEN NodeCountLow([block EXCEPT ![i] = 0], i + 1) ELSE [block EXCEPT ![i] = @ + 1]

\* The modes that cover octets with a stream. Each block starts from last, and left is what the last block has already covered.
NodeCoverStep(cipher, keys, isBack, acc, part) ==
  LET mask == IF cipher.family \in {"chacha", "poly"} THEN ChaBlockFrom(keys, [i \in 1..4 |-> ChaWord(acc.last, 4 * i - 3)]) ELSE NodeBlockTurned(cipher, keys, acc.last, FALSE)
      out == WebWhole(DigestXor(part, mask))
      next == CASE cipher.family \in {"chacha", "poly"} -> NodeCountLow(acc.last, 1) [] cipher.mode = "ctr" -> CipherCount(acc.last, 16, 128, 1) [] cipher.mode = "gcm" -> CipherCount(acc.last, 16, 32, 1)
                [] cipher.mode = "ofb" -> mask [] isBack -> part [] OTHER -> out
  IN [last |-> IF Len(part) < NodeBlockSize(cipher) THEN acc.last ELSE next, out |-> ChunkAppend(acc.out, out)]
\* CFB of one octet or of one bit, whose last block shifts.
NodeShiftStep(cipher, keys, isBack, acc, octet) ==
  LET mask == NodeBlockTurned(cipher, keys, acc.last, FALSE)[1]
      out == BitwiseInt("xor", octet, mask)
      Bit(state, i) ==
        LET cover == NodeBlockTurned(cipher, keys, state.last, FALSE)[1] \div 128
            given == (octet \div 2 ^ i) % 2
            made == (given + cover) % 2
            bits == DesBits(state.last)
        IN [last |-> WebWhole(DesOctets(Append(Tail(bits), IF isBack THEN given ELSE made))), out |-> 2 * state.out + made]
      turned == WebFold(Bit, [last |-> acc.last, out |-> 0], <<7, 6, 5, 4, 3, 2, 1, 0>>)
  IN IF cipher.unit = 1 THEN [last |-> turned.last, out |-> ChunkAppend(acc.out, turned.out)]
     ELSE [last |-> Append(Tail(acc.last), IF isBack THEN octet ELSE out), out |-> ChunkAppend(acc.out, out)]
NodeCover(slots, bytes) ==
  LET cipher == slots.cipher
      size == NodeBlockSize(cipher)
      all == slots.left \o bytes
      start == [last |-> slots.last, out |-> NoChunks]
      shifted == WebFold(LAMBDA acc, octet : NodeShiftStep(cipher, slots.keys, slots.isBack, acc, octet), start, bytes)
      done == WebFold(LAMBDA acc, part : NodeCoverStep(cipher, slots.keys, slots.isBack, acc, part), start, NodeBlockParts(all, size))
      out == FoldLeftSeq(ChunkValues(done.out))
      whole == Len(all) - (Len(all) % size)
  IN IF cipher.mode = "cfb" /\ cipher.unit < 128 THEN [out |-> ChunkValues(shifted.out) @@ <<>>, last |-> shifted.last, left |-> <<>>]
     ELSE [out |-> SubSeq(out, Len(slots.left) + 1, Len(out)), last |-> done.last, left |-> SubSeq(all, whole + 1, Len(all))]
\* The modes of whole blocks, each of which follows last.
NodeChain(cipher, keys, last, bytes, isBack) ==
  LET size == NodeBlockSize(cipher)
      Step(acc, part) ==
        LET isChained == cipher.mode # "ecb"
            out == IF isBack THEN LET plain == NodeBlockTurned(cipher, keys, part, TRUE) IN IF isChained THEN DigestXor(plain, acc.last) ELSE plain ELSE NodeBlockTurned(cipher, keys, IF isChained THEN DigestXor(part, acc.last) ELSE part, FALSE)
            made == WebWhole(out)
        IN [last |-> IF isBack THEN part ELSE made, out |-> ChunkAppend(acc.out, made)]
      done == WebFold(Step, [last |-> last, out |-> NoChunks], NodeBlockParts(bytes, size))
  IN [last |-> done.last, out |-> FoldLeftSeq(ChunkValues(done.out))]
NodeBlocks(slots, bytes) ==
  LET size == NodeBlockSize(slots.cipher)
      all == slots.left \o bytes
      isHeld == slots.isBack /\ slots.isPadded /\ Len(all) % size = 0 /\ all # <<>>
      whole == Len(all) - (Len(all) % size) - (IF isHeld THEN size ELSE 0)
      done == NodeChain(slots.cipher, slots.keys, slots.last, SubSeq(all, 1, whole), slots.isBack)
  IN [out |-> done.out, last |-> done.last, left |-> SubSeq(all, whole + 1, Len(all))]

\* Ciphertext stealing (SP 800-38A's addendum) in one of its three orders.
NodeSteal(slots, bytes) ==
  LET cipher == slots.cipher
      Chain(last, part) == NodeChain(cipher, slots.keys, last, part, slots.isBack)
      size == Len(bytes)
      over == size % 16
      rest == IF over = 0 THEN 16 ELSE over
      isPlain == size = 16 \/ (over = 0 /\ slots.order # "CS3")
      isSwapped == slots.order # "CS1"
      head == SubSeq(bytes, 1, size - 16 - rest)
      tail == SubSeq(bytes, size - 16 - rest + 1, size)
      begun == Chain(slots.last, head)
      made == Chain(begun.last, tail \o Repeat(0, 16 - rest)).out
      short == SubSeq(made, 1, rest)
      full == SubSeq(made, 17, 32)
      given == IF isSwapped THEN SubSeq(tail, 17, 16 + rest) ELSE SubSeq(tail, 1, rest)
      closing == IF isSwapped THEN SubSeq(tail, 1, 16) ELSE SubSeq(tail, rest + 1, rest + 16)
      opened == WebWhole(NodeBlockTurned(cipher, slots.keys, closing, TRUE))
      before == given \o SubSeq(opened, rest + 1, 16)
      plain == Chain(begun.last, before).out \o DigestXor(given, opened)
  IN IF size < 16 THEN Absent ELSE IF isPlain THEN Chain(slots.last, bytes).out
     ELSE IF slots.isBack THEN begun.out \o plain ELSE begun.out \o (IF isSwapped THEN full \o short ELSE short \o full)

\* XTS (IEEE 1619), or the order of bits of GB/T 17964.
NodeTweakNext(tweak, isMirrored) ==
  IF isMirrored THEN GaloisOctets(GaloisHalf(GaloisHalves(tweak)))
  ELSE WebWhole([i \in 1..16 |-> LET twice == ((tweak[i] * 2) % 256) + (IF i = 1 THEN 0 ELSE tweak[i - 1] \div 128) IN IF i = 1 /\ tweak[16] >= 128 THEN BitwiseInt("xor", twice, 135) ELSE twice])
NodeTweaked(slots, bytes) ==
  LET cipher == slots.cipher
      size == Len(bytes)
      over == size % 16
      whole == size \div 16
      isMirrored == slots.order = "GB"
      One(part, tweak) == WebWhole(DigestXor(NodeBlockTurned(cipher, slots.keys, WebWhole(DigestXor(part, tweak)), slots.isBack), tweak))
      At(i) == SubSeq(bytes, 16 * i - 15, 16 * i)
      Step(acc, i) == [tweak |-> NodeTweakNext(acc.tweak, isMirrored), out |-> ChunkAppend(acc.out, One(At(i), acc.tweak))]
      first == NodeBlockTurned(cipher, slots.tweaks, slots.last, FALSE)
      done == WebFold(Step, [tweak |-> WebWhole(first), out |-> NoChunks], [i \in 1..(IF over = 0 THEN whole ELSE whole - 1) |-> i])
      after == NodeTweakNext(done.tweak, isMirrored)
      high == One(At(whole), IF slots.isBack THEN after ELSE done.tweak)
      low == One(SubSeq(bytes, 16 * whole + 1, size) \o SubSeq(high, over + 1, 16), IF slots.isBack THEN done.tweak ELSE after)
      out == FoldLeftSeq(ChunkValues(done.out))
  IN IF size < 16 THEN Absent ELSE IF over = 0 THEN out ELSE out \o low \o SubSeq(high, 1, over)

\* Key wrapping (RFC 3394), with padding (RFC 5649), and that of Triple DES (RFC 3217).
NodeWrapPadded(slots, bytes) ==
  LET size == Len(bytes)
      filled == bytes \o Repeat(0, (8 - (size % 8)) % 8)
      head == slots.last \o BigTo(BNFromInt(size), 4)
      Turned(block) == NodeBlockTurned(slots.cipher, slots.keys, block, slots.isBack # slots.cipher.isInverse)
      run == WrapRun(slots.keys, head, filled, FALSE, slots.cipher.isInverse)
      alone == WebWhole(Turned(bytes))
      back == IF size = 16 THEN [head |-> SubSeq(alone, 1, 8), body |-> SubSeq(alone, 9, 16)] ELSE WrapRun(slots.keys, SubSeq(bytes, 1, 8), SubSeq(bytes, 9, size), TRUE, slots.cipher.isInverse)
      count == BigFrom(SubSeq(back.head, 5, 8))
      isCountGood == IF ~BNFits(count) THEN FALSE ELSE BNToInt(count) \in (Len(back.body) - 7)..Len(back.body)
  IN IF ~slots.isBack THEN (IF size = 0 THEN Absent ELSE IF size <= 8 THEN WebWhole(Turned(head \o filled)) ELSE run.head \o run.body)
     ELSE IF size < 16 \/ size % 8 # 0 THEN Absent ELSE IF SubSeq(back.head, 1, 4) # slots.last \/ ~isCountGood THEN Absent
     ELSE IF \E i \in (BNToInt(count) + 1)..Len(back.body) : back.body[i] # 0 THEN Absent ELSE SubSeq(back.body, 1, BNToInt(count))
NodeWrapPlain(slots, bytes) ==
  LET size == Len(bytes)
      run == WrapRun(slots.keys, slots.last, bytes, FALSE, slots.cipher.isInverse)
      back == WrapRun(slots.keys, SubSeq(bytes, 1, 8), SubSeq(bytes, 9, size), TRUE, slots.cipher.isInverse)
  IN IF size % 8 # 0 \/ size < (IF slots.isBack THEN 24 ELSE 16) THEN Absent ELSE IF ~slots.isBack THEN run.head \o run.body ELSE IF back.head # slots.last THEN Absent ELSE back.body
NodeWrapDes(slots, bytes) ==
  LET size == Len(bytes)
      Run(iv, part) == NodeChain([slots.cipher EXCEPT !.mode = "cbc"], slots.keys, iv, part, slots.isBack).out
      fixed == <<74, 221, 162, 44, 121, 232, 33, 5>>
      sum == SubSeq(DigestOf("SHA-1", bytes), 1, 8)
      opened == Reverse(Run(fixed, bytes))
      plain == Run(SubSeq(opened, 1, 8), SubSeq(opened, 9, size))
      body == SubSeq(plain, 1, size - 16)
  IN IF size % 8 # 0 \/ (slots.isBack /\ size < 24) THEN Absent ELSE IF ~slots.isBack THEN Run(fixed, Reverse(slots.random \o Run(slots.random, bytes \o sum)))
     ELSE IF SubSeq(plain, size - 15, size - 8) # SubSeq(DigestOf("SHA-1", body), 1, 8) THEN Absent ELSE body

\* CCM (SP 800-38C), as [out, tag].
NodeFilled(bytes) == bytes \o Repeat(0, (16 - (Len(bytes) % 16)) % 16)
NodeCcm(cipher, keys, iv, extra, bytes, tagSize, isBack) ==
  LET width == 15 - Len(iv)
      count == Len(extra)
      Counter(i) == <<width - 1>> \o iv \o BigTo(BNFromInt(i), width)
      cover == NodeCover([cipher |-> [cipher EXCEPT !.mode = "ctr"], keys |-> keys, left |-> <<>>, last |-> Counter(1), isBack |-> FALSE], bytes).out
      plain == IF isBack THEN cover ELSE bytes
      first == <<(IF count > 0 THEN 64 ELSE 0) + 4 * (tagSize - 2) + width - 1>> \o iv \o BigTo(BNFromInt(Len(bytes)), width)
      sized == IF count = 0 THEN <<>> ELSE NodeFilled((IF count < 65280 THEN <<count \div 256, count % 256>> ELSE <<255, 254>> \o BigTo(BNFromInt(count), 4)) \o extra)
      sum == NodeChain([cipher EXCEPT !.mode = "cbc"], keys, Repeat(0, 16), first \o sized \o NodeFilled(plain), FALSE).last
  IN [out |-> cover, tag |-> SubSeq(DigestXor(sum, NodeBlockTurned(cipher, keys, Counter(0), FALSE)), 1, tagSize)]

\* SIV (RFC 5297), as [out, tag], whose authentication is a CMAC (SP 800-38B) of each part.
NodeCmac(cipher, keys, bytes) ==
  LET first == WebWhole(OcbDouble(NodeBlockTurned(cipher, keys, Repeat(0, 16), FALSE)))
      count == Len(bytes)
      isWhole == count > 0 /\ count % 16 = 0
      from == IF isWhole THEN count - 16 ELSE count - (count % 16)
      rest == SubSeq(bytes, from + 1, count)
      last == IF isWhole THEN DigestXor(rest, first) ELSE DigestXor(OcbFilled(rest), WebWhole(OcbDouble(first)))
  IN NodeChain([cipher EXCEPT !.mode = "cbc"], keys, Repeat(0, 16), SubSeq(bytes, 1, from) \o last, FALSE).last
NodeSivMark(cipher, keys, extras, plain) ==
  LET sum == WebFold(LAMBDA acc, part : WebWhole(DigestXor(OcbDouble(acc), NodeCmac(cipher, keys, part))), NodeCmac(cipher, keys, Repeat(0, 16)), extras)
      from == Len(plain) - 16
      text == IF from >= 0 THEN SubSeq(plain, 1, from) \o DigestXor(SubSeq(plain, from + 1, from + 16), sum) ELSE DigestXor(WebWhole(OcbDouble(sum)), OcbFilled(plain))
  IN NodeCmac(cipher, keys, text)
NodeSiv(slots, bytes) ==
  LET Cover(mark) == NodeCover([cipher |-> [slots.cipher EXCEPT !.mode = "ctr"], keys |-> slots.tweaks, left |-> <<>>, last |-> [mark EXCEPT ![9] = @ % 128, ![13] = @ % 128], isBack |-> FALSE], bytes).out
      Mark(plain) == NodeSivMark(slots.cipher, slots.keys, ChunkValues(slots.extra), plain)
      out == Cover(IF slots.isBack THEN slots.tag ELSE Mark(bytes))
  IN [out |-> out, tag |-> Mark(IF slots.isBack THEN out ELSE bytes)]

\* GCM-SIV (RFC 8452), as [out, tag].
NodeGcmSiv(slots, bytes) ==
  LET outer == CipherKeys(slots.key)
      Half(i) == SubSeq(CipherBlock(outer, <<i, 0, 0, 0>> \o slots.last), 1, 8)
      table == GaloisTable(GaloisHalf(GaloisHalves(Reverse(Half(0) \o Half(1)))))
      inner == CipherKeys(ConcatMap([i \in 1..(Len(slots.key) \div 8) |-> i + 1], Half))
      extra == FoldLeftSeq(ChunkValues(slots.extra))
      Sum(plain) == GaloisOctets(WebFold(LAMBDA sum, part : GaloisTimes(WebWhole(DigestXor(sum, GaloisHalves(Reverse(part)))), table), Repeat(0, 8),
                                         NodeBlockParts(NodeFilled(extra) \o NodeFilled(plain) \o BigToLow(BNFromInt(8 * Len(extra)), 8) \o BigToLow(BNFromInt(8 * Len(plain)), 8), 16)))
      Tag(plain) == LET sum == Reverse(Sum(plain)) IN WebWhole(CipherBlock(inner, [i \in 1..16 |-> IF i <= 12 THEN BitwiseInt("xor", sum[i], slots.last[i]) ELSE IF i = 16 THEN sum[i] % 128 ELSE sum[i]]))
      Next(block) == LET turned == CipherCount(Reverse(SubSeq(block, 1, 4)), 4, 32, 1) IN Reverse(turned) \o SubSeq(block, 5, 16)
      Step(acc, part) == [last |-> Next(acc.last), out |-> ChunkAppend(acc.out, WebWhole(DigestXor(part, CipherBlock(inner, acc.last))))]
      Cover(tag) == FoldLeftSeq(ChunkValues(WebFold(Step, [last |-> [tag EXCEPT ![16] = (@ % 128) + 128], out |-> NoChunks], NodeBlockParts(bytes, 16)).out))
      own == Tag(bytes)
      plain == Cover(slots.tag)
  IN IF slots.isBack THEN [out |-> plain, tag |-> Tag(plain)] ELSE [out |-> Cover(own), tag |-> own]

\* CipherBase. An open cipher has the octets that its tag covers in body, its extra data in extra and its tag's state in mark.
NodeGaloisStart(cipher, keys, iv) ==
  LET table == GaloisTable(GaloisHalves(WebWhole(NodeBlockTurned(cipher, keys, Repeat(0, 16), FALSE))))
  IN [table |-> table, first |-> WebWhole(IF Len(iv) = 12 THEN iv \o <<0, 0, 0, 1>> ELSE GaloisOctets(GaloisHash(table, <<>>, iv)))]
NodeGaloisTag(slots, bytes) ==
  SubSeq(DigestXor(NodeBlockTurned(slots.cipher, slots.keys, slots.first.first, FALSE), GaloisOctets(GaloisHash(slots.first.table, NodeExtraOf(slots), bytes))), 1, slots.tagSize)
NodeThrowIv(s) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_IV"), N("Invalid initialization vector"))
NodeThrowTag(s, size) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_AUTH_TAG"), N("Invalid authentication tag length: ") \o IntUnits(size))
NodeOnceModes == {"siv", "gcm-siv", "xts", "wrap"}
Node_crypto_CipherBase_new(s, nt, a) ==
  LET cipher == NodeCipherNamed(a[2])
      key == NodeSecretOf(s, a[3])
      iv == IF a[4] = Null THEN <<>> ELSE WebSourceBytes(s, a[4])
      half == Len(key) \div 2
      isPaired == cipher.mode \in {"xts", "siv"}
      given == NodeInt(a[5])
      tagSize == IF given # 0 - 1 THEN given ELSE IF NodeCipherIsSealed(cipher) /\ cipher.mode \notin {"ccm", "ocb"} THEN 16 ELSE 0
      order == IF NodeIsGiven(a, 6) THEN a[6].value ELSE IF NodeIsGiven(a, 7) THEN a[7].value ELSE <<>>
      keys == NodeBlockKeys(cipher, IF isPaired THEN SubSeq(key, 1, half) ELSE key)
      galois == NodeGaloisStart(cipher, keys, iv)
      last == CASE cipher.mode = "gcm" -> CipherCount(galois.first, 16, 32, 1) [] cipher.family = "poly" -> <<1, 0, 0, 0>> \o iv [] OTHER -> iv
      Unoffered(option) == NodeThrow(s, "Error", N("ERR_CRYPTO_UNSUPPORTED_OPERATION"), a[2].value \o N(" does not support the ") \o option \o N(" option"))
      random == IF cipher.family = "des" /\ cipher.mode = "wrap" THEN CryptoRandom(s, 8) ELSE [s |-> s, v |-> <<>>]
      made == OrdinaryCreateFromConstructor(random.s, nt, "ObjectPrototype", "ordinary",
                [cipher |-> cipher, isBack |-> ~NodeIsTrue(a[1]), key |-> key, keys |-> keys, tweaks |-> IF isPaired THEN NodeBlockKeys(cipher, SubSeq(key, half + 1, 2 * half)) ELSE <<>>, last |-> last, iv |-> iv,
                 left |-> <<>>, isPadded |-> TRUE, isOpen |-> TRUE, isFed |-> FALSE, isBad |-> FALSE, extra |-> NoChunks, body |-> NoChunks, size |-> Absent, tag |-> <<>>, tagSize |-> tagSize, mark |-> "none",
                 order |-> CASE order = N("CS2") -> "CS2" [] order = N("CS3") -> "CS3" [] order = N("IEEE") -> "IEEE" [] cipher.mode = "xts" /\ cipher.family = "sm4" -> "GB" [] OTHER -> "CS1",
                 random |-> random.v, first |-> IF cipher.mode = "gcm" THEN galois @@ <<>> ELSE Absent])
  IN IF cipher = Absent THEN NodeThrow(s, "Error", N("ERR_CRYPTO_UNKNOWN_CIPHER"), N("Unknown cipher"))
     ELSE IF cipher.family = "other" THEN NodeStop(N("crypto"), "cipher " \o WebText(cipher.name))
     ELSE IF (iv = <<>> /\ cipher.ivLength # 0) \/ (iv # <<>> /\ ~NodeCipherTakesIv(cipher, Len(iv))) THEN NodeThrowIv(s)
     ELSE IF NodeIsGiven(a, 6) /\ ~cipher.isStolen THEN Unoffered(N("ctsMode")) ELSE IF NodeIsGiven(a, 7) /\ ~(cipher.mode = "xts" /\ cipher.family = "sm4") THEN Unoffered(N("xtsStandard"))
     ELSE IF NodeCipherIsSealed(cipher) /\ tagSize = 0 /\ given = 0 - 1 THEN NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_AUTH_TAG"), N("authTagLength required for ") \o a[2].value)
     ELSE IF NodeCipherIsSealed(cipher) /\ ~NodeCipherTakesTag(cipher, tagSize) THEN NodeThrowTag(s, tagSize)
     ELSE IF cipher.family = "legacy" \/ NodeIsFips(s) THEN NodeThrowCipher(s, NodeSslUnsupported) ELSE IF Len(key) # cipher.keyLength THEN NodeThrowLength(s)
     ELSE IF cipher.mode = "xts" /\ SubSeq(key, 1, half) = SubSeq(key, half + 1, 2 * half) THEN NodeThrowCipher(s, NodeSsl(N("1C800095"), N("Provider routines"), <<>>, N("xts duplicated keys"))) ELSE made
\* The error stays in OpenSSL's queue, so the stack has it too.
NodeThrowCipher(s, ssl) == NodeThrowFault(s, NodeFault(ssl.text, ssl, <<ssl.text>>))
NodeCipherLimit(slots) == IF slots.cipher.mode # "ccm" THEN 2147483647 ELSE CASE Len(slots.iv) = 12 -> 16777215 [] Len(slots.iv) = 13 -> 65535 [] OTHER -> 2147483647
NodeExtraOf(slots) == FoldLeftSeq(ChunkValues(slots.extra))
NodeOcbDone(slots, all) == OcbRun(slots.key, slots.last, NodeExtraOf(slots), all, 8 * slots.tagSize, slots.isBack)
Node_crypto_CipherBase_setAAD(s, this, a) ==
  LET slots == Slots(s, this)
      size == NodeInt(a[2])
      isOnce == slots.cipher.mode \in {"siv", "gcm-siv"}
  IN IF ~slots.isOpen \/ ~NodeCipherIsSealed(slots.cipher) THEN Ok(s, False) ELSE IF isOnce /\ slots.isFed THEN Ok(s, False)
     ELSE IF slots.cipher.mode = "siv" /\ ChunkLen(slots.extra) >= 126 THEN Ok(s, False)
     ELSE IF slots.cipher.mode = "ccm" /\ size < 0 THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("options.plaintextLength required for CCM mode with AAD"))
     ELSE IF slots.cipher.mode = "ccm" /\ size > NodeCipherLimit(slots) THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_MESSAGELEN"), N("Invalid message length"))
     ELSE IF slots.isFed THEN Ok(s, False) ELSE Ok(SetSlots(s, this, [extra |-> ChunkAppend(slots.extra, WebSourceBytes(s, a[1])), size |-> size]), True)
Node_crypto_CipherBase_setAutoPadding(s, this, a) == IF Slots(s, this).isOpen THEN Ok(SetSlots(s, this, [isPadded |-> a = <<>> \/ NodeIsTrue(Arg(a, 1))]), True) ELSE Ok(s, False)
Node_crypto_CipherBase_getAuthTag(s, this, a) == LET slots == Slots(s, this) IN IF slots.isOpen \/ slots.isBack \/ slots.mark # "made" THEN Ok(s, Undefined) ELSE NodeEncoded(s, slots.tag, NodeRaw)
Node_crypto_CipherBase_setAuthTag(s, this, a) ==
  LET slots == Slots(s, this)
      tag == WebSourceBytes(s, a[1])
  IN IF ~slots.isOpen \/ ~NodeCipherIsSealed(slots.cipher) \/ ~slots.isBack \/ slots.mark # "none" \/ (slots.cipher.mode \in {"siv", "gcm-siv"} /\ slots.isFed) THEN Ok(s, False)
     ELSE IF Len(tag) # slots.tagSize THEN NodeThrowTag(s, Len(tag)) ELSE Ok(SetSlots(s, this, [tag |-> tag, mark |-> "given"]), True)
\* What some octets give, as [out, fields], where out is Absent if the cipher refuses them.
NodeCipherFeed(slots, bytes) ==
  LET cipher == slots.cipher
      isOnce == cipher.mode \in NodeOnceModes \/ cipher.isStolen
      once == CASE cipher.isStolen -> NodeSteal(slots, bytes) [] cipher.mode = "xts" -> NodeTweaked(slots, bytes) [] cipher.family = "des" -> NodeWrapDes(slots, bytes) [] cipher.isPadded -> NodeWrapPadded(slots, bytes) [] OTHER -> NodeWrapPlain(slots, bytes)
      covered == NodeCover(slots, bytes)
      blocks == NodeBlocks(slots, bytes)
      sealed == IF cipher.mode = "siv" THEN NodeSiv(slots, bytes) ELSE IF cipher.mode = "gcm-siv" THEN NodeGcmSiv(slots, bytes) ELSE NodeCcm(cipher, slots.keys, slots.iv, NodeExtraOf(slots), bytes, slots.tagSize, slots.isBack)
      isBad == slots.isBack /\ (slots.mark # "given" \/ sealed.tag # slots.tag)
      kept == IF ~slots.isBack THEN covered.out ELSE bytes
      all == FoldLeftSeq(ChunkValues(slots.body)) \o bytes
      whole == Len(all) - (Len(all) % 16)
  IN CASE cipher.mode \in {"siv", "gcm-siv", "ccm"} ->
            (IF slots.isFed \/ (slots.size # Absent /\ cipher.mode = "ccm" /\ slots.size # Len(bytes)) THEN [out |-> Absent, fields |-> [isFed |-> slots.isFed]]
             ELSE [out |-> IF isBad THEN <<>> ELSE sealed.out, fields |-> [isFed |-> TRUE, isBad |-> isBad, tag |-> IF slots.isBack THEN slots.tag ELSE sealed.tag]])
       [] isOnce -> (IF slots.isFed THEN [out |-> Absent, fields |-> [isFed |-> TRUE]] ELSE [out |-> once, fields |-> [isFed |-> once # Absent]])
       [] cipher.mode = "ocb" -> LET done == NodeOcbDone(slots, SubSeq(all, 1, whole)).octets IN [out |-> SubSeq(done, Len(all) - Len(bytes) - ((Len(all) - Len(bytes)) % 16) + 1, whole), fields |-> [isFed |-> TRUE, body |-> ChunkAppend(NoChunks, all)]]
       [] cipher.mode \in {"cbc", "ecb"} -> [out |-> blocks.out, fields |-> [last |-> blocks.last, left |-> blocks.left]]
       [] OTHER -> [out |-> covered.out, fields |-> [last |-> covered.last, left |-> covered.left, isFed |-> slots.isFed \/ bytes # <<>>, body |-> IF NodeCipherIsSealed(cipher) THEN ChunkAppend(slots.body, kept) ELSE slots.body]]
Node_crypto_CipherBase_update(s, this, a) ==
  LET slots == Slots(s, this)
      bytes == NodeOctets(s, a[1], NodeEncodingOf(Arg(a, 2), NodeUtf8))
      fed == NodeCipherFeed(slots, bytes)
      Refuse(state) == NodeThrowSsl(state, Absent, N("Trying to add data in unsupported state"))
  IN IF ~slots.isOpen THEN Refuse(s) ELSE IF Len(bytes) > NodeCipherLimit(slots) THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_MESSAGELEN"), N("Invalid message length"))
     ELSE IF fed.out = Absent THEN Refuse(s) ELSE NodeEncoded(SetSlots(s, this, fed.fields), fed.out, NodeRaw)
\* The end, as [out, tag, error]: "length", "decrypt" or "state" for what went wrong.
NodeCipherEnd(slots) ==
  LET cipher == slots.cipher
      size == NodeBlockSize(cipher)
      rest == Len(slots.left)
      Good(out, tag) == [out |-> out, tag |-> tag, error |-> ""]
      Bad(error) == [out |-> <<>>, tag |-> <<>>, error |-> error]
      Checked(out, tag) == IF ~slots.isBack THEN Good(out, tag) ELSE IF slots.mark = "given" /\ tag = slots.tag THEN Good(out, tag) ELSE Bad("state")
      body == FoldLeftSeq(ChunkValues(slots.body))
      Chain(bytes) == NodeChain(cipher, slots.keys, slots.last, bytes, slots.isBack).out
      plain == Chain(slots.left)
      count == plain[size]
      sealed == NodeOcbDone(slots, body)
      empty == NodeCcm(cipher, slots.keys, slots.iv, NodeExtraOf(slots), <<>>, slots.tagSize, FALSE)
  IN CASE cipher.mode = "ccm" -> (IF slots.isBack THEN (IF slots.isFed /\ ~slots.isBad THEN Good(<<>>, slots.tag) ELSE Bad("state")) ELSE Good(<<>>, IF slots.isFed THEN slots.tag ELSE empty.tag))
       [] cipher.mode \in NodeOnceModes \/ cipher.isStolen -> (IF ~slots.isFed \/ slots.isBad THEN Bad("state") ELSE Good(<<>>, slots.tag))
       [] cipher.mode = "ocb" -> Checked(SubSeq(sealed.octets, Len(body) - (Len(body) % 16) + 1, Len(body)), sealed.tag)
       [] cipher.mode = "gcm" -> Checked(<<>>, NodeGaloisTag(slots, body))
       [] cipher.family = "poly" -> Checked(<<>>, SubSeq(ChaTag(slots.key, slots.iv, NodeExtraOf(slots), body), 1, slots.tagSize))
       [] cipher.mode \notin {"cbc", "ecb"} -> Good(<<>>, <<>>)
       [] ~slots.isPadded -> (IF rest # 0 THEN Bad("length") ELSE Good(<<>>, <<>>))
       [] ~slots.isBack -> Good(Chain(slots.left \o Repeat(size - rest, size - rest)), <<>>)
       [] rest # size -> Bad("length")
       [] count \notin 1..size -> Bad("decrypt")
       [] \E i \in (size - count + 1)..size : plain[i] # count -> Bad("decrypt")
       [] OTHER -> Good(SubSeq(plain, 1, size - count), <<>>)
Node_crypto_CipherBase_final(s, this, a) ==
  LET slots == Slots(s, this)
      done == NodeCipherEnd(slots)
      s1 == SetSlots(s, this, [isOpen |-> FALSE, tag |-> done.tag, mark |-> IF NodeCipherIsSealed(slots.cipher) /\ ~slots.isBack THEN "made" ELSE slots.mark])
  IN IF ~slots.isOpen THEN NodeThrow(s, "Error", N("ERR_CRYPTO_INVALID_STATE"), N("Invalid state"))
     ELSE CASE done.error = "" -> NodeEncoded(s1, done.out, NodeRaw)
            [] done.error = "length" -> NodeThrowCipher(s1, NodeSsl(N("1C80006B"), N("Provider routines"), <<>>, N("wrong final block length")))
            [] done.error = "decrypt" -> NodeThrowCipher(s1, NodeSsl(N("1C800064"), N("Provider routines"), <<>>, N("bad decrypt")))
            [] OTHER -> NodeThrowSsl(s1, Absent, IF NodeCipherIsSealed(slots.cipher) THEN N("Unsupported state or unable to authenticate data") ELSE N("Unsupported state"))

\* The jobs of the web's ciphers. Their work is a cipher's one run over all the octets, with the tag at the end.
NodeJobRefuse(s, number, library, short, reason, isUpdate) ==
  LET ssl == NodeSsl(number, library, short, reason) IN NodeJobDidFail(s, NodeFault(ssl.text, ssl, IF isUpdate THEN <<N("error:030000BD:digital envelope routines::update error")>> ELSE <<>>))
NodeWorkCipher(s, work) ==
  LET mode == work.mode
      size == Len(work.data)
      isBack == work.isBack
      isSealed == mode \in {"gcm", "ocb", "poly"}
      from == IF isBack /\ isSealed THEN size - work.tagSize ELSE size
      data == SubSeq(work.data, 1, from)
      tag == SubSeq(work.data, from + 1, size)
      keys == CipherKeys(work.key)
      start == GaloisStart(work.key, work.iv)
      ocb == OcbRun(work.key, work.iv, work.extra, data, 8 * work.tagSize, isBack)
      covered == CASE mode = "gcm" -> GaloisCover(start, data) [] mode = "poly" -> ChaCover(work.key, work.iv, data) [] OTHER -> ocb.octets
      hidden == IF isBack THEN data ELSE covered
      sum == CASE mode = "gcm" -> GaloisTag(start, work.extra, hidden, work.tagSize) [] mode = "poly" -> ChaTag(work.key, work.iv, work.extra, hidden) [] OTHER -> ocb.tag
      blocks == (size + 15) \div 16
      plain == NodeChain([family |-> "aes", mode |-> "cbc"], keys, SubSeq(work.iv, 1, 16), data, TRUE).out
      pad == plain[size]
      rest == 16 - (size % 16)
      unwrapped == UnwrapKey(work.key, data)
      Failed == NodeJobDidFail(s, NodeFault(N("Cipher job failed"), Absent, <<>>))
      Refuse(number, reason, isUpdate) == NodeJobRefuse(s, number, N("Provider routines"), <<>>, reason, isUpdate)
  IN CASE mode = "poly" /\ Len(work.key) # 32 -> NodeJobDidFail(s, NodeFault(N("Invalid key type"), Absent, <<>>))
       [] mode \notin {"ctr", "poly"} /\ Len(work.key) # work.keySize /\ (mode # "kw" \/ size >= (IF isBack THEN 24 ELSE 16)) -> NodeJobRefuse(s, N("03000082"), N("digital envelope routines"), N("EVP_"), N("invalid key length"), FALSE)
       [] mode = "gcm" /\ Len(work.iv) > 128 -> Refuse(N("1C80006D"), N("invalid iv length"), FALSE)
       [] mode = "gcm" /\ work.tagSize \notin 1..16 -> Refuse(N("1C80006E"), N("invalid tag"), FALSE)
       [] mode = "ocb" /\ work.tagSize > 16 -> Refuse(N("1C800076"), N("invalid tag length"), FALSE)
       [] isSealed /\ (from < 0 \/ work.tagSize = 0) -> Failed
       [] isSealed -> (IF ~isBack THEN NodeJobDidBytes(s, covered \o sum) ELSE IF sum = tag THEN NodeJobDidBytes(s, covered) ELSE Failed)
       [] mode = "ctr" -> (IF work.tagSize < 30 /\ blocks > 2 ^ work.tagSize THEN Failed ELSE NodeJobDidBytes(s, CipherCounter(CipherKeys(SubSeq(work.key, 1, work.keySize)), work.iv, work.tagSize, data)))
       [] mode = "kw" -> (IF size < (IF isBack THEN 24 ELSE 16) THEN Failed ELSE IF size % 8 # 0 THEN Refuse(N("1C8000E6"), N("invalid input length"), TRUE)
                          ELSE IF ~isBack THEN NodeJobDidBytes(s, WrapKey(work.key, data)) ELSE IF unwrapped = Empty THEN Refuse(N("1C800066"), N("cipher operation failed"), TRUE) ELSE NodeJobDidBytes(s, unwrapped))
       [] ~isBack -> NodeJobDidBytes(s, NodeChain([family |-> "aes", mode |-> "cbc"], keys, SubSeq(work.iv, 1, 16), data \o Repeat(rest, rest), FALSE).out)
       [] size = 0 \/ size % 16 # 0 -> Refuse(N("1C80006B"), N("wrong final block length"), FALSE)
       [] pad \notin 1..16 -> Refuse(N("1C800064"), N("bad decrypt"), FALSE)
       [] \E i \in (size - pad + 1)..size : plain[i] # pad -> Refuse(N("1C800064"), N("bad decrypt"), FALSE)
       [] OTHER -> NodeJobDidBytes(s, SubSeq(plain, 1, size - pad))
NodeCipherWork(s, a, mode, keySize, iv, tagSize, extra) ==
  [kind |-> "cipher", isBack |-> NodeInt(a[2]) = 1, mode |-> mode, key |-> Slots(s, a[3]).secret, keySize |-> keySize, data |-> WebSourceBytes(s, a[4]), iv |-> iv, tagSize |-> tagSize, extra |-> IF WebIsSource(s, extra) THEN WebSourceBytes(s, extra) ELSE <<>>]
NodeBases_crypto_AESCipherJob == <<"CryptoJob", "Async">>
Node_crypto_AESCipherJob_new(s, nt, a) ==
  LET variant == NodeInt(a[5])
      mode == <<"ctr", "cbc", "gcm", "kw", "ocb">>[(variant \div 3) + 1]
      iv == IF mode = "kw" THEN <<>> ELSE WebSourceBytes(s, a[6])
      size == Arg(a, 7)
      isCount == IF IsNumber(size) THEN NumLess(NumNeg(OneNum), size.value) /\ NumLess(size.value, NumFromInt(129)) ELSE FALSE
      isIvGood == CASE mode = "kw" -> TRUE [] mode = "gcm" -> iv # <<>> [] mode = "ocb" -> Len(iv) \in 1..15 [] OTHER -> Len(iv) >= 16
      isCounter == isCount /\ Len(iv) = 16
  IN IF mode = "ctr" /\ ~isCounter THEN NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_COUNTER"), N("Invalid counter")) ELSE IF mode = "ctr" /\ NodeInt(size) = 0 THEN NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_COUNTER"), N("Invalid counter"))
     ELSE IF mode \in {"gcm", "ocb"} /\ ~isCount THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_TAG_LENGTH"), N("Invalid taglength"))
     ELSE IF ~isIvGood THEN NodeThrowIv(s)
     ELSE NodeJob(s, nt, N("CIPHERREQUEST"), a, NodeCipherWork(s, a, mode, 16 + 8 * (variant % 3), iv, IF mode \in {"ctr", "gcm", "ocb"} THEN NodeInt(size) ELSE 0, Arg(a, 8)))
NodeBases_crypto_ChaCha20Poly1305CipherJob == <<"CryptoJob", "Async">>
Node_crypto_ChaCha20Poly1305CipherJob_new(s, nt, a) ==
  LET iv == WebSourceBytes(s, a[5]) IN IF Len(iv) # 12 THEN NodeThrowIv(s) ELSE NodeJob(s, nt, N("CIPHERREQUEST"), a, NodeCipherWork(s, a, "poly", 32, iv, 16, Arg(a, 6)))
