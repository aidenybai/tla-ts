\* What kept a page from its next frame (Long Animation Frames). The outermost page of an origin above a page keeps its loaf, or Absent:
\* [start, task, durations, ui, scripts, pending, isOwn], with the agent's times. task is when the task that runs started, durations is
\* how long those before it took, ui the [page, at] of the first event of a user, pending the script that runs or Absent, and isOwn
\* whether the task is that script itself. The agent's slot scripted holds the pages with a pending script.
LoafRoot(s, id) == Reverse(SelectSeq(UserPagesAbove(s, id), LAMBDA up : NavSameOrigin(NavOriginAt(s, up), NavOriginAt(s, id))))[1]
LoafIsLive(s, id) == LET page == WebPageAt(s, id) IN IF page.isClosed \/ page.worker # Absent \/ page.document = Null THEN FALSE ELSE ~DeviceIsHidden(s, id)
LoafIsBusy(loaf) == IF loaf = Absent THEN FALSE ELSE loaf.task # Absent
LoafIsOpen(s, id) == LoafIsBusy(WebPageAt(s, LoafRoot(s, id)).loaf)
\* Records when a task of a page starts and ends (§5.2.1).
LoafBegun(s, id) ==
  IF ~WebState(s).isTiming THEN s ELSE IF ~LoafIsLive(s, id) THEN s ELSE
  LET root == LoafRoot(s, id)
      loaf == WebPageAt(s, root).loaf
      now == WebClockNumber(s)
      fresh == [start |-> now, task |-> now, durations |-> <<>>, ui |-> Absent, scripts |-> <<>>, pending |-> Absent, isOwn |-> FALSE]
  IN IF ~LoafIsLive(s, root) THEN s ELSE NoteWebPageAt(s, root, [loaf |-> IF loaf = Absent THEN fresh ELSE [loaf EXCEPT !.task = now]])
\* Whether the next frame shows something new.
LoafIsSeen(s) == WebState(s).frames # <<>> \/ MotionIsStale(s) \/ MotionIsUntold(s)
LoafIsLong(loaf, now) == ~NumLess(NumSubtract(now, loaf.start), NumFromInt(50))
LoafEnded(s, id) ==
  IF ~WebState(s).isTiming THEN s ELSE IF WebPageAt(s, id).isClosed THEN s ELSE
  LET root == LoafRoot(s, id)
      loaf == WebPageAt(s, root).loaf
      now == WebClockNumber(s)
      done == [loaf EXCEPT !.durations = Append(@, NumSubtract(now, loaf.task)), !.task = Absent, !.isOwn = FALSE]
      left == NoteWebPageAt(s, root, [loaf |-> Absent])
  IN IF ~LoafIsBusy(loaf) THEN s ELSE IF LoafIsSeen(s) THEN NoteWebPageAt(s, root, [loaf |-> done])
     ELSE IF LoafIsLong(loaf, now) THEN WebInPage(left, id, LAMBDA t : [s |-> LoafTold(t, done, now, Absent, Absent)]).s ELSE left
LoafEach(s, Step(_, _)) == WebFold(Step, s, [i \in 1..Len(s.realms) |-> i] \o <<>>)
LoafTaskBegun(s, timer) == IF ~WebState(s).isTiming THEN s ELSE IF timer.task.kind = "frame" THEN LoafEach(s, LoafBegun) ELSE LoafBegun(s, timer.page)
LoafTaskEnded(s, timer) ==
  LET loaf == WebPageAt(s, LoafRoot(s, timer.page)).loaf
      scripts == IF loaf = Absent THEN <<>> ELSE loaf.scripts
  IN IF ~WebState(s).isTiming THEN s ELSE IF timer.task.kind = "frame" THEN LoafEach(s, LoafEnded)
     \* What a user does belongs to the page that it reaches.
     ELSE LoafEnded(s, IF timer.task.kind = "user" /\ scripts # <<>> THEN scripts[Len(scripts)].page ELSE timer.page)
\* Ends the current page's loaf as a frame shows it, whose styles were settled from a time on.
LoafShown(s, styled) ==
  LET loaf == WebPage(s).loaf
      now == WebClockNumber(s)
      left == NoteWebPage(s, [loaf |-> Absent])
  IN IF loaf = Absent THEN s ELSE IF LoafIsLong(loaf, now) THEN LoafTold(left, loaf, now, loaf.task, styled) ELSE left

\* Queues the entry of a frame for the current page (§5.2.1), whose rendering started at a time or didn't happen.
LoafTold(s, loaf, end, render, styled) ==
  LET here == PerfHere(s)
      isShown == render # Absent
      Since(time) == Num(PerfClocked(s, time))
      Start(time) == IF time = Absent THEN Num(PosZero) ELSE Since(time)
      Gone(one) == IF WebPageAt(s, one.page).isClosed THEN TRUE ELSE ~WebIsActive(s, WebPageAt(s, one.page).document)
      Owner(one) ==
        CASE Gone(one) -> SV("other") [] one.page = s.realmId -> SV("self") [] WebIsPageWithin(s, s.realmId, one.page) -> SV("ancestor")
          [] WebIsPageWithin(s, one.page, s.realmId) -> SV("descendant") [] WebTopPage(s, one.page) = WebTopPage(s, s.realmId) -> SV("same-page") [] OTHER -> SV("other")
      Zero == Num(PosZero)
      Script(acc, one) ==
        LET from == one.from
            entry == PerfEntry(acc.s, "PerformanceScriptTiming", N("script"), N("script"), PerfClocked(s, one.start), NumSubtract(one.end, one.start), <<>>)
            made == SetSlots(entry.s, entry.v,
                             [invokerType |-> one.type, invoker |-> Str(IF one.name = Absent THEN from.url ELSE one.name), executionStart |-> Since(one.start), sourceURL |-> Str(from.url), sourceFunctionName |-> Str(from.name),
                              sourceCharPosition |-> IntV(from.at), sourceLine |-> IntV(from.line), sourceColumn |-> IntV(from.column), pauseDuration |-> Num(one.paused), forcedStyleAndLayoutDuration |-> Zero,
                              forcedStyleDuration |-> Zero, forcedLayoutDuration |-> Zero, windowAttribution |-> Owner(one), page |-> one.page])
        IN [s |-> made, list |-> Append(acc.list, entry.v)]
      made == WebFold(Script, [s |-> here.s, list |-> <<>>], loaf.scripts)
      scripts == WebFrozenArray(made.s, made.list)
      longest == WebFold(LAMBDA acc, i : IF acc = 0 THEN i ELSE IF NumLess(loaf.durations[acc], loaf.durations[i]) THEN i ELSE acc, 0, [i \in DOMAIN loaf.durations |-> i] \o <<>>)
      drawn == NumSubtract(end, render)
      \* The frame counts with the longest task before it.
      durations == IF ~isShown THEN loaf.durations ELSE IF longest = 0 THEN <<drawn>> ELSE [loaf.durations EXCEPT ![longest] = NumAdd(@, drawn)]
      blocking == WebFold(LAMBDA acc, one : IF NumLess(NumFromInt(50), one) THEN NumAdd(acc, NumSubtract(one, NumFromInt(50))) ELSE acc, PosZero, durations)
      ui == IF loaf.ui = Absent THEN PosZero ELSE IF loaf.ui.page = s.realmId THEN loaf.ui.at ELSE PerfClocked(s, NumAdd(loaf.ui.at, NumFromInt(WebPageAt(s, loaf.ui.page).born)))
      name == N("long-animation-frame")
      entry == PerfEntry(scripts.s, "PerformanceLongAnimationFrameTiming", name, name, PerfClocked(s, loaf.start), NumSubtract(end, loaf.start), [paint |-> IF isShown THEN PerfClocked(s, end) ELSE PosZero])
      told == SetSlots(entry.s, entry.v, [renderStart |-> Start(render), styleAndLayoutStart |-> Start(styled), styleDuration |-> Zero, layoutDuration |-> Zero, blockingDuration |-> Num(blocking), firstUIEventTimestamp |-> Num(ui), scripts |-> Val(scripts)])
  IN PerfQueue(told, here.v, entry.v)

\* Notes that script of a page starts to run where no other does (§5.2.2). from is a place, and name what ran the script, or Absent where
\* that is the script itself.
LoafScript(s, id, type, name, from, ui) ==
  IF ~WebState(s).isTiming THEN s ELSE IF ~LoafIsLive(s, id) THEN s ELSE
  LET isOpen == LoafIsOpen(s, id)
      begun == IF isOpen THEN s ELSE LoafBegun(s, id)
      root == LoafRoot(s, id)
      loaf == WebPageAt(begun, root).loaf
      own == [loaf EXCEPT !.isOwn = @ \/ ~isOpen]
      now == WebClockNumber(s)
      script == [type |-> type, name |-> name, from |-> from, start |-> now, end |-> now, paused |-> PosZero, page |-> id]
  IN IF loaf = Absent THEN begun ELSE IF loaf.pending # Absent THEN NoteWebPageAt(begun, root, [loaf |-> own])
     ELSE SetWebState(NoteWebPageAt(begun, root, [loaf |-> [own EXCEPT !.pending = script, !.ui = IF @ = Absent THEN ui ELSE @]]), [scripted |-> Append(WebState(begun).scripted, root)])
\* Ends the pending scripts at a microtask checkpoint, which count if they took five milliseconds.
LoafSettled(s) ==
  LET now == WebClockNumber(s)
      Settle(t, id) ==
        LET loaf == WebPageAt(t, id).loaf
            isShort == NumLess(NumSubtract(now, loaf.pending.start), NumFromInt(5))
            done == NoteWebPageAt(t, id, [loaf |-> [loaf EXCEPT !.pending = Absent, !.scripts = IF isShort THEN @ ELSE Append(@, [loaf.pending EXCEPT !.end = now])]])
        IN IF WebPageAt(t, id).isClosed \/ loaf = Absent THEN t ELSE IF loaf.pending = Absent THEN t ELSE IF loaf.isOwn THEN LoafEnded(done, id) ELSE done
  IN IF WebState(s).scripted = <<>> THEN s ELSE WebFold(Settle, SetWebState(s, [scripted |-> <<>>]), WebState(s).scripted)
\* Counts a pause of the current page's script, such as a synchronous request.
LoafPaused(s, duration) ==
  IF ~WebState(s).isTiming THEN s ELSE IF ~LoafIsLive(s, s.realmId) THEN s ELSE
  LET root == LoafRoot(s, s.realmId)
      loaf == WebPageAt(s, root).loaf
  IN IF loaf = Absent THEN s ELSE IF loaf.pending = Absent THEN s ELSE NoteWebPageAt(s, root, [loaf |-> [loaf EXCEPT !.pending.paused = NumAdd(@, duration)]])

\* Places in scripts, as [url, name, at, line, column]. The slot sources of the agent has the [url, isMuted] of each classic script, by
\* <<page, file>>, from when it last ran.
LoafNowhere == [url |-> <<>>, name |-> <<>>, at |-> 0 - 1, line |-> 0 - 1, column |-> 0 - 1]
LoafUrl(url) == IF FetchStarts(url, N("data:")) THEN N("data:") ELSE IF FetchStarts(url, N("http:")) \/ FetchStarts(url, N("https:")) \/ FetchStarts(url, N("blob:")) THEN url ELSE <<>>
LoafKnown(s, file) ==
  LET script == WebState(s).script IN
  IF ~WebState(s).isTiming THEN s
  ELSE SetWebState(s, [sources |-> (<<s.realmId, file>> :> [url |-> IF script.url = Absent THEN WebWriteUrl(ScriptHostOf(s, script).base) ELSE script.url, isMuted |-> script.isMuted]) @@ WebState(s).sources])
LoafSource(s, page, file) ==
  LET sources == WebState(s).sources IN
  IF WebPlaces(file) = Absent THEN Absent ELSE IF <<page, file>> \in DOMAIN sources THEN sources[<<page, file>>] ELSE [url |-> HostFileLocation(file), isMuted |-> FALSE]
\* The number that two units of a table hold, and the last line of a file that starts by an offset.
LoafUnits(rows, i) == rows[2 * i - 1] * 65536 + rows[2 * i]
LoafRow(rows, offset, low, high) == IF low = high THEN low ELSE LET middle == (low + high + 1) \div 2 IN IF LoafUnits(rows, middle) <= offset THEN LoafRow(rows, offset, middle, high) ELSE LoafRow(rows, offset, low, middle - 1)
LoafAt(file, offset) ==
  LET places == WebPlaces(file)
      row == LoafRow(places.rows, offset, 1, Len(places.rows) \div 2)
  IN [at |-> offset, line |-> row + places.line, column |-> offset - LoafUnits(places.rows, row) + 1 + (IF row = 1 THEN places.character ELSE 0)]
\* Where a function's text starts, which has the place of the text in those of its file's functions.
LoafText(text) ==
  LET parts == WebPlaces(text[1]).parts
      part == parts[Len(SelectSeq(parts, LAMBDA one : one[2] < text[2]))]
  IN LoafAt(text[1], part[1] + text[2] - 1 - part[2])
LoafBare(s, f) == IF O(s, f).class = "bound" THEN LoafBare(s, O(s, f).slots.target) ELSE f
LoafLabel(o) ==
  IF ~HasProp(o, SV("name")) THEN <<>> ELSE
  LET own == OrdinaryGetOwnProperty(o, SV("name")) IN IF "value" \notin DOMAIN own THEN <<>> ELSE IF IsString(own.value) THEN own.value.value ELSE <<>>
\* Where a callback was defined.
LoafOf(s, callback) ==
  IF ~IsObject(callback) THEN LoafNowhere ELSE IF ~IsCallable(s, callback) THEN LoafNowhere ELSE
  LET f == LoafBare(s, callback)
      slots == O(s, f).slots
      text == slots.sourceText
      source == IF Len(text) = 3 THEN LoafSource(s, slots.realm, text[1]) ELSE Absent
      owner == ScriptOwner(s, slots.env)
      name == LoafLabel(O(s, f))
  IN IF O(s, f).class # "function" THEN LoafNowhere
     ELSE IF source = Absent THEN IF (IF owner = Absent THEN FALSE ELSE owner.isMuted) THEN LoafNowhere ELSE [LoafNowhere EXCEPT !.name = name]
     ELSE IF source.isMuted THEN [LoafNowhere EXCEPT !.url = LoafUrl(source.url)] ELSE [url |-> LoafUrl(source.url), name |-> name] @@ LoafText(text)
\* Where a script itself starts.
LoafBlock(url, isMuted) == LET top == IF isMuted THEN 0 - 1 ELSE 1 IN [url |-> LoafUrl(url), name |-> <<>>, at |-> 0, line |-> top, column |-> top]

\* What runs script: a callback of a type, a timer's handler, a listener, a script, and the end of a promise that the browser made.
LoafCallback(s, callback, name) == LoafScript(s, WebPageOfCallback(s, callback), SV("user-callback"), name, LoafOf(s, callback), Absent)
LoafTimer(s, handler, isRepeating) == LoafScript(s, s.realmId, SV("user-callback"), IF isRepeating THEN N("TimerHandler:setInterval") ELSE N("TimerHandler:setTimeout"), LoafOf(s, handler), Absent)
LoafFaceOf(name) == LET known == SelectSeq(WebInterfaces, LAMBDA one : one.name = name) IN IF known = <<>> THEN <<>> ELSE known[1].units
LoafListener(s, callback, event, target) ==
  LET isElement == WebIs(s, target, "Element")
      id == WebAttrOr(s, target, N("id"), <<>>)
      src == WebAttrOr(s, target, N("src"), <<>>)
      which == IF ~isElement THEN <<>> ELSE IF id # <<>> THEN <<35>> \o id ELSE IF src # <<>> THEN N("[src=") \o <<34>> \o src \o <<34, 93>> ELSE <<>>
      name == IF WebIsNode(s, target) THEN Val(Node_get_nodeName(s, target)).value ELSE LoafFaceOf(O(s, target).slots.iface)
      ui == IF WebIs(s, event, "UIEvent") THEN [page |-> WebHomeOf(s, event), at |-> O(s, event).slots.time] ELSE Absent
  IN LoafScript(s, WebPageOfCallback(s, callback), SV("event-listener"), name \o which \o N(".on") \o O(s, event).slots.type, LoafOf(s, callback), ui)
LoafClassic(s, script) == LoafScript(s, s.realmId, SV("classic-script"), Absent, LoafBlock(IF script.url = Absent THEN WebWriteUrl(ScriptHostOf(s, script).base) ELSE script.url, script.isMuted), Absent)
LoafModule(s, m) == LoafScript(s, s.realmId, SV("module-script"), Absent, LoafBlock(WebWriteUrl(ModuleAt(s, m).host.base), FALSE), Absent)
\* A promise that a member of an interface made has a slot maker, with the member's function and where script called it.
LoafMaker(s) == IF ~WebState(s).isTiming THEN <<>> ELSE IF s.callers = Null THEN <<>> ELSE [maker |-> [f |-> s.callers.f, site |-> s.callers.site, home |-> s.realmId]]
LoafPromise(s, promise, isGood) ==
  LET slots == O(s, promise).slots
      maker == slots.maker
      made == O(s, maker.f)
      faces == IF "maker" \notin DOMAIN slots THEN <<>> ELSE IF made.class # "builtin" THEN <<>> ELSE SelectSeq(WebInterfaces, LAMBDA one : "Web" \o one.name = made.slots.id[1])
      label == LoafLabel(made)
      member == IF FetchStarts(label, N("get ")) THEN WebFrom(label, 5) ELSE label
      file == PositionFile(maker.site)
      source == IF maker.site = <<>> THEN Absent ELSE LoafSource(s, maker.home, file)
      places == WebPlaces(file)
      row == maker.site[3] - places.line
      offset == LoafUnits(places.rows, row) + maker.site[4] - 1 - (IF row = 1 THEN places.character ELSE 0)
      from == IF faces = <<>> \/ source = Absent THEN LoafNowhere ELSE IF source.isMuted THEN [LoafNowhere EXCEPT !.url = LoafUrl(source.url)] ELSE [url |-> LoafUrl(source.url), name |-> <<>>] @@ LoafAt(file, offset)
      name == IF faces = <<>> THEN N("Promise") ELSE faces[1].units \o <<46>> \o member
  IN LoafScript(s, s.realmId, IF isGood THEN SV("resolve-promise") ELSE SV("reject-promise"), name \o (IF isGood THEN N(".then") ELSE N(".catch")), from, Absent)
\* Enters script to call a callback of a type.
WebEnterCallback(s, callback, name) == WebEnterIn(LoafCallback(s, callback, name), WebPageOfCallback(s, callback))

WebSlots_PerformanceLongAnimationFrameTiming == {"renderStart", "styleAndLayoutStart", "styleDuration", "layoutDuration", "blockingDuration", "firstUIEventTimestamp", "scripts"}
PerformanceLongAnimationFrameTiming_get_startTime(s, this) == PerformanceEntry_get_startTime(s, this)
PerformanceLongAnimationFrameTiming_get_duration(s, this) == PerformanceEntry_get_duration(s, this)
PerformanceLongAnimationFrameTiming_get_name(s, this) == PerformanceEntry_get_name(s, this)
PerformanceLongAnimationFrameTiming_get_entryType(s, this) == PerformanceEntry_get_entryType(s, this)
WebSlots_PerformanceScriptTiming ==
  {"invokerType", "invoker", "executionStart", "sourceURL", "sourceFunctionName", "sourceCharPosition", "sourceLine", "sourceColumn", "pauseDuration", "forcedStyleAndLayoutDuration", "forcedStyleDuration", "forcedLayoutDuration", "windowAttribution"}
PerformanceScriptTiming_get_startTime(s, this) == PerformanceEntry_get_startTime(s, this)
PerformanceScriptTiming_get_duration(s, this) == PerformanceEntry_get_duration(s, this)
PerformanceScriptTiming_get_name(s, this) == PerformanceEntry_get_name(s, this)
PerformanceScriptTiming_get_entryType(s, this) == PerformanceEntry_get_entryType(s, this)
PerformanceScriptTiming_get_window(s, this) == LET id == Slots(s, this).page IN Ok(s, IF WebPageAt(s, id).isClosed THEN Null ELSE WebProxy(s, id))
