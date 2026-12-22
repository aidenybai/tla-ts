/** SMT with a budget of solver steps, for the steps of traced calls, whose outcome then doesn't depend on the machine's speed. */
export const SMT_METHOD = `JsSMT == TRUE (*{ by (prover:"smt3"; timeout:"r5") }*)`;

export interface ValueLemma {
  name: string;
  /** The JS.tla definitions that the lemma's statement and proof name. */
  uses: readonly string[];
  /** The definitions whose use in a step makes its proof cite the lemma: "*" for every step, none for a lemma that only proves others. */
  triggers: readonly string[];
  text: string;
}

export const PROOF_HELPERS = String.raw`JsIntRange == (1 - IntLimit) .. (IntLimit - 1)
JsInt(i) == [type |-> "number", value |-> [k |-> "int", neg |-> i < 0, i |-> i, m |-> <<>>, e |-> 0]]
JsInts == {JsInt(i) : i \in JsIntRange}
IsJsInt(v) == v.value.i \in JsIntRange /\ v = JsInt(v.value.i)
IsJsIntArray(a) == a = [type |-> "larray", elems |-> a.elems] /\ a.elems \in Seq(JsInts)
JsBools == {True, False}`;

export const HELPER_USES = ["IntLimit", "True", "False"];

const RELATION_USES = [
  "LRelation",
  "LNumber",
  "NumberRelation",
  "NumLessResult",
  "NumIsNaN",
  "NumLessThan",
  "Bool",
  "Undefined",
  "True",
  "False",
];

const getRelation = (name: string, operator: string, formula: string): ValueLemma => ({
  name,
  uses: RELATION_USES,
  triggers: ["LRelation"],
  text: String.raw`LEMMA ${name} == \A i, j \in JsIntRange : LRelation("${operator}", JsInt(i), JsInt(j)) = Bool(${formula})
  BY DEF LRelation, LNumber, NumberRelation, NumLessResult, NumIsNaN, NumLessThan, Bool, Undefined, True, False, JsInt, JsIntRange`,
});

export const VALUE_LEMMAS: readonly ValueLemma[] = [
  {
    name: "JsIntFacts",
    uses: ["IntLimit"],
    triggers: ["*"],
    text: String.raw`LEMMA JsIntFacts ==
  \A i \in JsIntRange : /\ IsJsInt(JsInt(i)) /\ JsInt(i).value.i = i /\ JsInt(i).type = "number"
                        /\ JsInt(i) \in JsInts
  BY DEF IsJsInt, JsInt, JsInts`,
  },
  {
    name: "JsIntV",
    uses: ["IntV", "Num", "NumFromInt", "NumIntNum", "MkNum", "IntLimit"],
    triggers: ["IntV"],
    text: String.raw`LEMMA JsIntV == \A i \in JsIntRange : IntV(i) = JsInt(i)
  BY DEF IntV, Num, NumFromInt, NumIntNum, MkNum, IntLimit, JsInt, JsIntRange`,
  },
  {
    name: "JsFromSmall",
    uses: ["NumFromInt", "NumIntNum", "IntLimit"],
    triggers: [],
    text: String.raw`LEMMA JsFromSmall == \A n \in JsIntRange : NumFromInt(n) = NumIntNum(n)
  BY DEF NumFromInt, IntLimit, JsIntRange`,
  },
  {
    name: "JsOfInt",
    uses: ["Num", "NumIntNum", "MkNum"],
    triggers: [],
    text: String.raw`LEMMA JsOfInt == \A n \in JsIntRange : Num(NumIntNum(n)) = JsInt(n) /\ NumIntNum(n) = JsInt(n).value
  BY Zenon DEF Num, NumIntNum, MkNum, JsInt`,
  },
  {
    name: "JsArith",
    uses: ["LArith", "LNumber", "Num"],
    triggers: [],
    text: String.raw`LEMMA JsArith ==
  \A i, j \in JsIntRange, op \in STRING : LArith(op, JsInt(i), JsInt(j)) = Num(NumberOperation(JsInt(i).value, op, JsInt(j).value))
  BY DEF LArith, LNumber, JsInt`,
  },
  {
    name: "JsOperations",
    uses: ["NumberOperation", "NumAdd", "NumSub"],
    triggers: [],
    text: String.raw`LEMMA JsOperations ==
  \A x, y : /\ NumberOperation(x, "+", y) = NumAdd(x, y)
            /\ NumberOperation(x, "-", y) = NumSub(x, y)
  BY DEF NumberOperation`,
  },
  {
    name: "JsAddInt",
    uses: ["NumAdd"],
    triggers: [],
    text: String.raw`LEMMA JsAddInt == \A i, j \in JsIntRange : NumAdd(JsInt(i).value, JsInt(j).value) = NumFromInt(i + j)
  BY DEF NumAdd, JsInt`,
  },
  {
    name: "JsAdd",
    uses: ["LArith", "NumberOperation", "NumAdd", "NumFromInt", "Num", "NumIntNum"],
    triggers: ["LArith"],
    text: String.raw`LEMMA JsAdd == \A i, j \in JsIntRange : i + j \in JsIntRange => LArith("+", JsInt(i), JsInt(j)) = JsInt(i + j)
  BY JsArith, JsOperations, JsAddInt, JsFromSmall, JsOfInt`,
  },
  {
    name: "JsNegate",
    uses: ["NumUnaryMinus", "NumIntNum", "MkNum", "IntLimit"],
    triggers: [],
    text: String.raw`LEMMA JsNegate ==
  \A j \in JsIntRange : j # 0 => NumUnaryMinus(JsInt(j).value) = JsInt(-j).value /\ -j \in JsIntRange
  <1> TAKE j \in JsIntRange
  <1> HAVE j # 0
  <1>1. -j \in JsIntRange BY DEF JsIntRange, IntLimit
  <1>2. JsInt(j).value.k = "int" /\ JsInt(j).value.i = j BY DEF JsInt
  <1>3. NumUnaryMinus(JsInt(j).value) = NumIntNum(-j) BY <1>2 DEF NumUnaryMinus
  <1>4. NumIntNum(-j) = JsInt(-j).value BY Zenon DEF NumIntNum, MkNum, JsInt
  <1> QED BY <1>1, <1>3, <1>4`,
  },
  {
    name: "JsSubInt",
    uses: ["NumSub", "NumSubtract", "NumUnaryMinus", "NumAdd", "NumFromInt"],
    triggers: [],
    text: String.raw`LEMMA JsSubInt ==
  \A i, j \in JsIntRange : j # 0 => NumSub(JsInt(i).value, JsInt(j).value) = NumFromInt(i - j)
  <1> TAKE i, j \in JsIntRange
  <1> HAVE j # 0
  <1>1. NumUnaryMinus(JsInt(j).value) = JsInt(-j).value /\ -j \in JsIntRange BY JsNegate
  <1>2. NumSub(JsInt(i).value, JsInt(j).value) = NumAdd(JsInt(i).value, JsInt(-j).value) BY <1>1 DEF NumSub, NumSubtract
  <1> QED BY <1>1, <1>2, JsAddInt, Zenon`,
  },
  {
    name: "JsSub",
    uses: ["LArith", "NumberOperation", "NumSub", "NumFromInt", "Num", "NumIntNum"],
    triggers: ["LArith"],
    text: String.raw`LEMMA JsSub ==
  \A i, j \in JsIntRange : j # 0 /\ i - j \in JsIntRange => LArith("-", JsInt(i), JsInt(j)) = JsInt(i - j)
  BY JsArith, JsOperations, JsSubInt, JsFromSmall, JsOfInt`,
  },
  {
    name: "JsNeg",
    uses: ["LNegate", "LNumber", "Num", "NumUnaryMinus", "NumIntNum", "MkNum"],
    triggers: ["LNegate"],
    text: String.raw`LEMMA JsNeg == \A j \in JsIntRange : j # 0 => LNegate(JsInt(j)) = JsInt(-j)
  <1> TAKE j \in JsIntRange
  <1> HAVE j # 0
  <1>1. NumUnaryMinus(JsInt(j).value) = JsInt(-j).value /\ -j \in JsIntRange BY JsNegate
  <1>2. LNegate(JsInt(j)) = Num(NumUnaryMinus(JsInt(j).value)) BY DEF LNegate, LNumber, JsInt
  <1>3. Num(JsInt(-j).value) = JsInt(-j) BY Zenon DEF Num, JsInt
  <1> QED BY <1>1, <1>2, <1>3`,
  },
  getRelation("JsGreater", ">", "i > j"),
  getRelation("JsAtLeast", ">=", "i >= j"),
  getRelation("JsLess", "<", "i < j"),
  getRelation("JsAtMost", "<=", "i <= j"),
  {
    name: "JsTruthy",
    uses: ["LTruthy", "IsLComposite", "ToBooleanValue", "HostValueIn", "Bool", "True", "False"],
    triggers: ["LTruthy", "Bool"],
    text: String.raw`LEMMA JsTruthy == \A b \in BOOLEAN : LTruthy(Bool(b)) = b /\ Bool(b).type = "boolean" /\ Bool(b) \in JsBools
  BY DEF LTruthy, IsLComposite, ToBooleanValue, HostValueIn, Bool, True, False, JsBools`,
  },
  {
    name: "JsNot",
    uses: [
      "LNot",
      "LTruthy",
      "IsLComposite",
      "ToBooleanValue",
      "HostValueIn",
      "Bool",
      "True",
      "False",
    ],
    triggers: ["LNot"],
    text: String.raw`LEMMA JsNot == \A b \in BOOLEAN : LNot(Bool(b)) = Bool(~b)
  BY JsTruthy DEF LNot, Bool, True, False`,
  },
  {
    name: "JsOwnInt",
    uses: ["LOwn", "IsLComposite"],
    triggers: ["LOwn"],
    text: String.raw`LEMMA JsOwnInt == \A i \in JsIntRange : LOwn(JsInt(i)) = JsInt(i)
  BY DEF LOwn, IsLComposite, JsInt`,
  },
  {
    name: "JsOwnBool",
    uses: ["LOwn", "IsLComposite", "Bool", "True", "False"],
    triggers: ["LOwn"],
    text: String.raw`LEMMA JsOwnBool == \A b \in BOOLEAN : LOwn(Bool(b)) = Bool(b)
  BY DEF LOwn, IsLComposite, Bool, True, False`,
  },
  {
    name: "JsStrict",
    uses: [
      "LStrict",
      "LIsPrimitive",
      "IsLComposite",
      "IsStrictlyEqual",
      "HostValueIn",
      "NumEqual",
      "NumIsZero",
      "Bool",
    ],
    triggers: ["LStrict"],
    text: String.raw`LEMMA JsStrict == \A i, j \in JsIntRange : LStrict(JsInt(i), JsInt(j)) = Bool(i = j)
  <1> TAKE i, j \in JsIntRange
  <1>1. IsStrictlyEqual(JsInt(i), JsInt(j)) = (i = j) BY DEF IsStrictlyEqual, HostValueIn, NumEqual, NumIsZero, JsInt
  <1> QED BY <1>1 DEF LStrict, LIsPrimitive, IsLComposite, JsInt`,
  },
  {
    name: "JsPush",
    uses: ["LMethod", "IsLComposite", "LIsOwnedArgument", "IntV"],
    triggers: ["LMethod"],
    text: String.raw`LEMMA JsPush ==
  \A a, x : IsJsIntArray(a) /\ IsJsInt(x) =>
    LMethod(a, "push", <<x>>) = [c |-> [type |-> "larray", elems |-> a.elems \o <<x>>], v |-> IntV(Len(a.elems) + 1)]
  <1> TAKE a, x
  <1> HAVE IsJsIntArray(a) /\ IsJsInt(x)
  <1>1. x.type = "number" /\ ~IsLComposite(x) BY DEF IsJsInt, JsInt, IsLComposite
  <1>2. a.type = "larray" BY DEF IsJsIntArray
  <1>3. LMethod(a, "push", <<x>>) = [c |-> [a EXCEPT !.elems = @ \o <<x>>], v |-> IntV(Len(a.elems) + Len(<<x>>))]
    BY <1>1, <1>2 DEF LMethod, LIsOwnedArgument
  <1>4. [a EXCEPT !.elems = @ \o <<x>>] = [type |-> "larray", elems |-> a.elems \o <<x>>] BY DEF IsJsIntArray
  <1> QED BY <1>3, <1>4, Zenon`,
  },
  {
    name: "JsPop",
    uses: ["LMethod"],
    triggers: ["LMethod"],
    text: String.raw`LEMMA JsPop ==
  \A a : IsJsIntArray(a) /\ a.elems # <<>> =>
    LMethod(a, "pop", <<>>) = [c |-> [type |-> "larray", elems |-> SubSeq(a.elems, 1, Len(a.elems) - 1)], v |-> a.elems[Len(a.elems)]]
  <1> TAKE a
  <1> HAVE IsJsIntArray(a) /\ a.elems # <<>>
  <1>1. a.type = "larray" BY DEF IsJsIntArray
  <1>2. LMethod(a, "pop", <<>>) = [c |-> [a EXCEPT !.elems = SubSeq(@, 1, Len(@) - 1)], v |-> a.elems[Len(a.elems)]]
    BY <1>1 DEF LMethod
  <1>3. [a EXCEPT !.elems = SubSeq(@, 1, Len(@) - 1)] = [type |-> "larray", elems |-> SubSeq(a.elems, 1, Len(a.elems) - 1)]
    BY DEF IsJsIntArray
  <1> QED BY <1>2, <1>3, Zenon`,
  },
  {
    name: "JsLength",
    uses: ["LGet", "IntV"],
    triggers: ["LGet"],
    text: String.raw`LEMMA JsLength == \A a : IsJsIntArray(a) => LGet(a, <<108, 101, 110, 103, 116, 104>>) = IntV(Len(a.elems))
  <1> TAKE a
  <1> HAVE IsJsIntArray(a)
  <1>1. a.type = "larray" BY DEF IsJsIntArray
  <1> QED BY <1>1 DEF LGet`,
  },
  {
    name: "JsIndex",
    uses: ["LIndex", "LIsIndex"],
    triggers: ["LIndex"],
    text: String.raw`LEMMA JsIndex ==
  \A a, i : IsJsIntArray(a) /\ i \in 0 .. Len(a.elems) - 1 => LIndex(a, JsInt(i)) = a.elems[i + 1]
  <1> TAKE a, i
  <1> HAVE IsJsIntArray(a) /\ i \in 0 .. Len(a.elems) - 1
  <1>1. a.type = "larray" BY DEF IsJsIntArray
  <1>2. LIsIndex(a, JsInt(i), Len(a.elems)) BY DEF LIsIndex, JsInt, IsJsIntArray
  <1>3. LIndex(a, JsInt(i)) = a.elems[JsInt(i).value.i + 1] BY <1>1, <1>2 DEF LIndex
  <1>4. JsInt(i).value.i = i BY DEF JsInt
  <1> QED BY <1>3, <1>4`,
  },
  {
    name: "JsArrayTypes",
    uses: [],
    triggers: ["LMethod"],
    text: String.raw`LEMMA JsArrayTypes ==
  \A a : IsJsIntArray(a) =>
    /\ \A i \in DOMAIN a.elems : IsJsInt(a.elems[i])
    /\ \A x : IsJsInt(x) => IsJsIntArray([type |-> "larray", elems |-> a.elems \o <<x>>])
    /\ a.elems # <<>> => IsJsIntArray([type |-> "larray", elems |-> SubSeq(a.elems, 1, Len(a.elems) - 1)])
  BY DEF IsJsIntArray, IsJsInt, JsInts, JsInt, JsIntRange`,
  },
];
