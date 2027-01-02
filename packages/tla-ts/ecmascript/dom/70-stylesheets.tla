\* Style sheets (CSS Syntax §5 and CSSOM §6). A parsed rule is a record of its kind k, its nested rules and its
\* declarations, from which CssMake makes the rule's object. Positions are in the sheet's text, so that a
\* custom property keeps its own.
CssScan(in, i, end, stops) == IF i > end THEN end + 1 ELSE IF in[i] \in stops THEN i ELSE CssScan(in, CssToken(in, i).i, end, stops)
CssPieces(in, from, to) == CssTokens(SubSeq(in, from, to), 1, 0, <<>>).v
\* The position after the block at i, and the last one in it.
CssBlockAt(in, i, end) == LET after == CssToken(in, i).i IN [i |-> after, to |-> IF after - 1 > i /\ in[after - 1] = 125 THEN after - 2 ELSE after - 1]
CssRuleOf(k, fields) == fields @@ [k |-> k, rules |-> <<>>, block |-> <<>>]
CssContext == [names |-> <<>>, isTop |-> TRUE, isBody |-> FALSE, isNested |-> FALSE, isMain |-> FALSE, isMixin |-> FALSE, isQuirky |-> FALSE, isStyled |-> FALSE, at |-> <<>>, known |-> <<>>]
CssFlushed(st) == IF st.run = <<>> THEN st ELSE [st EXCEPT !.rules = Append(@, CssRuleOf(st.k, [block |-> st.run])), !.run = <<>>]
CssAdded(st, rule) == IF rule = Absent THEN st ELSE LET flushed == CssFlushed(st) IN [flushed EXCEPT !.rules = Append(@, rule)]
CssContent(in, start, end, ctx, st) ==
  LET token == CssToken(in, start)
      semi == CssScan(in, start, end, {59})
      stop == CssScan(in, start, end, {59, 123})
      brace == CssScan(in, start, end, IF ctx.isNested THEN {59, 123} ELSE {123})
      pieces == CssPieces(in, start, semi - 1)
      tokens == IF ctx.isQuirky THEN CssQuirkRead(pieces) ELSE pieces
      text == SubSeq(in, start, semi - 1)
      Read(acc) == IF st.k = "locals" THEN CssLocalRead(tokens, text, acc) ELSE IF ctx.at = N("private") THEN CssPrivateRead(tokens, text, acc) ELSE WebStyleRead(tokens, text, acc)
      block == Read(<<>>)
      grown == Read(IF ctx.isMain /\ st.rules = <<>> THEN st.main ELSE st.run)
      with == IF ctx.isMain /\ st.rules = <<>> THEN [st EXCEPT !.main = grown] ELSE [st EXCEPT !.run = grown]
      one == CssDeclaration(tokens, text)
      isDeclaration == ctx.isBody /\ one # Absent /\ (block # <<>> \/ CssScan(in, start, semi - 1, {123}) = semi)
      isBlock == stop <= end /\ in[stop] = 123
      body == CssBlockAt(in, stop, end)
      rule == CssBlockAt(in, brace, end)
      atRule == CssAtRule(in, WebLower(token.v.v), CssTrim(CssPieces(in, token.i, stop - 1)), SubSeq(in, token.i, stop - 1), IF isBlock THEN <<stop + 1, body.to>> ELSE Absent, ctx)
      isLikeCustom == token.v.t = "ident" /\ CssIsChar(tokens, CssPast(tokens, 2), 58) /\ (IF token.v.t = "ident" THEN WebIsCustomStyle(token.v.v) ELSE FALSE)
      isNamespace == IF atRule = Absent THEN FALSE ELSE atRule.k = "namespace" /\ \A i \in DOMAIN st.rules : st.rules[i].k \in {"import", "layers", "namespace"}
      next == IF isNamespace THEN [ctx EXCEPT !.names = (atRule.prefix :> atRule.url) @@ @] ELSE ctx
  IN CASE start > end -> CssFlushed(st)
       [] in[start] \in {9, 10, 32} \/ (in[start] = 59 /\ ctx.isBody) \/ token.v = Absent -> CssContent(in, token.i, end, ctx, st)
       [] token.v.t = "comment" /\ ctx.at = <<>> -> CssContent(in, token.i, end, ctx, st)
       [] token.v.t = "at" -> CssContent(in, IF isBlock THEN body.i ELSE stop + 1, end, next, CssAdded(st, atRule))
       \* A keyframe has no important declarations (CSS Animations 1 §3).
       [] isDeclaration -> CssContent(in, semi + 1, end, ctx, IF ctx.at = N("keyframes") /\ one.isImportant THEN st ELSE with)
       [] brace > end -> CssFlushed(st)
       [] in[brace] = 59 -> CssContent(in, brace + 1, end, ctx, st)
       [] st.k = "locals" \/ ctx.at = N("private") -> CssContent(in, rule.i, end, ctx, st)
       [] isLikeCustom -> CssContent(in, IF ctx.isNested THEN semi + 1 ELSE rule.i, end, ctx, st)
       [] OTHER -> CssContent(in, rule.i, end, ctx, CssAdded(st, CssStyleRuleOf(in, CssTrim(CssPieces(in, start, brace - 1)), brace + 1, rule.to, ctx)))
\* What reading has so far, where k is the kind of the rules that runs of declarations become.
CssEmptyState == [main |-> <<>>, run |-> <<>>, rules |-> <<>>, k |-> "nested"]
CssStateFor(ctx) == IF ctx.at = N("function") THEN [CssEmptyState EXCEPT !.k = "locals"] ELSE CssEmptyState
CssRulesOf(units, isQuirky) == LET in == CssPrepared(units) IN CssContent(in, 1, Len(in), [CssContext EXCEPT !.isQuirky = isQuirky], CssEmptyState).rules
CssSelectorContext(ctx) == [isReal |-> FALSE, isInHas |-> FALSE, isRelative |-> ctx.isNested, names |-> ctx.names]
CssStyleRuleOf(in, prelude, from, to, ctx) ==
  LET parsed == CssList(prelude, CssSelectorContext(ctx))
      list == IF parsed = Absent THEN Absent ELSE CssPrefixed(parsed, ctx)
      content == CssContent(in, from, to, [ctx EXCEPT !.isBody = TRUE, !.isNested = TRUE, !.isMain = TRUE, !.isStyled = TRUE, !.at = N("style")], CssEmptyState)
      frame == CssFrameKeys(prelude)
      inner == CssContent(in, from, to, [ctx EXCEPT !.isBody = TRUE, !.isMain = TRUE], CssEmptyState)
  IN IF ctx.at = N("keyframes") THEN IF frame = Absent THEN Absent ELSE CssRuleOf("keyframe", [keys |-> frame, block |-> SelectSeq(inner.main, LAMBDA d : ~d.important /\ CssIsFramed(d.name))])
     ELSE IF list = Absent THEN Absent ELSE CssRuleOf("style", [selector |-> list, block |-> content.main, rules |-> content.rules])
CssIsFramed(name) == name \in {N("animation-timing-function"), N("animation-composition")} \/ Len(name) < 9 \/ SubSeq(name, 1, 9) # N("animation")
\* A nested style rule's selectors start with &, unless they name it (CSS Nesting §3.1).
CssPrefixed(list, ctx) ==
  LET isNamed == <<>> \in DOMAIN ctx.names
      Implied == [k |-> "type", ns |-> "named", name |-> Absent, lower |-> Absent, url |-> ctx.names[<<>>], prefix |-> <<>>]
      IsFree(simple) == simple = <<>> \/ simple[1].k \in {"type", "nest"} \/ \E i \in DOMAIN simple : simple[i].k = "pseudo" /\ simple[i].name \in {"host", "host()", "host-context()"}
      InHost(simple) == [i \in DOMAIN simple |-> IF simple[i].k # "pseudo" THEN simple[i] ELSE IF simple[i].name \notin {"host()", "host-context()"} \/ IsFree(WebFieldOr(simple[i], "host", <<>>)) THEN simple[i] ELSE [simple[i] EXCEPT !.host = <<Implied>> \o @]]
      Typed(parts) == IF ~isNamed THEN parts ELSE [i \in DOMAIN parts |-> IF IsFree(parts[i].simple) THEN [parts[i] EXCEPT !.simple = InHost(@)] ELSE [parts[i] EXCEPT !.simple = <<Implied>> \o @]]
      Each(given) == LET parts == Typed(given) IN IF ctx.at = N("style") /\ ctx.isNested /\ (parts[1].comb # 32 \/ ~CssHasNest(<<parts>>)) THEN <<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>> \o parts ELSE parts IN [i \in DOMAIN list |-> Each(list[i])]
CssFrameKeys(prelude) ==
  LET parts == CssCommas(prelude)
      Key(ts) ==
        LET range == WebLower(ts[1].v)
            isRanged == Len(ts) = 2 /\ ts[1].t = "ident" /\ range \in TimelineNames
            got == CssMatchNumber([name |-> "percentage", least |-> Absent, most |-> Absent], ts, Len(ts))
            isWhole == isRanged \/ (IF got[1].v[1].t = "number" THEN CssClamp(got[1].v[1].n, 0, 100) = got[1].v[1].n ELSE TRUE)
        IN CASE CssIsWord(ts, 1, N("from")) /\ Len(ts) = 1 -> N("0%") [] CssIsWord(ts, 1, N("to")) /\ Len(ts) = 1 -> N("100%")
             [] ts = <<>> \/ (Len(ts) # 1 /\ ~isRanged) -> Absent
             [] got = <<>> \/ ~isWhole -> Absent
             [] OTHER -> (IF isRanged THEN range \o <<32>> ELSE <<>>) \o CssPartText(got[1].v[1])
      keys == [i \in DOMAIN parts |-> Key(CssNoSpace(parts[i]))]
  IN IF \E i \in DOMAIN keys : keys[i] = Absent THEN Absent ELSE keys
CssConditional == {N("media"), N("supports"), N("container"), N("layer"), N("scope"), N("starting-style")}
CssIdents(parts) == \A i \in DOMAIN parts : Len(parts[i]) = 1 /\ parts[i][1].t = "ident"
\* A layer's name is identifiers with stops between them.
CssLayerName(ts) ==
  LET isWell == ts # <<>> /\ Len(ts) % 2 = 1 /\ \A i \in DOMAIN ts : IF i % 2 = 1 THEN ts[i].t = "ident" /\ WebLower(ts[i].v) \notin WebStyleWide ELSE CssIsChar(ts, i, 46)
  IN IF isWell THEN [i \in 1..((Len(ts) + 1) \div 2) |-> ts[2 * i - 1].v] ELSE Absent
CssLayerText(name) == SvgJoin([i \in DOMAIN name |-> CssIdentText(name[i])], <<46>>)
CssUrlOf(token) ==
  LET part == CssUrlPart(token) IN IF token.t = "string" THEN token.v ELSE IF part = Absent THEN Absent ELSE part.v
CssModifiersOf(token) == LET part == CssUrlPart(token) IN IF part = Absent THEN <<>> ELSE WebFieldOr(part, "mods", <<>>)
\* The options of a request as an address's modifiers change them.
CssRequested(options, mods) ==
  LET Step(acc, one) ==
        CASE one[1] = N("cross-origin") -> [acc EXCEPT !.mode = N("cors"), !.credentials = IF one[2] = N("anonymous") THEN N("same-origin") ELSE N("include")]
          [] one[1] = N("integrity") -> [acc EXCEPT !.integrity = one[2]]
          [] OTHER -> [acc EXCEPT !.policy = one[2]]
  IN WebFold(Step, options, mods)
CssAtRule(in, name, prelude, text, body, ctx) ==
  LET isBlock == body # Absent
      ts == CssNoSpace(prelude)
      Inner(more) == CssContent(in, body[1], body[2], more, CssStateFor(more))
      grouped == Inner([ctx EXCEPT !.isTop = FALSE, !.isBody = ctx.isNested, !.isMain = FALSE, !.at = IF ctx.at = <<>> THEN name ELSE @])
      Descriptors(kind) == CssDescriptors(kind, in, body[1], body[2], <<>>)
      layers == LET parts == CssCommas(prelude) IN [i \in DOMAIN parts |-> CssLayerName(parts[i])]
      url == CssUrlOf(ts[1])
      last == CssUrlOf(ts[Len(ts)])
      scope == CssScopeOf(ts, ctx)
      isNamed == Len(ts) = 1 /\ ts[1].t = "ident"
      isDashed == isNamed /\ WebIsCustomStyle(ts[1].v)
      condition == CssSupports(prelude, ctx)
      container == CssContainer(prelude)
      page == CssPageSelectors(prelude)
      isPalette == isNamed /\ FetchStarts(ts[1].v, N("--"))
      function == CssFunctionHead(prelude)
      mixin == CssMixinHead(ts)
      apply == CssApplyHead(ts, text)
      \* The rules of a block that counts as declarations nested in a style rule.
      Nested(more) == Inner([more EXCEPT !.isTop = FALSE, !.isStyled = TRUE, !.isBody = TRUE, !.isNested = TRUE, !.isMain = FALSE]).rules
      own == Inner([ctx EXCEPT !.isMain = TRUE, !.at = name])
      \* A style rule holds only the rules that its elements are styled with (CSS Nesting §3.2).
      isClosed == ctx.isNested /\ (ctx.isStyled \/ ctx.at # N("scope"))
      property == IF isBlock THEN CssPropertyBlock(prelude, CssPropertyRead(in, body[1], body[2], <<>>)) ELSE CssPropertyStatement(prelude)
  IN CASE ctx.at = N("function") /\ name \notin {N("media"), N("supports"), N("container")} -> Absent
       [] ctx.at = N("private") /\ name = N("property") -> property
       [] (ctx.at = N("private") /\ name \notin CssConditional \ {N("scope")}) \/ (ctx.isMixin /\ name = N("layer")) -> Absent
       [] name = N("private") -> IF ctx.at # N("style") \/ ~isBlock \/ prelude # <<>> THEN Absent ELSE CssRuleOf("private", [block |-> own.main, rules |-> own.rules])
       [] name = N("apply") -> IF ctx.at # N("style") \/ apply = Absent THEN Absent ELSE CssRuleOf(IF isBlock THEN "apply-with" ELSE "apply", apply @@ [rules |-> IF isBlock THEN Nested(ctx) ELSE <<>>])
       [] name = N("contents") -> IF ~ctx.isMixin \/ prelude # <<>> THEN Absent ELSE CssRuleOf(IF isBlock THEN "contents-with" ELSE "contents", [rules |-> IF isBlock THEN Nested(ctx) ELSE <<>>])
       [] name = N("media") -> IF isBlock THEN CssRuleOf("media", [queries |-> CssMediaQueries(prelude), rules |-> grouped.rules]) ELSE Absent
       [] name = N("supports") -> IF ~isBlock \/ condition = Absent THEN Absent ELSE CssRuleOf("supports", [text |-> CssRawText(CssSupportsTokens(prelude)), isMet |-> condition, named |-> AliasNamed(ts), rules |-> grouped.rules])
       [] name = N("container") -> IF ~isBlock \/ container = Absent THEN Absent ELSE CssRuleOf("container", container @@ [text |-> CssContainerText(container.conditions), rules |-> grouped.rules])
       [] name = N("layer") ->
            IF \E i \in DOMAIN layers : layers[i] = Absent /\ ~(isBlock /\ prelude = <<>>) THEN Absent
            ELSE IF ~isBlock THEN IF isClosed THEN Absent ELSE CssRuleOf("layers", [names |-> layers])
            ELSE IF Len(layers) > 1 THEN Absent ELSE CssRuleOf("layer", [name |-> IF prelude = <<>> THEN <<>> ELSE layers[1], rules |-> grouped.rules])
       [] name = N("scope") -> IF ~isBlock \/ scope = Absent THEN Absent
            ELSE CssRuleOf("scope", scope @@ [rules |-> Inner([ctx EXCEPT !.isBody = TRUE, !.isNested = TRUE, !.isMain = FALSE, !.at = name]).rules])
       [] name = N("starting-style") -> IF ~isBlock \/ prelude # <<>> THEN Absent ELSE CssRuleOf("starting", [rules |-> grouped.rules])
       [] isClosed \/ (~ctx.isTop /\ name \in {N("import"), N("namespace")}) -> Absent
       [] name = N("import") -> IF isBlock \/ ts = <<>> THEN Absent ELSE IF url = Absent THEN Absent ELSE CssImport(url, CssModifiersOf(ts[1]), CssTrim(Tail(prelude)), ctx)
       [] name = N("namespace") ->
            IF isBlock \/ Len(ts) \notin {1, 2} \/ (Len(ts) = 2 /\ ts[1].t # "ident") THEN Absent
            ELSE IF last = Absent THEN Absent ELSE CssRuleOf("namespace", [prefix |-> IF Len(ts) = 2 THEN ts[1].v ELSE <<>>, url |-> last])
       [] name = N("custom-media") -> IF isBlock \/ ~ctx.isTop THEN Absent ELSE AliasMedia(prelude)
       [] name = N("supports-condition") ->
            IF ~isBlock \/ ~ctx.isTop \/ ~AliasIsName(ts) THEN Absent
            ELSE CssRuleOf("supports-condition", [name |-> ts[1].v, isMet |-> AliasHolds(CssPieces(in, body[1], body[2]), 1), rules |-> Nested(ctx)])
       [] name = N("property") -> property
       [] name = N("function") -> IF ~isBlock \/ function = Absent THEN Absent ELSE CssRuleOf("function", function @@ [rules |-> Inner([ctx EXCEPT !.isTop = FALSE, !.isBody = TRUE, !.isNested = TRUE, !.isMain = FALSE, !.at = name]).rules])
       [] ~isBlock -> Absent
       [] name = N("mixin") -> IF mixin = Absent THEN Absent ELSE CssRuleOf("mixin", mixin @@ [rules |-> Nested([ctx EXCEPT !.isMixin = TRUE, !.at = N("style")])])
       [] name = N("font-face") -> IF prelude = <<>> THEN CssRuleOf("font-face", [block |-> Descriptors("@font-face")]) ELSE Absent
       [] name \in {N("keyframes"), N("-webkit-keyframes")} ->
            IF Len(ts) # 1 THEN Absent ELSE IF ts[1].t \notin {"ident", "string"} \/ ts[1].v = <<>> \/ (ts[1].t = "ident" /\ WebLower(ts[1].v) \in WebStyleWide \cup {N("none"), N("default")}) THEN Absent
            ELSE CssRuleOf("keyframes", [name |-> ts[1].v, rules |-> Inner([ctx EXCEPT !.at = N("keyframes")]).rules])
       [] name = N("page") -> IF page = Absent THEN Absent ELSE LET content == CssPageContent(in, body[1], body[2], <<>>, <<>>) IN CssRuleOf("page", [selector |-> page, block |-> SelectSeq(content[1], LAMBDA d : CssIsPaged(d.name)), rules |-> content[2]])
       [] name = N("counter-style") -> IF ~isNamed THEN Absent ELSE IF TallyMayDefine(ts[1].v) THEN CssRuleOf("counter-style", [name |-> TallyName(ts[1].v), block |-> Descriptors("@counter-style")]) ELSE Absent
       [] name = N("position-try") -> IF isDashed THEN CssRuleOf("position-try", [name |-> ts[1].v, block |-> SelectSeq(Inner([ctx EXCEPT !.isBody = TRUE, !.isMain = TRUE]).main, LAMBDA d : ~d.important /\ FallIsTaken(d.name))]) ELSE Absent
       [] name = N("font-palette-values") -> IF isPalette THEN CssRuleOf("font-palette-values", [name |-> ts[1].v, block |-> Descriptors("@font-palette-values")]) ELSE Absent
       [] name = N("font-feature-values") -> IF prelude = <<>> THEN Absent ELSE CssRuleOf("font-feature-values", [family |-> CssRawText(prelude), values |-> CssFeatureValues(in, body[1], body[2], <<>>)])
       [] name = N("view-transition") -> IF prelude = <<>> THEN CssRuleOf("view-transition", [block |-> Descriptors("@view-transition")]) ELSE Absent
       [] name = N("color-profile") -> IF isNamed THEN CssRuleOf("color-profile", [name |-> ts[1].v, block |-> Descriptors("@color-profile")]) ELSE Absent
       [] OTHER -> Absent
\* The conditions of an import in any order: each may come once, and what fits none starts its media queries.
CssImportParts(ts, ctx, acc) ==
  LET first == ts[1]
      word == IF first.t \in {"ident", "function"} THEN WebLower(first.v) ELSE <<>>
      args == IF first.t = "function" THEN CssTrim(first.args) ELSE <<>>
      layer == IF first.t = "ident" THEN <<>> ELSE CssLayerName(args)
      scope == IF args = <<>> \/ (IF args = <<>> THEN TRUE ELSE args[1].t = "block") THEN CssScopeOf(CssNoSpace(args), ctx) ELSE CssScopeOf(<<[t |-> "block", v |-> 40, args |-> args]>>, ctx)
      declared == CssDeclaration(args, CssRawText(args))
      query == IF declared # Absent \/ AliasIsName(args) THEN <<[t |-> "block", v |-> 40, args |-> args]>> ELSE args
      Next(fields) == CssImportParts(CssTrim(Tail(ts)), ctx, fields @@ acc)
  IN CASE ts = <<>> -> [acc EXCEPT !.media = ts]
       [] word = N("layer") /\ acc.layer = Absent /\ layer # Absent -> Next([layer |-> layer])
       [] word = N("scope") /\ acc.scope = Absent /\ scope # Absent -> Next([scope |-> scope])
       [] word = N("supports") /\ acc.supports = Absent /\ first.t = "function" -> Next([supports |-> CssRawText(args), isMet |-> CssSupports(query, ctx) = TRUE, named |-> AliasNamed(query)])
       [] OTHER -> [acc EXCEPT !.media = ts]
CssScopeText(scope) == (IF scope.from = <<>> THEN <<>> ELSE N(" (") \o CssSelectorText(scope.from) \o <<41>>) \o (IF scope.to = <<>> THEN <<>> ELSE N(" to (") \o CssSelectorText(scope.to) \o <<41>>)
CssTrimUnits(units) == IF units # <<>> /\ units[1] = 32 THEN Tail(units) ELSE units
CssImport(url, mods, rest, ctx) ==
  LET parts == CssImportParts(rest, ctx, [layer |-> Absent, scope |-> Absent, supports |-> Absent, isMet |-> TRUE, named |-> Absent, media |-> <<>>])
  IN CssRuleOf("import", [parts EXCEPT !.media = CssMediaQueries(@)] @@ [url |-> url, mods |-> mods])
CssScopeOf(ts, ctx) ==
  LET list(block, isRelative) == CssList(CssTrim(block.args), [isReal |-> TRUE, isInHas |-> FALSE, isRelative |-> isRelative, names |-> ctx.names])
      isStarted == ts # <<>> /\ ts[1].t = "block"
      rest == IF isStarted THEN Tail(ts) ELSE ts
      from == IF isStarted THEN list(ts[1], ctx.isNested) ELSE <<>>
      to == IF rest = <<>> THEN <<>> ELSE IF Len(rest) = 2 /\ CssIsWord(rest, 1, N("to")) /\ rest[2].t = "block" THEN list(rest[2], TRUE) ELSE Absent
  IN IF from = Absent \/ to = Absent THEN Absent ELSE [from |-> from, to |-> to]
CssPageSelectors(prelude) ==
  LET parts == CssCommas(prelude)
      Pseudos(ts, i) == i > Len(ts) \/ (CssIsChar(ts, i, 58) /\ CssIsType(ts, i + 1, "ident") /\ WebLower(ts[i + 1].v) \in {N("left"), N("right"), N("first"), N("blank")} /\ (i + 2 > Len(ts) \/ CssPagePseudos(ts, i + 2)))
      IsWell(ts) == ts # <<>> /\ Pseudos(ts, IF ts[1].t = "ident" THEN 2 ELSE 1)
      Text(ts) == ConcatMap([i \in DOMAIN ts |-> i], LAMBDA i : IF i > 1 /\ CssIsChar(ts, i - 1, 58) THEN WebLower(ts[i].v) ELSE CssTokenText(ts[i]))
  IN IF prelude = <<>> THEN <<>> ELSE IF \E i \in DOMAIN parts : ~IsWell(parts[i]) THEN Absent ELSE SvgJoin([i \in DOMAIN parts |-> Text(parts[i])], N(", "))
\* The properties that apply to pages (CSS Paged Media §7).
CssPagedKinds == {N("background"), N("border"), N("counter"), N("color"), N("direction"), N("font"), N("height"), N("letter"), N("line"), N("margin"), N("max"), N("min"), N("outline"), N("overflow"), N("padding"), N("quotes"), N("text"), N("unicode"), N("vertical"), N("visibility"), N("white"), N("width"), N("word"), N("writing"), N("page"), N("size"), N("marks"), N("bleed")}
CssIsPaged(name) == WebIsCustomStyle(name) \/ WebSplitOn(name, 45)[1] \in CssPagedKinds
CssPagePseudos(ts, i) == i > Len(ts) \/ (CssIsChar(ts, i, 58) /\ CssIsType(ts, i + 1, "ident") /\ WebLower(ts[i + 1].v) \in {N("left"), N("right"), N("first"), N("blank")} /\ CssPagePseudos(ts, i + 2))
CssMargins ==
  {N("top-left-corner"), N("top-left"), N("top-center"), N("top-right"), N("top-right-corner"), N("bottom-left-corner"), N("bottom-left"), N("bottom-center"), N("bottom-right"),
   N("bottom-right-corner"), N("left-top"), N("left-middle"), N("left-bottom"), N("right-top"), N("right-middle"), N("right-bottom")}
CssPageContent(in, i, end, block, rules) ==
  LET token == CssToken(in, i)
      semi == CssScan(in, i, end, {59})
      stop == CssScan(in, i, end, {59, 123})
      isMargin == token.v.t = "at" /\ stop <= end /\ in[stop] = 123
      body == CssBlockAt(in, stop, end)
      name == WebLower(token.v.v)
      inner == CssContent(in, stop + 1, body.to, [CssContext EXCEPT !.isBody = TRUE, !.isMain = TRUE, !.at = N("page")], CssEmptyState).main
      tokens == CssPieces(in, i, semi - 1)
      described == CssDescriptorRead("@page", tokens, <<>>)
      next == IF described # <<>> THEN WebStyleAddEach(block, <<[name |-> described[1].name, value |-> described[1].value]>>, described[1].important) ELSE IF CssHasElementCall(tokens) \/ CssIsWord(tokens, 1, N("size")) THEN block ELSE WebStyleRead(tokens, SubSeq(in, i, semi - 1), block)
  IN CASE i > end -> <<block, rules>>
       [] in[i] \in {9, 10, 32, 59} \/ token.v = Absent -> CssPageContent(in, token.i, end, block, rules)
       [] isMargin -> CssPageContent(in, body.i, end, block, IF name \in CssMargins THEN Append(rules, CssRuleOf("margin", [name |-> name, block |-> inner])) ELSE rules)
       [] OTHER -> CssPageContent(in, semi + 1, end, next, rules)

\* Descriptors, whose grammars the build writes too.
CssDescriptorTables == HtmlTable(CssDescriptorList, 1, Len(CssDescriptorList))
CssNamesAny(ts, words) == \E i \in DOMAIN ts : (ts[i].t \in {"ident", "function"} /\ WebLower(ts[i].v) \in words) \/ (ts[i].t \in {"function", "block"} /\ CssNamesAny(ts[i].args, words))
\* A palette is for named families, and has absolute colors (CSS Fonts 4 §9.2).
CssIsLoosePalette(name, ts, parts) ==
  CASE name = N("font-family") -> \E i \in DOMAIN parts : parts[i].t = "name" /\ WebLower(parts[i].v) \in CssGenericFamilies
    [] name = N("override-colors") -> CssNamesAny(ts, CssSystemNames \cup {N("currentcolor"), N("light-dark")})
    [] OTHER -> FALSE
CssDescriptorValue(kind, name, ts) ==
  LET table == CssDescriptorTables[kind]
      sources == CssCommas(ts)
      \* A list of sources drops the ones that it can't read.
      parts == IF kind = "@font-face" /\ name = N("src") THEN CssSourcesOf(table[name], sources) ELSE CssAll(table[name], CssNoSpace(ts))
      bare == CssTrim(ts)
      \* A range of characters has no space within it (CSS Syntax §7.1).
      isReserved == kind = "@view-transition" /\ name = N("types") /\ Len(bare) > 1 /\ \E i \in DOMAIN bare : bare[i].t = "ident" /\ (WebLower(bare[i].v) = N("none") \/ FetchStarts(bare[i].v, N("-ua-")))
      isSpaced == name = N("unicode-range") /\ \E i \in 2..(Len(bare) - 1) : bare[i].t = "space" /\ ~CssIsChar(bare, i - 1, 44) /\ ~CssIsChar(bare, i + 1, 44)
      isMisfit == IF parts = Absent THEN FALSE ELSE IF kind = "@counter-style" THEN TallyIsMisfit(name, ts) ELSE IF kind = "@font-palette-values" THEN CssIsLoosePalette(name, ts, parts) ELSE name \in CssTagged \cup {N("font-language-override")} /\ CssIsMisfit(name, parts)
  IN IF name \notin DOMAIN table \/ CssNoSpace(ts) = <<>> \/ isSpaced \/ isReserved \/ CssHasElementCall(ts) \/ isMisfit THEN Absent ELSE IF CssHasSubstitution(ts) \/ parts = Absent THEN Absent ELSE CssText(IF name = N("font-feature-settings") THEN CssFeatures(parts) ELSE IF name = N("font-style") THEN CssShortest(name, parts) ELSE IF kind = "@page" /\ Len(parts) = 2 /\ parts[2] = CssWord(N("portrait")) THEN <<parts[1]>> ELSE parts)
\* The name of a local font prints as a string (CSSOM 1, serialize a LOCAL).
CssSourcesOf(grammar, sources) ==
  LET read == SelectSeq([i \in DOMAIN sources |-> CssAll(grammar, CssNoSpace(sources[i]))], LAMBDA one : one # Absent)
      IsLocal(part) == IF part.t = "function" THEN WebLower(part.v) = N("local") ELSE FALSE
      Quoted(part) == IF IsLocal(part) THEN [part EXCEPT !.args = <<[t |-> "string", v |-> JoinUnits([i \in DOMAIN @ |-> @[i].v] \o <<>>, <<32>>)]>>] ELSE part
  IN IF read = <<>> THEN Absent ELSE ConcatMap([i \in DOMAIN read |-> i], LAMBDA i : (IF i = 1 THEN <<>> ELSE <<CssChar(44)>>) \o [k \in DOMAIN read[i] |-> Quoted(read[i][k])])
\* A descriptor's name, where font-stretch is a legacy one (CSS Fonts 4 §4.4).
CssDescriptorName(kind, name) == IF kind = "@font-face" /\ name = N("font-stretch") THEN N("font-width") ELSE name
CssDescriptorRead(kind, tokens, acc) ==
  LET one == CssDeclaration(tokens, <<58, 33>>)
      name == CssDescriptorName(kind, WebLower(one.name))
      value == CssDescriptorValue(kind, name, one.value)
  IN IF one = Absent THEN acc ELSE IF value = Absent \/ (one.isImportant /\ kind # "@page") THEN acc ELSE WebStyleAddEach(acc, <<[name |-> name, value |-> value]>>, one.isImportant)
\* The position after an at-rule with a block at i, or i.
CssPastAt(in, i, end) ==
  LET at == CssSkipBlank(in, i)
      stop == CssScan(in, at, end, {59, 123})
  IN IF at > end THEN i ELSE IF in[at] = 64 /\ stop <= end /\ in[stop] = 123 THEN CssBlockAt(in, stop, end).i ELSE i
CssDescriptors(kind, in, i, end, acc) ==
  LET semi == CssScan(in, i, end, {59})
      past == CssPastAt(in, i, end)
  IN IF i > end THEN acc ELSE IF past # i THEN CssDescriptors(kind, in, past, end, acc) ELSE CssDescriptors(kind, in, semi + 1, end, CssDescriptorRead(kind, CssPieces(in, i, semi - 1), acc))
\* An @property rule from the descriptors given as [name, ts] (CSS Properties and Values §3).
CssPropertyRead(in, i, end, acc) ==
  LET semi == CssScan(in, i, end, {59})
      one == CssDeclaration(CssPieces(in, i, semi - 1), <<58>>)
      isKept == IF one = Absent THEN FALSE ELSE ~one.isImportant
      past == CssPastAt(in, i, end)
  IN IF i > end THEN acc ELSE IF past # i THEN CssPropertyRead(in, past, end, acc) ELSE CssPropertyRead(in, semi + 1, end, IF isKept THEN Append(acc, [name |-> WebLower(one.name), ts |-> one.value]) ELSE acc)
CssPropertyRule(names, given) ==
  LET Latest(name, IsFit(_)) ==
        LET fit == {i \in DOMAIN given : given[i].name = name /\ IsFit(CssNoSpace(given[i].ts))} IN
        IF fit = {} THEN Absent ELSE given[CHOOSE i \in fit : \A j \in fit : i >= j].ts
      IsSyntax(ts) == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "string" /\ CssSyntaxOf(ts[1].v) # Absent ELSE FALSE)
      IsFlag(ts) == Len(ts) = 1 /\ (CssIsWord(ts, 1, N("true")) \/ CssIsWord(ts, 1, N("false")))
      syntax == Latest(N("syntax"), IsSyntax)
      inherits == Latest(N("inherits"), IsFlag)
      text == IF syntax = Absent THEN <<42>> ELSE CssNoSpace(syntax)[1].v
      node == CssSyntaxOf(text)
      initial == Latest(N("initial-value"), LAMBDA ts : CssIsInitial(node, ts))
  IN CssRuleOf("property", [name |-> SvgJoin(names, N(", ")), names |-> names, syntax |-> text, node |-> node, inherits |-> IF inherits = Absent THEN TRUE ELSE CssIsWord(CssNoSpace(inherits), 1, N("true")),
                            initial |-> IF initial = Absent THEN Absent ELSE CssRawText(CssTrim(initial))])
CssPropertyBlock(prelude, given) ==
  LET parts == CssCommas(prelude)
      Name(ts) == IF Len(ts) # 1 THEN Absent ELSE IF ts[1].t # "ident" THEN Absent ELSE IF WebIsCustomStyle(ts[1].v) THEN ts[1].v ELSE Absent
      names == [i \in DOMAIN parts |-> Name(CssNoSpace(parts[i]))] \o <<>>
  IN IF prelude = <<>> \/ \E i \in DOMAIN names : names[i] = Absent THEN Absent ELSE CssPropertyRule(names, given)
\* The short form, a statement (§3.4).
CssPropertyStatement(prelude) ==
  LET colons == {i \in DOMAIN prelude : CssIsChar(prelude, i, 58)}
      colon == IF colons = {} THEN Len(prelude) + 1 ELSE CHOOSE i \in colons : \A j \in colons : i <= j
      type == CssTypeRead(CssTrim(SubSeq(prelude, 2, colon - 1)))
      value == CssTrim(SubSeq(prelude, colon + 1, Len(prelude)))
      isBad == type = Absent \/ CssIsBroken(value)
  IN IF ~CssIsType(prelude, 1, "ident") THEN Absent ELSE IF ~WebIsCustomStyle(prelude[1].v) \/ isBad THEN Absent
     ELSE CssPropertyRule(<<prelude[1].v>>, <<[name |-> N("syntax"), ts |-> <<[t |-> "string", v |-> type.text]>>]>> \o (IF colons = {} THEN <<>> ELSE <<[name |-> N("initial-value"), ts |-> value]>>))
CssFeatureKinds == {N("annotation"), N("ornaments"), N("stylistic"), N("swash"), N("character-variant"), N("styleset")}
\* The most numbers that a name of each kind can stand for (CSS Fonts 4 §6.9).
CssFeatureMost(kind) == CASE kind = N("styleset") -> 2147483647 [] kind = N("character-variant") -> 2 [] OTHER -> 1
CssFeatureList(kind, ts) ==
  LET parts == CssAll([k |-> "repeat", item |-> [k |-> "type", name |-> "integer", least |-> <<48>>, most |-> Absent], least |-> 1, most |-> CssFeatureMost(kind), isComma |-> FALSE], ts)
      Of(part) == IF part.t = "number" THEN part.n ELSE LET tree == CssWorkedOut(CssSimplified(part.tree, CssAbsolute)) IN IF tree.k = "num" THEN GeometryMost(PosZero, MathRound(tree.n)) ELSE Absent
      list == [i \in DOMAIN parts |-> Of(parts[i])] \o <<>>
  IN IF parts = Absent THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE list
\* The texts between the semicolons of a block.
CssEntries(in, i, end) == LET semi == CssScan(in, i, end, {59}) IN IF i > end THEN <<>> ELSE <<SubSeq(in, i, semi - 1)>> \o CssEntries(in, semi + 1, end)
CssFeatureValues(in, i, end, acc) ==
  LET token == CssToken(in, i)
      stop == CssScan(in, i, end, {59, 123})
      body == CssBlockAt(in, stop, end)
      kind == WebLower(token.v.v)
      Entry(text) ==
        LET one == CssDeclaration(CssTokens(text, 1, 0, <<>>).v, text)
            list == CssFeatureList(kind, CssNoSpace(one.value))
        IN IF one = Absent THEN <<>> ELSE IF one.isImportant \/ list = Absent THEN <<>> ELSE <<[name |-> one.name, values |-> list]>>
      parts == CssEntries(in, stop + 1, body.to)
      text == SubSeq(in, i, stop - 1)
      given == CssDeclaration(CssTokens(text, 1, 0, <<>>).v, text)
      \* The one descriptor of the rule (CSS Fonts 4 §4.9.2), which has no entries.
      display == IF given = Absent THEN Absent ELSE IF WebLower(given.name) # N("font-display") \/ given.isImportant THEN Absent ELSE CssDescriptorValue("@font-face", N("font-display"), given.value)
  IN CASE i > end -> acc
       [] token.v = Absent -> CssFeatureValues(in, token.i, end, acc)
       [] token.v.t = "at" /\ stop <= end /\ in[stop] = 123 -> CssFeatureValues(in, body.i, end, IF kind \in CssFeatureKinds THEN Append(acc, [kind |-> kind, entries |-> ConcatMap(parts, Entry)]) ELSE acc)
       [] token.v.t = "space" \/ CssIsChar(<<token.v>>, 1, 59) -> CssFeatureValues(in, token.i, end, acc)
       [] stop <= end /\ in[stop] = 123 -> CssFeatureValues(in, body.i, end, acc)
       [] OTHER -> CssFeatureValues(in, stop + 1, end, IF display = Absent THEN acc ELSE Append(acc, [kind |-> N("font-display"), entries |-> <<>>, text |-> display]))

\* Conditions, whose value is TRUE, FALSE or Empty where nothing can tell, with not, and and or (CSS Conditional §3).
CssNot(value) == IF value = Empty THEN value ELSE ~value
CssAnd(list) == IF \E i \in DOMAIN list : list[i] = FALSE THEN FALSE ELSE IF \E i \in DOMAIN list : list[i] = Empty THEN Empty ELSE TRUE
CssOr(list) == IF \E i \in DOMAIN list : list[i] = TRUE THEN TRUE ELSE IF \E i \in DOMAIN list : list[i] = Empty THEN Empty ELSE FALSE
\* Splits a condition at a word: Absent where another word joins its parts.
CssJoined(ts, word) ==
  LET n == (Len(ts) + 1) \div 2 IN
  IF Len(ts) % 2 = 0 \/ \E i \in 1..(n - 1) : ~CssIsWord(ts, 2 * i, word) THEN Absent ELSE [i \in 1..n |-> ts[2 * i - 1]]
CssCondition(ts, Test(_)) ==
  LET ands == CssJoined(ts, N("and"))
      ors == CssJoined(ts, N("or"))
      isNegated == Len(ts) = 2 /\ CssIsWord(ts, 1, N("not"))
      tests == [i \in DOMAIN ts |-> IF ts[i].t \in {"block", "function"} /\ ~CssIsTorn(<<ts[i]>>) THEN Test(ts[i]) ELSE Absent]
      Tests(from) == [i \in 1..((Len(ts) + 1) \div 2) |-> tests[2 * i - 1]]
      IsWell(list) == \A i \in DOMAIN list : list[i] # Absent
  IN CASE ts = <<>> -> Absent
       [] isNegated -> IF tests[2] = Absent THEN Absent ELSE CssNot(tests[2])
       [] ands # Absent -> IF IsWell(Tests(ands)) THEN CssAnd(Tests(ands)) ELSE Absent
       [] ors # Absent -> IF IsWell(Tests(ors)) THEN CssOr(Tests(ors)) ELSE Absent
       [] OTHER -> Absent
CssSupports(tokens, ctx) == CssSupportsAt(CssNoSpace(tokens), ctx)
CssSupportsAt(ts, ctx) ==
  CssCondition(ts, LAMBDA token :
    LET args == CssTrim(token.args)
        name == WebLower(token.v)
        one == CssDeclaration(IF ctx.isQuirky THEN CssQuirkRead(args) ELSE args, CssRawText(args))
        nested == CssSupportsAt(CssNoSpace(args), ctx)
        list == CssList(args, [isReal |-> FALSE, isInHas |-> FALSE, isRelative |-> FALSE, isStrict |-> TRUE, names |-> ctx.names])
        word == IF Len(args) = 1 /\ args[1].t \in {"ident", "at"} THEN WebLower(args[1].v) ELSE <<>>
    IN CASE token.t = "block" /\ token.v # 40 -> FALSE
         [] token.t = "block" /\ one # Absent -> CssIsSupported(one.name, one.value, one.text)
         [] token.t = "block" /\ AliasIsName(args) -> AliasSaid(ctx.known, args[1].v, N("supported"))
         [] token.t = "block" -> IF nested = Absent THEN FALSE ELSE nested
         [] name = N("selector") -> list # Absent /\ Len(CssCommas(args)) = 1
         [] name = N("font-tech") -> word \in {N("features-opentype"), N("features-aat"), N("variations"), N("color-colrv0"), N("color-colrv1"), N("color-sbix"), N("palettes")}
         [] name = N("font-format") -> word \in {N("opentype"), N("truetype"), N("woff"), N("woff2"), N("collection")}
         [] name = N("at-rule") -> args[1].t = "at" /\ word \in CssAtRuleNames
         [] name = N("named-feature") -> word \in {N("anchor-position-follows-transforms"), N("single-axis-scroll-container")} /\ args[1].t = "ident"
         [] OTHER -> FALSE)
CssAtRuleNames ==
  CssConditional \cup CssFeatureKinds \cup CssMargins \cup
  {N("import"), N("namespace"), N("font-face"), N("keyframes"), N("-webkit-keyframes"), N("page"), N("counter-style"), N("property"), N("position-try"), N("font-palette-values"),
   N("font-feature-values"), N("view-transition"), N("color-profile"), N("custom-media"), N("supports-condition"), N("function"), N("mixin"), N("apply"), N("contents"), N("private")}
\* An at-rule's name stands without the spaces around it.
CssSupportsTokens(tokens) ==
  LET Of(token) ==
        IF token.t \notin {"function", "block"} THEN token
        ELSE IF token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) = N("at-rule") ELSE FALSE) THEN [token EXCEPT !.args = CssTrim(@)] ELSE [token EXCEPT !.args = CssSupportsTokens(@)]
  IN [i \in DOMAIN tokens |-> Of(tokens[i])] \o <<>>
CssIsSupported(name, tokens, text) ==
  LET known == WebStyleName(name) IN
  IF WebIsCustomStyle(known) THEN CssCustomValue(known, tokens, text) # Absent ELSE known \in DOMAIN WebStyles /\ WebStyleValue(known, tokens) # Absent
CSS_supports(s, this, a) ==
  LET tokens == CssTokensOf(a[1].value)
      value == CssTokensOf(a[2].value)
      direct == CssSupports(tokens, CssContext)
      wrapped == CssSupports(<<[t |-> "block", v |-> 40, args |-> tokens]>>, CssContext)
      hasBang == \E i \in DOMAIN value : CssIsChar(value, i, 33)
  IN IF Len(a) > 1 THEN Ok(s, Bool(~hasBang /\ CssIsSupported(a[1].value, value, a[2].value) /\ (WebIsCustomStyle(a[1].value) \/ WebLower(a[1].value) \in DOMAIN WebStyles)))
     ELSE Ok(s, Bool(IF direct = Absent THEN wrapped = TRUE ELSE direct))
CSS_escape(s, this, a) == Ok(s, Str(CssIdentText(a[1].value)))

\* Media queries (Media Queries §3), each [text, value], where value tells whether it matches the host: a
\* screen with one device pixel for each CSS pixel and a mouse.
CssViewport == <<NumFromInt(800), NumFromInt(600)>>
CssMediaWords ==
  (N("orientation") :> <<{N("portrait"), N("landscape")}, {N("landscape")}>>) @@ (N("hover") :> <<{N("none"), N("hover")}, {N("hover")}>>) @@ (N("any-hover") :> <<{N("none"), N("hover")}, {N("hover")}>>)
  @@ (N("pointer") :> <<{N("none"), N("coarse"), N("fine")}, {N("fine")}>>) @@ (N("any-pointer") :> <<{N("none"), N("coarse"), N("fine")}, {N("fine")}>>)
  @@ (N("prefers-color-scheme") :> <<{N("light"), N("dark")}, {N("light")}>>) @@ (N("prefers-reduced-motion") :> <<{N("no-preference"), N("reduce")}, {N("no-preference")}>>)
  @@ (N("prefers-reduced-transparency") :> <<{N("no-preference"), N("reduce")}, {N("no-preference")}>>) @@ (N("prefers-reduced-data") :> <<{N("no-preference"), N("reduce")}, {N("no-preference")}>>)
  @@ (N("prefers-contrast") :> <<{N("no-preference"), N("more"), N("less"), N("custom")}, {N("no-preference")}>>) @@ (N("forced-colors") :> <<{N("none"), N("active")}, {N("none")}>>)
  @@ (N("inverted-colors") :> <<{N("none"), N("inverted")}, {N("none")}>>) @@ (N("scripting") :> <<{N("none"), N("initial-only"), N("enabled")}, {N("enabled")}>>)
  @@ (N("update") :> <<{N("none"), N("slow"), N("fast")}, {N("fast")}>>) @@ (N("overflow-block") :> <<{N("none"), N("scroll"), N("paged")}, {N("scroll")}>>)
  @@ (N("overflow-inline") :> <<{N("none"), N("scroll")}, {N("scroll")}>>) @@ (N("color-gamut") :> <<{N("srgb"), N("p3"), N("rec2020")}, {N("srgb")}>>)
  @@ (N("video-color-gamut") :> <<{N("srgb"), N("p3"), N("rec2020")}, {N("srgb")}>>) @@ (N("dynamic-range") :> <<{N("standard"), N("high")}, {N("standard")}>>)
  @@ (N("video-dynamic-range") :> <<{N("standard"), N("high")}, {N("standard")}>>) @@ (N("scan") :> <<{N("interlace"), N("progressive")}, {}>>)
  @@ (N("device-posture") :> <<{N("continuous"), N("folded")}, {N("continuous")}>>) @@ (N("display-mode") :> <<{N("fullscreen"), N("standalone"), N("minimal-ui"), N("browser"), N("picture-in-picture")}, {N("browser")}>>)
CssMediaSizes == CssMediaSizesIn(CssViewport)
CssSizesOf(view) == IF view = CssViewport THEN CssMediaSizes ELSE CssMediaSizesIn(view)
CssMediaSizesIn(view) ==
  (N("width") :> <<"length", view[1]>>) @@ (N("height") :> <<"length", view[2]>>) @@ (N("device-width") :> <<"length", view[1]>>) @@ (N("device-height") :> <<"length", view[2]>>)
  @@ (N("aspect-ratio") :> <<"ratio", NumDiv(view[1], view[2])>>) @@ (N("device-aspect-ratio") :> <<"ratio", NumDiv(view[1], view[2])>>) @@ (N("resolution") :> <<"resolution", CreaseCount(view, N("resolution"))>>)
  @@ (N("color") :> <<"integer", NumFromInt(8)>>) @@ (N("color-index") :> <<"integer", PosZero>>) @@ (N("monochrome") :> <<"integer", PosZero>>) @@ (N("grid") :> <<"integer", PosZero>>)
  @@ (N("horizontal-viewport-segments") :> <<"integer", CreaseCount(view, N("horizontal-viewport-segments"))>>) @@ (N("vertical-viewport-segments") :> <<"integer", CreaseCount(view, N("vertical-viewport-segments"))>>)
\* A feature's value as [n, text], or Absent.
CssCensored(n, unit) == IF NumIsNaN(n) THEN PosZero ELSE IF NumIsFinite(n) THEN n ELSE IF NumLess(n, PosZero) THEN NumNeg(CssFarthest(unit)) ELSE CssFarthest(unit)
CssMediaSize(kind, ts, view) ==
  LET slash == CssSlashes(ts)
      Of(name, list) ==
        LET r == CssMatchNumber([name |-> name, least |-> Absent, most |-> Absent], list, 1)
            part == r[1].v[1]
            node == IF part.t = "math" THEN CssSimplified(part.tree, CssMediaUnits(view)) ELSE CssCanonical(CssMediaUnits(view), part.n, part.unit)
            worked == IF part.t = "math" THEN CssCensored(node.n, node.unit) ELSE node.n
        \* The numbers of a ratio are at least 0, which a calc() is clamped to (https://drafts.csswg.org/css-values-4/#calc-range).
        IN IF Len(list) # 1 \/ r = <<>> THEN Absent ELSE IF node.k # "num" THEN Absent ELSE [n |-> IF part.t = "math" /\ name = "number" THEN MathMax2(PosZero, worked) ELSE worked, text |-> CssPartText(part)]
      sides == [i \in DOMAIN slash |-> Of("number", slash[i])]
      \* The drafts don't tell how 0/0 compares. Browsers take it as infinite.
      Ratio(a, b) == IF NumIsZero(a) /\ NumIsZero(b) THEN NumDiv(OneNum, PosZero) ELSE NumDiv(a, b)
  IN IF kind # "ratio" THEN Of(kind, ts)
     ELSE IF Len(slash) > 2 \/ \E i \in DOMAIN sides : (IF sides[i] = Absent THEN TRUE ELSE NumLess(sides[i].n, PosZero)) THEN Absent
     ELSE IF Len(sides) = 1 THEN [n |-> sides[1].n, text |-> sides[1].text \o N(" / 1")] ELSE [n |-> Ratio(sides[1].n, sides[2].n), text |-> sides[1].text \o N(" / ") \o sides[2].text]
CssMediaUnits(view) ==
  LET em == <<NumFromInt(16), N("px")>>
      half == <<NumFromInt(8), N("px")>>
      wide == <<NumDiv(view[1], NumFromInt(100)), N("px")>>
      high == <<NumDiv(view[2], NumFromInt(100)), N("px")>>
      isWide == ~NumLess(view[1], view[2])
  IN CssAbsolute @@ [unit \in {N("em"), N("rem"), N("ic"), N("ric")} |-> em] @@ [unit \in {N("lh"), N("rlh")} |-> <<CssInitialLine, N("px")>>] @@ [unit \in {N("cap"), N("rcap")} |-> <<NumDiv(NumFromInt(144), NumFromInt(10)), N("px")>>] @@ [unit \in {N("ex"), N("rex"), N("ch"), N("rch")} |-> half]
     @@ [unit \in {N("vw"), N("svw"), N("lvw"), N("dvw"), N("vi"), N("svi"), N("lvi"), N("dvi"), N("cqw"), N("cqi")} |-> wide]
     @@ [unit \in {N("vh"), N("svh"), N("lvh"), N("dvh"), N("vb"), N("svb"), N("lvb"), N("dvb"), N("cqh"), N("cqb")} |-> high]
     @@ [unit \in {N("vmax"), N("svmax"), N("lvmax"), N("dvmax"), N("cqmax")} |-> IF isWide THEN wide ELSE high]
     @@ [unit \in {N("vmin"), N("svmin"), N("lvmin"), N("dvmin"), N("cqmin")} |-> IF isWide THEN high ELSE wide]
CssCompare(op, a, b) == CASE op = N("<") -> NumLess(a, b) [] op = N("<=") -> ~NumLess(b, a) [] op = N(">") -> NumLess(b, a) [] op = N(">=") -> ~NumLess(a, b) [] OTHER -> ~NumLess(a, b) /\ ~NumLess(b, a)
\* A feature in parentheses as [text, value], or Absent where it isn't one.
\* A view is the width, the height and the words that other features have then, such as device-posture:folded.
CssMediaFeature(args, view) ==
  LET ts == CssNoSpace(args)
      IsGlyphMark(i) == CssIsChar(ts, i, 60) \/ CssIsChar(ts, i, 61) \/ CssIsChar(ts, i, 62)
      marks == {i \in DOMAIN ts : IsGlyphMark(i) /\ (i = 1 \/ ~IsGlyphMark(i - 1))}
      OpAt(i) == IF IsGlyphMark(i + 1) THEN <<ts[i].v, ts[i + 1].v>> ELSE <<ts[i].v>>
      name == WebLower(ts[1].v)
      isMin == Len(name) > 4 /\ SubSeq(name, 1, 4) = N("min-")
      isMax == Len(name) > 4 /\ SubSeq(name, 1, 4) = N("max-")
      base == IF isMin \/ isMax THEN SubSeq(name, 5, Len(name)) ELSE name
      value == SubSeq(ts, 3, Len(ts))
      size == CssMediaSize(CssSizesOf(view)[base][1], value, view)
      word == IF Len(value) = 1 /\ value[1].t = "ident" THEN WebLower(value[1].v) ELSE <<>>
      Named(text, met) == [text |-> <<40>> \o text \o <<41>>, value |-> met]
      now == CssSizesOf(view)[name][2]
      said == {view[i] : i \in 3..Len(view)}
      others == {one \in CssMediaWords[name][1] : name \o <<58>> \o one \in said}
      told == IF name = N("orientation") THEN {IF NumLess(view[2], view[1]) THEN N("landscape") ELSE N("portrait")} ELSE IF others # {} THEN others ELSE CssMediaWords[name][2]
  IN CASE ts = <<>> -> Absent
       [] AliasIsName(ts) -> Named(CssIdentText(ts[1].v), IF AliasSaid(view, ts[1].v, N("true")) THEN TRUE ELSE IF AliasSaid(view, ts[1].v, N("false")) THEN FALSE ELSE Empty)
       [] marks # {} -> CssMediaRange(ts, marks, LAMBDA i : OpAt(i), view)
       [] ts[1].t # "ident" -> Absent
       [] Len(ts) = 1 -> IF name \in DOMAIN CssSizesOf(view) THEN Named(name, ~NumIsZero(now)) ELSE IF name \in DOMAIN CssMediaWords THEN Named(name, told \cap {N("none"), N("no-preference")} = {} /\ told # {}) ELSE Absent
       [] ~CssIsChar(ts, 2, 58) -> Absent
       [] base \in DOMAIN CssSizesOf(view) ->
            IF size = Absent THEN Absent ELSE Named(name \o N(": ") \o size.text, CssCompare(IF isMin THEN N(">=") ELSE IF isMax THEN N("<=") ELSE N("="), CssSizesOf(view)[base][2], size.n))
       [] name \in DOMAIN CssMediaWords -> IF word \in CssMediaWords[name][1] THEN Named(name \o N(": ") \o word, word \in told) ELSE Absent
       [] OTHER -> Absent
CssMediaRange(ts, marks, OpAt(_), view) ==
  LET first == CHOOSE i \in marks : \A j \in marks : i <= j
      last == CHOOSE i \in marks : \A j \in marks : i >= j
      firstOp == OpAt(first)
      lastOp == OpAt(last)
      a == SubSeq(ts, 1, first - 1)
      b == SubSeq(ts, first + Len(firstOp), IF first = last THEN Len(ts) ELSE last - 1)
      c == SubSeq(ts, last + Len(lastOp), Len(ts))
      IsName(list) == Len(list) = 1 /\ list[1].t = "ident" /\ WebLower(list[1].v) \in DOMAIN CssSizesOf(view)
      nameList == IF IsName(a) THEN a ELSE b
      name == WebLower(nameList[1].v)
      kind == CssSizesOf(view)[name]
      left == CssMediaSize(kind[1], a, view)
      right == CssMediaSize(kind[1], IF first = last THEN b ELSE c, view)
      Known(op) == op \in {N("<"), N("<="), N(">"), N(">="), N("=")}
      Text(list) == SvgJoin(list, <<32>>)
      Result(text, met) == [text |-> <<40>> \o text \o <<41>>, value |-> met]
  IN CASE Cardinality(marks) > 2 \/ ~Known(firstOp) \/ ~Known(lastOp) \/ ~IsName(nameList) -> Absent
       [] first = last /\ IsName(a) -> IF right = Absent THEN Absent ELSE Result(Text(<<name, firstOp, right.text>>), CssCompare(firstOp, kind[2], right.n))
       [] first = last -> IF left = Absent THEN Absent ELSE Result(Text(<<left.text, firstOp, name>>), CssCompare(firstOp, left.n, kind[2]))
       [] ~IsName(b) \/ left = Absent \/ right = Absent \/ firstOp[1] # lastOp[1] \/ firstOp = N("=") -> Absent
       [] OTHER -> Result(Text(<<left.text, firstOp, name, lastOp, right.text>>), CssCompare(firstOp, left.n, kind[2]) /\ CssCompare(lastOp, kind[2], right.n))
CssMediaTest(token, view) ==
  LET feature == CssMediaFeature(token.args, view)
      nested == CssMediaCondition(CssNoSpace(token.args), view)
  IN CASE token.t = "block" /\ token.v = 40 /\ feature # Absent -> feature
       [] token.t = "block" /\ token.v = 40 /\ nested # Absent -> [text |-> <<40>> \o nested.text \o <<41>>, value |-> nested.value]
       [] OTHER -> [text |-> CssTokenText(token), value |-> Empty]
CssMediaCondition(ts, view) ==
  LET value == CssCondition(ts, LAMBDA token : CssMediaTest(token, view).value)
      Text(token) == IF token.t = "ident" THEN WebLower(token.v) ELSE CssMediaTest(token, view).text
  IN IF value = Absent THEN Absent ELSE [text |-> SvgJoin([i \in DOMAIN ts |-> Text(ts[i])], <<32>>), value |-> value]
CssMediaQuery(tokens, view) ==
  LET ts == CssNoSpace(tokens)
      plain == CssMediaCondition(ts, view)
      hasMark == CssIsWord(ts, 1, N("not")) \/ CssIsWord(ts, 1, N("only"))
      isNot == CssIsWord(ts, 1, N("not"))
      at == IF hasMark THEN 2 ELSE 1
      type == WebLower(ts[at].v)
      rest == SubSeq(ts, at + 2, Len(ts))
      condition == CssMediaCondition(rest, view)
      hasOr == \E i \in DOMAIN rest : CssIsWord(rest, i, N("or"))
      isType == type \in {N("all"), N("screen")}
      met == IF Len(ts) = at THEN isType ELSE CssAnd(<<isType, condition.value>>)
      typeText == (IF hasMark THEN WebLower(ts[1].v) \o <<32>> ELSE <<>>) \o CssIdentText(type)
      Bad == [text |-> N("not all"), value |-> FALSE]
  IN CASE plain # Absent -> [text |-> plain.text, value |-> plain.value = TRUE]
       [] ~CssIsType(ts, at, "ident") -> Bad
       [] type \in {N("not"), N("only"), N("and"), N("or"), N("layer")} -> Bad
       [] Len(ts) > at /\ (~CssIsWord(ts, at + 1, N("and")) \/ condition = Absent \/ hasOr) -> Bad
       [] OTHER -> [text |-> IF Len(ts) = at THEN typeText ELSE IF typeText = N("all") THEN condition.text ELSE typeText \o N(" and ") \o condition.text,
                    value |-> (IF isNot THEN CssNot(met) ELSE met) = TRUE]
CssMediaQueries(tokens) == CssMediaQueriesIn(tokens, CssViewport)
CssMediaQueriesIn(tokens, view) == LET parts == CssCommas(tokens) IN IF CssTrim(tokens) = <<>> THEN <<>> ELSE [i \in DOMAIN parts |-> CssMediaQuery(parts[i], view)]
CssMediaText(queries) == SvgJoin([i \in DOMAIN queries |-> queries[i].text], N(", "))
CssMediaMetIn(queries, view) == IF view = CssViewport THEN CssMediaMet(queries) ELSE CssMediaMet(CssMediaQueriesIn(CssTokensOf(CssMediaText(queries)), view))
CssMediaMet(queries) == queries = <<>> \/ \E i \in DOMAIN queries : queries[i].value

\* Selectors as text (CSSOM §3) and their specificity (Selectors §17).
CssAnBText(a, b) ==
  LET Signed(n) == IF n < 0 THEN <<45>> \o NumToString(NumFromInt(0 - n)) ELSE <<43>> \o NumToString(NumFromInt(n))
      Whole(n) == NumToString(NumFromInt(n))
  IN IF a = 0 THEN Whole(b) ELSE (CASE a = 1 -> <<110>> [] a = -1 -> <<45, 110>> [] OTHER -> Whole(a) \o <<110>>) \o (IF b = 0 THEN <<>> ELSE Signed(b))
CssSelectorText(list) == SvgJoin([i \in DOMAIN list |-> CssComplexText(list[i])], N(", "))
CssComplexText(parts) ==
  LET Comb(c) == IF c = 32 THEN <<32>> ELSE <<32, c, 32>>
      Simple(simple) == ConcatMap([i \in DOMAIN simple |-> i], LAMBDA i : IF Len(simple) > 1 /\ simple[i].k = "type" /\ simple[i].name = Absent /\ (simple[i].ns = "default" \/ (simple[i].ns = "named" /\ simple[i].prefix = <<>>)) THEN <<>> ELSE CssSimpleText(simple[i]))
  IN ConcatMap([i \in DOMAIN parts |-> i], LAMBDA i : (IF i > 1 THEN Comb(parts[i].comb) ELSE IF parts[1].comb = 32 THEN <<>> ELSE <<parts[1].comb, 32>>) \o Simple(parts[i].simple))
CssSimpleText(x) ==
  LET Prefix == CASE x.ns = "none" -> <<124>> [] x.ns = "any" -> <<42, 124>> [] x.ns = "named" /\ x.prefix # <<>> -> CssIdentText(x.prefix) \o <<124>> [] OTHER -> <<>>
      Called(name, text) == <<58>> \o name \o <<40>> \o text \o <<41>>
      nth == (IF x.isLast THEN N("nth-last-") ELSE N("nth-")) \o (IF x.isOfType THEN N("of-type") ELSE N("child"))
      mark == IF x.op = 61 THEN <<61>> ELSE <<x.op, 61>>
  IN CASE x.k = "type" -> Prefix \o (IF x.name = Absent THEN <<42>> ELSE CssIdentText(x.name))
       [] x.k = "nest" -> <<38>>
       [] x.k = "id" -> <<35>> \o CssIdentText(x.name)
       [] x.k = "class" -> <<46>> \o CssIdentText(x.names[1])
       [] x.k = "attribute" -> <<91>> \o (IF x.ns = "none" THEN <<>> ELSE Prefix) \o CssIdentText(x.name) \o (IF x.op = 0 THEN <<>> ELSE mark \o CssStringText(x.value)) \o (IF x.case = <<>> THEN <<>> ELSE <<32>> \o x.case) \o <<93>>
       [] x.k = "element" -> <<58, 58>> \o CssIdentText(x.name) \o (IF x.args = Absent THEN <<>> ELSE <<40>> \o (IF x.name = N("slotted") THEN CssComplexText(<<[comb |-> 32, simple |-> x.host]>>) ELSE IF x.name = N("part") THEN SvgJoin([i \in DOMAIN CssNoSpace(x.args) |-> CssRawText(<<CssNoSpace(x.args)[i]>>)] \o <<>>, <<32>>) ELSE CssRawText(x.args)) \o <<41>>)
       [] x.k = "is" /\ "told" \in DOMAIN x ->
            LET At(i) == Cardinality({j \in 1..i : x.told[j] = Absent}) IN Called(x.word, SvgJoin([i \in DOMAIN x.told |-> IF x.told[i] = Absent THEN CssComplexText(x.list[At(i)]) ELSE x.told[i]], N(", ")))
       [] x.k \in {"is", "not", "has"} -> Called(x.word, CssSelectorText(x.list))
       [] x.k = "nth" -> Called(nth, CssAnBText(x.a, x.b) \o (IF x.hasList THEN N(" of ") \o CssSelectorText(x.list) ELSE <<>>))
       [] x.k = "heading" -> Called(N("heading"), CssRawText(x.args))
       [] x.k = "pseudo" /\ x.name = "active-view-transition-type" -> Called(x.word, SvgJoin([i \in DOMAIN CssCommas(x.args) |-> CssRawText(CssTrim(CssCommas(x.args)[i]))] \o <<>>, N(", ")))
       [] x.k = "lang" -> Called(N("lang"), SvgJoin([i \in DOMAIN CssCommas(x.args) |-> CssRawText(CssCommas(x.args)[i])], N(", ")))
       [] x.k = "pseudo" -> IF x.args = Absent THEN <<58>> \o x.word ELSE Called(x.word, IF "host" \in DOMAIN x THEN CssComplexText(<<[comb |-> 32, simple |-> x.host]>>) ELSE CssRawText(x.args))
CssAddSpecific(a, b) == <<a[1] + b[1], a[2] + b[2], a[3] + b[3]>>
CssLessSpecific(a, b) == a[1] < b[1] \/ (a[1] = b[1] /\ (a[2] < b[2] \/ (a[2] = b[2] /\ a[3] < b[3])))
CssMostSpecific(list) == WebFold(LAMBDA most, parts : LET one == CssSpecificity(parts) IN IF CssLessSpecific(most, one) THEN one ELSE most, <<0, 0, 0>>, list)
CssSpecificity(parts) == WebFold(LAMBDA sum, part : WebFold(LAMBDA inner, x : CssAddSpecific(inner, CssSpecific(x)), sum, part.simple), <<0, 0, 0>>, parts)
CssSpecific(x) ==
  CASE x.k = "id" -> <<1, 0, 0>>
    [] x.k = "type" -> IF x.name = Absent THEN <<0, 0, 0>> ELSE <<0, 0, 1>>
    [] x.k = "element" /\ x.name = N("highlight") /\ CssIsChar(CssNoSpace(x.args), 1, 42) -> <<0, 0, 0>>
    [] x.k = "element" /\ FetchStarts(x.name, N("view-transition-")) /\ (IF x.args = Absent THEN FALSE ELSE LET args == CssNoSpace(x.args) IN Len(args) = 1 /\ CssIsChar(args, 1, 42)) -> <<0, 0, 0>>
    [] x.k = "element" -> CssAddSpecific(<<0, 0, 1>>, IF x.name = N("slotted") THEN CssSpecificity(<<[comb |-> 32, simple |-> x.host]>>) ELSE <<0, 0, 0>>)
    [] x.k = "is" -> IF x.word = N("where") THEN <<0, 0, 0>> ELSE CssMostSpecific(x.list)
    [] x.k \in {"not", "has"} -> CssMostSpecific(x.list)
    [] x.k = "nth" -> CssAddSpecific(<<0, 1, 0>>, CssMostSpecific(x.list))
    [] x.k = "nest" -> <<0, 0, 0>>
    [] x.k = "pseudo" /\ x.args # Absent /\ x.name \in {"host()", "host-context()"} -> CssAddSpecific(<<0, 1, 0>>, CssSpecificity(<<[comb |-> 32, simple |-> x.host]>>))
    [] OTHER -> <<0, 1, 0>>
\* A nested rule's selectors with those of the rule around it in place of & (CSS Nesting §3).
CssHasNest(list) == \E i \in DOMAIN list : \E k \in DOMAIN list[i] : \E j \in DOMAIN list[i][k].simple : LET x == list[i][k].simple[j] IN x.k = "nest" \/ "hasNest" \in DOMAIN x \/ (IF x.k = "element" THEN x.host # Absent /\ CssHasNest(<<<<[simple |-> x.host]>>>>) ELSE x.k \in {"is", "not", "has", "nth"} /\ CssHasNest(x.list))
\* Like :is(), & leaves out what isn't valid in its place, which is a pseudo-element, and :has() within another.
CssNamesElement(parts) == \E i \in DOMAIN parts : \E k \in DOMAIN parts[i].simple : parts[i].simple[k].k = "element"
CssNamesHas(parts) ==
  \E i \in DOMAIN parts : \E k \in DOMAIN parts[i].simple :
    LET x == parts[i].simple[k] IN x.k = "has" \/ (x.k \in {"is", "not", "nth"} /\ \E n \in DOMAIN x.list : CssNamesHas(x.list[n]))
CssNested(list, outer, isRelative) ==
  LET Simple(x) == IF x.k = "nest" THEN [k |-> "is", word |-> N("is"), list |-> SelectSeq(outer, LAMBDA parts : ~CssNamesElement(parts))]
        ELSE IF x.k = "has" THEN [x EXCEPT !.list = CssNested(@, SelectSeq(outer, LAMBDA parts : ~CssNamesHas(parts)), FALSE)]
        ELSE IF x.k \in {"is", "not", "nth"} THEN [x EXCEPT !.list = CssNested(@, outer, FALSE)]
        ELSE IF x.k = "element" THEN IF x.host = Absent THEN x ELSE [x EXCEPT !.host = CssNested(<<<<[comb |-> 32, simple |-> @]>>>>, outer, FALSE)[1][1].simple] ELSE x
      Each(parts) ==
        LET full == IF isRelative /\ (parts[1].comb # 32 \/ ~CssHasNest(<<parts>>)) THEN <<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>> \o parts ELSE parts
        IN [k \in DOMAIN full |-> [comb |-> full[k].comb, simple |-> [j \in DOMAIN full[k].simple |-> Simple(full[k].simple[j])]]]
  IN [i \in DOMAIN list |-> Each(list[i])]

\* The objects of rules and sheets.
CssInterfaces ==
  [style |-> "CSSStyleRule", media |-> "CSSMediaRule", supports |-> "CSSSupportsRule", container |-> "CSSContainerRule", layer |-> "CSSLayerBlockRule", layers |-> "CSSLayerStatementRule",
   scope |-> "CSSScopeRule", starting |-> "CSSStartingStyleRule", import |-> "CSSImportRule", namespace |-> "CSSNamespaceRule", keyframes |-> "CSSKeyframesRule", keyframe |-> "CSSKeyframeRule",
   page |-> "CSSPageRule", margin |-> "CSSMarginRule", property |-> "CSSPropertyRule", nested |-> "CSSNestedDeclarations", function |-> "CSSFunctionRule", locals |-> "CSSFunctionDeclarations",
   mixin |-> "CSSMixinRule", apply |-> "CSSApplyStatementRule", contents |-> "CSSContentsStatementRule", private |-> "CSSGroupingRule"]
  @@ ("apply-with" :> "CSSApplyBlockRule") @@ ("contents-with" :> "CSSContentsBlockRule")
  @@ ("font-face" :> "CSSFontFaceRule") @@ ("counter-style" :> "CSSCounterStyleRule") @@ ("position-try" :> "CSSPositionTryRule") @@ ("font-palette-values" :> "CSSFontPaletteValuesRule")
  @@ ("font-feature-values" :> "CSSFontFeatureValuesRule") @@ ("view-transition" :> "CSSViewTransitionRule") @@ ("color-profile" :> "CSSColorProfileRule")
  @@ ("custom-media" :> "CSSCustomMediaRule") @@ ("supports-condition" :> "CSSSupportsConditionRule")
CssMake(s, sheet, parent, rule) ==
  LET made == WebAlloc(IF rule.k = "font-face" THEN SetWebState(s, [hasFaces |-> TRUE]) ELSE IF rule.k \in {"custom-media", "supports-condition"} THEN SetWebState(s, [hasAliases |-> TRUE])
                        ELSE IF (IF rule.k = "container" THEN \E i \in DOMAIN rule.conditions : CssNeedsScroll \in rule.conditions[i].needs ELSE FALSE) THEN SetWebState(s, [hasStands |-> TRUE]) ELSE DrawnBlock(s, rule.block), CssInterfaces[rule.k], [rule EXCEPT !.rules = <<>>] @@ [sheet |-> sheet, parentRule |-> parent, imported |-> Null])
      inner == CssMakeAll(made.s, sheet, made.v, rule.rules, <<>>)
      done == IF rule.rules = <<>> THEN made.s ELSE SetSlots(inner.s, made.v, [rules |-> inner.v])
  IN IF rule.k = "import" THEN [s |-> CssImported(done, sheet, made.v, rule), v |-> made.v] ELSE [s |-> done, v |-> made.v]
CssMakeAll(s, sheet, parent, rules, acc) ==
  IF rules = <<>> THEN [s |-> s, v |-> acc] ELSE LET made == CssMake(s, sheet, parent, Head(rules)) IN CssMakeAll(made.s, sheet, parent, Tail(rules), Append(acc, made.v))
CssBaseOf(s, sheet) == LET slots == O(s, sheet).slots IN slots.base
CssImported(s, sheet, v, rule) ==
  LET url == WebParseUrl(rule.url, CssBaseOf(s, sheet))
      found == IF url.ok /\ rule.mods = <<>> /\ ~WebIsServed(s) /\ ~LanMinds(s, url.url) THEN WebTextAt(url.url) ELSE Absent
      isNeeded == url.ok /\ found = Absent /\ CssImportDepth(s, sheet) <= 8 /\ (rule.isMet \/ rule.named # Absent)
      got == SheetGet(s, url.url, CssRequested([initiator |-> IF O(s, sheet).slots.isClean THEN N("css") ELSE Absent, isBlocking |-> CssIsBlocking(s, sheet), mode |-> N("no-cors"), credentials |-> N("include"), integrity |-> <<>>, destination |-> N("style")] @@ DrawnFrom(s, sheet), rule.mods), WebSlotOr(s, sheet, "encoding", "UTF-8"), IF WebSlotOr(s, sheet, "isQuirky", FALSE) THEN "near" ELSE "none")
      resource == IF isNeeded THEN IF got.text = Absent THEN Absent ELSE [text |-> got.text] ELSE IF found = Absent THEN Absent ELSE IF found.status = 200 /\ found.type = N("text/css") THEN found ELSE Absent
      isClean == IF isNeeded THEN got.isClean ELSE NetIsSame(WebOriginUrl(s), url.url) \/ url.url.scheme = N("data")
      made == CssNewSheet(IF isNeeded THEN got.s ELSE s, IF resource = Absent THEN <<>> ELSE resource.text, [ownerRule |-> v, isClean |-> ~url.ok \/ isClean, sent |-> IF isNeeded THEN got.sent ELSE Absent, encoding |-> IF isNeeded THEN got.encoding ELSE "UTF-8", parentSheet |-> sheet, isQuirky |-> WebSlotOr(s, sheet, "isQuirky", FALSE), base |-> IF isNeeded THEN got.base ELSE IF url.ok THEN url.url ELSE CssBaseOf(s, sheet), href |-> IF url.ok THEN Str(WebWriteUrl(url.url)) ELSE Null, queries |-> rule.media])
  IN IF CssImportDepth(s, sheet) > 8 \/ (~rule.isMet /\ rule.named = Absent) THEN s ELSE SetSlots(made.s, v, [imported |-> made.v, isLost |-> url.ok /\ resource = Absent, ready |-> IF isNeeded THEN got.ready ELSE 0])
\* Whether one of a sheet's imports, or of theirs, failed, and when the last one is there.
CssImportsSettled(s, sheet) ==
  LET imports == SelectSeq(O(s, sheet).slots.rules, LAMBDA rule : O(s, rule).slots.k = "import" /\ "isLost" \in DOMAIN O(s, rule).slots)
      Add(acc, rule) ==
        LET slots == O(s, rule).slots
            inner == CssImportsSettled(s, slots.imported)
        IN [isLost |-> acc.isLost \/ slots.isLost \/ inner.isLost, ready |-> IntegerMax(acc.ready, IntegerMax(slots.ready, inner.ready))]
  IN WebFold(Add, [isLost |-> FALSE, ready |-> 0], imports)
CssIsBlocking(s, sheet) ==
  LET slots == O(s, sheet).slots IN IF slots.parentSheet # Null THEN CssIsBlocking(s, slots.parentSheet) ELSE slots.owner # Null /\ WebFlag(s, slots.owner, "isBlocking")
CssImportDepth(s, sheet) == LET parent == O(s, sheet).slots.parentSheet IN IF parent = Null THEN 0 ELSE 1 + CssImportDepth(s, parent)
\* Drops the rules that come too late: an @import after others, and an @namespace after others than those.
CssOrdered(rules) ==
  LET IsLead(rule, kinds) == rule.k \in kinds
      Before(i, kinds) == \A j \in 1..(i - 1) : rules[j].k \in kinds
      Fits(i) == CASE rules[i].k = "import" -> Before(i, {"import", "layers", "supports-condition"}) [] rules[i].k = "namespace" -> Before(i, {"import", "layers", "supports-condition", "namespace"}) [] OTHER -> TRUE
  IN ConcatMap([i \in DOMAIN rules |-> i], LAMBDA i : IF Fits(i) THEN <<rules[i]>> ELSE <<>>)
CssNewSheet(s, text, fields) ==
  LET made == WebAlloc(s, "CSSStyleSheet", fields @@ [rules |-> <<>>, owner |-> Null, ownerRule |-> Null, parentSheet |-> Null, href |-> Null, title |-> Null, queries |-> <<>>, isClean |-> TRUE, isDisabled |-> FALSE, isConstructed |-> FALSE, isLocked |-> FALSE])
      rules == CssMakeAll(made.s, made.v, Null, CssOrdered(CssRulesOf(text, WebFieldOr(fields, "isQuirky", FALSE))), <<>>)
  IN [s |-> SetSlots(rules.s, made.v, [rules |-> rules.v]), v |-> made.v]

\* Sheets of elements. An element's sheet is made when something first asks for it, and again after its text or
\* its other sources change.
\* A sheet that the server answers with, as [s, text, encoding, ready, isClean, base, sent], with the location and policy in sent and text Absent where that fails. In isLoose mode "near",
\* a response of the page's origin needn't be of the type text/css. One without a type is of that one.
SheetGet(s, url, options, environment, isLoose) ==
  LET got == ScriptTimed(ScriptGet(s, url, options, WebState(s).time), url, WebFieldOr(options, "initiator", N("link")), WebState(s).time, WebFieldOr(options, "isBlocking", FALSE))
      mime == IF got.r = Absent THEN Absent ELSE FetchMime(got.r.list)
      label == IF mime = Absent THEN Absent ELSE MimeParameter(mime, N("charset"))
      sent == IF label = Absent THEN Absent ELSE EncodingGet(label)
      start == N("@charset \"")
      declared == IF got.r = Absent THEN Absent ELSE IF FetchStarts(got.r.bytes, start) THEN EncodingGet(SubSeq(got.r.bytes, Len(start) + 1, WebFirstOf(got.r.bytes, {34}, Len(start) + 1) - 1)) ELSE Absent
      name == CASE sent # Absent -> sent [] declared \in {"UTF-16LE", "UTF-16BE"} -> "UTF-8" [] declared # Absent -> declared [] OTHER -> environment
      urls == IF got.r = Absent THEN <<>> ELSE IF "inner" \in DOMAIN got.r THEN got.r.inner.urls ELSE got.r.urls
      isSheet == isLoose = "all" \/ (isLoose = "near" /\ got.r.kind # "opaque" /\ urls # <<>> /\ NetIsSame(WebOriginUrl(s), urls[Len(urls)])) \/ (IF mime = Absent THEN TRUE ELSE MimeEssence(mime) = N("text/css"))
      isGood == IF got.r = Absent THEN FALSE ELSE got.r.status \in 200..299 /\ isSheet
  IN [s |-> got.s, isLost |-> got.r = Absent, base |-> IF urls = <<>> THEN url ELSE urls[Len(urls)], text |-> IF isGood THEN EncodingText(got.r.bytes, name) ELSE Absent, encoding |-> IF isGood THEN EncodingSniff(got.r.bytes, name).name ELSE name, ready |-> got.ready, isClean |-> IF got.r = Absent THEN TRUE ELSE got.r.kind # "opaque",
      sent |-> IF urls = <<>> THEN Absent ELSE [url |-> WebWriteUrl(urls[1]), policy |-> NetListPolicy(IF "inner" \in DOMAIN got.r THEN got.r.inner.list ELSE got.r.list, <<>>)]]
SheetOptions(s, element, isSheet) ==
  LET options == IF SheetIsInstruction(s, element) THEN [credentials |-> N("include"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("style")] ELSE ScriptElementOptions(s, element)
      isShared == ~SheetIsInstruction(s, element) /\ WebHasAttr(s, element, N("crossorigin"))
  IN [mode |-> IF isShared THEN N("cors") ELSE N("no-cors")] @@ [options EXCEPT !.credentials = IF isShared THEN @ ELSE N("include"), !.destination = IF isSheet THEN N("style") ELSE <<>>]
\* Asks the server for what a link element names. The element's slot fetched is [url, text, ready]. Its document's slot
\* sheetsHeld has the numbers of the parser's sheets that its scripts wait for, and sheetsReady the time when the last one is there.
SheetLoad(s, element, url, isSheet) ==
  LET doc == O(s, element).slots.doc
      \* https://html.spec.whatwg.org/multipage/links.html#link-type-stylesheet
      charset == EncodingGet(SheetAttr(s, element, N("charset"), <<>>))
      isLoose == IF ~isSheet THEN "all" ELSE IF O(s, doc).slots.mode = "quirks" THEN "near" ELSE "none"
      got == SheetGet(s, url, [isBlocking |-> WebFlag(s, element, "isBlocking"), isPrefetch |-> ~isSheet] @@ SheetOptions(s, element, isSheet), IF charset = Absent THEN WebSlotOr(s, doc, "charset", "UTF-8") ELSE charset, isLoose)
      kept == IF isSheet THEN SetSlots(got.s, element, [fetched |-> [url |-> WebWriteUrl(url), text |-> got.text, encoding |-> got.encoding, ready |-> got.ready, isClean |-> got.isClean, base |-> got.base, sent |-> got.sent]]) ELSE got.s
  IN SheetAwait(kept, element, isSheet, IF (isSheet /\ got.text = Absent) \/ got.isLost THEN N("error") ELSE N("load"), got.ready - WebState(s).time)
\* Loads a page's icon, which this host doesn't show, for the server to see. A page without a server has nothing to ask.
SheetIcon(s, element, url) ==
  LET isShared == WebHasAttr(s, element, N("crossorigin"))
      options == ScriptElementOptions(s, element)
      now == WebState(s).time
      asked == [mode |-> IF isShared THEN N("cors") ELSE N("no-cors")] @@ [options EXCEPT !.credentials = IF isShared THEN @ ELSE N("include"), !.destination = N("image")]
  IN IF WebServed.origin = <<>> THEN s ELSE ScriptTimed(ScriptGet(s, url, asked, now), url, N("link"), now, FALSE).s
\* Tells an element after some time that its sheet is there or failed. A sheet delays its page's load event. A script needn't wait
\* for a style element that has nothing to load.
SheetAwait(s, element, isSheet, type, delay) ==
  LET next == WebNextId(s)
      wait == [type |-> "sheet", id |-> next.v]
      doc == O(s, element).slots.doc
      parser == MarkupParser(s, doc)
      isWhole == WebIsHtml(s, element, {N("style")}) /\ (IF WebIsHtml(s, element, {N("style")}) THEN FetchFind(WebLower(WebChildText(s, element)), N("@import"), 1) = 0 ELSE FALSE)
      isHolding == ~isWhole /\ O(s, doc).slots.readiness = "loading" /\ (IF parser = Absent THEN TRUE ELSE parser.nesting = 0) /\ (SheetIsInstruction(s, element) \/ WebSlotOr(s, element, "madeBy", Null) = doc)
                   /\ CssMediaMet(CssMediaQueriesIn(CssTokensOf(SheetAttr(s, element, N("media"), <<>>)), CssViewOf(s, doc)))
      held == IF isSheet /\ isHolding THEN SetSlots(next.s, doc, [sheetsReady |-> SheetsWait(s, doc, WebState(s).time + delay), sheetsHeld |-> WebSlotOr(s, doc, "sheetsHeld", {}) \cup {next.v}]) ELSE next.s
      s1 == IF isSheet THEN SetWebPage(SetSlots(held, element, [awaited |-> next.v]), [delays |-> WebPage(held).delays \cup (IF WebPageOf(s, doc) = 0 THEN {} ELSE {wait})]) ELSE held
      s2 == IF isSheet /\ WebFlag(s, element, "isBlocking") THEN BlocksOn(s1, element) ELSE s1
  IN WebAddTimer(s2, NumFromInt(delay), [kind |-> "sheet", element |-> element, wait |-> wait, isSheet |-> isSheet, type |-> type, isSettled |-> ~isSheet \/ type = N("error")]).s
\* The end of a load, which a link hears of unless it left its document or began another load meanwhile. A sheet's imports
\* belong to its load.
SheetArrived(s, task) ==
  LET isLink == WebIsHtml(s, task.element, {N("link")})
      isLive == ~task.isSheet \/ (~isLink /\ ~SheetIsInstruction(s, task.element)) \/ (SheetIsIn(s, task.element) /\ N("stylesheet") \in SheetRels(s, task.element) /\ O(s, task.element).slots.awaited = task.wait.id)
      made == CssSheetOf(s, task.element)
      settled == IF made.v = Null THEN [isLost |-> FALSE, ready |-> 0] ELSE CssImportsSettled(made.s, made.v)
      left == settled.ready - WebState(s).time
      next == [isSettled |-> TRUE, type |-> IF settled.isLost THEN N("error") ELSE task.type] @@ task
      doc == O(s, task.element).slots.doc
      later == IF task.wait.id \in WebSlotOr(s, doc, "sheetsHeld", {}) THEN SetSlots(made.s, doc, [sheetsReady |-> SheetsWait(made.s, doc, settled.ready)]) ELSE made.s
  IN IF ~isLive \/ task.isSettled THEN SheetTold(s, task, isLive) ELSE IF left > 0 THEN WebAddTimer(later, NumFromInt(left), next).s ELSE SheetTold(made.s, next, TRUE)
SheetTold(s, task, isCurrent) ==
  LET s1 == IF isCurrent /\ ~SheetIsInstruction(s, task.element) THEN WebFire(s, task.element, task.type).s ELSE s
      doc == O(s1, task.element).slots.doc
      held == WebSlotOr(s1, doc, "sheetsHeld", {})
      s2 == IF task.wait.id \in held THEN SetSlots(s1, doc, [sheetsHeld |-> held \ {task.wait.id}]) ELSE s1
      s3 == IF WebSlotOr(s2, task.element, "awaited", 0) = task.wait.id THEN BlocksOff(s2, task.element) ELSE s2
  IN SetWebPage(s3, [delays |-> WebPage(s3).delays \ {task.wait}])
\* Whether a sheet of a document's parser still blocks its scripts, and when the last one is there.
SheetsHold(s, doc) == WebSlotOr(s, doc, "sheetsHeld", {}) # {}
SheetsWait(s, doc, ready) == LET sheets == WebSlotOr(s, doc, "sheetsReady", 0) IN IF sheets > ready THEN sheets ELSE ready
SheetFetched(s, element, url) ==
  LET kept == WebSlotOr(s, element, "fetched", Absent) IN
  IF kept = Absent THEN Absent ELSE IF kept.url # WebWriteUrl(url) THEN Absent ELSE SheetAt(s, element)
\* The last sheet that came for a link. One whose link names another sheet by now stays until that one comes.
SheetAt(s, element) ==
  LET kept == WebSlotOr(s, element, "fetched", Absent)
  IN IF kept = Absent THEN Absent ELSE IF kept.ready > WebState(s).time THEN WebSlotOr(s, element, "prior", Absent) ELSE IF kept.text = Absent THEN Absent ELSE kept
\* The sheet that a link had when it named another URL.
SheetPrior(s, element, href) ==
  LET url == WebEncodingParse(s, O(s, element).slots.doc, href)
      file == IF url.ok THEN WebTextAt(url.url) ELSE Absent
      isSheet == IF file = Absent THEN FALSE ELSE file.status = 200 /\ file.type = N("text/css")
  IN IF WebSlotOr(s, element, "fetched", Absent) # Absent THEN SheetAt(s, element)
     ELSE IF isSheet THEN [url |-> WebWriteUrl(url.url), text |-> file.text, encoding |-> "UTF-8", base |-> url.url, isClean |-> NetIsSame(WebOriginUrl(s), url.url), sent |-> Absent] ELSE Absent
\* An attribute of a style element, a link or an xml-stylesheet instruction, whose data has pseudo-attributes.
SheetIsInstruction(s, node) == WebIs(s, node, "ProcessingInstruction")
SheetAttr(s, node, name, default) ==
  LET map == PiMap(s, node)
      i == PiAt(map, name)
  IN IF ~SheetIsInstruction(s, node) THEN WebAttrOr(s, node, name, default) ELSE IF i = 0 THEN default ELSE map[i][2]
SheetRels(s, node) == IF SheetIsInstruction(s, node) THEN {N("stylesheet")} \cup (IF SheetAttr(s, node, N("alternate"), <<>>) = N("yes") THEN {N("alternate")} ELSE {}) ELSE WebRels(s, node)
\* Whether an instruction names a sheet: it's before its document's element (CSSOM §6.3.4).
SheetIsNamed(s, pi) ==
  LET parent == O(s, pi).slots.parent
  IN O(s, pi).slots.piTarget = N("xml-stylesheet") /\ (IF parent = Null THEN FALSE ELSE WebIs(s, parent, "Document") /\ SheetLeads(s, O(s, pi).slots.prev))
SheetLeads(s, node) == IF node = Null THEN TRUE ELSE IF WebIs(s, node, "Element") THEN FALSE ELSE SheetLeads(s, O(s, node).slots.prev)
SheetInstruct(s, pi) ==
  LET url == WebEncodingParse(s, O(s, pi).slots.doc, SheetAttr(s, pi, N("href"), <<>>))
      isWanted == SheetIsNamed(s, pi) /\ SheetAttr(s, pi, N("href"), <<>>) # <<>> /\ url.ok /\ SheetAttr(s, pi, N("type"), N("text/css")) \in {<<>>, N("text/css")} /\ (N("alternate") \in SheetRels(s, pi) => SheetAttr(s, pi, N("title"), <<>>) # <<>>)
      Loaded(t) == [s |-> SheetLoad(WebPrefer(t, pi), pi, url.url, TRUE)]
  IN IF WebPageOfNode(s, pi) = 0 \/ ~isWanted THEN s ELSE IF WebTextAt(url.url) # Absent /\ ~WebIsServed(s) THEN WebPrefer(s, pi) ELSE WebInPage(s, WebPageOfNode(s, pi), Loaded).s
CssSource(s, element) ==
  LET rels == SheetRels(s, element)
      type == WebLower(SheetAttr(s, element, N("type"), N("text/css")))
      href == SheetAttr(s, element, N("href"), <<>>)
      url == WebEncodingParse(s, O(s, element).slots.doc, href)
      fetched == WebSlotOr(s, element, "fetched", Absent)
      isFetched == IF fetched = Absent THEN FALSE ELSE fetched.url = WebWriteUrl(url.url)
      resource == IF isFetched THEN Absent ELSE WebTextAt(url.url)
      sent == SheetFetched(s, element, url.url)
      isInstruction == SheetIsInstruction(s, element)
      isInline == ~isInstruction /\ ~WebIsHtml(s, element, {N("link")})
      isDisabled == ~isInstruction /\ WebHasAttr(s, element, N("disabled"))
      isNear == NetIsSame(WebOriginUrl(s), url.url) \/ url.url.scheme \in {N("data"), N("blob")}
      Text(text, base, link) == [nodes |-> WebChildren(s, element), notes |-> ConcatMap(WebChildren(s, element), LAMBDA child : IF WebIs(s, child, "Text") THEN <<>> ELSE <<WebSlotOr(s, child, "data", <<>>)>>), text |-> text, encoding |-> WebSlotOr(s, O(s, element).slots.doc, "charset", "UTF-8"), base |-> base, href |-> link, media |-> SheetAttr(s, element, N("media"), <<>>), isClean |-> TRUE, sent |-> Absent]
      isBegun == fetched # Absent \/ WebSlotOr(s, element, "awaited", Absent) # Absent
  IN CASE ~SheetIsIn(s, element) \/ type \notin {<<>>, N("text/css")} -> Absent
       [] isInline -> Text(WebChildText(s, element), WebBaseUrl(s, O(s, element).slots.doc), Null)
       [] N("stylesheet") \notin rels \/ href = <<>> \/ ~url.ok \/ isDisabled \/ ~(isInstruction \/ isBegun) \/ (N("alternate") \in rels /\ SheetAttr(s, element, N("title"), <<>>) = <<>>) \/ (isInstruction /\ ~SheetIsNamed(s, element)) -> Absent
       [] resource = Absent -> IF sent = Absent THEN Absent ELSE [Text(sent.text, sent.base, Str(sent.url)) EXCEPT !.encoding = sent.encoding, !.isClean = sent.isClean, !.sent = sent.sent]
       [] resource.status # 200 \/ resource.type # N("text/css") -> Absent
       [] OTHER -> [Text(resource.text, url.url, Str(WebWriteUrl(url.url))) EXCEPT !.isClean = isNear]
CssSheetOf(from, element) ==
  LET source == CssSource(from, element)
      s == IF source = Absent THEN from ELSE WebPrefer(from, element)
      old == WebSlotOr(s, element, "sheetSource", Absent)
      title == SheetAttr(s, element, N("title"), <<>>)
      isEnabled == title = <<>> \/ WebIsShadowRoot(s, WebRoot(s, element)) \/ WebFlag(s, element, "isEnabled") \/ WebSlotOr(s, O(s, element).slots.doc, "preferred", <<>>) = title
      made == CssNewSheet(s, source.text, [isQuirky |-> WebMode(s, O(s, element).slots.doc) = "quirks", isDisabled |-> ~isEnabled, owner |-> IF WebFlag(s, element, "isSent") THEN Null ELSE element, base |-> source.base, href |-> source.href, title |-> IF title = <<>> \/ WebIsShadowRoot(s, WebRoot(s, element)) THEN Null ELSE Str(title), isClean |-> source.isClean, encoding |-> source.encoding, sent |-> source.sent, queries |-> CssMediaQueries(CssTokensOf(source.media))])
      dropped == IF old = Absent THEN s ELSE SetSlots(s, O(s, element).slots.sheet, [owner |-> Null])
  IN IF WebIs(s, element, "ProcessingInstruction") /\ source = Absent /\ old = Absent THEN [s |-> s, v |-> Null]
     ELSE IF source = Absent THEN [s |-> IF old = Absent THEN s ELSE SetSlots(dropped, element, [sheet |-> Null, sheetSource |-> Absent]), v |-> Null]
     ELSE IF old = source THEN [s |-> s, v |-> O(s, element).slots.sheet]
     ELSE [s |-> SetSlots(IF old = Absent THEN made.s ELSE SetSlots(made.s, O(s, element).slots.sheet, [owner |-> Null]), element, [sheet |-> made.v, sheetSource |-> source]), v |-> made.v]
\* A default-style pragma (HTML §4.2.5.3), which changes the preferred CSS style sheet set name and enables that set's sheets alone (CSSOM §6.2).
SheetMeta(s, element) ==
  LET name == WebAttrOr(s, element, N("content"), <<>>)
      isAsked == WebLower(WebAttrOr(s, element, N("http-equiv"), <<>>)) = N("default-style") /\ name # <<>>
      doc == O(s, element).slots.doc
      got == CssSheets(s, doc)
      Turn(acc, sheet) == LET title == O(acc, sheet).slots.title IN IF title = Null THEN acc ELSE SetSlots(acc, sheet, [isDisabled |-> title # Str(name)])
  IN IF ~isAsked THEN s ELSE IF WebSlotOr(s, doc, "preferred", <<>>) = name THEN s ELSE WebFold(Turn, SetSlots(got.s, doc, [preferred |-> name]), got.v)
\* Whether an element's sheet belongs to its document, as one does that a header names.
SheetIsIn(s, element) == WebIsConnected(s, element) \/ WebFlag(s, element, "isSent")
CssOwners(s, root) == WebSlotOr(s, root, "sentSheets", <<>>) \o SelectSeq(WebDescendants(s, root), LAMBDA node : O(s, node).slots.iface \in {"HTMLStyleElement", "HTMLLinkElement", "SVGStyleElement", "ProcessingInstruction"} /\ ~WebFlag(s, node, "isOpen") /\ ~WebFlag(s, node, "isRefused") /\ (WebIs(s, node, "ProcessingInstruction") \/ WebIsHtml(s, node, {N("style"), N("link")}) \/ SvgIs(s, node, {N("style")})))
CssSheetsFrom(s, owners, acc) ==
  IF owners = <<>> THEN [s |-> s, v |-> acc] ELSE LET one == CssSheetOf(s, Head(owners)) IN CssSheetsFrom(one.s, Tail(owners), IF one.v = Null THEN acc ELSE Append(acc, one.v))
CssSheets(s, root) == CssSheetsFrom(s, CssOwners(s, root), <<>>)
LinkStyle_get_sheet(s, this) == IF WebFlag(s, this, "isOpen") \/ WebFlag(s, this, "isRefused") THEN Ok(s, Null) ELSE LET one == CssSheetOf(s, this) IN Ok(one.s, one.v)
DocumentOrShadowRoot_get_styleSheets(s, this) == WebSame(s, this, "styleSheets", "StyleSheetList", [root |-> this])
StyleSheetList_count(s, this) == Len(CssSheets(s, O(s, this).slots.root).v)
StyleSheetList_at(s, this, i) == LET sheets == CssSheets(s, O(s, this).slots.root) IN Ok(sheets.s, sheets.v[i + 1])
StyleSheetList_get_length(s, this) == Ok(s, IntV(StyleSheetList_count(s, this)))
DocumentOrShadowRoot_get_adoptedStyleSheets(s, this) ==
  LET made == ObservedMake(s, this, [k |-> "interface", name |-> "CSSStyleSheet"]) IN IF "adopted" \in DOMAIN O(s, this).slots THEN Ok(s, O(s, this).slots.adopted) ELSE Ok(SetSlots(made.s, this, [adopted |-> Val(made)]), Val(made))
CssIsConstructed(s, root, sheet) == LET slots == O(s, sheet).slots IN slots.isConstructed /\ slots.owned = (IF WebIs(s, root, "Document") THEN root ELSE O(s, root).slots.doc)
DocumentOrShadowRoot_set_adoptedStyleSheets(s, this, v) ==
  LET array == DocumentOrShadowRoot_get_adoptedStyleSheets(s, this) IN ObservedFill(array.s, Val(array), v)
CssAdopted(s, root) ==
  LET array == WebSlotOr(s, root, "adopted", Absent) IN IF array = Absent THEN <<>> ELSE ObservedItems(s, array)
\* A shadow root that goes to the document of another page gives up its adopted sheets. CSSOM doesn't say so yet
\* (https://github.com/WICG/construct-stylesheets/issues/133).
CssForget(s, nodes, doc) ==
  LET IsHome(owned) == doc \in {owned, WebSlotOr(s, owned, "inert", owned)}
      HasLeft(root) == \E i \in DOMAIN CssAdopted(s, root) : ~IsHome(O(s, CssAdopted(s, root)[i]).slots.owned)
      Emptied(t, root) == IF HasLeft(root) THEN SetSlots(t, O(t, O(t, root).slots.adopted).slots.handler, [items |-> <<>>]) ELSE t
  IN WebFold(Emptied, s, SelectSeq(nodes, LAMBDA node : WebIsShadowRoot(s, node)))

StyleSheet_get_type(s, this) == Ok(s, SV("text/css"))
StyleSheet_get_href(s, this) == Ok(s, O(s, this).slots.href)
StyleSheet_get_ownerNode(s, this) ==
  LET owner == O(s, this).slots.owner IN Ok(s, IF owner = Null THEN Null ELSE IF CssSource(s, owner) = WebSlotOr(s, owner, "sheetSource", Absent) THEN owner ELSE Null)
StyleSheet_get_parentStyleSheet(s, this) == Ok(s, O(s, this).slots.parentSheet)
StyleSheet_get_title(s, this) ==
  LET slots == O(s, this).slots
      title == SheetAttr(s, slots.owner, N("title"), <<>>)
  IN Ok(s, IF slots.owner = Null THEN slots.title ELSE IF title = <<>> \/ WebIsShadowRoot(s, WebRoot(s, slots.owner)) THEN Null ELSE Str(title))
StyleSheet_get_media(s, this) == WebSame(s, this, "media", "MediaList", [of |-> this])
HTMLStyleElement_get_disabled(s, this) == LET one == CssSheetOf(s, this) IN Ok(one.s, IF one.v = Null THEN False ELSE Bool(O(one.s, one.v).slots.isDisabled))
HTMLStyleElement_set_disabled(s, this, v) == LET one == CssSheetOf(s, this) IN Ok(IF one.v = Null THEN one.s ELSE SetSlots(one.s, one.v, [isDisabled |-> v = True]), Undefined)
SVGStyleElement_get_disabled(s, this) == HTMLStyleElement_get_disabled(s, this)
SVGStyleElement_set_disabled(s, this, v) == HTMLStyleElement_set_disabled(s, this, v)
StyleSheet_get_disabled(s, this) == Ok(s, Bool(O(s, this).slots.isDisabled))
StyleSheet_set_disabled(s, this, v) == Ok(SetSlots(s, this, [isDisabled |-> v = True]), Undefined)
CSSStyleSheet_new(s, this, a) ==
  LET init == a[1]
      Given(name, default) == IF name \in DOMAIN init THEN init[name] ELSE default
      doc == WebPage(s).document
      base == Given("baseURL", Null)
      url == IF base = Null THEN [ok |-> TRUE, url |-> WebBaseUrl(s, doc)] ELSE WebParseUrl(base.value, WebBaseUrl(s, doc))
      media == Given("media", EmptyStr)
      queries == IF media.type = "string" THEN CssMediaQueries(CssTokensOf(media.value)) ELSE CssMediaOf(s, media)
  IN IF ~url.ok THEN WebThrow(s, "NotAllowedError")
     ELSE Ok(SetSlots(s, this, [rules |-> <<>>, owner |-> Null, ownerRule |-> Null, parentSheet |-> Null, href |-> Null, title |-> Null, queries |-> queries, isClean |-> TRUE, isDisabled |-> Given("disabled", False) = True,
                                isConstructed |-> TRUE, isLocked |-> FALSE, base |-> url.url, owned |-> doc]), this)
CSSStyleSheet_get_ownerRule(s, this) == Ok(s, O(s, this).slots.ownerRule)
CSSStyleSheet_get_cssRules(s, this) == IF ~O(s, this).slots.isClean THEN WebThrow(s, "SecurityError") ELSE WebSame(s, this, "cssRules", "CSSRuleList", [of |-> this])
CSSStyleSheet_get_rules(s, this) == CSSStyleSheet_get_cssRules(s, this)
\* One rule from text, or Absent.
CssOneRule(units, ctx) ==
  LET in == CssPrepared(units)
      stop == CssScan(in, 1, Len(in), {59, 123})
      after == IF stop <= Len(in) /\ in[stop] = 123 THEN CssBlockAt(in, stop, Len(in)).i ELSE stop + 1
      content == CssContent(in, 1, Len(in), ctx, CssStateFor(ctx))
      isAlone == CssNoSpace(CssPieces(in, after, Len(in))) = <<>>
  IN IF isAlone /\ Len(content.rules) = 1 THEN content.rules[1] ELSE Absent
CssNamesOf(s, sheet) ==
  WebFold(LAMBDA names, rule : LET slots == O(s, rule).slots IN IF slots.k = "namespace" THEN (slots.prefix :> slots.url) @@ names ELSE names, <<>>, O(s, sheet).slots.rules)
CssInsert(s, this, sheet, parent, units, index, given) ==
  LET isQuirky == sheet # Null /\ (IF sheet = Null THEN FALSE ELSE WebSlotOr(s, sheet, "isQuirky", FALSE))
      ctx == [given EXCEPT !.isQuirky = isQuirky]
      rules == O(s, this).slots.rules
      ruled == CssOneRule(units, ctx)
      kind == CssStateFor(ctx).k
      block == IF kind = "locals" THEN CssLocalBlock(units) ELSE WebStyleParse(CssPrepared(units), 1, isQuirky, <<>>)
      rule == IF ruled = Absent /\ ctx.isNested /\ block # <<>> THEN CssRuleOf(kind, [block |-> block]) ELSE ruled
      kinds == [i \in DOMAIN rules |-> O(s, rules[i]).slots.k]
      Before(set) == \A i \in 1..index.value.i : kinds[i] \in set
      After(set) == \A i \in (index.value.i + 1)..Len(kinds) : kinds[i] \notin set
      fits == CASE rule.k = "import" -> parent = Null /\ Before({"import", "layers", "supports-condition"}) [] rule.k = "namespace" -> parent = Null /\ Before({"import", "layers", "supports-condition", "namespace"}) /\ After({"import"})
                [] rule.k \in {"layers", "supports-condition"} -> TRUE [] OTHER -> After({"import", "namespace"})
      made == CssMake(s, sheet, parent, rule)
      at == index.value.i
      loose == CssOneRule(units, CssContext)
  IN CASE index.value.k # "int" \/ index.value.i > Len(rules) -> WebThrow(s, "IndexSizeError")
       [] rule = Absent -> WebThrow(s, IF parent = Null \/ loose = Absent THEN "SyntaxError" ELSE IF loose.k = "style" THEN "SyntaxError" ELSE "HierarchyRequestError")
       [] ~fits -> WebThrow(s, "HierarchyRequestError")
       [] rule.k = "namespace" /\ (\E i \in DOMAIN kinds : kinds[i] \notin {"import", "namespace"}) -> WebThrow(s, "InvalidStateError")
       [] OTHER -> Ok(SetSlots(made.s, this, [rules |-> SubSeq(rules, 1, at) \o <<made.v>> \o WebFrom(rules, at + 1)]), index)
\* A rule that leaves its sheet takes the rules and the sheet under it along.
CssDetached(s, rule) ==
  LET slots == O(s, rule).slots
      s1 == SetSlots(s, rule, [sheet |-> Null])
      s2 == IF slots.imported = Null THEN s1 ELSE SetSlots(s1, slots.imported, [parentSheet |-> Null, ownerRule |-> Null])
  IN WebFold(CssDetached, s2, slots.rules)
CssDelete(s, this, index) ==
  LET rules == O(s, this).slots.rules
      i == index.value.i + 1
      isNamespace == O(s, rules[i]).slots.k = "namespace" /\ \E k \in DOMAIN rules : O(s, rules[k]).slots.k \notin {"import", "namespace"}
  IN IF index.value.k # "int" \/ index.value.i >= Len(rules) THEN WebThrow(s, "IndexSizeError")
     ELSE IF isNamespace THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(SetSlots(CssDetached(SetSlots(s, rules[i], [parentRule |-> Null]), rules[i]), this, [rules |-> SubSeq(rules, 1, i - 1) \o WebFrom(rules, i + 1)]), Undefined)
CSSStyleSheet_insertRule(s, this, a) ==
  LET slots == O(s, this).slots
      isImport == LET rule == CssOneRule(a[1].value, CssContext) IN IF rule = Absent THEN FALSE ELSE rule.k = "import"
  IN IF ~slots.isClean THEN WebThrow(s, "SecurityError") ELSE IF slots.isLocked THEN WebThrow(s, "NotAllowedError") ELSE IF slots.isConstructed /\ isImport THEN WebThrow(s, "SyntaxError")
     ELSE CssInsert(s, this, this, Null, a[1].value, a[2], [CssContext EXCEPT !.names = CssNamesOf(s, this)])
CSSStyleSheet_deleteRule(s, this, a) == IF ~O(s, this).slots.isClean THEN WebThrow(s, "SecurityError") ELSE IF O(s, this).slots.isLocked THEN WebThrow(s, "NotAllowedError") ELSE CssDelete(s, this, a[1])
CSSStyleSheet_addRule(s, this, a) ==
  LET text == a[1].value \o N(" { ") \o (IF a[2].value = <<>> THEN <<>> ELSE a[2].value \o <<32>>) \o <<125>>
      r == CSSStyleSheet_insertRule(s, this, <<Str(text), IF a[3] # Absent THEN a[3] ELSE IntV(Len(O(s, this).slots.rules))>>)
  IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, IntV(-1))
CSSStyleSheet_removeRule(s, this, a) == CSSStyleSheet_deleteRule(s, this, a)
CssReplaced(s, this, text) ==
  LET old == O(s, this).slots.rules
      bare == WebFold(LAMBDA acc, rule : CssDetached(SetSlots(acc, rule, [parentRule |-> Null]), rule), s, old)
      rules == CssMakeAll(bare, this, Null, SelectSeq(CssOrdered(CssRulesOf(text, FALSE)), LAMBDA rule : rule.k # "import"), <<>>) IN SetSlots(rules.s, this, [rules |-> rules.v])
CssIsReplaceable(s, this) == LET slots == O(s, this).slots IN slots.isConstructed /\ ~slots.isLocked
CSSStyleSheet_replaceSync(s, this, a) == IF CssIsReplaceable(s, this) THEN Ok(CssReplaced(s, this, a[1].value), Undefined) ELSE WebThrow(s, "NotAllowedError")
CSSStyleSheet_replace(s, this, a) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      task == [kind |-> "replaced", capability |-> Val(cap), sheet |-> this, text |-> a[1].value]
  IN IF CssIsReplaceable(s, this) THEN Ok(WebAddTimer(SetSlots(cap.s, this, [isLocked |-> TRUE]), NumFromInt(0), task).s, Val(cap).promise) ELSE WebPromise(WebThrow(s, "NotAllowedError"))
CssReplaceDone(s, task) ==
  LET s1 == SetSlots(CssReplaced(s, task.sheet, task.text), task.sheet, [isLocked |-> FALSE]) IN WebLeaveScript(Call(WebEnterScript(s1), task.capability.resolve, Undefined, <<task.sheet>>)).s

CssMediaOf(s, list) == O(s, O(s, list).slots.of).slots.queries
CssSetMedia(s, this, queries) == Ok(SetSlots(s, O(s, this).slots.of, [queries |-> queries]), Undefined)
MediaList_get_mediaText(s, this) == Ok(s, Str(CssMediaText(CssMediaOf(s, this))))
MediaList_set_mediaText(s, this, v) == CssSetMedia(s, this, CssMediaQueries(CssTokensOf(v.value)))
MediaList_toString(s, this) == MediaList_get_mediaText(s, this)
MediaList_count(s, this) == Len(CssMediaOf(s, this))
MediaList_at(s, this, i) == Ok(s, Str(CssMediaOf(s, this)[i + 1].text))
MediaList_get_length(s, this) == Ok(s, IntV(MediaList_count(s, this)))
MediaList_appendMedium(s, this, a) ==
  LET next == CssMediaQueries(CssTokensOf(a[1].value))
      list == CssMediaOf(s, this)
  IN IF Len(next) # 1 THEN Ok(s, Undefined) ELSE IF \E i \in DOMAIN list : list[i].text = next[1].text THEN Ok(s, Undefined) ELSE CssSetMedia(s, this, Append(list, next[1]))
MediaList_deleteMedium(s, this, a) ==
  LET gone == CssMediaQueries(CssTokensOf(a[1].value))
      list == CssMediaOf(s, this)
      kept == SelectSeq(list, LAMBDA query : query.text # gone[1].text)
  IN IF Len(gone) # 1 THEN Ok(s, Undefined) ELSE IF Len(kept) = Len(list) THEN WebThrow(s, "NotFoundError") ELSE CssSetMedia(s, this, kept)
CSSRuleList_count(s, this) == Len(O(s, O(s, this).slots.of).slots.rules)
CSSRuleList_at(s, this, i) == Ok(s, O(s, O(s, this).slots.of).slots.rules[i + 1])
CSSRuleList_get_length(s, this) == Ok(s, IntV(CSSRuleList_count(s, this)))

CssTypeNumbers ==
  [style |-> 1, import |-> 3, media |-> 4, page |-> 6, keyframes |-> 7, keyframe |-> 8, margin |-> 9, namespace |-> 10, supports |-> 12] @@ ("font-face" :> 5) @@ ("counter-style" :> 11) @@ ("font-feature-values" :> 14)
CSSRule_get_type(s, this) == LET k == O(s, this).slots.k IN Ok(s, IntV(IF k \in DOMAIN CssTypeNumbers THEN CssTypeNumbers[k] ELSE 0))
CSSRule_get_parentRule(s, this) == Ok(s, O(s, this).slots.parentRule)
CSSRule_get_parentStyleSheet(s, this) == Ok(s, O(s, this).slots.sheet)
CSSRule_get_cssText(s, this) == Ok(s, Str(CssRuleText(s, this)))
CSSRule_set_cssText(s, this, v) == Ok(s, Undefined)
CssBraced(head, texts) ==
  LET kept == SelectSeq(texts, LAMBDA text : text # <<>>) IN head \o N(" {") \o ConcatMap(kept, LAMBDA text : <<10, 32, 32>> \o text) \o <<10, 125>>
CssRuleText(s, rule) ==
  LET slots == O(s, rule).slots
      texts == [i \in DOMAIN slots.rules |-> CssRuleText(s, slots.rules[i])]
      block == WebStyleText(slots.block)
      Simple(head) == head \o N(" { ") \o (IF block = <<>> THEN <<125>> ELSE block \o N(" }"))
      name == slots.name
      frame == IF name = <<>> \/ WebLower(name) \in WebStyleWide \cup {N("none"), N("default")} THEN CssStringText(name) ELSE CssIdentText(name)
      layer == IF slots.layer = Absent THEN <<>> ELSE IF slots.layer = <<>> THEN N(" layer") ELSE N(" layer(") \o CssLayerText(slots.layer) \o <<41>>
      media == CssMediaText(slots.queries)
  IN CASE slots.k = "style" -> IF texts = <<>> THEN Simple(CssSelectorText(slots.selector)) ELSE CssBraced(CssSelectorText(slots.selector), <<block>> \o texts)
       [] slots.k \in {"nested", "locals"} -> block
       [] slots.k = "mixin" -> CssLined(N("@mixin ") \o CssIdentText(name) \o (IF slots.params = <<>> THEN <<>> ELSE CssParametersText(slots.params)), texts)
       [] slots.k = "apply" -> CssApplyText(slots) \o <<59>>
       [] slots.k = "apply-with" -> CssLined(CssApplyText(slots), texts)
       [] slots.k = "contents" -> N("@contents;")
       [] slots.k = "contents-with" -> CssLined(N("@contents"), texts)
       [] slots.k = "private" -> IF texts = <<>> THEN Simple(N("@private")) ELSE CssBraced(N("@private"), <<block>> \o texts)
       [] slots.k = "function" -> N("@function ") \o CssIdentText(name) \o CssParametersText(slots.params) \o (IF slots.returns.node = Empty THEN <<>> ELSE N(" returns ") \o CssTypeText(slots.returns)) \o N(" { ") \o SvgJoin(texts \o <<<<125>>>>, <<32>>)
       [] slots.k = "media" -> CssBraced(N("@media ") \o media, texts)
       [] slots.k = "supports" -> CssBraced(N("@supports ") \o slots.text, texts)
       [] slots.k = "container" -> CssBraced(N("@container ") \o slots.text, texts)
       [] slots.k = "layer" -> CssBraced(IF name = <<>> THEN N("@layer") ELSE N("@layer ") \o CssLayerText(name), texts)
       [] slots.k = "layers" -> N("@layer ") \o SvgJoin([i \in DOMAIN slots.names |-> CssLayerText(slots.names[i])], N(", ")) \o <<59>>
       [] slots.k = "scope" -> CssBraced(N("@scope") \o CssScopeText(slots), texts)
       [] slots.k = "starting" -> CssBraced(N("@starting-style"), texts)
       [] slots.k = "import" -> N("@import ") \o CssPartText([t |-> "url", v |-> slots.url, mods |-> slots.mods]) \o layer \o (IF slots.scope = Absent THEN <<>> ELSE N(" scope(") \o CssTrimUnits(CssScopeText(slots.scope)) \o <<41>>) \o (IF slots.supports = Absent THEN <<>> ELSE N(" supports(") \o slots.supports \o <<41>>) \o (IF slots.media = <<>> THEN <<>> ELSE <<32>> \o CssMediaText(slots.media)) \o <<59>>
       [] slots.k = "namespace" -> N("@namespace ") \o (IF slots.prefix = <<>> THEN <<>> ELSE CssIdentText(slots.prefix) \o <<32>>) \o N("url(") \o CssStringText(slots.url) \o N(");")
       [] slots.k = "keyframes" -> N("@keyframes ") \o frame \o N(" { ") \o ConcatMap(texts, LAMBDA text : <<10, 32, 32>> \o text) \o <<10, 125>>
       [] slots.k = "keyframe" -> Simple(CssKeysText(slots.keys))
       [] slots.k = "page" -> IF texts = <<>> THEN Simple(IF slots.selector = <<>> THEN N("@page") ELSE N("@page ") \o slots.selector) 
            ELSE (IF slots.selector = <<>> THEN N("@page") ELSE N("@page ") \o slots.selector) \o N(" { ") \o SvgJoin(SelectSeq(<<block>> \o texts, LAMBDA text : text # <<>>), <<32>>) \o N(" }")
       [] slots.k = "margin" -> Simple(<<64>> \o name)
       [] slots.k = "font-face" -> Simple(N("@font-face"))
       [] slots.k = "counter-style" -> Simple(N("@counter-style ") \o CssIdentText(name))
       [] slots.k = "property" -> N("@property ") \o SvgJoin([i \in DOMAIN slots.names |-> CssIdentText(slots.names[i])], N(", ")) \o N(" { syntax: ") \o CssStringText(slots.syntax) \o N("; inherits: ")
            \o (IF slots.inherits THEN N("true") ELSE N("false")) \o N("; ") \o (IF slots.initial = Absent THEN <<>> ELSE N("initial-value: ") \o slots.initial \o N("; ")) \o <<125>>
       [] slots.k = "position-try" -> Simple(N("@position-try ") \o CssIdentText(name))
       [] slots.k = "font-palette-values" -> Simple(N("@font-palette-values ") \o CssIdentText(name))
       [] slots.k = "custom-media" -> N("@custom-media ") \o CssIdentText(name) \o (IF slots.word # Absent THEN <<32>> \o slots.word ELSE IF media = <<>> THEN <<>> ELSE <<32>> \o media) \o <<59>>
       [] slots.k = "supports-condition" -> CssBraced(N("@supports-condition ") \o CssIdentText(name), texts)
       [] slots.k = "view-transition" -> Simple(N("@view-transition"))
       [] slots.k = "color-profile" -> Simple(N("@color-profile ") \o CssIdentText(name))
       [] OTHER -> LET blocks == CssFeatureTexts(s, rule) IN N("@font-feature-values ") \o slots.family \o N(" { ") \o SvgJoin(blocks \o <<<<125>>>>, <<32>>)
CssKeysText(keys) == SvgJoin(keys, N(", "))

CssRuleStyle(s, this, iface) == WebSame(s, this, "style", iface, [rule |-> this])
CSSStyleRule_get_style(s, this) == CssRuleStyle(s, this, "CSSStyleProperties")
CSSNestedDeclarations_get_style(s, this) == CssRuleStyle(s, this, "CSSStyleProperties")
CSSKeyframeRule_get_style(s, this) == CssRuleStyle(s, this, "CSSStyleProperties")
CSSMarginRule_get_style(s, this) == CssRuleStyle(s, this, "CSSStyleProperties")
CSSPageRule_get_style(s, this) == CssRuleStyle(s, this, "CSSPageDescriptors")
CSSFontFaceRule_get_style(s, this) == CssRuleStyle(s, this, "CSSFontFaceDescriptors")
CSSPositionTryRule_get_style(s, this) == CssRuleStyle(s, this, "CSSPositionTryDescriptors")
CSSStyleRule_get_selectorText(s, this) == Ok(s, Str(CssSelectorText(O(s, this).slots.selector)))
CssOuterStyle(s, rule) == LET outer == O(s, rule).slots.parentRule IN IF outer = Null THEN FALSE ELSE O(s, outer).slots.k \in CssNestingKinds \/ CssOuterStyle(s, outer)
\* The kinds of rules whose blocks have declarations or nested rules.
CssNestingKinds == {"style", "scope", "function", "mixin", "private"}
CssIsInMixin(s, rule) == LET slots == O(s, rule).slots IN slots.k = "mixin" \/ (IF slots.parentRule = Null THEN FALSE ELSE CssIsInMixin(s, slots.parentRule))
\* What the nearest style or scope rule around a rule is.
CssAtOf(s, rule) ==
  LET outer == O(s, rule).slots.parentRule IN IF outer = Null THEN <<>> ELSE IF O(s, outer).slots.k \in CssNestingKinds THEN CssAtFor(O(s, outer).slots.k) ELSE CssAtOf(s, outer)
CssAtFor(kind) == CASE kind = "scope" -> N("scope") [] kind = "function" -> N("function") [] kind = "private" -> N("private") [] OTHER -> N("style")
CSSStyleRule_set_selectorText(s, this, v) ==
  LET sheet == O(s, this).slots.sheet
      names == IF sheet = Null THEN <<>> ELSE CssNamesOf(s, sheet)
      list == CssList(CssTokensOf(v.value), CssSelectorContext([names |-> names, isNested |-> CssOuterStyle(s, this)]))
      outer == [names |-> names, isNested |-> CssOuterStyle(s, this), at |-> CssAtOf(s, this)]
  IN Ok(IF list = Absent THEN s ELSE SetSlots(s, this, [selector |-> CssPrefixed(list, outer)]), Undefined)
CSSPageRule_get_selectorText(s, this) == Ok(s, Str(O(s, this).slots.selector))
CSSPageRule_set_selectorText(s, this, v) == LET text == CssPageSelectors(CssTrim(CssTokensOf(v.value))) IN Ok(IF text = Absent THEN s ELSE SetSlots(s, this, [selector |-> text]), Undefined)
CSSMarginRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSGroupingRule_get_cssRules(s, this) == WebSame(s, this, "cssRules", "CSSRuleList", [of |-> this])
CssIsInStyle(s, rule) == O(s, rule).slots.k \in CssNestingKinds \/ CssOuterStyle(s, rule)
CssIsStyled(s, rule) == LET slots == O(s, rule).slots IN slots.k \in CssNestingKinds \ {"scope"} \/ (IF slots.parentRule = Null THEN FALSE ELSE CssIsStyled(s, slots.parentRule))
CSSGroupingRule_insertRule(s, this, a) ==
  LET sheet == O(s, this).slots.sheet
      names == IF sheet = Null THEN <<>> ELSE CssNamesOf(s, sheet)
      isNested == CssIsInStyle(s, this)
  IN CssInsert(s, this, sheet, this, a[1].value, a[2], [CssContext EXCEPT !.names = names, !.isTop = FALSE, !.isNested = isNested, !.isBody = isNested, !.isStyled = CssIsStyled(s, this), !.isMixin = CssIsInMixin(s, this), !.at = CASE O(s, this).slots.k \in CssNestingKinds -> CssAtFor(O(s, this).slots.k) [] isNested -> CssAtOf(s, this) [] OTHER -> N("rule")])
CSSGroupingRule_deleteRule(s, this, a) == CssDelete(s, this, a[1])
CSSStyleRule_get_cssRules(s, this) == CSSGroupingRule_get_cssRules(s, this)
CSSStyleRule_insertRule(s, this, a) == CSSGroupingRule_insertRule(s, this, a)
CSSStyleRule_deleteRule(s, this, a) == CSSGroupingRule_deleteRule(s, this, a)
CSSConditionRule_get_conditionText(s, this) == LET slots == O(s, this).slots IN Ok(s, Str(IF slots.k = "media" THEN CssMediaText(slots.queries) ELSE slots.text))
CSSMediaRule_get_media(s, this) == WebSame(s, this, "mediaList", "MediaList", [of |-> this])
CSSMediaRule_get_matches(s, this) == Ok(s, Bool(CssMediaMetIn(O(s, this).slots.queries, CssViewOf(s, WebPage(s).document))))
CSSSupportsRule_get_matches(s, this) == Ok(s, Bool(CssIsMet(O(s, this).slots, CssViewOf(s, WebPage(s).document))))
CSSLayerBlockRule_get_name(s, this) == Ok(s, Str(CssLayerText(O(s, this).slots.name)))
CSSLayerStatementRule_get_nameList(s, this) ==
  LET names == O(s, this).slots.names IN WebKeptArray(s, this, "nameList", [i \in DOMAIN names |-> Str(CssLayerText(names[i]))])
CSSScopeRule_get_start(s, this) == LET list == O(s, this).slots.from IN Ok(s, IF list = <<>> THEN Null ELSE Str(CssSelectorText(list)))
CSSScopeRule_get_end(s, this) == LET list == O(s, this).slots.to IN Ok(s, IF list = <<>> THEN Null ELSE Str(CssSelectorText(list)))
CSSImportRule_get_href(s, this) == Ok(s, Str(O(s, this).slots.url))
CSSImportRule_get_media(s, this) == LET sheet == O(s, this).slots.imported IN IF sheet = Null THEN WebSame(s, this, "mediaList", "MediaList", [of |-> this]) ELSE StyleSheet_get_media(s, sheet)
CSSImportRule_get_styleSheet(s, this) == Ok(s, O(s, this).slots.imported)
CSSImportRule_get_layerName(s, this) == LET layer == O(s, this).slots.layer IN Ok(s, IF layer = Absent THEN Null ELSE Str(CssLayerText(layer)))
CSSImportRule_get_supportsText(s, this) == LET text == O(s, this).slots.supports IN Ok(s, IF text = Absent THEN Null ELSE Str(text))
CSSNamespaceRule_get_namespaceURI(s, this) == Ok(s, Str(O(s, this).slots.url))
CSSNamespaceRule_get_prefix(s, this) == Ok(s, Str(O(s, this).slots.prefix))
CSSKeyframeRule_get_keyText(s, this) == Ok(s, Str(CssKeysText(O(s, this).slots.keys)))
CSSKeyframeRule_set_keyText(s, this, v) == LET keys == CssFrameKeys(CssTrim(CssTokensOf(v.value))) IN IF keys = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(SetSlots(s, this, [keys |-> keys]), Undefined)
CSSKeyframesRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSKeyframesRule_set_name(s, this, v) == Ok(SetSlots(s, this, [name |-> v.value]), Undefined)
CSSKeyframesRule_get_cssRules(s, this) == CSSGroupingRule_get_cssRules(s, this)
CSSKeyframesRule_get_length(s, this) == Ok(s, IntV(CSSKeyframesRule_count(s, this)))
CSSKeyframesRule_count(s, this) == Len(O(s, this).slots.rules)
CSSKeyframesRule_at(s, this, i) == Ok(s, O(s, this).slots.rules[i + 1])
CSSKeyframesRule_appendRule(s, this, a) ==
  LET rule == CssOneRule(a[1].value, [CssContext EXCEPT !.at = N("keyframes")])
      made == CssMake(s, O(s, this).slots.sheet, this, rule)
  IN IF rule = Absent THEN Ok(s, Undefined) ELSE Ok(SetSlots(made.s, this, [rules |-> Append(O(s, this).slots.rules, made.v)]), Undefined)
CssFrameAt(s, this, units) ==
  LET keys == CssFrameKeys(CssTrim(CssTokensOf(units)))
      rules == O(s, this).slots.rules
      found == {i \in DOMAIN rules : O(s, rules[i]).slots.keys = keys}
  IN IF keys = Absent \/ found = {} THEN 0 ELSE CHOOSE i \in found : \A j \in found : i >= j
CSSKeyframesRule_deleteRule(s, this, a) == LET i == CssFrameAt(s, this, a[1].value) IN IF i = 0 THEN Ok(s, Undefined) ELSE CssDelete(s, this, IntV(i - 1))
CSSKeyframesRule_findRule(s, this, a) == LET i == CssFrameAt(s, this, a[1].value) IN Ok(s, IF i = 0 THEN Null ELSE O(s, this).slots.rules[i])
CssDescribed(s, this, name) == LET one == WebStyleFind(O(s, this).slots.block, name) IN IF one = Absent THEN <<>> ELSE one.value
CssUnquoted(text) == LET ts == CssTokensOf(text) IN IF Len(ts) = 1 /\ ts[1].t = "string" THEN ts[1].v ELSE text
CSSPropertyRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSPropertyRule_get_syntax(s, this) == Ok(s, Str(O(s, this).slots.syntax))
CSSPropertyRule_get_inherits(s, this) == Ok(s, Bool(O(s, this).slots.inherits))
CSSPropertyRule_get_initialValue(s, this) == LET initial == O(s, this).slots.initial IN Ok(s, IF initial = Absent THEN Null ELSE Str(initial))
CSSPositionTryRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
CSSFontPaletteValuesRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSFontPaletteValuesRule_get_fontFamily(s, this) == Ok(s, Str(CssDescribed(s, this, N("font-family"))))
CSSFontPaletteValuesRule_get_basePalette(s, this) == Ok(s, Str(CssDescribed(s, this, N("base-palette"))))
CSSFontPaletteValuesRule_get_overrideColors(s, this) == Ok(s, Str(CssDescribed(s, this, N("override-colors"))))
\* The map that an attribute of the rule has for a kind of values, or what one would hold as [name, values].
CssFeatureEntries(s, rule, kind) ==
  LET kept == WebSlotOr(s, rule, CssFeatureKey(kind), Absent)
      items == IF kept = Absent THEN <<>> ELSE WebLikeItems(s, kept)
      all == O(s, rule).slots.values
      Numbers(array) == [i \in 1..NumToInt(Val(Get(s, array, SV("length"))).value) |-> Val(Get(s, array, Str(IntUnits(i - 1)))).value]
      Put(acc, one) == LET at == {i \in DOMAIN acc : acc[i].name = one.name} IN IF at = {} THEN Append(acc, one) ELSE [acc EXCEPT ![CHOOSE i \in at : TRUE] = one]
  IN IF kept # Absent THEN [i \in DOMAIN items |-> [name |-> items[i].key.value, values |-> Numbers(items[i].value)]] \o <<>>
     ELSE WebFold(LAMBDA acc, block : IF block.kind = kind THEN WebFold(Put, acc, block.entries) ELSE acc, <<>>, all)
CssFeatureKey(kind) == CASE kind = N("annotation") -> "annotation" [] kind = N("ornaments") -> "ornaments" [] kind = N("stylistic") -> "stylistic" [] kind = N("swash") -> "swash" [] kind = N("styleset") -> "styleset" [] OTHER -> "characterVariant"
CssFeatureDisplay(values) == LET given == SelectSeq(values, LAMBDA one : one.kind = N("font-display")) IN IF given = <<>> THEN Absent ELSE given[Len(given)].text
\* In the order of the draft (https://drafts.csswg.org/css-fonts-4/#serializing-at-rules).
CssFeatureTexts(s, rule) ==
  LET display == CssFeatureDisplay(O(s, rule).slots.values)
      Of(kind) ==
        LET entries == CssFeatureEntries(s, rule, kind)
            Text(entry) == CssIdentText(entry.name) \o N(": ") \o SvgJoin([i \in DOMAIN entry.values |-> NumToString(entry.values[i])], <<32>>) \o N("; ")
        IN IF entries = <<>> THEN <<>> ELSE <<<<64>> \o kind \o N(" { ") \o ConcatMap(entries, Text) \o <<125>>>>
  IN (IF display = Absent THEN <<>> ELSE <<N("font-display: ") \o display \o <<59>>>>) \o ConcatMap(<<N("swash"), N("stylistic"), N("ornaments"), N("annotation"), N("character-variant"), N("styleset")>>, Of)
CssFeatureMap(s, rule, kind) ==
  LET entries == CssFeatureEntries(s, rule, kind)
      made == WebSame(s, rule, CssFeatureKey(kind), "CSSFontFeatureValuesMap", [kind |-> kind])
      Step(state, entry) == LET list == CreateArrayFromList(state, [i \in DOMAIN entry.values |-> Num(entry.values[i])]) IN WebLikeCall(list.s, Val(made), TRUE, "set", <<Str(entry.name), Val(list)>>).s
  IN IF WebSlotOr(s, rule, CssFeatureKey(kind), Absent) # Absent THEN made ELSE Ok(WebFold(Step, made.s, entries), Val(made))
CSSFontFeatureValuesRule_get_annotation(s, this) == CssFeatureMap(s, this, N("annotation"))
CSSFontFeatureValuesRule_get_ornaments(s, this) == CssFeatureMap(s, this, N("ornaments"))
CSSFontFeatureValuesRule_get_stylistic(s, this) == CssFeatureMap(s, this, N("stylistic"))
CSSFontFeatureValuesRule_get_swash(s, this) == CssFeatureMap(s, this, N("swash"))
CSSFontFeatureValuesRule_get_characterVariant(s, this) == CssFeatureMap(s, this, N("character-variant"))
CSSFontFeatureValuesRule_get_styleset(s, this) == CssFeatureMap(s, this, N("styleset"))
CSSFontFeatureValuesMap_set(s, this, a) ==
  LET isMany == "type" \in DOMAIN a[2] /\ a[2].type = "sequence"
      values == IF isMany THEN a[2].items ELSE <<a[2]>>
      list == CreateArrayFromList(s, values)
      kept == WebLikeCall(list.s, this, TRUE, "set", <<a[1], Val(list)>>)
  IN IF values = <<>> \/ Len(values) > CssFeatureMost(O(s, this).slots.kind) THEN WebThrow(s, "InvalidAccessError") ELSE Ok(kept.s, Undefined)
CSSFontFeatureValuesRule_get_fontFamily(s, this) == Ok(s, Str(O(s, this).slots.family))
CSSFontFeatureValuesRule_set_fontFamily(s, this, v) == Ok(SetSlots(s, this, [family |-> v.value]), Undefined)
CSSCounterStyleRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSCounterStyleRule_set_name(s, this, v) ==
  LET ts == CssTokensOf(v.value) IN Ok(IF Len(ts) # 1 THEN s ELSE IF ts[1].t # "ident" THEN s ELSE IF TallyMayDefine(ts[1].v) THEN SetSlots(s, this, [name |-> TallyName(ts[1].v)]) ELSE s, Undefined)
CSSCounterStyleRule_read(s, this, name) == Ok(s, Str(CssDescribed(s, this, name)))
CSSCounterStyleRule_write(s, this, name, v) ==
  LET value == CssDescriptorValue("@counter-style", name, CssTokensOf(v.value))
      block == O(s, this).slots.block
      next == WebStylePut(block, [name |-> name, value |-> value], FALSE)
      was == TallyTable([block |-> block])
      now == TallyTable([block |-> next])
      \* A set descriptor can't leave a rule that defines no style, or change its algorithm (CSS Counter Styles 3 §8.2).
      isLost == ~TallyIsSound(now) \/ TallySystem(was) # TallySystem(now)
  IN Ok(IF value = Absent THEN s ELSE IF isLost THEN s ELSE SetSlots(s, this, [block |-> next]), Undefined)
\* The descriptors' own declaration blocks.
CssKindOf(s, this) == LET k == O(s, O(s, this).slots.rule).slots.k IN IF k = "font-face" THEN "@font-face" ELSE "@page"
CssReadDescriptor(s, this, given) == Ok(s, Str(CssDescribed(s, O(s, this).slots.rule, CssDescriptorName(CssKindOf(s, this), given))))
CssWriteDescriptor(s, this, given, v) ==
  LET rule == O(s, this).slots.rule
      name == CssDescriptorName(CssKindOf(s, this), given)
      value == CssDescriptorValue(CssKindOf(s, this), name, CssTokensOf(v.value))
      block == O(s, rule).slots.block
  IN Ok(IF v.value = <<>> THEN SetSlots(s, rule, [block |-> SelectSeq(block, LAMBDA one : one.name # name)]) ELSE IF value = Absent THEN s ELSE SetSlots(s, rule, [block |-> WebStylePut(block, [name |-> name, value |-> value], FALSE)]), Undefined)
CSSFontFaceDescriptors_read(s, this, name) == CssReadDescriptor(s, this, name)
CSSFontFaceDescriptors_write(s, this, name, v) == CssWriteDescriptor(s, this, name, v)
CSSPageDescriptors_read(s, this, name) == IF name \in DOMAIN CssDescriptorTables["@page"] THEN CssReadDescriptor(s, this, name) ELSE WebStyleGet(s, this, name)
CSSPageDescriptors_write(s, this, name, v) == IF name \in DOMAIN CssDescriptorTables["@page"] THEN CssWriteDescriptor(s, this, name, v) ELSE WebStyleSet(s, this, name, v)
CSSPositionTryDescriptors_read(s, this, name) == WebStyleGet(s, this, name)
CSSPositionTryDescriptors_write(s, this, name, v) == WebStyleSet(s, this, name, v)
\* The Map of CSS Images 4 §6.3.1, whose entries name what element() paints.
CSS_get_elementSources(s, this) ==
  LET window == Intrinsic(s, "GlobalObject")
      made == Construct(s, Intrinsic(s, "Map"), <<>>, Intrinsic(s, "Map"))
      known == WebSlotOr(s, window, "elementSources", Absent)
  IN IF known # Absent THEN Ok(s, known) ELSE Ok(WebRemember(made.s, window, "elementSources" :> Val(made)), Val(made))
