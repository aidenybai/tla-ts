\* Collections (DOM §4.2.10), whose slots hold their root and filter, attribute maps and token lists.
WebHasClasses(s, element, classes) == LET i == WebAttrAt(s, element, Null, N("class")) IN i # 0 /\ WebHoldsClasses(s, element, O(s, element).slots.attrs[i].value, classes)
WebHoldsClasses(s, element, units, classes) ==
  LET Fold(x) == IF WebMode(s, O(s, element).slots.doc) = "quirks" THEN WebLower(x) ELSE x
  IN {Fold(classes[j]) : j \in DOMAIN classes} \subseteq Range(WebTokens(Fold(units)))
WebMatches(s, node, filter) ==
  LET slots == O(s, node).slots IN
  /\ WebIs(s, node, "Element")
  /\ CASE filter.kind = "all" -> TRUE
       [] filter.kind = "allNamed" -> filter.name \in Range(AllNames(s, node))
       [] filter.kind = "tag" -> slots.name = IF filter.isHtml /\ slots.ns = WebHtmlNamespace THEN WebLower(filter.name) ELSE filter.name
       [] filter.kind = "tagNS" -> (filter.ns = SV("*") \/ slots.ns = filter.ns) /\ (filter.local = N("*") \/ slots.local = filter.local)
       [] filter.kind = "html" -> WebIsHtml(s, node, filter.names) /\ (filter.attribute = <<>> \/ WebAttrAt(s, node, Null, filter.attribute) # 0)
       [] filter.kind = "named" -> WebIsNamed(s, node, filter.name)
       [] filter.kind = "window" -> WebIsWindowNamed(s, node, filter.name)
       [] filter.kind = "name" -> slots.ns = WebHtmlNamespace /\ WebAttrAt(s, node, Null, N("name")) # 0 /\ WebAttrOf(s, node, N("name")) = filter.name
       [] filter.kind = "class" -> filter.classes # <<>> /\ WebHasClasses(s, node, filter.classes)
WebDescendants(s, root) == Tail(WebInclusiveDescendants(s, root))
WebNodes(s, this) ==
  LET slots == O(s, this).slots
      filter == slots.filter
  IN CASE filter.kind = "static" -> filter.nodes
       [] filter.kind = "children" -> WebChildren(s, slots.root)
       [] filter.kind \in {"controls", "fieldset", "formNamed", "labels", "options", "selected"} -> WebFormNodes(s, slots.root, filter)
       [] filter.kind \in {"tableRows", "childrenNamed"} -> WebTableNodes(s, slots.root, filter)
       [] filter.kind = "elements" -> WebElementChildren(s, slots.root)
       [] OTHER -> SelectSeq(WebDescendants(s, slots.root), LAMBDA node : WebMatches(s, node, filter))
WebCollection(s, name, root, filter) == LET made == WebAlloc(s, name, [root |-> root, filter |-> filter]) IN Ok(made.s, made.v)

NodeList_count(s, this) == Len(WebNodes(s, this))
NodeList_at(s, this, i) == Ok(s, WebNodes(s, this)[i + 1])
NodeList_get_length(s, this) == Ok(s, IntV(NodeList_count(s, this)))
NodeList_item(s, this, a) == WebItemOr(s, this, a[1])
Node_get_childNodes(s, this) == WebSame(s, this, "childNodes", "NodeList", [root |-> this, filter |-> [kind |-> "children"]])

HTMLCollection_count(s, this) == Len(WebNodes(s, this))
HTMLCollection_at(s, this, i) == Ok(s, WebNodes(s, this)[i + 1])
HTMLCollection_get_length(s, this) == Ok(s, IntV(HTMLCollection_count(s, this)))
HTMLCollection_item(s, this, a) == WebItemOr(s, this, a[1])
WebAttrOf(s, element, local) == LET i == WebAttrAt(s, element, Null, local) IN IF i = 0 THEN <<>> ELSE O(s, element).slots.attrs[i].value
WebElementNames(s, element) ==
  LET id == WebAttrOf(s, element, N("id"))
      name == IF O(s, element).slots.ns = WebHtmlNamespace THEN WebAttrOf(s, element, N("name")) ELSE <<>>
  IN SelectSeq(<<id, name>>, LAMBDA x : x # <<>>)
WebDistinct(list, acc) ==
  IF list = <<>> THEN acc ELSE WebDistinct(Tail(list), IF Head(list) \in Range(acc) THEN acc ELSE Append(acc, Head(list)))
HTMLCollection_names(s, this) == WebDistinct(ConcatMap(WebNodes(s, this), LAMBDA element : WebElementNames(s, element)), <<>>)
HTMLCollection_named(s, this, name) ==
  LET found == SelectSeq(WebNodes(s, this), LAMBDA element : name \in Range(WebElementNames(s, element))) IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
HTMLCollection_namedItem(s, this, a) == HTMLCollection_named(s, this, a[1].value)
\* The document's elements (HTML §2.6.2.1). JS.tla has one object with an [[IsHTMLDDA]] slot, which the first document that asks gets.
AllNamed == {N("a"), N("button"), N("embed"), N("form"), N("frame"), N("frameset"), N("iframe"), N("img"), N("input"), N("map"), N("meta"), N("object"), N("select"), N("textarea")}
AllNames(s, element) == LET name == IF WebIsHtml(s, element, AllNamed) THEN WebAttrOf(s, element, N("name")) ELSE <<>> IN SelectSeq(<<WebAttrOf(s, element, N("id")), name>>, LAMBDA x : x # <<>>)
Document_get_all(s, this) ==
  LET all == Obj(IntrinsicIndex["IsHTMLDDA"])
      own == O(s, Intrinsic(s, "WebOwnHTMLAllCollection"))
      slots == [iface |-> "HTMLAllCollection", root |-> this, filter |-> [kind |-> "all"]] @@ (IF s.realmId = 1 THEN <<>> ELSE [realm |-> s.realmId])
      made == [MakeObject(Intrinsic(s, "WebHTMLAllCollectionPrototype"), "exotic", slots) EXCEPT !.props = own.props, !.keys = own.keys]
      now == O(s, all).slots
  IN IF "root" \notin DOMAIN now THEN Ok(SetO(s, all, made), all) ELSE IF now.root = this THEN Ok(s, all) ELSE WebStopWhere("document.all of a second document")
HTMLAllCollection_count(s, this) == Len(WebNodes(s, this))
HTMLAllCollection_at(s, this, i) == Ok(s, WebNodes(s, this)[i + 1])
HTMLAllCollection_get_length(s, this) == Ok(s, IntV(HTMLAllCollection_count(s, this)))
HTMLAllCollection_names(s, this) == WebDistinct(ConcatMap(WebNodes(s, this), LAMBDA element : AllNames(s, element)), <<>>)
HTMLAllCollection_named(s, this, name) ==
  LET found == SelectSeq(WebNodes(s, this), LAMBDA element : name \in Range(AllNames(s, element)))
  IN IF name = <<>> \/ found = <<>> THEN Ok(s, Null) ELSE IF Len(found) = 1 THEN Ok(s, found[1]) ELSE WebCollection(s, "HTMLCollection", O(s, this).slots.root, [kind |-> "allNamed", name |-> name])
AllFound(s, this, text) ==
  LET index == StrToNum(text.value) IN IF ~IsArrayIndex(text) THEN HTMLAllCollection_named(s, this, text.value) ELSE IF index.k # "int" THEN Ok(s, Null) ELSE WebItemOr(s, this, [value |-> index])
AllCalled(s, this, args) ==
  LET text == ToStr(s, args[1]) IN
  IF args = <<>> THEN Ok(s, Null) ELSE IF args[1] = Undefined THEN Ok(s, Null) ELSE IF IsAbrupt(text) THEN text ELSE AllFound(text.s, this, Val(text))
HTMLAllCollection_namedItem(s, this, a) == HTMLAllCollection_named(s, this, a[1].value)
HTMLAllCollection_item(s, this, a) == IF a[1] = Absent THEN Ok(s, Null) ELSE AllFound(s, this, a[1])
ParentNode_get_children(s, this) == WebSame(s, this, "children", "HTMLCollection", [root |-> this, filter |-> [kind |-> "elements"]])

WebMode(s, doc) == O(s, doc).slots.mode
WebByTag(s, root, name) ==
  WebCollection(s, "HTMLCollection", root, IF name = N("*") THEN [kind |-> "all"] ELSE [kind |-> "tag", name |-> name, isHtml |-> WebIsHtmlDocument(s, O(s, root).slots.doc)])
WebByTagNS(s, root, ns, local) == WebCollection(s, "HTMLCollection", root, [kind |-> "tagNS", ns |-> WebNamespace(ns), local |-> local])
WebByClass(s, root, names) == WebCollection(s, "HTMLCollection", root, [kind |-> "class", classes |-> WebTokens(names)])
Document_getElementsByTagName(s, this, a) == WebByTag(s, this, a[1].value)
Document_getElementsByTagNameNS(s, this, a) == WebByTagNS(s, this, a[1], a[2].value)
Document_getElementsByClassName(s, this, a) == WebByClass(s, this, a[1].value)
Element_getElementsByTagName(s, this, a) == WebByTag(s, this, a[1].value)
Element_getElementsByTagNameNS(s, this, a) == WebByTagNS(s, this, a[1], a[2].value)
Element_getElementsByClassName(s, this, a) == WebByClass(s, this, a[1].value)
NonElementParentNode_getElementById(s, this, a) ==
  LET found == SelectSeq(WebDescendants(s, this), LAMBDA node : WebIs(s, node, "Element") /\ a[1] # EmptyStr /\ WebAttrOf(s, node, N("id")) = a[1].value)
  IN Ok(s, IF found = <<>> THEN Null ELSE found[1])

\* Attribute maps (§4.9.1).
Element_get_attributes(s, this) == WebSame(s, this, "attributes", "NamedNodeMap", [element |-> this])
WebMapped(s, this) == O(s, this).slots.element
NamedNodeMap_count(s, this) == Len(O(s, WebMapped(s, this)).slots.attrs)
NamedNodeMap_at(s, this, i) == WebAttrNode(s, WebMapped(s, this), i + 1)
NamedNodeMap_names(s, this) ==
  LET element == WebMapped(s, this)
      attrs == O(s, element).slots.attrs
      names == WebDistinct([i \in DOMAIN attrs |-> attrs[i].name], <<>>)
  IN SelectSeq(names, LAMBDA name : WebAttrName(s, element, name) = name)
NamedNodeMap_named(s, this, name) == Element_getAttributeNode(s, WebMapped(s, this), <<Str(name)>>)
NamedNodeMap_get_length(s, this) == Ok(s, IntV(NamedNodeMap_count(s, this)))
NamedNodeMap_item(s, this, a) == WebItemOr(s, this, a[1])
NamedNodeMap_getNamedItem(s, this, a) == Element_getAttributeNode(s, WebMapped(s, this), a)
NamedNodeMap_getNamedItemNS(s, this, a) == Element_getAttributeNodeNS(s, WebMapped(s, this), a)
NamedNodeMap_setNamedItem(s, this, a) == WebSetAttrNode(s, WebMapped(s, this), a[1])
NamedNodeMap_setNamedItemNS(s, this, a) == WebSetAttrNode(s, WebMapped(s, this), a[1])
WebTakeAttr(s, element, i) ==
  IF i = 0 THEN WebThrow(s, "NotFoundError") ELSE LET node == WebAttrNode(s, element, i) IN Ok(WebRemoveAttr(node.s, element, i), Val(node))
NamedNodeMap_removeNamedItem(s, this, a) == LET element == WebMapped(s, this) IN WebTakeAttr(s, element, WebAttrNamed(s, element, a[1].value))
NamedNodeMap_removeNamedItemNS(s, this, a) ==
  LET element == WebMapped(s, this) IN WebTakeAttr(s, element, WebAttrAt(s, element, WebNamespace(a[1]), a[2].value))
\* Sets an attribute, and returns the one it replaces or Null.
WebSetAttrNode(s, element, node) ==
  LET attr == O(s, node).slots
      got == TrustValue(s, element, attr.ns, attr.local, Str(WebAttrValue(s, node)))
  IN IF IsAbrupt(got) THEN got ELSE WebPlaceAttrNode(got.s, element, node, Val(got).value)
WebPlaceAttrNode(s, element, node, value) ==
  LET slots == O(s, node).slots
      i == WebAttrAt(s, element, slots.ns, slots.local)
      attr == [ns |-> slots.ns, prefix |-> slots.prefix, local |-> slots.local, name |-> slots.name, value |-> value, node |-> node]
      Own(state) == SetSlots(state, node, [element |-> element, doc |-> O(state, element).slots.doc])
  IN CASE slots.element \notin {Null, element} -> WebThrow(s, "InUseAttributeError")
       [] slots.element = element -> Ok(s, node)
       [] i = 0 -> Ok(WebAppendAttr(Own(s), element, attr), Null)
       [] OTHER ->
            LET old == WebAttrNode(s, element, i)
                attrs == O(old.s, element).slots.attrs
                s1 == SetSlots(Own(old.s), element, [attrs |-> [attrs EXCEPT ![i] = attr]])
                s2 == SetSlots(s1, Val(old), [element |-> Null, value |-> attrs[i].value])
            IN Ok(WebAttrChanged(s2, element, attrs[i], attrs[i].value, Str(attr.value)), Val(old))
Element_setAttributeNode(s, this, a) == WebSetAttrNode(s, this, a[1])
Element_setAttributeNodeNS(s, this, a) == WebSetAttrNode(s, this, a[1])

\* The ordered set parser and serializer (§1.2).
WebTokens(units) == WebDistinct(WebSplit(units, 1, 1, <<>>), <<>>)
WebSplit(units, start, i, acc) ==
  LET Ended == IF i > start THEN Append(acc, SubSeq(units, start, i - 1)) ELSE acc IN
  IF i > Len(units) THEN Ended ELSE IF units[i] \in WebSpaces THEN WebSplit(units, i + 1, i + 1, Ended) ELSE WebSplit(units, start, i + 1, acc)
WebJoined(tokens) == IF tokens = <<>> THEN <<>> ELSE tokens[1] \o ConcatMap(Tail(tokens), LAMBDA token : <<32>> \o token)

\* Token lists (§7.1), whose slots hold their element and attribute's name.
Element_get_part(s, this) == WebSame(s, this, "part", "DOMTokenList", [element |-> this, local |-> N("part")])
Element_get_classList(s, this) == WebSame(s, this, "classList", "DOMTokenList", [element |-> this, local |-> N("class")])
WebListText(s, this) == LET slots == O(s, this).slots IN WebAttrOf(s, slots.element, slots.local)
WebListTokens(s, this) == WebTokens(WebListText(s, this))
WebSetTokens(s, this, tokens) ==
  LET slots == O(s, this).slots IN
  IF tokens = <<>> /\ WebAttrAt(s, slots.element, Null, slots.local) = 0 THEN s ELSE WebPutAttr(s, slots.element, Null, Null, slots.local, WebJoined(tokens))
WebTokenError(tokens) ==
  LET bad == {i \in DOMAIN tokens : tokens[i] = EmptyStr \/ ~WebHasNone(tokens[i].value, WebSpaces)}
      first == CHOOSE i \in bad : \A j \in bad : i <= j
  IN IF bad = {} THEN "" ELSE IF tokens[first] = EmptyStr THEN "SyntaxError" ELSE "InvalidCharacterError"
DOMTokenList_count(s, this) == Len(WebListTokens(s, this))
DOMTokenList_at(s, this, i) == Ok(s, Str(WebListTokens(s, this)[i + 1]))
DOMTokenList_get_length(s, this) == Ok(s, IntV(DOMTokenList_count(s, this)))
DOMTokenList_item(s, this, a) == WebItemOr(s, this, a[1])
DOMTokenList_contains(s, this, a) == Ok(s, Bool(a[1].value \in Range(WebListTokens(s, this))))
DOMTokenList_add(s, this, a) ==
  LET error == WebTokenError(a[1]) IN
  IF error # "" THEN WebThrow(s, error)
  ELSE Ok(WebSetTokens(s, this, WebDistinct([i \in DOMAIN a[1] |-> a[1][i].value], WebListTokens(s, this))), Undefined)
WebWithout(tokens, removed) == SelectSeq(tokens, LAMBDA token : Str(token) \notin removed)
DOMTokenList_remove(s, this, a) ==
  LET error == WebTokenError(a[1]) IN
  IF error # "" THEN WebThrow(s, error) ELSE Ok(WebSetTokens(s, this, WebWithout(WebListTokens(s, this), Range(a[1]))), Undefined)
DOMTokenList_toggle(s, this, a) ==
  LET error == WebTokenError(<<a[1]>>)
      tokens == WebListTokens(s, this)
      isPresent == a[1].value \in Range(tokens)
  IN CASE error # "" -> WebThrow(s, error)
       [] isPresent /\ a[2] # True -> Ok(WebSetTokens(s, this, WebWithout(tokens, {a[1]})), False)
       [] ~isPresent /\ a[2] # False -> Ok(WebSetTokens(s, this, Append(tokens, a[1].value)), True)
       [] OTHER -> Ok(s, Bool(isPresent))
\* Replacing in an ordered set keeps the first of the two and drops the other (Infra §5.1.3).
DOMTokenList_replace(s, this, a) ==
  LET error == IF EmptyStr \in Range(a) THEN "SyntaxError" ELSE WebTokenError(a)
      tokens == WebListTokens(s, this)
      Swap(token) == IF token = a[1].value THEN a[2].value ELSE token
  IN CASE error # "" -> WebThrow(s, error)
       [] a[1].value \notin Range(tokens) -> Ok(s, False)
       [] OTHER -> Ok(WebSetTokens(s, this, WebDistinct([i \in DOMAIN tokens |-> Swap(tokens[i])], <<>>)), True)
\* The supported tokens of an element's attribute, those of HTML's lists that the model acts on, or {} where it defines none.
WebSupportedTokens(s, element, local) ==
  CASE local = N("rel") /\ WebIsHtml(s, element, {N("link")}) ->
         {N("alternate"), N("dns-prefetch"), N("expect"), N("icon"), N("manifest"), N("modulepreload"), N("next"), N("preconnect"), N("prefetch"), N("preload"), N("stylesheet")}
    [] local = N("rel") -> {N("noopener"), N("noreferrer"), N("opener")}
    [] local = N("blocking") -> {N("render")}
    [] local = N("sandbox") -> NavSandboxWords
    [] OTHER -> {}
DOMTokenList_supports(s, this, a) ==
  LET slots == O(s, this).slots
      known == WebSupportedTokens(s, slots.element, slots.local)
  IN IF known = {} THEN ThrowTypeError(s) ELSE Ok(s, Bool(WebLower(a[1].value) \in known))
DOMTokenList_get_value(s, this) == Ok(s, Str(WebListText(s, this)))
DOMTokenList_set_value(s, this, v) ==
  LET slots == O(s, this).slots IN Ok(WebPutAttr(s, slots.element, Null, Null, slots.local, v.value), Undefined)
