\* Position fallbacks (CSS Anchor Positioning 1 §4). An option of a box is [index, try], whose try is the declarations that it adds, as
\* [block, base, spaces, tree], or Absent for the box's own styles.
FallNames == AnchorNamed \cup {N("align-self"), N("justify-self"), N("position-area")}
FallMarks == {N("position-area"), N("position-try-fallbacks")}
\* What an @position-try rule can declare (§4.4).
FallIsTaken(name) == IF name \in FallNames \cup {N("position-anchor")} THEN TRUE ELSE IF name \notin CssLogicalNames THEN FALSE ELSE CssPhysical(name, CssSides(N("horizontal-tb"), N("ltr"))) \in AnchorNamed
\* The items of position-try-fallbacks, as [name, tactics, area].
FallItems(text) ==
  LET Read(item) ==
        LET words == [i \in DOMAIN CssNoSpace(CssTokensOf(item)) |-> CssNoSpace(CssTokensOf(item))[i].v] \o <<>>
            names == SelectSeq(words, LAMBDA word : FetchStarts(word, N("--")))
            tactics == SelectSeq(words, LAMBDA word : FetchStarts(word, N("flip-")))
        IN [name |-> IF names = <<>> THEN Absent ELSE names[1], tactics |-> tactics, area |-> IF names = <<>> /\ tactics = <<>> THEN item ELSE Absent]
      list == CssListItems(text)
  IN IF text = N("none") THEN <<>> ELSE [i \in DOMAIN list |-> Read(list[i])] \o <<>>
\* A layout where a box has the declarations of an option.
FallWith(g, target, try) ==
  LET made == LayoutKnown(g.s, [g.cx EXCEPT !.tries = (target :> [try |-> try]) @@ @], target)
  IN IF try = Absent THEN g ELSE [g EXCEPT !.cx = [made EXCEPT !.count = g.cx.count, !.known[target].order = g.cx.known[target].order]]
\* The match that a cascade has for an option, between those of the author and the important ones (§4.4).
FallMatch(try) == CssBase(3, 0, CssEmptyLaid) @@ [block |-> try.block, base |-> try.base, spaces |-> try.spaces, tree |-> try.tree, inline |-> 0, names |-> <<>>, spec |-> <<0, 0, 0>>, near |-> 0, order |-> 0, layer |-> <<>>]
\* The rule of a name, from the tree whose rule gives the box its fallbacks on.
FallRule(g, target, name) == MotionRuleIn(g.cx, MotionTrees(g.s, AnchorTreeOf(g, AnchorNode(target), N("position-try-fallbacks"))), "position-try", name)
\* What an item adds, or Absent where it has no effect.
FallTry(g, target, item, hold) ==
  LET rule == FallRule(g, target, item.name)
      tree == WebRoot(g.s, target.node)
      ruled == IF item.name = Absent THEN Absent ELSE [block |-> rule.block, base |-> rule.base, spaces |-> rule.spaces, tree |-> rule.tree]
      from == FallWith(g, target, ruled)
      values == [name \in FallNames |-> CssComputed(from.s, from.cx, target, name)]
      turned == WebFold(LAMBDA acc, tactic : FallTurned(acc, tactic, hold), values, item.tactics)
      Block(texts) == LET names == SetToSeqFrom(DOMAIN texts, <<>>) IN [i \in DOMAIN names |-> CssDeclared([name |-> names[i], value |-> texts[names[i]]], FALSE)] \o <<>>
      anchor == N("position-anchor") :> CssComputed(from.s, from.cx, target, N("position-anchor"))
  IN CASE item.area # Absent -> [block |-> Block(N("position-area") :> item.area), base |-> Absent, spaces |-> <<>>, tree |-> tree]
       [] item.name # Absent /\ rule = Absent -> Absent
       [] item.tactics = <<>> -> ruled
       [] OTHER -> [block |-> Block(anchor @@ turned), base |-> Absent, spaces |-> <<>>, tree |-> IF ruled = Absent THEN tree ELSE ruled.tree]

\* Tactics (§4.5.1). A way is [faces, isCrossed, flipped]: the side that each side trades places with, whether the axes do, and which axes are mirrored.
FallWay(tactic, hold) ==
  LET sides == CssSides(hold[N("writing-mode")], hold[N("direction")])
      plain == [side \in AnchorInsets |-> side]
      Trade(pairs) == WebFold(LAMBDA acc, pair : (pair[1] :> pair[2]) @@ (pair[2] :> pair[1]) @@ acc, plain, pairs)
      isAcross == tactic = N("flip-x") \/ (tactic = N("flip-inline") /\ ~sides.isTall) \/ (tactic = N("flip-block") /\ sides.isTall)
  IN IF tactic = N("flip-start") THEN [faces |-> Trade(<<<<sides.block[1], sides.inline[1]>>, <<sides.block[2], sides.inline[2]>>>>), isCrossed |-> TRUE, flipped |-> 0]
     ELSE [faces |-> Trade(IF isAcross THEN <<<<N("left"), N("right")>>>> ELSE <<<<N("top"), N("bottom")>>>>), isCrossed |-> FALSE, flipped |-> IF isAcross THEN 1 ELSE 2]
\* A word whose parts tell sides, on an axis that it's read on.
FallWord(word, way, axis) ==
  LET parts == WebSplitOn(word, 45)
      isMirrored == way.flipped = axis
      crossed == (N("width") :> N("height")) @@ (N("height") :> N("width")) @@ (N("block") :> N("inline")) @@ (N("inline") :> N("block")) @@ (<<120>> :> <<121>>) @@ (<<121>> :> <<120>>)
      Part(part) ==
        CASE part \in AnchorInsets -> way.faces[part] [] part = N("start") /\ isMirrored -> N("end") [] part = N("end") /\ isMirrored -> N("start")
          [] way.isCrossed /\ part \in DOMAIN crossed -> crossed[part] [] OTHER -> part
  IN SvgJoin([i \in DOMAIN parts |-> Part(parts[i])], <<45>>)
\* Tokens with the sides of their anchor functions traded.
FallTokens(ts, way, axis) ==
  LET Whole(token) == CssTokensOf(N("calc(100% - (") \o CssRawText(<<token>>) \o N("))"))
      First(token, isSide) ==
        CASE token.t = "ident" -> IF FetchStarts(token.v, N("--")) THEN <<token>> ELSE <<[token EXCEPT !.v = FallWord(WebLower(@), way, axis)]>>
          [] isSide /\ way.flipped = axis /\ token.t \in {"percentage", "function"} -> Whole(token)
          [] OTHER -> <<token>>
      Turned(token) ==
        LET parts == CssSplit(token.args, 1, 1, <<>>)
            isAnchor == token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) \in CssAnchorCalls ELSE FALSE)
            isSide == WebLower(token.v) = N("anchor")
            lead == ConcatMap(parts[1], LAMBDA one : First(one, isSide))
            comma == CssTokensOf(<<44, 32>>)
        IN IF token.t \notin {"function", "block"} THEN token ELSE IF ~isAnchor THEN [token EXCEPT !.args = FallTokens(@, way, axis)]
           ELSE [token EXCEPT !.args = IF Len(parts) = 1 THEN lead ELSE lead \o comma \o FallTokens(parts[2], way, axis)]
  IN [i \in DOMAIN ts |-> Turned(ts[i])] \o <<>>
FallText(text, way, axis) == IF AnchorIsNamed(text) THEN CssRawText(FallTokens(CssTokensOf(text), way, axis)) ELSE text
\* An area's words, where those that don't name an axis are those of the block and the inline one.
FallArea(text, way, hold) ==
  LET words == WebSplit(text, 1, 1, <<>>)
      block == IF ModeIsTall(hold[N("writing-mode")]) THEN 1 ELSE 2
      IsVague(word) == word \in {N("start"), N("end"), N("span-start"), N("span-end"), N("self-start"), N("self-end"), N("span-self-start"), N("span-self-end")}
      pair == IF Len(words) = 1 /\ IsVague(words[1]) THEN <<words[1], words[1]>> ELSE words
      Axis(i) ==
        LET parts == Range(WebSplitOn(pair[i], 45))
            isTall == block = 1
        IN CASE parts \cap {N("left"), N("right"), <<120>>} # {} -> 1 [] parts \cap {N("top"), N("bottom"), <<121>>} # {} -> 2
             [] N("block") \in parts -> block [] N("inline") \in parts -> 3 - block [] OTHER -> IF i = 1 THEN block ELSE 3 - block
      turned == [i \in DOMAIN pair |-> FallWord(pair[i], way, Axis(i))]
  IN IF text = N("none") THEN text ELSE SvgJoin(IF way.isCrossed /\ Len(turned) = 2 THEN <<turned[2], turned[1]>> ELSE turned, <<32>>)
\* The texts of properties after a tactic.
FallTurned(values, tactic, hold) ==
  LET way == FallWay(tactic, hold)
      isTall == ModeIsTall(hold[N("writing-mode")])
      AxisOf(side) == IF side \in {N("left"), N("right")} THEN 1 ELSE 2
      Size(name, lead) ==
        LET other == IF ~way.isCrossed THEN name ELSE IF name = N("width") THEN N("height") ELSE N("width")
        IN FallText(values[lead \o other], way, 0)
      block == IF isTall THEN 1 ELSE 2
      Aligned(name) ==
        LET other == IF ~way.isCrossed THEN name ELSE IF name = N("align-self") THEN N("justify-self") ELSE N("align-self")
            words == WebSplit(values[other], 1, 1, <<>>)
            isLow == hold[N("direction")] = N("ltr")
            Logical(word) == IF ~way.isCrossed THEN word ELSE IF word = N("left") THEN IF isLow THEN N("self-start") ELSE N("self-end") ELSE IF word = N("right") THEN IF isLow THEN N("self-end") ELSE N("self-start") ELSE word
        IN SvgJoin([i \in DOMAIN words |-> FallWord(Logical(words[i]), way, IF name = N("align-self") THEN block ELSE 3 - block)], <<32>>)
  IN [side \in AnchorInsets |-> FallText(values[way.faces[side]], way, AxisOf(way.faces[side]))]
     @@ [name \in AnchorMargins |-> LET side == SubSeq(name, 8, Len(name)) IN FallText(values[N("margin-") \o way.faces[side]], way, 0)]
     @@ [name \in AnchorSizes |-> LET lead == IF Len(name) > 6 THEN SubSeq(name, 1, 4) ELSE <<>> IN Size(SubSeq(name, Len(lead) + 1, Len(name)), lead)]
     @@ (N("align-self") :> Aligned(N("align-self"))) @@ (N("justify-self") :> Aligned(N("justify-self"))) @@ (N("position-area") :> FallArea(values[N("position-area")], way, hold))

\* The space that a box's insets leave in its area on an axis, as the lengths before and after it, where automatic ones leave none.
FallInsets(set, one, axis) ==
  LET names == IF axis = 1 THEN <<N("left"), N("right")>> ELSE <<N("top"), N("bottom")>>
      Inset(i) == LayoutLength(names[i], set.one.box.v[names[i]], set.area[axis + 2])
      isStatic == Inset(1) = Absent /\ Inset(2) = Absent
      isEnd == axis = 1 /\ one.isRight
  IN IF ~isStatic THEN <<LayoutOr(Inset(1), 0), LayoutOr(Inset(2), 0)>> ELSE IF isEnd THEN <<0, set.area[1] + set.area[3] - one.right>> ELSE <<(IF axis = 1 THEN one.x ELSE one.y) - set.area[axis], 0>>
\* Whether a box's margin box is in what its insets leave (§4.5).
FallFits(set, one, frags) ==
  LET Fits(axis) ==
        LET room == FallInsets(set, one, axis)
            away == IF axis = 1 THEN <<frags[1].away[4], frags[1].away[2]>> ELSE <<frags[1].away[1], frags[1].away[3]>>
        IN room[1] + room[2] <= set.area[axis + 2] /\ away[1] >= room[1] /\ away[2] >= room[2]
  IN IF frags = <<>> THEN TRUE ELSE "away" \notin DOMAIN frags[1] \/ (IF "away" \in DOMAIN frags[1] THEN Fits(1) /\ Fits(2) ELSE FALSE)
\* The first of the options, from one on, that fits, as [option, got], or Absent.
FallFirst(g, holder, one, area, laid, isTop, options, i) ==
  LET option == options[i]
      set == AnchorSettled(option.g, holder, one, area, laid, isTop, option.try # Absent)
      got == AnchorLaid(option.g, holder, set, isTop)
  IN IF i > Len(options) THEN Absent ELSE IF FallFits(set, one, got.frags) THEN [option |-> option, got |-> got] ELSE FallFirst(g, holder, one, area, laid, isTop, options, i + 1)
\* Lays a box out with the option that it takes. Its first fragment tells which, for the styles of the layout that comes after.
FallPlaced(g, holder, one, area, laid, isTop, items) ==
  LET target == LayoutTarget(one.box.node)
      tries == [i \in DOMAIN items |-> FallTry(g, target, items[i], holder.v)] \o <<>>
      found == SelectSeq([i \in DOMAIN items |-> i] \o <<>>, LAMBDA i : tries[i] # Absent)
      base == [index |-> 0, try |-> Absent, g |-> g]
      list == <<base>> \o [k \in DOMAIN found |-> [index |-> found[k], try |-> tries[found[k]], g |-> FallWith(g, target, tries[found[k]])]] \o <<>>
      word == CssComputed(g.s, g.cx, target, N("position-try-order"))
      isCrossed == ModeWay(N("horizontal-tb"), g.mode).isCrossed
      axis == IF word = N("most-inline-size") THEN 1 ELSE IF word = N("most-block-size") THEN 2 ELSE IF (word = N("most-width")) # isCrossed THEN 1 ELSE 2
      Room(option) ==
        LET set == AnchorSettled(option.g, holder, one, area, laid, isTop, option.try # Absent)
            room == FallInsets(set, one, axis)
        IN set.area[axis + 2] - room[1] - room[2]
      rooms == [k \in DOMAIN list |-> [room |-> Room(list[k]), at |-> k]] \o <<>>
      sorted == IF word = N("normal") THEN list ELSE LET order == SortSeq(rooms, LAMBDA a, b : a.room > b.room \/ (a.room = b.room /\ a.at < b.at)) IN [k \in DOMAIN order |-> list[order[k].at]] \o <<>>
      mark == [values |-> [name \in FallNames \cup {N("position-anchor"), N("position")} |-> CssComputed(g.s, g.cx, target, name)], items |-> items, order |-> word, rules |-> [i \in DOMAIN items |-> IF items[i].name = Absent \/ tries[i] = Absent THEN Absent ELSE FallRule(g, target, items[i].name).block]]
      last == IF target \in DOMAIN WebState(g.s).tries THEN WebState(g.s).tries[target] ELSE Absent
      held == IF last = Absent THEN <<>> ELSE IF last.mark # mark THEN <<>> ELSE SelectSeq(list, LAMBDA option : option.index = last.index)
      options == IF held = <<>> THEN sorted ELSE held \o SelectSeq(sorted, LAMBDA option : option.index # held[1].index)
      fit == FallFirst(g, holder, one, area, laid, isTop, options, 1)
      rest == IF held = <<>> THEN base ELSE held[1]
      option == IF fit = Absent THEN rest ELSE fit.option
      got == IF fit = Absent THEN AnchorLaid(rest.g, holder, AnchorSettled(rest.g, holder, one, area, laid, isTop, rest.try # Absent), isTop) ELSE fit.got
  IN [got EXCEPT !.frags = AnchorTold(@, [tried |-> [target |-> target, index |-> option.index, try |-> option.try, mark |-> mark]])]
\* What a layout found of its anchored boxes, as [tries, ties].
FallFound(frags) ==
  LET Add(acc, frag) ==
        [tries |-> (IF "tried" \in DOMAIN frag THEN frag.tried.target :> frag.tried ELSE <<>>) @@ acc.tries, ties |-> (IF "ties" \in DOMAIN frag THEN LayoutTarget(frag.node) :> frag.ties ELSE <<>>) @@ acc.ties]
  IN WebFold(Add, [tries |-> <<>>, ties |-> <<>>], frags)
\* Whether styles come out differently for what a layout found: those of a box with an option, and those that inherit a length from an anchor.
FallIsNews(s, cx, found) ==
  LET Inherits(target) ==
        LET parent == CssParentOf(s, target)
            Takes(name) == LET list == CssCandidates(cx.known[target].matches, {name}) IN IF list = <<>> THEN FALSE ELSE list[1].d.value = N("inherit")
        IN IF parent \notin DOMAIN found.ties THEN FALSE ELSE \E name \in DOMAIN found.ties[parent] : Takes(name)
  IN (\E target \in DOMAIN found.tries : found.tries[target].try # Absent) \/ (found.ties # <<>> /\ \E target \in DOMAIN cx.known : Inherits(target))
\* Records the options that a document's boxes have when resizes are observed (§4.5.1), which stay while they fit.
FallKept(s, got, doc) ==
  LET past == WebState(s).tries
      others == [target \in {one \in DOMAIN past : O(s, one.node).slots.doc # doc /\ WebIsConnected(s, one.node)} |-> past[target]]
      now == IF got.cx = Absent THEN <<>> ELSE [target \in DOMAIN got.cx.tries |-> [mark |-> got.cx.tries[target].mark, index |-> got.cx.tries[target].index]]
  IN IF past = now @@ others THEN s ELSE SetWebState(s, [tries |-> now @@ others])
