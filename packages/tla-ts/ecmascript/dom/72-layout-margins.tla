\* Margins that a block container trims at its edges (CSS Box 4 §3.3), before they collapse with others.
MarginTrimSides(box) ==
  IF box.node = Null THEN {}
  ELSE IF box.v[N("margin-trim")] = N("none") \/ box.display = N("embedded") \/ LayoutIsFlex(box) \/ LayoutIsGrid(box) \/ LayoutIsTable(box) THEN {}
  ELSE CASE box.v[N("margin-trim")] = N("block-start") -> {1} [] box.v[N("margin-trim")] = N("block-end") -> {3} [] OTHER -> {1, 3}
MarginTrimKids(g, box, base) ==
  LET sides == MarginTrimSides(box)
      upper == IF 1 \in sides THEN MarginTrimFrom(g, box.kids, base, 1) ELSE box.kids
  IN IF 3 \in sides THEN MarginTrimFrom(g, upper, base, 3) ELSE upper
\* The kids from an edge on, up to the first one that its margins don't collapse through.
MarginTrimFrom(g, kids, base, side) ==
  LET Next(state, i) ==
        LET kid == state.kids[i] IN
        IF state.isDone \/ LayoutIsLoose(kid) THEN state
        ELSE IF ~LayoutIsBlock(kid) THEN [state EXCEPT !.isDone = LayoutIsSolid(kid, base)]
        ELSE IF LayoutIsHollow(g, kid, base) THEN [state EXCEPT !.kids[i] = MarginTrimWhole(kid)]
        ELSE [kids |-> [state.kids EXCEPT ![i] = MarginTrimSide(g, kid, base, side)], isDone |-> TRUE]
      count == Len(kids)
  IN WebFold(Next, [kids |-> kids, isDone |-> FALSE], [i \in 1..count |-> IF side = 1 THEN i ELSE count + 1 - i] \o <<>>).kids
MarginTrimSide(g, kid, base, side) ==
  LET edges == LayoutEdges(kid.v, base)
      isOpen == IF side = 1 THEN LayoutIsOpenTop(g, kid, edges) ELSE LayoutIsOpenBox(g, kid) /\ kid.node # g.root /\ (kid.node = Null \/ (LayoutInset(edges, 3) = 0 /\ LayoutHeldSize(kid, 2) = Absent))
      own == MarginTrimOwn(kid, {side})
  IN IF isOpen THEN [own EXCEPT !.kids = MarginTrimFrom(g, @, base, side)] ELSE own
MarginTrimWhole(kid) ==
  LET kids == [i \in DOMAIN kid.kids |-> IF LayoutIsBlock(kid.kids[i]) THEN MarginTrimWhole(kid.kids[i]) ELSE kid.kids[i]] \o <<>>
  IN [MarginTrimOwn(kid, {1, 3}) EXCEPT !.kids = kids]
MarginTrimOwn(kid, sides) == IF kid.node = Null THEN kid ELSE [kid EXCEPT !.v = N("-trimmed") :> TRUE @@ [name \in {N("margin-") \o LayoutSides[side] : side \in sides} |-> N("0px")] @@ @]
