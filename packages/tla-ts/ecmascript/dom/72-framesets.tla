\* Frames and framesets (HTML §15.6).

\* The pairs [n, unit] of a list of dimensions, whose unit is "absolute", "percentage" or "relative" (§2.3.4.5).
FramesetSizes(units) ==
  LET whole == IF units = <<>> THEN units ELSE IF units[Len(units)] = 44 THEN SubSeq(units, 1, Len(units) - 1) ELSE units
      One(token) ==
        LET end == WebDigitsEnd(token, 1)
            isPointed == end <= Len(token) /\ FetchAt(token, end, 1) = N(".")
            stop == IF isPointed THEN WebSkip(token, end + 1, {9, 10, 12, 13, 32} \cup 48..57) ELSE end
            fraction == IF isPointed THEN SelectSeq(SubSeq(token, end + 1, stop - 1), LAMBDA unit : unit \in 48..57) ELSE <<>>
            at == WebSkip(token, stop, {9, 10, 12, 13, 32})
            mark == FetchAt(token, at, 1)
        IN [n |-> StrToNum(<<48>> \o SubSeq(token, 1, end - 1) \o N(".") \o fraction \o <<48>>),
            unit |-> IF token = <<>> \/ mark = N("*") THEN "relative" ELSE IF mark = N("%") THEN "percentage" ELSE "absolute"]
  IN IF whole = <<>> THEN <<>> ELSE LET tokens == WebSplitOn(whole, 44) IN [i \in DOMAIN tokens |-> One(tokens[i])] \o <<>>
\* The lengths that a list of dimensions shares a side out to, in whole pixels (§15.6). What is left over goes to the last relative entry, or to the last one.
FramesetShared(units, side) ==
  LET given == FramesetSizes(units)
      sizes == IF given = <<>> THEN <<[n |-> OneNum, unit |-> "relative"]>> ELSE [i \in DOMAIN given |-> IF given[i].unit = "relative" /\ NumIsZero(given[i].n) THEN [given[i] EXCEPT !.n = OneNum] ELSE given[i]] \o <<>>
      whole == LayoutNum(side)
      Total(unit) == WebFold(LAMBDA acc, one : IF one.unit = unit THEN NumAdd(acc, one.n) ELSE acc, PosZero, sizes)
      Part(n, space, total) == IF NumIsZero(total) THEN PosZero ELSE NumDiv(NumMul(n, space), total)
      fixed == Total("absolute")
      isTight == NumLess(whole, fixed)
      afterFixed == IF isTight THEN PosZero ELSE NumSub(whole, fixed)
      percent == Total("percentage")
      asked == NumDiv(NumMul(percent, whole), NumFromInt(100))
      isFull == NumLess(afterFixed, asked)
      afterPercent == IF isFull THEN PosZero ELSE NumSub(afterFixed, asked)
      Size(one) ==
        CASE one.unit = "absolute" -> IF isTight THEN Part(one.n, whole, fixed) ELSE one.n
          [] one.unit = "percentage" -> IF isFull THEN Part(one.n, afterFixed, percent) ELSE Part(one.n, whole, NumFromInt(100))
          [] OTHER -> Part(one.n, afterPercent, Total("relative"))
      made == [i \in DOMAIN sizes |-> 64 * NumToInt(MathFloor(Size(sizes[i])))] \o <<>>
      rest == side - WebFold(LAMBDA acc, one : acc + one, 0, made)
      relative == {i \in DOMAIN sizes : sizes[i].unit = "relative"}
      last == IF relative = {} THEN Len(sizes) ELSE CHOOSE i \in relative : \A other \in relative : other <= i
  IN [made EXCEPT ![last] = @ + rest]
\* The boxes of the frames of a frameset, whose grid fills a rectangle.
FramesetBoxes(g, node, x, y, w, h) ==
  LET Of(name, side) == FramesetShared(WebAttrOf(g.s, node, name), side)
      cols == Of(N("cols"), w)
      rows == Of(N("rows"), h)
      kids == SelectSeq(WebChildren(g.s, node), LAMBDA kid : WebIsHtml(g.s, kid, {N("frame"), N("frameset")}))
      Before(list, count) == WebFold(LAMBDA acc, i : acc + list[i], 0, [i \in 1..count |-> i] \o <<>>)
      none == [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]
      Place(i) ==
        LET row == (i - 1) \div Len(cols)
            col == (i - 1) % Len(cols)
            left == x + Before(cols, col)
            top == y + Before(rows, row)
            kid == kids[i]
        IN IF row >= Len(rows) THEN <<>>
           ELSE <<LayoutFrame(kid, LayoutValues(g, kid), left, top, cols[col + 1], rows[row + 1], none)>> \o (IF WebIsHtml(g.s, kid, {N("frameset")}) THEN FramesetBoxes(g, kid, left, top, cols[col + 1], rows[row + 1]) ELSE <<>>)
  IN ConcatMap([i \in DOMAIN kids |-> i] \o <<>>, Place)
