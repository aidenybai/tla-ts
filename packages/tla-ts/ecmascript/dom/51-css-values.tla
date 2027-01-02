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
\* An option of an image set, whose string is an address and whose resolution is 1x unless it's told (https://drafts.csswg.org/css-images-4/#image-set-notation).
CssSetOption(option) ==
  LET image == IF option[1].t = "string" THEN [t |-> "url", v |-> option[1].v] ELSE option[1]
  IN <<image>> \o (IF \E k \in 2..Len(option) : option[k].t \in {"number", "math"} THEN <<>> ELSE <<CssNumberOf(OneNum, N("x"))>>) \o Tail(option)
CssMatch(g, ts, i) ==
  CASE g.k = "words" -> IF CssIsType(ts, i, "ident") /\ WebLower(ts[i].v) \in g.words THEN CssOnly(CssWord(WebLower(ts[i].v)), i) ELSE <<>>
    [] g.k = "char" -> IF CssIsChar(ts, i, g.v) THEN CssOnly(CssChar(g.v), i) ELSE <<>>
    [] g.k = "property" -> LET syntax == WebStyles[g.name].syntax IN IF syntax = Absent THEN <<>> ELSE CssMatch(syntax, ts, i)
    [] g.k = "keyword" -> IF CssIsType(ts, i, "ident") /\ ts[i].v = g.v THEN CssOnly([t |-> "name", v |-> g.v], i) ELSE <<>>
    [] g.k = "type" -> CssMatchType(g, ts, i)
    [] g.k = "function" ->
         LET token == ts[i]
             isCall == IF i > Len(ts) THEN FALSE ELSE IF g.name = <<>> THEN token.t = "block" /\ token.v = 40 ELSE token.t = "function" /\ (WebLower(token.v) = g.name \/ (g.name = N("image-set") /\ WebLower(token.v) = N("-webkit-image-set")))
             args == CssAll(g.item, CssNoSpace(token.args))
             told == IF g.name # N("image-set") \/ args = Absent THEN args ELSE CssEachLayer(args, CssSetOption)
         IN IF ~isCall THEN <<>> ELSE IF args = Absent THEN <<>> ELSE CssOnly([t |-> "function", v |-> g.shown, args |-> told], i)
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
  IN IF k > Len(items) THEN <<[i |-> i, v |-> <<>>]>> ELSE IF isComma /\ (isEmpty \/ list = <<>>) THEN skipped ELSE CssFirstEnds(ConcatMap(list, Onward))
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
  @@ [unit \in {N("hz"), N("khz")} |-> "frequency"] @@ [unit \in {N("dpi"), N("dpcm"), N("dppx"), <<120>>} |-> "resolution"] @@ (N("fr") :> "flex") @@ (CssSizeUnit :> "length") @@ (<<>> :> "number") @@ (<<37>> :> "percentage") @@ (CssShareUnit :> "percentage")
CssNumericTypes ==
  [length |-> {"length"}, percentage |-> {"percentage"}, number |-> {"number"}, integer |-> {"number"}, angle |-> {"angle"}, time |-> {"time"}, frequency |-> {"frequency"},
   resolution |-> {"resolution"}, flex |-> {"flex"}] @@ ("length-percentage" :> {"length", "percentage"}) @@ ("angle-percentage" :> {"angle", "percentage"}) @@ ("number-token" :> {"number"})
CssMathNames ==
  {N("calc"), N("min"), N("max"), N("clamp"), N("round"), N("mod"), N("rem"), N("sin"), N("cos"), N("tan"), N("asin"), N("acos"), N("atan"), N("atan2"), N("pow"), N("sqrt"),
   N("hypot"), N("log"), N("exp"), N("abs"), N("sign"), N("progress"), N("random"), N("-webkit-calc"), N("sibling-index"), N("sibling-count"), N("calc-mix")}
CssAnchorCalls == {N("anchor"), N("anchor-size")}
CssAnchorKey == CssChannelKey(N("anchor"))
CssInBounds(n, g) ==
  (g.name # "resolution" \/ ~NumLess(n, PosZero)) /\ (g.least = Absent \/ ~NumLess(n, CssBoundOf(g.least))) /\ (g.most = Absent \/ ~NumLess(CssBoundOf(g.most), n))
CssBoundOf(text) == LET token == CssTokensOf(text)[1] IN IF "raw" \in DOMAIN token THEN StrToNum(token.raw) ELSE StrToNum(text)
CssMatchNumber(g, ts, i) ==
  LET token == ts[i]
      bases == CssNumericTypes[g.name]
      unit == CASE token.t = "dimension" -> WebLower(token.v) [] token.t = "percentage" -> <<37>> [] OTHER -> <<>>
      n == StrToNum(token.raw)
      hint == IF Cardinality(bases) = 2 THEN CHOOSE base \in bases : base # "percentage" ELSE "percentage"
      tree == CssMathOf(token, hint)
      base == IF tree = Absent THEN Absent ELSE CssMathBase(tree, hint)
      plain == CssSimplified(tree, (<<37>> :> <<OneNum, <<>>>>) @@ CssAbsolute)
      simple == IF bases = {"percentage"} /\ plain.k = "num" THEN CssNum(plain.n, <<37>>) ELSE CssSimplified(tree, CssAbsolute)
  IN CASE token.t = "function" /\ WebLower(token.v) \in CssMathNames \cup CssAnchorCalls ->
            IF base = Absent THEN <<>> ELSE IF base \in bases /\ (<<37>> \in CssTreeUnits(tree) => g.name # "integer" /\ bases \in {{"number"}, {"percentage"}, {base, "percentage"}, {hint, "percentage"}}) THEN CssOnly([t |-> "math", tree |-> simple, base |-> hint, isWhole |-> g.name = "integer", least |-> g.least, most |-> g.most], i) ELSE <<>>
       [] token.t \notin {"number", "dimension", "percentage"} -> <<>>
       [] unit \notin DOMAIN CssBases -> <<>>
       [] unit = <<>> /\ "length" \in bases /\ NumIsZero(n) -> CssOnly(CssNumberOf(PosZero, N("px")), i)
       [] g.name = "integer" /\ unit = <<>> /\ token.value # Absent /\ CssInBounds(n, g) /\ NumLess(NumFromInt(2147483647), NumAbs(n)) -> CssOnly(CssNumberOf(NumFromInt(IF NumLess(n, PosZero) THEN -2147483647 - 1 ELSE 2147483647), unit), i)
       [] CssBases[unit] \notin bases \/ ~CssInBounds(n, g) \/ (g.name = "integer" /\ ~NumIsIntegral(n)) \/ (g.name = "integer" /\ token.value = Absent) -> <<>>
       [] OTHER -> CssOnly(CssNumberOf(IF NumIsZero(n) THEN PosZero ELSE n, unit), i)
CssMatchType(g, ts, i) ==
  LET token == ts[i]
      name == g.name
      Identifier == CssOnly([t |-> "name", v |-> token.v], i)
      isDashed == token.t = "ident" /\ Len(token.v) >= (IF name = "dashed-ident" THEN 2 ELSE 3) /\ token.v[1] = 45 /\ token.v[2] = 45
  IN CASE name = "declaration-value" \/ name = "any-value" -> IF i > Len(ts) THEN <<>> ELSE <<[i |-> Len(ts) + 1, v |-> [k \in 1..(Len(ts) - i + 1) |-> CssRawPart(ts[i + k - 1])]]>>
       [] i > Len(ts) -> IF name \in DOMAIN CssTypes THEN CssMatch(CssTypes[name], ts, i) ELSE <<>>
       [] name = "color" -> CssMatchColor(ts, i)
       [] name \in DOMAIN CssNumericTypes -> CssMatchNumber(g, ts, i)
       [] name = "calc-size()" -> CssMatchSize(ts, i)
       [] name = "zero" -> IF token.t = "number" /\ NumIsZero(StrToNum(token.raw)) THEN CssOnly(CssNumberOf(PosZero, <<>>), i) ELSE <<>>
       [] name = "string" -> IF token.t = "string" THEN CssOnly([t |-> "string", v |-> token.v], i) ELSE <<>>
       [] name \in {"url-token", "url()", "url"} ->
            LET part == CssUrlPart(token) IN IF part # Absent THEN CssOnly(part, i) ELSE IF name = "url" THEN CssMatch(CssTypes["url"], ts, i) ELSE <<>>
       [] name \in {"counter-name", "counter-style-name"} ->
            LET word == WebLower(token.v) IN
            IF token.t # "ident" THEN <<>> ELSE IF word \in WebStyleWide \cup {N("default"), N("none")} THEN <<>> ELSE IF name = "counter-style-name" /\ word \in CssCounterStyleNames THEN CssOnly([t |-> "name", v |-> word], i) ELSE Identifier
       [] name \in {"custom-ident", "ident", "ident-token"} ->
            IF token.t = "ident" /\ (name # "custom-ident" \/ WebLower(token.v) \notin WebStyleWide \cup {N("default")}) THEN Identifier ELSE <<>>
       [] name \in DOMAIN CssIdentTypes -> IF token.t = "ident" /\ (IF token.t = "ident" THEN WebLower(token.v) \notin WebStyleWide \cup {N("default")} \cup CssIdentTypes[name] ELSE FALSE) THEN Identifier ELSE <<>>
       [] name = "local-name" ->
            \* Words that mean something else alone are names beside others.
            LET ends == {k \in i..Len(ts) : \A j \in i..k : ts[j].t = "ident"}
                end == CHOOSE k \in ends : k + 1 \notin ends
                words == SvgJoin([k \in 1..(end - i + 1) |-> <<[t |-> "name", v |-> ts[i + k - 1].v]>>], <<>>)
            IN IF ends = {} THEN <<>> ELSE IF end = i /\ WebLower(token.v) \in WebStyleWide \cup {N("default")} THEN <<>> ELSE <<[i |-> end + 1, v |-> words]>>
       [] name = "line-names" ->
            LET names == CssNoSpace(token.args)
                isNamed == \A k \in DOMAIN names : names[k].t = "ident" /\ (IF names[k].t = "ident" THEN WebLower(names[k].v) \notin WebStyleWide \cup {N("default"), N("span"), N("auto")} ELSE FALSE)
            IN IF token.t = "block" /\ token.v = 91 THEN IF isNamed THEN CssOnly([t |-> "block", v |-> 91, args |-> [k \in DOMAIN names |-> [t |-> "name", v |-> names[k].v]]], i) ELSE <<>> ELSE <<>>
       [] name \in {"dashed-ident", "custom-property-name"} -> IF isDashed THEN Identifier ELSE <<>>
       [] name = "timeline-range-name" ->
            IF token.t = "ident" /\ WebLower(token.v) \in TimelineNames THEN CssOnly(CssWord(WebLower(token.v)), i) ELSE <<>>
       [] name \in {"top", "right", "bottom", "left"} -> CssMatchNumber([g EXCEPT !.name = "length"], ts, i) \o (IF CssIsWord(ts, i, N("auto")) THEN CssOnly(CssWord(N("auto")), i) ELSE <<>>)
       [] name = "link-parameter" ->
            LET param == IF token.t = "function" /\ WebLower(token.v) = N("param") THEN CssParamRead(token.args) ELSE Absent
            IN IF param = Absent THEN <<>> ELSE CssOnly([t |-> "raw", v |-> N("param(") \o CssParamText(param) \o <<41>>], i)
       [] name = "try-tactic" -> CssMatchTactics(ts, i, {})
       [] name = "unicode-range-token" -> CssMatchRange(ts, i)
       [] name \in DOMAIN CssTypes -> CssMatch(CssTypes[name], ts, i)
       [] name \in DOMAIN CssFunctions -> CssMatch(CssFunctions[name], ts, i)
       [] OTHER -> <<>>
\* Tactics keep their order (CSS Anchor Positioning §4.3).
CssMatchTactics(ts, i, seen) ==
  LET word == IF CssIsType(ts, i, "ident") THEN WebLower(ts[i].v) ELSE <<>>
      rest == CssMatchTactics(ts, i + 1, seen \cup {word})
  IN IF word \in {N("flip-block"), N("flip-inline"), N("flip-start"), N("flip-x"), N("flip-y")} \ seen THEN [k \in DOMAIN rest |-> [rest[k] EXCEPT !.v = <<CssWord(word)>> \o @]] \o <<[i |-> i + 1, v |-> <<CssWord(word)>>]>> ELSE <<>>
\* A range of characters (CSS Syntax §7), which other tokens spell.
CssMatchRange(ts, i) ==
  LET ends == {k \in i..Len(ts) : CssIsChar(ts, k, 44)}
      end == IF ends = {} THEN Len(ts) + 1 ELSE CHOOSE k \in ends : \A other \in ends : k <= other
      text == WebUpper(ConcatMap(SubSeq(ts, i, end - 1), CssTokenText))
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
\* [k |-> "negate" | "invert", item], [k |-> "call", name, items, way] or [k |-> "part", part], whose length an anchor gives.
CssNum(n, unit) == [k |-> "num", n |-> n, unit |-> unit]
CssConstants == (<<101>> :> StrToNum(N("2.718281828459045"))) @@ (N("pi") :> MatrixPi) @@ (N("infinity") :> PosInf) @@ (N("-infinity") :> NumNeg(PosInf)) @@ (N("nan") :> NaN)
\* Random functions (CSS Values 5 §8). A key is the text of what a value is shared by, and the number that comes
\* instead of one, or Absent where the tokens aren't a key.
CssKey(ts) ==
  LET words == [i \in DOMAIN ts |-> IF ts[i].t = "ident" THEN IF CssIsWord(ts, i, N("element-scoped")) THEN 2 ELSE IF FetchStarts(ts[i].v, N("--")) THEN 1 ELSE IF FetchStarts(ts[i].v, N("ua-")) THEN 3 ELSE 0 ELSE 0]
      kinds == SortNumbers(Range(words))
      Of(kind) == LET token == ts[CHOOSE i \in DOMAIN words : words[i] = kind] IN IF kind = 2 THEN N("element-scoped") ELSE CssIdentText(token.v)
      isShare == IF ts[2].t # "number" THEN FALSE ELSE LET share == StrToNum(ts[2].raw) IN ~NumLess(share, PosZero) /\ ~NumLess(OneNum, share)
      isMath == ts[2].t = "function"
  IN CASE Len(ts) = 2 /\ CssIsWord(ts, 1, N("fixed")) -> IF isShare \/ isMath THEN [way |-> IF isMath THEN N("fixed calc") ELSE N("fixed"), fixed |-> ts[2]] ELSE Absent
       [] ts = <<>> \/ 0 \in Range(words) \/ Len(kinds) # Len(ts) -> Absent
       [] OTHER -> [way |-> SvgJoin([i \in DOMAIN kinds |-> Of(kinds[i])], <<32>>), fixed |-> Absent]
\* The arguments of the nth random function of a value, where the words for a property's scope are names (§8.3.1).
CssKeyArgs(args, label, n, isItem) ==
  LET commas == {i \in DOMAIN args : CssIsChar(args, i, 44)}
      comma == IF commas = {} THEN Len(args) + 1 ELSE CHOOSE i \in commas : \A j \in commas : i <= j
      head == CssNoSpace(IF isItem THEN CssUnbraced(CssTrim(SubSeq(args, 1, comma - 1))) ELSE SubSeq(args, 1, comma - 1))
      Ident(units) == [t |-> "ident", v |-> units]
      own == Ident(label \o <<45>> \o IntUnits(n))
      auto == <<Ident(N("element-scoped")), own>>
      isKey == isItem \/ (IF head = <<>> THEN FALSE ELSE head[1].t = "ident" /\ (WebLower(head[1].v) \in {N("auto"), N("fixed"), N("element-scoped"), N("property-scoped"), N("property-index-scoped")} \/ FetchStarts(head[1].v, N("--")) \/ FetchStarts(head[1].v, N("ua-"))))
      named == [i \in DOMAIN head |-> IF CssIsWord(head, i, N("property-scoped")) THEN Ident(label) ELSE IF CssIsWord(head, i, N("property-index-scoped")) THEN own ELSE head[i]] \o <<>>
      key == IF ~isKey \/ (Len(head) = 1 /\ CssIsWord(head, 1, N("auto"))) THEN auto ELSE named
      Spaced == ConcatMap([i \in DOMAIN key |-> i], LAMBDA i : IF i = 1 THEN <<key[i]>> ELSE <<[t |-> "space", raw |-> <<32>>], key[i]>>)
  IN IF isKey THEN Spaced \o SubSeq(args, comma, Len(args)) ELSE Spaced \o <<[t |-> "char", v |-> 44]>> \o args
CssHasCall(ts, names) == \E i \in DOMAIN ts : ts[i].t \in {"function", "block"} /\ ((IF ts[i].t = "function" THEN WebLower(ts[i].v) \in names ELSE FALSE) \/ CssHasCall(ts[i].args, names))
CssHasRandom(ts) == CssHasCall(ts, {N("random"), N("random-item")})
\* Tokens whose random functions have their names. Those that a substitution draws are counted apart from the rest.
\* Functions whose values are an element's, which nothing outside a style rule has.
CssHasElementCall(ts) == CssHasCall(ts, {N("random"), N("random-item"), N("sibling-index"), N("sibling-count")})
CssKeyed(name, ts) == IF CssHasRandom(ts) THEN CssKeyedAt(ts, N("ua-") \o name, 0, TRUE, <<>>).ts ELSE ts
CssKeyedEarly(name, given, count, isAll) ==
  LET ts == IF CssCallsIn(given) = 0 THEN given ELSE CssNumbered(given, 0) IN
  IF CssHasCall(ts, {N("random"), N("random-item"), N("attr")}) THEN CssKeyedAt(ts, N("ua-early-") \o name, count, isAll, <<>>).ts ELSE ts
\* The calls of custom functions, each with its place among them.
CssCallsIn(ts) == WebFold(LAMBDA acc, token : acc + (IF token.t \in {"function", "block"} THEN (IF CssIsCall(token) THEN 1 ELSE 0) + CssCallsIn(token.args) ELSE 0), 0, ts)
CssNumbered(ts, before) ==
  LET Add(acc, token) ==
        LET own == IF CssIsCall(token) THEN 1 ELSE 0 IN
        IF token.t \notin {"function", "block"} THEN [acc EXCEPT !.ts = Append(@, token)]
        ELSE [ts |-> Append(acc.ts, [token EXCEPT !.args = CssNumbered(@, acc.n + own)] @@ (IF own = 1 THEN [call |-> acc.n + 1] ELSE <<>>)), n |-> acc.n + own + CssCallsIn(token.args)]
  IN WebFold(Add, [ts |-> <<>>, n |-> before], ts).ts
CssKeyedAt(ts, label, count, isDue, within) ==
  LET Add(acc, token) ==
        LET name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
            isItem == name = N("random-item")
            isDrawn == isItem \/ (name = N("random") /\ acc.isOn)
            \* An attribute counts as one random function, since only its element knows how many it has.
            nth == IF isDrawn \/ name = N("attr") THEN acc.n + 1 ELSE acc.n
            inner == CssKeyedAt(IF isDrawn THEN CssKeyArgs(token.args, label, nth, isItem) ELSE token.args, label, nth, acc.isOn, name)
            made == [token EXCEPT !.args = inner.ts]
            isNow == IF token.t # "char" THEN acc.isOn ELSE CASE within = N("if") /\ token.v = 58 -> isDue [] within = N("if") /\ token.v = 59 -> TRUE [] within = N("random-item") /\ token.v = 44 -> isDue [] OTHER -> acc.isOn
        IN IF token.t \notin {"function", "block"} THEN [ts |-> Append(acc.ts, token), n |-> acc.n, isOn |-> isNow]
           ELSE [ts |-> Append(acc.ts, IF isItem \/ name = N("attr") THEN [nth |-> nth] @@ made ELSE made), n |-> inner.n, isOn |-> isNow]
  IN WebFold(Add, [ts |-> <<>>, n |-> count, isOn |-> isDue \/ within \in {N("if"), N("ident"), N("random-item")}], ts)
\* The base value for a key, which is always the same for the same key, document and, where it says so, element.
CssDraw(way, seed) ==
  LET bytes == DigestOf("SHA-1", WebUtf8Encode(seed.doc \o (IF N("element-scoped") \in Range(WebSplit(way, 1, 1, <<>>)) THEN seed.own ELSE <<>>) \o <<32>> \o way))
      million == NumFromInt(1000000)
  IN NumDiv(MathFloor(NumDiv(NumMul(NumFromInt((bytes[1] % 64) * 16777216 + bytes[2] * 65536 + bytes[3] * 256 + bytes[4]), million), NumFromInt(1073741824))), million)
\* A base value from 0 up to, but not, 1.
CssShare(n) == IF NumIsNaN(n) \/ NumLess(n, PosZero) THEN PosZero ELSE IF NumLess(n, OneNum) THEN n ELSE NumSub(OneNum, NumExp(NumFromInt(2), NumFromInt(-53)))
CssRandomAt(share, from, upto, step) ==
  LET to == GeometryMost(from, upto)
      range == NumSub(to, from)
      tiny == NumDiv(step, NumFromInt(1000))
      steps == MathFloor(NumDiv(range, step))
      At(k) == NumAdd(from, NumMul(k, step))
      IsNear(n) == ~NumLess(tiny, NumAbs(NumSub(n, to)))
      final == IF ~IsNear(At(steps)) /\ IsNear(At(NumAdd(steps, OneNum))) THEN NumAdd(steps, OneNum) ELSE steps
      index == MathFloor(NumMul(share, NumAdd(final, OneNum)))
      isStepped == IF step = Absent THEN FALSE ELSE NumLess(PosZero, step) /\ NumIsFinite(NumDiv(range, step))
  IN CASE NumIsNaN(from) \/ NumIsNaN(upto) \/ (IF step = Absent THEN FALSE ELSE NumIsNaN(step)) -> NaN
       [] ~NumIsFinite(from) -> from
       [] ~NumIsFinite(range) -> NaN
       [] ~isStepped -> NumAdd(from, NumMul(share, range))
       [] ~NumIsFinite(step) -> from
       [] OTHER -> IF index = final /\ IsNear(At(index)) THEN to ELSE At(index)
\* A random() whose arguments are simplified. Its key gives way to its base value where the element is known.
CssRandomOf(node, units) ==
  LET key == CssChannelKey(N("random"))
      isKnown == key \in DOMAIN units
      isFixed == FetchStarts(node.way, N("fixed"))
      drawn == IF isFixed \/ ~isKnown THEN node.items ELSE <<CssNum(CssDraw(node.way, units[key]), <<>>)>> \o node.items
      isShare == (isFixed \/ isKnown) /\ CssIsPure(drawn[1])
      made == IF isKnown /\ isShare THEN [node EXCEPT !.way = N("fixed"), !.items = <<CssNum(CssShare(drawn[1].n), <<>>)>> \o Tail(drawn)] ELSE node
      args == Tail(drawn)
      isSame == (\A i \in DOMAIN args : CssIsNum(args[i])) /\ Cardinality({args[i].unit : i \in DOMAIN args}) = 1
      isResolved == isSame /\ args[1].unit \in {<<>>, N("px"), N("deg"), N("s"), N("hz"), N("dppx")}
  IN IF isShare /\ isResolved THEN CssNum(CssRandomAt(CssShare(drawn[1].n), args[1].n, args[2].n, IF Len(args) = 3 THEN args[3].n ELSE Absent), args[1].unit) ELSE made
\* The percentage of a calc-mix() item, which is never one of a length (CSS Values 5 §3.4).
CssShareUnit == <<0, 37>>
CssShareOf(ts, hint) ==
  LET tree == CssMathOf(ts[1], "percentage")
      n == StrToNum(ts[1].raw)
  IN CASE ts = <<>> -> CssNum(OneNum, Absent)
       [] Len(ts) # 1 -> Absent
       [] ts[1].t = "percentage" -> IF CssIsShare(n) THEN CssNum(n, CssShareUnit) ELSE Absent
       [] ts[1].t = "function" -> IF WebLower(ts[1].v) \notin CssMathNames THEN Absent ELSE IF tree = Absent THEN Absent ELSE IF CssMathBase(tree, "percentage") # "percentage" THEN Absent ELSE CssSimplified(tree, <<37>> :> <<OneNum, CssShareUnit>>)
       [] OTHER -> Absent
CssIsShare(n) == ~NumLess(n, PosZero) /\ ~NumLess(NumFromInt(100), n)
CssMixOf(parts, hint) ==
  LET Pair(ts) ==
        LET got == CssSumAt(ts, 1, hint) IN
        IF ts = <<>> THEN <<Absent>> ELSE IF got.v = Absent THEN <<Absent>> ELSE <<got.v, CssShareOf(CssTrim(SubSeq(ts, got.i, Len(ts))), hint)>>
      items == ConcatMap(parts, Pair)
  IN IF \E i \in DOMAIN items : items[i] = Absent THEN Absent ELSE [k |-> "call", name |-> N("calc-mix"), items |-> items, way |-> N("nearest")]
\* A calc-mix() whose arguments are simplified, with its percentages normalized. Only a computed value clamps them.
CssMixed(node, units) ==
  LET values == [i \in 1..(Len(node.items) \div 2) |-> node.items[2 * i - 1]]
      given == [i \in DOMAIN values |-> node.items[2 * i]]
      whole == NumFromInt(100)
      isKnown == \A i \in DOMAIN given : given[i].k = "num" /\ (IF given[i].k = "num" THEN given[i].unit = Absent \/ CssIsShare(given[i].n) \/ CssShareUnit \in DOMAIN units ELSE FALSE)
      Sum(list) == WebFold(NumAdd, PosZero, list)
      isLeft == [i \in DOMAIN given |-> given[i].unit = Absent]
      count == Cardinality({i \in DOMAIN given : isLeft[i]})
      own == [i \in DOMAIN given |-> IF isLeft[i] THEN PosZero ELSE GeometryMost(PosZero, GeometryLeast(given[i].n, whole))]
      rest == IF count = 0 THEN PosZero ELSE NumDiv(NumSub(whole, GeometryLeast(Sum(own), whole)), NumFromInt(count))
      filled == [i \in DOMAIN own |-> IF isLeft[i] THEN rest ELSE own[i]]
      total == Sum(filled)
      shares == IF NumLess(whole, total) THEN [i \in DOMAIN filled |-> NumDiv(NumMul(filled[i], whole), total)] ELSE filled
      used == SelectSeq([i \in DOMAIN shares |-> i], LAMBDA i : ~NumIsZero(shares[i]))
      isAlike == \A i \in DOMAIN used : values[used[i]].k = "num" /\ (IF values[used[i]].k = "num" /\ values[used[1]].k = "num" THEN values[used[i]].unit = values[used[1]].unit ELSE FALSE)
      zero == (CssTreeUnits(values[1]) \cap DOMAIN CssBases) \ {<<>>, CssShareUnit}
      Weighed(i) == NumDiv(NumMul(values[i].n, shares[i]), whole)
  IN IF ~isKnown THEN node
     ELSE IF used = <<>> THEN CssNum(PosZero, IF zero = {} THEN <<>> ELSE CHOOSE unit \in zero : TRUE)
     ELSE IF isAlike THEN CssNum(Sum([i \in DOMAIN used |-> Weighed(used[i])]), values[used[1]].unit)
     ELSE [node EXCEPT !.items = ConcatMap(used, LAMBDA i : <<values[i], CssNum(shares[i], CssShareUnit)>>)]
CssMathOf(token, hint) ==
  LET name == WebLower(token.v)
      parts == CssSplit(token.args, 1, 1, <<>>)
      Tree(ts) == LET r == CssSumAt(ts, 1, hint) IN IF ts = <<>> \/ r.v = Absent \/ r.i # Len(ts) + 1 THEN Absent ELSE r.v
      hasWay == name = N("round") /\ CssIsType(parts[1], 1, "ident") /\ WebLower(parts[1][1].v) \in {N("nearest"), N("up"), N("down"), N("to-zero")}
      isFree == name = N("progress") /\ CssIsWord(parts[1], 1, N("no-clamp"))
      isRandom == name = N("random")
      key == CssKey(CssNoSpace(parts[1]))
      isFixed == isRandom /\ (IF ~isRandom \/ key = Absent THEN FALSE ELSE key.fixed # Absent)
      operands == IF isFixed THEN <<<<key.fixed>>>> \o Tail(parts) ELSE IF isRandom \/ hasWay THEN Tail(parts) ELSE IF isFree THEN <<CssTrim(Tail(parts[1]))>> \o Tail(parts) ELSE parts
      isNone(i) == name = N("clamp") /\ i \in {1, 3} /\ Len(parts[i]) = 1 /\ CssIsWord(parts[i], 1, N("none"))
      items == [i \in DOMAIN operands |-> IF isNone(i) THEN CssNum(IF i = 1 THEN NumNeg(PosInf) ELSE PosInf, Absent) ELSE Tree(operands[i])]
      count == Len(items)
      most == CASE name \in {N("min"), N("max"), N("hypot")} -> 1000 [] name \in {N("clamp"), N("progress")} -> 3 [] name \in {N("round"), N("mod"), N("rem"), N("atan2"), N("pow"), N("log")} -> 2 [] OTHER -> 1
      least == IF name \in {N("clamp"), N("progress"), N("mod"), N("rem"), N("atan2"), N("pow")} THEN most ELSE 1
  IN IF name \in CssAnchorCalls THEN LET made == CssAll(CssFunctions[IF name = N("anchor") THEN "anchor()" ELSE "anchor-size()"], <<token>>) IN IF made = Absent THEN Absent ELSE [k |-> "part", part |-> made[1]]
     ELSE IF name \in {N("sibling-index"), N("sibling-count")} THEN IF CssNoSpace(token.args) = <<>> THEN [k |-> "channel", v |-> name \o N("()")] ELSE Absent
     ELSE IF name = N("calc-mix") THEN CssMixOf(parts, hint)
     ELSE IF isRandom THEN IF key = Absent THEN Absent ELSE IF Len(parts) \notin {3, 4} \/ \E i \in DOMAIN items : items[i] = Absent THEN Absent ELSE [k |-> "call", name |-> name, items |-> items, way |-> key.way]
     ELSE IF count < least \/ count > most \/ \E i \in DOMAIN items : items[i] = Absent THEN Absent
     ELSE IF name \in {N("calc"), N("-webkit-calc")} THEN items[1]
     ELSE [k |-> "call", name |-> name, items |-> items, way |-> IF hasWay THEN WebLower(parts[1][1].v) ELSE IF isFree THEN N("no-clamp") ELSE N("nearest")]
CssValueAt(ts, i, hint) ==
  LET token == ts[i]
      word == WebLower(token.v)
      Got(v) == [i |-> i + 1, v |-> v]
      inner == CssSumAt(CssTrim(token.args), 1, hint)
  IN IF i > Len(ts) THEN Got(Absent) ELSE
     CASE token.t = "number" -> Got(CssNum(StrToNum(token.raw), <<>>))
       [] token.t = "percentage" -> Got(CssNum(StrToNum(token.raw), <<37>>))
       [] token.t = "dimension" -> Got(IF word \in DOMAIN CssBases THEN CssNum(StrToNum(token.raw), word) ELSE Absent)
       [] token.t = "channel" -> Got([k |-> "channel", v |-> token.v])
       [] token.t = "ident" -> Got(IF word \in DOMAIN CssConstants THEN CssNum(CssConstants[word], <<>>) ELSE Absent)
       [] token.t = "block" -> Got(IF token.v = 40 /\ inner.i = Len(CssTrim(token.args)) + 1 THEN inner.v ELSE Absent)
       [] token.t = "function" -> Got(IF word \in CssMathNames \cup CssAnchorCalls THEN CssMathOf(token, hint) ELSE Absent)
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
  LET at == CssPast(ts, i)
      next == CssProductAt(ts, CssPast(ts, at + 1), hint)
      isMore == CssIsType(ts, i, "space") /\ (CssIsChar(ts, at, 43) \/ CssIsChar(ts, at, 45)) /\ CssIsType(ts, at + 1, "space")
  IN IF ~isMore THEN [i |-> i, v |-> IF Len(items) = 1 THEN items[1] ELSE [k |-> "sum", items |-> items]]
     ELSE IF next.v = Absent THEN next ELSE CssSumFrom(ts, next.i, hint, Append(items, IF ts[at].v = 45 THEN [k |-> "negate", item |-> next.v] ELSE next.v))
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
      isPlain == isSame /\ (IF known = <<>> THEN TRUE ELSE known[1] = CssPure \/ \E d \in CssDimensions : known[1] = CssPower(d, 1))
      isAngular == node.name \in {N("sin"), N("cos"), N("tan")}
  IN CASE node.k = "num" -> IF node.unit = Absent THEN Empty ELSE CssPower(IF node.unit = <<37>> THEN hint ELSE CssBases[node.unit], 1)
       [] node.k = "channel" -> CssPure
       [] node.k = "part" -> CssPower("length", 1)
       [] node.k = "negate" -> inner
       [] node.k = "invert" -> IF inner = Absent THEN Absent ELSE [d \in CssDimensions |-> 0 - inner[d]]
       [] node.k = "product" -> IF \E i \in DOMAIN types : types[i] = Absent THEN Absent ELSE [d \in CssDimensions |-> WebFold(LAMBDA sum, type : sum + type[d], 0, types)]
       [] node.k = "sum" -> IF isSame THEN known[1] ELSE Absent
       [] node.name = N("calc-mix") -> CssTypeOf([node EXCEPT !.name = N("max"), !.items = [i \in 1..(Len(@) \div 2) |-> @[2 * i - 1]]], hint)
       [] isAngular -> Only({CssPure, CssPower("angle", 1)}, CssPure)
       [] node.name \in {N("asin"), N("acos"), N("atan")} -> Only({CssPure}, CssPower("angle", 1))
       [] node.name = N("atan2") -> IF isPlain THEN CssPower("angle", 1) ELSE Absent
       [] node.name \in {N("pow"), N("sqrt"), N("log"), N("exp")} -> Only({CssPure}, CssPure)
       [] node.name \in {N("sign"), N("progress")} -> IF isPlain THEN CssPure ELSE Absent
       [] node.name = N("random") /\ FetchStarts(node.way, N("fixed")) -> IF types[1] = CssPure THEN CssTypeOf([node EXCEPT !.items = Tail(@), !.way = <<>>], hint) ELSE Absent
       [] node.name = N("round") /\ Len(types) = 1 -> Only({CssPure}, CssPure)
       [] OTHER -> IF isPlain THEN known[1] ELSE Absent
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
\* Whether a tree has a negative zero, which its text doesn't show.
CssHidesSign(node) ==
  CASE node.k = "num" -> NumIsZero(node.n) /\ NumLess(NumDiv(OneNum, node.n), PosZero)
    [] node.k \in {"negate", "invert"} -> CssHidesSign(node.item)
    [] node.k \in {"channel", "part"} -> FALSE
    [] OTHER -> \E i \in DOMAIN node.items : CssHidesSign(node.items[i])
CssSimplified(node, units) ==
  LET items == [i \in DOMAIN node.items |-> CssSimplified(node.items[i], units)]
      item == CssSimplified(node.item, units)
  IN CASE node.k = "num" -> IF node.unit = Absent THEN node ELSE CssCanonical(units, node.n, node.unit)
       [] node.k = "channel" -> LET key == CssChannelKey(node.v) IN IF key \in DOMAIN units THEN CssNum(IF units[key] = Absent THEN PosZero ELSE units[key], <<>>) ELSE node
       [] node.k = "part" -> IF CssAnchorKey \in DOMAIN units THEN [node EXCEPT !.part.args = CssEachComputed(@, units, <<>>, TRUE)] ELSE node
       [] node.k = "negate" -> CssNegated(item)
       [] node.k = "invert" -> IF CssIsPure(item) THEN CssNum(NumDiv(OneNum, item.n), <<>>) ELSE IF item.k = "invert" THEN item.item ELSE [node EXCEPT !.item = item]
       [] node.k = "sum" -> CssSummed(items)
       [] node.k = "product" -> CssMultiplied(items)
       [] node.name = N("random") -> CssRandomOf([node EXCEPT !.items = items], units)
       [] node.name = N("calc-mix") -> CssMixed([node EXCEPT !.items = items], units)
       [] OTHER -> CssCalled([node EXCEPT !.items = items])
CssNegated(node) ==
  CASE node.k = "num" -> [node EXCEPT !.n = NumNeg(node.n)] [] node.k = "negate" -> node.item
    [] node.k = "sum" -> [node EXCEPT !.items = [i \in DOMAIN node.items |-> CssNegated(node.items[i])]] [] OTHER -> [k |-> "negate", item |-> node]
CssFlat(items, kind) == ConcatMap(items, LAMBDA node : IF node.k = kind THEN node.items ELSE <<node>>)
CssSummed(items) ==
  LET Add(acc, node) ==
        LET same == {i \in DOMAIN acc : acc[i].k = "num" /\ node.k = "num" /\ acc[i].unit = node.unit}
            i == CHOOSE i \in same : TRUE
        IN IF node.k # "num" THEN Append(acc, node) ELSE IF same = {} \/ node.unit = CssSizeUnit THEN Append(acc, node) ELSE [acc EXCEPT ![i].n = NumAdd(acc[i].n, node.n)]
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
       [] Len(others) = 1 /\ others[1].k = "sum" /\ pure # <<>> /\ (\A i \in DOMAIN sum : CssIsNum(sum[i]) /\ (IF CssIsNum(sum[i]) THEN sum[i].unit # CssSizeUnit ELSE FALSE)) ->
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
      isResolved == isKnown /\ (unit \in {<<>>, N("px"), N("deg"), N("s"), N("hz"), N("dppx"), CssShareUnit} \/ (name = N("progress") /\ unit = <<37>>))
      Radians == IF unit = N("deg") THEN MatrixRadians(n[1]) ELSE n[1]
      Degrees(x) == CssNum(NumDiv(NumMul(x, NumFromInt(180)), MatrixPi), N("deg"))
      Pure(x) == CssNum(x, <<>>)
      Same(x) == CssNum(x, unit)
      step == IF Len(n) = 1 THEN OneNum ELSE n[2]
      merged == CssMerged(items, name)
      isOpen == [i \in DOMAIN items |-> IF items[i].k = "num" THEN items[i].unit = Absent ELSE FALSE]
  IN CASE name \in {N("min"), N("max")} -> IF Len(merged) = 1 THEN merged[1] ELSE [node EXCEPT !.items = merged]
       [] name = N("clamp") /\ (isOpen[1] \/ isOpen[3]) -> IF isOpen[1] /\ isOpen[3] THEN items[2] ELSE CssCalled([node EXCEPT !.name = IF isOpen[1] THEN N("min") ELSE N("max"), !.items = IF isOpen[1] THEN Tail(items) ELSE SubSeq(items, 1, 2)])
       [] ~isResolved -> node
       [] name = N("clamp") -> Same(GeometryMost(n[1], GeometryLeast(n[2], n[3])))
       [] name = N("round") -> Same(CssRounded(n[1], step, node.way))
       [] name = N("mod") -> Same(CssModulo(n[1], n[2], TRUE))
       [] name = N("rem") -> Same(CssModulo(n[1], n[2], FALSE))
       [] name = N("sin") -> Pure(MathSin(Radians)) [] name = N("cos") -> Pure(MathCos(Radians)) [] name = N("tan") -> Pure(CssTangent(n[1], unit))
       [] name = N("asin") -> Degrees(MathAsin(n[1])) [] name = N("acos") -> Degrees(MathAcos(n[1])) [] name = N("atan") -> Degrees(MathAtan(n[1]))
       [] name = N("atan2") -> Degrees(MathAtan2(n[1], n[2]))
       [] \E i \in DOMAIN n : NumIsNaN(n[i]) -> Pure(NaN)
       [] name = N("progress") -> Pure(CssProgress(n[1], n[2], n[3], node.way = N("no-clamp")))
       [] name = N("pow") -> Pure(NumExp(n[1], n[2])) [] name = N("sqrt") -> Pure(MathSqrt(n[1])) [] name = N("exp") -> Pure(MathExp(n[1]))
       [] name = N("log") -> Pure(IF Len(n) = 1 THEN MathLogarithm("log", n[1]) ELSE IF n[2] = OneNum THEN NaN ELSE IF n[1] = OneNum THEN PosZero ELSE NumDiv(MathLogarithm("log", n[1]), MathLogarithm("log", n[2])))
       [] name = N("hypot") -> Same(MathHypot(n)) [] name = N("abs") -> Same(NumAbs(n[1])) [] OTHER -> Pure(MathSign(n[1]))
CssProgress(at, from, to, isFree) ==
  LET share == NumDiv(NumSub(at, from), NumSub(to, from))
      isSame == ~NumLess(from, to) /\ ~NumLess(to, from)
      Side == IF NumLess(at, from) THEN NumNeg(PosInf) ELSE IF NumLess(from, at) THEN PosInf ELSE PosZero
  IN IF isSame THEN IF isFree THEN Side ELSE PosZero ELSE IF isFree THEN share ELSE GeometryMost(PosZero, GeometryLeast(share, OneNum))
\* What a tree comes to where every unit is known, as [n, powers] with the power of each unit, or Absent.
CssQuantity(node) ==
  LET list == [i \in DOMAIN node.items |-> CssQuantity(node.items[i])] \o <<>>
      item == CssQuantity(node.item)
      isAll == \A i \in DOMAIN list : list[i] # Absent
      units == UNION {DOMAIN list[i].powers : i \in DOMAIN list}
      Power(unit) == WebFold(LAMBDA total, one : total + (IF unit \in DOMAIN one.powers THEN one.powers[unit] ELSE 0), 0, list)
  IN CASE node.k = "num" -> IF node.unit = Absent THEN Absent ELSE [n |-> node.n, powers |-> [unit \in {node.unit} \ {<<>>} |-> 1]]
       [] node.k = "negate" -> IF item = Absent THEN Absent ELSE [item EXCEPT !.n = NumNeg(item.n)]
       [] node.k = "invert" -> IF item = Absent THEN Absent ELSE [n |-> NumDiv(OneNum, item.n), powers |-> [unit \in DOMAIN item.powers |-> 0 - item.powers[unit]]]
       [] node.k = "sum" -> IF ~isAll THEN Absent ELSE IF \E i \in DOMAIN list : list[i].powers # list[1].powers THEN Absent ELSE [n |-> WebFold(LAMBDA total, one : NumAdd(total, one.n), list[1].n, Tail(list)), powers |-> list[1].powers]
       [] node.k = "product" -> IF ~isAll THEN Absent ELSE [n |-> WebFold(LAMBDA total, one : NumMul(total, one.n), OneNum, list), powers |-> [unit \in {one \in units : Power(one) # 0} |-> Power(unit)]]
       [] OTHER -> Absent
CssWorkedOut(tree) ==
  LET got == IF tree.k \in {"sum", "product"} THEN CssQuantity(tree) ELSE Absent
      units == DOMAIN got.powers
  IN IF got = Absent THEN tree ELSE IF units = {} THEN CssNum(got.n, <<>>) ELSE IF Cardinality(units) = 1 /\ \A unit \in units : got.powers[unit] = 1 THEN CssNum(got.n, CHOOSE unit \in units : TRUE) ELSE tree
\* A tree with these units, where percentages that are of nothing are numbers to every function (CSS Values 4 §10.12).
CssPercented(tree, units) ==
  LET first == CssWorkedOut(CssSimplified(tree, units))
      free == CssSimplified(tree, (<<37>> :> <<OneNum, <<>>>>) @@ units)
  IN IF first.k = "num" \/ free.k # "num" THEN first ELSE CssNum(free.n, IF CssMathBase(tree, "percentage") = "percentage" THEN <<37>> ELSE <<>>)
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
      sign == IF NumLess(a, PosZero) \/ (NumIsZero(a) /\ NumLess(NumDiv(OneNum, a), PosZero)) THEN NumNeg(PosZero) ELSE PosZero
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
       [] NumIsZero(rest) -> IF NumLess(IF isFloored THEN b ELSE a, PosZero) \/ (~isFloored /\ NumIsZero(a) /\ NumLess(NumDiv(OneNum, a), PosZero)) THEN NumNeg(PosZero) ELSE PosZero
       [] ~NumIsFinite(b) -> IF isFloored /\ isAcross /\ ~NumIsZero(a) THEN NaN ELSE a
       [] isFloored /\ ~NumIsZero(rest) /\ isAcross -> NumAdd(rest, b)
       [] OTHER -> rest

\* Serializes parts (CSSOM, "serialize a CSS component value").
CssNumberText(n) == NumToString(CssSixPlaces(n))
CssSixPlaces(n) ==
  LET million == NumFromInt(1000000)
      rounded == NumDiv(MathRound(NumMul(n, million)), million)
  IN IF ~NumIsFinite(n) \/ NumLess(NumFromInt(1000000000), NumAbs(n)) THEN n ELSE IF NumIsZero(rounded) THEN PosZero ELSE rounded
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
\* A url() with what its string leads: modifiers of the request, each <<name, value>>, in the order that they print in
\* (CSS Values 5 §3.1).
CssUrlPolicies ==
  {N("no-referrer"), N("no-referrer-when-downgrade"), N("same-origin"), N("origin"), N("strict-origin"), N("origin-when-cross-origin"), N("strict-origin-when-cross-origin"), N("unsafe-url")}
CssModifier(token) ==
  LET name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
      args == IF token.t = "function" THEN CssNoSpace(token.args) ELSE <<>>
      isString == Len(args) = 1 /\ CssIsType(args, 1, "string")
      word == IF Len(args) = 1 /\ CssIsType(args, 1, "ident") THEN WebLower(args[1].v) ELSE <<>>
      param == IF name = N("param") THEN CssParamRead(token.args) ELSE Absent
  IN CASE name = N("integrity") /\ isString -> <<name, args[1].v>>
       [] param # Absent -> <<name, CssParamText(param)>>
       [] (name = N("cross-origin") /\ word \in {N("anonymous"), N("use-credentials")}) \/ (name = N("referrer-policy") /\ word \in CssUrlPolicies) -> <<name, word>>
       [] OTHER -> Absent
CssUrlPart(token) ==
  LET args == IF token.t = "function" THEN CssNoSpace(token.args) ELSE <<>>
      given == [i \in 1..(Len(args) - 1) |-> CssModifier(args[i + 1])] \o <<>>
      mods == ConcatMap(<<N("cross-origin"), N("integrity"), N("referrer-policy"), N("param")>>, LAMBDA name : SelectSeq(given, LAMBDA one : one[1] = name))
      isWell == (\A i \in DOMAIN given : given[i] # Absent) /\ \A i, j \in DOMAIN given : i # j /\ given[i][1] = given[j][1] => given[i][1] = N("param")
  IN CASE token.t = "url" -> [t |-> "url", v |-> token.v]
       [] args = <<>> -> Absent
       [] WebLower(token.v) \notin {N("url"), N("src")} \/ args[1].t # "string" \/ ~isWell -> Absent
       [] OTHER -> IF given = <<>> THEN [t |-> "url", v |-> args[1].v] ELSE [t |-> "url", v |-> args[1].v, mods |-> mods]
CssModifierText(one) == <<32>> \o one[1] \o <<40>> \o (IF one[1] = N("integrity") THEN CssStringText(one[2]) ELSE one[2]) \o <<41>>
CssPartText(part) ==
  CASE part.t \in {"word", "raw"} -> part.v
    [] part.t = "name" -> IF part.v # <<>> /\ part.v[1] = 35 THEN part.v ELSE CssIdentText(part.v)
    [] part.t = "string" -> CssStringText(part.v)
    [] part.t = "url" -> N("url(") \o CssStringText(part.v) \o (IF "mods" \in DOMAIN part THEN ConcatMap(part.mods, CssModifierText) ELSE <<>>) \o N(")")
    [] part.t = "char" -> <<part.v>>
    [] part.t = "number" -> CssNumberText(part.n) \o part.unit
    [] part.t = "color" -> CssColorText(part.color)
    [] part.t = "tint" -> CssTintText(part)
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
  IF node.unit = CssSizeUnit THEN IF node.n = OneNum THEN N("size") ELSE <<40>> \o CssNumText(CssNum(node.n, <<>>)) \o N(" * size)")
  ELSE IF node.unit = CssShareUnit THEN CssNumText(CssNum(node.n, <<37>>))
  ELSE IF NumIsFinite(node.n) THEN CssNumberText(node.n) \o node.unit ELSE IF node.unit = Absent THEN N("none") ELSE IF node.unit = <<>> THEN word ELSE word \o N(" * 1") \o node.unit
CssIsUnitBefore(a, b) ==
  LET rank == [node \in {a, b} |-> IF node.k # "num" THEN 3 ELSE IF node.unit = CssSizeUnit THEN 3 ELSE IF node.unit = <<>> THEN 0 ELSE IF node.unit = <<37>> THEN 1 ELSE 2] IN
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
       [] node.k = "channel" -> node.v
       [] node.k = "part" -> CssPartText(node.part)
       [] node.k = "negate" -> N("(-1 * ") \o CssTreeText(node.item) \o <<41>>
       [] node.k = "invert" -> N("(1 / ") \o CssTreeText(node.item) \o <<41>>
       [] node.k = "sum" -> <<40>> \o CssTreeText(items[1]) \o ConcatMap(Tail(items), Added) \o <<41>>
       [] node.k = "product" -> <<40>> \o CssTreeText(items[1]) \o ConcatMap(Tail(items), Multiplied) \o <<41>>
       [] OTHER -> CssCallText(node)
CssBare(text) == IF text # <<>> /\ text[1] = 40 /\ text[Len(text)] = 41 THEN SubSeq(text, 2, Len(text) - 1) ELSE text
CssCallText(node) ==
  LET isFixed == node.name = N("random") /\ FetchStarts(node.way, N("fixed"))
      way == IF isFixed THEN <<>> ELSE IF node.name = N("random") \/ (node.name = N("round") /\ node.way # N("nearest")) THEN node.way \o N(", ") ELSE IF node.way = N("no-clamp") THEN node.way \o <<32>> ELSE <<>>
      Text(i) == IF i = 1 /\ isFixed THEN N("fixed ") \o (IF node.way = N("fixed") THEN CssNumText(node.items[1]) ELSE CssMathText(node.items[1], "number")) ELSE CssBare(CssTreeText(node.items[i]))
      texts == [i \in DOMAIN node.items |-> Text(i)]
      Share(item) ==
        CASE item.k # "num" -> <<32>> \o CssMathText(item, "percentage") [] item.unit = Absent -> <<>>
          [] OTHER -> <<32>> \o (IF CssIsShare(item.n) THEN CssNumText(item) ELSE N("calc(") \o CssNumText(item) \o <<41>>)
      mixed == [i \in 1..(Len(node.items) \div 2) |-> Text(2 * i - 1) \o Share(node.items[2 * i])]
  IN IF node.name = N("calc-mix") THEN N("calc-mix(") \o SvgJoin(mixed, N(", ")) \o <<41>> ELSE node.name \o <<40>> \o way \o SvgJoin(texts, N(", ")) \o <<41>>
CssMathText(tree, base) == IF tree.k = "part" THEN CssPartText(tree.part) ELSE IF tree.k = "call" THEN CssCallText(tree) ELSE IF tree.k = "channel" /\ tree.v[Len(tree.v)] = 41 THEN tree.v ELSE N("calc(") \o CssBare(CssTreeText(tree)) \o <<41>>
