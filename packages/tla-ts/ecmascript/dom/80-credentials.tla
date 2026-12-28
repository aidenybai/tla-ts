\* Credential Management Level 1. The agent's vault is the credential store: held lists what is stored, each the slots of its object with
\* the site that it is for, silenced has the sites that ask for a user's mediation, and seen those where a user signed in. The
\* user grants every request to store a credential and chooses the first one that is offered. A page's asking has the types of its requests
\* that run.
CredTypes == [digital |-> SV("digital"), federated |-> SV("federated"), identity |-> SV("identity"), otp |-> SV("otp"), password |-> SV("password"), publicKey |-> SV("public-key")]
CredGetPolicy(key) ==
  CASE key = "digital" -> N("digital-credentials-get") [] key = "identity" -> N("identity-credentials-get") [] key = "otp" -> N("otp-credentials") [] key = "publicKey" -> N("publickey-credentials-get") [] OTHER -> Absent
CredCreatePolicy(key) == CASE key = "digital" -> N("digital-credentials-create") [] key = "publicKey" -> N("publickey-credentials-create") [] OTHER -> Absent
CredBound == {"digital", "federated", "password"}
\* The types of credentials that options ask for.
CredKeys(options) ==
  LET IsAsked(key) == IF key \notin DOMAIN options THEN FALSE ELSE IF key # "password" THEN TRUE ELSE options[key] # False
  IN SelectSeq(<<"digital", "federated", "identity", "otp", "password", "publicKey">>, IsAsked)
CredSite(units) == LET parsed == WebParseUrl(units, Empty) IN IF parsed.ok THEN WebWriteOrigin(parsed.url) ELSE units
CredHere(s) == WebWriteOrigin(WebOriginUrl(s))
CredSeen(s) == SetWebState(s, [vault |-> [WebState(s).vault EXCEPT !.seen = WebUnique(Append(@, CredHere(s)), 1, <<>>)]])
CredIsOpaque(s) == WebUrlOrigin(WebOriginUrl(s)) = <<>>
CredIsNear(s) == LET pages == UserPagesAbove(s, s.realmId) IN \A i \in DOMAIN pages : NavSameOrigin(NavOriginAt(s, pages[i]), WebOriginUrl(s))
CredIsAllowed(s, policy) == policy = Absent \/ (IF policy = Absent THEN TRUE ELSE PolicyAllows(s, s.realmId, policy))

\* Secure Payment Confirmation lets the payment feature stand in for the one that creates passkeys.
CredMayCreate(s, key) == CredIsAllowed(s, CredCreatePolicy(key)) \/ (key = "publicKey" /\ CredIsAllowed(s, N("payment")))

Credential_isConditionalMediationAvailable(s, this, a) == WebResolved(s, False)
WebSlots_Credential == {"id", "type"}
WebSlots_CredentialUserData == {"name", "iconURL"}
WebSlots_PasswordCredential == {"password"}
WebSlots_FederatedCredential == {"provider", "protocol"}
Navigator_get_credentials(s, this) == WebSame(s, this, "credentials", "CredentialsContainer", <<>>)

\* Makes a credential of what a page gives, whose required members mustn't be empty.
CredFill(s, this, type, data, required) ==
  IF \E name \in required : data[name].value = <<>> THEN ThrowTypeError(s)
  ELSE Ok(SetSlots(s, this, [name \in {"id", "origin"} \cup required |-> data[name]] @@ [type |-> type, name |-> WebFieldOr(data, "name", EmptyStr), iconURL |-> WebFieldOr(data, "iconURL", EmptyStr)]), this)
CredPassword(s, this, data) == CredFill(s, this, SV("password"), data, {"id", "origin", "password"})
CredFederated(s, this, data) == CredFill(SetSlots(s, this, [protocol |-> WebFieldOr(data, "protocol", Null)]), this, SV("federated"), data, {"id", "provider"})
\* Makes a credential of the fields of a form that their autofill detail tokens name.
CredForm(s, this, form) ==
  LET entries == FormEntries(s, form, Null, "UTF-8")
      fields == WebControls(s, form, {N("button"), N("input"), N("select"), N("textarea")})
      Member(token) ==
        CASE token \in {N("new-password"), N("current-password")} -> "password" [] token = N("photo") -> "iconURL" [] token \in {N("name"), N("nickname")} -> "name" [] token = N("username") -> "id" [] OTHER -> ""
      Take(acc, field) ==
        LET found == SelectSeq(entries.v, LAMBDA entry : entry.name = WebAttrOf(s, field, N("name")))
            tokens == WebSplit(WebLower(WebAttrOf(s, field, N("autocomplete"))), 1, 1, <<>>)
            Put(data, token) ==
              LET member == Member(token) IN
              IF member = "" \/ (token = N("current-password") /\ data.isNew) THEN data ELSE (member :> found[1].value) @@ [isNew |-> data.isNew \/ token = N("new-password")] @@ data
        IN IF found = <<>> THEN acc ELSE WebFold(Put, acc, tokens)
      data == WebFold(Take, [id |-> EmptyStr, password |-> EmptyStr, origin |-> Str(CredHere(s)), isNew |-> FALSE], fields)
      Text(acc, member) == LET text == ToStr(acc.s, acc.data[member]) IN [s |-> text.s, data |-> [acc.data EXCEPT ![member] = Val(text)]]
      read == WebFold(Text, [s |-> entries.s, data |-> data], SelectSeq(<<"id", "password", "name", "iconURL">>, LAMBDA member : member \in DOMAIN data))
  IN IF entries.v = Absent THEN WebThrow(entries.s, "InvalidStateError") ELSE CredPassword(read.s, this, read.data)
PasswordCredential_new(s, this, a) == IF "type" \in DOMAIN a[1] THEN CredForm(s, this, a[1]) ELSE CredPassword(s, this, a[1])
FederatedCredential_new(s, this, a) == CredFederated(s, this, a[1])

\* Starts a request of the current page for some types of credentials, which runs as a task of a step.
CredStart(s, step, keys, options, signal) ==
  LET promise == StreamNewPromise(s)
      tied == IF signal = Null THEN promise.s ELSE WebAddAbort(promise.s, signal, [kind |-> "cred", promise |-> promise.v])
      noted == NoteWebPage(tied, [asking |-> WebPage(s).asking \cup Range(keys)])
  IN Ok(WebAddTimer(StreamUpon(noted, promise.v, "credDone", "credDone", keys), NumFromInt(0), [kind |-> "device", step |-> step, keys |-> keys, options |-> options, promise |-> promise.v]).s, promise.v)
CredDone(s, keys) == NoteWebPage(s, [asking |-> WebPage(s).asking \ Range(keys)])
CredAborted(s, algorithm, reason) == StreamReject(s, algorithm.promise, reason)
CredSettle(s, promise, result) == IF IsAbrupt(result) THEN StreamReject(result.s, promise, result.c.value) ELSE StreamResolve(result.s, promise, Val(result))
CredSignal(options) == IF "signal" \in DOMAIN options THEN options["signal"] ELSE Null
CredIsAborted(s, options) == LET signal == CredSignal(options) IN IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)
CredentialsContainer_get(s, this, a) ==
  LET options == a[1]
      keys == CredKeys(options)
      isActive == IF keys = <<"identity">> THEN options["identity"]["mode"] = SV("active") ELSE FALSE
      \* A request in active mode replaces the others.
      marks == IF isActive THEN <<"active">> ELSE keys
      rivals == IF keys = <<"identity">> THEN {"active"} \cup Range(marks) ELSE Range(keys)
      Refuse(name) == WebThrow(s, name)
  IN IF ~WebIsActive(s, WebPage(s).document) THEN Refuse("InvalidStateError") ELSE IF CredIsAborted(s, options) THEN ThrowValue(s, O(s, CredSignal(options)).slots.reason)
     ELSE IF keys = <<>> \/ (Len(keys) > 1 /\ keys # <<"federated", "password">>) THEN Refuse("NotSupportedError")
     ELSE IF CredIsOpaque(s) /\ Range(keys) \cap CredBound # {} THEN Refuse("SecurityError")
     ELSE IF keys \notin {<<"digital">>, <<"publicKey">>} /\ (options["mediation"] = SV("conditional") \/ WebFieldOr(options, "uiMode", EmptyStr) = SV("immediate")) THEN ThrowTypeError(s)
     ELSE IF rivals \cap WebPage(s).asking # {} \/ (\E i \in DOMAIN keys : ~CredIsAllowed(s, CredGetPolicy(keys[i]))) THEN Refuse("NotAllowedError")
     ELSE IF keys = <<"publicKey">> THEN AuthnAskToGet(s, options) ELSE IF keys = <<"digital">> THEN WalletAsk(s, options, WalletShown) ELSE CredStart(s, "credGet", marks, options, CredSignal(options))
CredGot(s, task) ==
  LET options == task.options
      vault == WebState(s).vault
      here == CredHere(s)
      IsMeant(one) ==
        /\ one.site = here /\ (\E i \in DOMAIN task.keys : CredTypes[task.keys[i]] = one.type)
        /\ (IF one.type = SV("password") THEN TRUE
            ELSE LET wanted == options["federated"] IN
                 (IF "providers" \in DOMAIN wanted THEN one.provider \in Range(wanted["providers"]) ELSE TRUE) /\ (IF "protocols" \in DOMAIN wanted THEN one.protocol \in Range(wanted["protocols"]) ELSE TRUE))
      found == SelectSeq(vault.held, IsMeant)
      isFree == Len(found) = 1 /\ here \notin Range(vault.silenced) /\ options["mediation"] # SV("required")
      made == WebAlloc(s, IF found[1].type = SV("password") THEN "PasswordCredential" ELSE "FederatedCredential", found[1])
  IN CASE ~StreamIsPending(s, task.promise) -> s
       [] Range(task.keys) \subseteq {"federated", "password"} ->
            IF ~CredIsNear(s) THEN DeviceRefusal(s, task.promise, "NotAllowedError")
            ELSE IF found = <<>> \/ (options["mediation"] = SV("silent") /\ ~isFree) THEN StreamResolve(s, task.promise, Null) ELSE StreamResolve(CredSeen(made.s), task.promise, made.v)
       \* No message with a code ever comes.
       [] task.keys = <<"otp">> -> IF options["mediation"] = SV("silent") THEN StreamResolve(s, task.promise, Null) ELSE s
       [] OTHER -> IdpAsk(s, options, task.promise)

CredentialsContainer_create(s, this, a) ==
  LET options == a[1]
      keys == CredKeys(options)
      Refuse(name) == WebThrow(s, name)
  IN IF ~WebIsActive(s, WebPage(s).document) THEN Refuse("InvalidStateError") ELSE IF CredIsAborted(s, options) THEN ThrowValue(s, O(s, CredSignal(options)).slots.reason)
     ELSE IF Len(keys) # 1 THEN Refuse("NotSupportedError") ELSE IF ~CredMayCreate(s, keys[1]) THEN Refuse("NotAllowedError")
     ELSE IF CredIsOpaque(s) /\ keys[1] \in CredBound THEN Refuse("SecurityError") ELSE IF keys[1] \in WebPage(s).asking THEN Refuse("NotAllowedError")
     ELSE IF keys = <<"publicKey">> THEN AuthnAskToMake(s, options) ELSE IF keys = <<"digital">> THEN WalletAsk(s, options, WalletIssued) ELSE CredStart(s, "credCreate", keys, options, CredSignal(options))
CredCreated(s, task) ==
  LET key == task.keys[1]
      data == task.options[key]
      made == WebAlloc(s, IF key = "password" THEN "PasswordCredential" ELSE "FederatedCredential", <<>>)
  IN CASE ~StreamIsPending(s, task.promise) -> s
       [] key = "password" -> CredSettle(s, task.promise, PasswordCredential_new(made.s, made.v, <<data>>))
       [] key = "federated" -> CredSettle(s, task.promise, CredFederated(made.s, made.v, [origin |-> Str(CredHere(s))] @@ data))
       [] OTHER -> WebStopWhere("the creation of such a credential")

CredentialsContainer_store(s, this, a) ==
  LET type == O(s, a[1]).slots.type
      key == CHOOSE one \in DOMAIN CredTypes : CredTypes[one] = type
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError") ELSE IF CredIsOpaque(s) /\ key \in CredBound THEN WebThrow(s, "SecurityError")
     ELSE IF key \in WebPage(s).asking THEN WebThrow(s, "NotAllowedError") ELSE CredStart(s, "credStore", <<key>>, [credential |-> a[1]], Null)
CredStored(s, task) ==
  LET slots == O(s, task.options.credential).slots
      kept == [name \in DOMAIN slots \cap {"id", "type", "name", "iconURL", "origin", "password", "provider", "protocol"} |-> slots[name]] @@ [site |-> CredSite(slots.origin.value)]
      held == WebState(s).vault.held
      IsSame(one) == one.type = kept.type /\ one.id = kept.id /\ one.site = kept.site /\ WebFieldOr(one, "provider", Null) = WebFieldOr(kept, "provider", Null)
      at == {i \in DOMAIN held : IsSame(held[i])}
      list == IF at = {} THEN Append(held, kept) ELSE IF kept.type = SV("password") THEN [i \in DOMAIN held |-> IF i \in at THEN kept ELSE held[i]] \o <<>> ELSE held
  IN IF task.keys[1] \notin {"federated", "password"} THEN DeviceRefusal(s, task.promise, "NotSupportedError") ELSE IF ~CredIsNear(s) THEN DeviceRefusal(s, task.promise, "NotAllowedError")
     ELSE StreamResolve(SetWebState(s, [vault |-> [WebState(s).vault EXCEPT !.held = list]]), task.promise, Undefined)

CredentialsContainer_preventSilentAccess(s, this, a) ==
  LET vault == WebState(s).vault
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError")
     ELSE DeviceAnswer(SetWebState(s, [vault |-> [vault EXCEPT !.silenced = WebUnique(Append(@, CredHere(s)), 1, <<>>)]]), Undefined)
