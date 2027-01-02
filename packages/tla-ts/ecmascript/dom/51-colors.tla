\* Colors (CSS Color 4 and 5): [space, c, alpha], whose channels are numbers, or Absent for none. The space rgb
\* is the legacy one, with channels up to 255, where own is the color as its function gives it. A color that depends on an element, or whose text keeps how it was
\* written, is a part [t |-> "tint", k, ...] until its color is asked for.
CssColorOf(space, c, alpha) == [space |-> space, c |-> c, alpha |-> alpha, own |-> Absent]
CssColorPart(color) == [t |-> "color", color |-> color]
CssTint(k, fields) ==
  fields @@ [t |-> "tint", k |-> k, name |-> <<>>, from |-> Absent, args |-> <<>>, alpha |-> Absent, space |-> <<>>, way |-> <<>>, list |-> <<>>, isGiven |-> FALSE]
CssLegacyNames == {N("rgb"), N("rgba"), N("hsl"), N("hsla")}
CssColorNames == CssLegacyNames \cup {N("hwb"), N("lab"), N("lch"), N("oklab"), N("oklch"), N("color")}
CssRgbSpaces == {N("srgb"), N("srgb-linear"), N("display-p3"), N("display-p3-linear"), N("a98-rgb"), N("prophoto-rgb"), N("rec2020"), N("rec2100-pq"), N("rec2100-hlg"), N("rec2100-linear")}
CssXyzSpaces == {N("xyz"), N("xyz-d50"), N("xyz-d65")}
CssPolarSpaces == {N("hsl"), N("hwb"), N("lch"), N("oklch")}
CssMixSpaces == (CssRgbSpaces \ {N("rec2100-pq"), N("rec2100-hlg"), N("rec2100-linear")}) \cup CssXyzSpaces \cup CssPolarSpaces \cup {N("lab"), N("oklab")}
CssClamp(n, least, most) == IF NumIsNaN(n) THEN PosZero ELSE MathMin2(NumFromInt(most), MathMax2(NumFromInt(least), n))
CssChannelKey(name) == <<0>> \o name
CssSpaceNamed(word) == IF word = N("xyz") THEN N("xyz-d65") ELSE word

\* Parsing.
CssMatchColor(ts, i) ==
  LET token == ts[i]
      word == WebLower(token.v)
      hex == WebStyleHex(token.v)
      args == CssNoSpace(token.args)
      tint == CASE word \in CssColorNames -> CssCall(word, args, FALSE) [] word = N("color-mix") -> CssMix(args) [] word = N("alpha") -> CssAlphaCall(args)
                [] word = N("contrast-color") -> IF Len(args) = 1 THEN CssTintIf(CssColorAt(args, 1), LAMBDA part : CssTint("contrast", [from |-> part])) ELSE Absent
                [] word = N("light-dark") -> CssSchemes(args) [] OTHER -> CssLayersCall(args)
      settled == IF tint.k # "call" \/ tint.from # Absent \/ (tint.name \notin {N("rgb"), N("hsl"), N("hwb")} /\ CssHasMath(tint)) THEN Absent ELSE CssTintColor(tint, CssAbsolute)
  IN IF i > Len(ts) THEN <<>> ELSE
     CASE token.t = "ident" -> IF word \in CssTypes["color-word"].words THEN CssOnly(CssWord(word), i) ELSE <<>>
       [] token.t \in {"hash", "digits"} -> IF hex = Absent THEN <<>> ELSE CssOnly(CssColorPart(hex), i)
       [] token.t # "function" -> <<>>
       [] word \in CssColorNames \cup {N("color-mix"), N("alpha"), N("contrast-color"), N("light-dark"), N("color-layers")} ->
            IF tint = Absent THEN <<>> ELSE CssOnly(IF settled = Absent THEN tint ELSE CssColorPart(settled), i)
       [] OTHER -> CssMatch(CssTypes["color"], ts, i)
CssColorAt(ts, i) == LET list == CssMatchColor(ts, i) IN IF i > Len(ts) THEN Absent ELSE IF list = <<>> THEN Absent ELSE list[1].v[1]
CssTintIf(part, Of(_)) == IF part = Absent THEN Absent ELSE Of(part)
CssHasMath(tint) == \E i \in DOMAIN tint.args : tint.args[i].t = "math" \/ (tint.alpha # Absent /\ (IF tint.alpha = Absent THEN FALSE ELSE tint.alpha.t = "math"))
WebStyleHex(digits) ==
  LET HexPair(i) == IF Len(digits) < 6 THEN 17 * WebHexValue(<<digits[i]>>, 1, 0) ELSE WebHexValue(SubSeq(digits, 2 * i - 1, 2 * i), 1, 0)
  IN IF Len(digits) \notin {3, 4, 6, 8} \/ \E i \in DOMAIN digits : digits[i] \notin WebHexDigits THEN Absent
     ELSE CssColorOf(N("rgb"), [i \in 1..3 |-> NumFromInt(HexPair(i))], IF Len(digits) \in {4, 8} THEN StrToNum(WebAlphaText(HexPair(4))) ELSE OneNum)
CssChannelNames(name, space) ==
  CASE name = N("rgb") \/ (name = N("color") /\ space \notin CssXyzSpaces) -> <<<<114>>, <<103>>, <<98>>>> [] name = N("hsl") -> <<<<104>>, <<115>>, <<108>>>> [] name = N("hwb") -> <<<<104>>, <<119>>, <<98>>>>
    [] name \in {N("lab"), N("oklab")} -> <<<<108>>, <<97>>, <<98>>>> [] name \in {N("lch"), N("oklch")} -> <<<<108>>, <<99>>, <<104>>>> [] OTHER -> <<<<120>>, <<121>>, <<122>>>>
\* An argument of a color function, where words are the channels of the color that it's relative to.
CssChannelTokens(ts, words) == [i \in DOMAIN ts |-> CASE ts[i].t = "ident" -> IF WebLower(ts[i].v) \in words THEN [t |-> "channel", v |-> WebLower(ts[i].v)] ELSE ts[i] [] ts[i].t \in {"function", "block"} -> [ts[i] EXCEPT !.args = CssChannelTokens(@, words)] [] OTHER -> ts[i]]
CssChannelArg(given, words, types) ==
  LET token == CssChannelTokens(<<given>>, words)[1]
      tree == CssMathOf(token, "percentage")
      base == IF tree = Absent THEN Absent ELSE CssMathBase(tree, "percentage")
      unit == CASE token.t = "dimension" -> WebLower(token.v) [] token.t = "percentage" -> <<37>> [] OTHER -> <<>>
      n == CssCanonical(CssAbsolute, StrToNum(token.raw), unit)
  IN CASE token.t = "channel" -> token
       [] token.t = "ident" -> IF WebLower(token.v) = N("none") THEN CssWord(N("none")) ELSE Absent
       [] token.t = "function" -> IF WebLower(token.v) \notin CssMathNames \/ base = Absent THEN Absent ELSE IF base \notin types \/ (base = "angle" /\ <<37>> \in CssTreeUnits(tree)) THEN Absent
                                  ELSE [t |-> "math", tree |-> CssSimplified(tree, CssAbsolute), base |-> base, isWhole |-> FALSE, least |-> Absent, most |-> Absent]
       [] token.t \in {"number", "percentage", "dimension"} -> IF unit \notin DOMAIN CssBases THEN Absent ELSE IF CssBases[unit] \notin types THEN Absent ELSE CssNumberOf(IF NumIsZero(n.n) THEN PosZero ELSE n.n, n.unit)
       [] OTHER -> Absent
CssCall(word, ts, isOrigin) ==
  LET name == IF word = N("rgba") THEN N("rgb") ELSE IF word = N("hsla") THEN N("hsl") ELSE word
      isRelative == CssIsWord(ts, 1, N("from"))
      from == IF isRelative THEN CssOriginOf(ts, 2) ELSE Absent
      rest == IF isRelative THEN SubSeq(ts, 3, Len(ts)) ELSE ts
      isSpaced == name = N("color")
      space == IF isSpaced THEN IF CssIsType(rest, 1, "ident") THEN CssSpaceNamed(WebLower(rest[1].v)) ELSE <<>> ELSE <<>>
      cs == IF isSpaced THEN SubSeq(rest, 2, Len(rest)) ELSE rest
      isLegacy == ~isRelative /\ CssIsChar(cs, 2, 44)
      count == IF isLegacy THEN (Len(cs) + 1) \div 2 ELSE IF Len(cs) = 5 THEN 4 ELSE 3
      Place(i) == IF isLegacy THEN 2 * i - 1 ELSE IF i = 4 THEN 5 ELSE i
      isShaped == /\ Len(cs) = Place(count) /\ count \in {3, 4}
                  /\ IF isLegacy THEN word \in CssLegacyNames /\ \A i \in 1..(count - 1) : CssIsChar(cs, 2 * i, 44) ELSE count = 3 \/ CssIsChar(cs, 4, 47)
      names == CssChannelNames(name, space)
      words == IF isRelative THEN Range(names) \cup {N("alpha")} ELSE {}
      isHue(i) == i < 4 /\ (IF i < 4 THEN names[i] = <<104>> ELSE FALSE)
      given == [i \in 1..count |-> CssChannelArg(cs[Place(i)], words, IF isHue(i) THEN {"number", "angle"} ELSE {"number", "percentage"})]
      Base(i) == IF given[i].t = "math" THEN given[i].base ELSE IF given[i].t = "number" THEN CssBases[given[i].unit] ELSE "none"
      isEven == ~isLegacy \/ ((\A i \in DOMAIN given : Base(i) # "none") /\ IF name = N("rgb") THEN Base(1) = Base(2) /\ Base(2) = Base(3) ELSE Base(2) = "percentage" /\ Base(3) = "percentage")
  IN IF ~isShaped \/ (isRelative /\ from = Absent) \/ (isSpaced /\ space \notin CssRgbSpaces \cup CssXyzSpaces) THEN Absent
     ELSE IF \E i \in DOMAIN given : given[i] = Absent THEN Absent
     ELSE IF ~isEven THEN Absent
     ELSE CssTint("call", [name |-> name, space |-> space, from |-> from, args |-> SubSeq(given, 1, 3), alpha |-> IF count = 4 THEN given[4] ELSE Absent, isGiven |-> isOrigin])
\* The color that another is relative to, whose text keeps its arguments as they are (CSS Color 5 §15.3).
CssOriginOf(ts, i) ==
  LET word == WebLower(ts[i].v)
      schemes == CssSchemesOf(ts[i].args, LAMBDA list : CssOriginOf(list, 1))
  IN IF i > Len(ts) THEN Absent ELSE IF ts[i].t = "function" /\ word \in CssColorNames THEN CssCall(word, CssNoSpace(ts[i].args), TRUE)
     ELSE IF ts[i].t = "function" /\ word = N("light-dark") THEN schemes ELSE CssColorAt(ts, i)
CssAlphaCall(ts) ==
  LET from == CssOriginOf(ts, 2)
      alpha == IF Len(ts) = 4 THEN CssChannelArg(ts[4], {N("alpha")}, {"number", "percentage"}) ELSE Absent
  IN IF Len(ts) # 4 \/ ~CssIsWord(ts, 1, N("from")) \/ from = Absent \/ alpha = Absent \/ ~CssIsChar(ts, 3, 47) THEN Absent ELSE CssTint("alpha", [from |-> from, alpha |-> alpha])
CssSchemes(ts) == CssSchemesOf(ts, LAMBDA list : IF Len(list) = 1 THEN CssColorAt(list, 1) ELSE Absent)
CssSchemesOf(args, Of(_)) ==
  LET sides == CssCommas(CssNoSpace(args))
      list == [i \in DOMAIN sides |-> IF Len(sides[i]) = 1 THEN Of(sides[i]) ELSE Absent]
  IN IF Len(sides) # 2 \/ \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE CssTint("scheme", [list |-> list])
CssMix(ts) ==
  LET layers == CssCommas(ts)
      hasMethod == CssIsWord(ts, 1, N("in"))
      method == CssMethod(layers[1])
      items == IF hasMethod THEN Tail(layers) ELSE layers
      Share(token) == CssMatchNumber([name |-> "percentage", least |-> <<48>>, most |-> N("100")], <<token>>, 1)
      Of(layer) ==
        LET first == CssMatchColor(layer, 1)
            at == IF first = <<>> THEN 2 ELSE 1
            color == IF at = 1 THEN first ELSE CssMatchColor(layer, 2)
            share == IF Len(layer) = 1 THEN <<>> ELSE Share(layer[3 - at])
        IN IF Len(layer) \notin {1, 2} THEN Absent ELSE IF color = <<>> \/ (Len(layer) = 2 /\ share = <<>>) THEN Absent ELSE [color |-> color[1].v[1], share |-> IF share = <<>> THEN Absent ELSE share[1].v[1]]
      list == [i \in DOMAIN items |-> Of(items[i])]
  IN IF ts = <<>> \/ items = <<>> \/ (hasMethod /\ method = Absent) THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent
     ELSE CssTint("mix", [space |-> IF hasMethod THEN method.space ELSE N("oklab"), way |-> IF hasMethod THEN method.way ELSE N("shorter"), list |-> list])
\* A color interpolation method (CSS Color 4 §12.2) as [space, way], or Absent.
CssMethod(ts) ==
  LET space == IF CssIsType(ts, 2, "ident") THEN WebLower(ts[2].v) ELSE <<>>
      way == IF CssIsType(ts, 3, "ident") THEN WebLower(ts[3].v) ELSE <<>>
      isWay == Len(ts) = 4 /\ space \in CssPolarSpaces /\ way \in {N("shorter"), N("longer"), N("increasing"), N("decreasing")} /\ CssIsWord(ts, 4, N("hue"))
  IN IF ~CssIsWord(ts, 1, N("in")) \/ space \notin CssMixSpaces \/ ~(Len(ts) = 2 \/ isWay) THEN Absent ELSE [space |-> CssSpaceNamed(space), way |-> IF isWay THEN way ELSE N("shorter")]
CssLayersCall(ts) ==
  LET layers == CssCommas(ts)
      isBlended == layers # <<>> /\ (IF layers = <<>> THEN FALSE ELSE Len(layers[1]) = 1 /\ CssIsType(layers[1], 1, "ident") /\ WebLower(layers[1][1].v) \in CssTypes["blend-mode"].words)
      items == IF isBlended THEN Tail(layers) ELSE layers
      list == [i \in DOMAIN items |-> IF Len(items[i]) = 1 THEN CssColorAt(items[i], 1) ELSE Absent]
  IN IF ts = <<>> \/ items = <<>> \/ \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE CssTint("layers", [way |-> IF isBlended THEN WebLower(layers[1][1].v) ELSE N("normal"), list |-> list])

CssAccentWords == {N("accentcolor"), N("accentcolortext")}
CssAccentKey == CssChannelKey(N("accentcolor"))
\* The color of a part, where units say what depends on an element, or Absent where they don't say enough.
CssTintColor(part, units) ==
  CASE part.t = "color" -> part.color
    [] part.t = "word" -> IF part.v = N("currentcolor") THEN IF CssChannelKey(part.v) \in DOMAIN units THEN units[CssChannelKey(part.v)] ELSE Absent ELSE IF part.v \notin DOMAIN CssNamedColors THEN Absent
         ELSE IF part.v \in CssAccentWords /\ CssAccentKey \in DOMAIN units THEN IF part.v = N("accentcolor") THEN units[CssAccentKey] ELSE CssAccentInk(units[CssAccentKey]) ELSE IF part.v \in CssSystemNames /\ CssHasDark(units) THEN CssDarkColors[part.v] ELSE CssNamedColors[part.v]
    [] part.t # "tint" -> Absent
    [] part.k = "call" -> CssCallColor(part, units)
    [] part.k = "mix" -> CssMixColor(part, units)
    [] part.k = "scheme" -> IF CssChannelKey(N("scheme")) \in DOMAIN units THEN CssTintColor(part.list[units[CssChannelKey(N("scheme"))]], units) ELSE Absent
    [] part.k = "contrast" -> LET color == CssTintColor(part.from, units) IN IF color = Absent THEN Absent ELSE CssContrasting(color)
    [] part.k = "alpha" ->
         LET from == CssTintColor(part.from, units)
             color == IF from.space = N("rgb") THEN CssConverted(from, IF from.own = Absent THEN N("srgb") ELSE from.own.space) ELSE from
             alpha == CssArgValue(part.alpha, (CssChannelKey(N("alpha")) :> from.alpha) @@ units)
         IN IF from = Absent THEN Absent ELSE IF part.alpha = Absent THEN CssTold(color) ELSE IF alpha = Empty THEN Absent ELSE CssTold([color EXCEPT !.alpha = CssAlphaOf(alpha)])
    [] OTHER -> CssLayersColor(part, units)
\* An argument's value: [n, unit], Absent for none, or Empty where it isn't known.
CssArgValue(part, units) ==
  LET key == CssChannelKey(part.v)
      tree == CssPercented(part.tree, units)
  IN CASE part.t = "word" -> Absent
       [] part.t = "channel" -> IF key \notin DOMAIN units THEN Empty ELSE IF units[key] = Absent THEN Absent ELSE CssNum(units[key], <<>>)
       [] part.t = "number" -> CssCanonical(units, part.n, part.unit)
       [] OTHER -> IF tree.k = "num" THEN tree ELSE Empty
CssAlphaOf(value) == IF value = Absent THEN Absent ELSE CssClamp(IF value.unit = <<37>> THEN NumDiv(value.n, NumFromInt(100)) ELSE value.n, 0, 1)
\* What a channel's hundred percent is.
CssWhole(name, i) ==
  CASE name = N("rgb") -> NumFromInt(255) [] name \in {N("hsl"), N("hwb")} \/ (name \in {N("lab"), N("lch")} /\ i = 1) -> NumFromInt(100)
    [] name = N("lab") -> NumFromInt(125) [] name = N("lch") -> NumFromInt(150) [] name \in {N("oklab"), N("oklch")} /\ i > 1 -> StrToNum(N("0.4")) [] OTHER -> OneNum
CssOfWhole(value, whole) == IF value = Absent THEN Absent ELSE IF value.unit = <<37>> THEN NumDiv(NumMul(value.n, whole), NumFromInt(100)) ELSE value.n
CssCallColor(part, units) ==
  LET name == part.name
      own == IF name = N("rgb") THEN N("srgb") ELSE IF name = N("color") THEN part.space ELSE name
      origin == IF part.from = Absent THEN Absent ELSE CssTintColor(part.from, units)
      from == IF origin = Absent THEN Absent ELSE CssConverted(origin, own)
      names == CssChannelNames(name, part.space)
      Scaled(n) == IF n = Absent THEN Absent ELSE IF name = N("rgb") THEN NumMul(n, NumFromInt(255)) ELSE n
      inner == IF from = Absent THEN units ELSE [key \in {CssChannelKey(names[i]) : i \in 1..3} |-> Scaled(from.c[CHOOSE i \in 1..3 : CssChannelKey(names[i]) = key])] @@ (CssChannelKey(N("alpha")) :> from.alpha) @@ units
      raw == [i \in 1..3 |-> CssArgValue(part.args[i], inner)]
      last == IF part.alpha = Absent THEN IF from = Absent THEN CssNum(OneNum, <<>>) ELSE IF from.alpha = Absent THEN Absent ELSE CssNum(from.alpha, <<>>) ELSE CssArgValue(part.alpha, inner)
      alpha == CssAlphaOf(last)
      c == [i \in 1..3 |-> CssOfWhole(raw[i], CssWhole(name, i))]
      hasNone == alpha = Absent \/ \E i \in 1..3 : c[i] = Absent
      isRgb == name = N("rgb") /\ part.from = Absent /\ ~part.isGiven
      Each(F(_, _)) == [i \in 1..3 |-> IF c[i] = Absent THEN Absent ELSE F(i, c[i])]
      Low(n, least) == IF NumIsNaN(n) THEN PosZero ELSE MathMax2(n, NumFromInt(least))
      Turn(n) == CssModulo(n, NumFromInt(360), TRUE)
      Finite(n) == IF NumIsNaN(n) THEN PosZero ELSE IF NumIsFinite(n) THEN n ELSE IF NumLess(n, PosZero) THEN NumFromInt(-2147483647) ELSE NumFromInt(2147483647)
      fitted ==
        CASE name = N("rgb") -> Each(LAMBDA i, n : NumDiv(IF isRgb THEN CssClamp(n, 0, 255) ELSE Finite(n), NumFromInt(255)))
          [] name = N("hsl") -> Each(LAMBDA i, n : IF i = 1 THEN Turn(n) ELSE Finite(IF i = 2 THEN Low(n, 0) ELSE n))
          [] name = N("hwb") -> Each(LAMBDA i, n : IF i = 1 THEN Turn(n) ELSE Finite(n))
          [] name = N("lab") -> Each(LAMBDA i, n : IF i = 1 THEN CssClamp(n, 0, 100) ELSE Finite(n))
          [] name = N("oklab") -> Each(LAMBDA i, n : IF i = 1 THEN CssClamp(n, 0, 1) ELSE Finite(n))
          [] name = N("lch") -> Each(LAMBDA i, n : IF i = 1 THEN CssClamp(n, 0, 100) ELSE IF i = 2 THEN Low(n, 0) ELSE Turn(n))
          [] name = N("oklch") -> Each(LAMBDA i, n : IF i = 1 THEN CssClamp(n, 0, 1) ELSE IF i = 2 THEN Low(n, 0) ELSE Turn(n))
          [] OTHER -> Each(LAMBDA i, n : Finite(n))
      color == CssColorOf(own, [i \in 1..3 |-> IF fitted[i] = Absent THEN Absent ELSE IF NumIsNaN(fitted[i]) THEN PosZero ELSE fitted[i]] \o <<>>, alpha)
      legacy == LET srgb == CssConverted(color, N("srgb")) IN [CssColorOf(N("rgb"), [i \in 1..3 |-> NumMul(srgb.c[i], NumFromInt(255))], alpha) EXCEPT !.own = color]
  IN IF (part.from # Absent /\ origin = Absent) \/ (\E i \in 1..3 : raw[i] = Empty) \/ last = Empty THEN Absent
     ELSE IF part.isGiven THEN color ELSE IF part.from # Absent THEN CssTold(color) ELSE IF ~hasNone /\ name \in {N("rgb"), N("hsl"), N("hwb")} THEN legacy ELSE color
\* A color of a space that color() doesn't name is one of srgb, but where it has none.
CssTold(color) == IF color.space \in {N("hsl"), N("hwb")} /\ color.alpha # Absent /\ \A i \in 1..3 : color.c[i] # Absent THEN CssConverted(color, N("srgb")) ELSE color
CssMixColor(part, units) ==
  LET list == part.list
      hundred == NumFromInt(100)
      colors == [i \in DOMAIN list |-> CssTintColor(list[i].color, units)]
      given == [i \in DOMAIN list |-> IF list[i].share = Absent THEN Absent ELSE CssArgValue(list[i].share, units)]
      told == [i \in DOMAIN list |-> IF given[i] = Absent THEN Absent ELSE CssClamp(given[i].n, 0, 100)]
      share == CssSharesOf(told) \o <<>>
      total == WebFold(NumAdd, PosZero, share)
      Step(got, i) ==
        LET sum == NumAdd(got.share, share[i]) IN
        [color |-> CssBetween(got.color, CssConverted(colors[i], part.space), IF NumIsZero(sum) THEN NumDiv(OneNum, NumFromInt(2)) ELSE NumDiv(share[i], sum), part.way), share |-> sum]
      mixed == WebFold(Step, [color |-> CssConverted(colors[1], part.space), share |-> share[1]], [i \in 1..(Len(list) - 1) |-> i + 1])
      color == mixed.color
      factor == NumDiv(MathMin2(total, hundred), hundred)
  IN IF (\E i \in DOMAIN colors : colors[i] = Absent) \/ (\E i \in DOMAIN given : given[i] = Empty) THEN Absent
     ELSE CssTold([color EXCEPT !.alpha = IF @ = Absent THEN Absent ELSE NumMul(@, factor)])
\* The percentages of a mix, where the ones left out share what's left (CSS Values 5 §3.1).
CssSharesOf(told) ==
  LET hundred == NumFromInt(100)
      count == Cardinality({i \in DOMAIN told : told[i] = Absent})
      sum == WebFold(LAMBDA acc, n : IF n = Absent THEN acc ELSE NumAdd(acc, n), PosZero, told)
      rest == NumDiv(NumSub(hundred, MathMin2(sum, hundred)), NumFromInt(count))
  IN [i \in DOMAIN told |-> IF told[i] = Absent THEN rest ELSE told[i]]
\* Interpolates between two colors of a space (CSS Color 4 §12).
CssBetween(one, two, share, way) ==
  LET Other(a, b) == IF a = Absent THEN b ELSE a
      hue == CASE one.space \in {N("hsl"), N("hwb")} -> 1 [] one.space \in {N("lch"), N("oklch")} -> 3 [] OTHER -> 0
      first == [i \in 1..3 |-> Other(one.c[i], two.c[i])]
      second == [i \in 1..3 |-> Other(two.c[i], one.c[i])]
      alphas == <<Other(one.alpha, two.alpha), Other(two.alpha, one.alpha)>>
      Mix(a, b) == NumAdd(NumMul(a, NumSub(OneNum, share)), NumMul(b, share))
      alpha == IF alphas[1] = Absent THEN Absent ELSE Mix(alphas[1], alphas[2])
      Times(n, k) == IF alphas[k] = Absent THEN n ELSE NumMul(n, alphas[k])
      turns == CssHues(first[hue], second[hue], way)
      Channel(i) ==
        LET sum == Mix(Times(first[i], 1), Times(second[i], 2)) IN
        IF first[i] = Absent THEN Absent ELSE IF i = hue THEN CssModulo(Mix(turns[1], turns[2]), NumFromInt(360), TRUE) ELSE IF alpha = Absent THEN sum ELSE IF NumIsZero(alpha) THEN sum ELSE NumDiv(sum, alpha)
  IN CssColorOf(one.space, <<Channel(1), Channel(2), Channel(3)>>, alpha)
CssHues(a, b, way) ==
  LET apart == NumSub(b, a)
      Above(n, least) == NumLess(NumFromInt(least), n)
      Next(n) == NumAdd(n, NumFromInt(360))
  IN CASE way = N("shorter") -> IF Above(apart, 180) THEN <<Next(a), b>> ELSE IF NumLess(apart, NumFromInt(-180)) THEN <<a, Next(b)>> ELSE <<a, b>>
       [] way = N("longer") -> IF Above(apart, 0) /\ NumLess(apart, NumFromInt(180)) THEN <<Next(a), b>> ELSE IF Above(apart, -180) /\ ~Above(apart, 0) THEN <<a, Next(b)>> ELSE <<a, b>>
       [] way = N("increasing") -> IF NumLess(b, a) THEN <<a, Next(b)>> ELSE <<a, b>>
       [] OTHER -> IF NumLess(a, b) THEN <<Next(a), b>> ELSE <<a, b>>
\* Whether white text on a color has as much contrast as black (WCAG 2.1 §1.4.3).
CssIsDark(color) ==
  LET y == CssConverted(color, N("xyz-d65")).c[2]
      light == NumAdd(IF y = Absent THEN PosZero ELSE y, StrToNum(N("0.05")))
  IN ~NumLess(NumMul(StrToNum(N("1.05")), StrToNum(N("0.05"))), NumMul(light, light))
\* What is readable on an accent color, where the browser's own has a color of its own for that.
CssAccentInk(color) ==
  LET IsOf(table) == CssColorText(color) = CssColorText(table[N("accentcolor")])
  IN IF IsOf(CssNamedColors) THEN CssNamedColors[N("accentcolortext")] ELSE IF IsOf(CssDarkColors) THEN CssDarkColors[N("accentcolortext")] ELSE CssContrasting(color)
CssContrasting(color) == LET n == NumFromInt(IF CssIsDark(color) THEN 255 ELSE 0) IN CssColorOf(N("rgb"), <<n, n, n>>, OneNum)
\* Layers composite over each other in srgb, the first on top (CSS Color 6 §4).
CssLayersColor(part, units) ==
  LET colors == [i \in DOMAIN part.list |-> CssTintColor(part.list[i], units)]
      Plain(color) == LET srgb == CssConverted(color, N("srgb")) IN CssColorOf(srgb.space, [i \in 1..3 |-> IF srgb.c[i] = Absent THEN PosZero ELSE srgb.c[i]], IF srgb.alpha = Absent THEN PosZero ELSE srgb.alpha)
      Over(below, above) ==
        LET a == above.alpha
            b == below.alpha
            left == NumSub(OneNum, a)
            alpha == NumAdd(a, NumMul(b, left))
            blended == IF part.way = N("normal") THEN above.c ELSE CssBlended(part.way, below.c, above.c)
            Source(i) == NumAdd(NumMul(NumSub(OneNum, b), above.c[i]), NumMul(b, blended[i]))
            Sum(i) == NumAdd(NumMul(a, Source(i)), NumMul(NumMul(b, left), below.c[i]))
            Part(i) == IF NumIsZero(alpha) THEN PosZero ELSE NumDiv(Sum(i), alpha)
        IN CssColorOf(N("srgb"), <<Part(1), Part(2), Part(3)>>, alpha)
  IN IF \E i \in DOMAIN colors : colors[i] = Absent THEN Absent ELSE WebFold(Over, CssColorOf(N("srgb"), <<PosZero, PosZero, PosZero>>, PosZero), Reverse([i \in DOMAIN colors |-> Plain(colors[i])]))
CssBlended(way, below, above) ==
  LET half == NumDiv(OneNum, NumFromInt(2))
      two == NumFromInt(2)
      Less(n) == NumSub(OneNum, n)
      Multiply(b, a) == NumMul(b, a)
      Screen(b, a) == NumSub(NumAdd(b, a), NumMul(b, a))
      Hard(b, a) == IF NumLess(half, a) THEN Screen(b, NumSub(NumMul(two, a), OneNum)) ELSE Multiply(b, NumMul(two, a))
      Soft(b, a) ==
        LET d == IF NumLess(StrToNum(N("0.25")), b) THEN MathSqrt(b) ELSE NumMul(NumAdd(NumMul(NumSub(NumMul(NumFromInt(16), b), NumFromInt(12)), b), NumFromInt(4)), b)
            far == NumSub(NumMul(two, a), OneNum)
        IN IF NumLess(half, a) THEN NumAdd(b, NumMul(far, NumSub(d, b))) ELSE NumAdd(b, NumMul(NumMul(far, b), Less(b)))
      One(b, a) ==
        CASE way = N("multiply") -> Multiply(b, a) [] way = N("screen") -> Screen(b, a) [] way = N("overlay") -> Hard(a, b) [] way = N("darken") -> MathMin2(b, a) [] way = N("lighten") -> MathMax2(b, a)
          [] way = N("color-dodge") -> IF NumIsZero(b) THEN PosZero ELSE IF ~NumLess(a, OneNum) THEN OneNum ELSE MathMin2(OneNum, NumDiv(b, Less(a)))
          [] way = N("color-burn") -> IF ~NumLess(b, OneNum) THEN OneNum ELSE IF ~NumLess(PosZero, a) THEN PosZero ELSE Less(MathMin2(OneNum, NumDiv(Less(b), a)))
          [] way = N("hard-light") -> Hard(b, a) [] way = N("soft-light") -> Soft(b, a) [] way = N("difference") -> NumAbs(NumSub(b, a)) [] OTHER -> NumSub(NumAdd(b, a), NumMul(two, NumMul(b, a)))
      Light(c) == NumAdd(NumAdd(NumMul(StrToNum(N("0.3")), c[1]), NumMul(StrToNum(N("0.59")), c[2])), NumMul(StrToNum(N("0.11")), c[3]))
      Low(c) == MathMin2(c[1], MathMin2(c[2], c[3]))
      High(c) == MathMax2(c[1], MathMax2(c[2], c[3]))
      Span(c) == NumSub(High(c), Low(c))
      Lit(c, light) ==
        LET moved == [i \in 1..3 |-> NumAdd(c[i], NumSub(light, Light(c)))]
            low == Low(moved)
            high == High(moved)
            raised == IF NumLess(low, PosZero) THEN [i \in 1..3 |-> NumAdd(light, NumDiv(NumMul(NumSub(moved[i], light), light), NumSub(light, low)))] ELSE moved
        IN IF NumLess(OneNum, high) THEN [i \in 1..3 |-> NumAdd(light, NumDiv(NumMul(NumSub(raised[i], light), Less(light)), NumSub(high, light)))] ELSE raised
      Vivid(c, span) == [i \in 1..3 |-> IF NumIsZero(Span(c)) THEN PosZero ELSE NumDiv(NumMul(NumSub(c[i], Low(c)), span), Span(c))]
  IN CASE way = N("hue") -> Lit(Vivid(above, Span(below)), Light(below)) [] way = N("saturation") -> Lit(Vivid(below, Span(above)), Light(below))
       [] way = N("color") -> Lit(above, Light(below)) [] way = N("luminosity") -> Lit(below, Light(above)) [] OTHER -> [i \in 1..3 |-> One(below[i], above[i])]

\* Converting (CSS Color 4 §10), by way of XYZ with the white point D65.
CssMatrixOf(text) == LET words == WebSplit(text, 1, 1, <<>>) IN [i \in DOMAIN words |-> StrToNum(words[i])]
CssApplied(m, c) == LET Row(i) == NumAdd(NumAdd(NumMul(m[3 * i - 2], c[1]), NumMul(m[3 * i - 1], c[2])), NumMul(m[3 * i], c[3])) IN <<Row(1), Row(2), Row(3)>>
CssRgbMatrices ==
  LET texts == (N("srgb-linear") :> <<N("0.4123907992659595 0.35758433938387796 0.1804807884018343 0.21263900587151036 0.7151686787677559 0.07219231536073371 0.01933081871559185 0.11919477979462599 0.9505321522496606"), N("3.2409699419045213 -1.5373831775700935 -0.4986107602930033 -0.9692436362808798 1.8759675015077206 0.04155505740717561 0.05563007969699361 -0.20397695888897657 1.0569715142428786")>>)
    @@ (N("display-p3-linear") :> <<N("0.48657094864821626 0.26566769316909294 0.1982172852343625 0.22897456406974884 0.6917385218365062 0.079286914093745 0 0.045113381858902575 1.0439443689009757"), N("2.4934969119414245 -0.9313836179191236 -0.40271078445071684 -0.829488969561575 1.7626640603183468 0.02362468584194359 0.035845830243784335 -0.07617238926804171 0.9568845240076873")>>)
    @@ (N("a98-rgb") :> <<N("0.5766690429101308 0.18555823790654627 0.18822864623499472 0.29734497525053616 0.627363566255466 0.07529145849399789 0.027031361386412378 0.07068885253582714 0.9913375368376389"), N("2.041587903810746 -0.5650069742788596 -0.3447313507783295 -0.9692436362808798 1.8759675015077206 0.04155505740717561 0.013444280632031024 -0.11836239223101824 1.0151749943912054")>>)
    @@ (N("prophoto-rgb") :> <<N("0.7977666449006423 0.13518129740053308 0.0313477341283922 0.2880748288194013 0.711835234241873 0.00008993693872564 0 0 0.8251046025104602"), N("1.3457868816471583 -0.25557208737979464 -0.05110186497554526 -0.5446307051249019 1.5082477428451468 0.02052744743642139 0 0 1.2119675456389452")>>)
    @@ (N("rec2020") :> <<N("0.6369580483012913 0.14461690358620838 0.16888097516417205 0.26270021201126703 0.677998071518871 0.059301716469861945 0 0.028072693049087508 1.0609850577107909"), N("1.7166511879712676 -0.3556707837763924 -0.2533662813736598 -0.666684351832489 1.616481236634939 0.01576854581391113 0.017639857445310915 -0.042770613257808655 0.942103121235474")>>)
  IN [space \in DOMAIN texts |-> <<CssMatrixOf(texts[space][1]), CssMatrixOf(texts[space][2])>>]
CssWarm == CssMatrixOf(N("1.0479297925449969 0.022946870601609652 -0.05019226628920524 0.02962780877005599 0.9904344267538799 -0.017073799063418826 -0.009243040646204504 0.015055191490298152 0.7518742814281371"))
CssCool == CssMatrixOf(N("0.955473421488075 -0.02309845494876471 0.06325924320057072 -0.0283697093338637 1.0099953980813041 0.021041441191917323 0.012314014864481998 -0.020507649298898964 1.330365926242124"))
CssToCones == CssMatrixOf(N("0.8190224379967030 0.3619062600528904 -0.1288737815209879 0.0329836539323885 0.9292868615863434 0.0361446663506424 0.0481771893596242 0.2642395317527308 0.6335478284694309"))
CssOfCones == CssMatrixOf(N("1.2268798758459243 -0.5578149944602171 0.2813910456659647 -0.0405757452148008 1.1122868032803170 -0.0717110580655164 -0.0763729366746601 -0.4214933324022432 1.5869240198367816"))
CssToOklab == CssMatrixOf(N("0.2104542683093140 0.7936177747023054 -0.0040720430116193 1.9779985324311684 -2.4285922420485799 0.4505937096174110 0.0259040424655478 0.7827717124575296 -0.8086757549230774"))
CssOfOklab == CssMatrixOf(N("1 0.3963377773761749 0.2158037573099136 1 -0.1055613458156586 -0.0638541728258133 1 -0.0894841775298119 -1.2914855480194092"))
CssSigned(n, Curve(_)) == IF NumLess(n, PosZero) THEN NumNeg(Curve(NumNeg(n))) ELSE Curve(n)
\* A channel of an RGB space in linear light, and back.
CssLinear(space, n) ==
  LET Of(x) ==
        CASE space \in {N("srgb"), N("display-p3")} -> IF NumLess(StrToNum(N("0.04045")), x) THEN NumExp(NumDiv(NumAdd(x, StrToNum(N("0.055"))), StrToNum(N("1.055"))), StrToNum(N("2.4"))) ELSE NumDiv(x, StrToNum(N("12.92")))
          [] space = N("a98-rgb") -> NumExp(x, CssRatio(563, 256)) [] space = N("prophoto-rgb") -> IF NumLess(CssRatio(16, 512), x) THEN NumExp(x, StrToNum(N("1.8"))) ELSE NumDiv(x, NumFromInt(16))
          [] space = N("rec2020") -> NumExp(x, StrToNum(N("2.4"))) [] space = N("rec2100-pq") -> CssOfPq(x) [] space = N("rec2100-hlg") -> CssOfHlg(x) [] OTHER -> x
  IN CssSigned(n, Of)
CssGamma(space, n) ==
  LET Of(x) ==
        CASE space \in {N("srgb"), N("display-p3")} -> IF NumLess(StrToNum(N("0.0031308")), x) THEN NumSub(NumMul(StrToNum(N("1.055")), NumExp(x, CssRatio(10, 24))), StrToNum(N("0.055"))) ELSE NumMul(x, StrToNum(N("12.92")))
          [] space = N("a98-rgb") -> NumExp(x, CssRatio(256, 563)) [] space = N("prophoto-rgb") -> IF NumLess(x, CssRatio(1, 512)) THEN NumMul(x, NumFromInt(16)) ELSE NumExp(x, CssRatio(10, 18))
          [] space = N("rec2020") -> NumExp(x, CssRatio(10, 24)) [] space = N("rec2100-pq") -> CssToPq(x) [] space = N("rec2100-hlg") -> CssToHlg(x) [] OTHER -> x
  IN CssSigned(n, Of)
CssLightOf(space) == IF space \in {N("rec2100-pq"), N("rec2100-hlg"), N("rec2100-linear")} THEN N("rec2020") ELSE IF space = N("srgb") THEN N("srgb-linear") ELSE IF space = N("display-p3") THEN N("display-p3-linear") ELSE space
CssWhite == <<NumDiv(StrToNum(N("0.3457")), StrToNum(N("0.3585"))), OneNum, NumDiv(StrToNum(N("0.2958")), StrToNum(N("0.3585")))>>
CssKappa == CssRatio(24389, 27)
CssEpsilon == CssRatio(216, 24389)
CssToXyz(space, c) ==
  LET linear == [i \in 1..3 |-> CssLinear(space, c[i])]
      base == NumDiv(NumAdd(c[1], NumFromInt(16)), NumFromInt(116))
      f == <<NumAdd(base, NumDiv(c[2], NumFromInt(500))), base, NumSub(base, NumDiv(c[3], NumFromInt(200)))>>
      Cube(n) == NumMul(n, NumMul(n, n))
      Of(n) == IF NumLess(CssEpsilon, Cube(n)) THEN Cube(n) ELSE NumDiv(NumSub(NumMul(NumFromInt(116), n), NumFromInt(16)), CssKappa)
      cones == CssApplied(CssOfOklab, c)
  IN CASE space \in CssRgbSpaces -> LET xyz == CssApplied(CssRgbMatrices[CssLightOf(space)][1], linear) IN IF space = N("prophoto-rgb") THEN CssApplied(CssCool, xyz) ELSE xyz
       [] space = N("xyz-d50") -> CssApplied(CssCool, c)
       [] space = N("lab") -> CssApplied(CssCool, [i \in 1..3 |-> NumMul(Of(f[i]), CssWhite[i])])
       [] space = N("oklab") -> CssApplied(CssOfCones, [i \in 1..3 |-> Cube(cones[i])])
       [] OTHER -> c
CssOfXyz(space, xyz) ==
  LET warm == CssApplied(CssWarm, xyz)
      linear == CssApplied(CssRgbMatrices[CssLightOf(space)][2], IF space = N("prophoto-rgb") THEN warm ELSE xyz)
      F(i) == LET n == NumDiv(warm[i], CssWhite[i]) IN IF NumLess(CssEpsilon, n) THEN MathCbrt(n) ELSE NumDiv(NumAdd(NumMul(CssKappa, n), NumFromInt(16)), NumFromInt(116))
      cones == CssApplied(CssToCones, xyz)
  IN CASE space \in CssRgbSpaces -> [i \in 1..3 |-> CssGamma(space, linear[i])]
       [] space = N("xyz-d50") -> warm
       [] space = N("lab") -> <<NumSub(NumMul(NumFromInt(116), F(2)), NumFromInt(16)), NumMul(NumFromInt(500), NumSub(F(1), F(2))), NumMul(NumFromInt(200), NumSub(F(2), F(3)))>>
       [] space = N("oklab") -> CssApplied(CssToOklab, [i \in 1..3 |-> MathCbrt(cones[i])])
       [] OTHER -> xyz
\* The transfer functions of high dynamic range (CSS Color HDR 1 §6), where 1 is the reference white of 203 cd/m².
CssPqFactors == [n |-> CssRatio(2610, 16384), m |-> CssRatio(2523, 32), a |-> CssRatio(3424, 4096), b |-> CssRatio(2413, 128), c |-> CssRatio(2392, 128)]
CssToPq(light) ==
  LET k == CssPqFactors
      x == NumExp(NumDiv(NumMul(light, NumFromInt(203)), NumFromInt(10000)), k.n)
  IN NumExp(NumDiv(NumAdd(k.a, NumMul(k.b, x)), NumAdd(OneNum, NumMul(k.c, x))), k.m)
CssOfPq(signal) ==
  LET k == CssPqFactors
      x == NumExp(signal, NumDiv(OneNum, k.m))
      light == NumExp(NumDiv(MathMax2(NumSub(x, k.a), PosZero), NumSub(k.b, NumMul(k.c, x))), NumDiv(OneNum, k.n))
  IN NumDiv(NumMul(light, NumFromInt(10000)), NumFromInt(203))
CssHlgFactors == [a |-> StrToNum(N("0.17883277")), b |-> StrToNum(N("0.28466892")), c |-> StrToNum(N("0.55991073"))]
CssToHlg(light) ==
  LET k == CssHlgFactors IN
  IF NumLess(CssRatio(1, 12), light) THEN NumAdd(NumMul(k.a, MathLogarithm("log", NumSub(NumMul(NumFromInt(12), light), k.b))), k.c) ELSE MathSqrt(NumMul(NumFromInt(3), light))
CssOfHlg(signal) ==
  LET k == CssHlgFactors IN
  IF NumLess(CssRatio(1, 2), signal) THEN NumDiv(NumAdd(MathExp(NumDiv(NumSub(signal, k.c), k.a)), k.b), NumFromInt(12)) ELSE NumDiv(NumMul(signal, signal), NumFromInt(3))
\* The space with straight axes under one with a hue.
CssStraightOf(space) == IF space \in {N("hsl"), N("hwb")} THEN N("srgb") ELSE IF space = N("lch") THEN N("lab") ELSE IF space = N("oklch") THEN N("oklab") ELSE space
CssStraight(space, c) ==
  LET turn == MatrixRadians(c[3])
      Part(i) == NumDiv(c[i], NumFromInt(100))
  IN CASE space = N("hsl") -> CssHslToRgb(c[1], Part(2), Part(3)) [] space = N("hwb") -> CssHwbToRgb(c[1], Part(2), Part(3))
       [] space \in {N("lch"), N("oklch")} -> <<c[1], NumMul(c[2], MathCos(turn)), NumMul(c[2], MathSin(turn))>> [] OTHER -> c
\* A hue is missing where there's too little color for one (CSS Color 4 §4.4).
CssPolar(space, c) ==
  LET chroma == MathHypot(<<c[2], c[3]>>)
      angle == NumDiv(NumMul(MathAtan2(c[3], c[2]), NumFromInt(180)), MatrixPi)
      least == StrToNum(IF space = N("lch") THEN N("0.0015") ELSE N("0.000004"))
      hue == CssRgbHue(c)
      low == MathMin2(c[1], MathMin2(c[2], c[3]))
      high == MathMax2(c[1], MathMax2(c[2], c[3]))
      light == NumDiv(NumAdd(low, high), NumFromInt(2))
      span == NumSub(high, low)
      rich == IF NumIsZero(span) \/ NumIsZero(light) \/ light = OneNum THEN PosZero ELSE NumDiv(NumSub(high, light), MathMin2(light, NumSub(OneNum, light)))
      Hundred(n) == NumMul(n, NumFromInt(100))
      isBack == NumLess(rich, PosZero)
      isGray == ~NumLess(StrToNum(N("0.00001")), NumAbs(rich))
  IN CASE space = N("hsl") -> <<IF isGray THEN Absent ELSE IF isBack THEN CssModulo(NumAdd(hue, NumFromInt(180)), NumFromInt(360), TRUE) ELSE hue, IF isGray THEN PosZero ELSE Hundred(NumAbs(rich)), Hundred(light)>>
       [] space = N("hwb") -> <<IF NumLess(NumAdd(low, NumSub(OneNum, high)), StrToNum(N("0.99999"))) THEN hue ELSE Absent, Hundred(low), Hundred(NumSub(OneNum, high))>>
       [] space \in {N("lch"), N("oklch")} -> <<c[1], IF NumLess(least, chroma) THEN chroma ELSE PosZero, IF ~NumLess(least, chroma) THEN Absent ELSE IF NumLess(angle, PosZero) THEN NumAdd(angle, NumFromInt(360)) ELSE angle>>
       [] OTHER -> c
CssRgbHue(c) ==
  LET low == MathMin2(c[1], MathMin2(c[2], c[3]))
      high == MathMax2(c[1], MathMax2(c[2], c[3]))
      span == NumSub(high, low)
      Of(a, b, base) == NumMul(NumAdd(NumDiv(NumSub(a, b), span), NumFromInt(base)), NumFromInt(60))
      raw == IF high = c[1] THEN Of(c[2], c[3], 0) ELSE IF high = c[2] THEN Of(c[3], c[1], 2) ELSE Of(c[1], c[2], 4)
  IN IF NumIsZero(span) THEN PosZero ELSE CssModulo(raw, NumFromInt(360), TRUE)
\* The channels of colors that stand for the same (CSS Color 4 §12.3).
CssKindsOf(space) ==
  CASE space = N("hsl") -> <<"hue", "color", "light">> [] space = N("hwb") -> <<"hue", "white", "black">> [] space \in {N("lch"), N("oklch")} -> <<"light", "color", "hue">>
    [] space \in {N("lab"), N("oklab")} -> <<"light", "a", "b">> [] OTHER -> <<"red", "green", "blue">>
CssIsHueless(color) ==
  LET c == color.c
      Upto(i, text) == IF c[i] = Absent THEN TRUE ELSE ~NumLess(StrToNum(text), c[i])
  IN CASE color.space = N("hsl") -> Upto(2, N("0.001")) [] color.space = N("lch") -> Upto(2, N("0.0015")) [] color.space = N("oklch") -> Upto(2, N("0.000004"))
       [] color.space = N("hwb") -> LET Zero(n) == IF n = Absent THEN PosZero ELSE n IN ~NumLess(NumAdd(Zero(c[2]), Zero(c[3])), StrToNum(N("99.999"))) [] OTHER -> FALSE
CssConverted(given, space) ==
  LET color == IF given.own # Absent THEN given.own ELSE IF given.space = N("rgb") THEN [given EXCEPT !.space = N("srgb"), !.c = [i \in 1..3 |-> IF @[i] = Absent THEN Absent ELSE NumDiv(@[i], NumFromInt(255))]] ELSE given
      from == color.space
      kinds == CssKindsOf(from)
      next == CssKindsOf(space)
      isGray == CssIsHueless(color)
      c == [i \in 1..3 |-> IF color.c[i] = Absent THEN PosZero ELSE IF isGray /\ kinds[i] \in {"hue", "color"} THEN PosZero ELSE color.c[i]]
      straight == CssStraight(from, c)
      base == CssStraightOf(space)
      moved == IF CssStraightOf(from) = base THEN straight ELSE CssOfXyz(base, CssToXyz(CssStraightOf(from), straight))
      got == CssPolar(space, moved)
      left == {i \in 1..3 : kinds[i] \notin Range(next)}
      isLost == left # {} /\ \A i \in left : color.c[i] = Absent
      Of(k) == IF isGray /\ next[k] = "hue" THEN Absent ELSE IF isGray /\ next[k] = "color" THEN PosZero ELSE got[k]
      IsMissing(k) == IF next[k] \in Range(kinds) THEN \E i \in 1..3 : kinds[i] = next[k] /\ color.c[i] = Absent ELSE isLost
  IN IF from = space THEN color ELSE CssColorOf(space, <<IF IsMissing(1) THEN Absent ELSE Of(1), IF IsMissing(2) THEN Absent ELSE Of(2), IF IsMissing(3) THEN Absent ELSE Of(3)>>, color.alpha)
CssHslToRgb(h, s, l) ==
  LET a == NumMul(s, MathMin2(l, NumSub(OneNum, l)))
      At(n) == LET k == CssModulo(NumAdd(NumFromInt(n), NumDiv(h, NumFromInt(30))), NumFromInt(12), TRUE)
                   low == MathMin2(MathMin2(NumSub(k, NumFromInt(3)), NumSub(NumFromInt(9), k)), OneNum)
               IN NumSub(l, NumMul(a, MathMax2(NumNeg(OneNum), low)))
  IN <<At(0), At(8), At(4)>>
CssHwbToRgb(h, white, black) ==
  LET sum == NumAdd(white, black)
      pure == CssHslToRgb(h, OneNum, StrToNum(N("0.5")))
      gray == NumDiv(white, sum)
  IN IF ~NumLess(sum, OneNum) THEN <<gray, gray, gray>> ELSE [i \in 1..3 |-> NumAdd(NumMul(pure[i], NumSub(OneNum, sum)), white)]

\* A part's computed form: its color, or what's known of it where it needs currentcolor (CSS Color 5 §14).
CssTintComputed(part, units) ==
  LET color == CssTintColor(part, units)
      Inner(one) == IF one = Absent THEN Absent ELSE IF one.t \in {"tint", "word", "color"} THEN CssTintComputed(one, units) ELSE one
      Value(arg) == IF arg = Absent THEN Absent ELSE IF arg.t # "math" THEN arg ELSE LET tree == CssSimplified(arg.tree, units) IN IF tree.k = "num" THEN CssNumberOf(tree.n, tree.unit) ELSE [arg EXCEPT !.tree = tree]
      list == [i \in DOMAIN part.list |-> IF part.k = "mix" THEN [color |-> Inner(part.list[i].color), share |-> Value(part.list[i].share)] ELSE Inner(part.list[i])]
  IN IF color # Absent THEN CssColorPart(color) ELSE IF part.t # "tint" THEN part
     ELSE IF part.k = "scheme" /\ CssChannelKey(N("scheme")) \in DOMAIN units THEN list[units[CssChannelKey(N("scheme"))]]
     ELSE [part EXCEPT !.from = Inner(@), !.args = [i \in DOMAIN @ |-> Value(@[i])], !.alpha = Value(@), !.list = list]
\* The color that a text gives, or Absent.
CssColorOfText(text, units) == LET part == CssColorAt(CssNoSpace(CssTokensOf(text)), 1) IN IF part = Absent THEN Absent ELSE CssTintColor(part, units)

\* An alpha of a byte as two decimals where they give the byte back, and else as three.
WebAlphaText(byte) ==
  LET two == (byte * 200 + 255) \div 510
      three == (byte * 2000 + 255) \div 510
      Decimal(n, size) == LET digits == NumToString(NumFromInt(n)) IN NumToString(StrToNum(N("0.") \o [i \in 1..(size - Len(digits)) |-> 48] \o digits))
  IN IF byte = 255 THEN <<49>> ELSE IF (two * 510 + 100) \div 200 = byte THEN Decimal(two, 2) ELSE Decimal(three, 3)
CssHueShown(n) == NumDiv(MathRound(NumMul(n, NumFromInt(10000))), NumFromInt(10000))
CssNumberOr(n) == IF NumIsFinite(n) THEN CssNumberText(n) ELSE CssMathText(CssNum(n, <<>>), "number")
CssColorText(color) ==
  LET unit(i) == IF color.space \in {N("hsl"), N("hwb")} /\ i > 1 THEN <<37>> ELSE <<>>
      Channel(i) ==
        IF color.c[i] = Absent THEN N("none") ELSE IF color.space = N("rgb") THEN NumToString(MathRound(MathFround(CssClamp(color.c[i], 0, 255))))
        ELSE IF CssKindsOf(color.space)[i] = "hue" THEN NumToString(CssHueShown(color.c[i])) ELSE CssNumberOr(color.c[i]) \o unit(i)
      isPlain == color.alpha = OneNum
      alpha == IF color.alpha = Absent THEN N("none") ELSE CssNumberText(color.alpha)
      plain == Channel(1) \o <<32>> \o Channel(2) \o <<32>> \o Channel(3) \o (IF isPlain THEN <<>> ELSE N(" / ") \o alpha)
  IN CASE color.space = N("rgb") -> (IF isPlain THEN N("rgb(") ELSE N("rgba(")) \o Channel(1) \o N(", ") \o Channel(2) \o N(", ") \o Channel(3) \o (IF isPlain THEN <<>> ELSE N(", ") \o alpha) \o <<41>>
       [] color.space \in CssRgbSpaces \cup CssXyzSpaces -> N("color(") \o color.space \o <<32>> \o plain \o <<41>>
       [] OTHER -> color.space \o <<40>> \o plain \o <<41>>
CssTintText(part) ==
  LET Of(one) == CssPartText(one)
      isLab == part.name \in {N("lab"), N("lch"), N("oklab"), N("oklch")}
      Given(i) ==
        LET arg == part.args[i]
            n == IF part.from # Absent /\ arg.unit = N("deg") THEN arg.n ELSE CssOfWhole(CssNum(arg.n, arg.unit), CssWhole(part.name, i))
            most == IF i = 1 THEN IF part.name \in {N("lab"), N("lch")} THEN 100 ELSE 1 ELSE 0
            isHeld == part.from = Absent /\ (~isLab \/ i = 1 \/ (i = 2 /\ part.name \in {N("lch"), N("oklch")})) /\ part.name # N("color")
            held == IF part.name = N("rgb") THEN CssClamp(n, 0, 255) ELSE IF ~isLab THEN IF part.name = N("hsl") /\ i = 2 THEN MathMax2(n, PosZero) ELSE n ELSE IF i = 1 THEN CssClamp(n, 0, most) ELSE MathMax2(n, PosZero)
        IN CASE arg.t = "channel" -> arg.v [] arg.t # "number" -> Of(arg) [] part.isGiven -> Of(arg)
             [] OTHER -> CssNumberText(IF isHeld THEN held ELSE n) \o (IF part.from # Absent /\ arg.unit = N("deg") THEN arg.unit ELSE <<>>)
      alpha == IF part.alpha = Absent THEN <<>> ELSE N(" / ") \o (IF part.alpha.t = "channel" THEN part.alpha.v ELSE IF part.alpha.t # "number" \/ part.isGiven THEN Of(part.alpha) ELSE CssNumberText(CssAlphaOf(part.alpha)))
      from == IF part.from = Absent THEN <<>> ELSE N("from ") \o Of(part.from) \o <<32>>
      space == IF part.space = <<>> THEN <<>> ELSE part.space \o <<32>>
      list == part.list
  IN CASE part.k = "call" -> part.name \o <<40>> \o from \o space \o Given(1) \o <<32>> \o Given(2) \o <<32>> \o Given(3) \o alpha \o <<41>>
       [] part.k = "alpha" -> N("alpha(from ") \o Of(part.from) \o alpha \o <<41>>
       [] part.k = "contrast" -> N("contrast-color(") \o Of(part.from) \o <<41>>
       [] part.k = "scheme" -> N("light-dark(") \o Of(list[1]) \o N(", ") \o Of(list[2]) \o <<41>>
       [] part.k = "layers" -> N("color-layers(") \o SvgJoin((IF part.way = N("normal") THEN <<>> ELSE <<part.way>>) \o [i \in DOMAIN list |-> Of(list[i])], N(", ")) \o <<41>>
       [] OTHER -> CssMixText(N("color-mix("), part, [i \in DOMAIN list |-> Of(list[i].color)])
\* The text of a mix, whose percentages are left out where the default gives the same (CSS Color 5 §15.2).
CssMixText(name, part, texts) ==
  LET list == part.list
      count == Len(list)
      hundred == NumFromInt(100)
      isKnown == \A i \in DOMAIN list : IF list[i].share = Absent THEN TRUE ELSE list[i].share.t = "number"
      shares == CssSharesOf([i \in DOMAIN list |-> IF list[i].share = Absent THEN Absent ELSE list[i].share.n]) \o <<>>
      even == NumDiv(hundred, NumFromInt(count))
      isEven == \A i \in DOMAIN shares : ~NumLess(StrToNum(N("0.00000050001")), NumAbs(NumSub(shares[i], even)))
      isOver == name # <<>> /\ (\A i \in DOMAIN shares : shares[i] = shares[1]) /\ NumLess(even, shares[1])
      Share(i) == IF list[i].share # Absent THEN <<32>> \o CssPartText(list[i].share) ELSE IF isKnown THEN <<32>> \o CssNumberText(shares[i]) \o <<37>> ELSE <<>>
      way == IF part.way = N("shorter") THEN <<>> ELSE <<32>> \o part.way \o N(" hue")
      method == IF part.space = N("oklab") THEN <<>> ELSE N("in ") \o part.space \o way \o N(", ")
  IN name \o method \o SvgJoin([i \in DOMAIN list |-> texts[i] \o (IF isKnown /\ (IF isKnown THEN isEven \/ isOver ELSE FALSE) THEN <<>> ELSE Share(i))], N(", ")) \o <<41>>
