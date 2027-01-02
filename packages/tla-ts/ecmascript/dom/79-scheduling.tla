\* Idle callbacks (requestIdleCallback), each [handle, callback] in the page's idle. An idle period starts when no other task
\* is due and no frame has to show a change. It lasts until the next task is due, or for 50 milliseconds.
Window_requestIdleCallback(s, this, a) ==
  LET page == WebPage(s)
      handle == page.nextIdle
      s1 == NoteWebPage(s, [idle |-> Append(page.idle, [handle |-> handle, callback |-> a[1], trail |-> TrailHere(s)]), nextIdle |-> handle + 1])
      s2 == IF page.idle = <<>> THEN WebAddTimer(s1, NumFromInt(0), [kind |-> "idle"]).s ELSE s1
      timeout == IF "timeout" \in DOMAIN a[2] THEN a[2]["timeout"].value ELSE PosZero
  IN Ok(IF NumLess(PosZero, timeout) THEN WebAddTimer(s2, timeout, [kind |-> "idleTimeout", handle |-> handle]).s ELSE s2, IntV(handle))
Window_cancelIdleCallback(s, this, a) == Ok(NoteWebPage(s, [idle |-> SelectSeq(WebPage(s).idle, LAMBDA x : IntV(x.handle) # a[1])]), Undefined)
IdleCall(s, one, deadline, didTimeout) ==
  LET made == WebAlloc(NoteWebPage(s, [idle |-> SelectSeq(WebPage(s).idle, LAMBDA x : x.handle # one.handle)]), "IdleDeadline", [deadline |-> deadline, didTimeout |-> didTimeout])
      r == WebLeaveScript(Call(WebEnterCallback(TrailFrame(made.s, one.trail), one.callback, N("IdleRequestCallback")), one.callback, Undefined, <<made.v>>))
  IN WebContinue(IF r.c.type = "throw" THEN WebReportFor(r.s, one.callback, r.c.value) ELSE r.s, s)
IdleRivals(s) == SelectSeq(WebState(s).tasks, LAMBDA x : x.task.kind # "idle" /\ ~WebTaskWaits(s, x))
IdleRun(s) ==
  LET state == WebState(s)
      others == IdleRivals(s)
      next == IF others = <<>> THEN state.time + 50 ELSE others[1].at
      deadline == IF next < state.time + 50 THEN next ELSE state.time + 50
      s1 == IdleEach(s, WebPage(s).nextIdle, deadline)
      frames == SelectSeq(others, LAMBDA x : x.task.kind = "frame")
      isDue == frames # <<>> /\ (MotionIsStale(s) \/ MotionIsUntold(s))
      Later(t, at) == WebAddTimer(t, NumFromInt(IntegerMax(at - WebState(t).time, 0)), [kind |-> "idle"]).s
  IN IF next <= state.time THEN Later(s, state.time) ELSE IF isDue THEN Later(s, frames[1].at)
     ELSE IF WebPage(s1).idle = <<>> THEN s1 ELSE Later(s1, deadline)
IdleEach(s, last, deadline) ==
  LET idle == WebPage(s).idle IN
  IF idle = <<>> \/ WebState(s).time >= deadline THEN s ELSE IF idle[1].handle >= last THEN s ELSE IdleEach(IdleCall(s, idle[1], deadline, FALSE), last, deadline)
IdleTimedOut(s, task) == WebFold(LAMBDA state, one : IdleCall(state, one, WebState(state).time, TRUE), s, SelectSeq(WebPage(s).idle, LAMBDA x : x.handle = task.handle))
IdleDeadline_timeRemaining(s, this, a) ==
  LET s1 == WebClockTick(s)
      others == IdleRivals(s)
      deadline == O(s, this).slots.deadline
      \* A timer's task may come up to a millisecond after the timer is due.
      left == NumSubtract(NumFromInt(IF others = <<>> THEN deadline ELSE IF others[1].at < deadline THEN others[1].at - 1 ELSE deadline), WebClockNumber(s1))
  IN Ok(s1, Num(IF NumLess(PosZero, left) THEN left ELSE PosZero))
IdleDeadline_get_didTimeout(s, this) == Ok(s, Bool(O(s, this).slots.didTimeout))

\* Task signals (Prioritized Task Scheduling §3). A TaskSignal's priority is a string; its source is the signal that
\* it takes the priority from, or Null, and isFixed whether the priority never changes.
TaskStart(priority) == [priority |-> priority, isFixed |-> FALSE, source |-> Null, followers |-> <<>>, isChangingPriority |-> FALSE] @@ WebSignalStart
TaskPriorityOf(options) == IF "priority" \in DOMAIN options THEN options["priority"] ELSE SV("user-visible")
TaskController_new(s, this, a) == LET signal == WebAlloc(s, "TaskSignal", TaskStart(TaskPriorityOf(a[1]))) IN Ok(SetSlots(signal.s, this, [signal |-> signal.v]), this)
TaskController_setPriority(s, this, a) == TaskChange(s, O(s, this).slots.signal, a[1])
TaskChange(s, signal, priority) ==
  LET slots == O(s, signal).slots
      s1 == SetSlots(s, signal, [priority |-> priority, isChangingPriority |-> TRUE])
      s2 == WebFireWith(s1, signal, "TaskPriorityChangeEvent", N("prioritychange"), [previousPriority |-> slots.priority]).s
      s3 == WebFold(LAMBDA state, one : TaskChange(state, one, priority).s, s2, slots.followers)
  IN IF slots.isChangingPriority THEN WebThrow(s, "NotAllowedError") ELSE IF slots.priority = priority THEN Ok(s, Undefined)
     ELSE Ok(SetSlots(s3, signal, [isChangingPriority |-> FALSE]), Undefined)
TaskSignal_get_priority(s, this) == Ok(s, O(s, this).slots.priority)
TaskSignal_any(s, this, a) ==
  LET given == IF "priority" \in DOMAIN a[2] THEN a[2]["priority"] ELSE SV("user-visible")
      from == O(s, given).slots
      hasSource == IF IsObject(given) THEN ~from.isFixed ELSE FALSE
      source == IF from.source = Null THEN given ELSE from.source
      start == [TaskStart(IF IsObject(given) THEN from.priority ELSE given) EXCEPT !.isFixed = ~hasSource, !.source = IF hasSource THEN source ELSE Null]
      made == WebAlloc(s, "TaskSignal", start)
      s1 == IF hasSource THEN SetSlots(made.s, source, [followers |-> Append(O(made.s, source).slots.followers, made.v)]) ELSE made.s
  IN WebAnySignal(s1, made.v, a[1])

\* The scheduler (§2). The agent's posts are its schedulers' tasks, each [id, page, state, isContinuation, promise, callback]
\* in the order that they were enqueued, whose state is a cell: abort is the signal that aborts it, or Null, and
\* priority a TaskSignal or a string. Each post has a task of the event loop, which runs the first of the highest priority.
Window_get_scheduler(s, this) == WebSame(s, this, "scheduler", "Scheduler", <<>>)
WindowOrWorkerGlobalScope_get_scheduler(s, this) == Window_get_scheduler(s, this)
PostIsAborted(s, post) == LET signal == Slots(s, post.state).abort IN IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)
PostAdd(s, post) == WebAddTimer(SetWebState(s, [posts |-> Append(WebState(s).posts, post)]), NumFromInt(0), [kind |-> "post"]).s
PostMake(s, state, isContinuation, callback) ==
  LET promise == StreamNewPromise(s)
      id == WebNextId(promise.s)
      signal == Slots(id.s, state).abort
      s1 == IF signal = Null THEN id.s ELSE WebAddAbort(id.s, signal, [kind |-> "post", id |-> id.v, promise |-> promise.v])
  IN [s |-> s1, v |-> [id |-> id.v, page |-> s.realmId, state |-> state, isContinuation |-> isContinuation, promise |-> promise.v, callback |-> callback]]
Scheduler_postTask(s, this, a) ==
  LET options == a[2]
      signal == IF "signal" \in DOMAIN options THEN options["signal"] ELSE Null
      isTask == IF signal = Null THEN FALSE ELSE WebIs(s, signal, "TaskSignal")
      cell == StreamCell(s, [trail |-> TrailHere(s), abort |-> signal, priority |-> IF "priority" \in DOMAIN options THEN options["priority"] ELSE IF isTask THEN signal ELSE SV("user-visible")])
      post == PostMake(cell.s, cell.v, FALSE, a[1])
      delay == IF "delay" \in DOMAIN options THEN options["delay"].value ELSE PosZero
      refused == StreamRejected(s, O(s, signal).slots.reason)
  IN IF (IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)) THEN Ok(refused.s, refused.v)
     ELSE Ok(IF NumLess(PosZero, delay) THEN WebAddTimer(post.s, delay, [kind |-> "postLater", post |-> post.v]).s ELSE PostAdd(post.s, post.v), post.v.promise)
\* The state of the task that the script continues, which its promises' jobs keep.
PostState(s) == IF "contextFrame" \in DOMAIN s THEN s.contextFrame ELSE Undefined
Scheduler_yield(s, this, a) ==
  LET known == PostState(s)
      cell == StreamCell(s, [abort |-> Null, priority |-> SV("user-visible")])
      post == IF IsObject(known) THEN PostMake(s, known, TRUE, Absent) ELSE PostMake(cell.s, cell.v, TRUE, Absent)
      refused == StreamRejected(s, O(s, Slots(s, known).abort).slots.reason)
  IN IF (IF IsObject(known) THEN PostIsAborted(s, [state |-> known]) ELSE FALSE) THEN Ok(refused.s, refused.v) ELSE Ok(PostAdd(post.s, post.v), post.v.promise)
PostRank(s, post) ==
  LET given == Slots(s, post.state).priority
      priority == IF IsObject(given) THEN O(s, given).slots.priority ELSE given
  IN (CASE priority = SV("background") -> 0 [] priority = SV("user-visible") -> 2 [] OTHER -> 4) + (IF post.isContinuation THEN 1 ELSE 0)
PostRun(s) ==
  LET open == SelectSeq(WebState(s).posts, LAMBDA x : ~WebPageAt(s, x.page).isClosed)
      ranks == {PostRank(s, open[i]) : i \in DOMAIN open}
      post == SelectSeq(open, LAMBDA x : \A rank \in ranks : rank <= PostRank(s, x))[1]
      s1 == SetWebState(s, [posts |-> SelectSeq(WebState(s).posts, LAMBDA x : x.id # post.id)])
      ran == EnterRealm(PostCall(EnterRealm(s1, post.page), post), s.realmId)
  IN IF open = <<>> THEN s ELSE ran
PostCall(s, post) ==
  LET signal == Slots(s, post.state).abort
      Dropped(state) == IF signal = Null THEN state ELSE WebDropAbort(state, signal, post.id)
      r == WebLeaveScript(Call(WebContinue(WebEnterCallback(s, post.callback, N("SchedulerPostTaskCallback")), [contextFrame |-> post.state]), post.callback, Undefined, <<>>))
      settled == WebContinue(IF r.c.type = "throw" THEN StreamReject(r.s, post.promise, r.c.value) ELSE StreamResolve(r.s, post.promise, Val(r)), [contextFrame |-> PostState(s)])
  IN Dropped(IF post.isContinuation THEN StreamResolve(s, post.promise, Undefined) ELSE settled)
PostAborted(s, algorithm, reason) == StreamReject(SetWebState(s, [posts |-> SelectSeq(WebState(s).posts, LAMBDA x : x.id # algorithm.id)]), algorithm.promise, reason)

\* Web Locks. The agent's locks are what is held and the queue of requests, each a record [id, page, origin, name, mode,
\* callback, promise, signal], of every origin and name in one sequence. The lock task queue takes no time.
NavigatorLocks_get_locks(s, this) == WebSame(s, this, "locks", "LockManager", <<>>)
LockRefused(s, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN LET p == StreamRejected(e.s, e.v) IN Ok(p.s, p.v)
LockOrigin(s, this) == WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> StorageKeyOf(t, this)]).v
LockManager_request(s, this, a) ==
  LET options == IF Len(a) = 3 THEN a[2] ELSE <<>>
      name == a[1].value
      mode == IF "mode" \in DOMAIN options THEN options["mode"] ELSE SV("exclusive")
      isAvailable == WebHasOption(options, "ifAvailable")
      isSteal == WebHasOption(options, "steal")
      signal == IF "signal" \in DOMAIN options THEN options["signal"] ELSE Null
      isAborted == IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)
      refused == StreamRejected(s, O(s, signal).slots.reason)
      promise == StreamNewPromise(s)
      id == WebNextId(promise.s)
      request == [id |-> id.v, page |-> WebHomeOf(s, this), origin |-> LockOrigin(s, this), name |-> name, mode |-> mode, callback |-> a[Len(a)], promise |-> promise.v, signal |-> signal, isGranted |-> TRUE]
      s1 == IF signal = Null THEN id.s ELSE WebAddAbort(id.s, signal, [kind |-> "lock", id |-> id.v, promise |-> promise.v])
      locks == WebState(s1).locks
      isTaken == \E i \in DOMAIN locks.queue : LockIsSame(locks.queue[i], request)
      s2 == CASE isSteal -> LockSteal(s1, request)
              [] isAvailable /\ (isTaken \/ ~LockIsFree(locks.held, request)) -> WebAddTimer(s1, NumFromInt(0), [kind |-> "lockGranted", request |-> [request EXCEPT !.isGranted = FALSE]]).s
              [] OTHER -> LockProcess(LockPut(s1, [locks EXCEPT !.queue = Append(@, request)]), request)
  IN CASE WebPageAt(s, WebHomeOf(s, this)).isClosed -> LockRefused(s, "InvalidStateError")
       [] LockOrigin(s, this) = <<>> -> LockRefused(s, "SecurityError")
       [] IF name = <<>> THEN FALSE ELSE name[1] = 45 -> LockRefused(s, "NotSupportedError")
       [] (isSteal /\ isAvailable) \/ (isSteal /\ mode # SV("exclusive")) \/ (signal # Null /\ (isSteal \/ isAvailable)) -> LockRefused(s, "NotSupportedError")
       [] isAborted -> Ok(refused.s, refused.v)
       [] OTHER -> Ok(s2, promise.v)
LockPut(s, locks) == SetWebState(s, [locks |-> locks])
LockIsSame(x, y) == x.origin = y.origin /\ x.name = y.name
LockIsFree(held, request) == \A i \in DOMAIN held : ~LockIsSame(held[i], request) \/ (held[i].mode = SV("shared") /\ request.mode = SV("shared"))
LockSteal(s, request) ==
  LET locks == WebState(s).locks
      taken == SelectSeq(locks.held, LAMBDA x : LockIsSame(x, request))
      Step(state, one) == LET e == WebException(state, "AbortError", N("Lock broken by another request with the 'steal' option.")) IN StreamReject(e.s, one.promise, e.v)
  IN LockProcess(WebFold(Step, LockPut(s, [held |-> SelectSeq(locks.held, LAMBDA x : ~LockIsSame(x, request)), queue |-> <<request>> \o locks.queue]), taken), request)
\* Grants the first requests of a name that nothing keeps back.
LockProcess(s, like) ==
  LET locks == WebState(s).locks
      queue == SelectSeq(locks.queue, LAMBDA x : LockIsSame(x, like))
      first == queue[1]
      s1 == LockPut(s, [held |-> Append(locks.held, first), queue |-> SelectSeq(locks.queue, LAMBDA x : x.id # first.id)])
      granted == WebInPage(s1, first.page, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "lockGranted", request |-> first])).s
  IN IF queue = <<>> THEN s ELSE IF ~LockIsFree(locks.held, first) THEN s ELSE LockProcess(granted, like)
LockRelease(s, request) ==
  LET locks == WebState(s).locks IN
  IF \A i \in DOMAIN locks.held : locks.held[i].id # request.id THEN s ELSE LockProcess(LockPut(s, [locks EXCEPT !.held = SelectSeq(@, LAMBDA x : x.id # request.id)]), request)
LockGranted(s, request) ==
  LET signal == request.signal
      isAborted == IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)
      s1 == IF signal = Null THEN s ELSE WebDropAbort(s, signal, request.id)
      lock == WebAlloc(s1, "Lock", [name |-> request.name, mode |-> request.mode])
      r == WebLeaveScript(WebPromise(Call(WebEnterCallback(IF request.isGranted THEN lock.s ELSE s1, request.callback, N("LockGrantedCallback")), request.callback, Undefined, <<IF request.isGranted THEN lock.v ELSE Null>>)))
      waiting == StreamResolved(r.s, Val(r))
  IN IF isAborted THEN LockRelease(s, request)
     ELSE IF ~request.isGranted THEN StreamResolve(r.s, request.promise, Val(r))
     ELSE StreamUpon(waiting.s, waiting.v, "lockDone", "lockDone", [request |-> request, waiting |-> waiting.v])
LockDone(s, data) == StreamResolve(LockRelease(s, data.request), data.request.promise, data.waiting)
LockAborted(s, algorithm, reason) ==
  LET locks == WebState(s).locks
      gone == SelectSeq(locks.queue, LAMBDA x : x.id = algorithm.id)
      s1 == IF gone = <<>> THEN s ELSE LockProcess(LockPut(s, [locks EXCEPT !.queue = SelectSeq(@, LAMBDA x : x.id # algorithm.id)]), gone[1])
  IN StreamReject(s1, algorithm.promise, reason)
\* A page that goes away gives up its requests and its locks.
LockClose(s, page) ==
  LET locks == WebState(s).locks
      gone == SelectSeq(locks.held, LAMBDA x : x.page = page)
      s1 == LockPut(s, [held |-> SelectSeq(locks.held, LAMBDA x : x.page # page), queue |-> SelectSeq(locks.queue, LAMBDA x : x.page # page)])
  IN WebFold(LockProcess, s1, gone \o SelectSeq(locks.queue, LAMBDA x : x.page = page))
\* A page's client id, a UUID that ends with the page's number.
LockClient(page) == N("00000000-0000-4000-8000-") \o WebPadded(page, 12)
LockManager_query(s, this, a) ==
  LET locks == WebState(s).locks
      origin == LockOrigin(s, this)
      Info(state, one) ==
        LET o == OrdinaryObjectCreate(state, Intrinsic(state, "ObjectPrototype")) IN
        Ok(SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), <<<<SV("clientId"), Str(LockClient(one.page))>>, <<SV("mode"), one.mode>>, <<SV("name"), Str(one.name)>>>>)), Val(o))
      Infos(state, list) ==
        LET made == WebFold(LAMBDA acc, one : LET info == Info(acc.s, one) IN [s |-> info.s, v |-> Append(acc.v, Val(info))], [s |-> state, v |-> <<>>], SelectSeq(list, LAMBDA x : x.origin = origin))
        IN CreateArrayFromList(made.s, made.v)
      held == Infos(s, locks.held)
      pending == Infos(held.s, locks.queue)
      o == OrdinaryObjectCreate(pending.s, Intrinsic(pending.s, "ObjectPrototype"))
      s1 == SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), <<<<SV("held"), Val(held)>>, <<SV("pending"), Val(pending)>>>>))
      promise == StreamNewPromise(s1)
  IN CASE WebPageAt(s, WebHomeOf(s, this)).isClosed -> LockRefused(s, "InvalidStateError")
       [] origin = <<>> -> LockRefused(s, "SecurityError")
       [] OTHER -> Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> Val(o)]).s, promise.v)
Lock_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
Lock_get_mode(s, this) == Ok(s, O(s, this).slots.mode)
