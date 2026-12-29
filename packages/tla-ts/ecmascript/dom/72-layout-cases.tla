
\* Case transforms (CSS Text 3 §2.1). A text is a list of code points, and each of them turns into a list of its own.
CasingSmall == <<<<12353, 12354>>, <<12355, 12356>>, <<12357, 12358>>, <<12359, 12360>>, <<12361, 12362>>, <<12437, 12363>>, <<12438, 12369>>, <<110898, 12371>>, <<12387, 12388>>, <<12419, 12420>>, <<12421, 12422>>, <<12423, 12424>>, <<12430, 12431>>, <<110928, 12432>>, <<110929, 12433>>, <<110930, 12434>>, <<12449, 12450>>, <<12451, 12452>>, <<12453, 12454>>, <<12455, 12456>>, <<12457, 12458>>, <<12533, 12459>>, <<12784, 12463>>, <<12534, 12465>>, <<110933, 12467>>, <<12785, 12471>>, <<12786, 12473>>, <<12483, 12484>>, <<12787, 12488>>, <<12788, 12492>>, <<12789, 12495>>, <<12790, 12498>>, <<12791, 12501>>, <<12792, 12504>>, <<12793, 12507>>, <<12794, 12512>>, <<12515, 12516>>, <<12517, 12518>>, <<12519, 12520>>, <<12795, 12521>>, <<12796, 12522>>, <<12797, 12523>>, <<12798, 12524>>, <<12799, 12525>>, <<12526, 12527>>, <<110948, 12528>>, <<110949, 12529>>, <<110950, 12530>>, <<110951, 12531>>, <<65383, 65393>>, <<65384, 65394>>, <<65385, 65395>>, <<65386, 65396>>, <<65387, 65397>>, <<65391, 65410>>, <<65388, 65428>>, <<65389, 65429>>, <<65390, 65430>>>>
CasingKana(cp) == LET at == {i \in DOMAIN CasingSmall : CasingSmall[i][1] = cp} IN IF at = {} THEN cp ELSE CasingSmall[CHOOSE i \in at : TRUE][2]
\* The full-width form of a code point: what it is the narrow form of, or what is its wide form.
CasingWides == <<<<65440, 12644>>, <<65512, 9474>>, <<65513, 8592>>, <<65514, 8593>>, <<65515, 8594>>, <<65516, 8595>>, <<65517, 9632>>, <<65518, 9675>>, <<162, 65504>>, <<163, 65505>>, <<172, 65506>>, <<175, 65507>>, <<166, 65508>>,
                 <<165, 65509>>, <<8361, 65510>>, <<10629, 65375>>, <<10630, 65376>>>>
CasingWide(cp, isKept) ==
  LET at == {i \in DOMAIN CasingWides : CasingWides[i][1] = cp} IN
  CASE cp \in 33..126 -> cp + 65248 [] cp = 32 -> IF isKept THEN 12288 ELSE 32
    [] cp \in 65441..65470 -> cp - 52848 [] cp \in 65474..65479 -> cp - 52851 [] cp \in 65482..65487 -> cp - 52853 [] cp \in 65490..65495 -> cp - 52855 [] cp \in 65498..65500 -> cp - 52857
    [] cp \in 65377..65439 -> StringToCodePoints(Normalize(<<cp>>, "NFKC"))[1] [] at # {} -> CasingWides[CHOOSE i \in at : TRUE][2] [] OTHER -> cp
\* The form of a code point of East Asian width F that isn't full-width.
CasingNarrow(cp) ==
  LET at == {i \in DOMAIN CasingWides : CasingWides[i][2] = cp} IN
  CASE cp \in 65281..65374 -> cp - 65248 [] cp = 12288 -> 32 [] cp \in (65504..65510) \cup {65375, 65376} -> CasingWides[CHOOSE i \in at : TRUE][1] [] OTHER -> cp
CasingUpper(cp) == LET mapped == UnicodeMapping(UnicodeUppercaseRuns, UnicodeUppercaseSpecial, cp) IN IF mapped = <<>> THEN <<cp>> ELSE mapped
CasingLower(cp) == LET mapped == UnicodeMapping(UnicodeLowercaseRuns, UnicodeLowercaseSpecial, cp) IN IF mapped = <<>> THEN <<cp>> ELSE mapped
\* The title case of a code point, which is its upper case but for digraphs, ligatures, Georgian and the Greek iota below a letter.
CasingTitle(cp) ==
  LET upper == CasingUpper(cp)
      hasIota == upper[Len(upper)] = 921 /\ cp \in 8064..8191
      rest == ConcatMap(Tail(upper), CasingLower)
      joined == <<upper[1]>> \o (IF hasIota THEN SubSeq(upper, 2, Len(upper) - 1) \o <<837>> ELSE rest)
  IN CASE cp \in 452..460 -> <<453 + 3 * ((cp - 452) \div 3)>> [] cp \in 497..499 -> <<498>> [] cp \in 4304..4351 \/ cp = 329 -> <<cp>>
       [] Len(upper) = 1 -> upper [] hasIota /\ Len(upper) = 2 -> StringToCodePoints(Normalize(CodePointsToUnits(joined), "NFC")) [] OTHER -> joined
CasingIsMark(cp) == CombiningClass(cp) # 0
CasingIsLetter(cp) == cp # 95 /\ (IF cp < 128 THEN cp \in (48..57) \cup (65..90) \cup (97..122) ELSE RxInRanges(CasingLetters, cp) \/ RxInRanges(CasingNumbers, cp))
CasingLetters == LetterCategory(N("L"))
CasingNumbers == LetterCategory(N("N"))
\* Whether a mark above comes after a code point, before the next letter.
CasingHasAbove(cps, i) == IF i > Len(cps) THEN FALSE ELSE CombiningClass(cps[i]) = 230 \/ (CasingIsMark(cps[i]) /\ CasingHasAbove(cps, i + 1))
CasingHasDot(cps, i) == IF i > Len(cps) THEN FALSE ELSE cps[i] = 775 \/ (CombiningClass(cps[i]) \notin {0, 230} /\ CasingHasDot(cps, i + 1))
\* The letter that a mark belongs to.
CasingBase(cps, i) == IF i < 1 THEN 0 ELSE IF CasingIsMark(cps[i]) THEN CasingBase(cps, i - 1) ELSE i
\* Greek in capitals has no accents but a dialytika, which also tells apart two vowels of which the first had one. A lone eta keeps its accent.
CasingAccents == {768, 769, 770, 771, 772, 774, 785, 787, 788, 834, 835}
CasingIsGreek(cp) == cp \in 880..1023 \/ cp \in 7936..8191
CasingLetter(cps, i) == LET Marks[k \in i..(Len(cps) + 1)] == IF k > Len(cps) THEN i ELSE IF CasingIsMark(cps[k]) THEN Marks[k + 1] ELSE k - 1 IN StringToCodePoints(Normalize(CodePointsToUnits(SubSeq(cps, i, Marks[i + 1])), "NFD"))
CasingGreek(cps, i) ==
  LET letter == CasingLetter(cps, i)
      before == CasingBase(cps, i - 1)
      prior == IF before = 0 THEN <<0>> ELSE CasingLetter(cps, before)
      IsAccented(list) == \E k \in 2..Len(list) : list[k] \in CasingAccents
      isParted == prior[1] \in {913, 917, 919, 921, 927, 933, 937, 945, 949, 951, 953, 959, 965, 969} /\ IsAccented(prior) /\ 776 \notin Range(prior)
      isLone == letter = <<951, 769>> /\ ~IsCasedBefore(cps, i - 1) /\ ~IsCasedAfter(cps, i + 1)
      upper == CasingUpper(letter[1])
      hasDots == 776 \in Range(letter) \/ (upper[1] \in {921, 933} /\ isParted)
      base == IF isLone THEN <<905>> ELSE StringToCodePoints(Normalize(CodePointsToUnits(upper \o (IF hasDots THEN <<776>> ELSE <<>>)), "NFC"))
  IN base \o (IF 837 \in Range(letter) THEN <<921>> ELSE <<>>)
CasingInUpper(cps, i, language) ==
  LET cp == cps[i]
      base == CasingBase(cps, i)
  IN CASE language \in {N("tr"), N("az")} /\ cp = 105 -> <<304>>
       [] language = N("lt") /\ cp = 775 /\ base # 0 -> IF base = 0 THEN <<cp>> ELSE IF cps[base] \in {105, 106, 303, 585, 616, 1011, 1110, 1112, 7522, 7588, 7592, 7725, 7883} THEN <<>> ELSE <<cp>>
       [] language = N("el") /\ base # 0 -> IF base = 0 THEN <<cp>> ELSE IF ~CasingIsGreek(cps[base]) THEN CasingUpper(cp) ELSE IF base = i THEN CasingGreek(cps, i) ELSE <<>>
       [] OTHER -> CasingUpper(cp)
CasingInLower(cps, i, language) ==
  LET cp == cps[i] IN
  CASE cp = 931 -> <<IF IsCasedBefore(cps, i - 1) /\ ~IsCasedAfter(cps, i + 1) THEN 962 ELSE 963>>
    [] language \in {N("tr"), N("az")} /\ cp = 304 -> <<105>>
    [] language \in {N("tr"), N("az")} /\ cp = 73 -> <<IF CasingHasDot(cps, i + 1) THEN 105 ELSE 305>>
    [] language \in {N("tr"), N("az")} /\ cp = 775 -> LET base == CasingBase(cps, i) IN IF base = 0 THEN <<cp>> ELSE IF cps[base] = 73 /\ \A k \in (base + 1)..(i - 1) : CombiningClass(cps[k]) # 230 THEN <<>> ELSE <<cp>>
    [] language = N("lt") /\ cp \in {73, 74, 302} /\ CasingHasAbove(cps, i + 1) -> CasingLower(cp) \o <<775>>
    [] language = N("lt") /\ cp = 204 -> <<105, 775, 768>> [] language = N("lt") /\ cp = 205 -> <<105, 775, 769>> [] language = N("lt") /\ cp = 296 -> <<105, 775, 771>>
    [] OTHER -> CasingLower(cp)
CasingInTitle(cps, i, language) == IF cps[i] = 105 /\ language \in {N("tr"), N("az")} THEN <<304>> ELSE CasingTitle(cps[i])
\* The first letter of each word. A word goes on after a mark, a low line, and an apostrophe or a point between two letters.
CasingStarts(cps, isWithin) ==
  LET Joins(i) == cps[i] \in {39, 46, 183, 8217} /\ i > 1 /\ i < Len(cps) /\ (IF i > 1 /\ i < Len(cps) THEN CasingIsLetter(cps[i - 1]) /\ CasingIsLetter(cps[i + 1]) ELSE FALSE)
      Step(acc, i) ==
        LET cp == cps[i] IN
        IF CasingIsLetter(cp) THEN [at |-> IF acc.isWithin THEN acc.at ELSE acc.at \cup {i}, isWithin |-> TRUE] ELSE IF cp = 95 \/ CasingIsMark(cp) \/ cp \in {173, 8204, 8205, 8288} \/ Joins(i) THEN acc ELSE [acc EXCEPT !.isWithin = FALSE]
  IN WebFold(Step, [at |-> {}, isWithin |-> isWithin], [i \in DOMAIN cps |-> i] \o <<>>).at
\* What each unit of a text turns into, as a list of lists of units: the second half of a pair into nothing.
CasingOf(units, case, language, isWithin, isKept) ==
  LET words == Range(WebSplit(case, 1, 1, <<>>))
      cps == StringToCodePoints(units)
      starts == CasingStarts(cps, isWithin)
      \* The Dutch digraph has two capitals.
      IsPaired(i) == language = N("nl") /\ i > 1 /\ cps[i] = 106 /\ i - 1 \in starts /\ (IF i > 1 THEN cps[i - 1] \in {73, 105} ELSE FALSE)
      Cased(i) ==
        CASE N("uppercase") \in words -> CasingInUpper(cps, i, language) [] N("lowercase") \in words -> CasingInLower(cps, i, language)
          [] N("capitalize") \in words -> IF i \in starts THEN CasingInTitle(cps, i, language) ELSE IF IsPaired(i) THEN <<74>> ELSE <<cps[i]>> [] OTHER -> <<cps[i]>>
      Formed(cp) == LET wide == IF N("full-width") \in words THEN CasingWide(cp, isKept) ELSE IF N("-narrow") \in words THEN CasingNarrow(cp) ELSE cp IN IF N("full-size-kana") \in words THEN CasingKana(wide) ELSE wide
      Drawn(i) == LET list == Cased(i) IN CodePointsToUnits([k \in DOMAIN list |-> Formed(list[k])] \o <<>>)
  IN ConcatMap([i \in DOMAIN cps |-> i] \o <<>>, LAMBDA i : IF cps[i] > 65535 THEN <<Drawn(i), <<>>>> ELSE <<Drawn(i)>>)
CasingJoined(drawn, first, last) == ConcatMap(SubSeq(drawn, first, last), LAMBDA units : units)
\* The primary language of what a text is in, in lower case.
CasingLanguage(s, node) == LET tag == WebLanguage(s, IF node.type = "pseudo" THEN node.of ELSE O(s, node).slots.parent) IN WebLower(SubSeq(tag, 1, WebFirstOf(tag, {45}, 1) - 1))
\* A text of a node as its style shows it, or nothing where that changes nothing.
CasingShown(s, node, units, v) ==
  IF v[N("text-transform")] = N("none") THEN <<>> ELSE CasingOf(units, v[N("text-transform")], CasingLanguage(s, node), FALSE, ~LayoutCollapses(v))
