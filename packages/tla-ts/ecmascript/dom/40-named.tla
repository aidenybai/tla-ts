\* The named properties of a document (HTML §3.1.5). An agent's hasNamed is TRUE once it has made an
\* element that can give one.
WebNamers == {N("embed"), N("form"), N("iframe"), N("img"), N("object")}
WebIsNamed(s, element, name) ==
  LET byName == WebAttrOf(s, element, N("name"))
      byId == WebAttrOf(s, element, N("id"))
  IN /\ name # <<>>
     /\ \/ byName = name /\ WebIsHtml(s, element, WebNamers)
        \/ byId = name /\ WebIsHtml(s, element, {N("object")})
        \/ byId = name /\ byName # <<>> /\ WebIsHtml(s, element, {N("img")})
WebNamedElements(s, doc) ==
  IF ~WebState(s).hasNamed THEN <<>> ELSE SelectSeq(WebDescendants(s, doc), LAMBDA node : WebIsHtml(s, node, WebNamers))
Document_names(s, this) ==
  WebDistinct(ConcatMap(WebNamedElements(s, this), LAMBDA element :
                SelectSeq(<<WebAttrOf(s, element, N("id")), WebAttrOf(s, element, N("name"))>>, LAMBDA name : WebIsNamed(s, element, name))), <<>>)
Document_named(s, this, name) ==
  LET found == SelectSeq(WebNamedElements(s, this), LAMBDA element : WebIsNamed(s, element, name)) IN
  LET known == SelectSeq(WebSlotOr(s, this, "namedLists", <<>>), LAMBDA one : one.name = name)
      made == WebCollection(s, "HTMLCollection", this, [kind |-> "named", name |-> name])
  IN IF Len(found) = 1 THEN Ok(s, IF WebIsHtml(s, found[1], {N("iframe")}) /\ WebFrameOf(s, found[1]) # 0 THEN WebWindowAt(s, WebFrameOf(s, found[1])) ELSE found[1])
     ELSE IF known # <<>> THEN Ok(s, known[1].list)
     ELSE Ok(SetSlots(made.s, this, [namedLists |-> Append(WebSlotOr(s, this, "namedLists", <<>>), [name |-> name, list |-> Val(made)])]), Val(made))
\* The named properties of a Window (HTML §7.2.2.3).
WebWindowNamers == {N("embed"), N("form"), N("img"), N("object")}
WebIsWindowNamed(s, element, name) ==
  /\ WebIs(s, element, "Element")
  /\ \/ WebAttrOf(s, element, N("id")) = name
     \/ WebAttrOf(s, element, N("name")) = name /\ WebIsHtml(s, element, WebWindowNamers)
\* The page of the first frame of a page's document that has a name, if its origin is the page's own.
WebFrameNamed(s, id, name) ==
  LET pages == IF name = <<>> THEN <<>> ELSE SelectSeq(WebFrames(s, WebPageAt(s, id).document), LAMBDA page : WebPageAt(s, page).name = Str(name))
  IN IF pages = <<>> THEN <<>> ELSE IF NavSameOrigin(NavOriginAt(s, pages[1]), NavOriginAt(s, id)) THEN <<pages[1]>> ELSE <<>>
WebWindowNamed(s, name) ==
  LET found == SelectSeq(WebDescendants(s, WebPage(s).document), LAMBDA element : WebIsWindowNamed(s, element, name)) IN
  IF name = <<>> THEN <<>>
  ELSE LET frames == WebFrameNamed(s, s.realmId, name)
       IN IF frames # <<>> THEN <<WebWindowAt(s, frames[1])>> ELSE found
Document_getElementsByName(s, this, a) == WebCollection(s, "NodeList", this, [kind |-> "name", name |-> a[1].value])

\* An element's data-* attributes (HTML §3.2.6.6).
WebIsLowerAlpha(c) == c >= 97 /\ c <= 122
WebIsUpperAlpha(c) == c >= 65 /\ c <= 90
WebCamel(units) ==
  IF units = <<>> THEN <<>>
  ELSE IF units[1] = 45 /\ Len(units) > 1 /\ WebIsLowerAlpha(units[2]) THEN <<units[2] - 32>> \o WebCamel(SubSeq(units, 3, Len(units)))
  ELSE <<units[1]>> \o WebCamel(Tail(units))
WebDataPairs(s, this) ==
  LET attrs == O(s, O(s, this).slots.element).slots.attrs
      data == SelectSeq(attrs, LAMBDA attr : Len(attr.name) >= 5 /\ SubSeq(attr.name, 1, 5) = N("data-") /\ \A i \in 6..Len(attr.name) : ~WebIsUpperAlpha(attr.name[i]))
  IN [i \in DOMAIN data |-> <<WebCamel(SubSeq(data[i].name, 6, Len(data[i].name))), data[i].value>>]
WebDataName(name) == N("data-") \o ConcatMap(name, LAMBDA c : IF WebIsUpperAlpha(c) THEN <<45, c + 32>> ELSE <<c>>)
DOMStringMap_names(s, this) == LET pairs == WebDataPairs(s, this) IN [i \in DOMAIN pairs |-> pairs[i][1]]
DOMStringMap_named(s, this, name) == Ok(s, Str(SelectSeq(WebDataPairs(s, this), LAMBDA pair : pair[1] = name)[1][2]))
DOMStringMap_setNamed(s, this, name, v) ==
  LET local == WebDataName(name) IN
  CASE \E i \in 1..(Len(name) - 1) : name[i] = 45 /\ WebIsLowerAlpha(name[i + 1]) -> WebThrow(s, "SyntaxError")
    [] ~WebIsAttributeName(local) -> WebThrow(s, "InvalidCharacterError")
    [] OTHER -> Ok(WebPutAttr(s, O(s, this).slots.element, Null, Null, local, v.value), Undefined)
DOMStringMap_deleteNamed(s, this, name) == Element_removeAttribute(s, O(s, this).slots.element, <<Str(WebDataName(name))>>)
HTMLOrSVGOrMathMLElement_get_dataset(s, this) == WebSame(s, this, "dataset", "DOMStringMap", [element |-> this])
