\* Trims over and under text (CSS Inline 3 §6). A box whose first or last line is trimmed has trims, which says at which ends of its lines.
\* The names of the metrics over and under text that a style trims to.
TrimWords(v) ==
  LET words == WebTokens(v[N("text-box-edge")])
      isLow == words[1] = N("alphabetic")
  IN CASE words[1] = N("auto") \/ isLow -> <<N("text"), IF isLow THEN words[1] ELSE N("text")>>
       [] Len(words) = 2 -> words
       [] OTHER -> <<words[1], IF words[1] \in {N("cap"), N("ex")} THEN N("text") ELSE words[1]>>
\* How far a metric is from the baseline of a line whose block has a style. In lines from left to right, text is upside down.
TrimReach(v, own, isStart) ==
  LET isUnder == isStart = (own[N("writing-mode")] = N("vertical-lr"))
      word == TrimWords(own)[IF isUnder THEN 2 ELSE 1]
      font == LayoutFont(v)
      \* The baseline of upright text is in its middle.
      rise == IF font.up = "none" THEN 0 ELSE font.ascent - LayoutFont([v EXCEPT ![N("text-orientation")] = N("sideways")]).ascent
  IN CASE word = N("alphabetic") -> 0 - rise [] word = N("ex") -> font.high + rise
       [] word = N("cap") -> IF font.faces = <<>> THEN font.ascent ELSE LET main == FontMain(font.faces) IN LayoutUnits(NumMul(NumMul(LayoutNum(font.size), main.scale), main.cap)) + rise
       [] word \in {N("ideographic"), N("ideographic-ink")} -> IF isUnder THEN 0 - BaselineAt(v, font, word) ELSE BaselineAt(v, font, word \o N("-over"))
       [] OTHER -> IF isUnder THEN font.descent ELSE font.ascent
\* The font that an inline box is as high as.
TrimInline(v, font) ==
  LET how == v[N("text-box-trim")]
      isFlipped == v[N("writing-mode")] = N("vertical-lr")
      Is(isStart) == how = N("trim-both") \/ how = (IF isStart THEN N("trim-start") ELSE N("trim-end"))
  IN IF how = N("none") THEN font
     ELSE [font EXCEPT !.ascent = IF Is(~isFlipped) THEN TrimReach(v, v, ~isFlipped) ELSE @, !.descent = IF Is(isFlipped) THEN TrimReach(v, v, isFlipped) ELSE @]
\* Whether a box has padding or a border between its lines and the box that it's in.
TrimIsHeld(kid, isStart) == LayoutInset(LayoutEdges(kid.v, LayoutLimit), IF isStart THEN 1 ELSE 3) # 0
\* A box's trims, of which each tells whether the first and the last line in every column are trimmed.
TrimOf(box) == IF "trims" \in DOMAIN box THEN box.trims ELSE [start |-> FALSE, end |-> FALSE, each |-> <<FALSE, FALSE>>]
TrimAsks(box, isStart) == box.v[N("text-box-trim")] \in {N("trim-both"), IF isStart THEN N("trim-start") ELSE N("trim-end")}
TrimIsCloned(box) == IF box.node = Null THEN FALSE ELSE box.v[N("box-decoration-break")] = N("clone")
TrimHasSpanner(kid) == ColumnsIsSpanner(kid) \/ (IF ~LetterIsPlain(kid) THEN FALSE ELSE ~ColumnsIsHolder(kid) /\ \E i \in DOMAIN kid.kids : TrimHasSpanner(kid.kids[i]))
\* A box in the columns that asks for a trim itself has it only once. Only the columns before the first spanner and after the last are trimmed.
\* https://github.com/w3c/csswg-drafts/issues/11363#issuecomment-2578257911
TrimEach(box, each) ==
  LET spanners == {i \in DOMAIN box.kids : TrimHasSpanner(box.kids[i])}
      Keeps(at, isStart) ==
        LET kid == box.kids[at] IN
        each[IF isStart THEN 1 ELSE 2] /\ ~TrimAsks(kid, isStart) /\ ~(TrimIsCloned(kid) /\ TrimIsHeld(kid, isStart)) /\ ~\E i \in spanners : IF isStart THEN i < at ELSE i > at
      Of(at, kid) == IF ~LetterIsPlain(kid) \/ ColumnsIsHolder(kid) \/ ColumnsIsSpanner(kid) THEN kid ELSE TrimEach(kid, <<Keeps(at, TRUE), Keeps(at, FALSE)>>)
  IN IF each = <<FALSE, FALSE>> THEN box ELSE IF LayoutHasLines(box) THEN [trims |-> [TrimOf(box) EXCEPT !.each = <<@[1] \/ each[1], @[2] \/ each[2]>>]] @@ box
     ELSE [box EXCEPT !.kids = [i \in DOMAIN @ |-> Of(i, @[i])] \o <<>>]
\* A box that knows that its first or its last line is trimmed.
TrimLead(box, isStart) ==
  LET name == IF isStart THEN "start" ELSE "end"
      old == TrimOf(box)
      Step(acc, kid) ==
        LET inner == TrimLead(kid, isStart)
            kept == [acc EXCEPT !.kids = Append(@, kid)]
        IN IF acc.isDone \/ LetterIsPassed(kid) THEN kept ELSE IF ~LetterIsPlain(kid) \/ TrimIsHeld(kid, isStart) THEN [kept EXCEPT !.isDone = TRUE] ELSE [kids |-> Append(acc.kids, inner), isDone |-> TRUE]
      Turned(kids) == IF isStart THEN kids ELSE Reverse(kids)
      done == WebFold(Step, [kids |-> <<>>, isDone |-> FALSE], Turned(box.kids))
  IN IF LayoutHasLines(box) THEN [trims |-> [old EXCEPT ![name] = TRUE]] @@ box ELSE [box EXCEPT !.kids = Turned(done.kids)]
\* The block on the way to a clamp point, whose last line is before it.
TrimClamped(clamp, kid) == IF ~clamp.isTrimmed \/ ~LetterIsPlain(kid) \/ ~LayoutHasLines(kid) THEN kid ELSE IF TrimIsHeld(kid, FALSE) THEN kid ELSE TrimLead(kid, FALSE)
TrimFitted(box) ==
  LET begun == IF TrimAsks(box, TRUE) THEN TrimLead(box, TRUE) ELSE box
      ended == IF TrimAsks(box, FALSE) THEN TrimLead(begun, FALSE) ELSE begun
  IN IF box.k \notin {"block", "atom", "part"} THEN box ELSE IF box.display \notin LetterBlocks THEN box ELSE IF ColumnsIsHolder(box) \/ TrimIsCloned(box) THEN TrimEach(ended, <<TrimAsks(box, TRUE), TrimAsks(box, FALSE)>>) ELSE ended
\* Notes whether nothing in a box's items from one on makes a line.
TrimNoted(box, items, i, acc) == IF "trims" \notin DOMAIN box THEN acc ELSE [acc EXCEPT !.isFinal = ~LayoutIsFilled(SubSeq(items, i, Len(items)))]
\* A line that is done without what is over its text, if it's the first, and what is under it, if it's the last. The floats in it move with it.
\* The line may also start or end a column other than the first.
TrimLine(box, was, done, isBegun, isEnded) ==
  LET v == LetterRoot(box, was)
      by == IF (box.trims.start /\ was.first = Absent) \/ (box.trims.each[1] /\ isBegun) THEN was.bottom + TrimReach(v, box.v, TRUE) - done.last ELSE 0
      moved == IF by = 0 THEN done ELSE [done EXCEPT !.frags = LayoutShift(@, 0, by), !.pending = LayoutShiftWaiting(@, 0, by), !.floats = [i \in DOMAIN @ |-> IF i <= was.outer THEN @[i] ELSE [@[i] EXCEPT !.y = @ + by]] \o <<>>,
                                                 !.bottom = @ + by, !.first = IF was.first = Absent THEN @ + by ELSE @, !.last = @ + by]
  IN IF "trims" \notin DOMAIN box THEN done ELSE IF ~LayoutIsFilled(LayoutHung(was.line)) THEN done
     ELSE IF (was.isFinal /\ box.trims.end) \/ (box.trims.each[2] /\ isEnded) THEN [moved EXCEPT !.bottom = moved.last + TrimReach(v, box.v, FALSE)] ELSE moved
