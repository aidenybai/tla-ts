\* The commands that style text (execCommand §5.1 and §5.2). What a command is run with is [name, isCss, host]: its name, the document's CSS
\* styling flag and the editing host. A value is a text, or Absent.
DressProperties ==
  (N("backcolor") :> N("background-color")) @@ (N("hilitecolor") :> N("background-color")) @@ (N("bold") :> N("font-weight")) @@ (N("fontname") :> N("font-family"))
  @@ (N("fontsize") :> N("font-size")) @@ (N("forecolor") :> N("color")) @@ (N("italic") :> N("font-style"))
DressActive ==
  (N("bold") :> {N("bold"), N("600"), N("700"), N("800"), N("900")}) @@ (N("italic") :> {N("italic"), N("oblique")}) @@ (N("strikethrough") :> {N("line-through")})
  @@ (N("subscript") :> {N("subscript")}) @@ (N("superscript") :> {N("superscript")}) @@ (N("underline") :> {N("underline")})
DressValued == {N("backcolor"), N("fontname"), N("fontsize"), N("forecolor"), N("hilitecolor")}
DressColored == {N("backcolor"), N("forecolor"), N("hilitecolor")}
DressLinked == {N("createlink"), N("unlink")}
DressRaised == {N("subscript"), N("superscript")}
DressLines == (N("strikethrough") :> N("line-through")) @@ (N("underline") :> N("underline"))
DressNames == DOMAIN DressActive \cup DressValued \cup DressLinked \cup {N("removeformat")}
DressSizes == <<N("x-small"), N("small"), N("medium"), N("large"), N("x-large"), N("xx-large"), N("xxx-large")>>
DressPixels == <<10, 13, 16, 18, 24, 32, 48>>
DressInputs ==
  (N("backcolor") :> N("formatBackColor")) @@ (N("hilitecolor") :> N("formatBackColor")) @@ (N("bold") :> N("formatBold")) @@ (N("fontname") :> N("formatFontName"))
  @@ (N("forecolor") :> N("formatFontColor")) @@ (N("italic") :> N("formatItalic")) @@ (N("strikethrough") :> N("formatStrikeThrough")) @@ (N("subscript") :> N("formatSubscript"))
  @@ (N("superscript") :> N("formatSuperscript")) @@ (N("underline") :> N("formatUnderline")) @@ (N("removeformat") :> N("formatRemove")) @@ (N("createlink") :> N("insertLink"))
\* The names of §4.2 and §5.1.
DressProhibited ==
  {N("address"), N("article"), N("aside"), N("blockquote"), N("caption"), N("center"), N("col"), N("colgroup"), N("dd"), N("details"), N("dir"), N("div"), N("dl"), N("dt"), N("fieldset"), N("figcaption"),
   N("figure"), N("footer"), N("form"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"), N("header"), N("hgroup"), N("hr"), N("li"), N("listing"), N("menu"), N("nav"), N("ol"), N("p"), N("plaintext"),
   N("pre"), N("section"), N("summary"), N("table"), N("tbody"), N("td"), N("tfoot"), N("th"), N("thead"), N("tr"), N("ul"), N("xmp")}
DressModifiable == {N("a"), N("b"), N("em"), N("font"), N("i"), N("s"), N("span"), N("strike"), N("strong"), N("sub"), N("sup"), N("u")}
DressRemovable ==
  {N("abbr"), N("acronym"), N("b"), N("bdi"), N("bdo"), N("big"), N("blink"), N("cite"), N("code"), N("dfn"), N("em"), N("font"), N("i"), N("ins"), N("kbd"), N("mark"), N("nobr"), N("q"), N("s"), N("samp"),
   N("small"), N("span"), N("strike"), N("strong"), N("sub"), N("sup"), N("tt"), N("u"), N("var")}

DressElement(s, node) == IF node = Null THEN Null ELSE IF WebIs(s, node, "Element") THEN node ELSE LET parent == O(s, node).slots.parent IN IF parent = Null THEN Null ELSE IF WebIs(s, parent, "Element") THEN parent ELSE Null
DressUps(s, element) == IF element = Null THEN <<>> ELSE <<element>> \o DressUps(s, WebParentElement(s, element))
DressIsEditable(s, c, node) == node # c.host /\ CaretHost(s, node) = c.host
DressFits(s, node) == ~WebIsHtml(s, node, DressProhibited)
\* The state with its styles at hand, which each question after it then finds.
DressFresh(s, node) == LET element == DressElement(s, node) IN IF element = Null THEN s ELSE CssReady(s, element).s
DressUsed(s, element, property) ==
  LET ready == CssReady(s, element)
      target == LayoutTarget(element)
      text == CssComputed(ready.s, ready.cx, target, property)
  IN IF CssNeedsInk(property, text) THEN CssInkSettled(property, text, PseudoInk(ready.s, ready.cx, IF property = N("color") THEN CssParentOf(ready.s, target) ELSE target)) ELSE text
DressIsBlock(s, node) == IF WebIs(s, node, "Element") THEN DressUsed(s, node, N("display")) \notin {N("inline"), N("inline-block"), N("inline-table"), N("none")} ELSE ~WebIs(s, node, "CharacterData")

\* What is visible (§4.2), by the nodes before and after one in its block.
DressIsBlank(s, node) ==
  LET units == O(s, node).slots.data
      kept == IF O(s, node).slots.parent = Null THEN N("collapse") ELSE DressUsed(s, O(s, node).slots.parent, N("white-space-collapse"))
  IN WebIs(s, node, "Text") /\ (units = <<>> \/ (kept \in {N("collapse"), N("preserve-breaks")} /\ Range(units) \subseteq (IF kept = N("collapse") THEN {9, 10, 13, 32} ELSE {9, 13, 32})))
DressBlockOf(s, node) == LET parent == O(s, node).slots.parent IN IF parent = Null THEN node ELSE IF DressIsBlock(s, parent) THEN parent ELSE DressBlockOf(s, parent)
\* Whether a line has something on a side of its node, up to a br element or the edge of a block: "text", "break" or "edge".
DressBeside(s, nodes, i, step) ==
  LET node == nodes[i] IN
  IF i \notin DOMAIN nodes THEN "edge" ELSE IF WebIsHtml(s, node, {N("br")}) THEN "break"
  ELSE IF WebIsHtml(s, node, {N("img")}) \/ (WebIs(s, node, "Text") /\ ~DressIsBlank(s, node)) THEN "text"
  ELSE IF WebIs(s, node, "Element") /\ DressIsBlock(s, node) THEN "edge" ELSE DressBeside(s, nodes, i + step, step)
DressSides(s, node) ==
  LET nodes == WebDescendants(s, DressBlockOf(s, node))
      i == WebIndexIn(nodes, node)
  IN <<DressBeside(s, nodes, i - 1, -1), DressBeside(s, nodes, i + 1, 1)>>
DressIsIdleBreak(s, node) == WebIsHtml(s, node, {N("br")}) /\ (LET sides == DressSides(s, node) IN sides[1] = "text" /\ sides[2] = "edge")
DressIsSeen(s, node) ==
  CASE WebIs(s, node, "Text") -> ~DressIsBlank(s, node) \/ (O(s, node).slots.data # <<>> /\ DressSides(s, node) = <<"text", "text">>)
    [] WebIs(s, node, "Element") -> IF WebIsHtml(s, node, {N("img")}) THEN TRUE ELSE IF WebIsHtml(s, node, {N("br")}) THEN ~DressIsIdleBreak(s, node) ELSE DressIsBlock(s, node)
    [] OTHER -> FALSE
DressIsVisible(s, node) ==
  /\ \A up \in Range(DressUps(s, DressElement(s, node))) : DressUsed(s, up, N("display")) # N("none")
  /\ \E one \in Range(WebInclusiveDescendants(s, node)) : DressIsSeen(s, one)

\* Values.
DressColorOf(text) == LET color == CssColorOfText(text, CssAbsolute) IN IF color = Absent THEN Absent ELSE CssColorText(color)
DressLevel(name, value) ==
  CASE name = N("bold") /\ value = N("bold") -> N("700") [] name = N("bold") /\ value = N("normal") -> N("400") [] name \in DressColored -> DressColorOf(value) [] OTHER -> value
DressIsSame(name, value, other) == IF value = Absent \/ other = Absent THEN value = other ELSE DressLevel(name, value) = DressLevel(name, other)
DressInPixels(value) == LET i == WebIndexIn(DressSizes, value) IN IF value = Absent THEN Absent ELSE IF i = 0 THEN value ELSE IntUnits(DressPixels[i]) \o N("px")
DressIsNear(name, value, other) == DressIsSame(name, value, other) \/ (name = N("fontsize") /\ DressInPixels(value) = DressInPixels(other))
DressBlock(s, element) == LET text == WebAttrOrAbsent(s, element, N("style")) IN IF text = Absent THEN <<>> ELSE CssInlineBlock(s, element, text)
DressGround(s, element) ==
  LET text == DressUsed(s, element, N("background-color"))
      parent == WebParentElement(s, element)
      color == CssColorOfText(text, CssAbsolute)
      isClear == IF color = Absent THEN FALSE ELSE color.alpha = PosZero
  IN IF isClear /\ parent # Null THEN DressGround(s, parent) ELSE text
\* The effective command value.
DressEffective(s, name, node) ==
  LET element == DressElement(s, node)
      ups == DressUps(s, element)
      links == SelectSeq(ups, LAMBDA up : WebIsHtml(s, up, {N("a")}) /\ WebHasAttr(s, up, N("href")))
      blocks == SelectSeq([i \in DOMAIN ups |-> i] \o <<>>, LAMBDA i : DressIsBlock(s, ups[i]))
      inline == IF blocks = <<>> THEN ups ELSE SubSeq(ups, 1, blocks[1] - 1)
      IsInside(local) == \E i \in DOMAIN inline : WebIsHtml(s, inline[i], {local})
  IN CASE element = Null -> Absent
       [] name \in DressLinked -> IF links = <<>> THEN Absent ELSE WebAttrOr(s, links[1], N("href"), <<>>)
       [] name \in {N("backcolor"), N("hilitecolor")} -> DressGround(s, element)
       [] name \in DressRaised -> IF IsInside(N("sub")) /\ IsInside(N("sup")) THEN N("mixed") ELSE IF IsInside(N("sub")) THEN N("subscript") ELSE IF IsInside(N("sup")) THEN N("superscript") ELSE Absent
       [] name \in DOMAIN DressLines -> IF \E up \in Range(ups) : FetchFind(DressUsed(s, up, N("text-decoration-line")), DressLines[name], 1) # 0 THEN DressLines[name] ELSE Absent
       [] OTHER -> DressUsed(s, element, DressProperties[name])
\* The specified command value of an element.
DressSpecified(s, name, element) ==
  LET block == DressBlock(s, element)
      Given(list, property) == LET one == WebStyleFind(list, property) IN IF one = Absent THEN Absent ELSE one.value
      Is(locals) == WebIsHtml(s, element, locals)
      line == Given(block, N("text-decoration-line"))
      own == Given(block, DressProperties[name])
      hint == IF Is({N("font")}) THEN Given(CssHtmlHints(s, element), DressProperties[name]) ELSE Absent
  IN CASE name \in {N("backcolor"), N("hilitecolor")} /\ DressUsed(s, element, N("display")) # N("inline") -> Absent
       [] name \in DressLinked -> IF Is({N("a")}) /\ WebHasAttr(s, element, N("href")) THEN WebAttrOr(s, element, N("href"), <<>>) ELSE Absent
       [] name \in DressRaised -> IF Is({N("sup")}) THEN N("superscript") ELSE IF Is({N("sub")}) THEN N("subscript") ELSE Absent
       [] name \in DOMAIN DressLines ->
            IF line # Absent THEN IF FetchFind(line, DressLines[name], 1) # 0 THEN DressLines[name] ELSE Absent
            ELSE IF Is(IF name = N("underline") THEN {N("u")} ELSE {N("s"), N("strike")}) THEN DressLines[name] ELSE Absent
       [] own # Absent -> own
       [] hint # Absent -> hint
       [] name = N("bold") /\ Is({N("b"), N("strong")}) -> N("bold")
       [] name = N("italic") /\ Is({N("i"), N("em")}) -> N("italic")
       [] OTHER -> Absent
\* A modifiable element has only attributes that style it. A simple one has a value for no more than one command.
DressIsModifiable(s, node) ==
  LET allowed == IF WebIsHtml(s, node, {N("font")}) THEN {N("style"), N("color"), N("face"), N("size")} ELSE IF WebIsHtml(s, node, {N("a")}) THEN {N("style"), N("href")} ELSE {N("style")}
  IN WebIsHtml(s, node, DressModifiable) /\ \A attr \in Range(O(s, node).slots.attrs) : attr.local \in allowed
DressIsSimple(s, node) ==
  LET attrs == O(s, node).slots.attrs
      block == DressBlock(s, node)
      names == {block[i].name : i \in DOMAIN block}
      isLine == names # {} /\ names \subseteq Range(WebStyles[N("text-decoration")].longhands)
      line == WebStyleFind(block, N("text-decoration-line"))
      isOneLine == isLine /\ (IF line = Absent THEN FALSE ELSE line.value \in {N("line-through"), N("underline"), N("overline"), N("none")})
      Is(locals) == WebIsHtml(s, node, locals)
      isStyled == \/ names = {} \/ (Is({N("b"), N("strong")}) /\ names = {N("font-weight")}) \/ (Is({N("i"), N("em")}) /\ names = {N("font-style")})
                  \/ (Is({N("a"), N("font"), N("span")}) /\ Cardinality(names) = 1 /\ ~isLine) \/ (Is({N("a"), N("font"), N("s"), N("span"), N("strike"), N("u")}) /\ isOneLine)
  IN Is(DressModifiable) /\ (attrs = <<>> \/ (Len(attrs) = 1 /\ (CASE attrs[1].local = N("style") -> isStyled [] attrs[1].local = N("href") -> Is({N("a")}) [] OTHER -> Is({N("font")}) /\ attrs[1].local \in {N("color"), N("face"), N("size")})))

\* Changes of the tree. A node moves with the boundary points around it (§4.3.1).
DressMove(s, node, parent, next) ==
  LET old == O(s, node).slots.parent
      from == WebIndex(s, node)
      moved == WebInsert(s, node, parent, next)
      to == WebIndex(moved, node)
      Kept(point) ==
        IF WebIsInclusiveAncestor(s, node, point.node) THEN point
        ELSE IF point.node = old /\ point.offset \in {from, from + 1} THEN WebPoint(parent, point.offset + to - from)
        ELSE IF point.node = old THEN WebPoint(old, IF point.offset > from + 1 THEN point.offset - 1 ELSE point.offset)
        ELSE IF point.node = parent /\ point.offset > to THEN WebPoint(parent, point.offset + 1) ELSE point
      Put(state, range) == WebPutRange(state, range, Kept(O(s, range).slots.start), Kept(O(s, range).slots.end)).s
  IN WebFold(Put, moved, WebState(s).ranges)
DressMoveEach(s, nodes, parent, next) == WebFold(LAMBDA state, node : DressMove(state, node, parent, next), s, nodes)
DressMade(s, c, local) == WebCreateElement(s, O(s, c.host).slots.doc, WebHtmlNamespace, Null, local, Absent, FALSE, Absent)
\* Takes an element away, whose children stay in its place.
DressUnwrapped(s, element) == WebRemove(DressMoveEach(s, WebChildren(s, element), O(s, element).slots.parent, element), element)
DressRenamed(s, c, element, local) ==
  LET made == DressMade(s, c, local)
      put == WebInsert(made.s, made.v, O(s, element).slots.parent, element)
      named == WebFold(LAMBDA state, attr : WebPutAttr(state, made.v, attr.ns, attr.prefix, attr.local, attr.value), put, O(s, element).slots.attrs)
  IN IF WebIsHtml(s, element, {local}) THEN [s |-> s, v |-> element] ELSE [s |-> WebRemove(DressMoveEach(named, WebChildren(s, element), made.v, Null), element), v |-> made.v]
DressStyled(s, element, property, text) ==
  LET style == ElementCSSInlineStyle_get_style(s, element)
      set == WebStyleSet(style.s, Val(style), property, Str(text)).s
  IN IF WebAttrOr(set, element, N("style"), N("-")) = <<>> THEN WebDropAttr(set, element, N("style")).s ELSE set
\* Clears an element's value, as [s, nodes], where nodes are what is left in its place.
DressCleared(s, c, element) ==
  LET name == c.name
      line == WebStyleFind(DressBlock(s, element), N("text-decoration-line"))
      left == SelectSeq(WebSplit(line.value, 1, 1, <<>>), LAMBDA word : word # DressLines[name])
      drawn == IF name \notin DOMAIN DressLines THEN s ELSE IF line = Absent THEN s ELSE DressStyled(s, element, N("text-decoration"), WebJoined(left))
      plain == IF name \in DOMAIN DressProperties /\ WebHasAttr(s, element, N("style")) THEN DressStyled(drawn, element, DressProperties[name], <<>>) ELSE drawn
      hint == CASE name = N("forecolor") -> N("color") [] name = N("fontname") -> N("face") [] name = N("fontsize") -> N("size") [] name \in DressLinked -> N("href") [] OTHER -> <<>>
      holder == IF name \in DressLinked THEN {N("a")} ELSE {N("font")}
      bare == IF hint # <<>> /\ WebIsHtml(s, element, holder) /\ WebHasAttr(s, element, hint) THEN WebDropAttr(plain, element, hint).s ELSE plain
      renamed == DressRenamed(bare, c, element, N("span"))
  IN IF ~DressIsEditable(s, c, element) THEN [s |-> s, nodes |-> <<>>] ELSE IF DressSpecified(s, name, element) = Absent THEN [s |-> s, nodes |-> <<>>]
     ELSE IF DressIsSimple(s, element) THEN [s |-> DressUnwrapped(s, element), nodes |-> WebChildren(s, element)]
     ELSE IF DressSpecified(bare, name, element) = Absent THEN [s |-> bare, nodes |-> <<>>] ELSE [s |-> renamed.s, nodes |-> <<renamed.v>>]
\* The editable ancestors, from the nearest, without a value that is near another.
DressAbove(s, c, element, value) ==
  IF element = Null THEN <<>> ELSE IF ~DressIsEditable(s, c, element) \/ DressIsNear(c.name, DressEffective(s, c.name, element), value) THEN <<>> ELSE <<element>> \o DressAbove(s, c, WebParentElement(s, element), value)
DressOwnOther(s, c, node, value) == WebIs(s, node, "Element") /\ (LET own == DressSpecified(s, c.name, node) IN own # Absent /\ ~DressIsSame(c.name, own, value))
\* Pushes values down to a node, from an ancestor that gives it another one.
DressPushed(given, c, node, value) ==
  LET s == DressFresh(given, node)
      parent == WebParentElement(s, node)
      list == DressAbove(s, c, parent, value)
      top == list[Len(list)]
  IN IF parent = Null THEN s ELSE IF DressIsNear(c.name, DressEffective(s, c.name, node), value) \/ list = <<>> THEN s
     ELSE IF DressSpecified(s, c.name, top) = Absent /\ value # Absent THEN s
     ELSE IF value # Absent /\ ~DressIsNear(c.name, DressEffective(s, c.name, WebParentElement(s, top)), value) THEN s ELSE DressPushEach(s, c, node, list, DressSpecified(s, c.name, top))
DressPushEach(s, c, node, list, value) ==
  IF list = <<>> THEN s ELSE
  LET current == list[Len(list)]
      rest == SubSeq(list, 1, Len(list) - 1)
      own == DressSpecified(s, c.name, current)
      spread == IF own # Absent THEN own ELSE value
      kids == WebChildren(s, current)
      cleared == IF own # Absent THEN DressCleared(s, c, current).s ELSE s
      Step(state, kid) == IF kid = node \/ DressOwnOther(state, c, kid, spread) \/ (rest # <<>> /\ kid = rest[Len(rest)]) THEN state ELSE DressForced(state, c, kid, spread)
  IN DressPushEach(DressFresh(WebFold(Step, cleared, kids), node), c, node, rest, spread)
\* Brings the element that has a value to the outside of the modifiable ones around it.
DressInner(s, c, node, value) ==
  LET kid == WebLink(s, node, "first") IN
  IF ~DressIsModifiable(s, node) \/ kid = Null THEN node ELSE IF WebLink(s, kid, "next") # Null \/ ~WebIs(s, kid, "Element") THEN node
  ELSE IF ~DressIsModifiable(s, kid) \/ (DressIsSimple(s, node) /\ DressIsSame(c.name, DressSpecified(s, c.name, node), value)) THEN node ELSE DressInner(s, c, kid, value)
DressHolds(s, c, node, value) ==
  node # Null /\ WebIs(s, node, "Element") /\ DressIsSimple(s, node) /\ DressIsSame(c.name, DressSpecified(s, c.name, node), value) /\ DressIsNear(c.name, DressEffective(s, c.name, node), value)
DressReordered(s, c, node, value) ==
  LET inner == DressInner(s, c, node, value)
      emptied == DressMoveEach(s, WebChildren(s, inner), O(s, inner).slots.parent, inner)
      placed == WebInsert(emptied, inner, O(s, node).slots.parent, WebLink(s, node, "next"))
  IN IF node = Null THEN s ELSE IF ~WebIs(s, node, "Element") THEN s ELSE IF inner = node \/ ~DressHolds(s, c, inner, value) THEN s ELSE DressMove(placed, node, inner, Null)
\* The siblings from a node on, on one side, that can't be seen.
DressUnseen(s, node, side) == LET next == WebLink(s, node, side) IN IF next = Null THEN <<>> ELSE IF DressIsVisible(s, next) THEN <<>> ELSE <<next>> \o DressUnseen(s, next, side)
\* Moves a node into an element beside it that already has the value.
DressJoined(s, c, node, value) ==
  LET after == WebLink(s, node, "next")
      isBroken == IF after = Null \/ WebIsHtml(s, node, {N("br")}) THEN FALSE ELSE WebIsHtml(s, after, {N("br")}) /\ ~DressIsBlock(s, node)
      begun == IF isBroken THEN <<node, after>> ELSE <<node>>
      nodes == Reverse(DressUnseen(s, node, "prev")) \o begun \o DressUnseen(s, begun[Len(begun)], "next")
      before == WebLink(s, nodes[1], "prev")
      next == WebLink(s, nodes[Len(nodes)], "next")
      Takes(one) == one # Null /\ DressHolds(s, c, one, value) /\ DressIsEditable(s, c, one)
      into == DressMoveEach(s, nodes, before, Null)
  IN IF ~DressIsVisible(s, node) /\ ~WebIsHtml(s, node, {N("br")}) THEN s
     ELSE IF Takes(before) THEN IF Takes(next) THEN WebRemove(DressMoveEach(into, WebChildren(s, next), before, Null), next) ELSE into
     ELSE IF Takes(next) THEN DressMoveEach(s, nodes, next, WebLink(s, next, "first")) ELSE s
\* The element that gives a value, as [local, attr, text], where attr is the attribute that text is for.
DressHolder(c, value) ==
  LET name == c.name
      color == CssColorOfText(value, CssAbsolute)
      isSolid == IF color = Absent THEN FALSE ELSE color.alpha = OneNum /\ color.space = N("rgb")
      Made(local, attr, text) == [local |-> local, attr |-> attr, text |-> text]
      Bare(local) == Made(local, <<>>, <<>>)
  IN CASE name \in DressLinked -> Made(N("a"), N("href"), value)
       [] name \in DressRaised -> Bare(IF value = N("subscript") THEN N("sub") ELSE N("sup"))
       [] name = N("fontsize") /\ WebIndexIn(DressSizes, value) # 0 /\ (~c.isCss \/ value = N("xxx-large")) -> Made(N("font"), N("size"), IntUnits(WebIndexIn(DressSizes, value)))
       [] c.isCss -> Bare(N("span"))
       [] name = N("bold") /\ value = N("bold") -> Bare(N("b"))
       [] name = N("italic") /\ value = N("italic") -> Bare(N("i"))
       [] name = N("strikethrough") -> Bare(N("s"))
       [] name = N("underline") -> Bare(N("u"))
       [] name = N("forecolor") /\ isSolid -> Made(N("font"), N("color"), CanvasColorText(color))
       [] name = N("fontname") -> Made(N("font"), N("face"), value)
       [] OTHER -> Bare(N("span"))
\* Forces a value on a node, or on its children where nothing may wrap it.
DressForced(given, c, node, value) ==
  LET s == DressFresh(given, node)
      name == c.name
      isLoose == DressIsNear(name, DressEffective(s, name, node), value)
      reordered == DressReordered(DressReordered(s, c, WebLink(s, node, "prev"), value), c, WebLink(s, node, "next"), value)
      joined == DressFresh(DressJoined(DressFresh(reordered, node), c, node, value), node)
      isDone == ~DressIsVisible(joined, node) \/ DressIsNear(name, DressEffective(joined, name, node), value)
      Below(state) == WebFold(LAMBDA into, kid : IF DressOwnOther(into, c, kid, value) THEN into ELSE DressForced(into, c, kid, value), state, WebChildren(state, node))
      holder == DressHolder(c, value)
      outer == IF name \in DressLinked THEN WebFold(LAMBDA state, up : IF WebIsHtml(s, up, {N("a")}) /\ DressIsEditable(s, c, up) THEN DressRenamed(state, c, up, N("span")).s ELSE state, joined, Tail(DressUps(s, DressElement(s, node))) \o <<WebParentElement(s, node)>>) ELSE joined
      made == DressMade(outer, c, holder.local)
      named == IF holder.attr = <<>> THEN made.s ELSE WebPutAttr(made.s, made.v, Null, Null, holder.attr, holder.text)
      put == DressFresh(WebInsert(named, made.v, O(named, node).slots.parent, node), made.v)
      isShort == ~DressIsNear(name, DressEffective(put, name, made.v), value)
      styled == IF ~isShort THEN put ELSE IF name \in DOMAIN DressProperties THEN DressStyled(put, made.v, DressProperties[name], value) ELSE IF name \in DOMAIN DressLines THEN DressStyled(put, made.v, N("text-decoration"), value) ELSE put
      wrapped == DressFresh(DressMove(styled, node, made.v, Null), node)
      isStill == WebIs(s, node, "Element") /\ ~DressIsNear(name, DressEffective(wrapped, name, node), value)
  IN IF O(s, node).slots.parent = Null \/ value = Absent THEN s ELSE IF ~DressFits(s, node) THEN IF isLoose THEN s ELSE Below(s)
     ELSE IF isDone THEN joined ELSE IF isStill THEN Below(WebRemove(DressMove(wrapped, node, O(wrapped, made.v).slots.parent, made.v), made.v)) ELSE wrapped

\* The nodes that a range effectively contains, in a host.
DressIsIn(s, node, start, end) ==
  LET kids == WebChildren(s, node)
      IsText(one) == WebIs(s, one, "Text")
      IsWithin(one) == IsText(one) /\ WebIsInclusiveAncestor(s, node, one)
  IN \/ WebIsContained(s, node, start, end) \/ (node = start.node /\ IsText(node) /\ start.offset # Len(O(s, node).slots.data)) \/ (node = end.node /\ IsText(node) /\ end.offset # 0)
     \/ /\ kids # <<>> /\ \A kid \in Range(kids) : DressIsIn(s, kid, start, end)
        /\ (IsWithin(start.node) => start.offset = 0) /\ (IsWithin(end.node) => end.offset = Len(O(s, end.node).slots.data))
DressPoints(s) == LET slots == O(s, WebPage(s).selected).slots IN <<slots.start, slots.end>>
DressIn(s, c) ==
  LET points == DressPoints(s) IN
  IF WebPage(s).selected = Null THEN <<>> ELSE IF points[1] = points[2] THEN <<>> ELSE SelectSeq(WebDescendants(s, c.host), LAMBDA node : DressIsEditable(s, c, node) /\ DressIsIn(s, node, points[1], points[2]))
DressTexts(s, c) == SelectSeq(DressIn(s, c), LAMBDA node : (WebIs(s, node, "Text") \/ WebIsHtml(s, node, {N("img"), N("br")})) /\ DressIsVisible(s, node))
\* Splits the texts at the ends of the selection.
DressSplit(s) ==
  LET range == WebPage(s).selected
      Inside(state, point) == WebIs(state, point.node, "Text") /\ point.offset \notin {0, Len(O(state, point.node).slots.data)}
      first == DressPoints(s)[1]
      halved == WebSplitText(s, first.node, first.offset)
      s1 == IF Inside(s, first) THEN WebPutRange(halved.s, range, WebPoint(halved.v, 0), DressPoints(halved.s)[2]).s ELSE s
      last == DressPoints(s1)[2]
  IN IF Inside(s1, last) THEN WebSplitText(s1, last.node, last.offset).s ELSE s1

\* What a command set for the text that is typed next. It counts until the selection changes.
DressWaiting(s, doc) ==
  LET kept == WebSlotOr(s, doc, "waiting", Absent)
      none == [points |-> <<>>, states |-> <<>>, values |-> <<>>]
  IN IF kept = Absent \/ WebPage(s).selected = Null THEN none ELSE IF kept.points = DressPoints(s) THEN kept ELSE none
DressWait(s, c, value) ==
  LET doc == O(s, c.host).slots.doc
      old == DressWaiting(s, doc)
      other == IF c.name = N("subscript") THEN {N("superscript")} ELSE IF c.name = N("superscript") THEN {N("subscript")} ELSE {}
      states == IF c.name \notin DOMAIN DressActive THEN old.states ELSE (c.name :> (value \in DressActive[c.name])) @@ [name \in DOMAIN old.states \ other |-> old.states[name]]
      name == IF c.name = N("backcolor") THEN N("hilitecolor") ELSE c.name
      values == [one \in DOMAIN old.values \ {name} |-> old.values[one]]
      takes == value # Absent /\ c.name \in DressValued \cup {N("createlink")}
  IN SetSlots(s, doc, [waiting |-> [points |-> DressPoints(s), states |-> states, values |-> IF takes THEN (name :> value) @@ values ELSE values]])
\* Sets the selection's value.
DressSet(given, c, value) ==
  LET s == DressFresh(given, c.host)
      split == DressFresh(DressSplit(s), c.host)
      cleared == WebFold(LAMBDA state, node : IF WebIs(state, node, "Element") THEN DressFresh(DressCleared(state, c, node).s, c.host) ELSE state, split, DressIn(split, c))
      Step(state, node) == LET pushed == DressPushed(state, c, node, value) IN IF DressFits(pushed, node) THEN DressForced(pushed, c, node, value) ELSE pushed
  IN IF DressTexts(s, c) = <<>> THEN DressWait(s, c, value) ELSE WebFold(Step, cleared, DressIn(cleared, c))
DressIsOn(s, c) ==
  LET waiting == DressWaiting(s, O(s, c.host).slots.doc)
      nodes == DressTexts(s, c)
      IsActive(node) == DressEffective(s, c.name, node) \in DressActive[c.name]
  IN IF c.name \in DOMAIN waiting.states THEN waiting.states[c.name] ELSE IF nodes = <<>> THEN IsActive(DressPoints(s)[1].node) ELSE \A node \in Range(nodes) : IsActive(node)
DressIsMixed(s, c) ==
  LET nodes == DressTexts(s, c)
      values == {DressEffective(s, c.name, nodes[i]) : i \in DOMAIN nodes}
  IN IF c.name \in DressValued THEN Cardinality(values) > 1 ELSE N("mixed") \in values \/ (values \cap DressActive[c.name] # {} /\ values \ DressActive[c.name] # {})
\* The size of a font element that is nearest to a size in pixels.
DressFontSize(pixels, i) ==
  IF i = 7 THEN <<55>> ELSE IF NumLess(NumMul(pixels, NumFromInt(2)), NumFromInt(DressPixels[i] + DressPixels[i + 1])) THEN <<48 + i>> ELSE DressFontSize(pixels, i + 1)
DressValue(s, c) ==
  LET waiting == DressWaiting(s, O(s, c.host).slots.doc)
      name == IF c.name = N("backcolor") THEN N("hilitecolor") ELSE c.name
      nodes == DressTexts(s, c)
      value == IF name \in DOMAIN waiting.values THEN waiting.values[name] ELSE DressEffective(s, name, IF nodes = <<>> THEN DressPoints(s)[1].node ELSE nodes[1])
      pixels == DressInPixels(value)
  IN IF value = Absent THEN <<>> ELSE IF name = N("fontsize") THEN DressFontSize(StrToNum(SubSeq(pixels, 1, Len(pixels) - 2)), 1) ELSE value
\* A font size as its keyword, from a text such as "4" or "+1", or Absent.
DressSizeOf(text) ==
  LET units == WebStrip(text)
      isSigned == units # <<>> /\ units[1] \in {43, 45}
      bare == IF isSigned THEN Tail(units) ELSE units
      parsed == WebParseInteger(bare)
      n == IF parsed = Absent THEN 0 ELSE IF parsed.k # "int" THEN 7 ELSE parsed.i
      size == IF ~isSigned THEN n ELSE IF units[1] = 43 THEN 3 + n ELSE 3 - n
  IN IF ~WebIsFloat(bare) THEN Absent ELSE DressSizes[IF size < 1 THEN 1 ELSE IF size > 7 THEN 7 ELSE size]
\* Takes the nodes of a selection out of the elements that removeFormat removes.
DressFreed(s, c, node) ==
  LET parent == O(s, node).slots.parent
      outer == O(s, parent).slots.parent
      kids == WebChildren(s, parent)
      i == WebIndexIn(kids, node)
      copy == WebClone(s, parent, O(s, parent).slots.doc, FALSE, Null, Absent)
      halved == DressMoveEach(WebInsert(copy.s, copy.v, outer, parent), SubSeq(kids, 1, i - 1), copy.v, Null)
      out == DressMove(IF i = 1 THEN s ELSE halved, node, outer, IF i = Len(kids) /\ i # 1 THEN WebLink(s, parent, "next") ELSE parent)
      last == DressMove(s, node, outer, WebLink(s, parent, "next"))
      freed == IF Len(kids) = 1 THEN WebRemove(out, parent) ELSE IF i = Len(kids) THEN last ELSE out
  IN IF ~WebIsHtml(s, parent, DressRemovable) \/ ~DressIsEditable(s, c, parent) THEN s ELSE DressFreed(freed, c, node)
DressPlainly(given, c) ==
  LET s == DressFresh(given, c.host)
      elements == SelectSeq(DressIn(s, c), LAMBDA node : WebIsHtml(s, node, DressRemovable))
      split == DressSplit(WebFold(LAMBDA state, element : DressUnwrapped(state, element), s, elements))
      freed == WebFold(LAMBDA state, node : DressFreed(state, c, node), split, DressIn(split, c))
      order == <<N("subscript"), N("bold"), N("fontname"), N("fontsize"), N("forecolor"), N("hilitecolor"), N("italic"), N("strikethrough"), N("underline")>>
  IN WebFold(LAMBDA state, name : DressSet(state, [c EXCEPT !.name = name], Absent), freed, order)
\* Changes the page as a command does, without an event.
DressActed(s, c, text) ==
  LET name == c.name
      links == SelectSeq(WebDescendants(s, c.host), LAMBDA node : WebIsHtml(s, node, {N("a")}) /\ WebHasAttr(s, node, N("href")) /\ DressIsEditable(s, c, node) /\ \E one \in Range(DressIn(s, c)) : one # node /\ WebIsInclusiveAncestor(s, node, one))
      linked == WebFold(LAMBDA state, link : WebSetText(state, link, N("href"), text).s, s, links)
      isOn == DressIsOn(s, c)
  IN CASE name \in DressColored -> DressSet(s, c, DressInk(text)) [] name = N("fontname") -> DressSet(s, c, text) [] name = N("fontsize") -> DressSet(s, c, DressSizeOf(text))
          [] name = N("bold") -> DressSet(s, c, IF isOn THEN N("normal") ELSE N("bold")) [] name = N("italic") -> DressSet(s, c, IF isOn THEN N("normal") ELSE N("italic"))
          [] name \in DOMAIN DressLines -> DressSet(s, c, IF isOn THEN Absent ELSE DressLines[name])
          [] name \in DressRaised -> LET plain == DressSet(s, c, Absent) IN IF isOn THEN plain ELSE DressSet(plain, c, name)
          [] name = N("createlink") -> DressSet(linked, c, text)
          [] name = N("unlink") -> LET ups == SelectSeq(WebDescendants(s, c.host), LAMBDA node : node \in Range(links) \/ (WebIsHtml(s, node, {N("a")}) /\ WebHasAttr(s, node, N("href")) /\ DressIsEditable(s, c, node) /\ node \in Range(DressIn(s, c) \o DressUps(s, DressElement(s, DressPoints(s)[1].node)))))
                                   IN WebFold(LAMBDA state, link : DressCleared(DressFresh(state, link), c, link).s, s, ups)
          [] OTHER -> DressPlainly(s, c)
\* A color of a command, which may lack its number sign.
DressInk(text) == IF DressColorOf(text) # Absent THEN text ELSE <<35>> \o text
\* Runs a command, as [s, v], where v is what execCommand returns.
DressRun(s, c, text) ==
  LET name == c.name
      color == DressColorOf(DressInk(text))
      isWrong == (name \in DressColored /\ color = Absent) \/ (name = N("fontsize") /\ DressSizeOf(text) = Absent) \/ (name = N("createlink") /\ text = <<>>)
      done == DressActed(s, c, text)
      data == IF name \in DressColored THEN color ELSE IF name \in {N("fontname"), N("createlink")} THEN text ELSE Absent
      isQuiet == DressTexts(DressFresh(s, c.host), c) = <<>>
  IN IF isWrong THEN [s |-> s, v |-> False] ELSE [s |-> IF isQuiet THEN done ELSE EditFire(done, c.host, N("input"), IF name \in DOMAIN DressInputs THEN DressInputs[name] ELSE <<>>, data).s, v |-> True]
\* Gives what was just typed before the caret what the commands before it set.
DressTyped(s, c, waiting, size) ==
  LET range == WebPage(s).selected
      end == DressPoints(s)[2]
      chosen == WebPutRange(s, range, WebPoint(end.node, end.offset - size), end).s
      Act(state, name) == LET as == [c EXCEPT !.name = name] IN IF DressIsOn(DressFresh(state, c.host), as) = waiting.states[name] THEN state ELSE DressActed(DressFresh(state, c.host), as, <<>>)
      acted == WebFold(Act, chosen, SelectSeq(<<N("bold"), N("italic"), N("strikethrough"), N("subscript"), N("superscript"), N("underline")>>, LAMBDA name : name \in DOMAIN waiting.states))
      valued == WebFold(LAMBDA state, name : DressSet(state, [c EXCEPT !.name = name], waiting.values[name]), acted,
                        SelectSeq(<<N("createlink"), N("fontname"), N("fontsize"), N("forecolor"), N("hilitecolor")>>, LAMBDA name : name \in DOMAIN waiting.values))
      last == DressPoints(valued)[2]
  IN WebPutRange(valued, range, last, last).s
