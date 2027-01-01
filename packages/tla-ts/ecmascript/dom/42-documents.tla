\* The page's Window and Document, beyond the node tree (DOM §4.5, HTML §3.1 and §7.2).
Document_new(s, this, a) ==
  Ok(SetSlots(s, this, WebNodeStart(this) @@ [type |-> "xml", contentType |-> N("application/xml"), url |-> N("about:blank"),
                                             mode |-> "no-quirks", readiness |-> "complete"]), this)
Document_get_defaultView(s, this) == Ok(s, IF WebIsActive(s, this) THEN WebWindowAt(s, WebPageOf(s, this)) ELSE Null)
Document_get_URL(s, this) == Ok(s, Str(O(s, this).slots.url))
Document_get_documentURI(s, this) == Ok(s, Str(O(s, this).slots.url))
Document_get_compatMode(s, this) == Ok(s, IF WebMode(s, this) = "quirks" THEN SV("BackCompat") ELSE SV("CSS1Compat"))
WebCharset(s, doc) == WebSlotOr(s, doc, "charset", "UTF-8")
Document_get_characterSet(s, this) == Ok(s, Str(EncodingNamed[WebCharset(s, this)].units))
Document_get_charset(s, this) == Document_get_characterSet(s, this)
Document_get_inputEncoding(s, this) == Document_get_characterSet(s, this)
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
      doc == WebInHome(s, this, LAMBDA t : WebNewDocument(t, "XMLDocument", "xml", type, N("about:blank")))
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
DOMImplementation_createHTMLDocument(s, this, a) == LET doc == WebInHome(s, this, LAMBDA t : WebNewHtmlDocument(t, a[1])) IN Ok(doc.s, doc.v)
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
\* The attribute map of a processing instruction, as a list of <<name, value>>, which its data's pseudo-attributes give
\* (Associating Style Sheets with XML documents §4) until a method sets one. The slot pi keeps what a method set, as [data, map].
PiSpaces == {9, 10, 13, 32}
\* Text with its references replaced, or Absent where one is wrong.
PiText(units, i, so) ==
  LET next == WebFirstOf(units, {38}, i)
      end == WebFirstOf(units, {59}, next)
      name == SubSeq(units, next + 1, end - 1)
      isHex == FetchStarts(name, N("#x"))
      digits == IF isHex THEN SubSeq(name, 3, Len(name)) ELSE Tail(name)
      Digit(c) == CASE c \in 48..57 -> c - 48 [] isHex /\ c \in 65..70 -> c - 55 [] isHex /\ c \in 97..102 -> c - 87 [] OTHER -> 99
      isNumber == digits # <<>> /\ Len(digits) < 8 /\ \A k \in DOMAIN digits : Digit(digits[k]) # 99
      code == WebFold(LAMBDA total, c : total * (IF isHex THEN 16 ELSE 10) + Digit(c), 0, digits)
      value == CASE name = N("lt") -> <<60>> [] name = N("gt") -> <<62>> [] name = N("amp") -> <<38>> [] name = N("quot") -> <<34>> [] name = N("apos") -> <<39>>
                 [] name # <<>> /\ (IF name = <<>> THEN FALSE ELSE name[1] = 35) /\ isNumber -> IF XmlIsChar(code) /\ code \in 1..1114111 /\ code \notin 55296..57343 THEN HtmlUnitsOf(code) ELSE Absent
                 [] OTHER -> Absent
  IN IF next > Len(units) THEN so \o SubSeq(units, i, Len(units)) ELSE IF end > Len(units) THEN Absent ELSE IF value = Absent THEN Absent
     ELSE PiText(units, end + 1, so \o SubSeq(units, i, next - 1) \o value)
PiParse(units, i, map) ==
  LET start == WebSkip(units, i, PiSpaces)
      end == WebFirstOf(units, PiSpaces \cup {61}, start)
      equals == WebSkip(units, end, PiSpaces)
      open == WebSkip(units, equals + 1, PiSpaces)
      close == WebFirstOf(units, {units[open]}, open + 1)
      name == SubSeq(units, start, end - 1)
      raw == SubSeq(units, open + 1, close - 1)
      value == PiText(raw, 1, <<>>)
  IN IF start > Len(units) THEN map
     ELSE IF (i > 1 /\ start = i) \/ equals > Len(units) \/ open > Len(units) \/ ~WebIsXmlName(name) THEN <<>>
     ELSE IF units[equals] # 61 \/ units[open] \notin {34, 39} \/ close > Len(units) THEN <<>>
     ELSE IF 60 \in Range(raw) \/ value = Absent \/ (\E k \in DOMAIN map : map[k][1] = name) THEN <<>>
     ELSE PiParse(units, close + 1, Append(map, <<name, value>>))
PiMap(s, pi) ==
  LET slots == O(s, pi).slots
      kept == IF "pi" \in DOMAIN slots THEN slots.pi ELSE Absent
  IN IF kept = Absent THEN PiParse(slots.data, 1, <<>>) ELSE IF kept.data = slots.data THEN kept.map ELSE PiParse(slots.data, 1, <<>>)
PiAt(map, name) == LET found == {i \in DOMAIN map : map[i][1] = name} IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
PiWrite(s, pi, map) ==
  LET Escaped(units) == ConcatMap(units, LAMBDA c : CASE c = 38 -> N("&amp;") [] c = 60 -> N("&lt;") [] c = 62 -> N("&gt;") [] c = 34 -> N("&quot;") [] OTHER -> <<c>>)
      data == JoinUnits([i \in DOMAIN map |-> map[i][1] \o <<61, 34>> \o Escaped(map[i][2]) \o <<34>>], <<32>>)
  IN SetSlots(WebReplaceData(s, pi, 0, Len(O(s, pi).slots.data), data).s, pi, [pi |-> [data |-> data, map |-> map]])
PiPut(s, pi, name, value) ==
  LET map == PiMap(s, pi)
      i == PiAt(map, name)
  IN PiWrite(s, pi, IF i = 0 THEN Append(map, <<name, value>>) ELSE [map EXCEPT ![i] = <<name, value>>])
PiDrop(s, pi, i) == LET map == PiMap(s, pi) IN PiWrite(s, pi, SubSeq(map, 1, i - 1) \o SubSeq(map, i + 1, Len(map)))
ProcessingInstruction_new(s, this, a) ==
  LET data == IF a[2] = Absent THEN <<>> ELSE a[2].value IN
  IF ~WebIsXmlName(a[1].value) \/ WebHasUnits(data, N("?>")) THEN WebThrow(s, "InvalidCharacterError")
  ELSE Ok(SetSlots(s, this, WebNodeStart(WebPage(s).document) @@ [piTarget |-> a[1].value, data |-> data]), this)
ProcessingInstruction_hasAttributes(s, this, a) == Ok(s, Bool(PiMap(s, this) # <<>>))
ProcessingInstruction_getAttributeNames(s, this, a) == LET map == PiMap(s, this) IN CreateArrayFromList(s, [i \in DOMAIN map |-> Str(map[i][1])])
ProcessingInstruction_getAttribute(s, this, a) ==
  LET map == PiMap(s, this)
      i == PiAt(map, a[1].value)
  IN Ok(s, IF i = 0 THEN Null ELSE Str(map[i][2]))
ProcessingInstruction_hasAttribute(s, this, a) == Ok(s, Bool(PiAt(PiMap(s, this), a[1].value) # 0))
ProcessingInstruction_setAttribute(s, this, a) ==
  IF ~WebIsAttributeName(a[1].value) THEN WebThrow(s, "InvalidCharacterError") ELSE Ok(PiPut(s, this, a[1].value, a[2].value), Undefined)
ProcessingInstruction_removeAttribute(s, this, a) == LET i == PiAt(PiMap(s, this), a[1].value) IN Ok(IF i = 0 THEN s ELSE PiDrop(s, this, i), Undefined)
ProcessingInstruction_toggleAttribute(s, this, a) ==
  LET i == PiAt(PiMap(s, this), a[1].value)
      force == a[2]
  IN CASE ~WebIsAttributeName(a[1].value) -> WebThrow(s, "InvalidCharacterError")
       [] i = 0 -> IF force = False THEN Ok(s, False) ELSE Ok(PiPut(s, this, a[1].value, <<>>), True)
       [] force # True -> Ok(PiDrop(s, this, i), False)
       [] OTHER -> Ok(s, True)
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
       [] OTHER -> Ok(SetSlots(event.s, event.v, [isTrusted |-> FALSE, isInitialized |-> FALSE]), event.v)
