\* Boxes that position-visibility hides with all that they hold (CSS Anchor Positioning 1 §4.7).
\* What a box's fragment tells of the conditions that it's shown on, as [words, anchor, holder, isMissing, isOver].
ShroudTold(g, holder, set, isTop, frags) ==
  LET node == set.one.box.node
      word == CssComputed(g.s, g.cx, LayoutTarget(node), N("position-visibility"))
      own == LayoutValues(g, node)
      IsAsking(name) == ShroudAsks(CssTokensOf(own[name]))
      asks == set.isPlaced \/ (\E name \in AnchorNamed \cup {N("align-self"), N("justify-self")} : AnchorIsNamed(own[name]) /\ IsAsking(name)) \/ CssComputed(g.s, g.cx, LayoutTarget(node), N("position-area")) # N("none")
  IN IF word = N("always") THEN <<>> ELSE [shroud |-> [words |-> Range(WebSplit(word, 1, 1, <<>>)), anchor |-> set.anchor, holder |-> IF isTop THEN Null ELSE holder.node, isMissing |-> set.anchor = Null /\ asks, isOver |-> ~FallFits(set, set.one, frags)]]
\* Whether tokens ask for the default anchor: a function without a name, or anchor-center.
ShroudAsks(ts) ==
  \E i \in DOMAIN ts :
    IF ts[i].t = "ident" THEN WebLower(ts[i].v) = N("anchor-center") ELSE IF ts[i].t \notin {"function", "block"} THEN FALSE
    ELSE (ts[i].t = "function" /\ (IF ts[i].t = "function" THEN WebLower(ts[i].v) \in CssAnchorCalls /\ AnchorRead(ts[i].args).name = Absent ELSE FALSE)) \/ ShroudAsks(ts[i].args)
\* Whether what holds an anchor inside of a box, or of the page for Null, clips all of it. Those with an area need some of it to be left.
ShroudClips(got, anchor, holder) ==
  LET own == SelectSeq(got.frags, LAMBDA frag : frag.node = anchor /\ frag.k \in {"box", "inline"})
      box == ViewBounds(ViewBoxes(got, own))
      seen == ViewMasked(got, ViewClipped(got, [rect |-> box, isIn |-> TRUE], own[1].clip, holder, Absent), anchor, holder)
  IN IF own = <<>> THEN FALSE ELSE ~seen.isIn \/ (ViewIsThin(seen.rect) /\ ~ViewIsThin(box))
\* The boxes that are hidden, which grow by those whose anchors are in one that is.
ShroudFound(got, list, gone) ==
  LET next == {list[i].node : i \in {k \in DOMAIN list : list[k].isGone \/ (list[k].anchor # Null /\ (IF list[k].anchor = Null THEN FALSE ELSE LayoutIsWithin(got.s, list[k].anchor, gone)))}}
  IN IF next = gone THEN gone ELSE ShroudFound(got, list, next)
\* Styles that a layout hides are not those of the next one.
Shrouded(got) ==
  LET told == SelectSeq(got.frags, LAMBDA frag : "shroud" \in DOMAIN frag)
      IsGone(frag) ==
        LET one == frag.shroud
            isHidden == LayoutValues(got, one.anchor)[N("visibility")] # N("visible")
        IN (N("no-overflow") \in one.words /\ one.isOver) \/ (N("anchor-valid") \in one.words /\ one.isMissing)
           \/ (N("anchor-visible") \in one.words /\ one.anchor # Null /\ (IF one.anchor = Null THEN FALSE ELSE isHidden \/ ShroudClips(got, one.anchor, one.holder)))
      list == [i \in DOMAIN told |-> [node |-> told[i].node, isGone |-> IsGone(told[i]), anchor |-> IF N("anchor-visible") \in told[i].shroud.words THEN told[i].shroud.anchor ELSE Null]] \o <<>>
      gone == ShroudFound(got, list, {})
      Dimmed(target, style) == IF ~LayoutIsWithin(got.s, AnchorNode(target), gone) THEN style ELSE [style EXCEPT !.used[N("visibility")] = N("hidden"), !.values[N("visibility")] = N("hidden"), !.way = "never"]
  IN IF told = <<>> THEN got ELSE IF gone = {} THEN got ELSE [got EXCEPT !.cx.known = [target \in DOMAIN @ |-> Dimmed(target, @[target])]]
