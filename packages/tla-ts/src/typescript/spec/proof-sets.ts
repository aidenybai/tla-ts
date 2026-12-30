import { TlaTypeScriptError } from "../../errors";
import { applyFunction, createRecord, createTuple, type Value } from "../../values";
import {
  createElementsPremise,
  createPremise,
  createSummary,
  isPlainSequence,
  PROPERTY,
} from "./proof-arrays";
import { getInteger } from "./proof-shapes";
import {
  createBooleanSymbol,
  createInteger,
  EVERY_INTEGER,
  findLinear,
  getLinearText,
  getSequenceLength,
  getSymbolic,
  getTruth,
  isSameValue,
} from "./proof-symbols";
import { getRecordField } from "./proof-terms";
import { evaluateApart, type Summarize, type TracedCall, type Tracer } from "./proof-trace";

const NUMBERS = "JsInts";
const REFERENCE = "jsReference";
/** What the name of a lemma that JS.tla lowers a Set to its elements starts with. */
export const LOWERED_SET = "JsLoweredSet_";
/** The definitions that the lemmas of keys unfold, which a proof slice keeps. */
export const KEY_DEFINITIONS = [
  "KeyIndex",
  "KeyIndexFrom",
  "SameValueZero",
  "HostValueIn",
  "NumSameValueZero",
  "NumIsZero",
];
/** The definitions that the lemmas of lowered Sets unfold, which a proof slice keeps. */
export const LOWERED_SET_DEFINITIONS = [
  "NormalObject",
  "MakeObject",
  "Intrinsic",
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

/** Whether a sequence of numbers holds an integer, and where JS.tla finds it. */
export const KEY_OPERATORS = String.raw`JsHas(s, i) == \E j \in 1..Len(s) : s[j].value.i = i
JsKeyAt(s, i) == KeyIndex(s, JsInt(i))`;

/** Lemmas of where JS.tla finds a number in a sequence of numbers. */
export const KEY_LEMMAS = String.raw`LEMMA JsKeyFound == \A s \in Seq(JsInts), i \in JsIntRange :
    /\ KeyIndex(s, JsInt(i)) \in 0..Len(s)
    /\ KeyIndex(s, JsInt(i)) # 0 <=> JsHas(s, i)
  <1> TAKE s \in Seq(JsInts), i \in JsIntRange
  <1> DEFINE v == JsInt(i)
             last == Len(s) + 1
             F(k) == KeyIndexFrom(s, v, k)
             Ok(k) == /\ JsDomain_KeyIndexFrom(s, v, k)
                      /\ F(k) \in 0..Len(s)
                      /\ F(k) # 0 <=> \E j \in k..Len(s) : s[j].value.i = i
             P(n) == \A k \in 1..last : last - k = n => Ok(k)
  <1>1. Len(s) \in Nat OBVIOUS
  <1>2. ASSUME NEW j \in 1..Len(s) PROVE s[j] # Empty /\ (SameValueZero(s[j], v) <=> s[j].value.i = i)
    <2>1. s[j] = [type |-> "number", value |-> [e |-> 0, i |-> s[j].value.i, k |-> "int", m |-> <<>>, neg |-> (s[j].value.i < 0)]]
      BY JsIntsElement
    <2>2. s[j].value.i \in JsIntRange BY JsIntsElement
    <2>3. s[j] # Empty BY <2>1, JsModelValue_Empty
    <2> DEFINE n(k) == [e |-> 0, i |-> k, k |-> "int", m |-> <<>>, neg |-> (k < 0)]
    <2>4. s[j].type = "number" /\ v.type = "number" /\ s[j].value = n(s[j].value.i) /\ v.value = n(i)
      <3>1. v = [type |-> "number", value |-> n(i)] BY Zenon DEF JsInt
      <3>2. s[j] = [type |-> "number", value |-> n(s[j].value.i)] BY Zenon, <2>1
      <3> HIDE DEF n, v
      <3> QED BY SMT, <3>1, <3>2
    <2>5. \A k \in JsIntRange : n(k).i = k /\ (NumIsZero(n(k)) <=> k = 0) BY SMT DEF NumIsZero
    <2> HIDE DEF n, v
    <2>6. NumSameValueZero(n(s[j].value.i), n(i)) <=> s[j].value.i = i BY <2>2, <2>5 DEF NumSameValueZero
    <2>7. SameValueZero(s[j], v) = NumSameValueZero(s[j].value, v.value)
      <3>1. "host" \notin DOMAIN s[j] BY SMT, <2>1
      <3>2. "host" \notin DOMAIN v BY SMT DEF v, JsInt
      <3>3. ~HostValueIn(<<s[j], v>>) BY SMT, <3>1, <3>2 DEF HostValueIn
      <3> QED BY Zenon, <2>4, <3>3 DEF SameValueZero
    <2>8. NumSameValueZero(s[j].value, v.value) = NumSameValueZero(n(s[j].value.i), n(i)) BY Zenon, <2>4
    <2>9. SameValueZero(s[j], v) <=> s[j].value.i = i BY Zenon, <2>6, <2>7, <2>8
    <2> QED BY <2>3, <2>9
  <1> HIDE DEF v
  <1>3. P(0)
    <2> SUFFICES Ok(last) BY <1>1
    <2>1. JsPremise_KeyIndexFrom(s, v, last) BY SMT, <1>1 DEF JsPremise_KeyIndexFrom
    <2>2. JsDomain_KeyIndexFrom(s, v, last) BY <2>1, JsEnter_KeyIndexFrom
    <2>3. JsBody_KeyIndexFrom(s, v, last) = 0 BY SMT, <1>1 DEF JsBody_KeyIndexFrom
    <2> QED BY <1>1, <2>2, <2>3, JsUnfold_KeyIndexFrom
  <1>4. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW k \in 1..last, last - k = n + 1 PROVE Ok(k) OBVIOUS
    <2>1. k \in 1..Len(s) /\ k + 1 \in 1..last /\ last - (k + 1) = n BY <1>1
    <2>2. Ok(k + 1) BY <1>4, <2>1
    <2>3. JsPremise_KeyIndexFrom(s, v, k) BY SMT, <2>2 DEF JsPremise_KeyIndexFrom
    <2>4. JsDomain_KeyIndexFrom(s, v, k) BY <2>3, JsEnter_KeyIndexFrom
    <2>5. JsBody_KeyIndexFrom(s, v, k) = IF s[k].value.i = i THEN k ELSE F(k + 1)
      BY SMT, <1>1, <1>2, <2>1 DEF JsBody_KeyIndexFrom
    <2>6. F(k) = IF s[k].value.i = i THEN k ELSE F(k + 1) BY <2>4, <2>5, JsUnfold_KeyIndexFrom
    <2>7. (\E j \in k..Len(s) : s[j].value.i = i) <=> s[k].value.i = i \/ \E j \in (k + 1)..Len(s) : s[j].value.i = i
      BY <1>1, <2>1
    <2> HIDE DEF F
    <2> QED BY SMT, <1>1, <2>1, <2>2, <2>4, <2>6, <2>7
  <1> HIDE DEF P
  <1>5. \A n \in Nat : P(n) BY <1>3, <1>4, NatInduction, Isa
  <1>6. Ok(1) BY <1>1, <1>5 DEF P
  <1>7. KeyIndex(s, v) = F(1) BY DEF KeyIndex
  <1> QED BY <1>6, <1>7 DEF v, JsHas
LEMMA JsKeyHeld == \A s \in Seq(JsInts), i \in JsIntRange : JsHas(s, i) => JsKeyAt(s, i) \in 1..Len(s)
  <1> TAKE s \in Seq(JsInts), i \in JsIntRange
  <1>1. KeyIndex(s, JsInt(i)) \in 0..Len(s) /\ (KeyIndex(s, JsInt(i)) # 0 <=> JsHas(s, i)) BY Zenon, JsKeyFound
  <1>2. Len(s) \in Nat OBVIOUS
  <1> QED BY <1>1, <1>2 DEF JsKeyAt
LEMMA JsKeyIs == \A s, i, v : v = JsInt(i) => KeyIndex(s, v) = JsKeyAt(s, i)
  BY Zenon DEF JsKeyAt
LEMMA JsKeyFree == \A s \in Seq(JsInts), i \in JsIntRange : ~JsHas(s, i) => KeyIndex(s, JsInt(i)) = 0
  BY Zenon, JsKeyFound
LEMMA JsHasNone == \A i : ~JsHas(<<>>, i)
  BY DEF JsHas
LEMMA JsHasNext == \A i : \A s \in Seq(JsInts), x \in JsInts : JsHas(s \o <<x>>, i) <=> JsHas(s, i) \/ x.value.i = i
  <1> TAKE i
  <1> TAKE s \in Seq(JsInts), x \in JsInts
  <1> DEFINE t == s \o <<x>>
  <1>1. Len(s) \in Nat /\ Len(t) = Len(s) + 1 /\ t[Len(s) + 1] = x /\ \A k \in 1..Len(s) : t[k] = s[k] OBVIOUS
  <1> HIDE DEF t
  <1>2. JsHas(t, i) <=> JsHas(s, i) \/ x.value.i = i BY <1>1 DEF JsHas
  <1> QED BY <1>2 DEF t`;

/** The Set objects that JS.tla lowers, over their elements and prototype. */
export const LOWERED_SETS = 'JsSetObject(e, p) == MakeObject(p, "set", [setData |-> e])';

/** The lemma that JS.tla lowers a Set whose elements are in set, which hold no objects, to those elements. */
export const writeLoweredSetLemma = (set: string) => {
  const given = String.raw`O(s, r) = JsSetObject(e, Intrinsic(s, "SetPrototype")) /\ depth \in 0..64 /\ r.type = "object" /\ "host" \notin DOMAIN r`;
  const goal = `[ids |-> <<r.id>>, v |-> [elems |-> e, type |-> "lset"]]`;
  return String.raw`LEMMA ${LOWERED_SET}Kept_${set} == \A e \in Seq(${set}) : SelectSeq(e, LAMBDA x : x # Empty) = e
  <1> TAKE e \in Seq(${set})
  <1> DEFINE K(q) == SelectSeq(q, LAMBDA x : x # Empty)
             P(n) == n <= Len(e) => K(SubSeq(e, 1, n)) = SubSeq(e, 1, n)
  <1>1. ASSUME NEW x \in ${set} PROVE x # Empty BY ${set}Member, JsModelValue_Empty
  <1>2. P(0)
    <2>1. SubSeq(e, 1, 0) = <<>> OBVIOUS
    <2> QED BY <2>1
  <1>3. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME n + 1 <= Len(e) PROVE K(SubSeq(e, 1, n + 1)) = SubSeq(e, 1, n + 1) OBVIOUS
    <2>1. SubSeq(e, 1, n + 1) = Append(SubSeq(e, 1, n), e[n + 1]) OBVIOUS
    <2>2. e[n + 1] \in ${set} /\ n <= Len(e) OBVIOUS
    <2>3. K(Append(SubSeq(e, 1, n), e[n + 1])) = Append(K(SubSeq(e, 1, n)), e[n + 1]) BY <1>1, <2>2
    <2> QED BY <1>3, <2>1, <2>2, <2>3
  <1> HIDE DEF P
  <1>4. \A n \in Nat : P(n) BY <1>2, <1>3, NatInduction, Isa
  <1>5. Len(e) \in Nat /\ SubSeq(e, 1, Len(e)) = e OBVIOUS
  <1> QED BY <1>4, <1>5 DEF P
LEMMA ${LOWERED_SET}Both_${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => JsDomain_LowerValue(s, r, depth) /\ LowerValue(s, r, depth) = ${goal}
  <1> SUFFICES ASSUME NEW s, NEW r, NEW depth \in 0..64, NEW e \in Seq(${set}), r.type = "object", "host" \notin DOMAIN r,
        O(s, r) = JsSetObject(e, Intrinsic(s, "SetPrototype"))
      PROVE JsDomain_LowerValue(s, r, depth) /\ LowerValue(s, r, depth) = ${goal}
    OBVIOUS
  <1> DEFINE p == Intrinsic(s, "SetPrototype")
             o == [proto |-> p, ext |-> TRUE, props |-> <<>>, keys |-> <<>>, class |-> "set", slots |-> [setData |-> e], privs |-> <<>>]
  <1>1. O(s, r) = o BY DEF JsSetObject, MakeObject
  <1>2. NormalObject(o) = o
    <2>1. [b \in {c \in DOMAIN <<>> : DOMAIN <<>>[c] # {}} |-> <<>>[b]] = <<>>
      <3>1. {c \in DOMAIN <<>> : DOMAIN <<>>[c] # {}} = {} OBVIOUS
      <3> QED BY <3>1, JsEmptyBody
    <2>2. o.props = <<>> /\ o.class = "set" /\ o.slots.setData = e /\ [o EXCEPT !.props = <<>>] = o /\ [o EXCEPT !.slots.setData = e] = o OBVIOUS
    <2> HIDE DEF o
    <2>3. [b \in {c \in DOMAIN o.props : DOMAIN o.props[c] # {}} |-> o.props[b]] = o.props BY <2>1, <2>2
    <2>4. NormalObject(o) = [[o EXCEPT !.props = [b \in {c \in DOMAIN o.props : DOMAIN o.props[c] # {}} |-> o.props[b]]] EXCEPT !.slots.setData = SelectSeq(@, LAMBDA x : x # Empty)]
      BY <2>2 DEF NormalObject
    <2>5. NormalObject(o) = [o EXCEPT !.slots.setData = SelectSeq(@, LAMBDA x : x # Empty)] BY <2>2, <2>3, <2>4
    <2> QED BY <2>2, <2>5, ${LOWERED_SET}Kept_${set}
  <1>3. ~IsRandomValue(r) /\ ~IsHiddenNumber(r) /\ ~IsSymmetric(r) BY DEF IsRandomValue, IsHiddenNumber, IsClock, IsTaskNumber, IsSymmetric
  <1>4. JsDomain_LowerList(s, e, depth + 1) /\ LowerList(s, e, depth + 1) = [vs |-> e, ids |-> <<>>] BY JsLowered_List_${set}
  <1>5. \A j \in DOMAIN e : ~IsSymmetric(e[j])
    <2> SUFFICES ASSUME NEW j \in DOMAIN e PROVE ~IsSymmetric(e[j]) OBVIOUS
    <2>1. e[j] \in ${set} OBVIOUS
    <2>2. e[j].type \in {"number", "boolean"} BY SMT, <2>1, ${set}Member
    <2> QED BY <2>2 DEF IsSymmetric
  <1>6. o = MakeObject(p, "set", [setData |-> o.slots.setData]) /\ o.class = "set" /\ o.slots.setData = e BY DEF MakeObject
  <1>7. {j \in DOMAIN e : IsSymmetric(e[j])} = {} BY <1>5
  <1>8. <<r.id>> \o <<>> = <<r.id>>
    <2>1. <<r.id>> \in Seq({r.id}) /\ <<>> \in Seq({r.id}) OBVIOUS
    <2> QED BY <2>1
  <1> HIDE DEF o, p
  <1>9. JsPremise_LowerValue(s, r, depth) BY <1>1, <1>2, <1>3, <1>4, <1>6, <1>7 DEF JsPremise_LowerValue, p
  <1>10. JsDomain_LowerValue(s, r, depth) BY <1>9, JsEnter_LowerValue
  <1>11. JsBody_LowerValue(s, r, depth) = [ids |-> <<r.id>> \o <<>>, v |-> [elems |-> e, type |-> "lset"]]
    BY <1>1, <1>2, <1>3, <1>4, <1>6, <1>7 DEF JsBody_LowerValue, p
  <1> QED BY <1>8, <1>10, <1>11, JsUnfold_LowerValue
LEMMA ${LOWERED_SET}Finished_${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => JsDomain_LowerValue(s, r, depth)
  BY Zenon, ${LOWERED_SET}Both_${set}
LEMMA ${LOWERED_SET}${set} == \A s, r, depth : \A e \in Seq(${set}) : ${given} => LowerValue(s, r, depth) = ${goal}
  BY Zenon, ${LOWERED_SET}Both_${set}`;
};

/** Whether the lemma called name needs that Empty is no other value. */
export const usesEmpty = (name: string) =>
  name === "JsKeyHeld" ||
  name === "JsKeyFree" ||
  name === "JsSetCanonical" ||
  name.startsWith(LOWERED_SET);

const summarizeKeyIndex = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const sequence = getSymbolic(symbols, args[0]);
  if (sequence?.kind !== "Sequence") return undefined;
  const integer = getInteger(args[1]);
  const linear = integer === undefined ? undefined : findLinear(symbols, integer);
  if (
    sequence.set !== NUMBERS ||
    linear === undefined ||
    sequence.dropped + sequence.added.length > 0
  ) {
    throw new TlaTypeScriptError("tla-ts can't look a key up in a sequence that a step changed");
  }
  const text = getLinearText(linear);
  const has = `JsHas(${sequence.source}, ${text})`;
  const position = `JsKeyAt(${sequence.source}, ${text})`;
  const isHeld = getTruth(symbols, createBooleanSymbol(symbols, has), "whether a Set has a key");
  if (isHeld) {
    const high = (symbols.intervals.get(sequence.size) ?? EVERY_INTEGER).high;
    symbols.intervals.set(position, { low: 1, high });
    symbols.reads.set(position, {
      value: createInteger(symbols, position),
      facts: [`${position} \\in 1..${sequence.size}`],
      intervals: [],
      lemmas: ["JsKeyHeld"],
      definitions: [],
      closed: [],
    });
  }
  const result = isHeld ? createInteger(symbols, position) : 0;
  return createSummary(result, {
    application: {
      names: [isHeld ? "JsKeyIs" : "JsKeyFree"],
      finishing: undefined,
      hidden: new Map([[PROPERTY, args[1]]]),
      given: [
        createElementsPremise(args[0], NUMBERS, getSequenceLength(sequence)),
        createPremise(() => `${text} \\in JsIntRange`, { definitions: ["JsIntRange", "IntLimit"] }),
        createPremise(() => `${PROPERTY} = JsInt(${text})`, { definitions: ["JsInt"] }),
        createPremise(() => (isHeld ? has : `~${has}`)),
      ],
      write: (writeTerm) =>
        `KeyIndex(${writeTerm(args[0])}, ${PROPERTY}) = ${isHeld ? position : "0"}`,
      unfolded: [],
    },
  });
};

const summarizeLoweredSet = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const state = args[0];
  const reference = args[1];
  const depth = args[2];
  if (getRecordField(reference, "type") !== "object") return undefined;
  const calls: TracedCall[] = [];
  const object = evaluateApart(tracer, "O", [state, reference], calls);
  const elements =
    getRecordField(object, "class") === "set"
      ? getRecordField(applyFunction(object, "slots"), "setData")
      : undefined;
  const sequence = elements === undefined ? undefined : getSymbolic(symbols, elements);
  if (elements === undefined || sequence?.kind !== "Sequence") return undefined;
  const prototype = evaluateApart(tracer, "Intrinsic", [state, "SetPrototype"], calls);
  const slots = createRecord([["setData", elements]]);
  if (
    !isPlainSequence(sequence) ||
    typeof depth !== "number" ||
    depth > 64 ||
    !isSameValue(symbols, object, evaluateApart(tracer, "MakeObject", [prototype, "set", slots]))
  ) {
    throw new TlaTypeScriptError("tla-ts can't lower a Set other than one of values");
  }
  return createSummary(
    createRecord([
      [
        "v",
        createRecord([
          ["type", "lset"],
          ["elems", elements],
        ]),
      ],
      ["ids", createTuple([applyFunction(reference, "id")])],
    ]),
    {
      application: {
        names: [`${LOWERED_SET}${sequence.set}`],
        finishing: {
          names: [`${LOWERED_SET}Finished_${sequence.set}`],
          write: (writeTerm) => `JsDomain_LowerValue(${writeTerm(state)}, ${REFERENCE}, ${depth})`,
        },
        hidden: new Map([[REFERENCE, reference]]),
        given: [
          createElementsPremise(elements, sequence.set, getSequenceLength(sequence)),
          createPremise(
            () => `${REFERENCE}.type = "object" /\\ "host" \\notin DOMAIN ${REFERENCE}`,
          ),
          createPremise(
            (writeTerm) =>
              `O(${writeTerm(state)}, ${REFERENCE}) = JsSetObject(${writeTerm(elements)}, Intrinsic(${writeTerm(state)}, "SetPrototype"))`,
            { definitions: ["JsSetObject", "MakeObject"] },
          ),
        ],
        write: (writeTerm) =>
          `LowerValue(${writeTerm(state)}, ${REFERENCE}, ${depth}) = [ids |-> <<${REFERENCE}.id>>, v |-> [elems |-> ${writeTerm(elements)}, type |-> "lset"]]`,
        unfolded: [],
      },
    },
    calls,
  );
};

/** Gives the calls of JS.tla that look a number up in a symbolic sequence, or lower a Set of one, their values. */
export const summarizeSet: Summarize = (tracer, operator, args) => {
  if (operator === "KeyIndex") return summarizeKeyIndex(tracer, args);
  return operator === "LowerValue" ? summarizeLoweredSet(tracer, args) : undefined;
};
