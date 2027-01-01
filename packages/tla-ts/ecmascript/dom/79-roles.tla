\* Accessible roles and names (WAI-ARIA 1.3, AccName 1.2, HTML-AAM and SVG-AAM), which WebDriver §12.4 reads.
RoleTable(rows) ==
  LET pairs == ConcatMap(rows, LAMBDA row : LET names == WebSplit(row[2], 1, 1, <<>>) IN [i \in DOMAIN names |-> <<names[i], row[1]>>] \o <<>>)
  IN [name \in {pairs[i][1] : i \in DOMAIN pairs} |-> pairs[CHOOSE i \in DOMAIN pairs : pairs[i][1] = name][2]]
RoleNamedByContent ==
  Range(WebSplit(N("button cell checkbox columnheader comment gridcell heading link menuitem menuitemcheckbox menuitemradio option radio row rowheader switch tab text treeitem html-summary"), 1, 1, <<>>))
RoleUnnamed ==
  Range(WebSplit(N("caption code definition deletion emphasis generic insertion mark none paragraph strong subscript suggestion superscript term time tooltip"), 1, 1, <<>>))
RoleKnown ==
  (RoleNamedByContent \ {N("html-summary")}) \cup RoleUnnamed \cup Range(WebSplit(N("alert alertdialog application article banner blockquote combobox complementary contentinfo dialog directory document feed figure form graphics-document graphics-object graphics-symbol grid group image img list listbox listitem log main marquee math menu menubar meter navigation note presentation progressbar radiogroup region rowgroup scrollbar search searchbox sectionfooter sectionheader separator slider spinbutton status table tablist tabpanel textbox timer toolbar tree treegrid"), 1, 1, <<>>))
    \cup Range(WebSplit(N("doc-abstract doc-acknowledgments doc-afterword doc-appendix doc-backlink doc-biblioentry doc-bibliography doc-biblioref doc-chapter doc-colophon doc-conclusion doc-cover doc-credit doc-credits doc-dedication doc-endnote doc-endnotes doc-epigraph doc-epilogue doc-errata doc-example doc-footnote doc-foreword doc-glossary doc-glossref doc-index doc-introduction doc-noteref doc-notice doc-pagebreak doc-pagefooter doc-pageheader doc-pagelist doc-part doc-preface doc-prologue doc-pullquote doc-qna doc-subtitle doc-tip doc-toc"), 1, 1, <<>>))
RoleSynonyms == RoleTable(<<<<N("image"), N("img")>>, <<N("none"), N("presentation")>>, <<N("list"), N("directory")>>>>)
\* The roles of HTML elements, and the strings that stand for those without one (HTML-AAM §3.5).
RoleOfHtml ==
  RoleTable(<<<<N("article"), N("article")>>, <<N("blockquote"), N("blockquote")>>, <<N("button"), N("button")>>, <<N("caption"), N("caption figcaption")>>, <<N("code"), N("code")>>, <<N("definition"), N("dd")>>, <<N("deletion"), N("del s")>>,
    <<N("dialog"), N("dialog")>>, <<N("emphasis"), N("em")>>, <<N("figure"), N("figure")>>, <<N("form"), N("form")>>, <<N("group"), N("address details fieldset hgroup optgroup")>>, <<N("heading"), N("h1 h2 h3 h4 h5 h6")>>, <<N("html-abbr"), N("abbr")>>,
    <<N("html-audio"), N("audio")>>, <<N("html-canvas"), N("canvas")>>, <<N("html-cite"), N("cite")>>, <<N("html-embed"), N("embed")>>, <<N("html-iframe"), N("iframe")>>, <<N("html-kbd"), N("kbd")>>, <<N("html-label"), N("label")>>, <<N("html-legend"), N("legend")>>,
    <<N("html-map"), N("map")>>, <<N("html-object"), N("object")>>, <<N("html-rp"), N("rp")>>, <<N("html-rt"), N("rt")>>, <<N("html-ruby"), N("ruby")>>, <<N("html-var"), N("var")>>, <<N("html-video"), N("video")>>, <<N("insertion"), N("ins")>>,
    <<N("list"), N("dir dl menu ol ul")>>, <<N("listbox"), N("datalist")>>, <<N("listitem"), N("li")>>, <<N("main"), N("main")>>, <<N("mark"), N("mark")>>, <<N("meter"), N("meter")>>, <<N("navigation"), N("nav")>>, <<N("option"), N("option")>>, <<N("paragraph"), N("p")>>,
    <<N("progressbar"), N("progress")>>, <<N("row"), N("tr")>>, <<N("rowgroup"), N("tbody tfoot thead")>>, <<N("search"), N("search")>>, <<N("separator"), N("hr")>>, <<N("status"), N("output")>>, <<N("strong"), N("strong")>>, <<N("subscript"), N("sub")>>,
    <<N("superscript"), N("sup")>>, <<N("table"), N("table")>>, <<N("term"), N("dfn dt")>>, <<N("textbox"), N("textarea")>>, <<N("time"), N("time")>>>>)
RoleOfInput ==
  RoleTable(<<<<N("button"), N("button image reset submit")>>, <<N("html-input-color"), N("color")>>, <<N("html-input-date"), N("date")>>, <<N("html-input-datetime-local"), N("datetime-local")>>, <<N("html-input-file"), N("file")>>,
    <<N("html-input-month"), N("month")>>, <<N("html-input-password"), N("password")>>, <<N("html-input-time"), N("time")>>, <<N("html-input-week"), N("week")>>, <<N("radio"), N("radio")>>, <<N("searchbox"), N("search")>>, <<N("slider"), N("range")>>,
    <<N("spinbutton"), N("number")>>, <<N("textbox"), N("email tel text url")>>>>)
RoleOfSvg ==
  RoleTable(<<<<N("graphics-document"), N("svg")>>, <<N("graphics-object"), N("symbol use")>>, <<N("graphics-symbol"), N("circle ellipse line path polygon polyline rect")>>, <<N("group"), N("a foreignObject g text textPath tspan")>>, <<N("image"), N("image")>>>>)
RoleGlobals ==
  Range(WebSplit(N("aria-atomic aria-braillelabel aria-brailleroledescription aria-busy aria-controls aria-current aria-describedby aria-description aria-details aria-dropeffect aria-flowto aria-grabbed aria-hidden aria-keyshortcuts aria-label aria-labelledby aria-live aria-owns aria-relevant aria-roledescription"), 1, 1, <<>>))
RoleSections == {N("article"), N("aside"), N("nav"), N("section")}

RoleWord(s, node, name) == WebAttrOr(s, node, name, <<>>)
RoleSays(text) == \E i \in DOMAIN text : text[i] \notin WebSpaces
\* The elements that an attribute refers to.
RoleAims(s, node, name) == LayoutOr(WebLinked(s, node, [name |-> name, t |-> [k |-> "nullable", t |-> [k |-> "array", t |-> [k |-> "interface", name |-> "Element"]]]], "Element"), <<>>)
\* Whether an author names an element by its attributes.
RoleIsNamed(s, node) == RoleSays(RoleWord(s, node, N("aria-label"))) \/ RoleAims(s, node, N("aria-labelledby")) # <<>> \/ RoleSays(RoleWord(s, node, N("title")))
RoleHasGlobal(s, node) == LET attrs == O(s, node).slots.attrs IN \E i \in DOMAIN attrs : attrs[i].ns = Null /\ attrs[i].local \in RoleGlobals /\ RoleSays(attrs[i].value)
RoleStays(s, node) == RoleHasGlobal(s, node) \/ WebIsFocusable(s, node)
\* The role that the role attribute gives, or <<>>. A form or a region without a name isn't one (WAI-ARIA §9.1).
RoleGiven(s, node) ==
  LET words == WebSplit(WebLower(RoleWord(s, node, N("role"))), 1, 1, <<>>)
      fit == SelectSeq(words, LAMBDA word : word \in RoleKnown /\ (word \notin {N("form"), N("region")} \/ RoleIsNamed(s, node)))
  IN IF fit = <<>> THEN <<>> ELSE IF fit[1] \in DOMAIN RoleSynonyms THEN RoleSynonyms[fit[1]] ELSE fit[1]
\* The cells of a table as [node, row, col, rows, cols].
RoleCells(s, table) ==
  LET rows == SelectSeq(WebDescendants(s, table), LAMBDA node : WebIsHtml(s, node, {N("tr")}) /\ WebAncestor(s, node, {N("table")}) = table)
      Put(row, state, cell) ==
        LET width == TableSpanOf([s |-> s], [node |-> cell], N("colspan"))
            tall == TableSpanOf([s |-> s], [node |-> cell], N("rowspan"))
            height == IF tall = 0 THEN Len(rows) + 1 - row ELSE LayoutMin(tall, Len(rows) + 1 - row)
            Next[col \in 1..100000] == IF <<row, col>> \in state.taken THEN Next[col + 1] ELSE col
            col == Next[state.at]
        IN [cells |-> Append(state.cells, [node |-> cell, row |-> row, col |-> col, rows |-> height, cols |-> width]), taken |-> state.taken \cup ((row..(row + height - 1)) \X (col..(col + width - 1))), at |-> col + width]
  IN WebFold(LAMBDA acc, row : WebFold(LAMBDA state, cell : Put(row, state, cell), [acc EXCEPT !.at = 1], SelectSeq(WebChildren(s, rows[row]), LAMBDA kid : WebIsHtml(s, kid, {N("td"), N("th")}))),
             [cells |-> <<>>, taken |-> {}, at |-> 1], [row \in DOMAIN rows |-> row] \o <<>>).cells
\* What a header cell heads (HTML §4.9.12.2).
RoleOfHeader(s, node, plain) ==
  LET scope == WebLower(RoleWord(s, node, N("scope")))
      table == WebAncestor(s, node, {N("table")})
      cells == RoleCells(s, table)
      own == SelectSeq(cells, LAMBDA cell : cell.node = node)[1]
      data == SelectSeq(cells, LAMBDA cell : WebIsHtml(s, cell.node, {N("td")}))
      HasRow == \E i \in DOMAIN data : data[i].row < own.row + own.rows /\ own.row < data[i].row + data[i].rows
      HasCol == \E i \in DOMAIN data : data[i].col < own.col + own.cols /\ own.col < data[i].col + data[i].cols
  IN CASE scope \in {N("col"), N("colgroup")} -> N("columnheader")
       [] scope \in {N("row"), N("rowgroup")} -> N("rowheader")
       [] table = Null \/ (IF table = Null THEN TRUE ELSE \A i \in DOMAIN cells : cells[i].node # node) -> plain
       [] ~HasRow -> N("columnheader") [] ~HasCol -> N("rowheader") [] OTHER -> plain
\* Whether an SVG element that only draws is in the accessibility tree (SVG-AAM §5.1.2).
RoleIsDrawn(s, node) ==
  LET told == SelectSeq(WebChildren(s, node), LAMBDA kid : ShapeLocal(s, kid) \in {N("title"), N("desc")}) IN
  RoleStays(s, node) \/ \E i \in DOMAIN told : RoleSays(Val(Node_get_textContent(s, told[i])).value)
RoleIsFirst(s, node, parents) == LET parent == O(s, node).slots.parent IN WebIsHtml(s, parent, parents) /\ WebHtmlFrom(s, WebLink(s, parent, "first"), {O(s, node).slots.local}) = node
RoleNative(s, node) ==
  LET local == O(s, node).slots.local
      type == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) ELSE <<>>
      list == WebById(s, WebRoot(s, node), RoleWord(s, node, N("list")))
      holder == WebAncestor(s, node, {N("table")})
      cell == IF holder = Null THEN N("cell") ELSE IF RoleGiven(s, holder) \in {N("grid"), N("treegrid")} THEN N("gridcell") ELSE N("cell")
      part == IF WebAncestor(s, node, RoleSections \cup {N("main")}) = Null THEN <<N("banner"), N("contentinfo")>> ELSE <<N("sectionheader"), N("sectionfooter")>>
  IN CASE WebIsHtml(s, node, {N("a"), N("area")}) -> IF WebLinkHref(s, node) = Absent THEN N("generic") ELSE N("link")
       [] WebIsHtml(s, node, {N("img")}) ->
            LET Holds(name) == RoleSays(RoleWord(s, node, name))
                \* An image without a source and a name represents nothing (HTML §4.8.3).
                isNothing == ~Holds(N("alt")) /\ (WebHasAttr(s, node, N("alt")) \/ ~(Holds(N("title")) \/ Holds(N("src")) \/ Holds(N("srcset"))))
            IN IF isNothing /\ ~Holds(N("aria-label")) /\ ~RoleSays(ConcatMap(RoleAims(s, node, N("aria-labelledby")), LAMBDA one : Val(Node_get_textContent(s, one)).value)) THEN N("none") ELSE N("image")
       [] WebIsHtml(s, node, {N("input")}) ->
            IF type = N("checkbox") THEN IF WebHasAttr(s, node, N("switch")) THEN N("switch") ELSE N("checkbox") ELSE
            IF type \in {N("email"), N("search"), N("tel"), N("text"), N("url")} /\ (IF list = Null THEN FALSE ELSE WebIsHtml(s, list, {N("datalist")})) THEN N("combobox") ELSE IF type \in DOMAIN RoleOfInput THEN RoleOfInput[type] ELSE N("generic")
       [] WebIsHtml(s, node, {N("aside")}) ->
            LET above == WebAncestor(s, node, RoleSections \cup {N("main")}) IN IF above = Null \/ WebIsHtml(s, above, {N("main")}) \/ RoleIsNamed(s, node) THEN N("complementary") ELSE N("generic")
       [] WebIsHtml(s, node, {N("li")}) -> IF RoleIsListed(s, O(s, node).slots.parent) \/ RoleIsTaken(s, node) THEN N("listitem") ELSE N("generic")
       [] WebIsHtml(s, node, {N("section")}) -> IF RoleIsNamed(s, node) THEN N("region") ELSE N("generic")
       [] WebIsHtml(s, node, {N("header")}) -> part[1]
       [] WebIsHtml(s, node, {N("footer")}) -> part[2]
       [] WebIsHtml(s, node, {N("summary")}) -> IF RoleIsFirst(s, node, {N("details")}) THEN N("html-summary") ELSE N("generic")
       [] WebIsHtml(s, node, {N("select")}) -> IF PickIsList(s, node) THEN N("listbox") ELSE N("combobox")
       [] WebIsHtml(s, node, {N("td")}) -> cell
       [] WebIsHtml(s, node, {N("th")}) -> RoleOfHeader(s, node, cell)
       [] WebIs(s, node, "HTMLElement") -> IF local \in DOMAIN RoleOfHtml THEN RoleOfHtml[local] ELSE N("generic")
       [] ShapeLocal(s, node) = N("a") /\ WebLinkHref(s, node) # Absent -> N("link")
       [] WebIs(s, node, "SVGElement") -> IF local \in DOMAIN RoleOfSvg /\ (local \in {N("svg"), N("text")} \/ RoleIsDrawn(s, node)) THEN RoleOfSvg[local] ELSE N("none")
       [] WebIs(s, node, "MathMLElement") /\ local = N("math") -> N("math")
       [] OTHER -> N("generic")
\* Whether an item is in a list, with nothing but generic elements between (HTML-AAM §3.5).
RoleIsListed(s, up) ==
  IF up = Null THEN FALSE ELSE IF ~WebIs(s, up, "Element") THEN FALSE
  ELSE LET role == RoleOf(s, up) IN role = N("list") \/ (role \in {N("generic"), N("none")} /\ RoleIsListed(s, O(s, up).slots.parent))
RoleIsTaken(s, node) ==
  \E one \in Range(WebDescendants(s, WebRoot(s, node))) :
    IF ~WebIs(s, one, "Element") \/ WebIsHtml(s, one, {N("li")}) THEN FALSE ELSE WebHasAttr(s, one, N("aria-owns")) /\ node \in Range(RoleAims(s, one, N("aria-owns"))) /\ RoleOf(s, one) = N("list")
\* Whether a part of a table loses its role with it (WAI-ARIA §5.3.3).
RoleIsLost(s, node) ==
  LET holder == IF WebIsHtml(s, node, {N("caption"), N("tbody"), N("td"), N("tfoot"), N("th"), N("thead"), N("tr")}) THEN WebAncestor(s, node, {N("table")}) ELSE Null
  IN IF holder = Null THEN FALSE ELSE RoleOf(s, holder) = N("none") /\ ~RoleStays(s, node)
\* The least role of an element that a user can do something with (HTML-AAM §3.4).
RoleLeast(s, node, role) ==
  IF role \in {N("generic"), N("none")} /\ WebIs(s, node, "HTMLElement") /\ (WebHasAttr(s, node, N("autofocus")) \/ WebHasAttr(s, node, N("popover")) \/ (WebHasAttr(s, node, N("draggable")) /\ WebLower(RoleWord(s, node, N("draggable"))) # N("false"))) THEN N("group") ELSE role
RoleOf(s, node) ==
  LET given == RoleGiven(s, node)
      isNative == given = <<>> \/ (given = N("none") /\ RoleStays(s, node))
  IN RoleLeast(s, node, IF ~isNative THEN given ELSE IF given = <<>> /\ RoleIsLost(s, node) THEN N("none") ELSE RoleNative(s, node))

\* The text alternative computation. What it reads is g, with the root and the owner of each element that aria-owns moves. A node is
\* read once: seen has the nodes that are done, and how.open those that it's in. how.isHeld is TRUE in what aria-labelledby refers to,
\* how.isBare where that was hidden, and how.isIn where the content of a node counts.
RoleReady(s, node) ==
  LET ready == TextReady(s, O(s, node).slots.doc)
      bare == [root |-> WebDocumentElement(s, O(s, node).slots.doc), frags |-> ready.frags, s |-> ready.s, cx |-> ready.cx]
      owners == SelectSeq(WebDescendants(s, WebRoot(s, node)), LAMBDA one : IF ~WebIs(s, one, "Element") THEN FALSE ELSE WebHasAttr(s, one, N("aria-owns")) /\ RoleIsOpen([g |-> bare], one) /\ ~RoleIsAside(s, one))
      Own(acc, owner) == WebFold(LAMBDA map, one : IF one \in DOMAIN map \/ WebIsInclusiveAncestor(s, one, owner) THEN map ELSE (one :> owner) @@ map, acc, RoleAims(s, owner, N("aria-owns")))
  IN [g |-> [tallies |-> TallyAll(bare)] @@ bare, root |-> node, owned |-> WebFold(Own, <<>>, owners)]
RoleIsAside(s, node) == WebLower(RoleWord(s, node, N("aria-hidden"))) = N("true")
\* Whether an element is rendered, or is an area of an image that is.
RoleIsOpen(at, node) ==
  LET target == LayoutTarget(node) IN
  IF WebIsHtml(at.g.s, node, {N("area")}) THEN MapIsShown(at.g.s, node) ELSE CssHasStyle(at.g.s, target) /\ CssIsShown(at.g.s, at.g.cx, target) /\ SkipStyled(at.g.s, at.g.cx, target) # "hidden"
RoleIsSeen(at, node) == CssComputed(at.g.s, at.g.cx, LayoutTarget(node), N("visibility")) = N("visible")
RoleIsHidden(at, node) ==
  ~RoleIsOpen(at, node) \/ (~WebIsHtml(at.g.s, node, {N("area")}) /\ ~RoleIsSeen(at, node)) \/ \E up \in Range(WebFlatLine(at.g.s, node)) : WebIs(at.g.s, up, "Element") /\ (IF WebIs(at.g.s, up, "Element") THEN RoleIsAside(at.g.s, up) ELSE FALSE)
RoleApart(display, text) == IF text = <<>> \/ display \in {N("inline"), N("contents")} THEN text ELSE <<32>> \o text \o <<32>>
\* What a pseudo-element's content says.
RoleGenerated(at, node, name) ==
  LET target == [node |-> node, pseudo |-> name]
      v == at.g.cx.known[target].used
      word == v[N("content")]
      isTallied == target \in DOMAIN at.g.tallies
      tally == at.g.tallies[target]
      pieces == IF name = N("::marker") /\ word = N("normal") THEN tally.pieces
                ELSE IF word \in {N("none"), N("normal")} THEN <<>> ELSE TallyContent(at.g, target, IF isTallied THEN tally.counters ELSE <<>>, 0, TRUE).pieces
      text == ConcatMap(pieces, LAMBDA piece : IF piece.k = "text" THEN piece.units ELSE <<>>)
      \* A summary's triangle stands for its state, which isn't part of its name.
      isArrow == name = N("::marker") /\ word = N("normal") /\ CssComputed(at.g.s, at.g.cx, LayoutTarget(node), N("list-style-type")) \in {N("disclosure-open"), N("disclosure-closed")}
  IN IF target \notin DOMAIN at.g.cx.known \/ isArrow THEN <<>> ELSE IF v[N("display")] = N("none") \/ v[N("visibility")] # N("visible") \/ (name = N("::marker") /\ ~isTallied) THEN <<>>
     ELSE RoleApart(IF name = N("::marker") THEN N("inline") ELSE v[N("display")], text)
RoleNothing(seen) == [text |-> <<>>, seen |-> seen]
\* The texts of some nodes, with a separator between them.
RoleTexts(at, seen, nodes, gap, Of(_, _)) ==
  WebFold(LAMBDA acc, node : LET got == Of(acc.seen, node) IN [text |-> acc.text \o (IF acc.text = <<>> \/ got.text = <<>> THEN <<>> ELSE gap) \o got.text, seen |-> got.seen], RoleNothing(seen), nodes)
RoleContent(at, seen, node, how) ==
  LET s == at.g.s
      owned == at.owned
      kids == SelectSeq(IF TextIsReplaced(s, node) THEN <<>> ELSE LayoutKids(s, node), LAMBDA kid : kid \notin DOMAIN owned)
      moved == SelectSeq(RoleAims(s, node, N("aria-owns")), LAMBDA one : IF one \in DOMAIN owned THEN owned[one] = node ELSE FALSE)
      got == RoleTexts(at, seen, kids \o moved, <<>>, LAMBDA now, kid : IF kid \in now \cup how.open THEN RoleNothing(now) ELSE RoleText(at, now, kid, [how EXCEPT !.isIn = TRUE]))
      Made(name) == IF LayoutTarget(node) \in DOMAIN at.g.cx.known THEN RoleGenerated(at, node, name) ELSE <<>>
  IN [got EXCEPT !.text = Made(N("::marker")) \o Made(N("::before")) \o @ \o Made(N("::after"))]
\* The value of a control in the name of another element.
RoleControls == {N("combobox"), N("listbox"), N("meter"), N("progressbar"), N("scrollbar"), N("searchbox"), N("slider"), N("spinbutton"), N("textbox")}
RoleValue(at, seen, node, role, how) ==
  LET s == at.g.s
      isField == WebIsHtml(s, node, {N("input"), N("textarea")})
      picked == SelectSeq(WebDescendants(s, node), LAMBDA one : IF ~WebIs(s, one, "Element") THEN FALSE ELSE RoleGiven(s, one) = N("option") /\ RoleWord(s, one, N("aria-selected")) = N("true"))
      Told(text) == [text |-> text, seen |-> seen]
  IN CASE role \in {N("combobox"), N("listbox")} /\ WebIsHtml(s, node, {N("select")}) -> Told(WebJoined(LET chosen == WebSelected(s, node) IN [i \in DOMAIN chosen |-> PickLabel(s, chosen[i])] \o <<>>))
       [] role \in {N("combobox"), N("listbox")} /\ ~isField /\ picked # <<>> -> RoleTexts(at, seen, picked, <<32>>, LAMBDA now, one : RoleText(at, now, one, [how EXCEPT !.isIn = TRUE]))
       [] role = N("listbox") -> Told(<<>>)
       [] role \in {N("combobox"), N("searchbox"), N("textbox")} -> IF isField THEN Told(WebTextOf(s, node)) ELSE RoleContent(at, seen, node, how)
       [] RoleSays(RoleWord(s, node, N("aria-valuetext"))) -> Told(RoleWord(s, node, N("aria-valuetext")))
       [] RoleSays(RoleWord(s, node, N("aria-valuenow"))) -> Told(RoleWord(s, node, N("aria-valuenow")))
       [] isField -> Told(WebTextOf(s, node))
       [] WebIsHtml(s, node, {N("meter"), N("progress")}) -> Told(RoleWord(s, node, N("value")))
       [] OTHER -> RoleContent(at, seen, node, how)
\* What HTML or SVG names an element by, as the texts to try in turn (HTML-AAM §4.1, SVG-AAM §8.1).
RoleHost(at, seen, node, how) ==
  LET s == at.g.s
      type == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) ELSE <<>>
      Word(name) == [text |-> RoleWord(s, node, name), seen |-> seen]
      Of(nodes) == RoleTexts(at, seen, nodes, <<32>>, LAMBDA now, one : IF one \in how.open \cup now THEN RoleNothing(now) ELSE RoleText(at, now, one, [how EXCEPT !.isIn = TRUE, !.open = @ \cup {node}]))
      Kid(name) == LET kids == SelectSeq(WebChildren(s, node), LAMBDA kid : WebIsHtml(s, kid, {name}) /\ ~RoleIsHidden(at, kid)) IN IF kids = <<>> THEN <<>> ELSE <<kids[1]>>
      labels == IF WebIsLabelable(s, node) THEN SelectSeq(WebFormNodes(s, node, [kind |-> "labels"]), LAMBDA label : ~RoleIsHidden(at, label)) ELSE <<>>
      titles == SelectSeq(WebChildren(s, node), LAMBDA kid : ShapeLocal(s, kid) = N("title"))
      first == WebElementChildren(s, node)
      links == SelectSeq(O(s, node).slots.attrs, LAMBDA attr : attr.ns = HtmlXlink /\ attr.local = N("title"))
      figure == WebAncestor(s, node, {N("figure")})
      Told(text) == [text |-> text, seen |-> seen]
      isLone == IF figure = Null THEN FALSE ELSE WebStripSpaces(Val(Node_get_textContent(s, figure)).value) = WebStripSpaces(ConcatMap(SelectSeq(WebChildren(s, figure), LAMBDA kid : WebIsHtml(s, kid, {N("figcaption")})), LAMBDA kid : Val(Node_get_textContent(s, kid)).value))
                  /\ Len(SelectSeq(WebDescendants(s, figure), LAMBDA one : TextIsReplaced(s, one))) = 1
  IN CASE type = N("image") -> <<Of(labels), Word(N("alt")), Word(N("title")), Told(N("Submit"))>>
       [] type \in {N("button"), N("reset"), N("submit")} -> <<Of(labels), Told(FieldTold(s, node)), Word(N("title"))>>
       [] type # <<>> \/ WebIsHtml(s, node, {N("textarea")}) -> <<Of(labels), Word(N("title")), Word(N("placeholder")), Word(N("aria-placeholder"))>>
       [] labels # <<>> -> <<Of(labels)>>
       [] WebIsHtml(s, node, {N("fieldset")}) -> <<Of(Kid(N("legend")))>>
       [] WebIsHtml(s, node, {N("table")}) -> <<Of(Kid(N("caption")))>>
       [] WebIsHtml(s, node, {N("area")}) -> <<Word(N("alt"))>>
       [] WebIsHtml(s, node, {N("img")}) -> IF WebHasAttr(s, node, N("alt")) THEN <<Word(N("alt"))>> ELSE <<Word(N("title"))>> \o (IF isLone THEN LET told == SelectSeq(WebChildren(s, figure), LAMBDA kid : WebIsHtml(s, kid, {N("figcaption")})) IN <<Of(told)>> ELSE <<>>)
       [] WebIsHtml(s, node, {N("optgroup")}) -> IF (IF first = <<>> THEN FALSE ELSE WebIsHtml(s, first[1], {N("legend")})) THEN <<Of(<<first[1]>>)>> ELSE <<Word(N("label"))>>
       [] WebIsHtml(s, node, {N("option")}) -> <<Word(N("label"))>>
       [] WebIs(s, node, "SVGElement") -> (IF titles = <<>> THEN <<>> ELSE <<Told(Val(Node_get_textContent(s, titles[1])).value)>>) \o (IF links = <<>> \/ ShapeLocal(s, node) # N("a") THEN <<>> ELSE <<Told(links[1].value)>>)
       [] OTHER -> <<>>
RoleText(at, seen, node, how) ==
  LET s == at.g.s
      isText == WebIs(s, node, "Text")
      up == LayoutTarget(WebFlatParent(s, node))
      isStyled == up \in DOMAIN at.g.cx.known
      data == O(s, node).slots.data
  IN IF isText THEN [text |-> IF ~isStyled THEN data ELSE IF ~how.isBare /\ at.g.cx.known[up].used[N("visibility")] # N("visible") THEN <<>> ELSE TextDrawn(s, at.g.cx, at.g, 1, Len(data), node, at.g.cx.known[up].used), seen |-> seen \cup {node}]
     ELSE IF ~WebIs(s, node, "Element") THEN RoleNothing(seen)
     ELSE LET got == RoleNamed(at, seen, node, [how EXCEPT !.open = @ \cup {node}])
              display == IF LayoutTarget(node) \in DOMAIN at.g.cx.known THEN at.g.cx.known[LayoutTarget(node)].used[N("display")] ELSE N("inline")
          IN [text |-> IF WebIsHtml(s, node, {N("br")}) THEN <<32>> ELSE RoleApart(display, got.text), seen |-> got.seen \cup {node}]
RoleNamed(at, seen, node, how) ==
  LET s == at.g.s
      role == RoleOf(s, node)
      isRoot == node = at.root
      isGone == IF how.isBare THEN FALSE ELSE RoleIsAside(s, node) \/ (IF isRoot \/ node \in DOMAIN at.owned THEN ~RoleIsOpen(at, node) \/ (isRoot /\ RoleIsHidden(at, node)) ELSE ~RoleIsOpen(at, node))
      isFaint == IF how.isBare THEN FALSE ELSE ~WebIsHtml(s, node, {N("area")}) /\ ~RoleIsSeen(at, node)
      aims == IF how.isHeld THEN <<>> ELSE RoleAims(s, node, N("aria-labelledby"))
      held == RoleTexts(at, seen, aims, <<32>>, LAMBDA now, one : IF one \in now THEN RoleNothing(now) ELSE RoleText(at, now, one, [how EXCEPT !.isHeld = TRUE, !.isIn = TRUE, !.isBare = RoleIsHidden(at, one)]))
      label == RoleWord(s, node, N("aria-label"))
      hosts == IF role = N("none") /\ ~WebIsHtml(s, node, {N("caption"), N("label"), N("legend")}) THEN <<>> ELSE RoleHost(at, seen, node, how)
      good == SelectSeq(hosts, LAMBDA one : RoleSays(one.text))
      \* HTML-AAM names the cells and rows of a table by attributes only.
      isCell == RoleGiven(s, node) = <<>> /\ WebIsHtml(s, node, {N("td"), N("th"), N("tr")})
      content == RoleContent(at, seen, node, how)
  IN CASE isGone -> RoleNothing(seen)
       [] isFaint -> RoleContent(at, seen, node, how)
       [] RoleSays(held.text) -> held
       [] ~isRoot /\ how.isIn /\ role \in RoleControls -> RoleValue(at, seen, node, role, how)
       [] RoleSays(label) /\ ~WebIsSlot(s, node) -> [text |-> label, seen |-> seen]
       [] good # <<>> -> good[1]
       [] ShapeLocal(s, node) \in TextUndrawn -> RoleNothing(seen)
       [] (how.isIn \/ (role \in RoleNamedByContent /\ ~isCell)) /\ RoleSays(content.text) -> content
       [] WebIsHtml(s, node, {N("img")}) /\ role = N("none") -> RoleNothing(seen)
       [] RoleSays(RoleWord(s, node, N("title"))) -> [text |-> RoleWord(s, node, N("title")), seen |-> seen]
       [] OTHER -> IF how.isIn THEN content ELSE RoleNothing(seen)
\* What WebDriver's commands give for an element. HTML-AAM names elements without a role attribute even where their role can't have a name.
RoleTold(s, node) == Ok(s, Str(IF WebIsConnected(s, node) THEN RoleOf(s, node) ELSE <<>>))
RoleNameTold(s, node) ==
  LET at == RoleReady(s, node)
      got == RoleNamed(at, {}, node, [isHeld |-> FALSE, isBare |-> FALSE, isIn |-> FALSE, open |-> {node}])
  IN Ok(s, Str(IF ~WebIsConnected(s, node) \/ (RoleGiven(s, node) \in RoleUnnamed /\ RoleOf(s, node) = RoleGiven(s, node)) THEN <<>> ELSE WebStripSpaces(got.text)))
\* The elements right below one in the accessibility tree, in which generic boxes don't count.
RoleBelow(at, node) ==
  LET s == at.g.s
      kids == SelectSeq(LayoutKids(s, node), LAMBDA kid : kid \notin DOMAIN at.owned)
      moved == SelectSeq(RoleAims(s, node, N("aria-owns")), LAMBDA one : IF one \in DOMAIN at.owned THEN at.owned[one] = node ELSE FALSE)
  IN ConcatMap(SelectSeq(kids \o moved, LAMBDA kid : WebIs(s, kid, "Element")), LAMBDA kid :
       IF ~RoleIsOpen(at, kid) \/ RoleIsAside(s, kid) THEN <<>> ELSE IF RoleIsSeen(at, kid) /\ RoleOf(s, kid) \notin {N("generic"), N("none")} THEN <<kid>> ELSE RoleBelow(at, kid))
RoleAbove(at, node) ==
  LET up == IF node \in DOMAIN at.owned THEN at.owned[node] ELSE WebFlatParent(at.g.s, node) IN
  IF up = Null THEN Null ELSE IF ~WebIs(at.g.s, up, "Element") THEN Null ELSE IF RoleIsSeen(at, up) /\ RoleOf(at.g.s, up) \notin {N("generic"), N("none")} THEN up ELSE RoleAbove(at, up)
RoleAboveTold(s, node) == Ok(s, RoleAbove(RoleReady(s, node), node))
RoleBelowTold(s, node) == LET at == RoleReady(s, node) IN CreateArrayFromList(at.g.s, RoleBelow(at, node))
\* Whether an element is checked or pressed, where its role has that state (WAI-ARIA §6.6).
RoleStateTold(s, node, key) ==
  LET role == RoleOf(s, node)
      isInput == WebIsHtml(s, node, {N("input")}) /\ role \in {N("checkbox"), N("radio"), N("switch")}
      word == WebLower(RoleWord(s, node, IF key = N("checked") THEN N("aria-checked") ELSE N("aria-pressed")))
      has == role \in (IF key = N("checked") THEN {N("checkbox"), N("menuitemcheckbox"), N("menuitemradio"), N("radio"), N("switch")} ELSE {N("button")})
  IN Ok(s, IF ~has THEN Undefined
           ELSE IF key = N("checked") /\ isInput THEN Str(IF WebFlag(s, node, "isIndeterminate") THEN N("mixed") ELSE IF WebFlag(s, node, "isChecked") THEN N("true") ELSE N("false"))
           ELSE IF word \in {N("false"), N("mixed"), N("true")} THEN Str(word) ELSE IF key = N("checked") THEN Str(N("false")) ELSE Undefined)
