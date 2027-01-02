\* Attributes and elements (DOM §4.9).
WebAttrAt(s, element, ns, local) ==
  LET attrs == O(s, element).slots.attrs
      found == {i \in DOMAIN attrs : attrs[i].local = local /\ attrs[i].ns = ns}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
\* The value of an attribute in no namespace, or Absent.
WebAttrOrAbsent(s, element, local) ==
  LET i == WebAttrAt(s, element, Null, local) IN IF i = 0 THEN Absent ELSE O(s, element).slots.attrs[i].value
\* A qualified name as an element's attributes are looked up by.
WebAttrName(s, element, name) ==
  IF O(s, element).slots.ns = WebHtmlNamespace /\ WebIsHtmlDocument(s, O(s, element).slots.doc) THEN WebLower(name) ELSE name
WebAttrNamed(s, element, name) ==
  LET attrs == O(s, element).slots.attrs
      sought == WebAttrName(s, element, name)
      found == {i \in DOMAIN attrs : attrs[i].name = sought}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : \A j \in found : i <= j
WebAttr(ns, prefix, local, value) ==
  [ns |-> ns, prefix |-> prefix, local |-> local, name |-> IF prefix = Null THEN local ELSE prefix.value \o <<58>> \o local,
   value |-> value, node |-> Null]
\* The names of the events that only some elements have handlers for.
WebOwnHandlers(s, element) ==
  CASE WebIsHtml(s, element, {N("usermedia")}) -> {N("stream")} [] WebIsHtml(s, element, CaptureButtons) -> {N("track")} [] WebIsHtml(s, element, {N("portal")}) -> {N("message"), N("messageerror")} [] SmilIs(s, element) -> SmilHandlers [] OTHER -> {}
\* Handles an attribute's change, whose new value is Null where it was removed. An event handler
\* content attribute sets the handler that its name gives (HTML §8.1.8.1).
WebAttrChanged(given, element, attr, old, value) ==
  LET changed == IF attr.ns = Null /\ attr.local = N("style") /\ value # Null THEN DrawnText(CspStyle(given, element, value.value), value.value) ELSE IF attr.ns = Null /\ value # Null THEN DrawnNoticed(given, DrawnIsHint(attr.local, value.value)) ELSE given
      s == WebQueueRecord(IF attr.ns = Null THEN SvgAttrChanged(changed, element, attr.local) ELSE changed, "attributes", element,
                          [WebMutation EXCEPT !.name = Str(attr.local), !.ns = attr.ns, !.old = IF old = Absent THEN Null ELSE Str(old)])
      controlled == IF attr.ns = Null THEN WebControlChanged(WebUnlink(s, element, attr.local), element, attr.local, old, IF value = Null THEN Absent ELSE value.value) ELSE s
      reacted == IF WebCustomState(s, element) # "custom" THEN controlled
                 ELSE WebEnqueueCallback(controlled, element, "attributeChangedCallback", <<Str(attr.local), IF old = Absent THEN Null ELSE Str(old), value, attr.ns>>)
      noted == IF WebState(s).hasAssociated /\ attr.ns = Null THEN WebAssociatedChanged(reacted, element, attr.local) ELSE reacted
      shown == IF WebState(s).hasOverlays /\ attr.ns = Null /\ attr.local = N("popover") THEN WebPopoverChanged(noted, element, old)
               ELSE IF attr.ns = Null /\ attr.local = N("open") /\ WebIsHtml(noted, element, {N("dialog")}) THEN DialogAttrChanged(noted, element, old, value) ELSE noted
      fresh == IF attr.ns = Null /\ attr.local = N("nonce") THEN DropSlot(shown, element, "nonce") ELSE shown
      timed == IF attr.ns = Null /\ attr.local = N("containertiming") THEN RegionChanged(fresh, element) ELSE IF attr.ns = Null /\ attr.local \in TrailAttrs THEN TrailMarked(fresh, element) ELSE fresh
      played == IF ~WebState(s).hasSmil THEN timed ELSE IF SmilIs(s, element) THEN SmilChanged(timed, element) ELSE IF attr.local = N("id") THEN SmilPlayed(timed, FALSE) ELSE timed
      freed == IF attr.ns = Null /\ attr.local = N("blocking") THEN BlocksAttr(played, element) ELSE played
      s1 == IF WebState(s).hasShadows /\ attr.ns = Null THEN WebSlotAttrChanged(freed, element, attr.local) ELSE freed IN
  IF attr.ns = Null /\ Len(attr.local) > 2 /\ SubSeq(attr.local, 1, 2) = N("on") /\ SubSeq(attr.local, 3, Len(attr.local)) \in WebHandlerNames \cup WebOwnHandlers(s, element) /\ O(s, element).slots.ns \in {WebHtmlNamespace, HtmlNamespaces.math, HtmlNamespaces.svg}
  THEN LET checked == IF value = Null THEN [s |-> s1, isBlocked |-> FALSE] ELSE CspInline(s1, "script attribute", element, value.value) IN
       IF checked.isBlocked THEN checked.s ELSE WebHandlerSet(checked.s, element, SubSeq(attr.local, 3, Len(attr.local)), IF value = Null THEN Null ELSE [type |-> "raw", value |-> value.value]).s
  ELSE IF attr.ns = Null /\ attr.local = N("href") /\ WebIsHtml(s, element, {N("base")}) /\ WebIsConnected(s, element) THEN CspBaseSeen(s1, element)
  ELSE IF attr.ns = Null /\ attr.local \in {N("name"), N("content")} /\ WebIsHtml(s, element, {N("meta")}) THEN FitMeta(NetMetaSeen(s1, element), element)
  ELSE IF attr.ns = Null /\ WebIsHtml(s, element, {N("link")}) THEN WebLinkChanged(s1, element, attr.local, old, value)
  ELSE IF attr.local = N("href") /\ value # Null /\ WebIs(s, element, "SVGScriptElement") THEN WebConnectScript(s1, element)
  ELSE IF attr.local = N("href") /\ WebIs(s, element, "SVGUseElement") THEN OuterChanged(s1, element)
  ELSE IF attr.local = N("href") /\ ImageIsSvg(s, element) THEN ImageUpdate(s1, element, FALSE)
  ELSE IF attr.ns = Null /\ WebIsHtml(s, element, {N("img"), N("source")}) /\ (ImageIs(s, element) \/ ImageInPicture(s, element)) THEN ImageAttrChanged(s1, element, attr.local, old, value)
  ELSE IF attr.ns = Null /\ attr.local \in {N("width"), N("height")} /\ WebIsHtml(s, element, {N("canvas")}) THEN CanvasAttrChanged(s1, element)
  ELSE IF attr.ns = Null /\ WebIsHtml(s, element, {N("video"), N("audio"), N("track")}) THEN MediaAttrChanged(s1, element, attr.local, value)
  ELSE IF attr.ns = Null /\ attr.local = N("src") /\ WebIsHtml(s, element, {N("portal")}) THEN PortalSource(s1, element)
  ELSE IF WebIsHtml(s, element, WebFramers) /\ attr.ns = Null THEN WebFrameChanged(s1, element, attr.local)
  ELSE IF WebIsHtml(s, element, WebLoaders) /\ attr.ns = Null THEN EmbedChanged(s1, element, attr.local)
  ELSE IF WebIsHtml(s, element, {N("script")}) /\ attr.ns = Null /\ attr.local = N("src") /\ value # Null /\ WebPageOfNode(s, element) # 0 /\ WebIsConnected(s, element) THEN WebConnectScript(s1, element)
  ELSE IF WebIsHtml(s, element, {N("script")}) /\ attr.ns = Null /\ attr.local = N("async") /\ value # Null
  THEN SetSlots(s1, element, [isForcedAsync |-> FALSE]) ELSE s1
WebAppendAttr(s, element, attr) ==
  WebAttrChanged(SetSlots(s, element, [attrs |-> Append(O(s, element).slots.attrs, attr)]), element, attr, Absent, Str(attr.value))
WebChangeAttr(s, element, i, value) ==
  LET attrs == O(s, element).slots.attrs
  IN WebAttrChanged(SetSlots(s, element, [attrs |-> [attrs EXCEPT ![i].value = value]]), element, attrs[i], attrs[i].value, Str(value))
WebRemoveAttr(s, element, i) ==
  LET attrs == O(s, element).slots.attrs
      attr == attrs[i]
      s1 == SetSlots(s, element, [attrs |-> SubSeq(attrs, 1, i - 1) \o SubSeq(attrs, i + 1, Len(attrs))])
      s2 == IF attr.node = Null THEN s1 ELSE SetSlots(s1, attr.node, [element |-> Null, value |-> attr.value])
  IN WebAttrChanged(s2, element, attr, attr.value, Null)
WebPutAttr(s, element, ns, prefix, local, value) ==
  LET i == WebAttrAt(s, element, ns, local) IN
  IF i = 0 THEN WebAppendAttr(s, element, WebAttr(ns, prefix, local, value)) ELSE WebChangeAttr(s, element, i, value)

\* An attribute's Attr object, which it gets where it has none, and the new state.
WebAttrNode(s, element, i) ==
  LET slots == O(s, element).slots
      attr == slots.attrs[i]
      node == WebNewNode(s, "Attr", slots.doc, [ns |-> attr.ns, prefix |-> attr.prefix, local |-> attr.local, name |-> attr.name,
                                                value |-> attr.value, element |-> element])
  IN IF attr.node # Null THEN Ok(s, attr.node)
     ELSE Ok(SetSlots(node.s, element, [attrs |-> [slots.attrs EXCEPT ![i].node = node.v]]), node.v)
\* An Attr's place in its element's attribute list.
WebAttrPlace(s, node) == LET slots == O(s, node).slots IN WebAttrAt(s, slots.element, slots.ns, slots.local)
WebAttrValue(s, node) ==
  LET slots == O(s, node).slots IN IF slots.element = Null THEN slots.value ELSE O(s, slots.element).slots.attrs[WebAttrPlace(s, node)].value
WebSetAttrValue(s, node, v) ==
  LET slots == O(s, node).slots
      got == TrustValue(s, slots.element, slots.ns, slots.local, v)
      Put(t, value) == LET element == O(t, node).slots.element IN IF element = Null THEN SetSlots(t, node, [value |-> value]) ELSE WebChangeAttr(t, element, WebAttrPlace(t, node), value)
  IN IF slots.element = Null THEN Ok(Put(s, WebUnits(v)), Undefined) ELSE IF IsAbrupt(got) THEN got ELSE Ok(Put(got.s, Val(got).value), Undefined)
Attr_get_namespaceURI(s, this) == Ok(s, O(s, this).slots.ns)
Attr_get_prefix(s, this) == Ok(s, O(s, this).slots.prefix)
Attr_get_localName(s, this) == Ok(s, Str(O(s, this).slots.local))
Attr_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
Attr_get_value(s, this) == Ok(s, Str(WebAttrValue(s, this)))
Attr_set_value(s, this, v) == WebSetAttrValue(s, this, v)
Attr_get_ownerElement(s, this) == Ok(s, O(s, this).slots.element)
Attr_get_specified(s, this) == Ok(s, True)

Element_get_namespaceURI(s, this) == Ok(s, O(s, this).slots.ns)
Element_get_prefix(s, this) == Ok(s, O(s, this).slots.prefix)
Element_get_localName(s, this) == Ok(s, Str(O(s, this).slots.local))
Element_get_tagName(s, this) ==
  LET slots == O(s, this).slots IN Ok(s, Str(IF WebAttrName(s, this, <<65>>) = <<97>> THEN WebUpper(slots.name) ELSE slots.name))
WebReflected(s, this, local) ==
  LET i == WebAttrAt(s, this, Null, local) IN Ok(s, IF i = 0 THEN EmptyStr ELSE Str(O(s, this).slots.attrs[i].value))
Element_get_id(s, this) == WebReflected(s, this, N("id"))
Element_get_className(s, this) == WebReflected(s, this, N("class"))
Element_get_slot(s, this) == WebReflected(s, this, N("slot"))
Element_set_id(s, this, v) == Ok(WebPutAttr(s, this, Null, Null, N("id"), v.value), Undefined)
Element_set_className(s, this, v) == Ok(WebPutAttr(s, this, Null, Null, N("class"), v.value), Undefined)
Element_set_slot(s, this, v) == Ok(WebPutAttr(s, this, Null, Null, N("slot"), v.value), Undefined)
Element_hasAttributes(s, this, a) == Ok(s, Bool(O(s, this).slots.attrs # <<>>))
Element_getAttributeNames(s, this, a) ==
  LET attrs == O(s, this).slots.attrs IN CreateArrayFromList(s, [i \in DOMAIN attrs |-> Str(attrs[i].name)])
WebValueAt(s, element, i) == Ok(s, IF i = 0 THEN Null ELSE Str(O(s, element).slots.attrs[i].value))
WebNamespace(v) == IF v = EmptyStr THEN Null ELSE v
Element_getAttribute(s, this, a) == WebValueAt(s, this, WebAttrNamed(s, this, a[1].value))
Element_getAttributeNS(s, this, a) == WebValueAt(s, this, WebAttrAt(s, this, WebNamespace(a[1]), a[2].value))
Element_hasAttribute(s, this, a) == Ok(s, Bool(WebAttrNamed(s, this, a[1].value) # 0))
Element_hasAttributeNS(s, this, a) == Ok(s, Bool(WebAttrAt(s, this, WebNamespace(a[1]), a[2].value) # 0))
Element_setAttribute(s, this, a) ==
  LET old == WebAttrNamed(s, this, a[1].value)
      attr == O(s, this).slots.attrs[old]
      name == WebAttrName(s, this, a[1].value)
      got == IF old = 0 THEN TrustValue(s, this, Null, name, a[2]) ELSE TrustValue(s, this, attr.ns, attr.local, a[2])
      value == Val(got).value
      i == WebAttrNamed(got.s, this, a[1].value)
  IN IF ~WebIsAttributeName(a[1].value) THEN WebThrow(s, "InvalidCharacterError") ELSE IF IsAbrupt(got) THEN got
     ELSE Ok(IF i = 0 THEN WebAppendAttr(got.s, this, WebAttr(Null, Null, name, value)) ELSE WebChangeAttr(got.s, this, i, value), Undefined)
Element_setAttributeNS(s, this, a) ==
  LET name == WebExtract(s, a[1], a[2].value, "attribute")
      got == TrustValue(s, this, Val(name).ns, Val(name).local, a[3])
  IN IF IsAbrupt(name) THEN name ELSE IF IsAbrupt(got) THEN got ELSE Ok(WebPutAttr(got.s, this, Val(name).ns, Val(name).prefix, Val(name).local, Val(got).value), Undefined)
Element_removeAttribute(s, this, a) ==
  LET i == WebAttrNamed(s, this, a[1].value) IN Ok(IF i = 0 THEN s ELSE WebRemoveAttr(s, this, i), Undefined)
Element_removeAttributeNS(s, this, a) ==
  LET i == WebAttrAt(s, this, WebNamespace(a[1]), a[2].value) IN Ok(IF i = 0 THEN s ELSE WebRemoveAttr(s, this, i), Undefined)
Element_toggleAttribute(s, this, a) ==
  LET i == WebAttrNamed(s, this, a[1].value)
      force == a[2]
  IN CASE ~WebIsAttributeName(a[1].value) -> WebThrow(s, "InvalidCharacterError")
       [] i = 0 /\ force # False -> Ok(WebAppendAttr(s, this, WebAttr(Null, Null, WebAttrName(s, this, a[1].value), <<>>)), True)
       [] i = 0 -> Ok(s, False)
       [] force # True -> Ok(WebRemoveAttr(s, this, i), False)
       [] OTHER -> Ok(s, True)
Element_getAttributeNode(s, this, a) ==
  LET i == WebAttrNamed(s, this, a[1].value) IN IF i = 0 THEN Ok(s, Null) ELSE WebAttrNode(s, this, i)
Element_getAttributeNodeNS(s, this, a) ==
  LET i == WebAttrAt(s, this, WebNamespace(a[1]), a[2].value) IN IF i = 0 THEN Ok(s, Null) ELSE WebAttrNode(s, this, i)
Element_removeAttributeNode(s, this, a) ==
  IF O(s, a[1]).slots.element # this THEN WebThrow(s, "NotFoundError") ELSE Ok(WebRemoveAttr(s, this, WebAttrPlace(s, a[1])), a[1])

\* Documents (§4.5).
\* Flattens element creation options, whose value is [is, registry], each Absent where it is the default.
WebElementOptions(s, options, doc) ==
  LET isGiven == options # Absent /\ "type" \notin DOMAIN options
      is == IF isGiven /\ "is" \in DOMAIN options THEN options["is"].value ELSE Absent
      registry == IF isGiven /\ "customElementRegistry" \in DOMAIN options THEN options["customElementRegistry"] ELSE Absent
  IN IF registry # Absent /\ (is # Absent \/ WebIsForeignRegistry(s, registry, doc)) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(s, [is |-> is, registry |-> registry])
\* Whether a registry is the global one of another document.
WebIsForeignRegistry(s, registry, doc) == registry # Null /\ ~WebIsScoped(s, registry) /\ registry # WebDocumentRegistry(s, doc)
Document_createElement(s, this, a) ==
  IF ~WebIsElementName(a[1].value) THEN WebThrow(s, "InvalidCharacterError")
  ELSE
  LET slots == O(s, this).slots
      ns == IF slots.type = "html" \/ slots.contentType = N("application/xhtml+xml") THEN WebHtmlNamespace ELSE Null
      options == WebElementOptions(s, a[2], this)
      local == IF slots.type = "html" THEN WebLower(a[1].value) ELSE a[1].value
      element == WebCreateElement(s, this, ns, Null, local, Val(options).is, TRUE, Val(options).registry)
  IN IF IsAbrupt(options) THEN options ELSE Ok(element.s, element.v)
Document_createElementNS(s, this, a) ==
  LET name == WebExtract(s, a[1], a[2].value, "element") IN IF IsAbrupt(name) THEN name ELSE
  LET options == WebElementOptions(s, a[3], this)
      element == WebCreateElement(s, this, Val(name).ns, Val(name).prefix, Val(name).local, Val(options).is, TRUE, Val(options).registry)
  IN IF IsAbrupt(options) THEN options ELSE Ok(element.s, element.v)
Document_createTextNode(s, this, a) == LET text == WebNewText(s, this, a[1].value) IN Ok(text.s, text.v)
Document_createComment(s, this, a) == LET comment == WebNewNode(s, "Comment", this, [data |-> a[1].value]) IN Ok(comment.s, comment.v)
Document_createDocumentFragment(s, this, a) == LET fragment == WebNewNode(s, "DocumentFragment", this, <<>>) IN Ok(fragment.s, fragment.v)
Document_importNode(s, this, a) ==
  IF WebIs(s, a[1], "Document") \/ WebIsShadowRoot(s, a[1]) THEN WebThrow(s, "NotSupportedError")
  ELSE LET isOption == "type" \notin DOMAIN a[2]
           isDeep == IF isOption THEN a[2]["selfOnly"] # True ELSE a[2] = True
           wanted == IF isOption /\ "customElementRegistry" \in DOMAIN a[2] THEN a[2]["customElementRegistry"] ELSE Null
           copy == WebClone(s, a[1], this, isDeep, Null, IF wanted = Null THEN WebDocumentRegistry(s, this) ELSE wanted)
       IN IF WebIsForeignRegistry(s, wanted, this) THEN WebThrow(s, "NotSupportedError") ELSE Ok(copy.s, copy.v)
Document_adoptNode(s, this, a) ==
  IF WebIs(s, a[1], "Document") THEN WebThrow(s, "NotSupportedError") ELSE IF WebIsShadowRoot(s, a[1]) THEN WebThrow(s, "HierarchyRequestError") ELSE Ok(WebAdopt(s, a[1], this), a[1])
Document_get_documentElement(s, this) == Ok(s, WebDocumentElement(s, this))
Document_get_body(s, this) == Ok(s, WebBody(s, this))
Document_get_head(s, this) ==
  LET root == WebDocumentElement(s, this) IN
  Ok(s, IF root = Null \/ ~WebIsHtml(s, root, {N("html")}) THEN Null ELSE WebHtmlFrom(s, WebLink(s, root, "first"), {N("head")}))
WebStartDocument(s) ==
  LET doc == WebNewPageDocument(s, N("about:blank")) IN SetSlots(doc.s, doc.v, [readiness |-> "loading"])
\* Gives the current realm's Window a new document.
WebNewPageDocument(s, url) ==
  LET old == WebPage(s).document
      s1 == IF old = Null THEN s ELSE SetSlots(s, old, [page |-> 0])
      doc == WebNewDocument(s1, "Document", "html", N("text/html"), url)
      registry == WebNewRegistry(doc.s, FALSE)
      page == WebPage(s)
      from == CASE url \notin {N("about:blank"), N("about:srcdoc")} -> Null
                [] page.container # Null -> O(s, page.container).slots.doc
                [] page.opener # Null -> WebPageAt(s, WebPageOf(s, page.opener)).document
                [] OTHER -> Null
      based == IF from = Null THEN registry.s ELSE SetSlots(registry.s, doc.v, [aboutBase |-> WebBaseUrl(s, from)])
  IN [s |-> SetWebPage(SetSlots(based, doc.v, [page |-> s.realmId, registry |-> registry.v, charset |-> "UTF-8"]), [document |-> doc.v]), v |-> doc.v]
Window_get_document(s, this) == Ok(s, WebPage(s).document)
