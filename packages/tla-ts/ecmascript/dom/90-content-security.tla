\* Content Security Policy Level 3. A page's csp is [list, self, reaches, required, space], with self the origin that 'self' stands for. A policy is [rules,
\* isEnforced, isSent, text], with rules a list of <<name, values>> and isSent whether a header gave it.
CspNone == [list |-> <<>>, self |-> Absent, reaches |-> <<>>, vows |-> <<>>, required |-> Absent, space |-> 3]
CspParse(text, isEnforced, isSent) ==
  LET Add(rules, piece) ==
        LET words == WebSplit(piece, 1, 1, <<>>)
            name == WebLower(words[1])
        IN IF words = <<>> \/ (\E i \in DOMAIN piece : piece[i] > 127) THEN rules
           ELSE IF \E i \in DOMAIN rules : rules[i][1] = name THEN rules ELSE Append(rules, <<name, Tail(words)>>)
  IN [rules |-> WebFold(Add, <<>>, WebSplitOn(text, 59)), isEnforced |-> isEnforced, isSent |-> isSent, text |-> MimeTrim(text)]
\* The policies that a response's headers give (§2.2.2).
CspSent(list, self) ==
  LET Of(name, isEnforced) ==
        LET tokens == NetTokens(list, name)
        IN IF tokens = Absent THEN <<>> ELSE SelectSeq([i \in DOMAIN tokens |-> CspParse(tokens[i], isEnforced, TRUE)], LAMBDA policy : policy.rules # <<>>)
  IN [list |-> Of(N("content-security-policy"), TRUE) \o Of(N("content-security-policy-report-only"), FALSE), self |-> self, reaches |-> ReachSent(list, self), vows |-> VowSent(list), required |-> Absent, space |-> LanSpace(self)]
\* The values of a policy's directive, or Absent.
CspRule(policy, name) ==
  LET found == SelectSeq(policy.rules, LAMBDA rule : rule[1] = name) IN IF found = <<>> THEN Absent ELSE found[1][2]
CspHas(values, keyword) == \E i \in DOMAIN values : WebLower(values[i]) = keyword

\* Source expressions (§2.3.1).
CspIsBase64(units) ==
  LET end == WebFirstOf(units, {61}, 1) IN
  /\ end > 1 /\ Len(units) - end <= 1 /\ \A i \in DOMAIN units : IF i < end THEN units[i] \in WebAsciiAlpha \cup 48..57 \cup {43, 45, 47, 95} ELSE units[i] = 61
CspQuoted(expression, start) ==
  LET size == Len(expression)
      value == SubSeq(expression, Len(start) + 1, size - 1)
  IN IF size <= Len(start) + 1 \/ ~FetchStarts(WebLower(expression), start) THEN Absent ELSE IF expression[size] # 39 \/ ~CspIsBase64(value) THEN Absent ELSE value
CspNonceIn(expression) == CspQuoted(expression, N("'nonce-"))
\* A hash source as [rank, value], with the value in the base64 alphabet that isn't for URLs.
CspHashIn(expression) ==
  LET values == <<CspQuoted(expression, N("'sha256-")), CspQuoted(expression, N("'sha384-")), CspQuoted(expression, N("'sha512-"))>>
      ranks == {i \in 1..3 : values[i] # Absent}
      rank == CHOOSE i \in ranks : TRUE
  IN IF ranks = {} THEN Absent ELSE [rank |-> rank, value |-> [i \in DOMAIN values[rank] |-> CASE values[rank][i] = 45 -> 43 [] values[rank][i] = 95 -> 47 [] OTHER -> values[rank][i]]]
CspHasNonce(values, nonce) == nonce # <<>> /\ \E i \in DOMAIN values : CspNonceIn(values[i]) = nonce
CspHashes(values) == SelectSeq([i \in DOMAIN values |-> CspHashIn(values[i])], LAMBDA hash : hash # Absent)
CspHasIntegrity(values, integrity) ==
  LET words == WebSplit(integrity, 1, 1, <<>>)
      given == CspHashes([i \in DOMAIN words |-> <<39>> \o WebSplitOn(words[i], 63)[1] \o <<39>>])
      known == Range(CspHashes(values))
  IN known # {} /\ given # <<>> /\ \A i \in DOMAIN given : given[i] \in known

\* URL matching (§6.7.2).
CspIsScheme(units) == units # <<>> /\ (IF units = <<>> THEN FALSE ELSE units[1] \in WebAsciiAlpha) /\ \A i \in DOMAIN units : units[i] \in WebAsciiAlpha \cup 48..57 \cup {43, 45, 46}
CspIsHost(units) ==
  LET rest == IF FetchStarts(units, N("*.")) THEN WebFrom(units, 3) ELSE units
      labels == WebSplitOn(rest, 46)
  IN units = <<42>> \/ (rest # <<>> /\ \A i \in DOMAIN labels : (labels[i] # <<>> \/ (i > 1 /\ i = Len(labels))) /\ \A k \in DOMAIN labels[i] : labels[i][k] \in WebAsciiAlpha \cup 48..57 \cup {45})
CspHostSource(expression) ==
  LET divider == FetchFind(expression, N("://"), 1)
      rest == IF divider = 0 THEN expression ELSE WebFrom(expression, divider + 3)
      slash == WebFirstOf(rest, {47}, 1)
      authority == SubSeq(rest, 1, slash - 1)
      colon == WebFirstOf(authority, {58}, 1)
      source == [scheme |-> IF divider = 0 THEN Absent ELSE SubSeq(expression, 1, divider - 1), host |-> WebLower(SubSeq(authority, 1, colon - 1)),
                 port |-> IF colon > Len(authority) THEN Absent ELSE WebFrom(authority, colon + 1), path |-> IF slash > Len(rest) THEN <<>> ELSE WebFrom(rest, slash)]
      isPort == source.port = Absent \/ (IF source.port = Absent THEN TRUE ELSE source.port = <<42>> \/ (source.port # <<>> /\ \A i \in DOMAIN source.port : source.port[i] \in 48..57))
  IN IF (IF divider = 0 THEN FALSE ELSE ~CspIsScheme(source.scheme)) \/ ~CspIsHost(source.host) \/ ~isPort \/ Range(source.path) \cap {35, 63} # {} THEN Absent ELSE source
CspSchemeMatches(one, other) ==
  LET scheme == WebLower(one) IN
  \/ scheme = other \/ (scheme = N("http") /\ other = N("https"))
  \/ (scheme = N("ws") /\ other \in {N("wss"), N("http"), N("https")}) \/ (scheme = N("wss") /\ other = N("https"))
CspHostMatches(pattern, host) ==
  LET rest == Tail(pattern)
      isDomain == host # <<>> /\ (IF host = <<>> THEN FALSE ELSE host[1] # 91) /\ \E i \in DOMAIN host : host[i] \notin 48..57 \cup {46}
  IN isDomain /\ (pattern = <<42>> \/ (IF pattern[1] = 42 THEN Len(host) > Len(rest) /\ WebFrom(host, Len(host) - Len(rest) + 1) = rest ELSE pattern = host))
CspPortMatches(port, url) ==
  LET start == IF port = Absent THEN 1 ELSE WebSkip(port, 1, {48})
      plain == IF port = Absent THEN Empty ELSE IF start > Len(port) THEN <<48>> ELSE WebFrom(port, start)
  IN port = <<42>> \/ plain = url.port \/ (url.port = Empty /\ plain = WebDefaultPort(url.scheme))
CspPathMatches(pattern, path) ==
  LET ones == WebSplitOn(pattern, 47)
      others == WebSplitOn(path, 47)
      isExact == ones[Len(ones)] # <<>>
      size == IF isExact THEN Len(ones) ELSE Len(ones) - 1
  IN pattern = <<>> \/ (pattern = <<47>> /\ path = <<>>)
     \/ (Len(ones) <= Len(others) /\ (isExact => Len(ones) = Len(others)) /\ \A i \in 1..size : WebPercentDecode(ones[i]) = WebPercentDecode(others[i]))
CspMatchesOne(url, expression, self, count) ==
  LET size == Len(expression)
      isScheme == expression[size] = 58 /\ CspIsScheme(SubSeq(expression, 1, size - 1))
      source == CspHostSource(expression)
      IsDefault(one) == one.port = Empty \/ one.port = WebDefaultPort(one.scheme)
      isNear == /\ self.host = url.host /\ (self.port = url.port \/ (IsDefault(self) /\ IsDefault(url)))
                /\ (url.scheme \in {N("https"), N("wss")} \/ (self.scheme = N("http") /\ url.scheme \in {N("http"), N("ws")}))
  IN CASE expression = <<42>> -> url.scheme \in {N("http"), N("https"), self.scheme}
       [] WebLower(expression) = N("'self'") -> url.scheme # N("blob") /\ (NetIsSame(self, url) \/ (IF NetIsHttp(self) THEN isNear ELSE FALSE))
       [] isScheme -> CspSchemeMatches(SubSeq(expression, 1, size - 1), url.scheme)
       [] source = Absent -> FALSE
       [] OTHER -> /\ url.host # Empty /\ CspSchemeMatches(IF source.scheme = Absent THEN self.scheme ELSE source.scheme, url.scheme)
                   /\ CspHostMatches(source.host, WebUrlPart(url.host)) /\ CspPortMatches(source.port, url)
                   /\ (count > 0 \/ CspPathMatches(source.path, WebWritePath(url)))
CspMatches(url, values, self, count) == \E i \in DOMAIN values : CspMatchesOne(url, values[i], self, count)

\* Fetch directives (§6.8). A navigation of a page of its own has none.
CspDirectiveOf(destination) ==
  CASE destination = N("manifest") -> N("manifest-src") [] destination = N("portal") -> N("portal-src") [] destination \in {N("object"), N("embed")} -> N("object-src")
    [] destination \in {N("frame"), N("iframe")} -> N("frame-src") [] destination \in {N("audio"), N("track"), N("video")} -> N("media-src")
    [] destination = N("font") -> N("font-src") [] destination = N("image") -> N("img-src") [] destination = N("style") -> N("style-src-elem")
    [] destination \in {N("script"), N("xslt"), N("animationworklet"), N("audioworklet"), N("layoutworklet"), N("paintworklet")} -> N("script-src-elem")
    [] destination \in {N("serviceworker"), N("sharedworker"), N("worker")} -> N("worker-src")
    [] destination \in {N("report"), N("document")} -> Absent [] OTHER -> N("connect-src")
CspFallbacks(name) ==
  CASE name \in {N("script-src-elem"), N("script-src-attr")} -> <<name, N("script-src"), N("default-src")>>
    [] name \in {N("style-src-elem"), N("style-src-attr")} -> <<name, N("style-src"), N("default-src")>>
    [] name = N("worker-src") -> <<name, N("child-src"), N("script-src"), N("default-src")>>
    [] name = N("portal-src") -> <<name, N("prefetch-src"), N("default-src")>>
    [] name = N("frame-src") -> <<name, N("child-src"), N("default-src")>>
    [] OTHER -> <<name, N("default-src")>>
\* The directive that decides for another, as <<name, values>>, or Absent.
CspRuling(policy, name) ==
  LET found == SelectSeq(CspFallbacks(name), LAMBDA other : CspRule(policy, other) # Absent) IN IF found = <<>> THEN Absent ELSE <<found[1], CspRule(policy, found[1])>>
CspForbids(policy, self, q) ==
  LET name == CspDirectiveOf(q.destination)
      ruling == CspRuling(policy, name)
      values == ruling[2]
      nonce == WebFieldOr(q, "nonce", <<>>)
      isScript == name = N("script-src-elem") \/ (name = N("worker-src") /\ ruling[1] = N("script-src"))
      isUrl == CspMatches(NetUrl(q), values, self, q.count)
  IN IF name = Absent THEN FALSE ELSE IF ruling = Absent THEN FALSE
     ELSE IF ~isScript THEN ~isUrl /\ ~(name = N("style-src-elem") /\ CspHasNonce(values, nonce))
     ELSE IF CspHasNonce(values, nonce) \/ CspHasIntegrity(values, q.integrity) THEN FALSE
     ELSE IF CspHas(values, N("'strict-dynamic'")) THEN WebFieldOr(q, "isParserInserted", FALSE) ELSE ~isUrl
CspForbidsForm(policy, self, q) ==
  LET values == CspRule(policy, N("form-action"))
  IN IF ~WebFieldOr(q, "isForm", FALSE) \/ values = Absent THEN FALSE ELSE ~CspMatches(NetUrl(q), values, self, q.count)
\* Whether a request's policies block it (§4.1), as [s, isBlocked], with what each violates reported. A navigation's request has the
\* policies, csp, and the page, client, of what began it.
\* The page that made a worker is the client of the requests for its script and its script's imports.
CspRequest(s, q) ==
  LET csp == WebFieldOr(q, "csp", WebPage(s).csp)
      home == IF WebPage(s).outside = 0 THEN s.realmId ELSE WebPage(s).outside
      Check(t, policy) ==
        LET first == IF CspForbidsForm(policy, csp.self, q) THEN CspReport(t, policy, N("form-action"), CspStripped(q.urls[1]), Null, <<>>) ELSE t
        IN IF CspForbids(policy, csp.self, q) THEN CspReport(first, policy, CspDirectiveOf(q.destination), CspStripped(q.urls[1]), Null, <<>>) ELSE first
      ordered == SelectSeq(csp.list, LAMBDA policy : ~policy.isEnforced) \o SelectSeq(csp.list, LAMBDA policy : policy.isEnforced)
      isBlocked == \E i \in DOMAIN csp.list : csp.list[i].isEnforced /\ (CspForbids(csp.list[i], csp.self, q) \/ CspForbidsForm(csp.list[i], csp.self, q))
  IN IF csp.list = <<>> THEN [s |-> s, isBlocked |-> FALSE]
     ELSE [s |-> WebInPage(s, WebFieldOr(q, "client", home), LAMBDA t : [s |-> WebFold(Check, t, ordered)]).s, isBlocked |-> isBlocked]
\* Upgrade Insecure Requests §4.1. A navigation of a page of its own is upgraded only on the policy's host.
CspUpgraded(s, q) ==
  LET csp == WebFieldOr(q, "csp", WebPage(s).csp)
      url == NetUrl(q)
      isUpgrading == \E i \in DOMAIN csp.list : csp.list[i].isEnforced /\ CspRule(csp.list[i], N("upgrade-insecure-requests")) # Absent
      isNear == q.destination # N("document") \/ WebFieldOr(q, "isForm", FALSE) \/ csp.self.host = url.host
  IN IF csp.list = <<>> \/ url.scheme # N("http") THEN q ELSE IF ~isUpgrading \/ ~isNear THEN q
     ELSE [q EXCEPT !.urls = Append(SubSeq(@, 1, Len(@) - 1), [url EXCEPT !.scheme = N("https"), !.port = IF @ = N("443") THEN Empty ELSE @])]

\* Inline checks (§4.2.3), of the kinds "script", "script attribute", "style", "style attribute" and "navigation". Each gives [s, isBlocked].
CspNonceOf(s, element) == LET nonce == Val(HTMLOrSVGOrMathMLElement_get_nonce(s, element)) IN nonce.value
CspIsNonceable(s, element) ==
  LET attrs == O(s, element).slots.attrs
      IsMarkup(units) == LET lower == WebLower(units) IN \E start \in {N("<link"), N("<script"), N("<style")} : FetchFind(lower, start, 1) # 0
  IN WebIsScript(s, element) => \A i \in DOMAIN attrs : ~IsMarkup(attrs[i].name) /\ ~IsMarkup(attrs[i].value)
CspAllowsAll(values, kind) ==
  /\ CspHas(values, N("'unsafe-inline'"))
  /\ \A i \in DOMAIN values : CspNonceIn(values[i]) = Absent /\ CspHashIn(values[i]) = Absent
  /\ ~(kind \in {"script", "script attribute", "navigation"} /\ CspHas(values, N("'strict-dynamic'")))
CspAllowsInline(s, values, kind, element, source) ==
  LET isBlock == kind \in {"script", "style"}
      hashes == CspHashes(values)
      bytes == WebUtf8Encode(WebScalars(source))
  IN \/ CspAllowsAll(values, kind)
     \/ isBlock /\ (IF isBlock THEN CspHasNonce(values, CspNonceOf(s, element)) /\ CspIsNonceable(s, element) ELSE FALSE)
     \/ kind = "script" /\ CspHas(values, N("'strict-dynamic'")) /\ (IF kind = "script" THEN ~WebFlag(s, element, "isParserInserted") ELSE FALSE)
     \/ (isBlock \/ CspHas(values, N("'unsafe-hashes'"))) /\ \E i \in DOMAIN hashes : IntegrityBare(hashes[i].value) = IntegrityBare(EncodeBase64(DigestOf(IntegrityNames[hashes[i].rank], bytes), 1, Base64Digits, FALSE))
CspInlineIn(s, csp, kind, element, source) ==
  LET name == CASE kind \in {"script", "navigation"} -> N("script-src-elem") [] kind = "script attribute" -> N("script-src-attr") [] kind = "style" -> N("style-src-elem") [] OTHER -> N("style-src-attr")
      IsBroken(policy) == LET ruling == CspRuling(policy, name) IN IF ruling = Absent THEN FALSE ELSE ~CspAllowsInline(s, ruling[2], kind, element, source)
      broken == SelectSeq(csp.list, IsBroken)
      Report(t, policy) == CspReport(t, policy, name, N("inline"), element, IF CspHas(CspRuling(policy, name)[2], N("'report-sample'")) THEN CspClipped(source) ELSE <<>>)
  IN IF csp.list = <<>> THEN [s |-> s, isBlocked |-> FALSE] ELSE [s |-> WebFold(Report, s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]
CspInline(s, kind, element, source) ==
  LET page == WebPageOfNode(s, element) IN
  IF page = 0 THEN [s |-> s, isBlocked |-> FALSE] ELSE IF WebPageAt(s, page).csp.list = <<>> THEN [s |-> s, isBlocked |-> FALSE]
  ELSE WebInPage(s, page, LAMBDA t : CspInlineIn(t, WebPage(t).csp, kind, element, source))

\* EnsureCSPDoesNotBlockStringCompilation (§4.5.1), as a completion.
CspScripts(policy) == LET values == CspRule(policy, N("script-src")) IN IF values # Absent THEN values ELSE CspRule(policy, N("default-src"))
CspCompile(s, source) ==
  LET csp == WebPage(s).csp
      ValuesOf(policy) == CspScripts(policy)
      IsBroken(policy) == LET values == ValuesOf(policy) IN IF values = Absent THEN FALSE ELSE ~CspHas(values, N("'unsafe-eval'")) /\ ~(CspHas(values, N("'trusted-types-eval'")) /\ TrustNeeds(s, TRUE))
      broken == SelectSeq(csp.list, IsBroken)
      Report(t, policy) == CspReport(t, policy, N("script-src"), N("eval"), Null, IF CspHas(ValuesOf(policy), N("'report-sample'")) THEN CspClipped(source) ELSE <<>>)
  IN IF csp.list = <<>> THEN Ok(s, Undefined)
     ELSE IF \E i \in DOMAIN broken : broken[i].isEnforced THEN ThrowError(WebFold(Report, s, broken), "EvalError") ELSE Ok(WebFold(Report, s, broken), Undefined)
\* EnsureCSPDoesNotBlockWasmByteCompilation (§4.6.1), as [s, isBlocked].
CspCompileWasm(s) ==
  LET csp == WebPage(s).csp
      IsBroken(policy) == LET values == CspScripts(policy) IN IF values = Absent THEN FALSE ELSE ~CspHas(values, N("'unsafe-eval'")) /\ ~CspHas(values, N("'wasm-unsafe-eval'"))
      broken == SelectSeq(csp.list, IsBroken)
  IN [s |-> WebFold(LAMBDA t, policy : CspReport(t, policy, N("script-src"), N("wasm-eval"), Null, <<>>), s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]

\* Whether a base element's URL is allowed (§6.3.1.1), as [s, isBlocked].
CspBase(s, url) ==
  LET csp == WebPage(s).csp
      IsBroken(policy) == LET values == CspRule(policy, N("base-uri")) IN IF values = Absent THEN FALSE ELSE ~CspMatches(url, values, csp.self, 0)
      broken == SelectSeq(csp.list, IsBroken)
  IN [s |-> WebFold(LAMBDA t, policy : CspReport(t, policy, N("base-uri"), N("inline"), Null, <<>>), s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]

CspAbove(s, id) == IF WebPageAt(s, id).container = Null THEN <<>> ELSE LET parent == WebParentPage(s, id) IN <<NavOriginAt(s, parent)>> \o CspAbove(s, parent)
\* The policies of a response that its frame's ancestors violate (§6.4.2.1).
CspRefusals(s, csp) ==
  LET above == CspAbove(s, s.realmId)
      IsBroken(policy) == LET values == CspRule(policy, N("frame-ancestors")) IN IF values = Absent THEN FALSE ELSE \E i \in DOMAIN above : ~CspMatches(above[i], values, csp.self, 0)
  IN SelectSeq(csp.list, IsBroken)
CspHasAncestors(csp) == \E i \in DOMAIN csp.list : csp.list[i].isEnforced /\ CspRule(csp.list[i], N("frame-ancestors")) # Absent
\* The sandbox that a response's policies ask for.
CspFlags(csp) ==
  LET Of(policy) == LET values == CspRule(policy, N("sandbox")) IN IF ~policy.isEnforced \/ values = Absent THEN {} ELSE NavFlagsOf(JoinUnits(values, <<32>>))
  IN UNION {Of(csp.list[i]) : i \in DOMAIN csp.list}

\* A meta element's policy or Absent, which the document's head must have (HTML §4.2.5.3), without the directives that only a header gives.
CspMetaPolicy(s, element) ==
  LET parent == WebLink(s, element, "parent")
      content == WebAttrOr(s, element, N("content"), <<>>)
      parsed == CspParse(content, TRUE, FALSE)
      policy == [parsed EXCEPT !.rules = SelectSeq(@, LAMBDA rule : rule[1] \notin {N("report-uri"), N("frame-ancestors"), N("sandbox")})]
  IN IF WebLower(WebAttrOr(s, element, N("http-equiv"), <<>>)) # N("content-security-policy") \/ content = <<>> \/ parent = Null THEN Absent
     ELSE IF ~WebIsHtml(s, parent, {N("head")}) \/ policy.rules = <<>> THEN Absent ELSE policy
CspAdd(s, page, policy) == LET csp == WebPageAt(s, page).csp IN SetWebPageAt(s, page, [csp |-> [csp EXCEPT !.list = Append(@, policy), !.self = IF @ = Absent THEN NavOriginAt(s, page) ELSE @]])
CspMeta(s, element) ==
  LET page == WebPageOfNode(s, element)
      policy == CspMetaPolicy(s, element)
  IN IF page = 0 THEN s ELSE IF policy = Absent THEN s ELSE CspAdd(s, page, policy)
\* Hides the nonce of an element that enters a page from what reads attributes (HTML §2.5.2).
CspIsHiding(s, element) ==
  LET page == WebPageOfNode(s, element) IN
  IF WebAttrOr(s, element, N("nonce"), <<>>) = <<>> \/ page = 0 THEN FALSE ELSE \E i \in DOMAIN WebPageAt(s, page).csp.list : WebPageAt(s, page).csp.list[i].isSent
CspHide(s, element) == SetSlots(WebPutAttr(s, element, Null, Null, N("nonce"), <<>>), element, [nonce |-> Str(CspNonceOf(s, element))])
\* Checks what a style attribute declares, whose block is empty where that is blocked.
CspStyle(s, element, text) ==
  LET kept == WebSlotOr(s, element, "styleKept", Absent)
      isOwn == IF kept = Absent THEN FALSE ELSE kept.text = text
      checked == CspInline(s, "style attribute", element, text)
  IN IF isOwn THEN s ELSE IF checked.isBlocked THEN SetSlots(checked.s, element, [styleKept |-> [text |-> text, block |-> <<>>]]) ELSE checked.s
\* Checks a base element's URL as the document takes it.
CspBaseSeen(s, element) ==
  LET doc == O(s, element).slots.doc
      page == WebPageOf(s, doc)
      href == WebAttrOr(s, element, N("href"), Absent)
      url == WebParseUrl(href, WebFallbackBaseUrl(s, doc))
      bases == WebBaseElement(s, doc)
      checked == WebInPage(s, page, LAMBDA t : CspBase(t, url.url))
  IN IF page = 0 \/ href = Absent THEN s ELSE IF WebPageAt(s, page).csp.list = <<>> \/ ~url.ok \/ bases[1] # element THEN s
     ELSE SetSlots(checked.s, element, [isRefused |-> checked.isBlocked])
CspIsGated(s) == LET csp == WebPage(s).csp IN csp.list # <<>> \/ csp.reaches # <<>> \/ csp.vows # <<>>
\* The fields of a script's options that policies look at.
CspTrust(options) == [nonce |-> WebFieldOr(options, "nonce", <<>>), isParserInserted |-> WebFieldOr(options, "isParserInserted", FALSE)]
CspTrustOf(s, element) == [nonce |-> CspNonceOf(s, element), isParserInserted |-> WebFlag(s, element, "isParserInserted")]

\* The first 40 units of a source, which a violation has as its sample.
CspClipped(source) == IF Len(source) > 40 THEN SubSeq(source, 1, 40) ELSE source
\* Violations (§5). A violation is [policy, directive, resource, element, sample, source, url, endpoints], with resource the units that
\* its blockedURI shows, source the URL of the script that ran or Absent, and endpoints, those of a response that no document came of, or Absent.
CspStripped(url) == IF ~NetIsHttp(url) THEN url.scheme ELSE WebWriteUrl([url EXCEPT !.fragment = Empty, !.username = <<>>, !.password = <<>>])
CspStrippedUnits(units) == LET parsed == WebParseUrl(units, Empty) IN IF parsed.ok THEN CspStripped(parsed.url) ELSE <<>>
CspReport(s, policy, directive, resource, element, sample) ==
  LET script == WebState(s).script
      isRunning == WebState(s).depth > 0
      violation == [policy |-> policy, directive |-> directive, resource |-> resource, element |-> element, sample |-> sample,
                    at |-> IF isRunning THEN WebCalledAt(s) ELSE <<>>, source |-> IF ~isRunning THEN Absent ELSE CspStrippedUnits(IF script.url = Absent THEN WebWriteUrl(WebPageUrl(s)) ELSE script.url),
                    url |-> CspStripped(WebPageUrl(s)), endpoints |-> Absent]
  IN WebAddTimer(s, NumFromInt(0), [kind |-> "violation", violation |-> violation]).s
\* Reports a response that its frame can't show, of which no document hears.
CspRefuse(s, policy, url, list) ==
  CspRun(s, [policy |-> policy, directive |-> N("frame-ancestors"), resource |-> CspStripped(url), element |-> Null, sample |-> <<>>, source |-> Absent, at |-> <<>>, url |-> CspStripped(url), endpoints |-> ReportEndpoints(list, url)])
CspRun(s, violation) ==
  LET doc == WebPage(s).document
      element == violation.element
      isInside == element # Null /\ (IF element = Null THEN FALSE ELSE WebIsConnected(s, element) /\ O(s, element).slots.doc = doc)
      at == violation.at
      fields == [documentURI |-> Str(violation.url), referrer |-> Str(CspStrippedUnits(Val(Document_get_referrer(s, doc)).value)), blockedURI |-> Str(violation.resource),
                 effectiveDirective |-> Str(violation.directive), violatedDirective |-> Str(violation.directive), originalPolicy |-> Str(violation.policy.text),
                 disposition |-> IF violation.policy.isEnforced THEN SV("enforce") ELSE SV("report"), sourceFile |-> Str(IF violation.source = Absent THEN <<>> ELSE violation.source),
                 statusCode |-> IntV(WebPage(s).status), lineNumber |-> IntV(IF at # <<>> THEN at[3] ELSE IF violation.source = Absent THEN 0 ELSE 1), columnNumber |-> IntV(IF at # <<>> THEN at[4] ELSE IF violation.source = Absent THEN 0 ELSE 1), sample |-> Str(violation.sample), bubbles |-> True, composed |-> True]
      isRefused == violation.endpoints # Absent
      fired == IF isRefused THEN s ELSE WebFireWith(s, IF isInside THEN element ELSE doc, "SecurityPolicyViolationEvent", N("securitypolicyviolation"), fields).s
      places == CspRule(violation.policy, N("report-uri"))
      group == CspRule(violation.policy, N("report-to"))
      Send(t, place1) ==
        LET own == WebParseUrl(violation.url, Empty).url
            url == WebParseUrl(place1, own)
        IN IF url.ok THEN ReportPost(t, url.url, N("application/csp-report"), CspJson(violation, fields), N("no-cors"), IF isRefused THEN own ELSE WebOriginUrl(t)) ELSE t
      report == [type |-> N("csp-violation"), url |-> violation.url, members |-> CspBody(violation, fields), at |-> WebState(s).time]
  IN IF group # Absent THEN (IF group = <<>> THEN fired ELSE IF isRefused THEN ReportSend(fired, <<report>>, violation.endpoints, group[1], WebParseUrl(violation.url, Empty).url) ELSE ReportAdd(fired, N("csp-violation"), group[1], violation.url, CspBody(violation, fields)))
     ELSE IF places = Absent THEN fired ELSE WebFold(Send, fired, places)
CspPair(key, value) == N("\"") \o key \o N("\":") \o value
CspJson(violation, fields) ==
  LET Text(key, field) == CspPair(key, QuoteJSONString(field.value))
      parts == <<Text(N("document-uri"), fields.documentURI), Text(N("referrer"), fields.referrer), Text(N("violated-directive"), fields.violatedDirective), Text(N("effective-directive"), fields.effectiveDirective),
                 Text(N("original-policy"), fields.originalPolicy), Text(N("disposition"), fields.disposition), Text(N("blocked-uri"), fields.blockedURI), CspPair(N("status-code"), NumToString(fields.statusCode.value)),
                 Text(N("script-sample"), fields.sample)>>
      places == IF violation.source = Absent THEN <<>> ELSE <<Text(N("source-file"), fields.sourceFile), CspPair(N("line-number"), <<49>>), CspPair(N("column-number"), <<49>>)>>
  IN WebUtf8Encode(N("{\"csp-report\":{") \o JoinUnits(parts \o places, <<44>>) \o N("}}"))
\* A CSPViolationReportBody, as the members of a report's body.
CspBody(violation, fields) ==
  LET OrNull(v) == IF violation.source = Absent THEN Null ELSE v IN
  <<<<SV("documentURL"), fields.documentURI>>, <<SV("referrer"), fields.referrer>>, <<SV("blockedURL"), fields.blockedURI>>, <<SV("effectiveDirective"), fields.effectiveDirective>>,
    <<SV("originalPolicy"), fields.originalPolicy>>, <<SV("sourceFile"), OrNull(fields.sourceFile)>>, <<SV("sample"), fields.sample>>, <<SV("disposition"), fields.disposition>>,
    <<SV("statusCode"), fields.statusCode>>, <<SV("lineNumber"), OrNull(fields.lineNumber)>>, <<SV("columnNumber"), OrNull(fields.columnNumber)>>>>
