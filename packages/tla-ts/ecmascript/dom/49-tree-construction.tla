\* Tree construction (HTML §13.2.6). A parser h holds the state s and the parser's own: its input in,
\* the place pos in it, the tokenizer's state and last start tag, the insertion mode and the one to
\* return to, the stack of open elements, whose last is the current node, the list of active
\* formatting elements, the template insertion modes, and the element pointers. An open element is
\* [el, ns, name, tag, isPoint], whose tag is its name as a string where a rule names it, after "svg"
\* or "math" in those namespaces, and isPoint is whether it is an HTML integration point.
HtmlTagList ==
  <<
    <<N("a"), "a">>, <<N("address"), "address">>, <<N("applet"), "applet">>, <<N("area"), "area">>, <<N("article"), "article">>,
    <<N("aside"), "aside">>, <<N("audio"), "audio">>, <<N("b"), "b">>, <<N("base"), "base">>, <<N("basefont"), "basefont">>, <<N("bgsound"), "bgsound">>,
    <<N("big"), "big">>, <<N("blockquote"), "blockquote">>, <<N("body"), "body">>, <<N("br"), "br">>, <<N("button"), "button">>,
    <<N("caption"), "caption">>, <<N("center"), "center">>, <<N("code"), "code">>, <<N("col"), "col">>, <<N("colgroup"), "colgroup">>,
    <<N("dd"), "dd">>, <<N("details"), "details">>, <<N("dialog"), "dialog">>, <<N("dir"), "dir">>, <<N("div"), "div">>, <<N("dl"), "dl">>,
    <<N("dt"), "dt">>, <<N("em"), "em">>, <<N("embed"), "embed">>, <<N("fieldset"), "fieldset">>, <<N("figcaption"), "figcaption">>,
    <<N("figure"), "figure">>, <<N("font"), "font">>, <<N("footer"), "footer">>, <<N("form"), "form">>, <<N("frame"), "frame">>,
    <<N("frameset"), "frameset">>, <<N("h1"), "h1">>, <<N("h2"), "h2">>, <<N("h3"), "h3">>, <<N("h4"), "h4">>, <<N("h5"), "h5">>,
    <<N("h6"), "h6">>, <<N("head"), "head">>, <<N("header"), "header">>, <<N("hgroup"), "hgroup">>, <<N("hr"), "hr">>, <<N("html"), "html">>,
    <<N("i"), "i">>, <<N("iframe"), "iframe">>, <<N("image"), "image">>, <<N("img"), "img">>, <<N("input"), "input">>,
    <<N("keygen"), "keygen">>, <<N("li"), "li">>, <<N("link"), "link">>, <<N("listing"), "listing">>, <<N("main"), "main">>,
    <<N("malignmark"), "malignmark">>, <<N("marquee"), "marquee">>, <<N("math"), "math">>, <<N("menu"), "menu">>, <<N("meta"), "meta">>,
    <<N("mglyph"), "mglyph">>, <<N("nav"), "nav">>, <<N("nobr"), "nobr">>, <<N("noembed"), "noembed">>, <<N("noframes"), "noframes">>,
    <<N("noscript"), "noscript">>, <<N("object"), "object">>, <<N("ol"), "ol">>, <<N("optgroup"), "optgroup">>, <<N("option"), "option">>,
    <<N("p"), "p">>, <<N("param"), "param">>, <<N("plaintext"), "plaintext">>, <<N("pre"), "pre">>, <<N("rb"), "rb">>, <<N("rp"), "rp">>,
    <<N("rt"), "rt">>, <<N("rtc"), "rtc">>, <<N("ruby"), "ruby">>, <<N("s"), "s">>, <<N("script"), "script">>, <<N("search"), "search">>,
    <<N("section"), "section">>, <<N("select"), "select">>, <<N("small"), "small">>, <<N("source"), "source">>, <<N("span"), "span">>,
    <<N("strike"), "strike">>, <<N("strong"), "strong">>, <<N("style"), "style">>, <<N("sub"), "sub">>, <<N("summary"), "summary">>,
    <<N("sup"), "sup">>, <<N("svg"), "svg">>, <<N("table"), "table">>, <<N("tbody"), "tbody">>, <<N("td"), "td">>,
    <<N("template"), "template">>, <<N("textarea"), "textarea">>, <<N("tfoot"), "tfoot">>, <<N("th"), "th">>, <<N("thead"), "thead">>,
    <<N("title"), "title">>, <<N("tr"), "tr">>, <<N("track"), "track">>, <<N("tt"), "tt">>, <<N("u"), "u">>, <<N("ul"), "ul">>,
    <<N("var"), "var">>, <<N("video"), "video">>, <<N("wbr"), "wbr">>, <<N("xmp"), "xmp">>
  >>
HtmlTags == HtmlTable(HtmlTagList, 1, Len(HtmlTagList))
HtmlSvgTagList ==
  <<
    N("altGlyph"), N("altGlyphDef"), N("altGlyphItem"), N("animateColor"), N("animateMotion"), N("animateTransform"), N("clipPath"),
    N("feBlend"), N("feColorMatrix"), N("feComponentTransfer"), N("feComposite"), N("feConvolveMatrix"), N("feDiffuseLighting"),
    N("feDisplacementMap"), N("feDistantLight"), N("feDropShadow"), N("feFlood"), N("feFuncA"), N("feFuncB"), N("feFuncG"), N("feFuncR"),
    N("feGaussianBlur"), N("feImage"), N("feMerge"), N("feMergeNode"), N("feMorphology"), N("feOffset"), N("fePointLight"),
    N("feSpecularLighting"), N("feSpotLight"), N("feTile"), N("feTurbulence"), N("foreignObject"), N("glyphRef"), N("linearGradient"),
    N("radialGradient"), N("textPath")
  >>
HtmlSvgAttributeList ==
  <<
    N("attributeName"), N("attributeType"), N("baseFrequency"), N("baseProfile"), N("calcMode"), N("clipPathUnits"), N("diffuseConstant"),
    N("edgeMode"), N("filterUnits"), N("glyphRef"), N("gradientTransform"), N("gradientUnits"), N("kernelMatrix"), N("kernelUnitLength"),
    N("keyPoints"), N("keySplines"), N("keyTimes"), N("lengthAdjust"), N("limitingConeAngle"), N("markerHeight"), N("markerUnits"),
    N("markerWidth"), N("maskContentUnits"), N("maskUnits"), N("numOctaves"), N("pathLength"), N("patternContentUnits"), N("patternTransform"),
    N("patternUnits"), N("pointsAtX"), N("pointsAtY"), N("pointsAtZ"), N("preserveAlpha"), N("preserveAspectRatio"), N("primitiveUnits"),
    N("refX"), N("refY"), N("repeatCount"), N("repeatDur"), N("requiredExtensions"), N("requiredFeatures"), N("specularConstant"),
    N("specularExponent"), N("spreadMethod"), N("startOffset"), N("stdDeviation"), N("stitchTiles"), N("surfaceScale"), N("systemLanguage"),
    N("tableValues"), N("targetX"), N("targetY"), N("textLength"), N("viewBox"), N("viewTarget"), N("xChannelSelector"), N("yChannelSelector"),
    N("zoomAndPan")
  >>
\* The function from each of some names in lowercase to the name.
HtmlCases(names) == LET pairs == [i \in DOMAIN names |-> <<WebLower(names[i]), names[i]>>] IN HtmlTable(pairs, 1, Len(pairs))
HtmlSvgTags == HtmlCases(HtmlSvgTagList)
HtmlSvgAttributes == HtmlCases(HtmlSvgAttributeList)
HtmlNamespaces == [html |-> WebHtmlNamespace, svg |-> SV("http://www.w3.org/2000/svg"), math |-> SV("http://www.w3.org/1998/Math/MathML")]
HtmlXlink == SV("http://www.w3.org/1999/xlink")
HtmlForeignAttributes ==
  [name \in {N("xlink:actuate"), N("xlink:arcrole"), N("xlink:href"), N("xlink:role"), N("xlink:show"), N("xlink:title"), N("xlink:type")} |->
     WebAttr(HtmlXlink, SV("xlink"), SubSeq(name, 7, Len(name)), <<>>)]
  @@ [name \in {N("xml:lang"), N("xml:space")} |-> WebAttr(WebXmlNamespace, SV("xml"), SubSeq(name, 5, Len(name)), <<>>)]
  @@ (N("xmlns") :> WebAttr(WebXmlnsNamespace, Null, N("xmlns"), <<>>))
  @@ (N("xmlns:xlink") :> WebAttr(WebXmlnsNamespace, SV("xmlns"), N("xlink"), <<>>))

\* The doctypes of quirks mode and limited-quirks mode (§13.2.6.4.1).
HtmlQuirksStarts ==
  <<
    WebLower(N("+//Silmaril//dtd html Pro v0r11 19970101//")), WebLower(N("-//AS//DTD HTML 3.0 asWedit + extensions//")),
    WebLower(N("-//AdvaSoft Ltd//DTD HTML 3.0 asWedit + extensions//")), WebLower(N("-//IETF//DTD HTML 2.0 Level 1//")),
    WebLower(N("-//IETF//DTD HTML 2.0 Level 2//")), WebLower(N("-//IETF//DTD HTML 2.0 Strict Level 1//")),
    WebLower(N("-//IETF//DTD HTML 2.0 Strict Level 2//")), WebLower(N("-//IETF//DTD HTML 2.0 Strict//")),
    WebLower(N("-//IETF//DTD HTML 2.0//")), WebLower(N("-//IETF//DTD HTML 2.1E//")), WebLower(N("-//IETF//DTD HTML 3.0//")),
    WebLower(N("-//IETF//DTD HTML 3.2 Final//")), WebLower(N("-//IETF//DTD HTML 3.2//")), WebLower(N("-//IETF//DTD HTML 3//")),
    WebLower(N("-//IETF//DTD HTML Level 0//")), WebLower(N("-//IETF//DTD HTML Level 1//")), WebLower(N("-//IETF//DTD HTML Level 2//")),
    WebLower(N("-//IETF//DTD HTML Level 3//")), WebLower(N("-//IETF//DTD HTML Strict Level 0//")),
    WebLower(N("-//IETF//DTD HTML Strict Level 1//")), WebLower(N("-//IETF//DTD HTML Strict Level 2//")),
    WebLower(N("-//IETF//DTD HTML Strict Level 3//")), WebLower(N("-//IETF//DTD HTML Strict//")), WebLower(N("-//IETF//DTD HTML//")),
    WebLower(N("-//Metrius//DTD Metrius Presentational//")), WebLower(N("-//Microsoft//DTD Internet Explorer 2.0 HTML Strict//")),
    WebLower(N("-//Microsoft//DTD Internet Explorer 2.0 HTML//")), WebLower(N("-//Microsoft//DTD Internet Explorer 2.0 Tables//")),
    WebLower(N("-//Microsoft//DTD Internet Explorer 3.0 HTML Strict//")), WebLower(N("-//Microsoft//DTD Internet Explorer 3.0 HTML//")),
    WebLower(N("-//Microsoft//DTD Internet Explorer 3.0 Tables//")), WebLower(N("-//Netscape Comm. Corp.//DTD HTML//")),
    WebLower(N("-//Netscape Comm. Corp.//DTD Strict HTML//")), WebLower(N("-//O'Reilly and Associates//DTD HTML 2.0//")),
    WebLower(N("-//O'Reilly and Associates//DTD HTML Extended 1.0//")),
    WebLower(N("-//O'Reilly and Associates//DTD HTML Extended Relaxed 1.0//")), WebLower(N("-//SQ//DTD HTML 2.0 HoTMetaL + extensions//")),
    WebLower(N("-//SoftQuad Software//DTD HoTMetaL PRO 6.0::19990601::extensions to HTML 4.0//")),
    WebLower(N("-//SoftQuad//DTD HoTMetaL PRO 4.0::19971010::extensions to HTML 4.0//")), WebLower(N("-//Spyglass//DTD HTML 2.0 Extended//")),
    WebLower(N("-//Sun Microsystems Corp.//DTD HotJava HTML//")), WebLower(N("-//Sun Microsystems Corp.//DTD HotJava Strict HTML//")),
    WebLower(N("-//W3C//DTD HTML 3 1995-03-24//")), WebLower(N("-//W3C//DTD HTML 3.2 Draft//")), WebLower(N("-//W3C//DTD HTML 3.2 Final//")),
    WebLower(N("-//W3C//DTD HTML 3.2//")), WebLower(N("-//W3C//DTD HTML 3.2S Draft//")), WebLower(N("-//W3C//DTD HTML 4.0 Frameset//")),
    WebLower(N("-//W3C//DTD HTML 4.0 Transitional//")), WebLower(N("-//W3C//DTD HTML Experimental 19960712//")),
    WebLower(N("-//W3C//DTD HTML Experimental 970421//")), WebLower(N("-//W3C//DTD W3 HTML//")), WebLower(N("-//W3O//DTD W3 HTML 3.0//")),
    WebLower(N("-//WebTechs//DTD Mozilla HTML 2.0//")), WebLower(N("-//WebTechs//DTD Mozilla HTML//"))
  >>
HtmlStartsWithAny(units, starts) == \E i \in DOMAIN starts : HtmlStarts(units, 1, starts[i])
HtmlDoctypeMode(t) ==
  LET public == IF t.publicId = Absent THEN <<>> ELSE WebLower(t.publicId)
      system == IF t.systemId = Absent THEN <<>> ELSE WebLower(t.systemId)
      isStrict4 == HtmlStartsWithAny(public, <<WebLower(N("-//W3C//DTD HTML 4.01 Frameset//")), WebLower(N("-//W3C//DTD HTML 4.01 Transitional//"))>>)
  IN CASE \/ t.isQuirks
          \/ t.name # N("html")
          \/ public \in {WebLower(N("-//W3O//DTD W3 HTML Strict 3.0//EN//")), WebLower(N("-/W3C/DTD HTML 4.0 Transitional/EN")), N("html")}
          \/ system = N("http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd")
          \/ HtmlStartsWithAny(public, HtmlQuirksStarts)
          \/ isStrict4 /\ system = <<>> -> "quirks"
       [] isStrict4 \/ HtmlStartsWithAny(public, <<WebLower(N("-//W3C//DTD XHTML 1.0 Frameset//")), WebLower(N("-//W3C//DTD XHTML 1.0 Transitional//"))>>) ->
            "limited-quirks"
       [] OTHER -> "no-quirks"

\* The sets of elements that the rules name (§13.2.4.2 and §13.2.6.3).
HtmlMathTexts == {"math mi", "math mo", "math mn", "math ms", "math mtext"}
HtmlForeignKeys ==
  (N("foreignObject") :> "svg foreignObject") @@ (N("desc") :> "svg desc") @@ (N("title") :> "svg title") @@ (N("script") :> "svg script")
HtmlMathKeys ==
  (N("mi") :> "math mi") @@ (N("mo") :> "math mo") @@ (N("mn") :> "math mn") @@ (N("ms") :> "math ms") @@ (N("mtext") :> "math mtext")
  @@ (N("annotation-xml") :> "math annotation-xml")
HtmlSpecial ==
  HtmlMathTexts \cup {"math annotation-xml", "svg foreignObject", "svg desc", "svg title"} \cup
  {"address", "applet", "area", "article", "aside", "base", "basefont", "bgsound", "blockquote", "body", "br", "button", "caption", "center",
   "col", "colgroup", "dd", "details", "dir", "div", "dl", "dt", "embed", "fieldset", "figcaption", "figure", "footer", "form", "frame",
   "frameset", "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hgroup", "hr", "html", "iframe", "img", "input", "keygen", "li", "link",
   "listing", "main", "marquee", "menu", "meta", "nav", "noembed", "noframes", "noscript", "object", "ol", "p", "param", "plaintext", "pre",
   "script", "search", "section", "select", "source", "style", "summary", "table", "tbody", "td", "template", "textarea", "tfoot", "th",
   "thead", "title", "tr", "track", "ul", "wbr", "xmp"}
HtmlScope ==
  HtmlMathTexts \cup {"math annotation-xml", "svg foreignObject", "svg desc", "svg title"} \cup
  {"applet", "caption", "html", "table", "td", "th", "marquee", "object", "select", "template"}
HtmlListScope == HtmlScope \cup {"ol", "ul"}
HtmlButtonScope == HtmlScope \cup {"button"}
HtmlTableScope == {"html", "table", "template"}
HtmlHeadings == {"h1", "h2", "h3", "h4", "h5", "h6"}
HtmlImpliedEnds == {"dd", "dt", "li", "optgroup", "option", "p", "rb", "rp", "rt", "rtc"}
HtmlRowGroups == {"tbody", "tfoot", "thead"}
HtmlTableParts == {"caption", "col", "colgroup", "td", "th", "tr"} \cup HtmlRowGroups
HtmlInHeadTags == {"base", "basefont", "bgsound", "link", "meta", "noframes", "script", "style", "template", "title"}
HtmlBreakouts ==
  {"b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6",
   "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike",
   "sub", "sup", "table", "tt", "u", "ul", "var"}

\* The stack of open elements, each operator giving a place in it, or 0.
HtmlEntry(el, ns, name, isPoint) ==
  [el |-> el, ns |-> ns, name |-> name, isPoint |-> isPoint,
   tag |-> CASE ns = "html" -> HtmlTagOf(name)
             [] ns = "svg" -> IF name \in DOMAIN HtmlForeignKeys THEN HtmlForeignKeys[name] ELSE ""
             [] ns = "math" -> IF name \in DOMAIN HtmlMathKeys THEN HtmlMathKeys[name] ELSE ""
             [] OTHER -> ""]
HtmlCurrent(h) == h.stack[Len(h.stack)]
HtmlAdjusted(h) == IF h.context # Absent /\ Len(h.stack) = 1 THEN h.context ELSE HtmlCurrent(h)
\* Whether <![CDATA[ opens a section (§13.2.5.42), which it does in an integration point too.
HtmlTakesCdata(h) ==
  IF h.stack = <<>> THEN FALSE ELSE IF h.context # Absent /\ Len(h.stack) = 1 THEN h.context.isForeign ELSE HtmlCurrent(h).ns # "html"
HtmlFind(stack, i, tags, scope) ==
  IF i = 0 \/ stack[i].tag \in tags THEN i ELSE IF stack[i].tag \in scope THEN 0 ELSE HtmlFind(stack, i - 1, tags, scope)
HtmlInScope(h, tags, scope) == HtmlFind(h.stack, Len(h.stack), tags, scope)
HtmlHasTemplate(h) == HtmlInScope(h, {"template"}, {}) # 0
HtmlInTemplate(h) == HtmlHasTemplate(h) \/ (h.context # Absent /\ h.context.tag = "template")
HtmlPlaceOf(entries, i, el) == IF i = 0 \/ entries[i].el = el THEN i ELSE HtmlPlaceOf(entries, i - 1, el)
HtmlWithout(entries, i) == SubSeq(entries, 1, i - 1) \o SubSeq(entries, i + 1, Len(entries))
\* Pops the open elements from a place on.
HtmlCut(h, i) ==
  LET popped == [k \in 1..(Len(h.stack) - i + 1) |-> h.stack[Len(h.stack) - k + 1]]
      parsed == SelectSeq(popped, LAMBDA entry : entry.tag \in {"select", "option", "style", "video", "audio", "object"})
  IN IF parsed = <<>> THEN [h EXCEPT !.stack = SubSeq(@, 1, i - 1)]
     ELSE LET flushed == HtmlFlush(h) IN [flushed EXCEPT !.stack = SubSeq(@, 1, i - 1), !.s = WebParsedEach(@, [k \in DOMAIN parsed |-> parsed[k].el])]
HtmlPop(h) == HtmlCut(h, Len(h.stack))
HtmlImply(h, tags) == IF HtmlCurrent(h).tag \in tags THEN HtmlImply(HtmlPop(h), tags) ELSE h
\* Pops an element that is in scope, and what is above it, or ignores the token.
HtmlClose(h, tags, scope) == LET i == HtmlInScope(h, tags, scope) IN IF i = 0 THEN h ELSE HtmlCut(h, i)
HtmlCloseP(h) == HtmlClose(h, {"p"}, HtmlButtonScope)
HtmlBackTo(h, tags) == IF HtmlCurrent(h).tag \in tags THEN h ELSE HtmlBackTo(HtmlPop(h), tags)

\* The list of active formatting elements, each [el, tag, token], where a marker's el is Null.
HtmlMark(h) == [h EXCEPT !.active = Append(@, [el |-> Null, tag |-> "", token |-> Absent])]
HtmlUnmark(h) ==
  LET i == HtmlPlaceOf(h.active, Len(h.active), Null) IN [h EXCEPT !.active = SubSeq(@, 1, IF i = 0 THEN 0 ELSE i - 1)]
\* The place of the last with a tag after the last marker.
HtmlFormatting(active, i, tag) == IF i = 0 \/ active[i].el = Null THEN 0 ELSE IF active[i].tag = tag THEN i ELSE HtmlFormatting(active, i - 1, tag)
HtmlActivate(h, t) ==
  LET marker == HtmlPlaceOf(h.active, Len(h.active), Null)
      same == {i \in (marker + 1)..Len(h.active) : h.active[i].tag = t.tag /\ Range(h.active[i].token.attrs) = Range(t.attrs)}
      kept == IF Cardinality(same) < 3 THEN h.active ELSE HtmlWithout(h.active, CHOOSE i \in same : \A j \in same : i <= j)
  IN [h EXCEPT !.active = Append(kept, [el |-> HtmlCurrent(h).el, tag |-> t.tag, token |-> t])]
HtmlIsOpen(h, entry) == entry.el = Null \/ HtmlPlaceOf(h.stack, Len(h.stack), entry.el) # 0
HtmlFirstClosed(h, i) == IF i = 0 \/ HtmlIsOpen(h, h.active[i]) THEN i + 1 ELSE HtmlFirstClosed(h, i - 1)
HtmlReopen(h, i) ==
  IF i > Len(h.active) THEN h
  ELSE LET next == HtmlAdd(h, h.active[i].token) IN HtmlReopen([next EXCEPT !.active[i].el = HtmlCurrent(next).el], i + 1)
HtmlReconstruct(h) == IF h.active = <<>> THEN h ELSE HtmlReopen(h, HtmlFirstClosed(h, Len(h.active)))

\* Creating and inserting nodes (§13.2.6.1). An insertion location is a parent and its child to
\* insert before, or Null.
HtmlInside(h, parent, child) ==
  CASE WebIsHtml(h.s, parent, {N("template")}) ->
         LET patch == WebSlotOr(h.s, parent, "patch", Absent)
             isBefore == patch # Absent /\ (IF patch = Absent THEN FALSE ELSE patch.end # Null) /\ (IF patch = Absent THEN FALSE ELSE IF patch.end = Null THEN FALSE ELSE WebLink(h.s, patch.end, "parent") = patch.parent)
         IN IF patch = Absent THEN [parent |-> O(h.s, parent).slots.content, child |-> Null] ELSE [parent |-> patch.parent, child |-> IF isBefore THEN patch.end ELSE Null]
    [] parent \in DOMAIN h.redirects -> LET to == h.redirects[parent] IN [parent |-> to.parent, child |-> to.child, from |-> parent]
    [] OTHER -> [parent |-> parent, child |-> child]
HtmlLocation(h, entry) ==
  IF ~h.isFostering \/ entry.tag \notin {"table", "tbody", "tfoot", "thead", "tr"} THEN HtmlInside(h, entry.el, Null) ELSE
  LET i == HtmlInScope(h, {"template", "table"}, {})
      parent == IF i = 0 THEN Null ELSE WebLink(h.s, h.stack[i].el, "parent")
  IN CASE i = 0 -> HtmlInside(h, h.stack[1].el, Null)
       [] h.stack[i].tag = "template" -> HtmlInside(h, h.stack[i].el, Null)
       [] parent # Null -> HtmlInside(h, parent, h.stack[i].el)
       [] OTHER -> HtmlInside(h, h.stack[i - 1].el, Null)
HtmlDocumentLocation(h) == [parent |-> h.doc, child |-> Null]
HtmlRootLocation(h) == HtmlInside(h, h.stack[1].el, Null)

HtmlAttribute(attr, ns) ==
  CASE ns = "html" -> WebAttr(Null, Null, attr.name, attr.value)
    [] attr.name \in DOMAIN HtmlForeignAttributes -> [HtmlForeignAttributes[attr.name] EXCEPT !.value = attr.value]
    [] ns = "svg" /\ attr.name \in DOMAIN HtmlSvgAttributes -> WebAttr(Null, Null, HtmlSvgAttributes[attr.name], attr.value)
    [] ns = "math" /\ attr.name = N("definitionurl") -> WebAttr(Null, Null, N("definitionURL"), attr.value)
    [] OTHER -> WebAttr(Null, Null, attr.name, attr.value)
HtmlAddAttributes(s, element, attrs, i) == IF i > Len(attrs) THEN s ELSE HtmlAddAttributes(WebAppendAttr(s, element, attrs[i]), element, attrs, i + 1)
\* Counts what keeps scripts from writing to a document, and to the document of the parser that works on it.
HtmlGuardOne(s, doc, n) == SetSlots(s, doc, [guard |-> WebSlotOr(s, doc, "guard", 0) + n])
HtmlGuard(s, doc, parsed, n) == IF doc = parsed THEN HtmlGuardOne(s, doc, n) ELSE HtmlGuardOne(HtmlGuardOne(s, doc, n), parsed, n)
\* What a parser's sanitizer does to an element (§8.6.4): "keep", "remove" or "replace" it with its children.
HtmlAction(h, t, ns) == IF h.sanitizer = Absent THEN "keep" ELSE SanitizerAction(h.sanitizer, [name |-> t.name, ns |-> HtmlNamespaces[ns]])
HtmlCleaned(h, t, ns) ==
  IF h.sanitizer = Absent THEN t ELSE [t EXCEPT !.attrs = SelectSeq(@, LAMBDA attr : SanitizerAllows(h.sanitizer, [name |-> t.name, ns |-> HtmlNamespaces[ns]], HtmlAttribute(attr, ns)))]
\* Whether an insertion location's child has left its parent, so that nothing can go there.
HtmlIsStopped(h, s) == IF h.isLive THEN WebSlotOr(s, h.doc, "isStopped", FALSE) ELSE FALSE
HtmlIsAway(s, at) == at.child # Null /\ (IF at.child = Null THEN FALSE ELSE WebLink(s, at.child, "parent") # at.parent)
HtmlIsGone(h, s, at) == HtmlIsStopped(h, s) \/ HtmlIsAway(s, at)
HtmlLose(h) == IF h.context = Absent \/ HtmlIsStopped(h, h.s) THEN h ELSE [h EXCEPT !.s = SetSlots(@, h.doc, [isLost |-> TRUE])]
\* Creates an element for a token, and returns the new state and the element.
HtmlCreate(h, given, ns, at) ==
  LET parent == at.parent
      isKeeping == HtmlAction(h, given, ns) = "keep" /\ ~HtmlIsGone(h, h.s, at)
      s == IF isKeeping THEN h.s ELSE WebInertDocument(h.s, O(h.s, parent).slots.doc).s
      isElement == WebIs(s, parent, "Element") \/ WebIsShadowRoot(s, parent)
      above == WebRegistryOf(s, IF isElement THEN parent ELSE WebFieldOr(at, "from", parent))
      doc == IF isKeeping THEN O(s, parent).slots.doc ELSE WebInertDocument(h.s, O(h.s, parent).slots.doc).v
      isFragment == h.context # Absent
      t == HtmlCleaned(h, given, ns)
      marks == {i \in DOMAIN t.attrs : t.attrs[i].name = N("is")}
      is == IF marks = {} \/ ns # "html" THEN Absent ELSE t.attrs[CHOOSE i \in marks : TRUE].value
      isKept == ns = "html" /\ \E i \in DOMAIN t.attrs : t.attrs[i].name = N("customelementregistry")
      registry == IF isKept \/ ~isKeeping THEN Null ELSE above
      isCustom == ns = "html" /\ ~isFragment /\ WebDefinitionAt(s, registry, t.name, is) # 0
      element == WebCreateElement(IF isCustom THEN HtmlGuard(WebReactions(WebCheckpoint(s)), doc, h.doc, 1) ELSE s, doc, HtmlNamespaces[ns], Null, t.name, is, isCustom, registry)
      s0 == IF isKept THEN SetSlots(element.s, element.v, [isKept |-> TRUE]) ELSE IF HtmlAction(h, given, ns) = "replace" THEN SetSlots(element.s, element.v, [registry |-> above]) ELSE element.s
      s1 == IF t.name = N("script") /\ ns # "mathml" THEN SetSlots(s0, element.v, [isParserInserted |-> TRUE, parserDoc |-> IF h.runs # Null THEN h.runs ELSE h.doc, madeBy |-> h.doc, unread |-> Len(h.in) - h.pos])
            ELSE IF ns # "html" THEN s0 ELSE IF t.tag \in {"select", "object"} THEN SetSlots(s0, element.v, [isParsing |-> TRUE]) ELSE IF t.tag \in {"video", "audio"} THEN MediaPut(s0, element.v, [isBlocked |-> TRUE]) ELSE IF t.tag = "style" THEN SetSlots(s0, element.v, [isOpen |-> TRUE, madeBy |-> h.doc]) ELSE IF t.name = N("link") THEN SetSlots(s0, element.v, [madeBy |-> h.doc]) ELSE s0
      s2 == HtmlAddAttributes(s1, element.v, [i \in DOMAIN t.attrs |-> HtmlAttribute(t.attrs[i], ns)], 1)
  IN [s |-> IF isCustom THEN HtmlGuard(WebReact(Ok(s2, Undefined)).s, doc, h.doc, -1) ELSE s2, v |-> element.v]
\* Inserts a node unless scripts have made that impossible.
HtmlPut(s, node, at) ==
  IF \/ WebLink(s, node, "parent") # Null
     \/ HtmlIsAway(s, at)
     \/ WebIsHostIncludingAncestor(s, node, at.parent)
     \/ WebIs(s, at.parent, "Document") /\ WebIs(s, node, "Element") /\ WebDocumentElement(s, at.parent) # Null
  THEN s
  ELSE WebInsert(s, node, at.parent, at.child)
HtmlIsPoint(t, ns) ==
  \/ ns = "svg" /\ t.name \in {N("foreignObject"), N("desc"), N("title")}
  \/ ns = "math" /\ t.name = N("annotation-xml")
     /\ \E i \in DOMAIN t.attrs : t.attrs[i].name = N("encoding") /\ WebLower(t.attrs[i].value) \in {N("text/html"), N("application/xhtml+xml")}
HtmlAddAt(h, t, ns, at) == HtmlAddAs(h, t, ns, at, HtmlAction(h, t, ns))
HtmlAddAs(h, t, ns, at, action) ==
  LET made == HtmlCreate(h, t, ns, at)
      owned == IF h.form = Null \/ ns # "html" \/ HtmlHasTemplate(h) THEN made.s ELSE WebAssociate(made.s, made.v, h.form, at.parent)
      isReacting == WebState(owned).definitions # <<>> /\ (h.context = Absent \/ h.isLive)
      isGone == HtmlIsGone(h, owned, at)
      next == [h EXCEPT !.stack = Append(@, HtmlEntry(made.v, ns, t.name, HtmlIsPoint(t, ns)))]
      placed == IF isGone \/ action # "keep" THEN owned ELSE IF isReacting THEN WebReact(Ok(HtmlPut(WebReactions(owned), made.v, at), Undefined)).s ELSE HtmlPut(owned, made.v, at)
  IN IF action = "replace" THEN [next EXCEPT !.s = placed, !.redirects = (made.v :> at) @@ @] ELSE IF isGone THEN HtmlLose([next EXCEPT !.s = placed]) ELSE [next EXCEPT !.s = placed]
HtmlAddForeign(from, t, ns) == LET h == HtmlFlush(from) IN HtmlAddAt(h, t, ns, HtmlLocation(h, HtmlCurrent(h)))
HtmlAdd(h, t) == HtmlAddForeign(h, t, "html")
HtmlAddVoid(h, t) == HtmlPop(HtmlAdd(h, t))
HtmlUnitsOfTag == HtmlTable([i \in DOMAIN HtmlTagList |-> <<HtmlTagList[i][2], HtmlTagList[i][1]>>], 1, Len(HtmlTagList))
HtmlBare(tag) == [type |-> "start", name |-> HtmlUnitsOfTag[tag], tag |-> tag, attrs |-> <<>>, isSelfClosing |-> FALSE]
HtmlMerge(h, element, attrs) ==
  LET slots == O(h.s, element).slots
      added == SelectSeq(IF h.sanitizer = Absent THEN attrs ELSE SelectSeq(attrs, LAMBDA attr : SanitizerAllows(h.sanitizer, [name |-> slots.local, ns |-> slots.ns], HtmlAttribute(attr, "html"))), LAMBDA attr : WebAttrAt(h.s, element, Null, attr.name) = 0)
  IN IF HtmlIsStopped(h, h.s) THEN h ELSE [h EXCEPT !.s = HtmlAddAttributes(@, element, [i \in DOMAIN added |-> HtmlAttribute(added[i], "html")], 1)]

\* Text, which waits as pending, [at, data], until a token that isn't characters.
HtmlFlush(h) ==
  IF h.pending = Absent THEN h ELSE
  LET at == h.pending.at
      data == h.pending.data
      before == IF at.child = Null THEN WebLink(h.s, at.parent, "last") ELSE WebLink(h.s, at.child, "prev")
      text == WebNewText(h.s, O(h.s, at.parent).slots.doc, data)
  IN IF HtmlIsGone(h, h.s, at) THEN HtmlLose([h EXCEPT !.pending = Absent]) ELSE
     [h EXCEPT !.pending = Absent,
               !.s = IF before # Null /\ WebIs(h.s, before, "Text") THEN WebReplaceData(h.s, before, Len(O(h.s, before).slots.data), 0, data).s
                     ELSE WebInsert(text.s, text.v, at.parent, at.child)]
HtmlAddText(from, data) ==
  LET at == HtmlLocation(from, HtmlCurrent(from))
      isSame == from.pending # Absent /\ from.pending.at = at
      h == IF isSame THEN from ELSE HtmlFlush(from)
  IN IF data = <<>> \/ WebIs(h.s, at.parent, "Document") THEN h
     ELSE [h EXCEPT !.pending = [at |-> at, data |-> IF isSame THEN from.pending.data \o data ELSE data]]
HtmlAddSpaces(h, t) == HtmlAddText(h, SelectSeq(t.data, LAMBDA c : c \in HtmlSpaces))
\* Inserts a comment or a processing instruction.
HtmlAddNode(h, t, at) ==
  LET doc == O(h.s, at.parent).slots.doc
      node == IF t.type = "comment" THEN WebNewNode(h.s, "Comment", doc, [data |-> t.data])
              ELSE WebNewNode(h.s, "ProcessingInstruction", doc, [piTarget |-> t.piTarget, data |-> t.data])
      isAllowed == h.sanitizer = Absent \/ (IF h.sanitizer = Absent THEN TRUE ELSE IF t.type = "comment" THEN h.sanitizer.comments ELSE SanitizerAllowsTarget(h.sanitizer, t.piTarget))
  IN IF ~isAllowed THEN h ELSE IF HtmlIsGone(h, h.s, at) THEN HtmlLose(h) ELSE [h EXCEPT !.s = WebInsert(node.s, node.v, at.parent, at.child)]
HtmlAddHere(h, t) == HtmlAddNode(h, t, HtmlLocation(h, HtmlCurrent(h)))
HtmlIsNode(t) == t.type \in {"comment", "instruction"}
HtmlIsStart(t, tags) == t.type = "start" /\ t.tag \in tags
HtmlIsEndOf(t, tags) == t.type = "end" /\ t.tag \in tags
HtmlIsSpace(t) == t.type = "chars" /\ t.kind = "space"

\* Resets the insertion mode appropriately (§13.2.4.1).
HtmlReset(h) == [h EXCEPT !.mode = HtmlResetFrom(h, Len(h.stack))]
HtmlResetFrom(h, i) ==
  LET isLast == i = 1
      tag == IF isLast /\ h.context # Absent THEN h.context.tag ELSE h.stack[i].tag
  IN CASE tag \in {"td", "th"} /\ ~isLast -> "in cell"
       [] tag = "tr" -> "in row"
       [] tag \in HtmlRowGroups -> "in table body"
       [] tag = "caption" -> "in caption"
       [] tag = "colgroup" -> "in column group"
       [] tag = "table" -> "in table"
       [] tag = "template" -> h.templates[Len(h.templates)]
       [] tag = "head" /\ ~isLast -> "in head"
       [] tag = "body" -> "in body"
       [] tag = "frameset" -> "in frameset"
       [] tag = "html" -> IF h.head = Null THEN "before head" ELSE "after head"
       [] isLast -> "in body"
       [] OTHER -> HtmlResetFrom(h, i - 1)

\* The tree construction dispatcher.
HtmlDispatch(h, t) ==
  IF h.stack = <<>> \/ t.type = "eof" THEN HtmlRules(h, t) ELSE
  LET node == HtmlAdjusted(h) IN
  IF \/ node.ns = "html"
     \/ node.tag \in HtmlMathTexts /\ (t.type = "chars" \/ (t.type = "start" /\ t.tag \notin {"mglyph", "malignmark"}))
     \/ node.tag = "math annotation-xml" /\ HtmlIsStart(t, {"svg"})
     \/ node.isPoint /\ t.type \in {"start", "chars"}
  THEN HtmlRules(h, t) ELSE HtmlForeign(h, t)
HtmlRules(h, t) ==
  CASE h.mode = "in body" -> HtmlBody(h, t)
    [] h.mode = "text" -> HtmlTextMode(h, t)
    [] h.mode = "initial" -> HtmlInitial(h, t)
    [] h.mode = "before html" -> HtmlBeforeHtml(h, t)
    [] h.mode = "before head" -> HtmlBeforeHead(h, t)
    [] h.mode = "in head" -> HtmlHead(h, t)
    [] h.mode = "in head noscript" -> HtmlHeadNoscript(h, t)
    [] h.mode = "after head" -> HtmlAfterHead(h, t)
    [] h.mode = "in table" -> HtmlTableMode(h, t)
    [] h.mode = "in table text" -> HtmlTableText(h, t)
    [] h.mode = "in caption" -> HtmlCaption(h, t)
    [] h.mode = "in column group" -> HtmlColumns(h, t)
    [] h.mode = "in table body" -> HtmlTableBody(h, t)
    [] h.mode = "in row" -> HtmlRow(h, t)
    [] h.mode = "in cell" -> HtmlCell(h, t)
    [] h.mode = "in template" -> HtmlTemplate(h, t)
    [] h.mode = "after body" -> HtmlAfterBody(h, t)
    [] h.mode = "in frameset" -> HtmlFrameset(h, t)
    [] h.mode = "after frameset" -> HtmlAfterFrameset(h, t)
    [] h.mode = "after after body" -> HtmlAfterAfterBody(h, t)
    [] h.mode = "after after frameset" -> HtmlAfterAfterFrameset(h, t)
HtmlAs(h, mode) == [h EXCEPT !.mode = mode]
HtmlAgain(h, mode, t) == HtmlDispatch([h EXCEPT !.mode = mode], t)
\* Stops parsing, which pops every open element (§13.2.7).
HtmlStop(h) == [HtmlCut(h, 1) EXCEPT !.stack = h.stack, !.isDone = TRUE]

HtmlKeepsMode(h) == WebSlotOr(h.s, h.doc, "isSrcdoc", FALSE) \/ WebSlotOr(h.s, h.doc, "isFixedMode", FALSE)
HtmlInitial(h, t) ==
  LET doctype == WebNewDoctype(h.s, h.doc, IF t.name = Absent THEN <<>> ELSE t.name, IF t.publicId = Absent THEN <<>> ELSE t.publicId,
                               IF t.systemId = Absent THEN <<>> ELSE t.systemId)
      isFull == \E node \in Range(WebChildren(h.s, h.doc)) : WebIs(h.s, node, "DocumentType") \/ WebIs(h.s, node, "Element")
  IN CASE HtmlIsSpace(t) -> h
       [] HtmlIsNode(t) -> HtmlAddNode(h, t, HtmlDocumentLocation(h))
       [] t.type = "doctype" ->
            [h EXCEPT !.mode = "before html", !.s = SetSlots(IF isFull THEN h.s ELSE WebInsert(doctype.s, doctype.v, h.doc, Null), h.doc, [mode |-> IF HtmlKeepsMode(h) THEN "no-quirks" ELSE HtmlDoctypeMode(t)])]
       [] OTHER -> HtmlAgain([h EXCEPT !.s = IF HtmlKeepsMode(h) THEN @ ELSE SetSlots(@, h.doc, [mode |-> "quirks"])], "before html", t)
HtmlBeforeHtml(h, t) ==
  CASE t.type = "doctype" \/ HtmlIsSpace(t) \/ (t.type = "end" /\ t.tag \notin {"head", "body", "html", "br"}) -> h
    [] HtmlIsNode(t) -> HtmlAddNode(h, t, HtmlDocumentLocation(h))
    [] HtmlIsStart(t, {"html"}) -> HtmlAs(HtmlAddAt(h, t, "html", HtmlDocumentLocation(h)), "before head")
    [] OTHER -> HtmlAgain(HtmlAddAt(h, HtmlBare("html"), "html", HtmlDocumentLocation(h)), "before head", t)
HtmlAddHead(h, t) == LET next == HtmlAdd(h, t) IN [next EXCEPT !.head = HtmlCurrent(next).el, !.mode = "in head"]
HtmlBeforeHead(h, t) ==
  CASE t.type = "doctype" \/ HtmlIsSpace(t) \/ (t.type = "end" /\ t.tag \notin {"head", "body", "html", "br"}) -> h
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsStart(t, {"head"}) -> HtmlAddHead(h, t)
    [] OTHER -> HtmlDispatch(HtmlAddHead(h, HtmlBare("head")), t)

\* Adds an element whose content is text that the tokenizer reads in a state.
HtmlAddRaw(h, t, state) == [HtmlAdd(h, t) EXCEPT !.state = state, !.return = h.mode, !.mode = "text"]
HtmlHead(h, t) ==
  CASE HtmlIsSpace(t) -> HtmlAddText(h, t.data)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] t.type = "doctype" -> h
    [] t.type = "start" /\ t.tag \in {"html", "base", "basefont", "bgsound", "link", "meta", "title", "noframes", "style", "noscript", "script",
                                      "template", "head"} ->
         CASE t.tag = "html" -> HtmlBody(h, t)
           [] t.tag = "title" -> HtmlAddRaw(h, t, "rcdata")
           [] t.tag \in {"noframes", "style"} -> HtmlAddRaw(h, t, "rawtext")
           [] t.tag = "noscript" -> IF h.isScripted THEN HtmlAddRaw(h, t, "rawtext") ELSE HtmlAs(HtmlAdd(h, t), "in head noscript")
           [] t.tag = "script" -> HtmlAddRaw(h, t, "script")
           [] t.tag = "template" -> HtmlOpenTemplate(h, t)
           [] t.tag = "head" -> h
           [] OTHER -> HtmlAddVoid(h, t)
    [] HtmlIsEndOf(t, {"head"}) -> HtmlAs(HtmlPop(h), "after head")
    [] HtmlIsEndOf(t, {"template"}) -> HtmlCloseTemplate(h)
    [] t.type = "end" /\ t.tag \notin {"body", "html", "br"} -> h
    [] OTHER -> HtmlAgain(HtmlPop(h), "after head", t)
HtmlOpenTemplate(h, given) ==
  LET t == HtmlCleaned(h, given, "html")
      plain == HtmlAddAs(HtmlMark(HtmlFlush(h)), t, "html", HtmlLocation(h, HtmlCurrent(h)), IF HtmlAction(h, t, "html") = "keep" THEN "keep" ELSE "remove")
      isHere == HtmlAction(h, t, "html") = "keep"
      isPatch == \E i \in DOMAIN t.attrs : t.attrs[i].name = N("for")
      isShadow == \E i \in DOMAIN t.attrs : t.attrs[i].name = N("shadowrootmode") /\ WebLower(t.attrs[i].value) \in {N("open"), N("closed")}
      patched == HtmlPatch(HtmlFlush(h), t)
  IN IF isHere /\ h.hasShadows /\ isShadow /\ Len(h.stack) > 1 /\ HtmlCurrent(h).el \notin DOMAIN h.redirects THEN HtmlOpenShadow(h, t)
     ELSE IF isHere /\ isPatch /\ ~isShadow /\ patched # Absent THEN patched
     ELSE [plain EXCEPT !.isFramesetOk = FALSE, !.mode = "in template", !.templates = Append(@, "in template")]
\* Finds the markers that a template names in its tree (§4.12.3), as <<start, end>>, where start is Null for none, and end is
\* start for a marker and Null for a range that nothing ends.
HtmlRangeEnd(s, node, level) ==
  LET isMark == node # Null /\ (IF node = Null THEN FALSE ELSE WebIs(s, node, "ProcessingInstruction"))
      target == O(s, node).slots.piTarget
  IN IF node = Null THEN Null
     ELSE IF isMark /\ (IF isMark THEN target = N("end") ELSE FALSE) /\ level = 0 THEN node
     ELSE HtmlRangeEnd(s, WebLink(s, node, "next"), IF ~isMark THEN level ELSE IF target = N("start") THEN level + 1 ELSE IF target = N("end") THEN level - 1 ELSE level)
HtmlMarkers(s, scope, name) ==
  LET IsMarker(node) ==
        IF ~WebIs(s, node, "ProcessingInstruction") THEN FALSE ELSE IF O(s, node).slots.piTarget \notin {N("marker"), N("start")} THEN FALSE
        ELSE LET map == PiMap(s, node) IN \E i \in DOMAIN map : map[i] = <<N("name"), name>>
      found == SelectSeq(WebDescendants(s, scope), IsMarker)
  IN IF found = <<>> THEN <<Null, Null>> ELSE IF O(s, found[1]).slots.piTarget = N("marker") THEN <<found[1], found[1]>> ELSE <<found[1], HtmlRangeEnd(s, WebLink(s, found[1], "next"), 0)>>
\* The namespace in which a parser reads the content of a node (§13.2.4.2).
HtmlContentNamespace(s, node) ==
  LET at == IF WebIs(s, node, "DocumentFragment") THEN WebSlotOr(s, node, "host", Null) ELSE node
      slots == O(s, at).slots
      ns == HtmlNamespaceName(slots.ns)
  IN CASE at = Null -> "html" [] ~WebIs(s, at, "Element") -> "html" [] WebIsHtml(s, at, {N("template")}) -> WebSlotOr(s, at, "contentNs", "html")
       [] HtmlIsPoint([name |-> slots.local, attrs |-> slots.attrs], ns) \/ ns \notin {"svg", "math"} -> "html" [] OTHER -> ns
HtmlRemoveBetween(s, node, end) == IF node \in {Null, end} THEN <<>> ELSE <<node>> \o HtmlRemoveBetween(s, WebLink(s, node, "next"), end)
HtmlRemoveIn(s, node) == LET parent == WebLink(s, node, "parent") IN IF parent = Null THEN s ELSE WebRemove(s, node)
\* Opens a template whose content goes to where the markers that its for attribute names are, or gives Absent where it can't.
HtmlPatch(h, t) ==
  LET name == t.attrs[CHOOSE i \in DOMAIN t.attrs : t.attrs[i].name = N("for")].value
      is == SelectSeq(t.attrs, LAMBDA attr : attr.name = N("is"))
      at == HtmlLocation(h, HtmlCurrent(h))
      isBody == WebIs(h.s, at.parent, "Element") /\ HtmlPlaceOf(h.stack, Len(h.stack), at.parent) # 0 /\ at.parent = WebBody(h.s, O(h.s, at.parent).slots.doc)
      scope == IF isBody THEN WebLink(h.s, at.parent, "parent") ELSE at.parent
      template == HtmlCreate(h, t, "html", at)
      isCustom == is # <<>> /\ (IF is = <<>> THEN FALSE ELSE WebDefinitionAt(template.s, WebRegistryOf(template.s, template.v), N("template"), is[1].value) # 0)
      marks == HtmlMarkers(h.s, scope, name)
      parent == WebLink(h.s, marks[1], "parent")
      isLoose == WebIs(h.s, parent, "DocumentFragment") /\ WebSlotOr(h.s, parent, "host", Null) = Null
      target == IF isLoose /\ h.context # Absent THEN h.context.el ELSE parent
      slots == O(h.s, target).slots
      isMath == WebIs(h.s, target, "Element") /\ (IF WebIs(h.s, target, "Element") THEN slots.ns = HtmlNamespaces["math"] /\ slots.local \in {N("annotation-xml"), N("mi"), N("mo"), N("mn"), N("ms"), N("mtext")} ELSE FALSE)
      ns == HtmlContentNamespace(h.s, target)
      set == SetSlots(template.s, template.v, [patch |-> [parent |-> parent, start |-> marks[1], end |-> marks[2]], contentNs |-> ns])
      home == O(set, scope).slots.doc
      gone == IF marks[1] = marks[2] THEN <<>> ELSE HtmlRemoveBetween(set, WebLink(set, marks[1], "next"), marks[2])
      cleared == IF gone = <<>> THEN set ELSE HtmlGuard(WebFold(HtmlRemoveIn, HtmlGuard(set, home, h.doc, 1), gone), home, h.doc, -1)
      mode == IF ns = "html" THEN "in template" ELSE "in body"
  IN IF name = <<>> \/ isCustom THEN Absent ELSE IF marks[1] = Null THEN Absent ELSE IF isMath THEN Absent
     ELSE [HtmlMark(h) EXCEPT !.s = cleared, !.stack = Append(@, [HtmlEntry(template.v, "html", t.name, FALSE) EXCEPT !.ns = ns]), !.isFramesetOk = FALSE, !.mode = mode, !.templates = Append(@, mode)]
\* A template that declares its parent's shadow root, whose content is the root.
HtmlOpenShadow(from, t) ==
  LET h == HtmlFlush(from)
      Named(name) == {i \in DOMAIN t.attrs : t.attrs[i].name = name}
      Value(name) == IF Named(name) = {} THEN <<>> ELSE WebLower(t.attrs[CHOOSE i \in Named(name) : TRUE].value)
      host == HtmlCurrent(h).el
      isKept == Named(N("shadowrootcustomelementregistry")) # {}
      registry == IF isKept THEN Null ELSE WebDocumentRegistry(h.s, O(h.s, host).slots.doc)
      made == WebAttachShadow(h.s, host, [mode |-> IF Value(N("shadowrootmode")) = N("open") THEN "open" ELSE "closed",
                              assignment |-> IF Value(N("shadowrootslotassignment")) = N("manual") THEN "manual" ELSE "named",
                              delegates |-> Bool(Named(N("shadowrootdelegatesfocus")) # {}), clonable |-> Bool(Named(N("shadowrootclonable")) # {}),
                              serializable |-> Bool(Named(N("shadowrootserializable")) # {})], registry)
      template == HtmlCreate([h EXCEPT !.s = made.s], t, "html", [parent |-> host, child |-> Null])
      s1 == SetSlots(SetSlots(template.s, template.v, [content |-> Val(made)]), Val(made), [isDeclarative |-> TRUE, isAvailable |-> TRUE, isKept |-> isKept])
      isPlain == WebShadowOf(h.s, host) # Null \/ IsAbrupt(made)
      opened == IF isPlain THEN HtmlAdd(HtmlMark(h), t) ELSE [HtmlMark(h) EXCEPT !.s = s1, !.stack = Append(@, HtmlEntry(template.v, "html", t.name, FALSE))]
  IN [opened EXCEPT !.isFramesetOk = FALSE, !.mode = "in template", !.templates = Append(@, "in template")]
HtmlCloseTemplate(h) ==
  LET i == HtmlInScope(h, {"template"}, {})
      flushed == HtmlFlush(h)
      element == h.stack[i].el
      patch == WebSlotOr(h.s, element, "patch", Absent)
      s1 == IF HtmlIsStopped(h, flushed.s) THEN flushed.s ELSE HtmlRemoveIn(flushed.s, patch.start)
      s2 == IF patch.end = Null \/ HtmlIsStopped(h, flushed.s) THEN s1 ELSE HtmlRemoveIn(s1, patch.end)
      closed == IF i = 0 THEN h ELSE IF patch = Absent THEN h ELSE [flushed EXCEPT !.s = SetSlots(s2, element, [patch |-> Absent])]
  IN IF i = 0 THEN h ELSE HtmlReset([HtmlUnmark(HtmlCut(closed, i)) EXCEPT !.templates = SubSeq(@, 1, Len(@) - 1)])
HtmlHeadNoscript(h, t) ==
  CASE t.type = "doctype" \/ HtmlIsStart(t, {"head", "noscript"}) \/ (t.type = "end" /\ t.tag \notin {"noscript", "br"}) -> h
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsEndOf(t, {"noscript"}) -> HtmlAs(HtmlPop(h), "in head")
    [] HtmlIsSpace(t) \/ HtmlIsNode(t) \/ HtmlIsStart(t, {"basefont", "bgsound", "link", "meta", "noframes", "style"}) -> HtmlHead(h, t)
    [] OTHER -> HtmlAgain(HtmlPop(h), "in head", t)
HtmlAfterHead(h, t) ==
  LET headed == HtmlHead([h EXCEPT !.stack = Append(@, HtmlEntry(h.head, "html", N("head"), FALSE))], t) IN
  CASE HtmlIsSpace(t) -> HtmlAddText(h, t.data)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] t.type = "doctype" \/ HtmlIsStart(t, {"head"}) \/ (t.type = "end" /\ t.tag \notin {"template", "body", "html", "br"}) -> h
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsStart(t, {"body"}) -> [HtmlAdd([h EXCEPT !.s = FitShut(@, h.doc)], t) EXCEPT !.isFramesetOk = FALSE, !.mode = "in body"]
    [] HtmlIsStart(t, {"frameset"}) -> HtmlAs(HtmlAdd(h, t), "in frameset")
    [] HtmlIsStart(t, HtmlInHeadTags) -> [headed EXCEPT !.stack = HtmlWithout(@, HtmlPlaceOf(@, Len(@), h.head))]
    [] HtmlIsEndOf(t, {"template"}) -> HtmlHead(h, t)
    [] OTHER -> HtmlAgain([HtmlAdd([h EXCEPT !.s = FitShut(@, h.doc)], HtmlBare("body")) EXCEPT !.isFramesetOk = TRUE], "in body", t)

HtmlBody(h, t) ==
  CASE t.type = "chars" ->
         IF t.kind = "null" THEN h
         ELSE LET next == HtmlAddText(HtmlReconstruct(h), t.data) IN IF t.kind = "space" THEN next ELSE [next EXCEPT !.isFramesetOk = FALSE]
    [] t.type = "start" -> HtmlBodyStart(h, t)
    [] t.type = "end" -> HtmlBodyEnd(h, t)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] t.type = "doctype" -> h
    [] t.type = "eof" -> IF h.templates # <<>> THEN HtmlTemplate(h, t) ELSE HtmlStop(h)
HtmlNotOk(h) == [h EXCEPT !.isFramesetOk = FALSE]
HtmlIsHidden(t) == \E i \in DOMAIN t.attrs : t.attrs[i].name = N("type") /\ WebLower(t.attrs[i].value) = N("hidden")
\* The place of the open list item that a start tag closes.
HtmlItem(stack, i, tags) ==
  IF stack[i].tag \in tags THEN i ELSE IF stack[i].tag \in HtmlSpecial \ {"address", "div", "p"} THEN 0 ELSE HtmlItem(stack, i - 1, tags)
HtmlIsInSelect(h) == HtmlInScope(h, {"select"}, HtmlScope) # 0
HtmlOption(h) == IF HtmlCurrent(h).tag = "option" THEN HtmlPop(h) ELSE h
HtmlBodyStart(h, t) ==
  LET tag == t.tag
      item == HtmlItem(h.stack, Len(h.stack), IF tag = "li" THEN {"li"} ELSE {"dd", "dt"})
      closed == HtmlCloseP(h)
      existing == HtmlFormatting(h.active, Len(h.active), "a")
      isInSelect == HtmlIsInSelect(h)
  IN CASE tag \in {"", "span", "var", "sub", "sup"} -> HtmlAdd(HtmlReconstruct(h), t)
       [] tag = "html" -> IF HtmlHasTemplate(h) THEN h ELSE HtmlMerge(h, h.stack[1].el, t.attrs)
       [] tag \in HtmlInHeadTags -> HtmlHead(h, t)
       [] tag = "body" ->
            IF Len(h.stack) = 1 \/ h.stack[2].tag # "body" \/ HtmlHasTemplate(h) THEN h ELSE HtmlMerge(HtmlNotOk(h), h.stack[2].el, t.attrs)
       [] tag = "frameset" ->
            IF Len(h.stack) = 1 \/ h.stack[2].tag # "body" \/ ~h.isFramesetOk THEN h ELSE
            LET body == h.stack[2].el
                s == IF WebLink(h.s, body, "parent") = Null THEN h.s ELSE WebRemove(h.s, body)
            IN HtmlAs(HtmlAdd([HtmlCut(h, 2) EXCEPT !.s = s], t), "in frameset")
       [] tag \in {"address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl", "fieldset", "figcaption",
                   "figure", "footer", "header", "hgroup", "main", "menu", "nav", "ol", "p", "search", "section", "summary", "ul"} -> HtmlAdd(closed, t)
       [] tag \in HtmlHeadings -> HtmlAdd(IF HtmlCurrent(closed).tag \in HtmlHeadings THEN HtmlPop(closed) ELSE closed, t)
       [] tag \in {"pre", "listing"} -> [HtmlAdd(closed, t) EXCEPT !.isFramesetOk = FALSE, !.isSkipping = TRUE]
       [] tag = "form" ->
            IF HtmlInTemplate(h) THEN HtmlAdd(closed, t)
            ELSE IF h.form # Null THEN h
            ELSE LET next == HtmlAdd(closed, t) IN [next EXCEPT !.form = HtmlCurrent(next).el]
       [] tag \in {"li", "dd", "dt"} -> HtmlAdd(HtmlCloseP(HtmlNotOk(IF item = 0 THEN h ELSE HtmlCut(h, item))), t)
       [] tag = "plaintext" -> [HtmlAdd(closed, t) EXCEPT !.state = "plaintext"]
       [] tag = "button" -> HtmlNotOk(HtmlAdd(HtmlReconstruct(HtmlClose(h, {"button"}, HtmlScope)), t))
       [] tag = "a" ->
            LET adopted == HtmlAdoption(h, t)
                old == h.active[existing].el
                active == HtmlPlaceOf(adopted.active, Len(adopted.active), old)
                open == HtmlPlaceOf(adopted.stack, Len(adopted.stack), old)
                next == IF existing = 0 THEN h
                        ELSE [adopted EXCEPT !.active = IF active = 0 THEN @ ELSE HtmlWithout(@, active),
                                             !.stack = IF open = 0 THEN @ ELSE HtmlWithout(@, open)]
            IN HtmlActivate(HtmlAdd(HtmlReconstruct(next), t), t)
       [] tag \in {"b", "big", "code", "em", "font", "i", "s", "small", "strike", "strong", "tt", "u"} -> HtmlActivate(HtmlAdd(HtmlReconstruct(h), t), t)
       [] tag = "nobr" ->
            LET next == HtmlReconstruct(h)
                clean == IF HtmlInScope(next, {"nobr"}, HtmlScope) = 0 THEN next ELSE HtmlReconstruct(HtmlAdoption(next, t))
            IN HtmlActivate(HtmlAdd(clean, t), t)
       [] tag \in {"applet", "marquee", "object"} -> HtmlNotOk(HtmlMark(HtmlAdd(HtmlReconstruct(h), t)))
       [] tag = "table" -> [HtmlAdd(IF O(h.s, h.doc).slots.mode = "quirks" THEN h ELSE closed, t) EXCEPT !.isFramesetOk = FALSE, !.mode = "in table"]
       [] tag \in {"area", "br", "embed", "img", "keygen", "wbr"} -> HtmlNotOk(HtmlAddVoid(HtmlReconstruct(h), t))
       [] tag = "input" ->
            IF h.context # Absent /\ h.context.tag = "select" THEN h ELSE
            LET next == HtmlAddVoid(HtmlReconstruct(HtmlClose(h, {"select"}, HtmlScope)), t)
            IN IF HtmlIsHidden(t) THEN next ELSE HtmlNotOk(next)
       [] tag \in {"param", "source", "track"} -> HtmlAddVoid(h, t)
       [] tag = "hr" -> HtmlNotOk(HtmlAddVoid(IF HtmlIsInSelect(closed) THEN HtmlImply(closed, HtmlImpliedEnds) ELSE closed, t))
       [] tag = "image" -> HtmlDispatch(h, [t EXCEPT !.name = N("img"), !.tag = "img"])
       [] tag = "textarea" ->
            [HtmlAdd(h, t) EXCEPT !.isSkipping = TRUE, !.state = "rcdata", !.return = h.mode, !.isFramesetOk = FALSE, !.mode = "text"]
       [] tag = "xmp" -> HtmlAddRaw(HtmlNotOk(HtmlReconstruct(closed)), t, "rawtext")
       [] tag = "iframe" -> HtmlAddRaw(HtmlNotOk(h), t, "rawtext")
       [] tag = "noembed" \/ (tag = "noscript" /\ h.isScripted) -> HtmlAddRaw(h, t, "rawtext")
       [] tag = "select" ->
            IF h.context # Absent /\ h.context.tag = "select" THEN h
            ELSE IF isInSelect THEN HtmlClose(h, {"select"}, HtmlScope)
            ELSE HtmlNotOk(HtmlAdd(HtmlReconstruct(h), t))
       [] tag = "option" -> HtmlAdd(HtmlReconstruct(IF isInSelect THEN HtmlImply(h, HtmlImpliedEnds \ {"optgroup"}) ELSE HtmlOption(h)), t)
       [] tag = "optgroup" -> HtmlAdd(HtmlReconstruct(IF isInSelect THEN HtmlImply(h, HtmlImpliedEnds) ELSE HtmlOption(h)), t)
       [] tag \in {"rb", "rtc"} -> HtmlAdd(IF HtmlInScope(h, {"ruby"}, HtmlScope) = 0 THEN h ELSE HtmlImply(h, HtmlImpliedEnds), t)
       [] tag \in {"rp", "rt"} -> HtmlAdd(IF HtmlInScope(h, {"ruby"}, HtmlScope) = 0 THEN h ELSE HtmlImply(h, HtmlImpliedEnds \ {"rtc"}), t)
       [] tag \in {"math", "svg"} -> LET next == HtmlAddForeign(HtmlReconstruct(h), t, tag) IN IF t.isSelfClosing THEN HtmlPop(next) ELSE next
       [] tag \in HtmlTableParts \cup {"frame", "head"} -> h
       [] OTHER -> HtmlAdd(HtmlReconstruct(h), t)
HtmlOtherEnd(h, t, i) ==
  CASE h.stack[i].ns = "html" /\ h.stack[i].name = t.name -> HtmlCut(h, i)
    [] h.stack[i].tag \in HtmlSpecial -> h
    [] OTHER -> HtmlOtherEnd(h, t, i - 1)
HtmlBodyEnd(h, t) ==
  LET tag == t.tag IN
  CASE tag = "template" -> HtmlCloseTemplate(h)
    [] tag = "body" -> IF HtmlInScope(h, {"body"}, HtmlScope) = 0 THEN h ELSE HtmlAs(h, "after body")
    [] tag = "html" -> IF HtmlInScope(h, {"body"}, HtmlScope) = 0 THEN h ELSE HtmlAgain(h, "after body", t)
    [] tag \in {"address", "article", "aside", "blockquote", "button", "center", "details", "dialog", "dir", "div", "dl", "fieldset",
                "figcaption", "figure", "footer", "header", "hgroup", "listing", "main", "menu", "nav", "ol", "pre", "search", "section",
                "select", "summary", "ul", "dd", "dt"} -> HtmlClose(h, {tag}, HtmlScope)
    [] tag = "form" ->
         IF HtmlInTemplate(h) THEN HtmlClose(h, {"form"}, HtmlScope) ELSE
         LET at == HtmlPlaceOf(h.stack, Len(h.stack), h.form)
             next == HtmlImply([h EXCEPT !.form = Null], HtmlImpliedEnds)
         IN IF h.form = Null \/ at = 0 \/ (\E i \in (at + 1)..Len(h.stack) : h.stack[i].tag \in HtmlScope) THEN [h EXCEPT !.form = Null]
            ELSE [next EXCEPT !.stack = HtmlWithout(@, at)]
    [] tag = "p" -> HtmlCloseP(IF HtmlInScope(h, {"p"}, HtmlButtonScope) = 0 THEN HtmlAdd(h, HtmlBare("p")) ELSE h)
    [] tag = "li" -> HtmlClose(h, {"li"}, HtmlListScope)
    [] tag \in HtmlHeadings -> HtmlClose(h, HtmlHeadings, HtmlScope)
    [] tag \in {"a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u"} -> HtmlAdoption(h, t)
    [] tag \in {"applet", "marquee", "object"} ->
         LET i == HtmlInScope(h, {tag}, HtmlScope) IN IF i = 0 THEN h ELSE HtmlUnmark(HtmlCut(h, i))
    [] tag = "br" -> HtmlBodyStart(h, HtmlBare("br"))
    [] OTHER -> HtmlOtherEnd(h, t, Len(h.stack))

\* The adoption agency algorithm (§13.2.6.4.7).
HtmlAdoption(h, t) ==
  LET node == HtmlCurrent(h) IN
  IF node.tag = t.tag /\ HtmlPlaceOf(h.active, Len(h.active), node.el) = 0 THEN HtmlPop(h) ELSE HtmlAdopt(h, t, 1)
HtmlAdopt(h, t, count) ==
  IF count > 8 THEN h ELSE
  LET active == HtmlFormatting(h.active, Len(h.active), t.tag)
      open == HtmlPlaceOf(h.stack, Len(h.stack), h.active[active].el)
      blocks == {i \in (open + 1)..Len(h.stack) : h.stack[i].tag \in HtmlSpecial}
  IN CASE active = 0 -> HtmlOtherEnd(h, t, Len(h.stack))
       [] open = 0 -> [h EXCEPT !.active = HtmlWithout(@, active)]
       [] \E i \in (open + 1)..Len(h.stack) : h.stack[i].tag \in HtmlScope -> h
       [] blocks = {} -> [HtmlCut(h, open) EXCEPT !.active = HtmlWithout(@, active)]
       [] OTHER -> HtmlAdopt(HtmlAdoptBlock(h, active, open, CHOOSE i \in blocks : \A j \in blocks : i <= j), t, count + 1)
\* Moves the elements between a formatting element, at the place open, and the furthest block.
HtmlAdoptBlock(h, active, open, block) ==
  LET formatting == h.active[active]
      furthest == h.stack[block]
      above == h.stack[open - 1]
      action == HtmlEntryAction(h, furthest)
      isFixed == HtmlIsGone(h, h.s, HtmlLocation(h, above))
      inner == HtmlAdoptInner([h |-> h, last |-> IF action = "keep" /\ ~isFixed THEN furthest.el ELSE Null, waiting |-> IF action = "replace" THEN <<furthest.el>> ELSE <<>>, bookmark |-> active, isMoved |-> FALSE], open, block - 1, 1)
      place == HtmlLocation(inner.h, above)
      moved == HtmlRedirect(inner.h, inner.waiting, place)
      s1 == IF inner.last = Null THEN moved.s ELSE IF HtmlIsGone(h, moved.s, place) THEN moved.s ELSE HtmlPut(HtmlRemoveIn(moved.s, inner.last), inner.last, place)
      made == HtmlCreate([moved EXCEPT !.s = s1], formatting.token, "html", HtmlInside(moved, furthest.el, Null))
      own == HtmlAction(h, formatting.token, "html")
      at == HtmlInside([moved EXCEPT !.s = made.s], furthest.el, Null)
      filled == HtmlMoveChildren(made.s, WebChildren(made.s, furthest.el), made.v)
      s2 == CASE own = "replace" \/ (own = "keep" /\ HtmlIsGone(h, made.s, at)) -> made.s [] own = "remove" -> filled [] OTHER -> HtmlPut(filled, made.v, at)
      old == HtmlPlaceOf(moved.active, Len(moved.active), formatting.el)
      others == HtmlWithout(moved.active, old)
      mark == IF old < inner.bookmark THEN inner.bookmark - 1 ELSE inner.bookmark
      stack == HtmlWithout(moved.stack, open)
      below == HtmlPlaceOf(stack, Len(stack), furthest.el)
      redirected == [moved EXCEPT !.s = s2, !.redirects = IF own = "replace" THEN (made.v :> at) @@ @ ELSE @]
      next == [redirected EXCEPT !.active = SubSeq(others, 1, mark - 1) \o <<[formatting EXCEPT !.el = made.v]>> \o SubSeq(others, mark, Len(others)),
                                 !.stack = SubSeq(stack, 1, below) \o <<HtmlEntry(made.v, "html", formatting.token.name, FALSE)>> \o SubSeq(stack, below + 1, Len(stack))]
  IN IF h.sanitizer = Absent THEN next ELSE HtmlRedirectBelow(next, below + 2, HtmlInside(next, made.v, Null))
HtmlEntryAction(h, entry) == IF h.sanitizer = Absent THEN "keep" ELSE LET slots == O(h.s, entry.el).slots IN SanitizerAction(h.sanitizer, [name |-> slots.local, ns |-> slots.ns])
\* Sends what goes into elements that the sanitizer replaced to a place.
HtmlRedirect(h, elements, at) == IF elements = <<>> THEN h ELSE [h EXCEPT !.redirects = [element \in Range(elements) |-> at] @@ @]
HtmlRedirectBelow(h, i, at) == IF i > Len(h.stack) THEN h ELSE IF h.stack[i].el \notin DOMAIN h.redirects THEN h ELSE HtmlRedirectBelow(HtmlRedirect(h, <<h.stack[i].el>>, at), i + 1, at)
\* A custom element's reactions can have moved the new parent below a node, which then stays.
HtmlMoveChildren(s, nodes, parent) ==
  IF nodes = <<>> THEN s
  ELSE HtmlMoveChildren(IF WebIsHostIncludingAncestor(s, Head(nodes), parent) THEN s ELSE WebInsert(s, Head(nodes), parent, Null), Tail(nodes), parent)
HtmlAdoptInner(r, open, i, count) ==
  IF i = open THEN r ELSE
  LET h == r.h
      active == HtmlPlaceOf(h.active, Len(h.active), h.stack[i].el)
      token == h.active[active].token
      made == HtmlCreate(h, token, "html", HtmlInside(h, h.stack[open - 1].el, Null))
      action == HtmlAction(h, token, "html")
      s1 == CASE r.last = Null \/ action = "replace" -> made.s [] action = "keep" -> WebInsert(made.s, r.last, made.v, Null) [] OTHER -> HtmlRemoveIn(made.s, r.last)
      next == [h EXCEPT !.s = s1, !.active[active].el = made.v, !.stack[i].el = made.v]
  IN IF active = 0 \/ count > 3
     THEN HtmlAdoptInner([r EXCEPT !.h = [h EXCEPT !.s = IF active = 0 THEN WebParsedEach(@, <<h.stack[i].el>>) ELSE @, !.stack = HtmlWithout(@, i), !.active = IF active = 0 THEN @ ELSE HtmlWithout(@, active)],
                                   !.bookmark = IF active # 0 /\ active < @ THEN @ - 1 ELSE @], open, i - 1, count + 1)
     ELSE HtmlAdoptInner([h |-> IF action = "replace" THEN next ELSE HtmlRedirect(next, r.waiting, [parent |-> made.v, child |-> Null]),
                          last |-> CASE action = "keep" -> made.v [] action = "remove" -> Null [] OTHER -> r.last,
                          waiting |-> IF action = "replace" THEN Append(r.waiting, made.v) ELSE <<>>,
                          bookmark |-> IF r.isMoved THEN r.bookmark ELSE active + 1, isMoved |-> TRUE], open, i - 1, count + 1)

\* Runs a script whose end tag a parser met, unless that stopped the parser.
HtmlRunScript(h, element) == IF HtmlIsStopped(h, h.s) THEN [h EXCEPT !.s = SetSlots(@, element, [isStarted |-> TRUE])] ELSE MarkupScript(h, element)
HtmlTextMode(h, t) ==
  LET node == HtmlCurrent(h)
      popped == HtmlAs(HtmlPop(h), h.return)
  IN
  CASE t.type = "chars" -> HtmlAddText(h, t.data)
    [] t.type = "eof" -> HtmlDispatch(IF node.tag = "script" THEN [popped EXCEPT !.s = SetSlots(@, node.el, [isStarted |-> TRUE, isUnclosed |-> TRUE])] ELSE popped, t)
    [] node.tag = "script" /\ h.context # Absent /\ h.runs = Null -> [popped EXCEPT !.s = SetSlots(TrustParsed(@, node.el), node.el, [isStarted |-> TRUE])]
    [] node.tag = "script" -> HtmlRunScript([popped EXCEPT !.s = WebCheckpoint(TrustParsed(@, node.el))], node.el)
    [] OTHER -> HtmlAs(HtmlPop(h), h.return)

\* Tables (§13.2.6.4.9 to §13.2.6.4.15).
HtmlFoster(h, t) == [HtmlBody([h EXCEPT !.isFostering = TRUE], t) EXCEPT !.isFostering = FALSE]
HtmlTableMode(h, t) ==
  LET table == HtmlInScope(h, {"table"}, HtmlTableScope)
      closed == HtmlReset(HtmlCut(h, table))
      context == HtmlBackTo(h, HtmlTableScope)
  IN CASE t.type = "chars" ->
            IF HtmlCurrent(h).tag \in {"table", "tbody", "template", "tfoot", "thead", "tr"}
            THEN HtmlTableText([h EXCEPT !.tableText = <<>>, !.return = h.mode, !.mode = "in table text"], t)
            ELSE HtmlFoster(h, t)
       [] HtmlIsNode(t) -> HtmlAddHere(h, t)
       [] t.type = "doctype" -> h
       [] HtmlIsStart(t, {"caption"}) -> HtmlAs(HtmlAdd(HtmlMark(context), t), "in caption")
       [] HtmlIsStart(t, {"colgroup"}) -> HtmlAs(HtmlAdd(context, t), "in column group")
       [] HtmlIsStart(t, {"col"}) -> HtmlAgain(HtmlAdd(context, HtmlBare("colgroup")), "in column group", t)
       [] HtmlIsStart(t, HtmlRowGroups) -> HtmlAs(HtmlAdd(context, t), "in table body")
       [] HtmlIsStart(t, {"td", "th", "tr"}) -> HtmlAgain(HtmlAdd(context, HtmlBare("tbody")), "in table body", t)
       [] HtmlIsStart(t, {"table"}) -> IF table = 0 THEN h ELSE HtmlDispatch(closed, t)
       [] HtmlIsEndOf(t, {"table"}) -> IF table = 0 THEN h ELSE closed
       [] HtmlIsEndOf(t, HtmlTableParts \cup {"body", "html"}) -> h
       [] HtmlIsStart(t, {"style", "script", "template"}) \/ HtmlIsEndOf(t, {"template"}) -> HtmlHead(h, t)
       [] HtmlIsStart(t, {"input"}) /\ HtmlIsHidden(t) -> HtmlAddVoid(h, t)
       [] HtmlIsStart(t, {"form"}) ->
            IF HtmlInTemplate(h) THEN HtmlAddVoid(h, t)
            ELSE IF h.form # Null THEN h
            ELSE LET next == HtmlAdd(h, t) IN [HtmlPop(next) EXCEPT !.form = HtmlCurrent(next).el]
       [] t.type = "eof" -> HtmlBody(h, t)
       [] OTHER -> HtmlFoster(h, t)
HtmlTableText(h, t) ==
  LET token == HtmlText(h.tableText) IN
  CASE t.type = "chars" -> IF t.kind = "null" THEN h ELSE [h EXCEPT !.tableText = @ \o t.data]
    [] token.kind = "text" -> HtmlAgain(HtmlFlush(HtmlFoster(h, token)), h.return, t)
    [] OTHER -> HtmlAgain(HtmlFlush(HtmlAddText(h, h.tableText)), h.return, t)
HtmlCaption(h, t) ==
  LET i == HtmlInScope(h, {"caption"}, HtmlTableScope)
      closed == HtmlAs(HtmlUnmark(HtmlCut(h, i)), "in table")
  IN CASE HtmlIsEndOf(t, {"caption"}) -> IF i = 0 THEN h ELSE closed
       [] HtmlIsStart(t, HtmlTableParts) \/ HtmlIsEndOf(t, {"table"}) -> IF i = 0 THEN h ELSE HtmlDispatch(closed, t)
       [] HtmlIsEndOf(t, (HtmlTableParts \ {"caption"}) \cup {"body", "html"}) -> h
       [] OTHER -> HtmlBody(h, t)
HtmlColumns(h, t) ==
  LET isColgroup == HtmlCurrent(h).tag = "colgroup" IN
  CASE HtmlIsSpace(t) -> HtmlAddText(h, t.data)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] t.type = "doctype" \/ HtmlIsEndOf(t, {"col"}) -> h
    [] HtmlIsStart(t, {"html"}) \/ t.type = "eof" -> HtmlBody(h, t)
    [] HtmlIsStart(t, {"col"}) -> HtmlAddVoid(h, t)
    [] HtmlIsEndOf(t, {"colgroup"}) -> IF isColgroup THEN HtmlAs(HtmlPop(h), "in table") ELSE h
    [] HtmlIsStart(t, {"template"}) \/ HtmlIsEndOf(t, {"template"}) -> HtmlHead(h, t)
    [] isColgroup -> HtmlAgain(HtmlPop(h), "in table", t)
    [] OTHER -> IF t.type = "chars" THEN HtmlAddSpaces(h, t) ELSE h
HtmlTableBody(h, t) ==
  LET context == HtmlBackTo(h, HtmlRowGroups \cup {"template", "html"})
      closed == HtmlAs(HtmlPop(context), "in table")
  IN CASE HtmlIsStart(t, {"tr"}) -> HtmlAs(HtmlAdd(context, t), "in row")
       [] HtmlIsStart(t, {"th", "td"}) -> HtmlAgain(HtmlAdd(context, HtmlBare("tr")), "in row", t)
       [] HtmlIsEndOf(t, HtmlRowGroups) -> IF HtmlInScope(h, {t.tag}, HtmlTableScope) = 0 THEN h ELSE closed
       [] HtmlIsStart(t, HtmlRowGroups \cup {"caption", "col", "colgroup"}) \/ HtmlIsEndOf(t, {"table"}) ->
            IF HtmlInScope(h, HtmlRowGroups, HtmlTableScope) = 0 THEN h ELSE HtmlDispatch(closed, t)
       [] HtmlIsEndOf(t, {"body", "caption", "col", "colgroup", "html", "td", "th", "tr"}) -> h
       [] OTHER -> HtmlTableMode(h, t)
HtmlRow(h, t) ==
  LET context == HtmlBackTo(h, {"tr", "template", "html"})
      hasRow == HtmlInScope(h, {"tr"}, HtmlTableScope) # 0
      closed == HtmlAs(HtmlPop(context), "in table body")
  IN CASE HtmlIsStart(t, {"th", "td"}) -> HtmlMark(HtmlAs(HtmlAdd(context, t), "in cell"))
       [] HtmlIsEndOf(t, {"tr"}) -> IF hasRow THEN closed ELSE h
       [] HtmlIsStart(t, HtmlTableParts) \/ HtmlIsEndOf(t, {"table"}) -> IF hasRow THEN HtmlDispatch(closed, t) ELSE h
       [] HtmlIsEndOf(t, HtmlRowGroups) -> IF hasRow /\ HtmlInScope(h, {t.tag}, HtmlTableScope) # 0 THEN HtmlDispatch(closed, t) ELSE h
       [] HtmlIsEndOf(t, {"body", "caption", "col", "colgroup", "html", "td", "th"}) -> h
       [] OTHER -> HtmlTableMode(h, t)
HtmlCell(h, t) ==
  LET Closed(tags) == HtmlAs(HtmlUnmark(HtmlCut(h, HtmlInScope(h, tags, HtmlTableScope))), "in row")
      isOpen == HtmlInScope(h, {t.tag}, HtmlTableScope) # 0
  IN CASE HtmlIsEndOf(t, {"td", "th"}) -> IF isOpen THEN Closed({t.tag}) ELSE h
       [] HtmlIsStart(t, HtmlTableParts) -> HtmlDispatch(Closed({"td", "th"}), t)
       [] HtmlIsEndOf(t, {"body", "caption", "col", "colgroup", "html"}) -> h
       [] HtmlIsEndOf(t, HtmlRowGroups \cup {"table", "tr"}) -> IF isOpen THEN HtmlDispatch(Closed({"td", "th"}), t) ELSE h
       [] OTHER -> HtmlBody(h, t)

HtmlTemplate(h, t) ==
  LET As(mode) == HtmlAgain([h EXCEPT !.templates[Len(h.templates)] = mode], mode, t) IN
  CASE t.type \in {"chars", "doctype"} \/ HtmlIsNode(t) -> HtmlBody(h, t)
    [] HtmlIsStart(t, HtmlInHeadTags) \/ HtmlIsEndOf(t, {"template"}) -> HtmlHead(h, t)
    [] HtmlIsStart(t, HtmlRowGroups \cup {"caption", "colgroup"}) -> As("in table")
    [] HtmlIsStart(t, {"col"}) -> As("in column group")
    [] HtmlIsStart(t, {"tr"}) -> As("in table body")
    [] HtmlIsStart(t, {"td", "th"}) -> As("in row")
    [] t.type = "start" -> As("in body")
    [] t.type = "end" -> h
    [] OTHER -> IF HtmlHasTemplate(h) THEN HtmlDispatch(HtmlCloseTemplate(h), t) ELSE HtmlStop(h)

\* After the body, and framesets (§13.2.6.4.17 to §13.2.6.4.21).
HtmlAfterBody(h, t) ==
  CASE HtmlIsSpace(t) \/ HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsNode(t) -> HtmlAddNode(h, t, HtmlRootLocation(h))
    [] t.type = "doctype" -> h
    [] HtmlIsEndOf(t, {"html"}) -> IF h.context = Absent THEN HtmlAs(h, "after after body") ELSE h
    [] t.type = "eof" -> HtmlStop(h)
    [] OTHER -> HtmlAgain(h, "in body", t)
HtmlFrameset(h, t) ==
  CASE t.type = "chars" -> HtmlAddSpaces(h, t)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsStart(t, {"frameset"}) -> HtmlAdd(h, t)
    [] HtmlIsEndOf(t, {"frameset"}) ->
         IF Len(h.stack) = 1 THEN h ELSE
         LET next == HtmlPop(h) IN IF h.context = Absent /\ HtmlCurrent(next).tag # "frameset" THEN HtmlAs(next, "after frameset") ELSE next
    [] HtmlIsStart(t, {"frame"}) -> HtmlAddVoid(h, t)
    [] HtmlIsStart(t, {"noframes"}) -> HtmlHead(h, t)
    [] t.type = "eof" -> HtmlStop(h)
    [] OTHER -> h
HtmlAfterFrameset(h, t) ==
  CASE t.type = "chars" -> HtmlAddSpaces(h, t)
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] HtmlIsEndOf(t, {"html"}) -> HtmlAs(h, "after after frameset")
    [] HtmlIsStart(t, {"noframes"}) -> HtmlHead(h, t)
    [] t.type = "eof" -> HtmlStop(h)
    [] OTHER -> h
HtmlAfterAfterBody(h, t) ==
  CASE HtmlIsNode(t) -> HtmlAddNode(h, t, HtmlDocumentLocation(h))
    [] t.type = "doctype" \/ HtmlIsSpace(t) \/ HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] t.type = "eof" -> HtmlStop(h)
    [] OTHER -> HtmlAgain(h, "in body", t)
HtmlAfterAfterFrameset(h, t) ==
  CASE HtmlIsNode(t) -> HtmlAddNode(h, t, HtmlDocumentLocation(h))
    [] t.type = "chars" -> LET spaces == SelectSeq(t.data, LAMBDA c : c \in HtmlSpaces) IN IF spaces = <<>> THEN h ELSE HtmlBody(h, HtmlText(spaces))
    [] HtmlIsStart(t, {"html"}) -> HtmlBody(h, t)
    [] t.type = "eof" -> HtmlStop(h)
    [] HtmlIsStart(t, {"noframes"}) -> HtmlHead(h, t)
    [] OTHER -> h

\* Foreign content (§13.2.6.5).
HtmlIsBreakout(t) ==
  \/ HtmlIsStart(t, HtmlBreakouts)
  \/ HtmlIsStart(t, {"font"}) /\ \E i \in DOMAIN t.attrs : t.attrs[i].name \in {N("color"), N("face"), N("size")}
  \/ HtmlIsEndOf(t, {"br", "p"})
HtmlBreakOut(h) == LET node == HtmlCurrent(h) IN IF node.tag \in HtmlMathTexts \cup {"template"} \/ node.isPoint \/ node.ns = "html" THEN h ELSE HtmlBreakOut(HtmlPop(h))
HtmlForeignEnd(h, t, i) ==
  CASE h.stack[i].tag = "template" -> IF t.name = N("template") THEN HtmlHead(h, t) ELSE h
    [] i = 1 -> h
    [] i = Len(h.stack) /\ h.stack[i].ns = "svg" /\ t.name = N("script") /\ h.stack[i].name = t.name -> HtmlForeignScript(h)
    [] WebLower(h.stack[i].name) = t.name -> HtmlCut(h, i)
    [] h.stack[i - 1].ns = "html" /\ h.stack[i - 1].tag # "template" -> HtmlRules(h, t)
    [] OTHER -> HtmlForeignEnd(h, t, i - 1)
HtmlForeignScript(h) ==
  LET element == HtmlCurrent(h).el
      closed == HtmlPop(HtmlFlush(h))
      popped == [closed EXCEPT !.s = TrustParsed(@, element)]
  IN IF h.context # Absent /\ h.runs = Null THEN [popped EXCEPT !.s = SetSlots(@, element, [isStarted |-> TRUE])] ELSE HtmlRunScript([popped EXCEPT !.s = WebCheckpoint(@)], element)
HtmlForeign(h, t) ==
  CASE t.type = "chars" ->
         LET next == HtmlAddText(h, IF t.kind = "null" THEN <<65533>> ELSE t.data) IN IF t.kind = "text" THEN HtmlNotOk(next) ELSE next
    [] HtmlIsNode(t) -> HtmlAddHere(h, t)
    [] t.type = "doctype" -> h
    [] HtmlIsBreakout(t) -> LET out == HtmlBreakOut(h) IN IF HtmlCurrent(out).tag = "template" /\ HtmlCurrent(out).ns # "html" THEN h ELSE HtmlRules(out, t)
    [] t.type = "start" ->
         LET ns == HtmlAdjusted(h).ns
             name == IF ns = "svg" /\ t.name \in DOMAIN HtmlSvgTags THEN HtmlSvgTags[t.name] ELSE t.name
             next == HtmlAddForeign(h, [t EXCEPT !.name = name], ns)
         IN IF ~t.isSelfClosing THEN next ELSE IF ns = "svg" /\ t.name = N("script") THEN HtmlForeignScript(next) ELSE HtmlPop(next)
    [] OTHER -> HtmlForeignEnd(h, t, Len(h.stack))

\* Runs a parser until it stops parsing.
HtmlNewParser(s, doc, input) ==
  [s |-> s, doc |-> doc, in |-> HtmlInput(input), pos |-> 1, state |-> "data", last |-> <<>>, mode |-> "initial", return |-> "initial",
   stack |-> <<>>, active |-> <<>>, templates |-> <<>>, head |-> Null, form |-> Null, context |-> Absent, redirects |-> <<>>, sanitizer |-> Absent, isLive |-> FALSE, runs |-> Null,
   pending |-> Absent, tableText |-> <<>>, isFramesetOk |-> TRUE, isFostering |-> FALSE, isSkipping |-> FALSE, isScripted |-> FALSE,
   hasShadows |-> FALSE, isDone |-> FALSE]
HtmlHandle(h, t, isSkipping) ==
  CASE t.type # "chars" -> HtmlDispatch(HtmlFlush(h), t)
    [] isSkipping /\ t.data = <<10>> -> h
    [] isSkipping /\ t.data[1] = 10 -> HtmlDispatch(h, [t EXCEPT !.data = Tail(@)])
    [] OTHER -> HtmlDispatch(h, t)
HtmlParse(h) ==
  IF h.isDone THEN h ELSE
  LET next == HtmlNext(h.in, h.pos, h.state, h.last, HtmlTakesCdata(h)) IN HtmlParse(HtmlStep(h, next))
HtmlStep(h, next) ==
  LET t == next.token IN
  HtmlHandle([h EXCEPT !.pos = next.pos, !.state = next.state, !.isSkipping = FALSE, !.last = IF t.type = "start" THEN t.name ELSE @], t, h.isSkipping)
