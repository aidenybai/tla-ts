import type { Definition } from "../../ast";
import { createRecord, createTuple, formatValue, type Value } from "../../values";
import { createSummary } from "./proof-arrays";
import { getExpressionReferences } from "./proof-expressions";
import { createSymbolicNumber } from "./proof-shapes";
import type { ArgumentShape, ListShape, ShapedParts } from "./proof-shapes";
import {
  addSymbol,
  createBooleanSymbol,
  createInteger,
  createSequence,
  getChoiceText,
  getIntervalTerm,
  getSymbolic,
  type Interval,
  type SymbolicChoice,
  type Symbols,
} from "./proof-symbols";
import { evaluateApart, type Summarize } from "./proof-trace";

/** What the name of a lemma that converts an action's argument to JS.tla's value of it starts with. */
export const CONVERTED = "JsConverted_";
/** The definitions that those lemmas unfold, which a proof slice keeps. */
export const CONVERTED_DEFINITIONS = [
  "IntV",
  "Num",
  "NumFromInt",
  "NumIntNum",
  "MkNum",
  "IntLimit",
];

const CONVERTER = /^(?:Lower)?Convert(?:List)?\d+$/;
const INTEGERS = "JsIntRange";
const NUMBERS = "JsNumbers";

/** The sequence of the JS.tla numbers of a sequence of integers. */
export const PARAMETER_LEMMAS = String.raw`${NUMBERS}(p) == [j \in 1..Len(p) |-> [type |-> "number", value |-> [e |-> 0, i |-> p[j], k |-> "int", m |-> <<>>, neg |-> (p[j] < 0)]]]
LEMMA JsNumbersTyped == \A p \in Seq(${INTEGERS}) : ${NUMBERS}(p) \in Seq(JsInts) /\ Len(${NUMBERS}(p)) \in Nat
  <1> TAKE p \in Seq(${INTEGERS})
  <1>1. ASSUME NEW j \in 1..Len(p) PROVE [type |-> "number", value |-> [e |-> 0, i |-> p[j], k |-> "int", m |-> <<>>, neg |-> (p[j] < 0)]] \in JsInts
    <2>1. p[j] \in ${INTEGERS} OBVIOUS
    <2> QED BY <2>1, JsIsIntMember
  <1> QED BY <1>1 DEF ${NUMBERS}
LEMMA JsNumbersCons == \A s \in Seq(JsInts) : \A e \in JsInts : <<e>> \o s = [j \in 1..(Len(s) + 1) |-> IF j = 1 THEN e ELSE s[j - 1]]
  <1> TAKE s \in Seq(JsInts)
  <1> TAKE e \in JsInts
  <1>1. <<e>> \in Seq(JsInts) /\ Len(<<e>>) = 1 /\ <<e>>[1] = e /\ Len(s) \in Nat OBVIOUS
  <1>2. (<<e>> \o s) \in Seq(JsInts) /\ Len(<<e>> \o s) = Len(s) + 1 OBVIOUS
  <1>3. \A j \in 1..(Len(s) + 1) : (<<e>> \o s)[j] = IF j = 1 THEN e ELSE s[j - 1] BY <1>1
  <1> DEFINE f == <<e>> \o s
  <1>4. f = [j \in 1..Len(f) |-> f[j]] BY <1>2
  <1> QED BY <1>2, <1>3, <1>4
LEMMA JsNumbersNext == \A p \in Seq(${INTEGERS}) : p # <<>> =>
    ${NUMBERS}(p) = <<[type |-> "number", value |-> [e |-> 0, i |-> Head(p), k |-> "int", m |-> <<>>, neg |-> (Head(p) < 0)]]>> \o ${NUMBERS}(Tail(p))
  <1> SUFFICES ASSUME NEW p \in Seq(${INTEGERS}), p # <<>> PROVE ${NUMBERS}(p) = <<[type |-> "number", value |-> [e |-> 0, i |-> Head(p), k |-> "int", m |-> <<>>, neg |-> (Head(p) < 0)]]>> \o ${NUMBERS}(Tail(p)) OBVIOUS
  <1>1. Tail(p) \in Seq(${INTEGERS}) /\ Len(p) \in Nat /\ Len(Tail(p)) = Len(p) - 1 /\ Len(p) >= 1 /\ Head(p) \in ${INTEGERS} /\ Head(p) = p[1] OBVIOUS
  <1>2. \A j \in 2..Len(p) : Tail(p)[j - 1] = p[j] OBVIOUS
  <1> DEFINE e == [type |-> "number", value |-> [e |-> 0, i |-> Head(p), k |-> "int", m |-> <<>>, neg |-> (Head(p) < 0)]]
  <1>3. e \in JsInts BY <1>1, JsIsIntMember
  <1>4. ${NUMBERS}(Tail(p)) \in Seq(JsInts) BY <1>1, JsNumbersTyped
  <1>5. Len(${NUMBERS}(Tail(p))) = Len(p) - 1 BY <1>1 DEF ${NUMBERS}
  <1>6. \A j \in 2..Len(p) : ${NUMBERS}(Tail(p))[j - 1] = ${NUMBERS}(p)[j] BY SMT, <1>1, <1>2 DEF ${NUMBERS}
  <1>7. ${NUMBERS}(p) = [j \in 1..Len(p) |-> ${NUMBERS}(p)[j]] BY DEF ${NUMBERS}
  <1>8. ${NUMBERS}(p)[1] = e BY SMT, <1>1 DEF ${NUMBERS}
  <1> HIDE DEF e
  <1>9. <<e>> \o ${NUMBERS}(Tail(p)) = [j \in 1..Len(p) |-> IF j = 1 THEN e ELSE ${NUMBERS}(Tail(p))[j - 1]]
    <2>1. (Len(p) - 1) + 1 = Len(p) BY <1>1
    <2> QED BY <2>1, <1>3, <1>4, <1>5, JsNumbersCons
  <1> QED BY SMT, <1>1, <1>6, <1>7, <1>8, <1>9 DEF e`;

/** The TLA+ value of shape that an action's parameter called name holds. */
export const createArgument = (
  symbols: Symbols,
  shape: ArgumentShape,
  name: string,
  range: Interval,
): Value => {
  if (shape.kind === "integer") return createInteger(symbols, name);
  if (shape.kind === "boolean") return createBooleanSymbol(symbols, name);
  if (shape.kind === "literal") return shape.value;
  if (shape.kind === "array") return createSequenceArgument(symbols, name, range);
  if (shape.kind === "list") return createList(symbols, shape, name, range);
  if (shape.kind === "choice") {
    return addSymbol(symbols, {
      kind: "Choice",
      text: name,
      subject: name,
      options: shape.names.map((option) => ({ name: option, value: option })),
    });
  }
  return shape.kind === "record"
    ? createRecord(
        shape.fields.map((field) => [
          field.name,
          createArgument(symbols, field.shape, `${name}.${field.name}`, range),
        ]),
      )
    : createTuple(
        shape.elements.map((element, index) =>
          createArgument(symbols, element, `${name}[${index + 1}]`, range),
        ),
      );
};

/** The range of each integer in the parameter called name, and the facts that a proof takes of it. */
export const getArgumentParts = (
  shape: ArgumentShape,
  name: string,
  range: Interval,
): ShapedParts => {
  if (shape.kind === "boolean" || shape.kind === "literal") return { intervals: [], facts: [] };
  if (shape.kind === "integer") {
    return {
      intervals: [[name, range]],
      facts: [`${name} \\in ${getIntervalTerm(range)}`],
    };
  }
  if (shape.kind === "choice") {
    return {
      intervals: [],
      facts: [`${name} \\in {${shape.names.map((option) => formatValue(option)).join(", ")}}`],
    };
  }
  if (shape.kind === "array") {
    const numbers = `${NUMBERS}(${name})`;
    return {
      intervals: [[`Len(${numbers})`, { low: 0, high: Number.POSITIVE_INFINITY }]],
      facts: [`${numbers} \\in Seq(JsInts)`, `Len(${numbers}) \\in Nat`],
    };
  }
  if (shape.kind === "list") {
    return {
      intervals: [[`Len(${name})`, { low: 0, high: Number.POSITIVE_INFINITY }]],
      facts: [`${name} \\in Seq(${shape.set})`, `Len(${name}) \\in Nat`],
    };
  }
  const parts =
    shape.kind === "record"
      ? shape.fields.map((field) => getArgumentParts(field.shape, `${name}.${field.name}`, range))
      : shape.elements.map((element, index) =>
          getArgumentParts(element, `${name}[${index + 1}]`, range),
        );
  return {
    intervals: parts.flatMap((part) => part.intervals),
    facts: parts.flatMap((part) => part.facts),
  };
};

const createList = (symbols: Symbols, shape: ListShape, name: string, range: Interval) =>
  createSequence(symbols, {
    source: name,
    size: `Len(${name})`,
    set: shape.set,
    getElement: (term) => ({
      value: createArgument(symbols, shape.element, term, range),
      intervals: getArgumentParts(shape.element, term, range).intervals,
      facts: shape.element.fields.flatMap((field) =>
        field.shape.kind === "integer"
          ? []
          : getArgumentParts(field.shape, `${term}.${field.name}`, range).facts,
      ),
    }),
  });

const createSequenceArgument = (symbols: Symbols, name: string, range: Interval) =>
  createSequence(symbols, {
    source: name,
    size: `Len(${name})`,
    set: INTEGERS,
    getElement: (term) => ({
      value: createInteger(symbols, term),
      intervals: [[term, range]],
      facts: [],
    }),
  });

/** Gives StringUnits of a string that is one of a few the units of each of them. */
export const summarizeChoice: Summarize = (tracer, operator, args) => {
  if (operator !== "StringUnits") return undefined;
  const symbols = tracer.symbols;
  const choice = getSymbolic(symbols, args[0]);
  if (choice?.kind !== "Choice") return undefined;
  const options = choice.options.map((option) => ({
    name: option.name,
    value: evaluateApart(tracer, operator, [option.value]),
  }));
  const units: SymbolicChoice = {
    kind: "Choice",
    text: `${operator}(${choice.text})`,
    subject: choice.subject,
    options,
  };
  const result = addSymbol(symbols, units);
  symbols.reads.set(units.text, {
    value: result,
    facts: [getChoiceText(units)],
    intervals: [],
    lemmas: [],
    definitions: [],
    closed: options.map(
      (option) => `${operator}(${formatValue(option.name)}) = ${formatValue(option.value)}`,
    ),
  });
  return createSummary(result, {});
};

/** Gives the calls that convert a sequence of integers to an array's elements their values. */
export const summarizeConverted: Summarize = (tracer, operator, args) => {
  const symbols = tracer.symbols;
  const argument = args.at(-1);
  const sequence = argument === undefined ? undefined : getSymbolic(symbols, argument);
  if (!CONVERTER.test(operator) || sequence?.kind !== "Sequence" || sequence.set !== INTEGERS) {
    return undefined;
  }
  const source = `${NUMBERS}(${sequence.source})`;
  const numbers = createSequence(symbols, {
    source,
    size: `Len(${source})`,
    set: "JsInts",
    getElement: (term) => ({
      value: createSymbolicNumber(symbols, `${term}.value.i`),
      intervals: [[`${term}.value.i`, symbols.range]],
      facts: [],
    }),
  });
  if (operator.startsWith("Convert")) {
    return operator.startsWith("ConvertList")
      ? createSummary(
          createRecord([
            ["s", args[0]],
            ["args", numbers],
          ]),
          { names: [`${CONVERTED}${operator}`] },
        )
      : undefined;
  }
  return createSummary(
    createRecord([
      ["type", "larray"],
      ["elems", numbers],
    ]),
    { names: [`${CONVERTED}${operator}`] },
  );
};

/** The converters that the converter operator calls on each element. */
export const getElementConverters = (definition: Definition | undefined) =>
  definition?.kind === "Operator"
    ? [...getExpressionReferences(definition.body)].filter(
        (name) => name !== definition.name && CONVERTER.test(name),
      )
    : [];

/** The lemma that operator, whose element converters are given, converts a sequence of integers to their numbers. */
export const writeConvertedLemma = (operator: string, converters: readonly string[]) => {
  const definitions = [...converters, ...CONVERTED_DEFINITIONS].join(", ");
  if (operator.startsWith("Lower")) {
    return String.raw`LEMMA ${CONVERTED}${operator} == \A p \in Seq(${INTEGERS}) : ${operator}(p) = [elems |-> ${NUMBERS}(p), type |-> "larray"]
  <1> TAKE p \in Seq(${INTEGERS})
  <1>1. \A j \in 1..Len(p) : ${converters[0]}(p[j]) = [type |-> "number", value |-> [e |-> 0, i |-> p[j], k |-> "int", m |-> <<>>, neg |-> (p[j] < 0)]]
    BY SMT DEF ${INTEGERS}, ${definitions}
  <1> QED BY <1>1 DEF ${operator}, ${NUMBERS}`;
  }
  const goal = `JsDomain_${operator}(s, p) /\\ ${operator}(s, p) = [args |-> ${NUMBERS}(p), s |-> s]`;
  const body = `JsBody_${operator}`;
  const premise = `JsPremise_${operator}`;
  return String.raw`LEMMA ${CONVERTED}${operator} == \A s : \A p \in Seq(${INTEGERS}) : ${goal}
  <1> TAKE s
  <1>1. \A x \in ${INTEGERS} : ${converters[0]}(s, x) = [s |-> s, v |-> [type |-> "number", value |-> [e |-> 0, i |-> x, k |-> "int", m |-> <<>>, neg |-> (x < 0)]]]
    BY SMT DEF ${INTEGERS}, ${definitions}
  <1> DEFINE P(n) == \A p \in Seq(${INTEGERS}) : Len(p) = n => ${goal}
  <1>2. P(0)
    <2> SUFFICES ASSUME NEW p \in Seq(${INTEGERS}), Len(p) = 0 PROVE ${goal} OBVIOUS
    <2>1. p = <<>> /\ ${NUMBERS}(p) = <<>> BY DEF ${NUMBERS}
    <2>2. ${premise}(s, p) BY SMT, <2>1 DEF ${premise}
    <2>3. JsDomain_${operator}(s, p) BY <2>2, JsEnter_${operator}
    <2>4. ${body}(s, p) = [args |-> ${NUMBERS}(p), s |-> s] BY SMT, <2>1 DEF ${body}
    <2> QED BY <2>3, <2>4, JsUnfold_${operator}
  <1>3. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2> SUFFICES ASSUME NEW p \in Seq(${INTEGERS}), Len(p) = n + 1 PROVE ${goal} OBVIOUS
    <2>1. p # <<>> /\ Head(p) \in ${INTEGERS} /\ Tail(p) \in Seq(${INTEGERS}) /\ Len(Tail(p)) = n OBVIOUS
    <2>2. JsDomain_${operator}(s, Tail(p)) /\ ${operator}(s, Tail(p)) = [args |-> ${NUMBERS}(Tail(p)), s |-> s] BY <1>3, <2>1
    <2>3. ${premise}(s, p) BY SMT, <1>1, <2>1, <2>2 DEF ${premise}
    <2>4. JsDomain_${operator}(s, p) BY <2>3, JsEnter_${operator}
    <2>5. ${body}(s, p) = [args |-> ${NUMBERS}(p), s |-> s] BY SMT, <1>1, <2>1, <2>2, JsNumbersNext DEF ${body}
    <2> QED BY <2>4, <2>5, JsUnfold_${operator}
  <1> HIDE DEF P
  <1>4. \A n \in Nat : P(n) BY <1>2, <1>3, NatInduction, Isa
  <1> QED BY <1>4 DEF P`;
};
