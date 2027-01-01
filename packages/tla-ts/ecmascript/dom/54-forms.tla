\* The forms of functions in values: the arguments that they leave out, and the ones that are invalid.
CssRadialGradients == {N("radial-gradient"), N("repeating-radial-gradient")}
CssConicGradients == {N("conic-gradient"), N("repeating-conic-gradient")}
CssLinearGradients == {N("linear-gradient"), N("repeating-linear-gradient")}
CssCounterStyleNames == Range(WebSplit(N("decimal decimal-leading-zero arabic-indic armenian upper-armenian lower-armenian bengali cambodian khmer cjk-decimal devanagari georgian gujarati gurmukhi hebrew kannada lao malayalam mongolian myanmar oriya persian lower-roman upper-roman tamil telugu thai tibetan lower-alpha lower-latin upper-alpha upper-latin lower-greek hiragana hiragana-iroha katakana katakana-iroha disc circle square disclosure-open disclosure-closed cjk-earthly-branch cjk-heavenly-stem japanese-informal japanese-formal korean-hangul-formal korean-hanja-informal korean-hanja-formal simp-chinese-informal simp-chinese-formal trad-chinese-informal trad-chinese-formal cjk-ideographic ethiopic-numeric japanese korean-hangul korean-hanja nko-ordinal simp-chinese trad-chinese"), 1, 1, <<>>))
\* The identifiers that a property's own names can't be.
CssIdentTypes ==
  ("grid-ident" :> {N("span"), N("auto")}) @@ ("scheme-ident" :> {N("normal"), N("only")}) @@ ("property-ident" :> {N("none")}) @@ ("class-ident" :> {N("none")})
  @@ ("container-ident" :> {N("none"), N("and"), N("or"), N("not")}) @@ ("change-ident" :> {N("will-change"), N("none"), N("all"), N("auto"), N("scroll-position"), N("contents")})
CssIsWordOf(part, words) == part.t = "word" /\ part.v \in words
CssIsZero(part) == part.t = "number" /\ (IF part.t = "number" THEN NumIsZero(part.n) ELSE FALSE)
CssWithout(parts, Drop(_)) == SelectSeq(parts, LAMBDA part : ~Drop(part))

\* Positions (CSS Values 4 §8.3), whose words are of a horizontal, a vertical, a block or an inline side.
CssBlockSides == {N("block-start"), N("block-end"), N("y-start"), N("y-end"), N("top"), N("bottom")}
CssPlaceKeys == DOMAIN CssPlaceWords \cup {N("block-start"), N("block-end"), N("inline-start"), N("inline-end"), N("start"), N("end")}
CssIsPlacing(part) == part.t \in {"number", "math"} \/ CssIsWordOf(part, CssPlaceKeys)
CssPlaceEnd(parts, i) == IF i > Len(parts) THEN i ELSE IF CssIsPlacing(parts[i]) THEN CssPlaceEnd(parts, i + 1) ELSE i
CssPlaceBoth(parts) == LET place == CssPlace(parts) IN place[1] \o place[2]
CssPlaceComputed(parts) == LET place == CssPlace(parts) IN CssPlaced(place[1]) \o CssPlaced(place[2])
CssLeadWords(name) == IF name \in CssRadialGradients \cup CssConicGradients \cup {N("circle"), N("ellipse"), N("ray")} THEN {N("at")} ELSE {}
\* Changes each position after one of some words.
CssEachPlace(args, words, Of(_)) ==
  LET starts == {i \in DOMAIN args : CssIsWordOf(args[i], words) \/ (N("with") \in words /\ args[i] = CssChar(47))}
      ends == [i \in starts |-> CssPlaceEnd(args, i + 1)]
      Each(i) ==
        LET own == {start \in starts : i > start /\ i < ends[start]}
            start == CHOOSE start \in own : TRUE
        IN IF own = {} THEN <<args[i]>> ELSE IF i = start + 1 THEN Of(SubSeq(args, i, ends[start] - 1)) ELSE <<>>
  IN IF starts = {} THEN args ELSE ConcatMap([i \in DOMAIN args |-> i], Each)
\* The positions of a shape()'s commands (CSS Shapes 1 §3.1.1). A line along one axis has a single side, and what follows
\* from in a command isn't a position.
CssShapePlaces(args, Of(_), Side(_)) ==
  CssEachLayer(args, LAMBDA layer :
    CssEachPlace(layer, IF CssIsWordOf(layer[1], {N("from"), N("nonzero"), N("evenodd")}) THEN {N("from")} ELSE {N("to"), N("with")},
                 LAMBDA parts : IF CssIsWordOf(layer[1], {N("hline"), N("vline")}) THEN Side(parts) ELSE Of(parts)))
\* Control points without what they are relative to anyway.
CssShapeControls(args) ==
  CssEachLayer(args, LAMBDA layer :
    LET usual == IF CssIsWordOf(layer[1], {N("curve"), N("smooth")}) THEN IF layer[2] = CssWord(N("to")) THEN N("origin") ELSE N("start") ELSE <<>>
        at == {i \in 3..(Len(layer) - 1) : layer[i] = CssWord(N("from")) /\ layer[i + 1] = CssWord(usual)}
    IN ConcatMap([i \in DOMAIN layer |-> i], LAMBDA i : IF i \in at \/ i - 1 \in at THEN <<>> ELSE <<layer[i]>>))
\* An image of image-set() with its resolution, which is never negative and is 1x where none is given (CSS Images 4 §2.4).
CssPictureOption(option) ==
  LET IsDense(part) == part.t = "math" \/ (IF part.t = "number" THEN part.unit = N("dppx") ELSE FALSE)
      Least(part) == IF part.t = "number" /\ (IF part.t = "number" THEN NumLess(part.n, PosZero) ELSE FALSE) THEN [part EXCEPT !.n = PosZero] ELSE part
  IN IF \E i \in DOMAIN option : IsDense(option[i]) THEN [i \in DOMAIN option |-> IF IsDense(option[i]) THEN Least(option[i]) ELSE option[i]] \o <<>>
     ELSE <<option[1], CssNumberOf(OneNum, N("dppx"))>> \o Tail(option)
CssPositionNames == {N("object-position"), N("perspective-origin"), N("offset-anchor"), N("offset-position"), N("transform-origin")}
\* A property's position, before a third part that is a depth.
CssPlacedWith(name, parts, Of(_)) ==
  LET hasDepth == name = N("transform-origin") /\ Len(parts) = 3 IN
  IF Len(parts) = 1 /\ CssIsWordOf(parts[1], {N("auto"), N("normal")}) THEN parts ELSE IF hasDepth THEN Of(SubSeq(parts, 1, 2)) \o <<parts[3]>> ELSE Of(parts)

\* Whether a gradient's first layer begins with more than a color stop.
CssLeads(first) == first.t \in {"number", "math"} \/ CssIsWordOf(first, {N("to"), N("at"), N("in"), N("from"), N("circle"), N("ellipse"), N("closest-side"), N("closest-corner"), N("farthest-side"), N("farthest-corner")})
\* A gradient's arguments (CSS Images 4 §3), where a shape, a size, a center and a way to mix that are the defaults are left out.
CssGradientArgs(name, args) ==
  LET layers == CssPartLayers(args)
      first == layers[1][1]
      hasLead == CssLeads(first)
      lead == IF hasLead THEN layers[1] ELSE <<>>
      stops == IF hasLead THEN SubSeq(args, Len(lead) + 2, Len(args)) ELSE args
      IsModern(part) == \/ part.t = "color" /\ (IF part.t = "color" THEN part.color.space # N("rgb") ELSE FALSE)
                        \/ part.t = "tint" /\ (IF part.t = "tint" THEN part.k # "call" \/ part.from # Absent \/ part.name \notin {N("rgb"), N("hsl"), N("hwb")} ELSE FALSE)
      usual == IF \E i \in DOMAIN stops : IsModern(stops[i]) THEN N("oklab") ELSE N("srgb")
      ways == {i \in DOMAIN lead : lead[i] = CssWord(N("in"))}
      way == IF ways = {} THEN Len(lead) + 1 ELSE CHOOSE i \in ways : TRUE
      space == CssSpaceNamed(lead[way + 1].v)
      hues == IF Len(lead) = way + 3 /\ (IF Len(lead) = way + 3 THEN lead[way + 2].v # N("shorter") ELSE FALSE) THEN SubSeq(lead, way + 2, way + 3) ELSE <<>>
      method == IF ways = {} THEN <<>> ELSE IF space = usual THEN <<>> ELSE <<lead[way], CssWord(space)>> \o hues
      form == SubSeq(lead, 1, way - 1)
      ats == {i \in DOMAIN form : form[i] = CssWord(N("at"))}
      at == IF ats = {} THEN Len(form) + 1 ELSE CHOOSE i \in ats : TRUE
      IsMiddle(part) == part = CssWord(N("center")) \/ part = CssNumberOf(NumFromInt(50), <<37>>)
      place == SubSeq(form, at, Len(form))
      center == IF Len(place) = 3 /\ (IF Len(place) = 3 THEN IsMiddle(place[2]) /\ IsMiddle(place[3]) ELSE FALSE) THEN <<>> ELSE place
      isCircle == \E i \in 1..(at - 1) : form[i] = CssWord(N("circle"))
      sizes == SelectSeq(SubSeq(form, 1, at - 1), LAMBDA part : ~CssIsWordOf(part, {N("circle"), N("ellipse")}))
      size == IF Len(sizes) > 0 /\ (\A i \in DOMAIN sizes : sizes[i] = CssWord(N("farthest-corner"))) THEN <<>> ELSE sizes
      isSized == Len(size) = 1 /\ (IF Len(size) = 1 THEN size[1].t # "word" ELSE FALSE)
      shape ==
        CASE name \in CssLinearGradients -> IF form = <<CssWord(N("to")), CssWord(N("bottom"))>> THEN <<>> ELSE form
          [] name \in CssConicGradients -> (IF at = 3 /\ (IF at = 3 THEN CssIsZero(form[2]) ELSE FALSE) THEN <<>> ELSE SubSeq(form, 1, at - 1)) \o center
          [] OTHER -> (IF isCircle /\ ~isSized THEN <<CssWord(N("circle"))>> ELSE <<>>) \o size \o center
      all == shape \o method
  IN IF all = <<>> THEN stops ELSE all \o <<CssChar(44)>> \o stops
\* The corner radii after round, or nothing where they're zero.
CssRoundArgs(parts) ==
  LET at == {i \in DOMAIN parts : parts[i] = CssChar(47)}
      i == IF at = {} THEN Len(parts) + 1 ELSE CHOOSE i \in at : TRUE
      across == CssSidesOf(SubSeq(parts, 1, i - 1))
      down == IF at = {} THEN across ELSE CssSidesOf(SubSeq(parts, i + 1, Len(parts)))
  IN IF across = down /\ Len(across) = 1 /\ CssIsZero(across[1]) THEN <<>> ELSE <<CssWord(N("round"))>> \o across \o (IF across = down THEN <<>> ELSE <<CssChar(47)>> \o down)
CssBoxArgs(name, args) ==
  LET at == {i \in DOMAIN args : args[i] = CssWord(N("round"))}
      i == IF at = {} THEN Len(args) + 1 ELSE CHOOSE i \in at : TRUE
      sides == SubSeq(args, 1, i - 1)
  IN (IF name = N("inset") THEN CssSidesOf(sides) ELSE sides) \o (IF at = {} THEN <<>> ELSE CssRoundArgs(SubSeq(args, i + 1, Len(args))))
\* Drops a word and what follows it, where that's zero.
CssWithoutZero(args, word) ==
  LET at == {i \in 1..(Len(args) - 1) : args[i] = CssWord(word) /\ CssIsZero(args[i + 1])} IN
  ConcatMap([i \in DOMAIN args |-> i], LAMBDA i : IF i \in at \/ i - 1 \in at THEN <<>> ELSE <<args[i]>>)
CssAsAngle(part) == IF part.t = "number" /\ (IF part.t = "number" THEN part.unit = <<>> /\ NumIsZero(part.n) ELSE FALSE) THEN CssNumberOf(PosZero, N("deg")) ELSE part
CssAsNumber(part) == IF part.t = "number" /\ (IF part.t = "number" THEN part.unit = <<37>> ELSE FALSE) THEN CssNumberOf(NumDiv(part.n, NumFromInt(100)), <<>>) ELSE part
\* A function's arguments without the ones that say what is so without them.
\* A mix of palettes, whose method and percentages are told as those of a mix of colors (CSS Fonts 4 §9.1).
CssPaletteMix(args) ==
  LET layers == CssPartLayers(args)
      hasMethod == layers[1][1] = CssWord(N("in"))
      lead == IF hasMethod THEN layers[1] ELSE <<>>
      items == IF hasMethod THEN Tail(layers) ELSE layers
      IsShare(part) == part.t = "math" \/ (part.t = "number" /\ (IF part.t = "number" THEN part.unit = <<37>> ELSE FALSE))
      Shares(layer) == SelectSeq(layer, IsShare)
      list == [i \in DOMAIN items |-> [share |-> IF Shares(items[i]) = <<>> THEN Absent ELSE Shares(items[i])[1]]] \o <<>>
      texts == [i \in DOMAIN items |-> CssText(SelectSeq(items[i], LAMBDA part : ~IsShare(part)))] \o <<>>
      space == IF hasMethod THEN lead[2].v ELSE N("oklab")
      text == CssMixText(<<>>, [space |-> IF space = N("xyz") THEN N("xyz-d65") ELSE space, way |-> IF Len(lead) > 2 THEN lead[3].v ELSE N("shorter"), list |-> list], texts)
  IN <<[t |-> "raw", v |-> SubSeq(text, 1, Len(text) - 1)]>>
CssInsetForm(parts) == IF Len(parts) = 2 THEN IF parts[1] = parts[2] THEN <<parts[1]>> ELSE parts ELSE parts
CssShortArgs(name, given) ==
  LET args == IF name = N("shape") THEN CssShapePlaces(given, CssPlaceBoth, LAMBDA parts : parts) ELSE CssEachPlace(given, CssLeadWords(name), CssPlaceBoth)
      n == Len(args)
      isLastPlain(words) == n > 2 /\ (IF n > 2 THEN args[n - 1] = CssChar(44) /\ args[n].t \in {"word", "name", "raw"} ELSE FALSE) /\ (IF n > 2 THEN args[n].t \in {"word", "name", "raw"} /\ args[n].v \in words ELSE FALSE)
      ruled == CssWithout(args, LAMBDA part : part = CssWord(N("nonzero")))
      cut == IF ruled # <<>> /\ (IF ruled # <<>> THEN ruled[1] = CssChar(44) ELSE FALSE) THEN Tail(ruled) ELSE ruled
      start == {i \in DOMAIN args : args[i] = CssWord(N("at"))}
      isNearest == \A i \in DOMAIN args : (\E k \in start : i >= k) \/ args[i] = CssWord(N("closest-side"))
  IN CASE args = <<>> -> args
       [] name = N("calc-size") -> CssSizeArgs(given)
       [] name \in CssAnchorCalls -> IF n > 1 /\ (IF n > 1 THEN args[2].t = "name" ELSE FALSE) THEN <<args[2], args[1]>> \o SubSeq(args, 3, n) ELSE args
       [] name = N("palette-mix") -> CssPaletteMix(args)
       [] name \in {N("counter"), N("counters")} /\ isLastPlain({N("decimal")}) -> SubSeq(args, 1, n - 2)
       [] name \in CssRadialGradients \cup CssConicGradients \cup CssLinearGradients -> CssGradientArgs(name, args)
       [] name \in {N("circle"), N("ellipse")} -> IF isNearest THEN CssWithout(args, LAMBDA part : part = CssWord(N("closest-side"))) ELSE args
       [] name = N("ray") -> CssWithout(args, LAMBDA part : part = CssWord(N("closest-side")))
       [] name \in {N("inset"), N("rect"), N("xywh")} -> CssBoxArgs(name, args)
       [] name = N("polygon") -> LET plain == CssWithoutZero(cut, N("round")) IN IF plain[1] = CssChar(44) THEN Tail(plain) ELSE plain
       [] name = N("shape") -> CssShapeControls(CssWithoutZero(CssWithout(cut, LAMBDA part : CssIsWordOf(part, {N("small"), N("ccw")})), N("rotate")))
       [] name = N("path") -> [i \in DOMAIN cut |-> IF cut[i].t = "string" THEN [cut[i] EXCEPT !.v = PathText(PathParse(@))] ELSE cut[i]]
       [] name = N("steps") /\ isLastPlain({N("end"), N("jump-end")}) -> SubSeq(args, 1, n - 2)
       [] name = N("scroll") -> CssWithout(args, LAMBDA part : CssIsWordOf(part, {N("nearest"), N("block")}))
       [] name = N("view") -> LET axes == CssWithout(args, LAMBDA part : ~CssIsWordOf(part, {N("inline"), N("x"), N("y")}))
                                  inset == CssInsetForm(CssWithout(args, LAMBDA part : CssIsWordOf(part, {N("block"), N("inline"), N("x"), N("y")})))
                              IN axes \o (IF inset = <<CssWord(N("auto"))>> THEN <<>> ELSE inset)
       [] name = N("symbols") /\ args[1] = CssWord(N("symbolic")) -> Tail(args)
       [] name \in {N("grayscale"), N("invert"), N("opacity"), N("sepia")} -> [i \in DOMAIN args |-> IF args[i].t = "number" THEN [args[i] EXCEPT !.n = GeometryLeast(@, NumFromInt(IF args[i].unit = <<37>> THEN 100 ELSE 1))] ELSE args[i]]
       [] name = N("hue-rotate") -> [i \in DOMAIN args |-> IF args[i].t = "number" /\ (IF args[i].t = "number" THEN args[i].unit = <<>> ELSE FALSE) THEN CssNumberOf(PosZero, N("deg")) ELSE args[i]]
       [] name \in {N("rotate"), N("rotatex"), N("rotatey"), N("rotatez"), N("skew"), N("skewx"), N("skewy")} -> [i \in DOMAIN args |-> CssAsAngle(args[i])]
       [] name = N("rotate3d") -> [args EXCEPT ![n] = CssAsAngle(@)]
       [] name \in {N("scale"), N("scalex"), N("scaley"), N("scalez"), N("scale3d")} -> [i \in DOMAIN args |-> CssAsNumber(args[i])]
       [] OTHER -> args

\* What a function computes to: positions as offsets from the start, and boxes as insets.
CssFunctionComputed(part, units) ==
  LET name == WebLower(part.v)
      sides == CssPartLayers(part.args)
      scheme == CssChannelKey(N("scheme"))
      args == IF name = N("shape") THEN CssShapeControls(CssShapePlaces(part.args, CssPlaceComputed, CssPlaced)) ELSE CssEachPlace(part.args, CssLeadWords(name), CssPlaceComputed)
      Node(one) == IF one.t = "math" THEN one.tree ELSE CssNum(one.n, one.unit)
      Remaining(list) ==
        LET tree == CssUnmixed(CssSimplified([k |-> "sum", items |-> <<CssNum(NumFromInt(100), <<37>>)>> \o [i \in DOMAIN list |-> CssNegated(Node(list[i]))]], CssAbsolute))
        IN IF tree.k = "num" THEN CssNumberOf(tree.n, tree.unit) ELSE [t |-> "math", tree |-> tree, base |-> "length", isWhole |-> FALSE, least |-> Absent, most |-> Absent]
      zero == CssNumberOf(PosZero, <<37>>)
      isAuto(i) == args[i].t = "word"
      box == IF name = N("xywh") THEN <<args[2], Remaining(<<args[1], args[3]>>), Remaining(<<args[2], args[4]>>), args[1]>>
             ELSE <<IF isAuto(1) THEN zero ELSE args[1], IF isAuto(2) THEN zero ELSE Remaining(<<args[2]>>), IF isAuto(3) THEN zero ELSE Remaining(<<args[3]>>), IF isAuto(4) THEN zero ELSE args[4]>>
  IN CASE part.t = "block" -> part
       [] name = N("light-dark") -> IF scheme \notin DOMAIN units THEN part ELSE IF sides[units[scheme]] = <<CssWord(N("none"))>> THEN [part EXCEPT !.v = N("image"), !.args = <<CssColorPart(CssNamedColors[N("transparent")])>>] ELSE sides[units[scheme]][1]
       [] name \in {N("xywh"), N("rect")} /\ (IF Len(args) > 1 THEN args[2] # CssChar(44) ELSE FALSE) -> [part EXCEPT !.v = N("inset"), !.args = box \o SubSeq(args, 5, Len(args))]
       [] name \in {N("image"), N("image-set")} ->
            LET told == [i \in DOMAIN args |-> IF args[i].t = "string" THEN [t |-> "url", v |-> args[i].v] ELSE args[i]] \o <<>> IN
            [part EXCEPT !.args = IF name = N("image") THEN told ELSE CssEachLayer(told, CssPictureOption)]
       [] name = N("path") -> [part EXCEPT !.args = [i \in DOMAIN args |-> IF args[i].t = "string" THEN [args[i] EXCEPT !.v = PathText(PathParse(@))] ELSE args[i]]]
       [] name \in CssFilterAmounts -> [part EXCEPT !.args = IF args = <<>> THEN <<CssNumberOf(OneNum, <<>>)>> ELSE [i \in DOMAIN args |-> CssAsNumber(args[i])]]
       [] name \in {N("blur"), N("hue-rotate")} /\ args = <<>> -> [part EXCEPT !.args = <<CssNumberOf(PosZero, IF name = N("blur") THEN N("px") ELSE N("deg"))>>]
       [] name = N("drop-shadow") -> [part EXCEPT !.args = CssShadowParts(args)]
       [] name = N("steps") -> LET least == NumFromInt(IF args[Len(args)] = CssWord(N("jump-none")) THEN 2 ELSE 1) IN [part EXCEPT !.args[1] = IF @.t = "number" THEN [@ EXCEPT !.n = GeometryMost(@, least)] ELSE @]
       [] OTHER -> [part EXCEPT !.args = args]
CssFilterAmounts == {N("brightness"), N("contrast"), N("grayscale"), N("invert"), N("opacity"), N("saturate"), N("sepia")}
\* A shadow with its color first and each of its lengths.
CssShadowParts(args) ==
  LET sizes == SelectSeq(args, LAMBDA part : part.t \in {"number", "math"})
      inks == SelectSeq(args, LAMBDA part : part.t \notin {"number", "math"})
  IN (IF inks = <<>> THEN <<CssWord(N("currentcolor"))>> ELSE inks) \o sizes \o (IF Len(sizes) = 2 THEN <<CssNumberOf(PosZero, N("px"))>> ELSE <<>>)

\* Whether a function is in the arguments of another one, however deep.
CssNests(parts, name) == \E i \in DOMAIN parts : IF parts[i].t \in {"function", "block"} THEN (parts[i].t = "function" /\ WebLower(parts[i].v) = name) \/ CssNests(parts[i].args, name) ELSE FALSE
\* Whether a function has arguments that its grammar allows but prose doesn't.
CssIsBadFunction(property, part) ==
  LET args == part.args
      name == WebLower(part.v)
      sizes == CssPlaceEnd(args, 1) - 1
      count == args[1].n
      least == IF args[Len(args)] = CssWord(N("jump-none")) THEN 2 ELSE 1
      rounds == {i \in 1..(Len(args) - 1) : args[i] = CssWord(N("round")) /\ args[i + 1].t = "number"}
      texts == SelectSeq(args, LAMBDA one : one.t = "string")
      lead == CssPartLayers(args)[1]
      isCircle == \E i \in DOMAIN lead : lead[i] = CssWord(N("circle"))
      Size(one) == one.t \in {"number", "math"} \/ CssIsWordOf(one, {N("closest-side"), N("closest-corner"), N("farthest-side"), N("farthest-corner")})
      at == {i \in DOMAIN lead : lead[i] = CssWord(N("at"))}
      before == SelectSeq(SubSeq(lead, 1, IF at = {} THEN Len(lead) ELSE (CHOOSE i \in at : TRUE) - 1), Size)
  IN IF args = <<>> THEN FALSE ELSE
     CASE name = N("steps") -> args[1].t = "number" /\ (IF args[1].t = "number" THEN NumLess(count, NumFromInt(least)) ELSE FALSE)
       [] name = N("image-set") -> CssNests(args, name)
       [] name = N("circle") -> Len(before) > 1
       [] name \in CssRadialGradients ->
            LET isEllipse == \E i \in DOMAIN lead : lead[i] = CssWord(N("ellipse")) IN
            CssLeads(args[1]) /\ ((isCircle /\ Len(before) > 1) \/ (isEllipse /\ Len(before) = 1 /\ before[1].t # "word") \/ (~isEllipse /\ Len(before) = 1 /\ (IF before[1].t = "number" THEN before[1].unit = <<37>> ELSE FALSE)))
       [] name = N("polygon") -> \E i \in rounds : NumLess(args[i + 1].n, PosZero)
       \* A path that starts anew at its end shows whether all of it was read.
       [] name = N("path") -> property # <<100>> /\ (texts = <<>> \/ (IF texts = <<>> THEN FALSE ELSE LET read == PathParse(texts[1].v) IN read = <<>> \/ Len(PathParse(texts[1].v \o N(" M0 0"))) = Len(read)))
       [] name = N("light-dark") -> property = N("cursor") /\ \E i \in DOMAIN args : args[i].t = "function" /\ (IF args[i].t = "function" THEN WebLower(args[i].v) \in CssRadialGradients \cup CssConicGradients \cup CssLinearGradients ELSE FALSE)
       [] name = N("drop-shadow") -> LET far == SelectSeq(args, LAMBDA one : one.t \in {"number", "math"}) IN Len(far) = 3 /\ (IF Len(far) = 3 THEN far[3].t = "number" /\ (IF far[3].t = "number" THEN NumLess(far[3].n, PosZero) ELSE FALSE) ELSE FALSE)
       [] name = N("symbols") -> CssIsWordOf(args[1], {N("numeric"), N("alphabetic")}) /\ Len(args) < 3
       [] OTHER -> FALSE
CssHasBadFunction(property, parts) == \E i \in DOMAIN parts : parts[i].t \in {"function", "block"} /\ (IF parts[i].t \in {"function", "block"} THEN (parts[i].t = "function" /\ CssIsBadFunction(property, parts[i])) \/ CssHasBadFunction(property, parts[i].args) ELSE FALSE)

\* The shortest name of a way to display (CSS Display 3 §2).
CssDisplayForm(parts) ==
  LET words == {parts[i].v : i \in DOMAIN parts}
      Has2(word) == word \in words
      outside == IF Has2(N("inline")) THEN N("inline") ELSE IF Has2(N("run-in")) THEN N("run-in") ELSE N("block")
      insides == words \ {N("inline"), N("run-in"), N("block"), N("list-item")}
      inside == CHOOSE word \in insides : TRUE
      lead == IF outside = N("block") THEN <<>> ELSE <<CssWord(outside)>>
      isDual == inside \in {N("table"), N("flex"), N("grid"), N("grid-lanes")}
  IN CASE Has2(N("list-item")) -> lead \o (IF Has2(N("flow-root")) THEN <<CssWord(N("flow-root"))>> ELSE <<>>) \o <<CssWord(N("list-item"))>>
       [] parts = <<CssWord(N("flow"))>> -> <<CssWord(N("block"))>>
       [] parts = <<CssWord(N("-webkit-flex"))>> -> <<CssWord(N("flex"))>>
       [] parts = <<CssWord(N("-webkit-inline-flex"))>> -> <<CssWord(N("inline-flex"))>>
       [] Len(parts) = 1 -> parts
       [] inside = N("flow") -> <<CssWord(outside)>>
       [] inside \in {N("ruby"), N("math")} -> IF outside = N("inline") THEN <<CssWord(inside)>> ELSE <<CssWord(outside), CssWord(inside)>>
       [] outside = N("inline") -> <<CssWord(IF inside = N("flow-root") THEN N("inline-block") ELSE N("inline-") \o inside)>>
       [] outside = N("block") -> <<CssWord(inside)>>
       [] OTHER -> <<CssWord(outside), CssWord(inside)>>
\* A turn about an axis, whose name takes the place of a vector along it (CSS Transforms 2 §6).
CssRotateForm(parts) ==
  LET n == Len(parts)
      angle == parts[n]
      axes == {i \in 1..3 : ~CssIsZero(parts[i])}
      axis == CHOOSE i \in axes : TRUE
      turned == IF NumLess(parts[axis].n, PosZero) THEN [angle EXCEPT !.n = NumNeg(@)] ELSE angle
  IN CASE n = 2 -> IF parts[1] = CssWord(<<122>>) THEN <<angle>> ELSE parts
       [] n = 4 -> IF (\E i \in 1..n : parts[i].t # "number") \/ Cardinality(axes) # 1 THEN parts ELSE IF axis = 3 THEN <<turned>> ELSE <<CssWord(<<119 + axis>>), turned>>
       [] OTHER -> parts
CssScaleForm(parts) ==
  LET list == [i \in DOMAIN parts |-> CssAsNumber(parts[i])]
      flat == IF Len(list) = 3 /\ (IF Len(list) = 3 THEN list[3] = CssNumberOf(OneNum, <<>>) ELSE FALSE) THEN SubSeq(list, 1, 2) ELSE list
  IN IF Len(flat) = 2 /\ (IF Len(flat) = 2 THEN flat[1] = flat[2] ELSE FALSE) THEN <<flat[1]>> ELSE flat
CssTranslateForm(parts) == IF Len(parts) > 1 /\ (IF Len(parts) > 1 THEN parts[Len(parts)] = CssNumberOf(PosZero, N("px")) ELSE FALSE) THEN CssTranslateForm(SubSeq(parts, 1, Len(parts) - 1)) ELSE parts

\* The rows of cell names in a grid's areas (CSS Grid 2 §7.3): a row's names, with a dot for an unnamed cell, or Absent.
CssAreaCells(units, i, acc) ==
  LET start == WebSkipSpace(units, i)
      Runs(from, Keep(_)) == LET ends == {k \in from..Len(units) : ~Keep(units[k])} IN IF ends = {} THEN Len(units) + 1 ELSE CHOOSE k \in ends : \A other \in ends : k <= other
      dots == Runs(start, LAMBDA unit : unit = 46)
      name == Runs(start, LAMBDA unit : unit = 45 \/ unit = 95 \/ unit > 127 \/ unit \in 48..57 \/ unit \in 65..90 \/ unit \in 97..122)
  IN IF start > Len(units) THEN acc ELSE IF units[start] = 46 THEN CssAreaCells(units, dots, Append(acc, <<46>>)) ELSE IF name = start THEN Absent ELSE CssAreaCells(units, name, Append(acc, SubSeq(units, start, name - 1)))
CssAreasForm(parts) == [i \in DOMAIN parts |-> IF parts[i].t = "string" THEN [parts[i] EXCEPT !.v = SvgJoin(CssAreaCells(@, 1, <<>>), <<32>>)] ELSE parts[i]]
CssAreBadAreas(parts) ==
  LET rows == [i \in DOMAIN parts |-> CssAreaCells(parts[i].v, 1, <<>>)]
      names == (UNION {Range(rows[i]) : i \in DOMAIN rows}) \ {<<46>>}
      IsBlock(name) ==
        LET cells == {<<i, k>> \in (DOMAIN rows) \X (DOMAIN rows[1]) : rows[i][k] = name}
            tall == {cell[1] : cell \in cells}
            wide == {cell[2] : cell \in cells}
            Span(set) == (CHOOSE a \in set : \A b \in set : a >= b) - (CHOOSE a \in set : \A b \in set : a <= b) + 1
        IN Cardinality(cells) = Span(tall) * Span(wide)
  IN IF parts[1].t # "string" THEN FALSE ELSE IF \E i \in DOMAIN rows : rows[i] = Absent THEN TRUE ELSE IF \E i \in DOMAIN rows : (rows[i] = <<>> \/ Len(rows[i]) # Len(rows[1])) THEN TRUE ELSE \E name \in names : ~IsBlock(name)
\* Line names without the lists that are empty.
CssTracksForm(parts) ==
  LET Of(part) == IF part.t = "block" /\ part.args = <<>> THEN <<>> ELSE IF part.t = "function" THEN <<[part EXCEPT !.args = ConcatMap(@, LAMBDA one : IF one.t = "block" /\ (IF one.t = "block" THEN one.args = <<>> ELSE FALSE) THEN <<>> ELSE <<one>>)]>> ELSE <<part>>
  IN ConcatMap(parts, Of)
\* Whether a subgrid's names have more than one repeat() that fills it (CSS Grid 2 §7.2.4).
CssFillsTwice(parts) ==
  parts[1] = CssWord(N("subgrid")) /\ Cardinality({i \in DOMAIN parts : parts[i].t = "function" /\ (IF parts[i].t = "function" THEN parts[i].args[1] = CssWord(N("auto-fill")) ELSE FALSE)}) > 1
\* A ratio always has both of its numbers (CSS Values 4 §5.6).
CssRatioForm(parts) == IF \E i \in DOMAIN parts : parts[i].t = "char" THEN parts ELSE ConcatMap(parts, LAMBDA part : IF part.t = "word" THEN <<part>> ELSE <<part, CssChar(47), CssNumberOf(OneNum, <<>>)>>)
CssGridLineForm(parts) == IF Len(parts) = 3 /\ parts[1] = CssWord(N("span")) /\ parts[2] = CssNumberOf(OneNum, <<>>) THEN <<parts[1], parts[3]>> ELSE parts
\* Counters with the number that each has without one.
CssCountersForm(name, parts) ==
  LET usual == CssNumberOf(IF name = N("counter-increment") THEN OneNum ELSE PosZero, <<>>)
      IsBare(i) == parts[i].t = "name" /\ (IF i = Len(parts) THEN TRUE ELSE parts[i + 1].t \notin {"number", "math"})
  IN ConcatMap([i \in DOMAIN parts |-> i], LAMBDA i : IF IsBare(i) THEN <<parts[i], usual>> ELSE <<parts[i]>>)
\* Emphasis marks (CSS Text Decoration 4 §3.1): filled goes without saying, and a fill has the shape of the writing mode.
CssEmphasisForm(parts) == IF Len(parts) = 2 /\ parts[1] = CssWord(N("filled")) THEN Tail(parts) ELSE parts
CssLimitsForm(parts) ==
  LET n == Len(parts) IN IF n = 3 /\ (IF n = 3 THEN parts[3] = parts[2] ELSE FALSE) THEN CssLimitsForm(SubSeq(parts, 1, 2)) ELSE IF n = 2 /\ (IF n = 2 THEN parts[2] = CssWord(N("auto")) ELSE FALSE) THEN <<parts[1]>> ELSE parts
\* An area that spans the other axis, which goes without saying where the word names its own (CSS Anchor Positioning §3.1).
CssAreaForm(parts) ==
  LET all == CssWord(N("span-all"))
      vague == {CssWord(word) : word \in {N("center"), N("start"), N("end"), N("span-start"), N("span-end"), N("self-start"), N("self-end"), N("span-self-start"), N("span-self-end")}}
      rest == SelectSeq(parts, LAMBDA part : part # all)
  IN IF Len(rest) = 1 /\ (IF Len(rest) = 1 THEN rest[1] \notin vague ELSE FALSE) THEN rest ELSE IF Len(parts) = 2 /\ (IF Len(parts) = 2 THEN parts[1] = parts[2] ELSE FALSE) THEN <<parts[1]>> ELSE parts
CssDropWord(name) ==
  LET table ==
        (N("grid-auto-flow") :> N("row")) @@ (N("text-fit") :> N("consistent")) @@ (N("text-emphasis-position") :> N("right")) @@ (N("scroll-snap-type") :> N("proximity"))
        @@ (N("object-fit") :> N("contain"))
  IN IF FetchStarts(name, N("overflow-clip-margin")) THEN N("padding-box") ELSE IF name \in DOMAIN table THEN table[name] ELSE <<>>
\* The box that a shape is in without one.
CssShapeBox == (N("clip-path") :> N("border-box")) @@ (N("offset-path") :> N("border-box")) @@ (N("shape-outside") :> N("margin-box"))
CssShapeForm(name, parts) == IF Len(parts) = 2 THEN CssWithout(parts, LAMBDA part : part = CssWord(CssShapeBox[name])) ELSE parts
\* A linear()'s arguments with one place each, none before the last (CSS Easing 2 §2.2.3).
CssLinearForm(args) ==
  LET layers == CssPartLayers(args)
      IsPlace(part) == IF part.t = "math" THEN part.base = "percentage" ELSE part.unit # <<>>
      Of(item) ==
        LET places == SelectSeq(item, IsPlace)
            height == SelectSeq(item, LAMBDA part : ~IsPlace(part))
        IN IF places = <<>> THEN <<height>> ELSE [i \in DOMAIN places |-> Append(height, places[i])]
      Rise(acc, stop) ==
        IF Len(stop) = 1 THEN [acc EXCEPT !.list = Append(@, stop)] ELSE IF stop[2].t = "math" THEN [acc EXCEPT !.list = Append(@, stop)]
        ELSE LET n == IF acc.last = Absent THEN stop[2].n ELSE MathMax2(stop[2].n, acc.last) IN [last |-> n, list |-> Append(acc.list, <<stop[1], [stop[2] EXCEPT !.n = n]>>)]
  IN SvgJoin(WebFold(Rise, [last |-> Absent, list |-> <<>>], ConcatMap(layers, Of)).list, <<CssChar(44)>>)
CssEasingForm(parts) ==
  LET steps(more) == [t |-> "function", v |-> N("steps"), args |-> <<CssNumberOf(OneNum, <<>>)>> \o more] IN
  [i \in DOMAIN parts |-> IF parts[i].t = "function" /\ parts[i].v = N("linear") THEN [parts[i] EXCEPT !.args = CssLinearForm(@)] ELSE IF parts[i] = CssWord(N("step-start")) THEN steps(<<CssChar(44), CssWord(N("start"))>>) ELSE IF parts[i] = CssWord(N("step-end")) THEN steps(<<>>) ELSE parts[i]]
