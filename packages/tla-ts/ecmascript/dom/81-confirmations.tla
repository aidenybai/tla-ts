\* Secure Payment Confirmation. The agent's till has the mode that a driver sets for its dialog, and the browser bound keys, each
\* <<credential, private key>>. The keys are ES256 ones, and no hardware keeps them.
SpcMethod == N("secure-payment-confirmation")
\* The host refuses a challenge or a credential of 1 MiB or more.
SpcMost == 1048576
SpcIsUrl(units) == WebParseUrl(units, Empty).ok
SpcIsDomain(units) ==
  LET ascii == WebDomainToAscii(units) IN IF ascii = Absent THEN FALSE ELSE ~WebEndsInNumber(ascii) /\ \A i \in DOMAIN WebSplitOn(ascii, 46) : WebSplitOn(ascii, 46)[i] # <<>>
\* What is wrong with the caller's locales, or "". The dialog speaks American English.
SpcLocale(tags, i) ==
  IF i > Len(tags) THEN "NotSupportedError" ELSE IF HostLocaleAnswer(tags[i].value).found = "invalid" THEN "TypeError" ELSE IF WebLower(tags[i].value) \in {N("en"), N("en-us")} THEN "" ELSE SpcLocale(tags, i + 1)
\* Validates the data of the method, and gives what the request keeps of it, or Absent without data.
SpcRead(s, method) ==
  LET read == WebConvert(s, method["data"], [k |-> "dictionary", name |-> "SecurePaymentConfirmationRequest"])
      data == Val(read)
      Text(record, name) == IF name \in DOMAIN record THEN record[name].value ELSE Absent
      ids == [i \in DOMAIN data["credentialIds"] |-> WebSourceBytes(read.s, data["credentialIds"][i])] \o <<>>
      challenge == WebSourceBytes(read.s, data["challenge"])
      kept == StreamBufferOf(read.s, challenge)
      tool == data["instrument"]
      payee == WebParseUrl(Text(data, "payeeOrigin"), Empty)
      logos == WebFieldOr(data, "paymentEntitiesLogos", <<>>)
      locale == WebFieldOr(data, "locale", <<>>)
      fault ==
        CASE ids = <<>> \/ (\E i \in DOMAIN ids : ids[i] = <<>>) -> "RangeError"
          [] challenge = <<>> \/ Len(challenge) >= SpcMost \/ (\E i \in DOMAIN ids : Len(ids[i]) >= SpcMost) -> "TypeError"
          [] tool["displayName"] = EmptyStr \/ ~SpcIsUrl(tool["icon"].value) \/ Text(tool, "details") = <<>> \/ ~SpcIsDomain(data["rpId"].value) -> "TypeError"
          [] Text(data, "payeeName") = <<>> \/ (Text(data, "payeeName") = Absent /\ Text(data, "payeeOrigin") = Absent) -> "TypeError"
          [] (IF Text(data, "payeeOrigin") = Absent THEN FALSE ELSE IF payee.ok THEN payee.url.scheme # N("https") ELSE TRUE) -> "TypeError"
          [] \E i \in DOMAIN logos : ~SpcIsUrl(logos[i]["url"].value) \/ logos[i]["label"] = EmptyStr -> "TypeError"
          [] DOMAIN WebFieldOr(data, "extensions", <<>>) # {} /\ data["rpId"].value # WebUrlPart(WebOriginUrl(s).host) -> "TypeError"
          [] OTHER -> IF locale = <<>> THEN "" ELSE SpcLocale(locale, 1)
      plan == [ids |-> ids, challenge |-> kept.v, party |-> data["rpId"].value, displayName |-> tool["displayName"].value, icon |-> tool["icon"].value, isNeeded |-> tool["iconMustBeShown"], details |-> Text(tool, "details"),
               payeeName |-> Text(data, "payeeName"), payeeOrigin |-> IF Text(data, "payeeOrigin") = Absent THEN Absent ELSE WebWriteOrigin(payee.url), logos |-> [i \in DOMAIN logos |-> [url |-> logos[i]["url"].value, label |-> logos[i]["label"].value]] \o <<>>,
               keys |-> WebFieldOr(data, "browserBoundPubKeyCredParams", <<>>), extensions |-> WebFieldOr(data, "extensions", <<>>), isReady |-> FALSE]
  IN IF "data" \notin DOMAIN method THEN Ok(s, Absent) ELSE IF IsAbrupt(read) THEN read
     ELSE IF fault = "" THEN Ok(kept.s, plan) ELSE IF fault = "RangeError" THEN ThrowError(read.s, "RangeError") ELSE IF fault = "TypeError" THEN ThrowTypeError(read.s) ELSE WebThrow(read.s, fault)

\* Whether a file is a picture that the host can decode.
SpcIsPicture(s, r) ==
  LET bytes == r.bytes
      isKnown == \E start \in {<<137, 80, 78, 71>>, N("GIF8"), <<255, 216, 255>>, N("BM"), N("RIFF")} : FetchStarts(bytes, start)
  IN IF ImageDecode(s, bytes, r.list) = Absent THEN FALSE ELSE isKnown => PictureDecode(bytes) # Absent
\* Checks if a payment can be made, once the pictures that the dialog shows are there.
SpcBegin(s, this) ==
  LET plan == O(s, this).slots.confirm
      now == WebState(s).time
      Load(acc, url) ==
        LET got == ScriptSend(acc.s, ScriptQuery(acc.s, WebParseUrl(url, Empty).url, [mode |-> N("no-cors"), credentials |-> N("same-origin"), destination |-> N("image"), referrer |-> N("about:client"), policy |-> <<>>, integrity |-> <<>>]), now)
        IN [s |-> got.s, list |-> Append(acc.list, IF got.r = Absent THEN FALSE ELSE SpcIsPicture(got.s, got.r)), ready |-> IntegerMax(acc.ready, got.ready)]
      loaded == WebInPage(s, WebHomeOf(s, this), LAMBDA t : WebFold(Load, [s |-> t, list |-> <<>>, ready |-> now], <<plan.icon>> \o [i \in DOMAIN plan.logos |-> plan.logos[i].url]))
      task == [kind |-> "device", step |-> "spcReady", request |-> this, shown |-> loaded.list]
  IN IF plan = Absent THEN s ELSE WebInPage(loaded.s, WebHomeOf(s, this), LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(loaded.ready - now), task).s]).s
\* Whether this device has a credential, which another site may only use if it was made for payments.
SpcHas(s, party, id) ==
  LET held == WebState(s).wallet.held
      isOwn == party = WebUrlPart(WebOriginUrl(s).host)
      Fits(one) == one.id = id /\ one.party = party /\ (isOwn \/ one.isPayment)
  IN \E i \in DOMAIN held : held[i].transport = N("internal") /\ \E k \in DOMAIN held[i].credentials : Fits(held[i].credentials[k])
SpcReady(s, task) ==
  LET plan == O(s, task.request).slots.confirm
      Shown(i) == IF task.shown[i + 1] THEN plan.logos[i] ELSE [plan.logos[i] EXCEPT !.url = <<>>]
      ready == [plan EXCEPT !.isReady = TRUE, !.icon = IF task.shown[1] THEN @ ELSE <<>>, !.logos = [i \in DOMAIN @ |-> Shown(i)] \o <<>>, !.ids = SelectSeq(@, LAMBDA id : SpcHas(s, plan.party, id))]
  IN IF ~task.shown[1] /\ plan.isNeeded = True THEN PayRefused(s, task.request, "NotSupportedError") ELSE SpcGo(SetSlots(s, task.request, [confirm |-> ready]), task.request)
\* What the user does with the dialog, which is nothing without a driver.
SpcGo(s, this) ==
  LET slots == O(s, this).slots
      mode == WebState(s).till.mode
      isOpen == slots.phase = "interactive" /\ ~slots.isUpdating /\ ~slots.isShipping /\ (IF slots.confirm = Absent THEN FALSE ELSE slots.confirm.isReady)
  IN CASE ~isOpen -> s [] mode = N("autoAccept") -> SpcAccept(s, this, slots.confirm.ids) [] mode = N("autoChooseToAuthAnotherWay") -> SpcAccept(s, this, <<>>)
       [] mode = N("autoReject") -> PayRefused(s, this, "AbortError") [] mode = N("autoOptOut") -> PayRefused(s, this, "OptOutError") [] OTHER -> s

\* The text of the payment member of client data, whose members are in alphabetical order.
SpcQuoted(units) == WebUtf8Encode(QuoteJSONString(units))
SpcObject(pairs) == LET given == SelectSeq(pairs, LAMBDA pair : pair[2] # Absent) IN <<123>> \o JoinUnits([i \in DOMAIN given |-> SpcQuoted(given[i][1]) \o <<58>> \o given[i][2]] \o <<>>, <<44>>) \o <<125>>
SpcOf(units) == IF units = Absent THEN Absent ELSE SpcQuoted(units)
SpcPart(pairs) == N(",\"payment\":") \o SpcObject(pairs)
SpcKeyPart(secret) == <<<<N("browserBoundPublicKey"), IF secret = Absent THEN Absent ELSE SpcQuoted(PushText(AuthnCose(AuthnPoint(secret))))>>>>
SpcTold(s, plan, total, secret) ==
  LET Logo(logo) == SpcObject(<<<<N("label"), SpcQuoted(logo.label)>>, <<N("url"), SpcQuoted(logo.url)>>>>)
      logos == JoinUnits([i \in DOMAIN plan.logos |-> Logo(plan.logos[i])] \o <<>>, <<44>>)
      tool == SpcObject(<<<<N("details"), SpcOf(plan.details)>>, <<N("displayName"), SpcQuoted(plan.displayName)>>, <<N("icon"), SpcQuoted(plan.icon)>>, <<N("iconMustBeShown"), IF plan.isNeeded = True THEN N("true") ELSE N("false")>>>>)
  IN SpcPart(SpcKeyPart(secret) \o <<<<N("instrument"), tool>>, <<N("payeeName"), SpcOf(plan.payeeName)>>, <<N("payeeOrigin"), SpcOf(plan.payeeOrigin)>>,
                                     <<N("paymentEntitiesLogos"), IF plan.logos = <<>> THEN Absent ELSE <<91>> \o logos \o <<93>>>>, <<N("rpId"), SpcQuoted(plan.party)>>,
                                     <<N("topOrigin"), SpcQuoted(WebWriteOrigin(NavOriginAt(s, WebTopPage(s, s.realmId))))>>,
                                     <<N("total"), SpcObject(<<<<N("currency"), SpcQuoted(total["currency"].value)>>, <<N("value"), SpcQuoted(total["value"].value)>>>>)>>>>)

\* Browser bound keys. A new one comes as [s, v], where v is Absent when no wanted algorithm is supported.
SpcNew(s, keys) ==
  LET made == CryptoRandomBelow(s, AuthnCurve.order.modulus) IN IF keys = <<>> \/ \E i \in DOMAIN keys : keys[i]["type"] = SV("public-key") /\ keys[i]["alg"] = IntV(-7) THEN [s |-> made.s, v |-> made.v] ELSE [s |-> s, v |-> Absent]
SpcMade(s, given, keys) == LET own == WebFieldOr(given, "browserBoundPubKeyCredParams", <<>>) IN SpcNew(s, IF own = <<>> THEN keys ELSE own)
SpcBound(s, id, keys) == LET known == SelectSeq(WebState(s).till.bound, LAMBDA one : one[1] = id) IN IF known = <<>> THEN SpcNew(s, keys) ELSE [s |-> s, v |-> known[1][2]]
SpcBind(s, id, secret) == LET till == WebState(s).till IN SetWebState(s, [till |-> [till EXCEPT !.bound = Append(SelectSeq(@, LAMBDA one : one[1] # id), <<id, secret>>)]])
\* Whether a credential for payments is made as they need it.
SpcIsFit(wants) ==
  WebFieldOr(wants, "authenticatorAttachment", Null) = SV("platform") /\ WebFieldOr(wants, "residentKey", Null) \in {SV("required"), SV("preferred")} /\ WebFieldOr(wants, "userVerification", Null) = SV("required")
\* Adds the output of the payment extension to what an authenticator gave.
SpcSigned(got, plan) ==
  LET secret == plan.payment.secret
      signed == AuthnSign(got.s, secret, plan.clientData)
      output == IF secret = Absent THEN <<>> ELSE <<<<SV("browserBoundSignature"), AuthnFields(<<<<SV("signature"), AuthnBytes(signed.v)>>>>)>>>>
  IN IF got.e # "" \/ plan.payment = Absent THEN got
     ELSE [got EXCEPT !.s = IF secret = Absent THEN @ ELSE SpcBind(signed.s, got.id, secret), !.results = AuthnFields(Append(@.list, <<SV("payment"), AuthnFields(output)>>))]
\* Responds to a request that the user accepts, with one of the credentials.
SpcAccept(s, this, ids) ==
  LET slots == O(s, this).slots
      plan == slots.confirm
      id == StreamBufferOf(s, ids[1])
      bound == SpcBound(id.s, ids[1], plan.keys)
      pk == [allowCredentials |-> <<[type |-> SV("public-key"), id |-> id.v]>>, userVerification |-> SV("required"), extensions |-> plan.extensions]
      clientData == AuthnClientData(s, N("payment.get"), WebSourceBytes(s, plan.challenge), SpcTold(s, plan, slots.total, bound.v))
      asked == [AuthnPlanToGet(bound.s, pk, plan.party, clientData) EXCEPT !.payment = [secret |-> bound.v]]
      got == SpcSigned(AuthnTry(bound.s, asked, 1), asked)
      made == AuthnObject(got.s, got, "AuthenticatorAssertionResponse", AuthnUsed)
  IN IF ids = <<>> THEN PayRefused(s, this, "NotAllowedError") ELSE IF got.e # "" THEN PayRefused(got.s, this, got.e) ELSE PayAccepted(made.s, this, SpcMethod, made.v)

PaymentRequest_securePaymentConfirmationAvailability(s, this, a) ==
  WebResolved(s, IF ~PolicyAllows(s, s.realmId, N("payment")) THEN SV("unavailable-no-permission-policy") ELSE IF AuthnIsBuiltIn(s) THEN SV("available") ELSE SV("unavailable-no-user-verifying-platform-authenticator"))
PaymentRequest_getSecurePaymentConfirmationCapabilities(s, this, a) == LET made == WebRecord(s, <<<<SV("browserBoundKeyHardware"), False>>>>) IN WebResolved(made.s, made.v)
