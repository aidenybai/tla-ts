import {
  type DefinitionPatch,
  type GeneratedDefinition,
  getGeneratedDefinition,
  getPatchedDefinitions,
  type Library,
} from "./library";

const DEFINITIONS = [
  `IsTaskNumber(v) == v.type = "number" /\\ "host" \\in DOMAIN v /\\ v.host = "task"`,
  `TaskIn(values) == \\E i \\in DOMAIN values : values[i] \\notin {None, Empty, Absent} /\\ IsTaskNumber(values[i])`,
  `TaskStop == Assert(FALSE, "tla-ts can't use the number that React's scheduler gives a task, as the check numbers the tasks again after each step")`,
  `TaskOf(id) == [type |-> "number", host |-> "task", id |-> id]`,
  `TaskNumber(k) == TaskOf(<<k>>)`,
  `TaskName(v) == IF Len(v.id) = 1 THEN v.id[1] ELSE v.id[2]`,
  `IsHiddenNumber(v) == IsClock(v) \\/ IsTaskNumber(v)`,
  `HiddenNumberText(v) == IF IsClock(v) THEN "a time the host's clock gives" ELSE "the number that React's scheduler gives a task"`,
  `TaskAfter(id) == IF Len(id) = 1 THEN <<id[1] + 1>> ELSE <<id[1] + 1, id[2] + 1, id[3]>>`,
  `NextTaskThen(r) ==
  IF IsAbrupt(r) THEN r ELSE
  LET old == GetValue(r.s, Val(r)) IN
  IF IsAbrupt(old) THEN old ELSE
  LET p == PutValue(old.s, Val(r), TaskOf(TaskAfter(Val(old).id))) IN
  IF IsAbrupt(p) THEN p ELSE Ok(p.s, TaskOf(IF Len(Val(old).id) = 1 THEN Val(old).id ELSE SubSeq(Val(old).id, 1, 2)))`,
  `TaskOrderThen(left, r) ==
  IF IsAbrupt(r) \\/ ~IsTaskNumber(left) \\/ ~IsTaskNumber(Val(r)) THEN BinaryRightThen(left, "-", r)
  ELSE Ok(r.s, IntV(IF left.id[1] < Val(r).id[1] THEN -1 ELSE IF left.id[1] = Val(r).id[1] THEN 0 ELSE 1))`,
  `IsBelowTasks(v) == IsNumber(v) /\\ "host" \\notin DOMAIN v /\\ (NumIsNaN(v.value) \\/ NumLess(v.value, NumFromInt(1)))`,
  `TaskOperands(x, op, y) ==
  CASE IsTaskNumber(x) /\\ IsTaskNumber(y) -> IF op = "=" \\/ Len(x.id) = 1 THEN <<NumFromInt(TaskName(x)), NumFromInt(TaskName(y))>> ELSE TaskStop
    [] IsTaskNumber(x) /\\ IsBelowTasks(y) -> <<NumFromInt(1), y.value>>
    [] IsBelowTasks(x) /\\ IsTaskNumber(y) -> <<x.value, NumFromInt(1)>>
    [] OTHER -> TaskStop`,
  `TaskRelation(x, op, y) ==
  LET pair == TaskOperands(x, op, y) IN
  CASE op = "<" -> NumLess(pair[1], pair[2])
    [] op = ">" -> NumLess(pair[2], pair[1])
    [] op = "<=" -> NumLess(pair[1], pair[2]) \\/ NumEqual(pair[1], pair[2])
    [] op = ">=" -> NumLess(pair[2], pair[1]) \\/ NumEqual(pair[1], pair[2])
    [] OTHER -> NumEqual(pair[1], pair[2])`,
];

export const TASK_CANONICAL = String.raw`\* The state s that a step ends in, with the tasks it holds numbered from 1 in their order. In a
\* model that compares two states, each task also has a name, which the state before the step gives
\* to no other task, and the counter, which is after every task, has the names that s holds.
TaskStepEnd(s, isCompared) ==
  LET r == TagRealm(s, "task")
      holders == TagHolders(s, InitialState, r)
      numbers == Range(holders.numbers)
      order(x, among) == Cardinality({y \in among : y[1] <= x[1]})
      counter == CHOOSE x \in numbers : order(x, numbers) = Cardinality(numbers)
      before == IF Len(counter) = 3 THEN counter[3] ELSE {}
      tasks == numbers \ {counter}
      added == {x \in tasks : x[Len(x)] \notin before}
      free == FreeNumbers(Cardinality(added), 1, before)
      name == [x \in tasks |-> IF x \in added THEN free[order(x, added)] ELSE x[2]]
      names == Range(name)
      number == [x \in numbers |->
                   IF ~isCompared THEN <<order(x, numbers)>>
                   ELSE IF x = counter THEN <<Cardinality(numbers), 1 + (IF names = {} THEN 0 ELSE CHOOSE k \in names : \A other \in names : other <= k), names>>
                   ELSE <<order(x, numbers), name[x]>>]
  IN IF \A x \in numbers : number[x] = x THEN s ELSE RenameTagged(s, holders, number, r)`;

export const getTaskNumberedSteps = (steps: string) =>
  steps.replace(
    /^(StepEnd\(s\) == .*)(RandomStepEnd\(.*, (TRUE|FALSE)\))(\)+)$/m,
    "$1TaskStepEnd($2, $3)$4",
  );

const PATCHES: DefinitionPatch[] = [
  {
    name: "RandomReadStop",
    from: "RandomReadStop(values) == ",
    to: "RandomReadStop(values) == IF TaskIn(values) THEN TaskStop ELSE ",
  },
  {
    name: "RandomEqual",
    from: "[] x = y /\\ ~StackIn(<<x>>)",
    to: `[] TaskIn(<<x, y>>) -> TaskRelation(x, "=", y)
    [] x = y /\\ ~StackIn(<<x>>)`,
  },
  {
    name: "RelationalRightThen",
    from: "THEN HostValueStop(<<lv, Val(r)>>)",
    to: `THEN IF op \\in {"<", ">", "<=", ">="} /\\ TaskIn(<<lv, Val(r)>>)
  THEN Ok(r.s, Bool(TaskRelation(lv, op, Val(r)))) ELSE HostValueStop(<<lv, Val(r)>>)`,
  },
];

export const getTaskNumberDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
): GeneratedDefinition[] => [
  ...DEFINITIONS.map(getGeneratedDefinition),
  ...getPatchedDefinitions(library, overrides, PATCHES),
];
