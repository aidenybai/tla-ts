import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  createRecord,
  formatValue,
  getSequenceElements,
  updateFunction,
  type Value,
} from "../../values";
import { createSummary } from "./proof-arrays";
import { createHeap, readEntry } from "./proof-heap-runs";
import { findBound } from "./proof-loops";
import { CONVERTED_DEFINITIONS, createArgument, getArgumentParts } from "./proof-parameters";
import { readSequence } from "./proof-sequences";
import { RECORDS, type ListShape } from "./proof-shapes";
import { getCallSteps, type StepOptions } from "./proof-steps";
import {
  addLinear,
  createLinear,
  createSequence,
  getSymbolic,
  getVariableLinear,
  isSameValue,
  type Interval,
  type Linear,
  type SequenceElement,
  type Symbols,
} from "./proof-symbols";
import {
  addParameter,
  getHeapSize,
  getTerm,
  isFunction,
  nameApart,
  nameHeap,
  type Terms,
} from "./proof-terms";
import {
  evaluateCall,
  traceApart,
  tracePaths,
  type Summarize,
  type TracedCall,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

const LIST_CONVERTER = /^ConvertList\d+$/;
const ELEMENT = "jsElement";
const PROTOTYPE = "ObjectPrototype";
const READ_FIELDS = ["objs", "envs", "envsHeld", "realm", "writeMark", "written"];
const IDS = "JsIds";
const OBJECTS = "JsObjects";

/** The operators that convert each record of a sequence to an object of its own. */
export interface RecordConverter {
  /** The operator that converts a sequence. */
  list: string;
  /** The operator that converts one record. */
  operator: string;
  set: string;
  prototype: Value;
  element: SequenceElement;
  /** What the operator that converts one record gives, over an element that stands for each of them. */
  path: TracedPath;
  /** The call that gives the object its properties. */
  filling: TracedCall;
  /** The call that converts each field, in the order of the properties. */
  fields: readonly TracedCall[];
}

/** A call that converts a sequence of records to objects, which follow the others in the heap. */
export interface Conversion {
  index: number;
  converter: RecordConverter;
  state: Value;
  source: string;
  /** The variables that the state and the sequence read. */
  bound: readonly string[];
  result: Value;
  /** What the proof states of the heap and the objects that the conversion gives. */
  fact: string;
}

const ONE: Linear = { terms: [], offset: 1 };

const createObject = (symbols: Symbols, id: Linear) =>
  createRecord([
    ["type", "object"],
    ["id", createLinear(symbols, id)],
  ]);

const getObjects = (state: Value) => applyFunction(state, "objs");

const findCalls = (calls: readonly TracedCall[], operators: readonly string[]): TracedCall[] =>
  calls.flatMap((call) =>
    operators.includes(call.operator) ? [call] : findCalls(call.calls, operators),
  );

const traceConverter = (
  tracer: Tracer,
  list: string,
  operator: string,
  state: Value,
  set: string,
  element: SequenceElement,
  fields: readonly string[],
): RecordConverter => {
  const paths = traceApart(tracer, () =>
    tracePaths(
      tracer,
      operator,
      () => evaluateCall(tracer, operator, [state, element.value]),
      new Map(element.intervals),
      1,
    ),
  );
  const [filling] = findCalls(paths[0].calls, ["WithDataProps"]);
  const added =
    getHeapSize(getObjects(applyFunction(paths[0].result, "s"))) - getHeapSize(getObjects(state));
  if (filling === undefined || added !== 1) {
    throw new TlaTypeScriptError(`tla-ts can't prove ${operator}, which doesn't make one object`);
  }
  return {
    list,
    operator,
    set,
    prototype: applyFunction(applyFunction(state, "realm"), PROTOTYPE),
    element,
    path: paths[0],
    filling,
    fields: findCalls(paths[0].calls, fields),
  };
};

const convertList = (
  tracer: Tracer,
  converter: RecordConverter,
  state: Value,
  list: Value,
  index: number,
  parameters: readonly string[],
) => {
  const symbols = tracer.symbols;
  const sequence = getSymbolic(symbols, list);
  if (sequence?.kind !== "Sequence" || sequence.dropped + sequence.added.length > 0) {
    throw new TlaTypeScriptError("tla-ts can't prove a conversion of records that a step changed");
  }
  const heap = getObjects(state);
  const before: Linear = { terms: [], offset: getHeapSize(heap) };
  const size = getVariableLinear(sequence.size);
  const isHeld =
    applyFunction(state, "envsHeld") === applyFunction(applyFunction(state, "envs"), "size");
  const mark = applyFunction(applyFunction(state, "writeMark"), "objects");
  if (!isHeld || typeof mark !== "number" || mark > before.offset) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a conversion of records in a state that a step changed",
    );
  }
  const read = (position: Linear) => {
    const record = readSequence(symbols, list, createLinear(symbols, position));
    if (record === undefined) throw new TlaTypeScriptError("tla-ts can't read a converted record");
    tracer.stack.push([]);
    const converted = evaluateCall(tracer, converter.operator, [state, record]);
    tracer.stack.pop();
    return readEntry(getObjects(applyFunction(converted, "s")), before.offset + 1);
  };
  const source = `${IDS}(${before.offset}, ${sequence.source})`;
  const bound = findBound(symbols, [state, list], parameters);
  const facts = [
    getConversionName({ index, bound }, "JsConverts"),
    `${source} \\in Seq(${OBJECTS})`,
    `Len(${source}) = ${sequence.size}`,
  ];
  const grown = createHeap(symbols, {
    front: heap,
    runs: [
      {
        start: createLinear(symbols, addLinear(before, size, 1)),
        entries: [],
        gap: { size, sequence: list, facts, read },
      },
    ],
  });
  const result = createRecord([
    [
      "args",
      createSequence(symbols, {
        source,
        size: sequence.size,
        set: OBJECTS,
        getElement: (_term, position) => ({
          value: createObject(symbols, addLinear(before, position, 1)),
          intervals: [],
          facts: [],
        }),
      }),
    ],
    ["s", updateFunction(state, ["objs"], 0, () => grown)],
  ]);
  return {
    index,
    converter,
    state,
    source: sequence.source,
    bound,
    result,
    fact: facts.join(" /\\ "),
  };
};

const getConversionName = (conversion: Pick<Conversion, "index" | "bound">, operator: string) =>
  `${operator}${conversion.index}(${conversion.bound.join(", ")})`;

/** Gives the calls that convert a sequence of records their values, over the variables parameters that proofs bind, where getConverters names the operators that a converter runs. */
export const createConversionSummaries = (
  getConverters: (operator: string) => readonly string[],
  parameters: readonly string[],
) => {
  const conversions: Conversion[] = [];
  const summarize: Summarize = (tracer, operator, args) => {
    if (!LIST_CONVERTER.test(operator)) return undefined;
    const symbols = tracer.symbols;
    const state = args[0];
    const list = args[1];
    const sequence = getSymbolic(symbols, list);
    const inner = getConverters(operator).at(0);
    if (sequence?.kind !== "Sequence" || !sequence.set.startsWith(RECORDS) || inner === undefined) {
      return undefined;
    }
    const known = conversions.find(
      (other) =>
        other.converter.list === operator &&
        other.source === sequence.source &&
        isSameValue(symbols, other.state, state),
    );
    const converter =
      conversions.find((other) => other.converter.list === operator)?.converter ??
      traceConverter(
        tracer,
        operator,
        inner,
        state,
        sequence.set,
        sequence.getElement(ELEMENT, ONE),
        getConverters(inner),
      );
    const conversion =
      known ?? convertList(tracer, converter, state, list, conversions.length + 1, parameters);
    if (known === undefined) conversions.push(conversion);
    return createSummary(conversion.result, {
      names: [`JsConverting_${operator}`],
      definitions: [
        `JsConverts_${operator}`,
        `JsConverts${conversion.index}`,
        `JsConvertedHeap${conversion.index}`,
      ],
      fact: conversion.fact,
      premise: {
        operator: `JsReady_${operator}`,
        fields: READ_FIELDS,
        held: { field: "realm", key: PROTOTYPE, value: converter.prototype },
      },
    });
  };
  return { conversions, summarize };
};

const getRecordTerm = (converter: RecordConverter, terms: Terms) =>
  getTerm(converter.filling.result, terms);

/** Defines the object that converter makes of a record. */
export const defineConverter = (converter: RecordConverter, terms: Terms) => {
  addParameter(terms, ELEMENT);
  terms.definitions.push(
    `JsRecord_${converter.operator}(${ELEMENT}) == ${getRecordTerm(converter, terms)}`,
  );
};

/** Names the states that conversion takes and gives, for every theorem, and states what the heap that it gives holds. */
export const planConversion = (conversion: Conversion, terms: Terms) => {
  const converter = conversion.converter;
  const state = conversion.state;
  const result = applyFunction(conversion.result, "s");
  const stateTerm = getTerm(state, terms);
  const before = nameHeap(getObjects(state), terms);
  const heap = getConversionName(conversion, "JsConvertedHeap");
  const grown = getConversionName(conversion, "JsConverts");
  const size = addLinear(before.size, getVariableLinear(`Len(${conversion.source})`), 1);
  const record = `JsRecord_${converter.operator}`;
  terms.heaps.set(getObjects(result), {
    term: heap,
    field: before.field,
    size,
    isClosed: false,
    origin: {
      kind: "growth",
      grown,
      before,
      changed: [],
      facts: [],
      records: {
        operator: record,
        entry: getRecordTerm(converter, terms),
        source: conversion.source,
      },
    },
  });
  terms.definitions.push(
    `${heap} == ${converter.list}(${stateTerm}, ${conversion.source}).s.objs`,
    `${grown} == JsHeap(${heap}) /\\ ${heap}.size = ${before.size.offset} + Len(${conversion.source}) /\\ (\\A jsEntry \\in 1..${before.size.offset} : HeapGet(${heap}, jsEntry) = HeapGet(${before.term}, jsEntry)) /\\ \\A jsPlace \\in 1..Len(${conversion.source}) : HeapGet(${heap}, ${before.size.offset} + jsPlace) = ${record}(${conversion.source}[jsPlace])`,
  );
  getTerm(result, terms);
  terms.facts.clear();
  for (const named of [state, result]) {
    const known = isFunction(named) ? terms.byValue.get(named) : undefined;
    if (known !== undefined) terms.families.push(known);
  }
};

/** The set of the records of shape, which the parameters of actions name. */
export const defineRecords = (shape: ListShape) => `${shape.set} == ${shape.text}`;

/** The lemma that each element of a sequence of records has its fields. */
export const writeRecordsLemma = (
  symbols: Symbols,
  shape: ListShape,
  range: Interval,
  terms: Terms,
) => {
  const parts = getArgumentParts(shape.element, "s[j]", range);
  const value = getTerm(createArgument(symbols, shape.element, "s[j]", range), terms);
  const facts = [
    ...parts.intervals.map((entry) => `${entry[0]} \\in JsIntRange`),
    ...parts.facts,
  ].join(" /\\ ");
  return String.raw`LEMMA ${shape.set}Element == \A s \in Seq(${shape.set}) : \A j \in 1..Len(s) : s[j] = ${value} /\ ${facts}
  <1> TAKE s \in Seq(${shape.set})
  <1> TAKE j \in 1..Len(s)
  <1>1. s[j] \in ${shape.set} BY SMT
  <1> QED BY SMT, <1>1 DEF ${shape.set}, JsIntRange, IntLimit`;
};

/** Lemmas of the sequence of the objects that a conversion makes. */
export const RECORD_LEMMAS = String.raw`${IDS}(n, p) == [jsPlace \in 1..Len(p) |-> [id |-> n + jsPlace, type |-> "object"]]
${OBJECTS} == {[id |-> jsId, type |-> "object"] : jsId \in Nat}
LEMMA ${OBJECTS}Element == \A n, p : \A j \in 1..Len(p) : ${IDS}(n, p)[j] = [id |-> n + j, type |-> "object"]
  BY DEF ${IDS}
LEMMA JsIdsTyped == \A D : \A n \in Nat : \A p \in Seq(D) : ${IDS}(n, p) \in Seq(${OBJECTS}) /\ Len(${IDS}(n, p)) = Len(p)
  <1> TAKE D
  <1> TAKE n \in Nat
  <1> TAKE p \in Seq(D)
  <1>1. Len(p) \in Nat /\ \A j \in 1..Len(p) : n + j \in Nat OBVIOUS
  <1>2. \A j \in 1..Len(p) : [id |-> n + j, type |-> "object"] \in ${OBJECTS} BY <1>1 DEF ${OBJECTS}
  <1> QED BY <1>1, <1>2 DEF ${IDS}
LEMMA JsIdsNext == \A D : \A n \in Nat : \A p \in Seq(D) : p # <<>> => <<[id |-> n + 1, type |-> "object"]>> \o ${IDS}(n + 1, Tail(p)) = ${IDS}(n, p)
  <1> SUFFICES ASSUME NEW D, NEW n \in Nat, NEW p \in Seq(D), p # <<>>
               PROVE <<[id |-> n + 1, type |-> "object"]>> \o ${IDS}(n + 1, Tail(p)) = ${IDS}(n, p)
    OBVIOUS
  <1> DEFINE e == [id |-> n + 1, type |-> "object"]
             s == ${IDS}(n + 1, Tail(p))
             t == <<e>> \o s
  <1>1. Tail(p) \in Seq(D) /\ Len(p) \in Nat /\ Len(Tail(p)) = Len(p) - 1 /\ Len(p) >= 1 /\ n + 1 \in Nat OBVIOUS
  <1>2. s \in Seq(${OBJECTS}) /\ Len(s) = Len(p) - 1 BY <1>1, JsIdsTyped
  <1>3. e \in ${OBJECTS} BY <1>1 DEF ${OBJECTS}
  <1>4. \A j \in 2..Len(p) : s[j - 1] = [id |-> n + j, type |-> "object"]
    <2> SUFFICES ASSUME NEW j \in 2..Len(p) PROVE s[j - 1] = [id |-> n + j, type |-> "object"] OBVIOUS
    <2>1. j - 1 \in 1..Len(Tail(p)) /\ (n + 1) + (j - 1) = n + j BY <1>1
    <2> QED BY <2>1, ${OBJECTS}Element
  <1> HIDE DEF e, s
  <1>5. t \in Seq(${OBJECTS}) /\ Len(t) = Len(p) /\ t[1] = e /\ \A j \in 2..Len(p) : t[j] = s[j - 1] BY <1>1, <1>2, <1>3
  <1>6. t = [j \in 1..Len(p) |-> t[j]] BY <1>5
  <1> HIDE DEF t
  <1>7. \A j \in 1..Len(p) : t[j] = [id |-> n + j, type |-> "object"] BY <1>1, <1>4, <1>5 DEF e
  <1>8. t = ${IDS}(n, p) BY <1>6, <1>7 DEF ${IDS}
  <1> QED BY <1>8 DEF t, e, s`;

const RUNTIME_DEFINITIONS = [
  "Alloc",
  "OrdinaryObjectCreate",
  "MakeObject",
  "Ok",
  "NormalCompletion",
  "Completion",
  "Intrinsic",
  "Obj",
];

/** The definitions that the lemmas of a conversion unfold, which a proof slice keeps. */
export const RECORD_DEFINITIONS = [
  ...RUNTIME_DEFINITIONS,
  ...CONVERTED_DEFINITIONS,
  "NewRecord",
  "SetO",
  "O",
  "Val",
  "Str",
  "WithDataProps",
];

/** The lemmas that converter makes one object of each record, which its fields' converters allocate nothing for. */
export const writeConverterLemmas = (
  converter: RecordConverter,
  options: Omit<StepOptions, "level" | "used" | "unfolded">,
) => {
  const terms = options.terms;
  const operator = converter.operator;
  const list = converter.list;
  const set = converter.set;
  const record = `JsRecord_${operator}`;
  const ready = `JsReady_${list}`;
  const [created, pairs] = converter.filling.args;
  const lines = nameApart(terms, () => {
    const steps = getCallSteps(
      { ...converter.path, calls: [converter.filling], result: converter.filling.result },
      { ...options, level: 2, used: ["<1>1"], unfolded: [], guard: undefined },
    );
    return [
      ...steps.lines.map((line) => `    ${line}`),
      `    <2> QED BY JsSMT, ${steps.roots.join(", ")} DEF ${record}`,
    ];
  });
  const object = getTerm(created, terms);
  const converted = (getSequenceElements(pairs) ?? []).map((pair, index) => ({
    call: converter.fields[index],
    value: getTerm(applyFunction(pair, 2), terms),
  }));
  const fields = converted.map(
    (field) =>
      `${field.call.operator}(s, ${getTerm(field.call.args[1], terms)}) = [s |-> s, v |-> ${field.value}]`,
  );
  const element = getTerm(converter.element.value, terms);
  const facts = [
    ...converter.element.intervals.map((entry) => `${entry[0]} \\in JsIntRange`),
    ...converter.element.facts,
  ];
  const converts = `JsConverts_${list}`;
  terms.facts.clear();
  return String.raw`${ready}(s) == JsHeap(s.objs) /\ s = [jsField \in DOMAIN s |-> s[jsField]] /\ {${READ_FIELDS.map((field) => formatValue(field)).join(", ")}} \subseteq DOMAIN s /\ s.envsHeld = s.envs.size /\ s.realm.${PROTOTYPE} = ${formatValue(converter.prototype)} /\ s.writeMark.objects \in Int /\ s.writeMark.objects <= s.objs.size
LEMMA JsConverting_${operator} == \A s : \A ${ELEMENT} \in ${set} : ${ready}(s) =>
    ${operator}(s, ${ELEMENT}) = [s |-> [s EXCEPT !.objs = HeapSet(HeapAppend(s.objs, ${object}), s.objs.size + 1, ${record}(${ELEMENT}))], v |-> [id |-> s.objs.size + 1, type |-> "object"]]
  <1> SUFFICES ASSUME NEW s, NEW ${ELEMENT} \in ${set}, ${ready}(s)
               PROVE ${operator}(s, ${ELEMENT}) = [s |-> [s EXCEPT !.objs = HeapSet(HeapAppend(s.objs, ${object}), s.objs.size + 1, ${record}(${ELEMENT}))], v |-> [id |-> s.objs.size + 1, type |-> "object"]]
    OBVIOUS
  <1>1. ${[`${ELEMENT} = ${element}`, ...facts].join(" /\\ ")}
    BY SMT DEF ${set}, JsIntRange, IntLimit
  <1>2. WithDataProps(${object}, ${getTerm(pairs, terms)}) = ${record}(${ELEMENT})
${lines.join("\n")}
  <1>3. ${fields.join(" /\\ ")}
    BY JsSMT, <1>1 DEF JsIntRange, Str, ${[...new Set(converted.map((field) => field.call.operator)), ...CONVERTED_DEFINITIONS].join(", ")}
  <1>4. s.objs.size \in Nat BY DEF ${ready}, JsHeap
  <1>5. OrdinaryObjectCreate(s, Intrinsic(s, "${PROTOTYPE}")) = [c |-> [target |-> Empty, type |-> "normal", value |-> [id |-> s.objs.size + 1, type |-> "object"]], s |-> [s EXCEPT !.objs = HeapAppend(s.objs, ${object})]]
    BY JsSMT DEF ${ready}, ${RUNTIME_DEFINITIONS.join(", ")}
  <1>6. HeapGet(HeapAppend(s.objs, ${object}), s.objs.size + 1) = ${object}
    BY SMT, <1>4, JsHeapAppend DEF ${ready}
  <1>7. ${operator}(s, ${ELEMENT}) = NewRecord(s, ${getTerm(pairs, terms)})
    BY JsSMT, <1>3 DEF ${operator}, Str
  <1>8. NewRecord(s, ${getTerm(pairs, terms)}) = [s |-> [s EXCEPT !.objs = HeapSet(HeapAppend(s.objs, ${object}), s.objs.size + 1, ${record}(${ELEMENT}))], v |-> [id |-> s.objs.size + 1, type |-> "object"]]
    <2> DEFINE a == HeapAppend(s.objs, ${object})
               b == ${object}
               e == ${record}(${ELEMENT})
               u == [s EXCEPT !.objs = a]
               v == [id |-> s.objs.size + 1, type |-> "object"]
               w == ${getTerm(pairs, terms)}
    <2>1. O(u, v) = b BY JsSMT, <1>6 DEF ${ready}, O
    <2>2. SetO(u, v, e) = [s EXCEPT !.objs = HeapSet(a, s.objs.size + 1, e)]
      <3> HIDE DEF a, e
      <3>1. ~(v.id <= u.writeMark.objects) /\ u.written = s.written /\ "written" \in DOMAIN u /\ u.objs = a BY JsSMT, <1>4 DEF ${ready}
      <3> QED BY JsSMT, <3>1 DEF ${ready}, SetO
    <2>3. OrdinaryObjectCreate(s, Intrinsic(s, "${PROTOTYPE}")).s = u /\ Val(OrdinaryObjectCreate(s, Intrinsic(s, "${PROTOTYPE}"))) = v BY JsSMT, <1>5 DEF Val
    <2>4. WithDataProps(b, w) = e BY <1>2
    <2> HIDE DEF a, b, e, u, v, w
    <2>5. NewRecord(s, w) = [s |-> SetO(u, v, e), v |-> v] BY JsSMT, <2>1, <2>3, <2>4 DEF NewRecord
    <2> QED BY <2>2, <2>5 DEF a, b, e, u, v, w
  <1> QED BY <1>7, <1>8
${converts}(s, p) ==
    /\ JsDomain_${list}(s, p)
    /\ ${IDS}(s.objs.size, p) \in Seq(${OBJECTS}) /\ Len(${IDS}(s.objs.size, p)) = Len(p)
    /\ ${list}(s, p) = [args |-> ${IDS}(s.objs.size, p), s |-> [s EXCEPT !.objs = ${list}(s, p).s.objs]]
    /\ JsHeap(${list}(s, p).s.objs)
    /\ ${list}(s, p).s.objs.size = s.objs.size + Len(p)
    /\ \A j \in 1..s.objs.size : HeapGet(${list}(s, p).s.objs, j) = HeapGet(s.objs, j)
    /\ \A j \in 1..Len(p) : HeapGet(${list}(s, p).s.objs, s.objs.size + j) = ${record}(p[j])
LEMMA JsConverting_${list} == \A s : \A p \in Seq(${set}) : ${ready}(s) => ${converts}(s, p)
  <1> DEFINE P(n) == \A s : \A p \in Seq(${set}) : Len(p) = n /\ ${ready}(s) => ${converts}(s, p)
  <1>1. P(0)
    <2> SUFFICES ASSUME NEW s, NEW p \in Seq(${set}), Len(p) = 0, ${ready}(s) PROVE ${converts}(s, p) OBVIOUS
    <2>1. p = <<>> /\ ${IDS}(s.objs.size, p) = <<>> BY DEF ${IDS}
    <2>2. JsPremise_${list}(s, p) BY SMT, <2>1 DEF JsPremise_${list}
    <2>3. JsDomain_${list}(s, p) BY <2>2, JsEnter_${list}
    <2>4. JsBody_${list}(s, p) = [args |-> <<>>, s |-> s] BY SMT, <2>1 DEF JsBody_${list}
    <2>5. ${list}(s, p) = [args |-> <<>>, s |-> s] BY <2>3, <2>4, JsUnfold_${list}
    <2>6. s.objs.size \in Nat /\ JsHeap(s.objs) /\ s = [s EXCEPT !.objs = s.objs] BY DEF ${ready}, JsHeap
    <2>7. ${IDS}(s.objs.size, p) \in Seq(${OBJECTS}) /\ Len(${IDS}(s.objs.size, p)) = Len(p) BY <2>6, JsIdsTyped
    <2> QED BY <2>1, <2>3, <2>5, <2>6, <2>7 DEF ${converts}
  <1>2. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW s, NEW p \in Seq(${set}), Len(p) = n + 1, ${ready}(s) PROVE ${converts}(s, p) OBVIOUS
    <2> DEFINE m == s.objs.size
               e == ${record}(Head(p))
               a == HeapAppend(s.objs, ${object})
               h == HeapSet(a, m + 1, e)
               t == [s EXCEPT !.objs = h]
               r == ${list}(t, Tail(p))
               q == r.s.objs
    <2>1. p # <<>> /\ Head(p) \in ${set} /\ Head(p) = p[1] /\ Tail(p) \in Seq(${set}) /\ Len(Tail(p)) = n /\ \A j \in 2..(n + 1) : Tail(p)[j - 1] = p[j] OBVIOUS
    <2>2. ${operator}(s, Head(p)) = [s |-> t, v |-> [id |-> m + 1, type |-> "object"]] BY Zenon, <2>1, JsConverting_${operator}
    <2>3. JsHeap(s.objs) /\ m \in Nat BY DEF ${ready}, JsHeap
    <2>4. JsHeap(a) /\ a.size = m + 1 /\ \A j \in 1..m : HeapGet(a, j) = HeapGet(s.objs, j)
      <3>1. JsHeap(a) /\ a.size = m + 1 /\ \A j \in 1..(m + 1) : HeapGet(a, j) = IF j = m + 1 THEN ${object} ELSE HeapGet(s.objs, j)
        BY Zenon, <2>3, JsHeapAppend
      <3> HIDE DEF a
      <3> QED BY SMT, <2>3, <3>1
    <2> HIDE DEF a, e
    <2>5. JsHeap(h) /\ h.size = m + 1 /\ HeapGet(h, m + 1) = e /\ \A j \in 1..m : HeapGet(h, j) = HeapGet(s.objs, j)
      <3>1. JsHeap(HeapSet(a, m + 1, e)) /\ HeapSet(a, m + 1, e).size = a.size BY SMT, <2>3, <2>4, JsHeapSetShape
      <3>2. \A j \in 1..(m + 1) : HeapGet(HeapSet(a, m + 1, e), j) = IF j = m + 1 THEN e ELSE HeapGet(a, j) BY SMT, <2>3, <2>4, JsHeapSet
      <3> QED BY SMT, <2>3, <2>4, <3>1, <3>2
    <2> HIDE DEF h
    <2>6. t.objs = h /\ ${ready}(t) BY SMT, <2>3, <2>5 DEF ${ready}
    <2>7. ${converts}(t, Tail(p)) BY <1>2, <2>1, <2>6
    <2>8. /\ JsDomain_${list}(t, Tail(p))
          /\ r = [args |-> ${IDS}(m + 1, Tail(p)), s |-> [t EXCEPT !.objs = q]]
          /\ JsHeap(q) /\ q.size = m + 1 + n
          /\ \A j \in 1..(m + 1) : HeapGet(q, j) = HeapGet(h, j)
          /\ \A j \in 1..n : HeapGet(q, m + 1 + j) = ${record}(Tail(p)[j])
      BY Zenon, <2>1, <2>5, <2>6, <2>7 DEF ${converts}
    <2>9. [t EXCEPT !.objs = q] = [s EXCEPT !.objs = q] OBVIOUS
    <2> HIDE DEF t
    <2>10. JsPremise_${list}(s, p) BY SMT, <2>1, <2>2, <2>8 DEF JsPremise_${list}
    <2>11. JsDomain_${list}(s, p) BY <2>10, JsEnter_${list}
    <2>12. JsBody_${list}(s, p) = [args |-> <<[id |-> m + 1, type |-> "object"]>> \o r.args, s |-> r.s] BY SMT, <2>1, <2>2 DEF JsBody_${list}
    <2>13. r.args = ${IDS}(m + 1, Tail(p)) /\ r.s = [s EXCEPT !.objs = q] BY <2>8, <2>9
    <2>14. ${list}(s, p) = [args |-> ${IDS}(m, p), s |-> [s EXCEPT !.objs = q]]
      BY <2>1, <2>3, <2>11, <2>12, <2>13, JsUnfold_${list}, JsIdsNext
    <2>15. ${list}(s, p).s.objs = q BY <2>14 DEF ${ready}
    <2> HIDE DEF q, r
    <2>16. \A j \in 1..m : HeapGet(q, j) = HeapGet(s.objs, j) BY SMT, <2>3, <2>5, <2>8
    <2>17. \A j \in 1..Len(p) : HeapGet(q, m + j) = ${record}(p[j])
      <3> SUFFICES ASSUME NEW j \in 1..(n + 1) PROVE HeapGet(q, m + j) = ${record}(p[j]) OBVIOUS
      <3>1. CASE j = 1 BY SMT, <2>1, <2>3, <2>5, <2>8, <3>1 DEF e
      <3>2. CASE j # 1
        <4>1. j - 1 \in 1..n /\ m + 1 + (j - 1) = m + j /\ j \in 2..(n + 1) BY SMT, <2>3, <3>2
        <4> QED BY <2>1, <2>8, <4>1
      <3> QED BY <3>1, <3>2
    <2>18. m + 1 + n = m + Len(p) BY <2>3
    <2>19. ${IDS}(m, p) \in Seq(${OBJECTS}) /\ Len(${IDS}(m, p)) = Len(p) BY <2>3, JsIdsTyped
    <2> QED BY SMT, <2>8, <2>11, <2>14, <2>15, <2>16, <2>17, <2>18, <2>19 DEF ${converts}
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1> QED BY <1>3 DEF P`;
};
