\* How an edit takes away what is between two lines of an editing host. No specification covers all of it: execCommand §8.2 joins whole
\* blocks, while browsers move one line, up to its br element or newline, and keep the white-space that it had.
JoinOf(got, node) == got.cx.known[LayoutTarget(node)].used
JoinBlock(got, host, node) ==
  IF node = host THEN host ELSE IF ~WebIs(got.s, node, "Element") THEN JoinBlock(got, host, O(got.s, node).slots.parent)
  ELSE LET display == JoinOf(got, node)[N("display")] IN IF TextIsBlock(display) \/ display \in TableParts THEN node ELSE JoinBlock(got, host, O(got.s, node).slots.parent)
JoinSpacing(got, node) == LET v == JoinOf(got, IF WebIs(got.s, node, "Element") THEN node ELSE O(got.s, node).slots.parent) IN <<v[N("white-space-collapse")], v[N("text-wrap-mode")]>>
JoinSpaceText(pair) ==
  CASE pair = <<N("collapse"), N("wrap")>> -> N("normal") [] pair = <<N("collapse"), N("nowrap")>> -> N("nowrap") [] pair = <<N("preserve"), N("wrap")>> -> N("pre-wrap")
    [] pair = <<N("preserve"), N("nowrap")>> -> N("pre") [] pair = <<N("preserve-breaks"), N("wrap")>> -> N("pre-line") [] OTHER -> pair[1] \o <<32>> \o pair[2]
\* The child of a node that a point below it is in, or that comes next after a point of its own, or Null.
JoinChild(s, up, point) == IF point.node # up THEN WebBelow(s, point.node, up) ELSE LET kids == WebChildren(s, up) IN IF point.offset < Len(kids) THEN kids[point.offset + 1] ELSE Null
JoinIsHollow(s, node) ==
  \A one \in Range(WebInclusiveDescendants(s, node)) :
    IF WebIs(s, one, "Text") THEN O(s, one).slots.data = <<>> ELSE ~TextIsReplaced(s, one) /\ ~WebIsHtml(s, one, {N("br"), N("hr"), N("table"), N("select")})
\* Removes a node that has nothing left, and then its parent if that has nothing else, below an ancestor of a kept node.
JoinSwept(s, node, host, kept) ==
  IF node = host \/ WebIsInclusiveAncestor(s, node, kept) \/ ~JoinIsHollow(s, node) THEN s ELSE JoinSwept(WebRemove(s, node), O(s, node).slots.parent, host, kept)
\* Gives a moved node the white-space that it had.
JoinSpaced(s, node, spacing) ==
  LET span == WebCreateElement(s, O(s, node).slots.doc, WebHtmlNamespace, Null, N("span"), Absent, FALSE, Absent)
      isText == WebIs(s, node, "Text")
      element == IF isText THEN span.v ELSE node
      style == ElementCSSInlineStyle_get_style(IF isText THEN WebInsert(WebInsert(span.s, span.v, O(s, node).slots.parent, node), node, span.v, Null) ELSE s, element)
  IN IF isText \/ WebIs(s, node, "HTMLElement") THEN WebStyleSet(style.s, Val(style), N("white-space"), Str(JoinSpaceText(spacing))).s ELSE s
\* Takes the break at a line's end away: a br element or a newline.
JoinUnbroken(s, edge) == IF WebIs(s, edge.from.node, "Text") THEN WebReplaceData(s, edge.from.node, edge.from.offset, 1, <<>>).s ELSE WebRemove(s, WebChildren(s, edge.from.node)[edge.from.offset + 1])
\* Moves the line after the one with a number to its end, as [s, at], where at is the caret's new place.
JoinLines(got, host, lines, i) ==
  LET s == got.s
      upper == lines[i]
      lower == lines[i + 1]
      at == IF upper.items = <<>> THEN upper.right.from ELSE upper.items[Len(upper.items)].to
      from == IF lower.items = <<>> THEN lower.right.from ELSE lower.items[1].from
      isPlain == upper.right.kind = "line" /\ lower.left.kind = "line"
      target == JoinBlock(got, host, at.node)
      block == JoinBlock(got, host, from.node)
      IsJoined(node) == node = host \/ (JoinOf(got, node)[N("display")] \in {N("block"), N("flow-root"), N("list-item")} /\ ~WebIsHtml(s, node, {N("table"), N("fieldset"), N("details")}))
      idle == SelectSeq(WebDescendants(s, host), LAMBDA node : WebIs(s, node, "Text") /\ WebIsContained(s, node, at, from) /\ \A k \in DOMAIN O(s, node).slots.data : LayoutIsSpace(O(s, node).slots.data[k]))
      first == JoinChild(s, block, from)
      last == IF at.node = target THEN IF at.offset = 0 THEN Null ELSE WebChildren(s, target)[at.offset] ELSE WebBelow(s, at.node, target)
      isBroken == upper.right.kind = "line" /\ (upper.items # <<>> \/ lower.items # <<>>)
      s1 == WebRemoveEach(IF isBroken THEN JoinUnbroken(s, upper.right) ELSE s, idle)
      edge == IF lower.right = Absent THEN Absent ELSE IF ~WebIsInclusiveAncestor(s, block, lower.right.from.node) THEN Absent ELSE lower.right
      isText == IF edge = Absent THEN FALSE ELSE WebIs(s, edge.from.node, "Text")
      ending == IF edge = Absent \/ isText THEN Null ELSE WebChildren(s, edge.from.node)[edge.from.offset + 1]
      end == IF edge = Absent THEN WebPoint(block, WebNodeLength(s1, block)) ELSE IF isText THEN edge.from ELSE WebPoint(edge.from.node, WebIndex(s1, ending))
      s2 == IF edge = Absent THEN s1 ELSE IF edge.kind = "line" THEN IF isText THEN JoinUnbroken(s1, edge) ELSE WebRemove(s1, ending) ELSE s1
      start == WebPoint(block, WebIndex(s2, first))
      extracted == WebContents(s2, Absent, start, end, FALSE)
      moved == WebChildren(extracted.s, Val(extracted))
      sources == SubSeq(WebChildren(s2, block), start.offset + 1, start.offset + Len(moved))
      IsOwn(node) == WebIsHtml(s, node, {N("pre")}) /\ ~CssIsAuthored(s, got.cx, LayoutTarget(node), CssCandidates(CssMatchesOf(s, got.cx, LayoutTarget(node)), {N("white-space-collapse")}))
      isPlainPre == IsOwn(target) \/ IsOwn(block)
      Spaced(state, k) == IF isPlainPre \/ JoinSpacing(got, sources[k]) = JoinSpacing(got, target) \/ JoinIsHollow(state, moved[k]) THEN state ELSE JoinSpaced(state, moved[k], JoinSpacing(got, sources[k]))
      s3 == WebFold(Spaced, extracted.s, [k \in DOMAIN moved |-> k] \o <<>>)
      kept == SelectSeq(WebChildren(s3, Val(extracted)), LAMBDA node : ~JoinIsHollow(s3, node))
      next == IF last = Null THEN WebLink(s3, target, "first") ELSE WebLink(s3, last, "next")
      s4 == WebFold(LAMBDA state, node : WebInsert(state, node, target, next), s3, kept)
      isEmpty == upper.items = <<>> /\ upper.right.kind = "line" /\ target # block /\ WebIsInclusiveAncestor(s, target, block)
      IsCell(node) == JoinOf(got, node)[N("display")] \in {N("table-cell"), N("table-caption")}
  IN CASE isPlain -> [s |-> JoinUnbroken(s, upper.right), at |-> at]
       [] isEmpty -> [s |-> JoinSwept(JoinUnbroken(s, upper.right), at.node, host, from.node), at |-> from]
       [] target # block /\ (IsCell(target) \/ IsCell(block)) -> Absent
       [] ~IsJoined(target) \/ ~IsJoined(block) \/ target = block -> WebStopWhere("an edit across the texts of an editing host")
       [] OTHER -> [s |-> JoinSwept(IF first = Null \/ lower.items = <<>> THEN s2 ELSE s4, end.node, host, at.node), at |-> at]
\* What a deletion at a caret does where its text has nothing to delete on that side, as [s, at], or Absent at an end of the host.
JoinBeside(s, host, point, isBack, isWord) ==
  LET got == ViewOf(s, point.node)
      lines == CaretLinesAround(got, point.node)
      caret == CaretOf(got.s, lines, point)
      items == lines[caret.line].items
      near == IF isBack THEN caret.at ELSE caret.at + 1
      item == items[near]
      child == WebChildren(got.s, item.from.node)[item.from.offset + 1]
      above == IF isBack THEN caret.line - 1 ELSE caret.line
      word == EditBeside(CaretUnits(lines[caret.line]), caret.at, ~isBack, TRUE)
      start == items[(IF isBack THEN word ELSE caret.at) + 1].from
      end == items[IF isBack THEN caret.at ELSE word].to
      cut == IF start.node = end.node /\ WebIs(s, start.node, "Text") THEN WebReplaceData(got.s, start.node, start.offset, end.offset - start.offset, <<>>).s ELSE WebContents(got.s, Absent, start, end, FALSE).s
  IN CASE got.cx = Absent \/ lines = <<>> -> Absent
       [] isWord /\ word # caret.at -> [s |-> cut, at |-> start]
       [] near \in DOMAIN items -> [s |-> IF WebIs(s, item.from.node, "Text") THEN WebReplaceData(got.s, item.from.node, item.from.offset, item.to.offset - item.from.offset, <<>>).s ELSE WebRemove(got.s, child), at |-> item.from]
       [] above \in DOMAIN lines /\ above + 1 \in DOMAIN lines -> JoinLines(got, host, lines, above)
       [] OTHER -> Absent
\* Joins the lines on both sides of a deleted range whose ends were in the texts of two blocks, as [s, at], or Absent for another range.
\* A range from the start of a line into a block below it leaves that block, with the caret in it.
JoinCut(s, host, start, end) ==
  LET got == ViewOf(s, host)
      lines == CaretLinesAround(got, host)
      upper == CaretOf(got.s, lines, start)
      lower == CaretOf(got.s, lines, WebPoint(end.node, 0))
      isMet == upper.line + 1 = lower.line /\ upper.at = Len(lines[upper.line].items) /\ upper.at # 0 /\ lower.at = 0
      last == lines[upper.line].items[upper.at].to
      outer == JoinBlock(got, host, start.node)
      inner == JoinBlock(got, host, end.node)
      isWhole == outer # inner /\ WebIsInclusiveAncestor(s, outer, inner) /\ lower.at = 0 /\ lines[lower.line].items # <<>> /\ WebPosition(s, lines[lower.line].items[1].from, start) = 1
      isFirst == lower.line = 1 \/ (IF lower.line = 1 THEN FALSE ELSE lines[lower.line - 1].right.kind = "line" /\ WebPosition(s, lines[lower.line - 1].right.to, start) # 1)
  IN IF got.cx # Absent /\ lines # <<>> /\ WebIs(s, end.node, "Text") /\ isWhole /\ isFirst THEN [s |-> s, at |-> WebPoint(end.node, 0)]
     ELSE IF ~WebIs(s, start.node, "Text") \/ ~WebIs(s, end.node, "Text") \/ got.cx = Absent THEN Absent
     ELSE IF lines = <<>> \/ JoinBlock(got, host, start.node) = JoinBlock(got, host, end.node) THEN Absent
     ELSE IF ~isMet THEN Absent ELSE IF JoinBlock(got, host, last.node) # JoinBlock(got, host, start.node) THEN Absent ELSE JoinLines(got, host, lines, upper.line)
