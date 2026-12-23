import { applyFunction, type Value } from "../../values";
import { createPremise, createSummary, PROPERTY } from "./proof-arrays";
import { createSymbolicNumber } from "./proof-shapes";
import {
  addLinear,
  createInteger,
  findLinear,
  getLinearText,
  getSymbolic,
  isAtLeastZero,
} from "./proof-symbols";
import { getRecordField } from "./proof-terms";
import type { Summarize } from "./proof-trace";

/** The lemma that gives JS.tla's absolute value of an integer. */
export const ABSOLUTE = "JsNumAbs";
/** The definitions that the lemmas of absolute values unfold, which a proof slice keeps. */
export const ABSOLUTE_DEFINITIONS = ["NumAbs", "NumUnaryMinus", "NumIntNum", "MkNum", "IntLimit"];

const HIGHEST = 1073741823;
const NEGATIVE = { terms: [], offset: -1 };

/** The absolute value of an integer, which keeps a step that takes one from splitting into two. */
export const ABSOLUTE_LEMMAS = String.raw`JsAbs(i) == IF i < 0 THEN 0 - i ELSE i
LEMMA JsAbsTyped == \A i \in JsIntRange : JsAbs(i) \in 0..${HIGHEST}
  BY SMT DEF JsAbs, JsIntRange, IntLimit
LEMMA JsIsAbsoluteMember == \A i \in JsIntRange : [type |-> "number", value |-> [e |-> 0, i |-> JsAbs(i), k |-> "int", m |-> <<>>, neg |-> FALSE]] \in JsInts
  <1> TAKE i \in JsIntRange
  <1>1. JsAbs(i) \in JsIntRange /\ FALSE = (JsAbs(i) < 0) BY SMT, JsAbsTyped DEF JsIntRange, IntLimit
  <1> QED BY Zenon, <1>1, JsIsIntMember
LEMMA ${ABSOLUTE} == \A x : \A i \in JsIntRange : x = [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)] =>
    NumAbs(x) = [e |-> 0, i |-> JsAbs(i), k |-> "int", m |-> <<>>, neg |-> FALSE]
  <1> TAKE x
  <1> TAKE i \in JsIntRange
  <1> HAVE x = [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> (i < 0)]
  <1>1. x.k = "int" /\ x.i = i /\ x.neg = (i < 0) OBVIOUS
  <1>2. CASE i < 0
    <2>1. i # 0 /\ -i = JsAbs(i) /\ ((-i) < 0) = FALSE BY SMT, <1>2 DEF JsAbs, JsIntRange, IntLimit
    <2>2. NumAbs(x) = NumIntNum(-i) BY SMT, <1>1, <1>2, <2>1 DEF NumAbs, NumUnaryMinus
    <2>3. NumIntNum(-i) = [k |-> "int", neg |-> FALSE, i |-> JsAbs(i), m |-> <<>>, e |-> 0] BY Zenon, <2>1 DEF NumIntNum, MkNum
    <2> QED BY Zenon, <2>2, <2>3
  <1>3. CASE ~(i < 0)
    <2>1. NumAbs(x) = x /\ JsAbs(i) = i /\ (i < 0) = FALSE BY SMT, <1>1, <1>3 DEF NumAbs, JsAbs
    <2> QED BY Zenon, <2>1
  <1> QED BY <1>2, <1>3`;

/** The lemmas that give the types of absolute values to a step whose goal is text. */
export const getNumberLemmas = (text: string) =>
  text.includes("JsAbs(") ? ["JsAbsTyped", "JsIsAbsoluteMember"] : [];

/** The definitions of absolute values that a step needs whose goal is text. */
export const getNumberDefinitions = (text: string) => (text.includes("JsAbs(") ? ["JsAbs"] : []);

/** Gives the absolute value of an integer of either sign one term. */
export const summarizeNumber: Summarize = (tracer, operator, args) => {
  if (operator !== "NumAbs" || getRecordField(args[0], "k") !== "int") return undefined;
  const symbols = tracer.symbols;
  const integer: Value = applyFunction(args[0], "i");
  const linear = findLinear(symbols, integer);
  if (
    linear === undefined ||
    getSymbolic(symbols, integer) === undefined ||
    isAtLeastZero(symbols, linear) ||
    isAtLeastZero(symbols, addLinear(NEGATIVE, linear, -1))
  ) {
    return undefined;
  }
  const text = getLinearText(linear);
  const absolute = `JsAbs(${text})`;
  symbols.intervals.set(absolute, { low: 0, high: HIGHEST });
  symbols.reads.set(absolute, {
    value: createInteger(symbols, absolute),
    facts: [`${absolute} \\in 0..${HIGHEST}`],
    intervals: [],
    lemmas: ["JsAbsTyped"],
    definitions: ["JsIntRange", "IntLimit"],
    closed: [],
  });
  const result = applyFunction(createSymbolicNumber(symbols, absolute), "value");
  return createSummary(result, {
    application: {
      names: [ABSOLUTE],
      finishing: undefined,
      hidden: new Map([[PROPERTY, args[0]]]),
      given: [
        createPremise(() => `${text} \\in JsIntRange`, { definitions: ["JsIntRange", "IntLimit"] }),
        createPremise(
          (writeTerm) =>
            `${PROPERTY} = ${writeTerm(applyFunction(createSymbolicNumber(symbols, text), "value"))}`,
        ),
      ],
      write: (writeTerm) => `NumAbs(${PROPERTY}) = ${writeTerm(result)}`,
      unfolded: [],
    },
  });
};
