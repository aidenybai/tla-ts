\* Collapsed borders (CSS 2 §17.6.2 and CSS Tables 3 §3.6). Each edge between two slots of a table's grid takes the border that wins among
\* those of the parts that meet there: [node, side, style, w], or Absent where it has none.
TableStyles == <<N("double"), N("solid"), N("dashed"), N("dotted"), N("ridge"), N("outset"), N("groove"), N("inset"), N("none")>>
\* The kinds of parts, in the order in which their borders win where they're alike (CSS 2 §17.6.2.1).
TableRanks == <<N("table-cell"), N("table-row"), N("table-row-group"), N("table-column"), N("table-column-group"), N("table")>>
TableRank(part) == IF part.display \in TableGroups THEN 3 ELSE WebFirstOf(TableRanks, {part.display}, 1)
TableRim(part, side) ==
  IF part.node = Null THEN <<>> ELSE <<[node |-> part.node, rank |-> TableRank(part), side |-> side, style |-> part.v[N("border-") \o LayoutSides[side] \o N("-style")], w |-> LayoutOwnEdges(part.v, 0).border[side]]>>
TableWins(one, other) ==
  CASE other.style = N("hidden") -> FALSE [] one.style = N("hidden") -> TRUE [] one.w # other.w -> one.w > other.w
    [] OTHER -> WebFirstOf(TableStyles, {one.style}, 1) < WebFirstOf(TableStyles, {other.style}, 1)
\* The first one wins among equal ones.
TableWinner(list) ==
  LET best == WebFold(LAMBDA acc, one : IF TableWins(one, acc) THEN one ELSE acc, list[1], list)
  IN IF list = <<>> THEN Absent ELSE IF best.w = 0 \/ best.style = N("hidden") THEN Absent ELSE best
\* The edges of a grid as [across, along]: across[<<row, col>>] is below a row, along[<<col, row>>] is after a column, and 0 is before the first.
TableRims(box, grid) ==
  LET rows == Len(grid.rows)
      cols == grid.count
      Taken(cell) == (cell.row..(cell.row + cell.rows - 1)) \X (cell.col..(cell.col + cell.cols - 1))
      owner == WebFold(LAMBDA acc, i : [slot \in Taken(grid.cells[i]) |-> i] @@ acc, <<>>, [i \in DOMAIN grid.cells |-> i] \o <<>>)
      At(row, col) == IF <<row, col>> \in DOMAIN owner THEN owner[<<row, col>>] ELSE 0
      \* No border crosses a cell, even where another one covers a part of it.
      lapped == {i \in DOMAIN grid.cells : \E slot \in Taken(grid.cells[i]) : owner[slot] # i}
      IsInside(slots) == \E i \in lapped : slots \subseteq Taken(grid.cells[i])
      isRight == box.v[N("direction")] = N("rtl")
      begin == IF isRight THEN 2 ELSE 4
      end == IF isRight THEN 4 ELSE 2
      Cell(row, col, side) == IF At(row, col) = 0 THEN <<>> ELSE TableRim(grid.cells[At(row, col)].box, side)
      Row(row, side) == IF row \notin 1..rows THEN <<>> ELSE TableRim(grid.rows[row], side)
      Group(row, side) ==
        LET i == Cardinality({k \in DOMAIN grid.ends : grid.ends[k] < row}) + 1
            section == grid.sections[i]
            isAt == CASE side = 1 -> row = grid.ends[i] - Len(section.rows) + 1 [] side = 3 -> row = grid.ends[i] [] OTHER -> TRUE
        IN IF row \notin 1..rows THEN <<>> ELSE IF section.box.display = N("table-row") \/ ~isAt THEN <<>> ELSE TableRim(section.box, side)
      Strips(col, name, side) ==
        ConcatMap(grid.strips, LAMBDA strip :
          IF strip.box.display # name \/ col \notin strip.from..strip.to \/ (side = begin /\ col # strip.from) \/ (side = end /\ col # strip.to) THEN <<>> ELSE TableRim(strip.box, side))
      Columned(col, side) == Strips(col, N("table-column"), side) \o Strips(col, N("table-column-group"), side)
      Outer(isOuter, col, side) == IF isOuter THEN Columned(col, side) \o TableRim(box, side) ELSE <<>>
      Across(line, col) ==
        IF At(line, col) # 0 /\ At(line, col) = At(line + 1, col) THEN Absent ELSE IF IsInside({<<line, col>>, <<line + 1, col>>}) THEN Absent
        ELSE TableWinner(Cell(line, col, 3) \o Cell(line + 1, col, 1) \o Row(line, 3) \o Row(line + 1, 1) \o Group(line, 3) \o Group(line + 1, 1) \o Outer(line = 0, col, 1) \o Outer(line = rows, col, 3))
      Along(line, row) ==
        IF At(row, line) # 0 /\ At(row, line) = At(row, line + 1) THEN Absent ELSE IF IsInside({<<row, line>>, <<row, line + 1>>}) THEN Absent
        ELSE TableWinner(Cell(row, line, end) \o Cell(row, line + 1, begin) \o (IF line = 0 THEN Row(row, begin) \o Group(row, begin) ELSE <<>>) \o (IF line = cols THEN Row(row, end) \o Group(row, end) ELSE <<>>)
                         \o Columned(line, end) \o Columned(line + 1, begin) \o (IF line = 0 THEN TableRim(box, begin) ELSE <<>>) \o (IF line = cols THEN TableRim(box, end) ELSE <<>>))
  IN [across |-> [at \in (0..rows) \X (1..cols) |-> Across(at[1], at[2])], along |-> [at \in (0..cols) \X (1..rows) |-> Along(at[1], at[2])]]
\* Half of the widest of some edges.
TableHalf(edges, places) == WebFold(LAMBDA acc, at : IF edges[at] = Absent THEN acc ELSE LayoutMax(acc, edges[at].w), 0, SetToSeqFrom(places, <<>>)) \div 2
\* The edges as [node, rank, side, style, w, axis, x, y, to] for painting, where across tells where each line between columns is, and down each
\* one between rows. An edge reaches through the ones that it meets, and those that lose come first, so that the winner has the corner. Among
\* equal ones it's that of the part that wins elsewhere too, and then that of the cell that starts first.
TableRimLines(grid, X(_), Y(_)) ==
  LET rims == grid.rims
      Known(edges, places) == places \cap DOMAIN edges
      AtAcross(line, col) == TableHalf(rims.along, Known(rims.along, {<<col, line>>, <<col, line + 1>>}))
      AtAlong(line, row) == TableHalf(rims.across, Known(rims.across, {<<row, line>>, <<row, line + 1>>}))
      Flat(at) ==
        LET sides == <<X(at[2] - 1), X(at[2])>>
            reaches == <<AtAcross(at[1], at[2] - 1), AtAcross(at[1], at[2])>>
            isTurned == sides[1] > sides[2]
        IN rims.across[at] @@ [axis |-> 1, at |-> at, x |-> IF isTurned THEN sides[2] - reaches[2] ELSE sides[1] - reaches[1], y |-> Y(at[1]) - rims.across[at].w \div 2, to |-> IF isTurned THEN sides[1] + reaches[1] ELSE sides[2] + reaches[2]]
      Upright(at) == rims.along[at] @@ [axis |-> 2, at |-> <<at[2], at[1]>>, x |-> X(at[1]) - rims.along[at].w \div 2, y |-> Y(at[2] - 1) - AtAlong(at[1], at[2] - 1), to |-> Y(at[2]) + AtAlong(at[1], at[2])]
      Shown(edges, Of(_)) == ConcatMap(SetToSeqFrom(DOMAIN edges, <<>>), LAMBDA at : IF edges[at] = Absent THEN <<>> ELSE <<Of(at)>>)
  IN SortSeq(Shown(rims.across, Flat) \o Shown(rims.along, Upright), LAMBDA one, other : TableWins(other, one) \/ (~TableWins(one, other) /\ (one.rank > other.rank \/ (one.rank = other.rank /\ LexLess(other.at, one.at)))))
