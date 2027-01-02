\* Hanging punctuation (CSS Text 4 §9.2). A mark that can hang at the end of a line is a text item of its own, whose rest is mark where it
\* always does and allow where it only hangs as far as it doesn't fit.
HangStops == {44, 46, 1548, 1748, 12289, 12290, 65292, 65294, 65104, 65105, 65106, 65377, 65380}
HangIsQuote(unit) == unit \in {34, 39} \/ RxInRanges(LetterCategory(N("Pf")), unit) \/ RxInRanges(LetterCategory(N("Pi")), unit)
HangOpens(unit) == unit = 12288 \/ HangIsQuote(unit) \/ RxInRanges(LetterOpeners, unit)
HangCloses(unit) == HangIsQuote(unit) \/ RxInRanges(LetterCategory(N("Pe")), unit)
HangWords(v) == WebTokens(WebFieldOr(v, N("hanging-punctuation"), N("none")))
\* The items of a block with the marks that can hang at the end of a line apart from the text before them. Of two that follow each other only
\* the last can.
HangMarked(g, items) ==
  LET solid == {i \in DOMAIN items : items[i].k \in {"text", "atom"} \/ (items[i].k = "space" /\ items[i].isKept)}
      final == IF solid = {} THEN 0 ELSE CHOOSE i \in solid : \A other \in solid : other <= i
      hasMore == Cardinality({i \in DOMAIN items : i > final /\ items[i].k = "break"}) > 1
      IsFollowed(i) ==
        LET later == {k \in solid : k > i}
            next == items[CHOOSE k \in later : \A other \in later : k <= other]
        IN IF later = {} \/ items[i].isEnd THEN FALSE ELSE IF next.k # "text" \/ LayoutIsGap(next) THEN FALSE ELSE next.told[next.from] \in HangStops
      Hang(i) ==
        LET item == items[i]
            unit == item.told[item.to - 1]
            words == Range(HangWords(item.v))
        IN IF item.k # "text" \/ LayoutIsGap(item) THEN "stay"
           ELSE CASE i = final /\ ~hasMore /\ N("last") \in words /\ HangCloses(unit) -> "mark"
                  [] unit \notin HangStops \/ IsFollowed(i) -> "stay"
                  [] N("force-end") \in words -> "mark" [] N("allow-end") \in words -> "allow" [] OTHER -> "stay"
      Of(i) ==
        LET item == items[i]
            rest == IF item.k # "text" THEN "stay" ELSE Hang(i)
        IN IF rest = "stay" THEN <<item>> ELSE IF item.to - item.from = 1 THEN <<[item EXCEPT !.rest = rest]>>
           ELSE <<[BreakPiece(g, item, item.from, item.to - 1) EXCEPT !.isEnd = FALSE, !.hyphen = 0], [BreakPiece(g, item, item.to - 1, item.to) EXCEPT !.rest = rest]>>
  IN ConcatMap([i \in DOMAIN items |-> i] \o <<>>, Of)
\* How wide the mark is that hangs at the start of a block's first line, unless an edge is before it.
HangLead(g, box, items) ==
  LET Comes(item) == item.k \in {"text", "atom", "break"} \/ (item.k = "space" /\ item.isKept) \/ LayoutIsEdged(item)
      first == SelectSeq(items, LAMBDA item : Comes(item) /\ ~LayoutIsGap(item))
      item == first[1]
  IN IF "isLater" \in DOMAIN box \/ first = <<>> THEN 0 ELSE IF item.k # "text" THEN 0 ELSE IF ~HangOpens(item.told[item.from]) \/ N("first") \notin Range(HangWords(item.v)) THEN 0
     ELSE BreakPiece(g, item, item.from, item.from + 1).w
\* A line with the mark at its end as what hangs there, and all before that as what doesn't.
HangSettled(line) ==
  LET IsText(item) == item.k \in {"text", "space"}
      marks == {i \in DOMAIN line : IF IsText(line[i]) THEN line[i].rest \in {"mark", "allow"} ELSE FALSE}
      last == CHOOSE i \in marks : \A other \in marks : other <= i
      isLast == \A i \in DOMAIN line : i <= last \/ (IF IsText(line[i]) THEN line[i].rest # "stay" ELSE line[i].k # "atom")
      Of(i) ==
        LET item == line[i] IN
        IF ~IsText(item) \/ (i > last /\ i \notin marks) \/ (~isLast /\ i \notin marks) THEN item ELSE IF i # last \/ ~isLast THEN [item EXCEPT !.rest = "stay"]
        ELSE [item EXCEPT !.rest = "hang"] @@ (IF item.rest = "allow" THEN [isAllowed |-> TRUE] ELSE <<>>)
  IN IF marks = {} THEN line ELSE [i \in DOMAIN line |-> Of(i)] \o <<>>
HangIsAllowed(item) == LayoutIsHung(item) /\ "isAllowed" \in DOMAIN item
