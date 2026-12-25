\* Worklets (HTML §11), whose only global scope is a page of its own as a worker's is. The page's worker has the Worklet
\* in worklet. The scope's fetches use its owner's settings.
WorkletOpen(s, this) ==
  LET slots == Slots(s, this)
      opened == WorkerOpen(s, [kind |-> slots.kind, object |-> Null, worklet |-> this, owners |-> {s.realmId}, port |-> 0, name |-> EmptyStr, type |-> N("module"), isExtended |-> FALSE, partition |-> StoragePartition(s)])
  IN IF slots.scope # 0 THEN [s |-> s, v |-> slots.scope] ELSE [s |-> SetSlots(EnterRealm(AudioScopeOpened(EnterRealm(opened.s, opened.v), this), s.realmId), this, [scope |-> opened.v]), v |-> opened.v]
WorkletAdd(s, task) ==
  LET opened == WorkletOpen(s, task.worklet)
      id == opened.v
      now == WebState(s).time
      inside == SetWebPage(EnterRealm(opened.s, id), [outside |-> s.realmId, origin |-> WebOriginUrl(s), served |-> WebPage(s).served])
      options == [mode |-> N("cors"), initiator |-> Absent, credentials |-> task.credentials, policy |-> <<>>, integrity |-> <<>>, referrer |-> NetSource(s), waited |-> task.plan.waited, mayHold |-> TRUE,
                  destination |-> Slots(s, task.worklet).destination]
      module == ScriptFetch(inside, task.url, <<>>, options, now)
      isThere == module.entry # Absent
      graph == ScriptGraph(module.s, module.entry, options.destination)
      after == IF isThere THEN graph.s ELSE module.s
      ready == IF isThere THEN graph.ready ELSE module.ready
      s1 == EnterRealm(SetWebPage(after, [outside |-> 0, origin |-> NavOpaque(id), served |-> WebServedStart]), s.realmId)
      reply == WebFieldOr(module, "r", Absent)
      told == IF reply = Absent THEN s1 ELSE IF "timing" \in DOMAIN reply THEN ScriptTimed([s |-> s1, r |-> reply, ready |-> ready], task.url, N("script"), now, FALSE).s ELSE s1
  IN IF WebState(after).isHeld THEN NetHold(SetWebState(s, [hostStore |-> WebState(after).hostStore]), after, task)
     ELSE WebAddTimer(told, NumFromInt(ready - now), [kind |-> "worker", step |-> "added", page |-> id, promise |-> task.promise, result |-> IF isThere THEN graph.result ELSE Absent]).s
\* Runs a module in the scope, or rejects the promise with a copy of the error that the module's text gave.
WorkletAdded(s, task) ==
  LET failed == WebException(s, "AbortError", N("The worklet's script couldn't be loaded"))
      message == WebSerializeWith(EnterRealm(s, task.page), task.result.error, <<>>)
      copy == WebDeserializeWith(EnterRealm(message.s, s.realmId), Val(message))
      ran == WebInPage(s, task.page, LAMBDA t : [s |-> WorkletRun(t, task.result)]).s
  IN IF task.result = Absent THEN StreamReject(failed.s, task.promise, failed.v)
     ELSE IF task.result.error # Empty THEN StreamReject(copy.s, task.promise, Val(copy).value)
     ELSE IF WebPageAt(s, task.page).isClosed THEN s ELSE StreamResolve(ran, task.promise, Undefined)
WorkletRun(s, result) ==
  LET old == WebState(s)
      ran == ScriptRunModule(WebEnterScript(SetWebState(s, [scriptPage |-> s.realmId, script |-> ScriptPlain])), result)
  IN SetWebState(WebLeaveScript(ran).s, [scriptPage |-> old.scriptPage, script |-> old.script])
