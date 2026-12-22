\* CSS values. The build writes each property's grammar (CSS Values §2) from the specifications' data. A
\* value parses to parts: [t |-> "word" | "name" | "string" | "url", v], [t |-> "char", v],
\* [t |-> "number", n, unit] with a percent sign for a percentage's unit, [t |-> "math", tree, base],
\* [t |-> "function", v, args] and [t |-> "color", color].
CssTypes == HtmlTable(CssTypeList, 1, Len(CssTypeList))
CssFunctions == HtmlTable(CssFunctionList, 1, Len(CssFunctionList))
CssNoSpace(ts) == SelectSeq(ts, LAMBDA token : token.t # "space")
CssWord(units) == [t |-> "word", v |-> units]
CssChar(code) == [t |-> "char", v |-> code]
CssNumberOf(n, unit) == [t |-> "number", n |-> n, unit |-> unit]

\* The matches of a grammar at token i, each [i, v] with the next token and the parts. Of those that end at
\* the same token only the first counts.
CssFirstEnds(list) ==
  LET first == {k \in DOMAIN list : \A j \in 1..(k - 1) : list[j].i # list[k].i} IN
  IF Len(list) < 2 THEN list ELSE ConcatMap([k \in DOMAIN list |-> k], LAMBDA k : IF k \in first THEN <<list[k]>> ELSE <<>>)
CssOnly(part, i) == <<[i |-> i + 1, v |-> <<part>>]>>
CssAll(g, ts) == LET ends == SelectSeq(CssMatch(g, ts, 1), LAMBDA r : r.i = Len(ts) + 1) IN IF ends = <<>> THEN Absent ELSE ends[1].v
CssAfter(list, more, Next(_)) == CssFirstEnds(ConcatMap(list, LAMBDA r : [k \in DOMAIN Next(r.i) |-> [i |-> Next(r.i)[k].i, v |-> more \o r.v \o Next(r.i)[k].v]]))
\* A 0 that could be a number or a length is a number (CSS Values 4 §6).
CssIsBareZero(ts, i) == IF i > Len(ts) THEN FALSE ELSE ts[i].t = "number" /\ (IF ts[i].t = "number" THEN NumIsZero(StrToNum(ts[i].raw)) ELSE FALSE)
CssNumbersFirst(items) ==
  LET Counts(item) == IF item.k = "type" THEN item.name \in {"number", "integer"} ELSE FALSE IN SelectSeq(items, Counts) \o SelectSeq(items, LAMBDA item : ~Counts(item))
CssMatch(g, ts, i) ==
  CASE g.k = "words" -> IF CssIsType(ts, i, "ident") /\ WebLower(ts[i].v) \in g.words THEN CssOnly(CssWord(WebLower(ts[i].v)), i) ELSE <<>>
    [] g.k = "char" -> IF CssIsChar(ts, i, g.v) THEN CssOnly(CssChar(g.v), i) ELSE <<>>
    [] g.k = "property" -> LET syntax == WebStyles[g.name].syntax IN IF syntax = Absent THEN <<>> ELSE CssMatch(syntax, ts, i)
    [] g.k = "keyword" -> IF CssIsType(ts, i, "ident") /\ ts[i].v = g.v THEN CssOnly([t |-> "name", v |-> g.v], i) ELSE <<>>
    [] g.k = "type" -> CssMatchType(g, ts, i)
    [] g.k = "function" ->
         LET token == ts[i]
             isCall == IF i > Len(ts) THEN FALSE ELSE IF g.name = <<>> THEN token.t = "block" /\ token.v = 40 ELSE token.t = "function" /\ WebLower(token.v) = g.name
             args == CssAll(g.item, CssNoSpace(token.args))
         IN IF ~isCall THEN <<>> ELSE IF args = Absent THEN <<>> ELSE CssOnly([t |-> "function", v |-> g.shown, args |-> args], i)
    [] g.k = "one" -> CssFirstEnds(ConcatMap(IF CssIsBareZero(ts, i) THEN CssNumbersFirst(g.items) ELSE g.items, LAMBDA item : CssMatch(item, ts, i)))
    [] g.k = "required" -> SelectSeq(CssMatch(g.item, ts, i), LAMBDA r : r.i > i)
    [] g.k = "sequence" -> CssMatchSequence(g.items, 1, ts, i, TRUE)
    [] g.k = "repeat" -> CssMatchRepeat(g, ts, i, 0)
    [] OTHER -> LET found == CssGather(g.items, ts, i, [k \in DOMAIN g.items |-> Absent], g.k = "all") IN CssFirstEnds([k \in DOMAIN found |-> [i |-> found[k].i, v |-> CssJoinGot(found[k].got, 1)]])
\* A comma goes with what is before and after it, and is left out where either is (CSS Values §2.1).
CssMatchSequence(items, k, ts, i, isEmpty) ==
  LET isComma == items[k].k = "char" /\ items[k].v = 44
      list == CssMatch(items[k], ts, i)
      Onward(r) == LET rest == CssMatchSequence(items, k + 1, ts, r.i, isEmpty /\ r.i = i) IN [j \in DOMAIN rest |-> [i |-> rest[j].i, v |-> r.v \o rest[j].v]]
      skipped == IF isEmpty THEN CssMatchSequence(items, k + 1, ts, i, TRUE) ELSE SelectSeq(CssMatchSequence(items, k + 1, ts, i, FALSE), LAMBDA r : r.i = i)
  IN IF k > Len(items) THEN <<[i |-> i, v |-> <<>>]>> ELSE IF isComma /\ list = <<>> THEN skipped ELSE CssFirstEnds(ConcatMap(list, Onward))
CssMatchRepeat(g, ts, i, count) ==
  LET start == IF g.isComma /\ count > 0 THEN IF CssIsChar(ts, i, 44) THEN i + 1 ELSE 0 ELSE i
      list == IF start = 0 \/ count = g.most THEN <<>> ELSE SelectSeq(CssMatch(g.item, ts, start), LAMBDA r : r.i > i)
      Onward(r) == LET rest == CssMatchRepeat(g, ts, r.i, count + 1) IN [j \in DOMAIN rest |-> [i |-> rest[j].i, v |-> (IF start > i THEN <<CssChar(44)>> ELSE <<>>) \o r.v \o rest[j].v]]
  IN CssFirstEnds(ConcatMap(list, Onward) \o (IF count >= g.least THEN <<[i |-> i, v |-> <<>>]>> ELSE <<>>))
\* Items in any order, whose parts are kept by item.
CssGather(items, ts, i, got, isEvery) ==
  LET left == SelectSeq([k \in DOMAIN items |-> k], LAMBDA k : got[k] = Absent)
      Take(k) == ConcatMap(SelectSeq(CssMatch(items[k], ts, i), LAMBDA r : r.i > i), LAMBDA r : CssGather(items, ts, r.i, [got EXCEPT ![k] = r.v], isEvery))
      empty == [k \in DOMAIN items |-> IF got[k] = Absent /\ CssMayBeEmpty(items[k]) THEN <<>> ELSE got[k]]
      isDone == IF isEvery THEN \A k \in DOMAIN empty : empty[k] # Absent ELSE \E k \in DOMAIN got : got[k] # Absent
  IN ConcatMap(left, Take) \o (IF isDone THEN <<[i |-> i, got |-> got]>> ELSE <<>>)
CssMayBeEmpty(g) == \E k \in DOMAIN CssMatch(g, <<>>, 1) : TRUE
CssJoinGot(got, k) == IF k > Len(got) THEN <<>> ELSE (IF got[k] = Absent THEN <<>> ELSE got[k]) \o CssJoinGot(got, k + 1)

\* The types that prose defines.
CssBases ==
  [unit \in WebLengthUnits |-> "length"] @@ [unit \in {N("deg"), N("grad"), N("rad"), N("turn")} |-> "angle"] @@ [unit \in {N("s"), N("ms")} |-> "time"]
  @@ [unit \in {N("hz"), N("khz")} |-> "frequency"] @@ [unit \in {N("dpi"), N("dpcm"), N("dppx"), <<120>>} |-> "resolution"] @@ (N("fr") :> "flex") @@ (<<>> :> "number") @@ (<<37>> :> "percentage")
CssNumericTypes ==
  [length |-> {"length"}, percentage |-> {"percentage"}, number |-> {"number"}, integer |-> {"number"}, angle |-> {"angle"}, time |-> {"time"}, frequency |-> {"frequency"},
   resolution |-> {"resolution"}, flex |-> {"flex"}] @@ ("length-percentage" :> {"length", "percentage"}) @@ ("angle-percentage" :> {"angle", "percentage"}) @@ ("number-token" :> {"number"})
CssMathNames ==
  {N("calc"), N("min"), N("max"), N("clamp"), N("round"), N("mod"), N("rem"), N("sin"), N("cos"), N("tan"), N("asin"), N("acos"), N("atan"), N("atan2"), N("pow"), N("sqrt"),
   N("hypot"), N("log"), N("exp"), N("abs"), N("sign"), N("-webkit-calc")}
CssInBounds(n, g) ==
  (g.least = Absent \/ ~NumLess(n, StrToNum(g.least))) /\ (g.most = Absent \/ ~NumLess(StrToNum(g.most), n))
CssMatchNumber(g, ts, i) ==
  LET token == ts[i]
      bases == CssNumericTypes[g.name]
      unit == CASE token.t = "dimension" -> WebLower(token.v) [] token.t = "percentage" -> <<37>> [] OTHER -> <<>>
      n == StrToNum(token.raw)
      hint == IF Cardinality(bases) = 2 THEN CHOOSE base \in bases : base # "percentage" ELSE "percentage"
      tree == CssMathOf(token, hint)
      base == IF tree = Absent THEN Absent ELSE CssMathBase(tree, hint)
  IN CASE token.t = "function" /\ WebLower(token.v) \in CssMathNames ->
            IF base = Absent THEN <<>> ELSE IF base \in bases THEN CssOnly([t |-> "math", tree |-> CssSimplified(tree, CssAbsolute), base |-> hint, isWhole |-> g.name = "integer", least |-> g.least, most |-> g.most], i) ELSE <<>>
       [] token.t \notin {"number", "dimension", "percentage"} -> <<>>
       [] unit \notin DOMAIN CssBases -> <<>>
       [] unit = <<>> /\ "length" \in bases /\ NumIsZero(n) -> CssOnly(CssNumberOf(PosZero, N("px")), i)
       [] g.name = "integer" /\ unit = <<>> /\ token.value # Absent /\ CssInBounds(n, g) /\ NumLess(NumFromInt(2147483647), NumAbs(n)) -> CssOnly(CssNumberOf(NumFromInt(IF NumLess(n, PosZero) THEN -2147483647 ELSE 2147483647), unit), i)
       [] CssBases[unit] \notin bases \/ ~CssInBounds(n, g) \/ (g.name = "integer" /\ ~NumIsIntegral(n)) \/ (g.name = "integer" /\ token.value = Absent) -> <<>>
       [] OTHER -> CssOnly(CssNumberOf(IF NumIsZero(n) THEN PosZero ELSE n, unit), i)
CssMatchType(g, ts, i) ==
  LET token == ts[i]
      name == g.name
      Identifier == CssOnly([t |-> "name", v |-> token.v], i)
      isDashed == token.t = "ident" /\ Len(token.v) > 2 /\ token.v[1] = 45 /\ token.v[2] = 45
  IN CASE name = "declaration-value" \/ name = "any-value" -> IF i > Len(ts) THEN <<>> ELSE <<[i |-> Len(ts) + 1, v |-> [k \in 1..(Len(ts) - i + 1) |-> CssRawPart(ts[i + k - 1])]]>>
       [] i > Len(ts) -> IF name \in DOMAIN CssTypes THEN CssMatch(CssTypes[name], ts, i) ELSE <<>>
       [] name = "color" -> CssMatchColor(ts, i)
       [] name \in DOMAIN CssNumericTypes -> CssMatchNumber(g, ts, i)
       [] name = "zero" -> IF token.t = "number" /\ NumIsZero(StrToNum(token.raw)) THEN CssOnly(CssNumberOf(PosZero, <<>>), i) ELSE <<>>
       [] name = "string" -> IF token.t = "string" THEN CssOnly([t |-> "string", v |-> token.v], i) ELSE <<>>
       [] name \in {"url-token", "url()", "url"} ->
            IF token.t = "url" THEN CssOnly([t |-> "url", v |-> token.v], i)
            ELSE IF token.t = "function" /\ WebLower(token.v) = N("url") /\ Len(CssNoSpace(token.args)) = 1 /\ CssIsType(CssNoSpace(token.args), 1, "string")
            THEN CssOnly([t |-> "url", v |-> CssNoSpace(token.args)[1].v], i) ELSE IF name = "url" THEN CssMatch(CssTypes["url"], ts, i) ELSE <<>>
       [] name \in {"custom-ident", "ident", "ident-token"} ->
            IF token.t = "ident" /\ (name # "custom-ident" \/ WebLower(token.v) \notin WebStyleWide \cup {N("default")}) THEN Identifier ELSE <<>>
       [] name \in {"dashed-ident", "custom-property-name"} -> IF isDashed THEN Identifier ELSE <<>>
       [] name = "timeline-range-name" ->
            IF token.t = "ident" /\ WebLower(token.v) \in {N("cover"), N("contain"), N("entry"), N("exit"), N("entry-crossing"), N("exit-crossing"), N("scroll")} THEN CssOnly(CssWord(WebLower(token.v)), i) ELSE <<>>
       [] name \in {"top", "right", "bottom", "left"} -> CssMatchNumber([g EXCEPT !.name = "length"], ts, i) \o (IF CssIsWord(ts, i, N("auto")) THEN CssOnly(CssWord(N("auto")), i) ELSE <<>>)
       [] name = "unicode-range-token" -> CssMatchRange(ts, i)
       [] name \in DOMAIN CssTypes -> CssMatch(CssTypes[name], ts, i)
       [] name \in DOMAIN CssFunctions -> CssMatch(CssFunctions[name], ts, i)
       [] OTHER -> <<>>
\* A range of characters (CSS Syntax §7), which other tokens spell.
CssMatchRange(ts, i) ==
  LET ends == {k \in i..Len(ts) : CssIsChar(ts, k, 44)}
      end == IF ends = {} THEN Len(ts) + 1 ELSE CHOOSE k \in ends : \A other \in ends : k <= other
      Raw(token) == IF token.t \in {"number", "dimension"} /\ (IF token.t \in {"number", "dimension"} THEN token.isSigned /\ token.raw[1] # 45 ELSE FALSE) THEN <<43>> \o CssTokenText(token) ELSE CssTokenText(token)
      text == WebUpper(ConcatMap(SubSeq(ts, i, end - 1), Raw))
      body == SubSeq(text, 3, Len(text))
      sides == WebSplitOn(body, 45)
      IsHex(units) == units # <<>> /\ Len(units) <= 6 /\ Range(units) \subseteq WebHexDigits
      stars == {k \in DOMAIN body : body[k] = 63}
      isWild == stars # {} /\ Len(body) <= 6 /\ \A k \in DOMAIN body : (k \in stars \/ body[k] \in WebHexDigits) /\ (k \in stars /\ k < Len(body) => k + 1 \in stars)
      Of(units) == WebHexValue(units, 1, 0)
      from == IF isWild THEN Of([k \in DOMAIN body |-> IF k \in stars THEN 48 ELSE body[k]]) ELSE Of(sides[1])
      to == IF isWild THEN Of([k \in DOMAIN body |-> IF k \in stars THEN 70 ELSE body[k]]) ELSE Of(sides[Len(sides)])
      Hex(n) == WebUpper(WebHexText(n))
      isWell == Len(text) > 2 /\ text[1] = 85 /\ text[2] = 43 /\ (isWild \/ (Len(sides) <= 2 /\ \A k \in DOMAIN sides : IsHex(sides[k])))
  IN IF ~isWell THEN <<>> ELSE IF from > to \/ to > 1114111 THEN <<>> ELSE <<[i |-> end, v |-> <<[t |-> "raw", v |-> N("U+") \o Hex(from) \o (IF from = to THEN <<>> ELSE <<45>> \o Hex(to))]>>]>>
\* A token kept as it is.
CssRawPart(token) ==
  LET inner == CssNoSpace(token.args) IN
  CASE token.t = "ident" -> [t |-> "name", v |-> token.v]
    [] token.t \in {"function", "block"} -> [t |-> token.t, v |-> token.v, args |-> [k \in DOMAIN inner |-> CssRawPart(inner[k])]]
    [] token.t \in {"number", "percentage", "dimension"} -> CssNumberOf(StrToNum(token.raw), CASE token.t = "percentage" -> <<37>> [] token.t = "dimension" -> WebLower(token.v) [] OTHER -> <<>>)
    [] token.t \in {"hash", "digits"} -> [t |-> "name", v |-> <<35>> \o token.v]
    [] token.t = "at" -> [t |-> "raw", v |-> <<64>> \o CssIdentText(token.v)]
    [] OTHER -> token

\* Math functions (CSS Values §10). A tree's node is [k |-> "num", n, unit], [k |-> "sum" | "product", items],
\* [k |-> "negate" | "invert", item] or [k |-> "call", name, items, way].
CssNum(n, unit) == [k |-> "num", n |-> n, unit |-> unit]
CssConstants == (<<101>> :> StrToNum(N("2.718281828459045"))) @@ (N("pi") :> MatrixPi) @@ (N("infinity") :> PosInf) @@ (N("-infinity") :> NumNeg(PosInf)) @@ (N("nan") :> NaN)
CssMathOf(token, hint) ==
  LET name == WebLower(token.v)
      parts == CssSplit(token.args, 1, 1, <<>>)
      Tree(ts) == LET r == CssSumAt(ts, 1, hint) IN IF ts = <<>> \/ r.v = Absent \/ r.i # Len(ts) + 1 THEN Absent ELSE r.v
      hasWay == name = N("round") /\ CssIsType(parts[1], 1, "ident") /\ WebLower(parts[1][1].v) \in {N("nearest"), N("up"), N("down"), N("to-zero")}
      operands == IF hasWay THEN Tail(parts) ELSE parts
      isNone(i) == name = N("clamp") /\ i \in {1, 3} /\ Len(parts[i]) = 1 /\ CssIsWord(parts[i], 1, N("none"))
      items == [i \in DOMAIN operands |-> IF isNone(i) THEN CssNum(IF i = 1 THEN NumNeg(PosInf) ELSE PosInf, Absent) ELSE Tree(operands[i])]
      count == Len(items)
      most == CASE name \in {N("min"), N("max"), N("hypot")} -> 1000 [] name = N("clamp") -> 3 [] name \in {N("round"), N("mod"), N("rem"), N("atan2"), N("pow"), N("log")} -> 2 [] OTHER -> 1
      least == IF name \in {N("clamp"), N("mod"), N("rem"), N("atan2"), N("pow")} THEN most ELSE 1
  IN IF count < least \/ count > most \/ \E i \in DOMAIN items : items[i] = Absent THEN Absent
     ELSE IF name \in {N("calc"), N("-webkit-calc")} THEN items[1]
     ELSE [k |-> "call", name |-> name, items |-> items, way |-> IF hasWay THEN WebLower(parts[1][1].v) ELSE N("nearest")]
CssValueAt(ts, i, hint) ==
  LET token == ts[i]
      word == WebLower(token.v)
      Got(v) == [i |-> i + 1, v |-> v]
      inner == CssSumAt(CssTrim(token.args), 1, hint)
  IN IF i > Len(ts) THEN Got(Absent) ELSE
     CASE token.t = "number" -> Got(CssNum(StrToNum(token.raw), <<>>))
       [] token.t = "percentage" -> Got(CssNum(StrToNum(token.raw), <<37>>))
       [] token.t = "dimension" -> Got(IF word \in DOMAIN CssBases THEN CssNum(StrToNum(token.raw), word) ELSE Absent)
       [] token.t = "ident" -> Got(IF word \in DOMAIN CssConstants THEN CssNum(CssConstants[word], <<>>) ELSE Absent)
       [] token.t = "block" -> Got(IF token.v = 40 /\ inner.i = Len(CssTrim(token.args)) + 1 THEN inner.v ELSE Absent)
       [] token.t = "function" -> Got(IF word \in CssMathNames THEN CssMathOf(token, hint) ELSE Absent)
       [] OTHER -> Got(Absent)
CssProductAt(ts, i, hint) ==
  LET first == CssValueAt(ts, i, hint) IN IF first.v = Absent THEN first ELSE CssProductFrom(ts, first.i, hint, <<first.v>>)
CssProductFrom(ts, i, hint, items) ==
  LET at == CssPast(ts, i)
      next == CssValueAt(ts, CssPast(ts, at + 1), hint)
  IN IF ~(CssIsChar(ts, at, 42) \/ CssIsChar(ts, at, 47)) THEN [i |-> i, v |-> IF Len(items) = 1 THEN items[1] ELSE [k |-> "product", items |-> items]]
     ELSE IF next.v = Absent THEN next ELSE CssProductFrom(ts, next.i, hint, Append(items, IF ts[at].v = 47 THEN [k |-> "invert", item |-> next.v] ELSE next.v))
CssSumAt(ts, i, hint) == LET first == CssProductAt(ts, i, hint) IN IF first.v = Absent THEN first ELSE CssSumFrom(ts, first.i, hint, <<first.v>>)
CssSumFrom(ts, i, hint, items) ==
  LET next == CssProductAt(ts, i + 3, hint)
      isMore == CssIsType(ts, i, "space") /\ (CssIsChar(ts, i + 1, 43) \/ CssIsChar(ts, i + 1, 45)) /\ CssIsType(ts, i + 2, "space")
  IN IF ~isMore THEN [i |-> i, v |-> IF Len(items) = 1 THEN items[1] ELSE [k |-> "sum", items |-> items]]
     ELSE IF next.v = Absent THEN next ELSE CssSumFrom(ts, next.i, hint, Append(items, IF ts[i + 1].v = 45 THEN [k |-> "negate", item |-> next.v] ELSE next.v))
\* A tree's type: the power of each base type, where a percentage has the type that it's a part of.
CssDimensions == {"length", "angle", "time", "frequency", "resolution", "flex", "percentage"}
CssPower(base, power) == [d \in CssDimensions |-> IF d = base THEN power ELSE 0]
CssPure == CssPower("number", 0)
CssTypeOf(node, hint) ==
  LET types == [i \in DOMAIN node.items |-> CssTypeOf(node.items[i], hint)]
      known == SelectSeq(types, LAMBDA type : type # Empty)
      isSame == (\A i \in DOMAIN types : types[i] # Absent) /\ (\A i \in DOMAIN known : known[i] = known[1])
      inner == CssTypeOf(node.item, hint)
      Only(allowed, result) == IF isSame /\ known # <<>> THEN IF known[1] \in allowed THEN result ELSE Absent ELSE Absent
      isAngular == node.name \in {N("sin"), N("cos"), N("tan")}
  IN CASE node.k = "num" -> IF node.unit = Absent THEN Empty ELSE CssPower(IF node.unit = <<37>> THEN hint ELSE CssBases[node.unit], 1)
       [] node.k = "negate" -> inner
       [] node.k = "invert" -> IF inner = Absent THEN Absent ELSE [d \in CssDimensions |-> 0 - inner[d]]
       [] node.k = "product" -> IF \E i \in DOMAIN types : types[i] = Absent THEN Absent ELSE [d \in CssDimensions |-> WebFold(LAMBDA sum, type : sum + type[d], 0, types)]
       [] node.k = "sum" -> IF isSame THEN known[1] ELSE Absent
       [] isAngular -> Only({CssPure, CssPower("angle", 1)}, CssPure)
       [] node.name \in {N("asin"), N("acos"), N("atan")} -> Only({CssPure}, CssPower("angle", 1))
       [] node.name = N("atan2") -> IF isSame THEN CssPower("angle", 1) ELSE Absent
       [] node.name \in {N("pow"), N("sqrt"), N("log"), N("exp")} -> Only({CssPure}, CssPure)
       [] node.name = N("sign") -> IF isSame THEN CssPure ELSE Absent
       [] node.name = N("round") /\ Len(types) = 1 -> Only({CssPure}, CssPure)
       [] OTHER -> IF isSame THEN known[1] ELSE Absent
CssMathBase(tree, hint) ==
  LET type == CssTypeOf(tree, hint)
      bases == {d \in CssDimensions : type = CssPower(d, 1)}
  IN IF type = Absent THEN Absent ELSE IF type = CssPure THEN "number" ELSE IF bases = {} THEN Absent ELSE CHOOSE base \in bases : TRUE
\* What a unit is of its canonical one, for the units that don't depend on an element.
CssRatio(top, bottom) == NumDiv(NumFromInt(top), NumFromInt(bottom))
CssAbsolute ==
  (N("px") :> <<OneNum, N("px")>>) @@ (N("cm") :> <<NumDiv(NumFromInt(9600), NumFromInt(254)), N("px")>>) @@ (N("mm") :> <<CssRatio(960, 254), N("px")>>) @@ (N("q") :> <<CssRatio(240, 254), N("px")>>)
  @@ (N("in") :> <<NumFromInt(96), N("px")>>) @@ (N("pt") :> <<CssRatio(4, 3), N("px")>>) @@ (N("pc") :> <<NumFromInt(16), N("px")>>) @@ (N("deg") :> <<OneNum, N("deg")>>)
  @@ (N("grad") :> <<CssRatio(9, 10), N("deg")>>) @@ (N("rad") :> <<NumDiv(NumFromInt(180), MatrixPi), N("deg")>>) @@ (N("turn") :> <<NumFromInt(360), N("deg")>>) @@ (N("s") :> <<OneNum, N("s")>>)
  @@ (N("ms") :> <<CssRatio(1, 1000), N("s")>>) @@ (N("hz") :> <<OneNum, N("hz")>>) @@ (N("khz") :> <<NumFromInt(1000), N("hz")>>) @@ (N("dppx") :> <<OneNum, N("dppx")>>) @@ (<<120>> :> <<OneNum, N("dppx")>>)
  @@ (N("dpi") :> <<CssRatio(1, 96), N("dppx")>>) @@ (N("dpcm") :> <<CssRatio(254, 9600), N("dppx")>>)
CssCanonical(units, n, unit) == IF unit \in DOMAIN units THEN CssNum(NumMul(n, units[unit][1]), units[unit][2]) ELSE CssNum(n, unit)
CssIsNum(node) == node.k = "num"
CssIsPure(node) == node.k = "num" /\ node.unit = <<>>
CssSimplified(node, units) ==
  LET items == [i \in DOMAIN node.items |-> CssSimplified(node.items[i], units)]
      item == CssSimplified(node.item, units)
  IN CASE node.k = "num" -> IF node.unit = Absent THEN node ELSE CssCanonical(units, node.n, node.unit)
       [] node.k = "negate" -> CssNegated(item)
       [] node.k = "invert" -> IF CssIsPure(item) THEN CssNum(NumDiv(OneNum, item.n), <<>>) ELSE IF item.k = "invert" THEN item.item ELSE [node EXCEPT !.item = item]
       [] node.k = "sum" -> CssSummed(items)
       [] node.k = "product" -> CssMultiplied(items)
       [] OTHER -> CssCalled([node EXCEPT !.items = items])
CssNegated(node) ==
  CASE node.k = "num" -> [node EXCEPT !.n = NumSub(PosZero, node.n)] [] node.k = "negate" -> node.item
    [] node.k = "sum" -> [node EXCEPT !.items = [i \in DOMAIN node.items |-> CssNegated(node.items[i])]] [] OTHER -> [k |-> "negate", item |-> node]
CssFlat(items, kind) == ConcatMap(items, LAMBDA node : IF node.k = kind THEN node.items ELSE <<node>>)
CssSummed(items) ==
  LET Add(acc, node) ==
        LET same == {i \in DOMAIN acc : acc[i].k = "num" /\ node.k = "num" /\ acc[i].unit = node.unit}
            i == CHOOSE i \in same : TRUE
        IN IF node.k # "num" THEN Append(acc, node) ELSE IF same = {} THEN Append(acc, node) ELSE [acc EXCEPT ![i].n = NumAdd(acc[i].n, node.n)]
      merged == WebFold(Add, <<>>, CssFlat(items, "sum"))
  IN IF Len(merged) = 1 THEN merged[1] ELSE [k |-> "sum", items |-> merged]
CssMultiplied(items) ==
  LET flat == CssFlat(items, "product")
      pure == SelectSeq(flat, CssIsPure)
      others == SelectSeq(flat, LAMBDA node : ~CssIsPure(node))
      factor == WebFold(LAMBDA product, node : NumMul(product, node.n), OneNum, pure)
      all == IF pure = <<>> THEN others ELSE <<CssNum(factor, <<>>)>> \o others
      sum == others[1].items
      Inner(node) == IF node.k = "invert" THEN node.item ELSE node
      isNumeric == \A i \in DOMAIN others : CssIsNum(Inner(others[i]))
      Powers(unit) == WebFold(LAMBDA total, node : IF Inner(node).unit # unit THEN total ELSE IF node.k = "invert" THEN total - 1 ELSE total + 1, 0, others)
      units == {Inner(others[i]).unit : i \in DOMAIN others}
      left == {unit \in units : Powers(unit) # 0}
      value == WebFold(LAMBDA product, node : IF node.k = "invert" THEN NumDiv(product, node.item.n) ELSE NumMul(product, node.n), factor, others)
  IN CASE others = <<>> -> CssNum(factor, <<>>)
       [] Len(others) = 1 /\ others[1].k = "sum" /\ pure # <<>> /\ (\A i \in DOMAIN sum : CssIsNum(sum[i])) ->
            [k |-> "sum", items |-> [i \in DOMAIN sum |-> CssNum(NumMul(sum[i].n, factor), sum[i].unit)]]
       [] isNumeric /\ left = {} -> CssNum(value, <<>>)
       [] isNumeric /\ Cardinality(left) = 1 /\ (\A unit \in left : Powers(unit) = 1) -> CssNum(value, CHOOSE unit \in left : TRUE)
       [] Len(all) = 1 -> all[1]
       [] OTHER -> [k |-> "product", items |-> all]
CssCalled(node) ==
  LET items == node.items
      name == node.name
      n == [i \in DOMAIN items |-> items[i].n]
      units == {items[i].unit : i \in {j \in DOMAIN items : items[j].k # "num" \/ items[j].unit # Absent}}
      isKnown == (\A i \in DOMAIN items : CssIsNum(items[i])) /\ Cardinality(units) = 1
      unit == CHOOSE unit \in units : TRUE
      isResolved == isKnown /\ unit \in {<<>>, N("px"), N("deg"), N("s"), N("hz"), N("dppx")}
      Radians == IF unit = N("deg") THEN MatrixRadians(n[1]) ELSE n[1]
      Degrees(x) == CssNum(NumDiv(NumMul(x, NumFromInt(180)), MatrixPi), N("deg"))
      Pure(x) == CssNum(x, <<>>)
      Same(x) == CssNum(x, unit)
      step == IF Len(n) = 1 THEN OneNum ELSE n[2]
      merged == CssMerged(items, name)
  IN CASE name \in {N("min"), N("max")} -> IF Len(merged) = 1 THEN merged[1] ELSE [node EXCEPT !.items = merged]
       [] ~isResolved -> node
       [] name = N("clamp") -> Same(GeometryMost(n[1], GeometryLeast(n[2], n[3])))
       [] name = N("round") -> Same(CssRounded(n[1], step, node.way))
       [] name = N("mod") -> Same(CssModulo(n[1], n[2], TRUE))
       [] name = N("rem") -> Same(CssModulo(n[1], n[2], FALSE))
       [] name = N("sin") -> Pure(MathSin(Radians)) [] name = N("cos") -> Pure(MathCos(Radians)) [] name = N("tan") -> Pure(CssTangent(n[1], unit))
       [] name = N("asin") -> Degrees(MathAsin(n[1])) [] name = N("acos") -> Degrees(MathAcos(n[1])) [] name = N("atan") -> Degrees(MathAtan(n[1]))
       [] name = N("atan2") -> Degrees(MathAtan2(n[1], n[2]))
       [] name = N("pow") -> Pure(NumExp(n[1], n[2])) [] name = N("sqrt") -> Pure(MathSqrt(n[1])) [] name = N("exp") -> Pure(MathExp(n[1]))
       [] name = N("log") -> Pure(IF Len(n) = 1 THEN MathLogarithm("log", n[1]) ELSE NumDiv(MathLogarithm("log", n[1]), MathLogarithm("log", n[2])))
       [] name = N("hypot") -> Same(MathHypot(n)) [] name = N("abs") -> Same(NumAbs(n[1])) [] OTHER -> Pure(MathSign(n[1]))
CssTangent(n, unit) ==
  LET turn == CssModulo(n, NumFromInt(360), TRUE) IN
  IF unit = N("deg") /\ turn = NumFromInt(90) THEN PosInf ELSE IF unit = N("deg") /\ turn = NumFromInt(270) THEN NumNeg(PosInf) ELSE MathTan(IF unit = N("deg") THEN MatrixRadians(n) ELSE n)
\* The operands of min() or max(), with the ones of a unit made one.
CssMerged(items, name) ==
  LET Add(acc, node) ==
        LET same == {i \in DOMAIN acc : acc[i].k = "num" /\ node.k = "num" /\ acc[i].unit = node.unit}
            i == CHOOSE i \in same : TRUE
        IN IF node.k # "num" \/ node.unit = <<37>> THEN Append(acc, node) ELSE IF same = {} THEN Append(acc, node)
           ELSE [acc EXCEPT ![i].n = IF name = N("min") THEN GeometryLeast(acc[i].n, node.n) ELSE GeometryMost(acc[i].n, node.n)]
  IN WebFold(Add, <<>>, items)
CssRounded(a, b, way) ==
  LET ratio == NumDiv(a, b)
      low == MathFloor(ratio)
      high == MathCeil(ratio)
      sign == IF NumLess(a, PosZero) THEN NumNeg(PosZero) ELSE PosZero
      isInfinite == ~NumIsFinite(b) /\ ~NumIsNaN(b)
      Times(k) == LET product == NumMul(k, NumAbs(b)) IN IF NumIsZero(product) THEN sign ELSE product
      lower == MathFloor(NumDiv(a, NumAbs(b)))
      upper == MathCeil(NumDiv(a, NumAbs(b)))
      isNear == NumLess(NumSub(a, NumMul(lower, NumAbs(b))), NumSub(NumMul(upper, NumAbs(b)), a))
  IN CASE NumIsNaN(a) \/ NumIsNaN(b) \/ NumIsZero(b) \/ (~NumIsFinite(a) /\ isInfinite) -> NaN
       [] ~NumIsFinite(a) -> a
       [] isInfinite -> IF way = N("up") /\ NumLess(PosZero, a) THEN PosInf ELSE IF way = N("down") /\ NumLess(a, PosZero) THEN NumNeg(PosInf) ELSE sign
       [] low = high -> a
       [] way = N("up") -> Times(upper) [] way = N("down") -> Times(lower)
       [] way = N("to-zero") -> Times(IF NumLess(a, PosZero) THEN upper ELSE lower)
       [] OTHER -> Times(IF isNear THEN lower ELSE upper)
CssModulo(a, b, isFloored) ==
  LET rest == NumRem(a, b)
      isAcross == NumLess(a, PosZero) # NumLess(b, PosZero)
  IN CASE NumIsNaN(a) \/ NumIsNaN(b) \/ NumIsZero(b) \/ ~NumIsFinite(a) -> NaN
       [] ~NumIsFinite(b) -> IF isFloored /\ isAcross /\ ~NumIsZero(a) THEN NaN ELSE a
       [] isFloored /\ ~NumIsZero(rest) /\ isAcross -> NumAdd(rest, b)
       [] OTHER -> rest

\* Serializes parts (CSSOM §6.7.2).
CssNumberText(n) ==
  LET million == NumFromInt(1000000)
      rounded == NumDiv(MathRound(NumMul(n, million)), million)
  IN IF ~NumIsFinite(n) \/ NumLess(NumFromInt(1000000000), NumAbs(n)) THEN NumToString(n) ELSE IF NumIsZero(rounded) THEN <<48>> ELSE NumToString(rounded)
CssIdentText(units) == ConcatMap([i \in DOMAIN units |-> i], LAMBDA i : CssIdentUnit(units, i))
CssIdentUnit(units, i) ==
  LET c == units[i]
      isLead == i = 1 \/ (i = 2 /\ units[1] = 45)
      Code == <<92>> \o WebHexText(c) \o <<32>>
  IN CASE c = 0 -> <<65533>> [] c < 32 \/ c = 127 -> Code [] c \in 48..57 /\ isLead -> Code
       [] c = 45 /\ Len(units) = 1 -> <<92, 45>> [] CssIsName(c) \/ c > 127 -> <<c>> [] OTHER -> <<92, c>>
WebHexText(n) == (IF n < 16 THEN <<>> ELSE WebHexText(n \div 16)) \o <<IF n % 16 < 10 THEN 48 + (n % 16) ELSE 87 + (n % 16)>>
CssStringText(units) ==
  <<34>> \o ConcatMap(units, LAMBDA c : CASE c = 0 -> <<65533>> [] c < 32 \/ c = 127 -> <<92>> \o WebHexText(c) \o <<32>> [] c \in {34, 92} -> <<92, c>> [] OTHER -> <<c>>) \o <<34>>
\* A function's arguments without the ones that say what is so without them.
CssShortArgs(name, args) ==
  LET n == Len(args)
      IsWordAt(i, word) == IF i \in 1..n THEN args[i] = CssWord(word) ELSE FALSE
      IsCommaAt(i) == IF i \in 1..n THEN args[i] = CssChar(44) ELSE FALSE
      isEllipse == IsWordAt(1, N("ellipse"))
      shape == IF isEllipse THEN 1 ELSE 0
      far == IF IsWordAt(shape + 1, N("farthest-corner")) THEN shape + 1 ELSE shape
      isCircle == IsWordAt(1, N("circle"))
      isFar == isCircle /\ IsWordAt(2, N("farthest-corner"))
      rest == SubSeq(args, far + 1, n)
      IsMiddle(i) == IF i \in 1..n THEN args[i] = CssWord(N("center")) \/ (IF args[i].t = "number" THEN args[i].unit = <<37>> /\ args[i].n = NumFromInt(50) ELSE FALSE) ELSE FALSE
      isRound == name \in {N("radial-gradient"), N("repeating-radial-gradient"), N("conic-gradient"), N("repeating-conic-gradient")}
      middle == IF isRound THEN {i \in 1..(n - 3) : IsWordAt(i, N("at")) /\ IsMiddle(i + 1) /\ IsMiddle(i + 2) /\ IsCommaAt(i + 3)} ELSE {}
  IN CASE name \in {N("counter"), N("counters")} /\ IsCommaAt(n - 1) /\ args[n].t \in {"word", "name", "raw"} /\ args[n].v = N("decimal") -> SubSeq(args, 1, n - 2)
       [] name \in {N("linear-gradient"), N("repeating-linear-gradient")} /\ IsWordAt(1, N("to")) /\ IsWordAt(2, N("bottom")) /\ IsCommaAt(3) -> SubSeq(args, 4, n)
       [] middle # {} -> LET i == CHOOSE i \in middle : TRUE IN CssShortArgs(name, SubSeq(args, IF i = 1 THEN 5 ELSE 1, IF i = 1 THEN n ELSE i - 1) \o SubSeq(args, IF i = 1 THEN n + 1 ELSE i + 3, n))
       [] name \in {N("radial-gradient"), N("repeating-radial-gradient")} ->
            IF isFar THEN <<args[1]>> \o SubSeq(args, 3, n) ELSE IF far = 0 THEN args ELSE IF rest # <<>> /\ rest[1] = CssChar(44) THEN Tail(rest) ELSE rest
       [] OTHER -> args
CssPartText(part) ==
  CASE part.t \in {"word", "raw"} -> part.v
    [] part.t = "name" -> IF part.v # <<>> /\ part.v[1] = 35 THEN part.v ELSE CssIdentText(part.v)
    [] part.t = "string" -> CssStringText(part.v)
    [] part.t = "url" -> N("url(") \o CssStringText(part.v) \o N(")")
    [] part.t = "char" -> <<part.v>>
    [] part.t = "number" -> CssNumberText(part.n) \o part.unit
    [] part.t = "color" -> CssColorText(part.color)
    [] part.t = "math" -> CssMathText(part.tree, part.base)
    [] part.t = "block" -> <<part.v>> \o CssText(part.args) \o <<CssClosers[part.v]>>
    [] part.t = "space" -> <<>>
    [] OTHER -> CssIdentText(part.v) \o <<40>> \o CssText(CssShortArgs(WebLower(part.v), part.args)) \o <<41>>
CssText(parts) ==
  ConcatMap([i \in DOMAIN parts |-> i], LAMBDA i : (IF i = 1 \/ (parts[i].t = "char" /\ parts[i].v = 44) THEN <<>> ELSE <<32>>) \o CssPartText(parts[i]))
CssUnitOf(base) ==
  CASE base = "length" -> N("px") [] base = "angle" -> N("deg") [] base = "time" -> <<115>> [] base = "frequency" -> N("hz") [] base = "resolution" -> N("dppx") [] base = "percentage" -> <<37>> [] OTHER -> <<>>
CssNumText(node) ==
  LET word == IF NumIsNaN(node.n) THEN N("NaN") ELSE IF NumLess(node.n, PosZero) THEN N("-infinity") ELSE N("infinity") IN
  IF NumIsFinite(node.n) THEN CssNumberText(node.n) \o node.unit ELSE IF node.unit = Absent THEN N("none") ELSE IF node.unit = <<>> THEN word ELSE word \o N(" * 1") \o node.unit
CssIsUnitBefore(a, b) ==
  LET rank == [node \in {a, b} |-> IF node.k # "num" THEN 3 ELSE IF node.unit = <<>> THEN 0 ELSE IF node.unit = <<37>> THEN 1 ELSE 2] IN
  rank[a] < rank[b] \/ (rank[a] = 2 /\ rank[b] = 2 /\ LexLess(a.unit, b.unit))
CssSorted(items) ==
  WebFold(LAMBDA acc, node : LET after == {i \in DOMAIN acc : CssIsUnitBefore(node, acc[i])}
                                 at == IF after = {} THEN Len(acc) + 1 ELSE CHOOSE i \in after : \A j \in after : i <= j
                             IN SubSeq(acc, 1, at - 1) \o <<node>> \o SubSeq(acc, at, Len(acc)), <<>>, items)
CssTreeText(node) ==
  LET items == CssSorted(node.items)
      Added(item) ==
        IF item.k = "negate" THEN N(" - ") \o CssTreeText(item.item)
        ELSE IF item.k = "num" /\ NumLess(item.n, PosZero) THEN N(" - ") \o CssNumText(CssNegated(item)) ELSE N(" + ") \o CssTreeText(item)
      Multiplied(item) == IF item.k = "invert" THEN N(" / ") \o CssTreeText(item.item) ELSE N(" * ") \o CssTreeText(item)
  IN CASE node.k = "num" -> CssNumText(node)
       [] node.k = "negate" -> N("(-1 * ") \o CssTreeText(node.item) \o <<41>>
       [] node.k = "invert" -> N("(1 / ") \o CssTreeText(node.item) \o <<41>>
       [] node.k = "sum" -> <<40>> \o CssTreeText(items[1]) \o ConcatMap(Tail(items), Added) \o <<41>>
       [] node.k = "product" -> <<40>> \o CssTreeText(items[1]) \o ConcatMap(Tail(items), Multiplied) \o <<41>>
       [] OTHER -> CssCallText(node)
CssBare(text) == IF text # <<>> /\ text[1] = 40 /\ text[Len(text)] = 41 THEN SubSeq(text, 2, Len(text) - 1) ELSE text
CssCallText(node) ==
  LET way == IF node.name = N("round") /\ node.way # N("nearest") THEN node.way \o N(", ") ELSE <<>>
      texts == [i \in DOMAIN node.items |-> CssBare(CssTreeText(node.items[i]))]
  IN node.name \o <<40>> \o way \o SvgJoin(texts, N(", ")) \o <<41>>
CssMathText(tree, base) == IF tree.k = "call" THEN CssCallText(tree) ELSE N("calc(") \o CssBare(CssTreeText(tree)) \o <<41>>

\* Colors (CSS Color 4): [space, c, alpha], whose channels are numbers, or Absent for none. The space rgb is
\* the legacy one, with channels up to 255.
CssColorOf(space, c, alpha) == [space |-> space, c |-> c, alpha |-> alpha]
CssLegacyNames == {N("rgb"), N("rgba"), N("hsl"), N("hsla")}
CssColorNames == CssLegacyNames \cup {N("hwb"), N("lab"), N("lch"), N("oklab"), N("oklch"), N("color")}
CssColorSpaces ==
  {N("srgb"), N("srgb-linear"), N("display-p3"), N("display-p3-linear"), N("a98-rgb"), N("prophoto-rgb"), N("rec2020"), N("xyz"), N("xyz-d50"), N("xyz-d65")}
CssClamp(n, least, most) == IF NumIsNaN(n) THEN PosZero ELSE MathMin2(NumFromInt(most), MathMax2(NumFromInt(least), n))
CssMatchColor(ts, i) ==
  LET token == ts[i]
      word == WebLower(token.v)
      hex == WebStyleHex(token.v)
      color == CssColorFunction(word, CssNoSpace(token.args))
  IN CASE token.t = "ident" -> IF word \in CssTypes["color-word"].words THEN CssOnly(CssWord(word), i) ELSE <<>>
       [] token.t \in {"hash", "digits"} -> IF hex = Absent THEN <<>> ELSE CssOnly([t |-> "color", color |-> hex], i)
       [] token.t # "function" -> <<>>
       [] word \in CssColorNames /\ ~CssIsWord(CssNoSpace(token.args), 1, N("from")) -> IF color = Absent THEN <<>> ELSE CssOnly([t |-> "color", color |-> color], i)
       [] OTHER -> CssMatch(CssTypes["color"], ts, i)
WebStyleHex(digits) ==
  LET HexPair(i) == IF Len(digits) < 6 THEN 17 * WebHexValue(<<digits[i]>>, 1, 0) ELSE WebHexValue(SubSeq(digits, 2 * i - 1, 2 * i), 1, 0)
  IN IF Len(digits) \notin {3, 4, 6, 8} \/ \E i \in DOMAIN digits : digits[i] \notin WebHexDigits THEN Absent
     ELSE CssColorOf(N("rgb"), [i \in 1..3 |-> NumFromInt(HexPair(i))], IF Len(digits) \in {4, 8} THEN StrToNum(WebAlphaText(HexPair(4))) ELSE OneNum)
\* A channel as [n, unit], Absent for none, or Empty where it's invalid.
CssChannel(token) ==
  LET list == CssMatchNumber([name |-> "number", least |-> Absent, most |-> Absent], <<token>>, 1) \o CssMatchNumber([name |-> "angle-percentage", least |-> Absent, most |-> Absent], <<token>>, 1)
      part == list[1].v[1]
  IN IF CssIsWord(<<token>>, 1, N("none")) THEN Absent ELSE IF list = <<>> THEN Empty ELSE IF part.t = "math" THEN IF part.tree.k = "num" THEN [n |-> part.tree.n, unit |-> part.tree.unit] ELSE Empty ELSE [n |-> part.n, unit |-> part.unit]
CssColorFunction(name, given) ==
  LET isSpace == name = N("color")
      ts == IF isSpace THEN Tail(given) ELSE given
      isLegacy == CssIsChar(ts, 2, 44)
      count == IF isLegacy THEN (Len(ts) + 1) \div 2 ELSE IF Len(ts) = 5 THEN 4 ELSE 3
      Place(i) == IF isLegacy THEN 2 * i - 1 ELSE IF i = 4 THEN 5 ELSE i
      isShaped == /\ Len(ts) = Place(count) /\ count \in {3, 4}
                  /\ IF isLegacy THEN name \in CssLegacyNames /\ \A i \in 1..(count - 1) : CssIsChar(ts, 2 * i, 44) ELSE count = 3 \/ CssIsChar(ts, 4, 47)
      raw == [i \in 1..count |-> CssChannel(ts[Place(i)])]
      c == [i \in 1..3 |-> raw[i]]
      isHue(i) == (name \in {N("hsl"), N("hsla"), N("hwb")} /\ i = 1) \/ (name \in {N("lch"), N("oklch")} /\ i = 3)
      IsFit(i) == raw[i] # Empty /\ (raw[i] = Absent \/ raw[i].unit \in (IF isHue(i) THEN {<<>>, N("deg"), N("grad"), N("rad"), N("turn")} ELSE {<<>>, <<37>>}))
      isRgb == name \in {N("rgb"), N("rgba")}
      isEven == ~isLegacy \/ ((\A i \in DOMAIN raw : raw[i] # Absent) /\ IF isRgb THEN raw[1].unit = raw[2].unit /\ raw[2].unit = raw[3].unit ELSE raw[2].unit = <<37>> /\ raw[3].unit = <<37>>)
      \* A percentage is of the channel's whole.
      Of(i, whole) == IF c[i] = Absent THEN Absent ELSE IF c[i].unit = <<37>> THEN NumDiv(NumMul(c[i].n, whole), NumFromInt(100)) ELSE c[i].n
      Zero(n) == IF n = Absent THEN PosZero ELSE n
      hue(i) == IF c[i] = Absent THEN Absent ELSE CssModulo(CssCanonical(CssAbsolute, c[i].n, c[i].unit).n, NumFromInt(360), TRUE)
      Bounded(n, least, most) == IF n = Absent THEN Absent ELSE MathMax2(least, MathMin2(most, n))
      hundred == NumFromInt(100)
      alpha == IF count < 4 THEN OneNum ELSE IF raw[4] = Absent THEN Absent ELSE CssClamp(IF raw[4].unit = <<37>> THEN NumDiv(raw[4].n, hundred) ELSE raw[4].n, 0, 1)
      Tenth(text) == StrToNum(text)
      space == WebLower(given[1].v)
      Share(i) == NumDiv(CssClamp(Zero(Of(i, hundred)), 0, 100), hundred)
      Eights(share) == [i \in 1..3 |-> NumMul(share[i], NumFromInt(255))]
      top == NumFromInt(1000000000)
      low == NumNeg(top)
  IN IF ~isShaped \/ (isSpace /\ (~CssIsType(given, 1, "ident") \/ space \notin CssColorSpaces)) THEN Absent
     ELSE IF ~isEven \/ \E i \in 1..count : ~IsFit(i) THEN Absent
     ELSE CASE isRgb -> CssColorOf(N("rgb"), [i \in 1..3 |-> CssClamp(Zero(Of(i, NumFromInt(255))), 0, 255)], Zero(alpha))
            [] name \in {N("hsl"), N("hsla")} -> CssColorOf(N("rgb"), Eights(CssHslToRgb(Zero(hue(1)), Share(2), Share(3))), Zero(alpha))
            [] name = N("hwb") -> CssColorOf(N("rgb"), Eights(CssHwbToRgb(Zero(hue(1)), Share(2), Share(3))), Zero(alpha))
            [] name = N("lab") -> CssColorOf(N("lab"), <<Bounded(Of(1, hundred), PosZero, hundred), Of(2, NumFromInt(125)), Of(3, NumFromInt(125))>>, alpha)
            [] name = N("lch") -> CssColorOf(N("lch"), <<Bounded(Of(1, hundred), PosZero, hundred), Bounded(Of(2, NumFromInt(150)), PosZero, top), hue(3)>>, alpha)
            [] name = N("oklab") -> CssColorOf(N("oklab"), <<Bounded(Of(1, OneNum), PosZero, OneNum), Of(2, Tenth(N("0.4"))), Of(3, Tenth(N("0.4")))>>, alpha)
            [] name = N("oklch") -> CssColorOf(N("oklch"), <<Bounded(Of(1, OneNum), PosZero, OneNum), Bounded(Of(2, Tenth(N("0.4"))), PosZero, top), hue(3)>>, alpha)
            [] OTHER -> CssColorOf(IF space = N("xyz") THEN N("xyz-d65") ELSE space, [i \in 1..3 |-> Of(i, OneNum)], alpha)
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
\* An alpha of a byte as two decimals where they give the byte back, and else as three.
WebAlphaText(byte) ==
  LET two == (byte * 200 + 255) \div 510
      three == (byte * 2000 + 255) \div 510
      Decimal(n, size) == LET digits == NumToString(NumFromInt(n)) IN NumToString(StrToNum(N("0.") \o [i \in 1..(size - Len(digits)) |-> 48] \o digits))
  IN IF byte = 255 THEN <<49>> ELSE IF (two * 510 + 100) \div 200 = byte THEN Decimal(two, 2) ELSE Decimal(three, 3)
CssColorText(color) ==
  LET Channel(i) == IF color.c[i] = Absent THEN N("none") ELSE IF color.space = N("rgb") THEN NumToString(MathRound(color.c[i])) ELSE CssNumberText(color.c[i])
      isPlain == color.alpha = OneNum
      alpha == IF color.alpha = Absent THEN N("none") ELSE CssNumberText(color.alpha)
      plain == Channel(1) \o <<32>> \o Channel(2) \o <<32>> \o Channel(3) \o (IF isPlain THEN <<>> ELSE N(" / ") \o alpha)
  IN CASE color.space = N("rgb") -> (IF isPlain THEN N("rgb(") ELSE N("rgba(")) \o Channel(1) \o N(", ") \o Channel(2) \o N(", ") \o Channel(3) \o (IF isPlain THEN <<>> ELSE N(", ") \o alpha) \o <<41>>
       [] color.space \in {N("lab"), N("lch"), N("oklab"), N("oklch")} -> color.space \o <<40>> \o plain \o <<41>>
       [] OTHER -> N("color(") \o color.space \o <<32>> \o plain \o <<41>>
