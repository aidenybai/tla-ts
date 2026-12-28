import { TlaTypeScriptError } from "../../errors";
import { bindValue, evaluate, type Closure } from "../../evaluate";
import { applyFunction, createRecord, createTuple } from "../../values";
import type { OperatorDefinition } from "../../ast";
import { getKeyName } from "../../resolve";
import { applyOperators, mapExpression } from "./proof-expressions";
import { printOperator } from "./proof-recursion";
import { printExpression } from "./proof-slice";
import { getCallSteps, type StepOptions } from "./proof-steps";
import {
  createBooleanSymbol,
  createInteger,
  createSequence,
  EVERY_INTEGER,
  getSymbolic,
  type SymbolicSequence,
} from "./proof-symbols";
import { getRecordField, getTerm, startScope, type Terms } from "./proof-terms";
import {
  evaluateCall,
  getCondition,
  getOperatorText,
  traceApart,
  traceCall,
  tracePaths,
  type Callback,
  type Summarize,
  type Tracer,
} from "./proof-trace";

/** The module of sums over sequences, by induction on their lengths. */
export const SUMS_MODULE = String.raw`---- MODULE JsSums ----
EXTENDS Integers, NaturalsInduction, TLAPS
JsSums(ns) == CHOOSE g : g = [i \in Nat |-> IF i = 0 THEN 0 ELSE g[i - 1] + ns[i]]
JsSum(ns, n) == JsSums(ns)[n]
LEMMA JsNaturals == \A S : 0 \in S /\ (\A n \in Nat : n \in S => n + 1 \in S) => \A n \in Nat : n \in S
  <1> TAKE S
  <1> DEFINE P(n) == 0 \in S /\ (\A k \in Nat : k \in S => k + 1 \in S) => n \in S
  <1>1. P(0) /\ \A n \in Nat : P(n) => P(n + 1) OBVIOUS
  <1> HIDE DEF P
  <1>2. \A n \in Nat : P(n) BY <1>1, NatInduction, Isa
  <1> QED BY <1>2 DEF P
LEMMA JsSumNext == \A ns : JsSum(ns, 0) = 0 /\ \A n \in Nat : JsSum(ns, n + 1) = JsSum(ns, n) + ns[n + 1]
  <1> TAKE ns
  <1>1. ASSUME NEW f, NatInductiveDefHypothesis(f, 0, LAMBDA v, k : v + ns[k])
        PROVE NatInductiveDefConclusion(f, 0, LAMBDA v, k : v + ns[k])
    BY <1>1, NatInductiveDef, Isa
  <1> DEFINE D(v, k) == v + ns[k]
  <1>2. NatInductiveDefHypothesis(JsSums(ns), 0, D) BY DEF NatInductiveDefHypothesis, JsSums
  <1>3. \A k \in Nat : JsSums(ns)[k] = IF k = 0 THEN 0 ELSE JsSums(ns)[k - 1] + ns[k]
    BY <1>1, <1>2 DEF NatInductiveDefConclusion
  <1> QED BY <1>3 DEF JsSum
LEMMA JsSumSame == \A ns, ms : \A n \in Nat : (\A k \in 1..n : ns[k] = ms[k]) => JsSum(ns, n) = JsSum(ms, n)
  <1> TAKE ns, ms
  <1> DEFINE P(n) == (\A k \in 1..n : ns[k] = ms[k]) => JsSum(ns, n) = JsSum(ms, n)
  <1>1. P(0) BY JsSumNext
  <1>2. \A n \in Nat : P(n) => P(n + 1) BY JsSumNext
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1> QED BY <1>3 DEF P
LEMMA JsSumInt == \A ns : \A n \in Nat : (\A k \in 1..n : ns[k] \in Int) => JsSum(ns, n) \in Int
  <1> TAKE ns
  <1> DEFINE P(n) == (\A k \in 1..n : ns[k] \in Int) => JsSum(ns, n) \in Int
  <1>1. P(0) BY JsSumNext
  <1>2. \A n \in Nat : P(n) => P(n + 1) BY JsSumNext
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1> QED BY <1>3 DEF P
JsIsIterated(f, start, Step(_)) == f = CHOOSE g : g = [i \in Nat |-> IF i = 0 THEN start ELSE Step(g[i - 1])]
JsIterates(f, start, Step(_)) == f = [i \in Nat |-> IF i = 0 THEN start ELSE Step(f[i - 1])]
THEOREM JsIteratedNext == ASSUME NEW Step(_), NEW f, NEW start, JsIsIterated(f, start, Step) PROVE JsIterates(f, start, Step)
  <1> DEFINE D(v, k) == Step(v)
  <1>1. NatInductiveDefHypothesis(f, start, D) BY DEF NatInductiveDefHypothesis, JsIsIterated
  <1>2. NatInductiveDefConclusion(f, start, D)
    <2> HIDE DEF D
    <2> QED BY <1>1, NatInductiveDef, Isa
  <1> QED BY <1>2 DEF NatInductiveDefConclusion, JsIterates
JsRun(next, start) == CHOOSE f : f = [i \in Nat |-> IF i = 0 THEN start ELSE next[<<i - 1, f[i - 1]>>]]
LEMMA JsRunNext == \A next, start : JsRun(next, start)[0] = start /\ \A n \in Nat : JsRun(next, start)[n + 1] = next[<<n, JsRun(next, start)[n]>>]
  <1> TAKE next, start
  <1>1. ASSUME NEW f, NatInductiveDefHypothesis(f, start, LAMBDA v, k : next[<<k - 1, v>>])
        PROVE NatInductiveDefConclusion(f, start, LAMBDA v, k : next[<<k - 1, v>>])
    BY <1>1, NatInductiveDef, Isa
  <1> DEFINE D(v, k) == next[<<k - 1, v>>]
  <1>2. NatInductiveDefHypothesis(JsRun(next, start), start, D) BY DEF NatInductiveDefHypothesis, JsRun
  <1>3. \A k \in Nat : JsRun(next, start)[k] = IF k = 0 THEN start ELSE next[<<k - 1, JsRun(next, start)[k - 1]>>]
    BY <1>1, <1>2 DEF NatInductiveDefConclusion
  <1> QED BY <1>3
LEMMA JsRunTyped == \A next, start, S : start \in S /\ (\A n \in Nat, r \in S : next[<<n, r>>] \in S) => \A n \in Nat : JsRun(next, start)[n] \in S
  <1> SUFFICES ASSUME NEW next, NEW start, NEW S, start \in S, \A n \in Nat, r \in S : next[<<n, r>>] \in S PROVE \A n \in Nat : JsRun(next, start)[n] \in S
    OBVIOUS
  <1> DEFINE T == {n \in Nat : JsRun(next, start)[n] \in S}
  <1>1. 0 \in T /\ \A n \in Nat : n \in T => n + 1 \in T BY JsRunNext
  <1> HIDE DEF T
  <1>2. \A n \in Nat : n \in T BY <1>1, JsNaturals
  <1> QED BY <1>2 DEF T
JsSquare(n) == n * n
LEMMA JsSquareNext == JsSquare(0) = 0 /\ \A n \in Nat : JsSquare(n) \in Int /\ JsSquare(n + 1) = JsSquare(n) + 2 * n + 1
  BY SMT DEF JsSquare
====
`;

/** What the array methods of JS.tla that run a callback return, over the results rs that the callback gives. */
export const CALLBACK_LEMMAS = String.raw`JsEvery(rs) == LET i == LFirst(rs, LTruthy) IN IF i = 0 THEN True ELSE IF rs[i].type = "bail" THEN LBail ELSE False
JsSome(rs) == LET i == LFirst(rs, LAMBDA r : ~LTruthy(r)) IN IF i = 0 THEN False ELSE IF rs[i].type = "bail" THEN LBail ELSE True
JsKept(rs, n) == SelectSeq([i \in 1..n |-> i], LAMBDA i : LTruthy(rs[i]))
JsOnes(rs, n) == JsSum([i \in 1..n |-> IF LTruthy(rs[i]) THEN 1 ELSE 0], n)
LEMMA JsLeast == \A S \in SUBSET Nat : S # {} => (CHOOSE i \in S : \A k \in S : i <= k) \in S
  <1> SUFFICES ASSUME NEW S \in SUBSET Nat, S # {} PROVE \E i \in S : \A k \in S : i <= k
    OBVIOUS
  <1>1. PICK n \in S : TRUE OBVIOUS
  <1> DEFINE P(m) == m \in S
  <1>2. \E m \in Nat : P(m) /\ \A k \in 0..m - 1 : ~P(k)
    <2> HIDE DEF P
    <2>1. \E m \in Nat : P(m) BY <1>1 DEF P
    <2> QED BY <2>1, SmallestNatural, Isa
  <1> QED BY <1>2
JsNormal(rs, n) == n \in Nat /\ DOMAIN rs = 1..n /\ \A i \in 1..n : rs[i].type # "bail" /\ LTruthy(rs[i]) \in BOOLEAN
LEMMA JsEveryResult == \A rs, n : JsNormal(rs, n) => JsEvery(rs) = [type |-> "boolean", value |-> \A i \in 1..n : LTruthy(rs[i])]
  <1> SUFFICES ASSUME NEW rs, NEW n, JsNormal(rs, n) PROVE JsEvery(rs) = [type |-> "boolean", value |-> \A i \in 1..n : LTruthy(rs[i])]
    OBVIOUS
  <1> DEFINE stops == {i \in DOMAIN rs : rs[i].type = "bail" \/ ~LTruthy(rs[i])}
  <1>1. stops \in SUBSET Nat /\ 0 \notin stops BY DEF JsNormal
  <1>2. CASE stops = {} BY <1>2 DEF JsNormal, JsEvery, LFirst, True
  <1>3. CASE stops # {}
    <2>1. (CHOOSE i \in stops : \A k \in stops : i <= k) \in stops BY Zenon, <1>1, <1>3, JsLeast
    <2> QED BY Zenon, <1>1, <1>3, <2>1 DEF JsNormal, JsEvery, LFirst, False
  <1> QED BY <1>2, <1>3
LEMMA JsSomeResult == \A rs, n : JsNormal(rs, n) => JsSome(rs) = [type |-> "boolean", value |-> \E i \in 1..n : LTruthy(rs[i])]
  <1> SUFFICES ASSUME NEW rs, NEW n, JsNormal(rs, n) PROVE JsSome(rs) = [type |-> "boolean", value |-> \E i \in 1..n : LTruthy(rs[i])]
    OBVIOUS
  <1> DEFINE stops == {i \in DOMAIN rs : rs[i].type = "bail" \/ ~~LTruthy(rs[i])}
  <1>1. stops \in SUBSET Nat /\ 0 \notin stops BY DEF JsNormal
  <1>2. CASE stops = {} BY <1>2 DEF JsNormal, JsSome, LFirst, False
  <1>3. CASE stops # {}
    <2>1. (CHOOSE i \in stops : \A k \in stops : i <= k) \in stops BY Zenon, <1>1, <1>3, JsLeast
    <2> QED BY Zenon, <1>1, <1>3, <2>1 DEF JsNormal, JsSome, LFirst, True
  <1> QED BY <1>2, <1>3
LEMMA JsKeptNext == \A rs : JsKept(rs, 0) = <<>> /\ \A n \in Nat :
     JsKept(rs, n + 1) = IF LTruthy(rs[n + 1]) THEN Append(JsKept(rs, n), n + 1) ELSE JsKept(rs, n)
  <1> TAKE rs
  <1>1. JsKept(rs, 0) = <<>> BY DEF JsKept
  <1>2. ASSUME NEW n \in Nat PROVE JsKept(rs, n + 1) = IF LTruthy(rs[n + 1]) THEN Append(JsKept(rs, n), n + 1) ELSE JsKept(rs, n)
    <2>1. [i \in 1..n |-> i] \in Seq(Int) /\ Len([i \in 1..n |-> i]) = n /\ [i \in 1..(n + 1) |-> i] \in Seq(Int) OBVIOUS
    <2>2. Append([i \in 1..n |-> i], n + 1) \in Seq(Int) /\ Len(Append([i \in 1..n |-> i], n + 1)) = n + 1
          /\ \A i \in 1..(n + 1) : Append([i \in 1..n |-> i], n + 1)[i] = i
      BY Isa, <2>1, AppendProperties
    <2>3. Len([i \in 1..(n + 1) |-> i]) = n + 1 OBVIOUS
    <2>4. [i \in 1..(n + 1) |-> i] = Append([i \in 1..n |-> i], n + 1) BY <2>1, <2>2, <2>3, SeqEqual
    <2> QED BY <2>4 DEF JsKept
  <1> QED BY <1>1, <1>2
LEMMA JsKeptLen == \A rs : \A n \in Nat :
    /\ JsKept(rs, n) \in Seq(1..n)
    /\ Len(JsKept(rs, n)) = JsOnes(rs, n)
    /\ JsOnes(rs, n) \in 0..n
  <1> TAKE rs
  <1> DEFINE P(n) == JsKept(rs, n) \in Seq(1..n) /\ Len(JsKept(rs, n)) = JsOnes(rs, n) /\ JsOnes(rs, n) \in 0..n
  <1>0. \A n \in Nat : JsOnes(rs, n + 1) = JsOnes(rs, n) + IF LTruthy(rs[n + 1]) THEN 1 ELSE 0
    <2> TAKE n \in Nat
    <2> DEFINE a == [i \in 1..n |-> IF LTruthy(rs[i]) THEN 1 ELSE 0]
               b == [i \in 1..(n + 1) |-> IF LTruthy(rs[i]) THEN 1 ELSE 0]
    <2>1. \A k \in 1..n : a[k] = b[k] OBVIOUS
    <2>2. b[n + 1] = IF LTruthy(rs[n + 1]) THEN 1 ELSE 0 OBVIOUS
    <2> HIDE DEF a, b
    <2>3. JsSum(a, n) = JsSum(b, n) BY <2>1, JsSumSame
    <2>4. JsSum(b, n + 1) = JsSum(b, n) + b[n + 1] BY JsSumNext
    <2> QED BY <2>2, <2>3, <2>4 DEF JsOnes, a, b
  <1>1. P(0) BY JsKeptNext, JsSumNext DEF JsOnes
  <1>2. ASSUME NEW n \in Nat, P(n) PROVE P(n + 1)
    <2>1. JsKept(rs, n) \in Seq(1..(n + 1)) BY <1>2
    <2>2. CASE LTruthy(rs[n + 1])
      <3>1. JsKept(rs, n + 1) = Append(JsKept(rs, n), n + 1) BY <2>2, JsKeptNext
      <3>2. n + 1 \in 1..(n + 1) OBVIOUS
      <3>3. /\ Append(JsKept(rs, n), n + 1) \in Seq(1..(n + 1))
            /\ Len(Append(JsKept(rs, n), n + 1)) = Len(JsKept(rs, n)) + 1
        BY <2>1, <3>2, AppendProperties
      <3> QED BY <1>0, <1>2, <2>1, <2>2, <3>1, <3>3
    <2>3. CASE ~LTruthy(rs[n + 1]) BY <1>0, <1>2, <2>1, <2>3, JsKeptNext
    <2> QED BY <2>2, <2>3
  <1> HIDE DEF P
  <1>3. \A n \in Nat : P(n) BY <1>1, <1>2, NatInduction, Isa
  <1> QED BY <1>3 DEF P
JsFiltered(elems, rs) == [j \in DOMAIN JsKept(rs, Len(elems)) |-> elems[JsKept(rs, Len(elems))[j]]]
JsFilter(elems, rs) ==
  IF \E i \in DOMAIN rs : rs[i].type = "bail" THEN LBail ELSE
  LET kept == SelectSeq([i \in DOMAIN rs |-> i], LAMBDA i : LTruthy(rs[i]))
  IN LArray([j \in DOMAIN kept |-> elems[kept[j]]])
LEMMA JsFilterResult == \A S : \A s \in Seq(S) : \A rs : JsNormal(rs, Len(s)) /\ (\A e \in S : e.type # "bail") =>
    /\ JsFilter(s, rs) = [type |-> "larray", elems |-> JsFiltered(s, rs)]
    /\ JsFiltered(s, rs) \in Seq(S)
    /\ Len(JsFiltered(s, rs)) = JsOnes(rs, Len(s))
    /\ JsOnes(rs, Len(s)) \in 0..Len(s)
  <1> TAKE S
  <1> TAKE s \in Seq(S)
  <1> SUFFICES ASSUME NEW rs, JsNormal(rs, Len(s)), \A e \in S : e.type # "bail"
      PROVE /\ JsFilter(s, rs) = [type |-> "larray", elems |-> JsFiltered(s, rs)]
            /\ JsFiltered(s, rs) \in Seq(S)
            /\ Len(JsFiltered(s, rs)) = JsOnes(rs, Len(s))
            /\ JsOnes(rs, Len(s)) \in 0..Len(s)
    OBVIOUS
  <1> DEFINE k == JsKept(rs, Len(s))
  <1>1. k \in Seq(1..Len(s)) /\ Len(k) = JsOnes(rs, Len(s)) /\ JsOnes(rs, Len(s)) \in 0..Len(s) BY JsKeptLen
  <1>2. JsFiltered(s, rs) \in Seq(S) /\ Len(JsFiltered(s, rs)) = Len(k)
    <2> HIDE DEF k
    <2>1. [j \in DOMAIN k |-> s[k[j]]] \in Seq(S) /\ Len([j \in DOMAIN k |-> s[k[j]]]) = Len(k) BY <1>1
    <2> QED BY <2>1 DEF k, JsFiltered
  <1>3. JsFilter(s, rs) = LArray(JsFiltered(s, rs)) BY DEF JsFilter, JsNormal, JsKept, JsFiltered
  <1>4. LArray(JsFiltered(s, rs)) = [type |-> "larray", elems |-> JsFiltered(s, rs)] BY <1>2 DEF LArray
  <1> QED BY <1>1, <1>2, <1>3, <1>4`;

/** The operators of JS.tla that run a callback on each element of an array. */
export const COLLECTING_OPERATORS = ["LEvery", "LSome", "LFilter"];
/** The definitions that the lemmas of callbacks unfold, which a proof slice keeps. */
export const CALLBACK_DEFINITIONS = ["LResults", "LFirst", "LArray", "LBail", "True", "False"];
const ELEMENT = "jsElement";
const PATH_LIMIT = 8;
const LOCATION = { line: 0, column: 0 };

const getCallbackName = (callback: Callback) => `JsCallback${callback.index}`;

const traceCallback = (
  tracer: Tracer,
  closure: Closure,
  sequence: SymbolicSequence,
  index: number,
): Callback => {
  const element = sequence.getElement(ELEMENT, { terms: [], offset: 1 });
  const callback: Callback = {
    index,
    text: getOperatorText([closure]) ?? "",
    closure,
    set: sequence.set,
    element,
    paths: [],
  };
  const name = getCallbackName(callback);
  const run = () => {
    const result = traceCall(tracer, name, [element.value], () =>
      evaluate(closure.body, {
        environment: tracer.environment,
        scope: bindValue(undefined, closure.params[0].name, element.value),
        state: undefined,
        next: undefined,
      }),
    );
    if (getRecordField(result, "type") === "bail") {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a callback that JS.tla's native steps leave",
      );
    }
    return createTuple([result, evaluateCall(tracer, "LTruthy", [result])]);
  };
  callback.paths = traceApart(tracer, () =>
    tracePaths(tracer, name, run, new Map(element.intervals), PATH_LIMIT),
  );
  if (
    callback.paths.some((path) => path.assumed.length + path.facts.length + path.reads.size > 0)
  ) {
    throw new TlaTypeScriptError("tla-ts can't prove a callback that needs its element's range");
  }
  return callback;
};

/** Gives the calls of the array methods that run a callback on a symbolic sequence their values, in terms of what the callback keeps. */
export const createCallbackSummaries = () => {
  const callbacks: Callback[] = [];
  const summarize: Summarize = (tracer, operator, args, operators) => {
    if (!COLLECTING_OPERATORS.includes(operator)) return undefined;
    const symbols = tracer.symbols;
    const elements = getRecordField(args[0], "elems");
    const sequence = elements === undefined ? undefined : getSymbolic(symbols, elements);
    if (sequence?.kind !== "Sequence") return undefined;
    const closure = operators[0];
    if (closure?.kind !== "Closure" || sequence.dropped + sequence.added.length > 0) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${operator} on a sequence that a step changed`,
      );
    }
    const text = getOperatorText(operators);
    const known = callbacks.find((entry) => entry.text === text && entry.set === sequence.set);
    const callback = known ?? traceCallback(tracer, closure, sequence, callbacks.length + 1);
    if (known === undefined) callbacks.push(callback);
    const source = sequence.source;
    if (operator !== "LFilter") {
      const formula = operator === "LEvery" ? "JsAll" : "JsAny";
      const term = `${formula}${callback.index}(${source})`;
      const value = createBooleanSymbol(symbols, term);
      symbols.reads.set(term, {
        value,
        facts: [`${term} \\in BOOLEAN`],
        intervals: [],
        lemmas: [`JsKept${callback.index}`],
        definitions: [],
        closed: [],
      });
      return {
        result: createRecord([
          ["type", "boolean"],
          ["value", value],
        ]),
        calls: [],
        callback,
        lemma: undefined,
      };
    }
    const filtered = `JsFiltered${callback.index}(${source})`;
    const size = `JsTotal${callback.index}(${source})`;
    const high = (symbols.intervals.get(sequence.size) ?? EVERY_INTEGER).high;
    symbols.intervals.set(size, { low: 0, high });
    symbols.reads.set(`Len(${filtered})`, {
      value: createInteger(symbols, size),
      facts: [`${filtered} \\in Seq(${sequence.set})`, `${size} \\in 0..Len(${source})`],
      intervals: [],
      lemmas: [`JsFiltering${callback.index}`],
      definitions: [],
      closed: [],
    });
    return {
      result: createRecord([
        ["type", "larray"],
        ["elems", createSequence(symbols, { ...sequence, source: filtered, size })],
      ]),
      calls: [],
      callback,
      lemma: undefined,
    };
  };
  return { callbacks, summarize };
};

/** The operators that callback stands for in a proof, by name, whose bodies steps unfold. */
export const getCallbackDefinition = (callback: Callback): OperatorDefinition => ({
  kind: "Operator",
  name: getCallbackName(callback),
  params: [{ name: ELEMENT, arity: 0 }],
  body: applyOperators(
    mapExpression(callback.closure.body, (inner) => {
      if (inner.kind === "Identifier") return { ...inner, name: getKeyName(inner.name) };
      return inner.kind === "Apply" || inner.kind === "OperatorReference"
        ? { ...inner, operator: getKeyName(inner.operator) }
        : inner;
    }),
    new Map([
      [callback.closure.params[0].name, { kind: "Identifier", name: ELEMENT, location: LOCATION }],
    ]),
  ),
  isLocal: false,
  isRecursive: false,
  location: LOCATION,
});

/** Defines what callback gives and keeps, and how many elements of a sequence it keeps. */
export const defineCallback = (callback: Callback, terms: Terms) => {
  const index = callback.index;
  const kept = callback.paths.map((path) => {
    const truth = getTerm(applyFunction(path.result, 2), terms);
    return `(${getCondition(path)} /\\ ${truth})`;
  });
  terms.definitions.push(
    printOperator(getCallbackDefinition(callback)) ?? "",
    `JsKeeps${index}(${ELEMENT}) == ${kept.join(" \\/ ")}`,
    `JsAll${index}(jsSeq) == \\A jsIndex \\in 1..Len(jsSeq) : JsKeeps${index}(jsSeq[jsIndex])`,
    `JsAny${index}(jsSeq) == \\E jsIndex \\in 1..Len(jsSeq) : JsKeeps${index}(jsSeq[jsIndex])`,
    `JsResults${index}(jsSeq) == [jsIndex \\in 1..Len(jsSeq) |-> JsCallback${index}(jsSeq[jsIndex])]`,
    `JsTerm${index}(${ELEMENT}) == IF JsKeeps${index}(${ELEMENT}) THEN 1 ELSE 0`,
    `JsTotal${index}(jsSeq) == JsSum([jsIndex \\in 1..Len(jsSeq) |-> JsTerm${index}(jsSeq[jsIndex])], Len(jsSeq))`,
    `JsFiltered${index}(jsSeq) == JsFiltered(jsSeq, JsResults${index}(jsSeq))`,
  );
};

interface ElementSum {
  total: string;
  term: string;
  set: string;
  /** The definitions that show the sum as JsSum over the terms. */
  definitions: readonly string[];
  /** What proves that a term is an integer. */
  typed: string;
}

/** Lemmas of what a sum becomes where a step pushes to the sequence or pops it. */
export const writeSumLemmas = (sum: ElementSum) => {
  const definitions = sum.definitions.join(", ");
  return String.raw`LEMMA ${sum.total}Next == ${sum.total}(<<>>) = 0 /\ \A s \in Seq(${sum.set}), x \in ${sum.set} :
    ${sum.total}(s \o <<x>>) = ${sum.total}(s) + ${sum.term}(x)
  <1>1. ${sum.total}(<<>>) = 0 BY JsSumNext DEF ${definitions}
  <1>2. ASSUME NEW s \in Seq(${sum.set}), NEW x \in ${sum.set}
        PROVE ${sum.total}(s \o <<x>>) = ${sum.total}(s) + ${sum.term}(x)
    <2> DEFINE t == s \o <<x>>
               a == [i \in 1..Len(s) |-> ${sum.term}(s[i])]
               b == [i \in 1..Len(t) |-> ${sum.term}(t[i])]
    <2>1. Len(s) \in Nat /\ Len(t) = Len(s) + 1 /\ t[Len(s) + 1] = x /\ \A k \in 1..Len(s) : t[k] = s[k]
      OBVIOUS
    <2> HIDE DEF t
    <2>2. (\A k \in 1..Len(s) : a[k] = b[k]) /\ b[Len(s) + 1] = ${sum.term}(x) BY <2>1
    <2> HIDE DEF a, b
    <2>3. JsSum(a, Len(s)) = JsSum(b, Len(s)) BY <2>1, <2>2, JsSumSame
    <2>4. JsSum(b, Len(s) + 1) = JsSum(b, Len(s)) + b[Len(s) + 1] BY <2>1, JsSumNext
    <2>5. ${sum.total}(s) = JsSum(a, Len(s)) /\ ${sum.total}(t) = JsSum(b, Len(t)) BY DEF ${definitions}, a, b
    <2> QED BY <2>1, <2>2, <2>3, <2>4, <2>5 DEF t
  <1> QED BY <1>1, <1>2
LEMMA ${sum.total}Previous == \A s \in Seq(${sum.set}) : Len(s) > 0 =>
    ${sum.total}(SubSeq(s, 1, Len(s) - 1)) = ${sum.total}(s) - ${sum.term}(s[Len(s)])
  <1> TAKE s \in Seq(${sum.set})
  <1> SUFFICES ASSUME Len(s) > 0
      PROVE ${sum.total}(SubSeq(s, 1, Len(s) - 1)) = ${sum.total}(s) - ${sum.term}(s[Len(s)])
    OBVIOUS
  <1> DEFINE t == SubSeq(s, 1, Len(s) - 1)
             a == [i \in 1..Len(t) |-> ${sum.term}(t[i])]
             b == [i \in 1..Len(s) |-> ${sum.term}(s[i])]
  <1>1. Len(t) \in Nat /\ Len(s) = Len(t) + 1 /\ \A k \in 1..Len(t) : t[k] = s[k] OBVIOUS
  <1> HIDE DEF t
  <1>2. (\A k \in 1..Len(t) : a[k] = b[k]) /\ b[Len(t) + 1] = ${sum.term}(s[Len(s)]) BY <1>1
  <1>3. (\A k \in 1..Len(s) : b[k] \in Int) /\ ${sum.term}(s[Len(s)]) \in Int BY ${sum.typed}
  <1> HIDE DEF a, b
  <1>4. JsSum(a, Len(t)) = JsSum(b, Len(t)) BY <1>1, <1>2, JsSumSame
  <1>5. JsSum(b, Len(t) + 1) = JsSum(b, Len(t)) + b[Len(t) + 1] BY <1>1, JsSumNext
  <1>6. ${sum.total}(t) = JsSum(a, Len(t)) /\ ${sum.total}(s) = JsSum(b, Len(s)) BY DEF ${definitions}, a, b
  <1>7. JsSum(b, Len(t)) \in Int /\ ${sum.term}(s[Len(s)]) \in Int BY <1>1, <1>3, JsSumInt
  <1> QED BY <1>1, <1>2, <1>4, <1>5, <1>6, <1>7 DEF t`;
};

/** Lemmas of what callback keeps of each element, and of the total over a sequence that a step pushes to or pops. */
export const writeCallbackLemmas = (
  callback: Callback,
  options: Omit<StepOptions, "level" | "used" | "unfolded">,
) => {
  const terms = options.terms;
  const index = callback.index;
  const set = callback.set;
  const element = getTerm(callback.element.value, terms);
  const intervals = callback.element.intervals.map((entry) => `${entry[0]} \\in JsIntRange`);
  const cases = callback.paths.flatMap((path, position) => {
    startScope(terms);
    const label = `<1>${position + 1}`;
    const steps = getCallSteps(path, {
      ...options,
      level: 2,
      used: ["<1>0", label],
      unfolded: [],
      guard: undefined,
    });
    return [
      `  ${label}. CASE ${getCondition(path)}`,
      ...steps.lines.map((line) => `    ${line}`),
      `    <2> QED BY JsSMT, ${steps.roots.join(", ")} DEF JsKeeps${index}`,
    ];
  });
  const labels = callback.paths.map((_path, position) => `<1>${position + 1}`).join(", ");
  return String.raw`LEMMA JsCalled${index} == \A ${ELEMENT} \in ${set} :
    /\ JsCallback${index}(${ELEMENT}).type # "bail"
    /\ LTruthy(JsCallback${index}(${ELEMENT})) = JsKeeps${index}(${ELEMENT})
  <1> TAKE ${ELEMENT} \in ${set}
  <1>0. ${[`${ELEMENT} = ${element}`, ...intervals, ...callback.element.facts].join(" /\\ ")}
    BY ${set}Member, Zenon
${cases.join("\n")}
  <1> QED BY JsSMT, <1>0, ${labels}
LEMMA JsNormal${index} == \A s \in Seq(${set}) :
    /\ JsNormal(JsResults${index}(s), Len(s))
    /\ \A i \in 1..Len(s) : LTruthy(JsResults${index}(s)[i]) = JsKeeps${index}(s[i])
  <1> TAKE s \in Seq(${set})
  <1>1. \A i \in 1..Len(s) : s[i] \in ${set} /\ JsResults${index}(s)[i] = JsCallback${index}(s[i])
    BY SMT DEF JsResults${index}
  <1>2. \A i \in 1..Len(s) : JsKeeps${index}(s[i]) \in BOOLEAN
    BY SMT DEF JsKeeps${index}
  <1>3. Len(s) \in Nat /\ DOMAIN JsResults${index}(s) = 1..Len(s)
    BY SMT DEF JsResults${index}
  <1> QED BY SMT, <1>1, <1>2, <1>3, JsCalled${index} DEF JsNormal
LEMMA JsFiltering${index} == \A s \in Seq(${set}) :
    /\ JsFilter(s, JsResults${index}(s)) = [type |-> "larray", elems |-> JsFiltered${index}(s)]
    /\ JsFiltered${index}(s) \in Seq(${set})
    /\ Len(JsFiltered${index}(s)) = JsTotal${index}(s)
    /\ JsTotal${index}(s) \in 0..Len(s)
  <1> TAKE s \in Seq(${set})
  <1> DEFINE a == [i \in 1..Len(s) |-> IF LTruthy(JsResults${index}(s)[i]) THEN 1 ELSE 0]
             b == [i \in 1..Len(s) |-> JsTerm${index}(s[i])]
  <1>1. \A e \in ${set} : e.type # "bail" BY SMT, ${set}Member
  <1>2. \A k \in 1..Len(s) : a[k] = b[k] BY JsNormal${index} DEF JsTerm${index}
  <1>3. Len(s) \in Nat OBVIOUS
  <1> HIDE DEF a, b
  <1>4. JsSum(a, Len(s)) = JsSum(b, Len(s)) BY <1>2, <1>3, JsSumSame
  <1>5. JsOnes(JsResults${index}(s), Len(s)) = JsTotal${index}(s) BY <1>4 DEF a, b, JsOnes, JsTotal${index}
  <1> QED BY SMT, <1>1, <1>5, JsNormal${index}, JsFilterResult DEF JsFiltered${index}
LEMMA JsKept${index} == \A s : JsAll${index}(s) \in BOOLEAN /\ JsAny${index}(s) \in BOOLEAN
  BY DEF JsAll${index}, JsAny${index}
LEMMA JsKeptNext${index} == JsAll${index}(<<>>) /\ ~JsAny${index}(<<>>) /\ \A s \in Seq(${set}), x \in ${set} :
    /\ JsAll${index}(s \o <<x>>) <=> JsAll${index}(s) /\ JsKeeps${index}(x)
    /\ JsAny${index}(s \o <<x>>) <=> JsAny${index}(s) \/ JsKeeps${index}(x)
  <1>1. JsAll${index}(<<>>) /\ ~JsAny${index}(<<>>) BY DEF JsAll${index}, JsAny${index}
  <1>2. ASSUME NEW s \in Seq(${set}), NEW x \in ${set}
        PROVE /\ JsAll${index}(s \o <<x>>) <=> JsAll${index}(s) /\ JsKeeps${index}(x)
              /\ JsAny${index}(s \o <<x>>) <=> JsAny${index}(s) \/ JsKeeps${index}(x)
    <2> DEFINE t == s \o <<x>>
    <2>1. Len(s) \in Nat /\ Len(t) = Len(s) + 1 /\ t[Len(s) + 1] = x /\ \A k \in 1..Len(s) : t[k] = s[k]
      OBVIOUS
    <2> HIDE DEF t
    <2> QED BY <2>1 DEF t, JsAll${index}, JsAny${index}
  <1> QED BY <1>1, <1>2
LEMMA JsKeptPrevious${index} == \A s \in Seq(${set}) : Len(s) > 0 =>
    /\ JsAll${index}(s) <=> JsAll${index}(SubSeq(s, 1, Len(s) - 1)) /\ JsKeeps${index}(s[Len(s)])
    /\ JsAny${index}(s) <=> JsAny${index}(SubSeq(s, 1, Len(s) - 1)) \/ JsKeeps${index}(s[Len(s)])
  <1> TAKE s \in Seq(${set})
  <1> DEFINE t == SubSeq(s, 1, Len(s) - 1)
  <1>1. Len(s) > 0 => Len(t) \in Nat /\ Len(s) = Len(t) + 1 /\ \A k \in 1..Len(t) : t[k] = s[k]
    OBVIOUS
  <1> HIDE DEF t
  <1> QED BY <1>1 DEF t, JsAll${index}, JsAny${index}
${writeSumLemmas({ total: `JsTotal${index}`, term: `JsTerm${index}`, set, definitions: [`JsTotal${index}`], typed: `DEF JsTerm${index}` })}`;
};

/** The lemma that part, which runs callback on a sequence, gives what the callback's lemmas say. */
export const writeCollectedLemma = (part: OperatorDefinition, callback: Callback) => {
  const index = callback.index;
  const operator = part.body.kind === "Apply" ? part.body.operator : "";
  const applied = `${part.name}([elems |-> s, type |-> "larray"])`;
  const head = `LEMMA JsCollect_${part.name} == \\A s \\in Seq(${callback.set}) :`;
  if (operator === "LFilter") {
    const lambda = getCallbackDefinition(callback).body;
    const results = printExpression(
      applyOperators(
        lambda,
        new Map([[ELEMENT, { kind: "Identifier", name: "c.elems[i]", location: LOCATION }]]),
      ),
    );
    return String.raw`${head}
    ${applied} = [type |-> "larray", elems |-> JsFiltered${index}(s)]
  <1> TAKE s \in Seq(${callback.set})
  <1> DEFINE c == [elems |-> s, type |-> "larray"]
             rs == [i \in DOMAIN c.elems |-> ${results}]
  <1>1. rs = JsResults${index}(s) /\ c.elems = s /\ c.type = "larray" BY SMT DEF JsResults${index}, JsCallback${index}
  <1> HIDE DEF c
  <1>2. ${part.name}(c) = IF c.type # "larray" THEN LBail ELSE JsFilter(c.elems, rs)
    BY Zenon DEF ${part.name}, LFilter, LResults, JsFilter
  <1> HIDE DEF rs
  <1> QED BY SMT, <1>1, <1>2, JsFiltering${index} DEF c`;
  }
  const isEvery = operator === "LEvery";
  const library = isEvery ? "JsEvery" : "JsSome";
  const formula = isEvery ? "JsAll" : "JsAny";
  return String.raw`${head}
    ${applied} = [type |-> "boolean", value |-> ${formula}${index}(s)]
  <1> TAKE s \in Seq(${callback.set})
  <1>1. ${applied} = ${library}(JsResults${index}(s))
    BY SMT DEF ${part.name}, ${operator}, LResults, JsResults${index}, JsCallback${index}, ${library}
  <1> QED BY SMT, <1>1, JsNormal${index}, ${library}Result DEF ${formula}${index}`;
};

/** The definitions that tell of each element what text, a condition on states, says of all of them. */
export const getElementDefinitions = (text: string) => [
  ...[...text.matchAll(/\bJs(?:All|Any)(\d+)\b/g)].flatMap((match) => [
    match[0],
    `JsKeeps${match[1]}`,
  ]),
  ...[...text.matchAll(/\bJsSearched(\d+)\b/g)].flatMap((match) => [
    match[0],
    `JsFound${match[1]}`,
    `JsFinds${match[1]}`,
  ]),
];

/** The lemmas and definitions that a step cites of the callbacks that text, a formula on states, mentions. */
export const getCallbackCites = (text: string) => {
  const getIndices = (pattern: RegExp) =>
    new Set([...text.matchAll(pattern)].map((match) => match[1]));
  const indices = getIndices(/\bJs(?:All|Any|Total)(\d+)\b/g);
  const summed = getIndices(/\bJsSummed(\d+)\b/g);
  const counted = [...getIndices(/\bJsLoopN(\d+)\b/g)];
  const searched = getIndices(/\bJsSearched(\d+)\b/g);
  return {
    isCounting: counted.length > 0,
    lemmas: [
      ...(indices.size + summed.size + searched.size === 0
        ? []
        : ["JsIsIntMember", "JsIsBoolMember"]),
      ...[...indices].flatMap((index) => [
        `JsKeptNext${index}`,
        `JsKeptPrevious${index}`,
        `JsTotal${index}Next`,
        `JsTotal${index}Previous`,
      ]),
      ...[...summed].flatMap((index) => [`JsSummed${index}Next`, `JsSummed${index}Previous`]),
      ...[...searched].flatMap((index) => [`JsSearchedNext${index}`, `JsSearchedPrevious${index}`]),
      ...(/\bJsHas\(/.test(text)
        ? ["JsHasNone", "JsHasNext", "JsIsIntMember", "JsIsSignedMember"]
        : []),
      ...counted.map((index) => `JsCounts${index}`),
      ...[...getIndices(/\bJsPartial(\d+)\b/g)].map((index) => `JsPartialNext${index}`),
    ],
    definitions: [
      ...[...indices].flatMap((index) => [`JsKeeps${index}`, `JsTerm${index}`]),
      ...[...summed].map((index) => `JsAddend${index}`),
      ...[...searched].map((index) => `JsFinds${index}`),
      ...counted.map((index) => `JsCounted${index}`),
      ...(counted.length === 0 ? [] : ["JsLists"]),
    ],
  };
};
