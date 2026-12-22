\* Child navigables and auxiliary ones (HTML §7.3), each with a realm of its own whose page has the
\* Window and document. A Window here is its own WindowProxy, so a page that leaves a document other
\* than its first about:blank stops. An iframe's slot frame is its page, or 0.
\* A copy of the realm that every page starts from, whose objects follow the state's.
WebMoveValue(v, offset) == IF v \in {Absent, Empty} THEN v ELSE IF v.type = "object" THEN Obj(v.id + offset) ELSE v
WebMoveDesc(d, offset) ==
  IF d.value # Absent THEN IF d.value.type = "object" THEN [d EXCEPT !.value = Obj(@.id + offset)] ELSE d
  ELSE [d EXCEPT !.get = WebMoveValue(@, offset), !.set = WebMoveValue(@, offset)]
WebMoveObject(o, offset, id) ==
  LET slots == o.slots
      moved == CASE o.class = "builtin" -> [slots EXCEPT !.realm = id]
                 [] "page" \in DOMAIN slots -> [slots EXCEPT !.page = id]
                 [] "stackGet" \in DOMAIN slots -> [stackGet |-> WebMoveValue(slots.stackGet, offset), stackSet |-> WebMoveValue(slots.stackSet, offset)]
                 [] OTHER -> slots
  IN [o EXCEPT !.proto = WebMoveValue(@, offset), !.slots = moved,
               !.props = [bucket \in DOMAIN @ |-> [key \in DOMAIN @[bucket] |-> WebMoveDesc(@[bucket][key], offset)]]]
WebMovePages(s, pages, offset, id) ==
  IF pages = <<>> THEN s
  ELSE WebMovePages([s EXCEPT !.objs = HeapAppendFrom(@, [i \in DOMAIN Head(pages) |-> WebMoveObject(Head(pages)[i], offset, id)], 1)], Tail(pages), offset, id)
WebNewRealm(s) ==
  LET base == WebRealmState
      offset == s.objs.size
      id == Len(s.realms) + 1
      intrinsics == [name \in DOMAIN base.realm |-> base.realm[name] + offset]
      s1 == WebMovePages(s, base.objs.pages, offset, id)
  IN HoldEnvs([s1 EXCEPT !.envs = HeapAppendFrom(@, GlobalEnvironments(offset, s.envs.size), 1),
                         !.realms = Append(@, [intrinsics |-> intrinsics, globalEnv |-> s.envs.size + 3])])
\* Opens a page with an about:blank document, and returns the new state and the page.
WebOpenPage(s, container, opener, name) ==
  LET s1 == WebNewRealm(s)
      id == Len(s1.realms)
      cell == WebPageCell(s1, id)
      s2 == SetO(s1, cell, [O(s1, cell) EXCEPT !.slots = [container |-> container, opener |-> opener, name |-> name, born |-> WebState(s).time] @@ WebPageStart])
      doc == WebNewPageDocument(EnterRealm(s2, id), N("about:blank"))
      html == WebUnder(SetSlots(doc.s, doc.v, [mode |-> "quirks"]), doc.v, doc.v, N("html"))
      head == WebUnder(html.s, doc.v, html.v, N("head"))
      body == WebUnder(head.s, doc.v, html.v, N("body"))
  IN [s |-> SetWebState(EnterRealm(IF WebIsSecure(s) THEN body.s ELSE WebHideSecure(body.s), s.realmId), [hasFrames |-> TRUE]), v |-> id]
WebFrameOf(s, element) == LET slots == O(s, element).slots IN IF "frame" \in DOMAIN slots THEN slots.frame ELSE 0
\* The pages of the frames in a document's tree, in tree order.
WebFrames(s, doc) ==
  IF ~WebState(s).hasFrames THEN <<>>
  ELSE LET pages == ConcatMap(WebDescendants(s, doc), LAMBDA x : IF WebIs(s, x, "Element") THEN <<WebFrameOf(s, x)>> ELSE <<>>) IN SelectSeq(pages, LAMBDA page : page # 0)

\* Navigates a page to a URL (§7.4.2), whose document is there by the page's next task. A page that
\* already waits for one leaves that behind.
WebNavigateTo(s, id, url, markup) ==
  LET order == WebNextId(s)
      container == WebPageAt(s, id).container
      parent == WebPageOfNode(s, container)
      s1 == SetWebPageAt(order.s, id, [navigation |-> order.v])
      s2 == IF container = Null THEN s1 ELSE SetWebPageAt(s1, parent, [delays |-> WebPageAt(s1, parent).delays \cup {container}])
      task == [kind |-> "page", url |-> url, markup |-> markup, navigation |-> order.v]
  IN EnterRealm(WebAddTimer(EnterRealm(s2, id), NumFromInt(0), task).s, s.realmId)
WebHtmlSource(text) == [type |-> N("text/html"), charset |-> N("utf-8"), text |-> text]
WebNoSource == WebHtmlSource(<<>>)
WebHasXmlType(type) == LET mime == MimeParse(type) IN IF mime = Absent THEN FALSE ELSE MimeIsXml(mime) \/ MimeEssence(mime) = N("image/svg+xml")
WebNavigatePage(s, id, url) ==
  LET resource == WebResourceOf(url)
      isLocal == url.scheme \in {N("http"), N("https")} /\ WebWriteOrigin(url) = WebWriteOrigin(WebOriginUrl(s))
  IN CASE url.scheme = N("about") /\ WebWriteUrlWithout(url) = N("about:blank") -> WebNavigateTo(s, id, WebWriteUrl(url), WebNoSource)
       [] url.scheme = N("javascript") -> WebStopWhere("a javascript: URL")
       [] ~isLocal -> WebStopWhere("a page from another origin")
       [] resource = Absent -> WebStopWhere("a page that the page's host doesn't have")
       [] resource.text = Absent \/ ~(resource.type = N("text/html") \/ WebHasXmlType(resource.type)) -> WebStopWhere("a page that isn't HTML or XML")
       [] OTHER -> WebNavigateTo(s, id, WebWriteUrl(url), [type |-> resource.type, charset |-> resource.charset, text |-> resource.text])
WebRunNavigation(s, task) ==
  LET doc == WebNewPageDocument(s, task.url)
      s1 == SetWebPage(SetSlots(doc.s, doc.v, [readiness |-> "loading", isSrcdoc |-> task.url = N("about:srcdoc")]), [isInitial |-> FALSE, born |-> WebState(s).time, created |-> IF task.url[1] = 97 THEN Absent ELSE task.url])
  IN IF WebPage(s).navigation # task.navigation THEN s ELSE IF ~WebPage(s).isInitial THEN WebStopWhere("a page's second document")
     ELSE WebParsePage(s1, doc.v, task.markup)

\* The iframe and frame elements (§4.8.5).
WebConnectFrame(s, element) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebConnectFrameIn(t, element)]).s
WebConnectFrameIn(s, element) ==
  LET opened == WebOpenPage(s, element, Null, Str(WebAttrOr(s, element, N("name"), <<>>)))
      s1 == SetSlots(opened.s, element, [frame |-> opened.v])
  IN IF WebPageOfNode(s, element) = 0 THEN s ELSE IF WebHasAttr(s, element, N("sandbox")) THEN WebStopWhere("a sandboxed frame")
     ELSE WebProcessFrame(s1, element, TRUE)
WebProcessFrame(s, element, isFirst) ==
  LET id == WebFrameOf(s, element)
      isInline == WebIsHtml(s, element, {N("iframe")})
      srcdoc == IF isInline THEN WebAttrOrAbsent(s, element, N("srcdoc")) ELSE Absent
      src == WebAttrOr(s, element, N("src"), <<>>)
      parsed == IF src = <<>> THEN WebParseUrl(N("about:blank"), Empty) ELSE WebEncodingParse(s, O(s, element).slots.doc, src)
      url == IF parsed.ok THEN parsed.url ELSE WebParseUrl(N("about:blank"), Empty).url
      isBlank == WebWriteUrlWithout(url) = N("about:blank")
  IN IF srcdoc # Absent THEN WebNavigateTo(s, id, N("about:srcdoc"), WebHtmlSource(srcdoc))
     ELSE IF isBlank /\ isFirst THEN WebFire(s, element, N("load")).s
     ELSE IF isInline /\ WebLower(WebAttrOr(s, element, N("loading"), <<>>)) = N("lazy") THEN WebStopWhere("a frame that loads lazily")
     ELSE WebNavigatePage(s, id, url)
WebFrameChanged(s, element, local) ==
  LET id == WebFrameOf(s, element)
      isSource == local = N("srcdoc") \/ (local = N("src") /\ WebAttrOrAbsent(s, element, N("srcdoc")) = Absent)
  IN CASE id = 0 -> s
       [] local = N("name") -> SetWebPageAt(s, id, [name |-> Str(WebAttrOr(s, element, N("name"), <<>>))])
       [] isSource -> WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebProcessFrame(t, element, FALSE)]).s
       [] OTHER -> s
\* A frame's document has loaded.
WebFrameLoaded(s, element) ==
  LET id == WebPageOfNode(s, element)
      s1 == SetWebPageAt(s, id, [delays |-> WebPageAt(s, id).delays \ {element}])
  IN WebFire(s1, element, N("load")).s
\* Closes the pages of the frames among some nodes, and those inside them.
WebCloseFrames(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET element == Head(nodes)
      id == IF WebIs(s, element, "Element") THEN WebFrameOf(s, element) ELSE 0
      parent == WebPageOfNode(s, element)
      s1 == IF id = 0 THEN s ELSE WebClosePage(SetSlots(s, element, [frame |-> 0]), id)
  IN WebCloseFrames(IF id = 0 \/ parent = 0 THEN s1 ELSE SetWebPageAt(s1, parent, [delays |-> WebPageAt(s1, parent).delays \ {element}]), Tail(nodes))
WebClosePage(s, id) ==
  LET doc == WebPageAt(s, id).document
      s1 == LockClose(WebCloseFrames(s, WebIncludingDescendants(s, doc)), id)
  IN SetSlots(SetWebPageAt(s1, id, [isClosed |-> TRUE, container |-> Null]), doc, [page |-> 0])
WebFrameDocument(s, this) == LET id == WebFrameOf(s, this) IN Ok(s, IF id = 0 THEN Null ELSE WebPageAt(s, id).document)
WebFrameWindow(s, this) == LET id == WebFrameOf(s, this) IN Ok(s, IF id = 0 THEN Null ELSE WebWindowAt(s, id))
HTMLIFrameElement_get_contentDocument(s, this) == WebFrameDocument(s, this)
HTMLIFrameElement_get_contentWindow(s, this) == WebFrameWindow(s, this)
HTMLIFrameElement_getSVGDocument(s, this, a) == Ok(s, Null)
HTMLFrameElement_get_contentDocument(s, this) == WebFrameDocument(s, this)
HTMLFrameElement_get_contentWindow(s, this) == WebFrameWindow(s, this)
HTMLIFrameElement_get_srcdoc(s, this) == Ok(s, Str(WebAttrOr(s, this, N("srcdoc"), <<>>)))
HTMLIFrameElement_set_srcdoc(s, this, v) == WebSetText(s, this, N("srcdoc"), HtmlMarkup(v))

\* A Window's relations to others (§7.2.2).
WebParentPage(s, id) == LET container == WebPageAt(s, id).container IN IF container = Null THEN id ELSE WebPageOfNode(s, container)
WebTopPage(s, id) == IF WebParentPage(s, id) = id THEN id ELSE WebTopPage(s, WebParentPage(s, id))
Window_get_window(s, this) == Ok(s, Intrinsic(s, "GlobalObject"))
Window_get_self(s, this) == Ok(s, Intrinsic(s, "GlobalObject"))
Window_get_frames(s, this) == Ok(s, Intrinsic(s, "GlobalObject"))
Window_get_parent(s, this) == Ok(s, IF WebPage(s).isClosed THEN Null ELSE WebWindowAt(s, WebParentPage(s, s.realmId)))
Window_get_top(s, this) == Ok(s, IF WebPage(s).isClosed THEN Null ELSE WebWindowAt(s, WebTopPage(s, s.realmId)))
Window_get_frameElement(s, this) == Ok(s, WebPage(s).container)
Window_get_length(s, this) == Ok(s, IntV(Len(WebFrames(s, WebPage(s).document))))
Window_get_closed(s, this) == Ok(s, Bool(WebPage(s).isClosed))
Window_get_name(s, this) == Ok(s, WebPage(s).name)
Window_set_name(s, this, v) == Ok(SetWebPage(s, [name |-> v]), Undefined)
Window_get_opener(s, this) == Ok(s, WebPage(s).opener)
Window_set_opener(s, this, v) ==
  IF v = Null THEN Ok(SetWebPage(s, [opener |-> Null]), Undefined) ELSE WebDone(DefinePropertyOrThrow(s, this, SV("opener"), DataDesc(v, TRUE, TRUE, TRUE)))
Window_close(s, this, a) ==
  LET page == WebPage(s) IN Ok(IF page.isClosed \/ page.container # Null \/ (page.opener = Null /\ Len(page.entries) > 1) THEN s ELSE WebClosePage(s, s.realmId), Undefined)
\* The features of a window, each <<name, value>>, and whether one is on (§7.2.2.1).
WebFeatures(units) ==
  LET isMark(c) == c \in {9, 10, 12, 13, 32, 44, 61}
      Words(text) == SelectSeq(WebSplitOn([i \in DOMAIN text |-> IF isMark(text[i]) THEN 32 ELSE text[i]], 32), LAMBDA x : x # <<>>)
      parts == SelectSeq(WebSplitOn(units, 44), LAMBDA x : Words(x) # <<>>)
      Named(part) ==
        LET at == WebFirstOf(part, {61}, 1)
            before == Words(SubSeq(part, 1, at - 1))
            after == Words(SubSeq(part, at + 1, Len(part)))
        IN [i \in 1..(IF before = <<>> THEN 0 ELSE Len(before) - 1) |-> <<before[i], <<>>>>] \o (IF before = <<>> THEN <<>> ELSE <<<<before[Len(before)], IF after = <<>> THEN <<>> ELSE after[1]>>>>)
  IN ConcatMap(parts, Named)
WebHasFeature(features, name) ==
  \E i \in DOMAIN features : features[i][1] = name /\ (features[i][2] \in {<<>>, N("yes"), N("true")} \/ WebDigitsOf(features[i][2]) > 0)
\* The window open steps (§7.2.2.1).
Window_open(s, this, a) ==
  LET isEmpty == a[1].value = <<>>
      target == a[2].value
      word == WebLower(target)
      isWord == word \in {N("_self"), N("_parent"), N("_top")}
      isNew == target = <<>> \/ word = N("_blank")
      features == WebFeatures(WebLower(a[3].value))
      isAlone == WebHasFeature(features, N("noopener")) \/ WebHasFeature(features, N("noreferrer"))
      parsed == IF isEmpty THEN WebParseUrl(N("about:blank"), Empty) ELSE WebEncodingParse(s, WebPage(s).document, a[1].value)
      isBlank == WebWriteUrlWithout(parsed.url) = N("about:blank")
      here == WebPageOf(s, this)
      parent == WebPageAt(s, here).container
      named == {id \in DOMAIN s.realms : ~WebPageAt(s, id).isClosed /\ WebPageAt(s, id).name = Str(target)}
      found == CASE word = N("_self") -> here
                 [] word = N("_parent") -> IF parent = Null THEN here ELSE WebPageOfNode(s, parent)
                 [] word = N("_top") -> StorageTop(s, here)
                 [] OTHER -> CHOOSE id \in named : \A other \in named : id <= other
      gone == IF isEmpty THEN s ELSE WebNavigatePage(s, found, parsed.url)
      name == IF isNew THEN EmptyStr ELSE a[2]
      opened == IF isAlone THEN WebOpenPage(s, Null, Null, name) ELSE WebOpenPage(s, Null, this, name)
      copied == IF isAlone THEN opened.s ELSE StorageCopy(opened.s, here, opened.v)
  IN CASE ~parsed.ok -> WebThrow(s, "SyntaxError")
       [] isWord \/ (~isNew /\ named # {}) ->
            Ok(IF isAlone THEN gone ELSE SetWebPageAt(gone, found, [opener |-> IF found = here THEN WebPageAt(s, here).opener ELSE this]), IF isAlone /\ ~isWord THEN Null ELSE WebWindowAt(s, found))
       [] OTHER -> Ok(IF isBlank THEN copied ELSE WebNavigatePage(copied, opened.v, parsed.url), IF isAlone THEN Null ELSE WebWindowAt(copied, opened.v))