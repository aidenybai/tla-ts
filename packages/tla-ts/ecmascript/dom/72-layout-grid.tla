\* Grids (CSS Grid Layout 2). An axis is 1 for columns and 2 for rows. A track is [least, most], each a sizing function [k, n] whose k is
\* fixed, flex, fit, auto, min or max, where n is a length, or the factor of a flexible one.
LayoutIsGrid(box) == box.display \in {N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")}
GridSuffixes == <<N("columns"), N("rows")>>
GridSizing(kind) == [k |-> kind, n |-> 0]
GridSizingOf(token, base) ==
  LET word == IF token.t = "ident" THEN WebLower(token.v) ELSE <<>>
      size == LayoutLength(N("width"), CssRawText(<<token>>), base)
  IN CASE word = N("min-content") -> GridSizing("min") [] word = N("max-content") -> GridSizing("max") [] word # <<>> -> GridSizing("auto")
       [] (IF token.t = "dimension" THEN WebLower(token.v) = N("fr") ELSE FALSE) -> [k |-> "flex", n |-> StrToNum(token.raw)]
       [] size = Absent -> GridSizing("auto") [] OTHER -> [k |-> "fixed", n |-> LayoutMax(size, 0)]
GridTrack(token, base) ==
  LET name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
      args == CssCommas(CssNoSpace(token.args))
      only == GridSizingOf(token, base)
      limit == GridSizingOf(args[1][1], base)
  IN CASE name = N("minmax") -> [least |-> GridSizingOf(args[1][1], base), most |-> GridSizingOf(args[2][1], base)]
       [] name = N("fit-content") -> [least |-> GridSizing("auto"), most |-> IF limit.k = "fixed" THEN [limit EXCEPT !.k = "fit"] ELSE GridSizing("max")]
       [] only.k = "flex" -> [least |-> GridSizing("auto"), most |-> only]
       [] OTHER -> [least |-> only, most |-> only]
\* Adds a list of tracks to [names, tracks, from, to], whose names has one list for each line and whose tracks from one to another repeat
\* automatically.
GridRead(tokens, base, repeats, start) ==
  LET Step(acc, token) ==
        LET parts == CssSplit(token.args, 1, 1, <<>>)
            times == CssTrim(parts[1])[1]
            isAuto == times.t = "ident"
            count == IF isAuto THEN repeats ELSE times.value
            inner == CssNoSpace(GridJoined(Tail(parts)))
            done == WebFold(LAMBDA state, _i : GridRead(inner, base, repeats, state), acc, GridUpTo(count))
        IN IF token.t = "block" THEN LET args == CssNoSpace(token.args) IN [acc EXCEPT !.names[Len(acc.names)] = @ \o ([i \in DOMAIN args |-> args[i].v] \o <<>>)]
           ELSE IF token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) = N("repeat") ELSE FALSE) THEN IF isAuto THEN [done EXCEPT !.from = Len(acc.tracks) + 1, !.to = Len(done.tracks), !.isFit = WebLower(times.v) = N("auto-fit")] ELSE done
           ELSE [acc EXCEPT !.tracks = Append(@, GridTrack(token, base)), !.names = Append(@, <<>>)]
  IN WebFold(Step, start, tokens)
GridNoTracks == [names |-> <<<<>>>>, tracks |-> <<>>, from |-> 0, to |-> 0, isFit |-> FALSE]
\* The explicit tracks of an axis, with as many automatic repetitions as fit in the size that it had before its content gave it one (§7.2.3.2).
GridExplicit(g, box, axis, size, own, gap, Each(_)) ==
  LET v == box.v
      text == v[N("grid-template-") \o GridSuffixes[axis]]
      tokens == CssNoSpace(CssTokensOf(text))
      hasAuto == FetchFind(text, N("repeat(auto"), 1) # 0
      edges == LayoutEdges(v, 0)
      extra == FlexExtra(edges)[axis]
      most == LayoutSize(v, N("max-") \o FlexSideNames[axis], Absent, extra)
      \* Limits by the content can't count, since that is what the tracks make.
      Freed(name, none) == IF v[name] \in LayoutContentWords THEN name :> none ELSE <<>>
      freed == [box EXCEPT !.v = Freed(N("min-width"), N("auto")) @@ Freed(N("max-width"), N("none")) @@ LayoutUncalced(v, {name \in {N("min-width"), N("max-width")} : v[name] \in LayoutContentWords}) @@ @]
      \* A least height gives a width too where there's a ratio (CSS Sizing 4 §4.4).
      least == IF axis = 1 THEN LayoutClampWide(g, freed, 0, Absent, extra, Absent) ELSE LayoutSize(v, N("min-height"), Absent, extra)
      none == GridRead(tokens, size, 0, GridNoTracks)
      once == GridRead(tokens, size, 1, GridNoTracks)
      others == LayoutSum([i \in DOMAIN none.tracks |-> GridFixed(none.tracks[i]) + gap] \o <<>>)
      each == Each(once)
      Fits(room) == (room + gap - others) \div each
      floor == LayoutOr(least, 0) + gap - others
      repeats == LayoutMax(1, IF own # Absent THEN Fits(own) ELSE IF most # Absent THEN Fits(LayoutMax(most, LayoutOr(least, 0))) ELSE IF floor > 0 THEN (floor + each - 1) \div each ELSE 1)
      shared == SubgridShared(box, axis)
  IN IF shared # Absent THEN SubgridExplicit(shared, text) ELSE IF text = N("none") \/ SubgridAsks(text) THEN GridNoTracks
     ELSE IF hasAuto THEN GridRead(tokens, size, repeats, GridNoTracks) ELSE none
GridFixed(track) == LET low == IF track.least.k = "fixed" THEN track.least.n ELSE 0 IN IF track.most.k \in {"fixed", "fit"} THEN LayoutMax(low, track.most.n) ELSE low
GridEach(once, gap) == LayoutSum([i \in 1..(once.to - once.from + 1) |-> LayoutMax(GridFixed(once.tracks[once.from + i - 1]), 64) + gap] \o <<>>)
GridJoined(parts) == ConcatMap(parts, LAMBDA part : part)
GridUpTo(count) == [i \in 1..count |-> i] \o <<>>

\* The named areas of a grid as [name, spans], whose spans are the first and last lines on each axis, and the size of its map (§7.3).
GridAreas(box) ==
  LET strings == SelectSeq(CssNoSpace(CssTokensOf(box.v[N("grid-template-areas")])), LAMBDA token : token.t = "string")
      rows == [i \in DOMAIN strings |-> WebSplit(strings[i].v, 1, 1, <<>>)] \o <<>>
      names == (UNION {Range(rows[i]) : i \in DOMAIN rows}) \ {<<46>>}
      Within(axis, lines) == LET shared == SubgridShared(box, axis) IN IF shared = Absent THEN lines ELSE IF lines[1] > shared.count THEN Absent ELSE <<lines[1], LayoutMin(lines[2], shared.count + 1)>>
      Area(name) ==
        LET held == {i \in DOMAIN rows : name \in Range(rows[i])}
            top == CHOOSE i \in held : \A other \in held : i <= other
            cells == {k \in DOMAIN rows[top] : rows[top][k] = name}
            left == CHOOSE k \in cells : \A other \in cells : k <= other
        IN <<Within(1, <<left, left + Cardinality(cells)>>), Within(2, <<top, top + Cardinality(held)>>)>>
      order == SetToSeqFrom(names, <<>>)
  IN [list |-> ([i \in DOMAIN order |-> [name |-> order[i], spans |-> Area(order[i])]] \o <<>>) \o (IF "shared" \in DOMAIN box THEN box.shared.areas ELSE <<>>), size |-> IF rows = <<>> THEN <<0, 0>> ELSE <<Len(rows[1]), Len(rows)>>]
\* The lines of the explicit grid: [count, names, told], whose names are those of each line, and which are told without the areas.
GridLines(box, explicit, areas, axis) ==
  LET shared == SubgridShared(box, axis)
      count == IF shared # Absent THEN shared.count ELSE LayoutMax(Len(explicit.tracks), areas.size[axis])
      Told(i) == (IF i <= Len(explicit.names) THEN Range(explicit.names[i]) ELSE {}) \cup (IF shared = Absent THEN {} ELSE shared.names[i])
      Sided(i, side) == {k \in DOMAIN areas.list : IF areas.list[k].spans[axis] = Absent THEN FALSE ELSE areas.list[k].spans[axis][side] = i}
      told == [i \in 1..(count + 1) |-> Told(i)] \o <<>>
      Named(i) == told[i] \cup {areas.list[k].name \o N("-start") : k \in Sided(i, 1)} \cup {areas.list[k].name \o N("-end") : k \in Sided(i, 2)}
  IN [count |-> count, names |-> [i \in 1..(count + 1) |-> Named(i)] \o <<>>, told |-> told]
GridLinesNamed(lines, name) == SelectSeq(GridUpTo(lines.count + 1), LAMBDA i : name \in lines.names[i])
\* A placement property's value, as [k, n, name] whose k is auto, line or span (§8.3).
GridAsked(text) ==
  LET ts == CssNoSpace(CssTokensOf(text))
      words == SelectSeq(ts, LAMBDA token : token.t = "ident")
      numbers == SelectSeq(ts, LAMBDA token : token.t = "number")
      names == SelectSeq(words, LAMBDA token : token.v \notin {N("span"), N("auto")})
  IN [k |-> IF text = N("auto") THEN "auto" ELSE IF \E i \in DOMAIN words : words[i].v = N("span") THEN "span" ELSE "line",
      n |-> IF numbers = <<>> THEN Absent ELSE numbers[1].value, name |-> IF names = <<>> THEN <<>> ELSE names[1].v]
GridLimit == 10000
GridLine(lines, asked, suffix) ==
  LET own == GridLinesNamed(lines, asked.name \o suffix)
      found == GridLinesNamed(lines, asked.name)
      n == LayoutOr(asked.n, 1)
      line == CASE asked.name = <<>> -> IF n > 0 THEN n ELSE lines.count + 2 + n
                [] asked.n = Absent /\ own # <<>> -> own[1]
                [] n > 0 -> IF n <= Len(found) THEN found[n] ELSE lines.count + 1 + n - Len(found)
                [] OTHER -> IF 0 - n <= Len(found) THEN found[Len(found) + 1 + n] ELSE 1 + n + Len(found)
  IN LayoutMax(0 - GridLimit, LayoutMin(GridLimit, line))
\* Where a span ends that starts at a line, or starts that ends there.
GridSpanned(lines, asked, from, isBack) ==
  LET n == LayoutOr(asked.n, 1)
      found == GridLinesNamed(lines, asked.name)
      past == SelectSeq(found, LAMBDA i : IF isBack THEN i < from ELSE i > from)
      far == IF isBack THEN LayoutMin(from, 1) - (n - Len(past)) ELSE LayoutMax(from, lines.count + 1) + n - Len(past)
  IN LayoutMax(0 - GridLimit, LayoutMin(GridLimit, IF asked.name = <<>> THEN IF isBack THEN from - n ELSE from + n ELSE IF n <= Len(past) THEN past[IF isBack THEN Len(past) + 1 - n ELSE n] ELSE far))
\* The first and last lines of an item on an axis, or <<Absent, span>> where it's placed automatically. Its automatic span is wide.
GridPlaced(lines, first, last, wide) ==
  LET from == GridLine(lines, first, N("-start"))
      to == GridLine(lines, last, N("-end"))
      span == IF first.k = "span" THEN first ELSE last
      end == GridSpanned(lines, last, from, FALSE)
      start == GridSpanned(lines, first, to, TRUE)
  IN CASE first.k = "line" /\ last.k = "line" -> IF from = to THEN <<from, from + 1>> ELSE <<LayoutMin(from, to), LayoutMax(from, to)>>
       [] first.k = "line" -> <<from, IF last.k = "span" THEN LayoutMax(end, from + 1) ELSE from + wide>>
       [] last.k = "line" -> <<IF first.k = "span" THEN LayoutMin(start, to - 1) ELSE to - wide, to>>
       [] span.k = "span" -> <<Absent, IF span.name # <<>> THEN 1 ELSE LayoutMin(GridLimit, LayoutOr(span.n, 1))>>
       [] OTHER -> <<Absent, wide>>
GridAskedOf(item, axis, side) == IF item.node = Null THEN GridAsked(N("auto")) ELSE GridAsked(item.v[(IF axis = 1 THEN N("grid-column-") ELSE N("grid-row-")) \o side])

\* Automatic placement (§8.5). Each area is <<cols, rows>> of first and last lines; the major axis m is the one that the grid grows in.
GridBlocker(taken, area) ==
  LET Meets(one) == \A axis \in 1..2 : one[axis][1] < area[axis][2] /\ area[axis][1] < one[axis][2]
      hits == {i \in DOMAIN taken : Meets(taken[i])}
  IN IF hits = {} THEN Absent ELSE taken[CHOOSE i \in hits : TRUE]
GridAreaAt(m, minor, major) == IF m = 2 THEN <<minor, major>> ELSE <<major, minor>>
GridSeek(taken, m, at, spans, low, high, isLocked) ==
  LET area == GridAreaAt(m, <<at[1], at[1] + spans[1]>>, <<at[2], at[2] + spans[2]>>)
      hit == GridBlocker(taken, area)
  IN CASE ~isLocked /\ at[1] + spans[1] > high /\ at[1] > low -> GridSeek(taken, m, <<low, at[2] + 1>>, spans, low, high, isLocked)
       [] hit = Absent -> at
       [] isLocked -> GridSeek(taken, m, <<at[1], hit[m][2]>>, spans, low, high, isLocked)
       [] OTHER -> GridSeek(taken, m, <<hit[3 - m][2], at[2]>>, spans, low, high, isLocked)
\* Finds the first free place along one major track.
GridAlong(taken, m, minor, major, span) ==
  LET hit == GridBlocker(taken, GridAreaAt(m, <<minor, minor + span>>, major)) IN IF hit = Absent THEN minor ELSE GridAlong(taken, m, hit[3 - m][2], major, span)
GridPlaceAll(asked, counts, flow) ==
  LET words == WebSplit(flow, 1, 1, <<>>)
      isDense == N("dense") \in Range(words)
      m == IF N("column") \in Range(words) THEN 1 ELSE 2
      c == 3 - m
      IsSet(i, axis) == asked[i][axis][1] # Absent
      every == GridUpTo(Len(asked))
      Least(axis) == WebFold(LAMBDA acc, i : IF IsSet(i, axis) THEN LayoutMin(acc, asked[i][axis][1]) ELSE acc, 1, every)
      Most(axis) == WebFold(LAMBDA acc, i : IF IsSet(i, axis) THEN LayoutMax(acc, asked[i][axis][2]) ELSE acc, counts[axis] + 1, every)
      low == Least(c)
      top == Least(m)
      begun == [placed |-> [i \in DOMAIN asked |-> IF IsSet(i, 1) /\ IsSet(i, 2) THEN asked[i] ELSE Absent] \o <<>>, taken |-> SelectSeq(asked, LAMBDA one : one[1][1] # Absent /\ one[2][1] # Absent), ends |-> <<>>]
      Put(state, i, area) == [state EXCEPT !.placed[i] = area, !.taken = Append(@, area)]
      \* The items that are locked to a major track.
      Lock(state, i) ==
        LET major == asked[i][m]
            from == IF isDense \/ major[1] \notin DOMAIN state.ends THEN low ELSE state.ends[major[1]]
            at == GridAlong(state.taken, m, from, major, asked[i][c][2])
        IN [Put(state, i, GridAreaAt(m, <<at, at + asked[i][c][2]>>, major)) EXCEPT !.ends = (major[1] :> at + asked[i][c][2]) @@ @]
      locked == WebFold(Lock, begun, SelectSeq(every, LAMBDA i : IsSet(i, m) /\ ~IsSet(i, c)))
      widest == WebFold(LAMBDA acc, i : IF IsSet(i, c) THEN acc ELSE LayoutMax(acc, low + asked[i][c][2]), Most(c), every)
      high == WebFold(LAMBDA acc, one : LayoutMax(acc, one[c][2]), widest, locked.taken)
      Next(state, i) ==
        LET isFixed == IsSet(i, c)
            span == <<IF isFixed THEN asked[i][c][2] - asked[i][c][1] ELSE asked[i][c][2], asked[i][m][2]>>
            minor == IF isFixed THEN asked[i][c][1] ELSE IF isDense THEN low ELSE state.at[1]
            major == IF isDense THEN top ELSE IF isFixed /\ minor < state.at[1] THEN state.at[2] + 1 ELSE state.at[2]
            at == GridSeek(state.taken, m, <<minor, major>>, span, low, high, isFixed)
        IN [Put(state, i, GridAreaAt(m, <<at[1], at[1] + span[1]>>, <<at[2], at[2] + span[2]>>)) EXCEPT !.at = at]
      done == WebFold(Next, locked @@ [at |-> <<low, top>>], SelectSeq(every, LAMBDA i : ~IsSet(i, m)))
      Low(axis) == WebFold(LAMBDA acc, one : LayoutMin(acc, one[axis][1]), 1, done.placed)
      High(axis) == WebFold(LAMBDA acc, one : LayoutMax(acc, one[axis][2]), counts[axis] + 1, done.placed)
  IN [placed |-> done.placed, low |-> <<Low(1), Low(2)>>, high |-> <<High(1), High(2)>>]
\* The tracks of an axis between its first and last lines, with the implicit ones (§7.6), and those that automatic repetition leaves empty.
GridTracks(box, explicit, axis, placement, base) ==
  LET autos == CssNoSpace(CssTokensOf(box.v[N("grid-auto-") \o GridSuffixes[axis]]))
      count == Len(explicit.tracks)
      low == placement.low[axis]
      Track(line) ==
        IF line \in 1..count THEN explicit.tracks[line]
        ELSE GridTrack(autos[IF line < 1 THEN ((line - 1) % Len(autos)) + 1 ELSE ((line - count - 1) % Len(autos)) + 1], base)
      IsEmpty(line) == explicit.isFit /\ line \in explicit.from..explicit.to /\ \A i \in DOMAIN placement.placed : line < placement.placed[i][axis][1] \/ line >= placement.placed[i][axis][2]
      Of(line) == IF IsEmpty(line) THEN [least |-> [k |-> "fixed", n |-> 0], most |-> [k |-> "fixed", n |-> 0], isGone |-> TRUE] ELSE Track(line) @@ [isGone |-> FALSE]
  IN [i \in 1..(placement.high[axis] - low) |-> Of(low + i - 1)] \o <<>>

\* The track sizing algorithm (§12.3). A state's tracks are [base, limit, isOpen], whose limit is Absent where it's infinite and isOpen
\* tells that it's infinitely growable. An item is [first, last, least, floor, isAuto, low, high]: its tracks, its minimum contribution,
\* that without its content, whether its content gives it one, and its min-content and max-content contributions.
GridGaps(tracks, first, last, gap) == gap * LayoutMax(Cardinality({i \in first..last : ~tracks[i].isGone}) - 1, 0)
\* Shares some space out equally among tracks until each has no more room, which is Absent where it has no limit.
GridShare(space, open, room, acc) ==
  LET count == Len(open)
      full == {k \in 1..count : IF room[open[k]] = Absent THEN FALSE ELSE room[open[k]] <= space \div count}
      stays == SelectSeq(GridUpTo(count), LAMBDA k : k \notin full)
      filled == WebFold(LAMBDA sum, k : sum + room[open[k]], 0, SetToSeqFrom(full, <<>>))
  IN IF count = 0 \/ space <= 0 THEN acc
     ELSE IF full = {} THEN [i \in DOMAIN acc |-> IF i \in Range(open) THEN acc[i] + GridPart(space, count, CHOOSE k \in 1..count : open[k] = i) ELSE acc[i]]
     ELSE GridShare(space - filled, [i \in DOMAIN stays |-> open[stays[i]]] \o <<>>, room, [i \in DOMAIN acc |-> IF \E k \in full : open[k] = i THEN acc[i] + room[i] ELSE acc[i]])
\* The kth of some parts of a space. The products fit in 32 bits because the quotient and the rest are shared out on their own.
GridPart(space, count, k) == space \div count + (IF k <= space % count THEN 1 ELSE 0)
\* Shares space out by the factors of flexible tracks, and equally as far as these don't add up to one.
GridShareFlex(tracks, space, open, acc) ==
  LET sum == WebFold(LAMBDA total, i : NumAdd(total, tracks[i].most.n), PosZero, open)
      flexed == IF NumLess(sum, OneNum) THEN LayoutUnits(NumMul(LayoutNum(space), sum)) ELSE space
      equal == GridShare(space - flexed, open, [i \in DOMAIN acc |-> Absent], acc)
      Step(state, i) ==
        LET run == NumAdd(state.run, tracks[i].most.n)
            upto == IF NumIsZero(sum) THEN 0 ELSE LayoutUnits(NumDiv(NumMul(LayoutNum(flexed), run), sum))
        IN [run |-> run, upto |-> upto, out |-> [state.out EXCEPT ![i] = @ + upto - state.upto]]
  IN WebFold(Step, [run |-> PosZero, upto |-> 0, out |-> equal], open).out
GridIntrinsic == {"auto", "min", "max", "fit"}
\* Distributes extra space across the tracks that some items span (§12.5.1), into their base sizes or their growth limits.
GridDistribute(tracks, state, items, gap, isLimit, isFlexed, Affects(_), Size(_), Beyond(_)) ==
  LET Held(i) == IF isLimit /\ state[i].limit # Absent THEN state[i].limit ELSE state[i].base
      Fit(i) == IF tracks[i].most.k = "fit" THEN tracks[i].most.n ELSE Absent
      Limit(i) == IF isLimit THEN IF state[i].limit # Absent /\ ~state[i].isOpen THEN state[i].limit ELSE Fit(i)
                  ELSE IF state[i].limit = Absent THEN Fit(i) ELSE IF Fit(i) = Absent THEN state[i].limit ELSE LayoutMin(state[i].limit, Fit(i))
      room == [i \in DOMAIN tracks |-> IF Limit(i) = Absent THEN Absent ELSE LayoutMax(Limit(i) - Held(i), 0)] \o <<>>
      zero == [i \in DOMAIN tracks |-> 0] \o <<>>
      Total(list) == LayoutSum(list)
      Item(acc, item) ==
        LET spanned == [k \in 1..(item.last - item.first + 1) |-> item.first + k - 1] \o <<>>
            affected == SelectSeq(spanned, Affects)
            space == LayoutMax(0, Size(item) - GridGaps(tracks, item.first, item.last, gap) - LayoutSum([k \in DOMAIN spanned |-> Held(spanned[k])] \o <<>>))
            first == IF isFlexed THEN GridShareFlex(tracks, space, affected, zero) ELSE GridShare(space, affected, room, zero)
            left == space - Total(first)
            others == SelectSeq(spanned, LAMBDA i : i \notin Range(affected))
            shared == IF left = 0 THEN zero ELSE GridShare(left, others, room, zero)
            spent == Total(shared)
            wanted == SelectSeq(affected, Beyond)
            beyond == IF wanted = <<>> /\ ~isLimit THEN affected ELSE wanted
            last == IF left - spent = 0 THEN first ELSE GridShare(left - spent, beyond, [i \in DOMAIN tracks |-> Absent], first)
        IN IF affected = <<>> THEN acc ELSE [i \in DOMAIN tracks |-> IF i \in Range(affected) THEN LayoutMax(acc[i], last[i]) ELSE IF shared[i] > 0 THEN LayoutMax(acc[i], shared[i]) ELSE acc[i]] \o <<>>
      planned == WebFold(Item, [i \in DOMAIN tracks |-> 0 - 1] \o <<>>, items)
      Grown(i) ==
        IF planned[i] < 0 THEN state[i] ELSE IF ~isLimit THEN [state[i] EXCEPT !.base = @ + planned[i]]
        ELSE [state[i] EXCEPT !.limit = Held(i) + planned[i], !.isOpen = @ \/ state[i].limit = Absent]
  IN IF items = <<>> \/ \A i \in DOMAIN tracks : ~Affects(i) THEN state ELSE [i \in DOMAIN tracks |-> Grown(i)] \o <<>>
\* Resolves the intrinsic sizes for the items of one span, or for all those that cross flexible tracks (§12.5).
GridAccommodate(tracks, state, items, gap, mode, isFlexed) ==
  LET Raised(one) == IF one.limit = Absent THEN one ELSE [one EXCEPT !.limit = LayoutMax(@, one.base)]
      Spans(item, Test(_)) == \E i \in item.first..item.last : Test(tracks[i])
      Bound(item) ==
        IF Spans(item, LAMBDA track : track.most.k \notin {"fixed", "fit"}) THEN Absent
        ELSE GridGaps(tracks, item.first, item.last, gap) + LayoutSum([k \in 1..(item.last - item.first + 1) |-> tracks[item.first + k - 1].most.n] \o <<>>)
      Bounded(item, size) == LET most == Bound(item) IN IF most = Absent THEN size ELSE LayoutMin(size, most)
      Hard(item) == IF Spans(item, LAMBDA track : track.most.k # "fixed") THEN item.least ELSE LayoutMin(item.least, Bound(item))
      Least(item) ==
        IF ~item.isAuto THEN item.least
        ELSE IF Spans(item, LAMBDA track : track.least.k = "auto") /\ (item.first = item.last \/ ~isFlexed) THEN LayoutMax(item.floor, Hard(item)) ELSE item.floor
      Limited(item, size) == LayoutMax(Bounded(item, size), Least(item))
      IsLeast(i, kinds) == tracks[i].least.k \in kinds /\ (~isFlexed \/ tracks[i].most.k = "flex")
      IsLoose(i) == tracks[i].most.k \in GridIntrinsic
      first == GridDistribute(tracks, state, items, gap, FALSE, isFlexed, LAMBDA i : IsLeast(i, {"auto", "min", "max"}), LAMBDA item : IF mode = "definite" THEN Least(item) ELSE Limited(item, item.low), IsLoose)
      second == GridDistribute(tracks, first, items, gap, FALSE, isFlexed, LAMBDA i : IsLeast(i, {"min", "max"}), LAMBDA item : item.low, IsLoose)
      IsMost(i) == tracks[i].most.k \in {"auto", "max", "fit"}
      \* An item in one track gives an automatic minimum its least content's size only.
      isAlone == items[1].first = items[1].last /\ ~isFlexed
      third == IF mode # "max" \/ isAlone THEN second ELSE GridDistribute(tracks, second, items, gap, FALSE, isFlexed, LAMBDA i : IsLeast(i, {"auto", "max"}), LAMBDA item : Limited(item, item.high), IsMost)
      fourth == GridDistribute(tracks, third, items, gap, FALSE, isFlexed, LAMBDA i : IsLeast(i, {"max"}), LAMBDA item : item.high, IsMost)
      raised == [i \in DOMAIN fourth |-> Raised(fourth[i])] \o <<>>
      Grows(i) == tracks[i].most.k # "fit"
      fifth == GridDistribute(tracks, raised, items, gap, TRUE, FALSE, IsLoose, LAMBDA item : item.low, Grows)
      sixth == GridDistribute(tracks, fifth, items, gap, TRUE, FALSE, IsMost, LAMBDA item : item.high, Grows)
      Capped(i) == LET one == sixth[i] IN Raised([one EXCEPT !.isOpen = FALSE])
  IN IF items = <<>> THEN state ELSE IF isFlexed THEN raised ELSE [i \in DOMAIN sixth |-> Capped(i)] \o <<>>
\* The largest size of an fr that some tracks can have in a space (§12.7.1).
GridFlexSize(tracks, bases, space, stiff) ==
  LET open == {i \in DOMAIN tracks : tracks[i].most.k = "flex" /\ i \notin stiff}
      order == SelectSeq(GridUpTo(Len(tracks)), LAMBDA i : i \in open)
      left == space - WebFold(LAMBDA acc, i : IF i \in open THEN acc ELSE acc + bases[i], 0, GridUpTo(Len(tracks)))
      sum == WebFold(LAMBDA acc, i : NumAdd(acc, tracks[i].most.n), PosZero, order)
      size == NumDiv(LayoutNum(LayoutMax(left, 0)), IF NumLess(sum, OneNum) THEN OneNum ELSE sum)
      small == {i \in open : NumLess(NumMul(size, tracks[i].most.n), LayoutNum(bases[i]))}
  IN IF small = {} THEN size ELSE GridFlexSize(tracks, bases, space, stiff \cup small)
\* Sizes the tracks of an axis in a space, whose mode is definite, min or max.
GridSized(tracks, items, space, mode, gap, isStretched) ==
  LET count == Len(tracks)
      every == GridUpTo(count)
      gaps == GridGaps(tracks, 1, count, gap)
      Start(track) ==
        LET base == IF track.least.k = "fixed" THEN track.least.n ELSE 0 IN
        [base |-> base, limit |-> IF track.most.k = "fixed" THEN LayoutMax(track.most.n, base) ELSE Absent, isOpen |-> FALSE]
      begun == [i \in DOMAIN tracks |-> Start(tracks[i])] \o <<>>
      IsFlexed(item) == \E i \in item.first..item.last : tracks[i].most.k = "flex"
      IsSized(item) == \E i \in item.first..item.last : tracks[i].least.k \in GridIntrinsic \/ tracks[i].most.k \in GridIntrinsic
      needed == SelectSeq(items, IsSized)
      plain == SelectSeq(needed, LAMBDA item : ~IsFlexed(item))
      Width(item) == item.last - item.first + 1
      spans == GridSorted({Width(plain[i]) : i \in DOMAIN plain})
      grown == WebFold(LAMBDA acc, span : GridAccommodate(tracks, acc, SelectSeq(plain, LAMBDA item : Width(item) = span), gap, mode, FALSE), begun, spans)
      crossed == GridAccommodate(tracks, grown, SelectSeq(needed, IsFlexed), gap, mode, TRUE)
      settled == [i \in DOMAIN crossed |-> IF crossed[i].limit = Absent THEN [crossed[i] EXCEPT !.limit = crossed[i].base] ELSE crossed[i]] \o <<>>
      Bases(state) == [i \in DOMAIN state |-> state[i].base] \o <<>>
      free == space - gaps - LayoutSum(Bases(settled))
      maximized == IF mode = "min" THEN Bases(settled) ELSE IF mode = "max" THEN [i \in DOMAIN settled |-> settled[i].limit] \o <<>>
                   ELSE GridShare(free, every, [i \in DOMAIN settled |-> settled[i].limit - settled[i].base] \o <<>>, Bases(settled))
      hasFlex == \E i \in DOMAIN tracks : tracks[i].most.k = "flex"
      Larger(one, other) == IF NumLess(one, other) THEN other ELSE one
      OwnFlex(i) == IF tracks[i].most.k # "flex" THEN PosZero ELSE NumDiv(LayoutNum(maximized[i]), Larger(tracks[i].most.n, OneNum))
      ItemFlex(item) == GridFlexSize(SubSeq(tracks, item.first, item.last), SubSeq(maximized, item.first, item.last), item.high - GridGaps(tracks, item.first, item.last, gap), {})
      flex == CASE mode = "min" -> PosZero [] mode = "definite" -> GridFlexSize(tracks, maximized, space - gaps, {})
                [] OTHER -> WebFold(LAMBDA acc, item : Larger(acc, ItemFlex(item)), WebFold(LAMBDA acc, i : Larger(acc, OwnFlex(i)), PosZero, every), SelectSeq(items, IsFlexed))
      Flexed(state, i) ==
        LET run == NumAdd(state.run, tracks[i].most.n)
            upto == LayoutUnits(NumMul(flex, run))
        IN IF tracks[i].most.k # "flex" THEN state ELSE [run |-> run, upto |-> upto, out |-> [state.out EXCEPT ![i] = LayoutMax(@, upto - state.upto)]]
      flexed == IF ~hasFlex THEN maximized ELSE WebFold(Flexed, [run |-> PosZero, upto |-> 0, out |-> maximized], every).out
      spare == space - gaps - LayoutSum(flexed)
      autos == SelectSeq(every, LAMBDA i : tracks[i].most.k = "auto")
  IN IF mode = "definite" /\ isStretched /\ spare > 0 THEN GridShare(spare, autos, [i \in DOMAIN tracks |-> Absent], flexed) ELSE flexed
GridSorted(set) == IF set = {} THEN <<>> ELSE LET least == CHOOSE n \in set : \A other \in set : n <= other IN <<least>> \o GridSorted(set \ {least})
\* The offsets of tracks in a space, by a content distribution word (§10.5).
GridStarts(tracks, sizes, space, gap, word, isSafe) ==
  LET kept == Cardinality({i \in DOMAIN tracks : ~tracks[i].isGone})
      free == space - GridGaps(tracks, 1, Len(tracks), gap) - LayoutSum(sizes)
      spread == FlexSpread(IF free < 0 /\ isSafe THEN N("start") ELSE word, free, kept, FALSE)
      Step(acc, i) == IF tracks[i].isGone THEN [acc EXCEPT !.out = Append(@, LayoutMax(acc.at - (IF acc.isBegun THEN gap + spread[2] ELSE 0), 0))]
                      ELSE [at |-> acc.at + sizes[i] + gap + spread[2], out |-> Append(acc.out, acc.at), isBegun |-> TRUE]
  IN WebFold(Step, [at |-> spread[1], out |-> <<>>, isBegun |-> FALSE], GridUpTo(Len(tracks))).out

\* The alignment of an item on an axis (§10.3), as [word, isSafe].
GridAlign(box, item, axis) ==
  LET own == IF item.node = Null THEN N("auto") ELSE item.v[IF axis = 1 THEN N("justify-self") ELSE N("align-self")]
      text == IF own = N("auto") THEN box.v[IF axis = 1 THEN N("justify-items") ELSE N("align-items")] ELSE own
      words == SelectSeq(WebSplit(text, 1, 1, <<>>), LAMBDA word : word \notin {N("safe"), N("unsafe"), N("legacy"), N("first")})
      word == IF words = <<>> THEN N("normal") ELSE IF words[1] = N("anchor-center") THEN N("center") ELSE IF words[1] = N("last") THEN IF axis = 1 THEN N("end") ELSE N("last") ELSE words[1]
      isMirrored == axis = 1 /\ box.v[N("direction")] = N("rtl")
      \* The CSSWG resolved that normal is start on the stacking axis (https://github.com/w3c/csswg-drafts/issues/10275).
      isLoose == LayoutIsLanes(box) /\ word = N("normal") /\ (IF LayoutIsLanes(box) THEN LanesAxis(box) # axis ELSE FALSE)
      isTurned == ModeStartsLow(box, item, axis) = isMirrored
  IN [word |-> CASE isLoose -> N("start") [] word = N("left") -> IF isMirrored THEN N("end") ELSE N("start") [] word = N("right") -> IF isMirrored THEN N("start") ELSE N("end")
                 [] word = N("self-start") -> IF isTurned THEN N("end") ELSE N("start") [] word = N("self-end") -> IF isTurned THEN N("start") ELSE N("end")
                 [] word = N("flow-end") -> N("end") [] word = N("flow-start") \/ (word = N("baseline") /\ axis = 1) -> N("start") [] OTHER -> word,
      isSafe |-> FetchStarts(text, N("safe ")), isUnsafe |-> FetchStarts(text, N("unsafe "))]
GridIsStretched(box, item, edges, axis) ==
  /\ GridAlign(box, item, axis).word \in (IF axis = 2 /\ AspectOf(item) # Absent THEN {N("stretch")} ELSE {N("normal"), N("stretch")}) /\ FlexAuto(FlexMargins(edges, axis)) = 0
  /\ (item.node = Null \/ (IF item.node = Null THEN TRUE ELSE item.v[FlexSideNames[axis]] = N("auto") /\ (item.display # N("embedded") \/ "isFilling" \in DOMAIN item)))
\* Whether an image is told to fill its area on an axis.
GridIsTold(box, item, edges, axis) ==
  GridAlign(box, item, axis).word \in (IF "isFilling" \in DOMAIN item THEN {N("stretch"), N("normal")} ELSE {N("stretch")}) /\ FlexAuto(FlexMargins(edges, axis)) = 0 /\ item.v[FlexSideNames[axis]] = N("auto")
\* An image with the sizes that it's told to have, from which its other size follows (§6.2).
GridTold(box, item, edges, hold, room) ==
  LET Fitted(axis) == IF room[axis] = Absent \/ ~GridIsTold(box, item, edges, axis) THEN <<>> ELSE FlexSideNames[axis] :> GridSizeText(item, edges, axis, FlexCalced(item, edges, axis, hold, LayoutMax(room[axis] - FlexExtra(edges)[axis] - FlexSpace(FlexMargins(edges, axis)), 0)))
      fitted == IF item.display # N("embedded") THEN <<>> ELSE Fitted(1) @@ Fitted(2)
  IN IF fitted = <<>> THEN item ELSE [item EXCEPT !.v = fitted @@ LayoutUncalced(item.v, DOMAIN fitted) @@ @]
GridEdges(item, base) == IF item.node = Null THEN [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>] ELSE LayoutEdges(item.v, base)
\* Whether an item's size on an axis is automatic or depends on its area.
GridIsOpen(item, axis) == item.node = Null \/ (IF item.node = Null THEN TRUE ELSE LET text == item.v[FlexSideNames[axis]] IN text \in {N("auto"), N("stretch")} \/ FetchFind(text, <<37>>, 1) # 0)
\* Whether an item's content can give it its minimum size (§6.6), and that size without its content.
GridIsAuto(g, item, axis) ==
  item.node = Null \/ (IF item.node = Null THEN TRUE ELSE item.v[N("min-") \o FlexSideNames[axis]] = N("auto") /\ item.v[N("overflow-") \o <<119 + axis>>] \in {N("visible"), N("clip")} /\ GridIsOpen(item, axis))
GridFloor(g, item, edges, axis) ==
  LET extra == FlexExtra(edges)[axis] IN extra + FlexSpace(FlexMargins(edges, axis)) + (IF item.node = Null THEN 0 ELSE LayoutOr(IF axis = 1 THEN LayoutWide(g, item, N("min-width"), Absent, extra, Absent) ELSE LayoutSize(item.v, N("min-height"), Absent, extra), 0))
\* Which of its baselines an item aligns by on an axis, if any.
GridPrefers(box, item, axis) ==
  LET own == IF item.node = Null THEN N("auto") ELSE item.v[IF axis = 1 THEN N("justify-self") ELSE N("align-self")]
      words == WebSplit(IF own = N("auto") THEN box.v[IF axis = 1 THEN N("justify-items") ELSE N("align-items")] ELSE own, 1, 1, <<>>)
  IN IF words[Len(words)] # N("baseline") THEN "none" ELSE IF words[1] = N("last") THEN "last" ELSE "first"
\* Whether an item's percentage is of a track that is as large as its items, so that it can't align by its baseline (§10.3).
GridIsCyclic(item, axis, tracks, span) ==
  IF item.node = Null THEN FALSE ELSE FetchFind(item.v[FlexSideNames[axis]], <<37>>, 1) # 0 /\ \E i \in span.first..span.last : tracks[i].least.k # "fixed" \/ tracks[i].most.k # "fixed"
\* The side of its area that an item's baseline is held to on an axis, and how far its margin edge there is from that baseline, as [side, reach].
\* An item without a baseline on an axis has one made from its border box, laid out at the origin (CSS Align 3 §9.1).
GridLean(box, item, axis, given, edges, placed, size) ==
  LET prefers == IF FlexAuto(FlexMargins(edges, axis)) # 0 THEN "none" ELSE given
      mode == box.v[N("writing-mode")]
      own == IF ModeIsTurned(item) THEN item.space ELSE mode
      isReal == ModeIsCrossed(item) = (axis = 1)
      assumed == IF isReal THEN own ELSE IF axis = 2 THEN mode ELSE IF ModeIsTall(own) THEN N("horizontal-tb") ELSE IF item.v[N("direction")] = N("rtl") THEN N("vertical-rl") ELSE N("vertical-lr")
      way == ModeWay(assumed, mode)
      sign == IF axis = 1 THEN way.a ELSE way.b
      found == IF ~isReal THEN Absent ELSE IF axis = 2 THEN placed[prefers] ELSE IF "cross" \in DOMAIN placed THEN placed.cross[IF prefers = "first" THEN 1 ELSE 2] ELSE Absent
      isUnderLow == (sign = 1) = (assumed = N("vertical-lr"))
      at == IF found # Absent THEN found ELSE IF LayoutFont(box.v).up # "none" THEN size \div 2 ELSE IF isUnderLow THEN 0 ELSE size
      margins == FlexMargins(edges, axis)
  IN IF prefers = "none" THEN GridUpright ELSE IF (sign = 1) = (prefers = "first") THEN [side |-> "low", reach |-> margins[1] + at] ELSE [side |-> "high", reach |-> margins[2] + size - at]
GridUpright == [side |-> "none", reach |-> 0]
\* What items hold to share a baseline, by the side and the track that they are held to.
GridHeld(one, isBackward) == <<one.lean.side, IF (one.lean.side = "low") # isBackward THEN one.first ELSE one.last>>
\* The least and most outer heights of an item whose outer height is known. A crossed item can take the height of its longest word or that of
\* its one longest line.
GridLimits(g, item, edges, wide, outer, isOpenShare) ==
  LET around == FlexExtra(edges)[2] + FlexSpace(FlexMargins(edges, 2))
      isLined == ModeIsCrossed(item) /\ item.display # N("embedded") /\ (IF item.node = Null THEN TRUE ELSE item.v[N("height")] = N("auto") \/ (GridIsShare(item) /\ isOpenShare))
      lined == LayoutSpan(ModeInto(g, item), ModeInner(item))
      Bound(size) == FlexClamp(g, item, edges, 2, <<wide, Absent>>, size) + around
  IN IF isLined THEN <<Bound(lined[1]), Bound(lined[2])>> ELSE <<outer, outer>>
GridReaches(entries, isBackward) ==
  LET Step(acc, one) == LET key == GridHeld(one, isBackward) IN IF one.lean.side = "none" THEN acc ELSE (key :> IF key \in DOMAIN acc THEN LayoutMax(acc[key], one.lean.reach) ELSE one.lean.reach) @@ acc
  IN WebFold(Step, <<>>, entries)
\* What an item moves by to share the baseline of those held to the same side of its track.
GridShim(reaches, one, isBackward) == LET key == GridHeld(one, isBackward) IN IF one.lean.side = "none" THEN 0 ELSE IF key \in DOMAIN reaches THEN reaches[key] - one.lean.reach ELSE 0
GridShimmed(entries, isBackward) ==
  LET reaches == GridReaches(entries, isBackward)
      Moved(one) == LET by == GridShim(reaches, one, isBackward) IN [one EXCEPT !.least = @ + by, !.floor = @ + by, !.low = @ + by, !.high = @ + by]
  IN IF reaches = <<>> THEN entries ELSE [i \in DOMAIN entries |-> Moved(entries[i])] \o <<>>
GridContribution(g, item, axis, edges, low, high, lean) ==
  LET isAuto == GridIsAuto(g, item, axis)
      isOpen == GridIsOpen(item, axis) /\ item.display # N("embedded")
      floor == GridFloor(g, item, edges, axis)
  IN [least |-> IF isAuto \/ ~isOpen THEN low ELSE floor, floor |-> floor, isAuto |-> isAuto, low |-> low, high |-> high, lean |-> lean, isLoose |-> FALSE, isNested |-> FALSE]
GridSpans(placement, i, axis) == [first |-> placement.placed[i][axis][1] - placement.low[axis] + 1, last |-> placement.placed[i][axis][2] - placement.low[axis]]
\* The text of a size that an item's content has on an axis, for a value that its box-sizing applies to.
GridSizeText(item, edges, axis, size) == CssNumberText(LayoutNum(size + (IF item.v[N("box-sizing")] = N("border-box") THEN FlexExtra(edges)[axis] ELSE 0))) \o N("px")
\* An item whose lines cross the grid's takes the height of its rows before it has a width: what they're known to have, or else what an
\* earlier pass gave them (§11.1). The result is [g, item].
GridReady(g, box, item, plan, i, heights) ==
  LET span == GridSpans(plan.placement, i, 2)
      rows == plan.tracks[2]
      places == SubgridPlaces(box, 2)
      isKnown == places # Absent \/ heights # Absent \/ \A k \in span.first..span.last : rows[k].most.k = "fixed"
      Tall(k) == IF heights # Absent THEN heights[k] ELSE LayoutMax(rows[k].most.n, IF rows[k].least.k = "fixed" THEN rows[k].least.n ELSE 0)
      sizes == [k \in DOMAIN rows |-> IF k \in span.first..span.last THEN Tall(k) ELSE IF heights = Absent /\ rows[k].most.k # "fixed" THEN 0 ELSE Tall(k)] \o <<>>
      space == LayoutOr(plan.tall, LayoutSum(sizes) + GridGaps(rows, 1, Len(rows), plan.gaps[2]))
      tall == IF places # Absent THEN GridArea(places.starts, places.sizes, span)[2] ELSE GridArea(GridStarts(rows, sizes, space, plan.gaps[2], LayoutWord(box.v, N("align-content")), LayoutIsSafe(box.v, N("align-content"))), sizes, span)[2]
      edges == GridEdges(item, 0)
      settled == LayoutSettled(item, Absent, tall)
      room == [g EXCEPT !.across = tall]
      filled == FlexClamp(g, settled, edges, 2, <<Absent, tall>>, FlexCalced(settled, edges, 2, <<Absent, tall>>, LayoutMax(tall - FlexExtra(edges)[2] - FlexSpace(FlexMargins(edges, 2)), 0)))
      isFilled == IF item.display = N("embedded") THEN GridIsTold(box, item, edges, 2) ELSE GridIsStretched(box, item, edges, 2)
      inner == IF ~ModeIsCrossed(item) \/ item.display = N("embedded") THEN g ELSE room
  IN IF ~isKnown THEN [g |-> g, item |-> item] ELSE IF ~isFilled \/ item.node = Null THEN [g |-> inner, item |-> settled]
     ELSE [g |-> inner, item |-> [settled EXCEPT !.v = (N("height") :> GridSizeText(item, edges, 2, filled)) @@ LayoutUncalced(settled.v, {N("height")}) @@ @]]
GridIsShare(item) == FetchFind(item.v[N("height")], <<37>>, 1) # 0
GridIsScaled(item) == (item.display = N("embedded") \/ AspectOf(item) # Absent) /\ item.v[N("width")] = N("auto")
\* Whether some content of a box with a height gets a width from it, by a ratio or as its lines run down.
GridPasses(box) ==
  LET Reaches(kid) ==
        IF kid.k \notin {"block", "atom", "inline"} THEN FALSE ELSE IF kid.node = Null \/ kid.k = "inline" THEN GridPasses(kid) ELSE IF kid.flow = "positioned" THEN FALSE
        ELSE IF ModeIsCrossed(kid) THEN TRUE ELSE IF GridIsShare(kid) THEN GridIsScaled(kid) \/ GridPasses(kid) ELSE (IF box.k = "inline" THEN FALSE ELSE LayoutIsGrid(box) \/ LayoutIsFlex(box)) /\ kid.v[N("height")] = N("auto") /\ GridPasses(kid)
  IN \E i \in DOMAIN box.kids : Reaches(box.kids[i])
\* Whether an item's width follows the height of its rows: its lines cross the grid's, or that height gives it or its content a width.
GridFollows(box, item) ==
  LET inner == SubgridInner(item)
      edges == GridEdges(item, 0)
      isTold == IF item.display = N("embedded") THEN GridIsTold(box, item, edges, 2) ELSE GridIsStretched(box, item, edges, 2)
  IN ModeIsCrossed(item) \/ (IF item.node = Null THEN FALSE ELSE IF SubgridIs(item, 1) /\ LayoutIsGrid(inner) THEN \E kid \in Range(FlexKids(inner).items) : GridFollows(inner, kid) ELSE (isTold \/ GridIsShare(item)) /\ (GridIsScaled(item) \/ (item.display # N("embedded") /\ GridPasses(item))))
\* Whether some of a grid's tracks can have more than one size.
GridIsLoose(tracks) == \E i \in DOMAIN tracks : tracks[i].most.k # "fixed" \/ tracks[i].least.k # "fixed" \/ (IF tracks[i].most.k = tracks[i].least.k THEN tracks[i].least.n < tracks[i].most.n ELSE TRUE)
GridAcross(g, box, plan, heights) ==
  LET Of(i) ==
        LET rows == plan.tracks[2]
            space == LayoutOr(plan.tall, LayoutSum(heights) + GridGaps(rows, 1, Len(rows), plan.gaps[2]))
            known == [starts |-> GridStarts(rows, heights, space, plan.gaps[2], LayoutWord(box.v, N("align-content")), LayoutIsSafe(box.v, N("align-content"))), sizes |-> heights]
            told == IF heights = Absent \/ ~SubgridIsTied(plan.items[i], 2) THEN plan.items[i] ELSE SubgridTied(box, plan.items[i], plan.host, <<GridSpans(plan.placement, i, 1), GridSpans(plan.placement, i, 2)>>, <<Absent, known>>, <<Absent, Absent>>, TRUE)
            ready == GridReady(g, box, told, plan, i, heights)
            item == ready.item
            span == GridSpans(plan.placement, i, 1)
            edges == GridEdges(item, 0)
            outer == LayoutOuterSpan(ready.g, item)
            size == outer[2] - FlexSpace(FlexMargins(edges, 1))
            lean == IF GridPrefers(box, item, 1) = "none" \/ GridIsCyclic(item, 1, plan.tracks[1], span) THEN GridUpright
                    ELSE GridLean(box, item, 1, GridPrefers(box, item, 1), edges, LayoutPlace(ready.g, [item EXCEPT !.flow = "item"], 0, 0, size - FlexExtra(edges)[1], FlexAsked(g, item, edges, 2, <<Absent, Absent>>), <<>>, 0), size)
        IN IF SubgridIsTied(item, 1) THEN SubgridEntries(ready.g, item, 1, Absent) ELSE <<GridContribution(g, item, 1, edges, outer[1], outer[2], lean) @@ span>>
  IN ConcatMap(GridUpTo(Len(plan.items)), Of)
GridGap(box, axis, base) == LET shared == SubgridShared(box, axis) IN IF shared # Absent THEN shared.gap ELSE LayoutGap(box.v, IF axis = 1 THEN N("column-gap") ELSE N("row-gap"), base)
\* The placement of a grid's items, with the explicit lines of each axis.
GridPlan(g, box, items, w, h, own) ==
  LET gaps == <<GridGap(box, 1, w), GridGap(box, 2, h)>>
      areas == GridAreas(box)
      explicit == <<GridExplicit(g, box, 1, w, w, gaps[1], LAMBDA once : GridEach(once, gaps[1])), GridExplicit(g, box, 2, h, own, gaps[2], LAMBDA once : GridEach(once, gaps[2]))>>
      lines == <<GridLines(box, explicit[1], areas, 1), GridLines(box, explicit[2], areas, 2)>>
      Asked(item) == [axis \in 1..2 |-> SubgridBounded(SubgridShared(box, axis), GridPlaced(lines[axis], GridAskedOf(item, axis, N("start")), GridAskedOf(item, axis, N("end")), SubgridWide(item, axis)))] \o <<>>
      placement == SubgridPlacement(box, GridPlaceAll([i \in DOMAIN items |-> Asked(items[i])] \o <<>>, <<lines[1].count, lines[2].count>>, box.v[N("grid-auto-flow")]))
      tracks == <<GridTracks(box, explicit[1], 1, placement, w), GridTracks(box, explicit[2], 2, placement, h)>>
      host == [gaps |-> gaps, lows |-> placement.low, lines |-> lines, tracks |-> tracks, areas |-> areas.list]
      Spans(i) == <<GridSpans(placement, i, 1), GridSpans(placement, i, 2)>>
  IN [tall |-> h, gaps |-> gaps, explicit |-> explicit, lines |-> lines, placement |-> placement, tracks |-> tracks, host |-> host, items |-> [i \in DOMAIN items |-> SubgridTied(box, items[i], host, Spans(i), <<Absent, Absent>>, <<Absent, Absent>>, TRUE)] \o <<>>]
\* The width that a grid has for some needs of its items.
GridWhole(box, plan, across, mode) == LayoutSum(GridSized(plan.tracks[1], GridShimmed(across, box.v[N("direction")] = N("rtl")), 0, mode, plan.gaps[1], FALSE)) + GridGaps(plan.tracks[1], 1, Len(plan.tracks[1]), plan.gaps[1])
\* What the items need across, measured again with the rows that the first measure gave where a width follows them (§11.1).
GridSettled(g, box, plan, tall) ==
  LET begun == GridAcross(g, box, plan, Absent)
      isWaiting == GridIsLoose(plan.tracks[2]) /\ \E i \in DOMAIN plan.items : GridFollows(box, plan.items[i])
  IN IF isWaiting THEN GridAcross(g, box, plan, LayoutGrid(g, box, 0, 0, GridWhole(box, plan, begun, "max"), tall, <<>>).grid.sizes[2]) ELSE begun
\* The least and most widths of a grid's content.
GridSpan(g, box) ==
  LET items == FlexKids(box).items
      sides == FlexExtra(LayoutEdges(box.v, 0))[2]
      asked == LayoutSize(box.v, N("height"), Absent, sides)
      tall == IF asked = Absent THEN Absent ELSE LayoutClamp(box.v, asked, N("height"), Absent, sides)
      plan == GridPlan(g, box, items, Absent, tall, tall)
      settled == GridSettled(g, box, plan, tall)
      least == GridWhole(box, plan, settled, "min")
  IN IF LayoutIsLanes(box) THEN LanesSpan(g, box, tall) ELSE <<least, LayoutMax(least, GridWhole(box, plan, settled, "max"))>>
\* The extent of an item's area on an axis, as its offset and size.
GridArea(starts, sizes, span) == <<starts[span.first], LayoutMax(starts[span.last] + sizes[span.last] - starts[span.first], 0)>>
\* The height of the rows that an item spans, or Absent unless each has one size whatever its items are.
GridSetRow(plan, span) ==
  LET rows == plan.tracks[2]
      isSet == \A k \in span.first..span.last : rows[k].least.k = "fixed" /\ rows[k].most.k = "fixed" /\ (IF rows[k].least.k = "fixed" /\ rows[k].most.k = "fixed" THEN rows[k].least.n >= rows[k].most.n ELSE FALSE)
  IN IF ~isSet THEN Absent ELSE LayoutSum([k \in 1..(span.last - span.first + 1) |-> LET one == rows[span.first + k - 1] IN LayoutMax(one.least.n, one.most.n)] \o <<>>) + GridGaps(rows, span.first, span.last, plan.gaps[2])
GridWide(g, box, item, edges, width) == GridWideIn(g, box, item, edges, width, GridIsStretched(box, item, edges, 1))
GridWideIn(g, box, item, edges, width, isStretched) ==
  LET free == LayoutMax(width - FlexExtra(edges)[1] - FlexSpace(FlexMargins(edges, 1)), 0)
      asked == FlexAsked(g, item, edges, 1, <<width, Absent>>)
      isTold == GridAlign(box, item, 1).word = N("stretch") /\ isStretched
      span == LayoutSpan(g, item)
      size == CASE item.display = N("embedded") -> LayoutEmbeddedSize(g, item, edges, width, Absent).w [] asked # Absent /\ ~isTold -> asked
                [] OTHER -> FlexCalced(item, edges, 1, <<width, Absent>>, IF isStretched THEN free ELSE LayoutMin(LayoutMax(span[1], free), span[2]))
  IN IF item.display = N("embedded") THEN size ELSE FlexClamp(g, item, edges, 1, <<width, Absent>>, size)
\* The word that distributes columns, from the start of the inline axis.
GridAcrossWord(box) ==
  LET word == LayoutWord(box.v, N("justify-content"))
      isRight == box.v[N("direction")] = N("rtl")
  IN CASE word = N("left") -> IF isRight THEN N("end") ELSE N("start") [] word = N("right") -> IF isRight THEN N("start") ELSE N("end") [] word = N("flow-end") -> N("end") [] OTHER -> word
\* The sizes of a grid's tracks in its content box, and what its items need. Earlier heights of its rows are for items that cross its lines.
GridLaid(g, box, given, w, h, own, tried) ==
  LET plan == GridPlan(g, box, given, w, h, own)
      places == <<SubgridPlaces(box, 1), SubgridPlaces(box, 2)>>
      Word(axis) == LayoutWord(box.v, IF axis = 1 THEN N("justify-content") ELSE N("align-content"))
      IsStretched(axis) == Word(axis) \in {N("normal"), N("stretch")}
      isRight == box.v[N("direction")] = N("rtl")
      across == GridAcross(g, box, plan, tried)
      widths == IF places[1] # Absent THEN places[1].sizes ELSE GridSized(plan.tracks[1], GridShimmed(across, isRight), w, "definite", plan.gaps[1], IsStretched(1))
      lefts == IF places[1] # Absent THEN places[1].starts ELSE GridStarts(plan.tracks[1], widths, w, plan.gaps[1], GridAcrossWord(box), LayoutIsSafe(box.v, N("justify-content")))
      Spans(i) == <<GridSpans(plan.placement, i, 1), GridSpans(plan.placement, i, 2)>>
      items == [i \in DOMAIN given |-> SubgridTied(box, plan.items[i], plan.host, Spans(i), <<[starts |-> lefts, sizes |-> widths], Absent>>, <<Absent, Absent>>, TRUE)] \o <<>>
      \* A percentage of a row's height is automatic where it helps to size that row (CSS Sizing 3 §5.2.1).
      IsCyclic(i, row) == row = Absent /\ items[i].node # Null /\ GridIsShare(items[i])
      Measured(i) ==
        LET area == GridArea(lefts, widths, GridSpans(plan.placement, i, 1))
            row == IF places[2] # Absent THEN GridArea(places[2].starts, places[2].sizes, GridSpans(plan.placement, i, 2))[2] ELSE GridSetRow(plan, GridSpans(plan.placement, i, 2))
            isPlain == ~ModeIsCrossed(items[i]) /\ items[i].display # N("embedded") /\ (IF items[i].node = Null THEN TRUE ELSE AspectOf(items[i]) = Absent)
            ready == IF isPlain THEN [g |-> g, item |-> items[i]] ELSE GridReady(g, box, items[i], plan, i, tried)
            settled == LayoutSettled(ready.item, area[2], row)
            edges == GridEdges(settled, area[2])
            item == GridTold(box, settled, edges, <<area[2], row>>, <<area[2], row>>)
            wide == GridWide(ready.g, box, item, edges, area[2])
            free == IF (ModeIsCrossed(item) \/ item.display = N("embedded")) /\ ~IsCyclic(i, row) THEN item ELSE LayoutSettled(items[i], area[2], row)
            asked == FlexAsked(ready.g, free, edges, 2, <<area[2], row>>)
            tall == FlexClamp(ready.g, free, edges, 2, <<area[2], row>>, IF asked # Absent THEN asked ELSE FlexTall(ready.g, free, edges, wide, <<area[2], row>>))
            placed == LayoutPlace(ready.g, [item EXCEPT !.flow = "item"], 0, 0, wide, tall, <<>>, area[2])
            Lean(axis, size) == IF GridPrefers(box, item, axis) = "none" \/ GridIsCyclic(items[i], axis, plan.tracks[axis], GridSpans(plan.placement, i, axis)) THEN GridUpright ELSE GridLean(box, item, axis, GridPrefers(box, item, axis), edges, placed, size)
        IN [edges |-> edges, area |-> area, w |-> wide, h |-> tall, leans |-> <<Lean(1, wide + FlexExtra(edges)[1]), Lean(2, tall + FlexExtra(edges)[2])>>]
      measured == [i \in DOMAIN items |-> Measured(i)] \o <<>>
      Down(i) ==
        LET one == measured[i]
            outer == one.h + FlexExtra(one.edges)[2] + FlexSpace(FlexMargins(one.edges, 2))
            limits == GridLimits(g, items[i], one.edges, one.area[2], outer, GridSetRow(plan, GridSpans(plan.placement, i, 2)) = Absent)
        IN IF SubgridIsTied(items[i], 2) THEN SubgridEntries(g, items[i], 2, one.w)
           ELSE <<GridContribution(g, items[i], 2, one.edges, limits[1], limits[2], one.leans[2]) @@ GridSpans(plan.placement, i, 2)>>
      down == ConcatMap(GridUpTo(Len(items)), Down)
      Leans(axis) == [i \in DOMAIN items |-> GridSpans(plan.placement, i, axis) @@ [lean |-> measured[i].leans[axis]]] \o <<>>
      Reaches(axis) == LET shared == SubgridShared(box, axis) IN IF shared # Absent /\ (IF shared = Absent THEN FALSE ELSE shared.reaches # Absent) THEN shared.reaches ELSE IF axis = 2 THEN GridReaches(down, FALSE) ELSE GridReaches(Leans(1) \o SelectSeq(across, LAMBDA one : one.isNested), isRight)
      reaches == <<Reaches(1), Reaches(2)>>
      Shims(axis) == LET leans == Leans(axis) IN [i \in DOMAIN items |-> GridShim(reaches[axis], leans[i], axis = 1 /\ isRight)] \o <<>>
      heights == IF places[2] # Absent THEN places[2].sizes ELSE GridSized(plan.tracks[2], GridShimmed(down, FALSE), LayoutOr(h, 0), IF h = Absent THEN "max" ELSE "definite", plan.gaps[2], IsStretched(2))
  IN [plan |-> plan, widths |-> widths, lefts |-> lefts, measured |-> measured, shims |-> <<Shims(1), Shims(2)>>, reaches |-> reaches, down |-> down, items |-> items, heights |-> heights, whole |-> LayoutSum(heights) + GridGaps(plan.tracks[2], 1, Len(heights), plan.gaps[2])]
\* Lays a grid's content out in its content box. A height that depends on its rows settles the percentages in them afterwards (§7.2.1).
LayoutGrid(strips, box, x, y, w, given, floats) ==
  LET g == LayoutTabled(StripFree(strips))
      kids == FlexKids(box)
      items == kids.items
      sides == FlexExtra(LayoutEdges(box.v, 0))[2]
      isFollowed == \E i \in DOMAIN items : GridFollows(box, items[i])
      isLanes == LayoutIsLanes(box)
      Tried(h) == IF isLanes THEN LanesLaid(g, box, items, w, h, given) ELSE LET one == GridLaid(g, box, items, w, h, given, Absent) IN IF isFollowed /\ GridIsLoose(one.plan.tracks[2]) THEN GridLaid(g, box, items, w, h, given, one.heights) ELSE one
      first == Tried(given)
      settled == LayoutClamp(box.v, first.whole, N("height"), Absent, sides)
      IsShare(name) == FetchFind(box.v[name], <<37>>, 1) # 0
      \* Factors that add up to less than one take a share of the size that they gave the grid (§12).
      isPartial == LET open == SelectSeq(first.plan.tracks[2], LAMBDA track : track.most.k = "flex") IN open # <<>> /\ NumLess(WebFold(LAMBDA acc, track : NumAdd(acc, track.most.n), PosZero, open), OneNum)
      isAgain == given = Absent /\ (settled # first.whole \/ isPartial \/ IsShare(N("row-gap")) \/ IsShare(N("grid-template-rows")) \/ IsShare(N("grid-auto-rows")))
      done == IF isAgain THEN Tried(settled) ELSE first
      h == IF given = Absent THEN settled ELSE given
      plan == done.plan
      isRight == box.v[N("direction")] = N("rtl")
      places == SubgridPlaces(box, 2)
      tops == IF places # Absent THEN places.starts ELSE GridStarts(plan.tracks[2], done.heights, h, plan.gaps[2], LET word == LayoutWord(box.v, N("align-content")) IN IF word = N("flow-end") THEN N("end") ELSE word, LayoutIsSafe(box.v, N("align-content")))
      Tied(i) == SubgridTied(box, plan.items[i], plan.host, <<GridSpans(plan.placement, i, 1), GridSpans(plan.placement, i, 2)>>, <<[starts |-> done.lefts, sizes |-> done.widths], [starts |-> tops, sizes |-> done.heights]>>, done.reaches, TRUE)
      tied == IF isLanes THEN done.items ELSE [i \in DOMAIN items |-> Tied(i)] \o <<>>
      isPaged == strips.strip # Absent /\ items # <<>>
      isStacked == isLanes /\ LanesAxis(box) = 1
      Settled(shifts, acc, i) ==
        LET one == done.measured[i]
            shift == IF shifts = <<>> THEN [by |-> 0, grow |-> 0] ELSE shifts[i]
            rows == IF isStacked THEN <<tops[1] + one.at, one.deep>> ELSE GridArea(tops, done.heights, GridSpans(plan.placement, i, 2))
            \* The containing block of an item in grid lanes is the container's content box on the stacking axis (Grid 3 §4.4.1).
            hold == IF ~isLanes THEN <<one.area[2], rows[2]>> ELSE IF isStacked THEN <<one.area[2], given>> ELSE <<w, rows[2]>>
            item == LayoutSettled(tied[i], hold[1], hold[2])
            areas == <<one.area, rows>>
            room == <<one.area[2], rows[2]>>
            edges == one.edges
            own == FlexExtra(edges)
            isTall == GridIsStretched(box, item, edges, 2)
            asked == FlexAsked(g, item, edges, 2, hold)
            isCapped == IF item.node = Null THEN FALSE ELSE FetchFind(items[i].v[N("min-height")] \o items[i].v[N("max-height")], <<37>>, 1) # 0
            free == LayoutMax(rows[2] - own[2] - FlexSpace(FlexMargins(edges, 2)), 0)
            reached == IF ~isTall \/ item.node = Null \/ ModeIsCrossed(item) THEN item ELSE [item EXCEPT !.v = (N("height") :> GridSizeText(item, edges, 2, free)) @@ LayoutUncalced(item.v, {N("height")}) @@ @]
            size == IF item.display = N("embedded") THEN LET used == LayoutEmbeddedSize(g, GridTold(box, item, edges, hold, room), edges, hold[1], hold[2]) IN <<used.w, used.h>>
                    ELSE <<IF isLanes /\ ~isStacked /\ GridIsStretched(box, item, edges, 1) THEN FlexClamp(g, item, edges, 1, hold, FlexCalced(item, edges, 1, hold, LayoutMax(one.area[2] - own[1] - FlexSpace(FlexMargins(edges, 1)), 0))) ELSE IF ~isLanes /\ GridFollows(box, tied[i]) THEN GridWide(IF ModeIsCrossed(item) THEN [g EXCEPT !.across = rows[2]] ELSE g, box, reached, edges, one.area[2]) ELSE one.w,
                           IF isTall THEN FlexClamp(g, item, edges, 2, hold, FlexCalced(item, edges, 2, hold, free)) ELSE IF asked # Absent THEN FlexClamp(g, item, edges, 2, hold, asked) ELSE IF isCapped THEN FlexClamp(g, item, edges, 2, hold, one.h) ELSE one.h>>
            Offset(axis) ==
              LET margins == FlexMargins(edges, axis)
                  spare == room[axis] - size[axis] - own[axis] - FlexSpace(margins)
                  align == GridAlign(box, item, axis)
                  isMirrored == axis = 1 /\ isRight
                  start == IF isMirrored THEN spare ELSE 0
              IN CASE FlexAuto(margins) = 2 -> IF spare > 0 THEN spare \div 2 ELSE start [] FlexAuto(margins) = 1 -> IF spare < 0 THEN start ELSE IF margins[1] = Absent THEN spare ELSE 0
                   [] spare < 0 /\ align.isSafe -> start [] one.leans[axis].side = "none" /\ align.word = N("center") -> spare \div 2 [] one.leans[axis].side = "none" /\ align.word = N("end") -> spare - start
                   [] one.leans[axis].side = "low" -> done.shims[axis][i] [] one.leans[axis].side = "high" -> spare - done.shims[axis][i] [] align.word = N("last") -> spare [] OTHER -> start
            offsets == <<Offset(1), Offset(2)>>
            Margins(axis) ==
              LET margins == FlexMargins(edges, axis)
                  spare == room[axis] - size[axis] - own[axis] - FlexSpace(margins)
              IN CASE FlexAuto(margins) = 0 -> margins [] margins[1] # Absent -> <<margins[1], LayoutMax(spare, 0)>> [] OTHER -> <<offsets[axis], LayoutOr(margins[2], spare - offsets[axis])>>
            areaLeft == IF isRight THEN w - areas[1][1] - areas[1][2] ELSE areas[1][1]
            left == x + areaLeft + LayoutOr(edges.margin[4], 0) + offsets[1]
            top == y + rows[1] + LayoutOr(edges.margin[1], 0) + offsets[2] + shift.by
            \* Percentages of a height that comes from the content are automatic.
            isLoose == IF item.node = Null \/ isTall THEN FALSE ELSE item.v[N("height")] \in {N("auto"), N("min-content"), N("max-content"), N("fit-content")} /\ AspectOf(item) = Absent
            placed == LayoutPlace(IF shifts = <<>> THEN g ELSE strips, (IF isLoose THEN [isLoose |-> TRUE] ELSE <<>>) @@ [item EXCEPT !.flow = "item"], left, top, size[1], size[2] + shift.grow, <<>>, hold[1])
            moved == LayoutMoved(item, placed, hold[1], hold[2])
            sidesAcross == Margins(1)
            sidesDown == Margins(2)
            spot == plan.placement.placed[i]
        IN [frags |-> acc.frags \o LayoutMargined(moved.frags, <<sidesDown[1], sidesAcross[2], sidesDown[2], sidesAcross[1]>>), pending |-> acc.pending \o moved.pending,
            spots |-> IF ~isPaged /\ ~(isLanes /\ GapsShow(box)) THEN acc.spots ELSE Append(acc.spots, [box |-> item, wide |-> own[1], x |-> left, y |-> top, w |-> size[1], h |-> size[2], extra |-> own[2], above |-> LayoutOr(sidesDown[1], 0), isAuto |-> (IF item.node = Null THEN TRUE ELSE asked = Absent \/ item.v[N("height")] = N("auto")) /\ item.display # N("embedded"), room |-> hold[1], isWhole |-> isTall, from |-> spot[2][1], to |-> spot[2][2] - 1]),
            marks |-> Append(acc.marks, [group |-> CASE one.leans[2].side = "low" -> "first" [] one.leans[2].side = "high" -> "last" [] OTHER -> "none", first |-> placed.first, last |-> placed.last, bottom |-> ModeUnder(box, top, placed.bottom), from |-> spot[2][1], to |-> spot[2][2] - 1, col |-> spot[1][1], isEnd |-> IF isLanes THEN <<one.isFirst, one.isLast>> ELSE <<FALSE, FALSE>>])]
      Put(shifts) == WebFold(LAMBDA acc, i : Settled(shifts, acc, i), [frags |-> <<>>, pending |-> <<>>, marks |-> <<>>, spots |-> <<>>], GridUpTo(Len(items)))
      whole == Put(<<>>)
      \* In a strip the rows break one after the other. An item of more than one row is as tall as they get.
      Begins(row) == SelectSeq(GridUpTo(Len(items)), LAMBDA i : whole.spots[i].from - plan.placement.low[2] + 1 = row /\ whole.spots[i].to = whole.spots[i].from)
      \* Each track of stacked grid lanes breaks by itself (Grid 3 §7.1).
      order == SortSeq(GridUpTo(Len(items)), LAMBDA one, other : done.measured[one].at < done.measured[other].at \/ (done.measured[one].at = done.measured[other].at /\ one < other))
      Lanes(i) == LET span == plan.placement.placed[i][1] IN span[1]..(span[2] - 1)
      Under(k) == SelectSeq(GridUpTo(k - 1), LAMBDA one : \E lane \in Lanes(order[k]) \cap Lanes(order[one]) : ~\E other \in (one + 1)..(k - 1) : lane \in Lanes(order[other]))
      Low(i) == LET spot == whole.spots[i] IN spot.y + spot.h + spot.extra + LayoutOr(done.measured[i].edges.margin[3], 0) + LayoutGap(box.v, N("row-gap"), given)
      Laned(k) == LET i == order[k]
                      above == LayoutOr(done.measured[i].edges.margin[1], 0)
                  IN [top |-> whole.spots[i].y - above, above |-> above, gap |-> LayoutGap(box.v, N("row-gap"), given), items |-> <<whole.spots[i]>>, prior |-> Under(k), low |-> Low(i)]
      laned == [k \in DOMAIN order |-> Laned(k)] \o <<>>
      paged == StripPaged(strips, IF isStacked THEN laned ELSE StripChained([row \in DOMAIN tops |-> LET own == Begins(row) IN [top |-> y + tops[row], above |-> 0, gap |-> IF row = 1 THEN 0 ELSE tops[row] - tops[row - 1] - done.heights[row - 1], items |-> [k \in DOMAIN own |-> whole.spots[own[k]]] \o <<>>]] \o <<>>), y)
      lanes == IF isStacked THEN [i \in DOMAIN items |-> paged.rows[CHOOSE k \in DOMAIN order : order[k] = i]] \o <<>> ELSE <<>>
      Shifted(i) ==
        LET spot == whole.spots[i]
            row == paged.rows[spot.from - plan.placement.low[2] + 1]
            last == paged.rows[spot.to - plan.placement.low[2] + 1]
            k == Cardinality({other \in 1..i : whole.spots[other].from = spot.from /\ whole.spots[other].to = spot.from})
        IN IF isStacked THEN [by |-> lanes[i].by, grow |-> lanes[i].grow] ELSE [by |-> row.by + (IF spot.from = spot.to THEN row.lifts[k] ELSE 0), grow |-> IF spot.isWhole THEN last.by + last.grow - row.by ELSE IF spot.from = spot.to THEN row.grows[k] ELSE 0]
      grown == IF ~isPaged \/ given # Absent THEN 0 ELSE IF ~isStacked THEN paged.by
               ELSE LayoutMax(WebFold(LAMBDA most, i : LET spot == whole.spots[i] IN LayoutMax(most, spot.y + spot.h + spot.extra + LayoutOr(done.measured[i].edges.margin[3], 0) + lanes[i].by + lanes[i].grow), y + h, GridUpTo(Len(items))) - y - h, 0)
      put == IF isPaged THEN Put([i \in DOMAIN items |-> Shifted(i)] \o <<>>) ELSE whole
      \* The baselines come from the items of the first and last rows that have any, by column (§10.6).
      Based(own) ==
        LET side == IF own = "first" THEN "from" ELSE "to"
            row == IF own = "first" THEN WebFold(LAMBDA acc, one : LayoutMin(acc, one.from), put.marks[1].from, put.marks) ELSE WebFold(LAMBDA acc, one : LayoutMax(acc, one.to), put.marks[1].to, put.marks)
            \* An item shares its first baseline with those of the row that it starts in, and its last one with those of the row that it ends in.
            Kept(one) == IF (one.group = "first" /\ one.from # row) \/ (one.group = "last" /\ one.to # row) THEN [one EXCEPT !.group = "none"] ELSE one
            Insert(acc, one) == LET k == Cardinality({i \in DOMAIN acc : acc[i].col <= one.col}) IN SubSeq(acc, 1, k) \o <<Kept(one)>> \o SubSeq(acc, k + 1, Len(acc))
            \* Columns of grid lanes have the highest first baseline of the first items, and the lowest last one of the last items (Grid 3 §6.5).
            ends == SelectSeq(put.marks, LAMBDA one : one.isEnd[IF own = "first" THEN 1 ELSE 2])
            based == SelectSeq(ends, LAMBDA one : one[own] # Absent)
            lined == IF based = <<>> THEN ends ELSE based
            Line(one) == LayoutOr(one[own], one.bottom)
        IN IF put.marks = <<>> THEN Absent ELSE IF isLanes /\ LanesAxis(box) = 1 THEN WebFold(LAMBDA acc, one : IF own = "first" THEN LayoutMin(acc, Line(one)) ELSE LayoutMax(acc, Line(one)), Line(lined[1]), lined) ELSE FlexBaseline(WebFold(Insert, <<>>, SelectSeq(put.marks, LAMBDA one : one[side] = row)), own)
      Wait(kid) == [box |-> kid, x |-> x, y |-> y, right |-> x + w, isRight |-> FALSE, within |-> Null,
                    rect |-> [w |-> w, h |-> h, node |-> box.node, aligns |-> <<LayoutToward(box, kid, 1), LayoutToward(box, kid, 2)>>]]
      waits == [i \in DOMAIN kids.loose |-> Wait([kids.loose[i] EXCEPT !.flow = "positioned"])] \o <<>>
      \* The tracks and the items' areas as the breaks leave them.
      Down(row) == IF isPaged /\ ~isStacked THEN <<y + tops[row] + paged.rows[row].by, y + tops[row] + done.heights[row] + paged.rows[row].by + paged.rows[row].grow>> ELSE <<y + tops[row], y + tops[row] + done.heights[row]>>
      Acrosswise(i) == LET left == IF isRight THEN w - done.lefts[i] - done.widths[i] ELSE done.lefts[i] IN <<x + left, x + left + done.widths[i]>>
      Kept(axis, Of(_)) == LET own == SelectSeq(GridUpTo(Len(plan.tracks[axis])), LAMBDA i : ~plan.tracks[axis][i].isGone) IN [i \in DOMAIN own |-> Of(own[i])] \o <<>>
      Area(i) == LET across == GridSpans(plan.placement, i, 1) down == GridSpans(plan.placement, i, 2) ends == <<Acrosswise(across.first), Acrosswise(across.last)>>
                 IN GapsItem(1, <<LayoutMin(ends[1][1], ends[2][1]), LayoutMax(ends[1][2], ends[2][2])>>, <<Down(down.first)[1], Down(down.last)[2]>>)
      \* The items of grid lanes with their margins, and the gutters before them.
      laneAxis == LanesAxis(box)
      laneRoom == LayoutGap(box.v, IF laneAxis = 1 THEN N("row-gap") ELSE N("column-gap"), IF laneAxis = 1 THEN given ELSE w)
      LaneBy(i) == IF isPaged /\ isStacked THEN lanes[i] ELSE [by |-> 0, grow |-> 0]
      laneTracks == [i \in DOMAIN plan.tracks[laneAxis] |-> IF laneAxis = 1 THEN Acrosswise(i) ELSE Down(i)] \o <<>>
      LaneArea(i) ==
        LET one == whole.spots[i]
            margin == [side \in 1..4 |-> LayoutOr(done.measured[i].edges.margin[side], 0)]
            span == GridSpans(plan.placement, i, laneAxis)
            \* An item occupies the tracks that its box is in.
            seen == IF laneAxis = 1 THEN <<one.x - margin[4], one.x + one.w + one.wide + margin[2]>> ELSE <<one.y - margin[1], one.y + one.h + one.extra + margin[3]>>
            held == SelectSeq([k \in 1..(span.last - span.first + 1) |-> laneTracks[span.first + k - 1]] \o <<>>, LAMBDA track : track[1] < seen[2] /\ track[2] > seen[1])
            ends == IF held = <<>> THEN <<laneTracks[span.first], laneTracks[span.last]>> ELSE <<held[1], held[Len(held)]>>
        IN GapsItem(laneAxis, <<LayoutMin(ends[1][1], ends[2][1]), LayoutMax(ends[1][2], ends[2][2])>>,
                    IF laneAxis = 1 THEN <<one.y - margin[1] + LaneBy(i).by, one.y + one.h + one.extra + margin[3] + LaneBy(i).by + LaneBy(i).grow>> ELSE <<one.x - margin[4], one.x + one.w + one.wide + margin[2]>>)
      LaneGutter(i) ==
        LET span == GridSpans(plan.placement, i, laneAxis)
            at == done.measured[i].at
            low == IF laneAxis = 1 THEN y + tops[1] + at - laneRoom + LaneBy(i).by ELSE IF isRight THEN x + w - done.lefts[1] - at ELSE x + done.lefts[1] + at - laneRoom
        IN [first |-> span.first, last |-> span.last, low |-> low, high |-> low + laneRoom]
      \* A distribution of the content moves the range, and the gutters go with it.
      isMoved == LayoutWord(box.v, IF laneAxis = 1 THEN N("align-content") ELSE N("justify-content")) \notin {N("normal"), N("stretch")}
      laneRange == IF isMoved THEN IF laneAxis = 1 THEN <<Down(1)[1], Down(1)[2] + (IF isPaged THEN grown ELSE 0)>> ELSE Acrosswise(1) ELSE IF laneAxis = 1 THEN <<y, LayoutMax(y + h, Down(1)[2]) + (IF isPaged THEN grown ELSE 0)>> ELSE <<LayoutMin(x, Acrosswise(1)[1]), LayoutMax(x + w, Acrosswise(1)[2])>>
      areas == [i \in DOMAIN items |-> IF isLanes THEN LaneArea(i) ELSE Area(i)] \o <<>>
      laneOrder == SortSeq(GridUpTo(Len(items)), LAMBDA one, other : done.measured[one].at < done.measured[other].at \/ (done.measured[one].at = done.measured[other].at /\ one < other))
      decor == IF ~GapsShow(box) THEN <<>> ELSE IF isLanes THEN [decor |-> GapsKept(strips.strip, GapsOfLanes(box, laneAxis, IF laneAxis = 1 THEN Kept(1, Acrosswise) ELSE Kept(2, Down), laneTracks, laneRange, [i \in DOMAIN laneOrder |-> LaneGutter(laneOrder[i])] \o <<>>, laneRoom, areas))] ELSE [decor |-> GapsKept(strips.strip, GapsOfGrid(box, <<Kept(1, Acrosswise), Kept(2, Down)>>, areas))]
      grid == [items |-> [i \in DOMAIN items |-> items[i].node] \o <<>>, firsts |-> [i \in DOMAIN items |-> [axis \in 1..2 |-> IF isLanes /\ axis # laneAxis THEN done.measured[i].at ELSE plan.placement.placed[i][axis][1]]] \o <<>>, x |-> x, y |-> y, w |-> w, isRight |-> isRight, low |-> plan.placement.low, lines |-> plan.lines, names |-> <<plan.explicit[1].names, plan.explicit[2].names>>, starts |-> <<done.lefts, tops>>, sizes |-> <<done.widths, done.heights>>, isListed |-> IF isLanes THEN <<LanesAxis(box) = 1, LanesAxis(box) = 2>> ELSE <<TRUE, TRUE>>, isShared |-> <<SubgridShared(box, 1) # Absent, SubgridShared(box, 2) # Absent>>]
  IN LayoutDone(put.frags \o (IF isPaged THEN paged.cuts ELSE <<>>), put.pending \o waits, floats, y + h + grown, LayoutNoMargin, Based("first"), Based("last")) @@ [grid |-> grid] @@ decor @@ (IF isPaged THEN [early |-> paged.early, asks |-> paged.asks] ELSE <<>>)
\* The bounds of a scrolling grid's padding box with its tracks, and its padding around them (§5.3).
GridReach(grid, bounds, padding) ==
  LET Ends(axis) == LET count == Len(grid.sizes[axis]) IN IF count = 0 THEN <<0, 0>> ELSE <<grid.starts[axis][1], grid.starts[axis][count] + grid.sizes[axis][count]>>
      across == IF grid.isRight THEN <<grid.w - Ends(1)[2], grid.w - Ends(1)[1]>> ELSE Ends(1)
      down == Ends(2)
  IN <<LayoutMin(bounds[1], grid.x + across[1] - padding[4]), LayoutMin(bounds[2], grid.y + down[1] - padding[1]), LayoutMax(bounds[3], grid.x + across[2] + padding[2]), LayoutMax(bounds[4], grid.y + down[2] + padding[3])>>
\* The containing block that a grid gives a positioned box, as [x, y, w, h] in its padding box (§9.1).
GridHolds(grid, item, x, y, w, h) ==
  LET Ends(axis) ==
        LET lines == grid.lines[axis]
            first == GridAskedOf(item, axis, N("start"))
            last == GridAskedOf(item, axis, N("end"))
            both == GridPlaced(lines, first, last, 1)
            count == Len(grid.sizes[axis])
            Track(line) == line - grid.low[axis] + 1
            isSet == both[1] # Absent
            from == IF first.k = "auto" \/ ~isSet THEN Absent ELSE IF Track(both[1]) \in 1..(count + 1) THEN Track(both[1]) ELSE Absent
            to == IF last.k = "auto" \/ ~isSet THEN Absent ELSE IF Track(both[2]) \in 1..(count + 1) THEN Track(both[2]) ELSE Absent
            Start(i) == IF i > count THEN grid.starts[axis][count] + grid.sizes[axis][count] ELSE grid.starts[axis][i]
            End(i) == IF i = 1 THEN grid.starts[axis][1] ELSE grid.starts[axis][i - 1] + grid.sizes[axis][i - 1]
        IN IF count = 0 THEN <<IF from = Absent THEN Absent ELSE 0, IF to = Absent THEN Absent ELSE 0>> ELSE <<IF from = Absent THEN Absent ELSE Start(from), IF to = Absent THEN Absent ELSE End(to)>>
      across == Ends(1)
      down == Ends(2)
      ends == IF grid.isRight THEN <<IF across[2] = Absent THEN Absent ELSE grid.w - across[2], IF across[1] = Absent THEN Absent ELSE grid.w - across[1]>> ELSE across
      left == IF ends[1] = Absent THEN x ELSE grid.x + ends[1]
      right == IF ends[2] = Absent THEN x + w ELSE grid.x + ends[2]
      top == IF down[1] = Absent THEN y ELSE grid.y + down[1]
      bottom == IF down[2] = Absent THEN y + h ELSE grid.y + down[2]
  IN IF item.node = Null THEN [x |-> x, y |-> y, w |-> w, h |-> h] ELSE [x |-> left, y |-> top, w |-> LayoutMax(right - left, 0), h |-> LayoutMax(bottom - top, 0)]
\* The resolved value of a track listing (§7.2.6).
GridListed(grid, axis, zoom) ==
  LET sizes == grid.sizes[axis]
      low == grid.low[axis]
      names == grid.names[axis]
      Names(line) == IF line \notin DOMAIN names THEN <<>> ELSE IF names[line] = <<>> THEN <<>> ELSE <<<<91>> \o SvgJoin([i \in DOMAIN names[line] |-> CssIdentText(names[line][i])], <<32>>) \o <<93>>>>
      Pixels(size) == CssNumberText(IF zoom = OneNum THEN LayoutNum(size) ELSE NumDiv(LayoutNum(size), zoom)) \o N("px")
      parts == ConcatMap(GridUpTo(Len(sizes)), LAMBDA i : Names(low + i - 1) \o <<Pixels(sizes[i])>>) \o Names(low + Len(sizes))
      Lined(line) == LET own == Names(line) IN IF own = <<>> THEN <<91, 93>> ELSE own[1]
  IN IF grid.isShared[axis] THEN SvgJoin(<<N("subgrid")>> \o ([line \in 1..(Len(sizes) + 1) |-> Lined(line)] \o <<>>), <<32>>) ELSE IF sizes = <<>> THEN N("none") ELSE SvgJoin(parts, <<32>>)
