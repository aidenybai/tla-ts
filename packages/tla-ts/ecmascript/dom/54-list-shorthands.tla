\* Shorthands whose values have a grammar of their own, though simpler than those of 54-styles.
\* The end of the property that some tokens lead with and whose rest IsFit, the longest one first, as [v, i], or Absent.
CssLeading(name, ts, IsFit(_)) ==
  LET ends == SelectSeq(CssPropertyMatches(name, ts, 1), LAMBDA r : IsFit(SubSeq(ts, r.i, Len(ts)))) IN
  IF ends = <<>> THEN Absent ELSE ends[CHOOSE k \in DOMAIN ends : \A other \in DOMAIN ends : ends[other].i <= ends[k].i /\ (ends[other].i = ends[k].i => k <= other)]

\* animation-range (Scroll-driven Animations §3.3) and the ranges like it.
CssRangeName(text) == LET ts == CssTokensOf(text) IN IF ts[1].t = "ident" /\ ts[1].v \notin {N("normal"), N("auto")} THEN ts[1].v ELSE Absent
CssRangeParts(shorthand, ts) ==
  LET start == WebStyles[shorthand].subs[1]
      end == WebStyles[shorthand].subs[2]
      lead == CssLeading(start, ts, LAMBDA rest : rest = <<>> \/ (rest # <<>> /\ CssOnlyProperty(end, rest) # Absent))
      first == CssText(CssShortest(start, lead.v))
      name == CssRangeName(first)
      rest == SubSeq(ts, lead.i, Len(ts))
  IN IF lead = Absent THEN Absent ELSE <<first, IF rest # <<>> THEN CssOnlyProperty(end, rest) ELSE IF name = Absent THEN CssInitialOf(end) ELSE name>>
CssRange(name, ts) ==
  LET layers == CssCommas(ts)
      parts == [i \in DOMAIN layers |-> IF layers[i] = <<>> THEN Absent ELSE CssRangeParts(name, layers[i])]
      One(k) == SvgJoin([i \in DOMAIN parts |-> parts[i][k]], N(", "))
      subs == WebStyles[name].subs
  IN IF \E i \in DOMAIN parts : parts[i] = Absent THEN Absent ELSE <<[name |-> subs[1], value |-> One(1)], [name |-> subs[2], value |-> One(2)]>>
CssRangeText(shorthand, list) ==
  LET starts == CssListItems(list[1])
      ends == CssListItems(list[2])
      Layer(i) ==
        LET name == CssRangeName(starts[i])
            isBare == name = starts[i] /\ CssTokensOf(ends[i])[1].t # "ident"
        IN IF ends[i] = (IF name = Absent THEN CssInitialOf(WebStyles[shorthand].subs[2]) ELSE name) THEN starts[i] ELSE starts[i] \o (IF isBare THEN N(" 0% ") ELSE <<32>>) \o ends[i]
  IN IF Len(starts) # Len(ends) THEN <<>> ELSE SvgJoin([i \in DOMAIN starts |-> Layer(i)], N(", "))

\* offset (Motion Path 1 §7).
CssOffsetParts == <<N("offset-distance"), N("offset-rotate")>>
CssOffset(name, slashes) ==
  LET place == N("offset-position")
      path == N("offset-path")
      items == [k \in 1..2 |-> [k |-> "property", name |-> CssOffsetParts[k]]]
      Moves(ts) == IF ts = <<>> THEN [k \in 1..2 |-> Absent] ELSE CssGathered(items, ts)
      Along(ts) == CssLeading(path, ts, LAMBDA rest : Moves(rest) # Absent)
      main == slashes[1]
      placed == CssLeading(place, main, LAMBDA rest : rest = <<>> \/ (rest # <<>> /\ Along(rest) # Absent))
      left == IF placed = Absent THEN main ELSE SubSeq(main, placed.i, Len(main))
      way == IF left = <<>> THEN Absent ELSE Along(left)
      anchor == CssOnlyProperty(N("offset-anchor"), slashes[2])
      texts == (IF placed = Absent THEN <<>> ELSE place :> CssText(CssShortest(place, placed.v)))
               @@ (IF way = Absent THEN <<>> ELSE (path :> CssText(CssShortest(path, way.v))) @@ CssGotTexts(CssOffsetParts, Moves(SubSeq(left, way.i, Len(left)))))
  IN IF main = <<>> \/ Len(slashes) > 2 \/ (placed = Absent /\ way = Absent) THEN Absent ELSE IF Len(slashes) = 1 THEN CssExpand(name, texts)
     ELSE IF anchor = Absent THEN Absent ELSE CssExpand(name, (N("offset-anchor") :> anchor) @@ texts)
CssOffsetText(values) ==
  LET Of(part) == values[N("offset-") \o part]
      distance == IF Of(N("distance")) \in {N("0"), N("0px")} THEN <<>> ELSE Of(N("distance"))
      rotate == IF Of(N("rotate")) \in {N("auto"), N("auto 0deg"), N("auto 0rad")} THEN <<>> ELSE Of(N("rotate"))
      path == IF Of(N("path")) = N("none") /\ distance = <<>> /\ rotate = <<>> THEN <<>> ELSE Of(N("path"))
      place == IF Of(N("position")) = N("normal") THEN <<>> ELSE Of(N("position"))
      kept == SelectSeq(<<place, path, distance, rotate>>, LAMBDA text : text # <<>>)
      main == IF kept = <<>> THEN N("none") ELSE SvgJoin(kept, <<32>>)
  IN IF Of(N("anchor")) = N("auto") THEN main ELSE main \o N(" / ") \o Of(N("anchor"))

\* The rules of gaps (CSS Gap Decorations 1 §4.5), whose lists are of items [count, rules] with a count of <<>> for a rule that doesn't
\* repeat, and each rule has the texts of its width, style and color.
CssGapParts == <<N("width"), N("style"), N("color")>>
CssGapStart == <<N("medium"), N("none"), N("currentcolor")>>
CssGapRule(ts) ==
  LET names == [k \in 1..3 |-> N("column-rule-") \o CssGapParts[k]]
      got == CssGathered([k \in 1..3 |-> [k |-> "property", name |-> names[k]]], ts)
      texts == CssGotTexts(names, got)
  IN IF ts = <<>> THEN Absent ELSE IF got = Absent THEN Absent ELSE [k \in 1..3 |-> IF names[k] \in DOMAIN texts THEN texts[names[k]] ELSE CssGapStart[k]]
CssGapItem(ts) ==
  LET isRepeat == Len(ts) = 1 /\ (IF ts = <<>> THEN FALSE ELSE ts[1].t = "function" /\ WebLower(ts[1].v) = N("repeat"))
      parts == CssCommas(ts[1].args)
  IN IF isRepeat THEN [count |-> CssRawText(CssTrim(parts[1])), rules |-> [i \in 1..(Len(parts) - 1) |-> CssGapRule(CssNoSpace(parts[i + 1]))]] ELSE [count |-> <<>>, rules |-> <<CssGapRule(ts)>>]
CssGapListText(items, Text(_)) ==
  LET Item(item) == LET texts == SvgJoin([i \in DOMAIN item.rules |-> Text(item.rules[i])], N(", ")) IN IF item.count = <<>> THEN texts ELSE N("repeat(") \o item.count \o N(", ") \o texts \o <<41>>
  IN SvgJoin([i \in DOMAIN items |-> Item(items[i])], N(", "))
CssGapRules(ts, names) ==
  LET layers == CssCommas(ts)
      items == [i \in DOMAIN layers |-> CssGapItem(layers[i])]
      isBad == \E i \in DOMAIN items : items[i].rules = <<>> \/ \E k \in DOMAIN items[i].rules : items[i].rules[k] = Absent
      list == [k \in 1..3 |-> WebStyleValue(names[k], CssTokensOf(CssGapListText(items, LAMBDA rule : rule[k])))]
  IN IF isBad THEN Absent ELSE IF \E k \in 1..3 : list[k] = Absent THEN Absent ELSE list[1] \o list[2] \o list[3]
CssGapRulesText(list) ==
  LET Parse(text) ==
        LET layers == CssCommas(CssTokensOf(text))
            Of(ts) ==
              LET parts == CssCommas(ts[1].args) IN
              IF ts[1].t = "function" /\ WebLower(ts[1].v) = N("repeat") THEN [count |-> CssRawText(CssTrim(parts[1])), rules |-> [i \in 1..(Len(parts) - 1) |-> CssRawText(CssTrim(parts[i + 1]))]] ELSE [count |-> <<>>, rules |-> <<CssRawText(ts)>>]
        IN [i \in DOMAIN layers |-> Of(layers[i])] \o <<>>
      each == [k \in 1..3 |-> Parse(list[k])] \o <<>>
      IsLike(one, other) == Len(one) = Len(other) /\ (Len(one) = Len(other) => \A i \in DOMAIN one : one[i].count = other[i].count /\ Len(one[i].rules) = Len(other[i].rules))
      items == [i \in DOMAIN each[1] |-> [count |-> each[1][i].count, rules |-> [r \in DOMAIN each[1][i].rules |-> [k \in 1..3 |-> each[k][i].rules[r]]]]]
      Text(rule) == LET kept == SelectSeq(<<1, 2, 3>>, LAMBDA k : rule[k] # CssGapStart[k]) IN IF kept = <<>> THEN rule[1] ELSE SvgJoin([i \in DOMAIN kept |-> rule[kept[i]]], <<32>>)
  IN IF ~IsLike(each[1], each[2]) \/ ~IsLike(each[1], each[3]) THEN <<>> ELSE CssGapListText(items, Text)
