\* The HTTP cache (RFC 9111), whose entries are [site, url, names, response, at], where site is of the top page, names are the
\* request's fields that the response's Vary names, each <<name, value>>, and at is the time that the response came.
\* Browsers don't keep a partial response, which RFC 9111 §3.3 leaves open.
NetSite(s, q) ==
  LET worker == WebPage(s).worker
      partition == IF worker = Absent THEN <<>> ELSE worker.partition
      \* A request that an embedder policy strips of credentials doesn't get what another had with them, as in browsers.
      isStripped == ~SealHasCredentials(s, q)
      site == NetSiteOf(s, q, partition)
  IN IF isStripped THEN site \o N(" stripped") ELSE site
NetSiteOf(s, q, partition) ==
     CASE q.mode = N("navigate") /\ q.destination = N("document") -> StorageSite(NetUrl(q))
       [] partition # <<>> -> WebFrom(partition, 2)
       [] OTHER -> StorageSite(WebOriginUrl(EnterRealm(s, StorageTop(s, s.realmId)))) \o SealNonce(s)
NetCacheUrl(q) == [NetUrl(q) EXCEPT !.fragment = Empty]
\* The value of a directive of Cache-Control, <<>> for one without a value, or Absent.
NetDirective(list, name) ==
  LET tokens == NetTokens(list, N("cache-control"))
      Is(token) == LET at == WebFirstOf(token, {61}, 1) IN WebLower(MimeTrim(SubSeq(token, 1, at - 1))) = name
      found == IF tokens = Absent THEN <<>> ELSE SelectSeq(tokens, Is)
  IN IF found = <<>> THEN Absent ELSE SelectSeq(MimeTrim(WebFrom(found[1], WebFirstOf(found[1], {61}, 1) + 1)), LAMBDA c : c # 34)
NetHasDirective(list, name) == NetDirective(list, name) # Absent
\* A number of seconds (§1.2.2), which is 0 for a text that is none.
NetSeconds(units) == LET digits == WebDigitsOf(units) IN CASE units = <<>> -> 0 [] Len(units) > 9 -> 999999999 [] digits < 0 -> 0 [] OTHER -> digits
NetSecondsOf(ms) == NumToInt(MathMin2(MathMax2(MathFloor(NumDivide(ms, NumFromInt(1000))), PosZero), NumFromInt(999999999)))
NetDate(list, name) == LET value == FetchGet(list, name) IN IF value = Absent THEN Absent ELSE WebCookieDate(value)
NetCameAt(s, entry) == NumSubtract(WebNowOf(s), NumFromInt(WebState(s).time - entry.at))
\* The age of a response in seconds (§4.2.3), whose way here took no time.
NetAge(s, entry) ==
  LET given == FetchGet(entry.response.list, N("age"))
      date == IF WebState(s).timeOrigin = Absent THEN Absent ELSE NetDate(entry.response.list, N("date"))
      apparent == IF date = Absent THEN 0 ELSE NetSecondsOf(NumSubtract(NetCameAt(s, entry), date))
  IN IntegerMax(IF given = Absent THEN 0 ELSE NetSeconds(given), apparent) + ((WebState(s).time - entry.at) \div 1000)
\* How long a response is fresh, in seconds (§4.2.1), with a tenth of the time since its last change as the heuristic (§4.2.2).
NetLifetime(s, entry) ==
  LET list == entry.response.list
      age == NetDirective(list, N("max-age"))
      expires == NetDate(list, N("expires"))
      date == NetDate(list, N("date"))
      changed == NetDate(list, N("last-modified"))
      isGuessed == entry.response.status \in NetGuessable \/ NetHasDirective(list, N("public"))
      hasClock == WebState(s).timeOrigin # Absent
  IN CASE age # Absent -> NetSeconds(age)
       [] FetchHas(list, N("expires")) ->
            IF expires = Absent THEN 0 ELSE IF ~hasClock THEN IF WebIsExpired(s, expires) THEN 0 ELSE 999999999
            ELSE NetSecondsOf(NumSubtract(expires, IF date = Absent THEN NetCameAt(s, entry) ELSE date))
       [] changed # Absent /\ isGuessed /\ hasClock -> NetSecondsOf(NumDivide(NumSubtract(NetCameAt(s, entry), changed), NumFromInt(10)))
       [] OTHER -> 0
NetGuessable == {200, 203, 204, 300, 301, 308, 404, 405, 410, 414, 501}
\* What a request may do with a stored response (§4.2.4 and §5.2.1): "use" it, "refresh" it after use (RFC 5861 §3), or "ask" for it. A request
\* with max-age=0 always asks, since Fetch's mode no-cache sends it to have the response validated.
NetReuse(s, list, entry) ==
  LET own == entry.response.list
      age == NetAge(s, entry)
      left == NetLifetime(s, entry) - age
      most == NetDirective(list, N("max-age"))
      least == NetDirective(list, N("min-fresh"))
      stale == NetDirective(list, N("max-stale"))
      extra == NetDirective(own, N("stale-while-revalidate"))
  IN CASE NetHasDirective(own, N("no-cache")) \/ NetHasDirective(list, N("no-cache")) -> "ask"
       [] most # Absent /\ (IF most = Absent THEN FALSE ELSE NetSeconds(most) = 0 \/ age > NetSeconds(most)) -> "ask"
       [] left > 0 -> IF least = Absent THEN "use" ELSE IF left >= NetSeconds(least) THEN "use" ELSE "ask"
       [] stale # Absent /\ ~NetHasDirective(own, N("must-revalidate")) /\ (IF stale \in {Absent, <<>>} THEN TRUE ELSE 0 - left <= NetSeconds(stale)) -> "use"
       [] extra # Absent -> IF 0 - left < NetSeconds(extra) THEN "refresh" ELSE "ask"
       [] OTHER -> "ask"
NetStored(s, q) ==
  LET site == NetSite(s, q)
      found == SelectSeq(WebState(s).cached, LAMBDA x : x.url = NetCacheUrl(q) /\ x.site = site /\ \A i \in DOMAIN x.names : FetchGet(q.list, x.names[i][1]) = x.names[i][2])
  IN IF found = <<>> \/ NetHasDirective(q.list, N("no-store")) THEN Absent ELSE found[Len(found)]
\* The part of a stored response that a request's Range names (RFC 9110 §14.2), or Absent for one that only the server can give.
NetPart(response, range) ==
  LET size == IF response.bytes = Absent THEN 0 ELSE Len(response.bytes)
      from == IF range[1] = Absent THEN IntegerMax(size - range[2], 0) ELSE range[1]
      to == IF range[1] = Absent \/ range[2] = Absent THEN size - 1 ELSE IntegerMin(range[2], size - 1)
      place == N("bytes ") \o IntUnits(from) \o <<45>> \o IntUnits(to) \o <<47>> \o IntUnits(size)
  IN IF range = Absent \/ response.status # 200 \/ FetchHas(response.list, N("content-encoding")) THEN Absent ELSE IF from > to THEN Absent
     ELSE [response EXCEPT !.status = 206, !.text = N("Partial Content"), !.bytes = SubSeq(@, from + 1, to + 1),
                           !.list = FetchPut(FetchPut(@, N("Content-Range"), place), N("Content-Length"), IntUnits(to - from + 1))]
\* A stored response with the header fields of the 304 that validated it (§3.2).
NetFreshened(response, list) ==
  LET Put(acc, x) == IF WebLower(x[1]) \in {N("content-length"), N("content-encoding"), N("content-range")} THEN acc ELSE FetchPut(acc, x[1], x[2]) IN
  [response EXCEPT !.list = WebFold(Put, @, list)]
\* Stores a response (§3) and drops what a change makes invalid (§4.4).
NetStore(s, q, mode, response) ==
  LET list == response.list
      vary == LET tokens == NetTokens(list, N("vary")) IN IF tokens = Absent THEN <<>> ELSE [i \in DOMAIN tokens |-> WebLower(tokens[i])]
      entry == [site |-> NetSite(s, q), partition |-> WipePartition(s, q), url |-> NetCacheUrl(q), names |-> [i \in DOMAIN vary |-> <<vary[i], FetchGet(q.list, vary[i])>>], response |-> [response EXCEPT !.delay = 0], at |-> WebState(s).time]
      Place(name) == LET value == FetchGet(list, name) IN IF value = Absent THEN Absent ELSE LET read == WebParseUrl(value, NetUrl(q)) IN IF read.ok THEN [read.url EXCEPT !.fragment = Empty] ELSE Absent
      isTimed == NetHasDirective(list, N("max-age")) \/ FetchHas(list, N("expires"))
      \* A POST's response stands for a later GET only if it says so (RFC 9110 §9.3.3).
      isGet == q.method = N("GET") \/ (q.method \in {N("POST"), N("PATCH")} /\ response.status = 200 /\ isTimed /\ Place(N("content-location")) = entry.url)
      isKept == /\ isGet /\ ~FetchHas(q.list, N("range")) /\ mode # N("no-store") /\ response.rest = Absent /\ <<42>> \notin Range(vary)
                /\ ~NetHasDirective(list, N("no-store")) /\ ~NetHasDirective(q.list, N("no-store"))
                /\ response.status \notin {206, 304}
                /\ response.status \in NetGuessable \/ isTimed \/ NetHasDirective(list, N("public")) \/ NetHasDirective(list, N("private"))
      isChange == q.method \notin {N("GET"), N("HEAD"), N("OPTIONS")} /\ response.status \in 200..399
      gone == {entry.url} \cup {place \in {Place(N("location")), Place(N("content-location"))} : place # Absent /\ (IF place = Absent THEN FALSE ELSE NetIsSame(place, entry.url))}
      left == IF isChange THEN SelectSeq(WebState(s).cached, LAMBDA x : x.url \notin gone) ELSE WebState(s).cached
      others == SelectSeq(left, LAMBDA x : x.site # entry.site \/ x.url # entry.url \/ x.names # entry.names)
  IN IF isKept THEN SetWebState(s, [cached |-> Append(others, entry)]) ELSE IF isChange THEN SetWebState(s, [cached |-> left]) ELSE s
