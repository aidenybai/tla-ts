\* Text that's set across in a vertical line (CSS Writing Modes 4 §9.1). Each run that combines is an atom, whose whole field has the text with the
\* style of a horizontal line of its own. How many characters may combine: any for "all", none for 0.
CombineMost(v) ==
  IF N("-combine") \notin DOMAIN v THEN 0
  ELSE LET words == WebSplit(v[N("-combine")], 1, 1, <<>>) IN IF words[1] = N("all") THEN LayoutLimit ELSE IF Len(words) = 1 THEN 2 ELSE LayoutWhole(words[2])
CombineIs(box) == "whole" \in DOMAIN box
CombineStyle(values) ==
  IF values[N("text-combine-upright")] = N("none") \/ values[N("writing-mode")] \notin {N("vertical-rl"), N("vertical-lr")} THEN <<>> ELSE N("-combine") :> values[N("text-combine-upright")]
\* The character next to a run on one side, past the edges of inline boxes whose text combines alike, or Absent. A space that collapses at the end of a block is none.
CombineNext(kids, most, i, step, outer, isSpaced) ==
  IF i \notin DOMAIN kids THEN IF outer = Absent THEN Absent ELSE IF isSpaced THEN 32 ELSE outer
  ELSE LET kid == kids[i]
           solid == {k \in kid.start..Len(kid.units) : ~LayoutCollapses(kid.v) \/ ~LayoutIsSpace(kid.units[k])}
           inner == CombineNext(kid.kids, most, IF step = 1 THEN 1 ELSE Len(kid.kids), step, Absent, FALSE)
       IN CASE kid.k = "text" -> IF solid = {} THEN CombineNext(kids, most, i + step, step, outer, isSpaced \/ kid.start <= Len(kid.units))
                                 ELSE LET at == CHOOSE k \in solid : \A other \in solid : (other - k) * step >= 0 IN IF isSpaced \/ at # (IF step = 1 THEN kid.start ELSE Len(kid.units)) THEN 32 ELSE kid.units[at]
            [] kid.k = "inline" -> IF CombineMost(kid.v) # most THEN Absent ELSE IF inner # Absent THEN IF isSpaced THEN 32 ELSE inner ELSE CombineNext(kids, most, i + step, step, outer, isSpaced)
            [] OTHER -> Absent
\* The content of an inline box or a line with its runs that combine as atoms. A box edge in the middle of a longer run keeps its parts from combining.
CombineKids(kids, v, before, after) ==
  LET most == CombineMost(v)
      Next(i, step) == CombineNext(kids, most, i + step, step, IF step = 1 THEN after ELSE before, FALSE)
      Of(i) ==
        LET kid == kids[i] IN
        CASE kid.k = "inline" -> LET isAlike == CombineMost(kid.v) = most IN <<[kid EXCEPT !.kids = CombineKids(@, kid.v, IF isAlike THEN Next(i, -1) ELSE Absent, IF isAlike THEN Next(i, 1) ELSE Absent)]>>
          [] kid.k = "text" /\ most # 0 -> CombineText(kid, most, Next(i, -1), Next(i, 1))
          [] OTHER -> <<kid>>
  IN ConcatMap([i \in DOMAIN kids |-> i] \o <<>>, Of)
CombineText(kid, most, before, after) ==
  LET size == Len(kid.units)
      IsCounted(unit) == unit \in 48..57
      Part(first, end) == IF first = end THEN <<>> ELSE <<[kid EXCEPT !.start = first, !.units = SubSeq(@, 1, end - 1)]>>
      IsTold(first, end) == end - first <= most /\ (first # kid.start \/ before = Absent \/ (IF before = Absent THEN FALSE ELSE ~IsCounted(before))) /\ (end # size + 1 \/ after = Absent \/ (IF after = Absent THEN FALSE ELSE ~IsCounted(after)))
      Step(acc, i) ==
        LET isIn == IF i > size THEN FALSE ELSE IsCounted(kid.units[i])
            isRun == acc.first # 0
        IN IF isIn THEN IF isRun THEN acc ELSE [acc EXCEPT !.first = i]
           ELSE IF ~isRun THEN acc ELSE IF ~IsTold(acc.first, i) THEN [acc EXCEPT !.first = 0]
           ELSE [out |-> acc.out \o Part(acc.done, acc.first) \o <<CombineAtom(Part(acc.first, i)[1])>>, done |-> i, first |-> 0]
      cut == WebFold(Step, [out |-> <<>>, done |-> kid.start, first |-> 0], [i \in 1..(size + 2 - kid.start) |-> kid.start + i - 1] \o <<>>)
  IN IF kid.start > size THEN <<kid>> ELSE IF most # LayoutLimit THEN cut.out \o Part(cut.done, size + 1) ELSE IF before # Absent \/ after # Absent THEN <<kid>> ELSE <<CombineAtom(kid)>>
\* The line ignores letter spacing and forced breaks. Several characters lose their full-width forms, and don't get any (§9.1.3.1).
CombineAtom(text) ==
  LET v == text.v
      isMany == LayoutGlyphs(text.units, text.start, Len(text.units) + 1) > 1
      cases == SelectSeq(WebSplit(v[N("text-transform")], 1, 1, <<>>), LAMBDA word : word \notin {N("none"), N("full-width")}) \o <<N("-narrow")>>
      isForced == \E i \in text.start..Len(text.units) : text.units[i] = 10
      own == (N("writing-mode") :> N("horizontal-tb")) @@ (N("line-height") :> v[N("font-size")]) @@ (N("letter-spacing") :> N("normal")) @@ (N("text-wrap-mode") :> N("nowrap")) @@ (N("text-indent") :> N("0px"))
             @@ (N("text-align") :> N("start")) @@ (N("text-align-last") :> N("auto")) @@ (N("text-emphasis-style") :> N("none")) @@ (N("text-justify") :> N("none"))
             @@ (IF isMany THEN N("text-transform") :> JoinUnits(cases, <<32>>) ELSE <<>>) @@ (IF isForced THEN N("white-space-collapse") :> N("collapse") ELSE <<>>)
  IN [k |-> "atom", node |-> Null, v |-> LayoutBare @@ v, kids |-> <<>>, flow |-> "flow", display |-> N("inline-block"), whole |-> [text EXCEPT !.v = own @@ v]]
\* The faces of a run of 2 to 4 characters with their forms for a half, a third or a quarter of an em, or nothing where a character has none
\* (https://drafts.csswg.org/css-writing-modes-4/#text-combine-compression).
CombineFaces(faces, codes) ==
  LET tag == CASE Len(codes) = 2 -> N("hwid") [] Len(codes) = 3 -> N("twid") [] OTHER -> N("qwid")
      HasForm(code) == LET font == FontFaceFor(faces, code).font IN IF font = Absent THEN FALSE ELSE LET glyph == FontGlyph(font, code) IN FontSwapped(font, tag, glyph) # glyph
  IN IF faces = <<>> \/ Len(codes) \notin 2..4 THEN <<>> ELSE IF \E i \in DOMAIN codes : ~HasForm(codes[i]) THEN <<>>
     ELSE [i \in DOMAIN faces |-> IF faces[i].font = Absent THEN faces[i] ELSE [faces[i] EXCEPT !.lookups = @ \o FontLookupsIn(faces[i].font, N("GSUB"), {1}, tag :> 1, <<>>)]] \o <<>>
\* Lays a run out as LayoutAlone does an atom: a square of one em, in whose middle the text is, squeezed where it's wider (§9.1.2 and §9.1.3). A
\* fragment's line has the box that one upright letter would have there, for the marks and lines beside it.
CombineAlone(g, box) ==
  LET given == box.whole
      font == LayoutFont(box.v)
      size == font.size
      way == ModeWay(N("horizontal-tb"), g.mode)
      into == ModeInto(g, [turn |-> way, space |-> N("horizontal-tb")])
      bidi == IF BidiWordOf(given.v) \in {N("bidi-override"), N("isolate-override")} THEN N("unicode-bidi") :> N("bidi-override") ELSE <<>>
      Line(text) == [k |-> "block", node |-> Null, v |-> bidi @@ LayoutBare @@ text.v, kids |-> <<text>>, flow |-> "flow", display |-> N("anonymous")]
      shown == FoldLeftSeq(CasingOf(SubSeq(given.units, given.start, Len(given.units)), given.v[N("text-transform")], <<>>, FALSE))
      faces == IF LayoutLineSpan(into, Line(given))[2] <= size THEN <<>> ELSE CombineFaces(font.faces, WebCodePoints(shown))
      line == Line(IF faces = <<>> THEN given ELSE [given EXCEPT !.v = (N("-faces") :> faces) @@ @])
      wide == LayoutLineSpan(into, line)[2]
      lines == LayoutLines(into, line, 0, 0, wide, Absent, <<>>)
      share == IF wide > size THEN NumDiv(NumFromInt(size), NumFromInt(wide)) ELSE OneNum
      Squeezed(units) == IF wide > size THEN (units * size) \div wide ELSE units
      lead == (size - Squeezed(wide)) \div 2
      drop == (size - lines.bottom) \div 2
      over == font.ascent + LayoutHeadroom([font EXCEPT !.line = size])
      dot == EmphasisOf(box.v)
      Put(i) ==
        LET frag == lines.frags[i]
            left == lead + Squeezed(frag.x)
            top == drop + frag.y
        IN [frag EXCEPT !.dot = IF i = 1 THEN dot ELSE Absent, !.rises = <<>>, !.x = left, !.y = top, !.w = lead + Squeezed(frag.x + frag.w) - left, !.line = <<size - over - font.descent - left, 0 - top, font.ascent + font.descent, size>>]
           @@ [scale |-> <<share, OneNum>>, upright |-> [isFirst |-> i = 1, mode |-> box.v[N("writing-mode")], font |-> font]]
      rect == ModeRect(way, 0, 0, size, size)
  IN [dot |-> dot, frags |-> LayoutShift(ModeFrags(way, [i \in DOMAIN lines.frags |-> Put(i)] \o <<>>), 0 - rect[1], 0 - rect[2]), pending |-> <<>>, w |-> size, h |-> size,
      base |-> IF box.v[N("writing-mode")] = N("vertical-lr") THEN size - over ELSE over]
\* What a run is for the end of a line: its text, without the spaces around it (§9.1.2).
CombineCells(g, box, owner) ==
  LET text == box.whole
  IN BreakInner(BreakCells(text.units, text.v, BreakStyle(g, text), owner, text.start, <<>>))
\* The cells of an atom that breaks from others as its text does, without the spaces at its ends. No line ends within it.
BreakInner(cells) ==
  LET solid == {k \in DOMAIN cells : cells[k].c # "SP"}
      first == CHOOSE k \in solid : \A other \in solid : k <= other
      last == CHOOSE k \in solid : \A other \in solid : k >= other
  IN IF solid = {} THEN <<>> ELSE [k \in 1..(last + 1 - first) |-> [cells[first + k - 1] EXCEPT !.at = IF first + k - 1 = last THEN 1 ELSE 2]] \o <<>>
