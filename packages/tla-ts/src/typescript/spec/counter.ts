import {
  type DefinitionPatch,
  type GeneratedDefinition,
  getGeneratedDefinition,
  getPatchedDefinitions,
  type Library,
} from "./library";

const DEFINITIONS = [
  `CountStop == Assert(FALSE, "tla-ts can't read a counter that it proves nothing reads")`,
  `IsCount(v) == v.type = "number" /\\ "host" \\in DOMAIN v /\\ v.host = "count"`,
  `CountIn(values) == \\E i \\in DOMAIN values : values[i] \\notin {None, Empty, Absent} /\\ IsCount(values[i])`,
  `CountMoved(v, by) == [type |-> "number", host |-> "count", by |-> v.by + by]`,
  `CountStep(v) == IsNumber(v) /\\ "host" \\notin DOMAIN v /\\ NumFitsInt(v.value)`,
  `CountBinary(s, lval, op, rval) ==
  CASE op = "+" /\\ IsCount(lval) /\\ CountStep(rval) -> Ok(s, CountMoved(lval, NumToInt(rval.value)))
    [] op = "+" /\\ IsCount(rval) /\\ CountStep(lval) -> Ok(s, CountMoved(rval, NumToInt(lval.value)))
    [] op = "-" /\\ IsCount(lval) /\\ CountStep(rval) -> Ok(s, CountMoved(lval, -NumToInt(rval.value)))
    [] OTHER -> CountStop`,
];

const PATCHES: DefinitionPatch[] = [
  {
    name: "HostValueStop",
    from: "IF ClockIn(values) THEN",
    to: "IF CountIn(values) THEN CountStop ELSE IF ClockIn(values) THEN",
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: "ApplyStringOrNumericBinaryOperator(s, lval, op, rval) ==\n",
    to: "ApplyStringOrNumericBinaryOperator(s, lval, op, rval) ==\n  IF CountIn(<<lval, rval>>) THEN CountBinary(s, lval, op, rval) ELSE\n",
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
  {
    name: "RandomEqual",
    from: "CASE ClockIn(<<x, y>>) ->",
    to: "CASE ClockIn(<<x, y>>) \\/ (CountIn(<<x, y>>) /\\ x.type = y.type) ->",
  },
  {
    name: "RandomFetched",
    from: "IsRandomValue(Val(r)) THEN",
    to: "(IsRandomValue(Val(r)) \\/ IsCount(Val(r))) THEN",
  },
  {
    name: "RandomBuiltinAllowed",
    from: "id \\in RandomBuiltins \\/ ~(IsRandomValue(this) \\/ \\E i \\in DOMAIN args : IsRandomValue(args[i]))",
    to: `/\\ id \\in RandomBuiltins \\/ ~(IsRandomValue(this) \\/ \\E i \\in DOMAIN args : IsRandomValue(args[i]))
  /\\ id \\in {<<"Function", "call">>, <<"Function", "apply">>, <<"Function", "bind">>} \\/ ~(CountIn(<<this>>) \\/ CountIn(args))`,
  },
];

export const getCounterDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
): GeneratedDefinition[] => [
  ...DEFINITIONS.map(getGeneratedDefinition),
  ...getPatchedDefinitions(library, overrides, PATCHES),
];
