\* The page's Window and Document, beyond the node tree (DOM §4.5, HTML §3.1 and §7.2).
Window_get_length(s, this) == Ok(s, IntV(0))
Window_get_closed(s, this) == Ok(s, False)
Window_get_frameElement(s, this) == Ok(s, Null)
Window_get_name(s, this) == Ok(s, WebState(s).name)
Window_set_name(s, this, v) == Ok(SetWebState(s, [name |-> v]), Undefined)
Window_get_opener(s, this) == Ok(s, Null)
Window_set_opener(s, this, v) ==
  IF v = Null THEN Ok(s, Undefined) ELSE WebDone(DefinePropertyOrThrow(s, this, SV("opener"), DataDesc(v, TRUE, TRUE, TRUE)))

Document_new(s, this, a) ==
  Ok(SetSlots(s, this, WebNodeStart(this) @@ [type |-> "xml", contentType |-> N("application/xml"), url |-> N("about:blank"),
                                             mode |-> "no-quirks", readiness |-> "complete"]), this)
Document_get_defaultView(s, this) == Ok(s, IF this = WebState(s).document THEN Intrinsic(s, "GlobalObject") ELSE Null)
Document_get_URL(s, this) == Ok(s, Str(O(s, this).slots.url))
Document_get_documentURI(s, this) == Ok(s, Str(O(s, this).slots.url))
Document_get_compatMode(s, this) == Ok(s, IF WebMode(s, this) = "quirks" THEN SV("BackCompat") ELSE SV("CSS1Compat"))
Document_get_characterSet(s, this) == Ok(s, SV("UTF-8"))
Document_get_charset(s, this) == Ok(s, SV("UTF-8"))
Document_get_inputEncoding(s, this) == Ok(s, SV("UTF-8"))
Document_get_contentType(s, this) == Ok(s, Str(O(s, this).slots.contentType))
Document_get_doctype(s, this) ==
  LET found == SelectSeq(WebChildren(s, this), LAMBDA child : WebIs(s, child, "DocumentType")) IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
Document_get_readyState(s, this) ==
  LET readiness == O(s, this).slots.readiness IN
  Ok(s, CASE readiness = "loading" -> SV("loading") [] readiness = "interactive" -> SV("interactive") [] OTHER -> SV("complete"))
Document_set_body(s, this, v) ==
  LET body == WebBody(s, this)
      root == WebDocumentElement(s, this)
  IN CASE ~WebIsHtml(s, v, {N("body"), N("frameset")}) -> WebThrow(s, "HierarchyRequestError")
       [] v = body -> Ok(s, Undefined)
       [] body # Null -> WebDone(Node_replaceChild(s, WebLink(s, body, "parent"), <<v, body>>))
       [] root = Null -> WebThrow(s, "HierarchyRequestError")
       [] OTHER -> WebDone(WebPreInsert(s, v, root, Null))

\* The document's title. The child text content is that of its Text children.
WebChildText(s, node) ==
  ConcatMap(SelectSeq(WebChildren(s, node), LAMBDA child : WebIs(s, child, "Text")), LAMBDA text : O(s, text).slots.data)
WebTitleElement(s, doc) ==
  LET found == SelectSeq(WebDescendants(s, doc), LAMBDA node : WebIsHtml(s, node, {N("title")})) IN IF found = <<>> THEN Null ELSE found[1]
Document_get_title(s, this) ==
  LET title == WebTitleElement(s, this) IN Ok(s, IF title = Null THEN EmptyStr ELSE Str(WebJoined(WebSplit(WebChildText(s, title), 1, 1, <<>>))))
Document_set_title(s, this, v) ==
  LET root == WebDocumentElement(s, this)
      title == WebTitleElement(s, this)
      head == Document_get_head(s, this).c.value
      made == WebNewElement(s, this, WebHtmlNamespace, Null, N("title"))
  IN CASE root = Null \/ O(s, root).slots.ns # WebHtmlNamespace \/ (title = Null /\ head = Null) -> Ok(s, Undefined)
       [] title # Null -> Node_set_textContent(s, title, v)
       [] OTHER -> Node_set_textContent(WebInsert(made.s, made.v, head, Null), made.v, v)

\* DOMImplementation (DOM §4.5.1) and doctypes (§4.6).
Document_get_implementation(s, this) == WebSame(s, this, "implementation", "DOMImplementation", [doc |-> this])
WebNewDoctype(s, doc, name, publicId, systemId) ==
  WebNewNode(s, "DocumentType", doc, [name |-> name, publicId |-> publicId, systemId |-> systemId])
DOMImplementation_hasFeature(s, this, a) == Ok(s, True)
DOMImplementation_createDocumentType(s, this, a) ==
  LET doctype == WebNewDoctype(s, O(s, this).slots.doc, a[1].value, a[2].value, a[3].value) IN
  IF ~WebHasNone(a[1].value, WebSpaces \cup {0, 62}) THEN WebThrow(s, "InvalidCharacterError") ELSE Ok(doctype.s, doctype.v)
DOMImplementation_createDocument(s, this, a) ==
  LET type == CASE a[1] = WebHtmlNamespace -> N("application/xhtml+xml")
                [] a[1] = SV("http://www.w3.org/2000/svg") -> N("image/svg+xml")
                [] OTHER -> N("application/xml")
      doc == WebNewDocument(s, "XMLDocument", "xml", type, N("about:blank"))
      element == IF a[2] = EmptyStr THEN Ok(doc.s, Null) ELSE Document_createElementNS(doc.s, doc.v, <<a[1], a[2], Absent>>)
  IN IF IsAbrupt(element) THEN element ELSE
     LET s1 == IF a[3] = Null THEN element.s ELSE WebInsert(element.s, a[3], doc.v, Null)
     IN Ok(IF Val(element) = Null THEN s1 ELSE WebInsert(s1, Val(element), doc.v, Null), doc.v)
\* Creates an element under a parent, and returns the new state and the element.
WebUnder(s, doc, parent, local) ==
  LET element == WebNewElement(s, doc, WebHtmlNamespace, Null, local) IN [s |-> WebInsert(element.s, element.v, parent, Null), v |-> element.v]
WebNewHtmlDocument(s, title) ==
  LET doc == WebNewDocument(s, "Document", "html", N("text/html"), N("about:blank"))
      doctype == WebNewDoctype(doc.s, doc.v, N("html"), <<>>, <<>>)
      html == WebUnder(WebInsert(doctype.s, doctype.v, doc.v, Null), doc.v, doc.v, N("html"))
      head == WebUnder(html.s, doc.v, html.v, N("head"))
      titled == WebUnder(head.s, doc.v, head.v, N("title"))
      text == WebNewText(titled.s, doc.v, title.value)
      body == WebUnder(IF title = Absent THEN head.s ELSE WebInsert(text.s, text.v, titled.v, Null), doc.v, html.v, N("body"))
  IN [s |-> body.s, v |-> doc.v]
DOMImplementation_createHTMLDocument(s, this, a) == LET doc == WebNewHtmlDocument(s, a[1]) IN Ok(doc.s, doc.v)
DocumentType_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
DocumentType_get_publicId(s, this) == Ok(s, Str(O(s, this).slots.publicId))
DocumentType_get_systemId(s, this) == Ok(s, Str(O(s, this).slots.systemId))

\* XML's Name production, over code units.
WebNameStarts ==
  <<<<58, 58>>, <<65, 90>>, <<95, 95>>, <<97, 122>>, <<192, 214>>, <<216, 246>>, <<248, 767>>, <<880, 893>>, <<895, 8191>>, <<8204, 8205>>,
    <<8304, 8591>>, <<11264, 12271>>, <<12289, 55295>>, <<63744, 64975>>, <<65008, 65533>>>>
WebNameRest == <<<<45, 46>>, <<48, 57>>, <<183, 183>>, <<768, 879>>, <<8255, 8256>>>>
WebIsIn(c, ranges) == \E i \in DOMAIN ranges : ranges[i][1] <= c /\ c <= ranges[i][2]
WebIsXmlName(units) ==
  /\ units # <<>>
  /\ \A i \in DOMAIN units :
       CASE units[i] >= 55296 /\ units[i] <= 56191 -> i < Len(units) /\ units[i + 1] >= 56320 /\ units[i + 1] <= 57343
         [] units[i] >= 56320 /\ units[i] <= 57343 -> i > 1 /\ units[i - 1] >= 55296 /\ units[i - 1] <= 56191
         [] OTHER -> WebIsIn(units[i], WebNameStarts) \/ (i > 1 /\ WebIsIn(units[i], WebNameRest))
WebHasUnits(units, sought) == \E i \in 0..(Len(units) - Len(sought)) : SubSeq(units, i + 1, i + Len(sought)) = sought
Document_createProcessingInstruction(s, this, a) ==
  LET pi == WebNewNode(s, "ProcessingInstruction", this, [piTarget |-> a[1].value, data |-> a[2].value]) IN
  IF ~WebIsXmlName(a[1].value) \/ WebHasUnits(a[2].value, N("?>")) THEN WebThrow(s, "InvalidCharacterError") ELSE Ok(pi.s, pi.v)
ProcessingInstruction_get_target(s, this) == Ok(s, Str(O(s, this).slots.piTarget))
Document_createCDATASection(s, this, a) ==
  LET section == WebNewNode(s, "CDATASection", this, [data |-> a[1].value]) IN
  IF WebIsHtmlDocument(s, this) THEN WebThrow(s, "NotSupportedError")
  ELSE IF WebHasUnits(a[1].value, N("]]>")) THEN WebThrow(s, "InvalidCharacterError") ELSE Ok(section.s, section.v)
Document_createAttribute(s, this, a) ==
  LET local == IF WebIsHtmlDocument(s, this) THEN WebLower(a[1].value) ELSE a[1].value IN
  IF ~WebIsAttributeName(a[1].value) THEN WebThrow(s, "InvalidCharacterError") ELSE WebNewAttr(s, this, Null, Null, local)
Document_createAttributeNS(s, this, a) ==
  LET name == WebExtract(s, a[1], a[2].value, "attribute") IN
  IF IsAbrupt(name) THEN name ELSE WebNewAttr(s, this, Val(name).ns, Val(name).prefix, Val(name).local)
WebNewAttr(s, doc, ns, prefix, local) ==
  LET attr == WebAttr(ns, prefix, local, <<>>)
      node == WebNewNode(s, "Attr", doc, [ns |-> ns, prefix |-> prefix, local |-> local, name |-> attr.name, value |-> <<>>, element |-> Null])
  IN Ok(node.s, node.v)

WebLegacyEvents(name) ==
  CASE name \in {N("event"), N("events"), N("htmlevents"), N("svgevents")} -> "Event"
    [] name \in {N("mouseevent"), N("mouseevents")} -> "MouseEvent"
    [] name \in {N("uievent"), N("uievents")} -> "UIEvent"
    [] name = N("beforeunloadevent") -> "BeforeUnloadEvent"
    [] name = N("compositionevent") -> "CompositionEvent"
    [] name = N("customevent") -> "CustomEvent"
    [] name = N("devicemotionevent") -> "DeviceMotionEvent"
    [] name = N("deviceorientationevent") -> "DeviceOrientationEvent"
    [] name = N("dragevent") -> "DragEvent"
    [] name = N("focusevent") -> "FocusEvent"
    [] name = N("hashchangeevent") -> "HashChangeEvent"
    [] name = N("keyboardevent") -> "KeyboardEvent"
    [] name = N("messageevent") -> "MessageEvent"
    [] name = N("storageevent") -> "StorageEvent"
    [] name = N("textevent") -> "TextEvent"
    [] OTHER -> ""
Document_createEvent(s, this, a) ==
  LET interface == WebLegacyEvents(WebLower(a[1].value))
      event == WebCreateEvent(s, interface, <<>>, <<>>)
  IN CASE interface = "" -> WebThrow(s, "NotSupportedError")
       [] interface \notin DOMAIN WebEventInits -> WebStopWhere("createEvent of an event without a constructor")
       [] OTHER -> Ok(SetSlots(event.s, event.v, [isTrusted |-> FALSE, isInitialized |-> FALSE]), event.v)

\* The page's load (HTML §13.2.7), which its script runs in.
WebSetReadiness(s, doc, readiness) == WebFire(SetSlots(s, doc, [readiness |-> readiness]), doc, N("readystatechange")).s
WebEndParsing(s) ==
  LET s1 == WebSetReadiness(s, WebState(s).document, "interactive")
      s2 == WebAddTimer(s1, NumFromInt(0), [kind |-> "contentLoaded"]).s
  IN WebAddTimer(s2, NumFromInt(0), [kind |-> "load"]).s
WebContentLoaded(s) == WebFireWith(s, WebState(s).document, "Event", N("DOMContentLoaded"), [bubbles |-> True]).s
WebLoad(s) ==
  LET s1 == WebSetReadiness(s, WebState(s).document, "complete")
      event == WebCreateEvent(s1, "Event", N("load"), <<>>)
  IN WebDispatch(event.s, event.v, Intrinsic(event.s, "GlobalObject"), TRUE).s
