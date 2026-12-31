\* Automatic spacing between scripts (CSS Text 4 §8.4). What kind a character is: ideograph, letter, digit, mark or other. The classes are under
\* review (https://github.com/w3c/csswg-drafts/issues/9503), so that punctuation is no ideograph, as in browsers.
AutoKind(cp) ==
  LET Ranged(id) == RxInRanges(RegExpPropertyRanges[id], cp)
      Of(name) == Ranged(RxLookup(RegExpGeneralCategories, name)[2])
  IN CASE cp \in 65..90 \/ cp \in 97..122 -> "letter" [] cp \in 48..57 -> "digit" [] cp < 128 -> "other"
       [] WebClassOf(BidiClasses, cp, "L") = "NSM" -> "mark"
       [] Of(N("P")) -> "other"
       [] cp \in 12353..12543 \/ cp \in 12736..12799 \/ Ranged(RxLookup(RegExpScripts, N("Han"))[3]) -> "ideograph"
       [] LayoutIsWide(cp) \/ cp \in 4352..4447 \/ cp \in 131072..262143 -> "other"
       [] Of(N("L")) \/ Of(N("M")) -> "letter" [] Of(N("Nd")) -> "digit" [] OTHER -> "other"
\* A text item as [isBare, lead, first, last]: how many units of marks it starts with, whether it has nothing else, and the kinds of its ends.
AutoEnds(item) ==
  LET points == WebCodePoints(SubSeq(item.told, item.from, item.to - 1))
      kinds == [i \in DOMAIN points |-> AutoKind(points[i])] \o <<>>
      solid == SelectSeq([i \in DOMAIN kinds |-> i] \o <<>>, LAMBDA i : kinds[i] # "mark")
      \* A letter that a transform made as wide as an ideograph is none, nor is one that stands upright in vertical text.
      Shown(kind) == IF kind # "ideograph" /\ (item.isWide \/ LayoutFont(item.v).up = "all") THEN "other" ELSE kind
  IN IF solid = <<>> THEN [isBare |-> TRUE, lead |-> 0, first |-> "mark", last |-> "mark"]
     ELSE [isBare |-> FALSE, lead |-> Len(CodePointsToUnits(SubSeq(points, 1, solid[1] - 1))), first |-> Shown(kinds[solid[1]]), last |-> Shown(kinds[solid[Len(solid)]])]
\* How wide the gap between two kinds is by the style of the innermost box around both.
AutoGap(v, one, other) ==
  LET words == Range(WebSplit(v[N("text-autospace")], 1, 1, <<>>))
      isPlain == words \cap {N("ideograph-alpha"), N("ideograph-numeric"), N("punctuation"), N("no-autospace")} = {}
      font == LayoutFont(v)
      isAsked == \/ {one, other} = {"ideograph", "letter"} /\ (isPlain \/ N("ideograph-alpha") \in words)
                 \/ {one, other} = {"ideograph", "digit"} /\ (isPlain \/ N("ideograph-numeric") \in words)
  IN IF ~isAsked THEN 0 ELSE LayoutUnits(NumMul(StrToNum(v[N("text-autospace-size")]), LayoutNum(FontRunWidth(font, <<27700>>, 1, 2))))
\* The items with an empty text for each gap, which stands in the innermost box around both sides. A space alone between them can become one.
LayoutSpaced(g, box, items) ==
  LET Lowered(last, depth, out, v) == IF last = Absent THEN last ELSE IF depth > last.depth THEN last ELSE [last EXCEPT !.depth = depth, !.at = Len(out), !.v = v]
      Made(item, w) == [item EXCEPT !.w = w, !.isEnd = FALSE, !.isWide = FALSE, !.hyphen = 0, !.isHyphened = FALSE, !.rest = "stay", !.seam = "none"]
      Ended(acc, item, kind) ==
        LET out == Append(acc.out, item) IN [acc EXCEPT !.out = out, !.last = IF kind = "other" THEN Absent ELSE [kind |-> kind, item |-> item, depth |-> Len(acc.stack), at |-> Len(out), v |-> acc.stack[Len(acc.stack)], own |-> Len(acc.stack), space |-> 0]]
      Texted(begun, item) ==
        LET ends == AutoEnds(item)
            \* Marks belong to the character before them, also where that one is another item.
            isLed == ends.lead # 0 /\ begun.last # Absent
            acc == IF isLed THEN Ended(begun, BreakPiece(g, item, item.from, item.from + ends.lead), begun.last.kind) ELSE begun
            rest == IF isLed THEN BreakPiece(g, item, item.from + ends.lead, item.to) ELSE item
            last == acc.last
            gap == IF last = Absent THEN 0 ELSE AutoGap(last.v, last.kind, ends.first)
            made == IF last.own = last.depth THEN [Made(last.item, gap) EXCEPT !.from = last.item.to] ELSE [Made(rest, gap) EXCEPT !.to = rest.from]
            spaced == IF gap = 0 THEN acc ELSE IF last.space # 0 THEN [acc EXCEPT !.out[last.space].w = gap] ELSE [acc EXCEPT !.out = SubSeq(@, 1, last.at) \o <<made>> \o SubSeq(@, last.at + 1, Len(@))]
        IN IF ends.isBare THEN Ended(begun, item, IF begun.last = Absent THEN "other" ELSE begun.last.kind) ELSE Ended(spaced, rest, ends.last)
      Step(acc, item) ==
        CASE item.k = "text" -> Texted(acc, item)
          [] item.k = "open" -> [acc EXCEPT !.stack = Append(@, item.box.v), !.out = Append(@, item), !.last = IF item.w # 0 THEN Absent ELSE @]
          [] item.k = "close" -> LET stack == SubSeq(acc.stack, 1, Len(acc.stack) - 1) IN [out |-> Append(acc.out, item), stack |-> stack, last |-> IF item.w # 0 THEN Absent ELSE Lowered(acc.last, Len(stack), Append(acc.out, item), stack[Len(stack)])]
          [] item.k = "loose" -> [acc EXCEPT !.out = Append(@, item)]
          [] item.k = "space" /\ acc.last # Absent -> [acc EXCEPT !.out = Append(@, item), !.last = IF @.space = 0 /\ ~item.isKept /\ N("replace") \in Range(WebSplit(@.v[N("text-autospace")], 1, 1, <<>>)) THEN [@ EXCEPT !.space = Len(acc.out) + 1] ELSE Absent]
          [] OTHER -> [acc EXCEPT !.out = Append(@, item), !.last = Absent]
  IN RubyLapped(g, box, IF ~\E i \in DOMAIN items : (IF items[i].k = "text" THEN items[i].isWide ELSE FALSE) THEN items ELSE WebFold(Step, [out |-> <<>>, stack |-> <<box.v>>, last |-> Absent], items).out)
LayoutIsGap(item) == IF item.k = "text" THEN item.from = item.to ELSE FALSE
