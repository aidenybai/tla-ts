\* The rendered text of an element (HTML §3.2.7), which its styles tell without a layout. What is collected is a list of texts and required
\* line breaks as [n, units], whose n is 0 for a text. isHeld tells that a space waits for text after it, and isStart that none may come next.
TextPut(acc, units) == [acc EXCEPT !.items = Append(@, [n |-> 0, units |-> units])]
TextFlush(acc) == IF acc.isHeld THEN TextPut([acc EXCEPT !.isHeld = FALSE], <<32>>) ELSE acc
TextLines(acc, n) == [acc EXCEPT !.items = Append(@, [n |-> n, units |-> <<>>]), !.isHeld = FALSE, !.isStart = TRUE]
TextBreak(acc, units) == [TextPut([acc EXCEPT !.isHeld = FALSE], units) EXCEPT !.isStart = TRUE]
TextCollapse(acc, units, i, keepsLines) ==
  IF i > Len(units) THEN acc ELSE
  LET end == IF LayoutIsSpace(units[i]) THEN LayoutSpacesEnd(units, i, FALSE, FALSE) ELSE WebFirstOf(units, {9, 10, 12, 13, 32}, i)
      lines == IF keepsLines THEN SelectSeq(SubSeq(units, i, end - 1), LAMBDA unit : unit = 10) ELSE <<>>
      next == IF ~LayoutIsSpace(units[i]) THEN [TextPut(TextFlush(acc), SubSeq(units, i, end - 1)) EXCEPT !.isStart = FALSE] ELSE IF lines # <<>> THEN TextBreak(acc, lines) ELSE [acc EXCEPT !.isHeld = @ \/ ~acc.isStart]
  IN TextCollapse(next, units, end, keepsLines)
\* Whether the text before a node in its line ends within a word. Neither the edges of inline boxes nor boxes out of flow end one (CSS Text 3 §2.1.1).
TextIsWithin(s, cx, node) ==
  LET prev == WebLink(s, node, "prev")
      parent == O(s, node).slots.parent
  IN IF prev # Null THEN TextEndsWithin(s, cx, prev) ELSE IF parent = Null THEN FALSE ELSE TextIsInline(s, cx, parent) /\ TextIsWithin(s, cx, parent)
TextIsInline(s, cx, node) == IF ~WebIs(s, node, "Element") \/ LayoutTarget(node) \notin DOMAIN cx.known THEN FALSE ELSE cx.known[LayoutTarget(node)].used[N("display")] \in {N("inline"), N("contents")}
TextEndsWithin(s, cx, node) ==
  LET cps == WebCodePoints(O(s, node).slots.data)
      last == WebLink(s, node, "last")
      v == cx.known[LayoutTarget(node)].used
      isStyled == WebIs(s, node, "Element") /\ LayoutTarget(node) \in DOMAIN cx.known
  IN IF WebIs(s, node, "Text") THEN IF cps = <<>> THEN TextIsWithin(s, cx, node) ELSE CasingIsLetter(cps[Len(cps)]) \/ cps[Len(cps)] = 95
     ELSE IF ~isStyled THEN TextIsWithin(s, cx, node) ELSE IF v[N("display")] = N("none") \/ LayoutFlow(v) # "flow" THEN TextIsWithin(s, cx, node)
     ELSE IF ~TextIsInline(s, cx, node) \/ TextIsReplaced(s, node) \/ WebIsHtml(s, node, {N("br")}) THEN FALSE
     ELSE IF last = Null THEN TextIsWithin(s, cx, node) ELSE TextEndsWithin(s, cx, last)
\* The case of a text, which says whether the text goes on with a word that started before it.
TextCase(s, cx, node, case) == IF N("capitalize") \notin Range(WebSplit(case, 1, 1, <<>>)) THEN case ELSE IF TextIsWithin(s, cx, node) THEN case \o N(" -within") ELSE case
\* The text of a node between two offsets as it is drawn, where first letters and first lines have cases of their own.
TextDrawn(s, cx, acc, first, last, node, v) ==
  LET data == O(s, node).slots.data
      case == TextCase(s, cx, node, v[N("text-transform")])
      own == SelectSeq(acc.frags, LAMBDA one : IF one.k # "text" \/ one.node # node THEN FALSE ELSE one.case # case)
      cases == {case} \cup {own[i].case : i \in DOMAIN own}
      language == CasingLanguage(s, node)
      drawn == [one \in cases |-> CasingOf(data, one, language, ~LayoutCollapses(v))]
      CaseAt(i) == LET at == {k \in DOMAIN own : i \in own[k].from..(own[k].to - 1)} IN IF at = {} THEN case ELSE own[CHOOSE k \in at : TRUE].case
  IN IF cases = {N("none")} THEN SubSeq(data, first, last) ELSE IF own = <<>> THEN CasingJoined(drawn[case], first, last)
     ELSE ConcatMap([i \in 1..(last + 1 - first) |-> first + i - 1] \o <<>>, LAMBDA i : drawn[CaseAt(i)][i])
\* What the text of a page needs of its styles, with the fragments where those of its first letters or first lines change the case.
TextReady(s, doc) ==
  LET ready == LayoutReady(s, WebDocumentElement(s, doc), <<>>, Absent)
      names == ready.cx.pseudos \cap {N("::first-letter"), N("::first-line")}
      isCased == IF names = {} THEN FALSE ELSE \E target \in DOMAIN ready.cx.known : target.pseudo \in names /\ ready.cx.known[target].used[N("text-transform")] # ready.cx.known[LayoutTarget(target.node)].used[N("text-transform")]
      laid == LayoutFor(s, doc)
  IN IF isCased THEN [s |-> laid.s, cx |-> laid.cx, frags |-> laid.frags] ELSE [frags |-> <<>>] @@ (IF ready.cx.open = {} THEN ready ELSE [s |-> laid.s, cx |-> laid.cx])
TextIsBlock(display) == display \in {N("block"), N("flow-root"), N("list-item"), N("flow-root list-item"), N("flex"), N("grid"), N("table"), N("table-caption")}
TextIsTabled(display) == display = N("table") \/ display = N("inline-table") \/ display \in TableParts \ {N("table-cell"), N("table-caption")}
TextIsReplaced(s, node) ==
  WebIsHtml(s, node, {N("img"), N("input"), N("textarea"), N("iframe"), N("portal"), N("video"), N("audio"), N("canvas"), N("object"), N("embed"), N("meter"), N("progress")} \cup GateNames \cup CaptureButtons) /\ ~EmbedIsPlain(s, node)
\* Whether a later box of a display follows a node, in the element that holds all of them.
TextHasNext(s, cx, node, display, holder) ==
  LET nodes == WebDescendants(s, holder)
      at == CHOOSE i \in DOMAIN nodes : nodes[i] = node
      Is(one) == IF ~WebIs(s, one, "Element") THEN FALSE ELSE IF LayoutTarget(one) \notin DOMAIN cx.known THEN FALSE ELSE cx.known[LayoutTarget(one)].used[N("display")] = display /\ TextHolder(s, cx, one, display) = holder
  IN \E i \in (at + 1)..Len(nodes) : Is(nodes[i])
\* Whether a cell comes next in a row, after no more than spaces.
TextHasCell(s, cx, node) ==
  IF node = Null THEN FALSE ELSE IF WebIs(s, node, "Element") THEN LayoutTarget(node) \in DOMAIN cx.known /\ (IF LayoutTarget(node) \in DOMAIN cx.known THEN cx.known[LayoutTarget(node)].used[N("display")] = N("table-cell") ELSE FALSE)
  ELSE TextHasCell(s, cx, WebLink(s, node, "next"))
\* The text of an SVG text element.
TextUndrawn == {N("defs"), N("title"), N("desc"), N("metadata"), N("style"), N("script"), N("symbol"), N("pattern"), N("mask"), N("clipPath"), N("marker"), N("linearGradient"), N("radialGradient")}
TextOfSvg(s, node) ==
  IF WebIs(s, node, "Text") THEN O(s, node).slots.data
  ELSE IF ~WebIs(s, node, "SVGElement") THEN <<>>
  ELSE IF O(s, node).slots.local \in TextUndrawn THEN <<>> ELSE ConcatMap(WebChildren(s, node), LAMBDA kid : TextOfSvg(s, kid))
TextHolder(s, cx, node, display) ==
  LET wanted == IF display = N("table-cell") THEN {N("table-row")} ELSE {N("table"), N("inline-table")}
      ups == SelectSeq(Tail(LayoutUps(s, node)), LAMBDA up : LayoutTarget(up) \in DOMAIN cx.known /\ cx.known[LayoutTarget(up)].used[N("display")] \in wanted)
  IN IF ups = <<>> THEN Null ELSE ups[1]
\* The nodes that a node's text comes from: a select has only options and groups of them, and a group only options.
TextKids(s, node) == IF WebIsHtml(s, node, {N("select")}) THEN TextOptions(s, node, {N("option"), N("optgroup")}) ELSE IF WebIsHtml(s, node, {N("optgroup")}) THEN TextOptions(s, node, {N("option")}) ELSE WebChildren(s, node)
TextOptions(s, node, names) ==
  ConcatMap(WebChildren(s, node), LAMBDA kid : IF WebIsHtml(s, kid, names) THEN <<kid>> ELSE IF WebIsHtml(s, kid, {N("optgroup")}) \/ ~WebIs(s, kid, "Element") THEN <<>> ELSE TextOptions(s, kid, names))
TextWalk(s, cx, acc, node) ==
  LET parent == O(s, node).slots.parent
      isText == WebIs(s, node, "Text")
      holder == LayoutTarget(IF isText THEN parent ELSE node)
      isKnown == (isText \/ WebIs(s, node, "Element")) /\ holder \in DOMAIN cx.known
      v == cx.known[holder].used
      collapse == v[N("white-space-collapse")]
      display == v[N("display")]
      data == O(s, node).slots.data
      isWhole == IF acc.range = Absent THEN TRUE ELSE WebIsContained(s, node, acc.range.start, acc.range.end)
      isOut == ~isWhole /\ (WebPosition(s, WebPoint(node, 0), acc.range.end) = 1 \/ WebPosition(s, WebPoint(node, WebNodeLength(s, node)), acc.range.start) = -1)
      first == IF isWhole THEN 1 ELSE IF acc.range.start.node = node THEN acc.range.start.offset + 1 ELSE 1
      last == IF isWhole THEN Len(data) ELSE IF acc.range.end.node = node THEN acc.range.end.offset ELSE Len(data)
      units == TextDrawn(s, cx, acc, first, last, node, v)
      isBlank == \A i \in DOMAIN units : LayoutIsSpace(units[i])
      isBarred == IF acc.range = Absent THEN FALSE ELSE WebIsInert(s, node) \/ UserIsUnselectable(s, cx, node)
      isHidden == v[N("visibility")] # N("visible")
      IsSkipped(kid) == SkipAt([s |-> s, cx |-> cx], kid) # "none"
      Inside(state) == WebFold(LAMBDA inner, kid : TextWalk(s, cx, inner, kid), state, SelectSeq(TextKids(s, node), LAMBDA kid : ~IsSkipped(kid)))
      options == WebIsHtml(s, node, {N("option"), N("optgroup")})
      count == IF WebIsHtml(s, node, {N("p")}) THEN 2 ELSE 1
      Next(state) == IF (IF display = N("table-cell") THEN TextHasCell(s, cx, WebLink(s, node, "next")) ELSE TextHasNext(s, cx, node, display, TextHolder(s, cx, node, display))) THEN TextBreak(state, IF display = N("table-row") THEN <<10>> ELSE <<9>>) ELSE [state EXCEPT !.isHeld = FALSE, !.isStart = TRUE]
      fresh == [acc EXCEPT !.isHeld = FALSE, !.isStart = TRUE]
  IN CASE ~isKnown \/ isOut -> acc
       [] isText -> IF v[N("visibility")] # N("visible") \/ (isBlank /\ (TextIsTabled(display) \/ (display \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")}))) \/ (units = <<>>) \/ (isBarred /\ isBlank) THEN acc
                    ELSE IF isBarred THEN [TextFlush(acc) EXCEPT !.isStart = LayoutIsSpace(units[Len(units)])]
                    ELSE IF collapse \in {N("preserve"), N("break-spaces")} THEN [TextPut(TextFlush(acc), units) EXCEPT !.isStart = units[Len(units)] = 10] ELSE TextCollapse(acc, units, 1, collapse = N("preserve-breaks"))
       [] display = N("none") -> acc
       [] isHidden /\ ~TextIsReplaced(s, node) -> Inside(acc)
       [] WebIsHtml(s, node, {N("br")}) -> IF isBarred THEN acc ELSE TextBreak(acc, <<10>>)
       [] WebIs(s, node, "SVGForeignObjectElement") -> TextLines(Inside(TextLines(acc, 1)), 1)
       [] WebIs(s, node, "SVGElement") ->
            IF acc.range # Absent /\ ShapeTextRoot(s, node) # Null THEN Inside(acc) ELSE IF O(s, node).slots.local = N("text") THEN IF isBarred THEN acc ELSE TextCollapse(acc, TextOfSvg(s, node), 1, FALSE)
            ELSE IF O(s, node).slots.local \in TextUndrawn THEN acc
            ELSE WebFold(LAMBDA inner, kid : TextWalk(s, cx, inner, kid), acc, WebElementChildren(s, node))
       [] TextIsReplaced(s, node) -> IF TextIsBlock(display) THEN TextLines(TextLines(acc, 1), 1) ELSE [TextFlush(acc) EXCEPT !.isStart = FALSE]
       [] display = N("contents") -> Inside(acc)
       [] display = N("table-cell") \/ (display = N("table-row") /\ TextHolder(s, cx, node, display) # Null) -> Next(Inside(fresh))
       [] TextIsBlock(display) \/ options \/ count = 2 -> TextLines(Inside(TextLines(acc, count)), count)
       [] display \in {N("inline-block"), N("inline-flex"), N("inline-grid"), N("inline-grid-lanes"), N("inline-table")} -> [Inside([TextFlush(acc) EXCEPT !.isStart = TRUE]) EXCEPT !.isHeld = FALSE, !.isStart = FALSE]
       [] display \in TableParts -> Inside(fresh)
       [] OTHER -> Inside(acc)
\* The texts, with each run of required breaks between them as its greatest.
TextJoined(items) ==
  LET Step(acc, item) ==
        IF item.n > 0 THEN [acc EXCEPT !.wait = LayoutMax(@, item.n)] ELSE IF item.units = <<>> THEN acc ELSE [units |-> acc.units \o (IF acc.units = <<>> THEN <<>> ELSE Repeat(10, acc.wait)) \o item.units, wait |-> 0]
  IN WebFold(Step, [units |-> <<>>, wait |-> 0], items).units
TextStart(range, frags) == [frags |-> frags, items |-> <<>>, isHeld |-> FALSE, isStart |-> TRUE, range |-> range]
\* The rendered text between two boundary points.
TextBetween(s, range) ==
  LET ready == TextReady(s, WebPage(s).document)
      top == WebCommon(s, range.start.node, range.end.node)
      held == IF WebIs(s, top, "Text") THEN <<top>> ELSE TextKids(s, top)
  IN Ok(ready.s, Str(TextJoined(WebFold(LAMBDA acc, kid : TextWalk(ready.s, ready.cx, acc, kid), TextStart(range, ready.frags), held).items)))
TextRendered(s, element) ==
  LET ready == TextReady(s, O(s, element).slots.doc)
      isShown == LayoutTarget(element) \in DOMAIN ready.cx.known /\ (IF LayoutTarget(element) \in DOMAIN ready.cx.known THEN ready.cx.known[LayoutTarget(element)].used[N("display")] \notin {N("none")} ELSE FALSE)
      walked == WebFold(LAMBDA acc, kid : TextWalk(ready.s, ready.cx, acc, kid), TextStart(Absent, ready.frags), TextKids(s, element))
  IN IF isShown /\ (TextIsReplaced(s, element) \/ SkipAt([s |-> ready.s, cx |-> ready.cx], element) # "none") THEN Ok(ready.s, EmptyStr) ELSE IF isShown THEN Ok(ready.s, Str(TextJoined(walked.items))) ELSE Node_get_textContent(s, element)
