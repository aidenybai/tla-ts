\* Preferred aspect ratios (CSS Sizing 4 §4). A ratio is [w, h, isAuto], or Absent for a box without one.
AspectRead(text) ==
  LET ts == CssNoSpace(CssTokensOf(text))
      sides == SelectSeq(ts, LAMBDA one : one.t = "number")
      w == StrToNum(sides[1].raw)
      h == IF Len(sides) = 1 THEN OneNum ELSE StrToNum(sides[2].raw)
      IsSide(n) == NumLess(PosZero, n) /\ NumIsFinite(n)
  IN IF text = N("auto") \/ sides = <<>> THEN Absent ELSE IF ~IsSide(w) \/ ~IsSide(h) THEN Absent ELSE [w |-> w, h |-> h, isAuto |-> \E i \in DOMAIN ts : ts[i].t = "ident"]
AspectOf(box) == IF box.k \notin {"block", "atom"} THEN Absent ELSE IF box.node = Null THEN Absent ELSE AspectRead(box.v[N("aspect-ratio")])
\* The same ratio in a space whose axes are crossed.
AspectTurned(text) ==
  LET ratio == AspectRead(text) IN IF ratio = Absent THEN text ELSE (IF ratio.isAuto THEN N("auto ") ELSE <<>>) \o NumToString(ratio.h) \o N(" / ") \o NumToString(ratio.w)
\* The content width that a content height comes to, and the other way around, with what the borders and paddings add on each axis.
AspectSent(v, ratio, size, one, other, from, to) ==
  LET isInner == ratio.isAuto \/ v[N("box-sizing")] # N("border-box")
  IN LayoutMax(LayoutUnits(NumDiv(NumMul(LayoutNum(IF isInner THEN size ELSE size + from), one), other)) - (IF isInner THEN 0 ELSE to), 0)
AspectAcross(v, ratio, h, wide, tall) == AspectSent(v, ratio, h, ratio.w, ratio.h, tall, wide)
AspectDown(v, ratio, w, wide, tall) == AspectSent(v, ratio, w, ratio.h, ratio.w, wide, tall)
\* The width that a definite height property of a box gives it, or Absent.
AspectWide(box, name, base, wide) ==
  LET ratio == AspectOf(box)
      tall == FlexExtra(LayoutEdges(box.v, LayoutOr(base, 0)))[2]
      size == LayoutSize(box.v, name, Absent, tall)
  IN IF ratio = Absent THEN Absent ELSE IF size = Absent THEN Absent ELSE AspectAcross(box.v, ratio, size, wide, tall)
\* Whether a size is automatic or asks for the size of the content, which the ratio decides.
AspectIsLoose(box, name) == box.v[name] = N("auto") \/ box.v[name] \in LayoutContentWords
\* Whether a box's width comes from its height.
AspectIsLed(box, base) == IF ~AspectIsLoose(box, N("width")) /\ ~(base = Absent /\ FetchFind(box.v[N("width")], <<37>>, 1) # 0) THEN FALSE ELSE AspectWide(box, N("height"), base, 0) # Absent
\* The upper limit of a width, whose own limit is given. One by the content is what the ratio makes of a definite height, but at least low.
AspectMost(box, base, extra, given, low) ==
  IF box.v[N("max-width")] \notin LayoutContentWords \/ given = Absent THEN given ELSE LayoutMax(LayoutOr(AspectWide(box, N("height"), base, extra), given), LayoutOr(low, 0))
\* The limits of a width, with those that the ratio brings from the other axis (§4.4) and the automatic minimum (§4.3).
AspectClamp(g, box, size, base, extra, least, given) ==
  LET Sent(name) == AspectWide(box, name, base, extra)
      content == IF box.v[N("min-width")] \in LayoutContentWords THEN Sent(N("height")) ELSE Absent
      own == IF content = Absent THEN least ELSE content
      sentLow == Sent(N("min-height"))
      most == AspectMost(box, base, extra, given, sentLow)
      low == IF sentLow = Absent THEN 0 ELSE IF most = Absent THEN sentLow ELSE LayoutMin(sentLow, most)
      sentHigh == Sent(N("max-height"))
      high == IF sentHigh = Absent THEN Absent ELSE LayoutMax(LayoutMax(sentHigh, LayoutOr(own, 0)), low)
      isFloored == box.v[N("min-width")] = N("auto") /\ ~LayoutScrollsOn(box.v, 1) /\ AspectIsLed(box, base)
      floor == IF ~isFloored THEN LayoutOr(own, 0) ELSE LET span == LayoutSpan(g, box) IN LayoutCalced(box.v, N("min-width"), IF most = Absent THEN span[1] ELSE LayoutMin(span[1], most), base, extra)
      bound == IF high = Absent THEN size ELSE LayoutMin(size, high)
      held == IF most = Absent THEN bound ELSE LayoutMin(bound, most)
  IN LayoutMax(LayoutMax(held, low), floor)
AspectIsOpen(box) == LET text == box.v[N("height")] IN AspectIsLoose(box, N("height")) \/ FetchFind(text, <<37>>, 1) # 0
\* A box that asks for no size and no limits on an axis.
AspectFreed(box, axis) ==
  LET side == FlexSideNames[axis]
      names == {side, N("min-") \o side, N("max-") \o side}
  IN [box EXCEPT !.v = (side :> N("auto")) @@ ((N("min-") \o side) :> N("0px")) @@ ((N("max-") \o side) :> N("none")) @@ LayoutUncalced(box.v, names) @@ @]
AspectBare(box) == [AspectFreed(box, 2) EXCEPT !.v[N("aspect-ratio")] = N("auto")]
\* Lays out a box whose height comes from its width and grows with its content.
AspectPlace(g, box, x, y, w, floats, room) ==
  LET extra == FlexExtra(LayoutEdges(box.v, room))
      sent == LayoutCalced(box.v, N("height"), AspectDown(box.v, AspectOf(box), w, extra[1], extra[2]), Absent, extra[2])
      isFloored == box.v[N("min-height")] = N("auto") /\ ~LayoutScrollsOn(box.v, 2)
      tall == LayoutClampTall(box.v, sent, sent, Absent, extra[2])
      natural == IF isFloored /\ FlexIsWrapping(box) THEN FlexLeast(g, box, w) ELSE IF isFloored THEN LayoutPlace(g, [base |-> tall] @@ AspectBare(box), x, y, w, Absent, floats, room).bottom - y - extra[2] ELSE 0
  \* Percentages are of the height that the ratio gives, without what the content adds to it.
  IN LayoutPlace(g, [base |-> tall] @@ box, x, y, w, LayoutClampTall(box.v, LayoutMax(sent, LayoutCalced(box.v, N("min-height"), natural, Absent, extra[2])), sent, Absent, extra[2]), floats, room)
AspectWith(box, name, size, extra) ==
  [box EXCEPT !.v = (name :> CssNumberText(LayoutNum(IF box.v[N("box-sizing")] = N("border-box") THEN size + extra ELSE size)) \o N("px")) @@ LayoutUncalced(box.v, {name}) @@ @]
\* An item that its line stretches to a known height has that height from the start (CSS Flexbox 1 §9.8).
AspectHeld(box, item, room, cross) ==
  LET edges == LayoutEdges(item.v, LayoutOr(room[1], 0))
      extra == FlexExtra(edges)[cross]
      isScaled == item.display = N("embedded") \/ (cross = 2 /\ AspectOf(item) # Absent)
  IN IF room[cross] = Absent \/ ~isScaled THEN item ELSE IF ~FlexIsStretched(box, item, edges, cross, room) THEN item
     ELSE AspectWith(item, FlexSideNames[cross], LayoutMax(room[cross] - extra - FlexSpace(FlexMargins(edges, cross)), 0), extra)
\* The size that the ratio of an item gives its main axis m from a size property of the other one, or Absent.
AspectCrossed(item, name, m, room, extra) ==
  IF m = 1 THEN AspectWide(item, name, room[1], extra[1])
  ELSE LET size == LayoutSize(item.v, name, room[1], extra[1]) IN IF size = Absent THEN Absent ELSE AspectDown(item.v, AspectOf(item), size, extra[1], extra[2])
\* A size within the limits of the other axis (CSS Flexbox 1 §4.5).
AspectWithin(item, size, m, room, extra) ==
  LET most == AspectCrossed(item, N("max-") \o FlexSideNames[3 - m], m, room, extra)
      least == AspectCrossed(item, N("min-") \o FlexSideNames[3 - m], m, room, extra)
  IN LayoutMax(IF most = Absent THEN size ELSE LayoutMin(size, most), LayoutOr(least, 0))
\* A positioned box with its percentages known, and with the height that its insets give it where they give it no width.
AspectPinned(holder, box, wide, tall) ==
  LET settled == [LayoutSettled([box EXCEPT !.flow = "item"], wide, tall) EXCEPT !.flow = box.flow]
      edges == LayoutEdges(box.v, wide)
      extra == FlexExtra(edges)[2]
      Inset(name, base) == LayoutLength(name, box.v[name], base)
      IsPinned(one, other, base, axis) == Inset(one, base) # Absent /\ Inset(other, base) # Absent /\ AspectWord(holder, box, axis) \in {N("normal"), N("stretch")}
      isAuto == box.v[N("width")] = N("auto") /\ box.v[N("height")] = N("auto")
  IN IF AspectOf(box) = Absent THEN box ELSE IF ~isAuto \/ IsPinned(N("left"), N("right"), wide, 1) \/ ~IsPinned(N("top"), N("bottom"), tall, 2) THEN settled
     ELSE AspectWith(settled, N("height"), LayoutMax(tall - Inset(N("top"), tall) - Inset(N("bottom"), tall) - extra - FlexSpace(FlexMargins(edges, 2)), 0), extra)
AspectWord(holder, box, axis) == LET own == LayoutWord(box.v, IF axis = 1 THEN N("justify-self") ELSE N("align-self")) IN IF own = N("auto") THEN N("normal") ELSE own
