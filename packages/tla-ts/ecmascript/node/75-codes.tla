\* Message authentication codes (crypto_mac.cc): HMAC, CMAC (RFC 4493), GMAC, KMAC, Poly1305, SipHash and keyed BLAKE2.
\* A code's names, whose numbers are for the program that asks for one by its identifier.
NodeMacNames ==
  <<<<"blake2bmac", N("BLAKE2BMAC")>>, <<"blake2bmac", N("1.3.6.1.4.1.1722.12.2.1")>>, <<"blake2smac", N("BLAKE2SMAC")>>, <<"blake2smac", N("1.3.6.1.4.1.1722.12.2.2")>>, <<"cmac", N("CMAC")>>,
    <<"gmac", N("GMAC")>>, <<"gmac", N("1.0.9797.3.4")>>, <<"hmac", N("HMAC")>>, <<"kmac128", N("KMAC128")>>, <<"kmac128", N("KMAC-128")>>, <<"kmac128", N("2.16.840.1.101.3.4.2.19")>>,
    <<"kmac256", N("KMAC256")>>, <<"kmac256", N("KMAC-256")>>, <<"kmac256", N("2.16.840.1.101.3.4.2.20")>>, <<"poly1305", N("POLY1305")>>, <<"siphash", N("SIPHASH")>>>>
NodeMacNamed(units) == LET found == SelectSeq(NodeMacNames, LAMBDA row : row[2] = WebUpper(units)) IN IF found = <<>> THEN "" ELSE found[1][1]
\* The options that a code takes, by their place among the arguments.
NodeMacTakes(name) ==
  CASE name = "hmac" -> {5} [] name = "cmac" -> {6} [] name = "gmac" -> {6, 7} [] name \in {"kmac128", "kmac256"} -> {8, 10} [] name = "siphash" -> {10}
    [] name = "poly1305" -> {} [] OTHER -> {8, 9, 10}
NodeMacOptions == <<<<>>, <<>>, <<>>, <<>>, N("digest"), N("cipher"), N("iv"), N("customization"), N("salt"), N("outputLength")>>

\* CMAC, which changes the last block with a key of its own.
NodeCodeTwice(block) ==
  LET size == Len(block)
      moved == [i \in 1..size |-> ((2 * block[i]) % 256) + (IF i < size THEN block[i + 1] \div 128 ELSE 0)]
  IN WebWhole(IF block[1] < 128 THEN moved ELSE [moved EXCEPT ![size] = BitwiseInt("xor", @, IF size = 16 THEN 135 ELSE 27)])
NodeCipherMac(cipher, key, octets) ==
  LET keys == NodeBlockKeys(cipher, key)
      size == NodeBlockSize(cipher)
      whole == IF octets = <<>> THEN 0 ELSE size * ((Len(octets) - 1) \div size)
      rest == SubSeq(octets, whole + 1, Len(octets))
      own == NodeCodeTwice(NodeBlockTurned(cipher, keys, Repeat(0, size), FALSE))
      last == IF Len(rest) = size THEN DigestXor(rest, own) ELSE DigestXor(rest \o <<128>> \o Repeat(0, size - 1 - Len(rest)), NodeCodeTwice(own))
  IN NodeChain(cipher, keys, Repeat(0, size), SubSeq(octets, 1, whole) \o last, FALSE).last

\* SipHash-2-4, whose words are four halves.
NodeSipTurn(v, i) ==
  LET Turned(word, count) == WebWhole(DigestShift(word, 64 - count, TRUE))
      Sum(one, other) == WebWhole(DigestSum(<<one, other>>))
      Xor(one, other) == WebWhole(DigestXor(one, other))
      a == Sum(v[1], v[2])
      b == Xor(Turned(v[2], 13), a)
      c == Sum(v[3], v[4])
      d == Xor(Turned(v[4], 16), c)
      nextA == Sum(Turned(a, 32), d)
      nextC == Sum(c, b)
  IN <<nextA, Xor(Turned(b, 17), nextC), Turned(nextC, 32), Xor(Turned(d, 21), nextA)>>
NodeSipTurns(v, count) == WebFold(NodeSipTurn, v, [i \in 1..count |-> i])
NodeSipMark(v, at, octet) == [v EXCEPT ![at] = WebWhole(DigestXor(@, <<0, 0, 0, octet>>))]
NodeSipOf(key, octets, size) ==
  LET count == Len(octets) \div 8
      filled == octets \o Repeat(0, 7 - (Len(octets) % 8)) \o <<Len(octets) % 256>>
      keys == <<SpongeLane(key, 1), SpongeLane(key, 9)>>
      words == DigestWords(DigestWords(N("somepseudorandomlygeneratedbytes"), 2, 1, 2), 4, 1, 4)
      Half(i, j) == LET pair == words[i][j] IN 256 * pair[1] + pair[2]
      start == [i \in 1..4 |-> WebWhole(DigestXor(keys[2 - (i % 2)], [j \in 1..4 |-> Half(i, j)]))]
      Step(v, i) == LET word == SpongeLane(filled, 8 * i - 7)
                        turned == NodeSipTurns([v EXCEPT ![4] = WebWhole(DigestXor(@, word))], 2)
                    IN [turned EXCEPT ![1] = WebWhole(DigestXor(@, word))]
      read == WebFold(Step, IF size = 16 THEN NodeSipMark(start, 2, 238) ELSE start, [i \in 1..(count + 1) |-> i])
      one == NodeSipTurns(NodeSipMark(read, 3, IF size = 16 THEN 238 ELSE 255), 4)
      other == NodeSipTurns(NodeSipMark(one, 2, 221), 4)
      Out(v) == SpongeLanes(<<WebWhole(DigestXor(DigestXor(v[1], v[2]), DigestXor(v[3], v[4])))>>, 8)
  IN IF size = 8 THEN Out(one) ELSE Out(one) \o Out(other)

\* Keyed BLAKE2, whose first block is the key.
NodeBlakeMac(isLong, key, octets, salt, custom, size) ==
  LET mark == IF isLong THEN 16 ELSE 8
      Filled(part, count) == part \o Repeat(0, count - Len(part))
      asked == <<size, Len(key), 1, 1>> \o Repeat(0, 2 * mark - 4) \o Filled(salt, mark) \o Filled(custom, mark)
      all == Filled(key, 8 * mark) \o octets
  IN IF isLong THEN BlakeFrom(all, size, asked) ELSE NodeBlakeFrom(all, size, asked)

NodeMacOf(mac, octets) ==
  CASE mac.name = "hmac" -> MacOf(mac.digest, mac.key, octets)
    [] mac.name = "cmac" -> NodeCipherMac(mac.cipher, mac.key, octets)
    [] mac.name = "gmac" -> GaloisTag(GaloisStart(mac.key, mac.iv), octets, <<>>, 16)
    [] mac.name = "poly1305" -> PolyTag(mac.key, octets)
    [] mac.name = "siphash" -> NodeSipOf(mac.key, octets, mac.size)
    [] mac.name \in {"kmac128", "kmac256"} -> (IF mac.size = 0 THEN <<>> ELSE SpongeMac(IF mac.name = "kmac128" THEN "KMAC128" ELSE "KMAC256", mac.key, 8 * Len(mac.key), octets, mac.custom, 8 * mac.size))
    [] OTHER -> NodeBlakeMac(mac.name = "blake2bmac", mac.key, octets, mac.salt, mac.custom, mac.size)

NodeSslKeyLength == NodeSslProvider(N("1C800069"), N("invalid key length"))
NodeSslMode == NodeSslProvider(N("1C80007D"), N("invalid mode"))
\* Why a code can't start: an OpenSSL error, <<>> where there is none, or Absent.
NodeMacLack(mac) ==
  LET isLong == mac.name = "blake2bmac"
      isSponge == mac.name \in {"kmac128", "kmac256"}
      most == IF isSponge THEN 512 ELSE IF isLong THEN 64 ELSE 32
      mark == IF isSponge THEN 512 ELSE IF isLong THEN 16 ELSE 8
  IN CASE mac.name = "hmac" -> (IF mac.digest \in {"", "legacy"} THEN NodeSslUnsupported ELSE IF mac.digest \in NodeDigestLong THEN <<>> ELSE Absent)
       [] mac.name = "cmac" -> (IF mac.cipher = Absent THEN NodeSslUnsupported ELSE IF mac.cipher.mode # "cbc" THEN NodeSslMode
                                ELSE IF Len(mac.key) # mac.cipher.keyLength THEN NodeSslEvp(N("03000082"), N("invalid key length")) ELSE Absent)
       [] mac.name = "gmac" -> (IF mac.cipher = Absent THEN NodeSslUnsupported ELSE IF mac.cipher.mode # "gcm" THEN NodeSslMode ELSE IF Len(mac.key) # mac.cipher.keyLength THEN NodeSslKeyLength ELSE Absent)
       [] mac.name = "poly1305" -> (IF Len(mac.key) # 32 THEN NodeSslKeyLength ELSE Absent)
       [] mac.name = "siphash" -> (IF Len(mac.key) # 16 \/ mac.size \notin {0, 8, 16} THEN <<>> ELSE Absent)
       [] ~isSponge /\ mac.size \notin 1..most -> NodeSslProvider(N("1C800071"), N("not xof or invalid length"))
       [] Len(mac.custom) > mark -> NodeSslProvider(N("1C80006F"), N("invalid custom length"))
       [] Len(mac.salt) > mark -> NodeSslProvider(N("1C800070"), N("invalid salt length"))
       [] Len(mac.key) \notin (IF isSponge THEN 4 ELSE 1)..most -> NodeSslKeyLength
       [] OTHER -> Absent
NodeMacDefault(name) == CASE name \in {"siphash"} -> 16 [] name \in {"kmac128", "blake2smac"} -> 32 [] name \in {"kmac256", "blake2bmac"} -> 64 [] OTHER -> 0
Node_crypto_Mac_new(s, nt, a) ==
  LET name == IF NodeIsFips(s) THEN "" ELSE NodeMacNamed(a[1].value)
      given == {i \in 5..10 : NodeIsGiven(a, i)}
      extra == given \ NodeMacTakes(name)
      first == CHOOSE i \in extra : \A j \in extra : i <= j
      Octets(i) == IF i \in given THEN WebSourceBytes(s, a[i]) ELSE <<>>
      mac == [name |-> name, key |-> NodeSecretOf(s, a[4]),
              \* OpenSSL's providers don't know the names that pair a digest with RSA.
              digest |-> IF 5 \notin given THEN "" ELSE IF FetchFind(WebUpper(a[5].value), N("RSA"), 1) # 0 THEN "" ELSE NodeDigestNamed(a[5].value),
              cipher |-> IF 6 \in given THEN NodeCipherNamed(a[6]) ELSE Absent, iv |-> Octets(7), custom |-> Octets(8), salt |-> Octets(9), size |-> IF 10 \in given THEN NodeUintNat(a[10]) ELSE <<>>]
      sized == [mac EXCEPT !.size = IF 10 \in given THEN (IF BNBitLength(@) > 30 THEN 1073741824 ELSE BNToInt(@)) ELSE NodeMacDefault(name)]
      lack == NodeMacLack(sized)
      Refuse(text) == NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("The property 'options.") \o text)
  IN IF name = "" THEN NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_MAC"), N("Invalid MAC: ") \o a[1].value)
     ELSE IF name = "hmac" /\ 5 \notin given THEN Refuse(N("digest' is required for HMAC")) ELSE IF name = "cmac" /\ 6 \notin given THEN Refuse(N("cipher' is required for CMAC"))
     ELSE IF name = "gmac" /\ 6 \notin given THEN Refuse(N("cipher' is required for GMAC")) ELSE IF name = "gmac" /\ mac.iv = <<>> THEN Refuse(N("iv' must be non-empty for GMAC"))
     ELSE IF extra # {} THEN Refuse(NodeMacOptions[first] \o N("' is not supported by MAC ") \o a[1].value)
     ELSE IF lack = <<>> THEN NodeThrowFailed(s, N("Failed to initialize MAC")) ELSE IF lack # Absent THEN NodeThrowSsl(s, lack, <<>>)
     ELSE IF name = "siphash" /\ sized.size = 0 THEN Refuse(N("outputLength' was not honored by MAC ") \o a[1].value)
     ELSE IF name \in {"cmac", "gmac"} /\ sized.cipher.family = "other" THEN NodeStop(N("crypto"), "cipher " \o WebText(sized.cipher.name))
     ELSE OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [mac |-> sized, pieces |-> NoChunks])
Node_crypto_Mac_update(s, this, a) == IF Slots(s, this).mac = Absent THEN Ok(s, False) ELSE NodeAddPiece(s, this, a)
Node_crypto_Mac_final(s, this, a) ==
  LET mac == Slots(s, this).mac IN
  IF mac = Absent THEN NodeThrowFailed(s, N("MAC context is not initialized"))
  ELSE NodeEncoded(SetSlots(s, this, [mac |-> Absent, pieces |-> NoChunks]), NodeMacOf(mac, NodePieces(s, this)), NodeEncodingOf(Arg(a, 1), NodeRaw))
