\* Content Security Policy: Embedded Enforcement. A page's demand is the policy that its embedder requires of it, as units, or Absent.
DemandHeads == {N("child-src"), N("connect-src"), N("font-src"), N("frame-src"), N("img-src"), N("manifest-src"), N("media-src"), N("object-src"), N("script-src"), N("script-src-elem"),
                N("script-src-attr"), N("style-src"), N("style-src-elem"), N("style-src-attr"), N("worker-src")}
DemandPlainHeads == {N("base-uri"), N("form-action"), N("frame-ancestors")}
\* The serialized-policy grammar (CSP §2.2), whose values hold visible characters but for commas and semicolons.
DemandIsPolicy(units) ==
  LET pieces == WebSplitOn(units, 59)
      IsPiece(piece) == LET words == WebSplit(piece, 1, 1, <<>>) IN words = <<>> \/ (IF words = <<>> THEN TRUE ELSE \A i \in DOMAIN words[1] : words[1][i] \in WebAsciiAlpha \cup 48..57 \cup {45})
  IN (\A i \in DOMAIN units : units[i] \in (32..126) \ {44}) /\ (\E i \in DOMAIN units : units[i] \notin {32, 59}) /\ \A i \in DOMAIN pieces : IsPiece(pieces[i])
\* The sources that a directive's values allow (§3.3.3), as [sources, words, nonces, hashes], where each source has a scheme and one that is only a
\* scheme has no host.
DemandList(values, self, isScript, isStyle) ==
  LET Lower(i) == WebLower(values[i])
      isCode == isScript \/ isStyle
      quoted == {Lower(i) : i \in DOMAIN values}
      nonces == IF isCode THEN {CspNonceIn(values[i]) : i \in DOMAIN values} \ {Absent} ELSE {}
      hashes == IF isCode THEN Range(CspHashes(values)) ELSE {}
      isStrict == isScript /\ N("'strict-dynamic'") \in quoted
      words == {word \in {N("'unsafe-inline'"), N("'unsafe-eval'"), N("'unsafe-hashes'"), N("'strict-dynamic'"), N("'wasm-unsafe-eval'"), N("'trusted-types-eval'"), N("'report-sample'")} \cap quoted :
                  isCode /\ word # N("'report-sample'") /\ (word = N("'strict-dynamic'") => isScript) /\ (word = N("'unsafe-inline'") => nonces = {} /\ hashes = {} /\ ~isStrict)}
      Scheme(units) == [scheme |-> units, host |-> Absent, port |-> Absent, path |-> <<>>]
      Of(value) ==
        LET size == Len(value)
            source == CspHostSource(value)
        IN CASE value = <<42>> -> <<Scheme(N("ftp")), Scheme(N("http")), Scheme(N("https")), Scheme(N("ws")), Scheme(N("wss")), Scheme(self.scheme)>>
             [] WebLower(value) = N("'self'") -> IF self.host = Empty THEN <<>> ELSE <<[scheme |-> self.scheme, host |-> WebUrlPart(self.host), port |-> IF self.port = Empty THEN Absent ELSE self.port, path |-> <<>>]>>
             [] value[size] = 58 /\ CspIsScheme(SubSeq(value, 1, size - 1)) -> <<Scheme(WebLower(SubSeq(value, 1, size - 1)))>>
             [] source = Absent -> <<>>
             [] OTHER -> <<[source EXCEPT !.scheme = IF @ = Absent THEN self.scheme ELSE WebLower(@)]>>
  IN [sources |-> IF isStrict THEN <<>> ELSE WebUnique(ConcatMap(values, Of), 1, <<>>), words |-> words, nonces |-> nonces, hashes |-> hashes]
\* Whether one source allows all that another does (§3.4.4).
DemandHostHas(one, other) == one = <<42>> \/ one = other \/ (one[1] = 42 /\ Len(other) > Len(one) - 1 /\ WebFrom(other, Len(other) - Len(one) + 2) = Tail(one))
DemandPortHas(one, other) == one.port = <<42>> \/ one.port = other.port \/ (other.port # <<42>> /\ (one.port = Absent \/ other.port = Absent) /\ (IF one.port = Absent THEN other.port ELSE one.port) = WebDefaultPort(other.scheme))
DemandHas(one, other) ==
  /\ CspSchemeMatches(one.scheme, other.scheme)
  /\ (one.host = Absent \/ (IF one.host = Absent \/ other.host = Absent THEN FALSE ELSE DemandHostHas(one.host, other.host) /\ DemandPortHas(one, other) /\ CspPathMatches(one.path, other.path)))
\* The source that two of them both allow (§3.1.4), in a list, which is empty where there's none.
DemandShared(one, other) ==
  LET scheme == IF CspSchemeMatches(one.scheme, other.scheme) THEN other.scheme ELSE IF CspSchemeMatches(other.scheme, one.scheme) THEN one.scheme ELSE Absent
      a == [one EXCEPT !.scheme = scheme]
      b == [other EXCEPT !.scheme = scheme]
      hosts == IF DemandHostHas(a.host, b.host) THEN <<b.host>> ELSE IF DemandHostHas(b.host, a.host) THEN <<a.host>> ELSE <<>>
      ports == IF DemandPortHas(a, b) THEN <<b.port>> ELSE IF DemandPortHas(b, a) THEN <<a.port>> ELSE <<>>
      paths == IF CspPathMatches(a.path, b.path) THEN <<b.path>> ELSE IF CspPathMatches(b.path, a.path) THEN <<a.path>> ELSE <<>>
  IN IF scheme = Absent THEN <<>> ELSE IF one.host = Absent THEN <<b>> ELSE IF other.host = Absent THEN <<a>>
     ELSE IF hosts = <<>> \/ ports = <<>> \/ paths = <<>> THEN <<>> ELSE <<[scheme |-> scheme, host |-> hosts[1], port |-> ports[1], path |-> paths[1]]>>
DemandBoth(one, other) ==
  [sources |-> WebUnique(ConcatMap(one.sources, LAMBDA a : ConcatMap(other.sources, LAMBDA b : DemandShared(a, b))), 1, <<>>),
   words |-> one.words \cap other.words, nonces |-> one.nonces \cap other.nonces, hashes |-> one.hashes \cap other.hashes]
\* What a policy says of a directive's requests, or Absent.
DemandRuling(policy, self, name) ==
  LET ruling == IF name \in DemandHeads THEN CspRuling(policy, name) ELSE IF CspRule(policy, name) = Absent THEN Absent ELSE <<name, CspRule(policy, name)>>
      isScript == ruling[1] = N("script-src") \/ name \in {N("script-src"), N("script-src-elem"), N("script-src-attr")}
  IN IF ruling = Absent THEN Absent ELSE DemandList(ruling[2], self, isScript, name \in {N("style-src"), N("style-src-elem"), N("style-src-attr")})
\* What the policies of a list say together, by a reading of each and a way to join two.
DemandJoined(list, Read(_), Join(_, _)) ==
  WebFold(LAMBDA acc, policy : LET own == Read(policy) IN IF own = Absent THEN acc ELSE IF acc = Absent THEN own ELSE Join(acc, own), Absent, list)
DemandTrusted(policy) ==
  LET values == CspRule(policy, N("trusted-types"))
      quoted == {N("'none'"), N("'allow-duplicates'")}
  IN IF values = Absent THEN Absent ELSE [names |-> {values[i] : i \in {k \in DOMAIN values : WebLower(values[k]) \notin quoted}}, isRepeating |-> CspHas(values, N("'allow-duplicates'"))]
DemandTrustedBoth(one, other) ==
  [names |-> IF <<42>> \in one.names THEN other.names ELSE IF <<42>> \in other.names THEN one.names ELSE one.names \cap other.names, isRepeating |-> one.isRepeating /\ other.isRepeating]
DemandFlags(policy) == LET values == CspRule(policy, N("sandbox")) IN IF values = Absent THEN Absent ELSE NavFlagsOf(JoinUnits(values, <<32>>))
\* Whether a policy allows all that the enforced policies of a list do together (§3.4). The draft only looks at the directives that the policy names, and at
\* none that falls back on them, so script-src-elem in a response could loosen a script-src. This looks at each.
DemandCovers(policy, self, given, other) ==
  LET list == SelectSeq(given, LAMBDA one : one.isEnforced)
      Known(name) == DemandRuling(policy, self, name)
      Named(name) == DemandJoined(list, LAMBDA one : DemandRuling(one, other, name), DemandBoth)
      heads == {name \in DemandHeads \cup DemandPlainHeads : Known(name) # Absent}
      CoversList(a, b) ==
        /\ b.words \subseteq a.words /\ b.hashes \subseteq a.hashes /\ (b.nonces # {} => a.nonces # {})
        /\ \A i \in DOMAIN b.sources : \E k \in DOMAIN a.sources : DemandHas(a.sources[k], b.sources[i])
      IsMet(name) == LET b == Named(name) IN IF b = Absent THEN FALSE ELSE CoversList(Known(name), b)
      IsAsked(name) == CspRule(policy, name) # Absent
      IsSaid(name) == \E i \in DOMAIN list : CspRule(list[i], name) # Absent
      flags == DemandFlags(policy)
      sandbox == DemandJoined(list, DemandFlags, LAMBDA a, b : a \cup b)
      names == DemandTrusted(policy)
      trusted == DemandJoined(list, DemandTrusted, DemandTrustedBoth)
  IN /\ \A name \in heads : IsMet(name)
     /\ \A name \in {N("upgrade-insecure-requests"), N("block-all-mixed-content")} : IsAsked(name) => IsSaid(name)
     /\ (flags = Absent \/ (IF flags = Absent THEN TRUE ELSE IF sandbox = Absent THEN FALSE ELSE flags \subseteq sandbox))
     /\ (TrustRules(policy) => \E i \in DOMAIN list : TrustRules(list[i]))
     /\ (names = Absent \/ (IF names = Absent THEN TRUE ELSE IF trusted = Absent THEN FALSE ELSE names.names = trusted.names /\ (names.names = {} \/ names.isRepeating = trusted.isRepeating)))
DemandPolicy(units) == CspParse(units, TRUE, TRUE)
\* The policy that a frame's document has to have (§2.4.1).
DemandOf(s, container) ==
  LET units == WebAttrOr(s, container, N("csp"), <<>>)
      parent == WebPageOfNode(s, container)
      above == WebPageAt(s, parent).demand
      policy == DemandPolicy(units)
      self == NavOriginAt(s, parent)
      isWell == /\ units # <<>> /\ Len(units) <= 4096 /\ DemandIsPolicy(units) /\ CspRule(policy, N("report-uri")) = Absent /\ CspRule(policy, N("report-to")) = Absent
                /\ (above = Absent \/ (IF above = Absent THEN TRUE ELSE DemandCovers(DemandPolicy(above), self, <<policy>>, self)))
  IN IF container = Null THEN Absent ELSE IF parent = 0 THEN Absent ELSE IF WebIsHtml(s, container, {N("iframe")}) /\ isWell THEN units ELSE above
\* Whether a response that isn't of a local URL refuses the policy that its frame has to have (§4.1).
DemandIsRefused(task, url, r) ==
  LET units == task.aim.demand
      allowed == FetchGet(r.list, N("allow-csp-from"))
      isAllowed == IF allowed = Absent THEN FALSE ELSE allowed = <<42>> \/ allowed = WebWriteOrigin(task.how.from.origin)
  IN IF units = Absent \/ ~NetIsHttp(url) THEN FALSE ELSE ~isAllowed /\ ~DemandCovers(DemandPolicy(units), url, CspSent(r.list, url).list, url)
\* A document's policies with the one that it has to have, unless they're as strict (§2.4).
DemandAdded(csp, units, self) ==
  LET own == IF csp.self = Absent THEN self ELSE csp.self IN
  IF units = Absent THEN csp ELSE IF DemandCovers(DemandPolicy(units), own, csp.list, own) THEN csp ELSE [csp EXCEPT !.list = Append(@, DemandPolicy(units)), !.self = own]
