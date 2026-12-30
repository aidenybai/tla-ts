\* Custom functions (CSS Mixins 1 §2 and §3). A call takes the place of its result, which is what the declarations of
\* the function's body give a hypothetical element that inherits from where the call is.
CssIsCall(token) == token.t = "function" /\ (IF token.t = "function" THEN WebIsCustomStyle(token.v) ELSE FALSE)
\* Whether the arguments of a call are well: ones that contain braces are in braces as a whole (CSS Values 5 §2.4).
CssIsWellCall(args) ==
  LET parts == CssSplit(args, 1, 1, <<>>)
      IsFree(ts) == (\E i \in DOMAIN ts : ts[i].t = "block" /\ ts[i].v = 123) => Len(ts) = 1
  IN ~CssIsBroken(args) /\ \A i \in DOMAIN parts : IsFree(CssTrim(parts[i])) /\ ~CssIsBroken(CssUnbraced(CssTrim(parts[i])))
\* The arguments of a call, whose last one doesn't count where it's empty.
CssArguments(args) ==
  LET parts == CssSplit(args, 1, 1, <<>>)
      isOpen == CssNoSpace(parts[Len(parts)]) = <<>>
      kept == IF parts = <<>> THEN <<>> ELSE IF isOpen THEN SubSeq(parts, 1, Len(parts) - 1) ELSE parts
  IN [i \in DOMAIN kept |-> CssTrim(kept[i])] \o <<>>

\* A type as [text, node]: one component of a syntax, or any syntax in type(). It's Absent where it's invalid.
CssTypeRead(ts) ==
  LET isWrapped == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN ts[1].t = "function" /\ WebLower(ts[1].v) = N("type") ELSE FALSE)
      inner == CssTrim(ts[1].args)
      isQuoted == Len(inner) = 1 /\ (IF Len(inner) = 1 THEN inner[1].t = "string" ELSE FALSE)
      text == IF ts = <<>> THEN <<42>> ELSE IF ~isWrapped THEN CssRawText(ts) ELSE IF isQuoted THEN inner[1].v ELSE CssRawText(inner)
      node == CssSyntaxOf(text)
  IN IF node = Absent \/ (ts # <<>> /\ ~isWrapped /\ (text = <<42>> \/ 124 \in Range(text))) THEN Absent ELSE [text |-> text, node |-> node]
\* A parameter as [name, text, node, default], whose default is Absent where it has none.
CssParameter(given) ==
  LET ts == CssTrim(given)
      colons == {i \in DOMAIN ts : CssIsChar(ts, i, 58)}
      colon == IF colons = {} THEN Len(ts) + 1 ELSE CHOOSE i \in colons : \A j \in colons : i <= j
      type == CssTypeRead(CssTrim(SubSeq(ts, 2, colon - 1)))
      value == CssTrim(SubSeq(ts, colon + 1, Len(ts)))
      isWide == Len(value) = 1 /\ (IF Len(value) = 1 THEN CssIsWide(value[1]) ELSE FALSE)
      isWell == ~CssIsBroken(value) /\ CssAreWellVars(value) /\ (isWide \/ CssHasSubstitution(value) \/ type.node = Empty \/ CssAll(type.node, CssNoSpace(CssKeyed(ts[1].v, value))) # Absent)
  IN IF ~CssIsType(ts, 1, "ident") THEN Absent ELSE IF ~WebIsCustomStyle(ts[1].v) \/ type = Absent THEN Absent ELSE IF colons # {} /\ ~isWell THEN Absent
     ELSE [name |-> ts[1].v, text |-> type.text, node |-> type.node, default |-> IF colons = {} THEN Absent ELSE CssRawText(value)]
\* The parameters in parentheses, or Absent where one is invalid or two have the same name.
CssParameters(args) ==
  LET parts == IF CssNoSpace(args) = <<>> THEN <<>> ELSE CssArguments(args)
      list == [i \in DOMAIN parts |-> CssParameter(parts[i])] \o <<>>
  IN IF (parts = <<>> /\ CssNoSpace(args) # <<>>) \/ (\E i \in DOMAIN list : list[i] = Absent) THEN Absent ELSE IF Cardinality({list[i].name : i \in DOMAIN list}) # Len(list) THEN Absent ELSE list
\* What leads an @function rule's body: [name, params, returns].
CssFunctionHead(prelude) ==
  LET params == CssParameters(prelude[1].args)
      rest == CssTrim(Tail(prelude))
      type == CssTrim(Tail(rest))
      returns == IF rest = <<>> THEN CssTypeRead(<<>>) ELSE IF CssIsWord(rest, 1, N("returns")) /\ type # <<>> THEN CssTypeRead(type) ELSE Absent
  IN IF prelude = <<>> THEN Absent ELSE IF ~CssIsCall(prelude[1]) THEN Absent ELSE IF params = Absent \/ returns = Absent THEN Absent ELSE [name |-> prelude[1].v, params |-> params, returns |-> returns]
\* The declarations of a function's body: local variables and the result, none of them important.
CssLocalValue(name, tokens, text) ==
  LET known == IF WebIsCustomStyle(name) THEN name ELSE WebLower(name) IN
  IF WebIsCustomStyle(known) \/ known = N("result") THEN CssCustomValue(known, tokens, text) ELSE Absent
CssLocalRead(tokens, text, acc) ==
  LET one == CssDeclaration(tokens, text)
      found == IF one = Absent THEN Absent ELSE IF one.isImportant THEN Absent ELSE CssLocalValue(one.name, one.value, one.text)
  IN IF found = Absent THEN acc ELSE WebStyleAddEach(acc, found, FALSE)
CssLocalBlock(units) == LET in == CssPrepared(units) IN CssLocalsFrom(in, 1, <<>>)
CssLocalsFrom(in, i, acc) == LET semi == CssScan(in, i, Len(in), {59}) IN IF i > Len(in) THEN acc ELSE CssLocalsFrom(in, semi + 1, CssLocalRead(CssPieces(in, i, semi - 1), SubSeq(in, i, semi - 1), acc))

\* The function that a name means where a call is, as [fact, tree]: the last one in the nearest tree that has one.
CssFunctionOf(s, cx, target, name) ==
  LET start == IF cx.env # Absent THEN cx.env.tree ELSE IF cx.tree = Absent THEN target.node ELSE cx.tree
      Found(tree) == IF tree \notin DOMAIN cx.laid THEN <<>> ELSE SelectSeq(IF tree = cx.doc THEN cx.facts ELSE CssFactsOf(cx.laid[tree]), LAMBDA fact : fact.k = "function" /\ fact.name = name)
      trees == SelectSeq(MotionTrees(s, start), LAMBDA tree : Found(tree) # <<>>)
      rules == Found(trees[1])
  IN IF trees = <<>> THEN Absent ELSE [fact |-> rules[Len(rules)], tree |-> trees[1]]
\* The value of each name that a body declares where its conditions hold.
CssBodyOf(s, cx, target, rules, acc) ==
  LET node == IF target.pseudo = <<>> THEN WebFlatParent(s, target.node) ELSE target.node
      Holds(rule) == CASE rule.k = "media" -> CssMediaMetIn(rule.queries, cx.view) [] rule.k = "supports" -> CssIsMet(rule, cx.view) [] OTHER -> CssContained(s, cx, <<rule>>, node)
      Step(done, rule) == IF rule.k = "locals" THEN WebFold(LAMBDA into, d : (d.name :> d.value) @@ into, done, rule.block) ELSE IF Holds(rule) THEN CssBodyOf(s, cx, target, rule.rules, done) ELSE done
  IN WebFold(Step, acc, rules)
\* What cx.env holds of a call: its function, and the values of names in the first phase, where they're the parameters'
\* arguments and defaults, or in the second one, where they're the declarations of the body.
CssCallValue(s, cx, target, token, seen) ==
  LET found == CssFunctionOf(s, cx, target, token.v)
      fn == found.fact
      key == <<-1, found.tree.id, fn.at>>
      args == CssArguments(token.args)
      given == [i \in DOMAIN args |-> CssSubstituted(s, cx, target, CssUnbraced(args[i]), seen)] \o <<>>
      loops == {given[i].loop : i \in DOMAIN given} \ {Absent}
      within == seen \cup {key}
      isTop == cx.env = Absent
      Arguments(acc, i) == (fn.params[i].name :> [given |-> IF i <= Len(given) THEN given[i] ELSE CssUnfit(Absent), default |-> fn.params[i].default]) @@ acc
      outer == [phase |-> 1, key |-> key, name |-> fn.name, tree |-> found.tree, up |-> cx.env, naming |-> cx.naming, asking |-> IF isTop THEN cx.naming ELSE cx.env.now, now |-> Absent, first |-> Absent,
                root |-> IF ~isTop THEN cx.env.root ELSE IF cx.naming \in CssFontAffecting \cup {N("line-height")} THEN cx.naming ELSE <<>>,
                path |-> (IF isTop THEN cx.naming ELSE cx.env.path) \o <<47>> \o fn.name \o <<47>> \o IntUnits(IF "call" \in DOMAIN token THEN token.call ELSE 1),
                nodes |-> WebFold(LAMBDA acc, one : (one.name :> one.node) @@ acc, <<>>, fn.params), values |-> WebFold(Arguments, <<>>, [i \in DOMAIN fn.params |-> i])]
      body == CssBodyOf(s, [cx EXCEPT !.env = Absent, !.hidden = <<>>], target, fn.rules, <<>>)
      inner == [outer EXCEPT !.phase = 2, !.first = outer, !.values = body]
      At(env) == [cx EXCEPT !.env = env, !.hidden = <<>>]
      result == CssLocalSettled(s, At([inner EXCEPT !.now = N("result")]), target, fn.returns.node, body[N("result")], within)
      answer == IF N("result") \in DOMAIN body THEN result ELSE CssUnfit(Absent)
      \* Every local variable has a value, and so may close a cycle, whether the result depends on it or not.
      met == {CssLocalOf(s, At(outer), target, name, within).loop : name \in DOMAIN outer.values} \cup {CssLocalOf(s, At(inner), target, name, within).loop : name \in DOMAIN body \ {N("result")}} \cup {answer.loop}
      others == met \ {Absent, key}
  IN CASE found = Absent -> CssUnfit(Absent)
       [] loops # {} -> CssUnfit(CHOOSE one \in loops : TRUE)
       [] key \in seen -> CssUnfit(key)
       [] Len(given) > Len(fn.params) -> CssUnfit(Absent)
       [] others # {} -> CssUnfit(CHOOSE one \in others : TRUE)
       [] key \in met -> CssUnfit(Absent)
       [] OTHER -> answer
\* The value of a declaration in a function's body with what it substitutes.
CssLocalSettled(s, cx, target, node, units, seen) ==
  LET here == [cx EXCEPT !.naming = cx.env.name \o <<45>> \o cx.env.now] IN
  CssLocalTyped(s, here, target, node, CssSubstituted(s, here, target, CssKeyedEarly(here.naming, CssTokensOf(units), 0, FALSE), seen), seen)
\* A substituted value by the type of its name, where the keywords that count everywhere mean other things than on an
\* element (§3, "resolve function styles"). The result keeps them.
CssLocalTyped(s, cx, target, node, got, seen) ==
  LET name == cx.env.now
      mark == Append(cx.env.key, cx.env.phase) \o name
      bare == CssTrim(got.ts)
      word == IF ~got.ok \/ Len(bare) # 1 THEN <<>> ELSE IF CssIsWide(bare[1]) THEN WebLower(bare[1].v) ELSE <<>>
      As(ts) == CssTyped(s, cx, target, node, IF node = Empty THEN ts ELSE CssKeyed(cx.naming, ts), Absent)
      above == CssAbove(s, cx, target, name, seen)
      sizes == IF node = Empty \/ cx.env.root # <<>> THEN {} ELSE CssOwnSizes(CssTokenUnits(got.ts), target = CssRootOf(cx, s)) \cap seen
      value == CASE ~got.ok -> CssUnfit(IF got.loop = mark THEN Absent ELSE got.loop)
                 [] name = N("result") /\ word # <<>> /\ node = Empty -> CssFine(bare)
                 [] name = N("result") /\ word # <<>> -> CssUnfit(Absent)
                 [] word = N("initial") -> CssLocalFirst(s, cx, target, name, seen)
                 [] word = N("inherit") -> IF above.ok THEN As(above.ts) ELSE above
                 [] word # <<>> -> CssUnfit(Absent)
                 [] sizes # {} -> CssUnfit(CHOOSE size \in sizes : TRUE)
                 [] OTHER -> As(got.ts)
      shown == IF CssAreAnimated(got.ts) THEN CssAnimated(value) ELSE value
  IN IF CssIsMarkedValue(got) THEN CssTainted(shown) ELSE shown
CssIsMarkedValue(got) == "isTainted" \in DOMAIN got \/ CssAreTainted(got.ts)
\* A parameter's initial value in the body, which is what the call gave it.
CssLocalFirst(s, cx, target, name, seen) == IF cx.env.phase = 2 /\ name \in DOMAIN cx.env.nodes THEN CssLocalOf(s, [cx EXCEPT !.env = cx.env.first], target, name, seen) ELSE CssUnfit(Absent)
\* The value of a name where the call is, but for the name that the call is in the value of.
CssAbove(s, cx, target, name, seen) ==
  IF cx.env.asking = name THEN CssUnfit(Absent) ELSE CssCustomOf(s, [cx EXCEPT !.env = cx.env.up, !.naming = cx.env.naming], target, name, seen)
CssIsLocal(env, name) == name \in DOMAIN env.nodes \/ name \in DOMAIN env.values
\* A custom property's value within a function as [ok, ts, loop].
CssLocalOf(s, cx, target, name, seen) ==
  LET env == cx.env
      mark == Append(env.key, env.phase) \o name
      node == IF name \in DOMAIN env.nodes THEN env.nodes[name] ELSE Empty
      under == seen \cup {mark}
      here == [cx EXCEPT !.env = [env EXCEPT !.now = name]]
      one == env.values[name]
      asked == CssLocalTyped(s, [here EXCEPT !.naming = env.name \o <<45>> \o name], target, node, one.given, under)
      default == CssLocalSettled(s, here, target, node, one.default, under)
      chosen == IF asked.ok \/ asked.loop # Absent \/ one.default = Absent THEN asked ELSE IF CssIsMarkedValue(asked) THEN CssTainted(default) ELSE default
  IN IF ~CssIsLocal(env, name) THEN CssAbove(s, cx, target, name, seen) ELSE IF mark \in seen THEN CssUnfit(mark)
     ELSE IF env.phase = 1 THEN chosen ELSE IF name \in DOMAIN env.values THEN CssLocalSettled(s, here, target, node, one, under) ELSE CssLocalFirst(s, cx, target, name, under)
\* A name's registration where a value is, which a function's parameters and local variables have of their own.
CssRegisteredAt(cx, name) ==
  IF cx.env = Absent THEN CssRegistration(cx, name) ELSE IF ~CssIsLocal(cx.env, name) THEN CssRegisteredAt([cx EXCEPT !.env = cx.env.up], name)
  ELSE IF name \notin DOMAIN cx.env.nodes THEN Absent ELSE IF cx.env.nodes[name] = Empty THEN Absent
  ELSE [syntax |-> <<42>>, node |-> cx.env.nodes[name], inherits |-> TRUE, initial |-> Absent, base |-> Absent]

\* The rules' objects (§6).
\* What a param() says (CSS Linked Parameters 1 §2.1) as [name, type, value], or Absent for one that isn't valid. Its value is Absent without a colon.
CssParamRead(args) ==
  LET ts == CssTrim(args)
      colons == {i \in DOMAIN ts : CssIsChar(ts, i, 58)}
      colon == IF colons = {} THEN Len(ts) + 1 ELSE CHOOSE i \in colons : \A j \in colons : i <= j
      head == CssTrim(SubSeq(ts, 1, colon - 1))
      name == head[1].v
      isOwn == Len(name) > 1 /\ (IF Len(name) > 1 THEN name[1] = 45 /\ name[2] = 45 ELSE FALSE)
      type == CssTypeRead(CssTrim(Tail(head)))
      value == CssTrim(SubSeq(ts, colon + 1, Len(ts)))
  IN IF ~CssIsType(head, 1, "ident") THEN Absent ELSE IF ~isOwn /\ (Len(head) > 1 \/ WebLower(name) \notin {N("color"), N("accent-color")}) THEN Absent
     ELSE IF type = Absent \/ CssIsBroken(value) THEN Absent ELSE [name |-> IF isOwn THEN name ELSE WebLower(name), type |-> type, value |-> IF colons = {} THEN Absent ELSE value]
CssParamText(one) == CssIdentText(one.name) \o (IF one.type.node = Empty THEN <<>> ELSE <<32>> \o CssTypeText(one.type)) \o (IF one.value = Absent THEN <<>> ELSE N(": ") \o CssRawText(one.value))
CssTypeText(type) == IF Len(WebSplitOn(type.text, 124)) = 1 THEN type.text ELSE N("type(") \o type.text \o <<41>>
CssParameterText(one) == CssIdentText(one.name) \o (IF one.node = Empty THEN <<>> ELSE <<32>> \o CssTypeText(one)) \o (IF one.default = Absent THEN <<>> ELSE N(": ") \o one.default)
CssParametersText(params) == <<40>> \o SvgJoin([i \in DOMAIN params |-> CssParameterText(params[i])], N(", ")) \o <<41>>
CssParameterList(s, params) ==
  LET Of(one) == <<<<SV("name"), Str(one.name)>>, <<SV("type"), Str(one.text)>>>> \o (IF one.default = Absent THEN <<>> ELSE <<<<SV("defaultValue"), Str(one.default)>>>>)
      made == WebFold(LAMBDA acc, one : LET record == WebRecord(acc.s, Of(one)) IN [s |-> record.s, list |-> Append(acc.list, record.v)], [s |-> s, list |-> <<>>], params)
  IN CreateArrayFromList(made.s, made.list)
CSSFunctionRule_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSFunctionRule_getParameters(s, this, a) == CssParameterList(s, O(s, this).slots.params)
CSSFunctionRule_get_returnType(s, this) == Ok(s, Str(O(s, this).slots.returns.text))
CSSFunctionDeclarations_get_style(s, this) == CssRuleStyle(s, this, "CSSFunctionDescriptors")
CSSFunctionDescriptors_get_result(s, this) == WebStyleGet(s, this, N("result"))
CSSFunctionDescriptors_set_result(s, this, v) == WebStyleSet(s, this, N("result"), v)
