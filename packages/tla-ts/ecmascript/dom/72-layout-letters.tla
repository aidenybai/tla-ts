
\* First letters and first lines (CSS Pseudo-Elements 4 §2). A box of a first letter knows whose it is, the outermost element first, and what it
\* holds, so that it can be made again with the style of a first line. A box whose first line is one of some elements has them as its leads.
LetterBlocks == {N("block"), N("flow-root"), N("list-item"), N("flow-root list-item"), N("inline-block"), N("inline flow-root list-item"), N("table-cell"), N("table-caption")}
LetterCategory(name) == RegExpPropertyRanges[RegExpGeneralCategories[CHOOSE i \in DOMAIN RegExpGeneralCategories : RegExpGeneralCategories[i][1] = name][2]]
LetterMarks == LetterCategory(N("P"))
LetterOpeners == LetterCategory(N("Ps"))
LetterDashes == LetterCategory(N("Pd"))
LetterSpaces == LetterCategory(N("Zs"))
LetterCombiners == LetterCategory(N("M"))
LetterSeparators == {32, 160, 4961, 65792, 65793, 66463, 67871}
\* What joins one consonant to the next in some Indian scripts (Unicode's Indic_Conjunct_Break).
LetterLinkers == {2381, 2509, 2765, 2893, 3149, 3405}
LetterConsonants == <<2325, 2361, 2392, 2399, 2424, 2431, 2453, 2472, 2474, 2480, 2482, 2482, 2486, 2489, 2524, 2525, 2527, 2527, 2544, 2545, 2709, 2728, 2730, 2736, 2738, 2739, 2741, 2745, 2809, 2809, 2837, 2856, 2858, 2864, 2866, 2867, 2869, 2873, 2908, 2909, 2911, 2911, 2929, 2929, 3093, 3112, 3114, 3129, 3160, 3162, 3349, 3386>>
LetterCode(units, i) == IF units[i] \in 55296..56319 /\ i < Len(units) THEN 65536 + (units[i] - 55296) * 1024 + (units[i + 1] - 56320) ELSE units[i]
LetterNext(units, i) == IF units[i] \in 55296..56319 /\ i < Len(units) THEN i + 2 ELSE i + 1
LetterIsMark(cp) == RxInRanges(LetterMarks, cp)
LetterIsSpace(cp) == cp \in {9, 10, 13} \/ (cp # 12288 /\ RxInRanges(LetterSpaces, cp))
LetterBegin(units, i) == IF i > Len(units) THEN i ELSE LET cp == LetterCode(units, i) IN IF LetterIsMark(cp) \/ LetterIsSpace(cp) THEN LetterBegin(units, LetterTail(units, LetterNext(units, i), FALSE)) ELSE i
\* What belongs to a letter: what combines with it, what a joiner or linker joins to it, and the second half of a flag.
LetterTail(units, i, isFlag) ==
  IF i > Len(units) THEN i ELSE
  LET cp == LetterCode(units, i)
      next == LetterNext(units, i)
  IN CASE cp = 8205 -> LetterTail(units, IF next > Len(units) THEN next ELSE LetterNext(units, next), FALSE)
       [] isFlag /\ cp \in 127462..127487 -> LetterTail(units, next, FALSE)
       [] cp \in LetterLinkers /\ next <= Len(units) /\ RxInRanges(LetterConsonants, LetterCode(units, next)) -> LetterTail(units, LetterNext(units, next), FALSE)
       [] cp \in 127995..127999 \/ RxInRanges(LetterCombiners, cp) -> LetterTail(units, next, FALSE)
       [] OTHER -> i
\* Where the punctuation after a letter ends, given where the last of it did.
LetterClose(units, i, end) ==
  IF i > Len(units) THEN end ELSE
  LET cp == LetterCode(units, i)
      next == LetterTail(units, LetterNext(units, i), FALSE)
  IN IF LetterIsMark(cp) /\ ~RxInRanges(LetterOpeners, cp) /\ ~RxInRanges(LetterDashes, cp) THEN LetterClose(units, next, next)
     ELSE IF LetterIsSpace(cp) /\ cp \notin LetterSeparators \cup {9, 10, 13} THEN LetterClose(units, next, end) ELSE end
\* The units of a text that are its first letter, as <<first, after the last>>, or Absent (§2.2.1). Punctuation whose letter is in another
\* element is one of its own, as in browsers (§2.2.3).
LetterSpan(box, isDutch) ==
  LET units == box.units
      first == LayoutSpacesEnd(units, box.start, ~LayoutCollapses(box.v), FALSE)
      at == IF first > Len(units) THEN first ELSE IF LetterIsMark(LetterCode(units, first)) THEN LetterBegin(units, first) ELSE first
      cp == LetterCode(units, at)
      next == LetterNext(units, at)
      isDigraph == IF ~isDutch \/ next > Len(units) THEN FALSE ELSE cp \in {73, 105} /\ units[next] \in {74, 106}
      end == LetterTail(units, IF isDigraph THEN next + 1 ELSE next, cp \in 127462..127487)
      marks == {i \in first..Len(units) : LetterIsMark(LetterCode(units, i))}
  IN IF at > Len(units) THEN IF marks = {} THEN Absent ELSE <<first, LetterNext(units, CHOOSE i \in marks : \A k \in marks : k <= i)>> ELSE IF LayoutIsSpace(cp) \/ RxInRanges(LetterSpaces, cp) THEN Absent ELSE <<first, LetterClose(units, end, end)>>
\* The style of a target whose parent has another one than the page's.
LetterUnder(g, target, above) == LayoutKnown(g.s, [g.cx EXCEPT !.known = (CssParentOf(g.s, target) :> above) @@ @], target).known[target]
LetterTurned(v) == ModeValues(ModeWay(N("horizontal-tb"), v[N("writing-mode")]), v)
LetterMade(g, owners, holder, text) ==
  LET Styled(acc, owner) == Append(acc, LetterUnder(g, [node |-> owner, pseudo |-> N("::first-letter")], acc[Len(acc)]))
      styles == WebFold(Styled, <<g.cx.known[holder]>>, owners)
      Wrapped(kid, back) ==
        LET i == Len(owners) + 1 - back
            v == LetterTurned(styles[i + 1].used)
            made == [node |-> LayoutPseudo(owners[i], N("::first-letter")), v |-> v, kids |-> <<kid>>, letter |-> [owners |-> owners, holder |-> holder, text |-> text]]
        IN made @@ (IF LayoutFlow(v) = "flow" THEN [k |-> "inline", isFirst |-> TRUE, isLast |-> TRUE] ELSE [k |-> "block", flow |-> LayoutFlow(v), display |-> N("block")])
  IN WebFold(Wrapped, [text EXCEPT !.v = (N("-letters") :> Reverse([i \in DOMAIN owners |-> LayoutPseudo(owners[i], N("::first-letter"))] \o <<>>)) @@ styles[Len(styles)].used], [i \in DOMAIN owners |-> i] \o <<>>)
LetterIsBullet(box) == IF box.k # "inline" THEN FALSE ELSE IF box.node = Null THEN FALSE ELSE IF box.node.type # "pseudo" THEN FALSE ELSE PseudoLast(box.node.name) = N("marker")
LetterIsPlain(box) == IF ModeIsTurned(box) \/ ~LayoutIsBlock(box) THEN FALSE ELSE box.display \in LetterBlocks \cup {N("anonymous")}
LetterHolder(box, holder) == IF box.node = Null THEN holder ELSE LayoutTarget(box.node)
\* The target that a node in a box inherits from, which may be an element without a box, and the styles with those of such elements.
LetterWithin(g, node, holder) ==
  LET up == IF node.type = "pseudo" THEN LayoutElement(node) ELSE WebFlatParent(g.s, node)
      target == LayoutTarget(up)
      isBoxless == IF node = Null \/ up = Null \/ target = holder THEN FALSE ELSE IF target \in DOMAIN g.cx.known THEN g.cx.known[target].values[N("display")] = N("contents") ELSE FALSE
  IN IF isBoxless THEN [cx |-> LayoutKnown(g.s, LetterWithin(g, up, holder).cx, target), holder |-> target] ELSE [cx |-> g.cx, holder |-> holder]
\* The kids of a box with an element's first letter in a box of its own.
LetterCut(g, owner, kids, holder) ==
  LET Step(acc, kid) ==
        LET kept == [acc EXCEPT !.out = Append(@, kid)]
            span == LetterSpan(kid, CssMatchesLang(<<N("nl")>>, WebLanguage(g.s, owner)))
            Piece(first, last) == IF first > last THEN <<>> ELSE <<[kid EXCEPT !.start = first, !.units = SubSeq(@, 1, last)]>>
            inner == LetterCut(g, owner, kid.kids, LetterHolder(kid, holder))
        IN CASE acc.isDone \/ LetterIsBullet(kid) -> kept
             [] kid.k = "text" -> IF LayoutIsBlank(kid) THEN kept ELSE IF span = Absent THEN [kept EXCEPT !.isDone = TRUE]
                                  ELSE [out |-> acc.out \o Piece(kid.start, span[1] - 1) \o <<LetterMade(g, <<owner>>, LetterWithin(g, kid.node, holder).holder, Piece(span[1], span[2] - 1)[1])>> \o Piece(span[2], Len(kid.units)), isDone |-> TRUE]
             [] "letter" \in DOMAIN kid -> [out |-> Append(acc.out, LetterMade(g, <<owner>> \o kid.letter.owners, kid.letter.holder, kid.letter.text)), isDone |-> TRUE]
             \* Where the first block has no line, nothing after it is on a first formatted line (§2.1.1).
             [] kid.k = "inline" \/ LetterIsPlain(kid) -> [out |-> Append(acc.out, [kid EXCEPT !.kids = inner.out]), isDone |-> inner.isDone \/ (kid.k # "inline" /\ kid.node # Null)]
             [] LayoutIsLoose(kid) -> kept
             [] RubyIsGroup(kid) -> LET base == kid.columns[1].base IN IF base = Absent THEN [kept EXCEPT !.isDone = TRUE] ELSE [out |-> Append(acc.out, [kid EXCEPT !.columns[1].base.kids = LetterCut(g, owner, base.kids, LetterHolder(base, holder)).out]), isDone |-> TRUE]
             [] OTHER -> [kept EXCEPT !.isDone = TRUE]
  IN WebFold(Step, [out |-> <<>>, isDone |-> FALSE], kids)
\* Whether a box isn't a block in the flow, or holds the empty ends of an inline box that a block interrupts.
LetterIsPassed(kid) == LayoutIsVoid(kid) \/ (IF kid.k = "block" THEN kid.display = N("anonymous") /\ ~\E i \in DOMAIN kid.kids : LayoutIsBlock(kid.kids[i]) \/ LayoutIsSolid(kid.kids[i], LayoutLimit) ELSE FALSE)
\* A box that knows whose first line its own one is.
LetterLead(owner, box, node) ==
  LET Step(acc, kid) ==
        LET inner == LetterLead(owner, kid, IF kid.node = Null THEN node ELSE kid.node) IN
        IF acc.isDone \/ LetterIsPassed(kid) THEN [acc EXCEPT !.kids = Append(@, kid)] ELSE [kids |-> Append(acc.kids, IF LetterIsPlain(kid) THEN inner ELSE kid), isDone |-> TRUE]
      done == WebFold(Step, [kids |-> <<>>, isDone |-> FALSE], box.kids)
      others == IF "leads" \in DOMAIN box THEN box.leads.owners ELSE <<>>
  IN IF LayoutHasLines(box) THEN [leads |-> [owners |-> <<owner>> \o others, node |-> node]] @@ box ELSE [box EXCEPT !.kids = done.kids]
\* The box of an element with its first letter and its first line, where the page styles them.
LetterFitted(g, node, box) ==
  LET IsStyled(name) == [node |-> node, pseudo |-> name] \in DOMAIN g.cx.known
      cut == IF IsStyled(N("::first-letter")) THEN [box EXCEPT !.kids = LetterCut(g, node, @, LayoutTarget(node)).out] ELSE box
  IN IF box.k \notin {"block", "atom", "part"} THEN box ELSE IF box.display \notin LetterBlocks THEN box ELSE IF IsStyled(N("::first-line")) THEN LetterLead(node, cut, node) ELSE cut
\* What the boxes in a first line inherit from it and from the element that it's of (§2.1.3).
LetterPassed(line, own) ==
  LET IsStyled(name) == name = N("-faces") \/ (IF name \notin DOMAIN WebStyles THEN FALSE ELSE WebStyles[name].isInherited /\ name \notin {N("writing-mode"), N("direction"), N("text-orientation")})
      Mixed(one, other) == [name \in DOMAIN other |-> IF IsStyled(name) THEN one[name] ELSE other[name]]
  IN [own EXCEPT !.values = Mixed(line.values, @), !.used = Mixed(line.used, @)]
LetterRestyled(g, kid, holder) ==
  LET target == LayoutTarget(kid.node)
      here == LetterWithin(g, kid.node, holder)
      own == LayoutKnown(g.s, here.cx, target)
      v == own.known[target].used
      given == here.cx.known[here.holder].used
      \* How a text is cut into items can't differ between the lines.
      isApart == N("inter-character") \in {given[N("text-justify")], kid.v[N("text-justify")]}
  IN CASE kid.k = "text" -> [kid EXCEPT !.v = IF isApart THEN [given EXCEPT ![N("text-justify")] = kid.v[N("text-justify")]] ELSE given]
       [] "letter" \in DOMAIN kid -> LetterMade(g, kid.letter.owners, holder, kid.letter.text)
       [] kid.k = "break" -> [kid EXCEPT !.v = v]
       [] kid.k = "inline" /\ kid.node = Null -> LET inner == LetterRestyled(g, kid.kids[1], holder) IN [kid EXCEPT !.v = LayoutBare @@ inner.v, !.kids = <<inner>>]
       [] kid.k = "inline" /\ kid.node # Null /\ ~LetterIsBullet(kid) -> [kid EXCEPT !.v = LetterTurned(v), !.kids = [i \in DOMAIN kid.kids |-> LetterRestyled([g EXCEPT !.cx = own], kid.kids[i], target)] \o <<>>]
       [] OTHER -> kid
\* The kids of a box as they are in its first line, in the boxes of the first lines that it is.
LetterLined(g, box) ==
  LET leads == box.leads
      holder == LayoutTarget(leads.node)
      \* The first line of an outer block is inside of the block that the line is in (CSS 2 §5.12.1).
      Step(acc, node) ==
        LET own == LetterUnder(g, [LayoutTarget(node) EXCEPT !.pseudo = N("::first-line")], acc.above)
        IN [above |-> own, lines |-> Append(acc.lines, [node |-> LayoutPseudo(node, N("::first-line")), v |-> LetterTurned(own.used)])]
      done == WebFold(Step, [above |-> g.cx.known[holder], lines |-> <<>>], leads.owners)
      cx == [g.cx EXCEPT !.known = (holder :> LetterPassed(done.above, @[holder])) @@ @]
      Wrapped(kids, line) == <<[k |-> "inline", node |-> line.node, v |-> line.v, kids |-> kids, isFirst |-> TRUE, isLast |-> TRUE]>>
  IN WebFold(Wrapped, [i \in DOMAIN box.kids |-> LetterRestyled([g EXCEPT !.cx = cx], box.kids[i], holder)] \o <<>>, Reverse(done.lines))
\* The style of the root inline box of a line, which is in the innermost of the boxes that a first line starts with (CSS Pseudo-Elements 4 §2.1.1).
LetterRoot(box, acc) ==
  LET count == IF acc.later = Absent THEN 0 ELSE Len(box.leads.owners)
  IN IF count = 0 \/ count > Len(acc.line) THEN box.v ELSE IF acc.line[count].k = "open" THEN acc.line[count].box.v ELSE box.v
\* The items of a box, of which those up to one are as in its first line.
LetterMixed(plain, lined, count, last) == IF lined = <<>> THEN plain ELSE [i \in DOMAIN plain |-> IF i <= last THEN lined[i + count] ELSE plain[i]] \o <<>>
