\* Digital Credentials. The host has no wallet, so its user closes the chooser after a second, unless a driver says what a virtual wallet
\* does. The agent's wallets has those acts, each [act, protocol, text], in acts by page, where 0 stands for every page, and in active the
\* requests that run, each [top, page, promise]. A tab has one of them at most.
WalletShown == {N("openid4vp-v1-unsigned"), N("openid4vp-v1-signed"), N("openid4vp-v1-multisigned"), N("org-iso-mdoc")}
WalletIssued == {N("openid4vci-v1")}
DigitalCredential_userAgentAllowsProtocol(s, this, a) == Ok(s, Bool(a[1].value \in WalletShown \cup WalletIssued))
WebSlots_DigitalCredential == {"protocol", "data"}

WalletIsActive(s, promise) == \E i \in DOMAIN WebState(s).wallets.active : WebState(s).wallets.active[i].promise = promise
WalletIdle(s, promise) == SetWebState(s, [wallets |-> [WebState(s).wallets EXCEPT !.active = SelectSeq(@, LAMBDA one : one.promise # promise)]])
WalletTask(s, delay, promise, step, more) == WebAddTimer(s, NumFromInt(delay), more @@ [kind |-> "device", step |-> step, promise |-> promise]).s
\* Rejects a request in a task (Reject the credential request).
WalletRefuse(s, promise, reason) == WalletTask(s, 0, promise, "walletRefused", [reason |-> reason])
WalletRefuseAs(s, delay, promise, name) == LET error == WebException(s, name, WebExceptionNames[name]) IN WalletTask(error.s, delay, promise, "walletRefused", [reason |-> error.v])
WalletRefused(s, task) == IF WalletIsActive(s, task.promise) THEN StreamReject(WalletIdle(s, task.promise), task.promise, task.reason) ELSE s
WalletAborted(s, promise, reason) == IF WalletIsActive(s, promise) THEN WalletRefuse(s, promise, reason) ELSE s
WalletGiven(s, task) ==
  LET made == WebAlloc(WalletIdle(s, task.promise), "DigitalCredential", [id |-> EmptyStr, type |-> SV("digital"), protocol |-> Str(task.protocol), data |-> task.data])
  IN IF WalletIsActive(s, task.promise) THEN StreamResolve(made.s, task.promise, made.v) ELSE s
\* Ends the request of a page that goes away.
WalletLeave(s, id) ==
  LET Leave(t, one) == LET error == WebException(t, "AbortError", WebExceptionNames["AbortError"]) IN [s |-> StreamReject(WalletIdle(error.s, one.promise), one.promise, error.v)]
      ours == SelectSeq(WebState(s).wallets.active, LAMBDA one : one.page = id)
  IN IF ours = <<>> THEN s ELSE WebInPage(s, id, LAMBDA t : Leave(t, ours[1])).s

\* The own property of an object that JSON gave, or Undefined.
WalletOwn(s, v, key) == LET own == Val(GetOwnProperty(s, v, key)) IN IF own = Absent THEN Undefined ELSE own.value
\* Whether the payload of a signature in base64url asks for an encrypted answer (Validate request data).
WalletIsSealed(s, v) == WalletOwn(s, v, SV("response_mode")) = SV("dc_api.jwt")
WalletIsPayloadSealed(s, units) ==
  LET bytes == AuthnDecoded(units)
      read == JSONParse(s, Str(WebUtf8Decode(bytes)), Undefined)
  IN IF bytes = Absent \/ units = <<>> THEN FALSE ELSE IF IsAbrupt(read) THEN FALSE ELSE IF ~IsObject(Val(read)) THEN FALSE ELSE WalletIsSealed(read.s, Val(read))
WalletIsFit(s, protocol, data) ==
  LET request == WalletOwn(s, data, SV("request"))
      payload == WalletOwn(s, data, SV("payload"))
      parts == WebSplitOn(request.value, 46)
  IN CASE protocol = N("openid4vp-v1-unsigned") -> WalletIsSealed(s, data)
       [] protocol = N("openid4vp-v1-signed") -> IF ~IsString(request) THEN FALSE ELSE IF Len(parts) # 3 THEN FALSE ELSE WalletIsPayloadSealed(s, parts[2])
       [] protocol = N("openid4vp-v1-multisigned") -> IF IsString(payload) THEN WalletIsPayloadSealed(s, payload.value) ELSE FALSE
       [] OTHER -> TRUE
\* Reads the data of requests (Validate credential requests), which can run a page's scripts.
WalletChecked(s, requests) ==
  LET text == JSONStringify(s, requests[1]["data"], Undefined, Undefined)
      read == JSONParse(text.s, Val(text), Undefined)
  IN IF requests = <<>> THEN Ok(s, Undefined) ELSE IF IsAbrupt(text) THEN text ELSE IF Val(text) = Undefined THEN ThrowTypeError(text.s) ELSE IF IsAbrupt(read) THEN read
     ELSE IF ~IsObject(Val(read)) THEN ThrowTypeError(read.s) ELSE IF ~WalletIsFit(read.s, requests[1]["protocol"].value, Val(read)) THEN ThrowTypeError(read.s) ELSE WalletChecked(read.s, Tail(requests))
WalletIsAnswer(s, protocol, data) ==
  LET HasOwn(key) == Val(GetOwnProperty(s, data, key)) # Absent
  IN CASE protocol = N("org-iso-mdoc") -> HasOwn(SV("response")) [] protocol \in WalletShown -> ~HasOwn(SV("vp_token")) /\ (HasOwn(SV("response")) \/ HasOwn(SV("error"))) [] OTHER -> TRUE
\* What becomes of a request that the user sees (Handle virtual wallet behavior).
WalletShow(s, promise) ==
  LET acts == WebState(s).wallets.acts
      own == IF s.realmId \in DOMAIN acts THEN acts[s.realmId] ELSE IF 0 \in DOMAIN acts THEN acts[0] ELSE Absent
      read == JSONParse(s, Str(own.text), Undefined)
      error == StreamTypeError(read.s)
  IN IF own = Absent THEN WalletRefuseAs(s, 1000, promise, "NotAllowedError") ELSE IF own.act = N("wait") THEN s ELSE IF own.act = N("decline") THEN WalletRefuseAs(s, 0, promise, "NotAllowedError")
     ELSE IF ~IsObject(Val(read)) THEN WalletRefuse(error.s, promise, error.v) ELSE IF ~WalletIsAnswer(read.s, own.protocol, Val(read)) THEN WalletRefuseAs(read.s, 0, promise, "SecurityError")
     ELSE WalletTask(read.s, 0, promise, "walletGiven", [protocol |-> own.protocol, data |-> Val(read)])
\* Asks for credentials in one of the protocols that are known (Prepare credential requests).
WalletAsk(s, options, known) ==
  LET requests == SelectSeq(options["digital"]["requests"], LAMBDA one : one["protocol"].value \in known)
      signal == CredSignal(options)
      top == WebTopPage(s, s.realmId)
      made == StreamNewPromise(UserConsume(s, s.realmId))
      promise == made.v
      wallets == WebState(made.s).wallets
      isBusy == \E i \in DOMAIN wallets.active : wallets.active[i].top = top
      begun == SetWebState(made.s, [wallets |-> [wallets EXCEPT !.active = Append(@, [top |-> top, page |-> s.realmId, promise |-> promise])]])
      checked == WalletChecked(begun, requests)
      tied == IF signal = Null THEN checked.s ELSE WebAddAbort(checked.s, signal, [kind |-> "wallet", promise |-> promise])
  IN CASE requests = <<>> -> ThrowTypeError(s)
       [] ~TurnHasAttention(s, s.realmId) \/ ~UserIsActive(s, s.realmId) -> WebThrow(s, "NotAllowedError")
       [] isBusy -> Ok(DeviceRefusal(made.s, promise, "NotAllowedError"), promise)
       [] IsAbrupt(checked) -> Ok(WalletRefuse(checked.s, promise, checked.c.value), promise)
       [] ~WalletIsActive(checked.s, promise) -> Ok(checked.s, promise)
       [] CredIsAborted(checked.s, options) -> Ok(WalletRefuse(checked.s, promise, O(checked.s, signal).slots.reason), promise)
       [] OTHER -> Ok(WalletShow(tied, promise), promise)

\* The driver's command. An act without a page of its own is for every page.
WalletDrive(s, id, act, state, data) ==
  LET given == HostFields(s, data, <<<<"protocol", SV("protocol")>>, <<"text", SV("text")>>>>)
      isAnswer == act = N("respond")
      isGood == IF isAnswer THEN (IF {"protocol", "text"} \subseteq DOMAIN given THEN given["protocol"].value \in WalletShown \cup WalletIssued ELSE FALSE) ELSE act \in {N("wait"), N("decline"), N("clear")} /\ DOMAIN given = {}
      wallets == WebState(s).wallets
      page == IF state = <<>> THEN 0 ELSE id
      rest == [one \in DOMAIN wallets.acts \ {page} |-> wallets.acts[one]]
      acts == IF act = N("clear") THEN rest ELSE (page :> [act |-> act, protocol |-> IF isAnswer THEN given["protocol"].value ELSE <<>>, text |-> IF isAnswer THEN given["text"].value ELSE <<>>]) @@ rest
  IN IF isGood THEN Ok(SetWebState(s, [wallets |-> [wallets EXCEPT !.acts = acts]]), Undefined) ELSE ThrowTypeError(s)
