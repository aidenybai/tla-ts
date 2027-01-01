
\* Counters (CSS Lists 3 §4), counter styles (CSS Counter Styles 3) and the content that styles generate (CSS Content 3 §1 and §2).
\* A counter style is a table of its descriptors' tokens. Some styles have algorithms of their own, which -native names.
TallyMost == 2147483647
TallyLeast == (0 - TallyMost) - 1
TallyNegate(n) == IF n = TallyLeast THEN TallyMost ELSE 0 - n
\* The longhand East Asian styles, as the marks of a group's digits and those of the groups (https://drafts.csswg.org/css-counter-styles-3/#extended-range-optional). They drop a one before any mark for
\* "marks", also that of a whole group for "groups", and only the one of ten to nineteen for "teens".
TallyLonghand ==
  LET Of(digits, groups, drops, gap) == [digits |-> digits \o <<<<>>>>, groups |-> groups \o <<<<>>>>, drops |-> drops, gap |-> gap, hasZeros |-> FALSE]
      plain == <<<<21315>>, <<30334>>, <<21313>>>>
      full == <<<<20191>>, <<20336>>, <<25342>>>>
      simple == <<<<20159>>, <<19975>>>>
      usual == <<<<20740>>, <<33836>>>>
      Chinese(style) == [style EXCEPT !.hasZeros = TRUE]
  IN (N("simp-chinese") :> Chinese(Of(plain, simple, "teens", <<>>))) @@ (N("simp-chinese-formal") :> Chinese(Of(full, simple, "none", <<>>)))
     @@ (N("trad-chinese") :> Chinese(Of(plain, usual, "teens", <<>>))) @@ (N("trad-chinese-formal") :> Chinese(Of(full, usual, "none", <<>>)))
     @@ (N("japanese") :> Of(plain, <<<<20740>>, <<19975>>>>, "marks", <<>>)) @@ (N("japanese-formal") :> Of(<<<<38433>>, <<30334>>, <<25342>>>>, usual, "none", <<>>))
     @@ (N("korean-hangul") :> Of(<<<<52380>>, <<48177>>, <<49901>>>>, <<<<50613>>, <<47564>>>>, "none", <<32>>))
     @@ (N("korean-hanja") :> Of(plain, usual, "groups", <<32>>)) @@ (N("korean-hanja-formal") :> Of(<<<<20191>>, <<30334>>, <<25342>>>>, usual, "none", <<32>>))
TallyNatives == DOMAIN TallyLonghand \cup {N("ethiopic-numeric"), N("nko-ordinal"), N("hebrew")}
\* Styles whose symbol is an arrow that follows the writing mode (§6.3).
TallyArrows == {N("-disclosure-open"), N("-disclosure-closed")}
\* Whether a rule may define a style of a name (§3).
TallyMayDefine(name) == WebLower(name) \notin WebStyleWide \cup {N("default"), N("none"), N("decimal"), N("disc"), N("square"), N("circle"), N("disclosure-open"), N("disclosure-closed")}
TallyTable(fact) == WebFold(LAMBDA acc, one : (one.name :> CssNoSpace(CssTokensOf(one.value))) @@ acc, <<>>, fact.block)
\* A hyphen leads the name of a style of the browser that no rule may define.
TallySheet(sheet) ==
  WebFold(LAMBDA acc, fact : ((IF fact.name[1] = 45 THEN Tail(fact.name) ELSE fact.name) :> ((IF fact.name \in TallyNatives THEN N("-native") :> fact.name ELSE IF fact.name \in TallyArrows THEN N("-arrow") :> fact.name ELSE <<>>) @@ TallyTable(fact))) @@ acc, <<>>, CssLaidEach(CssEmptyLaid, CssRulesOf(sheet, FALSE), CssOuterContext).facts)
TallyHost == TallySheet(CssCounterSheet)
\* The styles that CSS Counter Styles 3 §8 takes from Ready-made Counter Styles.
TallyReady == TallySheet(CssReadySheet)
TallyName(units) == IF WebLower(units) \in CssCounterStyleNames THEN WebLower(units) ELSE units
TallyTokens(style, name) == IF name \in DOMAIN style THEN style[name] ELSE <<>>
TallySystem(style) == IF N("system") \in DOMAIN style THEN WebLower(style[N("system")][1].v) ELSE N("symbolic")
TallyIsSound(style) ==
  LET system == TallySystem(style)
      count == Len(TallyTokens(style, N("symbols")))
      hasSums == N("additive-symbols") \in DOMAIN style
  IN CASE system = N("extends") -> count = 0 /\ ~hasSums [] system = N("additive") -> hasSums [] system \in {N("alphabetic"), N("numeric")} -> count > 1 [] OTHER -> count > 0
\* The style that a name's last rule defines, as it's written, or Absent.
TallyOwn(cx, name) ==
  LET found == SelectSeq(cx.facts, LAMBDA one : IF one.k # "counter-style" THEN FALSE ELSE one.name = name /\ TallyIsSound(TallyTable(one)))
  IN IF found # <<>> THEN TallyTable(found[Len(found)]) ELSE IF name \in DOMAIN TallyHost THEN TallyHost[name] ELSE IF name \in DOMAIN TallyReady THEN TallyReady[name] ELSE Absent
\* Whether the styles that a style extends lead back to it (§3.1.7).
TallyIsLooped(cx, name, at, seen) ==
  LET own == TallyOwn(cx, at)
      next == TallyName(own[N("system")][2].v)
  IN IF own = Absent THEN FALSE ELSE IF TallySystem(own) # N("extends") THEN FALSE ELSE IF next = name THEN TRUE ELSE IF next \in seen THEN FALSE ELSE TallyIsLooped(cx, name, next, seen \cup {next})
TallyStyle(cx, name) ==
  LET own == TallyOwn(cx, name)
      base == TallyStyle(cx, IF TallyIsLooped(cx, name, name, {}) THEN N("decimal") ELSE TallyName(own[N("system")][2].v))
  IN IF own = Absent THEN TallyHost[N("decimal")] ELSE IF TallySystem(own) # N("extends") THEN own ELSE (N("system") :> TallyTokens(base, N("system"))) @@ own @@ base
\* The style that a name or symbols() gives.
TallyStyleOf(cx, token) ==
  LET args == CssNoSpace(token.args)
      hasSystem == args[1].t = "ident"
  IN IF token.t # "function" THEN TallyStyle(cx, TallyName(token.v))
     ELSE (N("system") :> (IF hasSystem THEN <<args[1]>> ELSE CssTokensOf(N("symbolic")))) @@ (N("symbols") :> (IF hasSystem THEN Tail(args) ELSE args)) @@ (N("suffix") :> CssTokensOf(<<34, 32, 34>>))
TallySymbol(token) == IF token.t \in {"string", "ident"} THEN token.v ELSE IF token.t = "char" THEN <<token.v>> ELSE WebStopWhere("a counter style with images")
TallySymbols(style) == LET tokens == TallyTokens(style, N("symbols")) IN [i \in DOMAIN tokens |-> TallySymbol(tokens[i])] \o <<>>
\* What a descriptor's number is, where units are relative to initial values.
TallyNumber(token) ==
  LET all == CssMediaUnits(<<PosZero, PosZero>>)
      units == [unit \in {name \in DOMAIN all : ~NumIsZero(all[name][1])} |-> all[unit]]
      tree == CssWorkedOut(CssSimplified(CssMathOf(token, "number"), units))
  IN IF token.t = "number" THEN StrToNum(token.raw) ELSE IF tree.k = "num" THEN MathRound(tree.n) ELSE WebStopWhere("a counter style whose numbers depend on the page")
TallyIsNumber(token) == token.t = "number" \/ (IF token.t = "function" THEN WebLower(token.v) \in CssMathNames ELSE FALSE)
TallyInt(token) == LET n == TallyNumber(token) IN IF NumLess(NumFromInt(TallyMost), n) THEN TallyMost ELSE IF NumLess(n, NumFromInt(TallyLeast)) THEN TallyLeast ELSE NumToInt(n)
TallyAdd(a, b) == IF b > 0 /\ a > TallyMost - b THEN TallyMost ELSE IF b < 0 /\ a < TallyLeast - b THEN TallyLeast ELSE a + b
\* The number of grapheme clusters in a text (§3.6).
TallyLen(units) == IF units = <<>> THEN 0 ELSE Len(BreakClusters(units, 1, Len(units) + 1))
\* A weight and a symbol, in either order, as [n, text]. The result of math that is below 0 counts as 0
\* (https://drafts.csswg.org/css-values-4/#calc-range).
TallyPair(tokens) == LET at == IF TallyIsNumber(tokens[1]) THEN 1 ELSE 2 IN [n |-> LayoutMax(0, TallyInt(tokens[at])), text |-> TallySymbol(tokens[3 - at])]
TallyBounds(range) == LET Of(token, limit) == IF token.t = "ident" THEN limit ELSE TallyInt(token) IN LET pair == CssNoSpace(range) IN <<Of(pair[1], TallyLeast), Of(pair[2], TallyMost)>>
TallyIsRanged(style, system, n) ==
  LET tokens == TallyTokens(style, N("range"))
      ranges == CssCommas(tokens)
      Holds(range) == LET bounds == TallyBounds(range) IN bounds[1] <= n /\ n <= bounds[2]
  IN IF Len(tokens) > 1 THEN \E i \in DOMAIN ranges : Holds(ranges[i]) ELSE CASE system \in {N("alphabetic"), N("symbolic")} -> n >= 1 [] system = N("additive") -> n >= 0 [] OTHER -> TRUE
\* Whether a descriptor's value breaks a rule beyond its grammar: a range from high to low, or weights that don't descend.
TallyIsMisfit(name, tokens) ==
  LET sides == CssCommas(tokens)
      IsTurned(side) == Len(CssNoSpace(side)) = 2 /\ LET bounds == TallyBounds(side) IN bounds[1] > bounds[2]
      Weight(side) == LET pair == CssNoSpace(side) IN LayoutMax(0, TallyInt(pair[IF TallyIsNumber(pair[1]) THEN 1 ELSE 2]))
  IN CASE name = N("range") -> \E i \in DOMAIN sides : IsTurned(sides[i]) [] name = N("additive-symbols") -> \E i \in 2..Len(sides) : Weight(sides[i]) >= Weight(sides[i - 1]) [] OTHER -> FALSE
\* The last digit of a number that isn't above 0 in a base, and the number without it.
TallyLast(n, base) == (base - (n % base)) % base
TallyRest(n, base) == (n + TallyLast(n, base)) \div base
TallyDigits(n, symbols) == LET base == Len(symbols) IN (IF n > 0 - base THEN <<>> ELSE TallyDigits(TallyRest(n, base), symbols)) \o symbols[TallyLast(n, base) + 1]
TallyLetters(n, symbols) == LET base == Len(symbols) IN IF n = 0 THEN <<>> ELSE TallyLetters(TallyRest(n + 1, base), symbols) \o symbols[TallyLast(n + 1, base) + 1]
TallySummed(n, tokens) ==
  LET sides == CssCommas(tokens)
      pairs == [i \in DOMAIN sides |-> TallyPair(CssNoSpace(sides[i]))] \o <<>>
      none == SelectSeq(pairs, LAMBDA pair : pair.n = 0)
      Take(acc, pair) == IF acc = Absent THEN Absent ELSE IF pair.n = 0 THEN acc ELSE LET count == acc.left \div pair.n IN IF count > 60 THEN Absent ELSE [left |-> acc.left % pair.n, text |-> acc.text \o RepeatUnits(pair.text, count)]
      done == WebFold(Take, [left |-> n, text |-> <<>>], pairs)
  IN IF n = 0 THEN IF none = <<>> THEN Absent ELSE none[1].text ELSE IF done = Absent THEN Absent ELSE IF done.left # 0 THEN Absent ELSE done.text
\* Longhand numbers by groups of four digits. Zeros at the end of a group are left out, and the others in a row are one or none.
TallyLong(n, symbols, style) ==
  LET low == TallyLast(n, 10000)
      rest == TallyRest(n, 10000)
      groups == <<0 - TallyRest(rest, 10000), TallyLast(rest, 10000), low>>
      Group(acc, i) ==
        LET value == groups[i]
            Put(state, k) ==
              LET digit == (value \div <<1000, 100, 10, 1>>[k]) % 10
                  isBare == digit = 1 /\ CASE style.drops = "none" -> FALSE [] style.drops = "teens" -> k = 3 /\ value < 20 [] OTHER -> k < 4 \/ (style.drops = "groups" /\ i = 2 /\ value = 1)
                  isAfter == acc.text # <<>> \/ state.text # <<>>
              IN IF digit = 0 THEN [state EXCEPT !.isZero = style.hasZeros /\ isAfter]
                 ELSE [isZero |-> FALSE, text |-> state.text \o (IF state.isZero THEN symbols[1] ELSE <<>>) \o (IF isBare THEN <<>> ELSE symbols[digit + 1]) \o style.digits[k]]
            made == WebFold(Put, [text |-> <<>>, isZero |-> acc.isZero], <<1, 2, 3, 4>>).text
        IN IF value = 0 THEN [acc EXCEPT !.isZero = style.hasZeros /\ acc.text # <<>>] ELSE [isZero |-> FALSE, text |-> acc.text \o (IF acc.text = <<>> THEN <<>> ELSE style.gap) \o made \o style.groups[i]]
  IN IF n = 0 THEN symbols[1] ELSE WebFold(Group, [text |-> <<>>, isZero |-> FALSE], <<1, 2, 3>>).text
\* Hebrew numbers, whose range may go past that of the draft's symbols (https://drafts.csswg.org/css-counter-styles-3/#hebrew).
TallyHebrew(n, tokens) == IF n < 11000 THEN TallySummed(n, tokens) ELSE TallySummed(n \div 1000, tokens) \o <<1523>> \o (IF n % 1000 = 0 THEN <<>> ELSE TallySummed(n % 1000, tokens))
\* Ethiopic numbers (§7.2) from the pair of digits at an index, the least significant pair being the last one.
TallyEthiopic(n, i) ==
  LET pair == n % 100
      isOdd == i % 2 = 1
      isBare == pair = 0 \/ (pair = 1 /\ (n < 100 \/ isOdd))
      tens == pair \div 10
      ones == pair % 10
      digits == IF isBare THEN <<>> ELSE (IF tens = 0 THEN <<>> ELSE <<4977 + tens>>) \o (IF ones = 0 THEN <<>> ELSE <<4968 + ones>>)
  IN (IF n < 100 THEN <<>> ELSE TallyEthiopic(n \div 100, i + 1)) \o digits \o (IF isOdd THEN IF pair = 0 THEN <<>> ELSE <<4987>> ELSE IF i = 0 THEN <<>> ELSE <<4988>>)
\* What a system makes of a number, without its sign for isSigned, or Absent where it can't represent it.
TallyMade(cx, style, system, given, isSigned) ==
  LET n == IF isSigned THEN TallyNegate(given) ELSE given
      symbols == IF N("-arrow") \in DOMAIN style THEN <<cx.arrows[style[N("-arrow")]]>> ELSE TallySymbols(style)
      count == Len(symbols)
      native == IF N("-native") \in DOMAIN style THEN style[N("-native")] ELSE <<>>
      words == style[N("system")]
      first == IF Len(words) = 2 THEN TallyInt(words[2]) ELSE 1
      isNear == n >= first /\ (first >= 0 \/ n <= TallyMost + first)
      times == ((n - 1) \div count) + 1
      below == IF given < 0 THEN given ELSE 0 - given
  IN CASE native = N("ethiopic-numeric") -> IF n = 0 THEN Absent ELSE IF n = 1 THEN <<4969>> ELSE TallyEthiopic(n, 0)
       [] native = N("nko-ordinal") -> TallyDigits(below, symbols) \o (IF TallyLast(below, 10) = 1 THEN <<775>> ELSE <<803>>)
       [] native = N("hebrew") -> TallyHebrew(n, style[N("additive-symbols")])
       [] native # <<>> -> TallyLong(below, symbols, TallyLonghand[native])
       [] system = N("cyclic") -> symbols[((n - 1) % count) + 1]
       [] system = N("fixed") -> IF ~isNear THEN Absent ELSE IF n - first < count THEN symbols[(n - first) + 1] ELSE Absent
       [] system = N("alphabetic") -> TallyLetters(below, symbols)
       [] system = N("numeric") -> TallyDigits(below, symbols)
       [] system = N("additive") -> TallySummed(n, style[N("additive-symbols")])
       [] OTHER -> IF n < 1 \/ times > 60 THEN Absent ELSE RepeatUnits(symbols[((n - 1) % count) + 1], times)
\* The representation of a number (§2), where tried has the names of the styles that couldn't represent it. One that needs more than
\* 60 characters of padding or repeated symbols is left to the fallback.
TallyText(cx, style, n, tried) ==
  LET system == TallySystem(style)
      isSigned == n < 0 /\ system \in {N("symbolic"), N("alphabetic"), N("numeric"), N("additive")}
      made == IF TallyIsRanged(style, system, n) THEN TallyMade(cx, style, system, n, isSigned) ELSE Absent
      signs == TallyTokens(style, N("negative"))
      before == IF ~isSigned THEN <<>> ELSE IF signs = <<>> THEN <<45>> ELSE TallySymbol(signs[1])
      after == IF ~isSigned \/ Len(signs) < 2 THEN <<>> ELSE TallySymbol(signs[2])
      pads == TallyTokens(style, N("pad"))
      pad == IF pads = <<>> THEN [n |-> 0, text |-> <<>>] ELSE TallyPair(pads)
      missing == IF made = Absent THEN 0 ELSE LayoutMax(pad.n - TallyLen(before \o made \o after), 0)
      next == LET words == TallyTokens(style, N("fallback")) IN IF words = <<>> THEN N("decimal") ELSE TallyName(words[1].v)
  IN IF made = Absent \/ missing > 60 THEN IF next \in tried THEN TallyText(cx, TallyHost[N("decimal")], n, tried) ELSE TallyText(cx, TallyStyle(cx, next), n, tried \cup {next})
     ELSE before \o RepeatUnits(pad.text, missing) \o made \o after
\* The arrows that point to the end of a line and to the end of a block.
TallyArrowsIn(mode, isRight) ==
  LET isBack == isRight # (mode = N("sideways-lr"))
      isTall == ModeIsTall(mode)
      closed == IF isTall THEN IF isBack THEN <<9652>> ELSE <<9662>> ELSE IF isBack THEN <<9666>> ELSE <<9656>>
      open == CASE ~isTall -> <<9662>> [] mode \in {N("vertical-lr"), N("sideways-lr")} -> <<9656>> [] OTHER -> <<9666>>
  IN <<closed, open>>
\* The styles that a target can name, whose arrows follow its writing mode.
TallyAimed(g, target) ==
  LET arrows == TallyArrowsIn(CssComputed(g.s, g.cx, target, N("writing-mode")), CssComputed(g.s, g.cx, target, N("direction")) = N("rtl"))
  IN [facts |-> g.cx.facts, arrows |-> (N("-disclosure-closed") :> arrows[1]) @@ (N("-disclosure-open") :> arrows[2])]
\* What a list-style-type puts in a marker for a number, or <<>> for none.
TallyMarker(cx, token, n) ==
  LET style == TallyStyleOf(cx, token)
      Of(name, usual) == LET words == TallyTokens(style, name) IN IF words = <<>> THEN usual ELSE TallySymbol(words[1])
  IN IF token.t = "string" THEN token.v ELSE IF token.t = "ident" /\ token.v = N("none") THEN <<>> ELSE Of(N("prefix"), <<>>) \o TallyText(cx, style, n, {}) \o Of(N("suffix"), N(". "))

\* A counter is [name, maker, home, isReversed, value, wall]. Its maker is the target that it starts at, home that target's parent, and wall
\* the element whose style containment it's in. Its value is Absent while a reversed one's start isn't known.
\* The names and numbers of a counter property's value.
TallyRead(text, usual) ==
  LET Add(acc, token) ==
        CASE token.t = "number" -> [acc EXCEPT ![Len(acc)].n = TallyInt(token)]
          [] token.t = "function" -> Append(acc, [name |-> CssNoSpace(token.args)[1].v, isReversed |-> TRUE, n |-> Absent])
          [] OTHER -> Append(acc, [name |-> token.v, isReversed |-> FALSE, n |-> usual])
  IN IF text = N("none") THEN <<>> ELSE WebFold(Add, <<>>, CssNoSpace(CssTokensOf(text)))
TallyGiven(g, target, name, usual) ==
  LET matches == g.cx.known[target].matches
      isDeclared == \E i \in DOMAIN matches : \E k \in DOMAIN matches[i].block : matches[i].block[k].name = name
  IN IF isDeclared \/ name \in MotionNamesOn(g.cx, target) THEN TallyRead(CssComputed(g.s, g.cx, target, name), usual) ELSE <<>>
\* The place of the innermost counter of a name, or 0.
TallyAt(set, name) == LET at == {i \in DOMAIN set : set[i].name = name} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : \A j \in at : j <= i
TallyStart(set, one) ==
  LET at == TallyAt(set, one.name)
      isPast == IF at = 0 THEN FALSE ELSE set[at].home = one.home
  IN Append(IF isPast THEN SubSeq(set, 1, at - 1) \o SubSeq(set, at + 1, Len(set)) ELSE set, one)
\* Counts what changes a reversed counter without a start, which gives it one (§4.4.2). A step beside a set is only the last one.
TallyNoted(sums, one, change, isSet, isBeside) ==
  LET key == <<one.name, one.maker>>
      was == IF key \in DOMAIN sums THEN sums[key] ELSE [n |-> 0, last |-> 0, isDone |-> FALSE]
      next == IF isSet THEN [was EXCEPT !.n = TallyAdd(@, change), !.isDone = TRUE] ELSE [was EXCEPT !.n = IF isBeside THEN @ ELSE TallyAdd(@, TallyNegate(change)), !.last = IF change = 0 THEN @ ELSE TallyNegate(change)]
  IN IF ~one.isReversed \/ one.value # Absent \/ was.isDone THEN sums ELSE (key :> next) @@ sums
\* Gives a target its counters: those of its sibling or parent, with the last values in the tree, and then what its own styles do.
TallyEnter(g, acc, target, place, isIdle) ==
  LET v == g.cx.known[target].used
      known == SelectSeq(acc.last, LAMBDA one : \E i \in DOMAIN place.source : place.source[i].name = one.name /\ place.source[i].maker = one.maker)
      New(name, isReversed, n) == [name |-> name, maker |-> target, home |-> place.home, isReversed |-> isReversed, value |-> n, wall |-> place.wall]
      Began(item) == IF item.n # Absent \/ acc.starts = Absent THEN item.n ELSE LET key == <<item.name, target>> IN IF key \in DOMAIN acc.starts THEN acc.starts[key] ELSE 0
      resets == TallyGiven(g, target, N("counter-reset"), 0)
      reset == WebFold(LAMBDA set, item : TallyStart(set, New(item.name, item.isReversed, Began(item))), known, resets)
      sets == TallyGiven(g, target, N("counter-set"), 0)
      raises == TallyGiven(g, target, N("counter-increment"), 1)
      listed == TallyAt(reset, N("list-item"))
      implied == IF v[N("display")] \notin LayoutListForms \/ \E i \in DOMAIN raises : raises[i].name = N("list-item") THEN <<>>
                 ELSE <<[name |-> N("list-item"), n |-> IF listed = 0 THEN 1 ELSE IF reset[listed].isReversed /\ reset[listed].wall = place.wall THEN -1 ELSE 1]>>
      Change(st, item, isSet) ==
        LET found == TallyAt(st.set, item.name)
            isHere == IF found = 0 THEN FALSE ELSE st.set[found].wall = place.wall
            set == IF isHere THEN st.set ELSE TallyStart(st.set, New(item.name, FALSE, 0))
            at == TallyAt(set, item.name)
            value == IF set[at].value = Absent THEN Absent ELSE IF isSet THEN item.n ELSE TallyAdd(set[at].value, item.n)
        IN [set |-> [set EXCEPT ![at].value = value], sums |-> TallyNoted(st.sums, set[at], item.n, isSet, \E i \in DOMAIN sets : sets[i].name = item.name)]
      raised == WebFold(LAMBDA st, item : Change(st, item, FALSE), [set |-> reset, sums |-> acc.sums], raises \o implied)
      done == WebFold(LAMBDA st, item : Change(st, item, TRUE), raised, sets)
      isOpen == acc.starts = Absent /\ \E i \in DOMAIN resets : resets[i].n = Absent
  IN IF isIdle THEN [acc EXCEPT !.last = known, !.made = (target :> [counters |-> known, pieces |-> <<>>]) @@ @]
     ELSE [acc EXCEPT !.last = done.set, !.sums = done.sums, !.isOpen = @ \/ isOpen, !.made = (target :> [counters |-> done.set, pieces |-> <<>>]) @@ @]
\* The quotation marks of a language, from the longest tag that CLDR has marks of its own for.
QuoteMarks(tag) ==
  LET systems == {i \in DOMAIN QuoteSystems : tag \in QuoteSystems[i].tags}
      ends == {i \in DOMAIN tag : tag[i] = 45}
  IN IF systems # {} THEN QuoteSystems[CHOOSE i \in systems : TRUE].marks ELSE IF ends = {} THEN QuoteUsual ELSE QuoteMarks(SubSeq(tag, 1, (CHOOSE i \in ends : \A k \in ends : k <= i) - 1))
\* The strings of a target's quotation marks. Those of auto follow the language of the parent (CSS Content 3 §4.1).
TallyQuotes(g, target) ==
  LET text == CssComputed(g.s, g.cx, target, N("quotes"))
      tokens == CssNoSpace(CssTokensOf(text))
      parent == O(g.s, target.node).slots.parent
      isInner == WebIs(g.s, parent, "Element") \/ WebIsShadowRoot(g.s, parent)
  IN IF text = N("auto") THEN QuoteMarks(WebLower(WebLanguage(g.s, IF isInner THEN parent ELSE target.node))) ELSE IF text = N("none") THEN <<>> ELSE [i \in DOMAIN tokens |-> tokens[i].v] \o <<>>
\* What the content property of a target makes, as [pieces, depth, counters], with pieces of [k "text", units] and images. What is
\* after a slash is only read out, which isTold asks for.
TallyContent(g, target, counters, depth, isTold) ==
  LET tokens == CssNoSpace(CssTokensOf(g.cx.known[target].used[N("content")]))
      slash == {i \in DOMAIN tokens : CssIsChar(tokens, i, 47)}
      cut == CHOOSE i \in slash : \A j \in slash : i <= j
      shown == IF slash = {} THEN tokens ELSE IF isTold THEN SubSeq(tokens, cut + 1, Len(tokens)) ELSE SubSeq(tokens, 1, cut - 1)
      quotes == TallyQuotes(g, target)
      Mark(level, isClose) == IF quotes = <<>> THEN <<>> ELSE quotes[2 * LayoutMin(level + 1, Len(quotes) \div 2) - (IF isClose THEN 0 ELSE 1)]
      Text(acc, units) == [acc EXCEPT !.pieces = Append(@, [k |-> "text", units |-> units])]
      Counted(acc, token) ==
        LET args == CssCommas(token.args)
            name == CssNoSpace(args[1])[1].v
            isAll == WebLower(token.v) = N("counters")
            set == IF TallyAt(acc.counters, name) # 0 THEN acc.counters ELSE Append(acc.counters, [name |-> name, maker |-> target, home |-> CssParentOf(g.s, target), isReversed |-> FALSE, value |-> 0, wall |-> Null])
            rest == IF isAll THEN SubSeq(args, 3, Len(args)) ELSE Tail(args)
            style == IF rest = <<>> THEN TallyHost[N("decimal")] ELSE TallyStyleOf(g.cx, CssNoSpace(rest[1])[1])
            Of(one) == TallyText(TallyAimed(g, target), style, LayoutOr(one.value, 0), {})
            all == SelectSeq(set, LAMBDA one : one.name = name)
        IN Text([acc EXCEPT !.counters = set], IF isAll THEN SvgJoin([i \in DOMAIN all |-> Of(all[i])] \o <<>>, CssNoSpace(args[2])[1].v) ELSE Of(all[Len(all)]))
      Put(acc, token) ==
        LET word == IF token.t \in {"ident", "function"} THEN WebLower(token.v) ELSE <<>>
            image == StandImage(token)
        IN CASE token.t = "string" -> Text(acc, token.v)
             [] token.t = "ident" /\ word \in {N("open-quote"), N("no-open-quote")} -> [(IF word = N("open-quote") THEN Text(acc, Mark(acc.depth, FALSE)) ELSE acc) EXCEPT !.depth = @ + 1]
             [] token.t = "ident" /\ word \in {N("close-quote"), N("no-close-quote")} -> IF acc.depth = 0 THEN acc ELSE [(IF word = N("close-quote") THEN Text(acc, Mark(acc.depth - 1, TRUE)) ELSE acc) EXCEPT !.depth = @ - 1]
             [] token.t = "function" /\ word \in {N("counter"), N("counters")} -> Counted(acc, token)
             [] token.t = "function" /\ word = N("attr") -> Text(acc, WebAttrOr(g.s, target.node, CssRawText(CssTrim(token.args)), <<>>))
             [] token.t \in {"url", "function"} -> IF image = Absent THEN WebStopWhere("a page whose generated content isn't text or an image") ELSE [acc EXCEPT !.pieces = Append(@, image)]
             [] OTHER -> acc
  IN WebFold(Put, [pieces |-> <<>>, depth |-> depth, counters |-> counters], shown)
TallyMarkOf(target) == [target EXCEPT !.pseudo = @ \o N("::marker")]
\* The marker of a list item (§3.2): what its content says, its image, or its string.
TallyMarked(g, acc, target) ==
  LET mark == TallyMarkOf(target)
      v == g.cx.known[target].used
      set == acc.made[target].counters
      at == TallyAt(set, N("list-item"))
      content == TallyContent(g, mark, set, acc.depth, FALSE)
      image == IF v[N("list-style-image")] = N("none") THEN Absent ELSE StandImage(CssNoSpace(CssTokensOf(v[N("list-style-image")]))[1])
      hasImage == IF image = Absent THEN FALSE ELSE image.k = "paint" \/ (IF image.k = "paint" THEN FALSE ELSE StandRequest(g, image).data # Absent)
      side == NumDiv(LayoutNum(LayoutOr(LayoutLength(N("left"), v[N("font-size")], 0), 0)), v[N("-zoom")])
      text == TallyMarker(TallyAimed(g, target), CssNoSpace(CssTokensOf(v[N("list-style-type")]))[1], LayoutOr(set[at].value, 0))
      Of(pieces) == (mark :> [counters |-> set, pieces |-> pieces]) @@ acc.made
      word == g.cx.known[mark].used[N("content")]
  IN IF v[N("display")] \notin LayoutListForms \/ mark \notin DOMAIN g.cx.known THEN acc ELSE IF word = N("none") THEN [acc EXCEPT !.made = Of(<<>>)]
     ELSE IF word # N("normal") THEN [acc EXCEPT !.made = Of(content.pieces), !.depth = content.depth]
     ELSE [acc EXCEPT !.made = Of(IF hasImage THEN <<image @@ [side |-> side], [k |-> "text", units |-> <<32>>]>> ELSE IF text = <<>> THEN <<>> ELSE <<[k |-> "text", units |-> text]>>)]
TallyGenerated(g, acc, target, place) ==
  LET v == g.cx.known[target].used
      entered == TallyEnter(g, acc, target, place, FALSE)
      content == TallyContent(g, target, entered.last, entered.depth, FALSE)
      put == [entered EXCEPT !.last = content.counters, !.depth = content.depth, !.made = (target :> [counters |-> content.counters, pieces |-> content.pieces]) @@ @]
  IN IF target \notin DOMAIN g.cx.known THEN acc ELSE IF v[N("content")] \in {N("none"), N("normal")} \/ v[N("display")] = N("none") THEN acc ELSE TallyMarked(g, put, target)
\* Walks the flat tree. A place is [home, source, wall]: the parent, the counters of the sibling before or else of the parent, and what
\* contains style around it.
TallyWalk(g, acc, node, place) ==
  LET target == [node |-> node, pseudo |-> <<>>]
      v == g.cx.known[target].used
      isIdle == v[N("display")] = N("contents")
      entered == TallyEnter(g, acc, target, place, isIdle)
      isWalled == ~isIdle /\ Range(WebSplit(v[N("contain")] \o <<32>> \o v[N("container-type")], 1, 1, <<>>)) \cap {N("style"), N("strict"), N("content"), N("size"), N("inline-size")} # {}
      begun == [home |-> target, source |-> entered.last, wall |-> IF isWalled THEN node ELSE place.wall]
      After(st, one) == IF one \in DOMAIN st.made THEN st.made[one].counters ELSE <<>>
      Next(at, st, one) == IF one \in DOMAIN st.made THEN [at EXCEPT !.source = After(st, one)] ELSE at
      before == [target EXCEPT !.pseudo = N("::before")]
      led == TallyGenerated(g, TallyMarked(g, entered, target), before, begun)
      Kid(st, kid) == LET next == TallyWalk(g, st.acc, kid, st.at) IN [acc |-> next, at |-> Next(st.at, next, [node |-> kid, pseudo |-> <<>>])]
      filled == WebFold(Kid, [acc |-> led, at |-> Next(begun, led, before)], SelectSeq(LayoutKids(g.s, node), LAMBDA kid : WebIs(g.s, kid, "Element")))
      done == TallyGenerated(g, filled.acc, [target EXCEPT !.pseudo = N("::after")], filled.at)
  IN IF target \notin DOMAIN g.cx.known THEN acc ELSE IF v[N("display")] = N("none") THEN acc ELSE IF isWalled THEN [done EXCEPT !.last = entered.last, !.depth = entered.depth] ELSE done
TallyAsks(v) == v[N("display")] \in LayoutListForms \/ (v[N("content")] \notin {N("none"), N("normal")} /\ (FetchFind(v[N("content")], N("counter"), 1) # 0 \/ FetchFind(v[N("content")], N("quote"), 1) # 0))
\* What each target of a page counts and generates, as [counters, pieces], where anything in the page asks for it. A second walk knows
\* where the reversed counters start.
TallyAll(g) ==
  LET Walk(starts) == TallyWalk(g, [last |-> <<>>, depth |-> 0, sums |-> <<>>, isOpen |-> FALSE, starts |-> starts, made |-> <<>>], g.root, [home |-> Absent, source |-> <<>>, wall |-> Null])
      first == Walk(Absent)
  IN IF ~\E target \in DOMAIN g.cx.known : TallyAsks(g.cx.known[target].used) THEN <<>>
     ELSE IF first.isOpen THEN Walk([key \in DOMAIN first.sums |-> TallyAdd(first.sums[key].n, first.sums[key].last)]).made ELSE first.made

\* The boxes of what is generated.
\* An image that a style names, or Absent before it came.
TallyPicture(g, url) ==
  LET pictures == WebPageAt(g.s, WebPageOf(g.s, g.cx.doc)).pictures
      parsed == WebParseUrl(url, WebBaseUrl(g.s, g.cx.doc))
      key == WebWriteUrl(parsed.url)
  IN IF ~parsed.ok THEN Absent ELSE IF key \notin DOMAIN pictures THEN Absent ELSE ImageParted(pictures[key].r)
TallyBoxes(g, node, v, pieces) ==
  LET Join(acc, piece) == IF piece.k # "text" \/ acc = <<>> THEN Append(acc, piece) ELSE IF acc[Len(acc)].k # "text" THEN Append(acc, piece) ELSE [acc EXCEPT ![Len(acc)].units = @ \o piece.units]
      Of(piece) ==
        IF piece.k = "text" THEN IF piece.units = <<>> THEN <<>> ELSE <<[k |-> "text", node |-> node, v |-> v, start |-> 1, units |-> piece.units]>>
        ELSE StandBoxes(g, node, piece)
  IN ConcatMap(WebFold(Join, <<>>, pieces), Of)
TallyIsInside(v) == v[N("list-style-position")] = N("inside") \/ v[N("display")] = N("inline list-item")
\* The box of a list item's marker, which is in its first line or outside of it, or <<>>.
TallyMark(g, node) ==
  LET mark == TallyMarkOf(LayoutTarget(node))
      made == LayoutPseudo(LayoutElement(node), mark.pseudo)
      own == LayoutValues(g, made)
      \* Spacing between letters and words doesn't reach into a symbol, which has room of its own.
      isSymbol == own[N("content")] = N("normal") /\ CssComputed(g.s, g.cx, LayoutTarget(node), N("list-style-type")) \in {N("disc"), N("circle"), N("square"), N("disclosure-open"), N("disclosure-closed")}
      v == IF isSymbol THEN (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("0px")) @@ own ELSE own
      kids == TallyBoxes(g, made, v, g.tallies[mark].pieces)
  IN IF mark \notin DOMAIN g.tallies THEN <<>> ELSE IF g.tallies[mark].pieces = <<>> THEN <<>>
     ELSE IF TallyIsInside(LayoutValues(g, node)) THEN <<[k |-> "inline", node |-> made, v |-> v, kids |-> kids, isFirst |-> TRUE, isLast |-> TRUE]>>
     \* Authors can't change how the lines of a marker are aligned (https://github.com/w3c/csswg-drafts/issues/4568), and Firefox ends them together.
     ELSE <<[k |-> "atom", node |-> made, v |-> (N("text-align") :> N("end")) @@ (N("text-align-last") :> N("auto")) @@ v, kids |-> kids, flow |-> "flow", display |-> N("inline-block")]>>
