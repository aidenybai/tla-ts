\* What gap decorations need to know of a layout (CSS Gap Decorations 1): the gaps of a container and the areas of its items. A gap is
\* [axis, low, high, from, to, n, of], where one between columns has the axis 1, low and high are its edges, it runs from one place to
\* another, and it's the nth of some that share out the values of a rule, from 0. An item is [lows, highs], its corners.
GapsShow(box) == IF box.node = Null THEN FALSE ELSE box.v[N("column-rule-style")] # N("none") \/ box.v[N("row-rule-style")] # N("none")
GapsNone(kind, box) == [kind |-> kind, isRight |-> box.v[N("direction")] = N("rtl"), way |-> ModeStraight, axis |-> 0, room |-> 0, gaps |-> <<>>, items |-> <<>>]
\* The gap between two spans, whichever comes first. The size of a span can be negative.
GapsBetween(axis, one, other, along, n, of) ==
  LET ends == IF other[2] > one[2] THEN <<one[2], other[1]>> ELSE <<other[2], one[1]>>
  IN [axis |-> axis, low |-> LayoutMin(ends[1], ends[2]), high |-> LayoutMax(ends[1], ends[2]), from |-> along[1], to |-> along[2], n |-> n, of |-> of]
\* The gaps between spans in the order of their placement.
GapsAlong(axis, spans, along, n, of) == [i \in 1..LayoutMax(Len(spans) - 1, 0) |-> GapsBetween(axis, spans[i], spans[i + 1], along, n + i - 1, of)] \o <<>>
GapsItem(axis, across, along) == [lows |-> IF axis = 1 THEN <<across[1], along[1]>> ELSE <<along[1], across[1]>>, highs |-> IF axis = 1 THEN <<across[2], along[2]>> ELSE <<along[2], across[2]>>]
\* Those of a grid, from the spans of its tracks on each axis and which of them collapsed. Collapsed gutters are one gap.
GapsOfGrid(box, spans, areas) ==
  LET Ends(axis) == IF spans[axis] = <<>> THEN <<0, 0>> ELSE LET one == spans[axis][1] last == spans[axis][Len(spans[axis])] IN <<LayoutMin(one[1], last[1]), LayoutMax(one[2], last[2])>>
      Of(axis) == GapsAlong(axis, spans[axis], Ends(3 - axis), 0, Len(spans[axis]) - 1)
  IN [GapsNone("grid", box) EXCEPT !.gaps = Of(1) \o Of(2), !.items = areas]
\* Those of grid lanes with tracks on an axis, where stacked are the items in the order of their places, as [first, last, low, high], and tracks are the
\* spans of all tracks. An item that isn't the first one in some track has a gutter before it in all of its tracks
\* (https://github.com/w3c/csswg-drafts/issues/14684#issuecomment-6928803010).
GapsOfLanes(box, axis, spans, tracks, range, stacked, room, areas) ==
  LET In(track) == SelectSeq(stacked, LAMBDA one : one.first <= track /\ track <= one.last)
      heads == [track \in DOMAIN tracks |-> LET own == In(track) IN IF own = <<>> THEN Absent ELSE own[1]]
      Of(track) ==
        LET own == SelectSeq(In(track), LAMBDA one : \E other \in one.first..one.last : heads[other] # one)
        IN [n \in DOMAIN own |-> [axis |-> 3 - axis, low |-> own[n].low, high |-> own[n].high, from |-> tracks[track][1], to |-> tracks[track][2], n |-> n - 1, of |-> Len(own)]] \o <<>>
  IN [GapsNone("lanes", box) EXCEPT !.axis = axis, !.room = room, !.gaps = GapsAlong(axis, spans, range, 0, Len(spans) - 1) \o ConcatMap(GridUpTo(Len(tracks)), Of), !.items = areas]
\* Those of a flex container, whose lines are [across, boxes], from start to end, where whole is its content box on the main axis.
GapsOfFlex(box, main, lines, whole) ==
  LET all == LayoutSum([i \in DOMAIN lines |-> LayoutMax(Len(lines[i].boxes) - 1, 0)] \o <<>>)
      Line(acc, line) == [n |-> acc.n + LayoutMax(Len(line.boxes) - 1, 0), gaps |-> acc.gaps \o GapsAlong(main, line.boxes, line.across, acc.n, all),
                          items |-> acc.items \o [i \in DOMAIN line.boxes |-> GapsItem(main, line.boxes[i], line.across)] \o <<>>]
      got == WebFold(Line, [n |-> 0, gaps |-> <<>>, items |-> <<>>], lines)
  IN [GapsNone("flex", box) EXCEPT !.gaps = got.gaps \o GapsAlong(3 - main, [i \in DOMAIN lines |-> lines[i].across] \o <<>>, whole, 0, Len(lines) - 1), !.items = got.items]
\* Those of columns, from their rows as [tall, across, filled], the gaps between rows and the content box across. A gap between columns runs from the first
\* row to the last one, and the spanners between rows lie across it.
GapsOfColumns(box, rows, gaps, whole) ==
  LET widest == WebFold(LAMBDA acc, row : IF Len(row.across) > Len(acc) THEN row.across ELSE acc, <<>>, rows)
      IsGap(i) == \E k \in DOMAIN gaps : gaps[k].low = rows[i].tall[2]
      Wall(i) == IF IsGap(i) THEN <<>> ELSE <<GapsItem(1, whole, <<rows[i].tall[2], rows[i + 1].tall[1]>>)>>
      Items(row) == [k \in 1..row.filled |-> GapsItem(1, row.across[k], row.tall)] \o <<>>
      told == [k \in DOMAIN gaps |-> [gaps[k] EXCEPT !.n = k - 1, !.of = Len(gaps)]] \o <<>>
  IN IF rows = <<>> THEN GapsNone("columns", box)
     ELSE [GapsNone("columns", box) EXCEPT !.axis = 1, !.gaps = GapsAlong(1, widest, <<rows[1].tall[1], rows[Len(rows)].tall[2]>>, 0, Len(widest) - 1) \o told,
                                           !.items = ConcatMap(rows, Items) \o ConcatMap(GridUpTo(Len(rows) - 1), Wall)]
GapsShifted(decor, x, y) ==
  LET by == <<x, y>>
  IN [decor EXCEPT !.gaps = [i \in DOMAIN @ |-> [@[i] EXCEPT !.low = @ + by[decor.gaps[i].axis], !.high = @ + by[decor.gaps[i].axis], !.from = @ + by[3 - decor.gaps[i].axis], !.to = @ + by[3 - decor.gaps[i].axis]]] \o <<>>,
                   !.items = [i \in DOMAIN @ |-> [lows |-> <<@[i].lows[1] + x, @[i].lows[2] + y>>, highs |-> <<@[i].highs[1] + x, @[i].highs[2] + y>>]] \o <<>>]
\* Without the gaps where a strip breaks, which the values of a rule still count (§4.6), and with those that cross a break cut there.
GapsKept(strip, decor) ==
  LET IsBroken(gap) == StripAt(strip, LayoutMax(gap.low - 1, strip.from)).next <= gap.high
      Pieces(gap) ==
        LET first == StripAt(strip, gap.from).i
            last == StripAt(strip, LayoutMax(gap.to - 1, gap.from)).i
        IN [k \in 1..(last - first + 1) |-> LET column == StripOf(strip, first + k - 1) IN [gap EXCEPT !.from = IF k = 1 THEN @ ELSE column.from, !.to = IF k = last - first + 1 THEN @ ELSE column.next]] \o <<>>
      Kept(gap) == IF gap.axis = 1 THEN Pieces(gap) ELSE IF IsBroken(gap) THEN <<>> ELSE <<gap>>
  IN IF strip = Absent THEN decor ELSE IF strip.isWhole THEN decor ELSE [decor EXCEPT !.gaps = ConcatMap(@, Kept)]
