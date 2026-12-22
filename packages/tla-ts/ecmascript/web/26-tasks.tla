\* The event loop (HTML §8.1.7) and timers (§8.7). WebAgent's slot tasks holds the timers, each
\* [at, order, nesting, task], in the order that they run, and time the page's clock in whole
\* milliseconds since the time origin, which comes before any script runs. It only moves on to the
\* time of the next task.
WebEnterScript(s) == SetWebState(s, [depth |-> WebState(s).depth + 1])
\* Cleans up after running script, whose result is r: a microtask checkpoint where no script runs.
WebLeaveScript(r) ==
  LET s == SetWebState(r.s, [depth |-> WebState(r.s).depth - 1])
  IN [r EXCEPT !.s = WebCheckpoint(s)]
WebCheckpoint(s) ==
  IF WebState(s).depth > 0 \/ WebState(s).isCheckpoint THEN s
  ELSE SetWebState(WebRunJobs(SetWebState(s, [isCheckpoint |-> TRUE])), [isCheckpoint |-> FALSE])
WebRunJobs(s) ==
  IF s.jobs = <<>> THEN s ELSE
  LET job == Head(s.jobs)
      s1 == [s EXCEPT !.jobs = Tail(@)]
      r == CASE job.kind = "microtask" -> Call(s1, job.callback, Undefined, <<>>)
             [] job.kind = "reactions" -> Ok(WebRunBackup(s1), Undefined)
             [] job.kind = "observers" -> Ok(WebNotifyObservers(s1), Undefined)
             [] job.kind = "mirrors" -> Ok(WebPerformMirrors(s1, job.select), Undefined)
             [] OTHER -> RunJob(s1, job)
  IN WebRunJobs(IF r.c.type = "throw" THEN WebReportFor(r.s, IF job.kind = "microtask" THEN job.callback ELSE Null, r.c.value) ELSE r.s)
Window_queueMicrotask(s, this, a) == Ok(EnqueueJob(s, [kind |-> "microtask", callback |-> a[1]]), Undefined)

\* Adds a task after a delay, a Number, and returns the new state and the task's order. Tasks due
\* at the same time run in the order that they were added.
WebAddTimer(s, delay, task) ==
  LET id == WebNextId(s)
      state == WebState(id.s)
      wait == IF delay.k = "int" /\ delay.i > 0 THEN delay.i ELSE 0
      timer == [at |-> state.time + wait, order |-> id.v, nesting |-> state.nesting, task |-> task, page |-> s.realmId]
      earlier == Len(SelectSeq(state.tasks, LAMBDA other : other.at <= timer.at))
      later == SubSeq(state.tasks, earlier + 1, Len(state.tasks))
  IN IF delay.k # "int" THEN WebStopWhere("a timer of 2^31 milliseconds or more")
     ELSE [s |-> SetWebState(id.s, [tasks |-> Append(SubSeq(state.tasks, 1, earlier), timer) \o later]), v |-> id.v]

WebSetTimer(s, handler, delay, args, isRepeating, previous) ==
  LET state == WebState(s)
      handle == IF previous = Absent THEN state.nextHandle ELSE previous
      floor == IF delay.k = "int" /\ delay.i < 0 THEN 0 ELSE delay.i
      wait == IF state.nesting > 5 /\ floor < 4 THEN 4 ELSE floor
      task == [kind |-> "timer", handle |-> handle, handler |-> handler, args |-> args, delay |-> delay, isRepeating |-> isRepeating]
      added == WebAddTimer(s, NumFromInt(wait), task)
      s1 == SetWebState(added.s, [handles |-> (handle :> added.v) @@ state.handles,
                                  nextHandle |-> IF previous = Absent THEN handle + 1 ELSE state.nextHandle])
  IN Ok(s1, IntV(handle))
Window_setTimeout(s, this, a) == WebSetTimer(s, a[1], WebDelay(a[2]), a[3], FALSE, Absent)
Window_setInterval(s, this, a) == WebSetTimer(s, a[1], WebDelay(a[2]), a[3], TRUE, Absent)
WebDelay(v) == IF v = Absent THEN NumFromInt(0) ELSE v.value
WebClearTimer(s, v) ==
  LET handles == WebState(s).handles
      cleared == {handle \in DOMAIN handles : v # Absent /\ v = IntV(handle)}
  IN IF cleared = {} THEN Ok(s, Undefined) ELSE
     LET order == handles[CHOOSE handle \in cleared : TRUE]
         tasks == WebState(s).tasks
     IN Ok(SetWebState(s, [handles |-> [handle \in DOMAIN handles \ cleared |-> handles[handle]],
                           tasks |-> SelectSeq(tasks, LAMBDA timer : timer.order # order)]), Undefined)
Window_clearTimeout(s, this, a) == WebClearTimer(s, a[1])
Window_clearInterval(s, this, a) == WebClearTimer(s, a[1])

\* Animation frames (§8.10), one every 16 milliseconds while a callback waits.
AnimationFrameProvider_requestAnimationFrame(s, this, a) ==
  LET state == WebState(s)
      s1 == IF state.frames = <<>> THEN WebAddTimer(s, NumFromInt(16 - (state.time % 16)), [kind |-> "frame"]).s ELSE s
  IN Ok(SetWebState(s1, [frames |-> Append(state.frames, [handle |-> state.nextFrame, callback |-> a[1]]), nextFrame |-> state.nextFrame + 1]), IntV(state.nextFrame))
AnimationFrameProvider_cancelAnimationFrame(s, this, a) ==
  Ok(SetWebState(s, [frames |-> SelectSeq(WebState(s).frames, LAMBDA frame : IntV(frame.handle) # a[1])]), Undefined)
WebRunFrames(s, last, now) ==
  LET frames == WebState(s).frames IN
  IF frames = <<>> \/ frames[1].handle >= last THEN s ELSE
  LET r == WebLeaveScript(Call(WebEnterScript(SetWebState(s, [frames |-> Tail(frames)])), frames[1].callback, Undefined, <<IntV(now)>>))
  IN WebRunFrames(IF r.c.type = "throw" THEN WebReportFor(r.s, frames[1].callback, r.c.value) ELSE r.s, last, now)
WebRunFrameTask(s) ==
  LET last == WebState(s).nextFrame
      s1 == WebRunFrames(s, last, WebState(s).time)
  IN IF WebState(s1).frames = <<>> THEN s1 ELSE WebAddTimer(s1, NumFromInt(16), [kind |-> "frame"]).s
Window_get_performance(s, this) == WebSame(s, this, "performance", "Performance", [listeners |-> <<>>, handlers |-> <<>>])
WindowOrWorkerGlobalScope_get_performance(s, this) == Window_get_performance(s, this)
Performance_now(s, this, a) == Ok(s, IntV(WebState(s).time))

WebRunTask(s, timer) ==
  LET task == timer.task IN
  CASE task.kind = "abort" -> LET e == WebException(s, "TimeoutError", N("signal timed out")) IN WebSignalAbort(e.s, task.signal, e.v)
    [] task.kind = "contentLoaded" -> WebContentLoaded(s)
    [] task.kind = "load" -> IF WebPage(s).delays = {} THEN WebLoad(s) ELSE WebAddTimer(s, NumFromInt(0), task).s
    [] task.kind = "frame" -> WebRunFrameTask(s)
    [] task.kind = "selection" ->
         LET s1 == SetWebPage(s, [hasSelectionTask |-> FALSE]) IN WebFire(s1, WebPage(s1).document, N("selectionchange")).s
    [] task.kind = "toggle" -> WebToggled(s, task)
    [] task.kind = "traverse" -> WebRunTraverse(s, task)
    [] task.kind = "toggling" -> WebRunToggling(s, task)
    [] task.kind = "event" -> WebFireWith(s, task.target, task.iface, task.type, task.init).s
    [] task.kind = "selectionChanged" -> WebFireWith(SetSlots(s, task.element, [isChanging |-> FALSE]), task.element, "Event", N("selectionchange"), [bubbles |-> True]).s
    [] task.kind = "navigate" -> WebNavigate(s, task.url).s
    [] task.kind = "message" -> WebRunMessage(s, task)
    [] task.kind = "port" -> WebRunPort(s, task)
    [] task.kind = "blob" -> WebRunBlob(s, task)
    [] task.kind = "read" -> WebRunRead(s, task)
    [] task.kind = "broadcast" -> WebRunBroadcast(s, task)
    [] task.kind = "page" -> WebRunNavigation(s, task)
    [] task.kind = "script" -> WebRunQueuedScript(s, task)
    [] task.kind = "fire" -> SetWebPage(WebFire(s, task.element, task.type).s, [delays |-> WebPage(s).delays \ {task.element}])
    [] task.kind = "hashChange" -> WebHashChange(s, task)
    [] task.kind = "fetched" -> WebFetched(s, task)
    [] task.kind = "xhr" -> XhrRun(s, task)
    [] task.kind = "xhrGot" -> XhrGot(s, task)
    [] task.kind = "xhrPart" -> XhrPart(s, task)
    [] task.kind = "xhrEnd" -> XhrEnd(s, task)
    [] task.kind = "bodyPart" -> WebLeaveScript(Ok(FetchPart(WebEnterScript(s), task), Undefined)).s
    [] task.kind = "bodyEnd" -> WebLeaveScript(Ok(FetchBodyEnd(WebEnterScript(s), task), Undefined)).s
    [] task.kind = "xhrTimeout" -> XhrTimedOut(s, task)
    [] task.kind = "fetchGot" -> WebFetchGot(s, task)
    [] task.kind = "fetchLater" -> WebRunLater(s, task)
    [] task.kind = "replaced" -> CssReplaceDone(s, task)
    [] task.kind = "timer" ->
         IF ~IsCallable(s, task.handler) THEN WebStopWhere("a timer whose handler is a string") ELSE
         LET r == WebLeaveScript(Call(WebEnterScript(s), task.handler, Intrinsic(s, "GlobalObject"), task.args))
             s1 == IF r.c.type = "throw" THEN WebReportFor(r.s, task.handler, r.c.value) ELSE r.s
             handles == WebState(s1).handles
         IN CASE task.handle \notin DOMAIN handles \/ handles[task.handle] # timer.order -> s1
              [] task.isRepeating -> WebSetTimer(s1, task.handler, task.delay, task.args, TRUE, task.handle).s
              [] OTHER -> SetWebState(s1, [handles |-> [handle \in DOMAIN handles \ {task.handle} |-> handles[handle]]])
\* Runs the page's tasks until none are left.
WebRunTasks(s) ==
  LET s1 == WebCheckpoint(s)
      tasks == WebState(s1).tasks
  IN IF tasks = <<>> THEN s1 ELSE
     LET timer == Head(tasks)
         s2 == SetWebState(s1, [tasks |-> Tail(tasks), time |-> timer.at, nesting |-> timer.nesting + 1])
         ran == IF WebPageAt(s2, timer.page).isClosed THEN s2 ELSE EnterRealm(WebRunTask(EnterRealm(s2, timer.page), timer), s2.realmId)
     IN WebRunTasks(SetWebState(ran, [nesting |-> 0]))
\* The frames of an error's stack, which no standard gives: V8's for the script that ran, without the
\* page's own built-ins or the async frames below a job.
WebBottomFrames(s, t, pos, r) == IF pos = <<>> THEN r ELSE VisitFrame(s, t, [kind |-> "top", pos |-> pos], r)
WebWalkUnshown(s, t, e, r) == WalkFrames(s, t, e.next, e.site, r)
WebUnknownStackName(message) == <<>>
