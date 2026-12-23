\* The Web Cryptography API. An operation's result is [s, e, v]: e names the exception, or is "none", and v is one of
\*   [kind |-> "octets", octets], [kind |-> "flag", isTrue], [kind |-> "jwk", entries],
\*   [kind |-> "key", key], [kind |-> "pair", public, private]
\* where a key has the slots of a CryptoKey.
CryptoText ==
  ("RSASSA-PKCS1-v1_5" :> N("RSASSA-PKCS1-v1_5")) @@ ("RSA-PSS" :> N("RSA-PSS")) @@ ("RSA-OAEP" :> N("RSA-OAEP")) @@ ("ECDSA" :> N("ECDSA")) @@ ("ECDH" :> N("ECDH"))
  @@ ("Ed25519" :> N("Ed25519")) @@ ("X25519" :> N("X25519")) @@ ("Ed448" :> N("Ed448")) @@ ("X448" :> N("X448")) @@ ("AES-CTR" :> N("AES-CTR")) @@ ("AES-CBC" :> N("AES-CBC"))
  @@ ("AES-GCM" :> N("AES-GCM")) @@ ("AES-KW" :> N("AES-KW")) @@ ("HMAC" :> N("HMAC")) @@ ("SHA-1" :> N("SHA-1")) @@ ("SHA-256" :> N("SHA-256")) @@ ("SHA-384" :> N("SHA-384"))
  @@ ("SHA-512" :> N("SHA-512")) @@ ("HKDF" :> N("HKDF")) @@ ("PBKDF2" :> N("PBKDF2")) @@ ("P-256" :> N("P-256")) @@ ("P-384" :> N("P-384")) @@ ("P-521" :> N("P-521"))
  @@ ("encrypt" :> N("encrypt")) @@ ("decrypt" :> N("decrypt")) @@ ("sign" :> N("sign")) @@ ("verify" :> N("verify")) @@ ("deriveKey" :> N("deriveKey"))
  @@ ("deriveBits" :> N("deriveBits")) @@ ("wrapKey" :> N("wrapKey")) @@ ("unwrapKey" :> N("unwrapKey")) @@ ("encapsulateKey" :> N("encapsulateKey"))
  @@ ("encapsulateBits" :> N("encapsulateBits")) @@ ("decapsulateKey" :> N("decapsulateKey")) @@ ("decapsulateBits" :> N("decapsulateBits")) @@ ("public" :> N("public")) @@ ("private" :> N("private")) @@ ("secret" :> N("secret"))
  @@ ("SHA3-256" :> N("SHA3-256")) @@ ("SHA3-384" :> N("SHA3-384")) @@ ("SHA3-512" :> N("SHA3-512")) @@ ("cSHAKE128" :> N("cSHAKE128")) @@ ("cSHAKE256" :> N("cSHAKE256")) @@ ("TurboSHAKE128" :> N("TurboSHAKE128")) @@ ("TurboSHAKE256" :> N("TurboSHAKE256")) @@ ("KT128" :> N("KT128")) @@ ("KT256" :> N("KT256")) @@ ("KMAC128" :> N("KMAC128")) @@ ("KMAC256" :> N("KMAC256")) @@ ("AES-OCB" :> N("AES-OCB")) @@ ("ChaCha20-Poly1305" :> N("ChaCha20-Poly1305")) @@ ("Argon2d" :> N("Argon2d")) @@ ("Argon2i" :> N("Argon2i")) @@ ("Argon2id" :> N("Argon2id")) @@ ("ML-KEM-512" :> N("ML-KEM-512")) @@ ("ML-KEM-768" :> N("ML-KEM-768")) @@ ("ML-KEM-1024" :> N("ML-KEM-1024")) @@ ("ML-DSA-44" :> N("ML-DSA-44")) @@ ("ML-DSA-65" :> N("ML-DSA-65")) @@ ("ML-DSA-87" :> N("ML-DSA-87")) @@ ("MLKEM768-P256" :> N("MLKEM768-P256")) @@ ("MLKEM768-X25519" :> N("MLKEM768-X25519")) @@ ("MLKEM1024-P384" :> N("MLKEM1024-P384"))
CryptoUses == <<"encrypt", "decrypt", "sign", "verify", "deriveKey", "deriveBits", "wrapKey", "unwrapKey", "encapsulateKey", "encapsulateBits", "decapsulateKey", "decapsulateBits">>
CryptoUsesIn(items) == SelectSeq(CryptoUses, LAMBDA use : \E i \in DOMAIN items : items[i].value = CryptoText[use])
CryptoDigests == {"SHA-1", "SHA-256", "SHA-384", "SHA-512"}
CryptoRsa == {"RSASSA-PKCS1-v1_5", "RSA-PSS", "RSA-OAEP"}
CryptoCurves == {"ECDSA", "ECDH"}
CryptoEdwards == {"Ed25519", "Ed448"}
CryptoLadders == {"X25519", "X448"}
CryptoAes == {"AES-CTR", "AES-CBC", "AES-GCM", "AES-KW", "AES-OCB"}
CryptoArgons == {"Argon2d", "Argon2i", "Argon2id"}
CryptoDerivers == {"HKDF", "PBKDF2"} \cup CryptoArgons
CryptoMacs == {"KMAC128", "KMAC256"}
CryptoKems == {"ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"}
CryptoDuos == {"MLKEM768-P256", "MLKEM768-X25519", "MLKEM1024-P384"}
CryptoDsas == {"ML-DSA-44", "ML-DSA-65", "ML-DSA-87"}
CryptoSeeded == CryptoKems \cup CryptoDuos \cup CryptoDsas
CryptoSponges == {"SHA3-256", "SHA3-384", "SHA3-512"}
CryptoPaired == CryptoRsa \cup CryptoCurves \cup CryptoEdwards \cup CryptoLadders \cup CryptoSeeded
CryptoPublicUses(name) == CASE name = "RSA-OAEP" -> <<"encrypt", "wrapKey">> [] name = "ECDH" \/ name \in CryptoLadders -> <<>>
                            [] name \in CryptoKems \cup CryptoDuos -> <<"encapsulateKey", "encapsulateBits">> [] OTHER -> <<"verify">>
CryptoPrivateUses(name) == CASE name = "RSA-OAEP" -> <<"decrypt", "unwrapKey">> [] name = "ECDH" \/ name \in CryptoLadders -> <<"deriveKey", "deriveBits">>
                             [] name \in CryptoKems \cup CryptoDuos -> <<"decapsulateKey", "decapsulateBits">> [] OTHER -> <<"sign">>
CryptoSecretUses(name) ==
  CASE name = "AES-KW" -> <<"wrapKey", "unwrapKey">> [] name \in CryptoAes \cup {"ChaCha20-Poly1305"} -> <<"encrypt", "decrypt", "wrapKey", "unwrapKey">>
    [] name \in CryptoDerivers -> <<"deriveKey", "deriveBits">> [] OTHER -> <<"sign", "verify">>
CryptoHas(items, item) == \E i \in DOMAIN items : items[i] = item
CryptoFits(uses, allowed) == \A i \in DOMAIN uses : CryptoHas(allowed, uses[i])

\* The dictionary that each operation takes for the algorithms that support it.
CryptoTypes(op) ==
  LET Each(names, type) == [name \in names |-> type]
      signers == {"RSASSA-PKCS1-v1_5", "Ed25519", "HMAC"}
      sealed == Each({"AES-OCB", "ChaCha20-Poly1305"}, "AeadParams")
      plain == CryptoEdwards \cup CryptoLadders \cup CryptoSeeded \cup {"ChaCha20-Poly1305"}
  IN CASE op \in {"encrypt", "decrypt"} -> ("RSA-OAEP" :> "RsaOaepParams") @@ ("AES-CTR" :> "AesCtrParams") @@ ("AES-CBC" :> "AesCbcParams") @@ ("AES-GCM" :> "AesGcmParams") @@ sealed
       [] op \in {"sign", "verify"} -> Each(signers, "Algorithm") @@ ("RSA-PSS" :> "RsaPssParams") @@ ("ECDSA" :> "EcdsaParams") @@ ("Ed448" :> "Ed448Params") @@ Each(CryptoDsas, "ContextParams") @@ Each(CryptoMacs, "KmacParams")
       [] op = "digest" -> Each(CryptoDigests \cup CryptoSponges, "Algorithm") @@ Each({"cSHAKE128", "cSHAKE256"}, "CShakeParams") @@ Each({"TurboSHAKE128", "TurboSHAKE256"}, "TurboShakeParams") @@ Each({"KT128", "KT256"}, "KangarooTwelveParams")
       [] op = "hash" -> Each(CryptoDigests, "Algorithm")
       [] op = "deriveBits" -> Each({"ECDH"} \cup CryptoLadders, "EcdhKeyDeriveParams") @@ ("HKDF" :> "HkdfParams") @@ ("PBKDF2" :> "Pbkdf2Params") @@ Each(CryptoArgons, "Argon2Params")
       [] op \in {"wrapKey", "unwrapKey"} -> ("AES-KW" :> "Algorithm")
       [] op \in {"encapsulate", "decapsulate"} -> Each(CryptoKems \cup CryptoDuos, "Algorithm")
       [] op = "getPublicKey" -> Each(CryptoPaired, "Algorithm")
       [] op = "exportKey" -> Each(CryptoPaired \cup CryptoAes \cup CryptoMacs \cup {"HMAC", "ChaCha20-Poly1305"}, "Algorithm")
       [] op = "generateKey" -> Each(CryptoRsa, "RsaHashedKeyGenParams") @@ Each(CryptoCurves, "EcKeyGenParams") @@ Each(plain, "Algorithm") @@ Each(CryptoAes, "AesKeyGenParams") @@ ("HMAC" :> "HmacKeyGenParams") @@ Each(CryptoMacs, "KmacKeyGenParams")
       [] op = "importKey" -> Each(CryptoRsa, "RsaHashedImportParams") @@ Each(CryptoCurves, "EcKeyImportParams") @@ Each(plain \cup CryptoAes \cup CryptoDerivers, "Algorithm") @@ ("HMAC" :> "HmacImportParams") @@ Each(CryptoMacs, "KmacImportParams")
       [] OTHER -> Each(CryptoAes, "AesDerivedKeyParams") @@ ("HMAC" :> "HmacImportParams") @@ Each(CryptoMacs, "KmacImportParams") @@ Each(CryptoDerivers \cup {"ChaCha20-Poly1305"}, "Algorithm")
CryptoNamed(units, names) == LET upper == WebUpper(units) IN {name \in names : WebUpper(CryptoText[name]) = upper}
CryptoNumbers == {"modulusLength", "saltLength", "length", "tagLength", "iterations", "outputLength", "domainSeparation", "parallelism", "memory", "passes", "version"}
\* Normalizing an algorithm (§18.4.4). The value is a record of the dictionary's members, with octets for buffers
\* and names for the hash and the curve.
CryptoNorm(s, v, op) ==
  LET bare == OrdinaryObjectCreate(s, Null)
      isText == v.type = "string"
      object == IF isText THEN Val(bare) ELSE v
      first == WebConvert(IF isText THEN CreateDataProperty(bare.s, object, SV("name"), v).s ELSE s, object, [k |-> "dictionary", name |-> "Algorithm"])
      types == CryptoTypes(op)
      names == CryptoNamed(Val(first).name.value, DOMAIN types)
      name == CHOOSE x \in names : TRUE
      whole == WebConvert(first.s, object, [k |-> "dictionary", name |-> types[name]])
      d == Val(whole)
      Read(key) ==
        CASE key = "name" -> name
          [] key \in CryptoNumbers -> NumToInt(d[key].value)
          [] key = "namedCurve" -> (LET curves == {curve \in CurveNames : CryptoText[curve] = d[key].value} IN IF curves = {} THEN "none" ELSE CHOOSE curve \in curves : TRUE)
          [] key \in {"public", "hash"} -> d[key]
          [] OTHER -> WebSourceBytes(whole.s, d[key])
      plain == [key \in DOMAIN d |-> Read(key)]
      hash == CryptoNorm(whole.s, d.hash, "hash")
  IN IF IsAbrupt(first) THEN first ELSE IF names = {} THEN WebThrow(first.s, "NotSupportedError") ELSE IF IsAbrupt(whole) THEN whole
     ELSE IF "hash" \notin DOMAIN d THEN Ok(whole.s, plain) ELSE IF IsAbrupt(hash) THEN hash ELSE Ok(hash.s, [plain EXCEPT !.hash = Val(hash).name])
CryptoNormEither(s, v, op, other) == LET one == CryptoNorm(s, v, op) IN IF IsAbrupt(one) THEN CryptoNorm(one.s, v, other) ELSE one

CryptoBad(s, e) == [s |-> s, e |-> e, v |-> Absent]
CryptoGood(s, v) == [s |-> s, e |-> "none", v |-> v]
CryptoOctets(s, octets) == IF octets = Empty THEN CryptoBad(s, "OperationError") ELSE CryptoGood(s, [kind |-> "octets", octets |-> octets])
CryptoFlag(s, isTrue) == CryptoGood(s, [kind |-> "flag", isTrue |-> isTrue])
CryptoKeyOf(s, type, algorithm, handle) ==
  CryptoGood(s, [kind |-> "key", key |-> [type |-> type, extractable |-> True, algorithm |-> algorithm, usages |-> <<>>, handle |-> handle]])
\* Returns a promise, which a task settles.
CryptoSettle(r) ==
  LET promise == StreamNewPromise(r.s) IN Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "crypto", promise |-> promise.v, e |-> r.e, v |-> r.v]).s, promise.v)
CryptoValue(s, v) ==
  LET public == WebAlloc(s, "CryptoKey", v.public)
      private == WebAlloc(public.s, "CryptoKey", v.private)
      inner == IF v.shared.kind = "key" THEN WebAlloc(s, "CryptoKey", v.shared.key) ELSE StreamBufferOf(s, v.shared.octets)
  IN CASE v.kind = "octets" -> StreamBufferOf(s, v.octets)
       [] v.kind = "flag" -> [s |-> s, v |-> Bool(v.isTrue)]
       [] v.kind = "key" -> WebAlloc(s, "CryptoKey", v.key)
       [] v.kind = "pair" -> WebRecord(private.s, <<<<SV("privateKey"), private.v>>, <<SV("publicKey"), public.v>>>>)
       [] v.kind = "wrapped" -> WebRecord(StreamBufferOf(inner.s, v.cipher).s, <<<<SV("sharedKey"), inner.v>>, <<SV("ciphertext"), StreamBufferOf(inner.s, v.cipher).v>>>>)
       [] v.kind = "jwk" -> CryptoJwkObject(s, v.entries, 1, <<>>)
CryptoRunTask(s, task) ==
  LET error == IF task.e = "TypeError" THEN LET thrown == ThrowTypeError(s) IN [s |-> thrown.s, v |-> thrown.c.value] ELSE WebException(s, task.e, WebExceptionNames[task.e])
      value == CryptoValue(s, task.v)
  IN IF task.e = "none" THEN StreamResolve(value.s, task.promise, value.v) ELSE StreamReject(error.s, task.promise, error.v)
CryptoOctetsFrom(s, count, acc) ==
  LET next == NumRem(NumMul(WebState(s).random, NumFromInt(16807)), NumFromInt(2147483647))
      number == NumToInt(next)
  IN IF Len(acc) >= count THEN [s |-> s, v |-> SubSeq(acc, 1, count)]
     ELSE CryptoOctetsFrom(SetWebState(s, [random |-> next]), count, acc \o <<(number \div 4096) % 256, (number \div 1048576) % 256>>)
CryptoRandom(s, count) == CryptoOctetsFrom(s, count, <<>>)
\* A random number from 1 to less than a limit.
CryptoRandomBelow(s, limit) ==
  LET got == CryptoRandom(s, BigSize(limit) + 8) IN [s |-> got.s, v |-> BNAdd(BigRest(BigFrom(got.v), BNSub(limit, <<1>>)), <<1>>)]

\* DER (X.690), an item of which is [tag, body].
DerSize(size) == CASE size < 128 -> <<size>> [] size < 256 -> <<129, size>> [] OTHER -> <<130, size \div 256, size % 256>>
DerItem(tag, body) == <<tag>> \o DerSize(Len(body)) \o body
DerNumber(number) == LET octets == BigTo(number, IF number = <<>> THEN 1 ELSE BigSize(number)) IN DerItem(2, IF octets[1] >= 128 THEN <<0>> \o octets ELSE octets)
\* The items that some octets are, or Empty.
DerItemsFrom(octets, at, acc) ==
  LET mark == octets[at + 1]
      more == IF mark < 128 THEN 0 ELSE mark - 128
      size == IF more = 0 THEN mark ELSE WebFold(LAMBDA sum, octet : 256 * sum + octet, 0, FetchAt(octets, at + 2, more))
      start == at + 2 + more
      isWhole == IF at + 1 > Len(octets) THEN FALSE ELSE IF mark = 128 \/ more > 3 \/ start > Len(octets) + 1 THEN FALSE
                 ELSE (more = 0 \/ (size >= 128 /\ octets[at + 2] # 0)) /\ start + size - 1 <= Len(octets)
  IN IF at > Len(octets) THEN acc ELSE IF ~isWhole THEN Empty ELSE DerItemsFrom(octets, start + size, Append(acc, [tag |-> octets[at], body |-> SubSeq(octets, start, start + size - 1)]))
DerItems(octets) == DerItemsFrom(octets, 1, <<>>)
DerHas(items, tags) == IF items = Empty THEN FALSE ELSE Len(items) >= Len(tags) /\ \A i \in DOMAIN tags : items[i].tag = tags[i]
\* The items of the one sequence that some octets are, or Empty.
DerSequence(octets) == LET items == DerItems(octets) IN IF ~DerHas(items, <<48>>) THEN Empty ELSE IF Len(items) # 1 THEN Empty ELSE DerItems(items[1].body)
DerIsNatural(item) ==
  LET body == item.body IN IF item.tag # 2 \/ body = <<>> THEN FALSE ELSE body[1] < 128 /\ (Len(body) = 1 \/ body[1] # 0 \/ body[2] >= 128)
DerNaturals(octets, count) ==
  LET items == DerSequence(octets) IN
  IF items = Empty THEN Empty ELSE IF Len(items) # count \/ \E i \in DOMAIN items : ~DerIsNatural(items[i]) THEN Empty ELSE [i \in DOMAIN items |-> BigFrom(items[i].body)]
DerAlgorithm(body, key) ==
  LET items == DerItems(body) IN
  IF ~DerHas(items, <<6>>) THEN Empty ELSE IF Len(items) > 2 THEN Empty ELSE [oid |-> items[1].body, params |-> IF Len(items) = 2 THEN items[2] ELSE Absent, key |-> key]
\* A subjectPublicKeyInfo and a privateKeyInfo, as [oid, params, key], or Empty.
DerPublic(octets) ==
  LET items == DerSequence(octets) IN
  IF ~DerHas(items, <<48, 3>>) THEN Empty ELSE IF Len(items) # 2 \/ items[2].body = <<>> THEN Empty ELSE IF items[2].body[1] # 0 THEN Empty
  ELSE DerAlgorithm(items[1].body, Tail(items[2].body))
DerPrivate(octets) ==
  LET items == DerSequence(octets) IN
  IF ~DerHas(items, <<2, 48, 4>>) THEN Empty ELSE IF items[1].body # <<0>> \/ Len(items) > 4 THEN Empty ELSE IF Len(items) = 4 /\ items[Len(items)].tag # 160 THEN Empty
  ELSE DerAlgorithm(items[2].body, items[3].body)
DerNull == <<5, 0>>
DerPublicOf(oid, params, key) == DerItem(48, DerItem(48, DerItem(6, oid) \o params) \o DerItem(3, <<0>> \o key))
DerPrivateOf(oid, params, key) == DerItem(48, <<2, 1, 0>> \o DerItem(48, DerItem(6, oid) \o params) \o DerItem(4, key))
CryptoOids ==
  ("RSA" :> DigestHexOctets(N("2a864886f70d010101"))) @@ ("EC" :> DigestHexOctets(N("2a8648ce3d0201"))) @@ ("P-256" :> DigestHexOctets(N("2a8648ce3d030107")))
  @@ ("P-384" :> DigestHexOctets(N("2b81040022"))) @@ ("P-521" :> DigestHexOctets(N("2b81040023"))) @@ ("X25519" :> DigestHexOctets(N("2b656e"))) @@ ("X448" :> DigestHexOctets(N("2b656f")))
  @@ ("Ed25519" :> DigestHexOctets(N("2b6570"))) @@ ("Ed448" :> DigestHexOctets(N("2b6571")))
  @@ ("ML-KEM-512" :> DigestHexOctets(N("608648016503040401"))) @@ ("ML-KEM-768" :> DigestHexOctets(N("608648016503040402"))) @@ ("ML-KEM-1024" :> DigestHexOctets(N("608648016503040403")))
  @@ ("ML-DSA-44" :> DigestHexOctets(N("608648016503040311"))) @@ ("ML-DSA-65" :> DigestHexOctets(N("608648016503040312"))) @@ ("ML-DSA-87" :> DigestHexOctets(N("608648016503040313")))

\* JSON Web Keys (RFC 7517 and RFC 7518). An exported one is a list of <<name, kind, value>>, in the order of the names.
CryptoUrl(octets) == EncodeBase64(octets, 1, Base64UrlDigits, TRUE)
\* The octets of a member, or Empty where it is missing or isn't base64url without padding.
CryptoUnurl(jwk, key) ==
  LET units == jwk[key].value
      decoded == FromBase64(units, "base64url", "loose", Len(units) + 1)
      isPlain == \A i \in DOMAIN units : units[i] \in (48..57) \cup (65..90) \cup (97..122) \cup {45, 95}
  IN IF key \notin DOMAIN jwk THEN Empty ELSE IF ~isPlain \/ Len(units) % 4 = 1 THEN Empty ELSE decoded.bytes
CryptoUnurlNumber(jwk, key) == LET octets == CryptoUnurl(jwk, key) IN IF octets = Empty THEN Empty ELSE BigFrom(octets)
CryptoUrlNumber(number) == CryptoUrl(BigTo(number, BigSize(number)))
CryptoJwkIs(jwk, key, units) == IF key \in DOMAIN jwk THEN jwk[key].value = units ELSE FALSE
CryptoJwkMay(jwk, key, units) == key \notin DOMAIN jwk \/ CryptoJwkIs(jwk, key, units)
CryptoJwkFits(jwk, use, extractable, uses) ==
  LET ops == [i \in DOMAIN jwk.key_ops |-> jwk.key_ops[i].value]
      opsFit == IF "key_ops" \notin DOMAIN jwk THEN TRUE
                ELSE (\A i, j \in DOMAIN ops : i = j \/ ops[i] # ops[j]) /\ (\A i \in DOMAIN uses : \E j \in DOMAIN ops : ops[j] = CryptoText[uses[i]])
  IN (uses = <<>> \/ CryptoJwkMay(jwk, "use", use)) /\ opsFit /\ ~(IF "ext" \in DOMAIN jwk THEN jwk.ext = False /\ extractable = True ELSE FALSE)
CryptoJwkText(name, units) == <<name, "text", units>>
CryptoJwkOf(slots, before, after) ==
  before \o <<<<N("ext"), "flag", slots.extractable>>>> \o SelectSeq(after, LAMBDA entry : LexLess(entry[1], N("key_ops")))
  \o <<<<N("key_ops"), "list", [i \in DOMAIN slots.usages |-> CryptoText[slots.usages[i]]]>>>> \o SelectSeq(after, LAMBDA entry : ~LexLess(entry[1], N("key_ops")))
CryptoJwkObject(s, entries, i, acc) ==
  LET entry == entries[i]
      list == CreateArrayFromList(s, [j \in DOMAIN entry[3] |-> Str(entry[3][j])])
      isList == entry[2] = "list"
      value == CASE isList -> Val(list) [] entry[2] = "flag" -> entry[3] [] OTHER -> Str(entry[3])
  IN IF i > Len(entries) THEN WebRecord(s, acc) ELSE CryptoJwkObject(IF isList THEN list.s ELSE s, entries, i + 1, Append(acc, <<Str(entry[1]), value>>))
CryptoJwkJson(entries) ==
  LET Value(entry) == CASE entry[2] = "text" -> QuoteJSONString(entry[3]) [] entry[2] = "flag" -> (IF entry[3] = True THEN N("true") ELSE N("false"))
                        [] OTHER -> <<91>> \o JoinUnits([i \in DOMAIN entry[3] |-> QuoteJSONString(entry[3][i])], <<44>>) \o <<93>>
  IN WebUtf8Encode(<<123>> \o JoinUnits([i \in DOMAIN entries |-> QuoteJSONString(entries[i][1]) \o <<58>> \o Value(entries[i])], <<44>>) \o <<125>>)

\* Importing. A key comes with its algorithm, and CryptoImport checks and sets the rest.
CryptoRsaHashes == [RS |-> <<N("RS1"), N("RS256"), N("RS384"), N("RS512")>>, PS |-> <<N("PS1"), N("PS256"), N("PS384"), N("PS512")>>,
                    OAEP |-> <<N("RSA-OAEP"), N("RSA-OAEP-256"), N("RSA-OAEP-384"), N("RSA-OAEP-512")>>, HS |-> <<N("HS1"), N("HS256"), N("HS384"), N("HS512")>>]
CryptoHashRank(hash) == CASE hash = "SHA-1" -> 1 [] hash = "SHA-256" -> 2 [] hash = "SHA-384" -> 3 [] OTHER -> 4
CryptoRsaTag(name, hash) == CryptoRsaHashes[CASE name = "RSA-PSS" -> "PS" [] name = "RSA-OAEP" -> "OAEP" [] OTHER -> "RS"][CryptoHashRank(hash)]
CryptoRsaAlgorithm(alg, key) ==
  [name |-> alg.name, modulusLength |-> BNBitLength(key.n), publicExponent |-> BigTo(key.e, IF key.e = <<>> THEN 1 ELSE BigSize(key.e)), hash |-> alg.hash]
CryptoImportRsa(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      Make(key, type) == IF key = Empty THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, type, CryptoRsaAlgorithm(alg, key), key)
      Public(n, e) == IF n = Empty \/ e = Empty THEN Empty ELSE IF ~BNIsOdd(n) \/ ~BNIsOdd(e) \/ e = <<1>> \/ ~BigLess(e, n) THEN Empty ELSE [n |-> n, e |-> e]
      Private(parts) ==
        IF \E i \in DOMAIN parts : parts[i] = Empty THEN Empty
        ELSE IF Public(parts[1], parts[2]) = Empty THEN Empty ELSE IF BNMul(parts[4], parts[5]) # parts[1] THEN Empty
        ELSE [n |-> parts[1], e |-> parts[2], d |-> parts[3], p |-> parts[4], q |-> parts[5], dp |-> parts[6], dq |-> parts[7], qi |-> parts[8]]
      outer == IF format = "spki" THEN DerPublic(data) ELSE DerPrivate(data)
      isRsa == IF outer = Empty THEN FALSE ELSE outer.oid = CryptoOids["RSA"]
      numbers == DerNaturals(outer.key, IF format = "spki" THEN 2 ELSE 9)
      hasSecret == "d" \in DOMAIN data
      Field(key) == CryptoUnurlNumber(data, key)
  IN CASE format = "spki" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isRsa THEN CryptoBad(s, "DataError") ELSE IF numbers = Empty THEN CryptoBad(s, "DataError")
                              ELSE Make(Public(numbers[1], numbers[2]), "public"))
       [] format = "pkcs8" -> (IF ~CryptoFits(uses, CryptoPrivateUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isRsa THEN CryptoBad(s, "DataError") ELSE IF numbers = Empty THEN CryptoBad(s, "DataError")
                               ELSE IF numbers[1] # <<>> THEN CryptoBad(s, "DataError") ELSE Make(Private(Tail(numbers)), "private"))
       [] format = "jwk" ->
            (IF ~CryptoFits(uses, IF hasSecret THEN CryptoPrivateUses(name) ELSE CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError")
             ELSE IF ~CryptoJwkIs(data, "kty", N("RSA")) \/ ~CryptoJwkFits(data, IF name = "RSA-OAEP" THEN N("enc") ELSE N("sig"), extractable, uses)
                     \/ ~CryptoJwkMay(data, "alg", CryptoRsaTag(name, alg.hash)) \/ "oth" \in DOMAIN data THEN CryptoBad(s, "DataError")
             ELSE IF hasSecret THEN Make(Private(<<Field("n"), Field("e"), Field("d"), Field("p"), Field("q"), Field("dp"), Field("dq"), Field("qi")>>), "private")
             ELSE Make(Public(Field("n"), Field("e")), "public"))
       [] OTHER -> CryptoBad(s, "NotSupportedError")
CryptoCurveTags == ("P-256" :> N("ES256")) @@ ("P-384" :> N("ES384")) @@ ("P-521" :> N("ES512"))
CryptoCurveSecret(curve, octets, x, y) ==
  LET number == BigFrom(octets)
      point == CurvePlain(curve, CurveTimes(curve, number, curve.start))
  IN IF octets = Empty THEN Empty ELSE IF Len(octets) # curve.size \/ number = <<>> \/ ~BigLess(number, curve.order.modulus) THEN Empty
     ELSE IF x # Absent THEN (IF point.x = x /\ point.y = y THEN [d |-> number, x |-> x, y |-> y] ELSE Empty) ELSE [d |-> number, x |-> point.x, y |-> point.y]
CryptoImportCurve(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      curve == CurveOf(alg.namedCurve)
      Make(key, type) == IF key = Empty THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, type, [name |-> name, namedCurve |-> alg.namedCurve], key)
      Public(octets) == IF octets = <<>> THEN Empty ELSE LET point == CurveRead(curve, octets) IN IF point = Empty THEN Empty ELSE [x |-> point.x, y |-> point.y]
      params == [tag |-> 6, body |-> CryptoOids[alg.namedCurve]]
      outer == IF format = "spki" THEN DerPublic(data) ELSE DerPrivate(data)
      isCurve == IF outer = Empty THEN FALSE ELSE IF outer.params = Absent THEN FALSE ELSE outer.oid = CryptoOids["EC"] /\ outer.params = params
      items == DerSequence(outer.key)
      extras == SubSeq(items, 3, Len(items))
      Extra(tag) == LET found == SelectSeq(extras, LAMBDA item : item.tag = tag) IN IF found = <<>> THEN Absent ELSE DerItems(found[1].body)
      given == Extra(161)
      point == IF given = Absent THEN Absent ELSE IF ~DerHas(given, <<3>>) THEN Empty ELSE IF given[1].body = <<>> THEN Empty ELSE Public(Tail(given[1].body))
      Secret ==
        IF ~DerHas(items, <<2, 4>>) THEN Empty ELSE IF items[1].body # <<1>> \/ \E i \in DOMAIN extras : extras[i].tag \notin {160, 161} THEN Empty
        ELSE IF Extra(160) # Absent /\ Extra(160) # <<params>> THEN Empty ELSE IF point = Empty THEN Empty
        ELSE CryptoCurveSecret(curve, items[2].body, IF point = Absent THEN Absent ELSE point.x, IF point = Absent THEN Absent ELSE point.y)
      hasSecret == "d" \in DOMAIN data
      x == CryptoUnurl(data, "x")
      y == CryptoUnurl(data, "y")
      isWhole == IF x = Empty \/ y = Empty THEN FALSE ELSE Len(x) = curve.size /\ Len(y) = curve.size
      whole == IF isWhole THEN Public(<<4>> \o x \o y) ELSE Empty
      tag == IF "alg" \notin DOMAIN data \/ name = "ECDH" THEN TRUE ELSE data["alg"].value = CryptoCurveTags[alg.namedCurve]
  IN CASE alg.namedCurve = "none" -> CryptoBad(s, "NotSupportedError")
       [] format = "spki" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isCurve THEN CryptoBad(s, "DataError") ELSE Make(Public(outer.key), "public"))
       [] format = "pkcs8" -> (IF ~CryptoFits(uses, CryptoPrivateUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isCurve THEN CryptoBad(s, "DataError") ELSE Make(Secret, "private"))
       [] format = "raw" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE Make(Public(data), "public"))
       [] format = "jwk" ->
            (IF ~CryptoFits(uses, IF hasSecret THEN CryptoPrivateUses(name) ELSE CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError")
             ELSE IF ~CryptoJwkIs(data, "kty", N("EC")) \/ ~CryptoJwkFits(data, IF name = "ECDH" THEN N("enc") ELSE N("sig"), extractable, uses)
                     \/ ~CryptoJwkIs(data, "crv", CryptoText[alg.namedCurve]) \/ ~tag \/ whole = Empty THEN CryptoBad(s, "DataError")
             ELSE IF hasSecret THEN Make(CryptoCurveSecret(curve, CryptoUnurl(data, "d"), whole.x, whole.y), "private") ELSE Make(whole, "public"))
       [] OTHER -> CryptoBad(s, "NotSupportedError")
CryptoPairSize(name) == CASE name = "Ed448" -> 57 [] name = "X448" -> 56 [] OTHER -> 32
CryptoPairPublic(name, secret) == IF name \in CryptoEdwards THEN EdwardsPublic(name, secret) ELSE LadderPublic(name, secret)
CryptoImportPair(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      size == CryptoPairSize(name)
      IsWhole(octets) == IF octets = Empty THEN FALSE ELSE Len(octets) = size
      Make(key, type) == IF key = Empty THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, type, [name |-> name], key)
      Public(octets) == IF IsWhole(octets) THEN [public |-> octets] ELSE Empty
      Private(octets) == IF IsWhole(octets) THEN [secret |-> octets, public |-> CryptoPairPublic(name, octets)] ELSE Empty
      outer == IF format = "spki" THEN DerPublic(data) ELSE DerPrivate(data)
      isPair == IF outer = Empty THEN FALSE ELSE outer.oid = CryptoOids[name] /\ outer.params = Absent
      items == DerItems(outer.key)
      hasSecret == "d" \in DOMAIN data
      x == CryptoUnurl(data, "x")
      secret == Private(CryptoUnurl(data, "d"))
      isEdwards == name \in CryptoEdwards
      tag == IF ~isEdwards \/ "alg" \notin DOMAIN data THEN TRUE ELSE data["alg"].value \in {CryptoText[name], N("EdDSA")}
  IN CASE format = "spki" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isPair THEN CryptoBad(s, "DataError") ELSE Make(Public(outer.key), "public"))
       [] format = "pkcs8" -> (IF ~CryptoFits(uses, CryptoPrivateUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isPair THEN CryptoBad(s, "DataError")
                               ELSE IF ~DerHas(items, <<4>>) THEN CryptoBad(s, "DataError") ELSE IF Len(items) # 1 THEN CryptoBad(s, "DataError") ELSE Make(Private(items[1].body), "private"))
       [] format = "raw" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE Make(Public(data), "public"))
       [] format = "jwk" ->
            (IF ~CryptoFits(uses, IF hasSecret THEN CryptoPrivateUses(name) ELSE CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError")
             ELSE IF ~CryptoJwkIs(data, "kty", N("OKP")) \/ ~CryptoJwkIs(data, "crv", CryptoText[name]) \/ ~tag
                     \/ ~CryptoJwkFits(data, IF isEdwards THEN N("sig") ELSE N("enc"), extractable, uses) \/ ~IsWhole(x) THEN CryptoBad(s, "DataError")
             ELSE IF ~hasSecret THEN Make(Public(x), "public") ELSE IF secret = Empty THEN CryptoBad(s, "DataError") ELSE IF secret.public # x THEN CryptoBad(s, "DataError") ELSE Make(secret, "private"))
       [] OTHER -> CryptoBad(s, "NotSupportedError")
CryptoAesTag(name, bits) ==
  (CASE bits = 128 -> N("A128") [] bits = 192 -> N("A192") [] OTHER -> N("A256")) \o (CASE name = "AES-CTR" -> N("CTR") [] name = "AES-CBC" -> N("CBC") [] name = "AES-GCM" -> N("GCM") [] name = "AES-OCB" -> N("OCB") [] OTHER -> N("KW"))
CryptoImportSecret(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      isAes == name \in CryptoAes
      isCipher == isAes \/ name = "ChaCha20-Poly1305"
      octets == IF format = "jwk" THEN CryptoUnurl(data, "k") ELSE data
      bits == 8 * Len(octets)
      isGood == format = "raw" \/ (CryptoJwkIs(data, "kty", N("oct")) /\ octets # Empty /\ CryptoJwkFits(data, IF isCipher THEN N("enc") ELSE N("sig"), extractable, uses))
      IsTagged(tag) == format = "raw" \/ CryptoJwkMay(data, "alg", tag)
      length == IF "length" \in DOMAIN alg THEN alg.length ELSE bits
      kept == [octets EXCEPT ![Len(octets)] = @ - (@ % 2 ^ (bits - length))]
      maced == IF bits = 0 THEN octets ELSE SpongeCut(octets, length)
  IN CASE name = "HMAC" /\ length = 0 /\ "length" \in DOMAIN alg -> CryptoBad(s, "DataError")
       [] name \in CryptoDerivers /\ format # "raw" -> CryptoBad(s, "NotSupportedError")
       [] ~CryptoFits(uses, CryptoSecretUses(name)) -> CryptoBad(s, "SyntaxError")
       [] name \in CryptoDerivers -> (IF extractable = True THEN CryptoBad(s, "SyntaxError") ELSE CryptoKeyOf(s, "secret", [name |-> name], data))
       [] format \notin {"raw", "jwk"} -> CryptoBad(s, "NotSupportedError")
       [] ~isGood -> CryptoBad(s, "DataError")
       [] isAes -> (IF bits \notin {128, 192, 256} THEN CryptoBad(s, "DataError") ELSE IF ~IsTagged(CryptoAesTag(name, bits)) THEN CryptoBad(s, "DataError")
                    ELSE CryptoKeyOf(s, "secret", [name |-> name, length |-> bits], octets))
       [] isCipher -> (IF bits # 256 \/ ~IsTagged(N("C20P")) THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, "secret", [name |-> name], octets))
       [] name \in CryptoMacs -> (IF length > bits \/ length <= bits - 8 \/ ~IsTagged(IF name = "KMAC128" THEN N("K128") ELSE N("K256")) THEN CryptoBad(s, "DataError")
                                  ELSE CryptoKeyOf(s, "secret", [name |-> name, length |-> length], maced))
       [] OTHER -> (IF bits = 0 \/ length > bits \/ length <= bits - 8 \/ ~IsTagged(CryptoRsaHashes.HS[CryptoHashRank(alg.hash)]) THEN CryptoBad(s, "DataError")
                    ELSE CryptoKeyOf(s, "secret", [name |-> name, hash |-> alg.hash, length |-> length], kept))
\* A key that is made from a seed.
CryptoSeedSize(name) == IF name \in CryptoKems THEN 64 ELSE 32
CryptoPublicSize(name) == CASE name \in CryptoKems -> KemPublicSize(name) [] name \in CryptoDuos -> DuoPublicSize(name) [] OTHER -> DsaPublicSize(name)
CryptoSeedKeys(name, seed) == CASE name \in CryptoKems -> KemKeys(name, seed) [] name \in CryptoDuos -> DuoKeys(name, seed) [] OTHER -> DsaKeys(name, seed)
CryptoImportSeeded(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      hasSecret == "priv" \in DOMAIN data
      Public(octets) ==
        IF octets = Empty THEN CryptoBad(s, "DataError") ELSE IF Len(octets) # CryptoPublicSize(name) THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, "public", [name |-> name], [public |-> octets])
      Private(seed, pub) ==
        LET key == CryptoSeedKeys(name, seed) IN
        IF seed = Empty THEN CryptoBad(s, "DataError") ELSE IF Len(seed) # CryptoSeedSize(name) THEN CryptoBad(s, "DataError") ELSE IF key = Empty THEN CryptoBad(s, "OperationError")
        ELSE IF pub # Absent /\ pub # key.public THEN CryptoBad(s, "DataError") ELSE CryptoKeyOf(s, "private", [name |-> name], key)
      outer == IF format = "spki" THEN DerPublic(data) ELSE DerPrivate(data)
      isKnown == IF outer = Empty THEN FALSE ELSE outer.oid = CryptoOids[name] /\ outer.params = Absent
      items == DerItems(outer.key)
      isJoined == name \in CryptoDuos
      isSealing == name \notin CryptoDsas
  IN CASE format = "raw-public" -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE Public(data))
       [] format = "raw-seed" -> (IF ~CryptoFits(uses, CryptoPrivateUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE Private(data, Absent))
       [] format = "spki" /\ ~isJoined -> (IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isKnown THEN CryptoBad(s, "DataError") ELSE Public(outer.key))
       [] format = "pkcs8" /\ ~isJoined ->
            (IF ~CryptoFits(uses, CryptoPrivateUses(name)) THEN CryptoBad(s, "SyntaxError") ELSE IF ~isKnown THEN CryptoBad(s, "DataError")
             ELSE IF items = Empty THEN CryptoBad(s, "DataError") ELSE IF Len(items) # 1 THEN CryptoBad(s, "DataError") ELSE IF items[1].tag \in {4, 48} THEN CryptoBad(s, "NotSupportedError")
             ELSE IF items[1].tag # 128 THEN CryptoBad(s, "DataError") ELSE Private(items[1].body, Absent))
       [] format = "jwk" ->
            (IF ~CryptoFits(uses, IF hasSecret THEN CryptoPrivateUses(name) ELSE CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError")
             ELSE IF ~CryptoJwkIs(data, "kty", N("AKP")) \/ ~CryptoJwkIs(data, "alg", CryptoText[name]) \/ ~CryptoJwkFits(data, IF isSealing THEN N("enc") ELSE N("sig"), extractable, uses) THEN CryptoBad(s, "DataError")
             ELSE IF hasSecret THEN Private(CryptoUnurl(data, "priv"), CryptoUnurl(data, "pub")) ELSE Public(CryptoUnurl(data, "pub")))
       [] OTHER -> CryptoBad(s, "NotSupportedError")
\* The older algorithms take "raw" for the raw format, and the newer ones say which key it is.
CryptoPlainFormat(name, format) ==
  LET isOld == name \notin {"AES-OCB", "ChaCha20-Poly1305"} \cup CryptoMacs \cup CryptoArgons \cup CryptoSeeded IN
  IF format = "raw" THEN (IF isOld THEN "raw" ELSE "other")
  ELSE IF format = "raw-secret" /\ name \notin CryptoPaired THEN "raw" ELSE IF format = "raw-public" /\ isOld /\ name \in CryptoPaired THEN "raw" ELSE format
CryptoImportOf(s, format, data, alg, extractable, uses) ==
  LET name == alg.name
      plain == CryptoPlainFormat(name, format)
  IN CASE name \in CryptoRsa -> CryptoImportRsa(s, plain, data, alg, extractable, uses)
       [] name \in CryptoCurves -> CryptoImportCurve(s, plain, data, alg, extractable, uses)
       [] name \in CryptoEdwards \cup CryptoLadders -> CryptoImportPair(s, plain, data, alg, extractable, uses)
       [] name \in CryptoSeeded -> CryptoImportSeeded(s, plain, data, alg, extractable, uses)
       [] OTHER -> CryptoImportSecret(s, plain, data, alg, extractable, uses)
CryptoImport(s, format, data, alg, extractable, uses) ==
  LET r == CryptoImportOf(s, format, data, alg, extractable, uses) IN
  IF r.e # "none" THEN r ELSE IF uses = <<>> /\ r.v.key.type # "public" THEN CryptoBad(r.s, "SyntaxError")
  ELSE CryptoGood(r.s, [r.v EXCEPT !.key.extractable = extractable, !.key.usages = uses])

\* Exporting.
CryptoExport(s, given, slots) ==
  LET name == slots.algorithm.name
      format == CryptoPlainFormat(name, given)
      key == slots.handle
      type == slots.type
      isPrivate == type = "private"
      Text(units, value) == CryptoJwkText(units, value)
      Number(units, value) == CryptoJwkText(units, CryptoUrlNumber(value))
      Jwk(before, after) == CryptoGood(s, [kind |-> "jwk", entries |-> CryptoJwkOf(slots, before, after)])
      If(condition, items) == IF condition THEN items ELSE <<>>
      curve == CurveOf(slots.algorithm.namedCurve)
      curveName == CryptoText[slots.algorithm.namedCurve]
      params == DerItem(6, CryptoOids[slots.algorithm.namedCurve])
      needed == IF format \in {"pkcs8", "raw-seed"} THEN "private" ELSE "public"
      isPair == name \in CryptoEdwards \cup CryptoLadders
      formats == CASE name \in CryptoDuos -> {"raw-public", "raw-seed", "jwk"} [] name \in CryptoSeeded -> {"spki", "pkcs8", "jwk", "raw-public", "raw-seed"} [] name \in CryptoRsa -> {"spki", "pkcs8", "jwk"} [] name \in CryptoCurves \/ isPair -> {"spki", "pkcs8", "jwk", "raw"} [] OTHER -> {"raw", "jwk"}
  IN CASE format \notin formats -> CryptoBad(s, "NotSupportedError")
       [] type # "secret" /\ format # "jwk" /\ type # needed -> CryptoBad(s, "InvalidAccessError")
       [] name \in CryptoSeeded ->
            (CASE format = "raw-public" -> CryptoOctets(s, key.public)
               [] format = "raw-seed" -> CryptoOctets(s, key.seed)
               [] format = "spki" -> CryptoOctets(s, DerPublicOf(CryptoOids[name], <<>>, key.public))
               [] format = "pkcs8" -> CryptoOctets(s, DerPrivateOf(CryptoOids[name], <<>>, DerItem(128, key.seed)))
               [] OTHER -> Jwk(<<Text(N("alg"), CryptoText[name])>>, <<Text(N("kty"), N("AKP"))>> \o If(isPrivate, <<Text(N("priv"), CryptoUrl(key.seed))>>) \o <<Text(N("pub"), CryptoUrl(key.public))>>))
       [] name \in CryptoRsa ->
            (CASE format = "spki" -> CryptoOctets(s, DerPublicOf(CryptoOids["RSA"], DerNull, DerItem(48, DerNumber(key.n) \o DerNumber(key.e))))
               [] format = "pkcs8" -> CryptoOctets(s, DerPrivateOf(CryptoOids["RSA"], DerNull, DerItem(48, <<2, 1, 0>> \o CipherJoined([i \in 1..8 |-> DerNumber(<<key.n, key.e, key.d, key.p, key.q, key.dp, key.dq, key.qi>>[i])]))))
               [] OTHER -> Jwk(<<Text(N("alg"), CryptoRsaTag(name, slots.algorithm.hash))>> \o If(isPrivate, <<Number(N("d"), key.d), Number(N("dp"), key.dp), Number(N("dq"), key.dq)>>) \o <<Number(N("e"), key.e)>>,
                               <<Text(N("kty"), N("RSA")), Number(N("n"), key.n)>> \o If(isPrivate, <<Number(N("p"), key.p), Number(N("q"), key.q), Number(N("qi"), key.qi)>>)))
       [] name \in CryptoCurves ->
            (CASE format = "raw" -> CryptoOctets(s, CurveWrite(curve, key))
               [] format = "spki" -> CryptoOctets(s, DerPublicOf(CryptoOids["EC"], params, CurveWrite(curve, key)))
               [] format = "pkcs8" -> CryptoOctets(s, DerPrivateOf(CryptoOids["EC"], params, DerItem(48, <<2, 1, 1>> \o DerItem(4, BigTo(key.d, curve.size)) \o DerItem(161, DerItem(3, <<0>> \o CurveWrite(curve, key))))))
               [] OTHER -> Jwk(<<Text(N("crv"), curveName)>> \o If(isPrivate, <<Text(N("d"), CryptoUrl(BigTo(key.d, curve.size)))>>),
                               <<Text(N("kty"), N("EC")), Text(N("x"), CryptoUrl(BigTo(key.x, curve.size))), Text(N("y"), CryptoUrl(BigTo(key.y, curve.size)))>>))
       [] isPair ->
            (CASE format = "raw" -> CryptoOctets(s, key.public)
               [] format = "spki" -> CryptoOctets(s, DerPublicOf(CryptoOids[name], <<>>, key.public))
               [] format = "pkcs8" -> CryptoOctets(s, DerPrivateOf(CryptoOids[name], <<>>, DerItem(4, key.secret)))
               [] OTHER -> Jwk(If(name \in CryptoEdwards, <<Text(N("alg"), CryptoText[name])>>) \o <<Text(N("crv"), CryptoText[name])>> \o If(isPrivate, <<Text(N("d"), CryptoUrl(key.secret))>>),
                               <<Text(N("kty"), N("OKP")), Text(N("x"), CryptoUrl(key.public))>>))
       [] format = "raw" -> CryptoOctets(s, key)
       [] OTHER -> Jwk(<<Text(N("alg"), CASE name = "HMAC" -> CryptoRsaHashes.HS[CryptoHashRank(slots.algorithm.hash)] [] name = "ChaCha20-Poly1305" -> N("C20P") [] name = "KMAC128" -> N("K128") [] name = "KMAC256" -> N("K256")
                                      [] OTHER -> CryptoAesTag(name, slots.algorithm.length))>>,
                       <<Text(N("k"), CryptoUrl(key)), Text(N("kty"), N("oct"))>>)

\* Generating.
CryptoIsRsaBad(alg) ==
  LET e == BigFrom(alg.publicExponent) IN alg.modulusLength < 256 \/ ~BNIsOdd(e) \/ BNBitLength(e) < 2 \/ BNBitLength(e) >= alg.modulusLength
CryptoGenerate(s, alg, extractable, uses) ==
  LET name == alg.name
      isSecret == name \in CryptoAes \cup CryptoMacs \cup {"HMAC", "ChaCha20-Poly1305"}
      allowed == IF isSecret THEN CryptoSecretUses(name) ELSE CryptoPublicUses(name) \o CryptoPrivateUses(name)
      Keep(list) == SelectSeq(uses, LAMBDA use : CryptoHas(list, use))
      Key(type, algorithm, handle) ==
        [type |-> type, extractable |-> IF type = "public" THEN True ELSE extractable, algorithm |-> algorithm, handle |-> handle,
         usages |-> CASE type = "public" -> Keep(CryptoPublicUses(name)) [] type = "private" -> Keep(CryptoPrivateUses(name)) [] OTHER -> uses]
      Pair(t, algorithm, public, private) == CryptoGood(t, [kind |-> "pair", public |-> Key("public", algorithm, public), private |-> Key("private", algorithm, private)])
      length == CASE "length" \in DOMAIN alg -> alg.length [] name = "KMAC128" -> 128 [] name \in {"KMAC256", "ChaCha20-Poly1305"} -> 256 [] OTHER -> 8 * DigestSizes[alg.hash][1]
      size == (length + 7) \div 8
      octets == CryptoRandom(s, size)
      cut == IF size = 0 THEN <<>> ELSE IF name \in CryptoMacs THEN SpongeCut(octets.v, length) ELSE [octets.v EXCEPT ![size] = @ - (@ % 2 ^ (8 * size - length))]
      seed == CryptoRandom(s, CryptoSeedSize(name))
      seeded == CryptoSeedKeys(name, seed.v)
      bits == alg.modulusLength
      e == BigFrom(alg.publicExponent)
      first == CryptoRandom(s, bits \div 16 + 2)
      second == CryptoRandom(first.s, bits \div 16 + 2)
      rsa == RsaMade(e, RsaPrime(first.v, (bits + 1) \div 2, e), RsaPrime(second.v, bits \div 2, e))
      curve == CurveOf(alg.namedCurve)
      number == CryptoRandomBelow(s, curve.order.modulus)
      point == CurvePlain(curve, CurveTimes(curve, number.v, curve.start))
      secret == CryptoRandom(s, CryptoPairSize(name))
      public == CryptoPairPublic(name, secret.v)
      isIdle == (IF isSecret THEN uses ELSE Keep(CryptoPrivateUses(name))) = <<>>
  IN CASE ~CryptoFits(uses, allowed) -> CryptoBad(s, "SyntaxError")
       [] name \in CryptoAes /\ alg.length \notin {128, 192, 256} -> CryptoBad(s, "OperationError")
       [] name = "HMAC" /\ length = 0 -> CryptoBad(s, "OperationError")
       [] name \in CryptoRsa /\ CryptoIsRsaBad(alg) -> CryptoBad(s, "OperationError")
       [] name \in CryptoCurves /\ alg.namedCurve = "none" -> CryptoBad(s, "NotSupportedError")
       [] isIdle -> CryptoBad(s, "SyntaxError")
       [] isSecret -> CryptoGood(octets.s, [kind |-> "key", key |-> Key("secret", CASE name = "HMAC" -> [name |-> name, hash |-> alg.hash, length |-> length] [] name = "ChaCha20-Poly1305" -> [name |-> name] [] OTHER -> [name |-> name, length |-> length], cut)])
       [] name \in CryptoRsa -> Pair(second.s, CryptoRsaAlgorithm(alg, rsa), [n |-> rsa.n, e |-> rsa.e], rsa)
       [] name \in CryptoCurves -> Pair(number.s, [name |-> name, namedCurve |-> alg.namedCurve], [x |-> point.x, y |-> point.y], [d |-> number.v, x |-> point.x, y |-> point.y])
       [] name \in CryptoSeeded -> (IF seeded = Empty THEN CryptoBad(seed.s, "OperationError") ELSE Pair(seed.s, [name |-> name], [public |-> seeded.public], seeded))
       [] OTHER -> Pair(secret.s, [name |-> name], [public |-> public], [secret |-> secret.v, public |-> public])

\* Encrypting, signing and deriving.
CryptoCipher(s, alg, slots, octets, isBack) ==
  LET name == alg.name
      keys == CipherKeys(slots.handle)
      size == Len(octets)
      pad == 16 - (size % 16)
      opened == CipherUnchain(keys, alg.iv, octets)
      last == opened[size]
      tagBits == IF "tagLength" \in DOMAIN alg THEN alg.tagLength ELSE 128
      tagSize == tagBits \div 8
      start == GaloisStart(slots.handle, alg.iv)
      extra == WebFieldOr(alg, "additionalData", <<>>)
      covered == GaloisCover(start, octets)
      body == SubSeq(octets, 1, size - tagSize)
      hash == slots.algorithm.hash
      label == WebFieldOr(alg, "label", <<>>)
      width == BigSize(slots.handle.n)
      seed == CryptoRandom(s, DigestSizes[hash][2])
      hidden == RsaHidden(hash, octets, label, seed.v, width)
      number == BigFrom(octets)
      wrapped == slots.handle
      sealed == ChaCover(wrapped, alg.iv, octets)
      made == OcbRun(wrapped, alg.iv, extra, octets, tagBits, FALSE)
      shown == OcbRun(wrapped, alg.iv, extra, body, tagBits, TRUE)
      tail == SubSeq(octets, size - tagSize + 1, size)
  IN CASE name = "ChaCha20-Poly1305" -> (IF Len(alg.iv) # 12 \/ tagBits # 128 \/ (isBack /\ size < 16) THEN CryptoBad(s, "OperationError") ELSE IF ~isBack THEN CryptoOctets(s, sealed \o ChaTag(wrapped, alg.iv, extra, sealed))
                                         ELSE IF ChaTag(wrapped, alg.iv, extra, body) # tail THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, ChaCover(wrapped, alg.iv, body)))
       [] name = "AES-OCB" -> (IF Len(alg.iv) > 15 \/ tagBits \notin {64, 96, 128} \/ (isBack /\ size < tagSize) THEN CryptoBad(s, "OperationError") ELSE IF ~isBack THEN CryptoOctets(s, made.octets \o made.tag)
                               ELSE IF shown.tag # tail THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, shown.octets))
       [] name = "AES-CTR" -> (IF Len(alg.counter) # 16 \/ alg.length = 0 \/ alg.length > 128 THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, CipherCounter(keys, alg.counter, alg.length, octets)))
       [] name = "AES-CBC" /\ Len(alg.iv) # 16 -> CryptoBad(s, "OperationError")
       [] name = "AES-CBC" /\ ~isBack -> CryptoOctets(s, CipherChain(keys, alg.iv, octets \o Repeat(pad, pad)))
       [] name = "AES-CBC" -> (IF size = 0 \/ size % 16 # 0 THEN CryptoBad(s, "OperationError") ELSE IF last \notin 1..16 THEN CryptoBad(s, "OperationError")
                               ELSE IF \E i \in (size - last + 1)..size : opened[i] # last THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, SubSeq(opened, 1, size - last)))
       [] name = "AES-GCM" /\ tagBits \notin {32, 64, 96, 104, 112, 120, 128} -> CryptoBad(s, "OperationError")
       [] name = "AES-GCM" /\ ~isBack -> CryptoOctets(s, covered \o GaloisTag(start, extra, covered, tagSize))
       [] name = "AES-GCM" -> (IF size < tagSize THEN CryptoBad(s, "OperationError") ELSE IF GaloisTag(start, extra, body, tagSize) # SubSeq(octets, size - tagSize + 1, size) THEN CryptoBad(s, "OperationError")
                               ELSE CryptoOctets(s, GaloisCover(start, body)))
       [] name = "AES-KW" /\ ~isBack -> (IF size % 8 # 0 \/ size < 16 THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, WrapKey(wrapped, octets)))
       [] name = "AES-KW" -> CryptoOctets(s, UnwrapKey(wrapped, octets))
       [] slots.type # (IF isBack THEN "private" ELSE "public") -> CryptoBad(s, "InvalidAccessError")
       [] ~isBack -> (IF hidden = Empty THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(seed.s, BigTo(RsaPublic(slots.handle, BigFrom(hidden)), width)))
       [] OTHER -> (IF size # width \/ ~BigLess(number, slots.handle.n) THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, RsaShown(hash, BigTo(RsaPrivate(slots.handle, number), width), label)))
CryptoSign(s, alg, slots, octets) ==
  LET name == alg.name
      key == slots.handle
      hash == slots.algorithm.hash
      bits == BNBitLength(key.n)
      size == (bits + 7) \div 8
      salt == CryptoRandom(s, alg.saltLength)
      encoded == IF name = "RSA-PSS" THEN RsaSalted(hash, octets, salt.v, bits - 1) ELSE RsaSigned(hash, octets, size)
      curve == CurveOf(slots.algorithm.namedCurve)
      once == CryptoRandomBelow(s, curve.order.modulus)
      signed == CurveSign(curve, key.d, DigestOf(alg.hash, octets), once.v)
      random == CryptoRandom(s, 32)
      context == WebFieldOr(alg, "context", <<>>)
  IN CASE name = "HMAC" -> CryptoOctets(s, MacOf(hash, key, octets))
       [] name \in CryptoMacs -> CryptoOctets(s, SpongeMac(name, key, slots.algorithm.length, octets, WebFieldOr(alg, "customization", <<>>), alg.outputLength))
       [] name \in CryptoDsas /\ Len(context) > 255 -> CryptoBad(s, "OperationError")
       [] slots.type # "private" -> CryptoBad(s, "InvalidAccessError")
       [] name = "RSA-PSS" /\ alg.saltLength > size -> CryptoBad(s, "OperationError")
       [] name \in CryptoRsa -> (IF encoded = Empty THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(IF name = "RSA-PSS" THEN salt.s ELSE s, BigTo(RsaPrivate(key, BigFrom(encoded)), size)))
       [] name = "ECDSA" -> (IF signed = Empty THEN CryptoSign(once.s, alg, slots, octets) ELSE CryptoOctets(once.s, signed))
       [] name \in CryptoDsas -> CryptoOctets(random.s, DsaSign(name, key, context, octets, random.v))
       [] Len(context) > 255 -> CryptoBad(s, "OperationError")
       [] OTHER -> CryptoOctets(s, EdwardsSign(name, key.secret, key.public, context, octets))
CryptoVerify(s, alg, slots, signature, octets) ==
  LET name == alg.name
      key == slots.handle
      hash == slots.algorithm.hash
      bits == BNBitLength(key.n)
      size == (bits + 7) \div 8
      number == BigFrom(signature)
      shown == BigTo(RsaPublic(key, number), size)
      isRsa == IF Len(signature) # size \/ ~BigLess(number, key.n) THEN FALSE ELSE IF name = "RSA-PSS" THEN RsaIsSalted(hash, octets, IF bits % 8 = 1 THEN Tail(shown) ELSE shown, alg.saltLength, bits - 1)
               ELSE shown = RsaSigned(hash, octets, size)
      curve == CurveOf(slots.algorithm.namedCurve)
      context == WebFieldOr(alg, "context", <<>>)
  IN CASE name = "HMAC" -> CryptoFlag(s, MacOf(hash, key, octets) = signature)
       [] name \in CryptoMacs -> CryptoFlag(s, SpongeMac(name, key, slots.algorithm.length, octets, WebFieldOr(alg, "customization", <<>>), alg.outputLength) = signature)
       [] name \in CryptoDsas /\ Len(context) > 255 -> CryptoBad(s, "OperationError")
       [] slots.type # "public" -> CryptoBad(s, "InvalidAccessError")
       [] name \in CryptoRsa -> CryptoFlag(s, isRsa)
       [] name = "ECDSA" -> CryptoFlag(s, CurveVerify(curve, [x |-> key.x, y |-> key.y, z |-> <<1>>], DigestOf(alg.hash, octets), signature))
       [] name \in CryptoDsas -> CryptoFlag(s, DsaVerify(name, key.public, context, octets, signature))
       [] Len(context) > 255 -> CryptoBad(s, "OperationError")
       [] OTHER -> CryptoFlag(s, EdwardsVerify(name, key.public, context, octets, signature))
\* The first bits of a secret, all of them where length is Absent.
CryptoCut(s, secret, length) ==
  LET size == (length + 7) \div 8
      cut == SubSeq(secret, 1, size)
  IN IF length = Absent THEN CryptoOctets(s, secret) ELSE IF length > 8 * Len(secret) THEN CryptoBad(s, "OperationError") ELSE IF length = 0 THEN CryptoOctets(s, <<>>)
     ELSE CryptoOctets(s, [cut EXCEPT ![size] = @ - (@ % 2 ^ (8 * size - length))])
CryptoDerive(s, alg, slots, length) ==
  LET name == alg.name
      peer == Slots(s, alg.public)
      algorithm == slots.algorithm
      curve == CurveOf(algorithm.namedCurve)
      limit == IF name = "ECDH" THEN 8 * CurveOf(peer.algorithm.namedCurve).size ELSE 8 * CryptoPairSize(name)
      shared == CurvePlain(curve, CurveTimes(curve, slots.handle.d, [x |-> peer.handle.x, y |-> peer.handle.y, z |-> <<1>>])).x
      secret == LadderTimes(name, slots.handle.secret, peer.handle.public)
      size == length \div 8
      type == CASE name = "Argon2d" -> 0 [] name = "Argon2i" -> 1 [] OTHER -> 2
  IN CASE name \in CryptoArgons ->
            (IF ~CryptoAccepts("deriveBits", alg, length) THEN CryptoBad(s, "OperationError")
             ELSE CryptoOctets(s, ArgonOf(type, slots.handle, alg.nonce, alg.parallelism, alg.memory, alg.passes, WebFieldOr(alg, "secretValue", <<>>), WebFieldOr(alg, "associatedData", <<>>), size)))
       [] name \in CryptoDerivers ->
            (IF length = Absent THEN CryptoBad(s, "OperationError") ELSE IF length % 8 # 0 THEN CryptoBad(s, "OperationError")
             ELSE IF name = "HKDF" THEN (IF size > 255 * DigestSizes[alg.hash][2] THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, ExpandKey(alg.hash, slots.handle, alg.salt, alg.info, size)))
             ELSE IF alg.iterations = 0 THEN CryptoBad(s, "OperationError") ELSE CryptoOctets(s, StretchKey(alg.hash, slots.handle, alg.salt, alg.iterations, size)))
       [] peer.type # "public" \/ peer.algorithm.name # name -> CryptoBad(s, "InvalidAccessError")
       [] (IF length = Absent THEN FALSE ELSE length > limit) -> CryptoBad(s, "OperationError")
       [] slots.type # "private" -> CryptoBad(s, "InvalidAccessError")
       [] name = "ECDH" -> (IF peer.algorithm.namedCurve # algorithm.namedCurve THEN CryptoBad(s, "InvalidAccessError") ELSE CryptoCut(s, BigTo(shared, curve.size), length))
       [] OTHER -> (IF \A i \in DOMAIN secret : secret[i] = 0 THEN CryptoBad(s, "OperationError") ELSE CryptoCut(s, secret, length))
\* The length of the key that an algorithm wants (get key length), as [e, length].
CryptoLength(alg) ==
  LET hasLength == "length" \in DOMAIN alg IN
  IF alg.name \in CryptoMacs THEN [e |-> "none", length |-> IF hasLength THEN alg.length ELSE IF alg.name = "KMAC128" THEN 128 ELSE 256] ELSE IF alg.name = "ChaCha20-Poly1305" THEN [e |-> "none", length |-> 256] ELSE
  CASE alg.name \in CryptoDerivers -> [e |-> "none", length |-> Absent]
    [] alg.name \in CryptoAes -> [e |-> IF alg.length \in {128, 192, 256} THEN "none" ELSE "OperationError", length |-> alg.length]
    [] ~hasLength -> [e |-> "none", length |-> 8 * DigestSizes[alg.hash][1]]
    [] OTHER -> [e |-> IF alg.length = 0 THEN "TypeError" ELSE "none", length |-> alg.length]

\* Digests, whose names tell the function.
CryptoDigest(s, alg, octets) ==
  LET name == alg.name
      rate == SpongeRate(name)
      custom == WebFieldOr(alg, "customization", <<>>)
      isTurbo == name \in {"TurboSHAKE128", "TurboSHAKE256"}
  IN CASE name \in CryptoDigests -> CryptoOctets(s, DigestOf(name, octets))
       [] name \in CryptoSponges -> CryptoOctets(s, SpongeOf(name, octets, 0))
       [] name \in {"cSHAKE128", "cSHAKE256"} -> CryptoOctets(s, SpongeNamed(octets, rate, WebFieldOr(alg, "functionName", <<>>), custom, alg.outputLength))
       [] ~CryptoAccepts("digest", alg, Absent) -> CryptoBad(s, "OperationError")
       [] isTurbo -> CryptoOctets(s, SpongeRun(octets, rate, WebFieldOr(alg, "domainSeparation", 31), 12, alg.outputLength \div 8))
       [] OTHER -> CryptoOctets(s, SpongeTree(octets, rate, custom, alg.outputLength \div 8))
\* Encapsulation, whose result is [secret, cipher].
CryptoWrap(s, slots) ==
  LET name == slots.algorithm.name
      random == CryptoRandom(s, 32 + DuoSizes(name).seed)
      plain == CryptoRandom(s, 32)
      isJoined == name \in CryptoDuos
      made == IF isJoined THEN DuoWrap(name, slots.handle.public, random.v) ELSE IF ~KemIsPublic(name, slots.handle.public) THEN Empty ELSE KemWrap(name, slots.handle.public, plain.v)
  IN IF slots.type # "public" THEN CryptoBad(s, "InvalidAccessError") ELSE IF made = Empty THEN CryptoBad(s, "OperationError") ELSE CryptoGood(IF isJoined THEN random.s ELSE plain.s, made)
CryptoUnwrap(s, slots, cipher) ==
  LET name == slots.algorithm.name
      isJoined == name \in CryptoDuos
      size == IF isJoined THEN DuoCipherSize(name) ELSE KemCipherSize(name)
  IN IF slots.type # "private" THEN CryptoBad(s, "InvalidAccessError") ELSE IF Len(cipher) # size THEN CryptoBad(s, "OperationError")
     ELSE CryptoOctets(s, IF isJoined THEN DuoUnwrap(name, slots.handle, cipher) ELSE KemUnwrap(name, slots.handle, cipher))
\* Whether an operation's steps can succeed for some key and data.
CryptoAccepts(op, alg, length) ==
  LET name == alg.name
      tagBits == WebFieldOr(alg, "tagLength", 128)
      isWhole == IF length = Absent THEN FALSE ELSE length % 8 = 0
      isCurve == IF name \in CryptoCurves THEN alg.namedCurve # "none" ELSE TRUE
  IN CASE op \in {"encrypt", "decrypt"} ->
            (CASE name = "AES-CTR" -> Len(alg.counter) = 16 /\ alg.length \in 1..128
               [] name = "AES-CBC" -> Len(alg.iv) = 16
               [] name = "AES-GCM" -> tagBits \in {32, 64, 96, 104, 112, 120, 128}
               [] name = "AES-OCB" -> Len(alg.iv) <= 15 /\ tagBits \in {64, 96, 128}
               [] name = "ChaCha20-Poly1305" -> Len(alg.iv) = 12 /\ tagBits = 128
               [] OTHER -> TRUE)
       [] op \in {"sign", "verify"} -> Len(WebFieldOr(alg, "context", <<>>)) <= 255
       [] op = "digest" -> name \notin {"TurboSHAKE128", "TurboSHAKE256", "KT128", "KT256"} \/ (alg.outputLength > 0 /\ alg.outputLength % 8 = 0 /\ WebFieldOr(alg, "domainSeparation", 31) \in 1..127)
       [] op = "generateKey" -> (IF name \in CryptoAes THEN alg.length \in {128, 192, 256} ELSE IF name = "HMAC" THEN WebFieldOr(alg, "length", 1) # 0 ELSE IF name \in CryptoRsa THEN ~CryptoIsRsaBad(alg) ELSE isCurve)
       [] op = "importKey" -> isCurve /\ (name # "HMAC" \/ WebFieldOr(alg, "length", 1) # 0)
       [] op = "get key length" -> CryptoLength(alg).e = "none"
       [] op = "deriveBits" /\ name \in CryptoArgons ->
            (IF ~isWhole THEN FALSE ELSE length >= 32 /\ WebFieldOr(alg, "version", 19) = 19 /\ alg.parallelism \in 1..16777215 /\ alg.memory \div 8 >= alg.parallelism /\ alg.passes > 0)
       [] op = "deriveBits" /\ name \in CryptoDerivers -> (IF ~isWhole THEN FALSE ELSE IF name = "PBKDF2" THEN alg.iterations > 0 ELSE length \div 8 <= 255 * DigestSizes[alg.hash][2])
       [] OTHER -> TRUE

\* The methods. The algorithm is normalized at once, and what fails after that is for the promise's task.
CryptoMay(s, key, name, use) == LET slots == Slots(s, key) IN slots.algorithm.name = name /\ CryptoHas(slots.usages, use)
CryptoWith(alg, key, use, Act(_, _)) ==
  IF IsAbrupt(alg) THEN alg ELSE CryptoSettle(IF CryptoMay(alg.s, key, Val(alg).name, use) THEN Act(alg.s, Val(alg)) ELSE CryptoBad(alg.s, "InvalidAccessError"))
SubtleCrypto_encrypt(s, this, a) == CryptoWith(CryptoNorm(s, a[1], "encrypt"), a[2], "encrypt", LAMBDA t, alg : CryptoCipher(t, alg, Slots(t, a[2]), WebSourceBytes(t, a[3]), FALSE))
SubtleCrypto_decrypt(s, this, a) == CryptoWith(CryptoNorm(s, a[1], "decrypt"), a[2], "decrypt", LAMBDA t, alg : CryptoCipher(t, alg, Slots(t, a[2]), WebSourceBytes(t, a[3]), TRUE))
SubtleCrypto_sign(s, this, a) == CryptoWith(CryptoNorm(s, a[1], "sign"), a[2], "sign", LAMBDA t, alg : CryptoSign(t, alg, Slots(t, a[2]), WebSourceBytes(t, a[3])))
SubtleCrypto_verify(s, this, a) == CryptoWith(CryptoNorm(s, a[1], "verify"), a[2], "verify", LAMBDA t, alg : CryptoVerify(t, alg, Slots(t, a[2]), WebSourceBytes(t, a[3]), WebSourceBytes(t, a[4])))
SubtleCrypto_digest(s, this, a) ==
  LET alg == CryptoNorm(s, a[1], "digest") IN IF IsAbrupt(alg) THEN alg ELSE CryptoSettle(CryptoDigest(alg.s, Val(alg), WebSourceBytes(alg.s, a[2])))
SubtleCrypto_generateKey(s, this, a) ==
  LET alg == CryptoNorm(s, a[1], "generateKey") IN IF IsAbrupt(alg) THEN alg ELSE CryptoSettle(CryptoGenerate(alg.s, Val(alg), a[2], CryptoUsesIn(a[3])))
SubtleCrypto_deriveBits(s, this, a) ==
  CryptoWith(CryptoNorm(s, a[1], "deriveBits"), a[2], "deriveBits", LAMBDA t, alg : CryptoDerive(t, alg, Slots(t, a[2]), IF a[3] = Null THEN Absent ELSE NumToInt(a[3].value)))
SubtleCrypto_deriveKey(s, this, a) ==
  LET alg == CryptoNorm(s, a[1], "deriveBits")
      into == CryptoNorm(alg.s, a[3], "importKey")
      sized == CryptoNorm(into.s, a[3], "get key length")
      Derived(t, given) ==
        LET length == CryptoLength(Val(sized))
            secret == CryptoDerive(t, given, Slots(t, a[2]), length.length)
        IN IF length.e # "none" THEN CryptoBad(t, length.e) ELSE IF secret.e # "none" THEN secret ELSE CryptoImport(secret.s, "raw-secret", secret.v.octets, Val(into), a[4], CryptoUsesIn(a[5]))
  IN IF IsAbrupt(alg) THEN alg ELSE IF IsAbrupt(into) THEN into ELSE IF IsAbrupt(sized) THEN sized ELSE CryptoWith(Ok(sized.s, Val(alg)), a[2], "deriveKey", Derived)
CryptoFormat(v) == CASE v.value = N("raw") -> "raw" [] v.value = N("spki") -> "spki" [] v.value = N("pkcs8") -> "pkcs8" [] v.value = N("jwk") -> "jwk" [] v.value = N("raw-public") -> "raw-public"
                     [] v.value = N("raw-seed") -> "raw-seed" [] v.value = N("raw-secret") -> "raw-secret" [] OTHER -> "other"
SubtleCrypto_importKey(s, this, a) ==
  LET alg == CryptoNorm(s, a[3], "importKey")
      format == CryptoFormat(a[1])
      isJwk == "type" \notin DOMAIN a[2]
  IN IF IsAbrupt(alg) THEN alg ELSE IF isJwk # (format = "jwk") THEN ThrowTypeError(alg.s)
     ELSE CryptoSettle(CryptoImport(alg.s, format, IF isJwk THEN a[2] ELSE WebSourceBytes(alg.s, a[2]), Val(alg), a[4], CryptoUsesIn(a[5])))
CryptoExported(s, format, key) ==
  LET slots == Slots(s, key) IN
  IF slots.algorithm.name \in CryptoDerivers THEN CryptoBad(s, "NotSupportedError") ELSE IF slots.extractable = False THEN CryptoBad(s, "InvalidAccessError") ELSE CryptoExport(s, format, slots)
SubtleCrypto_exportKey(s, this, a) == CryptoSettle(CryptoExported(s, CryptoFormat(a[1]), a[2]))
SubtleCrypto_wrapKey(s, this, a) ==
  LET Wrapped(t, alg) ==
        LET exported == CryptoExported(t, CryptoFormat(a[1]), a[2])
            octets == IF exported.v.kind = "jwk" THEN CryptoJwkJson(exported.v.entries) ELSE exported.v.octets
            pad == IF exported.v.kind = "jwk" /\ alg.name = "AES-KW" THEN (8 - (Len(octets) % 8)) % 8 ELSE 0
        IN IF exported.e # "none" THEN exported ELSE CryptoCipher(t, alg, Slots(t, a[3]), octets \o Repeat(32, pad), FALSE)
  IN CryptoWith(CryptoNormEither(s, a[4], "wrapKey", "encrypt"), a[3], "wrapKey", Wrapped)
SubtleCrypto_unwrapKey(s, this, a) ==
  LET alg == CryptoNormEither(s, a[4], "unwrapKey", "decrypt")
      into == CryptoNorm(alg.s, a[5], "importKey")
      format == CryptoFormat(a[1])
      Unwrapped(t, given) ==
        LET opened == CryptoCipher(t, given, Slots(t, a[3]), WebSourceBytes(t, a[2]), TRUE)
            json == JSONParse(opened.s, Str(WebUtf8Decode(opened.v.octets)), Undefined)
            jwk == WebConvert(json.s, Val(json), [k |-> "dictionary", name |-> "JsonWebKey"])
            Import(state, data) == CryptoImport(state, format, data, Val(into), a[6], CryptoUsesIn(a[7]))
        IN IF opened.e # "none" THEN opened ELSE IF format # "jwk" THEN Import(opened.s, opened.v.octets)
           ELSE IF IsAbrupt(json) THEN CryptoBad(json.s, "DataError") ELSE IF IsAbrupt(jwk) THEN CryptoBad(jwk.s, "DataError")
           ELSE IF "kty" \notin DOMAIN Val(jwk) THEN CryptoBad(jwk.s, "DataError") ELSE Import(jwk.s, Val(jwk))
  IN IF IsAbrupt(alg) THEN alg ELSE IF IsAbrupt(into) THEN into ELSE CryptoWith(Ok(into.s, Val(alg)), a[3], "unwrapKey", Unwrapped)

CryptoEncapsulate(s, a, use, Finish(_, _)) ==
  LET Wrapped(t, alg) == LET made == CryptoWrap(t, Slots(t, a[2])) IN IF made.e # "none" THEN made ELSE Finish(made.s, made.v) IN CryptoWith(CryptoNorm(s, a[1], "encapsulate"), a[2], use, Wrapped)
SubtleCrypto_encapsulateBits(s, this, a) ==
  CryptoEncapsulate(s, a, "encapsulateBits", LAMBDA t, made : CryptoGood(t, [kind |-> "wrapped", shared |-> [kind |-> "octets", octets |-> made.secret], cipher |-> made.cipher]))
SubtleCrypto_encapsulateKey(s, this, a) ==
  LET first == CryptoNorm(s, a[1], "encapsulate")
      into == CryptoNorm(first.s, a[3], "importKey")
      Finish(t, made) ==
        LET key == CryptoImport(t, "raw-secret", made.secret, Val(into), a[4], CryptoUsesIn(a[5])) IN
        IF key.e # "none" THEN key ELSE IF a[5] = <<>> THEN CryptoBad(key.s, "SyntaxError") ELSE CryptoGood(key.s, [kind |-> "wrapped", shared |-> key.v, cipher |-> made.cipher])
  IN IF IsAbrupt(first) THEN first ELSE IF IsAbrupt(into) THEN into ELSE CryptoEncapsulate(into.s, a, "encapsulateKey", Finish)
SubtleCrypto_decapsulateBits(s, this, a) == CryptoWith(CryptoNorm(s, a[1], "decapsulate"), a[2], "decapsulateBits", LAMBDA t, alg : CryptoUnwrap(t, Slots(t, a[2]), WebSourceBytes(t, a[3])))
SubtleCrypto_decapsulateKey(s, this, a) ==
  LET alg == CryptoNorm(s, a[1], "decapsulate")
      into == CryptoNorm(alg.s, a[4], "importKey")
      Unwrapped(t, given) ==
        LET secret == CryptoUnwrap(t, Slots(t, a[2]), WebSourceBytes(t, a[3])) IN IF secret.e # "none" THEN secret ELSE CryptoImport(secret.s, "raw-secret", secret.v.octets, Val(into), a[5], CryptoUsesIn(a[6]))
  IN IF IsAbrupt(alg) THEN alg ELSE IF IsAbrupt(into) THEN into ELSE CryptoWith(Ok(into.s, Val(alg)), a[2], "decapsulateKey", Unwrapped)
SubtleCrypto_getPublicKey(s, this, a) ==
  LET slots == Slots(s, a[1])
      name == slots.algorithm.name
      key == slots.handle
      uses == CryptoUsesIn(a[2])
      public == CASE name \in CryptoRsa -> [n |-> key.n, e |-> key.e] [] name \in CryptoCurves -> [x |-> key.x, y |-> key.y] [] OTHER -> [public |-> key.public]
  IN IF name \notin CryptoPaired THEN WebThrow(s, "NotSupportedError")
     ELSE CryptoSettle(IF slots.type # "private" THEN CryptoBad(s, "InvalidAccessError") ELSE IF ~CryptoFits(uses, CryptoPublicUses(name)) THEN CryptoBad(s, "SyntaxError")
                       ELSE CryptoGood(s, [kind |-> "key", key |-> [type |-> "public", extractable |-> True, algorithm |-> slots.algorithm, usages |-> uses, handle |-> public]]))
\* Whether an algorithm has only the members that its operation knows.
CryptoIsKnown(s, v, type) ==
  LET keys == OwnPropertyKeys(s, v)
      fields == WebDictionaries[type]
      Known(key) == \E i \in DOMAIN fields : fields[i].key = key
      IsPlain(i) == fields[i].name # "hash" \/ LET inner == Get(s, v, fields[i].key) IN IF IsAbrupt(inner) THEN FALSE ELSE CryptoIsKnown(inner.s, Val(inner), "Algorithm")
  IN IF ~IsObject(v) THEN TRUE ELSE IF IsAbrupt(keys) THEN FALSE ELSE (\A i \in DOMAIN Val(keys) : IsSymbol(Val(keys)[i]) \/ Known(Val(keys)[i])) /\ \A i \in DOMAIN fields : IsPlain(i)
\* Whether an agreement's public key can give a secret of some length.
CryptoIsPeer(s, alg, length) ==
  LET peer == Slots(s, alg.public)
      limit == IF alg.name = "ECDH" THEN 8 * CurveOf(peer.algorithm.namedCurve).size ELSE 8 * CryptoPairSize(alg.name)
  IN IF alg.name \in CryptoDerivers THEN TRUE ELSE IF peer.type # "public" \/ peer.algorithm.name # alg.name THEN FALSE ELSE IF length = Absent THEN TRUE ELSE length <= limit
CryptoSupports(s, op, v, length) ==
  LET alg == CryptoNorm(s, v, op) IN
  IF IsAbrupt(alg) THEN (CASE op = "wrapKey" -> CryptoSupports(s, "encrypt", v, length) [] op = "unwrapKey" -> CryptoSupports(s, "decrypt", v, length) [] OTHER -> FALSE)
  ELSE CryptoIsKnown(alg.s, v, CryptoTypes(op)[Val(alg).name]) /\ CryptoAccepts(op, Val(alg), length) /\ (op # "deriveBits" \/ CryptoIsPeer(alg.s, Val(alg), length))
CryptoOperations ==
  CryptoUses \o <<"digest", "generateKey", "importKey", "exportKey", "getPublicKey">>
CryptoOperationText == [x \in {"digest", "generateKey", "importKey", "exportKey", "getPublicKey"} |->
  CASE x = "digest" -> N("digest") [] x = "generateKey" -> N("generateKey") [] x = "importKey" -> N("importKey") [] x = "exportKey" -> N("exportKey") [] OTHER -> N("getPublicKey")] @@ CryptoText
SubtleCrypto_supports(s, this, a) ==
  LET found == SelectSeq(CryptoOperations, LAMBDA operation : a[1].value = CryptoOperationText[operation])
      op == found[1]
      third == IF Len(a) < 3 THEN Null ELSE a[3]
      isMore == third.type \in {"string", "object"}
      length == IF third.type = "number" THEN NumToInt(third.value) ELSE Absent
      plain == CASE op \in {"encapsulateKey", "encapsulateBits"} -> "encapsulate" [] op \in {"decapsulateKey", "decapsulateBits"} -> "decapsulate" [] op = "deriveKey" -> "deriveBits" [] OTHER -> op
      into == CryptoNorm(s, third, "importKey")
      isImported == IF IsAbrupt(into) THEN FALSE ELSE CryptoAccepts("importKey", Val(into), Absent)
      isShared == isImported /\ CryptoIsKnown(into.s, third, CryptoTypes("importKey")[Val(into).name]) /\ CryptoImportOf(into.s, "raw-secret", Repeat(1, 32), Val(into), False, <<>>).e = "none"
      sized == CryptoNorm(s, third, "get key length")
      Is(ignored) ==
        CASE isMore /\ op = "deriveKey" -> isImported /\ CryptoSupports(s, "get key length", third, Absent) /\ CryptoSupports(s, "deriveBits", a[2], CryptoLength(Val(sized)).length)
          [] isMore /\ op = "unwrapKey" -> CryptoSupports(s, "importKey", third, Absent) /\ CryptoSupports(s, op, a[2], Absent)
          [] isMore /\ op = "wrapKey" -> CryptoSupports(s, "exportKey", third, Absent) /\ CryptoSupports(s, op, a[2], Absent)
          [] isMore /\ op \in {"encapsulateKey", "decapsulateKey"} -> isShared /\ CryptoSupports(s, plain, a[2], Absent)
          [] OTHER -> CryptoSupports(s, plain, a[2], length)
  IN Ok(s, Bool(IF found = <<>> THEN FALSE ELSE Is(op)))

\* Keys and the Crypto object.
CryptoKey_get_type(s, this) == Ok(s, Str(CryptoText[Slots(s, this).type]))
CryptoKey_get_extractable(s, this) == Ok(s, Slots(s, this).extractable)
CryptoKey_get_usages(s, this) ==
  LET slots == Slots(s, this)
      made == CreateArrayFromList(s, [i \in DOMAIN slots.usages |-> Str(CryptoText[slots.usages[i]])])
  IN IF "usagesObject" \in DOMAIN slots THEN Ok(s, slots.usagesObject) ELSE Ok(SetSlots(made.s, this, [usagesObject |-> Val(made)]), Val(made))
CryptoKey_get_algorithm(s, this) ==
  LET slots == Slots(s, this)
      algorithm == slots.algorithm
      Holds(key) == key \in DOMAIN algorithm
      hash == WebRecord(s, <<<<SV("name"), Str(CryptoText[algorithm.hash])>>>>)
      s1 == IF Holds("hash") THEN hash.s ELSE s
      exponent == StreamBytes(s1, algorithm.publicExponent)
      s2 == IF Holds("publicExponent") THEN exponent.s ELSE s1
      Entry(key, name, value) == IF Holds(key) THEN <<<<name, value>>>> ELSE <<>>
      made == WebRecord(s2, <<<<SV("name"), Str(CryptoText[algorithm.name])>>>> \o Entry("modulusLength", SV("modulusLength"), IntV(algorithm.modulusLength)) \o Entry("publicExponent", SV("publicExponent"), exponent.v)
                            \o Entry("hash", SV("hash"), hash.v) \o Entry("length", SV("length"), IntV(algorithm.length)) \o Entry("namedCurve", SV("namedCurve"), Str(CryptoText[algorithm.namedCurve])))
  IN IF "algorithmObject" \in DOMAIN slots THEN Ok(s, slots.algorithmObject) ELSE Ok(SetSlots(made.s, this, [algorithmObject |-> made.v]), made.v)
WindowOrWorkerGlobalScope_get_crypto(s, this) == WebSame(s, this, "crypto", "Crypto", [none |-> TRUE])
Crypto_get_subtle(s, this) == WebSame(s, this, "subtle", "SubtleCrypto", [none |-> TRUE])
Crypto_getRandomValues(s, this, a) ==
  LET o == O(s, a[1])
      view == StreamViewOf(s, a[1])
      size == IF o.class = "typedArray" THEN view.length ELSE 0
      quota == WebThrowQuota(s, Null, Null)
      octets == CryptoRandom(s, size)
  IN IF o.class # "typedArray" THEN WebThrow(s, "TypeMismatchError") ELSE IF o.slots.name \in {"Float16Array", "Float32Array", "Float64Array"} THEN WebThrow(s, "TypeMismatchError")
     ELSE IF size > 65536 THEN quota ELSE IF size = 0 THEN Ok(s, a[1]) ELSE Ok(SetBufferBytes(octets.s, view.buffer, view.offset, octets.v), a[1])
Crypto_randomUUID(s, this, a) ==
  LET octets == CryptoRandom(s, 16)
      marked == [octets.v EXCEPT ![7] = 64 + (@ % 16), ![9] = 128 + (@ % 64)]
      Digit(x) == IF x < 10 THEN 48 + x ELSE 87 + x
      Hex(from, to) == ConcatMap(SubSeq(marked, from, to), LAMBDA octet : <<Digit(octet \div 16), Digit(octet % 16)>>)
  IN Ok(octets.s, Str(Hex(1, 4) \o <<45>> \o Hex(5, 6) \o <<45>> \o Hex(7, 8) \o <<45>> \o Hex(9, 10) \o <<45>> \o Hex(11, 16)))
