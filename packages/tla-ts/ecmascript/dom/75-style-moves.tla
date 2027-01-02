\* The animations that styles make (CSS Animations 2 and CSS Transitions 2). The agent's owned holds those that still
\* belong to an element, past the state of the last style change event of each document, and styled the documents
\* whose styles haven't changed since theirs.
MotionProperties == {name \in DOMAIN WebStyles : FetchStarts(name, N("animation")) \/ FetchStarts(name, N("transition"))}
MotionIsNamed(block) == \E i \in DOMAIN block : block[i].name \in MotionProperties
MotionIsInText(units) == FetchFind(units, N("transition"), 1) # 0 \/ FetchFind(units, N("animation"), 1) # 0
\* Notes that the pages may have such styles from now on.
MotionNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasMotion THEN s ELSE SetWebState(s, [hasMotion |-> TRUE])

\* A style change event of a document, before anything reads its styles (CSS Transitions 1 §3).
MotionStyled(s, doc) ==
  LET state == WebState(s)
      trees == {doc} \cup (IF ~state.hasShadows \/ WebDocumentElement(s, doc) = Null THEN {} ELSE LayoutTrees(s, WebDocumentElement(s, doc)))
      made == IF doc \in DOMAIN state.laids THEN s ELSE WebFold(LAMBDA acc, tree : CssSheets(acc, tree).s, s, SetToSeqFrom(trees, <<>>))
      touched == {node \in state.touched : O(s, node).slots.doc = doc}
      isNoted == doc \in state.styled
      root == WebDocumentElement(made, doc)
      isLaid == doc \in DOMAIN state.laids \/ root = Null \/ WebPageAt(made, WebPageOf(made, doc)).container # Null \/ \E tree \in trees : "adopted" \in DOMAIN O(made, tree).slots
      laid == IF isLaid THEN made ELSE LET ready == CssReadyFor(made, root, trees) IN SetWebState(ready.s, [laids |-> (doc :> [ready.cx EXCEPT !.moves = Absent]) @@ WebState(ready.s).laids])
      \* New animations may resize the containers that others depend on.
      Settle(done) == IF WebState(done).owned = state.owned THEN done ELSE MotionStyled(WebUnsized(done), doc)
  IN IF state.isStyling \/ (isNoted /\ touched = {}) THEN s ELSE IF ~WebIsActive(s, doc) THEN s
     ELSE Settle(DrawnLoaded(MotionNoted(IF WebState(made).hasMotion THEN SetWebState(MotionShifted(SetWebState(laid, [isStyling |-> TRUE]), doc, IF isNoted THEN touched ELSE {}), [isStyling |-> FALSE]) ELSE laid, doc), doc, IF isNoted THEN touched ELSE {}))
MotionNoted(s, doc) ==
  LET past == WebState(s).past
      held == [one \in {one \in DOMAIN past : WebIsActive(s, one)} |-> past[one]]
      bare == SetWebState(s, [past |-> <<>>, layouts |-> <<>>, isStyling |-> TRUE])
  IN SetWebState(s, [uprooted |-> {node \in WebState(s).uprooted : O(s, node).slots.doc # doc}, past |-> (doc :> bare) @@ held, styled |-> WebState(s).styled \cup {doc}, touched |-> {node \in WebState(s).touched : O(s, node).slots.doc # doc}])
MotionDocuments(s) ==
  ConcatMap([id \in DOMAIN s.realms |-> id], LAMBDA id : LET page == WebPageAt(s, id) IN IF page.isClosed \/ page.document = Null THEN <<>> ELSE IF WebPageOf(s, page.document) # id \/ ~WebIsActive(s, page.document) THEN <<>> ELSE <<page.document>>)
MotionAllStyled(s) == WebFold(MotionStyled, s, MotionDocuments(s))
MotionIsStale(s) == LET docs == MotionDocuments(s) IN \E i \in DOMAIN docs : docs[i] \notin WebState(s).styled \/ \E node \in WebState(s).touched : O(s, node).slots.doc = docs[i]
\* What an animation's getters show, which style changes come before.
MotionFlushed(s, anim) == LET owner == O(s, anim).slots.owner IN IF owner = Absent THEN s ELSE MotionStyled(s, O(s, owner.node).slots.doc)

\* The nodes in the elements that were touched, and in the hosts of those in shadow trees, each once.
MotionScope(s, touched) ==
  LET tops == {MotionLifted(s, node) : node \in touched}
      outer == {node \in tops : WebIsConnected(s, node) /\ ~\E other \in tops : other # node /\ WebIsInclusiveAncestor(s, other, node)}
  IN ConcatMap(SetToSeqFrom(outer, <<>>), LAMBDA node : WebIncludingDescendants(s, node))
MotionLifted(s, node) == LET root == WebRoot(s, node) IN IF WebIsShadowRoot(s, root) THEN MotionLifted(s, O(s, root).slots.host) ELSE node
\* Whether a rule can make the style of one element change that of others that it isn't in.
MotionIsWide(entry) == entry.queries # <<>> \/ entry.scopes # <<>> \/ \E i \in DOMAIN entry.parts : \E k \in DOMAIN entry.parts[i].simple : MotionAsksStyle(entry.parts[i].simple[k])
MotionAsksStyle(simple) ==
  CASE simple.k = "attribute" -> simple.lower = N("style")
    [] "list" \in DOMAIN simple -> \E i \in DOMAIN simple.list : \E j \in DOMAIN simple.list[i] : \E k \in DOMAIN simple.list[i][j].simple : MotionAsksStyle(simple.list[i][j].simple[k])
    [] OTHER -> FALSE
\* Touched is empty where any style may have changed.
MotionShifted(given, doc, touched) ==
  LET root == WebDocumentElement(given, doc)
      ready == CssReadyFor(given, root, LayoutTrees(given, root))
      s == ready.s
      past == WebState(s).past
      isKnown == IF doc \notin DOMAIN past THEN FALSE ELSE WebDocumentElement(past[doc], doc) # Null
      old == CssReadyFor(past[doc], WebDocumentElement(past[doc], doc), LayoutTrees(past[doc], WebDocumentElement(past[doc], doc)))
      named == MotionNarrowed(ready.cx, MotionIsNamed)
      hasQueries == \E tree \in DOMAIN ready.cx.laid : \E i \in DOMAIN ready.cx.laid[tree].entries : MotionIsWide(ready.cx.laid[tree].entries[i])
      isWhole == touched = {} \/ ~isKnown \/ hasQueries \/ WebState(s).hasAnchors
      nodes == IF isWhole THEN WebIncludingDescendants(s, root) ELSE MotionScope(s, touched)
      targets == ConcatMap(nodes, LAMBDA node : IF WebIs(s, node, "Element") THEN MotionTargets(s, named, node, MotionIsNamed) ELSE <<>>)
      owned == IF isWhole THEN SelectSeq(WebState(s).owned, LAMBDA anim : O(s, O(s, anim).slots.owner.node).slots.doc = doc) ELSE ConcatMap(nodes, LAMBDA node : WebSlotOr(s, node, "owns", <<>>))
      others == {target \in WebState(s).veiled : O(s, target.node).slots.doc # doc \/ (~isWhole /\ target.node \notin Range(nodes))}
      hasStarting == \E tree \in DOMAIN ready.cx.laid : \E i \in DOMAIN ready.cx.laid[tree].entries : ready.cx.laid[tree].entries[i].isStarting
      isTied == WebState(s).hasAnchors /\ isKnown /\ \E i \in DOMAIN targets : MotionIsTied(s, ready.cx, targets[i])
      now == IF isTied THEN MotionTied(SetWebState(s, [isSteady |-> TRUE, layouts |-> <<>>]), ready.cx) ELSE ready.cx
      then == IF isTied THEN MotionTied(old.s, old.cx) ELSE old.cx
      start == [s |-> s, held |-> others, after |-> [now EXCEPT !.moves = IF @ = Absent THEN Absent ELSE [@ EXCEPT !.isSteady = TRUE]],
                before |-> IF isKnown THEN [then EXCEPT !.moves = ready.cx.moves] ELSE Absent]
      done == WebFold(LAMBDA acc, target : MotionStep(s, IF isKnown THEN old.s ELSE Absent, hasStarting, acc, target), start, targets)
      left == SelectSeq(owned, LAMBDA anim : IF O(done.s, anim).slots.owner = Absent THEN FALSE ELSE O(done.s, anim).slots.owner \notin Range(targets))
  IN IF root = Null THEN WebFold(MotionDropped, given, SelectSeq(WebState(given).owned, LAMBDA anim : O(given, O(given, anim).slots.owner.node).slots.doc = doc)) ELSE SetWebState(WebFold(MotionDropped, done.s, left), [veiled |-> done.held])
\* Whether a layout may give a target lengths and a fallback that it moves to (CSS Anchor Positioning 1, Style & Layout Interleaving).
MotionIsTied(s, cx, target) ==
  CssComputed(s, cx, target, N("position")) \in {N("absolute"), N("fixed")} /\ MotionIsTimed(MotionWays(s, cx, target))
\* Styles with what a layout finds of anchored boxes.
MotionTied(s, cx) == LET laid == LayoutFor(s, cx.doc).cx IN IF laid = Absent THEN cx ELSE [cx EXCEPT !.ties = laid.ties, !.tries = laid.tries]
\* Style data with only the rules whose blocks pass, whatever container they ask about.
MotionNarrowed(cx, Test(_)) ==
  LET Narrow(entries) == LET fitting == SelectSeq(entries, LAMBDA entry : Test(entry.block)) IN [i \in DOMAIN fitting |-> [fitting[i] EXCEPT !.queries = <<>>]] \o <<>>
  IN [cx EXCEPT !.laid = [tree \in DOMAIN cx.laid |-> [cx.laid[tree] EXCEPT !.entries = Narrow(@)]]]
\* The [node, pseudo] targets of an element that a rule or style with these properties may apply to.
MotionTargets(s, named, node, Test(_)) ==
  LET entries == named.laid[WebRoot(s, node)].entries
      others == UNION {Range(named.laid[tree].entries) : tree \in DOMAIN named.laid}
      shadow == WebShadowOf(s, node)
      isOpen == others # {} /\ (WebLink(s, node, "assigned") # Null \/ WebHasAttr(s, node, N("part")) \/ (IF shadow = Null THEN FALSE ELSE named.laid[shadow].entries # <<>>))
      Applies(pseudo) == isOpen \/ CssApplies(s, named, [node |-> node, pseudo |-> pseudo], entries, node, pseudo, CssBase(2, 0, CssEmptyLaid)) # <<>>
      own == {O(s, anim).slots.owner.pseudo : anim \in Range(WebSlotOr(s, node, "owns", <<>>))}
      isMain == <<>> \in own \/ Test(CssInlineOf(s, node)) \/ Applies(<<>>)
      wanted == SortCodeUnits({pseudo \in {entry.pseudo : entry \in others} \cup own : pseudo # <<>> /\ ~MorphIs(pseudo) /\ ~\E one \in CssHighlights : FetchStarts(pseudo, <<58, 58>> \o one) /\ (pseudo \in own \/ Applies(pseudo))})
  IN (IF isMain THEN <<[node |-> node, pseudo |-> <<>>]>> ELSE <<>>) \o [i \in DOMAIN wanted |-> [node |-> node, pseudo |-> wanted[i]]] \o (LET morphs == MorphAll(s, node) IN [i \in DOMAIN morphs |-> [node |-> node, pseudo |-> morphs[i]]])
\* Styles that know the rules of a target and of what it inherits from.
MotionKnow(s, cx, target) ==
  LET up == MotionKnow(s, cx, CssParentOf(s, target)) IN
  IF target = Absent THEN cx ELSE IF target \in DOMAIN cx.known THEN cx ELSE [up EXCEPT !.known = (target :> [matches |-> CssMatchesFor(s, up, target), values |-> <<>>, moves |-> IF cx.moves = Absent THEN <<>> ELSE MotionMovesOn(cx.moves.from, target)]) @@ @]
\* Whether a pseudo-element is there to be animated.
MotionIsMade(s, cx, target) ==
  CASE target.pseudo \in {N("::before"), N("::after")} -> CssComputed(s, cx, target, N("content")) \notin {N("none"), N("normal")}
    [] target.pseudo = N("::marker") -> N("list-item") \in Range(WebSplit(CssComputed(s, cx, [target EXCEPT !.pseudo = <<>>], N("display")), 1, 1, <<>>))
    [] target.pseudo = N("::backdrop") -> LayoutIsTop(s, target.node)
    [] target.pseudo # <<>> /\ MorphIs(target.pseudo) -> MorphHas(s, target)
    [] OTHER -> TRUE
MotionIsShown(s, cx, held, target) ==
  target = Absent \/ (IF target = Absent THEN TRUE ELSE (target \in held \/ CssComputed(s, cx, target, N("display")) # N("none")) /\ MotionIsShown(s, cx, held, CssParentOf(s, target)))
\* What a style change event does to a target: old is the state of the one before.
MotionStep(s, old, hasStarting, given, target) ==
  LET isAnew == WebState(s).uprooted # {} /\ \E i \in DOMAIN CssAncestors(s, target.node) : CssAncestors(s, target.node)[i] \in WebState(s).uprooted
      acc == IF isAnew THEN [given EXCEPT !.s = WebFold(MotionDropped, @, MotionOwnedBy(@, target))] ELSE given
      after == MotionKnow(s, acc.after, target)
      base == [after EXCEPT !.moves = Absent]
      node == target.node
      wasThere == IF old = Absent \/ isAnew THEN FALSE ELSE IF node.id > old.objs.size THEN FALSE ELSE WebIsConnected(old, node) /\ O(old, node).slots.doc = after.doc /\ CssIsFlat(old, node)
      before == IF wasThere THEN MotionKnow(old, acc.before, target) ELSE acc.before
      wasShown == IF wasThere THEN CssIsShown(old, before, target) /\ MotionIsMade(old, before, target) ELSE FALSE
      starting == [after EXCEPT !.starting = target, !.known = [one \in DOMAIN @ \ {target} |-> @[one]]]
      from == IF wasShown THEN [s |-> old, cx |-> before] ELSE IF hasStarting THEN [s |-> s, cx |-> MotionKnow(s, starting, target)] ELSE Absent
      \* An element that starts without a box has nothing to change from but its display.
      isBare == ~wasShown /\ (IF from = Absent THEN TRUE ELSE CssComputed(from.s, from.cx, target, N("display")) = N("none"))
      \* A backdrop stays while its element's overlay changes.
      isLeaving == target.pseudo = N("::backdrop") /\ LET owner == [target EXCEPT !.pseudo = <<>>] IN \E anim \in Range(MotionOwnedBy(acc.s, owner)) : MotionIsRun(acc.s, anim, owner, N("overlay"))
      isUp == CssIsFlat(s, node) /\ MotionIsShown(s, base, acc.held, CssParentOf(s, target)) /\ (MotionIsMade(s, base, target) \/ isLeaving)
      way == MotionWays(s, after, target)
      shown == IF isUp THEN MotionTurned(s, after, from, way, target, acc.s, N("display")) ELSE acc.s
      isHeld == \E anim \in Range(MotionOwnedBy(shown, target)) : MotionIsRun(shown, anim, target, N("display"))
      isShown == isUp /\ (isHeld \/ CssComputed(s, base, target, N("display")) # N("none"))
      \* An animation of display keeps an element that was there, until the frame that tells of its end.
      isDisplayed == IF ~isUp \/ isShown THEN FALSE ELSE MotionDisplays(s, base, target)
      IsOver(anim) == O(shown, anim).slots.seen.phase = "after"
      isVeiled == MotionOn(after, target, N("display")) # <<>> /\ CssComputed(s, after, target, N("display")) = N("none")
      isKept == isDisplayed /\ ~isVeiled /\ (wasShown \/ \E i \in DOMAIN MotionOwnedBy(shown, target) : ~IsOver(MotionOwnedBy(shown, target)[i]))
      gone == WebFold(LAMBDA t, anim : IF (isDisplayed \/ O(t, anim).slots.class = "transition") /\ MotionSeenNow(t, anim).phase = "after" THEN MotionForgotten(MotionNotice(t, anim), anim) ELSE MotionDropped(t, anim), shown, MotionOwnedBy(shown, target))
      moving == IF isBare THEN Absent ELSE from
      names == SortCodeUnits(MotionShiftNames(s, after, moving, way, target, shown) \ {N("display")})
      turned == WebFold(LAMBDA t, name : MotionTurned(s, after, moving, way, target, t, name), shown, names)
  IN [s |-> IF isShown \/ isKept THEN MotionAnimated(s, base, target, turned) ELSE gone, held |-> IF isHeld \/ isKept THEN acc.held \cup {target} ELSE acc.held, after |-> after, before |-> before]
MotionDisplays(s, cx, target) ==
  LET names == MotionItems(s, cx, target, N("animation-name"))
      Shows(rule) == rule # Absent /\ (IF rule = Absent THEN FALSE ELSE \E i \in DOMAIN rule.rules : WebStyleFind(rule.rules[i].block, N("display")) # Absent)
  IN \E i \in DOMAIN names : IF names[i] = <<CssWord(N("none"))>> THEN FALSE ELSE Shows(MotionRuleOf(s, cx, target, names[i][1].v))
MotionOwnedBy(t, target) == SelectSeq(WebSlotOr(t, target.node, "owns", <<>>), LAMBDA anim : O(t, anim).slots.owner = target)
\* A list-valued property's items, each a list of parts, which others of its group repeat.
MotionItems(s, cx, target, name) == CssPartLayers(CssPartsOfText(name, CssComputed(s, cx, target, name)))
\* The items of a timing function property, without the rounding of its computed value.
MotionEasings(s, cx, target, name) ==
  LET items == MotionItems(s, cx, target, name)
      shown == [i \in DOMAIN items |-> CssText(items[i])] \o <<>>
      candidates == CssCandidates(CssMatchesOf(s, cx, target), {name})
      d == Head(candidates).d
      given == LET list == CssCommas(CssTokensOf(d.typed)) IN [i \in DOMAIN list |-> CssRawText(CssTrim(list[i]))] \o <<>>
      isExact == IF candidates = <<>> THEN FALSE ELSE IF d.typed = Absent \/ d.typed = d.value THEN FALSE ELSE [i \in DOMAIN given |-> MotionEasingShown(given[i])] \o <<>> = shown
  IN IF isExact THEN [i \in DOMAIN given |-> MotionEasing(given[i])] \o <<>> ELSE shown
MotionItem(list, i) == list[((i - 1) % Len(list)) + 1]
MotionMs(part) ==
  LET node == IF part.t = "math" THEN CssSimplified(part.tree, CssAbsolute) ELSE part
      scale == IF node.unit = N("ms") THEN 1000 ELSE 1000000
      whole == MathRound(NumMul(node.n, NumFromInt(scale)))
  IN IF NumIsFinite(whole) THEN NumDiv(whole, NumFromInt(1000)) ELSE node.n

\* Transitions. The ways of a target are the items of its transition-* properties.
MotionWays(s, cx, target) ==
  LET Of(name) == MotionItems(s, cx, target, name) IN
  [names |-> Of(N("transition-property")), durations |-> Of(N("transition-duration")), delays |-> Of(N("transition-delay")), easings |-> MotionEasings(s, cx, target, N("transition-timing-function")), modes |-> Of(N("transition-behavior"))]
\* The properties that an item of transition-property stands for, or Absent for all of them.
MotionSpread(s, cx, target, item) ==
  LET text == CssText(item)
      name == WebStyleName(text)
      style == WebStyles[name]
  IN IF text = N("all") THEN Absent ELSE IF WebIsCustomStyle(text) THEN {text} ELSE IF text = N("none") \/ name \notin DOMAIN WebStyles THEN {}
     ELSE {CssPhysicalName(s, cx, target, one) : one \in IF style.longhands = <<>> THEN {name} ELSE Range(style.longhands)}
MotionMatching(s, cx, target, way, name) ==
  LET found == {i \in DOMAIN way.names : LET names == MotionSpread(s, cx, target, way.names[i]) IN names = Absent \/ (IF names = Absent THEN TRUE ELSE name \in names)} IN
  IF found = {} THEN 0 ELSE CHOOSE i \in found : \A j \in found : j <= i
MotionIsOf(t, anim, target, name) == LET slots == O(t, anim).slots IN slots.owner = target /\ slots.class = "transition" /\ slots.name = name
MotionIsRun(t, anim, target, name) == MotionIsOf(t, anim, target, name) /\ MotionState(t, anim) \in {"running", "paused"}
\* The properties whose values a target's rules or what it inherits give, which are the ones that may differ.
MotionDeclared(s, cx, target) ==
  LET matches == cx.known[target].matches
      own == UNION {{matches[i].block[k].name : k \in DOMAIN matches[i].block} : i \in DOMAIN matches}
      IsPassed(name) == IF WebIsCustomStyle(name) THEN LET known == CssRegistration(cx, name) IN IF known = Absent THEN TRUE ELSE known.inherits ELSE WebStyles[name].isInherited
      above == CssParentOf(s, target)
  IN {CssPhysicalName(s, cx, target, name) : name \in {one \in own : WebIsCustomStyle(one) \/ one \in DOMAIN WebStyles}} \cup (IF above = Absent THEN {} ELSE {name \in MotionDeclared(s, cx, above) : IsPassed(name)})
MotionIsTimed(way) == \E i \in DOMAIN way.names : NumLess(PosZero, NumAdd(MotionMs(MotionItem(way.durations, i)[1]), MotionMs(MotionItem(way.delays, i)[1])))
MotionShiftNames(s, cx, from, way, target, t) ==
  LET own == {O(t, anim).slots.name : anim \in {anim \in Range(MotionOwnedBy(t, target)) : O(t, anim).slots.class = "transition"}}
      registered == DOMAIN cx.registry \cup DOMAIN cx.registered \cup DOMAIN from.cx.registry \cup DOMAIN from.cx.registered
      declared == MotionDeclared(s, cx, target) \cup MotionDeclared(from.s, from.cx, target) \cup {name \in registered : CssRegistration(cx, name) # CssRegistration(from.cx, name)}
      spread == [i \in DOMAIN way.names |-> MotionSpread(s, cx, target, way.names[i])] \o <<>>
      May(name) == \E i \in DOMAIN spread : spread[i] = Absent \/ (IF spread[i] = Absent THEN TRUE ELSE name \in spread[i])
  IN own \cup (IF from = Absent \/ ~MotionIsTimed(way) THEN {} ELSE {name \in declared : May(name) /\ (WebIsCustomStyle(name) \/ (IF WebIsCustomStyle(name) THEN TRUE ELSE WebStyles[name].longhands = <<>> /\ WebStyles[name].motion # "none"))})
MotionTextOf(s, cx, target, name) ==
  LET text == CssComputed(s, cx, target, name)
      ties == IF target \in DOMAIN cx.ties THEN cx.ties[target] ELSE <<>>
  IN IF WebIsCustomStyle(name) THEN CssCustomText(s, cx, target, name) ELSE IF name \notin AnchorNamed THEN text ELSE IF ~AnchorIsNamed(text) THEN text
     ELSE IF name \in DOMAIN ties THEN ties[name] ELSE Absent
\* The syntax of a custom property, Empty where it has none, or Absent for any other property.
MotionSyntax(cx, name) == IF ~WebIsCustomStyle(name) THEN Absent ELSE LET known == CssRegistration(cx, name) IN IF known = Absent THEN Empty ELSE known.node
\* Whether two values can be interpolated without a jump.
MotionIsSmooth(s, cx, target, name, a, b) ==
  LET node == MotionSyntax(cx, name)
      Of(text) == TweenOf(s, cx, target, name, node, IF text = Absent THEN Empty ELSE text)
  IN name \notin {N("overlay"), N("display"), N("content-visibility")} /\ TweenMerged(name, node, TweenBetween(TweenHalf), Of(a).parts, Of(b).parts) # Absent
\* Starts, turns round or cancels the transition of a property in the state t (§3), whose styles come from s.
MotionTurned(s, cx, from, way, target, t, name) ==
  LET olds == SelectSeq(MotionOwnedBy(t, target), LAMBDA anim : MotionIsOf(t, anim, target, name))
      old == olds[1]
      slots == O(t, old).slots
      hasOld == olds # <<>>
      isRunning == hasOld /\ (IF hasOld THEN MotionIsRun(t, old, target, name) ELSE FALSE)
      i == MotionMatching(s, cx, target, way, name)
      duration == MotionMs(MotionItem(way.durations, i)[1])
      delay == MotionMs(MotionItem(way.delays, i)[1])
      isTimed == NumLess(PosZero, NumAdd(MathMax2(duration, PosZero), delay))
      a == MotionTextOf(from.s, from.cx, target, name)
      b == MotionTextOf(s, cx, target, name)
      \* Animations over a transition don't turn it.
      under == IF MotionOn(cx, target, name) = <<>> THEN b ELSE MotionTextOf(s, [cx EXCEPT !.moves = Absent], target, name)
      isMarked == WebIsCustomStyle(name) /\ (CssAreTainted(CssCustomOf(from.s, from.cx, target, name, {}).ts) \/ CssAreTainted(CssCustomOf(s, cx, target, name, {}).ts))
      Can(one, two) == MotionItem(way.modes, i)[1] = CssWord(N("allow-discrete")) \/ MotionIsSmooth(s, cx, target, name, one, two)
      cleared == IF ~hasOld THEN t ELSE IF isRunning THEN MotionDropped(t, old) ELSE MotionForgotten(MotionNotice(t, old), old)
      Start(first, factor) ==
        LET Scaled(n) == IF factor = OneNum THEN n ELSE NumMul(n, factor) IN
        MotionStarted(cleared, target, name, MotionSyntax(cx, name), isMarked, a, b, [MotionTimingStart EXCEPT !.duration = Scaled(duration), !.delay = IF NumLess(delay, PosZero) THEN Scaled(delay) ELSE delay, !.fill = N("backwards"), !.easing = MotionItem(way.easings, i)], [to |-> b, first |-> first, factor |-> factor])
      progress == IF slots.effect = Null THEN PosZero ELSE LET place == MotionPlaceOf(t, old, FALSE) IN IF place.progress = Absent THEN PosZero ELSE place.progress
      factor == MathMin2(MathMax2(NumAbs(NumAdd(NumMul(progress, slots.factor), NumSub(OneNum, slots.factor))), PosZero), OneNum)
  IN CASE i = 0 -> cleared
       [] from = Absent \/ (hasOld /\ (IF hasOld THEN slots.to = under ELSE FALSE)) -> t
       [] (a = Absent \/ b = Absent) /\ ~WebIsCustomStyle(name) -> cleared
       [] a = b \/ ~isTimed -> cleared
       [] ~Can(a, b) -> cleared
       [] isRunning /\ (IF isRunning THEN slots.first = b ELSE FALSE) -> Start(slots.to, factor)
       [] OTHER -> Start(a, OneNum)
MotionStarted(t, target, name, node, isMarked, a, b, timing, extra) ==
  LET \* A value that gives the guaranteed-invalid one.
      Missing == [name |-> name, text |-> <<>>, list |-> <<CssDeclared([name |-> name, value |-> IF node = Empty THEN N("var(--)") ELSE N("initial")], FALSE)>>]
      Frame(offset, text) == [offset |-> offset, easing |-> N("linear"), composite |-> N("auto"), values |-> <<IF text = Absent THEN Missing ELSE IF isMarked THEN [MotionValue(name, text) EXCEPT !.list = [i \in DOMAIN @ |-> @[i] @@ [isTainted |-> TRUE]] \o <<>>] ELSE MotionValue(name, text)>>]
      frames == <<Frame(PosZero, a), Frame(OneNum, b)>>
      order == WebNextId(t)
      fields == extra @@ [class |-> "transition", owner |-> target, name |-> name, place |-> order.v]
  IN MotionOwn(order.s, "CSSTransition", target, [timing |-> timing, frames |-> frames], fields, TRUE)
\* Makes an animation for a target, and plays or pauses it.
MotionOwn(t, interface, target, given, fields, isPlaying) ==
  LET doc == O(t, target.node).slots.doc
      Make(u) ==
        LET effect == WebAlloc(u, "KeyframeEffect", given @@ [MotionEffectStart EXCEPT !.target = target.node, !.pseudo = target.pseudo])
            page == Document_get_timeline(effect.s, doc)
            anim == WebAlloc(page.s, interface, [none |-> TRUE])
            filled == SetSlots(MotionMade(anim.s, anim.v), anim.v, fields @@ [made |-> effect.v])
            timed == MotionSetEffect(MotionSetTimeline(filled, anim.v, WebFieldOr(fields, "line", Val(page))), anim.v, effect.v)
            kept == WebRemember(SetWebState(timed, [owned |-> Append(WebState(timed).owned, anim.v)]), target.node, [owns |-> Append(WebSlotOr(timed, target.node, "owns", <<>>), anim.v)])
        IN Ok(IF isPlaying THEN MotionPlay(kept, anim.v, TRUE).s ELSE MotionPause(kept, anim.v).s, Undefined)
  IN WebInPage(t, WebPageOf(t, doc), Make).s
\* Takes an animation from its element, which cancels it, or only forgets one that is complete.
MotionForgotten(t, anim) ==
  LET node == O(t, anim).slots.owner.node
      Others(list) == SelectSeq(list, LAMBDA one : one # anim)
  IN WebRemember(SetWebState(SetSlots(t, anim, [owner |-> Absent]), [owned |-> Others(WebState(t).owned)]), node, [owns |-> Others(O(t, node).slots.owns)])
MotionDropped(t, anim) == LET order == WebNextId(MotionForgotten(MotionCancel(t, anim), anim)) IN SetSlots(order.s, anim, [order |-> order.v, isUnlisted |-> TRUE])

\* CSS animations. The rule of a name is the last one in the nearest tree that has one, from the tree of the rule that names it (CSS Shadow 1 §3.3).
MotionTrees(s, node) == LET root == WebRoot(s, node) IN <<root>> \o (IF WebIsShadowRoot(s, root) THEN MotionTrees(s, O(s, root).slots.host) ELSE <<>>)
MotionRuleOf(s, cx, target, name) ==
  LET won == CssCandidates(CssMatchesOf(s, cx, target), {N("animation-name")}) IN
  IF FetchStarts(name, N("-ua-")) THEN MorphKeyframes(s, cx, target, name) ELSE MotionRuleIn(cx, MotionTrees(s, IF won = <<>> THEN target.node ELSE won[1].tree), "keyframes", name)
\* The last rule of a kind and a name in the first of the trees that has one.
MotionRuleIn(cx, trees, kind, name) ==
  LET Rules(tree) == SelectSeq(IF tree = cx.doc THEN cx.facts ELSE CssFactsOf(cx.laid[tree]), LAMBDA fact : fact.k = kind /\ fact.name = name)
      found == SelectSeq(trees, LAMBDA tree : Rules(tree) # <<>>)
      rules == Rules(found[1])
  IN IF found = <<>> THEN Absent ELSE rules[Len(rules)] @@ [tree |-> found[1]]
MotionKeyEasing(block, shown) ==
  LET own == SelectSeq(block, LAMBDA d : d.name = N("animation-timing-function"))
      typed == own[Len(own)].typed
  IN IF own = <<>> THEN shown ELSE IF typed = Absent THEN shown ELSE IF MotionEasingShown(typed) = shown THEN MotionEasing(typed) ELSE shown
\* The keyframes of a rule for a target (CSS Animations 2 §3.2), whose own easing they start from.
MotionRuleFrames(s, cx, target, rule, easing) ==
  LET Value(d) == CssValued(s, cx, target, d.name, CssSettled(s, cx, target, <<MotionRival(d)>>))
      Latest(block, name, default) == LET own == SelectSeq(block, LAMBDA d : d.name = name) IN IF own = <<>> THEN default ELSE Value(own[Len(own)])
      Of(d) == LET name == IF WebIsCustomStyle(d.name) THEN d.name ELSE CssPhysicalName(s, cx, target, d.name) IN [name |-> name, text |-> d.value, list |-> <<[tree |-> rule.tree, spaces |-> rule.spaces] @@ (IF d.from = Absent THEN [d EXCEPT !.name = name] ELSE d)>>]
      Moves(d) == d.name \notin MotionProperties /\ (WebIsCustomStyle(d.name) \/ (IF WebIsCustomStyle(d.name) THEN TRUE ELSE d.name \in DOMAIN WebStyles /\ MotionCanMove(d.name)))
      Each(frame) ==
        LET block == SelectSeq(frame.block, Moves) IN
        [i \in DOMAIN frame.keys |-> [offset |-> TimelineKeyOf(frame.keys[i]), easing |-> MotionKeyEasing(frame.block, Latest(frame.block, N("animation-timing-function"), easing)),
                                      composite |-> Latest(frame.block, N("animation-composition"), N("auto")), values |-> [k \in DOMAIN block |-> Of(block[k])] \o <<>>]]
      given == ConcatMap(rule.rules, Each)
      Merged(list, more) == WebFold(LAMBDA acc, value : Append(SelectSeq(acc, LAMBDA one : one.name # value.name), value), list, more)
      Group(acc, frame) ==
        LET same == {i \in DOMAIN acc : acc[i].offset = frame.offset /\ MotionEasingShown(acc[i].easing) = MotionEasingShown(frame.easing) /\ acc[i].composite = frame.composite}
            after == {i \in DOMAIN acc : IF TimelineIsSpot(frame.offset) THEN FALSE ELSE IF TimelineIsSpot(acc[i].offset) THEN TRUE ELSE NumLess(frame.offset, acc[i].offset)}
            at == IF after = {} THEN Len(acc) + 1 ELSE CHOOSE i \in after : \A j \in after : i <= j
        IN IF same # {} THEN [acc EXCEPT ![CHOOSE i \in same : TRUE].values = Merged(@, frame.values)]
           ELSE SubSeq(acc, 1, at - 1) \o <<[frame EXCEPT !.values = Merged(<<>>, @)]>> \o SubSeq(acc, at, Len(acc))
  IN IF \A i \in DOMAIN given : given[i].values = <<>> THEN <<>> ELSE WebFold(Group, <<>>, given)
MotionAnimated(s, cx, target, t) ==
  LET Of(name) == MotionItems(s, cx, target, name)
      names == Of(N("animation-name"))
      durations == Of(N("animation-duration"))
      delays == Of(N("animation-delay"))
      counts == Of(N("animation-iteration-count"))
      directions == Of(N("animation-direction"))
      fills == Of(N("animation-fill-mode"))
      easings == MotionEasings(s, cx, target, N("animation-timing-function"))
      modes == Of(N("animation-composition"))
      states == Of(N("animation-play-state"))
      lines == Of(N("animation-timeline"))
      starts == Of(N("animation-range-start"))
      ends == Of(N("animation-range-end"))
      centers == Of(N("animation-range-center"))
      rules == [i \in DOMAIN names |-> IF names[i] = <<CssWord(N("none"))>> THEN Absent ELSE MotionRuleOf(s, cx, target, names[i][1].v)] \o <<>>
      Timing(i) ==
        LET duration == MotionItem(durations, i)[1]
            count == MotionItem(counts, i)[1]
        IN [MotionTimingStart EXCEPT !.duration = IF duration.t = "word" THEN IF CssText(MotionItem(lines, i)) = N("auto") THEN PosZero ELSE Absent ELSE MotionMs(duration), !.delay = MotionMs(MotionItem(delays, i)[1]), !.fill = CssText(MotionItem(fills, i)), !.direction = CssText(MotionItem(directions, i)),
                                     !.iterations = IF count.t = "word" THEN PosInf ELSE IF count.t = "math" THEN CssSimplified(count.tree, CssAbsolute).n ELSE count.n]
      old == SelectSeq(MotionOwnedBy(t, target), LAMBDA anim : O(t, anim).slots.class = "animation")
      Match(acc, i) ==
        LET same == {k \in DOMAIN acc.left : O(t, acc.left[k]).slots.name = names[i][1].v}
            last == CHOOSE k \in same : \A j \in same : O(t, acc.left[j]).slots.place <= O(t, acc.left[k]).slots.place
        IN IF rules[i] = Absent THEN acc ELSE IF same = {} THEN acc ELSE [left |-> SubSeq(acc.left, 1, last - 1) \o SubSeq(acc.left, last + 1, Len(acc.left)), found |-> (i :> acc.left[last]) @@ acc.found]
      matched == WebFold(Match, [left |-> old, found |-> <<>>], Reverse([i \in DOMAIN names |-> i]))
      Put(u, i) ==
        LET easing == MotionItem(easings, i)
            mode == CssText(MotionItem(states, i))
            fields == [easing |-> easing, mode |-> mode, place |-> i, basis |-> CssText(MotionItem(modes, i)), line |-> CssText(MotionItem(lines, i))]
            frames == MotionRuleFrames(s, cx, target, rules[i], easing)
            ranges == [rangeStart |-> CssText(MotionItem(starts, i)), rangeEnd |-> CssText(MotionItem(ends, i)), rangeCenter |-> CssText(MotionItem(centers, i))]
            own == TimelineCoursed(u, target, MotionItem(lines, i))
            isTimed == fields.line = N("auto")
            given == [timing |-> Timing(i), frames |-> frames, composite |-> fields.basis]
        IN IF rules[i] = Absent THEN u
           ELSE IF i \in DOMAIN matched.found THEN MotionRestyled(TimelineRestyled(u, matched.found[i], target, MotionItem(lines, i), ranges), matched.found[i], given, [name \in DOMAIN fields \ {"line", "basis"} |-> fields[name]])
           ELSE MotionOwn(IF isTimed THEN u ELSE own.s, "CSSAnimation", target, given, (IF isTimed THEN ranges ELSE ranges @@ [line |-> own.v]) @@ [course |-> fields.line, class |-> "animation", owner |-> target, name |-> names[i][1].v, easing |-> easing, mode |-> mode, place |-> i], mode # N("paused"))
  IN IF names = <<<<CssWord(N("none"))>>>> /\ old = <<>> THEN t ELSE WebFold(Put, WebFold(MotionDropped, t, matched.left), [i \in DOMAIN names |-> i])
\* Brings a CSS animation up to its style, but for what script has set since (CSS Animations 2 §2).
MotionRestyled(t, anim, given, fields) ==
  LET slots == O(t, anim).slots
      effect == slots.made
      now == O(t, effect).slots
      timing == [name \in DOMAIN given.timing |-> IF name \in slots.fixed THEN now.timing[name] ELSE given.timing[name]]
      frames == IF "frames" \in slots.fixed THEN now.frames ELSE given.frames
      isOwn == effect # Null /\ slots.effect = effect
      s1 == IF ~isOwn \/ (now.frames = frames /\ now.composite = given.composite) THEN t ELSE SetSlots(t, effect, [frames |-> frames, composite |-> given.composite])
      s2 == MotionKept(s1, anim, fields)
      s3 == IF ~isOwn \/ now.timing = timing THEN s2 ELSE MotionUpdated(SetSlots(s2, effect, [timing |-> timing]), anim, FALSE, FALSE)
  IN IF fields.mode = slots.mode \/ "play" \in slots.fixed \/ MotionState(s3, anim) = "idle" THEN s3 ELSE IF fields.mode = N("paused") THEN MotionPause(s3, anim).s ELSE MotionPlay(s3, anim, FALSE).s
\* Notes what script has set, so that the style doesn't set it again.
MotionFixed(s, anim, names) == IF anim = Null THEN s ELSE LET slots == O(s, anim).slots IN IF slots.class # "animation" \/ names \subseteq slots.fixed THEN s ELSE SetSlots(s, anim, [fixed |-> slots.fixed \cup names])
\* The keyframes of a CSS animation with those at either end for the properties that its rule leaves out there.
MotionFilledFrames(s, effect) ==
  LET slots == O(s, effect).slots
      anim == slots.animation
      own == O(s, anim).slots
      isRule == IF anim = Null THEN FALSE ELSE own.class = "animation" /\ slots.target # Null /\ "frames" \notin own.fixed /\ own.made = effect
      target == [node |-> slots.target, pseudo |-> slots.pseudo]
      ready == CssReady(s, slots.target)
      cx == [ready.cx EXCEPT !.moves = Absent]
      frames == slots.frames
      isShown == CssHasStyle(ready.s, target) /\ CssIsShown(ready.s, cx, target)
      \* A color shows as the one that it stands for.
      Inked(name, text) ==
        IF FetchFind(text, N("currentcolor"), 1) = 0 \/ WebIsCustomStyle(name) THEN text
        ELSE CssText(CssEachComputed(CssGivenParts(name, CssNoSpace(CssTokensOf(text))), (CssChannelKey(N("currentcolor")) :> PseudoInk(ready.s, cx, target)) @@ CssAbsolute, Empty, FALSE))
      NamesIn(list) == UNION {{value.name : value \in Range(list[i].values)} : i \in DOMAIN list}
      placed == MotionPlacedFrames(ready.s, anim, frames)
      IsBeyond(at, offset) == IF at = Absent THEN FALSE ELSE at = offset \/ (IF offset = OneNum THEN NumLess(offset, at) ELSE NumLess(at, offset))
      Edge(offset) ==
        LET all == SortCodeUnits(NamesIn(SelectSeq(placed, LAMBDA frame : frame.computed # Absent)) \ NamesIn(SelectSeq(placed, LAMBDA frame : IsBeyond(frame.computed, offset))))
            names == SelectSeq(all, LAMBDA name : MotionTextOf(ready.s, cx, target, name) # Absent) IN
        [i \in DOMAIN names |-> [name |-> names[i], text |-> Inked(names[i], MotionTextOf(ready.s, cx, target, names[i])), list |-> <<>>]] \o <<>>
      \* Adds the values to the frame at that offset that has the element's own easing and composite operation, or to a new one.
      Ended(list, offset) ==
        LET own2 == Edge(offset)
            at == {i \in DOMAIN list : list[i].offset = offset /\ list[i].easing = own.easing /\ list[i].composite = N("auto")}
            made == <<[offset |-> offset, easing |-> own.easing, composite |-> N("replace"), values |-> own2]>>
        IN IF own2 = <<>> THEN list ELSE IF at # {} THEN [list EXCEPT ![CHOOSE i \in at : TRUE].values = @ \o own2] ELSE IF offset = PosZero THEN made \o list ELSE list \o made
      Text(value) == CssValued(ready.s, cx, target, value.name, CssSettled(ready.s, cx, target, <<MotionRival([value.list[1] EXCEPT !.name = value.name])>>))
      Shown(value) == IF value.list = <<>> \/ WebIsCustomStyle(value.name) THEN value ELSE [value EXCEPT !.text = Inked(value.name, Text(value))]
      shown == [i \in DOMAIN frames |-> [frames[i] EXCEPT !.values = [k \in DOMAIN @ |-> Shown(@[k])]]] \o <<>>
  IN IF ~isRule \/ frames = <<>> \/ ~isShown THEN frames ELSE Ended(Ended(SelectSeq(shown, LAMBDA frame : ~TimelineIsSpot(frame.offset)), PosZero), OneNum) \o SelectSeq(shown, LAMBDA frame : TimelineIsSpot(frame.offset))

\* Events (CSS Animations 2 §4.1 and CSS Transitions 2 §5.1). An animation's seen is its phase and iteration at the
\* last frame that looked.
MotionSeenNow(s, anim) ==
  LET slots == O(s, anim).slots
      time == MotionTime(s, anim)
      place == MotionPlace([MotionTimingOf(s, anim) EXCEPT !.fill = N("both")], TimelineBent(slots, time), NumLess(slots.rate, PosZero), TimelineIsAtEdge(s, anim))
  IN IF slots.effect = Null THEN [phase |-> IF time = Absent THEN "idle" ELSE IF NumLess(time, PosZero) THEN "before" ELSE "after", index |-> PosZero, active |-> PosZero]
     ELSE [phase |-> place.phase, index |-> place.index, active |-> IF place.active = Absent THEN PosZero ELSE place.active]
MotionTell(s, anim, kind, elapsed, at) ==
  LET slots == O(s, anim).slots
      isTurn == slots.class = "transition"
      type == IF isTurn THEN N("transition") ELSE N("animation")
      name == IF isTurn THEN [propertyName |-> Str(slots.name)] ELSE [animationName |-> Str(slots.name)]
      fields == name @@ [elapsedTime |-> Num(NumDiv(elapsed, NumFromInt(1000))), pseudoElement |-> Str(slots.owner.pseudo), animation |-> anim, bubbles |-> True]
      event == [target |-> slots.owner.node, anim |-> anim, interface |-> IF isTurn THEN "TransitionEvent" ELSE "AnimationEvent", type |-> type \o kind, fields |-> fields, at |-> at, rank |-> MotionOrder(s, anim)]
  IN SetWebState(s, [motionEvents |-> Append(WebState(s).motionEvents, event)])
MotionNotice(s, anim) ==
  LET slots == O(s, anim).slots
      isTurn == slots.class = "transition"
      isPending == slots.pending # "none"
      was == slots.seen.phase
      now == MotionSeenNow(s, anim)
      is == IF isTurn /\ isPending /\ was \in {"idle", "pending"} THEN "pending" ELSE now.phase
      t == IF slots.effect = Null THEN [MotionTimingStart EXCEPT !.duration = PosZero] ELSE MotionTimingOf(s, anim)
      length == MotionActiveTime(t)
      first == MathMax2(MathMin2(NumSub(PosZero, t.delay), length), PosZero)
      last == MathMax2(MathMin2(NumSub(MotionEnd(t), t.delay), length), PosZero)
      edge == IF NumLess(now.index, slots.seen.index) THEN NumAdd(now.index, OneNum) ELSE now.index
      turned == NumMul(NumSub(edge, t.iterationStart), MotionDuration(t))
      begin == <<N("start"), first>>
      run == IF isTurn THEN <<<<N("run"), first>>>> ELSE <<>>
      early == {"idle", "pending", "before"}
      told == CASE was = "idle" /\ is \in {"pending", "before"} -> run
                [] was \in early /\ is = "active" -> (IF was = "idle" THEN run ELSE <<>>) \o <<begin>>
                [] was \in early /\ is = "after" -> (IF was = "idle" THEN run ELSE <<>>) \o <<begin, <<N("end"), last>>>>
                [] was = "active" /\ is = "before" -> <<<<N("end"), first>>>>
                [] was = "active" /\ is = "after" -> <<<<N("end"), last>>>>
                [] was = "active" /\ is = "active" -> IF isTurn \/ now.index = slots.seen.index THEN <<>> ELSE <<<<N("iteration"), turned>>>>
                [] was = "after" /\ is = "active" -> <<<<N("start"), last>>>>
                [] was = "after" /\ is = "before" -> <<<<N("start"), last>>, <<N("end"), first>>>>
                [] OTHER -> <<>>
      \* An animation of display lets go of its element at its end.
      Restyled(u) == IF ~isTurn /\ is = "after" THEN LET marked == WebState(u) IN IF marked.styled = {} THEN u ELSE SetWebState(u, [touched |-> marked.touched \cup {slots.owner.node}]) ELSE u
      Tell(u, one) == MotionTell(u, anim, one[1], one[2], MotionToOrigin(u, anim, NumAdd(one[2], t.delay)))
  IN IF ~isTurn /\ isPending THEN s ELSE IF was = is /\ now.index = slots.seen.index THEN s ELSE WebFold(Tell, WebRemember(Restyled(s), anim, [seen |-> [phase |-> is, index |-> now.index]]), told)
\* Whether an animation has changed phase or iteration since the last frame.
MotionIsUntold(s) ==
  LET owned == WebState(s).owned
      Changed(anim) ==
        LET slots == O(s, anim).slots
            now == MotionSeenNow(s, anim)
        IN IF slots.pending # "none" THEN FALSE ELSE now.phase # slots.seen.phase \/ now.index # slots.seen.index
  IN \E i \in DOMAIN owned : Changed(owned[i])
MotionPhased(s) == WebFold(LAMBDA t, anim : IF SkipRests(t, anim) THEN t ELSE MotionNotice(t, anim), s, WebState(s).owned)
\* Tells of an animation that is about to be canceled.
MotionGone(s, anim) ==
  LET slots == O(s, anim).slots
      at == TimelineClock(s, slots.timeline)
  IN IF slots.owner = Absent \/ slots.seen.phase \in {"idle", "after"} THEN s ELSE MotionTell(WebRemember(s, anim, [seen |-> MotionUnseen]), anim, N("cancel"), MotionSeenNow(s, anim).active, at)
MotionUnseen == [phase |-> "idle", index |-> PosZero]

CSSAnimation_get_animationName(s, this) == Ok(s, Str(O(s, this).slots.name))
CSSTransition_get_transitionProperty(s, this) == Ok(s, Str(O(s, this).slots.name))
AnimationEvent_get_animationName(s, this) == WebEventGet(s, this, "animationName", EmptyStr)
AnimationEvent_get_elapsedTime(s, this) == WebEventGet(s, this, "elapsedTime", IntV(0))
AnimationEvent_get_pseudoElement(s, this) == WebEventGet(s, this, "pseudoElement", EmptyStr)
AnimationEvent_get_animation(s, this) == WebEventGet(s, this, "animation", Null)
TransitionEvent_get_propertyName(s, this) == WebEventGet(s, this, "propertyName", EmptyStr)
TransitionEvent_get_elapsedTime(s, this) == WebEventGet(s, this, "elapsedTime", IntV(0))
TransitionEvent_get_pseudoElement(s, this) == WebEventGet(s, this, "pseudoElement", EmptyStr)
TransitionEvent_get_animation(s, this) == WebEventGet(s, this, "animation", Null)
