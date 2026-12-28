\* Subgrids (CSS Grid Layout 2 §9). The box of one has `shared`: [areas, axes]. An axis is Absent unless it's subgridded, and else has the count
\* of its tracks and lists that follow its own lines: `names` are its parent's, `tracks` the sizing functions, `rim` its margin, border and padding
\* at its first and last lines, `slack` what its gutter has more than its parent's, and `places` the [starts, sizes] of its tracks. These are
\* Absent, like the baselines in `reaches`, until its parent knows them.
SubgridShared(box, axis) == IF "shared" \in DOMAIN box THEN box.shared.axes[axis] ELSE Absent
SubgridPlaces(box, axis) == LET shared == SubgridShared(box, axis) IN IF shared = Absent THEN Absent ELSE shared.places
SubgridInner(item) == IF ModeIsTurned(item) THEN ModeInner(item) ELSE item
SubgridInto(g, item) == IF ModeIsTurned(item) THEN ModeInto(g, item) ELSE g
\* The axis of an item that lies along one of its container.
SubgridAxis(item, axis) == IF ModeIsCrossed(item) THEN 3 - axis ELSE axis
SubgridAsks(text) == N("subgrid") = SubSeq(text, 1, LayoutMin(7, Len(text)))
SubgridIs(item, axis) ==
  IF item.node = Null THEN FALSE ELSE IF ~LayoutIsGrid(item) THEN FALSE ELSE IF LayoutIsApart(item) THEN FALSE
  ELSE LET inner == SubgridInner(item)
           own == SubgridAxis(item, axis)
       IN SubgridAsks(inner.v[N("grid-template-") \o GridSuffixes[own]]) /\ (IF LayoutIsLanes(inner) THEN LanesAxis(inner) = own ELSE TRUE)
\* The names that a subgrid gives its lines, where automatic repetition fills up to a count.
SubgridNames(text, count) ==
  LET Named(token) == LET args == CssNoSpace(token.args) IN [i \in DOMAIN args |-> args[i].v] \o <<>>
      Blocks(tokens) == [i \in DOMAIN tokens |-> Named(tokens[i])] \o <<>>
      Read(token) ==
        IF token.t = "block" THEN [isAuto |-> FALSE, times |-> 1, names |-> <<Named(token)>>]
        ELSE LET parts == CssSplit(token.args, 1, 1, <<>>)
                 times == CssTrim(parts[1])[1]
             IN [isAuto |-> times.t = "ident", times |-> IF times.t = "ident" THEN 0 ELSE times.value, names |-> Blocks(CssNoSpace(GridJoined(Tail(parts))))]
      tokens == Tail(CssNoSpace(CssTokensOf(text)))
      parts == [i \in DOMAIN tokens |-> Read(tokens[i])] \o <<>>
      others == LayoutSum([i \in DOMAIN parts |-> parts[i].times * Len(parts[i].names)] \o <<>>)
      Times(part) == IF part.isAuto THEN LayoutMax(count - others, 0) \div Len(part.names) ELSE part.times
  IN ConcatMap(parts, LAMBDA part : ConcatMap(GridUpTo(Times(part)), LAMBDA _i : part.names))
\* The automatic span of an item, which for a subgrid is as long as its list of names.
SubgridWide(item, axis) ==
  IF ~SubgridIs(item, axis) THEN 1 ELSE LayoutMax(Len(SubgridNames(SubgridInner(item).v[N("grid-template-") \o GridSuffixes[SubgridAxis(item, axis)]], 0)) - 1, 1)
SubgridExplicit(shared, text) ==
  LET names == SubgridNames(text, shared.count + 1) IN [GridNoTracks EXCEPT !.names = IF names = <<>> THEN @ ELSE SubSeq(names, 1, LayoutMin(Len(names), shared.count + 1)), !.tracks = shared.tracks]
\* An item's lines, or its span, in the explicit grid of a subgridded axis, which has no implicit tracks.
SubgridBounded(shared, lines) ==
  IF shared = Absent THEN lines ELSE IF lines[1] = Absent THEN <<Absent, LayoutMin(lines[2], shared.count)>>
  ELSE IF lines[2] <= 1 THEN <<1, 2>> ELSE IF lines[1] > shared.count THEN <<shared.count, shared.count + 1>> ELSE <<LayoutMax(lines[1], 1), LayoutMin(lines[2], shared.count + 1)>>
SubgridPlacement(box, placement) ==
  LET shares == <<SubgridShared(box, 1), SubgridShared(box, 2)>>
      Area(area) == <<SubgridBounded(shares[1], area[1]), SubgridBounded(shares[2], area[2])>>
      Low(axis) == IF shares[axis] = Absent THEN placement.low[axis] ELSE 1
      High(axis) == IF shares[axis] = Absent THEN placement.high[axis] ELSE shares[axis].count + 1
  IN IF shares = <<Absent, Absent>> THEN placement ELSE [placed |-> [i \in DOMAIN placement.placed |-> Area(placement.placed[i])] \o <<>>, low |-> <<Low(1), Low(2)>>, high |-> <<High(1), High(2)>>]
\* What a line keeps an item from it by, beyond what the parent's tracks do.
SubgridLead(shared, first) == IF first = 1 THEN shared.rim[1] ELSE shared.slack \div 2
SubgridTail(shared, last) == IF last = shared.count THEN shared.rim[2] ELSE shared.slack - shared.slack \div 2
\* An item with what its container shares with it, if it's a subgrid. The host is [gaps, lows, lines, tracks, areas] of the container. The spans
\* are Absent on an axis that can't be shared, the sizes are the [starts, sizes] of the container's tracks where they're known, and an item
\* whose position depends on the layout gets no names.
SubgridTied(box, item, host, spans, sizes, reaches, isNamed) ==
  LET Is(axis) == IF spans[axis] = Absent THEN FALSE ELSE SubgridIs(item, axis)
      inner == SubgridInner(item)
      isRight == box.v[N("direction")] = N("rtl")
      IsFlipped(axis) == IF ~ModeIsTurned(item) THEN FALSE ELSE (IF axis = 1 THEN item.turn.a ELSE item.turn.b) # 1
      IsOwnRight(axis) == SubgridAxis(item, axis) = 1 /\ inner.v[N("direction")] = N("rtl")
      IsBack(axis) == (IsFlipped(axis) # (axis = 1 /\ isRight)) # IsOwnRight(axis)
      From(axis) == host.lows[axis] + spans[axis].first - 1
      To(axis) == host.lows[axis] + spans[axis].last
      Held(axis) == IF sizes[axis] = Absent THEN Absent ELSE GridArea(sizes[axis].starts, sizes[axis].sizes, spans[axis])
      across == IF spans[1] = Absent THEN Absent ELSE Held(1)
      edges == GridEdges(item, IF across = Absent THEN 0 ELSE across[2])
      Side(i) == LayoutOr(edges.margin[i], 0) + LayoutInset(edges, i)
      \* The parent's area by its names, clipped to the lines that it shares on each axis (https://github.com/w3c/csswg-drafts/issues/4411).
      Clipped(area, own) ==
        LET axis == SubgridAxis(item, own)
            from == LayoutMax(area.spans[axis][1], From(axis))
            to == LayoutMin(area.spans[axis][2], To(axis))
        IN IF ~Is(axis) THEN Absent ELSE IF area.spans[axis] = Absent THEN Absent ELSE IF from >= to THEN Absent ELSE IF IsBack(axis) THEN <<To(axis) - to + 1, To(axis) - from + 1>> ELSE <<from - From(axis) + 1, to - From(axis) + 1>>
      met == IF isNamed THEN host.areas ELSE <<>>
      Axis(own) ==
        LET axis == SubgridAxis(item, own)
            span == spans[axis]
            count == span.last - span.first + 1
            isBack == IsBack(axis)
            around == IF axis = 1 THEN <<Side(4), Side(2)>> ELSE <<Side(1), Side(3)>>
            leads == IF axis = 1 /\ isRight THEN <<around[2], around[1]>> ELSE around
            area == Held(axis)
            whole == IF area = Absent THEN Absent ELSE LayoutMax(area[2] - leads[1] - leads[2], 0)
            name == IF own = 1 THEN N("column-gap") ELSE N("row-gap")
            gap == IF inner.v[name] = N("normal") THEN host.gaps[axis] ELSE LayoutGap(inner.v, name, whole)
            Track(k) == IF isBack THEN span.last - k + 1 ELSE span.first + k - 1
            Line(k) == IF isBack THEN To(axis) - k + 1 ELSE From(axis) + k - 1
            basic == [count |-> count, from |-> span.first, isBack |-> isBack, isFlipped |-> IsFlipped(axis), isRight |-> IsOwnRight(axis), gap |-> gap, slack |-> gap - host.gaps[axis],
                      rim |-> IF isBack THEN <<leads[2], leads[1]>> ELSE leads, tracks |-> [k \in 1..count |-> host.tracks[axis][Track(k)]] \o <<>>,
                      names |-> [k \in 1..(count + 1) |-> IF isNamed /\ Line(k) \in DOMAIN host.lines[axis].told THEN host.lines[axis].told[Line(k)] ELSE {}] \o <<>>]
            \* A track that its gutters and edges take more than all of has a negative size, which keeps its lines in place.
            Place(k) ==
              LET from == sizes[axis].starts[Track(k)] - area[1] - leads[1]
                  to == from + sizes[axis].sizes[Track(k)]
                  start == IF k = 1 THEN 0 ELSE (IF isBack THEN whole - to ELSE from) + SubgridLead(basic, k)
                  end == IF k = count THEN whole ELSE (IF isBack THEN whole - from ELSE to) - SubgridTail(basic, k)
              IN <<start, end - start>>
            places == [k \in 1..count |-> Place(k)] \o <<>>
            Outer(key) == <<IF basic.isFlipped THEN IF key[1] = "low" THEN "high" ELSE "low" ELSE key[1], Track(key[2])>>
            Around(key) == IF (key[1] = "low") # basic.isRight THEN SubgridLead(basic, key[2]) ELSE SubgridTail(basic, key[2])
            keys == IF reaches[axis] = Absent THEN {} ELSE {key \in {"low", "high"} \X (1..count) : Outer(key) \in DOMAIN reaches[axis]}
        IN IF ~Is(axis) THEN Absent
           ELSE basic @@ [places |-> IF area = Absent THEN Absent ELSE [starts |-> [k \in 1..count |-> places[k][1]] \o <<>>, sizes |-> [k \in 1..count |-> places[k][2]] \o <<>>],
                          reaches |-> IF reaches[axis] = Absent THEN Absent ELSE [key \in keys |-> reaches[axis][Outer(key)] - Around(key)]]
      shared == [areas |-> [i \in DOMAIN met |-> [name |-> met[i].name, spans |-> <<Clipped(met[i], 1), Clipped(met[i], 2)>>]] \o <<>>, axes |-> <<Axis(1), Axis(2)>>]
      \* It's always stretched on a subgridded axis, whatever its own size is.
      Told(axis) ==
        LET size == FlexSideNames[axis]
            margins == IF axis = 1 THEN <<N("margin-left"), N("margin-right")>> ELSE <<N("margin-top"), N("margin-bottom")>>
            Unset(name) == IF item.v[name] = N("auto") THEN name :> N("0px") ELSE <<>>
        IN IF ~Is(axis) THEN <<>>
           ELSE (size :> N("auto")) @@ ((N("min-") \o size) :> N("0px")) @@ ((N("max-") \o size) :> N("none")) @@ ((IF axis = 1 THEN N("justify-self") ELSE N("align-self")) :> N("stretch")) @@ Unset(margins[1]) @@ Unset(margins[2])
      told == Told(1) @@ Told(2)
      tied == [item EXCEPT !.v = told @@ LayoutUncalced(item.v, DOMAIN told) @@ @]
  IN IF ~Is(1) /\ ~Is(2) THEN item ELSE IF ModeIsTurned(item) THEN [tied EXCEPT !.inner = [shared |-> shared] @@ @] ELSE [shared |-> shared] @@ tied
SubgridIsTied(item, axis) == item.node # Null /\ (IF item.node = Null THEN FALSE ELSE SubgridShared(IF ModeIsTurned(item) THEN item.inner ELSE item, SubgridAxis(item, axis)) # Absent)
\* What the items of a subgrid give its tracks on an axis at a width of its content.
SubgridRaw(g, box, axis, wide) ==
  LET items == FlexKids(box).items
      sides == FlexExtra(LayoutEdges(box.v, 0))[2]
      asked == LayoutSize(box.v, N("height"), Absent, sides)
      tall == IF asked = Absent THEN Absent ELSE LayoutClamp(box.v, asked, N("height"), Absent, sides)
      across == IF wide = Absent THEN LayoutSpan(g, box)[2] ELSE wide
      hold == IF axis = 1 THEN <<Absent, tall>> ELSE <<across, Absent>>
      way == IF axis = 1 THEN "max" ELSE "definite"
  IN IF items = <<>> THEN <<>> ELSE IF LayoutIsLanes(box) THEN LET plan == LanesPlan(g, box, items, hold, hold, way) IN LanesContributions(g, box, items, plan.asked, plan.host, hold, way)
     ELSE IF axis = 1 THEN GridSettled(g, box, GridPlan(g, box, items, Absent, tall, tall), tall) ELSE GridLaid(g, box, items, across, Absent, Absent, Absent).down
\* What a subgrid gives the tracks of its container on an axis: its edges, its items, and an item at each edge that has none of its own.
SubgridEntries(g, item, axis, wide) ==
  LET inner == SubgridInner(item)
      own == SubgridAxis(item, axis)
      shared == SubgridShared(inner, own)
      raw == SubgridRaw(SubgridInto(g, item), inner, own, IF ModeIsCrossed(item) THEN Absent ELSE wide)
      bare == [first |-> 1, last |-> shared.count, least |-> 0, floor |-> 0, isAuto |-> TRUE, low |-> 0, high |-> 0, lean |-> GridUpright, isLoose |-> FALSE, isNested |-> TRUE]
      begins == WebFold(LAMBDA acc, one : LayoutMin(acc, one.first), shared.count, raw)
      ends == WebFold(LAMBDA acc, one : LayoutMax(acc, one.last), 1, raw)
      Largest(list) == WebFold(LAMBDA acc, one : [acc EXCEPT !.least = LayoutMax(@, one.least), !.floor = LayoutMax(@, one.floor), !.low = LayoutMax(@, one.low), !.high = LayoutMax(@, one.high)], [list[1] EXCEPT !.lean = GridUpright], list)
      Starting(last) == [Largest(SelectSeq(raw, LAMBDA one : one.first = begins /\ one.last = last)) EXCEPT !.first = 1]
      Ending(first) == [Largest(SelectSeq(raw, LAMBDA one : one.last = ends /\ one.first = first)) EXCEPT !.last = shared.count]
      lasts == GridSorted({raw[i].last : i \in {k \in DOMAIN raw : raw[k].first = begins}})
      firsts == GridSorted({raw[i].first : i \in {k \in DOMAIN raw : raw[k].last = ends}})
      fillers == (IF raw = <<>> \/ begins = 1 THEN <<>> ELSE [i \in DOMAIN lasts |-> Starting(lasts[i])] \o <<>>) \o (IF raw = <<>> \/ ends = shared.count THEN <<>> ELSE [i \in DOMAIN firsts |-> Ending(firsts[i])] \o <<>>)
      Mapped(one) ==
        LET lead == SubgridLead(shared, one.first)
            tail == SubgridTail(shared, one.last)
            isWhole == one.first = 1 /\ one.last = shared.count
            \* An item that can be anywhere has the larger edge (Grid 3 §3.4.1).
            by == IF one.isLoose /\ ~isWhole THEN LayoutMax(shared.rim[1] + SubgridTail(shared, 0), SubgridLead(shared, 0) + shared.rim[2]) ELSE lead + tail
            \* The gutters can take all of an item's size, but not the edges' share.
            rims == IF one.isLoose /\ ~isWhole THEN 0 ELSE (IF one.first = 1 THEN shared.rim[1] ELSE 0) + (IF one.last = shared.count THEN shared.rim[2] ELSE 0)
            Grown(size) == LayoutMax(LayoutMax(size + by - rims, 0) + rims, 0)
            side == one.lean.side
            lean == IF side = "none" THEN one.lean ELSE [side |-> IF ~shared.isFlipped THEN side ELSE IF side = "low" THEN "high" ELSE "low", reach |-> one.lean.reach + (IF (side = "low") # shared.isRight THEN lead ELSE tail)]
        IN [one EXCEPT !.first = shared.from - 1 + (IF shared.isBack THEN shared.count - one.last + 1 ELSE one.first), !.last = shared.from - 1 + (IF shared.isBack THEN shared.count - one.first + 1 ELSE one.last),
                       !.least = Grown(@), !.floor = Grown(@), !.low = Grown(@), !.high = Grown(@), !.lean = lean, !.isNested = TRUE]
      all == <<bare>> \o raw \o fillers
  IN [i \in DOMAIN all |-> Mapped(all[i])] \o <<>>
