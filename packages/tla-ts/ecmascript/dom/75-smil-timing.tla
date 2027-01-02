\* The timing of SVG's animation elements (SVG Animations Level 2 and SMIL 3.0 §5.6). A time is a Number of milliseconds on the timeline
\* of an outer svg element, and infinite where it's indefinite or unresolved. The agent's smils holds the animation elements of its pages.
\* An animation element's slot smil is [plan, spans, phase, marks, turn]: what its
\* attributes say, its intervals so far with the current one last, "waiting", "active" or "none", the times that events and scripts gave
\* it, and the repetition that it last told of.
SmilExact(time) == IF NumIsFinite(time) THEN LET fine == MathRound(NumMul(time, NumFromInt(1000))) IN IF NumIsFinite(fine) THEN NumDiv(fine, NumFromInt(1000)) ELSE time ELSE time
SmilSeconds(time) == Num(SvgFloat(NumDiv(time, NumFromInt(1000))))
SmilTicks(seconds) == SmilExact(NumMul(seconds, NumFromInt(1000)))

\* Clock values (§5.4.3).
SmilAreDigits(units) == units # <<>> /\ Range(units) \subseteq 48..57
SmilDecimal(units, wholes) ==
  LET at == WebFind(units, {46}, 1)
      whole == SubSeq(units, 1, at - 1)
      isWell == SmilAreDigits(whole) /\ (at > Len(units) \/ SmilAreDigits(WebFrom(units, at + 1))) /\ (wholes = 0 \/ Len(whole) = wholes)
  IN IF isWell THEN StrToNum(units) ELSE Absent
SmilUnits == <<<<N("ms"), 1>>, <<N("min"), 60000>>, <<<<104>>, 3600000>>, <<<<115>>, 1000>>, <<<<>>, 1000>>>>
SmilClock(text) ==
  LET units == WebStrip(text)
      parts == WebSplitOn(units, 58)
      Ends(unit) == Len(units) >= Len(unit) /\ WebFrom(units, Len(units) - Len(unit) + 1) = unit
      fit == CHOOSE i \in DOMAIN SmilUnits : Ends(SmilUnits[i][1]) /\ \A j \in 1..(i - 1) : ~Ends(SmilUnits[j][1])
      count == SmilDecimal(SubSeq(units, 1, Len(units) - Len(SmilUnits[fit][1])), 0)
      hours == IF Len(parts) = 3 THEN SmilDecimal(parts[1], 0) ELSE PosZero
      minutes == IF Len(parts[Len(parts) - 1]) = 2 THEN SmilDecimal(parts[Len(parts) - 1], 2) ELSE Absent
      seconds == SmilDecimal(parts[Len(parts)], 2)
      Below(n) == IF n = Absent THEN FALSE ELSE NumLess(n, NumFromInt(60))
      isWell == Below(minutes) /\ Below(seconds) /\ hours # Absent /\ ~(Len(parts) = 3 /\ 46 \in Range(parts[1]))
      Times(n, factor) == NumMul(n, NumFromInt(factor))
  IN CASE Len(parts) = 1 -> IF count = Absent THEN Absent ELSE SmilExact(Times(count, SmilUnits[fit][2]))
       [] Len(parts) \in {2, 3} -> IF isWell THEN SmilExact(NumAdd(Times(hours, 3600000), NumAdd(Times(minutes, 60000), Times(seconds, 1000)))) ELSE Absent
       [] OTHER -> Absent
SmilOffset(text) ==
  LET units == WebStrip(text)
      isSigned == units # <<>> /\ (IF units = <<>> THEN FALSE ELSE units[1] \in {43, 45})
      time == SmilClock(IF isSigned THEN Tail(units) ELSE units)
  IN IF time = Absent THEN Absent ELSE IF isSigned /\ (IF isSigned THEN units[1] = 45 ELSE FALSE) THEN NumNeg(time) ELSE time

\* Begin and end values (§5.4.5): [k, at, id, name, turn], where k is "offset", "sync", "event" or "repeat", or Absent for one that never
\* gives a time. A key press counts as such a one, as no browser listens for access keys.
SmilUnescaped(units) == SelectSeq(units, LAMBDA unit : unit # 92)
SmilCondition(text) ==
  LET units == WebStrip(text)
      cuts == {i \in 2..Len(units) : units[i] \in {43, 45} /\ units[i - 1] # 92 /\ SmilOffset(WebFrom(units, i)) # Absent}
      cut == IF cuts = {} THEN Len(units) + 1 ELSE CHOOSE i \in cuts : \A j \in cuts : j <= i
      base == WebStrip(SubSeq(units, 1, cut - 1))
      dots == {i \in 1..Len(base) : base[i] = 46 /\ (IF i = 1 THEN TRUE ELSE base[i - 1] # 92)}
      dot == IF dots = {} THEN 0 ELSE CHOOSE i \in dots : \A j \in dots : i <= j
      what == WebFrom(base, dot + 1)
      Made(kind, name, turn) == [k |-> kind, at |-> IF cuts = {} THEN PosZero ELSE SmilOffset(WebFrom(units, cut)), id |-> SmilUnescaped(SubSeq(base, 1, dot - 1)), name |-> name, turn |-> turn]
      count == SubSeq(what, 8, Len(what) - 1)
      isCalled == what # <<>> /\ (IF what = <<>> THEN FALSE ELSE what[Len(what)] = 41)
  IN IF units = <<>> THEN Absent ELSE IF units[1] \in {43, 45} \cup 48..57 THEN LET at == SmilOffset(units) IN IF at = Absent THEN Absent ELSE [k |-> "offset", at |-> at]
     ELSE IF WebLower(units) = N("indefinite") THEN [k |-> "offset", at |-> PosInf]
     ELSE IF dot > 0 /\ what \in {N("begin"), N("end")} THEN Made("sync", what, 0)
     ELSE IF isCalled /\ FetchStarts(what, N("repeat(")) THEN IF dot > 0 /\ SmilAreDigits(count) THEN Made("repeat", <<>>, StrToNum(count)) ELSE Absent
     ELSE IF isCalled \/ what = <<>> THEN Absent ELSE Made("event", SmilUnescaped(what), 0)
SmilConditions(text) == LET parts == WebSplitOn(text, 59) IN SelectSeq([i \in DOMAIN parts |-> SmilCondition(parts[i])] \o <<>>, LAMBDA one : one # Absent)
SmilPlan(s, one) ==
  LET Text(name) == WebAttrOrAbsent(s, one, name)
      Time(text, default) == IF text = Absent THEN default ELSE IF WebStrip(text) = N("indefinite") THEN PosInf ELSE LET time == SmilClock(text) IN IF time = Absent THEN default ELSE IF NumIsZero(time) THEN default ELSE time
      begin == Text(N("begin"))
      end == Text(N("end"))
      count == Text(N("repeatCount"))
      number == IF count = Absent THEN Absent ELSE IF WebStrip(count) = N("indefinite") THEN PosInf ELSE LET numbers == SvgParseNumbers(count) IN IF numbers = Absent THEN Absent ELSE IF Len(numbers) # 1 THEN Absent ELSE StrToNum(WebStrip(count))
      isCounted == IF number = Absent THEN FALSE ELSE NumLess(PosZero, number) /\ (WebStrip(count) = N("indefinite") \/ NumIsFinite(MathFround(number)))
      simple == Time(Text(N("dur")), PosInf)
      whole == Time(Text(N("repeatDur")), Absent)
      counted == IF isCounted THEN SmilExact(NumMul(simple, number)) ELSE Absent
      least == Time(Text(N("min")), PosZero)
      most == Time(Text(N("max")), PosInf)
      isFit == ~NumLess(most, least)
  IN [begin |-> IF begin = Absent THEN <<[k |-> "offset", at |-> PosZero]>> ELSE SmilConditions(begin), end |-> IF end = Absent THEN <<>> ELSE SmilConditions(end), hasEnd |-> end # Absent,
      simple |-> simple, spread |-> IF whole = Absent THEN IF counted = Absent THEN simple ELSE counted ELSE IF counted = Absent THEN whole ELSE MathMin2(whole, counted),
      least |-> IF isFit THEN least ELSE PosZero, most |-> IF isFit THEN most ELSE PosInf,
      restart |-> LET word == Text(N("restart")) IN IF word \in {N("never"), N("whenNotActive")} THEN word ELSE N("always"), isFrozen |-> Text(N("fill")) = N("freeze")]

\* Where an animation element and its timeline are.
SmilElements == {N("animate"), N("set"), N("animateMotion"), N("animateTransform"), N("svg")}
SmilHandlers == {N("begin"), N("end"), N("repeat")}
SmilIs(s, node) == WebIs(s, node, "SVGAnimationElement")
\* The animations of a document that a use element shows run with the timeline of the use element (SVG 2 §5.5.4).
SmilRootOf(s, node) == IF node = Null THEN Null ELSE LET host == WebSlotOr(s, O(s, node).slots.doc, "reeled", Null) IN IF host # Null THEN host ELSE IF ShapeIsOuter(s, node) THEN node ELSE SmilRootOf(s, O(s, node).slots.parent)
SmilTarget(s, one) ==
  LET text == OuterText(s, one)
      parent == O(s, one).slots.parent
  IN IF text # Absent THEN IF text = <<>> THEN Null ELSE ShapeReferent(s, one, text) ELSE IF parent = Null THEN Null ELSE IF WebIs(s, parent, "SVGElement") THEN parent ELSE Null
\* A timeline: [zero, held, sought, now], the clock's time at its start, where it's paused, what it's to seek to once it starts, and the
\* time that its animations were last brought to. It starts after the document's load event, or when its svg element is inserted later.
SmilOpened(s, root) == WebSlotOr(s, O(s, root).slots.doc, "smilAt", Absent)
SmilHasBegun(s, root) == SmilOpened(s, root) # Absent /\ WebPageOfNode(s, root) # 0
SmilReel(s, root) == WebSlotOr(s, root, "reel", [zero |-> Absent, held |-> Absent, sought |-> Absent, now |-> PosZero])
SmilZero(s, root) == LET reel == SmilReel(s, root) IN IF reel.zero # Absent THEN reel.zero ELSE IF reel.sought = Absent THEN SmilOpened(s, root) ELSE NumSub(SmilOpened(s, root), reel.sought)
SmilFrame(s) == NumFromInt(WebState(s).frameAt)
SmilNow(s, root) ==
  LET held == SmilReel(s, root).held IN IF ~SmilHasBegun(s, root) THEN PosZero ELSE IF held # Absent THEN held ELSE SmilExact(MathMax2(PosZero, NumSub(SmilFrame(s), SmilZero(s, root))))
SmilNoteReel(s, root, fields) == WebRemember(s, root, [reel |-> fields @@ SmilReel(s, root)])
SmilRoots(s) == SetToSeqFrom({SmilRootOf(s, one) : one \in Range(WebState(s).smils)} \ {Null}, <<>>)
SmilStart(s, one) == [plan |-> SmilPlan(s, one), spans |-> <<>>, phase |-> "none", marks |-> [begin |-> <<>>, end |-> <<>>], turn |-> PosZero]

\* The animation elements of a timeline, each with links, its conditions with the elements that they name.
SmilGathered(s, root) ==
  LET order == SelectSeq(WebState(s).smils, LAMBDA one : SmilRootOf(s, one) = root /\ SmilIsAllowed(s, one))
      Linked(one, conditions) == [i \in DOMAIN conditions |-> conditions[i] @@ [base |-> IF conditions[i].k \in {"sync", "repeat"} THEN WebById(s, WebRoot(s, one), conditions[i].id) ELSE Null]] \o <<>>
      State(one) == LET state == WebSlotOr(s, one, "smil", Absent) IN IF state = Absent THEN SmilStart(s, one) ELSE state
  IN [order |-> order, all |-> [one \in Range(order) |-> LET state == State(one) IN [links |-> [begin |-> Linked(one, state.plan.begin), end |-> Linked(one, state.plan.end)]] @@ state]]
\* The instance times of an element's begins or ends (§5.4.5), where spans are the intervals of its own that count.
SmilTimes(all, one, side, spans) ==
  LET me == all[one]
      Of(link) ==
        LET list == IF link.base = one THEN spans ELSE IF link.base \in DOMAIN all THEN all[link.base].spans ELSE <<>>
            times == [i \in DOMAIN list |-> NumAdd(IF link.name = N("end") THEN list[i].end ELSE list[i].begin, link.at)] \o <<>>
        IN IF link.k = "offset" THEN IF side = "end" \/ NumIsFinite(link.at) THEN <<link.at>> ELSE <<>> ELSE IF link.k = "sync" THEN SelectSeq(times, LAMBDA time : NumIsFinite(time)) ELSE <<>>
  IN ConcatMap(me.links[side], Of) \o me.marks[side]
SmilSoonest(times, after, isStrict) ==
  WebFold(LAMBDA acc, time : IF NumLess(time, after) \/ (isStrict /\ ~NumLess(after, time)) THEN acc ELSE IF acc = Absent THEN time ELSE MathMin2(acc, time), Absent, times)
SmilEnd(plan, begin, end) ==
  LET spent == IF NumIsFinite(end) THEN MathMin2(plan.spread, NumSub(end, begin)) ELSE plan.spread IN SmilExact(NumAdd(begin, MathMin2(plan.most, MathMax2(plan.least, spent))))
SmilIsOpen(plan, ends) == ends = <<>> \/ \E i \in DOMAIN plan.end : plan.end[i].k \in {"event", "repeat"}
\* The next acceptable interval, as getFirstInterval and getNextInterval give it (§5.6.7), or Absent.
SmilResolved(all, one, spans, after, isStrict) ==
  LET plan == all[one].plan
      begin == SmilSoonest(SmilTimes(all, one, "begin", spans), after, isStrict)
      ends == SmilTimes(all, one, "end", spans)
      isFirst == spans = <<>>
      near == SmilSoonest(ends, begin, IF isFirst THEN FALSE ELSE spans[Len(spans)].end = begin)
      limit == IF ~plan.hasEnd THEN PosInf ELSE IF near # Absent THEN near ELSE IF SmilIsOpen(plan, ends) THEN PosInf ELSE Absent
      end == SmilEnd(plan, begin, limit)
  IN IF begin = Absent THEN Absent ELSE IF limit = Absent THEN Absent
     ELSE IF ~isFirst \/ NumLess(PosZero, end) \/ (NumIsZero(begin) /\ NumIsZero(end)) THEN [begin |-> begin, end |-> end] ELSE SmilResolved(all, one, spans, end, begin = end)
\* An element with its current interval worked out again.
SmilRefreshed(all, one, cursor) ==
  LET me == all[one]
      last == me.spans[Len(me.spans)]
      prior == IF me.phase = "none" THEN me.spans ELSE SubSeq(me.spans, 1, Len(me.spans) - 1)
      before == prior[Len(prior)]
      got == IF prior = <<>> THEN SmilResolved(all, one, prior, NegInf, FALSE) ELSE IF me.plan.restart = N("never") THEN Absent ELSE SmilResolved(all, one, prior, before.end, before.begin = before.end)
      near == IF me.plan.hasEnd THEN SmilSoonest(SmilTimes(all, one, "end", prior), last.begin, FALSE) ELSE Absent
      cut == IF me.plan.restart = N("always") THEN SmilSoonest(SmilTimes(all, one, "begin", prior), last.begin, TRUE) ELSE Absent
      end == LET own == SmilEnd(me.plan, last.begin, IF near = Absent THEN PosInf ELSE near) IN IF cut = Absent THEN own ELSE MathMin2(own, cut)
      shown == IF NumLess(end, cursor) /\ ~NumLess(last.end, cursor) THEN cursor ELSE end
  IN IF me.phase = "active" THEN [me EXCEPT !.spans = Append(prior, [last EXCEPT !.end = shown])] ELSE IF got = Absent THEN [me EXCEPT !.spans = prior, !.phase = "none"] ELSE [me EXCEPT !.spans = Append(prior, got), !.phase = "waiting"]
\* Every element's current interval, where a cycle of conditions gets no more rounds than there are elements (§5.6.9).
SmilSettled(all, order, cursor, rounds) ==
  LET next == WebFold(LAMBDA acc, one : [acc EXCEPT ![one] = SmilRefreshed(acc, one, cursor)], all, order) IN IF rounds = 0 \/ next = all THEN next ELSE SmilSettled(next, order, cursor, rounds - 1)
\* What happens next to an element: [at, rank, type, one, turn]. Repetitions that a sample skips count as one.
SmilTurnAt(me, target) ==
  LET last == me.spans[Len(me.spans)]
      passed == MathFloor(NumDiv(NumSub(MathMin2(target, last.end), last.begin), me.plan.simple))
  IN IF ~NumIsFinite(me.plan.simple) THEN PosZero ELSE IF NumLess(NumAdd(last.begin, NumMul(passed, me.plan.simple)), last.end) THEN passed ELSE NumSub(passed, OneNum)
SmilDue(me, one, cursor, target, isSeek) ==
  LET last == me.spans[Len(me.spans)]
      turn == SmilTurnAt(me, target)
      Event(at, rank, type, count) == [at |-> MathMax2(at, cursor), rank |-> rank, type |-> type, one |-> one, turn |-> count]
  IN CASE me.phase = "none" -> <<>>
       [] me.phase = "waiting" -> <<Event(last.begin, 1, "begin", PosZero)>>
       [] OTHER -> (IF isSeek THEN <<>> ELSE IF NumLess(me.turn, turn) THEN <<Event(NumAdd(last.begin, NumMul(turn, me.plan.simple)), 0, "repeat", turn)>> ELSE <<>>)
                     \o (IF NumIsFinite(last.end) THEN <<Event(last.end, 0, "end", PosZero)>> ELSE <<>>)
\* A run is [all, cursor, told]: the elements, the time that they're at, and the events to send. An interval that begins in a sample
\* tells of no repetition before the one that it's in by then.
SmilStep(run, due, target, isSeek) ==
  LET me == run.all[due.one]
      begin == me.spans[Len(me.spans)].begin
      Since(times) == SelectSeq(times, LAMBDA time : ~NumLess(time, begin))
      next == CASE due.type = "begin" -> [me EXCEPT !.phase = "active", !.turn = IF isSeek THEN PosZero ELSE SmilTurnAt(me, target), !.marks = [begin |-> Since(me.marks.begin), end |-> Since(me.marks.end)]]
                [] due.type = "end" -> [me EXCEPT !.phase = "none"]
                [] OTHER -> [me EXCEPT !.turn = due.turn]
      Marked(other, state) ==
        LET Added(side) == LET links == SelectSeq(state.links[side], LAMBDA link : link.k = "repeat" /\ link.base = due.one /\ link.turn = due.turn) IN [i \in DOMAIN links |-> NumAdd(due.at, links[i].at)] \o <<>>
        IN IF due.type # "repeat" THEN state ELSE [state EXCEPT !.marks = [begin |-> state.marks.begin \o Added("begin"), end |-> state.marks.end \o Added("end")]]
      all == [run.all EXCEPT ![due.one] = next]
  IN [all |-> IF due.type = "repeat" THEN [other \in DOMAIN all |-> Marked(other, all[other])] ELSE all, cursor |-> due.at, told |-> IF isSeek THEN run.told ELSE Append(run.told, [one |-> due.one, type |-> due.type, turn |-> due.turn])]
SmilRun(run, order, target, isSeek) ==
  LET all == SmilSettled(run.all, order, run.cursor, Len(order) + 1)
      dues == ConcatMap(order, LAMBDA one : SmilDue(all[one], one, run.cursor, target, isSeek))
      IsSooner(a, b) == NumLess(a.at, b.at) \/ (a.at = b.at /\ a.rank < b.rank)
      first == WebFold(LAMBDA acc, due : IF acc = Absent THEN due ELSE IF IsSooner(due, acc) THEN due ELSE acc, Absent, dues)
      settled == [run EXCEPT !.all = all]
  IN IF first = Absent THEN settled ELSE IF NumLess(target, first.at) THEN settled ELSE SmilRun(SmilStep(settled, first, target, isSeek), order, target, isSeek)

\* Brings a timeline's animations to its time.
SmilAdvance(s, root) ==
  LET got == SmilGathered(s, root)
      target == SmilNow(s, root)
      run == SmilRun([all |-> got.all, cursor |-> SmilReel(s, root).now, told |-> <<>>], got.order, target, FALSE)
  IN IF ~SmilHasBegun(s, root) THEN s ELSE SmilKept(s, root, got.order, run.all, target, run.told)
\* The intervals that a seek back leaves (§5.6.8). One that hasn't begun by then clears what events and scripts gave.
SmilRewound(me, target) ==
  LET spans == SelectSeq(me.spans, LAMBDA span : ~NumLess(target, span.begin))
      last == spans[Len(spans)]
      Until(times) == SelectSeq(times, LAMBDA time : ~NumLess(target, time))
      turn == IF NumIsFinite(me.plan.simple) THEN MathMin2(me.turn, MathFloor(NumDiv(NumSub(target, last.begin), me.plan.simple))) ELSE PosZero
  IN IF spans = <<>> THEN [me EXCEPT !.spans = <<>>, !.phase = "none", !.turn = PosZero, !.marks = [begin |-> <<>>, end |-> <<>>]]
     ELSE [me EXCEPT !.spans = spans, !.phase = IF NumLess(target, last.end) THEN "active" ELSE "none", !.turn = IF NumLess(target, last.end) THEN turn ELSE PosZero, !.marks = [begin |-> Until(me.marks.begin), end |-> Until(me.marks.end)]]
\* Seeks to a time, which skips the events of what it passes: an element is told only that it's no longer in the interval that it was in.
SmilSeek(s, root, target) ==
  LET got == SmilGathered(s, root)
      reel == SmilReel(s, root)
      isBack == NumLess(target, reel.now)
      start == IF isBack THEN [one \in DOMAIN got.all |-> SmilRewound(got.all[one], target)] ELSE got.all
      run == SmilRun([all |-> start, cursor |-> IF isBack THEN PosZero ELSE reel.now, told |-> <<>>], got.order, target, TRUE)
      Within(me) == IF me.phase = "active" THEN me.spans[Len(me.spans)].begin ELSE Absent
      Told(one) ==
        LET was == Within(got.all[one])
            is == Within(run.all[one])
            Event(type) == <<[one |-> one, type |-> type, turn |-> PosZero]>>
        IN IF was = is THEN <<>> ELSE (IF was = Absent THEN <<>> ELSE Event("end")) \o (IF is = Absent THEN <<>> ELSE Event("begin"))
      moved == SmilNoteReel(s, root, [zero |-> NumSub(SmilFrame(s), target), sought |-> Absent, held |-> IF reel.held = Absent THEN Absent ELSE target])
  IN IF ~SmilHasBegun(s, root) THEN SmilNoteReel(s, root, [sought |-> target, held |-> IF reel.held = Absent THEN Absent ELSE target]) ELSE SmilKept(moved, root, got.order, run.all, target, ConcatMap(got.order, Told))
\* The intervals that something can still start from: the last ones, and those whose end isn't further back than any offset reaches.
SmilTrimmed(me, reach, now) == [me EXCEPT !.spans = LET spans == @ IN [i \in 1..Len(spans) |-> [span |-> spans[i], isKept |-> i > Len(spans) - 2 \/ ~NumLess(NumAdd(spans[i].end, reach), now)]] \o <<>>]
SmilKept(s, root, order, all, now, told) ==
  LET reach == WebFold(LAMBDA acc, one : WebFold(LAMBDA most, link : IF link.k = "sync" THEN MathMax2(most, link.at) ELSE most, acc, all[one].links.begin \o all[one].links.end), PosZero, order)
      Save(t, one) ==
        LET marked == SmilTrimmed(all[one], reach, now)
            kept == SelectSeq(marked.spans, LAMBDA row : row.isKept)
            state == [name \in DOMAIN marked \ {"links"} |-> IF name = "spans" THEN [i \in DOMAIN kept |-> kept[i].span] \o <<>> ELSE marked[name]]
        IN IF WebSlotOr(t, one, "smil", Absent) = state THEN t ELSE WebRemember(t, one, [smil |-> state])
      s1 == SmilNoteReel(WebFold(Save, s, order), root, [now |-> now])
      Types == [begin |-> N("beginEvent"), end |-> N("endEvent"), repeat |-> N("repeatEvent")]
      id == WebPageOfNode(s, root)
      Send(t, event) == WebAddTimer(t, PosZero, [kind |-> "event", target |-> event.one, iface |-> "TimeEvent", type |-> Types[event.type], init |-> [view |-> WebWindowAt(t, id), detail |-> Num(event.turn)]]).s
      sent == IF told = <<>> THEN s1 ELSE WebInPage(s1, id, LAMBDA t : [s |-> WebFold(Send, t, told)]).s
  IN SmilPlayed(sent, FALSE)
SmilTurn(s) ==
  IF WebState(s).smils = <<>> THEN s ELSE WebFold(LAMBDA t, root : IF SmilNow(t, root) = SmilReel(t, root).now THEN t ELSE SmilAdvance(t, root), s, SmilRoots(s))

\* What starts and changes timelines: a document's load, its tree, its attributes, its events and scripts.
SmilBegun(s, doc) ==
  LET s1 == WebRemember(s, doc, [smilAt |-> SmilFrame(s)])
      Begin(t, root) == LET sought == SmilReel(t, root).sought IN IF O(t, root).slots.doc # doc THEN t ELSE IF sought = Absent THEN SmilAdvance(t, root) ELSE SmilSeek(t, root, sought)
  IN IF WebState(s).smils = <<>> THEN s1 ELSE WebFold(Begin, s1, SmilRoots(s1))
SmilEntered(s, nodes) ==
  LET mine == SelectSeq(nodes, LAMBDA node : SmilIs(s, node) /\ (WebPageOfNode(s, node) # 0 \/ WebSlotOr(s, O(s, node).slots.doc, "reeled", Null) # Null))
      outer == SelectSeq(nodes, LAMBDA node : ShapeIsOuter(s, node) /\ (IF ShapeIsOuter(s, node) THEN SmilHasBegun(s, node) /\ SmilReel(s, node).zero = Absent ELSE FALSE))
      Open(t, root) == LET sought == SmilReel(t, root).sought IN SmilNoteReel(t, root, [zero |-> IF sought = Absent THEN SmilFrame(t) ELSE NumSub(SmilFrame(t), sought), sought |-> Absent])
      Enter(t, one) == IF SmilRootOf(t, one) = Null THEN t ELSE SetWebState(WebRemember(t, one, [smil |-> SmilStart(t, one)]), [smils |-> Append(WebState(t).smils, one)])
      s1 == WebFold(Enter, WebFold(Open, s, outer), mine)
      roots == SetToSeqFrom({SmilRootOf(s1, one) : one \in Range(mine)} \ {Null}, <<>>)
  IN SmilPlayed(IF mine = <<>> THEN s1 ELSE WebFold(SmilAdvance, s1, roots), FALSE)
SmilLeft(s, nodes) ==
  LET gone == {node \in Range(nodes) : node \in Range(WebState(s).smils)} IN
  IF gone = {} THEN SmilPlayed(s, FALSE) ELSE SmilPlayed(SetWebState(s, [smils |-> SelectSeq(WebState(s).smils, LAMBDA one : one \notin gone)]), FALSE)
SmilChanged(s, element) ==
  LET state == WebSlotOr(s, element, "smil", Absent)
      s1 == WebRemember(s, element, [smil |-> [state EXCEPT !.plan = SmilPlan(s, element)]])
  IN IF element \notin Range(WebState(s).smils) THEN SmilPlayed(s, TRUE) ELSE SmilPlayed(SmilAdvance(s1, SmilRootOf(s, element)), TRUE)
SmilHeard(s, node, type) ==
  LET Marks(one, side) ==
        LET conditions == SelectSeq(O(s, one).slots.smil.plan[side], LAMBDA condition : condition.k = "event" /\ (IF condition.k = "event" THEN condition.name = type ELSE FALSE))
            heard == SelectSeq(conditions, LAMBDA condition : node = (IF condition.id = <<>> THEN SmilTarget(s, one) ELSE WebById(s, WebRoot(s, one), condition.id)))
        IN [i \in DOMAIN heard |-> SmilExact(NumAdd(SmilNow(s, SmilRootOf(s, one)), heard[i].at))] \o <<>>
      Hears(one) == Marks(one, "begin") # <<>> \/ Marks(one, "end") # <<>>
      list == SelectSeq(WebState(s).smils, Hears)
      Mark(t, one) == LET state == O(t, one).slots.smil IN WebRemember(t, one, [smil |-> [state EXCEPT !.marks = [begin |-> state.marks.begin \o Marks(one, "begin"), end |-> state.marks.end \o Marks(one, "end")]]])
  IN IF list = <<>> THEN s ELSE WebFold(SmilAdvance, WebFold(Mark, s, list), SetToSeqFrom({SmilRootOf(s, one) : one \in Range(list)}, <<>>))
SmilCue(s, this, side, offset) ==
  LET root == SmilRootOf(s, this)
      state == O(s, this).slots.smil
      at == SmilExact(NumAdd(SmilNow(s, root), SmilTicks(offset)))
  IN IF this \notin Range(WebState(s).smils) THEN Ok(s, Undefined) ELSE Ok(SmilAdvance(WebRemember(s, this, [smil |-> [state EXCEPT !.marks[side] = Append(@, at)]]), root), Undefined)
\* The clock's times at which something next happens on a timeline that anybody can notice.
SmilAwaited(s) ==
  LET Hears(one) == (\E i \in DOMAIN WebListeners(s, one) : WebListeners(s, one)[i].type = N("repeatEvent")) \/ \E other \in Range(WebState(s).smils) : LET plan == O(s, other).slots.smil.plan IN \E i \in DOMAIN (plan.begin \o plan.end) : (plan.begin \o plan.end)[i].k = "repeat"
      Of(one) ==
        LET root == SmilRootOf(s, one)
            reel == SmilReel(s, root)
            me == O(s, one).slots.smil
            last == me.spans[Len(me.spans)]
            isTurning == me.phase = "active" /\ NumIsFinite(me.plan.simple) /\ Hears(one)
            times == IF me.phase = "waiting" THEN <<last.begin>> ELSE <<last.end>> \o (IF isTurning THEN LET next == NumAdd(last.begin, NumMul(NumAdd(me.turn, OneNum), me.plan.simple)) IN IF NumLess(next, last.end) THEN <<next>> ELSE <<>> ELSE <<>>)
        IN IF ~SmilHasBegun(s, root) \/ me.phase = "none" \/ reel.held # Absent THEN <<>> ELSE LET ahead == SelectSeq(times, LAMBDA time : NumIsFinite(time)) IN [i \in DOMAIN ahead |-> MathMin2(NumFromInt(1000000000), MathMax2(NumAdd(SmilFrame(s), OneNum), NumAdd(ahead[i], SmilZero(s, root))))] \o <<>>
  IN IF WebState(s).smils = <<>> THEN <<>> ELSE ConcatMap(WebState(s).smils, Of)

\* The interfaces (SVG Animations §4).
SVGAnimationElement_get_targetElement(s, this) == Ok(s, SmilTarget(s, this))
SVGAnimationElement_getStartTime(s, this, a) ==
  LET state == WebSlotOr(s, this, "smil", Absent) IN
  IF this \notin Range(WebState(s).smils) THEN WebThrow(s, "InvalidStateError") ELSE IF state.phase = "none" THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, SmilSeconds(state.spans[Len(state.spans)].begin))
SVGAnimationElement_getCurrentTime(s, this, a) == LET root == SmilRootOf(s, this) IN Ok(s, IF root = Null THEN IntV(0) ELSE SmilSeconds(SmilNow(s, root)))
SVGAnimationElement_getSimpleDuration(s, this, a) == LET simple == SmilPlan(s, this).simple IN IF NumIsFinite(simple) THEN Ok(s, SmilSeconds(simple)) ELSE WebThrow(s, "NotSupportedError")
SVGAnimationElement_beginElement(s, this, a) == SmilCue(s, this, "begin", PosZero)
SVGAnimationElement_beginElementAt(s, this, a) == SmilCue(s, this, "begin", a[1].value)
SVGAnimationElement_endElement(s, this, a) == SmilCue(s, this, "end", PosZero)
SVGAnimationElement_endElementAt(s, this, a) == SmilCue(s, this, "end", a[1].value)
SVGSVGElement_pauseAnimations(s, this, a) == Ok(IF ~ShapeIsOuter(s, this) THEN s ELSE IF SmilReel(s, this).held # Absent THEN s ELSE SmilNoteReel(s, this, [held |-> IF SmilReel(s, this).sought = Absent THEN SmilNow(s, this) ELSE SmilReel(s, this).sought]), Undefined)
SVGSVGElement_unpauseAnimations(s, this, a) ==
  LET held == SmilReel(s, this).held
      zero == IF SmilHasBegun(s, this) THEN NumSub(SmilFrame(s), held) ELSE Absent
  IN Ok(IF ~ShapeIsOuter(s, this) \/ held = Absent THEN s ELSE SmilNoteReel(s, this, [held |-> Absent, zero |-> zero]), Undefined)
SVGSVGElement_animationsPaused(s, this, a) == LET root == SmilRootOf(s, this) IN Ok(s, Bool(IF root = Null THEN FALSE ELSE SmilReel(s, root).held # Absent))
SVGSVGElement_getCurrentTime(s, this, a) == SVGAnimationElement_getCurrentTime(s, this, a)
SVGSVGElement_setCurrentTime(s, this, a) == Ok(IF ShapeIsOuter(s, this) THEN SmilSeek(s, this, MathMax2(PosZero, SmilTicks(a[1].value))) ELSE s, Undefined)
TimeEvent_initTimeEvent(s, this, a) == Ok(IF O(s, this).slots.isDispatched THEN s ELSE WebInitEvent(s, this, a[1].value, False, False, [view |-> a[2], detail |-> a[3]]), Undefined)
TimeEvent_get_view(s, this) == WebEventGet(s, this, "view", Null)
TimeEvent_get_detail(s, this) == WebEventGet(s, this, "detail", IntV(0))
