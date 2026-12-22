export const REACT_MODULE = String.raw`---- MODULE React ----
EXTENDS Integers, Sequences, FiniteSets, TLC

\* The five priorities of React's scheduler, 1 to 5, and the milliseconds after which a task of each
\* expires. A queue is the sequence of the priorities of the tasks that wait, the oldest first.
ReactPriorityNames == <<"immediate", "blocking", "normal", "low", "idle">>
ReactTimeouts == <<-1, 250, 5000, 10000, 1073741823>>

\* The outside events that may come between the start and the end of the work React has.
ReactMostInterruptions == 1

\* The scheduler starts the task that expires first, the oldest of those that expire together. The
\* time between two tasks' arrivals may be any, so a task can start unless an older one's timeout is
\* no longer than its own.
ReactStartable(queue) == {i \in DOMAIN queue : \A older \in 1..(i - 1) : queue[older] > queue[i]}

ReactOutside(queue, outside, interruptions) ==
  IF queue = <<>> \/ interruptions < ReactMostInterruptions THEN outside ELSE {}

\* A slice renders one unit of a task's work and yields. Another task or an outside event is all that
\* can tell one from the start of the whole task.
ReactWork(queue, outside) ==
  LET startable == ReactStartable(queue)
      kinds == IF outside # {} \/ Cardinality(startable) > 1 THEN {"task", "slice"} ELSE {"task"}
  IN {<<kind, ToString(i) \o " " \o ReactPriorityNames[queue[i]], "">> : kind \in kinds, i \in startable}

ReactEvents(queue, outside, interruptions) ==
  LET allowed == ReactOutside(queue, outside, interruptions) IN allowed \cup ReactWork(queue, allowed)
====
`;

export const REACT_DEFINITIONS = REACT_MODULE.slice(
  REACT_MODULE.indexOf("\\*"),
  REACT_MODULE.lastIndexOf("===="),
).trim();

export const REACT_NAMES = [...REACT_DEFINITIONS.matchAll(/^(\w+)(?:\(.*?\))? ==/gm)].map(
  (match) => match[1],
);
