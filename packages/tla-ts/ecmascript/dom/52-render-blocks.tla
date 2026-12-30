\* The render-blocking mechanism (HTML §3.1.6). A document's slot blocks holds its render-blocking element set.
BlocksOf(s, doc) == WebSlotOr(s, doc, "blocks", {})
BlocksMore(s, doc) == O(s, doc).slots.contentType = N("text/html") /\ WebBody(s, doc) = Null
BlocksOn(s, element) ==
  LET doc == O(s, element).slots.doc IN IF BlocksMore(s, doc) THEN WebRemember(s, doc, [blocks |-> BlocksOf(s, doc) \cup {element}]) ELSE s
BlocksOff(s, element) ==
  LET doc == O(s, element).slots.doc
      blocks == BlocksOf(s, doc)
  IN IF element \notin blocks THEN s ELSE WebFrameLater(WebRemember(s, doc, [blocks |-> blocks \ {element}]))
BlocksRemoved(s, doc) ==
  LET gone == {element \in BlocksOf(s, doc) : ~WebIsConnected(s, element)} IN IF gone = {} THEN s ELSE WebFold(BlocksOff, s, SetToSeqFrom(gone, <<>>))
\* Whether an element is potentially render-blocking.
BlocksAsked(s, element) == N("render") \in Range(WebSplit(WebLower(WebAttrOr(s, element, N("blocking"), <<>>)), 1, 1, <<>>))
BlocksMay(s, element) ==
  \/ BlocksAsked(s, element)
  \/ IF WebIsScript(s, element) THEN WebScriptType(s, element) = "classic" /\ WebFlag(s, element, "isParserInserted") /\ ~WebHasAttr(s, element, N("async")) /\ ~WebHasAttr(s, element, N("defer"))
     ELSE WebSlotOr(s, element, "madeBy", Null) = O(s, element).slots.doc
BlocksAttr(s, element) == IF BlocksMay(s, element) THEN s ELSE BlocksOff(s, element)
BlocksDocument(s, doc) == BlocksMore(s, doc) \/ BlocksOf(s, doc) # {}
\* Whether a page shows nothing new for now. One that has loaded is past the timeout that the standard leaves to browsers.
BlocksPage(s, id) == LET page == WebPageAt(s, id) IN IF page.isLoaded \/ page.isClosed \/ page.worker # Absent \/ page.document = Null THEN FALSE ELSE BlocksDocument(s, page.document)
BlocksFrames(s, id) == MorphHolds(s, id) \/ BlocksPage(s, id)

\* Links of the type "expect" (HTML §4.6.8.6), which block rendering until the element that they name is parsed.
ExpectIs(s, element) == WebIsHtml(s, element, {N("link")}) /\ N("expect") \in WebRels(s, element)
\* Processes an internal resource link.
ExpectLook(s, element) ==
  LET doc == O(s, element).slots.doc
      url == WebEncodingParse(s, doc, WebAttrOr(s, element, N("href"), <<>>))
      found == WebIndicatedAt(s, doc, url.url.fragment)
      parser == MarkupParser(s, doc)
      isOpen == IF parser = Absent THEN FALSE ELSE \E i \in DOMAIN parser.h.stack : parser.h.stack[i].el = found
      isWaiting == O(s, doc).slots.readiness = "loading" /\ WebIsConnected(s, element) /\ ExpectIs(s, element) /\ BlocksAsked(s, element) /\ WebAttrOr(s, element, N("href"), <<>>) # <<>>
                   /\ CssMediaMet(CssMediaQueries(CssTokensOf(WebAttrOr(s, element, N("media"), <<>>)))) /\ (found = Null \/ isOpen)
  IN IF O(s, doc).slots.contentType # N("text/html") THEN s ELSE IF ~url.ok THEN BlocksOff(s, element) ELSE IF [url.url EXCEPT !.fragment = Empty] # [WebDocumentUrl(s, doc) EXCEPT !.fragment = Empty] THEN BlocksOff(s, element)
     ELSE IF isWaiting THEN BlocksOn(s, element) ELSE BlocksOff(s, element)
\* Processes the internal resource links of a document. The model does so before each script and each frame, which is when the parser's progress shows.
ExpectLookAll(s, doc) ==
  LET blocks == BlocksOf(s, doc) IN IF blocks = {} THEN s ELSE WebFold(LAMBDA acc, element : IF ExpectIs(acc, element) THEN ExpectLook(acc, element) ELSE acc, s, SetToSeqFrom(blocks, <<>>))
ExpectLookPages(s) ==
  WebFold(LAMBDA acc, id : IF BlocksPage(acc, id) THEN ExpectLookAll(acc, WebPageAt(acc, id).document) ELSE acc, s, [id \in 1..Len(s.realms) |-> id] \o <<>>)
