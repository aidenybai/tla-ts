\* Web Animations: the timing of animations and their effects. A time is a Number of milliseconds, or Absent where
\* it's unresolved. The agent's moving holds the animations that aren't idle, in the order that they were made, and
\* its frameAt the time of the last frame, which every timeline shows until the next one.

\* Timelines (Web Animations §4.3).
MotionClock(s) ==
  LET state == WebState(s)
      at == state.time - (state.time % 16)
  IN IF at <= state.frameAt THEN s ELSE SetWebState(s, (IF state.moving = <<>> THEN <<>> ELSE [layouts |-> <<>>]) @@ [frameAt |-> at])
MotionPageTime(s, id) == LET now == WebState(s).frameAt - WebPageAt(s, id).born IN NumFromInt(IF now < 0 THEN 0 ELSE now)
MotionNow(s, timeline) ==
  LET slots == O(s, timeline).slots
      id == WebPageOf(s, slots.doc)
  IN IF timeline = Null THEN Absent ELSE IF TimelineIsFinite(s, timeline) THEN IF slots.shot = Absent THEN Absent ELSE slots.shot.time ELSE IF id = 0 THEN Absent ELSE NumSub(MotionPageTime(s, id), slots.origin)
MotionNumber(time) == IF time = Absent THEN Null ELSE Num(time)
Document_get_timeline(s, this) == WebSame(s, this, "timeline", "DocumentTimeline", [origin |-> PosZero, doc |-> this])
DocumentTimeline_new(s, this, a) == Ok(SetSlots(s, this, [origin |-> a[1]["originTime"].value, doc |-> WebPage(s).document]), this)
AnimationTimeline_get_currentTime(s, this) == LET made == TimelineNumber(TourRead(s, "a timeline's time"), this, MotionNow(s, this)) IN Ok(made.s, made.v)
AnimationTimeline_get_duration(s, this) == LET made == TimelineNumber(s, this, IF TimelineIsFinite(s, this) THEN TimelineHundred ELSE Absent) IN Ok(made.s, made.v)

\* The timing model of an effect (§4.5 to §4.8), whose times are Numbers and whose automatic duration is Absent.
MotionTimingStart ==
  [delay |-> PosZero, endDelay |-> PosZero, fill |-> N("auto"), iterationStart |-> PosZero, iterations |-> OneNum, duration |-> Absent, direction |-> N("normal"),
   easing |-> N("linear"), playbackRate |-> OneNum]
MotionDuration(t) == IF t.duration = Absent THEN PosZero ELSE t.duration
MotionActiveTime(t) == IF "active" \in DOMAIN t THEN t.active ELSE IF NumIsZero(MotionDuration(t)) \/ NumIsZero(t.iterations) THEN PosZero ELSE NumMul(MotionDuration(t), t.iterations)
MotionEnd(t) == MathMax2(NumAdd(NumAdd(t.delay, MotionActiveTime(t)), t.endDelay), PosZero)
MotionPhase(t, local, isBackwards, isInclusive) ==
  LET first == MathMax2(MathMin2(t.delay, MotionEnd(t)), PosZero)
      last == MathMax2(MathMin2(NumAdd(t.delay, MotionActiveTime(t)), MotionEnd(t)), PosZero)
  IN CASE local = Absent -> "idle"
       [] NumLess(local, first) \/ (isBackwards /\ ~isInclusive /\ local = first) -> "before"
       [] NumLess(last, local) \/ (~isBackwards /\ ~isInclusive /\ local = last) -> "after"
       [] OTHER -> "active"
MotionFill(t) == IF t.fill = N("auto") THEN N("none") ELSE t.fill
\* Where an effect is at a local time: its phase, active time, simple progress, iteration and progress.
MotionPlace(t, local, isBackwards, isInclusive) ==
  LET phase == MotionPhase(t, local, isBackwards, isInclusive)
      elapsed == NumSub(local, t.delay)
      length == MotionActiveTime(t)
      active == CASE phase = "before" /\ MotionFill(t) \in {N("backwards"), N("both")} -> MathMax2(elapsed, PosZero)
                  [] phase = "active" -> elapsed
                  [] phase = "after" /\ MotionFill(t) \in {N("forwards"), N("both")} -> MathMax2(MathMin2(elapsed, length), PosZero)
                  [] OTHER -> Absent
      whole == NumAdd(IF NumIsZero(MotionDuration(t)) THEN IF phase = "before" THEN PosZero ELSE t.iterations ELSE IF active = length /\ NumIsFinite(length) THEN t.iterations ELSE IF NumIsFinite(MotionDuration(t)) THEN NumDiv(active, MotionDuration(t)) ELSE PosZero, t.iterationStart)
      rest == NumRem(IF whole = PosInf THEN t.iterationStart ELSE whole, OneNum)
      isFull == NumIsZero(rest) /\ phase \in {"active", "after"} /\ active = length /\ ~NumIsZero(t.iterations)
      simple == IF isFull THEN OneNum ELSE rest
      index == IF phase = "after" /\ t.iterations = PosInf THEN PosInf ELSE IF isFull THEN NumSub(MathFloor(whole), OneNum) ELSE MathFloor(whole)
      turn == IF t.direction = N("alternate-reverse") THEN NumAdd(index, OneNum) ELSE index
      isForwards == CASE t.direction = N("normal") -> TRUE [] t.direction = N("reverse") -> FALSE [] OTHER -> index = PosInf \/ NumIsZero(NumRem(turn, NumFromInt(2)))
      directed == IF isForwards THEN simple ELSE NumSub(OneNum, simple)
      isBefore == (phase = "before" /\ isForwards) \/ (phase = "after" /\ ~isForwards)
  IN IF active = Absent THEN [phase |-> phase, active |-> Absent, index |-> Absent, progress |-> Absent, isBefore |-> FALSE]
     ELSE [phase |-> phase, active |-> active, index |-> index, progress |-> MotionEase(t.easing, directed, isBefore), isBefore |-> isBefore]

\* Easing functions (CSS Easing 2). An easing is the text that its value serializes to.
\* An easing's text, or Absent. It's the canonical one unless that would round its numbers.
MotionEasing(units) ==
  LET ts == CssTokensOf(units)
      Parts(text) == CssPartsOfText(N("animation-timing-function"), text)
      shown == MotionEasingShown(units)
  IN IF Len(CssCommas(ts)) # 1 \/ CssHasSubstitution(ts) \/ shown = Absent THEN Absent ELSE IF shown \in WebStyleWide THEN Absent ELSE IF Parts(shown) = Parts(units) THEN shown ELSE WebLower(CssRawText(CssTrim(ts)))
MotionEasingShown(units) ==
  LET ts == CssTokensOf(units)
      got == WebStyleValue(N("animation-timing-function"), ts)
  IN IF got = Absent THEN Absent ELSE got[1].value
MotionCurves ==
  (N("ease") :> <<25, 10, 25, 100>>) @@ (N("ease-in") :> <<42, 0, 100, 100>>) @@ (N("ease-out") :> <<0, 0, 58, 100>>) @@ (N("ease-in-out") :> <<42, 0, 58, 100>>)
MotionEase(easing, x, isBefore) ==
  LET part == CssPartsOfText(N("animation-timing-function"), easing)[1]
      curve == [i \in 1..4 |-> NumDiv(NumFromInt(MotionCurves[easing][i]), NumFromInt(100))]
      name == WebLower(part.v)
      Number(i) == LET arg == part.args[i] IN IF arg.t = "math" THEN CssSimplified(arg.tree, CssAbsolute).n ELSE arg.n
      word == IF Len(part.args) > 1 THEN part.args[3].v ELSE N("end")
  IN CASE easing = N("linear") -> x
       [] easing \in DOMAIN MotionCurves -> MotionBezier(curve[1], curve[2], curve[3], curve[4], x)
       [] easing = N("step-start") -> MotionSteps(1, N("start"), x, isBefore)
       [] easing = N("step-end") -> MotionSteps(1, N("end"), x, isBefore)
       [] name = N("cubic-bezier") -> MotionBezier(Number(1), Number(3), Number(5), Number(7), x)
       [] name = N("steps") -> MotionSteps(NumToInt(Number(1)), word, x, isBefore)
       [] OTHER -> MotionLinear(MotionStops(part.args), x)
MotionSteps(count, word, x, isBefore) ==
  LET scaled == NumMul(x, NumFromInt(count))
      isEarly == word \in {N("start"), N("jump-start"), N("jump-both")}
      reached == NumToInt(MathFloor(scaled)) + (IF isEarly THEN 1 ELSE 0) - (IF isBefore /\ NumIsZero(NumRem(scaled, OneNum)) THEN 1 ELSE 0)
      jumps == CASE word = N("jump-none") -> count - 1 [] word = N("jump-both") -> count + 1 [] OTHER -> count
      least == IF ~NumLess(x, PosZero) /\ reached < 0 THEN 0 ELSE reached
      most == IF ~NumLess(OneNum, x) /\ least > jumps THEN jumps ELSE least
  IN NumDiv(NumFromInt(most), NumFromInt(jumps))
\* A cubic curve from (0, 0) to (1, 1), whose ends go on in straight lines.
MotionBezier(x1, y1, x2, y2, x) ==
  LET three == NumFromInt(3)
      At(p1, p2, at) ==
        LET left == NumSub(OneNum, at) IN
        NumAdd(NumAdd(NumMul(NumMul(NumMul(three, p1), at), NumMul(left, left)), NumMul(NumMul(NumMul(three, p2), left), NumMul(at, at))), NumMul(at, NumMul(at, at)))
      Halve(range, step) ==
        LET middle == NumDiv(NumAdd(range[1], range[2]), NumFromInt(2))
            along == At(x1, x2, middle)
        IN IF along = x THEN <<middle, middle>> ELSE IF NumLess(along, x) THEN <<middle, range[2]>> ELSE <<range[1], middle>>
      found == WebFold(Halve, <<PosZero, OneNum>>, [i \in 1..50 |-> i])
      Along(rise, run) == NumMul(x, NumDiv(rise, run))
      Back(rise, run) == NumAdd(OneNum, NumMul(NumSub(x, OneNum), NumDiv(rise, run)))
      IsUp(n) == NumLess(PosZero, n)
      restX == NumSub(OneNum, x2)
      lastX == NumSub(OneNum, x1)
  IN CASE NumIsZero(x) \/ x = OneNum -> x
       [] NumLess(x, PosZero) -> IF IsUp(x1) THEN Along(y1, x1) ELSE IF NumIsZero(y1) /\ IsUp(x2) THEN Along(y2, x2) ELSE IF NumIsZero(y1) /\ NumIsZero(y2) THEN x ELSE PosZero
       [] NumLess(OneNum, x) -> IF IsUp(restX) THEN Back(NumSub(OneNum, y2), restX) ELSE IF y2 = OneNum /\ IsUp(lastX) THEN Back(NumSub(OneNum, y1), lastX) ELSE IF y2 = OneNum /\ y1 = OneNum THEN x ELSE OneNum
       [] OTHER -> At(y1, y2, NumDiv(NumAdd(found[1], found[2]), NumFromInt(2)))
\* The points of a linear(), as [x, y], where an input that isn't given is spread between its neighbours.
MotionStops(args) ==
  LET Split(acc, part) == IF part = CssChar(44) THEN Append(acc, <<>>) ELSE [acc EXCEPT ![Len(acc)] = Append(@, IF part.t = "math" THEN LET node == CssSimplified(part.tree, CssAbsolute) IN CssNumberOf(node.n, IF node.unit = Absent THEN <<>> ELSE node.unit) ELSE part)]
      items == WebFold(Split, <<<<>>>>, args)
      hundred == NumFromInt(100)
      Of(item) ==
        LET height == SelectSeq(item, LAMBDA part : part.unit = <<>>)[1].n
            shares == SelectSeq(item, LAMBDA part : part.unit # <<>>)
        IN IF shares = <<>> THEN <<[x |-> Absent, y |-> height]>> ELSE [i \in DOMAIN shares |-> [x |-> NumDiv(shares[i].n, hundred), y |-> height]]
      given == ConcatMap(items, Of)
      ended == [i \in DOMAIN given |-> IF given[i].x # Absent THEN given[i] ELSE IF i = 1 THEN [given[i] EXCEPT !.x = PosZero] ELSE IF i = Len(given) THEN [given[i] EXCEPT !.x = OneNum] ELSE given[i]] \o <<>>
      Rise(acc, stop) == Append(acc, IF stop.x = Absent \/ acc = <<>> THEN stop ELSE LET known == SelectSeq(acc, LAMBDA one : one.x # Absent) IN IF known = <<>> THEN stop ELSE [stop EXCEPT !.x = MathMax2(@, known[Len(known)].x)])
      risen == WebFold(Rise, <<>>, ended)
      spread == MotionOffsets([i \in DOMAIN risen |-> risen[i].x])
  IN [i \in DOMAIN risen |-> [x |-> spread[i], y |-> risen[i].y]] \o <<>>
MotionLinear(stops, x) ==
  LET count == Len(stops)
      below == {i \in 1..count : ~NumLess(x, stops[i].x)}
      at == IF below = {} THEN 1 ELSE CHOOSE i \in below : \A j \in below : j <= i
      first == IF at = count THEN count - 1 ELSE at
      one == stops[first]
      two == stops[first + 1]
  IN IF count = 1 THEN stops[1].y ELSE IF one.x = two.x THEN IF NumLess(x, one.x) THEN one.y ELSE two.y
     ELSE NumAdd(one.y, NumMul(NumDiv(NumSub(x, one.x), NumSub(two.x, one.x)), NumSub(two.y, one.y)))

\* The current time of an animation (§4.4.1), without its hold time where the finished state asks for that.
MotionTimeOf(s, anim, isHeld) ==
  LET slots == O(s, anim).slots
      now == MotionNow(s, slots.timeline)
  IN IF isHeld /\ slots.hold # Absent THEN slots.hold ELSE IF now = Absent \/ slots.start = Absent THEN Absent ELSE NumAdd(NumMul(NumSub(now, slots.start), slots.rate), PosZero)
MotionTime(s, anim) == MotionTimeOf(s, anim, TRUE)
MotionRate(slots) == IF slots.nextRate = Absent THEN slots.rate ELSE slots.nextRate
MotionReach(s, anim) == LET effect == O(s, anim).slots.effect IN IF effect = Null THEN PosZero ELSE MotionEnd(MotionTimingOf(s, anim))
MotionState(s, anim) ==
  LET slots == O(s, anim).slots
      time == MotionTime(s, anim)
      rate == MotionRate(slots)
      isDone == (NumLess(PosZero, rate) /\ ~NumLess(time, MotionReach(s, anim))) \/ (NumLess(rate, PosZero) /\ ~NumLess(PosZero, time))
  IN CASE time = Absent /\ slots.start = Absent /\ slots.pending = "none" -> "idle"
       [] slots.pending = "pause" \/ (slots.start = Absent /\ slots.pending # "play") -> "paused"
       [] time # Absent /\ (IF time = Absent THEN FALSE ELSE isDone) -> "finished"
       [] OTHER -> "running"
MotionPlaceOf(s, anim, isInclusive) ==
  LET slots == O(s, anim).slots IN MotionPlace(MotionTimingOf(s, anim), TimelineBent(slots, MotionTime(s, anim)), NumLess(slots.rate, PosZero), isInclusive \/ TimelineIsAtEdge(s, anim))
\* Whether an animation's effect is current, and whether it's in effect (§4.5.5).
MotionIsCurrent(s, anim) ==
  LET slots == O(s, anim).slots
      phase == MotionPlaceOf(s, anim, FALSE).phase
  IN \/ phase = "active" /\ MotionState(s, anim) # "finished"
     \/ phase = "before" /\ NumLess(PosZero, slots.rate)
     \/ phase = "after" /\ NumLess(slots.rate, PosZero)
     \/ TimelineIsFinite(s, slots.timeline) /\ MotionState(s, anim) # "idle"
MotionIsInEffect(s, anim) == MotionPlaceOf(s, anim, FALSE).active # Absent
MotionIsRelevant(s, anim) == LET slots == O(s, anim).slots IN slots.effect # Null /\ slots.replace # "removed" /\ (IF slots.effect = Null THEN FALSE ELSE MotionIsCurrent(s, anim) \/ MotionIsInEffect(s, anim))

\* Making an animation. Its class is "script", "animation" for a CSS animation or "transition", and its owner is
\* the [node, pseudo] whose style made it, or Absent.
MotionPromise(s, anim) == WebInPage(s, WebHomeOf(s, anim), StreamNewPromise)
MotionStart == [effect |-> Null, timeline |-> Null, start |-> Absent, hold |-> Absent, previous |-> Absent, rate |-> OneNum, nextRate |-> Absent, pending |-> "none", due |-> Absent, replace |-> "active",
                id |-> <<>>, isNotifying |-> FALSE, class |-> "script", owner |-> Absent, name |-> <<>>, place |-> 0, seen |-> MotionUnseen,
                fixed |-> {}, isMoving |-> FALSE, on |-> Null, told |-> Null, made |-> Null, easing |-> <<>>, mode |-> <<>>, to |-> Absent, first |-> Absent, factor |-> OneNum, isAuto |-> FALSE, span |-> TimelineWhole, rangeStart |-> N("normal"), rangeEnd |-> N("normal"), rangeCenter |-> N("normal"), bend |-> Absent, course |-> N("auto")]
MotionMade(s, anim) ==
  LET order == WebNextId(s)
      s1 == SetSlots(order.s, anim, MotionStart @@ [order |-> order.v])
      ready == MotionPromise(s1, anim)
      finished == MotionPromise(ready.s, anim)
  IN StreamResolve(SetSlots(finished.s, anim, [ready |-> ready.v, finished |-> finished.v]), ready.v, anim)
\* Keeps an animation among those that move until it's idle.
MotionTracked(s, anim) ==
  LET moving == WebState(s).moving
      order == O(s, anim).slots.order
      isIdle == MotionState(s, anim) = "idle"
      before == SelectSeq(moving, LAMBDA one : one # anim /\ O(s, one).slots.order < order)
      after == SelectSeq(moving, LAMBDA one : one # anim /\ O(s, one).slots.order > order)
      s1 == IF isIdle # O(s, anim).slots.isMoving THEN s ELSE WebRemember(SetWebState(s, [moving |-> before \o (IF isIdle THEN <<>> ELSE <<anim>>) \o after]), anim, [isMoving |-> ~isIdle])
  IN MotionListed(s1, anim)
Animation_new(s, this, a) ==
  LET made == MotionMade(s, this)
      page == Document_get_timeline(made, WebPage(made).document)
      timeline == IF Len(a) < 2 THEN Val(page) ELSE IF a[2] = Absent THEN Val(page) ELSE a[2]
      s1 == MotionSetTimeline(page.s, this, timeline)
  IN Ok(MotionSetEffect(s1, this, IF Len(a) < 1 THEN Null ELSE a[1]), this)

\* The procedures of an animation (§4.4), which give the state.
MotionSetTimeline(s, anim, timeline) ==
  LET slots == O(s, anim).slots
      state == MotionState(s, anim)
      time == MotionTime(s, anim)
      end == MotionReach(s, anim)
      share == IF time = Absent THEN Absent ELSE IF NumIsZero(end) THEN PosZero ELSE NumDiv(time, end)
      moved == SetSlots(s, anim, [timeline |-> timeline])
      Shared(t) == LET whole == MotionReach(t, anim) IN IF NumIsFinite(whole) THEN NumMul(share, whole) ELSE PosZero
      free == SetSlots(MotionRated(moved, anim), anim, [isAuto |-> TRUE, start |-> Absent, hold |-> Absent, due |-> Absent])
      bound == CASE state \in {"finished", "running"} -> MotionPend(free, anim, "play")
                 [] state = "paused" /\ share # Absent -> SetSlots(free, anim, [hold |-> Shared(free)])
                 [] OTHER -> free
      next == IF TimelineIsFinite(s, timeline) THEN bound ELSE IF TimelineIsFinite(s, slots.timeline) /\ share # Absent THEN MotionSetTime(moved, anim, Shared(moved)) ELSE moved
  IN IF slots.timeline = timeline THEN s ELSE MotionUpdated(IF O(next, anim).slots.start = Absent THEN next ELSE MotionKept(next, anim, [hold |-> Absent]), anim, FALSE, FALSE)
MotionSetEffect(s, anim, effect) ==
  LET other == IF effect = Null THEN Null ELSE O(s, effect).slots.animation
      old == O(s, anim).slots.effect
      s1 == IF other = Null THEN s ELSE MotionSetEffect(s, other, Null)
      s2 == IF old = Null THEN s1 ELSE SetSlots(s1, old, [animation |-> Null])
      s3 == IF effect = Null THEN s2 ELSE SetSlots(s2, effect, [animation |-> anim])
  IN IF old = effect THEN s ELSE MotionUpdated(SetSlots(s3, anim, [effect |-> effect, made |-> IF effect = O(s, anim).slots.made THEN effect ELSE Null]), anim, FALSE, FALSE)
MotionRated(s, anim) == LET next == O(s, anim).slots.nextRate IN IF next = Absent THEN s ELSE SetSlots(s, anim, [rate |-> next, nextRate |-> Absent])
MotionUnpend(s, anim) == IF O(s, anim).slots.pending = "none" THEN s ELSE StreamResolve(SetSlots(s, anim, [pending |-> "none"]), O(s, anim).slots.ready, anim)
MotionQuietTime(s, anim, time) ==
  LET slots == O(s, anim).slots
      now == MotionNow(s, slots.timeline)
      isHeld == slots.hold # Absent \/ slots.start = Absent \/ now = Absent \/ NumIsZero(slots.rate)
  IN SetSlots(s, anim, (IF isHeld THEN [hold |-> time, start |-> IF now = Absent THEN Absent ELSE slots.start] ELSE [start |-> NumSub(now, NumDiv(time, slots.rate))]) @@ [previous |-> Absent, isAuto |-> FALSE])
MotionSetTime(s, anim, time) ==
  LET s1 == MotionQuietTime(s, anim, time)
      s2 == IF O(s, anim).slots.pending # "pause" THEN s1 ELSE MotionUnpend(SetSlots(MotionRated(s1, anim), anim, [hold |-> time, start |-> Absent]), anim)
  IN MotionUpdated(s2, anim, TRUE, FALSE)
MotionSetStart(s, anim, start) ==
  LET now == MotionNow(s, O(s, anim).slots.timeline)
      s1 == IF now = Absent /\ start # Absent THEN SetSlots(s, anim, [hold |-> Absent]) ELSE s
      before == MotionTime(s1, anim)
      s2 == SetSlots(MotionRated(s1, anim), anim, [start |-> start, isAuto |-> FALSE])
      s3 == IF start = Absent THEN SetSlots(s2, anim, [hold |-> before]) ELSE IF NumIsZero(O(s2, anim).slots.rate) THEN s2 ELSE SetSlots(s2, anim, [hold |-> Absent])
  IN MotionUpdated(MotionUnpend(s3, anim), anim, TRUE, FALSE)
\* An animation without its element takes its place among the others when it first plays again (https://drafts.csswg.org/css-animations-2/#animation-composite-order).
MotionRanked(s, anim) ==
  LET order == WebNextId(s) IN IF WebFlag(s, anim, "isUnlisted") THEN SetSlots(order.s, anim, [order |-> order.v, isUnlisted |-> FALSE]) ELSE s
\* Asks for a pending task, which the next frame runs, and keeps the ready promise of one that it replaces.
MotionPend(given, anim, kind) ==
  LET s == MotionRanked(IF TimelineIsFinite(given, O(given, anim).slots.timeline) THEN WebFrameLater(given) ELSE given, anim)
      made == MotionPromise(s, anim)
  IN IF O(s, anim).slots.pending # "none" THEN SetSlots(s, anim, [pending |-> kind, due |-> Absent]) ELSE SetSlots(made.s, anim, [pending |-> kind, due |-> Absent, ready |-> made.v])
MotionPlay(s, anim, isRewinding) ==
  LET slots == O(s, anim).slots
      rate == MotionRate(slots)
      time == MotionTime(s, anim)
      end == MotionReach(s, anim)
      isForwards == ~NumLess(rate, PosZero)
      isOut == time = Absent \/ (IF time = Absent THEN FALSE ELSE IF isForwards THEN NumLess(time, PosZero) \/ ~NumLess(time, end) ELSE ~NumLess(PosZero, time) \/ NumLess(end, time))
      isFinite == TimelineIsFinite(s, slots.timeline)
      isRewound == isRewinding /\ isOut /\ ~isFinite
      seek == IF isRewound THEN IF isForwards THEN PosZero ELSE end ELSE IF slots.start = Absent /\ time = Absent /\ (~isFinite \/ NumIsZero(rate)) THEN PosZero ELSE Absent
      hold == IF seek # Absent THEN seek ELSE IF isFinite /\ isRewinding THEN time ELSE slots.hold
      isKept == hold = Absent /\ (~isFinite \/ slots.start # Absent) /\ seek = Absent /\ slots.pending # "pause" /\ slots.nextRate = Absent
      held == SetSlots(s, anim, [hold |-> hold, start |-> IF hold = Absent THEN slots.start ELSE Absent, isAuto |-> slots.isAuto \/ (isFinite /\ isRewinding)])
  IN IF isRewound /\ ~isForwards /\ end = PosInf THEN WebThrow(s, "InvalidStateError")
     ELSE IF isKept THEN Ok(MotionUnpendKept(held, anim), Undefined) ELSE Ok(MotionUpdated(MotionPend(held, anim, "play"), anim, FALSE, FALSE), Undefined)
\* A pending task that ends without a new one keeps its promise.
MotionUnpendKept(s, anim) == SetSlots(s, anim, [pending |-> "none"])
MotionPause(s, anim) ==
  LET slots == O(s, anim).slots
      end == MotionReach(s, anim)
      isForwards == ~NumLess(slots.rate, PosZero)
      isFinite == TimelineIsFinite(s, slots.timeline)
      s1 == IF MotionTime(s, anim) # Absent THEN s ELSE IF isFinite THEN SetSlots(s, anim, [isAuto |-> TRUE]) ELSE SetSlots(s, anim, [hold |-> IF isForwards THEN PosZero ELSE end])
  IN IF slots.pending = "pause" \/ MotionState(s, anim) = "paused" THEN Ok(s, Undefined)
     ELSE IF MotionTime(s, anim) = Absent /\ ~isForwards /\ end = PosInf /\ ~isFinite THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(MotionUpdated(MotionPend(s1, anim, "pause"), anim, FALSE, FALSE), Undefined)
\* The end of a frame shows the animations that wait, which start from its time though the next one tells.
MotionShownNow(s) ==
  LET Step(t, anim) == LET slots == O(t, anim).slots IN IF slots.pending = "none" \/ slots.due # Absent \/ TimelineIsFinite(t, slots.timeline) THEN t ELSE SetSlots(t, anim, [due |-> MotionNow(t, slots.timeline)]) IN
  WebFold(Step, s, WebState(s).moving)
\* Runs an animation's pending task at a frame, once its timeline is active.
MotionReady(s, anim) ==
  LET slots == O(s, anim).slots
      now == IF slots.due = Absent THEN MotionNow(s, slots.timeline) ELSE slots.due
      s1 == MotionRated(s, anim)
      rate == O(s1, anim).slots.rate
      time == IF slots.hold # Absent THEN slots.hold ELSE NumMul(NumSub(now, slots.start), slots.rate)
      start == IF NumIsZero(rate) THEN now ELSE NumSub(now, NumDiv(time, rate))
      played == IF slots.hold = Absent /\ slots.nextRate = Absent THEN s1 ELSE SetSlots(s1, anim, [start |-> start, hold |-> IF NumIsZero(rate) THEN time ELSE Absent])
      paused == SetSlots(s1, anim, [start |-> Absent, hold |-> IF slots.start # Absent \/ slots.hold # Absent THEN time ELSE Absent])
  IN IF slots.pending = "none" \/ now = Absent \/ (slots.hold = Absent /\ slots.start = Absent) THEN s ELSE MotionUpdated(MotionUnpend(IF slots.pending = "play" THEN played ELSE paused, anim), anim, FALSE, FALSE)
MotionUpdated(s, anim, didSeek, isNow) ==
  LET slots == O(s, anim).slots
      time == MotionTimeOf(s, anim, didSeek)
      now == MotionNow(s, slots.timeline)
      end == MotionReach(s, anim)
      isUp == NumLess(PosZero, slots.rate)
      isDown == NumLess(slots.rate, PosZero)
      isSettled == time # Absent /\ slots.start # Absent /\ slots.pending = "none"
      Bound(limit) == IF didSeek THEN time ELSE IF slots.previous = Absent THEN limit ELSE IF isUp THEN MathMax2(slots.previous, limit) ELSE MathMin2(slots.previous, limit)
      changed == CASE isUp /\ ~NumLess(time, end) -> [hold |-> Bound(end)]
                   [] isDown /\ ~NumLess(PosZero, time) -> [hold |-> Bound(PosZero)]
                   [] (isUp \/ isDown) /\ now # Absent -> [hold |-> Absent, start |-> IF didSeek /\ slots.hold # Absent THEN NumSub(now, NumDiv(slots.hold, slots.rate)) ELSE slots.start]
                   [] OTHER -> <<>>
      s1 == IF isSettled THEN MotionKept(s, anim, changed) ELSE s
      s2 == MotionKept(s1, anim, [previous |-> MotionTime(s1, anim)])
      isDone == MotionState(s2, anim) = "finished"
      isPending == slots.told # slots.finished /\ StreamIsPending(s2, slots.finished)
      fresh == MotionPromise(s2, anim)
      told == CASE isDone /\ isPending /\ isNow -> MotionTold(s2, anim)
                [] isDone /\ isPending /\ ~slots.isNotifying -> EnqueueJob(MotionKept(s2, anim, [isNotifying |-> TRUE]), [kind |-> "motion", anim |-> anim])
                [] ~isDone /\ ~isPending -> SetSlots(fresh.s, anim, [finished |-> fresh.v])
                [] OTHER -> s2
  IN MotionTracked(told, anim)
\* Sets slots whose values may be the same.
MotionKept(s, anim, slots) == IF \A name \in DOMAIN slots : O(s, anim).slots[name] = slots[name] THEN s ELSE SetSlots(s, anim, slots)
\* The finish notification steps, which a microtask or a call of finish() runs.
MotionTold(s, anim) ==
  LET s1 == MotionKept(s, anim, [isNotifying |-> FALSE]) IN
  LET promise == O(s1, anim).slots.finished IN
  IF MotionState(s1, anim) # "finished" \/ O(s1, anim).slots.told = promise \/ ~StreamIsPending(s1, promise) THEN s1
  ELSE MotionEvent(StreamResolve(SetSlots(s1, anim, [told |-> promise]), promise, anim), anim, N("finish"), MotionTime(s1, anim), MotionToOrigin(s1, anim, MotionReach(s1, anim)))
\* An animation's time as a time since its page's time origin, or Absent (§4.4.16.1).
MotionToOrigin(s, anim, time) ==
  LET slots == O(s, anim).slots IN
  IF TimelineClock(s, slots.timeline) = Absent \/ slots.start = Absent \/ ~NumIsFinite(time) \/ NumIsZero(slots.rate) THEN Absent
  ELSE NumAdd(NumAdd(NumDiv(time, slots.rate), slots.start), O(s, slots.timeline).slots.origin)
\* Queues a playback event, which the next frame dispatches, or a task where the animation has no document.
MotionEvent(s, anim, type, time, at) ==
  LET timeline == O(s, anim).slots.timeline
      own == TimelineNumber(s, timeline, time)
      line == TimelineNumber(own.s, timeline, MotionNow(s, timeline))
      fields == [currentTime |-> own.v, timelineTime |-> line.v]
      event == [target |-> anim, anim |-> anim, interface |-> "AnimationPlaybackEvent", type |-> type, fields |-> fields, at |-> at, rank |-> Absent]
      home == IF timeline = Null THEN 0 ELSE WebPageOf(s, O(s, timeline).slots.doc)
  IN IF home = 0 THEN WebInPage(line.s, WebHomeOf(s, anim), LAMBDA t : WebAddTimer(t, PosZero, [kind |-> "motion", event |-> event])).s ELSE SetWebState(line.s, [motionEvents |-> Append(WebState(s).motionEvents, event)])
MotionFinish(s, anim) ==
  LET slots == O(s, anim).slots
      rate == MotionRate(slots)
      end == MotionReach(s, anim)
      isUp == NumLess(PosZero, rate)
      limit == IF isUp THEN end ELSE PosZero
      now == MotionNow(s, slots.timeline)
      s1 == MotionQuietTime(MotionRated(s, anim), anim, limit)
      s2 == IF O(s1, anim).slots.start = Absent /\ now # Absent THEN SetSlots(s1, anim, [start |-> NumSub(now, NumDiv(limit, rate))]) ELSE s1
      s3 == IF slots.pending = "pause" /\ O(s2, anim).slots.start # Absent THEN SetSlots(s2, anim, [hold |-> Absent]) ELSE s2
      s4 == IF O(s3, anim).slots.start # Absent THEN MotionUnpend(s3, anim) ELSE s3
  IN IF NumIsZero(rate) \/ (isUp /\ end = PosInf) THEN WebThrow(s, "InvalidStateError") ELSE Ok(MotionUpdated(s4, anim, TRUE, TRUE), Undefined)
\* Rejects a promise of an animation that is canceled, whose rejection nobody has to handle.
MotionAborted(s, promise) ==
  LET e == WebException(s, "AbortError", N("The user aborted a request.")) IN IF StreamIsPending(s, promise) THEN StreamReject(StreamHandled(e.s, promise), promise, e.v) ELSE s
MotionReset(s, anim) ==
  LET s1 == MotionAborted(MotionRated(s, anim), O(s, anim).slots.ready)
      fresh == MotionPromise(s1, anim)
  IN IF O(s, anim).slots.pending = "none" THEN s ELSE StreamResolve(SetSlots(fresh.s, anim, [pending |-> "none", ready |-> fresh.v]), fresh.v, anim)
MotionCancel(s, anim) ==
  LET reset == MotionReset(MotionGone(s, anim), anim)
      s1 == IF O(reset, anim).slots.told = O(reset, anim).slots.finished THEN reset ELSE MotionAborted(reset, O(reset, anim).slots.finished)
      fresh == MotionPromise(s1, anim)
      s2 == SetSlots(fresh.s, anim, [finished |-> fresh.v])
      s3 == MotionEvent(s2, anim, N("cancel"), Absent, TimelineClock(s, O(s, anim).slots.timeline))
  IN MotionTracked(SetSlots(IF MotionState(s, anim) = "idle" THEN s ELSE s3, anim, [hold |-> Absent, start |-> Absent]), anim)
MotionSetRate(s, anim, rate) ==
  LET time == MotionTime(s, anim)
      slots == O(s, anim).slots
      s1 == SetSlots(s, anim, [nextRate |-> Absent, rate |-> rate])
      end == MotionReach(s, anim)
      isTurned == slots.start # Absent /\ NumIsFinite(end) /\ NumLess(MotionRate(slots), PosZero) # NumLess(rate, PosZero)
      turned == IF isTurned THEN SetSlots(s1, anim, [start |-> NumSub(end, slots.start)]) ELSE s1
  IN IF TimelineIsFinite(s, slots.timeline) THEN MotionUpdated(turned, anim, TRUE, FALSE) ELSE IF time = Absent \/ O(s, anim).slots.timeline = Null THEN MotionUpdated(s1, anim, TRUE, FALSE) ELSE MotionSetTime(s1, anim, time)
MotionNextRate(s, anim, rate) ==
  LET slots == O(s, anim).slots
      state == MotionState(s, anim)
      s1 == SetSlots(s, anim, [nextRate |-> rate])
      now == MotionNow(s, slots.timeline)
      free == MotionTimeOf(s, anim, FALSE)
      start == IF NumIsZero(rate) THEN now ELSE IF now = Absent \/ free = Absent THEN Absent ELSE NumSub(now, NumDiv(free, rate))
  IN CASE slots.pending # "none" -> Ok(s1, Undefined)
       [] state \in {"idle", "paused"} \/ MotionTime(s, anim) = Absent -> Ok(MotionRated(s1, anim), Undefined)
       [] state = "finished" -> Ok(MotionUpdated(MotionRated(SetSlots(s1, anim, [start |-> start]), anim), anim, FALSE, FALSE), Undefined)
       [] OTHER -> MotionPlay(s1, anim, FALSE)
MotionReverse(s, anim) ==
  LET slots == O(s, anim).slots
      r == MotionPlay(SetSlots(s, anim, [nextRate |-> NumSub(PosZero, MotionRate(slots))]), anim, TRUE)
  IN IF MotionNow(s, slots.timeline) = Absent THEN WebThrow(s, "InvalidStateError") ELSE IF IsAbrupt(r) THEN [r EXCEPT !.s = SetSlots(r.s, anim, [nextRate |-> slots.nextRate])] ELSE r

\* The Animation interface (§6.4). What a style made shows that style's changes first.
Animation_get_id(s, this) == Ok(s, Str(O(s, this).slots.id))
Animation_set_id(s, this, v) == Ok(SetSlots(s, this, [id |-> v.value]), Undefined)
Animation_get_effect(s, this) == Ok(s, O(s, this).slots.effect)
Animation_set_effect(s, this, v) == Ok(MotionSetEffect(MotionFlushed(s, this), this, v), Undefined)
Animation_get_timeline(s, this) ==
  LET t == IF O(s, this).slots.owner = Absent THEN s ELSE TimelineLinked(MotionFlushed(s, this))
      line == O(t, this).slots.timeline
  IN Ok(t, IF ~TimelineIsFinite(t, line) THEN line ELSE IF O(t, line).slots.kind = "none" THEN Null ELSE line)
Animation_set_timeline(s, this, v) == Ok(MotionSetTimeline(MotionFixed(MotionFlushed(s, this), this, {"timeline"}), this, v), Undefined)
Animation_get_startTime(s, this) == 
  LET t == MotionFlushed(s, this)
      made == TimelineNumber(t, O(t, this).slots.timeline, O(t, this).slots.start)
  IN Ok(made.s, made.v)
\* Setting a transition's time is no style change event (https://www.w3.org/TR/web-animations-1/#model-liveness).
MotionCaught(s, anim) == IF O(s, anim).slots.class = "transition" THEN s ELSE MotionFlushed(s, anim)
Animation_set_startTime(s, this, v) ==
  LET t == MotionCaught(s, this)
      start == TimelineGiven(t, O(t, this).slots.timeline, v)
  IN IF start = Empty THEN ThrowTypeError(t) ELSE Ok(MotionHalted(t, MotionSetStart(t, this, start), this), Undefined)
Animation_get_currentTime(s, this) == 
  LET t == MotionFlushed(s, this)
      made == TimelineNumber(t, O(t, this).slots.timeline, MotionTime(t, this))
  IN Ok(made.s, made.v)
Animation_set_currentTime(s, this, v) ==
  LET t == MotionCaught(s, this)
      time == TimelineGiven(t, O(t, this).slots.timeline, v)
  IN IF v = Null THEN IF MotionTime(t, this) = Absent THEN Ok(t, Undefined) ELSE ThrowTypeError(t) ELSE IF time = Empty THEN ThrowTypeError(t) ELSE Ok(MotionSetTime(t, this, time), Undefined)
Animation_get_playbackRate(s, this) == Ok(s, Num(O(s, this).slots.rate))
Animation_set_playbackRate(s, this, v) == Ok(MotionSetRate(MotionCaught(s, this), this, v.value), Undefined)
Animation_get_playState(s, this) ==
  LET t == MotionFlushed(s, this)
      state == MotionState(t, this)
  IN Ok(t, CASE state = "idle" -> SV("idle") [] state = "paused" -> SV("paused") [] state = "finished" -> SV("finished") [] OTHER -> SV("running"))
Animation_get_replaceState(s, this) == LET state == O(s, this).slots.replace IN Ok(s, CASE state = "removed" -> SV("removed") [] state = "persisted" -> SV("persisted") [] OTHER -> SV("active"))
Animation_get_pending(s, this) == LET t == MotionFlushed(s, this) IN Ok(t, Bool(O(t, this).slots.pending # "none"))
Animation_get_ready(s, this) == LET t == MotionFlushed(s, this) IN Ok(t, O(t, this).slots.ready)
Animation_get_finished(s, this) == LET t == MotionFlushed(s, this) IN Ok(t, O(t, this).slots.finished)
Animation_get_overallProgress(s, this) ==
  LET time == MotionTime(s, this)
      end == MotionReach(s, this)
  IN Ok(s, IF time = Absent \/ O(s, this).slots.effect = Null THEN Null ELSE IF NumIsZero(end) THEN Num(IF NumLess(time, PosZero) THEN PosZero ELSE OneNum) ELSE IF end = PosInf THEN Num(PosZero)
              ELSE Num(MathMin2(MathMax2(NumDiv(time, end), PosZero), OneNum)))
Animation_cancel(s, this, a) == Ok(MotionCancel(MotionFlushed(s, this), this), Undefined)
Animation_finish(s, this, a) == MotionFinish(MotionFlushed(s, this), this)
MotionPlayed(r, anim) == IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = MotionFixed(@, anim, {"play"})]
Animation_play(s, this, a) == MotionPlayed(MotionPlay(MotionFlushed(s, this), this, TRUE), this)
Animation_pause(s, this, a) == MotionPlayed(MotionPause(MotionFlushed(s, this), this), this)
Animation_updatePlaybackRate(s, this, a) == MotionNextRate(MotionFlushed(s, this), this, a[1].value)
Animation_reverse(s, this, a) ==
  LET t == MotionFlushed(s, this)
      r == MotionReverse(t, this)
  IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = MotionHalted(t, r.s, this)]
\* Notes that script has paused a CSS animation, or set it going again.
MotionHalted(before, s, anim) == IF (MotionState(before, anim) = "paused") = (MotionState(s, anim) = "paused") THEN s ELSE MotionFixed(s, anim, {"play"})
Animation_persist(s, this, a) == Ok(SetSlots(s, this, [replace |-> "persisted"]), Undefined)
AnimationPlaybackEvent_get_currentTime(s, this) == WebEventGet(s, this, "currentTime", Null)
AnimationPlaybackEvent_get_timelineTime(s, this) == WebEventGet(s, this, "timelineTime", Null)

\* Effects (§6.5 and §6.6).
MotionTimingList(t) ==
  <<<<SV("delay"), Num(t.delay)>>, <<SV("direction"), Str(t.direction)>>, <<SV("duration"), IF t.duration = Absent THEN SV("auto") ELSE Num(t.duration)>>, <<SV("easing"), Str(MotionEasingShown(t.easing))>>,
    <<SV("endDelay"), Num(t.endDelay)>>, <<SV("fill"), Str(t.fill)>>, <<SV("iterationStart"), Num(t.iterationStart)>>, <<SV("iterations"), Num(t.iterations)>>, <<SV("playbackRate"), Num(t.playbackRate)>>>>
MotionEffectFlushed(s, effect) == LET anim == O(s, effect).slots.animation IN IF anim = Null THEN s ELSE MotionFlushed(s, anim)
AnimationEffect_getTiming(s, this, a) ==
  LET t == MotionEffectFlushed(s, this)
      made == WebRecord(t, MotionTimingList(O(t, this).slots.timing))
  IN Ok(made.s, made.v)
AnimationEffect_getComputedTiming(s, this, a) ==
  LET slots == O(s, this).slots
      anim == slots.animation
      s1 == MotionEffectFlushed(s, this)
      given == O(s1, this).slots.timing
      t == IF anim = Null THEN given ELSE MotionTimingOf(s1, anim)
      line == IF anim = Null THEN Null ELSE O(s1, anim).slots.timeline
      known == [given EXCEPT !.duration = MotionDuration(t), !.fill = MotionFill(t)]
      local == IF anim = Null THEN Absent ELSE MotionTime(s1, anim)
      place == IF anim = Null THEN MotionPlace(t, Absent, FALSE, FALSE) ELSE MotionPlaceOf(s1, anim, FALSE)
      Time(acc, time) == LET one == TimelineNumber(acc.s, line, time) IN [s |-> one.s, v |-> Append(acc.v, one.v)]
      times == WebFold(Time, [s |-> s1, v |-> <<>>], <<MotionDuration(t), MotionActiveTime(t), MotionEnd(t), local, PosZero>>)
      list == MotionTimingList(known)
      made == WebRecord(times.s, [i \in DOMAIN list |-> IF list[i][1] = SV("duration") THEN <<list[i][1], times.v[1]>> ELSE list[i]] \o
                <<<<SV("activeDuration"), times.v[2]>>, <<SV("currentIteration"), MotionNumber(place.index)>>, <<SV("endTime"), times.v[3]>>,
                  <<SV("localTime"), times.v[4]>>, <<SV("progress"), MotionNumber(place.progress)>>, <<SV("startTime"), times.v[5]>>>>)
  IN Ok(made.s, made.v)
AnimationEffect_updateTiming(s, this, a) == LET r == MotionRetimed(MotionEffectFlushed(s, this), this, a[1]) IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = MotionFixed(@, O(s, this).slots.animation, DOMAIN a[1])]
\* Takes the members of an EffectTiming that are given (§6.5.4).
MotionRetimed(s, effect, input) ==
  LET IsGiven(name) == name \in DOMAIN input
      IsBadNumber(name) == IsGiven(name) /\ (IF IsGiven(name) THEN NumIsNaN(input[name].value) \/ NumLess(input[name].value, PosZero) ELSE FALSE)
      duration == IF IsGiven("duration") THEN input["duration"] ELSE SV("auto")
      isBadDuration == IF duration.type = "string" THEN duration # SV("auto") ELSE IF duration.type = "number" THEN NumIsNaN(duration.value) \/ NumLess(duration.value, PosZero) ELSE TRUE
      easing == IF IsGiven("easing") THEN MotionEasing(input["easing"].value) ELSE <<>>
      t == O(s, effect).slots.timing
      Of(name) == IF IsGiven(name) THEN input[name].value ELSE t[name]
      timing == [delay |-> Of("delay"), endDelay |-> Of("endDelay"), fill |-> Of("fill"), iterationStart |-> Of("iterationStart"), iterations |-> Of("iterations"),
                 duration |-> IF ~IsGiven("duration") THEN t.duration ELSE IF duration.type = "string" THEN Absent ELSE duration.value, direction |-> Of("direction"), easing |-> IF IsGiven("easing") THEN easing ELSE t.easing,
                 playbackRate |-> Of("playbackRate")]
      s1 == SetSlots(s, effect, [timing |-> timing])
      anim == O(s, effect).slots.animation
  IN IF IsBadNumber("iterationStart") \/ IsBadNumber("iterations") \/ isBadDuration \/ easing = Absent THEN ThrowTypeError(s)
     ELSE Ok(IF anim = Null THEN s1 ELSE MotionUpdated(s1, anim, FALSE, FALSE), Undefined)
MotionEffectStart == [target |-> Null, pseudo |-> <<>>, composite |-> N("replace"), iterationComposite |-> N("replace"), timing |-> MotionTimingStart, frames |-> <<>>, animation |-> Null]
KeyframeEffect_new(s, this, a) ==
  LET source == O(s, a[1]).slots IN
  IF Len(a) = 1 THEN Ok(SetSlots(s, this, [name \in DOMAIN MotionEffectStart \ {"animation"} |-> source[name]] @@ [animation |-> Null]), this) ELSE MotionEffectOf(s, this, a[1], a[2], IF Len(a) < 3 THEN Absent ELSE a[3])
MotionEffectOf(s, this, target, given, options) ==
  LET isNumber == IF options = Absent THEN FALSE ELSE "type" \in DOMAIN options
      input == IF options = Absent THEN <<>> ELSE IF isNumber THEN "duration" :> options ELSE options
      Of(name, default) == IF options = Absent \/ isNumber THEN default ELSE WebFieldOr(input, name, default)
      pseudo == MotionPseudo(Of("pseudoElement", Null))
      s1 == SetSlots(s, this, [MotionEffectStart EXCEPT !.target = target, !.pseudo = pseudo, !.composite = Of("composite", SV("replace")).value, !.iterationComposite = Of("iterationComposite", SV("replace")).value])
      timed == IF options = Absent THEN Ok(s1, Undefined) ELSE MotionRetimed(s1, this, input)
      frames == MotionKeyframes(timed.s, given)
  IN IF pseudo = Absent THEN WebThrow(s, "SyntaxError") ELSE IF IsAbrupt(timed) THEN timed ELSE IF IsAbrupt(frames) THEN frames ELSE Ok(SetSlots(frames.s, this, [frames |-> Val(frames)]), this)
\* The text of a pseudo-element that an effect targets, which is empty for null, or Absent.
MotionPseudo(v) ==
  LET list == CssParse(v.value)
      only == list[1][1].simple
      isWell == IF v.value = <<>> \/ list = Absent THEN FALSE ELSE v.value[1] = 58 /\ Len(list) = 1 /\ Len(list[1]) = 1 /\ Len(only) = 1 /\ only[1].k = "element"
  IN IF v = Null THEN <<>> ELSE IF ~isWell THEN Absent ELSE CssSimpleText(only[1])
KeyframeEffect_get_target(s, this) == Ok(s, O(s, this).slots.target)
KeyframeEffect_set_target(s, this, v) == LET s1 == SetSlots(s, this, [target |-> v]) IN Ok(IF O(s, this).slots.animation = Null THEN s1 ELSE MotionListed(s1, O(s, this).slots.animation), Undefined)
KeyframeEffect_get_pseudoElement(s, this) == LET pseudo == O(s, this).slots.pseudo IN Ok(s, IF pseudo = <<>> THEN Null ELSE Str(pseudo))
KeyframeEffect_set_pseudoElement(s, this, v) == LET pseudo == MotionPseudo(v) IN IF pseudo = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(SetSlots(s, this, [pseudo |-> pseudo]), Undefined)
KeyframeEffect_get_composite(s, this) == Ok(s, Str(O(s, this).slots.composite))
KeyframeEffect_set_composite(s, this, v) == Ok(SetSlots(s, this, [composite |-> v.value]), Undefined)
KeyframeEffect_get_iterationComposite(s, this) == Ok(s, Str(O(s, this).slots.iterationComposite))
KeyframeEffect_set_iterationComposite(s, this, v) == Ok(SetSlots(s, this, [iterationComposite |-> v.value]), Undefined)
KeyframeEffect_setKeyframes(s, this, a) == LET frames == MotionKeyframes(s, a[1]) IN IF IsAbrupt(frames) THEN frames ELSE Ok(MotionFixed(SetSlots(frames.s, this, [frames |-> Val(frames)]), O(s, this).slots.animation, {"frames"}), Undefined)
KeyframeEffect_getKeyframes(s, this, a) ==
  LET anim == O(s, this).slots.animation
      s1 == IF anim = Null THEN s ELSE MotionFlushed(s, anim)
      frames == MotionPlacedFrames(s1, anim, MotionFilledFrames(s1, this))
      Make(acc, frame) ==
        LET offset == TimelineShownKey(acc.s, frame.offset)
            base == <<<<SV("composite"), Str(frame.composite)>>, <<SV("computedOffset"), MotionNumber(frame.computed)>>, <<SV("easing"), Str(MotionEasingShown(frame.easing))>>, <<SV("offset"), offset.v>>>>
            made == WebRecord(offset.s, base \o [i \in DOMAIN frame.values |-> <<Str(MotionAttribute(frame.values[i].name)), Str(frame.values[i].text)>>])
        IN [s |-> made.s, v |-> Append(acc.v, made.v)]
      all == WebFold(Make, [s |-> s1, v |-> <<>>], frames)
  IN CreateArrayFromList(all.s, all.v)

\* Keyframes, each [offset, easing, composite, values], whose values are [name, text, list]: a property, its text,
\* and what the declaration gives each of its longhands. An offset is Absent where it isn't given.
MotionOffsets(given) ==
  LET count == Len(given)
      ended == [i \in 1..count |-> IF given[i] # Absent THEN given[i] ELSE IF i = count THEN OneNum ELSE IF i = 1 THEN PosZero ELSE Absent] \o <<>>
      Fill(i) ==
        LET before == CHOOSE j \in 1..i : ended[j] # Absent /\ \A k \in (j + 1)..i : ended[k] = Absent
            after == CHOOSE j \in i..count : ended[j] # Absent /\ \A k \in i..(j - 1) : ended[k] = Absent
        IN NumAdd(ended[before], NumDiv(NumMul(NumSub(ended[after], ended[before]), NumFromInt(i - before)), NumFromInt(after - before)))
  IN [i \in 1..count |-> IF ended[i] # Absent THEN ended[i] ELSE Fill(i)] \o <<>>
MotionPlacedFrames(s, anim, frames) ==
  LET plain == SelectSeq([i \in DOMAIN frames |-> i], LAMBDA i : ~TimelineIsSpot(frames[i].offset))
      offsets == MotionOffsets([i \in DOMAIN plain |-> frames[plain[i]].offset])
      At(i) == IF TimelineIsSpot(frames[i].offset) THEN TimelineSpot(s, anim, frames[i].offset) ELSE offsets[CHOOSE k \in DOMAIN plain : plain[k] = i]
  IN [i \in DOMAIN frames |-> frames[i] @@ [computed |-> At(i)]] \o <<>>
\* The keyframes that a timeline has, in the order of their places.
MotionReachedFrames(s, anim, frames) ==
  LET placed == SelectSeq(MotionPlacedFrames(s, anim, frames), LAMBDA frame : frame.computed # Absent)
      Insert(acc, frame) == LET k == Cardinality({j \in DOMAIN acc : ~NumLess(frame.computed, acc[j].computed)}) IN SubSeq(acc, 1, k) \o <<frame>> \o SubSeq(acc, k + 1, Len(acc))
  IN IF \E i \in DOMAIN frames : TimelineIsSpot(frames[i].offset) THEN WebFold(Insert, <<>>, placed) ELSE placed
\* The IDL attribute of a property, and the property of one, or Empty where it can't be animated (§6.6.2).
MotionAttribute(name) ==
  LET Step(acc, unit) == IF unit = 45 THEN [acc EXCEPT !.isUp = TRUE] ELSE [v |-> Append(acc.v, IF acc.isUp /\ unit \in 97..122 THEN unit - 32 ELSE unit), isUp |-> FALSE] IN
  IF WebIsCustomStyle(name) THEN name ELSE IF name = N("float") THEN N("cssFloat") ELSE IF name = N("offset") THEN N("cssOffset") ELSE WebFold(Step, [v |-> <<>>, isUp |-> FALSE], name).v
MotionProperty(units) ==
  LET dashed == ConcatMap(units, LAMBDA unit : IF unit \in 65..90 THEN <<45, unit + 32>> ELSE <<unit>>)
      name == CASE units = N("cssFloat") -> N("float") [] units = N("cssOffset") -> N("offset") [] FetchStarts(dashed, N("webkit-")) -> <<45>> \o dashed [] OTHER -> dashed
  IN IF WebIsCustomStyle(units) THEN units ELSE IF 45 \in Range(units) \/ units \in {N("float"), N("offset")} THEN Empty ELSE IF name \notin DOMAIN WebStyles THEN Empty ELSE IF MotionCanMove(name) THEN WebStyleName(name) ELSE Empty
MotionCanMove(name) == LET style == WebStyles[WebStyleName(name)] IN IF style.longhands = <<>> THEN style.motion # "none" ELSE \E i \in DOMAIN style.longhands : WebStyles[style.longhands[i]].motion # "none"
\* A property's declared value, or Absent where it isn't valid.
MotionValue(name, units) ==
  LET list == WebStyleParsed(name, units, FALSE)
      block == [i \in DOMAIN list |-> CssDeclared(list[i], FALSE)] \o <<>>
      text == IF WebIsCustomStyle(name) THEN list[1].value ELSE IF WebHasLonghands(name) THEN WebStyleShort(block, name) ELSE list[1].value
  IN IF list = Absent THEN Absent ELSE [name |-> name, text |-> text, list |-> block]
MotionKeyframes(s, given) ==
  LET method == GetMethod(s, given, SymIterator)
      iterator == GetIteratorFromMethod(method.s, given, Val(method))
      each == MotionReadEach(iterator.s, Val(iterator), <<>>)
      one == MotionReadIndexed(method.s, given)
  IN IF given = Null THEN Ok(s, <<>>) ELSE IF IsAbrupt(method) THEN method
     ELSE IF Val(method) = Undefined THEN IF IsAbrupt(one) THEN one ELSE MotionChecked(one.s, Val(one).frames, Val(one).unused)
     ELSE IF IsAbrupt(iterator) THEN iterator ELSE IF IsAbrupt(each) THEN each ELSE MotionChecked(each.s, Val(each), <<>>)
MotionReadEach(s, iterator, acc) ==
  LET step == IteratorStepValue(s, iterator)
      item == Val(step).value
      frame == MotionReadOne(step.s, item)
  IN IF IsAbrupt(step) THEN step ELSE IF Val(step).done THEN Ok(step.s, acc)
     ELSE IF ~IsNullish(item) /\ ~IsObject(item) THEN LET e == ThrowTypeError(step.s) IN IteratorClose(e.s, iterator, e.c)
     ELSE IF IsAbrupt(frame) THEN IteratorClose(frame.s, iterator, frame.c) ELSE MotionReadEach(frame.s, Val(step).iterator, Append(acc, Val(frame)))
\* The names of the properties that an object gives, in the order of their IDL names.
MotionGivenNames(s, object) ==
  LET keys == EnumerableOwnProperties(s, object, "key")
      wanted == {Val(keys)[i].value : i \in {i \in DOMAIN Val(keys) : MotionProperty(Val(keys)[i].value) # Empty}}
  IN IF IsNullish(object) THEN Ok(s, <<>>) ELSE IF IsAbrupt(keys) THEN keys ELSE Ok(keys.s, SortCodeUnits(wanted))
MotionReadOne(s, object) ==
  LET base == WebConvertDictionary(s, object, WebDictionaries["BaseKeyframe"], 1, <<>>)
      names == MotionGivenNames(base.s, object)
      got == Val(base)
      values == MotionReadValues(names.s, object, Val(names), [k |-> "DOMString", isNullEmpty |-> FALSE], <<>>)
  IN IF IsAbrupt(base) THEN base ELSE IF IsAbrupt(names) THEN names ELSE IF IsAbrupt(values) THEN values
     ELSE Ok(values.s, [offset |-> TimelineKey(s, got["offset"]), easing |-> got["easing"].value, composite |-> got["composite"].value,
                        values |-> [i \in DOMAIN Val(values) |-> [name |-> MotionProperty(Val(names)[i]), text |-> Val(values)[i].value]]])
MotionReadValues(s, object, names, type, acc) ==
  LET read == Get(s, object, Str(Head(names)))
      value == WebConvert(read.s, Val(read), type)
  IN IF names = <<>> THEN Ok(s, acc) ELSE IF IsAbrupt(read) THEN read ELSE IF IsAbrupt(value) THEN value ELSE MotionReadValues(value.s, object, Tail(names), type, Append(acc, Val(value)))
\* A member that is one value or a list of them.
MotionListOf(v) == IF v = Null THEN <<Null>> ELSE IF v = <<>> THEN <<>> ELSE IF "type" \notin DOMAIN v THEN <<v>> ELSE IF v.type = "sequence" THEN v.items ELSE <<v>>
MotionReadIndexed(s, object) ==
  LET base == WebConvertDictionary(s, object, WebDictionaries["BasePropertyIndexedKeyframe"], 1, <<>>)
      names == MotionGivenNames(base.s, object)
      string == [k |-> "DOMString", isNullEmpty |-> FALSE]
      values == MotionReadValues(names.s, object, Val(names), [k |-> "union", ts |-> <<string, [k |-> "sequence", t |-> string]>>], <<>>)
      Spread(i) ==
        LET list == MotionListOf(Val(values)[i])
            places == MotionOffsets([k \in DOMAIN list |-> Absent])
        IN [k \in DOMAIN list |-> [computed |-> places[k], value |-> [name |-> MotionProperty(Val(names)[i]), text |-> list[k].value]]]
      Merge(acc, one) ==
        LET same == {k \in DOMAIN acc : acc[k].computed = one.computed}
            before == Cardinality({k \in DOMAIN acc : NumLess(acc[k].computed, one.computed)})
            new == [computed |-> one.computed, offset |-> Absent, easing |-> N("linear"), composite |-> N("auto"), values |-> <<one.value>>]
        IN IF same # {} THEN [acc EXCEPT ![CHOOSE k \in same : TRUE].values = Append(@, one.value)] ELSE SubSeq(acc, 1, before) \o <<new>> \o SubSeq(acc, before + 1, Len(acc))
      frames == WebFold(Merge, <<>>, ConcatMap([i \in DOMAIN Val(names) |-> i], Spread))
      offsets == MotionListOf(Val(base)["offset"])
      easings == MotionListOf(Val(base)["easing"])
      modes == MotionListOf(Val(base)["composite"])
      Cycled(list, i) == list[((i - 1) % Len(list)) + 1].value
      made == [i \in DOMAIN frames |-> [offset |-> IF i > Len(offsets) THEN Absent ELSE TimelineKey(s, offsets[i]), easing |-> IF easings = <<>> THEN N("linear") ELSE Cycled(easings, i),
                                        composite |-> IF modes = <<>> THEN N("auto") ELSE Cycled(modes, i), values |-> frames[i].values]] \o <<>>
  IN IF IsAbrupt(base) THEN base ELSE IF IsAbrupt(names) THEN names ELSE IF IsAbrupt(values) THEN values
     ELSE Ok(values.s, [frames |-> made, unused |-> [i \in 1..LayoutMax(Len(easings) - Len(frames), 0) |-> easings[Len(frames) + i].value]])
MotionChecked(s, frames, unused) ==
  LET placed == SelectSeq([i \in DOMAIN frames |-> frames[i].offset], LAMBDA offset : offset \notin {Absent, Empty} /\ ~TimelineIsSpot(offset))
      isWell == \A i \in DOMAIN frames : frames[i].offset # Empty
      isSorted == \A i \in 1..(Len(placed) - 1) : ~NumLess(placed[i + 1], placed[i])
      isIn == \A i \in DOMAIN placed : ~NumLess(placed[i], PosZero) /\ ~NumLess(OneNum, placed[i])
      Read(frame) ==
        LET values == [i \in DOMAIN frame.values |-> MotionValue(frame.values[i].name, frame.values[i].text)] \o <<>> IN
        [offset |-> frame.offset, easing |-> MotionEasing(frame.easing), composite |-> frame.composite, values |-> SelectSeq(values, LAMBDA value : value # Absent)]
      read == [i \in DOMAIN frames |-> Read(frames[i])] \o <<>>
  IN IF ~isWell \/ ~isSorted \/ ~isIn \/ (\E i \in DOMAIN read : read[i].easing = Absent) \/ (\E i \in DOMAIN unused : MotionEasing(unused[i]) = Absent) THEN ThrowTypeError(s) ELSE Ok(s, read)

\* The Animatable and DocumentOrShadowRoot mixins (§6.9 to §6.11).
Animatable_animate(s, this, a) ==
  LET options == IF Len(a) < 2 THEN Absent ELSE a[2]
      isRecord == options # Absent /\ (IF options = Absent THEN FALSE ELSE "type" \notin DOMAIN options)
      doc == O(s, this).slots.doc
      Edge(key, name) == IF isRecord THEN TimelineRangeGiven(s, options[key], name) ELSE N("normal")
      start == Edge("rangeStart", N("animation-range-start"))
      end == Edge("rangeEnd", N("animation-range-end"))
      Make(t) ==
        LET effect == WebAlloc(t, "KeyframeEffect", [none |-> TRUE])
            filled == MotionEffectOf(effect.s, effect.v, this, a[1], options)
            page == Document_get_timeline(filled.s, doc)
            timeline == IF isRecord THEN WebFieldOr(options, "timeline", Val(page)) ELSE Val(page)
            anim == WebAlloc(page.s, "Animation", [none |-> TRUE])
            s1 == MotionSetEffect(MotionSetTimeline(MotionMade(anim.s, anim.v), anim.v, timeline), anim.v, effect.v)
            ranged == IF isRecord THEN TimelineRanged(SetSlots(s1, anim.v, [id |-> options["id"].value]), anim.v, [rangeStart |-> start, rangeEnd |-> end]) ELSE s1
            played == MotionPlay(ranged, anim.v, TRUE)
        IN IF IsAbrupt(filled) THEN filled ELSE IF IsAbrupt(played) THEN played ELSE Ok(played.s, anim.v)
  IN IF start = Empty \/ end = Empty THEN ThrowTypeError(s) ELSE WebInPage(s, WebPageOfNode(s, this), Make)
\* The relevant animations that Test chooses by their targets, in composite order.
MotionChosen(s, Test(_)) == MotionSorted(s, SelectSeq(WebState(s).moving, LAMBDA anim : MotionIsRelevant(s, anim) /\ (IF MotionIsRelevant(s, anim) THEN O(s, O(s, anim).slots.effect).slots.target # Null /\ Test(O(s, O(s, anim).slots.effect).slots) ELSE FALSE)))
Animatable_getAnimations(s, this, a) ==
  LET options == IF Len(a) < 1 THEN Absent ELSE a[1]
      isDeep == IF options = Absent THEN FALSE ELSE options["subtree"] = True
      pseudo == IF options = Absent THEN <<>> ELSE MotionPseudo(options["pseudoElement"])
      s1 == MotionStyled(s, O(s, this).slots.doc)
      IsIn(effect) == IF effect.target = this /\ effect.pseudo = pseudo THEN TRUE ELSE isDeep /\ pseudo = <<>> /\ WebIsInclusiveAncestor(s1, this, effect.target)
  IN IF pseudo = Absent THEN WebThrow(s, "SyntaxError") ELSE CreateArrayFromList(s1, MotionChosen(s1, IsIn))
DocumentOrShadowRoot_getAnimations(s, this, a) ==
  LET s1 == MotionStyled(s, IF WebIs(s, this, "Document") THEN this ELSE O(s, this).slots.doc) IN CreateArrayFromList(s1, MotionChosen(s1, LAMBDA effect : WebRoot(s1, effect.target) = this))
\* The composite order of animations (§5.4.2): transitions come first, then CSS animations, then the others.
MotionPseudoRank(pseudo) == CASE pseudo = <<>> -> <<0>> [] pseudo = N("::marker") -> <<1>> [] pseudo = N("::before") -> <<2>> [] pseudo = N("::after") -> <<4>> [] OTHER -> <<3>> \o pseudo
MotionTreePath(s, node) == LET up == O(s, node).slots.parent IN IF up # Null THEN MotionTreePath(s, up) \o <<WebIndex(s, node)>> ELSE IF WebIsShadowRoot(s, node) THEN MotionTreePath(s, O(s, node).slots.host) \o <<-1>> ELSE <<>>
MotionOrder(s, anim) ==
  LET slots == O(s, anim).slots
      owner == slots.owner
      rank == IF owner.pseudo # <<>> /\ MorphIs(owner.pseudo) THEN <<5, MorphPlace(s, owner)>> ELSE MotionPseudoRank(owner.pseudo)
      tree == MotionTreePath(s, owner.node) \o <<-2>> \o rank \o <<-2>>
  IN IF owner = Absent THEN <<3, slots.order>> ELSE IF slots.class = "transition" THEN <<1>> \o tree \o <<slots.place>> \o slots.name ELSE <<2>> \o tree \o <<slots.place>>
MotionSorted(s, list) ==
  LET keys == [i \in DOMAIN list |-> MotionOrder(s, list[i])] \o <<>>
      Insert(acc, i) == LET k == Cardinality({j \in DOMAIN acc : ~LexLess(keys[i], keys[acc[j]])}) IN SubSeq(acc, 1, k) \o <<i>> \o SubSeq(acc, k + 1, Len(acc))
      order == WebFold(Insert, <<>>, [i \in DOMAIN list |-> i])
  IN [i \in DOMAIN order |-> list[order[i]]] \o <<>>

\* A frame's updating of animations and sending of events (§4.3.2).
MotionFrame(given) ==
  LET s == TimelineSampled(given, FALSE)
      moving == WebState(s).moving
      s1 == WebFold(LAMBDA t, anim : IF MorphStills(t, anim) THEN t ELSE MotionReady(t, anim), s, moving)
      s2 == WebFold(LAMBDA t, anim : IF SkipRests(t, anim) THEN t ELSE MotionUpdated(t, anim, FALSE, FALSE), s1, WebState(s1).moving)
      s3 == WebCheckpoint(MotionReplaced(MotionPhased(s2)))
      events == WebState(s3).motionEvents
  IN IF moving = <<>> /\ WebState(s).motionEvents = <<>> THEN s ELSE WebFold(MotionSend, SetWebState(s3, [motionEvents |-> <<>>]), MotionEventsSorted(s3, events))
MotionEventsSorted(s, events) ==
  LET keys == [i \in DOMAIN events |-> IF events[i].rank = Absent THEN MotionOrder(s, events[i].anim) ELSE events[i].rank] \o <<>>
      \* No standard places the cancel events of styles, which come after the events of others and before a new start.
      IsLate(event) == event.type \in {N("transitioncancel"), N("animationcancel")}
      IsOwn(i, j) == events[i].anim # events[j].anim /\ events[i].target = events[j].target /\ events[i].fields.pseudoElement = events[j].fields.pseudoElement /\ {events[i].type, events[j].type} = {N("animationcancel"), N("animationstart")}
      IsBefore(i, j) == CASE IsOwn(i, j) -> IsLate(events[i]) [] events[i].at = events[j].at -> IF IsLate(events[i]) # IsLate(events[j]) THEN IsLate(events[j]) ELSE LexLess(keys[i], keys[j]) [] events[i].at = Absent -> TRUE [] events[j].at = Absent -> FALSE [] OTHER -> NumLess(events[i].at, events[j].at)
      Insert(acc, i) == LET k == WebFold(LAMBDA last, j : IF IsBefore(i, acc[j]) THEN last ELSE j, 0, [j \in DOMAIN acc |-> j]) IN SubSeq(acc, 1, k) \o <<i>> \o SubSeq(acc, k + 1, Len(acc))
      order == WebFold(Insert, <<>>, [i \in DOMAIN events |-> i])
  IN [i \in DOMAIN order |-> events[order[i]]] \o <<>>
MotionSend(s, event) == WebFireWith(s, event.target, event.interface, event.type, event.fields).s
\* Removes the animations that others replace (§5.5).
MotionNamesOf(s, anim) ==
  LET effect == O(s, O(s, anim).slots.effect).slots
      frames == effect.frames
      names == UNION {UNION {LET list == frames[i].values[k].list IN {list[j].name : j \in DOMAIN list} : k \in DOMAIN frames[i].values} : i \in DOMAIN frames}
      ready == CssReadyFor(s, effect.target, {})
  IN IF names \cap CssLogicalNames = {} THEN names ELSE {CssPhysicalName(ready.s, ready.cx, [node |-> effect.target, pseudo |-> effect.pseudo], name) : name \in names}
MotionIsReplaceable(s, anim) ==
  LET slots == O(s, anim).slots IN
  IF slots.owner # Absent \/ slots.replace = "removed" \/ slots.timeline = Null \/ slots.effect = Null THEN FALSE
  ELSE MotionState(s, anim) = "finished" /\ MotionIsInEffect(s, anim) /\ O(s, slots.effect).slots.target # Null
MotionReplaced(s) ==
  LET list == Reverse(MotionSorted(s, SelectSeq(WebState(s).moving, LAMBDA anim : MotionIsReplaceable(s, anim))))
      Target(anim) == LET effect == O(s, O(s, anim).slots.effect).slots IN <<effect.target, effect.pseudo>>
      Step(acc, anim) ==
        LET key == Target(anim)
            covered == IF key \in DOMAIN acc.names THEN acc.names[key] ELSE {}
            names == MotionNamesOf(s, anim)
            slots == O(acc.s, anim).slots
            isGone == slots.replace = "active" /\ names \subseteq covered /\ key \in DOMAIN acc.names /\ WebIsActive(s, O(s, key[1]).slots.doc) /\ WebIsConnected(s, key[1])
            gone == MotionEvent(SetSlots(acc.s, anim, [replace |-> "removed"]), anim, N("remove"), MotionTime(acc.s, anim), TimelineClock(acc.s, slots.timeline))
        IN IF isGone THEN [acc EXCEPT !.s = gone] ELSE [acc EXCEPT !.names = (key :> (covered \cup names)) @@ @]
  IN IF Len(list) < 2 THEN s ELSE WebFold(Step, [s |-> s, names |-> <<>>], list).s

\* Asks for the frame at which an animation next changes phase or ends, or for the next one where something waits.
MotionAwaited(s) ==
  LET moving == WebState(s).moving
      isWaiting == WebState(s).motionEvents # <<>> \/ \E i \in DOMAIN moving : O(s, moving[i]).slots.pending # "none" /\ MotionNow(s, O(s, moving[i]).slots.timeline) # Absent
      Least(acc, time) == IF acc = Absent THEN time ELSE MathMin2(acc, time)
      next == WebFold(Least, Absent, ConcatMap(moving, LAMBDA anim : MotionBounds(s, anim)) \o SmilAwaited(s))
      ms == NumToInt(MathCeil(next))
      at == ms + ((16 - (ms % 16)) % 16)
      tasks == WebState(s).tasks
      isSet == \E i \in DOMAIN tasks : tasks[i].task.kind = "moves" /\ tasks[i].at = at
      cleared == SetWebState(s, [tasks |-> SelectSeq(tasks, LAMBDA timer : timer.task.kind # "moves")])
  IN IF isWaiting THEN WebFrameLater(s) ELSE IF next = Absent THEN s ELSE IF isSet THEN s ELSE WebAddTimer(cleared, NumFromInt(LayoutMax(at - WebState(s).time, 0)), [kind |-> "moves"]).s
\* The times of the agent's clock, after now, when a running animation changes phase or iteration, or ends.
MotionBounds(s, anim) ==
  LET slots == O(s, anim).slots
      t == O(s, slots.effect).slots.timing
      time == MotionTime(s, anim)
      place == MotionPlaceOf(s, anim, FALSE)
      begun == NumAdd(t.delay, NumMul(MotionDuration(t), NumSub(NumAdd(place.index, OneNum), t.iterationStart)))
      turns == IF slots.class = "animation" /\ place.phase = "active" /\ (NumIsFinite(t.iterations) \/ MotionIsHeard(s, anim)) THEN <<begun>> ELSE <<>>
      all == <<PosZero, MathMax2(t.delay, PosZero), NumAdd(t.delay, MotionActiveTime(t)), MotionEnd(t)>> \o turns
      ahead == SelectSeq(all, LAMBDA at : NumIsFinite(at) /\ (IF NumLess(PosZero, slots.rate) THEN NumLess(time, at) ELSE NumLess(at, time)))
      home == WebPageAt(s, WebPageOf(s, O(s, slots.timeline).slots.doc)).born
  IN IF slots.effect = Null \/ slots.start = Absent \/ slots.hold # Absent \/ slots.pending # "none" \/ TimelineClock(s, slots.timeline) = Absent \/ NumIsZero(slots.rate) THEN <<>>
     ELSE [i \in DOMAIN ahead |-> LET clock == NumAdd(NumAdd(NumAdd(slots.start, NumDiv(ahead[i], slots.rate)), O(s, slots.timeline).slots.origin), NumFromInt(home)) IN IF NumLess(clock, NumFromInt(1000000000)) THEN clock ELSE NumFromInt(1000000000)]
\* Whether anything listens to an endless animation's iterations.
MotionIsHeard(s, anim) ==
  LET owner == O(s, anim).slots.owner
      Hears(v) == \E i \in DOMAIN WebListeners(s, v) : WebListeners(s, v)[i].type = N("animationiteration")
  IN IF owner = Absent THEN FALSE ELSE (\E i \in DOMAIN CssAncestors(s, owner.node) : Hears(CssAncestors(s, owner.node)[i])) \/ Hears(WebWindowAt(s, WebPageOfNode(s, owner.node)))
