\* Scroll anchoring (CSS Scroll Anchoring 1). The agent's moors hold what each scroll container away from its start is anchored to: a node,
\* the edge that it starts at in the content, the scroll position at that time, and what suppresses an adjustment when it changes.
MoorNames == {N("top"), N("right"), N("bottom"), N("left"), N("margin-top"), N("margin-right"), N("margin-bottom"), N("margin-left"), N("padding-top"), N("padding-right"), N("padding-bottom"), N("padding-left"),
              N("width"), N("height"), N("min-width"), N("max-width"), N("min-height"), N("max-height"), N("position"), N("transform")}
MoorAxis(got, node) == IF SnapIsTall(LayoutValues(got, IF node = Null THEN got.root ELSE node)) THEN 1 ELSE 2
MoorIsKnown(got, node) == IF node = Null THEN FALSE ELSE LayoutTarget(node) \in DOMAIN got.cx.known
\* What to add to a place in a layout for one in the content of a container, from the corner of its box.
MoorShift(got, node) == IF node = Null THEN got.scroll ELSE LET box == ViewFrameOf(got, node) IN <<box.scroll[1] - box.x, box.scroll[2] - box.y>>
\* A fragment's rectangle in the content of a container.
MoorRect(got, node, one) ==
  LET turn == IF got.turners = {} THEN Absent ELSE LayoutTurnOf(got, got.frags, one.node, node)
      around == LayoutAround(LayoutCorners(turn, one))
      rect == IF turn = Absent THEN <<one.x, one.y, one.x + one.w, one.y + one.h>> ELSE <<LayoutUnits(around[1]), LayoutUnits(around[2]), LayoutUnits(around[3]), LayoutUnits(around[4])>>
      by == MoorShift(got, node)
  IN <<rect[1] + by[1], rect[2] + by[2], rect[3] + by[1], rect[4] + by[2]>>
\* The boxes that a node is in from itself up to a container, by containing blocks, or Absent for one that doesn't scroll with it.
MoorUps(got, node, stop) ==
  LET position == IF MoorIsKnown(got, node) THEN LayoutValues(got, node)[N("position")] ELSE N("static")
      above == MoorUps(got, IF position = N("absolute") THEN ViewHolder(got.s, got, node) ELSE LayoutUp(got.s, node), stop)
  IN IF node = stop THEN <<>> ELSE IF node = Null THEN Absent ELSE IF position = N("fixed") THEN Absent ELSE IF above = Absent THEN Absent ELSE <<node>> \o above
MoorIsClip(got, node) == IF ~MoorIsKnown(got, node) THEN FALSE ELSE LayoutValues(got, node)[N("overflow-x")] # N("visible") \/ LayoutValues(got, node)[N("overflow-y")] # N("visible") \/ Range(WebSplit(LayoutValues(got, node)[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} # {}
\* The nodes whose scrollable overflow a box counts for.
MoorReached(got, ups) ==
  LET clips == {i \in 2..Len(ups) : MoorIsClip(got, ups[i])}
  IN IF ups = Absent THEN {} ELSE Range(IF clips = {} THEN ups ELSE SubSeq(ups, 1, (CHOOSE i \in clips : \A other \in clips : i <= other) - 1))
MoorIsOff(got, node) == IF ~MoorIsKnown(got, node) THEN FALSE ELSE CssComputed(got.s, got.cx, LayoutTarget(node), N("overflow-anchor")) = N("none")
\* A box that follows an anchor moves with scrolls as a sticky one does.
MoorIsBarred(got, node) == MoorIsOff(got, node) \/ (IF MoorIsKnown(got, node) THEN LET v == LayoutValues(got, node) IN v[N("position")] \in {N("fixed"), N("sticky")} \/ (IF N("-anchored") \in DOMAIN v THEN v[N("-anchored")] ELSE FALSE) ELSE FALSE)
MoorLoose(look, node) == LET found == SelectSeq(look.loose, LAMBDA one : one.holder = node) IN [i \in DOMAIN found |-> found[i].node] \o <<>>
\* The candidate examination algorithm, whose look tells which nodes are in view at all, and which not as a whole.
MoorExamined(look, node) ==
  LET got == look.got
      isInline == MoorIsKnown(got, node) /\ ~ViewHasBox(got, node)
      inner == MoorFirst(look, LayoutKids(got.s, node) \o MoorLoose(look, node), 1)
  IN IF node \notin look.seen \/ MoorIsBarred(got, node) THEN Null ELSE IF ~isInline /\ node \notin look.cut THEN node ELSE IF inner # Null \/ isInline THEN inner ELSE node
MoorFirst(look, nodes, i) == IF i > Len(nodes) THEN Null ELSE LET found == MoorExamined(look, nodes[i]) IN IF found # Null THEN found ELSE MoorFirst(look, nodes, i + 1)
\* The anchor node selection algorithm for a container, or Null for the viewport, at a scroll position.
MoorPicked(got, node, at) ==
  LET s == got.s
      port == ViewPort(got, node)
      corner == IF node = Null THEN <<0, 0>> ELSE LET box == ViewFrameOf(got, node) IN <<box.x, box.y>>
      view == [i \in 1..4 |-> LET axis == IF i % 2 = 1 THEN 1 ELSE 2 IN port[i] - corner[axis] + at[axis]] \o <<>>
      frags == SelectSeq(got.frags, LAMBDA one : one.k \in {"box", "inline", "text"} /\ one.node # Null)
      ups == [one \in {frags[i].node : i \in DOMAIN frags} |-> MoorUps(got, one, node)]
      rects == [i \in DOMAIN frags |-> IF ups[frags[i].node] \in {Absent, <<>>} THEN Absent ELSE MoorRect(got, node, frags[i])]
      Overlaps(rect) == rect[1] < view[3] /\ rect[3] > view[1] /\ rect[2] < view[4] /\ rect[4] > view[2] /\ rect[1] < rect[3] /\ rect[2] < rect[4]
      IsWithin(rect) == rect[1] >= view[1] /\ rect[2] >= view[2] /\ rect[3] <= view[3] /\ rect[4] <= view[4]
      seen == {frags[i].node : i \in {j \in DOMAIN frags : IF rects[j] = Absent THEN FALSE ELSE Overlaps(rects[j])}}
      cut == {frags[i].node : i \in {j \in DOMAIN frags : IF rects[j] = Absent THEN FALSE ELSE ~IsWithin(rects[j])}}
      IsLoose(one) == IF one.k # "box" \/ ~MoorIsKnown(got, one.node) THEN FALSE ELSE LayoutValues(got, one.node)[N("position")] = N("absolute")
      boxes == SelectSeq(frags, IsLoose)
      loose == [i \in DOMAIN boxes |-> [node |-> boxes[i].node, holder |-> ViewHolder(s, got, boxes[i].node)]]
      look == [got |-> got, seen |-> UNION {MoorReached(got, ups[one]) : one \in seen}, cut |-> UNION {MoorReached(got, ups[one]) : one \in cut}, loose |-> SelectSeq(loose, LAMBDA one : one.holder # LayoutUp(s, one.node))]
      focused == WebFocusedOf(s, got.doc)
      isEdited == IF focused = Null THEN FALSE ELSE WebIsEditingHost(s, focused) \/ (EditIsText(s, focused) /\ WebIsMutable(s, focused))
      priors == IF ~isEdited THEN <<>> ELSE SelectSeq(LayoutUps(s, focused), LAMBDA one : ViewHasBox(got, one))
      path == IF priors = <<>> THEN Absent ELSE MoorUps(got, priors[1], node)
      isPrior == IF path \in {Absent, <<>>} THEN FALSE ELSE priors[1] \in look.seen /\ \A i \in DOMAIN path : ~MoorIsBarred(got, path[i])
  IN IF MoorIsOff(got, IF node = Null THEN got.root ELSE node) THEN Null ELSE IF isPrior THEN MoorExamined(look, priors[1])
     ELSE MoorFirst(look, (IF node = Null THEN <<got.root>> ELSE LayoutKids(s, node)) \o MoorLoose(look, node), 1)
\* How far a node's start is from its container's along the block axis, or Absent without a box.
MoorEdge(got, node, anchor) ==
  LET own == SelectSeq(got.frags, LAMBDA one : one.node = anchor /\ one.k \in {"box", "text"})
      axis == MoorAxis(got, node)
      isBack == SnapIsBack(LayoutValues(got, IF node = Null THEN got.root ELSE node), axis)
      Side(one) == LET rect == MoorRect(got, node, one) IN IF ~isBack THEN rect[axis] ELSE rect[axis + 2] - (IF node = Null THEN got.view[axis] ELSE ViewFrameOf(got, node).w)
  IN IF own = <<>> THEN Absent ELSE WebFold(LAMBDA acc, one : IF isBack THEN LayoutMax(acc, Side(one)) ELSE LayoutMin(acc, Side(one)), Side(own[1]), own)
\* What suppresses an adjustment when it changes: the sizes and places of what the anchor is in, and which elements are out of the flow.
MoorFacts(got, node, anchor) ==
  LET ups == LayoutUps(got.s, anchor)
      until == {i \in DOMAIN ups : ups[i] = node}
      path == IF until = {} THEN ups ELSE SubSeq(ups, 1, CHOOSE i \in until : TRUE)
      inner == {target.node : target \in {one \in DOMAIN got.cx.known : one.pseudo = <<>> /\ (node = Null \/ node \in Range(LayoutUps(got.s, one.node)))}}
      IsOut(one) == LayoutValues(got, one)[N("position")] \in {N("absolute"), N("fixed")}
  IN [path |-> [i \in DOMAIN path |-> [node |-> path[i], values |-> [name \in MoorNames |-> LayoutValues(got, path[i])[name]]]] \o <<>>, away |-> {one \in inner : IsOut(one)}, here |-> {one \in inner : ~IsOut(one)}]
MoorMade(got, node, anchor, at) == [doc |-> got.doc, node |-> anchor, axis |-> MoorAxis(got, node), edge |-> MoorEdge(got, node, anchor), at |-> at] @@ MoorFacts(got, node, anchor)
MoorSet(s, target, moor) ==
  LET moors == WebState(s).moors
      others == [one \in DOMAIN moors \ {target} |-> moors[one]]
  IN IF moor = Absent THEN IF target \in DOMAIN moors THEN SetWebState(s, [moors |-> others]) ELSE s ELSE SetWebState(s, [moors |-> (target :> moor) @@ others])
\* A scroll of a target moves what other containers are anchored to in it, which isn't a change of their layouts.
MoorSlid(s, got, target, by) ==
  LET moors == WebState(s).moors
      Axis(one) == moors[one].axis
      Path(one) == MoorUps(got, moors[one].node, IF one = got.doc THEN Null ELSE one)
      inner == IF target = got.doc THEN {} ELSE {one \in DOMAIN moors : IF one = target \/ moors[one].doc # got.doc \/ moors[one].node = target THEN FALSE ELSE IF Path(one) = Absent THEN FALSE ELSE target \in Range(Path(one))}
  IN IF inner = {} THEN s ELSE SetWebState(s, [moors |-> [one \in DOMAIN moors |-> IF one \in inner THEN [moors[one] EXCEPT !.edge = @ - by[Axis(one)]] ELSE moors[one]]])
\* Anchors a container anew where a scroll puts it.
MoorAt(s, given, target, at) ==
  LET got == given @@ [root |-> WebDocumentElement(s, given.doc)]
      node == IF target = got.doc THEN Null ELSE target
      anchor == MoorPicked(got, node, at)
      was == IF node = Null THEN got.scroll ELSE ViewFrameOf(got, node).scroll
      slid == MoorSlid(s, got, target, <<at[1] - was[1], at[2] - was[2]>>)
  IN IF at[MoorAxis(got, node)] = 0 THEN MoorSet(slid, target, Absent) ELSE MoorSet(slid, target, IF anchor = Null THEN Absent ELSE MoorMade(got, node, anchor, at))
MoorIsScroller(got, node) == node = Null \/ (IF node = Null THEN TRUE ELSE ViewHasBox(got, node) /\ ViewIsScroller(got, node))
\* Moves each container of a layout by as much as its anchor moved since the one before, as [s, isMoved].
MoorSettle(laid, doc) ==
  LET got == laid @@ [doc |-> doc, own |-> <<>>, root |-> WebDocumentElement(laid.s, doc)]
      moors == WebState(laid.s).moors
      mine == {target \in DOMAIN moors : moors[target].doc = doc}
      Step(acc, target) ==
        LET moor == moors[target]
            node == IF target = doc THEN Null ELSE target
            slots == O(laid.s, target).slots
            was == IF "scroll" \in DOMAIN slots THEN slots.scroll ELSE <<0, 0>>
            edge == MoorEdge(got, node, moor.node)
            isValid == MoorIsScroller(got, node) /\ was = moor.at /\ WebIsConnected(laid.s, LayoutElement(moor.node))
            axis == MoorAxis(got, node)
            by == edge - moor.edge
            facts == MoorFacts(got, node, moor.node)
            isOff == \E i \in DOMAIN facts.path : IF facts.path[i].node = target THEN MoorIsOff(got, target) ELSE MoorIsBarred(got, facts.path[i].node)
            isHeld == facts.path # moor.path \/ facts.away \cap moor.here # {} \/ facts.here \cap moor.away # {}
            isSnapped == "glide" \in DOMAIN slots \/ (IF "snaps" \in DOMAIN slots THEN slots.snaps # <<<<>>, <<>>>> ELSE FALSE)
            range == IF node = Null THEN got.range ELSE ViewFrameOf(got, node).range
            to == LayoutWithin([was EXCEPT ![axis] = @ + by], range)
            kept == MoorSet(acc.s, target, [moor EXCEPT !.edge = edge, !.at = to])
            put == ViewTell(SetSlots(kept, target, [scroll |-> to]), doc, target, [isEnd |-> TRUE, isMoved |-> TRUE, isChanging |-> FALSE, isChanged |-> FALSE, from |-> was])
        IN IF ~isValid THEN [acc EXCEPT !.s = MoorSet(@, target, Absent)] ELSE IF edge = Absent \/ isOff THEN [acc EXCEPT !.s = MoorSet(@, target, Absent)]
           ELSE IF by = 0 \/ isSnapped THEN acc ELSE IF isHeld THEN [acc EXCEPT !.s = MoorSet(@, target, Absent)]
           ELSE IF to = was THEN acc ELSE [s |-> put, isMoved |-> TRUE]
  IN IF mine = {} \/ laid.cx = Absent THEN [s |-> laid.s, isMoved |-> FALSE] ELSE WebFold(Step, [s |-> laid.s, isMoved |-> FALSE], SetToSeqFrom(mine, <<>>))
\* Notes the anchors that a finished layout leaves.
MoorNote(laid, doc) ==
  LET got == laid @@ [doc |-> doc, own |-> <<>>, root |-> WebDocumentElement(laid.s, doc)]
      IsAway(one) == IF one.k # "box" \/ one.node = Null THEN FALSE ELSE one.scroll # <<0, 0>> /\ one.node.type # "pseudo" /\ one.node \notin got.spread
      boxes == SelectSeq(laid.frags, IsAway)
      nodes == {boxes[i].node : i \in DOMAIN boxes} \cup (IF laid.scroll = <<0, 0>> THEN {} ELSE {Null})
      moors == WebState(laid.s).moors
      Of(node) ==
        LET target == IF node = Null THEN doc ELSE node
            at == IF node = Null THEN laid.scroll ELSE ViewFrameOf(got, node).scroll
            old == IF target \notin DOMAIN moors THEN Absent ELSE IF moors[target].at = at THEN moors[target].node ELSE Absent
            anchor == IF old = Absent THEN MoorPicked(got, node, at) ELSE old
        IN IF at[MoorAxis(got, node)] = 0 \/ anchor = Null THEN Absent ELSE MoorMade(got, node, anchor, at)
      found == [target \in {IF node = Null THEN doc ELSE node : node \in nodes} |-> Of(IF target = doc THEN Null ELSE target)]
      next == [target \in {one \in DOMAIN found : found[one] # Absent} |-> found[target]] @@ [target \in {one \in DOMAIN moors : moors[one].doc # doc /\ WebIsActive(laid.s, moors[one].doc)} |-> moors[target]]
  IN IF laid.cx = Absent \/ ~WebIsActive(laid.s, doc) \/ next = moors THEN laid.s ELSE SnapWatch(SetWebState(laid.s, [moors |-> next]), doc)
