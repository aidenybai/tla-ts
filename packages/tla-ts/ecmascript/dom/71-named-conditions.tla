\* Conditions with names: @custom-media (Media Queries 5 §3) and @supports-condition (CSS Conditional 5 §3). A document's view tells of its named
\* conditions with words such as --narrow:true, so rules of every tree see them.
AliasIsName(ts) == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "ident" ELSE FALSE) /\ (IF Len(ts) = 1 THEN TypedIsVariable(ts[1].v) ELSE FALSE)
AliasSaid(view, name, word) == \E i \in 3..Len(view) : view[i] = name \o <<58>> \o word
\* The names that a condition asks for.
AliasNames(ts) ==
  LET Of(token) == IF token.t \notin {"block", "function"} THEN {} ELSE LET inner == CssNoSpace(token.args) IN IF AliasIsName(inner) THEN {inner[1].v} ELSE AliasNames(inner)
  IN UNION {Of(ts[i]) : i \in DOMAIN ts}
AliasMedia(prelude) ==
  LET ts == CssTrim(prelude)
      rest == CssTrim(Tail(ts))
      word == IF rest = <<>> THEN <<>> ELSE IF rest[1].t = "ident" THEN WebLower(rest[1].v) ELSE <<>>
      isWord == word \in {N("true"), N("false")}
  IN IF ts = <<>> THEN Absent ELSE IF ~AliasIsName(<<ts[1]>>) \/ (isWord /\ Len(rest) > 1) THEN Absent
     ELSE CssRuleOf("custom-media", [name |-> ts[1].v, word |-> IF isWord THEN word ELSE Absent, queries |-> IF isWord THEN <<>> ELSE CssMediaQueries(rest)])
\* Whether a rule of @supports or @import applies, where named is the text of a condition that asks for names, or Absent.
AliasNamed(ts) == IF AliasNames(ts) = {} THEN Absent ELSE CssRawText(ts)
CssIsMet(rule, view) == IF rule.named = Absent THEN rule.isMet ELSE CssSupports(CssTokensOf(rule.named), [CssContext EXCEPT !.known = view])

\* The rules with names that count in a list of rules, in order.
AliasRules(rules, view) ==
  LET Of(rule) ==
        IF rule.k \in {"custom-media", "supports-condition"} THEN <<rule>> ELSE IF rule.k # "import" THEN <<>> ELSE IF CssIsMet(rule, view) /\ CssMediaMetIn(rule.queries, view) THEN AliasRules(rule.rules, view) ELSE <<>>
  IN ConcatMap(rules, Of)
AliasAsks(rule) == IF rule.word # Absent THEN {} ELSE AliasNames(CssTokensOf(CssMediaText(rule.queries)))
\* The names that some names lead to in a table of custom media queries.
AliasReach(table, names, seen) ==
  LET next == (names \cap DOMAIN table) \ seen IN IF next = {} THEN seen \cup names ELSE AliasReach(table, UNION {AliasAsks(table[name]) : name \in next}, seen \cup next)
AliasIsLooped(table, name) == name \in AliasReach(table, AliasAsks(table[name]), {})
AliasIsTrue(table, name, view) ==
  LET rule == table[name] IN IF rule.word # Absent THEN rule.word = N("true") ELSE CssMediaMetIn(rule.queries, view \o AliasTold(table, AliasAsks(rule), view))
\* What a view tells of some custom media queries. A loop leaves the ones in it undefined.
AliasTold(table, names, view) ==
  LET told == SelectSeq(SetToSeqFrom(names \cap DOMAIN table, <<>>), LAMBDA name : ~AliasIsLooped(table, name))
  IN [i \in DOMAIN told |-> told[i] \o <<58>> \o (IF AliasIsTrue(table, told[i], view) THEN N("true") ELSE N("false"))] \o <<>>
AliasWords(s, doc, view) ==
  LET sheets == SelectSeq(CssSheets(s, doc).v \o CssAdopted(s, doc), LAMBDA sheet : ~O(s, sheet).slots.isDisabled /\ CssMediaMetIn(O(s, sheet).slots.queries, view))
      rules == ConcatMap(sheets, LAMBDA sheet : AliasRules(CssTreesOf(s, O(s, sheet).slots.rules), view))
      Table(k) == WebFold(LAMBDA acc, rule : IF rule.k = k THEN (rule.name :> rule) @@ acc ELSE acc, <<>>, rules)
      medias == Table("custom-media")
      conditions == Table("supports-condition")
      met == SelectSeq(SetToSeqFrom(DOMAIN conditions, <<>>), LAMBDA name : conditions[name].isMet)
  IN AliasTold(medias, DOMAIN medias, view) \o [i \in DOMAIN met |-> met[i] \o N(":supported")] \o <<>>

\* Whether everything in a block is supported, from i on.
AliasHolds(ts, i) ==
  LET item == ParserItem(ts, i)
      block == ts[item.i - 1]
      isBlock == ParserIsBlock(ts, item.i - 1)
      rule == item.rule
      text == CssIdentText(rule.name) \o <<58>> \o CssRawText(rule.body)
      one == CssDeclaration(CssTokensOf(text), text)
      units == CssRawText(SubSeq(ts, i, item.i - 1))
      plain == CssOneRule(units, CssContext)
      nested == CssOneRule(units, [CssContext EXCEPT !.isTop = FALSE, !.isBody = TRUE, !.isNested = TRUE, !.at = N("style")])
      made == IF plain = Absent THEN nested ELSE plain
      IsKnown == IF made = Absent THEN FALSE ELSE IF made.k # "container" THEN TRUE ELSE \A k \in DOMAIN made.conditions : CssNeedsUnknown \notin made.conditions[k].needs
      list == CssList(rule.prelude, [isReal |-> FALSE, isInHas |-> FALSE, isRelative |-> TRUE, isStrict |-> TRUE, names |-> <<>>])
      isWell ==
        CASE rule.k = "declaration" -> IF one = Absent THEN FALSE ELSE CssIsSupported(one.name, one.value, one.text)
          [] rule.k = "at" -> IsKnown /\ (WebLower(rule.name) \notin CssConditional \/ ~isBlock \/ AliasHolds(block.args, 1))
          [] OTHER -> list # Absent /\ AliasHolds(block.args, 1)
  IN IF i > Len(ts) THEN TRUE ELSE IF ts[i].t = "space" \/ CssIsChar(ts, i, 59) THEN AliasHolds(ts, i + 1) ELSE IF rule = Absent THEN FALSE ELSE isWell /\ AliasHolds(ts, item.i)

CSSCustomMediaRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
CSSCustomMediaRule_get_query(s, this) ==
  LET word == O(s, this).slots.word IN IF word # Absent THEN Ok(s, Bool(word = N("true"))) ELSE WebSame(s, this, "mediaList", "MediaList", [of |-> this])
CSSSupportsConditionRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
\* The text of a rule's descriptor.
AliasDescriptor(s, this, name) == LET one == WebStyleFind(O(s, this).slots.block, name) IN Ok(s, IF one = Absent THEN EmptyStr ELSE Str(one.value))
CSSColorProfileRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
CSSColorProfileRule_get_src(s, this) == AliasDescriptor(s, this, N("src"))
CSSColorProfileRule_get_renderingIntent(s, this) == AliasDescriptor(s, this, N("rendering-intent"))
CSSColorProfileRule_get_components(s, this) == AliasDescriptor(s, this, N("components"))
CSSViewTransitionRule_get_navigation(s, this) == AliasDescriptor(s, this, N("navigation"))
CSSViewTransitionRule_get_types(s, this) ==
  LET text == Val(AliasDescriptor(s, this, N("types"))).value
      words == IF text = N("none") THEN <<>> ELSE CssNoSpace(CssTokensOf(text))
  IN WebKeptArray(s, this, "typeList", [i \in DOMAIN words |-> Str(words[i].v)] \o <<>>)

\* Element.matchContainer() (CSS Conditional 5).
Element_matchContainer(s, this, a) ==
  LET read == CssContainer(CssTokensOf(a[1].value))
      made == WebAlloc(s, "ContainerQueryList", [element |-> this, conditions |-> read.conditions])
  IN IF read = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(made.s, made.v)
ContainerQueryList_get_query(s, this) == Ok(s, Str(CssContainerText(O(s, this).slots.conditions)))
ContainerQueryList_get_matches(s, this) ==
  LET slots == O(s, this).slots
      ready == CssReady(s, slots.element)
      from == WebFlatParent(s, slots.element)
  IN IF ~WebIsConnected(s, slots.element) THEN Ok(s, False)
     ELSE Ok(ready.s, Bool(CssContainerMet(ready.s, ready.cx, [conditions |-> slots.conditions], from)))
