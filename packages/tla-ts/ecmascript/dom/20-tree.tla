\* Node trees (DOM §4.2). A node's slots link it to its tree: parent, prev, next, first and last,
\* each a node or Null, and doc, its node document. An element also has ns, its namespace, and
\* local, its local name, as code units, and a shadow root has host and mode.
WebLink(s, node, name) == LET slots == O(s, node).slots IN IF name \in DOMAIN slots THEN slots[name] ELSE Null
WebIsNode(s, v) == WebIs(s, v, "Node")
WebIsShadowRoot(s, v) == WebIs(s, v, "ShadowRoot")
WebRoot(s, node) == LET parent == WebLink(s, node, "parent") IN IF parent = Null THEN node ELSE WebRoot(s, parent)
\* The parent of a node in the shadow-including tree, where a shadow root's is its host.
WebIncludingParent(s, node) ==
  LET parent == WebLink(s, node, "parent") IN IF parent = Null /\ WebIsShadowRoot(s, node) THEN WebLink(s, node, "host") ELSE parent
WebIsIncludingAncestor(s, ancestor, node) ==
  IF node = Null THEN FALSE ELSE node = ancestor \/ WebIsIncludingAncestor(s, ancestor, WebIncludingParent(s, node))
\* The retargeting algorithm (§4.2.2).
WebRetarget(s, a, b) ==
  IF ~WebIsNode(s, a) THEN a ELSE
  LET root == WebRoot(s, a) IN
  IF ~WebIsShadowRoot(s, root) \/ (WebIsNode(s, b) /\ WebIsIncludingAncestor(s, root, b)) THEN a
  ELSE WebRetarget(s, WebLink(s, root, "host"), b)

WebHtmlNamespace == SV("http://www.w3.org/1999/xhtml")
WebIsHtml(s, node, names) ==
  WebIs(s, node, "Element") /\ O(s, node).slots.ns = WebHtmlNamespace /\ O(s, node).slots.local \in names
\* The first of a node and its next siblings that is an element, and that is one of some HTML ones.
WebElementFrom(s, node) ==
  IF node = Null \/ WebIs(s, node, "Element") THEN node ELSE WebElementFrom(s, WebLink(s, node, "next"))
WebHtmlFrom(s, node, names) ==
  IF node = Null \/ WebIsHtml(s, node, names) THEN node ELSE WebHtmlFrom(s, WebLink(s, node, "next"), names)
WebDocumentElement(s, doc) == WebElementFrom(s, WebLink(s, doc, "first"))
\* The body element (HTML §3.1.4).
\* The body element that gives its overflow, writing mode and background to the viewport, which a frameset before it doesn't replace.
WebTrueBody(s, doc) ==
  LET root == WebDocumentElement(s, doc) IN IF root = Null \/ ~WebIsHtml(s, root, {N("html")}) THEN Null ELSE WebHtmlFrom(s, WebLink(s, root, "first"), {N("body")})
WebBody(s, doc) ==
  LET root == WebDocumentElement(s, doc) IN
  IF root = Null \/ ~WebIsHtml(s, root, {N("html")}) THEN Null
  ELSE WebHtmlFrom(s, WebLink(s, root, "first"), {N("body"), N("frameset")})
