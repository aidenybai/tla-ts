import type { CompiledSource } from "../../compile";
import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import { evaluate } from "../../evaluate";
import { applyFunction, createRecord, createTuple, type Value } from "../../values";
import { getExpressionReferences } from "./proof-expressions";
import { createLoopSummaries, writeLoopLemma, type LoopSummary } from "./proof-loops";
import type { Slice } from "./proof-slice";
import { getCallSteps, getFunctionNames, MODEL_VALUE_PREFIX } from "./proof-steps";
import { applySymbolic, createInteger } from "./proof-symbols";
import {
  addInstance,
  addParameter,
  createTerms,
  getTerm,
  startScope,
  type Terms,
} from "./proof-terms";
import {
  createTracer,
  tracePaths,
  type TracedCall,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

/** An action that runs only through JS.tla's interpreter, with the operator that gives its successors. */
export interface InterpretedAction {
  name: string;
  operator: string;
}

/** The paths of each interpreted action, over a model whose fields are JS integers. */
export interface TracedActions {
  tracer: Tracer;
  summaries: LoopSummary[];
  /** The range of each of the model's integers, by its term. */
  intervals: ReadonlyMap<string, { low: number; high: number }>;
  /** The model that each action's step applies to. */
  model: Value;
  paths: Map<string, TracedPath[]>;
  /** The definitions that the traces call, which a proof slice keeps. */
  operators: Set<string>;
}

/** The text that proves which states an action can go to, and the facts and lemmas it cites. */
export interface ActionProofs {
  /** The model that the action's step applies to, as a term. */
  model: string;
  /** The range of each of the model's integers, which the paths' conditions split. */
  ranges: string[];
  /** Each action's successors: the conditions of its paths and the states each goes to. */
  successors: Map<string, string>;
  /** The steps that prove each action's successors, at level 2, citing the model's step. */
  proofs: Map<string, string[]>;
  definitions: string[];
  facts: string[];
  lemmas: string[];
  /** The facts that hold of the spec's values, as ASSUMEs after the functions they name, for TLC to check. */
  closed: string[];
}

const PATH_LIMIT = 40;
const LOCATION = { line: 0, column: 0 };
const LOOP_OPERATORS = ["LoopRun", "LoopRunNext", "LoopFrom", "LoopFromThen", "IsSuspended", "Val"];

const evaluateName = (tracer: Tracer, name: string) =>
  evaluate(
    { kind: "Identifier", name: tracer.environment.rootKeys.get(name) ?? name, location: LOCATION },
    { environment: tracer.environment, scope: undefined, state: undefined, next: undefined },
  );

const addOperators = (calls: readonly TracedCall[], operators: Set<string>) => {
  for (const call of calls) {
    operators.add(call.operator);
    addOperators(call.calls, operators);
  }
};

/** Traces each action's step over a model whose fields are JS integers in JsIntRange. */
export const traceActions = (
  spec: CompiledSource,
  actions: readonly InterpretedAction[],
  variable: string,
  fields: readonly string[],
): TracedActions => {
  const loops = createLoopSummaries();
  const tracer = createTracer(spec, loops.summarize);
  const limit = evaluateName(tracer, "IntLimit");
  if (typeof limit !== "number") throw new TlaTypeScriptError("tla-ts can't read IntLimit");
  const intervals = new Map(
    fields.map((field) => [`${variable}.${field}.value.i`, { low: 1 - limit, high: limit - 1 }]),
  );
  const getModel = () =>
    createRecord(
      fields.map((field) => {
        const integer = createInteger(tracer.symbols, `${variable}.${field}.value.i`);
        const negative = applySymbolic(tracer.symbols, "<", [integer, 0]) ?? false;
        return [
          field,
          createRecord([
            ["type", "number"],
            [
              "value",
              createRecord([
                ["k", "int"],
                ["neg", negative],
                ["i", integer],
                ["m", createTuple([])],
                ["e", 0],
              ]),
            ],
          ]),
        ];
      }),
    );
  let model: Value = false;
  const paths = new Map<string, TracedPath[]>();
  for (const action of actions) {
    try {
      paths.set(
        action.name,
        tracePaths(
          tracer,
          action.operator,
          () => {
            model = getModel();
            return [createTuple([model])];
          },
          intervals,
          PATH_LIMIT,
        ),
      );
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
    }
  }
  const operators = new Set(LOOP_OPERATORS);
  for (const entries of paths.values()) {
    for (const path of entries) addOperators(path.calls, operators);
  }
  for (const summary of loops.summaries) {
    addOperators(summary.iteration.calls, operators);
    addOperators(summary.exit.calls, operators);
  }
  return { tracer, summaries: loops.summaries, intervals, model, paths, operators };
};

const getCondition = (path: TracedPath) =>
  path.decisions.length === 0
    ? "TRUE"
    : path.decisions
        .map((decision) => (decision.value ? `(${decision.text})` : `~(${decision.text})`))
        .join(" /\\ ");

const isFunction = (value: Value): value is Extract<Value, { kind: "Function" }> =>
  typeof value === "object" && value.kind === "Function";

const planLoops = (summaries: readonly LoopSummary[], terms: Terms) =>
  new Map(
    summaries.map((summary, index) => {
      addParameter(terms, summary.parameter);
      const state = summary.call[0];
      const family = summary.state;
      const result = summary.result;
      if (isFunction(state) && isFunction(family)) {
        terms.plans.set(state, {
          operator: `JsLoopF${index + 1}`,
          parameter: summary.parameter,
          family,
          argument: summary.argument,
          instances: [
            {
              value: applyFunction(result, "s"),
              family: summary.state,
              argument: String(summary.bound),
            },
            {
              value: applyFunction(applyFunction(result, "c"), "value"),
              family: summary.value,
              argument: String(summary.bound),
            },
          ],
        });
      }
      addInstance(terms, summary.call[3], summary.value, summary.parameter, summary.argument);
      return [summary.call, `JsLoop${index + 1}`] as const;
    }),
  );

/** Proofs of each action's successors, through the steps of its traced paths. */
export const writeActionProofs = (
  traced: TracedActions,
  slice: Slice,
  modelValues: ReadonlySet<string>,
  variable: string,
): ActionProofs => {
  const tracer = traced.tracer;
  const referenced = new Set(
    [...traced.operators].flatMap((operator) => {
      const definition = slice.definitions.get(operator);
      return definition?.kind === "Operator" ? [...getExpressionReferences(definition.body)] : [];
    }),
  );
  const isConstant = (name: string) => {
    const definition = slice.definitions.get(name);
    return definition === undefined
      ? slice.cut.some((param) => param.name === name && param.arity === 0)
      : definition.kind === "Operator" && definition.params.length === 0;
  };
  const constants = new Map<string, Value>();
  for (const name of referenced) {
    if (traced.operators.has(name) || !isConstant(name)) continue;
    try {
      constants.set(name, evaluateName(tracer, name));
    } catch (error) {
      if (!(error instanceof TlaEvaluationError)) throw error;
    }
  }
  const base = constants.get("ModelBase");
  if (base === undefined) throw new TlaTypeScriptError("tla-ts can't read the model's base state");
  const terms = createTerms(tracer.symbols, base, "ModelBase");
  const facts = new Map<string, string>();
  const lemmas = planLoops(traced.summaries, terms);
  const options = {
    definitions: slice.definitions,
    unfoldings: slice.unfoldings,
    constants,
    terms,
    lemmas,
    modelValues,
    facts,
  };
  const model = getTerm(traced.model, terms);
  const successors = new Map<string, string>();
  const proofs = new Map<string, string[]>();
  for (const [name, paths] of traced.paths) {
    const disjuncts: string[] = [];
    const lines: string[] = [];
    for (const [index, path] of paths.entries()) {
      startScope(terms);
      const steps = getCallSteps(path.calls, { ...options, level: 3 });
      const condition = getCondition(path);
      const result = path.result;
      const states =
        typeof result === "object" && result.kind === "Set"
          ? result.elements.map((element) => getTerm(element, terms))
          : [];
      for (const state of states) disjuncts.push(`(${condition} /\\ ${variable}' = ${state})`);
      const label = `<2>${index + 1}`;
      const successor = `<3>${steps.count + 1}`;
      lines.push(
        `${label}. CASE ${condition}`,
        `  <3> USE ${label}, <1>0`,
        ...steps.lines.map((line) => `  ${line}`),
        `  ${successor}. ${variable}' \\in {${states.join(", ")}}`,
        `    BY SMT, ${steps.roots.join(", ")}, <1>0 DEF ${name}, ApplyTo`,
        `  <3> QED BY SMT, ${successor}, ${label}`,
      );
    }
    lines.push(
      `<2> QED BY SMT, ${paths.map((_path, index) => `<2>${index + 1}`).join(", ")}, <1>0`,
    );
    successors.set(name, disjuncts.length === 0 ? "FALSE" : disjuncts.join("\n      \\/ "));
    proofs.set(name, lines);
  }
  const lemmaTexts = traced.summaries.map((summary, index) =>
    writeLoopLemma(summary, `JsLoop${index + 1}`, options),
  );
  const getNumber = (number: number) => (number < 0 ? `(${number})` : String(number));
  const functions = new Map(
    terms.definitions.flatMap((definition): [string, string][] => {
      const name = /^(JsV\d+) == /.exec(definition)?.[1];
      return name === undefined ? [] : [[name, definition]];
    }),
  );
  const tlcFacts = [...facts].filter((entry) => !entry[0].startsWith(MODEL_VALUE_PREFIX));
  const pending = tlcFacts.flatMap((entry) => getFunctionNames(entry[1]));
  const named = new Set<string>();
  while (pending.length > 0) {
    const name = pending.pop() ?? "";
    if (named.has(name)) continue;
    named.add(name);
    pending.push(...getFunctionNames(functions.get(name) ?? ""));
  }
  return {
    model,
    ranges: [...traced.intervals].map(
      (entry) => `${entry[0]} \\in ${getNumber(entry[1].low)}..${getNumber(entry[1].high)}`,
    ),
    successors,
    proofs,
    definitions: terms.definitions,
    facts: [...facts].map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    lemmas: lemmaTexts,
    closed: [
      ...[...functions].flatMap((entry) => (named.has(entry[0]) ? [entry[1]] : [])),
      ...tlcFacts.map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    ],
  };
};
