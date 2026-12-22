/** SMT with a budget of solver steps, for the steps of traced calls, whose outcome then doesn't depend on the machine's speed. */
export const SMT_METHOD = `JsSMT == TRUE (*{ by (prover:"smt3"; timeout:"r5") }*)`;

export const PROOF_HELPERS = String.raw`JsIntRange == (1 - IntLimit) .. (IntLimit - 1)
JsInt(i) == [type |-> "number", value |-> [k |-> "int", neg |-> i < 0, i |-> i, m |-> <<>>, e |-> 0]]
IsJsInt(v) == v.value.i \in JsIntRange /\ v = JsInt(v.value.i)
IsJsBool(v) == v.value \in BOOLEAN /\ v = [type |-> "boolean", value |-> v.value]
JsInts == {JsInt(i) : i \in JsIntRange}
JsBools == {[type |-> "boolean", value |-> b] : b \in BOOLEAN}
IsJsArray(v, S) == v.elems \in Seq(S) /\ Len(v.elems) < IntLimit /\ v = [type |-> "larray", elems |-> v.elems]`;

/** Lemmas that the literals of the values that a trace names have their shapes. */
export const SHAPE_LEMMAS = String.raw`LEMMA JsIsInt == \A i, n : i \in JsIntRange /\ n = (i < 0) =>
    IsJsInt([type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> n]])
  BY Zenon DEF IsJsInt, JsInt
LEMMA JsIsBool == \A b \in BOOLEAN : IsJsBool([type |-> "boolean", value |-> b])
  BY Zenon DEF IsJsBool
LEMMA JsIsArray == \A S, s : s \in Seq(S) /\ Len(s) < IntLimit => IsJsArray([elems |-> s, type |-> "larray"], S)
  BY Zenon DEF IsJsArray
LEMMA JsIsIntMember == \A i, n : i \in JsIntRange /\ n = (i < 0) =>
    [type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> n]] \in JsInts
  BY Zenon DEF JsInts, JsInt
LEMMA JsIsBoolMember == \A b \in BOOLEAN : [type |-> "boolean", value |-> b] \in JsBools
  BY Zenon DEF JsBools
LEMMA JsAppendTyped == \A S : \A s \in Seq(S), x \in S : (s \o <<x>>) \in Seq(S) /\ Len(s \o <<x>>) = Len(s) + 1
  BY SMT
LEMMA JsDropTyped == \A S : \A s \in Seq(S), n \in Nat : n <= Len(s) => SubSeq(s, 1, n) \in Seq(S) /\ Len(SubSeq(s, 1, n)) = n
  BY SMT
LEMMA JsIntElement == \A s \in Seq(JsInts) : \A j \in 1..Len(s) :
    /\ s[j] = [type |-> "number", value |-> [e |-> 0, i |-> s[j].value.i, k |-> "int", m |-> <<>>, neg |-> (s[j].value.i < 0)]]
    /\ s[j].value.i \in JsIntRange
  <1> SUFFICES ASSUME NEW s \in Seq(JsInts), NEW j \in 1..Len(s)
               PROVE  /\ s[j] = JsInt(s[j].value.i)
                      /\ s[j].value.i \in JsIntRange
    BY Zenon DEF JsInt
  <1>1. s[j] \in JsInts BY SMT
  <1>2. PICK i \in JsIntRange : s[j] = JsInt(i) BY <1>1, Zenon DEF JsInts
  <1>3. JsInt(i).value.i = i BY SMT DEF JsInt
  <1> QED BY <1>2, <1>3, Zenon
LEMMA JsBoolElement == \A s \in Seq(JsBools) : \A j \in 1..Len(s) :
    s[j] = [type |-> "boolean", value |-> s[j].value] /\ s[j].value \in BOOLEAN
  <1> SUFFICES ASSUME NEW s \in Seq(JsBools), NEW j \in 1..Len(s)
               PROVE  s[j] = [type |-> "boolean", value |-> s[j].value] /\ s[j].value \in BOOLEAN
    OBVIOUS
  <1>1. s[j] \in JsBools BY SMT
  <1>2. PICK b \in BOOLEAN : s[j] = [type |-> "boolean", value |-> b] BY <1>1, Zenon DEF JsBools
  <1> QED BY <1>2, SMT`;
