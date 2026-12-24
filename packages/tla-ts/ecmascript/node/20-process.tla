\* The process: its object (node_process_object.cc), start (node_realm.cc, node.cc), event loop (env.cc, libuv's uv_run) and end.
NodeStart ==
  [bindings |-> <<>>, process |-> Null, primordials |-> Null, exports |-> Null, contexts |-> <<>>, async |-> NodeAsyncAgent, onTick |-> Absent, onRejection |-> Absent, onImmediate |-> Absent, onTimers |-> Absent,
   loaders |-> <<>>, callbacks |-> [none |-> Undefined], timer |-> [at |-> Absent, isReferenced |-> TRUE], isWaiting |-> FALSE, immediates |-> <<>>, work |-> <<>>, told |-> Absent, runs |-> <<>>, stuck |-> Absent, isPolling |-> FALSE, closing |-> <<>>, handles |-> {}, requests |-> 0, sockets |-> <<>>, std |-> [fd \in 0 .. 2 |-> fd], self |-> 1, family |-> <<NodeMemberStart>>, flags |-> <<>>, main |-> N("internal/main/run_main_module"), answer |-> Absent, lists |-> <<>>, parses |-> 0, pending |-> <<>>, ports |-> <<>>, groups |-> <<>>, spent |-> 0, envObject |-> Null,
   fips |-> 0, hasSslError |-> FALSE, roots |-> Absent, extra |-> Absent, extraFile |-> <<>>, loads |-> {}, written |-> [out |-> <<>>, err |-> <<>>], ticks |-> 0, title |-> N("node"), debugPort |-> 9229, directory |-> N("/"), umask |-> 18, files |-> <<>>, opened |-> <<>>, options |-> [none |-> Undefined], argv |-> <<>>, execArgv |-> <<>>, env |-> <<>>,
   bufferPrototype |-> Null, exit |-> Null, isDetaching |-> FALSE, stdin |-> <<>>, loops |-> 0, priority |-> 0, report |-> [none |-> Undefined], silent |-> {}, naming |-> Absent, names |-> <<>>, worker |-> NodeMainWorker, envOf |-> 1]
NodeMemberStart == [state |-> "running", held |-> Absent, parent |-> 0, handle |-> Absent, wakes |-> <<>>, next |-> Absent, code |-> 0, signal |-> 0, links |-> <<>>, tool |-> Absent, process |-> 1, thread |-> 0, threads |-> 0, common |-> Absent, env |-> Absent, waits |-> Absent, since |-> 0, shared |-> Absent]
NodeRealmState ==
  LET s0 == InitialState
      agent == MakeObject(Null, "cell", [node |-> NodeStart] @@ WebAgentStart @@ WebPageStart)
      realm == s0.realm @@ [WebAgent |-> s0.objs.size + 1]
      s1 == [s0 EXCEPT !.objs = HeapAppend(@, agent), !.realm = realm, !.realms[1].intrinsics = realm, !.syms = @ \o [i \in DOMAIN NodeSymbolTexts |-> Str(NodeSymbolTexts[i])]]
      global == Intrinsic(s1, "GlobalObject")
  IN NodeErrorStart(SetO(s1, global, DropProp(O(s1, global), SV("setTimeout"))))
NodeInitialState == NodeRealmState

\* The process object, whose class no script can name.
NodeProcessObject(s) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"WebNodeHost", "process">>, 0, N("process"), TRUE, Empty, s.realmId))
      prototype == Alloc(f.s, PutProp(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(f.v, TRUE, FALSE, TRUE)))
      fields == NodeTyped(SetO(prototype.s, f.v, PutProp(O(prototype.s, f.v), SV("prototype"), DataDesc(prototype.v, TRUE, FALSE, FALSE))), "Int32Array", 3)
      versions == NodeFixed(fields.s, NodeVersions)
      release == NodeFixed(versions.s, NodeRelease)
      raw == NodeFunction(release.s, <<"WebNode_process_methods", "_rawDebug">>, SV("_rawDebug"), 0)
      Fixed(o, key, v) == PutProp(o, key, DataDesc(v, FALSE, TRUE, FALSE))
      bare == PutProp(MakeObject(prototype.v, "ordinary", [none |-> TRUE]), NodeSymbol("exit_info_private_symbol"), DataDesc(fields.v, TRUE, FALSE, TRUE))
      named == Fixed(Fixed(Fixed(Fixed(Fixed(bare, SV("version"), Str(NodeVersionText)), SV("versions"), versions.v), SV("arch"), Str(NodeArch)), SV("platform"), Str(NodePlatform)), SV("release"), release.v)
      made == Alloc(raw.s, PutProp(named, SV("_rawDebug"), DataDesc(raw.v, TRUE, TRUE, TRUE)))
  IN SetNode(made.s, [process |-> made.v, exit |-> fields.v])
NodeFixed(s, pairs) ==
  Alloc(s, WebFold(LAMBDA o, pair : PutProp(o, pair[1], DataDesc(pair[2], FALSE, TRUE, FALSE)), MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), pairs))
Node_process_methods_patchProcessObject(s, this, a) ==
  LET process == a[1]
      node == NodeState(s)
      argv == NodeListOf(s, node.argv)
      execArgv == NodeListOf(argv.s, node.execArgv)
      s1 == NodeSet(NodeSet(execArgv.s, process, N("argv"), Val(argv)), process, N("execArgv"), Val(execArgv))
      s2 == NodeSet(s1, process, N("execPath"), Str(NodeExecPath))
      versions == NodeFixed(s2, NodeVersions)
      native == NodeNative(NodeNative(NodeNative(versions.s, process, "title", N("title")), process, "ppid", N("ppid")), process, "debugPort", N("debugPort"))
      o == O(native, process)
  IN Ok(SetO(native, process, PutProp(PutProp(o, SV("pid"), DataDesc(IntV(NodePidOf(NodeProcessOf(s))), FALSE, TRUE, FALSE)), SV("versions"), DataDesc(versions.v, FALSE, TRUE, FALSE))), Undefined)
NodeExecPath == N("/usr/local/bin/node")
NodeCallDepth == 8000
NodePid == 4242
NodeNative(s, process, name, units) ==
  LET get == NodeFunction(s, <<"WebNodeProcess", name>>, Str(units), 0)
      set == NodeFunction(get.s, <<"WebNodeProcess", name \o "=">>, Str(units), 1)
  IN SetO(set.s, process, PutProp(O(set.s, process), Str(units), AccessorDesc(get.v, set.v, TRUE, TRUE)))
WebNodeProcessBuiltin(s, f, m, this, a, nt) ==
  CASE m = "title" -> Ok(s, Str(NodeState(s).title))
    [] m \in {"title=", "ppid=", "debugPort="} /\ (m = "ppid=" \/ NodeInThread(s)) ->
         DefinePropertyOrThrow(s, this, CASE m = "title=" -> SV("title") [] m = "ppid=" -> SV("ppid") [] OTHER -> SV("debugPort"), DataDesc(a[1], TRUE, TRUE, TRUE))
    [] m = "debugPort=" ->
         LET port == ToInt32(s, a[1])
             n == NumToInt(Val(port).value)
         IN IF IsAbrupt(port) THEN port ELSE IF (n # 0 /\ n < 1024) \/ n > 65535 THEN NodeThrow(port.s, "RangeError", N("ERR_OUT_OF_RANGE"), N("process.debugPort must be 0 or in range 1024 to 65535"))
            ELSE Ok(SetNode(port.s, [debugPort |-> n]), Undefined)
    [] m = "title=" -> LET text == ToStr(s, a[1]) IN IF IsAbrupt(text) THEN text ELSE Ok(SetNode(text.s, [title |-> Val(text).value]), Undefined)
    [] m = "ppid" -> Ok(s, IntV(NodeParentPid(s)))
    [] m = "debugPort" -> Ok(s, IntV(NodeState(s).debugPort))
    [] OTHER -> Ok(s, Undefined)

\* Runs one of the library's files, whose script gives the function that the file is the body of.
NodeCompile(s, address) ==
  LET resource == WebResource(address) IN
  IF resource = Absent THEN NodeStopFile(address) ELSE WebRunScript(IF FetchStarts(address, N("code:")) THEN NodeNaming(s, NodeSymbol("vm_dynamic_import_default_internal"), WebFrom(address, 6), 0, 0, Len(NodeWrapped(NodeModuleParams, <<>>)) - 3, Absent) ELSE s, resource.code)
NodeRunFile(s, id, args) ==
  LET f == NodeCompile(s, N("node:") \o id) IN IF IsAbrupt(f) THEN f ELSE Call(f.s, Val(f), Undefined, args)
NodeSteps(r, Steps, i) == IF IsAbrupt(r) \/ i > Len(Steps) THEN r ELSE NodeSteps(NodeRunFile(r.s, Steps[i][1], Steps[i][2]), Steps, i + 1)
Node_builtins_compileFunction(s, this, a) == NodeCompile(s, N("node:") \o a[1].value)
Node_builtins_setInternalLoaders(s, this, a) == Ok(SetNode(s, [loaders |-> <<a[1], a[2]>>]), Undefined)
Node_builtins_hasCachedBuiltins(s, this, a) == Ok(s, True)
NodeStrings(s, units) == LET list == NodeListOf(s, units) IN [s |-> list.s, v |-> Val(list)]

\* Starts Node with the options, arguments, environment and files that the program has, and runs its main file.
\* The engine's gc with --expose-gc. What nothing reaches stays for a weak reference to find, as an engine may leave it.
NodeExposeGc(s) ==
  LET made == NodeFunction(s, <<"WebNodeHost", "gc">>, SV("gc"), 0)
      global == Intrinsic(s, "GlobalObject")
  IN SetO(made.s, global, PutProp(O(made.s, global), SV("gc"), DataDesc(made.v, TRUE, TRUE, FALSE)))
\* The members of array buffers that V8 has behind --js-immutable-arraybuffer.
NodeExposeImmutable(s) ==
  LET get == CreateBuiltinFunction(s, <<"ArrayBuffer", "immutable">>, 0, N("get immutable"), Empty)
      transfer == NodeFunction(get.s, <<"ArrayBuffer", "transferToImmutable">>, SV("transferToImmutable"), 0)
      slice == NodeFunction(transfer.s, <<"ArrayBuffer", "sliceToImmutable">>, SV("sliceToImmutable"), 2)
      prototype == Intrinsic(s, "ArrayBufferPrototype")
      Method(v) == DataDesc(v, TRUE, FALSE, TRUE)
      shown == PutProp(O(slice.s, prototype), SV("immutable"), AccessorDesc(Val(get), Undefined, FALSE, TRUE))
  IN SetO(slice.s, prototype, PutProp(PutProp(shown, SV("transferToImmutable"), Method(transfer.v)), SV("sliceToImmutable"), Method(slice.v)))
NodeCollect(s, options) ==
  LET execution == IF IsObject(options) THEN Get(s, options, SV("execution")) ELSE Ok(s, Undefined)
      promise == StreamResolved(execution.s, Undefined)
  IN IF IsAbrupt(execution) THEN execution ELSE IF Val(execution) = SV("async") THEN Ok(promise.s, promise.v) ELSE Ok(execution.s, Undefined)
NodeRunPage(s, url, markup) ==
  LET main == markup.text
      given == NodeProgram
      s0 == SetNode(s, [argv |-> <<N("node"), main>> \o given.args, execArgv |-> given.flags, flags |-> NodeReadArgs(given.flags).flags, title |-> NodeTitleOf(NodeReadArgs(given.flags).flags), env |-> given.env, directory |-> given.directory, files |-> NodeTree(s, given)])
      booted == NodeBoot(s0)
      ended == IF IsExiting(booted.s) THEN booted.s ELSE NodeSpin(booted.s)
  IN IF IsAbrupt(booted) /\ ~IsExiting(booted.s) THEN booted ELSE Ok(ended, Undefined)
\* Starts the process and runs its main script, up to its event loop.
NodeBoot(s) ==
  LET answer == NodeState(s).answer
      file == NodeEnvGet(s, N("NODE_EXTRA_CA_CERTS"))
      s0 == IF file = Absent \/ NodeInThread(s) THEN s ELSE SetNode(s, [extraFile |-> file])
      exposed == IF NodeHasEngineFlag(s0, N("--expose-gc")) THEN NodeExposeGc(s0) ELSE s0
      s1 == NodeProcessObject(IF NodeHasEngineFlag(s0, N("--js-immutable-arraybuffer")) THEN NodeExposeImmutable(exposed) ELSE exposed)
      objects == NodeBare(s1, <<>>)
      exports == NodeBare(objects.s, <<>>)
      util == NodeBinding(exports.s, SV("util"))
      symbols == NodeBinding(util.s, SV("symbols"))
      private == NodeField(symbols.s, "util", N("privateSymbols"))
      primordials == Val(objects)
      s2 == SetNode(NodeSet(symbols.s, Val(exports), N("primordials"), primordials), [primordials |-> primordials, exports |-> Val(exports)])
      contextual == <<Val(exports), primordials, private, Val(symbols)>>
      started == NodeSteps(Ok(s2, Undefined), <<<<N("internal/per_context/primordials"), contextual>>, <<N("internal/per_context/domexception"), contextual>>, <<N("internal/per_context/messageport"), contextual>>>>, 1)
      linked == NodeFunction(started.s, <<"WebNodeHost", "getLinkedBinding">>, SV("getLinkedBinding"), 1)
      internal == NodeFunction(linked.s, <<"WebNodeHost", "getInternalBinding">>, SV("getInternalBinding"), 1)
      process == NodeState(s1).process
      realm == NodeRunFile(internal.s, N("internal/bootstrap/realm"), <<process, linked.v, internal.v, primordials>>)
      loaders == NodeState(realm.s).loaders
      rest == <<process, loaders[2], loaders[1], primordials>>
      booted == NodeSteps(realm, <<<<N("internal/bootstrap/node"), rest>>, <<N("internal/bootstrap/web/exposed-wildcard"), rest>>, <<N("internal/bootstrap/web/exposed-window-or-worker"), rest>>,
                                   <<IF NodeInThread(s0) THEN N("internal/bootstrap/switches/is_not_main_thread") ELSE N("internal/bootstrap/switches/is_main_thread"), rest>>,
                                   <<IF NodeInThread(s0) THEN N("internal/bootstrap/switches/does_not_own_process_state") ELSE N("internal/bootstrap/switches/does_own_process_state"), rest>>>>, 1)
      port == NodeNewPort(booted.s, NodeWorker(s0).data)
      env == NodeEnvironment(IF NodeInThread(s0) THEN SetNode(port.s, [worker |-> [NodeWorker(s0) EXCEPT !.port = Val(port)]]) ELSE booted.s)
      ready == SetNode(NodeSet(env.s, process, N("env"), env.v), [envObject |-> env.v])
      ran == NodeMain(ready, rest)
  IN IF answer # Absent THEN Ok(NodeExit(NodePrint(s0, answer.fd, WebUtf8Encode(answer.text)), answer.code), Undefined)
     ELSE IF IsAbrupt(started) THEN started ELSE IF IsAbrupt(realm) THEN realm ELSE IF IsAbrupt(booted) THEN booted ELSE Ok(ran, Undefined)
NodeMain(s, args) ==
  LET inside == NodePushAsync(NodeDeepen(s, 1), OneNum, PosZero, NodeState(s).process)
      ran == NodeCaught(NodeRunFile(inside, NodeState(s).main, args))
  IN IF IsExiting(ran.s) THEN ran.s ELSE NodeAfterCall(NodeClearStack(ran.s))
\* What the runner reads when the process has ended.
NodeProgramEnd(r) == IF IsExiting(r.s) THEN Ok(r.s, Undefined) ELSE r
NodeReport(s) ==
  [code |-> IF s.exitCode = Empty THEN Absent ELSE s.exitCode, out |-> NodeState(s).written.out, err |-> NodeState(s).written.err]

\* The exit code: an array [exiting, code, hasCode] that the library shares.
NodeExitCode(s, default) == IF NodeReadInt(s, NodeState(s).exit, 2) = 0 THEN default ELSE NodeReadInt(s, NodeState(s).exit, 1)
NodeExit(s, code) == [s EXCEPT !.exitCode = code]
Node_process_methods_reallyExit(s, this, a) ==
  LET code == IF NodeIsGiven(a, 1) THEN NodeInt(a[1]) ELSE NodeExitCode(s, 0) IN
  Exited(NodeExit(IF NodeFlag(s, N("--trace-exit")) = True THEN NodeTraceExit(s, code) ELSE s, NodeStatus(s, code)))
\* What --trace-exit writes (env.cc, Environment::Exit, and node_errors.cc, PrintStackTrace).
NodeTraceExit(s, code) ==
  LET thread == IF NodeInThread(s) THEN N(", thread:") \o IntUnits(NodeWorker(s).id) ELSE <<>>
      frames == SelectSeq(NodeHere(s, 10), LAMBDA frame : frame.kind \in {"function", "top"} /\ frame.pos # <<>>)
      Line(frame) ==
        LET name == IF frame.kind = "top" THEN <<>> ELSE FunctionName(s, frame.f)
            place == NodeFrameLocation(s, frame.pos)
        IN N("    at ") \o (IF name = <<>> THEN place ELSE name \o N(" (") \o place \o N(")")) \o <<10>>
      text == N("(node:") \o IntUnits(NodePidOf(NodeProcessOf(s))) \o thread \o N(") WARNING: Exited the environment with code ") \o IntUnits(code) \o <<10>> \o JoinUnits([i \in DOMAIN frames |-> Line(frames[i])], <<>>) \o <<10>>
  IN NodePrint(s, 2, NodeBytesOf(text, NodeUtf8))

\* An exception that nothing caught (node_errors.cc, TriggerUncaughtException), as a completion.
NodeUncaught(s, v, isPromise) ==
  LET process == NodeState(s).process
      handler == Get(s, process, SV("_fatalException"))
      r == Call(handler.s, Val(handler), process, <<v, Bool(isPromise)>>)
  IN IF process = Null THEN ThrowValue(s, v)
     ELSE IF ~IsCallable(handler.s, Val(handler)) THEN Exited(NodeExit(NodeReportFatal(s, v), 6))
     ELSE IF IsExiting(r.s) THEN Exited(r.s)
     ELSE IF IsAbrupt(r) THEN Exited(NodeExit(NodeReportFatal(r.s, r.c.value), 7))
     ELSE IF Val(r) # False THEN Ok(r.s, Undefined)
     ELSE LET told == NodeReportFatal(r.s, v) IN Exited(NodeExit(told, NodeExitCode(told, 1)))
Node_errors_triggerUncaughtException(s, this, a) == NodeUncaught(s, a[1], NodeIsTrue(Arg(a, 2)))
\* The text of a fatal exception (PrintException, ReportFatalException), without the line of source that Node shows above it.
NodeReportFatal(s, v) ==
  LET stack == IF IsObject(v) THEN Get(s, v, SV("stack")) ELSE Ok(s, Undefined)
      isStacked == ~IsAbrupt(stack) /\ IsString(Val(stack))
      text == IF isStacked THEN stack ELSE NodeFatalText(stack.s, v)
      hint == IF isStacked THEN <<>> ELSE N("(Use `node --trace-uncaught ...` to show where the exception was thrown)") \o <<10>>
  IN NodePrint(text.s, 2, WebUtf8Encode(Val(text).value \o <<10>> \o hint \o <<10>> \o N("Node.js ") \o NodeVersionText \o <<10>>))
NodeFatalText(s, v) ==
  LET message == IF IsObject(v) THEN Get(s, v, SV("message")) ELSE Ok(s, Undefined)
      name == IF IsObject(v) THEN Get(message.s, v, SV("name")) ELSE Ok(s, Undefined)
      isError == ~IsAbrupt(message) /\ ~IsAbrupt(name) /\ (IF IsAbrupt(message) \/ IsAbrupt(name) THEN FALSE ELSE Val(message) # Undefined /\ Val(name) # Undefined)
      left == ToStr(name.s, Val(name))
      right == ToStr(left.s, Val(message))
      whole == ToStr(name.s, v)
  IN IF isError THEN IF IsAbrupt(left) THEN left ELSE IF IsAbrupt(right) THEN right ELSE Ok(right.s, Str(Val(left).value \o N(": ") \o Val(right).value))
     ELSE IF IsAbrupt(whole) THEN Ok(whole.s, SV("<toString() threw exception>")) ELSE whole

\* The event loop. Its time is a whole number of milliseconds, and stands still while anything runs.
NodeNow(s) == WebState(s).time
NodeLastTime == 2147483647
\* A wait that blocks the thread takes the loop's time too.
NodePassTime(s, time) ==
  LET wait == NumSub(time, SystemTime(s)) IN IF NumLess(PosZero, wait) THEN SetWebState([s EXCEPT !.clock = @ + NumToSmallInt(MathCeil(wait))], [time |-> NodeAfter(s, NumToSmallInt(MathCeil(wait)))]) ELSE s
\* The time after a wait, which stays at the last one that an integer holds.
NodeAfter(s, wait) == IF wait > NodeLastTime - NodeNow(s) THEN NodeLastTime ELSE NodeNow(s) + wait
NodeSpin(s) == IF NodeHasFamily(s) THEN NodeSpinAll(NodeRest(s)) ELSE NodeSpinAlone(s)
NodeSpinAll(s) ==
  LET visited == NodeVisit(s)
      ended == NodeMember(visited, NodeSelf(s))
      ran == IF ended.state = "stuck" THEN visited ELSE NodeRest(NodeRunLoop(NodeAwake(visited)))
  IN IF IsExiting(s) THEN s ELSE IF ended.state = "ended" THEN NodeExit(visited, 128 + ended.signal) ELSE IF IsExiting(ran) THEN ran ELSE NodeSpin(NodeSettle(ran))
NodeSpinAlone(s) ==
  LET turned == IF NodeIsAlive(s) THEN NodeTurn(s) ELSE s
      told == NodeEmit(turned, N("beforeExit"))
  IN IF IsExiting(s) THEN s ELSE IF IsExiting(turned) THEN turned ELSE IF NodeIsAlive(turned) THEN NodeSpin(turned)
     ELSE IF IsExiting(told) THEN told ELSE IF NodeIsAlive(told) THEN NodeSpin(told) ELSE NodeLeave(told)
NodeEmit(s, name) ==
  LET process == NodeState(s).process
      emit == Get(s, process, SV("emit"))
      r == NodeCallFrom(emit.s, process, process, Val(emit), <<Str(name), IntV(NodeExitCode(s, 0))>>, PosZero, PosZero, Undefined)
  IN r.s
NodeLeave(s) ==
  LET s1 == NodeWriteInt(s, NodeState(s).exit, 0, 1)
      code == IF NodeExitCode(s, 0) = 0 /\ NodeIsUnsettled(s) THEN 13 ELSE NodeExitCode(s, 0)
      s2 == IF code = 13 THEN NodeWriteInt(NodeWriteInt(s1, NodeState(s).exit, 1, 13), NodeState(s).exit, 2, 1) ELSE s1
      told == NodeEmit(s2, N("exit"))
  IN IF IsExiting(told) THEN told ELSE NodeExit(told, NodeStatus(told, NodeExitCode(told, code)))
NodeIsUnsettled(s) ==
  LET entry == GetV(s, Intrinsic(s, "GlobalObject"), NodeSymbol("entry_point_promise_private_symbol"), Intrinsic(s, "GlobalObject"))
  IN IF IsPromise(s, Val(entry)) THEN StreamIsPending(s, Val(entry)) ELSE FALSE
NodeIsAlive(s) ==
  LET node == NodeState(s) IN
  \/ node.timer.at # Absent /\ node.timer.isReferenced
  \/ node.isWaiting
  \/ node.closing # <<>>
  \/ node.requests > 0
  \/ \E id \in node.handles : NodeIsHeld(s, Obj(id))
  \/ \E i \in DOMAIN node.immediates : node.immediates[i].isReferenced
NodeIsHeld(s, v) == LET slots == Slots(s, v) IN slots.isActive /\ slots.isReferenced
\* One turn (uv_run): the timers, the work that is done, the immediates and then the handles that closed.
NodeTurn(s) ==
  LET timed == NodeTimers(NodeSpend(s))
      fed == IF IsExiting(timed) THEN timed ELSE NodeRunPending(timed)
      polled == IF IsExiting(fed) THEN fed ELSE NodePoll(fed)
      checked == IF IsExiting(polled) THEN polled ELSE NodeCheck(polled)
  IN IF IsExiting(checked) THEN checked ELSE NodeClosing(checked)
\* A hundred turns or messages take a millisecond, so that a program that always has work gets to its timers.
NodeSpend(s) ==
  LET spent == NodeState(s).spent + 1 IN IF spent = 100 THEN SetNode(SetWebState(s, [time |-> NodeNow(s) + 1]), [spent |-> 0]) ELSE SetNode(s, [spent |-> spent])
NodeTimers(s) ==
  LET timer == NodeState(s).timer IN
  IF timer.at = Absent \/ (IF timer.at = Absent THEN TRUE ELSE timer.at > NodeNow(s)) THEN s
  ELSE NodeRunTimers(SetNode(s, [timer |-> [timer EXCEPT !.at = Absent]]))
NodeRunTimers(s) ==
  LET process == NodeState(s).process
      s1 == NodePushAsync(NodeDeepen([s EXCEPT !.contextFrame = Undefined], 1), PosZero, PosZero, process)
      r == NodeLists(s1)
      next == NodeInt(Val(r))
      wait == (IF next < 0 THEN 0 - next ELSE next) - NodeNow(r.s)
      node == NodeState(r.s)
      again == IF next = 0 THEN SetNode(r.s, [timer |-> [node.timer EXCEPT !.isReferenced = FALSE]])
               ELSE SetNode(r.s, [timer |-> [at |-> NodeAfter(r.s, IF wait > 0 THEN wait ELSE 1), isReferenced |-> next > 0]])
  IN IF IsExiting(r.s) THEN r.s ELSE NodeAfterCall(NodePopAsync(again, PosZero))
NodeLists(s) ==
  LET r == Call(s, NodeState(s).onTimers, NodeState(s).process, <<IntV(NodeNow(s))>>)
      caught == NodeCaught(r)
  IN IF IsExiting(r.s) \/ ~IsAbrupt(r) THEN r ELSE IF IsExiting(caught.s) THEN caught ELSE NodeLists(caught.s)
\* Work that takes time ends in its order, [at, order, task]. Where nothing is due, time goes on to what is due next.
NodeLater(s, delay, task) ==
  LET at == NodeAfter(s, delay)
      work == NodeState(s).work
      earlier == Len(SelectSeq(work, LAMBDA other : other.at <= at))
  IN SetNode(s, [work |-> Append(SubSeq(work, 1, earlier), [at |-> at, task |-> task]) \o SubSeq(work, earlier + 1, Len(work))])
NodePoll(before) ==
  LET s == NodeTimeOutWaits(before)
      node == NodeState(s)
      isBusy == node.isWaiting \/ node.pending # <<>> \/ node.immediates # <<>> \/ node.closing # <<>>
      due == Len(SelectSeq(node.work, LAMBDA one : one.at <= NodeNow(s)))
      next == (IF node.timer.at = Absent THEN {} ELSE {node.timer.at}) \cup (IF node.work = <<>> THEN {} ELSE {node.work[1].at}) \cup NodeWaitEnds(s)
  IN IF IsExiting(s) THEN s ELSE IF due > 0 THEN NodeRunWork(s, due)
     ELSE IF isBusy \/ ~NodeIsAlive(s) THEN s
     ELSE IF NodeHasFamily(s) THEN NodeSetMember(s, node.self, [state |-> "idle", next |-> IF next = {} THEN Absent ELSE CHOOSE at \in next : \A other \in next : at <= other])
     ELSE IF next = {} THEN Assert(FALSE, "tla-ts can't end a program that waits for something from outside")
     ELSE IF next = {NodeLastTime} THEN Assert(FALSE, "tla-ts can't run a program for more than 24 days")
     ELSE SetWebState(s, [time |-> CHOOSE at \in next : \A other \in next : at <= other])
NodeRunWork(s, count) ==
  LET node == NodeState(s) IN
  IF count = 0 \/ IsExiting(s) THEN s ELSE NodeRunWork(NodeRunTask(SetNode(s, [work |-> Tail(node.work)]), node.work[1].task), count - 1)
NodeCheck(s) ==
  LET info == NodeField(s, "timers", N("immediateInfo"))
      native == NodeRunImmediates(s)
      process == NodeState(s).process
      r == NodeCallFrom(native, process, process, NodeState(s).onImmediate, <<>>, PosZero, PosZero, Undefined)
      again == IF IsExiting(r.s) THEN r.s ELSE IF NodeReadInt(r.s, info, 2) # 0 THEN NodeOutstanding(r.s) ELSE r.s
  IN IF IsExiting(native) \/ NodeReadInt(native, info, 0) = 0 THEN native
     ELSE IF IsExiting(again) THEN again ELSE IF NodeReadInt(again, info, 1) = 0 THEN SetNode(again, [isWaiting |-> FALSE]) ELSE again
NodeOutstanding(s) ==
  LET info == NodeField(s, "timers", N("immediateInfo"))
      process == NodeState(s).process
      r == NodeCallFrom(s, process, process, NodeState(s).onImmediate, <<>>, PosZero, PosZero, Undefined)
  IN IF IsExiting(r.s) THEN r.s ELSE IF NodeReadInt(r.s, info, 2) # 0 THEN NodeOutstanding(r.s) ELSE r.s
NodeImmediate(s, task, isReferenced) == SetNode(s, [immediates |-> Append(NodeState(s).immediates, [task |-> task, isReferenced |-> isReferenced])])
NodeRunImmediates(s) == IF NodeState(s).immediates = <<>> THEN s ELSE NodeScoped(s, NodeDrainImmediates)
\* A task that another one queues runs in the same turn.
NodeDrainImmediates(s) ==
  LET list == NodeState(s).immediates IN IF IsExiting(s) \/ list = <<>> THEN s ELSE NodeDrainImmediates(NodeRunTask(SetNode(s, [immediates |-> Tail(list)]), list[1].task))
NodeClosing(s) ==
  LET list == NodeState(s).closing
      Step(state, v) == IF IsExiting(state) THEN state ELSE NodeClosed(state, v)
  IN IF list = <<>> THEN s ELSE WebFold(Step, SetNode(s, [closing |-> <<>>]), list)

Node_timers_setupTimers(s, this, a) == Ok(SetNode(s, [onImmediate |-> a[1], onTimers |-> a[2]]), Undefined)
Node_timers_getLibuvNow(s, this, a) == Ok(s, IntV(NodeNow(s)))
Node_timers_scheduleTimer(s, this, a) ==
  LET wait == IF NumLess(a[1].value, OneNum) THEN 1 ELSE NumToInt(MathFloor(a[1].value))
  IN Ok(SetNode(s, [timer |-> [NodeState(s).timer EXCEPT !.at = NodeAfter(s, wait)]]), Undefined)
Node_timers_toggleTimerRef(s, this, a) == Ok(SetNode(s, [timer |-> [NodeState(s).timer EXCEPT !.isReferenced = NodeIsTrue(a[1])]]), Undefined)
Node_timers_toggleImmediateRef(s, this, a) == Ok(SetNode(s, [isWaiting |-> NodeIsTrue(a[1])]), Undefined)

Node_task_queue_enqueueMicrotask(s, this, a) == Ok(EnqueueJob(s, [kind |-> "microtask", callback |-> a[1], contextFrame |-> s.contextFrame]), Undefined)
Node_task_queue_setTickCallback(s, this, a) == Ok(SetNode(s, [onTick |-> a[1]]), Undefined)
Node_task_queue_runMicrotasks(s, this, a) == RunJobs(s)
Node_task_queue_setPromiseRejectCallback(s, this, a) == Ok(SetNode(s, [onRejection |-> a[1]]), Undefined)
\* V8 tells the library at once of a promise that is rejected without a handler, and of one that gets a handler later.
NodeTrackHandled(s, promise) == IF NodeState(s) = Absent THEN s ELSE NodeTellRejection(s, promise, 1, Undefined)
NodeTellRejection(s, promise, event, reason) ==
  LET own == OrdinaryGetOwnProperty(O(s, promise), NodeSymbol("async_id_symbol"))
      trigger == OrdinaryGetOwnProperty(O(s, promise), NodeSymbol("trigger_async_id_symbol"))
      isTracked == own # Absent /\ trigger # Absent
      called == Call(IF isTracked THEN NodePushAsync(s, own.value, trigger.value, promise) ELSE s, NodeState(s).onRejection, Undefined, <<IntV(event), promise, reason>>)
  IN IF NodeState(s).onRejection = Absent THEN s ELSE IF isTracked THEN NodePopAsync(called.s, own.value) ELSE called.s

\* What the event loop does when work ends.
NodeRunTask(s, task) ==
  CASE task.kind = "destroy" -> NodeRunDestroy(s)
    [] task.kind = "request" -> NodeRunRequest(s, task)
    [] task.kind = "threadExit" -> NodeRunThreadExit(s, task)
    [] task.kind = "closeHandle" -> NodeRunCloseHandle(s, task)
    [] task.kind = "readFile" -> NodeRunReadFile(s, task)
    [] task.kind = "writeFile" -> NodeRunWriteFile(s, task)
    [] task.kind = "pullBlob" -> NodeRunPullBlob(s, task)
    [] task.kind = "cryptoJob" -> NodeRunCryptoJob(s, task)
    [] task.kind = "stream" -> NodeRunStream(s, task.handle)
    [] task.kind = "tls" -> NodeTlsLater(s, task)
    [] task.kind = "lookup" -> NodeFinishRequest(s, task.request, task.args)
    [] task.kind = "zlib" -> NodeRunZlib(s, task)
    [] task.kind = "http2" -> H2Later(s, task)
    [] task.kind = "pipe" -> NodeRunPipe(s, task)
    [] task.kind = "childExit" -> NodeRunChildExit(s, task)
    [] task.kind = "woken" -> NodeRunWoken(s, task)
    [] task.kind = "cpuUsage" -> NodeTellUsage(s, task.taker)
    [] task.kind = "ports" -> NodeRunPorts(s, 0)
    [] task.kind = "signal" -> NodeCall(s, task.handle, SV("onsignal"), <<IntV(task.signal)>>).s
\* What a program gets from its host. A program without one has nothing.
NodeProgram == [flags |-> <<>>, args |-> <<>>, env |-> <<>>, directory |-> N("/"), files |-> <<>>, lazyRoot |-> Absent]
\* The name and offsets that a script runs with go to its file as it starts. wrapped is the length of what goes before its text.
NodeNaming(s, id, name, line, column, wrapped, text) == SetNode(s, [naming |-> [id |-> id, text |-> text, name |-> name, line |-> line, column |-> column - wrapped]])
NodeKnowScript(s, file) ==
  LET node == NodeState(s) IN IF node.naming = Absent THEN s ELSE SetNode(s, [naming |-> Absent, names |-> (file :> node.naming) @@ node.names])
\* This host never collects what a program registered or refers to weakly.
NodeKeepsTargets(s) == TRUE
