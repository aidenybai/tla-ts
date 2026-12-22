/** SMT with a budget of solver steps, for the steps of traced calls, whose outcome then doesn't depend on the machine's speed. */
export const SMT_METHOD = `JsSMT == TRUE (*{ by (prover:"smt3"; timeout:"r5") }*)`;

export const PROOF_HELPERS = String.raw`JsIntRange == (1 - IntLimit) .. (IntLimit - 1)
JsInt(i) == [type |-> "number", value |-> [k |-> "int", neg |-> i < 0, i |-> i, m |-> <<>>, e |-> 0]]
IsJsInt(v) == v.value.i \in JsIntRange /\ v = JsInt(v.value.i)
IsJsBool(v) == v.value \in BOOLEAN /\ v = [type |-> "boolean", value |-> v.value]
JsInts == {JsInt(i) : i \in JsIntRange}
JsBools == {[type |-> "boolean", value |-> b] : b \in BOOLEAN}
JsLists(S) == {s \in Seq(S) : Len(s) < IntLimit}
IsJsArray(v, S) == v.elems \in Seq(S) /\ Len(v.elems) < IntLimit /\ v = [type |-> "larray", elems |-> v.elems]
IsJsSet(v, S) == v.elems \in Seq(S) /\ Len(v.elems) < IntLimit /\ v = [type |-> "lset", elems |-> v.elems]`;

/** Lemmas that the literals of the values that a trace names have their shapes. */
export const ELEMENT_LEMMAS = [
  "JsIsIntMember",
  "JsIsSignedMember",
  "JsIsBoolMember",
  "JsAppendTyped",
  "JsDropTyped",
];
export const SHAPE_LEMMAS = String.raw`LEMMA JsIsInt == \A i, n : i \in JsIntRange /\ n = (i < 0) =>
    IsJsInt([type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> n]])
  BY Zenon DEF IsJsInt, JsInt
LEMMA JsIsBool == \A b \in BOOLEAN : IsJsBool([type |-> "boolean", value |-> b])
  BY Zenon DEF IsJsBool
LEMMA JsIsArray == \A S, s : s \in Seq(S) /\ Len(s) < IntLimit => IsJsArray([elems |-> s, type |-> "larray"], S)
  BY Zenon DEF IsJsArray
LEMMA JsIsSet == \A S, s : s \in Seq(S) /\ Len(s) < IntLimit => IsJsSet([elems |-> s, type |-> "lset"], S)
  BY Zenon DEF IsJsSet
LEMMA JsIsIntMember == \A i, n : i \in JsIntRange /\ n = (i < 0) =>
    [type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> n]] \in JsInts
  BY Zenon DEF JsInts, JsInt
LEMMA JsIsSignedMember == \A i \in JsIntRange :
    /\ i < 0 => [type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> TRUE]] \in JsInts
    /\ i >= 0 => [type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> FALSE]] \in JsInts
  <1> TAKE i \in JsIntRange
  <1>1. i \in Int /\ (i < 0 => TRUE = (i < 0)) /\ (i >= 0 => FALSE = (i < 0)) BY DEF JsIntRange, IntLimit
  <1> QED BY Zenon, <1>1, JsIsIntMember
LEMMA JsIsBoolMember == \A b \in BOOLEAN : [type |-> "boolean", value |-> b] \in JsBools
  BY Zenon DEF JsBools
LEMMA JsAppendTyped == \A S : \A s \in Seq(S), x \in S : (s \o <<x>>) \in Seq(S) /\ Len(s \o <<x>>) = Len(s) + 1
  BY SMT
LEMMA JsAppendJoined == \A S : \A s \in Seq(S) : \A x : Append(s, x) = s \o <<x>>
  <1> TAKE S
  <1> TAKE s \in Seq(S)
  <1> TAKE x
  <1>1. s \in Seq(S \cup {x}) /\ <<x>> \in Seq(S \cup {x}) /\ x \in S \cup {x} OBVIOUS
  <1> QED BY SMT, <1>1
LEMMA JsDropTyped == \A S : \A s \in Seq(S), n \in Nat : n <= Len(s) => SubSeq(s, 1, n) \in Seq(S) /\ Len(SubSeq(s, 1, n)) = n
  BY SMT
LEMMA JsIntsMember == \A e \in JsInts :
    /\ e = [type |-> "number", value |-> [e |-> 0, i |-> e.value.i, k |-> "int", m |-> <<>>, neg |-> (e.value.i < 0)]]
    /\ e.value.i \in JsIntRange
  <1> SUFFICES ASSUME NEW e \in JsInts PROVE e = JsInt(e.value.i) /\ e.value.i \in JsIntRange
    BY Zenon DEF JsInt
  <1>1. PICK i \in JsIntRange : e = JsInt(i) BY Zenon DEF JsInts
  <1>2. JsInt(i).value.i = i BY SMT DEF JsInt
  <1> QED BY <1>1, <1>2, Zenon
LEMMA JsBoolsMember == \A e \in JsBools : e = [type |-> "boolean", value |-> e.value] /\ e.value \in BOOLEAN
  <1> TAKE e \in JsBools
  <1>1. PICK b \in BOOLEAN : e = [type |-> "boolean", value |-> b] BY Zenon DEF JsBools
  <1> QED BY <1>1, SMT
LEMMA JsIntsElement == \A s \in Seq(JsInts) : \A j \in 1..Len(s) :
    /\ s[j] = [type |-> "number", value |-> [e |-> 0, i |-> s[j].value.i, k |-> "int", m |-> <<>>, neg |-> (s[j].value.i < 0)]]
    /\ s[j].value.i \in JsIntRange
  <1> TAKE s \in Seq(JsInts)
  <1> TAKE j \in 1..Len(s)
  <1>1. s[j] \in JsInts BY SMT
  <1> QED BY <1>1, JsIntsMember, Zenon
LEMMA JsBoolsElement == \A s \in Seq(JsBools) : \A j \in 1..Len(s) :
    s[j] = [type |-> "boolean", value |-> s[j].value] /\ s[j].value \in BOOLEAN
  <1> TAKE s \in Seq(JsBools)
  <1> TAKE j \in 1..Len(s)
  <1>1. s[j] \in JsBools BY SMT
  <1> QED BY <1>1, JsBoolsMember, Zenon`;
