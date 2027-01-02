\* The Unicode Bidirectional Algorithm (UAX #9). A cell is [cls, cp], a character with its bidirectional class.
BidiStarts == {"LRI", "RLI", "FSI"}
BidiRemoved == {"LRE", "RLE", "LRO", "RLO", "PDF", "BN"}
BidiNeutral == {"B", "S", "WS", "ON", "PDI"} \cup BidiStarts
BidiCell(cp) == [cls |-> WebClassOf(BidiClasses, cp, "L"), cp |-> cp]
BidiControl(cls) == [cls |-> cls, cp |-> 0]
\* The level that the first strong character gives, up to the end of an isolate where the text is inside one (P2 and P3), or Absent.
BidiFirst(cells, i, depth, isInner) ==
  IF i > Len(cells) THEN Absent ELSE LET cls == cells[i].cls IN
  IF cls \in BidiStarts THEN BidiFirst(cells, i + 1, depth + 1, isInner)
  ELSE IF cls = "PDI" THEN IF depth > 0 THEN BidiFirst(cells, i + 1, depth - 1, isInner) ELSE IF isInner THEN Absent ELSE BidiFirst(cells, i + 1, 0, isInner)
  ELSE IF depth = 0 /\ cls \in {"L", "R", "AL"} THEN IF cls = "L" THEN 0 ELSE 1 ELSE BidiFirst(cells, i + 1, depth, isInner)
\* The explicit level and the type of each cell (X1 to X8), where a cell that X9 removes has no level.
BidiExplicit(cells, base) ==
  LET Popped(stack) == LET at == {i \in DOMAIN stack : stack[i].isIsolate} IN SubSeq(stack, 1, (CHOOSE i \in at : \A other \in at : other <= i) - 1)
      Step(acc, i) ==
        LET cls == cells[i].cls
            stack == IF cls = "PDI" /\ acc.lostIsolates = 0 /\ acc.isolates > 0 THEN Popped(acc.stack) ELSE acc.stack
            top == stack[Len(stack)]
            isBack == cls \in {"RLE", "RLO", "RLI"} \/ (IF cls = "FSI" THEN BidiFirst(cells, i + 1, 0, TRUE) = 1 ELSE FALSE)
            next == top.level + (IF isBack THEN 1 + (top.level % 2) ELSE 2 - (top.level % 2))
            fits == next <= 125 /\ acc.lostIsolates = 0 /\ acc.lostEmbeds = 0
            kept == [acc EXCEPT !.levels = Append(@, top.level), !.types = Append(@, IF top.over = "" THEN cls ELSE top.over)]
            gone == [acc EXCEPT !.levels = Append(@, Absent), !.types = Append(@, "BN")]
        IN CASE cls \in {"LRE", "RLE", "LRO", "RLO"} ->
                  IF fits THEN [gone EXCEPT !.stack = Append(@, [level |-> next, over |-> IF cls = "LRO" THEN "L" ELSE IF cls = "RLO" THEN "R" ELSE "", isIsolate |-> FALSE])]
                  ELSE IF acc.lostIsolates = 0 THEN [gone EXCEPT !.lostEmbeds = @ + 1] ELSE gone
             [] cls \in BidiStarts ->
                  IF fits THEN [kept EXCEPT !.isolates = @ + 1, !.stack = Append(@, [level |-> next, over |-> "", isIsolate |-> TRUE])] ELSE [kept EXCEPT !.lostIsolates = @ + 1]
             [] cls = "PDI" ->
                  IF acc.lostIsolates > 0 THEN [kept EXCEPT !.lostIsolates = @ - 1] ELSE IF acc.isolates = 0 THEN kept ELSE [kept EXCEPT !.lostEmbeds = 0, !.isolates = @ - 1, !.stack = stack]
             [] cls = "PDF" ->
                  IF acc.lostIsolates > 0 THEN gone ELSE IF acc.lostEmbeds > 0 THEN [gone EXCEPT !.lostEmbeds = @ - 1] ELSE IF top.isIsolate \/ Len(stack) = 1 THEN gone ELSE [gone EXCEPT !.stack = SubSeq(@, 1, Len(@) - 1)]
             [] cls = "BN" -> gone
             [] cls = "B" -> [kept EXCEPT !.levels = Append(acc.levels, base), !.types = Append(acc.types, "B")]
             [] OTHER -> kept
  IN WebFold(Step, [stack |-> <<[level |-> base, over |-> "", isIsolate |-> FALSE]>>, isolates |-> 0, lostIsolates |-> 0, lostEmbeds |-> 0, levels |-> <<>>, types |-> <<>>], [i \in DOMAIN cells |-> i] \o <<>>)
\* The isolating run sequences (X10), as [runs, where] with the place of each cell in them.
BidiSequences(cells, levels, base) ==
  LET Step(acc, i) ==
        LET isOn == acc.last # 0 /\ (IF acc.last = 0 THEN FALSE ELSE levels[acc.last] = levels[i])
            open == IF acc.last = 0 THEN <<>> ELSE IF cells[acc.last].cls \in BidiStarts THEN Append(acc.open, acc.run) ELSE acc.open
            isBack == ~isOn /\ cells[i].cls = "PDI" /\ open # <<>>
            run == IF isOn THEN acc.run ELSE IF isBack THEN open[Len(open)] ELSE Len(acc.runs) + 1
            before == IF acc.last = 0 THEN base ELSE levels[acc.last]
            ended == IF isOn \/ acc.last = 0 THEN acc.runs ELSE [acc.runs EXCEPT ![acc.run].after = levels[i]]
        IN IF levels[i] = Absent THEN [acc EXCEPT !.where = Append(@, Absent)] ELSE
           [runs |-> IF run > Len(ended) THEN Append(ended, [cells |-> <<i>>, before |-> before, after |-> base]) ELSE [ended EXCEPT ![run].cells = Append(@, i), ![run].after = base],
            open |-> IF isOn THEN acc.open ELSE IF isBack THEN SubSeq(open, 1, Len(open) - 1) ELSE open,
            run |-> run, last |-> i, where |-> Append(acc.where, <<run, IF run > Len(ended) THEN 1 ELSE Len(ended[run].cells) + 1>>)]
  IN WebFold(Step, [runs |-> <<>>, open |-> <<>>, run |-> 0, last |-> 0, where |-> <<>>], [i \in DOMAIN cells |-> i] \o <<>>)
\* The types of a run's cells after the rules for weak types (W1 to W7).
BidiWeak(classes, types, start) ==
  LET count == Len(types)
      First(acc, i) ==
        LET type == IF types[i] # "NSM" THEN types[i] ELSE IF i = 1 THEN start ELSE IF classes[i - 1] \in BidiStarts \cup {"PDI"} THEN "ON" ELSE acc.last
            strong == IF type \in {"L", "R", "AL"} THEN type ELSE acc.strong
        IN [out |-> Append(acc.out, IF type = "EN" /\ strong = "AL" THEN "AN" ELSE IF type = "AL" THEN "R" ELSE type), last |-> type, strong |-> strong]
      first == WebFold(First, [out |-> <<>>, last |-> start, strong |-> start], [i \in DOMAIN types |-> i] \o <<>>).out
      Joined(i) ==
        LET side == first[i - 1] IN IF side = first[i + 1] /\ (side = "EN" \/ (side = "AN" /\ first[i] = "CS")) THEN side ELSE first[i]
      joined == [i \in DOMAIN first |-> IF first[i] \in {"ES", "CS"} /\ i > 1 /\ i < count THEN Joined(i) ELSE first[i]] \o <<>>
      Numbered(acc, type) == LET is == IF type = "ET" /\ acc.last = "EN" THEN "EN" ELSE type IN [out |-> Append(acc.out, is), last |-> is]
      Turned(list) == [i \in DOMAIN list |-> list[Len(list) + 1 - i]] \o <<>>
      ahead == WebFold(Numbered, [out |-> <<>>, last |-> ""], joined).out
      behind == Turned(WebFold(Numbered, [out |-> <<>>, last |-> ""], Turned(ahead)).out)
      Closing(acc, type) ==
        LET strong == IF type \in {"L", "R"} THEN type ELSE acc.strong
        IN [out |-> Append(acc.out, IF type \in {"ES", "ET", "CS"} THEN "ON" ELSE IF type = "EN" /\ strong = "L" THEN "L" ELSE type), strong |-> strong]
  IN WebFold(Closing, [out |-> <<>>, strong |-> start], behind).out
BidiWay(type) == IF type = "L" THEN "L" ELSE IF type \in {"R", "EN", "AN"} THEN "R" ELSE ""
\* The brackets of a run that pair up, from the place of each opening one to that of its closing one (BD16).
BidiPairs(points, types) ==
  LET Canonical(cp) == IF cp = 9001 THEN 12296 ELSE IF cp = 9002 THEN 12297 ELSE cp
      Step(acc, i) ==
        LET cp == Canonical(points[i])
            closing == UnicodePoint(BidiBrackets, cp)
            at == {k \in DOMAIN acc.open : acc.open[k].closing = cp}
            top == CHOOSE k \in at : \A other \in at : other <= k
        IN IF types[i] # "ON" \/ acc.isFull THEN acc
           ELSE IF closing # <<>> THEN IF Len(acc.open) = 63 THEN [acc EXCEPT !.isFull = TRUE] ELSE [acc EXCEPT !.open = Append(@, [at |-> i, closing |-> Canonical(closing[1])])]
           ELSE IF at = {} THEN acc ELSE [acc EXCEPT !.pairs = (acc.open[top].at :> i) @@ @, !.open = SubSeq(@, 1, top - 1)]
  IN WebFold(Step, [open |-> <<>>, pairs |-> <<>>, isFull |-> FALSE], [i \in DOMAIN types |-> i] \o <<>>).pairs
\* The types after the rules for paired brackets (N0).
BidiPaired(classes, points, types, start, way) ==
  LET pairs == BidiPairs(points, types)
      Marked(list, at, type) ==
        LET Reaches[i \in at..Len(list)] == IF i = Len(list) THEN i ELSE IF classes[i + 1] = "NSM" THEN Reaches[i + 1] ELSE i
        IN LET last == Reaches[at] IN [i \in DOMAIN list |-> IF i \in at..last THEN type ELSE list[i]] \o <<>>
      Step(acc, i) ==
        LET end == pairs[i]
            inner == {BidiWay(acc.types[k]) : k \in (i + 1)..(end - 1)} \ {""}
            type == IF way \in inner THEN way ELSE IF acc.before # way THEN acc.before ELSE way
            now == IF i \notin DOMAIN pairs THEN acc.types ELSE IF inner = {} THEN acc.types ELSE Marked(Marked(acc.types, i, type), end, type)
            own == BidiWay(now[i])
        IN [types |-> now, before |-> IF own = "" THEN acc.before ELSE own]
  IN IF pairs = <<>> THEN types ELSE WebFold(Step, [types |-> types, before |-> start], [i \in DOMAIN types |-> i] \o <<>>).types
\* The types after the rules for neutral ones (N1 and N2).
BidiSettled(types, start, end, way) ==
  LET Filled(acc, next) == acc.out \o ([i \in 1..acc.count |-> IF next = acc.before THEN next ELSE way] \o <<>>)
      Step(acc, type) == IF type \in BidiNeutral THEN [acc EXCEPT !.count = @ + 1] ELSE [out |-> Append(Filled(acc, BidiWay(type)), type), count |-> 0, before |-> BidiWay(type)]
  IN Filled(WebFold(Step, [out |-> <<>>, count |-> 0, before |-> start], types), end)
\* The level of each cell of a paragraph, where one that X9 removes has that of the cell before it. Separators and the spaces before them have the base level (L1).
BidiLevels(cells, base) ==
  LET told == BidiExplicit(cells, base)
      found == BidiSequences(cells, told.levels, base)
      Side(level) == IF level % 2 = 1 THEN "R" ELSE "L"
      Solved(run) ==
        LET level == told.levels[run.cells[1]]
            classes == [i \in DOMAIN run.cells |-> cells[run.cells[i]].cls] \o <<>>
            points == [i \in DOMAIN run.cells |-> cells[run.cells[i]].cp] \o <<>>
            start == Side(LayoutMax(level, run.before))
            end == Side(LayoutMax(level, IF classes[Len(classes)] \in BidiStarts THEN base ELSE run.after))
            weak == BidiWeak(classes, [i \in DOMAIN run.cells |-> told.types[run.cells[i]]] \o <<>>, start)
            types == BidiSettled(BidiPaired(classes, points, weak, start, Side(level)), start, end, Side(level))
        IN [i \in DOMAIN types |-> level + (IF level % 2 = 0 THEN IF types[i] = "L" THEN 0 ELSE IF types[i] = "R" THEN 1 ELSE 2 ELSE IF types[i] = "R" THEN 0 ELSE 1)] \o <<>>
      solved == [run \in DOMAIN found.runs |-> Solved(found.runs[run])] \o <<>>
      Fill(acc, i) == LET at == found.where[i] IN LET level == IF at = Absent THEN acc.last ELSE solved[at[1]][at[2]] IN [out |-> Append(acc.out, level), last |-> level]
      levels == WebFold(Fill, [out |-> <<>>, last |-> base], [i \in DOMAIN cells |-> i] \o <<>>).out
      Even(acc, i) ==
        LET cls == cells[i].cls
            isLow == cls \in {"S", "B"} \/ (acc.isLow /\ cls \in BidiRemoved \cup BidiStarts \cup {"WS", "PDI"})
        IN [isLow |-> isLow, out |-> IF isLow THEN [acc.out EXCEPT ![i] = base] ELSE acc.out]
  IN IF \A i \in DOMAIN cells : cells[i].cls \notin {"S", "B"} THEN levels ELSE WebFold(Even, [isLow |-> FALSE, out |-> levels], [i \in DOMAIN cells |-> Len(cells) + 1 - i] \o <<>>).out
\* The places of a line from left to right, given the level of each (L2).
BidiOrder(levels) ==
  LET odd == {levels[i] : i \in {k \in DOMAIN levels : levels[k] % 2 = 1}}
      highest == WebFold(LAMBDA acc, level : LayoutMax(acc, level), 0, levels)
      lowest == CHOOSE level \in odd : \A other \in odd : level <= other
      Flip(order, down) ==
        LET Step(acc, at) == IF levels[at] >= highest + lowest - down THEN [acc EXCEPT !.run = <<at>> \o @] ELSE [out |-> Append(acc.out \o acc.run, at), run |-> <<>>]
            done == WebFold(Step, [out |-> <<>>, run |-> <<>>], order)
        IN done.out \o done.run
      whole == [i \in DOMAIN levels |-> i] \o <<>>
  IN IF odd = {} THEN whole ELSE WebFold(Flip, whole, [i \in 1..(highest - lowest + 1) |-> lowest + i - 1] \o <<>>)

\* Bidirectional text in lines (CSS Writing Modes 4 §2.4). An item of such a line has its level and the base level of its paragraph.
BidiWordOf(v) == v[N("unicode-bidi")]
BidiIsRight(v) == v[N("direction")] = N("rtl")
\* The controls that an inline box stands for at its start and at its end.
BidiOpening(v) ==
  LET word == BidiWordOf(v)
      over == BidiControl(IF BidiIsRight(v) THEN "RLO" ELSE "LRO")
  IN CASE word = N("embed") -> <<BidiControl(IF BidiIsRight(v) THEN "RLE" ELSE "LRE")>> [] word = N("isolate") -> <<BidiControl(IF BidiIsRight(v) THEN "RLI" ELSE "LRI")>>
       [] word = N("bidi-override") -> <<over>> [] word = N("isolate-override") -> <<BidiControl("FSI"), over>> [] word = N("plaintext") -> <<BidiControl("FSI")>> [] OTHER -> <<>>
BidiClosing(v) ==
  LET word == BidiWordOf(v)
  IN CASE word \in {N("embed"), N("bidi-override")} -> <<BidiControl("PDF")>> [] word \in {N("isolate"), N("plaintext")} -> <<BidiControl("PDI")>>
       [] word = N("isolate-override") -> <<BidiControl("PDF"), BidiControl("PDI")>> [] OTHER -> <<>>
BidiIsRoot(v) == BidiWordOf(v) \in {N("bidi-override"), N("isolate-override")}
\* Whether a line's items need the algorithm: their block or an inline box asks for it, or a character goes from right to left.
BidiIsMixed(v, items) ==
  \/ BidiIsRight(v) \/ BidiIsRoot(v)
  \/ \E i \in DOMAIN items : LET item == items[i] IN
       CASE item.k = "open" -> BidiIsRight(item.box.v) \/ BidiWordOf(item.box.v) # N("normal")
         [] item.k \in {"text", "space"} -> \E at \in item.from..(item.to - 1) : item.told[at] >= 1424 /\ (IF item.told[at] >= 1424 THEN WebClassOf(BidiClasses, item.told[at], "L") \in {"R", "AL", "AN", "LRE", "RLE", "LRO", "RLO", "LRI", "RLI", "FSI"} \/ item.told[at] \in 55296..56319 ELSE FALSE)
         [] OTHER -> FALSE
\* The cells of an item. The second half of a pair of surrogates goes with the first.
BidiCells(item) ==
  LET Of(at) ==
        LET unit == item.told[at] IN
        IF item.k = "space" /\ ~item.isKept THEN BidiControl("WS") ELSE IF unit \in 56320..57343 /\ at > item.from THEN BidiControl("BN")
        ELSE BidiCell(IF unit \in 55296..56319 /\ at + 1 < item.to THEN WebCodePoints(SubSeq(item.told, at, at + 1))[1] ELSE unit)
      isStrong == IF item.k # "atom" THEN FALSE ELSE IF item.box.node = Null \/ BidiWordOf(item.box.v) \notin {N("embed"), N("bidi-override")} THEN FALSE ELSE item.box.display = N("embedded")
  IN CASE item.k = "open" -> BidiOpening(item.box.v) [] item.k = "close" -> BidiClosing(item.box.v) [] item.k = "atom" -> <<BidiControl(IF CombineIs(item.box) THEN "L" ELSE IF isStrong THEN IF BidiIsRight(item.box.v) THEN "R" ELSE "L" ELSE "ON")>>
       [] item.k = "break" -> <<BidiControl("B")>> [] item.k = "loose" -> <<>> [] OTHER -> [i \in 1..(item.to - item.from) |-> Of(item.from + i - 1)] \o <<>>
\* The parts of a text of one level each.
BidiPieces(g, item, levels, told) ==
  LET cuts == SelectSeq([i \in DOMAIN levels |-> i] \o <<>>, LAMBDA i : IF i = 1 THEN TRUE ELSE levels[i] # levels[i - 1])
      Ends(k) == IF k = Len(cuts) THEN Len(levels) + 1 ELSE cuts[k + 1]
      Of(k) ==
        LET part == [item EXCEPT !.from = item.from + cuts[k] - 1, !.to = item.from + Ends(k) - 1]
            isLast == k = Len(cuts)
        IN [part EXCEPT !.w = LayoutRunWidth(part.v, part.told, CasingShown(g.s, part.node, part.told, part.v), part.from, part.to), !.isEnd = isLast /\ @, !.hyphen = IF isLast THEN @ ELSE 0] @@ told @@ [level |-> levels[cuts[k]]]
  IN IF Len(cuts) = 1 THEN <<item @@ told @@ [level |-> levels[1]]>> ELSE [k \in DOMAIN cuts |-> Of(k)] \o <<>>
\* The items of a block with their levels.
BidiLeveled(g, box, items) ==
  LET root == IF BidiIsRoot(box.v) THEN SubSeq(BidiOpening(box.v), Len(BidiOpening(box.v)), Len(BidiOpening(box.v))) ELSE <<>>
      rest == [i \in DOMAIN root |-> BidiControl("PDF")] \o <<>>
      Step(acc, i) ==
        LET item == items[i]
            open == IF item.k = "open" THEN Append(acc.open, item.box) ELSE IF item.k = "close" /\ acc.open # <<>> THEN SubSeq(acc.open, 1, Len(acc.open) - 1) ELSE acc.open
            cells == acc.cells \o BidiCells(item)
            shut == rest \o ConcatMap([k \in DOMAIN open |-> open[Len(open) + 1 - k]] \o <<>>, LAMBDA one : BidiClosing(one.v))
            whole == SubSeq(cells, 1, Len(cells) - (IF item.k = "break" THEN 1 ELSE 0)) \o shut
            strong == IF BidiWordOf(box.v) = N("plaintext") THEN BidiFirst(whole, 1, 0, FALSE) ELSE IF BidiIsRight(box.v) THEN 1 ELSE 0
            base == IF strong = Absent THEN 0 ELSE strong
            told == [base |-> base, isRight |-> IF strong = Absent THEN acc.isRight ELSE strong = 1]
            levels == BidiLevels(whole, base)
            starts == Append(acc.starts, Len(acc.cells) + 1)
            Told(k) ==
              LET one == items[acc.first + k - 1]
                  end == IF k = Len(starts) THEN Len(cells) ELSE starts[k + 1] - 1
                  drawn == {at \in starts[k]..end : cells[at].cls \notin BidiRemoved}
                  first == IF drawn = {} THEN starts[k] ELSE CHOOSE at \in drawn : \A other \in drawn : at <= other
                  \* The controls that a text begins with go with its first letter, so that they split no box.
                  own == [at \in 1..(end - starts[k] + 1) |-> levels[LayoutMax(starts[k] + at - 1, first)]] \o <<>>
                  isolates == {at \in starts[k]..end : cells[at].cls \in BidiStarts \cup {"PDI"}}
              IN CASE one.k \in {"open", "close"} /\ isolates # {} -> <<one @@ [level |-> levels[CHOOSE at \in isolates : TRUE]]>> [] one.k \in {"open", "close", "loose"} -> <<one>> [] one.k = "atom" -> <<one @@ told @@ [level |-> levels[starts[k]]]>> [] one.k = "break" \/ own = <<>> -> <<one @@ told @@ [level |-> IF one.k = "break" \/ starts[k] = 1 THEN base ELSE levels[starts[k] - 1]]>>
                   [] OTHER -> BidiPieces(g, one, own, told)
        IN IF item.k # "break" /\ i # Len(items) THEN [acc EXCEPT !.open = open, !.cells = cells, !.starts = starts]
           ELSE [out |-> acc.out \o ConcatMap([k \in DOMAIN starts |-> k] \o <<>>, Told), open |-> open, cells |-> root \o ConcatMap(open, LAMBDA one : BidiOpening(one.v)), starts |-> <<>>, first |-> i + 1, isRight |-> told.isRight]
  IN WebFold(Step, [out |-> <<>>, open |-> <<>>, cells |-> root, starts |-> <<>>, first |-> 1, isRight |-> BidiIsRight(box.v)], [i \in DOMAIN items |-> i] \o <<>>).out
\* Whether a line starts on the right (CSS Text 3 §8.3). One of a plaintext block whose paragraph has no strong character goes as the one before it.
BidiLineIsRight(v, line) == LET told == SelectSeq(line, LAMBDA item : "isRight" \in DOMAIN item) IN IF told = <<>> THEN BidiIsRight(v) ELSE told[1].isRight
\* A line's items from left to right. The characters that an isolate stands for take part in their order (L2). An inline box opens and closes around each run of its content, and has its edges at the outer ends of the first and the last one.
BidiVisual(line, held) ==
  LET told == SelectSeq(line, LAMBDA item : "base" \in DOMAIN item)
      base == IF told = <<>> THEN 0 ELSE told[1].base
      Gather(acc, i) ==
        LET item == line[i]
            top == acc.path[Len(acc.path)]
            isBare == ~\E k \in DOMAIN acc.leaves : top \in Range(acc.leaves[k].path)
            Leaf(one, level) == [item |-> one, path |-> acc.path, level |-> level]
            shut == [acc EXCEPT !.path = SubSeq(@, 1, Len(@) - 1), !.boxes[top].ends = item.isEdge, !.boxes[top].edges = item.edges, !.leaves = IF isBare THEN Append(@, Leaf(Absent, Absent)) ELSE @]
            Control(path) == IF "level" \in DOMAIN item THEN <<[item |-> Absent, path |-> path, level |-> item.level]>> ELSE <<>>
        IN CASE item.k = "open" -> [acc EXCEPT !.path = Append(@, Len(acc.boxes) + 1), !.boxes = Append(@, [box |-> item.box, edges |-> item.edges, starts |-> item.isEdge, ends |-> FALSE]), !.leaves = @ \o Control(acc.path)]
             [] item.k = "close" -> [shut EXCEPT !.leaves = @ \o Control(shut.path)]
             [] item.k = "loose" -> [acc EXCEPT !.loose = Append(@, item)]
             [] OTHER -> [acc EXCEPT !.leaves = Append(@, Leaf(item, item.level))]
      begun == [path |-> [i \in DOMAIN held |-> i] \o <<>>, boxes |-> [i \in DOMAIN held |-> [box |-> held[i].box, edges |-> Absent, starts |-> FALSE, ends |-> FALSE]] \o <<>>, leaves |-> <<>>, loose |-> <<>>]
      gathered == WebFold(Gather, begun, [i \in DOMAIN line |-> i] \o <<>>)
      bare == IF gathered.path = <<>> THEN FALSE ELSE ~\E k \in DOMAIN gathered.leaves : gathered.path[Len(gathered.path)] \in Range(gathered.leaves[k].path)
      whole == IF bare THEN Append(gathered.leaves, [item |-> Absent, path |-> gathered.path, level |-> Absent]) ELSE gathered.leaves
      IsSolid(leaf) == IF leaf.item = Absent THEN FALSE ELSE leaf.item.k \notin {"space", "break"}
      solid == {at \in DOMAIN whole : IsSolid(whole[at])}
      IsSpare(at) == IF whole[at].item = Absent THEN FALSE ELSE IF whole[at].item.k # "space" THEN FALSE ELSE
        whole[at].item.rest = "drop" /\ whole[at].item.to = whole[at].item.from /\ (\A one \in solid : one < at) /\ \A id \in Range(whole[at].path) : \E one \in solid : id \in Range(whole[one].path)
      \* A space that the end of the line drops is no part of the boxes that hold something else.
      leaves == [at \in DOMAIN whole |-> IF IsSpare(at) THEN [whole[at] EXCEPT !.path = <<>>] ELSE whole[at]] \o <<>>
      Low(acc, at) ==
        LET leaf == leaves[Len(leaves) + 1 - at]
            isLow == acc.isLow /\ (IF leaf.item = Absent THEN TRUE ELSE leaf.item.k \in {"space", "break"})
        IN [isLow |-> isLow, out |-> <<IF isLow THEN base ELSE leaf.level>> \o acc.out]
      lowered == WebFold(Low, [isLow |-> TRUE, out |-> <<>>], [at \in DOMAIN leaves |-> at] \o <<>>).out
      levels == WebFold(LAMBDA acc, level : Append(acc, IF level # Absent THEN level ELSE IF acc = <<>> THEN base ELSE acc[Len(acc)]), <<>>, lowered)
      order == BidiOrder(levels)
      Holds(id) == {at \in DOMAIN order : id \in Range(leaves[order[at]].path)}
      firsts == [id \in DOMAIN gathered.boxes |-> LET at == Holds(id) IN CHOOSE one \in at : \A other \in at : one <= other] \o <<>>
      lasts == [id \in DOMAIN gathered.boxes |-> LET at == Holds(id) IN CHOOSE one \in at : \A other \in at : other <= one] \o <<>>
      Mark(kind, id, side, isEdge) ==
        LET one == gathered.boxes[id]
            edges == IF one.edges = Absent THEN LayoutEdges(one.box.v, 0) ELSE one.edges
        IN [k |-> kind, box |-> one.box, edges |-> edges, isEdge |-> isEdge, isEnd |-> FALSE, w |-> IF isEdge THEN LayoutOr(edges.margin[side], 0) + LayoutInset(edges, side) ELSE 0]
      Opened(id, at) == LET one == gathered.boxes[id] IN Mark("open", id, 4, at = firsts[id] /\ (IF BidiIsRight(one.box.v) THEN one.ends ELSE one.starts))
      Closed(id, at) == LET one == gathered.boxes[id] IN Mark("close", id, 2, at = lasts[id] /\ (IF BidiIsRight(one.box.v) THEN one.starts ELSE one.ends))
      Step(acc, at) ==
        LET leaf == IF at > Len(order) THEN [item |-> Absent, path |-> <<>>] ELSE leaves[order[at]]
            Same[i \in 1..(Len(acc.path) + 1)] == IF i > Len(acc.path) \/ i > Len(leaf.path) THEN i - 1 ELSE IF acc.path[i] = leaf.path[i] THEN Same[i + 1] ELSE i - 1
            same == Same[1]
            closed == [i \in 1..(Len(acc.path) - same) |-> Closed(acc.path[Len(acc.path) + 1 - i], at - 1)] \o <<>>
            opened == [i \in 1..(Len(leaf.path) - same) |-> Opened(leaf.path[same + i], at)] \o <<>>
        IN [out |-> acc.out \o closed \o opened \o (IF leaf.item = Absent THEN <<>> ELSE <<leaf.item>>), path |-> leaf.path]
  IN gathered.loose \o WebFold(Step, [out |-> <<>>, path |-> <<>>], [at \in 1..(Len(order) + 1) |-> at] \o <<>>).out
\* The width of each letter in a font.
BidiAdvances(font, units) == LET points == WebCodePoints(units) IN [i \in DOMAIN points |-> LET one == CodePointsToUnits(<<points[i]>>) IN FontRunWidth(font, one, 1, Len(one) + 1)] \o <<>>
\* The letters of a text that goes from right to left, with its brackets turned.
BidiMirror(cp) == LET other == UnicodePoint(BidiMirrors, cp) IN IF other = <<>> THEN cp ELSE other[1]
BidiMirrored(units) == LET points == WebCodePoints(units) IN CodePointsToUnits([i \in DOMAIN points |-> BidiMirror(points[i])] \o <<>>)
\* Those letters as they show from left to right. A mark stays with its letter.
BidiShown(units) ==
  LET points == WebCodePoints(BidiMirrored(units))
      Step(acc, cp) == IF WebClassOf(BidiClasses, cp, "L") = "NSM" /\ acc.last # <<>> THEN [acc EXCEPT !.last = Append(@, cp)] ELSE [out |-> acc.last \o acc.out, last |-> <<cp>>]
      done == WebFold(Step, [out |-> <<>>, last |-> <<>>], points)
  IN CodePointsToUnits(done.last \o done.out)
