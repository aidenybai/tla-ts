\* Declarative refresh (HTML §4.2.5.3), which a meta element or a response's Refresh header asks for. A document's slot refresh is
\* the task that navigates it, and its slot isComplete tells that it has loaded.
RefreshRead(units) ==
  LET At(i) == IF i <= Len(units) THEN units[i] ELSE 0
      IsLetter(i, code) == At(i) \in {code, code + 32}
      first == WebSkipSpace(units, 1)
      point == WebSkip(units, first, WebAsciiDigits)
      after == WebSkip(units, point, WebAsciiDigits \cup {46})
      isOdd == (point = first /\ At(first) # 46) \/ (after <= Len(units) /\ At(after) \notin WebSpaces \cup {44, 59})
      seconds == IF point = first THEN PosZero ELSE WebParseInteger(SubSeq(units, first, point - 1))
      mark == WebSkipSpace(units, after)
      start == WebSkipSpace(units, IF At(mark) \in {44, 59} THEN mark + 1 ELSE mark)
      equals == WebSkipSpace(units, start + 3)
      isNamed == IsLetter(start, 85) /\ IsLetter(start + 1, 82) /\ IsLetter(start + 2, 76) /\ At(equals) = 61
      quoted == IF ~IsLetter(start, 85) THEN start ELSE IF isNamed THEN WebSkipSpace(units, equals + 1) ELSE 0
      quote == IF quoted = 0 THEN 0 ELSE IF At(quoted) \in {34, 39} THEN At(quoted) ELSE 0
      url == CASE start > Len(units) -> Absent [] quoted = 0 -> WebFrom(units, start) [] quote = 0 -> WebFrom(units, quoted)
               [] OTHER -> SubSeq(units, quoted + 1, WebSkip(units, quoted + 1, 0..65535 \ {quote}) - 1)
  IN IF isOdd THEN Absent ELSE [seconds |-> seconds, url |-> url]
RefreshAsk(s, doc, input, isMeta) ==
  LET page == WebPageOfNode(s, doc)
      read == RefreshRead(input)
      parsed == IF read.url = Absent THEN [ok |-> TRUE, url |-> WebDocumentUrl(s, doc)] ELSE WebEncodingParse(s, doc, read.url)
      task == [kind |-> "refresh", doc |-> doc, url |-> parsed.url, wait |-> NumMul(read.seconds, NumFromInt(1000)), isMeta |-> isMeta]
      s1 == SetSlots(s, doc, [refresh |-> task])
  IN IF page = 0 \/ WebSlotOr(s, doc, "refresh", Absent) # Absent THEN s ELSE IF read = Absent THEN s ELSE IF ~parsed.ok THEN s ELSE IF parsed.url.scheme = N("javascript") THEN s
     ELSE IF WebSlotOr(s, doc, "isComplete", FALSE) THEN WebInPage(s1, page, LAMBDA t : [s |-> RefreshLater(t, task)]).s ELSE s1
\* A wait of more than twelve days never ends.
RefreshLater(s, task) == IF NumLess(NumFromInt(2 ^ 30), task.wait) THEN s ELSE WebAddTimer(s, task.wait, task).s
RefreshMeta(s, element) ==
  LET content == WebAttrOr(s, element, N("content"), <<>>)
      isRefresh == WebLower(WebAttrOr(s, element, N("http-equiv"), <<>>)) = N("refresh")
  IN IF content = <<>> \/ ~isRefresh THEN s ELSE IF ~WebIs(s, WebRoot(s, element), "Document") THEN s ELSE RefreshAsk(s, O(s, element).slots.doc, content, TRUE)
RefreshSent(s, doc, list) == LET given == FetchGet(list, N("refresh")) IN IF given = Absent THEN s ELSE RefreshAsk(s, doc, given, FALSE)
RefreshRun(s, task) ==
  IF WebPage(s).document # task.doc \/ (task.isMeta /\ ~NavCanScript(s)) THEN s
  ELSE NavGo(s, s.realmId, task.url, [NavPlain EXCEPT !.isReplacing = TRUE, !.from = NavFrom(s, <<>>)])
\* The current page's document has loaded, which starts the wait. A refresh that waits for nothing begins to load its page before
\* the container hears of the load, and moves to a fragment after that.
RefreshLoaded(s) ==
  LET doc == WebPage(s).document
      task == WebSlotOr(s, doc, "refresh", Absent)
      s1 == SetSlots(s, doc, [isComplete |-> TRUE])
      isNow == NumIsZero(task.wait) /\ (task.url.fragment = Empty \/ WebWriteUrlWithout(task.url) # WebWriteUrlWithout(WebDocumentUrl(s, doc)))
  IN IF task = Absent \/ WebSlotOr(s, doc, "isComplete", FALSE) THEN s1 ELSE IF isNow THEN RefreshRun(s1, task) ELSE RefreshLater(s1, task)
