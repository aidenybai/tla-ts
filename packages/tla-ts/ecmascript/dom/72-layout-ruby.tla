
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
RubyTaken(display) == CASE display \in {N("ruby"), N("block ruby")} -> RubyInner [] display = N("ruby-base-container") -> {N("ruby-base")} [] display = N("ruby-text-container") -> {N("ruby-text")} [] OTHER -> {}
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
            \* An annotation without a base repeats nothing, and so shows.
            whole == IF bases = <<>> THEN Absent ELSE ConcatMap(bases, LAMBDA cell : RubyText(cell.box.kids))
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
            Note(k, i) == IF i > Len(notes[k]) THEN Absent ELSE LET box == notes[k][i].box IN IF Hides(segment.levels[k], box, IF i > Len(bases) THEN Absent ELSE RubyText(bases[i].box.kids)) THEN Absent ELSE box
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
\* What an annotation holds, whose forced line breaks become spaces (https://drafts.csswg.org/css-ruby-1/#anon-gen-unbreak).
RubyUnbroken(kids) ==
  LET Of(kid) == CASE kid.k = "break" -> [k |-> "text", node |-> LayoutPseudo(kid.node, <<>>), v |-> kid.v, start |-> 1, units |-> <<32>>]
                   [] kid.k = "text" -> [kid EXCEPT !.units = [i \in DOMAIN @ |-> IF @[i] \in {10, 11, 12, 133, 8232, 8233} THEN 32 ELSE @[i]] \o <<>>]
                   [] kid.k = "inline" \/ RubyIsPart(kid) -> [kid EXCEPT !.kids = RubyUnbroken(@)] [] OTHER -> kid
  IN [i \in DOMAIN kids |-> Of(kids[i])] \o <<>>
\* The texts of a group's bases, by which lines break around it as if the bases were inline boxes (§3.5). None where a base holds something else.
RubyTexts(kids) == ConcatMap(kids, LAMBDA kid : CASE kid.k = "text" -> <<kid>> [] kid.k = "inline" -> RubyTexts(kid.kids) [] LayoutIsLoose(kid) -> <<>> [] OTHER -> <<Absent>>)
RubyWords(group) ==
  LET texts == ConcatMap(group.columns, LAMBDA column : IF column.base # Absent THEN RubyTexts(column.base.kids) ELSE IF column.gap # Absent THEN <<>> ELSE <<Absent>>)
  IN IF Absent \in Range(texts) THEN <<>> ELSE SelectSeq(texts, LAMBDA text : ~LayoutIsBlank(text))
RubyRunes(g, group, owner) ==
  LET cells == ConcatMap(RubyWords(group), LAMBDA text : BreakCells(text.units, text.v, BreakStyle(g, text), owner, text.start, <<>>)) IN BreakInner(cells)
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
            by == IF box.node = Null THEN 0 ELSE LayoutNudge(box.v, w, h)[1]
            Wide(frag) == IF frag.node = box.node /\ frag.k = "inline" THEN [frag EXCEPT !.x = near + by, !.w = w - near - LayoutOr(edges.margin[2], 0)] ELSE frag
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
\* How far the annotations of a group reach past the contents of its first base and of its last one.
RubySides(g, group) ==
  LET widths == RubyWidths(g, group)
      Ends(i) ==
        LET box == group.columns[i].base
            frags == LayoutLines(g, RubyLine(box, box.v[N("ruby-align")]), 0, 0, widths[i], Absent, <<>>).frags
            drawn == SelectSeq(frags, LAMBDA frag : frag.k # "inline" /\ frag.w > 0)
        IN IF box = Absent THEN <<0, 0>> ELSE IF RubyWide(g, box) >= widths[i] \/ drawn = <<>> THEN <<0, 0>>
           ELSE WebFold(LAMBDA acc, frag : <<LayoutMin(acc[1], frag.x), LayoutMin(acc[2], widths[i] - frag.x - frag.w)>>, <<widths[i], widths[i]>>, drawn)
      first == Ends(1)
      last == Ends(Len(widths))
  IN IF BidiIsRight(group.v) THEN <<last[2], first[1]>> ELSE <<first[1], last[2]>>
\* How much of a text's end is blank (§4.4), from its last or its first character on: [w, isWhole].
RubyBlank(g, item, isLast) ==
  LET ends == BreakClusters(item.told, item.from, item.to)
      count == Len(ends)
      Start(k) == IF k = 1 THEN item.from ELSE ends[k - 1]
      Of(k) ==
        LET cp == LetterCode(item.told, Start(k))
            w == BreakPiece(g, item, Start(k), ends[k]).w
            half == LayoutFont(item.v).size \div 2
            Named(name) == RxInRanges(RegExpPropertyRanges[RxLookup(RegExpGeneralCategories, name)[2]], cp)
            isFull == cp \in 12288..12351 \/ cp \in 65280..65376
            isDot == cp \in {183, 8231, 12539, 65306, 65307}
            isBlank == IF isLast THEN cp \in {8217, 8221, 12289, 12290, 65292, 65294} \/ (isFull /\ Named(N("Pe"))) ELSE cp \in {8216, 8220} \/ (isFull /\ Named(N("Ps")))
        IN CASE cp = 160 \/ cp \in BreakSeparators -> [w |-> w, isWhole |-> TRUE] [] isDot -> [w |-> LayoutMax((w - half) \div 2, 0), isWhole |-> FALSE]
             [] isBlank -> [w |-> LayoutMax(w - half, 0), isWhole |-> FALSE] [] OTHER -> [w |-> 0, isWhole |-> FALSE]
      Step(acc, k) == IF ~acc.isWhole THEN acc ELSE LET one == Of(IF isLast THEN count + 1 - k ELSE k) IN [w |-> acc.w + one.w, isWhole |-> one.isWhole]
  IN WebFold(Step, [w |-> 0, isWhole |-> TRUE], [k \in 1..count |-> k] \o <<>>)
\* The room that a group's annotations have over some items beside it, the nearest of which come first (§4.4): [w, at], where at is the first item that isn't an edge.
RubyLap(g, group, items, isLast) ==
  LET notes == ConcatMap(group.levels, LAMBDA level : level.boxes) \o <<>>
      isSpaces == \E k \in DOMAIN group.levels : group.levels[k].v[N("ruby-overhang")] = N("spaces")
      \* By auto, half an ideograph of the annotations, over text that's no larger than the base.
      most == IF notes = <<>> THEN 0 ELSE WebFold(LAMBDA acc, note : LayoutMin(acc, FontRunWidth(LayoutFont(note.v), <<27700>>, 1, 2) \div 2), LayoutLimit, notes)
      Step(acc, k) ==
        LET item == items[k]
            at == IF acc.at = 0 THEN k ELSE acc.at
            blank == IF item.k # "text" THEN Absent ELSE RubyBlank(g, item, isLast)
            isContainer == LayoutIsMark(item) /\ (IF LayoutIsMark(item) THEN item.box.v[N("display")] = N("ruby") ELSE FALSE)
        IN CASE item.k = "loose" -> acc
             \* Annotations don't reach over the bases beside theirs, in the same container or in another one.
             [] ~acc.isOut -> [acc EXCEPT !.isOut = isContainer, !.isDone = ~LayoutIsMark(item) \/ item.w # 0, !.isOut = @ \/ ~LayoutIsMark(item)]
             [] isContainer -> [acc EXCEPT !.isDone = TRUE, !.isShared = FALSE]
             \* What annotations on the other side of a text take of it.
             [] acc.isDone -> IF acc.isShared /\ LayoutIsGap(item) THEN [acc EXCEPT !.w = @ + LayoutMin(item.w, 0), !.isShared = FALSE] ELSE IF LayoutIsMark(item) THEN acc ELSE [acc EXCEPT !.isShared = FALSE]
             [] LayoutIsMark(item) -> IF item.w = 0 THEN acc ELSE [acc EXCEPT !.isDone = TRUE]
             [] item.k = "space" \/ LayoutIsGap(item) -> [acc EXCEPT !.w = @ + item.w, !.at = at]
             [] item.k # "text" -> [acc EXCEPT !.isDone = TRUE]
             [] isSpaces -> [acc EXCEPT !.w = @ + blank.w, !.at = at, !.isDone = ~blank.isWhole]
             [] OTHER -> [w |-> acc.w + (IF LayoutFont(item.v).size > LayoutFont(group.v).size THEN 0 ELSE item.w), at |-> at, isOut |-> TRUE, isDone |-> TRUE, isShared |-> TRUE]
      found == WebFold(Step, [w |-> 0, at |-> 0, isOut |-> FALSE, isDone |-> FALSE, isShared |-> FALSE], [k \in DOMAIN items |-> k] \o <<>>)
  IN [w |-> IF isSpaces THEN found.w ELSE LayoutMin(found.w, most), at |-> found.at]
\* The items of a line where annotations reach over what's beside their bases: a gap of less than nothing between them.
RubyLapped(g, box, items) ==
  LET \* A base doesn't end its line, so that no space hangs at its end.
      Held(item) == IF item.k # "text" THEN item ELSE IF item.rest = "hang" THEN [item EXCEPT !.rest = "stay"] ELSE item
      Gap(item, w) == [item EXCEPT !.k = "text", !.w = 0 - w, !.to = item.from, !.isEnd = FALSE, !.isWide = FALSE, !.hyphen = 0, !.isHyphened = FALSE, !.rest = "drop", !.seam = "none"]
      Step(acc, i) ==
        LET item == items[i]
            count == Len(acc.out)
            sides == RubySides(g, item.box)
            before == RubyLap(g, item.box, Reverse(acc.out), TRUE)
            after == RubyLap(g, item.box, SubSeq(items, i + 1, Len(items)), FALSE)
            near == LayoutMin(before.w, sides[1])
            far == LayoutMin(after.w, sides[2])
            place == count + 1 - before.at
            led == IF before.at = 0 \/ near <= 0 THEN acc.out ELSE SubSeq(acc.out, 1, place) \o <<Gap(acc.out[place], near)>> \o SubSeq(acc.out, place + 1, count)
        IN IF i = acc.at THEN [acc EXCEPT !.out = @ \o <<Gap(item, acc.w), item>>]
           ELSE IF item.k # "atom" THEN [acc EXCEPT !.out = Append(@, item)] ELSE IF ~RubyIsGroup(item.box) THEN [acc EXCEPT !.out = Append(@, item)]
           ELSE IF after.at = 0 \/ far <= 0 THEN [out |-> Append(led, item), at |-> 0, w |-> 0] ELSE [out |-> Append(led, item), at |-> i + after.at, w |-> far]
  IN IF ~\E i \in DOMAIN items : (IF items[i].k = "atom" THEN RubyIsGroup(items[i].box) ELSE FALSE) THEN IF FetchStarts(box.v[N("text-align")], N("-ruby-")) THEN [i \in DOMAIN items |-> Held(items[i])] \o <<>> ELSE items
     ELSE WebFold(Step, [out |-> <<>>, at |-> 0, w |-> 0], [i \in DOMAIN items |-> i] \o <<>>).out
