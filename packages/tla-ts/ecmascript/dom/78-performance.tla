\* The page's clock and its performance entries (High Resolution Time, Performance Timeline, User Timing, Resource Timing and
\* Navigation Timing). The Performance object keeps buffer, all the entries of the timeline; second, the resource entries
\* that found no room; and observers, each [observer, options]. The page keeps when the steps of its load happened, and the
\* resources that came before a script asked for the timeline.
WebClockTick(s) == LET state == WebState(s) IN ProfTold(SetWebState(s, IF state.tenths = 9 THEN [time |-> state.time + 1, tenths |-> 0] ELSE [tenths |-> state.tenths + 1]))
WebClockNumber(s) == LET state == WebState(s) IN IF state.tenths = 0 THEN NumFromInt(state.time) ELSE NumDivide(NumFromInt(state.time * 10 + state.tenths), NumFromInt(10))
\* The time since the current page's own time origin.
WebNowNumber(s) == WebClockSince(s, WebPage(s).born)
WebClockSince(s, born) == IF born = 0 THEN WebClockNumber(s) ELSE LET state == WebState(s) IN NumDivide(NumFromInt((state.time - born) * 10 + state.tenths), NumFromInt(10))
Performance_now(s, this, a) == LET s1 == WebClockTick(s) IN Ok(s1, Num(WebNowNumber(s1)))
WebOriginNumber(s) ==
  LET origin == WebState(s).timeOrigin IN
  IF origin = Absent THEN WebStopWhere("a date without the page's time origin") ELSE NumAdd(NumMul(NumFromInt(origin[1]), NumFromInt(1000000)), NumFromInt(origin[2] + WebPage(s).born))
Performance_get_timeOrigin(s, this) == Ok(s, Num(WebOriginNumber(s)))
Window_get_performance(s, this) == PerfObject(TourRead(s, "its performance"), this)
PerfObject(s, this) ==
  WebSame(s, this, "performance", "Performance", [listeners |-> <<>>, handlers |-> <<>>, buffer |-> <<>>, second |-> <<>>, observers |-> <<>>, isQueued |-> FALSE, limit |-> 250, isFull |-> FALSE, dropped |-> <<>>, isNavigated |-> FALSE])
WindowOrWorkerGlobalScope_get_performance(s, this) == Window_get_performance(s, this)
PerfHere(s) == LET made == PerfNavigated(PerfObject(s, Intrinsic(s, "GlobalObject"))) IN [s |-> made.s, v |-> Val(made)]
\* The navigation and visibility entries, which a page has from its start.
PerfNavigated(r) ==
  LET v == Val(r)
      page == WebResourceOf(WebPageUrl(r.s))
      isTurned == WebPage(r.s).redirects > 0
      at == NumAdd(PerfTenths(2), NumFromInt(WebPage(r.s).arrived.turned))
      fetch == IF ~isTurned THEN PerfTenths(1) ELSE IF NumLess(at, PerfAfter(r.s, 5)) THEN at ELSE PerfTenths(2)
      entry == PerfEntry(r.s, "PerformanceNavigationTiming", WebPageUrlUnits(r.s), N("navigation"), PosZero, PosZero,
                         [initiator |-> N("navigation"), isBlocking |-> FALSE, times |-> [redirect |-> IF isTurned THEN PerfTenths(1) ELSE PosZero, turned |-> IF isTurned THEN fetch ELSE PosZero, fetch |-> fetch, response |-> PerfAfter(r.s, 5), end |-> PerfAfter(r.s, 8)], isShared |-> TRUE]
                         @@ (IF WebPage(r.s).arrived # Absent THEN WebPage(r.s).arrived ELSE [size |-> Len(WebUtf8Encode(WebPage(r.s).markup)), status |-> 200, content |-> N("text/html"), server |-> IF page = Absent THEN Absent ELSE FetchGet(page.list, N("server-timing"))]))
      seen == PerfEntry(entry.s, "VisibilityStateEntry", N("visible"), N("visibility-state"), PosZero, PosZero, <<>>)
      s1 == SetSlots(seen.s, v, [isNavigated |-> TRUE, buffer |-> <<entry.v, seen.v>> \o Slots(r.s, v).buffer])
  IN IF Slots(r.s, v).isNavigated THEN r ELSE Ok(SightsTimed(WebFold(PerfResource, NoteWebPage(s1, [resources |-> <<>>]), WebPage(s1).resources)), v)
\* The timeline of a Window that a new document took over, whose entries of the last document's load go.
PerfRenewed(s) ==
  LET v == WebSlotOr(s, Intrinsic(s, "GlobalObject"), "performance", Null)
      kept == SelectSeq(Slots(s, v).buffer, LAMBDA entry : PerfKind(s, entry) \notin {N("navigation"), N("visibility-state")})
        renewed == NoteWebPage(s, [sights |-> SightStart])
  IN IF v = Null THEN renewed ELSE SetSlots(renewed, v, [isNavigated |-> FALSE, buffer |-> kept])
\* A time some tenths after the page's response came.
PerfAfter(s, n) == NumAdd(PerfLoadTime(s, "respond"), PerfTenths(n))
PerfTenths(n) == NumDivide(NumFromInt(n), NumFromInt(10))
WebPageUrlUnits(s) == WebWriteUrlWithout(WebPageUrl(s))
PerfVisit(s) == IF WebPage(s).worker = Absent THEN WebPage(s).trails.navigation ELSE 0
PerfEntry(s, iface, name, kind, start, duration, more) == WebAlloc(s, iface, [name |-> name, kind |-> kind, start |-> start, duration |-> duration, navigation |-> PerfVisit(s), more |-> more])
PerfNamed(s, v) == Slots(s, v).name
PerfKind(s, v) == Slots(s, v).kind
PerfMore(s, v) == Slots(s, v).more
PerformanceEntry_get_name(s, this) == Ok(s, Str(PerfNamed(s, this)))
PerformanceEntry_get_entryType(s, this) == Ok(s, Str(PerfKind(s, this)))
PerformanceEntry_get_startTime(s, this) == Ok(s, Num(Slots(s, this).start))
PerformanceEntry_get_duration(s, this) == Ok(s, Num(IF PerfKind(s, this) = N("navigation") THEN PerfLoadTime(s, "loadEnd") ELSE Slots(s, this).duration))
VisibilityStateEntry_get_name(s, this) == PerformanceEntry_get_name(s, this)
VisibilityStateEntry_get_entryType(s, this) == PerformanceEntry_get_entryType(s, this)
VisibilityStateEntry_get_startTime(s, this) == PerformanceEntry_get_startTime(s, this)
VisibilityStateEntry_get_duration(s, this) == PerformanceEntry_get_duration(s, this)
PerformanceEntry_get_navigationId(s, this) == Ok(s, IntV(Slots(s, this).navigation))

\* The entries of a list with a name and a type, each Absent for any, by their start.
PerfFilter(s, list, name, kind) ==
  LET kept == SelectSeq(list, LAMBDA v : (IF name = Absent THEN TRUE ELSE PerfNamed(s, v) = name.value) /\ (IF kind = Absent THEN TRUE ELSE PerfKind(s, v) = kind.value))
      Put(acc, v) ==
        LET later == SelectSeq([i \in DOMAIN acc |-> i], LAMBDA i : NumLess(Slots(s, v).start, Slots(s, acc[i]).start))
            at == IF later = <<>> THEN Len(acc) + 1 ELSE later[1]
        IN SubSeq(acc, 1, at - 1) \o <<v>> \o SubSeq(acc, at, Len(acc))
  IN WebFold(Put, <<>>, kept)
PerfTimeline(s, this, name, kind) == LET page == PerfNavigated(Ok(s, this)) IN CreateArrayFromList(page.s, SelectSeq(PerfFilter(page.s, Slots(page.s, this).buffer, name, kind), LAMBDA v : PerfKind(page.s, v) \notin PerfUntimed))
Performance_getEntries(s, this, a) == PerfTimeline(s, this, Absent, Absent)
Performance_getEntriesByType(s, this, a) == PerfTimeline(s, this, Absent, a[1])
Performance_getEntriesByName(s, this, a) == PerfTimeline(s, this, a[1], a[2])
PerformanceObserverEntryList_getEntries(s, this, a) == CreateArrayFromList(s, PerfFilter(s, Slots(s, this).list, Absent, Absent))
PerformanceObserverEntryList_getEntriesByType(s, this, a) == CreateArrayFromList(s, PerfFilter(s, Slots(s, this).list, Absent, a[1]))
PerformanceObserverEntryList_getEntriesByName(s, this, a) == CreateArrayFromList(s, PerfFilter(s, Slots(s, this).list, a[1], a[2]))

\* Observers (Performance Timeline §4 and §5).
\* The entries that wait for an observer, for the types that have a limit, and those types that the timeline itself leaves out.
PerfRooms == (N("interaction-contentful-paint") :> 150) @@ (N("soft-navigation") :> 50) @@ (N("container") :> 150) @@ (N("long-animation-frame") :> 200) @@ (N("element") :> 150) @@ (N("event") :> 150) @@ (N("largest-contentful-paint") :> 150) @@ (N("layout-shift") :> 150) @@ (N("longtask") :> 200)
PerfUntimed == DOMAIN PerfRooms \ {N("long-animation-frame"), N("soft-navigation")}
PerfWorkerTypes == <<SV("mark"), SV("measure"), SV("resource")>>
PerfTypesOf(s) == IF WebPage(s).worker = Absent THEN PerfTypes ELSE PerfWorkerTypes
PerfTypes == <<SV("container"), SV("element"), SV("event"), SV("first-input"), SV("interaction-contentful-paint"), SV("largest-contentful-paint"), SV("layout-shift"), SV("long-animation-frame"), SV("longtask"), SV("mark"), SV("measure"), SV("navigation"), SV("paint"), SV("resource"), SV("soft-navigation"), SV("visibility-state")>>
PerformanceObserver_new(s, this, a) == Ok(SetSlots(TourRead(s, "its performance"), this, [callback |-> a[1], list |-> <<>>, mode |-> "undefined", wantsDropped |-> FALSE]), this)
PerformanceObserver_get_supportedEntryTypes(s, this) == LET here == PerfHere(s) IN WebKeptArray(here.s, here.v, "supported", PerfTypesOf(s))
PerfWants(options, kind) == Str(kind) \in (IF "type" \in DOMAIN options THEN {options["type"]} ELSE Range(options["entryTypes"]))
PerformanceObserver_observe(s, this, a) ==
  LET options == a[1]
      hasMany == "entryTypes" \in DOMAIN options
      hasOne == "type" \in DOMAIN options
      mode == Slots(s, this).mode
      s1 == SetSlots(s, this, [mode |-> IF hasMany THEN "multiple" ELSE "single", wantsDropped |-> TRUE])
      kinds == IF hasMany THEN SelectSeq(options["entryTypes"], LAMBDA x : x \in Range(PerfTypesOf(s))) ELSE IF options["type"] \in Range(PerfTypesOf(s)) THEN <<options["type"]>> ELSE <<>>
      here == PerfHere(s1)
      observers == Slots(here.s, here.v).observers
      known == SelectSeq([i \in DOMAIN observers |-> i], LAMBDA i : observers[i].observer = this)
      list == IF known = <<>> \/ hasMany THEN <<options>> ELSE Append(SelectSeq(observers[known[1]].options, LAMBDA x : x["type"] # options["type"]), options)
      registered == [observer |-> this, options |-> list]
      s2 == SetSlots(here.s, here.v, [observers |-> IF known = <<>> THEN Append(observers, registered) ELSE [observers EXCEPT ![known[1]] = registered]])
      isBuffered == hasOne /\ WebHasOption(options, "buffered")
      found == PerfFilter(s2, Slots(s2, here.v).buffer, Absent, options["type"])
      s3 == PerfNotify(SetSlots(s2, this, [list |-> Slots(s2, this).list \o found]), here.v)
  IN CASE ~hasMany /\ ~hasOne -> ThrowTypeError(s)
       [] hasMany /\ (hasOne \/ "buffered" \in DOMAIN options) -> ThrowTypeError(s)
       [] (mode = "single" /\ hasMany) \/ (mode = "multiple" /\ hasOne) -> WebThrow(s, "InvalidModificationError")
       [] kinds = <<>> -> Ok(s1, Undefined)
       [] OTHER -> Ok(IF isBuffered THEN s3 ELSE s2, Undefined)
PerformanceObserver_disconnect(s, this, a) ==
  LET here == PerfHere(s) IN
  Ok(SetSlots(SetSlots(here.s, here.v, [observers |-> SelectSeq(Slots(here.s, here.v).observers, LAMBDA x : x.observer # this)]), this, [list |-> <<>>]), Undefined)
PerformanceObserver_takeRecords(s, this, a) == CreateArrayFromList(SetSlots(s, this, [list |-> <<>>]), Slots(s, this).list)
PerfNotify(s, here) == IF Slots(s, here).isQueued THEN s ELSE WebAddTimer(SetSlots(s, here, [isQueued |-> TRUE]), NumFromInt(0), [kind |-> "performance", here |-> here]).s
PerfRun(s, task) ==
  LET Step(state, one) ==
        LET slots == Slots(state, one.observer)
            list == WebAlloc(SetSlots(state, one.observer, [list |-> <<>>, wantsDropped |-> FALSE]), "PerformanceObserverEntryList", [list |-> slots.list])
            init == OrdinaryObjectCreate(list.s, Intrinsic(list.s, "ObjectPrototype"))
            lost == Slots(state, task.here).dropped
            wanted == SetToSeqFrom({kind \in DOMAIN lost : \E i \in DOMAIN one.options : PerfWants(one.options[i], kind)}, <<>>)
            dropped == WebFold(LAMBDA acc, kind : acc + lost[kind], 0, wanted)
            s1 == IF slots.wantsDropped THEN CreateDataProperty(init.s, Val(init), SV("droppedEntriesCount"), IntV(dropped)).s ELSE init.s
            r == WebLeaveScript(Call(WebEnterCallback(s1, slots.callback, N("PerformanceObserverCallback")), slots.callback, one.observer, <<list.v, one.observer, Val(init)>>))
        IN IF slots.list = <<>> THEN state ELSE IF r.c.type = "throw" THEN WebReportFor(r.s, slots.callback, r.c.value) ELSE r.s
      s0 == SetSlots(s, task.here, [isQueued |-> FALSE])
  IN WebFold(Step, s0, Slots(s0, task.here).observers)
\* Queues an entry for the observers, and for the timeline's buffer.
PerfTell(s, here, entry) ==
  LET kind == PerfKind(s, entry)
      Step(state, one) == IF \E i \in DOMAIN one.options : PerfWants(one.options[i], kind) /\ DeedIsLong(s, entry, one.options[i]) THEN SetSlots(state, one.observer, [list |-> Append(Slots(state, one.observer).list, entry)]) ELSE state
      observers == Slots(s, here).observers
  IN IF observers = <<>> THEN s ELSE PerfNotify(WebFold(Step, s, observers), here)
PerfQueue(s, here, entry) ==
  LET kind == PerfKind(s, entry)
      s1 == PerfTell(s, here, entry)
      isFull == kind \in DOMAIN PerfRooms /\ (IF kind \in DOMAIN PerfRooms THEN Len(SelectSeq(Slots(s1, here).buffer, LAMBDA v : PerfKind(s, v) = kind)) >= PerfRooms[kind] ELSE FALSE)
  IN
  IF kind = N("resource") THEN PerfTell(PerfAddResource(s, here, entry), here, entry) ELSE IF ~DeedIsLong(s, entry, <<>>) THEN s1 ELSE IF isFull THEN SetSlots(s1, here, [dropped |-> PerfLost(s1, here, kind, 1)]) ELSE SetSlots(s1, here, [buffer |-> Append(Slots(s1, here).buffer, entry)])
PerfLost(s, here, kind, count) == LET lost == Slots(s, here).dropped IN (kind :> (count + (IF kind \in DOMAIN lost THEN lost[kind] ELSE 0))) @@ lost

\* Marks and measures (User Timing §2).
PerfTimingNames ==
  {N("navigationStart"), N("unloadEventStart"), N("unloadEventEnd"), N("redirectStart"), N("redirectEnd"), N("fetchStart"), N("domainLookupStart"), N("domainLookupEnd"), N("connectStart"), N("connectEnd"),
   N("secureConnectionStart"), N("requestStart"), N("responseStart"), N("responseEnd"), N("domLoading"), N("domInteractive"), N("domContentLoadedEventStart"), N("domContentLoadedEventEnd"), N("domComplete"),
   N("loadEventStart"), N("loadEventEnd")}
PerfCopy(s, options) == IF "detail" \in DOMAIN options THEN Window_structuredClone(s, Null, <<options["detail"], <<>>>>) ELSE Ok(s, Null)
PerformanceMark_new(s, this, a) ==
  LET options == a[2]
      hasStart == "startTime" \in DOMAIN options
      start == IF hasStart THEN options["startTime"].value ELSE WebNowNumber(s)
      copy == PerfCopy(s, options)
  IN CASE a[1].value \in PerfTimingNames -> WebThrow(s, "SyntaxError")
       [] hasStart /\ NumLess(start, PosZero) -> ThrowTypeError(s)
       [] IsAbrupt(copy) -> copy
       [] OTHER -> Ok(SetSlots(copy.s, this, [name |-> a[1].value, kind |-> N("mark"), start |-> start, duration |-> PosZero, navigation |-> PerfVisit(s), more |-> <<>>, detail |-> Val(copy)]), this)
PerformanceMark_get_detail(s, this) == Ok(s, Slots(s, this).detail)
PerformanceMeasure_get_detail(s, this) == Ok(s, Slots(s, this).detail)
Performance_mark(s, this, a) ==
  LET mark == WebAlloc(WebClockTick(s), "PerformanceMark", <<>>)
      made == PerformanceMark_new(mark.s, mark.v, a)
      page == PerfNavigated(Ok(made.s, this))
  IN IF IsAbrupt(made) THEN made ELSE Ok(PerfQueue(page.s, this, mark.v), mark.v)
PerfClear(s, this, kind, name) ==
  LET IsGone(v) == PerfKind(s, v) = kind /\ (IF name = Absent THEN TRUE ELSE PerfNamed(s, v) = name.value) IN
  Ok(SetSlots(s, this, [buffer |-> SelectSeq(Slots(s, this).buffer, LAMBDA v : ~IsGone(v))]), Undefined)
Performance_clearMarks(s, this, a) == PerfClear(s, this, N("mark"), a[1])
Performance_clearMeasures(s, this, a) == PerfClear(s, this, N("measure"), a[1])
\* The time that a mark's name or a number gives, as a completion with a number.
PerfMarkTime(s, this, v) ==
  LET marks == SelectSeq(Slots(s, this).buffer, LAMBDA entry : PerfKind(s, entry) = N("mark") /\ PerfNamed(s, entry) = v.value)
      timing == PerfTimingOf(s, v.value)
  IN CASE v.type = "number" -> IF NumLess(v.value, PosZero) THEN ThrowTypeError(s) ELSE Ok(s, v)
       [] v.value = N("navigationStart") -> Ok(s, Num(PosZero))
       [] v.value \in PerfTimingNames -> IF timing = Absent THEN WebThrow(s, "InvalidAccessError") ELSE Ok(s, Num(timing))
       [] marks = <<>> -> WebThrow(s, "SyntaxError")
       [] OTHER -> Ok(s, Num(Slots(s, marks[Len(marks)]).start))
Performance_measure(s0, this, a) ==
  LET s == PerfNavigated(Ok(WebClockTick(s0), this)).s
      isRecord == "type" \notin DOMAIN a[2]
      options == IF isRecord THEN a[2] ELSE <<>>
      Gives(name) == name \in DOMAIN options
      isGiven == Gives("start") \/ Gives("end") \/ Gives("duration") \/ Gives("detail")
      At(v) == PerfMarkTime(s, this, v)
      Given(name) == At(options[name])
      start == CASE Gives("start") -> Given("start") [] Gives("duration") /\ Gives("end") -> Given("duration") [] ~isRecord -> At(a[2]) [] OTHER -> Ok(s, Num(PosZero))
      end == CASE a[3] # Absent -> At(a[3]) [] Gives("end") -> Given("end") [] Gives("start") /\ Gives("duration") -> Given("duration") [] OTHER -> Ok(s, Num(WebNowNumber(s)))
      isFromEnd == ~Gives("start") /\ Gives("duration") /\ Gives("end")
      isFromStart == a[3] = Absent /\ ~Gives("end") /\ Gives("start") /\ Gives("duration")
      startTime == IF isFromEnd THEN NumSubtract(Val(end).value, Val(start).value) ELSE Val(start).value
      endTime == IF isFromStart THEN NumAdd(Val(start).value, Val(end).value) ELSE Val(end).value
      copy == PerfCopy(s, options)
      entry == WebAlloc(copy.s, "PerformanceMeasure",
                        [name |-> a[1].value, kind |-> N("measure"), start |-> startTime, duration |-> NumSubtract(endTime, startTime), navigation |-> PerfVisit(s), more |-> <<>>, detail |-> Val(copy)])
  IN CASE isGiven /\ (a[3] # Absent \/ (~Gives("start") /\ ~Gives("end")) \/ (Gives("start") /\ Gives("end") /\ Gives("duration"))) -> ThrowTypeError(s)
       [] IsAbrupt(end) -> end
       [] IsAbrupt(start) -> start
       [] IsAbrupt(copy) -> copy
       [] OTHER -> Ok(PerfQueue(entry.s, this, entry.v), entry.v)

\* The page's load (Navigation Timing). The page keeps the times of its steps as numbers, each once it happened.
PerfStep(s, name) == NoteWebPage(s, [steps |-> name :> WebNowNumber(s) @@ WebPage(s).steps])
PerfLoadTime(s, name) == LET steps == WebPage(s).steps IN IF name \in DOMAIN steps THEN steps[name] ELSE PosZero
PerfLoaded(s) ==
  LET s1 == PerfStep(s, "loadEnd")
      here == PerfObject(s1, Intrinsic(s1, "GlobalObject"))
      slots == Slots(s1, Val(here))
  IN IF "performance" \notin DOMAIN O(s1, Intrinsic(s1, "GlobalObject")).slots THEN s1 ELSE IF ~slots.isNavigated THEN s1 ELSE PerfTell(s1, Val(here), slots.buffer[1])
PerfFetched == {N("fetchStart"), N("domainLookupStart"), N("domainLookupEnd"), N("connectStart"), N("connectEnd"), N("requestStart"), N("responseStart"), N("responseEnd"), N("domLoading")}
\* The time of a part of the load since its start, or Absent for one that didn't happen.
PerfTimingOf(s, name) ==
  LET Step(key) == IF key \in DOMAIN WebPage(s).steps THEN WebPage(s).steps[key] ELSE Absent IN
  CASE name = N("responseEnd") /\ "received" \in DOMAIN WebPage(s).steps -> IF WebPage(s).steps["received"] = PosZero THEN Absent ELSE WebPage(s).steps["received"]
    [] name \in {N("responseStart"), N("responseEnd"), N("domLoading")} -> PerfLoadTime(s, "respond")
    [] name \in PerfFetched -> PosZero
    [] name \in {N("redirectStart"), N("redirectEnd")} -> Step("redirect")
    [] name = N("unloadEventStart") -> Step("unloadStart")
    [] name = N("unloadEventEnd") -> Step("unloadEnd")
    [] name = N("domInteractive") -> Step("interactive")
    [] name = N("domContentLoadedEventStart") -> Step("contentStart")
    [] name = N("domContentLoadedEventEnd") -> Step("contentEnd")
    [] name = N("domComplete") -> Step("complete")
    [] name = N("loadEventStart") -> Step("loadStart")
    [] name = N("loadEventEnd") -> Step("loadEnd")
    [] OTHER -> Absent
Performance_get_timing(s, this) == WebSame(s, this, "timing", "PerformanceTiming", <<>>)
Performance_get_navigation(s, this) == WebSame(s, this, "navigation", "PerformanceNavigation", <<>>)
\* How the page was reached, where activated is absent for one that no navigation made.
PerfReached(s) ==
  LET activated == WebPage(s).activated
      type == IF activated = Absent THEN "push" ELSE activated.type
  IN IF type \in {"reload", "traverse"} THEN type ELSE "navigate"
PerformanceNavigation_get_type(s, this) == Ok(s, IntV(CASE PerfReached(s) = "reload" -> 1 [] PerfReached(s) = "traverse" -> 2 [] OTHER -> 0))
PerformanceNavigation_get_redirectCount(s, this) == Ok(s, IntV(WebPage(s).redirects))
PerfEpoch(s, name) == LET at == PerfTimingOf(s, name) IN Ok(s, Num(IF at = Absent THEN PosZero ELSE NumAdd(WebOriginNumber(s), MathFloor(at))))
PerformanceTiming_get_navigationStart(s, this) == Ok(s, Num(WebOriginNumber(s)))
PerformanceTiming_get_unloadEventStart(s, this) == PerfEpoch(s, N("unloadEventStart"))
PerformanceTiming_get_unloadEventEnd(s, this) == PerfEpoch(s, N("unloadEventEnd"))
PerformanceTiming_get_redirectStart(s, this) == PerfEpoch(s, N("redirectStart"))
PerformanceTiming_get_redirectEnd(s, this) == PerfEpoch(s, N("redirectEnd"))
PerformanceTiming_get_fetchStart(s, this) == PerfEpoch(s, N("fetchStart"))
PerformanceTiming_get_domainLookupStart(s, this) == PerfEpoch(s, N("domainLookupStart"))
PerformanceTiming_get_domainLookupEnd(s, this) == PerfEpoch(s, N("domainLookupEnd"))
PerformanceTiming_get_connectStart(s, this) == PerfEpoch(s, N("connectStart"))
PerformanceTiming_get_connectEnd(s, this) == PerfEpoch(s, N("connectEnd"))
PerformanceTiming_get_secureConnectionStart(s, this) == IF WebPageUrl(s).scheme = N("https") THEN PerfEpoch(s, N("connectStart")) ELSE Ok(s, IntV(0))
PerformanceTiming_get_requestStart(s, this) == PerfEpoch(s, N("requestStart"))
PerformanceTiming_get_responseStart(s, this) == PerfEpoch(s, N("responseStart"))
PerformanceTiming_get_responseEnd(s, this) == PerfEpoch(s, N("responseEnd"))
PerformanceTiming_get_domLoading(s, this) == PerfEpoch(s, N("domLoading"))
PerformanceTiming_get_domInteractive(s, this) == PerfEpoch(s, N("domInteractive"))
PerformanceTiming_get_domContentLoadedEventStart(s, this) == PerfEpoch(s, N("domContentLoadedEventStart"))
PerformanceTiming_get_domContentLoadedEventEnd(s, this) == PerfEpoch(s, N("domContentLoadedEventEnd"))
PerformanceTiming_get_domComplete(s, this) == PerfEpoch(s, N("domComplete"))
PerformanceTiming_get_loadEventStart(s, this) == PerfEpoch(s, N("loadEventStart"))
PerformanceTiming_get_loadEventEnd(s, this) == PerfEpoch(s, N("loadEventEnd"))
PerfLoad(s, name) == Ok(s, Num(PerfLoadTime(s, name)))
PerformanceNavigationTiming_get_unloadEventStart(s, this) == PerfLoad(s, "unloadStart")
PerformanceNavigationTiming_get_unloadEventEnd(s, this) == PerfLoad(s, "unloadEnd")
PerformanceNavigationTiming_get_domInteractive(s, this) == PerfLoad(s, "interactive")
PerformanceNavigationTiming_get_domContentLoadedEventStart(s, this) == PerfLoad(s, "contentStart")
PerformanceNavigationTiming_get_domContentLoadedEventEnd(s, this) == PerfLoad(s, "contentEnd")
PerformanceNavigationTiming_get_domComplete(s, this) == PerfLoad(s, "complete")
PerformanceNavigationTiming_get_loadEventStart(s, this) == PerfLoad(s, "loadStart")
PerformanceNavigationTiming_get_loadEventEnd(s, this) == PerfLoad(s, "loadEnd")
PerformanceNavigationTiming_get_type(s, this) == Ok(s, CASE PerfReached(s) = "reload" -> SV("reload") [] PerfReached(s) = "traverse" -> SV("back_forward") [] OTHER -> SV("navigate"))
PerformanceNavigationTiming_get_redirectCount(s, this) == Ok(s, IntV(WebPage(s).redirects))
PerformanceNavigationTiming_get_criticalCHRestart(s, this) == Ok(s, IntV(0))
\* Nothing prerenders a page here (Prerendering Revamped §4.2 and §4.4).
PerformanceNavigationTiming_get_activationStart(s, this) == Ok(s, IntV(0))
Document_get_prerendering(s, this) == Ok(s, False)
PerformanceNavigationTiming_get_notRestoredReasons(s, this) == Ok(s, Null)
PerformanceNavigationTiming_get_confidence(s, this) == IF PerfLoadTime(s, "loadEnd") = PosZero THEN Ok(s, Null) ELSE WebSame(s, this, "confidence", "PerformanceTimingConfidence", <<>>)
PerformanceTimingConfidence_get_randomizedTriggerRate(s, this) == Ok(s, IntV(0))
PerformanceTimingConfidence_get_value(s, this) == Ok(s, SV("high"))
PerformanceTimingConfidence_toJSON(s, this, a) ==
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype")) IN Ok(CreateDataProperty(CreateDataProperty(o.s, Val(o), SV("randomizedTriggerRate"), IntV(0)).s, Val(o), SV("value"), SV("high")).s, Val(o))

\* Resources (Resource Timing §3 and §4). A resource is [url, initiator, start, response, end, timing], whose timing is
\* [isShared, status, size, content]; one that doesn't allow its timing shows only when it started and ended. The
\* size of a file of the page's host is -1 until something asks for it.
PerfFetch(s, got) ==
  LET now == WebNowNumber(s)
      timing == IF got.r.kind = "error" THEN [isShared |-> FALSE, status |-> 0, size |-> 0, content |-> <<>>, server |-> Absent] ELSE got.r.timing
      resource == [url |-> WebWriteUrl(got.url), initiator |-> got.initiator, start |-> got.start, response |-> now, timing |-> timing]
      rest == IF got.r.kind = "error" THEN Absent ELSE got.r.rest
  IN IF ~NetIsHttp(got.url) THEN s ELSE IF rest = Absent THEN PerfResource(s, resource)
     ELSE IF "duct" \in DOMAIN rest
     THEN IF got.r.kind \in {"opaque", "opaqueredirect"} THEN DuctTell(SetSlots(s, rest.duct, [resource |-> resource, isOpaque |-> TRUE]), rest.duct, "from", [step |-> "read"]) ELSE SetSlots(s, rest.duct, [resource |-> resource])
     ELSE IF rest.end.kind = "never" THEN s ELSE WebAddTimer(s, NumFromInt(rest.end.at), [kind |-> "resource", resource |-> resource]).s
PerfFile(s, url, file, initiator, isBlocking, isCors) == IF file = Absent \/ ~NetIsHttp(url) THEN s ELSE PerfResource(s, PerfOfFile(s, url, file, initiator, isBlocking, isCors))
\* Records the file of a script that another script adds, whose response comes in a task of its own.
PerfFileLater(s, url, file, isBlocking, isCors) ==
  IF file = Absent \/ ~NetIsHttp(url) THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "resource", resource |-> PerfOfFile(s, url, file, N("script"), isBlocking, isCors)]).s
PerfOfFile(s, url, file, initiator, isBlocking, isCors) ==
  LET allowed == NetTokens(file.list, N("timing-allow-origin"))
      origin == WebOriginUrl(s)
      isNear == NetIsSame(origin, url)
      isOpaque == ~isNear /\ ~isCors
      isShared == isNear \/ (IF allowed = Absent THEN FALSE ELSE Range(allowed) \cap {<<42>>, WebWriteOrigin(origin)} # {})
      now == WebNowNumber(s)
  IN [url |-> WebWriteUrl(url), initiator |-> initiator, isBlocking |-> isBlocking, start |-> now, response |-> now, timing |-> [isShared |-> isShared, status |-> IF isOpaque THEN 0 ELSE file.status, size |-> IF isOpaque THEN 0 ELSE -1, content |-> IF isOpaque THEN <<>> ELSE NetMinimal(MimeParse(file.type)), server |-> FetchGet(file.list, N("server-timing"))]]
\* A time of the agent's clock as one since the page's time origin.
PerfClocked(s, time) == NumSubtract(time, NumFromInt(WebPage(s).born))
\* Adds a resource to the timeline, which no page of a tour can read.
PerfResource(s, resource) ==
  LET window == Intrinsic(s, "GlobalObject")
      isAsked == IF "performance" \in DOMAIN O(s, window).slots THEN Slots(s, O(s, window).slots.performance).isNavigated ELSE FALSE
      here == O(s, window).slots.performance
      serve == WebFieldOr(resource.timing, "serve", Absent)
      isAwaited == IF serve = Absent THEN FALSE ELSE serve.since # Absent
      start == IF isAwaited THEN PerfClocked(s, serve.since) ELSE resource.start
      \* No resource comes in no time.
      s1 == IF "end" \in DOMAIN resource THEN s ELSE WebClockTick(s)
      now == WebNowNumber(s1)
      end == IF "end" \in DOMAIN resource THEN resource.end ELSE now
      turned == WebFieldOr(resource.timing, "turned", Absent)
      isTurned == IF turned = Absent THEN FALSE ELSE resource.timing.isShared
      at == NumAdd(NumAdd(start, PerfTenths(1)), NumFromInt(turned))
      fetch == IF ~isTurned THEN start ELSE IF NumLess(end, at) THEN end ELSE at
      came == NumAdd(resource.response, PerfTenths(1))
      response == CASE NumLess(came, fetch) -> fetch [] NumLess(end, came) -> end [] OTHER -> came
      wait == WebFieldOr(resource.timing, "interim", Absent)
      interim == IF wait = Absent THEN PosZero ELSE NumAdd(fetch, NumAdd(NumFromInt(wait), PerfTenths(1)))
      entry == PerfEntry(s1, "PerformanceResourceTiming", resource.url, N("resource"), start, NumSubtract(end, start),
                         [initiator |-> resource.initiator, isBlocking |-> WebFieldOr(resource, "isBlocking", FALSE) \/ (IF WebFieldOr(resource, "primer", Null) = Null THEN FALSE ELSE WebFlag(s, resource.primer, "isPressed")), times |-> [redirect |-> IF isTurned THEN start ELSE PosZero, turned |-> IF isTurned THEN fetch ELSE PosZero, fetch |-> fetch, interim |-> interim, response |-> response, end |-> end]] @@ resource.timing)
  IN IF TourIsOn(s) \/ WebFieldOr(resource.timing, "isPrimed", FALSE) THEN s ELSE IF isAsked THEN PerfQueue(entry.s, here, entry.v) ELSE NoteWebPage(s1, [resources |-> Append(WebPage(s1).resources, [end |-> now] @@ resource)])
PerfResources(s, here) == Len(SelectSeq(Slots(s, here).buffer, LAMBDA v : PerfKind(s, v) = N("resource")))
PerfHasRoom(s, here) == PerfResources(s, here) < Slots(s, here).limit
PerfAddResource(s, here, entry) ==
  LET slots == Slots(s, here)
      s1 == IF slots.isFull THEN s ELSE WebAddTimer(SetSlots(s, here, [isFull |-> TRUE]), NumFromInt(0), [kind |-> "resourcesFull", here |-> here]).s
  IN IF PerfHasRoom(s, here) /\ ~slots.isFull THEN SetSlots(s, here, [buffer |-> Append(slots.buffer, entry)]) ELSE SetSlots(s1, here, [second |-> Append(slots.second, entry)])
PerfMoveSecond(s, here) ==
  LET slots == Slots(s, here) IN
  IF slots.second = <<>> \/ ~PerfHasRoom(s, here) THEN s ELSE PerfMoveSecond(SetSlots(s, here, [buffer |-> Append(slots.buffer, Head(slots.second)), second |-> Tail(slots.second)]), here)
PerfFull(s, here) ==
  LET before == Len(Slots(s, here).second)
      s1 == PerfMoveSecond(IF PerfHasRoom(s, here) THEN s ELSE WebFire(s, here, N("resourcetimingbufferfull")).s, here)
      after == Len(Slots(s1, here).second)
  IN CASE before = 0 -> SetSlots(s, here, [isFull |-> FALSE])
       [] before <= after -> SetSlots(s1, here, [second |-> <<>>, isFull |-> FALSE, dropped |-> PerfLost(s1, here, N("resource"), after)])
       [] OTHER -> PerfFull(s1, here)
Performance_clearResourceTimings(s, this, a) == PerfClear(PerfNavigated(Ok(s, this)).s, this, N("resource"), Absent)
Performance_setResourceTimingBufferSize(s, this, a) == Ok(SetSlots(PerfNavigated(Ok(s, this)).s, this, [limit |-> IF NumLess(NumFromInt(1000000), a[1].value) THEN 1000000 ELSE NumToInt(a[1].value)]), Undefined)
PerfAt(s, this, name) == LET more == PerfMore(s, this) IN Ok(s, Num(IF more.isShared THEN more.times[name] ELSE PosZero))
PerformanceResourceTiming_get_initiatorType(s, this) == Ok(s, Str(PerfMore(s, this).initiator))
PerfCache(s, this) == IF PerfMore(s, this).isShared THEN WebFieldOr(PerfMore(s, this), "cache", Absent) ELSE Absent
PerformanceResourceTiming_get_deliveryType(s, this) == Ok(s, IF PerfCache(s, this) = Absent THEN EmptyStr ELSE SV("cache"))
\* The part of a load that a service worker had, whose times the entry of a page has from its navigation.
PerfServed(s, this) == LET more == PerfMore(s, this) IN IF more.isShared THEN WebFieldOr(more, "serve", Absent) ELSE Absent
PerfServedAt(s, this, name) ==
  LET serve == PerfServed(s, this)
      at == PerfClocked(s, serve[name])
      isGiven == IF serve = Absent THEN FALSE ELSE serve[name] # Absent
  IN Ok(s, Num(IF ~isGiven THEN PosZero ELSE IF PerfKind(s, this) = N("navigation") /\ NumLess(at, PerfTenths(1)) THEN PerfTenths(1) ELSE at))
PerfServedBy(s, this, name) == LET serve == PerfServed(s, this) IN Ok(s, IF serve = Absent THEN EmptyStr ELSE Str(serve[name]))
PerformanceResourceTiming_get_nextHopProtocol(s, this) == Ok(s, IF PerfMore(s, this).isShared /\ ~WebFieldOr(PerfMore(s, this), "isServed", FALSE) THEN SV("http/1.1") ELSE EmptyStr)
PerformanceResourceTiming_get_workerStart(s, this) == PerfServedAt(s, this, "start")
PerformanceResourceTiming_get_redirectStart(s, this) == PerfAt(s, this, "redirect")
PerformanceResourceTiming_get_redirectEnd(s, this) == PerfAt(s, this, "turned")
PerformanceResourceTiming_get_fetchStart(s, this) == Ok(s, Num(PerfMore(s, this).times.fetch))
PerformanceResourceTiming_get_domainLookupStart(s, this) == PerfAt(s, this, "fetch")
PerformanceResourceTiming_get_domainLookupEnd(s, this) == PerfAt(s, this, "fetch")
PerformanceResourceTiming_get_connectStart(s, this) == PerfAt(s, this, "fetch")
PerformanceResourceTiming_get_connectEnd(s, this) == PerfAt(s, this, "fetch")
PerformanceResourceTiming_get_secureConnectionStart(s, this) == IF WebFieldOr(PerfMore(s, this), "isSecure", FetchStarts(PerfNamed(s, this), N("https:"))) THEN PerfAt(s, this, "fetch") ELSE Ok(s, IntV(0))
PerformanceResourceTiming_get_requestStart(s, this) == PerfAt(s, this, "fetch")
PerformanceResourceTiming_get_finalResponseHeadersStart(s, this) == PerfAt(s, this, "response")
PerfHasInterim(s, this) == LET times == PerfMore(s, this).times IN IF "interim" \in DOMAIN times THEN ~NumIsZero(times.interim) ELSE FALSE
PerformanceResourceTiming_get_firstInterimResponseStart(s, this) == IF PerfHasInterim(s, this) THEN PerfAt(s, this, "interim") ELSE Ok(s, IntV(0))
PerformanceResourceTiming_get_responseStart(s, this) == PerfAt(s, this, IF PerfHasInterim(s, this) THEN "interim" ELSE "response")
PerformanceResourceTiming_get_responseEnd(s, this) ==
  Ok(s, Num(IF WebIs(s, this, "PerformanceNavigationTiming") /\ "received" \in DOMAIN WebPage(s).steps THEN WebPage(s).steps["received"] ELSE PerfMore(s, this).times.end))
PerformanceResourceTiming_get_workerRouterEvaluationStart(s, this) == PerfServedAt(s, this, "router")
PerformanceResourceTiming_get_workerCacheLookupStart(s, this) == PerfServedAt(s, this, "lookup")
PerformanceResourceTiming_get_workerMatchedSourceType(s, this) == PerfServedBy(s, this, "matched")
PerformanceResourceTiming_get_workerFinalSourceType(s, this) == PerfServedBy(s, this, "final")
\* The size of a transfer is the body's and 300 octets for the headers (§3.4).
PerfSize(s, this) ==
  LET size == PerfMore(s, this).size
      resource == WebResourceOf(WebParseUrl(PerfNamed(s, this), Empty).url)
  IN IF size >= 0 THEN size ELSE IF resource.size # Absent THEN resource.size ELSE Len(WebAnswerFile(resource).bytes)
PerfCoded(s, this) == WebFieldOr(PerfMore(s, this), "coded", Absent)
PerfEncodedSize(s, this) == LET coded == PerfCoded(s, this) IN IF coded = Absent THEN PerfSize(s, this) ELSE coded.size
PerformanceResourceTiming_get_transferSize(s, this) == Ok(s, IntV(CASE ~PerfMore(s, this).isShared \/ PerfCache(s, this) = "local" -> 0 [] PerfCache(s, this) = "validated" -> 300 [] OTHER -> PerfEncodedSize(s, this) + 300))
PerformanceResourceTiming_get_encodedBodySize(s, this) == Ok(s, IntV(PerfEncodedSize(s, this)))
PerformanceResourceTiming_get_decodedBodySize(s, this) == Ok(s, IntV(PerfSize(s, this)))
PerformanceResourceTiming_get_responseStatus(s, this) == Ok(s, IntV(PerfMore(s, this).status))
PerformanceResourceTiming_get_renderBlockingStatus(s, this) == Ok(s, IF PerfMore(s, this).isBlocking THEN SV("blocking") ELSE SV("non-blocking"))
PerformanceResourceTiming_get_contentType(s, this) == Ok(s, Str(PerfMore(s, this).content))
PerformanceResourceTiming_get_contentEncoding(s, this) == LET coded == PerfCoded(s, this) IN Ok(s, IF coded = Absent THEN EmptyStr ELSE Str(coded.name))

\* Server Timing. The metrics of a header, each [name, duration, description, given], where given are the parameters that
\* already had a value, from i with the metric that it reads.
ServerTokenEnd(units, i) == WebSkip(units, i, {33} \cup (35..39) \cup {42, 43, 45, 46} \cup (48..57) \cup (65..90) \cup (94..122) \cup {124, 126})
\* A quoted string from i, as <<text, the place after it>>, which misses its end where the header does.
ServerQuoted(units, i, acc) ==
  CASE i > Len(units) -> <<Absent, i>>
    [] units[i] = 34 -> <<acc, i + 1>>
    [] units[i] = 92 -> IF i = Len(units) THEN <<Absent, i + 1>> ELSE ServerQuoted(units, i + 2, Append(acc, units[i + 1]))
    [] OTHER -> ServerQuoted(units, i + 1, Append(acc, units[i]))
ServerMetrics(units, i, metric, acc) ==
  LET at == WebSkip(units, i, {9, 32})
      ended == IF metric = Absent THEN acc ELSE Append(acc, metric)
      stop == ServerTokenEnd(units, at)
      comma == WebFirstOf(units, {44}, at)
      nameStart == WebSkip(units, at + 1, {9, 32})
      nameStop == ServerTokenEnd(units, nameStart)
      name == WebLower(SubSeq(units, nameStart, nameStop - 1))
      equals == WebSkip(units, nameStop, {9, 32})
      hasValue == IF equals > Len(units) THEN FALSE ELSE units[equals] = 61
      from == WebSkip(units, equals + 1, {9, 32})
      isQuoted == IF from > Len(units) THEN FALSE ELSE units[from] = 34
      quoted == ServerQuoted(units, from + 1, <<>>)
      wordStop == ServerTokenEnd(units, from)
      value == IF ~hasValue THEN <<>> ELSE IF isQuoted THEN (IF quoted[1] = Absent THEN <<>> ELSE quoted[1]) ELSE SubSeq(units, from, wordStop - 1)
      next == WebFirstOf(units, {44, 59}, IF ~hasValue THEN nameStop ELSE IF isQuoted THEN quoted[2] ELSE wordStop)
      number == StrToNum(value)
      known == [metric EXCEPT !.given = @ \cup {name}, !.duration = IF name = N("dur") THEN (IF value = <<>> \/ NumIsNaN(number) THEN PosZero ELSE number) ELSE @,
                              !.description = IF name = N("desc") THEN value ELSE @]
  IN CASE at > Len(units) -> ended
       [] units[at] = 44 -> ServerMetrics(units, at + 1, Absent, ended)
       [] metric # Absent /\ units[at] = 59 -> ServerMetrics(units, next, IF name = <<>> \/ name \in metric.given THEN metric ELSE known, acc)
       [] metric = Absent /\ stop > at -> ServerMetrics(units, stop, [name |-> SubSeq(units, at, stop - 1), duration |-> PosZero, description |-> <<>>, given |-> {}], acc)
       [] OTHER -> ServerMetrics(units, comma, metric, acc)
PerformanceResourceTiming_get_serverTiming(s, this) ==
  LET more == PerfMore(s, this)
      metrics == IF more.server = Absent \/ ~more.isShared THEN <<>> ELSE ServerMetrics(more.server, 1, Absent, <<>>)
      made == WebFold(LAMBDA acc, one : LET v == WebAlloc(acc.s, "PerformanceServerTiming", one) IN [s |-> v.s, v |-> Append(acc.v, v.v)], [s |-> s, v |-> <<>>], metrics)
  IN IF WebSlotOr(s, this, "serverTiming", Null) # Null THEN Ok(s, O(s, this).slots.serverTiming) ELSE WebKeptArray(made.s, this, "serverTiming", made.v)
PerformanceServerTiming_get_name(s, this) == Ok(s, Str(PerfNamed(s, this)))
PerformanceServerTiming_get_duration(s, this) == Ok(s, Num(Slots(s, this).duration))
PerformanceServerTiming_get_description(s, this) == Ok(s, Str(Slots(s, this).description))

\* Long Tasks, those of 50 milliseconds or more, which only a script that waits for the clock makes.
PerfWatch(s, start) == IF WebState(s).time - start < 50 THEN s ELSE PerfLong(s, start, WebState(s).time - start, 1)
PerfLong(s, start, duration, id) ==
  LET page == WebPageAt(s, id)
      culprit == WebPageAt(s, s.realmId)
      isSelf == id = s.realmId
      IsNear(other) == NavSameOrigin(NavOriginAt(s, other), NavOriginAt(s, id))
      isInside == WebIsPageWithin(s, s.realmId, id)
      isAround == WebIsPageWithin(s, id, s.realmId)
      name == CASE isSelf -> N("self") [] IsNear(s.realmId) -> (IF isInside THEN N("same-origin-descendant") ELSE IF isAround THEN N("same-origin-ancestor") ELSE N("same-origin"))
                [] OTHER -> IF isInside THEN N("cross-origin-descendant") ELSE IF isAround THEN N("cross-origin-ancestor") ELSE N("cross-origin-unreachable")
      \* A page of another origin doesn't learn about the element around the culprit.
      isHidden == IF culprit.container = Null \/ name = N("cross-origin-unreachable") THEN TRUE ELSE ~IsNear(WebPageOfNode(s, culprit.container))
      Of(local) == IF isHidden THEN <<>> ELSE WebAttrOr(s, culprit.container, local, <<>>)
      told == WebInPage(s, id, LAMBDA t :
                LET here == PerfHere(t)
                    cause == PerfEntry(here.s, "TaskAttributionTiming", N("unknown"), N("taskattribution"), PosZero, PosZero,
                                       [type |-> IF isHidden THEN N("window") ELSE O(s, culprit.container).slots.local, src |-> Of(IF ~isHidden /\ WebIsHtml(s, culprit.container, {N("object")}) THEN N("data") ELSE N("src")), id |-> Of(N("id")),
                                        name |-> IF ~isHidden /\ WebIsHtml(s, culprit.container, {N("embed")}) THEN <<>> ELSE Of(N("name"))])
                    entry == PerfEntry(cause.s, "PerformanceLongTaskTiming", name, N("longtask"), NumFromInt(start - page.born), NumFromInt(duration), [cause |-> cause.v])
                IN [s |-> PerfQueue(entry.s, here.v, entry.v)]).s
  IN IF id > Len(s.realms) THEN s ELSE PerfLong(IF page.isClosed \/ page.worker # Absent THEN s ELSE IF WebTopPage(s, id) # WebTopPage(s, s.realmId) THEN s ELSE told, start, duration, id + 1)
WebIsPageWithin(s, id, ancestor) ==
  LET container == WebPageAt(s, id).container IN IF container = Null THEN FALSE ELSE LET parent == WebPageOfNode(s, container) IN parent = ancestor \/ (parent # 0 /\ WebIsPageWithin(s, parent, ancestor))
PerformanceLongTaskTiming_get_attribution(s, this) == WebKeptArray(s, this, "attribution", <<PerfMore(s, this).cause>>)
TaskAttributionTiming_get_containerType(s, this) == Ok(s, Str(PerfMore(s, this).type))
TaskAttributionTiming_get_containerSrc(s, this) == Ok(s, Str(PerfMore(s, this).src))
TaskAttributionTiming_get_containerId(s, this) == Ok(s, Str(PerfMore(s, this).id))
TaskAttributionTiming_get_containerName(s, this) == Ok(s, Str(PerfMore(s, this).name))
PerformanceLongTaskTiming_get_name(s, this) == PerformanceEntry_get_name(s, this)
PerformanceLongTaskTiming_get_entryType(s, this) == PerformanceEntry_get_entryType(s, this)
PerformanceLongTaskTiming_get_startTime(s, this) == PerformanceEntry_get_startTime(s, this)
PerformanceLongTaskTiming_get_duration(s, this) == PerformanceEntry_get_duration(s, this)
TaskAttributionTiming_get_name(s, this) == PerformanceEntry_get_name(s, this)
TaskAttributionTiming_get_entryType(s, this) == PerformanceEntry_get_entryType(s, this)
TaskAttributionTiming_get_startTime(s, this) == PerformanceEntry_get_startTime(s, this)
TaskAttributionTiming_get_duration(s, this) == PerformanceEntry_get_duration(s, this)
PerfEventTypes ==
  <<SV("auxclick"), SV("click"), SV("contextmenu"), SV("dblclick"), SV("mousedown"), SV("mouseenter"), SV("mouseleave"), SV("mouseout"), SV("mouseover"), SV("mouseup"), SV("pointerover"),
    SV("pointerenter"), SV("pointerdown"), SV("pointerup"), SV("pointercancel"), SV("pointerout"), SV("pointerleave"), SV("gotpointercapture"), SV("lostpointercapture"), SV("touchstart"),
    SV("touchend"), SV("touchcancel"), SV("keydown"), SV("keypress"), SV("keyup"), SV("beforeinput"), SV("input"), SV("compositionstart"), SV("compositionupdate"), SV("compositionend"),
    SV("dragstart"), SV("dragend"), SV("dragenter"), SV("dragleave"), SV("dragover"), SV("drop")>>
