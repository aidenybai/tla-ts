\* What a property's grammar leaves to prose: which of its matches are invalid, and the shortest form of the others.
CssGivenParts(name, ts) == LET parts == CssAll(WebStyles[name].syntax, ts) IN IF parts = Absent THEN Absent ELSE IF AnchorIsMisused(name, ts) \/ CssIsMisfit(name, parts) \/ CssHasBadFunction(name, parts) \/ (~WebStyles[name].takesPercent /\ \E i \in DOMAIN parts : parts[i].t = "math" /\ <<37>> \in CssPartUnits(<<parts[i]>>)) THEN Absent ELSE parts
CssGridLines == {N("grid-row-start"), N("grid-row-end"), N("grid-column-start"), N("grid-column-end")}
CssTagged == {N("font-feature-settings"), N("font-variation-settings")}
CssIsMisfit(name, parts) ==
  LET IsBad(part) ==
        CASE name \in CssTagged -> part.t = "string" /\ (Len(part.v) # 4 \/ \E k \in DOMAIN part.v : part.v[k] \notin 32..126)
          [] name = N("font-language-override") -> part.t = "string" /\ (Len(part.v) \notin 1..4 \/ \E k \in DOMAIN part.v : part.v[k] \notin 32..126)
          [] name = N("animation-name") -> part.t = "string" /\ part.v = <<>>
          [] name = N("column-width") -> (part.t = "number" /\ part.unit = <<37>>) \/ (part.t = "math" /\ (IF part.t = "math" THEN CssMathBase(part.tree, "percentage") # "length" ELSE FALSE))
          [] name \in CssGridLines -> part.t = "number" /\ NumIsZero(part.n)
          [] OTHER -> FALSE
      IsGeneric(i) == i \in DOMAIN parts /\ parts[i].t = "name" /\ WebLower(parts[i].v) \in CssGenericFamilies \ {N("default")}
      IsOne(i) == (i = 1 \/ parts[i - 1] = CssChar(44)) /\ (i = Len(parts) \/ parts[i + 1] = CssChar(44))
  IN IF name = N("font-family") THEN \E i \in DOMAIN parts : IsGeneric(i) /\ (i = 1 \/ parts[i - 1] = CssChar(44)) /\ ~IsOne(i)
     ELSE IF name = N("grid-template-areas") THEN CssAreBadAreas(parts)
     ELSE IF name \in {N("grid-template-rows"), N("grid-template-columns")} THEN CssFillsTwice(parts)
     ELSE IF Len(parts) = 1 /\ (IF Len(parts) = 1 THEN CssIsSizeCall(parts[1]) ELSE FALSE) THEN CssIsWrongSize(name, parts[1])
     ELSE name \in CssGridLines \cup CssTagged \cup {N("font-language-override"), N("animation-name"), N("column-width")} /\ \E i \in DOMAIN parts : IsBad(parts[i])
CssPartLayers(parts) ==
  LET commas == {i \in DOMAIN parts : parts[i] = CssChar(44)}
      i == CHOOSE i \in commas : \A j \in commas : i <= j
  IN IF commas = {} THEN <<parts>> ELSE <<SubSeq(parts, 1, i - 1)>> \o CssPartLayers(SubSeq(parts, i + 1, Len(parts)))
CssEachLayer(parts, F(_)) == LET layers == CssPartLayers(parts) IN SvgJoin([i \in DOMAIN layers |-> F(layers[i])], <<CssChar(44)>>)
CssAlignments == {N("align-content"), N("align-items"), N("align-self"), N("justify-content"), N("justify-items"), N("justify-self")}
CssRangeEnds == [end \in {N("animation-range"), N("timeline-trigger-activation-range"), N("timeline-trigger-active-range")} |-> TRUE]
CssOnce == {N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"), N("border-bottom-left-radius"), N("border-start-start-radius"), N("border-start-end-radius"), N("border-end-start-radius"),
  N("border-end-end-radius"), N("border-image-repeat"), N("mask-border-repeat"), N("border-spacing"), N("text-decoration-inset"), N("scroll-snap-align")}
\* Drops what a longhand's shortest form leaves out.
\* One shape is a stroke along the middle of the border, and two are its outer and inner edges.
CssBorderShapeForm(parts) ==
  LET shapes == {i \in DOMAIN parts : parts[i].t = "function"}
      BoxAt(i, default) == IF i + 1 \in DOMAIN parts /\ i + 1 \notin shapes THEN parts[i + 1] ELSE CssWord(default)
      later == {i \in shapes : i # 1}
      second == CHOOSE i \in later : TRUE
      outer == BoxAt(1, N("border-box"))
      inner == BoxAt(second, N("padding-box"))
      alone == BoxAt(1, N("half-border-box"))
      Of(shape, box, default) == IF box = CssWord(default) THEN <<shape>> ELSE <<shape, box>>
  IN IF shapes = {} THEN parts ELSE IF later = {} THEN Of(parts[1], alone, N("half-border-box"))
     ELSE IF parts[1] = parts[second] /\ outer = inner THEN Of(parts[1], outer, N("half-border-box")) ELSE Of(parts[1], outer, N("border-box")) \o Of(parts[second], inner, N("padding-box"))
CssShortest(name, parts) ==
  LET n == Len(parts)
      Percent(of) == CssNumberOf(NumFromInt(of), <<37>>)
      isStart == FetchStarts(Reverse(name), Reverse(N("-start")))
      IsRangeEnd == SubSeq(name, 1, Len(name) - (IF isStart THEN 6 ELSE 4)) \in DOMAIN CssRangeEnds
      Is(word) == n > 0 /\ parts[1] = CssWord(word)
      isTwice == n = 2 /\ parts[1] = parts[2] /\ parts[1].t \in {"number", "word", "math"}
      Without(char) == SelectSeq(parts, LAMBDA part : part # CssChar(char))
      Sized(layer) == IF Len(layer) = 1 THEN IF layer[1].t = "word" THEN layer ELSE layer \o <<CssWord(N("auto"))>> ELSE IF layer[1] = CssWord(N("auto")) /\ layer[2] = layer[1] THEN <<layer[1]>> ELSE layer
      Ranged(layer) == IF Len(layer) = 2 /\ layer[2] = Percent(IF isStart THEN 0 ELSE 100) THEN <<layer[1]>> ELSE layer
      Trimmed == LET sides == Range(parts) IN
        CASE sides = {CssWord(N("block-start")), CssWord(N("block-end"))} -> <<CssWord(N("block"))>> [] sides = {CssWord(N("inline-start")), CssWord(N("inline-end"))} -> <<CssWord(N("inline"))>>
          [] n = 4 -> <<CssWord(N("block")), CssWord(N("inline"))>> [] OTHER -> parts
  IN CASE name = N("clip") /\ parts[1].t = "function" -> <<[parts[1] EXCEPT !.args = LET sides == SelectSeq(@, LAMBDA part : part # CssChar(44)) IN SvgJoin([i \in DOMAIN sides |-> <<sides[i]>>], <<CssChar(44)>>)]>>
       [] name = N("font-feature-settings") -> CssFeatures(parts)
       [] name \in {N("text-box-edge"), N("line-fit-edge")} /\ n = 2 -> IF Is(N("text")) /\ parts[2] = CssWord(N("alphabetic")) THEN Tail(parts) ELSE IF isTwice \/ (parts[1].v \in {N("cap"), N("ex")} /\ parts[2] = CssWord(N("text"))) THEN <<parts[1]>> ELSE parts
       [] name = N("font-family") -> [i \in DOMAIN parts |-> CssFamilyPart(parts[i])]
       [] name = N("font-size-adjust") -> IF n = 2 /\ Is(N("ex-height")) THEN Tail(parts) ELSE parts
       [] name = N("font-style") -> IF n = 2 /\ (IF n = 2 THEN parts[2].t = "number" /\ NumIsZero(parts[2].n) ELSE FALSE) THEN <<CssWord(N("normal"))>> ELSE parts
       [] name = N("font-language-override") -> [i \in DOMAIN parts |-> IF parts[i].t = "string" THEN [parts[i] EXCEPT !.v = CssUntailed(@)] ELSE parts[i]]
       [] name = N("animation-name") -> [i \in DOMAIN parts |-> IF parts[i].t = "string" /\ WebLower(parts[i].v) \notin WebStyleWide \cup {N("none"), N("default")} THEN [t |-> "name", v |-> parts[i].v] ELSE parts[i]]
       [] name = <<100>> -> CssPathWith(parts, LAMBDA list : list)
       [] name = N("paint-order") -> CssPaintOrder(parts)
       [] name \in {N("border-image-slice"), N("border-image-width"), N("border-image-outset"), N("mask-border-slice"), N("mask-border-width"), N("mask-border-outset")} -> CssSliced(parts)
       [] name = N("stroke-dasharray") -> LET sizes == Without(44) IN SvgJoin([i \in DOMAIN sizes |-> <<sizes[i]>>], <<CssChar(44)>>)
       [] name \in CssOpacities -> [i \in DOMAIN parts |-> IF parts[i].t = "number" /\ parts[i].unit = <<37>> THEN CssNumberOf(NumDiv(parts[i].n, NumFromInt(100)), <<>>) ELSE parts[i]]
       [] name \in {N("background-repeat"), N("mask-repeat")} -> CssRepeats(parts)
       [] name \in {N("background-size"), N("mask-size")} -> CssEachLayer(parts, Sized)
       [] name \in CssAlignments -> IF n = 2 /\ Is(N("first")) THEN Tail(parts) ELSE parts
       [] name = N("display") -> CssDisplayForm(parts)
       [] name \in CssPositionNames -> CssPlacedWith(name, parts, CssPlaceBoth)
       [] name = N("mask-position") -> CssEachLayer(parts, CssPlaceBoth)
       [] name = N("rotate") -> CssRotateForm(parts)
       [] name = N("scale") -> CssScaleForm(parts)
       [] name = N("translate") -> CssTranslateForm(parts)
       [] name = N("grid-template-areas") -> CssAreasForm(parts)
       [] name \in {N("grid-template-rows"), N("grid-template-columns")} -> IF Is(N("subgrid")) THEN parts ELSE CssTracksForm(parts)
       [] name = N("aspect-ratio") -> CssRatioForm(parts)
       [] name \in CssGridLines -> CssGridLineForm(parts)
       [] name \in {N("counter-increment"), N("counter-reset"), N("counter-set")} -> CssCountersForm(name, parts)
       [] name = N("text-emphasis-style") -> CssEmphasisForm(parts)
       [] name = N("hyphenate-limit-chars") -> CssLimitsForm(parts)
       [] name = N("offset-rotate") -> IF n = 2 /\ CssIsZero(parts[2]) /\ Is(N("auto")) THEN <<parts[1]>> ELSE parts
       [] name \in {N("animation-timing-function"), N("transition-timing-function")} -> CssEasingForm(parts)
       [] name = N("ruby-overhang") /\ Is(N("none")) -> <<CssWord(N("spaces"))>>
       [] name = N("text-justify") /\ Is(N("distribute")) -> <<CssWord(N("inter-character"))>> \o Tail(parts)
       [] CssDropWord(name) # <<>> /\ n > 1 ->
            LET kept == SelectSeq(parts, LAMBDA part : part # CssWord(CssDropWord(name))) IN IF FetchStarts(name, N("overflow-clip-margin")) /\ Len(kept) = 2 /\ CssIsZero(kept[2]) THEN <<kept[1]>> ELSE kept
       [] FetchStarts(name, N("overflow-clip-margin")) /\ Is(N("padding-box")) -> <<CssNumberOf(PosZero, N("px"))>>
       [] IsRangeEnd -> CssEachLayer(parts, Ranged)
       [] name = N("margin-trim") -> Trimmed
       [] name = N("view-timeline-inset") -> CssEachLayer(parts, CssInsetForm)
       [] name = N("position-area") -> CssAreaForm(parts)
       [] name = N("border-shape") -> CssBorderShapeForm(parts)
       [] name \in {N("offset-path"), N("clip-path"), N("shape-outside")} -> CssShapeForm(name, parts)
       [] name = N("position-try-fallbacks") -> CssEachLayer(parts, LAMBDA layer : IF Len(layer) = 2 THEN IF layer[1] = layer[2] THEN <<layer[1]>> ELSE layer ELSE layer)
       [] isTwice /\ name \in CssOnce -> <<parts[1]>>
       [] n = 3 /\ name \in CssOnce -> CssShortest(name, Without(47))
       [] OTHER -> parts
CssUntailed(units) == IF units = <<>> THEN units ELSE IF units[Len(units)] = 32 THEN CssUntailed(SubSeq(units, 1, Len(units) - 1)) ELSE units
