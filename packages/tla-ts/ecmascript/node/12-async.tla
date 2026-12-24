\* Async ids, the stack of execution contexts, and calls into the library from outside of it (async_wrap.cc, api/callback.cc).
NodeAsyncAgent == [hooks |-> Absent, trampoline |-> Absent, promiseHooks |-> <<Undefined, Undefined, Undefined, Undefined>>, isHooked |-> FALSE, parent |-> Undefined, resources |-> <<>>, destroyed |-> <<>>, depth |-> 0]
NodeHooks(s) == NodeField(s, "async_wrap", N("async_hook_fields"))
NodeIds(s) == NodeField(s, "async_wrap", N("async_id_fields"))
NodeHookCount(s, i) == IF "async_wrap" \in DOMAIN NodeState(s).bindings THEN NodeReadInt(s, NodeHooks(s), i) ELSE 0
NodeHookInit == 0
NodeHookBefore == 1
NodeHookAfter == 2
NodeHookDestroy == 3
NodeHookTotals == 5
NodeHookStack == 7
NodeHookResource == 8
NodeValue_async_wrap_async_hook_fields(s) == LET made == NodeTyped(s, "Uint32Array", 10) IN [s |-> NodeWriteInt(made.s, made.v, 6, 1), v |-> made.v]
NodeValue_async_wrap_async_id_fields(s) ==
  LET made == NodeTyped(s, "Float64Array", 4) IN [s |-> NodeWriteInt(NodeWriteInt(made.s, made.v, 2, 1), made.v, 3, 0 - 1), v |-> made.v]
NodeNewAsyncId(s) ==
  LET next == NumAdd(NodeRead(s, NodeIds(s), 2), OneNum) IN [s |-> NodeWrite(s, NodeIds(s), 2, next), v |-> next]
NodeTriggerId(s) == LET given == NodeRead(s, NodeIds(s), 3) IN IF NumLess(given, PosZero) THEN NodeRead(s, NodeIds(s), 0) ELSE given
NodePushAsync(s, id, trigger, resource) ==
  LET depth == NodeReadInt(s, NodeHooks(s), NodeHookStack)
      ids == NodeIds(s)
      grown == NodeGrowStack(s, depth)
      stack == NodeField(grown, "async_wrap", N("async_ids_stack"))
      s1 == NodeWrite(NodeWrite(grown, stack, 2 * depth, NodeRead(s, ids, 0)), stack, 2 * depth + 1, NodeRead(s, ids, 1))
      s2 == NodeWrite(NodeWrite(NodeWriteInt(s1, NodeHooks(s), NodeHookStack, depth + 1), ids, 0, id), ids, 1, trigger)
      resources == NodeState(s).async.resources
      padded == IF Len(resources) > depth THEN SubSeq(resources, 1, depth) ELSE resources \o Repeat(Absent, depth - Len(resources))
  IN IF resource = Absent THEN s2 ELSE SetNode(s2, [async |-> [NodeState(s).async EXCEPT !.resources = Append(padded, resource)]])
NodeGrowStack(s, depth) ==
  LET stack == NodeField(s, "async_wrap", N("async_ids_stack"))
      size == TypedArrayLength(s, stack)
      made == NodeTyped(s, "Float64Array", 3 * size)
      s1 == SetBufferBytes(made.s, O(made.s, made.v).slots.buffer, 0, WebSourceBytes(s, stack))
  IN IF 2 * depth < size THEN s ELSE NodeSet(s1, NodeState(s).bindings["async_wrap"], N("async_ids_stack"), made.v)
NodePopAsync(s, id) ==
  LET depth == NodeReadInt(s, NodeHooks(s), NodeHookStack) - 1
      ids == NodeIds(s)
      stack == NodeField(s, "async_wrap", N("async_ids_stack"))
      s1 == NodeWrite(NodeWrite(NodeWriteInt(s, NodeHooks(s), NodeHookStack, depth), ids, 0, NodeRead(s, stack, 2 * depth)), ids, 1, NodeRead(s, stack, 2 * depth + 1))
      resources == NodeState(s).async.resources
      s2 == IF Len(resources) > depth THEN SetNode(s1, [async |-> [NodeState(s).async EXCEPT !.resources = SubSeq(resources, 1, depth)]]) ELSE s1
      held == NodeField(s, "async_wrap", N("execution_async_resources"))
      length == Get(s2, held, SV("length"))
  IN IF depth < 0 THEN s ELSE IF NumLess(NumFromInt(depth), Val(length).value) THEN NodeSet(length.s, held, N("length"), IntV(depth)) ELSE s2
NodeClearStack(s) ==
  LET s1 == NodeSet(s, NodeField(s, "async_wrap", N("execution_async_resources")), N("length"), IntV(0))
      s2 == NodeWriteInt(NodeWriteInt(NodeWriteInt(s1, NodeIds(s), 0, 0), NodeIds(s), 1, 0), NodeHooks(s), NodeHookStack, 0)
  IN SetNode(s2, [async |-> [NodeState(s2).async EXCEPT !.resources = <<>>]])
Node_async_wrap_setupHooks(s, this, a) ==
  LET names == <<"init", "before", "after", "destroy", "promise_resolve">>
      Step(got, name) == LET r == Get(got.s, a[1], Str(NodeUnits(name))) IN [s |-> r.s, hooks |-> (name :> Val(r)) @@ got.hooks]
      read == WebFold(Step, [s |-> s, hooks |-> [none |-> Undefined]], names)
  IN Ok(SetNode(read.s, [async |-> [NodeState(read.s).async EXCEPT !.hooks = read.hooks]]), Undefined)
\* The code units of a word that the native side also uses as a string of TLA+'s.
NodeWords ==
  <<N("uv_recv_buffer_size"), N("uv_send_buffer_size"), N("uv_os_getpriority"), N("uv_os_setpriority"), N("access"), N("after"), N("before"), N("chdir"), N("chmod"), N("chown"), N("close"), N("copyfile"), N("destroy"), N("fchmod"), N("fchown"), N("fdatasync"), N("fstat"), N("fsync"), N("ftruncate"), N("futime"), N("init"), N("lchown"), N("link"), N("lstat"), N("lutime"), N("mkdir"), N("mkdtemp"), N("mkstemp"), N("open"), N("promise_resolve"), N("read"), N("readlink"), N("realpath"), N("rename"), N("rm"), N("rmdir"), N("scandir"), N("setegid"), N("seteuid"), N("setgid"), N("setuid"), N("stat"), N("statfs"), N("symlink"), N("unlink"), N("utime"), N("write")>>
NodeWordUnits == WebFold(LAMBDA known, units : (WebText(units) :> units) @@ known, <<>>, NodeWords)
NodeUnits(name) == IF name \in DOMAIN NodeWordUnits THEN NodeWordUnits[name] ELSE NodeErrnos[name].name
Node_async_wrap_setCallbackTrampoline(s, this, a) ==
  Ok(SetNode(s, [async |-> [NodeState(s).async EXCEPT !.trampoline = IF IsCallable(s, Arg(a, 1)) THEN a[1] ELSE Absent]]), Undefined)
Node_async_wrap_pushAsyncContext(s, this, a) == Ok(NodePushAsync(s, a[1].value, a[2].value, Absent), Undefined)
Node_async_wrap_popAsyncContext(s, this, a) == LET popped == NodePopAsync(s, a[1].value) IN Ok(popped, Bool(NodeReadInt(popped, NodeHooks(popped), NodeHookStack) > 0))
Node_async_wrap_clearAsyncIdStack(s, this, a) == Ok(NodeClearStack(s), Undefined)
Node_async_wrap_executionAsyncResource(s, this, a) ==
  LET resources == NodeState(s).async.resources
      i == NodeInt(a[1]) + 1
  IN Ok(s, IF i > Len(resources) THEN Undefined ELSE IF resources[i] = Absent THEN Undefined ELSE resources[i])
Node_async_wrap_lazyExecutionAsyncResource(s, this, a) == Ok(s, Undefined)
Node_async_wrap_setPromiseHooks(s, this, a) ==
  Ok(SetNode(s, [async |-> [NodeState(s).async EXCEPT !.promiseHooks = [i \in 1 .. 4 |-> Arg(a, i)], !.isHooked = \E i \in 1 .. 4 : NodeIsGiven(a, i)]]), Undefined)
\* V8's promise hooks (promise-misc.tq), whose exceptions are reported and don't reach the promise.
NodePromiseHook(s, i, args) ==
  LET hook == NodeState(s).async.promiseHooks[i] IN IF IsExiting(s) \/ hook = Undefined THEN s ELSE NodeCaught(Call(s, hook, Undefined, args)).s
NodeIsHooked(s) == IF NodeState(s) = Absent THEN FALSE ELSE NodeState(s).async.isHooked
NodePromiseMade(s, promise) ==
  LET async == NodeState(s).async IN
  IF ~NodeIsHooked(s) THEN s ELSE NodePromiseHook(SetNode(s, [async |-> [async EXCEPT !.parent = Undefined]]), 1, <<promise, async.parent>>)
NodePromiseParent(s, c, parent) ==
  IF ~NodeIsHooked(s) \/ c # Intrinsic(s, "Promise") THEN s ELSE SetNode(s, [async |-> [NodeState(s).async EXCEPT !.parent = parent]])
\* An await makes a promise that nothing sees but the hooks.
NodeAwaitCapability(s, promise) ==
  IF ~NodeIsHooked(s) THEN Ok(s, Empty) ELSE NewPromiseCapability(NodePromiseParent(s, Intrinsic(s, "Promise"), promise), Intrinsic(s, "Promise"))
NodeSettled(s, promise) == IF NodeIsHooked(s) THEN NodePromiseHook(s, 4, <<promise>>) ELSE s
NodeFulfillPromise(s, promise, value) == SettlePromise(NodeSettled(s, promise), promise, "fulfilled", value)
NodeRejectPromise(s, promise, reason) ==
  LET r == SettlePromise(NodeSettled(s, promise), promise, "rejected", reason)
  IN IF Slots(s, promise).isHandled \/ NodeState(s) = Absent THEN r ELSE NodeTellRejection(r, promise, 0, reason)
NodeRunJob(s, job) ==
  LET owner == CASE job.kind = "thenable" -> job.promise
                 [] job.kind = "reaction" -> IF job.reaction.capability = Empty THEN Empty ELSE job.reaction.capability.promise
                 [] OTHER -> Empty
      isTold == IF NodeIsHooked(s) /\ owner # Empty THEN IsPromise(s, owner) ELSE FALSE
      ran == RunJob(NodePromiseHook(s, 2, <<owner>>), job)
  IN IF ~isTold THEN RunJob(s, job) ELSE [ran EXCEPT !.s = IF NodeIsHooked(ran.s) THEN NodePromiseHook(ran.s, 3, <<owner>>) ELSE ran.s]
Node_async_wrap_getPromiseHooks(s, this, a) == CreateArrayFromList(s, NodeState(s).async.promiseHooks)
Node_async_wrap_registerDestroyHook(s, this, a) == Ok(s, Undefined)
Node_async_wrap_queueDestroyAsyncId(s, this, a) == Ok(NodeEmitDestroy(s, a[1].value), Undefined)
\* The destroy hooks run later, in a native immediate, for all the ids that are waiting.
NodeEmitDestroy(s, id) ==
  LET async == NodeState(s).async
      s1 == IF async.destroyed = <<>> THEN NodeImmediate(s, [kind |-> "destroy"], FALSE) ELSE s
  IN IF NodeHookCount(s, NodeHookDestroy) = 0 THEN s ELSE SetNode(s1, [async |-> [async EXCEPT !.destroyed = Append(@, id)]])
NodeRunDestroy(s) ==
  LET ids == NodeState(s).async.destroyed
      s1 == SetNode(s, [async |-> [NodeState(s).async EXCEPT !.destroyed = <<>>]])
  IN WebFold(LAMBDA state, id : NodeCaught(Call(state, NodeState(state).async.hooks["destroy"], Undefined, <<Num(id)>>)).s, s1, ids)
\* An exception in a hook ends the process.
NodeCaught(r) == IF r.c.type = "throw" /\ ~IsExiting(r.s) THEN NodeUncaught(r.s, r.c.value, FALSE) ELSE r
NodeEmitHook(s, name, count, id) ==
  IF IsExiting(s) \/ NodeHookCount(s, count) = 0 THEN s ELSE NodeCaught(Call(s, NodeState(s).async.hooks[name], Undefined, <<Num(id)>>)).s

\* An object that has an async id of its own, [s, v], and its hook's init.
NodeWrap(s, nt, provider, slots) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [provider |-> provider, asyncId |-> OneNum, triggerId |-> PosZero, frame |-> s.contextFrame, isHandle |-> FALSE] @@ slots)
  IN IF IsAbrupt(made) THEN made ELSE Ok(NodeAsyncInit(made.s, Val(made), Val(made)), Val(made))
NodeAsyncInit(s, v, resource) ==
  LET id == NodeNewAsyncId(s)
      trigger == NodeTriggerId(s)
      s1 == SetSlots(id.s, v, [asyncId |-> id.v, triggerId |-> trigger, frame |-> s.contextFrame])
      s2 == IF SameValue(v, resource) THEN s1 ELSE SetV(s1, v, NodeSymbol("resource_symbol"), resource, v).s
      provider == Slots(s, v).provider
  IN IF NodeHookCount(s, NodeHookInit) = 0 THEN s2
     ELSE NodeCaught(Call(s2, NodeState(s).async.hooks["init"], resource, <<Num(id.v), Str(provider), Num(trigger), resource>>)).s
NodeAsync_getAsyncId(s, this, a) == Ok(s, Num(Slots(s, this).asyncId))
NodeAsync_getProviderType(s, this, a) == LET code == Get(s, NodeField(s, "async_wrap", N("Providers")), Str(Slots(s, this).provider)) IN code
NodeAsync_getAsyncContextFrameForDebuggingOnly(s, this, a) == Ok(s, NodeFrameValue(Slots(s, this).frame))
NodeAsync_asyncReset(s, this, a) ==
  LET resource == IF IsObject(Arg(a, 1)) THEN a[1] ELSE this
      s1 == IF NumLess(Slots(s, this).asyncId, PosZero) THEN s ELSE NodeEmitDestroy(s, Slots(s, this).asyncId)
  IN Ok(NodeAsyncInit(s1, this, resource), Undefined)

NodeFrameValue(frame) == IF frame = Empty THEN Undefined ELSE frame
Node_async_context_frame_getContinuationPreservedEmbedderData(s, this, a) == Ok(s, NodeFrameValue(s.contextFrame))
Node_async_context_frame_setContinuationPreservedEmbedderData(s, this, a) == Ok([s EXCEPT !.contextFrame = Arg(a, 1)], Undefined)

\* Calls a function from the event loop (MakeCallback), as a completion. An exception goes to the process's handlers here, and the ticks
\* and microtasks that it leaves run when the outermost call ends.
NodeCallFrom(s, resource, this, callback, args, id, trigger, frame) ==
  LET r == NodeCallTold(s, resource, this, callback, args, id, trigger, frame) IN IF IsAbrupt(r) THEN r ELSE IF Val(r) = Empty THEN Ok(r.s, Undefined) ELSE r
NodeEnterCall(s, resource, this, callback, args, id, trigger, frame) ==
  LET s1 == NodePushAsync(NodeDeepen([s EXCEPT !.contextFrame = frame], 1), id, trigger, resource)
      hooked == NodeHookCount(s, NodeHookBefore) + NodeHookCount(s, NodeHookAfter) + NodeHookCount(s, NodeHookResource) > 0
      trampoline == NodeState(s).async.trampoline
  IN IF hooked /\ trampoline # Absent THEN Call(s1, trampoline, this, <<Num(id), resource, callback>> \o args) ELSE Call(s1, callback, this, args)
\* The same call, whose value is Empty after an exception.
NodeCallTold(s, resource, this, callback, args, id, trigger, frame) ==
  LET outer == s.contextFrame
      r == NodeEnterCall(s, resource, this, callback, args, id, trigger, frame)
      failed == NodeCaught(r)
      left == NodePopAsync(r.s, id)
  IN IF IsExiting(r.s) THEN r
     ELSE IF IsAbrupt(r) THEN IF IsExiting(failed.s) THEN failed ELSE Ok(NodeAfterCall(NodeClearFailed(failed.s, outer)), Empty)
     ELSE [r EXCEPT !.s = NodeAfterCall([left EXCEPT !.contextFrame = outer])]
NodeClearFailed(s, frame) == [(IF NodeReadInt(s, NodeHooks(s), NodeHookStack) > 0 THEN NodeClearStack(s) ELSE s) EXCEPT !.contextFrame = frame]
NodeDeepen(s, by) == SetNode(s, [async |-> [NodeState(s).async EXCEPT !.depth = @ + by]])
\* A scope counts as open until its ticks ran, so a callback that one of them makes doesn't run more ticks.
NodeAfterCall(s) == NodeDeepen(IF IsExiting(s) \/ NodeState(s).async.depth > 1 THEN s ELSE NodeTicks(s), 0 - 1)
NodeTicks(s) ==
  LET info == NodeField(s, "task_queue", N("tickInfo"))
      s1 == IF NodeReadInt(s, info, 0) = 0 THEN RunJobs(s).s ELSE s
      r == Call(s1, NodeState(s).onTick, NodeState(s).process, <<>>)
  IN IF IsExiting(s1) \/ (NodeReadInt(s1, info, 0) = 0 /\ NodeReadInt(s1, info, 1) = 0) THEN s1 ELSE NodeCaught(r).s
\* Calls an object's own method by name or symbol, as AsyncWrap::MakeCallback does.
NodeCall(s, v, key, args) ==
  LET callback == Get(s, v, key)
      slots == Slots(s, v)
  IN IF IsAbrupt(callback) THEN NodeCaught(callback) ELSE IF ~IsCallable(s, Val(callback)) THEN Ok(callback.s, Undefined)
     ELSE NodeCallWith(callback.s, v, Val(callback), args)
NodeCallWith(s, v, callback, args) == LET slots == Slots(s, v) IN NodeCallFrom(s, v, v, callback, args, slots.asyncId, slots.triggerId, slots.frame)
\* Runs what a native immediate or another native callback does, and the ticks that follow.
NodeScoped(s, Do(_)) == NodeAfterCall(Do(NodeDeepen(s, 1)))
