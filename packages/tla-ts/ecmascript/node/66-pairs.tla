\* Public and private keys (crypto_keys.cc, ncrypto.cc) as records. Each has the name of its algorithm and what the algorithm's keys hold:
\* numbers of RSA, DSA and DH, a point on a named curve and its secret, or octets.
NodeSslAsn(number, reason) == NodeSsl(number, N("asn1 encoding routines"), N("ASN1_"), reason)
NodeSslDecoder == NodeSsl(N("1E08010C"), N("DECODER routines"), <<>>, N("unsupported"))
NodeSslNested == NodeSslAsn(N("0688010A"), N("nested asn1 error"))
NodeSslTag == NodeSslAsn(N("068000A8"), N("wrong tag"))
NodeSslMissing == NodeSslAsn(N("06800079"), N("field missing"))
NodeSslShort == NodeSslAsn(N("0680008E"), N("not enough data"))
NodeSslHeader == NodeSslAsn(N("06800066"), N("bad object header"))
NodeSslCancelled == NodeSsl(N("07880109"), N("common libcrypto routines"), N("CRYPTO_"), N("interrupted or cancelled"))
NodeSslDecrypt == NodeSsl(N("1C800064"), N("Provider routines"), <<>>, N("bad decrypt"))
\* A failure whose last OpenSSL error is the one that the program sees.
NodeSslLast(errors) == [errors |-> errors] @@ NodeFault(errors[Len(errors)].text, errors[Len(errors)], [i \in DOMAIN errors |-> errors[i].text])
NodeFaultSaying(fault, message) == [fault EXCEPT !.message = message]

\* The algorithms: a name, the text that JWK uses and the object identifier.
NodeHashedKeys == <<"SLH-DSA-SHA2-128s", "SLH-DSA-SHA2-128f", "SLH-DSA-SHA2-192s", "SLH-DSA-SHA2-192f", "SLH-DSA-SHA2-256s", "SLH-DSA-SHA2-256f",
                    "SLH-DSA-SHAKE-128s", "SLH-DSA-SHAKE-128f", "SLH-DSA-SHAKE-192s", "SLH-DSA-SHAKE-192f", "SLH-DSA-SHAKE-256s", "SLH-DSA-SHAKE-256f">>
NodeHashedTexts == <<N("SLH-DSA-SHA2-128s"), N("SLH-DSA-SHA2-128f"), N("SLH-DSA-SHA2-192s"), N("SLH-DSA-SHA2-192f"), N("SLH-DSA-SHA2-256s"), N("SLH-DSA-SHA2-256f"),
                     N("SLH-DSA-SHAKE-128s"), N("SLH-DSA-SHAKE-128f"), N("SLH-DSA-SHAKE-192s"), N("SLH-DSA-SHAKE-192f"), N("SLH-DSA-SHAKE-256s"), N("SLH-DSA-SHAKE-256f")>>
NodeKeyTable ==
  <<<<"RSA", N("RSA"), CryptoOids["RSA"]>>, <<"RSA-PSS", N("RSA-PSS"), DigestHexOctets(N("2a864886f70d01010a"))>>, <<"DSA", N("DSA"), DigestHexOctets(N("2a8648ce380401"))>>,
    <<"DH", N("DH"), DigestHexOctets(N("2a864886f70d010301"))>>, <<"EC", N("EC"), CryptoOids["EC"]>>, <<"SM2", N("SM2"), CryptoOids["EC"]>>,
    <<"Ed25519", N("Ed25519"), CryptoOids["Ed25519"]>>, <<"Ed448", N("Ed448"), CryptoOids["Ed448"]>>, <<"X25519", N("X25519"), CryptoOids["X25519"]>>, <<"X448", N("X448"), CryptoOids["X448"]>>,
    <<"ML-DSA-44", N("ML-DSA-44"), CryptoOids["ML-DSA-44"]>>, <<"ML-DSA-65", N("ML-DSA-65"), CryptoOids["ML-DSA-65"]>>, <<"ML-DSA-87", N("ML-DSA-87"), CryptoOids["ML-DSA-87"]>>,
    <<"ML-KEM-512", N("ML-KEM-512"), CryptoOids["ML-KEM-512"]>>, <<"ML-KEM-768", N("ML-KEM-768"), CryptoOids["ML-KEM-768"]>>, <<"ML-KEM-1024", N("ML-KEM-1024"), CryptoOids["ML-KEM-1024"]>>>>
  \o [i \in 1..12 |-> <<NodeHashedKeys[i], NodeHashedTexts[i], DigestHexOctets(N("6086480165030403")) \o <<19 + i>>>>]
NodeKeyRow(name) == SelectSeq(NodeKeyTable, LAMBDA row : row[1] = name)[1]
\* The algorithm of some text in any case, or an empty name.
NodeKeyNamed(units) == LET found == SelectSeq(NodeKeyTable, LAMBDA row : WebLower(row[2]) = WebLower(units)) IN IF found = <<>> THEN "" ELSE found[1][1]
NodeKeyIsCurve(name) == name \in {"EC", "SM2"}
NodeKeyIsRsa(name) == name \in {"RSA", "RSA-PSS"}
NodeKeyIsPair(name) == name \in {"Ed25519", "Ed448", "X25519", "X448"}
NodeKeyIsKem(name) == name \in {"ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"}
NodeKeyIsSeeded(name) == NodeKeyIsKem(name) \/ name \in {"ML-DSA-44", "ML-DSA-65", "ML-DSA-87"}
NodeKeyIsHashed(name) == \E i \in 1..12 : NodeHashedKeys[i] = name
NodeKeyIsRaw(name) == NodeKeyIsPair(name) \/ NodeKeyIsSeeded(name) \/ NodeKeyIsHashed(name)
\* The octets of a number of an SLH-DSA key, which has two when public and four when private.
NodeHashedSize(name) == LET i == CHOOSE i \in 1..12 : NodeHashedKeys[i] = name IN 16 + 8 * (((i - 1) \div 2) % 3)

\* The curves that OpenSSL knows: a name, the item of the object identifier and the item of the explicit parameters.
NodeCurveRow(at) == LET items == NodeShape_crypto_curves.items[at].items IN [name |-> items[1].v.value, oid |-> DigestHexOctets(items[2].v.value), explicit |-> DigestHexOctets(items[3].v.value)]
NodeCurvePlaces(IsIt(_)) == SelectSeq([i \in DOMAIN NodeShape_crypto_curves.items |-> i], IsIt)
NodeCurveText(at, i) == NodeShape_crypto_curves.items[at].items[i].v.value
\* A curve's own name for one of its names, or an empty one.
NodeCurveNamed(units) ==
  LET name == CASE units = N("P-256") -> N("prime256v1") [] units = N("P-384") -> N("secp384r1") [] units = N("P-521") -> N("secp521r1") [] units = N("P-224") -> N("secp224r1") [] units = N("P-192") -> N("prime192v1") [] OTHER -> units
  IN IF NodeCurvePlaces(LAMBDA at : NodeCurveText(at, 1) = name) = <<>> THEN <<>> ELSE name
NodeCurveRowOf(name) == NodeCurveRow(NodeCurvePlaces(LAMBDA at : NodeCurveText(at, 1) = name)[1])
NodeCurveOf(name) ==
  LET items == DerSequence(NodeCurveRowOf(name).explicit)
      field == DerItems(items[2].body)
      sides == DerItems(items[3].body)
      ring == BigRing(BigFrom(field[2].body))
      size == BigSize(ring.modulus)
      start == items[4].body
  IN IF field[2].tag # 2 THEN Assert(FALSE, "tla-ts can't run Node's elliptic curves over binary fields yet")
     ELSE [size |-> size, ring |-> [modulus |-> ring.modulus, bits |-> ring.bits, ratio |-> ring.ratio, a |-> BigFrom(sides[1].body)], b |-> BigFrom(sides[2].body),
           start |-> [x |-> BigFrom(SubSeq(start, 2, size + 1)), y |-> BigFrom(SubSeq(start, size + 2, 2 * size + 1)), z |-> <<1>>], order |-> BigRing(BigFrom(items[5].body))]
NodeCurveSecretSize(curve) == (curve.order.bits + 7) \div 8
\* A key of a curve, whose point comes from its secret when it isn't given, or Empty.
NodeCurveKey(name, isExplicit, point, secret) ==
  LET curve == NodeCurveOf(name)
      made == CurvePlain(curve, CurveTimes(curve, secret, curve.start))
      public == IF point = Absent THEN made ELSE point
      key == [name |-> IF name = N("SM2") THEN "SM2" ELSE "EC", curve |-> name, isExplicit |-> isExplicit, x |-> public.x, y |-> public.y]
      isSecret == IF secret = Absent THEN FALSE ELSE secret # <<>> /\ BigLess(secret, curve.order.modulus)
  IN IF point = Empty THEN Empty ELSE IF secret = Absent THEN key ELSE IF ~isSecret THEN Empty ELSE key @@ ("d" :> secret)
NodeCurvePoint(key) == [x |-> key.x, y |-> key.y, z |-> <<1>>]
NodeCurveOctets(key, isShort) ==
  LET size == NodeCurveOf(key.curve).size IN IF isShort THEN <<IF BNIsOdd(key.y) THEN 3 ELSE 2>> \o BigTo(key.x, size) ELSE <<4>> \o BigTo(key.x, size) \o BigTo(key.y, size)

\* The first item of some octets that may go on, or Empty.
NodeDerFirst(octets) ==
  LET mark == octets[2]
      more == IF mark < 128 THEN 0 ELSE mark - 128
      size == IF more = 0 THEN mark ELSE WebFold(LAMBDA sum, octet : 256 * sum + octet, 0, FetchAt(octets, 3, more))
      items == DerItems(SubSeq(octets, 1, 2 + more + size))
  IN IF Len(octets) < 2 THEN Empty ELSE IF mark = 128 \/ more > 3 \/ Len(octets) < 2 + more THEN Empty ELSE IF 2 + more + size > Len(octets) \/ items = Empty THEN Empty ELSE items[1]
NodeDerList(octets) == LET first == NodeDerFirst(octets) IN IF first = Empty THEN Empty ELSE IF first.tag # 48 THEN Empty ELSE DerItems(first.body)
NodeDerNaturals(items) == IF items = Empty THEN Empty ELSE IF \E i \in DOMAIN items : ~DerIsNatural(items[i]) THEN Empty ELSE [i \in DOMAIN items |-> BigFrom(items[i].body)]
NodeDerSequence(parts) == DerItem(48, FoldLeftSeq(parts))
NodeDerNumbers(numbers) == NodeDerSequence([i \in DOMAIN numbers |-> DerNumber(numbers[i])])
\* The errors of octets that don't start with a sequence of items with some tags, which are none where they do.
NodeDerErrors(octets, tags) ==
  LET first == NodeDerFirst(octets)
      items == DerItems(first.body)
      isShort == IF Len(octets) < 2 THEN TRUE ELSE first = Empty
      wrong == SelectSeq([i \in DOMAIN tags |-> i], LAMBDA i : IF i > Len(items) THEN TRUE ELSE items[i].tag # tags[i])
  IN IF isShort THEN <<NodeSslNested, NodeSslHeader, IF Len(octets) < 2 THEN NodeSslAsn(N("0680007B"), N("header too long")) ELSE NodeSslAsn(N("0680009B"), N("too long"))>>
     ELSE IF first.tag # 48 THEN <<NodeSslNested, NodeSslTag>> ELSE IF items = Empty THEN Assert(FALSE, "tla-ts can't tell Node's error for a damaged key yet")
     ELSE IF wrong = <<>> THEN <<>> ELSE IF wrong[1] > Len(items) THEN <<NodeSslMissing>> ELSE <<NodeSslNested, NodeSslNested, NodeSslTag>>

\* The parameters of RSA-PSS, [hash, mask, salt], or Absent for a key without a restriction.
NodeDigestOids ==
  <<<<"SHA-1", N("sha1"), DigestHexOctets(N("2b0e03021a"))>>, <<"SHA-224", N("sha224"), DigestHexOctets(N("608648016503040204"))>>, <<"SHA-256", N("sha256"), DigestHexOctets(N("608648016503040201"))>>,
    <<"SHA-384", N("sha384"), DigestHexOctets(N("608648016503040202"))>>, <<"SHA-512", N("sha512"), DigestHexOctets(N("608648016503040203"))>>, <<"SHA-512/224", N("sha512-224"), DigestHexOctets(N("608648016503040205"))>>,
    <<"SHA-512/256", N("sha512-256"), DigestHexOctets(N("608648016503040206"))>>, <<"SHA3-224", N("sha3-224"), DigestHexOctets(N("608648016503040207"))>>, <<"SHA3-256", N("sha3-256"), DigestHexOctets(N("608648016503040208"))>>,
    <<"SHA3-384", N("sha3-384"), DigestHexOctets(N("608648016503040209"))>>, <<"SHA3-512", N("sha3-512"), DigestHexOctets(N("60864801650304020a"))>>, <<"MD5", N("md5"), DigestHexOctets(N("2a864886f70d0205"))>>,
    <<"RIPEMD-160", N("ripemd160"), DigestHexOctets(N("2b24030201"))>>, <<"SM3", N("sm3"), DigestHexOctets(N("2a811ccf55018311"))>>>>
NodeDigestRow(name) == SelectSeq(NodeDigestOids, LAMBDA row : row[1] = name)[1]
NodeMaskOid == DigestHexOctets(N("2a864886f70d010108"))
\* The parameters of RSA-PSS, which have no digest where the salt has a length that OpenSSL can't use. It reads such a key but does nothing with it.
NodeLostPss == [hash |-> "", mask |-> "", salt |-> 0]
NodeReadPss(params) ==
  LET items == DerItems(params.body)
      Inner(tag) == LET found == SelectSeq(items, LAMBDA item : item.tag = tag) IN IF found = <<>> THEN Absent ELSE DerItems(found[1].body)[1]
      Hash(item) == LET oid == DerItems(item.body)[1].body IN SelectSeq(NodeDigestOids, LAMBDA row : row[3] = oid)[1][1]
      mask == Inner(161)
      salt == Inner(162)
  IN IF params = Absent THEN Absent ELSE IF (IF salt = Absent THEN FALSE ELSE salt.body[1] >= 128 \/ BNBitLength(BigFrom(salt.body)) > 31) THEN NodeLostPss
     ELSE [hash |-> IF Inner(160) = Absent THEN "SHA-1" ELSE Hash(Inner(160)), mask |-> IF mask = Absent THEN "SHA-1" ELSE Hash(DerItems(mask.body)[2]), salt |-> IF salt = Absent THEN 20 ELSE BNToInt(BigFrom(salt.body))]
NodeKeyIsLost(key) == IF key.name # "RSA-PSS" THEN FALSE ELSE key.pss = NodeLostPss
NodeSslLost == NodeSsl(N("02000096"), N("rsa routines"), N("RSA_"), N("invalid salt length"))
NodeWriteHash(name, hasNull) == NodeDerSequence(<<DerItem(6, NodeDigestRow(name)[3]), IF hasNull THEN DerNull ELSE <<>>>>)
NodeWritePss(pss, hasNull) ==
  IF pss = Absent THEN <<>>
  ELSE NodeDerSequence(<<IF pss.hash = "SHA-1" THEN <<>> ELSE DerItem(160, NodeWriteHash(pss.hash, hasNull)),
                         IF pss.mask = "SHA-1" THEN <<>> ELSE DerItem(161, NodeDerSequence(<<DerItem(6, NodeMaskOid), NodeWriteHash(pss.mask, hasNull)>>)),
                         IF pss.salt = 20 THEN <<>> ELSE DerItem(162, DerNumber(BNFromInt(pss.salt)))>>)

\* Reading. An algorithm's identifier is [oid, params, key], and each reader gives Empty for what isn't a key.
NodeReadCurve(params) ==
  LET octets == DerItem(params.tag, params.body)
      Known(i) == NodeCurvePlaces(LAMBDA at : NodeCurveText(at, i) # <<>> /\ DigestHexOctets(NodeCurveText(at, i)) = octets)
      items == DerItems(params.body)
      IsSame(at) == LET own == DerSequence(NodeCurveRow(at).explicit) IN own[2] = items[2] /\ SubSeq(DerItems(own[3].body), 1, 2) = SubSeq(DerItems(items[3].body), 1, 2) /\ own[5] = items[5]
      found == IF params.tag = 6 THEN Known(2) ELSE NodeCurvePlaces(IsSame)
  IN IF params = Absent THEN Empty ELSE IF params.tag \notin {6, 48} THEN Empty ELSE IF found # <<>> THEN [name |-> NodeCurveText(found[1], 1), isExplicit |-> params.tag = 48]
     ELSE IF params.tag = 6 THEN Empty ELSE Assert(FALSE, "tla-ts can't run Node's keys of unnamed curves yet")
NodeRawPublic(name, octets) ==
  LET size == CASE NodeKeyIsPair(name) -> CryptoPairSize(name) [] NodeKeyIsSeeded(name) -> CryptoPublicSize(name) [] OTHER -> 2 * NodeHashedSize(name)
      isGood == IF Len(octets) # size THEN FALSE ELSE IF NodeKeyIsKem(name) THEN KemIsPublic(name, octets) ELSE TRUE
  IN IF isGood THEN [name |-> name, public |-> octets] ELSE Empty
\* A private key of raw octets, which are a seed for the algorithms that have one.
NodeRawPrivate(name, octets) ==
  CASE NodeKeyIsPair(name) -> (IF Len(octets) # CryptoPairSize(name) THEN Empty ELSE [name |-> name, public |-> CryptoPairPublic(name, octets), secret |-> octets])
    [] NodeKeyIsSeeded(name) -> (IF Len(octets) # CryptoSeedSize(name) THEN Empty ELSE LET made == CryptoSeedKeys(name, octets) IN [name |-> name, public |-> made.public, secret |-> octets, made |-> made, isSeed |-> TRUE])
    [] OTHER -> LET size == NodeHashedSize(name) IN IF Len(octets) # 4 * size THEN Empty ELSE [name |-> name, public |-> SubSeq(octets, 2 * size + 1, 4 * size), secret |-> octets]
\* The keys of an expanded ML-KEM (FIPS 203, §7.1) or ML-DSA (FIPS 204, §7.2) private key.
NodeExpandedKem(name, octets) ==
  LET head == 384 * KemSizes(name).rank
      size == KemPublicSize(name)
      public == SubSeq(octets, head + 1, head + size)
      secret == LatticeEach(LatticeSlices(SubSeq(octets, 1, head), 384), LAMBDA slice : LatticeUnpack(slice, 12))
  IN IF Len(octets) # head + size + 64 THEN Empty ELSE IF SpongeOf("SHA3-256", public, 32) # SubSeq(octets, head + size + 1, head + size + 32) THEN Empty
     ELSE [name |-> name, public |-> public, secret |-> octets, isSeed |-> FALSE, made |-> [seed |-> Repeat(0, 32) \o SubSeq(octets, head + size + 33, head + size + 64), secret |-> secret, public |-> public]]
NodeExpandedDsa(name, octets) ==
  LET sizes == DsaSizes(name)
      bits == IF sizes.spread = 2 THEN 3 ELSE 4
      short == 32 * bits
      lowAt == 128 + short * (sizes.columns + sizes.rows)
      Polys(from, count, width, top) ==
        LatticeEach(LatticeSlices(SubSeq(octets, from + 1, from + 32 * width * count), 32 * width),
                    LAMBDA slice : LET values == LatticeUnpack(slice, width) IN WebWhole([j \in 1..256 |-> (top - values[j] + DsaPrime) % DsaPrime]))
      Into(polys) == LatticeEach(polys, LAMBDA poly : LatticeInto(poly, DsaPrime))
      first == Into(Polys(128, sizes.columns, bits, sizes.spread))
      second == Polys(128 + short * sizes.columns, sizes.rows, bits, sizes.spread)
      matrix == DsaMatrix(SubSeq(octets, 1, 32), sizes)
      High(number) == (number - DsaLow(number, 4096)) \div 8192
      Row(i) == LET sum == LatticePlus(LatticeBack(LatticeDot(matrix[i], first, DsaPrime), DsaPrime), second[i], DsaPrime) IN LatticePack([j \in 1..256 |-> High(sum[j])], 10)
      public == SubSeq(octets, 1, 32) \o KemJoined([i \in 1..sizes.rows |-> Row(i)])
      digest == SubSeq(octets, 65, 128)
  IN IF Len(octets) # lowAt + 416 * sizes.rows THEN Empty ELSE IF SpongeOf("SHAKE256", public, 64) # digest THEN Empty
     ELSE [name |-> name, public |-> public, secret |-> octets, isSeed |-> FALSE,
           made |-> [public |-> public, secret |-> SubSeq(octets, 33, 64), matrix |-> matrix, first |-> first, second |-> Into(second), low |-> Into(Polys(lowAt, sizes.rows, 13, 4096)), digest |-> digest]]
NodeNameOfOid(oid) == LET found == SelectSeq(NodeKeyTable, LAMBDA row : row[3] = oid) IN IF found = <<>> THEN "" ELSE found[1][1]
NodeReadPublic(info) ==
  LET name == NodeNameOfOid(info.oid)
      numbers == NodeDerNaturals(NodeDerList(info.key))
      params == NodeDerNaturals(DerItems(info.params.body))
      single == NodeDerFirst(info.key)
      curve == NodeReadCurve(info.params)
      point == CurveRead(NodeCurveOf(curve.name), info.key)
  IN CASE name = "" -> Empty
       [] NodeKeyIsRsa(name) -> (IF numbers = Empty THEN Empty ELSE IF Len(numbers) # 2 THEN Empty ELSE [name |-> name, n |-> numbers[1], e |-> numbers[2], pss |-> IF name = "RSA" THEN Absent ELSE NodeReadPss(info.params)])
       [] name \in {"DSA", "DH"} -> (IF single = Empty \/ info.params = Absent THEN Empty ELSE IF ~DerIsNatural(single) \/ params = Empty THEN Empty ELSE IF Len(params) < 2 \/ (name = "DSA" /\ Len(params) # 3) THEN Empty
                                     ELSE [name |-> name, params |-> params, y |-> BigFrom(single.body)])
       [] NodeKeyIsCurve(name) -> (IF curve = Empty THEN Empty ELSE NodeCurveKey(curve.name, curve.isExplicit, point, Absent))
       [] OTHER -> (IF info.params # Absent THEN Empty ELSE NodeRawPublic(name, info.key))
NodeReadRsa(name, octets, pss) ==
  LET items == NodeDerList(octets)
      numbers == NodeDerNaturals(SubSeq(items, 1, 9))
      Other(item) == LET parts == NodeDerNaturals(DerItems(item.body)) IN [r |-> parts[1], d |-> parts[2], t |-> parts[3]]
      others == IF Len(items) < 10 THEN <<>> ELSE LET rows == DerItems(items[10].body) IN [i \in DOMAIN rows |-> Other(rows[i])]
  IN IF items = Empty THEN Empty ELSE IF Len(items) < 9 THEN Empty ELSE IF numbers = Empty THEN Empty
     ELSE [name |-> name, pss |-> pss, n |-> numbers[2], e |-> numbers[3], d |-> numbers[4], p |-> numbers[5], q |-> numbers[6], dp |-> numbers[7], dq |-> numbers[8], qi |-> numbers[9], others |-> others]
\* SEC 1's ECPrivateKey, whose curve is the one given or its own.
NodeReadSec(octets, given) ==
  LET items == NodeDerList(octets)
      Inner(tag) == LET found == SelectSeq(items, LAMBDA item : item.tag = tag) IN IF found = <<>> THEN Absent ELSE DerItems(found[1].body)[1]
      curve == IF given # Absent THEN given ELSE NodeReadCurve(Inner(160))
      point == IF Inner(161) = Absent THEN Absent ELSE CurveRead(NodeCurveOf(curve.name), Tail(Inner(161).body))
  IN IF ~DerHas(items, <<2, 4>>) \/ curve = Empty THEN Empty ELSE NodeCurveKey(curve.name, curve.isExplicit, point, BigFrom(items[2].body))
NodeReadPrivate(info) ==
  LET name == NodeNameOfOid(info.oid)
      params == NodeDerNaturals(DerItems(info.params.body))
      single == NodeDerFirst(info.key)
      secret == BigFrom(single.body)
      items == DerItems(single.body)
      Seeded(octets) == IF NodeKeyIsKem(name) THEN NodeExpandedKem(name, octets) ELSE NodeExpandedDsa(name, octets)
      curve == NodeReadCurve(info.params)
  IN CASE name = "" -> Empty
       [] NodeKeyIsRsa(name) -> NodeReadRsa(name, info.key, IF name = "RSA" THEN Absent ELSE NodeReadPss(info.params))
       [] NodeKeyIsHashed(name) -> NodeRawPrivate(name, info.key)
       [] single = Empty -> Empty
       [] name \in {"DSA", "DH"} -> (IF info.params = Absent \/ ~DerIsNatural(single) THEN Empty ELSE IF params = Empty THEN Empty ELSE IF Len(params) < 2 \/ (name = "DSA" /\ Len(params) # 3) THEN Empty
                                     ELSE [name |-> name, params |-> params, y |-> BigPower(IF name = "DSA" THEN params[3] ELSE params[2], secret, params[1]), x |-> secret])
       [] NodeKeyIsCurve(name) -> (IF curve = Empty THEN Empty ELSE NodeReadSec(info.key, curve))
       [] NodeKeyIsPair(name) -> (IF single.tag # 4 THEN Empty ELSE NodeRawPrivate(name, single.body))
       [] single.tag = 128 -> NodeRawPrivate(name, single.body)
       [] single.tag = 4 -> Seeded(single.body)
       [] single.tag = 48 -> (IF ~DerHas(items, <<4, 4>>) THEN Empty ELSE LET key == NodeRawPrivate(name, items[1].body) IN IF key = Empty THEN Empty ELSE IF NodeExpandedOf(key) # items[2].body THEN Empty ELSE key)
       [] OTHER -> Empty
\* The expanded octets of a key with a seed.
NodeExpandedOf(key) ==
  LET made == key.made
      sizes == DsaSizes(key.name)
      bits == IF sizes.spread = 2 THEN 3 ELSE 4
      Packed(polys, width, top) == KemJoined([i \in DOMAIN polys |-> LET poly == LatticeBack(polys[i], DsaPrime) IN LatticePack([j \in 1..256 |-> top - DsaSigned(poly[j])], width)])
  IN IF NodeKeyIsKem(key.name) THEN KemJoined([i \in DOMAIN made.secret |-> LatticePack(made.secret[i], 12)]) \o made.public \o SpongeOf("SHA3-256", made.public, 32) \o SubSeq(made.seed, 33, 64)
     ELSE SubSeq(made.public, 1, 32) \o made.secret \o made.digest \o Packed(made.first, bits, sizes.spread) \o Packed(made.second, bits, sizes.spread) \o Packed(made.low, 13, 4096)
NodeReadSpki(octets) ==
  LET items == NodeDerList(octets)
      info == DerAlgorithm(items[1].body, Tail(items[2].body))
  IN IF ~DerHas(items, <<48, 3>>) THEN Empty ELSE IF items[2].body = <<>> \/ info = Empty THEN Empty ELSE NodeReadPublic(info)
NodeReadPkcs8(octets) ==
  LET items == NodeDerList(octets)
      info == DerAlgorithm(items[2].body, items[3].body)
  IN IF ~DerHas(items, <<2, 48, 4>>) THEN Empty ELSE IF info = Empty THEN Empty ELSE NodeReadPrivate(info)
NodeReadDsa(octets) ==
  LET numbers == NodeDerNaturals(NodeDerList(octets)) IN IF numbers = Empty THEN Empty ELSE IF Len(numbers) # 6 THEN Empty ELSE [name |-> "DSA", params |-> SubSeq(numbers, 2, 4), y |-> numbers[5], x |-> numbers[6]]
\* A private key in whichever of the formats fits.
NodeReadAny(octets) ==
  LET items == NodeDerList(octets) IN
  CASE DerHas(items, <<2, 48, 4>>) -> NodeReadPkcs8(octets) [] DerHas(items, <<2, 4>>) -> NodeReadSec(octets, Absent) [] DerHas(items, <<2, 2, 2, 2, 2, 2, 2, 2, 2>>) -> NodeReadRsa("RSA", octets, Absent)
    [] DerHas(items, <<2, 2, 2, 2, 2, 2>>) -> NodeReadDsa(octets) [] OTHER -> Empty

\* Writing.
NodeWriteParams(key) ==
  CASE key.name = "RSA" -> DerNull [] key.name = "RSA-PSS" -> NodeWritePss(key.pss, TRUE) [] key.name \in {"DSA", "DH"} -> NodeDerNumbers(key.params)
    [] NodeKeyIsCurve(key.name) -> (LET row == NodeCurveRowOf(key.curve) IN IF key.isExplicit THEN row.explicit ELSE row.oid) [] OTHER -> <<>>
NodeWriteBits(key) ==
  CASE NodeKeyIsRsa(key.name) -> NodeDerNumbers(<<key.n, key.e>>) [] key.name \in {"DSA", "DH"} -> DerNumber(key.y) [] NodeKeyIsCurve(key.name) -> NodeCurveOctets(key, FALSE) [] OTHER -> key.public
NodeWriteRsa(key) ==
  LET numbers == <<IF key.others = <<>> THEN <<>> ELSE <<1>>, key.n, key.e, key.d, key.p, key.q, key.dp, key.dq, key.qi>>
      others == [i \in DOMAIN key.others |-> NodeDerNumbers(<<key.others[i].r, key.others[i].d, key.others[i].t>>)]
  IN NodeDerSequence([i \in DOMAIN numbers |-> DerNumber(numbers[i])] \o (IF others = <<>> THEN <<>> ELSE <<NodeDerSequence(others)>>))
NodeWriteSec(key, hasCurve) ==
  NodeDerSequence(<<DerNumber(<<1>>), DerItem(4, BigTo(key.d, NodeCurveSecretSize(NodeCurveOf(key.curve)))), IF hasCurve THEN DerItem(160, NodeWriteParams(key)) ELSE <<>>, DerItem(161, DerItem(3, <<0>> \o NodeWriteBits(key)))>>)
NodeWriteSecret(key) ==
  CASE NodeKeyIsRsa(key.name) -> NodeWriteRsa(key) [] key.name \in {"DSA", "DH"} -> DerNumber(key.x) [] NodeKeyIsCurve(key.name) -> NodeWriteSec(key, FALSE)
    [] NodeKeyIsPair(key.name) -> DerItem(4, key.secret) [] NodeKeyIsSeeded(key.name) -> DerItem(IF key.isSeed THEN 128 ELSE 4, key.secret) [] OTHER -> key.secret
NodeWriteSpki(key) == DerPublicOf(NodeKeyRow(key.name)[3], NodeWriteParams(key), NodeWriteBits(key))
NodeWritePkcs8(key) == DerPrivateOf(NodeKeyRow(key.name)[3], NodeWriteParams(key), NodeWriteSecret(key))

\* PEM (RFC 7468 and RFC 1421), a block of which is [label, headers, octets], with Empty for octets that aren't base64.
NodePemStart == N("-----BEGIN ")
NodePemEnd == N("-----END ")
NodePemDashes == N("-----")
NodePemTrimmed(line) == IF line = <<>> THEN line ELSE IF line[Len(line)] <= 32 THEN NodePemTrimmed(SubSeq(line, 1, Len(line) - 1)) ELSE line
NodePemLines(octets) == LET lines == WebSplitOn(octets, 10) IN [i \in DOMAIN lines |-> NodePemTrimmed(lines[i])] @@ <<>>
NodePemBlock(label, lines) ==
  LET blank == SelectSeq([i \in DOMAIN lines |-> i], LAMBDA i : lines[i] = <<>>)
      hasHeaders == IF lines = <<>> THEN FALSE ELSE FetchFind(lines[1], N(":"), 1) > 0
      from == IF ~hasHeaders THEN 1 ELSE IF blank = <<>> THEN Len(lines) + 1 ELSE blank[1] + 1
      units == FoldLeftSeq(SubSeq(lines, from, Len(lines)))
      decoded == FromBase64(units, "base64", "strict", Len(units) + 1)
  IN [label |-> label, headers |-> SubSeq(lines, 1, from - 1), octets |-> IF decoded.error \/ units = <<>> THEN Empty ELSE decoded.bytes]
NodePemFrom(lines, i, acc) ==
  LET line == lines[i]
      isStart == IF Len(line) < 16 THEN FALSE ELSE FetchStarts(line, NodePemStart) /\ SubSeq(line, Len(line) - 4, Len(line)) = NodePemDashes
      label == SubSeq(line, 12, Len(line) - 5)
      last == NodePemLast(lines, i + 1, NodePemEnd \o label \o NodePemDashes)
  IN IF i > Len(lines) THEN acc ELSE IF ~isStart THEN NodePemFrom(lines, i + 1, acc) ELSE IF last > Len(lines) THEN acc
     ELSE NodePemFrom(lines, last + 1, Append(acc, NodePemBlock(label, SubSeq(lines, i + 1, last - 1))))
NodePemLast(lines, i, end) == IF i > Len(lines) THEN i ELSE IF lines[i] = end THEN i ELSE NodePemLast(lines, i + 1, end)
NodePemBlocks(octets) == SelectSeq(NodePemFrom(NodePemLines(octets), 1, <<>>), LAMBDA block : block.octets # Empty)
NodePemWrite(label, headers, octets) ==
  LET units == EncodeBase64(octets, 1, Base64Digits, FALSE)
      lines == [i \in 1..((Len(units) + 63) \div 64) |-> FetchAt(units, 64 * i - 63, 64) \o <<10>>]
  IN NodePemStart \o label \o NodePemDashes \o <<10>> \o headers \o FoldLeftSeq(lines) \o NodePemEnd \o label \o NodePemDashes \o <<10>>

\* Encrypted keys: PBES2 (RFC 8018, §6.2) and the older way of PEM, whose key comes from MD5.
NodeDotted(oid) ==
  LET Step(acc, octet) == LET sum == BNAdd(BNShiftLeft(acc.sum, 7), BNFromInt(octet % 128)) IN IF octet >= 128 THEN [acc EXCEPT !.sum = sum] ELSE [sum |-> <<>>, arcs |-> Append(acc.arcs, sum)]
      arcs == WebFold(Step, [sum |-> <<>>, arcs |-> <<>>], oid).arcs
      head == IF BNCompare(arcs[1], <<80>>) >= 0 THEN 2 ELSE BNToInt(arcs[1]) \div 40
      all == <<BNFromInt(head), BNSub(arcs[1], BNFromInt(40 * head))>> \o Tail(arcs)
      Digits(arc) == IF arc = <<>> THEN N("0") ELSE LET digits == BNDigits(arc, 10) IN [i \in DOMAIN digits |-> 48 + digits[i]] @@ <<>>
  IN JoinUnits([i \in DOMAIN all |-> Digits(all[i])], N("."))
NodeOidOf(dotted) ==
  LET parts == [i \in DOMAIN WebSplitOn(dotted, 46) |-> NumToInt(StrToNum(WebSplitOn(dotted, 46)[i]))]
      Arc(number) == (IF number >= 16384 THEN <<128 + (number \div 16384)>> ELSE <<>>) \o (IF number >= 128 THEN <<128 + ((number \div 128) % 128)>> ELSE <<>>) \o <<number % 128>>
  IN <<40 * parts[1] + parts[2]>> \o ConcatMap(SubSeq(parts, 3, Len(parts)), Arc)
NodeCipherOid(cipher) == LET found == SelectSeq(NodeCipherTable, LAMBDA one : one.nid = cipher.nid /\ one.upper[1] \in 48..57) IN IF cipher.nid = 0 \/ found = <<>> THEN Empty ELSE NodeOidOf(found[1].upper)
\* The cipher that a cipher's identifier names, which for CFB is always the one of whole blocks.
NodeStoredCipher(cipher) == IF cipher = Absent THEN cipher ELSE IF cipher.mode = "cfb" /\ cipher.unit < 128 THEN NodeCipherNamed(Str(SubSeq(cipher.name, 1, Len(cipher.name) - 1))) ELSE cipher
\* Octets that a cipher covers or shows with padding, which are Empty where the padding is wrong.
NodeKeyCipher(cipher, key, iv, bytes, isBack) ==
  LET keys == NodeBlockKeys(cipher, key)
      size == NodeBlockSize(cipher)
      count == size - (Len(bytes) % size)
      last == IF iv = <<>> THEN Repeat(0, size) ELSE IF cipher.mode = "gcm" THEN iv \o <<0, 0, 0, 2>> ELSE iv
      shown == NodeChain(cipher, keys, last, bytes, TRUE).out
      pad == shown[Len(shown)]
      isGood == IF bytes = <<>> \/ Len(bytes) % size # 0 THEN FALSE ELSE IF pad \notin 1..size THEN FALSE ELSE \A i \in 1..pad : shown[Len(shown) + 1 - i] = pad
  IN CASE cipher.family \in {"other", "legacy"} \/ cipher.mode \in {"ccm", "ocb", "siv", "gcm-siv", "wrap", "xts"} \/ cipher.isStolen -> Assert(FALSE, "tla-ts can't run Node's keys that this cipher encrypts yet")
       [] cipher.mode \notin {"cbc", "ecb"} -> NodeCover([cipher |-> cipher, keys |-> keys, isBack |-> isBack, last |-> last, left |-> <<>>], bytes).out
       [] isBack -> (IF isGood THEN SubSeq(shown, 1, Len(shown) - pad) ELSE Empty)
       [] OTHER -> NodeChain(cipher, keys, last, bytes \o Repeat(count, count), FALSE).out
NodeOldKey(passphrase, salt, size, last, acc) ==
  LET next == NodeDigestOf("MD5", last \o passphrase \o salt) IN IF Len(acc) >= size THEN SubSeq(acc, 1, size) ELSE NodeOldKey(passphrase, salt, size, next, acc \o next)
NodeStretchOids == <<<<DigestHexOctets(N("2a864886f70d0207")), "SHA-1">>, <<DigestHexOctets(N("2a864886f70d0208")), "SHA-224">>, <<DigestHexOctets(N("2a864886f70d0209")), "SHA-256">>, <<DigestHexOctets(N("2a864886f70d020a")), "SHA-384">>, <<DigestHexOctets(N("2a864886f70d020b")), "SHA-512">>>>
NodeStretchOid == DigestHexOctets(N("2a864886f70d01050c"))
NodeSchemeOid == DigestHexOctets(N("2a864886f70d01050d"))
NodeReadStretch(item) ==
  LET stretch == DerItems(item.body)
      given == DerItems(stretch[2].body)
      hashes == SelectSeq(given, LAMBDA one : one.tag = 48)
      sizes == SelectSeq(given, LAMBDA one : one.tag = 2)
      hash == IF hashes = <<>> THEN "SHA-1" ELSE SelectSeq(NodeStretchOids, LAMBDA pair : pair[1] = DerItems(hashes[1].body)[1].body)[1][2]
  IN [hash |-> hash, salt |-> given[1].body, rounds |-> BNToInt(BigFrom(sizes[1].body)), size |-> IF Len(sizes) = 1 THEN 0 ELSE BNToInt(BigFrom(sizes[2].body))]
\* The older schemes of PKCS #12 (RFC 7292, appendices B and C), by the last octet of their identifiers. Those with RC2 and RC4 need OpenSSL's provider of old algorithms.
NodeOldSchemes == <<[name |-> <<>>, size |-> 16], [name |-> <<>>, size |-> 5], [name |-> N("des-ede3-cbc"), size |-> 24], [name |-> N("des-ede-cbc"), size |-> 16], [name |-> <<>>, size |-> 16], [name |-> <<>>, size |-> 5]>>
NodeOldScheme(oid) == IF Len(oid) # 10 THEN Absent ELSE IF SubSeq(oid, 1, 9) # DigestHexOctets(N("2a864886f70d010c01")) \/ oid[10] \notin 1..6 THEN Absent ELSE NodeOldSchemes[oid[10]]
\* A passphrase as PKCS #12 has it: UTF-16 with a zero at the end, and nothing at all for Null.
NodeWidePass(passphrase) ==
  LET units == NodeTextOf(passphrase, NodeUtf8)
      read == IF NodeBytesOf(units, NodeUtf8) = passphrase THEN units ELSE passphrase
  IN IF passphrase = Null THEN <<>> ELSE ConcatMap(Append(read, 0), LAMBDA unit : <<unit \div 256, unit % 256>>)
NodeWideTiled(octets, block) == [i \in 1..(block * ((Len(octets) + block - 1) \div block)) |-> octets[((i - 1) % Len(octets)) + 1]] @@ <<>>
NodeWideRounds(name, octets, count) == WebFold(LAMBDA last, i : NodeDigestOf(name, last), octets, [i \in 1..count |-> i])
NodeWideKeyFrom(name, purpose, input, rounds, size, acc) ==
  LET block == NodeDigestSizes[name][1]
      part == NodeWideRounds(name, Repeat(purpose, block) \o input, rounds)
      step == BNAdd(BigFrom([i \in 1..block |-> part[((i - 1) % Len(part)) + 1]]), <<1>>)
      next == ConcatMap([i \in 1..(Len(input) \div block) |-> i], LAMBDA i : BigTo(BNLowBits(BNAdd(BigFrom(SubSeq(input, block * (i - 1) + 1, block * i)), step), 8 * block), block))
  IN IF Len(acc) >= size THEN SubSeq(acc, 1, size) ELSE NodeWideKeyFrom(name, purpose, next, rounds, size, acc \o part)
NodeWideKey(name, purpose, passphrase, salt, rounds, size) == LET block == NodeDigestSizes[name][1] IN NodeWideKeyFrom(name, purpose, NodeWideTiled(salt, block) \o NodeWideTiled(NodeWidePass(passphrase), block), rounds, size, <<>>)
\* The octets that a scheme covers, Empty for the wrong passphrase or Absent for a scheme that OpenSSL doesn't offer.
NodeUnlockBy(algorithm, covered, passphrase) ==
  LET scheme == DerItems(algorithm)
      parts == DerItems(scheme[2].body)
      stretch == NodeReadStretch(parts[1])
      layer == DerItems(parts[2].body)
      cipher == NodeCipherNamed(Str(NodeDotted(layer[1].body)))
      key == StretchKey(stretch.hash, IF passphrase = Null THEN <<>> ELSE passphrase, stretch.salt, stretch.rounds, cipher.keyLength)
      old == NodeOldScheme(scheme[1].body)
      rounds == BNToInt(BigFrom(parts[2].body))
      oldKey == NodeWideKey("SHA-1", 1, passphrase, parts[1].body, rounds, old.size)
      oldIv == NodeWideKey("SHA-1", 2, passphrase, parts[1].body, rounds, 8)
  IN IF scheme[1].body = NodeSchemeOid THEN (IF cipher.family = "legacy" THEN Absent ELSE NodeKeyCipher(cipher, key, layer[2].body, covered, TRUE))
     ELSE IF old = Absent THEN Assert(FALSE, "tla-ts can't run Node's keys that this scheme encrypts yet") ELSE IF old.name = <<>> THEN Absent ELSE NodeKeyCipher(NodeCipherNamed(Str(old.name)), oldKey, oldIv, covered, TRUE)
\* The octets that an EncryptedPrivateKeyInfo covers, Empty for the wrong passphrase.
NodeUnlock(octets, passphrase) ==
  LET outer == NodeDerList(octets)
      shown == NodeUnlockBy(outer[1].body, outer[2].body, passphrase)
  IN IF shown = Absent THEN Assert(FALSE, "tla-ts can't run Node's keys that this scheme encrypts yet") ELSE shown
NodeLock(cipher, passphrase, salt, iv, octets) ==
  LET rounds == 2048
      key == StretchKey("SHA-256", passphrase, salt, rounds, cipher.keyLength)
      stretch == NodeDerSequence(<<DerItem(6, NodeStretchOid), NodeDerSequence(<<DerItem(4, salt), DerNumber(BNFromInt(rounds)), NodeDerSequence(<<DerItem(6, NodeStretchOids[3][1]), DerNull>>)>>)>>)
      covered == NodeDerSequence(<<DerItem(6, NodeCipherOid(cipher)), DerItem(4, iv)>>)
  IN NodeDerSequence(<<NodeDerSequence(<<DerItem(6, NodeSchemeOid), NodeDerSequence(<<stretch, covered>>)>>), DerItem(4, NodeKeyCipher(cipher, key, iv, octets, FALSE))>>)

\* What parsing gives: a key, or a fault, or neither for a key that lacks its passphrase.
NodeParsed(key) == [key |-> key, fault |-> Absent]
NodeUnparsed(fault) == [key |-> Empty, fault |-> fault]
NodeUnread(errors) == NodeUnparsed(NodeSslLast(errors))
NodeDamaged == Assert(FALSE, "tla-ts can't tell Node's error for a damaged key yet")
NodeKnown(key) == IF key = Empty THEN NodeDamaged ELSE NodeParsed(key)
NodeSslPassword == NodeSsl(N("04800068"), N("PEM routines"), N("PEM_"), N("bad password read"))
NodeSslFinal == NodeSsl(N("11800074"), N("PKCS12 routines"), N("PKCS12_"), N("pkcs12 cipherfinal error"))
NodeSslPem == NodeSsl(N("04800065"), N("PEM routines"), N("PEM_"), N("bad decrypt"))
NodeSslNoPassword == NodeSsl(N("1C80009F"), N("Provider routines"), <<>>, N("unable to get passphrase"))
NodeSslDsa == NodeSsl(N("0508000A"), N("dsa routines"), N("DSA_"), N("DSA lib"))
NodePrivateTags == <<2, 48, 4>>
NodeSecretLabels == {N("PRIVATE KEY"), N("ENCRYPTED PRIVATE KEY"), N("RSA PRIVATE KEY"), N("EC PRIVATE KEY"), N("DSA PRIVATE KEY")}
NodePemHeader(block, name) == LET found == SelectSeq(block.headers, LAMBDA line : FetchStarts(line, name)) IN IF found = <<>> THEN Absent ELSE WebStripSpaces(SubSeq(found[1], Len(name) + 1, Len(found[1])))
NodeParseBlock(block, octets) ==
  LET label == block.label
      errors == NodeDerErrors(octets, IF label = N("ENCRYPTED PRIVATE KEY") THEN <<48, 4>> ELSE NodePrivateTags)
      isWhole == NodeDerErrors(octets, NodePrivateTags) = <<>>
      isLong == NodeDerErrors(octets, <<2, 2, 2, 2, 2, 2, 2>>) = <<>>
      whole == NodeReadPkcs8(octets)
      own == CASE label = N("RSA PRIVATE KEY") -> NodeReadRsa("RSA", octets, Absent) [] label = N("EC PRIVATE KEY") -> NodeReadSec(octets, Absent) [] label = N("DSA PRIVATE KEY") -> NodeReadDsa(octets) [] OTHER -> Empty
      family == CASE label = N("RSA PRIVATE KEY") -> {"RSA", "RSA-PSS"} [] label = N("EC PRIVATE KEY") -> {"EC", "SM2"} [] OTHER -> {"DSA"}
  IN CASE label \in {N("PRIVATE KEY"), N("ENCRYPTED PRIVATE KEY")} -> (IF isWhole THEN NodeKnown(whole) ELSE NodeUnread(Append(errors, NodeSslDecoder)))
       [] own # Empty -> NodeParsed(own)
       [] isWhole -> (IF whole = Empty THEN NodeDamaged ELSE IF whole.name \in family THEN NodeParsed(whole) ELSE NodeUnread(<<NodeSslDecoder>>))
       [] errors = <<>> -> NodeDamaged
       [] OTHER -> NodeUnread(errors \o (IF label = N("DSA PRIVATE KEY") THEN <<NodeSslDsa>> \o (IF isLong THEN <<NodeSslAsn(N("06800094"), N("sequence length mismatch"))>> ELSE errors) ELSE errors) \o <<NodeSslDecoder>>)
NodeParsePrivatePem(octets, passphrase) ==
  LET blocks == SelectSeq(NodePemBlocks(octets), LAMBDA block : block.label \in NodeSecretLabels)
      block == blocks[1]
      info == NodePemHeader(block, N("DEK-Info:"))
      comma == WebFirstOf(info, {44}, 1)
      cipher == NodeCipherNamed(Str(SubSeq(info, 1, comma - 1)))
      iv == DigestHexOctets(SubSeq(info, comma + 1, Len(info)))
      old == NodeKeyCipher(cipher, NodeOldKey(passphrase, SubSeq(iv, 1, 8), cipher.keyLength, <<>>, <<>>), iv, block.octets, TRUE)
      isLocked == block.label = N("ENCRYPTED PRIVATE KEY") /\ NodeDerErrors(block.octets, <<48, 4>>) = <<>>
      shown == NodeUnlock(block.octets, passphrase)
  IN IF blocks = <<>> THEN NodeUnread(<<NodeSslDecoder>>)
     ELSE IF info # Absent
     THEN (IF passphrase = Absent THEN NodeUnread(<<NodeSslPassword, NodeSslCancelled, NodeSslCancelled>>) ELSE IF old = Empty THEN NodeUnread(<<NodeSslPem, NodeSslDecrypt>>) ELSE NodeParseBlock(block, old))
     ELSE IF ~isLocked THEN NodeParseBlock(block, block.octets)
     ELSE IF passphrase = Absent THEN NodeUnread(<<NodeSslPassword, NodeSslCancelled, NodeSslNoPassword, NodeSslCancelled, NodeSslCancelled>>)
     ELSE IF shown = Empty THEN NodeUnread(<<NodeSslFinal, NodeSslDecrypt, NodeSslFinal, NodeSslDecrypt>>) ELSE NodeParseBlock([block EXCEPT !.label = N("PRIVATE KEY")], shown)
NodeParsePrivateDer(octets, isPkcs8, passphrase) ==
  LET errors == NodeDerErrors(octets, NodePrivateTags)
      items == NodeDerList(octets)
      isLocked == IF items = Empty THEN FALSE ELSE IF items = <<>> THEN FALSE ELSE items[1].tag # 2
      shown == NodeUnlock(octets, passphrase)
      any == NodeReadAny(octets)
      isPlain == NodeDerErrors(octets, <<2, 2>>) = <<>>
  IN CASE octets = <<>> -> NodeUnparsed(NodeFault(N("Failed to read private key"), Absent, <<>>))
       [] NodeDerFirst(octets) = Empty -> NodeUnread(<<NodeSslShort>>)
       [] isPkcs8 /\ isLocked /\ DerHas(items, <<48, 4>>) -> (IF passphrase = Absent THEN NodeUnparsed(Absent) ELSE IF shown = Empty THEN NodeUnread(<<NodeSslFinal, NodeSslDecrypt>>) ELSE NodeKnown(NodeReadPkcs8(shown)))
       [] isPkcs8 -> (IF errors = <<>> THEN NodeKnown(NodeReadPkcs8(octets)) ELSE NodeUnread(errors))
       [] any # Empty -> NodeParsed(any)
       [] errors = <<>> -> NodeDamaged
       [] isPlain /\ Len(items) = 2 -> NodeUnread(errors \o <<NodeSslNested, NodeSslAsn(N("068000DF"), N("too large")), NodeSslDecoder>>)
       [] OTHER -> NodeUnread(errors \o errors \o (IF NodeDerFirst(octets).tag = 48 THEN <<>> ELSE errors) \o <<NodeSslDecoder>>)
\* A public key of PEM is that of the first block that has one, and Absent stands for text without one.
NodeParsePublicPem(octets) ==
  LET blocks == NodePemBlocks(octets)
      Of(label) == LET found == SelectSeq(blocks, LAMBDA block : block.label = label) IN IF found = <<>> THEN Absent ELSE found[1].octets
      info == Of(N("PUBLIC KEY"))
      rsa == Of(N("RSA PUBLIC KEY"))
      certificate == Of(N("CERTIFICATE"))
      headed == SelectSeq(blocks, LAMBDA block : block.label \in {N("PUBLIC KEY"), N("RSA PUBLIC KEY"), N("CERTIFICATE")} /\ block.headers # <<>>)
      kind == NodePemHeader(headed[1], N("Proc-Type:"))
      lack == IF kind = Absent THEN <<NodeSsl(N("0480006B"), N("PEM routines"), N("PEM_"), N("not proc type"))>>
              ELSE IF NodePemHeader(headed[1], N("DEK-Info:")) = Absent THEN <<NodeSsl(N("04800069"), N("PEM routines"), N("PEM_"), N("not dek info"))>> ELSE <<NodeSslPassword, NodeSslCancelled, NodeSslCancelled>>
      \* OpenSSL doesn't look at a header this short.
      isShort == IF headed = <<>> THEN TRUE ELSE Len(FoldLeftSeq(headed[1].headers)) < 10
      first == IF info = Absent THEN Empty ELSE NodeReadSpki(info)
      second == IF rsa = Absent THEN Empty ELSE NodeReadRsaPublic(rsa)
  IN IF headed # <<>> THEN (IF isShort THEN Absent ELSE NodeUnread(lack)) ELSE IF first # Empty THEN NodeParsed(first) ELSE IF second # Empty THEN NodeParsed(second) ELSE IF certificate # Absent THEN LET third == NodeCertificateKey(certificate) IN (IF third = Empty THEN Absent ELSE NodeParsed(third)) ELSE Absent
\* The next item of BER (X.690, §8.1) and what follows it, or Empty.
NodeBerItem(octets) ==
  LET mark == octets[2]
      more == IF mark < 128 THEN 0 ELSE mark - 128
      size == IF more = 0 THEN mark ELSE WebFold(LAMBDA sum, octet : 256 * sum + octet, 0, FetchAt(octets, 3, more))
      from == 3 + more
  IN IF Len(octets) < 2 THEN Empty ELSE IF mark = 128 \/ more > 3 \/ Len(octets) < 2 + more THEN Empty ELSE IF from + size - 1 > Len(octets) THEN Empty
     ELSE [tag |-> octets[1], body |-> SubSeq(octets, from, from + size - 1), rest |-> SubSeq(octets, from + size, Len(octets))]
\* The two numbers of a sequence, whose length may be open.
NodeBerNumbers(octets) ==
  LET isOpen == octets[2] = 128
      outer == NodeBerItem(octets)
      first == NodeBerItem(IF isOpen THEN SubSeq(octets, 3, Len(octets)) ELSE outer.body)
      second == NodeBerItem(first.rest)
      isWhole == IF isOpen THEN FetchStarts(second.rest, <<0, 0>>) ELSE second.rest = <<>>
  IN IF Len(octets) < 2 THEN Empty ELSE IF octets[1] # 48 \/ (~isOpen /\ outer = Empty) THEN Empty ELSE IF first = Empty THEN Empty ELSE IF second = Empty THEN Empty
     ELSE IF first.tag = 2 /\ second.tag = 2 /\ isWhole THEN <<BigFrom(first.body), BigFrom(second.body)>> ELSE Empty
\* RSA's public key, which OpenSSL also takes from a private one.
NodeReadRsaPublic(octets) ==
  LET numbers == NodeBerNumbers(octets)
      any == NodeReadAny(octets)
  IN IF numbers # Empty THEN [name |-> "RSA", n |-> numbers[1], e |-> numbers[2], pss |-> Absent] ELSE IF any = Empty THEN Empty ELSE NodePublicOf(any)
\* The key that a certificate (RFC 5280, §4.1) certifies.
NodeCertificateKey(octets) ==
  LET outer == NodeDerList(octets)
      items == DerItems(outer[1].body)
      at == IF items[1].tag = 160 THEN 7 ELSE 6
  IN IF ~DerHas(outer, <<48, 48, 3>>) THEN Empty ELSE IF items = Empty THEN Empty ELSE IF Len(items) < at THEN Empty ELSE NodeReadSpki(DerItem(48, items[at].body))
NodeParsePublicDer(octets, isPkcs1) ==
  LET errors == NodeDerErrors(octets, <<48, 3>>)
      key == IF isPkcs1 THEN NodeReadRsaPublic(octets) ELSE NodeReadSpki(octets)
      fault == IF isPkcs1 THEN NodeSslLast(<<NodeSslDecoder>>) ELSE IF octets = <<>> THEN NodeSslLast(<<NodeSslAsn(N("068000E0"), N("too small"))>>) ELSE IF errors = <<>> THEN NodeDamaged ELSE NodeSslLast(errors)
  IN IF key # Empty THEN NodeParsed(key) ELSE NodeUnparsed(NodeFaultSaying(fault, N("Failed to read asymmetric key")))
\* A key without its secret.
NodePublicOf(key) ==
  CASE NodeKeyIsRsa(key.name) -> [name |-> key.name, n |-> key.n, e |-> key.e, pss |-> key.pss]
    [] key.name \in {"DSA", "DH"} -> [name |-> key.name, params |-> key.params, y |-> key.y]
    [] NodeKeyIsCurve(key.name) -> [name |-> key.name, curve |-> key.curve, isExplicit |-> key.isExplicit, x |-> key.x, y |-> key.y]
    [] OTHER -> [name |-> key.name, public |-> key.public]
