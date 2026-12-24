\* Worker threads (node_worker.cc). A thread is a member of the state's family as a process is, with a loop, realms and Node state of its own. Its member has the number of the
\* process that it is in and its thread's number, and shares the process's files, descriptors and directory, and its environment where that is asked for.
\* The state's worker is what the thread knows of itself: [id, name, limits, isInternal, data, port], where data is the number of its port's data.
NodeMainWorker == [id |-> 0, name |-> <<>>, limits |-> Absent, isInternal |-> FALSE, data |-> Absent, port |-> Undefined]
NodeWorker(s) == NodeState(s).worker
NodeProcessOf(s) == NodeMember(s, NodeSelf(s)).process
NodeInThread(s) == NodeMember(s, NodeSelf(s)).thread # 0
NodeThreadsOf(s, n) == SelectSeq([i \in DOMAIN NodeState(s).family |-> i], LAMBDA i : NodeMember(s, i).thread # 0 /\ NodeMember(s, i).parent = n /\ NodeMember(s, i).state # "ended")
\* A process's exit code has a byte. A thread's has all of it.
NodeStatus(s, code) == IF NodeInThread(s) THEN code ELSE code % 256

NodeLimitsOf(s, limits) ==
  LET made == NodeTyped(s, "Float64Array", 4) IN [s |-> WebFold(LAMBDA state, i : NodeWrite(state, made.v, i - 1, limits[i]), made.s, <<1, 2, 3, 4>>), v |-> made.v]
NodeValue_worker_isMainThread(s) == [s |-> s, v |-> Bool(~NodeInThread(s))]
NodeValue_worker_ownsProcessState(s) == [s |-> s, v |-> Bool(~NodeInThread(s))]
NodeValue_worker_isInternalThread(s) == [s |-> s, v |-> Bool(NodeWorker(s).isInternal)]
NodeValue_worker_threadId(s) == [s |-> s, v |-> IntV(NodeWorker(s).id)]
NodeValue_worker_threadName(s) == [s |-> s, v |-> Str(NodeWorker(s).name)]
NodeValue_worker_resourceLimits(s) == IF NodeInThread(s) THEN NodeLimitsOf(s, NodeWorker(s).limits) ELSE [s |-> s, v |-> Undefined]
Node_worker_getEnvMessagePort(s, this, a) == Ok(s, NodeWorker(s).port)

\* A Worker: thread is its member's number, 0 before it starts and after it ends.
NodeBases_worker_Worker == <<"Async">>
Node_worker_Worker_new(s, nt, a) ==
  LET address == IF Arg(a, 1) \in {Undefined, Null} THEN Ok(s, EmptyStr) ELSE ToStr(s, a[1])
      name == IF Arg(a, 7) \in {Undefined, Null} THEN Ok(address.s, EmptyStr) ELSE ToStr(address.s, a[7])
      isOwn == IsObject(Arg(a, 2))
      env == IF isOwn THEN NodeEnvOf(name.s, a[2]) ELSE [s |-> name.s, list |-> NodeState(s).env]
      told == NodeTexts(env.s, IF IsObject(Arg(a, 3)) THEN a[3] ELSE Undefined)
      isAsked == told.texts # Absent
      options == NodeWorkerOptions(s, env.list, IF isAsked THEN told.texts ELSE NodeState(s).execArgv, isOwn, isAsked)
      made == NodeWrap(told.s, nt, N("WORKER"), [thread |-> 0, isReferenced |-> TRUE, limits |-> [i \in 1 .. 4 |-> NodeRead(s, a[4], i - 1)], worker |-> Absent, fields |-> Absent])
      ours == NodeNewPort(made.s, Absent)
      this == Val(made)
      theirs == Len(NodeState(ours.s).ports) + 1
      s1 == SetNode(ours.s, [ports |-> Append(NodeState(ours.s).ports, [owner |-> Absent, queue |-> <<>>, group |-> 0])])
      s2 == NodeEntangle(s1, <<>>, <<Slots(s1, Val(ours)).port, theirs>>)
      id == NodeMember(s2, NodeProcessOf(s2)).threads + 1
      s3 == NodeSetMember(s2, NodeProcessOf(s2), [threads |-> id])
      worker == [id |-> id, name |-> Val(name).value, limits |-> <<>>, isInternal |-> NodeIsTrue(Arg(a, 6)), data |-> theirs, port |-> Undefined]
      fields == [extraFile |-> NodeState(s).extraFile, loads |-> NodeState(s).loads, env |-> env.list, envOf |-> IF Arg(a, 2) = Undefined THEN NodeState(s).envOf ELSE Absent, argv |-> <<NodeExecPath>>, execArgv |-> options.used, flags |-> options.flags, main |-> N("internal/main/worker_thread")]
      told1 == NodeListOf(told.s, options.refused)
      s4 == NodeGive(SetSlots(s3, this, [worker |-> worker, fields |-> fields]), this, <<<<N("messagePort"), Val(ours)>>, <<N("threadId"), IntV(id)>>, <<N("threadName"), Str(worker.name)>>>>)
      bare == NodeWrap(told1.s, nt, N("WORKER"), [thread |-> 0, isReferenced |-> TRUE, limits |-> <<0, 0, 0, 0>>, worker |-> Absent, fields |-> Absent])
  IN IF IsAbrupt(address) THEN address ELSE IF IsAbrupt(name) THEN name ELSE IF IsAbrupt(made) THEN made
     ELSE IF options.refused # <<>> THEN Ok(NodeSet(bare.s, Val(bare), IF options.isEnv THEN N("invalidNodeOptions") ELSE N("invalidExecArgv"), Val(told1)), Val(bare))
     ELSE IF IsAbrupt(ours) THEN ours ELSE Ok(s4, this)
NodeEnvOf(s, v) ==
  LET keys == Val(EnumerableOwnProperties(s, v, "key"))
      Step(got, key) == LET text == ToStr(got.s, Val(Get(got.s, v, key))) IN [s |-> text.s, list |-> Append(got.list, <<key.value, Val(text).value>>)]
  IN WebFold(Step, [s |-> s, list |-> <<>>], keys)
\* The flags of a thread's own: [flags, used, refused, isEnv]. Options of the whole process can't be among those that the program gives.
NodeWorkerOptions(s, env, args, isOwn, isAsked) ==
  LET Given(list) == LET found == SelectSeq(list, LAMBDA pair : pair[1] = N("NODE_OPTIONS")) IN IF found = <<>> THEN <<>> ELSE found[1][2]
      first == NodeReadArgs(SelectSeq(WebSplitOn(Given(env), 32), LAMBDA one : one # <<>>))
      second == NodeReadArgs(args)
      isSame == Given(env) = Given(NodeState(s).env)
      wrong == SelectSeq(args, LAMBDA one : IF one = <<>> THEN FALSE ELSE NodeIsProcessFlag(one))
      misplaced == SelectSeq(WebSplitOn(Given(env), 32), LAMBDA one : IF one = <<>> THEN FALSE ELSE NodeIsProcessFlag(one))
      Bare(text) == IF FetchStarts(text, N("bad option: ")) THEN WebFrom(text, 13) ELSE text
      Refuse(list, isEnv) == [flags |-> <<>>, used |-> <<>>, refused |-> list, isEnv |-> isEnv]
  IN IF ~isOwn /\ ~isAsked THEN [flags |-> NodeState(s).flags, used |-> args, refused |-> <<>>, isEnv |-> FALSE]
     ELSE IF isOwn /\ first.refusal # <<>> THEN Refuse(<<Bare(first.refusal)>>, TRUE) ELSE IF isOwn /\ ~isSame /\ misplaced # <<>> THEN Refuse(misplaced, TRUE)
     ELSE IF isAsked /\ second.refusal # <<>> THEN Refuse(<<Bare(second.refusal)>>, FALSE) ELSE IF isAsked /\ wrong # <<>> THEN Refuse(wrong, FALSE)
     ELSE [flags |-> first.flags \o second.flags \o SelectSeq(NodeState(s).flags, NodeIsEngineFlag), used |-> args, refused |-> <<>>, isEnv |-> FALSE]
\* The options of node_options.cc's PerProcessOptions and V8's own.
NodeProcessFlags ==
  {N("--title"), N("--trace-event-categories"), N("--trace-event-file-pattern"), N("--max-http-header-size"), N("--v8-pool-size"), N("--zero-fill-buffers"), N("--debug-arraybuffer-allocations"), N("--disable-proto"),
   N("--node-snapshot"), N("--security-revert"), N("--completion-bash"), N("--help"), N("--version"), N("--v8-options"), N("--icu-data-dir"), N("--openssl-config"), N("--tls-cipher-list"), N("--use-openssl-ca"),
   N("--use-bundled-ca"), N("--use-system-ca"), N("--enable-fips"), N("--force-fips"), N("--secure-heap"), N("--secure-heap-min"), N("--openssl-legacy-provider"), N("--openssl-shared-config"), N("--force-context-aware"),
   N("--report-on-signal"), N("--trace-sigint"), N("--disable-wasm-trap-handler"), N("--use-largepages"), N("--build-snapshot"), N("--run")}
NodeIsProcessFlag(text) ==
  SubSeq(text, 1, WebFirstOf(text, {61}, 1) - 1) \in NodeProcessFlags \/ NodeIsEngineFlag(text)
\* V8's flags, which every thread of a process shares.
NodeIsEngineFlag(text) == SubSeq(text, 1, WebFirstOf(text, {61}, 1) - 1) \in NodeEngineFlags
Node_worker_Worker_startThread(s, this, a) ==
  LET slots == Slots(s, this)
      node == NodeState(s)
      limits == NodeRunningLimits(slots.limits)
      made == NodeAddMember(s, this, <<>>, [worker |-> [slots.worker EXCEPT !.limits = limits], std |-> node.std] @@ slots.fields)
      s1 == NodeSetMember(made.s, made.n, [process |-> NodeProcessOf(s), thread |-> slots.worker.id])
      s2 == IF slots.isReferenced THEN SetNode(s1, [requests |-> NodeState(s1).requests + 1]) ELSE s1
  IN Ok(SetSlots(s2, this, [thread |-> made.n, limits |-> [slots.limits EXCEPT ![4] = limits[4]]]), Undefined)
\* A thread that has no environment yet ends without a code of its own.
Node_worker_Worker_stopThread(s, this, a) ==
  LET n == Slots(s, this).thread IN IF n = 0 THEN Ok(s, Undefined) ELSE Ok(NodeStopThread(s, n, IF NodeMember(s, n).state = "new" THEN 0 ELSE 1), Undefined)
NodeStopThread(s, n, code) == IF NodeMember(s, n).state = "ended" THEN s ELSE NodeSwitch(NodeFinish(NodeSwitch(s, n), code, 0), NodeSelf(s))
NodeHoldThread(s, this, isReferenced) ==
  LET slots == Slots(s, this) IN IF slots.isReferenced = isReferenced \/ slots.thread = 0 THEN s
  ELSE SetNode(SetSlots(s, this, [isReferenced |-> isReferenced]), [requests |-> NodeState(s).requests + (IF isReferenced THEN 1 ELSE 0 - 1)])
Node_worker_Worker_ref(s, this, a) == Ok(NodeHoldThread(s, this, TRUE), Undefined)
Node_worker_Worker_unref(s, this, a) == Ok(NodeHoldThread(s, this, FALSE), Undefined)
\* Node deletes its side of a worker once the callback of its exit returns.
Node_worker_Worker_hasRef(s, this, a) == LET slots == Slots(s, this) IN Ok(s, IF slots.isReferenced = Absent THEN Undefined ELSE Bool(slots.isReferenced))
\* The thread fills in the limits that weren't given once it runs.
Node_worker_Worker_getResourceLimits(s, this, a) ==
  LET slots == Slots(s, this)
      made == NodeLimitsOf(s, IF NodeHasLoop(s, slots.thread) THEN NodeRunningLimits(slots.limits) ELSE slots.limits)
  IN Ok(made.s, made.v)
NodeRunningLimits(limits) == LET Limit(i, default) == IF NumLess(PosZero, limits[i]) THEN limits[i] ELSE NumFromInt(default) IN <<Limit(1, 96), Limit(2, 4096), Limit(3, 0), Limit(4, 4)>>
NodeHasLoop(s, n) == IF n = 0 THEN FALSE ELSE NodeMember(s, n).state \notin {"new", "ended"}
Node_worker_Worker_loopStartTime(s, this, a) == Ok(s, IF NodeHasLoop(s, Slots(s, this).thread) THEN IntV(NodeMember(s, Slots(s, this).thread).since) ELSE IntV(0 - 1))
Node_worker_Worker_loopIdleTime(s, this, a) == Ok(s, IF NodeHasLoop(s, Slots(s, this).thread) THEN IntV(0) ELSE IntV(0 - 1))
\* The parent joins the thread and hears its exit code, and the error where the thread couldn't run.
Node_worker_Worker_cpuUsage(s, this, a) ==
  LET made == NodeWrap(s, Intrinsic(s, "Object"), N("WORKERCPUUSAGE"), <<>>)
  IN IF ~NodeHasLoop(s, Slots(s, this).thread) THEN Ok(s, Undefined) ELSE Ok(NodeLater(made.s, 0, [kind |-> "cpuUsage", taker |-> Val(made)]), Val(made))
NodeTellUsage(s, taker) ==
  LET s1 == WebClockTick(s)
      usage == NodeBare(s1, <<<<SV("user"), IntV(NodeSpentTime(s1))>>, <<SV("system"), IntV(8000)>>>>)
  IN NodeCall(usage.s, taker, SV("ondone"), <<Null, Val(usage)>>).s
NodeRunThreadExit(s, task) ==
  LET this == task.handle
      s1 == IF Slots(s, this).isReferenced THEN SetNode(s, [requests |-> NodeState(s).requests - 1]) ELSE s
      s2 == NodeSet(SetSlots(s1, this, [thread |-> 0]), this, N("messagePort"), Undefined)
  IN SetSlots(NodeCall(s2, this, SV("onexit"), <<IntV(task.code), Null, Null>>).s, this, [isReferenced |-> Absent])

\* A SharedArrayBuffer that a message brings has the block of the one that was sent, its owner.
NodeOwnerOf(s, b) == LET slots == O(s, b).slots IN IF "owner" \in DOMAIN slots THEN slots.owner ELSE b
NodeBlock(s, b) == O(s, NodeOwnerOf(s, b)).slots.data
NodeSetBlock(s, b, block) == LET owner == NodeOwnerOf(s, b) IN SetO(s, owner, [O(s, owner) EXCEPT !.slots.data = block])
NodeShareBuffer(s, owner) ==
  Alloc(s, MakeObject(Intrinsic(s, "SharedArrayBufferPrototype"), "arrayBuffer", [data |-> ZeroBlock(0), owner |-> owner, detached |-> FALSE, immutable |-> FALSE, shared |-> TRUE, max |-> O(s, owner).slots.max]))
\* Atomics.wait stops its thread, which the member's waits tells: [buffer, byteIndex], or Absent once another thread wakes it.
NodeBlockWaiter(s, buffer, byteIndex, isInfinite, deadline) ==
  LET n == NodeSelf(s)
      until == IF isInfinite THEN Absent ELSE NodeAfter(s, NumToSmallInt(MathCeil(NumSub(deadline, SystemTime(s)))))
      s1 == NodeSetMember(s, n, [state |-> "blocked", next |-> until, waits |-> [buffer |-> NodeOwnerOf(s, buffer), byteIndex |-> byteIndex]])
      waited == NodeAwaitWake(s1, until)
      isWoken == NodeMember(waited, n).waits = Absent
      s2 == NodeSetMember(waited, n, [state |-> "running", next |-> Absent, waits |-> Absent])
  IN IF ~NodeHasFamily(s) THEN IF isInfinite THEN Assert(FALSE, "tla-ts can't end a wait that no other thread can wake") ELSE Ok(PassTime(s, deadline), SV("timed-out"))
     ELSE IF NodeMember(waited, n).state = "ended" THEN Exited(NodeExit(waited, 0)) ELSE Ok(s2, IF isWoken THEN SV("ok") ELSE SV("timed-out"))
NodeAwaitWake(s, until) ==
  LET n == NodeSelf(s)
      IsDone(state) == NodeMember(state, n).waits = Absent \/ NodeMember(state, n).state = "ended" \/ (IF until = Absent THEN FALSE ELSE NodeNow(state) >= until)
      visited == NodeVisit(s)
  IN IF IsDone(s) THEN s ELSE IF IsDone(visited) THEN visited ELSE NodeAwaitWake(NodeSettle(visited), until)
\* The threads that wait on a location wake first, then the asynchronous waits of this thread and of the others. V8 settles those in a task of their thread.
NodeNotifyWaiters(s, buffer, byteIndex, limit) ==
  LET family == NodeState(s).family
      place == [buffer |-> buffer, byteIndex |-> byteIndex]
      self == NodeSelf(s)
      blocked == SelectSeq([n \in DOMAIN family |-> n], LAMBDA n : family[n].waits = place)
      Waiting(list, n) == [i \in DOMAIN SelectSeq(list, LAMBDA w : NodeIsAt(w, place)) |-> [thread |-> n, waiter |-> SelectSeq(list, LAMBDA w : NodeIsAt(w, place))[i]]]
      theirs == ConcatMap([n \in DOMAIN family |-> n], LAMBDA n : IF n = self \/ family[n].held = Absent \/ family[n].state = "ended" THEN <<>> ELSE Waiting(family[n].held.waiters, n))
      waiting == Waiting(s.waiters, self) \o theirs
      most == Len(blocked) + Len(waiting)
      count == IF limit.neg THEN 0 ELSE IF NumLess(limit, NumFromInt(most)) THEN NumToSmallInt(limit) ELSE most
      first == IF count < Len(blocked) THEN count ELSE Len(blocked)
      Wake(state, one) ==
        LET left == IF one.thread = self THEN [state EXCEPT !.waiters = SelectSeq(@, LAMBDA w : w # one.waiter)]
                    ELSE NodeSetMember(state, one.thread, [held |-> [NodeMember(state, one.thread).held EXCEPT !.waiters = SelectSeq(@, LAMBDA w : w # one.waiter)]])
        IN NodeTellProcess(left, one.thread, [kind |-> "woken", waiter |-> one.waiter, outcome |-> SV("ok")])
  IN [s |-> WebFold(Wake, WebFold(LAMBDA state, n : NodeSetMember(state, n, [waits |-> Absent]), s, SubSeq(blocked, 1, first)), SubSeq(waiting, 1, count - first)), count |-> count]
NodeIsAt(waiter, place) == waiter.buffer = place.buffer /\ waiter.byteIndex = place.byteIndex
NodeTimesOutWaits(s) == FALSE
NodeRunWoken(s, task) == NodeAfterCall(ResolveWaiters(NodeDeepen([s EXCEPT !.contextFrame = Undefined], 1), <<task.waiter>>, task.outcome))
\* The asynchronous waits that time out, whose timers don't keep the loop alive.
NodeWaitEnd(s, waiter) == NodeAfter(s, NumToSmallInt(MathCeil(NumSub(waiter.deadline, SystemTime(s)))))
NodeWaitEnds(s) == {NodeWaitEnd(s, s.waiters[i]) : i \in {n \in DOMAIN s.waiters : s.waiters[n].deadline # Empty}}
NodeTimeOutWaits(s) ==
  LET late == SelectSeq(s.waiters, LAMBDA w : IF w.deadline = Empty THEN FALSE ELSE NodeWaitEnd(s, w) <= NodeNow(s))
      Step(state, w) == IF IsExiting(state) THEN state ELSE NodeRunWoken([state EXCEPT !.waiters = SelectSeq(@, LAMBDA one : one # w)], [waiter |-> w, outcome |-> SV("timed-out")])
  IN IF s.waiters = <<>> THEN s ELSE WebFold(Step, s, late)
