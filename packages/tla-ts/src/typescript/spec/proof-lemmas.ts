/** SMT with a budget of solver steps, for the steps of traced calls, whose outcome then doesn't depend on the machine's speed. */
export const SMT_METHOD = `JsSMT == TRUE (*{ by (prover:"smt3"; timeout:"r5") }*)`;

export const PROOF_HELPERS = String.raw`JsIntRange == (1 - IntLimit) .. (IntLimit - 1)
JsInt(i) == [type |-> "number", value |-> [k |-> "int", neg |-> i < 0, i |-> i, m |-> <<>>, e |-> 0]]
IsJsInt(v) == v.value.i \in JsIntRange /\ v = JsInt(v.value.i)
IsJsBool(v) == v.value \in BOOLEAN /\ v = [type |-> "boolean", value |-> v.value]`;

/** Lemmas that the literals of the values that a trace names have their shapes. */
export const SHAPE_LEMMAS = String.raw`LEMMA JsIsInt == \A i, n : i \in JsIntRange /\ n = (i < 0) =>
    IsJsInt([type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> n]])
  BY Zenon DEF IsJsInt, JsInt
LEMMA JsIsBool == \A b \in BOOLEAN : IsJsBool([type |-> "boolean", value |-> b])
  BY Zenon DEF IsJsBool`;
