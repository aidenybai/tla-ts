\* Balances lines (CSS Text 4 §6.5). Lines that are balanced know how much of their room they leave free, how many are done and how long those
\* are together, how many there can be and the item that the next would start with, and which line ends with an ellipsis and how wide that is.
BalanceMost == 6
BalanceIsOn(box) == IF box.v[N("text-wrap-style")] = N("balance") THEN box.v[N("text-wrap-mode")] = N("wrap") ELSE FALSE
BalanceNone == [lean |-> 0, count |-> 0, sum |-> 0, most |-> LayoutLimit, stop |-> 0, row |-> 0, mark |-> 0]
\* Notes a line that is done.
BalanceNoted(was, done) ==
  IF "lean" \notin DOMAIN was THEN done ELSE IF ~LayoutIsFilled(LayoutHung(was.line)) THEN done
  ELSE [done EXCEPT !.count = @ + 1, !.sum = @ + LayoutTight(was.line, FALSE) + was.indent]
\* The room that a line takes of what it has.
BalanceRoom(acc, full) == LayoutMax(full - acc.lean - (IF acc.count + 1 = acc.row THEN acc.mark ELSE 0), 0)
\* The least width, to a pixel, between two that lines fit in.
BalanceHalved(low, high, IsKept(_)) ==
  LET Halve[pair \in (0..LayoutLimit) \X (0..LayoutLimit)] == LET middle == (pair[1] + pair[2]) \div 2 IN IF pair[1] + 64 >= pair[2] THEN pair[2] ELSE IF IsKept(middle) THEN Halve[<<pair[1], middle>>] ELSE Halve[<<middle, pair[2]>>]
  IN Halve[<<low, high>>]
\* The lines before a box's items from one on, with the free room for those up to the next forced break. As in Chromium, more than six lines
\* aren't balanced. Lines before a clamp point are balanced without what is after it.
BalanceBegun(g, box, items, i, x, w, h, acc) ==
  LET group == SubSeq(items, i, LayoutBreakIn(items, i))
      mode == IF g.clamp = Absent THEN "none" ELSE g.clamp.mode
      isAtEnd == mode = "end" /\ i + Len(group) > Len(items)
      row == IF mode = "at" THEN g.clamp.path[1] - acc.count ELSE 0
      isShort == row \in 1..BalanceMost
      most == IF isShort THEN row ELSE BalanceMost
      text == IF isShort \/ isAtEnd THEN ClampText(box) ELSE <<>>
      wide == IF text = <<>> THEN 0 ELSE LayoutRunWidth(box.v, text, <<>>, 1, Len(text) + 1)
      Tried(lean, count, at, mark) == LayoutLinesFrom(StripFree(g), box, group, 1, x, w, h, [acc EXCEPT !.frags = <<>>, !.pending = <<>>, !.rows = <<>>, !.later = Absent, !.told = <<0, Absent>>, !.lean = lean, !.count = 0, !.sum = 0, !.most = count, !.stop = Len(group) + 1, !.row = at, !.mark = mark])
      whole == Tried(0, most, 0, 0)
      isWhole == whole.stop > Len(group)
      \* Lines that end before the clamp point have no ellipsis.
      hasMark == wide # 0 /\ isWhole = isAtEnd
      last == IF isAtEnd THEN whole.count ELSE row
      plain == IF hasMark THEN Tried(0, whole.count, last, wide) ELSE whole
      low == (plain.sum * 4) \div (5 * plain.count)
      IsKept(cap) == Tried(w - cap, plain.count, last, IF hasMark THEN wide ELSE 0).stop >= plain.stop
      isLone == plain.count < 2 \/ (~isWhole /\ ~isShort)
  IN IF "lean" \notin DOMAIN acc \/ i > Len(items) THEN acc
     ELSE [acc EXCEPT !.lean = IF isLone THEN 0 ELSE IF low >= w THEN 0 ELSE w - BalanceHalved(low, w, IsKept), !.row = acc.count + last, !.mark = IF hasMark /\ ~isLone THEN wide ELSE 0]
