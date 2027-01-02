\* What a user does to a page, and how long the page takes to show it (Event Timing). A page keeps deeds: counts is the events of each
\* type, count the interactions, first where their numbers start, list the entries that wait for their turn, active those of the events
\* being dispatched, downs the keys of the entries of pointers that went down, pointers and buttons the interactions of pointers and
\* keys, and last that of the last key. An entry's id is Absent while nobody knows whether it is an interaction, and its end while
\* no frame showed it.
DeedStart == [counts |-> <<>>, count |-> 0, first |-> 0, next |-> 1, list |-> <<>>, active |-> <<>>, downs |-> <<>>, pointers |-> <<>>, buttons |-> <<>>, last |-> 0, hasFirst |-> FALSE]
DeedNames == {PerfEventTypes[i].value : i \in DOMAIN PerfEventTypes}
DeedKeys == {N("keydown"), N("keypress"), N("keyup")}
\* The dispatch of an event, which is timed where a user caused it (§4.1).
WebDispatch(s, event, target, isOverridden) ==
  LET slots == O(s, event).slots
      page == WebHomeOf(s, event)
      isWindow == slots.isTrusted /\ ~TourIsOn(s) /\ (IF slots.isTrusted THEN WebPageAt(s, page).worker = Absent ELSE FALSE)
      known == IF isWindow /\ WebState(s).isTiming THEN WebInPage(s, page, LAMBDA t : [s |-> LET noted == RegionInput(ShiftInput(t, event, target), slots.type) IN IF slots.type = N("scroll") THEN TrailsStopped(noted, "scroll", Null) ELSE noted]).s ELSE s
      begun == DeedBegun(known, event, page, target)
      active == WebPageAt(begun, page).deeds.active
      done == WebDispatchTo(TrailEnter(begun, page, slots.time, active[Len(active)].id), event, target, isOverridden)
  IN IF ~isWindow THEN WebDispatchTo(s, event, target, isOverridden) ELSE IF slots.type \notin DeedNames THEN WebDispatchTo(known, event, target, isOverridden)
     ELSE Ok(WebContinue(DeedEnded(done.s, page, WebPageAt(s, page).deeds.next), s), Val(done))
DeedBegun(s, event, page, target) ==
  LET slots == O(s, event).slots
      deeds == WebPageAt(s, page).deeds
      seeded == IF deeds.first = 0 THEN WebRandom(s) ELSE Ok(s, IntV(0))
      first == IF deeds.first = 0 THEN 100 + NumToInt(MathFloor(NumMul(Val(seeded).value, NumFromInt(9901)))) ELSE deeds.first
      known == [deeds EXCEPT !.first = first, !.next = @ + 1]
      got == DeedOf(s, known, event, deeds.next)
      count == 1 + (IF slots.type \in DOMAIN deeds.counts THEN deeds.counts[slots.type] ELSE 0)
      entry == [key |-> deeds.next, id |-> got.id, name |-> slots.type, start |-> slots.time, from |-> WebInPage(s, page, LAMBDA t : [s |-> t, v |-> WebNowNumber(t)]).v, to |-> Absent, end |-> Absent, isPainted |-> FALSE,
                cancelable |-> Bool(slots.cancelable), target |-> target, selector |-> <<>>]
      active == [key |-> deeds.next, id |-> got.id, name |-> slots.type]
      noted == [got.d EXCEPT !.counts = (slots.type :> count) @@ @, !.active = Append(@, active), !.list = IF WebState(s).isTiming THEN Append(@, entry) ELSE @]
      s1 == DeedCounted(NoteWebPageAt(seeded.s, page, [deeds |-> noted]), page, slots.type, count)
  IN IF got.id = 0 THEN s1 ELSE NoteWebPageAt(s1, page, [sights |-> [WebPageAt(s1, page).sights EXCEPT !.isOver = TRUE]])
\* What the event was sent to in the end, which is a host where it came out of a shadow tree.
DeedAimed(s, event, target) ==
  LET page == WebHomeOf(s, event)
      deeds == WebPageAt(s, page).deeds
      key == deeds.active[Len(deeds.active)].key
      isTimed == O(s, event).slots.isTrusted /\ deeds.list # <<>> /\ deeds.active # <<>> /\ O(s, event).slots.type \in DeedNames
  IN IF ~isTimed THEN s ELSE NoteWebPageAt(s, page, [deeds |-> [deeds EXCEPT !.list = [i \in DOMAIN @ |-> IF @[i].key = key THEN [@[i] EXCEPT !.target = target] ELSE @[i]] \o <<>>]])
DeedEnded(s, page, key) ==
  LET deeds == WebPageAt(s, page).deeds
      now == WebInPage(s, page, LAMBDA t : [s |-> t, v |-> WebNowNumber(t)]).v
      Close(entry) == IF entry.key # key THEN entry ELSE [entry EXCEPT !.to = now, !.selector = DeedSelector(s, entry.target)]
  IN NoteWebPageAt(s, page, [deeds |-> [deeds EXCEPT !.active = SelectSeq(@, LAMBDA one : one.key # key), !.list = [i \in DOMAIN @ |-> Close(@[i])] \o <<>>]])
\* A selector for an event's target (§5.8).
DeedSelector(s, target) ==
  LET isElement == WebIs(s, target, "Element")
      id == WebAttrOr(s, target, N("id"), <<>>)
      src == WebAttrOr(s, target, N("src"), <<>>)
  IN IF ~WebIsNode(s, target) THEN <<>> ELSE IF WebIsShadowRoot(s, WebRoot(s, target)) THEN <<>>
     ELSE Val(Node_get_nodeName(s, target)).value \o (IF ~isElement THEN <<>> ELSE IF id # <<>> THEN <<35>> \o id ELSE IF src # <<>> THEN N("[src=") \o src \o <<93>> ELSE <<>>)

\* The interaction that an event belongs to (§5.7), as [d, id].
DeedNext(d) == LET count == d.count + 1 IN [d |-> [d EXCEPT !.count = count], id |-> d.first + count * 7]
DeedNamed(d, key, id) ==
  LET Name(list) == [i \in DOMAIN list |-> IF list[i].key = key THEN [list[i] EXCEPT !.id = id] ELSE list[i]] \o <<>> IN [d EXCEPT !.list = Name(@), !.active = Name(@)]
DeedDrop(map, key) == [other \in DOMAIN map \ {key} |-> map[other]] @@ <<>>
DeedLast(d, names) ==
  LET found == SelectSeq(d.active, LAMBDA one : one.name \in names /\ one.id \notin {Absent, 0}) IN IF found = <<>> THEN 0 ELSE found[Len(found)].id
DeedOf(s, d, event, key) ==
  LET slots == O(s, event).slots
      type == slots.type
      isPointer == WebIs(s, event, "PointerEvent")
      pointer == IF isPointer THEN NumToInt(slots.init.pointerId.value) ELSE -1
      isClick == type \in {N("click"), N("contextmenu")}
      isNested == type = N("click") /\ DeedLast(d, {N("click")}) # 0
      calm == [d EXCEPT !.last = 0]
  IN CASE type \in {N("pointerdown"), N("pointerup"), N("pointercancel"), N("click"), N("contextmenu")} /\ pointer >= 0 -> IF isNested THEN [d |-> d, id |-> 0] ELSE DeedOfPointer(calm, type, pointer, key)
       [] isClick -> IF isNested THEN [d |-> d, id |-> 0] ELSE IF DeedLast(d, DeedKeys) # 0 THEN [d |-> d, id |-> DeedLast(d, DeedKeys)] ELSE DeedNext(calm)
       [] type \in DeedKeys -> DeedOfKey(d, type, NumToInt(slots.init.keyCode.value))
       [] type = N("input") /\ WebIs(s, event, "InputEvent") -> DeedOfInput(d)
       [] OTHER -> [d |-> d, id |-> 0]
DeedOfPointer(d, type, pointer, key) ==
  LET isDown == pointer \in DOMAIN d.downs
      next == DeedNext(d)
      solved == [DeedNamed(next.d, d.downs[pointer], next.id) EXCEPT !.pointers = (pointer :> next.id) @@ @, !.downs = DeedDrop(@, pointer)]
      known == IF isDown THEN [d |-> solved, id |-> next.id] ELSE IF pointer \in DOMAIN d.pointers THEN [d |-> IF type = N("contextmenu") THEN [d EXCEPT !.pointers = DeedDrop(@, pointer)] ELSE d, id |-> d.pointers[pointer]] ELSE [d |-> d, id |-> 0]
      freed == [known.d EXCEPT !.pointers = DeedDrop(@, pointer)]
      pressed == IF isDown THEN DeedNamed(next.d, d.downs[pointer], next.id) ELSE d
      gone == IF isDown THEN DeedNamed(d, d.downs[pointer], 0) ELSE d
  IN CASE type = N("pointerdown") -> [d |-> [pressed EXCEPT !.downs = (pointer :> key) @@ @, !.pointers = DeedDrop(@, pointer)], id |-> Absent]
       [] type = N("pointercancel") -> [d |-> [gone EXCEPT !.downs = DeedDrop(@, pointer), !.pointers = DeedDrop(@, pointer)], id |-> 0]
       [] type = N("click") -> IF known.id = 0 THEN DeedNext(freed) ELSE [d |-> freed, id |-> known.id]
       [] OTHER -> known
DeedOfKey(d, type, code) ==
  LET next == DeedNext(d)
      isHeld == code \in DOMAIN d.buttons
      id == IF isHeld THEN d.buttons[code] ELSE 0
  IN CASE type = N("keydown") -> [d |-> [next.d EXCEPT !.buttons = (code :> next.id) @@ @, !.last = next.id], id |-> next.id]
       [] type = N("keypress") -> [d |-> d, id |-> IF code # 229 /\ isHeld THEN id ELSE d.last]
       [] OTHER -> [d |-> [d EXCEPT !.buttons = DeedDrop(@, code), !.last = IF @ = id THEN 0 ELSE @], id |-> id]
\* What a key does by itself, whose clicks belong to the interaction of its event (§5.7).
DeedOfButton(s, page, code) == LET buttons == WebPageAt(s, page).deeds.buttons IN IF code \in DOMAIN buttons THEN buttons[code] ELSE 0
DeedActing(s, page, type, id, Act(_)) ==
  LET Put(t, active) == NoteWebPageAt(t, page, [deeds |-> [WebPageAt(t, page).deeds EXCEPT !.active = active]])
      begun == Put(s, Append(WebPageAt(s, page).deeds.active, [key |-> 0, id |-> id, name |-> type]))
      done == WebContinue(Act(TrailEnter(begun, page, WebInPage(s, page, LAMBDA t : [s |-> t, v |-> WebNowNumber(t)]).v, id)), s)
  IN Put(done, SelectSeq(WebPageAt(done, page).deeds.active, LAMBDA one : one.key # 0))
DeedOfInput(d) ==
  LET outer == DeedLast(d, DeedNames)
      calm == [d EXCEPT !.last = 0]
  IN IF outer # 0 THEN [d |-> IF d.last = outer THEN calm ELSE d, id |-> outer] ELSE IF d.last # 0 THEN [d |-> calm, id |-> d.last] ELSE DeedNext(d)
\* Forgets the keys that are down as the focus leaves a document, and the pointers too as its window loses the system focus.
DeedsUnkeyed(s, page) == LET deeds == WebPageAt(s, page).deeds IN IF deeds.last = 0 /\ deeds.buttons = <<>> THEN s ELSE NoteWebPageAt(s, page, [deeds |-> [deeds EXCEPT !.last = 0, !.buttons = <<>>]])
DeedsReset(s, page) ==
  LET deeds == WebPageAt(s, page).deeds
      Solve(d, key) == LET next == DeedNext(d) IN DeedNamed(next.d, key, next.id)
      solved == WebFold(Solve, deeds, SortInts({deeds.downs[pointer] : pointer \in DOMAIN deeds.downs}))
      s1 == NoteWebPageAt(s, page, [deeds |-> [solved EXCEPT !.last = 0, !.buttons = <<>>, !.downs = <<>>, !.pointers = <<>>]])
  IN IF WebPageAt(s, page).isClosed \/ (deeds.last = 0 /\ deeds.buttons = <<>> /\ deeds.downs = <<>> /\ deeds.pointers = <<>>) THEN s ELSE WebInPage(s1, page, LAMBDA t : [s |-> DeedsTold(t)]).s

\* Notes when the entries of the current page were shown, or when it became known that no frame shows them (§5.4 and §5.5).
DeedsShown(s, now) == DeedsTold(DeedsMarked(s, now, TRUE))
DeedsUnseen(s) == DeedsTold(DeedsMarked(s, WebNowNumber(s), FALSE))
DeedsHidden(s, page) == IF WebPageAt(s, page).isClosed \/ WebPageAt(s, page).worker # Absent THEN s ELSE DeedsReset(WebInPage(s, page, LAMBDA t : [s |-> DeedsUnseen(t)]).s, page)
DeedsMarked(s, now, isPainted) ==
  LET deeds == WebPage(s).deeds
      Mark(entry) == IF entry.end # Absent \/ entry.to = Absent THEN entry ELSE [entry EXCEPT !.end = now, !.isPainted = isPainted]
  IN IF \A i \in DOMAIN deeds.list : deeds.list[i].end # Absent THEN s ELSE NoteWebPage(s, [deeds |-> [deeds EXCEPT !.list = [i \in DOMAIN @ |-> Mark(@[i])] \o <<>>]])
\* A dialog stops the page, which shows nothing that the events before it changed.
DeedsHalted(s) ==
  LET deeds == WebPage(s).deeds
      now == WebNowNumber(s)
  IN IF deeds.list = <<>> THEN s ELSE NoteWebPage(s, [deeds |-> [deeds EXCEPT !.list = [i \in DOMAIN @ |-> IF @[i].end # Absent THEN @[i] ELSE [@[i] EXCEPT !.end = now]] \o <<>>]])
\* Reports the entries that are done, in the order of their events (§5.6).
DeedsTold(s) ==
  LET deeds == WebPage(s).deeds
      entry == deeds.list[1]
      isFirst == ~deeds.hasFirst /\ entry.id # 0
      rest == NoteWebPage(s, [deeds |-> [deeds EXCEPT !.list = Tail(@), !.hasFirst = @ \/ isFirst]])
      late == NumSub(entry.end, entry.start)
      duration == NumMul(MathRound(NumDivide(MathMax2(late, PosZero), NumFromInt(8))), NumFromInt(8))
      Tell(t, kind) ==
        LET here == PerfHere(t)
            made == PerfEntry(here.s, "PerformanceEventTiming", entry.name, kind, entry.start, duration,
                              [from |-> entry.from, to |-> entry.to, cancelable |-> entry.cancelable, target |-> entry.target, selector |-> entry.selector, id |-> entry.id, paint |-> IF entry.isPainted THEN entry.end ELSE PosZero])
        IN PerfQueue(made.s, here.v, made.v)
      first == IF isFirst THEN Tell(rest, N("first-input")) ELSE rest
      told == IF NumLess(duration, NumFromInt(16)) THEN first ELSE Tell(first, N("event"))
  IN IF deeds.list = <<>> THEN s ELSE IF entry.id = Absent \/ entry.end = Absent \/ entry.to = Absent THEN s ELSE DeedsTold(told)
\* Whether an entry is long enough for the timeline or for an observer's options (§5.7).
DeedIsLong(s, entry, options) ==
  LET least == IF "durationThreshold" \in DOMAIN options THEN MathMax2(NumFromInt(16), options["durationThreshold"].value) ELSE NumFromInt(104) IN
  PerfKind(s, entry) # N("event") \/ ~NumLess(Slots(s, entry).duration, least)

PerformanceEventTiming_get_processingStart(s, this) == Ok(s, Num(PerfMore(s, this).from))
PerformanceEventTiming_get_processingEnd(s, this) == Ok(s, Num(PerfMore(s, this).to))
PerformanceEventTiming_get_cancelable(s, this) == Ok(s, PerfMore(s, this).cancelable)
PerformanceEventTiming_get_target(s, this) == LET target == PerfMore(s, this).target IN IF WebIsNode(s, target) THEN SightGiven(s, target) ELSE Ok(s, Null)
PerformanceEventTiming_get_targetSelector(s, this) == Ok(s, Str(PerfMore(s, this).selector))
PerformanceEventTiming_get_interactionId(s, this) == Ok(s, IntV(PerfMore(s, this).id))
\* The numbers of events and of interactions (§3.3 and §3.4).
Performance_get_interactionCount(s, this) == Ok(s, IntV(WebPageAt(s, WebHomeOf(s, this)).deeds.count))
DeedCounted(s, page, type, count) ==
  LET window == WebWindowAt(s, page)
      here == WebSlotOr(s, window, "performance", Null)
      made == IF here = Null THEN Null ELSE WebSlotOr(s, here, "eventCounts", Null)
  IN IF made = Null THEN s ELSE WebLikeCall(s, made, TRUE, "set", <<Str(type), IntV(count)>>).s
Performance_get_eventCounts(s, this) ==
  LET made == WebSame(s, this, "eventCounts", "EventCounts", <<>>)
      counts == WebPageAt(s, WebHomeOf(s, this)).deeds.counts
      Put(state, type) == WebLikeCall(state, Val(made), TRUE, "set", <<type, IntV(IF type.value \in DOMAIN counts THEN counts[type.value] ELSE 0)>>).s
  IN IF WebSlotOr(s, this, "eventCounts", Null) # Null THEN made ELSE Ok(WebFold(Put, made.s, PerfEventTypes), Val(made))
