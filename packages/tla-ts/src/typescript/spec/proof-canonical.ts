import {
  applyFunction,
  createTuple,
  formatValue,
  getSequenceElements,
  type Value,
} from "../../values";
import {
  ARRAY,
  createElementsPremise,
  createLengthPremise,
  createPremise,
  createSummary,
  getProperties,
  isPlainSequence,
  LENGTHS,
} from "./proof-arrays";
import { NAMED_BUCKET } from "./proof-sequences";
import { EMPTY_FACT } from "./proof-steps";
import {
  assumeRange,
  createLinear,
  getIntervalTerm,
  getSequenceLength,
  getSymbolic,
} from "./proof-symbols";
import { getRecordField } from "./proof-terms";
import type { Summarize, Tracer } from "./proof-trace";

const REFERENCE_DEFINITIONS = ["MaybeRef", "ObjectRef", "RenameMaybe", "RenameValue"];
/** The definitions that the lemmas of an object's canonical form unfold, which a proof slice keeps. */
export const CANONICAL_DEFINITIONS = [
  "ObjectRefs",
  "SlotRefs",
  "ValueRefs",
  "DescriptorRefs",
  "PlainClasses",
  "ConcatMap",
  "FoldLeftSeq",
  "OwnKeysOf",
  "RenameObject",
  "RenameSlots",
  "RenameValues",
  "RenameElements",
  "RenameDescriptor",
  "OwnIndexKeys",
  "BucketIndexKeys",
  "SortInts",
  "NamedBucket",
  "PropBucket",
  "IsString",
  "IsSymbol",
  "UnitsValue",
  ...REFERENCE_DEFINITIONS,
];

const NUMBERING = "jsNumbering";
const REALM = "jsRealm";
const KEY = "jsNamedKey";
const NAMED = "jsNamed";

/** Lemmas that a Set object of values refers to no object and that no renumbering changes it. */
export const CANONICAL_LEMMAS = String.raw`LEMMA JsIntsPlain == \A v \in JsInts : v.type # "object"
  BY JsIntsMember
LEMMA JsBoolsPlain == \A v \in JsBools : v.type # "object"
  BY JsBoolsMember
LEMMA JsPlainKept == \A v, number, r : v.type # "object" /\ r.clocks = FALSE => MaybeRef(v, r) = <<>> /\ RenameMaybe(v, number, r) = v
  BY DEF MaybeRef, ObjectRef, RenameMaybe, RenameValue
LEMMA JsFolded == \A K : \A q \in Seq(Seq(K)) : JsDomain_FoldLeftSeq(q) /\ FoldLeftSeq(q) \in Seq(K)
  <1> TAKE K
  <1> DEFINE P(n) == \A q \in Seq(Seq(K)) : Len(q) <= n => JsDomain_FoldLeftSeq(q) /\ FoldLeftSeq(q) \in Seq(K)
  <1>1. ASSUME NEW q \in Seq(Seq(K)), Len(q) <= 1 PROVE JsDomain_FoldLeftSeq(q) /\ FoldLeftSeq(q) \in Seq(K)
    <2>1. q = <<>> \/ Len(q) = 1
      <3> HIDE DEF P
      <3>1. Len(q) \in Nat /\ (Len(q) = 0 => q = <<>>) BY <1>1, EmptySeq
      <3>2. Len(q) = 0 \/ Len(q) = 1 BY <1>1, <3>1
      <3> QED BY <3>1, <3>2, Zenon
    <2>2. JsDomain_FoldLeftSeq(q) BY <2>1, JsEnter_FoldLeftSeq DEF JsPremise_FoldLeftSeq
    <2>3. JsBody_FoldLeftSeq(q) \in Seq(K)
      <3>1. CASE q = <<>> BY <3>1 DEF JsBody_FoldLeftSeq
      <3>2. CASE Len(q) = 1
        <4>1. q[1] \in Seq(K) /\ q # <<>> BY <3>2
        <4> QED BY <3>2, <4>1 DEF JsBody_FoldLeftSeq
      <3> QED BY <2>1, <3>1, <3>2
    <2> QED BY <2>2, <2>3, JsUnfold_FoldLeftSeq
  <1>2. P(0) BY <1>1
  <1>3. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW q \in Seq(Seq(K)), Len(q) <= n + 1 PROVE JsDomain_FoldLeftSeq(q) /\ FoldLeftSeq(q) \in Seq(K) OBVIOUS
    <2>1. CASE Len(q) <= 1 BY <1>1, <2>1
    <2>2. CASE Len(q) > 1
      <3> DEFINE m == Len(q) \div 2
                 a == SubSeq(q, 1, m)
                 b == SubSeq(q, m + 1, Len(q))
      <3>1. m \in Nat /\ 1 <= m /\ m <= n /\ Len(q) - m <= n /\ m < Len(q) BY <2>2
      <3> HIDE DEF m
      <3>2. a \in Seq(Seq(K)) /\ Len(a) <= n /\ b \in Seq(Seq(K)) /\ Len(b) <= n BY <3>1
      <3>3. JsDomain_FoldLeftSeq(a) /\ FoldLeftSeq(a) \in Seq(K) /\ JsDomain_FoldLeftSeq(b) /\ FoldLeftSeq(b) \in Seq(K)
        <4> HIDE DEF a, b
        <4> QED BY <1>3, <3>2
      <3>4. JsPremise_FoldLeftSeq(q) BY <3>3 DEF JsPremise_FoldLeftSeq, m
      <3>5. JsDomain_FoldLeftSeq(q) BY <3>4, JsEnter_FoldLeftSeq
      <3>6. JsBody_FoldLeftSeq(q) = FoldLeftSeq(a) \o FoldLeftSeq(b) BY <2>2 DEF JsBody_FoldLeftSeq, m
      <3>7. FoldLeftSeq(a) \o FoldLeftSeq(b) \in Seq(K)
        <4> HIDE DEF a, b
        <4> QED BY <3>3
      <3> QED BY <3>5, <3>6, <3>7, JsUnfold_FoldLeftSeq
    <2> QED BY <2>1, <2>2
  <1> HIDE DEF P
  <1>4. \A n \in Nat : P(n) BY <1>2, <1>3, NatInduction, Isa
  <1> QED
    <2> TAKE q \in Seq(Seq(K))
    <2>1. Len(q) \in Nat /\ P(Len(q)) BY <1>4
    <2> QED BY <2>1 DEF P
LEMMA JsEmptySeq == \A s \in Seq({}) : s = <<>>
  <1> SUFFICES ASSUME NEW s \in Seq({}), s # <<>> PROVE FALSE OBVIOUS
  <1>1. Len(s) \in Nat /\ Len(s) # 0 OBVIOUS
  <1>2. 1 \in 1..Len(s) BY <1>1
  <1>3. s[1] \in {} BY <1>2
  <1> QED BY <1>3
LEMMA JsFoldedEmpty == \A q \in Seq(Seq({})) : FoldLeftSeq(q) = <<>>
  <1> SUFFICES ASSUME NEW q \in Seq(Seq({})) PROVE FoldLeftSeq(q) = <<>> OBVIOUS
  <1>1. FoldLeftSeq(q) \in Seq({}) BY JsFolded
  <1> QED BY <1>1, JsEmptySeq
LEMMA JsPlainRefs == \A S : \A e \in Seq(S) : \A r : (\A v \in S : v.type # "object") /\ r.clocks = FALSE => ValueRefs(e, r) = <<>>
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW r, \A v \in S : v.type # "object", r.clocks = FALSE PROVE ValueRefs(e, r) = <<>> OBVIOUS
  <1> DEFINE f == [i \in DOMAIN e |-> MaybeRef(e[i], r)]
  <1>1. DOMAIN e = 1..Len(e) /\ Len(e) \in Nat OBVIOUS
  <1>2. \A i \in 1..Len(e) : f[i] = <<>>
    <2>1. \A i \in 1..Len(e) : e[i] \in S OBVIOUS
    <2> QED BY <1>1, <2>1, JsPlainKept, Zenon
  <1>3. ValueRefs(e, r) = FoldLeftSeq(f) BY DEF ValueRefs, ConcatMap
  <1>4. f \in Seq(Seq({})) BY <1>1, <1>2
  <1> HIDE DEF f
  <1> QED BY <1>3, <1>4, JsFoldedEmpty
LEMMA JsPlainRenamed == \A S : \A e \in Seq(S) : \A number, r : (\A v \in S : v.type # "object") /\ r.clocks = FALSE => RenameValues(e, number, r) = e
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW number, NEW r, \A v \in S : v.type # "object", r.clocks = FALSE PROVE RenameValues(e, number, r) = e OBVIOUS
  <1>1. \A i \in DOMAIN e : RenameMaybe(e[i], number, r) = e[i] BY JsPlainKept
  <1>2. e = [i \in DOMAIN e |-> e[i]] OBVIOUS
  <1> QED BY <1>1, <1>2 DEF RenameValues
LEMMA JsHeldAll == \A S : \A e \in Seq(S) : Empty \notin S => SelectSeq(e, LAMBDA x : x # Empty) = e
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), Empty \notin S PROVE SelectSeq(e, LAMBDA x : x # Empty) = e OBVIOUS
  <1> DEFINE K(q) == SelectSeq(q, LAMBDA x : x # Empty)
             P(n) == n <= Len(e) => K(SubSeq(e, 1, n)) = SubSeq(e, 1, n)
  <1>1. P(0)
    <2>1. SubSeq(e, 1, 0) = <<>> OBVIOUS
    <2> QED BY <2>1
  <1>2. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME n + 1 <= Len(e) PROVE K(SubSeq(e, 1, n + 1)) = SubSeq(e, 1, n + 1) OBVIOUS
    <2>1. SubSeq(e, 1, n + 1) = Append(SubSeq(e, 1, n), e[n + 1]) OBVIOUS
    <2>2. e[n + 1] \in S /\ n <= Len(e) OBVIOUS
    <2>3. K(Append(SubSeq(e, 1, n), e[n + 1])) = Append(K(SubSeq(e, 1, n)), e[n + 1]) BY <2>2
    <2> QED BY <1>2, <2>1, <2>2, <2>3
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1>4. Len(e) \in Nat /\ SubSeq(e, 1, Len(e)) = e OBVIOUS
  <1> QED BY <1>3, <1>4 DEF P
JsBareObject(o, r, number) ==
  /\ o.privs = <<>> /\ MaybeRef(o.proto, r) = <<>> /\ RenameMaybe(o.proto, number, r) = o.proto /\ r.clocks = FALSE
  /\ {"proto", "props", "privs", "slots"} \subseteq DOMAIN o /\ o = [jsField \in DOMAIN o |-> o[jsField]]
LEMMA JsNoneFolded == FoldLeftSeq(<<>>) = <<>> /\ <<>> \o <<>> = <<>>
  <1>1. <<>> \in Seq(Seq({})) OBVIOUS
  <1> QED BY <1>1, JsFoldedEmpty
JsRenamedProps(p, number, r) ==
  [b \in {c \in DOMAIN p : DOMAIN p[c] # {}} |-> [k \in DOMAIN p[b] |-> RenameDescriptor(p[b][k], number, r)]]
LEMMA JsBareRenamed == \A o, r, number :
    JsBareObject(o, r, number) /\ JsRenamedProps(o.props, number, r) = o.props /\ RenameSlots(o, number, r) = o.slots
    => RenameObject(o, number, r) = o
  <1> TAKE o, r, number
  <1>1. RenameObject(o, number, r) = [o EXCEPT !.proto = RenameMaybe(@, number, r), !.props = JsRenamedProps(@, number, r),
             !.privs = RenameElements(@, number, r), !.slots = RenameSlots(o, number, r)]
    BY Zenon DEF RenameObject, JsRenamedProps
  <1>2. RenameElements(<<>>, number, r) = <<>> BY DEF RenameElements
  <1>3. SUFFICES ASSUME JsBareObject(o, r, number), JsRenamedProps(o.props, number, r) = o.props, RenameSlots(o, number, r) = o.slots
        PROVE RenameObject(o, number, r) = o
    OBVIOUS
  <1>4. RenameObject(o, number, r) = [o EXCEPT !.proto = o.proto, !.props = o.props, !.privs = o.privs, !.slots = o.slots]
    BY <1>1, <1>2, <1>3 DEF JsBareObject
  <1> QED BY <1>3, <1>4 DEF JsBareObject
LEMMA JsSetRefs == \A S : \A e \in Seq(S) : \A o, r, number :
    /\ JsBareObject(o, r, number) /\ (\A v \in S : v.type # "object")
    /\ o.class = "set" /\ o.props = <<>> /\ o.keys = <<>> /\ o.slots = [setData |-> e]
    => ObjectRefs(o, r) = <<>>
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW o, NEW r, NEW number, JsBareObject(o, r, number), \A v \in S : v.type # "object",
                      o.class = "set", o.props = <<>>, o.keys = <<>>, o.slots = [setData |-> e]
      PROVE ObjectRefs(o, r) = <<>>
    OBVIOUS
  <1>1. SlotRefs(o, r) = <<>>
    <2>1. SlotRefs(o, r) = ValueRefs(o.slots.setData, r) BY JsSMT DEF SlotRefs, PlainClasses
    <2> QED BY <2>1, JsPlainRefs DEF JsBareObject
  <1>2. OwnKeysOf(o) = <<>>
    <2>1. SortInts(DOMAIN o.props \ {NamedBucket}) = <<>>
      <3>1. DOMAIN o.props \ {NamedBucket} = {} OBVIOUS
      <3>2. JsDomain_SortInts({}) BY Zenon, JsEnter_SortInts DEF JsPremise_SortInts
      <3> QED BY <3>1, <3>2, JsUnfold_SortInts DEF JsBody_SortInts
    <2>2. OwnIndexKeys(o) = <<>> BY <2>1, JsNoneFolded DEF OwnIndexKeys, ConcatMap
    <2>3. SelectSeq(o.keys, IsString) = <<>> /\ SelectSeq(o.keys, IsSymbol) = <<>> OBVIOUS
    <2> QED BY <2>2, <2>3, JsNoneFolded DEF OwnKeysOf
  <1>3. ObjectRefs(o, r) = MaybeRef(o.proto, r) \o FoldLeftSeq(<<>>) \o FoldLeftSeq(<<>>) \o SlotRefs(o, r)
    BY <1>2 DEF ObjectRefs, ConcatMap, JsBareObject
  <1> QED BY <1>1, <1>3, JsNoneFolded DEF JsBareObject
LEMMA JsSetCanonical == \A S : \A e \in Seq(S) : \A o, r, number :
    /\ JsBareObject(o, r, number) /\ (\A v \in S : v.type # "object") /\ Empty \notin S
    /\ o.class = "set" /\ o.props = <<>> /\ o.slots = [setData |-> e]
    => RenameObject(o, number, r) = o
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW o, NEW r, NEW number, JsBareObject(o, r, number), \A v \in S : v.type # "object",
                      Empty \notin S, o.class = "set", o.props = <<>>, o.slots = [setData |-> e]
      PROVE RenameObject(o, number, r) = o
    OBVIOUS
  <1>1. RenameSlots(o, number, r) = o.slots
    <2>1. RenameSlots(o, number, r) = [setData |-> RenameValues(SelectSeq(e, LAMBDA x : x # Empty), number, r)]
      BY JsSMT DEF RenameSlots, PlainClasses
    <2>2. SelectSeq(e, LAMBDA x : x # Empty) = e BY JsHeldAll
    <2>3. RenameValues(e, number, r) = e BY JsPlainRenamed DEF JsBareObject
    <2> QED BY <2>1, <2>2, <2>3
  <1>2. JsRenamedProps(<<>>, number, r) = <<>>
    <2>1. DOMAIN <<>> = {} OBVIOUS
    <2>2. {c \in DOMAIN <<>> : DOMAIN <<>>[c] # {}} = {} OBVIOUS
    <2> QED BY <2>1, <2>2 DEF JsRenamedProps
  <1> QED BY <1>1, <1>2, JsBareRenamed`;

/** Lemmas that an array object of values refers to no object and that no renumbering changes it. */
export const CANONICAL_ARRAY_LEMMAS = String.raw`LEMMA JsSortedRange == \A n \in Nat : \A a \in Nat :
    JsDomain_SortInts(a..(a + n - 1)) /\ SortInts(a..(a + n - 1)) \in Seq(a..(a + n - 1))
  <1> DEFINE P(n) == \A a \in Nat : JsDomain_SortInts(a..(a + n - 1)) /\ SortInts(a..(a + n - 1)) \in Seq(a..(a + n - 1))
  <1>1. P(0)
    <2> SUFFICES ASSUME NEW a \in Nat PROVE JsDomain_SortInts(a..(a + 0 - 1)) /\ SortInts(a..(a + 0 - 1)) \in Seq(a..(a + 0 - 1)) OBVIOUS
    <2>1. a..(a + 0 - 1) = {} OBVIOUS
    <2>2. JsDomain_SortInts({}) BY Zenon, JsEnter_SortInts DEF JsPremise_SortInts
    <2>3. SortInts({}) = <<>> BY <2>2, JsUnfold_SortInts DEF JsBody_SortInts
    <2> QED BY <2>1, <2>2, <2>3
  <1>2. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW a \in Nat PROVE JsDomain_SortInts(a..(a + (n + 1) - 1)) /\ SortInts(a..(a + (n + 1) - 1)) \in Seq(a..(a + (n + 1) - 1)) OBVIOUS
    <2> DEFINE D == a..(a + (n + 1) - 1)
               R == (a + 1)..((a + 1) + n - 1)
    <2>1. D # {} /\ a \in D /\ D \ {a} = R /\ R \subseteq D OBVIOUS
    <2>2. (CHOOSE x \in D : \A y \in D : x <= y) = a
      <3>1. \A x : (x \in D /\ \A y \in D : x <= y) <=> x = a BY Isa
      <3> QED BY <3>1, Zenon
    <2>3. JsDomain_SortInts(R) /\ SortInts(R) \in Seq(R) BY <1>2
    <2> HIDE DEF D, R
    <2>4. JsDomain_SortInts(D) BY Zenon, <2>1, <2>2, <2>3, JsEnter_SortInts DEF JsPremise_SortInts
    <2>5. SortInts(D) = <<a>> \o SortInts(R) BY Zenon, <2>1, <2>2, <2>4, JsUnfold_SortInts DEF JsBody_SortInts
    <2>6. SortInts(R) \in Seq(D) /\ <<a>> \in Seq(D) BY <2>1, <2>3
    <2> QED BY <2>4, <2>5, <2>6 DEF D
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1> QED BY <1>3 DEF P
LEMMA JsBucketKeys == \A bucket, b : BucketIndexKeys(bucket, b) \in Seq(DOMAIN bucket)
  <1> TAKE bucket, b
  <1> DEFINE JsPrefix == IF b = 0 THEN <<>> ELSE NumToString(NumFromInt(b))
             JsName(i) == Str(IF b = 0 /\ i <= 10 THEN <<47 + i>> ELSE JsPrefix \o <<48 + ((i - 1) \div 10), 48 + ((i - 1) % 10)>>)
             JsNames == {JsName(i) : i \in 1..100}
             JsAll == [i \in 1..100 |-> JsName(i)]
             JsHeld == SelectSeq(JsAll, LAMBDA k : k \in DOMAIN bucket)
  <1>1. BucketIndexKeys(bucket, b) = JsHeld BY DEF BucketIndexKeys
  <1>2. JsAll \in Seq(JsNames)
    <2>1. \A i \in 1..100 : JsName(i) \in JsNames OBVIOUS
    <2> HIDE DEF JsName, JsNames
    <2> QED BY <2>1, IsASeq
  <1>3. JsHeld \in Seq(JsNames) /\ \A i \in DOMAIN JsHeld : JsHeld[i] \in DOMAIN bucket
    <2> HIDE DEF JsAll, JsNames
    <2> QED BY JsSMT, <1>2
  <1> HIDE DEF JsHeld, JsNames
  <1>4. JsHeld = [i \in 1..Len(JsHeld) |-> JsHeld[i]] /\ Len(JsHeld) \in Nat /\ DOMAIN JsHeld = 1..Len(JsHeld) BY <1>3
  <1>5. [i \in 1..Len(JsHeld) |-> JsHeld[i]] \in Seq(DOMAIN bucket) BY <1>3, <1>4, IsASeq
  <1> QED BY <1>1, <1>4, <1>5
JsHeldKeys(e, k) == {k} \cup UNION {DOMAIN JsBucket(e, b) : b \in JsBuckets(e)}
LEMMA JsArrayKeys == \A o, e, n, k : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ o.keys = <<k>> => OwnKeysOf(o) \in Seq(JsHeldKeys(e, k))
  <1> SUFFICES ASSUME NEW o, NEW e, NEW n, NEW k, JsLength(e), o.props = JsArrayProps(e, n), o.keys = <<k>>
      PROVE OwnKeysOf(o) \in Seq(JsHeldKeys(e, k))
    OBVIOUS
  <1> DEFINE B == JsBuckets(e)
             K == JsHeldKeys(e, k)
             q == SortInts(B)
             g == [i \in DOMAIN q |-> BucketIndexKeys(o.props[q[i]], q[i])]
  <1>1. B \subseteq Nat BY DEF JsBuckets, JsLength
  <1>2. DOMAIN o.props \ {NamedBucket} = B BY <1>1 DEF JsArrayProps, NamedBucket
  <1>3. q \in Seq(B)
    <2> DEFINE m == IF Len(e) = 0 THEN 0 ELSE ((Len(e) - 1) \div 100) + 1
    <2>1. m \in Nat /\ B = 0..(0 + m - 1) BY DEF JsBuckets, JsLength
    <2> HIDE DEF m, B
    <2>2. 0 \in Nat OBVIOUS
    <2>3. SortInts(0..(0 + m - 1)) \in Seq(0..(0 + m - 1)) BY <2>1, <2>2, JsSortedRange
    <2> QED BY <2>1, <2>3
  <1>4. \A b \in B : BucketIndexKeys(o.props[b], b) \in Seq(K)
    <2> SUFFICES ASSUME NEW b \in B PROVE BucketIndexKeys(o.props[b], b) \in Seq(K) OBVIOUS
    <2>1. o.props[b] = JsBucket(e, b) BY <1>1 DEF JsArrayProps
    <2>2. DOMAIN JsBucket(e, b) \subseteq K BY Zenon DEF JsHeldKeys
    <2>3. BucketIndexKeys(o.props[b], b) \in Seq(DOMAIN JsBucket(e, b)) BY <2>1, JsBucketKeys
    <2> QED
      <3> HIDE DEF K
      <3> QED BY <2>2, <2>3
  <1>5. OwnIndexKeys(o) \in Seq(K)
    <2>1. g \in Seq(Seq(K))
      <3> HIDE DEF B, K, q
      <3>1. DOMAIN q = 1..Len(q) /\ Len(q) \in Nat /\ \A i \in 1..Len(q) : q[i] \in B BY <1>3
      <3>2. [i \in 1..Len(q) |-> BucketIndexKeys(o.props[q[i]], q[i])] \in Seq(Seq(K)) BY <1>4, <3>1, IsASeq
      <3> QED BY <3>1, <3>2
    <2>2. OwnIndexKeys(o) = FoldLeftSeq(g) BY <1>2 DEF OwnIndexKeys, ConcatMap
    <2> HIDE DEF g, K
    <2> QED BY <2>1, <2>2, JsFolded
  <1>6. k \in K BY DEF JsHeldKeys
  <1>7. SelectSeq(o.keys, IsString) \in Seq(K) /\ SelectSeq(o.keys, IsSymbol) \in Seq(K)
    <2> HIDE DEF K
    <2>1. <<k>> \in Seq(K) BY <1>6
    <2> QED BY <2>1
  <1> HIDE DEF K
  <1>8. (OwnIndexKeys(o) \o SelectSeq(o.keys, IsString)) \o SelectSeq(o.keys, IsSymbol) \in Seq(K) BY <1>5, <1>7
  <1> QED BY <1>8 DEF OwnKeysOf, K
LEMMA JsBucketEntry == \A e, b, x : JsLength(e) /\ b \in JsBuckets(e) /\ x \in DOMAIN JsBucket(e, b) =>
    PropBucket(x) = b /\ \E i \in 1..Len(e) : JsBucket(e, b)[x] = DataDesc(e[i], TRUE, TRUE, TRUE)
  <1> SUFFICES ASSUME NEW e, NEW b, NEW x, JsLength(e), b \in JsBuckets(e), x \in DOMAIN JsBucket(e, b)
      PROVE PropBucket(x) = b /\ \E i \in 1..Len(e) : JsBucket(e, b)[x] = DataDesc(e[i], TRUE, TRUE, TRUE)
    OBVIOUS
  <1>1. PICK j \in IntegerMax(b * 100, 0)..IntegerMin(b * 100 + 99, Len(e) - 1) : x = Str(NumToString(NumFromInt(j)))
    BY Zenon DEF JsBucket
  <1>2. j \in 0..65535 /\ j \div 100 = b /\ j + 1 \in 1..Len(e) BY <1>1 DEF JsBuckets, JsLength, IntegerMax, IntegerMin
  <1>3. x = JsKey(j) BY <1>1, <1>2, JsIndexKeys DEF JsKey, JsDigits, Str
  <1>4. PropBucket(x) = b BY <1>2, <1>3, JsIndexKeys
  <1>5. UnitsValue(x.value) = j BY <1>2, <1>3, JsIndexKeys DEF JsKey
  <1>6. JsBucket(e, b)[x] = DataDesc(e[UnitsValue(x.value) + 1], TRUE, TRUE, TRUE) BY Zenon DEF JsBucket
  <1> QED BY <1>2, <1>4, <1>5, <1>6
LEMMA JsDataKept == \A v, number, r : v.type # "object" /\ r.clocks = FALSE =>
    /\ DescriptorRefs(DataDesc(v, TRUE, TRUE, TRUE), r) = <<>>
    /\ RenameDescriptor(DataDesc(v, TRUE, TRUE, TRUE), number, r) = DataDesc(v, TRUE, TRUE, TRUE)
  <1> SUFFICES ASSUME NEW v, NEW number, NEW r, v.type # "object", r.clocks = FALSE
      PROVE /\ DescriptorRefs(DataDesc(v, TRUE, TRUE, TRUE), r) = <<>>
            /\ RenameDescriptor(DataDesc(v, TRUE, TRUE, TRUE), number, r) = DataDesc(v, TRUE, TRUE, TRUE)
    OBVIOUS
  <1>1. MaybeRef(v, r) = <<>> /\ RenameMaybe(v, number, r) = v BY JsPlainKept
  <1>2. MaybeRef(Absent, r) = <<>> /\ RenameMaybe(Absent, number, r) = Absent BY DEF MaybeRef, RenameMaybe
  <1>3. DescriptorRefs(DataDesc(v, TRUE, TRUE, TRUE), r) = (<<>> \o <<>>) \o <<>> BY <1>1, <1>2 DEF DescriptorRefs, DataDesc
  <1> QED BY <1>1, <1>2, <1>3, JsNoneFolded DEF RenameDescriptor, DataDesc
LEMMA JsArrayRefs == \A S : \A e \in Seq(S) : \A o, r, number, n, k :
    /\ JsBareObject(o, r, number) /\ (\A v \in S : v.type # "object") /\ JsLength(e)
    /\ o.class = "array" /\ o.props = JsArrayProps(e, n) /\ o.keys = <<k>> /\ PropBucket(k) = -1
    /\ DescriptorRefs(n[k], r) = <<>> /\ DOMAIN o.slots \cap {"initializers", "trace"} = {}
    => ObjectRefs(o, r) = <<>>
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW o, NEW r, NEW number, NEW n, NEW k,
                      JsBareObject(o, r, number), \A v \in S : v.type # "object", JsLength(e),
                      o.class = "array", o.props = JsArrayProps(e, n), o.keys = <<k>>, PropBucket(k) = -1,
                      DescriptorRefs(n[k], r) = <<>>, DOMAIN o.slots \cap {"initializers", "trace"} = {}
      PROVE ObjectRefs(o, r) = <<>>
    OBVIOUS
  <1> DEFINE K == JsHeldKeys(e, k)
             q == OwnKeysOf(o)
             f == [i \in DOMAIN q |-> DescriptorRefs(o.props[PropBucket(q[i])][q[i]], r)]
  <1>1. q \in Seq(K) BY JsArrayKeys
  <1>2. ASSUME NEW x \in K PROVE DescriptorRefs(o.props[PropBucket(x)][x], r) = <<>>
    <2>1. CASE x = k BY <2>1, JsArrayNamed
    <2>2. CASE x # k
      <3>1. PICK b \in JsBuckets(e) : x \in DOMAIN JsBucket(e, b) BY Zenon, <2>2 DEF JsHeldKeys
      <3>2. PICK i \in 1..Len(e) : JsBucket(e, b)[x] = DataDesc(e[i], TRUE, TRUE, TRUE) BY <3>1, JsBucketEntry
      <3>3. PropBucket(x) = b BY <3>1, JsBucketEntry
      <3>4. b # -1 /\ o.props[b] = JsBucket(e, b) BY <3>1 DEF JsArrayProps, JsBuckets, JsLength
      <3>5. e[i].type # "object" OBVIOUS
      <3> QED BY Isa, <3>2, <3>3, <3>4, <3>5, JsDataKept DEF JsBareObject
    <2> QED BY <2>1, <2>2
  <1>3. DOMAIN q = 1..Len(q) /\ Len(q) \in Nat
    <2> HIDE DEF q, K
    <2> QED BY <1>1
  <1>4. \A i \in 1..Len(q) : f[i] = <<>>
    <2> HIDE DEF q, K
    <2> QED BY <1>1, <1>2, <1>3
  <1>5. f \in Seq(Seq({}))
    <2> HIDE DEF q
    <2> QED BY <1>3, <1>4
  <1>6. FoldLeftSeq(f) = <<>>
    <2> HIDE DEF f, q
    <2> QED BY <1>5, JsFoldedEmpty
  <1>7. SlotRefs(o, r) = <<>> BY JsSMT DEF SlotRefs, PlainClasses
  <1>8. ObjectRefs(o, r) = MaybeRef(o.proto, r) \o FoldLeftSeq(f) \o FoldLeftSeq(<<>>) \o SlotRefs(o, r)
    BY DEF ObjectRefs, ConcatMap, JsBareObject
  <1> QED BY <1>6, <1>7, <1>8, JsNoneFolded DEF JsBareObject
LEMMA JsArrayCanonical == \A S : \A e \in Seq(S) : \A o, r, number, n, k :
    /\ JsBareObject(o, r, number) /\ (\A v \in S : v.type # "object") /\ JsLength(e)
    /\ o.class = "array" /\ o.props = JsArrayProps(e, n) /\ DOMAIN n = {k} /\ n = [jsKey \in {k} |-> n[k]]
    /\ RenameDescriptor(n[k], number, r) = n[k] /\ DOMAIN o.slots \cap {"initializers", "trace"} = {}
    => RenameObject(o, number, r) = o
  <1> SUFFICES ASSUME NEW S, NEW e \in Seq(S), NEW o, NEW r, NEW number, NEW n, NEW k,
                      JsBareObject(o, r, number), \A v \in S : v.type # "object", JsLength(e),
                      o.class = "array", o.props = JsArrayProps(e, n), DOMAIN n = {k}, n = [jsKey \in {k} |-> n[k]],
                      RenameDescriptor(n[k], number, r) = n[k], DOMAIN o.slots \cap {"initializers", "trace"} = {}
      PROVE RenameObject(o, number, r) = o
    OBVIOUS
  <1> DEFINE p == JsArrayProps(e, n)
             D == {-1} \cup JsBuckets(e)
             JsRenamed(b) == [x \in DOMAIN p[b] |-> RenameDescriptor(p[b][x], number, r)]
  <1>1. DOMAIN p = D /\ p = [b \in D |-> p[b]] BY DEF JsArrayProps
  <1>2. ASSUME NEW b \in D PROVE DOMAIN p[b] # {} /\ JsRenamed(b) = p[b]
    <2>1. CASE b = -1
      <3>1. p[b] = n BY <2>1, JsArrayNamed
      <3> HIDE DEF p
      <3> QED BY <3>1
    <2>2. CASE b # -1
      <3>1. b \in JsBuckets(e) /\ p[b] = JsBucket(e, b) BY <2>2 DEF JsArrayProps
      <3>2. DOMAIN p[b] # {}
        <4>1. b * 100 \in IntegerMax(b * 100, 0)..IntegerMin(b * 100 + 99, Len(e) - 1) BY <3>1 DEF JsBuckets, JsLength, IntegerMax, IntegerMin
        <4>2. Str(NumToString(NumFromInt(b * 100))) \in DOMAIN JsBucket(e, b) BY Zenon, <4>1 DEF JsBucket
        <4> QED BY <3>1, <4>2
      <3>3. \A x \in DOMAIN p[b] : RenameDescriptor(p[b][x], number, r) = p[b][x]
        <4> SUFFICES ASSUME NEW x \in DOMAIN p[b] PROVE RenameDescriptor(p[b][x], number, r) = p[b][x] OBVIOUS
        <4>1. PICK i \in 1..Len(e) : JsBucket(e, b)[x] = DataDesc(e[i], TRUE, TRUE, TRUE) BY <3>1, JsBucketEntry
        <4>2. e[i].type # "object" OBVIOUS
        <4> QED BY <3>1, <4>1, <4>2, JsDataKept DEF JsBareObject
      <3>4. p[b] = [x \in DOMAIN p[b] |-> p[b][x]] BY <3>1 DEF JsBucket
      <3> HIDE DEF p
      <3> QED BY <3>2, <3>3, <3>4
    <2> QED BY <2>1, <2>2
  <1>3. JsRenamedProps(p, number, r) = p
    <2> HIDE DEF p, D
    <2>1. {c \in DOMAIN p : DOMAIN p[c] # {}} = D BY <1>1, <1>2
    <2> QED BY <1>1, <1>2, <2>1 DEF JsRenamedProps
  <1>4. RenameSlots(o, number, r) = o.slots BY JsSMT DEF RenameSlots, PlainClasses
  <1> QED BY <1>3, <1>4, JsBareRenamed`;

const summarizeObject = (tracer: Tracer, isRefs: boolean, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const object = args[0];
  const properties = getProperties(symbols, object);
  const slots = getRecordField(object, "slots");
  const elements =
    properties === undefined
      ? slots !== undefined && getRecordField(object, "class") === "set"
        ? getRecordField(slots, "setData")
        : undefined
      : properties.elements;
  const sequence = elements === undefined ? undefined : getSymbolic(symbols, elements);
  if (elements === undefined || sequence?.kind !== "Sequence" || !isPlainSequence(sequence)) {
    return undefined;
  }
  const member = `${sequence.set}Member`;
  const hidden = new Map([
    [ARRAY, object],
    [REALM, args[isRefs ? 1 : 2]],
    [NUMBERING, isRefs ? createTuple([]) : args[1]],
  ]);
  const given = [
    createPremise(() => `JsBareObject(${ARRAY}, ${REALM}, ${NUMBERING})`, {
      definitions: [...hidden.keys(), "JsBareObject", ...REFERENCE_DEFINITIONS],
    }),
    createElementsPremise(elements, sequence.set, getSequenceLength(sequence)),
  ];
  if (properties === undefined) {
    given.push(
      createPremise(
        (writeTerm) =>
          `${ARRAY}.class = "set" /\\ ${ARRAY}.props = <<>> /\\ ${ARRAY}.keys = <<>> /\\ ${ARRAY}.slots = [setData |-> ${writeTerm(elements)}]`,
      ),
      createPremise(() => `Empty \\notin ${sequence.set}`, { lemmas: [member, EMPTY_FACT] }),
    );
  } else {
    const keys = getSequenceElements(applyFunction(object, "keys"));
    if (keys?.length !== 1) return undefined;
    const key = keys[0];
    const length = getSequenceLength(sequence);
    assumeRange(symbols, createLinear(symbols, length), LENGTHS, getIntervalTerm(LENGTHS));
    hidden.set(KEY, key);
    hidden.set(NAMED, properties.named);
    given.push(
      createLengthPremise(elements),
      createPremise(
        (writeTerm) => `${ARRAY}.props = JsArrayProps(${writeTerm(elements)}, ${NAMED})`,
      ),
      createPremise(
        () =>
          `${ARRAY}.class = "array" /\\ ${ARRAY}.keys = <<${KEY}>> /\\ DOMAIN ${ARRAY}.slots \\cap {"initializers", "trace"} = {}`,
      ),
      createPremise(() => `PropBucket(${KEY}) = ${NAMED_BUCKET}`, {
        facts: [`PropBucket(${formatValue(key)}) = ${NAMED_BUCKET}`],
      }),
      createPremise(
        () =>
          `DOMAIN ${NAMED} = {${KEY}} /\\ ${NAMED} = [jsKey \\in {${KEY}} |-> ${NAMED}[${KEY}]]`,
        { unfolded: [properties.named] },
      ),
      createPremise(
        () =>
          isRefs
            ? `DescriptorRefs(${NAMED}[${KEY}], ${REALM}) = <<>>`
            : `RenameDescriptor(${NAMED}[${KEY}], ${NUMBERING}, ${REALM}) = ${NAMED}[${KEY}]`,
        {
          unfolded: [properties.named],
          lemmas: ["JsNoneFolded"],
          definitions: ["DescriptorRefs", "RenameDescriptor", ...REFERENCE_DEFINITIONS],
        },
      ),
    );
  }
  return createSummary(isRefs ? createTuple([]) : object, {
    application: {
      names: [
        `Js${properties === undefined ? "Set" : "Array"}${isRefs ? "Refs" : "Canonical"}`,
        `${sequence.set}Plain`,
      ],
      finishing: undefined,
      hidden,
      given,
      write: () =>
        isRefs
          ? `ObjectRefs(${ARRAY}, ${REALM}) = <<>>`
          : `RenameObject(${ARRAY}, ${NUMBERING}, ${REALM}) = ${ARRAY}`,
      unfolded: [],
    },
  });
};

/** Gives the calls of a state's canonical form that walk an object over a symbolic sequence of values their values. */
export const summarizeCanonical: Summarize = (tracer, operator, args) =>
  operator === "ObjectRefs" || operator === "RenameObject"
    ? summarizeObject(tracer, operator === "ObjectRefs", args)
    : undefined;
