import { applyFunction, type Value } from "../../values";
import {
  getSymbolic,
  instantiateValue,
  isSameValue,
  shiftValue,
  type Symbols,
} from "./proof-symbols";
import { getCallSteps, type StepOptions } from "./proof-steps";
import { addInstance, getTerm, startScope } from "./proof-terms";
import { tracePaths, type Summarize, type TracedPath, type Tracer } from "./proof-trace";

/** A loop whose iterations step a variable by one, which a lemma proves for every start. */
export interface LoopSummary {
  /** The arguments of the LoopFrom call that the lemma gives the value of. */
  call: readonly Value[];
  /** The variable that the family of loop states takes. */
  parameter: string;
  /** The term of the parameter at the call. */
  argument: string;
  /** The loop's state and value where the parameter is the variable. */
  state: Value;
  value: Value;
  low: number;
  /** The value of the parameter where the loop ends. */
  bound: number;
  /** The iteration that goes on to the state where the parameter is one more. */
  iteration: TracedPath;
  /** The iteration that ends the loop. */
  exit: TracedPath;
  /** The loop's result where the parameter is the bound. */
  result: Value;
}

const ITERATION_LIMIT = 8;

const getCompletionType = (result: Value) => applyFunction(applyFunction(result, "c"), "type");

const findAffine = (
  symbols: Symbols,
  value: Value,
): { variable: string; offset: number } | undefined => {
  if (typeof value !== "object") return undefined;
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind === "Integer") return symbolic.affine;
  if (value.kind !== "Function") return undefined;
  for (const inner of value.range) {
    const found = findAffine(symbols, inner);
    if (found !== undefined) return found;
  }
  return undefined;
};

const traceIteration = (tracer: Tracer, args: readonly Value[], parameter: string, low: number) => {
  const symbols = tracer.symbols;
  const saved = {
    path: symbols.path,
    taken: symbols.taken,
    assumed: symbols.assumed,
    intervals: symbols.intervals,
    stack: [...tracer.stack],
  };
  const paths = tracePaths(
    tracer,
    "ProgramLoopIteration",
    () => [...args],
    new Map([[parameter, { low, high: Number.POSITIVE_INFINITY }]]),
    ITERATION_LIMIT,
  );
  symbols.path = saved.path;
  symbols.taken = saved.taken;
  symbols.assumed = saved.assumed;
  symbols.intervals = saved.intervals;
  tracer.stack.length = 0;
  tracer.stack.push(...saved.stack);
  return paths;
};

/** Summarizes each LoopFrom call past a loop's first chunk whose iterations step a variable by one. */
export const createLoopSummaries = () => {
  const summaries: LoopSummary[] = [];
  const summarize: Summarize = (tracer, operator, args) => {
    if (operator !== "LoopFrom" || args[4] === 0) return undefined;
    const symbols = tracer.symbols;
    const affine = findAffine(symbols, args[3]) ?? findAffine(symbols, args[0]);
    if (affine === undefined) return undefined;
    const parameter = `jsLoop${summaries.length + 1}`;
    const state = shiftValue(symbols, args[0], affine.variable, parameter, affine.offset);
    const value = shiftValue(symbols, args[3], affine.variable, parameter, affine.offset);
    const low =
      (symbols.intervals.get(affine.variable)?.low ?? Number.NEGATIVE_INFINITY) + affine.offset;
    const paths = traceIteration(tracer, [state, args[1], args[2], value], parameter, low);
    const iterations = paths.filter((path) => getCompletionType(path.result) === "iterate");
    const exits = paths.filter((path) => getCompletionType(path.result) === "normal");
    if (iterations.length !== 1 || exits.length !== 1) return undefined;
    if (paths.some((path) => path.assumed.length > 0)) return undefined;
    const iteration = iterations[0];
    const exit = exits[0];
    const bound = exit.intervals.get(parameter)?.low;
    if (
      bound === undefined ||
      iteration.intervals.get(parameter)?.high !== bound - 1 ||
      !isSameValue(symbols, applyFunction(exit.result, "s"), state) ||
      !isSameValue(
        symbols,
        applyFunction(iteration.result, "s"),
        shiftValue(symbols, state, parameter, parameter, -1),
      ) ||
      !isSameValue(
        symbols,
        applyFunction(applyFunction(iteration.result, "c"), "value"),
        shiftValue(symbols, value, parameter, parameter, -1),
      )
    ) {
      return undefined;
    }
    const result = instantiateValue(symbols, exit.result, parameter, bound);
    summaries.push({
      call: args,
      parameter,
      argument:
        affine.offset === 0
          ? affine.variable
          : `${affine.variable} ${affine.offset > 0 ? "+" : "-"} ${Math.abs(affine.offset)}`,
      state,
      value,
      low,
      bound,
      iteration,
      exit,
      result,
    });
    return result;
  };
  return { summaries, summarize };
};

const getNumber = (number: number) => (number < 0 ? `(${number})` : String(number));

const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);

/** A theorem that the summary's LoopFrom call finishes with its result from every start, by induction. */
export const writeLoopLemma = (
  summary: LoopSummary,
  name: string,
  options: Omit<StepOptions, "level">,
) => {
  const terms = options.terms;
  const parameter = summary.parameter;
  const pattern = new RegExp(`\\b${parameter}\\b`, "g");
  const substitute = (text: string, argument: string) => text.replace(pattern, `(${argument})`);
  getTerm(summary.call[0], terms);
  startScope(terms);
  const iterationState = applyFunction(summary.iteration.result, "s");
  const iterationValue = applyFunction(applyFunction(summary.iteration.result, "c"), "value");
  addInstance(terms, iterationState, summary.state, parameter, `${parameter} + 1`);
  addInstance(terms, iterationValue, summary.value, parameter, `${parameter} + 1`);
  addInstance(terms, applyFunction(summary.exit.result, "s"), summary.state, parameter, parameter);
  addInstance(
    terms,
    applyFunction(applyFunction(summary.exit.result, "c"), "value"),
    summary.value,
    parameter,
    parameter,
  );
  const family = getTerm(summary.state, terms);
  const value = getTerm(summary.value, terms);
  const context = getTerm(summary.call[1], terms);
  const loop = getTerm(summary.call[2], terms);
  const result = getTerm(summary.result, terms);
  const next = getTerm(summary.iteration.result, terms);
  const exit = getTerm(summary.exit.result, terms);
  const low = getNumber(summary.low);
  const bound = getNumber(summary.bound);
  const args = (argument: string, chunk: string) =>
    `${substitute(family, argument)}, ${context}, ${loop}, ${substitute(value, argument)}, ${chunk}`;
  const run = (argument: string, chunk: string) => `LoopRun(${args(argument, chunk)})`;
  const iteration = getCallSteps(summary.iteration, { ...options, level: 2 });
  const exitSteps = getCallSteps(summary.exit, { ...options, level: 2 });
  const iterate = `ProgramLoopIteration(${substitute(family, parameter)}, ${context}, ${loop}, ${substitute(value, parameter)})`;
  const step = (argument: string) => substitute(next, `${argument} - 1`);
  const unfoldRun = (label: string, argument: string, chunk: string, cited: string) => [
    `${label}1. JsPremise_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT${cited} DEF JsPremise_LoopRun`,
    `${label}2. JsDomain_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}1, JsEnter_LoopRun`,
    `${label}3. ${run(argument, chunk)} = JsBody_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}2, JsUnfold_LoopRun`,
  ];
  return [
    `THEOREM ${name} == \\A ${parameter} \\in ${low}..${bound}, jsK \\in Nat :`,
    `  /\\ JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    `  /\\ LoopFrom(${args(parameter, "jsK")}) = ${result}`,
    `<1> DEFINE RunOk(${parameter}, jsK) == \\/ ${run(parameter, "jsK")} = ${result}`,
    `                              \\/ \\E jsNext \\in (${parameter} + 1)..${bound} : ${run(parameter, "jsK")} = ${step("jsNext")}`,
    `<1> DEFINE P(jsK) == \\A ${parameter} \\in ${low}..${bound} : JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    `<1> DEFINE Q(jsN) == \\A ${parameter} \\in ${low}..${bound} : ${bound} - ${parameter} = jsN => \\A jsK \\in Nat :`,
    `                       JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ LoopFrom(${args(parameter, "jsK")}) = ${result}`,
    "<1> DEFINE S(jsN) == \\A jsM \\in 0..jsN : Q(jsM)",
    "<1> HIDE DEF RunOk, P, Q, S",
    `<1>1. \\A ${parameter} \\in ${low}..(${bound} - 1) : ${iterate} = ${next}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in ${low}..(${bound} - 1) PROVE ${iterate} = ${next}`,
    "    OBVIOUS",
    ...indent(iteration.lines),
    `  <2> QED BY JsSMT, ${iteration.roots.join(", ")}`,
    `<1>2. \\A ${parameter} \\in ${bound}..${bound} : ${iterate} = ${exit}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in ${bound}..${bound} PROVE ${iterate} = ${exit}`,
    "    OBVIOUS",
    ...indent(exitSteps.lines),
    `  <2> QED BY JsSMT, ${exitSteps.roots.join(", ")}`,
    "<1>3. P(0)",
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in ${low}..${bound} PROVE JsDomain_LoopRun(${args(parameter, "0")}) /\\ RunOk(${parameter}, 0)`,
    "    BY DEF P",
    ...indent(unfoldRun("<2>", parameter, "0", "")),
    `  <2>4. JsBody_LoopRun(${args(parameter, "0")}) = ${iterate}`,
    "    BY JsSMT DEF JsBody_LoopRun",
    `  <2>5. CASE ${parameter} < ${bound}`,
    `    <3>1. ${parameter} + 1 \\in (${parameter} + 1)..${bound} /\\ ${run(parameter, "0")} = ${step(`${parameter} + 1`)}`,
    "      BY JsSMT, <2>3, <2>4, <2>5, <1>1",
    "    <3> QED BY JsSMT, <2>2, <3>1 DEF RunOk",
    `  <2>6. CASE ${parameter} = ${bound}`,
    "    BY JsSMT, <2>2, <2>3, <2>4, <2>6, <1>2 DEF RunOk",
    "  <2> QED BY JsSMT, <2>5, <2>6",
    "<1>4. \\A jsK \\in Nat : P(jsK) => P(jsK + 1)",
    `  <2> SUFFICES ASSUME NEW jsK \\in Nat, P(jsK), NEW ${parameter} \\in ${low}..${bound} PROVE JsDomain_LoopRun(${args(parameter, "jsK + 1")}) /\\ RunOk(${parameter}, jsK + 1)`,
    "    BY DEF P",
    `  <2>1. JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    "    BY JsSMT DEF P",
    `  <2>2. CASE ${run(parameter, "jsK")} = ${result}`,
    `    <3>1. JsPremise_LoopRunNext(${loop}, jsK + 1, ${result})`,
    "      BY JsSMT DEF JsPremise_LoopRunNext",
    `    <3>2. JsDomain_LoopRunNext(${loop}, jsK + 1, ${result})`,
    "      BY JsSMT, <3>1, JsEnter_LoopRunNext",
    ...indent(indent(unfoldRun("<3>1", parameter, "jsK + 1", ", <2>1, <2>2, <3>2"))),
    `    <3>4. JsBody_LoopRun(${args(parameter, "jsK + 1")}) = LoopRunNext(${loop}, jsK + 1, ${run(parameter, "jsK")})`,
    "      BY JsSMT DEF JsBody_LoopRun",
    `    <3>5. LoopRunNext(${loop}, jsK + 1, ${result}) = JsBody_LoopRunNext(${loop}, jsK + 1, ${result})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopRunNext",
    `    <3>6. JsBody_LoopRunNext(${loop}, jsK + 1, ${result}) = ${result}`,
    "      BY JsSMT DEF JsBody_LoopRunNext",
    "    <3> QED BY JsSMT, <2>2, <3>12, <3>13, <3>4, <3>5, <3>6 DEF RunOk",
    `  <2>3. CASE \\E jsNext \\in (${parameter} + 1)..${bound} : ${run(parameter, "jsK")} = ${step("jsNext")}`,
    `    <3>1. PICK jsNext \\in (${parameter} + 1)..${bound} : ${run(parameter, "jsK")} = ${step("jsNext")}`,
    "      BY <2>3",
    `    <3>2. JsDomain_LoopRun(${args("jsNext", "jsK")}) /\\ RunOk(jsNext, jsK)`,
    "      BY JsSMT, <3>1 DEF P",
    `    <3>3. JsPremise_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>2 DEF JsPremise_LoopRunNext, Val",
    `    <3>4. JsDomain_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>3, JsEnter_LoopRunNext",
    ...indent(indent(unfoldRun("<3>5", parameter, "jsK + 1", ", <2>1, <3>1, <3>4"))),
    `    <3>6. JsBody_LoopRun(${args(parameter, "jsK + 1")}) = LoopRunNext(${loop}, jsK + 1, ${run(parameter, "jsK")})`,
    "      BY JsSMT DEF JsBody_LoopRun",
    `    <3>7. LoopRunNext(${loop}, jsK + 1, ${step("jsNext")}) = JsBody_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>4, JsUnfold_LoopRunNext",
    `    <3>8. JsBody_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")}) = ${run("jsNext", "jsK")}`,
    "      BY JsSMT DEF JsBody_LoopRunNext, Val",
    "    <3> QED BY JsSMT, <3>1, <3>2, <3>52, <3>53, <3>6, <3>7, <3>8 DEF RunOk",
    "  <2> QED BY <2>1, <2>2, <2>3 DEF RunOk",
    "<1>5. \\A jsK \\in Nat : P(jsK)",
    "  BY <1>3, <1>4, NatInduction, Isa",
    "<1>6. \\A jsN \\in Nat : (\\A jsM \\in 0..(jsN - 1) : Q(jsM)) => Q(jsN)",
    `  <2> SUFFICES ASSUME NEW jsN \\in Nat, \\A jsM \\in 0..(jsN - 1) : Q(jsM), NEW ${parameter} \\in ${low}..${bound}, ${bound} - ${parameter} = jsN, NEW jsK \\in Nat`,
    `               PROVE JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ LoopFrom(${args(parameter, "jsK")}) = ${result}`,
    "    BY DEF Q",
    `  <2>1. JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    "    BY JsSMT, <1>5 DEF P",
    `  <2>2. CASE ${run(parameter, "jsK")} = ${result}`,
    `    <3>1. JsPremise_LoopFromThen(${loop}, jsK, ${result})`,
    "      BY JsSMT DEF JsPremise_LoopFromThen, IsSuspended",
    `    <3>2. JsDomain_LoopFromThen(${loop}, jsK, ${result})`,
    "      BY JsSMT, <3>1, JsEnter_LoopFromThen",
    `    <3>3. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <2>2, <3>2 DEF JsPremise_LoopFrom, IsSuspended",
    `    <3>4. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>3, JsEnter_LoopFrom",
    `    <3>5. LoopFrom(${args(parameter, "jsK")}) = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>4, JsUnfold_LoopFrom",
    `    <3>6. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${result})`,
    "      BY JsSMT, <2>2 DEF JsBody_LoopFrom, IsSuspended",
    `    <3>7. LoopFromThen(${loop}, jsK, ${result}) = JsBody_LoopFromThen(${loop}, jsK, ${result})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopFromThen",
    `    <3>8. JsBody_LoopFromThen(${loop}, jsK, ${result}) = ${result}`,
    "      BY JsSMT DEF JsBody_LoopFromThen, IsSuspended",
    "    <3> QED BY JsSMT, <3>4, <3>5, <3>6, <3>7, <3>8",
    `  <2>3. CASE \\E jsNext \\in (${parameter} + 1)..${bound} : ${run(parameter, "jsK")} = ${step("jsNext")}`,
    `    <3>1. PICK jsNext \\in (${parameter} + 1)..${bound} : ${run(parameter, "jsK")} = ${step("jsNext")}`,
    "      BY <2>3",
    `    <3>2. Q(${bound} - jsNext)`,
    "      BY JsSMT, <3>1",
    `    <3>3. JsDomain_LoopFrom(${args("jsNext", "jsK + 1")}) /\\ LoopFrom(${args("jsNext", "jsK + 1")}) = ${result}`,
    "      BY JsSMT, <3>1, <3>2 DEF Q",
    `    <3>4. JsPremise_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>3 DEF JsPremise_LoopFromThen, IsSuspended, Val",
    `    <3>5. JsDomain_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>4, JsEnter_LoopFromThen",
    `    <3>6. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>1, <3>5 DEF JsPremise_LoopFrom, IsSuspended, Val",
    `    <3>7. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>6, JsEnter_LoopFrom",
    `    <3>8. LoopFrom(${args(parameter, "jsK")}) = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>7, JsUnfold_LoopFrom",
    `    <3>9. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>1 DEF JsBody_LoopFrom, IsSuspended, Val",
    `    <3>10. LoopFromThen(${loop}, jsK, ${step("jsNext")}) = JsBody_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>5, JsUnfold_LoopFromThen",
    `    <3>11. JsBody_LoopFromThen(${loop}, jsK, ${step("jsNext")}) = LoopFrom(${args("jsNext", "jsK + 1")})`,
    "      BY JsSMT DEF JsBody_LoopFromThen, IsSuspended, Val",
    "    <3> QED BY JsSMT, <3>3, <3>7, <3>8, <3>9, <3>10, <3>11",
    "  <2> QED BY <2>1, <2>2, <2>3 DEF RunOk",
    "<1>7. \\A jsN \\in Nat : S(jsN)",
    "  <2>1. S(0)",
    "    BY JsSMT, <1>6 DEF S",
    "  <2>2. \\A jsN \\in Nat : S(jsN) => S(jsN + 1)",
    "    BY JsSMT, <1>6 DEF S",
    "  <2> QED BY <2>1, <2>2, NatInduction, Isa",
    `<1>8. \\A ${parameter} \\in ${low}..${bound} : Q(${bound} - ${parameter})`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in ${low}..${bound} PROVE Q(${bound} - ${parameter})`,
    "    OBVIOUS",
    `  <2>1. S(${bound} - ${parameter})`,
    "    BY JsSMT, <1>7",
    "  <2> QED BY JsSMT, <2>1 DEF S",
    `<1> SUFFICES ASSUME NEW ${parameter} \\in ${low}..${bound}, NEW jsK \\in Nat`,
    `             PROVE JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ LoopFrom(${args(parameter, "jsK")}) = ${result}`,
    "  OBVIOUS",
    `<1>9. Q(${bound} - ${parameter})`,
    "  BY <1>8",
    "<1> QED BY JsSMT, <1>9 DEF Q",
  ].join("\n");
};
