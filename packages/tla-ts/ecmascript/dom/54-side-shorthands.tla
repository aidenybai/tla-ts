\* Shorthands of the newer drafts, by the way that their values split. CssWayOf is Absent for the others.
CssWayOf(name) ==
  LET style == WebStyles[name]
      Starts(prefix) == FetchStarts(name, prefix)
  IN CASE style.syntax = Absent -> Absent
       [] Starts(N("overflow-clip-margin")) \/ style.syntax.k = "property" \/ (IF style.syntax.k = "type" THEN style.syntax.name = "inset-value" ELSE FALSE) -> "same"
       [] Starts(N("border-")) /\ FetchStarts(Reverse(name), Reverse(N("-radius"))) -> "radius"
       [] name = N("corner") \/ (Starts(N("corner-")) /\ style.syntax.k = "some") -> "corner"
       [] name \in {N("column-rule-inset"), N("row-rule-inset")} -> "inset"
       [] name \in {N("column-rule"), N("row-rule")} -> "rule"
       [] name \in {N("animation-range"), N("timeline-trigger-activation-range"), N("timeline-trigger-active-range")} -> "range"
       [] name = N("timeline-trigger-range") -> "ranges"
       [] name = N("timeline-trigger") -> "trigger"
       [] name = N("line-clamp") -> "clamp"
       [] name = N("-webkit-line-clamp") -> "oldClamp"
       [] name = N("mask-border") -> "mask"
       [] name = N("environment") -> "environment"
       [] name = N("text-decoration-skip") -> "skip"
       [] name = N("text-spacing") -> "spacing"
       [] name = N("offset") -> "offset"
       [] OTHER -> Absent
CssAsWay(way, name, ts, slashes) ==
  LET subs == WebStyles[name].subs
      both == [i \in DOMAIN subs |-> WebStyleValue(subs[i], ts)]
      isOneWord == Len(ts) = 1 /\ ts[1].t = "ident"
      Is(word) == isOneWord /\ WebLower(ts[1].v) = word
  IN CASE way = "same" -> IF \E i \in DOMAIN both : both[i] = Absent THEN Absent ELSE ConcatMap(both, LAMBDA one : one)
       [] way = "radius" -> CssRadius(subs, slashes)
       [] way = "corner" ->
            LET got == CssGathered(WebStyles[name].syntax.items, ts)
                shape == IF FetchStarts(Reverse(subs[1]), Reverse(N("-shape"))) THEN subs[1] ELSE subs[2]
            IN IF got = Absent THEN Absent ELSE CssExpand(name, CssGotTexts(<<shape, IF shape = subs[1] THEN subs[2] ELSE subs[1]>>, got))
       [] way = "inset" ->
            LET Pair(list) == [i \in 1..2 |-> CssOnlyProperty(subs[1], <<list[LayoutMin(i, Len(list))]>>)]
                sides == Pair(slashes[1]) \o Pair(slashes[Len(slashes)])
            IN IF Len(slashes) > 2 \/ \E i \in DOMAIN slashes : Len(slashes[i]) \notin 1..2 THEN Absent ELSE IF \E i \in 1..4 : sides[i] = Absent THEN Absent
               ELSE [i \in 1..4 |-> [name |-> subs[i], value |-> sides[i]]]
       [] way = "rule" -> CssGapRules(ts, subs)
       [] way = "range" -> CssRange(name, ts)
       [] way = "ranges" -> CssTriggerRanges(name, ts)
       [] way = "trigger" -> CssTrigger(name, ts)
       [] way = "clamp" -> CssLineClamp(name, ts)
       [] way = "oldClamp" ->
            IF Is(N("none")) THEN CssExpand(name, <<>>) ELSE IF CssAll(WebStyles[name].syntax, ts) = Absent THEN Absent ELSE CssLineClamp(name, ts \o CssTokensOf(N("-webkit-legacy")))
       [] way = "mask" -> CssBorderImage(name, ts)
       [] way = "environment" -> CssEnvironment(name, ts)
       [] way = "skip" ->
            IF Is(N("auto")) THEN CssExpand(name, <<>>) ELSE IF ~Is(N("none")) THEN Absent ELSE [i \in DOMAIN subs |-> [name |-> subs[i], value |-> CssSkipNone[i]]]
       [] way = "spacing" ->
            LET got == CssGathered(<<WebStyles[subs[1]].syntax, WebStyles[subs[2]].syntax>>, ts) IN
            CASE Is(N("none")) -> CssExpand(name, (subs[1] :> N("space-all")) @@ (subs[2] :> N("no-autospace"))) [] Is(N("auto")) -> CssExpand(name, (subs[1] :> N("auto")) @@ (subs[2] :> N("auto")))
              [] got = Absent \/ \E i \in DOMAIN ts : CssIsWord(ts, i, N("auto")) -> Absent [] OTHER -> CssExpand(name, CssGotTexts(subs, got))
       [] OTHER -> CssOffset(name, slashes)
CssAsWayText(way, name, values, list) ==
  LET subs == WebStyles[name].subs
      isFirst == FetchStarts(Reverse(subs[1]), Reverse(N("-shape")))
      shape == list[IF isFirst THEN 1 ELSE 2]
      radius == list[IF isFirst THEN 2 ELSE 1]
      Two(one, other) == IF one = other THEN one ELSE one \o <<32>> \o other
  IN CASE way = "same" -> IF \A i \in DOMAIN list : list[i] = list[1] THEN list[1] ELSE <<>>
       [] way = "radius" -> CssRadiusText(list)
       [] way = "corner" ->
            LET isRound == shape \in {N("round"), N("superellipse(1)")}
                isSharp == radius \in {N("0"), N("0px")}
            IN IF isRound THEN IF isSharp THEN N("0px") ELSE radius ELSE IF isSharp THEN shape ELSE shape \o <<32>> \o radius
       [] way = "inset" -> IF \A i \in DOMAIN list : list[i] = list[1] THEN list[1] ELSE list[1] \o <<32>> \o list[2] \o N(" / ") \o list[3] \o <<32>> \o list[4]
       [] way = "rule" -> CssGapRulesText(list)
       [] way = "range" -> CssRangeText(name, list)
       [] way = "ranges" -> CssTriggerRangesText(list)
       [] way = "trigger" -> CssTriggerText(list)
       [] way = "clamp" ->
            LET lines == IF list[1] = N("auto") /\ list[2] = N("no-ellipsis") THEN <<>> ELSE <<list[1]>>
                kept == lines \o (IF list[2] = N("ellipsis") THEN <<>> ELSE <<list[2]>>) \o (IF list[3] = N("-webkit-legacy") THEN <<list[3]>> ELSE <<>>)
            IN IF list[3] = N("normal") THEN IF list[1] = N("auto") /\ list[2] = N("no-ellipsis") THEN N("none") ELSE <<>> ELSE IF list[3] \in {N("collapse"), N("-webkit-legacy")} THEN SvgJoin(kept, <<32>>) ELSE <<>>
       [] way = "oldClamp" ->
            CASE list = <<N("auto"), N("no-ellipsis"), N("normal")>> -> N("none") [] list[1] # N("auto") /\ Tail(list) = <<N("ellipsis"), N("-webkit-legacy")>> -> list[1] [] OTHER -> <<>>
       [] way = "mask" ->
            LET Is(i) == list[i] = CssInitialOf(subs[i])
                sized == list[2] \o (IF Is(3) /\ Is(4) THEN <<>> ELSE N(" / ") \o (IF Is(3) THEN <<>> ELSE list[3]) \o (IF Is(4) THEN <<>> ELSE (IF Is(3) THEN <<>> ELSE <<32>>) \o N("/ ") \o list[4]))
                kept == (IF Is(1) THEN <<>> ELSE <<list[1]>>) \o (IF Is(2) /\ Is(3) /\ Is(4) THEN <<>> ELSE <<sized>>) \o (IF Is(5) THEN <<>> ELSE <<list[5]>>) \o (IF Is(6) THEN <<>> ELSE <<list[6]>>)
            IN IF kept = <<>> THEN N("none") ELSE SvgJoin(kept, <<32>>)
       [] way = "environment" -> CssEnvironmentText(list)
       [] way = "skip" -> IF list = CssSkipNone THEN N("none") ELSE IF \A i \in DOMAIN subs : list[i] = CssInitialOf(subs[i]) THEN N("auto") ELSE <<>>
       [] way = "spacing" ->
            LET kept == SelectSeq(list, LAMBDA value : value # N("normal")) IN
            CASE list = <<N("space-all"), N("no-autospace")>> -> N("none") [] list = <<N("auto"), N("auto")>> -> N("auto") [] kept = <<>> -> N("normal") [] OTHER -> SvgJoin(kept, <<32>>)
       [] OTHER -> CssOffsetText(values)
CssSkipNone == <<N("no-skip"), N("none"), N("none"), N("none")>>
\* line-clamp (CSS Overflow 4 §5.1).
CssLineClamp(name, ts) ==
  LET subs == WebStyles[name].subs
      isLegacy == ts[Len(ts)].t = "ident" /\ WebLower(ts[Len(ts)].v) = N("-webkit-legacy")
      left == IF isLegacy THEN SubSeq(ts, 1, Len(ts) - 1) ELSE ts
      got == CssGathered(<<WebStyles[subs[1]].syntax.items[1], CssWordSyntax(N("auto")), WebStyles[subs[2]].syntax>>, left)
      lines == IF got[1] = Absent THEN N("auto") ELSE CssText(got[1]) \o (IF got[2] = Absent THEN <<>> ELSE N(" auto"))
  IN IF Len(ts) = 1 /\ CssIsWord(ts, 1, N("none")) THEN CssExpand(name, <<>>) ELSE IF left = <<>> \/ got = Absent THEN Absent
     ELSE CssExpand(name, (subs[1] :> lines) @@ (subs[2] :> IF got[3] = Absent THEN N("ellipsis") ELSE CssText(got[3])) @@ (subs[3] :> IF isLegacy THEN N("-webkit-legacy") ELSE N("collapse")))
CssWordSyntax(word) == [k |-> "words", words |-> {word}]
\* environment (CSS Environment Map 1), whose layers each have a map, an intensity and a turn.
CssEnvironment(name, ts) ==
  LET subs == WebStyles[name].subs
      items == <<[k |-> "type", name |-> "dashed-ident", least |-> Absent, most |-> Absent], [k |-> "property", name |-> subs[2]], [k |-> "property", name |-> subs[3]]>>
      layers == CssCommas(ts)
      got == [i \in DOMAIN layers |-> CssGathered(items, layers[i])]
      One(k) == SvgJoin([i \in DOMAIN got |-> IF got[i][k] = Absent THEN IF k = 1 THEN N("none") ELSE CssInitialOf(subs[k]) ELSE CssText(got[i][k])], N(", "))
      isWord == Len(ts) = 1 /\ ts[1].t = "ident" /\ WebLower(ts[1].v) \in {N("auto"), N("none")}
  IN IF isWord THEN CssExpand(name, subs[1] :> WebLower(ts[1].v)) ELSE IF \E i \in DOMAIN got : got[i] = Absent THEN Absent ELSE CssExpand(name, [sub \in Range(subs) |-> One(CHOOSE k \in 1..3 : subs[k] = sub)])
CssEnvironmentText(list) ==
  LET items == [k \in 1..3 |-> CssListItems(list[k])] \o <<>>
      Layer(i) == items[1][i] \o (IF items[2][i] = N("1") THEN <<>> ELSE <<32>> \o items[2][i]) \o (IF items[3][i] = N("0deg") THEN <<>> ELSE <<32>> \o items[3][i])
  IN IF Len(items[1]) # Len(items[2]) \/ Len(items[1]) # Len(items[3]) THEN <<>> ELSE SvgJoin([i \in DOMAIN items[1] |-> Layer(i)], N(", "))
\* The ranges of a timeline's trigger (Animation Triggers 1 §3).
CssTriggerRange(name, ts) ==
  LET sides == CssSlashes(ts)
      subs == WebStyles[name].subs
      first == IF sides[1] = <<>> THEN Absent ELSE CssRangeParts(subs[1], sides[1])
      second == IF Len(sides) = 1 THEN <<N("auto"), N("auto")>> ELSE IF sides[2] = <<>> THEN Absent ELSE CssRangeParts(subs[2], sides[2])
  IN IF Len(sides) > 2 \/ first = Absent \/ second = Absent THEN Absent ELSE first \o second
CssTriggerRanges(name, ts) ==
  LET layers == CssCommas(ts)
      parts == [i \in DOMAIN layers |-> CssTriggerRange(name, layers[i])]
  IN IF \E i \in DOMAIN parts : parts[i] = Absent THEN Absent ELSE CssTriggerSides(name, parts)
CssTriggerSides(name, parts) ==
  LET longhands == WebStyles[name].longhands IN [k \in 1..4 |-> [name |-> longhands[k], value |-> SvgJoin([i \in DOMAIN parts |-> parts[i][k]], N(", "))]]
CssTriggerRangesText(list) ==
  LET first == CssListItems(list[1])
      second == CssListItems(list[2])
  IN IF Len(first) # Len(second) THEN <<>> ELSE SvgJoin([i \in DOMAIN first |-> first[i] \o (IF second[i] = N("auto") THEN <<>> ELSE N(" / ") \o second[i])], N(", "))
CssTrigger(name, ts) ==
  LET subs == WebStyles[name].subs
      layers == CssCommas(ts)
      Reach(rest) == IF rest = <<>> THEN <<N("normal"), N("normal"), N("auto"), N("auto")>> ELSE CssTriggerRange(subs[3], rest)
      Of(layer) ==
        LET lead == CssLeading(subs[1], layer, LAMBDA rest : rest # <<>>)
            rest == SubSeq(layer, lead.i, Len(layer))
            source == CssLeading(subs[2], rest, LAMBDA left : Reach(left) # Absent)
        IN IF layer = <<>> THEN Absent ELSE IF lead = Absent THEN Absent ELSE IF source = Absent THEN Absent
           ELSE [name |-> CssText(lead.v), source |-> CssText(source.v), sides |-> Reach(SubSeq(rest, source.i, Len(rest)))]
      parts == [i \in DOMAIN layers |-> Of(layers[i])]
  IN IF Len(ts) = 1 /\ CssIsWord(ts, 1, N("none")) THEN CssExpand(name, <<>>) ELSE IF \E i \in DOMAIN parts : parts[i] = Absent THEN Absent
     ELSE <<[name |-> subs[1], value |-> SvgJoin([i \in DOMAIN parts |-> parts[i].name], N(", "))], [name |-> subs[2], value |-> SvgJoin([i \in DOMAIN parts |-> parts[i].source], N(", "))]>> \o CssTriggerSides(subs[3], [i \in DOMAIN parts |-> parts[i].sides])
CssTriggerText(list) ==
  LET items == [k \in 1..3 |-> CssListItems(list[k])] \o <<>>
      Layer(i) == items[1][i] \o <<32>> \o items[2][i] \o (IF items[3][i] = N("normal") THEN <<>> ELSE <<32>> \o items[3][i])
  IN IF list = <<N("none"), N("auto"), N("normal")>> THEN N("none") ELSE IF Len(items[1]) # Len(items[2]) \/ Len(items[1]) # Len(items[3]) THEN <<>> ELSE SvgJoin([i \in DOMAIN items[1] |-> Layer(i)], N(", "))
