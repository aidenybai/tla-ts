\* HTML in the DOM's APIs (HTML §8.5 and §13.3).
\* Parses a string as the content of a target, an element or a DocumentFragment that has a host, and
\* returns the new state and a DocumentFragment (HTML §13.4). Its scripts don't run.
HtmlTokenizerState(entry, isScripted) ==
  CASE entry.tag \in {"title", "textarea"} -> "rcdata"
    [] entry.tag \in {"style", "xmp", "iframe", "noembed", "noframes"} -> "rawtext"
    [] entry.tag = "script" -> "script"
    [] entry.tag = "noscript" /\ isScripted -> "rawtext"
    [] entry.tag = "plaintext" -> "plaintext"
    [] OTHER -> "data"
HtmlFormOf(s, node) == IF node = Null \/ WebIsHtml(s, node, {N("form")}) THEN node ELSE HtmlFormOf(s, WebLink(s, node, "parent"))
HtmlNamespaceName(ns) ==
  CASE ns = HtmlNamespaces.html -> "html" [] ns = HtmlNamespaces.svg -> "svg" [] ns = HtmlNamespaces.math -> "math" [] OTHER -> "other"
\* Starts a parser of a fragment (§13.4) for a target, whose nodes go to a place, or where that is Absent, into a new fragment.
HtmlFragmentParser(s, target, place, hasShadows, sanitizer) ==
  LET element == IF WebIs(s, target, "Element") THEN target ELSE WebLink(s, target, "host")
      slots == O(s, element).slots
      ns == HtmlNamespaceName(slots.ns)
      entry == HtmlEntry(element, HtmlContentNamespace(s, target), slots.local, HtmlIsPoint([name |-> slots.local, attrs |-> slots.attrs], ns))
      isScripted == WebIsActive(s, slots.doc) /\ (IF WebIsActive(s, slots.doc) THEN "scripts" \notin WebPageAt(s, WebPageOf(s, slots.doc)).flags ELSE FALSE)
      doc == WebNewDocument(s, "Document", "html", N("text/html"), N("about:blank"))
      root == WebNewElement(SetSlots(doc.s, doc.v, [mode |-> O(s, slots.doc).slots.mode]), doc.v, WebHtmlNamespace, Null, N("html"))
      registry == IF WebIs(s, target, "Element") \/ WebIsShadowRoot(s, target) THEN WebRegistryOf(s, target) ELSE Null
      rooted == WebInsert(SetSlots(root.s, root.v, [registry |-> registry]), root.v, doc.v, Null)
      fragment == IF place # Absent THEN [s |-> rooted, v |-> place.parent] ELSE WebNewNode(rooted, "DocumentFragment", IF sanitizer # Absent THEN doc.v ELSE O(s, target).slots.doc, <<>>)
      h == [HtmlNewParser(fragment.s, doc.v, <<>>) EXCEPT
              !.context = [isForeign |-> ns # "html"] @@ [entry EXCEPT !.tag = CASE ns = "html" -> HtmlTagOf(slots.local) [] ns = "other" -> "other" [] OTHER -> @], !.redirects = (root.v :> IF place = Absent THEN [parent |-> fragment.v, child |-> Null] ELSE place), !.sanitizer = sanitizer,
              !.hasShadows = hasShadows, !.isScripted = isScripted, !.state = HtmlTokenizerState(HtmlEntry(element, ns, slots.local, FALSE), isScripted),
              !.stack = <<HtmlEntry(root.v, "html", N("html"), FALSE)>>, !.templates = IF ns = "html" /\ slots.local = N("template") THEN <<"in template">> ELSE <<>>,
              !.form = HtmlFormOf(s, element)]
  IN HtmlReset(h)
HtmlParseFragment(s, target, markup, hasShadows, sanitizer) ==
  LET h == HtmlFragmentParser(s, target, Absent, hasShadows, sanitizer)
      parsed == HtmlParse([h EXCEPT !.in = HtmlInput(markup)])
      fragment == h.redirects[h.stack[1].el].parent
  IN [s |-> IF sanitizer = Absent THEN parsed.s ELSE WebAdopt(parsed.s, fragment, O(s, target).slots.doc), v |-> fragment]
\* Parses some markup with the options that Trusted Types gave for it, [text, options].
HtmlFragment(s, target, given) ==
  LET config == SanitizerFrom(s, given.options, FALSE)
      parsed == HtmlParseFragment(config.s, target, given.text, FALSE, Val(config))
  IN IF ~WebIsHtmlDocument(s, O(s, target).slots.doc) THEN XmlFragment(s, target, given.text) ELSE IF IsAbrupt(config) THEN config ELSE Ok(parsed.s, parsed.v)
\* Lets the scripts of a fragment run where its options say so.
HtmlFreed(fragment, options) ==
  IF IsAbrupt(fragment) THEN fragment ELSE IF ~SanitizerRuns(fragment.s, options) THEN fragment
  ELSE Ok(HtmlUnstart(fragment.s, SelectSeq(WebIncludingDescendants(fragment.s, Val(fragment)), LAMBDA x : WebIsScript(fragment.s, x))), Val(fragment))

\* Serializes a node's children (§13.3).
HtmlVoid ==
  {N("area"), N("base"), N("basefont"), N("bgsound"), N("br"), N("col"), N("embed"), N("frame"), N("hr"), N("img"), N("input"), N("keygen"),
   N("link"), N("meta"), N("param"), N("source"), N("track"), N("wbr")}
HtmlLiteral == {N("style"), N("script"), N("xmp"), N("iframe"), N("noembed"), N("noframes"), N("plaintext")}
HtmlEscape(units, isAttribute) ==
  LET escaped == {38, 60, 62, 160} \cup (IF isAttribute THEN {34} ELSE {}) IN
  IF \A i \in DOMAIN units : units[i] \notin escaped THEN units
  ELSE ConcatMap(units, LAMBDA c : CASE c = 38 -> N("&amp;")
                                     [] c = 160 -> N("&nbsp;")
                                     [] c = 34 /\ isAttribute -> N("&quot;")
                                     [] c = 60 -> N("&lt;")
                                     [] c = 62 -> N("&gt;")
                                     [] OTHER -> <<c>>)
HtmlAttributeName(attr) ==
  CASE attr.ns = Null -> attr.local
    [] attr.ns = WebXmlNamespace -> N("xml:") \o attr.local
    [] attr.ns = WebXmlnsNamespace -> IF attr.local = N("xmlns") THEN attr.local ELSE N("xmlns:") \o attr.local
    [] attr.ns = HtmlXlink -> N("xlink:") \o attr.local
    [] OTHER -> attr.name
HtmlIsVoid(s, node) == WebIsHtml(s, node, HtmlVoid)
HtmlSerializeText(s, node) ==
  LET slots == O(s, node).slots
      parent == slots.parent
  IN IF parent # Null /\ (WebIsHtml(s, parent, HtmlLiteral) \/ (WebIsHtml(s, parent, {N("noscript")}) /\ WebIsActive(s, slots.doc))) THEN slots.data
     ELSE HtmlEscape(slots.data, FALSE)
\* Shows the shadow roots that options ask for, which are [isSerializable, roots].
HtmlSerializeShadow(s, node, options) ==
  LET shadow == WebShadowOf(s, node)
      slots == O(s, shadow).slots
      own == WebRegistryOf(s, shadow)
      shared == WebDocumentRegistry(s, slots.doc)
      IsGlobal(registry) == registry # Null /\ ~WebIsScoped(s, registry)
      hasRegistry == ~(own = Null /\ shared = Null) /\ ~(IsGlobal(own) /\ IsGlobal(shared))
  IN IF shadow = Null THEN <<>> ELSE IF ~(options.isSerializable /\ slots.serializable = True) /\ shadow \notin options.roots THEN <<>>
     ELSE N("<template shadowrootmode=\"") \o (IF slots.mode = "open" THEN N("open") ELSE N("closed")) \o <<34>>
          \o (IF slots.delegates = True THEN N(" shadowrootdelegatesfocus=\"\"") ELSE <<>>) \o (IF slots.serializable = True THEN N(" shadowrootserializable=\"\"") ELSE <<>>)
          \o (IF slots.assignment = "manual" THEN N(" shadowrootslotassignment=\"manual\"") ELSE <<>>) \o (IF slots.clonable = True THEN N(" shadowrootclonable=\"\"") ELSE <<>>)
          \o (IF hasRegistry THEN N(" shadowrootcustomelementregistry=\"\"") ELSE <<>>) \o <<62>> \o HtmlSerializeWith(s, shadow, options) \o N("</template>")
HtmlSerializeOne(s, node) == HtmlSerializeOneWith(s, node, [isSerializable |-> FALSE, roots |-> {}])
HtmlSerializeOneWith(s, node, options) ==
  LET slots == O(s, node).slots
      name == IF slots.ns \in {HtmlNamespaces.html, HtmlNamespaces.svg, HtmlNamespaces.math} THEN slots.local ELSE slots.name
      attributes == ConcatMap(slots.attrs, LAMBDA attr : <<32>> \o HtmlAttributeName(attr) \o <<61, 34>> \o HtmlEscape(attr.value, TRUE) \o <<34>>)
      is == WebIsValue(s, node)
      isShown == is # Absent /\ WebAttrAt(s, node, Null, N("is")) = 0
      registry == WebRegistryOf(s, node)
      isApart == /\ WebOwnRegistry(s, node) # Absent /\ slots.ns = WebHtmlNamespace /\ WebAttrAt(s, node, Null, N("customelementregistry")) = 0
                 /\ registry # WebInheritedRegistry(s, node) /\ (registry = Null \/ WebIsScoped(s, registry))
      start == <<60>> \o name \o (IF isApart THEN N(" customelementregistry=\"\"") ELSE <<>>) \o (IF isShown THEN N(" is=\"") \o HtmlEscape(is, TRUE) \o <<34>> ELSE <<>>) \o attributes \o <<62>>
  IN CASE WebIs(s, node, "Element") -> IF HtmlIsVoid(s, node) THEN start ELSE start \o HtmlSerializeWith(s, node, options) \o <<60, 47>> \o name \o <<62>>
       [] WebIs(s, node, "Text") -> HtmlSerializeText(s, node)
       [] WebIs(s, node, "Comment") -> N("<!--") \o slots.data \o N("-->")
       [] WebIs(s, node, "ProcessingInstruction") -> N("<?") \o slots.piTarget \o <<32>> \o slots.data \o N("?>")
       [] OTHER -> N("<!DOCTYPE ") \o slots.name \o <<62>>
HtmlSerialize(s, node) == HtmlSerializeWith(s, node, [isSerializable |-> FALSE, roots |-> {}])
HtmlSerializeWith(s, node, options) ==
  IF HtmlIsVoid(s, node) THEN <<>>
  ELSE HtmlSerializeShadow(s, node, options) \o ConcatMap(WebChildren(s, IF WebIsHtml(s, node, {N("template")}) THEN O(s, node).slots.content ELSE node), LAMBDA child : HtmlSerializeOneWith(s, child, options))
HtmlSerialized(s, this, isOuter) ==
  LET xml == IF isOuter THEN XmlOneOf(s, this) ELSE XmlOutEach(s, WebChildren(s, IF WebIsHtml(s, this, {N("template")}) THEN O(s, this).slots.content ELSE this), Null, XmlFirstMap, 1) IN
  IF WebIsHtmlDocument(s, O(s, this).slots.doc) THEN Ok(s, Str(IF isOuter THEN HtmlSerializeOne(s, this) ELSE HtmlSerialize(s, this)))
  ELSE IF xml.ok THEN Ok(s, Str(xml.t)) ELSE WebThrow(s, "InvalidStateError")
Element_get_innerHTML(s, this) == HtmlSerialized(s, this, FALSE)
ShadowRoot_get_innerHTML(s, this) == HtmlSerialized(s, this, FALSE)
Element_get_outerHTML(s, this) == HtmlSerialized(s, this, TRUE)
HtmlReplaceWith(parsed, given, target) == LET fragment == HtmlFreed(parsed, given.options) IN IF IsAbrupt(fragment) THEN fragment ELSE Ok(WebReplaceAll(fragment.s, Val(fragment), target), Undefined)
Element_set_innerHTML(s, this, v) == TrustMarkup(s, this, v, N("Element innerHTML"), LAMBDA t, given : LET target == SanitizerHome(t, this) IN HtmlReplaceWith(HtmlFragment(t, target, given), given, target))
ShadowRoot_set_innerHTML(s, this, v) == TrustMarkup(s, this, v, N("ShadowRoot innerHTML"), LAMBDA t, given : HtmlReplaceWith(HtmlFragment(t, this, given), given, this))
HtmlBodyFor(s, node) == WebNewElement(s, O(s, node).slots.doc, WebHtmlNamespace, Null, N("body"))
Element_set_outerHTML(s, this, v) == TrustMarkup(s, this, v, N("Element outerHTML"), LAMBDA t, given : HtmlSetOuter(t, this, given))
HtmlSetOuter(s, this, given) ==
  LET parent == WebLink(s, this, "parent")
      isFragment == WebIs(s, parent, "DocumentFragment")
      body == HtmlBodyFor(s, this)
      fragment == HtmlFreed(IF isFragment THEN HtmlFragment(body.s, body.v, given) ELSE HtmlFragment(s, parent, given), given.options)
  IN CASE parent = Null -> Ok(s, Undefined)
       [] WebIs(s, parent, "Document") -> WebThrow(s, "NoModificationAllowedError")
       [] IsAbrupt(fragment) -> fragment
       [] OTHER -> WebDone(Node_replaceChild(fragment.s, parent, <<Val(fragment), this>>))
Element_insertAdjacentHTML(s, this, a) == TrustMarkup(s, this, a[2], N("Element insertAdjacentHTML"), LAMBDA t, given : HtmlInsertBeside(t, this, WebLower(a[1].value), given))
HtmlInsertBeside(s, this, where, given) ==
  LET
      isOutside == where \in {N("beforebegin"), N("afterend")}
      context == IF isOutside THEN WebLink(s, this, "parent") ELSE this
      needsBody == ~WebIs(s, context, "Element") \/ (WebIsHtmlDocument(s, O(s, context).slots.doc) /\ WebIsHtml(s, context, {N("html")}))
      body == HtmlBodyFor(s, this)
      fragment == HtmlFreed(IF needsBody THEN HtmlFragment(body.s, body.v, given) ELSE HtmlFragment(s, context, given), given.options)
      child == CASE where = N("beforebegin") -> this
                 [] where = N("afterbegin") -> WebLink(fragment.s, this, "first")
                 [] where = N("beforeend") -> Null
                 [] OTHER -> WebLink(fragment.s, this, "next")
  IN CASE where \notin {N("beforebegin"), N("afterbegin"), N("beforeend"), N("afterend")} -> WebThrow(s, "SyntaxError")
       [] isOutside /\ (context = Null \/ WebIs(s, context, "Document")) -> WebThrow(s, "NoModificationAllowedError")
       [] IsAbrupt(fragment) -> fragment
       [] OTHER -> WebDone(WebPreInsert(fragment.s, Val(fragment), context, child))
HTMLTemplateElement_get_content(s, this) == Ok(s, O(s, this).slots.content)

DOMParser_new(s, this, a) == Ok(s, this)
DOMParser_parseFromString(from, this, a) ==
  LET got == TrustString(from, WebHomeOf(from, this), "TrustedHTML", a[1], N("DOMParser parseFromString"))
      s == got.s
      text == Val(got).value
      url == WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> O(t, WebPage(t).document).slots.url]).v
      doc == WebNewDocument(s, "Document", "html", N("text/html"), url)
      parsed == HtmlParse(HtmlNewParser(doc.s, doc.v, text))
      xml == XmlParseDocument(s, text, a[2].value, url)
  IN IF IsAbrupt(got) THEN got ELSE IF a[2].value # N("text/html") THEN Ok(xml.s, xml.v) ELSE Ok(parsed.s, doc.v)

\* A fragment whose scripts can run (HTML §8.5.7).
Range_createContextualFragment(s, this, a) ==
  LET node == O(s, this).slots.start.node
      got == TrustInput(s, WebHomeOf(s, this), a[1], [runScripts |-> True], N("Range createContextualFragment"), FALSE, WebIsHtmlDocument(s, O(s, node).slots.doc))
  IN IF IsAbrupt(got) THEN got ELSE HtmlContextual(got.s, node, Val(got))
HtmlContextual(s, node, given) ==
  LET parent == WebLink(s, node, "parent")
      element == CASE WebIs(s, node, "Element") -> node
                   [] (WebIs(s, node, "Text") \/ WebIs(s, node, "Comment")) /\ WebIs(s, parent, "Element") -> parent
                   [] OTHER -> Null
      needsBody == element = Null \/ (WebIsHtml(s, element, {N("html")}) /\ WebIsHtmlDocument(s, O(s, element).slots.doc))
      body == HtmlBodyFor(s, node)
      parsed == IF needsBody THEN HtmlFragment(body.s, body.v, given) ELSE HtmlFragment(s, element, given)
      fragment == IF IsAbrupt(parsed) \/ WebIsHtmlDocument(s, O(s, node).slots.doc) THEN parsed ELSE Ok(HtmlUnwrap(parsed.s, Val(parsed)), Val(parsed))
  IN HtmlFreed(fragment, given.options)
\* Puts the children of the html, head and body elements of an XML document's fragment in their place.
HtmlUnwrap(s, node) ==
  LET wraps == SelectSeq(WebChildren(s, node), LAMBDA x : WebIsHtml(s, x, {N("html"), N("head"), N("body")}))
      s1 == WebFold(LAMBDA state, child : WebInsert(WebRemove(state, child), child, node, wraps[1]), s, WebChildren(s, wraps[1]))
  IN IF wraps = <<>> THEN s ELSE HtmlUnwrap(WebRemove(s1, wraps[1]), node)
HtmlUnstart(s, scripts) ==
  IF scripts = <<>> THEN s ELSE HtmlUnstart(IF WebFlag(s, Head(scripts), "isUnclosed") THEN s ELSE SetSlots(s, Head(scripts), [isStarted |-> FALSE, isParserInserted |-> FALSE, parserDoc |-> O(s, Head(scripts)).slots.doc]), Tail(scripts))
