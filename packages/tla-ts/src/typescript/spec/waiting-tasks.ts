import { getField } from "../../endless-counter";
import type { Value } from "../../values";
import { getGeneratedDefinition } from "./library";

export const WAITING_CONFIG = "CONSTANT ClearTimer <- WaitClearTimer";

export const WAITING_BUILTINS: ReadonlyMap<string, string> = new Map([
  ["Global", "WaitGlobalBuiltin"],
  ["Module", "WaitModuleBuiltin"],
]);

export const isWaitingKey = (key: Value | undefined) => getField(key, "goal") === "waiting";

export const MODULE_ORIGIN = "module load";

export const WAITING_DEFINITIONS = String.raw`WaitDelay(args) ==
  LET delay == Arg(args, 2) IN
  IF delay = Undefined THEN 1
  ELSE IF "host" \in DOMAIN delay THEN Assert(FALSE, "tla-ts can't run a timer of a delay, which the host picks")
  ELSE LET whole == NumTruncate(delay.value) IN IF whole < 1 THEN 1 ELSE whole
WaitGlobalBuiltin(s, f, m, this, args, nt) ==
  LET r == GlobalBuiltin(s, f, m, this, args, nt) IN
  IF m # "setTimeout" \/ Len(r.s.tasks) = Len(s.tasks) THEN r
  ELSE LET delay == WaitDelay(args)
           start == WaitNewStart(s.tasks)
       IN [r EXCEPT !.s = WaitWithClock([@ EXCEPT !.tasks[Len(s.tasks) + 1] = [delay |-> delay, start |-> start] @@ @], {WaitTimerSet(c, delay, start) : c \in WaitClock(s)})]
WaitCheckStop == Assert(FALSE, "tla-ts can't check a function that clears a waiting timer or immediate, as only an action may change what waits")
WaitModuleBuiltin(s, f, m, this, args, nt) ==
  IF m # "clearImmediate" THEN ModuleBuiltin(s, f, m, this, args, nt) ELSE
  LET immediate == Arg(Val(CreateListFromArrayLike(s, Arg(args, 3), "all")), 1)
      found == {i \in WaitImmediates(s.tasks) : s.tasks[i].this = immediate}
      r == ModuleBuiltin(s, f, m, this, args, nt)
  IN IF ~WaitIsOpen(s) /\ WaitIsKept(s, immediate) THEN WaitCheckStop
     ELSE IF found = {} \/ IsAbrupt(r) THEN r
     ELSE [r EXCEPT !.s = WaitWithClock(@, {WaitImmediateCleared(c, s.tasks, WaitFirst(found)) : c \in WaitClock(s)})]
WaitIsOpen(s) == "waits" \in DOMAIN s.writeMark
WaitIsTimer(task) == "delay" \in DOMAIN task
WaitIsTimed(task) == WaitIsTimer(task) \/ task.kind = "immediate"
WaitListed(tasks, delay) == {i \in DOMAIN tasks : WaitIsTimer(tasks[i]) /\ tasks[i].delay = delay}
WaitImmediates(tasks) == {i \in DOMAIN tasks : tasks[i].kind = "immediate"}
WaitFirst(found) == CHOOSE i \in found : \A j \in found : i <= j
WaitWithout(tasks, i) == SubSeq(tasks, 1, i - 1) \o SubSeq(tasks, i + 1, Len(tasks))
WaitNow == 0
WaitPass == -1
WaitNewStart(tasks) ==
  LET starts == {WaitPass} \cup {tasks[i].start : i \in {i \in DOMAIN tasks : WaitIsTimer(tasks[i])}} IN
  (CHOOSE start \in starts : \A other \in starts : start <= other) - 1
WaitPlainSet(items) == {item : item \in items}
WaitUnbound(bounds, time) == [pair \in {pair \in DOMAIN bounds : pair[1] # time /\ pair[2] # time} |-> bounds[pair]]
WaitLater(bounds) == [pair \in {pair \in DOMAIN bounds : pair[1] # WaitNow} |-> bounds[pair]]
WaitBound(bounds, left, right) == IF left = right THEN 0 ELSE bounds[<<left, right>>]
WaitLefts(bounds, right) == {right} \cup {pair[1] : pair \in {pair \in DOMAIN bounds : pair[2] = right}}
WaitRights(bounds, left) == {left} \cup {pair[2] : pair \in {pair \in DOMAIN bounds : pair[1] = left}}
WaitCut(bounds, left, right, most) ==
  IF <<right, left>> \in DOMAIN bounds /\ bounds[<<right, left>>] + most < 0 THEN {}
  ELSE IF <<left, right>> \in DOMAIN bounds /\ bounds[<<left, right>>] <= most THEN {bounds}
  ELSE LET through == {pair \in WaitPlainSet(WaitLefts(bounds, left) \X WaitRights(bounds, right)) : pair[1] # pair[2]}
           Through(pair) == WaitBound(bounds, pair[1], left) + most + WaitBound(bounds, right, pair[2])
       IN {[pair \in WaitPlainSet(DOMAIN bounds \cup through) |->
              IF pair \notin through \/ (pair \in DOMAIN bounds /\ bounds[pair] <= Through(pair)) THEN bounds[pair] ELSE Through(pair)]}
WaitCuts(bounds, cuts) ==
  IF cuts = <<>> THEN {bounds} ELSE UNION {WaitCuts(next, Tail(cuts)) : next \in WaitCut(bounds, Head(cuts)[1], Head(cuts)[2], Head(cuts)[3])}
WaitSetTo(bounds, time, from, delay) ==
  LET kept == WaitUnbound(bounds, time)
      added == ({time} \X WaitRights(kept, from)) \cup (WaitLefts(kept, from) \X {time})
  IN [pair \in WaitPlainSet(DOMAIN kept \cup added) |->
        IF pair \notin added THEN kept[pair]
        ELSE IF pair[1] = time THEN WaitBound(kept, from, pair[2]) + delay
        ELSE WaitBound(kept, pair[1], from) - delay]
WaitIdle ==
  LET idle == [phase |-> "poll", round |-> 0, lists |-> <<>>, current |-> 0, isHeld |-> FALSE, bounds |-> [pair \in {} |-> 0]] IN
  {idle, [idle EXCEPT !.phase = "check"], [idle EXCEPT !.phase = "timers", !.bounds = <<WaitPass, WaitNow>> :> 0]}
WaitClock(s) == IF "clock" \in DOMAIN s.writeMark THEN s.writeMark.clock ELSE WaitIdle
WaitWithClock(s, clock) == [s EXCEPT !.writeMark = [clock |-> clock] @@ @]
WaitTimerSet(c, delay, start) ==
  LET bounds == WaitSetTo(c.bounds, start, WaitNow, 0) IN
  IF \E k \in DOMAIN c.lists : c.lists[k] = delay THEN [c EXCEPT !.bounds = WaitLater(bounds)]
  ELSE [c EXCEPT !.lists = Append(@, delay), !.bounds = WaitLater(WaitSetTo(bounds, delay, start, delay))]
WaitUnlisted(c, delay) ==
  [c EXCEPT !.lists = SelectSeq(@, LAMBDA other : other # delay), !.current = IF @ = delay THEN 0 ELSE @, !.isHeld = @ /\ c.current # delay, !.bounds = WaitUnbound(@, delay)]
WaitTimerCleared(c, tasks, i) ==
  LET kept == [c EXCEPT !.bounds = WaitUnbound(@, tasks[i].start)] IN
  IF WaitListed(tasks, tasks[i].delay) = {i} THEN WaitUnlisted(kept, tasks[i].delay) ELSE kept
WaitImmediateCleared(c, tasks, i) ==
  IF Cardinality({j \in WaitImmediates(tasks) : j <= i}) <= c.round THEN [c EXCEPT !.round = @ - 1] ELSE c
WaitDue(c, start) == {[c EXCEPT !.bounds = bounds] : bounds \in WaitCut(c.bounds, start, WaitPass, -c.current)}
WaitListEnds(c, tasks) ==
  LET listed == WaitListed(tasks, c.current) IN
  IF listed = {} THEN {WaitUnlisted(c, c.current)}
  ELSE LET start == tasks[WaitFirst(listed)].start IN
       {[WaitUnlisted(c, c.current) EXCEPT !.lists = Append(@, c.current), !.bounds = WaitSetTo(bounds, c.current, start, c.current)]
          : bounds \in WaitCut(c.bounds, WaitPass, start, c.current - 1)}
WaitPassed(c, tasks) ==
  CASE c.phase = "poll" -> {[c EXCEPT !.phase = "check", !.round = Cardinality(WaitImmediates(tasks))]}
    [] c.phase = "check" -> IF c.round > 0 THEN {} ELSE {[c EXCEPT !.phase = "timers", !.bounds = WaitLater(WaitSetTo(@, WaitPass, WaitNow, 0))]}
    [] c.current # 0 -> WaitListEnds(c, tasks)
    [] OTHER ->
       {[c EXCEPT !.phase = "poll", !.bounds = WaitUnbound(bounds, WaitPass)] : bounds \in WaitCuts(c.bounds, [k \in DOMAIN c.lists |-> <<WaitPass, c.lists[k], -1>>])}
       \cup UNION {{[c EXCEPT !.current = c.lists[i], !.isHeld = TRUE, !.bounds = bounds] : bounds \in
              WaitCuts(c.bounds, [k \in DOMAIN c.lists |-> IF k = i THEN <<c.lists[i], WaitPass, 0>> ELSE <<c.lists[i], c.lists[k], IF k < i THEN -1 ELSE 0>>])}
              : i \in DOMAIN c.lists}
WaitContains(c, other) ==
  /\ [c EXCEPT !.bounds = <<>>] = [other EXCEPT !.bounds = <<>>]
  /\ \A pair \in DOMAIN c.bounds : pair \in DOMAIN other.bounds /\ other.bounds[pair] <= c.bounds[pair]
WaitReached(found, last, tasks) ==
  LET next == {c \in WaitPlainSet(UNION {WaitPassed(c, tasks) : c \in last}) : c \notin found} IN
  IF next = {} THEN found ELSE WaitReached(WaitPlainSet(found \cup next), next, tasks)
WaitWidest(clock) == {c \in clock : \A other \in clock : other = c \/ ~WaitContains(other, c)}
WaitTimerTaken(clock, tasks, i) ==
  {[c EXCEPT !.bounds = WaitUnbound(@, tasks[i].start)] : c \in
     UNION {IF c.current = tasks[i].delay /\ i = WaitFirst(WaitListed(tasks, c.current)) THEN WaitDue(c, tasks[i].start) ELSE {} : c \in clock}}
WaitCanRun(s, i) == WaitIsTimer(s.tasks[i]) /\ WaitTimerTaken(WaitClock(s), s.tasks, i) # {}
WaitRounds(s) == {c \in WaitClock(s) : c.phase = "check" /\ c.round > 0}
WaitCallers(clock) == {c \in clock : ~c.isHeld}
WaitRenamed(clock, tasks) ==
  LET Placed(time) == IF time < WaitPass THEN WaitPass - (CHOOSE i \in DOMAIN tasks : WaitIsTimer(tasks[i]) /\ tasks[i].start = time) ELSE time
      Known(time) == IF time < WaitPass THEN tasks[WaitPass - time].start ELSE time
      Pairs(bounds) == {<<Placed(pair[1]), Placed(pair[2])>> : pair \in DOMAIN bounds}
  IN {[c EXCEPT !.bounds = [pair \in Pairs(c.bounds) |-> c.bounds[<<Known(pair[1]), Known(pair[2])>>]]] : c \in clock}
WaitGrouped(tasks) ==
  [i \in DOMAIN tasks |->
     IF WaitIsTimer(tasks[i]) THEN tasks[i]
     ELSE [tasks[i] EXCEPT !.group = Cardinality({tasks[j].group : j \in {j \in WaitImmediates(tasks) : tasks[j].group <= @}})]]
WaitSorted(tasks) == SelectSeq(tasks, WaitIsTimer) \o SelectSeq(tasks, LAMBDA task : ~WaitIsTimer(task))
WaitClearTimer(s, timer) ==
  LET found == {i \in DOMAIN s.tasks : WaitIsTimer(s.tasks[i]) /\ s.tasks[i].this = timer} IN
  IF found # {}
  THEN LET i == CHOOSE i \in found : TRUE IN
       WaitWithClock([s EXCEPT !.tasks = WaitWithout(@, i)], {WaitTimerCleared(c, s.tasks, i) : c \in WaitClock(s)})
  ELSE IF "running" \in DOMAIN s.writeMark /\ s.writeMark.running.this = timer
  THEN IF WaitListed(s.tasks, s.writeMark.running.delay) = {} THEN WaitWithClock(s, {WaitUnlisted(c, s.writeMark.running.delay) : c \in WaitClock(s)}) ELSE s
  ELSE IF ~WaitIsOpen(s) /\ WaitIsKept(s, timer) THEN WaitCheckStop ELSE s
WaitHeld == {"callback", "this", "contextFrame", "args"}
WaitStore(s) ==
  LET elements == O(s, Intrinsic(s, "GlobalObject")).privs
      found == {i \in DOMAIN elements : elements[i].key.id = 0}
  IN IF found = {} THEN Undefined ELSE elements[CHOOSE i \in found : TRUE].value
WaitCell(s) == LET store == WaitStore(s) IN IF store = Undefined THEN Undefined ELSE Slots(s, store).weakMapData[store]
WaitIsKept(s, value) ==
  LET cell == WaitCell(s) IN
  cell # Undefined /\ LET slots == Slots(s, cell) IN \E i \in DOMAIN slots.keys : slots.values[WaitOffset(slots.keys, i) + 2] = value
WaitSetup(s) ==
  LET cell == AllocCell(s, [values |-> <<>>, keys |-> <<>>, remaining |-> WaitIdle])
      store == Alloc(cell.s, MakeObject(Null, "weakMap", [weakMapData |-> <<>>]))
      element == PrivateElement([type |-> "private", id |-> 0, description |-> <<>>], "field", store.v, Undefined, Undefined)
      global == Intrinsic(s, "GlobalObject").id
      stamped == WaitStamped(store.s, "${MODULE_ORIGIN}", 1)
      Held(objs) == HeapSet(objs, store.v.id, [HeapGet(objs, store.v.id) EXCEPT !.slots.weakMapData = store.v :> cell.v])
  IN [stamped EXCEPT !.objs = HeapSet(Held(@), global, [HeapGet(@, global) EXCEPT !.privs = Append(@, element)]),
                     !.writeMark = [waits |-> "", opened |-> <<>>, clock |-> IF s.tasks = <<>> THEN WaitIdle ELSE WaitClock(s)] @@ @]
WaitValues(tasks) == ConcatMap(tasks, LAMBDA task : <<task.callback, task.this, task.contextFrame>> \o task.args)
WaitPlain(task) ==
  [field \in (DOMAIN task \ (WaitHeld \cup {"start"})) \cup {"count"} |-> IF field = "count" THEN Len(task.args) ELSE task[field]]
WaitOffset(keys, i) == IF i = 1 THEN 0 ELSE WaitOffset(keys, i - 1) + 3 + keys[i - 1].count
WaitTask(key, values, at) ==
  [field \in (DOMAIN key \ {"count"}) \cup WaitHeld |->
     CASE field = "callback" -> values[at + 1]
       [] field = "this" -> values[at + 2]
       [] field = "contextFrame" -> values[at + 3]
       [] field = "args" -> SubSeq(values, at + 4, at + 3 + key.count)
       [] OTHER -> key[field]]
WaitOpened(s) ==
  LET slots == Slots(s, WaitCell(s))
      tasks == [i \in DOMAIN slots.keys |->
                  LET task == WaitTask(slots.keys[i], slots.values, WaitOffset(slots.keys, i)) IN IF WaitIsTimer(task) THEN [start |-> WaitPass - i] @@ task ELSE task]
  IN [s EXCEPT !.tasks = tasks, !.writeMark = [waits |-> "", opened |-> tasks, clock |-> slots.remaining] @@ @]
WaitNumbered(tasks) ==
  LET IsSame(i, j) == tasks[j].origin = tasks[i].origin /\ tasks[j].call = tasks[i].call
      first == [i \in DOMAIN tasks |-> CHOOSE j \in 1..i : IsSame(i, j) /\ \A k \in 1..(j - 1) : ~IsSame(i, k)]
  IN [i \in DOMAIN tasks |->
        [tasks[i] EXCEPT !.call = Cardinality({first[j] : j \in {k \in DOMAIN tasks : tasks[k].origin = tasks[i].origin /\ first[k] <= first[i]}})]]
WaitClosed(s) ==
  IF ~WaitIsOpen(s) THEN s
  ELSE IF s.tasks = s.writeMark.opened /\ Cardinality(s.writeMark.clock) = Cardinality(Slots(s, WaitCell(s)).remaining) THEN [s EXCEPT !.tasks = <<>>] ELSE
  LET cell == WaitCell(s)
      tasks == WaitNumbered(WaitGrouped(WaitSorted(s.tasks)))
      reached == WaitWidest(WaitReached(s.writeMark.clock, s.writeMark.clock, tasks))
      slots == [values |-> WaitValues(tasks), keys |-> [i \in DOMAIN tasks |-> WaitPlain(tasks[i])],
                remaining |-> WaitRenamed(reached, tasks)]
  IN [s EXCEPT !.tasks = <<>>, !.objs = HeapSet(@, cell.id, [HeapGet(@, cell.id) EXCEPT !.slots = slots])]
WaitSettled(s) ==
  IF \A i \in DOMAIN s.tasks : WaitIsTimed(s.tasks[i]) THEN Ok(s, Undefined)
  ELSE IF \E i \in DOMAIN s.tasks : WaitIsTimed(s.tasks[i])
  THEN Assert(FALSE, "tla-ts can't tell when Node runs its other tasks among waiting timers and immediates")
  ELSE RunTasks(s)
WaitLoad(s) == LET r == WaitSettled(s) IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = WaitSetup(@)]
WaitLoadAwaited(s) == LET r == RunTasks(s) IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = WaitSetup(@)]
WaitStamped(s, origin, call) ==
  LET group == IF WaitIsOpen(s) THEN Len(s.writeMark.opened) + 1 ELSE 1
      Stamped(task) == IF WaitIsTimer(task) THEN [origin |-> origin, call |-> call] @@ task ELSE [origin |-> origin, call |-> call, group |-> group] @@ task
  IN [s EXCEPT !.tasks = [i \in DOMAIN @ |-> IF "origin" \in DOMAIN @[i] THEN @[i] ELSE Stamped(@[i])]]
WaitRun(s, i, clock) ==
  LET task == s.tasks[i]
      r == RunTask([WaitWithClock(s, clock) EXCEPT !.tasks = WaitWithout(@, i), !.task = [kind |-> "timer"]], task)
      j == IF IsAbrupt(r) THEN UncaughtThen(r) ELSE SettleJobs([WaitPeeked(r.s) EXCEPT !.task = s.task])
  IN IF IsAbrupt(j) THEN IF IsExiting(j.s) THEN j ELSE [j EXCEPT !.c.target = [task |-> task.kind, origin |-> task.origin] @@ @]
     ELSE [j EXCEPT !.s = WaitStamped(@, task.origin, task.call)]
WaitPeeked(s) ==
  WaitWithClock(s, UNION {IF c.current = 0 THEN {c} ELSE
    LET listed == WaitListed(s.tasks, c.current) IN
    WaitListEnds(c, s.tasks) \cup (IF listed = {} THEN {} ELSE WaitDue(c, s.tasks[WaitFirst(listed)].start)) : c \in WaitClock(s)})
WaitData(s) ==
  LET store == WaitStore(s)
      data == Slots(s, store).weakMapData
  IN [promise \in DOMAIN data \ {store} |-> data[promise]]
WaitSettledCalls(s) == LET data == WaitData(s) IN {promise \in DOMAIN data : Slots(s, promise).state # "pending"}
WaitRunTimer(s, i) ==
  LET r == WaitRun([s EXCEPT !.writeMark = [running |-> s.tasks[i]] @@ @], i, WaitTimerTaken(WaitClock(s), s.tasks, i)) IN
  IF IsAbrupt(r) THEN r
  ELSE [r EXCEPT !.s = WaitWithClock(@, {[c EXCEPT !.isHeld = c.current # 0 /\ WaitSettledCalls(r.s) = {}] : c \in WaitClock(@)})]
WaitRunImmediates(s, immediates) ==
  IF immediates = <<>> THEN Ok(s, Undefined) ELSE
  LET found == {i \in DOMAIN s.tasks : s.tasks[i].this = Head(immediates)} IN
  IF found = {} THEN WaitRunImmediates(s, Tail(immediates)) ELSE
  LET r == WaitRun(s, CHOOSE i \in found : TRUE, {[c EXCEPT !.round = @ - 1] : c \in WaitClock(s)}) IN
  IF IsAbrupt(r) \/ WaitSettledCalls(r.s) # {} THEN r ELSE WaitRunImmediates(r.s, Tail(immediates))
WaitRunRound(s) ==
  LET waiting == SelectSeq(s.tasks, LAMBDA task : ~WaitIsTimer(task))
      together == SelectSeq(waiting, LAMBDA task : task.group = waiting[1].group)
  IN WaitRunImmediates(WaitWithClock(s, WaitRounds(s)), [i \in DOMAIN together |-> together[i].this])
WaitRunTask(s, i) == IF i = 0 THEN WaitRunRound(s) ELSE WaitRunTimer(s, i)`
  .split(/\n(?=[A-Z])/)
  .map(getGeneratedDefinition);

export const closeWaiting = (text: string) =>
  text.replaceAll("CanonicalState([r.s EXCEPT", "CanonicalState([WaitClosed(r.s) EXCEPT");

export const getWaitingRun = (runs: string) =>
  closeWaiting(runs).replace(
    "ELSE ActionCall(t, call.name, call.args)",
    String.raw`ELSE IF "task" \in DOMAIN call THEN WaitRunTask(t, call.task) ELSE ActionCall(t, call.name, call.args)`,
  );

export const getWaitingSteps = (
  isStrict: boolean,
  mostCalls: number,
  places: ReadonlyMap<string, string>,
) => String.raw`WaitText(r) == ${isStrict ? "CheckText" : "OutcomeText"}(r)
WaitWithData(s, data) ==
  LET store == WaitStore(s) IN
  [s EXCEPT !.objs = HeapSet(@, store.id, [HeapGet(@, store.id) EXCEPT !.slots.weakMapData = (store :> WaitCell(s)) @@ data])]
WaitIsPending(r) == r.c.type # "throw" /\ IsPromise(r.s, Val(r)) /\ Slots(r.s, Val(r)).state = "pending"
WaitRecorded(r, call) ==
  IF ~WaitIsPending(r) THEN r.s ELSE
  LET data == WaitData(r.s)
      known == IF Val(r) \in DOMAIN data THEN data[Val(r)].calls ELSE {}
  IN IF call \in known THEN r.s ELSE WaitWithData(r.s, (Val(r) :> [type |-> "calls", calls |-> known \cup {call}]) @@ data)
WaitIsFault(name, r, documented) == IsFault(r, documented)
WaitLate(s) ==
  LET data == WaitData(s)
      settled == WaitSettledCalls(s)
      Rejection(promise) == ThrowValue(s, Slots(s, promise).result)
      Faults(promise) == IF Slots(s, promise).state # "rejected" THEN {} ELSE {call \in data[promise].calls : WaitIsFault(call.name, Rejection(promise), call.documented)}
      isFalse == \E promise \in settled : IsFulfilledFalse(Ok(s, promise)) /\ \E call \in data[promise].calls : call.isAwaited
      faulty == {promise \in settled : Faults(promise) # {}}
  IN IF settled = {} THEN s
     ELSE IF isFalse THEN LET promise == CHOOSE promise \in settled : IsFulfilledFalse(Ok(s, promise)) /\ \E call \in data[promise].calls : call.isAwaited IN Assert(FALSE, AwaitedText((CHOOSE call \in data[promise].calls : call.isAwaited).name))
     ELSE IF faulty = {} THEN WaitWithData(s, [promise \in DOMAIN data \ settled |-> data[promise]])
     ELSE LET promise == CHOOSE promise \in faulty : TRUE
              call == CHOOSE call \in Faults(promise) : TRUE
          IN Assert(FALSE, call.shown \o WaitText(Rejection(promise)) \o call.at)
WaitLimit(name, calls) == TRUE
WaitStepOf(s, r, call, isChanged) ==
  IF ~isChanged /\ r.s.tasks = s.tasks /\ ~WaitIsPending(r) /\ WaitSettledCalls(r.s) = {} THEN {} ELSE
  LET origin == s.writeMark.waits
      t == WaitLate(WaitStamped(WaitRecorded(r, call), origin, 0))
      calls == {<<t.tasks[i].origin, t.tasks[i].call>> : i \in {i \in DOMAIN t.tasks : t.tasks[i].origin # "${MODULE_ORIGIN}"}}
  IN IF ~isChanged /\ t.tasks = s.tasks /\ WaitData(t) = WaitData(s) THEN {}
     ELSE IF Cardinality(calls) > ${mostCalls} /\ WaitLimit(call.name, ${mostCalls}) THEN {}
     ELSE {StepEnd(t)}
WaitChangedOf(s, name, documented, isAwaited, r) ==
  WaitStepOf(s, r, [shown |-> ShownName(name) \o " rejects: ", at |-> "", name |-> name, documented |-> documented, isAwaited |-> isAwaited], IsChanged(s, r))
WaitActionOf(s, name, converted, documented, a, shown, at) ==
  IF s.writeMark.clock = {} THEN {} ELSE
  UNION {LET place == " (arguments " \o ToString(SubSeq(a, 2, Len(a))) \o at \o ")" IN
         IF IsExiting(r.s) THEN ExitStep(converted.s, r.s)
         ELSE IF r.c.type = "throw" /\ IsFault(r, documented) THEN Assert(FALSE, shown \o WaitText(r) \o place)
         ELSE WaitStepOf(converted.s, r, [shown |-> shown, at |-> place, name |-> name, documented |-> documented, isAwaited |-> FALSE], r.s.written) : r \in ModelRuns(converted.s, name, converted.args)}
WaitStart(s, origin) == [WaitOpened(StepStart(s)) EXCEPT !.writeMark.waits = origin, !.writeMark.clock = WaitCallers(@)]
WaitPlace(origin) == CASE ${Array.from(places.keys(), (origin) => `origin = ${JSON.stringify(origin)} -> ${JSON.stringify(` (at ${places.get(origin)})`)} [] `).join("")}OTHER -> ""
WaitTaskText(task) ==
  (IF task.task = "immediate" THEN "an immediate" ELSE "a timer") \o (IF task.origin = "${MODULE_ORIGIN}" THEN " that the module's load sets" ELSE " that " \o task.origin \o " sets")
WaitTaskOf(s, i) ==
  UNION {IF IsExiting(r.s) THEN ExitStep(s, r.s)
         ELSE IF r.c.type = "throw" THEN Assert(FALSE, WaitTaskText(r.c.target) \o " throws: " \o WaitText(r) \o WaitPlace(r.c.target.origin))
         ELSE {StepEnd(WaitLate(r.s))} : r \in ClockRuns([task |-> i], s)}
WaitHasTask(s, isTimer, origin) ==
  LET keys == Slots(s, WaitCell(s)).keys IN \E i \in DOMAIN keys : WaitIsTimer(keys[i]) = isTimer /\ (isTimer => keys[i].origin = origin)
WaitTimerOf(a) ==
  IF ~WaitHasTask(a[1], TRUE, a[2]) THEN {} ELSE
  LET s == WaitOpened(StepStart(a[1])) IN
  UNION {WaitTaskOf(s, i) : i \in {i \in DOMAIN s.tasks : s.tasks[i].origin = a[2] /\ WaitCanRun(s, i)}}
WaitImmediatesOf(state) ==
  IF ~WaitHasTask(state, FALSE, "") THEN {} ELSE
  LET s == WaitOpened(StepStart(state)) IN IF WaitRounds(s) = {} THEN {} ELSE WaitTaskOf(s, 0)`;

const CHECK_STEP = /^(\w+StepOf)\(s, name, args/;

export const getWaitingCheck = (text: string) => {
  const name = CHECK_STEP.exec(text)?.[1];
  if (name === undefined) return "";
  const documented = text.includes("documented)") ? "documented" : '{"never"}';
  const isAwaited = name.startsWith("Awaited") ? "TRUE" : "FALSE";
  return `Wait${text.replace(" ==", " == IF s.writeMark.clock = {} THEN {} ELSE").replaceAll("ChangedOf(s, ", `WaitChangedOf(s, name, ${documented}, ${isAwaited}, `)}`;
};
