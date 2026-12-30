
\* Ruby (CSS Ruby 1). An internal ruby box is one of the kind ruby, which only a ruby container lays out. A container is an inline box, whose
\* bases with their annotations are atoms with columns: each is [base, notes, gap], a base or Absent, an annotation or Absent for each level,
\* and the room of a space between bases. An atom's levels are [v, node, isUnder, span]: a span is an annotation of all its columns, or Absent.
RubyBases == {N("ruby-base"), N("ruby-base-container")}
RubyNotes == {N("ruby-text"), N("ruby-text-container")}
RubyInner == RubyBases \cup RubyNotes
RubyIsPart(box) == box.k = "ruby"
RubyIsNamed(box, names) == IF RubyIsPart(box) THEN box.display \in names ELSE FALSE
RubyIsGroup(box) == "columns" \in DOMAIN box
RubyMade(display, v, kids) == [k |-> "ruby", node |-> Null, v |-> LayoutBare @@ v, kids |-> kids, flow |-> "flow", display |-> display]
\* The internal boxes that a box of some display type can hold.
RubyTaken(display) == CASE display = N("ruby") -> RubyInner [] display = N("ruby-base-container") -> {N("ruby-base")} [] display = N("ruby-text-container") -> {N("ruby-text")} [] OTHER -> {}
\* Wraps each run of internal boxes that have no proper parent in an anonymous container (§2.2).
RubyAdopted(kids, display, v) ==
  LET Close(run) == LET whole == IF run # <<>> /\ LayoutIsBlank(run[Len(run)]) THEN SubSeq(run, 1, Len(run) - 1) ELSE run IN
        IF run = <<>> THEN <<>> ELSE RubyKids(whole, LayoutBare @@ v) \o SubSeq(run, Len(whole) + 1, Len(run))
      isLost == [i \in DOMAIN kids |-> RubyIsPart(kids[i]) /\ ~RubyIsNamed(kids[i], RubyTaken(display))]
      done == WebFold(LAMBDA acc, i : IF isLost[i] \/ (acc.run # <<>> /\ LayoutIsBlank(kids[i])) THEN [acc EXCEPT !.run = Append(@, kids[i])] ELSE [out |-> acc.out \o Close(acc.run) \o <<kids[i]>>, run |-> <<>>],
                      [out |-> <<>>, run |-> <<>>], [i \in DOMAIN kids |-> i] \o <<>>)
  IN IF \E i \in DOMAIN kids : isLost[i] THEN done.out \o Close(done.run) ELSE kids
\* What a container or a level's box holds, with each run of other content in an anonymous box: [t "base" "text" "bases" "texts" "gap" "rest" "space" or "loose", box, isBare], where a gap is a space between bases and a rest one between annotations.
RubyEntries(kids, bare, v) ==
  LET Close(run) == IF run = <<>> THEN <<>> ELSE <<[t |-> IF \A i \in DOMAIN run : LayoutIsVoid(run[i]) THEN "space" ELSE IF bare = N("ruby-base") THEN "base" ELSE "text", box |-> RubyMade(bare, v, run), isBare |-> TRUE]>>
      Type(kid) == CASE kid.display = N("ruby-base") -> "base" [] kid.display = N("ruby-text") -> "text" [] kid.display = N("ruby-base-container") -> "bases" [] OTHER -> "texts"
      done == WebFold(LAMBDA acc, kid : IF RubyIsPart(kid) THEN [out |-> acc.out \o Close(acc.run) \o <<[t |-> Type(kid), box |-> kid, isBare |-> FALSE]>>, run |-> <<>>] ELSE [acc EXCEPT !.run = Append(@, kid)], [out |-> <<>>, run |-> <<>>], kids)
      all == done.out \o Close(done.run)
      Before(i) == IF i = 1 THEN "none" ELSE all[i - 1].t
      After(i) == IF i = Len(all) THEN "none" ELSE all[i + 1].t
      isDropped == [i \in DOMAIN all |-> all[i].t = "space" /\ Len(all) > 1 /\ (Before(i) = "none" \/ After(i) \in {"none", "texts"} \/ (After(i) = "text" /\ Before(i) # "text"))]
  IN ConcatMap([i \in DOMAIN all |-> i] \o <<>>, LAMBDA i : IF all[i].t # "space" THEN <<all[i]>> ELSE IF ~isDropped[i] THEN <<[all[i] EXCEPT !.t = IF Before(i) = "base" /\ After(i) = "base" THEN "gap" ELSE IF Before(i) = "text" /\ After(i) = "text" THEN "rest" ELSE "space"]>> ELSE LET loose == SelectSeq(all[i].box.kids, LayoutIsLoose) IN IF loose = <<>> THEN <<>> ELSE <<[t |-> "loose", box |-> [all[i].box EXCEPT !.kids = loose], isBare |-> TRUE]>>)
RubyCells(box, bare) == SelectSeq(RubyEntries(box.kids, bare, box.v), LAMBDA one : one.t # "loose")
\* The segments of a container (§2.3.1): [bases, levels, holder], where a level is [v, node, cells], or [space] for what stays between them.
RubySegments(entries, v) ==
  LET none == [bases |-> <<>>, levels |-> <<>>, holder |-> Absent, last |-> "none"]
      Step(acc, one) ==
        LET now == acc.now
            isNew == now.levels # <<>> \/ now.holder # Absent
            begun == IF isNew THEN none ELSE now
            shut == IF isNew THEN Append(acc.out, now) ELSE acc.out
            Cell(kid) == [box |-> kid.box, isBare |-> kid.isBare, isSpace |-> kid.t \notin {"base", "text"}]
            cell == Cell(one)
        IN CASE one.t = "loose" -> [out |-> Append(IF now.last = "none" THEN acc.out ELSE Append(acc.out, now), [space |-> one.box.kids]), now |-> none]
             [] one.t \in {"base", "gap"} -> [out |-> shut, now |-> [begun EXCEPT !.bases = Append(@, cell), !.last = "base"]]
             [] one.t = "bases" -> [out |-> IF now.last = "none" THEN acc.out ELSE Append(acc.out, now),
                                    now |-> [none EXCEPT !.bases = [i \in DOMAIN RubyCells(one.box, N("ruby-base")) |-> Cell(RubyCells(one.box, N("ruby-base"))[i])] \o <<>>, !.holder = one.box, !.last = "bases"]]
             [] one.t \in {"text", "rest"} -> [acc EXCEPT !.now = IF now.last = "text" THEN [now EXCEPT !.levels[Len(now.levels)].cells = Append(@, cell)] ELSE [now EXCEPT !.levels = Append(@, [v |-> v, node |-> Null, cells |-> <<cell>>]), !.last = "text"]]
             [] one.t = "texts" -> [acc EXCEPT !.now = [now EXCEPT !.levels = Append(@, [v |-> one.box.v, node |-> one.box.node, cells |-> [i \in DOMAIN RubyCells(one.box, N("ruby-text")) |-> Cell(RubyCells(one.box, N("ruby-text"))[i])] \o <<>>]), !.last = "texts"]]
             [] OTHER -> [out |-> Append(IF now.last = "none" THEN acc.out ELSE Append(acc.out, now), [space |-> one.box.kids]), now |-> none]
      done == WebFold(Step, [out |-> <<>>, now |-> none], entries)
  IN IF done.now.last = "none" THEN done.out ELSE Append(done.out, done.now)
RubyText(kids) == ConcatMap(kids, LAMBDA kid : CASE kid.k = "text" -> SubSeq(kid.units, kid.start, Len(kid.units)) [] kid.k = "inline" -> RubyText(kid.kids) [] OTHER -> <<>>)
\* What a container lays out in its line (§2.3.2): a base without annotations as an inline box, and the others in atoms.
RubyKids(kids, v) ==
  LET Inline(box) == IF box.node = Null THEN box.kids ELSE <<[k |-> "inline", node |-> box.node, v |-> box.v, kids |-> box.kids, isFirst |-> TRUE, isLast |-> TRUE]>>
      Atom(columns, levels, holder) == <<[k |-> "atom", node |-> Null, v |-> LayoutBare @@ v, kids |-> <<>>, flow |-> "flow", display |-> N("ruby"), columns |-> columns, levels |-> levels, holder |-> holder]>>
      Solid(cells) == SelectSeq(cells, LAMBDA cell : ~cell.isSpace)
      Joined(cells) == RubyMade(N("ruby-text"), v, ConcatMap(cells, LAMBDA cell : IF cell.isSpace THEN cell.box.kids ELSE Inline(cell.box)))
      Laid(segment) ==
        LET bases == Solid(segment.bases)
            Merges(level) == level.v[N("ruby-merge")] = N("merge")
            Spans(level) == Merges(level) \/ (Len(level.cells) = 1 /\ (IF Len(level.cells) = 1 THEN level.cells[1].isBare ELSE FALSE))
            Hides(level, note, base) == note.v[N("visibility")] = N("collapse") \/ (~Merges(level) /\ RubyText(note.kids) = base /\ ~\E i \in DOMAIN note.kids : LayoutIsLoose(note.kids[i]))
            whole == ConcatMap(bases, LAMBDA cell : RubyText(cell.box.kids))
            Side(prior, level) ==
              LET words == Range(WebSplit(level.v[N("ruby-position")], 1, 1, <<>>)) IN
              IF N("inter-character") \in words /\ ~ModeIsTall(v[N("writing-mode")]) THEN WebStopWhere("a page that lays out ruby between characters")
              ELSE IF N("alternate") \in words /\ prior # <<>> THEN ~prior[Len(prior)] ELSE N("under") \in words
            sides == WebFold(LAMBDA acc, level : Append(acc, Side(acc, level)), <<>>, segment.levels)
            levels == [i \in DOMAIN segment.levels |-> LET level == segment.levels[i]
                                                          span == IF ~Spans(level) THEN Absent ELSE IF Merges(level) THEN Joined(level.cells) ELSE level.cells[1].box
                         IN [v |-> level.v, node |-> level.node, isUnder |-> sides[i], isMerged |-> Merges(level), boxes |-> <<>>, span |-> IF span = Absent THEN Absent ELSE IF Hides(level, span, whole) THEN Absent ELSE span]] \o <<>>
            notes == [i \in DOMAIN segment.levels |-> IF Spans(segment.levels[i]) THEN <<>> ELSE Solid(segment.levels[i].cells)] \o <<>>
            count == WebFold(LAMBDA acc, list : LayoutMax(acc, Len(list)), Len(bases), notes)
            Note(k, i) == IF i > Len(notes[k]) THEN Absent ELSE LET box == notes[k][i].box IN IF Hides(segment.levels[k], box, IF i > Len(bases) THEN <<>> ELSE RubyText(bases[i].box.kids)) THEN Absent ELSE box
            column == [i \in 1..count |-> [base |-> IF i > Len(bases) THEN Absent ELSE bases[i].box, notes |-> [k \in DOMAIN notes |-> Note(k, i)] \o <<>>, gap |-> Absent]]
            \* Annotations without a base have an empty one (§2.3.2).
            bare == [base |-> Absent, notes |-> [k \in DOMAIN notes |-> Absent] \o <<>>, gap |-> Absent]
            \* The boxes that each level contains, the white space between annotations too (§2.2.1, §3.1.2).
            Held(k) == SelectSeq([i \in DOMAIN notes[k] |-> Note(k, i)] \o <<levels[k].span>>, LAMBDA box : box # Absent) \o ConcatMap(segment.levels[k].cells, LAMBDA cell : IF cell.isSpace THEN <<cell.box>> ELSE <<>>)
            full == [k \in DOMAIN levels |-> [levels[k] EXCEPT !.boxes = Held(k)]] \o <<>>
            isSpanned == \E k \in DOMAIN levels : levels[k].span # Absent
            isPlain == [i \in 1..count |-> (\A k \in DOMAIN levels : column[i].notes[k] = Absent) /\ column[i].base # Absent]
            order == WebFold(LAMBDA acc, cell : IF cell.isSpace THEN [acc EXCEPT !.out = Append(@, [space |-> cell.box])] ELSE [out |-> Append(acc.out, [at |-> acc.at]), at |-> acc.at + 1], [out |-> <<>>, at |-> 1], segment.bases).out
                     \o [i \in 1..(count - Len(bases)) |-> [at |-> Len(bases) + i]]
            Alone == ConcatMap(segment.bases, LAMBDA cell : IF cell.isSpace THEN cell.box.kids ELSE Inline(cell.box))
        IN IF segment.levels = <<>> THEN IF segment.holder = Absent THEN Alone ELSE Inline([segment.holder EXCEPT !.kids = Alone])
           ELSE IF isSpanned THEN Atom(IF order = <<>> THEN <<bare>> ELSE [i \in DOMAIN order |-> IF "space" \in DOMAIN order[i] THEN [bare EXCEPT !.gap = order[i].space.v] ELSE column[order[i].at]] \o <<>>, full, segment.holder)
           ELSE ConcatMap(order, LAMBDA one : IF "space" \in DOMAIN one THEN one.space.kids ELSE IF isPlain[one.at] THEN Inline(column[one.at].base) ELSE Atom(<<column[one.at]>>, full, segment.holder))
  IN ConcatMap(RubySegments(RubyEntries(kids, N("ruby-base"), v), v), LAMBDA segment : IF "space" \in DOMAIN segment THEN segment.space ELSE Laid(segment))
\* Whether a line may break before or after a group, which the first or last unit of its bases decides (§3.5).
RubyBreaks(group, isFirst) ==
  LET column == group.columns[IF isFirst THEN 1 ELSE Len(group.columns)]
  IN IF column.base = Absent THEN TRUE ELSE RubyBreaksIn(column.base.kids, isFirst)
RubyBreaksIn(kids, isFirst) ==
  LET solid == SelectSeq(kids, LAMBDA kid : IF kid.k = "text" THEN kid.start <= Len(kid.units) ELSE TRUE)
      kid == solid[IF isFirst THEN 1 ELSE Len(solid)]
      unit == kid.units[IF isFirst THEN kid.start ELSE Len(kid.units)]
  IN IF solid = <<>> THEN FALSE ELSE CASE kid.k = "text" -> LayoutIsWide(unit) \/ LayoutIsSpace(unit) \/ (~isFirst /\ unit \in {45, 8203, 8208}) [] kid.k = "inline" -> RubyBreaksIn(kid.kids, isFirst) [] OTHER -> TRUE
\* A line that holds one base or annotation alone.
RubyLine(box, align) ==
  LET kids == IF box.node = Null THEN box.kids ELSE <<[k |-> "inline", node |-> box.node, v |-> box.v, kids |-> box.kids, isFirst |-> TRUE, isLast |-> TRUE]>>
      words == (N("text-align") :> (N("-ruby-") \o align)) @@ (N("text-wrap-mode") :> N("nowrap")) @@ (N("text-indent") :> N("0px"))
  IN [k |-> "block", node |-> Null, v |-> words @@ LayoutBare @@ box.v, kids |-> kids, flow |-> "flow", display |-> N("anonymous")]
RubyWide(g, box) == IF box = Absent THEN 0 ELSE LayoutLineSpan(g, RubyLine(box, N("start")))[2]
\* How far a box's margin box and the ruby in it reach over and under its baseline (§3.1.2).
RubyReach(box) ==
  LET font == LayoutFont(box.v)
      edges == LayoutEdges(box.v, 0)
      Side(i) == IF box.node = Null THEN 0 ELSE LayoutInset(edges, i) + LayoutOr(edges.margin[i], 0)
      Deep(acc, kid) == CASE kid.k = "inline" -> WebFold(LAMBDA now, one : IF one.k = "atom" THEN IF RubyIsGroup(one) THEN RubyJoined(now, RubyStack(one).reach) ELSE now ELSE now, acc, kid.kids)
                          [] kid.k = "atom" -> IF RubyIsGroup(kid) THEN RubyJoined(acc, RubyStack(kid).reach) ELSE acc [] OTHER -> acc
  IN WebFold(Deep, <<font.ascent + Side(1), font.descent + Side(3)>>, box.kids)
RubyJoined(one, other) == <<LayoutMax(one[1], other[1]), LayoutMax(one[2], other[2])>>
\* Where each level of a group stands (§3.1.2): [reach, base, places], where a place is [at, over, under]: a baseline over that of the bases, and the reach of the level.
RubyStack(group) ==
  LET v == group.v
      Joins(boxes, own) == LET real == SelectSeq(boxes, LAMBDA box : box # Absent) IN IF real = <<>> THEN own ELSE WebFold(LAMBDA acc, box : RubyJoined(acc, RubyReach(box)), <<0, 0>>, real)
      own == LET font == LayoutFont(v) IN <<font.ascent, font.descent>>
      base == Joins([i \in DOMAIN group.columns |-> group.columns[i].base] \o <<>>, own)
      Step(acc, k) ==
        LET level == group.levels[k]
            merged == IF level.isMerged /\ level.span # Absent THEN SelectSeq(level.span.kids, LAMBDA kid : kid.k = "inline") ELSE <<>>
            reach == Joins(IF merged # <<>> THEN merged ELSE level.boxes, <<0, 0>>)
        IN IF level.isUnder THEN [acc EXCEPT !.reach[2] = @ + reach[1] + reach[2], !.places = Append(@, [at |-> 0 - acc.reach[2] - reach[1], over |-> reach[1], under |-> reach[2]])]
           ELSE [acc EXCEPT !.reach[1] = @ + reach[1] + reach[2], !.places = Append(@, [at |-> acc.reach[1] + reach[2], over |-> reach[1], under |-> reach[2]])]
  IN WebFold(Step, [reach |-> base, base |-> base, places |-> <<>>], [k \in DOMAIN group.levels |-> k] \o <<>>)
\* The widths of a group's columns (§3.1.1). What a span needs more is shared by all.
RubyWidths(g, group) ==
  LET Own(column) == IF column.gap # Absent THEN FontRunWidth(LayoutFont(column.gap), <<32>>, 1, 2) ELSE WebFold(LAMBDA acc, note : LayoutMax(acc, RubyWide(g, note)), RubyWide(g, column.base), column.notes)
      own == [i \in DOMAIN group.columns |-> Own(group.columns[i])] \o <<>>
      real == {i \in DOMAIN own : group.columns[i].gap = Absent}
      Grow(acc, level) ==
        LET more == LayoutMax(RubyWide(g, level.span) - LayoutSum(acc), 0)
            count == Cardinality(real)
            Place(i) == Cardinality({j \in real : j <= i})
        IN IF level.span = Absent \/ more = 0 \/ count = 0 THEN acc ELSE [i \in DOMAIN acc |-> IF i \in real THEN acc[i] + (more * Place(i)) \div count - (more * (Place(i) - 1)) \div count ELSE acc[i]] \o <<>>
  IN WebFold(Grow, own, group.levels)
\* Lays a group out as LayoutAlone does an atom.
RubyAlone(g, group, h) ==
  LET widths == RubyWidths(g, group)
      whole == LayoutSum(widths)
      stack == RubyStack(group)
      starts == WebFold(LAMBDA acc, w : Append(acc, acc[Len(acc)] + w), <<0>>, widths)
      isFlipped == group.v[N("writing-mode")] = N("vertical-lr")
      Line(box, w, align) ==
        LET lines == LayoutLines(g, RubyLine(box, align), 0, 0, w, h, <<>>)
            edges == LayoutEdges(box.v, 0)
            near == LayoutOr(edges.margin[4], 0)
            Wide(frag) == IF frag.node = box.node /\ frag.k = "inline" THEN [frag EXCEPT !.x = near, !.w = w - near - LayoutOr(edges.margin[2], 0)] ELSE frag
        IN [first |-> LayoutOr(lines.first, 0), h |-> lines.bottom, frags |-> IF box.node = Null THEN lines.frags ELSE [i \in DOMAIN lines.frags |-> Wide(lines.frags[i])] \o <<>>, pending |-> lines.pending]
      bases == [i \in DOMAIN widths |-> LET box == group.columns[i].base IN IF box = Absent THEN Absent ELSE Line(box, widths[i], box.v[N("ruby-align")])] \o <<>>
      root == LayoutFont(group.v)
      half == root.ascent + LayoutHeadroom(root)
      Over(line) == IF isFlipped THEN line.h - line.first ELSE line.first
      room == WebFold(LAMBDA acc, line : IF line = Absent THEN acc ELSE RubyJoined(acc, <<Over(line), line.h - Over(line)>>), <<half, root.line - half>>, bases)
      \* The annotations take room in the line only where its height is too small for them (§3.6).
      Dotted(acc, frag) == IF "dot" \notin DOMAIN frag THEN acc ELSE RubyJoined(acc, EmphasisSides(frag.dot))
      dots == WebFold(LAMBDA acc, line : IF line = Absent THEN acc ELSE WebFold(Dotted, acc, line.frags), <<0, 0>>, bases)
      more == RubySpare(<<stack.reach[1] + dots[1], stack.reach[2] + dots[2]>>, room, root.line)
      over == room[1] + more[1]
      under == room[2] + more[2]
      base == IF isFlipped THEN under ELSE over
      At(up) == IF isFlipped THEN base + up ELSE base - up
      Put(line, x, up) == [frags |-> LayoutShift(line.frags, x, At(up) - line.first), pending |-> LayoutShiftWaiting(line.pending, x, At(up) - line.first)]
      Level(k) ==
        LET level == group.levels[k]
            place == stack.places[k]
            tall == place.over + place.under
            top == IF isFlipped THEN At(place.at) - place.under ELSE At(place.at) - place.over
            own == IF level.node = Null THEN <<>> ELSE <<[frags |-> <<LayoutBorderBox(level.node, 0, top, whole, tall)>>, pending |-> <<>>]>>
            notes == ConcatMap([i \in DOMAIN widths |-> i] \o <<>>, LAMBDA i : LET note == group.columns[i].notes[k] IN IF note = Absent THEN <<>> ELSE <<Put(Line(note, widths[i], note.v[N("ruby-align")]), starts[i], place.at)>>)
        IN own \o notes \o (IF level.span = Absent THEN <<>> ELSE <<Put(Line(level.span, whole, IF level.isMerged THEN level.v[N("ruby-align")] ELSE level.span.v[N("ruby-align")]), 0, place.at)>>)
      holder == IF group.holder = Absent THEN <<>> ELSE <<[frags |-> <<LayoutBorderBox(group.holder.node, 0, IF isFlipped THEN base - stack.base[2] ELSE base - stack.base[1], whole, stack.base[1] + stack.base[2])>>, pending |-> <<>>]>>
      all == holder \o ConcatMap([i \in DOMAIN bases |-> i] \o <<>>, LAMBDA i : IF bases[i] = Absent THEN <<>> ELSE <<Put([bases[i] EXCEPT !.frags = EmphasisLifted(@, stack.reach[1] - stack.base[1], stack.reach[2] - stack.base[2])], starts[i], 0)>>) \o ConcatMap([k \in DOMAIN group.levels |-> k] \o <<>>, Level)
  IN [frags |-> ConcatMap(all, LAMBDA one : one.frags), pending |-> ConcatMap(all, LAMBDA one : one.pending), w |-> whole, h |-> over + under, base |-> base]
