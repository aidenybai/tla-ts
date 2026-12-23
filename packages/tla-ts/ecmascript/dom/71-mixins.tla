\* Mixins and private properties (CSS Mixins 1 §4 and §5). An @apply rule stands for its mixin's rules while a tree's
\* rules are laid out. A private property and a mixin's parameter have a name that no style sheet can write, one for
\* each style rule or application, and a declaration's names say which names mean those.
CssNamedIn(names, name) == IF name \in DOMAIN names THEN names[name] ELSE name
CssIsHiddenName(name) == Len(name) > 2 /\ name[3] = 0
CssHiddenName(ctx, id, name) == <<45, 45, 0>> \o IntUnits(ctx.tree.id) \o <<0>> \o IntUnits(id) \o <<0>> \o name
CssWithNames(ctx, id, names) == IF names = {} THEN ctx ELSE [ctx EXCEPT !.names = [name \in names |-> CssHiddenName(ctx, id, name)] @@ @]
CssHiddenBlock(block, names) == IF names = <<>> THEN block ELSE [i \in DOMAIN block |-> IF block[i].name \in DOMAIN names THEN [block[i] EXCEPT !.name = names[@]] ELSE block[i]] \o <<>>
\* The names that the @private rules of a style rule define, whether their conditions hold or not.
CssPrivateNames(rules, isIn) ==
  UNION {LET rule == rules[i] IN
         CASE rule.k = "private" -> {rule.block[k].name : k \in DOMAIN rule.block} \cup CssPrivateNames(rule.rules, TRUE)
           [] rule.k = "property" -> IF isIn THEN Range(rule.names) ELSE {}
           [] rule.k = "nested" -> IF isIn THEN {rule.block[k].name : k \in DOMAIN rule.block} ELSE {}
           [] rule.k \in {"media", "supports", "container", "layer", "starting"} -> CssPrivateNames(rule.rules, isIn)
           [] OTHER -> {} : i \in DOMAIN rules}
CssPrivateRead(tokens, text, acc) ==
  LET one == CssDeclaration(tokens, text)
      found == IF one = Absent THEN Absent ELSE IF one.isImportant \/ ~WebIsCustomStyle(one.name) THEN Absent ELSE CssCustomValue(one.name, one.value, one.text)
  IN IF found = Absent THEN acc ELSE WebStyleAddEach(acc, found, FALSE)

\* What leads an @mixin rule's body: [name, params], whose parentheses may be left out where it has no parameters.
CssMixinHead(prelude) ==
  LET token == prelude[1]
      isCall == IF Len(prelude) = 1 THEN CssIsCall(token) ELSE FALSE
      isWord == IF Len(prelude) = 1 THEN token.t = "ident" /\ WebIsCustomStyle(token.v) ELSE FALSE
      params == IF isCall THEN CssParameters(token.args) ELSE <<>>
  IN IF (~isCall /\ ~isWord) \/ params = Absent THEN Absent ELSE [name |-> token.v, params |-> params]
\* What an @apply rule names, with the text of its arguments.
CssApplyHead(prelude, text) ==
  LET token == prelude[1]
      isCall == IF Len(prelude) = 1 THEN CssIsCall(token) ELSE FALSE
      isWord == IF Len(prelude) = 1 THEN token.t = "ident" /\ WebIsCustomStyle(token.v) ELSE FALSE
      args == IF isCall THEN CssArguments(token.args) ELSE <<>>
  IN IF isWord THEN [name |-> token.v, args |-> <<>>] ELSE IF ~isCall THEN Absent ELSE IF ~CssIsWellCall(token.args) \/ ~CssAreWellVars(token.args) THEN Absent
     ELSE [name |-> token.v, args |-> CssWritten(args, text)]
\* The texts of a call's arguments as they were written, or from the tokens of one that the sheet ends in.
CssWritten(args, text) ==
  LET from == CssName(text, CssSkipBlank(text, 1), <<>>).i + 1
      cuts == CssCuts(text, from, <<from - 1>>)
      Shown(i) ==
        LET units == CssUncommented(SubSeq(text, cuts[i] + 1, cuts[i + 1] - 1))
            probe == CssTokensOf(units \o <<125>>)
        IN IF units = <<>> THEN <<>> ELSE IF ~CssIsChar(probe, Len(probe), 125) THEN CssRawText(CssUnbraced(args[i]))
           ELSE IF units[1] = 123 THEN CssUncommented(SubSeq(units, 2, Len(units) - 1)) ELSE units
  IN [i \in DOMAIN args |-> Shown(i)] \o <<>>
\* The positions of the commas between arguments, and of what ends the last one.
CssCuts(text, i, acc) ==
  IF i > Len(text) THEN Append(acc, i) ELSE IF text[i] = 41 THEN Append(acc, i)
  ELSE CssCuts(text, CssToken(text, i).i, IF text[i] = 44 THEN Append(acc, i) ELSE acc)

\* The mixins that a tree's rules can name: its own, then those of the trees around it.
CssMixinOf(tables, name) ==
  LET found == {i \in DOMAIN tables : name \in DOMAIN tables[i]} IN IF found = {} THEN Absent ELSE tables[CHOOSE i \in found : \A j \in found : i <= j][name]
CssMixinTable(facts) == WebFold(LAMBDA acc, fact : (fact.name :> fact) @@ acc, <<>>, SelectSeq(facts, LAMBDA fact : fact.k = "mixin"))
\* Lays out the rules of a mixin in place of the rule that applies it, where order tells applications apart. The
\* element that the rule is for gets each parameter's value as a private property of its own.
CssLaidMixin(st, rule, ctx, order) ==
  LET next == [st EXCEPT !.order = order]
      mixin == CssMixinOf(ctx.mixins, rule.name)
      under == [CssWithNames(ctx, order, {mixin.params[i].name : i \in DOMAIN mixin.params}) EXCEPT !.base = mixin.base]
      Given(i) == [arg |-> IF i <= Len(rule.args) THEN rule.args[i] ELSE Absent, default |-> mixin.params[i].default, name |-> mixin.params[i].name, outer |-> ctx.names, inner |-> under.names, base |-> ctx.base, own |-> mixin.base]
      values == [i \in DOMAIN mixin.params |-> [param |-> Given(i)] @@ CssDeclared([name |-> under.names[mixin.params[i].name], value |-> <<>>], FALSE)] \o <<>>
      typed == SelectSeq(mixin.params, LAMBDA one : one.node # Empty)
      Fact(one) == CssRuleOf("property", [names |-> <<under.names[one.name]>>, syntax |-> one.text, node |-> one.node, inherits |-> TRUE, initial |-> Absent, within |-> ctx.layer, base |-> ctx.base])
      added == [next EXCEPT !.facts = @ \o [i \in DOMAIN typed |-> Fact(typed[i])], !.entries = IF values = <<>> THEN @ ELSE @ \o [i \in DOMAIN ctx.outer |-> CssEntry(ctx.outer[i], values, ctx, order)]]
      block == [isGiven |-> rule.k = "apply-with", rules |-> rule.rules, ctx |-> ctx]
      inner == [CssWithNames(under, order + 1, CssPrivateNames(mixin.rules, FALSE)) EXCEPT !.applied = @ \cup {<<mixin.name, mixin.at>>}, !.contents = block]
  IN CASE ctx.mixins = Absent -> [next EXCEPT !.isApplied = TRUE]
       [] ctx.outer = Absent \/ mixin = Absent -> next
       [] Len(rule.args) > Len(mixin.params) \/ <<mixin.name, mixin.at>> \in ctx.applied -> next
       [] OTHER -> CssLaidEach([added EXCEPT !.order = order + 1], mixin.rules, inner)
\* Lays out what the rule that applies a mixin passed it, or else what stands in for that.
CssLaidContents(st, rule, ctx, order) ==
  LET next == [st EXCEPT !.order = order]
      given == ctx.contents
      Own(rules, from) == CssWithNames(from, order, CssPrivateNames(rules, FALSE))
      passed == [given.ctx EXCEPT !.outer = ctx.outer, !.queries = ctx.queries, !.isStarting = ctx.isStarting, !.scopes = ctx.scopes, !.isScoped = ctx.isScoped]
  IN IF given = Absent THEN next ELSE IF given.isGiven THEN CssLaidEach(next, given.rules, Own(given.rules, passed)) ELSE CssLaidEach(next, rule.rules, Own(rule.rules, ctx))
\* The value of a parameter on the element that the mixin is applied to: the argument, or the default where that isn't
\* valid. An argument means what it does in the rule that applies the mixin.
CssParameterSettled(s, cx, target, one, seen) ==
  LET param == one.d.param
      known == CssRegistration(cx, one.d.name)
      Read(units, names) ==
        LET here == [CssAsker(cx, one) EXCEPT !.naming = param.name, !.hidden = names]
            got == CssSubstituted(s, here, target, CssKeyedEarly(param.name, CssTokensOf(units), 0, FALSE), seen)
            bare == CssTrim(got.ts)
            word == IF ~got.ok \/ Len(bare) # 1 THEN <<>> ELSE IF CssIsWide(bare[1]) THEN WebLower(bare[1].v) ELSE <<>>
            isWell == known = Absent \/ (IF known = Absent THEN TRUE ELSE CssAll(known.node, CssNoSpace(CssKeyed(param.name, got.ts))) # Absent)
        IN CASE ~got.ok -> got
             [] word = N("inherit") -> CssCustomOf(s, here, target, CssNamedIn(param.outer, param.name), seen)
             [] word # <<>> \/ ~isWell -> CssUnfit(Absent)
             [] OTHER -> got
      asked == IF param.arg = Absent THEN CssUnfit(Absent) ELSE Read(param.arg, param.outer)
      isAsked == asked.ok \/ asked.loop # Absent \/ param.default = Absent
  IN (IF isAsked THEN asked ELSE Read(param.default, param.inner)) @@ [word |-> <<>>, base |-> IF isAsked THEN param.base ELSE param.own]

\* The rules' objects (§6).
CssHasContents(rules) == \E i \in DOMAIN rules : rules[i].k \in {"contents", "contents-with"} \/ CssHasContents(rules[i].rules)
\* An argument as it's written, in braces where it has a comma or braces of its own (§6, "serialize a function argument").
CssArgumentText(text) ==
  LET ts == CssTokensOf(text) IN IF \E i \in DOMAIN ts : CssIsChar(ts, i, 44) \/ (ts[i].t = "block" /\ ts[i].v = 123) THEN N("{ ") \o text \o N(" }") ELSE text
CssApplyText(slots) == N("@apply ") \o CssIdentText(slots.name) \o (IF slots.args = <<>> THEN <<>> ELSE <<40>> \o SvgJoin([i \in DOMAIN slots.args |-> CssArgumentText(slots.args[i])], N(", ")) \o <<41>>)
\* What braces around the rules of texts look like on one line.
CssLined(head, texts) == LET shown == SelectSeq(texts, LAMBDA text : text # <<>>) IN head \o N(" {") \o ConcatMap(shown, LAMBDA text : <<32>> \o text) \o N(" }")
CSSMixinRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
CSSMixinRule_getParameters(s, this, a) == CssParameterList(s, O(s, this).slots.params)
CSSMixinRule_get_contents(s, this) == Ok(s, Bool(CssHasContents(CssTreesOf(s, O(s, this).slots.rules))))
CssArgumentList(s, this) == LET args == O(s, this).slots.args IN CreateArrayFromList(s, [i \in DOMAIN args |-> Str(args[i])] \o <<>>)
CSSApplyBlockRule_get_name(s, this) == Ok(s, Str(CssIdentText(O(s, this).slots.name)))
CSSApplyBlockRule_getArguments(s, this, a) == CssArgumentList(s, this)
CSSApplyStatementRule_get_name(s, this) == CSSApplyBlockRule_get_name(s, this)
CSSApplyStatementRule_getArguments(s, this, a) == CssArgumentList(s, this)
