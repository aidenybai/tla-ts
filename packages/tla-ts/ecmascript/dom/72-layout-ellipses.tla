
\* A string whose line breaks collapse into spaces.
EllipsisJoined(units) == LET breaks == {10, 11, 12, 13, 133, 8232, 8233} IN ConcatMap([i \in DOMAIN units |-> i] \o <<>>, LAMBDA i : IF units[i] \notin breaks THEN <<units[i]>> ELSE IF i > 1 /\ units[LayoutMax(i - 1, 1)] \in breaks THEN <<>> ELSE <<32>>)
\* The text that text-overflow puts at the left (1) or right (2) end of a line, or none (CSS Overflow 4 §4.1). One value is for the line's end.
EllipsisUnits(v, isRight, side) ==
  LET words == CssNoSpace(CssTokensOf(v[N("text-overflow")]))
      token == words[IF Len(words) = 2 THEN side ELSE 1]
  IN IF Len(words) = 1 /\ (side = 1) # isRight THEN <<>>
     ELSE CASE token.t = "string" -> EllipsisJoined(token.v) [] token.t = "ident" /\ WebLower(token.v) = N("ellipsis") -> <<8230>> [] OTHER -> <<>>
\* The block that a line is in, which an anonymous block takes the property from.
EllipsisBlock(g, box) ==
  LET lead == SelectSeq(box.kids, LAMBDA kid : kid.node # Null)[1].node
      Holds(up) == LET v == LayoutValues(g, up) IN v[N("text-overflow")] # N("clip") /\ v[N("display")] # N("contents")
  IN IF box.node # Null THEN box.node ELSE SelectSeq(LayoutUps(g.s, lead), LAMBDA up : up # lead /\ Holds(up))[1]
EllipsisBox(box, block, units, isRight) ==
  LET v == (N("white-space-collapse") :> N("preserve")) @@ (N("text-wrap-mode") :> N("nowrap")) @@ (N("text-indent") :> N("0px")) @@ (N("text-emphasis-style") :> N("none")) @@ (N("direction") :> IF isRight THEN N("rtl") ELSE N("ltr")) @@ LayoutBare @@ box.v
      node == IF LayoutIsPseudo(block) THEN block ELSE LayoutPseudo(block, <<>>)
  IN [k |-> "block", node |-> Null, v |-> v, flow |-> "flow", display |-> N("anonymous"), kids |-> <<[k |-> "text", node |-> node, v |-> v, start |-> 1, units |-> units]>>]
