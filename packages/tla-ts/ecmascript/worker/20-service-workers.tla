\* Service workers, https://w3c.github.io/ServiceWorker. The agent's serving holds them all. A registration of regs is [key, scope, via,
\* installing, waiting, active, isIn, checked, preload, header]: its storage key, the code units of its scope, its update via cache mode,
\* the numbers of its workers, 0 for none, whether the registration map has it, when its script was last asked for, or Absent, and its
\* navigation preload. A worker of workers is [reg, url, type, state, page, at, text, stored, used, isSkipping, isImporting, types,
\* events, rules, skips, later], where page is that of its global scope, at and text its script's number and code units, and stored its script resource
\* map without the main script, each [url, got]. The jobs of each scope run in order. asks holds the requests that a fetch event has
\* yet to answer. While a task that waited for answers runs again, answers holds them and at how many it has had, asking is the request
\* that it waits for next, and reserved the registration that the last request for a client matched, with the count of its origins.
\* skips are the promises of skipWaiting, and later the tasks that wait for the worker's activation. An ask's startAt is when its worker began, and since when its request did. info has these
\* times for the entry of the last answered request.
\* The model stops a worker only when it's redundant.
ServeStart == [info |-> Absent, since |-> Absent, regs |-> <<>>, workers |-> <<>>, jobs |-> <<>>, asks |-> <<>>, answers |-> <<>>, at |-> 0, asking |-> Absent, reserved |-> <<0, 0>>, given |-> <<>>]
Serving(s) == IF WebState(s).serving = Absent THEN ServeStart ELSE WebState(s).serving
SetServing(s, fields) == SetWebState(s, [serving |-> fields @@ Serving(s)])
ServeReg(s, reg) == Serving(s).regs[reg]
SetServeReg(s, reg, fields) == SetServing(s, [regs |-> [Serving(s).regs EXCEPT ![reg] = fields @@ @]])
ServeWorker(s, at) == Serving(s).workers[at]
SetServeWorker(s, at, fields) == SetServing(s, [workers |-> [Serving(s).workers EXCEPT ![at] = fields @@ @]])
\* Adds a task of a page.
ServeLater(s, id, task) == EnterRealm(WebAddTimer(EnterRealm(s, id), NumFromInt(0), [kind |-> "serve"] @@ task).s, s.realmId)
ServeNamed == [parsed |-> SV("parsed"), installing |-> SV("installing"), installed |-> SV("installed"), activating |-> SV("activating"), activated |-> SV("activated"), redundant |-> SV("redundant")]
ServeException(s, name) == IF name = "TypeError" THEN StreamTypeError(s) ELSE WebException(s, name, WebExceptionNames[name])
ServeRefused(s, name) == LET e == ServeException(s, name) IN LET p == StreamRejected(e.s, e.v) IN Ok(p.s, p.v)
ServePages(s) == SelectSeq([id \in 1..Len(s.realms) |-> id] \o <<>>, LAMBDA id : ~WebPageAt(s, id).isClosed)
ServeIsServer(s, id) == LET worker == WebPageAt(s, id).worker IN IF worker = Absent THEN FALSE ELSE worker.kind = "ServiceWorker"
ServeKeyOf(s, id) == WebInPage(s, id, LAMBDA t : [s |-> t, v |-> StorageKey(t)]).v
\* The pages that are clients of a storage key.
ServeClients(s, key) == SelectSeq(ServePages(s), LAMBDA id : ~ServeIsServer(s, id) /\ ServeKeyOf(s, id) = key)
ServeControlled(s, reg) ==
  SelectSeq(ServePages(s), LAMBDA id : LET at == WebPageAt(s, id).served.controller IN IF at = 0 THEN FALSE ELSE ServeWorker(s, at).reg = reg)
\* Whether a client uses a registration, or a navigation that has its response will. The second one of these passes by itself.
ServeComing(s, reg) ==
  LET Is(task) == CASE task.kind = "pageGot" -> WebFieldOr(IF task.r = Absent THEN <<>> ELSE task.r, "served", <<0, 0>>)[1] = reg [] task.kind = "serve" -> task.step = "again" /\ (IF task.step = "again" THEN task.reg = reg ELSE FALSE) [] OTHER -> FALSE
  IN SelectSeq(WebState(s).tasks, LAMBDA timer : Is(timer.task))
ServeIsUsed(s, reg) == ServeControlled(s, reg) # <<>> \/ ServeComing(s, reg) # <<>> \/ \E i \in DOMAIN Serving(s).asks : Serving(s).asks[i].isMain /\ Serving(s).asks[i].reg = reg
SetServed(s, id, fields) == SetWebPageAt(s, id, [served |-> fields @@ WebPageAt(s, id).served])
\* The URL that a client was made with.
ServeCreation(s, id) == LET page == WebPageAt(s, id) IN IF page.created # Absent THEN page.created ELSE O(s, page.document).slots.url

\* The objects of a worker and a registration in the current page, as [s, v].
ServeObject(s, at) ==
  LET known == WebPage(s).served.workers
      made == WebAlloc(s, "ServiceWorker", [served |-> at, state |-> ServeNamed[ServeWorker(s, at).state], listeners |-> <<>>, handlers |-> <<>>])
  IN IF at = 0 THEN [s |-> s, v |-> Null] ELSE IF at \in DOMAIN known THEN [s |-> s, v |-> known[at]]
     ELSE [s |-> SetServed(made.s, s.realmId, [workers |-> (at :> made.v) @@ known]), v |-> made.v]
ServeRegObject(s, reg) ==
  LET known == WebPage(s).served.regs
      it == ServeReg(s, reg)
      installing == ServeObject(s, it.installing)
      waiting == ServeObject(installing.s, it.waiting)
      active == ServeObject(waiting.s, it.active)
      made == WebAlloc(active.s, "ServiceWorkerRegistration", [reg |-> reg, installing |-> installing.v, waiting |-> waiting.v, active |-> active.v, listeners |-> <<>>, handlers |-> <<>>])
  IN IF reg \in DOMAIN known THEN [s |-> s, v |-> known[reg]] ELSE [s |-> SetServed(made.s, s.realmId, [regs |-> (reg :> made.v) @@ known]), v |-> made.v]
WebSlots_ServiceWorker == {"state"}
WebSlots_ServiceWorkerRegistration == {"installing", "waiting", "active"}
ServiceWorker_get_scriptURL(s, this) == Ok(s, Str(WebWriteUrl(ServeWorker(s, Slots(s, this).served).url)))
ServiceWorkerRegistration_get_scope(s, this) == Ok(s, Str(ServeReg(s, Slots(s, this).reg).scope))
ServiceWorkerRegistration_get_updateViaCache(s, this) == Ok(s, Str(ServeReg(s, Slots(s, this).reg).via))
\* Notifications of a registration. One that is unregistered has none.
ServiceWorkerRegistration_showNotification(s, this, a) ==
  LET reg == Slots(s, this).reg
      made == NoticeMake(s, a[1], a[2])
      e == StreamTypeError(s)
      promise == StreamNewPromise(e.s)
      refused == WebAddTimer(promise.s, NumFromInt(0), [kind |-> "settle", isDone |-> FALSE, promise |-> promise.v, value |-> e.v]).s
  IN IF ServeReg(s, reg).active = 0 THEN DeviceBad(s) ELSE IF IsAbrupt(made) THEN WebPromise(made)
     ELSE IF NoticeState(s) # N("granted") THEN Ok(refused, promise.v) ELSE DeviceAnswer(NoticeShow(SetServeReg(made.s, reg, [hasShown |-> TRUE]), [Val(made) EXCEPT !.reg = reg]), Undefined)
ServiceWorkerRegistration_getNotifications(s, this, a) ==
  LET reg == Slots(s, this).reg
      tag == a[1]["tag"]
      Is(notice) == notice.reg = reg /\ (tag = EmptyStr \/ notice.fields.tag = tag) /\ NavSameOrigin(notice.origin, WebOriginUrl(s))
      Step(got, notice) == LET made == WebAlloc(got.s, "Notification", DeviceTarget @@ [notice |-> notice.id, data |-> notice.data] @@ notice.fields) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      found == WebFold(Step, [s |-> s, list |-> <<>>], IF ServeReg(s, reg).isIn THEN SelectSeq(WebState(s).notices, Is) ELSE <<>>)
  IN DeviceList(found.s, found.list)
ServiceWorkerRegistration_get_navigationPreload(s, this) == WebSame(s, this, "navigationPreload", "NavigationPreloadManager", [reg |-> Slots(s, this).reg])

\* The registration map.
ServeFind(s, key, scope) ==
  LET regs == Serving(s).regs
      found == {i \in DOMAIN regs : regs[i].isIn /\ regs[i].key = key /\ regs[i].scope = scope}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
ServeMatch(s, key, address) ==
  LET regs == Serving(s).regs
      found == {i \in DOMAIN regs : regs[i].isIn /\ regs[i].key = key /\ FetchStarts(address, regs[i].scope)}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : \A j \in found : Len(regs[j].scope) <= Len(regs[i].scope)
ServeNewest(s, reg) == LET it == ServeReg(s, reg) IN IF it.installing # 0 THEN it.installing ELSE IF it.waiting # 0 THEN it.waiting ELSE it.active
ServeIsStale(s, reg) == LET checked == ServeReg(s, reg).checked IN IF checked = Absent THEN FALSE ELSE (WebState(s).time - checked) \div 1000 > 86400
\* Update Registration State and Update Worker State.
ServePlace(s, reg, target, at) ==
  WebFold(LAMBDA t, id : IF reg \in DOMAIN WebPageAt(t, id).served.regs THEN ServeLater(t, id, [step |-> "place", reg |-> reg, target |-> target]) ELSE t,
          SetServeReg(s, reg, target :> at), ServePages(s))
ServeTurn(s, at, state) ==
  WebFold(LAMBDA t, id : IF NavSameOrigin(NavOriginAt(t, id), ServeWorker(s, at).url) THEN ServeLater(t, id, [step |-> "state", at |-> at, state |-> state]) ELSE t,
          SetServeWorker(s, at, [state |-> state]), ServePages(s))
\* Terminates a worker that becomes redundant. The requests that it was to answer fail.
ServeEnd(s, at) ==
  LET lost == SelectSeq(Serving(s).asks, LAMBDA ask : ask.worker = at)
      ended == WorkerEnd(s, ServeWorker(s, at).page)
      failed == WebFold(LAMBDA t, ask : ServeAnswer(t, ask.id, [kind |-> "error"]), ended, lost)
  IN ServeTurn(SetServeWorker(failed, at, [events |-> <<>>]), at, "redundant")

\* Jobs, each [id, type, key, scope, url, workerType, via, page, promise, others, from, isSettled], where page and promise are those of the
\* client that asked, 0 and Null for none, others the <<page, promise>> of the equivalent jobs, and from the client's creation URL.
ServeSchedule(s, given) ==
  LET queue == SelectSeq(Serving(s).jobs, LAMBDA job : job.scope = given.scope)
      last == queue[Len(queue)]
      isSame == last.type = given.type /\ last.key = given.key /\ (given.type = "unregister" \/ (last.url = given.url /\ last.workerType = given.workerType /\ last.via = given.via))
      id == WebNextId(s)
      added == SetServing(id.s, [jobs |-> Append(Serving(s).jobs, [id |-> id.v, others |-> <<>>, isSettled |-> FALSE] @@ given)])
      Join(job) == IF job.id = last.id THEN [job EXCEPT !.others = Append(@, <<given.page, given.promise>>)] ELSE job
  IN IF queue = <<>> THEN ServeLater(added, s.realmId, [step |-> "job", job |-> id.v])
     ELSE IF isSame /\ last.promise # Null /\ ~last.isSettled THEN SetServing(s, [jobs |-> [i \in DOMAIN Serving(s).jobs |-> Join(Serving(s).jobs[i])] \o <<>>])
     ELSE added
ServeJobAt(s, id) == SelectSeq(Serving(s).jobs, LAMBDA job : job.id = id)[1]
ServeFinish(s, job) ==
  LET left == SelectSeq(Serving(s).jobs, LAMBDA one : one.id # job.id)
      queue == SelectSeq(left, LAMBDA one : one.scope = job.scope)
      s1 == SetServing(s, [jobs |-> left])
  IN IF queue = <<>> THEN s1 ELSE ServeLater(s1, s1.realmId, [step |-> "job", job |-> queue[1].id])
ServeTell(s, job, task) ==
  LET known == ServeJobAt(s, job.id)
      waiting == SelectSeq(<<<<known.page, known.promise>>>> \o known.others, LAMBDA one : one[2] # Null)
      s1 == SetServing(s, [jobs |-> [i \in DOMAIN Serving(s).jobs |-> IF Serving(s).jobs[i].id = job.id THEN [known EXCEPT !.isSettled = TRUE] ELSE Serving(s).jobs[i]] \o <<>>])
  IN IF known.isSettled THEN s ELSE WebFold(LAMBDA t, one : ServeLater(t, one[1], [promise |-> one[2]] @@ task), s1, waiting)
ServeResolve(s, job, value) == ServeTell(s, job, [step |-> "resolved", value |-> value, isReg |-> job.type # "unregister"])
ServeReject(s, job, name) == ServeFinish(ServeTell(s, job, [step |-> "refused", name |-> name]), job)
ServeRunJob(s, job) == CASE job.type = "register" -> ServeRegister(s, job) [] job.type = "update" -> ServeUpdate(s, job, 0) [] OTHER -> ServeUnregister(s, job)
ServeRegister(s, job) ==
  LET reg == ServeFind(s, job.key, job.scope)
      newest == IF reg = 0 THEN 0 ELSE ServeNewest(s, reg)
      it == ServeWorker(s, newest)
      isSame == newest # 0 /\ (IF newest = 0 THEN FALSE ELSE it.url = job.url /\ it.type = job.workerType /\ ServeReg(s, reg).via = job.via)
      new == [key |-> job.key, scope |-> job.scope, via |-> job.via, installing |-> 0, waiting |-> 0, active |-> 0, isIn |-> TRUE, checked |-> Absent, preload |-> FALSE, header |-> N("true"),
              syncs |-> <<>>, periods |-> <<>>, index |-> <<>>, cookies |-> <<>>, hasShown |-> FALSE]
      Near(url) == NavSameOrigin(url, job.from)
  IN IF ~NetIsSafeOrigin(job.url) \/ ~Near(job.url) \/ ~Near(WebParseUrl(job.scope, Empty).url) THEN ServeReject(s, job, "SecurityError")
     ELSE IF isSame THEN ServeFinish(ServeResolve(s, job, reg), job)
     ELSE ServeUpdate(IF reg # 0 THEN s ELSE SetServing(s, [regs |-> Append(Serving(s).regs, new)]), job, 0)
\* Update. Its scripts come through the page that asks, or the newest worker's where none does.
ServeUpdate(s, job, waited) ==
  LET reg == ServeFind(s, job.key, job.scope)
      newest == ServeNewest(s, reg)
      old == ServeWorker(s, newest)
      home == IF job.page # 0 /\ (IF job.page = 0 THEN FALSE ELSE ~WebPageAt(s, job.page).isClosed) THEN job.page ELSE IF newest = 0 THEN 0 ELSE old.page
      via == ServeReg(s, reg).via
      isModule == job.workerType = N("module")
      Cache(isFresh) == IF isFresh \/ ServeIsStale(s, reg) THEN N("no-cache") ELSE N("default")
      options == [mode |-> N("same-origin"), initiator |-> Absent, credentials |-> N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("serviceworker"),
                  redirect |-> N("error"), list |-> <<<<N("Service-Worker"), N("script")>>>>, isUnserved |-> TRUE, cache |-> Cache(via # N("all")), waited |-> waited, mayHold |-> TRUE]
      got == WebInPage(s, home, LAMBDA t : WorkerGet(t, job.url, options))
      isSame == newest # 0 /\ got.r # Absent /\ (IF newest = 0 \/ got.r = Absent THEN FALSE ELSE old.type = job.workerType /\ old.url = job.url /\ old.at = got.at /\ old.text = got.text)
      \* Whether a script that the newest worker imported has changed.
      Import(acc, item) ==
        LET one == WebInPage(acc.s, home, LAMBDA t : WorkerGet(t, item.url, ServeImporting(Cache(via = N("none")))))
            isGood == WorkerIsScript(one.r, FALSE)
        IN [s |-> one.s, stored |-> Append(acc.stored, [url |-> item.url, got |-> IF one.r = Absent THEN Absent ELSE ServeKept(one)]), isNew |-> acc.isNew \/ (isGood /\ (one.at # item.got.at \/ one.text # item.got.text)),
            ready |-> IF one.ready > acc.ready THEN one.ready ELSE acc.ready]
      start == [s |-> got.s, stored |-> <<>>, isNew |-> ~isSame, ready |-> got.ready]
      imports == IF isSame /\ old.isImporting THEN WebFold(Import, start, old.stored) ELSE start
      later == [kind |-> "serve", step |-> "updated", job |-> job.id, reg |-> reg, fault |-> ServeFault(s, job, got), r |-> got.r, code |-> [at |-> got.at, text |-> got.text], stored |-> imports.stored, isNew |-> imports.isNew]
      held == [kind |-> "serve", step |-> "ask", job |-> job.id, plan |-> [waited |-> waited]]
  IN IF reg = 0 THEN ServeReject(s, job, "TypeError")
     ELSE IF job.type = "update" /\ newest # 0 /\ (IF newest = 0 THEN FALSE ELSE old.url # job.url) THEN ServeReject(s, job, "TypeError")
     ELSE IF home = 0 THEN ServeReject(s, job, "TypeError")
     ELSE IF WebState(got.s).isHeld THEN WebAddTimer(SetWebState(s, [hostStore |-> WebState(got.s).hostStore]), NumFromInt(500), NetHeld(held)).s
     ELSE WebAddTimer(imports.s, NumFromInt(imports.ready - WebState(s).time), later).s
ServeImporting(cache) == [mode |-> N("no-cors"), initiator |-> Absent, credentials |-> N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("script"), isUnserved |-> TRUE, cache |-> cache]
ServeKept(got) == [r |-> got.r, at |-> got.at, text |-> got.text]
\* Why a response is no main script of a registration, or "".
ServeFault(s, job, got) ==
  LET mime == IF got.r = Absent THEN Absent ELSE FetchMime(got.r.list)
      allowed == IF got.r = Absent THEN Absent ELSE FetchGet(got.r.list, N("service-worker-allowed"))
      most == WebParseUrl(IF allowed = Absent THEN N("./") ELSE allowed, job.url)
      Path(url) == WebWritePath(url)
      scope == Path(WebParseUrl(job.scope, Empty).url)
  IN IF got.r = Absent THEN IF WebFieldOr(got, "isBroken", FALSE) THEN "TypeError" ELSE "SecurityError"
     ELSE IF (IF mime = Absent THEN TRUE ELSE MimeEssence(mime) \notin WebScriptTypes) THEN "SecurityError"
     ELSE IF ~most.ok THEN "TypeError"
     ELSE IF ~NavSameOrigin(most.url, job.url) \/ ~FetchStarts(scope, Path(most.url)) THEN "SecurityError"
     ELSE IF got.r.status \notin 200..299 \/ (job.workerType # N("module") /\ WebIsBroken(got.at, got.text)) THEN "TypeError" ELSE ""
\* Goes on with an update whose main script is there.
ServeUpdated(s, task) ==
  LET job == ServeJobAt(s, task.job)
      reg == task.reg
      isFirst == ServeNewest(s, reg) = 0
      checked == SetServeReg(s, reg, [checked |-> WebState(s).time])
      opened == ServeOpen(checked, job, reg, task)
      options == [mode |-> N("same-origin"), initiator |-> Absent, credentials |-> N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("serviceworker"),
                  got |-> [r |-> task.r, ready |-> WebState(s).time, isBroken |-> FALSE]]
      Load(t) ==
        LET module == ScriptFetch(t, job.url, <<>>, options, WebState(t).time)
            graph == ScriptGraph(module.s, module.entry, options.destination)
        IN IF module.entry = Absent THEN [s |-> module.s, result |-> Absent, ready |-> module.ready] ELSE graph
      loaded == WebInPage(opened, Len(opened.realms), Load)
      IsWaiting(entry) == IF entry.m = 0 THEN FALSE ELSE WebFieldOr(ModuleAt(loaded.s, entry.m), "hasTLA", FALSE)
      modules == WebPageAt(loaded.s, Len(opened.realms)).modules
      isAsync == \E key \in DOMAIN modules : IsWaiting(modules[key])
      known == IF isFirst THEN <<>> ELSE WebPageAt(s, ServeWorker(s, ServeNewest(s, reg)).page).modules
      IsKept(key) == IF key \in DOMAIN known THEN WebFieldOr(known[key], "text", Absent) = WebFieldOr(modules[key], "text", Absent) ELSE FALSE
      run == [kind |-> "serve", step |-> "run", job |-> job.id, reg |-> reg, worker |-> Len(Serving(opened).workers), isAlike |-> job.workerType = N("module") /\ ~task.isNew /\ \A key \in DOMAIN modules : IsKept(key)]
  IN IF task.fault # "" THEN ServeReject(ServeDrop(s, reg, isFirst), job, task.fault)
     ELSE IF ~task.isNew /\ job.workerType # N("module") THEN ServeFinish(ServeResolve(SetServeReg(checked, reg, [via |-> job.via]), job, reg), job)
     ELSE IF job.workerType # N("module") THEN ServeRun(opened, [code |-> [kind |-> "classic", script |-> [ScriptPlain EXCEPT !.url = WebWriteUrl(job.url)]] @@ task.code] @@ run)
     ELSE IF loaded.result = Absent \/ isAsync THEN ServeReject(ServeDrop(WorkerEnd(loaded.s, Len(opened.realms)), reg, isFirst), job, "TypeError")
     ELSE WebAddTimer(loaded.s, NumFromInt(loaded.ready - WebState(s).time), [code |-> [kind |-> "module", result |-> loaded.result]] @@ run).s
ServeDrop(s, reg, isFirst) == IF isFirst THEN SetServeReg(s, reg, [isIn |-> FALSE]) ELSE s
\* Opens the page of a new worker and adds the worker.
ServeOpen(s, job, reg, task) ==
  LET s1 == WebNewRealmOf(s, WorkerRealm("ServiceWorker"))
      id == Len(s1.realms)
      it == ServeReg(s, reg)
      at == WebFirstOf(it.key, {32}, 1)
      worker == [kind |-> "ServiceWorker", object |-> Null, owners |-> {}, port |-> 0, name |-> EmptyStr, type |-> job.workerType, isExtended |-> FALSE, partition |-> WebFrom(it.key, at),
                 served |-> Len(Serving(s).workers) + 1, cache |-> IF it.via = N("all") THEN N("default") ELSE N("no-cache")]
      s2 == SetWebPageAt(s1, id, [WebPageStart EXCEPT !.worker = worker, !.born = WebState(s).time, !.isInitial = FALSE, !.csp = CspSent(task.r.list, job.url), !.referring = NetListPolicy(task.r.list, NetPolicyStart), !.isProfiled = ProfIsAllowed(task.r.list), !.embedder = SealEmbedder(task.r.list, TRUE), !.endpoints = ReportEndpoints(task.r.list, job.url), !.isSecure = TRUE, !.origin = [job.url EXCEPT !.query = Empty]])
      doc == WebNewPageDocument(EnterRealm(s2, id), N("about:blank"))
      s3 == SetSlots(doc.s, doc.v, [url |-> WebWriteUrl(job.url), readiness |-> "complete"])
      isTight == WebPage(s3).embedder.value \in SealTight
      s4 == SealGated(SealBuffers(SetWebPage(s3, [isSealed |-> isTight, isIsolated |-> isTight])))
      new == [reg |-> reg, url |-> job.url, type |-> job.workerType, state |-> "parsed", page |-> id, at |-> task.code.at, text |-> task.code.text, stored |-> SelectSeq(task.stored, LAMBDA item : item.got # Absent), used |-> {},
              isSkipping |-> FALSE, isImporting |-> FALSE, types |-> {}, events |-> <<>>, rules |-> <<>>, skips |-> <<>>, later |-> <<>>]
  IN SetServing(SetWebState(EnterRealm(s4, s.realmId), [hasWorkers |-> TRUE]), [workers |-> Append(Serving(s).workers, new)])
\* Runs a new worker's script and installs the worker.
ServeEvaluate(s, code) ==
  LET old == WebState(s)
      begun == WebEnterScript(SetWebState(WebClockTick(s), [scriptPage |-> s.realmId, script |-> IF code.kind = "module" THEN ScriptPlain ELSE code.script]))
      module == IF code.result.error # Empty THEN LET p == StreamRejected(begun, code.result.error) IN Ok(p.s, p.v) ELSE ModuleEvaluate(begun, code.result.m)
      isRejected == Slots(module.s, Val(module)).state = "rejected"
      r == IF code.at = 0 THEN EvalScript(begun, Str(code.text)) ELSE WebRunScript(begun, code.at)
      ran == IF code.kind = "module" THEN Ok(StreamHandled(module.s, Val(module)), Undefined) ELSE [r EXCEPT !.s = IF r.c.type = "throw" THEN WebReport(WebNoteThrow(r.s, r.c), r.c.value) ELSE r.s]
      left == WebLeaveScript(ran).s
  IN [s |-> SetWebState(left, [scriptPage |-> old.scriptPage, script |-> old.script]), isThrown |-> IF code.kind = "module" THEN isRejected ELSE r.c.type = "throw"]
ServeRun(s, task) ==
  LET job == ServeJobAt(s, task.job)
      reg == task.reg
      newest == ServeNewest(s, reg)
      id == ServeWorker(s, task.worker).page
      page == WebPageAt(s, id)
      s0 == SetWebPageAt(s, id, [worker |-> [page.worker EXCEPT !.cache = IF ServeReg(s, reg).via = N("none") THEN N("no-cache") ELSE N("default")]])
      ran == WebInPage(s0, id, LAMBDA t : ServeEvaluate(t, task.code))
      listeners == WebListeners(ran.s, WebWindowAt(ran.s, id))
      s1 == SetServeWorker(SetServeReg(ran.s, reg, [via |-> job.via]), task.worker, [types |-> {listeners[i].type : i \in DOMAIN listeners}])
      s2 == ServeResolve(ServeTurn(ServePlace(s1, reg, "installing", task.worker), task.worker, "installing"), job, reg)
      Found(t, one) == IF NavSameOrigin(NavOriginAt(t, one), job.url) THEN ServeLater(t, one, [step |-> "found", reg |-> reg]) ELSE t
      s3 == WebFold(Found, s2, ServePages(s2))
      after == [kind |-> "install", job |-> job.id, reg |-> reg, worker |-> task.worker, newest |-> newest]
  IN IF task.isAlike THEN ServeFinish(ServeResolve(SetServeReg(WorkerEnd(s, id), reg, [via |-> job.via]), job, reg), job)
     ELSE IF ran.isThrown THEN ServeReject(ServeDrop(WorkerEnd(ran.s, id), reg, newest = 0), job, "TypeError")
     ELSE IF N("install") \notin ServeWorker(s3, task.worker).types THEN ServeLater(s3, id, [step |-> "over", after |-> after])
     ELSE ServeLater(s3, id, [step |-> "event", iface |-> "InstallEvent", type |-> N("install"), after |-> after])
ServeInstalled(s, after, isFailed) ==
  LET job == ServeJobAt(s, after.job)
      reg == after.reg
      at == after.worker
      failed == ServeDrop(ServePlace(ServeEnd(s, at), reg, "installing", 0), reg, after.newest = 0)
      it == ServeWorker(s, at)
      kept == SetServeWorker(s, at, [stored |-> SelectSeq(it.stored, LAMBDA item : WebWriteUrl(item.url) \in it.used)])
      cleared == IF ServeReg(s, reg).waiting = 0 THEN kept ELSE ServeEnd(kept, ServeReg(s, reg).waiting)
      s1 == ServeTurn(ServePlace(ServePlace(cleared, reg, "waiting", at), reg, "installing", 0), at, "installed")
  IN IF ServeReg(s, reg).installing # at THEN ServeFinish(s, job) ELSE IF isFailed THEN ServeFinish(failed, job)
     ELSE LET s2 == ServeFinish(s1, job) IN ServeLater(s2, s2.realmId, [step |-> "try", reg |-> reg])

\* Activate and Try Activate.
ServeIsIdle(s, at) == at = 0 \/ (IF at = 0 THEN TRUE ELSE ServeWorker(s, at).events = <<>>)
ServeTry(s, reg) ==
  LET it == ServeReg(s, reg)
      isFree == it.active = 0 \/ (ServeIsIdle(s, it.active) /\ (~ServeIsUsed(s, reg) \/ (IF it.waiting = 0 THEN FALSE ELSE ServeWorker(s, it.waiting).isSkipping)))
      isTurning == IF it.active = 0 THEN FALSE ELSE ServeWorker(s, it.active).state = "activating"
  IN IF it.waiting = 0 \/ isTurning \/ ~isFree THEN s ELSE ServeActivate(s, reg)
ServeActivate(s, reg) ==
  LET it == ServeReg(s, reg)
      at == it.waiting
      users == ServeControlled(s, reg)
      cleared == IF it.active = 0 THEN s ELSE ServeEnd(s, it.active)
      s1 == ServeTurn(ServePlace(ServePlace(cleared, reg, "active", at), reg, "waiting", 0), at, "activating")
      Ready(t, id) == IF ServeMatch(t, it.key, ServeCreation(t, id)) = reg THEN ServeLater(t, id, [step |-> "ready", reg |-> reg]) ELSE t
      s2 == WebFold(Ready, s1, ServeClients(s1, it.key))
      s3 == WebFold(LAMBDA t, id : ServeLater(SetServed(t, id, [controller |-> at]), id, [step |-> "changed"]), s2, users)
      after == [kind |-> "activate", worker |-> at]
  IN IF N("activate") \notin ServeWorker(s, at).types THEN ServeLater(s3, ServeWorker(s, at).page, [step |-> "over", after |-> after])
     ELSE ServeLater(s3, ServeWorker(s, at).page, [step |-> "event", iface |-> "ExtendableEvent", type |-> N("activate"), after |-> after])
ServeActivated(s, at) ==
  LET waiting == SelectSeq(Serving(s).asks, LAMBDA ask : ask.worker = at)
      it == ServeWorker(s, at)
      Skipped(t, promise) == EnterRealm(WebAddTimer(EnterRealm(t, it.page), NumFromInt(0), [kind |-> "resolve", promise |-> promise, value |-> Undefined]).s, s.realmId)
      turned == SetServeWorker(ServeTurn(WebFold(Skipped, s, it.skips), at, "activated"), at, [later |-> <<>>])
      s1 == WebFold(LAMBDA t, task : ServeLater(t, it.page, task), WebFold(ServeSend, turned, waiting), it.later)
  IN IF ServeWorker(s, at).state # "activating" THEN s ELSE ServeLater(s1, s1.realmId, [step |-> "try", reg |-> ServeWorker(s, at).reg])

\* Unregister, Clear Registration and Try Clear Registration.
ServeUnregister(s, job) ==
  LET reg == ServeFind(s, job.key, job.scope)
      gone == ServeResolve(SetServeReg(s, reg, [isIn |-> FALSE]), job, True)
  IN IF reg = 0 THEN ServeFinish(ServeResolve(s, job, False), job) ELSE ServeFinish(ServeTryClear(PushLeft(gone, reg), reg), job)
ServeClear(s, reg) ==
  LET Clear(t, target) == IF ServeReg(t, reg)[target] = 0 THEN t ELSE ServePlace(ServeEnd(t, ServeReg(t, reg)[target]), reg, target, 0)
  IN Clear(Clear(Clear(s, "installing"), "waiting"), "active")
ServeTryClear(s, reg) ==
  LET it == ServeReg(s, reg) IN
  IF ServeIsUsed(s, reg) \/ ~ServeIsIdle(s, it.installing) \/ ~ServeIsIdle(s, it.waiting) \/ ~ServeIsIdle(s, it.active) THEN s ELSE ServeClear(s, reg)
\* Ends the registrations of a storage key at once, whose pages lose their workers (Clear Site Data §1.2).
ServeWiped(s, key) ==
  LET regs == Serving(s).regs
      Free(t, id) == ServeLater(SetServed(t, id, [controller |-> 0]), id, [step |-> "changed"])
      Wipe(t, reg) == ServeClear(WebFold(Free, SetServeReg(PushLeft(t, reg), reg, [isIn |-> FALSE]), ServeControlled(t, reg)), reg)
  IN WebFold(Wipe, s, SelectSeq([reg \in DOMAIN regs |-> reg], LAMBDA reg : regs[reg].isIn /\ regs[reg].key = key))
ServeSettle(s, reg) ==
  LET cleared == IF ServeReg(s, reg).isIn THEN s ELSE ServeTryClear(s, reg)
      coming == ServeComing(s, reg)
      Is(task) == IF task.kind = "serve" THEN (IF task.step = "left" THEN task.reg = reg ELSE FALSE) ELSE FALSE
      isAsked == \E i \in DOMAIN WebState(s).tasks : Is(WebState(s).tasks[i].task)
  IN IF coming = <<>> THEN ServeTry(cleared, reg) ELSE IF isAsked THEN s ELSE WebAddTimer(s, NumFromInt(coming[1].at - WebState(s).time), [kind |-> "serve", step |-> "left", reg |-> reg]).s
\* A page that unloads stops being a client. A page that a navigation shows in its place counts first.
ServeLeave(s, id) ==
  LET at == WebPageAt(s, id).served.controller
      s1 == SetServed(s, id, [controller |-> 0])
  IN IF at = 0 THEN s ELSE ServeLater(s1, s1.realmId, [step |-> "left", reg |-> ServeWorker(s, at).reg])
\* Soft Update runs in parallel, at a time that the standard leaves open. A second on, a page that has loaded has made its own calls.
ServeSoft(s, reg) ==
  LET Is(task) == IF task.kind = "serve" THEN (IF task.step = "soft" THEN task.reg = reg ELSE FALSE) ELSE FALSE
      isAsked == \E i \in DOMAIN WebState(s).tasks : Is(WebState(s).tasks[i].task)
  IN IF isAsked THEN s ELSE WebAddTimer(s, NumFromInt(1000), [kind |-> "serve", step |-> "soft", reg |-> reg]).s
ServeSoftly(s, reg) ==
  LET it == ServeReg(s, reg)
      newest == ServeNewest(s, reg)
      old == ServeWorker(s, newest)
  IN IF newest = 0 THEN s
     ELSE ServeSchedule(s, [type |-> "update", key |-> it.key, scope |-> it.scope, url |-> old.url, workerType |-> old.type, via |-> it.via, page |-> 0, promise |-> Null, from |-> old.url])

\* ServiceWorkerContainer (§3.4).
Navigator_get_serviceWorker(s, this) ==
  LET id == WebHomeOf(s, this)
      made == WebSame(s, this, "serviceWorker", "ServiceWorkerContainer", [ready |-> Null, realm |-> id, listeners |-> <<>>, handlers |-> <<>>])
  IN IF ServeKeyOf(s, id) = <<>> /\ WebPageAt(s, id).worker = Absent THEN WebThrow(s, "SecurityError") ELSE [made EXCEPT !.s = SetServed(@, id, [hub |-> Val(made)])]
WorkerNavigator_get_serviceWorker(s, this) == Navigator_get_serviceWorker(s, this)
ServeIn(s, this, Run(_)) == WebInPage(s, Slots(s, this).realm, Run)
ServiceWorkerContainer_get_controller(s, this) ==
  ServeIn(s, this, LAMBDA t : LET made == ServeObject(t, IF WebPage(t).isClosed THEN 0 ELSE WebPage(t).served.controller) IN Ok(made.s, made.v))
ServiceWorkerContainer_get_ready(s, this) ==
  ServeIn(s, this, LAMBDA t :
    LET promise == StreamNewPromise(t)
        reg == ServeMatch(t, StorageKey(t), ServeCreation(t, t.realmId))
        s1 == SetSlots(promise.s, this, [ready |-> promise.v])
    IN IF Slots(t, this).ready # Null THEN Ok(t, Slots(t, this).ready)
       ELSE Ok(IF reg = 0 THEN s1 ELSE IF ServeReg(t, reg).active = 0 THEN s1 ELSE ServeLater(s1, t.realmId, [step |-> "ready", reg |-> reg]), promise.v))
\* Validate and Normalize a Service Worker URL.
ServeFit(parsed) ==
  LET path == WebLower(WebWritePath(parsed.url))
      isBad == ~parsed.ok \/ (IF parsed.ok THEN ~NetIsHttp(parsed.url) \/ FetchFind(path, N("%2f"), 1) # 0 \/ FetchFind(path, N("%5c"), 1) # 0 ELSE TRUE)
  IN IF isBad THEN Absent ELSE [parsed.url EXCEPT !.fragment = Empty]
ServiceWorkerContainer_register(s, this, a) ==
  ServeIn(s, this, LAMBDA t :
    LET text == TrustString(t, t.realmId, "TrustedScriptURL", a[1], N("ServiceWorkerContainer register"))
        base == WebBaseUrl(text.s, WebPage(t).document)
        url == ServeFit(WebParseUrl(Val(text).value, base))
        scope == IF url = Absent THEN Absent ELSE ServeFit(IF "scope" \in DOMAIN a[2] THEN WebParseUrl(a[2]["scope"].value, base) ELSE WebParseUrl(N("./"), url))
        promise == StreamNewPromise(text.s)
        job == [type |-> "register", key |-> StorageKey(t), scope |-> WebWriteUrl(scope), url |-> url, workerType |-> a[2]["type"].value, via |-> a[2]["updateViaCache"].value, page |-> t.realmId, promise |-> promise.v,
                from |-> WebParseUrl(ServeCreation(t, t.realmId), Empty).url]
    IN IF IsAbrupt(text) THEN text ELSE IF url = Absent \/ scope = Absent THEN ThrowTypeError(text.s) ELSE IF WebPage(t).isClosed THEN WebThrow(t, "InvalidStateError")
       ELSE Ok(ServeSchedule(promise.s, job), promise.v))
ServiceWorkerContainer_getRegistration(s, this, a) ==
  ServeIn(s, this, LAMBDA t :
    LET parsed == WebParseUrl(IF a[1] = Absent THEN <<>> ELSE a[1].value, WebBaseUrl(t, WebPage(t).document))
        promise == StreamNewPromise(t)
    IN IF WebPage(t).isClosed THEN WebThrow(t, "InvalidStateError") ELSE IF ~parsed.ok THEN ThrowTypeError(t) ELSE IF ~NavSameOrigin(parsed.url, WebOriginUrl(t)) THEN WebThrow(t, "SecurityError")
       ELSE Ok(ServeLater(promise.s, t.realmId, [step |-> "matched", promise |-> promise.v, reg |-> ServeMatch(t, StorageKey(t), WebWriteUrlWithout(parsed.url))]), promise.v))
ServiceWorkerContainer_getRegistrations(s, this, a) ==
  ServeIn(s, this, LAMBDA t :
    LET promise == StreamNewPromise(t)
        regs == SelectSeq([i \in DOMAIN Serving(t).regs |-> i], LAMBDA i : ServeReg(t, i).isIn /\ ServeReg(t, i).key = StorageKey(t))
    IN IF WebPage(t).isClosed THEN WebThrow(t, "InvalidStateError") ELSE Ok(ServeLater(promise.s, t.realmId, [step |-> "listed", promise |-> promise.v, regs |-> regs]), promise.v))
\* Lets the messages for a page come.
ServeOpenHub(s, id) ==
  LET served == WebPageAt(s, id).served IN
  WebFold(LAMBDA t, task : ServeLater(t, id, task), SetServed(s, id, [isOpen |-> TRUE, queue |-> <<>>]), served.queue)
ServeParsed(s) == IF WebPage(s).served.isOpen THEN s ELSE ServeOpenHub(s, s.realmId)
ServiceWorkerContainer_startMessages(s, this, a) == Ok(LET id == Slots(s, this).realm IN IF WebPageAt(s, id).served.isOpen THEN s ELSE ServeOpenHub(s, id), Undefined)
ServiceWorkerContainer_set_onmessage(s, this, v) == ServiceWorkerContainer_startMessages(WebHandlerSet(s, this, N("message"), v).s, this, <<>>)

\* ServiceWorkerRegistration (§3.2) and NavigationPreloadManager (§3.5).
ServeAskJob(s, this, type) ==
  LET reg == Slots(s, this).reg
      it == ServeReg(s, reg)
      old == ServeWorker(s, ServeNewest(s, reg))
      promise == StreamNewPromise(s)
      job == [type |-> type, key |-> it.key, scope |-> it.scope, url |-> IF type = "update" THEN old.url ELSE Absent, workerType |-> IF type = "update" THEN old.type ELSE <<>>, via |-> it.via, page |-> s.realmId, promise |-> promise.v, from |-> Absent]
  IN Ok(ServeSchedule(promise.s, job), promise.v)
ServiceWorkerRegistration_update(s, this, a) ==
  WebInPage(s, WebHomeOf(s, this), LAMBDA t :
    LET isInstalling == IF ~ServeIsServer(t, t.realmId) THEN FALSE ELSE ServeWorker(t, WebPage(t).worker.served).state \in {"parsed", "installing"} IN
    IF ServeNewest(t, Slots(t, this).reg) = 0 \/ isInstalling \/ WebPage(t).isClosed THEN WebThrow(t, "InvalidStateError") ELSE ServeAskJob(t, this, "update"))
ServiceWorkerRegistration_unregister(s, this, a) ==
  WebInPage(s, WebHomeOf(s, this), LAMBDA t : IF WebPage(t).isClosed THEN WebThrow(t, "InvalidStateError") ELSE ServeAskJob(t, this, "unregister"))
ServePreload(s, this, fields) ==
  LET promise == StreamNewPromise(s)
      reg == Slots(s, this).reg
      isActive == ServeReg(s, reg).active # 0
      e == ServeException(promise.s, "InvalidStateError")
      s1 == IF isActive THEN SetServeReg(promise.s, reg, fields) ELSE e.s
  IN Ok(WebAddTimer(s1, NumFromInt(0), [kind |-> "settle", promise |-> promise.v, isDone |-> isActive, value |-> IF isActive THEN Undefined ELSE e.v]).s, promise.v)
NavigationPreloadManager_enable(s, this, a) == ServePreload(s, this, [preload |-> TRUE])
NavigationPreloadManager_disable(s, this, a) == ServePreload(s, this, [preload |-> FALSE])
NavigationPreloadManager_setHeaderValue(s, this, a) ==
  LET value == MimeTrim(a[1].value) IN IF \E i \in DOMAIN value : value[i] \in {0, 10, 13} THEN ThrowTypeError(s) ELSE ServePreload(s, this, [header |-> value])
NavigationPreloadManager_getState(s, this, a) ==
  LET it == ServeReg(s, Slots(s, this).reg)
      made == WebRecord(s, <<<<SV("enabled"), Bool(it.preload)>>, <<SV("headerValue"), Str(it.header)>>>>)
      promise == StreamNewPromise(made.s)
  IN Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> made.v]).s, promise.v)

\* Messages to a worker and to a client.
ServeTransfer(given) == IF given = Absent THEN <<>> ELSE IF "items" \in DOMAIN given THEN given.items ELSE WebTransferOf(given)
ServiceWorker_postMessage(s, this, a) ==
  LET at == Slots(s, this).served
      it == ServeWorker(s, at)
      from == WebCallingPage(s)
      message == WebSerializeWith(s, a[1], ServeTransfer(a[2]))
      task == [step |-> "message", worker |-> at, message |-> Val(message), from |-> from, origin |-> Str(WebWriteOrigin(NavOriginAt(s, from)))]
  IN IF IsAbrupt(message) THEN message
     ELSE Ok(IF it.state = "redundant" \/ N("message") \notin it.types THEN message.s ELSE ServeLater(message.s, it.page, task), Undefined)
Client_postMessage(s, this, a) ==
  LET id == Slots(s, this).client
      message == WebSerializeWith(s, a[1], ServeTransfer(a[2]))
      served == WebPageAt(s, id).served
      task == [step |-> "told", message |-> Val(message), worker |-> WebPageAt(s, WebHomeOf(s, this)).worker.served, origin |-> Str(WebWriteOrigin(WebOriginUrl(s)))]
  IN IF IsAbrupt(message) THEN message ELSE IF WebPageAt(s, id).isClosed THEN Ok(message.s, Undefined)
     ELSE Ok(IF served.isOpen THEN ServeLater(message.s, id, task) ELSE SetServed(message.s, id, [queue |-> Append(served.queue, task)]), Undefined)
ServeTold(s, task) ==
  LET home == WebPage(s).served.hub
      source == ServeObject(s, task.worker)
  IN IF home = Null THEN s ELSE WebFireMessage(source.s, home, task.message, [origin |-> task.origin, source |-> source.v])
ServeHeard(s, task) ==
  LET source == IF ServeIsServer(s, task.from) THEN ServeObject(s, WebPageAt(s, task.from).worker.served) ELSE ServeClient(s, task.from)
      r == WebDeserializeWith(source.s, task.message)
      ports == SelectSeq(Val(r).transferred, LAMBDA v : WebIs(r.s, v, "MessagePort"))
      fields == [origin |-> task.origin, source |-> source.v]
      after == [kind |-> "message"]
  IN IF IsAbrupt(r) THEN ServeFire(r.s, "ExtendableMessageEvent", N("messageerror"), fields, after).s ELSE ServeFire(r.s, "ExtendableMessageEvent", N("message"), [data |-> Val(r).value, ports |-> ports] @@ fields, after).s

\* Client, WindowClient and Clients (§4.2 and §4.3).
ServePad(units, width) == IF Len(units) >= width THEN units ELSE ServePad(<<48>> \o units, width)
ServeName(parts) == ServePad(WebHexText(parts[1]), 8) \o <<45>> \o ServePad(WebHexText(parts[2] % 65536), 4) \o N("-4000-8000-") \o ServePad(WebHexText(parts[2] \div 65536), 12)
ServeOwnId(s, id) == LET own == WebPageAt(s, id).served.id IN IF own = <<>> THEN <<0, id>> ELSE own
ServeIdOf(s, id) == Str(ServeName(ServeOwnId(s, id)))
ServeFrame(s, id) == LET page == WebPageAt(s, id) IN IF page.container # Null THEN SV("nested") ELSE IF page.opener # Null THEN SV("auxiliary") ELSE SV("top-level")
ServeClient(s, id) ==
  LET page == WebPageAt(s, id)
      common == [client |-> id, url |-> Str(ServeCreation(s, id)), id |-> ServeIdOf(s, id)]
      type == IF page.worker = Absent THEN SV("window") ELSE IF page.worker.kind = "DedicatedWorker" THEN SV("worker") ELSE SV("sharedworker")
      made == WebAlloc(s, "WindowClient", [frameType |-> ServeFrame(s, id), type |-> type, visibilityState |-> Val(Document_get_visibilityState(s, page.document)), focused |-> Val(Document_hasFocus(s, page.document, <<>>)),
                                           origins |-> WebAncestorOrigins(s, id)] @@ common)
  IN IF page.worker # Absent THEN WebAlloc(s, "Client", [frameType |-> SV("none"), type |-> type] @@ common) ELSE made
WebSlots_Client == {"url", "frameType", "id", "type"}
WebSlots_WindowClient == {"visibilityState", "focused"}
\* The host freezes no page.
Client_get_lifecycleState(s, this) == Ok(s, SV("active"))
WindowClient_get_ancestorOrigins(s, this) ==
  LET slots == Slots(s, this)
      made == WebFrozenArray(s, slots.origins)
  IN IF "ancestorOrigins" \in DOMAIN slots THEN Ok(s, slots.ancestorOrigins) ELSE Ok(SetSlots(made.s, this, [ancestorOrigins |-> Val(made)]), Val(made))
ServeOwn(s) == ServeWorker(s, WebPage(s).worker.served)
ServeOwnKey(s) == ServeReg(s, ServeOwn(s).reg).key
ServeIsActed(s) == \E id \in Range(ServePages(s)) : WebPageAt(s, id).worker = Absent /\ UserIsActive(s, id) /\ NavSameOrigin(NavOriginAt(s, id), WebOriginUrl(s))
\* Puts off a task that waits for something until another task has run. With none left, it waits for good.
ServeWait(s, task) ==
  LET IsWaiting(one) == IF one.kind = "serve" THEN one.step \in {"sought", "moved"} ELSE FALSE
      others == SelectSeq(WebState(s).tasks, LAMBDA timer : ~IsWaiting(timer.task))
  IN IF others = <<>> THEN s ELSE WebAddTimer(s, NumFromInt(IF others[1].at > WebState(s).time THEN others[1].at - WebState(s).time ELSE 0), task).s
ServeSoon(s, task) == LET promise == StreamNewPromise(s) IN Ok(ServeLater(promise.s, s.realmId, [promise |-> promise.v] @@ task), promise.v)
WindowClient_focus(s, this, a) ==
  LET id == Slots(s, this).client
      moved == Window_focus(s, WebWindowAt(s, id), <<>>)
  IN IF ~ServeIsActed(s) THEN WebThrow(s, "InvalidAccessError") ELSE ServeSoon(IF WebPageAt(s, id).isClosed THEN s ELSE moved.s, [step |-> "focused", client |-> id])
WindowClient_navigate(s, this, a) ==
  LET id == Slots(s, this).client
      parsed == WebParseUrl(a[1].value, WebPageUrl(s))
      page == WebPageAt(s, id)
      how == [NavPlain EXCEPT !.isPushing = FALSE]
      gone == WebInPage(s, id, LAMBDA t : [s |-> NavGo(t, id, parsed.url, how)]).s
      reached == ReachUrl(s, parsed.url)
  IN IF ~parsed.ok THEN ThrowTypeError(s) ELSE IF reached.isBlocked THEN WebThrow(reached.s, "SecurityError") ELSE IF parsed.url.scheme = N("about") \/ page.served.controller # WebPage(s).worker.served \/ page.isClosed THEN ThrowTypeError(s)
     ELSE ServeSoon(gone, [step |-> "moved", window |-> WebProxy(s, id), client |-> id, isOpened |-> FALSE])
Clients_openWindow(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, WebPageUrl(s))
      reached == ReachUrl(s, parsed.url)
      home == CHOOSE id \in Range(ServePages(s)) : WebPageAt(s, id).worker = Absent
      opened == WebInPage(s, home, LAMBDA t : WebOpenPage(t, Null, Null, EmptyStr))
      id == opened.v
      gone == WebInPage(opened.s, id, LAMBDA t : [s |-> NavGo(t, id, parsed.url, [NavPlain EXCEPT !.isReplacing = TRUE])]).s
  IN IF ~parsed.ok THEN ThrowTypeError(s) ELSE IF parsed.url.scheme = N("about") THEN ThrowTypeError(s) ELSE IF reached.isBlocked THEN WebThrow(reached.s, "SecurityError") ELSE IF ~ServeIsActed(s) THEN WebThrow(s, "InvalidAccessError")
     ELSE ServeSoon(gone, [step |-> "moved", window |-> WebProxy(opened.s, id), client |-> id, isOpened |-> TRUE])
\* Waits for a window's navigation and gives its new client.
ServeMoved(s, task) ==
  LET shown == SelectSeq(ServePages(s), LAMBDA id : WebPageAt(s, id).worker = Absent /\ WebProxy(s, id) = task.window)
      id == shown[1]
      number == WebPageAt(s, id).navigation
      IsOn(timer) == timer.task.kind \in {"page", "pageGot"} /\ (IF timer.task.kind \in {"page", "pageGot"} THEN timer.task.navigation = number ELSE FALSE)
      isGoing == (\E timer \in Range(WebState(s).tasks) : IsOn(timer)) \/ (\E ask \in Range(Serving(s).asks) : ask.page = id /\ ask.isMain)
                 \/ (\E timer \in Range(WebState(s).tasks) : timer.page = id /\ timer.task.kind = "serve" /\ (IF timer.task.kind = "serve" THEN timer.task.step = "again" ELSE FALSE))
      made == ServeClient(s, id)
  IN IF shown = <<>> THEN StreamResolve(s, task.promise, Null)
     ELSE IF isGoing THEN ServeWait(s, task)
     ELSE IF ServeKeyOf(s, id) # ServeOwnKey(s) THEN StreamResolve(s, task.promise, Null) ELSE StreamResolve(made.s, task.promise, made.v)
Clients_get(s, this, a) ==
  LET found == SelectSeq(ServeClients(s, ServeOwnKey(s)), LAMBDA id : ServeIdOf(s, id) = a[1])
      isPending == \E ask \in Range(Serving(s).asks) : ask.isMain /\ Str(ServeName(ask.reserved)) = a[1]
  IN ServeSoon(s, IF isPending THEN [step |-> "sought", id |-> a[1]] ELSE [step |-> "client", client |-> IF found = <<>> THEN 0 ELSE found[1]])
Clients_matchAll(s, this, a) == ServeSoon(s, [step |-> "clients", isAll |-> a[1]["includeUncontrolled"] = True, type |-> a[1]["type"]])
ServeClientsAll(s, task) ==
  LET own == WebPage(s).worker.served
      IsKind(id) == LET worker == WebPageAt(s, id).worker IN task.type = SV("all") \/ task.type = (IF worker = Absent THEN SV("window") ELSE IF worker.kind = "DedicatedWorker" THEN SV("worker") ELSE SV("sharedworker"))
      fit == SelectSeq(ServeClients(s, ServeOwnKey(s)), LAMBDA id : IsKind(id) /\ WebPageAt(s, id).isSecure /\ (task.isAll \/ WebPageAt(s, id).served.controller = own))
      IsWindow(id) == WebPageAt(s, id).worker = Absent
      windows == SelectSeq(fit, IsWindow)
      times == Reverse(SortInts({WebPageAt(s, windows[i]).focusedAt : i \in DOMAIN windows}))
      ordered == ConcatMap(times, LAMBDA time : SelectSeq(windows, LAMBDA id : WebPageAt(s, id).focusedAt = time)) \o SelectSeq(fit, LAMBDA id : ~IsWindow(id))
      all == WebFold(LAMBDA acc, id : LET one == ServeClient(acc.s, id) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> s, v |-> <<>>], ordered)
      list == WebFrozenArray(all.s, all.v)
  IN StreamResolve(list.s, task.promise, Val(list))
Clients_claim(s, this, a) ==
  LET at == WebPage(s).worker.served
      reg == ServeOwn(s).reg
      key == ServeOwnKey(s)
      Take(t, id) ==
        LET page == WebPageAt(t, id) IN
        IF ~page.isSecure \/ page.served.controller = at THEN t ELSE IF ServeMatch(t, key, ServeCreation(t, id)) # reg THEN t
        ELSE ServeLater(SetServed(ServeLeave(t, id), id, [controller |-> at]), id, [step |-> "changed"])
      promise == StreamNewPromise(s)
      s1 == WebFold(Take, promise.s, ServeClients(s, key))
  IN IF ServeReg(s, reg).active # at THEN WebThrow(s, "InvalidStateError") ELSE Ok(WebAddTimer(s1, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> Undefined]).s, promise.v)

\* ServiceWorkerGlobalScope (§4.1).
ServiceWorkerGlobalScope_get_clients(s, this) == WebSame(s, Intrinsic(s, "GlobalObject"), "clients", "Clients", <<>>)
ServiceWorkerGlobalScope_get_registration(s, this) == LET made == ServeRegObject(s, ServeOwn(s).reg) IN Ok(made.s, made.v)
ServiceWorkerGlobalScope_get_serviceWorker(s, this) == LET made == ServeObject(s, WebPage(s).worker.served) IN Ok(made.s, made.v)
ServiceWorkerGlobalScope_skipWaiting(s, this, a) ==
  LET promise == StreamNewPromise(SetServeWorker(s, WebPage(s).worker.served, [isSkipping |-> TRUE]))
  IN Ok(ServeLater(promise.s, s.realmId, [step |-> "skip", promise |-> promise.v]), promise.v)
\* Try Activate for skipWaiting, whose promise waits for the activation if there is one.
ServeSkip(s, promise) ==
  LET at == WebPage(s).worker.served
      it == ServeWorker(s, at)
      tried == ServeTry(s, it.reg)
      isStarted == it.state = "installed" /\ ServeWorker(tried, at).state = "activating"
  IN IF isStarted THEN SetServeWorker(tried, at, [skips |-> Append(it.skips, promise)]) ELSE StreamResolve(tried, promise, Undefined)
\* importScripts (§6.3.2), which takes what the worker has stored, and once it's installed nothing else.
ServeScript(s, url) ==
  LET at == WebPage(s).worker.served
      it == ServeWorker(s, at)
      address == WebWriteUrl(url)
      found == SelectSeq(it.stored, LAMBDA item : WebWriteUrl(item.url) = address)
      got == WorkerGet(s, url, [initiator |-> N("importScripts")] @@ ServeImporting(IF ServeReg(s, it.reg).via = N("none") \/ ServeIsStale(s, it.reg) THEN N("no-cache") ELSE N("default")))
      isGood == WorkerIsScript(got.r, FALSE)
      none == [s |-> s, r |-> Absent, ready |-> WebState(s).time, at |-> 0, text |-> <<>>]
      s1 == SetServeReg(got.s, it.reg, [checked |-> WebState(s).time])
      kept == SetServeWorker(s1, at, [stored |-> Append(it.stored, [url |-> url, got |-> ServeKept(got)]), used |-> it.used \cup {address}, isImporting |-> TRUE])
  IN IF found # <<>> THEN [s |-> SetServeWorker(s, at, [used |-> it.used \cup {address}, isImporting |-> TRUE]), ready |-> WebState(s).time] @@ found[1].got
     ELSE IF it.state \notin {"parsed", "installing"} THEN none ELSE [got EXCEPT !.s = IF isGood THEN kept ELSE s1, !.r = IF isGood THEN @ ELSE Absent]

\* ExtendableEvent (§4.4), whose slot pending counts the promises that keep it active, and whose slot after says what waits for its end.
ServeFire(s, iface, type, fields, after) ==
  LET event == WebCreateEvent(s, iface, type, fields)
      s1 == SetSlots(event.s, event.v, [pending |-> 0, isLost |-> FALSE, after |-> after, isEntered |-> FALSE])
      fired == WebDispatch(s1, event.v, Intrinsic(s, "GlobalObject"), FALSE)
      at == WebPage(s).worker.served
      it == ServeWorker(fired.s, at)
      isActive == Slots(fired.s, event.v).pending > 0
      kept == SetServeWorker(fired.s, at, [events |-> Append(it.events, event.v)])
  IN [s |-> IF isActive THEN kept ELSE ServeOver(fired.s, event.v), v |-> event.v, isCanceled |-> Val(fired) = False]
\* What follows an event that isn't active any more.
ServeOver(s, event) ==
  ServeAfter(s, Slots(s, event).after, Slots(s, event).isLost)
ServeAfter(s, after, isLost) == CASE after.kind = "install" -> ServeInstalled(s, after, isLost) [] after.kind = "activate" -> ServeActivated(s, after.worker)
                                  [] after.kind = "push" -> PushFired(s, after, isLost) [] after.kind = "sync" -> SyncFired(s, after, isLost) [] after.kind = "haul" -> HaulOver(s, after.haul) [] OTHER -> s
ServeExtend(s, event, promise) ==
  LET slots == Slots(s, event)
      s1 == SetSlots(s, event, [pending |-> slots.pending + 1])
  IN IF ~slots.isTrusted THEN WebThrow(s, "InvalidStateError") ELSE IF ~slots.isDispatched /\ slots.pending = 0 THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(StreamUpon(s1, promise, "serveKept", "serveLost", event), Undefined)
ExtendableEvent_waitUntil(s, this, a) == ServeExtend(s, this, a[1])
ServeDown(s, event) ==
  LET left == Slots(s, event).pending - 1
      s1 == SetSlots(s, event, [pending |-> left])
      at == WebPage(s).worker.served
      it == ServeWorker(s, at)
      ended == SetServeWorker(s1, at, [events |-> SelectSeq(it.events, LAMBDA one : one # event)])
  IN IF left > 0 \/ Slots(s, event).isDispatched \/ WebPage(s).isClosed THEN s1 ELSE ServeSettle(ServeOver(ended, event), it.reg)
ExtendableMessageEvent_get_source(s, this) == WebEventGet(s, this, "source", Null)
ExtendableMessageEvent_get_ports(s, this) == MessageEvent_get_ports(s, this)
FetchEvent_get_handled(s, this) ==
  LET made == StreamNewPromise(s)
      slots == Slots(s, this)
  IN IF "handled" \in DOMAIN slots.init THEN Ok(s, slots.init["handled"]) ELSE Ok(SetSlots(made.s, this, [init |-> ("handled" :> made.v) @@ slots.init]), made.v)
FetchEvent_get_preloadResponse(s, this) ==
  LET made == StreamNewPromise(s)
      slots == Slots(s, this)
  IN IF "preloadResponse" \in DOMAIN slots.init THEN Ok(s, slots.init["preloadResponse"]) ELSE Ok(SetSlots(made.s, this, [init |-> ("preloadResponse" :> made.v) @@ slots.init]), made.v)
FetchEvent_respondWith(s, this, a) ==
  LET slots == Slots(s, this)
      extended == ServeExtend(s, this, a[1])
      s1 == SetSlots(extended.s, this, [isStopped |-> TRUE, isStoppedNow |-> TRUE, isEntered |-> TRUE])
  IN IF ~slots.isDispatched THEN WebThrow(s, "InvalidStateError") ELSE IF WebSlotOr(s, this, "isEntered", FALSE) THEN WebThrow(s, "InvalidStateError")
     ELSE IF IsAbrupt(extended) THEN extended ELSE Ok(StreamUpon(s1, a[1], "serveGiven", "serveRefused", slots.after.ask), Undefined)

\* Handle Fetch for a request of the current page: gives r Absent for the network, a response, or a state that holds the task.
\* A worker's imports have its destination too, but no client that waits for them, so they go to the worker that controls it.
ServeMain == {N("document"), N("iframe"), N("frame"), N("worker"), N("sharedworker")}
\* The storage key of the document that a navigation of the current page to a URL makes.
ServeKeyFor(s, url, flags) ==
  LET there == SetWebPage(s, [origin |-> url])
  IN IF "origin" \in flags THEN <<>> ELSE StorageKey(there)
ServeNet(s, q) ==
  LET page == WebPage(s)
      url == NetUrl(q)
      isNavigation == q.mode = N("navigate")
      isMain == q.destination \in ServeMain /\ (isNavigation \/ q.mode = N("same-origin"))
      parent == IF page.container = Null THEN 0 ELSE WebPageOfNode(s, page.container)
      isSecure == NetIsSafeOrigin(url) /\ (IF parent = 0 THEN TRUE ELSE WebIsSecure(EnterRealm(s, parent)))
      key == IF isNavigation THEN ServeKeyFor(s, url, q.flags) ELSE StorageKey(s)
      matched == IF key = <<>> \/ ~isSecure THEN 0 ELSE ServeMatch(s, key, WebWriteUrlWithout(url))
      reg == IF isMain THEN matched ELSE IF page.served.controller = 0 THEN 0 ELSE ServeWorker(s, page.served.controller).reg
      at == IF reg = 0 THEN 0 ELSE ServeReg(s, reg).active
      hops == Cardinality({i \in 1..(Len(q.urls) - 1) : ~NavSameOrigin(q.urls[i], q.urls[i + 1])})
      \* A redirect within the origin keeps the client, and with it the worker that the last URL matched.
      was == Serving(s).reserved
      s1 == IF isMain THEN SetServing(s, [reserved |-> <<IF at # 0 THEN reg ELSE IF Len(q.urls) > 1 /\ was[2] = hops THEN was[1] ELSE 0, hops>>]) ELSE s
      soft == IF isMain \/ ServeIsStale(s, reg) THEN ServeSoft(s1, reg) ELSE s1
      it == ServeWorker(s, at)
      source == ServeRoute(s, it.rules, q)
      turn == Serving(s).at + 1
      answers == Serving(s).answers
      ask == [reg |-> reg, worker |-> at, q |-> q, isMain |-> isMain, reserved |-> IF ~isNavigation THEN page.served.id ELSE IF hops = 0 /\ NavIsKept(s, url) THEN ServeOwnId(s, s.realmId) ELSE <<q.reserved[1], hops>>, isRace |-> source = SV("race-network-and-fetch-handler") /\ q.method = N("GET")]
      found == ServeLookUp(s, <<key, 0>>, source, q)
      \* A document, a script or a style sheet is made of a response without a body as of an empty one.
      Whole(r) == IF r = Absent THEN Absent ELSE IF r.kind = "none" THEN Absent ELSE IF r.kind = "error" THEN r ELSE IF q.destination # <<>> /\ r.bytes = Absent THEN [r EXCEPT !.bytes = <<>>] ELSE r
      now == ServeNow(s1, ask)
      \* The service worker timing info, whose times are of the agent's clock (Service Workers §2.4).
      clock == IF turn <= Len(answers) THEN answers[turn].startAt ELSE WebClockNumber(s)
      isRouted == it.rules # <<>>
      isRoute == source = SV("fetch-event") \/ source = SV("race-network-and-fetch-handler")
      chosen == IF source = Absent THEN <<>> ELSE IF "type" \in DOMAIN source THEN source.value ELSE N("cache")
      Told(r) == [r EXCEPT !.r = IF @ = Absent THEN @ ELSE [asked |-> url] @@ @, !.s = SetServing(@, [info |-> [since |-> Serving(s).since, start |-> IF turn <= Len(answers) /\ r.r # Absent THEN clock ELSE Absent, router |-> IF isRouted THEN clock ELSE Absent,
                                                           lookup |-> IF source = Absent \/ source = SV("network") \/ isRoute THEN Absent ELSE clock, matched |-> chosen,
                                                           final |-> IF source = Absent THEN <<>> ELSE IF r.r = Absent THEN N("network") ELSE IF isRoute THEN WebFieldOr(r.r, "route", N("fetch-event")) ELSE N("cache")]])]
  IN CASE ServeIsServer(s, s.realmId) \/ q.destination \in {N("embed"), N("object")} -> [s |-> s, r |-> Absent]
       [] at = 0 -> [s |-> s1, r |-> Absent]
       [] source = SV("network") -> Told([s |-> soft, r |-> Absent])
       [] source # Absent /\ source \notin {SV("fetch-event"), SV("race-network-and-fetch-handler")} -> Told([s |-> soft, r |-> Whole(found)])
       [] N("fetch") \notin it.types -> Told([s |-> soft, r |-> Absent])
       [] turn <= Len(answers) -> Told([s |-> SetServing(s1, [at |-> turn]), r |-> Whole(answers[turn])])
       [] ~WebFieldOr(q, "mayHold", FALSE) -> [now EXCEPT !.r = Whole(@)]
       [] OTHER -> [s |-> SetWebState(SetServing(s1, [asking |-> ask]), [isHeld |-> TRUE]), r |-> [kind |-> "error"]]
\* Holds a task until a worker answers, or as a server that keeps its answer back does.
ServeAgain(s, answers, task, delay, reg, since) == WebAddTimer(s, NumFromInt(delay), [kind |-> "serve", step |-> "again", since |-> since, answers |-> answers, task |-> task, reg |-> reg]).s
ServeHold(s, after, task) ==
  LET asking == Serving(after).asking
      answers == Serving(after).answers
      id == WebNextId(s)
      ask == [id |-> id.v, page |-> s.realmId, answers |-> answers, task |-> task, startAt |-> WebClockNumber(s), since |-> IF Serving(after).since = Absent THEN WebClockNumber(s) ELSE Serving(after).since] @@ asking
  IN IF asking # Absent THEN ServeSend(SetServing(id.s, [asks |-> Append(Serving(s).asks, ask)]), ask)
     ELSE IF answers = <<>> THEN WebAddTimer(s, NumFromInt(500), NetHeld(task)).s ELSE ServeAgain(s, answers, NetHeld(task), 500, 0, Serving(after).since)
ServeSend(s, ask) == IF ServeWorker(s, ask.worker).state = "activating" THEN s ELSE ServeLater(s, ServeWorker(s, ask.worker).page, [step |-> "fetch", ask |-> ask.id])
ServeResume(s, task) ==
  LET ran == WebRunTask(SetServing(s, [answers |-> task.answers, at |-> 0, asking |-> Absent, since |-> task.since]), [order |-> 0, task |-> task.task])
  IN IF WebPage(s).isClosed /\ task.task.kind # "beacon" THEN s ELSE SetServing(ran, [answers |-> <<>>, at |-> 0, asking |-> Absent, since |-> Absent])
\* Answers a request at once for a caller that can't wait: runs the worker's tasks alone, whose time the request then takes.
ServeNow(s, ask) ==
  LET id == WebNextId(s)
      whole == [id |-> id.v, page |-> s.realmId, answers |-> <<>>, task |-> Absent, startAt |-> WebClockNumber(s), since |-> WebClockNumber(s)] @@ ask
      old == WebState(s)
      s1 == SetWebState([SetServing(id.s, [asks |-> Append(Serving(s).asks, whole)]) EXCEPT !.jobs = <<>>, !.callers = Null], [depth |-> 0, entered |-> <<>>, isCheckpoint |-> FALSE])
      ran == ServeDrain(ServeSend(s1, whole), id.v, ServeWorker(s, ask.worker).page)
      answer == Serving(ran).given[id.v]
      took == WebState(ran).time - old.time
      s2 == SetWebState([SetServing(ran, [given |-> <<>>]) EXCEPT !.jobs = s.jobs, !.callers = s.callers],
                        [depth |-> old.depth, entered |-> old.entered, isCheckpoint |-> old.isCheckpoint, time |-> old.time, netDelay |-> old.netDelay + took, scriptPage |-> old.scriptPage, script |-> old.script, nesting |-> old.nesting])
  IN [s |-> s2, r |-> IF answer.kind = "none" THEN Absent ELSE answer]
ServeDrain(s, id, page) ==
  LET tasks == WebState(s).tasks
      IsTurn(timer) == timer.page = page \/ timer.task.kind = "serve"
      own == SelectSeq(tasks, IsTurn)
      timer == own[1]
      s1 == SetWebState(s, [tasks |-> SelectSeq(tasks, LAMBDA one : one.order # timer.order)] @@ (IF timer.at > WebState(s).time THEN [time |-> timer.at] ELSE <<>>))
      ran == IF WebPageAt(s1, timer.page).isClosed /\ timer.task.kind # "serve" THEN s1 ELSE EnterRealm(WebCheckpoint(WebRunTask(EnterRealm(s1, timer.page), timer)), s.realmId)
  IN IF id \in DOMAIN Serving(s).given THEN s ELSE IF own = <<>> THEN WebStopWhere("a synchronous fetch that a service worker doesn't answer") ELSE ServeDrain(ran, id, page)
ServeAnswer(s, id, answer) ==
  LET found == SelectSeq(Serving(s).asks, LAMBDA ask : ask.id = id)
      ask == found[1]
      e == ServeException(s, "NetworkError")
      s1 == IF "handled" \notin DOMAIN ask THEN s ELSE IF answer.kind = "error" THEN StreamHandled(StreamReject(e.s, ask.handled, e.v), ask.handled) ELSE StreamResolve(s, ask.handled, Undefined)
      s2 == SetServing(s1, [asks |-> SelectSeq(Serving(s1).asks, LAMBDA one : one.id # id)])
      s3 == IF ask.isMain \/ ServeIsStale(s2, ask.reg) THEN ServeSoft(s2, ask.reg) ELSE s2
      duct == WebFieldOr(ask.q, "duct", Absent)
      s4 == IF duct = Absent THEN s3 ELSE DuctTell(s3, duct, "from", [step |-> IF answer.kind = "drain" THEN "drain" ELSE "answered"])
      resumed == IF answer.kind = "drain" THEN s4 ELSE EnterRealm(ServeAgain(EnterRealm(s4, ask.page), Append(ask.answers, [startAt |-> ask.startAt] @@ answer), ask.task, 0, IF ask.isMain THEN ask.reg ELSE 0, ask.since), s.realmId)
  IN IF found = <<>> THEN s ELSE IF ask.task = Absent THEN SetServing(s3, [given |-> (id :> answer)]) ELSE IF ask.isMain THEN ServeLater(resumed, s.realmId, [step |-> "left", reg |-> ask.reg]) ELSE resumed
\* The Request of a fetch event, as [s, v].
ServeRequest(s, q) ==
  LET signal == AbortSignal_any(s, Undefined, <<<<>>>>)
      list == IF FetchHas(q.list, N("accept")) THEN q.list ELSE Append(q.list, <<N("accept"), N("*/*")>>)
      headers == FetchNewHeaders(signal.s, list, "immutable")
      body == IF "duct" \in DOMAIN q THEN DuctBody(headers.s, q.duct) ELSE ReadableOfBytes(headers.s, q.body)
      isNavigation == q.mode = N("navigate")
  IN WebAlloc(IF q.body = Absent THEN headers.s ELSE body.s, "Request",
              [url |-> NetUrl(q), method |-> q.method, referrer |-> q.referrer, referrerPolicy |-> Str(q.policy), mode |-> Str(q.mode), credentials |-> Str(q.credentials), cache |-> Str(q.cache),
               redirect |-> IF isNavigation THEN SV("manual") ELSE Str(q.redirect), integrity |-> Str(q.integrity), keepalive |-> q.keepalive, destination |-> Str(q.destination), headers |-> headers.v, signal |-> Val(signal),
               past |-> IF isNavigation THEN [origin |-> q.origin, urls |-> SubSeq(q.urls, 1, Len(q.urls) - 1), isTainted |-> q.isTainted, destination |-> q.destination] ELSE Absent,
               isReload |-> WebFieldOr(q, "isReload", FALSE), isTraversal |-> WebFieldOr(q, "isTraversal", FALSE), body |-> IF q.body = Absent THEN Null ELSE [stream |-> body.v, source |-> IF q.hasSource THEN q.body ELSE Absent]])
\* Create Fetch Event and Dispatch, in the worker's page.
ServeAsked(s, id) ==
  LET found == SelectSeq(Serving(s).asks, LAMBDA ask : ask.id = id)
      ask == found[1]
      q == ask.q
      reg == ServeReg(s, ask.reg)
      isNavigation == q.mode = N("navigate")
      isPreload == isNavigation /\ q.method = N("GET") /\ reg.preload
      request == ServeRequest(s, q)
      handled == StreamNewPromise(request.s)
      preload == StreamNewPromise(handled.s)
      s1 == IF isPreload THEN ServeLater(preload.s, ask.page, [step |-> "early", ask |-> id, plan |-> <<>>, kept |-> [preload |-> preload.v] @@ ask]) ELSE preload.s
      s2 == IF isPreload THEN StreamHandled(s1, preload.v) ELSE StreamResolve(s1, preload.v, Undefined)
      s3 == SetServing(s2, [asks |-> [i \in DOMAIN Serving(s2).asks |-> IF Serving(s2).asks[i].id = id THEN [handled |-> handled.v, preload |-> preload.v, signal |-> Slots(request.s, request.v).signal, early |-> Absent, isOver |-> FALSE] @@ ask ELSE Serving(s2).asks[i]] \o <<>>])
      \* The network runs beside the worker, however long the worker takes.
      raced == IF ask.isRace THEN WebInPage(s3, ask.page, LAMBDA t : [s |-> ServeEarly(t, [kind |-> "serve", step |-> "early", ask |-> id, plan |-> <<>>])]).s ELSE s3
      client == IF isNavigation THEN WebFieldOr(q, "client", 0) ELSE ask.page
      isKnown == client # 0 /\ (IF client = 0 THEN FALSE ELSE ~WebPageAt(s, client).isClosed)
      fields == [cancelable |-> True, request |-> request.v, preloadResponse |-> preload.v, handled |-> handled.v, clientId |-> IF isKnown /\ ~(isNavigation /\ client = ask.page) THEN ServeIdOf(s, client) ELSE EmptyStr,
                 resultingClientId |-> IF ask.isMain THEN Str(ServeName(ask.reserved)) ELSE EmptyStr, replacesClientId |-> IF isNavigation /\ ~WebPageAt(s, ask.page).isInitial THEN ServeIdOf(s, ask.page) ELSE EmptyStr]
      fired == ServeFire(raced, "FetchEvent", N("fetch"), fields, [kind |-> "fetch", ask |-> id])
      left == SelectSeq(Serving(fired.s).asks, LAMBDA one : one.id = id)
      canceled == ReadableCancel(fired.s, FetchBody(fired.s, request.v).stream, Undefined)
      \* A request whose body is a stream goes on to the network with the octets that its page still has.
      Fall == IF FetchIsUnusable(fired.s, request.v) THEN ServeAnswer(fired.s, id, [kind |-> "error"]) ELSE ServeAnswer(StreamHandled(canceled.s, canceled.v), id, [kind |-> "drain"])
  IN IF found = <<>> THEN s ELSE IF Slots(fired.s, fired.v).isEntered \/ left = <<>> THEN fired.s
     ELSE IF fired.isCanceled THEN ServeAnswer(fired.s, id, [kind |-> "error"])
     ELSE IF "duct" \in DOMAIN q THEN Fall
     ELSE IF ~ask.isRace THEN ServeAnswer(fired.s, id, [kind |-> "none"])
     ELSE IF left[1].early # Absent THEN ServeAnswer(fired.s, id, left[1].early)
     ELSE ServeMark(fired.s, id, [isOver |-> TRUE])
ServeMark(s, id, fields) == SetServing(s, [asks |-> [i \in DOMAIN Serving(s).asks |-> IF Serving(s).asks[i].id = id THEN fields @@ Serving(s).asks[i] ELSE Serving(s).asks[i]] \o <<>>])
\* Asks the network before the worker answers, for a navigation preload or a race.
ServeEarly(s, task) ==
  LET found == SelectSeq(Serving(s).asks, LAMBDA ask : ask.id = task.ask)
      \* A preload goes on after the worker has answered.
      isKept == "kept" \in DOMAIN task
      ask == IF isKept THEN task.kept ELSE found[1]
      list == IF ask.isRace THEN ask.q.list ELSE Append(ask.q.list, <<N("Service-Worker-Navigation-Preload"), ServeReg(s, ask.reg).header>>)
      q == [urls |-> <<NetUrl(ask.q)>>, isUnserved |-> TRUE, past |-> [urls |-> SubSeq(ask.q.urls, 1, Len(ask.q.urls) - 1), destination |-> ask.q.destination], list |-> list, mayHold |-> TRUE, waited |-> WebFieldOr(task.plan, "waited", 0), redirect |-> IF ask.q.mode = N("navigate") /\ ~ask.isRace THEN N("manual") ELSE ask.q.redirect] @@ ask.q
      got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), q)
  IN IF found = <<>> /\ ~isKept THEN s ELSE IF WebState(got.s).isHeld THEN WebAddTimer(SetWebState(s, [hostStore |-> WebState(got.s).hostStore]), NumFromInt(500), NetHeld(task)).s
     ELSE EnterRealm(WebAddTimer(EnterRealm(got.s, ServeWorker(s, ask.worker).page), NumFromInt(WebState(got.s).netDelay), [kind |-> "serve", step |-> "earlier", ask |-> task.ask, url |-> NetUrl(ask.q), since |-> ask.startAt, r |-> got.r, preload |-> ask.preload, isRace |-> ask.isRace]).s, s.realmId)
ServeEarlier(s0, task) ==
  LET s == IF task.isRace THEN s0 ELSE PerfFetch(s0, [r |-> task.r, url |-> task.url, start |-> PerfClocked(s0, task.since), initiator |-> N("navigation")])
      response == FetchResponse(s, task.r)
      e == ServeException(s, "TypeError")
      found == SelectSeq(Serving(s).asks, LAMBDA ask : ask.id = task.ask)
      answer == IF task.r.kind = "error" THEN [kind |-> "error"] ELSE [route |-> N("network")] @@ ServeWhole(task.r)
      isGood == task.r.kind # "error" /\ (IF task.r.kind = "error" THEN FALSE ELSE task.r.status \in 200..299)
  IN IF ~task.isRace THEN IF task.r.kind = "error" THEN StreamReject(e.s, task.preload, e.v) ELSE StreamResolve(response.s, task.preload, Val(response))
     ELSE IF found = <<>> THEN s ELSE IF isGood \/ found[1].isOver THEN ServeAnswer(s, task.ask, answer) ELSE ServeMark(s, task.ask, [early |-> answer])
\* A response of the network as one that a worker gives.
ServeWhole(r) == [r EXCEPT !.status = r.inner.status, !.list = r.inner.list, !.bytes = r.inner.bytes, !.urls = r.inner.urls] @@ [isFiltered |-> FALSE]
\* What a Response stands for, with the octets of its body.
ServeTaken(s, response, bytes, rest) ==
  LET slots == Slots(s, response)
      kinds == [name \in {"default", "basic", "cors", "opaque", "opaqueredirect"} |-> name]
      kind == CASE slots.kind = SV("basic") -> "basic" [] slots.kind = SV("cors") -> "cors" [] slots.kind = SV("opaque") -> "opaque" [] slots.kind = SV("opaqueredirect") -> "opaqueredirect" [] OTHER -> "default"
      inner == WebFieldOr(slots, "inner", Absent)
      isShut == kind \in {"opaque", "opaqueredirect"} /\ inner # Absent
      urls == IF slots.url = Null THEN <<>> ELSE IF slots.isRedirected THEN <<slots.url, slots.url>> ELSE <<slots.url>>
      common == [kind |-> kind, rest |-> rest, isUntimed |-> FALSE, isFiltered |-> kind # "default", isServed |-> TRUE]
  IN IF isShut THEN [isCredentialed |-> WebFieldOr(inner, "isCredentialed", TRUE), isRanged |-> WebFieldOr(inner, "isRanged", FALSE)] @@ common @@ [status |-> inner.status, text |-> inner.text, list |-> inner.list, bytes |-> inner.bytes, urls |-> inner.urls]
     ELSE common @@ [status |-> slots.status, text |-> slots.statusText.value, list |-> FetchList(s, slots.headers), bytes |-> bytes, urls |-> urls]
ServeGiven(s, id, v) ==
  LET Beat(timer) == IF timer.task.kind = "serve" /\ timer.at < WebState(s).time THEN timer.task.step = "earlier" /\ (IF timer.task.step = "earlier" THEN timer.task.ask = id /\ timer.task.isRace ELSE FALSE) ELSE FALSE
      beaten == SelectSeq(WebState(s).tasks, Beat)
      told == ServeEarlier(SetWebState(s, [tasks |-> SelectSeq(WebState(s).tasks, LAMBDA timer : ~Beat(timer))]), beaten[1].task)
  IN IF beaten = <<>> THEN ServeHanded(s, id, v) ELSE IF \E one \in Range(Serving(told).asks) : one.id = id THEN ServeHanded(told, id, v) ELSE told
ServeHanded(s, id, v) ==
  LET isResponse == IF IsObject(v) THEN WebIs(s, v, "Response") ELSE FALSE
      body == FetchBody(s, v)
      reader == ReaderAcquire(s, body.stream, "ReadableStreamDefaultReader")
      all == StreamReadAll(reader.s, Val(reader), FALSE)
      Fail == ServeAnswer(s, id, [kind |-> "error"])
      ask == SelectSeq(Serving(s).asks, LAMBDA one : one.id = id)
      controller == Slots(s, Slots(s, body.stream).controller)
      \* Only a script's fetch gets a body before its end.
      isPassed == CASE body.source # Absent \/ ask = <<>> -> FALSE [] Slots(s, body.stream).state # "readable" -> FALSE [] controller.isCloseRequested \/ controller.pull.kind = "bytes" \/ ask[1].task = Absent -> FALSE
                    [] OTHER -> ask[1].task.kind = "fetched" /\ ask[1].q.integrity = <<>>
      duct == DuctOpen(s, body.stream, ask[1].page, Null)
  IN IF ~isResponse THEN Fail ELSE IF Slots(s, v).kind = SV("error") \/ FetchIsUnusable(s, v) THEN Fail
     ELSE IF body = Null THEN ServeAnswer(s, id, ServeTaken(s, v, Absent, Absent))
     ELSE IF isPassed THEN ServeAnswer(duct.s, id, ServeTaken(duct.s, v, <<>>, [parts |-> <<>>, end |-> [at |-> 0, kind |-> "never"], gone |-> <<>>, duct |-> duct.v]))
     ELSE StreamUpon(all.s, all.v, "serveBody", "serveBroken", [ask |-> id, response |-> v])
ServeStep(s, m, data, args) ==
  LET v == args[1] IN
  Ok(CASE m = "serveKept" -> StreamMicrotask(s, "serveDown", data, Undefined)
       [] m = "serveLost" -> StreamMicrotask(SetSlots(s, data, [isLost |-> TRUE]), "serveDown", data, Undefined)
       [] m = "serveDown" -> ServeDown(s, data)
       [] m = "serveGiven" -> ServeGiven(s, data, v)
       [] m = "serveRefused" -> ServeAnswer(s, data, [kind |-> "error"])
       [] m = "serveBody" -> ServeAnswer(s, data.ask, ServeTaken(s, data.response, v.item, Absent))
       [] m = "serveBroken" -> ServeAnswer(s, data.ask, ServeTaken(s, data.response, <<>>, [parts |-> <<>>, end |-> [at |-> 0, kind |-> "error"], gone |-> <<>>]))
       [] m \in {"haulRead", "haulUnread"} -> HaulStep(s, m, data, v)
       [] m = "serveRouted" -> StreamResolve(s, data, Undefined), Undefined)
ServeAborted(s, cell, reason) ==
  LET found == SelectSeq(Serving(s).asks, LAMBDA ask : IF ask.task = Absent THEN FALSE ELSE IF ask.task.kind = "fetched" THEN ask.task.cell = cell ELSE FALSE)
      message == WebSerializeWith(s, reason, <<>>)
      Tell(t, ask) == ServeLater(t, ServeWorker(s, ask.worker).page, [step |-> "aborted", ask |-> ask.id, reason |-> IF IsAbrupt(message) THEN Absent ELSE Val(message)])
  IN IF found = <<>> THEN s ELSE WebFold(Tell, message.s, found)
ServeAbort(s, task) ==
  LET found == SelectSeq(Serving(s).asks, LAMBDA ask : ask.id = task.ask)
      e == ServeException(s, "AbortError")
      r == WebDeserializeWith(s, task.reason)
      isGiven == task.reason # Absent /\ (IF task.reason = Absent THEN FALSE ELSE ~IsAbrupt(r))
  IN IF found = <<>> THEN s ELSE IF "signal" \notin DOMAIN found[1] THEN s ELSE IF isGiven THEN WebSignalAbort(r.s, found[1].signal, Val(r).value) ELSE WebSignalAbort(e.s, found[1].signal, e.v)

\* The static router (§4.5.1). A rule is [condition, source], the source a string or [cacheName].
ServeNarrow == {"urlPattern", "requestMethod", "requestMode", "requestDestination", "runningStatus"}
ServePattern(s, given) ==
  IF "type" \notin DOMAIN given THEN PatternCreate(s, given @@ ("baseURL" :> Str(WebWriteUrl(WebPageUrl(s)))), Empty, FALSE)
  ELSE IF IsObject(given) THEN [ok |-> TRUE, v |-> Slots(s, given).components, s |-> s] ELSE PatternCreate(s, given, WebWriteUrl(WebPageUrl(s)), FALSE)
\* Verify Router Condition, which gives the condition with its patterns made, as [s, ok, v].
ServeVerify(s, condition) ==
  LET keys == DOMAIN condition
      pattern == ServePattern(s, condition["urlPattern"])
      method == condition["requestMethod"].value
      Each(acc, one) == LET r == ServeVerify(acc.s, one) IN IF ~acc.ok THEN acc ELSE [s |-> r.s, ok |-> r.ok, v |-> Append(acc.v, r.v)]
      all == WebFold(Each, [s |-> s, ok |-> TRUE, v |-> <<>>], condition["or"])
      none == ServeVerify(s, condition["not"])
      isAlone == Cardinality(keys) = 1
      hasPattern == "urlPattern" \in keys
      isBad == IF hasPattern THEN IF pattern.ok THEN \E name \in DOMAIN pattern.v : pattern.v[name].hasGroups ELSE TRUE ELSE FALSE
      isBadMethod == IF "requestMethod" \in keys THEN ~MimeIsToken(method) \/ WebLower(method) \in FetchForbiddenMethods ELSE FALSE
  IN CASE keys = {} -> [s |-> s, ok |-> FALSE, v |-> Absent]
       [] "or" \in keys -> [s |-> all.s, ok |-> isAlone /\ all.ok, v |-> [any |-> all.v]]
       [] "not" \in keys -> [s |-> none.s, ok |-> isAlone /\ none.ok, v |-> [none |-> none.v]]
       [] isBad \/ isBadMethod -> [s |-> s, ok |-> FALSE, v |-> Absent]
       [] OTHER -> [s |-> IF hasPattern THEN pattern.s ELSE s, ok |-> TRUE, v |-> [key \in keys |-> IF key = "urlPattern" THEN pattern.v ELSE condition[key].value]]
\* Counts the conditions of a rule, as [count, isOver].
ServeCount(condition, acc, depth) ==
  LET next == [acc EXCEPT !.count = @ - 1]
      inner == IF "any" \in DOMAIN condition THEN condition.any ELSE IF "none" \in DOMAIN condition THEN <<condition.none>> ELSE <<>>
  IN IF acc.isOver THEN acc ELSE IF next.count = 0 \/ depth = 0 THEN [next EXCEPT !.isOver = TRUE] ELSE WebFold(LAMBDA sum, one : ServeCount(one, sum, depth - 1), next, inner)
InstallEvent_addRoutes(s, this, a) ==
  LET rules == IF "condition" \in DOMAIN a[1] THEN <<a[1]>> ELSE IF "items" \in DOMAIN a[1] THEN a[1].items ELSE a[1]
      at == WebPage(s).worker.served
      Verify(acc, rule) ==
        LET r == ServeVerify(acc.s, rule["condition"])
            source == rule["source"]
            isEvent == IF "type" \in DOMAIN source THEN source \in {SV("fetch-event"), SV("race-network-and-fetch-handler")} ELSE FALSE
        IN IF ~acc.ok THEN acc ELSE [s |-> r.s, ok |-> r.ok /\ (~isEvent \/ N("fetch") \in ServeWorker(s, at).types), v |-> Append(acc.v, [condition |-> r.v, source |-> source])]
      verified == WebFold(Verify, [s |-> s, ok |-> TRUE, v |-> <<>>], rules)
      lifetime == StreamNewPromise(verified.s)
      extended == ServeExtend(lifetime.s, this, lifetime.v)
      promise == StreamNewPromise(extended.s)
      s1 == StreamUpon(promise.s, promise.v, "serveRouted", "serveRouted", lifetime.v)
  IN IF ~verified.ok THEN ThrowTypeError(verified.s) ELSE IF IsAbrupt(extended) THEN extended ELSE Ok(ServeLater(s1, s.realmId, [step |-> "routes", promise |-> promise.v, rules |-> verified.v]), promise.v)
ServeRoutes(s, task) ==
  LET at == WebPage(s).worker.served
      all == ServeWorker(s, at).rules \o task.rules
      e == ServeException(s, "TypeError")
      counted == WebFold(LAMBDA acc, rule : ServeCount(rule.condition, acc, 10), [count |-> 1024, isOver |-> FALSE], all)
  IN IF counted.isOver THEN StreamReject(e.s, task.promise, e.v) ELSE StreamResolve(SetServeWorker(s, at, [rules |-> all]), task.promise, Undefined)
ServeMeets(s, condition, q) ==
  LET keys == DOMAIN condition
      Is(key) == CASE key = "urlPattern" -> ServeFits(s, condition[key], NetUrl(q))
                   [] key = "requestMethod" -> FetchMethod(condition[key]) = q.method
                   [] key = "requestMode" -> condition[key] = q.mode
                   [] key = "requestDestination" -> condition[key] = q.destination
                   [] OTHER -> condition[key] = N("running")
  IN IF "any" \in keys THEN \E i \in DOMAIN condition.any : ServeMeets(s, condition.any[i], q) ELSE IF "none" \in keys THEN ~ServeMeets(s, condition.none, q) ELSE \A key \in keys : Is(key)
\* A state's match of a pattern leaves nothing that a script sees.
ServeFits(s, components, url) ==
  LET made == WebAlloc(s, "URLPattern", [components |-> components]) IN PatternMatch(made.s, made.v, <<Str(WebWriteUrl(url))>>).parts # Absent
ServeRoute(s, rules, q) ==
  LET found == SelectSeq(rules, LAMBDA rule : ServeMeets(s, rule.condition, q)) IN IF found = <<>> THEN Absent ELSE found[1].source
\* The first response of the caches for a request, or Absent.
ServeLookUp(s, key, source, q) ==
  LET names == SelectSeq(CacheNames(s, key), LAMBDA named : IF "cacheName" \in DOMAIN source THEN named[1] = source["cacheName"].value ELSE TRUE)
      Items(named) == SelectSeq(WebState(s).cacheLists[named[2]], LAMBDA item : CacheMatches(NetUrl(q), q.list, item, CacheExact))
      found == ConcatMap(names, Items)
      item == found[1]
      made == CacheAnswer(s, item)
  IN IF found = <<>> \/ q.method # N("GET") THEN Absent ELSE ServeTaken(made.s, Val(made), item.bytes, Absent)

\* The tasks.
ServeRunTask(s, task) ==
  LET isClosed == WebPage(s).isClosed
      step == task.step
      Object(reg) == ServeRegObject(s, reg)
      hub == WebPage(s).served.hub
      ready == IF hub = Null THEN Null ELSE Slots(s, hub).ready
      e == ServeException(s, task.name)
      regs == WebPage(s).served.regs
      workers == WebPage(s).served.workers
      worker == ServeObject(s, ServeReg(s, task.reg)[task.target])
      listed == WebFold(LAMBDA acc, reg : LET one == ServeRegObject(acc.s, reg) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> s, v |-> <<>>], task.regs)
      frozen == WebFrozenArray(listed.s, listed.v)
      client == ServeClient(s, task.client)
      Settled(state, value) == StreamResolve(state, task.promise, value)
      later == Clients_get(s, Undefined, <<task.id>>)
      jobs == SelectSeq(Serving(s).jobs, LAMBDA job : job.id = task.job)
  IN CASE step = "again" -> ServeResume(s, task)
       [] step = "job" -> ServeRunJob(s, jobs[1])
       [] step = "ask" -> ServeUpdate(s, jobs[1], task.plan.waited)
       [] step = "updated" -> ServeUpdated(s, task)
       [] step = "run" -> ServeRun(s, task)
       [] step = "try" -> ServeTry(s, task.reg)
       [] step = "soft" -> ServeSoftly(s, task.reg)
       [] step = "skip" -> ServeSkip(s, task.promise)
       [] step = "left" -> ServeSettle(s, task.reg)
       [] step = "early" -> ServeEarly(s, task)
       [] step = "fetch" /\ isClosed -> ServeAnswer(s, task.ask, [kind |-> "error"])
       [] step \in {"event", "over"} /\ isClosed -> IF task.after.kind = "install" THEN ServeInstalled(s, task.after, TRUE) ELSE s
       [] step = "haul" -> HaulRunTask(s, task)
       [] isClosed /\ step \notin {"resolved", "refused"} -> s
       [] step = "resolved" -> IF task.isReg THEN Settled(Object(task.value).s, Object(task.value).v) ELSE Settled(s, task.value)
       [] step = "refused" -> StreamReject(e.s, task.promise, e.v)
       [] step = "place" -> SetSlots(worker.s, regs[task.reg], task.target :> worker.v)
       [] step = "state" -> IF task.at \notin DOMAIN workers THEN s ELSE WebFire(SetSlots(s, workers[task.at], [state |-> ServeNamed[task.state]]), workers[task.at], N("statechange")).s
       [] step = "found" -> IF task.reg \in DOMAIN regs THEN WebFire(s, regs[task.reg], N("updatefound")).s ELSE s
       [] step = "ready" -> IF ready = Null THEN s ELSE StreamResolve(Object(task.reg).s, ready, Object(task.reg).v)
       [] step = "changed" -> IF hub = Null THEN s ELSE WebFire(s, hub, N("controllerchange")).s
       [] step = "matched" -> IF task.reg = 0 THEN Settled(s, Undefined) ELSE Settled(Object(task.reg).s, Object(task.reg).v)
       [] step = "listed" -> Settled(frozen.s, Val(frozen))
       [] step = "told" -> ServeTold(s, task)
       [] step = "message" -> ServeHeard(s, task)
       [] step = "over" -> ServeAfter(s, task.after, FALSE)
       [] step = "event" -> ServeFire(s, task.iface, task.type, WebFieldOr(task, "fields", <<>>), task.after).s
       [] step = "push" -> PushFire(s, task)
       [] step = "sync" -> SyncAgain(s, task)
       [] step = "cookies" -> RegFire(s, task.reg, "ExtendableCookieChangeEvent", N("cookiechange"), task.fields, [kind |-> "none"])
       [] step = "fetch" -> ServeAsked(s, task.ask)
       [] step = "earlier" -> ServeEarlier(s, task)
       [] step = "aborted" -> ServeAbort(s, task)
       [] step = "routes" -> ServeRoutes(s, task)
       [] step = "client" -> IF task.client = 0 THEN Settled(s, Undefined) ELSE IF WebPageAt(s, task.client).isClosed THEN Settled(s, Undefined) ELSE Settled(client.s, client.v)
       [] step = "sought" -> IF \E ask \in Range(Serving(s).asks) : ask.isMain /\ Str(ServeName(ask.reserved)) = task.id THEN ServeWait(s, task) ELSE StreamResolve(later.s, task.promise, Val(later))
       [] step = "clients" -> ServeClientsAll(s, task)
       [] step = "focused" -> IF WebPageAt(s, task.client).isClosed THEN StreamReject(StreamTypeError(s).s, task.promise, StreamTypeError(s).v) ELSE Settled(client.s, client.v)
       [] step = "moved" -> ServeMoved(s, task)
