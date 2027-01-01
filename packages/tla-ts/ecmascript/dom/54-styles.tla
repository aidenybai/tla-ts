\* Declaration blocks (CSSOM §6.6). A block is a sequence of [name, value, important, from], whose value is
\* serialized. Where a value has var() or is a system font, from is the [name, value] that was declared, and
\* each longhand's own value is empty where that is a shorthand's.
WebStyles == HtmlTable(WebStyleList, 1, Len(WebStyleList))
WebStyleGetters == HtmlTable(WebStyleGetterList, 1, Len(WebStyleGetterList))
WebStyleSetters == HtmlTable(WebStyleSetterList, 1, Len(WebStyleSetterList))
WebIsCustomStyle(name) == Len(name) > 2 /\ name[1] = 45 /\ name[2] = 45
WebStyleWide == {N("inherit"), N("initial"), N("unset"), N("revert"), N("revert-layer"), N("revert-rule")}
WebLengthUnits ==
  {N("px"), N("em"), N("rem"), N("ex"), N("rex"), N("cap"), N("rcap"), N("ch"), N("rch"), N("ic"), N("ric"), N("lh"), N("rlh"),
   N("vw"), N("svw"), N("lvw"), N("dvw"), N("vh"), N("svh"), N("lvh"), N("dvh"), N("vi"), N("svi"), N("lvi"), N("dvi"), N("vb"), N("svb"),
   N("lvb"), N("dvb"), N("vmin"), N("svmin"), N("lvmin"), N("dvmin"), N("vmax"), N("svmax"), N("lvmax"), N("dvmax"), N("cm"), N("mm"),
   N("q"), N("in"), N("pt"), N("pc"), N("cqw"), N("cqh"), N("cqi"), N("cqb"), N("cqmin"), N("cqmax")}
\* A property's facts, where a custom property and a descriptor have none.
CssNoFacts == [shorthands |-> <<>>, longhands |-> <<>>, resets |-> <<>>, group |-> <<>>, isLogical |-> FALSE]
CssFacts(name) == IF name \in DOMAIN WebStyles THEN WebStyles[name] ELSE CssNoFacts
WebHasLonghands(name) == name \in DOMAIN WebStyles /\ WebStyles[name].longhands # <<>>

\* The longhand declarations [name, value] that a value gives a property, or Absent where it's invalid.
CssSubstitutions == {N("var"), N("env"), N("attr"), N("if"), N("inherit"), N("random-item"), N("ident")}
\* Whether a var() and the like have the arguments of their argument grammars, which may be in braces as a whole (CSS
\* Values 5 §2.4).
CssIsWellVar(token) ==
  LET commas == {i \in DOMAIN token.args : CssIsChar(token.args, i, 44)}
      comma == IF commas = {} THEN Len(token.args) + 1 ELSE CHOOSE i \in commas : \A j \in commas : i <= j
      first == CssTrim(SubSeq(token.args, 1, comma - 1))
      IsFree(ts) == (\E i \in DOMAIN ts : ts[i].t = "block" /\ ts[i].v = 123) => Len(ts) = 1
  IN ~CssIsBroken(token.args) /\ (WebLower(token.v) = N("ident") => commas = {}) /\ CssNoSpace(CssUnbraced(first)) # <<>> /\ IsFree(first) /\ IsFree(CssTrim(SubSeq(token.args, comma + 1, Len(token.args))))
\* Whether an if() has branches, each with a condition and a colon (CSS Values 5 §6.2).
CssIsWellIf(args) ==
  LET parts == WebTokenSplit(args, 59)
      list == IF Len(parts) > 1 /\ CssNoSpace(parts[Len(parts)]) = <<>> THEN SubSeq(parts, 1, Len(parts) - 1) ELSE parts
      IsWell(part) == LET colons == {i \in DOMAIN part : CssIsChar(part, i, 58)} IN IF colons = {} THEN FALSE ELSE CssNoSpace(SubSeq(part, 1, (CHOOSE i \in colons : \A j \in colons : i <= j) - 1)) # <<>>
  IN \A i \in DOMAIN list : ~CssIsBroken(list[i]) /\ IsWell(list[i])
\* Whether a random-item() has a key and items, each of which may be in braces as a whole.
CssIsWellItem(args) ==
  LET parts == CssSplit(args, 1, 1, <<>>)
      IsFree(ts) == (\E i \in DOMAIN ts : ts[i].t = "block" /\ ts[i].v = 123) => Len(ts) = 1
  IN ~CssIsBroken(args) /\ Len(parts) > 1 /\ CssNoSpace(CssUnbraced(CssTrim(parts[1]))) # <<>> /\ \A i \in DOMAIN parts : IsFree(CssTrim(parts[i]))
CssUnbraced(ts) == IF Len(ts) # 1 THEN ts ELSE IF ts[1].t = "block" /\ ts[1].v = 123 THEN CssTrim(ts[1].args) ELSE ts
CssAreWellVars(ts) ==
  \A i \in DOMAIN ts : ts[i].t \in {"function", "block"} =>
    (ts[i].t = "function" /\ WebLower(ts[i].v) \in {N("var"), N("env"), N("attr"), N("inherit"), N("ident")} => CssIsWellVar(ts[i])) /\ (ts[i].t = "function" /\ WebLower(ts[i].v) = N("if") => CssIsWellIf(ts[i].args)) /\ (CssIsCall(ts[i]) => CssIsWellCall(ts[i].args)) /\ (ts[i].t = "function" /\ WebLower(ts[i].v) = N("random-item") => CssIsWellItem(ts[i].args)) /\ CssAreWellVars(ts[i].args)
CssHasSubstitution(ts) == \E i \in DOMAIN ts : ts[i].t \in {"function", "block"} /\ ((ts[i].t = "function" /\ WebLower(ts[i].v) \in CssSubstitutions) \/ CssIsCall(ts[i]) \/ CssHasSubstitution(ts[i].args))
CssEachLonghand(name, value) == LET style == WebStyles[name] IN IF style.longhands = <<>> THEN <<[name |-> name, value |-> value]>> ELSE [i \in DOMAIN style.longhands |-> [name |-> style.longhands[i], value |-> value]]
CssTokensOf(units) == CssTokens(CssPrepared(units), 1, 0, <<>>).v
CssInitially(name) == LET style == WebStyles[name] IN IF style.longhands = <<>> THEN <<[name |-> name, value |-> CssInitialOf(name)]>> ELSE [i \in DOMAIN style.longhands |-> [name |-> style.longhands[i], value |-> CssInitialOf(style.longhands[i])]]
CssInitialOf(name) == WebLower(WebStyles[name].initial)
\* The sizes of contain-intrinsic-size, each of which may start with auto.
CssSizesIn(ts) ==
  IF ts = <<>> THEN <<>> ELSE LET size == IF Len(ts) > 1 /\ ts[1].t = "ident" THEN IF WebLower(ts[1].v) = N("auto") THEN 2 ELSE 1 ELSE 1 IN <<SubSeq(ts, 1, size)>> \o CssSizesIn(SubSeq(ts, size + 1, Len(ts)))
CssScrolling(tokens) == [i \in DOMAIN tokens |-> IF CssIsWord(tokens, i, N("overlay")) THEN CssTokensOf(N("auto"))[1] ELSE tokens[i]] \o <<>>
WebStyleValue(name, tokens) ==
  LET style == WebStyles[name]
      isSubstituted == CssHasSubstitution(tokens)
      given == IF isSubstituted THEN tokens ELSE IF FetchStarts(name, N("overflow-")) THEN CssScrolling(tokens) ELSE CssKeyed(name, tokens)
      ts == CssNoSpace(given)
      isWide == Len(ts) = 1 /\ ts[1].t = "ident" /\ WebLower(ts[1].v) \in WebStyleWide
      text == CssRawText(CssTrim(given))
      from == [name |-> name, value |-> text]
      parts == IF style.syntax = Absent THEN IF Len(ts) = 1 THEN <<CssRawPart(ts[1])>> ELSE Absent ELSE CssGivenParts(name, ts)
      sides == Len(style.subs)
      sized == IF name = N("contain-intrinsic-size") THEN CssSizesIn(ts) ELSE [i \in DOMAIN ts |-> <<ts[i]>>]
      box == [i \in 1..sides |-> WebStyleValue(style.subs[i], sized[CASE i <= Len(sized) -> i [] i = 4 /\ Len(sized) > 1 -> 2 [] i = 4 -> 1 [] OTHER -> 1])]
      found == CssShorthand(name, ts)
      resets == ConcatMap(style.resets, CssInitially)
  IN CASE ts = <<>> -> Absent
       [] isWide -> CssEachLonghand(name, WebLower(ts[1].v)) \o ConcatMap(style.resets, LAMBDA reset : CssEachLonghand(reset, WebLower(ts[1].v)))
       [] isSubstituted /\ (CssIsBroken(ts) \/ ~CssAreWellVars(ts)) -> Absent
       [] isSubstituted -> IF style.longhands = <<>> THEN <<[name |-> name, value |-> text]>> ELSE [i \in DOMAIN style.longhands |-> [name |-> style.longhands[i], value |-> <<>>, from |-> from]] \o ConcatMap(style.resets, LAMBDA reset : LET each == CssInitially(reset) IN [i \in DOMAIN each |-> [name |-> each[i].name, value |-> <<>>, from |-> from]])
       [] sides = 0 -> IF parts = Absent THEN Absent ELSE <<[name |-> name, value |-> CssText(CssShortest(name, parts))] @@ (IF CssIsRounded(parts) THEN [exact |-> text] ELSE <<>>) @@ (IF name \in CssShortened THEN [typed |-> text] ELSE <<>>)>>
       [] style.isBox \/ name = N("inset") -> IF Len(sized) > sides \/ \E i \in 1..sides : (box[i] = Absent \/ (Len(ts) > 1 /\ CssIsWide(ts[1]))) THEN Absent ELSE ConcatMap(box, LAMBDA one : one)
       [] name = N("font") /\ Len(ts) = 1 /\ ts[1].t = "ident" ->
            IF WebLower(ts[1].v) \notin {N("caption"), N("icon"), N("menu"), N("message-box"), N("small-caption"), N("status-bar")} THEN Absent
            ELSE [i \in DOMAIN style.longhands |-> [name |-> style.longhands[i], value |-> <<>>, from |-> [name |-> name, value |-> WebLower(ts[1].v)]]]
       [] OTHER -> IF found = Absent THEN Absent ELSE found \o resets
\* Whether the text of a value rounds the colors in it or hides the sign of a zero, which the cascade reads as they were written.
CssIsRounded(parts) == \E i \in DOMAIN parts : parts[i].t = "tint" \/ (IF parts[i].t = "number" THEN parts[i].n.k # "int" /\ CssSixPlaces(parts[i].n) # parts[i].n ELSE FALSE) \/ (IF parts[i].t = "math" THEN CssHidesSign(parts[i].tree) ELSE FALSE) \/ (IF parts[i].t \in {"function", "block"} THEN CssIsRounded(parts[i].args) ELSE FALSE)
\* The properties whose shortest texts hide what CSS Typed OM shows.
CssShortened ==
  CssOpacities \cup {N("animation-timing-function"), N("transition-timing-function"), N("background-size"), N("mask-size"), N("paint-order"), N("scroll-snap-type")}
CssIsWide(token) == token.t = "ident" /\ WebLower(token.v) \in WebStyleWide
\* The text of tokens as it was, but for comments and the kinds of spaces.
CssRawText(tokens) == ConcatMap([i \in DOMAIN tokens |-> i], LAMBDA i : (IF i > 1 /\ (IF i > 1 THEN CssIsFused(tokens[i - 1], tokens[i]) ELSE FALSE) THEN N("/**/") ELSE <<>>) \o CssTokenText(tokens[i]))
\* Whether two tokens would be read as others without a comment between them (CSS Syntax §9).
CssIsFused(a, b) ==
  LET isNumeric == b.t \in {"number", "percentage", "dimension"}
      isName == b.t \in {"ident", "function", "url"} \/ (b.t = "comment" /\ (IF b.t = "comment" THEN b.v[1] = 45 ELSE FALSE))
      Is(token, code) == token.t = "char" /\ (IF token.t = "char" THEN token.v = code ELSE FALSE)
  IN CASE a.t = "ident" -> isName \/ isNumeric \/ Is(b, 45) \/ (b.t = "block" /\ (IF b.t = "block" THEN b.v = 40 ELSE FALSE))
       [] a.t \in {"at", "hash", "digits", "dimension"} -> isName \/ isNumeric \/ Is(b, 45)
       [] a.t = "number" -> isName \/ isNumeric \/ Is(b, 37)
       [] a.t = "char" -> CASE a.v \in {35, 45} -> isName \/ isNumeric \/ Is(b, 45) [] a.v = 64 -> isName \/ Is(b, 45) [] a.v \in {43, 46} -> isNumeric [] a.v = 47 -> Is(b, 42) [] OTHER -> FALSE
       [] OTHER -> FALSE
\* An unquoted URL's text, where what would end it or make it a bad one is escaped.
CssUrlText(units) == ConcatMap(units, LAMBDA c : IF c <= 32 \/ c = 127 THEN <<92>> \o WebHexText(c) \o <<32>> ELSE IF c \in {34, 39, 40, 41, 92} THEN <<92, c>> ELSE <<c>>)
CssSignedText(token) == IF token.isSigned /\ token.raw[1] # 45 THEN <<43>> \o token.raw ELSE token.raw
CssTokenText(token) ==
  CASE token.t = "space" -> token.raw [] token.t = "ident" -> CssIdentText(token.v) [] token.t = "function" -> CssIdentText(token.v) \o <<40>> \o CssRawText(token.args) \o <<41>>
    [] token.t = "block" -> <<token.v>> \o CssRawText(token.args) \o <<CssClosers[token.v]>> [] token.t = "string" -> IF "raw" \in DOMAIN token THEN token.raw ELSE CssStringText(token.v) [] token.t = "url" -> N("url(") \o CssUrlText(token.v) \o <<41>>
    [] token.t \in {"hash", "digits"} -> <<35>> \o token.v [] token.t = "char" -> <<token.v>> [] token.t = "percentage" -> CssSignedText(token) \o <<37>> [] token.t = "dimension" -> CssSignedText(token) \o token.v
    [] token.t = "number" -> CssSignedText(token) [] token.t = "comment" -> token.v [] token.t = "at" -> <<64>> \o CssIdentText(token.v) [] OTHER -> <<>>
\* Four sides without those that repeat their opposites.
CssSidesOf(list) ==
  CASE Len(list) = 4 /\ list[4] = list[2] -> CssSidesOf(SubSeq(list, 1, 3)) [] Len(list) = 3 /\ list[3] = list[1] -> CssSidesOf(SubSeq(list, 1, 2)) [] Len(list) = 2 /\ list[2] = list[1] -> <<list[1]>> [] OTHER -> list
CssSliced(parts) == LET IsFill(part) == part = CssWord(N("fill")) IN CssSidesOf(SelectSeq(parts, LAMBDA part : ~IsFill(part))) \o SelectSeq(parts, IsFill)
\* The settings of font features, where on is 1 and left out, and off is 0.
CssFeatures(parts) ==
  LET Of(part) == IF part = CssWord(N("on")) \/ part = CssNumberOf(OneNum, <<>>) THEN <<>> ELSE IF part = CssWord(N("off")) THEN <<CssNumberOf(PosZero, <<>>)>> ELSE <<part>> IN ConcatMap(parts, Of)
CssGenericFamilies ==
  {N("serif"), N("sans-serif"), N("cursive"), N("fantasy"), N("monospace"), N("system-ui"), N("math"), N("ui-serif"), N("ui-sans-serif"), N("ui-monospace"), N("ui-rounded"), N("default")}
\* A quoted family name as identifiers, where they mean the same (CSS Fonts 4 §2.1.2).
CssFamilyPart(part) ==
  LET words == WebSplitOn(part.v, 32)
      IsPlain(word) == word # <<>> /\ CssIdentText(word) = word
  IN IF part.t = "name" /\ WebLower(part.v) \in CssGenericFamilies THEN [part EXCEPT !.v = WebLower(@)] ELSE IF part.t # "string" THEN part ELSE IF WebLower(part.v) \in CssGenericFamilies \cup WebStyleWide \/ \E i \in DOMAIN words : ~IsPlain(words[i]) THEN part ELSE [t |-> "raw", v |-> part.v]
CssRepeats(parts) ==
  LET commas == {i \in DOMAIN parts : parts[i] = CssChar(44)}
      end == IF commas = {} THEN Len(parts) + 1 ELSE CHOOSE i \in commas : \A j \in commas : i <= j
      layer == SubSeq(parts, 1, end - 1)
      short == CASE Len(layer) # 2 -> layer [] layer[1] = layer[2] -> <<layer[1]>>
                 [] layer = <<CssWord(N("repeat")), CssWord(N("no-repeat"))>> -> <<CssWord(N("repeat-x"))>>
                 [] layer = <<CssWord(N("no-repeat")), CssWord(N("repeat"))>> -> <<CssWord(N("repeat-y"))>> [] OTHER -> layer
  IN IF commas = {} THEN short ELSE short \o <<parts[end]>> \o CssRepeats(SubSeq(parts, end + 1, Len(parts)))
CssOpacities == {N("opacity"), N("fill-opacity"), N("stroke-opacity"), N("stop-opacity"), N("flood-opacity"), N("shape-image-threshold")}
\* An order without what follows from its start (SVG §13.8).
CssPaintOrder(parts) ==
  LET left == IF parts[1].v = N("fill") THEN N("stroke") ELSE N("fill") IN IF Len(parts) = 1 THEN parts ELSE IF parts[2].v = left THEN <<parts[1]>> ELSE SubSeq(parts, 1, 2)
CssPathWith(parts, F(_)) == [i \in DOMAIN parts |-> IF parts[i].t = "function" THEN [parts[i] EXCEPT !.args = [k \in DOMAIN @ |-> [@[k] EXCEPT !.v = PathText(F(PathParse(@)))]]] ELSE parts[i]]
\* Shorthands of different properties. Each gives texts for the properties that it sets, and the others that it
\* maps to get their initial values.
CssExpand(name, texts) ==
  LET subs == WebStyles[name].subs
      Each(sub) == IF sub \in DOMAIN texts THEN IF WebHasLonghands(sub) THEN WebStyleValue(sub, CssTokensOf(texts[sub])) ELSE <<[name |-> sub, value |-> texts[sub]]>> ELSE CssInitially(sub)
  IN ConcatMap(subs, Each)
CssGathered(items, ts) == LET ends == SelectSeq(CssGather(items, ts, 1, [k \in DOMAIN items |-> Absent], FALSE), LAMBDA r : r.i = Len(ts) + 1) IN
  IF ends = <<>> THEN Absent ELSE LET got == ends[1].got IN IF \E k \in DOMAIN got : (IF got[k] = Absent THEN FALSE ELSE CssHasBadFunction(<<>>, got[k])) THEN Absent ELSE got
\* The part of a shorthand that its syntax's k-th item sets: the one it names, or else the next one that no item names.
CssSubOf(name, items, k) ==
  LET subs == WebStyles[name].subs
      isNaming(i) == items[i].k = "property" /\ items[i].name \in Range(subs)
      named == {items[i].name : i \in {j \in DOMAIN items : isNaming(j)}}
      others == SelectSeq(subs, LAMBDA sub : sub \notin named)
  IN IF isNaming(k) THEN items[k].name ELSE others[Cardinality({i \in 1..k : ~isNaming(i)})]
CssGotTexts(names, got) == LET used == {k \in DOMAIN names : got[k] # Absent /\ names[k] # <<>>} IN [sub \in {names[k] : k \in used} |-> CssText(CssShortest(sub, got[CHOOSE k \in used : names[k] = sub]))]
CssCommas(ts) == CssSplit(ts, 1, 1, <<>>)
CssSlashes(ts) ==
  LET at == {i \in DOMAIN ts : CssIsChar(ts, i, 47)} IN
  IF at = {} THEN <<ts>> ELSE LET i == CHOOSE i \in at : \A j \in at : i <= j IN <<SubSeq(ts, 1, i - 1)>> \o CssSlashes(SubSeq(ts, i + 1, Len(ts)))
CssPairs ==
  (N("gap") :> TRUE) @@ (N("size") :> TRUE) @@ (N("pause") :> TRUE) @@ (N("rest") :> TRUE) @@ (N("cue") :> TRUE) @@ (N("max-size") :> TRUE) @@ (N("min-size") :> TRUE) @@ (N("place-content") :> TRUE) @@ (N("place-items") :> TRUE) @@ (N("place-self") :> TRUE)
CssPropertyMatches(name, ts, i) == LET syntax == WebStyles[name].syntax IN CssMatch(syntax, ts, i)
CssOnlyProperty(name, ts) == LET parts == CssGivenParts(name, ts) IN IF ts = <<>> THEN Absent ELSE IF parts = Absent THEN Absent ELSE CssText(CssShortest(name, parts))
CssShorthand(name, ts) ==
  LET style == WebStyles[name]
      subs == style.subs
      items == style.syntax.items
      got == CssGathered(items, ts)
      slashes == CssSlashes(ts)
  IN CASE style.syntax = Absent -> Absent
       \* The shorthand takes none of the older names of its longhand (CSS Inline 3 §4.2.2.1).
       [] name = N("vertical-align") /\ (\E i \in DOMAIN ts : CssIsWord(ts, i, N("text-before-edge")) \/ CssIsWord(ts, i, N("text-after-edge"))) -> Absent
       [] name \in {N("border-block"), N("border-inline")} -> LET one == WebStyleValue(subs[1], ts) IN IF one = Absent THEN Absent ELSE one \o WebStyleValue(subs[2], ts)
       [] name \in DOMAIN CssPairs ->
            LET ends == SelectSeq(CssPropertyMatches(subs[1], ts, 1), LAMBDA r : IF r.i > Len(ts) THEN TRUE ELSE CssOnlyProperty(subs[2], SubSeq(ts, r.i, Len(ts))) # Absent)
                first == CssText(CssShortest(subs[1], ends[1].v))
                isBaseline == name = N("place-content") /\ \E i \in DOMAIN ends[1].v : ends[1].v[i] = CssWord(N("baseline"))
            IN IF ends = <<>> THEN Absent
               ELSE <<[name |-> subs[1], value |-> first], [name |-> subs[2], value |-> IF ends[1].i <= Len(ts) THEN CssOnlyProperty(subs[2], SubSeq(ts, ends[1].i, Len(ts))) ELSE IF isBaseline THEN N("start") ELSE first]>>
       [] name \in {N("grid-row"), N("grid-column"), N("grid-area")} -> CssGridArea(subs, slashes)
       [] name = N("background-position") -> CssPlaces(name, ts)
       [] name = N("container") -> IF Len(slashes) > 2 THEN Absent ELSE CssTogether(name, [i \in DOMAIN slashes |-> [name |-> subs[i], value |-> CssOnlyProperty(subs[i], slashes[i])]])
       [] name = N("border-radius") -> CssRadius(subs, slashes)
       [] name = N("flex") -> CssFlex(name, ts)
       [] name = N("border-image") -> CssBorderImage(name, ts)
       [] name = N("font") -> CssFont(name, ts)
       [] name = N("font-variant") -> CssFontVariant(name, ts)
       [] name = N("font-synthesis") ->
            LET words == {WebLower(ts[i].v) : i \in {j \in DOMAIN ts : ts[j].t = "ident"}}
                On(sub, word) == [name |-> sub, value |-> IF word \in words THEN N("auto") ELSE IF word = N("style") /\ N("oblique-only") \in words THEN N("oblique-only") ELSE N("none")]
            IN IF CssAll(style.syntax, ts) = Absent THEN Absent ELSE [i \in DOMAIN subs |-> On(subs[i], SubSeq(subs[i], 16, Len(subs[i])))]
       [] name \in {N("animation"), N("transition"), N("background"), N("mask"), N("scroll-timeline"), N("view-timeline"), N("pointer-timeline")} -> CssLayers(name, CssCommas(ts))
       [] name = N("list-style") ->
            LET rest == SelectSeq(ts, LAMBDA token : ~(token.t = "ident" /\ WebLower(token.v) = N("none")))
                nones == Len(ts) - Len(rest)
                texts == IF rest = <<>> THEN <<>> ELSE LET found == CssGathered(items, rest) IN IF found = Absent THEN Absent ELSE CssGotTexts([k \in DOMAIN items |-> CssSubOf(name, items, k)], found)
                free == IF texts = Absent THEN {} ELSE {N("list-style-type"), N("list-style-image")} \ DOMAIN texts
            IN IF texts = Absent \/ nones > Cardinality(free) THEN Absent ELSE CssExpand(name, (IF nones = 0 THEN <<>> ELSE [sub \in free |-> N("none")]) @@ texts)
       [] CssWayOf(name) # Absent -> CssAsWay(CssWayOf(name), name, ts, slashes)
       [] name = N("columns") ->
            LET first == CssGathered(items[1].items, slashes[1])
                texts == CssGotTexts([k \in DOMAIN items[1].items |-> items[1].items[k].name], first)
                height == CssOnlyProperty(N("column-height"), slashes[2])
            IN IF Len(slashes) > 2 \/ first = Absent THEN Absent ELSE IF Len(slashes) = 1 THEN CssExpand(name, texts) ELSE IF height = Absent THEN Absent ELSE CssExpand(name, (N("column-height") :> height) @@ texts)
       [] name = N("white-space") -> CssWhiteSpace(name, ts)
       [] name = N("text-box") ->
            LET texts == CssGotTexts(subs, CssGathered([i \in DOMAIN subs |-> [k |-> "property", name |-> subs[i]]], ts))
            IN IF CssAll(style.syntax, ts) = Absent THEN Absent ELSE IF WebLower(ts[1].v) = N("normal") THEN CssExpand(name, <<>>) ELSE CssExpand(name, texts @@ (N("text-box-trim") :> N("trim-both")))
       [] name \in CssPageBreaks -> LET value == CssAll(style.syntax, ts) IN IF value = Absent THEN Absent ELSE <<[name |-> subs[1], value |-> IF WebLower(ts[1].v) = N("always") THEN N("page") ELSE WebLower(ts[1].v)]>>
       [] name = N("glyph-orientation-vertical") -> IF CssAll(style.syntax, ts) = Absent THEN Absent ELSE <<[name |-> subs[1], value |-> IF ts[1].t = "ident" THEN N("mixed") ELSE IF NumIsZero(StrToNum(ts[1].raw)) THEN N("upright") ELSE N("sideways")]>>
       [] name = N("marker") -> LET value == CssOnlyProperty(subs[1], ts) IN IF value = Absent THEN Absent ELSE [i \in DOMAIN subs |-> [name |-> subs[i], value |-> value]]
       [] name = N("position-try") ->
            LET ends == CssPropertyMatches(subs[1], ts, 1) \o <<[i |-> 1, v |-> Absent]>>
                fit == SelectSeq(ends, LAMBDA r : CssOnlyProperty(subs[2], SubSeq(ts, r.i, Len(ts))) # Absent)
            IN IF fit = <<>> THEN Absent
               ELSE CssExpand(name, (subs[2] :> CssOnlyProperty(subs[2], SubSeq(ts, fit[1].i, Len(ts)))) @@ (IF fit[1].v = Absent THEN <<>> ELSE subs[1] :> CssText(fit[1].v)))
       [] name \in {N("grid-template"), N("grid")} -> CssGrid(name, ts, slashes)
       [] style.syntax.k = "some" -> IF got = Absent THEN Absent ELSE CssExpand(name, CssGotTexts([k \in DOMAIN items |-> CssSubOf(name, items, k)], got))
       [] OTHER -> WebStopWhere("a CSS shorthand of this kind")
CssTogether(name, found) ==
  LET names == {found[i].name : i \in DOMAIN found} IN
  IF \E i \in DOMAIN found : found[i].value = Absent THEN Absent ELSE CssExpand(name, [sub \in names |-> found[CHOOSE i \in DOMAIN found : found[i].name = sub].value])
\* A position's horizontal and vertical parts (CSS Backgrounds §2.6).
CssPlace(parts) ==
  LET n == Len(parts)
      center == CssWord(N("center"))
      isAcross(i) == parts[i].t = "word" /\ parts[i].v \in {N("left"), N("right"), N("x-start"), N("x-end")}
      isDown(i) == parts[i].t = "word" /\ parts[i].v \in {N("top"), N("bottom"), N("y-start"), N("y-end")}
      split == IF n = 3 /\ parts[2].t = "word" THEN 1 ELSE 2
      first == SubSeq(parts, 1, split)
      second == SubSeq(parts, split + 1, n)
  IN CASE n = 1 -> IF isDown(1) THEN <<<<center>>, parts>> ELSE <<parts, <<center>>>>
       [] n = 2 -> IF isDown(1) \/ isAcross(2) THEN <<<<parts[2]>>, <<parts[1]>>>> ELSE <<<<parts[1]>>, <<parts[2]>>>>
       [] OTHER -> IF isDown(1) \/ isAcross(split + 1) THEN <<second, first>> ELSE <<first, second>>
CssPlaces(name, ts) ==
  LET syntax == WebStyles[name].syntax.item
      layers == CssCommas(ts)
      list == [i \in DOMAIN layers |-> CssAll(syntax, layers[i])]
      At(k) == SvgJoin([i \in DOMAIN list |-> CssText(CssPlace(list[i])[k])], N(", "))
  IN IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE [k \in 1..2 |-> [name |-> WebStyles[name].subs[k], value |-> At(k)]]
CssGridArea(subs, slashes) ==
  LET values == [i \in DOMAIN slashes |-> CssOnlyProperty(subs[1], slashes[i])]
      IsName(i) == Len(slashes[i]) = 1 /\ slashes[i][1].t = "ident" /\ WebLower(slashes[i][1].v) # N("auto")
      Value(i) ==
        LET from == IF i = 4 THEN 2 ELSE 1 IN
        CASE i <= Len(values) -> values[i]
          [] from <= Len(values) -> IF IsName(from) THEN values[from] ELSE N("auto")
          [] OTHER -> IF IsName(1) THEN values[1] ELSE N("auto")
      Two(i) == IF i <= Len(values) THEN values[i] ELSE IF IsName(1) THEN values[1] ELSE N("auto")
  IN IF Len(slashes) > Len(subs) \/ \E i \in DOMAIN values : values[i] = Absent THEN Absent
     ELSE [i \in DOMAIN subs |-> [name |-> subs[i], value |-> IF Len(subs) = 4 THEN Value(i) ELSE Two(i)]]
CssRadius(subs, slashes) ==
  LET lists == [i \in DOMAIN slashes |-> [k \in DOMAIN slashes[i] |-> CssOnlyProperty(subs[1], <<slashes[i][k]>>)]]
      At(list, i) == list[CASE i <= Len(list) -> i [] i = 4 /\ Len(list) > 1 -> 2 [] OTHER -> 1]
      Corner(i) == LET x == At(lists[1], i) y == At(lists[Len(lists)], i) IN IF x = y THEN x ELSE x \o <<32>> \o y
  IN IF Len(slashes) > 2 \/ \E i \in DOMAIN lists : (Len(lists[i]) \notin 1..Len(subs) \/ \E k \in DOMAIN lists[i] : lists[i][k] = Absent) THEN Absent
     ELSE [i \in DOMAIN subs |-> [name |-> subs[i], value |-> Corner(i)]]
CssFlex(name, ts) ==
  LET isNone == Len(ts) = 1 /\ CssIsWord(ts, 1, N("none"))
      isOff == (\A i \in DOMAIN ts : ts[i].t = "number") /\ Len(ts) = 3 /\ ~CssIsBareZero(ts, 3)
      number == [k |-> "type", name |-> "number", least |-> <<48>>, most |-> Absent]
      numbers == [k |-> "sequence", items |-> <<number, [k |-> "repeat", item |-> number, least |-> 0, most |-> 1, isComma |-> FALSE]>>]
      got == CssGathered(<<numbers, WebStyles[N("flex-basis")].syntax>>, ts)
      Of(grow, shrink, basis) == <<[name |-> N("flex-grow"), value |-> grow], [name |-> N("flex-shrink"), value |-> shrink], [name |-> N("flex-basis"), value |-> basis]>>
  IN IF isNone THEN Of(<<48>>, <<48>>, N("auto")) ELSE IF got = Absent \/ isOff THEN Absent
     ELSE Of(IF got[1] = Absent THEN <<49>> ELSE CssText(<<got[1][1]>>), IF got[1] = Absent THEN <<49>> ELSE IF Len(got[1]) = 2 THEN CssText(<<got[1][2]>>) ELSE <<49>>, IF got[2] = Absent THEN N("0%") ELSE CssText(got[2]))
CssBorderImage(name, ts) ==
  LET subs == WebStyles[name].subs
      got == CssGathered(WebStyles[name].syntax.items, ts)
      Slashed(parts) ==
        LET at == {i \in DOMAIN parts : parts[i] = CssChar(47)}
            first == CHOOSE i \in at : \A j \in at : i <= j
            last == CHOOSE i \in at : \A j \in at : i >= j
        IN IF at = {} THEN <<parts>> ELSE IF first = last THEN <<SubSeq(parts, 1, first - 1), WebFrom(parts, first + 1)>> ELSE <<SubSeq(parts, 1, first - 1), SubSeq(parts, first + 1, last - 1), WebFrom(parts, last + 1)>>
      sized == Slashed(got[2])
      Sized == [sub \in {subs[i + 1] : i \in {j \in DOMAIN sized : sized[j] # <<>>}} |-> CssText(CssShortest(sub, sized[(CHOOSE i \in DOMAIN sized : subs[i + 1] = sub)]))]
      texts == (IF got[1] = Absent THEN <<>> ELSE subs[1] :> CssText(got[1])) @@ (IF got[2] = Absent THEN <<>> ELSE Sized) @@ (IF got[3] = Absent THEN <<>> ELSE subs[5] :> CssText(CssShortest(subs[5], got[3])))
               @@ (IF name = N("border-image") THEN <<>> ELSE IF got[4] = Absent THEN <<>> ELSE subs[6] :> CssText(got[4]))
  IN IF got = Absent THEN Absent ELSE CssExpand(name, texts)
CssFont(name, ts) ==
  LET group == WebStyles[name].syntax.items[1].items
      lead == group[1].item.items
      leads == <<[i |-> 1, got |-> [k \in DOMAIN lead |-> Absent]]>>
      heads == CssGather(lead, ts, 1, [k \in DOMAIN lead |-> Absent], FALSE) \o leads
      Onward(head) == ConcatMap(CssPropertyMatches(N("font-size"), ts, head.i), LAMBDA size : IF size.i = head.i THEN <<>> ELSE <<[head |-> head, size |-> size]>>)
      Finish(one) ==
        LET isLined == CssIsChar(ts, one.size.i, 47)
            lines == IF isLined THEN CssPropertyMatches(N("line-height"), ts, one.size.i + 1) ELSE <<[i |-> one.size.i, v |-> Absent]>>
            family(line) == CssOnlyProperty(N("font-family"), SubSeq(ts, line.i, Len(ts)))
            fit == SelectSeq(lines, LAMBDA line : line.i <= Len(ts) /\ (~isLined \/ line.i > one.size.i + 1) /\ family(line) # Absent)
            texts == CssGotTexts(<<N("font-style"), N("font-variant"), N("font-weight"), N("font-width")>>, one.head.got)
        IN IF fit = <<>> THEN <<>>
           ELSE <<texts @@ (N("font-size") :> CssText(one.size.v)) @@ (N("font-family") :> family(fit[1])) @@ (IF isLined THEN N("line-height") :> CssText(fit[1].v) ELSE <<>>)>>
      done == ConcatMap(ConcatMap(heads, Onward), Finish)
  IN IF done = <<>> THEN Absent ELSE CssExpand(name, done[1])
CssFontVariant(name, ts) ==
  LET subs == WebStyles[name].subs
      items == [i \in DOMAIN subs |-> [k |-> "property", name |-> subs[i]]]
      got == CssGathered(items, ts)
      isPlain == \E i \in DOMAIN ts : CssIsWord(ts, i, N("normal")) \/ CssIsWord(ts, i, N("none"))
  IN CASE Len(ts) = 1 /\ CssIsWord(ts, 1, N("normal")) -> CssExpand(name, <<>>)
       [] Len(ts) = 1 /\ CssIsWord(ts, 1, N("none")) -> CssExpand(name, N("font-variant-ligatures") :> N("none"))
       [] isPlain \/ got = Absent -> Absent
       [] OTHER -> CssExpand(name, CssGotTexts(subs, got))
CssPageBreaks == {N("page-break-before"), N("page-break-after"), N("page-break-inside")}
CssWhiteSpace(name, ts) ==
  LET word == IF Len(ts) = 1 /\ ts[1].t = "ident" THEN WebLower(ts[1].v) ELSE <<>>
      Of(collapse, wrap) == <<[name |-> N("white-space-collapse"), value |-> collapse], [name |-> N("text-wrap-mode"), value |-> wrap], [name |-> N("white-space-trim"), value |-> N("none")]>>
      subs == WebStyles[name].subs
      got == CssGathered([i \in DOMAIN subs |-> [k |-> "property", name |-> subs[i]]], ts)
  IN CASE word = N("normal") -> Of(N("collapse"), N("wrap")) [] word = N("pre") -> Of(N("preserve"), N("nowrap")) [] word = N("pre-wrap") -> Of(N("preserve"), N("wrap"))
       [] word = N("pre-line") -> Of(N("preserve-breaks"), N("wrap")) [] got = Absent -> Absent
       [] OTHER -> CssExpand(name, CssGotTexts(subs, got))
\* The shorthands of lists, whose layers each give every property a value.
CssLayerItem(name, isLast) ==
  CASE name = N("animation") -> CssTypes["single-animation"].items
    [] name = N("transition") -> CssTypes["single-transition"].items
    [] name = N("background") -> IF isLast THEN CssTypes["final-bg-layer"].items ELSE CssTypes["bg-layer"].items
    [] name = N("mask") -> CssTypes["mask-layer"].items
    [] OTHER -> [i \in DOMAIN WebStyles[name].subs |-> [k |-> "property", name |-> WebStyles[name].subs[i]]]
CssLayerNames(name) ==
  CASE name = N("animation") -> <<N("animation-duration"), N("animation-timing-function"), N("animation-delay"), N("animation-iteration-count"), N("animation-direction"), N("animation-fill-mode"), N("animation-play-state"), N("animation-name"), N("animation-timeline")>>
    [] name = N("transition") -> <<N("transition-property"), N("transition-duration"), N("transition-timing-function"), N("transition-delay"), N("transition-behavior")>>
    [] name = N("background") -> <<N("background-image"), N("background-position"), N("background-repeat"), N("background-attachment"), N("background-origin"), N("background-clip"), N("background-color")>>
    [] name = N("mask") -> <<N("mask-image"), N("mask-position"), N("mask-repeat"), N("mask-origin"), N("mask-clip"), N("mask-composite"), N("mask-mode")>>
    [] OTHER -> WebStyles[name].subs
CssTimelines == {N("scroll-timeline"), N("view-timeline"), N("pointer-timeline")}
CssLayer(name, ts, isLast) ==
  LET given == CssLayerItem(name, isLast)
      order == IF name = N("transition") THEN <<2, 3, 4, 5, 1>> ELSE [k \in DOMAIN given |-> k]
      names == CssLayerNames(name)
      got == CssGathered([k \in DOMAIN order |-> given[order[k]]], ts)
      place == CssJoinGot(<<got[2]>>, 1)
      cut == {i \in DOMAIN place : place[i] = CssChar(47)}
      i == CHOOSE i \in cut : TRUE
      isSized == name \in {N("background"), N("mask")} /\ cut # {}
      sized == (names[2] :> CssText(SubSeq(place, 1, i - 1))) @@ (name \o N("-size") :> CssText(CssShortest(name \o N("-size"), WebFrom(place, i + 1))))
      texts == CssGotTexts([k \in DOMAIN order |-> names[order[k]]], got)
      isBoxed == name \in {N("background"), N("mask")} /\ got[5] = Absent /\ got[IF name = N("mask") THEN 4 ELSE 5] # Absent
      origin == name \o N("-origin")
      clip == name \o N("-clip")
      \* A clip to the border or the text without a box to place the image in takes the border box.
      isInked == name = N("background") /\ clip \in DOMAIN texts /\ origin \notin DOMAIN texts
      boxed == IF isInked THEN (origin :> N("border-box")) @@ texts ELSE IF name \in {N("background"), N("mask")} /\ origin \in DOMAIN texts /\ clip \notin DOMAIN texts THEN (clip :> texts[origin]) @@ texts ELSE texts
      \* The name of a timeline comes first.
      isLate == IF name \in CssTimelines THEN CssOnlyProperty(names[1], <<ts[1]>>) = Absent ELSE FALSE
  IN IF ts = <<>> \/ got = Absent THEN Absent ELSE IF isLate THEN Absent ELSE IF isSized THEN sized @@ boxed ELSE boxed
CssLayers(name, layers) ==
  LET subs == WebStyles[name].subs
      list == [i \in DOMAIN layers |-> CssLayer(name, layers[i], i = Len(layers))]
      One(sub) == [i \in DOMAIN list |-> IF sub \in DOMAIN list[i] THEN list[i][sub] ELSE CssInitialOf(sub)]
      Value(sub) == IF sub = N("background-color") THEN One(sub)[Len(list)] ELSE SvgJoin(One(sub), N(", "))
      isTimed == name \in {N("animation"), N("transition")}
      curves == IF isTimed THEN [i \in DOMAIN layers |-> SelectSeq(layers[i], LAMBDA token : token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) \in {N("cubic-bezier"), N("linear"), N("steps")} ELSE FALSE))] ELSE <<>>
      Typed(sub) == SvgJoin([i \in DOMAIN list |-> IF Len(curves[i]) = 1 THEN CssRawText(curves[i]) ELSE One(sub)[i]], N(", "))
      Each(sub) == IF WebHasLonghands(sub) THEN WebStyleValue(sub, CssTokensOf(SvgJoin([i \in DOMAIN list |-> IF sub \in DOMAIN list[i] THEN list[i][sub] ELSE N("0% 0%")], N(", ")))) ELSE <<[name |-> sub, value |-> Value(sub)] @@ (IF isTimed /\ sub = name \o N("-timing-function") THEN [typed |-> Typed(sub)] ELSE <<>>)>>
  IN IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE ConcatMap(subs, Each)
\* A grid template (CSS Grid §7.4 and §7.8).
CssGrid(name, ts, slashes) ==
  LET rows == CssOnlyProperty(N("grid-template-rows"), slashes[1])
      columns == IF Len(slashes) = 2 THEN CssOnlyProperty(N("grid-template-columns"), slashes[2]) ELSE Absent
      hasStrings == \E i \in DOMAIN slashes[1] : slashes[1][i].t = "string"
      areas == SelectSeq(slashes[1], LAMBDA token : token.t = "string")
      FlowAt(i) == \E k \in DOMAIN slashes[i] : CssIsWord(slashes[i], k, N("auto-flow"))
      flow(i) == LET dense == \E k \in DOMAIN slashes[i] : CssIsWord(slashes[i], k, N("dense")) IN IF i = 1 THEN IF dense THEN N("dense") ELSE N("row") ELSE N("column") \o (IF dense THEN N(" dense") ELSE <<>>)
      left(i) == SelectSeq(slashes[i], LAMBDA token : ~(token.t = "ident" /\ WebLower(token.v) \in {N("auto-flow"), N("dense")}))
      auto(i) == IF left(i) = <<>> THEN N("auto") ELSE CssOnlyProperty(IF i = 1 THEN N("grid-auto-rows") ELSE N("grid-auto-columns"), left(i))
      Two(a, b) == [i \in 1..2 |-> IF i = 1 THEN a ELSE b]
      fromRows == CssOnlyProperty(N("grid-template-columns"), slashes[2])
      sizes == CssAreaRows(slashes[1], 1, TRUE, <<>>)
  IN CASE Len(ts) = 1 /\ CssIsWord(ts, 1, N("none")) -> CssExpand(name, <<>>)
       [] name = N("grid") /\ Len(slashes) = 2 /\ FlowAt(1) ->
            IF auto(1) = Absent \/ fromRows = Absent THEN Absent ELSE CssExpand(name, (N("grid-auto-flow") :> flow(1)) @@ (N("grid-auto-rows") :> auto(1)) @@ (N("grid-template-columns") :> fromRows))
       [] name = N("grid") /\ Len(slashes) = 2 /\ FlowAt(2) ->
            IF auto(2) = Absent \/ rows = Absent THEN Absent ELSE CssExpand(name, (N("grid-auto-flow") :> flow(2)) @@ (N("grid-auto-columns") :> auto(2)) @@ (N("grid-template-rows") :> rows))
       [] hasStrings ->
            LET text == CssOnlyProperty(N("grid-template-areas"), areas)
                isExplicit == \A i \in DOMAIN slashes[Len(slashes)] : ~(slashes[Len(slashes)][i].t = "function" /\ WebLower(slashes[Len(slashes)][i].v) = N("repeat")) /\ ~CssIsWord(slashes[Len(slashes)], i, N("none"))
                row == CssOnlyProperty(N("grid-template-rows"), sizes)
            IN IF Len(slashes) > 2 \/ ~isExplicit \/ text = Absent \/ sizes = Absent \/ row = Absent \/ (Len(slashes) = 2 /\ columns = Absent) THEN Absent
               ELSE CssExpand(name, (N("grid-template-areas") :> text) @@ (N("grid-template-rows") :> row) @@ (IF columns = Absent THEN <<>> ELSE N("grid-template-columns") :> columns))
       [] Len(slashes) # 2 \/ rows = Absent \/ columns = Absent -> Absent
       [] OTHER -> CssExpand(name, (N("grid-template-rows") :> rows) @@ (N("grid-template-columns") :> columns))
\* The row sizes of area strings, with auto for a string that has none.
CssAreaRows(ts, i, isStart, acc) ==
  LET auto == [t |-> "ident", v |-> N("auto")]
      hasSize == i < Len(ts) /\ ts[i + 1].t \notin {"string", "block"}
  IN CASE i > Len(ts) -> acc
       [] ts[i].t = "string" -> CssAreaRows(ts, IF hasSize THEN i + 2 ELSE i + 1, FALSE, Append(acc, IF hasSize THEN ts[i + 1] ELSE auto))
       [] ts[i].t = "block" ->
            \* Names that end a row can stand beside those that start the next one.
            LET isJoined == acc # <<>> /\ (IF acc # <<>> THEN acc[Len(acc)].t = "block" ELSE FALSE)
                isBetween == i > 2 /\ i < Len(ts) /\ (IF i > 2 /\ i < Len(ts) THEN ts[i + 1].t = "string" ELSE FALSE)
            IN IF isJoined /\ ~isBetween THEN Absent ELSE CssAreaRows(ts, i + 1, FALSE, IF isJoined THEN [acc EXCEPT ![Len(acc)].args = @ \o ts[i].args] ELSE Append(acc, ts[i]))
       [] OTHER -> Absent

WebStyleName(name) == LET lower == WebLower(name) IN
  IF WebIsCustomStyle(name) THEN name ELSE IF lower \in DOMAIN WebStyles THEN IF WebStyles[lower].alias # <<>> THEN WebStyles[lower].alias ELSE lower ELSE lower
WebStyleParsed(name, units, isQuirky) ==
  IF WebIsCustomStyle(name) THEN CssCustomValue(name, CssTokensOf(units), units) ELSE WebStyleValue(name, IF isQuirky THEN CssQuirkValue(name, CssTokensOf(units)) ELSE CssTokensOf(units))
CssCustomValue(name, tokens, units) ==
  LET ts == CssTrim(tokens) IN IF CssIsBroken(ts) \/ ~CssAreWellVars(ts) THEN Absent ELSE <<[name |-> name, value |-> IF Len(ts) = 1 /\ CssIsWide(ts[1]) THEN WebLower(ts[1].v) ELSE IF CssIsOpen(ts, units) THEN CssRawText(ts) ELSE WebStrip(units)]>>
\* Whether a value's text ends within a token, which what follows would then belong to.
CssIsOpen(ts, units) == IF ts = <<>> THEN FALSE ELSE "isOpen" \in DOMAIN ts[Len(ts)] \/ (units[Len(units)] = 92 /\ CssEndsOpen(units, Len(units) - 1))
CssEndsOpen(units, i) == IF i = 0 THEN TRUE ELSE IF units[i] = 92 THEN ~CssEndsOpen(units, i - 1) ELSE TRUE
CssIsTorn(ts) == \E i \in DOMAIN ts : ts[i].t = "other" \/ (ts[i].t = "char" /\ ts[i].v \in {41, 93, 125}) \/ (ts[i].t \in {"function", "block"} /\ CssIsTorn(ts[i].args))
CssIsBroken(ts) == CssIsTorn(ts) \/ \E i \in DOMAIN ts : CssIsChar(ts, i, 33) \/ CssIsChar(ts, i, 59)

\* Parses a declaration block.
WebStyleEnd(in, i) == IF i > Len(in) THEN i ELSE IF in[i] = 59 THEN i ELSE WebStyleEnd(in, CssToken(in, i).i)
\* Where an at-rule that a declaration block skips ends: at its block or a semicolon.
WebAtEnd(in, i) == IF i > Len(in) THEN i ELSE IF in[i] = 59 THEN i ELSE IF in[i] = 123 THEN CssToken(in, i).i - 1 ELSE WebAtEnd(in, CssToken(in, i).i)
WebStyleBlock(units) == WebStyleParse(CssPrepared(units), 1, FALSE, <<>>)
\* What quirks mode adds to a value: lengths without a unit (CSS Values 4 §C) and colors without a # (CSS Color 4 §B).
CssQuirkColors == {N("background-color"), N("border-color"), N("border-top-color"), N("border-right-color"), N("border-bottom-color"), N("border-left-color"), N("color")}
CssQuirkLengths ==
  {N("background-position"), N("border-spacing"), N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width"), N("border-width"), N("bottom"), N("clip"), N("font-size"),
   N("height"), N("left"), N("letter-spacing"), N("margin-right"), N("margin-left"), N("margin-top"), N("margin-bottom"), N("margin"), N("max-height"), N("max-width"), N("min-height"), N("min-width"),
   N("padding-top"), N("padding-right"), N("padding-bottom"), N("padding-left"), N("padding"), N("right"), N("text-indent"), N("top"), N("vertical-align"), N("width"), N("word-spacing")}
CssQuirkValue(name, ts) ==
  LET Length(token) ==
        CASE token.t = "number" -> [t |-> "dimension", raw |-> token.raw, v |-> N("px"), value |-> token.value, isSigned |-> token.isSigned]
          [] token.t = "function" /\ name = N("clip") -> IF WebLower(token.v) = N("rect") THEN [token EXCEPT !.args = CssQuirkValue(N("width"), @)] ELSE token
          [] OTHER -> token
      Color(token) ==
        LET isWhole == token.t \in {"number", "dimension"} /\ (IF token.t \in {"number", "dimension"} THEN token.value # Absent ELSE FALSE)
            digits == WebFrom(token.raw, WebFirstOf(token.raw, 49..57, 1))
            told == (IF token.raw[1] = 45 THEN <<45>> ELSE <<>>) \o (IF digits = <<>> THEN <<48>> ELSE digits) \o (IF token.t = "dimension" THEN token.v ELSE <<>>)
        IN IF isWhole THEN IF Len(told) > 6 THEN token ELSE [t |-> "digits", v |-> Repeat(48, 6 - Len(told)) \o told] ELSE IF token.t = "ident" THEN IF Len(token.v) \in {3, 6} /\ \A i \in DOMAIN token.v : token.v[i] \in WebHexDigits THEN [t |-> "digits", v |-> token.v] ELSE token ELSE token
  IN CASE name \in CssQuirkLengths -> [i \in DOMAIN ts |-> Length(ts[i])] \o <<>>
       [] name \in CssQuirkColors -> [i \in DOMAIN ts |-> Color(ts[i])] \o <<>>
       [] OTHER -> ts
\* A declaration's tokens as quirks mode reads them.
CssQuirkRead(tokens) ==
  LET first == CssPast(tokens, 1)
      colon == CssPast(tokens, first + 1)
  IN IF ~CssIsType(tokens, first, "ident") \/ ~CssIsChar(tokens, colon, 58) THEN tokens ELSE SubSeq(tokens, 1, colon) \o CssQuirkValue(WebLower(tokens[first].v), SubSeq(tokens, colon + 1, Len(tokens)))
WebStyleParse(in, i, isQuirky, acc) ==
  LET start == IF i > Len(in) THEN i ELSE CssSkipSpace(in, i)
      end == IF in[start] = 64 THEN WebAtEnd(in, start) ELSE WebStyleEnd(in, start)
      read == CssTokens(SubSeq(in, i, end - 1), 1, 0, <<>>).v
  IN IF start > Len(in) THEN acc ELSE WebStyleParse(in, end + 1, isQuirky, WebStyleRead(IF isQuirky THEN CssQuirkRead(read) ELSE read, SubSeq(in, i, end - 1), acc))
WebStyleRead(tokens, text, acc) ==
  LET one == CssDeclaration(tokens, text)
      name == WebStyleName(one.name)
      found == IF WebIsCustomStyle(name) THEN CssCustomValue(name, one.value, one.text) ELSE WebStyleValue(name, one.value)
  IN IF one = Absent THEN acc ELSE IF name \notin DOMAIN WebStyles /\ ~WebIsCustomStyle(name) THEN acc
     ELSE IF found = Absent THEN acc ELSE WebStyleAddEach(acc, IF CssHasSubstitution(one.value) THEN CssKept(found, one.text) ELSE found, one.isImportant)
\* A value with substitutions keeps its text.
CssKept(found, text) == [i \in DOMAIN found |-> IF found[i].value = <<>> /\ "from" \in DOMAIN found[i] THEN [found[i] EXCEPT !.from.value = text] ELSE [found[i] EXCEPT !.value = text]]
\* A declaration as [name, value, text, isImportant], or Absent (CSS Syntax §5.4.6).
CssDeclaration(tokens, text) ==
  LET first == CssPast(tokens, 1)
      colon == CssPast(tokens, first + 1)
      rest == CssTrim(SubSeq(tokens, colon + 1, Len(tokens)))
      last == Len(rest)
      bang == IF last > 1 /\ rest[last - 1].t = "space" THEN last - 2 ELSE last - 1
      isImportant == bang >= 1 /\ CssIsWord(rest, last, N("important")) /\ CssIsChar(rest, bang, 33)
      value == IF isImportant THEN CssTrim(SubSeq(rest, 1, bang - 1)) ELSE rest
      at == CHOOSE i \in DOMAIN text : text[i] = 58 /\ \A j \in 1..(i - 1) : text[j] # 58
      marks == {i \in DOMAIN text : text[i] = 33}
      mark == CHOOSE i \in marks : \A j \in marks : i >= j
      isMixed == Len(value) > 1 /\ (\E i \in DOMAIN value : value[i].t = "block" /\ value[i].v = 123) /\ ~WebIsCustomStyle(tokens[first].v)
  IN IF ~CssIsType(tokens, first, "ident") \/ ~CssIsChar(tokens, colon, 58) THEN Absent ELSE IF isMixed THEN Absent
     ELSE [name |-> tokens[first].v, value |-> value, isImportant |-> isImportant, text |-> CssUncommented(SubSeq(text, at + 1, IF isImportant THEN mark - 1 ELSE Len(text)))]
\* A text without the comments and spaces around it.
CssUncommented(units) ==
  LET start == CssSkipBlank(units, 1) IN IF FetchFind(units, N("/*"), 1) = 0 THEN WebStrip(units) ELSE SubSeq(units, start, CssLastEnd(units, start, start - 1))
CssSkipBlank(in, i) ==
  LET close == FetchFind(in, N("*/"), i + 2) IN
  IF i > Len(in) THEN i ELSE IF in[i] \in {9, 10, 32} THEN CssSkipBlank(in, i + 1) ELSE IF FetchAt(in, i, 2) # N("/*") THEN i ELSE IF close = 0 THEN Len(in) + 1 ELSE CssSkipBlank(in, close + 2)
\* Where the last token of a text ends.
CssLastEnd(in, i, end) ==
  LET next == CssSkipBlank(in, i)
      after == CssToken(in, next).i
  IN IF next > Len(in) THEN end ELSE CssLastEnd(in, after, after - 1)
CssDeclared(one, isImportant) == [name |-> one.name, value |-> one.value, important |-> isImportant, from |-> IF "from" \in DOMAIN one THEN one.from ELSE Absent, exact |-> IF "exact" \in DOMAIN one THEN one.exact ELSE Absent,
                                  typed |-> IF "typed" \in DOMAIN one THEN one.typed ELSE Absent]
WebStyleAddEach(block, found, isImportant) ==
  IF found = <<>> THEN block ELSE
  LET name == Head(found).name
      isKept == ~isImportant /\ \E i \in DOMAIN block : block[i].name = name /\ block[i].important
      others == SelectSeq(block, LAMBDA one : one.name # name)
  IN WebStyleAddEach(IF isKept THEN block ELSE Append(others, CssDeclared(Head(found), isImportant)), Tail(found), isImportant)

\* Serializes a declaration block.
WebStyleFind(block, name) ==
  LET found == {i \in DOMAIN block : block[i].name = name} IN IF found = {} THEN Absent ELSE block[CHOOSE i \in found : TRUE]
WebStyleJoined(values) ==
  LET n == Len(values)
      least == CASE \A i \in 2..n : values[i] = values[1] -> 1
                 [] n = 4 /\ values[1] = values[3] /\ values[2] = values[4] -> 2
                 [] n = 4 /\ values[2] = values[4] -> 3
                 [] OTHER -> n
  IN SvgJoin(SubSeq(values, 1, least), <<32>>)
\* A shorthand's value from its longhands, which is empty where it has none.
WebStyleShort(block, name) ==
  LET style == WebStyles[name]
      \* A property that a system font sets has that font's value (CSS Fonts 4 §2.7), and no text of its own.
      IsSystem(one) == name # N("font") /\ (IF one = Absent THEN FALSE ELSE IF one.from = Absent THEN FALSE ELSE one.from.name = N("font") /\ 40 \notin Range(one.from.value))
      Told(one) ==
        IF IsSystem(one) THEN [one EXCEPT !.value = CssSystemFont(one.name), !.from = Absent] ELSE one
      parts == [i \in DOMAIN style.longhands |-> Told(WebStyleFind(block, style.longhands[i]))]
      resets == ConcatMap(style.resets, LAMBDA reset : [i \in DOMAIN CssInitially(reset) |-> CssInitially(reset)[i]])
      wide == {i \in DOMAIN parts : parts[i].value \in WebStyleWide}
      from == parts[1].from
      IsReset(one) == LET now == WebStyleFind(block, one.name) IN now # Absent /\ (IF now = Absent THEN FALSE ELSE now.value = one.value)
  IN CASE Len(block) < Len(style.longhands) -> <<>>
       [] \E i \in DOMAIN parts : parts[i] = Absent -> <<>>
       [] \A i \in DOMAIN parts : IsSystem(WebStyleFind(block, style.longhands[i])) -> <<>>
       [] \E i \in DOMAIN parts : parts[i].important # parts[1].important -> <<>>
       [] \E i \in DOMAIN parts : parts[i].from # Absent -> IF (\A i \in DOMAIN parts : parts[i].from = from) /\ from.name = name THEN from.value ELSE <<>>
       [] wide = {} /\ name = N("all") -> <<>>
       [] wide # {} -> IF \A i \in DOMAIN parts : parts[i].value = parts[1].value THEN parts[1].value ELSE <<>>
       [] name = N("border") /\ \E sub \in Range(style.subs) : LET sides == WebStyles[sub].longhands IN \E i \in DOMAIN sides : WebStyleFind(block, sides[i]).value # WebStyleFind(block, sides[1]).value -> <<>>
       [] \E i \in DOMAIN parts : CssHasSubstitution(CssTokensOf(parts[i].value)) -> <<>>
       [] \E i \in DOMAIN resets : ~IsReset(resets[i]) -> <<>>
       [] OTHER -> CssShortText(name, [sub \in Range(style.subs) |-> IF WebHasLonghands(sub) THEN WebStyleShort(block, sub) ELSE Told(WebStyleFind(block, sub)).value])
CssShortText(name, values) ==
  LET style == WebStyles[name]
      subs == style.subs
      list == [i \in DOMAIN subs |-> values[subs[i]]]
      items == style.syntax.items
      order == IF style.syntax.k = "some" THEN [k \in DOMAIN items |-> CssSubOf(name, items, k)] ELSE subs
      IsPlain(sub) == values[sub] = CssText(IF WebHasLonghands(sub) THEN <<>> ELSE <<[t |-> "raw", v |-> CssInitialOf(sub)]>>) \/ (WebHasLonghands(sub) /\ values[sub] = CssInitialOf(WebStyles[sub].longhands[1]))
      told == SelectSeq(order, LAMBDA sub : ~IsPlain(sub) \/ (name = N("list-style") /\ sub = N("list-style-position") /\ values[N("list-style-type")] \in {N("inside"), N("outside")}))
      Told == IF told = <<>> THEN values[order[1]] ELSE SvgJoin([i \in DOMAIN told |-> values[told[i]]], <<32>>)
      Pair == IF list[1] = list[2] THEN list[1] ELSE list[1] \o <<32>> \o list[2]
  IN CASE \E i \in DOMAIN list : list[i] = <<>> -> <<>>
       [] style.isBox \/ name = N("inset") -> WebStyleJoined(list)
       [] name \in {N("border-block"), N("border-inline")} -> IF list[1] = list[2] THEN list[1] ELSE <<>>
       [] name \in DOMAIN CssPairs -> Pair
       [] name = N("glyph-orientation-vertical") -> CASE list[1] = N("mixed") -> N("auto") [] list[1] = N("upright") -> N("0deg") [] OTHER -> N("90deg")
       [] name = N("marker") -> IF list[1] = list[2] /\ list[2] = list[3] THEN list[1] ELSE <<>>
       [] name \in {N("grid-row"), N("grid-column"), N("grid-area")} -> CssAreaText(list)
       [] name = N("background-position") ->
            LET x == CssListItems(list[1])
                y == CssListItems(list[2])
            IN IF Len(x) # Len(y) THEN <<>> ELSE SvgJoin([i \in DOMAIN x |-> x[i] \o <<32>> \o y[i]], N(", "))
       [] name = N("container") -> IF list[2] = N("normal") THEN list[1] ELSE list[1] \o N(" / ") \o list[2]
       [] name = N("border-radius") -> CssRadiusText(list)
       [] name = N("flex") -> SvgJoin(list, <<32>>)
       [] name = N("font") -> CssFontText(values)
       [] name = N("font-variant") ->
            LET kept == SelectSeq(list, LAMBDA value : value # N("normal")) IN IF kept = <<>> THEN N("normal") ELSE IF \E i \in DOMAIN kept : kept[i] = N("none") THEN IF Len(kept) = 1 THEN N("none") ELSE <<>> ELSE SvgJoin(kept, <<32>>)
       [] name = N("font-synthesis") -> LET on == SelectSeq(subs, LAMBDA sub : values[sub] # N("none")) IN IF on = <<>> THEN N("none") ELSE SvgJoin([i \in DOMAIN on |-> IF values[on[i]] = N("oblique-only") THEN values[on[i]] ELSE SubSeq(on[i], 16, Len(on[i]))], <<32>>)
       [] name \in {N("animation"), N("transition"), N("background"), N("mask"), N("scroll-timeline"), N("view-timeline"), N("pointer-timeline")} -> CssLayersText(name, values)
       [] name = N("border-image") -> CssBorderImageText(list)
       [] name = N("vertical-align") -> LET kept == SelectSeq(<<values[N("baseline-source")], values[N("alignment-baseline")], values[N("baseline-shift")]>>, LAMBDA value : value \notin {N("auto"), N("baseline"), N("0"), N("0px")}) IN IF kept = <<>> THEN N("baseline") ELSE SvgJoin(kept, <<32>>)
       [] CssWayOf(name) # Absent -> CssAsWayText(CssWayOf(name), name, values, list)
       [] name = N("columns") ->
            LET kept == SelectSeq(<<values[N("column-width")], values[N("column-count")]>>, LAMBDA value : value # N("auto"))
                main == IF kept = <<>> THEN N("auto") ELSE SvgJoin(kept, <<32>>)
            IN IF values[N("column-height")] = N("auto") THEN main ELSE main \o N(" / ") \o values[N("column-height")]
       [] name = N("white-space") ->
            LET isKept == list[3] = N("none")
                kept == SelectSeq(<<1, 2, 3>>, LAMBDA i : list[i] # <<N("collapse"), N("wrap"), N("none")>>[i])
            IN CASE isKept /\ list[1] = N("preserve") -> IF list[2] = N("wrap") THEN N("pre-wrap") ELSE N("pre") [] isKept /\ list[1] = N("preserve-breaks") /\ list[2] = N("wrap") -> N("pre-line")
                 [] kept = <<>> -> N("normal") [] OTHER -> SvgJoin([i \in DOMAIN kept |-> list[kept[i]]], <<32>>)
       [] name = N("text-box") ->
            LET kept == SelectSeq(<<1, 2>>, LAMBDA i : IF i = 2 THEN list[2] # N("auto") ELSE list[1] # N("trim-both") \/ list[2] = N("auto"))
            IN IF list = <<N("none"), N("auto")>> THEN N("normal") ELSE SvgJoin([i \in DOMAIN kept |-> list[kept[i]]], <<32>>)
       [] name \in CssPageBreaks -> IF list[1] = N("page") THEN N("always") ELSE IF list[1] \in {N("auto"), N("left"), N("right"), N("avoid")} THEN list[1] ELSE <<>>
       [] name = N("position-try") -> IF list[1] = N("normal") THEN list[2] ELSE SvgJoin(list, <<32>>)
       [] name \in {N("grid-template"), N("grid")} -> CssGridText(name, values)
       [] style.syntax.k = "some" -> Told
       [] OTHER -> WebStopWhere("the value of a CSS shorthand of this kind")
CssAreaText(list) == SvgJoin(CssAreaShorter(list, IF Len(list) = 2 THEN 1 ELSE 2), N(" / "))
CssAreaShorter(values, second) ==
  LET n == Len(values)
      value == values[IF n = 4 THEN second ELSE 1]
      ts == CssTokensOf(value)
      implied == IF Len(ts) = 1 /\ ts[1].t = "ident" THEN value ELSE N("auto")
  IN IF n = 1 THEN values ELSE IF values[n] = implied THEN CssAreaShorter(SubSeq(values, 1, n - 1), second) ELSE values
CssRadiusText(list) ==
  LET Corner(i) == LET words == CssNoSpace(CssTokensOf(list[i])) IN IF Len(words) = 2 THEN <<CssTokenText(words[1]), CssTokenText(words[2])>> ELSE <<list[i], list[i]>>
      x == WebStyleJoined([i \in DOMAIN list |-> Corner(i)[1]] \o <<>>)
      y == WebStyleJoined([i \in DOMAIN list |-> Corner(i)[2]] \o <<>>)
  IN IF x = y THEN x ELSE x \o N(" / ") \o y
CssFontText(values) ==
  LET stretch == LET given == values[N("font-width")]
                     named == {word \in DOMAIN CssWidths : CssWidths[word] \o <<37>> = given}
                 IN IF named = {} THEN given ELSE CHOOSE word \in named : TRUE
      Told(sub) == IF sub = N("font-width") THEN stretch ELSE IF values[sub] = N("400") THEN N("normal") ELSE values[sub]
      Kept(sub) == Told(sub) # N("normal")
      lead == SelectSeq(<<N("font-style"), N("font-variant"), N("font-weight"), N("font-width")>>, Kept)
      line == values[N("line-height")]
      head == ConcatMap(lead, LAMBDA sub : Told(sub) \o <<32>>)
  IN IF values[N("font-variant")] \notin {N("normal"), N("small-caps")} \/ stretch \notin DOMAIN CssWidths THEN <<>>
     ELSE head \o values[N("font-size")] \o (IF line = N("normal") THEN <<>> ELSE N(" / ") \o line) \o <<32>> \o values[N("font-family")]
CssBorderImageText(list) ==
  LET width == IF list[3] = <<49>> THEN <<>> ELSE N(" / ") \o list[3]
      sized == list[2] \o width \o (IF list[4] = <<48>> THEN <<>> ELSE (IF width = <<>> THEN N(" /") ELSE <<>>) \o N(" / ") \o list[4])
      kept == SelectSeq(<<IF list[1] = N("none") THEN <<>> ELSE list[1], IF sized = N("100%") THEN <<>> ELSE sized, IF list[5] = N("stretch") THEN <<>> ELSE list[5]>>, LAMBDA text : text # <<>>)
  IN IF kept = <<>> THEN N("none") ELSE SvgJoin(kept, <<32>>)
CssListItems(text) == LET parts == CssCommas(CssTokensOf(text)) IN [i \in DOMAIN parts |-> CssRawText(parts[i])]
CssLayersText(name, values) ==
  LET names == IF name = N("animation") THEN <<N("animation-duration"), N("animation-timing-function"), N("animation-delay"), N("animation-iteration-count"), N("animation-direction"), N("animation-fill-mode"), N("animation-play-state"), N("animation-name"), N("animation-timeline")>> ELSE CssLayerNames(name)
      size == name \o N("-size")
      isPlaced == name \in {N("background"), N("mask")}
      lists == [sub \in DOMAIN values |-> CssListItems(values[sub])]
      count == Len(lists[names[IF name = N("animation") THEN 8 ELSE 1]])
      isEven == \A sub \in DOMAIN lists : sub = N("background-color") \/ Len(lists[sub]) = count
      Initially(sub) == IF WebHasLonghands(sub) THEN N("0% 0%") ELSE CssInitialOf(sub)
      Item(sub, i) ==
        LET value == lists[sub][i]
            origin == name \o N("-origin")
            clip == name \o N("-clip")
            isSized == isPlaced /\ lists[size][i] # Initially(size)
            isBoxed == isPlaced /\ (lists[origin][i] # Initially(origin) \/ lists[clip][i] # Initially(clip))
            isDelayed == name \in {N("animation"), N("transition")} /\ lists[name \o N("-delay")][i] # N("0s")
            \* A keyframes name that a longhand before it would take.
            isUnclear == name = N("animation") /\ sub \notin {N("animation-name"), N("animation-timeline")} /\ (IF name = N("animation") THEN lists[N("animation-name")][i] # N("none") /\ WebStyleValue(sub, CssTokensOf(lists[N("animation-name")][i])) # Absent ELSE FALSE)
        IN CASE sub = N("background-color") -> IF i = count /\ values[sub] # CssInitialOf(sub) THEN <<values[sub]>> ELSE <<>>
             [] isPlaced /\ sub = names[2] -> IF isSized THEN <<value \o N(" / ") \o lists[size][i]>> ELSE IF value = Initially(sub) THEN <<>> ELSE <<value>>
             [] isPlaced /\ sub = origin -> IF isBoxed /\ ~(value = N("border-box") /\ lists[clip][i] \in {N("no-clip"), N("border-area"), N("text"), N("border-area text")}) THEN <<value>> ELSE <<>>
             [] isPlaced /\ sub = clip -> IF isBoxed /\ value # lists[origin][i] THEN <<value>> ELSE <<>>
             [] name \in {N("animation"), N("transition")} /\ sub = name \o N("-duration") -> IF isDelayed \/ value \notin {Initially(sub), N("0s")} THEN <<value>> ELSE <<>>
             [] name \in CssTimelines /\ sub = names[1] -> <<value>>
             [] OTHER -> IF value = Initially(sub) /\ ~isUnclear THEN <<>> ELSE <<value>>
      Layer(i) == LET kept == ConcatMap(SelectSeq(names, LAMBDA sub : sub \in DOMAIN values), LAMBDA sub : Item(sub, i)) IN IF kept = <<>> THEN IF name = N("transition") THEN N("all") ELSE N("none") ELSE SvgJoin(kept, <<32>>)
  IN IF ~isEven THEN <<>> ELSE SvgJoin([i \in 1..count |-> Layer(i)], N(", "))
CssGridText(name, values) ==
  LET rows == values[N("grid-template-rows")]
      columns == values[N("grid-template-columns")]
      areas == values[N("grid-template-areas")]
      flow == values[N("grid-auto-flow")]
      autoRows == values[N("grid-auto-rows")]
      autoColumns == values[N("grid-auto-columns")]
      isExplicit == name = N("grid-template") \/ (flow = N("row") /\ autoRows = N("auto") /\ autoColumns = N("auto"))
      isColumn == flow \in {N("column"), N("column dense")}
      Dense == IF flow \in {N("row dense"), N("column dense"), N("dense")} THEN N("auto-flow dense") ELSE N("auto-flow")
      Sized(text) == IF text = N("auto") THEN <<>> ELSE <<32>> \o text
      strings == CssTokensOf(areas)
      sizes == CssNoSpace(CssTokensOf(rows))
      At(i) == Cardinality({j \in 1..i : sizes[j].t # "block"})
      isListed == rows # N("none") /\ (IF sizes = <<>> THEN 0 ELSE At(Len(sizes))) = Len(CssNoSpace(strings)) /\ \A i \in DOMAIN sizes : ~(sizes[i].t = "function" /\ WebLower(sizes[i].v) = N("repeat"))
      Row(i) == IF sizes[i].t = "block" THEN CssTokenText(sizes[i]) ELSE CssTokenText(CssNoSpace(strings)[At(i)]) \o Sized(CssTokenText(sizes[i]))
  IN CASE ~isExplicit /\ areas # N("none") -> <<>>
       [] ~isExplicit /\ isColumn /\ columns = N("none") /\ autoRows = N("auto") -> rows \o N(" / ") \o Dense \o Sized(autoColumns)
       [] ~isExplicit /\ ~isColumn /\ rows = N("none") /\ autoColumns = N("auto") -> Dense \o Sized(autoRows) \o N(" / ") \o columns
       [] ~isExplicit -> <<>>
       [] areas = N("none") -> IF rows = N("none") /\ columns = N("none") THEN N("none") ELSE rows \o N(" / ") \o columns
       [] ~isListed -> <<>>
       [] OTHER -> SvgJoin([i \in DOMAIN sizes |-> Row(i)], <<32>>) \o (IF columns = N("none") THEN <<>> ELSE N(" / ") \o columns)
WebStyleText(block) == WebStyleTextFrom(block, 1, {}, <<>>)
WebStyleTextFrom(block, i, done, acc) ==
  IF i > Len(block) THEN acc ELSE
  LET one == block[i]
      shorthands == CssFacts(one.name).shorthands
      \* The preferred order leaves these out (https://drafts.csswg.org/css-sizing-4/#propdef-size).
      fitting == SelectSeq(shorthands, LAMBDA name : name \notin {N("size"), N("min-size"), N("max-size")} /\ Range(CssFacts(name).longhands) \cap done = {} /\ ~WebStyleIsMixed(block, name) /\ WebStyleShort(block, name) # <<>>)
      isShort == fitting # <<>>
      name == IF isShort THEN fitting[1] ELSE one.name
      value == IF isShort THEN WebStyleShort(block, name) ELSE one.value
      text == CssIdentText(name) \o (N(": ")) \o value \o (IF one.important THEN N(" !important;") ELSE N(";"))
      covered == Range(CssFacts(name).longhands) \cup UNION {Range(CssFacts(reset).longhands) \cup {reset} : reset \in Range(CssFacts(name).resets)}
  IN IF one.name \in done THEN WebStyleTextFrom(block, i + 1, done, acc)
     ELSE WebStyleTextFrom(block, i + 1, done \cup (IF isShort THEN covered ELSE {one.name}), IF acc = <<>> THEN text ELSE Append(acc, 32) \o text)
\* Whether a property between a shorthand's longhands sets one of them by another mapping.
WebStyleIsMixed(block, name) ==
  LET longhands == Range(CssFacts(name).longhands)
      places == {i \in DOMAIN block : block[i].name \in longhands}
      MapsUnlike(other, longhand) == /\ CssFacts(other).group # <<>> /\ CssFacts(other).group = CssFacts(longhand).group
                                  /\ CssFacts(other).isLogical # CssFacts(longhand).isLogical
  IN \E i \in DOMAIN block : /\ block[i].name \notin longhands
                             /\ (\E j \in places : j < i) /\ (\E j \in places : j > i)
                             /\ \E longhand \in longhands : MapsUnlike(block[i].name, longhand)

ElementCSSInlineStyle_get_style(s, this) == WebSame(s, this, "style", "CSSStyleProperties", [element |-> this])
\* The declarations that a style attribute gave or that its declaration block wrote, whose text can tell less.
CssInlineBlock(s, element, text) ==
  LET kept == WebSlotOr(s, element, "styleKept", Absent)
      isKept == IF kept = Absent THEN FALSE ELSE kept.text = text
  IN IF isKept THEN kept.block ELSE WebStyleParse(CssPrepared(text), 1, WebMode(s, O(s, element).slots.doc) = "quirks", <<>>)
\* Whether quirks mode has a part in what a declaration block reads.
WebStyleIsQuirky(s, this) ==
  LET slots == O(s, this).slots
      sheet == O(s, slots.rule).slots.sheet
  IN CASE "element" \in DOMAIN slots -> WebMode(s, O(s, slots.element).slots.doc) = "quirks" [] "rule" \in DOMAIN slots -> sheet # Null /\ (IF sheet = Null THEN FALSE ELSE WebSlotOr(s, sheet, "isQuirky", FALSE)) [] OTHER -> FALSE
WebStyleOf(s, this) ==
  LET slots == O(s, this).slots
      text == WebAttrOrAbsent(s, slots.element, N("style"))
  IN IF "styles" \in DOMAIN slots THEN slots.styles ELSE IF "rule" \in DOMAIN slots THEN O(s, slots.rule).slots.block ELSE IF text = Absent THEN <<>> ELSE CssInlineBlock(s, slots.element, text)
WebStyleUpdate(s, this, block) ==
  LET slots == O(s, this).slots
      kind == O(s, slots.rule).slots.k
      kept == IF kind = "page" THEN SelectSeq(block, LAMBDA one : CssIsPaged(one.name)) ELSE IF kind = "position-try" THEN SelectSeq(block, LAMBDA one : FallIsTaken(one.name)) ELSE IF kind = "keyframe" THEN SelectSeq(block, LAMBDA one : CssIsFramed(one.name)) ELSE block
      text == WebStyleText(block)
  IN IF "rule" \in DOMAIN slots THEN Ok(SetSlots(DrawnBlock(s, kept), slots.rule, [block |-> kept]), Undefined)
     ELSE Ok(WebPutStyle(s, slots.element, text, block), Undefined)
WebPutStyle(s, element, text, block) ==
  WebRestyled(s, WebPutAttr(SetSlots(s, element, [styleKept |-> [text |-> text, block |-> block]]), element, Null, Null, N("style"), text), element)
WebStyleValueOf(s, this, name) ==
  LET block == WebStyleOf(s, this)
      one == WebStyleFind(block, name)
  IN IF WebHasLonghands(name) THEN WebStyleShort(block, name) ELSE IF one = Absent THEN <<>> ELSE IF one.value = <<>> /\ WebIsCustomStyle(name) THEN <<32>> ELSE one.value
WebIsComputed(s, this) == "computed" \in DOMAIN O(s, this).slots
WebStyleGet(s, this, name) == IF WebIsComputed(s, this) THEN CssComputedGet(s, this, WebStyleName(name)) ELSE Ok(s, Str(WebStyleValueOf(s, this, WebStyleName(name))))
WebStyleSet(s, this, name, v) == CSSStyleDeclaration_setProperty(s, this, <<Str(name), v, EmptyStr>>)
\* Sets a declaration, which keeps its place where no later one of its logical group maps differently.
WebStylePut(block, one, isImportant) ==
  LET name == one.name
      found == {i \in DOMAIN block : block[i].name = name}
      at == CHOOSE i \in found : TRUE
      next == CssDeclared(one, isImportant)
      isMoved == CssFacts(name).group # <<>> /\ \E i \in (at + 1)..Len(block) :
                   /\ CssFacts(block[i].name).group = CssFacts(name).group
                   /\ CssFacts(block[i].name).isLogical # CssFacts(name).isLogical
  IN IF found = {} THEN Append(block, next) ELSE IF ~isMoved THEN [block EXCEPT ![at] = next]
     ELSE Append(SelectSeq(block, LAMBDA other : other.name # name), next)
WebStylePutEach(block, found, isImportant) ==
  IF found = <<>> THEN block ELSE WebStylePutEach(WebStylePut(block, Head(found), isImportant), Tail(found), isImportant)

CSSStyleDeclaration_get_cssText(s, this) == IF WebIsComputed(s, this) THEN Ok(s, EmptyStr) ELSE Ok(s, Str(WebStyleText(WebStyleOf(s, this))))
CSSStyleDeclaration_set_cssText(s, this, v) == IF WebIsComputed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE WebStyleUpdate(s, this, IF CssStyledKind(s, this) = "locals" THEN CssLocalBlock(v.value) ELSE WebStyleParse(CssPrepared(v.value), 1, WebStyleIsQuirky(s, this), <<>>))
\* The kind of the rule that a declaration block is of, or Absent.
CssStyledKind(s, this) == IF WebIsComputed(s, this) \/ "rule" \notin DOMAIN O(s, this).slots THEN Absent ELSE O(s, O(s, this).slots.rule).slots.k
CSSStyleDeclaration_count(s, this) == IF WebIsComputed(s, this) THEN Len(CssComputedList(s, this)) ELSE Len(WebStyleOf(s, this))
CSSStyleDeclaration_at(s, this, i) == Ok(s, Str(IF WebIsComputed(s, this) THEN CssComputedList(s, this)[i + 1] ELSE WebStyleOf(s, this)[i + 1].name))
CSSStyleDeclaration_get_length(s, this) == Ok(s, IntV(CSSStyleDeclaration_count(s, this)))
CSSStyleDeclaration_item(s, this, a) == LET r == WebItemOr(s, this, a[1]) IN IF Val(r) = Null THEN Ok(s, EmptyStr) ELSE r
CSSStyleDeclaration_get_parentRule(s, this) == Ok(s, WebSlotOr(s, this, "rule", Null))
CSSStyleDeclaration_getPropertyValue(s, this, a) == WebStyleGet(s, this, a[1].value)
CSSStyleDeclaration_getPropertyPriority(s, this, a) ==
  IF WebIsComputed(s, this) THEN Ok(s, EmptyStr) ELSE
  LET name == WebStyleName(a[1].value)
      names == IF WebHasLonghands(name) THEN WebStyles[name].longhands ELSE <<name>>
      block == WebStyleOf(s, this)
      HasBang(one) == one # Absent /\ one.important
  IN Ok(s, IF \A i \in DOMAIN names : HasBang(WebStyleFind(block, names[i])) THEN SV("important") ELSE EmptyStr)
CSSStyleDeclaration_setProperty(s, this, a) ==
  LET kind == CssStyledKind(s, this)
      name == WebStyleName(a[1].value)
      isDescriptor == kind = "font-face" \/ (kind = "page" /\ name \in DOMAIN CssDescriptorTables["@page"])
      isImportant == WebLower(a[3].value) = N("important")
      parsed == IF kind = "locals" THEN CssLocalValue(name, CssTokensOf(a[2].value), a[2].value) ELSE WebStyleParsed(name, a[2].value, WebStyleIsQuirky(s, this))
      found == IF parsed # Absent /\ CssHasSubstitution(CssTokensOf(a[2].value)) THEN CssKept(parsed, WebStrip(a[2].value)) ELSE parsed
      block == WebStyleOf(s, this)
      next == WebStylePutEach(block, found, isImportant)
  IN CASE WebIsComputed(s, this) -> WebThrow(s, "NoModificationAllowedError")
       [] isDescriptor -> IF isImportant /\ kind = "font-face" THEN Ok(s, Undefined) ELSE CssWriteDescriptor(s, this, name, a[2])
       [] kind = "locals" /\ isImportant -> Ok(s, Undefined)
       [] kind # "locals" /\ name \notin DOMAIN WebStyles /\ ~WebIsCustomStyle(name) -> Ok(s, Undefined)
       [] a[2].value = <<>> -> LET r == CSSStyleDeclaration_removeProperty(s, this, a) IN Ok(r.s, Undefined)
       [] a[3].value # <<>> /\ ~isImportant -> Ok(s, Undefined)
       [] found = Absent -> Ok(s, Undefined)
       [] next = block -> Ok(s, Undefined)
       [] OTHER -> WebStyleUpdate(s, this, next)
CSSStyleDeclaration_removeProperty(s, this, a) ==
  IF WebIsComputed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE
  LET name == WebStyleName(a[1].value)
      names == IF name \in DOMAIN WebStyles THEN {name} \cup Range(WebStyles[name].longhands) ELSE {name}
      block == WebStyleOf(s, this)
      kept == SelectSeq(block, LAMBDA one : one.name \notin names)
      value == Str(WebStyleValueOf(s, this, name))
  IN IF Len(kept) = Len(block) THEN Ok(s, value) ELSE Ok(WebStyleUpdate(s, this, kept).s, value)
CSSStyleProperties_get_cssFloat(s, this) == WebStyleGet(s, this, N("float"))
CSSStyleProperties_set_cssFloat(s, this, v) == WebStyleSet(s, this, N("float"), v)
