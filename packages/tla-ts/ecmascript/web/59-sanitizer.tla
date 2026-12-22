\* The HTML Sanitizer API (HTML §8.6), and the methods that parse and serialize HTML with options (§8.5). A configuration is a
\* record whose lists hold [name, ns], [name, ns, attributes, removeAttributes] or [target], each Absent where it doesn't exist.
SanitizerSvg == SV("http://www.w3.org/2000/svg")
SanitizerMath == SV("http://www.w3.org/1998/Math/MathML")
SanitizerIsRecord(v) == "type" \notin DOMAIN v
SanitizerName(v, ns) ==
  IF ~SanitizerIsRecord(v) THEN [name |-> v.value, ns |-> ns]
  ELSE LET given == v["namespace"] IN [name |-> v["name"].value, ns |-> IF given = EmptyStr THEN Null ELSE given]
SanitizerNames(list, ns) == [i \in DOMAIN list |-> SanitizerName(list[i], ns)]
SanitizerElement(v) ==
  LET name == SanitizerName(v, WebHtmlNamespace)
      Local(key) == IF SanitizerIsRecord(v) THEN IF key \in DOMAIN v THEN SanitizerNames(v[key], Null) ELSE Absent ELSE Absent
      attributes == Local("attributes")
      removed == Local("removeAttributes")
  IN [name |-> name.name, ns |-> name.ns, attributes |-> attributes, removeAttributes |-> IF attributes = Absent /\ removed = Absent THEN <<>> ELSE removed]
SanitizerTarget(v) == [target |-> IF SanitizerIsRecord(v) THEN v["target"].value ELSE v.value]
\* The canonical configuration of a SanitizerConfig dictionary.
SanitizerCanonical(v, isPermissive) ==
  LET HasKey(key) == key \in DOMAIN v
      Given(key, list) == IF HasKey(key) THEN list ELSE Absent
      hasElements == HasKey("elements") \/ HasKey("removeElements")
      hasAttributes == HasKey("attributes") \/ HasKey("removeAttributes")
      hasTargets == HasKey("processingInstructions") \/ HasKey("removeProcessingInstructions")
      Flag(key) == IF HasKey(key) THEN v[key] = True ELSE isPermissive
  IN [elements |-> Given("elements", [i \in DOMAIN v["elements"] |-> SanitizerElement(v["elements"][i])]),
      removeElements |-> IF hasElements THEN Given("removeElements", SanitizerNames(v["removeElements"], WebHtmlNamespace)) ELSE <<>>,
      replaced |-> Given("replaceWithChildrenElements", SanitizerNames(v["replaceWithChildrenElements"], WebHtmlNamespace)),
      targets |-> IF hasTargets \/ isPermissive THEN Given("processingInstructions", [i \in DOMAIN v["processingInstructions"] |-> SanitizerTarget(v["processingInstructions"][i])]) ELSE <<>>,
      removeTargets |-> IF hasTargets \/ ~isPermissive THEN Given("removeProcessingInstructions", [i \in DOMAIN v["removeProcessingInstructions"] |-> SanitizerTarget(v["removeProcessingInstructions"][i])]) ELSE <<>>,
      attributes |-> Given("attributes", SanitizerNames(v["attributes"], Null)),
      removeAttributes |-> IF hasAttributes THEN Given("removeAttributes", SanitizerNames(v["removeAttributes"], Null)) ELSE <<>>,
      comments |-> Flag("comments"), javascript |-> Flag("javascriptURLs"),
      data |-> IF HasKey("dataAttributes") THEN v["dataAttributes"] = True ELSE IF HasKey("attributes") THEN isPermissive ELSE Absent]
SanitizerListOf(list) == IF list = Absent THEN <<>> ELSE list
SanitizerIsData(name) == name.ns = Null /\ Len(name.name) >= 5 /\ SubSeq(name.name, 1, 5) = N("data-")
SanitizerIsUnique(list) == Cardinality(Range(list)) = Len(list)
SanitizerMeets(list, other) == Range(SanitizerListOf(list)) \cap Range(SanitizerListOf(other)) # {}
SanitizerFixed == {[name |-> N("html"), ns |-> WebHtmlNamespace], [name |-> N("svg"), ns |-> SanitizerSvg], [name |-> N("math"), ns |-> SanitizerMath]}
SanitizerKey(element) == [name |-> element.name, ns |-> element.ns]
SanitizerKeys(list) == [i \in DOMAIN list |-> SanitizerKey(list[i])]
SanitizerIsValid(c) ==
  LET elements == SanitizerListOf(c.elements)
      IsWell(element) ==
        LET own == SanitizerListOf(element.attributes)
            removed == SanitizerListOf(element.removeAttributes)
        IN /\ SanitizerIsUnique(own) /\ SanitizerIsUnique(removed)
           /\ IF c.attributes # Absent
              THEN ~SanitizerMeets(c.attributes, own) /\ Range(removed) \subseteq Range(c.attributes) /\ ~(c.data = TRUE /\ \E x \in Range(own) : SanitizerIsData(x))
              ELSE (element.attributes = Absent \/ element.removeAttributes = Absent) /\ ~SanitizerMeets(c.removeAttributes, own) /\ ~SanitizerMeets(c.removeAttributes, removed)
  IN /\ c.elements = Absent \/ c.removeElements = Absent
     /\ c.targets = Absent \/ c.removeTargets = Absent
     /\ c.attributes = Absent \/ c.removeAttributes = Absent
     /\ \A list \in {SanitizerKeys(elements), SanitizerListOf(c.removeElements), SanitizerListOf(c.replaced), SanitizerListOf(c.attributes), SanitizerListOf(c.removeAttributes)} : SanitizerIsUnique(list)
     /\ SanitizerIsUnique(SanitizerListOf(c.targets)) /\ SanitizerIsUnique(SanitizerListOf(c.removeTargets))
     /\ Range(SanitizerListOf(c.replaced)) \cap SanitizerFixed = {}
     /\ ~SanitizerMeets(SanitizerKeys(elements), c.replaced) /\ ~SanitizerMeets(c.removeElements, c.replaced)
     /\ \A i \in DOMAIN elements : IsWell(elements[i])
     /\ IF c.attributes = Absent THEN c.data = Absent ELSE ~(c.data = TRUE /\ \E x \in Range(c.attributes) : SanitizerIsData(x))

\* The built-in configurations (§8.6.5).
SanitizerHtmlPlain ==
  <<N("html"), N("head"), N("title"), N("body"), N("article"), N("section"), N("nav"), N("aside"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"),
    N("hgroup"), N("header"), N("footer"), N("address"), N("p"), N("hr"), N("pre"), N("ul"), N("menu"), N("dl"), N("dt"), N("dd"), N("figure"), N("figcaption"),
    N("main"), N("search"), N("div"), N("em"), N("strong"), N("small"), N("s"), N("cite"), N("q"), N("dfn"), N("abbr"), N("ruby"), N("rt"), N("rp"), N("code"),
    N("var"), N("samp"), N("kbd"), N("sub"), N("sup"), N("i"), N("b"), N("u"), N("mark"), N("bdi"), N("bdo"), N("span"), N("br"), N("wbr"), N("table"),
    N("caption"), N("tbody"), N("thead"), N("tfoot"), N("tr")>>
SanitizerHtmlRows ==
  <<<<N("blockquote"), <<N("cite")>>>>, <<N("ol"), <<N("reversed"), N("start"), N("type")>>>>, <<N("li"), <<N("value")>>>>, <<N("a"), <<N("href"), N("hreflang"), N("type")>>>>,
    <<N("data"), <<N("value")>>>>, <<N("time"), <<N("datetime")>>>>, <<N("ins"), <<N("cite"), N("datetime")>>>>, <<N("del"), <<N("cite"), N("datetime")>>>>,
    <<N("colgroup"), <<N("span")>>>>, <<N("col"), <<N("span")>>>>, <<N("td"), <<N("colspan"), N("headers"), N("rowspan")>>>>,
    <<N("th"), <<N("abbr"), N("colspan"), N("headers"), N("rowspan"), N("scope")>>>>>>
SanitizerMathPlain ==
  <<N("math"), N("merror"), N("mfrac"), N("mi"), N("mmultiscripts"), N("mn"), N("mphantom"), N("mprescripts"), N("mroot"), N("mrow"), N("ms"), N("msqrt"), N("mstyle"),
    N("msub"), N("msubsup"), N("msup"), N("mtable"), N("mtext"), N("mtr"), N("semantics")>>
SanitizerMathRows ==
  <<<<N("a"), <<N("href"), N("hreflang"), N("type")>>>>,
    <<N("mo"), <<N("fence"), N("form"), N("largeop"), N("lspace"), N("maxsize"), N("minsize"), N("movablelimits"), N("rspace"), N("separator"), N("stretchy"), N("symmetric")>>>>,
    <<N("mover"), <<N("accent")>>>>, <<N("mpadded"), <<N("depth"), N("height"), N("lspace"), N("voffset"), N("width")>>>>, <<N("mspace"), <<N("depth"), N("height"), N("width")>>>>,
    <<N("mtd"), <<N("columnspan"), N("rowspan")>>>>, <<N("munder"), <<N("accentunder")>>>>, <<N("munderover"), <<N("accent"), N("accentunder")>>>>>>
SanitizerSvgPlain == <<N("defs"), N("desc"), N("g"), N("metadata"), N("title")>>
SanitizerSvgRows ==
  <<<<N("a"), <<N("href"), N("hreflang"), N("type")>>>>, <<N("circle"), <<N("cx"), N("cy"), N("pathLength"), N("r")>>>>, <<N("ellipse"), <<N("cx"), N("cy"), N("pathLength"), N("rx"), N("ry")>>>>,
    <<N("foreignObject"), <<N("height"), N("width"), N("x"), N("y")>>>>, <<N("line"), <<N("pathLength"), N("x1"), N("x2"), N("y1"), N("y2")>>>>,
    <<N("marker"), <<N("markerHeight"), N("markerUnits"), N("markerWidth"), N("orient"), N("preserveAspectRatio"), N("refX"), N("refY"), N("viewBox")>>>>,
    <<N("path"), <<N("d"), N("pathLength")>>>>, <<N("polygon"), <<N("pathLength"), N("points")>>>>, <<N("polyline"), <<N("pathLength"), N("points")>>>>,
    <<N("rect"), <<N("height"), N("pathLength"), N("rx"), N("ry"), N("width"), N("x"), N("y")>>>>, <<N("svg"), <<N("height"), N("preserveAspectRatio"), N("viewBox"), N("width"), N("x"), N("y")>>>>,
    <<N("text"), <<N("dx"), N("dy"), N("lengthAdjust"), N("rotate"), N("textLength"), N("x"), N("y")>>>>,
    <<N("textPath"), <<N("lengthAdjust"), N("method"), N("path"), N("side"), N("spacing"), N("startOffset"), N("textLength")>>>>,
    <<N("tspan"), <<N("dx"), N("dy"), N("lengthAdjust"), N("rotate"), N("textLength"), N("x"), N("y")>>>>>>
SanitizerPlainNames(list) == [i \in DOMAIN list |-> [name |-> list[i], ns |-> Null]]
SanitizerRows(plain, rows, ns) ==
  [i \in DOMAIN plain |-> [name |-> plain[i], ns |-> ns, attributes |-> <<>>, removeAttributes |-> Absent]]
  \o [i \in DOMAIN rows |-> [name |-> rows[i][1], ns |-> ns, attributes |-> SanitizerPlainNames(rows[i][2]), removeAttributes |-> Absent]]
SanitizerDefault ==
  [elements |-> SanitizerRows(SanitizerHtmlPlain, SanitizerHtmlRows, WebHtmlNamespace) \o SanitizerRows(SanitizerMathPlain, SanitizerMathRows, SanitizerMath)
                \o SanitizerRows(SanitizerSvgPlain, SanitizerSvgRows, SanitizerSvg),
   removeElements |-> Absent, replaced |-> Absent, targets |-> <<>>, removeTargets |-> Absent, removeAttributes |-> Absent, comments |-> FALSE, javascript |-> FALSE, data |-> FALSE,
   attributes |-> SanitizerPlainNames(<<N("dir"), N("lang"), N("title"), N("alignment-baseline"), N("baseline-shift"), N("clip-path"), N("clip-rule"), N("color"), N("color-interpolation"),
     N("cursor"), N("direction"), N("display"), N("displaystyle"), N("dominant-baseline"), N("fill"), N("fill-opacity"), N("fill-rule"), N("font-family"), N("font-size"), N("font-size-adjust"),
     N("font-stretch"), N("font-style"), N("font-variant"), N("font-weight"), N("letter-spacing"), N("marker-end"), N("marker-mid"), N("marker-start"), N("mathbackground"), N("mathcolor"),
     N("mathsize"), N("opacity"), N("paint-order"), N("pointer-events"), N("scriptlevel"), N("shape-rendering"), N("stop-color"), N("stop-opacity"), N("stroke"), N("stroke-dasharray"),
     N("stroke-dashoffset"), N("stroke-linecap"), N("stroke-linejoin"), N("stroke-miterlimit"), N("stroke-opacity"), N("stroke-width"), N("text-anchor"), N("text-decoration"),
     N("text-overflow"), N("text-rendering"), N("transform"), N("transform-origin"), N("unicode-bidi"), N("vector-effect"), N("visibility"), N("white-space"), N("word-spacing"), N("writing-mode")>>)]
SanitizerUnsafe ==
  <<[name |-> N("base"), ns |-> WebHtmlNamespace], [name |-> N("embed"), ns |-> WebHtmlNamespace], [name |-> N("frame"), ns |-> WebHtmlNamespace], [name |-> N("iframe"), ns |-> WebHtmlNamespace],
    [name |-> N("object"), ns |-> WebHtmlNamespace], [name |-> N("script"), ns |-> WebHtmlNamespace], [name |-> N("script"), ns |-> SanitizerSvg], [name |-> N("use"), ns |-> SanitizerSvg]>>

\* Changes to a configuration, each [c, isChanged].
SanitizerWithout(list, name) == SelectSeq(SanitizerListOf(list), LAMBDA x : x # name)
SanitizerHolds(list, name) == name \in Range(SanitizerListOf(list))
SanitizerDropName(c, key, name) == IF SanitizerHolds(c[key], name) THEN [c |-> [c EXCEPT ![key] = SanitizerWithout(@, name)], isChanged |-> TRUE] ELSE [c |-> c, isChanged |-> FALSE]
SanitizerElementAt(c, name) == LET at == {i \in DOMAIN SanitizerListOf(c.elements) : SanitizerKey(c.elements[i]) = name} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : TRUE
SanitizerRemoveElement(c, name) ==
  LET dropped == SanitizerDropName(c, "replaced", name)
      at == SanitizerElementAt(c, name)
  IN IF c.elements # Absent THEN IF at = 0 THEN dropped ELSE [c |-> [dropped.c EXCEPT !.elements = SelectSeq(@, LAMBDA x : SanitizerKey(x) # name)], isChanged |-> TRUE]
     ELSE IF SanitizerHolds(c.removeElements, name) THEN dropped ELSE [c |-> [dropped.c EXCEPT !.removeElements = Append(@, name)], isChanged |-> TRUE]
SanitizerDropLocal(element, name) ==
  [element EXCEPT !.attributes = IF @ = Absent THEN @ ELSE SanitizerWithout(@, name), !.removeAttributes = IF @ = Absent THEN @ ELSE SanitizerWithout(@, name)]
SanitizerDropLocals(c, name) == IF c.elements = Absent THEN c ELSE [c EXCEPT !.elements = [i \in DOMAIN @ |-> SanitizerDropLocal(@[i], name)]]
SanitizerRemoveAttribute(c, name) ==
  LET dropped == SanitizerDropName(c, "attributes", name)
      isLocal == \E i \in DOMAIN SanitizerListOf(c.elements) : SanitizerHolds(c.elements[i].attributes, name)
  IN IF c.attributes # Absent THEN [c |-> SanitizerDropLocals(dropped.c, name), isChanged |-> dropped.isChanged \/ isLocal]
     ELSE IF SanitizerHolds(c.removeAttributes, name) THEN [c |-> c, isChanged |-> FALSE]
     ELSE [c |-> [SanitizerDropLocals(c, name) EXCEPT !.removeAttributes = Append(@, name)], isChanged |-> TRUE]
SanitizerHandlers == LET names == SortCodeUnits(WebHandlerNames) IN SanitizerPlainNames([i \in DOMAIN names |-> N("on") \o names[i]])
SanitizerRemoveUnsafe(c) ==
  LET Element(acc, name) == LET r == SanitizerRemoveElement(acc.c, name) IN [c |-> r.c, isChanged |-> acc.isChanged \/ r.isChanged]
      Attribute(acc, name) == LET r == SanitizerRemoveAttribute(acc.c, name) IN [c |-> r.c, isChanged |-> acc.isChanged \/ r.isChanged]
      bare == WebFold(Attribute, WebFold(Element, [c |-> c, isChanged |-> FALSE], SanitizerUnsafe), SanitizerHandlers)
  IN IF c.javascript THEN [c |-> [bare.c EXCEPT !.javascript = FALSE], isChanged |-> TRUE] ELSE bare
SanitizerAllowElement(c, element) ==
  LET name == SanitizerKey(element)
      dropped == SanitizerDropName(c, "replaced", name)
      Distinct(list) == IF list = Absent THEN Absent ELSE WebDistinct(list, <<>>)
      own == Distinct(element.attributes)
      removed == Distinct(element.removeAttributes)
      Except(list, other) == IF list = Absent THEN Absent ELSE SelectSeq(list, LAMBDA x : ~SanitizerHolds(other, x))
      fitted == IF c.attributes # Absent
        THEN [element EXCEPT !.attributes = IF own = Absent THEN Absent ELSE SelectSeq(own, LAMBDA x : ~SanitizerHolds(c.attributes, x) /\ ~(c.data = TRUE /\ SanitizerIsData(x))),
                             !.removeAttributes = IF removed = Absent THEN Absent ELSE SelectSeq(removed, LAMBDA x : SanitizerHolds(c.attributes, x))]
        ELSE [element EXCEPT !.attributes = Except(Except(own, removed), c.removeAttributes), !.removeAttributes = IF own # Absent THEN Absent ELSE Except(removed, c.removeAttributes)]
      at == SanitizerElementAt(c, name)
      others == SelectSeq(SanitizerListOf(c.elements), LAMBDA x : SanitizerKey(x) # name)
      isLocal == element.attributes # Absent \/ SanitizerListOf(element.removeAttributes) # <<>>
  IN IF c.elements = Absent THEN IF isLocal THEN [c |-> c, isChanged |-> FALSE] ELSE LET freed == SanitizerDropName(dropped.c, "removeElements", name) IN [c |-> freed.c, isChanged |-> dropped.isChanged \/ freed.isChanged]
     ELSE IF at # 0 /\ (IF at = 0 THEN FALSE ELSE c.elements[at] = fitted) THEN dropped ELSE [c |-> [dropped.c EXCEPT !.elements = Append(others, fitted)], isChanged |-> TRUE]
SanitizerReplaceElement(c, name) ==
  LET allowed == IF SanitizerElementAt(c, name) = 0 THEN [c |-> c, isChanged |-> FALSE] ELSE [c |-> [c EXCEPT !.elements = SelectSeq(@, LAMBDA x : SanitizerKey(x) # name)], isChanged |-> TRUE]
      freed == IF c.removeElements = Absent THEN [c |-> allowed.c, isChanged |-> FALSE] ELSE SanitizerDropName(allowed.c, "removeElements", name)
      isChanged == allowed.isChanged \/ freed.isChanged
  IN IF name \in SanitizerFixed THEN [c |-> c, isChanged |-> FALSE] ELSE IF SanitizerHolds(c.replaced, name) THEN [c |-> freed.c, isChanged |-> isChanged]
     ELSE [c |-> [freed.c EXCEPT !.replaced = Append(SanitizerListOf(@), name)], isChanged |-> TRUE]
SanitizerAllowAttribute(c, name) ==
  IF c.attributes = Absent THEN SanitizerDropName(c, "removeAttributes", name)
  ELSE IF (c.data = TRUE /\ SanitizerIsData(name)) \/ SanitizerHolds(c.attributes, name) THEN [c |-> c, isChanged |-> FALSE]
  ELSE LET Drop(element) == [element EXCEPT !.attributes = IF @ = Absent THEN @ ELSE SanitizerWithout(@, name)]
       IN [c |-> [c EXCEPT !.elements = IF @ = Absent THEN @ ELSE [i \in DOMAIN @ |-> Drop(@[i])], !.attributes = Append(@, name)], isChanged |-> TRUE]
SanitizerAllowData(c, isAllowed) ==
  LET Bare(list) == IF list = Absent THEN Absent ELSE SelectSeq(list, LAMBDA x : ~SanitizerIsData(x))
      cleaned == [c EXCEPT !.elements = IF @ = Absent THEN @ ELSE [i \in DOMAIN @ |-> [@[i] EXCEPT !.attributes = Bare(@)]], !.attributes = Bare(@)]
  IN IF c.attributes = Absent THEN [c |-> c, isChanged |-> FALSE] ELSE IF c.data = isAllowed THEN [c |-> c, isChanged |-> FALSE] ELSE [c |-> [(IF isAllowed THEN cleaned ELSE c) EXCEPT !.data = isAllowed], isChanged |-> TRUE]
SanitizerAllowTarget(c, target) ==
  IF c.targets = Absent THEN SanitizerDropName(c, "removeTargets", target)
  ELSE IF SanitizerHolds(c.targets, target) THEN [c |-> c, isChanged |-> FALSE] ELSE [c |-> [c EXCEPT !.targets = Append(@, target)], isChanged |-> TRUE]
SanitizerRemoveTarget(c, target) ==
  IF c.targets # Absent THEN SanitizerDropName(c, "targets", target)
  ELSE IF SanitizerHolds(c.removeTargets, target) THEN [c |-> c, isChanged |-> FALSE] ELSE [c |-> [c EXCEPT !.removeTargets = Append(@, target)], isChanged |-> TRUE]

\* The Sanitizer interface.
SanitizerConfigured(v, isPermissive) == IF SanitizerIsRecord(v) THEN SanitizerCanonical(v, isPermissive) ELSE SanitizerDefault
Sanitizer_new(s, this, a) ==
  LET config == SanitizerConfigured(a[1], TRUE) IN IF SanitizerIsValid(config) THEN Ok(SetSlots(s, this, [config |-> config]), this) ELSE ThrowTypeError(s)
SanitizerChange(s, this, r) == Ok(SetSlots(s, this, [config |-> r.c]), Bool(r.isChanged))
SanitizerOf(s, this) == O(s, this).slots.config
Sanitizer_allowElement(s, this, a) == SanitizerChange(s, this, SanitizerAllowElement(SanitizerOf(s, this), SanitizerElement(a[1])))
Sanitizer_removeElement(s, this, a) == SanitizerChange(s, this, SanitizerRemoveElement(SanitizerOf(s, this), SanitizerName(a[1], WebHtmlNamespace)))
Sanitizer_replaceElementWithChildren(s, this, a) == SanitizerChange(s, this, SanitizerReplaceElement(SanitizerOf(s, this), SanitizerName(a[1], WebHtmlNamespace)))
Sanitizer_allowProcessingInstruction(s, this, a) == SanitizerChange(s, this, SanitizerAllowTarget(SanitizerOf(s, this), SanitizerTarget(a[1])))
Sanitizer_removeProcessingInstruction(s, this, a) == SanitizerChange(s, this, SanitizerRemoveTarget(SanitizerOf(s, this), SanitizerTarget(a[1])))
Sanitizer_allowAttribute(s, this, a) == SanitizerChange(s, this, SanitizerAllowAttribute(SanitizerOf(s, this), SanitizerName(a[1], Null)))
Sanitizer_removeAttribute(s, this, a) == SanitizerChange(s, this, SanitizerRemoveAttribute(SanitizerOf(s, this), SanitizerName(a[1], Null)))
SanitizerFlag(s, this, key, v) ==
  LET c == SanitizerOf(s, this) IN SanitizerChange(s, this, [c |-> [c EXCEPT ![key] = v = True], isChanged |-> c[key] # (v = True)])
Sanitizer_setComments(s, this, a) == SanitizerFlag(s, this, "comments", a[1])
Sanitizer_setJavascriptURLs(s, this, a) == SanitizerFlag(s, this, "javascript", a[1])
Sanitizer_setDataAttributes(s, this, a) == SanitizerChange(s, this, SanitizerAllowData(SanitizerOf(s, this), a[1] = True))
Sanitizer_removeUnsafe(s, this, a) == SanitizerChange(s, this, SanitizerRemoveUnsafe(SanitizerOf(s, this)))
\* The order of get(): by namespace, with null first, and then by name.
SanitizerSorted(list) ==
  LET Key(x) == (IF x.ns = Null THEN <<0>> ELSE <<1>> \o x.ns.value \o <<0>>) \o x.name
      keys == [i \in DOMAIN list |-> Key(list[i])]
      sorted == SortCodeUnits(Range(keys))
  IN [i \in DOMAIN sorted |-> list[CHOOSE k \in DOMAIN keys : keys[k] = sorted[i]]]
\* An object with these entries, whose values that are lists become arrays of objects.
SanitizerMade(s, entries) ==
  LET Step(acc, entry) == LET v == IF entry[2].k = "list" THEN SanitizerArray(acc.s, entry[2].list) ELSE [s |-> acc.s, v |-> entry[2].v] IN [s |-> v.s, props |-> Append(acc.props, <<Str(entry[1]), v.v>>)]
      made == WebFold(Step, [s |-> s, props |-> <<>>], entries)
      o == OrdinaryObjectCreate(made.s, Intrinsic(made.s, "ObjectPrototype"))
  IN [s |-> SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), made.props)), v |-> Val(o)]
SanitizerArray(s, list) ==
  LET Step(acc, entries) == LET made == SanitizerMade(acc.s, entries) IN [s |-> made.s, vs |-> Append(acc.vs, made.v)]
      items == WebFold(Step, [s |-> s, vs |-> <<>>], list)
      array == CreateArrayFromList(items.s, items.vs)
  IN [s |-> array.s, v |-> Val(array)]
SanitizerNameEntries(x) == <<<<N("name"), [k |-> "value", v |-> Str(x.name)]>>, <<N("namespace"), [k |-> "value", v |-> x.ns]>>>>
SanitizerNameList(key, list) == IF list = Absent THEN <<>> ELSE LET sorted == SanitizerSorted(list) IN <<<<key, [k |-> "list", list |-> [i \in DOMAIN sorted |-> SanitizerNameEntries(sorted[i])]]>>>>
SanitizerElementEntries(x) ==
  SanitizerNameEntries(x) \o SanitizerNameList(N("attributes"), x.attributes) \o SanitizerNameList(N("removeAttributes"), x.removeAttributes)
SanitizerTargetList(key, list) ==
  IF list = Absent THEN <<>> ELSE
  LET sorted == SortCodeUnits({list[i].target : i \in DOMAIN list}) IN <<<<key, [k |-> "list", list |-> [i \in DOMAIN sorted |-> <<<<N("target"), [k |-> "value", v |-> Str(sorted[i])]>>>>]]>>>>
Sanitizer_get(s, this, a) ==
  LET c == SanitizerOf(s, this)
      elements == SanitizerSorted(SanitizerListOf(c.elements))
      Flag(key, v) == IF v = Absent THEN <<>> ELSE <<<<key, [k |-> "value", v |-> Bool(v)]>>>>
      made == SanitizerMade(s, SanitizerNameList(N("attributes"), c.attributes) \o Flag(N("comments"), c.comments) \o Flag(N("dataAttributes"), c.data)
        \o (IF c.elements = Absent THEN <<>> ELSE <<<<N("elements"), [k |-> "list", list |-> [i \in DOMAIN elements |-> SanitizerElementEntries(elements[i])]]>>>>)
        \o Flag(N("javascriptURLs"), c.javascript) \o SanitizerTargetList(N("processingInstructions"), c.targets) \o SanitizerNameList(N("removeAttributes"), c.removeAttributes)
        \o SanitizerNameList(N("removeElements"), c.removeElements) \o SanitizerTargetList(N("removeProcessingInstructions"), c.removeTargets) \o SanitizerNameList(N("replaceWithChildrenElements"), c.replaced))
  IN Ok(made.s, made.v)

\* What a configuration does to parsed nodes. HTML does it as the parser makes each node, which in a parser's own document
\* nothing can tell from doing it once the parser is done.
SanitizerIsScriptUrl(value) == LET url == WebParseUrl(value, Empty) IN IF url.ok THEN url.url.scheme = N("javascript") ELSE FALSE
SanitizerNavigates(element, attr) ==
  \/ element.ns = WebHtmlNamespace /\ attr.ns = Null /\ <<element.name, attr.local>> \in {<<N("a"), N("href")>>, <<N("area"), N("href")>>, <<N("form"), N("action")>>, <<N("input"), N("formaction")>>, <<N("button"), N("formaction")>>}
  \/ element.ns \in {SanitizerSvg, SanitizerMath} /\ attr.local = N("href") /\ attr.ns \in {Null, HtmlXlink} /\ (element.ns = SanitizerMath \/ element.name = N("a"))
SanitizerAllows(c, element, attr) ==
  LET name == [name |-> attr.local, ns |-> attr.ns]
      at == SanitizerElementAt(c, element)
      own == IF at = 0 THEN Absent ELSE c.elements[at].attributes
      removed == IF at = 0 THEN Absent ELSE c.elements[at].removeAttributes
      isListed == IF c.attributes # Absent THEN SanitizerHolds(c.attributes, name) \/ SanitizerHolds(own, name) \/ (SanitizerIsData(name) /\ c.data = TRUE)
                  ELSE (own = Absent \/ SanitizerHolds(own, name)) /\ ~SanitizerHolds(c.removeAttributes, name)
      isAnimating == element.ns = SanitizerSvg /\ element.name \in {N("animate"), N("animateTransform"), N("set")} /\ attr.ns = Null /\ attr.local = N("attributeName") /\ attr.value \in {N("href"), N("xlink:href")}
  IN ~SanitizerHolds(removed, name) /\ isListed /\ (c.javascript \/ ~((SanitizerNavigates(element, attr) /\ SanitizerIsScriptUrl(attr.value)) \/ isAnimating))
\* Drops the reactions of the elements that a configuration removes, which the parser wouldn't have made.
SanitizerDrop(s, node) == WebFold(LAMBDA acc, x : IF WebQueueOf(acc, x) = <<>> THEN acc ELSE SetSlots(acc, x, [queue |-> <<>>]), s, WebInclusiveDescendants(s, node))
SanitizerFilterEach(s, nodes, c) == WebFold(LAMBDA acc, node : SanitizerFilter(acc, node, c), s, nodes)
SanitizerFilter(s, node, c) ==
  LET slots == O(s, node).slots
      name == [name |-> slots.local, ns |-> slots.ns]
      parent == slots.parent
      isKept == IF c.elements # Absent THEN SanitizerElementAt(c, name) # 0 ELSE ~SanitizerHolds(c.removeElements, name)
      bare == SetSlots(s, node, [attrs |-> SelectSeq(slots.attrs, LAMBDA attr : SanitizerAllows(c, name, attr))])
      shadow == WebShadowOf(s, node)
      content == IF WebIsHtml(s, node, {N("template")}) THEN WebChildren(s, slots.content) ELSE <<>>
      inner == SanitizerFilterEach(bare, WebChildren(s, node) \o content \o (IF shadow = Null THEN <<>> ELSE WebChildren(s, shadow)), c)
      lifted == WebFold(LAMBDA acc, child : WebInsert(WebRemoveQuietly(acc, child), child, parent, node), inner, WebChildren(inner, node))
  IN CASE WebIs(s, node, "Element") -> IF SanitizerHolds(c.replaced, name) THEN WebRemoveQuietly(lifted, node) ELSE IF isKept THEN inner ELSE WebRemoveQuietly(SanitizerDrop(s, node), node)
       [] WebIs(s, node, "Comment") -> IF c.comments THEN s ELSE WebRemoveQuietly(s, node)
       [] WebIs(s, node, "ProcessingInstruction") ->
            LET target == [target |-> slots.piTarget] IN IF (IF c.targets # Absent THEN SanitizerHolds(c.targets, target) ELSE ~SanitizerHolds(c.removeTargets, target)) THEN s ELSE WebRemoveQuietly(s, node)
       [] OTHER -> s
\* The configuration that options give, or Absent for none, as a completion.
SanitizerFrom(s, options, isSafe) ==
  LET given == IF "sanitizer" \in DOMAIN options THEN options["sanitizer"] ELSE Absent
      config == IF given = Absent THEN SanitizerDefault ELSE IF SanitizerIsRecord(given) THEN SanitizerCanonical(given, ~isSafe) ELSE IF IsObject(given) THEN SanitizerOf(s, given) ELSE SanitizerDefault
  IN IF given = Absent /\ ~isSafe THEN Ok(s, Absent) ELSE IF ~SanitizerIsValid(config) THEN ThrowTypeError(s) ELSE Ok(s, IF isSafe THEN SanitizerRemoveUnsafe(config).c ELSE config)

\* Parses HTML for insertion into a target, as a completion whose value is a fragment, or Null for none.
SanitizerParse(s, target, html, options, isSafe) ==
  LET context == IF WebIs(s, target, "Element") THEN target ELSE WebLink(s, target, "host")
      slots == O(s, context).slots
      config == SanitizerFrom(s, options, isSafe)
      parsed == HtmlParseFragment(config.s, target, HtmlMarkup(html), TRUE)
      filtered == IF Val(config) = Absent THEN parsed.s ELSE SanitizerFilterEach(parsed.s, WebChildren(parsed.s, parsed.v), Val(config))
      runs == IF "runScripts" \in DOMAIN options THEN options["runScripts"] = True ELSE FALSE
      scripts == SelectSeq(WebInclusiveDescendants(filtered, parsed.v), LAMBDA x : WebIsHtml(filtered, x, {N("script")}))
  IN CASE isSafe /\ slots.local = N("script") /\ slots.ns \in {WebHtmlNamespace, SanitizerSvg} -> Ok(s, Null)
       [] IsAbrupt(config) -> config
       [] OTHER -> Ok(IF runs THEN HtmlUnstart(filtered, scripts) ELSE filtered, parsed.v)
SanitizerHome(s, node) == IF WebIsHtml(s, node, {N("template")}) THEN O(s, node).slots.content ELSE node
SanitizerSet(s, target, a, isSafe) ==
  LET fragment == SanitizerParse(s, target, a[1], a[2], isSafe) IN
  IF IsAbrupt(fragment) THEN fragment ELSE Ok(IF Val(fragment) = Null THEN s ELSE WebReplaceAll(fragment.s, Val(fragment), target), Undefined)
SanitizerPlace(s, parent, child, a, isSafe) ==
  LET fragment == SanitizerParse(s, parent, a[1], a[2], isSafe) IN
  IF WebIsHtml(s, parent, {N("html")}) THEN WebThrow(s, "HierarchyRequestError") ELSE IF IsAbrupt(fragment) THEN fragment
  ELSE IF Val(fragment) = Null THEN Ok(s, Undefined) ELSE WebDone(WebPreInsert(fragment.s, Val(fragment), parent, child))
\* Runs an insertion beside a node, whose parent has to be fit for one.
SanitizerBeside(s, this, r) ==
  LET parent == O(s, this).slots.parent
      isFit == IF WebIs(s, parent, "Element") THEN ~WebIsHtml(s, parent, {N("template")}) ELSE WebIs(s, parent, "DocumentFragment") /\ WebLink(s, parent, "host") # Null
  IN IF parent = Null THEN Ok(s, Undefined) ELSE IF isFit THEN r ELSE WebThrow(s, "HierarchyRequestError")
SanitizerReplace(s, this, a, isSafe) ==
  LET parent == O(s, this).slots.parent
      fragment == SanitizerParse(s, parent, a[1], a[2], isSafe)
  IN IF WebIsHtml(s, parent, {N("html")}) THEN WebThrow(s, "HierarchyRequestError") ELSE IF IsAbrupt(fragment) THEN fragment
     ELSE IF Val(fragment) = Null THEN Ok(s, Undefined) ELSE WebDone(Node_replaceChild(fragment.s, parent, <<Val(fragment), this>>))
SanitizerFirst(s, target) == O(s, target).slots.first
Element_setHTML(s, this, a) == SanitizerSet(s, SanitizerHome(s, this), a, TRUE)
Element_appendHTML(s, this, a) == SanitizerPlace(s, SanitizerHome(s, this), Null, a, TRUE)
Element_prependHTML(s, this, a) == SanitizerPlace(s, SanitizerHome(s, this), SanitizerFirst(s, SanitizerHome(s, this)), a, TRUE)
Element_setHTMLUnsafe(s, this, a) == SanitizerSet(s, SanitizerHome(s, this), a, FALSE)
Element_appendHTMLUnsafe(s, this, a) == SanitizerPlace(s, SanitizerHome(s, this), Null, a, FALSE)
Element_prependHTMLUnsafe(s, this, a) == SanitizerPlace(s, SanitizerHome(s, this), SanitizerFirst(s, SanitizerHome(s, this)), a, FALSE)
ShadowRoot_setHTML(s, this, a) == SanitizerSet(s, this, a, TRUE)
ShadowRoot_appendHTML(s, this, a) == SanitizerPlace(s, this, Null, a, TRUE)
ShadowRoot_prependHTML(s, this, a) == SanitizerPlace(s, this, SanitizerFirst(s, this), a, TRUE)
ShadowRoot_setHTMLUnsafe(s, this, a) == SanitizerSet(s, this, a, FALSE)
ShadowRoot_appendHTMLUnsafe(s, this, a) == SanitizerPlace(s, this, Null, a, FALSE)
ShadowRoot_prependHTMLUnsafe(s, this, a) == SanitizerPlace(s, this, SanitizerFirst(s, this), a, FALSE)
NonDocumentTypeChildNode_beforeHTML(s, this, a) == SanitizerBeside(s, this, SanitizerPlace(s, O(s, this).slots.parent, this, a, TRUE))
NonDocumentTypeChildNode_afterHTML(s, this, a) == SanitizerBeside(s, this, SanitizerPlace(s, O(s, this).slots.parent, O(s, this).slots.next, a, TRUE))
NonDocumentTypeChildNode_replaceWithHTML(s, this, a) == SanitizerBeside(s, this, SanitizerReplace(s, this, a, TRUE))
NonDocumentTypeChildNode_beforeHTMLUnsafe(s, this, a) == SanitizerBeside(s, this, SanitizerPlace(s, O(s, this).slots.parent, this, a, FALSE))
NonDocumentTypeChildNode_afterHTMLUnsafe(s, this, a) == SanitizerBeside(s, this, SanitizerPlace(s, O(s, this).slots.parent, O(s, this).slots.next, a, FALSE))
NonDocumentTypeChildNode_replaceWithHTMLUnsafe(s, this, a) == SanitizerBeside(s, this, SanitizerReplace(s, this, a, FALSE))
SanitizerDocument(s, a, isSafe) ==
  LET doc == WebNewDocument(s, "Document", "html", N("text/html"), N("about:blank"))
      config == SanitizerFrom(s, a[2], isSafe)
      parsed == HtmlParse([HtmlNewParser(doc.s, doc.v, HtmlMarkup(a[1])) EXCEPT !.hasShadows = TRUE])
  IN IF IsAbrupt(config) THEN config ELSE Ok(IF Val(config) = Absent THEN parsed.s ELSE SanitizerFilterEach(parsed.s, WebChildren(parsed.s, doc.v), Val(config)), doc.v)
Document_parseHTML(s, this, a) == SanitizerDocument(s, a, TRUE)
Document_parseHTMLUnsafe(s, this, a) == SanitizerDocument(s, a, FALSE)
SanitizerHtml(s, this, a) ==
  Ok(s, Str(HtmlSerializeWith(s, this, [isSerializable |-> a[1]["serializableShadowRoots"] = True, roots |-> IF "shadowRoots" \in DOMAIN a[1] THEN Range(a[1]["shadowRoots"]) ELSE {}])))
Element_getHTML(s, this, a) == SanitizerHtml(s, this, a)
ShadowRoot_getHTML(s, this, a) == SanitizerHtml(s, this, a)
