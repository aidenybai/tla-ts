\* Agreements on a secret: Diffie-Hellman (crypto_dh.cc), ECDH (crypto_ec.cc) and encapsulation (crypto_kem.cc).
NodeTrimmed(number) == BigTo(number, BigSize(number))
\* The octets that two keys agree on, or an OpenSSL error.
NodeAgree(key, peer) ==
  LET Did(octets) == [octets |-> octets, ssl |-> Absent]
      Refuse(number, reason) == [octets |-> Empty, ssl |-> NodeSslProvider(number, reason)]
      differs == Refuse(N("1C8000CB"), N("mismatching domain parameters"))
      failed == Refuse(N("1C8000A4"), N("failed during derivation"))
      curve == NodeCurveOf(key.curve)
      shared == LadderTimes(key.name, key.secret, peer.public)
  IN CASE key.name # peer.name -> [octets |-> Empty, ssl |-> NodeSslKeyKind]
       [] key.name = "EC" -> (IF key.curve # peer.curve THEN differs ELSE Did(BigTo(CurvePlain(curve, CurveTimes(curve, key.d, NodeCurvePoint(peer))).x, curve.size)))
       [] key.name = "DH" -> (IF SubSeq(key.params, 1, 2) # SubSeq(peer.params, 1, 2) THEN differs ELSE Did(BigTo(BigPower(peer.y, key.x, key.params[1]), BigSize(key.params[1]))))
       [] key.name \in {"X25519", "X448"} -> (IF \A i \in DOMAIN shared : shared[i] = 0 THEN failed ELSE Did(shared))
       [] OTHER -> [octets |-> Empty, ssl |-> NodeSslKeyKind]
NodeBases_crypto_DHBitsJob == <<"CryptoJob", "Async">>
Node_crypto_DHBitsJob_new(s, nt, a) ==
  LET peer == NodeTakeKey(s, a, 2, FALSE)
      own == NodeTakeKey(peer.s, a, 7, TRUE)
  IN IF peer.r # Absent THEN peer.r ELSE IF own.r # Absent THEN own.r ELSE NodeJob(own.s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "agree", key |-> own.key, peer |-> peer.key])
NodeWorkAgree(s, work) == LET did == NodeAgree(work.key, work.peer) IN IF did.ssl # Absent THEN NodeJobDidFail(s, NodeSslFault(did.ssl)) ELSE NodeJobDidBytes(s, did.octets)

\* The classes DiffieHellman and DiffieHellmanGroup, whose keys are Absent until the program makes or sets them.
NodeBases_crypto_DiffieHellman == <<"Exchange">>
NodeBases_crypto_DiffieHellmanGroup == <<"Exchange">>
NodeNewExchange(s, nt, prime, generator, isGroup) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [prime |-> prime, generator |-> generator, isGroup |-> isGroup, public |-> Absent, private |-> Absent])
      check == NodeFunction(made.s, <<"WebNodeHidden", "verifyError">>, EmptyStr, 0)
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetO(check.s, Val(made), PutProp(O(check.s, Val(made)), SV("verifyError"), AccessorDesc(check.v, Undefined, TRUE, FALSE))), Val(made))
Node_crypto_DiffieHellmanGroup_new(s, nt, a) ==
  LET group == NodeGroupOf(a[1].value) IN
  IF ~IsString(Arg(a, 1)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("Group name must be a string")) ELSE IF group = Empty THEN NodeThrowGroup(s) ELSE NodeNewExchange(s, nt, group, <<2>>, TRUE)
Node_crypto_DiffieHellman_new(s, nt, a) ==
  LET isMade == IsNumber(a[1])
      isGiven == IsNumber(a[2])
      isLow == IF isGiven THEN NodeInt(a[2]) < 2 ELSE FALSE
      prime == BigFrom(WebSourceBytes(s, a[1]))
      generator == IF isGiven THEN BNFromInt(NodeInt(a[2])) ELSE BigFrom(WebSourceBytes(s, a[2]))
      made == NodeMakeGroup(s, NodeInt(a[1]), generator)
  IN IF isMade /\ NodeInt(a[1]) < 2 THEN NodeThrowSsl(s, NodeSslSmallGroup, <<>>)
     ELSE IF isMade /\ ~isGiven THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("Second argument must be an int32"))
     ELSE IF isLow \/ BigLess(generator, <<2>>) THEN NodeThrowSsl(s, NodeSslGenerator, <<>>)
     ELSE IF (isMade /\ NodeInt(a[1]) < 512) \/ NodeIsFips(s) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("Invalid DH parameters"))
     ELSE IF isMade THEN NodeNewExchange(made.s, nt, made.v, generator, FALSE)
     ELSE IF BNBitLength(prime) >= 512 /\ ~BigLess(generator, prime) THEN NodeThrowSsl(s, NodeSslGenerator, <<>>) ELSE NodeNewExchange(s, nt, prime, generator, FALSE)
NodeThrowState(s, text) == NodeThrow(s, "Error", N("ERR_CRYPTO_INVALID_STATE"), text)
NodeExchangeNumber(s, number, text) == IF number \in {Absent, <<>>} THEN NodeThrowState(s, text) ELSE NodeEncoded(s, NodeTrimmed(number), NodeRaw)
NodeExchange_getPrime(s, this, a) == NodeExchangeNumber(s, Slots(s, this).prime, N("p is null"))
NodeExchange_getGenerator(s, this, a) == NodeExchangeNumber(s, Slots(s, this).generator, N("g is null"))
NodeExchange_getPublicKey(s, this, a) == NodeExchangeNumber(s, Slots(s, this).public, N("No public key - did you forget to generate one?"))
NodeExchange_getPrivateKey(s, this, a) == NodeExchangeNumber(s, Slots(s, this).private, N("No private key - did you forget to generate one?"))
NodeExchange_setPublicKey(s, this, a) == Ok(SetSlots(s, this, [public |-> BigFrom(WebSourceBytes(s, a[1]))]), Undefined)
NodeExchange_setPrivateKey(s, this, a) == Ok(SetSlots(s, this, [private |-> BigFrom(WebSourceBytes(s, a[1]))]), Undefined)
NodeExchange_generateKeys(s, this, a) ==
  LET slots == Slots(s, this)
      secret == IF slots.private = Absent THEN NodeExchangeSecret(s, slots.prime, slots.generator) ELSE [s |-> s, v |-> slots.private]
      public == BigPower(slots.generator, secret.v, slots.prime)
  IN IF slots.private = Absent /\ BNBitLength(slots.prime) < 512 THEN NodeThrowFailed(s, N("Key generation failed"))
     ELSE NodeEncoded(SetSlots(secret.s, this, [public |-> public, private |-> secret.v]), NodeTrimmed(public), NodeRaw)
NodeExchange_computeSecret(s, this, a) ==
  LET slots == Slots(s, this)
      peer == BigFrom(WebSourceBytes(s, a[1]))
      less == BNSub(slots.prime, <<1>>)
      Refuse(class, code, text) == NodeThrow(s, class, code, text)
      isOutside == IF NodeGroupWidth(slots.prime, slots.generator) = 0 THEN FALSE ELSE BigPower(peer, BNShiftRight(slots.prime, 1), slots.prime) # <<1>>
  IN IF BigLess(peer, <<2>>) THEN Refuse("RangeError", N("ERR_CRYPTO_INVALID_KEYLEN"), N("Supplied key is too small")) ELSE IF ~BigLess(peer, less) THEN Refuse("RangeError", N("ERR_CRYPTO_INVALID_KEYLEN"), N("Supplied key is too large"))
     ELSE IF isOutside THEN Refuse("RangeError", N("ERR_CRYPTO_INVALID_KEYTYPE"), N("Supplied key is invalid"))
     ELSE IF slots.private = Absent \/ BNBitLength(slots.prime) < 512 THEN NodeThrowFailed(s, N("Failed to compute shared secret"))
     ELSE NodeEncoded(s, BigTo(BigPower(peer, slots.private, slots.prime), BigSize(slots.prime)), NodeRaw)
\* The faults of a group (DH_check): 1 for no prime, 2 for no safe prime, 8 for a generator that doesn't fit and 128 or 256 for a size.
NodeExchangeFaults(prime, generator) ==
  LET bits == BNBitLength(prime)
      kind == IF ~NodeIsPrime(prime) THEN 1 ELSE IF NodeIsPrime(BNShiftRight(prime, 1)) THEN 0 ELSE 2
  IN kind + (IF BigLess(generator, <<2>>) \/ ~BigLess(generator, IF prime = <<>> THEN <<>> ELSE BNSub(prime, <<1>>)) THEN 8 ELSE 0) + (IF bits < 512 THEN 128 ELSE IF bits > 10000 THEN 256 ELSE 0)
NodeExchangeCheck(s, this) == LET slots == Slots(s, this) IN Ok(s, IntV(IF slots.isGroup \/ NodeGroupWidth(slots.prime, slots.generator) # 0 THEN 0 ELSE NodeExchangeFaults(slots.prime, slots.generator)))

\* ECDH. A point is [x, y], both <<>> for the one at infinity.
NodeNowhere == [x |-> <<>>, y |-> <<>>, z |-> <<>>]
NodeReadPoint(curve, octets) ==
  LET size == Len(octets)
      isMixed == IF size # 2 * curve.size + 1 THEN FALSE ELSE octets[1] = 6 + (octets[size] % 2)
  IN IF octets = <<0>> THEN NodeNowhere ELSE CurveRead(curve, IF isMixed THEN <<4>> \o Tail(octets) ELSE octets)
\* The octets of a point in one of the forms 2 for compressed, 4 for uncompressed and 6 for hybrid.
NodePointOctets(curve, point, form) ==
  LET x == BigTo(point.x, curve.size)
      y == BigTo(point.y, curve.size)
      odd == IF BNIsOdd(point.y) THEN 1 ELSE 0
  IN IF point = NodeNowhere THEN <<0>> ELSE IF form = 2 THEN <<2 + odd>> \o x ELSE <<IF form = 6 THEN 6 + odd ELSE 4>> \o x \o y
\* The curve of a name that isn't an alias.
NodeCurveOwn(units) == IF NodeCurveNamed(units) = units THEN units ELSE <<>>
NodeKeyNames == {N("X25519"), N("X448"), N("ED25519"), N("ED448")}
Node_crypto_ECDH_new(s, nt, a) ==
  LET name == NodeCurveOwn(a[1].value) IN
  IF a[1].value \in NodeKeyNames THEN NodeThrowFailed(s, N("Failed to create key using named curve")) ELSE IF name = <<>> THEN NodeThrowCurve(s)
  ELSE OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [curve |-> name, point |-> Absent, private |-> Absent, isPaired |-> TRUE])
NodeCurveMultiple(curve, number, point) == LET made == CurveTimes(curve, number, point) IN IF point = NodeNowhere THEN NodeNowhere ELSE IF made.z = <<>> THEN NodeNowhere ELSE CurvePlain(curve, made)
NodeSetCurvePair(s, this, curve, secret) == LET point == NodeCurveMultiple(curve, secret, curve.start) IN SetSlots(s, this, [point |-> [x |-> point.x, y |-> point.y, z |-> <<1>>], private |-> secret, isPaired |-> TRUE])
Node_crypto_ECDH_generateKeys(s, this, a) ==
  LET curve == NodeCurveOf(Slots(s, this).curve)
      secret == CryptoRandomBelow(s, curve.order.modulus)
  IN IF NodeIsFips(s) THEN NodeThrowFailed(s, N("Failed to generate key")) ELSE Ok(NodeSetCurvePair(secret.s, this, curve, secret.v), Undefined)
Node_crypto_ECDH_getPublicKey(s, this, a) ==
  LET slots == Slots(s, this) IN IF slots.point = Absent THEN NodeThrowFailed(s, N("Failed to get ECDH public key")) ELSE NodeEncoded(s, NodePointOctets(NodeCurveOf(slots.curve), slots.point, NodeInt(a[1])), NodeRaw)
Node_crypto_ECDH_getPrivateKey(s, this, a) ==
  LET slots == Slots(s, this) IN IF slots.private = Absent THEN NodeThrowFailed(s, N("Failed to get ECDH private key")) ELSE NodeEncoded(s, NodeTrimmed(slots.private), NodeRaw)
Node_crypto_ECDH_setPrivateKey(s, this, a) ==
  LET curve == NodeCurveOf(Slots(s, this).curve)
      secret == BigFrom(WebSourceBytes(s, a[1]))
  IN IF secret = <<>> \/ ~BigLess(secret, curve.order.modulus) THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_KEYTYPE"), N("Private key is not valid for specified curve.")) ELSE Ok(NodeSetCurvePair(s, this, curve, secret), Undefined)
Node_crypto_ECDH_setPublicKey(s, this, a) ==
  LET slots == Slots(s, this)
      curve == NodeCurveOf(slots.curve)
      point == NodeReadPoint(curve, WebSourceBytes(s, a[1]))
      made == NodeCurveMultiple(curve, slots.private, curve.start)
  IN IF point = Empty THEN NodeThrowFailed(s, N("Failed to convert Buffer to EC_POINT"))
     ELSE Ok(SetSlots(s, this, [point |-> point, isPaired |-> IF slots.private = Absent THEN TRUE ELSE made.x = point.x /\ made.y = point.y]), Undefined)
Node_crypto_ECDH_computeSecret(s, this, a) ==
  LET slots == Slots(s, this)
      curve == NodeCurveOf(slots.curve)
      peer == NodeReadPoint(curve, WebSourceBytes(s, a[1]))
      shared == NodeCurveMultiple(curve, slots.private, peer)
      failed == NodeThrowFailed(s, N("Failed to compute ECDH key"))
  IN IF ~slots.isPaired THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_KEYPAIR"), N("Invalid key pair"))
     ELSE IF peer = Empty THEN Ok(s, SV("ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY")) ELSE IF slots.private = Absent THEN failed
     ELSE IF shared = NodeNowhere THEN failed ELSE NodeEncoded(s, BigTo(shared.x, curve.size), NodeRaw)
Node_crypto_ECDHConvertKey(s, this, a) ==
  LET octets == WebSourceBytes(s, a[1])
      name == NodeCurveOwn(a[2].value)
      curve == NodeCurveOf(name)
      point == NodeReadPoint(curve, octets)
  IN IF octets = <<>> THEN Ok(s, EmptyStr) ELSE IF a[2].value \in NodeKeyNames THEN NodeThrowFailed(s, N("Failed to get EC_GROUP")) ELSE IF name = <<>> THEN NodeThrowCurve(s)
     ELSE IF point = Empty THEN NodeThrowFailed(s, N("Failed to convert Buffer to EC_POINT")) ELSE NodeEncoded(s, NodePointOctets(curve, point, NodeInt(a[3])), NodeRaw)

\* Encapsulation with ML-KEM, with RSA (RSASVE of SP 800-56B, §7.2.1) and with a curve (DHKEM of RFC 9180, §4.1).
NodeKemRow(key) ==
  CASE key.name = "X25519" -> <<32, "SHA-256", 32>> [] key.name = "X448" -> <<33, "SHA-512", 64>> [] key.name # "EC" -> Absent
    [] key.curve = N("prime256v1") -> <<16, "SHA-256", 32>> [] key.curve = N("secp384r1") -> <<17, "SHA-384", 48>> [] key.curve = N("secp521r1") -> <<18, "SHA-512", 64>> [] OTHER -> Absent
NodeKemPublic(key) == IF key.name = "EC" THEN NodeCurveOctets(key, FALSE) ELSE key.public
NodeKemShared(row, agreed, cipher, public) ==
  LET suite == N("HPKE-v1KEM") \o <<0, row[1]>> IN ExpandKey(row[2], suite \o N("eae_prk") \o agreed, <<>>, <<0, row[3]>> \o suite \o N("shared_secret") \o cipher \o public, row[3])
NodeKemReads(key, octets) ==
  IF key.name = "EC" THEN LET point == CurveRead(NodeCurveOf(key.curve), octets) IN IF Len(octets) # 2 * NodeCurveOf(key.curve).size + 1 \/ point = Empty THEN Empty ELSE [key EXCEPT !.x = point.x, !.y = point.y]
  ELSE IF Len(octets) # CryptoPairSize(key.name) THEN Empty ELSE [key EXCEPT !.public = octets]
\* The secret and the cipher, both Empty where the key can't do it.
NodeEncapsulate(s, key) ==
  LET row == NodeKemRow(key)
      once == NodeMakeCurve(s, key.curve, FALSE)
      own == IF key.name = "EC" THEN once ELSE NodeMakeRaw(s, key.name)
      cipher == NodeKemPublic(own.key)
      random == CryptoRandom(s, 32)
      made == KemWrap(key.name, key.public, random.v)
      number == CryptoRandomBelow(s, BNSub(key.n, <<1>>))
      size == BigSize(key.n)
  IN CASE NodeKeyIsKem(key.name) -> [s |-> random.s, secret |-> made.secret, cipher |-> made.cipher]
       [] key.name = "RSA" -> [s |-> number.s, secret |-> BigTo(number.v, size), cipher |-> BigTo(RsaPublic(key, number.v), size)]
       [] row # Absent -> [s |-> own.s, secret |-> NodeKemShared(row, NodeAgree(own.key, key).octets, cipher, NodeKemPublic(key)), cipher |-> cipher]
       [] OTHER -> [s |-> s, secret |-> Empty, cipher |-> Empty]
NodeDecapsulate(key, cipher) ==
  LET row == NodeKemRow(key)
      size == BigSize(key.n)
      peer == NodeKemReads(key, cipher)
      agreed == NodeAgree(key, peer).octets
  IN CASE NodeKeyIsKem(key.name) -> (IF Len(cipher) # KemCipherSize(key.name) THEN Empty ELSE KemUnwrap(key.name, key.made, cipher))
       [] key.name = "RSA" -> (IF Len(cipher) # size \/ ~BigLess(BigFrom(cipher), key.n) THEN Empty ELSE BigTo(NodeRsaSecret(key, BigFrom(cipher)), size))
       [] row # Absent -> (IF peer = Empty THEN Empty ELSE IF agreed = Empty THEN Empty ELSE NodeKemShared(row, agreed, cipher, NodeKemPublic(key)))
       [] OTHER -> Empty
NodeBases_crypto_KEMEncapsulateJob == <<"CryptoJob", "Async">>
Node_crypto_KEMEncapsulateJob_new(s, nt, a) ==
  LET took == NodeTakeKey(s, a, 2, FALSE) IN IF took.r # Absent THEN took.r ELSE NodeJob(took.s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "encapsulate", key |-> took.key, isWeb |-> NodeInt(a[1]) = 2])
NodeBases_crypto_KEMDecapsulateJob == <<"CryptoJob", "Async">>
Node_crypto_KEMDecapsulateJob_new(s, nt, a) ==
  LET took == NodeTakeKey(s, a, 2, TRUE) IN
  IF took.r # Absent THEN took.r ELSE NodeJob(took.s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "decapsulate", key |-> took.key, cipher |-> WebSourceBytes(s, a[7])])
NodeJobDidOperation(s, text) == NodeJobDidFail(s, NodeFault(text, [NodeSslNone EXCEPT !.code = N("ERR_CRYPTO_OPERATION_FAILED")], <<>>))
NodeWorkEncapsulate(s, work) ==
  LET did == NodeEncapsulate(s, work.key)
      Give(state, octets) == IF work.isWeb THEN StreamBufferOf(state, octets) ELSE NodeBuffer(state, octets)
      secret == Give(did.s, did.secret)
      cipher == Give(secret.s, did.cipher)
      both == IF work.isWeb THEN NodeRecord(cipher.s, <<<<SV("sharedKey"), secret.v>>, <<SV("ciphertext"), cipher.v>>>>) ELSE CreateArrayFromList(cipher.s, <<secret.v, cipher.v>>)
  IN IF did.secret = Empty THEN NodeJobDidOperation(s, N("Encapsulation failed")) ELSE NodeJobDid(both.s, Val(both))
NodeWorkDecapsulate(s, work) ==
  LET secret == NodeDecapsulate(work.key, work.cipher)
      made == NodeBuffer(s, secret)
  IN IF secret = Empty THEN NodeJobDidOperation(s, N("Decapsulation failed")) ELSE NodeJobDid(made.s, made.v)
