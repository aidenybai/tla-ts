\* The members that several kinds of node share (DOM §4.2.6 to §4.2.8).
WebElementBefore(s, node) ==
  IF node = Null \/ WebIs(s, node, "Element") THEN node ELSE WebElementBefore(s, WebLink(s, node, "prev"))
WebElementChildren(s, node) == SelectSeq(WebChildren(s, node), LAMBDA child : WebIs(s, child, "Element"))
\* Converts nodes, each a node or a string, into one node, and returns the result of inserting them
\* into a fragment where there are several.
WebAsNode(s, nodes, doc) ==
  LET made == WebAsNodes(s, nodes, doc, <<>>)
      fragment == WebNewNode(made.s, "DocumentFragment", doc, <<>>)
  IN IF Len(nodes) = 1 THEN Ok(made.s, made.v[1]) ELSE WebAppendEach(fragment.s, made.v, fragment.v)
WebAsNodes(s, nodes, doc, acc) ==
  IF nodes = <<>> THEN [s |-> s, v |-> acc]
  ELSE IF IsObject(Head(nodes)) THEN WebAsNodes(s, Tail(nodes), doc, Append(acc, Head(nodes)))
  ELSE LET text == WebNewText(s, doc, Head(nodes).value) IN WebAsNodes(text.s, Tail(nodes), doc, Append(acc, text.v))
WebAppendEach(s, nodes, parent) ==
  IF nodes = <<>> THEN Ok(s, parent) ELSE
  LET added == WebPreInsert(s, Head(nodes), parent, Null) IN IF IsAbrupt(added) THEN added ELSE WebAppendEach(added.s, Tail(nodes), parent)
\* The first of a node and the siblings that a link leads to that is not among nodes, or Null.
WebViable(s, node, link, nodes) ==
  IF node = Null \/ node \notin Range(nodes) THEN node ELSE WebViable(s, WebLink(s, node, link), link, nodes)
WebDone(r) == IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)

ParentNode_get_firstElementChild(s, this) == Ok(s, WebElementFrom(s, WebLink(s, this, "first")))
ParentNode_get_lastElementChild(s, this) == Ok(s, WebElementBefore(s, WebLink(s, this, "last")))
ParentNode_get_childElementCount(s, this) == Ok(s, IntV(Len(WebElementChildren(s, this))))
ParentNode_prepend(s, this, a) ==
  LET node == WebAsNode(s, a[1], O(s, this).slots.doc) IN
  IF IsAbrupt(node) THEN node ELSE WebDone(WebPreInsert(node.s, Val(node), this, WebLink(node.s, this, "first")))
ParentNode_append(s, this, a) ==
  LET node == WebAsNode(s, a[1], O(s, this).slots.doc) IN IF IsAbrupt(node) THEN node ELSE WebDone(WebPreInsert(node.s, Val(node), this, Null))
ParentNode_replaceChildren(s, this, a) ==
  LET node == WebAsNode(s, a[1], O(s, this).slots.doc) IN IF IsAbrupt(node) THEN node ELSE
  LET valid == WebEnsureInsert(node.s, Val(node), this, Null, Range(WebChildren(node.s, this)))
  IN IF IsAbrupt(valid) THEN valid ELSE Ok(WebReplaceAll(node.s, Val(node), this), Undefined)
\* Moves a node, which keeps the state that removing it would reset.
ParentNode_moveBefore(s, this, a) ==
  LET node == a[1]
      child == IF a[2] = node THEN WebLink(s, node, "next") ELSE a[2]
      siblings == WebChildren(s, this)
      Bad == WebThrow(s, "HierarchyRequestError")
      isInDocument == WebIs(s, this, "Document")
  IN CASE WebRootHost(s, this) # WebRootHost(s, node) \/ WebIsInclusiveAncestor(s, node, this) -> Bad
       [] child # Null /\ WebLink(s, child, "parent") # this -> WebThrow(s, "NotFoundError")
       [] ~WebIs(s, node, "Element") /\ ~WebIs(s, node, "CharacterData") -> Bad
       [] WebIs(s, node, "Text") /\ isInDocument -> Bad
       [] /\ isInDocument /\ WebIs(s, node, "Element")
          /\ \/ WebHasChild(s, this, "Element", {})
             \/ child # Null /\ \E i \in DOMAIN siblings :
                  WebIs(s, siblings[i], "DocumentType") /\ i >= (CHOOSE j \in DOMAIN siblings : siblings[j] = child) -> Bad
       [] OTHER ->
            LET slots == O(s, node).slots
                s1 == WebRangesInserted(WebDropLink(IF MediaIs(s, slots.parent) THEN MediaLosing(WebBeforeRemove(s, node), slots.parent, node) ELSE WebBeforeRemove(s, node), node), this, child, 1)
                before == IF child = Null THEN O(s1, this).slots.last ELSE O(s1, child).slots.prev
                watched == IF WebState(s1).hasObservers THEN WebAddTransient(s1, node, slots.parent) ELSE s1
                s2 == WebQueueTree(WebPutLink(watched, node, this, child), slots.parent, <<>>, <<node>>, slots.prev, slots.next)
                s3 == IF WebState(s2).hasShadows THEN WebSlotsInserted(WebSlotsRemoved(s2, node, slots.parent), node, this) ELSE s2
                s4 == IF WebState(s3).definitions = <<>> \/ ~WebIsConnected(s3, this) THEN s3 ELSE WebCustomMoved(s3, WebIncludingDescendants(s3, node))
                s5 == IF WebState(s4).hasForms THEN WebControlsMoved(s4, node) ELSE s4
                s6 == IF MediaIs(s5, this) THEN MediaGained(s5, this, node) ELSE s5
                s7 == IF WebIsHtml(s6, slots.parent, {N("picture")}) THEN ImagePlaced(s6, node, slots.parent) ELSE s6
                s8 == IF WebIsHtml(s7, this, {N("picture")}) /\ slots.parent # this THEN ImagePlaced(s7, node, this) ELSE s7
            IN Ok(WebQueueTree(s8, this, <<node>>, <<>>, before, child), Undefined)

NonDocumentTypeChildNode_get_previousElementSibling(s, this) == Ok(s, WebElementBefore(s, WebLink(s, this, "prev")))
NonDocumentTypeChildNode_get_nextElementSibling(s, this) == Ok(s, WebElementFrom(s, WebLink(s, this, "next")))

ChildNode_before(s, this, a) ==
  LET parent == WebLink(s, this, "parent")
      before == WebViable(s, WebLink(s, this, "prev"), "prev", a[1])
      node == WebAsNode(s, a[1], O(s, this).slots.doc)
  IN IF parent = Null THEN Ok(s, Undefined) ELSE IF IsAbrupt(node) THEN node
     ELSE WebDone(WebPreInsert(node.s, Val(node), parent, IF before = Null THEN WebLink(node.s, parent, "first") ELSE WebLink(node.s, before, "next")))
ChildNode_after(s, this, a) ==
  LET parent == WebLink(s, this, "parent")
      after == WebViable(s, WebLink(s, this, "next"), "next", a[1])
      node == WebAsNode(s, a[1], O(s, this).slots.doc)
  IN IF parent = Null THEN Ok(s, Undefined) ELSE IF IsAbrupt(node) THEN node ELSE WebDone(WebPreInsert(node.s, Val(node), parent, after))
ChildNode_replaceWith(s, this, a) ==
  LET parent == WebLink(s, this, "parent")
      after == WebViable(s, WebLink(s, this, "next"), "next", a[1])
      node == WebAsNode(s, a[1], O(s, this).slots.doc)
  IN CASE parent = Null -> Ok(s, Undefined)
       [] IsAbrupt(node) -> node
       [] WebLink(node.s, this, "parent") = parent -> WebDone(Node_replaceChild(node.s, parent, <<Val(node), this>>))
       [] OTHER -> WebDone(WebPreInsert(node.s, Val(node), parent, after))
ChildNode_remove(s, this, a) == Ok(IF WebLink(s, this, "parent") = Null THEN s ELSE WebRemove(s, this), Undefined)
