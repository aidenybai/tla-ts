\* What moved on a page without its user (Layout Instability). A page keeps shifts: settled is how the last frame placed the nodes, as
\* [nodes, scrolls], input the time of the user's last input, touches the times at which fingers went down that may yet scroll, and
\* held the entries that wait for these to be known.
ShiftStart == [settled |-> Absent, input |-> Absent, touches |-> <<>>, held |-> <<>>]
ShiftsNoted(s, fields) == NoteWebPage(s, [shifts |-> fields @@ WebPage(s).shifts])
ShiftLeast == NumFromInt(3)

\* How a frame places the nodes that have boxes: the corner where each starts, with and without the transforms, what is seen of it,
\* whether it is shown, whether its lines are vertical, and the scrollers that it is in. A text starts at its own corner, since it can move
\* along its line, but takes up its line boxes. White space that collapsed shows nothing.
ShiftPlaces(got) ==
  LET s == got.s
      frags == SelectSeq(got.frags, LAMBDA one : one.node # Null /\ one.k # "marker" /\ ~(one.k = "text" /\ (one.w = 0 \/ one.h = 0)))
      nodes == WebUnique([i \in DOMAIN frags |-> frags[i].node] \o <<>>, 1, <<>>)
      IsDim(target) == LET used == got.cx.known[target].used IN IF N("opacity") \in DOMAIN used THEN NumIsZero(MatrixFactor(CssTokensOf(used[N("opacity")])[1])) ELSE FALSE
      dim == {target \in DOMAIN got.cx.known : IsDim(target)}
      Of(node) ==
        LET parts == SelectSeq(frags, LAMBDA one : one.node = node)
            Lined(one) == IF "line" \in DOMAIN one THEN [one EXCEPT !.x = @ + one.line[1], !.y = @ + one.line[2], !.w = one.line[3], !.h = one.line[4]] ELSE one
            own == [i \in DOMAIN parts |-> Lined(parts[i])] \o <<>>
            holder == SightHolder(got, own[1])
            v == LayoutValues(got, holder)
            corner == ShiftCorner(v[N("writing-mode")], v[N("direction")] = N("rtl"))
            turn == LayoutTurnOf(got, got.frags, node, Null)
            isShown == v[N("visibility")] = N("visible") /\ (dim = {} \/ (IF dim = {} THEN TRUE ELSE \A up \in Range(LayoutUps(s, holder)) : LayoutTarget(up) \notin dim))
        IN [start |-> LayoutCorners(turn, parts[1])[corner], plain |-> LayoutCorners(Absent, parts[1])[corner],
            seen |-> ConcatMap(own, LAMBDA one : LET rect == SightShown(got, <<one>>) IN IF rect = Absent THEN <<>> ELSE <<rect>>),
            isShown |-> isShown, isTall |-> ModeIsTall(v[N("writing-mode")]),
            ups |-> ConcatMap(own[1].clip, LAMBDA clip : IF ViewIsScroller(got, clip[1]) THEN <<clip[1]>> ELSE <<>>)]
      places == [node \in Range(nodes) |-> Of(node)] @@ <<>>
      scrollers == UNION {Range(places[node].ups) : node \in DOMAIN places}
      scrolls == [node \in scrollers |-> LET box == SelectSeq(frags, LAMBDA one : one.node = node /\ one.k = "box") IN IF box = <<>> THEN <<PosZero, PosZero>> ELSE <<LayoutNum(box[1].scroll[1]), LayoutNum(box[1].scroll[2])>>] @@ <<>>
  IN [nodes |-> places, scrolls |-> scrolls, scroll |-> <<LayoutNum(got.scroll[1]), LayoutNum(got.scroll[2])>>, order |-> nodes]
\* Which corner of a box, from the top left one clockwise, its lines start at.
ShiftCorner(mode, isRightToLeft) ==
  CASE mode \in {N("vertical-rl"), N("sideways-rl")} -> IF isRightToLeft THEN 3 ELSE 2
    [] mode = N("vertical-lr") -> IF isRightToLeft THEN 4 ELSE 1
    [] mode = N("sideways-lr") -> IF isRightToLeft THEN 1 ELSE 4
    [] OTHER -> IF isRightToLeft THEN 2 ELSE 1
\* Whether a node moved between two frames by its own along some axes (§2.2).
ShiftIsUnstable(old, new, node, axes) ==
  LET was == old.nodes[node]
      is == new.nodes[node]
      Moved(a, b, from, to) == \E i \in axes : ~NumLess(NumAbs(NumSub(NumAdd(b[i], to[i]), NumAdd(a[i], from[i]))), ShiftLeast)
      HasShifted(from, to, plainFrom, plainTo) == Moved(was.start, is.start, from, to) /\ Moved(was.plain, is.plain, plainFrom, plainTo)
      still == <<PosZero, PosZero>>
      Within(frame, up, kind) == LET at == frame.nodes[up][kind] IN [i \in 1..2 |-> NumSub(frame.scrolls[up][i], at[i])] \o <<>>
      Carries(up) ==
        up \in Range(was.ups) /\ (IF up \in Range(was.ups) /\ up \in DOMAIN old.nodes /\ up \in DOMAIN new.nodes
          THEN ~ShiftIsUnstable(old, new, up, axes) /\ ~HasShifted(Within(old, up, "start"), Within(new, up, "start"), Within(old, up, "plain"), Within(new, up, "plain")) ELSE FALSE)
  IN IF ~was.isShown \/ ~is.isShown THEN FALSE ELSE IF ~HasShifted(still, still, still, still) THEN FALSE
     ELSE HasShifted(old.scroll, new.scroll, old.scroll, new.scroll) /\ ~(\E up \in Range(is.ups) : Carries(up))
\* Whether a node only came into view or left it along its lines.
ShiftIsCrosser(old, new, node) ==
  (old.nodes[node].seen = <<>> \/ new.nodes[node].seen = <<>>) /\ ~ShiftIsUnstable(old, new, node, IF new.nodes[node].isTall THEN {1} ELSE {2})

\* The parts of some rectangles that others leave free, which don't overlap where the first ones don't.
ShiftCut(rects, others) ==
  LET Cut(rect, by) ==
        LET x == MathMax2(rect[1], by[1])
            y == MathMax2(rect[2], by[2])
            right == MathMin2(rect[3], by[3])
            bottom == MathMin2(rect[4], by[4])
            parts == <<<<rect[1], rect[2], rect[3], y>>, <<rect[1], bottom, rect[3], rect[4]>>, <<rect[1], y, x, bottom>>, <<right, y, rect[3], bottom>>>>
        IN IF ~NumLess(x, right) \/ ~NumLess(y, bottom) THEN <<rect>> ELSE SelectSeq(parts, LAMBDA part : NumLess(part[1], part[3]) /\ NumLess(part[2], part[4]))
  IN WebFold(LAMBDA left, by : IF left = <<>> THEN left ELSE ConcatMap(left, LAMBDA rect : Cut(rect, by)), rects, others)
ShiftJoin(rects) == WebFold(LAMBDA joined, rect : joined \o ShiftCut(<<rect>>, joined), <<>>, rects)
ShiftArea(rects) == WebFold(LAMBDA sum, rect : NumAdd(sum, ViewArea(rect)), PosZero, ShiftJoin(rects))
\* The five nodes that took part most, without those within another (§5.2).
ShiftSources(regions) ==
  LET IsWithin(one, other) == ShiftCut(one.rects, other.rects) = <<>>
      Swap(list, i, one) == [list EXCEPT ![i] = one]
      Step(list, one) ==
        LET inner == {i \in DOMAIN list : IsWithin(list[i], one)}
            least == {i \in DOMAIN list : \A j \in DOMAIN list : ~NumLess(list[j].area, list[i].area)}
            First(set) == CHOOSE i \in set : \A j \in set : i <= j
        IN IF \E i \in DOMAIN list : IsWithin(one, list[i]) THEN list ELSE IF inner # {} THEN Swap(list, First(inner), one) ELSE IF Len(list) < 5 THEN Append(list, one)
           ELSE IF NumLess(list[First(least)].area, one.area) THEN Swap(list, First(least), one) ELSE list
      Put(list, one) == LET ahead == SelectSeq(list, LAMBDA other : ~NumLess(other.area, one.area)) IN ahead \o <<one>> \o SubSeq(list, Len(ahead) + 1, Len(list))
  IN WebFold(Put, <<>>, WebFold(Step, <<>>, regions))

\* Compares a frame's layout with the last one's and reports what shifted (§5.1).
ShiftsRun(s, got, now) ==
  LET old == WebPage(s).shifts.settled
      new == ShiftPlaces(got)
      noted == ShiftsNoted(s, [settled |-> new])
      moved == SelectSeq(new.order, LAMBDA node : IF node \notin DOMAIN old.nodes THEN FALSE ELSE IF ~ShiftIsUnstable(old, new, node, {1, 2}) THEN FALSE ELSE ~ShiftIsCrosser(old, new, node))
      regions == [i \in DOMAIN moved |-> LET was == old.nodes[moved[i]].seen
                                             is == new.nodes[moved[i]].seen
                                         IN [node |-> moved[i], was |-> ViewBounds(was), is |-> ViewBounds(is), rects |-> was \o is, area |-> ShiftArea(was \o is)]] \o <<>>
      Farthest(most, node) == LET From(i) == NumAbs(NumSub(new.nodes[node].start[i], old.nodes[node].start[i])) IN MathMax2(most, MathMax2(From(1), From(2)))
      width == LayoutNum(got.view[1])
      height == LayoutNum(got.view[2])
      impact == NumDivide(ShiftArea(ConcatMap(regions, LAMBDA region : region.rects)), NumMul(width, height))
      distance == MathMin2(NumDivide(WebFold(Farthest, PosZero, moved), MathMax2(width, height)), OneNum)
      value == NumMul(impact, distance)
  IN IF old = Absent THEN noted ELSE IF moved = <<>> \/ NumIsZero(width) \/ NumIsZero(height) THEN noted ELSE IF NumIsZero(value) THEN noted
     ELSE ShiftsTold(ShiftsNoted(noted, [held |-> Append(WebPage(s).shifts.held, [start |-> now, value |-> value, sources |-> ShiftSources(regions)])]))
\* Reports the entries that are held once no finger may still scroll (§3.1).
ShiftsTold(s) ==
  LET shifts == WebPage(s).shifts
      Rect(t, rect) == GeometryMake(t, "DOMRectReadOnly", [x |-> Num(rect[1]), y |-> Num(rect[2]), width |-> Num(NumSub(rect[3], rect[1])), height |-> Num(NumSub(rect[4], rect[2]))])
      Source(acc, source) ==
        LET was == Rect(acc.s, source.was)
            is == Rect(was.s, source.is)
            made == WebAlloc(is.s, "LayoutShiftAttribution", [node |-> IF source.node.type = "pseudo" THEN Null ELSE source.node, previousRect |-> Val(was), currentRect |-> Val(is)])
        IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      Tell(t, one) ==
        LET here == PerfHere(t)
            sources == WebFold(Source, [s |-> here.s, list |-> <<>>], one.sources)
            list == WebFrozenArray(sources.s, sources.list)
            isRecent == IF shifts.input = Absent THEN FALSE ELSE NumLess(NumSub(one.start, shifts.input), NumFromInt(500))
            entry == PerfEntry(list.s, "LayoutShift", <<>>, N("layout-shift"), one.start, PosZero, [value |-> one.value, input |-> IF shifts.input = Absent THEN PosZero ELSE shifts.input, isRecent |-> isRecent, sources |-> Val(list)])
        IN PerfQueue(entry.s, here.v, entry.v)
  IN IF shifts.held = <<>> \/ shifts.touches # <<>> THEN s ELSE WebFold(Tell, ShiftsNoted(s, [held |-> <<>>]), shifts.held)
\* Notes the input that excludes the shifts after it. A finger that goes down does so once it's known not to scroll.
ShiftInput(s, event, target) ==
  LET slots == O(s, event).slots
      type == slots.type
      shifts == WebPage(s).shifts
      isTouch == WebIs(s, event, "PointerEvent") /\ (IF WebIs(s, event, "PointerEvent") THEN slots.init.pointerType.value = N("touch") ELSE FALSE)
      pointer == IF isTouch THEN NumToInt(slots.init.pointerId.value) ELSE 0
      left == [other \in DOMAIN shifts.touches \ {pointer} |-> shifts.touches[other]] @@ <<>>
      isChange == type = N("change") /\ (IF type = N("change") THEN WebIsNode(s, target) ELSE FALSE)
      isResize == type = N("resize") /\ target = WebWindowAt(s, s.realmId)
  IN IF isTouch /\ type = N("pointerdown") THEN ShiftsNoted(s, [touches |-> (pointer :> slots.time) @@ shifts.touches])
     ELSE IF isTouch /\ pointer \in DOMAIN shifts.touches /\ type \in {N("pointerup"), N("pointercancel")}
     THEN ShiftsTold(ShiftsNoted(s, [touches |-> left] @@ (IF type = N("pointerup") THEN [input |-> shifts.touches[pointer]] ELSE <<>>)))
     ELSE IF type \in {N("mousedown"), N("keydown"), N("pointerdown")} \/ isChange \/ isResize THEN ShiftsNoted(s, [input |-> slots.time]) ELSE s

LayoutShift_get_value(s, this) == Ok(s, Num(PerfMore(s, this).value))
LayoutShift_get_hadRecentInput(s, this) == Ok(s, Bool(PerfMore(s, this).isRecent))
LayoutShift_get_lastInputTime(s, this) == Ok(s, Num(PerfMore(s, this).input))
LayoutShift_get_sources(s, this) == Ok(s, PerfMore(s, this).sources)
LayoutShiftAttribution_get_node(s, this) == LET node == O(s, this).slots.node IN IF node = Null THEN Ok(s, Null) ELSE SightGiven(s, node)
WebSlots_LayoutShiftAttribution == {"previousRect", "currentRect"}
