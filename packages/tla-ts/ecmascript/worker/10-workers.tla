\* Workers (HTML §10), each a page of its own whose Window is a worker's global scope and whose document, which no script can reach, holds the
\* URL and the policies of its settings. The page's worker is [kind, object, owners, port, name, type], where object is the Worker of a
\* dedicated worker, or Null, owners the pages that keep the worker alive, and port the number of a dedicated worker's inside port.
\* The agent's workers holds the shared workers in order, each [origin, url, name, type, credentials, isExtended, page, ready].
WebLike_WorkerGlobalScope == "Window"
WebLike_WorkerNavigator == "Navigator"
WebLike_WorkerLocation == "URL"
WorkerLocation_get_href(s, this) == URL_get_href(s, this)
WorkerGlobalScope_get_self(s, this) == Ok(s, Intrinsic(s, "GlobalObject"))
WorkerGlobalScope_get_location(s, this) == WebSame(s, Intrinsic(s, "GlobalObject"), "location", "WorkerLocation", [url |-> WebPageUrl(s)])
WorkerGlobalScope_get_navigator(s, this) == WebSame(s, Intrinsic(s, "GlobalObject"), "navigator", "WorkerNavigator", <<>>)
DedicatedWorkerGlobalScope_get_name(s, this) == Ok(s, WebPage(s).worker.name)
SharedWorkerGlobalScope_get_name(s, this) == Ok(s, WebPage(s).worker.name)
DedicatedWorkerGlobalScope_postMessage(s, this, a) == MessagePort_postMessage(s, this, a)
DedicatedWorkerGlobalScope_close(s, this, a) == Ok(WorkerEnd(s, s.realmId), Undefined)
SharedWorkerGlobalScope_close(s, this, a) == Ok(WorkerEnd(s, s.realmId), Undefined)

WorkerRealm(scope) == WebRealm(InitialState, scope)
\* Opens the page of a worker, with its owner's URL and policies until its script is there, and returns the new state and the page.
WorkerOpen(given, worker) ==
  LET \* A time origin is a whole millisecond, which mustn't be before the worker was made.
      s == IF WebState(given).tenths = 0 THEN given ELSE SetWebState(given, [time |-> WebState(given).time + 1, tenths |-> 0])
      s1 == WebNewRealmOf(s, WorkerRealm(worker.kind))
      id == Len(s1.realms)
      owner == WebPage(s)
      url == O(s, owner.document).slots.url
      s2 == SetWebPageAt(s1, id, [WebPageStart EXCEPT !.worker = worker, !.born = WebState(s).time, !.isInitial = FALSE, !.csp = owner.csp, !.referring = owner.referring, !.isProfiled = owner.isProfiled, !.embedder = owner.embedder, !.isSealed = SealMode(s, s.realmId), !.isIsolated = worker.kind = "DedicatedWorker" /\ SealIsIsolated(s), !.isSecure = owner.isSecure, !.origin = WebOriginUrl(s), !.lent = IF worker.kind = "DedicatedWorker" THEN owner.lent ELSE <<>>])
      doc == WebNewPageDocument(EnterRealm(s2, id), N("about:blank"))
      s3 == SetSlots(doc.s, doc.v, [url |-> url, readiness |-> "complete"])
      s4 == IF owner.isSecure THEN s3 ELSE WebHideSecure(s3)
  IN [s |-> SetWebState(EnterRealm(s4, s.realmId), [hasWorkers |-> TRUE]), v |-> id]
\* The pages of the workers that a page keeps alive.
WorkersOf(s, id) == SelectSeq([page \in 1..Len(s.realms) |-> page], LAMBDA page : LET worker == WebPageAt(s, page).worker IN ~WebPageAt(s, page).isClosed /\ (IF worker = Absent THEN FALSE ELSE id \in worker.owners))
WorkersLeave(state, id) ==
  LET s == IF WebState(state).serving = Absent THEN state ELSE ServeLeave(state, id)
      Leave(t, page) ==
        LET worker == WebPageAt(t, page).worker IN
        IF worker.owners = {id} /\ ~worker.isExtended THEN WorkerEnd(t, page) ELSE SetWebPageAt(t, page, [worker |-> [worker EXCEPT !.owners = @ \ {id}]])
  IN IF ~WebState(s).hasWorkers THEN s ELSE WebFold(Leave, s, WorkersOf(s, id))
\* Closes a worker (§10.2.4), whose tasks don't run any more.
WorkerEnd(s, id) == IF WebPageAt(s, id).isClosed THEN s ELSE WorkersLeave(IdbLeave(LockClose(SetWebPageAt(WebForsake(BlobForsake(CaptureLeave(s, id), id), id), id, [isClosed |-> TRUE]), id), id), id)

\* Creating a worker (§10.2.6). The worker's fetches use its owner's settings, which its page has until then.
WorkerPorts(s, outside, isEnabled) ==
  LET n == Cardinality(DOMAIN WebPorts(s))
      start == [peer |-> n + 2, object |-> outside, page |-> s.realmId, queue |-> <<>>, isEnabled |-> isEnabled, sink |-> Absent]
  IN [s |-> WebPutPort(WebPutPort(s, n + 1, start), n + 2, [start EXCEPT !.peer = n + 1, !.object = Null, !.isEnabled = FALSE]), outside |-> n + 1, inside |-> n + 2]
WorkerOption(options, name, default) == IF options = Absent THEN default ELSE IF name \in DOMAIN options THEN options[name].value ELSE default
WorkerFlag(options, name) == IF options = Absent THEN FALSE ELSE IF name \in DOMAIN options THEN options[name] = True ELSE FALSE
Worker_new(s, this, a) ==
  LET text == TrustString(s, s.realmId, "TrustedScriptURL", a[1], N("Worker constructor"))
      parsed == WebEncodingParse(text.s, WebPage(s).document, Val(text).value)
      ports == WorkerPorts(text.s, this, TRUE)
      s1 == SetSlots(ports.s, this, [port |-> ports.outside, detached |-> FALSE, worker |-> 0, isTerminated |-> FALSE, listeners |-> <<>>, handlers |-> <<>>])
      task == [kind |-> "worker", step |-> "start", object |-> this, scope |-> "DedicatedWorker", isExtended |-> FALSE, url |-> parsed.url, blob |-> BlobUrlEntry(s, parsed.url), plan |-> [waited |-> 0], port |-> ports.inside, name |-> Str(WorkerOption(a[2], "name", <<>>)),
               type |-> WorkerOption(a[2], "type", N("classic")), credentials |-> WorkerOption(a[2], "credentials", N("same-origin"))]
  IN IF IsAbrupt(text) THEN text ELSE IF ~parsed.ok THEN WebThrow(text.s, "SyntaxError") ELSE Ok(WebAddTimer(s1, NumFromInt(0), task).s, this)
Worker_postMessage(s, this, a) == MessagePort_postMessage(s, this, a)
Worker_terminate(s, this, a) ==
  LET slots == O(s, this).slots
      s1 == SetSlots(WebPutPort(s, slots.port, [WebPorts(s)[slots.port] EXCEPT !.queue = <<>>]), this, [isTerminated |-> TRUE])
  IN Ok(IF slots.worker = 0 THEN s1 ELSE WorkerEnd(s1, slots.worker), Undefined)
SharedWorker_new(s, this, a) ==
  LET text == TrustString(s, s.realmId, "TrustedScriptURL", a[1], N("SharedWorker constructor"))
      parsed == WebEncodingParse(text.s, WebPage(s).document, Val(text).value)
      port == WebAlloc(text.s, "MessagePort", [port |-> 0, detached |-> FALSE, listeners |-> <<>>, handlers |-> <<>>])
      ports == WorkerPorts(port.s, port.v, FALSE)
      s1 == SetSlots(SetSlots(ports.s, port.v, [port |-> ports.outside]), this, [port |-> port.v, listeners |-> <<>>, handlers |-> <<>>])
      isName == a[2] # Absent /\ (IF a[2] = Absent THEN FALSE ELSE "value" \in DOMAIN a[2])
      options == IF isName THEN Absent ELSE a[2]
      isWhole == WebSlotOr(s, this, "isWhole", FALSE)
      partition == StoragePartition(s)
      sites == WorkerOption(options, "sameSiteCookies", IF partition = <<>> THEN N("all") ELSE N("none"))
      task == [kind |-> "worker", step |-> "share", object |-> this, scope |-> "SharedWorker", isExtended |-> WorkerFlag(options, "extendedLifetime"), url |-> parsed.url, blob |-> BlobUrlEntry(s, parsed.url), plan |-> [waited |-> 0], port |-> ports.inside, name |-> IF isName THEN a[2] ELSE Str(WorkerOption(options, "name", <<>>)),
               type |-> WorkerOption(options, "type", N("classic")), credentials |-> WorkerOption(options, "credentials", N("same-origin")), isWhole |-> isWhole, isFar |-> sites = N("none")]
  IN IF IsAbrupt(text) THEN text ELSE IF sites = N("all") /\ partition # <<>> THEN WebThrow(text.s, "InvalidStateError") ELSE IF ~parsed.ok THEN WebThrow(text.s, "SyntaxError") ELSE Ok(WebAddTimer(s1, NumFromInt(0), task).s, this)
SharedWorker_get_port(s, this) == Ok(s, O(s, this).slots.port)

\* Fetches a worker's script (§8.1.4.2) in its page and lets it run there once it has come, as [s, page, ready], with page 0 for a failure.
WorkerStart(s, task) ==
  LET isShared == task.scope = "SharedWorker"
      worker == [kind |-> task.scope, object |-> IF isShared THEN Null ELSE task.object, owners |-> {s.realmId}, port |-> task.port, name |-> task.name, type |-> task.type, isExtended |-> task.isExtended, partition |-> IF WebFieldOr(task, "isWhole", FALSE) THEN <<>> ELSE StoragePartition(s), isFar |-> WebFieldOr(task, "isFar", FALSE)]
      \* What its id as a client is made of, which no navigation has.
      id == <<task.port, 65535>>
      opened == WorkerOpen(s, worker)
      inside == SetWebPage(EnterRealm(opened.s, opened.v), [outside |-> s.realmId, served |-> [WebServedStart EXCEPT !.id = id]])
      now == WebState(inside).time
      isModule == task.type = N("module")
      options == [mode |-> N("same-origin"), initiator |-> Absent, credentials |-> IF isModule THEN task.credentials ELSE N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> NetSource(s), waited |-> task.plan.waited, mayHold |-> TRUE,
                  destination |-> IF isShared THEN N("sharedworker") ELSE N("worker")]
      got == WorkerGet(inside, task.url, options)
      module == ScriptFetch(inside, task.url, <<>>, options, now)
      \* The worker that the script's own request found is the controller of the requests for its imports.
      found == NavServed(module.s)[1]
      ruled == IF found = 0 THEN module.s ELSE SetWebPage(module.s, [served |-> [WebServedStart EXCEPT !.id = id, !.controller = ServeReg(module.s, found).active]])
      graph == ScriptGraph(ruled, module.entry, options.destination)
      url == IF isModule THEN ModuleAt(module.s, module.entry.m).host.base ELSE got.r.urls[Len(got.r.urls)]
      isBad == IF isModule THEN module.entry = Absent \/ (IF module.entry = Absent THEN TRUE ELSE module.entry.error # Empty \/ graph.result = Absent \/ (IF graph.result = Absent THEN TRUE ELSE graph.result.error # Empty)) ELSE ~WorkerIsScript(got.r, TRUE) \/ WebIsBroken(got.at, got.text)
      ready == IF isModule THEN IF module.entry = Absent THEN module.ready ELSE graph.ready ELSE got.ready
      address == WebWriteUrl(url)
      code == IF isModule THEN [kind |-> "module", result |-> graph.result]
              ELSE [kind |-> "classic", at |-> got.at, text |-> got.text, script |-> [ScriptPlain EXCEPT !.url = address]]
      isLocal == url.scheme \in {N("blob"), N("data"), N("about")}
      s1 == IF isModule THEN IF module.entry = Absent THEN module.s ELSE graph.s ELSE got.s
      reg == IF url.scheme \in {N("data"), N("about")} THEN 0 ELSE NavServed(s1)[1]
      controller == IF url.scheme = N("blob") THEN WebPage(s).served.controller ELSE IF reg = 0 THEN 0 ELSE ServeReg(s1, reg).active
      s2 == SetSlots(s1, WebPage(s1).document, [url |-> address])
      \* The policies of a blob URL are those of the page that made it (HTML §7.1.7).
      entry == BlobUrlEntry(s, url)
      s3 == SetWebPage(s2, (IF entry # Absent THEN LET maker == WebPageAt(s, entry.page) IN [csp |-> maker.csp, referring |-> maker.referring, embedder |-> maker.embedder] ELSE IF isLocal THEN <<>> ELSE LET list == IF isModule THEN module.list ELSE got.r.list IN [csp |-> CspSent(list, url), referring |-> NetListPolicy(list, NetPolicyStart), isProfiled |-> ProfIsAllowed(list), embedder |-> SealEmbedder(list, WebPage(s1).isSecure), endpoints |-> ReportEndpoints(list, url)]) @@ [outside |-> 0, served |-> [WebServedStart EXCEPT !.id = id, !.controller = controller, !.isOpen = TRUE], origin |-> IF url.scheme = N("data") THEN NavOpaque(opened.v) ELSE WebPage(s1).origin])
      isTight == WebPage(s3).embedder.value \in SealTight
      settled == SealGated(SealBuffers(SetWebPage(s3, [isSealed |-> IF isShared THEN isTight ELSE WebPage(s3).isSealed, isIsolated |-> IF isShared THEN isTight ELSE WebPage(s3).isIsolated /\ url.scheme # N("data")])))
      s4 == WebAddTimer(settled, NumFromInt(ready - now), [kind |-> "worker", step |-> "run", code |-> code, page |-> opened.v]).s
      \* The script counts as a resource of the page that made the worker, except a shared one's.
      reply == WebFieldOr(IF isModule THEN module ELSE got, "r", Absent)
      sort == IF isModule THEN N("script") ELSE N("other")
      Told(state) == IF isShared \/ reply = Absent THEN state ELSE IF "timing" \in DOMAIN reply THEN ScriptTimed([s |-> state, r |-> reply, ready |-> ready], task.url, sort, now, FALSE).s ELSE PerfFile(state, task.url, WebResourceAt(task.url), sort, FALSE, FALSE)
      admitted == IF isShared THEN [s |-> EnterRealm(s4, s.realmId), isBlocked |-> FALSE] ELSE SealAdmits(EnterRealm(s4, s.realmId), WebPage(s4).embedder, task.url, SV("worker initialization"))
  IN IF WebState(s1).isHeld THEN [s |-> NetHold(SetWebState(s, [hostStore |-> WebState(s1).hostStore]), s1, task), page |-> 0, ready |-> -1] ELSE IF isBad THEN [s |-> Told(EnterRealm(SetWebPage(s1, [isClosed |-> TRUE]), s.realmId)), page |-> 0, ready |-> ready] ELSE IF admitted.isBlocked THEN [s |-> Told(SetWebPageAt(admitted.s, opened.v, [isClosed |-> TRUE])), page |-> 0, ready |-> ready] ELSE [s |-> Told(admitted.s), page |-> opened.v, ready |-> ready]
\* Fetches a classic script, as [s, r, ready, at, text], where at is the number of a file's script that a page has, or 0.
WorkerGet(s, url, options) ==
  LET file == WebResourceAt(url)
      now == WebState(s).time
      query == ScriptQuery(s, url, options)
      isFile == IF file = Absent THEN FALSE ELSE file.code # 0 /\ WebState(s).serving = Absent /\ ~SealMinds(s, file) /\ ~LanMinds(s, url) /\ ~(CspIsGated(s) /\ CspUpgraded(s, query) # query)
      policed == IF CspIsGated(s) THEN ReachRequest(s, query) ELSE [s |-> s, isBlocked |-> FALSE]
      type == IF file.type = <<>> \/ FetchHas(file.list, N("content-type")) THEN <<>> ELSE <<<<N("Content-Type"), file.type>>>>
      isFar == WebWriteOrigin(url) # WebWriteOrigin(WebOriginUrl(s))
      r == [kind |-> IF isFar THEN "opaque" ELSE "basic", status |-> file.status, list |-> type \o file.list, urls |-> <<url>>]
      initiator == IF "initiator" \in DOMAIN options THEN options.initiator ELSE IF options.destination = N("script") THEN N("importScripts") ELSE N("worker")
      asked == ScriptGet(s, url, options, now)
      got == IF initiator = Absent \/ WebState(asked.s).isHeld THEN asked ELSE ScriptTimed(asked, url, initiator, now, FALSE)
      known == WebResourceOf(got.r.urls[Len(got.r.urls)])
      text == IF got.r = Absent THEN <<>> ELSE WebUtf8Decode(got.r.bytes)
      at == IF got.r = Absent THEN 0 ELSE IF "script" \in DOMAIN got.r THEN got.r.script ELSE IF known = Absent THEN 0 ELSE IF known.text = text THEN known.code ELSE 0
  IN IF ~isFile \/ (isFar /\ options.mode = N("same-origin")) THEN [at |-> at, text |-> text] @@ got
     ELSE IF policed.isBlocked THEN [s |-> policed.s, r |-> Absent, ready |-> now, at |-> 0, text |-> <<>>]
     ELSE [s |-> IF initiator = Absent THEN policed.s ELSE PerfFile(policed.s, url, file, initiator, FALSE, FALSE), r |-> r, ready |-> now, at |-> file.code, text |-> <<>>]
\* Whether a response is a classic script that a worker may run.
WorkerIsScript(r, isMain) ==
  IF r = Absent THEN FALSE ELSE
  LET mime == FetchMime(r.list)
      essence == IF mime = Absent THEN <<>> ELSE MimeEssence(mime)
  IN r.status \in 200..299 /\ (essence \in WebScriptTypes \/ (isMain /\ ~NetIsHttp(r.urls[Len(r.urls)])))
WorkerError(s, task, wait) == WebAddTimer(s, NumFromInt(wait), [kind |-> "event", target |-> task.object, iface |-> "Event", type |-> N("error"), init |-> <<>>]).s
\* Finds the shared worker that a SharedWorker connects to, or starts one.
WorkerShare(s, task) ==
  LET origin == WebWriteOrigin(WebOriginUrl(s)) \o (IF task.isWhole THEN <<>> ELSE StoragePartition(s))
      Fits(x) == x.isFar = task.isFar /\ x.origin = origin /\ x.url = WebWriteUrl(task.url) /\ x.name = task.name /\ ~WebPageAt(s, x.page).isClosed
      known == SelectSeq(WebState(s).workers, Fits)
      entry == known[1]
      page == WebPageAt(s, entry.page)
      started == WorkerStart(s, task)
      Connect(t, id, ready) == EnterRealm(WebAddTimer(EnterRealm(t, id), NumFromInt(IF ready > WebState(t).time THEN ready - WebState(t).time ELSE 0), [kind |-> "worker", step |-> "connect", port |-> task.port]).s, s.realmId)
      joined == SetWebPageAt(s, entry.page, [worker |-> [page.worker EXCEPT !.owners = @ \cup {s.realmId}]])
      new == [origin |-> origin, isFar |-> task.isFar, url |-> WebWriteUrl(task.url), name |-> task.name, type |-> task.type, credentials |-> task.credentials, isExtended |-> task.isExtended, page |-> started.page, ready |-> started.ready]
  IN IF known = <<>> THEN IF started.ready < 0 THEN started.s ELSE IF started.page = 0 THEN WorkerError(started.s, task, started.ready - WebState(started.s).time)
                          ELSE Connect(SetWebState(started.s, [workers |-> Append(WebState(started.s).workers, new)]), started.page, started.ready)
     ELSE IF entry.type # task.type \/ entry.credentials # task.credentials \/ entry.isExtended # task.isExtended THEN WorkerError(s, task, 0) ELSE Connect(joined, entry.page, entry.ready)
\* Runs a task with the blob URL that it names, which a script may have revoked since.
WorkerWithBlob(s, task, Run(_)) ==
  LET key == BlobUrlKey(task.url)
      blobs == WebState(s).blobs
      ran == Run(SetWebState(s, [blobs |-> (key :> task.blob) @@ blobs]))
  IN IF task.blob = Absent \/ key \in DOMAIN blobs THEN Run(s)
     ELSE [ran EXCEPT !.s = SetWebState(@, [blobs |-> [other \in DOMAIN WebState(ran.s).blobs \ {key} |-> WebState(ran.s).blobs[other]]])]
WorkerRunTask(s, task) ==
  LET started == WorkerWithBlob(s, task, LAMBDA t : WorkerStart(t, task))
      port == WebReceivePort(s, task.port)
      fired == WebFireWith(s, task.object, "ErrorEvent", N("error"), [cancelable |-> True] @@ task.fields)
  IN CASE task.kind = "serve" -> ServeRunTask(s, task)
       [] task.step = "run" -> WorkerRun(s, task)
       [] task.step = "add" -> WorkerWithBlob(s, task, LAMBDA t : [s |-> WorkletAdd(t, task)]).s
       [] task.step = "added" -> WorkletAdded(s, task)
       [] task.step = "connect" -> WebFireWith(port.s, Intrinsic(s, "GlobalObject"), "MessageEvent", N("connect"), [data |-> EmptyStr, ports |-> <<port.v>>, source |-> port.v]).s
       [] task.step = "error" -> IF Val(fired) = True THEN WebReportFields(fired.s, task.value, task.fields) ELSE fired.s
       [] task.step = "share" -> WorkerWithBlob(s, task, LAMBDA t : [s |-> WorkerShare(t, task)]).s
       [] O(s, task.object).slots.isTerminated -> s
       [] OTHER -> IF started.ready < 0 THEN started.s ELSE IF started.page = 0 THEN WorkerError(started.s, task, started.ready - WebState(started.s).time) ELSE SetSlots(started.s, task.object, [worker |-> started.page])
\* Runs a worker's script, and then lets the messages of a dedicated worker come.
WorkerRun(s, task) ==
  LET worker == WebPage(s).worker
      global == Intrinsic(s, "GlobalObject")
      isDedicated == worker.kind = "DedicatedWorker"
      old == WebState(s)
      code == task.code
      s0 == IF isDedicated THEN SetSlots(WebPutPort(s, worker.port, [WebPorts(s)[worker.port] EXCEPT !.object = global, !.page = s.realmId]), global, [port |-> worker.port, detached |-> FALSE]) ELSE s
      s1 == WebEnterScript(SetWebState(s0, [scriptPage |-> s.realmId, script |-> IF code.kind = "module" THEN ScriptPlain ELSE code.script]))
      r == IF code.kind = "module" THEN ScriptRunModule(s1, code.result) ELSE IF code.at = 0 THEN EvalScript(s1, Str(code.text)) ELSE WebRunScript(s1, code.at)
      left == WebLeaveScript([r EXCEPT !.s = IF r.c.type = "throw" THEN WebReport(WebNoteThrow(r.s, r.c), r.c.value) ELSE r.s]).s
      s2 == SetWebState(left, [scriptPage |-> old.scriptPage, script |-> old.script])
      inside == WebPorts(s2)[worker.port]
  IN IF ~isDedicated \/ WebPage(s2).isClosed THEN s2 ELSE WebPortTasks(WebPutPort(s2, worker.port, [inside EXCEPT !.isEnabled = TRUE]), worker.port, Len(inside.queue))
\* Tells a dedicated worker's owner of an exception that the worker didn't handle.
WorkerFailed(s, v, fields) ==
  LET worker == WebPage(s).worker
      owner == CHOOSE id \in worker.owners : TRUE
      task == [kind |-> "worker", step |-> "error", object |-> worker.object, value |-> v, fields |-> [fields EXCEPT !.error = Null]]
  IN IF worker.owners = {} THEN s ELSE EnterRealm(WebAddTimer(EnterRealm(s, owner), NumFromInt(0), task).s, s.realmId)

\* importScripts (§10.3.1), which waits for each script as a synchronous fetch does.
WorkerGlobalScope_importScripts(s, this, a) ==
  LET Trusted(r, v) == IF IsAbrupt(r) THEN r ELSE LET text == TrustString(r.s, s.realmId, "TrustedScriptURL", v, N("WorkerGlobalScope importScripts")) IN IF IsAbrupt(text) THEN text ELSE Ok(text.s, Append(Val(r), Val(text).value))
      texts == WebFold(Trusted, Ok(s, <<>>), a[1])
      urls == [i \in DOMAIN Val(texts) |-> WebParseUrl(Val(texts)[i], WebPageUrl(s))]
  IN IF WebPage(s).worker.type = N("module") THEN ThrowTypeError(s) ELSE IF IsAbrupt(texts) THEN texts
     ELSE IF \E i \in DOMAIN urls : ~urls[i].ok THEN WebThrow(texts.s, "SyntaxError")
     ELSE WebFold(LAMBDA r, parsed : IF IsAbrupt(r) THEN r ELSE WorkerImport(r.s, parsed.url), Ok(texts.s, Undefined), urls)
WorkerImport(s, url) ==
  LET options == [mode |-> N("no-cors"), credentials |-> N("same-origin"), policy |-> <<>>, integrity |-> <<>>, referrer |-> N("about:client"), destination |-> N("script")]
      got == IF WebPage(s).worker.kind = "ServiceWorker" THEN ServeScript(s, url) ELSE WorkerGet(s, url, options)
      s1 == SetWebState(got.s, [time |-> IF got.ready > WebState(got.s).time THEN got.ready ELSE WebState(got.s).time])
      isMuted == (IF got.r = Absent THEN FALSE ELSE got.r.kind = "opaque")
      script == [ScriptPlain EXCEPT !.url = WebWriteUrl(got.r.urls[Len(got.r.urls)]), !.isMuted = isMuted]
      begun == SetWebState(s1, [script |-> script])
      r == IF got.at = 0 THEN EvalScript(begun, Str(got.text)) ELSE WebRunScript(begun, got.at)
      left == [r EXCEPT !.s = SetWebState(@, [script |-> WebState(s).script])]
      \* An error without a place is of a script that doesn't parse.
      isUnplaced == IF left.c.type # "throw" THEN FALSE ELSE IF IsObject(left.c.value) THEN WebSlotOr(left.s, left.c.value, "parsedAt", Absent) = Absent /\ WebThrownAt(left.s, left.c.value) = <<>> ELSE FALSE
      ended == IF isUnplaced THEN [left EXCEPT !.s = SetSlots(@, left.c.value, [parsedAt |-> script.url])] ELSE left
  IN IF ~WorkerIsScript(got.r, FALSE) THEN WebThrow(s1, "NetworkError") ELSE IF ended.c.type # "throw" THEN Ok(ended.s, Undefined) ELSE IF isMuted THEN WebThrow(ended.s, "NetworkError") ELSE ended

\* Reading a blob at once (File API §6.4).
FileReaderSync_new(s, this, a) == Ok(s, this)
FileNow(s, blob, kind, label) == LET made == BlobPackage(s, O(s, blob).slots.bytes, kind, O(s, blob).slots.mime, label) IN Ok(made.s, made.v)
FileReaderSync_readAsArrayBuffer(s, this, a) == FileNow(s, a[1], "buffer", Absent)
FileReaderSync_readAsBinaryString(s, this, a) == FileNow(s, a[1], "binary", Absent)
FileReaderSync_readAsText(s, this, a) == FileNow(s, a[1], "text", IF a[2] = Absent THEN Absent ELSE a[2].value)
FileReaderSync_readAsDataURL(s, this, a) == FileNow(s, a[1], "url", Absent)
