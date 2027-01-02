\* The documents that use elements refer to (SVG 2 §5.6 and Linking §16.1.6).
\* An element's reference to another document is its slot outer, [id, document], and a document's slot outers lists the files that its elements asked for.
OuterStart == [id |-> 0, document |-> Null]
OuterOf(s, element) == WebSlotOr(s, element, "outer", OuterStart)
OuterText(s, element) ==
  LET at == SvgHref(s, element) IN IF at = 0 THEN WebAttrOrAbsent(s, element, N("href")) ELSE O(s, element).slots.attrs[at].value
\* The address of an element's reference, or Absent where there is none.
OuterUrl(s, element) ==
  LET text == OuterText(s, element)
      url == WebEncodingParse(s, O(s, element).slots.doc, text)
  IN IF text = Absent THEN Absent ELSE IF url.ok THEN url.url ELSE Absent
\* A reference is to the same document if it differs from the base URL in no more than the fragment.
OuterIsHere(s, element, url) == FetchStarts(OuterText(s, element), <<35>>) \/ WebWriteUrlWithout(url) = WebWriteUrlWithout(WebBaseUrl(s, O(s, element).slots.doc))
\* The element that a use element shows, or Null.
OuterReferent(s, element) ==
  LET url == OuterUrl(s, element)
      fragment == IF url.fragment = Empty THEN <<>> ELSE url.fragment
      outer == OuterOf(s, element).document
      root == WebDocumentElement(s, outer)
      found == SelectSeq(WebDescendants(s, outer), LAMBDA one : WebIs(s, one, "SVGElement") /\ WebAttrOf(s, one, N("id")) = WebPercentDecode(fragment))
  IN IF url = Absent THEN Null ELSE IF OuterIsHere(s, element, url) THEN (LET own == ShapeReferent(s, element, <<35>> \o fragment) IN IF own = Null THEN ShapeReferent(s, element, <<35>> \o WebPercentDecode(fragment)) ELSE own)
     ELSE IF outer = Null THEN Null ELSE IF fragment = <<>> THEN (IF root = Null THEN Null ELSE IF WebIs(s, root, "SVGElement") THEN root ELSE Null)
     ELSE IF found = <<>> THEN Null ELSE found[1]
OuterChanged(s, element) ==
  LET url == OuterUrl(s, element)
      page == WebPageOfNode(s, element)
      cleared == IF OuterOf(s, element) = OuterStart THEN s ELSE SetSlots(s, element, [outer |-> OuterStart])
  IN IF page = 0 \/ ~WebIsConnected(s, element) THEN s ELSE IF url = Absent THEN cleared ELSE IF OuterIsHere(s, element, url) THEN cleared
     ELSE WebInPage(cleared, page, LAMBDA t : [s |-> OuterLoad(t, element, url)]).s
\* A use element can't refer to a document of another origin, nor to a data URL (§5.4.1).
OuterLoad(s, element, url) ==
  LET doc == O(s, element).slots.doc
      now == WebState(s).time
      address == WebWriteUrlWithout(url)
      known == SelectSeq(WebSlotOr(s, doc, "outers", <<>>), LAMBDA one : one.url = address)
      asked == OuterFetch(s, doc, url, address)
      got == IF known = <<>> THEN asked ELSE [s |-> s, document |-> known[1].document, ready |-> IntegerMax(now, known[1].ready)]
      run == WebNextId(got.s)
      delay == [element |-> element, outer |-> run.v]
      s1 == SetWebPage(SetSlots(run.s, element, [outer |-> [id |-> run.v, document |-> Null]]), [delays |-> WebPage(run.s).delays \cup {delay}])
  IN WebAddTimer(s1, NumFromInt(got.ready - now), [kind |-> "outer", element |-> element, document |-> got.document, delay |-> delay]).s
OuterFetch(s, doc, url, address) ==
  LET now == WebState(s).time
      options == [mode |-> N("same-origin"), credentials |-> N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("image")]
      got == ScriptTimed(ScriptGet(s, url, options, now), url, N("other"), now, FALSE)
      made == IF got.r = Absent THEN [s |-> got.s, v |-> Null] ELSE OuterParse(got.s, got.r)
  IN IF url.scheme = N("data") THEN [s |-> s, document |-> Null, ready |-> now]
     ELSE [s |-> SetSlots(made.s, doc, [outers |-> Append(WebSlotOr(made.s, doc, "outers", <<>>), [url |-> address, document |-> made.v, ready |-> got.ready])]), document |-> made.v, ready |-> got.ready]
OuterParse(s, r) == LET read == OuterRead(s, r) IN IF read.v = Null THEN read ELSE [read EXCEPT !.s = VectorLoaded(@, read.v)]
OuterRead(s, r) ==
  LET mime == FetchMime(r.list)
      isHtml == MimeEssence(mime) = N("text/html")
      sent == MimeParameter(mime, N("charset"))
      declared == IF sent = Absent THEN EncodingDeclared(r.bytes, isHtml) ELSE EncodingGet(sent)
      text == EncodingText(r.bytes, IF declared = Absent THEN "UTF-8" ELSE declared)
      url == WebWriteUrl(r.urls[Len(r.urls)])
      doc == WebNewDocument(s, "Document", "html", N("text/html"), url)
  IN IF mime = Absent \/ r.bytes = <<>> THEN [s |-> s, v |-> Null] ELSE IF isHtml THEN [s |-> HtmlParse(HtmlNewParser(doc.s, doc.v, text)).s, v |-> doc.v]
     ELSE IF MimeIsXml(mime) THEN XmlDocument(s, text, MimeEssence(mime), url) ELSE [s |-> s, v |-> Null]
OuterRunTask(s, task) ==
  LET outer == OuterOf(s, task.element)
      isGood == task.document # Null
      isNew == isGood /\ (IF isGood THEN WebSlotOr(s, task.document, "reeled", Null) = Null ELSE FALSE)
      reeled == IF isNew THEN SmilEntered(SetSlots(s, task.document, [reeled |-> SmilRootOf(s, task.element)]), WebDescendants(s, task.document)) ELSE s
      shown == SetSlots(reeled, task.element, [outer |-> [outer EXCEPT !.document = task.document]])
      told == IF outer.id # task.delay.outer THEN s ELSE WebFireWith(shown, task.element, "Event", IF isGood THEN N("load") ELSE N("error"), IF isGood THEN <<>> ELSE [bubbles |-> True]).s
  IN SetWebPage(told, [delays |-> WebPage(told).delays \ {task.delay}])
