\* Writing modes (CSS Writing Modes 4 §6 and §7). Each box lays its content out as if lines ran to the right and followed each other downwards, in
\* the space of its own mode. A way takes a point of one space to another, as [isCrossed, a, b]: across is a times its second or first
\* coordinate, by whether the axes swap, and down is b times the other one.
ModeStraight == [isCrossed |-> FALSE, a |-> 1, b |-> 1]
ModeIsTall(mode) == mode # N("horizontal-tb")
\* The way from the space of a mode to the page.
ModeOut(mode) ==
  CASE mode \in {N("vertical-rl"), N("sideways-rl")} -> [isCrossed |-> TRUE, a |-> -1, b |-> 1]
    [] mode = N("vertical-lr") -> [isCrossed |-> TRUE, a |-> 1, b |-> 1]
    [] mode = N("sideways-lr") -> [isCrossed |-> TRUE, a |-> 1, b |-> -1]
    [] OTHER -> ModeStraight
ModeBack(way) == IF way.isCrossed THEN [isCrossed |-> TRUE, a |-> way.b, b |-> way.a] ELSE way
ModeThen(first, second) == [isCrossed |-> first.isCrossed # second.isCrossed, a |-> second.a * (IF second.isCrossed THEN first.b ELSE first.a), b |-> second.b * (IF second.isCrossed THEN first.a ELSE first.b)]
ModeWay(from, to) == IF from = to THEN ModeStraight ELSE ModeThen(ModeOut(from), ModeBack(ModeOut(to)))
\* Where a rectangle goes, as <<x, y, w, h>>.
ModeRect(way, x, y, w, h) ==
  LET Along(sign, start, size) == IF sign = 1 THEN start ELSE 0 - start - size IN
  IF way.isCrossed THEN <<Along(way.a, y, h), Along(way.b, x, w), h, w>> ELSE <<Along(way.a, x, w), Along(way.b, y, h), w, h>>
\* The side that each side was before, for the top, right, bottom and left ones.
ModeSides(way) ==
  LET low == IF way.isCrossed THEN IF way.b = 1 THEN 4 ELSE 2 ELSE IF way.b = 1 THEN 1 ELSE 3
      near == IF way.isCrossed THEN IF way.a = 1 THEN 1 ELSE 3 ELSE IF way.a = 1 THEN 4 ELSE 2
      Facing(side) == ((side + 1) % 4) + 1
  IN <<low, Facing(near), Facing(low), near>>
ModeAround(way, four) == LET sides == ModeSides(way) IN <<four[sides[1]], four[sides[2]], four[sides[3]], four[sides[4]]>>
ModeEdges(way, edges) == [margin |-> ModeAround(way, edges.margin), border |-> ModeAround(way, edges.border), padding |-> ModeAround(way, edges.padding)]
\* The properties of an axis or a side whose values trade places.
ModePlaces ==
  <<<<N("width"), N("height")>>, <<N("min-width"), N("min-height")>>, <<N("max-width"), N("max-height")>>, <<N("contain-intrinsic-width"), N("contain-intrinsic-height")>>, <<N("overflow-x"), N("overflow-y")>>>>
ModeSided ==
  LET names == <<N("top"), N("right"), N("bottom"), N("left")>>
      Of(before, after) == [i \in 1..4 |-> before \o names[i] \o after] \o <<>>
  IN <<names, Of(N("margin-"), <<>>), Of(N("padding-"), <<>>), Of(N("border-"), N("-width")), Of(N("border-"), N("-style"))>>
\* A box's values as they are in another space.
ModeValues(way, v) ==
  LET sides == ModeSides(way)
      Crossed(acc, pair) == (pair[1] :> v[pair[2]]) @@ (pair[2] :> v[pair[1]]) @@ acc
      Sided(acc, names) == (names[1] :> v[names[sides[1]]]) @@ (names[2] :> v[names[sides[2]]]) @@ (names[3] :> v[names[sides[3]]]) @@ (names[4] :> v[names[sides[4]]]) @@ acc
      turned == WebFold(Sided, <<>>, ModeSided)
      calcs == v[N("-calcs")]
      Traded(name) == LET pairs == {i \in 1..3 : name \in Range(ModePlaces[i])} IN IF pairs = {} THEN name ELSE LET pair == ModePlaces[CHOOSE i \in pairs : TRUE] IN IF name = pair[1] THEN pair[2] ELSE pair[1]
      sized == IF way.isCrossed /\ calcs # <<>> THEN N("-calcs") :> [name \in {Traded(other) : other \in DOMAIN calcs} |-> calcs[Traded(name)]] ELSE <<>>
      ratio == IF way.isCrossed THEN N("aspect-ratio") :> AspectTurned(v[N("aspect-ratio")]) ELSE <<>>
  IN IF way = ModeStraight THEN v ELSE sized @@ ratio @@ (IF way.isCrossed THEN WebFold(Crossed, turned, ModePlaces) ELSE turned) @@ v
\* The values of a node's box in the space that a layout is in.
ModeOwn(g, node) == IF g.mode = N("horizontal-tb") THEN LayoutValues(g, node) ELSE ModeValues(ModeWay(N("horizontal-tb"), g.mode), LayoutValues(g, node))
ModePoint(way, at) == LET rect == ModeRect(way, at[1], at[2], 0, 0) IN <<rect[1], rect[2]>>
ModeSize(way, size) == IF way.isCrossed THEN <<size[2], size[1]>> ELSE size
\* Bounds [left, top, right, bottom].
ModeBounds(way, four) == LET rect == ModeRect(way, four[1], four[2], four[3] - four[1], four[4] - four[2]) IN <<rect[1], rect[2], rect[1] + rect[3], rect[2] + rect[4]>>
ModeFrags(way, frags) ==
  LET Clip(one) == LET four == ModeBounds(way, <<one[2], one[3], one[4], one[5]>>) IN <<one[1], four[1], four[2], four[3], four[4]>>
      One(frag) ==
        LET rect == ModeRect(way, frag.x, frag.y, frag.w, frag.h)
            margin == ModeAround(way, frag.margin)
            clip == IF frag.clip = <<>> THEN <<>> ELSE [i \in DOMAIN frag.clip |-> Clip(frag.clip[i])] \o <<>>
            moved == LET placed == [frag EXCEPT !.x = rect[1], !.y = rect[2], !.w = rect[3], !.h = rect[4], !.clip = clip] IN IF "out" \in DOMAIN frag THEN [placed EXCEPT !.out = ModeAround(way, @)] ELSE placed
            line == ModeRect(way, frag.x + frag.line[1], frag.y + frag.line[2], frag.line[3], frag.line[4])
            Turned(one, sign) == IF one = Absent \/ sign = 1 THEN one ELSE [shift |-> 0 - one.shift, from |-> one.to, to |-> one.from, down |-> one.up, up |-> one.down]
            stuck == IF way.isCrossed THEN <<Turned(frag.stuck[2], way.a), Turned(frag.stuck[1], way.b)>> ELSE <<Turned(frag.stuck[1], way.a), Turned(frag.stuck[2], way.b)>>
            Row(row) == LET own == ModeRect(way, frag.x + row.rect[1], frag.y + row.rect[2], row.rect[3], row.rect[4]) IN [row EXCEPT !.rect = <<own[1] - rect[1], own[2] - rect[2], own[3], own[4]>>]
        IN (IF "stuck" \in DOMAIN frag THEN [stuck |-> stuck] ELSE [k |-> frag.k]) @@ (IF "rows" \in DOMAIN frag THEN [rows |-> [i \in DOMAIN frag.rows |-> Row(frag.rows[i])] \o <<>>] ELSE [k |-> frag.k]) @@ IF "line" \in DOMAIN frag THEN [moved EXCEPT !.line = <<line[1] - rect[1], line[2] - rect[2], line[3], line[4]>>] ELSE IF frag.k # "box" THEN moved
           ELSE (IF "away" \in DOMAIN frag THEN [away |-> ModeAround(way, frag.away)] ELSE [k |-> "box"])
             @@ (IF "decor" \in DOMAIN frag THEN [decor |-> [frag.decor EXCEPT !.way = ModeThen(@, way)]] ELSE [k |-> "box"])
             @@ (IF "ground" \in DOMAIN frag THEN [ground |-> [frag.ground EXCEPT !.way = ModeThen(@, way)]] ELSE [k |-> "box"])
             @@ (IF "rims" \in DOMAIN frag THEN [rims |-> [frag.rims EXCEPT !.way = ModeThen(@, way)]] ELSE [k |-> "box"])
             @@ [moved EXCEPT !.margin = margin, !.border = ModeAround(way, @), !.padding = ModeAround(way, @), !.after = <<margin[2], margin[3]>>, !.area = ModeSize(way, @), !.range = ModeBounds(way, @), !.scroll = ModePoint(way, @)]
  IN IF way = ModeStraight THEN frags ELSE [i \in DOMAIN frags |-> One(frags[i])] \o <<>>
\* A box as one of another space sees it, which has the way there from its own space, its mode, and itself as its inner box.
ModeSeen(box, way) ==
  LET isTurned == ModeIsTurned(box)
      whole == IF isTurned THEN ModeThen(box.turn, way) ELSE way
      base == IF isTurned THEN box.inner ELSE box
      v == ModeValues(way, box.v)
  IN IF way = ModeStraight THEN box ELSE IF whole = ModeStraight THEN [base EXCEPT !.v = v] ELSE [base EXCEPT !.v = v, !.kids = <<>>] @@ [turn |-> whole, inner |-> base, space |-> IF isTurned THEN box.space ELSE box.v[N("writing-mode")]]
ModeIsTurned(box) == "turn" \in DOMAIN box
ModeIsCrossed(box) == IF ModeIsTurned(box) THEN box.turn.isCrossed ELSE FALSE
\* Positioned boxes that leave the space that they would have been in. Their static position keeps the corner that it had.
ModeWaiting(way, pending) ==
  LET Low(isHigh) == [way |-> IF isHigh THEN "high" ELSE "low", mid |-> Absent, isUnsafe |-> TRUE, isSafe |-> FALSE, isRight |-> FALSE, isStretched |-> TRUE]
      Flipped(align, sign) == IF sign = 1 THEN align ELSE [align EXCEPT !.way = CASE @ = "low" -> "high" [] @ = "high" -> "low" [] OTHER -> @, !.isRight = ~@]
      One(one) ==
        LET isPlain == one.rect = Absent
            x == IF isPlain /\ one.isRight THEN one.right ELSE one.x
            size == IF isPlain THEN <<0, 0>> ELSE <<one.rect.w, one.rect.h>>
            aligns == IF isPlain THEN <<Low(one.isRight), Low(FALSE)>> ELSE one.rect.aligns
            rect == ModeRect(way, x, one.y, size[1], size[2])
        IN [one EXCEPT !.box = ModeSeen(@, way), !.x = rect[1], !.y = rect[2], !.right = rect[1], !.isRight = FALSE,
              !.rect = [w |-> rect[3], h |-> rect[4], node |-> IF isPlain THEN Null ELSE one.rect.node, aligns |-> <<Flipped(aligns[IF way.isCrossed THEN 2 ELSE 1], way.a), Flipped(aligns[IF way.isCrossed THEN 1 ELSE 2], way.b)>>]]
  IN IF way = ModeStraight THEN pending ELSE [i \in DOMAIN pending |-> One(pending[i])] \o <<>>
\* What a layout knows in the space of a box.
ModeInto(g, box) == LET view == ModeSize(ModeBack(box.turn), g.view) IN [g EXCEPT !.mode = box.space, !.view = view, !.port = view[2], !.across = view[2], !.tall = Absent, !.inward = Absent]
\* A block of another mode has a formatting context of its own (CSS Writing Modes 4 §3.2).
ModeRooted(display) == IF display = N("block") THEN N("flow-root") ELSE IF display = N("list-item") THEN N("flow-root list-item") ELSE display
ModeInner(box) ==
  [box.inner EXCEPT !.display = ModeRooted(@), !.v = ModeValues(ModeBack(box.turn), box.v), !.flow = box.flow, !.k = box.k]
\* The room for lines of a box whose axes are crossed with its container's (§7.3.1).
ModeRoom(g, box, edges, known) ==
  LET inner == ModeInner(box)
      told == IF known = Absent THEN inner ELSE [inner EXCEPT !.v = (N("height") :> (CssNumberText(LayoutNum(known)) \o N("px"))) @@ (N("box-sizing") :> N("content-box")) @@ @]
      span == LayoutSpan(ModeInto(g, box), told)
      word == box.v[N("height")]
      share == IF 37 \notin Range(word) THEN Absent ELSE LayoutSize(box.v, N("height"), g.across, LayoutInset(edges, 1) + LayoutInset(edges, 3))
      extra == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      free == LayoutMax(g.across - extra - LayoutOr(edges.margin[1], 0) - LayoutOr(edges.margin[3], 0), 0)
  IN LayoutClamp(box.v, LayoutCalced(box.v, N("height"), CASE share # Absent -> share [] word = N("min-content") -> span[1] [] word = N("max-content") -> span[2] [] OTHER -> LayoutMin(LayoutMax(span[1], free), span[2]), Absent, extra), N("height"), Absent, extra)
\* Lays a box out in its own space at a size that its container gives, as [placed, w, h], whose size is that of its border box there.
ModeLaid(g, box, w, h, room) ==
  LET edges == LayoutEdges(box.v, room)
      into == ModeInto(g, box)
      inner == ModeInner(box)
      own == ModeEdges(ModeBack(box.turn), edges)
      asked == IF ~box.turn.isCrossed THEN w ELSE IF h # Absent THEN h ELSE ModeRoom(g, box, edges, IF box.node = Null THEN Absent ELSE IF box.v[N("width")] = N("auto") THEN Absent ELSE w)
      wide == IF LayoutIsTable(inner) THEN LayoutMax(asked, LayoutSpan(into, inner)[1]) ELSE asked
      isLoose == LayoutIsFlex(inner) /\ box.turn.isCrossed /\ w # Absent /\ box.flow \in {"flow", "float"} /\ (IF box.node = Null THEN TRUE ELSE box.v[N("width")] = N("auto"))
      Placed(tall) == LayoutPlace(into, IF isLoose THEN [isLoose |-> TRUE] @@ inner ELSE inner, 0, 0, wide, tall, <<>>, room)
      sides == LayoutInset(own, 1) + LayoutInset(own, 3)
      isAuto == box.turn.isCrossed /\ w # Absent /\ (IF box.node = Null THEN TRUE ELSE box.v[N("width")] = N("auto"))
      \* A size that comes from the content is none to take shares of, and a table's captions add to its rows. A container can stretch a table.
      free == IF isAuto /\ ~isLoose /\ (LayoutIsTable(inner) \/ box.flow \in {"flow", "float"}) THEN Placed(Absent) ELSE Absent
      isFree == IF free = Absent THEN FALSE ELSE free.bottom - sides = w \/ (LayoutIsTable(inner) /\ (box.flow \in {"flow", "float"} \/ free.bottom - sides > w))
      placed == IF isFree THEN free ELSE Placed(IF box.turn.isCrossed THEN w ELSE h)
  IN [placed |-> placed, w |-> wide + LayoutInset(own, 2) + LayoutInset(own, 4), h |-> placed.bottom, sides |-> sides]
ModePlace(g, box, x, y, w, h, floats, room) ==
  LET way == box.turn
      laid == ModeLaid(g, box, w, h, room)
      rect == ModeRect(way, 0, 0, laid.w, laid.h)
      Based(base) == IF base = Absent \/ way.isCrossed THEN Absent ELSE IF way.b = 1 THEN y + base ELSE y + laid.h - base
      Across(base) == IF base = Absent THEN Absent ELSE IF way.a = 1 THEN x + base ELSE x + laid.h - base
  IN LayoutDone(LayoutShift(ModeFrags(way, laid.placed.frags), x - rect[1], y - rect[2]), LayoutShiftWaiting(ModeWaiting(way, laid.placed.pending), x - rect[1], y - rect[2]), floats, y + rect[4],
                IF box.node = Null THEN LayoutNoMargin ELSE LayoutMargin(LayoutOr(LayoutEdges(box.v, room).margin[3], 0)), Based(laid.placed.first), Based(laid.placed.last))
     @@ (IF way.isCrossed THEN [cross |-> <<Across(laid.placed.first), Across(laid.placed.last)>>, deep |-> laid.h] ELSE <<>>)
\* A box with the edges that its container gives it, where they limit the lines of a crossed box or the height in the box that percentages are of.
ModeEdged(box, edges) ==
  LET Side(name, list, i) == IF list[i] = Absent THEN <<>> ELSE (name \o LayoutSides[i]) :> (CssNumberText(LayoutNum(list[i])) \o N("px"))
      IsShare(name) == FetchFind(box.v[name], <<37>>, 1) # 0
      isTaken == box.v[N("box-sizing")] = N("border-box") /\ (IsShare(N("padding-top")) \/ IsShare(N("padding-bottom")))
  IN IF box.node = Null \/ (~ModeIsCrossed(box) /\ ~isTaken) THEN box
     ELSE [box EXCEPT !.v = Side(N("margin-"), edges.margin, 1) @@ Side(N("margin-"), edges.margin, 3) @@ Side(N("padding-"), edges.padding, 1) @@ Side(N("padding-"), edges.padding, 3) @@ @]
\* The least and most widths of a turned box's content. Lines that run down give it one width.
ModeSpan(g, box) ==
  LET edges == LayoutEdges(box.v, 0)
      extra == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      asked == IF box.node = Null THEN Absent ELSE LayoutSize(box.v, N("height"), Absent, extra)
      laid == ModeLaid(g, box, Absent, IF asked = Absent THEN Absent ELSE LayoutClamp(box.v, asked, N("height"), Absent, extra), 0)
      size == laid.h - laid.sides
  IN IF ~box.turn.isCrossed THEN LayoutSpan(ModeInto(g, box), ModeInner(box)) ELSE <<size, size>>
ModeEmbeddedSize(g, box, edges, room, base) ==
  LET own == ModeEdges(ModeBack(box.turn), edges)
      got == IF box.turn.isCrossed THEN LayoutEmbeddedSize(ModeInto(g, box), ModeInner(box), own, base, room) ELSE LayoutEmbeddedSize(ModeInto(g, box), ModeInner(box), own, room, base)
  IN IF box.turn.isCrossed THEN [w |-> got.h, h |-> got.w] ELSE got
\* The block sizes that limit the lines of a crossed box in a container of a height.
ModeKnown(g, box, h, extra) ==
  LET most == LayoutSize(box.v, N("max-height"), Absent, extra)
      cap == IF h # Absent THEN h ELSE IF box.node = Null \/ most = Absent THEN Absent ELSE LayoutMax(most, LayoutOr(LayoutSize(box.v, N("min-height"), Absent, extra), 0))
      port == IF LayoutIsScroller(g, box) THEN LayoutMin(LayoutOr(cap, g.view[2]), g.view[2]) ELSE g.port
      across == IF cap = Absent THEN IF box.node = Null THEN g.across ELSE port ELSE LayoutMin(cap, port)
  IN IF port = g.port /\ across = g.across THEN g ELSE [g EXCEPT !.port = port, !.across = across]
\* The mode of a page and its direction, which a body gives to the root (§8).
ModePrincipal(cx, root, body) ==
  LET top == cx.known[LayoutTarget(root)].used
      own == cx.known[LayoutTarget(body)].used
      isGiven == IF body = Null THEN FALSE ELSE IF LayoutTarget(body) \notin DOMAIN cx.known THEN FALSE ELSE own[N("display")] # N("none") /\ own[N("contain")] = N("none") /\ top[N("contain")] = N("none")
  IN IF ~isGiven THEN cx ELSE IF own[N("writing-mode")] = top[N("writing-mode")] /\ own[N("direction")] = top[N("direction")] THEN cx
     ELSE [cx EXCEPT !.known[LayoutTarget(root)].used = (N("writing-mode") :> own[N("writing-mode")]) @@ (N("direction") :> own[N("direction")]) @@ @]
\* Whether a box's own start is at the low end of an axis of its container.
ModeStartsLow(box, item, axis) ==
  LET mode == IF item.node = Null THEN box.v[N("writing-mode")] ELSE IF ModeIsTurned(item) THEN item.space ELSE item.v[N("writing-mode")]
      way == ModeWay(mode, box.v[N("writing-mode")])
      isInline == way.isCrossed # (axis = 1)
  IN ((IF axis = 1 THEN way.a ELSE way.b) = 1) = (~isInline \/ item.v[N("direction")] = N("ltr"))
\* The baseline that a box without one has between two edges of its container's lines (CSS Align 3 §9.1).
ModeUnder(box, low, high) == IF LayoutFont(box.v).up # "none" THEN low + (high - low) \div 2 ELSE IF box.v[N("writing-mode")] = N("vertical-lr") THEN low ELSE high
\* What LayoutReach finds in the space of a layout, where transforms are those of the page.
ModeReach(g, frags, node, box, open) == LET way == ModeOut(g.mode) IN IF way = ModeStraight THEN LayoutReach(g, frags, node, box, open) ELSE ModeBounds(ModeBack(way), LayoutReach(g, ModeFrags(way, frags), node, ModeBounds(way, box), ModeBounds(way, open)))
