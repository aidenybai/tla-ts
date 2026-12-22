\* The cascade (CSS Cascade 5 and 6). Rules become entries, one for each selector: [parts, pseudo, element, spec,
\* block, layer, scopes, queries, order], where element is the pseudo-element that ends the selector.
CssEmptyLaid == [entries |-> <<>>, layers |-> <<>>, order |-> 0, facts |-> <<>>]
CssOuterContext == [outer |-> Absent, layer |-> <<>>, scopes |-> <<>>, queries |-> <<>>, isScoped |-> FALSE, view |-> CssViewport]
CssTreeOf(s, v) ==
  LET slots == O(s, v).slots
      inner == O(s, slots.imported).slots
  IN IF slots.k # "import" THEN IF slots.rules = <<>> THEN slots ELSE [slots EXCEPT !.rules = CssTreesOf(s, slots.rules)]
     ELSE IF slots.imported = Null THEN slots ELSE [slots EXCEPT !.rules = CssTreesOf(s, inner.rules)] @@ [queries |-> inner.queries]
CssTreesOf(s, rules) == [i \in DOMAIN rules |-> CssTreeOf(s, rules[i])]
CssRegister(layers, path) ==
  WebFold(LAMBDA acc, i : LET part == SubSeq(path, 1, i) IN IF part \in Range(acc) THEN acc ELSE Append(acc, part), layers, [i \in DOMAIN path |-> i])
CssEntry(parts, block, ctx, order) ==
  LET last == parts[Len(parts)]
      marks == SelectSeq(last.simple, LAMBDA x : x.k = "element")
      bare == [parts EXCEPT ![Len(parts)].simple = SelectSeq(@, LAMBDA x : x.k # "element")]
  IN [parts |-> IF marks = <<>> THEN parts ELSE bare, pseudo |-> ConcatMap(marks, CssSimpleText), element |-> IF marks = <<>> THEN Absent ELSE marks[1], spec |-> CssSpecificity(parts), block |-> block,
      layer |-> ctx.layer, scopes |-> ctx.scopes, queries |-> ctx.queries, order |-> order]
\* Puts what a combinator leads after the scope, for a selector in an @scope.
CssLed(list) == [i \in DOMAIN list |-> IF list[i][1].comb = 32 THEN list[i] ELSE <<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>> \o list[i]]
CssLaidEach(st, rules, ctx) == WebFold(LAMBDA acc, rule : CssLaid(acc, rule, ctx), st, rules)
CssLaid(st, rule, ctx) ==
  LET outer == ctx.outer
      list == IF rule.k = "nested" THEN outer ELSE IF outer = Absent THEN CssLed(rule.selector) ELSE CssNested(rule.selector, outer, TRUE)
      order == st.order + 1
      added == [st EXCEPT !.order = order, !.entries = IF rule.block = <<>> THEN @ ELSE @ \o [i \in DOMAIN list |-> CssEntry(list[i], rule.block, ctx, order)]]
      path == ctx.layer \o (IF rule.name = <<>> THEN <<<<-1, st.order>>>> ELSE rule.name)
      named == CssRegister(st.layers, path)
      \* An import's layer, which has no name where it's empty.
      under == IF rule.layer = Absent THEN ctx.layer ELSE ctx.layer \o (IF rule.layer = <<>> THEN <<<<-1, st.order>>>> ELSE rule.layer)
      next == [st EXCEPT !.order = order]
      scoped == [ctx EXCEPT !.scopes = Append(@, [from |-> IF outer = Absent THEN rule.from ELSE CssNested(rule.from, outer, FALSE), to |-> rule.to]), !.isScoped = TRUE, !.outer = Absent]
      Fact == [next EXCEPT !.facts = Append(@, rule)]
  IN CASE rule.k = "style" -> CssLaidEach(added, rule.rules, [ctx EXCEPT !.outer = list])
       [] rule.k = "nested" -> IF outer # Absent THEN added ELSE IF ~ctx.isScoped THEN st ELSE [next EXCEPT !.entries = Append(@, CssEntry(<<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>>, rule.block, ctx, order))]
       [] rule.k = "media" -> IF CssMediaMetIn(rule.queries, ctx.view) THEN CssLaidEach(next, rule.rules, ctx) ELSE next
       [] rule.k = "supports" -> IF rule.isMet THEN CssLaidEach(next, rule.rules, ctx) ELSE next
       [] rule.k = "container" -> CssLaidEach(next, rule.rules, [ctx EXCEPT !.queries = Append(@, rule)])
       [] rule.k = "layer" -> CssLaidEach([next EXCEPT !.layers = named], rule.rules, [ctx EXCEPT !.layer = path])
       [] rule.k = "layers" -> [next EXCEPT !.layers = WebFold(LAMBDA acc, name : CssRegister(acc, ctx.layer \o name), @, rule.names)]
       [] rule.k = "scope" -> CssLaidEach(next, rule.rules, scoped)
       [] rule.k = "import" -> IF ~rule.isMet \/ ~CssMediaMetIn(rule.queries, ctx.view) THEN next
            ELSE CssLaidEach([next EXCEPT !.layers = CssRegister(@, under)], rule.rules, [ctx EXCEPT !.layer = under])
       [] rule.k \in {"property", "keyframes", "font-face", "counter-style", "position-try"} -> Fact
       [] OTHER -> next
\* The entries of the default style sheets by the type of the element, with the ones that name none under <<>>.
CssTypeIn(entry) ==
  LET simple == entry.parts[Len(entry.parts)].simple
      named == SelectSeq(simple, LAMBDA x : x.k = "type" /\ x.name # Absent)
  IN IF named = <<>> THEN <<>> ELSE named[1].lower
CssIndexed(units) ==
  LET entries == CssLaidEach(CssEmptyLaid, CssRulesOf(units), CssOuterContext).entries
      types == [i \in DOMAIN entries |-> CssTypeIn(entries[i])]
  IN [type \in Range(types) \cup {<<>>} |-> ConcatMap([i \in DOMAIN entries |-> i], LAMBDA i : IF types[i] = type THEN <<entries[i]>> ELSE <<>>)]
CssHtmlEntries == CssIndexed(CssHtmlSheet)
CssQuirksEntries == CssIndexed(CssQuirksSheet)
CssHintEntries == CssIndexed(CssHintSheet)
CssSvgEntries == CssIndexed(CssSvgSheet)
CssForType(table, type) == (IF type \in DOMAIN table THEN table[type] ELSE <<>>) \o table[<<>>]

\* What a query about styles needs: the entries of each tree that rules may come from, by its root.
CssRootsOf(s, node, acc) ==
  IF node = Null THEN acc ELSE
  LET shadow == IF WebIs(s, node, "Element") THEN WebShadowOf(s, node) ELSE Null
      here == acc \cup {WebRoot(s, node)} \cup (IF shadow = Null THEN {} ELSE {shadow})
  IN CssRootsOf(s, WebFlatParent(s, node), here)
CssLaidRoot(s, root, view) ==
  LET sheets == SelectSeq(CssSheets(s, root).v \o CssAdopted(s, root), LAMBDA sheet : ~O(s, sheet).slots.isDisabled /\ CssMediaMetIn(O(s, sheet).slots.queries, view)
                                                                                      /\ CssIsPreferred(s, root, sheet))
  IN WebFold(LAMBDA acc, sheet : CssLaidEach(acc, CssTreesOf(s, O(s, sheet).slots.rules), [CssOuterContext EXCEPT !.view = view]), CssEmptyLaid, sheets)
\* An alternative sheet counts only where nothing prefers another set (CSSOM §6.2.2).
CssIsPreferred(s, root, sheet) ==
  LET slots == O(s, sheet).slots
      titles == SelectSeq([i \in DOMAIN CssOwners(s, root) |-> WebAttrOr(s, CssOwners(s, root)[i], N("title"), <<>>)], LAMBDA title : title # <<>>)
  IN slots.owner = Null \/ slots.title = Null \/ slots.title.value = titles[1]
CssReady(s, node) ==
  LET roots == CssRootsOf(s, node, {})
      made == WebFold(LAMBDA acc, root : CssSheets(acc, root).s, s, SetToSeqFrom(roots, <<>>))
      doc == O(made, node).slots.doc
      view == CssViewOf(made, doc)
      laid == [root \in roots |-> CssLaidRoot(made, root, view)]
      main == IF doc \in roots THEN laid[doc].facts ELSE <<>>
  IN [s |-> made, cx |-> [laid |-> laid, view |-> view, doc |-> doc, facts |-> main, registered |-> WebSlotOr(made, doc, "registered", <<>>)]]
\* The viewport of a document: a frame's is its element's box.
CssViewOf(s, doc) ==
  LET container == IF WebIsActive(s, doc) THEN WebPageAt(s, WebPageOf(s, doc)).container ELSE Null
      Side(name, default) ==
        LET text == WebStyleFind(CssInlineOf(s, container), name)
            given == IF text = Absent THEN Absent ELSE CssPixels(text.value)
            n == WebParseInteger(WebAttrOr(s, container, name, <<>>))
        IN IF given # Absent THEN given ELSE IF n # Absent /\ n.k = "int" THEN NumFromInt(n.i) ELSE NumFromInt(default)
  IN IF container = Null THEN CssViewport ELSE <<Side(N("width"), 300), Side(N("height"), 150)>>
CssPixels(text) == LET ts == CssTokensOf(text) IN IF Len(ts) = 1 /\ ts[1].t = "dimension" /\ WebLower(ts[1].v) = N("px") THEN StrToNum(ts[1].raw) ELSE Absent
CssInlineOf(s, node) == LET text == WebAttrOrAbsent(s, node, N("style")) IN IF text = Absent THEN <<>> ELSE WebStyleBlock(text)

\* The declarations that apply to a target, which is [node, pseudo]. Each match is [origin, depth, inline, layer,
\* spec, near, order, block], whose origin is 0 for the host's sheets, 1 for a hint and 2 for the page's.
CssNamesHost(simple) == \E i \in DOMAIN simple : (simple[i].k = "pseudo" /\ simple[i].name \in {"host", "host()", "host-context()"}) \/ (simple[i].k \in {"is", "not", "has"} /\ \E j \in DOMAIN simple[i].list : CssNamesHost(simple[i].list[j][Len(simple[i].list[j])].simple))
CssDepth(s, node) == LET root == WebRoot(s, node) IN IF WebIsShadowRoot(s, root) THEN 1 + CssDepth(s, O(s, root).slots.host) ELSE 0
CssAncestors(s, node) == IF node = Null THEN <<>> ELSE <<node>> \o CssAncestors(s, O(s, node).slots.parent)
CssSpan(s, node, above, count) == IF node = above THEN count ELSE IF node = Null THEN 0 ELSE CssSpan(s, O(s, node).slots.parent, above, count + 1)
\* How many steps above a node its nearest scope is, or Absent where it's in none of the scopes.
CssScopeNear(s, entry, node, root) ==
  LET scope == entry.scopes[Len(entry.scopes)]
      ancestors == CssAncestors(s, node)
      IsScope(x) == WebIs(s, x, "Element") /\ CssMatches(s, scope.from, x, root)
      IsLimit(x, top) == scope.to # <<>> /\ CssMatches(s, CssLed(scope.to), x, top)
      IsBelow(x, top) == top \in Range(CssAncestors(s, x))
      IsWithin(top) == \A x \in Range(ancestors) : CssSpan(s, x, top, 0) >= 0 /\ (IsBelow(x, top) => ~IsLimit(x, top))
      tops == SelectSeq(ancestors, LAMBDA x : (IF scope.from = <<>> THEN x = root ELSE IsScope(x)) /\ IsWithin(x) /\ CssMatchesFrom(s, entry.parts, Len(entry.parts), node, x))
  IN IF tops = <<>> THEN Absent ELSE [near |-> CssSpan(s, node, tops[1], 0), top |-> tops[1]]
CssApplies(s, entries, node, pseudo, base) ==
  LET root == WebRoot(s, node)
      top == IF WebIs(s, root, "Document") THEN WebDocumentElement(s, root) ELSE root
      Each(entry) ==
        LET near == IF entry.scopes = <<>> THEN Absent ELSE CssScopeNear(s, entry, node, root)
            isMatch == entry.pseudo = pseudo /\ (IF entry.scopes = <<>> THEN CssMatchesFrom(s, entry.parts, Len(entry.parts), node, top) ELSE near # Absent)
        IN IF ~isMatch THEN <<>> ELSE IF entry.queries # <<>> /\ ~CssContained(s, entry.queries, node) THEN <<>>
           ELSE <<base @@ [spec |-> entry.spec, near |-> IF near = Absent THEN -100000 ELSE 0 - near.near, order |-> entry.order, block |-> entry.block, layer |-> entry.layer, inline |-> 0]>>
  IN ConcatMap(entries, Each)
CssContained(s, queries, node) == \A i \in DOMAIN queries : CssContainerMet(s, queries[i], WebFlatParent(s, node))
CssBase(origin, depth, laid) == [origin |-> origin, depth |-> depth, layers |-> laid.layers]
CssMatchesOf(s, cx, target) ==
  LET node == target.node
      slots == O(s, node).slots
      depth == CssDepth(s, node)
      root == WebRoot(s, node)
      own == cx.laid[root]
      shadow == WebShadowOf(s, node)
      slot == WebLink(s, node, "assigned")
      isHtml == slots.ns = WebHtmlNamespace
      tables == IF isHtml THEN <<CssHtmlEntries>> \o (IF WebMode(s, slots.doc) = "quirks" THEN <<CssQuirksEntries>> ELSE <<>>) ELSE IF slots.ns = WebSvgNamespace THEN <<CssSvgEntries>> ELSE <<>>
      none == CssEmptyLaid
      hosted == SelectSeq(cx.laid[shadow].entries, LAMBDA entry : CssNamesHost(entry.parts[Len(entry.parts)].simple))
      hints == IF target.pseudo # <<>> THEN <<>> ELSE CssHints(s, node)
      inline == IF target.pseudo # <<>> THEN <<>> ELSE CssInlineOf(s, node)
      whole == [spec |-> <<0, 0, 0>>, near |-> 0, order |-> 0, layer |-> <<>>]
  IN ConcatMap(tables, LAMBDA table : CssApplies(s, CssForType(table, slots.local), node, target.pseudo, CssBase(0, 0, none)))
     \o (IF isHtml THEN CssApplies(s, CssForType(CssHintEntries, slots.local), node, target.pseudo, CssBase(1, 0, none)) ELSE <<>>)
     \o (IF hints = <<>> THEN <<>> ELSE <<CssBase(1, 0, none) @@ [block |-> hints, inline |-> 0] @@ whole>>)
     \o CssApplies(s, own.entries, node, target.pseudo, CssBase(2, depth, own))
     \o (IF shadow = Null \/ shadow \notin DOMAIN cx.laid THEN <<>> ELSE CssApplies(s, hosted, shadow, target.pseudo, CssBase(2, depth + 1, cx.laid[shadow])))
     \o (IF slot = Null THEN <<>> ELSE CssSlottedOf(s, cx, target, slot))
     \o (IF WebIsShadowRoot(s, root) THEN CssPartsOf(s, cx, target, O(s, root).slots.host, <<N("part")>>) ELSE <<>>)
     \o (IF inline = <<>> THEN <<>> ELSE <<CssBase(2, depth, none) @@ [block |-> inline, inline |-> 1] @@ whole>>)
CssSlottedOf(s, cx, target, slot) ==
  LET root == WebRoot(s, slot)
      entries == IF root \in DOMAIN cx.laid THEN SelectSeq(cx.laid[root].entries, LAMBDA entry : IF entry.element = Absent THEN FALSE ELSE entry.element.name = N("slotted") /\ entry.pseudo = CssSimpleText(entry.element) \o target.pseudo) ELSE <<>>
      fitting == SelectSeq(entries, LAMBDA entry : CssMatchesFrom(s, <<[comb |-> 32, simple |-> entry.element.host]>>, 1, target.node, target.node))
      outer == WebLink(s, slot, "assigned")
  IN CssApplies(s, [i \in DOMAIN fitting |-> [fitting[i] EXCEPT !.pseudo = <<>>]], slot, <<>>, CssBase(2, CssDepth(s, slot), cx.laid[root]))
     \o (IF outer = Null THEN <<>> ELSE CssSlottedOf(s, cx, target, outer))
CssPartsOf(s, cx, target, host, kind) ==
  LET root == WebRoot(s, host)
      names == Range(WebSplit(WebAttrOr(s, target.node, N("part"), <<>>), 1, 1, <<>>))
      Fits(entry) ==
        LET words == CssNoSpace(entry.element.args) IN
        entry.element.name = N("part") /\ entry.pseudo = CssSimpleText(entry.element) \o target.pseudo /\ \A i \in DOMAIN words : words[i].t = "ident" /\ words[i].v \in names
      fitting == IF names = {} \/ root \notin DOMAIN cx.laid THEN <<>> ELSE SelectSeq(cx.laid[root].entries, LAMBDA entry : IF entry.element = Absent THEN FALSE ELSE Fits(entry))
  IN CssApplies(s, [i \in DOMAIN fitting |-> [fitting[i] EXCEPT !.pseudo = <<>>]], host, <<>>, CssBase(2, CssDepth(s, host), cx.laid[root]))
\* Sorts by importance, tree, style attribute, layer, specificity, scope and order (CSS Cascade 6 §2.1).
CssKeyOf(match, isImportant) ==
  LET Flip(k) == IF isImportant THEN 0 - k ELSE k
      At(i) == CHOOSE k \in DOMAIN match.layers : match.layers[k] = SubSeq(match.layer, 1, i)
      rank == IF match.origin = 0 THEN IF isImportant THEN 6 ELSE 0 ELSE IF isImportant THEN 4 ELSE match.origin
  IN <<rank, Flip(0 - match.depth), match.inline>> \o [i \in DOMAIN match.layer |-> Flip(At(i))] \o <<Flip(1000000)>> \o match.spec \o <<match.near, match.order>>
\* The declarations of any of the names, the winner first.
CssCandidates(matches, names) ==
  LET found == ConcatMap(matches, LAMBDA match : [one \in DOMAIN SelectSeq(match.block, LAMBDA d : d.name \in names) |->
                 LET d == SelectSeq(match.block, LAMBDA d : d.name \in names)[one] IN [d |-> d, key |-> CssKeyOf(match, d.important) \o <<one>>, origin |-> IF match.origin = 0 THEN 0 ELSE 2, layer |-> <<match.origin, match.depth, match.inline, match.layer>>]])
      Insert(acc, one) ==
        LET after == {i \in DOMAIN acc : LexLess(acc[i].key, one.key)}
            at == IF after = {} THEN Len(acc) + 1 ELSE CHOOSE i \in after : \A j \in after : i <= j
        IN SubSeq(acc, 1, at - 1) \o <<one>> \o SubSeq(acc, at, Len(acc))
  IN WebFold(Insert, <<>>, found)

\* A logical property's physical one in a writing mode (CSS Logical §4).
CssSides(mode, direction) ==
  LET isTall == mode \in {N("vertical-rl"), N("vertical-lr"), N("sideways-rl"), N("sideways-lr")}
      isRight == direction = N("rtl")
      starts == IF mode = N("sideways-lr") THEN IF isRight THEN <<N("top"), N("bottom")>> ELSE <<N("bottom"), N("top")>> ELSE IF isTall THEN IF isRight THEN <<N("bottom"), N("top")>> ELSE <<N("top"), N("bottom")>>
                ELSE IF isRight THEN <<N("right"), N("left")>> ELSE <<N("left"), N("right")>>
      blocks == IF ~isTall THEN <<N("top"), N("bottom")>> ELSE IF mode \in {N("vertical-rl"), N("sideways-rl")} THEN <<N("right"), N("left")>> ELSE <<N("left"), N("right")>>
  IN [isTall |-> isTall, block |-> blocks, inline |-> starts]
CssPhysical(name, sides) ==
  LET words == WebSplitOn(name, 45)
      Side(axis, end) == (IF axis = N("block") THEN sides.block ELSE sides.inline)[IF end = N("start") THEN 1 ELSE 2]
      Joined(list) == SvgJoin(list, <<45>>)
      isEnd(word) == word \in {N("start"), N("end")}
      isAxis(word) == word \in {N("block"), N("inline")}
      at == CHOOSE i \in DOMAIN words : isAxis(words[i])
      hasAxis == \E i \in DOMAIN words : isAxis(words[i])
      isWide(axis) == (axis = N("inline")) # sides.isTall
      corner == LET a == Side(N("block"), words[2])
                    b == Side(N("inline"), words[3])
                IN IF a \in {N("top"), N("bottom")} THEN <<a, b>> ELSE <<b, a>>
  IN CASE Len(words) = 4 /\ words[1] \in {N("border"), N("corner")} /\ isEnd(words[2]) /\ isEnd(words[3]) -> Joined(<<words[1]>> \o corner \o <<words[4]>>)
       [] ~hasAxis -> name
       [] at < Len(words) /\ words[at + 1] = N("size") -> Joined(SubSeq(words, 1, at - 1) \o <<IF isWide(words[at]) THEN N("width") ELSE N("height")>>)
       [] name \in {N("contain-intrinsic-inline-size"), N("contain-intrinsic-block-size")} -> N("contain-intrinsic-") \o (IF isWide(words[3]) THEN N("width") ELSE N("height"))
       [] at < Len(words) /\ isEnd(words[at + 1]) -> Joined((IF words[1] = N("inset") THEN <<>> ELSE SubSeq(words, 1, at - 1)) \o <<Side(words[at], words[at + 1])>> \o SubSeq(words, at + 2, Len(words)))
       [] at = Len(words) -> Joined(SubSeq(words, 1, at - 1) \o <<IF isWide(words[at]) THEN N("x") ELSE N("y")>>)
       [] OTHER -> name
CssLogicalNames == {name \in DOMAIN WebStyles : WebStyles[name].isLogical /\ WebStyles[name].group # <<>> /\ WebStyles[name].longhands = <<>>}
CssWritingSides(s, cx, target) == CssSides(CssComputed(s, cx, target, N("writing-mode")), CssComputed(s, cx, target, N("direction")))
CssPhysicalName(s, cx, target, name) == IF name \in CssLogicalNames THEN CssPhysical(name, CssWritingSides(s, cx, target)) ELSE name
CssSameNames(s, cx, target, name) ==
  LET group == WebStyles[name].group
      siblings == {other \in CssLogicalNames : WebStyles[other].group = group}
      sides == CssWritingSides(s, cx, target)
  IN IF group = <<>> \/ siblings = {} THEN {name} ELSE {name} \cup {other \in siblings : CssPhysical(other, sides) = name}

\* Substitutes var() and the like (CSS Variables §3). The result is [ok, ts, loop], whose loop is the name where
\* the references closed a cycle.
CssFine(ts) == [ok |-> TRUE, ts |-> ts, loop |-> Absent]
CssUnfit(loop) == [ok |-> FALSE, ts |-> <<>>, loop |-> loop]
CssSubstituted(s, cx, target, ts, seen) ==
  WebFold(LAMBDA acc, token : IF ~acc.ok THEN acc ELSE LET one == CssSubstitute(s, cx, target, token, seen) IN IF one.ok THEN CssFine(acc.ts \o one.ts) ELSE one, CssFine(<<>>), ts)
CssSubstitute(s, cx, target, token, seen) ==
  LET name == WebLower(token.v)
      args == token.args
      commas == {i \in DOMAIN args : CssIsChar(args, i, 44)}
      comma == CHOOSE i \in commas : \A j \in commas : i <= j
      lead == CssNoSpace(IF commas = {} THEN args ELSE SubSeq(args, 1, comma - 1))
      fallback == IF commas = {} THEN CssUnfit(Absent) ELSE CssSubstituted(s, cx, target, CssTrim(SubSeq(args, comma + 1, Len(args))), seen)
      inner == CssSubstituted(s, cx, target, args, seen)
      isVar == Len(lead) = 1 /\ lead[1].t = "ident" /\ WebIsCustomStyle(lead[1].v)
      value == CssCustomOf(s, cx, target, lead[1].v, seen)
      parent == CssParentOf(s, target)
      Or(got) == IF got.ok THEN got ELSE IF got.loop # Absent THEN got ELSE fallback
      attr == WebAttrOrAbsent(s, target.node, IF WebIsHtml(s, target.node, {O(s, target.node).slots.local}) THEN WebLower(lead[1].v) ELSE lead[1].v)
  IN CASE token.t \notin {"function", "block"} -> CssFine(<<token>>)
       [] token.t = "function" /\ name = N("var") -> IF ~isVar THEN CssUnfit(Absent) ELSE Or(value)
       [] token.t = "function" /\ name = N("env") -> IF Len(lead) >= 1 /\ lead[1].v \in {N("safe-area-inset-top"), N("safe-area-inset-right"), N("safe-area-inset-bottom"), N("safe-area-inset-left")} THEN CssFine(CssTokensOf(N("0px"))) ELSE fallback
       [] token.t = "function" /\ name = N("inherit") -> IF ~isVar THEN CssUnfit(Absent) ELSE IF parent = Absent THEN fallback ELSE Or(CssCustomOf(s, cx, parent, lead[1].v, {}))
       [] token.t = "function" /\ name = N("attr") -> CssAttrValue(s, cx, target, lead, attr, fallback, commas # {})
       [] token.t = "function" /\ name = N("if") -> CssIfValue(s, cx, target, args, seen)
       [] token.t = "function" /\ name = N("random-item") -> WebStopWhere("the value of random-item()")
       [] OTHER -> IF inner.ok THEN CssFine(<<[token EXCEPT !.args = inner.ts]>>) ELSE inner
CssAttrValue(s, cx, target, lead, attr, fallback, hasFallback) ==
  LET kind == lead[2]
      tokens == IF attr = Absent THEN <<>> ELSE CssTrim(CssTokensOf(attr))
      isRaw == Len(lead) = 1 \/ CssIsWord(lead, 2, N("raw-string")) \/ CssIsWord(lead, 2, N("string"))
      syntax == IF kind.t = "function" /\ WebLower(kind.v) = N("type") THEN CssSyntaxOf(CssRawText(kind.args)) ELSE Absent
      unit == IF CssIsChar(lead, 2, 37) THEN <<37>> ELSE WebLower(kind.v)
      isNumber == Len(tokens) = 1 /\ tokens[1].t = "number"
      Empties == IF hasFallback THEN fallback ELSE IF Len(lead) = 1 THEN CssFine(<<[t |-> "string", v |-> <<>>]>>) ELSE CssUnfit(Absent)
  IN CASE lead = <<>> -> CssUnfit(Absent)
       [] attr = Absent -> Empties
       [] isRaw -> CssFine(<<[t |-> "string", v |-> attr]>>)
       [] kind.t = "function" -> IF syntax = Absent THEN CssUnfit(Absent) ELSE IF syntax = Empty \/ CssAll(syntax, CssNoSpace(tokens)) # Absent THEN CssFine(tokens) ELSE Empties
       [] unit = N("number") -> IF isNumber THEN CssFine(tokens) ELSE Empties
       [] OTHER -> IF isNumber THEN CssFine(CssTokensOf(CssNumberText(StrToNum(tokens[1].raw)) \o unit)) ELSE Empties
\* The branches of an if(): the first whose condition holds.
CssIfValue(s, cx, target, args, seen) ==
  LET branches == SelectSeq([i \in DOMAIN WebTokenSplit(args, 59) |-> CssTrim(WebTokenSplit(args, 59)[i])], LAMBDA branch : branch # <<>>)
      Colon(ts) == {i \in DOMAIN ts : CssIsChar(ts, i, 58)}
      At(ts) == CHOOSE i \in Colon(ts) : \A j \in Colon(ts) : i <= j
      Test(token) ==
        LET inner == CssTrim(token.args)
            name == WebLower(token.v)
        IN CASE token.t = "function" /\ name = N("style") -> CssStyleQuery(s, cx, target, inner)
             [] token.t = "function" /\ name = N("media") -> LET queries == CssMediaQueries(inner) IN IF CssMediaMet(queries) THEN TRUE ELSE CssMediaMet(CssMediaQueries(<<[t |-> "block", v |-> 40, args |-> inner]>>))
             [] token.t = "function" /\ name = N("supports") -> CssSupports(<<[t |-> "block", v |-> 40, args |-> inner]>>, CssContext)
             [] OTHER -> Empty
      Holds(ts) == LET head == CssNoSpace(SubSeq(ts, 1, At(ts) - 1)) IN IF Len(head) = 1 /\ CssIsWord(head, 1, N("else")) THEN TRUE ELSE CssCondition(head, Test) = TRUE
      met == SelectSeq(branches, LAMBDA ts : Colon(ts) # {} /\ Holds(ts))
  IN IF met = <<>> THEN CssUnfit(Absent) ELSE CssSubstituted(s, cx, target, CssTrim(SubSeq(met[1], At(met[1]) + 1, Len(met[1]))), seen)
WebTokenSplit(ts, c) == CssSplitAt(ts, c, 1, 1, <<>>)
CssSplitAt(ts, c, start, i, acc) ==
  IF i > Len(ts) THEN Append(acc, SubSeq(ts, start, i - 1)) ELSE IF CssIsChar(ts, i, c) THEN CssSplitAt(ts, c, i + 1, i + 1, Append(acc, SubSeq(ts, start, i - 1))) ELSE CssSplitAt(ts, c, start, i + 1, acc)
CssStyleQuery(s, cx, target, inner) ==
  LET one == CssDeclaration(inner, CssRawText(inner))
      name == IF one = Absent THEN CssTrim(inner)[1].v ELSE one.name
      now == IF WebIsCustomStyle(name) THEN CssCustomText(s, cx, target, name) ELSE Str(CssComputed(s, cx, target, WebStyleName(name)))
      given == CssSubstituted(s, cx, target, one.value, {})
  IN IF one = Absent THEN now # Absent ELSE now # Absent /\ given.ok /\ (IF WebIsCustomStyle(name) THEN now ELSE now.value) = WebStrip(CssRawText(given.ts))

\* Registered custom properties (CSS Properties and Values §2). A syntax is a grammar, or Empty for any value.
CssSyntaxNames ==
  (N("length") :> "length") @@ (N("number") :> "number") @@ (N("percentage") :> "percentage") @@ (N("length-percentage") :> "length-percentage") @@ (N("string") :> "string") @@ (N("color") :> "color")
  @@ (N("image") :> "image") @@ (N("url") :> "url") @@ (N("integer") :> "integer") @@ (N("angle") :> "angle") @@ (N("time") :> "time") @@ (N("resolution") :> "resolution")
  @@ (N("transform-function") :> "transform-function") @@ (N("custom-ident") :> "custom-ident") @@ (N("transform-list") :> "transform-list")
CssSyntaxOf(units) ==
  LET text == WebStrip(units)
      items == [i \in DOMAIN WebSplitOn(text, 124) |-> WebStrip(WebSplitOn(text, 124)[i])]
      Item(item) ==
        LET last == item[Len(item)]
            isMany == last \in {35, 43}
            bare == IF isMany THEN SubSeq(item, 1, Len(item) - 1) ELSE item
            isType == Len(bare) > 2 /\ bare[1] = 60 /\ bare[Len(bare)] = 62
            name == IF isType THEN SubSeq(bare, 2, Len(bare) - 1) ELSE bare
            ts == CssTokensOf(bare)
            type == [k |-> "type", name |-> CssSyntaxNames[name], least |-> Absent, most |-> Absent]
            many == IF name = N("transform-list") THEN [k |-> "repeat", item |-> [type EXCEPT !.name = "transform-function"], least |-> 1, most |-> 1000, isComma |-> FALSE] ELSE type
            node == IF isType THEN IF name \in DOMAIN CssSyntaxNames THEN many ELSE Absent
                    ELSE IF Len(ts) = 1 /\ ts[1].t = "ident" /\ WebLower(ts[1].v) \notin WebStyleWide \cup {N("default")} THEN [k |-> "keyword", v |-> ts[1].v] ELSE Absent
        IN CASE item = <<>> -> Absent [] node = Absent -> Absent [] ~isMany -> node [] name = N("transform-list") -> Absent
             [] OTHER -> [k |-> "repeat", item |-> node, least |-> 1, most |-> 1000, isComma |-> last = 35]
      nodes == [i \in DOMAIN items |-> Item(items[i])]
  IN IF text = <<42>> THEN Empty ELSE IF \E i \in DOMAIN nodes : nodes[i] = Absent THEN Absent ELSE IF Len(nodes) = 1 THEN nodes[1] ELSE [k |-> "one", items |-> nodes]
\* A custom property's registration [name, syntax, inherits, initial], or Absent.
CssRegistration(cx, name) ==
  LET given == {i \in DOMAIN cx.registered : cx.registered[i].name = name}
      rules == {i \in DOMAIN cx.facts : cx.facts[i].k = "property" /\ cx.facts[i].name = name /\ CssIsRegistrable(cx.facts[i])}
      last == cx.facts[CHOOSE i \in rules : \A j \in rules : i >= j]
      Of(key) == WebStyleFind(last.block, key)
  IN IF given # {} THEN cx.registered[CHOOSE i \in given : TRUE] ELSE IF rules = {} THEN Absent
     ELSE [name |-> name, syntax |-> CssUnquoted(Of(N("syntax")).value), inherits |-> Of(N("inherits")).value = N("true"), initial |-> IF Of(N("initial-value")) = Absent THEN Absent ELSE Of(N("initial-value")).value]
CssIsRegistrable(rule) ==
  LET syntax == CssSyntaxOf(CssUnquoted(WebStyleFind(rule.block, N("syntax")).value))
      initial == WebStyleFind(rule.block, N("initial-value"))
  IN syntax # Absent /\ (syntax = Empty \/ (initial # Absent /\ CssIsInitial(syntax, initial.value)))
\* Whether text is a value of a syntax that means the same on every element.
CssIsInitial(syntax, text) ==
  LET ts == CssTokensOf(text)
      parts == CssAll(syntax, CssNoSpace(ts))
  IN IF CssHasSubstitution(ts) \/ CssIsBroken(ts) THEN FALSE ELSE IF syntax = Empty THEN TRUE ELSE IF parts = Absent THEN FALSE ELSE CssPartUnits(parts) \subseteq DOMAIN CssAbsolute \cup {<<>>, <<37>>}
CSS_registerProperty(s, this, a) ==
  LET rule == a[1]
      name == rule["name"].value
      syntax == IF "syntax" \in DOMAIN rule THEN rule["syntax"].value ELSE <<42>>
      node == CssSyntaxOf(syntax)
      initial == IF "initialValue" \in DOMAIN rule THEN WebStrip(rule["initialValue"].value) ELSE Absent
      doc == WebPage(s).document
      known == WebSlotOr(s, doc, "registered", <<>>)
  IN CASE ~WebIsCustomStyle(name) \/ node = Absent \/ (node # Empty /\ initial = Absent) -> WebThrow(s, "SyntaxError")
       [] \E i \in DOMAIN known : known[i].name = name -> WebThrow(s, "InvalidModificationError")
       [] initial # Absent /\ (IF initial = Absent THEN FALSE ELSE ~CssIsInitial(node, initial)) -> WebThrow(s, "SyntaxError")
       [] OTHER -> Ok(SetSlots(s, doc, [registered |-> Append(known, [name |-> name, syntax |-> syntax, inherits |-> rule["inherits"] = True, initial |-> initial])]), Undefined)
\* A custom property's value as [ok, ts, loop].
CssCustomOf(s, cx, target, name, seen) ==
  LET known == CssRegistration(cx, name)
      candidates == CssCandidates(CssMatchesOf(s, cx, target), {name})
      parent == CssParentOf(s, target)
      node == IF known = Absent THEN Empty ELSE CssSyntaxOf(known.syntax)
      Initial == IF known = Absent THEN CssUnfit(Absent) ELSE IF known.initial = Absent THEN CssUnfit(Absent) ELSE CssTyped(s, cx, target, node, CssTokensOf(known.initial))
      Inherited == IF parent = Absent THEN Initial ELSE CssCustomOf(s, cx, parent, name, {})
      isInherited == known = Absent \/ (IF known = Absent THEN TRUE ELSE known.inherits)
      Unset == IF isInherited THEN Inherited ELSE Initial
      won == CssSettled(candidates)
      got == CssSubstituted(s, cx, target, CssTokensOf(won.value), seen \cup {name})
      word == IF got.ok /\ Len(CssTrim(got.ts)) = 1 /\ CssIsWide(CssTrim(got.ts)[1]) THEN WebLower(CssTrim(got.ts)[1].v) ELSE <<>>
      typed == CssTyped(s, cx, target, node, got.ts)
  IN CASE name \in seen -> CssUnfit(name)
       [] won = Absent -> Unset
       [] ~got.ok /\ got.loop # Absent /\ got.loop # name -> got
       [] ~got.ok -> IF known = Absent THEN CssUnfit(Absent) ELSE Unset
       [] word = N("initial") -> Initial [] word = N("inherit") -> Inherited [] word # <<>> -> Unset
       [] ~typed.ok -> Unset
       [] OTHER -> typed
CssTyped(s, cx, target, node, ts) ==
  LET parts == CssAll(node, CssNoSpace(ts)) IN
  IF node = Empty THEN CssFine(CssTrim(ts)) ELSE IF parts = Absent THEN CssUnfit(Absent) ELSE CssFine(CssTokensOf(CssText(CssPartsComputed(s, cx, target, <<>>, parts))))
CssCustomText(s, cx, target, name) == LET got == CssCustomOf(s, cx, target, name, {}) IN IF got.ok THEN CssRawText(got.ts) ELSE Absent
\* Follows revert and revert-layer to the declaration that counts, or Absent.
CssSettled(candidates) ==
  LET first == Head(candidates) IN
  CASE candidates = <<>> -> Absent
    [] first.d.value = N("revert") -> IF first.origin = 0 THEN Absent ELSE CssSettled(SelectSeq(candidates, LAMBDA one : one.origin < first.origin))
    [] first.d.value = N("revert-layer") -> CssSettled(SelectSeq(candidates, LAMBDA one : one.layer # first.layer))
    [] OTHER -> first.d

\* Computed values. The parent that a target inherits from is Absent for the root.
CssParentOf(s, target) ==
  LET up == WebFlatParent(s, target.node)
      parent == IF up # Null /\ WebIsShadowRoot(s, up) THEN O(s, up).slots.host ELSE up
  IN IF target.pseudo # <<>> THEN [target EXCEPT !.pseudo = <<>>] ELSE IF parent = Null THEN Absent ELSE IF WebIs(s, parent, "Element") THEN [node |-> parent, pseudo |-> <<>>] ELSE Absent
CssRootOf(cx, s) == [node |-> WebDocumentElement(s, cx.doc), pseudo |-> <<>>]
CssComputed(s, cx, target, given) ==
  LET name == CssPhysicalName(s, cx, target, given)
      won == CssSettled(CssCandidates(CssMatchesOf(s, cx, target), IF name \in {N("writing-mode"), N("direction")} THEN {name} ELSE CssSameNames(s, cx, target, name)))
      parent == CssParentOf(s, target)
      Initial == CssComputedText(s, cx, target, name, CssInitialOf(name))
      Inherited == IF parent = Absent THEN Initial ELSE CssComputed(s, cx, parent, name)
      Unset == IF WebStyles[name].isInherited THEN Inherited ELSE Initial
      text == IF won.from = Absent THEN won.value ELSE won.from.value
      got == CssSubstituted(s, cx, target, CssTokensOf(text), {})
      whole == WebStyleValue(IF won.from = Absent THEN won.name ELSE won.from.name, got.ts)
      one == IF whole = Absent THEN Absent ELSE WebStyleFind(whole, won.name)
      value == IF won.from = Absent /\ ~CssHasSubstitution(CssTokensOf(text)) THEN won.value ELSE IF ~got.ok THEN N("unset") ELSE IF one = Absent THEN N("unset") ELSE one.value
  IN CASE won = Absent -> Unset
       [] won.from # Absent /\ (IF won.from = Absent THEN FALSE ELSE ~CssHasSubstitution(CssTokensOf(won.from.value))) -> CssComputedText(s, cx, target, name, CssSystemFont(name))
       [] value = N("initial") -> Initial
       [] value = N("inherit") -> Inherited
       [] value \in {N("unset"), N("revert"), N("revert-layer")} -> Unset
       [] OTHER -> CssComputedText(s, cx, target, name, value)
CssSystemFont(name) == IF name = N("font-size") THEN N("13px") ELSE IF name = N("font-family") THEN N("system-ui") ELSE CssInitialOf(name)
CssPartsOfText(name, text) == LET parts == CssAll(WebStyles[name].syntax, CssNoSpace(CssTokensOf(text))) IN IF WebStyles[name].syntax = Absent THEN Absent ELSE parts
CssComputedText(s, cx, target, name, text) ==
  LET parts == CssPartsOfText(name, text)
      computed == CssPartsComputed(s, cx, target, name, parts)
  IN IF parts = Absent THEN text ELSE CssText(CssShortest(name, CssAdjusted(s, cx, target, name, computed)))
\* The units in parts, which tell what a value depends on.
CssTreeUnits(node) == CASE node.k = "num" -> IF node.unit = Absent THEN {} ELSE {node.unit} [] node.k \in {"negate", "invert"} -> CssTreeUnits(node.item) [] OTHER -> UNION {CssTreeUnits(node.items[i]) : i \in DOMAIN node.items}
CssPartUnits(parts) ==
  UNION {CASE parts[i].t = "number" -> {parts[i].unit} [] parts[i].t = "math" -> CssTreeUnits(parts[i].tree) [] parts[i].t \in {"function", "block"} -> CssPartUnits(parts[i].args) [] OTHER -> {} : i \in DOMAIN parts}
CssPixelsOf(text) == StrToNum(SubSeq(text, 1, Len(text) - 2))
CssFontSize(s, cx, target) == IF target = Absent THEN NumFromInt(16) ELSE CssPixelsOf(CssComputed(s, cx, target, N("font-size")))
CssLineHeight(s, cx, target) ==
  LET text == CssComputed(s, cx, target, N("line-height"))
      size == CssFontSize(s, cx, target)
      ts == CssTokensOf(text)
  IN IF text = N("normal") THEN NumMul(size, NumDiv(NumFromInt(6), NumFromInt(5))) ELSE IF ts[1].t = "number" THEN NumMul(size, StrToNum(ts[1].raw)) ELSE StrToNum(ts[1].raw)
CssRelativeUnits == WebLengthUnits \ {N("px"), N("cm"), N("mm"), N("q"), N("in"), N("pt"), N("pc")}
CssUnitSize(s, cx, target, name, unit) ==
  LET isFont == name = N("font-size")
      own == IF isFont THEN CssParentOf(s, target) ELSE target
      isTop == CssRootOf(cx, s).node = target.node /\ target.pseudo = <<>>
      root == IF isTop /\ isFont THEN Absent ELSE CssRootOf(cx, s)
      lined == IF name \in {N("font-size"), N("line-height")} THEN CssParentOf(s, target) ELSE target
      Half(n) == NumDiv(n, NumFromInt(2))
      Share(n) == NumDiv(n, NumFromInt(100))
      Line(of) == IF of = Absent THEN NumDiv(NumFromInt(96), NumFromInt(5)) ELSE CssLineHeight(s, cx, of)
      tail == IF Len(unit) > 2 /\ unit[1] \in {99, 115, 108, 100} THEN SubSeq(unit, IF unit[1] = 99 THEN 3 ELSE 2, Len(unit)) ELSE unit
      isTall == CssWritingSides(s, cx, target).isTall
  IN CASE unit \in {N("em"), N("ic"), N("cap")} -> CssFontSize(s, cx, own) [] unit \in {N("ex"), N("ch")} -> Half(CssFontSize(s, cx, own))
       [] unit \in {N("rem"), N("ric"), N("rcap")} -> CssFontSize(s, cx, root) [] unit \in {N("rex"), N("rch")} -> Half(CssFontSize(s, cx, root))
       [] unit = N("lh") -> Line(lined) [] unit = N("rlh") -> Line(root)
       [] tail \in {N("vw"), <<119>>} -> Share(cx.view[1]) [] tail \in {N("vh"), <<104>>} -> Share(cx.view[2])
       [] tail \in {N("vi"), <<105>>} -> Share(cx.view[IF isTall THEN 2 ELSE 1]) [] tail \in {N("vb"), <<98>>} -> Share(cx.view[IF isTall THEN 1 ELSE 2])
       [] tail \in {N("vmin"), N("min")} -> Share(MathMin2(cx.view[1], cx.view[2])) [] OTHER -> Share(MathMax2(cx.view[1], cx.view[2]))
CssPartsComputed(s, cx, target, name, parts) ==
  LET used == CssPartUnits(parts) \cap CssRelativeUnits
      units == [unit \in used |-> <<CssUnitSize(s, cx, target, name, unit), N("px")>>] @@ CssAbsolute
      base == WebBaseUrl(s, cx.doc)
  IN CssEachComputed(parts, units, base, name \in {N("appearance"), N("-webkit-appearance")})
CssIsLength(unit) == unit \in WebLengthUnits
CssEachComputed(parts, units, base, isPlain) ==
  LET Each(part) ==
        LET tree == CssSimplified(part.tree, units)
            value == CssNum(part.n, part.unit)
            size == CssCanonical(units, part.n, part.unit)
            whole == IF part.isWhole THEN MathFloor(NumAdd(tree.n, NumDiv(OneNum, NumFromInt(2)))) ELSE tree.n
            Bound(n) == LET low == IF part.least = Absent THEN n ELSE GeometryMost(n, StrToNum(part.least)) IN IF part.most = Absent THEN low ELSE GeometryLeast(low, StrToNum(part.most))
            Kept(n) == IF NumIsNaN(n) THEN PosZero ELSE IF NumIsFinite(n) THEN n ELSE IF NumLess(n, PosZero) THEN NumFromInt(-33554400) ELSE NumFromInt(33554400)
            url == WebParseUrl(part.v, base)
        IN CASE part.t = "number" -> IF part.unit = <<>> \/ part.unit = <<37>> THEN part ELSE [part EXCEPT !.n = size.n, !.unit = size.unit]
             [] part.t = "math" -> IF tree.k = "num" THEN CssNumberOf(Kept(Bound(whole)), tree.unit) ELSE [part EXCEPT !.tree = tree]
             [] part.t \in {"function", "block"} -> CssFunctionComputed([part EXCEPT !.args = CssEachComputed(@, units, base, isPlain)])
             [] part.t = "word" /\ ~isPlain /\ part.v \in DOMAIN CssNamedColors -> [t |-> "color", color |-> CssNamedColors[part.v]]
             [] part.t = "url" -> IF part.v = <<>> \/ part.v[1] = 35 THEN part ELSE IF url.ok THEN [part EXCEPT !.v = WebWriteUrl(url.url)] ELSE part
             [] OTHER -> part
  IN [i \in DOMAIN parts |-> Each(parts[i])]
\* Functions that a computed value has the result of.
CssFunctionComputed(part) ==
  LET comma == CHOOSE i \in DOMAIN part.args : part.args[i].t = "char" /\ part.args[i].v = 44 IN
  IF part.t = "function" /\ part.v = N("light-dark") THEN part.args[1] ELSE part
\* A property's own rules for its computed value.
CssBorderSides == {N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width")}
CssThickness == (N("thin") :> 1) @@ (N("medium") :> 3) @@ (N("thick") :> 5)
CssFontSizes == (N("xx-small") :> 9) @@ (N("x-small") :> 10) @@ (N("small") :> 13) @@ (N("medium") :> 16) @@ (N("large") :> 18) @@ (N("x-large") :> 24) @@ (N("xx-large") :> 32) @@ (N("xxx-large") :> 48)
CssOpacities == {N("opacity"), N("fill-opacity"), N("stroke-opacity"), N("stop-opacity"), N("flood-opacity"), N("shape-image-threshold")}
CssWidths ==
  (N("ultra-condensed") :> N("50")) @@ (N("extra-condensed") :> N("62.5")) @@ (N("condensed") :> N("75")) @@ (N("semi-condensed") :> N("87.5")) @@ (N("normal") :> N("100")) @@ (N("semi-expanded") :> N("112.5"))
  @@ (N("expanded") :> N("125")) @@ (N("extra-expanded") :> N("150")) @@ (N("ultra-expanded") :> N("200"))
CssPlaceWords == (N("left") :> 0) @@ (N("top") :> 0) @@ (N("center") :> 50) @@ (N("right") :> 100) @@ (N("bottom") :> 100)
CssIsLined(style) == style \notin {N("none"), N("hidden")}
CssAdjusted(s, cx, target, name, parts) ==
  LET first == parts[1]
      Px(n) == <<CssNumberOf(n, N("px"))>>
      Inner(tree) == CssSimplified(tree, (<<37>> :> <<NumDiv(CssFontSize(s, cx, target), NumFromInt(100)), N("px")>>) @@ CssAbsolute)
      Percented(size) == \* A percentage as a part of size.
        CASE first.t = "number" /\ first.unit = <<37>> -> Px(NumDiv(NumMul(first.n, size), NumFromInt(100)))
          [] first.t = "math" -> LET tree == CssSimplified(first.tree, (<<37>> :> <<NumDiv(size, NumFromInt(100)), N("px")>>) @@ CssAbsolute) IN IF tree.k = "num" THEN Px(MathMax2(PosZero, tree.n)) ELSE parts
          [] OTHER -> parts
      parentSize == CssFontSize(s, cx, CssParentOf(s, target))
      parent == CssParentOf(s, target)
      weight == IF parent = Absent THEN NumFromInt(400) ELSE StrToNum(CssComputed(s, cx, parent, N("font-weight")))
      Than(n) == NumLess(weight, NumFromInt(n))
      isWord == Len(parts) = 1 /\ first.t = "word"
      Word(word) == <<CssWord(word)>>
      snapped == IF NumLess(PosZero, first.n) /\ NumLess(first.n, OneNum) THEN OneNum ELSE MathFloor(first.n)
      isWidth == name \in CssBorderSides \cup {N("outline-width"), N("column-rule-width")}
      other == CssComputed(s, cx, target, IF name = N("overflow-x") THEN N("overflow-y") ELSE N("overflow-x"))
      Scroll == {N("scroll"), N("auto"), N("hidden")}
      Specified(axis) == CssSpecifiedWord(s, cx, target, axis)
  IN CASE parts = <<>> -> parts
       [] name = N("font-size") -> IF ~isWord THEN Percented(parentSize) ELSE IF first.v \in DOMAIN CssFontSizes THEN Px(NumFromInt(CssFontSizes[first.v]))
            ELSE IF first.v = N("larger") THEN Px(NumMul(parentSize, StrToNum(N("1.2")))) ELSE IF first.v = N("smaller") THEN Px(NumDiv(parentSize, StrToNum(N("1.2")))) ELSE parts
       [] name = N("font-weight") /\ isWord ->
            <<CssNumberOf(NumFromInt(CASE first.v = N("normal") -> 400 [] first.v = N("bold") -> 700
                                       [] first.v = N("bolder") -> IF Than(350) THEN 400 ELSE IF Than(550) THEN 700 ELSE 900
                                       [] OTHER -> IF Than(100) THEN 400 ELSE IF Than(550) THEN 100 ELSE IF Than(750) THEN 400 ELSE 700), <<>>)>>
       [] name \in {N("line-height"), N("tab-size")} -> Percented(CssFontSize(s, cx, target))
       [] name = N("font-width") \/ name = N("font-stretch") -> IF isWord THEN <<CssNumberOf(StrToNum(CssWidths[first.v]), <<37>>)>> ELSE parts
       [] name \in CssOpacities /\ first.t = "number" ->
            LET n == IF first.unit = <<37>> THEN NumDiv(first.n, NumFromInt(100)) ELSE first.n IN <<CssNumberOf(IF name = N("shape-image-threshold") THEN n ELSE CssClamp(n, 0, 1), <<>>)>>
       [] isWidth /\ isWord -> CssAdjusted(s, cx, target, name, Px(NumFromInt(CssThickness[first.v])))
       [] isWidth /\ first.t = "number" -> Px(snapped)
       [] name \in {N("word-spacing"), N("letter-spacing")} /\ isWord -> IF name = N("word-spacing") THEN Px(PosZero) ELSE parts
       [] name = N("display") -> IF isWord /\ CssIsBlockified(s, cx, target) THEN Word(CssBlockOf(first.v)) ELSE parts
       [] name = N("float") -> IF Specified(N("position")) \in {N("absolute"), N("fixed")} THEN Word(N("none")) ELSE parts
       [] name \in {N("overflow-x"), N("overflow-y")} /\ isWord ->
            LET across == Specified(IF name = N("overflow-x") THEN N("overflow-y") ELSE N("overflow-x")) IN
            IF first.v \in {N("visible"), N("clip")} /\ across \in Scroll THEN Word(IF first.v = N("clip") THEN N("hidden") ELSE N("auto")) ELSE parts
       [] name = N("text-align") /\ isWord /\ first.v = N("match-parent") ->
            LET up == IF parent = Absent THEN N("start") ELSE CssComputed(s, cx, parent, name)
                isRight == parent # Absent /\ (IF parent = Absent THEN FALSE ELSE CssComputed(s, cx, parent, N("direction")) = N("rtl"))
            IN Word(IF up \in {N("start"), N("end")} THEN IF (up = N("start")) # isRight THEN N("left") ELSE N("right") ELSE up)
       [] OTHER -> parts
\* A keyword as the cascade gives it, before the rules that make properties depend on each other.
CssSpecifiedWord(s, cx, target, name) ==
  LET won == CssSettled(CssCandidates(CssMatchesOf(s, cx, target), CssSameNames(s, cx, target, name)))
      parent == CssParentOf(s, target)
  IN IF won = Absent THEN CssInitialOf(name) ELSE IF won.value \in WebStyleWide THEN IF won.value = N("inherit") /\ parent # Absent THEN CssComputed(s, cx, parent, name) ELSE CssInitialOf(name)
     ELSE IF won.value = <<>> \/ CssHasSubstitution(CssTokensOf(won.value)) THEN CssSubstitutedWord(s, cx, target, name, won) ELSE won.value
CssSubstitutedWord(s, cx, target, name, won) ==
  LET got == CssSubstituted(s, cx, target, CssTokensOf(IF won.from = Absent THEN won.value ELSE won.from.value), {})
      whole == IF got.ok THEN WebStyleValue(IF won.from = Absent THEN won.name ELSE won.from.name, got.ts) ELSE Absent
      one == IF whole = Absent THEN Absent ELSE WebStyleFind(whole, won.name)
  IN IF one = Absent THEN CssInitialOf(name) ELSE one.value
\* Whether an element's box must be a block (CSS Display §2.7).
CssIsBlockified(s, cx, target) ==
  LET parent == CssParentOf(s, target)
      up == IF parent = Absent THEN <<>> ELSE CssComputed(s, cx, CssBoxParent(s, cx, parent), N("display"))
  IN \/ CssSpecifiedWord(s, cx, target, N("position")) \in {N("absolute"), N("fixed")} \/ CssSpecifiedWord(s, cx, target, N("float")) # N("none") \/ parent = Absent
     \/ up \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid")}
CssBoxParent(s, cx, target) == LET up == CssParentOf(s, target) IN IF up # Absent /\ CssComputed(s, cx, target, N("display")) = N("contents") THEN CssBoxParent(s, cx, up) ELSE target
CssBlockOf(display) ==
  CASE display \in {N("inline"), N("inline-block"), N("table-row-group"), N("table-column"), N("table-column-group"), N("table-header-group"), N("table-footer-group"), N("table-row"), N("table-cell"), N("table-caption"), N("ruby-base"), N("ruby-text"), N("ruby-base-container"), N("ruby-text-container")} -> N("block")
    [] display = N("inline-table") -> N("table") [] display = N("inline-flex") -> N("flex") [] display = N("inline-grid") -> N("grid") [] display = N("ruby") -> N("block ruby") [] display = N("math") -> N("block math") [] OTHER -> display
\* Container queries (CSS Conditional 5 §4). Style queries need no layout.
CssContainerMet(s, rule, node) ==
  IF node = Null THEN FALSE ELSE IF ~WebIs(s, node, "Element") THEN CssContainerMet(s, rule, WebFlatParent(s, node)) ELSE
  LET ready == CssReady(s, node)
      target == [node |-> node, pseudo |-> <<>>]
      names == Range(WebSplit(CssComputed(s, ready.cx, target, N("container-name")), 1, 1, <<>>))
  IN IF rule.name # <<>> /\ rule.name \notin names THEN CssContainerMet(s, rule, WebFlatParent(s, node)) ELSE rule.query = <<>> \/ CssContainerTest(s, ready.cx, target, CssNoSpace(rule.query)) = TRUE
CssContainerTest(s, cx, target, ts) ==
  CssCondition(ts, LAMBDA token :
    LET inner == CssNoSpace(token.args) IN
    CASE token.t = "function" /\ WebLower(token.v) = N("style") -> CssStyleQuery(s, cx, target, CssTrim(token.args))
      [] token.t = "block" /\ CssContainerTest(s, cx, target, inner) # Absent -> CssContainerTest(s, cx, target, inner)
      [] OTHER -> WebStopWhere("a container query about a size"))

\* Resolved values (CSSOM §9), which getComputedStyle gives.
CssColorProperties ==
  {N("background-color"), N("border-top-color"), N("border-right-color"), N("border-bottom-color"), N("border-left-color"), N("caret-color"), N("color"), N("outline-color"), N("column-rule-color"),
   N("text-decoration-color"), N("text-emphasis-color"), N("-webkit-text-fill-color"), N("-webkit-text-stroke-color"), N("flood-color"), N("lighting-color"), N("stop-color")}
CssLaidOut ==
  {N("width"), N("height"), N("margin-top"), N("margin-right"), N("margin-bottom"), N("margin-left"), N("padding-top"), N("padding-right"), N("padding-bottom"), N("padding-left"), N("top"), N("right"), N("bottom"), N("left")}
CssHasBox(s, cx, target) ==
  LET display == CssComputed(s, cx, target, N("display"))
      parent == CssParentOf(s, target)
  IN display # N("none") /\ (display # N("contents") \/ target.pseudo # <<>>) /\ CssIsShown(s, cx, parent)
CssIsShown(s, cx, target) == target = Absent \/ (IF target = Absent THEN TRUE ELSE CssComputed(s, cx, target, N("display")) # N("none") /\ CssIsShown(s, cx, CssParentOf(s, target)))
CssResolved(s, cx, target, given) ==
  LET name == CssPhysicalName(s, cx, target, given)
      text == CssComputed(s, cx, target, name)
      isFixed == CssPixels(text) # Absent
      display == CssComputed(s, cx, target, N("display"))
      position == CssComputed(s, cx, target, N("position"))
      isInset == name \in {N("top"), N("right"), N("bottom"), N("left")}
      isSize == name \in {N("width"), N("height")}
      isPlain == isFixed \/ (isInset /\ position = N("static")) \/ (isSize /\ display = N("inline"))
  IN CASE name \in CssColorProperties /\ text = N("currentcolor") -> CssComputed(s, cx, target, N("color"))
       [] name = N("caret-color") /\ text = N("auto") -> CssComputed(s, cx, target, N("color"))
       [] name = N("line-height") /\ text # N("normal") -> CssNumberText(CssLineHeight(s, cx, target)) \o N("px")
       [] name \in CssLaidOut /\ ~isPlain -> IF CssHasBox(s, cx, target) THEN WebStopWhere("a size that a page's layout gives") ELSE text
       [] OTHER -> text
CssComputedNames == LET names == {name \in DOMAIN WebStyles : WebStyles[name].longhands = <<>> /\ WebStyles[name].alias = <<>>} IN CssSortedNames(names)
CssSortedNames(names) ==
  LET sorted == SortCodeUnits(names)
      isPrefixed(name) == name[1] = 45
  IN SelectSeq(sorted, LAMBDA name : ~isPrefixed(name)) \o SelectSeq(sorted, isPrefixed)
CssStyledOf(s, this) == O(s, this).slots.computed
\* Whether an element has a style: it's in a page's document.
CssHasStyle(s, target) == target # Absent /\ (IF target = Absent THEN FALSE ELSE WebIsConnected(s, target.node) /\ WebIsActive(s, O(s, target.node).slots.doc))
CssCustomNames(s, cx, target) ==
  LET matches == CssMatchesOf(s, cx, target)
      own == UNION {{matches[i].block[k].name : k \in DOMAIN matches[i].block} : i \in DOMAIN matches}
      parent == CssParentOf(s, target)
      registered == {cx.registered[i].name : i \in DOMAIN cx.registered} \cup {cx.facts[i].name : i \in {k \in DOMAIN cx.facts : cx.facts[k].k = "property"}}
  IN {name \in own : WebIsCustomStyle(name)} \cup registered \cup (IF parent = Absent THEN {} ELSE CssCustomNames(s, cx, parent))
CssComputedGet(s, this, name) ==
  LET target == CssStyledOf(s, this)
      ready == CssReady(s, target.node)
      longhands == WebStyles[name].longhands
      block == [i \in DOMAIN longhands |-> [name |-> longhands[i], value |-> CssResolved(ready.s, ready.cx, target, longhands[i]), important |-> FALSE, from |-> Absent]]
      custom == CssCustomText(ready.s, ready.cx, target, name)
  IN CASE ~CssHasStyle(s, target) -> Ok(s, EmptyStr)
       [] WebIsCustomStyle(name) -> Ok(ready.s, Str(IF custom = Absent THEN <<>> ELSE custom))
       [] name \notin DOMAIN WebStyles -> Ok(s, EmptyStr)
       [] longhands # <<>> -> Ok(ready.s, Str(WebStyleShort(block, name)))
       [] OTHER -> Ok(ready.s, Str(CssResolved(ready.s, ready.cx, target, name)))
CssComputedList(s, this) ==
  LET target == CssStyledOf(s, this)
      ready == CssReady(s, target.node)
      custom == SelectSeq(CssSortedNames(CssCustomNames(ready.s, ready.cx, target)), LAMBDA name : CssCustomText(ready.s, ready.cx, target, name) # Absent)
  IN IF CssHasStyle(s, target) THEN CssComputedNames \o custom ELSE <<>>
Window_getComputedStyle(s, this, a) ==
  LET text == IF Len(a) < 2 THEN <<>> ELSE IF a[2] \in {Absent, Null} THEN <<>> ELSE a[2].value
      list == CssParse(text)
      isAsked == text # <<>> /\ text[1] = 58
      last == IF list = Absent THEN Absent ELSE list[1][Len(list[1])].simple
      isWell == list # Absent /\ (IF last = Absent THEN FALSE ELSE Len(list) = 1 /\ Len(list[1]) = 1 /\ last[1].k = "element" /\ last[1].name \notin {N("slotted"), N("part")})
      target == IF ~isAsked THEN [node |-> a[1], pseudo |-> <<>>] ELSE IF isWell THEN [node |-> a[1], pseudo |-> ConcatMap(last, CssSimpleText)] ELSE Absent
  IN GeometryMake(s, "CSSStyleProperties", [computed |-> target])
