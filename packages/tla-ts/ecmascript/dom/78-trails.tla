\* What a user's interactions led to (Soft Navigations). An interaction is a cell [isTrail, id, page, start, scroll, input, type, url,
\* paint, best, largest, isCommitted], which the script that it runs keeps as its continuation state and hands to its jobs, timers and
\* other tasks. So it also holds a scheduler's state, abort and priority. A page keeps trails: contexts are its interactions,
\* candidate the last one that changed the address, marked the nodes that each one changed and spread the elements that this reached, as
\* [trail, count], where a higher count is of a later change, and navigation the current navigation id.
TrailStart == [contexts |-> <<>>, candidate |-> Null, last |-> Null, count |-> 0, marked |-> <<>>, spread |-> <<>>, navigation |-> 100]
TrailsNoted(s, fields) == NoteWebPage(s, [trails |-> fields @@ WebPage(s).trails])
\* The interaction that led to what runs now, or Null.
TrailHere(s) ==
  LET frame == PostState(s)
      slots == O(s, frame).slots
  IN IF ~IsObject(frame) THEN Null ELSE IF "isTrail" \in DOMAIN slots THEN frame ELSE IF "trail" \in DOMAIN slots THEN slots.trail ELSE Null
TrailIn(s, page) == LET trail == TrailHere(s) IN IF trail = Null THEN Null ELSE IF O(s, trail).slots.page = page THEN trail ELSE Null
TrailFrame(s, trail) == WebContinue(s, [contextFrame |-> IF trail = Null THEN Undefined ELSE trail])
\* Makes what comes next part of a page's interaction with an id, which starts at a time (§3.4).
TrailEnter(s, page, start, id) ==
  LET trails == WebPageAt(s, page).trails
      at == SelectSeq(trails.contexts, LAMBDA one : O(s, one).slots.id = id)
      made == StreamCell(s, [isTrail |-> TRUE, abort |-> Null, priority |-> SV("user-visible"), id |-> id, page |-> page, start |-> start, scroll |-> Absent, input |-> Absent,
                             type |-> Null, url |-> Absent, paint |-> Absent, best |-> Absent, largest |-> Null, isCommitted |-> FALSE])
      s1 == IF at = <<>> THEN NoteWebPageAt(made.s, page, [trails |-> [trails EXCEPT !.contexts = Append(@, made.v)]]) ELSE s
      trail == IF at = <<>> THEN made.v ELSE at[1]
  IN IF ~WebState(s).isTiming \/ id \in {0, Absent} THEN s ELSE TrailFrame(WebInPage(s1, page, LAMBDA t : [s |-> TrailsStopped(t, "input", trail)]).s, trail)
\* An input or a scroll ends the paints of the other interactions that have painted.
TrailsStopped(s, field, trail) ==
  LET Stop(t, one) == LET slots == O(t, one).slots IN IF one = trail \/ slots.paint = Absent \/ slots[field] # Absent THEN t ELSE SetSlots(t, one, field :> WebNowNumber(s))
  IN WebFold(Stop, s, WebPage(s).trails.contexts)
\* Notes that a node was inserted or changed (§4.3).
TrailMarked(s, node) ==
  LET page == IF PostState(s) = Undefined THEN 0 ELSE WebPageOfNode(s, node)
      trail == IF page = 0 THEN Null ELSE TrailIn(s, page)
      trails == WebPageAt(s, page).trails
      count == IF trails.last = trail THEN trails.count ELSE trails.count + 1
  IN IF trail = Null THEN s ELSE IF WebRoot(s, node) # WebPageAt(s, page).document THEN s
     ELSE NoteWebPageAt(s, page, [trails |-> [trails EXCEPT !.last = trail, !.count = count, !.marked = (node :> [trail |-> trail, count |-> count]) @@ @]])
TrailAttrs == {N("class"), N("style"), N("src"), N("srcset"), N("poster"), N("href"), N("data"), N("value")}
TrailLater(one, other) == IF one = Absent THEN other ELSE IF other = Absent THEN one ELSE IF one.count > other.count THEN one ELSE other
\* The last change of a node or of one that holds it.
TrailOver(s, marked, node, last) == IF node = Null THEN last ELSE TrailOver(s, marked, O(s, node).slots.parent, IF node \in DOMAIN marked THEN TrailLater(marked[node], last) ELSE last)

\* Tells the interactions of what a frame painted (§4.2 and §6.4): the images and texts that no frame painted before, and those of elements
\* that another interaction has changed since then.
TrailsRun(s, got, pictures, texts, now) ==
  LET trails == WebPage(s).trails
      sights == WebPage(s).sights
      Tracks(map, sight) ==
        LET own == TrailOver(s, trails.marked, sight.element, Absent)
            last == IF "nodes" \in DOMAIN sight THEN WebFold(LAMBDA best, node : TrailOver(s, trails.marked, node, best), own, sight.nodes) ELSE own
            known == IF sight.element \in DOMAIN map THEN map[sight.element] ELSE Absent
            best == TrailLater(known, last)
        IN IF best = Absent THEN map ELSE (sight.element :> best) @@ map
      every == pictures \o texts
      reached == WebFold(Tracks, <<>>, every)
      Before(element) == IF element \in DOMAIN trails.spread THEN trails.spread[element] ELSE Absent
      IsLater(element) == Before(element) = Absent \/ (IF Before(element) = Absent THEN FALSE ELSE reached[element].count > Before(element).count)
      spread == [element \in {x \in DOMAIN reached : IsLater(x)} |-> reached[element]] @@ trails.spread
      IsFresh(sight) == IF "key" \in DOMAIN sight THEN <<sight.element, sight.key>> \notin sights.done ELSE sight.element \notin sights.texts
      IsCounted(sight) == IF sight.element \notin DOMAIN spread THEN FALSE ELSE IsFresh(sight) \/ Before(sight.element) = Absent \/ (IF Before(sight.element) = Absent THEN FALSE ELSE Before(sight.element).trail # spread[sight.element].trail)
      counted == SelectSeq(every, IsCounted)
      painted == WebUnique([i \in DOMAIN counted |-> spread[counted[i].element].trail] \o <<>>, 1, <<>>)
      IsOpen(trail) == LET slots == O(s, trail).slots IN (slots.scroll = Absent \/ (IF slots.scroll = Absent THEN FALSE ELSE ~NumLess(slots.scroll, now))) /\ (slots.input = Absent \/ (IF slots.input = Absent THEN FALSE ELSE ~NumLess(slots.input, now)))
      Best(trail) == IF ~IsOpen(trail) THEN Absent ELSE SightBest(got, O(s, trail).slots.best, SelectSeq(counted, LAMBDA sight : spread[sight.element].trail = trail))
      found == SelectSeq([i \in DOMAIN painted |-> [trail |-> painted[i], best |-> Best(painted[i])]] \o <<>>, LAMBDA one : one.best # Absent)
      Begin(t, one) == TrailNavigated(IF O(t, one.trail).slots.paint = Absent THEN SetSlots(t, one.trail, [paint |-> now]) ELSE t, one.trail)
      Tell(t, one) ==
        LET here == PerfHere(t)
            start == O(t, one.trail).slots.start
            largest == SightPaint(here.s, one.best, now)
            entry == PerfEntry(largest.s, "InteractionContentfulPaint", <<>>, N("interaction-contentful-paint"), start, NumSub(now, start), [trail |-> one.trail, largest |-> largest.v, paint |-> now])
        IN SetSlots(PerfQueue(entry.s, here.v, entry.v), one.trail, [largest |-> entry.v, best |-> [size |-> one.best.size, width |-> one.best.width, height |-> one.best.height]])
  IN IF trails.contexts = <<>> THEN s ELSE IF trails.marked = <<>> THEN s ELSE WebFold(Tell, WebFold(Begin, TrailsNoted(s, [spread |-> spread]), found), found)
\* A document gets another address without a load (§5.2).
TrailCommit(s, url, type) ==
  LET trail == TrailIn(s, s.realmId)
      s1 == IF O(s, trail).slots.url = Absent THEN SetSlots(s, trail, [url |-> url, type |-> Str(type)]) ELSE s
  IN IF trail = Null THEN s ELSE IF url = WebWriteUrl(WebDocumentUrl(s, WebPage(s).document)) THEN s ELSE TrailNavigated(TrailsNoted(s1, [candidate |-> trail]), trail)
\* Reports a soft navigation once its interaction has both changed the address and painted.
TrailNavigated(s, trail) ==
  LET slots == O(s, trail).slots
      trails == WebPage(s).trails
      here == PerfHere(TrailsNoted(SetSlots(s, trail, [isCommitted |-> TRUE]), [navigation |-> trails.navigation + 7]))
      entry == PerfEntry(here.s, "PerformanceSoftNavigation", slots.url, N("soft-navigation"), slots.start, NumSub(slots.paint, slots.start), [trail |-> trail, paint |-> slots.paint])
  IN IF slots.isCommitted \/ trails.candidate # trail \/ slots.url = Absent \/ slots.paint = Absent THEN s ELSE PerfQueue(entry.s, here.v, entry.v)

TrailSlots(s, this) == O(s, PerfMore(s, this).trail).slots
InteractionContentfulPaint_get_largestContentfulPaint(s, this) == Ok(s, PerfMore(s, this).largest)
InteractionContentfulPaint_get_interactionId(s, this) == Ok(s, IntV(TrailSlots(s, this).id))
PerformanceSoftNavigation_get_navigationType(s, this) == Ok(s, TrailSlots(s, this).type)
PerformanceSoftNavigation_get_interactionId(s, this) == Ok(s, IntV(TrailSlots(s, this).id))
PerformanceSoftNavigation_getLargestInteractionContentfulPaint(s, this, a) == Ok(s, TrailSlots(s, this).largest)
