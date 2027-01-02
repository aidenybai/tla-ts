import { getGeneratedDefinition } from "./library";

const DEFAULT_THREADS = 4;
const MOST_THREADS = 1024;
const MOST_CHOICES = 1000;

const WORK_STOP = "tla-ts can't tell when Node finishes zlib's work among other tasks";

export const ORDER_VIEW = "OrderView";

export const getOrderView = (config: string) =>
  config.split("\n").includes(`VIEW ${ORDER_VIEW}`) ? ORDER_VIEW : undefined;

// Node reads UV_THREADPOOL_SIZE with C's atoi.
const getThreadCount = (setting: string | undefined) => {
  if (setting === undefined) return DEFAULT_THREADS;
  const count = Number.parseInt(setting, 10) || 1;
  return count < 0 ? MOST_THREADS : Math.min(count, MOST_THREADS);
};

// Node's loop fires timers, then ends the work that its poll phase finds, then runs the immediates.
const DEFINITIONS = String.raw`OrderNames == <<"deflate", "inflate", "gzip", "gunzip", "deflateRaw", "inflateRaw", "unzip", "brotliDecompress", "brotliCompress">>
OrderField(s, name) == IF name \in DOMAIN s.time THEN s.time[name] ELSE <<>>
OrderStripped(s) == [s EXCEPT !.time = [name \in DOMAIN @ \ {"calls", "log", "order"} |-> @[name]]]
OrderCalls(s, handle, mode) ==
  LET calls == OrderField(s, "calls") IN
  IF \E i \in DOMAIN calls : calls[i].handle = handle THEN calls
  ELSE Append(calls, [handle |-> handle, name |-> OrderNames[NumToInt(mode.value)]])
OrderCallText(calls, handle) ==
  LET first == CHOOSE i \in DOMAIN calls : calls[i].handle = handle
  IN calls[first].name \o " call " \o ToString(Cardinality({i \in 1..first : calls[i].name = calls[first].name}))
OrderTasks(s, kinds) == SelectSeq(s.tasks, LAMBDA task : task.kind \in kinds)
OrderLap(s) == [isPolling |-> FALSE, timers |-> OrderTasks(s, {"timer", "delayTimer"}), works |-> Len(OrderTasks(s, {"work"}))]
OrderNextLap(s, lap, tasks) ==
  CASE tasks[1].kind = "immediate" -> OrderLap(s)
    [] tasks[1].kind = "work" -> [lap EXCEPT !.isPolling = TRUE, !.works = @ - 1]
    [] OTHER -> [lap EXCEPT !.works = Len(OrderTasks(s, {"work"}))]
OrderChoices(s, lap) ==
  LET timers == OrderTasks(s, {"timer", "delayTimer"})
      works == OrderTasks(s, {"work"})
      immediates == OrderTasks(s, {"immediate"})
  IN (IF ~lap.isPolling /\ timers # <<>> /\ \E i \in DOMAIN lap.timers : lap.timers[i] = timers[1] THEN <<<<timers[1]>>>> ELSE <<>>)
     \o [i \in 1..(IF lap.works < OrderThreads THEN lap.works ELSE OrderThreads) |-> <<works[i]>>]
     \o (IF immediates = <<>> THEN <<>> ELSE <<immediates>>)
OrderLogged(s, tasks) ==
  Append(OrderField(s, "log"), [kind |-> tasks[1].kind, count |-> Len(tasks),
                                call |-> IF tasks[1].kind = "work" THEN OrderCallText(s.time.calls, tasks[1].this) ELSE "the timer"])
OrderChosen(s, tasks, choice, count) ==
  [s EXCEPT !.time = [log |-> OrderLogged(s, tasks),
                      taken |-> IF count = 1 THEN @.taken ELSE Append(@.taken, [choice |-> choice, count |-> count, isBlind |-> FALSE, fact |-> [isOrder |-> TRUE]])] @@ @]
OrderRunBatch(s, tasks) ==
  IF tasks = <<>> THEN Ok(s, Undefined)
  ELSE IF \A i \in DOMAIN s.tasks : s.tasks[i] # tasks[1] THEN OrderRunBatch(s, Tail(tasks)) ELSE
  LET at == CHOOSE i \in DOMAIN s.tasks : s.tasks[i] = tasks[1]
      r == RunTask([s EXCEPT !.tasks = SubSeq(@, 1, at - 1) \o SubSeq(@, at + 1, Len(@)), !.task = [kind |-> "timer"]], tasks[1])
  IN IF IsAbrupt(r) THEN r ELSE
  LET j == RunJobs([r.s EXCEPT !.task = s.task]) IN IF IsAbrupt(j) THEN j ELSE
  LET u == UnhandledRejection(j.s) IN IF IsAbrupt(u) THEN u ELSE OrderRunBatch(u.s, Tail(tasks))
OrderRunTasks(s) == OrderRunFrom(s, OrderLap(s))
OrderRunFrom(s, last) ==
  LET ready == SelectSeq(s.tasks, LAMBDA task : IsReadyTask(s, task))
      hasWork == \E i \in DOMAIN ready : ready[i].kind = "work"
      lap == IF OrderTasks(s, {"immediate"}) = <<>> THEN OrderLap(s) ELSE last
      choices == OrderChoices(s, lap)
      count == Len(choices)
      forced == s.time.forced
      j == Len(s.time.taken) + 1
      choice == IF count > 1 /\ forced \notin {Empty, ClockProbe} /\ j <= Len(forced) THEN forced[j] ELSE 1
  IN IF ready = <<>> THEN Ok(s, Undefined)
     ELSE IF \E i \in DOMAIN ready : ready[i].kind \notin {"work", "timer", "delayTimer", "immediate"}
     THEN IF hasWork THEN Assert(FALSE, "${WORK_STOP}") ELSE RunTasks(s)
     ELSE IF Len(OrderTasks(s, {"timer", "delayTimer"})) > 1 /\ OrderTasks(s, {"delayTimer"}) # <<>> THEN DelayTimerStop
     ELSE IF count > 1 /\ ~hasWork THEN TasksStop(s, ready)[1]
     ELSE IF count > 1 /\ forced = Empty THEN Assert(FALSE, "${WORK_STOP} outside a step or a load, which alone take each order")
     ELSE IF count > 1 /\ j > ${MOST_CHOICES} THEN Assert(FALSE, "tla-ts can't take each order of a step whose zlib work and other tasks give more than ${MOST_CHOICES.toLocaleString("en-US")} choices")
     ELSE LET chosen == OrderChosen(s, choices[choice], choice, count) IN
     IF count > 1 /\ forced = ClockProbe THEN Exited([chosen EXCEPT !.exitCode = 0]) ELSE
     LET r == OrderRunBatch(chosen, choices[choice]) IN
     IF IsAbrupt(r) THEN r ELSE OrderRunFrom(r.s, OrderNextLap(r.s, lap, choices[choice]))
OrderIsChosen(s) == \E i \in DOMAIN s.time.taken : "isOrder" \in DOMAIN s.time.taken[i].fact
OrderEventText(log, i) ==
  LET same == {k \in DOMAIN log : log[k].kind = log[i].kind /\ log[k].call = log[i].call}
      number == ToString(Cardinality({k \in same : k <= i}))
  IN CASE log[i].kind = "work" -> (IF Cardinality(same) = 1 THEN "" ELSE "write " \o number \o " of ") \o log[i].call \o " finishes"
       [] log[i].kind = "immediate" -> IF log[i].count = 1 THEN "the immediate runs" ELSE "the " \o ToString(log[i].count) \o " immediates run"
       [] OTHER -> IF Cardinality(same) = 1 THEN "the timer fires" ELSE "timer " \o number \o " fires"
OrderText(s) == ClockJoin([i \in DOMAIN s.time.log |-> (IF i = 1 THEN "" ELSE ", then ") \o OrderEventText(s.time.log, i)])
OrderEnd(s, end) == IF OrderIsChosen(s) THEN [end EXCEPT !.time = [order |-> OrderText(s)] @@ @] ELSE end
OrderKept(s, end) == IF OrderIsChosen(s) THEN [end EXCEPT !.time = [log |-> s.time.log, taken |-> s.time.taken] @@ @] ELSE end
OrderShown(s, shown) ==
  IF "order" \in DOMAIN s.time THEN shown @@ ("task order" :> s.time.order) ELSE shown
OrderTrace(s) ==
  LET facts == SelectSeq(s.time.taken, LAMBDA way : "isOrder" \notin DOMAIN way.fact)
      order == IF OrderIsChosen(s) THEN <<OrderText(s)>> ELSE <<>>
      clock == IF facts = <<>> THEN <<>>
               ELSE <<"the host's clock gives " \o ClockJoin([i \in DOMAIN facts |-> (IF i = 1 THEN "" ELSE ", ") \o ClockFactText(s.time, facts[i].fact)])>>
      parts == clock \o order
  IN parts = <<>> \/ PrintT("tla-ts takes the run where " \o ClockJoin([i \in DOMAIN parts |-> (IF i = 1 THEN "" ELSE ", and where ") \o parts[i]]))`;

export const getOrderDefinitions = (threadSetting: string | undefined) => [
  { name: "OrderThreads", arity: 0, text: `OrderThreads == ${getThreadCount(threadSetting)}` },
  ...DEFINITIONS.split(/\n(?=[A-Z])/).map(getGeneratedDefinition),
];

const MODEL_ALIAS = /^ModelAlias == (ApplyTo\(\w+, (\w+)\))$/m;

export const getOrderedSteps = (steps: string, isWorking: boolean) =>
  isWorking
    ? steps
        .replace(
          /^StepEnd\(s\) == (Clock\w+End\(RandomStepEnd\(CanonicalState\(\[)WithoutMatch\(s\)(.*)$/m,
          "StepEnd(s) == OrderEnd(s, $1OrderStripped(WithoutMatch(s))$2)",
        )
        .replace(
          MODEL_ALIAS,
          (_match, applied: string, view: string) =>
            `ModelAlias == OrderShown(${view}, ${applied})\n${ORDER_VIEW} == OrderStripped(${view})`,
        )
        .replace(/^(\w*SymmetricView\w* == ApplyTo\(\w+, )(\w+)\)$/m, "$1OrderStripped($2))")
        .replace(/^(Completed\(r\) == .* THEN )(Assert)/m, "$1OrderTrace(r.s) /\\ $2")
        .replace(
          /^( +end == .*\[r EXCEPT !\.s = )(ClockStepEnd\(.*\))\] ELSE r$/m,
          "$1OrderKept(r.s, $2)] ELSE r",
        )
        .replace(/CanonicalState\(\[r\.s EXCEPT/g, "CanonicalState([OrderStripped(r.s) EXCEPT")
        .replace(
          /^(.* THEN )(Assert\(FALSE, (?:shown|OutcomeText|UnsettledText|AwaitedText))/gm,
          "$1OrderTrace(r.s) /\\ $2",
        )
        .replace(/ClockTrace\(/g, "OrderTrace(")
    : steps.replace(
        MODEL_ALIAS,
        (match, _applied: string, view: string) => `${match}\n${ORDER_VIEW} == ${view}`,
      );
