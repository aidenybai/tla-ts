\* Signatures (crypto_sig.cc) with RSA (RFC 8017), DSA (FIPS 186-4), ECDSA, EdDSA, ML-DSA and SLH-DSA.
NodeSslProvider(number, reason) == NodeSsl(number, N("Provider routines"), <<>>, reason)
NodeSslDigest == NodeSslProvider(N("1C80007A"), N("invalid digest"))
NodeSslKeyKind == NodeSslEvp(N("03000096"), N("operation not supported for this keytype"))
NodeSslPadding == NodeSslProvider(N("1C8000A5"), N("illegal or unsupported padding mode"))
NodeRsaDigests == {"MD5", "RIPEMD-160", "SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "SHA-512/224", "SHA-512/256", "SHA3-224", "SHA3-256", "SHA3-384", "SHA3-512", "SM3", "MD5-SHA1"}
NodeKeyIsEdwards(name) == name \in {"Ed25519", "Ed448"}
NodeKeyIsLattice(name) == NodeKeyIsSeeded(name) /\ ~NodeKeyIsKem(name)
NodeKeyIsOneShot(name) == NodeKeyIsEdwards(name) \/ NodeKeyIsLattice(name) \/ NodeKeyIsHashed(name)
NodeKeyIsPaired(name) == name \in {"EC", "DSA"}
NodeKeySigns(name) == NodeKeyIsOneShot(name) \/ NodeKeyIsPaired(name) \/ NodeKeyIsRsa(name) \/ name = "SM2"
\* The octets of each number in a signature of DSA or of ECDSA.
NodePairSize(key) == IF key.name = "DSA" THEN BigSize(key.params[2]) ELSE NodeCurveSecretSize(NodeCurveOf(key.curve))

\* Padding constants: 1 for PKCS #1, 3 for none, 5 for X9.31 and 6 for PSS. A salt's length may be -1 for the digest's, -2 for any,
\* -3 for the most and -4 for the digest's or the most.
NodeRsaTake(key, name, options, isSigned) ==
  LET padding == options.padding
      salt == options.salt
      bits == BNBitLength(key.n)
      count == DigestSizes[name][2]
      most == (bits + 6) \div 8 - count - 2
      pss == IF key.pss = Absent THEN [hash |-> name, mask |-> name, salt |-> 0] ELSE key.pss
      least == IF key.pss = Absent THEN 0 ELSE pss.salt
      mode == IF padding # Absent THEN padding ELSE IF key.name = "RSA-PSS" THEN 6 ELSE 1
      given == IF salt # Absent THEN salt ELSE IF key.pss # Absent THEN least ELSE IF isSigned THEN 0 - 4 ELSE 0 - 2
      size == CASE given = 0 - 1 -> count [] given \in {0 - 2, 0 - 3} -> most [] given = 0 - 4 -> (IF count < most THEN count ELSE most) [] OTHER -> given
      Refuse(ssl) == [ssl |-> ssl]
      isLimited == mode = 6 /\ key.pss # Absent
      isUnfit == mode = 6 /\ (given < 0 - 4 \/ (isLimited /\ isSigned /\ given \in {0 - 2, 0 - 4}))
      isShort == isLimited /\ (IF given = 0 - 1 THEN DigestSizes[pss.hash][2] < least ELSE given >= 0 /\ given < least)
      saltFault == IF isUnfit THEN NodeSslProvider(N("1C800070"), N("invalid salt length")) ELSE IF isShort THEN NodeSslProvider(N("1C8000AC"), N("pss saltlen too small")) ELSE Absent
      isOver == key.pss # Absent /\ least > ((bits + 7) \div 8) - DigestSizes[pss.hash][2] - (IF bits % 8 = 1 THEN 1 ELSE 0)
  IN CASE NodeKeyIsLost(key) -> Refuse(NodeSslLost)
       [] isOver -> Refuse(NodeSslProvider(N("1C800070"), N("invalid salt length")))
       [] options.isStream /\ saltFault # Absent -> Refuse(saltFault)
       [] name \notin NodeRsaDigests -> Refuse(NodeSslProvider(N("1C8000AE"), N("digest not allowed")))
       [] key.pss # Absent /\ name # pss.hash -> Refuse(NodeSslProvider(N("1C8000AE"), N("digest not allowed")))
       [] mode = 3 -> Refuse(NodeSslProvider(N("1C8000A8"), N("invalid padding mode")))
       [] mode = 5 /\ (options.isStream \/ name \notin DOMAIN NodeAnsiMarks) -> Refuse(NodeSslProvider(N("1C8000AA"), N("invalid x931 digest")))
       [] mode \notin {1, 5, 6} \/ (mode = 1 /\ key.name = "RSA-PSS") -> Refuse(NodeSslPadding)
       [] saltFault # Absent -> Refuse(saltFault)
       [] OTHER -> [ssl |-> Absent, isSalted |-> mode = 6, isAnsi |-> mode = 5, isAny |-> given = 0 - 2 \/ given = 0 - 4, size |-> size, most |-> most, mask |-> pss.mask]
\* The encoding of ANSI X9.31, whose signature is the lesser of a number and its negative.
NodeAnsiMarks == ("SHA-1" :> 51) @@ ("SHA-256" :> 52) @@ ("SHA-384" :> 54) @@ ("SHA-512" :> 53)
NodeAnsiEncoded(name, bytes, size) == LET ending == DigestOf(name, bytes) \o <<NodeAnsiMarks[name], 204>> IN <<107>> \o Repeat(187, size - Len(ending) - 2) \o <<186>> \o ending
NodeRsaSecret(key, number) == IF key.others = <<>> THEN RsaPrivate(key, number) ELSE BigPower(number, key.d, key.n)
\* What signing gives: octets, or the OpenSSL error and the texts below it.
NodeSigned(s, octets) == [s |-> s, octets |-> octets, ssl |-> Absent, stack |-> <<>>]
NodeUnsigned(s, ssl, stack) == [s |-> s, octets |-> Empty, ssl |-> ssl, stack |-> stack]
NodeSignRsa(s, key, name, bytes, options) ==
  LET how == NodeRsaTake(key, name, options, TRUE)
      bits == BNBitLength(key.n)
      size == (bits + 7) \div 8
      random == IF how.size = 0 THEN [s |-> s, v |-> <<>>] ELSE CryptoRandom(s, how.size)
      encoded == IF how.isSalted THEN RsaSaltedBy(name, how.mask, bytes, random.v, bits - 1) ELSE IF how.isAnsi THEN NodeAnsiEncoded(name, bytes, size) ELSE RsaSigned(name, bytes, size)
      number == NodeRsaSecret(key, BigFrom(encoded))
      other == BNSub(key.n, number)
      large == NodeSsl(N("0200006E"), N("rsa routines"), N("RSA_"), N("data too large for key size"))
      small == NodeSsl(N("02000070"), N("rsa routines"), N("RSA_"), N("digest too big for rsa key"))
      outer == <<N("error:030000EA:digital envelope routines::provider signature failure"), N("error:1C880004:Provider routines::RSA lib")>>
  IN IF how.ssl # Absent THEN NodeUnsigned(s, how.ssl, <<>>)
     ELSE IF how.isSalted /\ (how.size > how.most \/ how.most < 0) THEN NodeUnsigned(s, large, outer)
     ELSE IF encoded = Empty THEN NodeUnsigned(s, small, outer)
     ELSE NodeSigned(IF how.isSalted THEN random.s ELSE s, BigTo(IF how.isAnsi /\ BigLess(other, number) THEN other ELSE number, size))
NodeVerifyRsa(key, how, name, bytes, signature) ==
  LET bits == BNBitLength(key.n)
      size == (bits + 7) \div 8
      number == BigFrom(signature)
      found == RsaPublic(key, number)
      shown == BigTo(IF how.isAnsi /\ BNToInt(BNLowBits(found, 4)) # 12 THEN BNSub(key.n, found) ELSE found, size)
      salt == RsaSaltOf(name, how.mask, bytes, IF bits % 8 = 1 THEN Tail(shown) ELSE shown, bits - 1)
  IN IF Len(signature) # size \/ ~BigLess(number, key.n) THEN FALSE ELSE IF how.isAnsi THEN shown = NodeAnsiEncoded(name, bytes, size) ELSE IF ~how.isSalted THEN shown = RsaSigned(name, bytes, size)
     ELSE IF salt = Empty THEN FALSE ELSE how.isAny \/ Len(salt) = how.size
\* The two numbers of a signature.
NodeSignDsa(s, key, digest) ==
  LET prime == key.params[1]
      ring == BigRing(key.params[2])
      once == CryptoRandomBelow(s, ring.modulus)
      first == BigRest(BigPower(key.params[3], once.v, prime), ring.modulus)
      second == BigTimes(ring, BigOver(ring, once.v), BigPlus(ring, CurveDigest([order |-> ring], digest), BigTimes(ring, first, BigRest(key.x, ring.modulus))))
  IN IF first = <<>> \/ second = <<>> THEN NodeSignDsa(once.s, key, digest) ELSE [s |-> once.s, v |-> <<first, second>>]
NodeVerifyDsa(key, digest, first, second) ==
  LET prime == key.params[1]
      ring == BigRing(key.params[2])
      IsIn(number) == number # <<>> /\ BigLess(number, ring.modulus)
      inverse == BigOver(ring, second)
      left == BigPower(key.params[3], BigTimes(ring, CurveDigest([order |-> ring], digest), inverse), prime)
      right == BigPower(key.y, BigTimes(ring, first, inverse), prime)
  IN IF ~IsIn(first) \/ ~IsIn(second) THEN FALSE ELSE BigRest(BigTimes(BigRing(prime), left, right), ring.modulus) = first
NodeSignCurve(s, key, curve, digest) ==
  LET once == CryptoRandomBelow(s, curve.order.modulus)
      pair == CurveSignature(curve, key.d, digest, once.v)
  IN IF pair = Empty THEN NodeSignCurve(once.s, key, curve, digest) ELSE [s |-> once.s, v |-> pair]
NodeSignPair(s, key, name, bytes) == LET digest == DigestOf(name, bytes) IN IF key.name = "DSA" THEN NodeSignDsa(s, key, digest) ELSE NodeSignCurve(s, key, NodeCurveOf(key.curve), digest)
NodeVerifyPair(key, name, bytes, pair) ==
  LET digest == DigestOf(name, bytes) IN
  IF pair = Empty THEN FALSE ELSE IF Len(pair) # 2 THEN FALSE
  ELSE IF key.name = "DSA" THEN NodeVerifyDsa(key, digest, pair[1], pair[2]) ELSE CurveAccepts(NodeCurveOf(key.curve), NodeCurvePoint(key), digest, pair[1], pair[2])
NodePairOf(key, signature, isDer) ==
  LET size == NodePairSize(key) IN
  IF isDer THEN NodeDerNaturals(DerSequence(signature)) ELSE IF Len(signature) # 2 * size THEN Empty ELSE <<BigFrom(SubSeq(signature, 1, size)), BigFrom(SubSeq(signature, size + 1, 2 * size))>>
NodePairOctets(key, pair, isDer) == IF isDer THEN NodeDerNumbers(pair) ELSE LET size == NodePairSize(key) IN BigTo(pair[1], size) \o BigTo(pair[2], size)
\* Why a key can't use a digest or can't sign at all, or Absent.
NodeSignLack(key, name, options) ==
  CASE ~NodeKeySigns(key.name) -> NodeSslKeyKind
    [] key.name = "SM2" -> (IF name \in {Absent, "SM3"} THEN Absent ELSE IF options.isStream /\ name \in NodeDigestLong THEN NodeSsl(N("078C0100"), N("common libcrypto routines"), N("CRYPTO_"), N("malloc failure")) ELSE NodeSslDigest)
    [] NodeKeyIsOneShot(key.name) -> (IF name = Absent THEN Absent ELSE NodeSslDigest)
    [] NodeKeyIsPaired(key.name) -> (IF name \in NodeDigestLong THEN NodeSslDigest ELSE Absent)
    [] OTHER -> Absent
\* SM2 (GB/T 32918.2, §6 and §7). Node's streams leave out the digest of the signer, whose name OpenSSL takes to be empty.
NodeSmDigest(key, curve, bytes, options) ==
  LET About(number) == BigTo(number, curve.size)
      signer == <<0, 0>> \o About(curve.ring.a) \o About(curve.b) \o About(curve.start.x) \o About(curve.start.y) \o About(key.x) \o About(key.y)
  IN CurveDigest(curve, NodeSm(IF options.isStream THEN bytes ELSE NodeSm(signer) \o bytes))
NodeSignSm(s, key, curve, digest) ==
  LET ring == curve.order
      once == CryptoRandomBelow(s, ring.modulus)
      first == BigPlus(ring, digest, BigRest(CurvePlain(curve, CurveTimes(curve, once.v, curve.start)).x, ring.modulus))
      second == BigTimes(ring, BigOver(ring, BNAdd(key.d, <<1>>)), BigMinus(ring, once.v, BigTimes(ring, first, key.d)))
  IN IF first = <<>> \/ second = <<>> \/ BNAdd(first, once.v) = ring.modulus THEN NodeSignSm(once.s, key, curve, digest) ELSE [s |-> once.s, v |-> <<first, second>>]
NodeVerifySm(key, curve, digest, pair) ==
  LET ring == curve.order
      IsIn(number) == number # <<>> /\ BigLess(number, ring.modulus)
      both == BigPlus(ring, pair[1], pair[2])
      sum == CurveAdd(curve.ring, CurveTimes(curve, pair[2], curve.start), CurveTimes(curve, both, NodeCurvePoint(key)))
  IN IF pair = Empty THEN FALSE ELSE IF Len(pair) # 2 THEN FALSE ELSE IF ~IsIn(pair[1]) \/ ~IsIn(pair[2]) \/ both = <<>> THEN FALSE ELSE IF sum.z = <<>> THEN FALSE
     ELSE BigPlus(ring, digest, BigRest(CurvePlain(curve, sum).x, ring.modulus)) = pair[1]
NodeSign(s, key, name, bytes, options) ==
  LET lack == NodeSignLack(key, name, options)
      curve == NodeCurveOf(key.curve)
      sealed == NodeSignSm(s, key, curve, NodeSmDigest(key, curve, bytes, options))
      digest == IF name = Absent THEN "SHA-256" ELSE name
      pair == NodeSignPair(s, key, digest, bytes)
      random == CryptoRandom(s, 32)
  IN CASE lack # Absent -> NodeUnsigned(s, lack, <<>>)
       [] NodeKeyIsRsa(key.name) -> NodeSignRsa(s, key, digest, bytes, options)
       [] key.name = "SM2" -> NodeSigned(sealed.s, NodeDerNumbers(sealed.v))
       [] NodeKeyIsPaired(key.name) -> NodeSigned(pair.s, NodePairOctets(key, pair.v, options.isDer))
       [] NodeKeyIsEdwards(key.name) -> NodeSigned(s, EdwardsSign(key.name, key.secret, key.public, options.context, bytes))
       [] NodeKeyIsHashed(key.name) -> NodeSigned(random.s, SlhSign(key.name, key.secret, options.context, bytes, SubSeq(random.v, 1, SlhRow(key.name).size)))
       [] OTHER -> NodeSigned(random.s, DsaSign(key.name, key.made, options.context, bytes, random.v))
\* Whether a signature fits, and the OpenSSL error that stopped the check or Absent.
NodeVerify(key, name, bytes, signature, options) ==
  LET lack == NodeSignLack(key, name, options)
      curve == NodeCurveOf(key.curve)
      digest == IF name = Absent THEN "SHA-256" ELSE name
      how == NodeRsaTake(key, digest, options, FALSE)
      isGood == CASE NodeKeyIsRsa(key.name) -> NodeVerifyRsa(key, how, digest, bytes, signature)
                  [] key.name = "SM2" -> NodeVerifySm(key, curve, NodeSmDigest(key, curve, bytes, options), NodeDerNaturals(DerSequence(signature)))
                  [] NodeKeyIsPaired(key.name) -> NodeVerifyPair(key, digest, bytes, NodePairOf(key, signature, options.isDer))
                  [] NodeKeyIsEdwards(key.name) -> EdwardsVerify(key.name, key.public, options.context, bytes, signature)
                  [] NodeKeyIsHashed(key.name) -> SlhVerify(key.name, key.public, options.context, bytes, signature)
                  [] OTHER -> DsaVerify(key.name, key.public, options.context, bytes, signature)
      ssl == IF lack # Absent THEN lack ELSE IF NodeKeyIsRsa(key.name) THEN how.ssl ELSE Absent
  IN [isGood |-> IF ssl = Absent THEN isGood ELSE FALSE, ssl |-> ssl]
NodeSignOptions(a, padding, salt, encoding, context, isStream) ==
  LET Number(i) == IF IsNumber(Arg(a, i)) THEN NodeInt(a[i]) ELSE Absent IN [padding |-> Number(padding), salt |-> Number(salt), isDer |-> NodeInt(Arg(a, encoding)) = 0, context |-> context, isStream |-> isStream]

\* Sign and Verify, which take their octets in pieces.
NodeNewSigner(s, nt) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [digest |-> Absent, pieces |-> NoChunks])
NodeStartSigner(s, this, a) ==
  LET name == NodeDigestNow(s, a[1].value) IN
  CASE name = "" -> NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_DIGEST"), N("Invalid digest"))
    [] name = "legacy" -> NodeThrowFault(s, NodeFault(NodeSslUnsupported.text, NodeSslUnsupported, <<NodeSslStart>>))
    [] OTHER -> Ok(SetSlots(s, this, [digest |-> name]), Undefined)
NodeThrowStopped(s) == NodeThrow(s, "Error", N("ERR_CRYPTO_INVALID_STATE"), N("Not initialised"))
NodeThrowUnsupported(s) == NodeThrow(s, "Error", N("ERR_CRYPTO_UNSUPPORTED_OPERATION"), N("Unsupported crypto operation"))
NodeFeedSigner(s, this, a) == IF Slots(s, this).digest = Absent THEN NodeThrowStopped(s) ELSE NodeAddPiece(s, this, a)
Node_crypto_Sign_new(s, nt, a) == NodeNewSigner(s, nt)
Node_crypto_Sign_init(s, this, a) == NodeStartSigner(s, this, a)
Node_crypto_Sign_update(s, this, a) == NodeFeedSigner(s, this, a)
Node_crypto_Sign_sign(s, this, a) ==
  LET slots == Slots(s, this)
      took == NodeTakeKey(s, a, 1, TRUE)
      did == NodeSign(SetSlots(took.s, this, [digest |-> Absent, pieces |-> NoChunks]), took.key, slots.digest, NodePieces(s, this), NodeSignOptions(a, 6, 7, 8, <<>>, TRUE))
  IN IF took.r # Absent THEN took.r ELSE IF NodeKeyIsOneShot(took.key.name) THEN NodeThrowUnsupported(took.s) ELSE IF slots.digest = Absent THEN NodeThrowStopped(took.s) ELSE IF NodeIsFips(s) THEN NodeThrowSsl(took.s, NodeSslKeyKind, <<>>)
     ELSE IF did.octets = Empty THEN NodeThrowFault(did.s, NodeFault(did.ssl.text, did.ssl, did.stack)) ELSE NodeEncoded(did.s, did.octets, NodeRaw)
Node_crypto_Verify_new(s, nt, a) == NodeNewSigner(s, nt)
Node_crypto_Verify_init(s, this, a) == NodeStartSigner(s, this, a)
Node_crypto_Verify_update(s, this, a) == NodeFeedSigner(s, this, a)
Node_crypto_Verify_verify(s, this, a) ==
  LET slots == Slots(s, this)
      took == NodeTakeKey(s, a, 1, FALSE)
      signature == WebSourceBytes(s, a[6])
      options == NodeSignOptions(a, 7, 8, 9, <<>>, TRUE)
      isBad == IF options.isDer \/ ~NodeKeyIsPaired(took.key.name) THEN FALSE ELSE NodePairOf(took.key, signature, FALSE) = Empty
      did == NodeVerify(took.key, slots.digest, NodePieces(s, this), signature, options)
  IN IF took.r # Absent THEN took.r ELSE IF NodeKeyIsOneShot(took.key.name) THEN NodeThrowUnsupported(took.s) ELSE IF isBad THEN NodeThrowFailed(took.s, N("Malformed signature"))
     ELSE IF slots.digest = Absent THEN NodeThrowStopped(took.s) ELSE IF (IF NodeIsFips(s) THEN TRUE ELSE did.ssl = NodeSslKeyKind) THEN NodeThrowSsl(took.s, NodeSslKeyKind, <<>>)
     ELSE Ok(SetSlots(took.s, this, [digest |-> Absent, pieces |-> NoChunks]), Bool(did.isGood))

NodeBases_crypto_SignJob == <<"CryptoJob", "Async">>
Node_crypto_SignJob_new(s, nt, a) ==
  LET isVerified == NodeInt(a[2]) = 1
      took == NodeTakeKey(s, a, 3, ~isVerified)
      name == IF IsString(a[9]) THEN NodeDigestNamed(a[9].value) ELSE Absent
      context == IF IsObject(Arg(a, 13)) THEN WebSourceBytes(s, a[13]) ELSE <<>>
  IN IF took.r # Absent THEN took.r ELSE IF name = "" THEN NodeThrowDigest(took.s, a[9].value)
     ELSE IF Len(context) > 255 THEN NodeThrow(took.s, "RangeError", N("ERR_OUT_OF_RANGE"), N("context string must be at most 255 bytes"))
     ELSE NodeJob(took.s, nt, N("SIGNREQUEST"), a, [kind |-> "sign", isVerified |-> isVerified, key |-> took.key, digest |-> name, data |-> WebSourceBytes(s, a[8]), options |-> NodeSignOptions(a, 11, 10, 12, context, FALSE),
                                                    signature |-> IF isVerified THEN WebSourceBytes(s, a[14]) ELSE <<>>])
NodeWorkSign(s, work) ==
  LET did == NodeSign(s, work.key, work.digest, work.data, work.options)
      fits == NodeVerify(work.key, work.digest, work.data, work.signature, work.options)
      \* The attempt that hashes first and signs then leaves the same errors again.
      again == IF did.stack = <<>> THEN <<>> ELSE <<did.stack[1], did.stack[2], did.ssl.text, did.stack[2]>>
      lacksContext == work.options.context # <<>> /\ ~NodeKeyIsOneShot(work.key.name)
  IN CASE lacksContext -> NodeJobDidFail(s, NodeFault(N("Context parameter is unsupported"), [NodeSslNone EXCEPT !.code = N("ERR_CRYPTO_OPERATION_FAILED")], <<>>))
       [] work.digest = "legacy" -> NodeJobDidFail(s, NodeFault(NodeSslUnsupported.text, NodeSslUnsupported, <<NodeSslDigest.text>>))
       [] work.isVerified -> (IF fits.ssl # Absent THEN NodeJobDidFail(s, NodeSslFault(fits.ssl)) ELSE NodeJobDid(s, Bool(fits.isGood)))
       [] did.octets = Empty -> NodeJobDidFail(did.s, NodeFault(did.ssl.text, did.ssl, again))
       [] OTHER -> NodeJobDidBytes(did.s, did.octets)
