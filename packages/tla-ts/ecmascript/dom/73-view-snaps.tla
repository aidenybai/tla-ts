
\* Scroll snapping (CSS Scroll Snap 1 and 2). A scroll container, or a document for its viewport, has the slots snaps, the areas that it's aligned with
\* along x and y, and snapped and snapping, the targets of its last scrollsnapchange and scrollsnapchanging events as <<x, y>>.
\* A port of a container is [node, target, v, isOn, isPair, isForced, room, range, now, areas], with one value for each axis in isOn, room and now. Its areas are
\* [node, at, low, high, from, to, isStop], where at is the position that aligns the area on an axis or Absent, low to high are those at which
\* it covers a smaller port, and from to to is where the area is in what scrolls.
SnapIsTall(v) == v[N("writing-mode")] # N("horizontal-tb")
\* Whether an axis starts at the right or the bottom.
SnapIsBack(v, i) ==
  LET mode == v[N("writing-mode")]
      isRight == v[N("direction")] = N("rtl")
  IN IF ~SnapIsTall(v) THEN i = 1 /\ isRight ELSE IF i = 1 THEN mode \in {N("vertical-rl"), N("sideways-rl")} ELSE isRight # (mode = N("sideways-lr"))
SnapWords(v, name) == WebSplit(v[name], 1, 1, <<>>)
SnapIsMarked(got, one) ==
  IF one.k \notin {"box", "inline"} \/ one.node = Null THEN FALSE
  ELSE IF LayoutTarget(one.node) \notin DOMAIN got.cx.known THEN FALSE
  ELSE LET v == LayoutValues(got, one.node) IN v[N("scroll-snap-align")] # N("none") \/ v[N("scroll-initial-target")] # N("none")
\* The nearest scroll container that a node's boxes are in and that scrolls along an axis: a node, Null for the viewport, or Absent.
SnapHolder(got, node, i) ==
  LET holder == ViewHolder(got.s, got, node) IN
  IF ViewIsPinned(got.s, got, node) THEN Absent ELSE IF holder = Null THEN Null
  ELSE IF ViewIsScroller(got, holder) /\ LayoutScrollsOn(LayoutValues(got, holder), i) THEN holder ELSE SnapHolder(got, holder, i)
SnapWithin(n, low, high) == LayoutMax(low, LayoutMin(n, high))
\* The rectangle of a node in the coordinates of a container's box, with its scroll margin.
SnapRect(got, node, holder) ==
  LET own == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
      around == ViewBounds([i \in DOMAIN own |-> LayoutBounds(LayoutTurnOf(got, got.frags, node, holder), LayoutCorners(Absent, own[i]))] \o <<>>)
      margins == ViewInsets(LayoutValues(got, node), N("scroll-margin-"), 0, 0)
  IN <<LayoutUnits(around[1]) - margins[4], LayoutUnits(around[2]) - margins[1], LayoutUnits(around[3]) + margins[2], LayoutUnits(around[4]) + margins[3]>>
SnapPort(got, node) == SnapPortOf(got, node, FALSE)
\* The nearest scroll container of a node, or Null for the viewport.
SnapNear(got, node) ==
  LET holder == ViewHolder(got.s, got, node) IN IF ViewIsPinned(got.s, got, node) \/ holder = Null THEN Null ELSE IF ViewIsScroller(got, holder) THEN holder ELSE SnapNear(got, holder)
\* Where isAll holds, the areas count although the container doesn't snap, as they do for what comes into view (CSSOM View §6.1).
SnapPortOf(got, node, isAll) ==
  LET v == LayoutValues(got, IF node = Null THEN WebDocumentElement(got.s, got.doc) ELSE node)
      words == SnapWords(v, N("scroll-snap-type"))
      isTall == SnapIsTall(v)
      own == IF node = Null THEN got ELSE ViewFrameOf(got, node)
      port == ViewPort(got, node)
      Scrolls(i) == IF node = Null THEN TRUE ELSE LayoutScrollsOn(v, i)
      isBoth == words[1] \in {N("both"), N("pair")}
      isOn == <<(isBoth \/ words[1] = N("x") \/ words[1] = (IF isTall THEN N("block") ELSE N("inline"))) /\ Scrolls(1), (isBoth \/ words[1] = N("y") \/ words[1] = (IF isTall THEN N("inline") ELSE N("block"))) /\ Scrolls(2)>>
      room == <<port[3] - port[1], port[4] - port[2]>>
      Area(area) ==
        LET style == LayoutValues(got, area)
            align == SnapWords(style, N("scroll-snap-align"))
            near == SnapNear(got, area)
            isAcross == SnapIsTall(LayoutValues(got, IF near = Null THEN WebDocumentElement(got.s, got.doc) ELSE near))
            rect == SnapRect(got, area, node)
            Mode(i) == IF (i = 1) = isAcross THEN align[1] ELSE align[Len(align)]
            From(i) == rect[i] - port[i] + own.scroll[i]
            To(i) == rect[i + 2] - port[i] + own.scroll[i]
            isWide == [i \in 1..2 |-> To(i) - From(i) > room[i]]
            At(i) ==
              LET isEnd == (Mode(i) = N("end")) # SnapIsBack(IF isWide[i] THEN style ELSE v, i) IN
              IF Mode(i) = N("none") \/ ~(isOn[i] \/ (isAll /\ Scrolls(i))) THEN Absent ELSE IF SnapHolder(got, area, i) # node THEN Absent
              ELSE SnapWithin(IF Mode(i) = N("center") THEN From(i) + (To(i) - From(i) - room[i]) \div 2 ELSE IF isEnd THEN To(i) - room[i] ELSE From(i), own.range[i], own.range[i + 2])
            Edge(i, n) == SnapWithin(n, own.range[i], own.range[i + 2])
            at == <<At(1), At(2)>>
        IN [node |-> area, at |-> IF words[1] = N("pair") /\ Absent \in {at[1], at[2]} THEN <<Absent, Absent>> ELSE at, isWide |-> isWide, low |-> <<Edge(1, From(1)), Edge(2, From(2))>>, high |-> <<Edge(1, To(1) - room[1]), Edge(2, To(2) - room[2])>>,
            from |-> <<From(1), From(2)>>, to |-> <<To(1), To(2)>>, isStop |-> style[N("scroll-snap-stop")] = N("always")]
      marked == WebUnique([i \in DOMAIN got.marks |-> got.marks[i].node] \o <<>>, 1, <<>>)
      areas == IF isOn = <<FALSE, FALSE>> /\ ~isAll THEN <<>> ELSE [i \in DOMAIN marked |-> Area(marked[i])] \o <<>>
  IN [node |-> node, target |-> IF node = Null THEN got.doc ELSE node, v |-> v, isOn |-> isOn, isPair |-> words[1] = N("pair"), isForced |-> words[Len(words)] = N("mandatory"), isPaged |-> FALSE, room |-> room, range |-> own.range, now |-> own.scroll,
      areas |-> SelectSeq(areas, LAMBDA one : one.at # <<Absent, Absent>>)]
SnapMarks(got) == IF got.cx = Absent THEN <<>> ELSE SelectSeq(got.frags, LAMBDA one : SnapIsMarked(got, one))
\* Whether part of an area is in the port on an axis at a position. An area without a size counts at the port's edges too.
SnapIsSeen(c, area, i, at) ==
  LET size == area.to[i] - area.from[i] IN IF size = 0 THEN area.from[i] >= at /\ area.from[i] <= at + c.room[i] ELSE area.from[i] < at + c.room[i] /\ area.to[i] > at
SnapFar(one, other) == IF one < other THEN other - one ELSE one - other
SnapIsWithin(area, other, i) == other.from[i] <= area.from[i] /\ area.to[i] <= other.to[i]
\* The positions that areas give to an axis for a scroll to some position, as [at, area, isExact].
SnapChoices(c, i, to) ==
  LET own == SelectSeq(c.areas, LAMBDA area : area.at[i] # Absent)
      \* A larger area can be anywhere within its port where the positions around are further apart than the port is large (§5.2.2).
      IsFree(area, at) ==
        LET before == SelectSeq(own, LAMBDA one : one.at[i] <= at)
            after == SelectSeq(own, LAMBDA one : one.at[i] >= at)
            last == WebFold(LAMBDA acc, one : LayoutMax(acc, one.at[i]), -(2 ^ 29), before)
            next == WebFold(LAMBDA acc, one : LayoutMin(acc, one.at[i]), 2 ^ 29, after)
        IN next - last > c.room[i]
      \* It stops where an area that isn't around it comes in, as in the section's figure.
      Of(area) ==
        LET at == SnapWithin(to, area.low[i], area.high[i])
            exact == [at |-> area.at[i], area |-> area, isExact |-> TRUE]
            others == SelectSeq(own, LAMBDA one : ~SnapIsWithin(area, one, i))
            low == WebFold(LAMBDA acc, one : IF one.at[i] <= at THEN LayoutMax(acc, one.to[i]) ELSE acc, area.low[i], others)
            high == WebFold(LAMBDA acc, one : IF one.at[i] > at THEN LayoutMin(acc, one.from[i] - c.room[i]) ELSE acc, area.high[i], others)
        IN IF ~area.isWide[i] THEN <<exact>> ELSE IF low > area.high[i] \/ ~IsFree(area, at) THEN <<exact>> ELSE <<exact, [at |-> LayoutMax(low, LayoutMin(at, high)), area |-> area, isExact |-> FALSE]>>
  IN ConcatMap(own, Of)
\* The choice nearest to a position, the earlier of two as near, or Absent.
SnapNearest(choices, to) ==
  LET Nearer(acc, one) == IF acc = Absent THEN one ELSE LET far == SnapFar(one.at, to)
                                                           best == SnapFar(acc.at, to)
                                                       IN IF far < best \/ (far = best /\ one.at < acc.at) THEN one ELSE acc
  IN WebFold(Nearer, Absent, choices)
\* What an axis can snap to for a scroll to some position, in the direction of way, of the choices that fit.
SnapPool(c, i, to, from, way, Fits(_)) ==
  LET all == SelectSeq(SnapChoices(c, i, to), Fits)
      good == SelectSeq(all, LAMBDA one : c.isForced \/ 3 * SnapFar(one.at, to) <= c.room[i])
      ahead == SelectSeq(good, LAMBDA one : IF way > 0 THEN one.at > from ELSE one.at < from)
      \* A scroll by a page prefers positions within one page (§6.2).
      near == IF c.isPaged THEN SelectSeq(ahead, LAMBDA one : SnapFar(one.at, from) <= c.room[i]) ELSE <<>>
      found == SnapNearest(ahead, to)
      stops == SelectSeq(all, LAMBDA one : one.isExact /\ one.area.isStop /\ (IF way > 0 THEN one.at > from /\ one.at < (IF found = Absent THEN to ELSE found.at) ELSE one.at < from /\ one.at > (IF found = Absent THEN to ELSE found.at)))
  IN IF ~c.isOn[i] THEN <<>> ELSE IF way = 0 THEN good ELSE IF stops # <<>> THEN <<SnapNearest(stops, from)>> ELSE IF ahead = <<>> THEN good ELSE IF near # <<>> THEN near ELSE ahead
\* What an axis snaps to with the port at across on the other axis, where area stays seen.
SnapPick(c, i, to, across, area) == SnapNearest(SnapPool(c, i, to, to, 0, LAMBDA one : SnapIsSeen(c, one.area, 3 - i, across) /\ SnapIsSeen(c, area, i, one.at)), to)
\* Where a scroll to a position ends: its nearest valid snap position (§6.2), in its direction for a relative one, whose way isn't <<0, 0>>.
SnapAim(c, given, way) ==
  LET to == LayoutWithin(given, c.range)
      isBoth == c.isOn = <<TRUE, TRUE>>
      Pool(i) == SnapPool(c, i, to[i], c.now[i], way[i], LAMBDA one : isBoth \/ SnapIsSeen(c, one.area, 3 - i, to[3 - i]))
      across == Pool(1)
      down == Pool(2)
      x == SnapNearest(across, to[1])
      y == SnapNearest(down, to[2])
      Fits(one, two) == SnapIsSeen(c, one.area, 2, two.at) /\ SnapIsSeen(c, two.area, 1, one.at)
      Square(n) == NumMul(NumFromInt(n), NumFromInt(n))
      Far(at) == NumAdd(Square(at[1] - to[1]), Square(at[2] - to[2]))
      \* Each position on one axis goes with the nearest one that keeps both areas in view.
      Join(acc, one) ==
        LET two == SnapNearest(SelectSeq(down, LAMBDA other : Fits(one, other)), to[2])
            at == <<one.at, two.at>>
        IN IF two = Absent THEN acc ELSE IF acc = Absent THEN [at |-> at, far |-> Far(at)] ELSE IF NumLess(Far(at), acc.far) THEN [at |-> at, far |-> Far(at)] ELSE acc
      joined == IF x = Absent \/ y = Absent THEN Absent ELSE IF Fits(x, y) THEN [at |-> <<x.at, y.at>>] ELSE WebFold(Join, Absent, across)
      Alone(pool, i) == SnapNearest(SelectSeq(pool, LAMBDA one : SnapIsSeen(c, one.area, 3 - i, to[3 - i])), to[i])
      left == Alone(across, 1)
      top == Alone(down, 2)
      isLeft == IF left = Absent THEN FALSE ELSE IF top = Absent THEN TRUE ELSE SnapFar(left.at, to[1]) <= SnapFar(top.at, to[2])
      Side(area, i) == SnapNearest(SnapChoices([c EXCEPT !.areas = <<area>>], i, to[i]), to[i]).at
      \* Of areas in a diagonal direction, the one that is most in line with it.
      isSlanted == way[1] # 0 /\ way[2] # 0
      Pairs(acc, area) ==
        LET at == <<Side(area, 1), Side(area, 2)>>
            by == <<at[1] - c.now[1], at[2] - c.now[2]>>
            onto == NumAdd(NumMul(NumFromInt(by[1]), NumFromInt(way[1])), NumMul(NumFromInt(by[2]), NumFromInt(way[2])))
            far == IF isSlanted THEN NumNeg(NumDiv(NumMul(onto, onto), NumAdd(Square(by[1]), Square(by[2])))) ELSE Far(at)
            isNear == c.isForced \/ (3 * SnapFar(at[1], to[1]) <= c.room[1] /\ 3 * SnapFar(at[2], to[2]) <= c.room[2])
            isAhead == IF isSlanted THEN NumLess(PosZero, onto) ELSE \A i \in 1..2 : way[i] = 0 \/ (way[i] > 0 /\ at[i] > c.now[i]) \/ (way[i] < 0 /\ at[i] < c.now[i])
        IN IF ~isNear \/ ~isAhead THEN acc ELSE IF acc = Absent THEN [at |-> at, far |-> far] ELSE IF NumLess(far, acc.far) THEN [at |-> at, far |-> far] ELSE acc
      paired == WebFold(Pairs, Absent, c.areas)
      again == IF way = <<0, 0>> THEN to ELSE SnapAim(c, given, <<0, 0>>)
  IN IF c.areas = <<>> THEN to ELSE IF c.isPair THEN IF paired = Absent THEN again ELSE paired.at
     ELSE IF ~isBoth THEN <<IF x = Absent THEN to[1] ELSE x.at, IF y = Absent THEN to[2] ELSE y.at>>
     ELSE IF joined # Absent THEN joined.at ELSE IF left = Absent /\ top = Absent THEN again ELSE IF isLeft THEN <<left.at, to[2]>> ELSE <<to[1], top.at>>
\* The areas that a container is aligned with on each axis at a position.
SnapAligned(c, at) ==
  LET Is(one, i) == one.at = at[i] /\ SnapIsSeen(c, one.area, 1, at[1]) /\ SnapIsSeen(c, one.area, 2, at[2])
      Of(i) == LET own == SelectSeq(SnapChoices(c, i, at[i]), LAMBDA one : Is(one, i)) IN WebUnique([k \in DOMAIN own |-> own[k].area.node] \o <<>>, 1, <<>>)
  IN <<Of(1), Of(2)>>
\* Whether a box comes before another one in the flat tree.
SnapIsBefore(s, one, other) ==
  LET ups == Reverse(LayoutUps(s, one))
      others == Reverse(LayoutUps(s, other))
      least == IntegerMin(Len(ups), Len(others))
      apart == {i \in 1..least : ups[i] # others[i]}
      at == CHOOSE i \in apart : \A k \in apart : i <= k
      kids == LayoutKids(s, LayoutElement(ups[at - 1]))
      Rank(node) == IF node.type # "pseudo" THEN WebFirstOf(kids, {node}, 1) ELSE IF node.name = N("::after") THEN Len(kids) + 2 ELSE IF node.name = DetailsContent THEN Len(kids) + 1 ELSE 0
  IN IF apart = {} THEN Len(ups) < Len(others) ELSE IF at = 1 THEN FALSE ELSE Rank(ups[at]) < Rank(others[at])
\* The box that a container is snapped to on each axis, of those that it's aligned with (§6.2.1), as <<x, y>> with Null for none.
SnapTargets(s, doc, lists) ==
  LET focused == WebFocusedOf(s, doc)
      pointed == IF WebIsActive(s, doc) THEN WebTarget(s, doc) ELSE Null
      Holds(node, inner) == inner # Null /\ node \in Range(LayoutUps(s, inner))
      Narrow(list) ==
        LET held == SelectSeq(list, LAMBDA node : Holds(node, focused))
            aimed == SelectSeq(list, LAMBDA node : Holds(node, pointed))
            kept == IF held # <<>> THEN held ELSE IF aimed # <<>> THEN aimed ELSE list
        IN SelectSeq(kept, LAMBDA node : \A i \in DOMAIN kept : kept[i] = node \/ node \notin Range(LayoutUps(s, kept[i])))
      narrow == <<Narrow(lists[1]), Narrow(lists[2])>>
      common == SelectSeq(narrow[1], LAMBDA node : node \in Range(narrow[2]))
      First(list) == WebFold(LAMBDA acc, node : IF SnapIsBefore(s, node, acc) THEN node ELSE acc, list[1], list)
      Pick(list) == IF common # <<>> THEN First(common) ELSE IF list = <<>> THEN Null ELSE First(list)
  IN <<Pick(narrow[1]), Pick(narrow[2])>>
\* Where a container goes after its layout changed: it follows what it was snapped to (§4.1.3).
SnapAgain(s, doc, c, lists) ==
  LET Own(node) == LET found == SelectSeq(c.areas, LAMBDA area : area.node = node) IN IF found = <<>> THEN Absent ELSE found[1]
      Kept(i) == IF ~c.isOn[i] THEN <<>> ELSE SelectSeq(lists[i], LAMBDA node : LET own == Own(node) IN IF own = Absent THEN FALSE ELSE own.at[i] # Absent)
      kept == <<Kept(1), Kept(2)>>
      targets == SnapTargets(s, doc, kept)
      one == Own(targets[1])
      two == Own(targets[2])
      \* A port that a larger area covers stays there, or goes to the nearest position in it.
      To(area, i) ==
        LET isCovered == area.low[i] <= c.now[i] /\ c.now[i] <= area.high[i] IN
        IF area.isWide[i] THEN SnapNearest(SelectSeq(SnapChoices(c, i, c.now[i]), LAMBDA choice : choice.area.node = area.node \/ (isCovered /\ SnapIsWithin(choice.area, area, i))), c.now[i]).at ELSE area.at[i]
      x == To(one, 1)
      y == To(two, 2)
      isMutual == SnapIsSeen(c, one, 2, y) /\ SnapIsSeen(c, two, 1, x)
      focused == WebFocusedOf(s, doc)
      pointed == WebTarget(s, doc)
      Holds(node, inner) == inner # Null /\ node \in Range(LayoutUps(s, inner))
      isX == IF Holds(targets[1], focused) # Holds(targets[2], focused) THEN Holds(targets[1], focused) ELSE IF Holds(targets[1], pointed) # Holds(targets[2], pointed) THEN Holds(targets[1], pointed) ELSE SnapIsTall(c.v)
      Other(i, across, area) == LET found == SnapPick(c, i, c.now[i], across, area) IN IF found = Absent THEN c.now[i] ELSE found.at
  IN IF one = Absent /\ two = Absent THEN [at |-> SnapAim(c, c.now, <<0, 0>>), isSame |-> FALSE]
     ELSE IF one # Absent /\ two # Absent THEN [at |-> IF isMutual THEN <<x, y>> ELSE IF isX THEN <<x, Other(2, x, one)>> ELSE <<Other(1, y, two), y>>, isSame |-> TRUE]
     ELSE IF two = Absent THEN [at |-> <<x, Other(2, x, one)>>, isSame |-> TRUE] ELSE [at |-> <<Other(1, y, two), y>>, isSame |-> TRUE]
\* Notes what a container is aligned with at a position, where a scroll goes to or ends, as [s, isChanging, isChanged].
\* After a layout it still follows what it held, not what came to lie at the same position.
SnapNoted(s, got, c, at, held, isEnd) ==
  LET target == c.target
      aligned == SnapAligned(c, at)
      Kept(i) == LET kept == SelectSeq(aligned[i], LAMBDA node : node \in Range(held[i])) IN IF kept = <<>> THEN aligned[i] ELSE kept
      lists == <<Kept(1), Kept(2)>>
      targets == SnapTargets(s, got.doc, lists)
      none == <<Null, Null>>
      isChanging == targets # WebSlotOr(s, target, "snapping", none)
      isChanged == isEnd /\ targets # WebSlotOr(s, target, "snapped", none)
      isKnown == "snaps" \in DOMAIN O(s, target).slots
      fields == [snaps |-> lists, snapping |-> targets] @@ (IF isEnd THEN [snapped |-> targets] ELSE <<>>)
  IN IF c.isOn = <<FALSE, FALSE>> /\ ~isKnown THEN [s |-> s, isChanging |-> FALSE, isChanged |-> FALSE]
     ELSE IF isKnown /\ ~isChanging /\ ~isChanged /\ WebSlotOr(s, target, "snaps", none) = lists THEN [s |-> s, isChanging |-> FALSE, isChanged |-> FALSE]
     ELSE [s |-> SetSlots(s, target, fields), isChanging |-> isChanging, isChanged |-> isChanged]
SnapEventFields(s, doc, target, slot) ==
  LET targets == WebSlotOr(s, target, slot, <<Null, Null>>)
      v == LayoutFor(s, doc)
      root == IF target = doc THEN WebDocumentElement(s, doc) ELSE target
      isTall == IF v.cx = Absent THEN FALSE ELSE IF LayoutTarget(root) \notin DOMAIN v.cx.known THEN FALSE ELSE SnapIsTall(LayoutValues(v, root))
      Shown(node) == IF node = Null THEN Null ELSE WebRetarget(s, LayoutElement(node), target)
  IN [snapTargetBlock |-> Shown(targets[IF isTall THEN 1 ELSE 2]), snapTargetInline |-> Shown(targets[IF isTall THEN 2 ELSE 1]), bubbles |-> Bool(target = doc)]
\* Where a container starts to scroll from: at the first node that asks for it (CSS Scroll Snap 2 §3.1.1), until something else scrolls it.
SnapStart(got, c) ==
  LET Is(one) ==
        LET v == LayoutValues(got, one.node) IN
        IF v[N("scroll-initial-target")] = N("none") THEN FALSE ELSE LET x == SnapHolder(got, one.node, 1)
                                                                         y == SnapHolder(got, one.node, 2)
                                                                     IN x = c.node \/ y = c.node
      firsts == SelectSeq(got.marks, Is)
      own == SelectSeq(SnapPortOf(got, c.node, TRUE).areas, LAMBDA one : one.node = firsts[1].node)
      port == ViewPort(got, c.node)
      rect == SnapRect(got, firsts[1].node, c.node)
      modes == ViewModes(c.v, [block |-> "start", inline |-> "nearest"])
      Side(i) == IF (IF own = <<>> THEN FALSE ELSE own[1].at[i] # Absent) THEN own[1].at[i] ELSE c.now[i] + ViewAligned(modes[i], rect[i], rect[i + 2] - rect[i], port[i], port[i + 2] - port[i])
  IN IF firsts = <<>> THEN Absent ELSE LayoutWithin(<<Side(1), Side(2)>>, c.range)
\* Settles the scroll positions of a layout, as [s, isMoved]: what is out of range comes back in it, and snap containers snap.
SnapSettle(laid, doc) ==
  LET got == laid @@ [doc |-> doc, own |-> <<>>, marks |-> SnapMarks(laid)]
      root == WebDocumentElement(laid.s, doc)
      isLoading == O(laid.s, doc).slots.readiness = "loading"
      panned == Range(UserOf(laid.s).panned)
      hasStart == \E i \in DOMAIN got.marks : LayoutValues(got, got.marks[i].node)[N("scroll-initial-target")] # N("none")
      Slot(node) == O(laid.s, node).slots
      IsOpen(one) ==
        IF one.k # "box" THEN FALSE ELSE IF one.node = Null THEN FALSE ELSE IF one.node.type = "pseudo" \/ one.node \in got.spread \/ ~LayoutScrolls(one.v) THEN FALSE
        ELSE LET slots == Slot(one.node) IN hasStart \/ one.v[N("scroll-snap-type")] # N("none") \/ "snaps" \in DOMAIN slots \/ (IF "scroll" \in DOMAIN slots THEN slots.scroll # one.scroll ELSE FALSE)
      boxes == SelectSeq(laid.frags, IsOpen)
      isView == hasStart \/ LayoutValues(got, root)[N("scroll-snap-type")] # N("none") \/ "snaps" \in DOMAIN Slot(doc) \/ WebSlotOr(laid.s, doc, "scroll", <<0, 0>>) # laid.scroll
      nodes == WebUnique((IF isView THEN <<Null>> ELSE <<>>) \o [i \in DOMAIN boxes |-> boxes[i].node], 1, <<>>)
      Step(acc, node) ==
        LET c == SnapPort(got, node)
            target == c.target
            s == acc.s
            slots == O(s, target).slots
            isBusy == "glide" \in DOMAIN slots \/ (\E one \in panned : one[2] = target)
            isFresh == "scroll" \notin DOMAIN slots \/ "isInitial" \in DOMAIN slots
            start == IF hasStart /\ isFresh THEN SnapStart(got, c) ELSE Absent
            begun == [c EXCEPT !.now = IF start = Absent THEN @ ELSE start]
            held == IF start # Absent \/ "snaps" \notin DOMAIN slots THEN <<<<>>, <<>>>> ELSE slots.snaps
            again == IF begun.isOn = <<FALSE, FALSE>> THEN [at |-> begun.now, isSame |-> TRUE] ELSE SnapAgain(s, doc, begun, held)
            was == IF "scroll" \in DOMAIN slots THEN slots.scroll ELSE <<0, 0>>
            noted == SnapNoted(s, got, c, again.at, held, TRUE)
            told == [isEnd |-> FALSE, isMoved |-> FALSE, isChanging |-> noted.isChanging, isChanged |-> noted.isChanged]
            isSmooth == ~again.isSame /\ start = Absent /\ c.v[N("scroll-behavior")] = N("smooth") /\ again.at # c.now
            going == SnapNoted(s, got, c, again.at, held, FALSE)
            glided == ViewGlides(IF going.isChanging THEN ViewTell(going.s, doc, target, [told EXCEPT !.isChanged = FALSE]) ELSE going.s, doc, target, again.at, Absent).s
            put == SetSlots(noted.s, target, [scroll |-> again.at] @@ (IF start = Absent THEN <<>> ELSE [isInitial |-> TRUE]))
            isWaiting == isLoading /\ c.isOn = <<FALSE, FALSE>> /\ start = Absent
            \* A finger holds the container, which snaps elsewhere now when it leaves.
            aimed == SnapNoted(s, got, c, SnapAim(c, c.now, <<0, 0>>), <<<<>>, <<>>>>, FALSE)
        IN IF isWaiting THEN acc ELSE IF isBusy THEN IF "glide" \in DOMAIN slots \/ ~aimed.isChanging THEN acc ELSE [acc EXCEPT !.s = ViewTell(aimed.s, doc, target, [told EXCEPT !.isChanging = TRUE, !.isChanged = FALSE])] ELSE IF isSmooth THEN [acc EXCEPT !.s = glided]
           ELSE IF again.at = was THEN [acc EXCEPT !.s = IF noted.isChanging \/ noted.isChanged THEN ViewTell(noted.s, doc, target, told) ELSE noted.s]
           ELSE [s |-> ViewTell(put, doc, target, [told EXCEPT !.isEnd = TRUE, !.isMoved = TRUE]), isMoved |-> TRUE]
      noted == IF nodes = <<>> THEN laid.s ELSE SnapWatch(laid.s, doc)
  IN IF laid.cx = Absent \/ laid.frags = <<>> \/ ~WebIsActive(laid.s, doc) THEN [s |-> laid.s, isMoved |-> FALSE] ELSE WebFold(Step, [s |-> noted, isMoved |-> FALSE], nodes)
\* The agent's snaps are the documents whose scroll positions each frame settles, and settled those that didn't change since a layout.
SnapWatch(s, doc) == IF doc \in WebState(s).snaps THEN s ELSE SetWebState(s, [snaps |-> WebState(s).snaps \cup {doc}])
SnapNames == {N("scroll-snap-type"), N("scroll-initial-target")}
SnapNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasSnaps THEN s ELSE SetWebState(s, [hasSnaps |-> TRUE])
SnapLook(s) ==
  LET left == {doc \in (IF WebState(s).hasSnaps THEN Range(MotionDocuments(s)) ELSE WebState(s).snaps) \ WebState(s).settled : WebIsActive(s, doc)} IN
  WebFold(LAMBDA acc, doc : WebInPage(acc, WebPageOf(acc, doc), LAMBDA t : [s |-> LayoutFor(t, doc).s]).s, s, SetToSeqFrom(left, <<>>))
\* Where a scroll of a target ends. Its kind is "end" for one to a position, "way" for a relative one, "page" for one by a page, and "none" for one that doesn't snap; the area
\* is a node that has to come into view, whose own snap positions count first, or Null.
SnapTo(got, target, to, kind, area) ==
  LET c == [SnapPortOf([marks |-> SnapMarks(got)] @@ got, IF target = got.doc THEN Null ELSE target, area # Null) EXCEPT !.isPaged = kind = "page"]
      way == IF kind \in {"way", "page"} THEN <<to[1] - c.now[1], to[2] - c.now[2]>> ELSE <<0, 0>>
      own == IF area = Null THEN <<>> ELSE SelectSeq(c.areas, LAMBDA one : one.node = area)
      aimed == SnapAim(c, to, way)
      Side(i) == IF own[1].at[i] = Absent THEN IF c.isOn[i] THEN aimed[i] ELSE LayoutWithin(to, c.range)[i] ELSE own[1].at[i]
      at == IF own # <<>> THEN <<Side(1), Side(2)>> ELSE IF kind = "none" \/ c.isOn = <<FALSE, FALSE>> THEN LayoutWithin(to, c.range) ELSE aimed
  IN [at |-> at, port |-> c]
