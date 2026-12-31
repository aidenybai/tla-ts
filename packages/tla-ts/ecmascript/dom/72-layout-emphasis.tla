\* Emphasis marks (CSS Text Decoration 4 §3): each is laid out as ruby text over or under its letter. A text's are [units, font, size, isUnder, rise, tall],
\* where "rise" is how far ruby on the same side moves them away from the text.
EmphasisOf(v) ==
  LET token == CssTokensOf(v[N("text-emphasis-style")])[1]
      words == Range(WebSplit(v[N("text-emphasis-style")], 1, 1, <<>>))
      isOpen == N("open") \in words
      points == WebCodePoints(token.v)
      isMark(i) == WebClassOf(BidiClasses, points[i], "L") = "NSM"
      last == IF \A i \in 2..Len(points) : isMark(i) THEN Len(points) ELSE (CHOOSE i \in 2..Len(points) : ~isMark(i) /\ \A j \in 2..(i - 1) : isMark(j)) - 1
      units == CASE token.t = "string" -> CodePointsToUnits(SubSeq(points, 1, last))
                 [] N("dot") \in words -> IF isOpen THEN <<9702>> ELSE <<8226>> [] N("double-circle") \in words -> IF isOpen THEN <<9678>> ELSE <<9673>>
                 [] N("triangle") \in words -> IF isOpen THEN <<9651>> ELSE <<9650>> [] N("sesame") \in words -> IF isOpen THEN <<65094>> ELSE <<65093>>
                 [] OTHER -> IF isOpen THEN <<9675>> ELSE <<9679>>
      size == CssNumberText(NumDiv(CssPixelsOf(v[N("font-size")]), NumFromInt(2))) \o N("px")
      \* The host draws the shapes itself (§3.1), as wide in every orientation as their letters.
      font == LayoutFont([v EXCEPT ![N("font-size")] = size, ![N("text-orientation")] = IF token.t = "string" THEN N("upright") ELSE @])
      side == IF v[N("writing-mode")] \in {N("vertical-rl"), N("vertical-lr")} THEN N("left") ELSE N("under")
  IN IF v[N("text-emphasis-style")] = N("none") \/ units = <<>> THEN Absent
     ELSE [units |-> units, font |-> font, size |-> size, isUnder |-> side \in Range(WebSplit(v[N("text-emphasis-position")], 1, 1, <<>>)), rise |-> 0, tall |-> font.ascent + font.descent]
\* What marks take over and under a text.
EmphasisSides(dot) == IF dot = Absent THEN <<0, 0>> ELSE IF dot.isUnder THEN <<0, dot.tall>> ELSE <<dot.tall, 0>>
\* What a line must add over and under what it has, so that "reach" fits where its height is too small for it (CSS Ruby 1 §3.6).
RubySpare(reach, room, height) ==
  LET spare == LayoutMax(reach[1] + reach[2] - height, 0)
      above == LayoutMin(LayoutMax(reach[1] - room[1], 0), spare)
  IN <<above, LayoutMin(LayoutMax(reach[2] - room[2], 0), spare - above)>>
\* The fragments of a ruby base, whose marks go outside its annotations.
EmphasisLifted(frags, over, under) ==
  LET Lifted(frag) == IF "dot" \notin DOMAIN frag THEN frag ELSE IF frag.dot = Absent THEN frag ELSE [frag EXCEPT !.dot = [@ EXCEPT !.rise = @ + (IF frag.dot.isUnder THEN under ELSE over)]]
  IN [i \in DOMAIN frags |-> Lifted(frags[i])] \o <<>>
\* The marks of a text's letters, which have a gap after them, as [x, y, w, h], none for spaces, controls and punctuation that isn't used as a symbol.
EmphasisPlaces(frag, letters, gap) ==
  LET dot == frag.dot
      points == WebCodePoints(letters)
      isMark(i) == WebClassOf(BidiClasses, points[i], "L") = "NSM"
      Of(cp, name) == RxInRanges(RegExpPropertyRanges[RxLookup(RegExpGeneralCategories, name)[2]], cp)
      isSymbol(cp) == cp \in {35, 37, 38, 64, 167, 182, 1545, 1546, 1642, 8240, 8241, 8266, 8267, 8275, 12349, 65119, 65120, 65130, 65131, 65283, 65285, 65286, 65312}
      isBare(cp) == Of(cp, N("Cc")) \/ Of(cp, N("Cf")) \/ Of(cp, N("Cn")) \/ (Of(cp, N("P")) /\ ~isSymbol(cp))
      advances == BidiAdvances(frag.font, letters)
      starts == WebFold(LAMBDA acc, w : Append(acc, acc[Len(acc)] + w), <<0>>, advances)
      whole == starts[Len(starts)]
      isTall == ModeIsTall(frag.mode)
      long == IF isTall THEN frag.h ELSE frag.w
      At(i) == IF whole = 0 THEN 0 ELSE (starts[i] * long) \div whole
      w == FontRunWidth(dot.font, dot.units, 1, Len(dot.units) + 1)
      \* The physical side of a text that its line's upper side is on.
      isNear == dot.isUnder = (isTall /\ frag.mode # N("sideways-lr"))
      across == IF isTall THEN frag.x ELSE frag.y
      deep == IF isNear THEN across - dot.rise - dot.tall ELSE across + (IF isTall THEN frag.w ELSE frag.h) + dot.rise
      Place(i) ==
        LET after == {j \in (i + 1)..Len(points) : ~isMark(j)}
            end == IF after = {} THEN Len(points) + 1 ELSE CHOOSE j \in after : \A k \in after : j <= k
            along == At(i) + (At(end) - At(i) - gap - w) \div 2
        IN IF isMark(i) \/ isBare(points[i]) \/ (end = i + 1 /\ Of(points[i], N("Z"))) THEN <<>>
           ELSE IF ~isTall THEN <<<<frag.x + along, deep, w, dot.tall>>>>
           ELSE <<<<deep, IF frag.mode = N("sideways-lr") THEN frag.y + frag.h - along - w ELSE frag.y + along, dot.tall, w>>>>
  IN ConcatMap([i \in DOMAIN points |-> i] \o <<>>, Place)
