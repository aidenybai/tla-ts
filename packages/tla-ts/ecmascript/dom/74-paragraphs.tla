\* Line breaks and new paragraphs in an editing host (execCommand §8.9 and §8.10), as [s, at], where at is the caret's new place.
\* What can't have a div: these elements, and what a style puts in a line.
ParaPlain == {N("p"), N("pre"), N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6"), N("span"), N("a"), N("b"), N("i"), N("em"), N("strong"), N("u"), N("s"), N("code"), N("font"), N("label"), N("summary"), N("button")}
ParaCells == {N("table-cell"), N("table-caption")}
ParaHolds(got, node) == JoinOf(got, node)[N("display")] \notin {N("inline"), N("inline-block"), N("inline-flex"), N("inline-grid")} /\ ~WebIsHtml(got.s, node, ParaPlain)
ParaMade(s, host, local) == WebCreateElement(s, O(s, host).slots.doc, WebHtmlNamespace, Null, local, Absent, FALSE, Absent)
\* Puts a br element into the innermost first element of a new paragraph without content.
ParaFilled(s, node) ==
  LET kid == WebElementFrom(s, WebLink(s, node, "first"))
      made == ParaMade(s, node, N("br"))
  IN IF kid # Null THEN ParaFilled(s, kid) ELSE WebInsert(made.s, made.v, node, Null)
ParaStart(s, node) == LET kid == WebLink(s, node, "first") IN IF kid = Null \/ WebIsHtml(s, kid, {N("br")}) THEN WebPoint(node, 0) ELSE IF WebIs(s, kid, "Text") THEN WebPoint(kid, 0) ELSE ParaStart(s, kid)
\* Where a caret is in its line: whether nothing visible is before it or after it in its paragraph.
ParaPlace(s, got, point) ==
  LET lines == IF got.cx = Absent THEN <<>> ELSE CaretLinesAround(got, point.node)
      caret == CaretOf(s, lines, point)
      line == lines[caret.line]
  IN IF lines = <<>> THEN [line |-> Absent, isFirst |-> TRUE, isLast |-> TRUE]
     ELSE [line |-> line, isFirst |-> caret.at = 0 /\ (IF line.left = Absent THEN TRUE ELSE line.left.kind = "block"),
           isLast |-> caret.at = Len(line.items) /\ (IF line.right = Absent THEN TRUE ELSE line.right.kind = "block")]
ParaLine(s, got, point, isLast) ==
  LET isText == WebIs(s, point.node, "Text")
      parent == IF isText THEN O(s, point.node).slots.parent ELSE point.node
      isKept == JoinSpacing(got, parent)[1] # N("collapse")
      data == IF isText THEN O(s, point.node).slots.data ELSE <<>>
      split == IF isText /\ point.offset \notin {0, Len(data)} THEN WebSplitText(s, point.node, point.offset) ELSE [s |-> s, v |-> Null]
      kids == WebChildren(s, parent)
      next == IF split.v # Null THEN split.v ELSE IF isText THEN IF point.offset = 0 THEN point.node ELSE WebLink(s, point.node, "next") ELSE IF point.offset < Len(kids) THEN kids[point.offset + 1] ELSE Null
      text == WebNewText(s, O(s, parent).slots.doc, <<10>>)
      br == ParaMade(split.s, parent, N("br"))
      written == IF isText THEN WebReplaceData(s, point.node, point.offset, 0, <<10>>).s ELSE WebInsert(text.s, text.v, parent, next)
      place == IF isText THEN WebPoint(point.node, point.offset + 1) ELSE WebPoint(text.v, 1)
      after == WebLink(written, place.node, "next")
      extra == ParaMade(written, parent, N("br"))
      put == WebInsert(br.s, br.v, parent, next)
      last == ParaMade(put, parent, N("br"))
  IN IF isKept THEN [s |-> IF isLast THEN WebInsert(extra.s, extra.v, parent, after) ELSE written, at |-> place]
     ELSE LET done == IF isLast THEN WebInsert(last.s, last.v, parent, WebLink(put, br.v, "next")) ELSE put IN [s |-> done, at |-> WebPoint(parent, WebIndex(done, br.v) + 1)]
\* Ends a block at a point, and gives the rest to a new one after it.
ParaSplit(s, host, block, point, place) ==
  LET parent == O(s, block).slots.parent
      extracted == WebContents(s, Absent, point, WebPoint(parent, WebIndex(s, block) + 1), FALSE)
      copy == WebLink(extracted.s, Val(extracted), "first")
      plain == ParaMade(extracted.s, host, WebSlotOr(s, O(s, host).slots.doc, "paragraphs", N("div")))
      isHeading == place.isLast /\ WebIsHtml(s, block, {N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6")})
      rest == IF isHeading THEN plain.v ELSE copy
      put == WebInsert(IF isHeading THEN plain.s ELSE extracted.s, rest, parent, WebLink(extracted.s, block, "next"))
      begun == IF place.isFirst THEN ParaFilled(put, block) ELSE put
      done == IF place.isLast THEN ParaFilled(begun, rest) ELSE begun
  IN [s |-> done, at |-> ParaStart(done, rest)]
\* Puts the line around a point, whose block holds other blocks too, into a paragraph of its own.
ParaWrapped(s, host, block, point, line) ==
  LET kids == WebChildren(s, block)
      IsIn(kid) == \/ WebIsInclusiveAncestor(s, kid, point.node)
                   \/ /\ IF line.left = Absent THEN TRUE ELSE WebPosition(s, WebPoint(block, WebIndex(s, kid)), line.left.to) # -1
                      /\ IF line.right = Absent THEN TRUE ELSE WebPosition(s, WebPoint(block, WebIndex(s, kid)), line.right.from) = -1 \/ (line.right.kind = "line" /\ WebPoint(block, WebIndex(s, kid)) = line.right.from)
      held == IF line = Absent THEN kids ELSE SelectSeq(kids, IsIn)
      made == ParaMade(s, host, WebSlotOr(s, O(s, host).slots.doc, "paragraphs", N("div")))
      put == WebInsert(made.s, made.v, block, IF held = <<>> THEN Null ELSE held[1])
      moved == WebFold(LAMBDA state, kid : WebInsert(WebRemove(state, kid), kid, made.v, Null), put, held)
      before == IF held = <<>> THEN 0 ELSE WebIndex(s, held[1])
  IN [s |-> moved, block |-> made.v, point |-> IF point.node = block THEN WebPoint(made.v, LayoutMax(0, point.offset - before)) ELSE point]
ParaBroken(s, host, point, isParagraph) ==
  LET got == ViewOf(s, point.node)
      place == ParaPlace(got.s, got, point)
      block == JoinBlock(got, host, point.node)
      isHolder == block = host \/ JoinOf(got, block)[N("display")] \in ParaCells
      wrapped == ParaWrapped(got.s, host, block, point, place.line)
  IN IF got.cx = Absent THEN WebStopWhere("a new paragraph in an editing host without a layout")
     ELSE IF ~isParagraph \/ (isHolder /\ ~ParaHolds(got, block)) THEN ParaLine(got.s, got, point, place.isLast)
     ELSE IF isHolder THEN ParaSplit(wrapped.s, host, wrapped.block, wrapped.point, place)
     ELSE IF JoinOf(got, block)[N("display")] \in TableParts \/ (WebIsHtml(s, block, {N("li"), N("dt"), N("dd")}) /\ place.isFirst /\ place.isLast) THEN WebStopWhere("a new paragraph in an empty item or outside of a table's cells")
     ELSE ParaSplit(got.s, host, block, point, place)
