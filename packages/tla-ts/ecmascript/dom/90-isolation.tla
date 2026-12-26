\* Cross-origin isolation (HTML §7.1.3 and §7.1.4). A page's embedder is its embedder policy, [value, group, noted, notedGroup], where noted and
\* notedGroup come from the header that only reports. Its severing is the opener policy of a top-level page, in the same form. The agent's sealed
\* are the browsing context groups that have an isolation mode, and isSealed says whether a worker's agent cluster has one.
SealTight == {N("require-corp"), N("credentialless")}
\* An item of a structured field (Structured Fields §4.2.3) that is a token, as [value, group], with group its report-to parameter.
SealBare == PolicyWordUnits \cup {47, 58, 61, 63, 64}
SealTextEnd(units, i) ==
  IF i > Len(units) THEN 0 ELSE IF units[i] = 34 THEN i ELSE IF units[i] \notin 32..126 THEN 0
  ELSE IF units[i] # 92 THEN SealTextEnd(units, i + 1) ELSE IF i = Len(units) THEN 0 ELSE IF units[i + 1] \in {34, 92} THEN SealTextEnd(units, i + 2) ELSE 0
SealParameters(units, i, value, group) ==
  LET from == WebSkip(units, i + 1, {32})
      end == WebSkip(units, from, 97..122 \cup 48..57 \cup {42, 45, 46, 95})
      hasValue == IF end < Len(units) THEN units[end] = 61 ELSE FALSE
      isText == IF hasValue THEN units[end + 1] = 34 ELSE FALSE
      stop == IF isText THEN SealTextEnd(units, end + 2) ELSE WebSkip(units, end + 1, SealBare)
      isGroup == SubSeq(units, from, end - 1) = N("report-to")
  IN IF i > Len(units) THEN [value |-> value, group |-> group]
     ELSE IF units[i] # 59 \/ from > Len(units) THEN Absent
     ELSE IF units[from] \notin 97..122 \cup {42} THEN Absent
     ELSE IF ~hasValue THEN IF end = Len(units) /\ units[end] = 61 THEN Absent ELSE SealParameters(units, end, value, IF isGroup THEN Absent ELSE group)
     ELSE IF isText THEN IF stop = 0 THEN Absent ELSE SealParameters(units, stop + 1, value, IF isGroup THEN SubSeq(units, end + 2, stop - 1) ELSE group)
     ELSE IF stop = end + 1 THEN Absent ELSE SealParameters(units, stop, value, IF isGroup THEN Absent ELSE group)
SealItem(list, name) ==
  LET given == FetchGet(list, name)
      IsKept(i) == given[i] \notin {9, 32}
      kept == IF given = Absent THEN {} ELSE {i \in DOMAIN given : IsKept(i)}
      units == IF kept = {} THEN <<>> ELSE SubSeq(given, CHOOSE i \in kept : \A j \in kept : i <= j, CHOOSE i \in kept : \A j \in kept : i >= j)
      end == WebSkip(units, 1, PolicyWordUnits \cup {47, 58})
  IN IF units = <<>> THEN Absent ELSE IF units[1] \notin WebAsciiAlpha \cup {42} THEN Absent ELSE SealParameters(units, end, SubSeq(units, 1, end - 1), Absent)
\* The embedder policy of a response (§7.1.4.1).
SealEmbedder(list, isSecure) ==
  LET one == SealItem(list, N("cross-origin-embedder-policy"))
      noted == SealItem(list, N("cross-origin-embedder-policy-report-only"))
      Of(item) == IF ~isSecure \/ item = Absent THEN [value |-> SealNone.value, group |-> Absent] ELSE IF item.value \notin SealTight THEN [value |-> SealNone.value, group |-> Absent] ELSE item
  IN [value |-> Of(one).value, group |-> Of(one).group, noted |-> Of(noted).value, notedGroup |-> Of(noted).group]
\* The opener policy of a response (§7.1.3.1).
SealOpener(list, isSecure) ==
  LET one == SealItem(list, N("cross-origin-opener-policy"))
      noted == SealItem(list, N("cross-origin-opener-policy-report-only"))
      embedder == SealEmbedder(list, isSecure)
      isTight == embedder.value \in SealTight
      Of(item, known, isPlus) ==
        IF ~isSecure \/ item = Absent THEN [value |-> SealNone.value, group |-> Absent]
        ELSE [item EXCEPT !.value = IF @ \notin known THEN SealNone.value ELSE IF @ = N("same-origin") /\ isPlus THEN SealPlus ELSE @]
      first == Of(one, {N("same-origin"), N("same-origin-allow-popups"), N("noopener-allow-popups")}, isTight)
      second == Of(noted, {N("same-origin"), N("same-origin-allow-popups")}, isTight \/ embedder.noted \in SealTight)
  IN [value |-> first.value, group |-> first.group, noted |-> second.value, notedGroup |-> second.group]
SealPlus == N("same-origin-plus-COEP")
\* Whether a navigation leaves its browsing context group (§7.1.3.2). A side is [value, origin].
SealFits(one, other) == IF one.value = SealNone.value \/ other.value = SealNone.value THEN one.value = other.value ELSE one.value = other.value /\ NavSameOrigin(one.origin, other.origin)
SealSwitches(isInitial, response, active) ==
  CASE isInitial /\ response.value = N("noopener-allow-popups") -> TRUE
    [] isInitial /\ active.value \in {N("same-origin-allow-popups"), N("noopener-allow-popups")} /\ response.value = SealNone.value -> FALSE
    [] OTHER -> ~SealFits(active, response)
SealWouldSwitch(isInitial, to, response, from, active) ==
  LET Switches(value, other) == SealSwitches(isInitial, [value |-> value, origin |-> to], [value |-> other, origin |-> from]) IN
  Switches(response.noted, active.noted) /\ (Switches(response.value, active.noted) \/ Switches(response.noted, active.value))
SealIsTop(s, id) == LET page == WebPageAt(s, id) IN page.worker = Absent /\ page.container = Null /\ page.porter = Null /\ ~page.isDocked /\ page.portalled = "none"
SealCrowd(s, group) == Cardinality({id \in 1..Len(s.realms) : LET page == WebPageAt(s, id) IN ~page.isClosed /\ page.group = group /\ SealIsTop(s, id)})
\* A URL as a report shows it (§7.1.3.3).
SealShown(url) == WebWriteUrlWithout([url EXCEPT !.username = <<>>, !.password = <<>>])
\* Sends a report about an opener policy to an endpoint of the policy's own document (§7.1.3.3). No observer sees these.
SealTell(s, tale, group, members) ==
  LET report == [type |-> N("coop"), group |-> group, url |-> SealShown(tale.url), members |-> members, at |-> WebState(s).time]
  IN IF group = Absent THEN s ELSE ReportSend(s, <<report>>, tale.endpoints, group, tale.origin)
\* Takes a response of a navigation, [url, list], into what the ones before it gave (§7.1.3.2): isSwitched, isNoted, url, origin, endpoints,
\* policy and isSource. The boxed says whether the response is in a sandbox with an origin of its own.
SealStep(s, given, hop, referrer, isBoxed) ==
  LET page == WebPage(s)
      origin == IF isBoxed THEN NavOpaque(0) ELSE hop.url
      policy == SealOpener(hop.list, NetIsSafeOrigin(hop.url))
      isSwitched == SealSwitches(page.isInitial, [value |-> policy.value, origin |-> origin], [value |-> given.policy.value, origin |-> given.origin])
      isNoted == SealWouldSwitch(page.isInitial, origin, policy, given.origin, given.policy)
      isCrowded == SealCrowd(s, page.group) > 1
      Shown(url, isShown) == IF isShown THEN Str(SealShown(url)) ELSE Null
      isNear == NavSameOrigin(given.origin, origin)
      to == [url |-> hop.url, origin |-> origin, endpoints |-> ReportEndpoints(hop.list, hop.url)]
      Tell(t, word, value, group, old, oldGroup) ==
        LET s1 == SealTell(t, to, group, <<<<SV("disposition"), Str(word)>>, <<SV("effectivePolicy"), Str(value)>>, <<SV("previousResponseURL"), Shown(given.url, isNear)>>, <<SV("referrer"), Str(referrer)>>, <<SV("type"), SV("navigation-to-response")>>>>)
        IN SealTell(s1, given, oldGroup, <<<<SV("disposition"), Str(word)>>, <<SV("effectivePolicy"), Str(old)>>, <<SV("nextResponseURL"), Shown(hop.url, isNear \/ given.isSource)>>, <<SV("type"), SV("navigation-from-response")>>>>)
      told == IF isCrowded /\ isSwitched THEN Tell(s, N("enforce"), policy.value, policy.group, given.policy.value, given.policy.group) ELSE s
      noted == IF isCrowded /\ isNoted THEN Tell(told, N("reporting"), policy.noted, policy.notedGroup, given.policy.noted, given.policy.notedGroup) ELSE told
  IN [s |-> noted, v |-> to @@ [isSwitched |-> given.isSwitched \/ isSwitched, isNoted |-> given.isNoted \/ isNoted, policy |-> policy, isSource |-> TRUE]]
\* What a navigation of the current page, which is a top-level one, does to its group.
SealEnforce(s, task, last, flags) ==
  LET page == WebPage(s)
      \* The first document of a popup has its opener's policy, so its reports go to the opener's endpoints.
      maker == IF page.isInitial /\ page.opener # Null THEN WebPageOf(s, page.opener) ELSE 0
      start == [isSwitched |-> FALSE, isNoted |-> FALSE, url |-> WebDocumentUrl(s, page.document), origin |-> WebOriginUrl(s), endpoints |-> IF maker = 0 THEN page.endpoints ELSE WebPageAt(s, WebTopPage(s, maker)).endpoints, policy |-> page.severing, isSource |-> NavSameOrigin(WebOriginUrl(s), task.how.from.origin)]
      hops == Append(WebFieldOr(task.r, "hops", <<>>), last)
      begun == IF page.isInitial /\ page.initial = Absent THEN SetWebPage(s, [initial |-> hops[1].url]) ELSE s
  IN WebFold(LAMBDA acc, hop : SealStep(acc.s, acc.v, hop, WebFieldOr(task.r, "referrer", <<>>), "origin" \in flags), [s |-> begun, v |-> start], hops)
\* A page's shadow is the group that it would be in if the policies that only report were enforced, its initial the first URL that it went to,
\* and its maker the origin that opened it.
SealShadowed(s, enforced) == IF ~enforced.isNoted THEN s ELSE LET id == WebNextId(s) IN SetWebPage(id.s, [shadow |-> id.v])
\* Reports a use of another page's Window that such a policy would have cut off (§7.1.3.3).
SealAccessed(s, id, k) ==
  LET here == s.realmId
      top == WebTopPage(s, here)
      far == WebTopPage(s, id)
      isSame == WebPageAt(s, top).shadow = WebPageAt(s, far).shadow
      IsOwn(page) == \A one \in Range(UserPagesAbove(s, page)) : NavSameOrigin(NavOriginAt(s, one), NavOriginAt(s, WebTopPage(s, page)))
      Opens(page, other) == LET opener == WebPageAt(s, WebTopPage(s, other)).opener IN IF opener = Null THEN FALSE ELSE WebPageOf(s, opener) \in Range(UserPagesAbove(s, page))
      kind == IF Opens(id, here) THEN "openee" ELSE IF Opens(here, id) THEN "opener" ELSE "none"
      UrlAt(page) == WebDocumentUrl(s, WebPageAt(s, page).document)
      script == WebState(s).script
      place == WebCalledAt(s)
      places == <<<<SV("sourceFile"), Str(CspStrippedUnits(IF script.url = Absent THEN WebWriteUrl(WebPageUrl(s)) ELSE script.url))>>>>
                \o (IF place = <<>> THEN <<>> ELSE <<<<SV("lineNumber"), Num(NumFromInt(place[3]))>>, <<SV("columnNumber"), Num(NumFromInt(place[4]))>>>>)
      Tell(t, one, other, isOpener, isOpenee, more, endpoints) ==
        LET policy == WebPageAt(s, WebTopPage(s, one)).severing
            origin == NavOriginAt(s, one)
            Shown(url, from) == IF from = Absent THEN Null ELSE IF NavSameOrigin(origin, from) THEN Str(SealShown(url)) ELSE Null
            begun == WebPageAt(s, WebTopPage(s, other))
            subject == CASE isOpener -> <<<<SV("openedWindowURL"), Shown(UrlAt(other), NavOriginAt(s, other))>>, <<SV("openedWindowInitialURL"), IF begun.initial = Absent THEN Null ELSE Shown(begun.initial, begun.maker)>>>>
                         [] isOpenee -> <<<<SV("openerURL"), Shown(UrlAt(other), NavOriginAt(s, other))>>, <<SV("referrer"), Str(WebSlotOr(s, WebPageAt(s, WebTopPage(s, one)).document, "referrer", <<>>))>>>>
                         [] OTHER -> <<<<SV("otherURL"), Shown(UrlAt(other), NavOriginAt(s, other))>>>>
        IN SealTell(t, [url |-> UrlAt(one), origin |-> origin, endpoints |-> endpoints], policy.notedGroup,
                    <<<<SV("disposition"), SV("reporting")>>, <<SV("effectivePolicy"), Str(policy.noted)>>, <<SV("property"), k>>>> \o subject \o more \o <<<<SV("type"), SV("access-to-opener")>>>>)
      told == Tell(s, here, id, kind = "opener", kind = "openee", places, WebPage(s).endpoints)
  IN IF id = 0 \/ WebPage(s).worker # Absent THEN s ELSE IF WebPageAt(s, id).isClosed \/ WebPage(s).isClosed \/ isSame THEN s
     ELSE IF ~(k \in Range(NavOpenNames(TRUE)) \/ IsArrayIndex(k)) \/ ~IsOwn(here) \/ ~IsOwn(id) THEN s
     ELSE Tell(told, id, here, kind = "openee", kind = "opener", <<>>, WebPageAt(s, far).endpoints)
\* The opener policy of the first document of a page that the current one opens (§7.3.2.1).
SealInitial(s, opener) ==
  LET top == WebTopPage(s, s.realmId) IN IF opener = Null THEN SealNone ELSE IF NavSameOrigin(WebOriginUrl(s), NavOriginAt(s, top)) THEN WebPageAt(s, top).severing ELSE SealNone
\* Whether a page that the current one opens has no opener whatever it asks for (§7.3.1.7).
SealCuts(s) ==
  LET top == WebTopPage(s, s.realmId) IN WebPageAt(s, top).severing.value \in {N("same-origin"), SealPlus} /\ ~NavSameOrigin(WebOriginUrl(s), NavOriginAt(s, top))

\* The isolation mode of a page's agent cluster, which none gives its global object SharedArrayBuffer without (§8.1.2).
SealMode(s, id) == LET page == WebPageAt(s, id) IN IF page.worker # Absent THEN page.isSealed ELSE page.group \in WebState(s).sealed
SealBuffers(s) ==
  LET global == Intrinsic(s, "GlobalObject") IN IF SealMode(s, s.realmId) THEN s ELSE SetO(s, global, DropProp(O(s, global), SV("SharedArrayBuffer")))
\* What an isolated realm alone has of its interfaces, which its page's policies decide.
SealGated(s) == IF WebPage(s).worker # Absent /\ ~SealIsMeasured(s) THEN s ELSE IF SealIsIsolated(s) \/ "WebPerformancePrototype" \notin DOMAIN s.realms[s.realmId].intrinsics THEN s ELSE WebHideNames(s, <<<<"WebPerformancePrototype", {SV("measureUserAgentSpecificMemory")}>>>>)
SealIsMeasured(s) == LET worker == WebPage(s).worker IN IF worker = Absent THEN TRUE ELSE worker.kind \in {"SharedWorker", "ServiceWorker"}
\* The cross-origin isolated capability.
SealIsIsolated(s) == LET page == WebPage(s) IN IF page.worker # Absent THEN page.isIsolated ELSE SealMode(s, s.realmId) /\ PolicyAllows(s, s.realmId, N("cross-origin-isolated"))
WindowOrWorkerGlobalScope_get_crossOriginIsolated(s, this) == Ok(s, Bool(SealIsIsolated(s)))

\* The cross-origin resource policy check (Fetch §3.7).
SealIsNear(origin, url) == origin.scheme # N("opaque") /\ WebSameSite([origin EXCEPT !.scheme = url.scheme], url) /\ (origin.scheme = N("https") \/ url.scheme # N("https"))
SealLets(value, origin, r, isMoving) ==
  LET policy == FetchGet(r.list, N("cross-origin-resource-policy"))
      url == r.urls[Len(r.urls)]
      isKept == value = N("require-corp") \/ (value = N("credentialless") /\ (isMoving \/ WebFieldOr(r, "isCredentialed", TRUE)))
      known == IF policy \in {N("same-origin"), N("same-site"), N("cross-origin")} THEN policy ELSE IF isKept THEN N("same-origin") ELSE N("cross-origin")
  IN CASE isMoving /\ value = SealNone.value -> TRUE [] known = N("cross-origin") -> TRUE [] known = N("same-origin") -> NavSameOrigin(origin, url) [] OTHER -> SealIsNear(origin, url)
SealReport(s, group, type, url, members) ==
  ReportAdd(s, N("coep"), group, CspStripped(WebPageUrl(s)), <<<<SV("type"), type>>, <<SV("blockedURL"), Str(SealShown(url))>>>> \o members)
\* The check for the current page, as [s, isBlocked].
SealCheck(s, origin, r, destination, isMoving) ==
  LET own == WebPage(s).embedder
      Tell(t, group, word) == SealReport(t, group, SV("corp"), r.urls[1], <<<<SV("destination"), Str(destination)>>, <<SV("disposition"), Str(word)>>>>)
      noted == IF SealLets(own.noted, origin, r, isMoving) THEN s ELSE Tell(s, own.notedGroup, N("reporting"))
  IN CASE ~SealLets(SealNone.value, origin, r, isMoving) -> [s |-> s, isBlocked |-> TRUE]
       [] SealLets(own.value, origin, r, isMoving) -> [s |-> noted, isBlocked |-> FALSE]
       [] OTHER -> [s |-> Tell(noted, own.group, N("enforce")), isBlocked |-> TRUE]
\* Whether a file of the host that the current page asks for has to go through the check, where Absent has no headers.
SealMinds(s, file) ==
  LET own == WebPage(s).embedder IN IF file = Absent THEN FALSE ELSE own.value # SealNone.value \/ own.noted # SealNone.value \/ FetchHas(file.list, N("cross-origin-resource-policy"))
\* Whether the current page's embedder policy lets a request have credentials (Fetch §2.2.5).
SealHasCredentials(s, q) == q.mode # N("no-cors") \/ WebPage(s).embedder.value # N("credentialless") \/ \A i \in DOMAIN q.urls : NetIsSame(q.origin, q.urls[i])
\* Whether a document or a dedicated worker with a policy may be in the current page (§7.1.4.2), as [s, isBlocked].
SealAdmits(s, policy, url, type) ==
  LET own == WebPage(s).embedder
      isTight == policy.value \in SealTight
      Tell(t, group, word) == SealReport(t, group, type, url, <<<<SV("disposition"), Str(word)>>>>)
      noted == IF own.noted \in SealTight /\ ~isTight THEN Tell(s, own.notedGroup, N("reporting")) ELSE s
  IN IF own.value \notin SealTight \/ isTight THEN [s |-> noted, isBlocked |-> FALSE] ELSE [s |-> Tell(noted, own.group, N("enforce")), isBlocked |-> TRUE]
\* Whether the current page, which is in a frame, may show the answer to a navigation, as [s, isBlocked]. A credentialless frame shows any.
SealFramed(s, task, r, there) ==
  LET parent == WebParentPage(s, s.realmId)
      isLocal == ~NetIsHttp(there)
      policy == IF isLocal THEN task.how.from.embedder ELSE SealEmbedder(r.list, NetIsSafeOrigin(there) /\ WebIsSecure(EnterRealm(s, parent)))
      Fetched(t) == IF isLocal THEN [s |-> t, isBlocked |-> FALSE] ELSE SealHops(t, WebOriginUrl(t), WebFieldOr(r, "hops", <<>>), [list |-> r.list, urls |-> r.urls], O(s, WebPage(s).container).slots.local)
      Both(t) == LET first == Fetched(t) IN IF first.isBlocked THEN first ELSE SealAdmits(first.s, policy, r.urls[1], SV("navigation"))
  IN IF WebPage(s).container = Null \/ task.aim.nonce # <<>> THEN [s |-> s, isBlocked |-> FALSE] ELSE WebInPage(s, parent, Both)
\* Every response of a navigation has the check, and the first one that fails ends it.
SealHops(s, origin, hops, last, destination) ==
  LET Of(i) == [list |-> hops[i].list, urls |-> SubSeq(last.urls, 1, i)]
      all == Append([i \in DOMAIN hops |-> Of(i)] \o <<>>, last)
  IN WebFold(LAMBDA acc, r : IF acc.isBlocked THEN acc ELSE SealCheck(acc.s, origin, r, destination, TRUE), [s |-> s, isBlocked |-> FALSE], all)
\* Whether a cache may give the current page the opaque ones of its items (Service Workers §5.4.2), as [s, isBlocked].
SealCached(s, items) ==
  LET opaque == SelectSeq(items, LAMBDA item : item.response.kind = SV("opaque") /\ "inner" \in DOMAIN item.response)
      Check(acc, item) == IF acc.isBlocked THEN acc ELSE SealCheck(acc.s, WebOriginUrl(s), item.response.inner, <<>>, FALSE)
  IN WebFold(Check, [s |-> s, isBlocked |-> FALSE], opaque)
\* A SharedArrayBuffer that a message brought has the block of another, its home, which its typed arrays read and write.
SealHome(s, buffer) == IF "home" \in DOMAIN O(s, buffer).slots THEN O(s, buffer).slots.home ELSE buffer
SealBlock(s, b) == O(s, SealHome(s, b)).slots.data
SealSetBlock(s, b, block) == LET home == SealHome(s, b) IN SetO(s, home, [O(s, home) EXCEPT !.slots.data = block])
SealViewSlots(s, slots, buffer) ==
  IF "home" \in DOMAIN O(s, buffer).slots THEN [[name \in (DOMAIN slots) \cup {"shown"} |-> IF name = "shown" THEN buffer ELSE slots[name]] EXCEPT !.buffer = SealHome(s, buffer)]
  ELSE [slots EXCEPT !.buffer = buffer]
SealSetView(s, ta, buffer, byteLength, byteOffset, arrayLength) ==
  LET o == O(s, ta) IN SetO(s, ta, [o EXCEPT !.slots = [SealViewSlots(s, @, buffer) EXCEPT !.byteLength = byteLength, !.byteOffset = byteOffset, !.arrayLength = arrayLength]])
SealViewed(s, ta) == LET slots == O(s, ta).slots IN IF "shown" \in DOMAIN slots THEN slots.shown ELSE slots.buffer
\* Whether the agent may block (HTML §8.1.2), as those of dedicated and shared workers alone.
SealMayBlock(s) == LET worker == WebPage(s).worker IN IF worker = Absent THEN FALSE ELSE worker.kind \in {"DedicatedWorker", "SharedWorker"}
SealWaiter(s, buffer) == SealHome(s, buffer)
\* Memory measurement (https://wicg.github.io/performance-measure-memory/). It counts 64 octets for each object that the program holds, and what
\* the buffers have, as one share of all the realms that can reach each other.
SealWeight(s) ==
  LET Add(sum, i) == LET o == O(s, Obj(i)) IN IF o.class = "released" THEN sum ELSE sum + 64 + (IF o.class = "arrayBuffer" THEN o.slots.data.size ELSE 0)
  IN WebFold(Add, 0, [i \in 1..s.objs.size |-> i])
\* Where a page's memory shows, as [container, isMixed].
SealToken(s, id) ==
  LET page == WebPageAt(s, id)
      parent == IF page.worker # Absent THEN WebClusterPage(s, id) ELSE WebParentPage(s, id)
      top == NavOriginAt(s, StorageTop(s, id))
  IN IF page.worker # Absent THEN IF parent = id THEN [container |-> Null, isMixed |-> FALSE] ELSE SealToken(s, parent)
     ELSE IF page.container = Null THEN [container |-> Null, isMixed |-> FALSE]
     ELSE IF ~NavSameOrigin(NavOriginAt(s, parent), top) THEN SealToken(s, parent)
     ELSE [container |-> page.container, isMixed |-> ~NavSameOrigin(NavOriginAt(s, id), top)]
SealShare(s, id) ==
  LET token == SealToken(s, id)
      page == WebPageAt(s, id)
      Text(name) == Str(WebAttrOr(s, token.container, name, <<>>))
      holder == WebRecord(s, <<<<SV("id"), Text(N("id"))>>, <<SV("src"), Text(N("src"))>>>>)
      kind == IF page.worker = Absent THEN "Window" ELSE page.worker.kind
      scope == CASE kind = "Window" -> SV("Window") [] kind = "DedicatedWorker" -> SV("DedicatedWorkerGlobalScope") [] kind = "SharedWorker" -> SV("SharedWorkerGlobalScope") [] kind = "ServiceWorker" -> SV("ServiceWorkerGlobalScope") [] OTHER -> SV("WorkletGlobalScope")
      list == <<<<SV("url"), IF token.isMixed THEN SV("cross-origin-url") ELSE Str(WebWriteUrl(WebPageUrl(EnterRealm(s, id))))>>, <<SV("scope"), IF token.isMixed THEN SV("cross-origin-aggregated") ELSE scope>>>>
  IN IF token.container = Null THEN WebRecord(s, list) ELSE WebRecord(holder.s, Append(list, <<SV("container"), holder.v>>))
SealEntry(s, weight, shares, types) ==
  LET first == CreateArrayFromList(s, shares)
      second == CreateArrayFromList(first.s, types)
  IN WebRecord(second.s, <<<<SV("bytes"), IntV(weight)>>, <<SV("attribution"), Val(first)>>, <<SV("types"), Val(second)>>>>)
\* No page is in a fenced frame (https://wicg.github.io/fenced-frame/#window-fence).
Window_get_fence(s, this) == Ok(s, Null)
\* What a page that asked learns, once the host has measured.
SealMeasured(s, promise) ==
  LET page == WebPage(s)
      IsNear(id) == LET other == WebPageAt(s, id) IN IF other.isClosed THEN FALSE ELSE IF page.worker # Absent THEN WebClusterPage(s, id) = s.realmId ELSE WebPageAt(s, WebClusterPage(s, id)).worker = Absent /\ other.group = page.group
      shares == WebFold(LAMBDA acc, id : LET one == SealShare(acc.s, id) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> s, v |-> <<>>], SelectSeq([id \in 1..Len(s.realms) |-> id] \o <<>>, IsNear))
      weight == SealWeight(s)
      whole == SealEntry(shares.s, weight, shares.v, <<SV("JavaScript")>>)
      empty == SealEntry(whole.s, 0, <<>>, <<>>)
      turn == WebRandom(empty.s)
      list == CreateArrayFromList(turn.s, IF NumLess(Val(turn).value, PathHalf) THEN <<empty.v, whole.v>> ELSE <<whole.v, empty.v>>)
      made == WebRecord(list.s, <<<<SV("bytes"), IntV(weight)>>, <<SV("breakdown"), Val(list)>>>>)
  IN StreamResolve(made.s, promise, made.v)
Performance_measureUserAgentSpecificMemory(s, this, a) ==
  LET isAllowed == IF WebPage(s).worker # Absent THEN TRUE ELSE NavSameOrigin(WebOriginUrl(s), NavOriginAt(s, StorageTop(s, s.realmId)))
      promise == StreamNewPromise(s)
  IN IF ~isAllowed THEN WebRejectedWith(s, "SecurityError") ELSE Ok(WebAddTimer(promise.s, NumFromInt(50), [kind |-> "device", step |-> "measure", promise |-> promise.v]).s, promise.v)
\* What sets a page in a credentialless frame, and its workers, apart from every other page: the number of its top page after a word that no
\* site has, or nothing (https://wicg.github.io/anonymous-iframe/).
SealWord == N(" bare ")
SealNonce(s) ==
  LET page == WebPage(s) IN IF page.worker = Absent THEN page.nonce ELSE IF FetchStarts(page.worker.partition, SealWord) THEN page.worker.partition ELSE <<>>
SealFresh(s, container) ==
  LET owner == IF container = Null THEN 0 ELSE WebPageOfNode(s, container)
      above == IF owner = 0 THEN <<>> ELSE WebPageAt(s, owner).nonce
      isAsked == IF owner = 0 THEN FALSE ELSE WebIsHtml(s, container, {N("iframe")}) /\ WebHasAttr(s, container, N("credentialless"))
  IN IF above # <<>> THEN above ELSE IF isAsked THEN SealWord \o IntUnits(StorageTop(s, owner)) ELSE <<>>
Window_get_credentialless(s, this) == Ok(s, Bool(WebPageAt(s, WebPageOf(s, this)).nonce # <<>>))
SealNone == [value |-> N("unsafe-none"), group |-> Absent, noted |-> N("unsafe-none"), notedGroup |-> Absent]
