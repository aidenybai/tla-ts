import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  createRecord,
  createTuple,
  findSortedIndex,
  formatValue,
  updateFunction,
  type Value,
} from "../../values";
import {
  ARRAY,
  createElementsPremise,
  createKeyPremise,
  createLengthPremise,
  createPremise,
  createPropsPremise,
  createSummary,
  findIndexOf,
  findKnownIndex,
  getProperties,
  INDICES,
  isPlainSequence,
  LENGTHS,
  PROPERTY,
} from "./proof-arrays";
import { createJsInteger } from "./proof-shapes";
import { applySequence, NAMED_BUCKET } from "./proof-sequences";
import {
  addLinear,
  addSymbol,
  assumeRange,
  createLinear,
  findLinear,
  findSettled,
  getIntervalTerm,
  getLinearText,
  getSequenceLength,
  getSymbolic,
  isSameValue,
  LENGTH_UNITS,
  type SymbolicProperties,
  type Symbols,
} from "./proof-symbols";
import { getRecordField } from "./proof-terms";
import { evaluateApart, type Summarize, type TracedCall, type Tracer } from "./proof-trace";

/** What the name of a lemma that JS.tla lowers an array object to its elements starts with. */
export const LOWERED = "JsLowered_";
/** The definitions that the lemmas of written and lowered arrays unfold, which a proof slice keeps. */
export const ARRAY_WRITE_DEFINITIONS = [
  "PutProp",
  "RandomKeyAdded",
  "IsArrayIndex",
  "StrToNum",
  "NumLess",
];
/** The definitions that the lemmas of lowered arrays unfold, which a proof slice keeps. */
export const LOWERED_DEFINITIONS = [
  ...ARRAY_WRITE_DEFINITIONS,
  "NormalObject",
  "DataOf",
  "NumIsIntegral",
  "NumFitsInt",
  "NumToInt",
  "MakeObject",
  "Intrinsic",
  "IntV",
  "Num",
  "O",
  "IsRandomValue",
  "IsHiddenNumber",
  "IsClock",
  "IsTaskNumber",
  "IsSymmetric",
  "SymmetricOf",
  "LowerValue",
  "LowerList",
];

const DESCRIPTOR = "jsDescriptor";
const REFERENCE = "jsReference";
const NUMBER = `[e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)]`;
const LENGTH_KEY = `Str(${formatValue(createTuple(LENGTH_UNITS))})`;

/** What JS.tla says of the keys of array indices when it writes an element, for check() to check. */
export const WRITTEN_INDEX_FACTS = String.raw`ASSUME JsWrittenKeys == \A i \in 0..65535 : IsArrayIndex(JsKey(i)) = TRUE /\ StrToNum(JsDigits(i)) = ${NUMBER} /\ JsDigits(i) # ${formatValue(createTuple(LENGTH_UNITS))}`;

/** What JS.tla says of the length of an array, for check() to check. */
export const LENGTH_FACTS = String.raw`ASSUME JsLengthKey == PropBucket(${LENGTH_KEY}) = -1
ASSUME JsLengthNumbers == \A i \in 0..65536 : NumFromInt(i) = ${NUMBER}`;

/** Lemmas of the writes that add an element at the end of an array object. */
export const ARRAY_WRITE_LEMMAS = String.raw`LEMMA JsArrayKey == \A i \in 0..65535 : IsArrayIndex(JsKey(i)) = TRUE
  BY JsWrittenKeys
LEMMA JsArrayKeyNumber == \A i \in 0..65535 : StrToNum(JsDigits(i)) = ${NUMBER}
  BY JsWrittenKeys
LEMMA JsArrayKeyUnnamed == \A i \in 0..65535 : JsDigits(i) # ${formatValue(createTuple(LENGTH_UNITS))}
  BY JsWrittenKeys
LEMMA JsArrayGrown == \A S : \A e \in Seq(S) : \A n, v : Len(e) \in 0..65535 =>
    JsArrayProps(e \o <<v>>, n) =
      [c \in DOMAIN JsArrayProps(e, n) \cup {Len(e) \div 100} |->
         IF c # Len(e) \div 100 THEN JsArrayProps(e, n)[c]
         ELSE [k \in {JsKey(Len(e))} \cup (IF c \in DOMAIN JsArrayProps(e, n) THEN DOMAIN JsArrayProps(e, n)[c] ELSE {}) |->
                 IF k = JsKey(Len(e)) THEN DataDesc(v, TRUE, TRUE, TRUE) ELSE JsArrayProps(e, n)[c][k]]]
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW n, NEW v, Len(e) \in 0..65535
      PROVE JsArrayProps(e \o <<v>>, n) =
        [c \in DOMAIN JsArrayProps(e, n) \cup {Len(e) \div 100} |->
           IF c # Len(e) \div 100 THEN JsArrayProps(e, n)[c]
           ELSE [k \in {JsKey(Len(e))} \cup (IF c \in DOMAIN JsArrayProps(e, n) THEN DOMAIN JsArrayProps(e, n)[c] ELSE {}) |->
                   IF k = JsKey(Len(e)) THEN DataDesc(v, TRUE, TRUE, TRUE) ELSE JsArrayProps(e, n)[c][k]]]
    OBVIOUS
  <1> DEFINE m == Len(e)
             w == e \o <<v>>
             b == m \div 100
             R(c, z) == IntegerMax(c * 100, 0)..IntegerMin(c * 100 + 99, z - 1)
             K(j) == Str(NumToString(NumFromInt(j)))
  <1>1. /\ m \in 0..65535 /\ Len(w) = m + 1 /\ b \in 0..655 /\ b * 100 <= m /\ m <= b * 100 + 99
        /\ \A j \in 1..m : w[j] = e[j]
        /\ w[m + 1] = v
    <2>1. e \in Seq(S \cup {v}) /\ <<v>> \in Seq(S \cup {v}) OBVIOUS
    <2>2. Len(w) = m + 1 /\ (\A j \in 1..m : w[j] = e[j]) /\ w[m + 1] = v BY <2>1
    <2> QED BY <2>2
  <1>2. \A j \in 0..65535 : K(j) = JsKey(j) /\ UnitsValue(JsKey(j).value) = j
    BY JsIndexKeys DEF JsKey, JsDigits, Str
  <1> HIDE DEF m, w, K
  <1>3. JsBuckets(w) = JsBuckets(e) \cup {b} /\ -1 \notin JsBuckets(w)
    BY <1>1 DEF JsBuckets, m
  <1>4. ASSUME NEW c \in JsBuckets(w), c # b PROVE c \in JsBuckets(e) /\ JsBucket(w, c) = JsBucket(e, c)
    <2>1. c \in 0..655 /\ c < b BY <1>1, <1>4 DEF JsBuckets
    <2>2. R(c, m + 1) = R(c, m) /\ R(c, m) \subseteq 0..(m - 1) BY <1>1, <2>1 DEF IntegerMax, IntegerMin
    <2>3. \A k \in {K(j) : j \in R(c, m)} : w[UnitsValue(k.value) + 1] = e[UnitsValue(k.value) + 1]
      <3> SUFFICES ASSUME NEW j \in R(c, m) PROVE w[UnitsValue(K(j).value) + 1] = e[UnitsValue(K(j).value) + 1] OBVIOUS
      <3>1. j \in 0..(m - 1) /\ j \in 0..65535 BY <1>1, <2>2
      <3> QED BY <1>1, <1>2, <3>1
    <2>4. JsBucket(w, c) = [k \in {K(j) : j \in R(c, m + 1)} |-> DataDesc(w[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE)]
      BY <1>1 DEF JsBucket, K
    <2>5. JsBucket(e, c) = [k \in {K(j) : j \in R(c, m)} |-> DataDesc(e[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE)]
      BY DEF JsBucket, K, m
    <2>6. JsBucket(w, c) = JsBucket(e, c) BY <2>2, <2>3, <2>4, <2>5
    <2> QED BY <1>3, <1>4, <2>6
  <1> DEFINE D == IF b \in JsBuckets(e) THEN DOMAIN JsBucket(e, b) ELSE {}
  <1>5. JsBucket(w, b) = [k \in {JsKey(m)} \cup D |-> IF k = JsKey(m) THEN DataDesc(v, TRUE, TRUE, TRUE) ELSE JsBucket(e, b)[k]]
    <2>1. R(b, m + 1) = R(b, m) \cup {m} /\ R(b, m) \subseteq 0..(m - 1) BY <1>1 DEF IntegerMax, IntegerMin
    <2>2. b \notin JsBuckets(e) => R(b, m) = {} BY <1>1 DEF JsBuckets, IntegerMax, IntegerMin, m
    <2>3. JsBucket(w, b) = [k \in {K(j) : j \in R(b, m + 1)} |-> DataDesc(w[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE)]
      BY <1>1 DEF JsBucket, K
    <2>4. JsBucket(e, b) = [k \in {K(j) : j \in R(b, m)} |-> DataDesc(e[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE)]
      BY DEF JsBucket, K, m
    <2>5. D = {K(j) : j \in R(b, m)} BY <2>2, <2>4
    <2>6. {K(j) : j \in R(b, m + 1)} = {JsKey(m)} \cup D BY <1>1, <1>2, <2>1, <2>5
    <2>7. w[UnitsValue(JsKey(m).value) + 1] = v BY <1>1, <1>2
    <2>8. ASSUME NEW k \in D, k # JsKey(m) PROVE DataDesc(w[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE) = JsBucket(e, b)[k]
      <3>1. PICK j \in R(b, m) : k = K(j) BY <2>5, <2>8
      <3>2. j \in 0..(m - 1) /\ j \in 0..65535 BY <1>1, <2>1, <3>1
      <3>3. w[UnitsValue(k.value) + 1] = e[UnitsValue(k.value) + 1] BY <1>1, <1>2, <3>1, <3>2
      <3> QED BY <2>4, <2>5, <2>8, <3>3
    <2> HIDE DEF D
    <2> QED BY <2>3, <2>6, <2>7, <2>8
  <1>6. JsArrayProps(w, n) = [c \in {-1} \cup JsBuckets(w) |-> IF c = -1 THEN n ELSE JsBucket(w, c)] BY DEF JsArrayProps
  <1>7. JsArrayProps(e, n) = [c \in {-1} \cup JsBuckets(e) |-> IF c = -1 THEN n ELSE JsBucket(e, c)] BY DEF JsArrayProps
  <1>8. DOMAIN JsArrayProps(e, n) \cup {b} = {-1} \cup JsBuckets(w) BY <1>3, <1>7
  <1>9. b # -1 /\ (b \in DOMAIN JsArrayProps(e, n) <=> b \in JsBuckets(e)) /\ (b \in JsBuckets(e) => JsArrayProps(e, n)[b] = JsBucket(e, b))
    BY <1>1, <1>7
  <1>10. ASSUME NEW c \in {-1} \cup JsBuckets(w)
      PROVE JsArrayProps(w, n)[c] =
           IF c # b THEN JsArrayProps(e, n)[c]
           ELSE [k \in {JsKey(m)} \cup (IF c \in DOMAIN JsArrayProps(e, n) THEN DOMAIN JsArrayProps(e, n)[c] ELSE {}) |->
                   IF k = JsKey(m) THEN DataDesc(v, TRUE, TRUE, TRUE) ELSE JsArrayProps(e, n)[c][k]]
    <2>1. CASE c = -1 BY <1>6, <1>7, <1>9, <2>1
    <2>2. CASE c # -1 /\ c # b BY <1>4, <1>6, <1>7, <1>10, <2>2
    <2>3. CASE c = b BY <1>5, <1>6, <1>9, <1>10, <2>3
    <2> QED BY <2>1, <2>2, <2>3
  <1> HIDE DEF b, D
  <1>11. JsArrayProps(w, n) =
      [c \in DOMAIN JsArrayProps(e, n) \cup {b} |->
         IF c # b THEN JsArrayProps(e, n)[c]
         ELSE [k \in {JsKey(m)} \cup (IF c \in DOMAIN JsArrayProps(e, n) THEN DOMAIN JsArrayProps(e, n)[c] ELSE {}) |->
                 IF k = JsKey(m) THEN DataDesc(v, TRUE, TRUE, TRUE) ELSE JsArrayProps(e, n)[c][k]]]
    BY <1>6, <1>8, <1>10
  <1> QED BY <1>11 DEF m, w, b
LEMMA JsArrayAppended == \A S : \A e \in Seq(S) : \A o, n, v, i : i = Len(e) /\ i \in 0..65535 /\ o.props = JsArrayProps(e, n)
      /\ "props" \in DOMAIN o /\ "keys" \in DOMAIN o /\ o = [f \in DOMAIN o |-> o[f]]
      => PutProp(o, JsKey(i), DataDesc(v, TRUE, TRUE, TRUE)) = [o EXCEPT !.props = JsArrayProps(e \o <<v>>, n)]
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW o, NEW n, NEW v, Len(e) \in 0..65535, o.props = JsArrayProps(e, n),
        "props" \in DOMAIN o, "keys" \in DOMAIN o, o = [f \in DOMAIN o |-> o[f]]
      PROVE PutProp(o, JsKey(Len(e)), DataDesc(v, TRUE, TRUE, TRUE)) = [o EXCEPT !.props = JsArrayProps(e \o <<v>>, n)]
    OBVIOUS
  <1> DEFINE i == Len(e)
             b == i \div 100
             d == DataDesc(v, TRUE, TRUE, TRUE)
             p == JsArrayProps(e, n)
             q == JsArrayProps(e \o <<v>>, n)
  <1>1. i \in 0..65535 /\ PropBucket(JsKey(i)) = b /\ b # NamedBucket BY JsIndexKeys DEF NamedBucket
  <1>2. RandomKeyAdded(o, JsKey(i)) = o BY DEF RandomKeyAdded, JsKey
  <1>3. ~(b \in DOMAIN o.props /\ JsKey(i) \in DOMAIN o.props[b])
    <2>1. JsLength(e) /\ i \in Len(e)..65535 BY <1>1 DEF JsLength
    <2>2. HasProp(o, JsKey(i)) = FALSE BY <2>1, JsArrayFreeIndex
    <2> QED BY <1>1, <2>2 DEF HasProp
  <1>4. q = [c \in DOMAIN p \cup {b} |->
         IF c # b THEN p[c]
         ELSE [k \in {JsKey(i)} \cup (IF c \in DOMAIN p THEN DOMAIN p[c] ELSE {}) |-> IF k = JsKey(i) THEN d ELSE p[c][k]]]
    BY JsArrayGrown
  <1>5. p = [c \in DOMAIN p |-> p[c]] BY DEF JsArrayProps
  <1> HIDE DEF b, d, p, q
  <1>6. CASE b \notin DOMAIN p
    <2>3. (b :> (JsKey(i) :> d)) = [c \in {b} |-> [k \in {JsKey(i)} |-> d]] BY DEF :>
    <2>4. (b :> (JsKey(i) :> d)) @@ p = [c \in {b} \cup DOMAIN p |-> IF c = b THEN [k \in {JsKey(i)} |-> d] ELSE p[c]]
      BY <2>3 DEF @@
    <2>5. q[b] = [k \in {JsKey(i)} |-> d]
      <3>1. {JsKey(i)} \cup {} = {JsKey(i)} OBVIOUS
      <3>2. q[b] = [k \in {JsKey(i)} \cup {} |-> IF k = JsKey(i) THEN d ELSE p[b][k]] BY <1>4, <1>6
      <3> QED BY <3>1, <3>2
    <2>1. (b :> (JsKey(i) :> d)) @@ p = q
      <3>1. DOMAIN q = {b} \cup DOMAIN p /\ q = [c \in DOMAIN q |-> q[c]] /\ \A c \in DOMAIN p : c # b => q[c] = p[c] BY <1>4
      <3> QED BY <2>4, <2>5, <3>1
    <2>2. PutProp(o, JsKey(i), d) = [o EXCEPT !.props = (b :> (JsKey(i) :> d)) @@ @, !.keys = o.keys]
      BY <1>1, <1>2, <1>6 DEF PutProp, p
    <2> QED BY <2>1, <2>2 DEF p, q, d
  <1>7. CASE b \in DOMAIN p
    <2>1. JsKey(i) \notin DOMAIN p[b] BY <1>3, <1>7 DEF p
    <2>2. (JsKey(i) :> d) @@ p[b] = [k \in {JsKey(i)} \cup DOMAIN p[b] |-> IF k = JsKey(i) THEN d ELSE p[b][k]] BY DEF :>, @@
    <2>5. q[b] = (JsKey(i) :> d) @@ p[b] BY <1>4, <1>7, <2>2
    <2>6. DOMAIN p \cup {b} = DOMAIN p BY <1>7
    <2>7. q = [c \in DOMAIN p |-> IF c = b THEN q[b] ELSE p[c]] BY <1>4, <2>6
    <2>3. [p EXCEPT ![b] = (JsKey(i) :> d) @@ @] = q BY <1>5, <2>5, <2>7
    <2>4. PutProp(o, JsKey(i), d) = [o EXCEPT !.props[b] = (JsKey(i) :> d) @@ @, !.keys = o.keys]
      BY <1>1, <1>2, <1>7, <2>1 DEF PutProp, p
    <2> QED BY <2>3, <2>4 DEF p, q, d
  <1> QED BY <1>6, <1>7
LEMMA JsArrayRenamed == \A o, e, n, k, d : o.props = JsArrayProps(e, n) /\ PropBucket(k) = -1 /\ k \in DOMAIN n =>
    PutProp(o, k, d) = [o EXCEPT !.props = JsArrayProps(e, [n EXCEPT ![k] = d])]
  <1> SUFFICES ASSUME NEW o, NEW e, NEW n, NEW k, NEW d, o.props = JsArrayProps(e, n), PropBucket(k) = -1, k \in DOMAIN n
      PROVE PutProp(o, k, d) = [o EXCEPT !.props = JsArrayProps(e, [n EXCEPT ![k] = d])]
    OBVIOUS
  <1>1. -1 \in DOMAIN o.props /\ o.props[-1] = n BY JsArrayNamed
  <1>2. PutProp(o, k, d) = [o EXCEPT !.props[-1][k] = d] BY <1>1 DEF PutProp
  <1>3. [JsArrayProps(e, n) EXCEPT ![-1] = [n EXCEPT ![k] = d]] = JsArrayProps(e, [n EXCEPT ![k] = d]) BY JsArrayNamed
  <1> QED BY <1>1, <1>2, <1>3`;

/** The definition of the array objects that JS.tla lowers, over their elements and prototype. */
export const LOWERED_ARRAY = String.raw`LEMMA JsLengthNamed == \A n \in 0..65536 :
    (${LENGTH_KEY} :> [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(n)]) =
    [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |-> [jsKey \in {"value", "writable", "get", "set", "enumerable", "configurable"} |->
      IF jsKey = "value" THEN [type |-> "number", value |-> [e |-> 0, i |-> n, k |-> "int", m |-> <<>>, neg |-> FALSE]]
      ELSE IF jsKey = "writable" THEN [type |-> "boolean", value |-> TRUE]
      ELSE IF jsKey = "get" THEN Absent
      ELSE IF jsKey = "set" THEN Absent
      ELSE IF jsKey = "enumerable" THEN [type |-> "boolean", value |-> FALSE]
      ELSE [type |-> "boolean", value |-> FALSE]]]
  <1> TAKE n \in 0..65536
  <1> DEFINE d == [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(n)]
             x == [type |-> "number", value |-> [e |-> 0, i |-> n, k |-> "int", m |-> <<>>, neg |-> FALSE]]
             f == [jsKey \in {"value", "writable", "get", "set", "enumerable", "configurable"} |->
      IF jsKey = "value" THEN x
      ELSE IF jsKey = "writable" THEN [type |-> "boolean", value |-> TRUE]
      ELSE IF jsKey = "get" THEN Absent
      ELSE IF jsKey = "set" THEN Absent
      ELSE IF jsKey = "enumerable" THEN [type |-> "boolean", value |-> FALSE]
      ELSE [type |-> "boolean", value |-> FALSE]]
  <1>1. IntV(n) = x
    BY JsSMT, JsLengthNumbers DEF IntV, Num
  <1>2. d = [value |-> x, writable |-> Bool(TRUE), get |-> Absent, set |-> Absent, enumerable |-> Bool(FALSE), configurable |-> Bool(FALSE)]
    <2> HIDE DEF x
    <2> QED BY JsSMT, <1>1 DEF DataDesc
  <1>3. DOMAIN d = {"value", "writable", "get", "set", "enumerable", "configurable"}
    <2> HIDE DEF x, d
    <2> QED BY JsSMT, <1>2
  <1>4. \A c \in {"value", "writable", "get", "set", "enumerable", "configurable"} : d[c] = f[c]
    <2> HIDE DEF x, d
    <2> QED BY JsSMT, <1>2 DEF Bool, True, False
  <1>5. d = [c \in DOMAIN d |-> d[c]]
    <2> HIDE DEF x
    <2> QED BY JsSMT, <1>2
  <1>6. d = f
    <2> HIDE DEF x, d
    <2> QED BY JsSMT, <1>3, <1>4, <1>5
  <1>7. (${LENGTH_KEY} :> d) = [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |-> d]
    <2> HIDE DEF d
    <2> QED BY JsSMT DEF Str, :>
  <1>8. (${LENGTH_KEY} :> d) = [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |-> f]
    <2> HIDE DEF d, f
    <2> QED BY JsSMT, <1>6, <1>7
  <1> QED BY <1>8
LEMMA JsLengthRecord == \A n \in 0..65536 :
    (${LENGTH_KEY} :> [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(n)]) =
    [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |->
      [configurable |-> [type |-> "boolean", value |-> FALSE], enumerable |-> [type |-> "boolean", value |-> FALSE], get |-> Absent, set |-> Absent,
       value |-> [type |-> "number", value |-> [e |-> 0, i |-> n, k |-> "int", m |-> <<>>, neg |-> FALSE]], writable |-> [type |-> "boolean", value |-> TRUE]]]
  <1> TAKE n \in 0..65536
  <1> DEFINE d == [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(n)]
             x == [type |-> "number", value |-> [e |-> 0, i |-> n, k |-> "int", m |-> <<>>, neg |-> FALSE]]
             r == [configurable |-> [type |-> "boolean", value |-> FALSE], enumerable |-> [type |-> "boolean", value |-> FALSE], get |-> Absent, set |-> Absent, value |-> x, writable |-> [type |-> "boolean", value |-> TRUE]]
  <1>1. IntV(n) = x
    BY JsSMT, JsLengthNumbers DEF IntV, Num
  <1>2. d = r
    <2> HIDE DEF x
    <2> QED BY JsSMT, <1>1 DEF DataDesc, Bool, True, False
  <1>3. (${LENGTH_KEY} :> d) = [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |-> d]
    <2> HIDE DEF d
    <2> QED BY JsSMT DEF Str, :>
  <1>4. (${LENGTH_KEY} :> d) = [jsKey \in {[type |-> "string", value |-> <<108, 101, 110, 103, 116, 104>>]} |-> r]
    <2> HIDE DEF d, r
    <2> QED BY JsSMT, <1>2, <1>3
  <1> QED BY <1>4
JsArrayObject(e, p) ==
  [proto |-> p, ext |-> TRUE, props |-> JsArrayProps(e, (${LENGTH_KEY} :> [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(Len(e))])),
   keys |-> <<${LENGTH_KEY}>>, class |-> "array", slots |-> [none |-> TRUE], privs |-> <<>>]`;

/** The lemma that JS.tla lowers a sequence of values in set, which hold no objects, to those values. */
export const writeLoweredListLemma = (set: string) => {
  const isLowered =
    "JsDomain_LowerList(s, list, depth) /\\ LowerList(s, list, depth) = [vs |-> list, ids |-> <<>>]";
  return String.raw`LEMMA ${LOWERED}List_${set} == \A s, depth : \A list \in Seq(${set}) : ${isLowered}
  <1> TAKE s, depth
  <1>1. ASSUME NEW x \in ${set} PROVE JsDomain_LowerValue(s, x, depth) /\ LowerValue(s, x, depth) = [v |-> x, ids |-> <<>>]
    <2>1. x.type \in {"number", "boolean"} /\ "host" \notin DOMAIN x BY SMT, ${set}Member
    <2>2. ~IsRandomValue(x) /\ ~IsHiddenNumber(x) /\ ~IsSymmetric(x) BY SMT, <2>1 DEF IsRandomValue, IsHiddenNumber, IsClock, IsTaskNumber, IsSymmetric
    <2>3. JsPremise_LowerValue(s, x, depth) BY SMT, <2>1, <2>2 DEF JsPremise_LowerValue
    <2>4. JsDomain_LowerValue(s, x, depth) BY <2>3, JsEnter_LowerValue
    <2>5. JsBody_LowerValue(s, x, depth) = [v |-> x, ids |-> <<>>] BY SMT, <2>1, <2>2 DEF JsBody_LowerValue
    <2> QED BY <2>4, <2>5, JsUnfold_LowerValue
  <1> DEFINE P(n) == \A list \in Seq(${set}) : Len(list) = n => ${isLowered}
  <1>2. P(0)
    <2> SUFFICES ASSUME NEW list \in Seq(${set}), Len(list) = 0 PROVE ${isLowered} OBVIOUS
    <2>1. list = <<>> OBVIOUS
    <2>2. JsPremise_LowerList(s, list, depth) BY SMT, <2>1 DEF JsPremise_LowerList
    <2>3. JsDomain_LowerList(s, list, depth) BY <2>2, JsEnter_LowerList
    <2>4. JsBody_LowerList(s, list, depth) = [vs |-> list, ids |-> <<>>] BY SMT, <2>1 DEF JsBody_LowerList
    <2> QED BY <2>3, <2>4, JsUnfold_LowerList
  <1>3. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW list \in Seq(${set}), Len(list) = n + 1 PROVE ${isLowered} OBVIOUS
    <2>1. list # <<>> /\ Head(list) \in ${set} /\ Tail(list) \in Seq(${set}) /\ Len(Tail(list)) = n /\ <<Head(list)>> \o Tail(list) = list
      OBVIOUS
    <2>2. JsDomain_LowerValue(s, Head(list), depth) /\ LowerValue(s, Head(list), depth) = [v |-> Head(list), ids |-> <<>>] BY <1>1, <2>1
    <2>3. JsDomain_LowerList(s, Tail(list), depth) /\ LowerList(s, Tail(list), depth) = [vs |-> Tail(list), ids |-> <<>>] BY <1>3, <2>1
    <2>4. JsPremise_LowerList(s, list, depth) BY SMT, <2>1, <2>2, <2>3 DEF JsPremise_LowerList
    <2>5. JsDomain_LowerList(s, list, depth) BY <2>4, JsEnter_LowerList
    <2>6. <<>> \o <<>> = <<>> OBVIOUS
    <2>7. JsBody_LowerList(s, list, depth) = [vs |-> list, ids |-> <<>>] BY SMT, <2>1, <2>2, <2>3, <2>6 DEF JsBody_LowerList
    <2> QED BY <2>5, <2>7, JsUnfold_LowerList
  <1> HIDE DEF P
  <1>4. \A n \in Nat : P(n) BY <1>2, <1>3, NatInduction, Isa
  <1> QED BY <1>4 DEF P`;
};

/** The lemmas that JS.tla lowers an array object whose elements are in set, which hold no objects, to those elements. */
export const writeLoweredLemma = (set: string) => {
  const given = String.raw`O(s, r) = JsArrayObject(e, Intrinsic(s, "ArrayPrototype")) /\ JsLength(e) /\ depth \in 0..64 /\ r.type = "object" /\ "host" \notin DOMAIN r`;
  const goal = `[ids |-> <<r.id>>, v |-> [elems |-> e, type |-> "larray"]]`;
  return String.raw`LEMMA ${LOWERED}Both_${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => JsDomain_LowerValue(s, r, depth) /\ LowerValue(s, r, depth) = ${goal}
  <1> SUFFICES ASSUME NEW s, NEW r, NEW depth \in 0..64, NEW e \in Seq(${set}), JsLength(e), r.type = "object", "host" \notin DOMAIN r,
        O(s, r) = JsArrayObject(e, Intrinsic(s, "ArrayPrototype"))
      PROVE JsDomain_LowerValue(s, r, depth) /\ LowerValue(s, r, depth) = ${goal}
    OBVIOUS
  <1> DEFINE o == JsArrayObject(e, Intrinsic(s, "ArrayPrototype"))
             l == ${LENGTH_KEY}
             z == DataDesc(IntV(0), TRUE, FALSE, FALSE)
             y == [z EXCEPT !.value = IntV(Len(e))]
             K(j) == Str(NumToString(NumFromInt(j)))
  <1>1. Len(e) \in 0..65536 /\ e = [j \in 1..Len(e) |-> e[j]] BY DEF JsLength
  <1>2. o.props = JsArrayProps(e, l :> y) /\ o.class = "array" BY DEF JsArrayObject
  <1>3. \A j \in 0..65535 : K(j) = JsKey(j) BY JsIndexKeys DEF JsKey, JsDigits, Str
  <1>4. \A j \in 1..Len(e) : HasProp(o, K(j - 1)) = TRUE /\ DataOf(o, K(j - 1)) = e[j]
    <2> SUFFICES ASSUME NEW j \in 1..Len(e) PROVE HasProp(o, K(j - 1)) = TRUE /\ DataOf(o, K(j - 1)) = e[j] OBVIOUS
    <2>1. j - 1 \in 0..(Len(e) - 1) /\ j - 1 \in 0..65535 /\ (j - 1) + 1 = j BY <1>1
    <2>2. K(j - 1) = JsKey(j - 1) BY <1>3, <2>1
    <2>3. HasProp(o, JsKey(j - 1)) = TRUE BY <1>2, <2>1, JsArrayHeldIndex
    <2>4. OrdinaryGetOwnProperty(o, JsKey(j - 1)) = DataDesc(e[j], TRUE, TRUE, TRUE) BY <1>2, <2>1, JsArrayIndex
    <2>5. DataOf(o, JsKey(j - 1)) = DataDesc(e[j], TRUE, TRUE, TRUE).value BY <2>3, <2>4 DEF OrdinaryGetOwnProperty, DataOf
    <2>6. DataDesc(e[j], TRUE, TRUE, TRUE).value = e[j] BY DEF DataDesc
    <2> QED BY <2>2, <2>3, <2>5, <2>6
  <1>5. NormalObject(O(s, r)) = o
    <2>1. \A c \in DOMAIN o.props : DOMAIN o.props[c] # {}
      <3> SUFFICES ASSUME NEW c \in DOMAIN o.props PROVE DOMAIN o.props[c] # {} OBVIOUS
      <3>1. CASE c = -1
        <4>1. o.props[-1] = l :> y BY <1>2, JsArrayNamed
        <4>2. l \in DOMAIN (l :> y) BY DEF :>
        <4> QED BY <3>1, <4>1, <4>2
      <3>2. CASE c # -1
        <4>1. c \in JsBuckets(e) /\ o.props[c] = JsBucket(e, c) BY <1>2, <3>2 DEF JsArrayProps
        <4>2. c * 100 \in IntegerMax(c * 100, 0)..IntegerMin(c * 100 + 99, Len(e) - 1) BY <1>1, <4>1 DEF JsBuckets, IntegerMax, IntegerMin
        <4>3. K(c * 100) \in DOMAIN JsBucket(e, c) BY <4>2 DEF JsBucket
        <4> QED BY <4>1, <4>3
      <3> QED BY <3>1, <3>2
    <2>2. o.props = [c \in DOMAIN o.props |-> o.props[c]] BY <1>2 DEF JsArrayProps
    <2>3. [c \in {x \in DOMAIN o.props : DOMAIN o.props[x] # {}} |-> o.props[c]] = o.props BY Zenon, <2>1, <2>2
    <2>4. [o EXCEPT !.props = o.props] = o BY DEF JsArrayObject
    <2> HIDE DEF o
    <2>5. NormalObject(o) = [o EXCEPT !.props = [c \in {x \in DOMAIN @ : DOMAIN @[x] # {}} |-> @[c]]] BY <1>2 DEF NormalObject
    <2> QED BY <2>3, <2>4, <2>5 DEF o
  <1>6. DataOf(o, l) = IntV(Len(e))
    <2>1. o.props[-1] = l :> y BY <1>2, JsArrayNamed
    <2>2. (l :> y)[l] = y BY DEF :>
    <2>3. y.value = IntV(Len(e)) BY DEF DataDesc
    <2> QED BY <2>1, <2>2, <2>3, JsLengthKey DEF DataOf
  <1>7. [j \in 1..Len(e) |-> DataOf(o, K(j - 1))] = e BY <1>1, <1>4
  <1>8. NumIsIntegral(IntV(Len(e)).value) /\ NumFitsInt(IntV(Len(e)).value) /\ NumToInt(IntV(Len(e)).value) = Len(e)
    <2>1. IntV(Len(e)).value = [e |-> 0, i |-> Len(e), k |-> "int", m |-> <<>>, neg |-> (Len(e) < 0)]
      BY <1>1, JsLengthNumbers DEF IntV, Num
    <2> QED BY <2>1 DEF NumIsIntegral, NumFitsInt, NumToInt
  <1> DEFINE m == MakeObject(Intrinsic(s, "ArrayPrototype"), "array", [none |-> TRUE])
             q == PutProp(m, l, z)
  <1>9. [AddIndexProps(q, e, 1) EXCEPT !.props[NamedBucket][l].value = IntV(Len(e))] = o
    <2>1. m.props = <<>> /\ m.keys = <<>> /\ DOMAIN m.props = {} /\ RandomKeyAdded(m, l) = m BY DEF MakeObject, RandomKeyAdded, Str
    <2>2. (-1 :> (l :> z)) @@ <<>> = [c \in {-1} |-> l :> z]
      <3>1. DOMAIN <<>> = {} /\ {-1} \cup {} = {-1} OBVIOUS
      <3> QED BY <3>1 DEF :>, @@
    <2>3. Append(<<>>, l) = <<l>> BY Isa
    <2>4. q = [m EXCEPT !.props = [c \in {-1} |-> l :> z], !.keys = <<l>>]
      BY <2>1, <2>2, <2>3, JsLengthKey DEF PutProp, NamedBucket
    <2>5. q = [proto |-> Intrinsic(s, "ArrayPrototype"), ext |-> TRUE, props |-> [c \in {-1} |-> l :> z], keys |-> <<l>>,
               class |-> "array", slots |-> [none |-> TRUE], privs |-> <<>>]
      BY <2>4 DEF MakeObject
    <2>6. q.props = [c \in {-1} |-> l :> z] /\ "props" \in DOMAIN q /\ q = [f \in DOMAIN q |-> q[f]] BY <2>5
    <2> HIDE DEF q
    <2>7. AddIndexProps(q, e, 1) = [q EXCEPT !.props = JsArrayProps(e, l :> z)] BY <2>6, JsArrayAdded
    <2>8. [(l :> z) EXCEPT ![l].value = IntV(Len(e))] = l :> y BY DEF :>
    <2>9. JsArrayProps(e, l :> z)[-1] = l :> z /\ -1 \in DOMAIN JsArrayProps(e, l :> z)
          /\ [JsArrayProps(e, l :> z) EXCEPT ![-1] = l :> y] = JsArrayProps(e, l :> y)
      BY JsArrayNamed
    <2>10. [JsArrayProps(e, l :> z) EXCEPT ![-1][l].value = IntV(Len(e))] = JsArrayProps(e, l :> y) BY <2>8, <2>9
    <2>11. [AddIndexProps(q, e, 1) EXCEPT !.props[-1][l].value = IntV(Len(e))] = [q EXCEPT !.props = JsArrayProps(e, l :> y)]
      BY <2>6, <2>7, <2>10
    <2> QED BY <2>5, <2>11 DEF NamedBucket, JsArrayObject
  <1>10. ~IsRandomValue(r) /\ ~IsHiddenNumber(r) /\ ~IsSymmetric(r) BY DEF IsRandomValue, IsHiddenNumber, IsClock, IsTaskNumber, IsSymmetric
  <1>11. JsDomain_LowerList(s, e, depth + 1) /\ LowerList(s, e, depth + 1) = [vs |-> e, ids |-> <<>>] BY ${LOWERED}List_${set}
  <1>12. <<r.id>> \o <<>> = <<r.id>>
    <2>1. <<r.id>> \in Seq({r.id}) /\ <<>> \in Seq({r.id}) OBVIOUS
    <2> QED BY <2>1
  <1>13. o.class = "array" BY <1>2
  <1>14. Len(e) <= 65536 /\ ~\E j \in 1..Len(e) : ~HasProp(o, K(j - 1)) BY <1>1, <1>4
  <1> HIDE DEF o, z, y
  <1>15. JsPremise_LowerValue(s, r, depth)
    BY <1>5, <1>6, <1>7, <1>8, <1>9, <1>10, <1>11, <1>13, <1>14 DEF JsPremise_LowerValue, z
  <1>16. JsDomain_LowerValue(s, r, depth) BY <1>15, JsEnter_LowerValue
  <1>17. JsBody_LowerValue(s, r, depth) = [ids |-> <<r.id>> \o <<>>, v |-> [elems |-> e, type |-> "larray"]]
    <2>1. JsBody_LowerValue(s, r, depth) =
        [ids |-> <<r.id>> \o LowerList(s, e, depth + 1).ids, v |-> [elems |-> LowerList(s, e, depth + 1).vs, type |-> "larray"]]
      BY <1>5, <1>6, <1>7, <1>8, <1>9, <1>10, <1>13, <1>14 DEF JsBody_LowerValue, z
    <2> QED BY <1>11, <2>1
  <1> QED BY <1>12, <1>16, <1>17, JsUnfold_LowerValue
LEMMA ${LOWERED}Finished_${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => JsDomain_LowerValue(s, r, depth)
  BY Zenon, ${LOWERED}Both_${set}
LEMMA ${LOWERED}${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => LowerValue(s, r, depth) = ${goal}
  BY Zenon, ${LOWERED}Both_${set}`;
};

const summarizeKey = (tracer: Tracer, key: Value) => {
  const index = findIndexOf(tracer.symbols, key);
  if (index === undefined) return undefined;
  assumeRange(tracer.symbols, index, INDICES, getIntervalTerm(INDICES));
  return createSummary(true, { names: ["JsArrayKey"], definitions: ["JsKey"] });
};

const getNumber = (symbols: Symbols, value: Value) =>
  applyFunction(createJsInteger(symbols, value), "value");

const summarizeKeyNumber = (tracer: Tracer, units: Value) => {
  const symbolic = getSymbolic(tracer.symbols, units);
  if (symbolic?.kind !== "Digits") return undefined;
  assumeRange(tracer.symbols, symbolic.index, INDICES, getIntervalTerm(INDICES));
  return createSummary(getNumber(tracer.symbols, symbolic.index), { names: ["JsArrayKeyNumber"] });
};

const summarizeComparison = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const integers = args.map((value) => getRecordField(value, "i"));
  const position = integers.findIndex(
    (integer) => integer !== undefined && getSymbolic(symbols, integer) !== undefined,
  );
  const integer = integers[position];
  if (integer === undefined || getRecordField(args[1 - position], "k") !== "fin") return undefined;
  const [first, last] = [LENGTHS.low, LENGTHS.high].map((length) =>
    evaluateApart(tracer, "NumLess", args.with(position, getNumber(symbols, length))),
  );
  if (first !== last) return undefined;
  const range = getIntervalTerm(LENGTHS);
  assumeRange(symbols, integer, LENGTHS, range);
  const terms = args.map((value) => formatValue(value)).with(position, NUMBER);
  return createSummary(first, {
    facts: [`\\A i \\in ${range} : NumLess(${terms.join(", ")}) = ${formatValue(first)}`],
  });
};

const summarizeRename = (
  tracer: Tracer,
  args: readonly Value[],
  properties: SymbolicProperties,
) => {
  const object = args[0];
  const key = args[1];
  const descriptor = args[2];
  const isNamed =
    typeof properties.named === "object" &&
    properties.named.kind === "Function" &&
    findSortedIndex(properties.named.domain, key) >= 0;
  if (!isNamed || evaluateApart(tracer, "PropBucket", [key]) !== NAMED_BUCKET) {
    throw new TlaTypeScriptError("tla-ts can't add a named property to a symbolic array");
  }
  const named = updateFunction(properties.named, [key], 0, () => descriptor);
  const props = addSymbol(tracer.symbols, { ...properties, named });
  return createSummary(
    updateFunction(object, ["props"], 0, () => props),
    {
      application: {
        names: ["JsArrayRenamed"],
        finishing: undefined,
        hidden: new Map([
          [ARRAY, object],
          [PROPERTY, key],
          [DESCRIPTOR, descriptor],
        ]),
        given: [
          createPropsPremise(object),
          createPremise(() => `PropBucket(${PROPERTY}) = ${NAMED_BUCKET}`, {
            facts: [`PropBucket(${formatValue(key)}) = ${NAMED_BUCKET}`],
          }),
          createPremise((writeTerm) => `${PROPERTY} \\in DOMAIN ${writeTerm(properties.named)}`, {
            unfolded: [properties.named],
          }),
        ],
        write: (writeTerm) =>
          `PutProp(${ARRAY}, ${PROPERTY}, ${DESCRIPTOR}) = [${ARRAY} EXCEPT !.props = JsArrayProps(${writeTerm(properties.elements)}, [${writeTerm(properties.named)} EXCEPT ![${PROPERTY}] = ${DESCRIPTOR}])]`,
        unfolded: [properties.named, named],
      },
    },
  );
};

const summarizeAppend = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const object = args[0];
  const key = args[1];
  const descriptor = args[2];
  const properties = getProperties(symbols, object);
  const index = findIndexOf(symbols, key) ?? findKnownIndex(key);
  if (properties === undefined) return undefined;
  if (index === undefined) return summarizeRename(tracer, args, properties);
  const elements = getSymbolic(symbols, properties.elements);
  const linear = findLinear(symbols, index);
  const value = getRecordField(descriptor, "value");
  if (elements?.kind !== "Sequence" || linear === undefined || value === undefined) {
    throw new TlaTypeScriptError("tla-ts can't prove a write to a symbolic array");
  }
  const past = addLinear(linear, getSequenceLength(elements), -1);
  const added = evaluateApart(tracer, "DataDesc", [value, true, true, true]);
  assumeRange(symbols, index, INDICES, getIntervalTerm(INDICES));
  const grown = applySequence(symbols, "Append", [properties.elements, value]);
  const isAppended = findSettled(symbols, past) === 0;
  if (!isAppended || grown === undefined || !isSameValue(symbols, descriptor, added)) {
    throw new TlaTypeScriptError("tla-ts can't prove a write inside a symbolic array");
  }
  const props = addSymbol(symbols, { ...properties, elements: grown });
  return createSummary(
    updateFunction(object, ["props"], 0, () => props),
    {
      application: {
        names: ["JsArrayAppended"],
        finishing: undefined,
        hidden: new Map([
          [ARRAY, object],
          [PROPERTY, key],
          [DESCRIPTOR, descriptor],
        ]),
        given: [
          createElementsPremise(properties.elements, elements.set, getSequenceLength(elements)),
          createPremise(
            (writeTerm) =>
              `${getLinearText(linear)} = Len(${writeTerm(properties.elements)}) /\\ ${getLinearText(linear)} \\in 0..65535`,
          ),
          createPropsPremise(object),
          createPremise(
            () =>
              `"props" \\in DOMAIN ${ARRAY} /\\ "keys" \\in DOMAIN ${ARRAY} /\\ ${ARRAY} = [jsField \\in DOMAIN ${ARRAY} |-> ${ARRAY}[jsField]]`,
          ),
          createKeyPremise(linear),
          createPremise(
            (writeTerm) => `${DESCRIPTOR} = DataDesc(${writeTerm(value)}, TRUE, TRUE, TRUE)`,
            { definitions: ["DataDesc", "Bool", "True"], unfolded: [descriptor] },
          ),
        ],
        write: (writeTerm) =>
          `PutProp(${ARRAY}, ${PROPERTY}, ${DESCRIPTOR}) = [${ARRAY} EXCEPT !.props = ${writeTerm(props)}]`,
        unfolded: [],
      },
    },
  );
};

const findEntry = (value: Value, key: Value) => {
  if (typeof value !== "object" || value.kind !== "Function") return undefined;
  const index = findSortedIndex(value.domain, key);
  return index < 0 ? undefined : value.range[index];
};

const summarizeLowered = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const state = args[0];
  const reference = args[1];
  const depth = args[2];
  if (getRecordField(reference, "type") !== "object") return undefined;
  const calls: TracedCall[] = [];
  const object = evaluateApart(tracer, "O", [state, reference], calls);
  const properties = getProperties(symbols, object);
  if (properties === undefined) return undefined;
  const elements = getSymbolic(symbols, properties.elements);
  if (elements?.kind !== "Sequence" || !isPlainSequence(elements)) {
    throw new TlaTypeScriptError("tla-ts can't lower a symbolic array that holds objects");
  }
  const key = evaluateApart(tracer, "Str", [createTuple(LENGTH_UNITS)]);
  const prototype = evaluateApart(tracer, "Intrinsic", [state, "ArrayPrototype"], calls);
  const length = getSequenceLength(elements);
  assumeRange(symbols, createLinear(symbols, length), LENGTHS, getIntervalTerm(LENGTHS));
  const held = [key, "value", "value", "i"].reduce(
    (value: Value | undefined, field) =>
      value === undefined ? undefined : findEntry(value, field),
    properties.named,
  );
  const stated = held === undefined ? undefined : findLinear(symbols, held);
  const isLength =
    held !== undefined &&
    stated !== undefined &&
    findSettled(symbols, addLinear(stated, length, -1)) === 0;
  const empty = evaluateApart(tracer, "PutProp", [
    evaluateApart(tracer, "MakeObject", [prototype, "array", createRecord([["none", true]])]),
    key,
    evaluateApart(tracer, "DataDesc", [createJsInteger(symbols, 0), true, false, false]),
  ]);
  const named = updateFunction(
    applyFunction(applyFunction(empty, "props"), -1),
    [key, "value"],
    0,
    () => createJsInteger(symbols, held ?? 0),
  );
  const expected = updateFunction(empty, ["props"], 0, () =>
    addSymbol(symbols, { ...properties, named }),
  );
  if (
    !isLength ||
    !isSameValue(symbols, object, expected) ||
    typeof depth !== "number" ||
    depth > 64
  ) {
    throw new TlaTypeScriptError("tla-ts can't lower an array other than one of data elements");
  }
  return createSummary(
    createRecord([
      [
        "v",
        createRecord([
          ["type", "larray"],
          ["elems", properties.elements],
        ]),
      ],
      ["ids", createTuple([applyFunction(reference, "id")])],
    ]),
    {
      application: {
        names: [`${LOWERED}${elements.set}`],
        finishing: {
          names: [`${LOWERED}Finished_${elements.set}`],
          write: (writeTerm) => `JsDomain_LowerValue(${writeTerm(state)}, ${REFERENCE}, ${depth})`,
        },
        hidden: new Map([[REFERENCE, reference]]),
        given: [
          createElementsPremise(properties.elements, elements.set, length),
          createLengthPremise(properties.elements),
          createPremise(
            () => `${REFERENCE}.type = "object" /\\ "host" \\notin DOMAIN ${REFERENCE}`,
          ),
          createPremise(
            (writeTerm) =>
              `(${LENGTH_KEY} :> [DataDesc(IntV(0), TRUE, FALSE, FALSE) EXCEPT !.value = IntV(Len(${writeTerm(properties.elements)}))]) = ${writeTerm(properties.named)}`,
            { lemmas: ["JsLengthNamed", "JsLengthRecord"], unfolded: [properties.named] },
          ),
          createPremise(
            (writeTerm) =>
              `O(${writeTerm(state)}, ${REFERENCE}) = JsArrayObject(${writeTerm(properties.elements)}, Intrinsic(${writeTerm(state)}, "ArrayPrototype"))`,
            { definitions: ["JsArrayObject", "Str"] },
          ),
        ],
        write: (writeTerm) =>
          `LowerValue(${writeTerm(state)}, ${REFERENCE}, ${depth}) = [ids |-> <<${REFERENCE}.id>>, v |-> [elems |-> ${writeTerm(properties.elements)}, type |-> "larray"]]`,
        unfolded: [],
      },
    },
    calls,
  );
};

/** Gives the calls of JS.tla that add an element to an array object over a symbolic sequence, or lower one, their values. */
export const summarizeArrayWrite: Summarize = (tracer, operator, args) => {
  switch (operator) {
    case "IsArrayIndex":
      return summarizeKey(tracer, args[0]);
    case "StrToNum":
      return summarizeKeyNumber(tracer, args[0]);
    case "NumLess":
      return summarizeComparison(tracer, args);
    case "PutProp":
      return summarizeAppend(tracer, args);
    case "LowerValue":
      return summarizeLowered(tracer, args);
    default:
      return undefined;
  }
};
