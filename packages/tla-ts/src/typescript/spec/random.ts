import { CLOCK_EQUALITY_ASSERT } from "./clock";
import {
  type DefinitionPatch,
  type GeneratedDefinition,
  getGeneratedDefinition,
  getPatchedDefinitions,
  type Library,
} from "./library";

const UNKNOWN_FRAMES = "as it can't tell the frames that Node writes in it";
const getStop = (now: string, stack: string, random: string) =>
  `Assert(FALSE, IF NowIn(values) THEN "tla-ts can't ${now}, which each run reads anew" ELSE IF StackIn(values) THEN "tla-ts can't ${stack}, ${UNKNOWN_FRAMES}" ELSE "tla-ts can't ${random}")`;
const KEY_STOP = `Assert(FALSE, "tla-ts can't tell which property a key made from Math.random names, as the host picks its value at random")`;
const KEYS_STOP = `Assert(FALSE, "tla-ts can't list the keys of an object with a key made from Math.random, as the host picks its value at random")`;

const DEFINITIONS = [
  `IsStackText(v) ==
  IsRandomString(v) /\\ \\E i \\in DOMAIN v.parts : "marker" \\in DOMAIN v.parts[i] /\\ {"stack", "now"} \\cap DOMAIN v.parts[i].marker # {}`,
  `NowIn(values) ==
  \\E i \\in DOMAIN values : values[i] \\notin {None, Empty, Absent} /\\ IsRandomString(values[i]) /\\
    \\E j \\in DOMAIN values[i].parts : "marker" \\in DOMAIN values[i].parts[j] /\\ "now" \\in DOMAIN values[i].parts[j].marker`,
  `NowText == RandomString(<<[units |-> <<>>], [marker |-> [now |-> TRUE]]>>)`,
  `StackIn(values) == \\E i \\in DOMAIN values : values[i] \\notin {None, Empty, Absent} /\\ IsStackText(values[i])`,
  `UnknownStack(units) == RandomString(<<[units |-> units], [marker |-> [stack |-> TRUE]]>>)`,
  `RandomReadStop(values) == ${getStop(
    "read a text of the time now",
    "read an error's stack",
    "read a value made from Math.random, which the host picks at random",
  )}`,
  `RandomEqualStop(values) == ${getStop(
    "tell whether a text of the time now equals another string",
    "tell whether an error's stack equals another string",
    "tell whether a value made from Math.random equals another, as the host picks its value at random",
  )}`,
  `RandomShowStop(values) == ${getStop(
    "show a text of the time now",
    "show an error's stack",
    "show a value made from Math.random, which the host picks at random",
  )}`,
  `RandomCall(s) ==
  LET math == Intrinsic(s, "Math")
      o == O(s, math)
      last == IF "randoms" \\in DOMAIN o.slots THEN o.slots.randoms ELSE 0
      kept == IF "keptRandoms" \\in DOMAIN o.slots THEN o.slots.keptRandoms ELSE last
  IN Ok(SetO(s, math, [o EXCEPT !.slots = [randoms |-> last + 1, keptRandoms |-> kept] @@ @]),
        [type |-> "number", host |-> "random", id |-> last + 1])`,
  `IsRandomString(v) == v.type = "string" /\\ "host" \\in DOMAIN v`,
  `RandomNumberOf(s, v) ==
  LET n == IF v.type = "object" /\\ O(s, v).class = "number" THEN O(s, v).slots.data ELSE v
  IN IF n.type = "number" /\\ "host" \\in DOMAIN n /\\ n.host = "random" THEN n ELSE Empty`,
  `RandomString(parts) == [type |-> "string", host |-> "random", parts |-> parts]`,
  `StrParts(v) == IF "host" \\in DOMAIN v THEN v.parts ELSE IF v.value = <<>> THEN <<>> ELSE <<[units |-> v.value]>>`,
  `JoinStrParts(p, q) ==
  IF p # <<>> /\\ q # <<>> /\\ "units" \\in DOMAIN Last(p) /\\ "units" \\in DOMAIN Head(q)
  THEN SubSeq(p, 1, Len(p) - 1) \\o <<[units |-> Last(p).units \\o Head(q).units]>> \\o Tail(q)
  ELSE p \\o q`,
  `StrConcat(a, b) ==
  IF "host" \\in DOMAIN a \\/ "host" \\in DOMAIN b THEN RandomString(JoinStrParts(StrParts(a), StrParts(b)))
  ELSE Str(a.value \\o b.value)`,
  `ConcatOperand(s, v) == IF v.type = "string" THEN Ok(s, v) ELSE ToStr(s, v)`,
  `RandomToString(s, x, a1) ==
  LET r == IF a1 = Undefined THEN Ok(s, IntV(10)) ELSE ToIntegerOrInfinity(s, a1) IN
  IF IsAbrupt(r) THEN r
  ELSE IF ~IsInRange(Val(r).value, 2, 36) THEN ThrowError(r.s, "RangeError")
  ELSE Ok(r.s, RandomString(<<[marker |-> [id |-> x.id, ops |-> <<[op |-> "toString", args |-> <<NumToInt(Val(r).value)>>]>>]]>>))`,
  `RandomSlice(s, m, str, args) ==
  LET st == ToIntegerOrInfinity(s, Arg(args, 1)) IN IF IsAbrupt(st) THEN st ELSE
  LET en == IF Arg(args, 2) = Undefined THEN Ok(st.s, Undefined) ELSE ToIntegerOrInfinity(st.s, Arg(args, 2)) IN
  IF IsAbrupt(en) THEN en
  ELSE IF Len(str.parts) # 1 \\/ "marker" \\notin DOMAIN str.parts[1] \\/ ~NumFitsInt(Val(st).value)
          \\/ (Val(en) # Undefined /\\ ~NumFitsInt(Val(en).value))
  THEN RandomReadStop(<<str>>)
  ELSE LET marker == str.parts[1].marker
           given == IF Val(en) = Undefined THEN <<NumToInt(Val(st).value)>> ELSE <<NumToInt(Val(st).value), NumToInt(Val(en).value)>>
           clamped == [i \\in DOMAIN given |-> IF given[i] < 0 THEN 0 ELSE given[i]]
           bounds == CASE m = "slice" -> given
                       [] Len(clamped) = 2 /\\ clamped[1] > clamped[2] -> <<clamped[2], clamped[1]>>
                       [] OTHER -> clamped
       IN Ok(en.s, RandomString(<<[marker |-> [marker EXCEPT !.ops = Append(@, [op |-> "slice", args |-> bounds])]]>>))`,
  `RandomStringGet(s, str, k) ==
  IF IsSymbol(k) \\/ ("host" \\notin DOMAIN k /\\ k # SV("length") /\\ ~IsCanonicalIntegerUnits(k.value))
  THEN GetV(s, Intrinsic(s, "StringPrototype"), k, str)
  ELSE RandomReadStop(<<str>>)`,
  `UnitsDiffer(a, b, isWholeA, isWholeB) ==
  \\/ \\E i \\in 1..(IF Len(a) < Len(b) THEN Len(a) ELSE Len(b)) : a[i] # b[i]
  \\/ isWholeA /\\ Len(a) < Len(b)
  \\/ isWholeB /\\ Len(b) < Len(a)`,
  `LeadUnits(v) ==
  IF "host" \\notin DOMAIN v THEN v.value ELSE IF "units" \\in DOMAIN Head(v.parts) THEN Head(v.parts).units ELSE <<>>`,
  `TrailUnits(v) ==
  Reverse(IF "host" \\notin DOMAIN v THEN v.value ELSE IF "units" \\in DOMAIN Last(v.parts) THEN Last(v.parts).units ELSE <<>>)`,
  `RandomDistinct(x, y) ==
  LET wx == "host" \\notin DOMAIN x
      wy == "host" \\notin DOMAIN y
  IN UnitsDiffer(LeadUnits(x), LeadUnits(y), wx, wy) \\/ UnitsDiffer(TrailUnits(x), TrailUnits(y), wx, wy)`,
  `RandomEqual(x, y) ==
  CASE ClockIn(<<x, y>>) -> ${CLOCK_EQUALITY_ASSERT}
    [] x = y /\\ ~StackIn(<<x>>) -> TRUE
    [] x.type = "string" /\\ RandomDistinct(x, y) -> FALSE
    [] OTHER -> RandomEqualStop(<<x, y>>)`,
  `RandomLooseEqual(x, y) ==
  CASE ClockIn(<<x, y>>) -> HostValueStop(<<x, y>>)
    [] x.type = y.type -> RandomEqual(x, y)
    [] IsNullish(x) \\/ IsNullish(y) \\/ IsSymbol(x) \\/ IsSymbol(y) -> FALSE
    [] OTHER -> HostValueStop(<<x, y>>)`,
  `RandomKeyStop == ${KEY_STOP}`,
  `RandomIsIndex(k) ==
  IF \\E i \\in DOMAIN k.parts : "units" \\in DOMAIN k.parts[i] /\\ \\E j \\in DOMAIN k.parts[i].units : ~IsDigit(k.parts[i].units[j])
  THEN FALSE ELSE RandomKeyStop`,
  `RandomKeyDistinct(j, k) ==
  IF ~IsString(j) \\/ ("host" \\notin DOMAIN j /\\ "host" \\notin DOMAIN k) \\/ RandomDistinct(j, k) THEN TRUE
  ELSE RandomEqualStop(<<j, k>>)`,
  `RandomKeyAbsent(o, k) == \\A i \\in DOMAIN o.keys : RandomKeyDistinct(o.keys[i], k)`,
  `RandomKeyAdded(o, k) ==
  IF "host" \\notin DOMAIN k THEN o
  ELSE IF StackIn(<<k>>) THEN RandomReadStop(<<k>>)
  ELSE IF "randomKeys" \\in DOMAIN o THEN o
  ELSE [proto |-> o.proto, ext |-> o.ext, props |-> o.props, keys |-> o.keys, class |-> o.class,
        slots |-> o.slots, privs |-> o.privs, randomKeys |-> TRUE]`,
  `StrUnits(v) == IF "host" \\in DOMAIN v THEN RandomReadStop(<<v>>) ELSE v.value`,
  `IsRandomValue(v) == "host" \\in DOMAIN v /\\ v.host = "random"`,
  `RandomFetched(r) == IF ~IsAbrupt(r) /\\ IsRandomValue(Val(r)) THEN RandomReadStop(<<Val(r)>>) ELSE r`,
  `IteratorValue(s, r) == GetV(s, r, SV("value"), r)`,
  `RandomBuiltins ==
  {<<"Number", "toString">>, <<"String", "slice">>, <<"String", "substring">>, <<"String", "toString">>, <<"String", "valueOf">>,
   <<"Error", "setStack">>, <<"Function", "call">>, <<"Function", "apply">>, <<"Function", "bind">>, <<"Object", "hasOwnProperty">>,
   <<"Module", "domGet">>, <<"Module", "domSet">>, <<"Module", "domHas">>,
   <<"Promise", "resolve">>, <<"Promise", "reject">>, <<"Promise", "resolveFunction">>, <<"Promise", "rejectFunction">>,
   <<"Promise", "allResolve">>, <<"Promise", "allSettledResolve">>, <<"Promise", "allSettledReject">>, <<"Promise", "anyReject">>,
   <<"Promise", "thenFinally">>, <<"Promise", "catchFinally">>, <<"Await", "fulfilled">>, <<"Await", "rejected">>,
   <<"AsyncGenerator", "returnFulfilled">>, <<"AsyncGenerator", "returnRejected">>,
   <<"AsyncFromSync", "unwrap">>, <<"AsyncFromSync", "close">>}`,
  `RandomBuiltinAllowed(id, this, args) ==
  id \\in RandomBuiltins \\/ ~(IsRandomValue(this) \\/ \\E i \\in DOMAIN args : IsRandomValue(args[i]))`,
];

export const RANDOM_CANONICAL = String.raw`RandomSlots(slots, last) ==
  IF last = 0 THEN [randomState |-> slots.randomState] ELSE [randomState |-> slots.randomState, randoms |-> last]
WithRandomSlots(s, slots) ==
  LET math == Intrinsic(s, "Math") IN [s EXCEPT !.objs = HeapSet(@, math.id, [HeapGet(@, math.id) EXCEPT !.slots = slots])]
\* A loaded state keeps the numbers of the draws its load made.
RandomLoadEnd(s) ==
  LET slots == O(s, Intrinsic(s, "Math")).slots IN
  IF "keptRandoms" \in DOMAIN slots THEN WithRandomSlots(s, RandomSlots(slots, slots.randoms)) ELSE s
RECURSIVE FirstHeld(_, _)
FirstHeld(numbers, found) ==
  IF numbers = <<>> THEN found
  ELSE FirstHeld(Tail(numbers), IF Head(numbers) \in Range(found) THEN found ELSE Append(found, Head(numbers)))
RECURSIVE FreeNumbers(_, _, _)
FreeNumbers(count, next, taken) ==
  IF count = 0 THEN <<>>
  ELSE IF next \in taken THEN FreeNumbers(count, next + 1, taken)
  ELSE <<next>> \o FreeNumbers(count - 1, next + 1, taken)
\* The state s that a step ends in, with its draws after the load's numbered in the order held. In a
\* model that compares two states, a draw that the state before the step holds keeps its number, and
\* no other draw takes it.
RandomStepEnd(s, isCompared) ==
  LET slots == O(s, Intrinsic(s, "Math")).slots IN
  IF "keptRandoms" \notin DOMAIN slots THEN s
  ELSE LET kept == slots.keptRandoms
           r == TagRealm(s, "random")
           holders == TagHolders(s, InitialState, r)
           numbers == Range(holders.numbers)
           before == IF "heldRandoms" \in DOMAIN slots THEN slots.heldRandoms ELSE {}
           order == FirstHeld(SelectSeq(holders.numbers, LAMBDA k : k > kept /\ k \notin before), <<>>)
           free == FreeNumbers(Len(order), kept + 1, before)
           number == [k \in numbers |-> IF k <= kept \/ k \in before THEN k ELSE free[CHOOSE i \in DOMAIN order : order[i] = k]]
           held == {number[k] : k \in {x \in numbers : x > kept}}
           next == [randomState |-> slots.randomState, randoms |-> CHOOSE k \in held : \A x \in held : x <= k, keptRandoms |-> kept]
       IN IF held = {} THEN WithRandomSlots(s, RandomSlots(slots, kept))
          ELSE WithRandomSlots(RenameTagged(s, holders, number, r), IF isCompared THEN [heldRandoms |-> held] @@ next ELSE next)`;

const getKeyArm = (call: string) => ({
  from: `CASE o.class = "proxy" -> ${call}`,
  to: `CASE o.class \\in {"string", "typedArray", "namespace"} /\\ IsRandomString(k) -> RandomKeyStop
    [] o.class = "proxy" -> ${call}`,
});

const PATCHES: DefinitionPatch[] = [
  {
    name: "DateTimeFormatMethod",
    from: `    [] m \\in {"DateTimeFormat.boundFormat", "DateTimeFormat.formatToParts"} ->`,
    to: `    [] m = "DateTimeFormat.boundFormat" /\\ Arg(args, 1) = Undefined -> Ok(s, NowText)
    [] m \\in {"DateTimeFormat.boundFormat", "DateTimeFormat.formatToParts"} ->`,
  },
  {
    name: "ToBooleanValue",
    from: `IF HostValueIn(<<v>>) THEN`,
    to: `IF HostValueIn(<<v>>) THEN IF IsRandomString(v) /\\ \\E i \\in DOMAIN v.parts : "units" \\in DOMAIN v.parts[i] THEN TRUE ELSE`,
  },
  {
    name: "NumberBuiltin",
    from: `CASE m = "constructor" ->`,
    to: `CASE m = "toString" /\\ RandomNumberOf(s, this) # Empty -> RandomToString(s, RandomNumberOf(s, this), a1)
    [] m # "valueOf" /\\ RandomNumberOf(s, this) # Empty -> RandomReadStop(<<this>>)
    [] m = "constructor" ->`,
  },
  {
    name: "StringBuiltin",
    from: `    [] OTHER ->
         IF IsNullish(this)`,
    to: `    [] m \\in {"slice", "substring"} /\\ IsRandomString(this) -> RandomSlice(s, m, this, args)
    [] OTHER ->
         IF IsNullish(this)`,
  },
  {
    name: "ToStr",
    from: `CASE v.type = "string" -> Ok(s, v)`,
    to: `CASE v.type = "string" -> IF "host" \\in DOMAIN v THEN RandomReadStop(<<v>>) ELSE Ok(s, v)`,
  },
  {
    name: "ToObject",
    from: `[] v.type = "string" -> StringCreate(`,
    to: `[] v.type = "string" /\\ "host" \\in DOMAIN v -> RandomReadStop(<<v>>)
    [] v.type = "string" -> StringCreate(`,
  },
  {
    name: "ToPropertyKey",
    from: `ELSE IF IsSymbol(Val(p)) THEN p`,
    to: `ELSE IF IsSymbol(Val(p)) \\/ IsRandomString(Val(p)) THEN p`,
  },
  {
    name: "GetValue",
    from: `  ELSE IF IsPropertyReference(v) /\\ ~IsObject(v.base)`,
    to: `  ELSE IF IsPropertyReference(v) /\\ IsRandomString(v.base) /\\ v.name.type # "private" THEN
    LET k == IF IsPropertyKey(v.name) THEN Ok(s, v.name) ELSE ToPropertyKey(s, v.name) IN
    IF IsAbrupt(k) THEN k ELSE RandomStringGet(k.s, v.base, Val(k))
  ELSE IF IsPropertyReference(v) /\\ ~IsObject(v.base)`,
  },
  {
    name: "GetValueProperty",
    from: `  ELSE PrimitiveGet(s, v, k, v)`,
    to: `  ELSE IF IsRandomString(v) THEN RandomStringGet(s, v, k)
  ELSE PrimitiveGet(s, v, k, v)`,
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: `IF HostValueIn(<<lval, rval>>) THEN`,
    to: `IF HostValueIn(<<lval, rval>>) /\\ ~IsRandomString(lval) /\\ ~IsRandomString(rval) THEN`,
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: `LET ls == ToStr(rp.s, Val(lp)) IN`,
    to: `LET ls == ConcatOperand(rp.s, Val(lp)) IN`,
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: `LET rs == ToStr(ls.s, Val(rp)) IN`,
    to: `LET rs == ConcatOperand(ls.s, Val(rp)) IN`,
  },
  {
    name: "ApplyStringOrNumericBinaryOperator",
    from: `Ok(rs.s, Str(Val(ls).value \\o Val(rs).value))`,
    to: `Ok(rs.s, StrConcat(Val(ls), Val(rs)))`,
  },
  {
    name: "RelationalRightThen",
    from: `IF HostValueIn(<<lv, Val(r)>>) /\\ ~ClockIn(<<lv, Val(r)>>) THEN`,
    to: `IF HostValueIn(<<lv, Val(r)>>) /\\ ~ClockIn(<<lv, Val(r)>>) /\\ ~(op = "in" /\\ IsRandomString(lv)) THEN`,
  },
  {
    name: "IsStrictlyEqual",
    from: `HostValueIn(<<x, y>>) THEN HostValueStop(<<x, y>>) ELSE`,
    to: `HostValueIn(<<x, y>>) THEN RandomEqual(x, y) ELSE`,
  },
  {
    name: "IsLooselyEqual",
    from: `IF HostValueIn(<<x, y>>) THEN HostValueStop(<<x, y>>) ELSE`,
    to: `IF HostValueIn(<<x, y>>) THEN Ok(s, Bool(RandomLooseEqual(x, y))) ELSE`,
  },
  {
    name: "SerializeJSONProperty",
    from: `[] IsString(v) -> Ok(t, Str(QuoteJSONString(v.value)))`,
    to: `[] IsString(v) /\\ "host" \\in DOMAIN v -> RandomReadStop(<<v>>)
       [] IsString(v) -> Ok(t, Str(QuoteJSONString(v.value)))`,
  },
  {
    name: "IsArrayIndex",
    from: `IsString(k) /\\ IsArrayIndexUnits(k.value)`,
    to: `IsString(k) /\\ IF "host" \\in DOMAIN k THEN RandomIsIndex(k) ELSE IsArrayIndexUnits(k.value)`,
  },
  {
    name: "HasProp",
    from: `HasProp(o, k) == PropBucket(k) \\in DOMAIN o.props /\\ k \\in DOMAIN o.props[PropBucket(k)]`,
    to: `HasProp(o, k) ==
  \\/ PropBucket(k) \\in DOMAIN o.props /\\ k \\in DOMAIN o.props[PropBucket(k)]
  \\/ IsString(k) /\\ ("host" \\in DOMAIN k \\/ "randomKeys" \\in DOMAIN o) /\\ PropBucket(k) = NamedBucket /\\ ~RandomKeyAbsent(o, k)`,
  },
  {
    name: "PutProp",
    from: `CASE b \\notin DOMAIN o.props -> [o EXCEPT !.props = (b :> (k :> d)) @@ @, !.keys = keys]
       [] k \\notin DOMAIN o.props[b] -> [o EXCEPT !.props[b] = (k :> d) @@ @, !.keys = keys]`,
    to: `CASE b \\notin DOMAIN o.props -> [RandomKeyAdded(o, k) EXCEPT !.props = (b :> (k :> d)) @@ @, !.keys = keys]
       [] k \\notin DOMAIN o.props[b] -> [RandomKeyAdded(o, k) EXCEPT !.props[b] = (k :> d) @@ @, !.keys = keys]`,
  },
  {
    name: "OwnPropertyKeys",
    from: `CASE o.class = "proxy" -> ProxyOwnPropertyKeys(s, v)`,
    to: `CASE "randomKeys" \\in DOMAIN o -> ${KEYS_STOP}
    [] o.class = "proxy" -> ProxyOwnPropertyKeys(s, v)`,
  },
  { name: "GetOwnProperty", ...getKeyArm("ProxyGetOwnProperty(s, v, k)") },
  { name: "HasProperty", ...getKeyArm("ProxyHasProperty(s, v, k)") },
  { name: "GetV", ...getKeyArm("ProxyGet(s, v, k, receiver)") },
  { name: "SetV", ...getKeyArm("ProxySet(s, v, k, value, receiver)") },
  { name: "Delete", ...getKeyArm("ProxyDelete(s, v, k)") },
  { name: "DefineOwnProperty", ...getKeyArm("ProxyDefineOwnProperty(s, v, k, d)") },
  {
    name: "Get",
    from: `Get(s, v, k) == GetV(s, v, k, v)`,
    to: `Get(s, v, k) == RandomFetched(GetV(s, v, k, v))`,
  },
  {
    name: "ArrayIteratorResume",
    from: `Get(moved, slots.iterated, Index(slots.next))`,
    to: `GetV(moved, slots.iterated, Index(slots.next), slots.iterated)`,
  },
  {
    name: "CopyDataKeys",
    from: `Get(d.s, from, k)`,
    to: `GetV(d.s, from, k, from)`,
  },
  {
    name: "ArrayMethod",
    from: `e == Get(s, o, Index(newLen))`,
    to: `e == GetV(s, o, Index(newLen), o)`,
  },
  {
    name: "ArrayMethod",
    from: `LET first == Get(s, o, SV("0"))`,
    to: `LET first == GetV(s, o, SV("0"), o)`,
  },
  {
    name: "MoveElements",
    from: `Get(present.s, o, fromKey)`,
    to: `GetV(present.s, o, fromKey, o)`,
  },
  {
    name: "ReadDescriptorFields",
    from: `Get(h.s, v, DescriptorKey(f))`,
    to: `GetV(h.s, v, DescriptorKey(f), v)`,
  },
  {
    name: "InstallErrorCause",
    from: `Get(has.s, options, SV("cause"))`,
    to: `GetV(has.s, options, SV("cause"), options)`,
  },
  ...[
    ["IteratorStepValue", "d.s, Val(r)"],
    ["AsyncFromSyncContinuation", "done.s, result"],
    ["YieldStarInnerThen", "done.s, Val(r)"],
    ["YieldStarReturnThen", "done.s, Val(r)"],
    ["YieldStarYield", "s, innerResult"],
  ].map((reader) => ({
    name: reader[0],
    from: `Get(${reader[1]}, SV("value"))`,
    to: `IteratorValue(${reader[1]})`,
  })),
  {
    name: "StringListFrom",
    from: `Append(acc, Val(next).value.value)`,
    to: `Append(acc, StrUnits(Val(next).value))`,
  },
  {
    name: "ToPrimitive",
    from: `      ELSE r
    ELSE OrdinaryToPrimitive(m.s, v, IF hint = "string" THEN "string" ELSE "number")`,
    to: `      ELSE RandomFetched(r)
    ELSE RandomFetched(OrdinaryToPrimitive(m.s, v, IF hint = "string" THEN "string" ELSE "number"))`,
  },
  // What V8 reads of a function's name, which a key or a property may give.
  {
    name: "FunctionNameUnits",
    from: `[] OTHER -> name.value`,
    to: `[] OTHER -> StrUnits(name)`,
  },
  {
    name: "FunctionName",
    from: `IN CASE o.class = "builtin" -> IF isString THEN d.value.value ELSE`,
    to: `IN CASE o.class = "builtin" -> IF isString THEN StrUnits(d.value) ELSE`,
  },
  {
    name: "FunctionName",
    from: `ELSE IF isString /\\ (d.value.value # <<>> \\/ o.slots.body.naming.naming # "anonymous") THEN d.value.value`,
    to: `ELSE IF isString /\\ (StrUnits(d.value) # <<>> \\/ o.slots.body.naming.naming # "anonymous") THEN d.value.value`,
  },
  {
    name: "ChainConstructorName",
    from: `IN IF tag # Absent /\\ IsString(tag) THEN tag.value`,
    to: `IN IF tag # Absent /\\ IsString(tag) THEN StrUnits(tag)`,
  },
  {
    name: "NearestIndexUnits",
    from: `isNearer == /\\ IsString(key)`,
    to: `isNearer == /\\ IsString(key) /\\ "host" \\notin DOMAIN key`,
  },
  // Error.stackTraceLimit, which V8 reads as a Number where an error captures its stack.
  {
    name: "StackTraceLimit",
    from: `IF ~IsNumber(v) THEN -1 ELSE`,
    to: `IF ~IsNumber(v) THEN -1 ELSE
  IF "host" \\in DOMAIN v THEN HostValueStop(<<v>>) ELSE`,
  },
  {
    name: "InferKeys",
    from: `ELSE IF acc.n = 0 THEN [n |-> 1, key |-> Head(keys).value]
                    ELSE IF acc.key = Head(keys).value THEN acc`,
    to: `ELSE IF acc.n = 0 THEN [n |-> 1, key |-> StrUnits(Head(keys))]
                    ELSE IF acc.key = StrUnits(Head(keys)) THEN acc`,
  },
  {
    name: "KeysHolding",
    from: `{k.value : k \\in`,
    to: `{StrUnits(k) : k \\in`,
  },
];

export const getRandomDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
): GeneratedDefinition[] => {
  return [
    ...DEFINITIONS.map(getGeneratedDefinition),
    ...getPatchedDefinitions(library, overrides, PATCHES),
  ];
};
