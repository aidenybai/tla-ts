
\* What text-overflow draws in place of the content that a line has no room for (CSS Overflow 4 §4.1). It changes neither layout nor what a
\* pointer hits. The items of a line that it applies to have rows, from the innermost line out, each as [of, at, isRight, rect, marks]: the block, the
\* item's number, the line's box from the fragment's corner, and what stands at the line's two ends, from the corner of the line in its own space.
EllipsisShown(got) ==
  LET rowed == SelectSeq([at \in DOMAIN got.frags |-> at] \o <<>>, LAMBDA at : "rows" \in DOMAIN got.frags[at])
      deepest == WebFold(LAMBDA most, at : LayoutMax(most, Len(got.frags[at].rows)), 0, rowed)
      Id(at, level) == LET frag == got.frags[at] IN LET row == frag.rows[level] IN <<row.of, frag.x + row.rect[1], frag.y + row.rect[2]>>
      Level(shown, level) ==
        LET own == SelectSeq(rowed, LAMBDA at : Len(got.frags[at].rows) >= level)
            ids == WebUnique([i \in DOMAIN own |-> Id(own[i], level)] \o <<>>, 1, <<>>)
        IN WebFold(LAMBDA acc, id : EllipsisLine(got, SelectSeq(own, LAMBDA at : Id(at, level) = id), level, acc), shown, ids)
      shown == WebFold(Level, [at \in DOMAIN got.frags |-> <<got.frags[at]>>] \o <<>>, [level \in 1..deepest |-> level] \o <<>>)
  IN IF rowed = <<>> THEN got ELSE [got EXCEPT !.frags = ConcatMap(shown, LAMBDA list : list)]
\* While the user edits a block or a field, it shows all of its text, and so does a field that is scrolled.
EllipsisIsEdited(got, block) ==
  LET s == got.s
      element == LayoutElement(block)
      isField == WebIsHtml(s, element, {N("input"), N("textarea")})
  IN (WebFocusedOf(s, element) = element /\ (isField \/ WebIsEditingHost(s, element))) \/ (isField /\ RimFrags(got, block)[1].scroll # <<0, 0>>)
\* A line's fragments with what an ellipsis replaces taken out, where shown has the fragments that each one is painted as.
EllipsisLine(got, ats, level, shown) ==
  LET lead == got.frags[ats[1]]
      row == lead.rows[level]
      block == row.of
      mode == LayoutValues(got, block)[N("writing-mode")]
      into == ModeWay(N("horizontal-tb"), mode)
      onto == ModeWay(mode, N("horizontal-tb"))
      v == ModeValues(into, LayoutValues(got, block))
      line == ModeRect(into, lead.x + row.rect[1], lead.y + row.rect[2], row.rect[3], row.rect[4])
      left == line[1] + ModePoint(into, RimFrags(got, block)[1].scroll)[1]
      right == left + line[3]
      isRight == row.isRight
      firsts == SelectSeq([i \in DOMAIN ats |-> i] \o <<>>, LAMBDA i : IF i = 1 THEN TRUE ELSE got.frags[ats[i]].rows[level].at # got.frags[ats[i - 1]].rows[level].at)
      Item(k) ==
        LET frag == got.frags[ats[firsts[k]]]
            rect == ModeRect(into, frag.x, frag.y, frag.w, frag.h)
        IN [frag |-> frag, x |-> rect[1], end |-> rect[1] + rect[3], ats |-> SubSeq(ats, firsts[k], (IF k = Len(firsts) THEN Len(ats) ELSE firsts[k + 1] - 1))]
      items == [k \in DOMAIN firsts |-> Item(k)] \o <<>>
      isLeft == row.marks[1] # Absent /\ \E k \in DOMAIN items : items[k].x < left
      isEnding == row.marks[2] # Absent /\ \E k \in DOMAIN items : items[k].end > right
      isTight == isLeft /\ isEnding /\ (IF row.marks[1] = Absent \/ row.marks[2] = Absent THEN FALSE ELSE row.marks[1].w + row.marks[2].w > line[3])
      isCut == <<isLeft /\ ~(isTight /\ ~isRight), isEnding /\ ~(isTight /\ isRight)>>
      low == IF isCut[1] THEN left + row.marks[1].w ELSE 0 - LayoutLimit
      high == IF isCut[2] THEN right - row.marks[2].w ELSE LayoutLimit
      \* The first character or atomic inline of a line is clipped instead.
      first == IF isCut[IF isRight THEN 2 ELSE 1] THEN 0 ELSE IF isRight THEN Len(items) ELSE 1
      \* What is left of a text, as [frag, x, end].
      Trimmed(item, isFirst) ==
        LET frag == item.frag
            values == IF frag.worn # Absent THEN frag.worn ELSE LayoutValues(got, IF frag.node.type = "pseudo" THEN frag.node ELSE ViewTaker(got.s, frag))
            cased == CasingShown(got.s, frag.node, frag.told, values)
            cuts == <<frag.from>> \o BreakClusters(frag.told, frag.from, frag.to)
            count == Len(cuts) - 1
            Size(to) == LayoutRunWidth(values, frag.told, cased, frag.from, to)
            Span(k) == IF frag.isBack THEN <<item.end - Size(cuts[k + 1]), item.end - Size(cuts[k])>> ELSE <<item.x + Size(cuts[k]), item.x + Size(cuts[k + 1])>>
            kept == {k \in 1..count : (isFirst /\ k = (IF isRight = frag.isBack THEN 1 ELSE count)) \/ (Span(k)[1] >= low /\ Span(k)[2] <= high)}
            from == CHOOSE k \in kept : \A other \in kept : k <= other
            to == CHOOSE k \in kept : \A other \in kept : other <= k
            x == Span(IF frag.isBack THEN to ELSE from)[1]
            end == Span(IF frag.isBack THEN from ELSE to)[2]
            flat == ModeRect(into, frag.x, frag.y, frag.w, frag.h)
            rect == ModeRect(onto, x, flat[2], end - x, flat[4])
        IN IF kept = {} THEN <<>>
           ELSE <<[x |-> x, end |-> end, frag |-> [frag EXCEPT !.x = rect[1], !.y = rect[2], !.w = rect[3], !.h = rect[4], !.from = cuts[from], !.to = cuts[to + 1], !.hyphen = IF to = count THEN @ ELSE 0, !.line = <<@[1] + frag.x - rect[1], @[2] + frag.y - rect[2], @[3], @[4]>>]]>>
      Left(k) == IF (items[k].x >= low /\ items[k].end <= high) \/ (items[k].frag.k # "text" /\ k = first) THEN <<items[k]>> ELSE IF items[k].frag.k = "text" THEN Trimmed(items[k], k = first) ELSE <<>>
      remains == [k \in DOMAIN items |-> Left(k)] \o <<>>
      kept == ConcatMap(remains, LAMBDA list : list)
      Put(acc, k) == WebFold(LAMBDA list, at : [list EXCEPT ![at] = IF remains[k] = <<>> THEN <<>> ELSE IF items[k].frag.k = "text" THEN <<remains[k][1].frag>> ELSE @], acc, items[k].ats)
      put == WebFold(Put, shown, [k \in DOMAIN items |-> k] \o <<>>)
      Mark(side) ==
        LET x == IF side = 1 THEN (IF kept = <<>> THEN low ELSE WebFold(LAMBDA least, one : LayoutMin(least, one.x), LayoutLimit, kept)) - row.marks[1].w
                 ELSE IF kept = <<>> THEN high ELSE WebFold(LAMBDA most, one : LayoutMax(most, one.end), 0 - LayoutLimit, kept)
            made == ModeFrags(onto, LayoutShift(row.marks[side].frags, x, line[2]))
        IN SelectSeq([i \in DOMAIN made |-> [made[i] EXCEPT !.clip = lead.clip]] \o <<>>, LAMBDA frag : frag.k = "text")
      last == items[Len(items)].ats[Len(items[Len(items)].ats)]
  IN IF v[N("overflow-x")] = N("visible") \/ EllipsisIsEdited(got, block) \/ ~(isCut[1] \/ isCut[2]) THEN shown
     ELSE [put EXCEPT ![last] = @ \o (IF isCut[1] THEN Mark(1) ELSE <<>>) \o (IF isCut[2] THEN Mark(2) ELSE <<>>)]
