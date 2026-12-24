\* Encryption with RSA (PublicKeyCipher in crypto_cipher.cc and crypto_rsa.cc). Its paddings are 1 for PKCS #1, 3 for none and 4 for OAEP.
NodeSslRsa(number, reason) == NodeSsl(number, N("rsa routines"), N("RSA_"), reason)
NodeRsaLarge == NodeSslRsa(N("0200006E"), N("data too large for key size"))
NodeRsaSmall == NodeSslRsa(N("0200007A"), N("data too small for key size"))
NodeRsaOver == NodeSslRsa(N("02000084"), N("data too large for modulus"))
NodeRsaLong == NodeSslRsa(N("0200006C"), N("data greater than mod len"))
NodeRsaPadding == NodeSslRsa(N("02000076"), N("unknown padding type"))
NodeRsaKind == NodeSslProvider(N("1C8000B2"), N("operation not supported for this keytype"))
NodeRsaOuter == <<N("error:030000EA:digital envelope routines::provider signature failure"), N("error:1C880004:Provider routines::RSA lib")>>
NodeRsaDid(s, octets) == NodeSigned(s, octets)
NodeRsaRefused(s, ssl) == NodeUnsigned(s, ssl, <<>>)
\* Octets that aren't 0.
NodeRandomFull(s, count) == LET random == CryptoRandom(s, count) IN [s |-> random.s, v |-> [i \in 1..count |-> IF random.v[i] = 0 THEN 1 ELSE random.v[i]]]
NodeRsaHide(s, key, octets, padding, hash, mask, label) ==
  LET size == BigSize(key.n)
      count == DigestSizes[hash][2]
      free == size - Len(octets) - 3
      filler == NodeRandomFull(s, free)
      seed == CryptoRandom(s, count)
      Whole(state, encoded) == LET number == BigFrom(encoded) IN IF ~BigLess(number, key.n) THEN NodeRsaRefused(s, NodeRsaOver) ELSE NodeRsaDid(state, BigTo(RsaPublic(key, number), size))
  IN CASE padding = 1 -> (IF free < 8 THEN NodeRsaRefused(s, NodeRsaLarge) ELSE Whole(filler.s, <<0, 2>> \o filler.v \o <<0>> \o octets))
       [] padding = 3 -> (IF Len(octets) > size THEN NodeRsaRefused(s, NodeRsaLarge) ELSE IF Len(octets) < size THEN NodeRsaRefused(s, NodeRsaSmall) ELSE Whole(s, octets))
       [] hash \in NodeDigestLong \/ mask \in NodeDigestLong -> NodeRsaRefused(s, NodeSslRsa(N("020000B5"), N("invalid length")))
       [] Len(octets) > size - 2 * count - 2 -> NodeRsaRefused(s, NodeRsaLarge)
       [] OTHER -> Whole(seed.s, RsaHiddenBy(hash, mask, octets, label, seed.v, size))
\* What decryption gives for bad PKCS #1 padding: octets that only the key and the cipher decide (ossl_rsa_padding_check_PKCS1_type_2).
NodeRsaStream(secret, label, count) == SubSeq(CipherJoined([i \in 1..((count + 31) \div 32) |-> MacOf("SHA-256", secret, <<(i - 1) \div 256, (i - 1) % 256>> \o label \o <<(8 * count) \div 256, (8 * count) % 256>>)]), 1, count)
NodeRsaInvented(key, octets, size) ==
  LET secret == MacOf("SHA-256", DigestOf("SHA-256", BigTo(key.d, size)), octets)
      lengths == NodeRsaStream(secret, N("length"), 256)
      most == size - 10
      mask == 2 ^ BNIntBitLength(most)
      Take(length, i) == LET one == (256 * lengths[2 * i - 1] + lengths[2 * i]) % mask IN IF one < most THEN one ELSE length
      count == WebFold(Take, 0, [i \in 1..128 |-> i])
  IN SubSeq(NodeRsaStream(secret, N("message"), size), size - count + 1, size)
NodeRsaShow(s, key, octets, padding, hash, mask, label) ==
  LET size == BigSize(key.n)
      number == BigFrom(octets)
      whole == BigTo(NodeRsaSecret(key, number), size)
      mark == WebFirstOf(whole, {0}, 3)
      isGood == whole[1] = 0 /\ whole[2] = 2 /\ mark \in 11..size
      shown == RsaShownBy(hash, mask, whole, label)
      stack == IF padding = 4 THEN <<N("error:1C8000A2:Provider routines::failed to decrypt")>> ELSE <<>>
  IN CASE Len(octets) > size -> NodeUnsigned(s, NodeRsaLong, stack)
       [] ~BigLess(number, key.n) -> NodeUnsigned(s, NodeRsaOver, stack)
       [] padding = 1 -> NodeRsaDid(s, IF isGood THEN SubSeq(whole, mark + 1, size) ELSE NodeRsaInvented(key, Repeat(0, size - Len(octets)) \o octets, size))
       [] padding = 3 -> NodeRsaDid(s, whole)
       [] hash \in NodeDigestLong \/ mask \in NodeDigestLong -> NodeRsaRefused(s, NodeSslRsa(N("020000B5"), N("invalid length")))
       [] OTHER -> (IF shown = Empty THEN NodeRsaRefused(s, NodeSslRsa(N("02000079"), N("oaep decoding error"))) ELSE NodeRsaDid(s, shown))
\* A signature of some octets as they are, and the octets of one.
NodeRsaSeal(s, key, octets, padding) ==
  LET size == BigSize(key.n)
      free == size - Len(octets) - 3
      encoded == IF padding = 1 THEN <<0, 1>> \o Repeat(255, free) \o <<0>> \o octets ELSE octets
      Refuse(ssl) == NodeUnsigned(s, ssl, NodeRsaOuter)
  IN IF (padding = 1 /\ free < 8) \/ Len(octets) > size THEN Refuse(NodeRsaLarge) ELSE IF Len(encoded) < size THEN Refuse(NodeRsaSmall)
     ELSE IF ~BigLess(BigFrom(encoded), key.n) THEN Refuse(NodeRsaOver) ELSE NodeRsaDid(s, BigTo(NodeRsaSecret(key, BigFrom(encoded)), size))
NodeRsaOpen(s, key, octets, padding) ==
  LET size == BigSize(key.n)
      number == BigFrom(octets)
      whole == BigTo(RsaPublic(key, number), size)
      mark == WebFirstOf(whole, 0..254, 3)
      Refuse(ssl) == NodeUnsigned(s, ssl, NodeRsaOuter)
      Bad(id, reason) == NodeUnsigned(s, NodeSslRsa(id, reason), Append(NodeRsaOuter, N("error:02000072:rsa routines::padding check failed")))
  IN CASE Len(octets) > size -> Refuse(NodeRsaLong)
       [] ~BigLess(number, key.n) -> Refuse(NodeRsaOver)
       [] padding = 3 -> NodeRsaDid(s, whole)
       [] whole[1] # 0 -> Bad(N("0200008A"), N("invalid padding"))
       [] whole[2] # 1 -> Bad(N("0200006A"), N("block type is not 01"))
       [] mark > size -> Bad(N("02000071"), N("null before block missing"))
       [] whole[mark] # 0 -> Bad(N("02000066"), N("bad fixed header decrypt"))
       [] mark < 11 -> Bad(N("02000067"), N("bad pad byte count"))
       [] OTHER -> NodeRsaDid(s, SubSeq(whole, mark + 1, size))
\* Why a key or a padding can't do it, or Absent.
NodeCipherLack(key, padding, isBack) ==
  CASE key.name = "RSA-PSS" -> NodeRsaKind
    [] key.name = "SM2" -> NodeSslNone
    [] key.name # "RSA" -> NodeSslKeyKind
    [] padding = 6 -> NodeSslNone
    [] padding = 7 /\ isBack -> NodeSslProvider(N("1C8000A1"), N("bad tls client version"))
    [] padding \notin {1, 3, 4} -> NodeRsaPadding
    [] OTHER -> Absent
NodeSealLack(key, padding, isBack) ==
  CASE key.name = "RSA-PSS" -> (IF isBack THEN NodeRsaKind ELSE NodeSslPadding)
    [] NodeKeyIsPaired(key.name) -> (IF isBack THEN NodeSslEvp(N("030000ED"), N("provider signature not supported")) ELSE NodeSslNone)
    [] key.name # "RSA" -> NodeSslKeyKind
    [] padding = 5 -> NodeSslProvider(N("1C8000AA"), N("invalid x931 digest"))
    [] padding = 6 /\ ~isBack -> NodeSslProvider(N("1C8000A6"), N("invalid digest length"))
    [] padding \notin {1, 3} -> NodeSslPadding
    [] OTHER -> Absent
NodeRsaCall(s, a, isSealed, isBack) ==
  LET took == NodeTakeKey(s, a, 1, FALSE)
      octets == WebSourceBytes(s, a[6])
      padding == NodeInt(a[7])
      hash == IF IsString(Arg(a, 8)) THEN NodeDigestNamed(a[8].value) ELSE "SHA-1"
      label == IF IsObject(Arg(a, 9)) THEN WebSourceBytes(s, a[9]) ELSE <<>>
      mask == IF IsString(Arg(a, 10)) THEN NodeDigestNamed(a[10].value) ELSE hash
      own == IF isSealed THEN NodeSealLack(took.key, padding, isBack) ELSE NodeCipherLack(took.key, padding, isBack)
      isOld == ~isSealed /\ padding = 4 /\ (hash = "legacy" \/ mask = "legacy")
      stack == IF isSealed /\ ~isBack /\ padding = 6 /\ took.key.name = "RSA" THEN <<NodeRsaOuter[1]>> ELSE <<>>
      did == CASE isSealed /\ isBack -> NodeRsaOpen(took.s, took.key, octets, padding)
               [] isSealed -> NodeRsaSeal(took.s, took.key, octets, padding)
               [] isBack -> NodeRsaShow(took.s, took.key, octets, padding, hash, mask, label)
               [] OTHER -> NodeRsaHide(took.s, took.key, octets, padding, hash, mask, label)
  IN IF took.r # Absent THEN took.r ELSE IF NodeIsFips(s) THEN NodeThrowSsl(took.s, NodeSslKeyKind, <<>>) ELSE IF hash = "" \/ mask = "" THEN NodeThrow(took.s, "Error", N("ERR_OSSL_EVP_INVALID_DIGEST"), N("Invalid digest used"))
     ELSE IF own # Absent THEN NodeThrowFault(took.s, NodeFault(own.text, IF own = NodeSslNone THEN Absent ELSE own, stack)) ELSE IF isOld THEN NodeThrowSsl(took.s, NodeSslUnsupported, <<>>)
     ELSE IF did.octets = Empty THEN NodeThrowFault(did.s, NodeFault(did.ssl.text, did.ssl, did.stack)) ELSE NodeEncoded(did.s, did.octets, NodeRaw)
Node_crypto_publicEncrypt(s, this, a) == NodeRsaCall(s, a, FALSE, FALSE)
Node_crypto_privateDecrypt(s, this, a) == NodeRsaCall(s, a, FALSE, TRUE)
Node_crypto_privateEncrypt(s, this, a) == NodeRsaCall(s, a, TRUE, FALSE)
Node_crypto_publicDecrypt(s, this, a) == NodeRsaCall(s, a, TRUE, TRUE)
NodeBases_crypto_RSACipherJob == <<"CryptoJob", "Async">>
Node_crypto_RSACipherJob_new(s, nt, a) ==
  LET hash == NodeDigestNamed(a[6].value) IN
  IF hash = "" THEN NodeThrowDigest(s, a[6].value)
  ELSE NodeJob(s, nt, N("CIPHERREQUEST"), a, [kind |-> "rsa", isBack |-> NodeInt(a[2]) = 1, key |-> Slots(s, a[3]).key, data |-> WebSourceBytes(s, a[4]), hash |-> hash, label |-> IF IsObject(Arg(a, 7)) THEN WebSourceBytes(s, a[7]) ELSE <<>>])
NodeWorkRsa(s, work) ==
  LET did == IF work.isBack THEN NodeRsaShow(s, work.key, work.data, 4, work.hash, work.hash, work.label) ELSE NodeRsaHide(s, work.key, work.data, 4, work.hash, work.hash, work.label)
  IN IF did.octets = Empty THEN NodeJobDidFail(did.s, NodeFault(did.ssl.text, did.ssl, did.stack)) ELSE NodeJobDidBytes(did.s, did.octets)
