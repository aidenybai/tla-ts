\* Gap decorations (CSS Gap Decorations 1). A gap is cut into segments by the junctions where others meet it, as [low, high]. The segments are
\* [from, to, before, after, isShown], with the junctions around them, or Absent.
DecorMeets(one, gap) == one.axis # gap.axis /\ one.from <= gap.high /\ one.to >= gap.low
\* Whether an item is right beside a gap, somewhere or all along between two places, and whether one lies across it.
DecorIsBeside(item, gap, isLow) == IF isLow THEN item.lows[gap.axis] < gap.low /\ item.highs[gap.axis] >= gap.low ELSE item.highs[gap.axis] > gap.high /\ item.lows[gap.axis] <= gap.high
DecorHasItem(items, gap, isLow, from, to) == \E i \in DOMAIN items : DecorIsBeside(items[i], gap, isLow) /\ items[i].lows[3 - gap.axis] < to /\ items[i].highs[3 - gap.axis] > from
\* Where gaps abut or overlap, as merged intervals.
DecorUnion(list) ==
  LET Join(acc, one) ==
        LET last == Len(acc) IN
        IF acc = <<>> THEN <<one>> ELSE IF one.low < acc[last].high \/ one.low = acc[last].low THEN [acc EXCEPT ![last].high = LayoutMax(@, one.high)] ELSE Append(acc, one)
  IN WebFold(Join, <<>>, SortSeq(list, LAMBDA one, other : one.low < other.low))
\* The items that span a gap between the tracks of grid lanes cut it too, with room around them (§3.1.1), unless it runs through, and so do the
\* spanners between columns. Where only a part of a segment may be shown it's also cut at the edges of the items beside it, and goes on there.
DecorSegments(decor, gap, isFine, isThrough) ==
  LET across == SelectSeq(decor.gaps, LAMBDA one : DecorMeets(one, gap))
      Strip(list) == [i \in DOMAIN list |-> [low |-> list[i].low, high |-> list[i].high]] \o <<>>
      isLane == gap.axis = decor.axis
      along == 3 - gap.axis
      junctions == DecorUnion(Strip(SelectSeq(across, LAMBDA one : one.low >= gap.from /\ one.high <= gap.to)))
      spanning == IF isLane /\ ~(isThrough /\ decor.kind = "lanes") THEN SelectSeq(decor.items, LAMBDA item : item.lows[gap.axis] < gap.high /\ item.highs[gap.axis] > gap.low) ELSE <<>>
      held == [i \in DOMAIN spanning |-> [low |-> LayoutMax(spanning[i].lows[along] - decor.room, gap.from), high |-> LayoutMin(spanning[i].highs[along] + decor.room, gap.to)]] \o <<>>
      cuts == IF held = <<>> THEN junctions ELSE DecorUnion(junctions \o held)
      count == Len(cuts) + 1
      Beside(found) == IF found = <<>> THEN Absent ELSE [low |-> found[1].low, high |-> found[1].high]
      Before(at) == IF at = gap.from THEN Beside(SelectSeq(across, LAMBDA one : one.high = at /\ one.low < at)) ELSE Beside(SelectSeq(junctions, LAMBDA one : one.high = at))
      After(at) == IF at = gap.to THEN Beside(SelectSeq(across, LAMBDA one : one.low = at /\ one.high > at)) ELSE Beside(SelectSeq(junctions, LAMBDA one : one.low = at))
      Segment(i) == LET from == IF i = 1 THEN gap.from ELSE cuts[i - 1].high to == IF i = count THEN gap.to ELSE cuts[i].low IN [from |-> from, to |-> to, before |-> Before(from), after |-> After(to), isOn |-> FALSE]
      whole == [i \in 1..count |-> Segment(i)] \o <<>>
      Fine(one) ==
        LET edges == UNION {{item.lows[along], item.highs[along]} : item \in {item \in Range(decor.items) : DecorIsBeside(item, gap, TRUE) \/ DecorIsBeside(item, gap, FALSE)}}
            stops == GridSorted({one.from, one.to} \cup {edge \in edges : edge > one.from /\ edge < one.to})
        IN [i \in 1..(Len(stops) - 1) |-> [from |-> stops[i], to |-> stops[i + 1], before |-> IF i = 1 THEN one.before ELSE Absent, after |-> IF i = Len(stops) - 1 THEN one.after ELSE Absent, isOn |-> i > 1]] \o <<>>
      kept == IF isLane THEN SelectSeq(whole, LAMBDA one : one.from < one.to) ELSE whole
  IN IF decor.kind = "lanes" /\ isLane /\ isFine THEN ConcatMap(kept, Fine) ELSE kept
DecorIsFlanked(items, gap, cut) ==
  \A isLow \in BOOLEAN : \E i \in DOMAIN items : DecorIsBeside(items[i], gap, isLow) /\ items[i].lows[3 - gap.axis] <= cut.low /\ items[i].highs[3 - gap.axis] >= cut.high /\ items[i].highs[3 - gap.axis] > items[i].lows[3 - gap.axis]
DecorIsSplit(items, gap, from, to) ==
  \E i \in DOMAIN items : items[i].lows[gap.axis] < gap.high /\ items[i].highs[gap.axis] > gap.low /\ items[i].lows[3 - gap.axis] < to /\ items[i].highs[3 - gap.axis] > from
\* The segments that form one decoration, as [first, last] (§3.1.3).
DecorJoined(items, gap, segments, break) ==
  LET Step(acc, i) ==
        LET last == Len(acc)
            isNext == IF acc = <<>> THEN FALSE ELSE acc[last][2] = i - 1 /\ ~DecorIsSplit(items, gap, segments[acc[last][1]].from, segments[i].to) /\ (break # "intersection" \/ segments[i].isOn \/ (IF segments[i].before = Absent THEN FALSE ELSE DecorIsFlanked(items, gap, segments[i].before)))
        IN IF isNext THEN [acc EXCEPT ![last][2] = i] ELSE IF DecorIsSplit(items, gap, segments[i].from, segments[i].to) THEN acc ELSE Append(acc, <<i, i>>)
  IN IF segments = <<>> THEN <<>> ELSE IF break = "none" THEN <<<<1, Len(segments)>>>> ELSE WebFold(Step, <<>>, GridUpTo(Len(segments)))
\* The runs of segments between two that are shown.
DecorShown(segments, pair) ==
  WebFold(LAMBDA acc, i : IF ~segments[i].isShown THEN acc ELSE IF acc = <<>> THEN <<<<i, i>>>> ELSE IF acc[Len(acc)][2] = i - 1 THEN [acc EXCEPT ![Len(acc)][2] = i] ELSE Append(acc, <<i, i>>),
          <<>>, [k \in 1..(pair[2] - pair[1] + 1) |-> pair[1] + k - 1] \o <<>>)
\* The values of a list with repeat() as [lead, auto, trail] (§4.5), and the one for the nth gap (§4.6).
DecorList(text) ==
  LET Values(parts) == [i \in DOMAIN parts |-> CssRawText(CssTrim(parts[i]))] \o <<>>
      Step(acc, part) ==
        LET ts == CssTrim(part)
            isRepeat == IF ts[1].t = "function" THEN WebLower(ts[1].v) = N("repeat") ELSE FALSE
            inner == CssCommas(ts[1].args)
            times == CssTrim(inner[1])[1]
            values == IF ~isRepeat THEN <<CssRawText(ts)>> ELSE IF times.t = "ident" THEN <<>> ELSE LET own == Values(Tail(inner)) IN [i \in 1..(times.value * Len(own)) |-> own[((i - 1) % Len(own)) + 1]] \o <<>>
            isAuto == isRepeat /\ (IF isRepeat THEN times.t = "ident" ELSE FALSE)
        IN IF isAuto THEN [acc EXCEPT !.auto = Values(Tail(inner))] ELSE IF acc.auto = <<>> THEN [acc EXCEPT !.lead = @ \o values] ELSE [acc EXCEPT !.trail = @ \o values]
  IN WebFold(Step, [lead |-> <<>>, auto |-> <<>>, trail |-> <<>>], CssCommas(CssTokensOf(text)))
DecorValue(list, gap) ==
  LET lead == Len(list.lead)
      trail == LayoutMax(LayoutMin(Len(list.trail), gap.of - lead), 0)
  IN CASE list.auto = <<>> -> list.lead[(gap.n % lead) + 1] [] gap.n < lead -> list.lead[gap.n + 1] [] gap.n >= gap.of - trail -> list.trail[gap.n - gap.of + trail + 1]
       [] OTHER -> list.auto[((gap.n - lead) % Len(list.auto)) + 1]
DecorNames == <<N("column-rule-"), N("row-rule-")>>
DecorBreak(decor, axis, word) ==
  IF word # N("normal") THEN CASE word = N("none") -> "none" [] OTHER -> "intersection"
  ELSE CASE decor.kind = "flex" -> "none" [] decor.kind = "lanes" -> IF axis = decor.axis THEN "normal" ELSE "none" [] decor.kind = "columns" -> IF axis = 1 THEN "intersection" ELSE "none" [] OTHER -> "normal"
\* The rectangles of the decorations as [axis, x, y, w, h, style, color], in the order in which they're painted.
DecorRects(decor, Value(_)) ==
  LET lists == [axis \in 1..2 |-> [style |-> DecorList(Value(DecorNames[axis] \o N("style"))), color |-> DecorList(Value(DecorNames[axis] \o N("color"))), wide |-> DecorList(Value(DecorNames[axis] \o N("width")))]]
      Style(gap) == DecorValue(lists[gap.axis].style, gap)
      \* A rule is painted like a collapsed border (§4.2).
      Painted(style) == CASE style = N("inset") -> N("ridge") [] style = N("outset") -> N("groove") [] OTHER -> style
      Wide(gap) == IF Style(gap) \in {N("none"), N("hidden")} THEN 0 ELSE LayoutUnits(CssPixelsOf(DecorValue(lists[gap.axis].wide, gap)))
      words == [axis \in 1..2 |-> [break |-> DecorBreak(decor, axis, Value(DecorNames[axis] \o N("break"))), shows |-> Value(DecorNames[axis] \o N("visibility-items"))]]
      Shown(gap) == IF decor.kind = "flex" \/ (decor.kind = "lanes" /\ gap.axis # decor.axis) THEN N("all") ELSE IF words[gap.axis].shows = N("normal") THEN IF decor.kind = "columns" /\ gap.axis = 1 THEN N("between") ELSE N("all") ELSE words[gap.axis].shows
      Shows(gap, one) ==
        LET word == Shown(gap)
            IsBy(isLow) == DecorHasItem(decor.items, gap, isLow, one.from, one.to)
        IN CASE word = N("all") -> TRUE [] word = N("around") -> IsBy(TRUE) \/ IsBy(FALSE) [] OTHER -> IsBy(TRUE) /\ IsBy(FALSE)
      IsBare(gap, one) == words[gap.axis].break = "none" \/ ~DecorIsSplit(decor.items, gap, one.from, one.to)
      Cut(gap) == LET own == DecorSegments(decor, gap, Shown(gap) = N("between"), words[gap.axis].break = "none" /\ Shown(gap) = N("all")) IN [i \in DOMAIN own |-> [isShown |-> Shows(gap, own[i]) /\ IsBare(gap, own[i])] @@ own[i]] \o <<>>
      segments == [i \in DOMAIN decor.gaps |-> Cut(decor.gaps[i])] \o <<>>
      \* The gaps that make a junction with another one.
      Makers(gap, cut) == SelectSeq(GridUpTo(Len(decor.gaps)), LAMBDA k : DecorMeets(decor.gaps[k], gap) /\ decor.gaps[k].low >= cut.low /\ decor.gaps[k].high <= cut.high)
      IsJunction(gap, own, next, cut) ==
        IF cut = Absent THEN FALSE
        ELSE (IF next \in DOMAIN own THEN own[next].isShown /\ (own[next].from = cut.high \/ own[next].to = cut.low) ELSE FALSE)
             \/ LET makers == Makers(gap, cut) IN \E m \in DOMAIN makers : \E i \in DOMAIN segments[makers[m]] : LET one == segments[makers[m]][i] IN one.isShown /\ one.from <= gap.high /\ one.to >= gap.low
      \* How far an end is moved into its segment (§3.3).
      Inset(gap, own, next, cut, side) ==
        LET isMet == IsJunction(gap, own, next, cut)
            name == DecorNames[gap.axis] \o (IF isMet THEN N("inset-junction-") ELSE N("inset-cap-")) \o side
            size == IF cut = Absent THEN 0 ELSE cut.high - cut.low
            makers == Makers(gap, cut)
            crossing == WebFold(LAMBDA most, k : LayoutMax(most, Wide(decor.gaps[k])), 0, makers)
        IN IF Value(name) = N("overlap-join") THEN IF isMet THEN 0 - (size \div 2) - (crossing \div 2) ELSE 0 ELSE LayoutOr(LayoutLength(N("text-indent"), Value(name), size), 0)
      Drawn(k) ==
        LET gap == decor.gaps[k]
            own == segments[k]
            wide == Wide(gap)
            isBack == gap.axis = 2 /\ decor.isRight
            low == (gap.low + gap.high - wide) \div 2
            Part(run) ==
              LET isWithin == words[gap.axis].break = "none" /\ own[run[1]].from > gap.from /\ decor.kind \in {"columns", "lanes"}
                  from == IF isWithin THEN IF own[run[1]].before # Absent THEN own[run[1]].before.low ELSE IF run[1] > 1 THEN own[run[1] - 1].to ELSE gap.from ELSE own[run[1]].from + Inset(gap, own, run[1] - 1, own[run[1]].before, IF isBack THEN N("end") ELSE N("start"))
                  to == own[run[2]].to - Inset(gap, own, run[2] + 1, own[run[2]].after, IF isBack THEN N("start") ELSE N("end"))
              IN IF to <= from THEN <<>> ELSE <<<<from, to>>>>
            \* Chromium paints parts that overlap in a flex container as one.
            Join(acc, part) == IF acc = <<>> \/ decor.kind # "flex" THEN Append(acc, part) ELSE IF part[1] <= acc[Len(acc)][2] THEN [acc EXCEPT ![Len(acc)] = <<LayoutMin(@[1], part[1]), LayoutMax(@[2], part[2])>>] ELSE Append(acc, part)
            Shape(part) == LET from == part[1] to == part[2] IN [axis |-> gap.axis, x |-> IF gap.axis = 1 THEN low ELSE from, y |-> IF gap.axis = 1 THEN from ELSE low, w |-> IF gap.axis = 1 THEN wide ELSE to - from, h |-> IF gap.axis = 1 THEN to - from ELSE wide,
                                                style |-> Painted(Style(gap)), color |-> DecorValue(lists[gap.axis].color, gap)]
            parts == IF wide = 0 THEN <<>> ELSE WebFold(Join, <<>>, ConcatMap(DecorJoined(decor.items, gap, own, words[gap.axis].break), LAMBDA pair : ConcatMap(DecorShown(own, pair), Part)))
        IN [i \in DOMAIN parts |-> Shape(parts[i])] \o <<>>
      Of(axis) == ConcatMap(SelectSeq(GridUpTo(Len(decor.gaps)), LAMBDA k : decor.gaps[k].axis = axis), Drawn)
  IN IF Value(N("rule-overlap")) = N("column-over-row") THEN Of(2) \o Of(1) ELSE Of(1) \o Of(2)
