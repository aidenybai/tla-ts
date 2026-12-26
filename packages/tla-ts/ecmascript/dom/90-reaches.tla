\* Connection Allowlists (https://wicg.github.io/connection-allowlists/). A page's csp holds its reaches, each [items, group, isEnforced, isTurning,
\* isCalling] with items the texts of URL patterns, and required, the allowlist that its embedder requires, as units or Absent.
\* An allowlist that is only compared with another holds <<0>> for the origin of a response.
ReachRead(units, origin, isEnforced) ==
  LET members == FieldList(units)
      Allows(name) == LET value == FieldParameter(members[1], name) IN IF value = Absent THEN FALSE ELSE value.kind = "token" /\ value.v # N("block")
      Texts(item) == CASE item.kind = "string" -> <<item.v>> [] item.kind = "token" /\ item.v = N("response-origin") -> <<origin>> [] OTHER -> <<>>
      group == FieldParameter(members[1], N("report-to"))
  IN IF units = Absent THEN Absent ELSE IF members \in {Absent, <<>>} THEN Absent ELSE IF members[1].kind # "list" THEN Absent
     ELSE [items |-> ConcatMap(members[1].v, Texts), group |-> IF group = Absent THEN Absent ELSE IF group.kind = "token" THEN group.v ELSE Absent,
           isEnforced |-> isEnforced, isTurning |-> Allows(N("redirects")), isCalling |-> Allows(N("webrtc"))]
\* The allowlists that a response's headers give.
ReachSent(list, url) ==
  LET Of(name, isEnforced) == LET read == ReachRead(FetchGet(list, name), WebWriteOrigin(url), isEnforced) IN IF read = Absent THEN <<>> ELSE <<read>>
  IN Of(N("connection-allowlist"), TRUE) \o Of(N("connection-allowlist-report-only"), FALSE)
ReachPattern(s, item) == PatternCreate(s, Str(item), Empty, FALSE)
ReachHas(s, one, url) ==
  LET parts == PatternUrlParts(url)
      Fits(item) == LET made == ReachPattern(s, item) IN IF made.ok THEN PatternHas(made.s, made.v, parts) ELSE FALSE
  IN url.scheme \in {N("about"), N("blob"), N("data")} \/ \E i \in DOMAIN one.items : Fits(one.items[i])
\* Whether an allowlist could let a request to a host through.
ReachHasHost(s, one, host) ==
  LET url == WebParseUrl(N("https://") \o host, Empty).url
      Fits(item) == LET made == ReachPattern(s, item) IN IF made.ok THEN PatternFits(made.s, made.v.hostname.regexp, WebUrlPart(url.host)) ELSE FALSE
  IN \E i \in DOMAIN one.items : Fits(one.items[i])
ReachReport(s, one, shown) ==
  LET items == SelectSeq(one.items, LAMBDA item : ReachPattern(s, item).ok)
      members == <<<<SV("url"), Str(CspStripped(WebPageUrl(s)))>>, <<SV("connection"), Str(shown)>>, <<SV("allowlist"), [type |-> "list", items |-> [i \in DOMAIN items |-> Str(items[i])]]>>,
                   <<SV("disposition"), IF one.isEnforced THEN SV("enforce") ELSE SV("report")>>>>
  IN IF one.group = Absent THEN s ELSE ReportAdd(s, N("connection-allowlist"), one.group, CspStripped(WebPageUrl(s)), members)
\* Asks each allowlist in turn until one blocks, as [s, isBlocked]. A connection is only shown to those that it breaks.
ReachAsk(s, reaches, shown, IsBroken(_)) ==
  LET Ask(acc, one) == IF acc.isBlocked THEN acc ELSE IF ~IsBroken(one) THEN acc ELSE [s |-> ReachReport(acc.s, one, shown), isBlocked |-> one.isEnforced]
  IN WebFold(Ask, [s |-> s, isBlocked |-> FALSE], reaches)
ReachUrl(s, url) == ReachAsk(s, WebPage(s).csp.reaches, CspStripped(url), LAMBDA one : ~ReachHas(s, one, url))
ReachHost(s, host) == ReachAsk(s, WebPage(s).csp.reaches, host, LAMBDA one : ~ReachHasHost(s, one, host))
\* Whether a page's policies block a request, as [s, isBlocked].
ReachRequest(s, q) ==
  LET checked == CspRequest(s, q)
      csp == WebFieldOr(q, "csp", WebPage(s).csp)
      home == IF WebPage(s).outside = 0 THEN s.realmId ELSE WebPage(s).outside
      IsBroken(one) == IF Len(q.urls) > 1 THEN ~one.isTurning ELSE ~ReachHas(s, one, q.urls[1])
      url == NetUrl(q)
      isStopped == checked.isBlocked \/ (NetIsHttp(url) /\ FetchHasBadPort(url)) \/ NetIsMixed(s, q, url)
      client == WebFieldOr(q, "client", home)
      asked == IF csp.reaches = <<>> THEN checked ELSE WebInPage(checked.s, client, LAMBDA t : ReachAsk(t, csp.reaches, CspStripped(q.urls[1]), IsBroken))
      vowed == WebInPage(asked.s, client, LAMBDA t : VowAsk(t, csp.vows, q))
  IN IF csp.reaches = <<>> /\ csp.vows = <<>> THEN checked ELSE IF isStopped THEN checked ELSE IF asked.isBlocked \/ csp.vows = <<>> THEN [s |-> asked.s, isBlocked |-> asked.isBlocked] ELSE [s |-> vowed.s, isBlocked |-> vowed.isBlocked]
\* What a link element's hint would connect to.
ReachHint(s, rels, url) ==
  LET known == IF N("dns-prefetch") \in rels THEN ReachHost(s, WebUrlPart(url.host)).s ELSE s
      origin == [url EXCEPT !.path = <<<<>>>>, !.query = Empty, !.fragment = Empty]
  IN IF WebPage(s).csp.reaches = <<>> \/ ~NetIsHttp(url) THEN s ELSE IF N("preconnect") \in rels THEN ReachUrl(known, origin).s ELSE known

\* Embedded enforcement. Whether an allowlist is at least as strict as another.
ReachMeets(s, one, other) ==
  LET Key(item) == LET made == ReachPattern(s, item) IN
                   IF item = <<0>> THEN <<<<item>>>> ELSE IF made.ok THEN <<[i \in DOMAIN PatternParts |-> made.v[PatternParts[i]].text]>> ELSE <<>>
      Keys(given) == Range(ConcatMap(given.items, Key))
  IN Keys(one) \subseteq Keys(other) /\ (one.isTurning => other.isTurning) /\ (one.isCalling => other.isCalling)
\* The allowlist that a frame's document has to have.
ReachNeeded(s, container) ==
  LET units == WebAttrOr(s, container, N("connectionallowlist"), <<>>)
      parent == WebPageOfNode(s, container)
      above == WebPageAt(s, parent).csp.required
      own == ReachRead(units, <<0>>, TRUE)
      isWell == IF units = <<>> \/ Len(units) > 4096 THEN FALSE ELSE IF own = Absent THEN FALSE ELSE IF above = Absent THEN TRUE ELSE ReachMeets(s, own, ReachRead(above, <<0>>, TRUE))
  IN IF container = Null THEN Absent ELSE IF parent = 0 THEN Absent ELSE IF WebIsHtml(s, container, {N("iframe")}) /\ isWell THEN units ELSE above
ReachIsRefused(s, task, url, r) ==
  LET needed == ReachRead(task.aim.required, WebWriteOrigin(url), TRUE)
      allowed == FetchGet(r.list, N("allow-connection-allowlist-from"))
      isAllowed == IF allowed = Absent THEN FALSE ELSE allowed = <<42>> \/ allowed = WebWriteOrigin(task.how.from.origin)
      own == ReachRead(FetchGet(r.list, N("connection-allowlist")), WebWriteOrigin(url), TRUE)
  IN IF needed = Absent \/ ~NetIsHttp(url) THEN FALSE ELSE IF isAllowed THEN FALSE ELSE IF own = Absent THEN TRUE ELSE ~ReachMeets(s, own, needed)
\* A response's policies with the allowlist that its page has to have, unless one of its own is as strict.
ReachAdded(s, csp, units, url) ==
  LET needed == ReachRead(units, WebWriteOrigin(url), TRUE)
      isMet == \E i \in DOMAIN csp.reaches : csp.reaches[i].isEnforced /\ ReachMeets(s, csp.reaches[i], needed)
  IN IF needed = Absent THEN csp ELSE [csp EXCEPT !.reaches = IF isMet THEN @ ELSE Append(@, needed), !.required = units]
