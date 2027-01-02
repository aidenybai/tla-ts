\* Columns (CSS Multi-column Layout 1 and 2). The content between two spanners is laid out as a strip of one column's width, whose lines and
\* boxes keep clear of the places where a column ends, and then cut into columns.
\* A strip is [from, leads, tall, isWhole, short, longs, shut]: where it starts, its first columns as groups of [n, tall], how tall the others are,
\* whether it's only measured, the column that has less room, so that a break comes earlier, as [i, room, lack], or Absent, and the columns
\* that go on below their room, since something in them can't be cut, in their order as [i, by]. The column shut, or Absent, never ends, since
\* a box that hides what overflows it ends there.
StripIn(leads, i, from, tall, y) ==
  LET n == IF leads = <<>> THEN 0 ELSE leads[1].n
      own == IF leads = <<>> THEN tall ELSE leads[1].tall
      k == LayoutMax((y - from) \div own, 0)
  IN IF leads # <<>> /\ k >= n THEN StripIn(Tail(leads), i + n, from + n * own, tall, y) ELSE [i |-> i + k, from |-> from + k * own, to |-> from + (k + 1) * own, next |-> from + (k + 1) * own]
\* The column of an index.
StripOf(strip, i) ==
  LET Step(acc, lead) == IF acc.isDone THEN acc ELSE IF acc.left < lead.n THEN [from |-> acc.from + acc.left * lead.tall, tall |-> lead.tall, left |-> 0, isDone |-> TRUE] ELSE [acc EXCEPT !.from = @ + lead.n * lead.tall, !.left = @ - lead.n]
      found == WebFold(Step, [from |-> strip.from, tall |-> strip.tall, left |-> i, isDone |-> FALSE], strip.leads)
      Longer(acc, long) == IF long.i < i THEN [acc EXCEPT !.above = @ + long.by] ELSE IF long.i = i THEN [acc EXCEPT !.by = long.by] ELSE acc
      moved == WebFold(Longer, [above |-> 0, by |-> 0], strip.longs)
      from == found.from + found.left * found.tall + moved.above
  IN IF strip.shut = i THEN [from |-> from, to |-> LayoutLimit, next |-> LayoutLimit] ELSE [from |-> from, to |-> from + found.tall, next |-> from + found.tall + moved.by]
StripAt(strip, y) == LET at == StripIsAt(strip, y) IN IF strip.shut = Absent THEN at ELSE IF at.i < strip.shut THEN at ELSE [i |-> strip.shut] @@ StripOf(strip, strip.shut)
StripIsAt(strip, y) ==
  LET Step(acc, long) == IF acc.found # Absent THEN acc ELSE LET column == StripOf(strip, long.i) IN IF y < column.from THEN acc ELSE IF y < column.next THEN [acc EXCEPT !.found = [i |-> long.i] @@ column] ELSE [acc EXCEPT !.above = @ + long.by]
      done == WebFold(Step, [above |-> 0, found |-> Absent], strip.longs)
      plain == StripIn(strip.leads, 0, strip.from, strip.tall, y - done.above)
  IN IF done.found # Absent THEN done.found ELSE IF done.above = 0 THEN plain ELSE [plain EXCEPT !.from = @ + done.above, !.to = @ + done.above, !.next = @ + done.above]
\* Where the column starts that something has to go to which doesn't fit where it is, or Absent where it stays. It passes by columns that are
\* too short if a later one isn't, or is the tallest.
StripEnd(strip, y, h) ==
  LET at == StripAt(strip, y)
      start == IF y <= at.from THEN at.i ELSE at.i + 1
      final == LayoutSum([i \in DOMAIN strip.leads |-> strip.leads[i].n] \o <<>>)
      Tall(i) == LET column == StripOf(strip, i) IN LayoutMin(column.to - column.from, h)
      fits == {i \in start..final : \A k \in start..final : Tall(k) <= Tall(i)}
      goal == IF start >= final THEN start ELSE CHOOSE i \in fits : \A other \in fits : i <= other
      room == IF strip.short = Absent THEN at.to ELSE IF strip.short.i = at.i THEN at.from + strip.short.room ELSE at.to
  IN IF h <= 0 \/ y + h <= room \/ goal = at.i THEN Absent ELSE StripOf(strip, goal).from
\* Whether something ends below the room of a column that has less of it, and in that column.
StripIsShort(strip, y, end) == IF strip.short = Absent THEN FALSE ELSE LET at == StripAt(strip, y) IN at.i = strip.short.i /\ end > at.from + strip.short.room /\ end <= at.to
\* How much taller the column at y has to be for something there with an end that goes to another column.
StripLack(strip, y, end) == LET at == StripAt(strip, y) IN IF strip.short # Absent /\ end <= at.to THEN strip.short.lack ELSE end - at.to
\* The start of the first column after a place that's taller than the one there, or Absent.
StripTaller(strip, y) ==
  LET at == StripAt(strip, y)
      final == LayoutSum([i \in DOMAIN strip.leads |-> strip.leads[i].n] \o <<>>)
      Tall(i) == LET column == StripOf(strip, i) IN column.to - column.from
      taller == {i \in (at.i + 1)..final : Tall(i) > at.to - at.from}
  IN IF taller = {} THEN Absent ELSE StripOf(strip, CHOOSE i \in taller : \A k \in taller : i <= k).from
StripFree(g) == IF g.strip = Absent /\ g.clamp = Absent THEN g ELSE [g EXCEPT !.strip = Absent, !.clamp = Absent]
\* Notes among the fragments. A cut is where the content breaks: it's forced, plain, or a flaw where a rule would have kept the content
\* together. Its lack is how much taller a column has to be so that it doesn't break there. A line has its baseline.
StripNote(k, y, way, lack) == [node |-> Null, k |-> k, x |-> 0, y |-> y, w |-> 0, h |-> 0, clip |-> <<<<Null, 0, 0, 0, 0>>>>, way |-> way, lack |-> lack]
StripCut(y, way, lack) == StripNote("cut", y, way, lack)
StripIsNote(one) == one.k \in {"cut", "line", "long"}
\* A note of what can't be cut and goes on below the room of its column.
StripLong(strip, y, bottom) == LET column == StripAt(strip, y) IN IF strip.isWhole \/ bottom <= column.to THEN <<>> ELSE <<StripNote("long", y, "plain", bottom - column.to)>>
\* The columns that have to be longer for the first such note that they're too short for, or Absent.
StripLonger(strip, frags) ==
  LET Step(acc, one) ==
        IF one.k # "long" THEN acc
        ELSE LET i == StripAt(strip, one.y).i IN IF acc = Absent THEN IF \E k \in DOMAIN strip.longs : strip.longs[k].i = i /\ strip.longs[k].by >= one.lack THEN acc ELSE [i |-> i, by |-> one.lack] ELSE IF i < acc.i \/ (i = acc.i /\ one.lack > acc.by) THEN IF \E k \in DOMAIN strip.longs : strip.longs[k].i = i /\ strip.longs[k].by >= one.lack THEN acc ELSE [i |-> i, by |-> one.lack] ELSE acc
      found == WebFold(Step, Absent, frags)
  IN IF found = Absent THEN Absent ELSE Append(SelectSeq(strip.longs, LAMBDA long : long.i < found.i), found)
\* The notes of the flaws that a box has whose edges don't fit in one column, or one that should stay whole.
StripFlaws(strip, y, bottom, edges, isWhole) ==
  LET first == StripAt(strip, y)
      final == StripAt(strip, bottom - 1)
      Flaw(isFlaw, lack) == IF isFlaw THEN <<StripCut(y, "flaw", lack)>> ELSE <<>>
  IN IF strip.isWhole THEN <<>> ELSE Flaw(isWhole /\ bottom > first.to, bottom - first.to) \o Flaw(edges[1] > 0 /\ y + edges[1] > first.to, y + edges[1] - first.to)
     \o Flaw(edges[2] > 0 /\ final.i # first.i /\ bottom - edges[2] <= final.from, bottom - final.from)
\* Fragments that go where something at y goes. A whole one isn't cut.
StripTied(frags, y) == [i \in DOMAIN frags |-> IF StripIsNote(frags[i]) THEN frags[i] ELSE [tie |-> [by |-> frags[i].y - y, isWhole |-> TRUE]] @@ frags[i]] \o <<>>
StripNudged(frags, by) ==
  LET Told(one) == LET was == IF "tie" \in DOMAIN one THEN one.tie ELSE [by |-> 0, isWhole |-> FALSE] IN [tie |-> [was EXCEPT !.by = @ + by]] @@ one
  IN IF by = 0 THEN frags ELSE [i \in DOMAIN frags |-> IF StripIsNote(frags[i]) THEN frags[i] ELSE Told(frags[i])] \o <<>>
\* A box without a break inside (CSS Fragmentation 4 §4.1), and one that asks for that.
StripIsWhole(g, box) == IF ModeIsTurned(box) THEN TRUE ELSE IF box.node = Null THEN FALSE ELSE box.display = N("embedded") \/ LayoutIsScroller(g, box) \/ ClampIs(box) \/ Range(WebSplit(box.v[N("contain")], 1, 1, <<>>)) \cap {N("size"), N("strict")} # {}
StripIsKept(box) == IF box.node = Null THEN FALSE ELSE box.v[N("break-inside")] \in {N("avoid"), N("avoid-column")}
\* What the breaks before or after a box are, with those of its first or last kid in the flow (§3.1.1).
StripBreaks(g, box, name) ==
  LET kids == IF LayoutHasLines(box) \/ LayoutIsBaseless(box) \/ StripIsWhole(g, box) \/ LayoutIsFlex(box) \/ LayoutIsGrid(box) \/ LayoutIsTable(box) \/ ColumnsIsHolder(box) THEN <<>> ELSE SelectSeq(box.kids, LayoutIsBlock)
      own == IF box.node = Null THEN {} ELSE {box.v[name]}
      \* A flex container has those of the items at its edge (CSS Flexible Box Layout 1 §10).
      items == IF LayoutIsFlex(box) THEN FlexKids(box).items ELSE <<>>
      \* A box in lines has at least its first or last item in the line at its edge.
      isLined == LayoutIsFlex(box) /\ (IF LayoutIsFlex(box) THEN box.v[N("flex-direction")] \in {N("row"), N("row-reverse")} /\ box.v[N("flex-wrap")] = N("nowrap") ELSE FALSE)
      edge == IF isLined \/ items = <<>> THEN items ELSE <<items[IF name = N("break-before") THEN 1 ELSE Len(items)]>>
  IN IF items # <<>> THEN own \cup UNION {StripBreaks(g, edge[i], name) : i \in DOMAIN edge} ELSE IF kids = <<>> THEN own ELSE own \cup StripBreaks(g, kids[IF name = N("break-before") THEN 1 ELSE Len(kids)], name)
StripForces(words) == words \cap {N("column"), N("always"), N("all")} # {}
StripAvoids(words) == words \cap {N("avoid"), N("avoid-column")} # {}
\* The next kid of a block container in a strip, whose state is that of LayoutNext and paged: [hasKid, isBroken, early, isKept, since, pushed,
\* isTried, asks]. What a break that has to be avoided goes back to is since: the kids from the last one that a break may come before, or from
\* the first one, and the state before them. The asks are the breaks that are only known after the layout, before the first kid and after the last.
StripBegun == [hasKid |-> FALSE, isBroken |-> FALSE, early |-> Absent, isKept |-> FALSE, since |-> Absent, pushed |-> Absent, isTried |-> FALSE, asks |-> Absent]
\* A margin at the end of a column goes no further (CSS Fragmentation 4 §5.2).
StripEnded(strip, acc) ==
  LET to == StripAt(strip, LayoutMax(acc.bottom - 1, strip.from)).next
  IN IF strip.isWhole \/ acc.isOpen \/ acc.bottom + LayoutCollapsed(acc.trail) <= to THEN acc ELSE [acc EXCEPT !.trail = LayoutMargin(to - acc.bottom)]
StripNext(g, box, state, kid, x, w, h) ==
  LET acc == state.acc
      paged == state.paged
      strip == g.strip
      at == StripAt(strip, acc.bottom)
      lead == LayoutCollapsed(LayoutLead(g, kid, w, LayoutFree))
      whole == StripIsWhole(g, kid)
      \* A box that has to stay whole breaks no earlier inside.
      inner == IF strip.short # Absent /\ StripIsKept(kid) THEN [g EXCEPT !.strip.short = Absent] ELSE g
      got == LayoutNext(inner, box, acc, kid, x, w, h)
      befores == StripBreaks(g, kid, N("break-before")) \cup got.asks[1]
      afters == StripBreaks(g, kid, N("break-after")) \cup got.asks[2]
      isBroken == paged.asks # Absent /\ at.i # strip.shut /\ (paged.isBroken \/ StripForces(befores))
      isKept == paged.hasKid /\ (paged.isKept \/ StripAvoids(befores))
      \* Margins at a break that isn't forced count as nothing (§5.2).
      Moved(y, isForced, lack) == LayoutNext(inner, box, [acc EXCEPT !.bottom = IF isForced THEN y ELSE y - lead, !.trail = LayoutNoMargin, !.isOpen = FALSE, !.frags = Append(@, StripCut(y, IF isForced THEN "forced" ELSE IF isKept THEN "flaw" ELSE "plain", lack))], kid, x, w, h)
      isHollow == got.start = Absent
      end == got.bottom
      \* Whether only margins are between the kid and what's before it.
      isNear == ~isHollow /\ got.start = acc.bottom + (IF acc.isOpen THEN 0 ELSE LayoutCollapsed(LayoutJoin(acc.trail, LayoutLead(g, kid, w, LayoutFree))))
      \* A gap above the first kid, which floats leave, is a place to break (CSS Fragmentation 3 §4.1).
      isParted == ~isHollow /\ ~paged.hasKid /\ acc.bottom < at.to /\ (IF isHollow THEN FALSE ELSE ~isNear /\ got.start > acc.bottom)
      isPast == isNear /\ paged.hasKid /\ ((acc.bottom = at.from /\ at.i # 0 /\ got.start > acc.bottom) \/ (got.start >= at.to /\ acc.bottom < at.next))
      past == IF acc.bottom = at.from THEN at.from ELSE at.next
      insets == IF kid.node = Null \/ StripClones(g, kid) THEN <<0, 0>> ELSE LET edges == LayoutEdges(kid.v, w) IN <<LayoutInset(edges, 1), LayoutInset(edges, 3)>>
      \* How much of the kid can't break. All of one can't where a break has to come earlier and none was found in it.
      tight == IF isHollow THEN 0 ELSE IF whole \/ StripIsKept(kid) \/ StripIsShort(strip, got.start, end) THEN end - got.start ELSE insets[1]
      \* The first kid of a box whose set height fits stays with it.
      isIn == ~paged.hasKid /\ box.node # Null /\ h # Absent /\ acc.bottom < at.to /\ (IF box.node = Null \/ h = Absent THEN FALSE ELSE box.v[N("height")] # N("auto") /\ acc.bottom + h <= at.to)
      limit == IF isHollow \/ isIn THEN Absent ELSE StripEnd(strip, got.start, tight)
      \* A box whose set height fits stays, and what can't be cut in it overflows it. Lines that have to stay together move it.
      isFit == ~isHollow /\ kid.node # Null /\ (IF kid.node = Null \/ isHollow THEN FALSE ELSE kid.v[N("height")] # N("auto") /\ end <= StripAt(strip, got.start).to)
               /\ ~\E k \in DOMAIN got.frags : k > Len(acc.frags) /\ got.frags[k].k = "line"
      isEarly == ~isHollow /\ got.early # Absent /\ ~isFit /\ got.start > StripAt(strip, got.start).from
      isLate == isNear /\ ~paged.hasKid /\ acc.bottom < at.to /\ got.start >= at.to
      \* A break right where the content ends that a column holds.
      isExact == ~isHollow /\ acc.bottom = at.from /\ at.i # 0 /\ got.start = acc.bottom
      isBare == isExact /\ ~paged.hasKid /\ (IF box.node = Null THEN FALSE ELSE LayoutInset(LayoutEdges(box.v, w), 1) > 0)
      isPushed == paged.pushed # Absent /\ ~isBroken
      forced == IF strip.isWhole \/ (acc.bottom = at.from /\ at.i # 0) THEN acc.bottom ELSE at.next
      \* Where a break has to be avoided, only what can't break at all moves.
      isStuck == isKept /\ ~whole
      isTorn == \E k \in DOMAIN got.frags : k > Len(acc.frags) /\ (IF got.frags[k].k = "line" THEN StripAt(strip, got.frags[k].y).i = StripAt(strip, got.start).i ELSE FALSE)
      isHeld == isKept /\ (ColumnsIsHolder(kid) \/ (IF isHollow THEN FALSE ELSE isTorn))
      sent == Moved(StripAt(strip, got.start).next, FALSE, got.early)
      \* A move that leaves as much without room is none.
      isVain == strip.leads = <<>> /\ (IF sent.early = Absent THEN FALSE ELSE sent.early >= got.early)
      near == IF isBroken THEN Moved(forced, TRUE, Absent) ELSE IF isPushed THEN Moved(at.next, FALSE, paged.pushed) ELSE IF isPast THEN Moved(past, FALSE, Absent) ELSE IF isLate THEN Moved(at.next, FALSE, Absent) ELSE IF limit # Absent /\ ~isStuck THEN Moved(limit, FALSE, StripLack(strip, got.start, got.start + tight)) ELSE IF isEarly /\ ~isHeld THEN IF isVain THEN got ELSE sent ELSE got
      \* A taller column can have the room that a kid still lacks.
      further == IF near.start = Absent \/ near.early = Absent \/ isStuck \/ strip.leads = <<>> THEN Absent ELSE StripTaller(strip, near.start)
      done == IF further = Absent \/ ~paged.hasKid THEN near ELSE Moved(further, FALSE, near.early)
      \* A break that has to be avoided goes to the last place before it that allows one: inside of the kids before, or before the first of those.
      since == paged.since
      isSplit == isKept /\ ~strip.isWhole /\ ~isBroken /\ ~isPushed /\ (isPast \/ isExact \/ limit # Absent \/ isEarly)
      lack == IF limit # Absent THEN StripLack(strip, got.start, got.start + tight) ELSE IF isEarly THEN got.early ELSE LayoutMax(end - past, 1)
      column == IF acc.bottom = at.from THEN StripAt(strip, acc.bottom - 1) ELSE at
      isTrying == isSplit /\ strip.short = Absent /\ ~paged.isTried /\ since # Absent /\ acc.bottom > column.from
      shorter == [g EXCEPT !.strip.short = [i |-> column.i, room |-> acc.bottom - column.from - 1, lack |-> lack]]
      tried == WebFold(LAMBDA former, one : StripNext(shorter, box, former, one, x, w, h), [acc |-> since.acc, paged |-> since.paged], since.kids)
      Flaws(frags) == Cardinality({k \in DOMAIN frags : IF frags[k].k = "cut" THEN frags[k].way = "flaw" ELSE FALSE})
      isHelped == isTrying /\ Flaws(tried.acc.frags) <= Flaws(acc.frags) /\ (tried.acc.bottom > column.to \/ (tried.acc.bottom = column.to /\ acc.bottom < column.to))
      isAgain == isSplit /\ (IF since = Absent THEN FALSE ELSE LET start == StripAt(strip, since.acc.bottom) IN since.isFree /\ start.i = column.i /\ start.from < since.acc.bottom)
      isOut == isSplit /\ (IF since = Absent THEN TRUE ELSE ~since.isFree /\ StripAt(strip, since.acc.bottom).i = column.i)
      early == IF isBroken \/ paged.hasKid \/ isParted THEN paged.early ELSE IF limit # Absent THEN StripLack(strip, got.start, got.start + tight) ELSE IF isEarly THEN got.early ELSE IF isLate THEN got.start - at.to + 1 ELSE IF isBare THEN IF whole \/ StripIsKept(kid) THEN end - at.from ELSE 1 ELSE Absent
      goesBack == IF since = Absent THEN [isFree |-> FALSE, acc |-> acc, paged |-> paged, kids |-> <<kid>>] ELSE IF isKept \/ ~paged.hasKid THEN [since EXCEPT !.kids = Append(@, kid)] ELSE [isFree |-> TRUE, acc |-> acc, paged |-> paged, kids |-> <<kid>>]
      from == Len(acc.frags) + 1
      flaws == IF done.start = Absent THEN <<>> ELSE StripFlaws(strip, done.start, done.bottom, insets, whole \/ StripIsKept(kid)) \o (IF done.early = Absent THEN <<>> ELSE <<StripCut(done.start, "flaw", done.early)>>) \o (IF isSplit /\ isExact THEN <<StripCut(done.start, "flaw", lack)>> ELSE <<>>)
      \* An edge that no column holds can't break either.
      Edged(y, size) == LET room == StripAt(strip, y) IN IF size <= room.to - room.from THEN <<>> ELSE StripLong(strip, y, y + size)
      longs == IF done.start = Absent THEN <<>> ELSE IF whole THEN StripLong(strip, done.start, done.bottom) ELSE Edged(done.start, insets[1]) \o Edged(done.bottom - insets[2], insets[2])
      \* What follows a box that can't be cut and is too tall for its column goes to the next one.
      held == IF ~whole \/ done.start = Absent \/ strip.isWhole THEN done.bottom ELSE LayoutMin(done.bottom, StripAt(strip, done.start).next)
      \* One without a height is at the end of the column before.
      isLow == whole /\ done.start # Absent /\ paged.hasKid /\ ~isBroken /\ (IF done.start = Absent THEN FALSE ELSE done.bottom = done.start /\ done.start = at.from /\ at.i # 0)
      \* What a negative margin pulls above the start of its column stays in that column.
      isAbove == done.start # Absent /\ ~strip.isWhole /\ at.i # 0 /\ acc.bottom > at.from /\ (IF done.start = Absent THEN FALSE ELSE done.start < at.from)
      Raised(one) == IF StripIsNote(one) \/ "tie" \in DOMAIN one \/ one.y >= at.from \/ one.y + one.h > at.next THEN one ELSE [tie |-> [by |-> one.y - at.from, isWhole |-> TRUE]] @@ one
      tied == IF done.start = Absent THEN done
              ELSE [done EXCEPT !.bottom = held, !.frags = (IF whole THEN SubSeq(@, 1, from - 1) \o StripTied(SubSeq(@, from, Len(@)), IF isAbove THEN at.from ELSE done.start - (IF isLow THEN 1 ELSE 0))
                                                            ELSE IF isAbove THEN SubSeq(@, 1, from - 1) \o [i \in 1..(Len(@) - from + 1) |-> Raised(@[from + i - 1])] \o <<>> ELSE @) \o flaws \o longs]
      \* No break is between a box's content and its padding or border below (§4.1), so that one before the end of the content comes earlier.
      isSized == kid.node = Null \/ (IF kid.node = Null THEN FALSE ELSE kid.v[N("height")] # N("auto") \/ LayoutOr(LayoutLength(N("min-height"), kid.v[N("min-height")], Absent), 0) # 0)
      Crosses(one) == LET around == StripAt(strip, one.bottom - insets[2] - 1) IN one.bottom > around.to /\ insets[2] <= around.to - around.from /\ one.bottom - insets[2] > around.from
      isCut == ~strip.isWhole /\ strip.short = Absent /\ done.start # Absent /\ insets[2] > 0 /\ ~isSized /\ ~whole /\ done.bottom - insets[2] > done.start + insets[1] /\ Crosses(done)
      final == StripAt(strip, done.bottom - insets[2] - 1)
      sooner == StripNext([g EXCEPT !.strip.short = [i |-> final.i, room |-> done.bottom - insets[2] - final.from - 1, lack |-> done.bottom - final.to]], box, state, kid, x, w, h)
  IN IF ~LayoutIsBlock(kid) THEN [state EXCEPT !.acc = LayoutNext(g, box, acc, kid, x, w, h), !.paged.since = IF @ = Absent THEN @ ELSE [@ EXCEPT !.kids = Append(@, kid)]]
     ELSE IF isHelped THEN StripNext(g, box, [tried EXCEPT !.paged.isTried = TRUE], kid, x, w, h)
     ELSE IF isAgain THEN WebFold(LAMBDA former, one : StripNext(g, box, former, one, x, w, h), [acc |-> since.acc, paged |-> [since.paged EXCEPT !.pushed = lack]], Append(since.kids, kid))
     ELSE IF isCut /\ (IF isCut THEN ~Crosses(sooner.acc) ELSE FALSE) THEN sooner
     ELSE [acc |-> tied, paged |-> [hasKid |-> paged.hasKid \/ ~isHollow, isBroken |-> StripForces(afters) \/ (isHollow /\ paged.isBroken), early |-> IF isOut /\ early = Absent THEN lack ELSE early,
                                    isKept |-> StripAvoids(afters) \/ (isHollow /\ paged.isKept), since |-> goesBack, pushed |-> Absent, isTried |-> isKept /\ paged.isTried,
                                    asks |-> <<IF paged.asks = Absent THEN got.asks[1] ELSE paged.asks[1], got.asks[2]>>]]
\* Goes over rows until no break is where it has to be avoided. RowsPassed gives for the lacks of the rows that start a column a state whose again is
\* the next such row, as [row, lack], or Absent.
StripRetried(n, RowsPassed(_)) ==
  LET Step(acc, _index) ==
        IF acc.done # Absent THEN acc ELSE
        LET done == RowsPassed(acc.pushes) IN IF done.again = Absent THEN [acc EXCEPT !.done = done] ELSE [acc EXCEPT !.pushes = (done.again.row :> done.again.lack) @@ @]
  IN WebFold(Step, [pushes |-> <<>>, done |-> Absent], GridUpTo(n + 1)).done
\* Which row to go back to where a break before one has to be avoided, for the last row that may start a column, [row, top, i], or Absent.
StripAgain(free, at, lack, pushes) == IF free = Absent THEN Absent ELSE IF free.i = at.i /\ free.top > at.from /\ free.row \notin DOMAIN pushes THEN [row |-> free.row, lack |-> lack] ELSE Absent
\* Rows that follow each other.
StripChained(rows) ==
  WebFold(LAMBDA acc, row : [out |-> Append(acc.out, [prior |-> acc.prior, low |-> Absent] @@ row), prior |-> IF row.items = <<>> THEN acc.prior ELSE <<Len(acc.out) + 1>>], [out |-> <<>>, prior |-> <<>>], rows).out
\* Rows of items in a strip, whose box has its content from start on. A row is [top, above, gap, items, prior, low], with a margin above and a gutter that a break takes away,
\* the rows that it follows, and where the next one can start, or Absent where that's known from its top, and an item [box, x, y, w, h, extra, above, isAuto, room], where h is its content's
\* height, which can grow if it's automatic. What's found is [by, rows, cuts, early, asks]: how far all the content grew, for each row how far it
\* moved, how much it and its items grew, and how far items under a gap moved by themselves, as [by, grow, grows, lifts], the notes, how much more room the first row needs, and the breaks at the edges.
StripPaged(g, rows, start) ==
  LET Words(i, name) == UNION {StripBreaks(g, rows[i].items[k].box, name) : k \in DOMAIN rows[i].items}
      Around(i, name) == UNION {Words(rows[i].prior[k], name) : k \in DOMAIN rows[i].prior}
      firsts == {i \in DOMAIN rows : rows[i].items # <<>> /\ rows[i].prior = <<>>}
      lasts == {i \in DOMAIN rows : rows[i].items # <<>>} \ UNION {Range(rows[i].prior) : i \in {k \in DOMAIN rows : rows[k].items # <<>>}}
      Tried(row, by) ==
        LET low == WebFold(LAMBDA most, item : LayoutMax(most, item.y + item.h + item.extra), row.top, row.items) + by
            Each(item) ==
              LET Placed(cx) == LayoutPlace(cx, [item.box EXCEPT !.flow = "item"], item.x, item.y + by, item.w, IF item.isAuto THEN Absent ELSE item.h, <<>>, item.room)
                  placed == Placed(g)
                  end == item.y + by + item.h + item.extra
                  \* Breaks make an item taller, but not what overflows it without them.
                  grow == IF item.isAuto /\ placed.bottom > end THEN LayoutMax(placed.bottom - LayoutMax(Placed(StripFree(g)).bottom, end), 0) ELSE 0
                  isHeld == StripIsWhole(g, item.box) \/ StripIsKept(item.box) \/ StripIsShort(g.strip, item.y + by, end + grow)
                  limit == IF isHeld THEN StripEnd(g.strip, item.y + by, end + grow - item.y - by) ELSE Absent
                  early == IF limit # Absent THEN StripLack(g.strip, item.y + by, end + grow) ELSE IF "early" \in DOMAIN placed THEN placed.early ELSE Absent
                  \* The gap that alignment leaves above an item is a place to break.
                  isLifted == early # Absent /\ item.y - item.above > row.top
                  lift == IF ~isLifted THEN 0 ELSE (IF limit # Absent THEN limit ELSE StripAt(g.strip, item.y + by).next) - item.y - by
              IN [grow |-> grow, lift |-> lift, low |-> end + grow + lift, early |-> IF isLifted THEN Absent ELSE early,
                  flaws |-> IF isLifted THEN <<StripCut(item.y + by + lift, "plain", early)>> ELSE StripFlaws(g.strip, item.y + by, end + grow, <<0, 0>>, isHeld) \o (IF StripIsWhole(g, item.box) THEN StripLong(g.strip, item.y + by, end + grow) ELSE <<>>)]
            all == [k \in DOMAIN row.items |-> Each(row.items[k])] \o <<>>
        IN [by |-> by, grows |-> [k \in DOMAIN all |-> all[k].grow] \o <<>>, lifts |-> [k \in DOMAIN all |-> all[k].lift] \o <<>>, grow |-> WebFold(LAMBDA acc, one : LayoutMax(acc, LayoutMax(one.grow, one.low - low)), 0, all),
            early |-> WebFold(LAMBDA acc, one : IF one.early = Absent THEN acc ELSE LayoutMax(LayoutOr(acc, 0), one.early), Absent, all), flaws |-> ConcatMap(all, LAMBDA one : one.flaws)]
      RowsPassed(pushes) ==
        LET Step(acc, i) ==
              LET row == rows[i]
                  Ends(k) == acc.rows[k].by + acc.rows[k].grow + (IF rows[k].low = Absent THEN 0 ELSE rows[k].low - row.top)
                  isFirst == row.prior = <<>>
                  plain == IF isFirst THEN 0 ELSE WebFold(LAMBDA most, k : LayoutMax(most, Ends(k)), Ends(row.prior[1]), row.prior)
                  \* A gutter that a break falls in is suppressed (CSS Grid 2 §10.1).
                  closes == IF isFirst \/ g.strip.isWhole THEN row.top + plain ELSE StripAt(g.strip, LayoutMax(row.top + plain - row.gap - 1, g.strip.from)).next
                  past == LayoutMax(row.top + plain - closes, 0)
                  by == plain - past
                  top == row.top + by
                  free == IF isFirst THEN Absent ELSE acc.rows[WebFold(LAMBDA most, k : IF Ends(k) > Ends(most) THEN k ELSE most, row.prior[1], row.prior)].free
                  at == StripAt(g.strip, top)
                  here == Tried(row, by)
                  isForced == ~isFirst /\ StripForces(Words(i, N("break-before")) \cup Around(i, N("break-after")))
                  isKept == ~isFirst /\ StripAvoids(Words(i, N("break-before")) \cup Around(i, N("break-after")))
                  isPushed == i \in DOMAIN pushes
                  \* So is the one above the first row.
                  isFree == ~isFirst \/ row.top > start
                  isStuck == here.early # Absent /\ top + row.above > at.from
                  isExact == top = at.from /\ at.i # 0 /\ ~g.strip.isWhole
                  isSplit == isKept /\ ~isForced /\ (isStuck \/ isExact)
                  before == IF isExact THEN StripAt(g.strip, top - 1) ELSE at
                  lack == IF here.early # Absent THEN here.early ELSE IF isPushed THEN pushes[i] ELSE LayoutMax(WebFold(LAMBDA most, item : LayoutMax(most, item.h + item.extra), 0, row.items), 1)
                  goal == IF isForced THEN IF g.strip.isWhole \/ top = at.from THEN top ELSE at.next ELSE IF (isStuck /\ isFree) \/ isPushed \/ (top >= at.to /\ ~isFirst) THEN at.next ELSE Absent
                  done == IF goal = Absent \/ goal = top THEN here ELSE Tried(row, goal - row.top - (IF isForced THEN 0 ELSE row.above))
                  cut == IF goal = Absent THEN IF past = 0 THEN <<>> ELSE <<StripCut(top, "plain", past + lack)>> ELSE <<StripCut(goal, IF isForced THEN "forced" ELSE IF isKept THEN "flaw" ELSE "plain", IF isForced THEN Absent ELSE lack)>>
              IN IF row.items = <<>> THEN [acc EXCEPT !.rows = Append(@, [by |-> by, grow |-> 0, grows |-> <<>>, lifts |-> <<>>, free |-> free])]
                 ELSE IF acc.again # Absent THEN acc
                 ELSE [rows |-> Append(acc.rows, [by |-> done.by, grow |-> done.grow, grows |-> done.grows, lifts |-> done.lifts, free |-> IF isKept \/ isFirst THEN free ELSE [row |-> i, top |-> top, i |-> at.i]]),
                       \* Only when no first row can start here does the container start elsewhere.
                       early |-> IF isFirst THEN IF isStuck /\ ~isFree /\ acc.early # Absent THEN LayoutMax(acc.early, here.early) ELSE Absent ELSE IF isSplit /\ free = Absent /\ acc.early = Absent THEN lack ELSE acc.early,
                       cuts |-> acc.cuts \o cut \o done.flaws \o (IF done.early = Absent THEN <<>> ELSE <<StripCut(row.top + done.by, "flaw", done.early)>>),
                       again |-> IF isSplit THEN StripAgain(free, before, lack, pushes) ELSE Absent]
        IN WebFold(Step, [rows |-> <<>>, early |-> 0, cuts |-> <<>>, again |-> Absent], GridUpTo(Len(rows)))
      done == StripRetried(Len(rows), RowsPassed)
  IN [done EXCEPT !.early = IF @ = 0 THEN Absent ELSE @] @@ [by |-> IF rows = <<>> THEN 0 ELSE LET last == done.rows[Len(rows)] IN last.by + last.grow, asks |-> <<UNION {Words(i, N("break-before")) : i \in firsts}, UNION {Words(i, N("break-after")) : i \in lasts}>>]
\* Ends a line, which goes to the next column where it doesn't fit or where a break was asked for.
StripFinish(g, box, acc, x, w, isLast) ==
  LET Ended(was) ==
        LET line == InitialFinish(g, box, was, x, w, isLast)
            column == StripAt(g.strip, was.bottom)
            isBegun == column.i > 0 /\ was.bottom = column.from
            plain == TrimLine(box, was, line, isBegun, FALSE)
        IN BalanceNoted(was, IF plain.bottom <= column.to THEN plain ELSE TrimLine(box, was, line, isBegun, TRUE))
      made == Ended(acc)
      tall == InitialTall(g, acc, made)
      at == StripAt(g.strip, acc.bottom)
      isTold == Len(acc.rows) + 1 = acc.told[1] /\ acc.bottom > at.from
      end == IF isTold THEN at.next ELSE StripEnd(g.strip, acc.bottom, tall)
      \* A break is also where the line before ends with its column.
      isExact == end = Absent /\ acc.rows # <<>> /\ acc.bottom = at.from /\ at.i # 0 /\ ~g.strip.isWhole
      lack == IF isExact THEN tall ELSE IF end = Absent THEN Absent ELSE IF isTold THEN acc.told[2] ELSE StripLack(g.strip, acc.bottom, made.bottom)
      top == IF end = Absent THEN acc.bottom ELSE end
      column == StripAt(g.strip, top)
      done == IF end = Absent THEN made ELSE Ended([acc EXCEPT !.bottom = end])
      size == done.bottom - top
      from == Len(acc.frags)
      over == IF g.strip.isWhole THEN 0 ELSE LayoutMax(top + size - column.next, 0)
  IN IF tall = 0 THEN [done EXCEPT !.frags = acc.frags \o StripTied(SubSeq(@, from + 1, Len(@)), top)]
     ELSE [done EXCEPT !.frags = acc.frags \o (IF lack = Absent THEN <<>> ELSE <<StripCut(top, "plain", lack)>>) \o StripFlaws(g.strip, top, top + size, <<0, 0>>, TRUE) \o StripLong(g.strip, top, top + size) \o <<StripNote("line", top, "plain", done.last)>> \o StripTied(SubSeq(@, from + 1, Len(@)), top),
                 !.bottom = @ - over, !.rows = Append(@, [y |-> top, lack |-> lack])]
\* A float is cut only where it has a place for a break and doesn't ask to be kept in one column.
StripFloat(g, acc, kid, x, y, w, h) ==
  LET alone == LayoutAlone(g, kid, w, h)
      begun == LayoutFloated(g, acc, kid, x, y, w, h, alone)
      spot == begun.floats[Len(begun.floats)]
      margin == LayoutOr(LayoutEdges(kid.v, w).margin[1], 0)
      end == StripEnd(g.strip, spot.y, spot.h)
      cut == LayoutAloneIn([g EXCEPT !.strip.from = @ - spot.y], kid, w, h)
      isWhole == StripIsWhole(g, kid)
      isMoved == end # Absent /\ (isWhole \/ StripIsKept(kid) \/ (IF "early" \in DOMAIN cut THEN cut.early # Absent ELSE FALSE))
      moved == LayoutFloated(g, [acc EXCEPT !.frags = Append(@, StripCut(end, "plain", StripLack(g.strip, spot.y, spot.y + spot.h)))], kid, x, end, w, h, alone)
      again == LayoutAloneIn([g EXCEPT !.strip.from = @ - (moved.floats[Len(moved.floats)].y)], kid, w, h)
      done == IF isWhole THEN IF isMoved THEN moved ELSE begun ELSE LayoutFloated(g, IF isMoved THEN [acc EXCEPT !.frags = Append(@, StripCut(end, "plain", StripLack(g.strip, spot.y, spot.y + spot.h)))] ELSE acc, kid, x, IF isMoved THEN end ELSE spot.y, w, h, IF isMoved THEN again ELSE cut)
      from == Len(acc.frags)
      place == done.floats[Len(done.floats)]
      top == place.y + margin
      own == SelectSeq(SubSeq(done.frags, from + 1, Len(done.frags)), LAMBDA one : one.k # "line")
      column == StripAt(g.strip, place.y)
      over == IF ~isWhole \/ g.strip.isWhole THEN 0 ELSE LayoutMax(place.y + place.h - column.next, 0)
      flaws == StripFlaws(g.strip, place.y, place.y + place.h, <<0, 0>>, isWhole \/ StripIsKept(kid)) \o (IF isWhole THEN StripLong(g.strip, place.y, place.y + place.h) ELSE <<>>)
  IN [done EXCEPT !.frags = SubSeq(@, 1, from) \o (IF isWhole THEN StripTied(own, top) ELSE own) \o flaws, !.floats[Len(done.floats)].h = @ - over]
\* The lines of a block in a strip. A break leaves as many lines before and after it as orphans and widows ask for (§3.3).
StripLined(g, box, Lined(_, _)) ==
  LET first == Lined(0, Absent)
      rows == first.rows
      starts == SelectSeq(GridUpTo(Len(rows)), LAMBDA i : rows[i].lack # Absent)
      break == starts[1]
      final == starts[Len(starts)]
      orphans == NumToInt(StrToNum(box.v[N("orphans")]))
      widows == NumToInt(StrToNum(box.v[N("widows")]))
      told == Len(rows) - widows + 1
      \* Where not both can be met, the column before keeps its orphans.
      least == (IF Len(starts) = 1 THEN 1 ELSE starts[Len(starts) - 1]) + orphans
      goal == LayoutMax(told, least)
      Kept == IF goal >= final THEN first ELSE Lined(goal, first.bottom - StripAt(g.strip, rows[final].y).from)
      Early(done) == [early |-> rows[break].lack] @@ done
  IN IF starts = <<>> THEN first ELSE IF break <= orphans THEN Early(first) ELSE IF told >= final THEN first ELSE IF told <= orphans THEN Early(Kept) ELSE Kept

ColumnsIsHolder(box) ==
  IF box.node = Null \/ box.display = N("embedded") \/ LayoutIsFlex(box) \/ LayoutIsGrid(box) \/ LayoutIsTable(box) THEN FALSE
  ELSE box.v[N("column-count")] # N("auto") \/ box.v[N("column-width")] # N("auto") \/ box.v[N("column-height")] # N("auto")
ColumnsIsSpanner(kid) == IF ~LayoutIsBlock(kid) \/ kid.node = Null THEN FALSE ELSE kid.v[N("column-span")] = N("all")
ColumnsIsSplit(g, kid) ==
  IF ColumnsIsSpanner(kid) THEN TRUE ELSE IF ~LayoutIsBlock(kid) \/ ~LayoutIsOpenBox(g, kid) \/ (IF kid.node = Null THEN FALSE ELSE LayoutHoldsAll(kid.v)) THEN FALSE ELSE \E i \in DOMAIN kid.kids : ColumnsIsSplit(g, kid.kids[i])
\* A part of a box that a spanner splits, without the edges and the size that the other parts have.
ColumnsPart(kid, kids, isFirst, isLast) ==
  LET Bare(side) == (N("margin-") \o side :> N("0px")) @@ (N("padding-") \o side :> N("0px")) @@ (N("border-") \o side \o N("-width") :> N("0px"))
      edges == LayoutEdges(kid.v, 0)
      \* Each part takes as much of the height as is left.
      most == IF kid.node = Null \/ isLast THEN N("none") ELSE IF kid.v[N("height")] = N("auto") \/ N("height") \in DOMAIN kid.v[N("-calcs")] THEN N("none") ELSE kid.v[N("height")]
      sizes == (N("height") :> N("auto")) @@ (N("min-height") :> N("0px")) @@ (N("max-height") :> most)
      own == IF kid.node = Null THEN kid.v ELSE (IF isFirst THEN <<>> ELSE Bare(N("top"))) @@ (IF isLast THEN <<>> ELSE Bare(N("bottom"))) @@ sizes @@ LayoutUncalced(kid.v, {N("height"), N("min-height"), N("max-height")}) @@ kid.v
      part == [kid EXCEPT !.v = own, !.kids = kids]
      rest == IF kid.node = Null THEN <<>> ELSE [tall |-> kid.v[N("height")], isLast |-> isLast, above |-> LayoutInset(edges, 1)]
  IN IF isFirst THEN part ELSE rest @@ [name \in DOMAIN part \ {"mark"} |-> part[name]]
\* The kids of a box as [isSpan, kids], one for each spanner and for what is between two.
ColumnsSplit(g, kids) ==
  LET Join(out, more) == IF out # <<>> /\ more # <<>> /\ ~out[Len(out)].isSpan /\ ~more[1].isSpan THEN SubSeq(out, 1, Len(out) - 1) \o <<[isSpan |-> FALSE, kids |-> out[Len(out)].kids \o more[1].kids]>> \o Tail(more) ELSE out \o more
      Parts(kid) ==
        LET inner == ColumnsSplit(g, kid.kids)
            full == (IF inner[1].isSpan THEN <<[isSpan |-> FALSE, kids |-> <<>>]>> ELSE <<>>) \o inner \o (IF inner[Len(inner)].isSpan THEN <<[isSpan |-> FALSE, kids |-> <<>>]>> ELSE <<>>)
        IN [i \in DOMAIN full |-> IF full[i].isSpan THEN full[i] ELSE [isSpan |-> FALSE, kids |-> <<ColumnsPart(kid, full[i].kids, i = 1, i = Len(full))>>]] \o <<>>
      Step(out, kid) == Join(out, IF ColumnsIsSpanner(kid) THEN <<[isSpan |-> TRUE, kids |-> <<kid>>]>> ELSE IF ColumnsIsSplit(g, kid) THEN Parts(kid) ELSE <<[isSpan |-> FALSE, kids |-> <<kid>>]>>)
  IN WebFold(Step, <<>>, kids)
\* The number of columns in a width and their own width (CSS Multi-column Layout 1 §3.4).
ColumnsCount(box, w, gap) ==
  LET asked == LayoutLength(N("column-width"), box.v[N("column-width")], Absent)
      count == IF box.v[N("column-count")] = N("auto") THEN Absent ELSE NumToInt(StrToNum(box.v[N("column-count")]))
      fits == IF asked = Absent THEN LayoutOr(count, 1) ELSE LayoutMax((w + gap) \div LayoutMax(asked + gap, 64), 1)
      n == IF count = Absent THEN fits ELSE LayoutMin(count, fits)
  IN [n |-> n, w |-> LayoutMax((w + gap) \div n - gap, 0)]
ColumnsGap(box, w) == IF box.v[N("column-gap")] = N("normal") THEN LayoutFont(box.v).size ELSE LayoutGap(box.v, N("column-gap"), w)
ColumnsBare(box, kids) == [box EXCEPT !.kids = kids, !.v = [name \in {N("column-count"), N("column-width"), N("column-height")} |-> N("auto")] @@ @]
\* The least and the most width of columns. The specifications leave it to the host what a column's width does to them, and this is Chromium's way.
ColumnsSpan(g, box) ==
  LET asked == LayoutLength(N("column-width"), box.v[N("column-width")], Absent)
      count == IF box.v[N("column-count")] = N("auto") THEN 1 ELSE NumToInt(StrToNum(box.v[N("column-count")]))
      gaps == ColumnsGap(box, 0) * (count - 1)
      Join(acc, part) ==
        LET own == IF part.isSpan THEN LayoutOuterSpan(g, LayoutSettled(part.kids[1], Absent, g.inward)) ELSE LayoutSpanOf(g, ColumnsBare(box, part.kids))
            least == IF asked = Absent THEN own[1] ELSE LayoutMin(own[1], asked)
            most == IF asked = Absent THEN own[2] ELSE LayoutMax(own[2], asked)
        IN IF part.isSpan THEN <<LayoutMax(acc[1], own[1]), LayoutMax(acc[2], own[2])>> ELSE <<LayoutMax(acc[1], least * count + gaps), LayoutMax(acc[2], LayoutMax(most, least) * count + gaps)>>
  IN WebFold(Join, IF asked = Absent THEN <<gaps, gaps>> ELSE <<gaps, asked * count + gaps>>, ColumnsSplit(g, box.kids))
\* The pieces of the fragments of a strip in its columns, each of which goes to a place from x.
ColumnsCut(frags, strip, x, isNested, Place(_)) ==
  LET Pieces(one) ==
        LET tie == IF "tie" \in DOMAIN one THEN one.tie ELSE [by |-> 0, isWhole |-> one.k # "box"]
            y == one.y - tie.by
            first == StripAt(strip, y)
            final == IF tie.isWhole \/ one.h = 0 THEN first ELSE StripAt(strip, y + one.h - 1)
            bare == IF isNested THEN one ELSE [name \in DOMAIN one \ {"tie"} |-> one[name]]
            Piece(i) ==
              LET column == StripOf(strip, i)
                  place == Place(i)
                  low == IF i = first.i THEN y ELSE column.from
                  room == IF "isAside" \in DOMAIN one THEN column.to ELSE column.next
                  high == IF i = final.i THEN LayoutMin(y + one.h, IF "isAside" \in DOMAIN one THEN room ELSE y + one.h) ELSE room
                  isClone == "isClone" \in DOMAIN one
                  \* The pieces of a box that hides what overflows it each hide it on their own.
                  Cut(clip) == [clip EXCEPT ![3] = IF @ = -LayoutLimit THEN @ ELSE LayoutMax(@, column.from), ![5] = IF @ = LayoutLimit THEN @ ELSE LayoutMin(@, column.next)]
                  part == [bare EXCEPT !.y = low + tie.by, !.h = high - low, !.clip = [k \in DOMAIN @ |-> Cut(@[k])] \o <<>>, !.border = <<IF i = first.i \/ isClone THEN @[1] ELSE 0, @[2], IF i = final.i \/ isClone THEN @[3] ELSE 0, @[4]>>]
                  \* What a box is a piece of: how far above the piece the box starts, and how tall it is.
              IN LayoutShift(<<IF first.i = final.i THEN [bare EXCEPT !.clip = [k \in DOMAIN @ |-> Cut(@[k])] \o <<>>] ELSE [piece |-> <<low - y, one.h>>] @@ part>>, place[1] - x, place[2] - column.from)
        IN IF StripIsNote(one) THEN <<>> ELSE ConcatMap([k \in 1..(final.i - first.i + 1) |-> first.i + k - 1] \o <<>>, Piece)
  IN ConcatMap(frags, Pieces)
\* The strip in a box of a set height that hides what overflows it, which can't need a column after the one that the box ends in, and what was
\* laid out there.
StripShut(g, box, y, h) ==
  IF g.strip = Absent \/ h = Absent THEN g ELSE IF g.strip.isWhole \/ g.strip.shut # Absent \/ ~LayoutHidesOn(box, N("overflow-y")) THEN g ELSE [g EXCEPT !.strip.shut = StripAt(g.strip, y + LayoutMax(h, 1) - 1).i]
StripKept(g, inner, laid) ==
  IF g.strip = Absent THEN laid ELSE IF inner.strip.shut = g.strip.shut THEN laid
  ELSE LET column == StripOf(g.strip, inner.strip.shut)
           Kept(one) == IF StripIsNote(one) \/ one.y < column.from THEN one ELSE [tie |-> [by |-> LayoutMax(one.y - column.to + 1, 0), isWhole |-> TRUE]] @@ one
       IN [laid EXCEPT !.frags = [i \in DOMAIN @ |-> Kept(@[i])] \o <<>>]
\* Whether each piece of a box has all of its padding and its borders (CSS Fragmentation 4 §5.4).
StripClones(g, box) ==
  IF g.strip = Absent \/ box.node = Null THEN FALSE ELSE IF g.strip.isWhole \/ box.v[N("box-decoration-break")] # N("clone") THEN FALSE
  ELSE ~StripIsWhole(g, box) /\ (LET edges == LayoutEdges(box.v, 0) IN LayoutInset(edges, 1) + LayoutInset(edges, 3) > 0)
\* The rooms for the content of such a box's pieces, until they hold a given height of it. With isAll the height counts what each piece adds.
StripRooms(strip, i, y, sides, tall, isAll) ==
  LET column == StripOf(strip, i)
      room == LayoutMax(column.next - LayoutMax(column.from, y) - sides, 64)
      used == room + (IF isAll THEN sides ELSE 0)
  IN IF tall <= used THEN <<LayoutMax(tall - used + room, 0)>> ELSE <<room>> \o StripRooms(strip, i + 1, y, sides, tall - used, isAll)
\* The strip that such a box at y is laid out in. Its columns have less room by what is above and below the content in each piece. A box of
\* a set height has count pieces, else Absent. What overflows it only keeps clear of the edges between pieces.
StripInner(strip, y, top, low, count) ==
  LET at == StripAt(strip, y)
      final == IF count = Absent THEN Absent ELSE at.i + count - 1
      Lead(i) == LET column == StripOf(strip, i) IN [n |-> 1, tall |-> LayoutMax(column.to - (IF i = at.i THEN y ELSE column.from) - top - (IF i = final THEN 0 ELSE low), 64)]
      Step(acc, lead) ==
        LET gone == LayoutMin(acc.left, lead.n)
        IN [left |-> acc.left - gone, out |-> IF gone = lead.n THEN acc.out ELSE Append(acc.out, [lead EXCEPT !.n = @ - gone, !.tall = IF final # Absent THEN @ ELSE LayoutMax(@ - top - low, 64)])]
      own == IF final = Absent THEN <<Lead(at.i)>> ELSE [k \in 1 .. count |-> Lead(at.i + k - 1)] \o <<>>
      short == IF strip.short = Absent THEN Absent ELSE IF strip.short.i < at.i THEN Absent
               ELSE [i |-> strip.short.i - at.i, room |-> LayoutMax(strip.short.room - (IF strip.short.i = at.i THEN y + top - at.from ELSE IF final = Absent THEN top ELSE IF strip.short.i > final THEN 0 ELSE top) - (IF final = Absent THEN low ELSE IF strip.short.i >= final THEN 0 ELSE low), 0), lack |-> strip.short.lack]
  IN [shut |-> IF strip.shut = Absent THEN Absent ELSE LayoutMax(strip.shut - at.i, 0), from |-> y + top, leads |-> WebFold(Step, [left |-> at.i + Len(own), out |-> own], strip.leads).out, tall |-> IF final # Absent THEN strip.tall ELSE LayoutMax(strip.tall - top - low, 64), isWhole |-> FALSE, short |-> short, longs |-> LET kept == SelectSeq(strip.longs, LAMBDA long : long.i >= at.i) IN [k \in DOMAIN kept |-> [kept[k] EXCEPT !.i = @ - at.i]] \o <<>>]
\* What was laid out from y in a strip of its own, in the strip around it. By tells how far down a column's content goes, and the last floats
\* are new ones.
StripOuter(inner, laid, y, count, By(_)) ==
  LET Down(base) == By(StripAt(inner, base).i)
      Place(i) == <<0, StripOf(inner, i).from + By(i)>>
      Based(base) == IF base = Absent THEN Absent ELSE base + Down(base)
      Floated(i) == IF i <= count THEN laid.floats[i] ELSE [laid.floats[i] EXCEPT !.y = @ + Down(@)]
      notes == SelectSeq(laid.frags, StripIsNote)
  IN [laid EXCEPT !.frags = ColumnsCut(@, inner, 0, TRUE, Place) \o [i \in DOMAIN notes |-> [notes[i] EXCEPT !.y = @ + Down(@)]] \o <<>>, !.floats = [i \in DOMAIN @ |-> Floated(i)] \o <<>>,
                  !.pending = ConcatMap(@, LAMBDA one : LayoutShiftWaiting(<<one>>, 0, Down(one.y))), !.first = Based(@), !.last = Based(@), !.bottom = IF @ <= y THEN @ ELSE @ + Down(@ - 1)]
StripPlaced(g, box, x, y, w, h, floats, room) ==
  LET edges == LayoutEdges(box.v, w)
      top == LayoutInset(edges, 1)
      low == LayoutInset(edges, 3)
      at == StripAt(g.strip, y)
      rooms == IF h = Absent THEN Absent ELSE LET isAll == box.v[N("height")] = N("auto") \/ box.v[N("box-sizing")] = N("border-box") IN StripRooms(g.strip, at.i, y, top + low, IF isAll THEN h + top + low ELSE h, isAll)
      count == IF rooms = Absent THEN Absent ELSE Len(rooms)
      inner == StripInner(g.strip, y, top, low, count)
      laid == LayoutPlaceBlock([g EXCEPT !.strip = inner], box, x, y, w, IF rooms = Absent THEN h ELSE LayoutSum(rooms), floats, room)
      isOwn(one) == one.k = "box" /\ one.node = box.node
      By(i) == IF i = 0 THEN 0 ELSE StripOf(g.strip, at.i + i).from + (IF count = Absent THEN top ELSE IF i < count THEN top ELSE 0) - StripOf(inner, i).from
      own == SelectSeq(laid.frags, isOwn)
      done == StripOuter(inner, [laid EXCEPT !.frags = SelectSeq(@, LAMBDA one : ~isOwn(one)), !.bottom = @ - low], y + top, Len(floats), By)
  IN [done EXCEPT !.frags = [i \in DOMAIN own |-> [isClone |-> TRUE] @@ [own[i] EXCEPT !.h = done.bottom + low - y]] \o @, !.bottom = @ + low]
\* What a box takes in longer columns where nothing of its own needs them so long. It's cut where their room ends.
StripAside(g, box, x, y, w, h, floats, room, longs) ==
  LET inner == [g.strip EXCEPT !.longs = longs]
      laid == LayoutPlaced([g EXCEPT !.strip = inner], box, x, y, w, h, floats, room)
      edges == IF box.node = Null THEN LayoutFlush ELSE LET all == LayoutEdges(box.v, room) IN <<LayoutInset(all, 1), 0, LayoutInset(all, 3), 0>>
      \* Whether an edge of the box is what no column holds.
      IsEdge(long, top, size) == LET column == StripOf(inner, long.i) IN size > column.to - column.from /\ StripAt(inner, top).i = long.i
      isOwn(long) == IsEdge(long, y, edges[1]) \/ IsEdge(long, laid.bottom - edges[3], edges[3]) \/ \E k \in DOMAIN laid.frags : IF laid.frags[k].k = "long" THEN StripAt(inner, laid.frags[k].y).i = long.i ELSE FALSE
      from == StripAt(inner, y).i
      isSpare(long) == long.i >= from /\ StripOf(inner, long.i).to < laid.bottom /\ ~isOwn(long)
      spare == SelectSeq(longs, isSpare)
      By(i) == StripOf(g.strip, i).from - StripOf(inner, i).from
        \* A stretched height has what the longer column adds to it.
      left == IF h = Absent \/ box.node = Null THEN h ELSE IF box.v[N("height")] # N("auto") THEN h ELSE LayoutMax(h - LayoutMin(spare[1].by, laid.bottom - StripOf(inner, spare[1].i).to), 0)
  IN IF spare # <<>> THEN StripAside(g, box, x, y, w, left, floats, room, SelectSeq(longs, LAMBDA long : long.i # spare[1].i)) ELSE IF longs = g.strip.longs THEN laid ELSE StripOuter(inner, laid, y, Len(floats), By)
\* How many columns a strip's content takes, the least that they would have to be taller for it to break elsewhere, or Absent, and whether
\* a break in it has a flaw.
ColumnsUsed(laid, strip) ==
  LET \* Only the last row of columns can still grow.
      base == WebFold(LAMBDA acc, lead : acc + lead.n * lead.tall, strip.from, strip.leads)
      Least(lack, other) == IF other = Absent THEN lack ELSE IF other <= 0 THEN lack ELSE IF lack = Absent THEN other ELSE LayoutMin(lack, other)
      Step(acc, one) ==
        LET tie == IF "tie" \in DOMAIN one THEN one.tie ELSE [by |-> 0, isWhole |-> one.k # "box"]
            y == one.y - tie.by
            first == StripAt(strip, y)
            low == WebFold(LAMBDA least, clip : IF clip[1] = Null THEN least ELSE LayoutMin(least, clip[5]), one.y + one.h, one.clip) - tie.by
            end == IF tie.isWhole THEN first ELSE StripAt(strip, low - 1)
            \* What a box hides needs no columns.
            isHidden == \E i \in DOMAIN one.clip : one.clip[i][1] # Null /\ one.y >= one.clip[i][5]
        IN IF isHidden THEN acc ELSE IF one.k = "cut" THEN IF strip.leads # <<>> /\ one.y < base THEN acc ELSE [acc EXCEPT !.lack = Least(@, one.lack), !.isFlawed = @ \/ one.way = "flaw"]
           ELSE IF StripIsNote(one) \/ one.h <= 0 THEN acc
           ELSE [acc EXCEPT !.n = LayoutMax(@, end.i + 1), !.lack = Least(@, IF end.i = first.i \/ end.from <= base THEN Absent ELSE y + one.h - end.from)]
      early == IF "early" \in DOMAIN laid THEN laid.early ELSE Absent
  IN WebFold(Step, [n |-> IF laid.bottom > strip.from THEN StripAt(strip, laid.bottom - 1).i + 1 ELSE 0, lack |-> early, isFlawed |-> early # Absent], laid.frags)
\* Whether a break anywhere in a strip has a flaw.
ColumnsIsBad(laid) == (IF "early" \in DOMAIN laid THEN laid.early # Absent ELSE FALSE) \/ \E i \in DOMAIN laid.frags : (IF laid.frags[i].k = "cut" THEN laid.frags[i].way = "flaw" ELSE FALSE)
\* The least height with which content that has forced breaks could fill some columns equally.
ColumnsShare(runs, n) ==
  LET Tall(run) == (run.h + run.n - 1) \div run.n
      Step(acc, _i) ==
        LET top == WebFold(LAMBDA most, run : LayoutMax(most, Tall(run)), 0, acc)
            i == CHOOSE k \in DOMAIN acc : Tall(acc[k]) = top /\ \A other \in DOMAIN acc : Tall(acc[other]) = top => k <= other
        IN [acc EXCEPT ![i].n = @ + 1]
  IN WebFold(LAMBDA most, run : LayoutMax(most, Tall(run)), 0, WebFold(Step, runs, GridUpTo(LayoutMax(n - Len(runs), 0))))
\* A strip of a box's content. The way is [x, y, w, h, n, isShared]: where the columns are and how large, how many are in a row, and whether
\* the last row is as low as it can be.
ColumnsLaid(g, box, way, strip) ==
  LET laid == LayoutFill([g EXCEPT !.strip = strip], box, way.x, way.y, way.w, way.h, <<>>, FALSE)
  IN [laid EXCEPT !.bottom = WebFold(LAMBDA acc, one : LayoutMax(acc, one.y + one.h), laid.bottom + LayoutCollapsed(laid.trail), laid.floats)]
ColumnsTried(g, box, way, leads, tall, most) == ColumnsLong(g, box, way, leads, tall, most, <<>>)
ColumnsLong(g, box, way, leads, tall, most, longs) ==
  LET strip == [from |-> way.y, leads |-> leads, tall |-> LayoutMax(IF most = Absent THEN tall ELSE LayoutMin(tall, most), 64), isWhole |-> FALSE, short |-> Absent, longs |-> longs, shut |-> Absent]
      laid == ColumnsLaid(g, box, way, strip)
      used == ColumnsUsed(laid, strip)
      longer == StripLonger(strip, laid.frags)
  IN IF ~((used.n <= way.n * (Len(leads) + 1) /\ ~used.isFlawed) \/ used.lack = Absent \/ strip.tall < tall \/ strip.tall = most) THEN ColumnsLong(g, box, way, leads, strip.tall + used.lack, most, <<>>)
     ELSE IF longer # Absent THEN ColumnsLong(g, box, way, leads, tall, most, longer)
     ELSE [strip |-> strip, laid |-> laid, n |-> used.n, isFlawed |-> used.isFlawed, lack |-> used.lack]
ColumnsLeast(one, other) == IF one = Absent THEN other ELSE IF other = Absent THEN one ELSE LayoutMin(one, other)
\* The rows of a box are [from, tall, gap, end, isWrapped, isKept, isMost, strip]: where they start, how tall each is, or Absent, the gap between
\* them, where the room for them ends, or Absent, whether there can be more than one and whether the last one keeps its height, whether the
\* room is only the most that they can take, and the strip of the columns around the box, or Absent.
\* A spot is [row, at, left]: the start and the end of its row, or Absent, a place in it, and how much room it has there, or Absent.
ColumnsSpot(d, row, at) ==
  LET around == IF d.strip = Absent \/ (d.tall # Absent /\ ~d.isWrapped) THEN Absent ELSE StripAt(d.strip, at).to - at
  IN [row |-> row, at |-> at, left |-> ColumnsLeast(IF row = Absent THEN Absent ELSE row[2] - at, around)]
\* The row after an end, from y. One that doesn't fit in the column around it starts in the next one, where no gap is above it.
ColumnsRowFrom(d, end, y) ==
  LET from == IF d.strip = Absent THEN y ELSE LET at == StripAt(d.strip, y) IN IF StripAt(d.strip, end - 1).i < at.i /\ y > end THEN at.from ELSE IF y + d.tall > at.to /\ y > at.from THEN at.next ELSE y
  IN <<from, from + d.tall>>
ColumnsAfter(d, row, top) ==
  LET next == ColumnsRowFrom(d, row[2], row[2] + d.gap)
  IN IF d.tall = Absent \/ ~d.isWrapped THEN ColumnsSpot(d, row, top) ELSE IF top < row[2] THEN ColumnsSpot(d, row, top)
     ELSE IF top > next[1] /\ top >= next[2] THEN ColumnsAfter(d, next, top) ELSE ColumnsSpot(d, next, LayoutMax(top, next[1]))
ColumnsBegin(d, top) ==
  LET first == ColumnsRowFrom(d, d.from, d.from)
  IN IF d.tall = Absent THEN ColumnsSpot(d, Absent, top) ELSE IF ~d.isWrapped THEN ColumnsSpot(d, <<top, top + d.tall>>, top)
     ELSE IF top <= first[1] THEN ColumnsSpot(d, first, first[1]) ELSE ColumnsAfter(d, first, top)
\* The rows from a spot, each as tall as it can be but the last. The runs are what's left of those between forced breaks, or Absent after a row that
\* ended in one. A row whose columns all end in forced breaks is as low as it can be.
ColumnsRows(g, box, way, d, leads, share, runs, spot) ==
  LET taken == WebFold(LAMBDA acc, lead : acc + lead.tall, 0, leads)
      spare == d.end - spot.at
      isCapped == d.end # Absent /\ (IF d.end = Absent THEN FALSE ELSE ~d.isWrapped \/ spare > 0)
      most == IF isCapped THEN ColumnsLeast(spot.left, LayoutMax(spare, 0)) ELSE spot.left
      full == ColumnsTried(g, box, way, leads, LayoutMax(most, 64), most)
      next == ColumnsAfter(d, spot.row, spot.at + most)
      isGrowing == IF spot.left = Absent THEN FALSE ELSE IF d.tall # Absent THEN d.isWrapped ELSE ~isCapped \/ (IF isCapped THEN most < spare ELSE TRUE)
      isLast == ~isGrowing \/ (full.n <= way.n * (Len(leads) + 1) /\ ~(full.isFlawed /\ (IF next.left = Absent THEN FALSE ELSE next.left > most)))
      begun == LayoutMax(share - taken, 64)
      isTight == way.isShared /\ runs # Absent /\ (IF runs = Absent THEN FALSE ELSE Len(runs) > way.n /\ \A i \in 1..way.n : runs[i].h <= most)
      tall == LayoutMax(IF isTight THEN WebFold(LAMBDA acc, run : LayoutMax(acc, run.h), 0, SubSeq(runs, 1, way.n)) ELSE most, 64)
      done == IF most = Absent THEN ColumnsTried(g, box, way, leads, begun, Absent) ELSE IF ~way.isShared THEN full ELSE ColumnsTried(g, box, way, leads, LayoutMin(begun, LayoutMax(most, 64)), most)
  IN IF most # Absent /\ (IF most = Absent THEN FALSE ELSE ~isLast) THEN ColumnsRows(g, box, way, d, Append(leads, [n |-> way.n, tall |-> tall, at |-> spot.at]), share, IF isTight THEN SubSeq(runs, way.n + 1, Len(runs)) ELSE Absent, next) ELSE done @@ [at |-> spot.at, row |-> spot.row]
\* The end of a strip's content.
ColumnsLow(laid) == WebFold(LAMBDA acc, one : IF StripIsNote(one) THEN acc ELSE LayoutMax(acc, one.y + one.h - (IF "tie" \in DOMAIN one THEN one.tie.by ELSE 0)), laid.bottom, laid.frags)
\* The columns between two spanners, from a spot in the rows.
ColumnsRow(g, box, kids, x, w, h, d, spot, isBalanced, isFinal) ==
  LET y == spot.at
      gap == ColumnsGap(box, w)
      count == ColumnsCount(box, w, gap)
      isRight == box.v[N("direction")] = N("rtl")
      Left(i) == LET far == IF count.w = 0 THEN i * gap ELSE (i * (w + gap)) \div count.n IN IF isRight THEN x + w - count.w - far ELSE x + far
      bare == ColumnsBare(box, kids)
      way == [x |-> x, y |-> y, w |-> count.w, h |-> h, n |-> count.n, isShared |-> isBalanced \/ (d.end = Absent /\ spot.left = Absent)]
      \* Without a limit or columns around, the first of columns that fill one after another holds all up to a forced break.
      shares == IF isBalanced \/ d.end # Absent \/ g.strip # Absent THEN count.n ELSE 1
      whole == ColumnsLaid(StripFree(g), bare, way, [from |-> y, leads |-> <<>>, tall |-> LayoutLimit, isWhole |-> TRUE, short |-> Absent, longs |-> <<>>, shut |-> Absent])
      forced == SelectSeq(whole.frags, LAMBDA one : IF one.k = "cut" THEN one.way = "forced" ELSE FALSE)
      ends == [i \in DOMAIN forced |-> forced[i].y] \o <<ColumnsLow(whole)>>
      runs == [i \in DOMAIN ends |-> [h |-> LayoutMax(ends[i] - (IF i = 1 THEN y ELSE ends[i - 1]), 0), n |-> 1]] \o <<>>
      \* Without a height, only forced breaks start another row.
      groups == IF d.isWrapped /\ d.tall = Absent THEN (Len(runs) - 1) \div count.n ELSE 0
      Group(acc, i) == LET tall == WebFold(LAMBDA most, run : LayoutMax(most, run.h), 64, SubSeq(runs, (i - 1) * count.n + 1, i * count.n)) IN [leads |-> Append(acc.leads, [n |-> count.n, tall |-> tall, at |-> acc.at]), at |-> acc.at + tall + d.gap]
      grouped == WebFold(Group, [leads |-> <<>>, at |-> y], GridUpTo(groups))
      done == IF groups > 0 THEN ColumnsTried(g, bare, way, grouped.leads, LayoutMax(ColumnsShare(SubSeq(runs, groups * count.n + 1, Len(runs)), shares), 64), Absent) @@ [at |-> grouped.at, row |-> Absent]
              ELSE ColumnsRows(g, bare, way, d, <<>>, IF way.isShared THEN ColumnsShare(runs, shares) ELSE 0, runs, spot)
      strip == done.strip
      \* What waits for an inline box of the strip goes to its place before the strip is cut.
      held == LayoutInlined([g EXCEPT !.strip = strip], [node |-> box.node], done.laid)
      final == LayoutMin(Len(strip.leads), LayoutMax((done.n + count.n - 1) \div count.n, 1) - 1)
      RowOf(i) == LayoutMin(i \div count.n, final)
      TallOf(row) == LET own == StripOf(strip, row * count.n) IN IF d.tall # Absent THEN LayoutMin(own.to - own.from, d.tall) ELSE own.to - own.from
      TopOf(row) == IF row < Len(strip.leads) THEN strip.leads[row + 1].at ELSE done.at
      Place(i) == <<Left(i - RowOf(i) * count.n), TopOf(RowOf(i))>>
      \* The place of a positioned box is at the end of a column that nothing follows.
      Waits(one) ==
        LET near == StripAt(strip, one.y)
            isTaken == \E i \in DOMAIN done.laid.frags : LET frag == done.laid.frags[i] IN frag.y - (IF "tie" \in DOMAIN frag THEN frag.tie.by ELSE 0) = one.y /\ (frag.k = "cut" \/ frag.h > 0)
            i == IF one.y = near.from /\ near.i > 0 /\ ~isTaken THEN near.i - 1 ELSE near.i
            place == Place(i)
        IN LayoutShiftWaiting(<<one>>, place[1] - x, place[2] - StripOf(strip, i).from)
      \* The baselines are the highest first one and the lowest last one of all columns.
      lines == SelectSeq(done.laid.frags, LAMBDA one : one.k = "line")
      Moved(base, at) == LET column == StripAt(strip, at) IN base - column.from + Place(column.i)[2]
      Based(base, Pick(_, _)) == IF lines = <<>> THEN IF base = Absent THEN Absent ELSE Moved(base, base) ELSE WebFold(LAMBDA acc, one : LET own == Moved(one.lack, one.y) IN IF acc = Absent THEN own ELSE Pick(acc, own), Absent, lines)
      Column(i, row) == <<Left(i), Left(i) + count.w>>
      Tall(row) == <<TopOf(row), TopOf(row) + TallOf(row)>>
      rows == [i \in 1..(final + 1) |-> i - 1] \o <<>>
      Filled(row) == IF row = final THEN done.n - final * count.n ELSE count.n
      decor == [rows |-> [i \in DOMAIN rows |-> [tall |-> Tall(rows[i]), across |-> [k \in 1..LayoutMax(Filled(rows[i]), count.n) |-> Column(k - 1, rows[i])] \o <<>>, filled |-> Filled(rows[i])]] \o <<>>, gaps |-> GapsAlong(2, [i \in DOMAIN rows |-> Tall(rows[i])] \o <<>>, <<x, x + w>>, 0, final)]
      \* The columns around these ones learn what doesn't fit here.
      told == IF d.strip = Absent \/ d.tall # Absent \/ done.lack = Absent THEN <<>> ELSE <<StripCut(y, IF done.isFlawed THEN "flaw" ELSE "plain", done.lack)>>
      end == TopOf(final) + (IF \E i \in DOMAIN runs : runs[i].h > 0 THEN TallOf(final) ELSE 0)
      \* The last row has content in its first column only.
      isAlone == done.n = final * count.n + 1
      bottom == CASE done.n = 0 -> y [] d.isKept /\ isFinal /\ final = Len(strip.leads) -> done.row[2] [] way.isShared -> end [] spot.left # Absent -> IF isAlone THEN LayoutMin(end, TopOf(final) + LayoutMax(ColumnsLow(done.laid) - StripOf(strip, final * count.n).from, 0)) ELSE end [] d.isMost /\ done.n = 1 -> LayoutMin(d.end, done.laid.bottom) [] OTHER -> d.end
  IN [frags |-> ColumnsCut(held.frags, strip, x, d.strip # Absent, Place) \o told, pending |-> ConcatMap(held.pending, Waits), isHollow |-> done.n = 0, bottom |-> bottom,
      first |-> Based(done.laid.first, LayoutMin), last |-> Based(done.laid.last, LayoutMax), decor |-> IF done.n = 0 \/ ~GapsShow(box) THEN [rows |-> <<>>, gaps |-> <<>>] ELSE decor, early |-> IF "early" \in DOMAIN done.laid /\ (IF "early" \in DOMAIN done.laid THEN done.laid.early # Absent ELSE FALSE) THEN done.laid.early ELSE IF d.strip # Absent /\ ColumnsIsBad(done.laid) THEN LayoutOr(done.lack, 64) ELSE Absent]
\* A kid that a spanner splits has the rest of its height after its other parts.
ColumnsRest(g, kids, frags, w, h) ==
  LET kid == kids[1]
      edges == LayoutEdges(kid.v, w)
      own == SelectSeq(frags, LAMBDA one : one.k = "box" /\ one.node = kid.node)
      taken == LayoutSum([i \in DOMAIN own |-> own[i].h] \o <<>>)
      asked == LayoutLength(N("height"), kid.tall, h)
      left == LayoutMax(asked - taken + (IF kid.v[N("box-sizing")] = N("border-box") THEN 0 ELSE kid.above), 0)
      sized == IF asked = Absent THEN kid ELSE [kid EXCEPT !.v = ((IF kid.isLast THEN N("height") ELSE N("max-height")) :> CssNumberText(LayoutNum(left)) \o N("px")) @@ @]
      IsRest(some) == IF some = <<>> THEN FALSE ELSE "tall" \in DOMAIN some[1]
  IN IF ~IsRest(kids) THEN kids ELSE <<IF IsRest(kid.kids) THEN [sized EXCEPT !.kids = ColumnsRest(g, @, frags, w, asked)] ELSE sized>> \o Tail(kids)
ColumnsFill(g, box, x, y, w, h) ==
  LET edges == LayoutEdges(box.v, w)
      sides == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      most == LayoutClampTall(box.v, LayoutLimit, Absent, Absent, sides)
      parts == ColumnsSplit(g, box.kids)
      limit == IF h # Absent THEN h ELSE IF most >= LayoutLimit THEN Absent ELSE most
      asked == LayoutLength(N("column-height"), box.v[N("column-height")], Absent)
      isWrapped == box.v[N("column-wrap")] = N("wrap") \/ (asked # Absent /\ box.v[N("column-wrap")] # N("nowrap"))
      \* https://github.com/w3c/csswg-drafts/issues/11754
      rowed == IF asked = Absent /\ isWrapped THEN h ELSE asked
      gap == IF box.v[N("row-gap")] = N("normal") THEN LayoutFont(box.v).size ELSE LayoutGap(box.v, N("row-gap"), h)
      isNested == IF g.strip = Absent THEN FALSE ELSE ~g.strip.isWhole
      d == [from |-> y, tall |-> rowed, gap |-> gap, end |-> IF limit = Absent THEN Absent ELSE y + limit, isWrapped |-> isWrapped, isKept |-> asked # Absent, isMost |-> h = Absent, strip |-> IF isNested THEN g.strip ELSE Absent]
      \* A spanner that doesn't fit in the rest of its row starts the next one, and from there it can cross rows and gaps.
      Spanned(acc, i, spot, low) ==
        LET kid == LayoutSettled(parts[i].kids[1], w, h)
            At(top) == LayoutNext(g, box, [acc EXCEPT !.bottom = top, !.trail = LayoutNoMargin], kid, x, w, h)
            near == IF spot.at = low THEN LayoutNext(g, box, acc, kid, x, w, h) ELSE At(spot.at)
            isOver == IF spot.row = Absent \/ ~isWrapped THEN FALSE ELSE spot.at > spot.row[1] /\ near.bottom > spot.row[2]
            begun == IF i = 1 THEN StripBegun ELSE [StripBegun EXCEPT !.hasKid = TRUE, !.asks = <<{}, {}>>]
            nested == StripNext(g, box, [acc |-> IF spot.at = low THEN acc ELSE [acc EXCEPT !.bottom = spot.at, !.trail = LayoutNoMargin], paged |-> begun], kid, x, w, h)
        IN IF isOver THEN At(ColumnsAfter(d, spot.row, spot.row[2]).at) ELSE IF isNested THEN [nested.acc EXCEPT !.early = IF i = 1 THEN nested.paged.early ELSE acc.early] ELSE near
      Step(acc, i) ==
        LET low == acc.bottom + LayoutCollapsed(acc.trail)
            spot == ColumnsBegin(d, low)
            isFinal == i = Len(parts)
            row == ColumnsRow(g, box, ColumnsRest(g, parts[i].kids, acc.frags, w, h), x, w, h, d, spot, ~isFinal \/ box.v[N("column-fill")] # N("auto"), isFinal)
        IN IF parts[i].isSpan THEN Spanned(acc, i, spot, low) @@ [decor |-> acc.decor]
           ELSE [acc EXCEPT !.frags = @ \o row.frags, !.pending = @ \o row.pending, !.bottom = IF row.isHollow THEN @ ELSE row.bottom, !.trail = IF row.isHollow THEN @ ELSE LayoutNoMargin, !.first = IF @ = Absent THEN row.first ELSE @, !.last = IF row.last = Absent THEN @ ELSE row.last,
                           !.decor.rows = @ \o row.decor.rows, !.decor.gaps = @ \o row.decor.gaps, !.early = IF i = 1 THEN row.early ELSE @]
      done == WebFold(Step, LayoutDone(<<>>, <<>>, <<>>, y, LayoutNoMargin, Absent, Absent) @@ [isOpen |-> FALSE, start |-> Absent, early |-> Absent, decor |-> [rows |-> <<>>, gaps |-> <<>>]], GridUpTo(Len(parts)))
  IN [done EXCEPT !.decor = GapsKept(IF isNested THEN g.strip ELSE Absent, GapsOfColumns(box, @.rows, @.gaps, <<x, x + w>>))]
