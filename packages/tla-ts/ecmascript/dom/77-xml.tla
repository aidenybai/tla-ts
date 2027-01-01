\* XML 1.0 with namespaces: a parser that doesn't validate, and the serializer of DOM Parsing §5. The parser first makes a
\* list of events from the text, and then the nodes from the events.
XmlSpace == {9, 10, 13, 32}
\* The public identifiers whose document types define HTML's character entities (HTML §14.2).
XmlKnownTypes ==
  {N("-//W3C//DTD XHTML 1.0 Transitional//EN"), N("-//W3C//DTD XHTML 1.1//EN"), N("-//W3C//DTD XHTML 1.0 Strict//EN"), N("-//W3C//DTD XHTML 1.0 Frameset//EN"), N("-//W3C//DTD XHTML Basic 1.0//EN"),
   N("-//W3C//DTD XHTML 1.1 plus MathML 2.0//EN"), N("-//W3C//DTD XHTML 1.1 plus MathML 2.0 plus SVG 1.1//EN"), N("-//W3C//DTD MathML 2.0//EN"), N("-//WAPFORUM//DTD XHTML Mobile 1.0//EN")}
XmlIsChar(c) == c \in {9, 10, 13} \/ (c >= 32 /\ c # 65534 /\ c # 65535)
XmlNewlines(units) ==
  IF \A i \in DOMAIN units : units[i] # 13 THEN units
  ELSE LET kept == SelectSeq([i \in DOMAIN units |-> <<i, units[i]>>], LAMBDA x : ~(x[2] = 10 /\ x[1] > 1 /\ (IF x[1] > 1 THEN units[x[1] - 1] = 13 ELSE FALSE)))
       IN [i \in DOMAIN kept |-> IF kept[i][2] = 13 THEN 10 ELSE kept[i][2]]
\* A parser's state: u, the text; i; open, the open elements, each [name, spaces] with the namespaces in scope as a list of
\* <<prefix, namespace>>; base, how many of them the text can't close; events; and entities, a list of <<name, text>>.
XmlStart(units, open) ==
  [u |-> XmlNewlines(WebScalars(units)), i |-> 1, open |-> open, base |-> Len(open), events |-> <<>>, entities |-> <<>>, isHtml |-> FALSE, hasRoot |-> FALSE, hasType |-> FALSE, ok |-> TRUE]
XmlBad(x) == [x EXCEPT !.ok = FALSE]
XmlEvent(x, i, event) == [x EXCEPT !.i = i, !.events = Append(@, event)]
XmlIs(x, text) == FetchAt(x.u, x.i, Len(text)) = text
XmlFind(units, sought, i) ==
  LET at == WebFirstOf(units, {sought[1]}, i) IN IF at > Len(units) THEN 0 ELSE IF FetchAt(units, at, Len(sought)) = sought THEN at ELSE XmlFind(units, sought, at + 1)
XmlRun(x) == IF ~x.ok \/ x.i > Len(x.u) THEN x ELSE XmlRun(XmlStep(x))
XmlEvents(units, open) ==
  LET start == XmlStart(units, open)
      x == XmlRun(start)
  IN IF \E i \in DOMAIN start.u : ~XmlIsChar(start.u[i]) THEN XmlBad(start) ELSE [x EXCEPT !.ok = @ /\ Len(x.open) = x.base /\ (x.base > 0 \/ x.hasRoot)]
XmlStep(x) ==
  LET isOutside == x.open = <<>>
      Until(end, from) == XmlFind(x.u, end, from)
      comment == Until(N("--"), x.i + 4)
      section == Until(N("]]>"), x.i + 9)
      next == WebFirstOf(x.u, {60}, x.i)
      raw == SubSeq(x.u, x.i, next - 1)
      text == XmlExpand(x, raw, FALSE)
      reference == XmlReference(x, raw, 1)
  IN CASE x.u[x.i] # 60 ->
            IF isOutside THEN IF \A i \in DOMAIN raw : raw[i] \in XmlSpace THEN [x EXCEPT !.i = next] ELSE XmlBad(x)
            ELSE IF XmlFind(raw, N("]]>"), 1) # 0 THEN XmlBad(x) ELSE IF reference # Absent THEN XmlInner(x, raw, reference)
            ELSE IF text = Absent THEN XmlBad(x) ELSE XmlText(x, next, text)
       [] XmlIs(x, N("<!--")) ->
            IF comment = 0 THEN XmlBad(x) ELSE IF FetchAt(x.u, comment + 2, 1) # <<62>> THEN XmlBad(x) ELSE XmlEvent(x, comment + 3, [k |-> "comment", text |-> SubSeq(x.u, x.i + 4, comment - 1)])
       [] XmlIs(x, N("<![CDATA[")) -> IF isOutside \/ section = 0 THEN XmlBad(x) ELSE XmlEvent(x, section + 3, [k |-> "section", text |-> SubSeq(x.u, x.i + 9, section - 1)])
       [] XmlIs(x, N("<?")) -> XmlInstruction(x)
       [] XmlIs(x, N("<!DOCTYPE")) -> IF ~isOutside \/ x.hasRoot \/ x.hasType THEN XmlBad(x) ELSE XmlType(x)
       [] XmlIs(x, N("</")) -> XmlClose(x)
       [] OTHER -> IF isOutside /\ x.hasRoot THEN XmlBad(x) ELSE XmlOpen(x)
\* Adds text, which joins the text before it.
XmlText(x, i, text) ==
  LET last == Len(x.events)
      isJoined == IF last = 0 THEN FALSE ELSE x.events[last].k = "text"
  IN IF isJoined THEN [x EXCEPT !.i = i, !.events[last].text = @ \o text] ELSE XmlEvent(x, i, [k |-> "text", text |-> text])
\* The first reference in a text, from i, to an entity that holds markup or references, as [at, end, name, text], or Absent.
XmlReference(x, units, i) ==
  LET at == WebFirstOf(units, {38}, i)
      end == WebFirstOf(units, {59}, at)
      name == SubSeq(units, at + 1, end - 1)
      own == SelectSeq(x.entities, LAMBDA pair : pair[1] = name)
      isFull == IF own = <<>> THEN FALSE ELSE \E k \in DOMAIN own[1][2] : own[1][2][k] \in {38, 60}
  IN IF end > Len(units) THEN Absent ELSE IF isFull THEN [at |-> at, end |-> end, name |-> name, text |-> own[1][2]] ELSE XmlReference(x, units, end + 1)
\* Parses an entity's text as content, which must close what it opens and can't refer to the entity itself (§4.3.2, §4.1).
XmlInner(x, raw, reference) ==
  LET before == XmlExpand(x, SubSeq(raw, 1, reference.at - 1), FALSE)
      told == IF before = <<>> THEN x ELSE XmlText(x, x.i, before)
      inner == XmlRun([told EXCEPT !.u = reference.text, !.i = 1, !.base = Len(x.open), !.entities = SelectSeq(@, LAMBDA pair : pair[1] # reference.name)])
  IN IF before = Absent THEN XmlBad(x) ELSE IF ~inner.ok \/ Len(inner.open) # Len(x.open) THEN XmlBad(x) ELSE [x EXCEPT !.i = @ + reference.end, !.events = inner.events]
XmlNameEnd(units, i) == WebFirstOf(units, XmlSpace \cup {33, 34, 38, 39, 47, 60, 61, 62, 63, 91}, i)
XmlInstruction(x) ==
  LET nameEnd == XmlNameEnd(x.u, x.i + 2)
      name == SubSeq(x.u, x.i + 2, nameEnd - 1)
      end == XmlFind(x.u, N("?>"), nameEnd)
      isSpaced == nameEnd <= Len(x.u) /\ x.u[nameEnd] \in XmlSpace
      data == SubSeq(x.u, WebSkip(x.u, nameEnd, XmlSpace), end - 1)
      isDeclaration == x.i = 1 /\ name = N("xml")
      isVersioned == \E quote \in {34, 39} : FetchStarts(data, N("version=") \o <<quote>> \o N("1."))
  IN IF ~WebIsXmlName(name) \/ end = 0 THEN XmlBad(x)
     ELSE IF end # nameEnd /\ ~isSpaced THEN XmlBad(x)
     ELSE IF isDeclaration THEN IF isVersioned THEN [x EXCEPT !.i = end + 2] ELSE XmlBad(x)
     ELSE IF WebLower(name) = N("xml") THEN XmlBad(x) ELSE XmlEvent(x, end + 2, [k |-> "instruction", name |-> name, text |-> data])
\* A document type declaration (§2.8), whose internal subset gives general entities.
XmlType(x) ==
  LET start == WebSkip(x.u, x.i + 9, XmlSpace)
      nameEnd == XmlNameEnd(x.u, start)
      name == SubSeq(x.u, start, nameEnd - 1)
      at == WebSkip(x.u, nameEnd, XmlSpace)
      isPublic == FetchAt(x.u, at, 6) = N("PUBLIC")
      isSystem == FetchAt(x.u, at, 6) = N("SYSTEM")
      first == XmlLiteral(x.u, WebSkip(x.u, at + 6, XmlSpace))
      second == XmlLiteral(x.u, WebSkip(x.u, first.end, XmlSpace))
      after == WebSkip(x.u, IF isPublic THEN second.end ELSE IF isSystem THEN first.end ELSE at, XmlSpace)
      hasSubset == FetchAt(x.u, after, 1) = <<91>>
      subset == XmlSubset(x.u, after + 1, <<>>)
      end == IF hasSubset THEN WebSkip(x.u, subset.end, XmlSpace) ELSE after
      publicId == IF isPublic THEN first.text ELSE <<>>
      event == [k |-> "type", name |-> name, publicId |-> publicId, systemId |-> IF isPublic THEN second.text ELSE IF isSystem THEN first.text ELSE <<>>]
      isFine == /\ WebIsXmlName(name) /\ start > x.i + 9 /\ ((isPublic \/ isSystem) => first.ok) /\ (isPublic => second.ok) /\ (hasSubset => subset.ok)
                /\ FetchAt(x.u, end, 1) = <<62>>
  IN IF ~isFine THEN XmlBad(x) ELSE [XmlEvent(x, end + 1, event) EXCEPT !.hasType = TRUE, !.isHtml = publicId \in XmlKnownTypes, !.entities = IF hasSubset THEN subset.entities ELSE <<>>]
XmlLiteral(units, i) ==
  LET quote == FetchAt(units, i, 1)
      end == WebFirstOf(units, Range(quote), i + 1)
      isFine == quote \in {<<34>>, <<39>>} /\ end <= Len(units)
  IN [ok |-> isFine, text |-> IF isFine THEN SubSeq(units, i + 1, end - 1) ELSE <<>>, end |-> IF isFine THEN end + 1 ELSE i]
XmlSubset(units, i, entities) ==
  LET at == WebSkip(units, i, XmlSpace)
      Is(text) == FetchAt(units, at, Len(text)) = text
      comment == XmlFind(units, N("-->"), at + 4)
      instruction == XmlFind(units, N("?>"), at + 2)
      start == WebSkip(units, at + 8, XmlSpace)
      nameEnd == XmlNameEnd(units, start)
      name == SubSeq(units, start, nameEnd - 1)
      value == XmlLiteral(units, WebSkip(units, nameEnd, XmlSpace))
      end == XmlMarkupEnd(units, at)
      isKnown == \E k \in DOMAIN entities : entities[k][1] = name
      Bad == [ok |-> FALSE, end |-> at, entities |-> entities]
  IN CASE at > Len(units) -> Bad
       [] units[at] = 93 -> [ok |-> TRUE, end |-> at + 1, entities |-> entities]
       [] Is(N("<!--")) -> IF comment = 0 THEN Bad ELSE XmlSubset(units, comment + 3, entities)
       [] Is(N("<?")) -> IF instruction = 0 THEN Bad ELSE XmlSubset(units, instruction + 2, entities)
       [] Is(N("<!ENTITY")) /\ value.ok -> XmlSubset(units, WebFirstOf(units, {62}, value.end) + 1, IF isKnown THEN entities ELSE Append(entities, <<name, value.text>>))
       [] Is(N("<!")) -> IF end = 0 THEN Bad ELSE XmlSubset(units, end + 1, entities)
       [] units[at] = 37 -> LET semicolon == WebFirstOf(units, {59}, at) IN IF semicolon > Len(units) THEN Bad ELSE XmlSubset(units, semicolon + 1, entities)
       [] OTHER -> Bad
XmlMarkupEnd(units, i) ==
  LET at == WebFirstOf(units, {34, 39, 62}, i)
      quoted == XmlLiteral(units, at)
  IN IF at > Len(units) THEN 0 ELSE IF units[at] = 62 THEN at ELSE IF ~quoted.ok THEN 0 ELSE XmlMarkupEnd(units, quoted.end)
\* A text with its references replaced (§4.4), or Absent where one isn't well formed. An attribute's spaces become U+0020.
XmlExpand(x, units, isAttribute) ==
  IF ~isAttribute /\ \A i \in DOMAIN units : units[i] # 38 THEN units ELSE XmlExpandFrom(x, units, 1, isAttribute, <<>>, 0)
XmlExpandFrom(x, units, i, isAttribute, acc, depth) ==
  LET next == WebFirstOf(units, {38} \cup (IF isAttribute THEN {9, 10} ELSE {}), i)
      so == acc \o SubSeq(units, i, next - 1)
      end == WebFirstOf(units, {59}, next)
      name == SubSeq(units, next + 1, end - 1)
      isCharacter == FetchAt(name, 1, 1) = <<35>>
      code == XmlCode(name)
      basic == [k \in 1..5 |-> <<<<N("lt"), <<60>>>>, <<N("gt"), <<62>>>>, <<N("amp"), <<38>>>>, <<N("quot"), <<34>>>>, <<N("apos"), <<39>>>>>>[k]]
      known == SelectSeq(basic, LAMBDA pair : pair[1] = name)
      own == SelectSeq(x.entities, LAMBDA pair : pair[1] = name)
      inner == IF depth > 40 THEN Absent ELSE XmlExpandFrom(x, own[1][2], 1, isAttribute, <<>>, depth + 1)
      Then(text) == XmlExpandFrom(x, units, end + 1, isAttribute, so \o text, depth)
  IN CASE next > Len(units) -> so
       [] units[next] # 38 -> XmlExpandFrom(x, units, next + 1, isAttribute, Append(so, 32), depth)
       [] end > Len(units) -> Absent
       [] isCharacter -> IF code = Absent THEN Absent ELSE Then(code)
       [] known # <<>> -> Then(known[1][2])
       [] own # <<>> ->
            IF inner = Absent \/ \E k \in DOMAIN own[1][2] : own[1][2][k] = 60 THEN Absent ELSE Then(inner)
       [] x.isHtml /\ name \in DOMAIN HtmlEntities -> Then(HtmlEntities[name])
       [] OTHER -> Absent
XmlCode(name) ==
  LET isHex == FetchAt(name, 2, 1) = <<120>>
      digits == SubSeq(name, IF isHex THEN 3 ELSE 2, Len(name))
      Digit(c) == CASE c \in 48..57 -> c - 48 [] isHex /\ c \in 97..102 -> c - 87 [] isHex /\ c \in 65..70 -> c - 55 [] OTHER -> -1
      value == WebFold(LAMBDA acc, c : IF acc < 0 \/ acc > 1114111 \/ Digit(c) < 0 THEN -1 ELSE acc * (IF isHex THEN 16 ELSE 10) + Digit(c), 0, digits)
  IN IF digits = <<>> \/ value < 0 \/ value > 1114111 \/ value \in 55296..57343 THEN Absent ELSE IF ~XmlIsChar(value) THEN Absent ELSE CodePointsToUnits(<<value>>)

\* Tags (§3.1) and their namespaces (Namespaces in XML §5).
XmlClose(x) ==
  LET nameEnd == XmlNameEnd(x.u, x.i + 2)
      end == WebSkip(x.u, nameEnd, XmlSpace)
  IN IF Len(x.open) = x.base \/ FetchAt(x.u, end, 1) # <<62>> THEN XmlBad(x)
     ELSE IF x.open[Len(x.open)].name # SubSeq(x.u, x.i + 2, nameEnd - 1) THEN XmlBad(x)
     ELSE [XmlEvent(x, end + 1, [k |-> "close"]) EXCEPT !.open = SubSeq(@, 1, Len(@) - 1)]
\* A tag's attributes from i, as [ok, i, list], where list is of <<name, value>> and i is after them.
XmlAttributes(x, i, list) ==
  LET start == WebSkip(x.u, i, XmlSpace)
      nameEnd == XmlNameEnd(x.u, start)
      name == SubSeq(x.u, start, nameEnd - 1)
      equals == WebSkip(x.u, nameEnd, XmlSpace)
      value == XmlLiteral(x.u, WebSkip(x.u, equals + 1, XmlSpace))
      text == XmlExpand(x, value.text, TRUE)
      isFine == /\ start > i /\ WebIsXmlName(name) /\ FetchAt(x.u, equals, 1) = <<61>> /\ value.ok /\ (\A k \in DOMAIN list : list[k][1] # name) /\ \A k \in DOMAIN value.text : value.text[k] # 60
  IN CASE start > Len(x.u) -> [ok |-> FALSE, i |-> i, list |-> list]
       [] x.u[start] \in {47, 62} -> [ok |-> TRUE, i |-> start, list |-> list]
       [] ~isFine -> [ok |-> FALSE, i |-> i, list |-> list]
       [] text = Absent -> [ok |-> FALSE, i |-> i, list |-> list]
       [] OTHER -> XmlAttributes(x, value.end, Append(list, <<name, text>>))
XmlName(name) == LET colon == WebFirstOf(name, {58}, 1) IN IF colon > Len(name) THEN [prefix |-> <<>>, local |-> name] ELSE [prefix |-> SubSeq(name, 1, colon - 1), local |-> SubSeq(name, colon + 1, Len(name))]
XmlIsQualified(name) ==
  LET colon == WebFirstOf(name, {58}, 1) IN colon > Len(name) \/ (colon > 1 /\ WebIsXmlName(SubSeq(name, colon + 1, Len(name))) /\ WebFirstOf(name, {58}, colon + 1) > Len(name))
\* The namespace of a prefix, <<>> for none, or Absent where the prefix isn't declared.
XmlSpaceOf(spaces, prefix) ==
  LET found == SelectSeq(spaces, LAMBDA pair : pair[1] = prefix) IN
  IF prefix = N("xml") THEN WebXmlNamespace.value ELSE IF found # <<>> THEN found[Len(found)][2] ELSE IF prefix = <<>> THEN <<>> ELSE Absent
XmlOpen(x) ==
  LET nameEnd == XmlNameEnd(x.u, x.i + 1)
      name == SubSeq(x.u, x.i + 1, nameEnd - 1)
      read == XmlAttributes(x, nameEnd, <<>>)
      isEmpty == FetchAt(x.u, read.i, 2) = <<47, 62>>
      isEnded == isEmpty \/ FetchAt(x.u, read.i, 1) = <<62>>
      IsDeclaration(pair) == pair[1] = N("xmlns") \/ XmlName(pair[1]).prefix = N("xmlns")
      declared == SelectSeq(read.list, IsDeclaration)
      own == [k \in DOMAIN declared |-> <<IF declared[k][1] = N("xmlns") THEN <<>> ELSE XmlName(declared[k][1]).local, declared[k][2]>>]
      spaces == (IF x.open = <<>> THEN <<>> ELSE x.open[Len(x.open)].spaces) \o own
      Named(raw, isElement) ==
        LET q == XmlName(raw) IN
        [name |-> raw, prefix |-> q.prefix, local |-> q.local, ns |-> CASE raw = N("xmlns") \/ q.prefix = N("xmlns") -> WebXmlnsNamespace.value [] q.prefix = <<>> /\ ~isElement -> <<>> [] OTHER -> XmlSpaceOf(spaces, q.prefix)]
      attributes == [k \in DOMAIN read.list |-> Named(read.list[k][1], FALSE) @@ [value |-> read.list[k][2]]]
      element == Named(name, TRUE)
      isDeclaredWell == \A k \in DOMAIN own :
        /\ own[k][1] # N("xmlns") /\ own[k][2] # WebXmlnsNamespace.value /\ (own[k][1] = N("xml")) = (own[k][2] = WebXmlNamespace.value) /\ (own[k][1] = <<>> \/ own[k][2] # <<>>)
      isFine == /\ element.ns # Absent /\ XmlIsQualified(name) /\ element.prefix # N("xmlns") /\ isDeclaredWell
                /\ \A k \in DOMAIN attributes : attributes[k].ns # Absent /\ XmlIsQualified(attributes[k].name)
                                                 /\ \A j \in 1..(k - 1) : attributes[j].ns # attributes[k].ns \/ attributes[j].local # attributes[k].local
      event == [k |-> "open", element |-> element, attributes |-> attributes]
      opened == XmlEvent(x, read.i + (IF isEmpty THEN 2 ELSE 1), event)
  IN IF ~WebIsXmlName(name) \/ ~read.ok THEN XmlBad(x) ELSE IF ~isEnded \/ ~isFine THEN XmlBad(x)
     ELSE IF isEmpty THEN [opened EXCEPT !.events = Append(@, [k |-> "close"]), !.hasRoot = TRUE] ELSE [opened EXCEPT !.open = Append(@, [name |-> name, spaces |-> spaces]), !.hasRoot = TRUE]

\* Makes the nodes of some events under a parent.
XmlOrNull(units) == IF units = <<>> THEN Null ELSE Str(units)
XmlBuild(s, parent, events) == XmlBuildWith(s, <<parent>>, events, FALSE).s
\* A page's nodes, whose scripts run where their elements end. The parser of a page that waits for a script or a style sheet holds the
\* open elements and the events left.
XmlBuildPage(s, doc, stack, events) ==
  LET built == XmlBuildWith(s, stack, events, TRUE)
      p == MarkupParser(built.s, doc)
      parked == [xml |-> [stack |-> built.stack, events |-> SubSeq(events, built.at + 1, Len(events))]] @@ [p EXCEPT !.nesting = 0, !.isClosed = TRUE]
  IN IF built.isBlocked THEN MarkupUnblockLater(MarkupKeep(built.s, doc, parked), doc) ELSE MarkupKeep(built.s, doc, Absent)
XmlResume(s, doc) ==
  LET p == MarkupParser(s, doc)
      ran == WebExecuteScript(MarkupKeep(s, doc, [p EXCEPT !.blocking = Absent, !.nesting = 1]), p.blocking.element, p.blocking.code)
      built == IF WebSlotOr(ran, doc, "isAborted", FALSE) THEN ran ELSE XmlBuildPage(MarkupKeep(ran, doc, Absent), doc, p.xml.stack, p.xml.events)
  IN IF MarkupParser(built, doc) # Absent THEN built ELSE WebInPage(built, WebPageOf(built, doc), LAMBDA t : [s |-> WebEndParsing(t)]).s
XmlBuildWith(s, parents, events, isPage) ==
  LET doc == O(s, parents[1]).slots.doc
      Scripted(state, element, stack) ==
        LET held == MarkupKeep(state, doc, [xml |-> [stack |-> stack, events |-> <<>>]] @@ [MarkupStart([s |-> Absent, isDone |-> FALSE]) EXCEPT !.nesting = 1])
            ran == WebPrepareScript(held, element)
            p == MarkupParser(ran, doc)
        IN IF p.blocking = Absent THEN [s |-> MarkupKeep(ran, doc, Absent), isBlocked |-> FALSE] ELSE [s |-> ran, isBlocked |-> TRUE]
      Home(state, node) == IF WebIsHtml(state, node, {N("template")}) THEN O(state, node).slots.content ELSE node
      Step(acc, event) ==
        LET top == acc.stack[Len(acc.stack)]
            given == SelectSeq(event.attributes, LAMBDA attr : attr.name = N("is"))
            home == O(acc.s, top).slots.doc
            is == IF given = <<>> THEN Absent ELSE given[1].value
            isKept == event.element.ns = WebHtmlNamespace.value /\ \E attr \in Range(event.attributes) : attr.name = N("customelementregistry")
            registry == IF isKept THEN Null ELSE WebRegistryOf(acc.s, IF WebIs(acc.s, top, "Element") \/ WebIsShadowRoot(acc.s, top) THEN top ELSE home)
            isCustom == isPage /\ event.element.ns = WebHtmlNamespace.value /\ WebDefinitionAt(acc.s, registry, event.element.local, is) # 0
            begun == IF isCustom THEN HtmlGuard(WebReactions(WebCheckpoint(acc.s)), home, doc, 1) ELSE acc.s
            created == WebCreateElement(begun, home, XmlOrNull(event.element.ns), XmlOrNull(event.element.prefix), event.element.local, is, isCustom, registry)
            element == IF isKept THEN [created EXCEPT !.s = SetSlots(@, created.v, [isKept |-> TRUE])] ELSE created
            OwnScript(state, node) == isPage /\ WebIsScript(state, node)
            marked == IF OwnScript(element.s, element.v) THEN SetSlots(element.s, element.v, [isParserInserted |-> TRUE])
                      ELSE IF isPage /\ WebIsHtml(element.s, element.v, {N("link"), N("style")}) THEN SetSlots(element.s, element.v, [madeBy |-> doc]) ELSE element.s
            named == WebFold(LAMBDA state, attr : WebAppendAttr(state, element.v, WebAttr(XmlOrNull(attr.ns), XmlOrNull(attr.prefix), attr.local, attr.value)), marked, event.attributes)
            reacted == IF isCustom THEN HtmlGuard(WebReact(Ok(named, Undefined)).s, home, doc, -1) ELSE named
            node == CASE event.k = "text" -> WebNewText(acc.s, doc, event.text)
                      [] event.k = "comment" -> WebNewNode(acc.s, "Comment", doc, [data |-> event.text])
                      [] event.k = "section" -> WebNewNode(acc.s, "CDATASection", doc, [data |-> event.text])
                      [] event.k = "instruction" -> WebNewNode(acc.s, "ProcessingInstruction", doc, [piTarget |-> event.name, data |-> event.text])
                      [] event.k = "type" -> WebNewDoctype(acc.s, doc, event.name, event.publicId, event.systemId)
            left == SubSeq(acc.stack, 1, Len(acc.stack) - 1)
            isAwaited == WebIsHtml(acc.s, top, {N("video"), N("audio"), N("object")})
            ended == TrustParsed(IF isAwaited THEN WebParsedEach(acc.s, <<top>>) ELSE acc.s, top)
            scripted == Scripted(WebCheckpoint(ended), top, left)
        IN IF acc.isBlocked THEN acc ELSE CASE event.k = "close" -> [acc EXCEPT !.at = @ + 1, !.stack = left, !.s = IF OwnScript(acc.s, top) THEN scripted.s ELSE ended, !.isBlocked = OwnScript(acc.s, top) /\ scripted.isBlocked]
             [] event.k = "open" -> [acc EXCEPT !.at = @ + 1, !.s = WebInsert(IF WebIsHtml(reacted, element.v, {N("video"), N("audio")}) THEN MediaPut(reacted, element.v, [isBlocked |-> TRUE]) ELSE IF EmbedIsObject(reacted, element.v) THEN SetSlots(reacted, element.v, [isParsing |-> TRUE]) ELSE reacted, element.v, top, Null), !.stack = Append(@, Home(reacted, element.v))]
             [] OTHER -> [acc EXCEPT !.at = @ + 1, !.s = WebInsert(node.s, node.v, top, Null)]
  IN WebFold(Step, [s |-> s, stack |-> parents, at |-> 0, isBlocked |-> FALSE], events)
\* A document from some XML, or one that holds the error for text that isn't well formed.
XmlTypes == {N("text/xml"), N("application/xml"), N("application/xhtml+xml"), N("image/svg+xml")}
XmlErrorEvents ==
  <<[k |-> "open", element |-> [name |-> N("parsererror"), prefix |-> <<>>, local |-> N("parsererror"), ns |-> N("http://www.mozilla.org/newlayout/xml/parsererror.xml")], attributes |-> <<>>],
    [k |-> "text", text |-> N("The document isn't well-formed XML.")], [k |-> "close"]>>
XmlParseDocument(s, text, type, url) ==
  LET read == XmlEvents(text, <<>>)
      doc == WebNewDocument(s, "Document", "xml", type, url)
  IN [s |-> XmlBuild(doc.s, doc.v, IF read.ok THEN read.events ELSE XmlErrorEvents), v |-> doc.v, ok |-> read.ok]
\* The same for a response, which has no document for such text.
XmlDocument(s, text, type, url) == LET made == XmlParseDocument(s, text, type, url) IN IF made.ok THEN made ELSE [s |-> s, v |-> Null]
\* The XML fragment parsing algorithm (HTML §14.4), as a completion with the fragment.
XmlScope(s, element) ==
  LET slots == O(s, element).slots
      above == IF slots.parent = Null THEN <<>> ELSE IF WebIs(s, slots.parent, "Element") THEN XmlScope(s, slots.parent) ELSE <<>>
      own == IF slots.ns = Null THEN <<>> ELSE <<<<IF slots.prefix = Null THEN <<>> ELSE slots.prefix.value, slots.ns.value>>>>
      declared == SelectSeq(slots.attrs, LAMBDA attr : attr.ns = WebXmlnsNamespace)
  IN above \o [i \in DOMAIN declared |-> <<IF declared[i].prefix = Null THEN <<>> ELSE declared[i].local, declared[i].value>>] \o own
XmlFragment(s, target, text) ==
  LET context == IF WebIs(s, target, "Element") THEN target ELSE WebLink(s, target, "host")
      doc == O(s, target).slots.doc
      read == XmlEvents(text, <<[name |-> <<>>, spaces |-> IF context = Null THEN <<<<<<>>, WebHtmlNamespace.value>>>> ELSE XmlScope(s, context)]>>)
      fragment == WebNewNode(s, "DocumentFragment", doc, <<>>)
      built == XmlBuild(fragment.s, fragment.v, read.events)
      scripts == SelectSeq(WebDescendants(built, fragment.v), LAMBDA x : WebIsScript(built, x))
  IN IF ~read.ok \/ (\E i \in DOMAIN read.events : read.events[i].k = "type") THEN WebThrow(s, "SyntaxError") ELSE Ok(WebFold(LAMBDA t, script : SetSlots(t, script, [isStarted |-> TRUE]), built, scripts), fragment.v)

\* The XML serialization of nodes (DOM Parsing §5.2.1). The prefixes in scope are a list of <<namespace, prefix>>, the last
\* one of a namespace first. Each step gives [t, n, ok]: the text, the next number of a made prefix, and whether it is well
\* formed.
XmlEscape(units, isAttribute) ==
  ConcatMap(units, LAMBDA c : CASE c = 38 -> N("&amp;") [] c = 60 -> N("&lt;") [] c = 62 -> N("&gt;") [] c = 34 /\ isAttribute -> N("&quot;")
                                [] c = 9 /\ isAttribute -> N("&#9;") [] c = 10 /\ isAttribute -> N("&#xA;") [] c = 13 /\ isAttribute -> N("&#xD;") [] OTHER -> <<c>>)
XmlPrefix(map, ns, wanted) ==
  LET found == SelectSeq(map, LAMBDA pair : pair[1] = ns) IN IF found = <<>> THEN Absent ELSE IF \E i \in DOMAIN found : Str(found[i][2]) = wanted THEN wanted.value ELSE found[Len(found)][2]
XmlHolds(map, ns, prefix) == \E i \in DOMAIN map : map[i][1] = ns /\ map[i][2] = prefix
XmlAreChars(units) == \A i \in DOMAIN units : XmlIsChar(units[i])
XmlGiven(prefix, value) == N(" xmlns:") \o prefix \o <<61, 34>> \o XmlEscape(value, TRUE) \o <<34>>
XmlUnitsOf(ns) == IF ns = Null THEN <<>> ELSE ns.value
XmlOneText(t, n, ok) == [t |-> t, n |-> n, ok |-> ok]
XmlOut(s, node, ns, map, n) ==
  LET slots == O(s, node).slots
      data == slots.data
  IN CASE WebIs(s, node, "Element") -> XmlOutElement(s, node, ns, map, n)
       [] WebIs(s, node, "Document") \/ WebIs(s, node, "DocumentFragment") ->
            LET inner == XmlOutEach(s, WebChildren(s, node), ns, map, n) IN [inner EXCEPT !.ok = @ /\ (WebIs(s, node, "DocumentFragment") \/ WebDocumentElement(s, node) # Null)]
       [] WebIs(s, node, "Comment") -> XmlOneText(N("<!--") \o data \o N("-->"), n, XmlAreChars(data) /\ ~WebHasUnits(data, N("--")) /\ (IF data = <<>> THEN TRUE ELSE data[Len(data)] # 45))
       [] WebIs(s, node, "CDATASection") -> XmlOneText(N("<![CDATA[") \o data \o N("]]>"), n, TRUE)
       [] WebIs(s, node, "Text") -> XmlOneText(XmlEscape(data, FALSE), n, XmlAreChars(data))
       [] WebIs(s, node, "ProcessingInstruction") ->
            XmlOneText(N("<?") \o slots.piTarget \o <<32>> \o data \o N("?>"), n, XmlAreChars(data) /\ ~WebHasUnits(data, N("?>")) /\ WebFirstOf(slots.piTarget, {58}, 1) > Len(slots.piTarget) /\ WebLower(slots.piTarget) # N("xml"))
       [] WebIs(s, node, "DocumentType") ->
            XmlOneText(N("<!DOCTYPE ") \o slots.name \o (IF slots.publicId # <<>> THEN N(" PUBLIC \"") \o slots.publicId \o <<34>> ELSE <<>>) \o (IF slots.systemId # <<>> /\ slots.publicId = <<>> THEN N(" SYSTEM") ELSE <<>>)
                       \o (IF slots.systemId # <<>> THEN N(" \"") \o slots.systemId \o <<34>> ELSE <<>>) \o <<62>>, n,
                       (\A i \in DOMAIN slots.publicId : slots.publicId[i] \in ({10, 13} \cup 32..122) \ {34, 38, 60, 62}) /\ XmlAreChars(slots.systemId) /\ ~({34, 39} \subseteq Range(slots.systemId)))
       [] OTHER -> XmlOneText(<<>>, n, TRUE)
XmlOutEach(s, nodes, ns, map, n) ==
  WebFold(LAMBDA acc, node : LET one == XmlOut(s, node, ns, map, acc.n) IN [t |-> acc.t \o one.t, n |-> one.n, ok |-> acc.ok /\ one.ok], XmlOneText(<<>>, n, TRUE), nodes)
XmlOutElement(s, node, inherited, given, n) ==
  LET slots == O(s, node).slots
      ns == slots.ns
      xmlns == WebXmlnsNamespace
      declared == SelectSeq(slots.attrs, LAMBDA attr : attr.ns = xmlns)
      defaults == SelectSeq(declared, LAMBDA attr : attr.prefix = Null)
      default == IF defaults = <<>> THEN Absent ELSE defaults[Len(defaults)].value
      Record(acc, attr) ==
        LET at == XmlOrNull(attr.value) IN
        IF attr.prefix = Null \/ attr.value = WebXmlNamespace.value THEN acc ELSE IF XmlHolds(acc.map, at, attr.local) THEN acc ELSE [map |-> Append(acc.map, <<at, attr.local>>), own |-> Append(acc.own, <<attr.local, attr.value>>)]
      recorded == WebFold(Record, [map |-> given, own |-> <<>>], declared)
      candidate == IF slots.prefix = SV("xmlns") THEN N("xmlns") ELSE XmlPrefix(recorded.map, ns, slots.prefix)
      isTaken == \E i \in DOMAIN recorded.own : Str(recorded.own[i][1]) = slots.prefix
      prefix == IF isTaken THEN N("ns") \o IntUnits(n) ELSE slots.prefix.value
      passed == IF default = Absent THEN inherited ELSE XmlOrNull(default)
      isSame == inherited = ns
      isDefault == IF default = Absent THEN FALSE ELSE XmlOrNull(default) = ns
      kind == CASE isSame -> "same" [] candidate # Absent -> "known" [] slots.prefix # Null -> "made" [] ~isDefault -> "default" [] OTHER -> "own"
      name == CASE kind = "same" /\ ns = WebXmlNamespace -> N("xml:") \o slots.local
                [] kind = "known" -> candidate \o <<58>> \o slots.local
                [] kind = "made" -> prefix \o <<58>> \o slots.local
                [] OTHER -> slots.local
      added == CASE kind = "made" -> XmlGiven(prefix, XmlUnitsOf(ns)) [] kind = "default" -> N(" xmlns=\"") \o XmlEscape(XmlUnitsOf(ns), TRUE) \o <<34>> [] OTHER -> <<>>
      start == [map |-> IF kind = "made" THEN Append(recorded.map, <<ns, prefix>>) ELSE recorded.map, own |-> IF kind = "made" THEN Append(recorded.own, <<prefix, XmlUnitsOf(ns)>>) ELSE recorded.own,
                n |-> IF kind = "made" /\ isTaken THEN n + 1 ELSE n, t |-> <<>>, ok |-> TRUE]
      isIgnored == (kind = "same" /\ default # Absent) \/ kind = "default"
      out == WebFold(LAMBDA acc, attr : XmlOutAttribute(acc, attr, isIgnored), start, slots.attrs)
      registry == WebRegistryOf(s, node)
      isApart == ns = WebHtmlNamespace /\ WebAttrAt(s, node, Null, N("customelementregistry")) = 0 /\ registry # WebInheritedRegistry(s, node) /\ (registry = Null \/ WebIsScoped(s, registry))
      children == WebChildren(s, IF WebIsHtml(s, node, {N("template")}) THEN slots.content ELSE node)
      isVoid == children = <<>> /\ (ns # WebHtmlNamespace \/ slots.local \in HtmlVoid \cup {N("menuitem")})
      inner == XmlOutEach(s, children, IF kind \in {"default", "own"} THEN ns ELSE IF kind = "same" THEN inherited ELSE passed, out.map, out.n)
      head == <<60>> \o name \o added \o (IF isApart THEN N(" customelementregistry=\"\"") ELSE <<>>) \o out.t
      isFine == out.ok /\ WebIsXmlName(slots.local) /\ WebFirstOf(slots.local, {58}, 1) > Len(slots.local) /\ slots.prefix # SV("xmlns") /\ \A i \in DOMAIN slots.attrs : \A j \in 1..(i - 1) :
                  slots.attrs[i].ns # slots.attrs[j].ns \/ slots.attrs[i].local # slots.attrs[j].local
  IN IF isVoid THEN XmlOneText(head \o (IF ns = WebHtmlNamespace THEN N(" />") ELSE N("/>")), out.n, isFine)
     ELSE XmlOneText(head \o <<62>> \o inner.t \o <<60, 47>> \o name \o <<62>>, inner.n, isFine /\ inner.ok)
XmlOutAttribute(acc, attr, isIgnored) ==
  LET known == XmlPrefix(acc.map, attr.ns, attr.prefix)
      Own(prefix) == LET found == SelectSeq(acc.own, LAMBDA pair : pair[1] = prefix) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
      isDeclaration == attr.ns = WebXmlnsNamespace
      own == Own(attr.local)
      isSkipped == isDeclaration /\ (attr.value = WebXmlNamespace.value \/ (attr.prefix = Null /\ isIgnored) \/ (attr.prefix # Null /\ (own = Absent \/ (own # attr.value /\ XmlHolds(acc.map, XmlOrNull(attr.value), attr.local)))))
      isOwnFree == IF attr.prefix = Null THEN FALSE ELSE Own(attr.prefix.value) = Absent
      made == IF isOwnFree THEN attr.prefix.value ELSE N("ns") \o IntUnits(acc.n)
      isMade == attr.ns # Null /\ ~isDeclaration /\ known = Absent
      prefix == CASE attr.ns = Null -> Absent [] isDeclaration -> IF attr.prefix = SV("xmlns") THEN N("xmlns") ELSE Absent [] isMade -> made [] OTHER -> known
      text == (IF isMade THEN XmlGiven(made, attr.ns.value) ELSE <<>>) \o <<32>> \o (IF prefix = Absent THEN <<>> ELSE Append(prefix, 58)) \o attr.local \o <<61, 34>> \o XmlEscape(attr.value, TRUE) \o <<34>>
      isFine == /\ XmlAreChars(attr.value) /\ WebIsXmlName(attr.local) /\ WebFirstOf(attr.local, {58}, 1) > Len(attr.local) /\ (attr.local # N("xmlns") \/ attr.ns # Null)
                /\ (isDeclaration => attr.value # WebXmlnsNamespace.value /\ attr.value # <<>>)
  IN IF isSkipped THEN acc
     ELSE [acc EXCEPT !.t = @ \o text, !.ok = @ /\ isFine, !.map = IF isMade THEN Append(@, <<attr.ns, made>>) ELSE @, !.own = IF isMade THEN Append(@, <<made, attr.ns.value>>) ELSE @, !.n = IF isMade /\ ~isOwnFree THEN @ + 1 ELSE @]
XmlFirstMap == <<<<WebXmlNamespace, N("xml")>>>>
XmlOneOf(s, node) == XmlOut(s, node, Null, XmlFirstMap, 1)
XmlSerialize(s, node) == XmlOneOf(s, node).t
XMLSerializer_new(s, this, a) == Ok(s, this)
XMLSerializer_serializeToString(s, this, a) == Ok(s, Str(XmlSerialize(s, a[1])))
