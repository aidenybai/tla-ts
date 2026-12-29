export const TICK_CONFIG = "CONSTANT RunJobs <- TickRunJobs";

export const TICK_BUILTINS = String.raw`  IF id = <<"Module", "processGet">> /\ Arg(args, 2) = SV("nextTick") /\ OrdinaryGetOwnProperty(O(s, Arg(args, 1)), SV("nextTick")) # Absent THEN Get(s, Arg(args, 1), SV("nextTick")) ELSE
  IF id = <<"Module", "nextTick">> THEN TickCall(s, args) ELSE`;

export const TICK_DEFINITIONS = [
  {
    name: "TickSetup",
    arity: 1,
    text: String.raw`TickSetup(host) ==
  LET global == OrdinaryGetOwnProperty(O(host.s, Intrinsic(host.s, "GlobalObject")), SV("process")) IN
  IF IsAbrupt(host) \/ global = Absent THEN host ELSE
  LET target == O(host.s, O(host.s, global.get).slots.data).slots.target
      f == HostMethod(host.s, N("nextTick"), 1, TRUE, N("process.nextTick"), "nextTick", Empty)
  IN Ok(CreateDataProperty(f.s, target, SV("nextTick"), Val(f)).s, Val(host))`,
  },
  {
    name: "TickCall",
    arity: 2,
    text: String.raw`TickCall(s, args) ==
  LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
  IF IsAbrupt(list) THEN list
  ELSE IF ~IsCallable(list.s, Arg(Val(list), 1)) THEN Assert(FALSE, "tla-ts can't run Node's ERR_INVALID_ARG_TYPE, which it doesn't model yet")
  ELSE Ok(EnqueueJob(list.s, [kind |-> "tick", callback |-> Arg(Val(list), 1), args |-> Rest(Val(list), 2), contextFrame |-> list.s.contextFrame]), Undefined)`,
  },
  {
    name: "TickFind",
    arity: 3,
    text: String.raw`TickFind(jobs, isTick, i) ==
  IF i > Len(jobs) \/ (jobs[i].kind = "tick") = isTick THEN i ELSE TickFind(jobs, isTick, i + 1)`,
  },
  {
    name: "TickRunJob",
    arity: 2,
    text: String.raw`TickRunJob(s, i) ==
  LET job == s.jobs[i]
      start == [s EXCEPT !.jobs = IF i = 1 THEN Tail(@) ELSE SubSeq(@, 1, i - 1) \o SubSeq(@, i + 1, Len(@)),
                         !.contextFrame = IF job.kind = "reaction" THEN job.reaction.contextFrame ELSE job.contextFrame]
      r == IF job.kind = "tick" THEN Call([start EXCEPT !.task = [kind |-> "tick"]], job.callback, Undefined, job.args) ELSE RunJob(start, job)
  IN IF IsAbrupt(r) THEN r ELSE Ok([r.s EXCEPT !.task = s.task, !.contextFrame = s.contextFrame], Undefined)`,
  },
  {
    name: "TickRunPromiseJobs",
    arity: 1,
    text: String.raw`TickRunPromiseJobs(s) ==
  LET next == TickFind(s.jobs, FALSE, 1) IN
  IF next > Len(s.jobs) \/ IsExiting(s) THEN Ok(s, Undefined)
  ELSE LET r == TickRunJob(s, next) IN IF IsAbrupt(r) THEN r ELSE TickRunPromiseJobs(r.s)`,
  },
  {
    name: "TickRunJobs",
    arity: 1,
    text: String.raw`TickRunJobs(s) ==
  LET next == TickFind(s.jobs, TRUE, 1) IN
  IF IsExiting(s) THEN Exited(s)
  ELSE IF s.jobs = <<>> /\ \A i \in DOMAIN s.waiters : s.waiters[i].deadline = Empty THEN Ok(s, Undefined)
  ELSE IF s.jobs = <<>> THEN TickRunJobs(TimeOutWaiter(s))
  ELSE LET r == IF next > Len(s.jobs) THEN TickRunPromiseJobs(s) ELSE TickRunJob(s, next) IN
       IF IsAbrupt(r) THEN r ELSE TickRunJobs(r.s)`,
  },
];
