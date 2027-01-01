\* The event loop (HTML §8.1.7) and timers (§8.7). WebAgent's slot tasks holds the timers, each
\* [at, order, nesting, task], in the order that they run, and time the page's clock in whole
\* milliseconds since the time origin, which comes before any script runs. It moves on to the time of
\* the next task, and by a tenth of a millisecond when a script reads it.
\* Math.random from the page's seed, by Park and Miller's generator, whose products are exact.
WebRandom(s) ==
  LET next == NumRem(NumMul(WebState(s).random, NumFromInt(16807)), NumFromInt(2147483647)) IN Ok(SetWebState(s, [random |-> next]), Num(NumDivide(next, NumFromInt(2147483647))))
\* The agent's entered lists the pages of the scripts and callbacks that it entered, the last one first (HTML §8.1.3.3).
WebEnterScript(s) == WebEnterIn(s, s.realmId)
WebEnterIn(s, page) == SetWebState(s, [depth |-> WebState(s).depth + 1, entered |-> <<page>> \o WebState(s).entered])
WebEntryPage(s) == LET entered == WebState(s).entered IN IF entered = <<>> THEN WebCallingPage(s) ELSE entered[1]
\* What a job keeps of the script that asked for it (HTML §8.1.6.5.4).
WebMakeJob(s, job) == [page |-> WebCallingPage(s), script |-> WebState(s).script] @@ job
WebEnterJob(s, made, callback) ==
  SetWebState(s, [entered |-> <<WebPageOfCallback(s, callback)>> \o WebState(s).entered] @@ (IF "page" \in DOMAIN made THEN [scriptPage |-> made.page, script |-> made.script] ELSE [scriptPage |-> WebPageOfCallback(s, callback)]))
WebLeaveJob(s, old) == SetWebState(s, [entered |-> WebState(old).entered, scriptPage |-> WebState(old).scriptPage, script |-> WebState(old).script])
\* Cleans up after running script, whose result is r: a microtask checkpoint where no script runs.
WebLeaveScript(r) ==
  LET s == WebCheckpoint(SetWebState(r.s, [depth |-> WebState(r.s).depth - 1, entered |-> Tail(WebState(r.s).entered)]))
  IN [r EXCEPT !.s = IF r.c.type = "throw" THEN WebNoteThrow(s, r.c) ELSE s]
\* Keeps where a throw statement threw the value of a completion that ends a script.
WebNoteThrow(s, c) == SetWebState(s, [thrown |-> IF c.target = Empty THEN Absent ELSE [value |-> c.value, at |-> c.target.site]])
\* Where an exception came from, as an engine tells it, or <<>>: the throw statement's place, or the top of the error's stack.
WebThrownAt(s, v) ==
  LET thrown == WebState(s).thrown
      isTraced == IsObject(v) /\ (IF IsObject(v) THEN "trace" \in DOMAIN O(s, v).slots ELSE FALSE)
      trace == O(s, v).slots.trace
      places == SelectSeq(WalkFrames(s, trace, trace.callers, TraceTop(trace), TraceFrames(trace, FALSE)).positions, LAMBDA pos : pos # <<>>)
  IN IF (IF thrown = Absent THEN FALSE ELSE SameValue(thrown.value, v)) THEN thrown.at
     ELSE IF ~isTraced THEN <<>> ELSE IF "dropped" \in DOMAIN trace \/ places = <<>> THEN <<>> ELSE places[1]
\* Where the script that runs calls the browser, or <<>>.
WebCalledAt(s) ==
  LET Site(frame) == IF frame = Null THEN <<>> ELSE frame.site
      first == Site(s.callers)
  IN IF first # <<>> \/ s.callers = Null THEN first ELSE Site(s.callers.next)
WebFileAt(pos, default) == IF pos = <<>> THEN default ELSE LET file == HostFileLocation(PositionFile(pos)) IN IF file = Empty THEN default ELSE file
\* The agent's slot floor is [doc, mark]: the document that the host loaded, and the heap before it, or Absent. While it parses that
\* document or runs tasks, all that is held outside of the state is in the slot held, so what else the page made since can go.
WebFloor(s) ==
  LET mark == HeapMark(s) IN IF WebState(s).floor = Absent THEN mark ELSE [WebState(s).floor.mark EXCEPT !.next = mark.next]
WebHold(s, held) == IF WebState(s).floor = Absent THEN s ELSE SetWebState(s, [held |-> held])
WebCheckpoint(s) ==
  IF WebState(s).depth > 0 \/ WebState(s).isCheckpoint THEN s
  ELSE LoafSettled(IdbRest(WebNotifyRejected(SetWebState(WebRunJobs(SetWebState(s, [isCheckpoint |-> TRUE])), [isCheckpoint |-> FALSE, held |-> Absent, layouts |-> <<>>, former |-> <<>>]))))
\* Notifies about rejected promises (HTML §8.1.4.7), where the agent's rejecting are the pages that have some.
WebNotifyRejected(s) ==
  LET pages == WebState(s).rejecting
      Of(state, id) ==
        LET page == WebPageAt(state, id)
            fresh == SelectSeq(page.rejected, LAMBDA promise : ~Slots(state, promise).isHandled)
            handled == SelectSeq(page.outstanding, LAMBDA promise : Slots(state, promise).isHandled)
            Queue(t, name, promises) ==
              IF promises = <<>> THEN t
              ELSE WebInPage(t, id, LAMBDA inner : WebAddTimer(inner, NumFromInt(0), [kind |-> name, promises |-> promises])).s
            left == SelectSeq(page.outstanding, LAMBDA promise : ~Slots(state, promise).isHandled)
            s1 == NoteWebPageAt(state, id, [rejected |-> <<>>, outstanding |-> left])
        IN [s |-> Queue(Queue(s1, "rejectionHandled", handled), "rejected", fresh), isLeft |-> left # <<>>]
      Step(acc, id) == LET one == Of(acc.s, id) IN [s |-> one.s, pages |-> IF one.isLeft THEN Append(acc.pages, id) ELSE acc.pages]
      done == WebFold(Step, [s |-> s, pages |-> <<>>], pages)
  IN IF pages = <<>> THEN s ELSE SetWebState(done.s, [rejecting |-> done.pages])
WebRejecting(s, id) == IF id \in Range(WebState(s).rejecting) THEN s ELSE SetWebState(s, [rejecting |-> Append(WebState(s).rejecting, id)])
WebRunRejected(s, promises) ==
  LET Step(state, promise) ==
        LET slots == Slots(state, promise)
            fired == WebFireWith(state, Intrinsic(state, "GlobalObject"), "PromiseRejectionEvent", N("unhandledrejection"), [cancelable |-> True, promise |-> promise, reason |-> slots.result])
            s1 == IF Val(fired) = True THEN SetWebState(fired.s, [errors |-> Append(WebState(fired.s).errors, slots.result)]) ELSE fired.s
        IN IF slots.isHandled THEN state
           ELSE IF Slots(s1, promise).isHandled THEN s1
           ELSE WebRejecting(NoteWebPage(s1, [outstanding |-> Append(WebPage(s1).outstanding, promise)]), s1.realmId)
  IN WebFold(Step, s, promises)
\* A promise that is handled after its page heard that it wasn't.
WebTrackHandled(s, promise) ==
  LET pages == SelectSeq(WebState(s).rejecting, LAMBDA id : \E i \in DOMAIN WebPageAt(s, id).outstanding : WebPageAt(s, id).outstanding[i] = promise)
      left == SelectSeq(WebPageAt(s, pages[1]).outstanding, LAMBDA other : other # promise)
  IN IF pages = <<>> THEN s
     ELSE WebInPage(NoteWebPageAt(s, pages[1], [outstanding |-> left]), pages[1], LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "rejectionHandled", promises |-> <<promise>>])).s
WebRunHandled(s, promises) ==
  WebFold(LAMBDA state, promise : WebFireWith(state, Intrinsic(state, "GlobalObject"), "PromiseRejectionEvent", N("rejectionhandled"),
                                              [promise |-> promise, reason |-> Slots(state, promise).result]).s, s, promises)
WebRunJobs(s) == WebRunJobsFrom(s, IF WebState(s).held = Absent THEN HeapMark(s) ELSE WebFloor(s))
WebRunJobsFrom(s, mark) ==
  IF s.jobs = <<>> THEN s ELSE
  LET job == Head(s.jobs)
      s1 == [s EXCEPT !.jobs = Tail(@)]
      r == CASE job.kind = "microtask" -> LET ran == Call(TrailFrame(LoafCallback(WebEnterJob(s1, job, job.callback), job.callback, N("VoidFunction")), job.trail), job.callback, Undefined, <<>>) IN [ran EXCEPT !.s = WebContinue(WebLeaveJob(@, s1), s1)]
             [] job.kind = "reactions" -> Ok(WebRunBackup(s1), Undefined)
             [] job.kind = "rejection" ->
                  Ok(IF WebState(s1).script.isMuted THEN s1
                     ELSE WebRejecting(NoteWebPageAt(s1, job.page, [rejected |-> Append(WebPageAt(s1, job.page).rejected, job.promise)]), job.page), Undefined)
             [] job.kind = "motion" -> Ok(MotionTold(s1, job.anim), Undefined)
             [] job.kind = "observers" -> Ok(WebNotifyObservers(s1), Undefined)
             [] job.kind = "image" -> Ok(ImageRun(s1, job), Undefined)
             [] job.kind = "media" -> Ok(MediaRunJob(s1, job), Undefined)
             [] job.kind = "imageDecode" -> Ok(ImageDecodeRun(s1, job), Undefined)
             [] job.kind = "mirrors" -> Ok(WebPerformMirrors(s1, job.select), Undefined)
             [] OTHER ->
                  LET handler == IF job.kind = "reaction" THEN job.reaction.handler ELSE job.then
                      made == IF job.kind = "reaction" THEN job.reaction ELSE job
                      s2 == IF handler = Empty THEN s1 ELSE WebEnterJob(s1, made, handler)
                      ran == RunJob(WebContinue(s2, made), job)
                  IN [ran EXCEPT !.s = WebContinue(IF handler = Empty THEN @ ELSE WebLeaveJob(@, s1), s1)]
      next == IF r.c.type = "throw" THEN WebReportFor(r.s, IF job.kind = "microtask" THEN job.callback ELSE Null, r.c.value) ELSE r.s
  IN WebRunJobsFrom(HeapSwept(next, mark), HeapMarked(next, mark))
\* The continuation state (§8.1.6.4.2), which a promise's jobs take from the script that asked for them. The compiled
\* runtime keeps it as contextFrame, and without that every job starts with none.
WebContinue(s, from) == IF "contextFrame" \in DOMAIN s /\ "contextFrame" \in DOMAIN from THEN [s EXCEPT !.contextFrame = from.contextFrame] ELSE s
Window_queueMicrotask(s, this, a) == Ok(EnqueueJob(s, WebMakeJob(s, [kind |-> "microtask", callback |-> a[1], trail |-> TrailHere(s)])), Undefined)

\* Adds a task after a delay, a Number, and returns the new state and the task's order. Tasks due
\* at the same time run in the order that they were added.
WebAddTimer(s, delay, task) ==
  LET state == WebState(s)
      wait == IF delay.k = "int" /\ delay.i > 0 THEN delay.i ELSE 0
  IN IF delay.k # "int" THEN WebStopWhere("a timer of 2^31 milliseconds or more")
     ELSE WebAddTimerAt(s, state.time + wait + (IF wait > 0 /\ state.tenths > 0 THEN 1 ELSE 0), task)
WebAddTimerAt(s, at, task) ==
  LET id == WebNextId(s)
      state == WebState(id.s)
      timer == [at |-> at, order |-> id.v, nesting |-> state.nesting, task |-> task, page |-> s.realmId, trail |-> IF task.kind \in {"frame", "user"} THEN Null ELSE TrailHere(s)]
      earlier == Len(SelectSeq(state.tasks, LAMBDA other : other.at <= timer.at))
      later == SubSeq(state.tasks, earlier + 1, Len(state.tasks))
  IN [s |-> SetWebState(id.s, [tasks |-> Append(SubSeq(state.tasks, 1, earlier), timer) \o later]), v |-> id.v]

WebSetTimer(s, handler, delay, args, isRepeating, previous, script) ==
  LET state == WebState(s)
      page == WebPage(s)
      handle == IF previous = Absent THEN page.nextHandle ELSE previous
      floor == IF delay.k = "int" /\ delay.i < 0 THEN 0 ELSE delay.i
      wait == IF state.nesting > 5 /\ floor < 4 THEN 4 ELSE floor
      task == [kind |-> "timer", handle |-> handle, handler |-> handler, args |-> args, delay |-> delay, isRepeating |-> isRepeating, script |-> script]
      added == WebAddTimer(s, NumFromInt(IF TourIsOn(s) THEN 0 ELSE wait), task)
      s1 == NoteWebPage(added.s, [handles |-> (handle :> added.v) @@ page.handles, nextHandle |-> IF previous = Absent THEN handle + 1 ELSE page.nextHandle])
  IN Ok(s1, IntV(handle))
WebTimerSink(s, name) == (IF WebPage(s).worker = Absent THEN N("Window ") ELSE N("WorkerGlobalScope ")) \o name
Window_setTimeout(s, this, a) == WebStartTimer(s, a, WebTimerSink(s, N("setTimeout")), FALSE)
Window_setInterval(s, this, a) == WebStartTimer(s, a, WebTimerSink(s, N("setInterval")), TRUE)
WebStartTimer(s, a, sink, isRepeating) ==
  LET code == TrustString(s, s.realmId, "TrustedScript", a[1], sink)
      may == CspCompile(code.s, Val(code).value)
  IN IF IsCallable(s, a[1]) THEN WebSetTimer(s, a[1], WebDelay(a[2]), a[3], isRepeating, Absent, WebState(s).script) ELSE IF IsAbrupt(code) THEN code
     ELSE IF IsAbrupt(may) THEN Ok(may.s, IntV(0)) ELSE WebSetTimer(may.s, Val(code), WebDelay(a[2]), a[3], isRepeating, Absent, [isParserInserted |-> FALSE, isMuted |-> FALSE] @@ ScriptActive(s) @@ WebState(s).script)
WebDelay(v) == IF v = Absent THEN NumFromInt(0) ELSE v.value
WebClearTimer(s, v) ==
  LET handles == WebPage(s).handles
      cleared == {handle \in DOMAIN handles : v # Absent /\ v = IntV(handle)}
  IN IF cleared = {} THEN Ok(s, Undefined) ELSE
     LET order == handles[CHOOSE handle \in cleared : TRUE]
         tasks == WebState(s).tasks
     IN Ok(SetWebState(NoteWebPage(s, [handles |-> [handle \in DOMAIN handles \ cleared |-> handles[handle]]]),
                          [tasks |-> SelectSeq(tasks, LAMBDA timer : timer.order # order)]), Undefined)
Window_clearTimeout(s, this, a) == WebClearTimer(s, a[1])
Window_clearInterval(s, this, a) == WebClearTimer(s, a[1])

\* Animation frames (§8.10), one every 16 milliseconds while a callback waits.
WebFrameLater(s) ==
  IF \E i \in DOMAIN WebState(s).tasks : WebState(s).tasks[i].task.kind = "frame" THEN s
  ELSE WebAddTimer(s, NumFromInt(16 - (WebState(s).time % 16)), [kind |-> "frame"]).s
AnimationFrameProvider_requestAnimationFrame(given, this, a) ==
  LET s == IF TourIsOn(given) /\ Val(Get(given, a[1], SV("length"))) # IntV(0) THEN TourRead(given, "a frame's time") ELSE given
      state == WebState(s)
      s1 == WebFrameLater(s)
  IN Ok(SetWebState(s1, [frames |-> Append(state.frames, [handle |-> state.nextFrame, callback |-> a[1], page |-> s.realmId, trail |-> TrailHere(s)]), nextFrame |-> state.nextFrame + 1]), IntV(state.nextFrame))
AnimationFrameProvider_cancelAnimationFrame(s, this, a) ==
  Ok(SetWebState(s, [frames |-> SelectSeq(WebState(s).frames, LAMBDA frame : IntV(frame.handle) # a[1])]), Undefined)
WebRunFrames(s, last) ==
  LET frames == WebState(s).frames IN
  IF frames = <<>> \/ frames[1].handle >= last THEN s ELSE
  LET r == WebLeaveScript(Call(WebEnterCallback(TrailFrame(SetWebState(s, [frames |-> Tail(frames)]), frames[1].trail), frames[1].callback, N("FrameRequestCallback")), frames[1].callback, Undefined, <<Num(WebInPage(s, WebPageOfCallback(s, frames[1].callback), LAMBDA t : [s |-> t, v |-> MotionPageTime(t, t.realmId)]).v)>>))
  IN WebRunFrames(WebContinue(IF r.c.type = "throw" THEN WebReportFor(r.s, frames[1].callback, r.c.value) ELSE r.s, s), last)
WebRunFrameTask(s) ==
  LET isWatching == WebState(s).isWatching
      begun == AutofocusRun(SwapReveal(ExpectLookPages(GlShown(s))))
      told == FullRun(MotionFrame(IF isWatching THEN ViewResized(begun) ELSE begun))
      shot == ShotsRun(told)
      frames == WebState(shot).frames
      IsHeld(frame) == BlocksFrames(shot, frame.page)
      free == SelectSeq(frames, LAMBDA frame : ~IsHeld(frame))
      run == WebRunFrames(IF Len(free) = Len(frames) THEN shot ELSE SetWebState(shot, [frames |-> free]), WebState(shot).nextFrame)
      called == SkipTurn(IF Len(free) = Len(frames) THEN run ELSE SetWebState(run, [frames |-> SelectSeq(frames, IsHeld) \o WebState(run).frames]))
      ran == StandLook(SnapLook(MotionAllStyled(IF WebState(called).moving = <<>> THEN called ELSE WebUnsized(called))))
      s1 == TimelineSettled(FontsSettled(FocusFixed(UserSettled(IF WebState(ran).isWatching THEN GateLook(ViewObserved(SkipLook(ran))) ELSE ran))))
      s2 == MotionShownNow(MorphRun(s1))
      s3 == LET painted == FilmsRun(PaintsRun(ImagesWatched(EmbedWatched(s2)))) IN IF WebState(painted).isTiming THEN SightsRun(painted, WebClockNumber(called)) ELSE painted
      isIdle == \A i \in DOMAIN WebState(s3).frames : MorphHolds(s3, WebState(s3).frames[i].page)
      isBlocked == (WebState(s3).moving # <<>> /\ \E id \in 1..Len(s3.realms) : BlocksPage(s3, id)) \/ SwapWaits(s3)
  IN IF isIdle /\ ~isBlocked /\ ~ShotsAreDue(s3) /\ ~(WebState(s3).isWatching /\ ViewIsUntold(s3)) THEN s3 ELSE WebFrameLater(s3)

\* Whether something delays a page's load, as the fonts of its text do. A page that is on its way to another document loads once it stays.
WebIsHeld(s, id) == WebPageAt(s, id).delays # {} \/ NavIsGoing(s, id) \/ \E i \in DOMAIN WebState(s).tasks : WebState(s).tasks[i].page = id /\ WebState(s).tasks[i].task.kind = "font"
\* A page's load keeps its place among the tasks while something holds it, and the first task that can run comes before it.
WebTaskWaits(s, timer) == timer.task.kind = "load" /\ ~WebPageAt(s, timer.page).isClosed /\ WebIsHeld(s, timer.page)
WebNextTask(s, tasks, i) ==
  IF i > Len(tasks) THEN i ELSE IF WebTaskWaits(s, tasks[i]) THEN WebNextTask(s, tasks, i + 1) ELSE i
WebRunTask(s, timer) ==
  LET task == timer.task IN
  CASE task.kind = "abort" -> LET e == WebException(s, "TimeoutError", N("signal timed out")) IN WebSignalAbort(e.s, task.signal, e.v)
    [] task.kind = "contentLoaded" -> WebContentLoaded(s)
    [] task.kind = "load" -> IF WebPage(s).run # task.run THEN s ELSE
         LET styled == FontsSettled(IF WebState(s).hasDrawings THEN MotionStyled(s, WebPage(s).document) ELSE s) IN IF ~WebIsHeld(styled, s.realmId) THEN WebLoad(styled) ELSE WebAddTimer(styled, PosZero, task).s
    [] task.kind = "outer" -> OuterRunTask(s, task)
    [] task.kind = "drawn" -> DrawnGot(s, task)
    [] task.kind \in {"frame", "moves"} -> WebRunFrameTask(s)
    [] task.kind = "morph" -> MorphRunTask(s, task)
    [] task.kind = "device" -> DeviceRunTask(s, task)
    [] task.kind = "capture" -> CaptureRunTask(s, task)
    [] task.kind = "coder" -> CoderRunTask(s, task)
    [] task.kind = "still" -> StillRunTask(s, task)
    [] task.kind = "audio" -> AudioRunTask(s, task)
    [] task.kind = "sensor" -> SensorRunTask(s, task)
    [] task.kind = "place" -> GeoRunTask(s, task)
    [] task.kind = "pressure" -> PressureRunTask(s, task)
    [] task.kind = "motion" -> MotionSend(s, task.event)
    [] task.kind = "selection" ->
         LET s1 == NoteWebPage(s, [hasSelectionTask |-> FALSE]) IN WebFire(s1, WebPage(s1).document, N("selectionchange")).s
    [] task.kind = "picked" -> WebRunPicked(s, task.select)
    [] task.kind = "hold" -> UserHeld(s, task)
    [] task.kind = "front" -> FocusFront(s, task.top)
    [] task.kind = "traverse" -> WebRunTraverse(s, task)
    [] task.kind = "traverseTo" -> NaviRunTraverse(s, task)
    [] task.kind = "prune" -> NaviPruned(s)
    [] task.kind = "resume" -> NavTraverseTo(s, task.step, 0, FALSE)
    [] task.kind = "toggling" -> WebRunToggling(s, task)
    [] task.kind = "full" -> FullAnswered(s, task.ask)
    [] task.kind = "event" -> WebFireWith(s, task.target, task.iface, task.type, task.init).s
    [] task.kind = "violation" -> CspRun(s, task.violation)
    [] task.kind = "deliver" -> ReportDeliver(s)
    [] task.kind = "reported" -> ReportTell(s, task.observers)
    [] task.kind = "observe" -> ReportTo(s, task.observer, task.report)
    [] task.kind = "selectionChanged" -> WebFireWith(SetSlots(s, task.element, [isChanging |-> FALSE]), task.element, "Event", N("selectionchange"), [bubbles |-> True]).s
    [] task.kind = "refresh" -> RefreshRun(s, task)
    [] task.kind = "navigate" -> NavRunFollow(s, task, timer.order)
    [] task.kind = "pageGot" -> NavGot(s, task)
    [] task.kind = "unblock" -> MarkupResume(s, task.doc)
    [] task.kind = "more" -> MarkupMore(s, task)
    [] task.kind = "insertionDeferred" -> InsertionDeferred(s, task.doc)
    [] task.kind = "close" -> NavRunClose(s)
    [] task.kind = "message" -> WebRunMessage(s, task)
    [] task.kind = "port" -> WebRunPort(s, task)
    [] task.kind = "fs" -> FsRunTask(s, task)
    [] task.kind = "cache" -> CacheRunTask(s, task)
    [] task.kind = "bucket" -> BucketRunTask(s, task)
    [] task.kind = "blob" -> WebRunBlob(s, task)
    [] task.kind = "read" -> WebRunRead(s, task)
    [] task.kind = "broadcast" -> WebRunBroadcast(s, task)
    [] task.kind = "page" -> WebRunNavigation(s, task)
    [] task.kind = "script" -> WebRunQueuedScript(s, task)
    [] task.kind = "ordered" -> ScriptRunOrdered(s)
    [] task.kind = "deferred" -> WebFinishParsing(s)
    [] task.kind = "imported" -> WebLeaveScript(Ok(ScriptImported(WebEnterScript(s), task), Undefined)).s
    [] task.kind = "importedAll" -> WebLeaveScript(Ok(ContinueDynamicImport(Ok(WebEnterScript(LoafModule(s, task.entry.m)), task.entry.m), task.capability, task.phase).s, Undefined)).s
    [] task.kind = "sheet" -> SheetArrived(s, task)
    [] task.kind = "font" -> FontArrived(s, task)
    [] task.kind = "fontOverdue" -> FontOverdue(s, task)
    [] task.kind = "fontRead" -> FontReadBytes(s, task)
    [] task.kind = "fontEvent" -> FontEvent(s, task)
    [] task.kind = "fontAll" -> FontAll(s, task)
    [] task.kind = "fire" -> SetWebPage(WebFire(s, task.element, task.type).s, [delays |-> WebPage(s).delays \ {task.element}])
    [] task.kind = "image" -> ImageRunTask(s, task)
    [] task.kind = "embed" -> EmbedRunTask(s, task)
    [] task.kind = "socket" -> SocketRun(s, task)
    [] task.kind = "peer" -> PeerRun(s, task)
    [] task.kind \in {"worker", "serve"} -> WebRunWorkerTask(s, task)
    [] task.kind = "hashChange" -> WebHashChange(s, task)
    [] task.kind = "fetched" -> WebFetched(s, task)
    [] task.kind = "xhr" -> XhrRun(s, task)
    [] task.kind = "xhrGot" -> XhrGot(s, task)
    [] task.kind = "xhrPart" -> XhrPart(s, task)
    [] task.kind = "xhrEnd" -> XhrEnd(s, task)
    [] task.kind = "bodyPart" -> WebLeaveScript(Ok(FetchPart(WebEnterScript(s), task), Undefined)).s
    [] task.kind = "bodyEnd" -> WebLeaveScript(Ok(FetchBodyEnd(WebEnterScript(s), task), Undefined)).s
    [] task.kind = "duct" -> DuctRunTask(s, task)
    [] task.kind = "xhrTimeout" -> XhrTimedOut(s, task)
    [] task.kind = "fetchGot" -> WebFetchGot(s, task)
    [] task.kind = "beacon" -> BeaconRun(s, task)
    [] task.kind = "fetchLater" -> WebRunLater(s, task)
    [] task.kind = "replaced" -> CssReplaceDone(s, task)
    [] task.kind = "performance" -> PerfRun(s, task)
    [] task.kind = "resourcesFull" -> PerfFull(s, task.here)
    [] task.kind = "resource" -> PerfResource(s, task.resource)
    [] task.kind = "idle" -> IdleRun(s)
    [] task.kind = "idleTimeout" -> IdleTimedOut(s, task)
    [] task.kind = "post" -> PostRun(s)
    [] task.kind = "rejected" -> WebRunRejected(s, task.promises)
    [] task.kind = "rejectionHandled" -> WebRunHandled(s, task.promises)
    [] task.kind = "postLater" -> IF PostIsAborted(s, task.post) THEN s ELSE PostAdd(s, task.post)
    [] task.kind = "source" -> SourceRun(s, task)
    [] task.kind = "wasm" -> WasmRunTask(s, task)
    [] task.kind = "canvas" -> CanvasRunTask(s, task)
    [] task.kind = "media" -> MediaRunTask(s, task)
    [] task.kind = "mse" -> MseRunTask(s, task)
    [] task.kind = "idb" -> IdbRun(s, task)
    [] task.kind = "crypto" -> CryptoRunTask(s, task)
    [] task.kind = "scroll" -> ViewRunTask(s, task)
    [] task.kind = "crossed" -> ViewCrossed(s, task.doc)
    [] task.kind = "lazy" -> ViewLoad(s, task.element)
    [] task.kind = "wake" -> s
    [] task.kind = "user" -> UserRunTask(s, task)
    [] task.kind = "settle" -> IF task.isDone THEN StreamResolve(s, task.promise, task.value) ELSE StreamReject(s, task.promise, task.value)
    [] task.kind = "lockGranted" -> LockGranted(s, task.request)
    [] task.kind = "resolve" -> StreamResolve(s, task.promise, task.value)
    [] task.kind = "timer" ->
         LET isText == ~IsCallable(s, task.handler)
             begun == WebEnterIn(SetWebState(LoafTimer(s, task.handler, task.isRepeating), [script |-> WebFieldOr(task, "script", ScriptPlain)]), IF isText THEN s.realmId ELSE WebPageOfCallback(s, task.handler))
             r == WebLeaveScript(IF isText THEN EvalScript(begun, task.handler) ELSE Call(begun, task.handler, Intrinsic(s, "GlobalObject"), task.args))
             ended == IF r.c.type # "throw" THEN r.s ELSE IF isText THEN WebReport(r.s, r.c.value) ELSE WebReportFor(r.s, task.handler, r.c.value)
             s1 == SetWebState(ended, [script |-> WebState(s).script])
             handles == WebPage(s1).handles
         IN CASE task.handle \notin DOMAIN handles \/ handles[task.handle] # timer.order -> s1
              [] task.isRepeating -> WebSetTimer(s1, task.handler, task.delay, task.args, TRUE, task.handle, task.script).s
              [] OTHER -> NoteWebPage(s1, [handles |-> [handle \in DOMAIN handles \ {task.handle} |-> handles[handle]]])
\* Runs the page's tasks until none are left.
WebRunTasks(s) == WebRunTasksFrom(s, WebFloor(s))
WebRunTasksFrom(s, mark) ==
  LET s1 == WebTasksReady(s)
      tasks == WebState(s1).tasks
      at == IF ~TourIsOn(s1) THEN WebNextTask(s1, tasks, 1) ELSE IF WebPage(s1).isLoaded THEN Len(tasks) + 1 ELSE TourNext(s1, tasks)
      rest == WebTaskRan(s1, at)
  IN IF at > Len(tasks) THEN s1 ELSE WebRunTasksFrom(HeapSwept(rest, mark), HeapMarked(rest, mark))
\* What happens before a task: the microtasks and the frame that is due.
WebTasksReady(s) ==
  LET settled == MotionAwaited(WebCheckpoint(WebHold(s, <<>>)))
      rested == IF WebState(settled).sensing = <<>> THEN settled ELSE SensorExpose(settled)
  IN IF MotionIsStale(rested) \/ MotionIsUntold(rested) \/ MorphIsDue(rested) THEN WebFrameLater(rested) ELSE rested
WebTaskRan(s1, at) ==
     LET tasks == WebState(s1).tasks
         timer == tasks[at]
         s2 == SetWebState(s1, [tasks |-> IF at = 1 THEN Tail(tasks) ELSE SubSeq(tasks, 1, at - 1) \o SubSeq(tasks, at + 1, Len(tasks)), nesting |-> timer.nesting + 1] @@ (IF timer.at > WebState(s1).time THEN [time |-> timer.at, tenths |-> 0] ELSE [time |-> WebState(s1).time]))
         ran == IF WebPageAt(s2, timer.page).isClosed /\ timer.task.kind \notin {"beacon", "frame", "moves", "serve"} THEN s2 ELSE EnterRealm(PerfWatch(LoafTaskEnded(WebCheckpoint(WebHold(WebRunTask(TrailFrame(EnterRealm(LoafTaskBegun(SmilTurn(ProfTold(MotionClock(s2))), timer), timer.page), timer.trail), timer), <<>>)), timer), WebState(s2).time), s2.realmId)
         next == IF timer.task.kind \notin {"frame", "moves"} /\ (WebState(ran).isWatching \/ WebState(ran).isTiming \/ WebState(ran).painters # <<>> \/ WebState(ran).filming # <<>> \/ WebState(ran).timelines # <<>> \/ WebPage(ran).fontSets # <<>> \/ WebState(ran).isFocusing \/ UserOf(ran).pointers # <<>>) THEN WebFrameLater(ran) ELSE ran
     IN WebContinue(SetWebState(next, [nesting |-> 0]), s2)
\* The frames of an error's stack, which no standard gives: V8's for the script that ran, without the
\* page's own built-ins or the async frames below a job.
WebCallDepth == 8000
WebBottomFrames(s, t, pos, r) == IF pos = <<>> THEN r ELSE VisitFrame(s, t, [kind |-> "top", pos |-> pos], r)
WebWalkUnshown(s, t, e, r) == WalkFrames(s, t, e.next, e.site, r)
WebUnknownStackName(message) == <<>>
WebUnknownLocation(message) == N("<anonymous>")
\* The first line of a stack, which the realm that made the error writes.
WebStackHeader(s, error, t) ==
  LET Write(there) ==
        LET prepare == Get(there, Intrinsic(there, "Error"), SV("prepareStackTrace")) IN
        IF IsAbrupt(prepare) THEN prepare
        ELSE IF IsCallable(prepare.s, Val(prepare)) THEN WebStopWhere("a program's Error.prepareStackTrace") ELSE ErrorBuiltin(prepare.s, Undefined, "toString", error, <<>>, Undefined)
  IN WebInPage(s, t.realm, Write)
