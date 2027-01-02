\* The commands that put elements into an editing host (execCommand §8.4 to §8.6).
InsertKinds == (N("inserthtml") :> <<>>) @@ (N("insertimage") :> <<>>) @@ (N("inserthorizontalrule") :> N("insertHorizontalRule"))
InsertHeadings == {N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6")}
InsertInline ==
  {N("a"), N("abbr"), N("b"), N("bdi"), N("bdo"), N("cite"), N("code"), N("dfn"), N("em"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"), N("i"), N("kbd"), N("mark"), N("p"), N("pre"), N("q"), N("rp"),
   N("rt"), N("ruby"), N("s"), N("samp"), N("small"), N("span"), N("strong"), N("sub"), N("sup"), N("u"), N("var"), N("acronym"), N("listing"), N("strike"), N("xmp"), N("big"), N("blink"), N("font"),
   N("marquee"), N("nobr"), N("tt")}
InsertLists == {N("dir"), N("ol"), N("ul")}
InsertCells == {N("td"), N("th")}
InsertTables == {N("caption"), N("col"), N("colgroup"), N("tbody"), N("tfoot"), N("thead"), N("tr")} \cup InsertCells
\* The only children of some elements.
InsertOnly ==
  (N("colgroup") :> {N("col")}) @@ (N("table") :> InsertTables) @@ (N("tbody") :> InsertCells \cup {N("tr")}) @@ (N("tfoot") :> InsertCells \cup {N("tr")}) @@ (N("thead") :> InsertCells \cup {N("tr")})
  @@ (N("tr") :> InsertCells) @@ (N("dl") :> {N("dt"), N("dd")}) @@ (N("dir") :> InsertLists \cup {N("li")}) @@ (N("ol") :> InsertLists \cup {N("li")}) @@ (N("ul") :> InsertLists \cup {N("li")})
  @@ (N("hgroup") :> InsertHeadings)
\* Whether an element with a name, or a text for Absent, may be a child of a node.
InsertAllows(s, child, parent) ==
  LET local == IF WebIs(s, parent, "Element") THEN O(s, parent).slots.local ELSE <<>>
      ups == DressUps(s, parent)
      IsUnder(locals) == \E i \in DOMAIN ups : WebIsHtml(s, ups[i], locals)
  IN CASE ~WebIsHtml(s, parent, {local}) -> TRUE
       [] child = Absent -> local \notin {N("colgroup"), N("table"), N("tbody"), N("tfoot"), N("thead"), N("tr")}
       [] local \in {N("script"), N("style"), N("plaintext"), N("xmp")} -> FALSE
       [] (child = N("a") /\ IsUnder({N("a")})) \/ (child \in DressProhibited /\ IsUnder(InsertInline)) \/ (child \in InsertHeadings /\ IsUnder(InsertHeadings)) -> FALSE
       [] local \in DOMAIN InsertOnly -> child \in InsertOnly[local]
       [] child \in {N("body"), N("frame"), N("frameset"), N("head"), N("html")} \cup InsertTables -> FALSE
       [] child \in {N("dd"), N("dt"), N("li")} -> FALSE
       [] OTHER -> ~(child = N("nobr") /\ local = N("nobr"))
InsertFits(s, node, parent) ==
  CASE WebIs(s, node, "Text") -> DressIsBlank(s, node) \/ InsertAllows(s, Absent, parent) [] WebIs(s, node, "Element") -> ~WebIsHtml(s, node, {O(s, node).slots.local}) \/ InsertAllows(s, O(s, node).slots.local, parent) [] OTHER -> TRUE
\* Whether a node may be a child of an element with a name.
InsertFitsIn(s, node, name) ==
  LET local == IF WebIs(s, node, "Element") THEN O(s, node).slots.local ELSE <<>> IN
  CASE ~WebIsHtml(s, node, {local}) -> ~WebIs(s, node, "Text") \/ name \notin DOMAIN InsertOnly \/ name \notin InsertTables \cup {N("table")} \/ DressIsBlank(s, node)
    [] name \in DOMAIN InsertOnly -> local \in InsertOnly[name]
    [] local \in {N("body"), N("frame"), N("frameset"), N("head"), N("html"), N("dd"), N("dt"), N("li")} \cup InsertTables -> FALSE
    [] OTHER -> ~(local \in DressProhibited /\ name \in InsertInline)
\* Splits the ancestors that may not have a node, or makes it a paragraph where none may.
InsertFixed(s, c, node) ==
  LET parent == O(s, node).slots.parent
      ups == SelectSeq(DressUps(s, parent), LAMBDA up : CaretHost(s, up) = c.host)
      plain == WebSlotOr(s, O(s, c.host).slots.doc, "paragraphs", N("div"))
      renamed == DressRenamed(s, c, node, plain)
      split == BlockSplit(s, c, <<node>>)
      Spread(state, kid) == IF DressFits(state, kid) THEN state ELSE BlockSplit(state, c, <<kid>>)
  IN IF parent = Null THEN s ELSE IF ~DressIsEditable(s, c, node) \/ InsertFits(s, node, parent) THEN s
     ELSE IF \E i \in DOMAIN ups : InsertFits(s, node, ups[i]) THEN IF split = s THEN s ELSE InsertFixed(split, c, node)
     ELSE IF DressFits(s, node) \/ WebIsHtml(s, node, {plain}) \/ ~InsertAllows(s, N("p"), c.host) THEN s
     ELSE WebFold(Spread, InsertFixed(renamed.s, c, renamed.v), WebChildren(s, node))
\* Puts a node, or those of a fragment, at a point of a host, as [s, at], where at is the caret's new place.
InsertPut(s, host, point, node, isLoose) ==
  LET c == [host |-> host]
      isText == WebIs(s, point.node, "Text")
      size == IF isText THEN Len(O(s, point.node).slots.data) ELSE 0
      parent == O(s, point.node).slots.parent
      halved == WebSplitText(s, point.node, point.offset)
      cut == IF isText /\ point.offset \notin {0, size} THEN halved.s ELSE s
      into == IF isText THEN parent ELSE point.node
      offset == IF ~isText THEN point.offset ELSE WebIndex(s, point.node) + (IF point.offset = 0 THEN 0 ELSE 1)
      kids == WebChildren(cut, into)
      rest == SubSeq(kids, offset + 1, Len(kids))
      isBreak == Len(rest) = 1 /\ (IF Len(rest) = 1 THEN WebIsHtml(cut, rest[1], {N("br")}) ELSE FALSE) /\ isLoose
      isBroken == offset = 0 \/ (IF offset = 0 THEN FALSE ELSE WebIsHtml(cut, kids[offset], {N("br")}))
      bare == DressFresh(IF isBreak /\ isBroken THEN WebRemove(cut, rest[1]) ELSE cut, host)
      nodes == IF WebIs(s, node, "DocumentFragment") THEN WebChildren(s, node) ELSE <<node>>
      below == IF WebIs(s, node, "DocumentFragment") THEN WebDescendants(s, node) ELSE WebInclusiveDescendants(s, node)
      put == WebInsert(bare, node, into, IF rest = <<>> \/ (isBreak /\ isBroken) THEN Null ELSE rest[1])
      last == nodes[Len(nodes)]
      fixed == WebFold(LAMBDA state, one : InsertFixed(DressFresh(state, host), c, one), put, below)
      left == IF WebIsConnected(fixed, last) THEN last ELSE Null
  IN IF nodes = <<>> THEN [s |-> s, at |-> point] ELSE [s |-> fixed, at |-> IF left = Null THEN WebPoint(host, WebNodeLength(fixed, host)) ELSE WebPoint(O(fixed, left).slots.parent, WebIndex(fixed, left) + 1)]
\* Runs a command that puts something into a host, as [s, v].
InsertRun(s, c, text) ==
  LET cleared == EditCleared(s, c.host)
      point == O(cleared, WebPage(cleared).selected).slots.start
      parsed == HtmlContextual(cleared, point.node, [text |-> text, options |-> [runScripts |-> True]])
      made == DressMade(cleared, c, IF c.name = N("insertimage") THEN N("img") ELSE N("hr"))
      sourced == IF c.name = N("insertimage") THEN WebSetText(made.s, made.v, N("src"), text).s ELSE made.s
      put == IF c.name = N("inserthtml") THEN InsertPut(parsed.s, c.host, point, Val(parsed), TRUE) ELSE InsertPut(sourced, c.host, point, made.v, c.name = N("insertimage"))
  IN IF c.name = N("insertimage") /\ text = <<>> THEN [s |-> s, v |-> False] ELSE [s |-> EditFire(EditAt(put.s, put.at), c.host, N("input"), InsertKinds[c.name], Absent).s, v |-> True]
