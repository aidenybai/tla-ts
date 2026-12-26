
\* Clear Site Data (https://w3c.github.io/webappsec-clear-site-data), whose header a response from the network has.
WipeTypes(list) ==
  LET value == FetchGet(list, N("clear-site-data"))
      parts == IF value = Absent THEN <<>> ELSE SelectSeq(FetchSplit(value, 1, 1, <<>>), LAMBDA x : x # <<>>)
      isRight == \A i \in DOMAIN parts : Len(parts[i]) > 1 /\ parts[i][1] = 34 /\ parts[i][Len(parts[i])] = 34
  IN IF isRight THEN {SubSeq(parts[i], 2, Len(parts[i]) - 1) : i \in DOMAIN parts} ELSE {}
WipeIsNear(s, id, url) ==
  LET container == WebPageAt(s, id).container IN
  WebSameSite(url, NavOriginAt(s, id)) /\ (IF container = Null THEN TRUE ELSE WipeIsNear(s, WebPageOfNode(s, container), url))
\* What sets the storage that a request's URL has where the request comes from apart from the storage that its own pages have.
WipePartition(s, q) ==
  LET url == NetUrl(q)
      page == WebPage(s)
      isFrame == q.mode = N("navigate") /\ page.container # Null
      from == IF isFrame THEN WebPageOfNode(s, page.container) ELSE s.realmId
      top == <<32>> \o StorageSite(NavOriginAt(s, StorageTop(s, from)))
  IN CASE q.mode = N("navigate") /\ ~isFrame -> <<>>
       [] page.worker # Absent -> IF page.worker.partition # <<>> THEN page.worker.partition ELSE IF WebSameSite(url, WebOriginUrl(s)) THEN <<>> ELSE top
       [] page.nonce # <<>> -> page.nonce
       [] OTHER -> IF WipeIsNear(s, from, url) THEN <<>> ELSE top
WipeCache(s, host, partition) ==
  SetWebState(s, [cached |-> SelectSeq(WebState(s).cached, LAMBDA x : WebUrlPart(x.url.host) # host \/ x.partition # partition)])
WipeCookies(s, host) ==
  LET domain == StorageDomain(host)
      IsIn(cookie) == cookie.nonce = SealNonce(s) /\ WebHostWithin(cookie.host, domain)
      cookies == WebState(s).cookies
      left == SetWebState(s, [cookies |-> SelectSeq(cookies, LAMBDA x : ~IsIn(x)),
                              logins |-> SelectSeq(WebState(s).logins, LAMBDA x : ~WebHostWithin(WebUrlPart(WebParseUrl(x.space, Empty).url.host), domain))])
  IN WebFold(LAMBDA t, cookie : CookieChanged(t, cookie, TRUE), left, SelectSeq(cookies, IsIn))
WipeStorage(s, key) ==
  LET areas == WebState(s).areas
      shelf == BucketShelf(s, key)
      origins == {IdbOriginOf(<<key, id>>) : id \in {0} \cup Range(shelf)}
      databases == {one \in DOMAIN IdbState(s).databases : one[1] \in origins}
      s1 == SetWebState(s, [areas |-> [area \in {one \in DOMAIN areas : one.origin # key} |-> areas[area]]])
      s2 == WebFold(LAMBDA t, database : IdbQueue(t, database, [kind |-> "delete", version |-> Absent]).s, s1, StorageList(databases))
      s3 == WebFold(LAMBDA t, id : BucketDrop(t, key, id), BucketEmpty(s2, <<key, 0>>), shelf)
  IN WebServeWiped(s3, key)
\* Reloads the pages of an origin, whose scripts can't bring back meanwhile what is cleared. A response doesn't reload the page that it is for.
WipePages(s, q, url) ==
  LET Is(id) == LET page == WebPageAt(s, id) IN IF page.isClosed \/ page.worker # Absent \/ (q.mode = N("navigate") /\ id = s.realmId) THEN FALSE ELSE NavSameOrigin(NavOriginAt(s, id), url)
      ids == SelectSeq([id \in 1..Len(s.realms) |-> id], Is)
      Reload(t, id) == IF WebPageAt(t, id).isClosed THEN t ELSE WebInPage(SetWebPageAt(t, id, [flags |-> NavFlagsAll]), id, LAMBDA u : [s |-> NavReload(u)]).s
  IN WebFold(Reload, s, ids)
WipeSite(s, q, list) ==
  LET types == WipeTypes(list)
      url == NetUrl(q)
      host == WebUrlPart(url.host)
      partition == WipePartition(s, q)
      key == WebUrlOrigin(url) \o partition
      HasType(type) == \E known \in types : known \in {type, <<42>>}
      named == {id \in Range(BucketShelf(s, key)) : N("storage:") \o WebState(s).buckets[id].name \in types}
      s1 == IF HasType(N("cache")) THEN WipeCache(s, host, partition) ELSE s
      s2 == IF HasType(N("cookies")) THEN WipeCookies(s1, host) ELSE s1
      s3 == IF HasType(N("storage")) THEN WipeStorage(s2, key) ELSE WebFold(LAMBDA t, id : BucketDrop(t, key, id), s2, StorageList(named))
  IN IF types = {} \/ ~NetIsSafeOrigin(url) THEN s ELSE IF HasType(N("executionContexts")) THEN WipePages(s3, q, url) ELSE s3
