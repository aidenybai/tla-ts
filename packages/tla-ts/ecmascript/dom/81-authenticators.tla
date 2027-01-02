\* Web Authentication Level 3. The host has no authenticators but the virtual ones that a driver adds (§11.2). The agent's wallet has them in
\* held and names the next one. Each has the credentials that it made, the latest last, with their private keys. An authenticator signs with
\* ES256 only, attests with the credential's own key, and shows a user its latest credential first, which the user takes. Once no
\* authenticator can serve a request, the user closes its dialog. The user takes no passkey from a form's suggestions.

\* CBOR (RFC 8949).
CborHead(kind, n) == CASE n < 24 -> <<32 * kind + n>> [] n < 256 -> <<32 * kind + 24, n>> [] OTHER -> <<32 * kind + 25, n \div 256, n % 256>>
CborBytes(bytes) == CborHead(2, Len(bytes)) \o bytes
CborText(units) == CborHead(3, Len(units)) \o units
CborBool(isTrue) == IF isTrue THEN <<245>> ELSE <<244>>
CborMap(entries) == CborHead(5, Len(entries)) \o FoldLeftSeq(entries)

AuthnCurve == CurveOf("P-256")
AuthnPoint(secret) == CurvePlain(AuthnCurve, CurveTimes(AuthnCurve, secret, AuthnCurve.start))
\* A public key as COSE has it (RFC 9052).
AuthnCose(point) == CborMap(<<<<1, 2>>, <<3, 38>>, <<32, 1>>, <<33>> \o CborBytes(BigTo(point.x, 32)), <<34>> \o CborBytes(BigTo(point.y, 32))>>)
AuthnPlace(one) == IF one.transport = N("internal") THEN SV("platform") ELSE SV("cross-platform")
AuthnHas(one, extension) == extension \in Range(one.extensions)
AuthnDecoded(units) == IF Len(units) % 4 = 1 \/ (\E i \in DOMAIN units : units[i] \notin Range(Base64UrlDigits)) THEN Absent ELSE PushBase64(units)
AuthnPut(s, one) == SetWebState(s, [wallet |-> [WebState(s).wallet EXCEPT !.held = [i \in DOMAIN @ |-> IF @[i].id = one.id THEN one ELSE @[i]] \o <<>>]])
\* The signature of some bytes, as [s, v].
AuthnSign(s, secret, bytes) ==
  LET once == CryptoRandomBelow(s, AuthnCurve.order.modulus)
      signed == CurveSign(AuthnCurve, secret, DigestOf("SHA-256", bytes), once.v)
  IN IF signed = Empty THEN AuthnSign(once.s, secret, bytes) ELSE [s |-> once.s, v |-> DerItem(48, DerNumber(BigFrom(SubSeq(signed, 1, 32))) \o DerNumber(BigFrom(SubSeq(signed, 33, 64))))]
\* Authenticator data (§6.1).
AuthnData(rp, isPresent, isVerified, credential, attested, extensions) ==
  LET Flag(isSet, value) == IF isSet THEN value ELSE 0
      count == IF credential.count = Absent THEN PosZero ELSE credential.count
  IN DigestOf("SHA-256", WebUtf8Encode(rp))
     \o <<Flag(isPresent, 1) + Flag(isVerified, 4) + Flag(credential.isEligible, 8) + Flag(credential.isBacked, 16) + Flag(attested # <<>>, 64) + Flag(extensions # <<>>, 128)>>
     \o NumericToRawBytes("uint32", Num(count), FALSE) \o attested \o (IF extensions = <<>> THEN <<>> ELSE CborMap(extensions))

\* The parts of a result: [k |-> "value", v], [k |-> "bytes", bytes], [k |-> "list", list] and [k |-> "fields", list], whose list has
\* <<name, part>>. In JSON, bytes are base64url.
AuthnValue(v) == [k |-> "value", v |-> v]
AuthnBytes(bytes) == [k |-> "bytes", bytes |-> bytes]
AuthnFields(list) == [k |-> "fields", list |-> list]
AuthnShow(s, part, isJson) ==
  LET Step(acc, one) == LET shown == AuthnShow(acc.s, one[2], isJson) IN [s |-> shown.s, v |-> Append(acc.v, <<one[1], shown.v>>)]
      fields == WebFold(Step, [s |-> s, v |-> <<>>], part.list)
      list == CreateArrayFromList(s, part.list)
  IN CASE part.k = "value" -> [s |-> s, v |-> part.v] [] part.k = "list" -> [s |-> list.s, v |-> Val(list)]
       [] part.k = "bytes" -> IF isJson THEN [s |-> s, v |-> Str(PushText(part.bytes))] ELSE StreamBufferOf(s, part.bytes)
       [] part.k = "fields" -> WebRecord(fields.s, fields.v)

\* The relying party's identifier, or Absent where the page's origin may not use it.
AuthnParty(s, given) ==
  LET host == WebUrlPart(WebOriginUrl(s).host)
  IN IF host = <<>> THEN Absent ELSE IF host[1] = 91 \/ WebEndsInNumber(host) THEN Absent
     ELSE IF given = Absent \/ given = host THEN host ELSE IF given # <<>> /\ WebHostWithin(host, given) /\ 46 \in Range(given) THEN given ELSE Absent
\* The serialized client data (§5.8.1.1), with the text of the members that an extension adds.
AuthnClientData(s, type, challenge, more) ==
  LET Pair(key, v) == <<34>> \o key \o N("\":\"") \o v \o <<34>>
      isNear == CredIsNear(s)
  IN <<123>> \o Pair(N("type"), type) \o <<44>> \o Pair(N("challenge"), PushText(challenge)) \o <<44>> \o Pair(N("origin"), CredHere(s)) \o N(",\"crossOrigin\":")
     \o (IF isNear THEN N("false") ELSE N("true,") \o Pair(N("topOrigin"), WebWriteOrigin(NavOriginAt(s, WebTopPage(s, s.realmId))))) \o more \o <<125>>
AuthnIds(s, list) == LET known == SelectSeq(list, LAMBDA one : one["type"] = SV("public-key")) IN [i \in DOMAIN known |-> WebSourceBytes(s, known[i]["id"])] \o <<>>
\* What a member that takes words says, where an unknown word is as good as none.
AuthnWord(record, name, known, default) == LET word == WebFieldOr(record, name, default) IN IF word \in known THEN word ELSE default
AuthnVerification(record) == AuthnWord(record, "userVerification", {SV("required"), SV("preferred"), SV("discouraged")}, SV("preferred"))
\* The salts of the pseudo-random function extension (§10.1.4).
AuthnSalts(s, values) ==
  LET Salt(name) == DigestOf("SHA-256", N("WebAuthn PRF") \o <<0>> \o WebSourceBytes(s, values[name])) IN IF "second" \in DOMAIN values THEN <<Salt("first"), Salt("second")>> ELSE <<Salt("first")>>
AuthnResults(credential, salts) ==
  LET Result(i) == AuthnBytes(MacOf("SHA-256", credential.seed, salts[i]))
  IN AuthnFields(<<<<SV("first"), Result(1)>>>> \o (IF Len(salts) = 1 THEN <<>> ELSE <<<<SV("second"), Result(2)>>>>))
AuthnRefuse(s, name) == IF name = "TypeError" THEN ThrowTypeError(s) ELSE WebThrow(s, name)

\* Creating a credential (§5.1.3). The plan of a request has copies of the buffers that a page gives.
AuthnAskToMake(s, options) ==
  LET pk == options["publicKey"]
      isNear == CredIsNear(s)
      isConditional == options["mediation"] = SV("conditional")
      handle == WebSourceBytes(s, pk["user"]["id"])
      party == AuthnParty(s, IF "id" \in DOMAIN pk["rp"] THEN pk["rp"]["id"].value ELSE Absent)
      kinds == SelectSeq(pk["pubKeyCredParams"], LAMBDA one : one["type"] = SV("public-key"))
      wants == WebFieldOr(pk, "authenticatorSelection", <<>>)
      more == WebFieldOr(pk, "extensions", <<>>)
      prf == WebFieldOr(more, "prf", Absent)
      large == WebFieldOr(more, "largeBlob", Absent)
      isBadRandom == IF prf = Absent THEN FALSE ELSE "evalByCredential" \in DOMAIN prf
      isPayment == WebFieldOr(WebFieldOr(more, "payment", <<>>), "isPayment", False) = True
      bound == IF isPayment THEN SpcMade(s, more["payment"], pk["pubKeyCredParams"]) ELSE [s |-> s, v |-> Absent]
      isBadLarge == IF large = Absent THEN FALSE ELSE "read" \in DOMAIN large \/ "write" \in DOMAIN large
      error ==
        CASE ~isNear /\ (isConditional \/ ~UserIsActive(s, s.realmId)) -> "NotAllowedError"
          [] Len(handle) \notin 1..64 -> "TypeError" [] CredIsOpaque(s) -> "NotAllowedError" [] party = Absent -> "SecurityError"
          [] kinds = <<>> /\ pk["pubKeyCredParams"] # <<>> -> "NotSupportedError" [] isBadRandom \/ isBadLarge -> "NotSupportedError" [] isPayment /\ ~SpcIsFit(wants) -> "TypeError"
          [] isConditional /\ CredHere(s) \notin Range(WebState(s).vault.seen) -> "NotAllowedError"
          [] OTHER -> ""
      residence == AuthnWord(wants, "residentKey", {SV("required"), SV("preferred"), SV("discouraged")}, IF WebFieldOr(wants, "requireResidentKey", False) = True THEN SV("required") ELSE SV("discouraged"))
      attestation == AuthnWord(pk, "attestation", {SV("none"), SV("indirect"), SV("direct"), SV("enterprise")}, SV("none"))
      plan == [isMaking |-> TRUE, clientData |-> AuthnClientData(s, N("webauthn.create"), WebSourceBytes(s, pk["challenge"]), IF isPayment THEN SpcPart(SpcKeyPart(bound.v)) ELSE <<>>), payment |-> IF isPayment THEN [secret |-> bound.v] ELSE Absent, party |-> party, handle |-> handle, name |-> pk["user"]["name"].value, shown |-> pk["user"]["displayName"].value,
               isSigned |-> kinds = <<>> \/ (\E i \in DOMAIN kinds : kinds[i]["alg"] = IntV(-7)), excluded |-> AuthnIds(s, pk["excludeCredentials"]), isPresent |-> ~isConditional,
               place |-> AuthnWord(wants, "authenticatorAttachment", {SV("platform"), SV("cross-platform")}, Absent), residence |-> residence, verification |-> AuthnVerification(wants),
               formats |-> IF attestation = SV("none") THEN <<SV("none")>> ELSE pk["attestationFormats"], isProps |-> WebFieldOr(more, "credProps", False) = True, isPin |-> WebFieldOr(more, "minPinLength", False) = True,
               note |-> IF "credBlob" \in DOMAIN more THEN WebSourceBytes(s, more["credBlob"]) ELSE Absent, large |-> IF large = Absent THEN Absent ELSE WebFieldOr(large, "support", SV("preferred")),
               salts |-> IF prf = Absent THEN Absent ELSE IF "eval" \in DOMAIN prf THEN AuthnSalts(s, prf["eval"]) ELSE <<>>]
  IN IF error # "" THEN AuthnRefuse(s, error) ELSE CredStart(IF isNear THEN bound.s ELSE UserConsume(bound.s, s.realmId), "authnMake", <<"publicKey">>, plan, CredSignal(options))
\* An authenticator's operation gives [s, e, …], where e names the error that refused it.
AuthnMakeWith(s, plan, one) ==
  LET isKept == plan.residence = SV("required") \/ (plan.residence = SV("preferred") /\ one.hasResidentKey)
      isVerified == plan.verification # SV("discouraged") /\ one.hasUserVerification
      isUnfit == (plan.place # Absent /\ plan.place # AuthnPlace(one)) \/ (isKept /\ ~one.hasResidentKey) \/ (plan.verification = SV("required") /\ ~isVerified) \/ (plan.large = SV("required") /\ ~AuthnHas(one, N("largeBlob")))
      isExcluded == \E i \in DOMAIN one.credentials : one.credentials[i].party = plan.party /\ one.credentials[i].id \in Range(plan.excluded)
      error == CASE isUnfit \/ ~plan.isSigned -> "NotAllowedError" [] isExcluded /\ one.isUserConsenting -> "InvalidStateError"
                 [] ~one.isUserConsenting \/ (isVerified /\ ~one.isUserVerified) -> "NotAllowedError" [] OTHER -> ""
      random == CryptoRandom(s, 64)
      secret == CryptoRandomBelow(random.s, AuthnCurve.order.modulus)
      isNoted == plan.note # Absent /\ AuthnHas(one, N("credBlob")) /\ (IF plan.note = Absent THEN FALSE ELSE Len(plan.note) <= 32)
      made == [id |-> SubSeq(random.v, 1, 32), isKept |-> isKept, party |-> plan.party, secret |-> secret.v, handle |-> plan.handle, count |-> PosZero, large |-> Absent, note |-> IF isNoted THEN plan.note ELSE <<>>,
               seed |-> SubSeq(random.v, 33, 64), isEligible |-> one.isEligible, isBacked |-> one.isBacked, name |-> plan.name, shown |-> plan.shown, isPayment |-> plan.payment # Absent]
      point == AuthnPoint(secret.v)
      more == (IF plan.note # Absent /\ AuthnHas(one, N("credBlob")) THEN <<CborText(N("credBlob")) \o CborBool(isNoted)>> ELSE <<>>) \o (IF plan.isPin /\ AuthnHas(one, N("minPinLength")) THEN <<CborText(N("minPinLength")) \o <<4>>>> ELSE <<>>)
      data == AuthnData(plan.party, plan.isPresent, isVerified, made, Repeat(0, 16) \o <<0, 32>> \o made.id \o AuthnCose(point), more)
      known == IF one.protocol = N("ctap1/u2f") THEN <<SV("none")>> ELSE <<SV("packed"), SV("none")>>
      format == LET fit == SelectSeq(plan.formats, LAMBDA name : name \in Range(known)) IN IF fit = <<>> THEN known[1] ELSE fit[1]
      signed == AuthnSign(secret.s, secret.v, data \o DigestOf("SHA-256", plan.clientData))
      statement == IF format = SV("none") THEN CborMap(<<>>) ELSE CborMap(<<CborText(N("alg")) \o <<38>>, CborText(N("sig")) \o CborBytes(signed.v)>>)
      credentials == Append(SelectSeq(one.credentials, LAMBDA other : ~(isKept /\ other.isKept /\ other.party = made.party /\ other.handle = made.handle)), made)
      isLarge == AuthnHas(one, N("largeBlob"))
      \* A CTAP 2.0 authenticator may keep a credential unasked, so whether it did isn't known.
      props == IF one.protocol = N("ctap2") /\ one.hasResidentKey /\ ~isKept THEN <<>> ELSE <<<<SV("rk"), AuthnValue(Bool(isKept))>>>>
      isRandom == AuthnHas(one, N("prf"))
      randoms == IF ~isRandom \/ plan.salts \in {Absent, <<>>} THEN <<>> ELSE <<<<SV("results"), AuthnResults(made, plan.salts)>>>>
      results == (IF plan.note = Absent THEN <<>> ELSE <<<<SV("credBlob"), AuthnValue(Bool(isNoted))>>>>) \o (IF plan.isProps THEN <<<<SV("credProps"), AuthnFields(props)>>>> ELSE <<>>)
                 \o (IF plan.large = Absent THEN <<>> ELSE <<<<SV("largeBlob"), AuthnFields(<<<<SV("supported"), AuthnValue(Bool(isLarge))>>>>)>>>>)
                 \o (IF plan.salts = Absent THEN <<>> ELSE <<<<SV("prf"), AuthnFields(<<<<SV("enabled"), AuthnValue(Bool(isRandom))>>>> \o randoms)>>>>)
      public == DerPublicOf(CryptoOids["EC"], DerItem(6, CryptoOids["P-256"]), CurveWrite(AuthnCurve, point))
      object == CborMap(<<CborText(N("fmt")) \o CborText(format.value), CborText(N("attStmt")) \o statement, CborText(N("authData")) \o CborBytes(data)>>)
  IN IF error # "" THEN [s |-> s, e |-> error]
     ELSE [s |-> AuthnPut(IF format = SV("none") THEN secret.s ELSE signed.s, [one EXCEPT !.credentials = credentials]), e |-> "", id |-> made.id, place |-> AuthnPlace(one), results |-> AuthnFields(results),
           response |-> <<<<SV("attestationObject"), AuthnBytes(object)>>, <<SV("authenticatorData"), AuthnBytes(data)>>, <<SV("clientDataJSON"), AuthnBytes(plan.clientData)>>, <<SV("publicKey"), AuthnBytes(public)>>,
                          <<SV("publicKeyAlgorithm"), AuthnValue(IntV(-7))>>, <<SV("transports"), [k |-> "list", list |-> <<Str(one.transport)>>]>>>>]
\* Asks each authenticator until one serves the request.
AuthnTry(s, plan, i) ==
  LET held == WebState(s).wallet.held
      got == IF plan.isMaking THEN AuthnMakeWith(s, plan, held[i]) ELSE AuthnGetWith(s, plan, held[i])
  IN IF i > Len(held) THEN [s |-> s, e |-> "NotAllowedError"] ELSE IF got.e # "NotAllowedError" THEN got ELSE AuthnTry(s, plan, i + 1)
\* The object that shows what an authenticator did, whose response has attributes for the parts that shown lists.
AuthnObject(s, got, iface, shown) ==
  LET Part(name) == LET at == SelectSeq(got.response, LAMBDA one : one[1] = name) IN IF at = <<>> THEN AuthnValue(Null) ELSE at[1][2]
      Step(acc, pair) == LET one == AuthnShow(acc.s, Part(pair[2]), FALSE) IN [s |-> one.s, v |-> (pair[1] :> one.v) @@ acc.v]
      slots == WebFold(Step, [s |-> s, v |-> [parts |-> got.response]], shown)
      response == WebAlloc(slots.s, iface, slots.v)
      raw == StreamBufferOf(response.s, got.id)
  IN WebAlloc(raw.s, "PublicKeyCredential", [id |-> Str(PushText(got.id)), type |-> SV("public-key"), rawId |-> raw.v, raw |-> got.id, response |-> response.v, authenticatorAttachment |-> got.place, results |-> got.results])
AuthnEnd(s, promise, got, iface, shown) == LET made == AuthnObject(got.s, got, iface, shown) IN IF got.e # "" THEN LET error == WebException(got.s, got.e, WebExceptionNames[got.e]) IN StreamReject(error.s, promise, error.v) ELSE StreamResolve(made.s, promise, made.v)
AuthnMade(s, task) ==
  IF ~StreamIsPending(s, task.promise) THEN s ELSE AuthnEnd(s, task.promise, SpcSigned(AuthnTry(s, task.options, 1), task.options), "AuthenticatorAttestationResponse", <<<<"attestationObject", SV("attestationObject")>>, <<"clientDataJSON", SV("clientDataJSON")>>>>)

\* Using a credential (§5.1.4).
AuthnPlanToGet(s, pk, party, clientData) ==
  LET more == WebFieldOr(pk, "extensions", <<>>)
      prf == WebFieldOr(more, "prf", Absent)
      by == IF prf = Absent THEN <<>> ELSE WebFieldOr(prf, "evalByCredential", <<>>)
      large == WebFieldOr(more, "largeBlob", Absent)
  IN [isMaking |-> FALSE, clientData |-> clientData, party |-> party, isListed |-> pk["allowCredentials"] # <<>>, ids |-> AuthnIds(s, pk["allowCredentials"]), verification |-> AuthnVerification(pk), payment |-> Absent,
      isConditional |-> FALSE, isSilent |-> FALSE, isNoted |-> WebFieldOr(more, "getCredBlob", False) = True, isRandom |-> prf # Absent,
      salts |-> [i \in DOMAIN by |-> <<AuthnDecoded(by[i][1].value), AuthnSalts(s, by[i][2])>>] \o <<>>, eval |-> IF prf = Absent THEN <<>> ELSE IF "eval" \in DOMAIN prf THEN AuthnSalts(s, prf["eval"]) ELSE <<>>,
      isReading |-> IF large = Absent THEN FALSE ELSE WebFieldOr(large, "read", False) = True, written |-> IF large = Absent THEN Absent ELSE IF "write" \in DOMAIN large THEN WebSourceBytes(s, large["write"]) ELSE Absent]
AuthnAskToGet(s, options) ==
  LET pk == options["publicKey"]
      isConditional == options["mediation"] = SV("conditional")
      isImmediate == WebFieldOr(options, "uiMode", EmptyStr) = SV("immediate")
      ids == AuthnIds(s, pk["allowCredentials"])
      party == AuthnParty(s, IF "rpId" \in DOMAIN pk THEN pk["rpId"].value ELSE Absent)
      more == WebFieldOr(pk, "extensions", <<>>)
      prf == WebFieldOr(more, "prf", Absent)
      by == IF prf = Absent THEN <<>> ELSE WebFieldOr(prf, "evalByCredential", <<>>)
      large == WebFieldOr(more, "largeBlob", Absent)
      isBadLarge == IF large = Absent THEN FALSE ELSE "support" \in DOMAIN large \/ ("write" \in DOMAIN large /\ ("read" \in DOMAIN large \/ Len(pk["allowCredentials"]) # 1))
      Named(one) == LET id == AuthnDecoded(one[1].value) IN IF id = Absent THEN FALSE ELSE id \in Range(ids)
      error ==
        CASE isConditional /\ isImmediate -> "NotSupportedError" [] isImmediate /\ (pk["allowCredentials"] # <<>> \/ ~UserIsActive(s, s.realmId)) -> "NotAllowedError"
          [] CredIsOpaque(s) \/ "payment" \in DOMAIN more -> "NotAllowedError" [] party = Absent -> "SecurityError" [] by # <<>> /\ pk["allowCredentials"] = <<>> -> "NotSupportedError"
          [] \E i \in DOMAIN by : ~Named(by[i]) -> "SyntaxError" [] isBadLarge -> "NotSupportedError"
          [] OTHER -> ""
      plan == [AuthnPlanToGet(s, pk, party, AuthnClientData(s, N("webauthn.get"), WebSourceBytes(s, pk["challenge"]), <<>>)) EXCEPT !.isConditional = isConditional, !.isSilent = options["mediation"] = SV("silent")]
  IN IF error # "" THEN AuthnRefuse(s, error) ELSE CredStart(s, "authnGet", <<"publicKey">>, plan, CredSignal(options))
AuthnGetWith(s, plan, one) ==
  LET found == SelectSeq(one.credentials, LAMBDA other : other.party = plan.party /\ (IF plan.isListed THEN other.id \in Range(plan.ids) ELSE other.isKept))
      isVerified == plan.verification # SV("discouraged") /\ one.hasUserVerification
      isLarge == AuthnHas(one, N("largeBlob"))
      taken == found[Len(found)]
      used == [taken EXCEPT !.count = IF @ = Absent THEN Absent ELSE NumAdd(@, OneNum), !.large = IF plan.written = Absent \/ ~isLarge THEN @ ELSE plan.written]
      isNoted == plan.isNoted /\ AuthnHas(one, N("credBlob"))
      data == AuthnData(plan.party, TRUE, isVerified, used, <<>>, IF isNoted THEN <<CborText(N("credBlob")) \o CborBytes(used.note)>> ELSE <<>>)
      signed == AuthnSign(s, used.secret, data \o DigestOf("SHA-256", plan.clientData))
      own == SelectSeq(plan.salts, LAMBDA entry : entry[1] = used.id)
      salts == IF own = <<>> THEN plan.eval ELSE own[1][2]
      results == (IF isNoted THEN <<<<SV("getCredBlob"), AuthnBytes(used.note)>>>> ELSE <<>>)
                 \o (IF plan.written # Absent THEN <<<<SV("largeBlob"), AuthnFields(<<<<SV("written"), AuthnValue(Bool(isLarge))>>>>)>>>>
                     ELSE IF plan.isReading THEN <<<<SV("largeBlob"), AuthnFields(IF used.large = Absent THEN <<>> ELSE <<<<SV("blob"), AuthnBytes(used.large)>>>>)>>>> ELSE <<>>)
                 \o (IF plan.isRandom THEN <<<<SV("prf"), AuthnFields(IF salts = <<>> \/ ~AuthnHas(one, N("prf")) THEN <<>> ELSE <<<<SV("results"), AuthnResults(used, salts)>>>>)>>>> ELSE <<>>)
      handle == IF used.handle = Absent \/ one.protocol = N("ctap1/u2f") THEN <<>> ELSE <<<<SV("userHandle"), AuthnBytes(used.handle)>>>>
  IN IF found = <<>> \/ (plan.verification = SV("required") /\ ~isVerified) \/ ~one.isUserConsenting \/ (isVerified /\ ~one.isUserVerified) THEN [s |-> s, e |-> "NotAllowedError"]
     ELSE [s |-> AuthnPut(signed.s, [one EXCEPT !.credentials = [i \in DOMAIN @ |-> IF @[i].id = used.id THEN used ELSE @[i]] \o <<>>]), e |-> "", id |-> used.id, place |-> AuthnPlace(one), results |-> AuthnFields(results),
           response |-> <<<<SV("authenticatorData"), AuthnBytes(data)>>, <<SV("clientDataJSON"), AuthnBytes(plan.clientData)>>, <<SV("signature"), AuthnBytes(signed.v)>>>> \o handle]
AuthnUsed == <<<<"authenticatorData", SV("authenticatorData")>>, <<"clientDataJSON", SV("clientDataJSON")>>, <<"signature", SV("signature")>>, <<"userHandle", SV("userHandle")>>>>
AuthnGot(s, task) ==
  LET got == AuthnTry(s, task.options, 1)
  IN CASE ~StreamIsPending(s, task.promise) \/ task.options.isConditional -> s [] task.options.isSilent -> StreamResolve(s, task.promise, Null)
       [] OTHER -> AuthnEnd(IF got.e = "" THEN CredSeen(got.s) ELSE got.s, task.promise, IF got.e = "" THEN [got EXCEPT !.s = CredSeen(@)] ELSE got, "AuthenticatorAssertionResponse", AuthnUsed)

\* The members of the results.
WebSlots_PublicKeyCredential == {"rawId", "response", "authenticatorAttachment"}
WebSlots_AuthenticatorResponse == {"clientDataJSON"}
WebSlots_AuthenticatorAttestationResponse == {"attestationObject"}
WebSlots_AuthenticatorAssertionResponse == {"authenticatorData", "signature", "userHandle"}
AuthnAnswer(s, part, isJson) == LET shown == AuthnShow(s, part, isJson) IN Ok(shown.s, shown.v)
AuthnPart(s, this, name) == LET parts == O(s, this).slots.parts IN AuthnAnswer(s, SelectSeq(parts, LAMBDA one : one[1] = name)[1][2], FALSE)
AuthenticatorAttestationResponse_getTransports(s, this, a) == AuthnPart(s, this, SV("transports"))
AuthenticatorAttestationResponse_getAuthenticatorData(s, this, a) == AuthnPart(s, this, SV("authenticatorData"))
AuthenticatorAttestationResponse_getPublicKey(s, this, a) == AuthnPart(s, this, SV("publicKey"))
AuthenticatorAttestationResponse_getPublicKeyAlgorithm(s, this, a) == AuthnPart(s, this, SV("publicKeyAlgorithm"))
PublicKeyCredential_getClientExtensionResults(s, this, a) == AuthnAnswer(s, O(s, this).slots.results, FALSE)
PublicKeyCredential_toJSON(s, this, a) ==
  LET slots == O(s, this).slots
  IN AuthnAnswer(s, AuthnFields(<<<<SV("authenticatorAttachment"), AuthnValue(slots.authenticatorAttachment)>>, <<SV("clientExtensionResults"), slots.results>>, <<SV("id"), AuthnValue(slots.id)>>, <<SV("rawId"), AuthnBytes(slots.raw)>>,
                                  <<SV("response"), AuthnFields(O(s, slots.response).slots.parts)>>, <<SV("type"), AuthnValue(slots.type)>>>>), TRUE)

\* What the client can do (§5.1.7).
AuthnIsBuiltIn(s) == LET held == WebState(s).wallet.held IN \E i \in DOMAIN held : held[i].transport = N("internal") /\ held[i].hasUserVerification
PublicKeyCredential_isConditionalMediationAvailable(s, this, a) == WebResolved(s, True)
PublicKeyCredential_isUserVerifyingPlatformAuthenticatorAvailable(s, this, a) == WebResolved(s, Bool(AuthnIsBuiltIn(s)))
PublicKeyCredential_getClientCapabilities(s, this, a) ==
  LET built == Bool(AuthnIsBuiltIn(s))
      made == WebRecord(s, <<<<SV("conditionalCreate"), True>>, <<SV("conditionalGet"), True>>, <<SV("extension:credBlob"), True>>, <<SV("extension:credProps"), True>>, <<SV("extension:getCredBlob"), True>>,
                             <<SV("extension:largeBlob"), True>>, <<SV("extension:minPinLength"), True>>, <<SV("extension:prf"), True>>, <<SV("hybridTransport"), False>>, <<SV("passkeyPlatformAuthenticator"), built>>,
                             <<SV("relatedOrigins"), False>>, <<SV("signalAllAcceptedCredentials"), True>>, <<SV("signalCurrentUserDetails"), True>>, <<SV("signalUnknownCredential"), True>>, <<SV("userVerifyingPlatformAuthenticator"), built>>>>)
  IN WebResolved(made.s, made.v)

\* Options from JSON (§5.1.8 and §5.1.9), whose text becomes a buffer where the type wants one.
AuthnRead(s, t, v) ==
  LET bytes == AuthnDecoded(v.value)
      buffer == StreamBufferOf(s, bytes)
      Field(acc, field) == LET one == AuthnRead(acc.s, field.t, v[field.name]) IN [s |-> one.s, isBad |-> acc.isBad \/ one.isBad, v |-> (field.name :> one.v) @@ acc.v]
      Item(acc, item) == LET one == AuthnRead(acc.s, t.t, item) IN [s |-> one.s, isBad |-> acc.isBad \/ one.isBad, v |-> Append(acc.v, one.v)]
      Entry(acc, entry) == LET one == AuthnRead(acc.s, t.t, entry[2]) IN [s |-> one.s, isBad |-> acc.isBad \/ one.isBad, v |-> Append(acc.v, <<entry[1], one.v>>)]
      start == [s |-> s, isBad |-> FALSE, v |-> <<>>]
  IN CASE t.k = "buffer" \/ (t.k = "union" /\ WebUnionHas(t, {"buffer"})) -> IF bytes = Absent THEN [s |-> s, isBad |-> TRUE, v |-> Null] ELSE [s |-> buffer.s, isBad |-> FALSE, v |-> buffer.v]
       [] t.k = "dictionary" -> WebFold(Field, start, SelectSeq(WebDictionaries[t.name], LAMBDA field : field.name \in DOMAIN v))
       [] t.k = "sequence" -> WebFold(Item, start, v) [] t.k = "record" -> WebFold(Entry, start, v)
       [] OTHER -> [s |-> s, isBad |-> FALSE, v |-> v]
AuthnOptions(s, name, json) ==
  LET read == AuthnRead(s, [k |-> "dictionary", name |-> name], json)
      made == WebOfDictionary(read.s, name, read.v)
  IN IF read.isBad THEN WebThrow(s, "EncodingError") ELSE Ok(made.s, made.v)
PublicKeyCredential_parseCreationOptionsFromJSON(s, this, a) == AuthnOptions(s, "PublicKeyCredentialCreationOptions", a[1])
PublicKeyCredential_parseRequestOptionsFromJSON(s, this, a) == AuthnOptions(s, "PublicKeyCredentialRequestOptions", a[1])

\* The signal methods (§5.1.10). Change says what becomes of a credential of the relying party, which Absent removes.
AuthnSignal(s, party, ids, Change(_)) ==
  LET Told(one) == LET changed == [i \in DOMAIN one.credentials |-> IF one.credentials[i].party = party THEN Change(one.credentials[i]) ELSE one.credentials[i]] IN [one EXCEPT !.credentials = SelectSeq(changed, LAMBDA other : other # Absent)]
  IN IF \E i \in DOMAIN ids : AuthnDecoded(ids[i].value) = Absent THEN ThrowTypeError(s) ELSE IF AuthnParty(s, party) = Absent THEN WebThrow(s, "SecurityError")
     ELSE WebResolved(SetWebState(s, [wallet |-> [WebState(s).wallet EXCEPT !.held = [i \in DOMAIN @ |-> Told(@[i])] \o <<>>]]), Undefined)
PublicKeyCredential_signalUnknownCredential(s, this, a) ==
  LET id == AuthnDecoded(a[1]["credentialId"].value) IN AuthnSignal(s, a[1]["rpId"].value, <<a[1]["credentialId"]>>, LAMBDA one : IF one.isKept /\ one.id = id THEN Absent ELSE one)
PublicKeyCredential_signalAllAcceptedCredentials(s, this, a) ==
  LET user == AuthnDecoded(a[1]["userId"].value)
      ids == a[1]["allAcceptedCredentialIds"]
  IN AuthnSignal(s, a[1]["rpId"].value, <<a[1]["userId"]>> \o ids, LAMBDA one : IF one.isKept /\ one.handle = user /\ (\A i \in DOMAIN ids : AuthnDecoded(ids[i].value) # one.id) THEN Absent ELSE one)
PublicKeyCredential_signalCurrentUserDetails(s, this, a) ==
  LET user == AuthnDecoded(a[1]["userId"].value)
  IN AuthnSignal(s, a[1]["rpId"].value, <<a[1]["userId"]>>, LAMBDA one : IF one.isKept /\ one.handle = user THEN [one EXCEPT !.name = a[1]["name"].value, !.shown = a[1]["displayName"].value] ELSE one)

\* The driver's commands (§11).
AuthnKeys ==
  <<<<"protocol", SV("protocol")>>, <<"transport", SV("transport")>>, <<"hasResidentKey", SV("hasResidentKey")>>, <<"hasUserVerification", SV("hasUserVerification")>>, <<"isUserConsenting", SV("isUserConsenting")>>,
    <<"isUserVerified", SV("isUserVerified")>>, <<"extensions", SV("extensions")>>, <<"defaultBackupEligibility", SV("defaultBackupEligibility")>>, <<"defaultBackupState", SV("defaultBackupState")>>,
    <<"credentialId", SV("credentialId")>>, <<"isResidentCredential", SV("isResidentCredential")>>, <<"rpId", SV("rpId")>>, <<"privateKey", SV("privateKey")>>, <<"userHandle", SV("userHandle")>>, <<"signCount", SV("signCount")>>,
    <<"largeBlob", SV("largeBlob")>>, <<"backupEligibility", SV("backupEligibility")>>, <<"backupState", SV("backupState")>>, <<"userName", SV("userName")>>, <<"userDisplayName", SV("userDisplayName")>>>>
AuthnSecret(units) ==
  LET octets == AuthnDecoded(units)
      key == DerPrivate(octets)
      items == DerSequence(key.key)
  IN IF octets = Absent THEN Absent ELSE IF key = Empty THEN Absent ELSE IF key.oid # CryptoOids["EC"] \/ ~DerHas(items, <<2, 4>>) THEN Absent ELSE BigFrom(items[2].body)
AuthnListed(s, one) ==
  LET key == DerPrivateOf(CryptoOids["EC"], DerItem(6, CryptoOids["P-256"]), DerItem(48, <<2, 1, 1>> \o DerItem(4, BigTo(one.secret, 32)) \o DerItem(161, DerItem(3, <<0>> \o CurveWrite(AuthnCurve, AuthnPoint(one.secret))))))
  IN AuthnShow(s, AuthnFields(<<<<SV("credentialId"), AuthnBytes(one.id)>>, <<SV("isResidentCredential"), AuthnValue(Bool(one.isKept))>>, <<SV("rpId"), AuthnValue(Str(one.party))>>, <<SV("privateKey"), AuthnBytes(key)>>>>
       \o (IF one.handle = Absent THEN <<>> ELSE <<<<SV("userHandle"), AuthnBytes(one.handle)>>>>) \o <<<<SV("signCount"), AuthnValue(IF one.count = Absent THEN Null ELSE Num(one.count))>>>>
       \o (IF one.large = Absent THEN <<>> ELSE <<<<SV("largeBlob"), AuthnBytes(one.large)>>>>)
       \o <<<<SV("backupEligibility"), AuthnValue(Bool(one.isEligible))>>, <<SV("backupState"), AuthnValue(Bool(one.isBacked))>>, <<SV("userName"), AuthnValue(Str(one.name))>>, <<SV("userDisplayName"), AuthnValue(Str(one.shown))>>>>), TRUE)
AuthnDrive(s, key, name, state, data) ==
  LET given == HostFields(s, data, AuthnKeys)
      wallet == WebState(s).wallet
      Flag(field, default) == WebFieldOr(given, field, Bool(default)) = True
      Text(field) == WebFieldOr(given, field, EmptyStr).value
      listed == CreateListFromArrayLike(s, WebFieldOr(given, "extensions", Undefined), "all")
      extensions == IF "extensions" \in DOMAIN given THEN [i \in DOMAIN Val(listed) |-> Val(listed)[i].value] \o <<>> ELSE <<>>
      label == N("authenticator-") \o IntUnits(wallet.next)
      made == [id |-> label, protocol |-> Text("protocol"), transport |-> Text("transport"), hasResidentKey |-> Flag("hasResidentKey", FALSE), hasUserVerification |-> Flag("hasUserVerification", FALSE), isUserConsenting |-> Flag("isUserConsenting", TRUE),
               isUserVerified |-> Flag("isUserVerified", FALSE), extensions |-> extensions, isEligible |-> Flag("defaultBackupEligibility", FALSE), isBacked |-> Flag("defaultBackupState", FALSE), credentials |-> <<>>]
      isBadMake == made.protocol \notin {N("ctap1/u2f"), N("ctap2"), N("ctap2_1")} \/ made.transport \notin {N("usb"), N("nfc"), N("ble"), N("smart-card"), N("hybrid"), N("internal")}
                   \/ (\E i \in DOMAIN extensions : extensions[i] \notin {N("credBlob"), N("largeBlob"), N("minPinLength"), N("prf")})
      ours == SelectSeq(wallet.held, LAMBDA other : other.id = name)
      one == ours[1]
      Bytes(field) == IF field \in DOMAIN given THEN AuthnDecoded(Text(field)) ELSE Absent
      Count(default) == IF "signCount" \notin DOMAIN given THEN default ELSE IF given["signCount"] = Null THEN Absent ELSE given["signCount"].value
      isKept == Flag("isResidentCredential", FALSE)
      seed == CryptoRandom(s, 32)
      added == [id |-> Bytes("credentialId"), isKept |-> isKept, party |-> Text("rpId"), secret |-> AuthnSecret(Text("privateKey")), handle |-> Bytes("userHandle"), count |-> Count(Absent), large |-> Bytes("largeBlob"), note |-> <<>>, seed |-> seed.v,
                isEligible |-> Flag("backupEligibility", one.isEligible), isBacked |-> Flag("backupState", one.isBacked), name |-> Text("userName"), shown |-> Text("userDisplayName"), isPayment |-> FALSE]
      isBadCredential == added.id = Absent \/ added.secret = Absent \/ "isResidentCredential" \notin DOMAIN given \/ "signCount" \notin DOMAIN given \/ added.party = <<>> \/ (\E field \in {"userHandle", "largeBlob"} : field \in DOMAIN given /\ Bytes(field) = Absent)
                         \/ (isKept /\ (added.handle = Absent \/ ~one.hasResidentKey))
      id == AuthnDecoded(state)
      isIn == \E i \in DOMAIN one.credentials : one.credentials[i].id = id
      Changed(other) == [other EXCEPT !.isEligible = Flag("backupEligibility", @), !.isBacked = Flag("backupState", @), !.count = Count(@)]
      shown == WebFold(LAMBDA acc, other : LET next == AuthnListed(acc.s, other) IN [s |-> next.s, v |-> Append(acc.v, next.v)], [s |-> s, v |-> <<>>], one.credentials)
      Put(t, fields) == Ok(AuthnPut(t, fields @@ one), Undefined)
  IN CASE key = N("addAuthenticator") -> IF isBadMake THEN ThrowTypeError(s) ELSE Ok(SetWebState(s, [wallet |-> [next |-> wallet.next + 1, held |-> Append(wallet.held, made)]]), Str(label))
       [] ours = <<>> -> ThrowTypeError(s)
       [] key = N("dropAuthenticator") -> Ok(SetWebState(s, [wallet |-> [wallet EXCEPT !.held = SelectSeq(@, LAMBDA other : other.id # name)]]), Undefined)
       [] key = N("addCredential") -> IF isBadCredential THEN ThrowTypeError(s) ELSE Put(seed.s, [credentials |-> Append(one.credentials, added)])
       [] key = N("credentials") -> CreateArrayFromList(shown.s, shown.v)
       [] key = N("dropCredentials") -> Put(s, [credentials |-> <<>>])
       [] key = N("verifyUser") -> IF "isUserVerified" \notin DOMAIN given THEN ThrowTypeError(s) ELSE Put(s, [isUserVerified |-> Flag("isUserVerified", FALSE)])
       [] ~isIn -> ThrowTypeError(s)
       [] key = N("dropCredential") -> Put(s, [credentials |-> SelectSeq(one.credentials, LAMBDA other : other.id # id)])
       [] key = N("changeCredential") -> Put(s, [credentials |-> [i \in DOMAIN one.credentials |-> IF one.credentials[i].id = id THEN Changed(one.credentials[i]) ELSE one.credentials[i]] \o <<>>])
