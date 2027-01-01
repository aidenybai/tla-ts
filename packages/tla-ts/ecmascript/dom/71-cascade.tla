\* The cascade (CSS Cascade 5 and 6). Rules become entries, one for each selector: [parts, pseudo, element, spec,
\* block, layer, scopes, queries, order], where element is the pseudo-element that ends the selector.
CssEmptyLaid == [entries |-> <<>>, layers |-> <<>>, order |-> 0, facts |-> <<>>, isApplied |-> FALSE]
CssOuterContext == [isStarting |-> FALSE, outer |-> Absent, layer |-> <<>>, base |-> Absent, spaces |-> <<>>, scopes |-> <<>>, home |-> Null, queries |-> <<>>, isScoped |-> FALSE, view |-> CssViewport, icb |-> CssViewport,
                    tree |-> Null, names |-> <<>>, mixins |-> Absent, contents |-> Absent, applied |-> {}]
CssTreeOf(s, v) ==
  LET slots == O(s, v).slots
      inner == O(s, slots.imported).slots
  IN IF slots.k = "font-face" THEN slots @@ [self |-> v] ELSE IF slots.k # "import" THEN IF slots.rules = <<>> THEN slots ELSE [slots EXCEPT !.rules = CssTreesOf(s, slots.rules)]
     ELSE IF slots.imported = Null THEN slots ELSE [slots EXCEPT !.rules = CssTreesOf(s, inner.rules)] @@ [queries |-> inner.queries, base |-> inner.base, spaces |-> CssNamesOf(s, slots.imported)]
CssTreesOf(s, rules) == [i \in DOMAIN rules |-> CssTreeOf(s, rules[i])]
CssRegister(layers, path) ==
  WebFold(LAMBDA acc, i : LET part == SubSeq(path, 1, i) IN IF part \in Range(acc) THEN acc ELSE Append(acc, part), layers, [i \in DOMAIN path |-> i])
CssEntry(parts, block, ctx, order) ==
  LET last == parts[Len(parts)]
      marks == SelectSeq(last.simple, LAMBDA x : x.k = "element")
      isPart == IF marks = <<>> THEN FALSE ELSE marks[1].name = N("part") \/ FetchStarts(marks[1].name, N("view-transition"))
      at == CHOOSE i \in DOMAIN last.simple : last.simple[i] = marks[1]
      Plain(list) == SelectSeq(list, LAMBDA x : x.k # "element")
      bare == [parts EXCEPT ![Len(parts)].simple = Plain(IF isPart THEN SubSeq(@, 1, at - 1) ELSE @)]
  IN [states |-> IF isPart THEN Plain(SubSeq(last.simple, at + 1, Len(last.simple))) ELSE <<>>, parts |-> IF marks = <<>> THEN parts ELSE bare, pseudo |-> ConcatMap(marks, CssSimpleText), element |-> IF marks = <<>> THEN Absent ELSE marks[1], spec |-> CssSpecificity(parts), block |-> CssHiddenBlock(block, ctx.names), names |-> ctx.names,
      layer |-> ctx.layer, base |-> ctx.base, spaces |-> ctx.spaces, scopes |-> ctx.scopes, queries |-> ctx.queries, order |-> order, isStarting |-> ctx.isStarting]
\* Puts what a combinator leads after the scope, for a selector in an @scope.
CssLed(list) == [i \in DOMAIN list |-> IF list[i][1].comb = 32 THEN list[i] ELSE <<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>> \o list[i]]
\* The selectors of an @scope, which its root leads where they name neither it nor a combinator.
CssNamesScope(list) == \E i \in DOMAIN list : \E k \in DOMAIN list[i] : \E x \in Range(list[i][k].simple) :
  x.k = "nest" \/ (IF x.k = "pseudo" THEN x.name = "scope" ELSE x.k \in {"is", "not", "has", "nth"} /\ CssNamesScope(x.list))
CssScoped(list) == [i \in DOMAIN list |-> IF list[i][1].comb = 32 /\ CssNamesScope(<<list[i]>>) THEN list[i] ELSE <<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>> \o list[i]]
CssLaidEach(st, rules, ctx) == WebFold(LAMBDA acc, rule : CssLaid(acc, rule, ctx), st, rules)
CssLaid(st, rule, ctx) ==
  LET outer == ctx.outer
      order == st.order + 1
      own == IF rule.k = "style" THEN CssWithNames(ctx, order, CssPrivateNames(rule.rules, FALSE)) ELSE ctx
      list == IF rule.k = "nested" THEN outer ELSE IF outer = Absent THEN IF ctx.isScoped THEN CssScoped(rule.selector) ELSE CssLed(rule.selector) ELSE CssNested(rule.selector, outer, TRUE)
      added == [st EXCEPT !.order = order, !.entries = IF rule.block = <<>> THEN @ ELSE @ \o [i \in DOMAIN list |-> CssEntry(list[i], rule.block, own, order)]]
      path == ctx.layer \o (IF rule.name = <<>> THEN <<<<-1, st.order>>>> ELSE rule.name)
      named == CssRegister(st.layers, path)
      \* An import's layer, which has no name where it's empty.
      under == IF rule.layer = Absent THEN ctx.layer ELSE ctx.layer \o (IF rule.layer = <<>> THEN <<<<-1, st.order>>>> ELSE rule.layer)
      next == [st EXCEPT !.order = order]
      Under(scope, base) == [base EXCEPT !.scopes = Append(@, [from |-> IF outer = Absent THEN CssLed(scope.from) ELSE CssNested(scope.from, outer, TRUE), to |-> CssScoped(scope.to), home |-> ctx.home]), !.isScoped = TRUE, !.outer = Absent]
      Fact == [next EXCEPT !.facts = Append(@, rule @@ [within |-> ctx.layer, base |-> ctx.base, spaces |-> ctx.spaces])]
  IN CASE rule.k = "style" -> CssLaidEach(added, rule.rules, [own EXCEPT !.outer = list])
       [] rule.k = "private" -> IF outer = Absent THEN next ELSE CssLaidEach(CssLaid(st, CssRuleOf("nested", [block |-> rule.block]), ctx), rule.rules, ctx)
       [] rule.k \in {"apply", "apply-with"} -> CssLaidMixin(st, rule, ctx, order)
       [] rule.k \in {"contents", "contents-with"} -> CssLaidContents(st, rule, ctx, order)
       [] rule.k = "property" /\ ctx.names # <<>> -> [next EXCEPT !.facts = Append(@, [rule EXCEPT !.names = [i \in DOMAIN @ |-> CssNamedIn(ctx.names, @[i])]] @@ [within |-> ctx.layer, base |-> ctx.base])]
       [] rule.k = "nested" -> IF outer # Absent THEN added ELSE IF ~ctx.isScoped THEN st ELSE [next EXCEPT !.entries = Append(@, CssEntry(<<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>>, rule.block, ctx, order))]
       [] rule.k = "media" -> IF CssMediaMetIn(rule.queries, ctx.view) THEN CssLaidEach(next, rule.rules, ctx) ELSE next
       [] rule.k = "supports" -> IF CssIsMet(rule, ctx.view) THEN CssLaidEach(next, rule.rules, ctx) ELSE next
       [] rule.k = "container" -> CssLaidEach(next, rule.rules, [ctx EXCEPT !.queries = Append(@, rule)])
       [] rule.k = "starting" -> CssLaidEach(next, rule.rules, [ctx EXCEPT !.isStarting = TRUE])
       [] rule.k = "layer" -> CssLaidEach([next EXCEPT !.layers = named], rule.rules, [ctx EXCEPT !.layer = path])
       [] rule.k = "layers" -> [next EXCEPT !.layers = WebFold(LAMBDA acc, name : CssRegister(acc, ctx.layer \o name), @, rule.names)]
       [] rule.k = "scope" -> CssLaidEach(next, rule.rules, Under(rule, ctx))
       [] rule.k = "import" -> IF ~CssIsMet(rule, ctx.view) \/ ~CssMediaMetIn(rule.queries, ctx.view) THEN next
            ELSE CssLaidEach([next EXCEPT !.layers = CssRegister(@, under)], rule.rules, LET inner == [ctx EXCEPT !.layer = under, !.base = rule.base, !.spaces = rule.spaces] IN IF rule.scope = Absent THEN inner ELSE Under(rule.scope, inner))
       [] rule.k \in {"property", "keyframes", "font-face", "font-feature-values", "font-palette-values", "counter-style", "position-try", "view-transition"} -> Fact
       [] rule.k \in {"function", "mixin"} -> [next EXCEPT !.facts = Append(@, rule @@ [within |-> ctx.layer, base |-> ctx.base, at |-> order])]
       [] OTHER -> next
\* The entries of the default style sheets by the type of the element, with the ones that name none under <<>>.
CssTypeIn(entry) ==
  LET simple == entry.parts[Len(entry.parts)].simple
      named == SelectSeq(simple, LAMBDA x : x.k = "type" /\ x.name # Absent)
  IN IF named = <<>> THEN <<>> ELSE named[1].lower
CssIndexed(units) ==
  LET entries == CssLaidEach(CssEmptyLaid, CssRulesOf(units, FALSE), CssOuterContext).entries
      types == [i \in DOMAIN entries |-> CssTypeIn(entries[i])]
  IN [type \in Range(types) \cup {<<>>} |-> ConcatMap([i \in DOMAIN entries |-> i], LAMBDA i : IF types[i] = type THEN <<entries[i]>> ELSE <<>>)]
CssAnyEntries == CssIndexed(CssAnySheet)
CssHtmlEntries == CssIndexed(CssHtmlSheet)
CssQuirksEntries == CssIndexed(CssQuirksSheet)
\* The rules for HTML documents, not for XML ones (https://html.spec.whatwg.org/multipage/rendering.html#tables-2).
CssMarkupEntries == CssIndexed(CssMarkupSheet)
\* The rules for a document whose text is in visual order (https://html.spec.whatwg.org/multipage/rendering.html#bidi-rendering).
CssVisualEntries == CssIndexed(CssHtmlSheet \o CssVisualSheet)
CssHintEntries == CssIndexed(CssHintSheet)
CssSvgEntries == CssIndexed(CssSvgSheet)
CssForType(table, type) == (IF type \in DOMAIN table THEN table[type] ELSE <<>>) \o table[<<>>]
\* The rules that name a table's border don't hold where it's zero (https://html.spec.whatwg.org/multipage/rendering.html#magic-border-selector).
CssHintsFor(s, node, local) ==
  LET entries == CssForType(CssHintEntries, local)
      table == IF local \in {N("table"), N("td"), N("th")} THEN WebClosestHtml(s, node, N("table")) ELSE Null
      text == IF table = Null THEN Absent ELSE WebAttrOrAbsent(s, table, N("border"))
      border == IF text = Absent THEN Absent ELSE WebParseInteger(text)
      isZero == IF border = Absent THEN FALSE ELSE IF border.k = "int" THEN border.i = 0 ELSE FALSE
      Names(entry) == \E part \in Range(entry.parts) : \E simple \in Range(part.simple) : IF simple.k = "attribute" THEN simple.lower = N("border") ELSE FALSE
  IN IF isZero THEN SelectSeq(entries, LAMBDA entry : ~Names(entry)) ELSE entries

\* What a query about styles needs: the entries of each tree that rules may come from, by its root.
CssRootsOf(s, node, acc) ==
  IF node = Null THEN acc ELSE
  LET shadow == IF WebIs(s, node, "Element") THEN WebShadowOf(s, node) ELSE Null
      here == acc \cup {WebRoot(s, node)} \cup (IF shadow = Null THEN {} ELSE {shadow})
  IN CssRootsOf(s, WebFlatParent(s, node), here)
\* The root of an @scope that names none, for a sheet that owner brought into the tree of root.
CssHomeOf(s, owner, root) == LET parent == IF owner = Null THEN Null ELSE O(s, owner).slots.parent IN IF parent = Null THEN root ELSE parent
\* Lays out a tree's rules, where mixins are the tables of the ones that they can apply, or Absent where that isn't
\* known yet.
CssLaidRoot(s, root, view, mixins) ==
  LET sheets == SelectSeq(CssSheets(s, root).v \o CssAdopted(s, root), LAMBDA sheet : ~O(s, sheet).slots.isDisabled /\ CssMediaMetIn(O(s, sheet).slots.queries, view))
  IN WebFold(LAMBDA acc, sheet : CssLaidEach(acc, CssTreesOf(s, O(s, sheet).slots.rules), [CssOuterContext EXCEPT !.view = view, !.tree = root, !.mixins = mixins, !.base = O(s, sheet).slots.base, !.spaces = CssNamesOf(s, sheet), !.home = CssHomeOf(s, O(s, sheet).slots.owner, root)]), CssEmptyLaid, sheets)
\* A tree's rules of names in the order of their layers, so that the last one of a name wins.
CssFactsOf(laid) ==
  LET Key(fact) == [i \in DOMAIN fact.within |-> CHOOSE k \in DOMAIN laid.layers : laid.layers[k] = SubSeq(fact.within, 1, i)] \o <<1000000>>
      Insert(acc, fact) ==
        LET key == Key(fact)
            after == {i \in DOMAIN acc : LexLess(key, acc[i].key)}
            at == IF after = {} THEN Len(acc) + 1 ELSE CHOOSE i \in after : \A j \in after : i <= j
        IN SubSeq(acc, 1, at - 1) \o <<[key |-> key, fact |-> fact]>> \o SubSeq(acc, at, Len(acc))
      sorted == WebFold(Insert, <<>>, laid.facts)
  IN IF \A i \in DOMAIN laid.facts : laid.facts[i].within = <<>> THEN laid.facts ELSE [i \in DOMAIN sorted |-> sorted[i].fact] \o <<>>
CssReady(s, node) ==
  LET doc == O(s, node).slots.doc
      begun == CssReadyFor(MotionStyled(s, doc), node, {})
      ready == IF StandIsNew(begun.s, doc) THEN CssReadyFor(MotionStyled(LayoutFor(begun.s, doc).s, doc), node, {}) ELSE begun
      laid == LayoutFor(ready.s, ready.cx.doc)
      isAsking == (ready.cx.isSized \/ WebState(ready.s).hasAnchors) /\ WebIsActive(s, ready.cx.doc)
  IN IF isAsking THEN [s |-> laid.s, cx |-> [ready.cx EXCEPT !.sizes = laid.sizes]] ELSE ready
\* The registrations of @property rules by name, which count in the whole document (CSS Properties and Values §2.5).
CssRegistry(facts) ==
  LET Add(acc, fact) == WebFold(LAMBDA into, name : (name :> [syntax |-> fact.syntax, node |-> fact.node, inherits |-> fact.inherits, initial |-> fact.initial, base |-> fact.base]) @@ into, acc, fact.names) IN
  WebFold(Add, <<>>, SelectSeq(facts, LAMBDA one : one.k = "property"))
CssReadyFor(s, node, trees) ==
  LET near == trees \cup CssRootsOf(s, node, {})
      home == O(s, node).slots.doc
      shadows == IF WebState(s).hasShadows THEN SelectSeq(WebIncludingDescendants(s, home), LAMBDA one : WebIsShadowRoot(s, one)) ELSE <<>>
      roots == near \cup Range(shadows)
      kept == IF home \in DOMAIN WebState(s).laids THEN WebState(s).laids[home] ELSE Absent
      isKept == IF kept = Absent THEN FALSE ELSE near \subseteq DOMAIN kept.laid
      Of(state, all) == [all EXCEPT !.registered = WebSlotOr(state, home, "registered", <<>>), !.moves = MotionMoves(state), !.sizes = IF WebIsActive(state, home) THEN Absent ELSE <<>>]
      made == WebFold(LAMBDA acc, root : CssSheets(acc, root).s, s, SetToSeqFrom(roots, <<>>))
      doc == O(made, node).slots.doc
      view == CssViewOf(made, doc)
      page == WebPageOf(made, doc)
      icb == IF ~WebIsActive(made, doc) \/ page = 0 THEN Absent ELSE WebPageAt(made, page).icb
      held == IF icb = Absent THEN <<view[1], view[2]>> ELSE icb
      first == [root \in roots |-> CssLaidRoot(made, root, view, Absent)]
      Mixins(root) == LET around == SelectSeq(MotionTrees(made, root), LAMBDA one : one \in roots) IN [i \in DOMAIN around |-> CssMixinTable(CssFactsOf(first[around[i]]))] \o <<>>
      laid == IF \A root \in roots : ~first[root].isApplied THEN first ELSE [root \in roots |-> IF first[root].isApplied THEN CssLaidRoot(made, root, view, Mixins(root)) ELSE first[root]]
      main == IF doc \in roots THEN CssFactsOf(laid[doc]) ELSE <<>>
      registry == CssRegistry(ConcatMap(shadows, LAMBDA root : CssFactsOf(laid[root])) \o main)
  IN IF isKept THEN [s |-> s, cx |-> Of(s, kept)]
     ELSE [s |-> made, cx |-> Of(made, [laid |-> laid, view |-> view, icb |-> held, doc |-> doc, facts |-> main, registry |-> registry, registered |-> Absent, known |-> <<>>, anchors |-> <<>>, confines |-> <<>>, tries |-> <<>>, ties |-> <<>>, asker |-> Absent, naming |-> Absent, spaces |-> <<>>, tree |-> Absent, hidden |-> <<>>, env |-> Absent, starting |-> Absent, moves |-> Absent, sizes |-> Absent, isSized |-> CssHasSized(laid), schemes |-> IF page = 0 THEN <<>> ELSE CssSchemesTold(made, doc, page), isDark |-> IF page = 0 THEN WebSlotOr(made, doc, "isDark", FALSE) ELSE CssIsDarkAsked(made, doc)])]
\* The viewport of a document: a frame's is its element's box, whose zoom enlarges the whole page (CSS Viewport 1 §4).
CssViewOf(s, doc) == LET view == CssOwnView(s, doc) IN IF WebState(s).hasAliases THEN view \o AliasWords(s, doc, view) ELSE view
CssOwnView(s, doc) ==
  LET size == CssViewSize(s, doc)
      posture == IF WebState(s).posture = N("continuous") THEN <<>> ELSE <<N("device-posture:") \o WebState(s).posture>>
      top == WebPageAt(s, WebTopPage(s, WebPageOf(s, doc)))
      isActive == WebIsActive(s, doc)
      dense == CssDensity(s, doc)
  IN size \o posture \o (IF dense = OneNum THEN <<>> ELSE <<N("resolution:") \o CssNumberText(dense)>>) \o CreaseWords(s, doc) \o (IF ~isActive THEN <<>> ELSE IF top.isDocked THEN <<N("display-mode:picture-in-picture")>> ELSE IF top.unfull # Empty THEN <<N("display-mode:fullscreen")>> ELSE <<>>)
     \o (IF isActive THEN TasteWords(s, WebPageOf(s, doc)) \o CssSchemeWords(s, doc) ELSE IF WebSlotOr(s, doc, "isDark", FALSE) THEN <<N("prefers-color-scheme:dark")>> ELSE <<>>)
\* The device pixels in a pixel of a document, which the zoom of the elements around its frame multiplies (CSS Viewport 1 §4.1).
CssDensity(s, doc) ==
  LET page == WebPageAt(s, WebPageOf(s, doc))
      container == IF WebIsActive(s, doc) THEN page.container ELSE Null
      outer == O(s, container).slots.doc
      HasZoom(node) == IF WebIs(s, node, "Element") THEN FetchFind(WebLower(WebAttrOr(s, node, N("style"), <<>>)), N("zoom"), 1) # 0 ELSE FALSE
      isPlain == CssSheets(s, outer).v \o CssAdopted(s, outer) = <<>> /\ ~\E up \in Range(CssAncestors(s, container)) : HasZoom(up)
      laid == ViewOf(s, container)
      known == laid.cx.known
      target == [node |-> container, pseudo |-> <<>>]
  IN IF container = Null THEN OneNum ELSE IF isPlain THEN CssDensity(s, outer) ELSE IF target \notin DOMAIN known THEN CssDensity(s, outer) ELSE NumMul(known[target].used[N("-zoom")], CssDensity(s, outer))
\* A document that an image shows has its size as sides, and its link parameters as params.
CssViewSize(s, doc) ==
  LET sides == WebSlotOr(s, doc, "sides", Absent)
      page == WebPageAt(s, WebPageOf(s, doc))
      container == IF WebIsActive(s, doc) THEN IF page.container = Null THEN page.porter ELSE page.container ELSE Null
      Side(name, default) ==
        LET text == WebStyleFind(CssInlineOf(s, container), name)
            given == IF text = Absent THEN Absent ELSE CssPixels(text.value)
            n == WebParseInteger(WebAttrOr(s, container, name, <<>>))
        IN IF given # Absent THEN given ELSE IF n # Absent /\ n.k = "int" THEN NumFromInt(n.i) ELSE NumFromInt(default)
      bounds == IF WebIsActive(s, doc) THEN WebPageAt(s, WebPageOf(s, doc)).bounds ELSE Absent
      inline == CssInlineOf(s, container)
      outer == O(s, container).slots.doc
      IsBare(node) ==
        IF WebIs(s, node, "Document") THEN TRUE ELSE IF node # container /\ ~WebIsHtml(s, node, {N("html"), N("body"), N("div"), N("p")}) THEN FALSE
        ELSE WebAttrOrAbsent(s, node, N("hidden")) = Absent /\ (node = container \/ WebAttrOr(s, node, N("style"), <<>>) = <<>>)
      isPlain == ~WebIsHtml(s, container, WebLoaders) /\ CssSheets(s, outer).v \o CssAdopted(s, outer) = <<>> /\ (\A i \in DOMAIN inline : inline[i].name \in {N("width"), N("height")} /\ CssPixels(inline[i].value) # Absent) /\ \A up \in Range(CssAncestors(s, container)) : IsBare(up)
      laid == ViewOf(s, container)
      box == laid.own[1]
      zoom == LayoutValues(laid, container)[N("-zoom")]
      Room(units) == NumDiv(LayoutNum(units), zoom)
  IN IF sides # Absent THEN sides ELSE IF container = Null THEN IF bounds = Absent THEN TurnSize(s) ELSE <<NumFromInt(bounds[3]), NumFromInt(bounds[4])>>
     ELSE IF isPlain THEN <<Side(N("width"), 300), Side(N("height"), 150)>> ELSE IF laid.own = <<>> THEN <<PosZero, PosZero>>
     ELSE EmbedFitted(laid, container, <<Room(box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4]), Room(box.h - box.border[1] - box.border[3] - box.padding[1] - box.padding[3])>>)
CssPixels(text) == LET ts == CssTokensOf(text) IN IF Len(ts) = 1 /\ ts[1].t = "dimension" /\ WebLower(ts[1].v) = N("px") THEN StrToNum(ts[1].raw) ELSE Absent
CssInlineOf(s, node) == LET text == WebAttrOrAbsent(s, node, N("style")) IN IF text = Absent THEN <<>> ELSE CssInlineBlock(s, node, text)

\* The declarations that apply to a target, which is [node, pseudo]. Each match is [origin, depth, inline, layer,
\* spec, near, order, block], whose origin is 0 for the host's sheets, 1 for a hint and 2 for the page's.
CssNamesHost(simple) == \E i \in DOMAIN simple : (simple[i].k = "pseudo" /\ simple[i].name \in {"host", "host()", "host-context()"}) \/ (simple[i].k \in {"is", "not", "has"} /\ \E j \in DOMAIN simple[i].list : CssNamesHost(simple[i].list[j][Len(simple[i].list[j])].simple))
CssDepth(s, node) == LET root == WebRoot(s, node) IN IF WebIsShadowRoot(s, root) THEN 1 + CssDepth(s, O(s, root).slots.host) ELSE 0
CssAncestors(s, node) == IF node = Null THEN <<>> ELSE <<node>> \o CssAncestors(s, O(s, node).slots.parent)
CssSpan(s, node, above, count) == IF node = above THEN count ELSE IF node = Null THEN 0 ELSE CssSpan(s, O(s, node).slots.parent, above, count + 1)
\* The roots of an entry's first k scopes that a node is in, with the nearest first. The root of all is above.
CssTops(s, scopes, k, node, above) ==
  LET scope == scopes[k]
      ancestors == CssAncestors(s, node)
      outers == CssTops(s, scopes, k - 1, node, above)
      IsBelow(x, top) == \E i \in DOMAIN ancestors : ancestors[i] = x /\ \E j \in i..Len(ancestors) : ancestors[j] = top
      IsRoot(x) ==
        \E outer \in Range(outers) :
          /\ k = 1 \/ IsBelow(x, outer)
          /\ IF scope.from = <<>> THEN x = scope.home ELSE (WebIs(s, x, "Element") \/ WebIsShadowRoot(s, x)) /\ CssMatches(s, scope.from, x, outer)
      IsWithin(top) == scope.to = <<>> \/ \A x \in Range(ancestors) : IsBelow(x, top) => ~CssMatches(s, scope.to, x, top)
  IN IF k = 0 THEN <<above>> ELSE SelectSeq(ancestors, LAMBDA x : IsRoot(x) /\ IsWithin(x))
\* How many steps above a node its nearest scope is, or Absent where it's in none of the scopes.
CssScopeNear(s, entry, node, above) ==
  LET tops == SelectSeq(CssTops(s, entry.scopes, Len(entry.scopes), node, above), LAMBDA x : CssMatchesFrom(s, entry.parts, Len(entry.parts), node, x))
  IN IF tops = <<>> THEN Absent ELSE [near |-> CssSpan(s, node, tops[1], 0), top |-> tops[1]]
\* Whether a rule is for all custom highlights, and a target is one, after what leads the pseudo-elements of the rule.
CssIsForAll(given, lead, pseudo) == pseudo # <<>> /\ given = lead \o N("::highlight(*)") /\ FetchStarts(pseudo, N("::highlight("))
CssApplies(s, cx, target, entries, node, pseudo, base) ==
  LET root == WebRoot(s, node)
      top == IF WebIs(s, root, "Document") THEN WebDocumentElement(s, root) ELSE root
      isMorph == pseudo # <<>> /\ MorphIs(pseudo)
      Each(entry) ==
        LET near == IF entry.scopes = <<>> THEN Absent ELSE CssScopeNear(s, entry, node, top)
            isMatch == (IF isMorph THEN MorphFits(s, entry, node, pseudo) ELSE entry.pseudo = pseudo \/ CssIsForAll(entry.pseudo, <<>>, pseudo)) /\ (~entry.isStarting \/ cx.starting = target) /\ (IF entry.scopes = <<>> THEN CssMatchesFrom(s, entry.parts, Len(entry.parts), node, top) ELSE near # Absent)
        IN IF ~isMatch THEN <<>> ELSE IF entry.queries # <<>> /\ ~CssContained(s, IF entry.names = <<>> THEN cx ELSE [cx EXCEPT !.hidden = entry.names], entry.queries, IF target.pseudo = <<>> THEN WebFlatParent(s, target.node) ELSE target.node) THEN <<>>
           ELSE <<base @@ [spec |-> entry.spec, near |-> IF near = Absent THEN -100000 ELSE 0 - near.near, order |-> entry.order, block |-> entry.block, layer |-> entry.layer, inline |-> 0, base |-> entry.base, spaces |-> entry.spaces, tree |-> root, names |-> entry.names]>>
  IN ConcatMap(entries, Each)
CssContained(s, cx, queries, node) == \A i \in DOMAIN queries : CssContainerMet(s, cx, queries[i], node)
CssBase(origin, depth, laid) == [origin |-> origin, depth |-> depth, layers |-> laid.layers]
\* What a layout's pass over the page already knows of a target: its matches and its computed values.
CssKnown(cx, target) == IF target \in DOMAIN cx.known THEN cx.known[target] ELSE [matches |-> Absent, values |-> <<>>]
CssMatchesOf(s, cx, target) == LET known == CssKnown(cx, target).matches IN IF known # Absent THEN known ELSE CssMatchesFor(s, cx, target)
CssMatchesFor(s, cx, target) ==
  LET own == PseudoAllowed(target, CssMatchesAll(s, cx, target)) IN IF target \notin DOMAIN cx.tries THEN own ELSE IF cx.tries[target].try = Absent THEN own ELSE Append(own, FallMatch(cx.tries[target].try))
CssMatchesAll(s, cx, target) ==
  LET node == target.node
      slots == O(s, node).slots
      depth == CssDepth(s, node)
      root == WebRoot(s, node)
      own == cx.laid[root]
      shadow == WebShadowOf(s, node)
      slot == WebLink(s, node, "assigned")
      isHtml == slots.ns = WebHtmlNamespace
      isVisual == WebCharset(s, slots.doc) = "ISO-8859-8"
      tables == <<CssAnyEntries>> \o (IF isHtml THEN <<IF isVisual THEN CssVisualEntries ELSE CssHtmlEntries>> \o (IF WebIsHtmlDocument(s, slots.doc) THEN <<CssMarkupEntries>> ELSE <<>>) \o (IF WebMode(s, slots.doc) = "quirks" THEN <<CssQuirksEntries>> ELSE <<>>) ELSE IF slots.ns = WebSvgNamespace THEN <<CssSvgEntries>> ELSE <<>>) \o (IF isVisual /\ ~isHtml THEN <<CssVisualEntries>> ELSE <<>>)
      none == CssEmptyLaid
      hosted == SelectSeq(cx.laid[shadow].entries, LAMBDA entry : (entry.scopes # <<>> /\ CssNamesScope(<<<<entry.parts[Len(entry.parts)]>>>>)) \/ CssNamesHost(entry.parts[Len(entry.parts)].simple))
      hints == IF target.pseudo # <<>> THEN <<>> ELSE CssHints(s, node)
      inline == IF target.pseudo # <<>> THEN <<>> ELSE CssInlineOf(s, node)
      whole == [base |-> Absent, spaces |-> <<>>, tree |-> root, names |-> <<>>, spec |-> <<0, 0, 0>>, near |-> 0, order |-> 0, layer |-> <<>>]
  IN ConcatMap(tables, LAMBDA table : CssApplies(s, cx, target, CssForType(table, slots.local), node, target.pseudo, CssBase(0, 0, none)))
     \o CssApplies(s, cx, target, MorphEntries(s, target), node, target.pseudo, CssBase(0, 0, none))
     \o (IF isHtml THEN CssApplies(s, cx, target, CssHintsFor(s, node, slots.local), node, target.pseudo, CssBase(1, 0, none)) ELSE <<>>)
     \o (IF hints = <<>> THEN <<>> ELSE <<CssBase(1, 0, none) @@ [block |-> hints, inline |-> 0] @@ whole>>)
     \o CssApplies(s, cx, target, own.entries, node, target.pseudo, CssBase(2, depth, own))
     \o (IF shadow = Null \/ shadow \notin DOMAIN cx.laid THEN <<>> ELSE CssApplies(s, cx, target, hosted, shadow, target.pseudo, CssBase(2, 1 + (IF slot = Null THEN depth ELSE CssSlottedDepth(s, slot)), cx.laid[shadow])))
     \* A slot of a shadow tree is no slotted element itself, but what it holds is.
     \o (IF slot = Null \/ (WebIsSlot(s, node) /\ WebIsShadowRoot(s, root)) THEN <<>> ELSE CssSlottedOf(s, cx, target, slot))
     \o (IF WebIsShadowRoot(s, root) THEN CssPartsIn(s, cx, target, root, Range(WebSplit(WebAttrOr(s, node, N("part"), <<>>), 1, 1, <<>>))) ELSE <<>>)
     \o (IF inline = <<>> THEN <<>> ELSE <<CssBase(2, depth, none) @@ [block |-> inline, inline |-> 1] @@ whole>>)
\* The shadow tree of a slotted element comes after those that it's slotted into in the order of trees.
CssSlottedDepth(s, slot) == LET outer == WebLink(s, slot, "assigned") IN IF outer = Null THEN CssDepth(s, slot) ELSE CssSlottedDepth(s, outer)
CssSlottedOf(s, cx, target, slot) ==
  LET root == WebRoot(s, slot)
      entries == IF root \in DOMAIN cx.laid THEN SelectSeq(cx.laid[root].entries, LAMBDA entry : IF entry.element = Absent THEN FALSE ELSE entry.element.name = N("slotted") /\ (entry.pseudo = CssSimpleText(entry.element) \o target.pseudo \/ CssIsForAll(entry.pseudo, CssSimpleText(entry.element), target.pseudo))) ELSE <<>>
      fitting == SelectSeq(entries, LAMBDA entry : CssMatchesFrom(s, <<[comb |-> 32, simple |-> entry.element.host]>>, 1, target.node, target.node))
      outer == WebLink(s, slot, "assigned")
  IN CssApplies(s, cx, target, [i \in DOMAIN fitting |-> [fitting[i] EXCEPT !.pseudo = <<>>]], slot, <<>>, CssBase(2, CssDepth(s, slot), cx.laid[root]))
     \o (IF outer = Null THEN <<>> ELSE CssSlottedOf(s, cx, target, outer))
\* The rules for the parts of a host's shadow tree, and of the trees that those are forwarded to (CSS Shadow 1 §4).
\* What they read of an element, they read of the host.
CssPartFits(s, cx, target, root, host, names) ==
  LET Fits(entry) ==
        LET words == CssNoSpace(entry.element.args) IN
        entry.element.name = N("part") /\ (entry.pseudo = CssSimpleText(entry.element) \o target.pseudo \/ CssIsForAll(entry.pseudo, CssSimpleText(entry.element), target.pseudo)) /\ (\A i \in DOMAIN words : words[i].t = "ident" /\ words[i].v \in names)
        /\ \A i \in DOMAIN entry.states : CssMatchesSimple(s, entry.states[i], target.node, target.node)
      Asked(entry) == [entry EXCEPT !.pseudo = <<>>, !.block = [k \in DOMAIN @ |-> @[k] @@ [asker |-> host]] \o <<>>]
      fitting == IF names = {} \/ root \notin DOMAIN cx.laid THEN <<>> ELSE SelectSeq(cx.laid[root].entries, LAMBDA entry : IF entry.element = Absent THEN FALSE ELSE Fits(entry))
  IN [i \in DOMAIN fitting |-> Asked(fitting[i])] \o <<>>
\* The tree of a part has rules for it too, for the parts of its host.
CssPartsIn(s, cx, target, root, names) ==
  LET host == O(s, root).slots.host
      own == SelectSeq(CssPartFits(s, cx, target, root, host, names), LAMBDA entry : CssNamesHost(entry.parts[Len(entry.parts)].simple))
  IN CssApplies(s, cx, target, own, root, <<>>, CssBase(2, CssDepth(s, target.node), cx.laid[root])) \o CssPartsOf(s, cx, target, host, names)
CssPartsOf(s, cx, target, host, names) ==
  LET root == WebRoot(s, host)
      told == WebSplitOn(WebAttrOr(s, host, N("exportparts"), <<>>), 44)
      Sides(i) == LET sides == WebSplitOn(told[i], 58) IN [k \in DOMAIN sides |-> WebStrip(sides[k])]
      passed == {Sides(i) : i \in DOMAIN told}
      outer == {pair[Len(pair)] : pair \in {one \in passed : Len(one) \in {1, 2} /\ one[1] \in names /\ one[Len(one)] # <<>>}}
  IN CssApplies(s, cx, target, CssPartFits(s, cx, target, root, host, names), host, <<>>, CssBase(2, CssDepth(s, host), cx.laid[root]))
     \o (IF outer # {} /\ WebIsShadowRoot(s, root) THEN CssPartsOf(s, cx, target, O(s, root).slots.host, outer) ELSE <<>>)
\* Styles whose attr() and the like read the host that a part's rule is for.
\* Its naming is the property that random functions are of.
\* What reading a declaration that may win needs: the property that it's of, and where its names are looked up.
CssAsker(cx, one) ==
  LET d == one.d
      asker == IF "asker" \in DOMAIN d THEN d.asker ELSE Absent
      naming == IF d.from = Absent THEN d.name ELSE d.from.name
  IN IF cx.asker = asker /\ cx.naming = naming /\ cx.tree = one.tree /\ cx.hidden = one.names /\ cx.spaces = one.spaces THEN cx ELSE [cx EXCEPT !.hidden = one.names, !.spaces = one.spaces, !.asker = asker, !.naming = naming, !.tree = one.tree]
\* The document and element that random values are shared in.
CssSeed(cx, target) == [doc |-> IntUnits(cx.doc.id), own |-> <<47>> \o IntUnits(target.node.id) \o target.pseudo \o (IF cx.env = Absent THEN <<>> ELSE cx.env.path)]
\* The base value of a random-item()'s key, or Absent.
CssItemShare(s, cx, target, ts) ==
  LET key == CssKey(ts)
      number == CssAll([k |-> "type", name |-> "number", least |-> Absent, most |-> Absent], <<key.fixed>>)
      parts == CssPartsComputed(s, cx, target, <<>>, number, Absent)
  IN IF key = Absent THEN Absent ELSE IF key.fixed = Absent THEN CssDraw(key.way, CssSeed(cx, target)) ELSE IF number = Absent THEN Absent ELSE IF parts[1].t = "number" THEN CssShare(parts[1].n) ELSE Absent
CssAskerOf(cx, target) == IF cx.asker = Absent THEN target.node ELSE cx.asker
\* Sorts by importance, tree, style attribute, layer, specificity, scope and order (CSS Cascade 6 §2.1).
CssKeyOf(match, isImportant) == CssLevelOf(match, isImportant) \o match.spec \o <<match.near, match.order>>
CssLevelOf(match, isImportant) ==
  LET Flip(k) == IF isImportant THEN 0 - k ELSE k
      At(i) == CHOOSE k \in DOMAIN match.layers : match.layers[k] = SubSeq(match.layer, 1, i)
      rank == IF match.origin = 0 THEN IF isImportant THEN 6 ELSE 0 ELSE IF isImportant THEN 4 ELSE match.origin
  IN <<rank, Flip(0 - match.depth), match.inline>> \o [i \in DOMAIN match.layer |-> Flip(At(i))] \o <<Flip(1000000)>>
\* Whether a rule or an animation gives a target of a laid out page a value for a property.
CssIsDeclared(cx, target, name) ==
  LET matches == cx.known[target].matches IN (\E i \in DOMAIN matches : \E k \in DOMAIN matches[i].block : matches[i].block[k].name = name) \/ name \in MotionNamesOn(cx, target)
\* The declarations of any of the names, the winner first.
CssCandidates(matches, names) ==
  LET found == ConcatMap(matches, LAMBDA match : LET own == SelectSeq(match.block, LAMBDA d : d.name \in names) IN IF own = <<>> THEN own ELSE [one \in DOMAIN own |->
                 LET d == own[one] IN [d |-> d, match |-> match, base |-> match.base, spaces |-> match.spaces, tree |-> match.tree, names |-> match.names, depth |-> match.depth, order |-> match.order, key |-> CssKeyOf(match, d.important) \o <<one>>, origin |-> IF match.origin = 0 THEN 0 ELSE 2, layer |-> <<match.origin, match.depth, match.inline, match.layer>>]])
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
  LET matches == CssMatchesOf(s, cx, target)
      sides == CssWritingSides(s, cx, target)
  IN IF name \notin DOMAIN CssSiblings THEN {name}
     ELSE IF \A i \in DOMAIN matches : \A k \in DOMAIN matches[i].block : matches[i].block[k].name \notin CssSiblings[name] THEN {name}
     ELSE {name} \cup {other \in CssSiblings[name] : CssPhysical(other, sides) = name}
\* The logical names in the group of each name that has some.
CssSiblings ==
  LET groups == {WebStyles[name].group : name \in CssLogicalNames} \ {<<>>}
      Of(group) == {other \in CssLogicalNames : WebStyles[other].group = group}
  IN WebFold(LAMBDA acc, name : (name :> Of(WebStyles[name].group)) @@ acc, <<>>, SetToSeqFrom({name \in DOMAIN WebStyles : WebStyles[name].group \in groups}, <<>>))

\* Substitutes var() and the like (CSS Variables §3). The result is [ok, ts, loop], whose loop is the name where
\* the references closed a cycle.
CssFine(ts) == [ok |-> TRUE, ts |-> ts, loop |-> Absent]
\* A context outside of any custom function.
CssOutside(cx) == IF cx.env = Absent THEN cx ELSE [cx EXCEPT !.env = Absent]
CssUnfit(loop) == [ok |-> FALSE, ts |-> <<>>, loop |-> loop]
CssSubstituted(s, cx, target, ts, seen) ==
  WebFold(LAMBDA acc, token : IF ~acc.ok THEN acc ELSE LET one == CssSubstitute(s, cx, target, token, seen) IN IF ~one.ok THEN one ELSE IF Len(acc.ts) + Len(one.ts) > CssLongest THEN CssUnfit(Absent) ELSE CssFine(acc.ts \o one.ts), CssFine(<<>>), ts)
\* The most tokens of a value after substitution, which a browser may limit (CSS Variables §3.3).
CssLongest == 4096
CssSubstitute(s, cx, target, token, seen) ==
  LET name == WebLower(token.v)
      args == token.args
      commas == {i \in DOMAIN args : CssIsChar(args, i, 44)}
      comma == CHOOSE i \in commas : \A j \in commas : i <= j
      first == CssNoSpace(IF commas = {} THEN args ELSE SubSeq(args, 1, comma - 1))
      led == CssSubstituted(s, cx, target, first, seen)
      lead == CssNoSpace(CssUnbraced(IF CssHasSubstitution(first) THEN led.ts ELSE first))
      rest == CssTrim(SubSeq(args, comma + 1, Len(args)))
      fallback == IF commas = {} THEN CssUnfit(Absent) ELSE CssSubstituted(s, cx, target, CssUnbraced(rest), seen)
      inner == CssSubstituted(s, cx, target, args, seen)
      isVar == Len(lead) = 1 /\ lead[1].t = "ident" /\ WebIsCustomStyle(lead[1].v)
      own == CssNamedIn(cx.hidden, lead[1].v)
      value == CssCustomOf(s, cx, target, own, seen)
      parent == CssParentOf(s, target)
      Or(got) == IF got.ok THEN got ELSE IF got.loop # Absent THEN got ELSE IF CssIsMarkedValue(got) THEN CssTainted(fallback) ELSE fallback
      Marked(got) == CssMarkedAs(lead, got)
      braces == IF commas = {} THEN <<>> ELSE CssNoSpace(SubSeq(args, comma + 1, Len(args)))
      Word(one) ==
        LET whole == CssAll([k |-> "type", name |-> "integer", least |-> Absent, most |-> Absent], <<one>>) IN
        IF one.t \in {"ident", "string"} THEN one.v ELSE IF whole = Absent THEN Absent ELSE CssText(CssPartsComputed(s, cx, target, <<>>, whole, Absent))
      nth == IF "nth" \in DOMAIN token THEN token.nth ELSE 1
      options == CssSplit(SubSeq(args, comma + 1, Len(args)), 1, 1, <<>>)
      share == CssItemShare(s, cx, target, CssNoSpace(CssKeyArgs(CssUnbraced(CssTrim(led.ts)), N("ua-early-") \o cx.naming, nth, TRUE)))
      params == WebSlotOr(s, cx.doc, "params", <<>>)
      segment == IF Len(lead) = 0 THEN Absent ELSE IF lead[1].t = "ident" THEN CreaseEnv(s, cx.doc, lead) ELSE Absent
      isParam == IF Len(lead) # 1 THEN FALSE ELSE lead[1].v \in DOMAIN params
      words == LET list == CssNoSpace(inner.ts) IN [i \in DOMAIN list |-> Word(list[i])] \o <<>>
  IN CASE token.t \notin {"function", "block"} -> CssFine(<<token>>)
       [] token.t = "function" /\ name = N("var") -> Marked(IF isVar THEN Or(IF CssIsStill(cx.naming) /\ CssAreAnimated(value.ts) THEN CssUnfit(Absent) ELSE value) ELSE IF led.loop # Absent THEN led ELSE fallback)
       [] token.t = "function" /\ name = N("ident") -> IF ~inner.ok THEN inner ELSE IF cx.naming = Absent /\ CssHasRandom(inner.ts) THEN CssUnfit(Absent) ELSE IF words = <<>> \/ (\E i \in DOMAIN words : words[i] = Absent) THEN CssUnfit(Absent) ELSE IF \A i \in DOMAIN words : words[i] = <<>> THEN CssUnfit(Absent) ELSE LET made == CssFine(<<[t |-> "ident", v |-> FoldLeftSeq(words)]>>) IN CssMarkedAs(inner.ts, made)
       [] token.t = "function" /\ name = N("env") -> IF Len(lead) = 1 /\ lead[1].v \in {N("safe-area-inset-top"), N("safe-area-inset-right"), N("safe-area-inset-bottom"), N("safe-area-inset-left"), N("safe-area-max-inset-top"), N("safe-area-max-inset-right"), N("safe-area-max-inset-bottom"), N("safe-area-max-inset-left")} THEN CssFine(CssTokensOf(N("0px")))
            ELSE IF segment # Absent THEN CssFine(CssTokensOf(NumToString(segment) \o N("px"))) ELSE IF isParam THEN CssFine(params[lead[1].v]) ELSE fallback
       [] token.t = "function" /\ name = N("inherit") -> Marked(IF ~isVar THEN fallback ELSE IF cx.env # Absent THEN Or(CssAbove(s, cx, target, own, seen)) ELSE IF parent = Absent THEN Or(CssFirstCustom(s, cx, target, own)) ELSE Or(CssCustomOf(s, cx, parent, own, {})))
       [] token.t = "function" /\ name = N("attr") -> CssTainted(CssAttrValue(s, cx, target, IF CssHasSubstitution(first) THEN lead ELSE CssTrim(SubSeq(args, 1, IF commas = {} THEN Len(args) ELSE comma - 1)), fallback, commas # {}, seen, nth))
       [] token.t = "function" /\ name = N("if") -> CssIfValue(s, cx, target, args, seen)
       [] token.t = "function" /\ name = N("random-item") -> IF commas = {} \/ ~led.ok \/ cx.naming = Absent THEN CssUnfit(led.loop) ELSE IF share = Absent THEN CssUnfit(Absent) ELSE Marked(CssSubstituted(s, cx, target, CssUnbraced(CssTrim(options[NumToInt(MathFloor(NumMul(share, NumFromInt(Len(options))))) + 1])), seen))
       [] CssIsCall(token) -> CssCallValue(s, cx, target, token, seen)
       [] OTHER -> IF inner.ok THEN CssFine(<<[token EXCEPT !.args = inner.ts]>>) ELSE inner
\* Tokens that an attr() had a part in, which can't make addresses (CSS Values 5, attr() security).
\* So is the fallback of a value that one of those made invalid.
CssTainted(got) == IF got.ok THEN [got EXCEPT !.ts = [i \in DOMAIN @ |-> [isTainted |-> TRUE] @@ @[i]] \o <<>>] ELSE got @@ [isTainted |-> TRUE]
\* Tokens that a @keyframes rule had a part in, which mean nothing in the properties that can't be animated
\* (CSS Variables §2, "animation-tainted").
CssAnimated(got) == IF got.ok THEN [got EXCEPT !.ts = [i \in DOMAIN @ |-> [isAnimated |-> TRUE] @@ @[i]] \o <<>>] ELSE got
\* A value that others had a part in, with the marks of theirs.
CssMarkedAs(ts, got) == LET told == IF CssAreAnimated(ts) THEN CssAnimated(got) ELSE got IN IF CssAreTainted(ts) THEN CssTainted(told) ELSE told
CssAreAnimated(ts) == \E i \in DOMAIN ts : "isAnimated" \in DOMAIN ts[i] \/ (IF ts[i].t \in {"function", "block"} THEN CssAreAnimated(ts[i].args) ELSE FALSE)
CssIsStill(name) ==
  LET group == WebStyles[name].longhands IN
  IF name = Absent THEN FALSE ELSE IF name \notin DOMAIN WebStyles THEN FALSE ELSE IF group = <<>> THEN WebStyles[name].motion = "none" ELSE WebStyles[group[1]].motion = "none"
CssIsTainted(token) == "isTainted" \in DOMAIN token \/ (IF token.t \in {"function", "block"} THEN CssAreTainted(token.args) ELSE FALSE)
CssAreTainted(ts) == \E i \in DOMAIN ts : CssIsTainted(ts[i])
CssIsLeaking(ts, isIn, takesUrls) ==
  \E i \in DOMAIN ts :
    LET token == ts[i]
        isMarked == isIn \/ "isTainted" \in DOMAIN token
        name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
    IN CASE token.t = "url" -> isMarked
         [] token.t = "string" -> isMarked /\ takesUrls
         [] name \in {N("url"), N("src")} -> isMarked \/ CssAreTainted(token.args)
         [] token.t \in {"function", "block"} -> CssIsLeaking(token.args, isMarked, name \in {N("image-set"), N("-webkit-image-set"), N("image")})
         [] OTHER -> FALSE
\* The attribute that an attr() names in a sheet with namespaces: its own, and its local name with what follows, or nothing where there's no such name.
CssAttrAsked(given, spaces) ==
  LET bar == IF CssIsChar(given, 1, 124) THEN 1 ELSE IF CssIsChar(given, 2, 124) /\ given[1].t = "ident" THEN 2 ELSE 0
      prefix == IF bar = 2 THEN given[1].v ELSE <<>>
      isKnown == prefix = <<>> \/ prefix \in DOMAIN spaces
      isWell == isKnown /\ (IF bar = 0 \/ bar = Len(given) THEN bar = 0 ELSE given[bar + 1].t = "ident")
  IN [space |-> IF prefix = <<>> \/ ~isKnown THEN Null ELSE IF spaces[prefix] = <<>> THEN Null ELSE Str(spaces[prefix]), lead |-> IF isWell THEN CssNoSpace(SubSeq(given, bar + 1, Len(given))) ELSE <<>>]
CssAttrValue(s, cx, target, given, fallback, hasFallback, seen, nth) ==
  LET asked == CssAttrAsked(given, cx.spaces)
      space == asked.space
      lead == asked.lead
      kind == lead[2]
      isPlain == Len(lead) = 1
      isTyped == kind.t = "function" /\ (IF kind.t = "function" THEN WebLower(kind.v) = N("type") ELSE FALSE)
      isWord == kind.t = "ident" \/ CssIsChar(lead, 2, 37)
      isWell == IF lead = <<>> THEN FALSE ELSE lead[1].t = "ident" /\ (isPlain \/ (Len(lead) = 2 /\ (isTyped \/ isWord)))
      asker == CssAskerOf(cx, target)
      at == IF ~isWell THEN 0 ELSE WebAttrAt(s, asker, space, WebAttrName(s, asker, lead[1].v))
      attr == IF at = 0 THEN Absent ELSE O(s, asker).slots.attrs[at].value
      tokens == CssNoSpace(CssTokensOf(attr))
      \* No property has a name with a space.
      mark == N("attribute ") \o (IF space = Null THEN <<>> ELSE space.value \o <<32>>) \o lead[1].v
      read == IF mark \in seen THEN CssUnfit(mark) ELSE LET got == CssSubstituted(s, cx, target, CssTrim(CssTokensOf(attr)), seen \cup {mark}) IN IF ~CssHasRandom(got.ts) THEN got ELSE IF cx.naming = Absent THEN CssUnfit(Absent) ELSE [got EXCEPT !.ts = CssKeyedEarly(cx.naming, @, nth - 1, TRUE)]
      syntax == CssSyntaxOf(CssRawText(kind.args))
      unit == IF kind.t = "ident" THEN WebLower(kind.v) ELSE <<37>>
      isNumber == Len(tokens) = 1 /\ tokens[1].t = "number"
      Failed == IF hasFallback THEN fallback ELSE IF lead # <<>> /\ isPlain THEN CssFine(<<[t |-> "string", v |-> <<>>]>>) ELSE CssUnfit(Absent)
  IN CASE ~isWell \/ attr = Absent -> Failed
       [] isPlain \/ (IF isPlain THEN FALSE ELSE kind.t = "ident" /\ unit = N("raw-string")) -> CssFine(<<[t |-> "string", v |-> attr]>>)
       [] isTyped -> IF syntax = Absent THEN Failed ELSE IF ~read.ok THEN IF mark \in seen \/ read.loop \notin {Absent, mark} THEN read ELSE Failed ELSE IF syntax = Empty \/ CssAll(syntax, CssNoSpace(read.ts)) # Absent THEN IF syntax = Empty THEN read ELSE [read EXCEPT !.ts = [i \in DOMAIN @ |-> IF @[i].t = "dimension" THEN [@[i] EXCEPT !.v = WebLower(@)] ELSE @[i]] \o <<>>] ELSE Failed
       [] unit = N("number") -> IF isNumber THEN CssFine(tokens) ELSE Failed
       [] OTHER -> IF isNumber /\ (unit = <<37>> \/ unit \in DOMAIN CssBases) THEN CssFine(CssTokensOf(tokens[1].raw \o unit)) ELSE Failed
\* The branches of an if(): the first whose condition holds.
CssIfValue(s, cx, target, args, seen) ==
  LET parts == WebTokenSplit(args, 59)
      Colon(ts) == {i \in DOMAIN ts : CssIsChar(ts, i, 58)}
      At(ts) == CHOOSE i \in Colon(ts) : \A j \in Colon(ts) : i <= j
      Holds(ts) ==
        LET read == CssSubstituted(s, cx, target, SubSeq(ts, 1, At(ts) - 1), seen)
            head == CssNoSpace(CssKeyedEarly(cx.naming, read.ts, 0, TRUE))
        IN IF ~read.ok THEN FALSE ELSE IF Len(head) = 1 /\ CssIsWord(head, 1, N("else")) THEN TRUE ELSE CssCondition(head, LAMBDA token : CssIfTest(s, cx, target, token, seen)) = TRUE
      \* Whether an attr() had a part in what a condition reads, and so in the value that it chooses.
      IsMarked(ts) ==
        LET read == CssSubstituted(s, cx, target, SubSeq(ts, 1, At(ts) - 1), seen)
        IN CssAreTainted(read.ts) \/ \E asked \in CssAskedNames(read.ts, FALSE) : CssAreTainted(CssCustomOf(s, cx, target, CssNamedIn(cx.hidden, asked), seen).ts)
      From[i \in 1..(Len(parts) + 1)] ==
        IF i > Len(parts) THEN CssFine(<<>>) ELSE IF Colon(parts[i]) = {} THEN From[i + 1]
        ELSE LET rest == SubSeq(parts[i], At(parts[i]) + 1, Len(parts[i]))
                 got == IF Holds(parts[i]) THEN CssSubstituted(s, cx, target, SubSeq(rest, CssPast(rest, 1), Len(rest)), seen) ELSE From[i + 1]
             IN IF IsMarked(parts[i]) THEN CssTainted(got) ELSE got
  IN From[1]
\* A test of if(). One that reads a property that this value is a part of is false.
CssIfTest(s, cx, target, token, seen) ==
  LET inner == CssTrim(token.args)
      name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
      block == <<[t |-> "block", v |-> 40, args |-> inner]>>
      isLoop == \E asked \in CssAskedNames(<<token>>, FALSE) : LET got == CssCustomOf(s, cx, target, CssNamedIn(cx.hidden, asked), seen) IN ~got.ok /\ got.loop # Absent
  IN CASE name = N("style") -> IF isLoop THEN FALSE ELSE CssStyleQuery(s, cx, target, inner)
       [] name = N("media") -> CssMediaMet(CssMediaQueriesIn(inner, cx.view)) \/ CssMediaMet(CssMediaQueriesIn(block, cx.view))
       [] name = N("supports") -> (CssSupports(block, [CssContext EXCEPT !.isQuirky = WebMode(s, cx.doc) = "quirks"]))
       [] token.t = "block" /\ token.v = 40 -> CssCondition(CssNoSpace(inner), LAMBDA one : CssIfTest(s, cx, target, one, seen))
       [] OTHER -> Empty
\* The custom properties that the style() conditions of tokens read.
CssAskedNames(ts, isIn) ==
  UNION {CASE ts[i].t = "ident" -> IF isIn /\ WebIsCustomStyle(ts[i].v) THEN {ts[i].v} ELSE {}
           [] ts[i].t \in {"function", "block"} -> CssAskedNames(ts[i].args, isIn \/ (ts[i].t = "function" /\ (IF ts[i].t = "function" THEN WebLower(ts[i].v) = N("style") ELSE FALSE)))
           [] OTHER -> {} : i \in DOMAIN ts}
WebTokenSplit(ts, c) == CssSplitAt(ts, c, 1, 1, <<>>)
CssSplitAt(ts, c, start, i, acc) ==
  IF i > Len(ts) THEN Append(acc, SubSeq(ts, start, i - 1)) ELSE IF CssIsChar(ts, i, c) THEN CssSplitAt(ts, c, i + 1, i + 1, Append(acc, SubSeq(ts, start, i - 1))) ELSE CssSplitAt(ts, c, start, i + 1, acc)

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
\* A custom property's registration [syntax, node, inherits, initial, base], or Absent.
CssRegistration(cx, name) == IF name \in DOMAIN cx.registered THEN cx.registered[name] ELSE IF name \in DOMAIN cx.registry THEN cx.registry[name] ELSE Absent
\* The units of the viewport, which CSS can't change.
CssViewUnits == {start \o side : start \in {<<118>>, N("sv"), N("lv"), N("dv")}, side \in {<<119>>, <<104>>, <<105>>, <<98>>, N("min"), N("max")}}
\* Whether tokens are a value of a syntax that means the same on every element.
CssIsInitial(syntax, tokens) ==
  LET ts == CssTrim(tokens)
      parts == CssAll(syntax, CssNoSpace(ts))
      isWide == Len(ts) = 1 /\ (IF Len(ts) = 1 THEN CssIsWide(ts[1]) ELSE FALSE)
  IN IF CssHasSubstitution(ts) \/ CssIsBroken(ts) \/ isWide THEN FALSE ELSE IF syntax = Empty THEN TRUE ELSE IF parts = Absent \/ CssHasCall(ts, CssAnchorCalls) THEN FALSE
     ELSE CssPartUnits(parts) \subseteq DOMAIN CssAbsolute \cup CssViewUnits \cup {<<>>, <<37>>}
CSS_registerProperty(s, this, a) ==
  LET rule == a[1]
      name == rule["name"].value
      syntax == rule["syntax"].value
      node == CssSyntaxOf(syntax)
      initial == IF "initialValue" \in DOMAIN rule THEN CssTokensOf(rule["initialValue"].value) ELSE Absent
      doc == WebPage(s).document
      known == WebSlotOr(s, doc, "registered", <<>>)
  IN CASE ~WebIsCustomStyle(name) -> WebThrow(s, "SyntaxError")
       [] name \in DOMAIN known -> WebThrow(s, "InvalidModificationError")
       [] node = Absent -> WebThrow(s, "SyntaxError")
       [] initial # Absent /\ (IF initial = Absent THEN FALSE ELSE ~CssIsInitial(node, initial)) -> WebThrow(s, "SyntaxError")
       [] OTHER -> Ok(SetSlots(s, doc, [registered |-> (name :> [syntax |-> syntax, node |-> node, inherits |-> rule["inherits"] = True, initial |-> IF initial = Absent THEN Absent ELSE CssRawText(CssTrim(initial)), base |-> Absent]) @@ known]), Undefined)
\* The element's own properties that a value with these units depends on (CSS Properties and Values §2.7.1). The draft names only the sizes, but
\* the size of a letter also depends on what decides its font.
CssTokenUnits(ts) == UNION {IF ts[i].t = "dimension" THEN {WebLower(ts[i].v)} ELSE IF ts[i].t \in {"function", "block"} THEN CssTokenUnits(ts[i].args) ELSE {} : i \in DOMAIN ts}
CssOwnSizes(units, isRoot) ==
  LET lines == IF isRoot THEN {N("lh"), N("rlh")} ELSE {N("lh")}
      fonts == lines \cup {N("em"), N("ex"), N("cap"), N("ch"), N("ic")} \cup (IF isRoot THEN {N("rem"), N("rex"), N("rcap"), N("rch"), N("ric")} ELSE {})
      letters == fonts \ {N("em"), N("rem")}
  IN (IF units \cap fonts = {} THEN {} ELSE {N("font-size")}) \cup (IF units \cap letters = {} THEN {} ELSE CssFontAffecting \cup {N("writing-mode"), N("text-orientation")}) \cup (IF units \cap lines = {} THEN {} ELSE {N("line-height")})
\* A custom property's initial value.
CssFirstCustom(s, cx, target, name) ==
  LET known == CssRegistration(cx, name) IN
  IF known = Absent THEN CssUnfit(Absent) ELSE IF known.initial = Absent THEN CssUnfit(Absent) ELSE CssTyped(s, cx, target, known.node, CssTokensOf(known.initial), known.base)
\* A custom property's value as [ok, ts, loop].
CssCustomOf(s, cx, target, name, seen) ==
  LET known == CssRegistration(cx, name)
      matches == CssMatchesOf(s, cx, target)
      parent == CssParentOf(s, target)
      node == IF known = Absent THEN Empty ELSE known.node
      Initial == CssFirstCustom(s, cx, target, name)
      Inherited == IF parent = Absent THEN Initial ELSE CssCustomOf(s, cx, parent, name, {})
      isInherited == IF known = Absent THEN TRUE ELSE known.inherits
      Unset == IF isInherited THEN Inherited ELSE Initial
      candidates == CssCandidates(matches, {name})
      Result(won) ==
        LET keyed == IF node = Empty THEN won.ts ELSE CssKeyed(name, won.ts)
            read == CssTyped(s, cx, target, node, keyed, won.base)
            typed == CssMarkedAs(won.ts, read)
            given == IF node = Empty THEN Absent ELSE CssAll(node, CssNoSpace(keyed))
            sizes == IF given = Absent THEN {} ELSE CssOwnSizes(CssTokenUnits(won.ts), target = CssRootOf(cx, s))
            \* The property in a cycle that the size of this element's font or lines leads to first, or Absent.
            Tied(size) ==
              LET sized == CssCandidates(matches, {size})
                  d == sized[1].d
                  ts == CssTokensOf(IF d.from = Absent THEN d.value ELSE d.from.value)
                  got == CssSubstituted(s, cx, target, ts, seen \cup {name, size})
              IN IF sized = <<>> THEN Absent ELSE IF ~CssHasSubstitution(ts) \/ got.ok THEN Absent ELSE got.loop
            ties == {Tied(size) : size \in sizes}
        IN
        CASE won = Absent -> Unset
          [] ~won.ok /\ won.loop # Absent /\ won.loop # name -> [ok |-> FALSE, ts |-> <<>>, loop |-> won.loop]
          [] ~won.ok -> IF node = Empty THEN CssUnfit(Absent) ELSE Unset
          [] node # Empty /\ CssIsLeaking(won.ts, FALSE, FALSE) -> Unset
          [] won.word = N("initial") -> Initial [] won.word = N("inherit") -> Inherited [] won.word # <<>> -> Unset
          [] sizes \cap seen # {} -> CssUnfit(CHOOSE size \in sizes \cap seen : TRUE)
          [] ties \cap seen # {} -> CssUnfit(CHOOSE one \in ties \cap seen : TRUE)
          [] name \in ties -> Unset
          [] ~typed.ok -> Unset
          [] OTHER -> IF node = Empty /\ "text" \in DOMAIN won THEN [text |-> won.text] @@ typed ELSE typed
      steady == IF CssIsCyclic(matches, name) THEN IF node = Empty THEN CssUnfit(Absent) ELSE Unset ELSE Result(CssCustomSettled(s, cx, target, candidates, seen \cup {name}))
      Of(got) == TweenOf(s, cx, target, name, node, IF got.ok THEN CssRawText(got.ts) ELSE Empty)
      KeyOf(key) == Result(CssCustomSettled(s, cx, target, <<MotionRival(key.d)>> \o candidates, seen \cup {name}))
      Step(under, move) ==
        LET keys == MotionPicked(move, {name})
            given == [i \in DOMAIN keys |-> keys[i] @@ [value |-> Of(KeyOf(keys[i]))]] \o <<>>
        IN MotionBlend(name, node, move, given, under)
      moves == MotionWinning(name, MotionOn(cx, target, name), candidates)
      \* An animation whose frames say it all hides the value beneath it, with its marks. A transition ends in that value.
      isMarked == WebFold(LAMBDA acc, move : LET keys == MotionPicked(move, {name}) IN (acc /\ (move.isFirm \/ MotionIsOpen(keys))) \/ \E k \in DOMAIN keys : CssAreTainted(KeyOf(keys[k]).ts), CssAreTainted(steady.ts), moves)
      moved == TweenShown(s, cx, target, name, node, WebFold(Step, Of(steady), moves))
  IN IF cx.env # Absent THEN CssLocalOf(s, cx, target, name, seen) ELSE IF name \in seen THEN CssUnfit(name) ELSE IF moves = <<>> THEN steady ELSE IF moved = Empty THEN CssUnfit(Absent)
     ELSE LET fine == CssFine(CssTokensOf(moved))
              shown == IF CssAreAnimated(steady.ts) \/ \E i \in DOMAIN moves : moves[i].isKeyed THEN CssAnimated(fine) ELSE fine
          IN IF isMarked THEN CssTainted(shown) ELSE shown
CssCustomSettled(s, cx, target, candidates, seen) ==
  LET written == CssTokensOf(Head(candidates).d.value)
      read == CssSubstituted(s, CssAsker(cx, Head(candidates)), target, CssKeyedEarly(Head(candidates).d.name, written, 0, FALSE), seen)
      got == IF "isTainted" \in DOMAIN Head(candidates).d THEN CssTainted(read) ELSE read
      bare == CssTrim(got.ts)
      word == IF got.ok /\ Len(bare) = 1 THEN IF CssIsWide(bare[1]) THEN WebLower(bare[1].v) ELSE <<>> ELSE <<>>
  IN IF candidates = <<>> THEN Absent ELSE IF "param" \in DOMAIN Head(candidates).d THEN CssParameterSettled(s, cx, target, Head(candidates), seen) ELSE IF word \in CssRollbacks THEN CssCustomSettled(s, cx, target, CssRolledBack(candidates, word), seen) ELSE got @@ [word |-> word, base |-> Head(candidates).base] @@ (IF CssHasSubstitution(written) THEN <<>> ELSE [text |-> Head(candidates).d.value])
CssTyped(s, cx, target, node, ts, base) ==
  LET parts == IF CssHasCall(ts, CssAnchorCalls) THEN Absent ELSE CssAll(node, CssNoSpace(ts)) IN
  IF node = Empty THEN CssFine(CssTrim(ts)) ELSE IF parts = Absent THEN CssUnfit(Absent) ELSE CssFine(CssTokensOf(CssText(CssPartsComputed(s, cx, target, IF cx.env = Absent THEN <<>> ELSE cx.env.root, parts, IF base = Absent THEN WebBaseUrl(s, cx.doc) ELSE base))))
CssCustomText(s, cx, target, name) == LET got == CssCustomOf(s, cx, target, name, {}) IN IF got.ok THEN IF "text" \in DOMAIN got THEN got.text ELSE CssRawText(got.ts) ELSE Absent
\* What is left of the candidates after the first one gives way to them (CSS Cascade 5 §7.3).
CssRolledBack(candidates, word) ==
  LET first == Head(candidates) IN
  CASE word = N("revert") -> SelectSeq(candidates, LAMBDA one : one.origin < first.origin)
    \* An important one also takes back what's between the two levels of its layer, but for the style attribute's.
    [] word = N("revert-layer") -> LET isDeep == first.match.inline = 0 /\ first.d.important IN
         SelectSeq(candidates, LAMBDA one : IF isDeep THEN LexLess(one.key, CssLevelOf(first.match, FALSE)) ELSE one.layer # first.layer)
    [] OTHER -> SelectSeq(candidates, LAMBDA one : one.layer # first.layer \/ one.order # first.order)
CssRollbacks == {N("revert"), N("revert-layer"), N("revert-rule")}
\* The declaration that counts as [name, value, base] after substitution, where unset stands for a value that
\* isn't valid, or Absent.
CssSettled(s, cx, target, candidates) ==
  LET first == Head(candidates)
      value == CssDeclaredValue(s, cx, target, first)
  IN IF candidates = <<>> THEN Absent ELSE IF value \in CssRollbacks THEN CssSettled(s, cx, target, CssRolledBack(candidates, value)) ELSE [name |-> first.d.name, value |-> value, base |-> first.base]
\* Whether a page's own declaration counts, once those that give way to earlier ones have.
CssIsAuthored(s, cx, target, candidates) ==
  IF candidates = <<>> THEN FALSE ELSE
  LET value == CssDeclaredValue(s, cx, target, Head(candidates))
  IN IF value \in CssRollbacks THEN CssIsAuthored(s, cx, target, CssRolledBack(candidates, value)) ELSE Head(candidates).origin # 0
CssDeclaredValue(s, cx, target, won) ==
  LET d == won.d
      hasFrom == d.from # Absent
      ts == CssTokensOf(IF hasFrom THEN d.from.value ELSE d.value)
      isPlain == ~CssHasSubstitution(ts)
      got == CssSubstituted(s, CssAsker(cx, won), target, CssKeyedEarly(IF hasFrom THEN d.from.name ELSE d.name, ts, 0, FALSE), {d.name} \cap {N("font-size"), N("line-height")})
      whole == WebStyleValue(IF hasFrom THEN d.from.name ELSE d.name, got.ts)
      one == IF whole = Absent THEN Absent ELSE WebStyleFind(whole, d.name)
        Exact(given) == IF "exact" \in DOMAIN given THEN IF given.exact = Absent THEN given.value ELSE given.exact ELSE given.value
      text == IF isPlain THEN IF hasFrom THEN CssSystemFont(d.name) ELSE Exact(d) ELSE IF ~got.ok \/ CssIsLeaking(got.ts, FALSE, FALSE) THEN N("unset") ELSE IF one = Absent THEN N("unset") ELSE Exact(one)
  IN IF "asker" \in DOMAIN d /\ FetchFind(text, N("sibling-"), 1) # 0 THEN CssRawText(CssUncounted(CssTokensOf(text))) ELSE text
\* Tokens whose tree counting functions are 0, as they are for an element of a shadow tree below the style sheet's
\* (CSS Values 5 §9).
CssUncounted(ts) ==
  [i \in DOMAIN ts |->
     LET token == ts[i]
         name == IF token.t = "function" THEN WebLower(token.v) ELSE <<>>
     IN CASE name \in {N("sibling-index"), N("sibling-count")} -> CssTokensOf(<<48>>)[1]
          [] token.t \in {"function", "block"} -> [token EXCEPT !.args = CssUncounted(token.args)]
          [] OTHER -> token] \o <<>>
\* The names that a value's own var() functions refer to, but for those in fallbacks, and whether a name leads to
\* itself through them.
CssRefs(ts) ==
  UNION {LET token == ts[i]
             args == CssNoSpace(token.args)
         IN IF token.t = "function" /\ WebLower(token.v) \in CssSubstitutions \ {N("var")} THEN {} ELSE IF token.t = "function" /\ WebLower(token.v) = N("var") THEN IF CssIsType(args, 1, "ident") THEN {args[1].v} ELSE {}
            ELSE IF token.t \in {"function", "block"} THEN CssRefs(token.args) ELSE {} : i \in DOMAIN ts}
CssRefsOf(matches, name) == LET candidates == CssCandidates(matches, {name}) IN IF candidates = <<>> THEN {} ELSE {CssNamedIn(candidates[1].names, one) : one \in CssRefs(CssTokensOf(candidates[1].d.value))}
CssReach(matches, names, done) == IF names \subseteq done THEN done ELSE CssReach(matches, UNION {CssRefsOf(matches, name) : name \in names \ done}, done \cup names)
CssIsCyclic(matches, name) == LET refs == CssRefsOf(matches, name) IN refs # {} /\ name \in CssReach(matches, refs, {})

\* Computed values. The parent that a target inherits from is Absent for the root.
CssParentOf(s, target) ==
  LET up == WebFlatParent(s, target.node)
      parent == IF up # Null /\ WebIsShadowRoot(s, up) THEN O(s, up).slots.host ELSE up
  IN IF target.pseudo # <<>> THEN [target EXCEPT !.pseudo = IF MorphIs(@) THEN MorphOuter(s, target.node, @) ELSE PseudoOuter(@)] ELSE IF parent = Null THEN Absent ELSE IF WebIs(s, parent, "Element") THEN [node |-> parent, pseudo |-> IF SkipIsSlotted(s, parent, target.node) THEN DetailsContent ELSE <<>>] ELSE IF "borne" \in DOMAIN O(s, target.node).slots THEN [node |-> O(s, target.node).slots.borne, pseudo |-> <<>>] ELSE Absent
CssRootOf(cx, s) == [node |-> WebDocumentElement(s, cx.doc), pseudo |-> <<>>]
CssComputed(s, cx, target, given) ==
  LET name == CssPhysicalName(s, cx, target, given)
      candidates == CssCandidates(CssMatchesOf(s, cx, target), IF name \in {N("writing-mode"), N("direction")} THEN {name} ELSE CssSameNames(s, cx, target, name))
      plain == CssValued(s, cx, target, name, CssSettled(s, cx, target, candidates))
      steady == IF WebState(s).smiling = <<>> THEN plain ELSE SmilComputed(s, cx, target, name, plain, candidates)
      known == CssKnown(cx, target).values
      moves == MotionOn(cx, target, name)
  IN IF cx.env # Absent THEN CssComputed(s, CssOutside(cx), target, given) ELSE IF name \in DOMAIN known THEN known[name]
     ELSE IF GateIsStyled(s, target) THEN GateStyle(s, cx, target, name, candidates)
     ELSE IF moves = <<>> THEN steady ELSE MotionComputed(s, cx, target, name, candidates, moves, steady)
\* The computed value for the declaration that won.
CssValued(s, cx, target, name, won) ==
  LET parent == PseudoHeir(s, target, name)
      isPassed == PseudoIsPassed(target, name)
      base == WebBaseUrl(s, cx.doc)
      \* In quirks mode, the initial color of a table is that of the body (Quirks Mode §3.12).
      isOfBody == name = N("color") /\ (IF name = N("color") /\ target.pseudo = <<>> THEN WebMode(s, cx.doc) = "quirks" /\ WebIsHtml(s, target.node, {N("table")}) /\ WebBody(s, cx.doc) # Null ELSE FALSE)
      Initial == IF isOfBody THEN CssComputed(s, cx, [node |-> WebBody(s, cx.doc), pseudo |-> <<>>], name) ELSE CssComputedText(s, cx, target, name, CssInitialOf(name), base)
      Inherited == IF parent = Absent THEN IF isPassed /\ name = N("color") THEN N("currentcolor") ELSE Initial
                   ELSE IF (IF parent \in DOMAIN cx.ties THEN name \in DOMAIN cx.ties[parent] ELSE FALSE) THEN cx.ties[parent][name] ELSE CssComputed(s, cx, parent, name)
      Unset == IF isPassed \/ WebStyles[name].isInherited THEN Inherited ELSE Initial
  IN CASE won = Absent -> Unset
       [] won.value = N("initial") -> Initial
       [] won.value = N("inherit") -> Inherited
       [] won.value \in WebStyleWide -> Unset
       [] name \in AnchorNamed /\ AnchorIsNamed(won.value) /\ CssComputed(s, cx, target, N("position")) \notin {N("absolute"), N("fixed")} -> CssComputedText(s, cx, target, name, AnchorText(won.value, Absent, name), base)
       [] OTHER -> CssComputedText(s, cx, target, name, won.value, IF won.base = Absent THEN base ELSE won.base)
CssSystemFont(name) == IF name = N("font-size") THEN N("13px") ELSE IF name = N("font-family") THEN N("system-ui") ELSE CssInitialOf(name)
CssPartsOfText(name, text) == LET parts == CssAll(WebStyles[name].syntax, CssNoSpace(CssTokensOf(text))) IN IF WebStyles[name].syntax = Absent THEN Absent ELSE parts
CssComputedText(s, cx, target, name, text, base) ==
  LET parts == CssPartsOfText(name, text)
      computed == CssPartsComputed(s, cx, target, name, parts, base)
  IN IF parts = Absent THEN text ELSE CssText(CssShortest(name, CssAdjusted(s, cx, target, name, computed)))
\* The units in parts, which tell what a value depends on.
CssTreeUnits(node) == CASE node.k = "num" -> IF node.unit = Absent THEN {} ELSE {node.unit} [] node.k = "channel" -> {CssChannelKey(node.v)} [] node.k = "part" -> {CssAnchorKey} \cup CssPartUnits(node.part.args) [] node.k \in {"negate", "invert"} -> CssTreeUnits(node.item) [] OTHER -> (UNION {CssTreeUnits(node.items[i]) : i \in DOMAIN node.items}) \cup (IF node.k = "call" THEN IF node.name = N("random") THEN {CssChannelKey(node.name)} ELSE {} ELSE {})
CssPartUnits(parts) ==
  UNION {CASE parts[i].t = "number" -> {parts[i].unit} [] parts[i].t = "math" -> CssTreeUnits(parts[i].tree) [] parts[i].t \in {"function", "block"} -> CssPartUnits(parts[i].args)
          [] parts[i].t = "tint" -> CssTintUnits(parts[i]) [] parts[i].t = "word" -> IF parts[i].v \in CssAccentWords THEN {CssAccentKey} ELSE {} [] OTHER -> {} : i \in DOMAIN parts}
CssTintUnits(tint) ==
  LET Of(part) == IF part = Absent THEN {} ELSE CssPartUnits(<<part>>) IN
  Of(tint.from) \cup CssPartUnits(tint.args) \cup Of(tint.alpha) \cup UNION {IF tint.k = "mix" THEN Of(tint.list[i].color) \cup Of(tint.list[i].share) ELSE Of(tint.list[i]) : i \in DOMAIN tint.list}
CssPixelsOf(text) == StrToNum(SubSeq(text, 1, Len(text) - 2))
CssFontSize(s, cx, target) == IF target = Absent THEN NumFromInt(16) ELSE CssPixelsOf(CssComputed(s, cx, target, N("font-size")))
CssLineHeight(s, cx, target) ==
  LET text == CssComputed(s, cx, target, N("line-height"))
      size == CssFontSize(s, cx, target)
      ts == CssTokensOf(text)
      families == CssComputed(s, cx, target, N("font-family"))
      faces == N("-faces") :> FontFacesFor(s, cx, target, FontFamilies(families))
  IN IF text = N("normal") THEN LayoutNum(LayoutFont(faces @@ (N("font-size") :> CssComputed(s, cx, target, N("font-size"))) @@ (N("font-family") :> families) @@ (N("line-height") :> text)).line) ELSE IF ts[1].t = "number" THEN NumMul(size, StrToNum(ts[1].raw)) ELSE StrToNum(ts[1].raw)
CssRelativeUnits == WebLengthUnits \ {N("px"), N("cm"), N("mm"), N("q"), N("in"), N("pt"), N("pc")}
\* The properties whose font-relative units are of the parent's font (CSS Values 4 §6.1).
CssFontAffecting == {name \in DOMAIN WebStyles : WebStyles[name].longhands = <<>> /\ ((Len(name) > 5 /\ SubSeq(name, 1, 5) = N("font-")) \/ name \in {N("math-style"), N("math-depth")})}
\* How tall a line is by the initial styles.
CssInitialLine == NumFromInt(17)
CssUnitSize(s, cx, target, name, unit) ==
  LET isFont == name \in CssFontAffecting
      own == IF isFont THEN CssParentOf(s, target) ELSE target
      isTop == CssRootOf(cx, s).node = target.node /\ target.pseudo = <<>>
      root == IF isTop /\ (isFont \/ (name = N("line-height") /\ unit = N("rlh"))) THEN Absent ELSE CssRootOf(cx, s)
      lined == IF isFont \/ name = N("line-height") THEN CssParentOf(s, target) ELSE target
      Part(of, face) == NumMul(CssFontSize(s, cx, of), FontShare(s, cx, of, face))
      Share(n) == NumDiv(n, NumFromInt(100))
      \* A drop-down box has lines of its own, which its units don't tell.
      Line(of) ==
        IF of = Absent THEN CssInitialLine ELSE IF of.pseudo # <<>> THEN CssLineHeight(s, cx, of) ELSE IF ~PickIsMenu(s, cx, of.node) THEN CssLineHeight(s, cx, of)
        ELSE CssLineHeight(s, [isUnfit |-> TRUE] @@ (IF of \in DOMAIN cx.known THEN [cx EXCEPT !.known[of].values = <<>>] ELSE cx), of)
      tail == IF Len(unit) > 2 /\ unit[1] \in {99, 115, 108, 100} THEN SubSeq(unit, IF unit[1] = 99 THEN 3 ELSE 2, Len(unit)) ELSE unit
      isTall == CssWritingSides(s, cx, target).isTall
  IN CASE unit = N("em") -> CssFontSize(s, cx, own) [] unit \in {N("ex"), N("ch"), N("cap"), N("ic")} -> Part(own, unit)
       [] unit = N("rem") -> CssFontSize(s, cx, root) [] unit \in {N("rex"), N("rch"), N("rcap"), N("ric")} -> Part(root, Tail(unit))
       [] unit = N("lh") -> Line(lined) [] unit = N("rlh") -> Line(root)
       [] unit \in {N("cqw"), N("cqh"), N("cqi"), N("cqb"), N("cqmin"), N("cqmax")} -> Share(CssContainerUnit(s, cx, target, unit))
       [] tail \in {N("vw"), <<119>>} -> Share(cx.icb[1]) [] tail \in {N("vh"), <<104>>} -> Share(cx.icb[2])
       [] tail \in {N("vi"), <<105>>} -> Share(cx.icb[IF isTall THEN 2 ELSE 1]) [] tail \in {N("vb"), <<98>>} -> Share(cx.icb[IF isTall THEN 1 ELSE 2])
       [] tail \in {N("vmin"), N("min")} -> Share(MathMin2(cx.icb[1], cx.icb[2])) [] OTHER -> Share(MathMax2(cx.icb[1], cx.icb[2]))
\* An element's place among its siblings, and their number (CSS Values 5 §9).
CssTreeCounts(s, target) ==
  LET parent == O(s, target.node).slots.parent
      list == IF parent = Null THEN <<target.node>> ELSE WebElementChildren(s, parent)
  IN
  (CssChannelKey(N("sibling-index()")) :> NumFromInt(CHOOSE i \in DOMAIN list : list[i] = target.node)) @@ (CssChannelKey(N("sibling-count()")) :> NumFromInt(Len(list)))
\* The color schemes that a page's meta elements tell (HTML, the color-scheme metadata name), as words.
CssSchemesTold(s, doc, page) ==
  LET seen == WebPageAt(s, page).schemers
      Parts(element) == IF WebLower(WebAttrOr(s, element, N("name"), <<>>)) # N("color-scheme") THEN Absent ELSE CssAll(WebStyles[N("color-scheme")].syntax, CssNoSpace(CssTokensOf(WebAttrOr(s, element, N("content"), <<>>))))
      told == IF seen = {} THEN <<>> ELSE SelectSeq(WebDescendants(s, doc), LAMBDA node : IF node \in seen THEN Parts(node) # Absent ELSE FALSE)
  IN IF told = <<>> THEN <<>> ELSE WebSplit(CssText(Parts(told[1])), 1, 1, <<>>)
\* The used color scheme of a list of schemes (CSS Color Adjustment 1 §2.2).
CssIsDarkUsed(schemes, isDark) == N("dark") \in Range(schemes) /\ (isDark \/ N("light") \notin Range(schemes))
\* Whether an element asks the document that it embeds to be dark. An element and a page that tell no scheme pass on what they are asked for
\* (https://github.com/w3c/csswg-drafts/issues/7493).
CssIsDarkIn(ready, target) ==
  LET isPassed == ready.cx.schemes \in {<<>>, <<N("normal")>>} /\ CssComputed(ready.s, ready.cx, target, N("color-scheme")) = N("normal")
  IN IF isPassed THEN ready.cx.isDark ELSE CssSchemeOf(ready.s, ready.cx, target) = 2
\* Whether a document is asked to be dark: by an override of the user's preference, in a frame by the frame's element, or in an SVG image by what
\* shows the image.
CssIsDarkAsked(s, doc) ==
  LET page == WebPageOf(s, doc)
      taste == IF WebState(s).tastes = <<>> THEN Absent ELSE TasteAt(s, page, "colorScheme")
      container == IF WebIsActive(s, doc) THEN WebPageAt(s, page).container ELSE Null
  IN IF "isDark" \in DOMAIN O(s, doc).slots THEN O(s, doc).slots.isDark ELSE IF taste # Absent THEN taste = N("dark") ELSE IF container = Null THEN FALSE ELSE CssIsDarkIn(CssReadyFor(s, container, {}), [node |-> container, pseudo |-> <<>>])
\* What prefers-color-scheme has: the page's own scheme where the page tells which ones it has.
CssSchemeWords(s, doc) ==
  LET told == CssSchemesTold(s, doc, WebPageOf(s, doc))
      isDark == CssIsDarkAsked(s, doc)
      isShown == IF told \in {<<>>, <<N("normal")>>} THEN isDark ELSE CssIsDarkUsed(told, isDark)
  IN IF isShown THEN <<N("prefers-color-scheme:dark")>> ELSE <<>>
\* Which color of light-dark() an element uses.
CssSchemeOf(s, cx, target) ==
  LET own == WebSplit(CssComputed(s, cx, target, N("color-scheme")), 1, 1, <<>>)
  IN IF CssIsDarkUsed(IF own = <<N("normal")>> THEN WebFieldOr(cx, "schemes", <<>>) ELSE own, WebFieldOr(cx, "isDark", FALSE)) THEN 2 ELSE 1
\* The accent color that AccentColor stands for in a property of an element, or Absent for the browser's own. It's the parent's in
\* "accent-color", and its currentcolor is the parent's in "color" (https://drafts.csswg.org/css-color-4/#css-system-colors).
CssAccentOf(s, cx, target, name) ==
  LET parent == CssParentOf(s, target)
      source == IF name = N("accent-color") THEN parent ELSE target
      own == IF source = Absent THEN N("auto") ELSE CssComputed(s, cx, source, N("accent-color"))
      ink == IF name # N("color") THEN PseudoInk(s, cx, source) ELSE IF parent = Absent THEN CssNamedColors[N("canvastext")] ELSE PseudoInk(s, cx, parent)
  IN IF own = N("auto") THEN Absent ELSE CssColorOfText(own, (CssChannelKey(N("currentcolor")) :> ink) @@ CssAbsolute)
CssPartsComputed(s, cx, target, name, parts, base) ==
  LET all == CssPartUnits(parts)
      used == all \cap CssRelativeUnits
      counts == IF all \cap {CssChannelKey(N("sibling-index()")), CssChannelKey(N("sibling-count()"))} = {} THEN <<>> ELSE CssTreeCounts(s, target)
      hasColor == \E i \in DOMAIN parts : parts[i].t \in {"tint", "function"} \/ (parts[i].t = "word" /\ (IF parts[i].t = "word" THEN parts[i].v \in CssSystemNames \cup {N("currentcolor")} ELSE FALSE))
      scheme == CssChannelKey(N("scheme")) :> CssSchemeOf(s, cx, target)
      parent == CssParentOf(s, target)
      up == IF parent = Absent THEN CssNamedColors[N("canvastext")] ELSE CssColorOfText(CssComputed(s, cx, parent, name), CssAbsolute)
      colored == IF ~hasColor \/ name = N("color-scheme") THEN <<>> ELSE IF name = N("color") /\ ~PseudoIsPassed(target, name) THEN (CssChannelKey(N("currentcolor")) :> up) @@ scheme ELSE scheme
      accent == IF CssAccentKey \in all THEN CssAccentOf(s, cx, target, name) ELSE Absent
      units == [unit \in used |-> <<CssUnitSize(s, cx, target, name, unit), N("px")>>] @@ colored @@ (IF accent = Absent THEN <<>> ELSE CssAccentKey :> accent) @@ counts @@ (IF CssChannelKey(N("random")) \in all THEN CssChannelKey(N("random")) :> CssSeed(cx, target) ELSE <<>>) @@ (IF CssAnchorKey \in all THEN CssAnchorKey :> TRUE ELSE <<>>) @@ (IF CssShareUnit \in all THEN CssShareUnit :> <<OneNum, CssShareUnit>> ELSE <<>>) @@ CssAbsolute
  IN CssEachComputed(parts, units, base, name \in {N("appearance"), N("-webkit-appearance")})
CssIsLength(unit) == unit \in WebLengthUnits
\* What an infinite calculation is clamped to, which is whole turns for an angle (CSS Values 4 §7.1).
CssFarthest(unit) == IF unit = N("deg") THEN NumFromInt(33554160) ELSE IF unit = <<37>> THEN NumMul(NumFromInt(33554400), NumFromInt(100)) ELSE NumFromInt(33554400)
\* A percentage and a dimension of zero compute to the percentage (CSS Values 4 §5.7.1).
CssUnmixed(tree) ==
  LET IsNum(i, isShare) == tree.items[i].k = "num" /\ (IF tree.items[i].k = "num" THEN (tree.items[i].unit = <<37>>) = isShare ELSE FALSE)
      i == IF IsNum(1, TRUE) THEN 1 ELSE 2
  IN IF tree.k # "sum" THEN tree ELSE IF Len(tree.items) # 2 THEN tree ELSE IF ~IsNum(i, TRUE) \/ ~IsNum(3 - i, FALSE) THEN tree ELSE IF NumIsZero(tree.items[3 - i].n) THEN tree.items[i] ELSE tree
CssEachComputed(parts, units, base, isPlain) ==
  LET Each(part) ==
        LET tree == CssUnmixed(IF part.base = "percentage" THEN CssPercented(part.tree, units) ELSE CssWorkedOut(CssSimplified(part.tree, units)))
            value == CssNum(part.n, part.unit)
            size == CssCanonical(units, part.n, part.unit)
            whole == IF part.isWhole THEN MathFloor(NumAdd(tree.n, NumDiv(OneNum, NumFromInt(2)))) ELSE tree.n
            Bound(n) == LET low == IF part.least = Absent THEN n ELSE GeometryMost(n, CssBoundOf(part.least)) IN IF part.most = Absent THEN low ELSE GeometryLeast(low, CssBoundOf(part.most))
            url == WebParseUrl(part.v, base)
        IN CASE part.t = "number" -> IF part.unit = <<>> \/ part.unit = <<37>> THEN part ELSE [part EXCEPT !.n = size.n, !.unit = size.unit]
             [] part.t = "math" -> IF tree.k = "num" THEN CssNumberOf(CssCensored(Bound(whole), tree.unit), tree.unit) ELSE [part EXCEPT !.tree = tree]
             [] part.t \in {"function", "block"} -> CssFunctionComputed([part EXCEPT !.args = CssEachComputed(@, units, base, isPlain)], units)
             [] part.t = "tint" \/ (part.t = "word" /\ ~isPlain /\ part.v \in DOMAIN CssNamedColors \cup {N("currentcolor")}) -> CssTintComputed(part, units)
             [] part.t = "url" -> IF part.v = <<>> \/ part.v[1] = 35 THEN part ELSE IF url.ok THEN [part EXCEPT !.v = WebWriteUrl(url.url)] ELSE part
             [] OTHER -> part
  IN [i \in DOMAIN parts |-> Each(parts[i])]
\* A property's own rules for its computed value.
CssBorderSides == {N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width")}
CssThickness == (N("hairline") :> 1) @@ (N("thin") :> 1) @@ (N("medium") :> 3) @@ (N("thick") :> 5)
CssFontSizes == (N("xx-small") :> 9) @@ (N("x-small") :> 10) @@ (N("small") :> 13) @@ (N("medium") :> 16) @@ (N("large") :> 18) @@ (N("x-large") :> 24) @@ (N("xx-large") :> 32) @@ (N("xxx-large") :> 48)
CssWidths ==
  (N("ultra-condensed") :> N("50")) @@ (N("extra-condensed") :> N("62.5")) @@ (N("condensed") :> N("75")) @@ (N("semi-condensed") :> N("87.5")) @@ (N("normal") :> N("100")) @@ (N("semi-expanded") :> N("112.5"))
  @@ (N("expanded") :> N("125")) @@ (N("extra-expanded") :> N("150")) @@ (N("ultra-expanded") :> N("200"))
\* The settings of a font's features or axes: the last of each tag, by tag (CSS Fonts 4 §6.12).
CssTagsSorted(parts) ==
  LET layers == CssPartLayers(parts)
      tags == {layers[i][1].v : i \in DOMAIN layers}
      sorted == SortCodeUnits(tags)
      FinalOf(tag) == LET own == {i \in DOMAIN layers : layers[i][1].v = tag} IN layers[CHOOSE i \in own : \A j \in own : i >= j]
  IN SvgJoin([k \in DOMAIN sorted |-> FinalOf(sorted[k])], <<CssChar(44)>>)
CssCorners == (N("round") :> OneNum) @@ (N("squircle") :> NumFromInt(2)) @@ (N("square") :> PosInf) @@ (N("bevel") :> PosZero) @@ (N("scoop") :> NumNeg(OneNum)) @@ (N("notch") :> NumNeg(PosInf))
CssCornerOf(word) ==
  LET n == CssCorners[word] IN
  [t |-> "function", v |-> N("superellipse"), args |-> <<IF NumIsFinite(n) THEN CssNumberOf(n, <<>>) ELSE CssWord(IF NumLess(n, PosZero) THEN N("-infinity") ELSE N("infinity"))>>]
CssShadowOf(layer, count) ==
  LET inset == SelectSeq(layer, LAMBDA part : part = CssWord(N("inset")))
      sizes == SelectSeq(layer, LAMBDA part : part.t \in {"number", "math"})
      color == SelectSeq(layer, LAMBDA part : part # CssWord(N("inset")) /\ part.t \notin {"number", "math"})
      zero == CssNumberOf(PosZero, N("px"))
  IN (IF color = <<>> THEN <<CssWord(N("currentcolor"))>> ELSE color) \o sizes \o [i \in 1..(count - Len(sizes)) |-> zero] \o inset
CssPlaceWords == (N("left") :> 0) @@ (N("x-start") :> 0) @@ (N("y-start") :> 0) @@ (N("x-end") :> 100) @@ (N("y-end") :> 100) @@ (N("top") :> 0) @@ (N("center") :> 50) @@ (N("right") :> 100) @@ (N("bottom") :> 100)
\* Positions with their sides as percentages of the box.
CssPlaced(parts) ==
  LET commas == {i \in DOMAIN parts : parts[i].t = "char" /\ parts[i].v = 44}
      IsSide(i) == i \in DOMAIN parts /\ parts[i].t = "word" /\ parts[i].v \in DOMAIN CssPlaceWords
      Percent(i) == CssNum(NumFromInt(CssPlaceWords[parts[i].v]), <<37>>)
      hasOffset(i) == i + 1 \in DOMAIN parts /\ i + 1 \notin commas
      Node(part) == IF part.t = "math" THEN part.tree ELSE CssNum(part.n, part.unit)
      Offset(i) ==
        LET tree == CssSimplified([k |-> "sum", items |-> <<Percent(i), CssNegated(Node(parts[i + 1]))>>], CssAbsolute) IN
        IF CssPlaceWords[parts[i].v] = 0 THEN parts[i + 1] ELSE IF tree.k = "num" THEN CssNumberOf(tree.n, tree.unit) ELSE [t |-> "math", tree |-> tree, base |-> "length", isWhole |-> FALSE, least |-> Absent, most |-> Absent]
      Each(i) == CASE IsSide(i - 1) -> <<>> [] ~IsSide(i) -> <<parts[i]>> [] hasOffset(i) -> <<Offset(i)>> [] OTHER -> <<CssNumberOf(Percent(i).n, <<37>>)>>
  IN ConcatMap([i \in DOMAIN parts |-> i], LAMBDA i : IF IsSide(i - 1) /\ parts[i].t = "char" THEN <<parts[i]>> ELSE Each(i))
\* The widths of lines in a list, or their distance to a box, each a whole number of pixels (https://github.com/w3c/csswg-drafts/issues/12906).
CssThickParts(parts) ==
  LET Whole(n) == IF NumLess(PosZero, n) /\ NumLess(n, OneNum) THEN OneNum ELSE MathFloor(n)
      Of(part) ==
        CASE part.t = "word" /\ part.v \in DOMAIN CssThickness -> CssNumberOf(NumFromInt(CssThickness[part.v]), N("px"))
          [] part.t = "number" /\ part.unit = N("px") -> CssNumberOf(IF NumLess(part.n, PosZero) THEN NumNeg(Whole(NumAbs(part.n))) ELSE Whole(part.n), part.unit)
          [] part.t = "function" -> [part EXCEPT !.args = CssThickParts(@)]
          [] OTHER -> part
  IN [i \in DOMAIN parts |-> Of(parts[i])] \o <<>>
\* Whether a target asks for the layout of math but isn't a MathML element (MathML Core §4.1).
CssIsMathless(s, target, parts) == CssWord(N("math")) \in Range(parts) /\ (target.pseudo # <<>> \/ O(s, target.node).slots.ns # HtmlNamespaces.math)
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
      isWidth == name \in CssBorderSides \cup {N("outline-width")}
      other == CssComputed(s, cx, target, IF name = N("overflow-x") THEN N("overflow-y") ELSE N("overflow-x"))
      Scroll == {N("scroll"), N("auto"), N("hidden")}
      Specified(axis) == CssSpecifiedWord(s, cx, target, axis)
      \* How deep in nested math an element is, and what that does to its font (MathML Core §4.5 and §4.6).
      Depth(node) == IF node = Absent THEN PosZero ELSE StrToNum(CssComputed(s, cx, node, N("math-depth")))
      depth == Depth(target)
      above == Depth(parent)
      scripts == IF parent = Absent THEN Absent ELSE FontScripts(s, cx, parent)
      Scaled == IF depth = above THEN parentSize ELSE IF NumLess(above, depth) THEN NumMul(parentSize, FontDeeper(above, depth, scripts)) ELSE NumDiv(parentSize, FontDeeper(depth, above, scripts))
  IN CASE name = N("position-area") -> AnchorPlain(parts)
       [] name = N("content") /\ target.pseudo \in {N("::before"), N("::after")} /\ parts = <<CssWord(N("normal"))>> -> <<CssWord(N("none"))>>
       [] parts = <<>> -> parts
       [] name = N("math-depth") -> IF isWord THEN <<CssNumberOf(IF parent # Absent /\ CssComputed(s, cx, parent, N("math-style")) = N("compact") THEN NumAdd(Depth(parent), OneNum) ELSE Depth(parent), <<>>)>>
            ELSE IF first.t = "function" THEN IF first.args[1].t = "number" THEN <<CssNumberOf(NumAdd(Depth(parent), first.args[1].n), <<>>)>> ELSE parts ELSE parts
       [] name = N("font-size") /\ isWord /\ first.v = N("math") -> Px(Scaled)
       [] name = N("font-size") -> IF ~isWord THEN Percented(parentSize) ELSE IF first.v \in DOMAIN CssFontSizes THEN Px(NumFromInt(CssFontSizes[first.v]))
            ELSE IF first.v = N("larger") THEN Px(NumMul(parentSize, StrToNum(N("1.2")))) ELSE IF first.v = N("smaller") THEN Px(NumDiv(parentSize, StrToNum(N("1.2")))) ELSE parts
       [] name = N("font-weight") /\ isWord ->
            <<CssNumberOf(NumFromInt(CASE first.v = N("normal") -> 400 [] first.v = N("bold") -> 700
                                       [] first.v = N("bolder") -> IF Than(350) THEN 400 ELSE IF Than(550) THEN 700 ELSE IF Than(900) THEN 900 ELSE NumToInt(weight)
                                       [] OTHER -> IF Than(100) THEN NumToInt(weight) ELSE IF Than(550) THEN 100 ELSE IF Than(750) THEN 400 ELSE 700), <<>>)>>
       [] name = N("font-style") /\ Len(parts) = 2 ->
            LET angle == parts[2] IN
            IF angle.t # "number" THEN parts ELSE CssShortest(name, <<first, CssNumberOf(GeometryMost(NumFromInt(-90), GeometryLeast(angle.n, NumFromInt(90))), angle.unit)>>)
       [] name = N("font-size-adjust") /\ parts[Len(parts)] = CssWord(N("from-font")) ->
            LET basis == IF Len(parts) = 2 THEN first.v ELSE N("ex-height") IN
            CssShortest(name, SubSeq(parts, 1, Len(parts) - 1) \o <<CssNumberOf(FontMeant(s, cx, target, basis), <<>>)>>)
       [] name = N("justify-items") /\ isWord /\ first.v = N("legacy") ->
            LET up == IF parent = Absent THEN N("normal") ELSE CssComputed(s, cx, parent, name) IN IF FetchFind(up, N("legacy"), 1) = 0 THEN Word(N("normal")) ELSE <<[t |-> "raw", v |-> up]>>
       [] name \in {N("font-feature-settings"), N("font-variation-settings")} /\ ~isWord -> CssTagsSorted(parts)
       [] FetchStarts(name, N("corner-")) -> [i \in DOMAIN parts |-> IF parts[i].t = "word" THEN CssCornerOf(parts[i].v) ELSE parts[i]]
       [] name \in CssAlignments -> [i \in DOMAIN parts |-> IF CssIsWordOf(parts[i], {N("flex-start"), N("flex-end")}) THEN CssWord(IF parts[i].v = N("flex-start") THEN N("flow-start") ELSE N("flow-end")) ELSE parts[i]]
       [] name \in CssPositionNames -> LET placed == CssPlacedWith(name, parts, CssPlaceComputed) IN IF name = N("transform-origin") /\ Len(placed) = 3 /\ (IF Len(placed) = 3 THEN placed[3] = CssNumberOf(PosZero, N("px")) ELSE FALSE) THEN SubSeq(placed, 1, 2) ELSE placed
       [] name = N("mask-position") -> CssEachLayer(parts, CssPlaceComputed)
       [] name = N("contain") -> LET words == {parts[i].v : i \in DOMAIN parts} IN
            IF words = {N("size"), N("layout"), N("style"), N("paint")} THEN Word(N("strict")) ELSE IF words = {N("layout"), N("style"), N("paint")} THEN Word(N("content")) ELSE parts
       [] name = N("text-emphasis-style") /\ first.t = "word" /\ parts[Len(parts)].v \in {N("filled"), N("open")} ->
            Append(parts, CssWord(IF CssComputed(s, cx, target, N("writing-mode")) \in {N("vertical-rl"), N("vertical-lr")} THEN N("sesame") ELSE N("circle")))
       \* The values of SVG 1.1 (CSS Writing Modes 4 §3.2.1.1).
       [] name = N("writing-mode") -> IF first.v \in {N("tb"), N("tb-rl")} THEN Word(N("vertical-rl")) ELSE IF first.v \in {N("lr"), N("lr-tb"), N("rl"), N("rl-tb")} THEN Word(N("horizontal-tb")) ELSE parts
       [] name = N("text-orientation") /\ first = CssWord(N("sideways-right")) -> Word(N("sideways"))
       [] name \in CssSizeNames /\ isWord /\ (IF isWord THEN FetchStarts(first.v, N("-webkit-")) ELSE FALSE) -> Word(IF first.v = N("-webkit-fill-available") THEN N("stretch") ELSE WebFrom(first.v, 9))
       [] name = N("text-size-adjust") /\ first = CssWord(N("none")) -> <<CssNumberOf(NumFromInt(100), <<37>>)>>
       [] name = N("scroll-marker-group") /\ isWord /\ first.v \in {N("before"), N("after")} -> Append(parts, CssWord(N("links")))
       [] name = N("offset-rotate") /\ first = CssWord(N("reverse")) ->
            <<CssWord(N("auto")), CssNumberOf(IF Len(parts) = 1 THEN NumFromInt(180) ELSE NumAdd(parts[2].n, NumFromInt(180)), N("deg"))>>
       [] name = N("caret-color") /\ Len(parts) = 2 /\ parts[2] = CssWord(N("auto")) -> <<first>>
       [] name = N("outline-color") /\ first = CssWord(N("auto")) -> IF Specified(N("outline-style")) = N("auto") THEN parts ELSE Word(N("currentcolor"))
       [] name \in {N("box-shadow"), N("text-shadow")} /\ ~isWord -> CssEachLayer(parts, LAMBDA layer : CssShadowOf(layer, IF name = N("box-shadow") THEN 4 ELSE 3))
       [] name = N("line-height") /\ target.pseudo = <<>> /\ (IF target.pseudo = <<>> /\ ~WebFieldOr(cx, "isUnfit", FALSE) THEN PickIsMenu(s, cx, target.node) ELSE FALSE) -> Word(N("normal"))
       [] name \in {N("line-height"), N("tab-size")} -> Percented(CssFontSize(s, cx, target))
       [] name = N("font-width") \/ name = N("font-stretch") -> IF isWord THEN <<CssNumberOf(StrToNum(CssWidths[first.v]), <<37>>)>> ELSE parts
       \* A zoom of 0 is one of 1 (CSS Viewport 1 §4).
       [] name = N("zoom") /\ first.t = "number" ->
            LET n == IF first.unit = <<37>> THEN NumDiv(first.n, NumFromInt(100)) ELSE first.n IN <<CssNumberOf(IF NumIsZero(n) THEN OneNum ELSE n, <<>>)>>
       [] name \in CssOpacities /\ first.t = "number" ->
            LET n == IF first.unit = <<37>> THEN NumDiv(first.n, NumFromInt(100)) ELSE first.n IN <<CssNumberOf(CssClamp(n, 0, 1), <<>>)>>
       [] name = <<100>> -> CssPathWith(parts, PathAbsolute)
       [] name \in {N("stroke-width"), N("stroke-dasharray"), N("stroke-dashoffset")} -> [i \in DOMAIN parts |-> IF parts[i].t = "number" /\ parts[i].unit = <<>> THEN [parts[i] EXCEPT !.unit = N("px")] ELSE parts[i]]
       [] name \in {N("column-rule-width"), N("row-rule-width")} -> CssThickParts(parts)
       [] isWidth /\ isWord -> CssAdjusted(s, cx, target, name, Px(NumFromInt(CssThickness[first.v])))
       [] (isWidth \/ name = N("outline-offset")) /\ first.t = "number" -> CssThickParts(parts)
       [] name \in {N("word-spacing"), N("letter-spacing")} /\ isWord -> Px(PosZero)
       \* https://github.com/w3c/csswg-drafts/issues/8407
       [] name \in {N("contain-intrinsic-width"), N("contain-intrinsic-height")} -> IF first = CssWord(N("auto")) \/ CssComputed(s, cx, target, N("content-visibility")) # N("auto") THEN parts ELSE Word(N("auto")) \o parts
       [] name = N("display") /\ CssIsMathless(s, target, parts) -> CssAdjusted(s, cx, target, name, <<CssWord(IF CssWord(N("block")) \in Range(parts) THEN N("block") ELSE N("inline"))>>)
       [] name = N("display") /\ target.pseudo # <<>> /\ PseudoDisplay(s, cx, target) # Absent -> Word(PseudoDisplay(s, cx, target))
       [] name = N("display") /\ (IF isWord THEN first.v \in LegacyBoxes /\ LegacyIsBlock(s, cx, target) ELSE FALSE) -> Word(IF first.v = N("-webkit-box") \/ CssIsBlockified(s, cx, target) THEN N("flow-root") ELSE N("inline-block"))
       [] name = N("display") /\ parts = <<CssWord(N("contents"))>> /\ target.pseudo = <<>> /\ CssIsUnboxed(s, target.node) -> Word(N("none"))
       [] name = N("display") -> IF isWord /\ (first.v = N("contents") \/ CssBlockOf(first.v) # first.v) /\ CssIsBlockified(s, cx, target) THEN Word(IF first.v = N("contents") /\ (parent = Absent \/ CssIsTop(s, target)) THEN N("block") ELSE CssBlockOf(first.v)) ELSE IF CssLineOf(CssText(parts)) # CssText(parts) THEN IF CssIsInlinified(s, cx, target) THEN Word(CssLineOf(CssText(parts))) ELSE parts ELSE IF first.v = N("inline") /\ parent # Absent THEN IF CssComputed(s, cx, parent, N("writing-mode")) = CssComputed(s, cx, target, N("writing-mode")) THEN parts ELSE Word(N("inline-block")) ELSE parts
       [] name = N("position") -> IF isWord /\ first.v \notin {N("absolute"), N("fixed")} /\ CssIsTop(s, target) THEN Word(N("absolute")) ELSE parts
       [] name \in {N("background-position-x"), N("background-position-y"), N("mask-position-x"), N("mask-position-y")} -> CssPlaced(parts)
       [] name = N("float") -> IF Specified(N("position")) \in {N("absolute"), N("fixed")} \/ CssIsTop(s, target) THEN Word(N("none")) ELSE parts
       [] name \in {N("overflow-x"), N("overflow-y")} /\ isWord ->
            LET across == Specified(IF name = N("overflow-x") THEN N("overflow-y") ELSE N("overflow-x")) IN
            IF first.v = N("visible") /\ across \in Scroll THEN Word(N("auto")) ELSE parts
       [] name \in {N("text-align"), N("text-align-last")} /\ isWord /\ first.v = N("match-parent") ->
            LET up == CssComputed(s, cx, parent, name)
                isRight == CssComputed(s, cx, parent, N("direction")) = N("rtl")
            IN Word(IF parent = Absent THEN N("start") ELSE IF up \in {N("start"), N("end")} THEN IF (up = N("start")) # isRight THEN N("left") ELSE N("right") ELSE up)
       [] OTHER -> parts
\* A keyword as the cascade gives it, before the rules that make properties depend on each other.
CssSpecifiedWord(s, cx, target, name) ==
  LET won == CssSettled(s, cx, target, CssCandidates(CssMatchesOf(s, cx, target), CssSameNames(s, cx, target, name)))
      parent == CssParentOf(s, target)
  IN IF won = Absent THEN CssInitialOf(name) ELSE IF won.value \notin WebStyleWide THEN won.value
     ELSE IF won.value = N("inherit") /\ parent # Absent THEN CssComputed(s, cx, parent, name) ELSE CssInitialOf(name)
CssIsTop(s, target) == target.pseudo \in {<<>>, N("::backdrop")} /\ LayoutIsTop(s, target.node)
\* Whether an element's box must be a block (CSS Display §2.7).
CssIsBlockified(s, cx, target) ==
  LET parent == CssParentOf(s, target)
      up == IF parent = Absent THEN <<>> ELSE CssBoxDisplay(s, cx, parent)
  IN \/ CssIsTop(s, target) \/ CssSpecifiedWord(s, cx, target, N("position")) \in {N("absolute"), N("fixed")} \/ CssSpecifiedWord(s, cx, target, N("float")) # N("none") \/ parent = Absent
     \/ up \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")} \cup LegacyBoxes
\* Whether a legacy box is a block, so that its lines can be clamped (CSS Overflow 4 §5.3).
LegacyIsBlock(s, cx, target) == CssComputed(s, cx, target, N("continue")) # N("normal") /\ CssComputed(s, cx, target, N("-webkit-box-orient")) = N("vertical")
\* The display of the nearest box from a target up.
CssBoxDisplay(s, cx, target) ==
  LET up == CssParentOf(s, target)
      display == CssComputed(s, cx, target, N("display"))
  IN IF up # Absent /\ display = N("contents") THEN CssBoxDisplay(s, cx, up) ELSE display
\* Whether an element's box must be one of a line, as those in ruby are (CSS Ruby 1 §2.2).
CssIsInlinified(s, cx, target) ==
  LET parent == CssParentOf(s, target)
      up == IF parent = Absent THEN <<>> ELSE CssBoxDisplay(s, cx, parent)
  IN up \in {N("ruby"), N("block ruby"), N("run-in"), N("run-in list-item")} \cup RubyInner \/ (up \in {N("inline"), N("inline list-item")} /\ CssIsInlinified(s, cx, parent))
CssLineOf(display) ==
  CASE display \in {N("block"), N("flow-root")} -> N("inline-block") [] display \in {N("list-item"), N("flow-root list-item")} -> N("inline flow-root list-item") [] display = N("block ruby") -> N("ruby") [] display = N("block math") -> N("math")
    [] display \in {N("table"), N("flex"), N("grid"), N("grid-lanes")} -> N("inline-") \o display [] OTHER -> display
\* The elements that display: contents hides (CSS Display 3 appendix B).
CssUnboxedNames ==
  {N("br"), N("wbr"), N("meter"), N("progress"), N("canvas"), N("embed"), N("object"), N("audio"), N("iframe"), N("img"), N("video"), N("frame"), N("frameset"), N("input"), N("textarea"), N("select")}
CssIsUnboxed(s, node) ==
  LET local == ShapeLocal(s, node) IN
  IF local = <<>> THEN WebIsHtml(s, node, CssUnboxedNames) ELSE ShapeIsOuter(s, node) \/ local \notin {N("svg"), N("g"), N("a"), N("switch"), N("use"), N("tspan"), N("textPath")}
\* A run-in box is otherwise like some inline box (CSS Display 4 §7).
CssRunsIn(display) == FetchStarts(display, N("run-in"))
CssRunInAs(display) ==
  LET inside == SubSeq(display, 8, Len(display))
  IN CASE ~CssRunsIn(display) -> display [] inside = <<>> -> N("inline") [] inside = N("flow-root") -> N("inline-block") [] inside \in {N("list-item"), N("flow-root list-item")} -> N("inline ") \o inside [] inside \in {N("ruby"), N("math")} -> inside [] OTHER -> N("inline-") \o inside
CssBlockOf(display) ==
  CASE CssRunsIn(display) -> LET inside == SubSeq(display, 8, Len(display)) IN IF inside = <<>> THEN N("block") ELSE IF inside \in {N("ruby"), N("math")} THEN N("block ") \o inside ELSE inside
    [] display \in {N("inline"), N("inline-block"), N("table-row-group"), N("table-column"), N("table-column-group"), N("table-header-group"), N("table-footer-group"), N("table-row"), N("table-cell"), N("table-caption"), N("ruby-base"), N("ruby-text"), N("ruby-base-container"), N("ruby-text-container")} -> N("block")
    [] display = N("inline-table") -> N("table") [] display = N("inline-flex") -> N("flex") [] display = N("-webkit-inline-box") -> N("-webkit-box") [] display = N("inline-grid") -> N("grid") [] display = N("inline-grid-lanes") -> N("grid-lanes") [] display = N("ruby") -> N("block ruby") [] display = N("math") -> N("block math") [] OTHER -> display
\* Resolved values (CSSOM §9), which getComputedStyle gives.
CssColorProperties ==
  {N("background-color"), N("border-top-color"), N("border-right-color"), N("border-bottom-color"), N("border-left-color"), N("caret-color"), N("color"), N("outline-color"), N("column-rule-color"), N("row-rule-color"),
   N("text-decoration-color"), N("text-emphasis-color"), N("-webkit-text-fill-color"), N("-webkit-text-stroke-color"), N("flood-color"), N("lighting-color"), N("stop-color")}
\* Properties with colors among their parts.
CssInked == {N("fill"), N("stroke"), N("background-image"), N("border-image-source"), N("list-style-image"), N("mask-image"), N("box-shadow"), N("text-shadow"), N("filter"), N("backdrop-filter")}
CssNeedsInk(name, text) == name \in CssColorProperties \cup CssInked /\ FetchFind(text, N("currentcolor"), 1) # 0
CssInkSettled(name, text, color) ==
  CssText(CssEachComputed(CssGivenParts(name, CssNoSpace(CssTokensOf(text))), (CssChannelKey(N("currentcolor")) :> color) @@ CssAbsolute, Empty, FALSE))
CssLaidOut ==
  {N("width"), N("height"), N("margin-top"), N("margin-right"), N("margin-bottom"), N("margin-left"), N("padding-top"), N("padding-right"), N("padding-bottom"), N("padding-left"), N("top"), N("right"), N("bottom"), N("left")}
CssHasBox(s, cx, target) ==
  LET display == CssComputed(s, cx, target, N("display"))
      parent == CssParentOf(s, target)
  IN display # N("none") /\ (display # N("contents") \/ target.pseudo # <<>>) /\ CssIsShown(s, cx, parent)
CssIsShown(s, cx, target) == target = Absent \/ (IF target = Absent THEN TRUE ELSE CssComputed(s, cx, target, N("display")) # N("none") /\ CssIsShown(s, cx, CssParentOf(s, target)))
CssResolved(s, cx, target, given, got) ==
  LET name == CssPhysicalName(s, cx, target, given)
      text == CssComputed(s, cx, target, name)
      isFixed == CssPixels(text) # Absent
      display == CssComputed(s, cx, target, N("display"))
      position == CssComputed(s, cx, target, N("position"))
      isInset == name \in {N("top"), N("right"), N("bottom"), N("left")}
      isSize == name \in {N("width"), N("height")}
      parent == CssParentOf(s, target)
      isItem == parent # Absent /\ (IF parent = Absent THEN FALSE ELSE CssBoxDisplay(s, cx, parent) \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")})
      Limit(side) == CssComputed(s, cx, target, side \o name)
      \* A length is a box's size where nothing limits it, stretches it or adds up to more.
      isKept == ~isItem /\ display \notin TableParts \cup {N("table"), N("inline-table")} /\ Limit(N("min-")) \in {N("auto"), N("0px")} /\ Limit(N("max-")) = N("none")
      isReplaced == target.pseudo = <<>> /\ (IF target.pseudo = <<>> THEN WebIsHtml(s, target.node, LayoutEmbedded) /\ ~EmbedIsPlain(s, target.node) ELSE FALSE)
      isFramed == IF target.pseudo # <<>> THEN FALSE ELSE WebIsHtml(s, target.node, {N("fieldset"), N("legend")}) /\ ViewIsBlock(got)
      isPlain == (isFixed /\ (~isSize \/ isKept)) \/ (isInset /\ position = N("static")) \/ (isSize /\ display = N("inline") /\ ~isReplaced /\ ~isFramed)
      isKeptAuto == CssHasBox(s, cx, target) /\ display # N("contents") /\ ((isItem /\ position \notin {N("absolute"), N("fixed")}) \/ CssComputed(s, cx, target, N("aspect-ratio")) # N("auto"))
      box == IF name = N("transform") /\ text # N("none") /\ CssHasBox(s, cx, target) /\ target.pseudo = <<>> THEN got.own ELSE <<>>
      isInner == target.pseudo = <<>> /\ (IF target.pseudo # <<>> THEN FALSE ELSE IF ShapeLocal(s, target.node) = <<>> THEN FALSE ELSE ShapeOuter(s, target.node) # target.node)
      Around(i) == LET around == ShapeTurnBox(got, target.node, ShapeSpace(got, target.node).view) IN LayoutUnits(NumSub(around[i + 2], around[i]))
      \* What percentages are of without the zoom (CSS Viewport 1 §4.1).
      Side(i) == IF isInner THEN Around(i) ELSE LET zoom == LayoutValues(got, target.node)[N("-zoom")]
                                                    kind == IF name = N("perspective-origin") THEN N("border-box") ELSE CssComputed(s, cx, target, N("transform-box"))
                                                    size == LayoutTurnArea(kind, LayoutWrapped(got.own, target.node, LayoutValues(got, target.node)))[i + 2]
                                                IN IF zoom = OneNum THEN size ELSE LayoutUnits(NumDiv(LayoutNum(size), zoom))
  IN CASE name = N("transform") /\ text # N("none") -> MatrixShown(IF box = <<>> THEN LayoutMatrix(text, 0, 0) ELSE LayoutMatrix(text, Side(1), Side(2)))
       [] name \in {N("min-width"), N("min-height")} /\ text = N("auto") -> IF isKeptAuto THEN text ELSE N("0px")
       [] CssNeedsInk(name, text) -> CssInkSettled(name, text, PseudoInk(s, cx, IF name = N("color") THEN CssParentOf(s, target) ELSE target))
       [] name = N("animation-duration") /\ CssComputed(s, cx, target, N("animation-timeline")) = N("auto") -> LET list == CssListItems(text) IN SvgJoin([i \in DOMAIN list |-> IF list[i] = N("auto") THEN N("0s") ELSE list[i]], N(", "))
       [] name = N("caret-color") /\ text = N("auto") -> CssComputed(s, cx, target, N("color"))
       [] name = N("letter-spacing") /\ text = N("0px") -> N("normal")
       [] name \in {N("perspective-origin"), N("transform-origin")} /\ CssHasBox(s, cx, target) /\ target.pseudo = <<>> /\ got.own # <<>> ->
            LET parts == CssGivenParts(name, CssNoSpace(CssTokensOf(text)))
                Size(i) == LayoutNum(Side(i))
                Sized(i) == CssEachComputed(<<parts[i]>>, (<<37>> :> <<NumDiv(Size(i), NumFromInt(100)), N("px")>>) @@ CssAbsolute, Empty, FALSE)[1]
            IN CssText([i \in DOMAIN parts |-> IF i = 3 THEN parts[i] ELSE IF parts[i].t = "number" /\ parts[i].unit = <<37>> THEN CssNumberOf(NumDiv(NumMul(parts[i].n, Size(i)), NumFromInt(100)), N("px")) ELSE Sized(i)])
       [] name \in CssBorderSides -> IF CssComputed(s, cx, target, SubSeq(name, 1, Len(name) - 5) \o N("style")) \in {N("none"), N("hidden")} THEN N("0px") ELSE text
       [] name = N("line-height") /\ text # N("normal") -> CssNumberText(CssLineHeight(s, cx, target)) \o N("px")
       [] isSize /\ target.pseudo = <<>> /\ ShapeIsSized(s, target.node) -> IF CssHasBox(s, cx, target) THEN ShapeUsed(got, target.node, name) ELSE text
       [] name \in {N("grid-template-columns"), N("grid-template-rows")} /\ display \in {N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")} ->
            LET node == IF target.pseudo = <<>> THEN target.node ELSE LayoutPseudo(target.node, target.pseudo)
                own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k = "box")
                axis == IF name = N("grid-template-columns") THEN 1 ELSE 2
            IN IF ~CssHasBox(s, cx, target) THEN text ELSE IF own = <<>> THEN text ELSE IF ~own[1].grid.isListed[axis] THEN text ELSE GridListed(own[1].grid, axis, LayoutValues(got, node)[N("-zoom")])
       [] name \in CssLaidOut /\ ~isPlain -> IF CssHasBox(s, cx, target) THEN ViewUsed(got, IF target.pseudo = <<>> THEN target.node ELSE LayoutPseudo(target.node, target.pseudo), name, text) ELSE text
       [] OTHER -> text
CssComputedNames == LET names == {name \in DOMAIN WebStyles : WebStyles[name].longhands = <<>> /\ WebStyles[name].alias = <<>>} IN CssSortedNames(names)
CssSortedNames(names) ==
  LET sorted == SortCodeUnits(names)
      isPrefixed(name) == name[1] = 45
  IN SelectSeq(sorted, LAMBDA name : ~isPrefixed(name)) \o SelectSeq(sorted, isPrefixed)
CssStyledOf(s, this) == O(s, this).slots.computed
\* Whether an element has a style: it's in a page's document.
CssHasStyle(s, target) ==
  target # Absent /\ (IF target = Absent THEN FALSE ELSE WebIsConnected(s, target.node) /\ WebIsActive(s, O(s, target.node).slots.doc) /\ CssIsFlat(s, target.node) /\ CssIsRenderedPage(s, O(s, target.node).slots.doc))
\* Whether a node is in the flat tree: a host's child is where a slot takes it.
CssIsFlat(s, node) ==
  LET parent == O(s, node).slots.parent IN
  IF WebIsShadowRoot(s, node) THEN CssIsFlat(s, O(s, node).slots.host) ELSE
  IF parent = Null THEN TRUE ELSE
  ((IF WebIs(s, parent, "Element") THEN WebShadowOf(s, parent) = Null ELSE TRUE) \/ WebLink(s, node, "assigned") # Null) /\ CssIsFlat(s, WebFlatParent(s, node))
\* Whether the frame of a document is itself rendered.
CssIsRenderedPage(s, doc) ==
  LET container == WebPageAt(s, WebPageOf(s, doc)).container
      ready == CssReady(s, container)
  IN container = Null \/ (CssHasStyle(s, [node |-> container, pseudo |-> <<>>]) /\ CssIsShown(ready.s, ready.cx, [node |-> container, pseudo |-> <<>>]))
CssCustomNames(s, cx, target) ==
  LET matches == CssMatchesOf(s, cx, target)
      own == UNION {{matches[i].block[k].name : k \in DOMAIN matches[i].block} : i \in DOMAIN matches}
      parent == CssParentOf(s, target)
      registered == DOMAIN cx.registered \cup DOMAIN cx.registry
  IN {name \in own \cup registered : WebIsCustomStyle(name) /\ ~CssIsHiddenName(name)} \cup (IF parent = Absent THEN {} ELSE CssCustomNames(s, cx, parent))
\* A block of all that a shorthand sets, where Of gives the text of each.
CssBlockOfAll(name, Of(_)) ==
  LET longhands == WebStyles[name].longhands \o ConcatMap(WebStyles[name].resets, LAMBDA reset : LET initial == CssInitially(reset) IN [i \in DOMAIN initial |-> initial[i].name])
  IN [i \in DOMAIN longhands |-> CssDeclared([name |-> longhands[i], value |-> Of(longhands[i])], FALSE)]
\* What a layout that still holds knows of its elements' styles.
CssRecalled(s, cx) ==
  LET kept == IF cx.doc \in DOMAIN WebState(s).layouts THEN WebState(s).layouts[cx.doc].cx ELSE Absent
      tied == [target \in DOMAIN kept.ties \cap DOMAIN kept.known |-> [kept.known[target] EXCEPT !.values = kept.ties[target] @@ @]]
  IN IF kept = Absent THEN cx ELSE [cx EXCEPT !.known = IF kept.ties = <<>> THEN kept.known ELSE tied @@ kept.known, !.tries = kept.tries]
CssComputedGet(s, this, name) ==
  LET target == CssStyledOf(s, this)
      given == CssReady(s, target.node)
      ready == [given EXCEPT !.cx = MotionKnow(given.s, CssRecalled(given.s, @), target)]
      got == ViewOf(ready.s, target.node)
      isShort == WebStyles[name].longhands # <<>>
      \* The color of a line that has the text's own goes without saying.
      Told(one) ==
        LET text == CssResolved(ready.s, ready.cx, target, one, got) IN
        IF one = N("text-decoration-color") THEN IF text = CssComputed(ready.s, ready.cx, target, N("color")) THEN N("currentcolor") ELSE text ELSE text
      block == CssBlockOfAll(name, Told)
      both == Told(N("text-emphasis-style")) \o <<32>> \o Told(N("text-emphasis-color"))
      custom == CssCustomText(ready.s, ready.cx, target, name)
  IN CASE ~CssHasStyle(s, target) -> Ok(s, EmptyStr)
       [] WebIsCustomStyle(name) -> Ok(ready.s, Str(IF custom = Absent THEN <<>> ELSE IF custom = <<>> THEN <<32>> ELSE custom))
       [] name \notin DOMAIN WebStyles -> Ok(s, EmptyStr)
       [] name = N("text-emphasis") -> Ok(ready.s, Str(both))
       [] isShort -> Ok(ready.s, Str(WebStyleShort(block, name)))
       [] OTHER -> Ok(ready.s, Str(CssResolved(ready.s, ready.cx, target, name, got)))
CssComputedList(s, this) ==
  LET target == CssStyledOf(s, this)
      ready == CssReady(s, target.node)
      cx == MotionKnow(ready.s, CssRecalled(ready.s, ready.cx), target)
      custom == SelectSeq(CssSortedNames(CssCustomNames(ready.s, cx, target)), LAMBDA name : CssCustomText(ready.s, cx, target, name) # Absent)
  IN IF CssHasStyle(s, target) THEN CssComputedNames \o custom ELSE <<>>
\* Whether a pseudo-element's argument names one element.
CssIsNamed(x) ==
  LET args == CssNoSpace(x.args) IN
  IF x.args = Absent THEN TRUE ELSE Len(args) = 1 /\ args[1].t = "ident" /\ (x.name = N("picker") => WebLower(args[1].v) = N("select"))
Window_getComputedStyle(s, this, a) ==
  LET text == IF Len(a) < 2 THEN <<>> ELSE IF a[2] \in {Absent, Null} THEN <<>> ELSE a[2].value
      tokens == CssTokensOf(text)
      list == IF CssIsType(tokens, Len(tokens), "space") THEN Absent ELSE CssParse(text)
      isAsked == text # <<>> /\ text[1] = 58
      last == IF list = Absent THEN Absent ELSE list[1][Len(list[1])].simple
      isWell == list # Absent /\ (IF last = Absent THEN FALSE ELSE Len(list) = 1 /\ Len(list[1]) = 1 /\ last[1].k = "element" /\ last[1].name \notin {N("slotted"), N("part")} /\ ~FetchStarts(last[1].name, N("-webkit-")) /\ CssIsNamed(last[1]))
      target == IF ~isAsked THEN [node |-> a[1], pseudo |-> <<>>] ELSE IF isWell THEN [node |-> a[1], pseudo |-> ConcatMap(last, CssSimpleText)] ELSE Absent
  IN GeometryMake(s, "CSSStyleProperties", [computed |-> target])
