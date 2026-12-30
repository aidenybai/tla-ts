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
  ELSE [r EXCEPT !.s.tasks[Len(r.s.tasks)] = [delay |-> WaitDelay(args)] @@ @]
WaitCheckStop == Assert(FALSE, "tla-ts can't check a function that clears a waiting timer or immediate, as only an action may change what waits")
WaitModuleBuiltin(s, f, m, this, args, nt) ==
  IF m = "clearImmediate" /\ ~WaitIsOpen(s) /\ WaitIsKept(s, Arg(Val(CreateListFromArrayLike(s, Arg(args, 3), "all")), 1)) THEN WaitCheckStop
  ELSE ModuleBuiltin(s, f, m, this, args, nt)
WaitIsOpen(s) == "waits" \in DOMAIN s.writeMark
WaitIsTimer(task) == "delay" \in DOMAIN task
WaitIsTimed(task) == WaitIsTimer(task) \/ task.kind = "immediate"
WaitInLine(tasks, i, j) == WaitIsTimer(tasks[j]) /\ tasks[j].delay = tasks[i].delay
WaitBound(tasks, i) == IF "early" \in DOMAIN tasks[i] THEN tasks[i].early ELSE i - 1
WaitIsShorter(tasks, i, j) == WaitIsTimer(tasks[j]) /\ tasks[j].delay < tasks[i].delay
WaitIsBlocked(tasks, i) == \E j \in 1..WaitBound(tasks, i) : WaitIsShorter(tasks, i, j)
WaitIsHead(tasks, i) == \A j \in 1..(i - 1) : ~WaitInLine(tasks, i, j)
WaitHas(tasks, field) == \E i \in DOMAIN tasks : ~WaitIsTimer(tasks[i]) /\ field \in DOMAIN tasks[i]
WaitCanRun(tasks, i) ==
  /\ WaitIsTimer(tasks[i])
  /\ WaitIsHead(tasks, i)
  /\ "isDue" \in DOMAIN tasks[i] \/ ~WaitIsBlocked(tasks, i)
  /\ ~WaitHas(tasks, "isDue")
  /\ "isHeld" \in DOMAIN tasks[i] => ~WaitHas(tasks, "isNext")
WaitWithout(tasks, i) ==
  [k \in 1..(Len(tasks) - 1) |->
     LET task == tasks[IF k < i THEN k ELSE k + 1] IN
     IF "early" \in DOMAIN task /\ task.early >= i THEN [task EXCEPT !.early = @ - 1] ELSE task]
WaitField(task, field, isKept) == IF isKept THEN task ELSE [name \in DOMAIN task \ {field} |-> task[name]]
WaitUndue(tasks) == [i \in DOMAIN tasks |-> IF WaitIsTimer(tasks[i]) THEN WaitField(tasks[i], "isDue", FALSE) ELSE tasks[i]]
WaitCleared(tasks, i) ==
  LET next == IF WaitIsTimer(tasks[i]) /\ WaitIsHead(tasks, i) THEN {j \in (i + 1)..Len(tasks) : WaitInLine(tasks, i, j)} ELSE {} IN
  IF next = {} THEN WaitWithout(tasks, i)
  ELSE LET j == CHOOSE j \in next : \A k \in next : j <= k IN
       WaitWithout([tasks EXCEPT ![j] = [early |-> WaitBound(tasks, i)] @@ @], i)
WaitTaken(tasks, i) ==
  IF "isDue" \in DOMAIN tasks[i] THEN WaitWithout(tasks, i)
  ELSE LET kept == WaitUndue(tasks) IN
       WaitWithout([k \in DOMAIN kept |-> IF k > i /\ WaitInLine(kept, i, k) THEN [isDue |-> TRUE] @@ kept[k] ELSE kept[k]], i)
WaitNormal(tasks) ==
  LET groups == {tasks[i].group : i \in {i \in DOMAIN tasks : "group" \in DOMAIN tasks[i]}} IN
  [i \in DOMAIN tasks |->
     IF ~WaitIsTimer(tasks[i]) THEN [tasks[i] EXCEPT !.group = Cardinality({group \in groups : group <= @})]
     ELSE WaitField(WaitField(WaitField(tasks[i], "early", "early" \in DOMAIN tasks[i] /\ \E j \in (tasks[i].early + 1)..(i - 1) : WaitIsShorter(tasks, i, j)),
                              "isDue", WaitIsBlocked(tasks, i)),
                    "isHeld", WaitHas(tasks, "isNext"))]
WaitPlaced(tasks, isTimerStep) ==
  LET immediates == {i \in DOMAIN tasks : ~WaitIsTimer(tasks[i])}
      isNext == immediates # {} /\ (isTimerStep \/ WaitHas(tasks, "isNext"))
      last == Cardinality(DOMAIN tasks) + 1
      Placed(i) ==
        IF "isNew" \notin DOMAIN tasks[i] THEN tasks[i]
        ELSE IF i \in immediates THEN [group |-> last] @@ WaitField(tasks[i], "isNew", FALSE)
        ELSE IF isNext THEN [isHeld |-> TRUE] @@ WaitField(tasks[i], "isNew", FALSE)
        ELSE WaitField(tasks[i], "isNew", FALSE)
  IN [i \in DOMAIN tasks |-> IF isTimerStep /\ i \in immediates THEN [isNext |-> TRUE] @@ Placed(i) ELSE Placed(i)]
WaitSorted(tasks) ==
  LET placed == [i \in DOMAIN tasks |->
                   IF "early" \in DOMAIN tasks[i] THEN [tasks[i] EXCEPT !.early = Cardinality({j \in 1..@ : WaitIsTimer(tasks[j])})] ELSE tasks[i]]
  IN SelectSeq(placed, WaitIsTimer) \o SelectSeq(placed, LAMBDA task : ~WaitIsTimer(task))
WaitClearTimer(s, timer) ==
  LET found == {i \in DOMAIN s.tasks : "this" \in DOMAIN s.tasks[i] /\ s.tasks[i].this = timer} IN
  IF found # {} THEN [s EXCEPT !.tasks = WaitCleared(@, CHOOSE i \in found : TRUE)]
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
  LET cell == AllocCell(s, [values |-> <<>>, keys |-> <<>>, remaining |-> 0])
      store == Alloc(cell.s, MakeObject(Null, "weakMap", [weakMapData |-> <<>>]))
      element == PrivateElement([type |-> "private", id |-> 0, description |-> <<>>], "field", store.v, Undefined, Undefined)
      global == Intrinsic(s, "GlobalObject").id
      stamped == WaitStamped(store.s, "${MODULE_ORIGIN}", 1)
      Held(objs) == HeapSet(objs, store.v.id, [HeapGet(objs, store.v.id) EXCEPT !.slots.weakMapData = store.v :> cell.v])
  IN [stamped EXCEPT !.objs = HeapSet(Held(@), global, [HeapGet(@, global) EXCEPT !.privs = Append(@, element)]),
                     !.writeMark = [waits |-> "", isTimerStep |-> FALSE, opened |-> <<>>] @@ @]
WaitValues(tasks) == ConcatMap(tasks, LAMBDA task : <<task.callback, task.this, task.contextFrame>> \o task.args)
WaitPlain(task) ==
  [field \in (DOMAIN task \ WaitHeld) \cup {"count"} |-> IF field = "count" THEN Len(task.args) ELSE task[field]]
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
      tasks == [i \in DOMAIN slots.keys |-> WaitTask(slots.keys[i], slots.values, WaitOffset(slots.keys, i))]
  IN [s EXCEPT !.tasks = tasks, !.writeMark = [waits |-> "", isTimerStep |-> FALSE, opened |-> tasks] @@ @]
WaitNumbered(tasks) ==
  LET IsSame(i, j) == tasks[j].origin = tasks[i].origin /\ tasks[j].call = tasks[i].call
      first == [i \in DOMAIN tasks |-> CHOOSE j \in 1..i : IsSame(i, j) /\ \A k \in 1..(j - 1) : ~IsSame(i, k)]
  IN [i \in DOMAIN tasks |->
        [tasks[i] EXCEPT !.call = Cardinality({first[j] : j \in {k \in DOMAIN tasks : tasks[k].origin = tasks[i].origin /\ first[k] <= first[i]}})]]
WaitClosed(s) ==
  IF ~WaitIsOpen(s) THEN s
  ELSE IF s.tasks = s.writeMark.opened THEN [s EXCEPT !.tasks = <<>>] ELSE
  LET cell == WaitCell(s)
      tasks == WaitNumbered(WaitNormal(WaitSorted(WaitPlaced(s.tasks, s.writeMark.isTimerStep))))
      slots == [values |-> WaitValues(tasks), keys |-> [i \in DOMAIN tasks |-> WaitPlain(tasks[i])], remaining |-> 0]
  IN [s EXCEPT !.tasks = <<>>, !.objs = HeapSet(@, cell.id, [HeapGet(@, cell.id) EXCEPT !.slots = slots])]
WaitSettled(s) ==
  IF \A i \in DOMAIN s.tasks : WaitIsTimed(s.tasks[i]) THEN Ok(s, Undefined)
  ELSE IF \E i \in DOMAIN s.tasks : WaitIsTimed(s.tasks[i])
  THEN Assert(FALSE, "tla-ts can't tell when Node runs its other tasks among waiting timers and immediates")
  ELSE RunTasks(s)
WaitLoad(s) == LET r == WaitSettled(s) IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = WaitSetup(@)]
WaitLoadAwaited(s) == LET r == RunTasks(s) IN IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = WaitSetup(@)]
WaitStamped(s, origin, call) ==
  [s EXCEPT !.tasks = [i \in DOMAIN @ |-> IF "origin" \in DOMAIN @[i] THEN @[i] ELSE [origin |-> origin, call |-> call, isNew |-> TRUE] @@ @[i]]]
WaitRun(s, i, tasks) ==
  LET task == s.tasks[i]
      r == RunTask([s EXCEPT !.tasks = tasks, !.task = [kind |-> "timer"]], task)
      j == IF IsAbrupt(r) THEN UncaughtThen(r) ELSE SettleJobs([r.s EXCEPT !.task = s.task])
  IN IF IsAbrupt(j) THEN IF IsExiting(j.s) THEN j ELSE [j EXCEPT !.c.target = [task |-> task.kind, origin |-> task.origin] @@ @]
     ELSE [j EXCEPT !.s = WaitStamped(@, task.origin, task.call)]
WaitRunImmediates(s, immediates) ==
  IF immediates = <<>> THEN Ok(s, Undefined) ELSE
  LET found == {i \in DOMAIN s.tasks : s.tasks[i].this = Head(immediates)} IN
  IF found = {} THEN WaitRunImmediates(s, Tail(immediates)) ELSE
  LET i == CHOOSE i \in found : TRUE
      r == WaitRun(s, i, WaitWithout(s.tasks, i))
  IN IF IsAbrupt(r) THEN r ELSE WaitRunImmediates(r.s, Tail(immediates))
WaitRunRound(s) ==
  LET due == IF WaitHas(s.tasks, "isDue") THEN s.tasks
             ELSE [i \in DOMAIN s.tasks |->
                     IF WaitIsTimer(s.tasks[i]) THEN WaitField(WaitField(s.tasks[i], "isDue", FALSE), "isHeld", FALSE)
                     ELSE IF "isNext" \in DOMAIN s.tasks[i] THEN [isDue |-> TRUE] @@ WaitField(s.tasks[i], "isNext", FALSE)
                     ELSE s.tasks[i]]
      waiting == SelectSeq(due, LAMBDA task : ~WaitIsTimer(task))
      together == SelectSeq(waiting, LAMBDA task : task.group = waiting[1].group)
  IN WaitRunImmediates([s EXCEPT !.tasks = due], [i \in DOMAIN together |-> together[i].this])
WaitRunTask(s, i) == IF i = 0 THEN WaitRunRound(s) ELSE WaitRun([s EXCEPT !.writeMark.isTimerStep = TRUE], i, WaitTaken(s.tasks, i))`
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
WaitData(s) ==
  LET store == WaitStore(s)
      data == Slots(s, store).weakMapData
  IN [promise \in DOMAIN data \ {store} |-> data[promise]]
WaitWithData(s, data) ==
  LET store == WaitStore(s) IN
  [s EXCEPT !.objs = HeapSet(@, store.id, [HeapGet(@, store.id) EXCEPT !.slots.weakMapData = (store :> WaitCell(s)) @@ data])]
WaitIsPending(r) == r.c.type # "throw" /\ IsPromise(r.s, Val(r)) /\ Slots(r.s, Val(r)).state = "pending"
WaitRecorded(r, call) ==
  IF ~WaitIsPending(r) THEN r.s ELSE
  LET data == WaitData(r.s)
      known == IF Val(r) \in DOMAIN data THEN data[Val(r)].calls ELSE {}
  IN IF call \in known THEN r.s ELSE WaitWithData(r.s, (Val(r) :> [type |-> "calls", calls |-> known \cup {call}]) @@ data)
WaitSettledCalls(s) == LET data == WaitData(s) IN {promise \in DOMAIN data : Slots(s, promise).state # "pending"}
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
      calls == {t.tasks[i].call : i \in {i \in DOMAIN t.tasks : t.tasks[i].origin = origin}}
  IN IF ~isChanged /\ t.tasks = s.tasks /\ WaitData(t) = WaitData(s) THEN {}
     ELSE IF Cardinality(calls) > ${mostCalls} /\ WaitLimit(call.name, ${mostCalls}) THEN {}
     ELSE {StepEnd(t)}
WaitChangedOf(s, name, documented, isAwaited, r) ==
  WaitStepOf(s, r, [shown |-> ShownName(name) \o " rejects: ", at |-> "", name |-> name, documented |-> documented, isAwaited |-> isAwaited], IsChanged(s, r))
WaitActionOf(s, name, converted, documented, a, shown, at) ==
  UNION {LET place == " (arguments " \o ToString(SubSeq(a, 2, Len(a))) \o at \o ")" IN
         IF IsExiting(r.s) THEN ExitStep(converted.s, r.s)
         ELSE IF r.c.type = "throw" /\ IsFault(r, documented) THEN Assert(FALSE, shown \o WaitText(r) \o place)
         ELSE WaitStepOf(converted.s, r, [shown |-> shown, at |-> place, name |-> name, documented |-> documented, isAwaited |-> FALSE], r.s.written) : r \in ModelRuns(converted.s, name, converted.args)}
WaitStart(s, origin) == [WaitOpened(StepStart(s)) EXCEPT !.writeMark.waits = origin]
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
  UNION {WaitTaskOf(s, i) : i \in {i \in DOMAIN s.tasks : s.tasks[i].origin = a[2] /\ WaitCanRun(s.tasks, i)}}
WaitOldestTimerOf(a) ==
  IF ~WaitHasTask(a[1], TRUE, a[2]) THEN {} ELSE
  LET s == WaitOpened(StepStart(a[1]))
      timers == {i \in DOMAIN s.tasks : s.tasks[i].origin = a[2] /\ WaitIsTimer(s.tasks[i])}
      oldest == CHOOSE i \in timers : \A j \in timers : i <= j
  IN IF ~WaitCanRun(s.tasks, oldest) THEN {} ELSE WaitTaskOf(s, oldest)
WaitImmediatesOf(state) ==
  IF WaitHasTask(state, FALSE, "") THEN WaitTaskOf(WaitOpened(StepStart(state)), 0) ELSE {}`;

const CHECK_STEP = /^(\w+StepOf)\(s, name, args/;

export const getWaitingCheck = (text: string) => {
  const name = CHECK_STEP.exec(text)?.[1];
  if (name === undefined) return "";
  const documented = text.includes("documented)") ? "documented" : '{"never"}';
  const isAwaited = name.startsWith("Awaited") ? "TRUE" : "FALSE";
  return `Wait${text.replaceAll("ChangedOf(s, ", `WaitChangedOf(s, name, ${documented}, ${isAwaited}, `)}`;
};
