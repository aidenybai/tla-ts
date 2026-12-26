export const TICK_CONFIG = "CONSTANT RunJobs <- TickRunJobs";

// The part of ProgramCallBuiltin that gives process.nextTick and runs a call of it.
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
    name: "TickRunJob",
    arity: 2,
    text: String.raw`TickRunJob(s, i) ==
  LET job == s.jobs[i]
      start == [s EXCEPT !.jobs = SubSeq(@, 1, i - 1) \o SubSeq(@, i + 1, Len(@)),
                         !.contextFrame = IF job.kind = "reaction" THEN job.reaction.contextFrame ELSE job.contextFrame]
      r == IF job.kind = "tick" THEN Call([start EXCEPT !.task = [kind |-> "tick"]], job.callback, Undefined, job.args) ELSE RunJob(start, job)
  IN IF IsAbrupt(r) THEN r ELSE Ok([r.s EXCEPT !.task = s.task, !.contextFrame = s.contextFrame], Undefined)`,
  },
  {
    name: "TickRunPromiseJobs",
    arity: 1,
    text: String.raw`TickRunPromiseJobs(s) ==
  LET rest == {i \in DOMAIN s.jobs : s.jobs[i].kind # "tick"} IN
  IF rest = {} \/ IsExiting(s) THEN Ok(s, Undefined)
  ELSE LET r == TickRunJob(s, CHOOSE i \in rest : \A j \in rest : i <= j) IN IF IsAbrupt(r) THEN r ELSE TickRunPromiseJobs(r.s)`,
  },
  {
    name: "TickRunJobs",
    arity: 1,
    text: String.raw`TickRunJobs(s) ==
  LET ticks == {i \in DOMAIN s.jobs : s.jobs[i].kind = "tick"} IN
  IF IsExiting(s) THEN Exited(s)
  ELSE IF s.jobs = <<>> /\ \A i \in DOMAIN s.waiters : s.waiters[i].deadline = Empty THEN Ok(s, Undefined)
  ELSE IF s.jobs = <<>> THEN TickRunJobs(TimeOutWaiter(s))
  ELSE LET r == IF ticks = {} THEN TickRunPromiseJobs(s) ELSE TickRunJob(s, CHOOSE i \in ticks : \A j \in ticks : i <= j) IN
       IF IsAbrupt(r) THEN r ELSE TickRunJobs(r.s)`,
  },
];
