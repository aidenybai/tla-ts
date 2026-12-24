\* The handles of keys (crypto_keys.cc), each with its type and what it holds: a secret's octets or the record of a key pair.
NodeKeyHandle(s, fields) == LET made == Construct(s, NodeField(s, "crypto", N("KeyObjectHandle")), <<>>, NodeField(s, "crypto", N("KeyObjectHandle"))) IN [s |-> SetSlots(made.s, Val(made), fields), v |-> Val(made)]
NodeKeySecret == 0
NodeKeyPublic == 1
NodeKeyPrivate == 2
Node_crypto_isKeyAlgorithmAvailable(s, this, a) == Ok(s, Bool(~NodeIsFips(s) /\ NodeKeyNamed(a[1].value) # ""))
\* What a key's arguments give: its type and its record, or the completion r that threw.
NodeKeyDid(s, type, key) == [s |-> s, type |-> type, key |-> key, r |-> Absent]
NodeKeyFail(r) == [s |-> r.s, type |-> NodeKeySecret, key |-> Empty, r |-> r]
NodeFromParsed(s, type, parsed) ==
  IF parsed.key # Empty THEN NodeKeyDid(s, type, parsed.key)
  ELSE NodeKeyFail(IF parsed.fault = Absent THEN NodeThrow(s, "TypeError", N("ERR_MISSING_PASSPHRASE"), N("Passphrase required for encrypted key")) ELSE NodeThrowFault(s, parsed.fault))
NodeThrowOptions(s) == NodeThrow(s, "Error", N("ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS"), N("The selected key encoding is incompatible with the key type"))
NodeThrowCurve(s) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_CURVE"), N("Invalid EC curve name"))
NodeThrowJwk(s, units) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_JWK"), units)
NodeThrowFailed(s, units) == NodeThrow(s, "Error", N("ERR_CRYPTO_OPERATION_FAILED"), units)
NodeImportRaw(s, octets, format, text, curveName) ==
  LET found == NodeKeyNamed(text)
      name == IF found \in {"", "SM2"} THEN "" ELSE IF WebLower(NodeKeyRow(found)[2]) # text THEN "" ELSE found
      takes == format = 3 \/ format = (IF NodeKeyIsSeeded(name) THEN 5 ELSE 4)
      own == NodeCurveNamed(curveName)
      curve == NodeCurveOf(own)
      key == IF name # "EC" THEN (IF format = 3 THEN NodeRawPublic(name, octets) ELSE NodeRawPrivate(name, octets))
             ELSE IF format = 3 THEN NodeCurveKey(own, FALSE, CurveRead(curve, octets), Absent)
             ELSE IF Len(octets) # NodeCurveSecretSize(curve) THEN Empty ELSE NodeCurveKey(own, FALSE, Absent, BigFrom(octets))
      Refuse(units) == NodeKeyFail(NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), units))
  IN IF name = "" THEN Refuse(N("Invalid asymmetricKeyType: ") \o SubSeq(text, 1, WebFirstOf(text, {0}, 1) - 1))
     ELSE IF ~takes \/ ~(name = "EC" \/ NodeKeyIsRaw(name)) THEN NodeKeyFail(NodeThrowOptions(s))
     ELSE IF name = "EC" /\ own = <<>> THEN NodeKeyFail(NodeThrowCurve(s))
     ELSE IF key = Empty THEN Refuse(N("Invalid key data")) ELSE NodeKeyDid(s, IF format = 3 THEN NodeKeyPublic ELSE NodeKeyPrivate, key)
\* The values of some properties, or the completion r of a getter that threw.
NodeFields(s, object, names) ==
  LET Step(acc, name) == LET got == Get(acc.s, object, Str(name)) IN IF acc.r # Absent THEN acc ELSE IF IsAbrupt(got) THEN [acc EXCEPT !.r = got] ELSE [acc EXCEPT !.s = got.s, !.v = Append(@, Val(got))]
  IN WebFold(Step, [s |-> s, v |-> <<>>, r |-> Absent], names)
NodeUnurl(v) == NodeBytesOf(v.value, NodeBase64)
NodeUnurlNumber(v) == BigFrom(NodeUnurl(v))
NodeIsText(v) == v = Undefined \/ IsString(v)
NodeJwkOthers(s, list) ==
  LET size == Get(s, list, SV("length"))
      Read(acc, i) ==
        LET item == Get(acc.s, list, Str(IntUnits(i - 1)))
            fields == NodeFields(item.s, Val(item), <<N("r"), N("d"), N("t")>>)
            isWhole == IF IsAbrupt(item) THEN FALSE ELSE IF ~IsObject(Val(item)) THEN FALSE ELSE IF fields.r # Absent THEN FALSE ELSE \A j \in 1..3 : IsString(fields.v[j])
        IN IF acc.v = Empty THEN acc ELSE IF ~isWhole THEN [acc EXCEPT !.v = Empty]
           ELSE [s |-> fields.s, v |-> Append(acc.v, [r |-> NodeUnurlNumber(fields.v[1]), d |-> NodeUnurlNumber(fields.v[2]), t |-> NodeUnurlNumber(fields.v[3])])]
  IN IF list = Undefined THEN [s |-> s, v |-> <<>>] ELSE IF Val(IsArray(s, list)) # True THEN [s |-> s, v |-> Empty]
     ELSE IF NodeInt(Val(size)) = 0 THEN [s |-> size.s, v |-> Empty] ELSE WebFold(Read, [s |-> size.s, v |-> <<>>], [i \in 1..NodeInt(Val(size)) |-> i])
NodeImportRsaJwk(s, jwk) ==
  LET first == NodeFields(s, jwk, <<N("n"), N("e"), N("d"), N("oth")>>)
      isPrivate == IsString(first.v[3])
      rest == NodeFields(first.s, jwk, <<N("p"), N("q"), N("dp"), N("dq"), N("qi")>>)
      others == NodeJwkOthers(rest.s, first.v[4])
      public == [name |-> "RSA", n |-> NodeUnurlNumber(first.v[1]), e |-> NodeUnurlNumber(first.v[2]), pss |-> Absent]
      Part(i) == NodeUnurlNumber(rest.v[i])
      product == WebFold(LAMBDA sum, other : BNMul(sum, other.r), BNMul(Part(1), Part(2)), others.v)
      Refuse(state) == NodeKeyFail(NodeThrowJwk(state, N("Invalid JWK RSA key")))
  IN IF first.r # Absent THEN NodeKeyFail(first.r) ELSE IF ~IsString(first.v[1]) \/ ~IsString(first.v[2]) \/ ~NodeIsText(first.v[3]) THEN Refuse(first.s)
     ELSE IF ~isPrivate THEN (IF first.v[4] # Undefined THEN Refuse(first.s) ELSE NodeKeyDid(first.s, NodeKeyPublic, public))
     ELSE IF rest.r # Absent THEN NodeKeyFail(rest.r) ELSE IF \E i \in 1..5 : ~IsString(rest.v[i]) THEN Refuse(rest.s) ELSE IF others.v = Empty THEN Refuse(others.s) ELSE IF product # public.n THEN Refuse(others.s)
     ELSE NodeKeyDid(others.s, NodeKeyPrivate, public @@ [d |-> NodeUnurlNumber(first.v[3]), p |-> Part(1), q |-> Part(2), dp |-> Part(3), dq |-> Part(4), qi |-> Part(5), others |-> others.v])
NodeImportCurveJwk(s, jwk) ==
  LET first == NodeFields(s, jwk, <<N("crv")>>)
      name == NodeCurveNamed(first.v[1].value)
      rest == NodeFields(first.s, jwk, <<N("x"), N("y"), N("d")>>)
      curve == NodeCurveOf(name)
      point == [x |-> NodeUnurlNumber(rest.v[1]), y |-> NodeUnurlNumber(rest.v[2]), z |-> <<1>>]
      secret == NodeUnurlNumber(rest.v[3])
      isMatched == LET made == CurvePlain(curve, CurveTimes(curve, secret, curve.start)) IN made.x = point.x /\ made.y = point.y
      key == NodeCurveKey(name, FALSE, point, IF rest.v[3] = Undefined THEN Absent ELSE secret)
      Refuse(state) == NodeKeyFail(NodeThrowJwk(state, N("Invalid JWK EC key")))
  IN IF first.r # Absent THEN NodeKeyFail(first.r) ELSE IF ~IsString(first.v[1]) \/ NodeIsFips(s) THEN Refuse(first.s) ELSE IF name = <<>> THEN NodeKeyFail(NodeThrowCurve(first.s))
     ELSE IF rest.r # Absent THEN NodeKeyFail(rest.r) ELSE IF ~IsString(rest.v[1]) \/ ~IsString(rest.v[2]) \/ ~NodeIsText(rest.v[3]) THEN Refuse(rest.s)
     ELSE IF ~CurveHas(curve, point.x, point.y) THEN Refuse(rest.s) ELSE IF rest.v[3] = Undefined THEN NodeKeyDid(rest.s, NodeKeyPublic, key)
     ELSE IF key = Empty THEN Refuse(rest.s) ELSE IF ~isMatched THEN Refuse(rest.s) ELSE NodeKeyDid(rest.s, NodeKeyPrivate, key)
NodeImportRawJwk(s, jwk, isAkp) ==
  LET got == NodeFields(s, jwk, IF isAkp THEN <<N("alg"), N("pub"), N("priv")>> ELSE <<N("crv"), N("x"), N("d")>>)
      units == IF IsString(got.v[1]) THEN got.v[1].value ELSE <<>>
      found == NodeKeyNamed(units)
      isKnown == IF found = "" THEN FALSE ELSE NodeKeyRow(found)[2] = units /\ NodeKeyIsRaw(found) /\ NodeKeyIsPair(found) # isAkp
      isWhole == IsString(got.v[2]) /\ NodeIsText(got.v[3])
      isPrivate == got.v[3] # Undefined
      public == NodeUnurl(got.v[2])
      key == IF isPrivate THEN NodeRawPrivate(found, NodeUnurl(got.v[3])) ELSE NodeRawPublic(found, public)
      Refuse(text) == NodeKeyFail(NodeThrowJwk(got.s, text))
      invalid == IF isAkp THEN N("Invalid JWK AKP key") ELSE N("Invalid JWK OKP key")
  IN IF got.r # Absent THEN NodeKeyFail(got.r) ELSE IF ~isAkp /\ (~IsString(got.v[1]) \/ ~isWhole) THEN Refuse(invalid)
     ELSE IF ~isKnown THEN Refuse(IF isAkp THEN N("Unsupported JWK AKP \"alg\"") ELSE invalid) ELSE IF ~isWhole \/ key = Empty THEN Refuse(invalid) ELSE IF key.public # public THEN Refuse(invalid)
     ELSE NodeKeyDid(got.s, IF isPrivate THEN NodeKeyPrivate ELSE NodeKeyPublic, key)
NodeImportJwk(s, jwk) ==
  LET kty == Get(s, jwk, SV("kty"))
      units == Val(kty).value
  IN IF IsAbrupt(kty) THEN NodeKeyFail(kty) ELSE IF ~IsString(Val(kty)) THEN NodeKeyFail(NodeThrowJwk(kty.s, N("Invalid JWK format")))
     ELSE CASE units = N("RSA") -> NodeImportRsaJwk(kty.s, jwk) [] units = N("EC") -> NodeImportCurveJwk(kty.s, jwk) [] units = N("OKP") -> NodeImportRawJwk(kty.s, jwk, FALSE) [] units = N("AKP") -> NodeImportRawJwk(kty.s, jwk, TRUE)
            [] OTHER -> NodeKeyFail(NodeThrowJwk(kty.s, units \o N(" is not a supported JWK key type")))
\* The key that five arguments from i give: its data, format, encoding or type, passphrase and curve.
\* A key that OpenSSL loads from a path or from another address, for which it has no loader.
NodeSslStore == NodeSsl(N("1608010C"), N("STORE routines"), N("OSSL_STORE_"), N("unsupported"))
NodeSslNowhere == [NodeSslNone EXCEPT !.text = N("error:80000002:system library::No such file or directory"), !.library = N("system library")]
NodeStoredFault(errors) == NodeFault(errors[1].text, errors[1], [i \in DOMAIN errors |-> errors[i].text])
NodeTakeStored(s, v, passphrase) ==
  LET uri == Get(s, v, SV("uri"))
      asked == Get(uri.s, v, SV("properties"))
      units == Val(uri).value
      place == NodeFind(asked.s, WebUtf8Encode(units), TRUE)
      inode == NodeInodeAt(asked.s, place.at)
      octets == NodeFileBytes(asked.s, place)
      blocks == NodePemBlocks(octets)
      isText == blocks # <<>>
      isLocked == IF isText THEN blocks[1].label = N("ENCRYPTED PRIVATE KEY") ELSE DerHas(NodeDerList(octets), <<48, 4>>)
      parsed == IF isText THEN NodeParsePrivatePem(octets, passphrase) ELSE NodeParsePrivateDer(octets, isLocked, passphrase)
      Refuse(errors) == NodeKeyFail(NodeThrowFault(asked.s, NodeStoredFault(errors)))
      Fail(text) == NodeKeyFail(NodeThrowFailed(asked.s, text))
  IN CASE (IF IsString(Val(asked)) THEN Val(asked).value # <<>> ELSE FALSE) -> NodeStop(N("crypto"), "OpenSSL STORE loaders with properties")
       [] units[1] # 47 -> Refuse(IF FetchFind(units, N("://"), 1) = 0 THEN <<NodeSslStore, NodeSslNowhere>> ELSE <<NodeSslStore>>)
       [] place.error = "ENOENT" -> Refuse(<<NodeSslNowhere>>)
       [] place.error # "" -> NodeStop(N("crypto"), "OpenSSL STORE loaders for a path that can't be read")
       [] inode.kind = "directory" -> Fail(N("No private key found through the OpenSSL STORE loader"))
       [] (IF isText THEN blocks[1].label \notin NodeSecretLabels ELSE FALSE) -> Refuse(<<NodeSslStore>>)
       [] ~isText /\ NodeDerFirst(octets) = Empty -> Fail(N("Failed to load private key through an OpenSSL STORE loader"))
       [] ~isText /\ NodeDerFirst(octets).tag # 48 -> Fail(N("Failed to load private key through an OpenSSL STORE loader"))
       [] parsed.key # Empty -> NodeKeyDid(asked.s, NodeKeyPrivate, parsed.key)
       [] isLocked /\ passphrase # Absent -> Refuse(<<NodeSslFinal, NodeSslDecrypt>>)
       [] isLocked -> NodeFromParsed(asked.s, NodeKeyPrivate, NodeUnparsed(Absent))
       [] OTHER -> Refuse(<<NodeSslStore>>)
NodeTakeKey(s, a, i, isPrivate) ==
  LET v == a[i]
      format == IF IsNumber(Arg(a, i + 1)) THEN NodeInt(a[i + 1]) ELSE 1
      octets == NodeOctets(s, v, NodeUtf8)
      kind == NodeInt(Arg(a, i + 2))
      passphrase == IF IsObject(Arg(a, i + 3)) THEN WebSourceBytes(s, a[i + 3]) ELSE Absent
      curve == IF IsString(Arg(a, i + 4)) THEN a[i + 4].value ELSE <<>>
      public == NodeParsePublicPem(octets)
      items == NodeDerList(octets)
      isRsaSecret == IF ~DerHas(items, <<2>>) THEN FALSE ELSE items[1].body \in {<<0>>, <<1>>}
      isPublic == kind = 2 \/ (kind = 0 /\ ~isRsaSecret)
      private == NodeFromParsed(s, NodeKeyPrivate, IF format = 1 THEN NodeParsePrivatePem(octets, passphrase) ELSE NodeParsePrivateDer(octets, kind = 1, passphrase))
  IN CASE NodeHasSlot(s, v, "key") -> NodeKeyDid(s, Slots(s, v).type, Slots(s, v).key)
       [] format = 2 -> NodeImportJwk(s, v)
       [] format > 5 -> NodeTakeStored(s, v, passphrase)
       [] format > 2 -> NodeImportRaw(s, octets, format, a[i + 2].value, curve)
       [] isPrivate -> private
       [] format = 1 -> (IF public = Absent THEN private ELSE NodeFromParsed(s, NodeKeyPublic, public))
       [] isPublic -> NodeFromParsed(s, NodeKeyPublic, NodeParsePublicDer(octets, kind = 0))
       [] OTHER -> private

Node_crypto_KeyObjectHandle_new(s, nt, a) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [type |-> 0 - 1])
Node_crypto_KeyObjectHandle_init(s, this, a) ==
  LET type == NodeInt(a[1])
      isJwk == IsNumber(Arg(a, 3)) /\ NodeInt(Arg(a, 3)) = 2
      given == Get(s, a[2], SV("k"))
      did == NodeTakeKey(s, a, 2, type = NodeKeyPrivate)
      key == IF type = NodeKeyPublic /\ did.type = NodeKeyPrivate THEN NodePublicOf(did.key) ELSE did.key
  IN IF type # NodeKeySecret
     THEN (IF did.r # Absent THEN did.r ELSE IF type = NodeKeyPrivate /\ did.type = NodeKeyPublic THEN NodeThrowJwk(did.s, N("JWK does not contain private key material"))
           ELSE Ok(SetSlots(did.s, this, [type |-> type, key |-> key]), IF isJwk THEN IntV(type) ELSE Undefined))
     ELSE IF ~isJwk THEN Ok(SetSlots(s, this, [type |-> NodeKeySecret, secret |-> WebSourceBytes(s, a[2])]), Undefined)
     ELSE IF IsAbrupt(given) THEN given ELSE IF ~IsString(Val(given)) THEN NodeThrowJwk(given.s, N("Invalid JWK secret key format"))
     ELSE Ok(SetSlots(given.s, this, [type |-> NodeKeySecret, secret |-> NodeBytesOf(Val(given).value, NodeBase64)]), Undefined)
Node_crypto_KeyObjectHandle_getKeyType(s, this, a) == Ok(s, IntV(Slots(s, this).type))
Node_crypto_KeyObjectHandle_getSymmetricKeySize(s, this, a) == Ok(s, IntV(Len(Slots(s, this).secret)))
Node_crypto_KeyObjectHandle_getAsymmetricKeyType(s, this, a) == LET name == Slots(s, this).key.name IN Ok(s, IF name = "SM2" THEN Undefined ELSE Str(WebLower(NodeKeyRow(name)[2])))

\* Exports.
NodePemOrDer(s, format, label, headers, octets) == IF format = 1 THEN Ok(s, Str(NodePemWrite(label, headers, octets))) ELSE NodeEncoded(s, octets, NodeRaw)
NodeExportPublic(s, key, format, kind) ==
  IF NodeKeyIsLost(key) THEN NodeThrowSsl(s, NodeSslLost, <<>>) ELSE IF kind = 0 /\ key.name # "RSA" THEN NodeThrowSsl(s, Absent, N("Failed to encode public key"))
  ELSE NodePemOrDer(s, format, IF kind = 0 THEN N("RSA PUBLIC KEY") ELSE N("PUBLIC KEY"), <<>>, IF kind = 0 THEN NodeWriteBits(key) ELSE NodeWriteSpki(key))
NodeExportPrivate(s, key, format, kind, cipherName, passphrase) ==
  LET octets == CASE kind = 0 -> NodeWriteRsa(key) [] kind = 1 -> NodeWritePkcs8(key) [] OTHER -> NodeWriteSec(key, TRUE)
      label == CASE kind = 0 -> N("RSA PRIVATE KEY") [] kind = 1 -> N("PRIVATE KEY") [] OTHER -> N("EC PRIVATE KEY")
      named == NodeCipherNamed(cipherName)
      cipher == IF kind = 1 THEN NodeStoredCipher(named) ELSE named
      salt == CryptoRandom(s, 16)
      iv == IF cipher.ivLength = 0 THEN [s |-> salt.s, v |-> <<>>] ELSE CryptoRandom(IF kind = 1 THEN salt.s ELSE s, cipher.ivLength)
      name == IF FetchStarts(cipher.name, N("id-aes")) THEN N("AES-") \o SubSeq(cipher.name, 7, Len(cipher.name)) ELSE WebUpper(cipher.name)
      headers == N("Proc-Type: 4,ENCRYPTED\nDEK-Info: ") \o name \o N(",") \o WebUpper(NodeTextOf(iv.v, NodeHex)) \o <<10, 10>>
      old == NodeKeyCipher(cipher, NodeOldKey(passphrase, SubSeq(iv.v, 1, 8), cipher.keyLength, <<>>, <<>>), iv.v, octets, FALSE)
  IN CASE NodeKeyIsLost(key) -> NodeThrowSsl(s, NodeSslLost, <<>>)
       [] (kind = 0 /\ key.name # "RSA") \/ (kind = 3 /\ key.name # "EC") -> NodeThrowSsl(s, Absent, N("Failed to encode private key"))
       [] ~IsString(cipherName) -> NodePemOrDer(s, format, label, <<>>, octets)
       [] cipher = Absent -> NodeThrow(s, "Error", N("ERR_CRYPTO_UNKNOWN_CIPHER"), N("Unknown cipher"))
       [] cipher.family = "legacy" -> NodeThrowSsl(s, NodeSslUnsupported, <<>>)
       [] kind # 1 -> NodePemOrDer(iv.s, format, label, headers, old)
       [] cipher.mode \in {"ccm", "xts"} -> NodeThrowSsl(s, NodeSslEvp(N("0300006B"), N("unsupported cipher")), <<>>)
       [] NodeCipherOid(cipher) = Empty -> NodeThrowSsl(s, NodeSslAsn(N("0680006C"), N("cipher has no object identifier")), <<>>)
       [] cipher.mode = "gcm" -> NodeThrowSsl(s, NodeSslEvp(N("0300007A"), N("cipher parameter error")), <<>>)
       [] OTHER -> NodePemOrDer(iv.s, format, N("ENCRYPTED PRIVATE KEY"), <<>>, NodeLock(cipher, passphrase, salt.v, iv.v, octets))
Node_crypto_KeyObjectHandle_export(s, this, a) ==
  LET slots == Slots(s, this) IN
  CASE slots.type = NodeKeySecret -> NodeEncoded(s, slots.secret, NodeRaw)
    [] slots.type = NodeKeyPublic -> NodeExportPublic(s, slots.key, NodeInt(a[1]), NodeInt(a[2]))
    [] OTHER -> NodeExportPrivate(s, slots.key, NodeInt(a[1]), NodeInt(a[2]), Arg(a, 3), IF IsObject(Arg(a, 4)) THEN WebSourceBytes(s, a[4]) ELSE <<>>)
NodeExportOctets(s, octets) == NodeEncoded(s, octets, NodeRaw)
Node_crypto_KeyObjectHandle_rawPublicKey(s, this, a) == LET key == Slots(s, this).key IN IF NodeKeyIsRaw(key.name) THEN NodeExportOctets(s, key.public) ELSE NodeThrowOptions(s)
Node_crypto_KeyObjectHandle_rawPrivateKey(s, this, a) == LET key == Slots(s, this).key IN IF NodeKeyIsPair(key.name) \/ NodeKeyIsHashed(key.name) THEN NodeExportOctets(s, key.secret) ELSE NodeThrowOptions(s)
NodeRawSeed(s, key) == IF ~NodeKeyIsSeeded(key.name) THEN NodeThrowOptions(s) ELSE IF ~key.isSeed THEN NodeThrowFailed(s, N("Failed to get raw seed")) ELSE NodeExportOctets(s, key.secret)
Node_crypto_KeyObjectHandle_rawSeed(s, this, a) == NodeRawSeed(s, Slots(s, this).key)
Node_crypto_KeyObjectHandle_exportECPublicRaw(s, this, a) == LET key == Slots(s, this).key IN IF key.name = "EC" THEN NodeExportOctets(s, NodeCurveOctets(key, NodeInt(a[1]) = 2)) ELSE NodeThrowOptions(s)
NodeCurveSecret(key) == BigTo(key.d, NodeCurveSecretSize(NodeCurveOf(key.curve)))
Node_crypto_KeyObjectHandle_exportECPrivateRaw(s, this, a) == LET key == Slots(s, this).key IN IF key.name = "EC" THEN NodeExportOctets(s, NodeCurveSecret(key)) ELSE NodeThrowOptions(s)
Node_crypto_KeyObjectHandle_exportECPrivatePkcs8(s, this, a) == LET key == Slots(s, this).key IN IF key.name = "EC" THEN NodeExportOctets(s, NodeWritePkcs8(key)) ELSE NodeThrowFailed(s, N("Failed to export EC private key"))

NodeJwkCurves == <<<<N("prime256v1"), N("P-256")>>, <<N("secp384r1"), N("P-384")>>, <<N("secp521r1"), N("P-521")>>, <<N("secp256k1"), N("secp256k1")>>>>
NodeJwkText(name, units) == <<Str(name), DataDesc(Str(units), TRUE, TRUE, TRUE)>>
NodeJwkOctets(name, octets) == NodeJwkText(name, NodeTextOf(octets, NodeBase64Url))
NodeJwkNumber(name, number) == NodeJwkOctets(name, BigTo(number, BigSize(number)))
NodeJwkPut(s, object, pairs) == SetO(s, object, WebFold(LAMBDA o, pair : PutProp(o, pair[1], pair[2]), O(s, object), pairs))
NodeJwkOtherList(s, others) ==
  LET Step(acc, other) ==
        LET made == NodeRecord(acc.s, <<>>) IN [s |-> NodeJwkPut(made.s, Val(made), <<NodeJwkNumber(N("r"), other.r), NodeJwkNumber(N("d"), other.d), NodeJwkNumber(N("t"), other.t)>>), v |-> Append(acc.v, Val(made))]
      all == WebFold(Step, [s |-> s, v |-> <<>>], others)
  IN CreateArrayFromList(all.s, all.v)
NodeExportJwk(s, object, slots, takesPss) ==
  LET key == slots.key
      isPrivate == slots.type = NodeKeyPrivate
      row == NodeKeyRow(key.name)
      curve == SelectSeq(NodeJwkCurves, LAMBDA pair : pair[1] = key.curve)
      size == NodeCurveOf(key.curve).size
      others == NodeJwkOtherList(s, key.others)
      hasOthers == IF ~isPrivate THEN FALSE ELSE key.others # <<>>
      rsa == <<NodeJwkText(N("kty"), N("RSA")), NodeJwkNumber(N("n"), key.n), NodeJwkNumber(N("e"), key.e)>>
             \o (IF ~isPrivate THEN <<>> ELSE <<NodeJwkNumber(N("d"), key.d), NodeJwkNumber(N("p"), key.p), NodeJwkNumber(N("q"), key.q), NodeJwkNumber(N("dp"), key.dp), NodeJwkNumber(N("dq"), key.dq), NodeJwkNumber(N("qi"), key.qi)>>)
             \o (IF hasOthers THEN <<<<SV("oth"), DataDesc(Val(others), TRUE, TRUE, TRUE)>>>> ELSE <<>>)
      isAkp == ~NodeKeyIsPair(key.name)
      raw == <<NodeJwkText(N("kty"), IF isAkp THEN N("AKP") ELSE N("OKP")), NodeJwkText(IF isAkp THEN N("alg") ELSE N("crv"), row[2]), NodeJwkOctets(IF isAkp THEN N("pub") ELSE N("x"), key.public)>>
             \o (IF isPrivate THEN <<NodeJwkOctets(IF isAkp THEN N("priv") ELSE N("d"), key.secret)>> ELSE <<>>)
      Put(state, pairs) == Ok(NodeJwkPut(state, object, pairs), object)
  IN CASE key.name = "RSA" \/ (takesPss /\ key.name = "RSA-PSS") -> Put(IF hasOthers THEN others.s ELSE s, rsa)
       [] key.name = "EC" -> (IF curve = <<>> THEN NodeThrow(s, "Error", N("ERR_CRYPTO_JWK_UNSUPPORTED_CURVE"), N("Unsupported JWK EC curve: ") \o key.curve \o N("."))
                              ELSE Put(s, <<NodeJwkText(N("kty"), N("EC")), NodeJwkOctets(N("x"), BigTo(key.x, size)), NodeJwkOctets(N("y"), BigTo(key.y, size)), NodeJwkText(N("crv"), curve[1][2])>>
                                          \o (IF isPrivate THEN <<NodeJwkOctets(N("d"), BigTo(key.d, size))>> ELSE <<>>)))
       [] NodeKeyIsRaw(key.name) -> (IF isPrivate /\ NodeKeyIsSeeded(key.name) /\ ~key.isSeed THEN NodeThrowFailed(s, N("key does not have an available seed")) ELSE Put(s, raw))
       [] OTHER -> NodeThrow(s, "Error", N("ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE"), N("Unsupported JWK Key Type."))
Node_crypto_KeyObjectHandle_exportJwk(s, this, a) ==
  LET slots == Slots(s, this) IN
  IF slots.type # NodeKeySecret THEN NodeExportJwk(s, a[1], slots, Arg(a, 2) = True) ELSE Ok(NodeJwkPut(s, a[1], <<NodeJwkText(N("kty"), N("oct")), NodeJwkOctets(N("k"), slots.secret)>>), a[1])
NodeKeyCore(key) ==
  CASE NodeKeyIsRsa(key.name) -> <<key.n, key.e>> [] key.name = "DH" -> Append(SubSeq(key.params, 1, 2), key.y) [] key.name = "DSA" -> Append(key.params, key.y) [] NodeKeyIsCurve(key.name) -> <<key.curve, key.x, key.y>> [] OTHER -> key.public
NodeKeyIsSame(one, other) == one.name = other.name /\ NodeKeyCore(one) = NodeKeyCore(other)
Node_crypto_KeyObjectHandle_equals(s, this, a) ==
  LET one == Slots(s, this)
      other == Slots(s, a[1])
  IN Ok(s, Bool(IF one.type = NodeKeySecret THEN one.secret = other.secret ELSE NodeKeyIsSame(one.key, other.key)))
Node_crypto_KeyObjectHandle_checkEcKeyData(s, this, a) ==
  LET key == Slots(s, this).key
      curve == NodeCurveOf(key.curve)
      made == CurvePlain(curve, CurveTimes(curve, key.d, curve.start))
  IN Ok(s, Bool(CurveHas(curve, key.x, key.y) /\ (Slots(s, this).type = NodeKeyPublic \/ (made.x = key.x /\ made.y = key.y))))
NodeKeyDetail(s, object, key) ==
  LET exponent == StreamBufferOf(s, BigTo(key.e, BigSize(key.e)))
      s1 == NodeSet(NodeSet(exponent.s, object, N("modulusLength"), IntV(BNBitLength(key.n))), object, N("publicExponent"), exponent.v)
  IN CASE NodeKeyIsRsa(key.name) -> (IF key.pss \in {Absent, NodeLostPss} THEN Ok(s1, object)
                                     ELSE Ok(NodeGive(s1, object, <<<<N("hashAlgorithm"), Str(NodeDigestRow(key.pss.hash)[2])>>, <<N("mgf1HashAlgorithm"), Str(NodeDigestRow(key.pss.mask)[2])>>, <<N("saltLength"), IntV(key.pss.salt)>>>>), object))
       [] key.name = "DSA" -> Ok(NodeGive(s, object, <<<<N("modulusLength"), IntV(BNBitLength(key.params[1]))>>, <<N("divisorLength"), IntV(BNBitLength(key.params[2]))>>>>), object)
       [] key.name = "EC" -> Ok(NodeSet(s, object, N("namedCurve"), Str(key.curve)), object)
       [] key.name = "DH" -> Ok(s, object)
       [] OTHER -> NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_KEYTYPE"), N("Invalid key type"))
Node_crypto_KeyObjectHandle_keyDetail(s, this, a) ==
  LET slots == Slots(s, this) IN IF slots.type = NodeKeySecret THEN Ok(NodeSet(s, a[1], N("length"), IntV(8 * Len(slots.secret))), a[1]) ELSE NodeKeyDetail(s, a[1], slots.key)
