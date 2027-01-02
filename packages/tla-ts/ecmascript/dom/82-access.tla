\* The Storage Access API, and its extension to storage other than cookies. The host has no settings of its own for a site. The agent's
\* isGuarded tells whether the browser keeps cookies from the pages of other sites, which a page's hasAccess lifts.
AccessFeature == N("storage-access")
\* Whether a page's scripts get no cookies.
AccessIsShut(s) == WebState(s).isGuarded /\ ~WebPage(s).hasAccess /\ NetIsAway(s, s.realmId, WebOriginUrl(s))
\* Whether a page's access holds for a request that it makes (§3.1). The page that makes a worker asks for its script.
AccessIsOpen(s, q) ==
  LET outside == WebPage(s).outside
      asker == WebFieldOr(q, "asker", 0)
      id == IF outside # 0 THEN outside ELSE IF asker # 0 THEN asker ELSE WebFieldOr(q, "client", s.realmId)
      origin == IF asker # 0 THEN NavOriginAt(s, id) ELSE q.origin
      urls == NetPastUrls(q)
      at == WebFieldOr(q, "openedAt", 0)
  IN IF id = 0 THEN FALSE ELSE IF at # 0 /\ (\A i \in at..Len(q.urls) : NavSameOrigin(q.urls[at], q.urls[i])) THEN TRUE ELSE WebPageAt(s, id).hasAccess /\ (\A i \in DOMAIN urls : NavSameOrigin(origin, urls[i])) /\ PolicyAllows(s, id, AccessFeature)
\* The Storage Access Headers (https://privacycg.github.io/storage-access-headers/). What a request tells of its access, or Absent.
AccessStatus(s, q) ==
  LET asker == WebFieldOr(q, "asker", 0)
      outside == WebPage(s).outside
      id == IF outside # 0 THEN outside ELSE IF asker # 0 THEN asker ELSE WebFieldOr(q, "client", s.realmId)
      top == StorageSite(NavOriginAt(s, WebTopPage(s, id)))
      site == StorageSite(NetUrl(q))
      isGiven == site = top \/ \E i \in DOMAIN WebState(s).grants : WebState(s).grants[i] = <<top \o <<32>> \o site, AccessFeature, N("granted")>>
      isOpen == AccessIsOpen(s, q)
  IN CASE q.credentials # N("include") \/ WebFieldOr(q, "isAgents", FALSE) \/ id = 0 -> Absent
       [] NetSiteMode(s, q) \in {"strict", "lax", "top"} -> Absent
       [] isOpen \/ ~PolicyAllows(s, id, AccessFeature) -> IF isOpen /\ isGiven THEN N("active") ELSE N("none")
       [] OTHER -> IF isGiven THEN N("inactive") ELSE N("none")
\* What a response asks for as [word, member], if the request's access is one of the given ones, or Absent.
AccessAsked(r, states) ==
  LET sent == FetchGet(r.list, N("activate-storage-access"))
      members == IF sent = Absent THEN Absent ELSE FieldList(sent)
  IN IF WebFieldOr(r, "access", Absent) \notin states \/ sent = Absent \/ members = Absent THEN Absent
     ELSE IF Len(members) # 1 THEN Absent ELSE IF members[1].kind # "token" THEN Absent ELSE members[1]
AccessIsRetried(q, r) ==
  LET asked == AccessAsked(r, {N("inactive")})
      allowed == IF asked = Absent THEN Absent ELSE FieldParameter(asked, N("allowed-origin"))
  IN IF allowed = Absent THEN FALSE ELSE asked.v = N("retry") /\ <<allowed.kind, allowed.v>> \in {<<"token", <<42>>>>, <<"string", NetOrigin(q)>>}
AccessIsLoaded(r) == LET asked == AccessAsked(r, {N("inactive"), N("active")}) IN IF asked = Absent THEN FALSE ELSE asked.v = N("load")
\* Whether the page that a navigation shows keeps the access of the one that it replaces, which ends across an origin boundary (§3.3 and §5).
AccessIsKept(s, task, there, urls) ==
  /\ s.realmId = (IF task.how.asker # 0 THEN task.how.asker ELSE WebFieldOr(task.how.from, "client", 0)) /\ WebPage(s).hasAccess
  /\ NavSameOrigin(task.url, there) /\ NavSameOrigin(WebOriginUrl(s), there)
  /\ \A i \in DOMAIN urls : NavSameOrigin(task.url, urls[i])
\* The sites of the page at the top and of a page, which are the key of the permission (§4).
AccessKey(s, id) == StorageSite(NavOriginAt(s, WebTopPage(s, id))) \o <<32>> \o StorageSite(NavOriginAt(s, id))
AccessIsOpaque(s, id) == NavOriginAt(s, id).scheme = N("opaque") \/ NavOriginAt(s, WebTopPage(s, id)).scheme = N("opaque")
\* Whether the user signed in to a site with a provider of the page's (§3).
AccessIsLinked(s) ==
  LET top == NavOriginAt(s, WebTopPage(s, s.realmId))
      linked == WebState(s).brokers.linked
      Site(units) == StorageSite(WebParseUrl(units, Empty).url)
  IN /\ PolicyAllows(s, s.realmId, N("identity-credentials-get")) /\ WebWriteOrigin(top) \notin Range(WebState(s).vault.silenced)
     /\ \E i \in DOMAIN linked : Site(linked[i][2]) = StorageSite(top) /\ Site(linked[i][3]) = StorageSite(WebOriginUrl(s))
AccessHas(s) ==
  LET id == s.realmId
      isGiven == StorageSite(WebOriginUrl(s)) = StorageSite(NavOriginAt(s, WebTopPage(s, id))) \/ PermissionAt(s, id, AccessFeature) = N("granted")
  IN IF AccessIsOpaque(s, id) \/ ~WebIsSecure(s) \/ WebPage(s).nonce # <<>> THEN FALSE ELSE ~NetIsAway(s, id, WebOriginUrl(s)) \/ (isGiven /\ WebPage(s).hasAccess)
\* Whether one of a page's handles gives it some kind of storage.
AccessLends(s, handle, names) == (names \cup {"all"}) \cap O(s, handle).slots.types # {}
\* Whether the current page may use a blob URL, which belongs to the storage of the page that made it (File API §8.3.3).
AccessBlob(s, entry) ==
  LET lent == WebPage(s).lent IN
  NavSameOrigin(NavOriginAt(s, entry.page), WebOriginUrl(s)) /\
  \/ entry.partition = StoragePartition(s)
  \/ (entry.partition = <<>> /\ \E i \in DOMAIN lent : AccessLends(s, lent[i], {"createObjectURL", "revokeObjectURL"}))
Document_hasStorageAccess(s, this, a) ==
  IF ~WebIsActive(s, this) THEN WebRejectedWith(s, "InvalidStateError") ELSE DeviceAnswer(s, Bool(WebInPage(s, WebPageOf(s, this), LAMBDA t : [s |-> t, v |-> AccessHas(t)]).v))
Document_hasUnpartitionedCookieAccess(s, this, a) == Document_hasStorageAccess(s, this, a)
\* Asks for access. The user turns down a page that has no grant.
AccessAsk(s, types) ==
  LET id == s.realmId
      state == PermissionAt(s, id, AccessFeature)
      isNear == StorageSite(WebOriginUrl(s)) = StorageSite(NavOriginAt(s, WebTopPage(s, id)))
      isBarred == ~WebIsSecure(s) \/ ~PolicyAllows(s, id, AccessFeature) \/ AccessIsOpaque(s, id) \/ "access" \in WebPage(s).flags \/ WebPage(s).nonce # <<>>
      promise == StreamNewPromise(s)
      task == [kind |-> "device", step |-> "access", promise |-> promise.v, types |-> types, isGiven |-> isNear \/ state = N("granted") \/ (state = N("prompt") /\ AccessIsLinked(s))]
  IN IF isBarred THEN WebRejectedWith(s, "NotAllowedError") ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), task).s, promise.v)
AccessGot(s, task) ==
  LET opened == IF {"all", "cookies"} \cap task.types = {} THEN s ELSE NoteWebPage(s, [hasAccess |-> TRUE])
      handle == WebAlloc(opened, "StorageAccessHandle", [types |-> task.types, isWhole |-> TRUE, page |-> s.realmId])
      error == WebException(UserConsume(s, s.realmId), "NotAllowedError", WebExceptionNames["NotAllowedError"])
  IN IF ~task.isGiven THEN StreamReject(error.s, task.promise, error.v) ELSE IF "none" \in task.types THEN StreamResolve(opened, task.promise, Undefined) 
     ELSE StreamResolve(NoteWebPage(handle.s, [lent |-> Append(WebPage(s).lent, handle.v)]), task.promise, handle.v)
Document_requestStorageAccess(s, this, a) ==
  LET types == IF a[1] = Absent THEN {"none", "cookies"} ELSE IF a[1] = Null THEN {} ELSE {name \in DOMAIN a[1] : a[1][name] = True}
  IN IF ~WebIsActive(s, this) \/ types = {} THEN WebRejectedWith(s, "InvalidStateError") ELSE WebInPage(s, WebPageOf(s, this), LAMBDA t : AccessAsk(t, types))
