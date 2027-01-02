\* Preloaded resources (HTML §4.6.7.17, https://html.spec.whatwg.org/multipage/links.html#link-type-preload) and a document's Link
\* headers (§4.2.4.5). The page's preloads are a list of [key, integrity, ready, r], where r is the response that comes at ready, and primer the link element or Null.
PrimeKey(q) == <<WebWriteUrl(q.urls[1]), q.destination, q.mode, q.credentials>>
PrimeHas(s, url) == WebPage(s).preloads # <<>> /\ LET units == WebWriteUrl(url) IN \E i \in DOMAIN WebPage(s).preloads : WebPage(s).preloads[i].key[1] = units
\* The preloaded resource that a request consumes, or Absent.
PrimeFind(s, q) ==
  LET key == PrimeKey(q)
      asked == IntegrityItems(q.integrity)
      found == SelectSeq(WebPage(s).preloads, LAMBDA one : one.key = key /\ (asked = <<>> \/ Range(asked) = Range(IntegrityItems(one.integrity))))
  IN IF WebPage(s).preloads = <<>> THEN Absent
     ELSE IF Len(q.urls) # 1 \/ q.method # N("GET") \/ q.mode \notin {N("cors"), N("no-cors"), N("same-origin")} \/ WebFieldOr(q, "client", s.realmId) # s.realmId THEN Absent
     ELSE IF found = <<>> THEN Absent ELSE IF CspIsGated(s) /\ ReachRequest(s, q).isBlocked THEN Absent ELSE found[1]
PrimeTake(s, primed) ==
  LET wait == primed.ready - WebState(s).time
      left == NoteWebPage(s, [preloads |-> SelectSeq(WebPage(s).preloads, LAMBDA one : one.key # primed.key)])
  IN [s |-> IF wait <= 0 THEN left ELSE SetWebState(left, [netDelay |-> WebState(s).netDelay + wait]), r |-> primed.r, isPrimed |-> TRUE, primer |-> primed.primer]
PrimeAsks == {N("fetch"), N("font"), N("image"), N("script"), N("style"), N("track")}
PrimeFonts == {N("font/collection"), N("font/otf"), N("font/sfnt"), N("font/ttf"), N("font/woff"), N("font/woff2"), N("application/font-sfnt"), N("application/font-woff"), N("application/x-font-ttf"), N("application/x-font-otf")}
\* Whether a type attribute matches a preload destination.
PrimeFits(type, as) ==
  LET mime == MimeParse(type)
      essence == MimeEssence(mime)
  IN IF type = <<>> \/ as = N("fetch") THEN TRUE ELSE IF mime = Absent THEN FALSE
     ELSE CASE as = N("script") -> essence \in WebScriptTypes [] as = N("image") -> essence \in ImageTypes [] as = N("font") -> essence \in PrimeFonts
            [] as = N("style") -> essence = N("text/css") [] OTHER -> essence = N("text/vtt")
\* Preloads what options say: [href, as, type, shared, integrity, policy, set, sizes, trust], with a crossorigin keyword or Absent in
\* shared, and the element that hears of it or Null.
PrimeStart(s, given, element) ==
  LET doc == WebPage(s).document
      hasSet == given.as = N("image") /\ given.set # <<>>
      chosen == IF hasSet THEN ImageBest(ImageSourced(s, Null, ImageWith(ImageSrcset(given.set, 1, <<>>), given.href), given.sizes, CssViewOf(s, doc)), CssDensity(s, doc)) ELSE Absent
      href == IF ~hasSet THEN given.href ELSE IF chosen = Absent THEN <<>> ELSE chosen.url
      url == WebEncodingParse(s, doc, href)
      isShared == given.shared # Absent
      credentials == IF ~isShared THEN N("include") ELSE IF WebLower(given.shared) = N("use-credentials") THEN N("include") ELSE N("same-origin")
      options == [mode |-> IF isShared THEN N("cors") ELSE N("no-cors"), credentials |-> credentials, policy |-> given.policy, integrity |-> given.integrity, referrer |-> N("about:client"),
                  destination |-> IF given.as = N("fetch") THEN <<>> ELSE given.as, isImageSet |-> hasSet] @@ given.trust
      got == PrimeFetch(s, ScriptQuery(s, url.url, options), element, N("link"))
      fired == [kind |-> "event", target |-> element, iface |-> "Event", type |-> IF got.isBroken THEN N("error") ELSE N("load"), init |-> <<>>]
  IN IF given.as \notin PrimeAsks THEN s ELSE IF ~PrimeFits(given.type, given.as) \/ href = <<>> \/ ~url.ok THEN s
     ELSE IF element = Null THEN got.s ELSE WebAddTimer(SetSlots(got.s, element, [isPrimed |-> TRUE]), NumFromInt(got.ready - WebState(s).time), fired).s
\* Sends a request whose response waits for the one that consumes it, as [s, isBroken, ready].
PrimeFetch(s, query, element, initiator) ==
  LET now == WebState(s).time
      got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), query)
      isError == got.r.kind = "error"
      rest == IF isError THEN Absent ELSE WebFieldOr(got.r, "rest", Absent)
      isBroken == isError \/ (IF rest = Absent THEN FALSE ELSE rest.end.kind = "error")
      late == IF rest = Absent THEN <<>> ELSE ConcatMap(rest.parts, LAMBDA part : part.bytes)
      whole == [rest |-> Absent] @@ [got.r EXCEPT !.bytes = IF @ = Absent THEN Absent ELSE @ \o late, !.inner.bytes = @ \o late]
      ready == now + WebState(got.s).netDelay + (IF rest = Absent THEN 0 ELSE rest.end.at)
      primed == [key |-> PrimeKey(query), primer |-> element, integrity |-> query.integrity, ready |-> ready, r |-> IF isBroken THEN [kind |-> "error"] ELSE [timing |-> [isPrimed |-> TRUE] @@ whole.timing] @@ whole]
      s1 == SetWebState(got.s, [netDelay |-> WebState(s).netDelay])
      s2 == NoteWebPage(s1, [preloads |-> Append(SelectSeq(WebPage(s1).preloads, LAMBDA one : one.key # primed.key), primed)])
      timed == ScriptTimed([s |-> s2, r |-> IF isBroken THEN Absent ELSE whole, ready |-> ready, isLater |-> TRUE, primer |-> element], query.urls[1], initiator, now, FALSE)
  IN [s |-> timed.s, isBroken |-> isBroken, ready |-> ready]
PrimeIsAsked(s, element) == LET rels == WebRels(s, element) IN N("preload") \in rels /\ N("stylesheet") \notin rels
PrimeGiven(s, element) ==
  LET Text(name) == WebAttrOr(s, element, name, <<>>)
      options == ScriptElementOptions(s, element)
      isMet == CssMediaMet(CssMediaQueriesIn(CssTokensOf(Text(N("media"))), CssViewOf(s, O(s, element).slots.doc)))
  IN IF ~isMet THEN Absent
     ELSE [href |-> Text(N("href")), as |-> WebLower(Text(N("as"))), type |-> Text(N("type")), shared |-> WebAttrOrAbsent(s, element, N("crossorigin")), integrity |-> options.integrity, policy |-> options.policy,
           set |-> Text(N("imagesrcset")), sizes |-> WebAttrOrAbsent(s, element, N("imagesizes")), trust |-> CspTrust(options)]
PrimeElement(s, element) == LET given == PrimeGiven(s, element) IN IF given = Absent THEN s ELSE PrimeStart(s, given, element)
\* Whether a change to an attribute loads a preload link again. Its type and media only matter until it has begun.
PrimeIsMoved(s, element, local) == local \in {N("rel"), N("href"), N("as"), N("crossorigin"), N("imagesrcset"), N("imagesizes")} \/ (local \in {N("type"), N("media")} /\ ~WebFlag(s, element, "isPrimed"))

\* The links of a header (RFC 8288, appendix B), each [target, list], where list holds the parameters as <<name, value>>.
PrimeLinks(units, from, acc) ==
  LET start == WebSkip(units, from, {9, 32, 44})
      close == WebFirstOf(units, {62}, start)
      read == PrimeParameters(units, close + 1, <<>>)
  IN IF start > Len(units) THEN acc ELSE IF units[start] # 60 \/ close > Len(units) THEN acc
     ELSE PrimeLinks(units, WebFirstOf(units, {44}, read.at), Append(acc, [target |-> SubSeq(units, start + 1, close - 1), list |-> read.list]))
PrimeParameters(units, from, acc) ==
  LET next == WebSkip(units, from, {9, 32})
      start == WebSkip(units, next, {9, 32, 59})
      end == WebFirstOf(units, {9, 32, 44, 59, 61}, start)
      name == WebLower(SubSeq(units, start, end - 1))
      sign == WebSkip(units, end, {9, 32})
      hasValue == sign <= Len(units) /\ (IF sign <= Len(units) THEN units[sign] = 61 ELSE FALSE)
      begin == WebSkip(units, sign + 1, {9, 32})
      isQuoted == hasValue /\ begin <= Len(units) /\ (IF begin <= Len(units) THEN units[begin] = 34 ELSE FALSE)
      quoted == PrimeQuoted(units, begin + 1, <<>>)
      stop == WebFirstOf(units, {44, 59}, begin)
      value == IF ~hasValue THEN <<>> ELSE IF isQuoted THEN quoted.text ELSE WebStrip(SubSeq(units, begin, stop - 1))
      after == IF ~hasValue THEN sign ELSE IF isQuoted THEN quoted.at ELSE stop
  IN IF next > Len(units) THEN [list |-> acc, at |-> next] ELSE IF units[next] # 59 THEN [list |-> acc, at |-> next]
     ELSE PrimeParameters(units, after, IF name = <<>> THEN acc ELSE Append(acc, <<name, value>>))
PrimeQuoted(units, at, acc) ==
  IF at > Len(units) THEN [text |-> acc, at |-> at] ELSE IF units[at] = 34 THEN [text |-> acc, at |-> at + 1]
  ELSE IF units[at] = 92 /\ at < Len(units) THEN PrimeQuoted(units, at + 2, Append(acc, units[at + 1])) ELSE PrimeQuoted(units, at + 1, Append(acc, units[at]))
\* Processes the links of the current document's response, those that depend on the viewport last.
PrimeSent(s, list) ==
  LET header == FetchGet(list, N("link"))
      links == PrimeLinks(header, 1, <<>>)
      IsLate(link) == \E i \in DOMAIN link.list : link.list[i][1] \in {N("srcset"), N("imagesrcset"), N("media")}
      Run(acc, link) == IF acc.isOver THEN acc ELSE PrimeHeader(acc.s, link)
      early == WebFold(Run, [s |-> s, isOver |-> FALSE], SelectSeq(links, LAMBDA link : ~IsLate(link)))
  IN IF header = Absent THEN s ELSE WebFold(PrimeSheet, WebFold(Run, [s |-> early.s, isOver |-> FALSE], SelectSeq(links, IsLate)).s, links)
\* A style sheet that a header names (CSSOM §6.3.5). Its owner is a link outside of the document, which no script sees.
PrimeSheet(s, link) ==
  LET Of(name) == SelectSeq(link.list, LAMBDA one : one[1] = name)
      rels == IF Of(N("rel")) = <<>> THEN {} ELSE Range(WebSplit(WebLower(Of(N("rel"))[1][2]), 1, 1, <<>>))
      doc == WebPage(s).document
      made == WebNewHtml(s, doc, N("link"))
      Attr(name) == IF Of(name) = <<>> THEN <<>> ELSE <<[ns |-> Null, prefix |-> Null, local |-> name, value |-> Of(name)[1][2]]>>
      attrs == Attr(N("rel")) \o <<[ns |-> Null, prefix |-> Null, local |-> N("href"), value |-> link.target]>> \o Attr(N("title")) \o Attr(N("media")) \o Attr(N("crossorigin"))
      s1 == SetSlots(made.s, made.v, [attrs |-> attrs, isSent |-> TRUE, madeBy |-> doc])
  IN IF N("stylesheet") \notin rels THEN s ELSE WebLoadStyleIn(WebPrefer(SetSlots(s1, doc, [sentSheets |-> Append(WebSlotOr(s, doc, "sentSheets", <<>>), made.v)]), made.v), made.v)
\* One link, which ends the others when it preloads no destination.
PrimeHeader(s, link) ==
  LET Of(name) == LET found == SelectSeq(link.list, LAMBDA one : one[1] = name) IN IF found = <<>> THEN Absent ELSE found[1][2]
      Text(name) == LET value == Of(name) IN IF value = Absent THEN <<>> ELSE value
      rels == Range(WebSplit(WebLower(Text(N("rel"))), 1, 1, <<>>))
      doc == WebPage(s).document
      url == WebEncodingParse(s, doc, link.target)
      shared == Of(N("crossorigin"))
      policy == WebLower(Text(N("referrerpolicy")))
      as == WebLower(Text(N("as")))
      isPreload == N("preload") \in rels
      isMet == Of(N("media")) = Absent \/ CssMediaMet(CssMediaQueriesIn(CssTokensOf(Text(N("media"))), CssViewOf(s, doc)))
      given == [href |-> link.target, as |-> as, type |-> Text(N("type")), shared |-> IF shared = Absent THEN Absent ELSE IF WebLower(shared) \in {<<>>, N("anonymous"), N("use-credentials")} THEN shared ELSE Absent, integrity |-> Text(N("integrity")),
                policy |-> IF policy \in NetPolicies THEN policy ELSE <<>>, set |-> Text(N("imagesrcset")), sizes |-> Of(N("imagesizes")), trust |-> [nonce |-> Text(N("nonce")), isParserInserted |-> FALSE]]
  IN IF ~isMet THEN [s |-> s, isOver |-> FALSE]
     ELSE IF isPreload THEN [s |-> PrimeStart(s, given, Null), isOver |-> as \notin PrimeAsks]
     ELSE [s |-> IF N("preconnect") \in rels /\ url.ok THEN ReachHint(s, {N("preconnect")}, url.url) ELSE s, isOver |-> FALSE]
