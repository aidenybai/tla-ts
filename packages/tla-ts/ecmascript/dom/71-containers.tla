\* Container queries (CSS Conditional 5 §4). A query is a list of conditions [name, query, needs], whose needs are the features that its container must support.
CssNeedsUnknown == <<>>
CssNeedsScroll == <<0>>
CssSizeFeatures == {N("width"), N("height"), N("inline-size"), N("block-size"), N("aspect-ratio"), N("orientation")}
CssIsMarked(ts) == \E i \in DOMAIN ts : CssIsChar(ts, i, 60) \/ CssIsChar(ts, i, 61) \/ CssIsChar(ts, i, 62)
CssFeatureBase(name) == IF Len(name) > 4 /\ SubSeq(name, 1, 4) \in {N("min-"), N("max-")} THEN SubSeq(name, 5, Len(name)) ELSE name
\* Whether tokens are a condition of functions and blocks rather than one feature.
CssIsCondition(ts) == CssCondition(ts, LAMBDA token : TRUE) # Absent
CssSizeNeeds(ts) ==
  LET first == WebLower(ts[1].v)
      isWord == ts # <<>> /\ (IF ts = <<>> THEN FALSE ELSE ts[1].t = "ident")
      named == {CssFeatureBase(first)} \cap CssSizeFeatures
      inside == {WebLower(ts[i].v) : i \in {k \in DOMAIN ts : ts[k].t = "ident"}} \cap CssSizeFeatures
      isRanged == first = CssFeatureBase(first) \/ (Len(ts) > 1 /\ first \notin {N("min-orientation"), N("max-orientation")})
  IN IF CssIsMarked(ts) THEN IF inside = {} \/ N("orientation") \in inside THEN {CssNeedsUnknown} ELSE inside
     ELSE IF ~isWord THEN {CssNeedsUnknown} ELSE IF named = {} \/ ~isRanged \/ (Len(ts) > 1 /\ ~CssIsChar(ts, 2, 58)) \/ Len(ts) = 2 THEN {CssNeedsUnknown} ELSE named
\* Whether tokens are a range, whose two comparisons go the same way.
CssIsRange(ts) ==
  LET IsGlyphMark(i) == CssIsChar(ts, i, 60) \/ CssIsChar(ts, i, 61) \/ CssIsChar(ts, i, 62)
      marks == SelectSeq([i \in DOMAIN ts |-> i] \o <<>>, LAMBDA i : IsGlyphMark(i) /\ (i = 1 \/ ~IsGlyphMark(i - 1)))
      Size(i) == IF IsGlyphMark(i + 1) THEN 2 ELSE 1
      IsSided(k) == marks[k] > (IF k = 1 THEN 1 ELSE marks[k - 1] + Size(marks[k - 1])) /\ marks[k] + Size(marks[k]) <= Len(ts)
  IN Len(marks) \in 1..2 /\ (\A k \in DOMAIN marks : IsSided(k)) /\ (\A i \in DOMAIN ts : ~CssIsChar(ts, i, 33)) /\ (Len(marks) = 2 => ts[marks[1]].v # 61 /\ ts[marks[1]].v = ts[marks[2]].v)
\* The states that a scroll container can be asked for (CSS Conditional 5 §4.4).
CssScrollStates ==
  LET ends == {N("top"), N("right"), N("bottom"), N("left"), N("block-start"), N("inline-start"), N("block-end"), N("inline-end")}
      axes == {N("x"), N("y"), N("block"), N("inline")}
  IN (N("stuck") :> ends \cup {N("none")}) @@ (N("snapped") :> axes \cup {N("none"), N("both")}) @@ (N("scrollable") :> ends \cup axes \cup {N("none")}) @@ (N("scrolled") :> ends \cup axes \cup {N("none")})
CssScrollNeeds(ts) ==
  LET name == WebLower(ts[1].v)
      isWord == ts # <<>> /\ (IF ts = <<>> THEN FALSE ELSE ts[1].t = "ident" /\ name \in DOMAIN CssScrollStates)
      isGiven == Len(ts) = 3 /\ CssIsChar(ts, 2, 58) /\ (IF Len(ts) = 3 THEN (ts[3].t = "ident" /\ WebLower(ts[3].v) \in CssScrollStates[name]) \/ (ts[3].t = "function" /\ WebLower(ts[3].v) \in CssSubstitutions) ELSE FALSE)
      Of(token) == IF token.t = "ident" THEN {} ELSE IF token.t = "block" /\ token.v = 40 THEN CssScrollNeeds(CssNoSpace(token.args)) ELSE {CssNeedsUnknown}
  IN IF ts = <<>> THEN {CssNeedsUnknown} ELSE IF isWord /\ (Len(ts) = 1 \/ (IF Len(ts) = 1 THEN FALSE ELSE isGiven)) THEN {CssNeedsScroll}
     ELSE IF CssIsCondition(ts) THEN UNION {Of(ts[i]) : i \in DOMAIN ts} ELSE {CssNeedsUnknown}
CssStyleNeeds(tokens) ==
  LET ts == CssNoSpace(tokens)
      one == CssDeclaration(CssTrim(tokens), CssRawText(tokens))
      name == IF one # Absent THEN one.name ELSE ts[1].v
      isName == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "ident" ELSE FALSE)
      Of(token) == IF token.t = "ident" THEN {} ELSE IF token.t = "block" /\ token.v = 40 THEN CssStyleNeeds(token.args) ELSE {CssNeedsUnknown}
  IN IF ts = <<>> THEN {CssNeedsUnknown} ELSE IF \E i \in DOMAIN ts : CssIsChar(ts, i, 59) THEN {CssNeedsUnknown} ELSE IF one = Absent /\ ~isName /\ CssIsMarked(ts) THEN IF CssIsRange(ts) THEN {} ELSE {CssNeedsUnknown}
     ELSE IF one # Absent \/ isName THEN IF WebIsCustomStyle(name) \/ WebStyleName(name) \in DOMAIN WebStyles THEN {} ELSE {CssNeedsUnknown}
     ELSE IF CssIsCondition(ts) THEN UNION {Of(ts[i]) : i \in DOMAIN ts} ELSE {CssNeedsUnknown}
CssContainerNeeds(ts) ==
  LET Of(token) ==
        LET inner == CssNoSpace(token.args) IN
        CASE token.t = "ident" -> {}
          [] token.t = "function" /\ WebLower(token.v) = N("style") -> CssStyleNeeds(token.args)
          [] token.t = "function" /\ WebLower(token.v) = N("scroll-state") -> CssScrollNeeds(inner)
          [] token.t = "block" /\ token.v = 40 -> IF CssIsCondition(inner) THEN CssContainerNeeds(inner) ELSE CssSizeNeeds(inner)
          [] OTHER -> {CssNeedsUnknown}
  IN UNION {Of(ts[i]) : i \in DOMAIN ts}
\* The text of a query, which keeps what it doesn't know as it was written.
CssFeatureText(ts) ==
  LET IsGlyphMark(i) == CssIsChar(ts, i, 60) \/ CssIsChar(ts, i, 61) \/ CssIsChar(ts, i, 62)
      Of(i) ==
        CASE IsGlyphMark(i) -> (IF i > 1 /\ IsGlyphMark(i - 1) THEN <<>> ELSE <<32>>) \o <<ts[i].v>> \o (IF IsGlyphMark(i + 1) THEN <<>> ELSE <<32>>)
          [] CssIsChar(ts, i, 58) -> N(": ") [] CssIsChar(ts, i, 47) -> N(" / ")
          [] ts[i].t = "ident" /\ ~WebIsCustomStyle(ts[i].v) -> WebLower(ts[i].v) [] OTHER -> CssRawText(<<ts[i]>>)
  IN ConcatMap([i \in DOMAIN ts |-> i] \o <<>>, Of)
CssStyleText(tokens) ==
  LET ts == CssNoSpace(tokens)
      one == CssDeclaration(CssTrim(tokens), CssRawText(tokens))
      name == IF WebIsCustomStyle(one.name) THEN CssIdentText(one.name) ELSE WebLower(one.name)
      Of(token) == IF token.t = "block" /\ CssStyleNeeds(token.args) = {} THEN <<40>> \o CssStyleText(token.args) \o <<41>> ELSE IF token.t = "ident" THEN WebLower(token.v) ELSE CssRawText(<<token>>)
  IN IF CssStyleNeeds(tokens) # {} /\ ~CssIsCondition(ts) THEN CssRawText(tokens) ELSE IF one # Absent THEN name \o N(": ") \o CssRawText(CssTrim(one.value)) \o (IF one.isImportant THEN N(" !important") ELSE <<>>)
     ELSE IF CssIsCondition(ts) THEN SvgJoin([i \in DOMAIN ts |-> Of(ts[i])], <<32>>) ELSE CssFeatureText(ts)
CssScrollText(ts) ==
  LET Of(token) == IF token.t = "block" /\ CssScrollNeeds(CssNoSpace(token.args)) = {CssNeedsScroll} THEN <<40>> \o CssScrollText(CssNoSpace(token.args)) \o <<41>> ELSE IF token.t = "ident" THEN WebLower(token.v) ELSE CssRawText(<<token>>)
  IN IF CssIsCondition(ts) THEN SvgJoin([i \in DOMAIN ts |-> Of(ts[i])], <<32>>) ELSE CssFeatureText(ts)
CssQueryText(ts) ==
  LET Of(token) ==
        LET inner == CssNoSpace(token.args)
            needs == CssContainerNeeds(<<token>>)
        IN CASE token.t = "ident" -> WebLower(token.v)
             [] token.t = "function" /\ WebLower(token.v) = N("style") -> N("style(") \o CssStyleText(token.args) \o <<41>>
             [] token.t = "function" /\ needs = {CssNeedsScroll} -> N("scroll-state(") \o CssScrollText(inner) \o <<41>>
             [] token.t = "block" /\ token.v = 40 /\ CssIsCondition(inner) -> <<40>> \o CssQueryText(inner) \o <<41>>
             [] token.t = "block" /\ needs # {CssNeedsUnknown} -> <<40>> \o CssFeatureText(inner) \o <<41>>
             [] OTHER -> CssRawText(<<token>>)
  IN SvgJoin([i \in DOMAIN ts |-> Of(ts[i])], <<32>>)
CssContainer(prelude) ==
  LET lists == CssCommas(prelude)
      Of(list) ==
        LET ts == CssNoSpace(list)
            isNamed == ts # <<>> /\ (IF ts = <<>> THEN FALSE ELSE ts[1].t = "ident" /\ WebLower(ts[1].v) \notin WebStyleWide \cup {N("default"), N("not"), N("and"), N("or"), N("none")})
            query == IF isNamed THEN Tail(ts) ELSE ts
        IN IF ts = <<>> THEN Absent ELSE IF query # <<>> /\ ~CssIsCondition(query) THEN Absent
           ELSE [name |-> IF isNamed THEN ts[1].v ELSE <<>>, query |-> query, needs |-> CssContainerNeeds(query), text |-> CssQueryText(query)]
      made == [i \in DOMAIN lists |-> Of(lists[i])]
  IN IF \E i \in DOMAIN made : made[i] = Absent THEN Absent ELSE [conditions |-> made]
CssConditionText(one) == (IF one.name = <<>> THEN <<>> ELSE CssIdentText(one.name)) \o (IF one.name = <<>> \/ one.text = <<>> THEN <<>> ELSE <<32>>) \o one.text
CssContainerText(conditions) == SvgJoin([i \in DOMAIN conditions |-> CssConditionText(conditions[i])], N(", "))
\* Whether a rule's queries ask for the size of a container.
CssAsksSize(rules) == \E i \in DOMAIN rules : (rules[i].k = "container" /\ CssIsSized(rules[i])) \/ CssAsksSize(rules[i].rules)
CssIsSized(rule) == \E i \in DOMAIN rule.conditions : rule.conditions[i].needs \cap CssSizeFeatures # {}
CssHasSized(laid) == \E root \in DOMAIN laid : (\E i \in DOMAIN laid[root].facts : laid[root].facts[i].k = "function" /\ CssAsksSize(laid[root].facts[i].rules)) \/ \E i \in DOMAIN laid[root].entries : \E k \in DOMAIN laid[root].entries[i].queries : CssIsSized(laid[root].entries[i].queries[k])

\* The sizes that queries can ask of an element: the content width and height, each Absent where its box has no containment on that axis.
CssContainerAxes(s, cx, target) ==
  LET words == Range(WebSplit(CssComputed(s, cx, target, N("container-type")), 1, 1, <<>>))
      isTall == CssWritingSides(s, cx, target).isTall
  IN IF N("size") \in words THEN {1, 2} ELSE IF N("inline-size") \in words THEN IF isTall THEN {2} ELSE {1} ELSE {}
\* A layout gives the sizes to its styles. Elsewhere they come from the page's layout.
CssSizesNow(s, cx) == IF cx.sizes # Absent THEN cx.sizes ELSE LayoutFor(s, cx.doc).sizes
CssContainerSize(s, cx, node) == LET sizes == CssSizesNow(s, cx) IN IF node \in DOMAIN sizes THEN sizes[node] ELSE <<Absent, Absent>>
CssPlainTarget(node) == [node |-> node, pseudo |-> <<>>]
\* The nearest element from a node up whose container covers an axis.
CssContainerOn(s, cx, node, axis) ==
  IF node = Null THEN Null ELSE IF ~WebIs(s, node, "Element") THEN CssContainerOn(s, cx, WebFlatParent(s, node), axis)
  ELSE IF axis \in CssContainerAxes(s, cx, CssPlainTarget(node)) /\ CssContainerSize(s, cx, node)[axis] # Absent THEN node ELSE CssContainerOn(s, cx, WebFlatParent(s, node), axis)
\* The size that a container unit is a hundredth of.
CssContainerUnit(s, cx, target, unit) ==
  LET isTall == CssWritingSides(s, cx, target).isTall
      from == IF target.pseudo = <<>> THEN WebFlatParent(s, target.node) ELSE target.node
      Size(axis) == LET node == CssContainerOn(s, cx, from, axis) IN IF node = Null THEN cx.view[axis] ELSE CssContainerSize(s, cx, node)[axis]
      inline == IF isTall THEN 2 ELSE 1
  IN CASE unit = N("cqw") -> Size(1) [] unit = N("cqh") -> Size(2) [] unit = N("cqi") -> Size(inline) [] unit = N("cqb") -> Size(3 - inline)
       [] unit = N("cqmin") -> MathMin2(Size(1), Size(2)) [] OTHER -> MathMax2(Size(1), Size(2))

\* A condition's values are the container's own: its variables and its units.
CssContainerTokens(s, cx, target, ts) ==
  LET given == CssSubstituted(s, cx, target, ts, {})
  IN IF ~given.ok THEN Absent ELSE CssUnitsHeld(s, cx, target, given.ts)
CssUnitsHeld(s, cx, target, ts) ==
  [i \in DOMAIN ts |->
     LET token == ts[i]
         unit == WebLower(token.v)
     IN CASE token.t = "dimension" /\ unit \in CssRelativeUnits -> CssTokensOf(CssNumberText(NumMul(StrToNum(token.raw), CssUnitSize(s, cx, target, N("width"), unit))) \o N("px"))[1]
          [] token.t = "function" /\ unit \in {N("sibling-index"), N("sibling-count")} -> CssTokensOf(CssNumberText(CssTreeCounts(s, target)[CssChannelKey(unit \o N("()"))]))[1]
          [] token.t \in {"function", "block"} -> [token EXCEPT !.args = CssUnitsHeld(s, cx, target, token.args)]
          [] OTHER -> token] \o <<>>
CssSizeQuery(s, cx, target, args) ==
  LET held == CssContainerTokens(s, cx, target, args)
      sides == CssContainerSize(s, cx, target.node)
      isTall == CssWritingSides(s, cx, target).isTall
      \* The names of a flow-relative size as the physical one.
      Physical(name) ==
        LET base == CssFeatureBase(name)
            before == SubSeq(name, 1, Len(name) - Len(base))
        IN IF base = N("inline-size") THEN before \o (IF isTall THEN N("height") ELSE N("width")) ELSE IF base = N("block-size") THEN before \o (IF isTall THEN N("width") ELSE N("height")) ELSE name
      ts == CssNoSpace(held)
      named == [i \in DOMAIN ts |-> IF ts[i].t = "ident" THEN [ts[i] EXCEPT !.v = Physical(WebLower(@))] ELSE ts[i]] \o <<>>
      names == {CssFeatureBase(named[i].v) : i \in {k \in DOMAIN named : named[k].t = "ident"}}
      isMissing == (names \cap {N("width"), N("aspect-ratio"), N("orientation")} # {} /\ sides[1] = Absent) \/ (names \cap {N("height"), N("aspect-ratio"), N("orientation")} # {} /\ sides[2] = Absent)
      view == <<IF sides[1] = Absent THEN PosZero ELSE sides[1], IF sides[2] = Absent THEN PosZero ELSE sides[2]>>
      way == IF NumLess(view[2], view[1]) THEN N("landscape") ELSE N("portrait")
      word == WebLower(named[3].v)
      got == CssMediaFeature(named, view)
  IN IF held = Absent THEN Empty ELSE IF isMissing \/ CssHasRandom(held) THEN Empty
     ELSE IF named[1].t = "ident" /\ named[1].v = N("orientation") THEN IF Len(named) = 1 THEN TRUE ELSE IF Len(named) # 3 \/ word \notin {N("landscape"), N("portrait")} THEN Empty ELSE word = way
     ELSE IF got = Absent THEN Empty ELSE got.value

\* Style features (CSS Conditional 5 §4.3).
CssStyleValue(s, cx, target, list) ==
  LET ts == CssTrim(list)
      isCustom == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "ident" /\ WebIsCustomStyle(ts[1].v) ELSE FALSE)
      text == IF isCustom THEN CssCustomText(s, cx, target, CssNamedIn(cx.hidden, ts[1].v)) ELSE Absent
      read == IF isCustom THEN IF text = Absent THEN Absent ELSE CssContainerTokens(s, cx, target, CssTokensOf(text)) ELSE CssContainerTokens(s, cx, target, ts)
      isRandom == IF read = Absent THEN FALSE ELSE CssHasRandom(read)
      \* Random functions need an element's own property, which only if() has.
      held == IF ~isRandom THEN read ELSE IF cx.naming = Absent THEN Absent ELSE CssKeyedEarly(cx.naming, read, 0, TRUE)
      found == {name \in {"number", "percentage", "length", "angle", "time", "frequency", "resolution"} :
                 CssMatchNumber([name |-> name, least |-> Absent, most |-> Absent], CssTrim(held), 1) # <<>>}
      Of(name) ==
        LET part == CssMatchNumber([name |-> name, least |-> Absent, most |-> Absent], CssTrim(held), 1)[1].v[1] IN
        IF part.t = "math" THEN CssSimplified(part.tree, IF isRandom THEN (CssChannelKey(N("random")) :> CssSeed(cx, target)) @@ CssAbsolute ELSE CssAbsolute).n ELSE CssCanonical(CssAbsolute, part.n, part.unit).n
  IN IF held = Absent THEN <<>> ELSE IF Len(CssTrim(held)) # 1 THEN <<>> ELSE [name \in found |-> Of(name)]
CssStyleRange(s, cx, target, ts) ==
  LET IsGlyphMark(i) == CssIsChar(ts, i, 60) \/ CssIsChar(ts, i, 61) \/ CssIsChar(ts, i, 62)
      marks == {i \in DOMAIN ts : IsGlyphMark(i) /\ (i = 1 \/ ~IsGlyphMark(i - 1))}
      OpAt(i) == IF IsGlyphMark(i + 1) THEN <<ts[i].v, ts[i + 1].v>> ELSE <<ts[i].v>>
      first == CHOOSE i \in marks : \A j \in marks : i <= j
      final == CHOOSE i \in marks : \A j \in marks : i >= j
      a == CssStyleValue(s, cx, target, SubSeq(ts, 1, first - 1))
      b == CssStyleValue(s, cx, target, SubSeq(ts, first + Len(OpAt(first)), IF first = final THEN Len(ts) ELSE final - 1))
      c == IF first = final THEN b ELSE CssStyleValue(s, cx, target, SubSeq(ts, final + Len(OpAt(final)), Len(ts)))
      Shared(x, y) == DOMAIN x \cap DOMAIN y
      kinds == IF a = <<>> \/ b = <<>> \/ c = <<>> THEN {} ELSE Shared(a, b) \cap DOMAIN c
      kind == IF "number" \in kinds THEN "number" ELSE CHOOSE one \in kinds : TRUE
      isWell == Cardinality(marks) = 1 \/ (Cardinality(marks) = 2 /\ OpAt(first) # <<61>> /\ OpAt(first)[1] = OpAt(final)[1] /\ OpAt(final) # <<61>>)
  IN IF ~isWell \/ kinds = {} THEN FALSE ELSE CssCompare(OpAt(first), a[kind], b[kind]) /\ (first = final \/ CssCompare(OpAt(final), b[kind], c[kind]))
CssStyleFeature(s, cx, target, one, name) ==
  LET isCustom == WebIsCustomStyle(name)
      got == CssSubstituted(s, cx, target, one.value, {})
      given == IF ~CssHasRandom(got.ts) THEN got ELSE IF cx.naming = Absent THEN CssUnfit(Absent) ELSE [got EXCEPT !.ts = CssKeyedEarly(cx.naming, @, 0, TRUE)]
      text == WebStrip(CssRawText(given.ts))
      known == WebStyleName(name)
      longhands == IF WebStyles[known].longhands = <<>> THEN <<known>> ELSE CssSortedNames({WebStyles[known].longhands[i] : i \in DOMAIN WebStyles[known].longhands})
      parsed == WebStyleValue(known, given.ts)
      base == WebBaseUrl(s, cx.doc)
      parent == CssParentOf(s, target)
      Wide(sub, word) ==
        LET isUp == word = N("inherit") \/ (word = N("unset") /\ WebStyles[sub].isInherited) IN
        IF isUp /\ parent # Absent THEN CssComputed(s, cx, parent, sub) ELSE CssComputedText(s, cx, target, sub, CssInitialOf(sub), base)
      Asked(sub) ==
        LET found == WebStyleFind(parsed, sub) IN
        IF found = Absent THEN Absent ELSE IF found.value \in WebStyleWide THEN Wide(sub, found.value) ELSE CssComputedText(s, cx, target, sub, found.value, base)
      isRolled == CssIsWord(CssNoSpace(given.ts), 1, N("revert")) \/ CssIsWord(CssNoSpace(given.ts), 1, N("revert-layer"))
      now == CssCustomText(s, cx, target, name)
      registered == CssRegisteredAt(cx, name)
      syntax == IF registered = Absent THEN Empty ELSE registered.node
      Typed(ts) == LET typed == CssTyped(s, cx, target, syntax, ts, Absent) IN IF typed.ok THEN CssRawText(typed.ts) ELSE Absent
      first == CssLocalFirst(s, cx, target, name, {})
      initial == IF (IF cx.env = Absent THEN FALSE ELSE CssIsLocal(cx.env, name)) THEN IF first.ok THEN CssRawText(first.ts) ELSE Absent ELSE IF registered = Absent THEN Absent ELSE IF registered.initial = Absent THEN Absent ELSE Typed(CssTokensOf(registered.initial))
      over == CssAbove(s, cx, target, name, {})
      above == IF cx.env # Absent THEN IF over.ok THEN CssRawText(over.ts) ELSE Absent ELSE IF parent = Absent THEN initial ELSE CssCustomText(s, cx, parent, name)
      wide == WebLower(text)
      isInherited == registered = Absent \/ (IF registered = Absent THEN TRUE ELSE registered.inherits)
      asked == CASE wide = N("initial") -> initial [] wide = N("inherit") -> above [] wide = N("unset") -> IF isInherited THEN above ELSE initial [] OTHER -> Typed(given.ts)
  IN IF one = Absent THEN IF isCustom THEN now # initial ELSE \E i \in DOMAIN longhands : CssComputed(s, cx, target, longhands[i]) # CssComputedText(s, cx, target, longhands[i], CssInitialOf(longhands[i]), base)
     ELSE IF cx.naming = Absent /\ CssHasRandom(one.value) THEN FALSE
     ELSE IF ~got.ok THEN isCustom /\ now = (IF syntax = Empty THEN Absent ELSE IF isInherited THEN above ELSE initial)
     ELSE IF ~given.ok \/ isRolled THEN FALSE
     ELSE IF isCustom THEN now = asked /\ (asked # Absent \/ wide \in WebStyleWide)
     ELSE parsed # Absent /\ \A i \in DOMAIN longhands : Asked(longhands[i]) = CssComputed(s, cx, target, longhands[i])
CssStyleQuery(s, cx, target, tokens) ==
  LET ts == CssNoSpace(tokens)
      one == CssDeclaration(CssTrim(tokens), CssRawText(tokens))
      isName == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "ident" ELSE FALSE)
      name == IF one # Absent THEN one.name ELSE ts[1].v
  IN CASE ts = <<>> -> Absent
       [] (one # Absent \/ isName) /\ ~WebIsCustomStyle(name) /\ WebStyleName(name) \notin DOMAIN WebStyles -> Empty
       [] one # Absent -> CssStyleFeature(s, cx, target, one, CssNamedIn(cx.hidden, one.name))
       [] isName -> CssStyleFeature(s, cx, target, Absent, CssNamedIn(cx.hidden, ts[1].v))
       [] CssIsMarked(ts) -> CssStyleRange(s, cx, target, ts)
       [] OTHER -> CssCondition(ts, LAMBDA token : IF token.t = "block" THEN CssStyleQuery(s, cx, target, token.args) ELSE Empty)

CssContainerTest(s, cx, target, ts) ==
  CssCondition(ts, LAMBDA token :
    LET inner == CssNoSpace(token.args) IN
    CASE token.t = "function" /\ WebLower(token.v) = N("scroll-state") -> StandQuery(s, cx, target, token.args)
      [] token.t = "function" -> CssStyleQuery(s, cx, target, token.args)
      [] CssIsCondition(inner) -> CssContainerTest(s, cx, target, inner)
      [] OTHER -> CssSizeQuery(s, cx, target, token.args))
\* A rule's queries hold for a node where one of them does, each for the nearest container from the node up that supports all it asks for.
CssContainerMet(s, cx, rule, node) == \E i \in DOMAIN rule.conditions : CssContainerHolds(s, IF cx.naming = Absent /\ cx.asker = Absent /\ cx.tree = Absent THEN cx ELSE [cx EXCEPT !.naming = Absent, !.asker = Absent, !.tree = Absent], rule.conditions[i], node)
CssContainerHolds(s, cx, one, node) ==
  LET target == CssPlainTarget(node)
      names == Range(WebSplit(CssComputed(s, cx, target, N("container-name")), 1, 1, <<>>))
      isTall == CssWritingSides(s, cx, target).isTall
      sized == one.needs \cap CssSizeFeatures
      Axis(name) == CASE name = N("width") -> {1} [] name = N("height") -> {2} [] name = N("inline-size") -> {IF isTall THEN 2 ELSE 1} [] name = N("block-size") -> {IF isTall THEN 1 ELSE 2} [] OTHER -> {1, 2}
      isNamed == one.name = <<>> \/ CssIdentText(one.name) \in names
      isStated == CssNeedsScroll \notin one.needs \/ N("scroll-state") \in Range(WebSplit(CssComputed(s, cx, target, N("container-type")), 1, 1, <<>>))
      isAble == sized = {} \/ UNION {Axis(name) : name \in sized} \subseteq CssContainerAxes(s, cx, target)
      next == CssContainerHolds(s, cx, one, WebFlatParent(s, node))
  IN CASE node = Null \/ CssNeedsUnknown \in one.needs -> FALSE
       [] ~WebIs(s, node, "Element") \/ ~isNamed \/ ~isAble \/ ~isStated -> next
       [] OTHER -> one.query = <<>> \/ CssContainerTest(s, cx, target, one.query) = TRUE
CSSContainerRule_get_containerName(s, this) == LET list == O(s, this).slots.conditions IN Ok(s, Str(IF Len(list) # 1 THEN <<>> ELSE IF list[1].name = <<>> THEN <<>> ELSE CssIdentText(list[1].name)))
CSSContainerRule_get_containerQuery(s, this) == LET list == O(s, this).slots.conditions IN Ok(s, Str(IF Len(list) # 1 THEN <<>> ELSE list[1].text))
CSSContainerRule_get_conditions(s, this) ==
  LET list == O(s, this).slots.conditions
      Name(one) == IF one.name = <<>> THEN <<>> ELSE CssIdentText(one.name)
      made == WebFold(LAMBDA acc, one : LET record == WebRecord(acc.s, <<<<SV("name"), Str(Name(one))>>, <<SV("query"), Str(one.text)>>>>) IN [s |-> record.s, list |-> Append(acc.list, record.v)], [s |-> s, list |-> <<>>], list)
  IN WebKeptArray(made.s, this, "keptConditions", made.list)
