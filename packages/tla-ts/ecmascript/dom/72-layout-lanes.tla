\* Grid lanes (CSS Grid Layout 3). The items fill the tracks of the grid axis, and the stacking axis has one track as long as the stacking range.
LayoutIsLanes(box) == box.display \in {N("grid-lanes"), N("inline-grid-lanes")}
LanesAxis(box) == IF box.v[N("grid-template-columns")] = N("none") /\ box.v[N("grid-template-rows")] # N("none") THEN 2 ELSE 1
\* The room for an item in which its positions tie, which is Absent where it's infinite (§4.2).
LanesSlack(box, base) ==
  LET text == box.v[N("fit-tolerance")]
  IN IF text = N("infinite") THEN Absent ELSE IF text = N("normal") THEN LayoutUnits(CssPixelsOf(box.v[N("font-size")])) ELSE LayoutMax(LayoutOr(LayoutLength(N("width"), text, LayoutOr(base, 0)), 0), 0)
LanesAsked(lines, item, axis) == GridPlaced(lines, GridAskedOf(item, axis, N("start")), GridAskedOf(item, axis, N("end")), SubgridWide(item, axis))
LanesWide(tracks, sizes, first, last, gap) == LayoutSum(SubSeq(sizes, first, last)) + GridGaps(tracks, first, last, gap)
\* The items as they are before they're placed, each with what its size is measured in.
LanesReady(g, item, tall) ==
  LET settled == LayoutSettled(item, Absent, tall) IN IF tall # Absent /\ ModeIsCrossed(item) THEN [g |-> [g EXCEPT !.across = tall], item |-> settled] ELSE [g |-> g, item |-> settled]
\* The border box of an item in a containing block, whose width is Absent where the container is sized by its content.
LanesMeasured(g, box, given, axis, hold, way) ==
  LET ready == LanesReady(g, given, hold[2])
      settled == LayoutSettled(ready.item, hold[1], hold[2])
      edges == GridEdges(settled, LayoutOr(hold[1], 0))
      item == GridTold(box, settled, edges, hold, IF axis = 1 THEN <<hold[1], Absent>> ELSE <<Absent, hold[2]>>)
      outer == LayoutOuterSpan(ready.g, item)
      wide == IF way = "definite" \/ axis = 1 THEN GridWideIn(ready.g, box, item, edges, hold[1], axis = 1 /\ GridIsStretched(box, item, edges, 1))
              ELSE LayoutMax(outer[IF way = "min" THEN 1 ELSE 2] - FlexExtra(edges)[1] - FlexSpace(FlexMargins(edges, 1)), 0)
      asked == FlexAsked(ready.g, item, edges, 2, hold)
      tall == FlexClamp(ready.g, item, edges, 2, hold, IF asked # Absent THEN asked ELSE FlexTall(ready.g, item, edges, wide, hold))
      placed == LayoutPlace(ready.g, [item EXCEPT !.flow = "item"], 0, 0, wide, tall, <<>>, LayoutOr(hold[1], 0))
  IN [edges |-> edges, w |-> wide, h |-> tall, lean |-> IF GridPrefers(box, item, axis) = "none" THEN GridUpright ELSE GridLean(box, item, axis, GridPrefers(box, item, axis), edges, placed, (IF axis = 1 THEN wide ELSE tall) + FlexExtra(edges)[axis])]
\* A subgrid among the items at the tracks that it spans on the grid axis. Those that have an automatic position get no names (§3.2).
LanesTied(box, item, host, axis, span, sizes, reaches, isNamed) ==
  LET Both(own) == IF axis = 1 THEN <<own, Absent>> ELSE <<Absent, own>> IN SubgridTied(box, item, host, Both(span), Both(sizes), Both(reaches), isNamed)
\* What each item gives the tracks that it can be in, where those with an automatic position are at every line (§3.4).
LanesContributions(g, box, items, asked, host, hold, way) ==
  LET axis == LanesAxis(box)
      tracks == host.tracks[axis]
      low == host.lows[axis]
      isBackward == axis = 1 /\ box.v[N("direction")] = N("rtl")
      IsAuto(i) == asked[i][1] = Absent
      Of(i) ==
        \* Those that can be anywhere share their baseline with the others of the same span.
        LET span == IF IsAuto(i) THEN [first |-> 0 - asked[i][2], last |-> 0 - asked[i][2]] ELSE [first |-> asked[i][1] - low + 1, last |-> asked[i][2] - low]
            given == LanesTied(box, items[i], host, axis, IF IsAuto(i) THEN [first |-> 1, last |-> asked[i][2]] ELSE span, Absent, Absent, ~IsAuto(i))
            ready == LanesReady(g, given, hold[2])
            outer == LayoutOuterSpan(ready.g, ready.item)
            edges == GridEdges(ready.item, 0)
            wide == outer[2] - FlexExtra(edges)[1] - FlexSpace(FlexMargins(edges, 1))
            placed == LayoutPlace(ready.g, [ready.item EXCEPT !.flow = "item"], 0, 0, wide, FlexAsked(g, ready.item, edges, 2, <<Absent, Absent>>), <<>>, 0)
            one == LanesMeasured(g, box, given, axis, <<hold[1], Absent>>, way)
            tall == one.h + FlexExtra(one.edges)[2] + FlexSpace(FlexMargins(one.edges, 2))
            isCyclic == GridIsCyclic(items[i], axis, tracks, IF IsAuto(i) THEN [first |-> 1, last |-> Len(tracks)] ELSE span)
            limits == GridLimits(g, items[i], one.edges, hold[1], tall, isCyclic)
            lean == IF isCyclic THEN GridUpright ELSE IF axis = 2 THEN one.lean ELSE IF GridPrefers(box, items[i], 1) = "none" THEN GridUpright ELSE GridLean(box, ready.item, 1, GridPrefers(box, ready.item, 1), edges, placed, wide + FlexExtra(edges)[1])
            entry == (IF axis = 2 THEN GridContribution(g, items[i], 2, one.edges, limits[1], limits[2], lean) ELSE GridContribution(g, items[i], 1, edges, outer[1], outer[2], lean)) @@ span
            Sized(own) == own @@ [wide |-> own.last - own.first + 1, isSet |-> ~IsAuto(i)]
            shared == IF ~SubgridIsTied(given, axis) THEN <<>> ELSE SubgridEntries(ready.g, given, axis, IF axis = 2 THEN one.w ELSE Absent)
        IN IF ~SubgridIsTied(given, axis) THEN <<entry @@ [wide |-> asked[i][2], isSet |-> ~IsAuto(i)]>> ELSE [k \in DOMAIN shared |-> IF IsAuto(i) THEN Sized([shared[k] EXCEPT !.lean = GridUpright]) ELSE Sized(shared[k])] \o <<>>
      every == ConcatMap(GridUpTo(Len(items)), Of)
      loosened == GridShimmed(SelectSeq(every, LAMBDA one : ~one.isSet), isBackward)
      Merge(acc, one) ==
        LET key == <<one.wide, one.isAuto>>
            old == acc[key]
        IN IF key \notin DOMAIN acc THEN (key :> [one EXCEPT !.lean = GridUpright, !.isLoose = TRUE]) @@ acc
           ELSE [acc EXCEPT ![key].least = LayoutMax(old.least, one.least), ![key].floor = LayoutMax(old.floor, one.floor), ![key].low = LayoutMax(old.low, one.low), ![key].high = LayoutMax(old.high, one.high)]
      loose == WebFold(Merge, <<>>, loosened)
      Copies(key) == LET starts == LanesOpen(tracks, key[1]) IN [k \in DOMAIN starts |-> [first |-> starts[k], last |-> starts[k] + key[1] - 1] @@ loose[key]] \o <<>>
  IN SelectSeq(every, LAMBDA one : one.isSet) \o ConcatMap(SetToSeqFrom(DOMAIN loose, <<>>), Copies)
\* The first tracks of the places that some tracks have for an item of a span, which has none in a collapsed track (§3.3.1).
LanesOpen(tracks, span) ==
  LET all == GridUpTo(Len(tracks) - span + 1)
      open == SelectSeq(all, LAMBDA first : \A k \in first..(first + span - 1) : ~tracks[k].isGone)
  IN IF open = <<>> THEN all ELSE open
LanesTracksWay(hold, axis, way) == IF axis = 1 THEN way ELSE IF hold[2] = Absent THEN "max" ELSE "definite"
\* The size of one repetition of the tracks that repeat automatically, whose tracks are as large as their items make them (§3.1.1).
LanesEach(g, box, items, areas, once, hold, gap, way) ==
  LET axis == LanesAxis(box)
      listed == SubSeq(once.tracks, once.from, once.to)
      count == Len(listed)
      lines == GridLines(box, once, areas, axis)
      Span(item) == LET one == LanesAsked(lines, item, axis) IN IF one[1] = Absent THEN one[2] ELSE one[2] - one[1]
      asked == [i \in DOMAIN items |-> <<Absent, Span(items[i])>>] \o <<>>
      widest == WebFold(LAMBDA acc, one : LayoutMax(acc, one[2]), 1, asked)
      times == LayoutMax(2 + (widest - 2) \div count, 1)
      tracks == [i \in 1..(times * count) |-> listed[((i - 1) % count) + 1] @@ [isGone |-> FALSE]] \o <<>>
      Both(own) == IF axis = 1 THEN <<own, Absent>> ELSE <<Absent, own>>
      host == [gaps |-> Both(gap), lows |-> Both(1), lines |-> Both(lines), tracks |-> Both(tracks), areas |-> <<>>]
      sizes == GridSized(tracks, GridShimmed(LanesContributions(g, box, items, asked, host, hold, way), axis = 1 /\ box.v[N("direction")] = N("rtl")), 0, "max", gap, FALSE)
      isFixed == \A i \in DOMAIN listed : listed[i].least.k = "fixed" \/ listed[i].most.k = "fixed"
      Most(k) == WebFold(LAMBDA acc, i : IF (i - 1) % count = k - 1 THEN LayoutMax(acc, sizes[i]) ELSE acc, 0, GridUpTo(Len(tracks)))
  IN IF isFixed THEN GridEach(once, gap) ELSE LayoutSum([k \in 1..count |-> LayoutMax(Most(k), 64) + gap] \o <<>>)
\* The tracks of the grid axis, and what each item asks of it.
LanesPlan(g, box, items, hold, own, way) ==
  LET axis == LanesAxis(box)
      shared == SubgridShared(box, axis)
      gaps == <<GridGap(box, 1, hold[1]), GridGap(box, 2, hold[2])>>
      areas == GridAreas(box)
      explicit == GridExplicit(g, box, axis, hold[axis], own[axis], gaps[axis], LAMBDA once : LanesEach(g, box, items, areas, once, hold, gaps[axis], way))
      lines == GridLines(box, explicit, areas, axis)
      asked == [i \in DOMAIN items |-> SubgridBounded(shared, LanesAsked(lines, items[i], axis))] \o <<>>
      set == SelectSeq(asked, LAMBDA one : one[1] # Absent)
      loose == SelectSeq(asked, LAMBDA one : one[1] = Absent)
      low == WebFold(LAMBDA acc, one : LayoutMin(acc, one[1]), 1, set)
      ended == WebFold(LAMBDA acc, one : LayoutMax(acc, one[2]), lines.count + 1, set)
      high == WebFold(LAMBDA acc, one : LayoutMax(acc, low + one[2]), ended, loose)
      free == SelectSeq([k \in 1..(high - low) |-> low + k - 1] \o <<>>, LAMBDA line : \A i \in DOMAIN set : line < set[i][1] \/ line >= set[i][2])
      filled == SubSeq(free, 1, LayoutMin(Len(free), LayoutSum([i \in DOMAIN loose |-> loose[i][2]] \o <<>>)))
      Both(value) == <<value, value>>
      used == [placed |-> [i \in DOMAIN set |-> Both(set[i])] \o [i \in DOMAIN filled |-> Both(<<filled[i], filled[i] + 1>>)], low |-> Both(low), high |-> Both(high)]
      first == IF shared = Absent THEN low ELSE 1
      tracks == IF shared = Absent THEN GridTracks(box, explicit, axis, used, hold[axis]) ELSE shared.tracks
  IN [axis |-> axis, gaps |-> gaps, explicit |-> explicit, lines |-> lines, asked |-> asked, low |-> first, tracks |-> tracks,
      host |-> [gaps |-> gaps, lows |-> Both(first), lines |-> Both(lines), tracks |-> Both(tracks), areas |-> areas.list]]
LanesSizes(g, box, items, plan, hold, way) ==
  LET axis == plan.axis
      word == LayoutWord(box.v, IF axis = 1 THEN N("justify-content") ELSE N("align-content"))
      kind == LanesTracksWay(hold, axis, way)
      places == SubgridPlaces(box, axis)
      given == LanesContributions(g, box, items, plan.asked, plan.host, hold, way)
  IN IF places # Absent THEN places.sizes ELSE GridSized(plan.tracks, GridShimmed(given, axis = 1 /\ box.v[N("direction")] = N("rtl")), IF kind = "definite" THEN hold[axis] ELSE 0, kind, plan.gaps[axis], word \in {N("normal"), N("stretch")})
\* Where the tracks of the grid axis start.
LanesStarts(box, plan, sizes, hold) ==
  LET axis == plan.axis
      places == SubgridPlaces(box, axis)
      word == IF axis = 1 THEN GridAcrossWord(box) ELSE LayoutWord(box.v, N("align-content"))
      space == LayoutOr(hold[axis], LanesWide(plan.tracks, sizes, 1, Len(sizes), plan.gaps[axis]))
  IN IF places # Absent THEN places.starts ELSE GridStarts(plan.tracks, sizes, space, plan.gaps[axis], IF word = N("flow-end") THEN N("end") ELSE word, LayoutIsSafe(box.v, IF axis = 1 THEN N("justify-content") ELSE N("align-content")))
\* Places each item in turn (§4.4). The result has the place of each on the grid axis, its offset on the other, and its size.
LanesStacked(g, box, items, plan, sizes, hold, way) ==
  LET axis == plan.axis
      other == 3 - axis
      gap == plan.gaps[other]
      starting == LanesStarts(box, plan, sizes, hold)
      \* Without a size of its own, the grid axis is as long as its tracks, within the limits on a height.
      reached == LanesWide(plan.tracks, sizes, 1, Len(sizes), plan.gaps[axis])
      slack == LanesSlack(box, IF hold[axis] # Absent THEN hold[axis] ELSE IF axis = 1 THEN reached ELSE LayoutClampTall(box.v, reached, reached, Absent, FlexExtra(LayoutEdges(box.v, 0))[2]))
      isDense == N("dense") \in Range(WebSplit(box.v[N("grid-auto-flow")], 1, 1, <<>>))
      Wide(first, last) == LanesWide(plan.tracks, sizes, first, last, plan.gaps[axis])
      Peak(run, first, last) == WebFold(LAMBDA acc, k : LayoutMax(acc, run[k]), 0, [k \in 1..(last - first + 1) |-> first + k - 1] \o <<>>)
      Least(list) == WebFold(LAMBDA acc, n : LayoutMin(acc, n), list[1], list)
      Ties(list, best) == SelectSeq(GridUpTo(Len(list)), LAMBDA k : IF slack = Absent THEN TRUE ELSE list[k] <= best + slack)
      Step(acc, i) ==
        LET asked == plan.asked[i]
            isSet == asked[1] # Absent
            span == IF isSet THEN asked[2] - asked[1] ELSE asked[2]
            starts == IF isSet THEN <<asked[1] - plan.low + 1>> ELSE LanesOpen(plan.tracks, span)
            peaks == [k \in DOMAIN starts |-> Peak(acc.run, starts[k], starts[k] + span - 1)] \o <<>>
            ties == Ties(peaks, Least(peaks))
            later == SelectSeq(ties, LAMBDA k : starts[k] >= acc.cursor)
            pick == IF isSet THEN 1 ELSE IF later = <<>> THEN ties[1] ELSE later[1]
            size == Wide(starts[pick], starts[pick] + span - 1)
            tied == LanesTied(box, items[i], plan.host, axis, [first |-> starts[pick], last |-> starts[pick] + span - 1], [starts |-> starting, sizes |-> sizes], Absent, isSet)
            one == LanesMeasured(g, box, tied, axis, IF axis = 1 THEN <<size, hold[2]>> ELSE <<hold[1], size>>, way)
            outer == LayoutMax((IF other = 1 THEN one.w ELSE one.h) + FlexExtra(one.edges)[other] + FlexSpace(FlexMargins(one.edges, other)), 0)
            \* The highest space before its place that an item fits in, in the tracks from one on.
            Skipped(first) ==
              LET last == first + span - 1
                  held == SelectSeq(acc.spots, LAMBDA spot : spot.first <= last /\ first <= spot.last)
                  Fits(at) == at <= peaks[pick] /\ at + outer + gap <= Peak(acc.run, first, last) /\ \A k \in DOMAIN held : held[k].at >= at + outer + gap \/ held[k].at + held[k].outer + gap <= at
                  fit == {at \in {0} \cup {held[k].at + held[k].outer + gap : k \in DOMAIN held} : Fits(at)}
              IN IF Wide(first, last) # size \/ fit = {} THEN Absent ELSE CHOOSE at \in fit : \A next \in fit : at <= next
            spaces == IF isDense THEN SelectSeq([k \in DOMAIN starts |-> <<starts[k], Skipped(starts[k])>>] \o <<>>, LAMBDA space : space[2] # Absent) ELSE <<>>
            highs == [k \in DOMAIN spaces |-> spaces[k][2]] \o <<>>
            spot == IF spaces = <<>> THEN <<starts[pick], peaks[pick]>> ELSE spaces[Ties(highs, Least(highs))[1]]
            last == spot[1] + span - 1
        IN [run |-> [k \in DOMAIN acc.run |-> IF k \in spot[1]..last THEN LayoutMax(acc.run[k], spot[2] + outer + gap) ELSE acc.run[k]] \o <<>>,
            cursor |-> IF isSet \/ spaces # <<>> THEN acc.cursor ELSE last + 1,
            spots |-> Append(acc.spots, [first |-> spot[1], last |-> last, at |-> spot[2], outer |-> outer, edges |-> one.edges, w |-> one.w, h |-> one.h, lean |-> one.lean])]
      done == WebFold(Step, [run |-> [k \in DOMAIN plan.tracks |-> 0] \o <<>>, cursor |-> 1, spots |-> <<>>], GridUpTo(Len(items)))
  IN [spots |-> done.spots, range |-> WebFold(LAMBDA acc, spot : LayoutMax(acc, spot.at + spot.outer), 0, done.spots)]
\* The gap after an item is up to the next one in one of its tracks, or else to the end of the range (§6.4).
LanesNeighbours(spots, i, isAfter) ==
  LET mine == spots[i]
      Follows(k, one, two) == two.at >= one.at + one.outer /\ (two.at > one.at \/ (IF isAfter THEN k > i ELSE k < i))
  IN SelectSeq(GridUpTo(Len(spots)), LAMBDA k : k # i /\ spots[k].first <= mine.last /\ mine.first <= spots[k].last /\ (IF isAfter THEN Follows(k, mine, spots[k]) ELSE Follows(k, spots[k], mine)))
\* Whether an item is the first, or the last, in one of its tracks.
LanesIsEnd(spots, i, isLast) == \E track \in spots[i].first..spots[i].last : \A k \in Range(LanesNeighbours(spots, i, isLast)) : track \notin spots[k].first..spots[k].last
LanesDepth(stacked, i, gap) == WebFold(LAMBDA acc, k : LayoutMin(acc, stacked.spots[k].at - gap), stacked.range, LanesNeighbours(stacked.spots, i, TRUE)) - stacked.spots[i].at
\* What the grid's layout goes on with, where the stacking axis is one track.
LanesLaid(g, box, items, w, h, given) ==
  LET hold == <<w, h>>
      plan == LanesPlan(g, box, items, hold, <<w, given>>, "definite")
      sizes == LanesSizes(g, box, items, plan, hold, "definite")
      stacked == LanesStacked(g, box, items, plan, sizes, hold, "definite")
      spots == stacked.spots
      axis == plan.axis
      Both(own, one) == IF axis = 1 THEN <<own, one>> ELSE <<one, own>>
      range == <<[least |-> [k |-> "fixed", n |-> stacked.range], most |-> [k |-> "fixed", n |-> stacked.range], isGone |-> FALSE]>>
      tracks == Both(plan.tracks, range)
      lengths == Both(sizes, <<stacked.range>>)
      isRight == box.v[N("direction")] = N("rtl")
      starting == LanesStarts(box, plan, sizes, hold)
      lefts == IF axis = 1 THEN starting ELSE GridStarts(tracks[1], lengths[1], w, 0, GridAcrossWord(box), LayoutIsSafe(box.v, N("justify-content")))
      Span(i) == [first |-> spots[i].first, last |-> spots[i].last]
      Tied(i, reaches) == LanesTied(box, items[i], plan.host, axis, Span(i), [starts |-> starting, sizes |-> sizes], reaches, plan.asked[i][1] # Absent)
      Deep(i) == LanesDepth(stacked, i, plan.gaps[3 - axis])
      Measured(i) ==
        LET spot == spots[i]
            lean == IF spot.lean.side = "none" THEN GridUpright ELSE IF GridIsCyclic(items[i], axis, plan.tracks, Span(i)) THEN GridUpright ELSE spot.lean
        IN [edges |-> spot.edges, w |-> spot.w, h |-> spot.h, leans |-> Both(lean, GridUpright), at |-> spot.at, deep |-> Deep(i),
            area |-> IF axis = 1 THEN GridArea(lefts, sizes, Span(i)) ELSE <<lefts[1] + spot.at, Deep(i)>>,
            isFirst |-> LanesIsEnd(spots, i, FALSE), isLast |-> LanesIsEnd(spots, i, TRUE)]
      measured == [i \in DOMAIN items |-> Measured(i)] \o <<>>
      isBackward == axis = 1 /\ isRight
      leans == [i \in DOMAIN items |-> Span(i) @@ [lean |-> measured[i].leans[axis]]] \o <<>>
      Shared(i) == LET tied == Tied(i, Absent) IN IF SubgridIsTied(tied, axis) THEN SubgridEntries(LanesReady(g, tied, hold[2]).g, tied, axis, IF axis = 2 THEN measured[i].w ELSE Absent) ELSE <<>>
      shared == SubgridShared(box, axis)
      told == IF shared = Absent THEN Absent ELSE shared.reaches
      reaches == IF told # Absent THEN told ELSE GridReaches(leans \o ConcatMap(GridUpTo(Len(items)), Shared), isBackward)
      shims == [i \in DOMAIN items |-> GridShim(reaches, leans[i], isBackward)] \o <<>>
      none == [i \in DOMAIN items |-> 0] \o <<>>
      lines == [count |-> 1, names |-> <<{}, {}>>]
      Spot(i) == Both(<<spots[i].first + plan.low - 1, spots[i].last + plan.low>>, IF axis = 1 THEN <<1, 2>> ELSE <<spots[i].at, spots[i].at + 1>>)
      Gap(k) == IF k = axis THEN plan.gaps[k] ELSE 0
  IN [items |-> [i \in DOMAIN items |-> Tied(i, reaches)] \o <<>>, plan |-> [tall |-> h, gaps |-> <<Gap(1), Gap(2)>>, explicit |-> Both(plan.explicit, GridNoTracks), lines |-> Both(plan.lines, lines), tracks |-> tracks,
                placement |-> [placed |-> [i \in DOMAIN items |-> Spot(i)] \o <<>>, low |-> Both(plan.low, 1)]],
      widths |-> lengths[1], lefts |-> lefts, measured |-> measured, shims |-> Both(shims, none), heights |-> lengths[2],
      whole |-> LayoutSum(lengths[2]) + GridGaps(tracks[2], 1, Len(tracks[2]), Gap(2))]
\* The least and most widths of the content of grid lanes (§5).
LanesSpan(g, box, tall) ==
  LET items == FlexKids(box).items
      Of(way) ==
        LET hold == <<Absent, tall>>
            plan == LanesPlan(g, box, items, hold, <<Absent, tall>>, way)
            sizes == LanesSizes(g, box, items, plan, hold, way)
        IN IF plan.axis = 1 THEN LanesWide(plan.tracks, sizes, 1, Len(sizes), plan.gaps[1]) ELSE LanesStacked(g, box, items, plan, sizes, hold, way).range
      least == Of("min")
  IN <<least, LayoutMax(least, Of("max"))>>
