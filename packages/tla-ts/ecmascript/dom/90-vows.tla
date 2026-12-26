\* Integrity policies (https://w3c.github.io/webappsec-subresource-integrity/#integrity-policy-section). A policy container's
\* vows are the policies that can apply, each [destinations, endpoints, isEnforced].
VowRead(units, isEnforced) ==
  LET fields == FieldDictionary(units)
      Tokens(name) ==
        LET member == IF fields = Absent THEN Absent ELSE FieldEntry(fields, name)
        IN IF member = Absent THEN Absent ELSE IF member.kind # "list" THEN <<>> ELSE LET words == SelectSeq(member.v, LAMBDA item : item.kind = "token") IN [i \in DOMAIN words |-> words[i].v]
      sources == Tokens(N("sources"))
      blocked == Tokens(N("blocked-destinations"))
      endpoints == Tokens(N("endpoints"))
      isInline == IF sources = Absent THEN TRUE ELSE N("inline") \in Range(sources)
      destinations == IF blocked = Absent THEN {} ELSE Range(blocked) \cap {N("script"), N("style")}
  IN IF ~isInline \/ destinations = {} THEN <<>> ELSE <<[destinations |-> destinations, endpoints |-> IF endpoints = Absent THEN <<>> ELSE endpoints, isEnforced |-> isEnforced]>>
VowSent(list) ==
  LET Of(name, isEnforced) == LET units == FetchGet(list, name) IN IF units = Absent THEN <<>> ELSE VowRead(units, isEnforced)
  IN Of(N("integrity-policy"), TRUE) \o Of(N("integrity-policy-report-only"), FALSE)
\* Whether an integrity policy blocks a request, as [s, isBlocked].
VowAsk(s, vows, q) ==
  LET broken == SelectSeq(vows, LAMBDA vow : q.destination \in vow.destinations)
      isGiven == q.mode \in {N("cors"), N("same-origin")} /\ IntegrityItems(q.integrity) # <<>>
      Report(t, vow) ==
        LET url == CspStripped(WebPageUrl(t))
            members == <<<<SV("blockedURL"), Str(CspStripped(q.urls[1]))>>, <<SV("destination"), Str(q.destination)>>, <<SV("documentURL"), Str(url)>>, <<SV("reportOnly"), Bool(~vow.isEnforced)>>>>
        IN WebFold(LAMBDA u, group : ReportAdd(u, N("integrity-violation"), group, url, members), t, vow.endpoints)
  IN IF broken = <<>> \/ isGiven \/ q.urls[1].scheme \in {N("about"), N("blob"), N("data")} THEN [s |-> s, isBlocked |-> FALSE]
     ELSE [s |-> WebFold(Report, s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]
