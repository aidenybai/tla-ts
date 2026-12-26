\* The Reporting API. A page's reports is its buffer, each [type, group, url, members, at], with members the body's list of
\* <<key, value>>; outbox the reports to deliver; endpoints a list of <<name, url>>; and observers its registered observers.
ReportEndpoints(list, base) ==
  LET tokens == NetTokens(list, N("reporting-endpoints"))
      Endpoint(token) ==
        LET equals == WebFirstOf(token, {61}, 1)
            end == WebFirstOf(token, {34}, equals + 2)
            url == WebParseUrl(SubSeq(token, equals + 2, end - 1), base)
        IN IF equals >= Len(token) \/ end > Len(token) THEN <<>> ELSE IF token[equals + 1] # 34 \/ ~url.ok THEN <<>>
           ELSE IF ~NetIsSafeOrigin(url.url) THEN <<>> ELSE <<<<SubSeq(token, 1, equals - 1), url.url>>>>
  IN IF tokens = Absent \/ ~NetIsSafeOrigin(base) THEN <<>> ELSE ConcatMap(tokens, Endpoint)
ReportPost(s, url, type, bytes, mode, origin) ==
  LET plan == [urls |-> <<url>>, method |-> N("POST"), list |-> <<<<N("Content-Type"), type>>>>, body |-> bytes, hasSource |-> TRUE, mode |-> mode, credentials |-> N("same-origin"),
               cache |-> N("default"), redirect |-> N("follow"), referrer |-> N("about:client"), policy |-> <<>>, destination |-> N("report"), integrity |-> <<>>, keepalive |-> TRUE, origin |-> origin,
               taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE, isPassword |-> FALSE, isUpload |-> FALSE, count |-> 0, inFlight |-> 0]
  IN SetWebState(NetFetch(s, plan).s, [netDelay |-> WebState(s).netDelay])
ReportSeen == {N("permissions-policy-violation"), N("potential-permissions-policy-violation"), N("csp-violation"), N("integrity-violation"), N("coep"), N("deprecation"), N("intervention"), N("test")}
\* Generates and queues a report (§3.4.1).
ReportAdd(s, type, group, url, members) ==
  LET report == [type |-> type, group |-> group, url |-> url, members |-> members, at |-> WebState(s).time]
      told == WebFold(LAMBDA t, observer : ReportTo(t, observer, report), s, WebPage(s).observers)
      all == Append(WebPage(told).reports, report)
      same == {i \in DOMAIN all : all[i].type = type}
      first == CHOOSE i \in same : \A k \in same : i <= k
      s1 == SetWebPage(told, [reports |-> IF Cardinality(same) > 100 THEN SubSeq(all, 1, first - 1) \o SubSeq(all, first + 1, Len(all)) ELSE all, outbox |-> Append(WebPage(told).outbox, report)])
  IN IF WebPage(s).outbox # <<>> THEN s1 ELSE WebAddTimer(s1, NumFromInt(0), [kind |-> "deliver"]).s
\* Adds a report to an observer (§4.3).
ReportTo(s, observer, report) ==
  LET slots == O(s, observer).slots
      body == WebRecord(s, report.members)
      made == WebRecord(body.s, <<<<SV("type"), Str(report.type)>>, <<SV("url"), Str(report.url)>>, <<SV("body"), body.v>>>>)
      s1 == SetSlots(made.s, observer, [queue |-> Append(slots.queue, made.v)])
  IN IF report.type \notin ReportSeen \/ (slots.types # <<>> /\ report.type \notin Range(slots.types)) THEN s
     ELSE IF slots.queue # <<>> THEN s1 ELSE WebAddTimer(s1, NumFromInt(0), [kind |-> "reported", observers |-> WebPage(s).observers]).s
ReportTell(s, observers) ==
  LET Tell(t, observer) ==
        LET slots == O(t, observer).slots
            array == CreateArrayFromList(SetSlots(t, observer, [queue |-> <<>>]), slots.queue)
            called == WebLeaveScript(Call(WebEnterCallback(array.s, slots.callback, N("ReportingObserverCallback")), slots.callback, observer, <<Val(array), observer>>))
        IN IF slots.queue = <<>> THEN t ELSE IF called.c.type = "throw" THEN WebReportFor(called.s, slots.callback, called.c.value) ELSE called.s
  IN WebFold(Tell, s, observers)
ReportingObserver_new(s, this, a) ==
  LET types == IF "types" \in DOMAIN a[2] THEN a[2]["types"] ELSE <<>>
  IN Ok(SetSlots(s, this, [callback |-> a[1], types |-> [i \in DOMAIN types |-> types[i].value], isBuffered |-> a[2]["buffered"] = True, queue |-> <<>>]), this)
ReportingObserver_observe(s, this, a) ==
  LET Observe(t) ==
        LET page == WebPage(t)
            s1 == IF this \in Range(page.observers) THEN t ELSE SetWebPage(t, [observers |-> Append(page.observers, this)])
            Later(state, report) == WebAddTimer(state, NumFromInt(0), [kind |-> "observe", observer |-> this, report |-> report]).s
        IN IF ~O(t, this).slots.isBuffered THEN Ok(s1, Undefined) ELSE Ok(WebFold(Later, SetSlots(s1, this, [isBuffered |-> FALSE]), page.reports), Undefined)
  IN WebInPage(s, WebHomeOf(s, this), Observe)
ReportingObserver_disconnect(s, this, a) ==
  WebInPage(s, WebHomeOf(s, this), LAMBDA t : Ok(SetWebPage(t, [observers |-> SelectSeq(WebPage(t).observers, LAMBDA observer : observer # this)]), Undefined))
ReportingObserver_takeRecords(s, this, a) == CreateArrayFromList(SetSlots(s, this, [queue |-> <<>>]), O(s, this).slots.queue)
\* Sends reports to the endpoint of a name.
ReportSend(s, reports, endpoints, name, origin) ==
  LET found == SelectSeq(endpoints, LAMBDA endpoint : endpoint[1] = name)
      bytes == WebUtf8Encode(<<91>> \o JoinUnits([i \in DOMAIN reports |-> ReportJson(s, reports[i])], <<44>>) \o <<93>>)
  IN IF reports = <<>> \/ found = <<>> THEN s ELSE ReportPost(s, found[1][2], N("application/reports+json"), bytes, N("cors"), origin)
\* Sends the page's reports to their endpoints (§3.5.1).
ReportJson(s, report) ==
  LET Value(v) == CASE v = Null -> N("null") [] v.type = "string" -> QuoteJSONString(v.value) [] v.type = "boolean" -> IF v = True THEN N("true") ELSE N("false")
                    [] v.type = "list" -> <<91>> \o JoinUnits([i \in DOMAIN v.items |-> QuoteJSONString(v.items[i].value)], <<44>>) \o <<93>> [] OTHER -> NumToString(v.value)
      Member(member) == CspPair(member[1].value, Value(member[2]))
  IN N("{\"age\":") \o IntUnits(WebState(s).time - report.at) \o N(",\"body\":{") \o JoinUnits([i \in DOMAIN report.members |-> Member(report.members[i])], <<44>>) \o N("},") \o CspPair(N("type"), QuoteJSONString(report.type))
     \o <<44>> \o CspPair(N("url"), QuoteJSONString(report.url)) \o <<44>> \o CspPair(N("user_agent"), QuoteJSONString(Val(NavigatorID_get_userAgent(s, Null)).value)) \o <<125>>
ReportDeliver(s) ==
  LET outbox == WebPage(s).outbox
      Send(t, endpoint) == ReportSend(t, SelectSeq(outbox, LAMBDA report : report.group = endpoint[1]), <<endpoint>>, endpoint[1], WebOriginUrl(s))
  IN WebFold(Send, SetWebPage(s, [outbox |-> <<>>]), WebPage(s).endpoints)
