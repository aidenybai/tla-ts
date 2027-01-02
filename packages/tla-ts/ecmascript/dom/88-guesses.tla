\* The speculative HTML parser (https://html.spec.whatwg.org/multipage/parsing.html#speculative-html-parsing). While a script blocks a
\* document's parser, what comes after the script is parsed into an inert document, and the files that its elements would load are
\* fetched. Their responses wait among the page's preloads. The document's slot guessed is [urls, left]: the list of speculative fetch
\* URLs, and how much markup was left the last time.
GuessMade(s, doc, parent, ns, name) ==
  LET made == WebCreateElement(s, doc, HtmlNamespaces[ns], Null, name, Absent, FALSE, Null)
      place == IF WebIsHtml(made.s, parent, {N("template")}) THEN O(made.s, parent).slots.content ELSE parent
  IN [s |-> WebInsert(made.s, made.v, place, Null), v |-> made.v]
\* A parser with the state of a document's parser, whose open elements are mocks in an inert document.
GuessParser(s, h, units) ==
  LET empty == WebNewDocument(s, "Document", "html", N("text/html"), N("about:blank"))
      doc == empty.v
      begun == [s |-> SetSlots(empty.s, doc, [mode |-> O(s, h.doc).slots.mode]), last |-> doc, mocks |-> <<>>]
      Open(acc, entry) == LET made == GuessMade(acc.s, doc, acc.last, entry.ns, entry.name) IN [s |-> made.s, last |-> made.v, mocks |-> (entry.el :> made.v) @@ acc.mocks]
      opened == WebFold(Open, begun, h.stack)
      hasHead == h.head = Null \/ h.head \in DOMAIN opened.mocks
      head == GuessMade(opened.s, doc, opened.mocks[h.stack[1].el], "html", N("head"))
      mocks == IF hasHead THEN opened.mocks ELSE (h.head :> head.v) @@ opened.mocks
      Mock(el) == IF el \in DOMAIN mocks THEN mocks[el] ELSE el
      stack == [i \in DOMAIN h.stack |-> [h.stack[i] EXCEPT !.el = Mock(@)]]
  IN [h EXCEPT !.s = IF hasHead THEN opened.s ELSE head.s, !.doc = doc, !.stack = stack, !.active = [i \in DOMAIN @ |-> [@[i] EXCEPT !.el = Mock(@)]], !.head = Mock(@), !.form = Null,
               !.context = [isForeign |-> FALSE] @@ stack[1], !.isLive = FALSE, !.runs = Null, !.pending = Absent, !.isDone = FALSE, !.in = HtmlInput(units), !.pos = 1]
GuessAsked(href, options, initiator) == IF href = <<>> THEN Absent ELSE [href |-> href, options |-> options, initiator |-> initiator]
\* What kind of file an element would load at once, if any.
GuessKind(s, element) ==
  CASE WebIsScript(s, element) -> "script"
    [] ImageIs(s, element) -> IF ImageIsLazy(s, element) THEN "none" ELSE "image"
    [] WebIsHtml(s, element, {N("link")}) -> IF WebIsSheetLink(s, element) THEN "sheet" ELSE "none"
    [] WebIsHtml(s, element, {N("video")}) -> IF MediaIsLazy(s, element) THEN "none" ELSE "poster"
    [] OTHER -> "none"
GuessScript(s, element) ==
  LET type == WebScriptType(s, element)
      src == WebScriptSource(s, element)
  IN IF src = Absent THEN Absent
     ELSE CASE type = "module" -> GuessAsked(src, [mode |-> N("cors")] @@ ScriptElementOptions(s, element), N("script"))
            [] type = "classic" /\ ~WebHasAttr(s, element, N("nomodule")) /\ WebIsForWindow(s, element) -> GuessAsked(src, ScriptOwnOptions(s, element), N("script"))
            [] OTHER -> Absent
\* What an element would load in a document, as [href, options, initiator], or Absent.
GuessOf(s, element) ==
  LET Text(name) == WebAttrOr(s, element, name, <<>>)
      kind == GuessKind(s, element)
      chosen == ImageSelect(s, element)
      isMet == CssMediaMet(CssMediaQueriesIn(CssTokensOf(Text(N("media"))), CssViewOf(s, O(s, element).slots.doc)))
  IN CASE kind = "script" -> GuessScript(s, element)
       [] kind = "image" -> IF chosen = Absent THEN Absent ELSE GuessAsked(chosen.url, ImageOptions(s, element), O(s, element).slots.local)
       [] kind = "sheet" -> IF isMet THEN GuessAsked(Text(N("href")), SheetOptions(s, element, TRUE), N("link")) ELSE Absent
       [] kind = "poster" -> GuessAsked(Text(N("poster")), MediaPosterOptions(s, element), N("video"))
       [] OTHER -> Absent
GuessAsk(s, doc, guess) ==
  LET url == WebEncodingParse(s, doc, guess.href)
      units == WebWriteUrl(url.url)
      guessed == O(s, doc).slots.guessed
      query == ScriptQuery(s, url.url, guess.options)
      noted == SetSlots(s, doc, [guessed |-> [guessed EXCEPT !.urls = Append(@, units)]])
  IN IF guess = Absent THEN s ELSE IF ~url.ok THEN s ELSE IF ~NetIsHttp(url.url) \/ units \in Range(guessed.urls) THEN s
     ELSE IF PrimeFind(s, query) # Absent THEN noted ELSE PrimeFetch(noted, query, Null, guess.initiator).s
\* What one element of a parsed document makes of its real document: a fetch, or an effect on the fetches after it.
GuessStep(s, parsed, element, root, doc) ==
  LET own == SetSlots(parsed, element, [doc |-> doc])
      policy == CspMetaPolicy(parsed, element)
      referring == NetMetaPolicy(WebAttrOr(parsed, element, N("content"), <<>>))
      base == WebEncodedFrom(parsed, doc, WebFallbackBaseUrl(s, doc), WebAttrOr(parsed, element, N("href"), <<>>))
      isOpen == WebRoot(parsed, element) = root
      named == IF WebLower(WebAttrOr(parsed, element, N("name"), <<>>)) = N("referrer") /\ referring # <<>> /\ isOpen THEN SetWebPage(s, [referring |-> referring]) ELSE s
  IN CASE WebIsHtml(parsed, element, {N("meta")}) -> IF policy = Absent THEN named ELSE CspAdd(named, s.realmId, policy)
       [] WebIsHtml(parsed, element, {N("base")}) ->
            IF isOpen /\ WebHasAttr(parsed, element, N("href")) /\ base.ok /\ WebSlotOr(s, doc, "baseOverride", Absent) = Absent THEN SetSlots(s, doc, [baseOverride |-> base.url]) ELSE s
       [] WebIsHtml(parsed, element, {N("link")}) /\ PrimeIsAsked(parsed, element) -> LET given == PrimeGiven(own, element) IN IF given = Absent THEN s ELSE PrimeStart(s, given, Null)
       [] OTHER -> GuessAsk(s, doc, GuessOf(own, element))
GuessRun(s, doc, h, units) ==
  LET start == GuessParser(s, h, units)
      parsed == HtmlParse(start).s
      known == WebSlotOr(s, doc, "guessed", [urls |-> <<>>, left |-> 0])
      mocks == {start.stack[i].el : i \in DOMAIN start.stack} \cup {start.head}
      elements == SelectSeq(WebIncludingDescendants(parsed, start.doc), LAMBDA node : node \notin mocks /\ WebIs(parsed, node, "Element"))
      begun == SetSlots(s, doc, [guessed |-> [known EXCEPT !.left = Len(units)]])
      ran == WebFold(LAMBDA state, element : GuessStep(state, parsed, element, start.doc, doc), begun, elements)
  IN IF known.left = Len(units) THEN s
     ELSE SetWebPage(SetO(ran, doc, [O(s, doc) EXCEPT !.slots = [guessed |-> O(ran, doc).slots.guessed] @@ @]), [csp |-> WebPage(s).csp, referring |-> WebPage(s).referring])
\* Starts the speculative parser of a document whose parser waits for a script.
GuessAhead(s, doc) ==
  LET p == MarkupParser(s, doc) IN
  IF ~WebIsActive(s, doc) \/ "xml" \in DOMAIN p \/ 60 \notin Range(p.written) THEN s ELSE IF p.h.context # Absent \/ p.h.stack = <<>> THEN s
  ELSE WebInPage(s, WebPageOf(s, doc), LAMBDA t : [s |-> GuessRun(t, doc, p.h, p.written)]).s
