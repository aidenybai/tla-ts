import {
  type DefinitionPatch,
  type GeneratedDefinition,
  getGeneratedDefinition,
  getPatchedDefinitions,
  type Library,
} from "./library";

const DEFINITIONS = [
  `IsCount(v) == v.type = "number" /\\ "host" \\in DOMAIN v /\\ v.host = "count"`,
  `CountIn(values) == \\E i \\in DOMAIN values : values[i] \\notin {None, Empty, Absent} /\\ IsCount(values[i])`,
  `CountMoved(v, by) == [type |-> "number", host |-> "count", by |-> v.by + by]`,
  `CountStep(v) == IsNumber(v) /\\ "host" \\notin DOMAIN v /\\ NumFitsInt(v.value)`,
  `CountBinary(s, lval, op, rval) ==
  CASE op = "+" /\\ IsCount(lval) /\\ CountStep(rval) -> Ok(s, CountMoved(lval, NumToInt(rval.value)))
    [] op = "+" /\\ IsCount(rval) /\\ CountStep(lval) -> Ok(s, CountMoved(rval, NumToInt(lval.value)))
    [] op = "-" /\\ IsCount(lval) /\\ CountStep(rval) -> Ok(s, CountMoved(lval, -NumToInt(rval.value)))
    [] OTHER -> HostValueStop(<<lval, rval>>)`,
  `UnreadText == [type |-> "string", host |-> "unread"]`,
  `IsUnread(v) == v \\notin {None, Empty, Absent} /\\ v.type = "string" /\\ "host" \\in DOMAIN v /\\ v.host = "unread"`,
  `IsCalledByModel(s) ==
  /\\ s.task.kind = "main"
  /\\ s.callers # Null
  /\\ s.callers.next = Null`,
  `ReturnedToStr(s, v) == IF IsCount(v) /\\ IsCalledByModel(s) THEN Ok(s, UnreadText) ELSE ToStr(s, v)`,
  `ReadReturned(r) == IF ~IsAbrupt(r) /\\ IsUnread(Val(r)) THEN Assert(FALSE, "tla-ts can't read a text that a proof leaves unknown") ELSE r`,
];

const PATCHES: DefinitionPatch[] = [
  ...["SameValue", "SameValueZero"].map((name) => ({
    name,
    from: "x.type = y.type /\\ HostValueIn(<<x, y>>)",
    to: "HostValueIn(<<x, y>>) /\\ (x.type = y.type \\/ CountIn(<<x, y>>) \\/ IsUnread(x) \\/ IsUnread(y))",
  })),
  {
    name: "RandomEqual",
    from: "x = y /\\ ~StackIn(<<x>>) -> TRUE",
    to: "x = y /\\ ~StackIn(<<x>>) /\\ ~IsCount(x) -> TRUE",
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: "ApplyStringOrNumericBinaryOperator(s, lval, op, rval) ==\n",
    to: "ApplyStringOrNumericBinaryOperator(s, lval, op, rval) ==\n  IF IsUnread(lval) \\/ IsUnread(rval) THEN Ok(s, UnreadText) ELSE\n  IF CountIn(<<lval, rval>>) THEN CountBinary(s, lval, op, rval) ELSE\n",
  },
  {
    name: "NumericBinary",
    from: "NumericBinary(s, lval, op, rval) ==\n",
    to: "NumericBinary(s, lval, op, rval) ==\n  IF CountIn(<<lval, rval>>) THEN CountBinary(s, lval, op, rval) ELSE\n",
  },
  {
    name: "UpdateValueThen",
    from: `IF IsNumber(Val(old)) /\\ "host" \\notin DOMAIN Val(old) THEN old`,
    to: `IF IsNumber(Val(old)) /\\ ("host" \\notin DOMAIN Val(old) \\/ IsCount(Val(old))) THEN old`,
  },
  {
    name: "UpdateValueThen",
    from: "new == IF IsNumber(v)",
    to: "new == IF IsCount(v) THEN CountMoved(v, IF isIncrement THEN 1 ELSE -1) ELSE IF IsNumber(v)",
  },
];

export const getCounterDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
): GeneratedDefinition[] => [
  ...DEFINITIONS.map(getGeneratedDefinition),
  ...getPatchedDefinitions(library, overrides, PATCHES),
];
