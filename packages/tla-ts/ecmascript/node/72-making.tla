\* Key pairs (crypto_keygen.h, crypto_rsa.cc, crypto_dsa.cc, crypto_ec.cc and crypto_dh.cc).
NodeCryptoKey(s, type, key, algorithm, usages, isExtractable) ==
  LET handle == NodeKeyHandle(s, IF type = NodeKeySecret THEN [type |-> type, secret |-> key] ELSE [type |-> type, key |-> key])
      made == Construct(handle.s, NodeKept(s, "cryptoKeyClass"), <<handle.v, algorithm, usages, isExtractable>>, NodeKept(s, "cryptoKeyClass"))
  IN [s |-> made.s, v |-> Val(made)]
NodeJobDidThrow(r) == NodeJobDidFail(r.s, [thrown |-> Val(r)])
\* What a job's arguments from i on say about the keys to give: a format, encoding or point form each, a cipher and a passphrase,
\* or an algorithm, two sets of uses and whether the private key can leave.
NodeKeyOutputs(a, i) ==
  LET Number(at) == IF IsNumber(Arg(a, at)) THEN NodeInt(a[at]) ELSE Absent IN
  IF NodeInt(a[1]) = 2 THEN [isWeb |-> TRUE, algorithm |-> a[i], publicUses |-> a[i + 1], privateUses |-> a[i + 2], isExtractable |-> a[i + 3]]
  ELSE [isWeb |-> FALSE, publicFormat |-> Number(i), publicKind |-> Number(i + 1), privateFormat |-> Number(i + 2), privateKind |-> Number(i + 3), cipher |-> Arg(a, i + 4), passphrase |-> Arg(a, i + 5)]
NodeEncodePublic(s, key, format, kind) ==
  LET handle == NodeKeyHandle(s, [type |-> NodeKeyPublic, key |-> key])
      object == NodeRecord(s, <<>>)
  IN CASE format = Absent -> Ok(handle.s, handle.v)
       [] format = 2 -> NodeExportJwk(object.s, Val(object), [type |-> NodeKeyPublic, key |-> key], FALSE)
       [] format = 3 /\ key.name = "EC" -> NodeExportOctets(s, NodeCurveOctets(key, kind = 2))
       [] format = 3 -> (IF NodeKeyIsRaw(key.name) THEN NodeExportOctets(s, key.public) ELSE NodeThrowOptions(s))
       [] OTHER -> NodeExportPublic(s, key, format, kind)
NodeEncodePrivate(s, key, format, kind, cipher, passphrase) ==
  LET handle == NodeKeyHandle(s, [type |-> NodeKeyPrivate, key |-> key])
      object == NodeRecord(s, <<>>)
  IN CASE format = Absent -> Ok(handle.s, handle.v)
       [] format = 2 -> NodeExportJwk(object.s, Val(object), [type |-> NodeKeyPrivate, key |-> key], FALSE)
       [] format = 4 /\ key.name = "EC" -> NodeExportOctets(s, NodeCurveSecret(key))
       [] format = 4 -> (IF NodeKeyIsPair(key.name) \/ NodeKeyIsHashed(key.name) THEN NodeExportOctets(s, key.secret) ELSE NodeThrowOptions(s))
       [] format = 5 -> NodeRawSeed(s, key)
       [] OTHER -> NodeExportPrivate(s, key, format, kind, cipher, IF IsObject(passphrase) THEN WebSourceBytes(s, passphrase) ELSE <<>>)
NodeJobDidPair(s, key, out) ==
  LET public == NodePublicOf(key)
      webPublic == NodeCryptoKey(s, NodeKeyPublic, public, out.algorithm, out.publicUses, True)
      webPrivate == NodeCryptoKey(webPublic.s, NodeKeyPrivate, key, out.algorithm, out.privateUses, out.isExtractable)
      both == NodeRecord(webPrivate.s, <<<<SV("publicKey"), webPublic.v>>, <<SV("privateKey"), webPrivate.v>>>>)
      one == NodeEncodePublic(s, public, out.publicFormat, out.publicKind)
      other == NodeEncodePrivate(one.s, key, out.privateFormat, out.privateKind, out.cipher, out.passphrase)
      list == CreateArrayFromList(other.s, <<Val(one), Val(other)>>)
  IN IF out.isWeb THEN NodeJobDid(both.s, Val(both)) ELSE IF IsAbrupt(one) THEN NodeJobDidThrow(one) ELSE IF IsAbrupt(other) THEN NodeJobDidThrow(other) ELSE NodeJobDid(list.s, Val(list))
NodeJobDidNoPair(s) == NodeJobDidRefuse(s, N("Key generation job failed"))
NodePairJob(s, nt, a, i, work) == IF NodeInt(a[1]) # 2 /\ IsString(Arg(a, i + 4)) /\ NodeCipherNamed(Arg(a, i + 4)) = Absent THEN NodeThrow(s, "Error", N("ERR_CRYPTO_UNKNOWN_CIPHER"), N("Unknown cipher")) ELSE NodeJob(s, nt, N("KEYPAIRGENREQUEST"), a, [kind |-> "pair", out |-> NodeKeyOutputs(a, i)] @@ work)
\* What making a pair gives: the pair, or the fault.
NodeMade(s, key) == [s |-> s, key |-> key, fault |-> Absent]
NodeUnmade(s, ssl) == [s |-> s, key |-> Empty, fault |-> NodeSslFault(ssl)]
NodeWorkPair(s, work) ==
  LET made == CASE work.family = "rsa" -> NodeMakeRsa(s, work)
                [] work.family = "dsa" -> NodeMakeDsa(s, work.bits, work.divisor)
                [] work.family = "curve" -> NodeMakeCurve(s, work.curve, work.isExplicit)
                [] work.family = "dh" -> NodeMakeExchange(s, work)
                [] OTHER -> NodeMakeRaw(s, work.name)
  IN IF made.key # Empty THEN NodeJobDidPair(made.s, made.key, work.out) ELSE NodeJobDidFail(made.s, made.fault)

NodeBases_crypto_RsaKeyPairGenJob == <<"CryptoJob", "Async">>
Node_crypto_RsaKeyPairGenJob_new(s, nt, a) ==
  LET isSalted == NodeInt(a[2]) = 1
      Name(i) == IF IsString(Arg(a, i)) THEN NodeDigestNamed(a[i].value) ELSE Absent
      hash == IF isSalted THEN Name(5) ELSE Absent
      mask == IF isSalted THEN Name(6) ELSE Absent
      salt == IF isSalted /\ IsNumber(Arg(a, 7)) THEN NodeInt(a[7]) ELSE Absent
      Refuse(text, i) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_DIGEST"), text \o a[i].value)
  IN IF hash = "" THEN Refuse(N("Invalid digest: "), 5) ELSE IF mask = "" THEN Refuse(N("Invalid MGF1 digest: "), 6)
     ELSE NodePairJob(s, nt, a, IF isSalted THEN 8 ELSE 5, [family |-> "rsa", name |-> IF isSalted THEN "RSA-PSS" ELSE "RSA", bits |-> NodeUintNat(a[3]), e |-> NodeUintNat(a[4]), hash |-> hash, mask |-> mask, salt |-> salt])
NodePssRefused == {"MD5-SHA1", "SHA-256/192", "KECCAK-224", "KECCAK-256", "KECCAK-384", "KECCAK-512", "KECCAK-KMAC-128", "KECCAK-KMAC-256"}
\* OpenSSL keeps a digest that the parameters of RSA-PSS have no name for as SHA-1.
NodePssKept(name) == IF name \in {"SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "SHA-512/224", "SHA-512/256"} THEN name ELSE "SHA-1"
NodeMakeRsa(s, work) ==
  LET bits == BNToInt(work.bits)
      first == CryptoRandom(s, bits \div 16 + 2)
      second == CryptoRandom(first.s, bits \div 16 + 2)
      one == RsaPrime(first.v, (bits + 1) \div 2, work.e)
      other == RsaPrime(second.v, bits \div 2, work.e)
      made == IF BigLess(one, other) THEN RsaMade(work.e, other, one) ELSE RsaMade(work.e, one, other)
      mask == IF work.mask # Absent THEN work.mask ELSE work.hash
      salt == IF work.salt # Absent THEN work.salt ELSE IF work.hash # Absent THEN (CASE work.hash = "SHAKE128" -> 16 [] work.hash = "SHAKE256" -> 32 [] OTHER -> NodeDigestSizes[work.hash][2]) ELSE 20
      pss == IF work.hash = Absent /\ work.mask = Absent /\ work.salt = Absent THEN Absent
             ELSE [hash |-> IF work.hash = Absent THEN "SHA-1" ELSE NodePssKept(work.hash), mask |-> IF mask = Absent THEN "SHA-1" ELSE NodePssKept(mask), salt |-> salt]
      nothing == [s |-> s, key |-> Empty, fault |-> NodeFault(N("Key generation job failed"), Absent, <<>>)]
  IN CASE BNBitLength(work.bits) < 10 -> NodeUnmade(s, NodeSslProvider(N("1C8000AB"), N("key size too small")))
       [] work.e = <<>> \/ work.hash \in NodePssRefused \/ work.mask \in NodePssRefused -> nothing
       [] work.hash = "legacy" \/ work.mask = "legacy" -> NodeUnmade(s, NodeSslUnsupported)
       [] work.e = <<1>> \/ ~BNIsOdd(work.e) -> NodeUnmade(s, NodeSsl(N("020000B2"), N("rsa routines"), N("RSA_"), N("pub exponent out of range")))
       [] OTHER -> NodeMade(second.s, made @@ [name |-> work.name, pss |-> pss, others |-> <<>>])

NodeBases_crypto_DsaKeyPairGenJob == <<"CryptoJob", "Async">>
Node_crypto_DsaKeyPairGenJob_new(s, nt, a) == NodePairJob(s, nt, a, 4, [family |-> "dsa", bits |-> NodeInt(a[2]), divisor |-> NodeInt(a[3])])
\* A prime of some bits, 1 more than a multiple of twice another one, from random octets.
NodePrimeAbove(octets, bits, divisor) ==
  LET step == BNShiftLeft(divisor, 1)
      drawn == BNAdd(BNPow2(bits - 1), BNLowBits(BigFrom(octets), bits - 2))
  IN NodePrimeFrom(BNAdd(BNAdd(BNSub(drawn, BigRest(drawn, step)), step), <<1>>), step, FALSE)
NodeMakeDsa(s, asked, divisor) ==
  LET bits == IF asked < 2048 THEN 64 * ((asked + 63) \div 64) ELSE asked
      width == IF divisor < 0 THEN 224 ELSE IF divisor = 0 THEN 160 ELSE divisor
      first == CryptoRandom(s, width \div 8)
      q == NodePrimeFrom(NodePrimeStart(BigFrom(first.v), width, FALSE), <<2>>, FALSE)
      second == CryptoRandom(first.s, (bits + 7) \div 8)
      p == NodePrimeAbove(second.v, bits, q)
      g == BigPower(<<2>>, BNDivMod(BNSub(p, <<1>>), q)[1], p)
      x == CryptoRandomBelow(second.s, q)
  IN IF asked < 512 \/ width \notin {160, 224, 256} THEN NodeUnmade(s, NodeSslEvp(N("030000E9"), N("provider keymgmt failure")))
     ELSE IF bits < 1024 THEN NodeUnmade(s, NodeSsl(N("05000072"), N("dsa routines"), N("DSA_"), N("bad ffc parameters")))
     ELSE NodeMade(x.s, [name |-> "DSA", params |-> <<p, q, g>>, y |-> BigPower(g, x.v, p), x |-> x.v])

NodeBases_crypto_EcKeyPairGenJob == <<"CryptoJob", "Async">>
Node_crypto_EcKeyPairGenJob_new(s, nt, a) ==
  LET units == a[2].value
      raw == CASE units = N("X25519") -> "X25519" [] units = N("X448") -> "X448" [] OTHER -> ""
      curve == NodeCurveNamed(units)
      \* The constants of OpenSSL are 1 for a curve's name and 0 for its parameters.
      isExplicit == IF IsNumber(Arg(a, 3)) THEN NodeInt(a[3]) = 0 ELSE FALSE
  IN IF raw # "" THEN NodePairJob(s, nt, a, 4, [family |-> "raw", name |-> raw]) ELSE IF curve = <<>> THEN NodeThrowCurve(s)
     ELSE NodePairJob(s, nt, a, 4, [family |-> "curve", curve |-> curve, isExplicit |-> isExplicit])
NodeMakeCurve(s, name, isExplicit) ==
  LET secret == CryptoRandomBelow(s, NodeCurveOf(name).order.modulus) IN NodeMade(secret.s, [NodeCurveKey(name, isExplicit, Absent, secret.v) EXCEPT !.name = "EC"])

NodeBases_crypto_NamedKeyPairGenJob == <<"CryptoJob", "Async">>
Node_crypto_NamedKeyPairGenJob_new(s, nt, a) ==
  LET units == a[2].value
      name == NodeKeyNamed(units)
      isWeb == NodeInt(a[1]) = 2
      isKnown == IF name = "" \/ NodeIsFips(s) THEN FALSE ELSE NodeKeyIsRaw(name) /\ (isWeb \/ units = WebLower(units))
  IN IF isKnown THEN NodePairJob(s, nt, a, 3, [family |-> "raw", name |-> name])
     ELSE NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("The argument 'type' must be a supported key type. Received '") \o units \o N("'"))
NodeMakeRaw(s, name) ==
  LET random == CryptoRandom(s, IF NodeKeyIsHashed(name) THEN 3 * SlhRow(name).size ELSE IF NodeKeyIsPair(name) THEN CryptoPairSize(name) ELSE CryptoSeedSize(name))
  IN NodeMade(random.s, NodeRawPrivate(name, IF NodeKeyIsHashed(name) THEN SlhKey(name, random.v) ELSE random.v))

\* The groups of RFC 2409 and RFC 3526, whose primes are 2^n - 2^(n - 64) - 1 + 2^64 * (the whole part of 2^(n - 130) * pi, and k).
NodeGroupRows == <<<<768, 149686, N("modp1")>>, <<1024, 129093, N("modp2")>>, <<1536, 741804, N("modp5")>>, <<2048, 124476, N("modp14")>>, <<3072, 1690314, N("modp15")>>, <<4096, 240904, N("modp16")>>, <<6144, 929484, N("modp17")>>, <<8192, 4743158, N("modp18")>>>>
\* The arc tangent of 1 / x, by Gregory's series, in some units.
NodeArcFrom(x, power, i, isAdded, sum) ==
  LET term == BNDivModSmall(power, 2 * i + 1)[1] IN
  IF power = <<>> THEN sum ELSE NodeArcFrom(x, BNDivModSmall(BNDivModSmall(power, x)[1], x)[1], i + 1, ~isAdded, IF isAdded THEN BNAdd(sum, term) ELSE BNSub(sum, term))
NodeArc(x, unit) == NodeArcFrom(x, BNDivModSmall(unit, x)[1], 0, TRUE, <<>>)
NodePi(bits) == LET unit == BNPow2(bits + 64) IN BNShiftRight(BNSub(BNMulSmall(NodeArc(5, unit), 16), BNMulSmall(NodeArc(239, unit), 4)), 64)
NodeGroupPrime(bits, k) == BNAdd(BNSub(BNSub(BNPow2(bits), BNPow2(bits - 64)), <<1>>), BNShiftLeft(BNAdd(NodePi(bits - 130), BNFromInt(k)), 64))
\* The prime of a group's name, or Empty.
NodeGroupOf(units) == LET rows == SelectSeq(NodeGroupRows, LAMBDA row : row[3] = WebLower(units)) IN IF rows = <<>> THEN Empty ELSE NodeGroupPrime(rows[1][1], rows[1][2])
\* The bits of a private key in a group that OpenSSL has a name for, or 0.
NodeGroupWidth(prime, generator) ==
  LET bits == BNBitLength(prime)
      row == SelectSeq(NodeGroupRows, LAMBDA one : one[1] = bits)[1]
      width == CASE bits = 1536 -> 200 [] bits = 2048 -> 225 [] bits = 3072 -> 275 [] bits = 4096 -> 325 [] bits = 6144 -> 375 [] bits = 8192 -> 400 [] OTHER -> 0
  IN IF width = 0 \/ generator # <<2>> THEN 0 ELSE IF NodeGroupPrime(row[1], row[2]) = prime THEN width ELSE 0
NodeSslExchange(number, reason) == NodeSsl(number, N("Diffie-Hellman routines"), N("DH_"), reason)
NodeSslSmallGroup == NodeSslExchange(N("0280007E"), N("modulus too small"))
NodeSslGenerator == NodeSslExchange(N("02800065"), N("bad generator"))
NodeExchangeSecret(s, prime, generator) ==
  LET own == NodeGroupWidth(prime, generator)
      width == IF own = 0 THEN BNBitLength(prime) - 1 ELSE own
      random == CryptoRandom(s, (width + 7) \div 8)
  IN [s |-> random.s, v |-> BNAdd(BNPow2(width - 1), BNLowBits(BigFrom(random.v), width - 1))]
NodeMakeGroup(s, bits, generator) ==
  LET random == CryptoRandom(s, (bits + 7) \div 8)
      step == IF generator = <<2>> THEN 24 ELSE IF generator = <<5>> THEN 60 ELSE 12
      drawn == BNAdd(BNPow2(bits - 1), BNLowBits(BigFrom(random.v), bits - 2))
      start == BNAdd(BNSub(drawn, BigRest(drawn, <<step>>)), <<2 * step - 1>>)
  IN [s |-> random.s, v |-> NodePrimeFrom(start, <<step>>, TRUE)]
NodeBases_crypto_DhKeyPairGenJob == <<"CryptoJob", "Async">>
Node_crypto_DhKeyPairGenJob_new(s, nt, a) ==
  LET group == NodeGroupOf(a[2].value)
      work == [family |-> "dh", bits |-> IF IsNumber(a[2]) THEN NodeInt(a[2]) ELSE Absent, prime |-> IF IsNumber(a[2]) THEN Absent ELSE BigFrom(WebSourceBytes(s, a[2])), generator |-> BNFromInt(NodeInt(a[3]))]
  IN IF ~IsString(a[2]) THEN NodePairJob(s, nt, a, 4, work) ELSE IF group = Empty THEN NodeThrowGroup(s)
     ELSE NodePairJob(s, nt, a, 3, [family |-> "dh", bits |-> Absent, prime |-> group, generator |-> <<2>>])
NodeThrowGroup(s) == NodeThrow(s, "Error", N("ERR_CRYPTO_UNKNOWN_DH_GROUP"), N("Unknown DH group"))
NodeMakeExchange(s, work) ==
  LET bits == IF work.bits = Absent THEN BNBitLength(work.prime) ELSE work.bits
      group == IF work.bits = Absent THEN [s |-> s, v |-> work.prime] ELSE NodeMakeGroup(s, bits, work.generator)
      secret == NodeExchangeSecret(group.s, group.v, work.generator)
  IN IF bits < 512 THEN NodeUnmade(s, NodeSslSmallGroup)
     ELSE IF work.generator \in {<<>>, <<1>>} THEN [s |-> s, key |-> Empty, fault |-> NodeFault(NodeSslGenerator.text, NodeSslGenerator, <<N("error:02880003:Diffie-Hellman routines::BN lib")>>)]
     ELSE NodeMade(secret.s, [name |-> "DH", params |-> <<group.v, work.generator>>, y |-> BigPower(work.generator, secret.v, group.v), x |-> secret.v])
