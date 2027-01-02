\* The Cookie Store API (https://cookiestore.spec.whatwg.org). It reads the jar of 74-legacy.tla for the URL that the page was made with.
Window_get_cookieStore(s, this) == LET r == WebSame(s, this, "cookieStore", "CookieStore", [listeners |-> <<>>, handlers |-> <<>>]) IN [r EXCEPT !.s = SetWebState(r.s, [hasCookieStore |-> TRUE])]
CookieUrl(s, id) ==
  WebInPage(s, id, LAMBDA t : [s |-> t, v |-> LET made == WebPageAt(t, id).created IN IF made = Absent THEN WebOriginUrl(t) ELSE WebParseUrl(made, Empty).url]).v
CookieFind(s, url, name) ==
  LET found == WebCookiesSorted(SelectSeq(WebCookies(s, url), LAMBDA cookie : ~cookie.isHttpOnly /\ (name = Absent \/ WebUtf8Decode(cookie.name) = WebCookieTrim(name))))
  IN [i \in DOMAIN found |-> [name |-> Str(WebUtf8Decode(found[i].name)), value |-> Str(WebUtf8Decode(found[i].value))]]
\* Makes objects of a list of items, as [s, v].
CookieObjects(s, items) ==
  WebFold(LAMBDA acc, item : LET made == WebRecord(acc.s, (IF "name" \in DOMAIN item THEN <<<<SV("name"), item.name>>>> ELSE <<>>)
                                                           \o <<<<SV("value"), IF "value" \in DOMAIN item THEN item.value ELSE Undefined>>>>) IN [s |-> made.s, v |-> Append(acc.v, made.v)],
          [s |-> s, v |-> <<>>], items)
CookieLater(s, value) ==
  LET promise == StreamNewPromise(s) IN Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> value]).s, promise.v)
CookieRefuse(s, name) == LET e == WebException(s, name, N("The operation is insecure.")) IN StreamAsResult(StreamRejected(e.s, e.v))
\* Whether a page has an opaque origin, whose cookies no script reads.
CookieIsOpaque(s, this) == LET id == WebHomeOf(s, this) IN WebPageAt(s, id).isClosed \/ CookieUrl(s, id).scheme \notin {N("http"), N("https")}
CookieGet(s, this, given, isAll) ==
  LET id == WebHomeOf(s, this)
      isName == IF given = Absent THEN FALSE ELSE "type" \in DOMAIN given
      Read(key) == IF given = Absent \/ isName THEN Absent ELSE IF key \in DOMAIN given THEN given[key].value ELSE Absent
      name == IF isName THEN given.value ELSE Read("name")
      own == CookieUrl(s, id)
      parsed == WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebParseUrl(Read("url"), WebBaseUrl(t, WebPage(t).document))]).v
      isBad == IF Read("url") = Absent THEN FALSE ELSE IF ~parsed.ok THEN TRUE ELSE WebWriteUrlWithout(parsed.url) # WebWriteUrlWithout(own)
      items == IF WebInPage(s, id, LAMBDA t : [s |-> t, v |-> AccessIsShut(t)]).v THEN <<>> ELSE CookieFind(s, own, name)
      made == CookieObjects(s, IF isAll \/ Len(items) < 2 THEN items ELSE <<items[1]>>)
      array == CreateArrayFromList(made.s, made.v)
  IN CASE CookieIsOpaque(s, this) -> CookieRefuse(s, "SecurityError")
       [] isBad \/ (~isAll /\ ~isName /\ name = Absent /\ Read("url") = Absent) -> StreamAsResult(StreamRejectType(s))
       [] isAll -> CookieLater(array.s, Val(array))
       [] OTHER -> CookieLater(made.s, IF made.v = <<>> THEN Null ELSE made.v[1])
CookieStore_get(s, this, a) == CookieGet(s, this, IF a = <<>> THEN Absent ELSE a[1], FALSE)
CookieStore_getAll(s, this, a) == CookieGet(s, this, IF a = <<>> THEN Absent ELSE a[1], TRUE)

\* Sets a cookie, where given has each of a CookieInit's members or Absent.
CookiePut(s, this, given) ==
  LET url == CookieUrl(s, WebHomeOf(s, this))
      name == WebUtf8Encode(WebCookieTrim(given.name))
      value == WebUtf8Encode(WebCookieTrim(given.value))
      host == WebUrlPart(url.host)
      Bad(units) == \E i \in DOMAIN units : units[i] = 59 \/ (units[i] < 32 /\ units[i] # 9) \/ units[i] = 127
      Starts(units, prefix) == LET lower == WebLower(units) IN Len(lower) >= Len(prefix) /\ SubSeq(lower, 1, Len(prefix)) = prefix
      isBare == name = <<>> /\ (61 \in Range(value) \/ value = <<>> \/ \E prefix \in {N("__host-"), N("__http-"), N("__secure-")} : Starts(value, prefix))
      isHost == Starts(name, N("__host-"))
      domain == IF given.domain = Absent THEN <<>> ELSE WebParseHost(given.domain, FALSE)
      isBadDomain == IF given.domain = Absent THEN FALSE
                     ELSE IF given.domain = <<>> \/ isHost \/ domain = Absent THEN TRUE
                     ELSE given.domain[1] = 46 \/ ~WebHostWithin(host, domain) \/ (domain # host /\ 46 \notin Range(domain)) \/ Len(domain) > 1024
      path == IF given.path = <<>> THEN WebDefaultPath(url) ELSE given.path
      isBadPath == path[1] # 47 \/ (path # <<47>> /\ isHost) \/ Len(WebUtf8Encode(path)) > 1024
      isBad == \/ Bad(name) \/ Bad(value) \/ 61 \in Range(name) \/ isBare \/ Starts(name, N("__host-http-")) \/ Starts(name, N("__http-"))
               \/ Len(name) + Len(value) > 4096 \/ isBadDomain \/ (given.expires # Absent /\ given.maxAge # Absent) \/ isBadPath
      attributes == (IF given.domain = Absent THEN <<>> ELSE <<<<N("domain"), domain>>>>)
                    \o (IF given.expires = Absent THEN <<>> ELSE <<<<N("expires"), CookieDate(given.expires)>>>>)
                    \o (IF given.maxAge = Absent THEN <<>> ELSE <<<<N("max-age"), NumToString(given.maxAge)>>>>)
                    \o <<<<N("path"), WebUtf8Encode(path)>>, <<N("secure"), <<>>>>, <<N("samesite"), given.site>>>> \o (IF given.isPartitioned THEN <<<<N("partitioned"), <<>>>>>> ELSE <<>>)
  IN IF CookieIsOpaque(s, this) THEN CookieRefuse(s, "SecurityError")
     ELSE IF isBad THEN StreamAsResult(StreamRejectType(s))
     ELSE CookieLater(WebStoreCookie(s, url, name, value, attributes, FALSE), Undefined)
\* A time as a cookie-date, of which a year before 1601 or after 9999 is the nearest that it writes.
CookieDate(ms) ==
  LET least == StrToNum(N("-11644473600000"))
      most == StrToNum(N("253402300799999"))
      f == DateFields(IF NumLess(ms, least) THEN least ELSE IF NumLess(most, ms) THEN most ELSE MathFloor(ms))
  IN N("Thu, ") \o WebTwoDigits(f.date) \o <<32>> \o WebMonthNames[f.month + 1] \o <<32>> \o WebPadded(f.year, 4) \o <<32>> \o WebTwoDigits(f.hour) \o <<58>> \o WebTwoDigits(f.minute) \o <<58>> \o WebTwoDigits(f.second) \o N(" GMT")
CookieStart == [name |-> <<>>, value |-> <<>>, expires |-> Absent, domain |-> Absent, path |-> <<47>>, site |-> N("strict"), isPartitioned |-> FALSE, maxAge |-> Absent]
\* The members of a CookieInit or CookieStoreDeleteOptions.
CookieMembers(init) ==
  LET Read(key, missing) == IF key \in DOMAIN init THEN IF init[key] = Null THEN missing ELSE init[key].value ELSE missing
      isPartitioned == IF "partitioned" \in DOMAIN init THEN init["partitioned"] = True ELSE FALSE
  IN [name |-> Read("name", <<>>), value |-> Read("value", <<>>), expires |-> Read("expires", Absent), domain |-> Read("domain", Absent), path |-> Read("path", <<47>>),
      site |-> Read("sameSite", N("strict")), isPartitioned |-> isPartitioned, maxAge |-> Read("maxAge", Absent)]
CookieStore_set(s, this, a) ==
  CookiePut(s, this, IF "type" \in DOMAIN a[1] THEN [CookieStart EXCEPT !.name = a[1].value, !.value = a[2].value] ELSE CookieMembers(a[1]))
CookieStore_delete(s, this, a) ==
  LET given == IF "type" \in DOMAIN a[1] THEN [CookieStart EXCEPT !.name = a[1].value] ELSE CookieMembers(a[1])
  IN CookiePut(s, this, [given EXCEPT !.value = IF WebCookieTrim(given.name) = <<>> THEN N("deleted") ELSE <<>>, !.maxAge = PosZero])

\* Tells each page whose script has its CookieStore of a change to a cookie that it sees.
CookieChanged(s, cookie, isGone) ==
  LET item == IF isGone THEN [name |-> Str(WebUtf8Decode(cookie.name))] ELSE [name |-> Str(WebUtf8Decode(cookie.name)), value |-> Str(WebUtf8Decode(cookie.value))]
      Tell(state, id) ==
        LET page == WebPageAt(state, id)
            store == WebSlotOr(state, WebWindowAt(state, id), "cookieStore", Null)
        IN IF page.isClosed \/ page.worker # Absent \/ store = Null THEN state
           ELSE IF page.nonce # cookie.nonce \/ ~WebCookieFits(cookie, CookieUrl(state, id)) THEN state
           ELSE WebInPage(state, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "event", target |-> store, iface |-> "CookieChangeEvent", type |-> N("change"),
                                                                               init |-> [changed |-> IF isGone THEN <<>> ELSE <<item>>, deleted |-> IF isGone THEN <<item>> ELSE <<>>]])).s
      serving == WebState(s).serving
      Sees(units) == WebCookieFits(cookie, WebParseUrl(units, Empty).url)
      Serve(state, at) ==
        LET reg == serving.regs[at]
            isWanted == Sees(reg.scope) /\ \E i \in DOMAIN reg.cookies : (reg.cookies[i].name = Absent \/ reg.cookies[i].name = item.name) /\ Sees(reg.cookies[i].url)
            task == [kind |-> "serve", step |-> "cookies", reg |-> at,
                     fields |-> [changed |-> IF isGone THEN <<>> ELSE <<item>>, deleted |-> IF isGone THEN <<item>> ELSE <<>>]]
        IN IF ~reg.isIn \/ reg.active = 0 \/ ~isWanted THEN state ELSE IF SealNonce(EnterRealm(state, serving.workers[reg.active].page)) # cookie.nonce THEN state ELSE EnterRealm(WebAddTimer(EnterRealm(state, serving.workers[reg.active].page), NumFromInt(0), task).s, state.realmId)
      told == WebFold(Tell, s, [id \in 1..Len(s.realms) |-> id])
  IN IF cookie.isHttpOnly \/ ~WebState(s).hasCookieStore THEN s ELSE IF serving = Absent THEN told ELSE WebFold(Serve, told, [at \in DOMAIN serving.regs |-> at] \o <<>>)
CookieEventList(s, this, name, key) ==
  LET init == Slots(s, this).init
      made == CookieObjects(s, IF name \in DOMAIN init THEN init[name] ELSE <<>>)
  IN IF key \in DOMAIN Slots(s, this) THEN Ok(s, Slots(s, this)[key]) ELSE WebKeptArray(made.s, this, key, made.v)
CookieChangeEvent_get_changed(s, this) == CookieEventList(s, this, "changed", "changedCookies")
CookieChangeEvent_get_deleted(s, this) == CookieEventList(s, this, "deleted", "deletedCookies")
