\* Federated Credential Management and Login Status. The agent's brokers has in linked the accounts that a user signed in with, each
\* <<embedder, party, provider, account>>, in known whether the user is logged in at an origin, and in jobs the requests that run, by number.
\* A job's providers each have the options given, their origin and url, a state "busy", "skipped", "out", "mismatch" or "open", and then
\* their config and accounts. Its dialog is Absent or [type, accounts], where an account is <<provider, account>>, and its popup is the
\* window of a dialog of the provider's. A user without a driver takes the first account after a second, and dismisses other dialogs.
IdpStart == [linked |-> <<>>, known |-> <<>>, jobs |-> <<>>, next |-> 1, isHasty |-> FALSE]
IdpOf(s) == WebState(s).brokers
IdpSet(s, fields) == SetWebState(s, [brokers |-> fields @@ IdpOf(s)])
IdpJob(s, n) == LET jobs == IdpOf(s).jobs IN IF n \in DOMAIN jobs THEN IF StreamIsPending(s, jobs[n].promise) THEN jobs[n] ELSE Absent ELSE Absent
IdpPut(s, n, fields) == IdpSet(s, [jobs |-> (n :> (fields @@ IdpOf(s).jobs[n])) @@ IdpOf(s).jobs])
IdpDrop(s, n) == IdpSet(s, [jobs |-> [other \in DOMAIN IdpOf(s).jobs \ {n} |-> IdpOf(s).jobs[other]]])
IdpProvider(s, n, i, fields) == IdpPut(s, n, [providers |-> [IdpOf(s).jobs[n].providers EXCEPT ![i] = fields @@ @]])
IdpTask(s, delay, step, fields) == WebAddTimer(s, NumFromInt(delay), [kind |-> "device", step |-> step] @@ fields).s

\* Login status (§2 to §4).
IdpIsNear(s) == LET pages == UserPagesAbove(s, s.realmId) IN \A i \in DOMAIN pages : WebSameSite(NavOriginAt(s, pages[i]), WebOriginUrl(s))
IdpMark(s, origin, isIn) == IdpSet(s, [known |-> (origin :> isIn) @@ IdpOf(s).known])
IdpNoted(s, q, url, list) ==
  LET value == FetchGet(list, N("set-login"))
      token == MimeTrim(WebSplitOn(value, 59)[1])
      isTold == q.destination = N("document") \/ (~WebFieldOr(q, "isAgents", FALSE) /\ WebSameSite(q.origin, url) /\ IdpIsNear(s))
  IN IF value = Absent THEN s ELSE IF token \in {N("logged-in"), N("logged-out")} /\ isTold THEN IdpMark(s, WebWriteOrigin(url), token = N("logged-in")) ELSE s
Navigator_get_login(s, this) == WebSame(s, this, "login", "NavigatorLogin", <<>>)
NavigatorLogin_setStatus(s, this, a) == IF ~IdpIsNear(s) THEN WebThrow(s, "SecurityError") ELSE WebResolved(IdpMark(s, CredHere(s), a[1] = SV("logged-in")), Undefined)

WebSlots_IdentityCredential == {"token", "isAutoSelected", "configURL"}
WebSlots_IdentityCredentialError == {"error", "url"}
IdpErrorSlots(init) == [error |-> WebFieldOr(init, "error", EmptyStr), url |-> WebFieldOr(init, "url", EmptyStr)]
IdentityCredentialError_new(s, this, a) == Ok(SetSlots(s, this, [message |-> a[1].value, name |-> N("IdentityCredentialError")] @@ IdpErrorSlots(a[2])), this)

\* The accounts that the user signed in with (§2.1).
IdpKey(s, origin, account) == <<WebWriteOrigin(NavOriginAt(s, WebTopPage(s, s.realmId))), CredHere(s), origin, account>>
IdpIsLinked(s, origin, account) == IdpKey(s, origin, account) \in Range(IdpOf(s).linked)
IdpLinks(s, origin) == LET key == IdpKey(s, origin, <<>>) IN SelectSeq(IdpOf(s).linked, LAMBDA one : SubSeq(one, 1, 3) = SubSeq(key, 1, 3))
IdpLink(s, origin, account) == IdpSet(s, [linked |-> WebUnique(Append(IdpOf(s).linked, IdpKey(s, origin, account)), 1, <<>>)])
IdpUnlink(s, gone) == IdpSet(s, [linked |-> SelectSeq(IdpOf(s).linked, LAMBDA one : one \notin Range(gone))])
IdpKnows(given, account) == IF "approved_clients" \in DOMAIN account THEN given["clientId"] \in Range(account["approved_clients"]) ELSE FALSE
\* Whether an account knows the page, which then can sign in on its own, since the host keeps the cookies of third parties.
IdpIsConnected(s, origin, given, account) == IF "approved_clients" \in DOMAIN account /\ (~IdpKnows(given, account) \/ ~WebState(s).isGuarded) THEN IdpKnows(given, account) ELSE IdpIsLinked(s, origin, account["id"].value)

\* The browser's own requests, which have no client and only cookies that every site gets.
IdpUrl(units) == LET parsed == WebParseUrl(units, Empty) IN IF parsed.ok THEN parsed.url ELSE Absent
IdpManifest(base, units) == LET parsed == WebParseUrl(units, base) IN IF ~parsed.ok THEN Absent ELSE IF NetIsSame(base, parsed.url) /\ NetIsSafeOrigin(parsed.url) THEN parsed.url ELSE Absent
IdpQuery(s, url, more) ==
  LET options == [mode |-> N("no-cors"), credentials |-> N("omit"), redirect |-> N("error"), referrer |-> <<>>, policy |-> N("no-referrer"), destination |-> N("webidentity"), integrity |-> <<>>, origin |-> NavOpaque(0),
                  list |-> <<<<N("Accept"), N("application/json")>>>>, isAgents |-> TRUE, isUnserved |-> TRUE, csp |-> [WebPage(s).csp EXCEPT !.list = <<>>]]
  IN more @@ options @@ ScriptQuery(s, url, options)
IdpPost(s, url, pairs) ==
  IdpQuery(s, url, [method |-> N("POST"), body |-> WebUtf8Encode(WebWriteForm(pairs)), credentials |-> N("include"), mode |-> N("cors"), origin |-> WebOriginUrl(s),
                    list |-> <<<<N("Accept"), N("application/json")>>, <<N("Content-Type"), N("application/x-www-form-urlencoded")>>>>])
\* Asks for a file of JSON at a time, as [s, v, ready], with v a dictionary or Absent (Extract the JSON fetch response).
IdpRead(s, q, name, isLenient, start) ==
  LET got == ScriptSend(s, q, start)
      mime == FetchMime(got.r.list)
      isJson == IF mime = Absent THEN FALSE ELSE ScriptIsJson(MimeEssence(mime))
      read == JSONParse(got.s, Str(WebUtf8Decode(got.r.bytes)), Undefined)
      made == WebConvert(read.s, Val(read), [k |-> "dictionary", name |-> name])
      isBad == IF got.r = Absent THEN TRUE ELSE ~isJson \/ (~isLenient /\ got.r.status \notin 200..299)
  IN CASE isBad -> [s |-> got.s, v |-> Absent, ready |-> got.ready, r |-> got.r]
       [] IsAbrupt(read) -> [s |-> read.s, v |-> Absent, ready |-> got.ready, r |-> got.r]
       [] OTHER -> [s |-> made.s, v |-> IF IsAbrupt(made) THEN Absent ELSE Val(made), ready |-> got.ready, r |-> got.r]
\* Gets a provider's config file and checks that its site knows it (§2.5.3), as [s, v, ready]. The site's own file is at the provider's port.
IdpConfig(s, given, start) ==
  LET url == IdpUrl(given["configURL"].value)
      allowed == CspRequest(s, ScriptQuery(s, url, [mode |-> N("no-cors"), credentials |-> N("omit"), referrer |-> <<>>, policy |-> <<>>, destination |-> <<>>, integrity |-> <<>>]))
      labels == WebSplitOn(url.host, 46)
      isAddress == url.host[1] = 91 \/ WebDigitsOf(<<url.host[Len(url.host)]>>) >= 0
      host == IF isAddress \/ Len(labels) < 2 THEN url.host ELSE labels[Len(labels) - 1] \o <<46>> \o labels[Len(labels)]
      root == [url EXCEPT !.host = host, !.path = <<N(".well-known"), N("web-identity")>>, !.query = Empty, !.fragment = Empty]
      isOwn == WebUrlOrigin(WebOriginUrl(s)) # <<>> /\ WebSameSite(WebOriginUrl(s), url)
      got == IdpRead(allowed.s, IdpQuery(s, url, [credentials |-> N("omit")]), "IdentityProviderAPIConfig", FALSE, start)
      login == IdpManifest(url, got.v["login_url"].value)
      accounts == IdpManifest(url, got.v["accounts_endpoint"].value)
      known == IdpRead(got.s, IdpQuery(s, root, [credentials |-> N("omit")]), "IdentityProviderWellKnown", FALSE, start)
      urls == WebFieldOr(known.v, "provider_urls", <<>>)
      hasBoth == {"accounts_endpoint", "login_url"} \subseteq DOMAIN known.v
      isListed == IF hasBoth THEN IdpManifest(url, known.v["accounts_endpoint"].value) = accounts /\ IdpManifest(url, known.v["login_url"].value) = login
                  ELSE urls # <<>> /\ (IF urls = <<>> THEN FALSE ELSE IdpManifest(url, urls[1].value) = url)
      config == [url |-> url, login |-> login, accounts |-> accounts, data |-> got.v]
      ready == IF known.ready > got.ready THEN known.ready ELSE got.ready
  IN CASE url = Absent -> [s |-> s, v |-> Absent, ready |-> start]
       [] allowed.isBlocked \/ ~NetIsSafeOrigin(url) -> [s |-> allowed.s, v |-> Absent, ready |-> start]
       [] got.v = Absent -> [s |-> got.s, v |-> Absent, ready |-> got.ready]
       [] login = Absent \/ accounts = Absent -> [s |-> got.s, v |-> Absent, ready |-> got.ready]
       [] isOwn -> [s |-> got.s, v |-> config, ready |-> got.ready]
       [] known.v = Absent -> [s |-> known.s, v |-> Absent, ready |-> ready]
       [] OTHER -> [s |-> known.s, v |-> IF Len(urls) < 2 /\ isListed THEN config ELSE Absent, ready |-> ready]
IdpAccounts(s, config, start) ==
  LET got == IdpRead(s, IdpQuery(s, config.accounts, [credentials |-> N("include")]), "IdentityProviderAccountList", FALSE, start)
      list == WebFieldOr(got.v, "accounts", <<>>)
      isShown == \A i \in DOMAIN list : DOMAIN list[i] \cap {"email", "name", "tel", "username"} # {}
  IN IF got.v = Absent THEN got ELSE [got EXCEPT !.v = IF isShown THEN list ELSE Absent]

\* A page's request for a token (§2.4). The user can't tell who asks when the page's origin is opaque, so such a request fails.
IdpAsk(s, options, promise) ==
  LET asked == options["identity"]
      n == IdpOf(s).next
      isActive == asked["mode"] = SV("active")
      Entry(given) == LET url == IdpUrl(given["configURL"].value) IN [given |-> given, url |-> url, origin |-> IF url = Absent THEN <<>> ELSE WebWriteOrigin(url), state |-> "busy", config |-> Absent, accounts |-> <<>>, isIn |-> FALSE, needs |-> FALSE]
      job == [page |-> s.realmId, promise |-> promise, isActive |-> isActive, mediation |-> options["mediation"].value, context |-> asked["context"].value, providers |-> [i \in DOMAIN asked["providers"] |-> Entry(asked["providers"][i])] \o <<>>,
              dialog |-> Absent, turn |-> 0, popup |-> Null, use |-> "", chosen |-> Absent, error |-> Null]
      put == IdpSet(s, [next |-> n + 1, jobs |-> (n :> job) @@ IdpOf(s).jobs])
      Rival(t, other) ==
        LET one == IdpJob(t, other) IN
        IF one = Absent \/ other = n THEN t ELSE IF one.isActive \/ WebTopPage(t, one.page) # WebTopPage(t, s.realmId) THEN t ELSE WebInPage(t, one.page, LAMBDA u : [s |-> IdpFailed(u, other)]).s
      cleared == IF isActive THEN WebFold(Rival, put, SetToSeqFrom(DOMAIN IdpOf(s).jobs, <<>>)) ELSE put
  IN IF asked["providers"] = <<>> \/ (isActive /\ (Len(asked["providers"]) # 1 \/ ~UserIsActive(s, s.realmId))) THEN IdpFail(put, n, TRUE)
     ELSE IF CredIsOpaque(s) THEN IdpFail(put, n, FALSE) ELSE IdpSettled(WebFold(LAMBDA t, i : IdpBegin(t, n, i), cleared, [i \in DOMAIN job.providers |-> i]), n)
IdpFail(s, n, isNow) == LET random == WebRandom(s) IN IF isNow \/ IdpOf(s).isHasty THEN IdpFailed(s, n) ELSE IdpTask(random.s, NumToInt(MathFloor(NumMul(Val(random).value, NumFromInt(10000)))), "idpFail", [job |-> n])
IdpFailed(s, n) ==
  LET job == IdpJob(s, n)
      error == WebException(s, "NetworkError", WebExceptionNames["NetworkError"])
  IN IF job = Absent THEN s ELSE IdpDrop(StreamReject(error.s, job.promise, error.v), n)
IdpBegin(s, n, i) ==
  LET job == IdpJob(s, n)
      one == job.providers[i]
      isSilent == job.mediation = N("silent")
      status == IF one.origin \in DOMAIN IdpOf(s).known THEN IdpOf(s).known[one.origin] ELSE Absent
      needs == one.origin \in Range(WebState(s).vault.silenced)
      begun == IdpProvider(s, n, i, [isIn |-> status = TRUE, needs |-> needs])
  IN CASE one.url = Absent \/ (isSilent /\ (needs \/ IdpLinks(s, one.origin) = <<>>)) -> IdpProvider(s, n, i, [state |-> "skipped"])
       [] status = FALSE /\ (~job.isActive \/ isSilent) -> IdpProvider(s, n, i, [state |-> "out"])
       [] OTHER -> IdpConfigure(begun, n, i, status = FALSE)
IdpConfigure(s, n, i, isLogin) ==
  LET now == WebState(s).time
      got == IdpConfig(s, IdpJob(s, n).providers[i].given, now)
  IN IdpTask(got.s, got.ready - now, "idpConfig", [job |-> n, at |-> i, config |-> got.v, isLogin |-> isLogin])
IdpConfigured(s, task) ==
  LET n == task.job IN
  IF IdpJob(s, n) = Absent THEN s
  ELSE IF task.config = Absent THEN IF task.isLogin THEN IdpFail(s, n, TRUE) ELSE IdpSettled(IdpProvider(s, n, task.at, [state |-> "skipped"]), n)
  ELSE LET put == IdpProvider(s, n, task.at, [config |-> task.config]) IN IF task.isLogin THEN IdpSignIn(put, n, task.at) ELSE IdpList(put, n, task.at)
IdpList(s, n, i) ==
  LET now == WebState(s).time
      got == IdpAccounts(s, IdpJob(s, n).providers[i].config, now)
  IN IdpTask(got.s, got.ready - now, "idpAccounts", [job |-> n, at |-> i, accounts |-> got.v])
\* Asks for an account's picture, which the browser would show.
IdpPicture(s, account) ==
  LET url == IF "picture" \in DOMAIN account THEN IdpUrl(account["picture"].value) ELSE Absent
  IN IF url = Absent THEN s ELSE ScriptSend(s, IdpQuery(s, url, [destination |-> N("image"), redirect |-> N("follow"), list |-> <<>>]), WebState(s).time).s
IdpIsWanted(given, config, account) ==
  LET Hints(name) == Range(WebFieldOr(account, name, <<>>))
      login == WebFieldOr(given, "loginHint", EmptyStr)
      domain == WebFieldOr(given, "domainHint", EmptyStr)
  IN /\ (login # EmptyStr => login \in Hints("login_hints"))
     /\ (domain # EmptyStr => IF domain = SV("any") THEN Hints("domain_hints") # {} ELSE domain \in Hints("domain_hints"))
     /\ ("account_label" \in DOMAIN config.data => WebFieldOr(config.data, "account_label", Null) \in Hints("label_hints"))
IdpListed(s, task) ==
  LET n == task.job
      job == IdpJob(s, n)
      one == job.providers[task.at]
      isNone == IF task.accounts = Absent THEN TRUE ELSE task.accounts = <<>>
      marked == IdpMark(s, one.origin, ~isNone)
      shown == IF isNone THEN marked ELSE WebFold(IdpPicture, marked, task.accounts)
      list == IF isNone THEN <<>> ELSE SelectSeq(task.accounts, LAMBDA account : IdpIsWanted(one.given, one.config, account))
      state == IF list # <<>> THEN "open" ELSE IF one.isIn /\ job.mediation # N("silent") THEN "mismatch" ELSE "out"
  IN IF job = Absent THEN s ELSE IdpSettled(IdpProvider(shown, n, task.at, [state |-> state, accounts |-> list]), n)
\* Goes on once every provider answered.
IdpSettled(s, n) ==
  LET job == IdpJob(s, n)
      all == job.providers
      In(state) == {i \in DOMAIN all : all[i].state = state}
      isTwice == \E i, j \in DOMAIN all : i < j /\ all[i].origin = all[j].origin /\ all[i].state # "skipped" /\ all[j].state # "skipped"
      accounts == ConcatMap([i \in DOMAIN all |-> i], LAMBDA i : [k \in DOMAIN all[i].accounts |-> <<i, all[i].accounts[k]>>])
      free == SelectSeq(accounts, LAMBDA one : IdpIsConnected(s, all[one[1]].origin, all[one[1]].given, one[2]))
      isAuto == IF Len(free) = 1 THEN job.mediation # N("required") /\ ~all[free[1][1]].needs /\ In("mismatch") = {} ELSE FALSE
  IN CASE job = Absent -> s
       [] In("busy") # {} \/ job.dialog # Absent -> s
       [] isTwice -> IdpFail(s, n, TRUE)
       [] In("out") \cup In("mismatch") \cup In("open") = {} -> IdpFail(s, n, FALSE)
       [] isAuto -> IdpToken(IdpPut(s, n, [dialog |-> [type |-> "AutoReauthn", accounts |-> free]]), n, free[1], TRUE, FALSE)
       [] job.mediation = N("silent") \/ (accounts = <<>> /\ In("mismatch") = {}) -> IdpFail(s, n, FALSE)
       [] OTHER -> IdpShow(s, n, IF accounts = <<>> THEN "ConfirmIdpLogin" ELSE "AccountChooser", accounts)
IdpShow(s, n, type, accounts) ==
  LET turn == IdpJob(s, n).turn + 1 IN IdpTask(IdpPut(s, n, [dialog |-> [type |-> type, accounts |-> accounts], turn |-> turn]), 1000, "idpUser", [job |-> n, turn |-> turn])
IdpUser(s, task) ==
  LET job == IdpJob(s, task.job) IN
  IF job = Absent THEN s ELSE IF job.turn # task.turn \/ job.dialog = Absent THEN s ELSE IF job.dialog.type = "AccountChooser" THEN IdpPick(s, task.job, job.dialog.accounts[1]) ELSE IdpDismiss(s, task.job)
IdpDismiss(s, n) == LET job == IdpJob(s, n) IN IF job.dialog.type = "Error" THEN IdpDrop(StreamReject(s, job.promise, job.error), n) ELSE IdpFail(s, n, TRUE)
IdpFields(given) == WebFieldOr(given, "fields", <<SV("name"), SV("email"), SV("picture")>>)
IdpPick(s, n, one) ==
  LET provider == IdpJob(s, n).providers[one[1]] IN IdpToken(IdpPut(s, n, [dialog |-> Absent]), n, one, FALSE, ~IdpIsConnected(s, provider.origin, provider.given, one[2]))

\* Asks for the token (§2.5.5), and says which of the user's details the dialog named.
IdpToken(s, n, one, isAuto, isAsked) ==
  LET provider == IdpJob(s, n).providers[one[1]]
      url == IdpManifest(provider.config.url, provider.config.data["id_assertion_endpoint"].value)
      params == WebFieldOr(provider.given, "params", Undefined)
      text == IF params = Undefined THEN Ok(s, Undefined) ELSE JSONStringify(s, params, Undefined, Undefined)
      fields == IF isAsked THEN IdpFields(provider.given) ELSE <<>>
      told == SelectSeq(fields, LAMBDA field : field \in {SV("name"), SV("email"), SV("tel"), SV("username"), SV("picture")})
      Joined(list) == JoinUnits([i \in DOMAIN list |-> list[i].value], <<44>>)
      One(isGiven, name, value) == IF isGiven THEN <<<<name, value>>>> ELSE <<>>
      pairs == <<<<N("client_id"), provider.given["clientId"].value>>, <<N("account_id"), one[2]["id"].value>>, <<N("is_auto_selected"), IF isAuto THEN N("true") ELSE N("false")>>>>
               \o One(Val(text) # Undefined, N("params"), Val(text).value) \o One(fields # <<>>, N("fields"), Joined(fields))
               \o <<<<N("disclosure_text_shown"), IF {SV("name"), SV("email"), SV("picture")} \subseteq Range(told) THEN N("true") ELSE N("false")>>>> \o One(told # <<>>, N("disclosure_shown_for"), Joined(told))
      now == WebState(s).time
      got == IdpRead(text.s, IdpPost(text.s, url, pairs), "IdentityAssertionResponse", TRUE, now)
  IN IF IsAbrupt(text) THEN IdpFail(text.s, n, TRUE) ELSE IF url = Absent THEN IdpRefuse(s, n, [error |-> EmptyStr])
     ELSE IdpTask(got.s, got.ready - now, "idpToken", [job |-> n, at |-> one[1], account |-> one[2]["id"].value, isAuto |-> isAuto, url |-> url, answer |-> got.v, isGood |-> IF got.r = Absent THEN FALSE ELSE got.r.status \in 200..299])
IdpAnswered(s, task) ==
  LET answer == task.answer
      parsed == WebParseUrl(answer["error"]["url"].value, task.url)
      isShown == IF "url" \notin DOMAIN answer["error"] THEN FALSE ELSE IF ~parsed.ok THEN FALSE ELSE WebSameSite(parsed.url, task.url) /\ NetIsSafeOrigin(parsed.url)
      next == IdpUrl(answer["continue_on"].value)
      isNext == IF next = Absent THEN FALSE ELSE NetIsSame(next, task.url)
      put == IdpPut(s, task.job, [dialog |-> Absent, chosen |-> [at |-> task.at, account |-> task.account, isAuto |-> task.isAuto]])
  IN CASE IdpJob(s, task.job) = Absent -> s
       [] answer = Absent -> IdpRefuse(s, task.job, [error |-> EmptyStr])
       [] "error" \in DOMAIN answer -> IdpRefuse(s, task.job, [url |-> IF isShown THEN Str(WebWriteUrl(parsed.url)) ELSE EmptyStr] @@ answer["error"])
       [] ~task.isGood -> IdpRefuse(s, task.job, [error |-> EmptyStr])
       [] "token" \in DOMAIN answer -> IdpGrant(put, task.job, answer["token"], task.account)
       [] "continue_on" \in DOMAIN answer -> IF isNext THEN IdpOpen(put, task.job, next, "continue") ELSE IdpFail(put, task.job, TRUE)
       [] OTHER -> IdpRefuse(s, task.job, [error |-> EmptyStr])
IdpGrant(s, n, token, account) ==
  LET job == IdpJob(s, n)
      provider == job.providers[job.chosen.at]
      linked == IF job.chosen.isAuto THEN s ELSE IdpLink(s, provider.origin, account)
      made == WebAlloc(linked, "IdentityCredential", [id |-> EmptyStr, type |-> SV("identity"), token |-> token, isAutoSelected |-> Bool(job.chosen.isAuto), configURL |-> provider.given["configURL"]])
  IN IdpDrop(StreamResolve(made.s, job.promise, made.v), n)
\* Shows that a provider refused, and tells the page once the user saw it.
IdpRefuse(s, n, init) ==
  LET made == WebAlloc(s, "IdentityCredentialError", [message |-> N("IdentityCredentialError"), name |-> N("IdentityCredentialError")] @@ IdpErrorSlots(init))
  IN IdpShow(IdpPut(made.s, n, [error |-> made.v]), n, "Error", <<>>)

\* Opens a window of a provider's (§2.5.7).
IdpOpen(s, n, url, use) ==
  LET opened == WebOpenPage(s, Null, Null, EmptyStr)
      gone == WebInPage(opened.s, opened.v, LAMBDA t : [s |-> NavGo(t, opened.v, url, [NavPlain EXCEPT !.isReplacing = TRUE])]).s
  IN IdpPut(gone, n, [popup |-> WebProxy(opened.s, opened.v), use |-> use, dialog |-> Absent])
IdpSignIn(s, n, i) ==
  LET one == IdpJob(s, n).providers[i]
      hints == SelectSeq(<<<<N("login_hint"), WebFieldOr(one.given, "loginHint", EmptyStr).value>>, <<N("domain_hint"), WebFieldOr(one.given, "domainHint", EmptyStr).value>>>>, LAMBDA pair : pair[2] # <<>>)
      url == one.config.login
      query == (IF url.query \in {Empty, <<>>} THEN <<>> ELSE url.query \o <<38>>) \o WebWriteForm(hints)
  IN IdpOpen(IdpPut(s, n, [chosen |-> [at |-> i]]), n, IF hints = <<>> THEN url ELSE [url EXCEPT !.query = query], "login")
IdpPopupOf(s, window) == {n \in DOMAIN IdpOf(s).jobs : IdpOf(s).jobs[n].popup = window}
\* Goes on when a provider's window closes: isDone tells whether the provider closed it.
IdpClosed(s, window, isDone) ==
  LET n == CHOOSE one \in IdpPopupOf(s, window) : TRUE
      job == IdpOf(s).jobs[n]
      at == job.chosen.at
      put == IdpPut(s, n, [popup |-> Null])
      origin == job.providers[at].origin
      isIn == IF origin \in DOMAIN IdpOf(s).known THEN IdpOf(s).known[origin] ELSE FALSE
  IN IF IdpPopupOf(s, window) = {} THEN s ELSE IF IdpJob(s, n) = Absent THEN put
     ELSE WebInPage(put, job.page, LAMBDA t : [s |-> IF job.use = "login" /\ isDone /\ isIn THEN IdpConfigure(IdpProvider(t, n, at, [state |-> "busy", isIn |-> TRUE]), n, at, FALSE) ELSE IdpFail(t, n, TRUE)]).s
IdpShut(s, id) == WebInPage(SetWebPageAt(s, id, [isClosing |-> TRUE]), id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "close"])).s
IdentityProvider_close(s, this, a) ==
  LET top == WebTopPage(s, s.realmId)
      window == WebProxy(s, top)
  IN Ok(IF IdpPopupOf(s, window) = {} THEN s ELSE IdpShut(IdpClosed(s, window, TRUE), top), Undefined)
IdentityProvider_resolve(s, this, a) ==
  LET top == WebTopPage(s, s.realmId)
      window == WebProxy(s, top)
      found == {n \in IdpPopupOf(s, window) : IdpOf(s).jobs[n].use = "continue"}
      n == CHOOSE one \in found : TRUE
      job == IdpOf(s).jobs[n]
      sent == WebSerializeWith(s, a[1], <<>>)
      Give(t) == LET got == WebDeserializeWith(t, Val(sent)) IN [s |-> IdpGrant(got.s, n, Val(got).value, IF "accountId" \in DOMAIN a[2] THEN a[2]["accountId"].value ELSE job.chosen.account)]
  IN IF found = {} THEN DeviceRefused(s, "NotAllowedError") ELSE IF IsAbrupt(sent) THEN sent
     ELSE WebResolved(IdpShut(IF IdpJob(s, n) = Absent THEN IdpDrop(sent.s, n) ELSE WebInPage(sent.s, job.page, Give).s, top), Undefined)
\* Ends the requests of a page that goes away.
IdpLeave(s, id) == WebFold(IdpDrop, s, SetToSeqFrom({n \in DOMAIN IdpOf(s).jobs : IdpOf(s).jobs[n].page = id}, <<>>))

\* Gives a provider's frame what it knows of the user's accounts (§2.6).
IdentityProvider_getUserInfo(s, this, a) ==
  LET url == IdpUrl(a[1]["configURL"].value)
      promise == StreamNewPromise(s)
  IN IF ~CredIsAllowed(s, N("identity-credentials-get")) THEN DeviceRefused(s, "NotAllowedError") ELSE IF url = Absent THEN DeviceRefused(s, "InvalidStateError")
     ELSE IF ~NetIsSame(url, WebOriginUrl(s)) THEN DeviceRefused(s, "InvalidStateError") ELSE IF WebTopPage(s, s.realmId) = s.realmId THEN DeviceRefused(s, "NetworkError")
     ELSE Ok(IdpTask(promise.s, 0, "idpInfo", [promise |-> promise.v, given |-> a[1]]), promise.v)
IdpInfo(s, task) ==
  LET now == WebState(s).time
      config == IdpConfig(s, task.given, now)
      got == IdpAccounts(config.s, config.v, config.ready)
  IN IF config.v = Absent THEN IdpTask(config.s, config.ready - now, "idpInformed", [accounts |-> <<>>] @@ task) ELSE IdpTask(got.s, got.ready - now, "idpInformed", [accounts |-> IF got.v = Absent THEN <<>> ELSE got.v] @@ task)
IdpInformed(s, task) ==
  LET Give(acc, account) ==
        LET From(name, field) == IF field \in DOMAIN account THEN <<<<name, account[field]>>>> ELSE <<>>
            made == WebRecord(acc.s, From(SV("email"), "email") \o From(SV("name"), "name") \o From(SV("givenName"), "given_name") \o From(SV("picture"), "picture"))
        IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      isFree == \E i \in DOMAIN task.accounts : IdpIsConnected(s, CredHere(s), task.given, task.accounts[i])
      given == WebFold(Give, [s |-> s, list |-> <<>>], task.accounts)
      array == CreateArrayFromList(given.s, given.list)
      error == WebException(s, "NetworkError", WebExceptionNames["NetworkError"])
  IN IF isFree THEN StreamResolve(array.s, task.promise, Val(array)) ELSE StreamReject(error.s, task.promise, error.v)

\* Undoes a page's sign in (§2.2.1).
IdentityCredential_disconnect(s, this, a) ==
  IF ~CredIsAllowed(s, N("identity-credentials-get")) THEN WebThrow(s, "NotAllowedError") ELSE IF IdpUrl(a[1]["configURL"].value) = Absent THEN DeviceRefused(s, "InvalidStateError")
  ELSE IF "disconnect" \in WebPage(s).asking THEN DeviceRefused(s, "NetworkError") ELSE CredStart(s, "idpUnlink", <<"disconnect">>, a[1], Null)
IdpParting(s, task) ==
  LET given == task.options
      now == WebState(s).time
      origin == WebWriteOrigin(IdpUrl(given["configURL"].value))
      config == IdpConfig(s, given, now)
      url == IF config.v = Absent THEN Absent ELSE IF "disconnect_endpoint" \notin DOMAIN config.v.data THEN Absent ELSE IdpManifest(config.v.url, config.v.data["disconnect_endpoint"].value)
      got == IdpRead(config.s, IdpPost(s, url, <<<<N("client_id"), given["clientId"].value>>, <<N("account_hint"), given["accountHint"].value>>>>), "DisconnectedAccount", FALSE, config.ready)
  IN IF ~IdpIsLinked(s, origin, given["accountHint"].value) THEN DeviceRefusal(s, task.promise, "NetworkError")
     ELSE IF url = Absent THEN IdpTask(config.s, config.ready - now, "idpUnlinked", [promise |-> task.promise, gone |-> <<>>, isDone |-> FALSE])
     ELSE LET key == IF got.v = Absent THEN <<>> ELSE <<IdpKey(s, origin, got.v["account_id"].value)>>
          IN IdpTask(got.s, got.ready - now, "idpUnlinked", [promise |-> task.promise, gone |-> IF Range(key) \subseteq Range(IdpOf(s).linked) /\ key # <<>> THEN key ELSE IdpLinks(s, origin), isDone |-> got.v # Absent])
IdpParted(s, task) ==
  LET error == WebException(s, "NetworkError", WebExceptionNames["NetworkError"])
  IN IF task.isDone THEN StreamResolve(IdpUnlink(s, task.gone), task.promise, Undefined) ELSE StreamReject(IdpUnlink(error.s, task.gone), task.promise, error.v)
IdpRunTask(s, task) ==
  CASE task.step = "idpFail" -> IdpFailed(s, task.job) [] task.step = "idpConfig" -> IdpConfigured(s, task) [] task.step = "idpAccounts" -> IdpListed(s, task)
    [] task.step = "idpUser" -> IdpUser(s, task) [] task.step = "idpToken" -> IdpAnswered(s, task) [] task.step = "idpInfo" -> IdpInfo(s, task)
    [] task.step = "idpInformed" -> IdpInformed(s, task) [] task.step = "idpUnlink" -> IdpParting(s, task) [] task.step = "idpUnlinked" -> IdpParted(s, task)
IdpSteps == {"idpFail", "idpConfig", "idpAccounts", "idpUser", "idpToken", "idpInfo", "idpInformed", "idpUnlink", "idpUnlinked"}

\* The driver's commands on the open dialog (§5).
IdpDrive(s, name, state) ==
  LET jobs == IdpOf(s).jobs
      open == {n \in DOMAIN jobs : IF IdpJob(s, n) = Absent THEN FALSE ELSE jobs[n].dialog # Absent}
      n == CHOOSE one \in open : \A other \in open : one >= other
      job == jobs[n]
      dialog == job.dialog
      index == WebDigitsOf(state)
      none == WebException(s, "InvalidStateError", N("no such alert"))
      In(Op(_)) == Ok(WebInPage(s, job.page, LAMBDA t : [s |-> Op(t)]).s, Undefined)
      site == WebWriteHost(NavOriginAt(s, WebTopPage(s, job.page)))
      provider == WebWriteHost(job.providers[IF dialog.accounts = <<>> THEN 1 ELSE dialog.accounts[1][1]].url)
      title == CASE job.context = N("signup") -> N("Sign up to ") \o site \o N(" with ") \o provider [] job.context = N("use") -> N("Use ") \o provider \o N(" on ") \o site
                 [] job.context = N("continue") -> N("Continue to ") \o site \o N(" with ") \o provider [] OTHER -> N("Sign in to ") \o site \o N(" with ") \o provider
      Give(acc, one) ==
        LET entry == job.providers[one[1]]
            From(key, field) == IF field \in DOMAIN one[2] THEN <<<<key, one[2][field]>>>> ELSE <<>>
            isIn == IdpIsConnected(EnterRealm(acc.s, job.page), entry.origin, entry.given, one[2])
            made == WebRecord(acc.s, <<<<SV("accountId"), one[2]["id"]>>>> \o From(SV("email"), "email") \o From(SV("name"), "name") \o From(SV("givenName"), "given_name") \o From(SV("pictureUrl"), "picture")
                                     \o <<<<SV("idpConfigUrl"), entry.given["configURL"]>>, <<SV("loginState"), IF isIn THEN SV("SignIn") ELSE SV("SignUp")>>>>)
        IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      given == WebFold(Give, [s |-> s, list |-> <<>>], dialog.accounts)
      own == NavOriginAt(s, job.page)
      isFar == ~WebSameSite(own, NavOriginAt(s, WebTopPage(s, job.page)))
      shown == WebRecord(s, <<<<SV("title"), Str(title)>>>> \o (IF isFar THEN <<<<SV("subtitle"), Str(N("For ") \o WebWriteHost(own))>>>> ELSE <<>>))
  IN CASE name = N("delay") -> Ok(IdpSet(s, [isHasty |-> state = N("off")]), Undefined)
       [] open = {} -> ThrowValue(none.s, none.v)
       [] name = N("type") -> Ok(s, IF dialog.type = "AutoReauthn" THEN SV("AutoReauthn") ELSE IF dialog.type = "AccountChooser" THEN SV("AccountChooser") ELSE IF dialog.type = "Error" THEN SV("Error") ELSE SV("ConfirmIdpLogin"))
       [] name = N("title") -> Ok(shown.s, shown.v)
       [] name = N("list") -> CreateArrayFromList(given.s, given.list)
       [] name = N("cancel") -> In(LAMBDA t : IdpDismiss(t, n))
       [] name = N("pick") -> IF dialog.type # "AccountChooser" \/ index \notin 0..(Len(dialog.accounts) - 1) THEN ThrowTypeError(s) ELSE In(LAMBDA t : IdpPick(t, n, dialog.accounts[index + 1]))
       [] state = N("ConfirmIdpLoginContinue") -> IF dialog.type # "ConfirmIdpLogin" THEN ThrowValue(none.s, none.v) ELSE In(LAMBDA t : IdpSignIn(t, n, CHOOSE i \in DOMAIN job.providers : job.providers[i].state = "mismatch"))
       [] state \in {N("ErrorGotIt"), N("ErrorMoreDetails")} /\ dialog.type = "Error" -> In(LAMBDA t : IdpDismiss(t, n))
       [] OTHER -> ThrowTypeError(s)
