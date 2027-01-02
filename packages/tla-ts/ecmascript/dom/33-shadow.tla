\* Shadow trees and slots (DOM §4.2.2 and §4.8). An element's slot shadow is its shadow root, whose
\* slots are host, mode, assignment, delegates, clonable, serializable, isDeclarative and
\* isAvailable. A slot's nodes are its assigned nodes and manual its manually assigned ones, and a
\* slottable's assigned is its slot. The agent's hasShadows is FALSE until an element is a host.
WebShadowOf(s, node) == WebLink(s, node, "shadow")
WebIncludingDescendants(s, root) ==
  LET nodes == WebInclusiveDescendants(s, root) IN
  IF ~WebState(s).hasShadows THEN nodes
  ELSE ConcatMap(nodes, LAMBDA x : IF WebShadowOf(s, x) = Null THEN <<x>> ELSE <<x>> \o WebIncludingDescendants(s, WebShadowOf(s, x)))
WebShadowHosts ==
  {N("article"), N("aside"), N("blockquote"), N("body"), N("div"), N("footer"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"),
   N("header"), N("main"), N("nav"), N("p"), N("section"), N("span")}
\* Attaches a shadow root, whose value is the root.
WebAttachShadow(s, element, init, registry) ==
  LET slots == O(s, element).slots
      known == WebShadowOf(s, element)
      definition == WebDefinitionFor(s, element)
      root == WebNewNode(s, "ShadowRoot", slots.doc, init @@ WebRegistrySlot(s, slots.doc, registry) @@ [host |-> element, isDeclarative |-> FALSE, listeners |-> <<>>, handlers |-> <<>>,
                         isAvailable |-> WebCustomState(s, element) \in {"precustomized", "custom"}])
  IN CASE slots.ns # WebHtmlNamespace \/ (slots.local \notin WebShadowHosts /\ ~WebIsCustomName(slots.local)) -> WebThrow(s, "NotSupportedError")
       [] definition # 0 /\ WebState(s).definitions[definition].isShadowless -> WebThrow(s, "NotSupportedError")
       [] known = Null -> Ok(SetWebState(SetSlots(root.s, element, [shadow |-> root.v]), [hasShadows |-> TRUE]), root.v)
       [] ~O(s, known).slots.isDeclarative \/ O(s, known).slots.mode # init.mode -> WebThrow(s, "NotSupportedError")
       [] OTHER -> Ok(SetSlots(WebRemoveEach(s, WebChildren(s, known)), known, [isDeclarative |-> FALSE]), known)
Element_attachShadow(s, this, a) ==
  LET doc == O(s, this).slots.doc
      registry == IF "customElementRegistry" \in DOMAIN a[1] THEN a[1]["customElementRegistry"] ELSE WebDocumentRegistry(s, doc)
  IN IF WebIsForeignRegistry(s, registry, doc) THEN WebThrow(s, "NotSupportedError") ELSE WebMarkInternal(this, WebAttachShadow(s, this, [mode |-> IF a[1]["mode"] = SV("open") THEN "open" ELSE "closed",
                                 assignment |-> IF a[1]["slotAssignment"] = SV("manual") THEN "manual" ELSE "named",
                                 delegates |-> a[1]["delegatesFocus"], clonable |-> a[1]["clonable"], serializable |-> a[1]["serializable"]], registry))
\* A shadow root that a custom element's internals may tell of.
WebMarkInternal(element, r) == IF IsAbrupt(r) \/ WebCustomState(r.s, element) \in {"precustomized", "custom"} THEN r ELSE Ok(SetSlots(r.s, Val(r), [isInternal |-> FALSE]), Val(r))
Element_get_shadowRoot(s, this) ==
  LET shadow == WebShadowOf(s, this) IN Ok(s, IF shadow = Null \/ O(s, shadow).slots.mode = "closed" THEN Null ELSE shadow)
ShadowRoot_get_mode(s, this) == Ok(s, IF O(s, this).slots.mode = "open" THEN SV("open") ELSE SV("closed"))
ShadowRoot_get_host(s, this) == Ok(s, O(s, this).slots.host)
ShadowRoot_get_delegatesFocus(s, this) == Ok(s, O(s, this).slots.delegates)
ShadowRoot_get_slotAssignment(s, this) == Ok(s, IF O(s, this).slots.assignment = "manual" THEN SV("manual") ELSE SV("named"))
ShadowRoot_get_clonable(s, this) == Ok(s, O(s, this).slots.clonable)
ShadowRoot_get_serializable(s, this) == Ok(s, O(s, this).slots.serializable)

\* Finding slots and slottables (§4.2.2.3).
WebIsSlot(s, node) == WebIsHtml(s, node, {N("slot")})
WebIsSlottable(s, node) == WebIs(s, node, "Element") \/ WebIs(s, node, "Text")
WebSlotNodes(s, slot) == LET slots == O(s, slot).slots IN IF "nodes" \in DOMAIN slots THEN slots.nodes ELSE <<>>
WebManualNodes(s, slot) == LET slots == O(s, slot).slots IN IF "manual" \in DOMAIN slots THEN slots.manual ELSE <<>>
WebNameIn(s, node, attribute) ==
  LET name == IF WebIs(s, node, "Element") THEN WebAttrOrAbsent(s, node, attribute) ELSE Absent IN IF name = Absent THEN <<>> ELSE name
WebSlotsIn(s, root) == SelectSeq(WebInclusiveDescendants(s, root), LAMBDA x : WebIsSlot(s, x))
WebFindSlot(s, node, isOpen) ==
  LET parent == WebLink(s, node, "parent")
      shadow == IF parent = Null THEN Null ELSE WebShadowOf(s, parent)
      isManual == O(s, shadow).slots.assignment = "manual"
      name == WebNameIn(s, node, N("slot"))
      found == SelectSeq(WebSlotsIn(s, shadow), LAMBDA slot :
                 IF isManual THEN node \in Range(WebManualNodes(s, slot)) ELSE WebNameIn(s, slot, N("name")) = name)
  IN IF shadow = Null THEN Null ELSE IF (isOpen /\ O(s, shadow).slots.mode # "open") \/ found = <<>> THEN Null ELSE found[1]
WebFindSlottables(s, slot) ==
  LET root == WebRoot(s, slot)
      host == O(s, root).slots.host
  IN IF ~WebIsShadowRoot(s, root) THEN <<>>
     ELSE IF O(s, root).slots.assignment = "manual" THEN SelectSeq(WebManualNodes(s, slot), LAMBDA x : WebLink(s, x, "parent") = host)
     ELSE SelectSeq(WebChildren(s, host), LAMBDA x : WebIsSlottable(s, x) /\ WebFindSlot(s, x, FALSE) = slot)
WebFlatSlottables(s, slot) ==
  LET found == WebFindSlottables(s, slot)
      nodes == IF found = <<>> THEN SelectSeq(WebChildren(s, slot), LAMBDA x : WebIsSlottable(s, x)) ELSE found
  IN IF ~WebIsShadowRoot(s, WebRoot(s, slot)) THEN <<>>
     ELSE ConcatMap(nodes, LAMBDA x : IF WebIsSlot(s, x) /\ WebIsShadowRoot(s, WebRoot(s, x)) THEN WebFlatSlottables(s, x) ELSE <<x>>)
Slottable_get_assignedSlot(s, this) == Ok(s, WebFindSlot(s, this, TRUE))
WebAssignedList(s, this, options) == IF options["flatten"] = True THEN WebFlatSlottables(s, this) ELSE WebSlotNodes(s, this)
HTMLSlotElement_assignedNodes(s, this, a) == CreateArrayFromList(s, WebAssignedList(s, this, a[1]))
HTMLSlotElement_assignedElements(s, this, a) ==
  CreateArrayFromList(s, SelectSeq(WebAssignedList(s, this, a[1]), LAMBDA x : WebIs(s, x, "Element")))
HTMLSlotElement_assign(s, this, a) ==
  LET nodes == WebUnique(a[1], 1, <<>>)
      s2 == WebTakeManual(WebDropManual(s, WebManualNodes(s, this)), nodes, this)
      \* A slot of another tree that lost a node notices it too, as in every browser.
      others == SelectSeq([i \in DOMAIN nodes |-> WebLink(s, nodes[i], "manualSlot")] \o <<>>, LAMBDA other : other # Null /\ WebRoot(s, other) # WebRoot(s, this))
  IN Ok(WebAssignEach(WebAssignTree(SetSlots(s2, this, [manual |-> nodes]), WebRoot(s, this)), others), Undefined)
WebUnique(list, i, acc) == IF i > Len(list) THEN acc ELSE WebUnique(list, i + 1, IF list[i] \in Range(acc) THEN acc ELSE Append(acc, list[i]))
WebDropManual(s, nodes) == IF nodes = <<>> THEN s ELSE WebDropManual(SetSlots(s, Head(nodes), [manualSlot |-> Null]), Tail(nodes))
WebTakeManual(s, nodes, slot) ==
  IF nodes = <<>> THEN s ELSE
  LET other == WebLink(s, Head(nodes), "manualSlot")
      s1 == IF other = Null \/ other = slot THEN s ELSE SetSlots(s, other, [manual |-> SelectSeq(WebManualNodes(s, other), LAMBDA x : x # Head(nodes))])
  IN WebTakeManual(SetSlots(s1, Head(nodes), [manualSlot |-> slot]), Tail(nodes), slot)

\* Assigning slottables, and signaling a slot's change (§4.2.2.4 and §4.2.2.5).
WebAssign(s, slot) ==
  LET old == WebSlotNodes(s, slot)
      nodes == WebFindSlottables(s, slot)
      gone == SelectSeq(old, LAMBDA x : x \notin Range(nodes) /\ WebLink(s, x, "assigned") = slot)
      s1 == SetSlots(WebSignalSlot(s, slot), slot, [nodes |-> nodes])
  IN IF nodes = old THEN s ELSE WebLinkSlots(WebLinkSlots(s1, gone, Null), nodes, slot)
WebLinkSlots(s, nodes, slot) == IF nodes = <<>> THEN s ELSE WebLinkSlots(SetSlots(s, Head(nodes), [assigned |-> slot]), Tail(nodes), slot)
WebAssignEach(s, slots) == IF slots = <<>> THEN s ELSE WebAssignEach(WebAssign(s, Head(slots)), Tail(slots))
WebAssignTree(s, root) == WebAssignEach(s, WebSlotsIn(s, root))
WebAssignFor(s, node) == LET slot == WebFindSlot(s, node, FALSE) IN IF slot = Null THEN s ELSE WebAssign(s, slot)
WebSignalSlot(s, slot) ==
  WebQueueNotify(IF slot \in Range(WebState(s).signals) THEN s ELSE SetWebState(s, [signals |-> Append(WebState(s).signals, slot)]))
WebFireSlots(s, slots) ==
  IF slots = <<>> THEN s ELSE WebFireSlots(WebFireWith(s, Head(slots), "Event", N("slotchange"), [bubbles |-> True]).s, Tail(slots))
\* What a slot's fallback content does to it when the content changes.
WebFallbackChanged(s, parent) ==
  IF WebIsSlot(s, parent) /\ WebIsShadowRoot(s, WebRoot(s, parent)) /\ WebSlotNodes(s, parent) = <<>> THEN WebSignalSlot(s, parent) ELSE s
WebSlotsInserted(s, node, parent) ==
  LET shadow == WebShadowOf(s, parent)
      \* Browsers also do this for a manually assigned node, as the web platform tests expect.
      s1 == IF shadow = Null \/ ~WebIsSlottable(s, node) THEN s ELSE WebAssignFor(s, node)
      s2 == WebFallbackChanged(s1, parent)
      hasSlots == WebSlotsIn(s, node) # <<>>
  IN IF hasSlots THEN WebAssignTree(s2, WebRoot(s2, node)) ELSE s2
WebSlotsRemoved(s, node, parent) ==
  LET slot == WebLink(s, node, "assigned")
      s1 == IF slot = Null THEN s ELSE WebAssign(s, slot)
      s2 == WebFallbackChanged(s1, parent)
  IN IF WebSlotsIn(s, node) = <<>> THEN s2 ELSE WebAssignTree(WebAssignTree(s2, WebRoot(s2, parent)), node)
WebSlotAttrChanged(s, element, local) ==
  LET slot == WebLink(s, element, "assigned")
      s1 == IF slot = Null THEN s ELSE WebAssign(s, slot)
  IN CASE local = N("name") /\ WebIsSlot(s, element) -> WebAssignTree(s, WebRoot(s, element))
       [] local = N("slot") -> WebAssignFor(s1, element)
       [] OTHER -> s
\* Copies a clonable shadow root and its content to an element's clone.
WebCloneShadow(s, node, copy, doc) ==
  LET shadow == WebShadowOf(s, node)
      slots == O(s, shadow).slots
      made == WebAttachShadow(s, copy, [name \in {"mode", "assignment", "delegates", "clonable", "serializable"} |-> slots[name]], WebCloneRegistry(s, shadow, doc, Null))
      root == Val(made)
  IN IF shadow = Null THEN s ELSE IF slots.clonable # True THEN s
     ELSE WebCloneEach(SetSlots(made.s, root, [isDeclarative |-> slots.isDeclarative, isKept |-> WebIsKept(s, shadow)]), WebChildren(s, shadow), doc, root, Null)
