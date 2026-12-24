import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  createFunction,
  createRecord,
  createTuple,
  formatValue,
  getSequenceElements,
  updateFunction,
  type Value,
} from "../../values";
import { ELEMENT_LEMMAS } from "./proof-lemmas";
import { NAMED_BUCKET, readSequence } from "./proof-sequences";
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
  isAtLeastZero,
  type Linear,
  type Symbols,
  type SymbolicProperties,
  type SymbolicSequence,
} from "./proof-symbols";
import { createJsInteger } from "./proof-shapes";
import { getRecordField, isFunction } from "./proof-terms";
import {
  evaluateApart,
  evaluateName,
  type CallLemma,
  type LemmaPremise,
  type Summarize,
  type TracedCall,
  type Tracer,
  type WriteTerm,
} from "./proof-trace";

/** What the name of a lemma that JS.tla's walk over a sequence changes nothing starts with. */
export const MATERIALIZED = "JsMaterialized_";
/** The definitions that the lemmas of array objects unfold, which a proof slice keeps. */
export const ARRAY_DEFINITIONS = [
  "AddIndexProps",
  "HasProp",
  "OrdinaryGetOwnProperty",
  "OwnNamedData",
  "IsDataDescriptor",
  "DataDesc",
  "Bool",
  "True",
  "False",
  "Str",
  "IsString",
  "IntegerMax",
  "IntegerMin",
  "NamedBucket",
  "MaterializeList",
  "MaterializeValue",
];

/** The keys of array indices, and what JS.tla says of them, for check() to check. */
export const INDEX_FACTS = String.raw`JsDigits(i) == NumToString([e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)])
JsKey(i) == [type |-> "string", value |-> JsDigits(i)]
ASSUME JsIndexKeys == \A i \in 0..65535 : NumFromInt(i) = [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)] /\ PropBucket(JsKey(i)) = i \div 100 /\ UnitsValue(JsDigits(i)) = i`;

/** The properties of an array object over a sequence, by bucket. */
export const ARRAY_OPERATORS = String.raw`JsBucket(e, b) ==
  [k \in {Str(NumToString(NumFromInt(j))) : j \in IntegerMax(b * 100, 0)..IntegerMin(b * 100 + 99, Len(e) - 1)} |->
     DataDesc(e[UnitsValue(k.value) + 1], TRUE, TRUE, TRUE)]
JsBuckets(e) == IF Len(e) = 0 THEN {} ELSE 0..((Len(e) - 1) \div 100)
JsArrayProps(e, n) == [b \in {-1} \cup JsBuckets(e) |-> IF b = -1 THEN n ELSE JsBucket(e, b)]
JsLength(e) == Len(e) \in 0..65536`;

/** Lemmas of an array object whose properties are the elements of a sequence and its named ones. */
export const ARRAY_LEMMAS = String.raw`LEMMA JsLengthDescriptor == \A v :
    [jsKey \in {"value", "writable", "get", "set", "enumerable", "configurable"} |->
      IF jsKey = "value" THEN v
      ELSE IF jsKey = "writable" THEN [type |-> "boolean", value |-> TRUE]
      ELSE IF jsKey = "get" THEN Absent
      ELSE IF jsKey = "set" THEN Absent
      ELSE IF jsKey = "enumerable" THEN [type |-> "boolean", value |-> FALSE]
      ELSE [type |-> "boolean", value |-> FALSE]] =
    [configurable |-> [type |-> "boolean", value |-> FALSE], enumerable |-> [type |-> "boolean", value |-> FALSE], get |-> Absent, set |-> Absent,
     value |-> v, writable |-> [type |-> "boolean", value |-> TRUE]]
  BY JsSMT
LEMMA JsArrayNamed == \A e, n, x :
    /\ -1 \in DOMAIN JsArrayProps(e, n)
    /\ JsArrayProps(e, n)[-1] = n
    /\ [JsArrayProps(e, n) EXCEPT ![-1] = x] = JsArrayProps(e, x)
  <1> TAKE e, n, x
  <1> DEFINE D == {-1} \cup JsBuckets(e)
  <1>1. DOMAIN JsArrayProps(e, n) = D /\ -1 \in D /\ JsArrayProps(e, n)[-1] = n BY DEF JsArrayProps
  <1>2. [JsArrayProps(e, n) EXCEPT ![-1] = x] = JsArrayProps(e, x) BY Zenon DEF JsArrayProps
  <1> QED BY <1>1, <1>2
LEMMA JsArrayAdded == \A o, e, n : JsLength(e) /\ o.props = [b \in {-1} |-> n] /\ "props" \in DOMAIN o /\ o = [f \in DOMAIN o |-> o[f]]
      => AddIndexProps(o, e, 1) = [o EXCEPT !.props = JsArrayProps(e, n)]
  <1> SUFFICES ASSUME NEW o, NEW e, JsLength(e), DOMAIN o.props = {-1}, o.props = [b \in DOMAIN o.props |-> o.props[b]],
      "props" \in DOMAIN o, o = [f \in DOMAIN o |-> o[f]]
      PROVE AddIndexProps(o, e, 1) = [o EXCEPT !.props = JsArrayProps(e, o.props[-1])]
    OBVIOUS
  <1>1. CASE Len(e) = 0
    <2>1. JsArrayProps(e, o.props[-1]) = o.props BY Zenon, <1>1 DEF JsArrayProps, JsBuckets
    <2>2. AddIndexProps(o, e, 1) = o BY <1>1 DEF AddIndexProps
    <2>3. [o EXCEPT !.props = o.props] = o OBVIOUS
    <2> QED BY <2>1, <2>2, <2>3
  <1>2. CASE Len(e) # 0
    <2>1. 1 - 1 = 0 /\ 0 \div 100 = 0 /\ ~(0 > Len(e) - 1) /\ JsBuckets(e) = 0..((Len(e) - 1) \div 100)
      BY <1>2 DEF JsLength, JsBuckets
    <2>2. DOMAIN o.props \cup JsBuckets(e) = {-1} \cup JsBuckets(e) /\ -1 \notin JsBuckets(e) BY <2>1
    <2>3. AddIndexProps(o, e, 1) = [o EXCEPT !.props = [b \in DOMAIN o.props \cup JsBuckets(e) |->
             IF b \notin JsBuckets(e) THEN o.props[b]
             ELSE IF b \in DOMAIN o.props THEN JsBucket(e, b) @@ o.props[b]
             ELSE JsBucket(e, b)]]
      BY SMT, <2>1 DEF AddIndexProps, JsBucket
    <2>4. [b \in DOMAIN o.props \cup JsBuckets(e) |->
             IF b \notin JsBuckets(e) THEN o.props[b]
             ELSE IF b \in DOMAIN o.props THEN JsBucket(e, b) @@ o.props[b]
             ELSE JsBucket(e, b)] = JsArrayProps(e, o.props[-1])
      BY <2>2 DEF JsArrayProps
    <2> QED BY <2>3, <2>4
  <1> QED BY <1>1, <1>2
LEMMA JsArrayIndexed == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in 0..(Len(e) - 1) =>
    /\ HasProp(o, JsKey(i)) = TRUE
    /\ OrdinaryGetOwnProperty(o, JsKey(i)) = DataDesc(e[i + 1], TRUE, TRUE, TRUE)
  <1> SUFFICES ASSUME NEW o, NEW e, NEW n, NEW i, JsLength(e), o.props = JsArrayProps(e, n), i \in 0..(Len(e) - 1)
      PROVE /\ HasProp(o, JsKey(i)) = TRUE
            /\ OrdinaryGetOwnProperty(o, JsKey(i)) = DataDesc(e[i + 1], TRUE, TRUE, TRUE)
    OBVIOUS
  <1> DEFINE b == i \div 100
  <1>1. i \in 0..65535 /\ Len(e) # 0 /\ Len(e) \in Int BY DEF JsLength
  <1>2. NumFromInt(i) = [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)] /\ PropBucket(JsKey(i)) = b /\ UnitsValue(JsDigits(i)) = i
    BY <1>1, JsIndexKeys
  <1>3. b \in JsBuckets(e) /\ b # -1 /\ i \in IntegerMax(b * 100, 0)..IntegerMin(b * 100 + 99, Len(e) - 1)
    BY <1>1 DEF JsBuckets, IntegerMax, IntegerMin
  <1>4. JsKey(i) = Str(NumToString(NumFromInt(i))) BY <1>2 DEF JsKey, JsDigits, Str
  <1> HIDE DEF b
  <1>5. b \in DOMAIN o.props /\ o.props[b] = JsBucket(e, b) BY <1>3 DEF JsArrayProps
  <1>6. JsKey(i) \in DOMAIN JsBucket(e, b) /\ JsBucket(e, b)[JsKey(i)] = DataDesc(e[UnitsValue(JsKey(i).value) + 1], TRUE, TRUE, TRUE)
    BY <1>3, <1>4, Zenon DEF JsBucket
  <1>7. JsKey(i).value = JsDigits(i) BY DEF JsKey
  <1>8. HasProp(o, JsKey(i)) = TRUE BY <1>2, <1>5, <1>6, Zenon DEF HasProp
  <1> QED BY <1>2, <1>5, <1>6, <1>7, <1>8 DEF OrdinaryGetOwnProperty
LEMMA JsArrayHeldIndex == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in 0..(Len(e) - 1) => HasProp(o, JsKey(i)) = TRUE
  BY Zenon, JsArrayIndexed
LEMMA JsArrayIndex == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in 0..(Len(e) - 1) => OrdinaryGetOwnProperty(o, JsKey(i)) = DataDesc(e[i + 1], TRUE, TRUE, TRUE)
  BY Zenon, JsArrayIndexed
LEMMA JsArrayPast == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in Len(e)..65535 =>
    HasProp(o, JsKey(i)) = FALSE /\ OrdinaryGetOwnProperty(o, JsKey(i)) = Absent
  <1> SUFFICES ASSUME NEW o, NEW e, NEW n, NEW i, JsLength(e), o.props = JsArrayProps(e, n), i \in Len(e)..65535
      PROVE HasProp(o, JsKey(i)) = FALSE
    BY DEF OrdinaryGetOwnProperty
  <1> DEFINE b == i \div 100
  <1>1. i \in 0..65535 /\ Len(e) \in Nat BY DEF JsLength
  <1>2. PropBucket(JsKey(i)) = b /\ UnitsValue(JsDigits(i)) = i /\ b # NamedBucket BY <1>1, JsIndexKeys DEF NamedBucket
  <1>3. ASSUME b \in DOMAIN o.props, JsKey(i) \in DOMAIN o.props[b] PROVE FALSE
    <2>1. b \in JsBuckets(e) /\ o.props[b] = JsBucket(e, b) BY <1>1, <1>3 DEF JsArrayProps
    <2>2. PICK j \in IntegerMax(b * 100, 0)..IntegerMin(b * 100 + 99, Len(e) - 1) : JsKey(i) = Str(NumToString(NumFromInt(j)))
      BY <1>3, <2>1 DEF JsBucket
    <2>3. j \in 0..(Len(e) - 1) /\ j \in 0..65535 BY <1>1, <2>2 DEF IntegerMax, IntegerMin, JsLength
    <2>4. JsKey(i) = JsKey(j) BY <2>2, <2>3, JsIndexKeys DEF JsKey, JsDigits, Str
    <2>5. JsDigits(i) = JsDigits(j) BY <2>4 DEF JsKey
    <2>6. i = j BY <1>1, <2>3, <2>5, JsIndexKeys
    <2> QED BY <1>1, <2>3, <2>6
  <1> QED BY <1>2, <1>3 DEF HasProp
LEMMA JsArrayFreeIndex == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in Len(e)..65535 => HasProp(o, JsKey(i)) = FALSE
  BY JsArrayPast
LEMMA JsArrayPastEnd == \A o, e, n, i : JsLength(e) /\ o.props = JsArrayProps(e, n) /\ i \in Len(e)..65535 => OrdinaryGetOwnProperty(o, JsKey(i)) = Absent
  BY JsArrayPast
LEMMA JsUnindexedHeld == \A o, i : DOMAIN o.props \subseteq {-1} /\ i \in 0..65535 => HasProp(o, JsKey(i)) = FALSE
  <1> SUFFICES ASSUME NEW o, NEW i \in 0..65535, DOMAIN o.props \subseteq {-1} PROVE HasProp(o, JsKey(i)) = FALSE OBVIOUS
  <1>1. PropBucket(JsKey(i)) = i \div 100 BY JsIndexKeys
  <1>2. i \div 100 # -1 OBVIOUS
  <1> QED BY <1>1, <1>2 DEF HasProp, NamedBucket
LEMMA JsUnindexed == \A o, i : DOMAIN o.props \subseteq {-1} /\ i \in 0..65535 => OrdinaryGetOwnProperty(o, JsKey(i)) = Absent
  BY JsUnindexedHeld DEF OrdinaryGetOwnProperty
LEMMA JsArrayData == \A v : DataDesc(v, TRUE, TRUE, TRUE) = [configurable |-> [type |-> "boolean", value |-> TRUE], enumerable |-> [type |-> "boolean", value |-> TRUE], get |-> Absent, set |-> Absent, value |-> v, writable |-> [type |-> "boolean", value |-> TRUE]]
  BY DEF DataDesc, Bool, True
LEMMA JsArrayHeld == \A o, e, n, k : o.props = JsArrayProps(e, n) /\ PropBucket(k) = -1 /\ "randomKeys" \notin DOMAIN o /\ "host" \notin DOMAIN k =>
    HasProp(o, k) = (k \in DOMAIN n)
  BY JsArrayNamed DEF HasProp
LEMMA JsArrayName == \A o, e, n, k : o.props = JsArrayProps(e, n) /\ PropBucket(k) = -1 /\ "randomKeys" \notin DOMAIN o /\ "host" \notin DOMAIN k =>
    OrdinaryGetOwnProperty(o, k) = IF k \in DOMAIN n THEN n[k] ELSE Absent
  BY JsArrayHeld, JsArrayNamed DEF OrdinaryGetOwnProperty
LEMMA JsArrayOwn == \A o, e, n, k, x : o.props = JsArrayProps(e, n) =>
    OwnNamedData(o, k, x) = (o.class \notin x /\ k.type = "string" /\ k \in DOMAIN n /\ IsDataDescriptor(n[k]))
  BY JsArrayNamed DEF OwnNamedData, NamedBucket`;

/** The lemma that JS.tla's walk over a sequence of values in set, which hold no objects, changes nothing. */
export const writeMaterializedLemma = (set: string) => {
  const goal =
    "JsDomain_MaterializeList(s, list) /\\ MaterializeList(s, list) = [s |-> s, args |-> list]";
  return String.raw`LEMMA ${MATERIALIZED}${set} == \A s : \A list \in Seq(${set}) : ${goal}
  <1> TAKE s
  <1>1. ASSUME NEW e \in ${set} PROVE JsDomain_MaterializeValue(s, e) /\ MaterializeValue(s, e) = [s |-> s, v |-> e]
    <2>1. e.type \in {"number", "boolean"} BY SMT, ${set}Member
    <2>2. JsPremise_MaterializeValue(s, e) BY SMT, <2>1 DEF JsPremise_MaterializeValue
    <2>3. JsDomain_MaterializeValue(s, e) BY <2>2, JsEnter_MaterializeValue
    <2>4. JsBody_MaterializeValue(s, e) = [s |-> s, v |-> e] BY SMT, <2>1 DEF JsBody_MaterializeValue
    <2> QED BY <2>3, <2>4, JsUnfold_MaterializeValue
  <1> DEFINE P(n) == \A list \in Seq(${set}) : Len(list) = n => ${goal}
  <1>2. P(0)
    <2> SUFFICES ASSUME NEW list \in Seq(${set}), Len(list) = 0 PROVE ${goal} OBVIOUS
    <2>1. list = <<>> OBVIOUS
    <2>2. JsPremise_MaterializeList(s, list) BY SMT, <2>1 DEF JsPremise_MaterializeList
    <2>3. JsDomain_MaterializeList(s, list) BY <2>2, JsEnter_MaterializeList
    <2>4. JsBody_MaterializeList(s, list) = [s |-> s, args |-> list] BY SMT, <2>1 DEF JsBody_MaterializeList
    <2> QED BY <2>3, <2>4, JsUnfold_MaterializeList
  <1>3. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW list \in Seq(${set}), Len(list) = n + 1 PROVE ${goal} OBVIOUS
    <2>1. list # <<>> /\ Head(list) \in ${set} /\ Tail(list) \in Seq(${set}) /\ Len(Tail(list)) = n /\ <<Head(list)>> \o Tail(list) = list
      OBVIOUS
    <2>2. JsDomain_MaterializeValue(s, Head(list)) /\ MaterializeValue(s, Head(list)) = [s |-> s, v |-> Head(list)] BY <1>1, <2>1
    <2>3. JsDomain_MaterializeList(s, Tail(list)) /\ MaterializeList(s, Tail(list)) = [s |-> s, args |-> Tail(list)] BY <1>3, <2>1
    <2>4. JsPremise_MaterializeList(s, list) BY SMT, <2>1, <2>2, <2>3 DEF JsPremise_MaterializeList
    <2>5. JsDomain_MaterializeList(s, list) BY <2>4, JsEnter_MaterializeList
    <2>6. JsBody_MaterializeList(s, list) = [s |-> s, args |-> list] BY SMT, <2>1, <2>2, <2>3 DEF JsBody_MaterializeList
    <2> QED BY <2>5, <2>6, JsUnfold_MaterializeList
  <1> HIDE DEF P
  <1>4. \A n \in Nat : P(n) BY <1>2, <1>3, NatInduction, Isa
  <1> QED BY <1>4 DEF P`;
};

/** The lengths of the arrays that JS.tla lowers. */
export const LENGTHS = { low: 0, high: 65_536 };
const ELEMENT = "jsElement";
/** The names that a proof hides an array object and a property key behind. */
export const ARRAY = "jsArray";
export const PROPERTY = "jsProperty";
const EXOTIC = "jsExotic";
/** The indices of the elements of those arrays. */
export const INDICES = { low: 0, high: LENGTHS.high - 1 };
const PLAIN_TYPES = ["number", "boolean"];
const ONE = { terms: [], offset: 1 };

/** The properties of object, where it is an array object over a symbolic sequence. */
export const getProperties = (symbols: Symbols, object: Value) => {
  const props = getRecordField(object, "props");
  const symbolic = props === undefined ? undefined : getSymbolic(symbols, props);
  return symbolic?.kind === "Properties" ? symbolic : undefined;
};

/** The index that key is the text of, where it is a symbol. */
export const findIndexOf = (symbols: Symbols, key: Value) => {
  const units = getRecordField(key, "value");
  const symbolic = units === undefined ? undefined : getSymbolic(symbols, units);
  return symbolic?.kind === "Digits" ? symbolic.index : undefined;
};

/** The index that key is the text of, where it has no symbols. */
export const findKnownIndex = (key: Value) => {
  const units = getRecordField(key, "value");
  const elements = units === undefined ? undefined : getSequenceElements(units);
  const text = String.fromCharCode(...(elements ?? []).map(Number));
  return /^(?:0|[1-9]\d{0,4})$/.test(text) ? Number(text) : undefined;
};

/** The elements and the other properties of an array object whose properties are props, which may be symbolic. */
export const readArrayProperties = (symbols: Symbols, props: Value) => {
  const symbolic = getSymbolic(symbols, props);
  if (symbolic?.kind === "Properties") {
    return { elements: symbolic.elements, named: symbolic.named };
  }
  if (!isFunction(props) || props.domain[0] !== NAMED_BUCKET) return undefined;
  const elements: { index: number; value: Value }[] = [];
  for (const bucket of props.range.slice(1)) {
    if (!isFunction(bucket)) return undefined;
    for (const [position, key] of bucket.domain.entries()) {
      const index = findKnownIndex(key);
      const value = getRecordField(bucket.range[position], "value");
      if (index === undefined || value === undefined) return undefined;
      elements.push({ index, value });
    }
  }
  return {
    elements: createTuple(
      elements.toSorted((left, right) => left.index - right.index).map((entry) => entry.value),
    ),
    named: props.range[0],
  };
};

/** The named properties of an array whose elements are elements, and whose others are those of named. */
export const setLength = (symbols: Symbols, named: Value, elements: Value) => {
  const symbolic = getSymbolic(symbols, elements);
  const length =
    symbolic?.kind === "Sequence"
      ? createLinear(symbols, getSequenceLength(symbolic))
      : (getSequenceElements(elements)?.length ?? 0);
  const key = isFunction(named) ? named.domain[0] : "length";
  return updateFunction(named, [key, "value"], 0, () => createJsInteger(symbols, length));
};

const formatDigits = (index: number) =>
  `<<${[...String(index)].map((digit) => digit.charCodeAt(0)).join(", ")}>>`;

/** Something that a lemma asks of the arguments of a call, which write states. */
export const createPremise = (
  write: LemmaPremise["write"],
  premise: Partial<LemmaPremise> = {},
): LemmaPremise => ({ write, lemmas: [], definitions: [], unfolded: [], facts: [], ...premise });

/** The premise that the hidden array object holds the properties of object. */
export const createPropsPremise = (object: Value) =>
  createPremise((writeTerm) => `${ARRAY}.props = ${writeTerm(applyFunction(object, "props"))}`);

/** The premise that elements is a sequence of length members of set. */
export const createElementsPremise = (elements: Value, set: string, length: Linear) =>
  createPremise(
    (writeTerm) =>
      `${writeTerm(elements)} \\in Seq(${set}) /\\ Len(${writeTerm(elements)}) = ${getLinearText(length)}`,
    { lemmas: ELEMENT_LEMMAS, definitions: ["JsIntRange", "IntLimit"] },
  );

/** The premise that the sequence elements isn't longer than JS.tla lowers. */
export const createLengthPremise = (elements: Value) =>
  createPremise((writeTerm) => `JsLength(${writeTerm(elements)})`, { definitions: ["JsLength"] });

/** The premise that the hidden property key is the text of index. */
export const createKeyPremise = (index: Linear) =>
  createPremise(() => `${PROPERTY} = JsKey(${getLinearText(index)})`, {
    definitions: ["JsKey"],
    facts:
      index.terms.length === 0 ? [`JsDigits(${index.offset}) = ${formatDigits(index.offset)}`] : [],
  });

const readIndex = (symbols: Symbols, properties: SymbolicProperties, index: Value) => {
  const linear = findLinear(symbols, index);
  const elements = getSymbolic(symbols, properties.elements);
  if (linear !== undefined && elements?.kind === "Sequence" && isAtLeastZero(symbols, linear)) {
    const position = addLinear(linear, ONE, 1);
    const length = getSequenceLength(elements);
    assumeRange(symbols, createLinear(symbols, length), LENGTHS, getIntervalTerm(LENGTHS));
    const text = getLinearText(linear);
    if (isAtLeastZero(symbols, addLinear(length, position, -1))) {
      const element = readSequence(symbols, properties.elements, createLinear(symbols, position));
      if (element !== undefined) {
        return {
          element,
          writeData: (writeTerm: WriteTerm) =>
            `DataDesc(${writeTerm(properties.elements)}[${getLinearText(position)}], TRUE, TRUE, TRUE)`,
          given: [
            createLengthPremise(properties.elements),
            createPremise(
              (writeTerm) => `${text} \\in 0..(Len(${writeTerm(properties.elements)}) - 1)`,
            ),
            createKeyPremise(linear),
          ],
        };
      }
    }
    if (isAtLeastZero(symbols, addLinear(linear, length, -1))) {
      return {
        element: undefined,
        writeData: () => "Absent",
        given: [
          createLengthPremise(properties.elements),
          createPremise(
            (writeTerm) => `${text} \\in Len(${writeTerm(properties.elements)})..65535`,
          ),
          createKeyPremise(linear),
        ],
      };
    }
  }
  throw new TlaTypeScriptError("tla-ts can't tell whether a symbolic array holds an index");
};

/** The value of a call that lemma gives, whose body the trace doesn't evaluate. */
export const createSummary = (
  result: Value,
  lemma: Partial<CallLemma>,
  calls: TracedCall[] = [],
) => ({
  result,
  calls,
  callback: undefined,
  lemma: {
    names: [],
    definitions: [],
    application: undefined,
    facts: [],
    fact: undefined,
    premise: undefined,
    ...lemma,
  },
});

const summarizeDigits = (tracer: Tracer, number: Value) => {
  const symbols = tracer.symbols;
  const integer = getRecordField(number, "i");
  if (integer === undefined || getSymbolic(symbols, integer) === undefined) return undefined;
  const linear = findLinear(symbols, integer);
  const settled = linear === undefined ? undefined : findSettled(symbols, linear);
  if (settled === undefined) {
    return createSummary(addSymbol(symbols, { kind: "Digits", index: integer }), {
      definitions: ["JsDigits"],
    });
  }
  const known = updateFunction(number, ["i"], 0, () => settled);
  const digits = evaluateApart(tracer, "NumToString", [known]);
  return createSummary(digits, {
    facts: [`NumToString(${formatValue(known)}) = ${formatValue(digits)}`],
  });
};

/** Whether no element of sequence is an object. */
export const isPlainSequence = (sequence: SymbolicSequence) => {
  const type = getRecordField(sequence.getElement(ELEMENT, ONE).value, "type");
  return typeof type === "string" && PLAIN_TYPES.includes(type);
};

const summarizeList = (tracer: Tracer, args: readonly Value[]) => {
  const list = getSymbolic(tracer.symbols, args[1]);
  if (list?.kind !== "Sequence") return undefined;
  if (!isPlainSequence(list)) {
    throw new TlaTypeScriptError("tla-ts can't prove a step that allocates each element");
  }
  return createSummary(
    createRecord([
      ["s", args[0]],
      ["args", args[1]],
    ]),
    { names: [`${MATERIALIZED}${list.set}`] },
  );
};

const summarizeAdded = (tracer: Tracer, args: readonly Value[]) => {
  const symbols = tracer.symbols;
  const elements = getSymbolic(symbols, args[1]);
  if (elements?.kind !== "Sequence") return undefined;
  if (findSettled(symbols, getSequenceLength(elements)) === 0) return undefined;
  const props = getRecordField(args[0], "props");
  const isNamed =
    typeof props === "object" &&
    props.kind === "Function" &&
    props.domain.length === 1 &&
    props.domain[0] === NAMED_BUCKET;
  if (!isNamed || args[2] !== 1) {
    throw new TlaTypeScriptError("tla-ts can't add a symbolic sequence to an array with elements");
  }
  const length = createLinear(symbols, getSequenceLength(elements));
  assumeRange(symbols, length, LENGTHS, getIntervalTerm(LENGTHS));
  const named = props.range[0];
  const added = addSymbol(symbols, { kind: "Properties", elements: args[1], named });
  return createSummary(
    updateFunction(args[0], ["props"], 0, () => added),
    {
      application: {
        finishing: undefined,
        names: ["JsArrayAdded"],
        hidden: new Map([[ARRAY, args[0]]]),
        given: [
          createLengthPremise(args[1]),
          createPremise(
            (writeTerm) => `${ARRAY}.props = [jsKey \\in {-1} |-> ${writeTerm(named)}]`,
            { unfolded: [props] },
          ),
          createPremise(
            () =>
              `"props" \\in DOMAIN ${ARRAY} /\\ ${ARRAY} = [jsField \\in DOMAIN ${ARRAY} |-> ${ARRAY}[jsField]]`,
          ),
        ],
        write: (writeTerm) =>
          `AddIndexProps(${ARRAY}, ${writeTerm(args[1])}, 1) = [${ARRAY} EXCEPT !.props = ${writeTerm(added)}]`,
        unfolded: [],
      },
    },
  );
};

const summarizeIndex = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  properties: SymbolicProperties,
  index: Value,
) => {
  const read = readIndex(tracer.symbols, properties, index);
  const isHeld = operator === "HasProp";
  const isInside = read.element !== undefined;
  if (!isHeld && operator !== "OrdinaryGetOwnProperty") {
    throw new TlaTypeScriptError(`tla-ts can't prove ${operator} at an index`);
  }
  const getData = () =>
    read.element === undefined
      ? evaluateName(tracer, "Absent")
      : evaluateApart(tracer, "DataDesc", [read.element, true, true, true]);
  return createSummary(isHeld ? isInside : getData(), {
    names: isHeld || !isInside ? [] : ["JsArrayData"],
    application: {
      finishing: undefined,
      names: [
        isInside
          ? isHeld
            ? "JsArrayHeldIndex"
            : "JsArrayIndex"
          : isHeld
            ? "JsArrayFreeIndex"
            : "JsArrayPastEnd",
      ],
      hidden: new Map([
        [ARRAY, args[0]],
        [PROPERTY, args[1]],
      ]),
      given: [createPropsPremise(args[0]), ...read.given],
      write: (writeTerm) =>
        `${operator}(${ARRAY}, ${PROPERTY}) = ${isHeld ? formatValue(isInside) : read.writeData(writeTerm)}`,
      unfolded: [],
    },
  });
};

const summarizeName = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  properties: SymbolicProperties,
) => {
  const key = args[1];
  if (evaluateApart(tracer, "PropBucket", [key]) !== NAMED_BUCKET) {
    throw new TlaTypeScriptError("tla-ts can't read a symbolic array at a known index");
  }
  const object = updateFunction(args[0], ["props"], 0, () =>
    createFunction([[NAMED_BUCKET, properties.named]]),
  );
  const isOwn = operator === "OwnNamedData";
  return createSummary(evaluateApart(tracer, operator, [object, ...args.slice(1)]), {
    definitions: isOwn ? ["IsDataDescriptor"] : [],
    application: {
      finishing: undefined,
      names: [isOwn ? "JsArrayOwn" : operator === "HasProp" ? "JsArrayHeld" : "JsArrayName"],
      hidden: new Map([
        [ARRAY, args[0]],
        [PROPERTY, key],
        ...(isOwn ? [[EXOTIC, args[2]] as const] : []),
      ]),
      given: [
        createPropsPremise(args[0]),
        ...(isOwn
          ? []
          : [
              createPremise(() => `PropBucket(${PROPERTY}) = ${NAMED_BUCKET}`, {
                facts: [`PropBucket(${formatValue(key)}) = ${NAMED_BUCKET}`],
              }),
              createPremise(
                () => `"randomKeys" \\notin DOMAIN ${ARRAY} /\\ "host" \\notin DOMAIN ${PROPERTY}`,
              ),
            ]),
      ],
      write: (writeTerm) => {
        const named = writeTerm(properties.named);
        const isHeld = `${PROPERTY} \\in DOMAIN ${named}`;
        const entry = `${named}[${PROPERTY}]`;
        switch (operator) {
          case "HasProp":
            return `HasProp(${ARRAY}, ${PROPERTY}) = (${isHeld})`;
          case "OwnNamedData":
            return `OwnNamedData(${ARRAY}, ${PROPERTY}, ${EXOTIC}) = (${ARRAY}.class \\notin ${EXOTIC} /\\ ${PROPERTY}.type = "string" /\\ ${isHeld} /\\ IsDataDescriptor(${entry}))`;
          default:
            return `${operator}(${ARRAY}, ${PROPERTY}) = IF ${isHeld} THEN ${entry} ELSE Absent`;
        }
      },
      unfolded: [properties.named],
    },
  });
};

const summarizeUnindexed = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  index: Value,
) => {
  const symbols = tracer.symbols;
  const props = getRecordField(args[0], "props");
  const linear = findLinear(symbols, index);
  if (
    linear === undefined ||
    typeof props !== "object" ||
    props.kind !== "Function" ||
    props.domain.some((bucket) => bucket !== NAMED_BUCKET)
  ) {
    throw new TlaTypeScriptError("tla-ts can't tell whether an object holds a symbolic index");
  }
  const isHeld = operator === "HasProp";
  assumeRange(symbols, index, INDICES, getIntervalTerm(INDICES));
  return createSummary(isHeld ? false : evaluateName(tracer, "Absent"), {
    application: {
      finishing: undefined,
      names: [isHeld ? "JsUnindexedHeld" : "JsUnindexed"],
      hidden: new Map([
        [ARRAY, args[0]],
        [PROPERTY, args[1]],
      ]),
      given: [
        createPremise(() => `DOMAIN ${ARRAY}.props \\subseteq {-1}`, { unfolded: [props] }),
        createPremise(() => `${getLinearText(linear)} \\in 0..65535`),
        createKeyPremise(linear),
      ],
      write: () => `${operator}(${ARRAY}, ${PROPERTY}) = ${isHeld ? "FALSE" : "Absent"}`,
      unfolded: [],
    },
  });
};

const summarizeRead = (tracer: Tracer, operator: string, args: readonly Value[]) => {
  const properties = getProperties(tracer.symbols, args[0]);
  if (properties === undefined) {
    const index = findIndexOf(tracer.symbols, args[1]);
    return index === undefined ? undefined : summarizeUnindexed(tracer, operator, args, index);
  }
  const index = findIndexOf(tracer.symbols, args[1]) ?? findKnownIndex(args[1]);
  return index === undefined
    ? summarizeName(tracer, operator, args, properties)
    : summarizeIndex(tracer, operator, args, properties, index);
};

/** Gives the calls of JS.tla that build and read an array object over a symbolic sequence their values. */
export const summarizeArray: Summarize = (tracer, operator, args) => {
  switch (operator) {
    case "NumToString":
      return summarizeDigits(tracer, args[0]);
    case "MaterializeList":
      return summarizeList(tracer, args);
    case "AddIndexProps":
      return summarizeAdded(tracer, args);
    case "HasProp":
    case "OrdinaryGetOwnProperty":
    case "OwnNamedData":
      return summarizeRead(tracer, operator, args);
    default:
      return undefined;
  }
};
