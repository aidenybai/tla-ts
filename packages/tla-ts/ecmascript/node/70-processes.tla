\* Processes (process_wrap.cc, spawn_sync.cc and libuv's unix/process.c). All have one heap, and each has its own realms, jobs, modules and Node state.
\* They share files, sockets, time and the state's family, which has each process by its number:
\* [state, held, parent, handle, wakes, next, code, signal, links, tool, process, thread, threads, common, env, waits, since]. A process is new until it runs, idle while its loop waits until time next, blocked while a call of it waits,
\* or ended. What isn't running has the rest of its state in held. wakes has the tasks that others gave it, links the sockets of its descriptors, and tool what a program other than Node is.
NodeMember(s, n) == NodeState(s).family[n]
NodeSetMember(s, n, fields) == SetNode(s, [family |-> [NodeState(s).family EXCEPT ![n] = fields @@ @]])
NodeSelf(s) == NodeState(s).self
NodePidOf(n) == NodePid + n - 1
NodeParentPid(s) == LET parent == NodeMember(s, NodeProcessOf(s)).parent IN IF parent = 0 THEN NodePid - 1 ELSE NodePidOf(parent)
NodeHasFamily(s) == Len(NodeState(s).family) > 1
NodeHeldOf(s) ==
  [realm |-> s.realm, globalEnv |-> s.globalEnv, realmId |-> s.realmId, realms |-> s.realms, callers |-> s.callers, jobs |-> s.jobs, symbolRegistry |-> s.symbolRegistry, templates |-> s.templates,
   modules |-> s.modules, moduleIds |-> s.moduleIds, asyncCount |-> s.asyncCount, waiters |-> s.waiters, disposables |-> s.disposables, exitCode |-> s.exitCode, contextFrame |-> s.contextFrame]
NodeSwitch(s, n) ==
  LET node == NodeState(s)
      held == node.family[n].held
      s1 == [s EXCEPT !.realm = held.realm, !.globalEnv = held.globalEnv, !.realmId = held.realmId, !.realms = held.realms, !.callers = held.callers, !.jobs = held.jobs,
                      !.symbolRegistry = held.symbolRegistry, !.templates = held.templates, !.modules = held.modules, !.moduleIds = held.moduleIds, !.asyncCount = held.asyncCount,
                      !.waiters = held.waiters, !.disposables = held.disposables, !.exitCode = held.exitCode, !.contextFrame = held.contextFrame]
      from == node.family[node.self].process
      common == [opened |-> node.opened, directory |-> node.directory, umask |-> node.umask, title |-> node.title]
      family == [[[node.family EXCEPT ![node.self].held = NodeHeldOf(s), ![n].held = Absent] EXCEPT ![from].common = common] EXCEPT ![node.envOf].env = node.env]
      s2 == SetNode(SetWebState(s1, [time |-> NodeNow(s)]), [family |-> family, files |-> node.files, sockets |-> node.sockets, written |-> node.written, names |-> node.names, ports |-> node.ports, groups |-> node.groups, lists |-> node.lists])
      theirs == family[family[n].process].common
      env == family[NodeState(s2).envOf].env
  IN IF n = node.self THEN s ELSE SetNode(s2, (IF theirs = Absent THEN <<>> ELSE theirs) @@ (IF env = Absent THEN <<>> ELSE [env |-> env]))
\* A new process, whose Node state has the fields.
NodeAddMember(s, handle, links, fields) ==
  LET n == Len(NodeState(s).family) + 1
      member == [NodeMemberStart EXCEPT !.parent = NodeSelf(s), !.process = n, !.handle = handle, !.links = links, !.since = NodeNow(s)]
  IN [s |-> NodeFillMember(SetNode(s, [family |-> Append(NodeState(s).family, member)]), n, fields), n |-> n]
NodeFillMember(s, n, fields) ==
  LET base == NodeInitialState
      agent == WebState(s)
      offset == s.objs.size
      realm == [name \in DOMAIN base.realm |-> base.realm[name] + offset] @@ <<>>
      s1 == WebMovePages(s, base.objs.pages, offset, 1)
      s2 == HoldEnvs([s1 EXCEPT !.envs = HeapAppendFrom(@, GlobalEnvironments(offset, s.envs.size), 1)])
      held == [NodeHeldOf(base) EXCEPT !.realm = realm, !.globalEnv = s.envs.size + 3, !.realms = <<[intrinsics |-> realm, globalEnv |-> s.envs.size + 3]>>]
      s3 == SetSlots(s2, Obj(realm["WebAgent"]), [node |-> [self |-> n, envOf |-> IF "envOf" \notin DOMAIN fields THEN n ELSE IF fields.envOf = Absent THEN n ELSE fields.envOf] @@ fields @@ NodeStart, hostMessage |-> agent.hostMessage, timeOrigin |-> agent.timeOrigin, random |-> agent.random, userName |-> agent.userName])
  IN NodeSetMember(s3, n, [state |-> "new", held |-> held, tool |-> Absent, common |-> Absent, env |-> Absent])

\* A task goes to the process that has its handle.
NodeTellProcess(s, n, task) == IF n = NodeSelf(s) THEN NodeWake(s, task) ELSE NodeSetMember(s, n, [wakes |-> Append(NodeMember(s, n).wakes, task)])
NodeWake(s, task) == IF task.kind = "port" THEN NodeTell(s, task.port) ELSE NodeLater(s, 0, task)
NodeAwake(s) ==
  LET n == NodeSelf(s)
      wakes == NodeMember(s, n).wakes
  IN WebFold(NodeWake, NodeSetMember(s, n, [state |-> "running", wakes |-> <<>>]), wakes)
NodeIsReady(s, n) ==
  LET one == NodeMember(s, n) IN
  IF one.state \in {"new", "running"} THEN TRUE ELSE IF one.state # "idle" THEN FALSE ELSE IF one.tool # Absent THEN NodeToolIsReady(s, one.tool.wait) ELSE IF one.wakes # <<>> THEN TRUE ELSE IF one.next = Absent THEN FALSE ELSE one.next <= NodeNow(s)
\* Each of the others that has something to do runs a turn of its loop.
NodeVisit(s) ==
  LET self == NodeSelf(s)
      Step(state, n) == IF n = self THEN state ELSE IF NodeIsReady(state, n) THEN NodeQuantum(state, n) ELSE state
  IN WebFold(Step, s, [n \in DOMAIN NodeState(s).family |-> n])
NodeQuantum(s, n) ==
  LET isNew == NodeMember(s, n).state = "new"
      inside == NodeAwake(NodeSwitch(s, n))
      booted == NodeBoot(inside)
      ran == IF ~isNew THEN NodeRunLoop(inside) ELSE IF IsAbrupt(booted) /\ ~IsExiting(booted.s) THEN Assert(FALSE, "tla-ts can't start a Node process") ELSE booted.s
      worked == NodeSwitch(NodeRunTool(inside), NodeSelf(s))
      becomes == NodeMember(worked, n).tool.becomes
  IN IF NodeMember(s, n).tool # Absent THEN IF becomes = Absent THEN worked ELSE NodeFillMember(worked, n, becomes)
     ELSE NodeSwitch(IF IsExiting(NodeRest(ran)) THEN NodeFinish(ran, ran.exitCode, 0) ELSE NodeRest(ran), NodeSelf(s))
\* One turn, or what ends a loop that has nothing left.
NodeRunLoop(s) == LET told == NodeEmit(s, N("beforeExit")) IN IF NodeIsAlive(s) THEN NodeTurn(s) ELSE IF IsExiting(told) \/ NodeIsAlive(told) THEN told ELSE NodeLeave(told)
\* Where no process has anything to do, time goes on to what is due next.
NodeSettle(s) ==
  LET family == NodeState(s).family
      nexts == {family[n].next : n \in {i \in DOMAIN family : family[i].state \in {"idle", "blocked"}}} \ {Absent}
  IN IF \E n \in DOMAIN family : NodeIsReady(s, n) THEN s
     ELSE IF nexts = {} THEN Assert(FALSE, "tla-ts can't end processes that wait for each other or for something from outside")
     ELSE SetWebState(s, [time |-> CHOOSE at \in nexts : \A other \in nexts : at <= other])

\* A loop that repeats a state (55-statements) runs until the timeout of the vm script around it, or until another thread or process stops its own.
\* stuck is the script's place in runs, or 0. It leaves the loop as process.exit does. One more iteration finds what it polls.
NodeLoopForever(loop, r) ==
  LET runs == NodeState(r.s).runs
      again == LoopRun(SetNode(r.s, [isPolling |-> TRUE]), r.ctx, loop, Val(r), 0)
      first == CHOOSE i \in DOMAIN runs : \A other \in DOMAIN runs : runs[i].at < runs[other].at \/ (runs[i].at = runs[other].at /\ i <= other)
      Quit(s, stuck) == Exited(NodeExit(SetNode(s, [stuck |-> stuck]), 0))
  IN IF again.c.type # "iterate" \/ (runs = <<>> /\ ~NodeHasFamily(r.s)) THEN Assert(FALSE, LoopRepeatText)
     ELSE IF runs = <<>> THEN Quit(r.s, 0) ELSE Quit(SetWebState(r.s, [time |-> runs[first].at]), first)
\* A call that reads a clock, which a script's timeout can end.
NodeExpire(r) ==
  LET runs == NodeState(r.s).runs
      late == {i \in DOMAIN runs : runs[i].at <= NodeNow(r.s)}
  IN IF late = {} THEN r ELSE Exited(NodeExit(SetNode(r.s, [stuck |-> CHOOSE i \in late : \A other \in late : runs[i].at < runs[other].at \/ (runs[i].at = runs[other].at /\ i <= other)]), 0))
\* The memory that threads share, by the buffer that has it.
NodeSharedNow(s) ==
  LET IsShared(o) == IF o.class = "arrayBuffer" THEN o.slots.shared = TRUE /\ "owner" \notin DOMAIN o.slots ELSE FALSE
  IN [i \in {n \in 1..s.objs.size : IsShared(HeapGet(s.objs, n))} |-> HeapGet(s.objs, i).slots.data] @@ <<>>
\* A thread that loops forever does nothing more.
NodeRest(s) ==
  IF IsExiting(s) /\ NodeState(s).stuck = 0
  THEN NodeSetMember(SetNode([s EXCEPT !.exitCode = Empty], [stuck |-> Absent]), NodeSelf(s), [state |-> "stuck", shared |-> NodeSharedNow(s)]) ELSE s

\* The process ends: its sockets close, unless another process has them too, and its parent hears of it.
NodeFinish(s, code, signal) ==
  LET n == NodeSelf(s)
      one == NodeMember(s, n)
      sockets == NodeState(s).sockets
      mine == ConcatMap([m \in DOMAIN sockets |-> m], LAMBDA m : SelectSeq(NodeHolders(s, m), LAMBDA v : Slots(s, v).process = n))
      s1 == NodeSetMember(s, n, [state |-> "ended", code |-> code, signal |-> signal, links |-> <<>>])
      s2 == WebFold(LAMBDA state, v : NodeReleaseSocket(state, v, FALSE), s1, mine)
      ports == SelectSeq(NodeHandleList(s2), LAMBDA v : NodeHasSlot(s2, v, "port"))
      s4 == WebFold(LAMBDA state, v : NodePortClosed(state, v), s2, ports)
      s5 == WebFold(LAMBDA state, m : NodeStopThread(state, m, 1), s4, NodeThreadsOf(s4, n))
      s3 == WebFold(LAMBDA state, m : NodeDropSocket(state, m), s5, SetToSeqFrom({one.links[fd] : fd \in DOMAIN one.links}, <<>>))
  IN IF one.state = "ended" THEN s
     ELSE IF one.state = "stuck" /\ one.shared # NodeSharedNow(s) THEN Assert(FALSE, "tla-ts can't run a loop that waits for shared memory")
     ELSE IF one.handle = Absent \/ NodeMember(s3, IF one.parent = 0 THEN n ELSE one.parent).state = "ended" THEN s3
     ELSE NodeTellProcess(s3, one.parent, [kind |-> IF one.thread = 0 THEN "childExit" ELSE "threadExit", handle |-> one.handle, code |-> code, signal |-> signal])
\* Whether a descriptor or a message on its way has the socket.
NodeIsLinked(s, m) ==
  \/ \E n \in DOMAIN NodeState(s).family : \E fd \in DOMAIN NodeMember(s, n).links : NodeMember(s, n).links[fd] = m
  \/ \E n \in DOMAIN NodeState(s).sockets : \E i \in DOMAIN NodeSocketAt(s, n).carried : NodeSocketAt(s, n).carried[i].n = m
NodeDropSocket(s, m) ==
  LET socket == NodeSocketAt(s, m)
  IN IF socket.owner # Absent \/ NodeIsLinked(s, m) THEN s ELSE IF socket.other = 0 THEN s ELSE NodeLoseSocket(NodeSetSocket(s, m, [other |-> 0, inbox |-> <<>>]), socket.other, FALSE)

\* The arguments of Node's command line (node_options-inl.h): [flags, count, refusal], where flags has each option by its own name with its value, and count tells how many arguments they are.
NodeOptionAliases == WebFold(LAMBDA known, entry : (entry[1].v.value :> [i \in DOMAIN entry[2].items |-> entry[2].items[i].v.value]) @@ known, <<>>, NodeShape_options_getCLIOptionsInfo.members[2][2].entries)
\* The flags of V8 that this host knows. Others are refused, as V8 does.
NodeEngineFlags ==
  {N("--expose-gc"), N("--js-immutable-arraybuffer"), N("--allow-natives-syntax"), N("--stack-size"), N("--max-old-space-size"), N("--max-semi-space-size"), N("--abort-on-uncaught-exception"), N("--harmony"), N("--no-harmony"),
   N("--jitless"), N("--no-opt"), N("--trace-gc"), N("--no-node-snapshot"), N("--predictable"), N("--single-threaded"), N("--expose-externalize-string"), N("--stack-trace-limit")}
NodeReadArgs(args) == NodeReadArg(args, <<>>, 1, <<>>)
NodeReadArg(args, inserted, i, flags) ==
  LET isInserted == inserted # <<>>
      arg == IF isInserted THEN inserted[1] ELSE args[i]
      rest == IF isInserted THEN Tail(inserted) ELSE <<>>
      after == IF isInserted THEN i ELSE i + 1
      following == IF after <= Len(args) THEN args[after] ELSE Absent
      equals == IF FetchStarts(arg, N("--")) THEN WebFirstOf(arg, {61}, 1) ELSE Len(arg) + 1
      spelled == SubSeq(arg, 1, equals - 1)
      plain == [j \in DOMAIN spelled |-> IF j > 2 /\ spelled[j] = 95 THEN 45 ELSE spelled[j]]
      isNegated == FetchStarts(plain, N("--no-"))
      named == NodeReadAlias(IF isNegated THEN N("--") \o WebFrom(plain, 6) ELSE plain, rest, equals <= Len(arg), following)
      isKnown == named.name \in DOMAIN NodeOptionInfo
      type == IF isKnown THEN NodeOptionInfo[named.name] ELSE 1
      queued == named.rest
      hasValue == equals <= Len(arg)
      value == IF hasValue THEN WebFrom(arg, equals + 1) ELSE IF queued # <<>> THEN queued[1] ELSE following
      Refuse(text) == [flags |-> flags, count |-> after - 1, refusal |-> text]
      isMissing == IF value = Absent THEN TRUE ELSE IF hasValue THEN value = <<>> ELSE IF value = <<>> THEN FALSE ELSE value[1] = 45
      kept == IF hasValue \/ Len(value) < 2 THEN value ELSE IF value[1] = 92 /\ value[2] = 45 THEN Tail(value) ELSE value
      own == (IF isNegated THEN N("--no-") \o WebFrom(named.name, 3) ELSE named.name)
  IN IF ~isInserted /\ i > Len(args) THEN [flags |-> flags, count |-> i - 1, refusal |-> <<>>]
     ELSE IF Len(arg) < 2 \/ (IF arg = <<>> THEN TRUE ELSE arg[1] # 45) THEN [flags |-> flags, count |-> i - 1, refusal |-> <<>>]
     ELSE IF arg = N("--") THEN [flags |-> flags, count |-> i, refusal |-> <<>>]
     ELSE IF ~isKnown /\ plain \notin NodeEngineFlags /\ named.name \notin NodeEngineFlags THEN Refuse(N("bad option: ") \o arg)
     ELSE IF type \in {0, 1, 2} THEN NodeReadArg(args, queued, after, Append(flags, IF hasValue THEN own \o <<61>> \o value ELSE own))
     ELSE IF isNegated THEN Refuse(arg \o N(" is an invalid negation because it is not a boolean option"))
     ELSE IF isMissing THEN Refuse(spelled \o (IF hasValue THEN <<61>> ELSE <<>>) \o N(" requires an argument"))
     ELSE NodeReadArg(args, IF hasValue \/ queued = <<>> THEN queued ELSE Tail(queued), IF hasValue \/ queued # <<>> THEN after ELSE after + 1, Append(flags, named.name \o <<61>> \o kept))
NodeReadAlias(name, rest, hasValue, following) ==
  LET valued == name \o <<61>>
      given == name \o N(" <arg>")
      next == IF rest = <<>> THEN following ELSE rest[1]
      isGiven == IF next \in {Absent, <<>>} THEN FALSE ELSE next[1] # 45
      key == IF name \in DOMAIN NodeOptionAliases THEN name ELSE IF hasValue /\ valued \in DOMAIN NodeOptionAliases THEN valued ELSE IF isGiven /\ given \in DOMAIN NodeOptionAliases THEN given ELSE <<>>
  IN IF key = <<>> THEN [name |-> name, rest |-> rest]
     ELSE LET expansion == NodeOptionAliases[key] IN IF expansion[1] = name THEN [name |-> name, rest |-> Tail(expansion) \o rest] ELSE NodeReadAlias(expansion[1], Tail(expansion) \o rest, hasValue, following)
\* The script of the library that runs the program (node.cc, StartExecution).
NodeMainScript(flags, rest) ==
  LET known == NodeOptionsOf(flags, 1, <<>>)
      IsOn(name) == IF name \in DOMAIN known THEN known[name].v = True ELSE FALSE
      isEval == N("--eval") \in DOMAIN known
      hasFile == IF rest = <<>> THEN FALSE ELSE rest[1] # N("-")
  IN IF IsOn(N("--check")) /\ ~isEval THEN N("internal/main/check_syntax") ELSE IF IsOn(N("--test")) THEN N("internal/main/test_runner") ELSE IF IsOn(N("--watch")) THEN N("internal/main/watch_mode")
     ELSE IF isEval /\ ~IsOn(N("--interactive")) THEN N("internal/main/eval_string") ELSE IF hasFile THEN N("internal/main/run_main_module")
     ELSE IF IsOn(N("--interactive")) THEN N("internal/main/repl") ELSE N("internal/main/eval_stdin")
NodeTitleOf(flags) == LET known == NodeOptionsOf(flags, 1, <<>>) IN IF N("--title") \in DOMAIN known THEN known[N("--title")].v.value ELSE N("node")
\* What is wrong with options that don't go together (node_options.cc, CheckOptions).
NodeOptionFaults(known) ==
  LET IsOn(name) == IF name \in DOMAIN known THEN known[name].v = True ELSE FALSE
      Has2(name) == name \in DOMAIN known
      Value(name) == IF ~Has2(name) THEN <<>> ELSE IF IsString(known[name].v) THEN known[name].v.value ELSE <<>>
      Fault(isWrong, text) == IF isWrong THEN <<text>> ELSE <<>>
      Both(one, other, isBoth) == Fault(isBoth, N("either ") \o one \o N(" or ") \o other \o N(" can be used, not both"))
      isEval == Has2(N("--eval"))
      isCheck == IsOn(N("--check"))
      isRepl == IsOn(N("--interactive"))
      isTest == IsOn(N("--test"))
      watched == IF ~IsOn(N("--watch")) THEN <<>> ELSE IF isCheck THEN Both(N("--watch"), N("--check"), TRUE) ELSE IF isEval THEN Both(N("--watch"), N("--eval"), TRUE)
                 ELSE IF isRepl THEN Both(N("--watch"), N("--interactive"), TRUE) ELSE Both(N("--watch"), N("--test-force-exit"), IsOn(N("--test-force-exit")))
      Alone(name, main) == Fault(Has2(name) /\ ~IsOn(main), name \o N(" must be used with ") \o main)
  IN Both(N("--use-openssl-ca"), N("--use-bundled-ca"), IsOn(N("--use-openssl-ca")) /\ IsOn(N("--use-bundled-ca")))
     \o Fault(Value(N("--input-type")) \notin {<<>>, N("commonjs"), N("module"), N("commonjs-typescript"), N("module-typescript")}, N("--input-type must be \"module\",\"commonjs\", \"module-typescript\" or \"commonjs-typescript\""))
     \o Both(N("--check"), N("--eval"), isCheck /\ isEval)
     \o Fault(Value(N("--unhandled-rejections")) \notin {<<>>, N("warn-with-error-code"), N("throw"), N("strict"), N("warn"), N("none")}, N("invalid value for --unhandled-rejections"))
     \o Both(N("--tls-min-v1.3"), N("--tls-max-v1.2"), IsOn(N("--tls-min-v1.3")) /\ IsOn(N("--tls-max-v1.2")))
     \o Both(N("--use-openssl-ca"), N("--use-system-ca"), IsOn(N("--use-openssl-ca")) /\ IsOn(N("--use-system-ca")))
     \o Fault(Value(N("--trace-require-module")) \notin {<<>>, N("all"), N("no-node-modules")}, N("invalid value for --trace-require-module"))
     \o (IF ~isTest THEN <<>> ELSE Fault(Value(N("--test-isolation")) \notin {<<>>, N("none"), N("process")}, N("invalid value for --test-isolation")) \o Both(N("--test"), N("--check"), isCheck) \o Both(N("--test"), N("--eval"), isEval)
          \o Both(N("--test"), N("--interactive"), isRepl) \o Fault(Has2(N("--watch-path")), N("--watch-path cannot be used in combination with --test")))
     \o watched \o Alone(N("--cpu-prof-name"), N("--cpu-prof")) \o Alone(N("--cpu-prof-dir"), N("--cpu-prof")) \o Alone(N("--cpu-prof-interval"), N("--cpu-prof"))
     \o Alone(N("--heap-prof-name"), N("--heap-prof")) \o Alone(N("--heap-prof-dir"), N("--heap-prof")) \o Alone(N("--heap-prof-interval"), N("--heap-prof"))
\* What a command line gives a Node process. An answer is what it writes instead of running: [code, fd, text].
NodeCommand(args, env) ==
  LET given == SelectSeq(env, LAMBDA pair : pair[1] = N("NODE_OPTIONS"))
      extra == IF given = <<>> THEN <<>> ELSE SelectSeq(WebSplitOn(given[1][2], 32), LAMBDA one : one # <<>>)
      first == NodeReadArgs(extra)
      second == NodeReadArgs(Tail(args))
      flags == first.flags \o second.flags
      rest == SubSeq(args, second.count + 2, Len(args))
      known == NodeOptionsOf(flags, 1, <<>>)
      refusal == IF first.refusal # <<>> THEN first.refusal ELSE second.refusal
      faults == IF refusal # <<>> THEN <<refusal>> ELSE NodeOptionFaults(known)
      used == SelectSeq(SubSeq(args, 2, second.count + 1), LAMBDA one : one # N("--"))
  IN [argv |-> <<args[1]>> \o rest, execArgv |-> used, flags |-> flags, title |-> NodeTitleOf(flags), main |-> NodeMainScript(flags, rest),
      answer |-> IF faults # <<>> THEN [code |-> 9, fd |-> 2, text |-> ConcatMap(faults, LAMBDA fault : args[1] \o N(": ") \o fault \o <<10>>)]
                 ELSE IF N("--version") \in DOMAIN known THEN [code |-> 0, fd |-> 1, text |-> NodeVersionText \o <<10>>] ELSE Absent]

\* Finds the program that a name runs: [error, path].
NodeHostPrograms == {N("/bin/sh"), N("/bin/bash"), N("/bin/cat"), N("/bin/echo"), N("/bin/ls"), N("/bin/pwd"), N("/bin/sleep"), N("/bin/kill"), N("/bin/ps"), N("/bin/chmod"), N("/usr/bin/env"), N("/usr/bin/grep"), N("/usr/bin/wc"), N("/usr/bin/head"),
                     N("/usr/bin/sed"), N("/usr/bin/touch"), N("/usr/bin/true"), N("/usr/bin/false"), N("/usr/bin/mkfifo"), N("/usr/bin/which"), N("/usr/bin/printf"), N("/usr/bin/openssl"), N("/usr/bin/git"), N("/usr/bin/python3")}
NodeProgramAt(s, path) ==
  LET found == NodeFind(s, path, TRUE)
      inode == NodeInodeAt(s, found.at)
  IN IF path \in NodeHostPrograms THEN [error |-> "", path |-> path] ELSE IF found.error # "" THEN [error |-> found.error, path |-> path]
     ELSE IF inode.kind # "file" \/ ~NodeMay(inode, 1) THEN [error |-> "EACCES", path |-> path] ELSE [error |-> "", path |-> path]
NodeProgramFor(s, file, env) ==
  LET given == SelectSeq(env, LAMBDA pair : pair[1] = N("PATH"))
      folders == WebSplitOn(IF given = <<>> THEN N("/usr/bin:/bin") ELSE given[1][2], 58)
      tried == [i \in DOMAIN folders |-> NodeProgramAt(s, folders[i] \o <<47>> \o file)]
      good == SelectSeq(tried, LAMBDA one : one.error = "")
      refused == SelectSeq(tried, LAMBDA one : one.error = "EACCES")
  IN IF file = <<>> THEN [error |-> "ENOENT", path |-> file] ELSE IF ~WebHasNone(file, {47}) THEN NodeProgramAt(s, file)
     ELSE IF good # <<>> THEN good[1] ELSE IF refused # <<>> THEN refused[1] ELSE [error |-> "ENOENT", path |-> file]

\* What a descriptor of a new process is: [kind, v], where v is a stream's handle, a socket or a descriptor of this process.
NodeNullFile(s) == [at |-> NodeFind(s, N("/dev/null"), TRUE).at, position |-> 0, access |-> 2, isAppending |-> FALSE, names |-> <<N("dev"), N("null")>>]
NodeGiveFd(got, fd, one) ==
  LET s == got.s
      from == NodeSocketOf(s, one.v)
      ours == NodeAddSocket(s, [kind |-> "pipe", owner |-> one.v])
      theirs == NodeAddSocket(ours.s, [kind |-> "pipe", other |-> ours.n])
      joined == SetSlots(NodeSetSocket(theirs.s, ours.n, [other |-> theirs.n]), one.v, [socket |-> ours.n, isReadable |-> TRUE, isWritable |-> TRUE])
      Link(n) == [got EXCEPT !.links = (fd :> n) @@ @]
  IN IF got.error # "" THEN got
     ELSE CASE one.kind = "ignore" -> IF fd > 2 THEN got ELSE [got EXCEPT !.opened = (fd :> NodeNullFile(s)) @@ @]
            [] one.kind = "pipe" -> [Link(theirs.n) EXCEPT !.s = joined]
            [] one.kind = "socket" -> Link(one.v)
            [] one.kind = "wrap" -> IF Slots(s, one.v).socket = 0 THEN [got EXCEPT !.error = "EINVAL"] ELSE Link(Slots(s, one.v).socket)
            [] one.kind = "fd" -> IF NodeIsStd(s, one.v) THEN [got EXCEPT !.std = (fd :> NodeState(s).std[one.v]) @@ @] ELSE IF NodeIsOpen(s, one.v) THEN [got EXCEPT !.opened = (fd :> NodeOpened(s, one.v)) @@ @]
                                  ELSE IF from # 0 THEN Link(from) ELSE [got EXCEPT !.error = "EBADF"]
\* uv_spawn: [s, error, n]. spec has file, args, directory, env, stdio, handle, user and group.
NodeSpawn(s, spec) ==
  LET env == IF spec.env = Absent THEN NodeState(s).env ELSE spec.env
      place == IF spec.directory = Absent THEN NodeState(s).directory ELSE spec.directory
      found == NodeFind(s, place, TRUE)
      whole == IF found.names = <<>> THEN <<47>> ELSE ConcatMap(found.names, LAMBDA name : <<47>> \o name)
      program == NodeProgramFor(s, spec.file, env)
      stdio == spec.stdio \o Repeat([kind |-> "ignore", v |-> Absent], IF Len(spec.stdio) < 3 THEN 3 - Len(spec.stdio) ELSE 0)
      given == WebFold(LAMBDA got, i : NodeGiveFd(got, i - 1, stdio[i]), [s |-> s, error |-> "", std |-> <<>>, opened |-> <<>>, links |-> <<>>], [i \in DOMAIN stdio |-> i])
      node == NodeState(s)
      fields == [env |-> env, directory |-> whole, std |-> given.std, opened |-> given.opened, umask |-> node.umask, priority |-> node.priority]
      made == IF program.path = NodeExecPath THEN NodeAddMember(given.s, spec.handle, given.links, NodeCommand(spec.args, env) @@ fields)
              ELSE NodeAddTool(given.s, spec.handle, given.links, NodeToolFor(program.path, spec.args, env, whole), fields)
      Fail(error) == [s |-> s, error |-> error, n |-> 0]
      \* What exec refuses comes after the pipes are open, and their other ends have closed.
      Refuse(error) == [s |-> WebFold(LAMBDA state, m : NodeDropSocket(state, m), given.s, SetToSeqFrom({given.links[fd] : fd \in DOMAIN given.links}, <<>>)), error |-> error, n |-> 0]
  IN IF (spec.user \notin {Absent, NodeUser}) \/ (spec.group \notin {Absent, NodeGroup}) THEN Refuse("EPERM")
     ELSE IF given.error # "" THEN Fail(given.error)
     ELSE IF found.error # "" THEN Refuse(found.error) ELSE IF NodeInodeAt(s, found.at).kind # "directory" THEN Refuse("ENOTDIR") ELSE IF program.error # "" THEN Refuse(program.error)
     ELSE [s |-> made.s, error |-> "", n |-> made.n]

\* A signal to a process: [s, error].
NodeKill(s, n, signal) ==
  LET inside == NodeSwitch(s, n)
      isTool == NodeMember(s, n).tool # Absent
      waiting == NodeSignalHandles(inside, signal)
      told == WebFold(LAMBDA state, v : NodeTellProcess(state, n, [kind |-> "signal", handle |-> v, signal |-> signal]), s, waiting)
  IN IF n \notin DOMAIN NodeState(s).family THEN [s |-> s, error |-> "ESRCH"] ELSE IF NodeMember(s, n).state = "ended" \/ NodeMember(s, n).thread # 0 THEN [s |-> s, error |-> "ESRCH"]
     ELSE IF signal < 0 \/ signal > 31 THEN [s |-> s, error |-> "EINVAL"] ELSE IF signal = 0 THEN [s |-> s, error |-> ""]
     ELSE IF waiting # <<>> THEN [s |-> told, error |-> ""] ELSE IF signal \in NodeQuietSignals /\ ~(isTool /\ signal \in {13, 30}) THEN [s |-> s, error |-> ""]
     ELSE IF signal \in {17, 18, 21, 22} THEN Assert(FALSE, "tla-ts can't stop a process with a signal yet")
     ELSE [s |-> NodeSwitch(NodeFinish(inside, 0, signal), NodeSelf(s)), error |-> ""]
\* The signals that do nothing to a Node process that has no handler: its own SIGPIPE, SIGURG, SIGCONT, SIGCHLD, SIGIO, SIGWINCH, SIGINFO and the inspector's SIGUSR1.
NodeQuietSignals == {13, 16, 19, 20, 23, 28, 29, 30}
NodeSignalHandles(s, signal) == SelectSeq(NodeHandleList(s), LAMBDA v : (IF "signal" \in DOMAIN Slots(s, v) THEN Slots(s, v).signal = signal /\ Slots(s, v).isActive ELSE FALSE))
NodeSignalNames ==
  <<N("SIGHUP"), N("SIGINT"), N("SIGQUIT"), N("SIGILL"), N("SIGTRAP"), N("SIGABRT"), N("SIGEMT"), N("SIGFPE"), N("SIGKILL"), N("SIGBUS"), N("SIGSEGV"), N("SIGSYS"), N("SIGPIPE"), N("SIGALRM"), N("SIGTERM"),
    N("SIGURG"), N("SIGSTOP"), N("SIGTSTP"), N("SIGCONT"), N("SIGCHLD"), N("SIGTTIN"), N("SIGTTOU"), N("SIGIO"), N("SIGXCPU"), N("SIGXFSZ"), N("SIGVTALRM"), N("SIGPROF"), N("SIGWINCH"), N("SIGINFO"),
    N("SIGUSR1"), N("SIGUSR2")>>
NodeSignalName(signal) == IF signal = 0 THEN <<>> ELSE NodeSignalNames[signal]

\* The process_wrap binding.
NodeBases_process_wrap_Process == <<"Handle", "Async">>
Node_process_wrap_Process_new(s, nt, a) == NodeHandle(s, nt, N("PROCESSWRAP"), [child |-> 0])
NodeTexts(s, v) ==
  LET Add(got, one) == LET text == ToStr(got.s, one) IN [s |-> text.s, texts |-> Append(got.texts, Val(text).value)]
  IN IF ~IsObject(v) THEN [s |-> s, texts |-> Absent] ELSE WebFold(Add, [s |-> s, texts |-> <<>>], Val(CreateListFromArrayLike(s, v, "all")))
NodePairsOf(s, v) ==
  LET texts == NodeTexts(s, v).texts
      Split(text) == LET at == WebFirstOf(text, {61}, 1) IN <<SubSeq(text, 1, at - 1), WebFrom(text, at + 1)>>
  IN IF texts = Absent THEN Absent ELSE [i \in DOMAIN texts |-> Split(texts[i])]
NodeStdioOf(s, v) ==
  LET type == Val(Get(s, v, SV("type")))
      kind == CASE type = SV("ignore") -> "ignore" [] type \in {SV("pipe"), SV("overlapped")} -> "pipe" [] type = SV("wrap") -> "wrap" [] OTHER -> "fd"
  IN [kind |-> kind, v |-> CASE kind = "ignore" -> Absent [] kind = "fd" -> NodeInt(Val(Get(s, v, SV("fd")))) [] OTHER -> Val(Get(s, v, SV("handle")))]
NodeIdOf(v) == IF IsNumber(v) THEN NodeInt(v) ELSE Absent
Node_process_wrap_Process_spawn(s, this, a) ==
  LET list == Val(CreateListFromArrayLike(s, a[5], "all"))
      stdio == [i \in DOMAIN list |-> NodeStdioOf(s, list[i])]
      told == NodeTexts(s, a[2])
      args == told.texts
      spec == [file |-> a[1].value, args |-> IF args = Absent THEN <<a[1].value>> ELSE args, directory |-> IF IsString(Arg(a, 3)) THEN IF a[3].value = <<>> THEN Absent ELSE a[3].value ELSE Absent,
               env |-> NodePairsOf(s, Arg(a, 4)), stdio |-> stdio, handle |-> this, user |-> NodeIdOf(Arg(a, 7)), group |-> NodeIdOf(Arg(a, 8))]
      r == NodeSpawn(told.s, spec)
      started == SetSlots(r.s, this, [child |-> r.n, isActive |-> TRUE])
      isWrong == \E i \in DOMAIN stdio : (IF stdio[i].kind = "pipe" THEN Slots(s, stdio[i].v).transport # "pipe" ELSE FALSE)
  IN IF isWrong THEN Ok(s, NodeErrno("EINVAL")) ELSE IF r.error # "" THEN Ok(r.s, NodeErrno(r.error)) ELSE Ok(NodeSet(started, this, N("pid"), IntV(NodePidOf(r.n))), IntV(0))
Node_process_wrap_Process_kill(s, this, a) ==
  LET child == Slots(s, this).child
      r == NodeKill(s, child, NodeInt(a[1]))
  IN IF child = 0 THEN Ok(s, NodeErrno("ESRCH")) ELSE Ok(r.s, IF r.error = "" THEN IntV(0) ELSE NodeErrno(r.error))
NodeRunChildExit(s, task) ==
  IF Slots(s, task.handle).handle # "open" THEN s
  ELSE NodeCall(SetSlots(s, task.handle, [isActive |-> FALSE]), task.handle, SV("onexit"), <<IntV(IF task.signal = 0 THEN task.code ELSE 0), Str(NodeSignalName(task.signal))>>).s

\* The spawn_sync binding. A call waits while the other processes run: job has n, the child's number, pipes, the sockets that its output comes from or 0, got, what came,
\* limit, deadline, signal, error and isKilled.
Node_spawn_sync_spawn(s, this, a) ==
  LET Field(key) == Val(Get(s, a[1], key))
      list == IF IsObject(Field(SV("stdio"))) THEN Val(CreateListFromArrayLike(s, Field(SV("stdio")), "all")) ELSE <<>>
      made == WebFold(LAMBDA got, v : NodeSyncStdio(got, v), [s |-> s, stdio |-> <<>>, pipes |-> <<>>], list)
      told == NodeTexts(made.s, Field(SV("args")))
      args == told.texts
      directory == Field(SV("cwd"))
      spec == [file |-> Field(SV("file")).value, args |-> IF args = Absent THEN <<Field(SV("file")).value>> ELSE args, directory |-> IF IsString(directory) THEN IF directory.value = <<>> THEN Absent ELSE directory.value ELSE Absent,
               env |-> NodePairsOf(s, Field(SV("envPairs"))), stdio |-> made.stdio, handle |-> Absent, user |-> NodeIdOf(Field(SV("uid"))), group |-> NodeIdOf(Field(SV("gid")))]
      started == NodeSpawn(told.s, spec)
      timeout == NodeInt(Field(SV("timeout")))
      limit == Field(SV("maxBuffer"))
      signal == NodeInt(Field(SV("killSignal")))
      deadline == IF timeout > 0 THEN NodeAfter(s, timeout) ELSE Absent
      job == [n |-> started.n, pipes |-> made.pipes, got |-> [i \in DOMAIN made.pipes |-> <<>>], limit |-> IF ~IsNumber(limit) THEN 0 ELSE IF NumLess(limit.value, NumFromInt(1073741824)) THEN NodeInt(limit) ELSE 0,
              deadline |-> deadline, signal |-> IF signal = 0 THEN 15 ELSE signal, error |-> "", isKilled |-> FALSE]
      n == NodeSelf(s)
      waited == NodeAwaitChild(NodeSetMember(started.s, n, [state |-> "blocked", next |-> deadline]), job)
      back == NodeSetMember(waited.s, n, [state |-> "running", next |-> Absent])
  IN IF started.error # "" THEN NodeRecord(told.s, <<<<SV("error"), NodeErrno(started.error)>>, <<SV("status"), Null>>, <<SV("signal"), Null>>, <<SV("output"), Null>>, <<SV("pid"), IntV(0)>>>>)
     ELSE IF NodeMember(waited.s, n).state = "ended" THEN Exited(NodeExit(waited.s, 0)) ELSE NodeSyncResult(back, waited.job)
NodeSyncStdio(got, v) ==
  LET s == got.s
      type == Val(Get(s, v, SV("type")))
      input == Val(Get(s, v, SV("input")))
      bytes == IF IsObject(input) THEN NodeBytesIn(s, input, 0, NodeLengthOf(s, input)) ELSE <<>>
      ours == NodeAddSocket(s, [kind |-> "pipe"])
      theirs == NodeAddSocket(ours.s, [kind |-> "pipe", other |-> ours.n, inbox |-> bytes, isEnded |-> TRUE])
      isOutput == ToBoolean(Val(Get(s, v, SV("writable")))) = True
      fd == Val(Get(s, v, SV("fd")))
  IN CASE type = SV("ignore") -> [got EXCEPT !.stdio = Append(@, [kind |-> "ignore", v |-> Absent]), !.pipes = Append(@, 0)]
       [] type = SV("pipe") -> [s |-> NodeSetSocket(theirs.s, ours.n, [other |-> theirs.n, isRead |-> TRUE]), stdio |-> Append(got.stdio, [kind |-> "socket", v |-> theirs.n]), pipes |-> Append(got.pipes, IF isOutput THEN ours.n ELSE 0)]
       [] OTHER -> [got EXCEPT !.stdio = Append(@, [kind |-> "fd", v |-> IF IsNumber(fd) THEN NodeInt(fd) ELSE Len(got.stdio)]), !.pipes = Append(@, 0)]
NodeAwaitChild(s, job) ==
  LET visited == NodeVisit(s)
      Inbox(i) == IF job.pipes[i] = 0 THEN <<>> ELSE NodeSocketAt(visited, job.pipes[i]).inbox
      came == [i \in DOMAIN job.pipes |-> Inbox(i)]
      read == WebFold(LAMBDA state, i : IF came[i] = <<>> THEN state ELSE NodeSetSocket(state, job.pipes[i], [inbox |-> <<>>]), visited, [i \in DOMAIN job.pipes |-> i])
      next == [job EXCEPT !.got = [i \in DOMAIN @ |-> @[i] \o came[i]]]
      size == WebFold(LAMBDA sum, bytes : sum + Len(bytes), 0, next.got)
      isOver == NodeMember(read, job.n).state = "ended" /\ (job.isKilled \/ \A i \in DOMAIN job.pipes : (IF job.pipes[i] = 0 THEN TRUE ELSE NodeSocketAt(read, job.pipes[i]).isEnded))
      Stop(error) == NodeAwaitChild(NodeSetMember(NodeKill(read, job.n, job.signal).s, NodeSelf(s), [next |-> Absent]), [next EXCEPT !.isKilled = TRUE, !.error = error, !.deadline = Absent])
      isLate == IF job.deadline = Absent THEN FALSE ELSE NodeNow(read) >= job.deadline
  IN IF NodeMember(read, NodeSelf(s)).state = "ended" THEN [s |-> read, job |-> next]
     ELSE IF ~job.isKilled /\ job.limit > 0 /\ size > job.limit THEN Stop("ENOBUFS") ELSE IF isOver THEN [s |-> read, job |-> next] ELSE IF isLate THEN Stop("ETIMEDOUT")
     ELSE NodeAwaitChild(NodeSettle(read), next)
NodeSyncResult(s, job) ==
  LET child == NodeMember(s, job.n)
      Add(got, i) == LET made == NodeBuffer(got.s, job.got[i]) IN IF job.pipes[i] = 0 THEN [got EXCEPT !.list = Append(@, Null)] ELSE [s |-> made.s, list |-> Append(got.list, made.v)]
      buffers == WebFold(Add, [s |-> s, list |-> <<>>], [i \in DOMAIN job.pipes |-> i])
      output == CreateArrayFromList(buffers.s, buffers.list)
      error == IF job.error = "" THEN <<>> ELSE <<<<SV("error"), NodeErrno(job.error)>>>>
  IN NodeRecord(output.s, error \o <<<<SV("status"), IF child.signal # 0 THEN Null ELSE IntV(child.code)>>, <<SV("signal"), IF child.signal = 0 THEN Null ELSE Str(NodeSignalName(child.signal))>>,
                                     <<SV("output"), Val(output)>>, <<SV("pid"), IntV(NodePidOf(job.n))>>>>)
\* A read of a socket that has nothing yet waits while the others run.
NodeAwaitInput(s, m) ==
  LET n == NodeSelf(s)
      IsDone(state) == LET socket == NodeSocketAt(state, m) IN socket.inbox # <<>> \/ socket.isEnded \/ socket.other = 0 \/ NodeMember(state, n).state = "ended"
      visited == NodeVisit(NodeSetMember(s, n, [state |-> "blocked", next |-> Absent]))
  IN IF IsDone(s) THEN s ELSE IF IsDone(visited) THEN NodeSetMember(visited, n, [state |-> IF NodeMember(visited, n).state = "ended" THEN "ended" ELSE "running"]) ELSE NodeAwaitInput(NodeSettle(visited), m)
