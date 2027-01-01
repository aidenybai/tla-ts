\* Anchor positioning (CSS Anchor Positioning 1).
AnchorInsets == {N("top"), N("right"), N("bottom"), N("left")}
AnchorMargins == {N("margin-top"), N("margin-right"), N("margin-bottom"), N("margin-left")}
AnchorSizes == {N("width"), N("height"), N("min-width"), N("min-height"), N("max-width"), N("max-height")}
\* The properties whose values can have anchor functions.
AnchorGroups == {N("inset"), N("margin"), N("size"), N("min-size"), N("max-size")}
AnchorNamed == AnchorInsets \cup AnchorMargins \cup AnchorSizes
\* Whether a property has an anchor function that it doesn't take, or one with an empty argument.
AnchorIsMisused(name, ts) ==
  IF ~CssHasCall(ts, CssAnchorCalls) THEN FALSE
  ELSE (WebStyles[name].group \notin AnchorGroups) \/ (WebStyles[name].group # N("inset") /\ CssHasCall(ts, {N("anchor")})) \/ AnchorHasGap(ts)
AnchorHasGap(ts) ==
  \E i \in DOMAIN ts : ts[i].t \in {"function", "block"} /\ (IF ts[i].t \in {"function", "block"}
    THEN LET args == CssNoSpace(ts[i].args) IN (IF ts[i].t = "function" /\ args # <<>> THEN WebLower(ts[i].v) \in CssAnchorCalls /\ (CssIsChar(args, 1, 44) \/ CssIsChar(args, Len(args), 44)) ELSE FALSE) \/ AnchorHasGap(args) ELSE FALSE)
\* An area's words without the axes that their places tell, but with the axis of a word beside one that spans all of the grid.
AnchorPlain(parts) ==
  LET all == CssWord(N("span-all"))
      middle == CssWord(N("center"))
      Lead(word) == (IF FetchStarts(word, N("span-")) THEN N("span-") ELSE <<>>) \o (IF FetchFind(word, N("self-"), 1) # 0 THEN N("self-") ELSE <<>>)
      Tailed(word) == SubSeq(word, Len(Lead(word)) + 1, Len(word))
      IsOn(i, way) == FetchStarts(Tailed(parts[i].v), way)
      Bare(i) == LET word == Tailed(parts[i].v) IN CssWord(Lead(parts[i].v) \o (IF IsOn(i, N("block-")) THEN SubSeq(word, 7, Len(word)) ELSE IF IsOn(i, N("inline-")) THEN SubSeq(word, 8, Len(word)) ELSE word))
      Placed(i, way) == CssWord(Lead(parts[i].v) \o way \o Tailed(parts[i].v))
      isTurned == IsOn(1, N("inline-")) \/ (IF Len(parts) = 2 THEN IsOn(2, N("block-")) ELSE FALSE)
      pair == IF isTurned THEN <<Bare(2), Bare(1)>> ELSE <<Bare(1), Bare(2)>>
  IN CASE Len(parts) = 1 -> parts [] {parts[1], parts[2]} = {all, middle} -> parts [] parts[1] = all -> <<Placed(2, N("inline-"))>> [] parts[2] = all -> <<Placed(1, N("block-"))>>
       [] OTHER -> IF pair[1] = pair[2] THEN <<pair[1]>> ELSE pair
AnchorIsNamed(text) == FetchFind(text, N("anchor"), 1) # 0
\* Styles that follow from the layout make a page's styles wait for it.
AnchorNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasAnchors THEN s ELSE SetWebState(s, [hasAnchors |-> TRUE])
AnchorIsAsked(values, declared) ==
  \/ declared \cap {N("position-anchor"), N("position-area"), N("position-try-fallbacks"), N("position-visibility")} # {}
  \/ \E name \in AnchorNamed \cup {N("align-self"), N("justify-self")} : AnchorIsNamed(values[name])
\* The dashed names in a value, and the tree of the rule that gives them.
AnchorNoted(s, cx, target, name) ==
  LET ts == CssTokensOf(CssComputed(s, cx, target, name))
      won == CssCandidates(CssMatchesOf(s, cx, target), {name})
  IN [names |-> {ts[i].v : i \in {k \in DOMAIN ts : ts[k].t = "ident"}} \ {N("none")}, tree |-> IF won = <<>> THEN WebRoot(s, target.node) ELSE won[1].tree]
AnchorNode(target) == IF target.pseudo = <<>> THEN target.node ELSE LayoutPseudo(target.node, target.pseudo)
\* The element whose subtree a name is kept in, or Null (§2.2).
AnchorScopeOf(g, node, name, tree) ==
  LET ups == LayoutUps(g.s, node)
      Keeps(up) == LET target == LayoutTarget(up) IN IF target \notin DOMAIN g.cx.confines THEN FALSE ELSE LET one == g.cx.confines[target] IN one.tree = tree /\ one.names \cap {name, N("all")} # {}
      found == SelectSeq(ups, Keeps)
  IN IF found = <<>> THEN Null ELSE found[1]
\* The anchor that a name finds for a box among the fragments that are laid out before it (§2.3), or Null. A name of the reference's own tree
\* comes before one of a tree around it (https://github.com/w3c/csswg-drafts/issues/14979).
AnchorFound(g, laid, node, name, tree) ==
  LET anchors == g.cx.anchors
      Fits(target) ==
        LET one == anchors[target]
            at == AnchorNode(target)
        IN /\ name \in one.names /\ one.tree = tree /\ AnchorIsLaid(laid, at)
           /\ (g.cx.confines = <<>> \/ AnchorScopeOf(g, at, name, one.tree) = AnchorScopeOf(g, node, name, one.tree))
      found == {target \in DOMAIN anchors : Fits(target)}
      near == SelectSeq(Tail(LayoutUps(g.s, node)), LAMBDA up : LayoutTarget(up) \in found)
      Order(target) == g.cx.known[target].order
  IN IF found = {} THEN IF WebIsShadowRoot(g.s, tree) THEN AnchorFound(g, laid, node, name, WebRoot(g.s, O(g.s, tree).slots.host)) ELSE Null ELSE IF near # <<>> THEN near[1] ELSE AnchorNode(CHOOSE target \in found : \A other \in found : Order(other) <= Order(target))
AnchorIsLaid(laid, node) == \E i \in DOMAIN laid : laid[i].node = node /\ laid[i].k \in {"box", "inline"}
\* The element that a popover's invoker or a pseudo-element's own element gives a box as its anchor.
AnchorImplied(g, laid, node) ==
  LET one == IF node.type = "pseudo" THEN LayoutOwner(g.s, node) ELSE WebSlotOr(g.s, node, "trigger", Null)
  IN IF one = Null THEN Null ELSE IF AnchorIsLaid(laid, one) THEN one ELSE Null
AnchorTreeOf(g, node, name) ==
  LET target == LayoutTarget(node)
      list == CssCandidates(CssMatchesOf(g.s, g.cx, target), CssSameNames(g.s, g.cx, target, name))
  IN IF list = <<>> THEN WebRoot(g.s, target.node) ELSE list[1].tree
\* A box's default anchor (§2.4), or Null.
AnchorDefault(g, laid, node) ==
  LET target == LayoutTarget(node)
      Text(name) == CssComputed(g.s, g.cx, target, name)
      word == Text(N("position-anchor"))
      ups == LayoutUps(g.s, node)
      above == IF Len(ups) < 2 THEN Null ELSE AnchorDefault(g, laid, ups[2])
  IN CASE word = N("none") \/ (word = N("normal") /\ Text(N("position-area")) = N("none")) -> Null
       [] word \in {N("normal"), N("auto")} -> AnchorImplied(g, laid, node)
       [] word = N("match-parent") -> IF above = Null THEN Null ELSE IF AnchorIsLaid(laid, above) THEN above ELSE Null
       [] OTHER -> AnchorFound(g, laid, node, CssTokensOf(word)[1].v, AnchorTreeOf(g, node, N("position-anchor")))
\* The rectangle around an anchor's fragments after its transforms, as [x, y, w, h], in the space of the box that holds what's anchored to it.
AnchorBounds(query, node) ==
  LET g == query.g
      laid == query.laid
      holder == query.holder
      isStill == query.own[N("position")] = N("fixed")
      found == SelectSeq(laid, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
      outside == LayoutFrame(holder.node, holder.v, query.area[1], query.area[2], query.area[3], query.area[4], [LayoutEdges(holder.v, query.area[3]) EXCEPT !.border = LayoutFlush])
      own == ViewPieces([s |-> g.s, cx |-> g.cx, own |-> found, frags |-> Append(laid, outside)], node)
      turn == LayoutTurnOf(g, laid, node, holder.node)
      Seen(one) ==
        LET around == LayoutAround(LayoutCorners(LayoutTurnOne(g, laid, one, holder.node), one))
            left == LayoutUnits(around[1])
            top == LayoutUnits(around[2])
        IN [x |-> left, y |-> top, w |-> LayoutUnits(around[3]) - left, h |-> LayoutUnits(around[4]) - top]
      rect == LayoutJoined(IF turn = Absent THEN own ELSE [i \in DOMAIN own |-> Seen(own[i])] \o <<>>)
      \* What is fixed to the viewport doesn't move with the page.
      scroll == IF holder.node # g.root THEN <<0, 0>> ELSE IF LayoutIsStill(g, node) = isStill THEN <<0, 0>> ELSE LayoutScrollOf(g, g.cx.doc, <<0 - LayoutLimit, 0 - LayoutLimit, LayoutLimit, LayoutLimit>>)
      sign == IF isStill THEN -1 ELSE 1
  IN <<rect.x + sign * scroll[1], rect.y + sign * scroll[2], rect.w, rect.h>>
\* Whether an axis of the page, 1 across or 2 down, starts at its left or top edge in a mode and direction.
AnchorStartsLow(v, axis) ==
  LET sides == CssSides(v[N("writing-mode")], v[N("direction")])
      starts == <<sides.block[1], sides.inline[1]>>
  IN \E i \in 1..2 : starts[i] = (IF axis = 1 THEN N("left") ELSE N("top"))
\* What a function's arguments are, as [name, word, rest]: its dashed name, or Absent, its other tokens, and those of its fallback, or Absent.
AnchorRead(args) ==
  LET parts == CssSplit(args, 1, 1, <<>>)
      first == CssNoSpace(parts[1])
      IsName(token) == token.t = "ident" /\ (IF token.t = "ident" THEN FetchStarts(token.v, N("--")) ELSE FALSE)
      names == SelectSeq(first, IsName)
  IN [name |-> IF names = <<>> THEN Absent ELSE names[1].v, words |-> SelectSeq(first, LAMBDA token : ~IsName(token)), rest |-> IF Len(parts) < 2 THEN Absent ELSE CssTrim(parts[2])]
\* A property's tokens with its anchor functions as lengths, or Absent where one has no anchor and no fallback. A query is what a box's functions
\* are read with, or Absent where there is no anchor.
AnchorSolved(ts, query, name) ==
  LET Solved[k \in 0..Len(ts)] ==
        IF k = 0 THEN <<>> ELSE
        LET inner == AnchorDeep(ts[k], query, name)
        IN IF Solved[k - 1] = Absent THEN Absent ELSE IF inner = Absent THEN Absent ELSE Solved[k - 1] \o inner
  IN Solved[Len(ts)]
AnchorDeep(token, query, name) ==
  LET isAnchor == token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) \in {N("anchor"), N("anchor-size")} ELSE FALSE)
      rest == AnchorRead(token.args).rest
      size == IF query = Absent THEN Absent ELSE AnchorLength(token, query, name)
      args == AnchorSolved(token.args, query, name)
  IN IF token.t \notin {"function", "block"} THEN <<token>>
     ELSE IF ~isAnchor THEN IF args = Absent THEN Absent ELSE <<[token EXCEPT !.args = args]>>
     ELSE IF size # Absent THEN CssTokensOf(CssNumberText(LayoutNum(size)) \o N("px")) ELSE IF rest = Absent THEN Absent ELSE AnchorSolved(rest, query, name)
AnchorText(text, query, name) == LET ts == AnchorSolved(CssTokensOf(text), query, name) IN IF ts = Absent THEN CssInitialOf(name) ELSE CssRawText(ts)
\* The length of a function in a property, or Absent. A query is [g, laid, holder, node, own, hold, anchor, port], whose own and hold are the values
\* of the box and of what contains it, and whose port is that area as [x, y, w, h].
AnchorLength(token, query, name) ==
  LET read == AnchorRead(token.args)
      found == IF read.name = Absent THEN query.anchor ELSE AnchorFound(query.g, query.laid, query.node, read.name, AnchorTreeOf(query.g, query.node, name))
      rect == AnchorOutside(query, found)
      port == query.port
      axis == IF \E side \in {N("top"), N("bottom"), N("height")} : FetchFind(name, side, 1) # 0 THEN 2 ELSE 1
      word == IF read.words = <<>> THEN <<>> ELSE IF read.words[1].t = "ident" THEN WebLower(read.words[1].v) ELSE N("percentage")
      values == IF FetchStarts(word, N("self-")) THEN query.own ELSE query.hold
      isLow == AnchorStartsLow(values, axis)
      isTall == ModeIsTall(values[N("writing-mode")])
      low == rect[axis]
      high == rect[axis] + rect[axis + 2]
      isEnd == name \in {N("right"), N("bottom")}
      share == LayoutOr(LayoutLength(N("left"), CssRawText(read.words), rect[axis + 2]), 0)
      at == CASE word = N("inside") -> IF isEnd THEN high ELSE low [] word = N("outside") -> IF isEnd THEN low ELSE high
              [] word \in {N("left"), N("top")} -> low [] word \in {N("right"), N("bottom")} -> high
              [] word \in {N("start"), N("self-start")} -> IF isLow THEN low ELSE high [] word \in {N("end"), N("self-end")} -> IF isLow THEN high ELSE low
              [] word = N("center") -> low + (high - low) \div 2 [] OTHER -> IF isLow THEN low + share ELSE high - share
      isAcross == word \in (IF axis = 1 THEN {N("top"), N("bottom")} ELSE {N("left"), N("right")})
      side == CASE word = N("width") -> 1 [] word = N("height") -> 2 [] word \in {N("block"), N("self-block")} -> IF isTall THEN 1 ELSE 2 [] word \in {N("inline"), N("self-inline")} -> IF isTall THEN 2 ELSE 1 [] OTHER -> axis
  IN IF found = Null THEN Absent ELSE IF WebLower(token.v) = N("anchor-size") THEN rect[side + 2] ELSE IF isAcross \/ name \notin AnchorInsets THEN Absent
     ELSE IF isEnd THEN port[axis] + port[axis + 2] - at ELSE at - port[axis]
\* An anchor's rectangle on the page's axes.
AnchorOutside(query, node) ==
  LET rect == AnchorBounds(query, node)
  IN ModeRect(ModeWay(query.g.mode, N("horizontal-tb")), rect[1], rect[2], rect[3], rect[4])
\* The tracks of a position area's grid on the page's axes (§3.1.2), whose words are read in the modes of the containing block and of the box.
AnchorArea(text, hold, own) ==
  LET words == WebSplit(text, 1, 1, <<>>)
      Parts(word) == WebSplitOn(word, 45)
      Names(word, part) == part \in Range(Parts(word))
      isOwn == \E i \in DOMAIN words : words[i] \in {N("self-start"), N("self-end"), N("span-self-start"), N("span-self-end")}
      IsTall(v) == ModeIsTall(v[N("writing-mode")])
      \* The axis that a word names, or 0.
      Axis(word) ==
        LET isTall == IsTall(IF Names(word, N("self")) THEN own ELSE hold) IN
        CASE Names(word, N("left")) \/ Names(word, N("right")) \/ Names(word, <<120>>) -> 1 [] Names(word, N("top")) \/ Names(word, N("bottom")) \/ Names(word, <<121>>) -> 2
          [] Names(word, N("block")) -> IF isTall THEN 1 ELSE 2 [] Names(word, N("inline")) -> IF isTall THEN 2 ELSE 1 [] OTHER -> 0
      block == IF IsTall(IF isOwn THEN own ELSE hold) THEN 1 ELSE 2
      pair == IF Len(words) = 2 THEN words ELSE <<words[1], IF Axis(words[1]) = 0 THEN words[1] ELSE N("span-all")>>
      first == IF Axis(pair[1]) # 0 THEN Axis(pair[1]) ELSE IF Axis(pair[2]) # 0 THEN 3 - Axis(pair[2]) ELSE block
      Tracks(word, axis) ==
        LET isLow == AnchorStartsLow(IF Names(word, N("self")) THEN own ELSE hold, axis)
            side == IF Names(word, N("left")) \/ Names(word, N("top")) THEN 1 ELSE IF Names(word, N("right")) \/ Names(word, N("bottom")) THEN 3 ELSE IF Names(word, N("start")) = isLow THEN 1 ELSE 3
        IN IF word = N("center") THEN <<2, 2>> ELSE IF word = N("span-all") THEN <<1, 3>> ELSE IF ~Names(word, N("span")) THEN <<side, side>> ELSE IF side = 1 THEN <<1, 2>> ELSE <<2, 3>>
  IN [axis \in 1..2 |-> Tracks(pair[IF axis = first THEN 1 ELSE 2], axis)] \o <<>>
\* How a box is laid out by its anchors in an area [x, y, w, h], as [one, area, limits, sways]: the waiting box with its values settled, the area
\* that contains it, how far it can go on each axis from there, and how it's aligned on them, or Absent where its own values tell. One with other
\* styles than those that its box was made with has them from the layout.
AnchorSettled(g, holder, one, area, laid, isTop, isOther) ==
  LET node == one.box.node
      own == LayoutValues(g, node)
      hold == holder.v
      anchor == AnchorDefault(g, laid.frags, node)
      text == CssComputed(g.s, g.cx, LayoutTarget(node), N("position-area"))
      isStill == own[N("position")] = N("fixed")
      isRight == holder.v[N("direction")] = N("rtl")
      range == LayoutRange(ModeReach(g, laid.frags, Null, laid.port, LayoutOpen(<<0, 0, area[3], area[4]>>, isRight, FALSE)), <<0, 0, area[3], area[4]>>, isRight, FALSE)
      paged == <<range[1], range[2], area[3] + range[3] - range[1], area[4] + range[4] - range[2]>>
      whole == IF anchor = Null \/ laid.port = Absent THEN area ELSE IF ~isTop THEN laid.port ELSE IF isStill THEN area ELSE paged
      out == ModeWay(g.mode, N("horizontal-tb"))
      back == ModeWay(N("horizontal-tb"), g.mode)
      Out(rect) == ModeRect(out, rect[1], rect[2], rect[3], rect[4])
      base == Out(whole)
      bare == [g |-> g, laid |-> laid.frags, holder |-> holder, node |-> node, own |-> own, hold |-> hold, anchor |-> anchor, area |-> area, port |-> base]
      bound == AnchorOutside(bare, anchor)
      isPlaced == anchor # Null /\ text # N("none")
      tracks == AnchorArea(text, hold, own)
      \* The lines of the grid on an axis.
      Line(axis, i) ==
        CASE i = 1 -> LayoutMin(base[axis], bound[axis]) [] i = 2 -> bound[axis] [] i = 3 -> bound[axis] + bound[axis + 2]
          [] OTHER -> LayoutMax(base[axis] + base[axis + 2], bound[axis] + bound[axis + 2])
      From(axis) == Line(axis, tracks[axis][1])
      To(axis) == Line(axis, tracks[axis][2] + 1)
      port == IF isPlaced THEN <<From(1), From(2), To(1) - From(1), To(2) - From(2)>> ELSE base
      query == [bare EXCEPT !.port = port]
      asked == SetToSeqFrom({name \in AnchorNamed : AnchorIsNamed(own[name])}, <<>>)
      ties == WebFold(LAMBDA acc, name : (name :> AnchorText(own[name], query, name)) @@ acc, <<>>, asked)
      turned == ModeValues(back, ties @@ own)
      begun == IF asked = <<>> /\ ~isOther THEN one.box.v ELSE [name \in AnchorNamed \cup (IF isOther THEN {N("align-self"), N("justify-self"), N("-calcs")} ELSE {}) |-> turned[name]] @@ one.box.v
      Back(rect) == ModeRect(back, rect[1], rect[2], rect[3], rect[4])
      room == Back(port)
      limits == IF whole = area /\ ~isTop THEN laid.whole ELSE Back(base)
      mark == Back(bound)
      Track(axis) ==
        LET given == tracks[IF back.isCrossed THEN 3 - axis ELSE axis]
        IN IF (IF axis = 1 THEN back.a ELSE back.b) = 1 THEN given ELSE <<4 - given[2], 4 - given[1]>>
      Sides(axis) == IF axis = 1 THEN <<N("justify-self"), N("left"), N("right"), N("margin-left"), N("margin-right")>> ELSE <<N("align-self"), N("top"), N("bottom"), N("margin-top"), N("margin-bottom")>>
      Word(axis) == LayoutWord(begun, Sides(axis)[1])
      isCentered == [axis \in 1..2 |-> anchor # Null /\ Word(axis) = N("anchor-center")]
      Sway(axis) ==
        LET names == Sides(axis)
            isAuto == <<begun[names[2]] = N("auto"), begun[names[3]] = N("auto")>>
            track == Track(axis)
            isMiddle == isCentered[axis] \/ track = <<1, 3>>
            made == [way |-> "middle", mid |-> Absent, isUnsafe |-> FALSE, isSafe |-> FALSE, isRight |-> axis = 1 /\ isRight]
        IN IF ~isCentered[axis] /\ (~isPlaced \/ Word(axis) \notin {N("normal"), N("auto")}) THEN Absent
           ELSE IF ~isCentered[axis] /\ isAuto[1] # isAuto[2] THEN [made EXCEPT !.way = IF isAuto[1] THEN "high" ELSE "low", !.isUnsafe = TRUE]
           ELSE IF isMiddle THEN [made EXCEPT !.mid = mark[axis] + mark[axis + 2] \div 2 - room[axis], !.isSafe = isCentered[axis] /\ FetchStarts(begun[names[1]], N("safe ")), !.isUnsafe = isCentered[axis] /\ FetchStarts(begun[names[1]], N("unsafe "))]
           ELSE IF track = <<2, 2>> THEN made ELSE [made EXCEPT !.way = IF track[2] = 3 THEN "low" ELSE "high"]
      sways == <<Sway(1), Sway(2)>>
      Zeroed(acc, axis) ==
        LET names == Sides(axis)
            Zero(into, i) == IF begun[names[i]] = N("auto") THEN (names[i] :> N("0px")) @@ into ELSE into
        IN IF ~isPlaced /\ ~isCentered[axis] THEN acc ELSE WebFold(Zero, IF sways[axis] = Absent THEN acc ELSE (names[1] :> N("center")) @@ acc, <<2, 3, 4, 5>>)
      settled == WebFold(Zeroed, begun, <<1, 2>>)
      zeroed == {name \in AnchorInsets : own[name] = N("auto") /\ (isPlaced \/ isCentered[IF (name \in {N("left"), N("right")}) # back.isCrossed THEN 1 ELSE 2])}
      \* A box can be anywhere that the page scrolls to with its anchor.
      isLoose == isTop /\ anchor # Null /\ (IF isStill /\ anchor # Null THEN ~LayoutIsStill(g, anchor) ELSE TRUE)
      Limit(axis) ==
        LET low == limits[axis] - room[axis]
            high == low + limits[axis + 2]
            isBack == axis = 1 /\ isRight
        IN IF ~isLoose \/ laid.port = Absent THEN <<low, high>>
           ELSE IF isStill THEN <<LayoutMin(low, paged[axis] - room[axis]), LayoutMax(high, paged[axis] + paged[axis + 2] - room[axis])>>
           ELSE <<IF isBack THEN 0 - LayoutLimit ELSE low, IF isBack THEN high ELSE LayoutLimit>>
  IN [one |-> [one EXCEPT !.box.v = settled], area |-> room, limits |-> <<Limit(1), Limit(2)>>, sways |-> sways, ties |-> [name \in DOMAIN ties |-> LET size == LayoutLength(name, ties[name], Absent) IN IF size = Absent THEN ties[name] ELSE CssNumberText(LayoutNum(size)) \o N("px")], anchor |-> anchor, isPlaced |-> isPlaced, zeroed |-> zeroed]
AnchorTold(frags, told) == IF frags = <<>> THEN frags ELSE <<told @@ frags[1]>> \o Tail(frags)
AnchorLaid(g, holder, set, isTop) ==
  LET got == LayoutPinned(g, holder, set.one, set.area, set.limits, set.sways, isTop)
      frags == LayoutAway(got.frags, [x |-> set.area[1], y |-> set.area[2], w |-> set.area[3], h |-> set.area[4]])
      told == ShroudTold(g, holder, set, isTop, frags) @@ (IF set.ties = <<>> THEN <<>> ELSE [ties |-> set.ties]) @@ IF set.zeroed = {} THEN <<>> ELSE [zeroed |-> set.zeroed]
  IN [got EXCEPT !.frags = IF told = <<>> THEN frags ELSE AnchorTold(frags, told)]
AnchorPlaced(g, holder, one, area, laid, isTop) ==
  LET target == LayoutTarget(one.box.node)
      items == IF target \in DOMAIN g.cx.tries THEN <<>> ELSE FallItems(CssComputed(g.s, g.cx, target, N("position-try-fallbacks")))
  IN IF items = <<>> THEN AnchorLaid(g, holder, AnchorSettled(g, holder, one, area, laid, isTop, FALSE), isTop) ELSE FallPlaced(g, holder, one, area, laid, isTop, items)
