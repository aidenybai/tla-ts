
\* The scroll states that container queries ask for (CSS Conditional 5 §4.4). The agent's stands has for each document what its last snapshot found of
\* each container as [stuck, snapped, scrollable, scrolled]: the words that match snapped, and for the others the sides, or Absent where nothing matches.
\* Sides are numbered from the top on, clockwise.
StandNone == [stuck |-> Absent, snapped |-> {N("none")}, scrollable |-> Absent, scrolled |-> Absent]
StandWords(v, sides) ==
  LET block == IF SnapIsTall(v) THEN 1 ELSE 2
      Start(i) == IF i = 1 THEN IF SnapIsBack(v, 1) THEN 2 ELSE 4 ELSE IF SnapIsBack(v, 2) THEN 3 ELSE 1
      End(i) == IF Start(i) > 2 THEN Start(i) - 2 ELSE Start(i) + 2
      Axis(i) == {Start(i), End(i)}
      words == <<<<N("top"), {1}>>, <<N("right"), {2}>>, <<N("bottom"), {3}>>, <<N("left"), {4}>>, <<N("x"), {2, 4}>>, <<N("y"), {1, 3}>>, <<N("block"), Axis(block)>>, <<N("inline"), Axis(3 - block)>>,
                 <<N("block-start"), {Start(block)}>>, <<N("block-end"), {End(block)}>>, <<N("inline-start"), {Start(3 - block)}>>, <<N("inline-end"), {End(3 - block)}>>>>
  IN IF sides = {} THEN {N("none")} ELSE {words[k][1] : k \in {k \in DOMAIN words : words[k][2] \cap sides # {}}}
\* The sides that an amount along x and one along y are towards.
StandSides(x, y) == (IF x > 0 THEN {2} ELSE IF x < 0 THEN {4} ELSE {}) \cup (IF y > 0 THEN {3} ELSE IF y < 0 THEN {1} ELSE {})
StandFacts(got, node) ==
  LET v == LayoutValues(got, node)
      own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
      stuck == SelectSeq(own, LAMBDA one : "stuck" \in DOMAIN one)
      Shifted(one) == IF one = Absent THEN 0 ELSE 0 - one.shift
      isRoot == node = WebDocumentElement(got.s, got.doc)
      body == WebBody(got.s, got.doc)
      \* The viewport scrolls as the root asks for, or the body where that doesn't.
      shown == IF isRoot /\ v[N("overflow-x")] = N("visible") /\ body \in got.spread THEN LayoutValues(got, body) ELSE v
      isScroller == isRoot \/ (own[1].k = "box" /\ ViewIsScroller(got, node))
      box == IF isRoot THEN got ELSE own[1]
      Scrolls(axis) == shown[axis] \in {N("auto"), N("scroll")} \/ (isRoot /\ shown[axis] = N("visible"))
      Over(i, axis) == IF ~Scrolls(axis) THEN {} ELSE (IF box.scroll[i] > box.range[i] THEN {IF i = 1 THEN 4 ELSE 1} ELSE {}) \cup (IF box.scroll[i] < box.range[i + 2] THEN {IF i = 1 THEN 2 ELSE 3} ELSE {})
      headed == WebSlotOr(got.s, IF isRoot THEN got.doc ELSE node, "headed", <<0, 0>>)
      Snapped(i) ==
        LET holder == SnapHolder(got, node, i)
            target == IF holder = Null THEN got.doc ELSE holder
            isTall == SnapIsTall(LayoutValues(got, IF holder = Null THEN WebDocumentElement(got.s, got.doc) ELSE holder))
        IN IF holder = Absent THEN {} ELSE IF WebSlotOr(got.s, target, "snapping", <<Null, Null>>)[i] # node THEN {} ELSE {IF i = 1 THEN N("x") ELSE N("y"), IF (i = 1) = isTall THEN N("block") ELSE N("inline")}
      across == Snapped(1)
      down == Snapped(2)
  IN [stuck |-> IF v[N("position")] # N("sticky") \/ stuck = <<>> THEN Absent ELSE StandSides(Shifted(stuck[1].stuck[1]), Shifted(stuck[1].stuck[2])),
      snapped |-> IF across \cup down = {} THEN {N("none")} ELSE across \cup down \cup (IF across # {} /\ down # {} THEN {N("both")} ELSE {}),
      scrollable |-> IF isScroller THEN Over(1, N("overflow-x")) \cup Over(2, N("overflow-y")) ELSE Absent,
      scrolled |-> IF isScroller THEN StandSides(headed[1], headed[2]) ELSE Absent]
\* Takes a document's snapshot from its layout (CSSOM View, post-layout state). Its styles are out of date where that differs from the one before.
StandNote(laid, doc) ==
  LET got == laid @@ [doc |-> doc, own |-> <<>>]
      s == laid.s
      state == WebState(s)
      Asks(node) == N("scroll-state") \in Range(WebSplit(LayoutValues(got, node)[N("container-type")], 1, 1, <<>>))
      boxes == IF laid.cx = Absent THEN <<>> ELSE SelectSeq(laid.frags, LAMBDA one : IF one.k \notin {"box", "inline"} \/ one.node = Null THEN FALSE ELSE IF one.node.type = "pseudo" THEN FALSE ELSE Asks(one.node))
      nodes == {boxes[i].node : i \in DOMAIN boxes}
      found == [node \in nodes |-> StandFacts(got, node)]
      others == [one \in {one \in DOMAIN state.stands : one # doc /\ WebIsActive(s, one)} |-> state.stands[one]]
      isSame == IF doc \in DOMAIN state.stands THEN state.stands[doc] = found ELSE FALSE
      noted == SetWebState(s, [stands |-> (doc :> found) @@ others])
  IN IF isSame THEN s ELSE IF nodes = {} /\ doc \notin DOMAIN state.stands THEN noted ELSE WebUnstyled(noted)
\* The first layout of a document has no snapshot before it, so it makes one.
StandIsNew(s, doc) == WebState(s).hasStands /\ ~WebState(s).isStyling /\ WebIsActive(s, doc) /\ doc \notin DOMAIN WebState(s).stands
StandLook(s) == IF ~WebState(s).hasStands THEN s ELSE WebFold(LAMBDA acc, doc : WebInPage(acc, WebPageOf(acc, doc), LAMBDA t : [s |-> StandNote(LayoutFor(t, doc), doc)]).s, s, MotionDocuments(s))
\* Notes which way a relative scroll by an amount goes, on each axis on its own. One that can't move changes nothing.
StandHeaded(got, target, x, y) ==
  LET s == got.s
      own == IF target = got.doc THEN got ELSE got.own[1]
      to == LayoutWithin(<<own.scroll[1] + x, own.scroll[2] + y>>, own.range)
      was == WebSlotOr(s, target, "headed", <<0, 0>>)
      next == [i \in 1..2 |-> IF to[i] = own.scroll[i] THEN was[i] ELSE to[i] - own.scroll[i]] \o <<>>
  IN IF ~WebState(s).hasStands \/ next = was THEN s ELSE SetSlots(s, target, [headed |-> next])
StandQuery(s, cx, target, tokens) ==
  LET ts == CssNoSpace(tokens)
      isFeature == IF ts[1].t = "ident" THEN WebLower(ts[1].v) \in DOMAIN CssScrollStates /\ (Len(ts) = 1 \/ (IF Len(ts) = 1 THEN FALSE ELSE CssIsChar(ts, 2, 58))) ELSE FALSE
      held == CssContainerTokens(s, cx, target, SubSeq(ts, 3, Len(ts)))
      given == CssNoSpace(held)
      stands == WebState(s).stands
      facts == IF cx.doc \notin DOMAIN stands THEN StandNone ELSE IF target.node \in DOMAIN stands[cx.doc] THEN stands[cx.doc][target.node] ELSE StandNone
      name == WebLower(ts[1].v)
      \* The sides that a word means follow the container's writing mode, which no snapshot keeps.
      Mode(property) == CssComputed(s, cx, target, property)
      v == (N("writing-mode") :> Mode(N("writing-mode"))) @@ (N("direction") :> Mode(N("direction")))
      found == CASE name = N("stuck") -> facts.stuck [] name = N("snapped") -> facts.snapped [] name = N("scrollable") -> facts.scrollable [] OTHER -> facts.scrolled
      words == IF found = Absent THEN {} ELSE IF name = N("snapped") THEN found ELSE StandWords(v, found)
      word == IF Len(given) = 1 THEN IF given[1].t = "ident" THEN WebLower(given[1].v) ELSE <<>> ELSE <<>>
  IN IF ts = <<>> THEN Empty ELSE IF ~isFeature THEN CssCondition(ts, LAMBDA token : IF token.t = "block" THEN StandQuery(s, cx, target, token.args) ELSE Empty)
     ELSE IF Len(ts) = 1 THEN words \ {N("none")} # {} ELSE IF held = Absent THEN Empty ELSE IF word \notin CssScrollStates[name] THEN Empty ELSE word \in words
