\* Tables (CSS Tables 3). A table's parts are boxes of the kind part, which only a table lays out.
TableGroups == {N("table-row-group"), N("table-header-group"), N("table-footer-group")}
TableParts == TableGroups \cup {N("table-row"), N("table-cell"), N("table-caption"), N("table-column"), N("table-column-group")}
TableIsTitled(box) == LayoutIsTable(box) /\ \E i \in DOMAIN box.kids : TableIsNamed(box.kids[i], {N("table-caption")})
LayoutIsTable(box) == box.k # "text" /\ box.k # "break" /\ box.k # "inline" /\ (IF box.k \in {"text", "break", "inline"} THEN FALSE ELSE box.display \in {N("table"), N("inline-table")})
TableIsPart(kid) == kid.k = "part"
TableIsNamed(kid, names) == IF kid.k = "part" THEN kid.display \in names ELSE FALSE
TableMade(display, v, kids) == [k |-> "part", node |-> Null, v |-> v, kids |-> kids, flow |-> "flow", display |-> display]
\* Wraps each run of kids that aren't among some parts in an anonymous part, and drops the space around the parts (§3.2).
TableFixed(kids, names, display, v) ==
  LET Inside(run) == IF display = N("table-cell") THEN <<TableMade(display, v, LayoutRuns(TableAdopted(run, v, FALSE), v))>> ELSE <<TableMade(display, v, TableFixed(run, {N("table-cell")}, N("table-cell"), v))>>
      Close(run) == IF \A i \in DOMAIN run : LayoutIsAllSpace(run[i]) THEN <<>> ELSE IF \A i \in DOMAIN run : LayoutIsVoid(run[i]) /\ (IF LayoutIsLoose(run[i]) THEN run[i].flow = "positioned" ELSE TRUE) THEN SelectSeq(run, LayoutIsLoose) ELSE Inside(run)
      done == WebFold(LAMBDA acc, kid : IF TableIsNamed(kid, names) THEN [out |-> acc.out \o Close(acc.run) \o <<kid>>, run |-> <<>>] ELSE [acc EXCEPT !.run = Append(@, kid)], [out |-> <<>>, run |-> <<>>], kids)
  IN done.out \o Close(done.run)
\* Where a cell keeps its content: what align-content says, or else vertical-align (CSS Align 3 §5.1.1).
TableWord(v) ==
  LET word == LayoutWord(v, N("align-content"))
  IN CASE v[N("align-content")] = N("normal") -> LayoutAlign(v) [] word \in {N("center"), N("space-around"), N("space-evenly")} -> N("middle")
       [] word \in {N("end"), N("flow-end"), N("flex-end")} \/ v[N("align-content")] = N("last baseline") -> N("bottom") [] word = N("baseline") -> word [] OTHER -> N("top")
\* Whether the lines of a cell are crossed with the table's rows. Its content fills the row then, and it's aligned across it.
TableIsCrossed(cell) == Len(cell.kids) = 1 /\ (IF Len(cell.kids) = 1 THEN cell.kids[1].node = Null /\ ModeIsCrossed(cell.kids[1]) ELSE FALSE)
\* The room for the lines of a crossed cell, which its height and its greatest height limit.
TableAcrossed(g, cell, extra) ==
  LET Of(name) == IF cell.node = Null THEN Absent ELSE LayoutSize(cell.v, name, Absent, extra)
      Least(acc, name) == IF Of(name) = Absent THEN acc ELSE LayoutMin(acc, Of(name))
  IN IF TableIsCrossed(cell) THEN [g EXCEPT !.across = WebFold(Least, @, <<N("height"), N("max-height")>>)] ELSE g
TableRootKids(kids, v) == TableFixed(kids, TableParts \ {N("table-cell")}, N("table-row"), v)
\* Wraps each run of parts that no table holds in an anonymous table.
TableAdopted(kids, v, isInline) ==
  LET Close(run) == LET whole == IF run # <<>> /\ LayoutIsBlank(run[Len(run)]) THEN SubSeq(run, 1, Len(run) - 1) ELSE run IN
        IF run = <<>> THEN <<>> ELSE <<[k |-> IF isInline THEN "atom" ELSE "block", node |-> Null, v |-> LayoutBare @@ v, kids |-> TableRootKids(whole, v), flow |-> "flow", display |-> N("table")]>>
      done == WebFold(LAMBDA acc, kid : IF TableIsPart(kid) \/ (acc.run # <<>> /\ LayoutIsBlank(kid)) THEN [acc EXCEPT !.run = Append(@, kid)] ELSE [out |-> acc.out \o Close(acc.run) \o <<kid>>, run |-> <<>>], [out |-> <<>>, run |-> <<>>], kids)
  IN IF \E i \in DOMAIN kids : TableIsPart(kids[i]) THEN done.out \o Close(done.run) ELSE kids
TableSpanOf(g, cell, name) ==
  LET n == IF cell.node = Null \/ cell.node.type = "pseudo" THEN Absent ELSE IF WebIsHtml(g.s, cell.node, {N("td"), N("th"), N("col"), N("colgroup")}) THEN WebParseInteger(WebAttrOr(g.s, cell.node, name, <<>>)) ELSE Absent IN
  IF n = Absent THEN 1 ELSE IF n.k # "int" THEN 1 ELSE IF n.i < 0 THEN 1 ELSE IF n.i = 0 THEN IF name = N("rowspan") THEN 0 ELSE 1 ELSE LayoutMin(n.i, 1000)
\* Column measures (§5.2), each [min, max, percent, pad, isFixed], whose percentages are in hundredths of a percent and don't include pad.
TablePart(v, name) == LET ts == CssTokensOf(v[name]) IN IF ts[1].t = "percentage" THEN NumToInt(MathFloor(NumMul(StrToNum(ts[1].raw), NumFromInt(100)))) ELSE Absent
TablePercent(v) == IF TablePart(v, N("width")) = Absent THEN 0 ELSE LayoutMin(TablePart(v, N("width")), LayoutOr(TablePart(v, N("max-width")), 1000000))
TableLeast(v, name, extra) == IF v = Absent THEN Absent ELSE LayoutSize(v, name, Absent, extra)
\* What a column's box asks for, whose width may come from its group.
TableColumnMeasure(entry, isFixed) ==
  LET v == IF entry.box.node = Null THEN Absent ELSE entry.box.v
      own == TableLeast(v, N("width"), 0)
      size == IF own # Absent \/ isFixed \/ entry.up = Absent THEN own ELSE TableLeast(IF entry.up.node = Null THEN Absent ELSE entry.up.v, N("width"), 0)
      least == LayoutOr(TableLeast(v, N("min-width"), 0), 0)
      most == TableLeast(v, N("max-width"), 0)
      asked == IF size = Absent THEN 0 ELSE IF most = Absent THEN size ELSE LayoutMin(size, most)
  IN [min |-> least, max |-> LayoutMax(least, asked), percent |-> IF v = Absent THEN 0 ELSE TablePercent(v), pad |-> 0, isFixed |-> size # Absent]
\* The table as [captions, rows, sections, ends, cells, columns, strips, origins, count]. A cell is [box, row, col, rows, cols, isAcross]. strips
\* has the boxes of columns and their groups with the columns that each has, and origins the columns that a cell starts in.
TableGrid(g, box) ==
  LET Of(names) == SelectSeq(box.kids, LAMBDA kid : TableIsNamed(kid, names))
      heads == Of({N("table-header-group")})
      feet == Of({N("table-footer-group")})
      bodies == SelectSeq(box.kids, LAMBDA kid : TableIsNamed(kid, {N("table-row"), N("table-row-group")}) \/ (heads # <<>> /\ TableIsNamed(kid, {N("table-header-group")}) /\ kid # heads[1]) \/ (feet # <<>> /\ TableIsNamed(kid, {N("table-footer-group")}) /\ kid # feet[1]))
      ordered == (IF heads = <<>> THEN <<>> ELSE <<heads[1]>>) \o bodies \o (IF feet = <<>> THEN <<>> ELSE <<feet[1]>>)
      sections == [i \in DOMAIN ordered |-> [box |-> ordered[i], rows |-> IF ordered[i].display = N("table-row") THEN <<ordered[i]>> ELSE SelectSeq(ordered[i].kids, LAMBDA kid : TableIsNamed(kid, {N("table-row")}))]] \o <<>>
      ends == [i \in DOMAIN sections |-> LayoutSum([k \in 1..i |-> Len(sections[k].rows)] \o <<>>)] \o <<>>
      rows == ConcatMap(sections, LAMBDA section : section.rows)
      \* Rows that follow each other outside of a group limit a rowspan together.
      isRow == [i \in DOMAIN ordered |-> ordered[i].display = N("table-row")]
      EndOf(row) == LET after == {ends[i] : i \in {k \in DOMAIN ends : ends[k] >= row /\ ~(isRow[k] /\ (IF k = Len(ends) THEN FALSE ELSE isRow[k + 1]))}} IN CHOOSE end \in after : \A other \in after : end <= other
      Put(row, state, cell) ==
        LET cols == TableSpanOf(g, cell, N("colspan"))
            asked == TableSpanOf(g, cell, N("rowspan"))
            tall == IF asked = 0 THEN EndOf(row) - row + 1 ELSE LayoutMin(asked, EndOf(row) - row + 1)
            Next[col \in 1..100000] == IF <<row, col>> \in state.taken THEN Next[col + 1] ELSE col
            col == Next[state.at]
        IN [cells |-> Append(state.cells, [box |-> cell, row |-> row, col |-> col, rows |-> tall, cols |-> cols, isAcross |-> cols > 1]), taken |-> state.taken \cup ((row..(row + tall - 1)) \X (col..(col + cols - 1))), at |-> col + cols]
      Fill(state, row) == WebFold(LAMBDA acc, cell : Put(row, acc, cell), [state EXCEPT !.at = 1], SelectSeq(rows[row].kids, LAMBDA kid : TableIsNamed(kid, {N("table-cell")})))
      done == WebFold(Fill, [cells |-> <<>>, taken |-> {}, at |-> 1], [i \in DOMAIN rows |-> i] \o <<>>)
      Spans(one, up) == [i \in 1..TableSpanOf(g, one, N("span")) |-> [box |-> one, up |-> up]] \o <<>>
      Columns(kid) == IF kid.display = N("table-column") THEN Spans(kid, Absent)
                      ELSE LET own == SelectSeq(kid.kids, LAMBDA one : TableIsNamed(one, {N("table-column")})) IN IF own = <<>> THEN Spans(kid, Absent) ELSE ConcatMap(own, LAMBDA one : Spans(one, kid))
      columns == ConcatMap(Of({N("table-column"), N("table-column-group")}), Columns)
      Strip(acc, kid) ==
        LET inner == IF kid.display = N("table-column") THEN <<>> ELSE SelectSeq(kid.kids, LAMBDA one : TableIsNamed(one, {N("table-column")}))
            Each(state, one) == LET last == state.at + TableSpanOf(g, one, N("span")) IN [at |-> last, out |-> Append(state.out, [box |-> one, from |-> state.at + 1, to |-> last])]
            nested == WebFold(Each, [at |-> acc.at, out |-> <<>>], IF inner = <<>> THEN <<kid>> ELSE inner)
        IN [at |-> nested.at, out |-> acc.out \o (IF inner = <<>> THEN <<>> ELSE <<[box |-> kid, from |-> acc.at + 1, to |-> nested.at]>>) \o nested.out]
      count == WebFold(LAMBDA acc, cell : LayoutMax(acc, cell.col + cell.cols - 1), Len(columns), done.cells)
      \* A column that no box defines is a part of the one before if both have the same cells (CSS Tables 3 §3.3.2).
      starts == {done.cells[i].col : i \in DOMAIN done.cells}
      stops == {done.cells[i].col + done.cells[i].cols - 1 : i \in DOMAIN done.cells}
      merged == IF TableIsFixed(box) THEN {} ELSE {col \in (Len(columns) + 1)..count : col \notin starts /\ (col - 1) \notin stops}
      At(col) == col - Cardinality({one \in merged : one <= col})
      Narrowed(cell) == [cell EXCEPT !.col = At(@), !.cols = At(cell.col + @ - 1) - At(cell.col) + 1]
      cells == IF merged = {} THEN done.cells ELSE [i \in DOMAIN done.cells |-> Narrowed(done.cells[i])] \o <<>>
      made ==
     [captions |-> Of({N("table-caption")}), rows |-> rows, sections |-> sections, ends |-> ends, cells |-> cells, columns |-> columns,
      strips |-> WebFold(Strip, [at |-> 0, out |-> <<>>], Of({N("table-column"), N("table-column-group")})).out,
      \* A row's missing cells start in their columns too.
      origins |-> {At(col) : col \in {one \in 1..count : one \in starts \/ \E row \in DOMAIN rows : <<row, one>> \notin done.taken}}, count |-> count - Cardinality(merged)]
  IN IF TableIsCollapsed(box) THEN made @@ [rims |-> TableRims(box, made)] ELSE made
TableIsCollapsed(box) == box.v[N("border-collapse")] = N("collapse")
TableSpacing(box) ==
  LET words == WebSplit(box.v[N("border-spacing")], 1, 1, <<>>)
      Size(word) == LayoutOr(LayoutLength(N("width"), word, Absent), 0)
  IN IF TableIsCollapsed(box) THEN <<0, 0>> ELSE <<Size(words[1]), Size(words[Len(words)])>>
TableNone == [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]
TableOwn(box) == IF box.node = Null THEN TableNone ELSE LayoutEdges(box.v, 0)
\* The edges of a cell: in the collapsed mode, half of the widest border on each side (§4.4).
TableCellEdges(box, grid, cell, base) ==
  LET own == IF cell.box.node = Null THEN TableNone ELSE LayoutEdges(cell.box.v, base)
      rows == cell.row..(cell.row + cell.rows - 1)
      cols == cell.col..(cell.col + cell.cols - 1)
      begin == TableHalf(grid.rims.along, {cell.col - 1} \X rows)
      end == TableHalf(grid.rims.along, {cell.col + cell.cols - 1} \X rows)
      isRight == box.v[N("direction")] = N("rtl")
      joined == <<TableHalf(grid.rims.across, {cell.row - 1} \X cols), IF isRight THEN begin ELSE end, TableHalf(grid.rims.across, {cell.row + cell.rows - 1} \X cols), IF isRight THEN end ELSE begin>>
  IN [margin |-> <<0, 0, 0, 0>>, padding |-> own.padding, border |-> IF TableIsCollapsed(box) THEN joined ELSE own.border]
\* The edges of the grid box, whose collapsed borders are half of the widest ones along each side.
TableEdges(g, box, grid, room) ==
  LET own == IF box.node = Null THEN TableNone ELSE LayoutEdges(box.v, room)
      rows == 1..Len(grid.rows)
      cols == 1..grid.count
      begin == TableHalf(grid.rims.along, {0} \X rows)
      end == TableHalf(grid.rims.along, {grid.count} \X rows)
      isRight == box.v[N("direction")] = N("rtl")
      joined == <<TableHalf(grid.rims.across, {0} \X cols), IF isRight THEN begin ELSE end, TableHalf(grid.rims.across, {Len(grid.rows)} \X cols), IF isRight THEN end ELSE begin>>
  IN IF TableIsCollapsed(box) THEN [margin |-> own.margin, padding |-> <<0, 0, 0, 0>>, border |-> IF rows = {} \/ cols = {} THEN own.border ELSE joined] ELSE own

\* A cell's outer measures.
TableCellMeasure(g, box, grid, cell, isFixed) ==
  LET edges == TableCellEdges(box, grid, cell, 0)
      extra == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      v == IF cell.box.node = Null THEN Absent ELSE cell.box.v
      span == IF isFixed THEN <<0, 0>> ELSE LayoutSpan([isCelled |-> TRUE] @@ TableAcrossed(g, cell.box, LayoutInset(edges, 1) + LayoutInset(edges, 3)), cell.box)
      least == LayoutOr(TableLeast(v, N("min-width"), extra), 0)
      size == TableLeast(v, N("width"), extra)
      most == TableLeast(v, N("max-width"), extra)
      \* In quirks mode, a cell that doesn't wrap is as wide as it asks to be (Quirks Mode §3.9).
      isUnwrapped == g.quirks = "quirks" /\ size # Absent /\ (IF cell.box.node = Null THEN FALSE ELSE IF cell.box.node.type = "pseudo" THEN FALSE ELSE WebIsHtml(g.s, cell.box.node, {N("td"), N("th")}) /\ WebHasAttr(g.s, cell.box.node, N("nowrap")))
      bound == IF most = Absent THEN Absent ELSE LayoutMax(most, least)
      Bounded(wide) == IF bound = Absent THEN wide ELSE LayoutMin(wide, bound)
      low == IF isFixed THEN 0 ELSE Bounded(LayoutMax(least, IF isUnwrapped THEN LayoutMax(size, span[1]) ELSE span[1]))
      percent == IF v = Absent THEN 0 ELSE TablePercent(v)
      pad == IF ~isFixed \/ percent = 0 THEN 0 ELSE IF v[N("box-sizing")] = N("content-box") THEN extra ELSE 0
  IN [min |-> IF isFixed THEN 0 ELSE low + extra, max |-> IF isFixed /\ size = Absent THEN pad ELSE LayoutMax(low, Bounded(LayoutOr(size, span[2]))) + extra, percent |-> percent, pad |-> pad, isFixed |-> size # Absent]
TableShare(total, part, whole) == IF whole = 0 THEN 0 ELSE LayoutUnits(NumDiv(NumMul(LayoutNum(total), NumFromInt(part)), NumFromInt(whole)))
TableIsFixed(box) == box.v[N("table-layout")] = N("fixed") /\ box.node # Null /\ (IF box.node = Null THEN FALSE ELSE box.v[N("width")] \notin {N("auto"), N("max-content")} \/ N("width") \in DOMAIN box.v[N("-calcs")])
TableMeasures(g, box, grid) ==
  LET isFixed == TableIsFixed(box)
      gap == TableSpacing(box)[1]
      cells == IF isFixed THEN SelectSeq(grid.cells, LAMBDA cell : cell.row = 1) ELSE grid.cells
      none == [min |-> 0, max |-> 0, percent |-> 0, pad |-> 0, isFixed |-> FALSE]
      \* What isn't fixed gives a fixed column only its least width.
      Join(one, other) ==
        LET Most(own) == IF (one.isFixed \/ other.isFixed) /\ ~own.isFixed THEN own.min ELSE own.max IN
        IF isFixed /\ one.isFixed THEN one
        ELSE [min |-> LayoutMax(one.min, other.min), max |-> LayoutMax(Most(one), Most(other)), percent |-> LayoutMax(one.percent, other.percent), pad |-> IF other.percent > one.percent THEN other.pad ELSE one.pad, isFixed |-> one.isFixed \/ other.isFixed]
      singles == WebFold(LAMBDA acc, cell : IF ~cell.isAcross THEN [acc EXCEPT ![cell.col] = Join(@, TableCellMeasure(g, box, grid, cell, isFixed))] ELSE acc,
                         [i \in 1..grid.count |-> IF i > Len(grid.columns) THEN none ELSE TableColumnMeasure(grid.columns[i], isFixed)] \o <<>>, cells)
      Own(cell) == cell.col..(cell.col + cell.cols - 1)
      \* In the fixed mode, a cell across columns gives an equal share to those without a width.
      Split(acc, cell) ==
        LET measure == TableCellMeasure(g, box, grid, cell, TRUE)
            wide == LayoutMax(measure.max - gap * (cell.cols - 1), 0)
            Shared(i) == IF acc[i].isFixed THEN acc[i] ELSE IF measure.isFixed THEN [acc[i] EXCEPT !.isFixed = TRUE, !.max = wide \div cell.cols + (IF i = cell.col + cell.cols - 1 THEN wide % cell.cols ELSE 0)]
                         ELSE IF acc[i].percent # 0 THEN acc[i] ELSE [acc[i] EXCEPT !.percent = measure.percent \div cell.cols]
        IN [i \in DOMAIN acc |-> IF i \in Own(cell) THEN Shared(i) ELSE acc[i]] \o <<>>
      \* In the auto mode, its widths go to its columns as a table's width does.
      Spread(acc, cell) ==
        LET measure == TableCellMeasure(g, box, grid, cell, FALSE)
            part == SubSeq(acc, cell.col, cell.col + cell.cols - 1)
            spacing == gap * (cell.cols - 1)
            free == Cardinality({i \in DOMAIN part : part[i].percent = 0})
            asked == LayoutMax(measure.percent - LayoutSum([i \in DOMAIN part |-> part[i].percent] \o <<>>), 0)
            weight == LayoutSum([i \in DOMAIN part |-> IF part[i].percent = 0 THEN part[i].max ELSE 0] \o <<>>)
            shared == IF asked = 0 THEN part ELSE [i \in DOMAIN part |-> IF part[i].percent # 0 THEN part[i] ELSE [part[i] EXCEPT !.percent = IF weight = 0 THEN asked \div free ELSE TableShare(asked, part[i].max, weight)]] \o <<>>
            origins == {i \in DOMAIN part : (cell.col + i - 1) \in grid.origins}
            lows == TableWidths(shared, LayoutMax(measure.min - spacing, 0), origins, TRUE)
            grown == [i \in DOMAIN part |-> [shared[i] EXCEPT !.min = LayoutMax(@, lows[i])]] \o <<>>
            highs == TableWidths(grown, LayoutMax(measure.max - spacing, 0), origins, measure.isFixed)
        IN [i \in DOMAIN acc |-> IF i \in Own(cell) THEN LET k == i - cell.col + 1 IN [grown[k] EXCEPT !.max = LayoutMax(LayoutMax(@, grown[k].min), highs[k])] ELSE acc[i]] \o <<>>
      sorted == SortSeq(SelectSeq(cells, LAMBDA cell : cell.isAcross), LAMBDA one, other : LexLess(<<one.cols, one.col, one.row>>, <<other.cols, other.col, other.row>>))
      all == IF isFixed THEN WebFold(Split, singles, sorted) ELSE WebFold(Spread, singles, sorted)
      total == LayoutSum([i \in DOMAIN all |-> all[i].percent] \o <<>>)
      Capped(acc, one) == LET percent == LayoutMin(one.percent, 10000 - acc.used) IN [used |-> acc.used + percent, out |-> Append(acc.out, [one EXCEPT !.percent = percent, !.max = LayoutMax(@, one.min)])]
  IN IF ~isFixed THEN WebFold(Capped, [used |-> 0, out |-> <<>>], all).out ELSE IF total <= 10000 THEN all ELSE [i \in DOMAIN all |-> [all[i] EXCEPT !.percent = (@ * 10000) \div total]] \o <<>>
\* The widths of the columns that fill a width (§5.4), which only a cell across columns that has no width of its own can leave unfilled.
TableWidths(columns, whole, origins, isFilled) ==
  LET count == Len(columns)
      Percented(one) == LayoutMax(TableShare(whole, one.percent, 10000), one.min)
      Guess(k) == [i \in DOMAIN columns |->
        LET one == columns[i] IN CASE k = 1 -> one.min [] one.percent # 0 -> Percented(one) [] k = 2 -> one.min [] k = 3 -> IF one.isFixed THEN one.max ELSE one.min [] OTHER -> one.max] \o <<>>
      guesses == [k \in 1..4 |-> Guess(k)] \o <<>>
      sums == [k \in 1..4 |-> LayoutSum(guesses[k])] \o <<>>
      Blend(low, high, extra, room) ==
        WebFold(LAMBDA acc, i : LET run == acc.run + high[i] - low[i] IN LET upto == TableShare(extra, run, room) IN [run |-> run, upto |-> upto, out |-> Append(acc.out, low[i] + upto - acc.upto)], [run |-> 0, upto |-> 0, out |-> <<>>], [i \in 1..count |-> i] \o <<>>).out
      k == IF whole <= sums[1] THEN 1 ELSE IF whole <= sums[2] THEN 2 ELSE IF whole <= sums[3] THEN 3 ELSE IF whole <= sums[4] THEN 4 ELSE 5
      top == guesses[4]
      begun == {i \in origins : columns[i].percent = 0 /\ ~columns[i].isFixed}
      fulls == {i \in begun : top[i] > 0}
      pixels == {i \in DOMAIN columns : columns[i].percent = 0 /\ columns[i].isFixed}
      percents == {i \in DOMAIN columns : columns[i].percent # 0}
      Weighted(own, Weight(_)) == Blend(top, [i \in 1..count |-> top[i] + (IF i \in own THEN Weight(i) ELSE 0)] \o <<>>, whole - sums[4], LayoutSum([i \in 1..count |-> IF i \in own THEN Weight(i) ELSE 0] \o <<>>))
  IN IF count = 0 THEN <<>> ELSE IF k = 1 THEN guesses[1] ELSE IF k < 5 THEN Blend(guesses[k - 1], guesses[k], whole - sums[k - 1], sums[k] - sums[k - 1])
     ELSE IF fulls # {} THEN Weighted(fulls, LAMBDA i : top[i]) ELSE IF begun # {} THEN Weighted(begun, LAMBDA i : 1) ELSE IF isFilled /\ {i \in pixels : top[i] > 0} # {} THEN Weighted(pixels, LAMBDA i : top[i])
     ELSE IF percents # {} THEN Weighted(percents, LAMBDA i : columns[i].percent) ELSE IF ~isFilled THEN top ELSE IF origins # {} THEN Weighted(origins, LAMBDA i : 1) ELSE Weighted(DOMAIN columns, LAMBDA i : 1)
\* The same in the fixed mode, where columns with a width come first, then percentages, then the others.
TableFixedWidths(columns, whole) ==
  LET count == Len(columns)
      percents == {i \in 1..count : columns[i].percent # 0}
      pixels == {i \in 1..count : columns[i].percent = 0 /\ columns[i].isFixed /\ columns[i].max > 0}
      naughts == {i \in 1..count : columns[i].percent = 0 /\ columns[i].isFixed /\ columns[i].max = 0}
      autos == (1..count) \ (percents \cup pixels \cup naughts)
      rest == IF naughts = 1..count THEN naughts ELSE autos
      Total(own, Of(_)) == LayoutSum([i \in 1..count |-> IF i \in own THEN Of(i) ELSE 0] \o <<>>)
      Share(i) == LayoutMax(columns[i].min, TableShare(whole, columns[i].percent, 10000) + columns[i].pad)
      Wide(i) == columns[i].max
      shares == Total(percents, Share)
      wides == Total(pixels, Wide)
      left == LayoutMax(whole - shares, 0)
      Pixel(i) == IF (wides < left /\ autos = {}) \/ wides > whole THEN TableShare(left, Wide(i), wides) ELSE Wide(i)
      room == LayoutMax(whole - Total(pixels, Pixel), 0)
      Percent(i) == IF room = 0 THEN 0 ELSE IF shares = 0 THEN room \div Cardinality(percents) ELSE IF (shares < room /\ autos = {}) \/ shares > room THEN TableShare(room, Share(i), shares) ELSE Share(i)
      spare == LayoutMax(room - Total(percents, Percent), 0)
      made == [i \in 1..count |-> IF i \in pixels THEN Pixel(i) ELSE IF i \in percents THEN Percent(i) ELSE IF i \in rest THEN spare \div Cardinality(rest) ELSE 0] \o <<>>
      ends == IF rest # {} THEN rest ELSE IF percents # {} THEN percents ELSE pixels
      over == whole - LayoutSum(made)
  IN IF ends = {} \/ over <= 0 THEN made ELSE [made EXCEPT ![CHOOSE i \in ends : \A other \in ends : other <= i] = @ + over]
TableCaptionSpan(g, grid) == WebFold(LAMBDA acc, caption : LET span == LayoutOuterSpan(g, [caption EXCEPT !.k = "block"]) IN LayoutMax(acc, span[1]), 0, grid.captions)
\* Whether a table's width and height are without its collapsed borders, and how wide those are where its own borders aren't.
TableIsBare(box) == IF ~TableIsCollapsed(box) \/ box.node = Null THEN FALSE ELSE box.v[N("box-sizing")] = N("content-box")
TableOver(g, box) ==
  LET edges == TableEdges(g, box, TableGrid(g, box), 0)
      own == TableOwn(box)
  IN IF ~TableIsBare(box) THEN 0 ELSE LayoutInset(edges, 2) + LayoutInset(edges, 4) - LayoutInset(own, 2) - LayoutInset(own, 4)
\* The least and most content widths of a table.
TableIsHeld(g, box) ==
  LET ups == IF box.node = Null THEN <<>> ELSE Tail(LayoutUps(g.s, box.node)) IN
  \E i \in DOMAIN ups : LayoutValues(g, ups[i])[N("display")] \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes"), N("table-cell")}
TableSpan(g, box, isPlaced) ==
  LET grid == TableGrid(g, box)
      edges == TableEdges(g, box, grid, 0)
      own == TableOwn(box)
      \* What the collapsed borders take is in the content, since the box's own borders are added outside.
      shift == IF TableIsCollapsed(box) THEN LayoutInset(edges, 2) + LayoutInset(edges, 4) - LayoutInset(own, 2) - LayoutInset(own, 4) ELSE 0
      columns == TableMeasures(g, box, grid)
      spacing == IF grid.count = 0 THEN 0 ELSE TableSpacing(box)[1] * (grid.count + 1)
      isFixed == TableIsFixed(box)
      low == LayoutSum([i \in DOMAIN columns |-> IF isFixed /\ columns[i].isFixed /\ columns[i].percent = 0 THEN columns[i].max ELSE columns[i].min] \o <<>>) + spacing + shift
      high == LayoutSum([i \in DOMAIN columns |-> columns[i].max] \o <<>>) + spacing + shift
      \* A percentage column asks for a table wide enough for it, but asks nothing of a cell, a flex container or a grid around the table (https://github.com/w3c/csswg-drafts/issues/3336).
      isQuiet == box.v[N("width")] = N("max-content") \/ (~isPlaced /\ ("isCelled" \in DOMAIN g \/ TableIsHeld(g, box)))
      Ask(acc, one) == IF one.percent = 0 THEN acc ELSE LayoutMax(acc, LayoutMin(TableShare(one.max - one.pad, 10000, one.percent), LayoutLimit) + spacing + shift)
      \* The columns without a percentage ask for what makes them fit in the share that the others leave.
      shares == LayoutSum([i \in DOMAIN columns |-> columns[i].percent] \o <<>>)
      rest == LayoutSum([i \in DOMAIN columns |-> IF columns[i].percent = 0 THEN columns[i].max ELSE 0] \o <<>>)
      asking == IF shares = 0 \/ rest = 0 THEN high ELSE IF shares >= 10000 THEN LayoutLimit ELSE LayoutMax(high, LayoutMin(TableShare(rest, 10000, 10000 - shares), LayoutLimit) + spacing + shift)
      caption == TableCaptionSpan(g, grid) - LayoutInset(own, 2) - LayoutInset(own, 4)
  IN <<LayoutMax(low, caption), LayoutMax(IF isFixed /\ ~isPlaced /\ FetchFind(box.v[N("width")], <<37>>, 1) # 0 THEN LayoutLimit ELSE IF isQuiet THEN high ELSE WebFold(Ask, asking, columns), LayoutMax(low, caption))>>

\* Boxes in a cell with a height of its own, where replaced boxes always take their percentages of it.
TableKnown(kids, tall) ==
  [i \in DOMAIN kids |->
    LET kid == kids[i] IN
    IF kid.k \in {"text", "break"} THEN kid ELSE IF kid.k = "inline" THEN [kid EXCEPT !.kids = TableKnown(@, tall)] ELSE IF kid.k \notin {"block", "atom"} THEN kid
    ELSE IF kid.node = Null THEN IF LayoutIsTable(kid) THEN kid ELSE [kid EXCEPT !.kids = TableKnown(@, tall)] ELSE IF kid.display = N("embedded") THEN LayoutSettledIn(kid, Absent, tall) ELSE kid] \o <<>>
\* Boxes in a cell of which those that scroll in a share of its height ask for no room in it.
TableLoose(kids) ==
  [i \in DOMAIN kids |->
    LET kid == kids[i]
        IsShare(v) == v[N("overflow-y")] \in {N("auto"), N("scroll")} /\ LayoutLength(N("height"), v[N("height")], Absent) = Absent /\ LayoutLength(N("height"), v[N("height")], 0) # Absent
    IN IF kid.k \notin {"block", "atom"} THEN kid ELSE IF kid.node = Null THEN IF LayoutIsTable(kid) THEN kid ELSE [kid EXCEPT !.kids = TableLoose(@)] ELSE IF kid.display # N("embedded") /\ IsShare(kid.v) THEN [kid EXCEPT !.v[N("height")] = N("0px")] ELSE kid] \o <<>>

\* Lays a table out with its border box at a place, for a content width that its box asks for.
\* The rows and columns that aren't visible (https://drafts.csswg.org/css-tables-3/#visibility-collapse-track-rendering), which take their space away once it's known.
TableGone(grid) ==
  LET IsGone(part) == part.v[N("visibility")] = N("collapse")
      In(i) == {row \in (grid.ends[i] - Len(grid.sections[i].rows) + 1)..grid.ends[i] : IsGone(grid.sections[i].box) \/ IsGone(grid.rows[row])}
  IN [rows |-> UNION {In(i) : i \in DOMAIN grid.sections}, cols |-> UNION {IF IsGone(grid.strips[i].box) THEN grid.strips[i].from..grid.strips[i].to ELSE {} : i \in DOMAIN grid.strips}]
\* Where a track begins, and how far some tracks reach.
TableBefore(sizes, gone, i, gap) == LayoutSum([k \in 1..(i - 1) |-> IF k \in gone THEN 0 ELSE sizes[k] + gap] \o <<>>) + gap
TableAcross(sizes, gone, from, count, gap) ==
  LET shown == SelectSeq([k \in 1..count |-> from + k - 1] \o <<>>, LAMBDA k : k \notin gone)
  IN IF shown = <<>> THEN 0 ELSE LayoutSum([k \in DOMAIN shown |-> sizes[shown[k]]] \o <<>>) + gap * (Len(shown) - 1)
\* The sections with rows, as [box, first, count]. Rows that follow each other outside of a group make one.
TableParted(grid) ==
  WebFold(LAMBDA acc, i :
    LET section == grid.sections[i]
        isJoined == section.box.display = N("table-row") /\ (IF acc = <<>> THEN FALSE ELSE acc[Len(acc)].box.display = N("table-row") /\ (IF i = 1 THEN FALSE ELSE grid.sections[i - 1].box.display = N("table-row")))
    IN IF section.rows = <<>> THEN acc ELSE IF isJoined THEN [acc EXCEPT ![Len(acc)].count = @ + 1] ELSE Append(acc, [box |-> section.box, first |-> grid.ends[i] - Len(section.rows) + 1, count |-> Len(section.rows)]),
    <<>>, [i \in DOMAIN grid.sections |-> i] \o <<>>)
\* Sizes of which some share an amount by their weights, or equally without any. The last one takes what rounding leaves.
TableGiven(sizes, own, amount, Weight(_)) ==
  LET total == LayoutSum([i \in DOMAIN sizes |-> IF i \in own THEN Weight(i) ELSE 0] \o <<>>)
      Portion(i) == IF i \notin own THEN 0 ELSE IF total = 0 THEN amount \div Cardinality(own) ELSE TableShare(amount, Weight(i), total)
      last == CHOOSE i \in own : \A other \in own : other <= i
      over == amount - LayoutSum([i \in DOMAIN sizes |-> Portion(i)] \o <<>>)
  IN IF own = {} THEN sizes ELSE [i \in DOMAIN sizes |-> sizes[i] + Portion(i) + (IF i = last THEN over ELSE 0)] \o <<>>
TableIsSooner(one, other) ==
  LET IsWithin(inner, outer) == inner.row >= outer.row /\ inner.row + inner.rows <= outer.row + outer.rows
  IN IF one.row = other.row /\ one.rows = other.rows THEN one.outer > other.outer ELSE IF IsWithin(one, other) THEN TRUE ELSE IF IsWithin(other, one) THEN FALSE ELSE one.row < other.row
\* Rows as [h, percent, isHeld, isBegun] that share a height with a cell across them, their section or the table (https://github.com/w3c/csswg-drafts/issues/4418).
\* Percentages are of base. isBegun says whether a cell across rows starts in one.
TableRowsGrown(rows, first, count, whole, base, gap, isSpan) ==
  LET own == first..(first + count - 1)
      tops == [i \in DOMAIN rows |-> rows[i].h] \o <<>>
      Missing(i) == IF base = Absent \/ rows[i].percent = 0 THEN 0 ELSE LayoutMax(TableShare(base, rows[i].percent, 10000) - tops[i], 0)
      Sum(sizes) == LayoutSum([i \in DOMAIN rows |-> IF i \in own THEN sizes[i] ELSE 0] \o <<>>)
      room == whole - gap * (count - 1) - Sum(tops)
      short == {i \in own : Missing(i) > 0}
      empty == {i \in own : tops[i] = 0} \ short
      held == {i \in own : rows[i].isHeld /\ (rows[i].percent = 0 \/ base # Absent)}
      free == own \ (empty \cup held)
      lacking == LayoutSum([i \in DOMAIN rows |-> IF i \in short THEN Missing(i) ELSE 0] \o <<>>)
      near == TableGiven(tops, short, LayoutMin(lacking, room), Missing)
      rest == room - (IF short = {} THEN 0 ELSE LayoutMin(lacking, room))
      begun == IF isSpan THEN {i \in own \ {first} : rows[i].isBegun} ELSE {}
      Even(_i) == 1
      Now(i) == near[i]
      done == IF rest <= 0 THEN near ELSE IF begun # {} THEN TableGiven(near, begun, rest, Even) ELSE IF free # {} THEN TableGiven(near, free, rest, Now)
              ELSE IF isSpan /\ empty = own THEN [near EXCEPT ![first + count - 1] = @ + rest]
              ELSE IF ~isSpan /\ empty # {} THEN TableGiven(near, IF empty \subseteq held THEN empty ELSE empty \ held, rest, Even)
              ELSE TableGiven(near, own \ empty, rest, Now)
  IN IF room <= 0 THEN rows ELSE [i \in DOMAIN rows |-> [rows[i] EXCEPT !.h = done[i]]] \o <<>>
\* The heights of sections given as [h, percent, isHeld, isBody] that share a table's.
TableSectionsGrown(sections, whole) ==
  LET all == DOMAIN sections
      tops == [i \in all |-> sections[i].h] \o <<>>
      Share(i) == IF sections[i].percent = 0 THEN tops[i] ELSE LayoutMax(tops[i], TableShare(whole, sections[i].percent, 10000))
      Missing(i) == Share(i) - tops[i]
      lacking == LayoutSum([i \in all |-> Missing(i)] \o <<>>)
      percents == {i \in all : sections[i].percent # 0}
      near == IF lacking = 0 THEN tops ELSE TableGiven(tops, percents, LayoutMin(lacking, LayoutMax(whole - LayoutSum(tops), 0)), Missing)
      rest == whole - LayoutSum(near)
      bodies == IF \E i \in all : sections[i].isBody THEN {i \in all : sections[i].isBody} ELSE all
      autos == {i \in bodies \ percents : ~sections[i].isHeld}
      Now(i) == near[i]
  IN IF rest <= 0 THEN near ELSE TableGiven(near, IF autos # {} THEN autos ELSE IF bodies \ percents # {} THEN bodies \ percents ELSE bodies, rest, Now)
TablePlace(g, box, x, y, w, h, floats, room) ==
  LET grid == TableGrid(g, box)
      gone == TableGone(grid)
      edges == TableEdges(g, box, grid, room)
      own == IF box.node = Null THEN TableNone ELSE LayoutEdges(box.v, room)
      gaps == IF grid.count = 0 THEN <<0, 0>> ELSE TableSpacing(box)
      span == TableSpan(g, box, TRUE)
      broad == LayoutMax(w, span[1]) + LayoutInset(own, 2) + LayoutInset(own, 4)
      columns == TableMeasures(g, box, grid)
      spread == broad - LayoutInset(edges, 2) - LayoutInset(edges, 4) - gaps[1] * (grid.count + 1)
      widths == IF TableIsFixed(box) THEN TableFixedWidths(columns, LayoutMax(spread, 0)) ELSE TableWidths(columns, spread, grid.origins, TRUE)
      isRight == box.v[N("direction")] = N("rtl")
      whole == broad - LayoutSum([col \in 1..grid.count |-> IF col \in gone.cols THEN widths[col] + gaps[1] ELSE 0] \o <<>>)
      inner == whole - LayoutInset(edges, 2) - LayoutInset(edges, 4)
      Captioned(state, caption) ==
        LET margins == LayoutEdges(caption.v, whole)
            boxed == [caption EXCEPT !.k = "block", !.flow = "float"]
            left == LayoutOr(margins.margin[4], 0)
            size == LayoutBlockWidth(g, box, [boxed EXCEPT !.flow = "flow"], margins, whole, Absent)
            placed == LayoutPlace(g, boxed, x + size.x, state.y + LayoutOr(margins.margin[1], 0), size.w, LayoutBlockHeight(g, boxed, margins, size.w, Absent), <<>>, whole)
            joined == IF box.node = Null \/ left # left THEN <<>> ELSE LET one == placed.frags[1] IN <<LayoutBorderBox(box.node, one.x - one.margin[4], one.y - one.margin[1], one.w + one.margin[2] + one.margin[4], one.h + one.margin[1] + one.margin[3])>>
            spare == whole - size.x - size.w - LayoutInset(margins, 2) - LayoutInset(margins, 4)
            sides == <<LayoutOr(margins.margin[1], 0), LayoutOr(margins.margin[2], spare), LayoutOr(margins.margin[3], 0), LayoutOr(margins.margin[4], size.x)>>
            moved == LayoutMoved(boxed, [placed EXCEPT !.frags = LayoutMargined(@, sides)], whole, Absent)
        IN [y |-> placed.bottom + LayoutOr(margins.margin[3], 0), frags |-> state.frags \o moved.frags, own |-> state.own \o joined, pending |-> state.pending \o moved.pending]
      IsLow(caption) == caption.v[N("caption-side")] = N("bottom")
      none == [y |-> y, frags |-> <<>>, own |-> <<>>, pending |-> <<>>]
      upper == WebFold(Captioned, none, SelectSeq(grid.captions, LAMBDA caption : ~IsLow(caption)))
      top == upper.y
      left == x + LayoutInset(edges, 4)
      start == top + LayoutInset(edges, 1)
      \* Whether the cells have a height to take shares of, also where the table's own is a share of nothing (CSS Tables 3 §3.10.6).
      isTall == h # Absent \/ (IF box.node = Null THEN FALSE ELSE LayoutLength(N("height"), box.v[N("height")], 0) # Absent)
      Tall(filled) == WebFold(LAMBDA acc, one : LayoutMax(acc, one.y + one.h), filled.bottom + LayoutCollapsed(filled.trail), filled.floats)
      \* A cell's content laid out at the width of its columns, as [edges, w, natural, base, asked].
      Measured(cell) ==
        LET sides == TableCellEdges(box, grid, cell, LayoutMax(spread + gaps[1] * (grid.count - 1), 0))
            wide == LayoutMax(TableAcross(widths, {}, cell.col, cell.cols, gaps[1]) - LayoutInset(sides, 2) - LayoutInset(sides, 4), 0)
            extra == LayoutInset(sides, 1) + LayoutInset(sides, 3)
            asked == IF cell.box.node = Null THEN Absent ELSE LayoutSize(IF g.quirks = "quirks" THEN (N("box-sizing") :> N("border-box")) @@ cell.box.v ELSE cell.box.v, N("height"), Absent, extra)
            known == IF asked = Absent THEN cell.box ELSE [cell.box EXCEPT !.kids = TableKnown(@, asked)]
            filled == LayoutFill([TableAcrossed(StripFree(g), cell.box, extra) EXCEPT !.tall = Absent, !.isUntabled = FALSE], IF ~isTall /\ asked = Absent THEN known ELSE [known EXCEPT !.kids = TableLoose(@)], 0, 0, wide, Absent, <<>>, FALSE)
            tall == Tall(filled)
            first == IF LayoutIsBaseless(cell.box) THEN Absent ELSE filled.first
        IN [cell EXCEPT !.box = known] @@ [edges |-> sides, w |-> wide, content |-> tall, isHollow |-> tall = 0 /\ first = Absent, base |-> LayoutInset(sides, 1) + LayoutOr(first, tall), outer |-> LayoutMax(tall, LayoutOr(asked, 0)) + extra, isAsked |-> asked # Absent]
      cells == [i \in DOMAIN grid.cells |-> Measured(grid.cells[i])] \o <<>>
      \* A cell without contents has its baseline at its own end (CSS 2 §17.5.3), which leaves the others where they are.
      IsBased(cell) == ~cell.isHollow /\ ~TableIsCrossed(cell.box) /\ (cell.box.node = Null \/ TableWord(cell.box.v) \notin {N("top"), N("middle"), N("bottom")})
      In(row) == SelectSeq(cells, LAMBDA cell : cell.row = row)
      RowBase(row) == WebFold(LAMBDA acc, cell : IF IsBased(cell) THEN LayoutMax(acc, cell.base) ELSE acc, 0, In(row))
      RowAsked(row) == IF grid.rows[row].node = Null THEN Absent ELSE LayoutSize(grid.rows[row].v, N("height"), Absent, 0)
      RowLeast(row) == WebFold(LAMBDA acc, cell : IF cell.rows > 1 THEN acc ELSE LayoutMax(acc, cell.outer + (IF IsBased(cell) THEN RowBase(row) - cell.base ELSE 0)), LayoutOr(RowAsked(row), 0), In(row))
      Part(part) == IF part.node = Null THEN 0 ELSE LayoutOr(TablePart(part.v, N("height")), 0)
      Rowed(row) ==
        LET mine == SelectSeq(In(row), LAMBDA cell : cell.rows = 1)
            percent == WebFold(LAMBDA acc, cell : LayoutMax(acc, Part(cell.box)), Part(grid.rows[row]), mine)
        IN [h |-> RowLeast(row), percent |-> percent, isHeld |-> percent # 0 \/ RowAsked(row) # Absent \/ (\E i \in DOMAIN mine : mine[i].isAsked), isBegun |-> \E i \in DOMAIN cells : cells[i].row = row /\ cells[i].rows > 1]
      gap == TableSpacing(box)[2]
      parts == TableParted(grid)
      Rows(acc, part) ==
        LET first == part.first
            Limited(state, row) == LET percent == LayoutMin(state[row].percent, 10000 - LayoutSum([k \in 1..(row - first) |-> state[first + k - 1].percent] \o <<>>)) IN [state EXCEPT ![row].percent = percent]
            capped == WebFold(Limited, acc, [k \in 1..part.count |-> first + k - 1] \o <<>>)
            across == SortSeq(SelectSeq(cells, LAMBDA cell : cell.rows > 1 /\ cell.row \in first..(first + part.count - 1)), TableIsSooner)
            spanned == WebFold(LAMBDA state, cell : TableRowsGrown(state, cell.row, cell.rows, cell.outer, Absent, gap, TRUE), capped, across)
            asked == IF part.box.node = Null \/ part.box.display = N("table-row") THEN Absent ELSE LayoutSize(part.box.v, N("height"), Absent, 0)
        IN IF asked = Absent THEN spanned ELSE TableRowsGrown(spanned, first, part.count, asked, asked, gap, FALSE)
      least == WebFold(Rows, [row \in DOMAIN grid.rows |-> Rowed(row)] \o <<>>, parts)
      spacing == IF grid.rows = <<>> THEN 0 ELSE gaps[2] * (Len(grid.rows) + 1)
      sides == LayoutInset(own, 1) + LayoutInset(own, 3)
      \* The size that a flex or grid container gives a table is for its captions too.
      titles == IF box.flow = "item" /\ box.v[N("height")] = N("auto") THEN upper.y - y + WebFold(Captioned, none, SelectSeq(grid.captions, IsLow)).y - y ELSE 0
      askedTall == IF h = Absent THEN 0 ELSE h - titles + (IF TableIsBare(box) /\ box.flow # "item" /\ LayoutLength(N("height"), LayoutOr(IF box.node = Null THEN Absent ELSE box.v[N("height")], N("auto")), 0) # Absent THEN 0 ELSE sides - LayoutInset(edges, 1) - LayoutInset(edges, 3))
      natural == LayoutSum([row \in DOMAIN least |-> least[row].h] \o <<>>) + spacing
      floor == IF box.node = Null THEN 0 ELSE LayoutOr(LayoutSize(box.v, N("min-height"), Absent, sides), 0)
      tall == LayoutMax(natural, LayoutMax(askedTall, floor))
      sections == [i \in DOMAIN parts |->
        LET isRow == parts[i].box.display = N("table-row") IN
        [h |-> LayoutSum([k \in 1..parts[i].count |-> least[parts[i].first + k - 1].h] \o <<>>) + gap * (parts[i].count - 1), percent |-> IF isRow THEN 0 ELSE Part(parts[i].box),
         isHeld |-> ~isRow /\ parts[i].box.node # Null /\ (IF parts[i].box.node = Null THEN FALSE ELSE LayoutSize(parts[i].box.v, N("height"), Absent, 0) # Absent), isBody |-> parts[i].box.display \in {N("table-row"), N("table-row-group")}]] \o <<>>
      shared == IF tall <= natural THEN <<>> ELSE TableSectionsGrown(sections, tall - gap * (Len(parts) + 1))
      grownRows == IF tall <= natural THEN least ELSE WebFold(LAMBDA acc, i : TableRowsGrown(acc, parts[i].first, parts[i].count, shared[i], shared[i], gap, FALSE), least, [i \in DOMAIN parts |-> i] \o <<>>)
      heights == [row \in DOMAIN grownRows |-> grownRows[row].h] \o <<>>
      ColumnLeft(col, count) == LET offset == TableBefore(widths, gone.cols, col, gaps[1]) IN IF isRight THEN left + inner - offset - TableAcross(widths, gone.cols, col, count, gaps[1]) ELSE left + offset
      \* In a strip, a row goes to the next column where its cells can't begin, and it grows with the breaks in them.
      Words(row, name) == (IF grid.rows[row].node = Null THEN {} ELSE {grid.rows[row].v[name]}) \cup (UNION {LET section == grid.sections[i] IN
        IF section.box.node = Null \/ section.rows = <<>> \/ row # (IF name = N("break-before") THEN grid.ends[i] - Len(section.rows) + 1 ELSE grid.ends[i]) THEN {} ELSE {section.box.v[name]} : i \in DOMAIN grid.sections})
        \cup (UNION {IF cells[i].box.node # Null /\ row = (IF name = N("break-before") THEN cells[i].row ELSE cells[i].row + cells[i].rows - 1) THEN {cells[i].box.v[name]} ELSE {} : i \in DOMAIN cells})
      Paged(pushes, acc, row) ==
        LET mine == SelectSeq(cells, LAMBDA cell : cell.row = row /\ cell.rows = 1)
            isKept == (IF grid.rows[row].node = Null THEN FALSE ELSE StripIsKept(grid.rows[row])) \/ \E i \in DOMAIN mine : StripIsKept(mine[i].box)
            At(from) ==
              LET Filled(state, cell) ==
                    LET laid == LayoutFill([g EXCEPT !.tall = Absent], cell.box, ColumnLeft(cell.col, cell.cols) + LayoutInset(cell.edges, 4), from + LayoutInset(cell.edges, 1), cell.w, IF isTall \/ cell.isAsked THEN heights[row] - LayoutInset(cell.edges, 1) - LayoutInset(cell.edges, 3) ELSE Absent, <<>>, FALSE)
                        early == IF "early" \in DOMAIN laid THEN laid.early ELSE Absent
                    IN [h |-> LayoutMax(state.h, Tall(laid) + LayoutInset(cell.edges, 3) - from), early |-> IF early = Absent THEN state.early ELSE LayoutMax(early, LayoutOr(state.early, 0))]
              IN WebFold(Filled, [h |-> heights[row], early |-> Absent], mine) @@ [at |-> from]
            at == StripAt(g.strip, acc.top)
            isForced == row > 1 /\ (StripForces(Words(row, N("break-before"))) \/ StripForces(Words(row - 1, N("break-after"))))
            isHeld == row > 1 /\ (StripAvoids(Words(row, N("break-before"))) \/ StripAvoids(Words(row - 1, N("break-after"))))
            here == At(acc.top)
            end == IF isKept \/ StripIsShort(g.strip, acc.top, acc.top + here.h) THEN StripEnd(g.strip, acc.top, here.h) ELSE IF here.early # Absent /\ acc.top > at.from THEN at.next ELSE Absent
            isPushed == row \in DOMAIN pushes
            isExact == acc.top = at.from /\ at.i # 0 /\ ~g.strip.isWhole
            isSplit == isHeld /\ ~isForced /\ (end # Absent \/ isExact)
            lack == IF here.early # Absent THEN here.early ELSE IF end # Absent THEN StripLack(g.strip, acc.top, acc.top + here.h) ELSE IF isPushed THEN pushes[row] ELSE LayoutMax(here.h, 1)
            next == IF isForced THEN IF g.strip.isWhole \/ acc.top = at.from THEN acc.top ELSE at.next ELSE IF isPushed THEN at.next ELSE end
            isMoved == row > 1 /\ next # Absent
            done == IF isMoved THEN At(next) ELSE here
            cut == IF ~isMoved THEN <<>> ELSE <<StripCut(next, IF isForced THEN "forced" ELSE IF isHeld THEN "flaw" ELSE "plain", IF isForced THEN Absent ELSE lack)>>
        IN IF acc.again # Absent THEN acc ELSE IF row \in gone.rows THEN [acc EXCEPT !.rows = Append(@, [at |-> acc.top, h |-> 0])] ELSE [top |-> done.at + done.h + gaps[2], rows |-> Append(acc.rows, [at |-> done.at, h |-> done.h]), early |-> IF (row = 1 /\ end # Absent) \/ (isSplit /\ acc.free = Absent /\ acc.early = Absent) THEN lack ELSE acc.early,
            free |-> IF isHeld \/ row = 1 THEN acc.free ELSE [row |-> row, top |-> acc.top, i |-> at.i], again |-> IF isSplit THEN StripAgain(acc.free, IF isExact THEN StripAt(g.strip, acc.top - 1) ELSE at, lack, pushes) ELSE Absent,
            cuts |-> acc.cuts \o cut \o StripFlaws(g.strip, done.at, done.at + done.h, <<0, 0>>, isKept) \o (IF done.early = Absent THEN <<>> ELSE <<StripCut(done.at, "flaw", done.early)>>)]
      isPaged == g.strip # Absent
      RowsPassed(pushes) == WebFold(LAMBDA acc, row : Paged(pushes, acc, row), [top |-> start + gaps[2], rows |-> <<>>, early |-> Absent, cuts |-> <<>>, free |-> Absent, again |-> Absent], [row \in DOMAIN grid.rows |-> row] \o <<>>)
      paged == StripRetried(Len(grid.rows), RowsPassed)
      RowTop(row) == IF isPaged THEN paged.rows[row].at ELSE start + TableBefore(heights, gone.rows, row, gaps[2])
      Deep(row, count) ==
        LET shown == SelectSeq([k \in 1..count |-> row + k - 1] \o <<>>, LAMBDA k : k \notin gone.rows)
            last == paged.rows[shown[Len(shown)]]
        IN IF ~isPaged THEN TableAcross(heights, gone.rows, row, count, gaps[2]) ELSE IF shown = <<>> THEN 0 ELSE last.at + last.h - paged.rows[row].at
      grown == IF ~isPaged \/ grid.rows = <<>> THEN 0 ELSE RowTop(1) + Deep(1, Len(grid.rows)) - start - gaps[2] - TableAcross(heights, gone.rows, 1, Len(grid.rows), gaps[2])
      Wide(cell) == TableAcross(widths, gone.cols, cell.col, cell.cols, gaps[1])
      Celled(cell) ==
        LET outer == Deep(cell.row, cell.rows)
            isRowed == (cell.row..(cell.row + cell.rows - 1)) \cap gone.rows # {}
            isCut == isRowed \/ (cell.col..(cell.col + cell.cols - 1)) \cap gone.cols # {}
            \* The content stays where it is without the rows that aren't visible.
            uncut == IF isRowed THEN TableAcross(heights, {}, cell.row, cell.rows, gaps[2]) ELSE outer
            cx == ColumnLeft(cell.col, cell.cols)
            cy == RowTop(cell.row)
            extra == LayoutInset(cell.edges, 1) + LayoutInset(cell.edges, 3)
            align == IF cell.box.node = Null THEN N("baseline") ELSE TableWord(cell.box.v)
            \* A percentage height in a cell that hasn't grown stays unknown.
            isDefinite == cell.isAsked \/ (isTall /\ outer > cell.outer)
            settled == IF isDefinite \/ ~isTall THEN cell.box ELSE [cell.box EXCEPT !.kids = TableLoose(@)]
            isCrossed == TableIsCrossed(cell.box)
            laid == IF isCrossed THEN LayoutPlace([g EXCEPT !.tall = Absent], cell.box.kids[1], cx + LayoutInset(cell.edges, 4), cy + LayoutInset(cell.edges, 1), Absent, uncut - extra, <<>>, cell.w)
                    ELSE LayoutFill([g EXCEPT !.tall = Absent], settled, cx + LayoutInset(cell.edges, 4), cy + LayoutInset(cell.edges, 1), cell.w, IF isDefinite THEN uncut - extra ELSE Absent, <<>>, FALSE)
            \* Content whose height is a percentage of the cell's has grown since the rows got their heights.
            slack == IF isCrossed THEN cell.w - laid.deep ELSE uncut - extra - (IF isDefinite THEN LayoutMax(cell.content, Tall(laid) - cy - LayoutInset(cell.edges, 1)) ELSE cell.content)
            isUnsafe == IF cell.box.node = Null THEN FALSE ELSE FetchStarts(cell.box.v[N("align-content")], N("unsafe "))
            spare == IF isUnsafe THEN slack ELSE LayoutMax(slack, 0)
            \* Content that is only out of the flow doesn't go to the baseline of the row.
            isBare == \A i \in DOMAIN cell.box.kids : LayoutIsVoid(cell.box.kids[i])
            drop == CASE align = N("top") \/ (isBare /\ align \notin {N("middle"), N("bottom")}) -> 0 [] align = N("middle") -> spare \div 2 [] align = N("bottom") -> spare [] OTHER -> RowBase(cell.row) - cell.base
            filled == IF isCrossed THEN LET across == IF cell.box.kids[1].turn.a = 1 THEN IF align \in {N("middle"), N("bottom")} THEN drop ELSE 0 ELSE IF align \in {N("middle"), N("bottom")} THEN slack - drop ELSE slack
                        IN IF across = 0 THEN laid ELSE [laid EXCEPT !.frags = LayoutShift(@, across, 0), !.pending = LayoutShiftWaiting(@, across, 0)]
                      ELSE IF drop = 0 \/ (IF isPaged THEN StripAt(g.strip, cy).i # StripAt(g.strip, cy + LayoutMax(outer, 1) - 1).i ELSE FALSE) THEN laid ELSE [laid EXCEPT !.frags = LayoutShift(@, 0, drop), !.pending = LayoutShiftWaiting(@, 0, drop), !.bottom = @ + drop]
            isHolder == cell.box.node # Null /\ (IF cell.box.node = Null THEN FALSE ELSE LayoutHolds(cell.box.v))
            wide == Wide(cell)
            held == IF isHolder THEN LayoutHeld(g, cell.box, filled.pending, cx + cell.edges.border[4], cy + cell.edges.border[1], wide - cell.edges.border[2] - cell.edges.border[4], outer - cell.edges.border[1] - cell.edges.border[3], Absent, [frags |-> filled.frags, port |-> Absent]) ELSE [frags |-> <<>>, pending |-> filled.pending]
            content == filled.frags \o held.frags
            bounds == <<cx + cell.edges.border[4], cy + cell.edges.border[1], cx + wide - cell.edges.border[2], cy + outer - cell.edges.border[3]>>
            isLeftward == cell.box.v[N("direction")] = N("rtl")
            low == LayoutMax(bounds[4], filled.bottom + LayoutCollapsed(filled.trail) + LayoutOr(cell.edges.padding[3], 0))
            reach == ModeReach(g, content, cell.box.node, <<bounds[1], bounds[2], bounds[3], low>>, LayoutOpen(bounds, isLeftward, FALSE))
            ported == LayoutPorted(g, cell.box, content, bounds, reach, LayoutRange(reach, bounds, isLeftward, FALSE), cell.edges)
            frag == [LayoutFrame(cell.box.node, cell.box.v, cx, cy, wide, outer, cell.edges) EXCEPT !.area = ported.area, !.range = ported.range, !.scroll = ported.scroll] @@ (IF ported.out = LayoutFlush THEN <<>> ELSE [out |-> ported.out])
              @@ (IF ~isPaged THEN <<>> ELSE IF \E i \in DOMAIN laid.frags : laid.frags[i].k = "long" THEN <<>> ELSE [isAside |-> TRUE])
            clip == <<cell.box.node, cx, cy, cx + wide, cy + outer>>
            shown == IF cell.box.node = Null THEN content ELSE ported.frags
            kept == IF isCut THEN [i \in DOMAIN shown |-> [shown[i] EXCEPT !.clip = Append(@, clip)]] \o <<>> ELSE shown
        IN LayoutMoved(cell.box, [frags |-> IF cell.box.node = Null THEN kept ELSE <<frag>> \o kept, pending |-> held.pending], w, h)
      full == LayoutMax(inner - 2 * gaps[1], 0)
      grounds == [i \in DOMAIN cells |-> LET cell == cells[i] IN [row |-> cell.row, col |-> cell.col, x |-> ColumnLeft(cell.col, cell.cols), y |-> RowTop(cell.row), w |-> Wide(cell), h |-> Deep(cell.row, cell.rows)]] \o <<>>
      \* A part of a table shows its background in the cells that start in it.
      Grounded(frag, name, first, final) == [ground |-> [cells |-> grounds, name |-> name, first |-> first, final |-> final, way |-> ModeStraight, own |-> <<frag.x, frag.y, frag.w, frag.h>>]] @@ frag
      deep == IF grid.rows = <<>> THEN 0 ELSE Deep(1, Len(grid.rows))
      stripFrags == ConcatMap(grid.strips, LAMBDA strip : IF strip.box.node = Null THEN <<>> ELSE
        <<Grounded(LayoutFrame(strip.box.node, strip.box.v, ColumnLeft(strip.from, strip.to - strip.from + 1) - (IF strip.to >= strip.from THEN 0 ELSE IF isRight THEN 0 - gaps[1] ELSE gaps[1]), start + gaps[2], TableAcross(widths, gone.cols, strip.from, strip.to - strip.from + 1, gaps[1]), deep, TableNone), "col", strip.from, strip.to)>>)
      \* Rows and their groups hold the positioned boxes in them, and move with what they hold (CSS Positioned Layout 3 §2.1).
      GroupOf(row) == LET i == CHOOSE k \in DOMAIN grid.ends : grid.ends[k] >= row /\ \A other \in DOMAIN grid.ends : grid.ends[other] >= row => k <= other IN [i |-> i, box |-> grid.sections[i].box, first |-> grid.ends[i] - Len(grid.sections[i].rows) + 1, last |-> grid.ends[i]]
      \* The insets of a row are shares of the height that its group asks for.
      RowBelow(row) == LET group == GroupOf(row).box IN IF group.node = Null \/ group.display = N("table-row") THEN h ELSE LayoutSize(group.v, N("height"), h, 0)
      Carried(moving, holder, begin, depth, share) ==
        LET port == <<left + gaps[1], begin, full, depth>>
            mine == IF moving.pending = <<>> \/ ~LayoutHolds(holder.v) THEN [frags |-> <<>>, pending |-> moving.pending] ELSE LayoutHeld(g, holder, moving.pending, port[1], port[2], port[3], port[4], Absent, [frags |-> moving.frags, port |-> Absent])
        IN IF holder.node = Null THEN moving ELSE LayoutMoved(holder, [frags |-> moving.frags \o mine.frags, pending |-> mine.pending], full, share)
      InGroup(moving, row) == LET group == GroupOf(row) IN IF group.box.display = N("table-row") THEN moving ELSE Carried(moving, group.box, RowTop(group.first), Deep(group.first, group.last - group.first + 1), h)
      InRow(moving, row) == InGroup(Carried(moving, grid.rows[row], RowTop(row), Deep(row, 1), RowBelow(row)), row)
      Loose(kids, from) == LET mine == SelectSeq(kids, LayoutIsLoose) IN [frags |-> <<>>, pending |-> [i \in DOMAIN mine |-> [box |-> mine[i], x |-> left, y |-> from, right |-> left + inner, isRight |-> isRight, within |-> Null, rect |-> Absent]] \o <<>>]
      rowFrags == ConcatMap([row \in DOMAIN grid.rows |-> row] \o <<>>, LAMBDA row : IF grid.rows[row].node = Null THEN <<>> ELSE InRow([frags |-> <<Grounded(LayoutFrame(grid.rows[row].node, grid.rows[row].v, left + gaps[1], RowTop(row), full, Deep(row, 1), TableNone), "row", row, row)>>, pending |-> <<>>], row).frags)
      groupFrags == ConcatMap([i \in DOMAIN grid.sections |-> i] \o <<>>, LAMBDA i :
        LET section == grid.sections[i]
            last == grid.ends[i]
            first == last - Len(section.rows) + 1
        IN IF section.box.node = Null \/ section.box.display = N("table-row") THEN <<>>
           ELSE LayoutMoved(section.box, [frags |-> <<Grounded(LayoutFrame(section.box.node, section.box.v, left + gaps[1], IF section.rows = <<>> THEN start + gaps[2] ELSE RowTop(first), full, IF section.rows = <<>> THEN 0 ELSE Deep(first, last - first + 1), TableNone), "row", first, last)>>, pending |-> <<>>], full, h).frags)
      rowed == ConcatMap([row \in DOMAIN grid.rows |-> row] \o <<>>, LAMBDA row : LET group == GroupOf(row) IN
        <<InRow(Loose(grid.rows[row].kids, RowTop(row)), row)>> \o (IF row # group.first \/ group.box.display = N("table-row") THEN <<>> ELSE <<InGroup(Loose(group.box.kids, RowTop(row)), row)>>))
      bare == SelectSeq(grid.sections, LAMBDA section : section.rows = <<>> /\ section.box.node # Null)
      emptied == [i \in DOMAIN bare |-> Carried(Loose(bare[i].box.kids, start + gaps[2]), bare[i].box, start + gaps[2], 0, h)] \o <<>>
      placed == ([i \in DOMAIN cells |-> InRow(Celled(cells[i]), cells[i].row)] \o <<>>) \o rowed \o emptied
      height == LayoutInset(edges, 1) + LayoutInset(edges, 3) + tall + grown - LayoutSum([row \in DOMAIN grid.rows |-> IF row \in gone.rows THEN heights[row] + gaps[2] ELSE 0] \o <<>>)
      lower == WebFold(Captioned, [none EXCEPT !.y = top + height], SelectSeq(grid.captions, IsLow))
      LineLeft(line) == LET offset == LayoutSum([i \in 1..line |-> IF i \in gone.cols THEN 0 ELSE widths[i]] \o <<>>) IN IF isRight THEN left + inner - offset ELSE left + offset
      LineTop(line) == IF line = 0 THEN start ELSE RowTop(line) + Deep(line, 1)
      Rimmed(frag) == (IF ~TableIsCollapsed(box) THEN <<>> ELSE [rims |-> [lines |-> TableRimLines(grid, LineLeft, LineTop), way |-> ModeStraight, own |-> <<frag.x, frag.y, frag.w, frag.h>>]]) @@ frag
      frame == IF box.node = Null THEN <<>> ELSE <<Rimmed([LayoutFrame(box.node, box.v, x, top, whole, height, edges) EXCEPT !.margin = [i \in 1..4 |-> LayoutOr(own.margin[i], 0)] \o <<>>, !.after = <<LayoutOr(own.margin[2], 0), LayoutOr(own.margin[3], 0)>>])>>
      placedFrags == ConcatMap(placed, LAMBDA one : one.frags)
      ends == IF box.node # Null THEN {} ELSE {i \in DOMAIN placedFrags : placedFrags[i].k = "box" /\ \E cell \in Range(cells) : cell.box.node # Null /\ cell.box.node = placedFrags[i].node}
      \* The last cell has the collapsed borders of an anonymous table.
      cellFrags == [i \in DOMAIN placedFrags |-> IF i \in ends /\ \A other \in ends : other <= i THEN Rimmed(placedFrags[i]) ELSE placedFrags[i]] \o <<>>
      pending == upper.pending \o ConcatMap(placed, LAMBDA one : one.pending) \o lower.pending \o Loose(box.kids, start).pending
      isHolder == IF box.node = Null THEN FALSE ELSE LayoutHolds(box.v) \/ box.node = g.root
      \* A table that contains its paint hides what is outside of its wrapper.
      clip == <<box.node, x, y, x + whole, lower.y>>
      Shown(frags) == IF box.node = Null THEN frags ELSE IF Range(WebSplit(box.v[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} = {} THEN frags ELSE [k \in DOMAIN frags |-> [frags[k] EXCEPT !.clip = Append(@, clip)]] \o <<>>
      \* The boxes of a table, but not its captions, are cut where it hides its overflow. It never scrolls (CSS Tables 3 §3.6.1).
      Hides(axis) == IF box.node = Null \/ box.node \in g.spread THEN FALSE ELSE box.v[axis] \in {N("hidden"), N("clip")}
      rims == IF box.v[N("border-collapse")] = N("collapse") THEN LayoutFlush ELSE edges.border
      area == <<box.node, IF Hides(N("overflow-x")) THEN x + rims[4] ELSE 0 - LayoutLimit, IF Hides(N("overflow-y")) THEN top + rims[1] ELSE 0 - LayoutLimit,
                IF Hides(N("overflow-x")) THEN x + whole - rims[2] ELSE LayoutLimit, IF Hides(N("overflow-y")) THEN top + height - rims[3] ELSE LayoutLimit>>
      Cut(frags) == IF Hides(N("overflow-x")) \/ Hides(N("overflow-y")) THEN [k \in DOMAIN frags |-> [frags[k] EXCEPT !.clip = Append(@, area)]] \o <<>> ELSE frags
      held == IF isHolder THEN LayoutHeld(g, box, pending, x + edges.border[4], top + edges.border[1], whole - edges.border[2] - edges.border[4], height - edges.border[1] - edges.border[3], Absent, [frags |-> upper.frags \o rowFrags \o cellFrags \o lower.frags, port |-> Absent]) ELSE [frags |-> <<>>, pending |-> pending]
      \* The baseline of a row whose cells don't share one is the lowest end of their contents.
      Based(row) ==
        LET mine == SelectSeq(cells, LAMBDA cell : cell.row = row) IN
        RowTop(row) + (IF \E i \in DOMAIN mine : IsBased(mine[i]) THEN RowBase(row) ELSE IF mine = <<>> THEN 0
                       ELSE WebFold(LAMBDA acc, cell : LayoutMax(acc, Deep(row, cell.rows) - LayoutInset(cell.edges, 3)), 0, mine))
      based == SelectSeq([row \in DOMAIN grid.rows |-> row] \o <<>>, LAMBDA row : row \notin gone.rows)
      isBaseless == g.isUntabled \/ LayoutIsBaseless(box)
      first == IF based = <<>> THEN top + height ELSE Based(based[1])
      last == IF based = <<>> THEN top + height ELSE Based(based[Len(based)])
  IN LayoutDone(frame \o upper.own \o lower.own \o Shown(upper.frags \o Cut(stripFrags \o groupFrags \o rowFrags \o cellFrags) \o lower.frags \o Cut(held.frags)) \o (IF isPaged THEN paged.cuts ELSE <<>>), held.pending, floats, lower.y,
                IF box.node = Null THEN LayoutNoMargin ELSE LayoutMargin(LayoutOr(own.margin[3], 0)), IF isBaseless THEN Absent ELSE first, IF isBaseless THEN Absent ELSE last) @@ (IF isPaged THEN [early |-> paged.early] ELSE <<>>)
