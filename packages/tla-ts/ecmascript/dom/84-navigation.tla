\* Navigation (HTML §7.4 and §7.5). A document gets a page of its own, a realm with a Window, but for the first that a page
\* shows in place of its about:blank. The new Window takes the place of the old one's object, so what scripts hold stands for
\* whichever Window is there, as a WindowProxy does, and the old page keeps its Window in the object that the new one had.
\*
\* How to navigate is [isReplacing, isReload, markup, body, policy, at, from], where markup is an iframe's srcdoc, body the
\* [type, bytes] that a form posts, at the index of the history entry that a traversal goes to, or 0, and from the [origin, base]
\* of the document that asked, or Absent for the current page's. isFar tells that redirects of another origin led to the document. isPushing asks for a new history entry, saved is the state that the
\* navigation API gives it and tracker that API's own, element what started the navigation and data the entries of its form.
NavPlain == [directive |-> PassageStart.state, isForm |-> FALSE, isReplacing |-> FALSE, isReload |-> FALSE, markup |-> Absent, body |-> Absent, policy |-> <<>>, at |-> 0, from |-> Absent,
             isPushing |-> FALSE, saved |-> Absent, tracker |-> 0, element |-> Null, data |-> Absent, isFar |-> FALSE, isInsertion |-> FALSE, asker |-> 0, demand |-> Absent, isByUser |-> FALSE]
\* An opaque origin stands as a URL that no other origin equals.
NavOpaque(id) == [WebNoUrl EXCEPT !.scheme = N("opaque"), !.path = <<IntUnits(id)>>]
NavSameOrigin(one, other) == IF WebUrlOrigin(one) = <<>> THEN one = other ELSE WebUrlOrigin(one) = WebUrlOrigin(other)
NavOriginAt(s, id) == IF id = s.realmId THEN WebOriginUrl(s) ELSE WebOriginUrl(EnterRealm(s, id))
\* The domain of a page's origin, which about:blank and srcdoc pages share with the page whose origin they have.
NavDomainAt(s, id) == LET tuple == WebPageAt(s, id).tuple IN IF tuple \in DOMAIN WebState(s).domains THEN WebState(s).domains[tuple] ELSE Absent
\* Whether two pages are same origin-domain (§7.1.1).
NavIsNear(s, one, other) ==
  LET a == NavDomainAt(s, one)
      b == NavDomainAt(s, other)
  IN one = other \/ (IF a = Absent /\ b = Absent THEN NavSameOrigin(NavOriginAt(s, one), NavOriginAt(s, other))
                     ELSE a # Absent /\ b # Absent /\ (IF a = Absent \/ b = Absent THEN FALSE ELSE a = b) /\ NavOriginAt(s, one).scheme = NavOriginAt(s, other).scheme)
NavIsAbove(s, one, other) == LET parent == WebParentPage(s, other) IN IF parent = other THEN FALSE ELSE parent = one \/ NavIsAbove(s, one, parent)

\* Sandboxing (§7.1.5). A page's flags are what it may not do.
NavSandboxWords ==
  {N("allow-downloads"), N("allow-forms"), N("allow-modals"), N("allow-orientation-lock"), N("allow-pointer-lock"), N("allow-popups"), N("allow-popups-to-escape-sandbox"), N("allow-presentation"),
   N("allow-same-origin"), N("allow-scripts"), N("allow-storage-access-by-user-activation"), N("allow-top-navigation"), N("allow-top-navigation-by-user-activation"), N("allow-top-navigation-to-custom-protocols")}
NavFlagsAll == {"navigation", "auxiliary", "topNavigation", "activeNavigation", "origin", "forms", "pointerLock", "scripts", "domain", "escape", "modals", "orientation", "presentation", "downloads", "custom", "access"}
NavFlagsOf(units) ==
  LET words == Range(WebSplit(WebLower(units), 1, 1, <<>>))
      Allowed(word) ==
        CASE word = N("allow-popups") -> {"auxiliary", "custom"} [] word = N("allow-top-navigation") -> {"topNavigation", "activeNavigation", "custom"} [] word = N("allow-top-navigation-by-user-activation") -> {"activeNavigation"} [] word = N("allow-same-origin") -> {"origin"}
          [] word = N("allow-forms") -> {"forms"} [] word = N("allow-pointer-lock") -> {"pointerLock"} [] word = N("allow-scripts") -> {"scripts"}
          [] word = N("allow-popups-to-escape-sandbox") -> {"escape"} [] word = N("allow-modals") -> {"modals"} [] word = N("allow-orientation-lock") -> {"orientation"}
          [] word = N("allow-presentation") -> {"presentation"} [] word = N("allow-downloads") -> {"downloads"} [] word = N("allow-storage-access-by-user-activation") -> {"access"} [] word = N("allow-top-navigation-to-custom-protocols") -> {"custom"} [] OTHER -> {}
  IN NavFlagsAll \ UNION {Allowed(word) : word \in words}
NavContainerFlags(s, container) ==
  IF container = Null THEN {}
  ELSE WebPageAt(s, WebPageOfNode(s, container)).flags \cup (IF WebHasAttr(s, container, N("sandbox")) /\ WebIsHtml(s, container, {N("iframe")}) THEN NavFlagsOf(WebAttrOf(s, container, N("sandbox"))) ELSE {})
NavCanScript(s) == "scripts" \notin WebPage(s).flags
\* Whether the current page may navigate another (§7.4.2.4).
NavMay(s, id) ==
  LET flags == WebPage(s).flags
      isTop == WebPageAt(s, id).container = Null
  IN \/ flags = {} \/ id = s.realmId \/ NavIsAbove(s, s.realmId, id)
     \/ IF isTop /\ NavIsAbove(s, id, s.realmId) THEN (IF UserIsActive(s, s.realmId) THEN "activeNavigation" ELSE "topNavigation") \notin flags ELSE "navigation" \notin flags \/ (isTop /\ WebPageAt(s, id).permitted = WebProxy(s, s.realmId))

\* The target snapshot params (§7.4.2.1) of a page.
NavAim(s, id) == LET page == WebPageAt(s, id) IN [policy |-> WebFramePolicy(s, page.container), demand |-> DemandOf(s, page.container), required |-> ReachNeeded(s, page.container), nonce |-> SealFresh(s, page.container), flags |-> IF page.container = Null THEN page.given ELSE NavContainerFlags(s, page.container)]
\* Navigates a page to a URL (§7.4.2.2), whose document is there by the page's next task.
NavGo(s, id, given, how) ==
  LET cut == PassageCut(given)
      url == cut.url
      page == WebPageAt(s, id)
      old == WebDocumentUrl(s, page.document)
      isFragment == how.markup = Absent /\ how.body = Absent /\ ~how.isReload /\ how.at = 0 /\ url.fragment # Empty /\ WebWriteUrlWithout(url) = WebWriteUrlWithout(old)
      isSame == WebWriteUrl(given) = WebWriteUrl(old) /\ NavSameOrigin(WebOriginUrl(s), NavOriginAt(s, id)) /\ ~how.isPushing
      going == [how EXCEPT !.directive = <<0, cut.directive>>, !.isReplacing = @ \/ page.isInitial \/ url.scheme = N("javascript") \/ isSame]
      isHeard == ~page.isInitial /\ url.scheme \in {N("http"), N("https"), N("about"), N("blob"), N("data"), N("file")} /\ NavIsNear(s, s.realmId, id)
      request == [NaviRequest EXCEPT !.element = how.element, !.data = how.data, !.saved = how.saved, !.tracker = how.tracker, !.isByUser = how.isByUser]
      fired == WebInPage(NavHalt(s, id), id, LAMBDA t : IF isHeard THEN NaviFire(t, IF going.isReplacing THEN "replace" ELSE "push", url, FALSE, request) ELSE [s |-> IF url.scheme = N("javascript") THEN t ELSE NaviAbortAll(t), v |-> TRUE])
  IN IF page.isClosed \/ page.isUnloading \/ ~NavMay(s, id) THEN s
     ELSE IF isFragment THEN WebInPage(NavAwake(s, id), id, LAMBDA t : [s |-> NavFragment(t, url, [going EXCEPT !.from = IF @ = Absent THEN NavFrom(s, how.policy) ELSE @])]).s
     ELSE IF NavIsReturning(s, id) THEN s
     ELSE IF ~fired.v \/ WebPageAt(fired.s, id).isClosed THEN fired.s ELSE IF url.scheme = N("javascript") THEN NavStart(fired.s, id, url, going)
     ELSE IF page.isDocked THEN DockShut(fired.s, id) ELSE NavStart(DockLeave(fired.s, id), id, url, going)
NavTry(s, id, url, how) == IF NavMay(s, id) THEN Ok(NavGo(s, id, url, how), Undefined) ELSE WebThrow(s, "SecurityError")
\* What a navigation takes from the page that asks for it.
NavFrom(s, policy) ==
  [isActed |-> UserIsActive(s, s.realmId), payer |-> TrovePayer(s), csp |-> WebPage(s).csp, embedder |-> WebPage(s).embedder, isProfiled |-> WebPage(s).isProfiled, referring |-> WebPage(s).referring, client |-> s.realmId, origin |-> WebOriginUrl(s), tuple |-> WebPage(s).tuple, source |-> NetSource(s), base |-> WebBaseUrl(s, WebPage(s).document), policy |-> IF policy = <<>> THEN WebPage(s).referring ELSE policy]
\* The address of a page's container doesn't load any more once the page navigates elsewhere.
NavAwake(s, id) ==
  LET container == WebPageAt(s, id).container
  IN IF container = Null THEN s ELSE IF WebSlotOr(s, container, "resume", Absent) = Absent THEN s ELSE SetSlots(s, container, [resume |-> Absent])
NavStart(s, id, url, how) ==
  LET order == WebNextId(s)
      container == WebPageAt(s, id).container
      parent == WebPageOfNode(s, container)
      awake == IF how.isReload THEN order.s ELSE NavAwake(order.s, id)
      s1 == SetWebPageAt(awake, id, [navigation |-> order.v])
      s2 == IF container = Null THEN s1 ELSE SetWebPageAt(s1, parent, [delays |-> WebPageAt(s1, parent).delays \cup {container}])
      from == IF how.from # Absent THEN how.from ELSE NavFrom(s, how.policy)
      task == [kind |-> "page", url |-> url, how |-> [how EXCEPT !.from = from, !.directive[1] = IF @ = 0 THEN order.v ELSE @], navigation |-> order.v, began |-> WebState(s).time, plan |-> <<>>, isWarned |-> how.at # 0, aim |-> NavAim(s, id)]
  IN EnterRealm(WebAddTimer(EnterRealm(s2, id), NumFromInt(0), task).s, s.realmId)
\* Navigates the current page to a fragment of its document (§7.4.2.3.3).
NavFragment(given, url, how) ==
  LET fresh == WebNextId(given)
      isDirected == how.directive[2] # <<>>
      s == IF isDirected THEN fresh.s ELSE given
      directive == IF isDirected THEN <<fresh.v, how.directive[2]>> ELSE NavEntry(s).how.directive
      doc == WebPage(s).document
      old == WebDocumentUrl(s, doc)
      units == WebWriteUrl(url)
      saved == IF how.tracker = 0 THEN NavEntry(s).saved ELSE how.saved
      type == IF how.isReplacing THEN "replace" ELSE "push"
      fired == NaviFire(s, type, url, TRUE, [NaviRequest EXCEPT !.element = how.element, !.data = how.data, !.saved = saved, !.tracker = how.tracker, !.isByUser = how.isByUser])
      put == NavPut(TrailCommit(fired.s, units, IF how.isReplacing THEN N("replace") ELSE N("push")), [NavEntry(s) EXCEPT !.url = units, !.state = Absent, !.saved = saved, !.how.directive = directive], how.isReplacing)
      s1 == NaviUpdate(PassageNoted(SetWebPage(SetSlots(put, doc, [url |-> units]), [shownState |-> Null]), directive), type)
      popped == WebFireWith(s1, Intrinsic(s1, "GlobalObject"), "PopStateEvent", N("popstate"), <<>>)
      changed == [kind |-> "hashChange", old |-> WebWriteUrl(old), new |-> units]
      scrolled == ViewToFragment(PassageAsked(popped.s, how.from), doc)
  IN IF ~fired.v THEN fired.s ELSE IF url.fragment = old.fragment THEN scrolled ELSE WebAddTimer(scrolled, NumFromInt(0), changed).s

\* When a navigation can go on with the answer to its request, whose HTML the parser reads as it comes, as [r, delay, isEndless].
NavAnswer(asked, url) ==
  LET rest == IF asked.r = Absent THEN Absent ELSE IF asked.r.kind = "error" THEN Absent ELSE WebFieldOr(asked.r, "rest", Absent)
      waited == WebState(asked.s).netDelay
      isStream == rest # Absent /\ (IF rest = Absent THEN FALSE ELSE LET mime == FetchMime(asked.r.list) IN IF mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("text/html"))
      delay == IF waited = 0 /\ url.scheme \in {N("http"), N("https")} THEN 1 ELSE waited + (IF rest = Absent \/ isStream THEN 0 ELSE rest.end.at)
      whole == IF rest = Absent \/ isStream THEN asked.r ELSE [asked.r EXCEPT !.bytes = IF @ = Absent THEN @ ELSE @ \o ConcatMap(rest.parts, LAMBDA part : part.bytes)]
  IN [r |-> whole, delay |-> delay, isEndless |-> rest # Absent /\ ~isStream /\ (IF rest = Absent THEN FALSE ELSE rest.end.kind = "never")]
\* Takes the current page's step in its navigation, unless a later one has begun.
WebRunNavigation(s, task) ==
  LET warned == IF task.isWarned THEN s ELSE NavWarn(s)
      asked == NavAsk(SetWebState(warned, [netDelay |-> 0, isHeld |-> FALSE]), task, IF WebPage(s).porter # Null THEN N("portal") ELSE IF WebPage(s).container = Null THEN N("document") ELSE O(s, WebPage(s).container).slots.local)
      answer == NavAnswer(asked, task.url)
      later == [kind |-> "pageGot", url |-> task.url, aim |-> task.aim, how |-> task.how, navigation |-> task.navigation, began |-> task.began, r |-> answer.r]
  IN IF WebPage(s).navigation # task.navigation THEN s
     ELSE IF task.url.scheme = N("javascript") THEN NavScript(s, task)
     ELSE IF WebPage(warned).navigation # task.navigation \/ WebPage(warned).isClosed THEN warned
     ELSE IF WebState(asked.s).isHeld THEN NetHold(warned, asked.s, [task EXCEPT !.isWarned = TRUE])
     ELSE IF answer.isEndless THEN asked.s
     ELSE IF answer.delay = 0 THEN NavGot(asked.s, later) ELSE WebAddTimer(asked.s, NumFromInt(answer.delay), later).s
\* Fires beforeunload at the documents that would go away (§7.4.2.4). Nobody is there to answer a prompt, so none stops it.
NavWarn(s) == NavWarnEach(s, NavTree(s, s.realmId))
NavWarnEach(s, pages) ==
  LET Warn(state, id) ==
        LET t == EnterRealm(state, id)
            event == WebCreateEvent(SetWebPage(t, [isUnloading |-> TRUE]), "BeforeUnloadEvent", N("beforeunload"), [cancelable |-> True])
            fired == WebDispatch(SetWebState(event.s, [leaving |-> WebState(event.s).leaving + 1]), event.v, Intrinsic(event.s, "GlobalObject"), FALSE).s
        IN EnterRealm(SetWebPage(SetWebState(fired, [leaving |-> WebState(fired).leaving - 1]), [isUnloading |-> FALSE]), state.realmId)
  IN WebFold(LAMBDA t, id : IF WebPageAt(t, id).isClosed THEN t ELSE Warn(t, id), s, pages)
\* A page and those in its frames, in tree order.
NavTree(s, id) == <<id>> \o ConcatMap(WebFrames(s, WebPageAt(s, id).document), LAMBDA child : NavTree(s, child))
\* Asks the network for a navigation's document, as [s, r], where r is Absent for a URL that another program handles.
NavAsk(s, task, destination) ==
  LET url == task.url
      how == task.how
      from == how.from
      typed == IF how.body = Absent THEN <<>> ELSE <<<<N("Content-Type"), how.body.type>>>>
      q == [urls |-> <<url>>, method |-> IF how.body = Absent THEN N("GET") ELSE N("POST"),
            list |-> typed \o <<<<N("Upgrade-Insecure-Requests"), <<49>>>>, <<N("Accept"), NavAccept>>>>
                    \o (IF task.aim.demand = Absent THEN <<>> ELSE <<<<N("Sec-Required-CSP"), task.aim.demand>>>>)
                    \o (IF task.aim.required = Absent THEN <<>> ELSE <<<<N("Sec-Required-Connection-Allowlist"), task.aim.required>>>>),
            body |-> IF how.body = Absent THEN Absent ELSE how.body.bytes, hasSource |-> TRUE, mode |-> N("navigate"), credentials |-> N("include"),
            cache |-> IF how.isReload THEN N("no-cache") ELSE N("default"), redirect |-> N("follow"), referrer |-> WebFieldOr(from, "source", <<>>),
            policy |-> from.policy, destination |-> destination, integrity |-> <<>>, keepalive |-> FALSE, origin |-> from.origin,
            taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE, isPassword |-> FALSE, isUpload |-> FALSE, count |-> 0, inFlight |-> 0,
            csp |-> from.csp, client |-> from.client, asker |-> how.asker, isForm |-> how.isForm, isReload |-> how.isReload, isActed |-> WebFieldOr(from, "isActed", FALSE), isTraversal |-> how.at # 0, reserved |-> <<task.navigation>>, flags |-> task.aim.flags, waited |-> WebFieldOr(task.plan, "waited", 0), mayHold |-> TRUE]
      \* The request has the storage of the page that comes.
      got == NetFetch(IF task.aim.nonce = WebPage(s).nonce THEN s ELSE NoteWebPage(s, [nonce |-> task.aim.nonce]), q)
      gone == IF task.aim.nonce = WebPage(s).nonce THEN got.s ELSE NoteWebPage(got.s, [nonce |-> WebPage(s).nonce])
      blank == [kind |-> "basic", status |-> 200, list |-> <<>>, bytes |-> <<>>, urls |-> <<url>>]
  IN IF how.markup # Absent \/ (url.scheme = N("about") /\ WebWritePath(url) = N("blank")) THEN [s |-> s, r |-> IF how.markup # Absent THEN blank ELSE [referrer |-> NetReferrer(s, [policy |-> how.from.policy, referrer |-> WebFieldOr(how.from, "source", <<>>)], url)] @@ blank]
     ELSE IF url.scheme \notin {N("http"), N("https"), N("data"), N("blob"), N("about"), N("file")} THEN [s |-> s, r |-> Absent]
     ELSE [s |-> gone, r |-> got.r @@ [referrer |-> NetReferrer(s, q, url), served |-> NavServed(got.s)]]
\* The registration of service workers that the last request for a document or a worker matched, or 0, and how often it changed origins.
NavServed(s) == IF WebState(s).serving = Absent THEN <<0, 0>> ELSE WebState(s).serving.reserved
\* Leaves the current page's document where it is.
NavStay(s) ==
  LET container == WebPage(s).container
      parent == WebPageOfNode(s, container)
  IN IF container = Null THEN s ELSE IF parent = 0 THEN s ELSE SetWebPageAt(s, parent, [delays |-> WebPageAt(s, parent).delays \ {container}])
\* Reports to a page the load of its frame that it asked for. An iframe whose answer doesn't allow timing reports only the time
\* that its whole load took, which WebFrameTold does.
NavTimed(s, task) ==
  LET container == WebPage(s).container
      parent == WebPageOfNode(s, container)
      isShared == IF "timing" \notin DOMAIN task.r THEN task.r.kind # "error" ELSE task.r.timing.isShared
      Start(t) == NumSubtract(WebNowNumber(t), WebClockSince(t, task.began))
      Tell(t) == [s |-> IF ~isShared /\ WebIsHtml(t, container, {N("iframe")}) THEN SetSlots(t, container, [untold |-> [url |-> task.url, start |-> Start(t)]])
                        ELSE PerfFetch(t, [r |-> task.r, url |-> task.url, start |-> Start(t), initiator |-> O(t, container).slots.local])]
  IN IF container = Null \/ task.r = Absent \/ task.how.at # 0 \/ task.how.isReload THEN s ELSE IF parent = 0 \/ WebFieldOr(task.how.from, "client", 0) # parent THEN s ELSE WebInPage(s, parent, Tell).s
NavGot(s, task) ==
  LET r == task.r
      there == IF r = Absent THEN task.url ELSE IF r.kind = "error" THEN task.url ELSE IF r.urls = <<>> THEN task.url ELSE r.urls[Len(r.urls)]
      cut == PassageCut(IF r = Absent THEN there ELSE WebFieldOr(r, "asked", there))
      url == cut.url
      \* A redirect that names no fragment takes that of the request along, and so its directive.
      directive == IF cut.directive # <<>> THEN <<task.navigation, cut.directive>> ELSE IF url.fragment = task.url.fragment THEN task.how.directive ELSE PassageStart.state
      isGiven == IF r = Absent THEN FALSE ELSE r.kind # "error"
      csp == CspSent(r.list, there)
      refusals == IF isGiven THEN CspRefusals(s, csp) ELSE <<>>
      isKept == ~\E i \in DOMAIN refusals : refusals[i].isEnforced
      source == IF ~isKept THEN NavError ELSE IF isGiven /\ task.how.markup = Absent /\ (IF isGiven THEN DemandIsRefused(task, there, r) \/ ReachIsRefused(s, task, there, r) ELSE FALSE) THEN NavError ELSE NavSource(s, [flags |-> task.aim.flags] @@ task.how, url, r)
      isDownload == isGiven /\ source = Absent /\ (IF isGiven THEN r.status \notin {204, 205} ELSE FALSE)
      framed == IF source = Absent \/ ~isGiven \/ ~isKept \/ task.how.markup # Absent THEN [s |-> s, isBlocked |-> FALSE] ELSE SealFramed(s, task, r, there)
      flags == task.aim.flags \cup CspFlags(csp)
      isTorn == isGiven /\ flags # {} /\ SealIsTop(s, s.realmId) /\ (IF isGiven THEN SealOpener(r.list, NetIsSafeOrigin(there)).value # SealNone.value ELSE FALSE)
      shown == IF framed.isBlocked \/ isTorn THEN NavError ELSE source
      told == WebFold(LAMBDA t, policy : CspRefuse(t, policy, url, task.r.list), IF isDownload THEN (IF "downloads" \in flags THEN NetGone(s, WebFieldOr(r, "rest", Absent)) ELSE s) ELSE NavTimed(framed.s, task), refusals)
  IN IF WebPage(s).navigation # task.navigation THEN s ELSE IF WebPage(s).portalled # "none" /\ (source \in {Absent, NavError} \/ ~NetIsHttp(url)) THEN PortalStay(told) ELSE IF source = Absent THEN NavStay(told) ELSE PortalShown(NavShow(HeldSave(told, TRUE), [task EXCEPT !.how.directive = directive], url, shown))

\* What a response shows (§7.4.5), as [kind, type, charset, text], or Absent for a response that shows nothing.
WebFieldOr(record, name, default) == IF name \in DOMAIN record THEN record[name] ELSE default
NavError == [kind |-> "error", type |-> N("text/html"), charset |-> N("utf-8"), text |-> <<>>]
NavSource(s, how, url, r) ==
  LET sent == FetchMime(r.list)
      start == SubSeq(r.bytes, 1, IF Len(r.bytes) < 1445 THEN Len(r.bytes) ELSE 1445)
      first == WebSkip(start, 1, {9, 10, 12, 13, 32})
      Starts(units) == Len(start) >= first + Len(units) - 1 /\ WebLower(SubSeq(start, first, first + Len(units) - 1)) = units
      isMarkup == \E tag \in {N("<!doctype html"), N("<html"), N("<head"), N("<script"), N("<iframe"), N("<h1"), N("<div"), N("<font"), N("<table"), N("<a"), N("<style"), N("<title"), N("<b"), N("<body"), N("<br"), N("<p"), N("<!--")} : Starts(tag)
      mime == IF sent # Absent THEN sent ELSE MimeParse(IF isMarkup THEN N("text/html") ELSE IF Starts(N("<?xml")) THEN N("text/xml") ELSE N("text/plain"))
      type == MimeEssence(mime)
      isText == FetchStarts(type, N("text/")) \/ type \in WebScriptTypes \/ type = N("application/json") \/ (Len(type) > 5 /\ SubSeq(type, Len(type) - 4, Len(type)) = N("+json"))
      isAttached == LET value == FetchGet(r.list, N("content-disposition")) IN IF value = Absent THEN FALSE ELSE FetchStarts(WebLower(value), N("attachment"))
      text == NavText(s, url, r, mime, WebFieldOr(how, "flags", {}))
      Shown(kind, given) == [kind |-> kind, type |-> type, charset |-> text.charset, text |-> given]
      Escaped(units) == ConcatMap(units, LAMBDA c : CASE c = 38 -> N("&amp;") [] c = 60 -> N("&lt;") [] OTHER -> <<c>>)
      address == Escaped(WebWriteUrl(url))
  IN CASE r = Absent -> Absent
       [] how.markup # Absent -> [kind |-> "html", type |-> N("text/html"), charset |-> N("utf-8"), text |-> how.markup]
       [] r.kind = "error" -> NavError
       [] url.scheme = N("about") -> [kind |-> "html", type |-> N("text/html"), charset |-> N("utf-8"), text |-> <<>>]
       [] r.status \in {204, 205} \/ isAttached \/ r.bytes = Absent -> Absent
       [] NavIsRefused(s, r.list, url) -> NavError
       [] type = N("text/html") /\ WebFieldOr(r, "rest", Absent) # Absent ->
            LET name == EncodingGet(text.charset) IN
            [parts |-> [i \in DOMAIN r.rest.parts |-> <<r.rest.parts[i].at, EncodingText(r.rest.parts[i].bytes, name)>>], end |-> IF r.rest.end.kind = "never" THEN Absent ELSE r.rest.end.at] @@ Shown("html", text.units)
       [] type = N("text/html") -> Shown("html", text.units)
       [] MimeIsXml(mime) -> Shown("xml", text.units)
       [] isText -> Shown("text", N("<pre>\n") \o Escaped(text.units))
       [] FetchStarts(type, N("image/")) -> Shown("image", N("<html><head></head><body><img src=\"") \o address \o N("\"></body></html>"))
       [] FetchStarts(type, N("video/")) \/ FetchStarts(type, N("audio/")) -> Shown("media", N("<html><head></head><body><video controls autoplay src=\"") \o address \o N("\"></video></body></html>"))
       [] OTHER -> Absent
\* X-Frame-Options (§7.7).
NavIsRefused(s, list, url) ==
  LET tokens == NetTokens(list, N("x-frame-options"))
      values == IF tokens = Absent THEN {} ELSE {WebLower(tokens[i]) : i \in DOMAIN tokens}
      IsOther(id) == ~NavSameOrigin(NavOriginAt(s, id), url)
      IsUnder(id) == LET parent == WebParentPage(s, id) IN IF parent = id THEN FALSE ELSE IsOther(parent)
  IN WebPage(s).container # Null /\ values # {} /\ ~CspHasAncestors(CspSent(list, url)) /\ (IF Cardinality(values) > 1 THEN values \cap {N("deny"), N("allowall"), N("sameorigin")} # {}
     ELSE N("deny") \in values \/ (N("sameorigin") \in values /\ \E id \in {WebParentPage(s, s.realmId), WebTopPage(s, s.realmId)} : IsOther(id)))
\* A response's text and the label of its encoding (§13.2.3.2). A frame's document that names none takes that of a parent of its origin.
NavText(s, url, r, mime, flags) ==
  LET file == WebResourceOf(url)
      sent == MimeParameter(mime, N("charset"))
      isFile == file # Absent /\ ~WebFieldOr(r, "isServed", FALSE) /\ sent = Absent /\ url.query = Empty /\ (IF file = Absent THEN FALSE ELSE IF file.text = Absent THEN FALSE ELSE Len(file.text) = Len(r.bytes))
      declared == EncodingDeclared(r.bytes, ~MimeIsXml(mime))
      given == IF sent = Absent THEN Absent ELSE EncodingGet(sent)
      parent == WebParentPage(s, s.realmId)
      around == WebCharset(s, WebPageAt(s, parent).document)
      isNear == parent # s.realmId /\ "origin" \notin flags /\ NavSameOrigin(NavOriginAt(s, parent), url) /\ around \notin {"UTF-16LE", "UTF-16BE"}
      name == IF given # Absent THEN given ELSE IF declared # Absent THEN declared ELSE IF MimeIsXml(mime) THEN "UTF-8" ELSE IF isNear THEN around ELSE "windows-1252"
      sniffed == EncodingSniff(r.bytes, name).name
  IN [charset |-> WebEncodingLabel(sniffed), units |-> IF isFile THEN file.text ELSE EncodingText(r.bytes, name)]
WebEncodingLabel(name) == CHOOSE label \in DOMAIN EncodingLabels : EncodingLabels[label] = name

\* What a new document has of service workers: a copy of what made it, where no request did, or the registration that its request matched.
\* Whether a document of an origin takes the Window of the first about:blank document, and with it the id that it has as a client.
NavIsKept(s, origin) == WebPage(s).isInitial /\ NavDomainAt(s, s.realmId) = Absent /\ NavSameOrigin(WebOriginUrl(s), origin)
NavServedBy(s, task, isKept, isCopy, isOpaque) ==
  LET matched == WebFieldOr(task.r, "served", <<0, 0>>)
      active == IF matched[1] = 0 THEN 0 ELSE WebState(s).serving.regs[matched[1]].active
      from == WebFieldOr(task.how.from, "client", 0)
      copied == IF from = 0 THEN 0 ELSE WebPageAt(s, from).served.controller
  IN [WebServedStart EXCEPT !.id = IF isKept /\ matched[2] = 0 THEN (IF WebPage(s).served.id = <<>> THEN <<0, s.realmId>> ELSE WebPage(s).served.id) ELSE <<task.navigation, matched[2]>>, !.controller = IF WebState(s).serving = Absent \/ isOpaque THEN 0 ELSE IF isCopy THEN copied ELSE active]
\* Shows a document in the current page's place (§7.5.1 and §7.4.6).
NavShow(state, task, url, source) ==
  LET page == WebPage(state)
      how == task.how
      isAbout == url.scheme = N("about") \/ how.markup # Absent
      urls == WebFieldOr(task.r, "urls", <<>>)
      \* A worker's response gives the origin with its own URL, and the request gives the document's URL.
      there == IF "asked" \in DOMAIN task.r /\ urls # <<>> THEN urls[Len(urls)] ELSE url
      isLocal == isAbout \/ url.scheme \in {N("data"), N("blob")}
      \* A local URL's document comes back from the history with the policies that it had.
      demand == IF source.kind = "error" THEN Absent ELSE IF isLocal /\ (how.at # 0 \/ how.isReload) THEN how.demand ELSE task.aim.demand
      told == CASE "csp" \in DOMAIN task -> task.csp [] source.kind = "error" -> CspNone
               [] isLocal -> how.from.csp [] OTHER -> ReachAdded(state, CspSent(task.r.list, there), task.aim.required, there)
      csp == DemandAdded(told, demand, IF isLocal THEN how.from.origin ELSE there)
      referring == CASE "referring" \in DOMAIN task -> task.referring [] source.kind = "error" -> NetPolicyStart
                     [] isLocal -> how.from.referring [] OTHER -> NetListPolicy(task.r.list, NetPolicyStart)
      flags == task.aim.flags \cup CspFlags(csp)
      \* A page of its own takes the opener policy of its response, which may move it to another group.
      isTop == SealIsTop(state, state.realmId)
      enforced == IF ~isTop \/ source.kind = "error" \/ "severing" \in DOMAIN task THEN [s |-> state, v |-> [isSwitched |-> FALSE, isNoted |-> FALSE, policy |-> WebFieldOr(task, "severing", SealNone)]]
                  ELSE SealEnforce(state, task, [url |-> there, list |-> WebFieldOr(task.r, "list", <<>>)], flags)
      isSwitched == enforced.v.isSwitched
      s == IF isSwitched THEN enforced.s ELSE SealShadowed(enforced.s, enforced.v)
      unique == WebNextId(s)
      parent == IF page.container = Null THEN 0 ELSE WebPageOfNode(s, page.container)
      isSecure == IF parent # 0 THEN WebIsSecure(EnterRealm(s, parent)) ELSE NetIsSafeOrigin(IF isAbout \/ url.scheme = N("blob") THEN how.from.origin ELSE url) \/ (isAbout /\ NavIsSecureOrigin(s, how))
      embedder == CASE "embedder" \in DOMAIN task -> task.embedder [] source.kind = "error" -> SealNone [] isLocal -> how.from.embedder
                    [] OTHER -> SealEmbedder(WebFieldOr(task.r, "list", <<>>), isSecure)
      origin == CASE "origin" \in flags \/ source.kind = "error" \/ url.scheme = N("data") -> NavOpaque(unique.v)
                  [] isAbout -> how.from.origin
                  [] url.scheme = N("blob") -> LET inner == WebParseUrl(WebWritePath(url), Empty) IN IF inner.ok /\ NetIsHttp(inner.url) THEN inner.url ELSE NavOpaque(unique.v)
                  [] OTHER -> there
      isReused == ~isSwitched /\ NavIsKept(s, origin) /\ page.nonce = task.aim.nonce
      top == WebTopPage(s, s.realmId)
      gone == UNION {NavStepsOf(s, id) : id \in Range(NavTree(s, s.realmId)) \ {s.realmId}}
      kept == IF gone = {} THEN unique.s ELSE SetWebPageAt(unique.s, top, [lost |-> WebPageAt(s, top).lost \cup gone])
      units == WebWriteUrl(url)
      isReplacing == how.isReplacing \/ page.isInitial
      type == IF how.at # 0 THEN "traverse" ELSE IF how.isReload THEN "reload" ELSE IF isReplacing THEN "replace" ELSE "push"
      named == WebNextId(kept)
      hasKey == isReplacing /\ (page.isInitial \/ NavSameOrigin(NavEntry(s).origin, origin))
      entry == [url |-> units, state |-> Absent, doc |-> Null, step |-> 0, how |-> how, key |-> IF hasKey THEN NavEntry(s).key ELSE named.v, id |-> named.v, saved |-> how.saved, origin |-> origin, place |-> Absent, mode |-> SV("auto")]
      isDirect == \A i \in 1..(Len(urls) - 1) : NavSameOrigin(urls[i], urls[i + 1])
      swap == [entry |-> IF how.at # 0 THEN WebHistoryOf(s)[how.at] ELSE entry, type |-> type, isNear |-> NavSameOrigin(WebOriginUrl(s), origin) /\ isDirect, isTold |-> "morphs" \in DOMAIN task]
      \* A view transition shows the old page until its elements are captured (CSS View Transitions 2 §setup-outbound-transition).
      isMorphing == ~swap.isTold /\ ~page.isInitial /\ MorphMayLeave(s, swap)
      left == IF page.isInitial THEN IF isReused THEN SwapFire(named.s, swap, Null) ELSE WebClosePage(SwapFire(named.s, swap, Null), s.realmId) ELSE SwapLeave(named.s, s.realmId, swap)
      swapped == IF isReused THEN [s |-> left, v |-> s.realmId] ELSE NavReplace(IF isTop /\ isSwitched /\ enforced.v.policy.value = SealPlus THEN SetWebState(left, [sealed |-> WebState(left).sealed \cup {Len(left.realms) + 1}]) ELSE left, s.realmId, isSwitched)
      t == EnterRealm(swapped.s, swapped.v)
      secured == IF isReused THEN t ELSE SetWebPage(UserGiven(SealBuffers(IF isSecure THEN t ELSE WebHideSecure(t))), [isSecure |-> isSecure])
      doc == WebNewPageDocument(IF isReused THEN PerfRenewed(secured) ELSE secured, units)
      hasReferrer == "referrer" \in DOMAIN task.r
      based == IF isAbout THEN SetSlots(doc.s, doc.v, [aboutBase |-> how.from.base]) ELSE doc.s
      s1 == SetSlots(based, doc.v, [readiness |-> "loading", isSrcdoc |-> how.markup # Absent, referrer |-> IF hasReferrer THEN task.r.referrer ELSE IF isAbout /\ NetIsHttp(how.from.origin) THEN WebWriteUrlWithout(how.from.origin) ELSE <<>>])
      isAway == page.container = Null /\ page.opener = Null /\ ~NavSameOrigin(WebOriginUrl(s), origin)
      isFar == NetIsAstray(urls, how.from.origin)
      allowing == WebFieldOr(task.r, "allowing", <<>>)
      isAllowed == (IF hasReferrer THEN task.r.referrer # <<>> ELSE FALSE) /\ (\A i \in DOMAIN allowing : Range(allowing[i]) \cap {<<42>>, WebWriteOrigin(origin)} # {})
      redirects == IF Len(urls) < 2 \/ (isFar /\ ~isAllowed) THEN 0 ELSE Len(urls) - 1
      isActed == UserHasActed(s, s.realmId) /\ NavSameOrigin(WebOriginUrl(s), origin) /\ ~isFar /\ (how.isReload \/ (NavSameOrigin(how.from.origin, origin) /\ ~how.isFar))
      wasNear == ~page.isInitial /\ ~isFar /\ NavSameOrigin(WebOriginUrl(s), origin)
      steps == [respond |-> WebClockSince(s, task.began)] @@ (IF redirects > 0 THEN [redirect |-> PosZero] ELSE [unredirected |-> PosZero])
               @@ (IF wasNear THEN [unloadStart |-> NumSub(WebPage(left).unloaded[1], NumFromInt(task.began)), unloadEnd |-> NumSub(WebPage(left).unloaded[2], NumFromInt(task.began))] ELSE [unredirected |-> PosZero])
      keyed == NavKeyed(s1, WebPage(s1).group, origin, isSecure /\ ~isAbout /\ NavAsksKeyed(WebFieldOr(task.r, "list", <<>>)))
      \* A document's entries keep the name that its page had.
      past == WebHistoryOf(keyed.s)
      titled == WebWhole([i \in DOMAIN past |-> IF past[i].doc = NavEntry(keyed.s).doc THEN [name |-> WebPage(keyed.s).name] @@ past[i] ELSE past[i]])
      s2 == SetWebPage(keyed.s, [isInitial |-> FALSE, isRevealed |-> FALSE, inbound |-> WebFieldOr(task, "morphs", Absent), nonce |-> task.aim.nonce, embedder |-> embedder, severing |-> enforced.v.policy, demand |-> demand, hasAccess |-> AccessIsKept(s, task, there, urls) \/ (IF "list" \in DOMAIN task.r THEN AccessIsLoaded(task.r) ELSE FALSE), tuple |-> IF "tuple" \in DOMAIN task THEN task.tuple ELSE IF isAbout /\ origin.scheme # N("opaque") THEN WebFieldOr(how.from, "tuple", unique.v) ELSE unique.v, isKeyed |-> IF isReused THEN page.isKeyed ELSE keyed.isKeyed, redirects |-> redirects, hasActed |-> isActed, isLoaded |-> FALSE, isShowing |-> FALSE, activated |-> [from |-> IF page.isInitial THEN Absent ELSE NavEntry(s), type |-> type], flags |-> flags, policy |-> PolicyFrom(s, page.container, url), declared |-> PolicyDeclared(WebFieldOr(task.r, "list", <<>>)), csp |-> csp, referring |-> referring, isProfiled |-> IF isAbout \/ url.scheme \in {N("data"), N("blob")} THEN WebFieldOr(how.from, "isProfiled", FALSE) ELSE ProfIsAllowed(WebFieldOr(task.r, "list", <<>>)), status |-> WebFieldOr(task.r, "status", 200), endpoints |-> ReportEndpoints(WebFieldOr(task.r, "list", <<>>), url), ceiling |-> TroveCeiling(WebFieldOr(task.r, "list", <<>>)), payer |-> IF WebFieldOr(how.from, "isActed", TRUE) THEN StorageSite(origin) ELSE WebFieldOr(how.from, "payer", Absent), origin |-> IF origin = url THEN Absent ELSE origin, born |-> task.began, steps |-> steps,
                            created |-> IF isAbout THEN Absent ELSE units, ancestors |-> WebAncestorsOf(s, page.container, task.aim.policy, origin), arrived |-> WebFieldOr(task.r, "timing", Absent), served |-> NavServedBy(s, task, isReused, isAbout \/ url.scheme = N("blob"), origin.scheme = N("opaque"))] 
                            @@ [entries |-> titled, name |-> CASE how.at # 0 -> WebFieldOr(titled[how.at], "name", EmptyStr) [] isAway -> EmptyStr [] OTHER -> WebPage(keyed.s).name])
      settled == [entry EXCEPT !.doc = doc.v, !.how = [how EXCEPT !.demand = demand, !.tracker = 0, !.isFar = @ \/ isFar]]
      gated == SealGated(s2)
      s3 == CASE how.at # 0 -> NavReturn(gated, how.at, doc.v) [] how.isReload -> NavReturn(gated, WebEntryAt(s), doc.v) [] OTHER -> NavPutAs(gated, settled, named.v, isReplacing)
  IN IF isMorphing THEN MorphLeave(named.s, swap, [task |-> task, url |-> url, source |-> source]) ELSE IF WebPage(left).isClosed /\ ~page.isInitial /\ page.container # Null /\ WebPageAt(left, s.realmId).container = Null /\ ~WebIsConnected(left, page.container) THEN left
     ELSE WebParsePage(PrimeSent(TongueSent(RefreshSent(PassageShown(NavLook(IF isReused THEN NaviRenew(s3) ELSE s3), how, WebFieldOr(source, "type", <<>>), page.passage.isActed, PolicyIsSet(WebFieldOr(task.r, "list", <<>>), N("force-load-at-top"))), doc.v, WebFieldOr(task.r, "list", <<>>)), doc.v, WebFieldOr(task.r, "list", <<>>)), WebFieldOr(task.r, "list", <<>>)), doc.v, source)
\* Whether the agent cluster of an origin in a browsing context group has the origin as its key (§8.1.2), which the group's first page of the origin decides.
NavAsksKeyed(list) == LET given == FetchGet(list, N("origin-agent-cluster")) IN IF given = Absent THEN FALSE ELSE LET words == WebSplitOn(WebStrip(given), 59) IN WebStrip(words[1]) = N("?1")
NavKeyed(s, group, origin, isAsked) ==
  LET key == <<group, WebWriteOrigin(origin)>>
      clusters == WebState(s).clusters
  IN IF origin.scheme = N("opaque") \/ SealMode(s, s.realmId) THEN [s |-> s, isKeyed |-> TRUE] ELSE IF key \in DOMAIN clusters THEN [s |-> s, isKeyed |-> clusters[key]]
     ELSE [s |-> SetWebState(s, [clusters |-> (key :> isAsked) @@ clusters]), isKeyed |-> isAsked]
NavIsSecureOrigin(s, how) == how.from.origin.scheme = N("opaque") /\ WebIsSecure(s)
\* Marks the Windows and Locations of an agent with documents of different origins, whose properties each access then checks.
NavLook(s) ==
  LET Mark(state, v) == SetO(state, v, [O(state, v) EXCEPT !.class = "exotic"])
      isMixed == \E id \in 1..Len(s.realms) : ~WebPageAt(s, id).isClosed /\ WebPageAt(s, id).worker = Absent /\ ~NavIsNear(s, id, s.realmId)
      Both(state, id) ==
        LET window == WebWindowAt(state, id)
            marked == IF O(state, window).class = "exotic" THEN state ELSE Mark(state, window)
            location == WebSlotOr(marked, window, "location", Null)
        IN IF location = Null THEN marked ELSE IF O(marked, location).class = "exotic" THEN marked ELSE Mark(marked, location)
  IN IF ~WebState(s).hasForeign /\ ~isMixed THEN s ELSE WebFold(Both, SetWebState(s, [hasForeign |-> TRUE]), SelectSeq([id \in 1..Len(s.realms) |-> id], LAMBDA id : WebPageAt(s, id).worker = Absent /\ ~WebIsGone(s, id)))

\* Unloads a page and those in its frames (§7.5.8 and §7.5.10), whose Windows hear of it. The model keeps no document for later.
NavLeave(s, id) == WebClosePage(NavTell(IF WebPageAt(s, id).container = Null THEN TurnFree(s, id) ELSE s, id), id)
NavTellFrames(s, id) == WebFold(LAMBDA t, child : NavTell(t, child), s, WebFrames(s, WebPageAt(s, id).document))
NavTell(s, id) == WebInPage(NavTellFrames(s, id), id, LAMBDA t : [s |-> NavHide(t)]).s
NavHide(s) ==
  LET doc == WebPage(s).document
      isShowing == WebPage(s).isShowing
      s1 == SetWebState(SetWebPage(s, [isUnloading |-> TRUE, isShowing |-> FALSE]), [leaving |-> WebState(s).leaving + 1])
      hidden == WakeFreeAll(SetSlots(NavPageEvent(s1, N("pagehide")), doc, [isHidden |-> TRUE]), doc)
      s2 == IF isShowing THEN WebFireWith(hidden, doc, "Event", N("visibilitychange"), [bubbles |-> True]).s ELSE s1
      event == WebCreateEvent(WebClockTick(s2), "Event", N("unload"), <<>>)
      s3 == WebClockTick(PipExit(WebDispatch(event.s, event.v, Intrinsic(s, "GlobalObject"), TRUE).s, doc))
  IN SetWebState(SetWebPage(s3, [isUnloading |-> FALSE, unloaded |-> <<WebClockNumber(event.s), WebClockNumber(s3)>>]), [leaving |-> WebState(s3).leaving - 1])
NavPageEvent(s, type) ==
  LET event == WebCreateEvent(s, "PageTransitionEvent", type, [persisted |-> False, bubbles |-> True, cancelable |-> True]) IN WebDispatch(event.s, event.v, Intrinsic(event.s, "GlobalObject"), TRUE).s

\* Gives a page that has closed a successor with a realm of its own, as [s, v]. A successor that is severed has a WindowProxy of its own too,
\* so that whoever has the old one sees a closed page.
NavReplace(s, id, isSevered) ==
  LET s1 == WebNewRealm(s)
      n == Len(s1.realms)
      proxy == WebWindowAt(s1, id)
      made == WebWindowAt(s1, n)
      fresh == O(s1, made)
      s2 == IF isSevered THEN s1 ELSE SetO(SetO(s1, made, O(s1, proxy)), proxy, [fresh EXCEPT !.props[NamedBucket][SV("globalThis")].value = proxy])
      s3 == IF isSevered THEN s2 ELSE [s2 EXCEPT !.realms = [@ EXCEPT ![n].intrinsics["GlobalObject"] = proxy.id, ![id].intrinsics["GlobalObject"] = made.id]]
      after == s3.realms[n].globalEnv
      before == s3.realms[id].globalEnv
      s4 == IF isSevered THEN s3 ELSE SetE(SetE(s3, after, [E(s3, after) EXCEPT !.this = proxy]), E(s3, after).objRec, [E(s3, E(s3, after).objRec) EXCEPT !.obj = proxy])
      s5 == IF isSevered THEN StorageCopy(s4, id, n) ELSE SetE(s4, E(s4, before).objRec, [E(s4, E(s4, before).objRec) EXCEPT !.obj = made])
      old == WebPageAt(s, id)
      kept == [group |-> old.group, shadow |-> old.shadow, initial |-> old.initial, maker |-> old.maker, given |-> old.given, permitted |-> old.permitted, container |-> old.was, opener |-> old.opener, name |-> old.name, entries |-> old.entries, entry |-> old.entry, step |-> old.step, lost |-> old.lost, first |-> old.first, isOpened |-> old.isOpened, was |-> old.was, bounds |-> old.bounds, isPopup |-> old.isPopup, creases |-> old.creases, fitted |-> old.fitted, portalled |-> old.portalled, porter |-> old.porter]
      cell == WebPageCell(s5, n)
      s6 == SetO(s5, cell, [O(s5, cell) EXCEPT !.slots = (IF isSevered THEN [group |-> n, opener |-> Null, name |-> EmptyStr, isOpened |-> FALSE] ELSE <<>>) @@ kept @@ WebPageStart])
      s7 == IF old.porter # Null THEN SetSlots(s6, old.porter, [guest |-> n]) ELSE IF old.was = Null THEN s6 ELSE SetSlots(s6, old.was, [frame |-> n])
      s8 == IF WebState(s7).front = id THEN SetWebState(s7, [front |-> n]) ELSE s7
  IN [s |-> [s8 EXCEPT !.realm = s8.realms[s8.realmId].intrinsics], v |-> n]
\* The object that scripts have for a page's Window.
WebProxy(s, id) == E(s, s.realms[id].globalEnv).this

\* Runs the script of a javascript: URL (§7.4.2.3.2), whose string, if it gives one, is the source of a new document.
NavScript(begun, task) ==
  LET from == task.how.from
      encoded == WebFrom(WebWriteUrl(task.url), 12)
      code == IF from.csp.list = <<>> THEN Ok(begun, Str(encoded)) ELSE WebInPage(begun, from.client, LAMBDA t : TrustConvert(t, "TrustedScript", encoded, N("Location href")))
      turned == IF IsAbrupt(code) THEN [ok |-> FALSE] ELSE IF Val(code).value = encoded THEN [ok |-> TRUE, url |-> task.url] ELSE WebParseUrl(N("javascript:") \o Val(code).value, Empty)
      checked == IF ~turned.ok THEN [s |-> code.s, isBlocked |-> TRUE] ELSE IF from.csp.list = <<>> THEN [s |-> code.s, isBlocked |-> FALSE]
                 ELSE WebInPage(code.s, from.client, LAMBDA t : CspInlineIn(t, from.csp, "navigation", Null, WebWriteUrl(turned.url)))
      s == checked.s
      page == WebPage(s)
      source == WebUtf8Decode(WebPercentDecode(WebFrom(WebWriteUrl(turned.url), 12)))
      isNear == IF WebPageAt(s, from.client).isClosed THEN NavSameOrigin(from.origin, WebOriginUrl(s)) ELSE NavIsNear(s, from.client, s.realmId)
      isAllowed == isNear /\ NavCanScript(s) /\ ~checked.isBlocked
      ran == EvalScript(WebEnterScript(LoafClassic(SetWebPage(s, [navigation |-> 0]), ScriptPlain)), Str(source))
      left == WebLeaveScript([ran EXCEPT !.s = IF ran.c.type = "throw" THEN WebReport(WebNoteThrow(ran.s, ran.c), ran.c.value) ELSE ran.s])
      isString == ran.c.type # "throw" /\ (IF ran.c.type = "throw" THEN FALSE ELSE IsString(Val(ran)))
      url == WebDocumentUrl(left.s, page.document)
      shown == [url |-> url, tuple |-> page.tuple, how |-> [task.how EXCEPT !.isReplacing = TRUE, !.from = [from EXCEPT !.base = WebBaseUrl(s, page.document)]], navigation |-> 0, aim |-> NavAim(s, s.realmId), began |-> task.began, csp |-> page.csp, embedder |-> page.embedder, severing |-> page.severing, referring |-> page.referring, r |-> [list |-> <<>>, referrer |-> Val(Document_get_referrer(s, page.document)).value]]
      given == [kind |-> "html", type |-> N("text/html"), charset |-> N("utf-8"), text |-> WebScalars(Val(ran).value)]
      stayed == NavStay(left.s)
      isFirst == task.how.isInsertion /\ page.isInitial /\ page.container # Null
  IN IF ~isAllowed THEN IF isFirst THEN WebFrameLoaded(s, page.container) ELSE NavStay(s)
     ELSE IF WebPage(left.s).isClosed THEN left.s
     ELSE IF isString THEN NavShow(left.s, shown, url, given)
     ELSE IF isFirst /\ WebPage(left.s).navigation = 0 THEN WebFrameLoaded(left.s, page.container) ELSE stayed

\* Session history (§7.4.1). A page's entries are [url, state, doc, step, how, place, mode], where how says where the document came from. The top
\* page has the traversable's current step, and the steps of the documents in its frames that are gone.
WebHistoryOf(s) ==
  LET page == WebPage(s) IN IF page.entries # <<>> THEN page.entries ELSE <<[url |-> O(s, page.document).slots.url, state |-> Absent, doc |-> page.document, step |-> page.first, how |-> [NavPlain EXCEPT !.directive = page.passage.state], key |-> 1000000 + s.realmId, id |-> 1000000 + s.realmId, saved |-> Absent, origin |-> WebOriginUrl(s), place |-> Absent, mode |-> SV("auto")]>>
WebEntryAt(s) == IF WebPage(s).entries = <<>> THEN 1 ELSE WebPage(s).entry
NavEntry(s) == WebHistoryOf(s)[WebEntryAt(s)]
NavStepsOf(s, id) == LET entries == WebHistoryOf(EnterRealm(s, id)) IN {entries[i].step : i \in DOMAIN entries}
NavSteps(s, top) == WebPageAt(s, top).lost \cup UNION {NavStepsOf(s, id) : id \in Range(NavTree(s, top))}
\* Puts an entry in the current page's history, in place of its own or after the traversable's current step.
NavPut(start, given, isReplacing) == LET fresh == WebNextId(start) IN NavPutAs(fresh.s, given, fresh.v, isReplacing)
NavPutAs(start, given, id, isReplacing) ==
  LET s == IF isReplacing THEN start ELSE HeldSave(start, FALSE)
      at == WebEntryAt(s)
      entries == WebHistoryOf(s)
      entry == [given EXCEPT !.id = id, !.key = IF ~isReplacing THEN id ELSE IF NavSameOrigin(entries[at].origin, given.origin) \/ WebPage(s).isInitial THEN entries[at].key ELSE id]
      top == WebTopPage(s, s.realmId)
      step == WebPageAt(s, top).step
      Cut(state, page) ==
        LET t == EnterRealm(state, page)
            kept == SelectSeq(WebHistoryOf(t), LAMBDA x : x.step <= step)
            told == IF page = start.realmId \/ NaviOf(t) = Null THEN t ELSE WebAddTimer(t, NumFromInt(0), [kind |-> "prune"]).s
        IN EnterRealm(IF Len(kept) = Len(WebHistoryOf(t)) THEN t ELSE SetWebPage(told, [entries |-> kept, entry |-> IF WebEntryAt(t) > Len(kept) THEN Len(kept) ELSE WebEntryAt(t)]), state.realmId)
      cut == WebFold(Cut, s, NavTree(s, top))
      s1 == SetWebPageAt(cut, top, [step |-> step + 1, lost |-> {x \in WebPageAt(s, top).lost : x <= step}])
      mine == SelectSeq(entries, LAMBDA x : x.step <= step)
  IN IF isReplacing THEN SetWebPage(s, [entries |-> [entries EXCEPT ![at] = [entry EXCEPT !.step = entries[at].step]], entry |-> at])
     ELSE SetWebPage(s1, [entries |-> Append(mine, [entry EXCEPT !.step = step + 1]), entry |-> Len(mine) + 1])
\* Gives an entry of the current page's history, and those that share its document, the one that a traversal or a reload made.
NavReturn(s, at, doc) ==
  LET entries == WebHistoryOf(s)
      shared == [i \in DOMAIN entries |-> IF entries[i].doc = entries[at].doc THEN [entries[i] EXCEPT !.doc = doc] ELSE entries[i]]
  IN WebShowState(SetWebPage(s, [entries |-> WebWhole(shared), entry |-> at]), entries[at].state)
WebTraverseLater(s, delta) ==
  LET top == WebTopPage(s, s.realmId)
      isQueued == \E i \in DOMAIN WebState(s).tasks : WebState(s).tasks[i].page = top /\ WebState(s).tasks[i].task.kind = "traverse"
      task == [kind |-> "traverse", delta |-> delta, from |-> s.realmId, target |-> IF isQueued THEN Absent ELSE NavStepsAway(s, top, delta)]
  IN IF delta = 0 THEN NavReload(s) ELSE WebInPage(s, top, LAMBDA t : WebAddTimer(t, NumFromInt(0), task)).s
\* The step that is some steps away from a traversable's current one, as a set that is empty without one.
NavStepsAway(s, top, delta) ==
  LET steps == NavSteps(s, top)
      now == WebPageAt(s, top).step
  IN {x \in steps : Cardinality({y \in steps : y <= x}) = Cardinality({y \in steps : y <= now}) + delta}
NavReload(s) == NavReloadWith(s, NavEntry(s).saved, 0)
NavReloadWith(s, saved, tracker) ==
  LET entry == NavEntry(s)
      at == WebEntryAt(s)
      url == WebParseUrl(entry.url, Empty).url
      fired == NaviFire(s, "reload", url, FALSE, [NaviRequest EXCEPT !.saved = saved, !.tracker = tracker])
      kept == IF tracker = 0 THEN fired.s ELSE SetWebPage(fired.s, [entries |-> [WebHistoryOf(fired.s) EXCEPT ![at].saved = saved], entry |-> at])
  IN IF WebPage(s).isUnloading THEN s ELSE IF ~fired.v \/ WebPage(fired.s).isClosed THEN fired.s
     ELSE NavStart(kept, s.realmId, url, [entry.how EXCEPT !.isReload = TRUE, !.at = 0, !.asker = s.realmId])
\* Goes some steps of a traversable's history (§7.4.4), in its top page.
WebRunTraverse(s, task) ==
  LET target == IF task.target = Absent THEN NavStepsAway(s, s.realmId, task.delta) ELSE task.target \cap NavSteps(s, s.realmId)
      step == CHOOSE x \in target : TRUE
  IN IF target = {} THEN s ELSE IF ~NavMayReach(s, task.from, step) THEN s ELSE NavTraverseTo(s, step, task.from, TRUE)
\* Whether a page's sandbox lets it change every page that a step of the current page's history changes (§7.4.6.1).
NavPlaceAt(entries, step) == Len(SelectSeq(entries, LAMBDA x : x.step <= step))
NavMayReach(s, from, step) ==
  LET changed == SelectSeq(NavTree(s, s.realmId), LAMBDA id : LET t == EnterRealm(s, id) IN NavPlaceAt(WebHistoryOf(t), step) \notin {0, WebEntryAt(t)})
  IN \A i \in DOMAIN changed : NavMay(EnterRealm(s, from), changed[i])
\* Goes to a step for the page that asks, telling the navigation API of each page that changes if isFiring. The top page's can cancel the whole.
NavTraverseTo(s, step, asker, isFiring) ==
  LET Told(t, at) ==
        LET entry == WebHistoryOf(t)[at] IN
        IF isFiring /\ NavSameOrigin(entry.origin, WebHistoryOf(t)[WebEntryAt(t)].origin) THEN NaviFire(t, "traverse", WebParseUrl(entry.url, Empty).url, entry.doc = WebPage(t).document, [NaviRequest EXCEPT !.entry = entry]) ELSE [s |-> t, v |-> TRUE]
      Place(t) == NavPlaceAt(WebHistoryOf(t), step)
      \* The pages whose documents go away, with those of their frames.
      Crosses(t, id) == LET u == EnterRealm(t, id) IN Place(u) # 0 /\ (IF Place(u) = 0 THEN FALSE ELSE WebHistoryOf(u)[Place(u)].doc # WebPage(u).document)
      crossing == WebUnique(ConcatMap(SelectSeq(NavTree(s, s.realmId), LAMBDA id : Crosses(s, id)), LAMBDA id : NavTree(s, id)), 1, <<>>)
      first == IF s.realmId \in Range(crossing) THEN NavWarnEach(s, <<s.realmId>>) ELSE s
      own == IF Place(first) \in {0, WebEntryAt(first)} THEN [s |-> first, v |-> TRUE] ELSE Told(first, Place(first))
      warned == NavWarnEach(own.s, SelectSeq(crossing, LAMBDA id : id # s.realmId))
      Visit(state, id) ==
        IF WebPageAt(state, id).isClosed THEN state ELSE
        LET t == EnterRealm(state, id)
            at == Place(t)
            told == IF id = s.realmId THEN [s |-> t, v |-> TRUE] ELSE Told(t, at)
        IN IF at \in {0, WebEntryAt(t)} THEN state ELSE EnterRealm(IF told.v /\ ~WebPage(told.s).isClosed THEN NavVisit(told.s, at, asker) ELSE told.s, state.realmId)
  IN IF ~own.v \/ WebPage(own.s).isClosed THEN own.s ELSE WebFold(Visit, SetWebPage(warned, [step |-> step]), NavTree(warned, s.realmId))
NavVisit(given, at, asker) ==
  LET halted == NavHalt(given, given.realmId)
      s == IF WebHistoryOf(given)[at].doc = WebPage(given).document THEN HeldSave(halted, FALSE) ELSE given
      entries == WebHistoryOf(s)
      entry == entries[at]
      doc == WebPage(s).document
      old == WebDocumentUrl(s, doc)
      url == WebParseUrl(entry.url, Empty).url
      s1 == NaviUpdate(PassageNoted(WebShowState(SetSlots(SetWebPage(TrailCommit(WebTargetSet(s, doc, Absent), entry.url, N("traverse")), [entries |-> entries, entry |-> at]), doc, [url |-> entry.url]), entry.state), entry.how.directive), "traverse")
      popped == WebFireWith(s1, Intrinsic(s1, "GlobalObject"), "PopStateEvent", N("popstate"), [state |-> WebPage(s1).shownState]).s
      restored == HeldVisited(popped, entry.id)
      isHashed == url.fragment # old.fragment /\ WebWriteUrlWithout(url) = WebWriteUrlWithout(old)
  IN IF entry.doc # doc THEN NavStart(s, s.realmId, url, [entry.how EXCEPT !.at = at, !.isReload = FALSE, !.isReplacing = TRUE, !.asker = asker])
     ELSE IF isHashed THEN WebHashChange(restored, [old |-> WebWriteUrl(old), new |-> entry.url]) ELSE restored
Window_get_history(s, this) == WebSame(s, WebPage(s).document, "history", "History", [page |-> s.realmId])
WebHistoryIn(s, this, Run(_)) == LET page == O(s, this).slots.page IN IF WebPageAt(s, page).isClosed THEN WebThrow(s, "SecurityError") ELSE WebInPage(s, page, Run)
History_get_length(s, this) == WebHistoryIn(s, this, LAMBDA t : Ok(t, IntV(Cardinality(NavSteps(t, WebTopPage(t, t.realmId))))))
WebUpdateHistory(s, a, isReplacing) ==
  LET doc == WebPage(s).document
      message == WebSerializeStored(s, a[1])
      parsed == IF a[3] \in {Null, Absent, EmptyStr} THEN [ok |-> TRUE, url |-> WebDocumentUrl(s, doc)] ELSE WebEncodingParse(message.s, doc, a[3].value)
      type == IF isReplacing \/ WebPage(s).isInitial THEN "replace" ELSE "push"
      fired == NaviFire(message.s, type, parsed.url, TRUE, [NaviRequest EXCEPT !.classic = <<Val(message)>>])
  IN IF IsAbrupt(message) THEN message ELSE IF ~parsed.ok THEN WebThrow(message.s, "SecurityError") ELSE IF ~WebCanRewrite(WebDocumentUrl(s, doc), parsed.url) THEN WebThrow(message.s, "SecurityError")
     ELSE IF WebPage(s).isUnloading THEN message ELSE Ok(IF fired.v /\ ~WebPage(fired.s).isClosed THEN NaviMove(fired.s, parsed.url, <<Val(message)>>, type, Absent) ELSE fired.s, Undefined)

\* The Window that a name chooses (§7.3.1.7), as [s, v, isNew], where v is a page, or 0 for none.
NavChoose(s, name, isAlone) ==
  LET word == WebLower(name)
      here == s.realmId
      flags == WebPage(s).flags
      named == {id \in DOMAIN s.realms : ~WebPageAt(s, id).isClosed /\ ~WebPageAt(s, id).isClosing /\ WebPageAt(s, id).name = Str(name)}
      top == WebTopPage(s, here)
      below == {id \in named : id = here \/ NavIsAbove(s, here, id)}
      beside == {id \in named : WebTopPage(s, id) = top}
      around == {id \in named \ beside : WebPageAt(s, WebTopPage(s, id)).group = WebPageAt(s, top).group /\ NavKnows(s, id)}
      found == IF below # {} THEN below ELSE IF beside # {} THEN beside ELSE around
      isCut == SealCuts(s) \/ WebPage(s).nonce # <<>>
      opened == WebOpenPage(s, Null, IF isAlone \/ isCut THEN Null ELSE WebProxy(s, here), IF isCut \/ word = N("_blank") THEN EmptyStr ELSE Str(name))
      copied == IF isAlone \/ isCut THEN opened.s ELSE StorageCopy(opened.s, here, opened.v)
      Found(id) == [s |-> s, v |-> id, isNew |-> FALSE]
  IN CASE word \in {<<>>, N("_self")} -> Found(here)
       [] word = N("_parent") -> Found(WebParentPage(s, here))
       [] word = N("_top") -> Found(WebTopPage(s, here))
       [] word # N("_blank") /\ found # {} -> Found(CHOOSE id \in found : \A other \in found : id <= other)
       [] "auxiliary" \in flags \/ WebState(s).leaving > 0 -> Found(0)
       [] OTHER -> [s |-> copied, v |-> opened.v, isNew |-> TRUE, isCut |-> isCut]
\* Whether the current page is familiar with another (§7.3.1.6).
NavKnows(s, id) ==
  LET opener == WebPageAt(s, id).opener
      IsLike(other) == NavSameOrigin(NavOriginAt(s, s.realmId), NavOriginAt(s, other))
  IN \/ IsLike(id) \/ WebTopPage(s, s.realmId) = id
     \/ (IF opener = Null THEN FALSE ELSE IF WebPageOf(s, opener) = 0 THEN FALSE ELSE NavKnows(s, WebPageOf(s, opener)))
     \/ \E above \in 1..Len(s.realms) : IF WebPageAt(s, above).isClosed THEN FALSE ELSE NavIsAbove(s, above, id) /\ IsLike(above)

\* The window open steps (§7.2.2.1). A window's features are a sequence of <<name, value>>.
WebIsSeparator(c) == c \in {9, 10, 12, 13, 32, 44, 61}
WebFeatures(units, i, acc) ==
  LET from == WebSkip(units, i, {9, 10, 12, 13, 32, 44, 61})
      end == WebFirstOf(units, {9, 10, 12, 13, 32, 44, 61}, from)
      word == SubSeq(units, from, end - 1)
      name == CASE word = N("screenx") -> N("left") [] word = N("screeny") -> N("top") [] word = N("innerwidth") -> N("width") [] word = N("innerheight") -> N("height") [] OTHER -> word
      mark == WebSkip(units, end, {9, 10, 12, 13, 32})
      isGiven == IF mark > Len(units) THEN FALSE ELSE units[mark] = 61
      start == WebSkip(units, mark, {9, 10, 12, 13, 32, 61})
      stop == WebFirstOf(units, {9, 10, 12, 13, 32, 44, 61}, start)
  IN IF i > Len(units) \/ word = <<>> THEN acc
     ELSE IF isGiven THEN WebFeatures(units, stop, Append(acc, <<name, SubSeq(units, start, stop - 1)>>)) ELSE WebFeatures(units, mark, Append(acc, <<name, <<>>>>))
\* The last value of a feature, or Absent, and whether it is on.
WebFeature(features, name) == LET found == SelectSeq(features, LAMBDA x : x[1] = name) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
WebLeadingInt(units) ==
  LET from == WebSkip(units, 1, {9, 10, 12, 13, 32})
      isSigned == IF from > Len(units) THEN FALSE ELSE units[from] \in {43, 45}
      start == IF isSigned THEN from + 1 ELSE from
      digits == SubSeq(units, start, WebSkip(units, start, 48..57) - 1)
  IN IF digits = <<>> THEN 0 ELSE IF isSigned /\ units[from] = 45 THEN 0 - WebDigitsOf(digits) ELSE WebDigitsOf(digits)
WebHasFeature(features, name, default) ==
  LET value == WebFeature(features, name) IN IF value = Absent THEN default ELSE value \in {<<>>, N("yes"), N("true")} \/ WebLeadingInt(value) # 0
WebIsPopup(features) ==
  LET Is(name, default) == WebHasFeature(features, name, default) IN
  /\ features # <<>>
  /\ IF WebFeature(features, N("popup")) # Absent THEN Is(N("popup"), FALSE)
     ELSE (~Is(N("location"), FALSE) /\ ~Is(N("toolbar"), FALSE)) \/ ~Is(N("menubar"), FALSE) \/ ~Is(N("resizable"), TRUE) \/ ~Is(N("scrollbars"), FALSE) \/ ~Is(N("status"), FALSE)
Window_open(s, this, a) == WebInPage(s, WebPageOf(s, this), LAMBDA t : WebOpenIn(t, a))
\* Deviation from HTML: the navigable is chosen from the window that open() is called on, as browsers do, and not from the entry global object's.
WebOpenIn(s, a) ==
  LET isEmpty == a[1].value = <<>>
      entry == WebEntryPage(s)
      parsed == IF isEmpty THEN WebParseUrl(N("about:blank"), Empty) ELSE WebEncodingParse(s, WebPageAt(s, entry).document, a[1].value)
      all == WebFeatures(WebLower(a[3].value), 1, <<>>)
      isHiding == WebHasFeature(all, N("noreferrer"), FALSE)
      isAlone == isHiding \/ WebHasFeature(all, N("noopener"), FALSE)
      features == SelectSeq(all, LAMBDA x : x[1] \notin {N("noopener"), N("noreferrer")})
      target == IF a[2].value = <<>> THEN N("_blank") ELSE a[2].value
      isWord == WebLower(target) \in {N("_self"), N("_parent"), N("_top")}
      chosen == NavChoose(s, target, isAlone)
      id == chosen.v
      Side(name) == LET value == WebFeature(features, name) IN IF value = Absent THEN Absent ELSE WebLeadingInt(value)
      Held(value, least, default) == IF value = Absent THEN default ELSE IF value = 0 /\ least > 0 THEN default ELSE IF value < least THEN least ELSE value
      sized == SetWebPageAt(chosen.s, id, [isPopup |-> WebIsPopup(features), bounds |-> <<Held(Side(N("left")), 0, 0), Held(Side(N("top")), 0, 0), Held(Side(N("width")), 100, NumToInt(CssViewport[1])), Held(Side(N("height")), 100, NumToInt(CssViewport[2]))>>])
      policy == IF isHiding THEN N("no-referrer") ELSE <<>>
      how == [NavPlain EXCEPT !.policy = policy, !.from = NavFrom(EnterRealm(s, entry), policy)]
      isBlank == parsed.url.scheme = N("about") /\ WebWritePath(parsed.url) = N("blank")
      blank == SetSlots(sized, WebPageAt(sized, id).document, [url |-> WebWriteUrl(parsed.url)])
      opener == IF isAlone \/ id = s.realmId THEN chosen.s ELSE SetWebPageAt(chosen.s, id, [opener |-> WebProxy(s, s.realmId)])
  IN CASE WebState(s).leaving > 0 -> Ok(s, Null)
       [] ~parsed.ok -> WebThrow(s, "SyntaxError")
       [] id = 0 -> Ok(chosen.s, Null)
       [] chosen.isNew -> Ok(FocusSoon(UserConsume(IF isBlank THEN blank ELSE NavGo(sized, id, parsed.url, how), entry), id), IF isAlone \/ chosen.isCut THEN Null ELSE WebProxy(sized, id))
       [] ~isEmpty /\ ~NavMay(s, id) -> WebThrow(s, "SecurityError")
       [] OTHER -> Ok(IF isEmpty THEN opener ELSE NavGo(opener, id, parsed.url, how), IF isAlone /\ ~isWord THEN Null ELSE WebProxy(s, id))
\* Closing (§7.2.2.1), whose task unloads the page.
Window_get_closed(s, this) == LET page == WebPageAt(s, WebPageOf(s, this)) IN Ok(s, Bool(page.isClosed \/ page.isClosing))
Window_close(s, this, a) ==
  LET id == WebPageOf(s, this)
      page == WebPageAt(s, id)
      isOwn == page.isOpened \/ Cardinality(NavSteps(s, id)) = 1
      caller == EnterRealm(s, WebCallingPage(s))
  IN Ok(IF page.isClosed \/ page.isClosing \/ page.container # Null \/ page.portalled # "none" \/ ~isOwn \/ ~NavMay(caller, id) \/ ~NavKnows(caller, id) THEN s
        ELSE WebInPage(SetWebPageAt(s, id, [isClosing |-> TRUE]), id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "close"])).s, Undefined)
NavRunClose(s) == LET warned == NavWarn(s) IN IdpClosed(SetWebPage(FocusBehind(NavLeave(DockLeave(IF WebPage(s).isShowing /\ ~WebPage(s).isDocked THEN warned ELSE s, s.realmId), s.realmId), s.realmId), [opener |-> Null]), WebProxy(s, s.realmId), FALSE)
\* Whether a page is on its way to another document.
NavIsGoing(s, id) == \E i \in DOMAIN WebState(s).tasks : LET task == WebState(s).tasks[i].task IN task.kind \in {"page", "pageGot"} /\ (IF task.kind \in {"page", "pageGot"} THEN task.navigation = WebPageAt(s, id).navigation ELSE FALSE)
\* Cancels the navigation that a page waits for.
NavHalt(s, id) == IF NavIsGoing(s, id) THEN WebInPage(s, id, LAMBDA t : [s |-> NavStay(SetWebPage(t, [navigation |-> 0]))]).s ELSE s
\* Whether a page waits for the document of a traversal, which no navigation cancels.
NavIsReturning(s, id) == \E i \in DOMAIN WebState(s).tasks : LET task == WebState(s).tasks[i].task IN IF task.kind \in {"page", "pageGot"} THEN task.navigation = WebPageAt(s, id).navigation /\ task.how.at # 0 ELSE FALSE
Window_stop(s, this, a) == Ok(NavStop(s, WebPageOf(s, this)), Undefined)
\* Stops loading a page and the pages of its frames (§7.5), and forms that would navigate it (https://github.com/whatwg/html/issues/3730).
NavStop(given, top) ==
  LET Stop(u, id) ==
        LET t == WebInPage(u, id, LAMBDA inner : [s |-> NavCancel(NaviAbortAll(inner))]).s
            stopped == SourceStop(MarkupAbort(t, WebPageAt(t, id).document), id)
        IN SetWebPageAt(WebInPage(stopped, id, LAMBDA inner : [s |-> NavStay(inner)]).s, id, [navigation |-> IF WebPageAt(t, id).isUnloading THEN WebPageAt(t, id).navigation ELSE 0])
      IsPlanned(timer) == IF timer.task.kind = "navigate" THEN timer.task.target = top ELSE FALSE
      s == SetWebState(given, [tasks |-> SelectSeq(WebState(given).tasks, LAMBDA timer : ~IsPlanned(timer))])
  IN WebFold(Stop, s, NavTree(s, top))
\* Cancels the current page's requests: an XMLHttpRequest hears of its abort, a fetch fails, and a file that an element waits for never comes.
NavCancel(s) ==
  LET IsMine(timer) ==
        timer.page = s.realmId /\ (timer.task.kind \in {"xhr", "xhrGot", "xhrPart", "xhrEnd", "fetched", "fetchGot", "bodyPart", "bodyEnd", "drawn", "outer"} \/ (timer.task.kind = "image" /\ (IF timer.task.kind = "image" THEN timer.task.step = "loaded" ELSE FALSE)))
      mine == SelectSeq(WebState(s).tasks, IsMine)
      delays == {mine[i].task.delay : i \in {i \in DOMAIN mine : "delay" \in DOMAIN mine[i].task}}
      s1 == SetWebPage(SetWebState(s, [tasks |-> SelectSeq(WebState(s).tasks, LAMBDA timer : ~IsMine(timer))]), [delays |-> WebPage(s).delays \ delays])
      Cancel(t, timer) ==
        LET task == timer.task IN
        CASE task.kind \in {"xhr", "xhrGot", "xhrPart", "xhrEnd"} -> IF Xhr(t, task.xhr).fetch # task.fetch THEN t ELSE XMLHttpRequest_abort(t, task.xhr, <<>>).s
          [] task.kind = "fetched" -> WebAddTimer(t, NumFromInt(0), [kind |-> "fetchGot", cell |-> task.cell, r |-> [kind |-> "error"], size |-> 0, start |-> WebNowNumber(t), url |-> task.plan.urls[1], initiator |-> N("fetch")]).s
          [] task.kind = "fetchGot" -> WebAddTimer(t, NumFromInt(0), [task EXCEPT !.r = [kind |-> "error"]]).s
          [] task.kind = "bodyEnd" -> WebAddTimer(t, NumFromInt(0), [task EXCEPT !.isError = TRUE]).s
          [] OTHER -> t
  IN IF mine = <<>> THEN s ELSE WebFold(Cancel, s1, mine)

\* Following a hyperlink (§4.6.4) and submitting a form (§4.10.22.3).
NavTargetOf(s, element, given) ==
  LET bases == SelectSeq(WebDescendants(s, O(s, element).slots.doc), LAMBDA node : WebIsHtml(s, node, {N("base")}) /\ WebHasAttr(s, node, N("target")))
      own == IF given # Absent THEN given ELSE IF WebHasAttr(s, element, N("target")) THEN WebAttrOf(s, element, N("target")) ELSE IF bases = <<>> THEN <<>> ELSE WebAttrOf(s, bases[1], N("target"))
  IN IF Range(own) \cap {9, 10, 13} # {} /\ 60 \in Range(own) THEN N("_blank") ELSE own
NavFollow(s, element, url, target, how) ==
  LET rels == WebRels(s, element)
      isAlone == rels \cap {N("noopener"), N("noreferrer")} # {} \/ (N("opener") \notin rels /\ WebLower(target) = N("_blank"))
      chosen == NavChoose(s, target, isAlone)
      policy == IF N("noreferrer") \in rels THEN N("no-referrer") ELSE WebLower(WebAttrOr(s, element, N("referrerpolicy"), <<>>))
      known == IF policy \in NetPolicies THEN policy ELSE <<>>
      going == [how EXCEPT !.policy = known, !.element = IF how.element = Null THEN element ELSE how.element]
      task == [kind |-> "navigate", url |-> url, target |-> chosen.v, how |-> [going EXCEPT !.from = NavFrom(s, known)], form |-> element, client |-> s.realmId]
      added == WebAddTimer(EnterRealm(chosen.s, chosen.v), NumFromInt(0), task)
      gone == IF ~WebIsHtml(s, element, {N("form")}) THEN NavGo(chosen.s, chosen.v, url, going) ELSE SetSlots(EnterRealm(added.s, s.realmId), element, [planned |-> added.v])
  IN IF chosen.v = 0 THEN s ELSE IF chosen.isNew THEN UserConsume(gone, WebPageOfNode(s, element)) ELSE gone
\* Downloads what a hyperlink names (§4.6.5), which this host has no folder to put in. A page without a server has nothing to ask.
NavDownload(s, link, url) ==
  LET options == [ScriptElementOptions(s, link) EXCEPT !.credentials = N("include"), !.integrity = <<>>, !.destination = <<>>]
  IN IF WebServed.origin = <<>> \/ ~NetIsHttp(url) THEN s ELSE ScriptGet(s, url, [mode |-> N("no-cors")] @@ options, WebState(s).time).s
WebFollow(s, link, isByUser) ==
  LET url == WebLinkUrl(s, link)
      told == IF url.ok THEN BeaconPing(s, link, url.url) ELSE s
      name == WebAttrOr(s, link, N("download"), <<>>)
      asked == NaviFire(told, "push", url.url, FALSE, [NaviRequest EXCEPT !.element = link, !.isByUser = isByUser, !.file = Str(name)])
  IN IF ~url.ok THEN s ELSE IF WebHasAttr(s, link, N("download")) THEN IF "downloads" \in WebPage(s).flags THEN told ELSE IF asked.v THEN NavDownload(asked.s, link, url.url) ELSE asked.s ELSE NavFollow(told, link, url.url, NavTargetOf(s, link, Absent), [NavPlain EXCEPT !.isByUser = isByUser])
NavRunFollow(s, task, order) ==
  IF WebSlotOr(s, task.form, "planned", 0) # order THEN s ELSE WebInPage(s, task.client, LAMBDA t : [s |-> NavGo(t, task.target, task.url, task.how)]).s
\* Submits a form whose submit event let it, or that a script submitted.
\* The encoding that a form is submitted in (HTML §4.10.22.5).
NavFormCharset(s, form) ==
  LET given == WebAttrOrAbsent(s, form, N("accept-charset"))
      labels == IF given = Absent THEN <<>> ELSE WebTokens(given)
      known == SelectSeq([i \in DOMAIN labels |-> EncodingGet(labels[i])], LAMBDA name : name # Absent)
  IN EncodingOutput(CASE given = Absent -> WebCharset(s, O(s, form).slots.doc) [] known = <<>> -> "UTF-8" [] OTHER -> known[1])
NavSubmit(s, form, submitter, isByUser) ==
  LET doc == O(s, form).slots.doc
      Of(name) == IF submitter # form /\ WebHasAttr(s, submitter, N("form") \o name) THEN WebAttrOf(s, submitter, N("form") \o name) ELSE WebAttrOf(s, form, name)
      charset == NavFormCharset(s, form)
      list == FormEntries(s, form, submitter, charset)
      word == WebLower(Of(N("method")))
      method == IF word \in {N("post"), N("dialog")} THEN word ELSE N("get")
      action == IF Of(N("action")) = <<>> THEN O(s, doc).slots.url ELSE Of(N("action"))
      parsed == WebEncodingParse(s, doc, action)
      url == parsed.url
      Text(entry) == IF IsObject(entry.value) THEN O(list.s, entry.value).slots.name.value ELSE entry.value.value
      pairs == [i \in DOMAIN list.v |-> <<FormNewlines(list.v[i].name), FormNewlines(Text(list.v[i]))>>]
      query == WebWriteFormAs(pairs, charset)
      plain == ConcatMap(pairs, LAMBDA pair : pair[1] \o <<61>> \o pair[2] \o <<13, 10>>)
      kind == WebLower(Of(N("enctype")))
      id == WebNextId(list.s)
      digits == IntUnits(id.v)
      boundary == N("----tla-ts-form-boundary-") \o Repeat(48, 16 - Len(digits)) \o digits
      body == CASE kind = N("multipart/form-data") -> [type |-> N("multipart/form-data; boundary=") \o boundary, bytes |-> FetchMultipart(id.s, list.v, boundary, charset)]
                [] kind = N("text/plain") -> [type |-> kind, bytes |-> EncodingHtml(charset, plain)]
                [] OTHER -> [type |-> N("application/x-www-form-urlencoded"), bytes |-> query]
      isHttp == url.scheme \in {N("http"), N("https")}
      isMail == url.scheme = N("mailto")
      Spaced(units) == ConcatMap(units, LAMBDA c : IF c = 43 THEN N("%20") ELSE <<c>>)
      mail == IF kind = N("text/plain") THEN WebPercentEncode(plain, WebUserinfoSet) ELSE query
      final == CASE method = N("get") /\ (isHttp \/ url.scheme = N("data")) -> [url EXCEPT !.query = query]
                 [] isMail -> [url EXCEPT !.query = IF method = N("get") THEN Spaced(query) ELSE (IF @ \in {Empty, <<>>} THEN <<>> ELSE Append(@, 38)) \o N("body=") \o mail]
                 [] OTHER -> url
      target == IF submitter # form /\ WebHasAttr(s, submitter, N("formtarget")) THEN WebAttrOf(s, submitter, N("formtarget")) ELSE Absent
      isEarly == ~WebPageAt(s, WebPageOfNode(s, form)).isLoaded
      how == [NavPlain EXCEPT !.isForm = TRUE, !.isByUser = isByUser, !.body = IF method = N("post") /\ isHttp THEN body ELSE Absent, !.data = IF method = N("post") THEN list.v ELSE Absent, !.element = submitter, !.isReplacing = isEarly /\ NavTargetOf(s, form, target) = <<>>]
      dialog == WebAncestor(s, form, {N("dialog")})
      result == CASE submitter = form -> Null [] WebIsHtml(s, submitter, {N("input")}) /\ WebInputType(s, submitter) = N("image") -> Str(JoinUnits(WebPointOf(s, submitter), <<44>>))
                  [] OTHER -> LET value == WebAttrOrAbsent(s, submitter, N("value")) IN IF value = Absent THEN Null ELSE Str(value)
      CanGo(state) == WebPageOfNode(state, form) # 0 /\ WebIsConnected(state, form)
  IN CASE ~CanGo(s) \/ "forms" \in WebPageAt(s, WebPageOfNode(s, form)).flags \/ list.v = Absent -> s
       [] ~CanGo(list.s) -> list.s
       [] method = N("dialog") -> IF dialog = Null THEN list.s ELSE IF ~WebHasAttr(s, dialog, N("open")) THEN list.s ELSE WebCloseDialog(list.s, dialog, result, Null)
       [] ~parsed.ok -> list.s
       [] OTHER -> WebInPage(id.s, WebPageOfNode(s, form), LAMBDA t : [s |-> NavFollow(t, form, final, NavTargetOf(t, form, target), how)]).s
FormNewlines(units) ==
  LET Turn(i) == CASE units[i] = 10 -> IF i > 1 /\ (IF i > 1 THEN units[i - 1] = 13 ELSE FALSE) THEN <<>> ELSE <<13, 10>> [] units[i] = 13 -> <<13, 10>> [] OTHER -> <<units[i]>>
  IN IF Range(units) \cap {10, 13} = {} THEN units ELSE ConcatMap([i \in DOMAIN units |-> i], Turn)
HTMLFormElement_submit(s, this, a) == Ok(NavSubmit(s, this, this, FALSE), Undefined)

\* Cross-origin access to a Window or Location (§7.2.1), which the page of another origin has.
NavOpenNames(isWindow) ==
  IF isWindow THEN <<SV("window"), SV("self"), SV("location"), SV("close"), SV("closed"), SV("focus"), SV("blur"), SV("frames"), SV("length"), SV("top"), SV("opener"), SV("parent"), SV("postMessage")>>
  ELSE <<SV("href"), SV("replace")>>
NavQuietNames == <<SV("then"), SymToStringTag, SymHasInstance, SymIsConcatSpreadable>>
NavPageOfForeign(s, this) == IF O(s, this).slots.iface = "Window" THEN WebPageOf(s, this) ELSE WebHomeOf(s, this)
\* A copy of a function in the current realm, which the object keeps for each page that asks.
NavCopy(s, f) ==
  IF f = Undefined THEN [s |-> s, v |-> f] ELSE LET made == Alloc(s, [O(s, f) EXCEPT !.proto = Intrinsic(s, "FunctionPrototype"), !.slots.realm = s.realmId]) IN [s |-> made.s, v |-> made.v]
\* A window's own members as the page got them, which it can have replaced since.
NavPristine(s, id, k) ==
  LET rows == SelectSeq(WebRealmMembers, LAMBDA row : row.o = "GlobalObject" /\ row.k = k)
      page == EnterRealm(s, id)
  IN IF k \notin Range(NavOpenNames(TRUE)) \/ HasProp(O(s, Intrinsic(page, "WebOwnWindow")), k) \/ rows = <<>> THEN s
     ELSE WebInPage(s, id, LAMBDA t : [s |-> AddWebProperty(t, [rows[1] EXCEPT !.o = "WebOwnWindow"])]).s
NavForeignOwn(given, this, k) ==
  LET isWindow == O(given, this).slots.iface = "Window"
      id == NavPageOfForeign(given, this)
      s == IF isWindow THEN NavPristine(given, id, k) ELSE given
      kept == WebSlotOr(s, this, "foreign", <<>>)
      key == <<s.realmId, k>>
      \* Deviation from HTML: a method that the page replaced by something else stays the method, as the page's own value would leak.
      own == OrdinaryGetOwnProperty(O(s, IF isWindow THEN Intrinsic(EnterRealm(s, id), "WebOwnWindow") ELSE this), k)
      desc == IF own # Absent THEN own ELSE OrdinaryGetOwnProperty(O(s, Intrinsic(EnterRealm(s, id), IF isWindow THEN "WebWindowPrototype" ELSE "WebLocationPrototype")), k)
      isMethod == desc.value # Absent
      value == NavCopy(s, desc.value)
      get == IF k = SV("href") THEN [s |-> s, v |-> Undefined] ELSE NavCopy(s, desc.get)
      set == IF k \in {SV("href"), SV("location")} THEN NavCopy(get.s, desc.set) ELSE [s |-> get.s, v |-> Undefined]
      made == IF isMethod THEN DataDesc(value.v, FALSE, FALSE, TRUE) ELSE AccessorDesc(get.v, set.v, FALSE, TRUE)
      s1 == IF isMethod THEN value.s ELSE set.s
      named == IF isWindow /\ IsString(k) THEN WebFrameNamed(s, id, k.value) ELSE <<>>
  IN CASE k \in Range(NavOpenNames(isWindow)) -> IF key \in DOMAIN kept THEN Ok(s, kept[key]) ELSE Ok(SetSlots(s1, this, [foreign |-> (key :> made) @@ kept]), made)
       [] named # <<>> -> Ok(s, DataDesc(WebProxy(s, named[1]), FALSE, FALSE, TRUE))
       [] k \in Range(NavQuietNames) -> Ok(s, DataDesc(Undefined, FALSE, FALSE, TRUE))
       [] OTHER -> WebThrow(s, "SecurityError")
\* Reads a property that has only a setter (CrossOriginGet, §7.2.3.5).
NavUnreadable(s, this) == IF NavIsNear(s, s.realmId, NavPageOfForeign(s, this)) THEN Ok(s, Undefined) ELSE WebThrow(s, "SecurityError")
\* The internal methods of a Window or Location that pages of different origins can reach.
NavForeign(given, m, this, args) ==
  LET slots == O(given, this).slots
      isWindow == slots.iface = "Window"
      id == NavPageOfForeign(given, this)
      \* A read of a property tells its receiver as well.
      s == IF isWindow /\ (m = "set" \/ (m = "getOwn" /\ Len(args) > 1)) THEN SealAccessed(given, id, args[1]) ELSE given
      isNear == NavIsNear(s, s.realmId, id)
      isIndex == isWindow /\ IsArrayIndex(args[1])
      frames == WebFrames(s, WebPageAt(s, id).document)
      at == StrToNum(args[1].value)
      isFrame == at.k = "int" /\ (IF at.k = "int" THEN at.i < Len(frames) ELSE FALSE)
      frame == DataDesc(WebProxy(s, frames[at.i + 1]), FALSE, TRUE, TRUE)
      own == CASE isIndex /\ isFrame -> Ok(s, frame)
               [] isIndex -> IF isNear THEN Ok(s, Absent) ELSE WebThrow(s, "SecurityError")
               [] isNear -> Ok(s, OrdinaryGetOwnProperty(O(s, this), args[1]))
               [] OTHER -> NavForeignOwn(s, this, args[1])
      setter == Val(own).set
      called == Call(own.s, setter, args[3], <<args[2]>>)
      indices == [i \in 1..Len(frames) |-> Index(NumFromInt(i - 1))]
      opened == NavOpenNames(isWindow) \o NavQuietNames
  IN CASE m = "getOwn" -> own
       [] m = "define" -> IF ~isNear THEN WebThrow(s, "SecurityError") ELSE IF isIndex THEN Ok(s, False) ELSE OrdinaryDefineOwnProperty(s, this, args[1], args[2])
       [] m = "set" ->
            IF isNear THEN IF IsAbrupt(own) THEN own ELSE OrdinarySetWithOwnDescriptor(own.s, this, args[1], args[2], args[3], Val(own))
            ELSE IF IsAbrupt(own) THEN own ELSE IF IsDataDescriptor(Val(own)) THEN WebThrow(own.s, "SecurityError") ELSE IF setter = Undefined THEN WebThrow(own.s, "SecurityError")
            ELSE IF IsAbrupt(called) THEN called ELSE Ok(called.s, True)
       [] m = "delete" ->
            IF ~isNear THEN WebThrow(s, "SecurityError") ELSE IF isIndex THEN Ok(s, Bool(~isFrame))
            ELSE IF Val(own) = Absent THEN Ok(s, True) ELSE IF Val(own).configurable = False THEN Ok(s, False) ELSE Ok(SetO(s, this, DropProp(O(s, this), args[1])), True)
       [] m = "keys" -> Ok(s, (IF isWindow THEN indices ELSE <<>>) \o (IF isNear THEN OwnKeysOf(O(s, this)) ELSE opened))
       [] OTHER -> Ok(s, IF isNear THEN O(s, this).proto ELSE Null)
