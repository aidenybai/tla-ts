\* Progress-based timelines (Scroll-driven Animations 1 and Web Animations 2), whose times are percentages. A timeline
\* keeps a shot of its scroll container from the last frame that looked, or Absent while it's inactive: its time,
\* whether it's at either end of the scroll range, and offsets in pixels: low and high for 0% and 100%, reach for the
\* end of the scroll range, and a view timeline's inner and crossing.
TimelineIsFinite(s, timeline) == IF timeline = Null THEN FALSE ELSE O(s, timeline).slots.iface \in {"ScrollTimeline", "ViewTimeline", "PointerTimeline"}
TimelineHundred == NumFromInt(100)
TimelineWhole == <<PosZero, NumFromInt(100)>>
TimelineNames == {N("cover"), N("contain"), N("entry"), N("exit"), N("entry-crossing"), N("exit-crossing"), N("scroll"), N("fill"), N("fit")}
TimelineUnit(s, n, unit) == WebAlloc(s, "CSSUnitValue", [value |-> n, unit |-> unit, text |-> Absent])
\* A time of a timeline as script sees it.
TimelineNumber(s, timeline, time) == IF time = Absent THEN [s |-> s, v |-> Null] ELSE IF TimelineIsFinite(s, timeline) THEN TimelineUnit(s, time, N("percent")) ELSE [s |-> s, v |-> Num(time)]
\* A time that script gives, which is Empty where it doesn't fit the timeline (Web Animations 2, validating a CSSNumberish time).
TimelineGiven(s, timeline, v) ==
  LET isNumber == v.type = "number"
      base == IF TimelineIsFinite(s, timeline) THEN "percent" ELSE "time"
      n == TypedIn(s, v, IF base = "percent" THEN N("percent") ELSE N("ms"))
  IN IF v = Null THEN Absent ELSE IF isNumber THEN IF base = "percent" THEN Empty ELSE v.value ELSE IF ~TypedFits(s, v, base, FALSE) \/ n = Absent THEN Empty ELSE n
\* When an event is due by the clock, which a progress-based timeline doesn't tell.
TimelineClock(s, timeline) == LET now == MotionNow(s, timeline) IN IF now = Absent \/ TimelineIsFinite(s, timeline) THEN Absent ELSE NumAdd(now, O(s, timeline).slots.origin)

\* An effect's timing in proportion to the range that its animation is attached to.
TimelineTiming(t, length) ==
  LET total == MotionEnd(t)
      Share(n) == IF NumIsZero(total) THEN PosZero ELSE NumDiv(NumMul(n, length), total)
      own == IF NumIsZero(t.iterations) \/ t.iterations = PosInf THEN PosZero ELSE NumDiv(length, t.iterations)
  IN IF t.duration = Absent \/ total = PosInf THEN [t EXCEPT !.delay = PosZero, !.endDelay = PosZero, !.duration = own] @@ [active |-> IF NumIsZero(own) THEN PosZero ELSE length]
     ELSE [t EXCEPT !.delay = Share(@), !.endDelay = Share(@), !.duration = Share(@)] @@ [active |-> Share(MotionActiveTime(t))]
MotionTimingOf(s, anim) ==
  LET slots == O(s, anim).slots
      t == O(s, slots.effect).slots.timing
  IN IF TimelineIsFinite(s, slots.timeline) THEN TimelineTiming(t, MathMax2(NumSub(slots.span[2], slots.span[1]), PosZero)) ELSE t
\* Whether the effect's active phase takes in its ends, since its timeline is at a limit of the scroll range that the
\* animation's time reaches without being held back.
TimelineIsAtEdge(s, anim) ==
  LET slots == O(s, anim).slots
      shot == O(s, slots.timeline).slots.shot
      free == MotionTimeOf(s, anim, FALSE)
  IN IF ~TimelineIsFinite(s, slots.timeline) THEN FALSE ELSE IF shot = Absent THEN FALSE ELSE shot.isAtEdge /\ (slots.hold = Absent \/ free = Absent \/ free = slots.hold)

\* The scroll container of a timeline: an element, the document for its viewport, or Null.
TimelineFrags(got, node) == SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker")
TimelineBox(target) == IF target.pseudo = <<>> THEN target.node ELSE LayoutPseudo(target.node, target.pseudo)
\* The axis of an element that a word names, 1 across or 2 down.
TimelineAxis(v, word) ==
  LET isTall == CssSides(v[N("writing-mode")], v[N("direction")]).isTall IN
  CASE word = N("x") -> 1 [] word = N("y") -> 2 [] word = N("block") -> IF isTall THEN 1 ELSE 2 [] OTHER -> IF isTall THEN 2 ELSE 1
TimelineNearest(got, node, axis) ==
  LET holder == ViewHolder(got.s, got, node)
      v == LayoutValues(got, holder)
  IN IF holder = Null THEN got.doc ELSE IF ViewIsScroller(got, holder) /\ LayoutScrollsOn(v, TimelineAxis(v, axis)) THEN holder ELSE TimelineNearest(got, holder, axis)
TimelineScroller(got, slots) ==
  LET start == TimelineBox(slots.from)
      node == CASE slots.kind = "given" -> slots.given
                [] slots.kind = "root" -> got.doc
                [] slots.kind = "none" -> Null
                [] slots.kind = "self" -> start
                [] OTHER -> IF TimelineFrags(got, start) = <<>> THEN Null ELSE TimelineNearest(got, start, slots.axis)
  IN IF got.cx = Absent \/ node = Null THEN Null ELSE IF node = got.doc THEN node ELSE IF node.type # "pseudo" /\ ViewStandsFor(got.s, [got EXCEPT !.own = TimelineFrags(got, node)], node) THEN got.doc ELSE node
\* Lengths of a property's value in pixels, whose percentages are of a base in layout units.
TimelineLength(name, text, base) ==
  LET ts == CssTokensOf(text) IN
  IF ts[1].t = "percentage" THEN NumDiv(NumMul(StrToNum(ts[1].raw), LayoutNum(base)), TimelineHundred) ELSE LayoutNum(LayoutLength(name, text, base))
\* A computed value of a target as the coordinates of its page have it, which its zoom scales.
TimelineZoomed(got, target, text) == IF target \in DOMAIN got.cx.known THEN RimZoomed(got, TimelineBox(target), text) ELSE text
TimelineLook(got, slots) ==
  LET s == got.s
      scroller == TimelineScroller(got, slots)
      isPort == scroller = got.doc
      holder == IF isPort THEN WebDocumentElement(s, got.doc) ELSE scroller
      own == TimelineFrags(got, scroller)
      place == IF isPort THEN [scroll |-> got.scroll, range |-> got.range] ELSE own[1]
      port == IF isPort THEN <<0, 0, got.view[1], got.view[2]>> ELSE LET box == own[1] IN <<box.x + box.border[4], box.y + (IF "titled" \in DOMAIN box THEN box.titled ELSE box.border[1]), box.x + box.w - box.border[2], box.y + box.h - box.border[3]>>
      v == LayoutValues(got, holder)
      sides == CssSides(v[N("writing-mode")], v[N("direction")])
      i == TimelineAxis(v, slots.axis)
      isWell == IF scroller = Null THEN FALSE ELSE IF isPort THEN TRUE ELSE IF own = <<>> THEN FALSE ELSE own[1].k = "box" /\ ViewIsScroller(got, scroller) /\ LayoutScrollsOn(v, i)
      ends == IF (i = 1) = sides.isTall THEN sides.block ELSE sides.inline
      isBack == ends[1] \in {N("right"), N("bottom")}
      reach == place.range[i + 2] - place.range[i]
      offset == IF isBack THEN place.range[i + 2] - place.scroll[i] ELSE place.scroll[i] - place.range[i]
      size == port[i + 2] - port[i]
      body == ViewPlain(TimelineFrags(got, TimelineBox(slots.from)))
      from == IF i = 1 THEN body.x ELSE body.y
      length == IF i = 1 THEN body.w ELSE body.h
      start == offset + (IF isBack THEN port[i + 2] - from - length ELSE from - port[i])
      pads == ViewInsets(v, N("scroll-padding-"), port[3] - port[1], port[4] - port[2])
      Inset(k) ==
        LET text == slots.inset[k] IN
        IF text = N("auto") THEN LayoutNum(pads[CHOOSE j \in 1..4 : LayoutSides[j] = ends[k]]) ELSE TimelineLength(N("view-timeline-inset"), TimelineZoomed(got, slots.from, CssComputedText(s, got.cx, slots.from, N("view-timeline-inset"), text, Absent)), size)
      head == NumSub(LayoutNum(start), Inset(1))
      tail == NumSub(LayoutNum(start + length - size), NumNeg(Inset(2)))
      low == NumSub(LayoutNum(start - size), NumNeg(Inset(2)))
      high == NumSub(LayoutNum(start + length), Inset(1))
      \* The element that sticks with the subject in it, and the scroll offsets where an edge of the subject is some way into the
      \* scrollport: one, or the ends of a stretch in which it sticks there (§3.1).
      stickers == ConcatMap(LayoutUps(s, TimelineBox(slots.from)), LAMBDA up : SelectSeq(TimelineFrags(got, up), LAMBDA one : IF "stuck" \in DOMAIN one THEN one.stuck[i] # Absent ELSE FALSE))
      sticker == LayoutJoined(TimelineFrags(got, stickers[1].node))
      stuck == stickers[1].stuck[i]
      Forward(x, extent) == offset + (IF isBack THEN port[i + 2] - x - extent ELSE x - port[i])
      shift == IF isBack THEN 0 - stuck.shift ELSE stuck.shift
      stickerLength == IF i = 1 THEN sticker.w ELSE sticker.h
      still == Forward(IF i = 1 THEN sticker.x ELSE sticker.y, stickerLength) - shift
      stuckFrom == IF isBack THEN stuck.to ELSE stuck.from
      stuckTo == IF isBack THEN stuck.from ELSE stuck.to
      down == IF isBack THEN stuck.up ELSE stuck.down
      up == IF isBack THEN stuck.down ELSE stuck.up
      StickAt(o) == LayoutStick(o + stuckFrom - still, still + stickerLength - o - size + stuckTo, stuckFrom, stuckTo, down, up)
      Meets(edge, into, isLatest) ==
        LET plain == edge - shift - into
            found == {o \in {plain, plain + down, plain - up} : plain + StickAt(o) = o}
        IN LayoutNum(CHOOSE o \in found : \A other \in found : IF isLatest THEN other <= o ELSE o <= other)
      nearInset == LayoutUnits(Inset(1))
      farInset == size - LayoutUnits(Inset(2))
      stuckLow == Meets(start, farInset, TRUE)
      stuckHigh == Meets(start + length, nearInset, FALSE)
      stuckInner == <<MathMin2(Meets(start, nearInset, FALSE), Meets(start + length, farInset, FALSE)), MathMax2(Meets(start, nearInset, TRUE), Meets(start + length, farInset, TRUE))>>
      Shot(first, last, inner, crossing) ==
        IF first = last THEN Absent
        ELSE [time |-> NumDiv(NumMul(NumSub(LayoutNum(offset), first), TimelineHundred), NumSub(last, first)), isAtEdge |-> offset \in {0, reach}, low |-> first, high |-> last, reach |-> LayoutNum(reach), inner |-> inner, crossing |-> crossing]
  IN IF ~isWell THEN Absent ELSE IF reach = 0 THEN Absent ELSE IF slots.iface = "ScrollTimeline" THEN Shot(PosZero, LayoutNum(reach), Absent, Absent)
     ELSE IF TimelineFrags(got, TimelineBox(slots.from)) = <<>> THEN Absent ELSE IF stickers # <<>> THEN Shot(stuckLow, stuckHigh, stuckInner, <<Meets(start, nearInset, TRUE), Meets(start + length, farInset, FALSE)>>)
     ELSE Shot(low, high, <<MathMin2(head, tail), MathMax2(head, tail)>>, <<head, tail>>)

\* The offsets of a named range of a shot, or Absent where its timeline doesn't have it.
TimelineRange(shot, name) ==
  CASE name = N("scroll") -> <<PosZero, shot.reach>>
    [] name \in {<<>>, N("cover")} -> IF name # <<>> /\ shot.inner = Absent THEN Absent ELSE <<shot.low, shot.high>>
    [] shot.inner = Absent -> Absent
    [] name = N("contain") -> shot.inner
    [] name = N("entry") -> <<shot.low, shot.inner[1]>>
    [] name = N("exit") -> <<shot.inner[2], shot.high>>
    [] name = N("entry-crossing") -> <<shot.low, shot.crossing[2]>>
    [] OTHER -> <<shot.crossing[1], shot.high>>
\* The same for a pointer progress timeline (Pointer-driven Animations 1 §2.1), whose ranges but fill have the point of half the progress at their middle.
TimelinePointedRange(shot, name, middle) ==
  LET before == NumAbs(NumSub(middle, shot.low))
      after == NumAbs(NumSub(shot.high, middle))
      reach == CASE name = N("fit") -> NumDiv(NumSub(shot.high, shot.low), NumFromInt(2)) [] name = N("cover") -> MathMax2(before, after) [] OTHER -> MathMin2(before, after)
  IN IF name \in TimelineCentered THEN <<NumSub(middle, reach), NumAdd(middle, reach)>> ELSE <<shot.low, shot.high>>
TimelineCentered == {N("fit"), N("cover"), N("contain")}
\* The offset where an animation is to have made half of its progress, by its value of animation-range-center.
TimelineMiddle(got, anim, shot, range) ==
  LET name == N("animation-range-center")
      slots == O(got.s, anim).slots
      effect == O(got.s, slots.effect).slots
      target == [node |-> effect.target, pseudo |-> effect.pseudo]
      ts == CssNoSpace(CssTokensOf(TimelineZoomed(got, target, CssComputedText(got.s, got.cx, target, name, slots.rangeCenter, Absent))))
      isPlaced == ts[1].t = "ident"
      rest == IF isPlaced THEN Tail(ts) ELSE ts
      at == IF rest = <<>> THEN N("50%") ELSE CssRawText(rest)
      place == shot.place
      own == TimelineFrags(got, TimelineBox(target))
      box == ViewPlain(own)
      head == IF place.axis = 1 THEN own[1].border[4] ELSE own[1].border[1]
      tail == IF place.axis = 1 THEN own[1].border[2] ELSE own[1].border[3]
      from == (IF place.axis = 1 THEN box.x ELSE box.y) + head
      length == (IF place.axis = 1 THEN box.w ELSE box.h) - head - tail
      start == IF place.isBack THEN place.from + place.length - from - length ELSE from - place.from
      half == NumDiv(NumAdd(range[1], range[2]), NumFromInt(2))
  IN IF slots.rangeCenter = N("normal") \/ slots.effect = Null THEN half ELSE IF effect.target = Null THEN half ELSE IF O(got.s, effect.target).slots.doc # got.doc THEN half
     ELSE IF ~isPlaced THEN NumAdd(range[1], TimelineLength(name, at, LayoutUnits(NumSub(range[2], range[1]))))
     ELSE IF O(got.s, slots.timeline).slots.iface # "PointerTimeline" THEN half
     ELSE IF ts[1].v = N("source") THEN NumAdd(shot.low, TimelineLength(name, at, place.length)) ELSE IF own = <<>> THEN half ELSE NumAdd(LayoutNum(start), TimelineLength(name, at, length))
\* The range of an animation, and its bend: how far into the range half of the progress is, or Absent where that's its middle.
TimelineReached(got, anim) ==
  LET slots == O(got.s, anim).slots
      shot == O(got.s, slots.timeline).slots.shot
      span == TimelineSpan(got, anim)
      Offset(at) == NumAdd(shot.low, NumDiv(NumMul(at, NumSub(shot.high, shot.low)), TimelineHundred))
      isCentered == O(got.s, slots.timeline).slots.iface = "PointerTimeline" /\ (TimelineEdge(slots.rangeStart, TRUE).name \in TimelineCentered \/ TimelineEdge(slots.rangeEnd, FALSE).name \in TimelineCentered)
      middle == TimelineAt(shot, TimelineMiddle(got, anim, shot, <<Offset(span[1]), Offset(span[2])>>))
  IN [span |-> span, bend |-> IF slots.rangeCenter = N("normal") \/ shot = Absent \/ isCentered THEN Absent ELSE NumSub(middle, span[1])]
\* A time in an animation's range as its effect has it, which is half of the range's length at the bend.
TimelineBent(slots, time) ==
  LET length == NumSub(slots.span[2], slots.span[1])
      half == NumDiv(length, NumFromInt(2))
  IN IF slots.bend = Absent \/ time = Absent THEN time ELSE IF NumLess(time, PosZero) \/ ~NumLess(time, length) THEN time
     ELSE IF NumLess(time, slots.bend) THEN NumDiv(NumMul(time, half), slots.bend) ELSE NumAdd(half, NumDiv(NumMul(NumSub(time, slots.bend), half), NumSub(length, slots.bend)))
TimelineAt(shot, offset) == NumDiv(NumMul(NumSub(offset, shot.low), TimelineHundred), NumSub(shot.high, shot.low))
\* A range edge's name, which may be empty, and its offset's text, from a value of animation-range-start or -end.
TimelineEdge(text, isStart) ==
  LET ts == CssNoSpace(CssTokensOf(text))
      isNamed == ts[1].t = "ident"
      rest == IF isNamed THEN Tail(ts) ELSE ts
  IN IF text = N("normal") THEN [name |-> <<>>, at |-> IF isStart THEN N("0%") ELSE N("100%")] ELSE [name |-> IF isNamed THEN ts[1].v ELSE <<>>, at |-> IF rest = <<>> THEN IF isStart THEN N("0%") ELSE N("100%") ELSE CssRawText(rest)]
TimelineSpan(got, anim) ==
  LET slots == O(got.s, anim).slots
      shot == O(got.s, slots.timeline).slots.shot
      effect == O(got.s, slots.effect).slots
      isNear == IF slots.effect = Null THEN FALSE ELSE IF effect.target = Null THEN FALSE ELSE O(got.s, effect.target).slots.doc = got.doc
      isPointed == O(got.s, slots.timeline).slots.iface = "PointerTimeline"
      middle == TimelineMiddle(got, anim, shot, <<shot.low, shot.high>>)
      Place(text, name, isStart) ==
        LET computed == IF text = N("normal") \/ ~isNear THEN text ELSE LET target == [node |-> effect.target, pseudo |-> effect.pseudo] IN TimelineZoomed(got, target, CssComputedText(got.s, got.cx, target, name, text, Absent))
            edge == TimelineEdge(computed, isStart)
            named == TimelineRange(shot, edge.name)
            range == IF named = Absent THEN <<shot.low, shot.high>> ELSE named
            base == LayoutUnits(NumSub(range[2], range[1]))
            pointed == TimelinePointedRange(shot, edge.name, middle)
            chosen == IF isPointed THEN pointed ELSE range
        IN TimelineAt(shot, NumAdd(chosen[1], TimelineLength(name, edge.at, IF isPointed THEN LayoutUnits(NumSub(chosen[2], chosen[1])) ELSE base)))
  IN IF shot = Absent THEN TimelineWhole ELSE IF slots.rangeStart = N("normal") /\ slots.rangeEnd = N("normal") THEN TimelineWhole
     ELSE <<Place(slots.rangeStart, N("animation-range-start"), TRUE), Place(slots.rangeEnd, N("animation-range-end"), FALSE)>>

\* Aligns an animation with its range, unless script has set its times (Web Animations 2, auto-aligning the start time).
TimelineAligned(got, anim) ==
  LET slots == O(got.s, anim).slots
      reached == TimelineReached(got, anim)
      span == reached.span
      s1 == MotionKept(got.s, anim, reached)
      state == MotionState(s1, anim)
      start == IF NumLess(MotionRate(slots), PosZero) THEN span[2] ELSE span[1]
      isHeld == state = "paused" /\ slots.hold # Absent
      isSame == slots.start = start /\ slots.nextRate = Absent
  IN IF ~slots.isAuto \/ O(got.s, slots.timeline).slots.shot = Absent \/ state = "idle" \/ isHeld \/ isSame THEN s1 ELSE SetSlots(MotionRated(s1, anim), anim, [start |-> start, hold |-> Absent])
\* Looks at the scroll containers of the timelines, or only at those of new timelines and of those whose ranges have moved.
TimelineSampled(given, isLate) ==
  LET s == TimelineLinked(given)
      list == WebState(s).timelines
      docs == {O(s, one).slots.doc : one \in Range(list)}
      Look(acc, one) ==
        LET slots == O(acc.s, one).slots
            got == IF slots.doc \in DOMAIN acc.gots THEN acc.gots[slots.doc] ELSE ViewOf(acc.s, slots.doc)
            shot == IF slots.iface = "PointerTimeline" THEN TimelinePointed(got, slots) ELSE TimelineLook(got, slots)
            Places(of) == IF of = Absent THEN Absent ELSE [of EXCEPT !.time = Absent, !.isAtEdge = Absent]
            isDue == ~isLate \/ slots.isFresh \/ Places(shot) # Places(slots.shot)
            s1 == IF slots.doc \in DOMAIN acc.gots THEN acc.s ELSE got.s
        IN [s |-> IF isDue THEN MotionKept(s1, one, [shot |-> shot, isFresh |-> FALSE]) ELSE s1, gots |-> (slots.doc :> got) @@ acc.gots]
      seen == WebFold(Look, [s |-> s, gots |-> <<>>], list)
      Align(t, anim) ==
        LET timeline == O(t, anim).slots.timeline IN
        IF ~TimelineIsFinite(t, timeline) THEN t ELSE IF O(t, timeline).slots.doc \notin DOMAIN seen.gots THEN t ELSE TimelineAligned([seen.gots[O(t, timeline).slots.doc] EXCEPT !.s = t], anim)
  IN IF list = <<>> THEN s ELSE WebFold(Align, seen.s, WebState(seen.s).moving)
\* The second look of a frame, after its layout, which may change styles once more.
TimelineSettled(s) ==
  LET seen == TimelineSampled(s, TRUE) IN
  IF \A one \in Range(WebState(s).timelines) : O(seen, one).slots = O(s, one).slots THEN s ELSE MotionAllStyled(WebFold(LAMBDA t, anim : MotionUpdated(t, anim, FALSE, FALSE), seen, WebState(seen).moving))

\* The ScrollTimeline and ViewTimeline interfaces.
TimelineStart == [origin |-> PosZero, shot |-> Absent, isFresh |-> TRUE, kind |-> "nearest", given |-> Null, from |-> [node |-> Null, pseudo |-> <<>>], inset |-> <<N("auto"), N("auto")>>, isOwn |-> FALSE]
TimelineMade(s, this, slots) ==
  LET s1 == SetWebState(SetSlots(s, this, slots @@ TimelineStart), [timelines |-> Append(WebState(s).timelines, this)])
      got == ViewOf(s1, slots.doc)
      made == O(got.s, this).slots
  IN WebFrameLater(SetSlots(got.s, this, [shot |-> IF made.iface = "PointerTimeline" THEN TimelinePointed(got, made) ELSE TimelineLook(got, made)]))
ScrollTimeline_new(s, this, a) ==
  LET view == Document_get_scrollingElement(s, WebPage(s).document)
      source == WebFieldOr(a[1], "source", Val(view))
  IN Ok(TimelineMade(s, this, [doc |-> IF source = Null THEN WebPage(s).document ELSE O(s, source).slots.doc, kind |-> "given", given |-> source, axis |-> a[1]["axis"].value]), this)
ScrollTimeline_get_source(s, this) ==
  LET slots == O(s, this).slots
      got == ViewOf(s, slots.doc)
      node == TimelineScroller(got, slots)
  IN IF slots.kind = "given" THEN Ok(s, slots.given) ELSE IF node = got.doc THEN Ok(got.s, Val(Document_get_scrollingElement(got.s, node))) ELSE Ok(got.s, IF node = Null THEN Null ELSE LayoutElement(node))
ScrollTimeline_get_axis(s, this) == Ok(s, Str(O(s, this).slots.axis))
\* The two insets of a view timeline, or Empty.
TimelineInsets(s, v) ==
  LET name == N("view-timeline-inset")
      One(item) == IF O(s, item).slots.iface = "CSSKeywordValue" THEN O(s, item).slots.value ELSE TypedText(s, item)
      isList == v.type = "sequence"
      texts == IF isList THEN [i \in DOMAIN v.items |-> One(v.items[i])] \o <<>> ELSE LET ts == CssTokensOf(v.value) IN CssInsetTexts(ts)
      IsWell(text) == LET ts == CssNoSpace(CssTokensOf(text)) IN Len(ts) = 1 /\ CssOnlyProperty(name, ts) # Absent
  IN IF Len(texts) \notin 1..2 THEN Empty ELSE IF \E i \in DOMAIN texts : ~IsWell(texts[i]) THEN Empty ELSE <<texts[1], texts[Len(texts)]>>
CssInsetTexts(ts) == LET parts == CssNoSpace(ts) IN [i \in DOMAIN parts |-> CssTokenText(parts[i])] \o <<>>
ViewTimeline_new(s, this, a) ==
  LET subject == a[1]["subject"]
      inset == TimelineInsets(s, a[1]["inset"])
  IN IF inset = Empty THEN ThrowTypeError(s) ELSE Ok(TimelineMade(s, this, [doc |-> O(s, subject).slots.doc, from |-> [node |-> subject, pseudo |-> <<>>], axis |-> a[1]["axis"].value, inset |-> inset]), this)
\* Pointer-driven Animations 1, whose timelines tell where the page's primary pointer is over an element's padding box. Transforms don't count.
TimelinePointed(got, slots) ==
  LET s == got.s
      start == TimelineBox(slots.from)
      root == WebDocumentElement(s, got.doc)
      Boxes(node) == IF node = Null \/ got.cx = Absent THEN <<>> ELSE TimelineFrags(got, node)
      ups == SelectSeq(Tail(LayoutUps(s, start)), LAMBDA node : Boxes(node) # <<>>)
      node == CASE slots.kind = "given" -> slots.given [] slots.kind = "root" -> root [] slots.kind = "self" -> start [] OTHER -> IF ups = <<>> THEN Null ELSE ups[1]
      own == Boxes(node)
      v == LayoutValues(got, node)
      sides == CssSides(v[N("writing-mode")], v[N("direction")])
      i == TimelineAxis(v, slots.axis)
      ends == IF (i = 1) = sides.isTall THEN sides.block ELSE sides.inline
      box == ViewPlain(own)
      head == IF i = 1 THEN own[1].border[4] ELSE own[1].border[1]
      tail == IF i = 1 THEN own[1].border[2] ELSE own[1].border[3]
      from == (IF i = 1 THEN box.x ELSE box.y) + head
      length == (IF i = 1 THEN box.w ELSE box.h) - head - tail
      id == WebPageOf(s, got.doc)
      over == SelectSeq(UserOf(s).pointers, LAMBDA one : one.isThere /\ one.isPrimary /\ one.top = WebTopPage(s, id))
      place == UserPlace(s, id, over[1].x, over[1].y)
      at == NumSub(IF i = 1 THEN place.x ELSE place.y, LayoutNum(from))
      offset == IF ends[1] \in {N("right"), N("bottom")} THEN NumSub(LayoutNum(length), at) ELSE at
  IN IF own = <<>> \/ over = <<>> THEN Absent ELSE IF length <= 0 THEN Absent
     ELSE [time |-> NumDiv(NumMul(offset, TimelineHundred), LayoutNum(length)), isAtEdge |-> offset \in {PosZero, LayoutNum(length)}, low |-> PosZero, high |-> LayoutNum(length), reach |-> LayoutNum(length), inner |-> Absent, crossing |-> Absent, place |-> [axis |-> i, from |-> from, length |-> length, isBack |-> ends[1] \in {N("right"), N("bottom")}]]
PointerTimeline_new(s, this, a) ==
  LET root == WebDocumentElement(s, WebPage(s).document)
      source == WebFieldOr(a[1], "source", root)
  IN Ok(TimelineMade(s, this, [doc |-> IF source = Null THEN WebPage(s).document ELSE O(s, source).slots.doc, kind |-> "given", given |-> source, axis |-> a[1]["axis"].value]), this)
PointerTimeline_get_source(s, this) ==
  LET slots == O(s, this).slots
      got == ViewOf(s, slots.doc)
      ups == SelectSeq(Tail(LayoutUps(s, slots.from.node)), LAMBDA node : TimelineFrags(got, node) # <<>>)
  IN CASE slots.kind = "given" -> Ok(s, slots.given) [] slots.kind = "self" -> Ok(s, slots.from.node) [] slots.kind = "root" -> Ok(s, WebDocumentElement(s, slots.doc))
       [] OTHER -> Ok(got.s, IF ups = <<>> THEN Null ELSE ups[1])
PointerTimeline_get_axis(s, this) == Ok(s, Str(O(s, this).slots.axis))
ViewTimeline_get_subject(s, this) == Ok(s, O(s, this).slots.from.node)
TimelineOffset(s, this, key) ==
  LET shot == O(s, this).slots.shot
      made == TimelineUnit(s, shot[key], N("px"))
  IN IF shot = Absent THEN Ok(s, Null) ELSE Ok(made.s, made.v)
ViewTimeline_get_startOffset(s, this) == TimelineOffset(s, this, "low")
ViewTimeline_get_endOffset(s, this) == TimelineOffset(s, this, "high")

\* The attachment range of an animation, as the text of a value of animation-range-start or -end, or Empty.
TimelineRangeGiven(s, v, name) ==
  LET isRecord == "type" \notin DOMAIN v
      isText == IF isRecord THEN FALSE ELSE v.type = "string"
      isWord == IF isRecord \/ isText THEN FALSE ELSE O(s, v).slots.iface = "CSSKeywordValue"
      range == WebFieldOr(v, "rangeName", Null)
      hasOffset == IF isRecord THEN "offset" \in DOMAIN v ELSE TRUE
      text == CASE isRecord -> (IF range = Null THEN <<>> ELSE range.value \o <<32>>) \o (IF hasOffset THEN TypedText(s, v["offset"]) ELSE <<>>)
                [] isText -> v.value
                [] isWord -> O(s, v).slots.value
                [] OTHER -> TypedText(s, v)
      ts == CssTokensOf(text)
      only == CssOnlyProperty(name, CssNoSpace(ts))
  IN IF isWord /\ text # N("normal") THEN Empty ELSE IF ~hasOffset /\ range = Null THEN Empty
     ELSE IF Len(CssCommas(ts)) # 1 \/ CssHasSubstitution(ts) \/ only = Absent THEN Empty ELSE IF only \in WebStyleWide THEN Empty ELSE only
TimelineRangeShown(s, text, isStart) ==
  LET edge == TimelineEdge(text, isStart)
      token == CssTokensOf(edge.at)[1]
      tree == IF token.t = "function" THEN CssSimplified(CssMathOf(token, "percentage"), <<>>) ELSE [k |-> "none"]
      isOne == IF tree.k = "num" THEN tree.unit # Absent ELSE FALSE
      offset == IF isOne THEN TimelineUnit(s, tree.n, IF tree.unit = <<37>> THEN N("percent") ELSE tree.unit) ELSE TypedOfToken(s, token, N("percent"))
      made == WebRecord(offset.s, <<<<SV("rangeName"), IF edge.name = <<>> THEN Null ELSE Str(edge.name)>>, <<SV("offset"), offset.v>>>>)
  IN IF text = N("normal") THEN Ok(s, SV("normal")) ELSE Ok(made.s, made.v)
\* Sets the ends of an animation's range, which the next frame aligns it with.
TimelineRanged(s, anim, fields) ==
  LET s1 == MotionKept(s, anim, fields)
      line == O(s, anim).slots.timeline
  IN IF ~TimelineIsFinite(s, line) THEN s1 ELSE LET got == ViewOf(s1, O(s, line).slots.doc) IN WebFrameLater(MotionKept(got.s, anim, TimelineReached(got, anim)))
Animation_get_rangeStart(s, this) == LET t == MotionFlushed(s, this) IN TimelineRangeShown(t, O(t, this).slots.rangeStart, TRUE)
Animation_get_rangeEnd(s, this) == LET t == MotionFlushed(s, this) IN TimelineRangeShown(t, O(t, this).slots.rangeEnd, FALSE)
Animation_set_rangeStart(s, this, v) ==
  LET text == TimelineRangeGiven(s, v, N("animation-range-start")) IN IF text = Empty THEN ThrowTypeError(s) ELSE Ok(MotionFixed(TimelineRanged(MotionFlushed(s, this), this, [rangeStart |-> text]), this, {"rangeStart"}), Undefined)
Animation_set_rangeEnd(s, this, v) ==
  LET text == TimelineRangeGiven(s, v, N("animation-range-end")) IN IF text = Empty THEN ThrowTypeError(s) ELSE Ok(MotionFixed(TimelineRanged(MotionFlushed(s, this), this, [rangeEnd |-> text]), this, {"rangeEnd"}), Undefined)

\* Keyframe offsets: a Number, Absent for null, Empty where it isn't valid, or a spot, whose name is that of a range
\* and whose at is a share of it.
TimelineIsSpot(offset) == IF offset = Absent THEN FALSE ELSE "at" \in DOMAIN offset
TimelineKey(s, v) ==
  LET isRecord == "type" \notin DOMAIN v
      Share(value) == LET n == TypedIn(s, value, N("percent")) IN IF ~TypedFits(s, value, "percent", FALSE) \/ n = Absent THEN Empty ELSE NumDiv(n, TimelineHundred)
      name == IF WebFieldOr(v, "rangeName", Null) = Null THEN <<>> ELSE v["rangeName"].value
      own == IF "offset" \in DOMAIN v THEN Share(v["offset"]) ELSE Empty
      ts == CssNoSpace(CssTokensOf(v.value))
      isNamed == Len(ts) = 2 /\ ts[1].t = "ident"
      Read(token) ==
        LET tree == IF token.t = "function" THEN CssMathOf(token, "percentage") ELSE Absent
            node == CssSimplified(tree, CssAbsolute)
        IN CASE token.t = "percentage" -> NumDiv(StrToNum(token.raw), TimelineHundred)
             [] token.t = "number" -> IF isNamed THEN Empty ELSE StrToNum(token.raw)
             [] tree = Absent -> Empty
             [] node.k # "num" -> Empty
             [] node.unit = <<37>> -> NumDiv(node.n, TimelineHundred)
             [] node.unit = <<>> /\ ~isNamed -> node.n
             [] OTHER -> Empty
      Spot(range, at) == IF at = Empty \/ range \notin TimelineNames THEN Empty ELSE [name |-> range, at |-> at]
  IN IF v = Null THEN Absent
     ELSE IF isRecord THEN IF name = <<>> THEN own ELSE Spot(name, own)
     ELSE IF v.type = "number" THEN v.value
     ELSE IF v.type # "string" THEN IF TypedFits(s, v, "percent", FALSE) THEN Share(v) ELSE IF TypedIsPure(s, v) THEN O(s, v).slots.value ELSE Empty
     ELSE IF isNamed THEN Spot(WebLower(ts[1].v), Read(ts[2]))
     ELSE IF Len(ts) # 1 THEN Empty ELSE IF ts[1].t = "ident" THEN IF WebLower(ts[1].v) = N("from") THEN PosZero ELSE IF WebLower(ts[1].v) = N("to") THEN OneNum ELSE Empty ELSE Read(ts[1])
\* Where a spot is in the range of an effect's animation, or Absent.
TimelineSpot(s, anim, spot) ==
  LET slots == O(s, anim).slots
      shot == O(s, slots.timeline).slots.shot
      range == TimelineRange(shot, spot.name)
      at == TimelineAt(shot, NumAdd(range[1], NumMul(spot.at, NumSub(range[2], range[1]))))
  IN IF anim = Null THEN Absent ELSE IF ~TimelineIsFinite(s, slots.timeline) THEN Absent ELSE IF shot = Absent THEN Absent ELSE IF range = Absent \/ slots.span[1] = slots.span[2] THEN Absent
     ELSE NumDiv(TimelineBent(slots, NumSub(at, slots.span[1])), NumSub(slots.span[2], slots.span[1]))
TimelineShownKey(s, offset) ==
  LET unit == TimelineUnit(s, NumMul(offset.at, TimelineHundred), N("percent"))
      made == WebRecord(unit.s, <<<<SV("rangeName"), Str(offset.name)>>, <<SV("offset"), unit.v>>>>)
  IN IF TimelineIsSpot(offset) THEN made ELSE [s |-> s, v |-> MotionNumber(offset)]

\* Timelines that styles make (Scroll-driven Animations 1). An animation's course is the text of its item of
\* animation-timeline. Until a frame finds the timeline that a course names, its animation has an inactive one that
\* script sees as null.
TimelineKept(s, iface, slots) ==
  LET made == WebAlloc(s, iface, slots @@ [TimelineStart EXCEPT !.isOwn = TRUE]) IN
  [s |-> SetWebState(made.s, [timelines |-> Append(WebState(s).timelines, made.v)]), v |-> made.v]
\* Has the frames sample a timeline that an animation uses again.
TimelineListed(s, line) ==
  LET list == WebState(s).timelines IN
  [s |-> IF line \in Range(list) THEN s ELSE SetSlots(SetWebState(s, [timelines |-> Append(list, line)]), line, [isFresh |-> TRUE]), v |-> line]
TimelineDeferred(s, doc) ==
  LET made == WebAlloc(s, "ScrollTimeline", [doc |-> doc, kind |-> "none", isOwn |-> TRUE] @@ TimelineStart)
      kept == WebSlotOr(s, doc, "deferred", Absent)
  IN IF kept # Absent THEN TimelineListed(s, kept) ELSE TimelineListed(WebRemember(made.s, doc, [deferred |-> made.v]), made.v)
TimelineAxes == {N("block"), N("inline"), N("x"), N("y")}
TimelineCoursed(s, target, item) ==
  LET doc == O(s, target.node).slots.doc
      part == item[1]
      words == [i \in DOMAIN part.args |-> CssText(<<part.args[i]>>)] \o <<>>
      axes == SelectSeq(words, LAMBDA word : word \in TimelineAxes)
      others == SelectSeq(words, LAMBDA word : word \notin TimelineAxes)
      isPointer == part.v = N("pointer")
      axis == IF axes # <<>> THEN axes[1] ELSE IF isPointer THEN N("inline") ELSE N("block")
      kind == IF others = <<>> THEN IF isPointer THEN "self" ELSE "nearest" ELSE IF others[1] = N("root") THEN "root" ELSE IF others[1] = N("self") THEN "self" ELSE "nearest"
      inset == IF others = <<>> THEN <<N("auto"), N("auto")>> ELSE <<others[1], others[Len(others)]>>
  IN IF part = CssWord(N("none")) THEN [s |-> s, v |-> Null] ELSE IF part.t # "function" THEN TimelineDeferred(s, doc)
     ELSE IF part.v \in {N("scroll"), N("pointer")} THEN TimelineKept(s, IF isPointer THEN "PointerTimeline" ELSE "ScrollTimeline", [doc |-> doc, from |-> target, axis |-> axis, kind |-> kind]) ELSE TimelineKept(s, "ViewTimeline", [doc |-> doc, from |-> target, axis |-> axis, inset |-> inset])
\* Brings a CSS animation's timeline and range up to its style, but for what script has set.
TimelineRestyled(s, anim, target, item, ranges) ==
  LET slots == O(s, anim).slots
      course == CssText(item)
      page == Document_get_timeline(s, O(s, target.node).slots.doc)
      line == IF course = N("auto") THEN [s |-> page.s, v |-> Val(page)] ELSE TimelineCoursed(s, target, item)
      s1 == IF slots.course = course THEN s ELSE IF "timeline" \in slots.fixed THEN MotionKept(s, anim, [course |-> course]) ELSE MotionSetTimeline(SetSlots(line.s, anim, [course |-> course]), anim, line.v)
  IN MotionKept(s1, anim, [name \in DOMAIN ranges \ slots.fixed |-> ranges[name]])

\* The timelines that a target defines, each [name, iface, axis, inset], of which the first of a name counts.
TimelineIsNamed(block) == \E i \in DOMAIN block : LET name == block[i].name IN FetchStarts(name, N("scroll-timeline")) \/ FetchStarts(name, N("view-timeline")) \/ FetchStarts(name, N("pointer-timeline")) \/ name = N("timeline-scope")
\* The tree whose styles give a target a property, which scopes the names in it (CSS Scoping 1 §3.5).
TimelineTree(s, cx, target, name) ==
  LET candidates == CssCandidates(CssMatchesOf(s, cx, target), {name})
      depth == CssDepth(s, target.node) - candidates[1].depth
      shadow == WebShadowOf(s, target.node)
      slot == WebLink(s, target.node, "assigned")
  IN IF candidates = <<>> THEN WebRoot(s, target.node) ELSE IF depth >= 0 THEN MotionTrees(s, target.node)[depth + 1] ELSE IF shadow = Null THEN WebRoot(s, slot) ELSE shadow
TimelineDefined(s, cx, target) ==
  LET Of(name) == MotionItems(s, cx, target, name)
      Named(prefix, iface) ==
        LET names == Of(prefix \o N("-name"))
            tree == TimelineTree(s, cx, target, prefix \o N("-name"))
            axes == Of(prefix \o N("-axis"))
            insets == IF iface = "ViewTimeline" THEN Of(N("view-timeline-inset")) ELSE <<<<CssWord(N("auto"))>>>>
            One(i) ==
              LET inset == MotionItem(insets, i) IN
              IF names[i] = <<CssWord(N("none"))>> THEN <<>>
              ELSE <<[name |-> names[i][1].v, tree |-> tree, iface |-> iface, axis |-> CssText(MotionItem(axes, i)), inset |-> <<CssText(<<inset[1]>>), CssText(<<inset[Len(inset)]>>)>>]>>
        IN Reverse(ConcatMap([i \in DOMAIN names |-> i], One))
  IN Named(N("scroll-timeline"), "ScrollTimeline") \o Named(N("view-timeline"), "ViewTimeline") \o Named(N("pointer-timeline"), "PointerTimeline")
\* What each target of a document that has such styles defines and scopes, in tree order.
TimelineTargets(s, cx, root) ==
  LET named == MotionNarrowed(cx, TimelineIsNamed)
      Main(node) == [node |-> node, pseudo |-> <<>>]
      Targets(node) ==
        LET list == MotionTargets(s, named, node, MotionIsNamed) IN
        IF ~WebIs(s, node, "Element") THEN <<>> ELSE IF TimelineIsNamed(CssInlineOf(s, node)) /\ Main(node) \notin Range(list) THEN <<Main(node)>> \o list ELSE list
      Of(target) == [target |-> target, lines |-> TimelineDefined(s, cx, target), scope |-> CssComputed(s, cx, target, N("timeline-scope"))]
      all == ConcatMap(WebIncludingDescendants(s, root), Targets)
  IN SelectSeq([i \in DOMAIN all |-> Of(all[i])] \o <<>>, LAMBDA one : one.lines # <<>> \/ one.scope # N("none"))
\* The target and definition that a name gives an element, or Absent.
TimelineNamed(s, known, target, tree, name) ==
  LET At(of) == SelectSeq(known, LAMBDA one : one.target = of)
      trees == Range(MotionTrees(s, tree))
      Holds(one) == SelectSeq(one.lines, LAMBDA line : line.name = name /\ line.tree \in trees)
      IsScope(of) == LET own == At(of) IN IF own = <<>> THEN FALSE ELSE own[1].scope = N("all") \/ name \in {CssRawText(CssTrim(part)) : part \in Range(CssCommas(CssTokensOf(own[1].scope)))}
      ups == TimelineUps(s, target)
      defining == SelectSeq(known, LAMBDA one : Holds(one) # <<>>)
      Found(one) == [target |-> one.target, line |-> Holds(one)[1]]
      \* Those under an element that no scope between hides from it.
      Under(of) ==
        LET IsIn(one) ==
              LET path == TimelineUps(s, one.target)
                  at == {i \in DOMAIN path : path[i] = of}
              IN IF at = {} THEN FALSE ELSE LET top == CHOOSE i \in at : TRUE IN top > 1 /\ \A i \in 1..(top - 1) : ~IsScope(path[i])
        IN SelectSeq(defining, IsIn)
      stops == {i \in DOMAIN ups : i = Len(ups) \/ IsScope(ups[i]) \/ (IF At(ups[i]) = <<>> THEN FALSE ELSE Holds(At(ups[i])[1]) # <<>>)}
      stop == ups[CHOOSE i \in stops : \A j \in stops : i <= j]
      own == At(stop)
      isOwn == IF own = <<>> THEN FALSE ELSE Holds(own[1]) # <<>>
      under == Under(stop)
  IN IF isOwn THEN Found(own[1]) ELSE IF under = <<>> THEN Absent ELSE Found(under[Len(under)])
TimelineUps(s, target) == LET up == CssParentOf(s, target) IN <<target>> \o (IF up = Absent THEN <<>> ELSE TimelineUps(s, up))
\* The timeline of a definition, which its element keeps for as long as it has the name.
TimelineHeld(s, found) ==
  LET target == found.target
      line == found.line
      key == <<target.pseudo, line.iface, line.name>>
      held == WebSlotOr(s, target.node, "lines", <<>>)
      kept == held[key]
      slots == [doc |-> O(s, target.node).slots.doc, from |-> target, kind |-> IF line.iface = "ViewTimeline" THEN "nearest" ELSE "self", axis |-> line.axis, inset |-> line.inset]
      made == TimelineKept(s, line.iface, slots)
  IN IF key \notin DOMAIN held THEN [s |-> WebRemember(made.s, target.node, [lines |-> (key :> made.v) @@ held]), v |-> made.v]
     ELSE TimelineListed(MotionKept(s, kept, slots), kept)
TimelineIsNamedCourse(slots) == slots.class = "animation" /\ FetchStarts(slots.course, <<45, 45>>) /\ "timeline" \notin slots.fixed
\* Finds the timelines of the CSS animations that name theirs, and lets go of those that styles no longer use.
TimelineLinked(s) ==
  LET wanted == SelectSeq(WebState(s).owned, LAMBDA anim : TimelineIsNamedCourse(O(s, anim).slots))
      docs == WebUnique([i \in DOMAIN wanted |-> O(s, O(s, wanted[i]).slots.owner.node).slots.doc] \o <<>>, 1, <<>>)
      Doc(acc, doc) ==
        LET styled == MotionStyled(acc, doc)
            root == WebDocumentElement(styled, doc)
            ready == CssReadyFor(styled, root, LayoutTrees(styled, root))
            known == TimelineTargets(ready.s, ready.cx, root)
            Link(t, anim) ==
              LET slots == O(t, anim).slots
                  found == TimelineNamed(ready.s, known, slots.owner, TimelineTree(ready.s, ready.cx, slots.owner, N("animation-timeline")), slots.course)
                  line == IF found = Absent THEN TimelineDeferred(t, doc) ELSE TimelineHeld(t, found)
              IN IF slots.owner = Absent THEN t ELSE IF ~TimelineIsNamedCourse(slots) \/ O(t, slots.owner.node).slots.doc # doc THEN t ELSE MotionSetTimeline(line.s, anim, line.v)
        IN IF root = Null THEN styled ELSE WebFold(Link, ready.s, WebState(ready.s).owned)
      done == WebFold(Doc, s, SelectSeq(docs, LAMBDA doc : WebIsActive(s, doc)))
      used == {O(done, anim).slots.timeline : anim \in Range(WebState(done).owned) \cup Range(WebState(done).moving)}
      list == SelectSeq(WebState(done).timelines, LAMBDA one : ~O(done, one).slots.isOwn \/ one \in used)
  IN IF list = WebState(done).timelines THEN done ELSE SetWebState(done, [timelines |-> list])
\* A keyframe selector's offset.
TimelineKeyOf(text) ==
  LET at == WebFirstOf(text, {32}, 1)
      Share(units) == NumDiv(StrToNum(SubSeq(units, 1, Len(units) - 1)), TimelineHundred)
  IN IF at > Len(text) THEN Share(text) ELSE [name |-> SubSeq(text, 1, at - 1), at |-> Share(SubSeq(text, at + 1, Len(text)))]
