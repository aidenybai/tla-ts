
\* Line-clamp containers (CSS Overflow 4 §5.4). While one is laid out, g.clamp is [node, holder, mode, path], whose mode is find to list the clamp
\* opportunities, at to clamp at the one that a path leads to, end where the clamp point follows what is laid out, or none. A path has the
\* index of a kid for each block on the way, and then the index of the first kid that is clamped away or the number of lines that are left.
ClampIs(box) ==
  IF box.node = Null \/ box.k \notin {"block", "atom", "part"} THEN FALSE
  ELSE box.v[N("continue")] # N("normal") /\ box.display # N("embedded") /\ ~LayoutIsFlex(box) /\ ~LayoutIsGrid(box) /\ ~LayoutIsTable(box) /\ ~ColumnsIsHolder(box)
\* The number of lines that a box is clamped to, or Absent.
ClampLines(box) == LET first == CssTokensOf(box.v[N("max-lines")])[1] IN IF first.t = "number" THEN NumToInt(StrToNum(first.raw)) ELSE Absent
ClampPlace(g, box, x, y, w, h, floats, room) ==
  LET Laid(mode, path) == LayoutPlaceBlock([g EXCEPT !.clamp = [node |-> box.node, holder |-> box.node, isTrimmed |-> box.v[N("text-box-trim")] \in {N("trim-end"), N("trim-both")}, mode |-> mode, path |-> path]], box, x, y, w, h, floats, room)
      whole == Laid("find", <<>>)
      told == WebFieldOr(whole, "clamp", [points |-> <<>>, lines |-> 0, tall |-> 0])
      points == <<[path |-> <<IF LayoutHasLines(box) THEN 0 ELSE 1>>, lines |-> 0]>> \o told.points
      lines == ClampLines(box)
      byLines == IF lines = Absent THEN 0 ELSE LET after == {k \in DOMAIN points : points[k].lines >= lines} IN IF after = {} THEN 0 ELSE CHOOSE k \in after : \A other \in after : k <= other
      isAuto == lines = Absent \/ Len(CssNoSpace(CssTokensOf(box.v[N("max-lines")]))) = 2
      edges == LayoutEdges(box.v, room)
      limit == IF h # Absent THEN h ELSE LayoutClampTall(box.v, LayoutLimit, LayoutLimit, Absent, LayoutInset(edges, 1) + LayoutInset(edges, 3))
      last == IF byLines = 0 THEN Len(points) ELSE byLines
      \* The last point up to which the content has room.
      Fits[k \in 1..(last + 1)] == IF k > last THEN last ELSE IF Laid("at", points[k].path).clamp.tall > limit THEN k - 1 ELSE Fits[k + 1]
      byHeight == IF ~isAuto \/ limit >= LayoutLimit \/ told.tall <= limit \/ last = 1 THEN 0 ELSE Fits[2]
      at == IF byHeight = 0 THEN byLines ELSE byHeight
  IN IF ~ClampIs(box) THEN LayoutPlaceBlock(IF LayoutIsOpenBox(g, box) THEN g ELSE StripFree(g), box, x, y, w, h, floats, room) ELSE IF at = 0 THEN whole ELSE Laid("at", points[at].path)

\* Hides what is clamped away, which still has its place, as a box without a size would that clips it. What is discarded has no boxes (§5.5).
ClampVeil(g, frag) == <<g.clamp.node, frag.x, frag.y, frag.x, frag.y>>
ClampDiscards(g) == LayoutValues(g, g.clamp.node)[N("continue")] = N("discard")
ClampHidden(g, frags) == IF ClampDiscards(g) THEN <<>> ELSE [i \in DOMAIN frags |-> [frags[i] EXCEPT !.clip = Append(@, ClampVeil(g, frags[i]))]] \o <<>>
ClampIsGone(g, frags) == IF g.clamp = Absent THEN FALSE ELSE \A i \in DOMAIN frags : ClampVeil(g, frags[i]) \in Range(frags[i].clip)
\* Clips the floats of a container at the end of its content.
ClampFloating(g, frags) == [i \in DOMAIN frags |-> [floating |-> g.clamp.node] @@ frags[i]] \o <<>>
ClampCut(g, box, laid, bottom) ==
  LET Of(frag) == IF "floating" \notin DOMAIN frag THEN frag ELSE IF frag.floating # box.node THEN frag ELSE [frag EXCEPT !.clip = Append(@, <<box.node, 0 - LayoutLimit, 0 - LayoutLimit, LayoutLimit, bottom>>)]
  IN IF g.clamp = Absent THEN laid ELSE IF g.clamp.node # box.node THEN laid ELSE [laid EXCEPT !.frags = [i \in DOMAIN laid.frags |-> Of(laid.frags[i])] \o <<>>]

\* The kids of a block, of which those after a clamp point are clamped away.
ClampFill(g, box, begun, kids, x, w, h) ==
  LET clamp == g.clamp
      flowing == {i \in DOMAIN kids : kids[i].k # "text" /\ ~LayoutIsLoose(kids[i]) /\ (kids[i].node # Null \/ ~LayoutIsHollow(g, kids[i], w))}
      isDeep == clamp.mode = "at" /\ Len(clamp.path) > 1
      left == IF clamp.mode # "at" THEN Len(kids) ELSE IF isDeep THEN clamp.path[1] ELSE clamp.path[1] - 1
      shown == {i \in flowing : i <= left}
      last == IF shown = {} THEN 0 ELSE CHOOSE i \in shown : \A other \in shown : other <= i
      holder == IF box.node = Null THEN clamp.holder ELSE box.node
      Within(i) ==
        LET mode == CASE clamp.mode = "find" -> "find" [] isDeep /\ i = left -> "at" [] ~isDeep /\ clamp.mode \in {"at", "end"} /\ i = last -> "end" [] OTHER -> "none"
        IN [g EXCEPT !.clamp = IF ~LayoutIsLoose(kids[i]) /\ ~LayoutIsOpenBox(g, kids[i]) THEN Absent ELSE [clamp EXCEPT !.holder = holder, !.isTrimmed = @ /\ ~TrimIsHeld(kids[i], FALSE), !.mode = mode, !.path = IF mode = "at" THEN Tail(@) ELSE <<>>]]
      Step(acc, i) ==
        LET got == LayoutNext(Within(i), box, [acc.got EXCEPT !.clamp = Absent], IF i = last /\ clamp.mode \in {"at", "end"} THEN TrimClamped(clamp, kids[i]) ELSE kids[i], x, w, h)
            inner == LayoutOr(WebFieldOr(got, "clamp", Absent), [points |-> <<>>, lines |-> 0, tall |-> 0])
            isNext == i \in flowing /\ acc.past # 0
            Under(point) == [path |-> <<i>> \o point.path, lines |-> acc.lines + point.lines]
        IN [got |-> [clamp |-> Absent] @@ got, past |-> IF i \in flowing THEN i ELSE acc.past, lines |-> acc.lines + inner.lines,
            points |-> acc.points \o (IF isNext THEN <<[path |-> <<acc.past + 1>>, lines |-> acc.lines]>> ELSE <<>>) \o [k \in DOMAIN inner.points |-> Under(inner.points[k])] \o <<>>]
      kept == WebFold(Step, [got |-> [clamp |-> Absent] @@ begun, past |-> 0, lines |-> 0, points |-> <<>>], [i \in 1..left |-> i] \o <<>>)
      rest == WebFold(Step, kept, [i \in 1..(Len(kids) - left) |-> left + i] \o <<>>)
      hidden == ClampHidden(g, SubSeq(rest.got.frags, Len(kept.got.frags) + 1, Len(rest.got.frags)))
  IN [kept.got EXCEPT !.frags = @ \o hidden, !.pending = IF ClampDiscards(g) THEN @ ELSE rest.got.pending, !.clamp = [points |-> kept.points, lines |-> kept.lines]]

\* The lines of a block, of which those after a clamp point are clamped away. A row is [was, got, isLast], a line's state before and after it's placed.
ClampLined(g, box, done, x, w, h) ==
  LET rows == done.rows
      count == CASE g.clamp.mode = "at" -> LayoutMin(g.clamp.path[1], Len(rows)) [] OTHER -> Len(rows)
      text == ClampText(box)
      isEnding == g.clamp.mode \in {"at", "end"} /\ count # 0 /\ text # <<>>
      row == rows[count]
      kept == IF count = 0 THEN rows[1].was ELSE IF ~isEnding /\ "trims" \notin DOMAIN box THEN row.got ELSE LayoutEnded(g, box, TrimNoted(box, <<>>, 1, IF isEnding THEN ClampLine(g, box, row.was, text, x, w) ELSE row.was), x, w, h, row.isLast)
      past == IF count = 0 THEN 0 ELSE Len(row.got.frags)
      told == [points |-> [k \in 1..(Len(rows) - 1) |-> [path |-> <<k>>, lines |-> k]] \o <<>>, lines |-> Len(rows)]
      cut == IF g.clamp.mode = "none" \/ rows = <<>> \/ (count = Len(rows) /\ ~isEnding) THEN done
             ELSE [kept EXCEPT !.frags = @ \o ClampHidden(g, SubSeq(done.frags, past + 1, Len(done.frags))), !.pending = IF ClampDiscards(g) THEN @ ELSE done.pending]
  IN LayoutDone(cut.frags, cut.pending, cut.floats, cut.bottom, LayoutNoMargin, cut.first, cut.last) @@ [clamp |-> told]
\* Notes a line that is done, where it has something in it.
ClampNoted(g, acc, got, isLast) == IF g.clamp = Absent \/ ~LayoutIsFilled(LayoutHung(acc.line)) THEN got ELSE [got EXCEPT !.rows = Append(@, [was |-> acc, got |-> got, isLast |-> isLast])]

\* The ellipsis that a block's last line before a clamp point ends with (§4.3), whose line breaks collapse. It has a line height of 0.
ClampText(box) ==
  LET text == box.v[N("block-ellipsis")]
      units == CssUnquoted(text)
  IN CASE text = N("no-ellipsis") -> <<>> [] text = N("ellipsis") -> <<8230>> [] OTHER -> EllipsisJoined(units)
\* The ellipsis as a bidi isolate that goes as its paragraph does.
ClampIsolated(g, v, mark, base) ==
  LET isolate == [k |-> "inline", node |-> Null, v |-> LayoutBare @@ v, kids |-> <<>>, isFirst |-> TRUE, isLast |-> TRUE]
      side == [box |-> isolate, edges |-> LayoutEdges(isolate.v, 0), isEdge |-> TRUE, isEnd |-> FALSE, w |-> 0, level |-> base]
      pieces == BidiLeveled(g, [v |-> (N("unicode-bidi") :> N("normal")) @@ (N("direction") :> (IF base % 2 = 1 THEN N("rtl") ELSE N("ltr"))) @@ v], <<mark>>)
  IN <<side @@ [k |-> "open"]>> \o [i \in DOMAIN pieces |-> [pieces[i] EXCEPT !.level = @ + 2]] \o <<side @@ [k |-> "close"]>>
\* A line whose content makes room at its end for an ellipsis, which goes into the block itself.
ClampLine(g, box, acc, text, x, w) ==
  LET line == acc.line
      holder == IF box.node = Null THEN g.clamp.holder ELSE box.node
      based == SelectSeq(line, LAMBDA item : "base" \in DOMAIN item)
      base == IF based = <<>> THEN IF BidiIsRight(box.v) THEN 1 ELSE 0 ELSE based[1].base
      wide == LayoutRunWidth(box.v, text, <<>>, 1, Len(text) + 1)
      mark == [k |-> "text", isWide |-> FALSE, node |-> IF LayoutIsPseudo(holder) THEN holder ELSE LayoutPseudo(holder, <<>>), v |-> (N("line-height") :> N("0px")) @@ box.v, told |-> text, from |-> 1, to |-> Len(text) + 1, isEnd |-> FALSE, isKept |-> TRUE, isHyphened |-> FALSE, seam |-> "none", rest |-> "stay", hyphen |-> 0, w |-> wide]
      isMixed == acc.isMixed \/ BidiIsMixed(box.v, <<mark>>)
      Level(item) == IF item.k \in {"open", "close", "loose"} THEN item ELSE item @@ [base |-> base, isRight |-> base % 2 = 1, level |-> base]
      marks == IF isMixed THEN ClampIsolated(g, box.v, mark, base) ELSE <<mark>>
      band == LayoutWrap(acc.floats, acc.bottom, LayoutTall(g, box, acc, x, w), x, x + w)
      room == band[2] - band[1] - acc.indent - wide
      Bare(items) ==
        LET solid == {i \in DOMAIN items : ~LayoutIsMark(items[i]) /\ (IF items[i].k = "space" THEN items[i].isKept /\ items[i].rest = "stay" ELSE items[i].k # "break")}
            last == IF solid = {} THEN 0 ELSE CHOOSE i \in solid : \A other \in solid : other <= i
        IN SelectSeq([i \in DOMAIN items |-> IF i <= last \/ LayoutIsMark(items[i]) THEN items[i] ELSE [items[i] EXCEPT !.k = "gone"]] \o <<>>, LAMBDA item : item.k # "gone")
      Fits(items) == LayoutTight(items, FALSE) <= room
      ends == {LayoutChunkEnd(line, i) : i \in {k \in DOMAIN line : k < Len(line) /\ line[k].isEnd}}
      Upto(end) == LayoutHyphened(Bare(SubSeq(line, 1, end)))
      fitting == {end \in ends : Fits(Upto(end)) /\ \E i \in 1..end : ~LayoutIsMark(line[i])}
      whole == Bare(line)
      first == Bare(IF ends = {} THEN line ELSE SubSeq(line, 1, CHOOSE end \in ends : \A other \in ends : end <= other))
      \* No place to break leaves room, so that the line's first chunk parts between any two characters.
      Part(state, item) ==
        LET cuts == IF item.k \notin {"text", "space"} THEN <<>> ELSE IF item.k = "text" THEN BreakClusters(item.told, item.from, item.to) ELSE [i \in 1..(item.to - item.from) |-> item.from + i] \o <<>>
            Piece(end) == BreakPiece(g, item, item.from, end)
            some == {k \in DOMAIN cuts : state.w + Piece(cuts[k]).w <= room}
        IN CASE state.isDone -> IF item.k = "close" THEN [state EXCEPT !.out = Append(@, item)] ELSE state
             [] state.w + item.w <= room -> [state EXCEPT !.out = Append(@, item), !.w = @ + item.w]
             [] some # {} -> [state EXCEPT !.out = Append(@, [Piece(cuts[CHOOSE k \in some : \A other \in some : other <= k]) EXCEPT !.hyphen = 0, !.isHyphened = FALSE]), !.isDone = TRUE]
             [] OTHER -> [state EXCEPT !.isDone = TRUE]
      kept == IF Fits(whole) THEN whole ELSE IF fitting # {} THEN Upto(CHOOSE end \in fitting : \A other \in fitting : other <= end) ELSE WebFold(Part, [out |-> <<>>, w |-> 0, isDone |-> FALSE], first).out
      \* The inline boxes that the line leaves open end before the ellipsis.
      Open(stack, item) == CASE item.k = "open" -> Append(stack, item.box) [] item.k = "close" -> SubSeq(stack, 1, Len(stack) - 1) [] OTHER -> stack
      open == WebFold(Open, [i \in DOMAIN acc.open |-> acc.open[i].box] \o <<>>, kept)
      Shut(i) == [k |-> "close", box |-> open[Len(open) + 1 - i], edges |-> LayoutEdges(open[Len(open) + 1 - i].v, w), isEdge |-> FALSE, w |-> 0, isEnd |-> FALSE]
  \* A line that keeps none of its content is as tall as the block's own strut, whatever boxes are open on it.
  IN IF \A i \in DOMAIN kept : LayoutIsMark(kept[i]) THEN [acc EXCEPT !.line = marks, !.open = <<>>, !.isMixed = isMixed]
     ELSE [acc EXCEPT !.line = (IF isMixed /\ ~acc.isMixed THEN [i \in DOMAIN kept |-> Level(kept[i])] \o <<>> ELSE kept) \o [i \in DOMAIN open |-> Shut(i)] \o marks, !.isMixed = isMixed]
