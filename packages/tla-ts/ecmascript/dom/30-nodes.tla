\* Nodes (DOM §4.4) and the mutation algorithms (§4.2.3). Namespaces and prefixes are JavaScript
\* values, each a string or Null, and names and data are code units. An element's slot attrs is its
\* attribute list, each [ns, prefix, local, name, value, node], whose node is its Attr object, or
\* Null until a script asks for one.
WebXmlNamespace == SV("http://www.w3.org/XML/1998/namespace")
WebXmlnsNamespace == SV("http://www.w3.org/2000/xmlns/")
WebLower(units) == [i \in DOMAIN units |-> IF units[i] >= 65 /\ units[i] <= 90 THEN units[i] + 32 ELSE units[i]]
WebUpper(units) == [i \in DOMAIN units |-> IF units[i] >= 97 /\ units[i] <= 122 THEN units[i] - 32 ELSE units[i]]
WebIsAlpha(c) == (c >= 65 /\ c <= 90) \/ (c >= 97 /\ c <= 122)
WebSpaces == {9, 10, 12, 13, 32}

\* Name validation (§1.4).
WebHasNone(units, barred) == \A i \in DOMAIN units : units[i] \notin barred
WebIsPrefixName(units) == units # <<>> /\ WebHasNone(units, WebSpaces \cup {0, 47, 62})
WebIsAttributeName(units) == units # <<>> /\ WebHasNone(units, WebSpaces \cup {0, 47, 61, 62})
WebIsElementName(units) ==
  units # <<>> /\
  IF WebIsAlpha(units[1]) THEN WebHasNone(units, WebSpaces \cup {0, 47, 62})
  ELSE (units[1] \in {58, 95} \/ units[1] >= 128) /\
       \A i \in 2..Len(units) : WebIsAlpha(units[i]) \/ (units[i] >= 48 /\ units[i] <= 57) \/ units[i] \in {45, 46, 58, 95} \/ units[i] >= 128
WebIsCustomName(units) ==
  WebIsElementName(units) /\ units[1] >= 97 /\ units[1] <= 122 /\ (\A i \in DOMAIN units : units[i] < 65 \/ units[i] > 90)
  /\ (\E i \in DOMAIN units : units[i] = 45)
  /\ units \notin {N("annotation-xml"), N("color-profile"), N("font-face"), N("font-face-src"), N("font-face-uri"),
                   N("font-face-format"), N("font-face-name"), N("missing-glyph")}
\* Validates and extracts a namespace and a qualified name, as [ns, prefix, local].
WebExtract(s, namespace, name, context) ==
  LET ns == IF namespace = EmptyStr THEN Null ELSE namespace
      colons == {i \in DOMAIN name : name[i] = 58}
      colon == IF colons = {} THEN 0 ELSE CHOOSE i \in colons : \A j \in colons : i <= j
      prefix == IF colon = 0 THEN Null ELSE Str(SubSeq(name, 1, colon - 1))
      local == SubSeq(name, colon + 1, Len(name))
      isXmlns == name = N("xmlns") \/ prefix = SV("xmlns")
  IN CASE colon # 0 /\ ~WebIsPrefixName(prefix.value) -> WebThrow(s, "InvalidCharacterError")
       [] context = "attribute" /\ ~WebIsAttributeName(local) -> WebThrow(s, "InvalidCharacterError")
       [] context = "element" /\ ~WebIsElementName(local) -> WebThrow(s, "InvalidCharacterError")
       [] \/ prefix # Null /\ ns = Null
          \/ prefix = SV("xml") /\ ns # WebXmlNamespace
          \/ isXmlns # (ns = WebXmlnsNamespace) -> WebThrow(s, "NamespaceError")
       [] OTHER -> Ok(s, [ns |-> ns, prefix |-> prefix, local |-> local])

\* Creates a node, and returns the new state and the node.
WebNodeStart(doc) == [parent |-> Null, prev |-> Null, next |-> Null, first |-> Null, last |-> Null, doc |-> doc]
\* Creates a node in the realm of its document (https://dom.spec.whatwg.org/#create-a-node), or a document, whose doc is Null.
WebNewNode(s, interface, doc, slots) ==
  IF doc = Null THEN WebAlloc(s, interface, WebNodeStart(doc) @@ slots) ELSE WebInHome(s, doc, LAMBDA t : WebAlloc(t, interface, WebNodeStart(doc) @@ slots))
WebNewText(s, doc, data) == WebNewNode(s, "Text", doc, [data |-> data])
WebElementInterface(ns, local) ==
  CASE ns = WebHtmlNamespace -> WebHtmlInterface(local)
    [] ns = HtmlNamespaces.svg -> WebSvgInterface(local)
    [] ns = HtmlNamespaces.math -> IF local = N("a") THEN "MathMLAnchorElement" ELSE "MathMLElement"
    [] OTHER -> "Element"
WebNewElement(s, doc, ns, prefix, local) ==
  LET element == WebNewPlainElement(s, doc, ns, prefix, local) IN
  IF ns # WebHtmlNamespace \/ local # N("template") THEN element ELSE
  LET inert == WebInertDocument(element.s, doc)
      content == WebNewNode(inert.s, "DocumentFragment", inert.v, [host |-> element.v])
  IN [s |-> SetSlots(content.s, element.v, [content |-> content.v]), v |-> element.v]
\* The appropriate template contents owner document (HTML §4.12.3).
WebInertDocument(s, doc) ==
  LET slots == O(s, doc).slots
      type == slots.type
      made == WebInHome(s, doc, LAMBDA t : WebNewDocument(t, IF type = "html" THEN "Document" ELSE "XMLDocument", type, slots.contentType, N("about:blank")))
  IN IF "inert" \in DOMAIN slots THEN [s |-> s, v |-> slots.inert]
     ELSE [s |-> SetSlots(SetSlots(made.s, made.v, [inert |-> made.v]), doc, [inert |-> made.v]), v |-> made.v]
WebNewPlainElement(s, doc, ns, prefix, local) ==
  WebNewNode(IF ns = WebSvgNamespace /\ local \in SmilElements THEN SetWebState(s, [hasSmil |-> TRUE]) ELSE IF ns # WebHtmlNamespace THEN s ELSE IF local \in WebNamers THEN SetWebState(s, [hasNamed |-> TRUE])
             ELSE IF local \in WebStateful THEN SetWebState(s, [hasForms |-> TRUE])
             ELSE IF local = N("details") THEN SetWebState(s, [hasForms |-> TRUE])
             ELSE IF local = N("selectedcontent") THEN SetWebState(s, [hasForms |-> TRUE, hasMirrors |-> TRUE])
             ELSE IF local = N("base") THEN SetWebState(s, [hasBase |-> TRUE]) ELSE s, WebElementInterface(ns, local), doc,
             [ns |-> ns, prefix |-> prefix, local |-> local,
              name |-> IF prefix = Null THEN local ELSE prefix.value \o <<58>> \o local, attrs |-> <<>>])
\* Creates a document, whose node document is itself.
WebNewDocument(s, interface, type, contentType, url) ==
  LET doc == WebNewNode(s, interface, Null, [type |-> type, contentType |-> contentType, url |-> url, mode |-> "no-quirks", readiness |-> "complete"])
  IN [s |-> SetSlots(doc.s, doc.v, [doc |-> doc.v]), v |-> doc.v]
WebIsHtmlDocument(s, doc) == O(s, doc).slots.type = "html"

WebChildren(s, node) == WebSiblings(s, WebLink(s, node, "first"), <<>>)
WebSiblings(s, node, acc) == IF node = Null THEN acc ELSE WebSiblings(s, O(s, node).slots.next, Append(acc, node))
WebHasChild(s, parent, interface, excluded) ==
  \E child \in Range(WebChildren(s, parent)) : child \notin excluded /\ WebIs(s, child, interface)
\* The node that follows one in tree order within root, or Null.
WebFollowing(s, node, root) ==
  LET first == O(s, node).slots.first IN IF first # Null THEN first ELSE WebAfter(s, node, root)
WebAfter(s, node, root) ==
  IF node = root THEN Null
  ELSE LET slots == O(s, node).slots IN IF slots.next # Null THEN slots.next ELSE IF slots.parent = Null THEN Null ELSE WebAfter(s, slots.parent, root)
WebInclusiveDescendants(s, root) == WebDescendantsFrom(s, root, root, <<>>)
WebDescendantsFrom(s, node, root, acc) ==
  IF node = Null THEN acc ELSE WebDescendantsFrom(s, WebFollowing(s, node, root), root, Append(acc, node))
WebIsHostIncludingAncestor(s, ancestor, node) ==
  IF node = Null THEN FALSE ELSE
  node = ancestor \/ LET parent == O(s, node).slots.parent IN WebIsHostIncludingAncestor(s, ancestor, IF parent = Null THEN WebLink(s, node, "host") ELSE parent)
WebIsInclusiveAncestor(s, ancestor, node) ==
  IF node = Null THEN FALSE ELSE node = ancestor \/ WebIsInclusiveAncestor(s, ancestor, O(s, node).slots.parent)
WebIsConnected(s, node) == WebIs(s, WebRoot(s, WebRootHost(s, node)), "Document")
WebRootHost(s, node) == LET root == WebRoot(s, node) IN IF WebIsShadowRoot(s, root) THEN WebRootHost(s, WebLink(s, root, "host")) ELSE root

\* Ensures pre-insert validity, which gives Undefined where the insertion is valid.
WebEnsureInsert(s, node, parent, child, excluded) ==
  LET Bad == WebThrow(s, "HierarchyRequestError")
      Good == Ok(s, Undefined)
      siblings == WebChildren(s, parent)
      at == IF child = Null THEN 0 ELSE CHOOSE i \in DOMAIN siblings : siblings[i] = child
      HasElement == WebHasChild(s, parent, "Element", excluded)
      isFragment == WebIs(s, node, "DocumentFragment")
  IN CASE ~WebIs(s, parent, "Document") /\ ~WebIs(s, parent, "DocumentFragment") /\ ~WebIs(s, parent, "Element") -> Bad
       [] WebIsHostIncludingAncestor(s, node, parent) -> Bad
       [] child # Null /\ O(s, child).slots.parent # parent -> WebThrow(s, "NotFoundError")
       [] ~isFragment /\ ~WebIs(s, node, "DocumentType") /\ ~WebIs(s, node, "Element") /\ ~WebIs(s, node, "CharacterData") -> Bad
       [] ~WebIs(s, parent, "Document") -> IF WebIs(s, node, "DocumentType") THEN Bad ELSE Good
       [] WebIs(s, node, "Text") -> Bad
       [] WebIs(s, node, "CharacterData") -> Good
       [] isFragment /\ (WebHasChild(s, node, "Text", {}) \/ Len(SelectSeq(WebChildren(s, node), LAMBDA x : WebIs(s, x, "Element"))) > 1) -> Bad
       [] isFragment /\ ~WebHasChild(s, node, "Element", {}) -> Good
       [] isFragment \/ WebIs(s, node, "Element") ->
            IF \/ HasElement
               \/ child # Null /\ \E i \in (at + 1)..Len(siblings) : WebIs(s, siblings[i], "DocumentType")
               \/ child # Null /\ child \notin excluded /\ WebIs(s, child, "DocumentType")
            THEN Bad ELSE Good
       [] OTHER ->
            IF \/ WebHasChild(s, parent, "DocumentType", excluded)
               \/ child # Null /\ \E i \in 1..(at - 1) : WebIs(s, siblings[i], "Element")
               \/ child = Null /\ HasElement
            THEN Bad ELSE Good

\* Puts a node, which has no parent, into a parent before a child.
WebPutLink(s, node, parent, child) ==
  LET before == IF child = Null THEN O(s, parent).slots.last ELSE O(s, child).slots.prev
      s1 == SetSlots(s, node, [parent |-> parent, prev |-> before, next |-> child])
      s2 == IF before = Null THEN SetSlots(s1, parent, [first |-> node]) ELSE SetSlots(s1, before, [next |-> node])
  IN IF child = Null THEN SetSlots(s2, parent, [last |-> node]) ELSE SetSlots(s2, child, [prev |-> node])
\* Takes a node out of its parent.
WebDropLink(s, node) ==
  LET slots == O(s, node).slots
      parent == slots.parent
      before == slots.prev
      after == slots.next
      s1 == IF before = Null THEN SetSlots(s, parent, [first |-> after]) ELSE SetSlots(s, before, [next |-> after])
      s2 == IF after = Null THEN SetSlots(s1, parent, [last |-> before]) ELSE SetSlots(s1, after, [prev |-> before])
  IN SetSlots(s2, node, [parent |-> Null, prev |-> Null, next |-> Null])

WebRemove(s, node) ==
  LET slots == O(s, node).slots IN WebQueueTree(WebRemoveQuietly(s, node), slots.parent, <<>>, <<node>>, slots.prev, slots.next)
WebRemoveEach(s, nodes) == IF nodes = <<>> THEN s ELSE WebRemoveEach(WebRemove(s, Head(nodes)), Tail(nodes))
\* Removes a node with suppressObservers set.
WebRemoveQuietly(s, node) ==
  LET parent == O(s, node).slots.parent
      noted == IF WebState(s).hasMotion THEN SetWebState(s, [uprooted |-> WebState(s).uprooted \cup {node}]) ELSE s
      left == IF WebState(noted).hasGates THEN GateClose(noted, WebIncludingDescendants(noted, node)) ELSE noted
      lost == IF MediaIs(s, parent) THEN MediaLosing(left, parent, node) ELSE left
      s1 == WebDropLink(UserLeft(WebFocusRemoved(WebBeforeRemove(lost, node), node), node), node)
      s2 == IF WebState(s1).definitions = <<>> THEN s1 ELSE IF WebIsConnected(s1, parent)
            THEN WebCallbackEach(s1, WebIncludingDescendants(s1, node), "disconnectedCallback", <<>>) ELSE s1
      s3 == IF WebState(s).hasForms \/ WebState(s).hasParserForm THEN WebControlsRemoved(s2, node, parent) ELSE s2
      s4 == WebStyleChanged(IF WebState(s3).hasShadows THEN WebSlotsRemoved(s3, node, parent) ELSE s3, parent)
      shown == IF WebState(s4).hasOverlays THEN WebOverlaysRemoved(BlocksRemoved(s4, O(s4, node).slots.doc), WebIncludingDescendants(s4, node)) ELSE BlocksRemoved(s4, O(s4, node).slots.doc)
      s5 == IF WebIsHtml(s, parent, {N("picture")}) THEN ImagePlaced(shown, node, parent) ELSE IF WebState(s).hasMedia THEN MediaGone(shown, WebIncludingDescendants(shown, node)) ELSE shown
      s6 == IF WebState(s5).autos = {} THEN s5 ELSE ImagesLeft(s5)
      s7 == IF WebState(s6).hasSmil THEN SmilLeft(s6, WebIncludingDescendants(s6, node)) ELSE s6
      \* A navigateerror event of a frame that closes may change the tree.
      s8 == IF WebState(s7).hasFrames THEN WebCloseFrames(s7, WebIncludingDescendants(s7, node)) ELSE s7
  IN IF WebState(s8).hasObservers THEN WebAddTransient(s8, node, parent) ELSE s8
WebRemoveEachQuietly(s, nodes) == IF nodes = <<>> THEN s ELSE WebRemoveEachQuietly(WebRemoveQuietly(s, Head(nodes)), Tail(nodes))
WebSetDocuments(s, nodes, doc) ==
  IF nodes = <<>> THEN s
  ELSE LET isAbroad == IF WebIs(s, Head(nodes), "Element") THEN WebHomeOf(s, O(s, Head(nodes)).slots.doc) # WebHomeOf(s, doc) ELSE FALSE
           held == IF isAbroad THEN WebAttrsKept(s, Head(nodes), 1) ELSE s
           adopted == WebAdoptRegistry(SetSlots(held, Head(nodes), [doc |-> doc]), Head(nodes), O(s, Head(nodes)).slots.doc, doc)
           s1 == IF ImageIs(s, Head(nodes)) THEN ImageUpdate(adopted, Head(nodes), TRUE) ELSE adopted
           attrs == IF WebIs(s1, Head(nodes), "Element") THEN SelectSeq(O(s1, Head(nodes)).slots.attrs, LAMBDA attr : attr.node # Null) ELSE <<>>
       IN WebSetDocuments(WebAdoptContent(WebSetAttrDocuments(s1, attrs, doc), Head(nodes), doc), Tail(nodes), doc)
\* Creates the nodes of an element's attributes, which keep their realm when the element leaves it.
WebAttrsKept(s, element, i) == IF i > Len(O(s, element).slots.attrs) THEN s ELSE WebAttrsKept(WebAttrNode(s, element, i).s, element, i + 1)
\* A template's adopting steps (HTML §4.12.3).
WebAdoptContent(s, node, doc) ==
  IF ~WebIsHtml(s, node, {N("template")}) THEN s ELSE
  LET inert == WebInertDocument(s, doc)
      content == O(s, node).slots.content
  IN WebSetDocuments(inert.s, WebInclusiveDescendants(inert.s, content), inert.v)
WebSetAttrDocuments(s, attrs, doc) ==
  IF attrs = <<>> THEN s ELSE WebSetAttrDocuments(SetSlots(s, Head(attrs).node, [doc |-> doc]), Tail(attrs), doc)
WebAdopt(s, node, doc) ==
  LET s1 == IF O(s, node).slots.parent = Null THEN s ELSE WebRemove(s, node)
      old == O(s1, node).slots.doc
      nodes == WebIncludingDescendants(s1, node)
      s2 == CssForget(WebSetDocuments(s1, nodes, doc), nodes, doc)
  IN IF old = doc THEN s1 ELSE IF WebState(s2).definitions = <<>> THEN s2 ELSE WebCallbackEach(s2, nodes, "adoptedCallback", <<old, doc>>)
WebInsert(s, node, parent, child) == WebInsertWith(s, node, parent, child, FALSE)
WebInsertWith(s, node, parent, child, isSuppressed) ==
  LET isFragment == WebIs(s, node, "DocumentFragment")
      nodes == IF isFragment THEN WebChildren(s, node) ELSE <<node>>
      doc == O(s, parent).slots.doc
      before == IF child = Null THEN O(s, parent).slots.last ELSE O(s, child).slots.prev
      emptied == IF isFragment THEN WebQueueTree(WebRemoveEachQuietly(s, nodes), node, <<>>, nodes, Null, Null) ELSE s
      s0 == WebInsertEach(WebRangesInserted(emptied, parent, child, Len(nodes)), nodes, parent, child, doc)
      isConnected == WebIsConnected(s0, parent)
      entered == ConcatMap(nodes, LAMBDA x : WebIncludingDescendants(s0, x))
      noted == IF isConnected /\ WebState(s0).hasScoped THEN WebNoteScoped(s0, entered) ELSE s0
      met == IF ~isConnected \/ WebState(s0).definitions = <<>> THEN noted ELSE WebCustomConnected(noted, entered)
      placed == IF WebState(met).hasForms THEN WebControlsInserted(met, ConcatMap(nodes, LAMBDA x : WebInclusiveDescendants(met, x))) ELSE met
      s1 == IF isSuppressed THEN placed ELSE WebQueueTree(placed, parent, nodes, <<>>, before, child)
      s2 == WebFold(TrailMarked, WebConnectMarked(WebConnect(s1, entered), entered), nodes)
  IN IF nodes = <<>> THEN s ELSE IF ~isConnected THEN s1
     ELSE IF WebIsScript(s1, parent) THEN WebConnect(WebConnectScript(s1, parent), entered) ELSE WebStyleChanged(IF WebState(s2).hasSmil THEN SmilEntered(s2, entered) ELSE s2, parent)
\* The steps of a style element or a text area whose text or children changed (HTML §4.2.6, §4.10.11).
WebStyleChanged(s, node) == IF WebIsHtml(s, node, {N("textarea")}) THEN (IF WebSlotOr(s, node, "selection", Absent) = Absent THEN s ELSE SetSlots(s, node, [selection |-> WebSelectionOf(s, node)])) ELSE IF WebIsHtml(s, node, {N("style")}) /\ WebIsConnected(s, node) THEN WebLoadStyle(s, node) ELSE s
WebInsertEach(s, nodes, parent, child, doc) ==
  IF nodes = <<>> THEN s ELSE
  LET placed == WebPutLink(WebAdopt(s, Head(nodes), doc), Head(nodes), parent, child)
      s1 == IF WebIsHtml(s, parent, {N("picture")}) THEN ImagePlaced(placed, Head(nodes), parent) ELSE IF MediaIs(s, parent) THEN MediaGained(placed, parent, Head(nodes)) ELSE placed
  IN WebInsertEach(IF WebState(s1).hasShadows THEN WebSlotsInserted(s1, Head(nodes), parent) ELSE s1, Tail(nodes), parent, child, doc)
\* The insertion steps of nodes that enter a document, and then the post-connection steps of those that have some (DOM §4.2.3). The sheet
\* of a link, which the model may have at once, comes with the latter, since no script sees it sooner.
WebFramers == {N("iframe"), N("frame")}
WebLoaders == {N("object"), N("embed")}
WebConnect(s, nodes) == WebConnectLate(WebConnectEach(s, nodes), SelectSeq(nodes, LAMBDA x : WebIsLate(s, x)))
WebIsLate(s, node) ==
  \/ WebIsHtml(s, node, {N("link"), N("meta"), N("portal")} \cup WebFramers) \/ WebIsScript(s, node)
  \/ WebState(s).hasMirrors /\ WebIsHtml(s, node, {N("option"), N("selectedcontent")})
WebConnectLate(s, nodes) ==
  IF nodes = <<>> THEN s
  ELSE IF ~WebIsConnected(s, Head(nodes)) THEN WebConnectLate(s, Tail(nodes))
  ELSE IF WebIsScript(s, Head(nodes)) THEN WebConnectLate(WebConnectScript(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), {N("meta")}) THEN WebConnectLate(SheetMeta(FitMeta(TongueMeta(RefreshMeta(NetMetaSeen(CspMeta(s, Head(nodes)), Head(nodes)), Head(nodes)), Head(nodes)), Head(nodes)), Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), WebFramers) THEN WebConnectLate(WebConnectFrame(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), {N("portal")}) THEN WebConnectLate(PortalConnect(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), {N("link")}) THEN WebConnectLate(WebLoadStyle(IF ExpectIs(s, Head(nodes)) THEN ExpectLook(s, Head(nodes)) ELSE s, Head(nodes)), Tail(nodes))
  ELSE WebConnectLate(WebMirrorsConnected(s, Head(nodes)), Tail(nodes))
WebConnectEach(s, nodes) ==
  IF nodes = <<>> THEN s
  ELSE IF WebIs(s, Head(nodes), "ProcessingInstruction") THEN WebConnectEach(SheetInstruct(s, Head(nodes)), Tail(nodes))
  ELSE IF ~WebIs(s, Head(nodes), "Element") THEN WebConnectEach(s, Tail(nodes))
  ELSE IF CspIsHiding(s, Head(nodes)) THEN WebConnectEach(CspHide(s, Head(nodes)), nodes)
  ELSE IF WebIsHtml(s, Head(nodes), {N("base")}) THEN WebConnectEach(CspBaseSeen(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), WebLoaders) THEN WebConnectEach(EmbedQueue(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), GateNames) THEN WebConnectEach(GateOpen(s, Head(nodes)), Tail(nodes))
  ELSE IF ImageIs(s, Head(nodes)) THEN WebConnectEach(ImageConnected(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIs(s, Head(nodes), "SVGUseElement") THEN WebConnectEach(OuterChanged(s, Head(nodes)), Tail(nodes))
  ELSE IF WebIsHtml(s, Head(nodes), {N("style")}) THEN WebConnectEach(WebLoadStyle(s, Head(nodes)), Tail(nodes))
  ELSE WebConnectEach(s, Tail(nodes))

WebPreInsert(s, node, parent, child) ==
  LET valid == WebEnsureInsert(s, node, parent, child, {}) IN IF IsAbrupt(valid) THEN valid ELSE
  LET reference == IF child = node THEN O(s, node).slots.next ELSE child IN Ok(WebInsert(s, node, parent, reference), node)
WebReplaceAll(s, node, parent) ==
  LET removed == WebChildren(s, parent)
      added == IF node = Null THEN <<>> ELSE IF WebIs(s, node, "DocumentFragment") THEN WebChildren(s, node) ELSE <<node>>
      s1 == WebRemoveEachQuietly(s, removed)
      s2 == IF node = Null THEN s1 ELSE WebInsertWith(s1, node, parent, Null, TRUE)
  IN IF added = <<>> /\ removed = <<>> THEN s2 ELSE WebQueueTree(s2, parent, added, removed, Null, Null)

Node_appendChild(s, this, a) == WebPreInsert(s, a[1], this, Null)
Node_insertBefore(s, this, a) == WebPreInsert(s, a[1], this, a[2])
Node_removeChild(s, this, a) ==
  IF WebLink(s, a[1], "parent") # this THEN WebThrow(s, "NotFoundError") ELSE Ok(WebRemove(s, a[1]), a[1])
Node_replaceChild(s, this, a) ==
  LET node == a[1]
      child == a[2]
      valid == WebEnsureInsert(s, node, this, child, {child})
  IN IF IsAbrupt(valid) THEN valid ELSE
     LET next == O(s, child).slots.next
         reference == IF next = node THEN O(s, node).slots.next ELSE next
         s1 == WebAdopt(s, node, O(s, this).slots.doc)
         isGone == O(s1, child).slots.parent = Null
         s2 == IF isGone THEN s1 ELSE WebRemoveQuietly(s1, child)
         added == IF WebIs(s2, node, "DocumentFragment") THEN WebChildren(s2, node) ELSE <<node>>
         removed == IF isGone THEN <<>> ELSE <<child>>
         s3 == WebInsertWith(s2, node, this, reference, TRUE)
     IN Ok(IF added = <<>> /\ removed = <<>> THEN s3 ELSE WebQueueTree(s3, this, added, removed, O(s, child).slots.prev, reference), child)

Node_get_nodeType(s, this) ==
  Ok(s, IntV(CASE WebIs(s, this, "Element") -> 1
               [] WebIs(s, this, "Attr") -> 2
               [] WebIs(s, this, "CDATASection") -> 4
               [] WebIs(s, this, "Text") -> 3
               [] WebIs(s, this, "ProcessingInstruction") -> 7
               [] WebIs(s, this, "Comment") -> 8
               [] WebIs(s, this, "Document") -> 9
               [] WebIs(s, this, "DocumentType") -> 10
               [] OTHER -> 11))
Node_get_nodeName(s, this) ==
  CASE WebIs(s, this, "Element") -> Element_get_tagName(s, this)
    [] WebIs(s, this, "Attr") \/ WebIs(s, this, "DocumentType") -> Ok(s, Str(O(s, this).slots.name))
    [] WebIs(s, this, "CDATASection") -> Ok(s, SV("#cdata-section"))
    [] WebIs(s, this, "Text") -> Ok(s, SV("#text"))
    [] WebIs(s, this, "ProcessingInstruction") -> Ok(s, Str(O(s, this).slots.piTarget))
    [] WebIs(s, this, "Comment") -> Ok(s, SV("#comment"))
    [] WebIs(s, this, "Document") -> Ok(s, SV("#document"))
    [] OTHER -> Ok(s, SV("#document-fragment"))
Node_get_isConnected(s, this) == Ok(s, Bool(WebIsConnected(s, this)))
Node_get_ownerDocument(s, this) == Ok(s, IF WebIs(s, this, "Document") THEN Null ELSE O(s, this).slots.doc)
Node_getRootNode(s, this, a) == Ok(s, IF a[1]["composed"] = True THEN WebRootHost(s, this) ELSE WebRoot(s, this))
Node_get_parentNode(s, this) == Ok(s, WebLink(s, this, "parent"))
Node_get_parentElement(s, this) ==
  LET parent == WebLink(s, this, "parent") IN Ok(s, IF parent # Null /\ WebIs(s, parent, "Element") THEN parent ELSE Null)
Node_get_firstChild(s, this) == Ok(s, WebLink(s, this, "first"))
Node_get_lastChild(s, this) == Ok(s, WebLink(s, this, "last"))
Node_get_previousSibling(s, this) == Ok(s, WebLink(s, this, "prev"))
Node_get_nextSibling(s, this) == Ok(s, WebLink(s, this, "next"))
Node_hasChildNodes(s, this, a) == Ok(s, Bool(WebLink(s, this, "first") # Null))
Node_contains(s, this, a) == Ok(s, Bool(a[1] # Null /\ WebIsInclusiveAncestor(s, this, a[1])))
Node_isSameNode(s, this, a) == Ok(s, Bool(a[1] = this))

\* Node values and text content.
Node_get_nodeValue(s, this) ==
  Ok(s, CASE WebIs(s, this, "Attr") -> Str(WebAttrValue(s, this))
          [] WebIs(s, this, "CharacterData") -> Str(O(s, this).slots.data)
          [] OTHER -> Null)
Node_get_textContent(s, this) ==
  IF WebIs(s, this, "Element") \/ WebIs(s, this, "DocumentFragment")
  THEN LET texts == SelectSeq(WebInclusiveDescendants(s, this), LAMBDA x : WebIs(s, x, "Text")) IN Ok(s, Str(ConcatMap(texts, LAMBDA x : O(s, x).slots.data)))
  ELSE Node_get_nodeValue(s, this)
WebUnits(v) == IF v = Null THEN <<>> ELSE v.value
Node_set_nodeValue(s, this, v) ==
  CASE WebIs(s, this, "Attr") -> WebSetAttrValue(s, this, v)
    [] WebIs(s, this, "CharacterData") -> Ok(WebSetData(s, this, WebUnits(v)), Undefined)
    [] OTHER -> Ok(s, Undefined)
Node_set_textContent(s, this, v) ==
  IF ~WebIs(s, this, "Element") /\ ~WebIs(s, this, "DocumentFragment") THEN Node_set_nodeValue(s, this, v)
  ELSE IF WebUnits(v) = <<>> THEN Ok(WebReplaceAll(s, Null, this), Undefined)
  ELSE LET text == WebNewText(s, O(s, this).slots.doc, v.value) IN Ok(WebReplaceAll(text.s, text.v, this), Undefined)

\* Whether two nodes are equal.
WebIsEqual(s, x, y) ==
  LET this == O(s, x).slots
      other == O(s, y).slots
      Same(names) == \A name \in names : this[name] = other[name]
      children == WebChildren(s, x)
      others == WebChildren(s, y)
      Plain(attrs) == {<<attrs[i].ns, attrs[i].local, attrs[i].value>> : i \in DOMAIN attrs}
  IN /\ this.iface = other.iface
     /\ CASE WebIs(s, x, "DocumentType") -> Same({"name", "publicId", "systemId"})
          [] WebIs(s, x, "Element") -> Same({"ns", "prefix", "local"}) /\ Len(this.attrs) = Len(other.attrs) /\ Plain(this.attrs) = Plain(other.attrs)
          [] WebIs(s, x, "Attr") -> Same({"ns", "local"}) /\ WebAttrValue(s, x) = WebAttrValue(s, y)
          [] WebIs(s, x, "ProcessingInstruction") -> Same({"piTarget", "data"})
          [] WebIs(s, x, "CharacterData") -> Same({"data"})
          [] OTHER -> TRUE
     /\ Len(children) = Len(others)
     /\ \A i \in DOMAIN children : WebIsEqual(s, children[i], others[i])
Node_isEqualNode(s, this, a) == Ok(s, Bool(a[1] # Null /\ WebIsEqual(s, this, a[1])))

\* The path of nodes from a node's root to it, and whether one node precedes another in their tree.
WebPathTo(s, node, acc) == IF node = Null THEN acc ELSE WebPathTo(s, O(s, node).slots.parent, <<node>> \o acc)
WebIsPreceding(s, x, y) ==
  LET left == WebPathTo(s, x, <<>>)
      right == WebPathTo(s, y, <<>>)
      split == {i \in 1..IntegerMin(Len(left), Len(right)) : left[i] # right[i]}
  IN IF split = {} THEN Len(left) < Len(right)
     ELSE LET i == CHOOSE i \in split : \A j \in split : i <= j IN right[i] \in Range(WebSiblings(s, left[i], <<>>))
Node_compareDocumentPosition(s, this, a) ==
  LET other == a[1]
      isOtherAttr == WebIs(s, other, "Attr")
      isThisAttr == WebIs(s, this, "Attr")
      node1 == IF isOtherAttr THEN O(s, other).slots.element ELSE other
      node2 == IF isThisAttr THEN O(s, this).slots.element ELSE this
      First(attr) == LET attrs == O(s, node2).slots.attrs IN CHOOSE i \in DOMAIN attrs : attrs[i].node = attr
  IN Ok(s, IntV(CASE this = other -> 0
                  [] isOtherAttr /\ isThisAttr /\ node1 # Null /\ node1 = node2 -> 32 + (IF First(other) < First(this) THEN 2 ELSE 4)
                  [] node1 = Null \/ node2 = Null -> 33 + (IF other.id < this.id THEN 2 ELSE 4)
                  [] WebRoot(s, node1) # WebRoot(s, node2) -> 33 + (IF WebRoot(s, node1).id < WebRoot(s, node2).id THEN 2 ELSE 4)
                  [] (node1 # node2 /\ WebIsInclusiveAncestor(s, node1, node2) /\ ~isOtherAttr) \/ (node1 = node2 /\ isThisAttr) -> 10
                  [] (node1 # node2 /\ WebIsInclusiveAncestor(s, node2, node1) /\ ~isThisAttr) \/ (node1 = node2 /\ isOtherAttr) -> 20
                  [] WebIsPreceding(s, node1, node2) -> 2
                  [] OTHER -> 4))

\* Clones a node. A document's clone is its own node document.
WebCloneOne(s, node, doc, fallback) ==
  LET slots == O(s, node).slots
      made == WebInHome(s, node, LAMBDA t : WebNewDocument(t, slots.iface, slots.type, slots.contentType, slots.url))
      own == [name \in DOMAIN slots \cap {"aboutBase", "charset", "mode"} |-> slots[name]] @@ [baseOverride |-> WebBaseUrl(s, node), hasShadows |-> WebSlotOr(s, node, "hasShadows", "page" \in DOMAIN slots)]
      copied == [made EXCEPT !.s = SetSlots(@, made.v, own)]
  IN
  IF WebIs(s, node, "Document")
  THEN IF WebIsScoped(s, WebDocumentRegistry(s, node)) THEN [copied EXCEPT !.s = SetSlots(@, copied.v, [registry |-> slots.registry])] ELSE copied
  ELSE IF WebIs(s, node, "Element")
  THEN LET registry == WebCloneRegistry(s, node, doc, IF WebIsKept(s, node) THEN Null ELSE fallback)
           element == WebCreateElement(s, doc, slots.ns, slots.prefix, slots.local, WebIsValue(s, node), FALSE, registry)
           s0 == IF WebIsKept(s, node) THEN SetSlots(element.s, element.v, [isKept |-> TRUE]) ELSE element.s
           s1 == HtmlAddAttributes(s0, element.v, [i \in DOMAIN slots.attrs |-> [slots.attrs[i] EXCEPT !.node = Null]], 1)
       IN [s |-> WebCloneState(s1, node, element.v), v |-> element.v]
  ELSE WebNewNode(s, slots.iface, doc,
         CASE WebIs(s, node, "Attr") ->
                [ns |-> slots.ns, prefix |-> slots.prefix, local |-> slots.local, name |-> slots.name, value |-> WebAttrValue(s, node), element |-> Null]
           [] WebIs(s, node, "DocumentType") -> [name |-> slots.name, publicId |-> slots.publicId, systemId |-> slots.systemId]
           [] WebIs(s, node, "ProcessingInstruction") -> [piTarget |-> slots.piTarget, data |-> slots.data]
           [] WebIs(s, node, "CharacterData") -> [data |-> slots.data]
           [] OTHER -> <<>>)
\* The registry that the clone of an element or a shadow root has.
WebCloneRegistry(s, node, doc, fallback) ==
  LET own == WebRegistryOf(s, node)
      registry == IF own = Null THEN fallback ELSE own
  IN IF registry = Null \/ WebIsScoped(s, registry) THEN registry ELSE WebGlobalRegistry(s, doc)
WebClone(s, node, doc, isDeep, parent, fallback) ==
  LET copy == WebCloneOne(s, node, doc, fallback)
      below == IF WebIs(s, node, "Element") /\ WebIsKept(s, node) THEN Null ELSE fallback
      started == IF ~isDeep \/ ~WebIsHtml(s, node, {N("template")}) THEN copy.s ELSE
                 LET content == O(copy.s, copy.v).slots.content
                     whole == WebCloneEach(SetWebState(copy.s, [isMirroring |-> FALSE]), WebChildren(s, O(s, node).slots.content), O(copy.s, content).slots.doc, content, Null)
                 IN SetWebState(whole, [isMirroring |-> WebState(s).isMirroring])
      s1 == IF parent = Null THEN started ELSE WebInsert(started, copy.v, parent, Null)
      s2 == IF isDeep THEN WebCloneEach(s1, WebChildren(s1, node), IF WebIs(s1, node, "Document") THEN copy.v ELSE doc, copy.v, below) ELSE s1
  IN [s |-> IF WebState(s2).hasShadows THEN WebCloneShadow(s2, node, copy.v, doc) ELSE s2, v |-> copy.v]
WebCloneEach(s, nodes, doc, parent, fallback) ==
  LET isLeft == WebState(s).isMirroring /\ WebIsUnmirrored(s, Head(nodes))
  IN IF nodes = <<>> THEN s ELSE WebCloneEach(IF isLeft THEN s ELSE WebClone(s, Head(nodes), doc, TRUE, parent, fallback).s, Tail(nodes), doc, parent, fallback)
Node_cloneNode(s, this, a) ==
  IF WebIsShadowRoot(s, this) THEN WebThrow(s, "NotSupportedError") ELSE LET copy == WebClone(s, this, O(s, this).slots.doc, a[1] = True, Null, Null) IN Ok(copy.s, copy.v)

\* Normalizes the exclusive Text nodes among a node's descendants.
WebIsExclusiveText(s, v) == v # Null /\ WebIs(s, v, "Text") /\ ~WebIs(s, v, "CDATASection")
Node_normalize(s, this, a) ==
  Ok(WebNormalizeEach(s, SelectSeq(WebInclusiveDescendants(s, this), LAMBDA x : x # this /\ WebIsExclusiveText(s, x))), Undefined)
WebNormalizeEach(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET slots == O(s, Head(nodes)).slots IN
  IF slots.data = <<>> THEN WebNormalizeEach(WebRemove(s, Head(nodes)), Tail(nodes))
  ELSE IF ~WebIsExclusiveText(s, slots.prev) THEN WebNormalizeEach(s, Tail(nodes))
  ELSE LET length == Len(O(s, slots.prev).slots.data)
           s1 == WebReplaceData(s, slots.prev, length, 0, slots.data).s
           s2 == IF WebState(s1).ranges = <<>> THEN s1
                 ELSE WebMoveRanges(s1, [kind |-> "merge", node |-> Head(nodes), to |-> slots.prev, length |-> length, parent |-> slots.parent, index |-> WebIndex(s, Head(nodes))])
       IN WebNormalizeEach(WebRemove(s2, Head(nodes)), Tail(nodes))

\* Character data (§4.10). Offsets and counts are Numbers, of which only the first may be too large
\* for a TLA+ integer.
WebReplaceData(s, node, offset, count, data) ==
  LET old == O(s, node).slots.data
      end == IntegerMin(offset + count, Len(old))
      s1 == WebQueueRecord(s, "characterData", node, [WebMutation EXCEPT !.old = Str(old)])
      changed == SubSeq(old, 1, offset) \o data \o SubSeq(old, end + 1, Len(old))
      s2 == SetSlots(s1, node, IF "pi" \in DOMAIN O(s, node).slots THEN [data |-> changed, pi |-> Absent] ELSE [data |-> changed])
      parent == O(s, node).slots.parent
      s3 == IF parent = Null THEN s2 ELSE IF WebIs(s2, node, "Text") THEN TrailMarked(WebStyleChanged(s2, parent), node) ELSE IF WebIs(s2, node, "ProcessingInstruction") THEN SheetInstruct(s2, node) ELSE WebStyleChanged(s2, parent)
  IN Ok(IF WebState(s2).ranges = <<>> THEN s3
        ELSE WebMoveRanges(s3, [kind |-> "data", node |-> node, parent |-> Absent, offset |-> offset, count |-> end - offset, length |-> Len(data)]), Undefined)
WebSetData(s, node, data) == WebReplaceData(s, node, 0, Len(O(s, node).slots.data), data).s
\* A count of code units that is no more than those of the data.
WebCount(s, this, v) ==
  LET length == Len(O(s, this).slots.data) IN IF v.value.k = "int" /\ v.value.i <= length THEN v.value.i ELSE length
WebIsPast(s, this, v) == NumLess(NumFromInt(Len(O(s, this).slots.data)), v.value)
CharacterData_get_data(s, this) == Ok(s, Str(O(s, this).slots.data))
CharacterData_set_data(s, this, v) == Ok(WebSetData(s, this, v.value), Undefined)
CharacterData_get_length(s, this) == Ok(s, IntV(Len(O(s, this).slots.data)))
CharacterData_substringData(s, this, a) ==
  IF WebIsPast(s, this, a[1]) THEN WebThrow(s, "IndexSizeError")
  ELSE LET start == WebCount(s, this, a[1])
           data == O(s, this).slots.data
       IN Ok(s, Str(SubSeq(data, start + 1, IntegerMin(start + WebCount(s, this, a[2]), Len(data)))))
CharacterData_appendData(s, this, a) == WebReplaceData(s, this, Len(O(s, this).slots.data), 0, a[1].value)
CharacterData_insertData(s, this, a) ==
  IF WebIsPast(s, this, a[1]) THEN WebThrow(s, "IndexSizeError") ELSE WebReplaceData(s, this, WebCount(s, this, a[1]), 0, a[2].value)
CharacterData_deleteData(s, this, a) ==
  IF WebIsPast(s, this, a[1]) THEN WebThrow(s, "IndexSizeError")
  ELSE WebReplaceData(s, this, WebCount(s, this, a[1]), WebCount(s, this, a[2]), <<>>)
CharacterData_replaceData(s, this, a) ==
  IF WebIsPast(s, this, a[1]) THEN WebThrow(s, "IndexSizeError")
  ELSE WebReplaceData(s, this, WebCount(s, this, a[1]), WebCount(s, this, a[2]), a[3].value)
WebNewData(s, this, data) ==
  Ok(SetSlots(s, this, WebNodeStart(WebPage(s).document) @@ [data |-> data.value]), this)
Text_new(s, this, a) == WebNewData(s, this, a[1])
Comment_new(s, this, a) == WebNewData(s, this, a[1])
DocumentFragment_new(s, this, a) == Ok(SetSlots(s, this, WebNodeStart(WebPage(s).document)), this)
