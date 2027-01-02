\* View transitions (CSS View Transitions 2). The agent's morphs are the ViewTransitions that elements have, in the order of their creation, and its
\* morphCalls those whose callbacks it still has to call. One of a document has the document's root element as its root and isWhole. Its phase is
\* "capture", "called", "animating", "closing" or "done", and its named the captured elements from the bottom of the painting up, each [name, old,
\* was, fresh, now, classes, within, cuts, isTwice]: how the element looked before and looks now, or Absent, the old and the new element, or Null,
\* the name of the group around, the axes that a scope clips, and whether more than one element had the name at once. An element with a transition is named root like a page (https://github.com/w3c/csswg-drafts/issues/12320).
MorphIs(pseudo) == FetchStarts(pseudo, N("::view-transition"))
\* What is between "::view-transition" and the arguments of a pseudo-element, and the arguments with their parentheses.
MorphKind(pseudo) == LET at == FetchFind(pseudo, <<40>>, 1) IN SubSeq(pseudo, 18, IF at = 0 THEN Len(pseudo) ELSE at - 1)
MorphArg(name) == <<40>> \o CssIdentText(name) \o <<41>>
MorphArgOf(pseudo) == LET at == FetchFind(pseudo, <<40>>, 1) IN IF at = 0 THEN <<>> ELSE SubSeq(pseudo, at, Len(pseudo))
MorphPart(kind, arg) == N("::view-transition") \o kind \o arg
\* The active view transition of an element, or Null.
MorphOn(s, node) == LET own == SelectSeq(WebState(s).morphs, LAMBDA one : O(s, one).slots.root = node) IN IF own = <<>> THEN Null ELSE own[1]
MorphOf(s, doc) == LET own == SelectSeq(WebState(s).morphs, LAMBDA one : O(s, one).slots.isWhole /\ O(s, one).slots.doc = doc) IN IF own = <<>> THEN Null ELSE own[1]
\* The captured elements that an element's pseudo-elements show.
MorphNamed(s, node) ==
  LET own == MorphOn(s, node) IN IF own = Null THEN <<>> ELSE IF O(s, own).slots.phase \in {"animating", "closing"} THEN O(s, own).slots.named ELSE <<>>
MorphPicked(s, node, arg) == SelectSeq(MorphNamed(s, node), LAMBDA one : MorphArg(one.name) = arg)
\* The pseudo-element that another one is in, or <<>> for the one in the element itself.
MorphOuter(s, node, pseudo) ==
  LET kind == MorphKind(pseudo)
      arg == MorphArgOf(pseudo)
      own == MorphPicked(s, node, arg)
  IN CASE kind = <<>> -> <<>>
       [] kind \in {N("-old"), N("-new")} -> MorphPart(N("-image-pair"), arg)
       [] kind \in {N("-image-pair"), N("-group-children")} -> MorphPart(N("-group"), arg)
       [] own # <<>> /\ (IF own = <<>> THEN FALSE ELSE own[1].within # <<>>) -> MorphPart(N("-group-children"), MorphArg(own[1].within))
       [] OTHER -> N("::view-transition")
\* The pseudo-elements in one, in the order of the tree.
MorphKids(s, node, pseudo) ==
  LET kind == MorphKind(pseudo)
      arg == MorphArgOf(pseudo)
      named == MorphNamed(s, node)
      own == MorphPicked(s, node, arg)
      Within(name) == LET held == SelectSeq(named, LAMBDA one : one.within = name) IN [i \in DOMAIN held |-> MorphPart(N("-group"), MorphArg(held[i].name))] \o <<>>
  IN CASE kind = <<>> -> Within(<<>>)
       [] own = <<>> -> <<>>
       [] kind = N("-group") -> <<MorphPart(N("-image-pair"), arg)>> \o (IF Within(own[1].name) = <<>> THEN <<>> ELSE <<MorphPart(N("-group-children"), arg)>>)
       [] kind = N("-group-children") -> Within(own[1].name)
       [] kind = N("-image-pair") -> (IF own[1].old = Absent THEN <<>> ELSE <<MorphPart(N("-old"), arg)>>) \o (IF own[1].fresh = Null THEN <<>> ELSE <<MorphPart(N("-new"), arg)>>)
       [] OTHER -> <<>>
MorphUnder(s, node, pseudo) == <<pseudo>> \o ConcatMap(MorphKids(s, node, pseudo), LAMBDA kid : MorphUnder(s, node, kid))
\* All pseudo-elements of an element's transition.
MorphAll(s, node) == IF WebState(s).morphs = <<>> THEN <<>> ELSE IF MorphOn(s, node) = Null THEN <<>> ELSE IF O(s, MorphOn(s, node)).slots.phase \notin {"animating", "closing"} THEN <<>> ELSE MorphUnder(s, node, N("::view-transition"))
MorphHas(s, target) == target.pseudo \in Range(MorphAll(s, target.node))
MorphPlace(s, target) == WebIndexIn(MorphAll(s, target.node), target.pseudo)
\* Whether a rule for such pseudo-elements is for one of them (§pseudo-element-class-additions).
MorphFits(s, entry, node, pseudo) ==
  LET kind == MorphKind(pseudo)
      arg == MorphArgOf(pseudo)
      args == CssNoSpace(entry.element.args)
      isNamed == ~CssIsChar(args, 1, 46)
      classes == {args[i].v : i \in {k \in DOMAIN args : args[k].t = "ident" /\ (k > 1 \/ ~isNamed)}}
      own == MorphPicked(s, node, arg)
      isMine == IF kind = <<>> THEN TRUE ELSE (~isNamed \/ CssIsChar(args, 1, 42) \/ (IF args[1].t = "ident" THEN MorphArg(args[1].v) = arg ELSE FALSE)) /\ (classes = {} \/ (IF own = <<>> THEN FALSE ELSE classes \subseteq own[1].classes))
      isOnly == IF entry.states = <<>> THEN TRUE ELSE MorphHas(s, [node |-> node, pseudo |-> pseudo]) /\ (kind = <<>> \/ Len(MorphKids(s, node, MorphOuter(s, node, pseudo))) = 1)
  IN IF entry.element = Absent THEN FALSE ELSE entry.element.name = N("view-transition") \o kind /\ isMine /\ isOnly
\* The rules of the dynamic view transition style sheet.
MorphEntries(s, target) ==
  IF target.pseudo = <<>> \/ WebState(s).morphs = <<>> THEN <<>> ELSE IF ~MorphIs(target.pseudo) THEN <<>> ELSE LET own == MorphOn(s, target.node) IN IF own = Null THEN <<>> ELSE O(s, own).slots.entries
MorphFacts == CssLaidEach(CssEmptyLaid, CssRulesOf(CssMorphSheet, FALSE), CssOuterContext).facts
\* The keyframes that the user agent has for a name.
MorphKeyframes(s, cx, target, name) ==
  LET own == IF WebState(s).morphs = <<>> THEN Null ELSE MorphOn(s, target.node)
      found == SelectSeq(MorphFacts \o (IF own = Null THEN <<>> ELSE O(s, own).slots.facts), LAMBDA fact : fact.name = name)
  IN IF found = <<>> THEN Absent ELSE found[Len(found)] @@ [tree |-> cx.doc]

\* How an element looks (§capture-old-state-algorithm). Its turn takes its border box from the corner of the viewport to its place.
MorphStyles == <<N("writing-mode"), N("direction"), N("text-orientation"), N("mix-blend-mode"), N("backdrop-filter"), N("color-scheme")>>
MorphRims == <<N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width"), N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"), N("border-bottom-left-radius"),
               N("corner-top-left-shape"), N("corner-top-right-shape"), N("corner-bottom-right-shape"), N("corner-bottom-left-shape")>>
MorphFrags(got, node) == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
MorphLook(got, root, node) ==
  LET own == MorphFrags(got, node)
      isWhole == node = WebDocumentElement(got.s, got.doc)
      Least(i) == WebFold(LAMBDA acc, one : LayoutMin(acc, IF i = 1 THEN one.x ELSE one.y), LayoutLimit, own)
      Most(i) == WebFold(LAMBDA acc, one : LayoutMax(acc, IF i = 1 THEN one.x + one.w ELSE one.y + one.h), 0 - LayoutLimit, own)
      isOwn == root = WebDocumentElement(got.s, got.doc)
      turn == LayoutTurnOf(got, got.frags, node, IF isOwn THEN Null ELSE root)
      \* The transforms of an element's own transition start from its padding box, which holds the overlay.
      whole == MorphFrags(got, root)[1]
      base == IF isOwn THEN <<0, 0>> ELSE <<whole.x + whole.border[4], whole.y + whole.border[1]>>
      moved == MatrixMove(LayoutNum(Least(1)), LayoutNum(Least(2)), PosZero)
      placed == IF turn = Absent THEN moved ELSE MatrixTimes(turn, moved)
      Told(names) == [i \in DOMAIN names |-> CssComputed(got.s, got.cx, LayoutTarget(node), names[i])] \o <<>>
      rims == IF own = <<>> THEN <<0, 0, 0, 0>> ELSE IF own[1].k = "box" THEN own[1].border ELSE LayoutEdges(LayoutValues(got, node), 0).border
      told == [values |-> Told(MorphStyles), rims |-> [i \in 1..4 |-> CssNumberText(LayoutNum(rims[i])) \o N("px")] \o SubSeq(Told(MorphRims), 5, Len(MorphRims))]
  IN IF isWhole THEN [isWhole |-> TRUE, w |-> LayoutNum(got.view[1]), h |-> LayoutNum(got.view[2]), turn |-> MatrixIdentity, corner |-> <<0, 0>>] @@ told
     ELSE [isWhole |-> FALSE, corner |-> <<Least(1) % 64, Least(2) % 64>>, w |-> LayoutNum(Most(1) - Least(1)), h |-> LayoutNum(Most(2) - Least(2)), turn |-> MatrixTimes(MatrixMove(LayoutNum(0 - base[1]), LayoutNum(0 - base[2]), PosZero), placed)] @@ told
\* The name that an element has in a transition, or <<>>. The names of the trees that don't take part count for nothing.
MorphTree(got, target, name) == LET won == CssCandidates(CssMatchesOf(got.s, got.cx, target), {name}) IN IF won = <<>> THEN Null ELSE won[1].tree
MorphName(got, trees, target) ==
  LET s == got.s
      text == got.cx.known[target].values[N("view-transition-name")]
      tree == MorphTree(got, target, N("view-transition-name"))
      id == IF target.pseudo = <<>> THEN WebAttrOf(s, target.node, N("id")) ELSE <<>>
      own == IntUnits(target.node.id) \o target.pseudo
  IN IF text = N("none") \/ tree \notin Range(trees) THEN <<>>
     ELSE IF text = N("auto") /\ id # <<>> /\ WebRoot(s, target.node) = tree THEN N("-ua-auto-") \o id ELSE IF text \in {N("auto"), N("match-element")} THEN N("-ua-element-") \o own ELSE CssNoSpace(CssTokensOf(text))[1].v
MorphClasses(got, trees, target) ==
  LET text == CssComputed(got.s, got.cx, target, N("view-transition-class"))
      words == CssNoSpace(CssTokensOf(text))
  IN IF text = N("none") THEN {} ELSE IF MorphTree(got, target, N("view-transition-class")) \notin Range(trees) THEN {} ELSE {words[i].v : i \in DOMAIN words}
MorphGroup(got, trees, target) ==
  LET text == CssComputed(got.s, got.cx, target, N("view-transition-group")) IN
  IF text = N("normal") THEN text ELSE IF MorphTree(got, target, N("view-transition-group")) \notin Range(trees) THEN N("normal") ELSE CssNoSpace(CssTokensOf(text))[1].v
\* Whether an element keeps the names in it to itself.
MorphIsScope(got, node) == MorphOn(got.s, node) # Null \/ CssComputed(got.s, got.cx, LayoutTarget(node), N("view-transition-scope")) = N("all")
\* The elements that take part in a transition, from the bottom of the painting up, each [node, target, name, group, classes].
MorphTaking(got, root, trees) ==
  LET s == got.s
      known == IF got.cx = Absent THEN <<>> ELSE got.cx.known
      named == {target \in DOMAIN known : ~MorphIs(target.pseudo) /\ (IF N("view-transition-name") \in DOMAIN known[target].values THEN known[target].values[N("view-transition-name")] # N("none") ELSE FALSE)}
      Node(target) == IF target.pseudo = <<>> THEN target.node ELSE LayoutPseudo(target.node, target.pseudo)
      IsIn(node) ==
        LET ups == LayoutUps(s, node)
            all == IF LayoutIsTop(s, ups[Len(ups)]) /\ ups[Len(ups)] # root THEN ups \o LayoutUps(s, WebFlatParent(s, LayoutElement(ups[Len(ups)]))) ELSE ups
            at == {i \in DOMAIN all : all[i] = root}
        IN at # {} /\ \A i \in 1..((CHOOSE i \in at : TRUE) - 1) : ~MorphIsScope(got, all[i])
      IsTaken(target) ==
        LET own == MorphFrags(got, Node(target)) IN own # <<>> /\ Len(SelectSeq(own, LAMBDA one : one.k = "box")) < 2 /\ SkipAt(got, Node(target)) = "none" /\ IsIn(Node(target)) /\ MorphName(got, trees, target) # <<>>
      taken == SetToSeqFrom({target \in named : IsTaken(target)}, <<>>)
      Key(target) == LET at == CHOOSE i \in DOMAIN got.frags : got.frags[i].node = Node(target) /\ got.frags[i].k \in {"box", "inline"} /\ \A k \in 1..(i - 1) : got.frags[k].node # Node(target) IN ViewOrder(got, got.frags[at], at, LAMBDA one : ViewStand(got, one))
      Insert(acc, target) == LET key == Key(target) IN LET k == Cardinality({i \in DOMAIN acc : ~LexLess(key, acc[i].key)}) IN SubSeq(acc, 1, k) \o <<[key |-> key, target |-> target]>> \o SubSeq(acc, k + 1, Len(acc))
      sorted == WebFold(Insert, <<>>, taken)
  IN [i \in DOMAIN sorted |-> LET target == sorted[i].target IN [node |-> Node(target), name |-> MorphName(got, trees, target), group |-> MorphGroup(got, trees, target), classes |-> MorphClasses(got, trees, target)]] \o <<>>
\* The axes that an element with its own transition clips (§vt-group-record-root-clip).
MorphCuts(got, slots, node) ==
  LET v == LayoutValues(got, node)
      isPaint == Range(WebSplit(v[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} # {}
  IN IF slots.isWhole \/ node # slots.root THEN <<FALSE, FALSE>> ELSE <<isPaint \/ v[N("overflow-x")] # N("visible"), isPaint \/ v[N("overflow-y")] # N("visible")>>
\* The used values that a transition changes on its element, which contains its layout, and its size too while its callback runs (§scoped-view-transition-layout).
MorphTaken(s, node) ==
  \E i \in DOMAIN WebState(s).morphs : LET named == O(s, WebState(s).morphs[i]).slots.named IN \E k \in DOMAIN named : node \in {named[k].fresh, named[k].was}
MorphUsed(s, target, values) ==
  LET own == IF WebState(s).morphs = <<>> \/ target.pseudo # <<>> THEN Null ELSE MorphOn(s, target.node)
      inner == O(s, own).slots.inner
      given == IF values[N("contain")] = N("none") THEN <<>> ELSE values[N("contain")] \o <<32>>
      Pixels(i) == CssNumberText(LayoutNum(inner[i])) \o N("px")
      \* A captured element is a stacking context whose content is flat (§named-and-transitioning).
      taken == IF WebState(s).morphs = <<>> \/ target.pseudo # <<>> THEN <<>> ELSE IF MorphTaken(s, target.node) THEN N("isolation") :> N("isolate") ELSE <<>>
  IN taken @@ IF own = Null THEN <<>> ELSE IF O(s, own).slots.isWhole THEN <<>> ELSE IF inner = Absent THEN N("contain") :> given \o N("layout")
     ELSE (N("contain") :> given \o N("layout size")) @@ (N("contain-intrinsic-width") :> Pixels(1)) @@ (N("contain-intrinsic-height") :> Pixels(2))
\* The captured elements once the new ones, each [name, node, classes, within, cuts], join them. A name that two elements have at once stays out of
\* the transition (https://github.com/w3c/csswg-drafts/issues/13438), and a group whose name is gone lets go of those in it.
MorphPaired(named, taken) ==
  LET Add(acc, one) ==
        LET at == {i \in DOMAIN acc : acc[i].name = one.name}
            Joined(entry) == [entry EXCEPT !.fresh = one.node, !.classes = one.classes, !.within = one.within, !.cuts = [i \in 1..2 |-> @[i] \/ one.cuts[i]] \o <<>>, !.isTwice = @ \/ entry.fresh # Null]
            made == [name |-> one.name, old |-> Absent, was |-> Null, fresh |-> one.node, now |-> Absent, classes |-> one.classes, within |-> one.within, cuts |-> one.cuts, isTwice |-> FALSE]
        IN IF at = {} THEN Append(acc, made) ELSE LET i == CHOOSE i \in at : TRUE IN [acc EXCEPT ![i] = Joined(acc[i])]
      kept == SelectSeq(WebFold(Add, named, taken), LAMBDA entry : ~entry.isTwice)
  IN [i \in DOMAIN kept |-> IF \E k \in DOMAIN kept : kept[k].name = kept[i].within THEN kept[i] ELSE [kept[i] EXCEPT !.within = <<>>]] \o <<>>
\* The other active transitions that have captured one of the nodes.
MorphRivals(s, morph, nodes) ==
  SelectSeq(WebState(s).morphs, LAMBDA other : other # morph /\ LET named == O(s, other).slots.named IN \E i \in DOMAIN named : {named[i].was, named[i].fresh} \cap nodes # {})
\* The name of the group that an element's group is in (§vt-group-name-resolve), or <<>>.
MorphWithin(s, list, one) ==
  LET ups == LayoutUps(s, one.node)
      Of(up) == SelectSeq(list, LAMBDA other : other.node = up)
      around == ConcatMap(SubSeq(ups, 2, Len(ups)), Of)
      open == SelectSeq(around, LAMBDA up : up.group # N("normal"))
      nearest == IF open = <<>> THEN <<>> ELSE open[1].name
  IN CASE one.group \in {N("normal"), N("contain")} -> nearest
       [] one.group = N("nearest") -> IF around = <<>> THEN <<>> ELSE around[1].name
       [] OTHER -> IF \E i \in DOMAIN around : around[i].name = one.group THEN one.group ELSE nearest

\* Pictures of elements. While an element is captured, the agent's capturing is what stands at the top of its tree, or Null for a root element.
MorphIsRoot(s, node) == node.name = N("::view-transition") /\ node.of = WebDocumentElement(s, O(s, node.of).slots.doc)
MorphStand(s, node) ==
  LET kind == MorphKind(node.name)
      own == MorphPicked(s, node.of, MorphArgOf(node.name))
      look == IF kind = N("-old") THEN own[1].old ELSE own[1].now
      isFlat == NumIsZero(look.w) \/ NumIsZero(look.h)
  IN IF kind \notin {N("-old"), N("-new")} \/ own = <<>> THEN Absent
     ELSE [k |-> "morph", isWhole |-> look.isWhole, w |-> look.w, h |-> look.h, ratio |-> IF isFlat THEN Absent ELSE NumDiv(look.w, look.h), node |-> IF kind = N("-old") THEN Null ELSE own[1].fresh, rows |-> IF kind = N("-old") THEN look.rows ELSE <<>>, corner |-> look.corner]
MorphBoxes(g, node, pseudo, space) ==
  LET made == LayoutPseudo(node, pseudo)
      v == LayoutValues(g, made)
      raw == ConcatMap(MorphKids(g.s, node, pseudo), LAMBDA kid : MorphBoxes(g, node, kid, v[N("writing-mode")]))
  IN LayoutBoxesOf(g, made, v, space, raw)
\* What a node is in, without the element that a transition is of, whose effects its pseudo-elements don't have.
MorphUps(got, node) ==
  LET ups == LayoutUps(got.s, node)
      ends == {i \in DOMAIN ups : IF ups[i].type = "pseudo" THEN ups[i].name = N("::view-transition") ELSE FALSE}
      last == CHOOSE i \in ends : TRUE
  IN IF WebState(got.s).morphs = <<>> \/ ends = {} THEN ups ELSE SubSeq(ups, 1, last) \o SubSeq(ups, last + 2, Len(ups))
\* What a page shows while its callback runs, or Absent.
MorphHeld(s, page) ==
  LET own == SelectSeq(WebState(s).morphs, LAMBDA one : O(s, one).slots.isHolding /\ WebPageOf(s, O(s, one).slots.doc) = page) IN IF own = <<>> THEN Absent ELSE O(s, own[1]).slots.held
\* The nodes that a layout's page shows in pictures of their own.
MorphShown(got) ==
  LET own == SelectSeq(WebState(got.s).morphs, LAMBDA one : O(got.s, one).slots.doc = got.doc /\ O(got.s, one).slots.phase \in {"animating", "closing"})
  IN (UNION {LET named == O(got.s, own[i]).slots.named IN {named[k].fresh : k \in DOMAIN named} : i \in DOMAIN own}) \ {Null}
MorphIsApart(ups) == IF ups = <<>> THEN FALSE ELSE IF ups[Len(ups)].type = "pseudo" THEN ups[Len(ups)].name = N("::view-transition") ELSE FALSE
MorphHides(got, frag) ==
  LET shown == IF WebState(got.s).morphs = <<>> THEN {} ELSE MorphShown(got)
      \* A transition's pseudo-elements show in the picture of what its element is in.
      ups == MorphUps(got, frag.node)
  IN IF shown = {} THEN FALSE ELSE Range(ups) \cap shown # {} \/ (WebDocumentElement(got.s, got.doc) \in shown /\ ~MorphIsApart(ups))
\* The rows of a picture of an element (§capture-the-image-algorithm), whose corner is that of its border box but for the part of a pixel that it's
\* off by, so that its edges fall on the same pixels as in the page: it and what is in it without its transform, what clips it, and the others that have pictures of their own.
MorphRows(got, node, others) ==
  LET isWhole == node = WebDocumentElement(got.s, got.doc)
      own == MorphFrags(got, node)
      left == WebFold(LAMBDA acc, one : LayoutMin(acc, one.x), LayoutLimit, own)
      top == WebFold(LAMBDA acc, one : LayoutMin(acc, one.y), LayoutLimit, own)
      state == SetWebState(got.s, [capturing |-> node])
      IsIn(up) == up = Null \/ node \in Range(LayoutUps(state, up))
      Freed(frag) == [frag EXCEPT !.clip = SelectSeq(@, LAMBDA clip : IsIn(clip[1]))]
      cut == [got EXCEPT !.s = state, !.turners = @ \ {LayoutTarget(node)}, !.frags = LayoutShift([i \in DOMAIN @ |-> Freed(@[i])] \o <<>>, 0 - 64 * (left \div 64), 0 - 64 * (top \div 64))]
      \* The picture of the root has the top layer too.
      IsShown(shown, frag) == LET ups == MorphUps(shown, frag.node) IN ~MorphIsApart(ups) /\ (isWhole \/ node \in Range(ups)) /\ Range(ups) \cap (others \ {node}) = {}
      base == IF isWhole THEN got ELSE cut
  IN SketchRows(base, {at \in DOMAIN base.frags : IsShown(base, base.frags[at])})
MorphShot(got, stands, fit, spot, view, v) ==
  LET isClipped == v[N("overflow-x")] # N("visible") \/ v[N("overflow-y")] # N("visible")
  IN SketchObject(<<<<N("size"), SketchNumbers(<<stands.w, stands.h>>)>>, <<N("fit"), QuoteJSONString(fit)>>, <<N("position"), QuoteJSONString(spot)>>, <<N("view"), SketchNumbers(view)>>, <<N("isClipped"), SketchTruth(isClipped)>>, <<N("isWhole"), SketchTruth(stands.isWhole)>>, <<N("corner"), SketchNumbers(<<LayoutNum(stands.corner[1]), LayoutNum(stands.corner[2])>>)>>,
                    <<N("rows"), IF stands.node = Null THEN stands.rows ELSE MorphRows(got, stands.node, MorphShown(got))>>>>)

\* The dynamic view transition style sheet (§setup-transition-pseudo-elements-algorithm and §style-transition-pseudo-elements-algorithm).
MorphPixels(n) == CssNumberText(CssSixPlaces(n)) \o N("px")
\* A transform with the default origin, in the middle of the box, that takes the box to its place in the box of a group.
MorphTurnText(look, base) ==
  LET halfW == NumDiv(look.w, NumFromInt(2))
      halfH == NumDiv(look.h, NumFromInt(2))
      placed == IF base = Absent THEN look.turn ELSE MatrixTimes(MatrixInverse(base), look.turn)
  IN MatrixShown(MatrixTimes(MatrixTimes(MatrixMove(NumNeg(halfW), NumNeg(halfH), PosZero), placed), MatrixMove(halfW, halfH, PosZero)))
MorphBase(look) == MatrixTimes(look.turn, MatrixMove(CssPixelsOf(look.rims[4]), CssPixelsOf(look.rims[1]), PosZero))
MorphRules(named) ==
  LET Rule(kind, name, block) == MorphPart(kind, MorphArg(name)) \o N("{") \o block \o N("}")
      Seen(one) == IF one.now = Absent THEN one.old ELSE one.now
      \* A group whose element is gone keeps its place in the old look of the one around it, as in browsers.
      Stood(one, other) == IF one.now = Absent /\ other.old # Absent THEN other.old ELSE Seen(other)
      Around(one, Look(_)) ==
        LET outer == SelectSeq(named, LAMBDA other : other.name = one.within) IN IF one.within = <<>> \/ outer = <<>> THEN Absent ELSE IF Look(outer[1]) = Absent THEN Absent ELSE MorphBase(Look(outer[1]))
      Block(names, values) == ConcatMap([i \in DOMAIN names |-> i] \o <<>>, LAMBDA i : names[i] \o <<58>> \o values[i] \o <<59>>)
      Sized(look, base) == N("width:") \o MorphPixels(look.w) \o N(";height:") \o MorphPixels(look.h) \o N(";transform:") \o MorphTurnText(look, base) \o <<59>>
      Each(one) ==
        LET ident == CssIdentText(one.name)
            anim == N("-ua-view-transition-group-anim-") \o ident
            held == N("-ua-view-transition-group-children-anim-") \o ident
            isBoth == one.old # Absent /\ one.now # Absent
            isHolding == \E i \in DOMAIN named : named[i].within = one.name
        IN Rule(N("-group"), one.name, Sized(Seen(one), Around(one, LAMBDA other : Stood(one, other))) \o Block(MorphStyles, Seen(one).values))
           \o (IF ~isBoth THEN IF one.old = Absent THEN Rule(N("-new"), one.name, N("animation-name:-ua-view-transition-fade-in")) ELSE Rule(N("-old"), one.name, N("animation-name:-ua-view-transition-fade-out"))
               ELSE N("@keyframes ") \o anim \o N("{from{") \o Sized(one.old, Around(one, LAMBDA other : other.old)) \o N("backdrop-filter:") \o one.old.values[5] \o N("}}") \o Rule(N("-group"), one.name, N("animation-name:") \o anim)
                 \o Rule(N("-image-pair"), one.name, N("isolation:isolate")) \o Rule(N("-old"), one.name, N("animation-name:-ua-view-transition-fade-out,-ua-mix-blend-mode-plus-lighter"))
                 \o Rule(N("-new"), one.name, N("animation-name:-ua-view-transition-fade-in,-ua-mix-blend-mode-plus-lighter")))
           \o (IF ~isHolding THEN <<>> ELSE Rule(N("-group-children"), one.name, Block(MorphRims, Seen(one).rims) \o (IF one.cuts[1] THEN N("overflow-x:clip;") ELSE <<>>) \o (IF one.cuts[2] THEN N("overflow-y:clip;") ELSE <<>>))
                 \o (IF ~isBoth THEN <<>> ELSE N("@keyframes ") \o held \o N("{from{") \o Block(MorphRims, one.old.rims) \o N("}}") \o Rule(N("-group-children"), one.name, N("animation-name:") \o held)))
  IN ConcatMap(named, Each)
MorphRestyled(s, morph, named) ==
  LET text == MorphRules(named)
      laid == CssLaidEach(CssEmptyLaid, CssRulesOf(text, FALSE), CssOuterContext)
      kept == SetSlots(s, morph, [named |-> named])
  IN IF O(s, morph).slots.text = text THEN kept ELSE SetWebState(WebUnstyled(SetSlots(kept, morph, [text |-> text, entries |-> laid.entries, facts |-> laid.facts])), [hasMotion |-> TRUE])

\* The life of a transition.
MorphInPage(s, morph, Run(_)) == WebInPage(s, WebPageOf(s, O(s, morph).slots.doc), LAMBDA t : [s |-> Run(t)]).s
MorphLater(s, morph, step, delay) == MorphInPage(s, morph, LAMBDA t : WebAddTimer(t, NumFromInt(delay), [kind |-> "morph", step |-> step, morph |-> morph]).s)
\* Whether an element can have a transition (§scoped-vt).
MorphQualifies(s, root) ==
  LET got == ViewOf(s, root)
      display == LayoutValues(got, root)[N("display")]
  IN IF root = Null THEN FALSE ELSE IF ~WebIsConnected(s, root) \/ ~WebIsActive(s, O(s, root).slots.doc) THEN FALSE ELSE IF got.cx = Absent THEN FALSE
     ELSE IF ~\E i \in DOMAIN got.own : got.own[i].k = "box" THEN FALSE ELSE SkipAt(got, root) = "none" /\ display \notin (TableParts \ {N("table-cell")}) \cup RubyInner
MorphNew(s, root, doc, options) ==
  LET ready == StreamNewPromise(s)
      called == StreamNewPromise(ready.s)
      finished == StreamNewPromise(called.s)
      types == WebAlloc(StreamHandled(finished.s, finished.v), "ViewTransitionTypeSet", [none |-> TRUE])
      asked == WebFieldOr(options, "types", Absent)
      filled == IF asked = Absent THEN types.s ELSE WebFold(LAMBDA acc, type : WebLikeCall(acc, types.v, FALSE, "add", <<type>>).s, types.s, asked)
      trees == <<IF root = Null THEN doc ELSE WebRoot(s, root)>> \o options["shadowRoots"]
  IN WebAlloc(filled, "ViewTransition", [doc |-> doc, root |-> root, isWhole |-> root = WebDocumentElement(s, doc), leaves |-> Absent, phase |-> "capture", update |-> options["update"], ready |-> ready.v, called |-> called.v, finished |-> finished.v, types |-> types.v, waits |-> 0,
                                                  size |-> Absent, named |-> <<>>, trees |-> trees, isHolding |-> FALSE, inner |-> Absent, held |-> Absent, text |-> <<>>, entries |-> <<>>, facts |-> <<>>])
MorphBegun(s, morph) == WebFrameLater(WebUnstyled(SetWebState(s, [morphs |-> Append(WebState(s).morphs, morph)])))
MorphStart(s, root, doc, given) ==
  LET made == MorphNew(s, root, doc, IF "update" \in DOMAIN given THEN given ELSE [update |-> given, shadowRoots |-> <<>>])
      past == IF root = Null THEN Null ELSE MorphOn(s, root)
      ups == IF root = Null THEN <<>> ELSE LayoutUps(s, root)
      isBarred == ~MorphQualifies(s, root) \/ Val(Document_get_hidden(s, doc)) = True \/ \E i \in 2..Len(ups) : MorphOn(s, ups[i]) # Null
      cleared == IF past = Null THEN made.s ELSE MorphSkip(made.s, past, "AbortError")
  IN Ok(IF isBarred THEN MorphSkip(made.s, made.v, "InvalidStateError") ELSE MorphBegun(cleared, made.v), made.v)
MorphSkip(s, morph, name) == MorphInPage(s, morph, LAMBDA t : LET e == WebException(t, name, WebExceptionNames[name]) IN MorphSkipFor(e.s, morph, e.v))
MorphSkipFor(s, morph, reason) ==
  LET slots == O(s, morph).slots
      queued == IF slots.leaves # Absent THEN MorphLater(s, morph, "leave", 0) ELSE IF slots.phase = "capture" THEN MorphQueue(s, morph) ELSE s
      over == SetSlots(MorphCleared(queued, morph), morph, [phase |-> "done", isHolding |-> FALSE, inner |-> Absent, held |-> Absent])
  IN IF slots.phase = "done" THEN s ELSE StreamUpon(StreamReject(IF slots.isHolding THEN WebFrameLater(over) ELSE over, slots.ready, reason), slots.called, "morphKept", "morphLost", morph)
MorphCleared(s, morph) ==
  LET morphs == WebState(s).morphs IN
  IF morph \notin Range(morphs) THEN s ELSE WebUnstyled(SetWebState(SetSlots(s, morph, [named |-> <<>>, entries |-> <<>>, facts |-> <<>>, text |-> <<>>]), [morphs |-> SelectSeq(morphs, LAMBDA one : one # morph)]))
MorphQueue(s, morph) == MorphLater(SetWebState(s, [morphCalls |-> Append(WebState(s).morphCalls, morph)]), morph, "flush", 0)
\* Calls the callbacks that a document still has to, in the order of the transitions' creation.
MorphFlush(s, doc) ==
  LET calls == WebState(s).morphCalls
      own == SelectSeq(calls, LAMBDA one : O(s, one).slots.doc = doc)
      Insert(acc, one) == LET k == Cardinality({i \in DOMAIN acc : acc[i].id < one.id}) IN SubSeq(acc, 1, k) \o <<one>> \o SubSeq(acc, k + 1, Len(acc))
  IN IF own = <<>> THEN s ELSE WebFold(MorphCall, SetWebState(s, [morphCalls |-> SelectSeq(calls, LAMBDA one : O(s, one).slots.doc # doc)]), WebFold(Insert, <<>>, own))
\* How long browsers wait for a callback, in milliseconds, which the standard leaves to them.
MorphPatience == 4000
MorphCall(s, morph) ==
  LET slots == O(s, morph).slots
      begun == IF slots.phase = "done" THEN s ELSE SetSlots(s, morph, [phase |-> "called"])
      ran == WebLeaveScript(Call(WebEnterCallback(begun, slots.update, N("ViewTransitionUpdateCallback")), slots.update, Undefined, <<>>))
      promise == IF slots.update = Null THEN StreamResolved(begun, Undefined) ELSE IF ran.c.type = "throw" THEN StreamRejected(ran.s, ran.c.value) ELSE LET r == WebResolved(ran.s, Val(ran)) IN IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE [s |-> r.s, v |-> Val(r)]
      isOpen == StreamIsPending(promise.s, promise.v) /\ slots.phase # "done" /\ ~TourIsOn(s)
      upon == StreamUpon(promise.s, promise.v, "morphCalled", "morphFailed", morph)
  IN IF isOpen THEN MorphLater(upon, morph, "late", MorphPatience) ELSE upon
\* The types of the last @view-transition rule of a page that lets it have transitions between documents, or Absent (§view-transition-rule).
MorphRule(s, doc) ==
  LET ready == CssReady(s, WebDocumentElement(s, doc))
      rules == SelectSeq(CssFactsOf(ready.cx.laid[doc]), LAMBDA fact : fact.k = "view-transition")
      Told(name) == LET one == WebStyleFind(rules[Len(rules)].block, name) IN IF one = Absent THEN N("none") ELSE one.value
      types == Told(N("types"))
      words == IF types = N("none") THEN <<>> ELSE CssNoSpace(CssTokensOf(types))
  IN IF WebDocumentElement(s, doc) = Null THEN Absent ELSE IF rules = <<>> THEN Absent ELSE IF Told(N("navigation")) # N("auto") THEN Absent ELSE [i \in DOMAIN words |-> Str(words[i].v)] \o <<>>
MorphMayLeave(s, swap) ==
  LET page == WebPage(s) IN
  swap.isNear /\ swap.type # "reload" /\ (page.isRevealed \/ page.isLoaded) /\ Val(Document_get_hidden(s, page.document)) = False /\ MorphRule(s, page.document) # Absent
\* Starts the transition of a page that a new document replaces, whose swap goes on with what leaves holds.
MorphLeave(s, swap, leaves) ==
  LET doc == WebPage(s).document
      past == MorphOf(s, doc)
      free == IF past = Null THEN s ELSE MorphSkip(s, past, "AbortError")
      made == MorphNew(free, WebDocumentElement(s, doc), doc, [update |-> Null, types |-> MorphRule(s, doc), shadowRoots |-> <<>>])
      until == IF TourIsOn(s) THEN Absent ELSE WebState(s).time + MorphPatience
  IN SwapFire(MorphBegun(SetSlots(made.s, made.v, [leaves |-> [until |-> until] @@ leaves]), made.v), swap, made.v)
\* Lets the new document take the place of the old one, with what was captured, or Absent.
MorphGo(s, morph) ==
  LET slots == O(s, morph).slots
      isKept == slots.phase = "capture"
      task == slots.leaves.task
      freed == SetSlots(s, morph, [leaves |-> Absent])
      over == IF isKept THEN MorphSkip(freed, morph, IF WebPage(s).navigation = task.navigation THEN "InvalidStateError" ELSE "AbortError") ELSE freed
      params == IF isKept /\ slots.isHolding THEN [named |-> slots.named, size |-> slots.size, until |-> slots.leaves.until] ELSE Absent
  IN IF slots.leaves = Absent THEN s ELSE IF WebPage(s).navigation # task.navigation THEN over ELSE NavShow(over, [morphs |-> params] @@ task, slots.leaves.url, slots.leaves.source)
\* The transition of a new document from the one before it, or Null (§access-view-transition-in-new-doc).
MorphArrive(s) ==
  LET inbound == WebPage(s).inbound
      doc == WebPage(s).document
      types == MorphRule(s, doc)
      freed == NoteWebPage(s, [inbound |-> Absent])
      made == MorphNew(freed, WebDocumentElement(s, doc), doc, [update |-> Null, types |-> types, shadowRoots |-> <<>>])
      shown == MorphBegun(SetSlots(made.s, made.v, [phase |-> "called", named |-> inbound.named, size |-> inbound.size]), made.v)
      isLate == IF inbound.until = Absent THEN FALSE ELSE WebState(s).time > inbound.until
      isBarred == types = Absent \/ isLate \/ MorphOf(s, doc) # Null \/ Val(Document_get_hidden(s, doc)) = True
  IN IF inbound = Absent THEN [s |-> s, v |-> Null] ELSE IF isBarred THEN [s |-> freed, v |-> Null] ELSE [s |-> StreamResolve(shown, O(shown, made.v).slots.called, Undefined), v |-> made.v]
\* Captures how the page looks (§setup-view-transition-algorithm).
MorphSetUp(s, morph) ==
  LET slots == O(s, morph).slots
      got == ViewOf(MotionStyled(s, slots.doc), slots.doc)
      all == MorphTaking(got, slots.root, slots.trees)
      Names(i) == {k \in DOMAIN all : all[k].name = all[i].name}
      taking == ConcatMap([i \in DOMAIN all |-> i], LAMBDA i : IF \E k \in Names(i) : k < i THEN <<>> ELSE <<[isTwice |-> Cardinality(Names(i)) > 1] @@ all[i]>>)
      nodes == {taking[i].node : i \in DOMAIN taking}
      pictured == [isMixed |-> TRUE] @@ GlossShown(EllipsisShown(got), WebPageOf(got.s, slots.doc))
      Old(one) == [name |-> one.name, old |-> [rows |-> MorphRows(pictured, one.node, nodes)] @@ MorphLook(got, slots.root, one.node), was |-> one.node, fresh |-> Null, now |-> Absent, classes |-> one.classes, within |-> MorphWithin(got.s, taking, one), cuts |-> MorphCuts(got, slots, one.node), isTwice |-> one.isTwice]
      box == SelectSeq(got.frags, LAMBDA one : one.node = slots.root /\ one.k = "box")[1]
      room == <<box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4], box.h - box.border[1] - box.border[3] - box.padding[1] - box.padding[3]>>
      whole == IF Len(taking) = 1 /\ (IF Len(taking) = 1 THEN taking[1].node = WebDocumentElement(got.s, slots.doc) ELSE FALSE) THEN MorphRows(pictured, taking[1].node, nodes) ELSE SketchRows(pictured, DOMAIN pictured.frags)
      alone == WebFold(LAMBDA u, other : MorphSkip(u, other, "AbortError"), got.s, MorphRivals(got.s, morph, nodes))
      held == SetSlots(alone, morph, [inner |-> IF slots.isWhole THEN Absent ELSE room, held |-> whole, named |-> [i \in DOMAIN taking |-> Old(taking[i])] \o <<>>, size |-> CssViewSize(got.s, slots.doc), isHolding |-> TRUE])
  IN IF slots.isHolding THEN s ELSE IF ~MorphQualifies(s, slots.root) THEN MorphSkip(s, morph, "InvalidStateError") ELSE MorphLater(WebUnstyled(held), morph, IF slots.leaves = Absent THEN "call" ELSE "leave", 0)
\* The captured elements as they look now, or Absent where one of the new elements can't be shown.
MorphSeen(got, root, named) ==
  LET IsGone(one) == one.fresh # Null /\ (MorphFrags(got, one.fresh) = <<>> \/ SkipAt(got, one.fresh) # "none" \/ Len(SelectSeq(MorphFrags(got, one.fresh), LAMBDA frag : frag.k = "box")) > 1)
      isBroken == \E i \in DOMAIN named : IF named[i].fresh = Null THEN FALSE ELSE got.cx = Absent \/ (IF got.cx = Absent THEN TRUE ELSE IsGone(named[i]))
  IN IF isBroken THEN Absent ELSE [i \in DOMAIN named |-> IF named[i].fresh = Null THEN named[i] ELSE [named[i] EXCEPT !.now = MorphLook(got, root, named[i].fresh)]] \o <<>>
MorphActivate(s, morph) ==
  LET slots == O(s, morph).slots
      freed == IF slots.isHolding THEN WebUnstyled(WebFrameLater(SetSlots(s, morph, [isHolding |-> FALSE, inner |-> Absent, held |-> Absent]))) ELSE s
      got == ViewOf(MotionStyled(freed, slots.doc), slots.doc)
      taking == MorphTaking(got, slots.root, slots.trees)
      Taken(one) == [name |-> one.name, node |-> one.node, classes |-> one.classes, within |-> MorphWithin(got.s, taking, one), cuts |-> MorphCuts(got, slots, one.node)]
      kept == MorphPaired(slots.named, [i \in DOMAIN taking |-> Taken(taking[i])] \o <<>>)
      shown == MorphRestyled(SetSlots(got.s, morph, [phase |-> "animating"]), morph, MorphSeen(got, slots.root, kept))
  IN IF slots.phase = "done" THEN s ELSE IF ~MorphQualifies(freed, slots.root) THEN MorphSkip(freed, morph, "InvalidStateError")
     ELSE IF slots.size # CssViewSize(freed, slots.doc) \/ MorphSeen(got, slots.root, kept) = Absent THEN MorphSkip(freed, morph, "InvalidStateError")
     ELSE StreamResolve(WebUnstyled(shown), slots.ready, Undefined)
\* Whether an animation of a transition's pseudo-elements still runs or is paused, and whether one runs.
MorphMoves(s, morph, states) ==
  LET root == O(s, morph).slots.root
      moving == WebState(s).moving
      IsOwn(anim) == LET slots == O(s, anim).slots IN IF slots.effect = Null THEN FALSE ELSE LET effect == O(s, slots.effect).slots IN effect.target = root /\ (IF effect.target = root THEN MorphIs(effect.pseudo) ELSE FALSE)
  IN \E i \in DOMAIN moving : IsOwn(moving[i]) /\ MotionState(s, moving[i]) \in states
\* A frame of a transition (§handle-transition-frame-algorithm).
MorphTurn(s, morph) ==
  LET slots == O(s, morph).slots
      isOver == slots.waits = 0 /\ ~MorphMoves(s, morph, {"running", "paused"})
      got == ViewOf(s, slots.doc)
      seen == MorphSeen(got, slots.root, slots.named)
  IN IF ~MorphQualifies(s, slots.root) THEN MorphSkip(s, morph, "InvalidStateError") ELSE IF isOver THEN MorphLater(SetSlots(s, morph, [phase |-> "closing"]), morph, "finish", 0)
     ELSE IF slots.size # CssViewSize(s, slots.doc) \/ seen = Absent THEN MorphSkip(s, morph, "InvalidStateError") ELSE MorphRestyled(got.s, morph, seen)
MorphFinish(s, morph) ==
  LET slots == O(s, morph).slots
      told == WebRecord(MorphCleared(SetSlots(s, morph, [phase |-> "done"]), morph), <<<<SV("skipped"), False>>>>)
  IN IF slots.phase # "closing" THEN s ELSE StreamResolve(told.s, slots.finished, told.v)
\* What a hidden document's transitions come to (§page-visibility-change-steps).
MorphHide(s, doc) ==
  IF Val(Document_get_hidden(s, doc)) # True THEN s
  ELSE NoteWebPage(WebFold(LAMBDA acc, morph : MorphSkip(acc, morph, "InvalidStateError"), s, SelectSeq(WebState(s).morphs, LAMBDA one : O(s, one).slots.doc = doc)), [inbound |-> Absent])
MorphRunTask(s, task) ==
  LET slots == O(s, task.morph).slots IN
  CASE task.step = "hide" -> MorphHide(s, task.morph)
    [] task.step = "flush" -> MorphFlush(s, slots.doc)
    [] task.step = "call" -> IF slots.phase = "done" THEN s ELSE MorphFlush(MorphQueue(s, task.morph), slots.doc)
    [] task.step = "late" -> IF slots.phase # "called" \/ ~StreamIsPending(s, slots.called) THEN s ELSE MorphSkip(s, task.morph, "TimeoutError")
    [] task.step = "leave" -> MorphGo(s, task.morph)
    [] task.step = "finish" -> MorphFinish(s, task.morph)
\* What becomes of a transition once its callback's promise is settled, or that of its update.
MorphStep(s, m, morph, args) ==
  LET slots == O(s, morph).slots
      told == WebRecord(s, <<<<SV("skipped"), True>>>>)
      lost == StreamReject(s, slots.called, args[1])
  IN CASE m = "morphCalled" -> MorphActivate(StreamResolve(s, slots.called, Undefined), morph)
       [] m = "morphFailed" -> IF slots.phase = "done" THEN lost ELSE MorphSkipFor(StreamHandled(lost, slots.ready), morph, args[1])
       [] m = "morphKept" -> StreamResolve(told.s, slots.finished, told.v)
       [] m = "morphLost" -> StreamReject(s, slots.finished, args[1])
       [] m = "morphWaited" -> SetSlots(s, morph, [waits |-> slots.waits - 1])
\* Performs the pending transition operations of a frame (§perform-pending-transition-operations-algorithm).
MorphIsLive(s, morph) == LET doc == O(s, morph).slots.doc IN WebIsActive(s, doc) /\ (IF WebIsActive(s, doc) THEN ~WebPageAt(s, WebPageOf(s, doc)).isClosed /\ ~WebSlotOr(s, doc, "isHidden", FALSE) ELSE FALSE)
MorphRun(s) ==
  LET state == WebState(s)
      flushed == WebFold(LAMBDA acc, morph : MorphInPage(acc, morph, LAMBDA t : MorphFlush(t, O(t, morph).slots.doc)), s, SelectSeq(state.morphCalls, LAMBDA one : MorphIsLive(s, one)))
      Each(acc, morph) ==
        LET phase == O(acc, morph).slots.phase IN
        IF ~MorphIsLive(acc, morph) \/ phase \notin {"capture", "animating"} THEN acc ELSE MorphInPage(acc, morph, LAMBDA t : IF phase = "capture" THEN MorphSetUp(t, morph) ELSE MorphTurn(t, morph))
  IN IF state.morphs = <<>> /\ state.morphCalls = <<>> THEN s ELSE WebCheckpoint(WebFold(Each, flushed, WebState(flushed).morphs))
\* Whether a frame has something to do for a transition.
MorphIsDue(s) ==
  LET morphs == WebState(s).morphs
      IsDue(morph) == LET slots == O(s, morph).slots IN MorphIsLive(s, morph) /\ ((slots.phase = "capture" /\ ~slots.isHolding) \/ (slots.phase = "animating" /\ slots.waits = 0 /\ ~MorphMoves(s, morph, {"running", "paused"})))
  IN \E i \in DOMAIN morphs : IsDue(morphs[i])
\* Whether a page shows its old state until a callback ends, so that it has no frames and its root takes every hit.
MorphHolds(s, page) == \E i \in DOMAIN WebState(s).morphs : LET slots == O(s, WebState(s).morphs[i]).slots IN slots.isHolding /\ WebPageOf(s, slots.doc) = page
MorphRemoved(s, nodes) == WebFold(LAMBDA acc, morph : IF O(acc, morph).slots.root \in Range(nodes) THEN MorphSkip(acc, morph, "InvalidStateError") ELSE acc, s, WebState(s).morphs)
MorphHidden(s, doc) ==
  IF WebState(s).morphs = <<>> /\ WebPage(s).inbound = Absent THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "morph", step |-> "hide", morph |-> doc]).s
\* Whether an animation's page shows nothing new, so that the animation stands still.
MorphStills(s, anim) ==
  LET timeline == O(s, anim).slots.timeline
      id == WebPageOf(s, O(s, timeline).slots.doc)
  IN IF timeline = Null THEN FALSE ELSE id # 0 /\ (IF id = 0 THEN FALSE ELSE BlocksFrames(s, id))

Document_startViewTransition(s, this, a) == MorphStart(s, WebDocumentElement(s, this), this, a[1])
Element_startViewTransition(s, this, a) == MorphStart(s, this, O(s, this).slots.doc, a[1])
Document_get_activeViewTransition(s, this) == Ok(s, MorphOf(s, this))
Element_get_activeViewTransition(s, this) == Ok(s, MorphOn(s, this))
ViewTransition_get_ready(s, this) == Ok(s, O(s, this).slots.ready)
ViewTransition_get_updateCallbackDone(s, this) == Ok(s, O(s, this).slots.called)
ViewTransition_get_finished(s, this) == Ok(s, O(s, this).slots.finished)
ViewTransition_get_types(s, this) == Ok(s, O(s, this).slots.types)
ViewTransition_get_transitionRoot(s, this) == Ok(s, O(s, this).slots.root)
ViewTransition_skipTransition(s, this, a) == Ok(IF O(s, this).slots.phase = "done" THEN s ELSE MorphSkip(s, this, "AbortError"), Undefined)
ViewTransition_waitUntil(s, this, a) ==
  LET slots == O(s, this).slots IN
  Ok(IF slots.phase \in {"closing", "done"} \/ ~StreamIsPending(s, a[1]) THEN s ELSE StreamUpon(SetSlots(s, this, [waits |-> slots.waits + 1]), a[1], "morphWaited", "morphWaited", this), Undefined)
\* The types of the active transition of a document's root (§pseudo-classes-for-selective-vt).
MorphMatches(s, node, args) ==
  LET own == IF WebState(s).morphs = <<>> THEN Null ELSE MorphOn(s, node)
      types == IF own = Null THEN {} ELSE Range(WebLikeItems(s, O(s, own).slots.types))
      words == {Str(args[i].v) : i \in {k \in DOMAIN args : args[k].t = "ident"}}
      IsFit(type) == type.value \notin {<<>>, N("none")} /\ ~FetchStarts(type.value, N("-ua-"))
  IN IF own = Null THEN FALSE ELSE O(s, own).slots.isWhole /\ (IF CssIsChar(args, 1, 42) THEN \E type \in types : IsFit(type) ELSE words \cap types # {})
