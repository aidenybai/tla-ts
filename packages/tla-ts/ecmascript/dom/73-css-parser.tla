\* CSS Parser API. The draft leaves the parsing to CSS Syntax: a block holds declarations and rules, so no at-rule needs an option to tell
\* its kind. An identifier becomes a CSSKeywordValue, a number a CSSUnitValue, and a space, a delimiter or any other token a string.
ParserIsBlock(ts, i) == IF i > Len(ts) THEN FALSE ELSE IF ts[i].t = "block" THEN ts[i].v = 123 ELSE FALSE
ParserEnd(ts, i, hasEnd) == IF i > Len(ts) THEN i ELSE IF ParserIsBlock(ts, i) \/ (hasEnd /\ CssIsChar(ts, i, 59)) THEN i ELSE ParserEnd(ts, i + 1, hasEnd)
ParserStop(ts, i) == IF i > Len(ts) THEN i ELSE IF CssIsChar(ts, i, 59) THEN i ELSE ParserStop(ts, i + 1)
\* The at-rule at i, as [rule, i], where i is the token after it.
ParserAt(ts, i) ==
  LET end == ParserEnd(ts, i + 1, TRUE)
  IN [i |-> end + 1, rule |-> [k |-> "at", name |-> ts[i].v, prelude |-> CssTrim(SubSeq(ts, i + 1, end - 1)), body |-> IF ParserIsBlock(ts, end) THEN ParserItems(ts[end].args, 1, <<>>) ELSE Absent]]
\* The qualified rule at i, which is Absent where it has no block or starts as a custom property does.
ParserQualified(ts, i, isNested) ==
  LET end == ParserEnd(ts, i, isNested)
      colon == CssPast(ts, i + 1)
      isCustom == ts[i].t = "ident" /\ CssIsChar(ts, colon, 58) /\ (IF ts[i].t = "ident" THEN TypedIsVariable(ts[i].v) ELSE FALSE)
  IN CASE isCustom /\ isNested -> [i |-> ParserStop(ts, i) + 1, rule |-> Absent] [] isCustom \/ ~ParserIsBlock(ts, end) -> [i |-> end + 1, rule |-> Absent]
       [] OTHER -> [i |-> end + 1, rule |-> [k |-> "qualified", prelude |-> CssTrim(SubSeq(ts, i, end - 1)), body |-> ParserItems(ts[end].args, 1, <<>>)]]
\* The declaration that tokens are, or Absent.
ParserDeclared(ts) ==
  LET colon == CssPast(ts, 2)
      body == CssTrim(SubSeq(ts, colon + 1, Len(ts)))
      isName == IF ts = <<>> THEN FALSE ELSE ts[1].t = "ident"
      hasBlock == \E i \in DOMAIN body : ParserIsBlock(body, i)
  IN IF ~isName \/ ~CssIsChar(ts, colon, 58) THEN Absent ELSE IF hasBlock /\ Len(body) > 1 /\ ~TypedIsVariable(ts[1].v) THEN Absent ELSE [k |-> "declaration", name |-> ts[1].v, body |-> body]
\* The rules from i on, where a style sheet skips the marks of an HTML comment.
ParserRules(ts, i, isSheet, acc) ==
  LET read == IF ts[i].t = "at" THEN ParserAt(ts, i) ELSE ParserQualified(ts, i, FALSE)
  IN IF i > Len(ts) THEN acc ELSE IF ts[i].t = "space" \/ (isSheet /\ ts[i].t = "comment") THEN ParserRules(ts, i + 1, isSheet, acc)
     ELSE ParserRules(ts, read.i, isSheet, IF read.rule = Absent THEN acc ELSE Append(acc, read.rule))
\* What a block contains, from i on.
ParserItem(ts, i) ==
  LET stop == ParserStop(ts, i)
      declared == ParserDeclared(SubSeq(ts, i, stop - 1))
  IN IF ts[i].t = "at" THEN ParserAt(ts, i) ELSE IF declared # Absent THEN [i |-> stop + 1, rule |-> declared] ELSE ParserQualified(ts, i, TRUE)
ParserItems(ts, i, acc) ==
  LET read == ParserItem(ts, i) IN IF i > Len(ts) THEN acc ELSE IF ts[i].t = "space" \/ CssIsChar(ts, i, 59) THEN ParserItems(ts, i + 1, acc) ELSE ParserItems(ts, read.i, IF read.rule = Absent THEN acc ELSE Append(acc, read.rule))

\* Fills an object with a name and lists, whose arrays are the slots prelude, body and args. The slot lists has them for its text.
ParserFill(s, this, name, lists) ==
  LET Freeze(t, list) == LET made == WebFrozenArray(t, list) IN [s |-> made.s, v |-> Val(made)]
      Step(acc, key) ==
        LET inner == TypedEach(acc, lists[key], Freeze)
            made == IF key = "args" THEN Freeze(inner.s, inner.v) ELSE Freeze(acc, lists[key])
        IN IF key \notin DOMAIN lists THEN acc ELSE IF lists[key] = Absent THEN SetSlots(acc, this, (key :> Null)) ELSE SetSlots(made.s, this, (key :> made.v))
  IN WebFold(Step, SetSlots(s, this, [name |-> Str(name), lists |-> lists]), <<"prelude", "body", "args">>)
ParserMake(s, iface, name, lists) == LET made == WebAlloc(s, iface, <<>>) IN [s |-> ParserFill(made.s, made.v, name, lists), v |-> made.v]
\* Makes the CSSTokens of component values, as [s, v].
ParserTokens(s, ts) == WebFold(LAMBDA acc, token : LET made == ParserToken(acc.s, token) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], ts)
ParserLists(s, ts) ==
  WebFold(LAMBDA acc, part : LET made == ParserTokens(acc.s, part) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], IF ts = <<>> THEN <<>> ELSE WebTokenSplit(ts, 44))
ParserToken(s, token) ==
  LET inner == ParserTokens(s, token.args)
      args == ParserLists(s, token.args)
      unit == CASE token.t = "number" -> N("number") [] token.t = "percentage" -> N("percent") [] OTHER -> WebLower(token.v)
  IN CASE token.t = "ident" -> TypedWord(s, token.v)
       [] token.t = "function" -> ParserMake(args.s, "CSSParserFunction", token.v, [args |-> args.v])
       [] token.t = "block" -> ParserMake(inner.s, "CSSParserBlock", <<token.v, CssClosers[token.v]>>, [body |-> inner.v])
       [] token.t \in {"number", "percentage", "dimension"} -> IF TypedUnitType(unit) = Absent THEN [s |-> s, v |-> Str(CssTokenText(token))] ELSE WebAlloc(s, "CSSUnitValue", [value |-> StrToNum(token.raw), unit |-> unit, text |-> Absent])
       [] OTHER -> [s |-> s, v |-> Str(CssTokenText(token))]
ParserRule(s, rule) ==
  LET prelude == ParserTokens(s, rule.prelude)
      body == ParserRuleList(prelude.s, IF rule.body = Absent THEN <<>> ELSE rule.body)
      tokens == ParserTokens(s, rule.body)
  IN CASE rule.k = "declaration" -> ParserMake(tokens.s, "CSSParserDeclaration", rule.name, [body |-> tokens.v])
       [] rule.k = "at" -> ParserMake(body.s, "CSSParserAtRule", rule.name, [prelude |-> prelude.v, body |-> IF rule.body = Absent THEN Absent ELSE body.v])
       [] OTHER -> ParserMake(body.s, "CSSParserQualifiedRule", <<>>, [prelude |-> prelude.v, body |-> body.v])
ParserRuleList(s, rules) == WebFold(LAMBDA acc, rule : LET made == ParserRule(acc.s, rule) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], rules)

ParserGiven(value) == IF value = Absent THEN <<>> ELSE value
CSSParserAtRule_new(s, this, a) == Ok(ParserFill(s, this, a[1].value, [prelude |-> a[2], body |-> a[3]]), this)
CSSParserQualifiedRule_new(s, this, a) == Ok(ParserFill(s, this, <<>>, [prelude |-> a[1], body |-> ParserGiven(a[2])]), this)
CSSParserDeclaration_new(s, this, a) == Ok(ParserFill(s, this, a[1].value, [body |-> ParserGiven(a[2])]), this)
CSSParserBlock_new(s, this, a) == IF a[1].value \notin {N("[]"), N("{}"), N("()")} THEN ThrowTypeError(s) ELSE Ok(ParserFill(s, this, a[1].value, [body |-> a[2]]), this)
CSSParserFunction_new(s, this, a) == Ok(ParserFill(s, this, a[1].value, [args |-> a[2]]), this)
WebSlots_CSSParserAtRule == {"name", "prelude", "body"}
WebSlots_CSSParserQualifiedRule == {"prelude", "body"}
WebSlots_CSSParserDeclaration == {"name", "body"}
WebSlots_CSSParserBlock == {"name", "body"}
WebSlots_CSSParserFunction == {"name", "args"}

\* Joins the texts of tokens, with a comment between two that would be read as others.
ParserJoined(s, list) ==
  LET Step(acc, item) ==
        LET text == ParserText(s, item)
            before == CssTokensOf(acc)
            after == CssTokensOf(text)
            isFused == before # <<>> /\ after # <<>> /\ (IF before # <<>> /\ after # <<>> THEN CssIsFused(before[Len(before)], after[1]) ELSE FALSE)
        IN acc \o (IF isFused THEN N("/**/") ELSE <<>>) \o text
  IN WebFold(Step, <<>>, list)
ParserText(s, v) ==
  LET slots == O(s, v).slots
      lists == slots.lists
      Rules(list) == N("{ ") \o ConcatMap(list, LAMBDA rule : ParserText(s, rule) \o <<32>>) \o <<125>>
      prelude == ParserJoined(s, lists.prelude)
  IN IF v.type = "string" THEN v.value ELSE
     CASE slots.iface = "CSSParserFunction" -> CssIdentText(slots.name.value) \o <<40>> \o JoinUnits([i \in DOMAIN lists.args |-> ParserJoined(s, lists.args[i])] \o <<>>, <<44>>) \o <<41>>
       [] slots.iface = "CSSParserBlock" -> <<slots.name.value[1]>> \o ParserJoined(s, lists.body) \o <<slots.name.value[2]>>
       [] slots.iface = "CSSParserDeclaration" -> CssIdentText(slots.name.value) \o N(": ") \o ParserJoined(s, lists.body) \o <<59>>
       [] slots.iface = "CSSParserQualifiedRule" -> prelude \o (IF prelude = <<>> THEN <<>> ELSE <<32>>) \o Rules(lists.body)
       [] slots.iface = "CSSParserAtRule" -> <<64>> \o CssIdentText(slots.name.value) \o (IF prelude = <<>> THEN <<>> ELSE <<32>> \o prelude) \o (IF lists.body = Absent THEN <<59>> ELSE <<32>> \o Rules(lists.body))
       [] OTHER -> TypedText(s, v)
CSSParserAtRule_toString(s, this, a) == Ok(s, Str(ParserText(s, this)))
CSSParserQualifiedRule_toString(s, this, a) == Ok(s, Str(ParserText(s, this)))
CSSParserDeclaration_toString(s, this, a) == Ok(s, Str(ParserText(s, this)))
CSSParserBlock_toString(s, this, a) == Ok(s, Str(ParserText(s, this)))
CSSParserFunction_toString(s, this, a) == Ok(s, Str(ParserText(s, this)))

\* Parses text, or what a stream of text or bytes gives.
ParserParsed(s, kind, units) ==
  LET ts == CssTokensOf(units)
      rules == CASE kind = "sheet" -> ParserRules(ts, 1, TRUE, <<>>) [] kind = "contents" -> ParserItems(ts, 1, <<>>) [] OTHER -> ParserRules(ts, 1, FALSE, <<>>)
      whole == CssTrim(ts)
      \* A single rule takes all of the text (CSS Syntax §5.4.6).
      one == IF whole = <<>> THEN [i |-> 0, rule |-> Absent] ELSE IF whole[1].t = "at" THEN ParserAt(whole, 1) ELSE ParserQualified(whole, 1, FALSE)
      isOne == one.rule # Absent /\ one.i > Len(whole)
      made == IF kind = "rule" THEN ParserRule(s, one.rule) ELSE ParserRuleList(s, rules)
  IN IF kind = "rule" THEN IF isOne THEN Ok(made.s, made.v) ELSE WebThrow(s, "SyntaxError") ELSE CreateArrayFromList(made.s, made.v)
ParserFrom(s, source, kind) ==
  LET reader == ReaderAcquire(s, source, "ReadableStreamDefaultReader")
      all == StreamReadAll(reader.s, Val(reader), TRUE)
      read == StreamThen(all.s, all.v, "parserRead", "", kind)
      parsed == ParserParsed(s, kind, source.value)
  IN IF source.type # "string" THEN IF IsAbrupt(reader) THEN reader ELSE Ok(read.s, read.v) ELSE IF IsAbrupt(parsed) THEN parsed ELSE WebResolved(parsed.s, Val(parsed))
CSS_parseStylesheet(s, this, a) == ParserFrom(s, a[1], "sheet")
CSS_parseRuleList(s, this, a) == ParserFrom(s, a[1], "rules")
CSS_parseRule(s, this, a) == ParserFrom(s, a[1], "rule")
CSS_parseDeclarationList(s, this, a) == ParserFrom(s, a[1], "contents")
CSS_parseDeclaration(s, this, a) ==
  LET declared == ParserDeclared(CssTrim(CssTokensOf(a[1].value)))
      made == ParserRule(s, declared)
  IN IF declared = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(made.s, made.v)
CSS_parseValue(s, this, a) ==
  LET ts == CssTrim(CssTokensOf(a[1].value))
      made == ParserToken(s, ts[1])
  IN IF Len(ts) # 1 THEN WebThrow(s, "SyntaxError") ELSE Ok(made.s, made.v)
CSS_parseValueList(s, this, a) == LET made == ParserTokens(s, CssTokensOf(a[1].value)) IN CreateArrayFromList(made.s, made.v)
CSS_parseCommaValueList(s, this, a) ==
  LET lists == ParserLists(s, CssTokensOf(a[1].value))
      arrays == TypedEach(lists.s, lists.v, LAMBDA t, list : LET made == CreateArrayFromList(t, list) IN [s |-> made.s, v |-> Val(made)])
  IN CreateArrayFromList(arrays.s, arrays.v)
