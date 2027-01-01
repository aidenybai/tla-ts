\* Where a caret can stop (Selection API §3, which leaves the units of modify() to the user agent). An item is a character, whose
\* place is between two boundary points, or a break: "line" for a br element or a kept newline, "block" for the edge of a block.
CaretItem(kind, unit, from, to) == [kind |-> kind, unit |-> unit, from |-> from, to |-> to]
CaretPut(acc, item) == [acc EXCEPT !.items = Append(IF acc.held = Absent THEN @ ELSE Append(@, acc.held), item), !.held = Absent, !.isStart = FALSE]
CaretBreak(acc, kind, from, to) == [acc EXCEPT !.items = Append(@, CaretItem(kind, 10, from, to)), !.held = Absent, !.isStart = TRUE]
CaretText(acc, node, units, collapse) ==
  LET keepsSpaces == collapse \in {N("preserve"), N("break-spaces")}
      keepsLines == keepsSpaces \/ collapse = N("preserve-breaks")
      Step(now, i) ==
        LET item == CaretItem("char", units[i], WebPoint(node, i - 1), WebPoint(node, i)) IN
        IF units[i] = 10 /\ keepsLines THEN CaretBreak(now, "line", item.from, item.to)
        ELSE IF units[i] \in 56320..57343 /\ (IF i = 1 THEN FALSE ELSE units[i - 1] \in 55296..56319) THEN [now EXCEPT !.items[Len(now.items)].to = item.to]
        ELSE IF keepsSpaces \/ ~LayoutIsSpace(units[i]) THEN CaretPut(now, item)
        ELSE IF now.isStart THEN now
        ELSE IF now.held = Absent THEN [now EXCEPT !.held = [item EXCEPT !.unit = 32]] ELSE now
  IN WebFold(Step, acc, [i \in DOMAIN units |-> i] \o <<>>)
\* The items of a node in a tree that is laid out. Only a node with the wanted editing host has any.
CaretWalk(s, cx, acc, node, host) ==
  LET parent == O(s, node).slots.parent
      isText == WebIs(s, node, "Text")
      holder == LayoutTarget(IF isText THEN parent ELSE node)
      isKnown == (isText \/ WebIs(s, node, "Element")) /\ holder \in DOMAIN cx.known
      v == cx.known[holder].used
      display == v[N("display")]
      isOther == CaretHost(s, IF isText THEN parent ELSE node) # host
      before == WebPoint(parent, WebIndex(s, node))
      after == WebPoint(parent, before.offset + 1)
      \* What an editing host doesn't let the user edit counts as one character.
      isIsland == host # Null /\ isOther /\ CaretHost(s, parent) = host
      Inside(state) == WebFold(LAMBDA inner, kid : CaretWalk(s, cx, inner, kid, host), state, WebChildren(s, node))
  IN CASE ~isKnown -> acc
       [] isText -> IF isOther \/ v[N("visibility")] # N("visible") THEN acc ELSE CaretText(acc, node, O(s, node).slots.data, v[N("white-space-collapse")])
       [] display = N("none") -> acc
       [] isIsland -> CaretPut(acc, CaretItem("char", 65532, before, after))
       [] WebIsHtml(s, node, {N("br")}) -> IF isOther THEN acc ELSE CaretBreak(acc, "line", before, after)
       [] TextIsReplaced(s, node) \/ WebIsHtml(s, node, {N("select")}) \/ WebIs(s, node, "SVGElement") -> IF isOther THEN acc ELSE CaretPut(acc, CaretItem("char", 65532, before, after))
       [] TextIsBlock(display) \/ display \in TableParts -> CaretBreak(Inside(CaretBreak(acc, "block", before, before)), "block", after, after)
       [] OTHER -> Inside(acc)
\* The outermost editing host around a node, or Null outside of one.
CaretHost(s, node) ==
  LET ups == SelectSeq(LayoutUps(s, node), LAMBDA up : WebIs(s, up, "HTMLElement"))
      isIn == IF ups = <<>> THEN FALSE ELSE WebIsMutableHost(s, ups[1])
      out == SelectSeq([i \in DOMAIN ups |-> i] \o <<>>, LAMBDA i : ~WebIsMutableHost(s, ups[i]))
  IN IF ~isIn THEN Null ELSE IF out = <<>> THEN ups[Len(ups)] ELSE ups[out[1] - 1]
\* The lines between breaks. A line without characters counts only if a br element or a newline ends it.
CaretLines(items) ==
  LET Step(acc, item) ==
        IF item.kind = "char" THEN [acc EXCEPT !.items = Append(@, item)]
        ELSE [lines |-> IF acc.items = <<>> /\ item.kind = "block" THEN acc.lines ELSE Append(acc.lines, [items |-> acc.items, left |-> acc.left, right |-> item]), items |-> <<>>, left |-> item]
      all == WebFold(Step, [lines |-> <<>>, items |-> <<>>, left |-> Absent], items)
  IN IF all.items = <<>> THEN all.lines ELSE Append(all.lines, [items |-> all.items, left |-> all.left, right |-> Absent])
\* The caret [line, at] of a boundary point: at counts the line's characters before it.
CaretOf(s, lines, point) ==
  LET IsPast(i) == IF lines[i].left = Absent THEN TRUE ELSE WebPosition(s, lines[i].left.to, point) # 1
      line == LayoutMax(1, Len(SelectSeq([i \in DOMAIN lines |-> i] \o <<>>, IsPast)))
  IN [line |-> line, at |-> Len(SelectSeq(lines[line].items, LAMBDA item : WebPosition(s, item.from, point) = -1))]
\* The boundary point of a caret, next to the character that it came past.
CaretPoint(s, lines, caret, isForward) ==
  LET line == lines[caret.line]
      size == Len(line.items)
      IsIn(edge, point) == IF edge = Absent THEN FALSE ELSE edge.kind = "line" /\ WebIs(s, point.node, "Text")
  IN IF size = 0 THEN IF IsIn(line.right, line.right.from) THEN line.right.from ELSE IF line.left = Absent THEN line.right.from ELSE IF IsIn(line.left, line.left.to) THEN line.left.to ELSE line.right.from
     ELSE IF caret.at = 0 \/ (~isForward /\ caret.at < size) THEN line.items[caret.at + 1].from ELSE line.items[caret.at].to
CaretUnits(line) == [i \in DOMAIN line.items |-> line.items[i].unit] \o <<>>
\* A word ends where the script changes to or from one of East Asia.
CaretKind(unit) ==
  IF LayoutIsSpace(unit) \/ unit = 160 THEN "space" ELSE IF unit \in 44032..55203 \/ unit \in 4352..4607 \/ unit \in 12593..12686 THEN "hangul"
  ELSE IF unit \in 12353..12447 THEN "hiragana" ELSE IF unit \in 12449..12543 THEN "katakana" ELSE IF unit \in 13312..19903 \/ unit \in 19968..40959 THEN "han" ELSE IF EditIsWord(unit) /\ unit # 65532 THEN "word" ELSE "mark"
CaretRunEnd(units, at, kind) == IF at >= Len(units) THEN at ELSE IF CaretKind(units[at + 1]) # kind THEN at ELSE CaretRunEnd(units, at + 1, kind)
CaretRunStart(units, at, kind) == IF at <= 0 THEN 0 ELSE IF CaretKind(units[at]) # kind THEN at ELSE CaretRunStart(units, at - 1, kind)
\* Whether a character is part of the word on both of its sides, as in "it's" and "3.14" (UAX #29 §4.1.1, WB6 to WB12).
CaretIsJoint(units, i) ==
  IF i <= 1 \/ i >= Len(units) THEN FALSE
  ELSE LET InNumber(at) == units[at] \in 48..57
           InWord(at) == CaretKind(units[at]) \in {"word", "hangul"} /\ ~InNumber(at) /\ units[at] # 95
       IN (units[i] \in {39, 46, 58, 183, 8216, 8217} /\ InWord(i - 1) /\ InWord(i + 1)) \/ (units[i] \in {39, 44, 46, 59, 8216, 8217} /\ InNumber(i - 1) /\ InNumber(i + 1))
\* The word that starts at a caret or holds it, as the number of characters before its start and its end. A space or a mark is one by itself.
CaretSpan(units, at) ==
  LET kinds == [i \in DOMAIN units |-> IF CaretIsJoint(units, i) THEN "word" ELSE LET kind == CaretKind(units[i]) IN IF kind = "hangul" THEN "word" ELSE kind] \o <<>>
      kind == kinds[at + 1]
      others == SelectSeq([i \in DOMAIN kinds |-> i] \o <<>>, LAMBDA i : kinds[i] # kind)
      before == SelectSeq(others, LAMBDA i : i <= at)
      after == SelectSeq(others, LAMBDA i : i > at)
  IN IF at >= Len(units) THEN <<at, at>> ELSE IF kind \in {"space", "mark"} THEN <<at, at + 1>>
     ELSE <<IF before = <<>> THEN 0 ELSE before[Len(before)], IF after = <<>> THEN Len(units) ELSE after[1] - 1>>
\* The paragraph around a caret, with the newline that ends it.
CaretParagraph(units, at) ==
  LET breaks == SelectSeq([i \in DOMAIN units |-> i] \o <<>>, LAMBDA i : units[i] = 10)
      before == SelectSeq(breaks, LAMBDA i : i <= at)
      after == SelectSeq(breaks, LAMBDA i : i > at)
  IN <<IF before = <<>> THEN 0 ELSE before[Len(before)], IF after = <<>> THEN Len(units) ELSE after[1]>>
CaretByWord(lines, caret, isForward) ==
  LET units == CaretUnits(lines[caret.line])
      from == IF isForward THEN CaretRunEnd(units, caret.at, "space") ELSE CaretRunStart(units, caret.at, "space")
      isOver == IF isForward THEN from >= Len(units) ELSE from = 0
      next == IF isForward THEN caret.line + 1 ELSE caret.line - 1
  IN IF isOver THEN IF next \notin DOMAIN lines THEN [caret EXCEPT !.at = from] ELSE CaretByWord(lines, [line |-> next, at |-> IF isForward THEN 0 ELSE Len(lines[next].items)], isForward)
     ELSE [caret EXCEPT !.at = IF isForward THEN CaretRunEnd(units, from, CaretKind(units[from + 1])) ELSE CaretRunStart(units, from, CaretKind(units[from]))]
\* The places where a line's sentences start, and its end.
CaretSentences(units) ==
  LET IsStart(i) == IF i = 0 \/ i = Len(units) THEN TRUE ELSE
        LET last == CaretRunStart(units, i, "space") IN CaretKind(units[i]) = "space" /\ CaretKind(units[i + 1]) # "space" /\ (IF last = 0 THEN FALSE ELSE units[last] \in {33, 46, 63})
  IN SelectSeq([i \in 1..(Len(units) + 1) |-> i - 1] \o <<>>, IsStart)
CaretBySentence(lines, caret, isForward, isEdge) ==
  LET units == CaretUnits(lines[caret.line])
      places == CaretSentences(units)
      later == SelectSeq(places, LAMBDA at : at > caret.at \/ (isEdge /\ at = Len(units)))
      sooner == SelectSeq(places, LAMBDA at : at < caret.at \/ (isEdge /\ at = caret.at /\ at < Len(units)) \/ (isEdge /\ at = 0))
      next == IF isForward THEN caret.line + 1 ELSE caret.line - 1
  IN IF isForward THEN IF later # <<>> THEN [caret EXCEPT !.at = IF isEdge THEN CaretRunStart(units, later[1], "space") ELSE later[1]] ELSE IF next \in DOMAIN lines THEN [line |-> next, at |-> 0] ELSE caret
     ELSE IF sooner # <<>> THEN [caret EXCEPT !.at = sooner[Len(sooner)]] ELSE IF next \notin DOMAIN lines THEN caret
     ELSE LET above == CaretSentences(CaretUnits(lines[next])) IN [line |-> next, at |-> IF Len(above) < 2 THEN 0 ELSE above[Len(above) - 1]]
\* The rows that a line breaks into, as pairs of carets, and the place of a caret along its row.
CaretBoxes(got, line) == [i \in DOMAIN line.items |-> LET item == line.items[i] IN IF WebIs(got.s, item.from.node, "Text") THEN ViewTextBoxes(got, got.s, item.from.node, item.from.offset, item.to.offset) ELSE <<>>] \o <<>>
CaretRows(got, line) ==
  LET boxes == CaretBoxes(got, line)
      IsBelow(one, other) ==
        IF one = <<>> \/ other = <<>> THEN FALSE ELSE IF ModeIsTall(one[1].mode) THEN one[1].x >= other[1].x + other[1].w \/ one[1].x + one[1].w <= other[1].x ELSE one[1].y >= other[1].y + other[1].h
      Step(acc, i) == IF IsBelow(boxes[i], acc.box) THEN [starts |-> Append(acc.starts, i - 1), box |-> boxes[i]] ELSE [acc EXCEPT !.box = IF boxes[i] = <<>> THEN @ ELSE boxes[i]]
      starts == WebFold(Step, [starts |-> <<0>>, box |-> <<>>], [i \in DOMAIN boxes |-> i] \o <<>>).starts
  IN [i \in DOMAIN starts |-> <<starts[i], IF i = Len(starts) THEN Len(boxes) ELSE LayoutMax(starts[i], starts[i + 1] - 1)>>] \o <<>>
CaretRowOf(rows, at) == LayoutMax(1, Len(SelectSeq(rows, LAMBDA row : row[1] <= at)))
CaretAcross(got, line, at) ==
  LET size == Len(line.items)
      item == line.items[IF at < size THEN at + 1 ELSE size]
      boxes == IF size = 0 THEN <<>> ELSE IF WebIs(got.s, item.from.node, "Text") THEN ViewTextBoxes(got, got.s, item.from.node, item.from.offset, item.to.offset) ELSE <<>>
  IN IF boxes = <<>> THEN 0 ELSE IF ModeIsTall(boxes[1].mode) THEN IF at < size THEN boxes[1].y ELSE boxes[1].y + boxes[1].h ELSE IF at < size THEN boxes[1].x ELSE boxes[1].x + boxes[1].w
CaretNear(got, lines, line, row, x) ==
  LET Off(at) == LET across == CaretAcross(got, lines[line], at) IN IF across > x THEN across - x ELSE x - across
      places == [i \in 1..(row[2] - row[1] + 1) |-> <<row[1] + i - 1, Off(row[1] + i - 1)>>] \o <<>>
  IN [line |-> line, at |-> WebFold(LAMBDA best, place : IF place[2] < best[2] THEN place ELSE best, places[1], places)[1]]
CaretByLine(got, lines, caret, isForward, isParagraph) ==
  LET rows == CaretRows(got, lines[caret.line])
      row == IF isForward THEN CaretRowOf(rows, caret.at) + 1 ELSE CaretRowOf(rows, caret.at) - 1
      next == IF isForward THEN caret.line + 1 ELSE caret.line - 1
      others == CaretRows(got, lines[next])
      x == CaretAcross(got, lines[caret.line], caret.at)
  IN IF ~isParagraph /\ row \in DOMAIN rows THEN CaretNear(got, lines, caret.line, rows[row], x)
     ELSE IF next \notin DOMAIN lines THEN [caret EXCEPT !.at = IF isForward THEN Len(lines[caret.line].items) ELSE 0] ELSE CaretNear(got, lines, next, others[IF isForward THEN 1 ELSE Len(others)], x)
CaretMoved(got, lines, caret, isForward, unit) ==
  LET size == Len(lines[caret.line].items)
      next == IF isForward THEN caret.line + 1 ELSE caret.line - 1
      row == CaretRows(got, lines[caret.line])[CaretRowOf(CaretRows(got, lines[caret.line]), caret.at)]
  IN CASE unit = N("character") -> IF isForward /\ caret.at < size THEN [caret EXCEPT !.at = @ + 1] ELSE IF ~isForward /\ caret.at > 0 THEN [caret EXCEPT !.at = @ - 1]
                                   ELSE IF next \in DOMAIN lines THEN [line |-> next, at |-> IF isForward THEN 0 ELSE Len(lines[next].items)] ELSE caret
       [] unit = N("word") -> CaretByWord(lines, caret, isForward)
       [] unit \in {N("sentence"), N("sentenceboundary")} -> CaretBySentence(lines, caret, isForward, unit # N("sentence"))
       [] unit \in {N("line"), N("paragraph")} -> CaretByLine(got, lines, caret, isForward, unit = N("paragraph"))
       [] unit = N("lineboundary") -> [caret EXCEPT !.at = IF isForward THEN row[2] ELSE row[1]]
       [] unit = N("paragraphboundary") -> [caret EXCEPT !.at = IF isForward THEN size ELSE 0]
       [] OTHER -> IF isForward THEN [line |-> Len(lines), at |-> Len(lines[Len(lines)].items)] ELSE [line |-> 1, at |-> 0]
\* Whether the text at a caret runs from the left to the right. Units other than words ask for the direction of the block. The
\* ends of a line in a plaintext one are on the sides that its first strong character tells.
CaretIsLtr(got, lines, caret, unit, node) ==
  LET units == CaretUnits(lines[caret.line])
      side == IF unit # N("word") \/ units = <<>> THEN Absent ELSE WebStrongSide(<<units[IF caret.at < Len(units) THEN caret.at + 1 ELSE caret.at]>>)
      ups == SelectSeq(LayoutUps(got.s, node), LAMBDA up : LayoutTarget(up) \in DOMAIN got.cx.known)
      Used(up) == got.cx.known[LayoutTarget(up)].used
      blocks == SelectSeq(ups, LAMBDA up : Used(up)[N("display")] \notin {N("inline"), N("contents")})
      first == IF unit # N("lineboundary") \/ blocks = <<>> THEN Absent ELSE IF Used(blocks[1])[N("unicode-bidi")] = N("plaintext") THEN WebStrongSide(units) ELSE Absent
  IN IF side # Absent THEN side = N("ltr") ELSE IF first # Absent THEN first = N("ltr") ELSE IF ups = <<>> THEN TRUE ELSE Used(ups[1])[N("direction")] = N("ltr")
\* Whether each character of a line runs from the left to the right, where a neutral one follows both of its neighbors or else the block.
CaretSides(units, isLtr) ==
  LET all == [i \in DOMAIN units |-> LET side == WebStrongSide(<<units[i]>>) IN IF side # Absent THEN side = N("ltr") ELSE IF units[i] \in 48..57 THEN TRUE ELSE Absent] \o <<>>
      Next(acc, side) == Append(acc, IF side = Absent THEN IF acc = <<>> THEN isLtr ELSE acc[Len(acc)] ELSE side)
      before == WebFold(Next, <<>>, all)
      after == Reverse(WebFold(Next, <<>>, Reverse(all)))
  IN [i \in DOMAIN all |-> IF before[i] = after[i] THEN before[i] ELSE isLtr] \o <<>>
\* The indices of a line's characters from the left to the right.
CaretOrder(sides, isLtr) ==
  LET Step(acc, i) ==
        IF sides[i] = isLtr THEN [done |-> acc.done \o acc.run \o <<i>>, run |-> <<>>] ELSE [acc EXCEPT !.run = <<i>> \o @]
      all == WebFold(Step, [done |-> <<>>, run |-> <<>>], [i \in DOMAIN sides |-> i] \o <<>>)
  IN IF isLtr THEN all.done \o all.run ELSE Reverse(all.done \o all.run)
\* The caret one character to the left or the right. Where two directions meet, the block's own tells its place.
CaretAside(lines, caret, isLtr, isRight) ==
  LET units == CaretUnits(lines[caret.line])
      size == Len(units)
      sides == CaretSides(units, isLtr)
      order == CaretOrder(sides, isLtr)
      isLate == IF caret.at = 0 THEN TRUE ELSE IF caret.at = size THEN FALSE ELSE sides[caret.at] # isLtr /\ sides[caret.at + 1] = isLtr
      by == IF isLate THEN caret.at + 1 ELSE caret.at
      gap == IF sides[by] = isLate THEN WebIndexIn(order, by) - 1 ELSE WebIndexIn(order, by)
      moved == IF isRight THEN gap + 1 ELSE gap - 1
      isLeftOne == IF moved = 0 THEN FALSE ELSE IF moved = size THEN TRUE ELSE sides[order[moved]] = isLtr \/ sides[order[moved + 1]] # isLtr
      beside == order[IF isLeftOne THEN moved ELSE moved + 1]
      next == IF isRight = isLtr THEN caret.line + 1 ELSE caret.line - 1
  IN IF size # 0 /\ (IF size = 0 THEN FALSE ELSE moved \in 0..size) THEN [caret EXCEPT !.at = IF sides[beside] = isLeftOne THEN beside ELSE beside - 1]
     ELSE IF next \in DOMAIN lines THEN [line |-> next, at |-> IF isRight = isLtr THEN 0 ELSE Len(lines[next].items)] ELSE caret
\* The lines of the editing host or of the tree that a node is in.
CaretLinesAround(got, node) ==
  LET s == got.s
      root == IF WebIs(s, node, "Document") THEN WebDocumentElement(s, node) ELSE IF WebIsShadowRoot(s, WebRoot(s, node)) THEN WebRoot(s, node) ELSE WebDocumentElement(s, O(s, node).slots.doc)
      host == CaretHost(s, node)
      walked == WebFold(LAMBDA acc, kid : CaretWalk(s, got.cx, acc, kid, host), [items |-> <<>>, held |-> Absent, isStart |-> TRUE], WebChildren(s, IF host = Null THEN root ELSE host))
  IN CaretLines(walked.items)
Selection_modify(s, this, a) ==
  LET Word(v) == IF v = Absent THEN <<>> ELSE WebLower(v.value)
      alter == Word(a[1])
      way == Word(a[2])
      unit == Word(a[3])
      isKnown == /\ alter \in {N("extend"), N("move")} /\ way \in {N("forward"), N("backward"), N("left"), N("right")}
                 /\ unit \in {N("character"), N("word"), N("sentence"), N("line"), N("paragraph"), N("lineboundary"), N("sentenceboundary"), N("paragraphboundary"), N("documentboundary")}
      anchor == WebSelectionPoint(s, this, TRUE)
      focus == WebSelectionPoint(s, this, FALSE)
      got == ViewOf(s, focus.node)
      lines == CaretLinesAround(got, focus.node)
      caret == CaretOf(s, lines, focus)
      isForward == way = N("forward") \/ (way \in {N("left"), N("right")} /\ CaretIsLtr(got, lines, caret, unit, focus.node) = (way = N("right")))
      isRange == anchor # focus
      isCollapsing == alter = N("move") /\ isRange /\ unit = N("character")
      slots == Slots(s, WebPage(s).selected)
      isAside == unit = N("character") /\ way \in {N("left"), N("right")}
      moved == IF isAside THEN CaretAside(lines, caret, CaretIsLtr(got, lines, caret, unit, focus.node), way = N("right")) ELSE CaretMoved(got, lines, caret, isForward, unit)
      point == IF isCollapsing THEN IF isForward THEN slots.end ELSE slots.start ELSE IF moved = caret THEN focus ELSE CaretPoint(s, lines, moved, caret.line < moved.line \/ (caret.line = moved.line /\ caret.at < moved.at))
      isBackward == WebPosition(s, point, anchor) = -1
  IN IF ~isKnown \/ WebPage(s).selected = Null THEN Ok(s, Undefined) ELSE IF got.cx = Absent THEN Ok(s, Undefined) ELSE IF lines = <<>> THEN Ok(got.s, Undefined)
     ELSE IF alter = N("move") THEN WebSelectPoints(got.s, this, point, point, FALSE, FALSE)
     ELSE IF isBackward THEN WebSelectPoints(got.s, this, point, anchor, TRUE, TRUE) ELSE WebSelectPoints(got.s, this, anchor, point, FALSE, TRUE)
