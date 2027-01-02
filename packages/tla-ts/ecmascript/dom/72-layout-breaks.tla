\* Where lines can end (UAX #14, revision 55, and CSS Text 4 §5). A cell is a character with the marks that combine with it: [c, tags, cp, owner, at,
\* isJoined] has its class, what else the rules ask of it, the item and the last unit that it's from, and whether a zero width joiner ends it.
BreakHard == {"BK", "CR", "LF", "NL"}
BreakIterations == {12293, 12347, 12445, 12446, 12541, 12542}
BreakWaves == {12316, 12448}
BreakDashes == {8208, 8211}
BreakCentered == {12539, 65306, 65307, 65381, 8252, 8263, 8264, 8265, 65281, 65311}
BreakLetters == {"AL", "HL", "NU", "SA", "ID", "CJ", "H2", "H3", "JL", "JV", "JT", "AK", "AS"}
BreakSyllables == {"H2", "H3", "JL", "JV", "JT"}
BreakKindOf(cp) == BreakKinds[WebClassOf(BreakRanges, cp, 1)]
\* How the text of a box breaks, as [word, line, isAsian] with the keywords of its properties.
BreakStyle(g, box) ==
  LET line == box.v[N("line-break")]
      language == WebLower(IF box.node = Null THEN <<>> ELSE WebLanguage(g.s, LayoutElement(IF box.node.type = "pseudo" THEN box.node ELSE ViewTaker(g.s, [k |-> "text", node |-> box.node]))))
  IN [word |-> box.v[N("word-break")], line |-> line, isAsian |-> (\E i \in DOMAIN box.units : box.units[i] >= 160) /\ line \in {N("loose"), N("normal"), N("auto")} /\ CssMatchesLang(<<N("ja"), N("zh"), N("yue")>>, language)]
\* The class of a character with CSS's changes (§5.3 and §5.4).
BreakStyled(kind, cp, style) ==
  LET isLoose == style.line = N("loose")
      Turned(name) == [kind EXCEPT !.c = name]
      letter == [kind EXCEPT !.tags = @ \cup {"letter"}]
      isLetter == kind.c \in BreakLetters \/ (kind.c = "NS" /\ "letter" \in kind.tags)
      own ==
        CASE kind.c = "CJ" -> IF isLoose THEN [letter EXCEPT !.c = "ID"] ELSE [letter EXCEPT !.c = "NS"]
          [] cp \in BreakIterations -> IF isLoose THEN Turned("ID") ELSE kind
          [] cp \in BreakWaves -> IF style.isAsian THEN Turned("ID") ELSE kind
          [] cp \in BreakCentered -> IF isLoose /\ style.isAsian THEN Turned("ID") ELSE kind
          [] "full" \in kind.tags -> IF isLoose /\ style.isAsian THEN Turned("ID") ELSE kind
          [] kind.c = "SA" -> [letter EXCEPT !.c = "AL", !.tags = @ \cup {"south"}]
          [] OTHER -> kind
      told == IF own.c \in BreakLetters /\ "letter" \notin own.tags THEN [own EXCEPT !.tags = @ \cup {"letter"}] ELSE own
  IN IF style.word = N("break-all") /\ isLetter THEN [told EXCEPT !.c = "ID"] ELSE told
\* The cells of a text's units from i on, after some others.
BreakCells(units, v, style, owner, i, acc) ==
  IF i > Len(units) THEN acc ELSE
  LET cp == LetterCode(units, i)
      next == LetterNext(units, i)
      isKept == ~LayoutCollapses(v)
      isEnd == cp = 10 /\ v[N("white-space-collapse")] # N("collapse")
      kind == IF isEnd THEN [c |-> "LF", tags |-> {}] ELSE IF LayoutIsSpace(cp) THEN [c |-> "SP", tags |-> {}] ELSE BreakStyled(BreakKindOf(cp), cp, style)
      isMark == kind.c \in {"CM", "ZWJ"}
      isHeld == isMark /\ (IF acc = <<>> THEN FALSE ELSE acc[Len(acc)].c \notin BreakHard \cup {"SP", "ZW"})
      cell == [c |-> IF isMark THEN "AL" ELSE kind.c, tags |-> IF isMark THEN {} ELSE kind.tags, cp |-> cp, owner |-> owner, at |-> next - 1, isJoined |-> kind.c = "ZWJ"]
  IN BreakCells(units, v, style, owner, next, IF isHeld THEN [acc EXCEPT ![Len(acc)] = [@ EXCEPT !.owner = owner, !.at = next - 1, !.isJoined = kind.c = "ZWJ"]] ELSE Append(acc, cell))
\* What comes before each cell: the last one that's no space, whether a number ends at it, and how many regional indicators do.
BreakPasts(cells) ==
  LET Step(acc, k) ==
        LET name == cells[k].c
            was == IF acc = <<>> THEN [solid |-> 0, isNumber |-> FALSE, flags |-> 0] ELSE acc[Len(acc)]
        IN Append(acc, [solid |-> IF name = "SP" THEN was.solid ELSE k, isNumber |-> name = "NU" \/ (name \in {"SY", "IS"} /\ was.isNumber), flags |-> IF name = "RI" THEN was.flags + 1 ELSE 0])
  IN WebFold(Step, <<>>, [k \in DOMAIN cells |-> k] \o <<>>)
\* Whether a line can end between a cell and the next one, by the rules' numbers. Loose breaks also part inseparable characters.
BreakAllows(cells, pasts, k, isLoose) ==
  LET a == cells[k]
      b == cells[k + 1]
      A(names) == a.c \in names
      B(names) == b.c \in names
      At(i, names) == IF i \in DOMAIN cells THEN cells[i].c \in names ELSE FALSE
      Tagged(i, tag) == IF i \in DOMAIN cells THEN tag \in cells[i].tags ELSE FALSE
      solid == pasts[k].solid
      IsNumberTo(i) == IF i \in DOMAIN pasts THEN pasts[i].isNumber ELSE FALSE
      IsVowelled(i) == At(i, {"AK", "AS"}) \/ Tagged(i, "circle")
      IsStem(i) == At(i, {"AK"}) \/ Tagged(i, "circle")
  IN CASE B(BreakHard) \/ B({"SP", "ZW"}) -> FALSE                                                           \* LB6 and LB7
       [] At(solid, {"ZW"}) -> TRUE                                                                          \* LB8
       [] a.isJoined \/ B({"WJ"}) \/ A({"WJ", "GL"}) -> FALSE                                                \* LB8a, LB11 and LB12
       [] B({"GL"}) /\ ~A({"SP", "BA", "HY", "HH"}) -> FALSE                                                 \* LB12a
       [] B({"CL", "CP", "EX", "SY"}) \/ At(solid, {"OP"}) -> FALSE                                          \* LB13 and LB14
       [] Tagged(solid, "initial") /\ (solid = 1 \/ At(solid - 1, BreakHard \cup {"OP", "QU", "GL", "SP", "ZW"})) -> FALSE    \* LB15a
       [] Tagged(k + 1, "final") /\ (k + 1 = Len(cells) \/ At(k + 2, BreakHard \cup {"SP", "GL", "WJ", "CL", "QU", "CP", "EX", "IS", "SY", "ZW"})) -> FALSE    \* LB15b
       [] A({"SP"}) /\ B({"IS"}) /\ At(k + 2, {"NU"}) -> TRUE                                                \* LB15c
       [] B({"IS"}) \/ (At(solid, {"CL", "CP"}) /\ B({"NS"})) \/ (At(solid, {"B2"}) /\ B({"B2"})) -> FALSE   \* LB15d, LB16 and LB17
       [] A({"SP"}) -> TRUE                                                                                  \* LB18
       [] (B({"QU"}) /\ "initial" \notin b.tags) \/ (A({"QU"}) /\ "final" \notin a.tags) -> FALSE            \* LB19
       [] B({"QU"}) /\ ("wide" \notin a.tags \/ ~Tagged(k + 2, "wide")) -> FALSE                                \* LB19a
       [] A({"QU"}) /\ ("wide" \notin b.tags \/ ~Tagged(k - 1, "wide")) -> FALSE
       [] A({"CB"}) \/ B({"CB"}) -> TRUE                                                                     \* LB20
       [] A({"HY", "HH"}) /\ B({"AL", "HL"}) /\ (k = 1 \/ At(k - 1, BreakHard \cup {"SP", "ZW", "CB", "GL"})) -> FALSE    \* LB20a
       [] isLoose /\ A({"ID"}) /\ b.cp \in BreakDashes -> TRUE
       [] B({"BA", "HH", "HY", "NS"}) \/ A({"BB"}) -> FALSE                                                  \* LB21
       [] (At(k - 1, {"HL"}) /\ A({"HY", "HH"}) /\ ~B({"HL"})) \/ (A({"SY"}) /\ B({"HL"})) -> FALSE          \* LB21a and LB21b
       [] B({"IN"}) -> isLoose /\ A({"IN"})                                                                  \* LB22
       [] (A({"AL", "HL"}) /\ B({"NU"})) \/ (A({"NU"}) /\ B({"AL", "HL"})) -> FALSE                          \* LB23
       [] (A({"PR"}) /\ B({"ID", "EB", "EM"})) \/ (A({"ID", "EB", "EM"}) /\ B({"PO"})) -> FALSE              \* LB23a
       [] (A({"PR", "PO"}) /\ B({"AL", "HL"})) \/ (A({"AL", "HL"}) /\ B({"PR", "PO"})) -> FALSE              \* LB24
       [] B({"PO", "PR"}) /\ (IsNumberTo(k) \/ (A({"CL", "CP"}) /\ IsNumberTo(k - 1))) -> FALSE              \* LB25
       [] A({"PO", "PR"}) /\ (B({"NU"}) \/ (B({"OP"}) /\ (At(k + 2, {"NU"}) \/ (At(k + 2, {"IS"}) /\ At(k + 3, {"NU"}))))) -> FALSE
       [] B({"NU"}) /\ (A({"HY", "IS"}) \/ IsNumberTo(k)) -> FALSE
       [] A({"JL"}) /\ B({"JL", "JV", "H2", "H3"}) -> FALSE                                                  \* LB26
       [] (A({"JV", "H2"}) /\ B({"JV", "JT"})) \/ (A({"JT", "H3"}) /\ B({"JT"})) -> FALSE
       [] (A(BreakSyllables) /\ B({"PO"})) \/ (A({"PR"}) /\ B(BreakSyllables)) -> FALSE                      \* LB27
       [] A({"AL", "HL"}) /\ B({"AL", "HL"}) -> FALSE                                                        \* LB28
       [] (A({"AP"}) /\ IsVowelled(k + 1)) \/ (IsVowelled(k) /\ B({"VF", "VI"})) -> FALSE                    \* LB28a
       [] (IsVowelled(k - 1) /\ A({"VI"}) /\ IsStem(k + 1)) \/ (IsVowelled(k) /\ IsVowelled(k + 1) /\ At(k + 2, {"VF"})) -> FALSE
       [] A({"IS"}) /\ B({"AL", "HL"}) -> FALSE                                                              \* LB29
       [] A({"AL", "HL", "NU"}) /\ B({"OP"}) /\ "wide" \notin b.tags -> FALSE                                \* LB30
       [] A({"CP"}) /\ "wide" \notin a.tags /\ B({"AL", "HL", "NU"}) -> FALSE
       [] A({"RI"}) /\ B({"RI"}) -> pasts[k].flags % 2 = 0                                                   \* LB30a
       [] B({"EM"}) /\ (A({"EB"}) \/ "picture" \in a.tags) -> FALSE                                          \* LB30b
       [] OTHER -> TRUE                                                                                      \* LB31
\* Whether a text only breaks at its spaces, whatever is around it.
BreakIsPlain(units, start) ==
  \A i \in start..Len(units) :
    \/ units[i] \in 97..122 \/ units[i] \in 65..90 \/ units[i] \in 48..57 \/ LayoutIsSpace(units[i])
    \/ (units[i] \in {44, 46} /\ i > start /\ (IF i = start THEN FALSE ELSE ~LayoutIsSpace(units[i - 1])))
BreakIsTame(v) == v[N("word-break")] # N("break-all") /\ v[N("line-break")] # N("anywhere") /\ v[N("white-space-collapse")] # N("break-spaces")
\* Characters that hang at the end of a line as spaces do, without ones that collapse (§4.3.2).
BreakSeparators == {5760, 8287, 12288} \cup (8192..8198) \cup (8200..8202)
\* Whether what ends a line there collapses ("drop"), hangs ("hang"), hangs where it has no room ("lean"), or neither ("stay").
BreakRest(v, isSpace) ==
  LET collapse == v[N("white-space-collapse")] IN
  CASE collapse \in {N("collapse"), N("preserve-breaks")} -> IF isSpace THEN "drop" ELSE "hang"
    [] collapse = N("break-spaces") \/ v[N("text-wrap-mode")] # N("wrap") -> "stay"
    [] OTHER -> "lean"
\* For each item, the values of the nearest box around it and the text or atom before it.
BreakJoints(items, v) ==
  LET Step(acc, item) ==
        LET depth == Len(acc.stack)
            isSolid == item.k \in {"run", "atom", "break"}
            low == IF item.k = "close" THEN LayoutMin(acc.low, depth - 1) ELSE acc.low
        IN [stack |-> CASE item.k = "open" -> Append(acc.stack, item.box.v) [] item.k = "close" -> SubSeq(acc.stack, 1, depth - 1) [] OTHER -> acc.stack,
            low |-> IF isSolid THEN depth ELSE low, out |-> Append(acc.out, acc.stack[LayoutMin(low, depth)])]
  IN WebFold(Step, [stack |-> <<v>>, low |-> 1, out |-> <<>>], items).out
\* How a text gives way where nothing else has room for it: "any" also for its narrowest size, "word" only in a line, or "none" (§5.5).
BreakGives(v) ==
  CASE v[N("text-wrap-mode")] # N("wrap") -> "none" [] v[N("word-break")] = N("break-word") \/ v[N("overflow-wrap")] = N("anywhere") -> "any"
    [] v[N("overflow-wrap")] = N("break-word") -> "word" [] OTHER -> "none"
\* For each item, after which of its units a line can end. An atom has 0 where one can end before it, and 1 where one can after it.
BreakCuts(g, items, v) ==
  LET words == [i \in DOMAIN items |-> IF items[i].k # "atom" THEN <<>> ELSE IF RubyIsGroup(items[i].box) THEN RubyWords(items[i].box) ELSE <<>>]
      styles == [i \in DOMAIN items |-> IF items[i].k = "run" THEN BreakStyle(g, items[i].box) ELSE IF items[i].k # "atom" THEN Absent ELSE IF CombineIs(items[i].box) THEN BreakStyle(g, items[i].box.whole) ELSE IF words[i] # <<>> THEN BreakStyle(g, words[i][1]) ELSE Absent] \o <<>>
      Atom(i) == <<[c |-> "CB", tags |-> {"atom"}, cp |-> 65532, owner |-> i, at |-> 1, isJoined |-> FALSE]>>
      Read(acc, i) ==
        CASE items[i].k = "run" -> BreakCells(items[i].seen, items[i].box.v, styles[i], i, items[i].box.start, acc)
          [] items[i].k = "atom" -> acc \o (LET own == IF CombineIs(items[i].box) THEN CombineCells(g, items[i].box, i) ELSE IF words[i] # <<>> THEN RubyRunes(g, items[i].box, i) ELSE <<>> IN IF own = <<>> THEN Atom(i) ELSE own)
          [] items[i].k = "break" -> Append(acc, [Atom(i)[1] EXCEPT !.c = "BK"])
          [] OTHER -> acc
      cells == WebFold(Read, <<>>, [i \in DOMAIN items |-> i] \o <<>>)
      pasts == BreakPasts(cells)
      joints == BreakJoints(items, v)
      Worn(k) == items[cells[k].owner].box.v
      IsAtom(k) == cells[k].c = "CB" /\ "atom" \in cells[k].tags
      \* An atom breaks from everything but a space after it and what forbids breaks on its own (§5.1).
      IsGlue(k) == cells[k].isJoined \/ cells[k].c = "WJ" \/ (cells[k].c = "GL" /\ cells[k].cp # 160)
      IsSpaced(k) == cells[k].c = "SP"
      Allows(k) ==
        LET first == styles[cells[k].owner]
            second == styles[cells[k + 1].owner]
            isLoose == first.line = N("loose")
            isLetters == "letter" \in cells[k].tags /\ "letter" \in cells[k + 1].tags
            isHangul == cells[k].c \in BreakSyllables /\ cells[k + 1].c \in BreakSyllables
        IN CASE cells[k].c \in BreakHard \/ cells[k + 1].c \in BreakHard -> FALSE
             [] IsAtom(k) \/ IsAtom(k + 1) -> IF IsAtom(k) THEN IF IsAtom(k + 1) THEN TRUE ELSE ~IsGlue(k + 1) /\ ~IsSpaced(k + 1) ELSE ~IsGlue(k)
             [] (IsSpaced(k) \/ cells[k].cp \in BreakSeparators) /\ Worn(k)[N("white-space-collapse")] = N("break-spaces") -> TRUE
             [] first.line = N("anywhere") -> ~IsSpaced(k + 1) \/ Worn(k + 1)[N("white-space-collapse")] = N("break-spaces")
             [] cells[k].cp = 173 /\ Worn(k)[N("hyphens")] = N("none") -> FALSE
             [] isLetters /\ first.word = N("keep-all") -> FALSE
             [] isHangul /\ first.word = N("keep-hangul") -> FALSE
             \* Without a dictionary, a line can end between any two letters of a script that needs one (§5.2.1.3).
             [] "south" \in cells[k].tags /\ "south" \in cells[k + 1].tags /\ first.word # N("manual") /\ second.word # N("manual") -> TRUE
             [] OTHER -> BreakAllows(cells, pasts, k, isLoose)
      IsWrapped(k) == IF cells[k].owner = cells[k + 1].owner \/ IsSpaced(k) \/ cells[k].c = "ZW" THEN IF IsAtom(k) THEN TRUE ELSE Worn(k)[N("text-wrap-mode")] = N("wrap") ELSE joints[cells[k + 1].owner][N("text-wrap-mode")] = N("wrap")
      Mark(acc, k) ==
        IF k = Len(cells) THEN IF IsSpaced(k) THEN [acc EXCEPT ![cells[k].owner] = @ \cup {cells[k].at}] ELSE acc
        ELSE IF ~IsWrapped(k) THEN acc ELSE IF ~Allows(k) THEN acc
        ELSE LET ended == [acc EXCEPT ![cells[k].owner] = @ \cup {cells[k].at}] IN IF items[cells[k + 1].owner].k = "atom" /\ cells[k].owner # cells[k + 1].owner THEN [ended EXCEPT ![cells[k + 1].owner] = @ \cup {0}] ELSE ended
  IN WebFold(Mark, [i \in DOMAIN items |-> {}] \o <<>>, [k \in DOMAIN cells |-> k] \o <<>>)
\* Whether a line can end before an item where nothing else has room: a text, or a space that takes room like one (§4.1).
BreakIsBody(item) == item.k = "text" \/ (IF item.k = "space" THEN item.v[N("white-space-collapse")] = N("break-spaces") ELSE FALSE)
\* The items of a block with those of its texts, which are cut where lines can end.
BreakRuns(g, items, v) ==
  LET isPlain == \A i \in DOMAIN items : IF items[i].k # "run" THEN IF items[i].k = "atom" THEN ~CombineIs(items[i].box) /\ ~RubyIsGroup(items[i].box) ELSE TRUE ELSE BreakIsTame(items[i].box.v) /\ BreakIsPlain(items[i].seen, items[i].box.start)
      cuts == IF isPlain THEN Absent ELSE BreakCuts(g, items, v)
      isStiff == BreakGives(v) = "none" /\ \A i \in DOMAIN items : IF items[i].k \in {"run", "open"} THEN BreakGives(items[i].box.v) = "none" ELSE TRUE
      joints == IF isStiff THEN <<>> ELSE BreakJoints(items, v)
      \* Texts that are apart only for justification part where a character ends.
      IsApart(list, k) == BreakIsBody(list[k]) /\ list[k - 1].k = "text" /\ list[k].from \in Range(BreakClusters(list[k].told, list[k - 1].from, LayoutMin(list[k].from + 2, list[k].to)))
      Seamed(list, i) == IF isStiff THEN list ELSE [k \in DOMAIN list |-> IF k = 1 THEN IF BreakIsBody(list[1]) THEN [list[1] EXCEPT !.seam = BreakGives(joints[i])] ELSE list[1]
                                                     ELSE IF IsApart(list, k) THEN [list[k] EXCEPT !.seam = BreakGives(list[k].v)] ELSE list[k]] \o <<>>
      Of(i) ==
        LET item == items[i]
            box == item.box
        IN CASE item.k = "run" -> Seamed(LayoutWords(box, box.units, item.shown, IF isPlain THEN Absent ELSE cuts[i], box.start, box.start, <<>>), i)
             [] item.k = "atom" /\ ~isPlain -> <<[item EXCEPT !.isStart = @ /\ (i = 1 \/ 0 \in cuts[i] \/ \A k \in 1..(i - 1) : items[k].k \notin {"run", "atom", "break"}), !.isEnd = @ /\ (1 \in cuts[i] \/ \A k \in (i + 1)..Len(items) : items[k].k \notin {"run", "atom"})]>>
             [] OTHER -> <<item>>
  IN ConcatMap([i \in DOMAIN items |-> i] \o <<>>, Of)

\* Where the characters of a text that belong together end, from a unit to before another one.
BreakClusters(units, first, end) ==
  LET style == [word |-> N("break-all"), line |-> N("strict"), isAsian |-> FALSE]
      cells == BreakCells(SubSeq(units, 1, end - 1), N("white-space-collapse") :> N("break-spaces"), style, 1, first, <<>>)
      pasts == BreakPasts(cells)
      IsWhole(k) ==
        LET a == BreakKindOf(cells[k].cp)
            b == BreakKindOf(cells[k + 1].cp)
        IN CASE cells[k].isJoined -> "picture" \in b.tags \/ b.c \in {"EB", "ID"}
             [] b.c = "EM" -> a.c = "EB"
             [] a.c = "JL" -> b.c \in {"JL", "JV", "H2", "H3"} [] a.c \in {"JV", "H2"} -> b.c \in {"JV", "JT"} [] a.c \in {"JT", "H3"} -> b.c = "JT"
             [] a.c = "RI" /\ b.c = "RI" -> pasts[k].flags % 2 = 1
             \* The Thai and Lao vowels that go with the letter before them.
             [] OTHER -> cells[k + 1].cp \in {3635, 3763}
  IN ConcatMap([k \in DOMAIN cells |-> k] \o <<>>, LAMBDA k : IF k < Len(cells) /\ (IF k < Len(cells) THEN IsWhole(k) ELSE FALSE) THEN <<>> ELSE <<cells[k].at + 1>>)
BreakIsPliant(item, kinds) == IF item.k # "text" THEN FALSE ELSE BreakGives(item.v) \in kinds
\* Whether two texts can part where they meet, for which the box around both decides.
BreakIsSeam(items, i, kinds) ==
  LET solid == {k \in 1..(i - 1) : ~LayoutIsMark(items[k])}
      last == CHOOSE k \in solid : \A other \in solid : other <= k
  IN IF ~BreakIsBody(items[i]) \/ solid = {} THEN FALSE ELSE items[i].seam \in kinds /\ items[last].k = "text"
\* What a line shows where it ends within a word (§6.2).
BreakHyphen(text) == IF text = N("auto") THEN <<8208>> ELSE CssUnquoted(text)
BreakPiece(g, item, from, to) == [item EXCEPT !.from = from, !.to = to, !.w = LayoutRunWidth(item.v, item.told, CasingShown(g.s, item.node, item.told, item.v), from, to)]
\* The items as they are for the narrowest lines.
BreakNarrow(g, items) ==
  LET Of(i) ==
        LET item == items[i]
            ends == BreakClusters(item.told, item.from, item.to)
            Piece(k) == LET piece == BreakPiece(g, item, IF k = 1 THEN item.from ELSE ends[k - 1], ends[k]) IN IF k = Len(ends) THEN piece ELSE [piece EXCEPT !.isEnd = TRUE, !.hyphen = 0]
        IN IF ~BreakIsPliant(item, {"any"}) \/ item.to - item.from < 2 THEN <<item>> ELSE [k \in DOMAIN ends |-> Piece(k)] \o <<>>
      Joined(acc, i) == (IF BreakIsSeam(items, i, {"any"}) THEN LayoutSolidEnds(acc) ELSE acc) \o Of(i)
  IN IF \A i \in DOMAIN items : ~BreakIsPliant(items[i], {"any"}) /\ (IF BreakIsBody(items[i]) THEN items[i].seam # "any" ELSE TRUE) THEN items ELSE WebFold(Joined, <<>>, [i \in DOMAIN items |-> i] \o <<>>)
\* Where to break a chunk that's wider than its line, which has some width already: the index of an item, and before which of its units, or
\* Absent. It's the last place that fits, or else the first one.
BreakPlace(g, items, first, last, used, room) ==
  LET Step(acc, i) ==
        LET item == items[i]
            ends == BreakClusters(item.told, item.from, item.to)
            back == IF acc.isBegun /\ BreakIsSeam(items, i, {"any", "word"}) THEN <<i, item.from>> ELSE acc.back
            Fit(done, end) == IF done.isOver THEN done ELSE LET w == done.w + BreakPiece(g, item, done.at, end).w IN IF w > room THEN [done EXCEPT !.isOver = TRUE] ELSE [w |-> w, at |-> end, isOver |-> FALSE]
            fit == WebFold(Fit, [w |-> acc.w, at |-> item.from, isOver |-> FALSE], ends)
            isText == BreakIsPliant(item, {"any", "word"})
            isFit == acc.w + item.w <= room
            inner == IF isText THEN Len(ends) > 1 ELSE FALSE
            told == [w |-> acc.w + item.w, isBegun |-> acc.isBegun \/ item.k \in {"text", "atom", "space"}, back |-> back, place |-> Absent]
        IN CASE acc.place # Absent -> acc
             [] acc.w > room /\ back # Absent -> [acc EXCEPT !.place = back]
             [] isFit -> IF inner THEN [told EXCEPT !.back = <<i, ends[Len(ends) - 1]>>] ELSE told
             [] inner /\ (IF inner THEN fit.at # item.from ELSE FALSE) -> [acc EXCEPT !.place = <<i, fit.at>>]
             [] back # Absent -> [acc EXCEPT !.place = back]
             [] inner -> [acc EXCEPT !.place = <<i, ends[1]>>]
             [] OTHER -> told
  IN WebFold(Step, [w |-> used, isBegun |-> FALSE, back |-> Absent, place |-> Absent], [i \in 1..(last + 1 - first) |-> first + i - 1] \o <<>>).place
\* The items with one of them cut before a unit, where a line can then end.
BreakAt(g, items, place) ==
  LET i == place[1]
      item == items[i]
      before == SubSeq(items, 1, i - 1)
      after == SubSeq(items, i + 1, Len(items))
  IN IF place[2] = item.from THEN LayoutSolidEnds(before) \o SubSeq(items, i, Len(items))
     ELSE before \o <<[BreakPiece(g, item, item.from, place[2]) EXCEPT !.isEnd = TRUE, !.hyphen = 0], BreakPiece(g, item, place[2], item.to)>> \o after

\* A line with the width of each tab, which reaches the next stop that's at least half a zero away (§4.4).
BreakTabbed(box, line, indent) ==
  LET font == LayoutFont(box.v)
      Length(name) == LayoutOr(LayoutLength(name, box.v[name], font.size), 0)
      space == FontRunWidth(font, <<32>>, 1, 2) + Length(N("letter-spacing")) + Length(N("word-spacing"))
      least == FontRunWidth(font, <<48>>, 1, 2) \div 2
      Wide(item, x) ==
        LET size == item.v[N("tab-size")]
            length == LayoutLength(N("left"), size, 0)
            stop == IF length # Absent /\ FetchFind(size, N("px"), 1) # 0 THEN length ELSE LayoutUnits(NumMul(StrToNum(size), LayoutNum(space)))
            rest == stop - (x % stop)
        IN IF stop <= 0 THEN 0 ELSE IF rest < least THEN rest + stop ELSE rest
      Step(acc, item) == LET told == IF BreakIsTab(item) THEN [item EXCEPT !.w = Wide(item, acc.x)] ELSE item IN [x |-> acc.x + told.w, out |-> Append(acc.out, told)]
  IN IF \A i \in DOMAIN line : ~BreakIsTab(line[i]) THEN line ELSE WebFold(Step, [x |-> indent, out |-> <<>>], line).out
BreakIsTab(item) == IF item.k # "space" THEN FALSE ELSE item.isKept /\ item.told[item.from] = 9
