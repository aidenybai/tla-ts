\* The network that a page's requests go to (Fetch §4), whose server is the page's host. A request is a record of
\* urls (its URL list), method, list (its headers), body (its octets, or Absent), hasSource (whether the body can be sent
\* again), mode, credentials, cache, redirect, referrer, policy, destination and integrity (all code units), origin (a URL),
\* taint, and count (its redirects). A response is [kind |-> "error"] or a record of kind, status, text, list, bytes and
\* urls. Each step gives [s, r].
NetFail(s) == [s |-> s, r |-> [kind |-> "error"]]
\* A response's rest is Absent, or what of its body comes after its headers: parts, each [at, bytes] with a time in
\* milliseconds; end, [at, kind] with the kind "close", "error" or "never"; and gone, what the server keeps, as a list of
\* <<token, value>>, when the page gives up.
NetGive(s, kind, status, text, list, bytes, urls) == [s |-> s, r |-> [kind |-> kind, status |-> status, text |-> text, list |-> list, bytes |-> bytes, urls |-> urls, rest |-> Absent, isUntimed |-> FALSE, isCredentialed |-> TRUE]]
NetGone(s, rest) ==
  IF rest = Absent THEN s
  ELSE LET tokens == {rest.gone[i][1] : i \in DOMAIN rest.gone} IN IF tokens = {} THEN s ELSE SetWebState(s, [hostStore |-> SelectSeq(WebState(s).hostStore, LAMBDA x : x[1] \notin tokens) \o rest.gone])
NetUrl(q) == q.urls[Len(q.urls)]
NetIsHttp(url) == url.scheme \in {N("http"), N("https")}
NetIsSame(one, other) == WebWriteOrigin(one) # N("null") /\ WebWriteOrigin(one) = WebWriteOrigin(other)
NetIsSafeOrigin(url) == url.scheme \in {N("https"), N("wss"), N("file")} \/ WebUrlPart(url.host) \in {N("localhost"), N("127.0.0.1"), N("[::1]")}
\* The names or values of a header's list (§2.2.2), Absent for none.
NetTokens(list, name) ==
  LET text == FetchGet(list, name) IN IF text = Absent THEN Absent ELSE SelectSeq(FetchSplit(text, 1, 1, <<>>), LAMBDA x : x # <<>>)
NetAreTokens(tokens) == tokens = Absent \/ \A i \in DOMAIN tokens : MimeIsToken(tokens[i])

\* Referrer Policy §8.
NetPolicies ==
  {N("no-referrer"), N("no-referrer-when-downgrade"), N("same-origin"), N("origin"), N("strict-origin"), N("origin-when-cross-origin"), N("strict-origin-when-cross-origin"), N("unsafe-url")}
NetPolicyIn(tokens, old) == LET known == SelectSeq(tokens, LAMBDA x : WebLower(x) \in NetPolicies) IN IF known = <<>> THEN old ELSE WebLower(known[Len(known)])
NetMetaPolicy(units) ==
  LET lower == WebLower(MimeTrim(units)) IN
  CASE lower \in NetPolicies -> lower
    [] lower = N("never") -> N("no-referrer") [] lower = N("default") -> N("strict-origin-when-cross-origin")
    [] lower = N("always") -> N("unsafe-url") [] lower = N("origin-when-crossorigin") -> N("origin-when-cross-origin") [] OTHER -> <<>>
\* The policy that a response's Referrer-Policy header gives (Referrer Policy §8.1).
NetListPolicy(list, policy) == LET tokens == NetTokens(list, N("referrer-policy")) IN
  IF tokens = Absent THEN policy ELSE IF \E i \in DOMAIN tokens : \E j \in DOMAIN tokens[i] : tokens[i][j] \notin {45} \cup WebAsciiAlpha THEN policy ELSE NetPolicyIn(tokens, policy)
NetPolicyStart == N("strict-origin-when-cross-origin")
\* The policy of a meta element that enters a page or changes (HTML §4.2.5.1), which stays when the element goes.
NetMetaSeen(s, element) ==
  LET policy == NetMetaPolicy(WebAttrOr(s, element, N("content"), <<>>))
      page == WebPageOfNode(s, element)
      name == WebLower(WebAttrOr(s, element, N("name"), <<>>))
  IN IF name = N("color-scheme") /\ page # 0 THEN SetWebPageAt(s, page, [schemers |-> WebPageAt(s, page).schemers \cup {element}])
     ELSE IF name # N("referrer") \/ policy = <<>> \/ page = 0 THEN s
     ELSE IF WebRoot(s, element) # WebPageAt(s, page).document THEN s ELSE SetWebPageAt(s, page, [referring |-> policy])
\* The URL that a page's requests come from (Referrer Policy §8.3), <<>> for none.
NetSource(s) ==
  LET page == WebPage(s) IN
  CASE ~NetIsHttp(WebOriginUrl(s)) -> <<>>
    [] page.worker = Absent /\ page.container # Null /\ WebPageUrl(s).scheme = N("about") /\ WebWritePath(WebPageUrl(s)) = N("srcdoc") -> NetSource(EnterRealm(s, WebPageOfNode(s, page.container)))
    [] OTHER -> LET url == WebPageUrl(s) IN IF NetIsHttp(url) THEN WebWriteUrl(url) ELSE <<>>
\* The referrer that a request sends, as code units, <<>> for none.
NetReferrer(s, q, url) ==
  LET source == IF q.referrer = N("about:client") THEN NetSource(s) ELSE q.referrer
      from == WebParseUrl(source, Empty).url
      bare == [from EXCEPT !.username = <<>>, !.password = <<>>, !.fragment = Empty]
      whole == WebWriteUrl(bare)
      origin == WebWriteOrigin(from) \o <<47>>
      full == IF Len(whole) > 4096 THEN origin ELSE whole
      isSame == NetIsSame(from, url)
      isDowngrade == NetIsSafeOrigin(from) /\ ~NetIsSafeOrigin(url)
  IN IF source = <<>> \/ q.policy = N("no-referrer") THEN <<>>
     ELSE IF ~NetIsHttp(from) THEN <<>>
     ELSE CASE q.policy = N("unsafe-url") -> full
            [] q.policy = N("origin") -> origin
            [] q.policy = N("strict-origin") -> IF isDowngrade THEN <<>> ELSE origin
            [] q.policy = N("same-origin") -> IF isSame THEN full ELSE <<>>
            [] q.policy = N("origin-when-cross-origin") -> IF isSame THEN full ELSE origin
            [] q.policy = N("no-referrer-when-downgrade") -> IF isDowngrade THEN <<>> ELSE full
            [] OTHER -> IF isSame THEN full ELSE IF isDowngrade THEN <<>> ELSE origin

\* Main fetch (§4.1), of which NetFetch is the steps for a request's first URL.
\* The response's timing is what Resource Timing shows of it.
\* Asks for a task's plan again later, where the server holds its answer back.
NetHeld(task) == [task EXCEPT !.plan = [waited |-> WebFieldOr(task.plan, "waited", 0) + 500] @@ @]
NetHold(s, after, task) == IF WebState(after).serving = Absent THEN WebAddTimer(s, NumFromInt(500), NetHeld(task)).s ELSE WebServeHold(s, after, task)
\* What a worker answers with is checked again by the response's own URL (Fetch §4.1).
NetChecked(got, q) ==
  LET isElsewhere == IF got.r.kind = "error" THEN FALSE ELSE IF ~WebFieldOr(got.r, "isServed", FALSE) \/ got.r.urls = <<>> THEN FALSE ELSE WebWriteUrl(got.r.urls[Len(got.r.urls)]) # WebWriteUrl(NetUrl(q))
      asked == [q EXCEPT !.urls = got.r.urls]
      checked == CspRequest(got.s, asked)
  IN IF ~isElsewhere THEN got ELSE IF checked.isBlocked \/ NetIsMixed(got.s, q, NetUrl(asked)) THEN NetFail(checked.s) ELSE [got EXCEPT !.s = checked.s]
\* The types that this host shows or plays (MIME Sniffing §4.6), apart from text.
NetShownTypes ==
  {N("image/png"), N("image/apng"), N("image/gif"), N("image/jpeg"), N("image/jpg"), N("image/bmp"), N("image/x-icon"), N("image/vnd.microsoft.icon"), N("audio/mpeg"), N("audio/mp4"), N("audio/aac"),
   N("audio/ogg"), N("audio/webm"), N("audio/wav"), N("audio/wave"), N("audio/x-wav"), N("audio/flac"), N("video/mp4"), N("video/ogg"), N("video/webm"), N("application/ogg"), N("application/wasm"),
   N("font/ttf"), N("font/otf"), N("font/woff"), N("font/woff2"), N("font/truetype"), N("application/font-woff")}
NetMinimal(mime) ==
  LET essence == MimeEssence(mime) IN
  CASE mime = Absent -> <<>> [] essence \in WebScriptTypes -> N("text/javascript") [] ScriptIsJson(essence) -> N("application/json") [] essence = N("image/svg+xml") -> essence
    [] MimeIsXml(mime) -> N("application/xml") [] FetchStarts(essence, N("text/")) \/ essence \in NetShownTypes -> essence [] OTHER -> <<>>
\* Whether a chain of URLs left an origin that the request isn't from, which is what a redirect-taint tells (§2.2.5).
NetIsAstray(urls, origin) == \E i \in 1..(Len(urls) - 1) : ~NavSameOrigin(urls[i], urls[i + 1]) /\ ~NavSameOrigin(urls[i], origin)
NetFetch(s, q) == LET primed == PrimeFind(s, q) IN IF primed = Absent THEN NetFetched(s, q) ELSE PrimeTake(s, primed)
\* Whether a response's type keeps it from a request's destination (Fetch §2.9, §3.6).
NetIsSpurned(destination, list) ==
  LET mime == FetchMime(list)
      essence == IF mime = Absent THEN <<>> ELSE MimeEssence(mime)
      sniffs == FetchGet(list, N("x-content-type-options"))
      isKept == IF sniffs = Absent THEN FALSE ELSE WebLower(MimeTrim(WebSplitOn(sniffs, 44)[1])) = N("nosniff")
      isCode == destination \in {N("audioworklet"), N("paintworklet"), N("script"), N("serviceworker"), N("sharedworker"), N("worker")}
      isForeign == essence = N("text/csv") \/ \E name \in {N("audio/"), N("image/"), N("video/")} : FetchStarts(essence, name)
  IN IF isCode THEN isForeign \/ (isKept /\ essence \notin WebScriptTypes) ELSE destination = N("style") /\ isKept /\ essence # N("text/css")
\* What came for a range that this request didn't ask for.
NetIsPartial(r, q) == r.kind = "opaque" /\ r.status \in {206, 416} /\ WebFieldOr(r, "isRanged", FALSE) /\ ~FetchHas(q.list, N("range"))
NetSorted(got, q) == IF got.r.kind = "error" THEN got ELSE IF NetIsSpurned(q.destination, got.r.list) \/ NetIsPartial(got.r, q) THEN NetFail(got.s) ELSE got
NetFetched(s, q) ==
  LET serving == WebState(s).serving
      got == NetVerified(NetSorted(NetChecked(NetMain(IF serving = Absent THEN s ELSE SetWebState(s, [serving |-> [serving EXCEPT !.info = Absent]]), q), q), q), q)
      serve == IF WebState(got.s).serving = Absent THEN Absent ELSE WebState(got.s).serving.info
      rest == WebFieldOr(got.r, "rest", Absent)
      isOpaque == got.r.kind \in {"opaque", "opaqueredirect"}
      isMasked == isOpaque \/ (q.mode = N("navigate") /\ NetIsAstray(got.r.urls, q.origin))
      later == IF rest = Absent THEN 0 ELSE WebFold(LAMBDA total, part : total + Len(part.bytes), 0, rest.parts)
      turned == WebFieldOr(got.r, "turned", Absent)
      timing == [turned |-> IF turned = Absent THEN Absent ELSE turned - WebState(s).netDelay, cache |-> WebFieldOr(got.r, "cache", Absent), interim |-> WebFieldOr(got.r, "interim", Absent), serve |-> serve, isServed |-> WebFieldOr(got.r, "isServed", FALSE), isShared |-> ~got.r.isUntimed, isSecure |-> got.r.urls # <<>> /\ (IF got.r.urls = <<>> THEN FALSE ELSE got.r.urls[Len(got.r.urls)].scheme = N("https")), status |-> IF isMasked THEN 0 ELSE got.r.status, size |-> IF got.r.bytes = Absent \/ isOpaque THEN 0 ELSE Len(got.r.bytes) + later, coded |-> IF isOpaque THEN Absent ELSE WebFieldOr(got.r, "coded", Absent), content |-> IF isMasked THEN <<>> ELSE NetMinimal(FetchMime(got.r.list)), server |-> FetchGet(got.r.list, N("server-timing"))]
  IN [got EXCEPT !.r = IF @.kind = "error" THEN @ ELSE [timing |-> timing, inner |-> [list |-> got.r.list, bytes |-> got.r.bytes, urls |-> got.r.urls, status |-> got.r.status, text |-> got.r.text, isCredentialed |-> WebFieldOr(got.r, "isCredentialed", TRUE),
                                                                                              isRanged |-> WebFieldOr(got.r, "isRanged", FetchHas(q.list, N("range")))]] @@ NetFiltered(q, @)]
\* A response whose body matches the request's integrity metadata, which takes the whole body.
NetVerified(got, q) ==
  LET rest == IF got.r.kind = "error" THEN Absent ELSE WebFieldOr(got.r, "rest", Absent)
      bytes == IF rest = Absent THEN got.r.bytes ELSE got.r.bytes \o ConcatMap(rest.parts, LAMBDA part : part.bytes)
      s1 == IF rest = Absent THEN got.s ELSE SetWebState(got.s, [netDelay |-> WebState(got.s).netDelay + rest.end.at])
      isBroken == IF rest = Absent THEN FALSE ELSE rest.end.kind # "close"
  IN IF got.r.kind = "error" \/ IntegrityItems(q.integrity) = <<>> THEN got
     ELSE IF isBroken \/ got.r.kind \in {"opaque", "opaqueredirect"} THEN NetFail(s1) ELSE IF ~IntegrityIsMet(q.integrity, bytes) THEN NetFail(s1)
     ELSE [s |-> s1, r |-> IF rest = Absent THEN got.r ELSE [got.r EXCEPT !.bytes = bytes, !.rest = Absent]]
NetFiltered(q, r) ==
  LET exposed == LET tokens == NetTokens(r.list, N("access-control-expose-headers")) IN IF tokens = Absent \/ ~NetAreTokens(tokens) THEN <<>> ELSE tokens
      isAll == q.credentials # N("include") /\ <<42>> \in Range(exposed)
      names == {WebLower(exposed[i]) : i \in DOMAIN exposed}
               \cup {N("cache-control"), N("content-language"), N("content-length"), N("content-type"), N("expires"), N("last-modified"), N("pragma")}
      IsOpen(x) == WebLower(x[1]) \notin {N("set-cookie"), N("set-cookie2")} /\ (r.kind # "cors" \/ isAll \/ WebLower(x[1]) \in names)
      isEmpty == q.method = N("HEAD") \/ r.status \in {101, 103, 204, 205, 304}
  IN IF r.kind \in {"opaque", "opaqueredirect"} THEN [r EXCEPT !.status = 0, !.text = <<>>, !.list = <<>>, !.bytes = Absent, !.urls = IF r.kind = "opaque" THEN <<>> ELSE @]
     ELSE IF WebFieldOr(r, "isFiltered", FALSE) THEN r
     ELSE [r EXCEPT !.list = SelectSeq(@, IsOpen), !.bytes = IF isEmpty THEN Absent ELSE @]
\* Whether a URL is of a blob that a page of an opaque origin has made.
NetIsOwnBlob(s, url, origin) == LET entry == BlobUrlEntry(s, url) IN IF entry = Absent \/ origin.scheme # N("opaque") THEN FALSE ELSE NavSameOrigin(NavOriginAt(s, entry.page), origin)
\* Mixed Content §4 (https://w3c.github.io/webappsec-mixed-content/#algorithms).
NetProhibitsMixed(s, id) ==
  LET parent == WebParentPage(s, id) IN NetIsSafeOrigin(NavOriginAt(s, id)) \/ (IF parent \in {0, id} THEN FALSE ELSE NetProhibitsMixed(s, parent))
NetIsMixed(s, q, url) ==
  LET inner == IF url.scheme = N("blob") THEN WebParseUrl(WebWritePath(url), Empty) ELSE [ok |-> TRUE, url |-> url]
      isUnsafe == inner.ok /\ (IF inner.ok THEN inner.url.scheme \in {N("http"), N("ws")} /\ ~NetIsSafeOrigin(inner.url) ELSE FALSE)
  IN isUnsafe /\ q.destination # N("document") /\ LanTarget(q) \notin {1, 2} /\ NetProhibitsMixed(s, WebFieldOr(q, "client", s.realmId))
NetUpgraded(s, q) ==
  LET url == NetUrl(q)
      host == url.host
      isAddress == host[1] = 91 \/ WebDigitsOf(<<host[Len(host)]>>) >= 0
      isMedia == q.destination \in {N("image"), N("audio"), N("video")} /\ ~WebFieldOr(q, "isImageSet", FALSE)
  IN IF ~isMedia \/ url.scheme # N("http") THEN q ELSE IF isAddress \/ ~NetIsMixed(s, q, url) THEN q
     ELSE [q EXCEPT !.urls = Append(SubSeq(@, 1, Len(@) - 1), [url EXCEPT !.scheme = N("https"), !.port = IF @ = N("443") THEN Empty ELSE @])]
NetMain(state, asked) ==
  LET checked == ReachRequest(state, asked)
      s == checked.s
      given == NetUpgraded(state, CspUpgraded(state, asked))
      url == NetUrl(given)
      policed == IF given.policy = <<>> THEN [given EXCEPT !.policy = WebPage(s).referring] ELSE given
      q == [policed EXCEPT !.referrer = NetReferrer(s, policed, url)]
      isUnsafe == ~WebFieldOr(q, "isSimple", FALSE) /\ (q.isUpload \/ q.method \notin {N("GET"), N("HEAD"), N("POST")} \/ NetUnsafeNames(q.list) # <<>>)
  IN CASE checked.isBlocked \/ (NetIsHttp(url) /\ FetchHasBadPort(url)) \/ NetIsMixed(state, q, url) \/ LanIsBarred(s, q, url) -> NetFail(s)
       [] url.scheme = N("data") \/ q.mode = N("navigate") \/ (q.taint = "basic" /\ (NetIsSame(url, q.origin) \/ NetIsOwnBlob(s, url, q.origin))) -> NetScheme(s, [q EXCEPT !.taint = "basic"])
       [] q.mode = N("same-origin") -> NetFail(s)
       [] q.mode = N("no-cors") -> IF q.redirect # N("follow") /\ ~WebFieldOr(q, "isAgents", FALSE) THEN NetFail(s) ELSE NetScheme(s, [q EXCEPT !.taint = "opaque"])
       [] ~NetIsHttp(url) -> NetFail(s)
       [] OTHER -> NetHttp(s, [q EXCEPT !.taint = "cors"], isUnsafe)

\* Scheme fetch (§4.2).
NetScheme(s, q) ==
  LET url == NetUrl(q)
      resource == WebResourceOf(url)
      \* A parsed URL keeps the blob that it names (URL §4.4).
      held == WebFieldOr(q, "blob", Absent)
      entry == IF held = Absent THEN BlobUrlEntry(s, url) ELSE held
      blob == O(s, entry.object).slots
      size == Len(blob.bytes)
      range == NetRange(FetchGet(q.list, N("range")))
      from == IF range[1] = Absent THEN IF size > range[2] THEN size - range[2] ELSE 0 ELSE range[1]
      to == IF range[1] = Absent \/ range[2] = Absent THEN size - 1 ELSE IF range[2] >= size THEN size - 1 ELSE range[2]
      part == SubSeq(blob.bytes, from + 1, to + 1)
      type == <<N("Content-Type"), blob.mime>>
  IN CASE url.scheme = N("about") -> IF WebWritePath(url) = N("blank") THEN NetGive(s, q.taint, 200, N("OK"), <<<<N("Content-Type"), N("text/html;charset=utf-8")>>>>, <<>>, q.urls) ELSE NetFail(s)
       [] url.scheme = N("data") ->
            IF resource = Absent THEN NetFail(s) ELSE NetGive(s, q.taint, 200, N("OK"), <<<<N("Content-Type"), WebDataType(url)>>>>, resource.bytes, q.urls)
       [] url.scheme = N("blob") ->
            IF entry = Absent \/ q.method # N("GET") THEN NetFail(s)
            ELSE IF ~WebIs(s, entry.object, "Blob") \/ (q.mode # N("navigate") /\ ~AccessBlob(s, entry)) THEN NetFail(s)
            ELSE IF ~FetchHas(q.list, N("range")) THEN NetGive(s, q.taint, 200, N("OK"), <<<<N("Content-Length"), IntUnits(size)>>, type>>, blob.bytes, q.urls)
            ELSE IF range = Absent THEN NetFail(s)
            ELSE IF from >= size THEN NetFail(s)
            ELSE NetGive(s, q.taint, 206, N("Partial Content"),
                         <<<<N("Content-Length"), IntUnits(Len(part))>>, type, <<N("Content-Range"), N("bytes ") \o IntUnits(from) \o <<45>> \o IntUnits(to) \o <<47>> \o IntUnits(size)>>>>, part, q.urls)
       [] NetIsHttp(url) -> NetHttp(s, q, FALSE)
       [] OTHER -> NetFail(s)
\* A single range header's value, as <<start, end>> with Absent for what it leaves out, or Absent.
NetRange(units) ==
  LET equals == WebFirstOf(units, {61}, 1)
      start == WebSkip(units, equals + 1, {9, 32})
      dash == WebFirstOf(units, {45}, start)
      first == MimeTrimEnd(SubSeq(units, start, dash - 1))
      last == MimeTrim(SubSeq(units, dash + 1, Len(units)))
      IsDigits(text) == \A i \in DOMAIN text : text[i] \in 48..57
      Number(text) == IF text = <<>> THEN Absent ELSE WebDigitsOf(text)
      isFit == dash <= Len(units) /\ MimeTrimEnd(SubSeq(units, 1, equals - 1)) = N("bytes") /\ IsDigits(first) /\ IsDigits(last) /\ (first # <<>> \/ last # <<>>)
  IN IF units = Absent THEN Absent ELSE IF ~isFit THEN Absent
     ELSE IF first # <<>> /\ last # <<>> /\ NumLess(StrToNum(last), StrToNum(first)) THEN Absent ELSE <<Number(first), Number(last)>>

\* HTTP fetch (§4.3) and HTTP-redirect fetch (§4.4).
NetHttp(s, q, isPreflighted) ==
  LET kept == WebServeNet(s, q)
      isMoving == q.mode = N("navigate")
      isManual == isMoving \/ q.redirect = N("manual")
      r == kept.r
      checked == IF (q.taint = "opaque" \/ r.kind = "opaque") /\ r.urls # <<>> THEN SealCheck(kept.s, q.origin, r, q.destination, FALSE) ELSE [s |-> kept.s, isBlocked |-> FALSE]
      isBad == (q.mode = N("same-origin") /\ r.kind = "cors") \/ (q.mode # N("no-cors") /\ r.kind = "opaque") \/ (~isManual /\ r.kind = "opaqueredirect")
               \/ ((isManual \/ q.redirect # N("follow")) /\ Len(r.urls) > 1)
      got == [s |-> checked.s, r |-> [r EXCEPT !.kind = IF @ = "default" THEN q.taint ELSE @, !.urls = IF @ = <<>> THEN q.urls ELSE @] @@ [isMade |-> r.urls = <<>>]]
  IN IF WebState(s).serving = Absent \/ WebFieldOr(q, "isUnserved", FALSE) THEN NetWire(s, q, isPreflighted)
     ELSE IF kept.r = Absent THEN NetWire(kept.s, IF isManual \/ q.redirect # N("follow") THEN q ELSE [isUnserved |-> TRUE] @@ q, isPreflighted)
     ELSE IF r.kind = "error" THEN kept ELSE IF isBad \/ checked.isBlocked THEN NetFail(checked.s) ELSE NetTurned(got, q)
\* What becomes of a response that may be a redirect.
NetTurned(got, q) ==
  IF AccessIsRetried(q, got.r) THEN IF q.count = 20 THEN NetFail(got.s) ELSE NetMain(got.s, [openedAt |-> Len(q.urls) + 1] @@ [q EXCEPT !.urls = Append(@, NetUrl(q)), !.count = @ + 1])
  ELSE IF got.r.status \notin {301, 302, 303, 307, 308} THEN IF "hops" \in DOMAIN q THEN [got EXCEPT !.r = [hops |-> q.hops] @@ @] ELSE got
  ELSE CASE q.redirect = N("error") -> NetFail(got.s)
         [] q.redirect = N("manual") -> [got EXCEPT !.r.kind = "opaqueredirect"]
         [] OTHER -> NetRedirect(got.s, q, got)
NetWire(s, q, isPreflighted) ==
  LET preflight == NetPreflight(s, q)
      isAsked == isPreflighted /\ ~NetIsKnown(s, q)
      got == NetSend(IF isAsked THEN preflight.s ELSE s, q)
      checked == SealCheck(got.s, q.origin, got.r, q.destination, FALSE)
      timed == NetTokens(got.r.list, N("timing-allow-origin"))
      isUntimed == q.isUntimed \/ ((q.taint # "basic" \/ (q.mode = N("navigate") /\ ~NetIsSame(q.origin, NetUrl(q)))) /\ (IF timed = Absent THEN TRUE ELSE Range(timed) \cap {<<42>>, NetOrigin(q)} = {}))
      cleared == SetWebState(got.s, [preflights |-> SelectSeq(WebState(got.s).preflights, LAMBDA x : x.origin # NetOrigin(q) \/ x.url # WebWriteUrl(NetUrl(q)))])
  IN IF isAsked /\ (IF isAsked THEN preflight.r.kind = "error" ELSE FALSE) THEN preflight
     ELSE IF got.r.kind = "error" THEN got
     ELSE IF q.taint = "cors" /\ ~NetIsShared(q, got.r.list) THEN NetFail(IF isPreflighted THEN cleared ELSE got.s)
     ELSE IF q.taint # "opaque" THEN NetTurned([got EXCEPT !.r.isUntimed = isUntimed], [q EXCEPT !.isUntimed = isUntimed])
     ELSE IF checked.isBlocked THEN NetFail(checked.s) ELSE NetTurned([got EXCEPT !.s = checked.s, !.r.isUntimed = isUntimed], [q EXCEPT !.isUntimed = isUntimed])
NetRedirect(s, q, got) ==
  LET location == FetchGet(got.r.list, N("location"))
      url == NetUrl(q)
      \* A response that a worker made has no URL to resolve its location with (§2.2.6).
      base == IF ~WebFieldOr(got.r, "isServed", FALSE) THEN url ELSE IF got.r.isMade THEN Empty ELSE got.r.urls[Len(got.r.urls)]
      parsed == WebParseUrl(IF location = Absent THEN <<>> ELSE WebUtf8Decode(location), base)
      next == IF parsed.url.fragment = Empty THEN [parsed.url EXCEPT !.fragment = url.fragment] ELSE parsed.url
      isDropped == (got.r.status \in {301, 302} /\ q.method = N("POST")) \/ (got.r.status = 303 /\ q.method \notin {N("GET"), N("HEAD")})
      bodied == {N("content-encoding"), N("content-language"), N("content-location"), N("content-type")}
      isAway == ~NetIsSame(url, next)
      list == SelectSeq(q.list, LAMBDA x : ~(isDropped /\ WebLower(x[1]) \in bodied) /\ ~(isAway /\ WebLower(x[1]) = N("authorization")))
      hasCredentials == WebHasCredentials(next)
      allowed == NetTokens(got.r.list, N("timing-allow-origin"))
      again == [q EXCEPT !.urls = Append(@, next), !.count = @ + 1, !.method = IF isDropped THEN N("GET") ELSE @, !.body = IF isDropped THEN Absent ELSE @, !.list = list,
                         !.isTainted = @ \/ (isAway /\ ~NetIsSame(q.origin, url)), !.policy = NetListPolicy(got.r.list, @)]
      turned == NetMain(s, IF q.mode # N("navigate") THEN again ELSE [hops |-> Append(WebFieldOr(q, "hops", <<>>), [url |-> url, list |-> got.r.list])] @@ again)
  IN CASE location = Absent -> [got EXCEPT !.r.kind = IF @ = "opaqueredirect" /\ q.mode = N("navigate") THEN "basic" ELSE @]
       [] ~parsed.ok -> NetFail(s)
       [] ~NetIsHttp(next) \/ q.count = 20 -> NetFail(s)
       [] hasCredentials /\ ((q.mode = N("cors") /\ ~NetIsSame(q.origin, next)) \/ q.taint = "cors") -> NetFail(s)
       [] got.r.status # 303 /\ q.body # Absent /\ ~q.hasSource -> NetFail(s)
       [] q.mode = N("navigate") -> [turned EXCEPT !.r = [allowing |-> <<IF allowed = Absent THEN <<>> ELSE allowed>> \o WebFieldOr(@, "allowing", <<>>)] @@ @ @@ [turned |-> WebState(s).netDelay, referrer |-> NetReferrer(s, again, next)]]
       [] OTHER -> [turned EXCEPT !.r = @ @@ [turned |-> WebState(s).netDelay]]

\* The origin that a request sends (§3.2), and the CORS protocol (§4.9, §4.10).
NetOrigin(q) == IF q.isTainted THEN N("null") ELSE WebWriteOrigin(q.origin)
NetIsShared(q, list) ==
  LET origin == FetchGet(list, N("access-control-allow-origin"))
      isIncluded == q.credentials = N("include")
  IN origin # Absent /\ ((~isIncluded /\ origin = <<42>>) \/ (origin = NetOrigin(q) /\ (~isIncluded \/ FetchGet(list, N("access-control-allow-credentials")) = N("true"))))
NetUnsafeNames(list) ==
  LET unsafe == {i \in DOMAIN list : ~FetchIsSafeHeader(list[i][1], list[i][2])}
      Step(size, i) == IF i \in unsafe THEN size ELSE size + Len(list[i][2])
      size == WebFold(Step, 0, [i \in DOMAIN list |-> i])
  IN SortCodeUnits({WebLower(list[i][1]) : i \in IF size > 1024 THEN DOMAIN list ELSE unsafe})
\* The preflight cache's entries, each [origin, url, isIncluded, until, method, name].
NetEntries(s, q) ==
  SelectSeq(WebState(s).preflights, LAMBDA x : x.origin = NetOrigin(q) /\ x.url = WebWriteUrl(NetUrl(q)) /\ (x.isIncluded \/ q.credentials # N("include")) /\ ~NumLess(x.until, NetTime(s)))
NetTime(s) == NumFromInt(WebState(s).time)
NetIsKnown(s, q) ==
  LET entries == NetEntries(s, q)
      unsafe == NetUnsafeNames(q.list)
  IN /\ (~q.isUpload /\ q.method \in {N("GET"), N("HEAD"), N("POST")}) \/ \E i \in DOMAIN entries : entries[i].method \in {q.method, <<42>>}
     /\ \A j \in DOMAIN unsafe : \E i \in DOMAIN entries : entries[i].name = unsafe[j] \/ (entries[i].name = <<42>> /\ unsafe[j] # N("authorization"))
NetPreflight(s, q) ==
  LET unsafe == NetUnsafeNames(q.list)
      list == <<<<N("Accept"), N("*/*")>>, <<N("Access-Control-Request-Method"), q.method>>>>
              \o (IF unsafe = <<>> THEN <<>> ELSE <<<<N("Access-Control-Request-Headers"), JoinUnits(unsafe, <<44>>)>>>>)
      got == NetSend(s, [q EXCEPT !.method = N("OPTIONS"), !.list = list, !.body = Absent, !.mode = N("cors"), !.credentials = N("omit"), !.cache = N("default"), !.keepalive = FALSE])
      Given(name) == LET tokens == NetTokens(got.r.list, name) IN IF tokens = Absent THEN <<>> ELSE tokens
      methods == IF q.isUpload /\ ~FetchHas(got.r.list, N("access-control-allow-methods")) THEN <<q.method>> ELSE Given(N("access-control-allow-methods"))
      names == LET tokens == Given(N("access-control-allow-headers")) IN [i \in DOMAIN tokens |-> WebLower(tokens[i])]
      isIncluded == q.credentials = N("include")
      Allows(tokens, x) == x \in Range(tokens) \/ (~isIncluded /\ <<42>> \in Range(tokens))
      isMethod == q.method \in {N("GET"), N("HEAD"), N("POST")} \/ Allows(methods, q.method)
      isNamed == \A i \in DOMAIN unsafe : IF unsafe[i] = N("authorization") THEN unsafe[i] \in Range(names) ELSE Allows(names, unsafe[i])
      age == FetchGet(got.r.list, N("access-control-max-age"))
      seconds == IF age = Absent THEN 5 ELSE IF WebDigitsOf(age) < 0 THEN 5 ELSE IF WebDigitsOf(age) > 7200 THEN 7200 ELSE WebDigitsOf(age)
      entry == [origin |-> NetOrigin(q), url |-> WebWriteUrl(NetUrl(q)), isIncluded |-> isIncluded, until |-> NumAdd(NetTime(s), NumFromInt(seconds * 1000)), method |-> Absent, name |-> Absent]
      entries == [i \in DOMAIN methods |-> [entry EXCEPT !.method = methods[i]]] \o [i \in DOMAIN names |-> [entry EXCEPT !.name = names[i]]]
      isFit == NetIsShared(q, got.r.list) /\ got.r.status \in 200..299 /\ NetAreTokens(methods) /\ NetAreTokens(names) /\ isMethod /\ isNamed
  IN IF got.r.kind = "error" THEN got ELSE IF ~isFit THEN NetFail(got.s) ELSE [got EXCEPT !.s = IF seconds = 0 THEN @ ELSE SetWebState(@, [preflights |-> WebState(@).preflights \o entries])]

\* Content codings (§2.2.5) are undone from the last to the first. The octets of a body that don't decode are Absent. A gzip body may
\* have more members, and other octets after its end don't count.
NetCodings(list) == LET text == FetchGet(list, N("content-encoding")) IN IF text = Absent THEN <<>> ELSE LET parts == FetchSplit(text, 1, 1, <<>>) IN [i \in DOMAIN parts |-> WebLower(MimeTrim(parts[i]))]
NetFormat(coding) == CASE coding \in {N("gzip"), N("x-gzip")} -> "gzip" [] coding = N("deflate") -> "deflate" [] coding = N("br") -> "brotli" [] coding = N("zstd") -> "zstd" [] OTHER -> Absent
NetUnpack(format, bytes) ==
  LET ran == PackRun(PackStart(format), bytes)
      out == FoldLeftSeq(ran.out.pages)
      after == WebFrom(bytes, ran.at \div 8 + 1)
      more == NetUnpack(format, after)
  IN IF ran.mode # "done" THEN Absent ELSE IF format # "gzip" \/ ~FetchStarts(after, <<31, 139>>) THEN out ELSE IF more = Absent THEN Absent ELSE out \o more
NetUncoded(codings, bytes) ==
  IF codings = <<>> \/ bytes = Absent THEN bytes ELSE
  LET format == NetFormat(codings[Len(codings)]) IN NetUncoded(SubSeq(codings, 1, Len(codings) - 1), IF format = "zstd" THEN ZstdWhole(bytes) ELSE NetUnpack(format, bytes))
\* The values of Content-Length (§3.9), which all have to be the same.
NetLengths(list) == LET text == FetchGet(list, N("content-length")) IN IF text = Absent THEN {} ELSE Range(FetchSplit(text, 1, 1, <<>>))
\* An interim response that no other follows, or one whose header the client can't take.
NetIsMalformed(r) == r.status \in (100..199) \ {101} \/ Cardinality(NetLengths(r.list)) > 1 \/ \E i \in DOMAIN r.list : \E j \in DOMAIN r.list[i][2] : r.list[i][2][j] \in {0, 10, 13}
\* A body ends where Content-Length says (RFC 9112 §6.3), and breaks where the connection ends before that.
NetCut(q, r) ==
  LET lengths == NetLengths(r.list)
      size == IF lengths = {} THEN -1 ELSE WebDigitsOf(CHOOSE length \in lengths : TRUE)
  IN CASE r.rest # Absent \/ r.bytes = Absent \/ size < 0 -> r
       [] size <= Len(r.bytes) -> [r EXCEPT !.bytes = SubSeq(@, 1, size)]
       [] q.method = N("HEAD") \/ r.status \in {204, 205, 304} -> r
       [] OTHER -> [r EXCEPT !.rest = [parts |-> <<>>, end |-> [at |-> 0, kind |-> "error"], gone |-> <<>>]]
NetDecoded(r) ==
  LET codings == NetCodings(r.list)
      isKnown == \A i \in DOMAIN codings : NetFormat(codings[i]) # Absent
      name == CASE codings = <<>> -> <<>> [] Len(codings) > 1 -> N("multiple") [] codings[1] \in {<<>>, N("dcb"), N("dcz")} \/ isKnown -> codings[1] [] OTHER -> N("@unknown")
      size == IF r.bytes = Absent THEN 0 ELSE Len(r.bytes)
      bytes == NetUncoded(codings, r.bytes)
  IN IF codings = <<>> THEN r
     ELSE IF ~isKnown \/ size = 0 THEN r @@ [coded |-> [size |-> size, name |-> name]]
     ELSE IF r.rest # Absent THEN WebStopWhere("a response with a content coding that comes in parts")
     ELSE [r EXCEPT !.bytes = IF bytes = Absent THEN <<>> ELSE bytes, !.rest = IF bytes = Absent THEN [parts |-> <<>>, end |-> [at |-> 0, kind |-> "error"], gone |-> <<>>] ELSE Absent] @@ [coded |-> [size |-> size, name |-> name]]
\* Authentication entries are [space, value]: RFC 7617 §2.2 lets a login be sent with each URL at or below the folder of the one that took it.
NetSpace(url) ==
  LET path == WebWritePath(url)
      slashes == SelectSeq([i \in DOMAIN path |-> i], LAMBDA i : path[i] = 47)
  IN WebWriteOrigin(url) \o (IF slashes = <<>> THEN <<47>> ELSE SubSeq(path, 1, slashes[Len(slashes)]))
NetLogin(s, url) ==
  LET found == SelectSeq(WebState(s).logins, LAMBDA x : FetchStarts(NetSpace(url), x.space)) IN IF found = <<>> THEN Absent ELSE found[Len(found)].value
\* HTTP-network-or-cache fetch (§4.5) with an HTTP cache of the responses to GET. The host has no user to ask for a password.
NetSend(s, q) ==
  LET url == NetUrl(q)
      isIncluded == (q.credentials = N("include") \/ (q.credentials = N("same-origin") /\ q.taint = "basic")) /\ SealHasCredentials(s, q)
      isCors == q.taint = "cors" \/ q.mode = N("websocket")
      isDowngrade == NetIsSafeOrigin(q.origin) /\ ~NetIsSafeOrigin(url)
      isSame == NetIsSame(q.origin, url)
      origin == CASE q.mode = N("cors") -> NetOrigin(q)
                  [] q.policy = N("no-referrer") -> N("null")
                  [] q.policy \in {N("no-referrer-when-downgrade"), N("strict-origin"), N("strict-origin-when-cross-origin")} -> IF isDowngrade THEN N("null") ELSE NetOrigin(q)
                  [] q.policy = N("same-origin") -> IF isSame THEN NetOrigin(q) ELSE N("null")
                  [] OTHER -> NetOrigin(q)
      cookies == WebCookiesSent(s, url, NetSiteMode(s, q))
      access == IF NetIsSafeOrigin(url) THEN AccessStatus(s, q) ELSE Absent
      login == IF isIncluded /\ ~FetchHas(q.list, N("authorization")) /\ ~(q.isPassword /\ WebHasCredentials(url)) THEN NetLogin(s, url) ELSE Absent
      Missing(name) == ~FetchHas(q.list, name)
      conditions == {N("if-modified-since"), N("if-none-match"), N("if-unmodified-since"), N("if-match"), N("if-range")}
      cache == IF WebFieldOr(q, "openedAt", 0) = Len(q.urls) THEN N("reload") ELSE IF q.cache = N("default") /\ (\E i \in DOMAIN q.list : WebLower(q.list[i][1]) \in conditions) THEN N("no-store") ELSE q.cache
      isFresh == cache \in {N("no-store"), N("reload")}
      found == IF isFresh \/ q.method # N("GET") THEN Absent ELSE NetStored(s, q)
      reuse == IF found = Absent \/ cache = N("no-cache") THEN "ask" ELSE IF cache \in {N("force-cache"), N("only-if-cached")} THEN "use" ELSE NetReuse(s, q.list, found)
      part == IF found = Absent \/ Missing(N("range")) THEN Absent ELSE NetPart(found.response, NetRange(FetchGet(q.list, N("range"))))
      stored == IF Missing(N("range")) THEN found ELSE IF part = Absent \/ reuse = "ask" THEN Absent ELSE [found EXCEPT !.response = part]
      isStored == stored # Absent /\ reuse # "ask"
      isRefresh == "isRefresh" \in DOMAIN q
      Validator(name) == IF stored = Absent THEN Absent ELSE FetchGet(stored.response.list, name)
      One(isGiven, name, value) == IF isGiven THEN <<<<name, value>>>> ELSE <<>>
      list == One(NetIsHttp(url), N("Host"), WebWriteHost(url)) \o One(NetIsHttp(url), N("Connection"), N("keep-alive")) \o q.list
              \o One(q.body # Absent \/ q.method \in {N("POST"), N("PUT")}, N("Content-Length"), IntUnits(IF q.body = Absent THEN 0 ELSE Len(q.body)))
              \o One(q.referrer # <<>>, N("Referer"), q.referrer)
              \o One(isCors \/ q.method \notin {N("GET"), N("HEAD")} \/ access = N("inactive"), N("Origin"), IF isCors THEN NetOrigin(q) ELSE origin)
              \o (IF NetIsSafeOrigin(url) THEN NetMetadata(q) ELSE <<>>) \o One(access # Absent, N("Sec-Fetch-Storage-Access"), access)
              \o One(Missing(N("save-data")) /\ TasteAt(s, s.realmId, "reducedData") = N("reduce"), N("Save-Data"), N("on"))
              \o One(Missing(N("user-agent")), N("User-Agent"), Val(NavigatorID_get_userAgent(s, Null)).value)
              \o One(cache = N("no-cache") /\ ~isRefresh /\ Missing(N("cache-control")), N("Cache-Control"), N("max-age=0"))
              \o One(isFresh /\ Missing(N("pragma")), N("Pragma"), N("no-cache")) \o One(isFresh /\ Missing(N("cache-control")), N("Cache-Control"), N("no-cache"))
              \o One(Validator(N("etag")) # Absent, N("If-None-Match"), Validator(N("etag"))) \o One(Validator(N("last-modified")) # Absent, N("If-Modified-Since"), Validator(N("last-modified")))
              \o One(WebFieldOr(q, "isPrefetch", FALSE), N("Sec-Purpose"), N("prefetch")) \o One(Missing(N("accept")), N("Accept"), N("*/*")) \o One(Missing(N("accept-language")), N("Accept-Language"), N("en-US,en;q=0.5"))
              \o One(TRUE, N("Accept-Encoding"), IF Missing(N("range")) THEN IF url.scheme = N("https") THEN N("gzip, deflate, br, zstd") ELSE N("gzip, deflate") ELSE N("identity"))
              \o One(isIncluded /\ cookies # <<>>, N("Cookie"), cookies) \o One(login # Absent, N("Authorization"), login)
      sent == [i \in DOMAIN list |-> <<list[i][1], FetchGet(list, WebLower(list[i][1]))>>]
      IsFirst(i) == \A j \in 1..(i - 1) : WebLower(list[j][1]) # WebLower(list[i][1])
      firsts == SelectSeq([i \in DOMAIN list |-> i], IsFirst)
      pushed == IF PushIsHost(url) THEN PushAnswer(s, q) ELSE Absent
      answer == IF pushed # Absent THEN [response |-> pushed, store |-> WebState(s).hostStore] ELSE WebAnswer([method |-> q.method, url |-> url, list |-> [i \in DOMAIN firsts |-> sent[firsts[i]]], body |-> IF q.body = Absent THEN <<>> ELSE q.body, waited |-> WebFieldOr(q, "waited", 0),
                           now |-> IF WebState(s).timeOrigin = Absent THEN Absent ELSE WebNowOf(s)], WebState(s).hostStore)
      resource == WebResourceOf(url)
      delay == IF answer.response = Absent THEN 0 ELSE answer.response.delay
      isHeld == IF answer.response = Absent THEN FALSE ELSE WebFieldOr(answer.response, "isHeld", FALSE)
      isLogin == IF answer.response = Absent THEN FALSE ELSE WebFieldOr(q, "isLogin", FALSE) /\ answer.response.status # 401
      logged == IF isLogin THEN SetWebState(s, [logins |-> Append(SelectSeq(WebState(s).logins, LAMBDA x : x.space # NetSpace(url)), [space |-> NetSpace(url), value |-> FetchGet(q.list, N("authorization"))])]) ELSE s
      asked == IF pushed = Absent THEN logged ELSE PushTaken(logged, q, pushed)
      kept == SetWebState(asked, [hostStore |-> answer.store, netDelay |-> WebState(s).netDelay + delay, isHeld |-> isHeld])
      cookied == WebFold(LAMBDA acc, x : IF WebLower(x[1]) = N("set-cookie") /\ NetSiteMode(s, q) # "barred" THEN WebPutCookie(acc, url, x[2], TRUE, NetSiteMode(s, q) # "none") ELSE acc, kept, IF isIncluded THEN answer.response.list ELSE <<>>)
      told == IF answer.response = Absent THEN cookied ELSE IdpNoted(cookied, q, url, answer.response.list)
      From(state, sentBack) == LET r == NetDecoded(NetCut(q, sentBack))
                                   given == NetGive(state, q.taint, r.status, IF r.text = Absent THEN FetchStatusText(r.status) ELSE r.text, r.list, r.bytes, q.urls) IN [given EXCEPT !.r = [rest |-> r.rest, isCredentialed |-> isIncluded, access |-> access] @@ @ @@ (IF "coded" \in DOMAIN r THEN [coded |-> r.coded] ELSE <<>>) @@ (IF "script" \in DOMAIN r THEN [script |-> r.script] ELSE <<>>) @@ (IF "cache" \in DOMAIN r THEN [cache |-> r.cache] ELSE <<>>) @@ (IF "interim" \in DOMAIN r THEN [interim |-> r.interim] ELSE <<>>)]
      isValidated == stored # Absent /\ (IF answer.response = Absent THEN FALSE ELSE answer.response.status = 304)
      freshened == NetFreshened(stored.response, answer.response.list)
      refreshed == IF reuse # "refresh" THEN s ELSE SetWebState(NetSend(s, [isRefresh |-> TRUE] @@ [q EXCEPT !.cache = N("no-cache")]).s, [netDelay |-> WebState(s).netDelay, isHeld |-> WebState(s).isHeld])
      Wiped(state, sentBack) == IF isIncluded THEN WipeSite(state, q, sentBack) ELSE state
      cached == Wiped(NetStore(told, q, cache, IF isValidated THEN freshened ELSE answer.response), answer.response.list)
      isAsked == answer.response # Absent /\ (IF answer.response = Absent THEN FALSE ELSE answer.response.status = 401) /\ isIncluded /\ q.taint # "cors" /\ q.isPassword /\ Missing(N("authorization"))
  IN CASE q.keepalive /\ q.body # Absent /\ (IF q.body = Absent THEN FALSE ELSE Len(q.body) + q.inFlight > 65536) -> NetFail(s)
       [] isStored -> From(refreshed, [cache |-> "local"] @@ stored.response)
       [] cache = N("only-if-cached") -> NetFail(s)
       [] NetHasDirective(q.list, N("only-if-cached")) -> From(s, [status |-> 504, text |-> N("Gateway Timeout"), bytes |-> <<>>, delay |-> 0, rest |-> Absent, list |-> <<>>])
       [] isAsked -> NetSend(cookied, [isLogin |-> TRUE] @@ [q EXCEPT !.list = Append(@, <<N("Authorization"), N("Basic ") \o EncodeBase64(WebPercentDecode(url.username) \o <<58>> \o WebPercentDecode(url.password), 1, Base64Digits, FALSE)>>)])
       [] answer.response # Absent -> IF answer.response.status = 0 THEN [s |-> cookied, r |-> [kind |-> "error", isDropped |-> TRUE]]
            ELSE IF NetIsMalformed(answer.response) THEN NetFail(cookied) ELSE From(cached, IF isValidated THEN [cache |-> "validated"] @@ freshened ELSE answer.response)
       [] resource = Absent -> WebStopWhere("a fetch of " \o WebText(WebWriteUrlWithout(url)) \o ", which the page's host doesn't have")
       [] resource.status = 0 -> NetFail(s)
       [] q.method \notin {N("GET"), N("HEAD")} \/ ~Missing(N("range")) -> WebStopWhere("a fetch that only a server's program can answer")
       [] resource.bytes = Absent /\ resource.text = Absent /\ q.destination # <<>> -> From(s, [script |-> resource.code] @@ WebAnswerFile([resource EXCEPT !.bytes = <<>>]))
       [] OTHER -> LET file == WebAnswerFile(resource) IN From(Wiped(IF ~NetHasDirective(file.list, N("max-age")) THEN s ELSE NetStore(s, q, cache, file), file.list), [file EXCEPT !.list = IF resource.type = <<>> THEN @ ELSE Append(@, <<N("Content-Length"), IntUnits(Len(file.bytes))>>)])
\* A file of the page's host as a server's answer. A file without a type has all its headers in its list.
WebAnswerFile(resource) ==
  LET bytes == CASE resource.bytes # Absent -> resource.bytes
                 [] resource.text = Absent -> WebStopWhere("a fetch of a long script's text")
                 [] OTHER -> EncodingEncode(EncodingGet(resource.charset), resource.text, LAMBDA point : <<63>>)
      type == IF resource.type = <<>> \/ FetchHas(resource.list, N("content-type")) THEN <<>> ELSE <<<<N("Content-Type"), resource.type>>>>
  IN [status |-> resource.status, text |-> resource.statusText, bytes |-> bytes, delay |-> 0, rest |-> Absent, list |-> type \o resource.list]
\* Whether a request is of the site that it goes to, and the metadata headers (Fetch Metadata §2) that say so.
NetIsNear(one, other) ==
  LET Plain(url) == IF url.scheme = N("ws") THEN N("http") ELSE IF url.scheme = N("wss") THEN N("https") ELSE url.scheme
      url == [other EXCEPT !.scheme = Plain(other)]
  IN NetIsSame(one, url) \/ (NetIsHttp(one) /\ one.scheme = url.scheme /\ WebUrlPart(one.host) = WebUrlPart(url.host)) \/ WebSameSite(one, url)
\* Whether a page is in one of another site (HTML §8.1.3.2, has cross-site ancestor), as a worker whose storage has a partition is.
NetIsAway(s, id, origin) == LET parent == WebParentPage(s, id) IN IF WebPageAt(s, id).worker # Absent THEN WebPageAt(s, id).worker.partition # <<>> \/ WebFieldOr(WebPageAt(s, id).worker, "isFar", FALSE) ELSE IF parent = id \/ parent = 0 THEN FALSE ELSE ~NetIsNear(origin, NavOriginAt(s, parent)) \/ NetIsAway(s, parent, origin)
\* The same-site mode of a request (Fetch §3.1.4 and RFC 6265bis §5.2, since the former keeps a Strict cookie from a page's own links).
NetSiteMode(s, q) ==
  LET urls == NetPastUrls(q)
      isTop == q.mode = N("navigate") /\ (IF "past" \in DOMAIN q THEN q.past.destination ELSE q.destination) = N("document")
      \* A script's reload is the page's own (RFC 6265bis §5.2.1).
      origin == IF isTop /\ WebFieldOr(q, "isReload", FALSE) THEN urls[1] ELSE q.origin
      isTainted == \E i \in 2..Len(urls) : ~NetIsNear(urls[i - 1], urls[i]) /\ ~NetIsNear(origin, urls[i - 1])
      isNear == NetIsNear(origin, urls[Len(urls)]) /\ ~isTainted /\ (isTop \/ ~NetIsAway(s, s.realmId, IF WebPage(s).container = Null THEN WebOriginUrl(s) ELSE urls[Len(urls)]))
  IN CASE WebFieldOr(q, "isAgents", FALSE) -> "none" [] isNear -> "strict" [] isTop /\ q.method \in {N("GET"), N("HEAD")} -> "lax" [] isTop -> "top" [] WebState(s).isGuarded /\ ~AccessIsOpen(s, q) -> "barred" [] OTHER -> "none"
\* Deviation from Fetch: the response to a navigation that a service worker passed on leaves out the URLs before it.
NetPastUrls(q) == IF "past" \in DOMAIN q THEN q.past.urls \o q.urls ELSE q.urls
NetMetadata(q) ==
  LET urls == NetPastUrls(q)
      away == {i \in DOMAIN urls : ~NetIsSame(q.origin, urls[i])}
      isNear == \A i \in away : WebSameSite(q.origin, urls[i])
  IN <<<<N("Sec-Fetch-Dest"), IF q.destination = <<>> THEN N("empty") ELSE IF q.destination = N("portal") THEN N("iframe") ELSE q.destination>>, <<N("Sec-Fetch-Mode"), q.mode>>,
       <<N("Sec-Fetch-Site"), IF away = {} THEN N("same-origin") ELSE IF isNear THEN N("same-site") ELSE N("cross-site")>>>>
     \o (IF q.mode = N("navigate") /\ WebFieldOr(q, "isActed", FALSE) THEN <<<<N("Sec-Fetch-User"), N("?1")>>>> ELSE <<>>)
FetchStatusText(status) ==
  CASE status = 200 -> N("OK") [] status = 201 -> N("Created") [] status = 202 -> N("Accepted") [] status = 204 -> N("No Content") [] status = 206 -> N("Partial Content")
    [] status = 301 -> N("Moved Permanently") [] status = 302 -> N("Found") [] status = 303 -> N("See Other") [] status = 304 -> N("Not Modified")
    [] status = 307 -> N("Temporary Redirect") [] status = 308 -> N("Permanent Redirect") [] status = 400 -> N("Bad Request") [] status = 401 -> N("Unauthorized")
    [] status = 403 -> N("Forbidden") [] status = 404 -> N("Not Found") [] status = 405 -> N("Method Not Allowed") [] status = 500 -> N("Internal Server Error") [] OTHER -> <<>>
FetchBadPorts == {0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080}
FetchHasBadPort(url) == IF url.port \in {Empty, <<>>} THEN FALSE ELSE NumToInt(StrToNum(url.port)) \in FetchBadPorts
WebDataType(url) ==
  LET units == WebWriteUrlWithout(url)
      type == WebStrip(SubSeq(units, 6, WebFirstOf(units, {44}, 1) - 1))
      coded == WebDataCoded(type)
      bare == IF coded = Absent THEN type ELSE coded
      mime == MimeParse(IF FetchStarts(bare, <<59>>) THEN N("text/plain") \o bare ELSE bare)
  IN IF mime = Absent THEN N("text/plain;charset=US-ASCII") ELSE MimeWrite(mime)
