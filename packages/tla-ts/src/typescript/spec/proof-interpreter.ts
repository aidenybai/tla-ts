import type { CompiledSource } from "../../compile";
import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import { applyFunction, createRecord, createTuple, type Value } from "../../values";
import { getExpressionReferences } from "./proof-expressions";
import {
  createLoopSummaries,
  getCounterDefinition,
  getCounterFact,
  writeLoopLemma,
  type LoopSummary,
} from "./proof-loops";
import type { Slice } from "./proof-slice";
import type { LiftedOperator } from "./proof-lift";
import { ASSUMED_FACT, getCallSteps } from "./proof-steps";
import {
  canBeFalse,
  createSymbolicNumber,
  findHeapFamily,
  getFamilyState,
  getFamilyInteger,
  getInstanceArgument,
  type HeapFamily,
} from "./proof-family";
import { assumeRange, createInteger, startPath, type Interval } from "./proof-symbols";
import {
  addInstance,
  addParameter,
  createTerms,
  nameFamily,
  getTerm,
  startScope,
  type Terms,
} from "./proof-terms";
import {
  createTracer,
  evaluateName,
  getCondition,
  tracePaths,
  type TracedCall,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

/** An action that runs only through JS.tla's interpreter, with the operator that gives its successors. */
export interface InterpretedAction {
  name: string;
  operator: string;
  /** The parameters that range over JsIntRange, which the operator's tuple holds after the state. */
  parameters: readonly string[];
}

interface FieldModel {
  kind: "fields";
  fields: readonly string[];
}

interface HeapModel {
  kind: "heap";
  /** The invariants that run only through JS.tla's interpreter, which a lemma proves of every state of the family. */
  checks: readonly InterpretedAction[];
}

/** The state an action steps: a model whose fields are JS integers, or JS.tla's whole state. */
export type TracedModel = FieldModel | HeapModel;

/** The paths of each interpreted action, over a symbolic model or a family of whole states. */
export interface TracedActions {
  tracer: Tracer;
  summaries: LoopSummary[];
  /** The range of each integer that each action's step starts from, by its term. */
  intervals: ReadonlyMap<string, ReadonlyMap<string, Interval>>;
  /** The model that each action's step applies to. */
  model: Value;
  family: HeapFamily | undefined;
  paths: Map<string, TracedPath[]>;
  /** The paths of each interpreted invariant over the family. */
  checks: { check: InterpretedAction; paths: TracedPath[] }[];
  /** The definitions that the traces call, which a proof slice keeps. */
  operators: Set<string>;
}

/** The text that proves which states an action can go to, and the facts and lemmas it cites. */
export interface ActionProofs {
  /** The model that the action's step applies to, as a term. */
  model: string;
  /** The range of each integer that each action's step starts from, which the paths' conditions split. */
  ranges: Map<string, string[]>;
  /** Each action's successors: the conditions of its paths and the states each goes to. */
  successors: Map<string, string>;
  /** The steps that prove each action's successors, at level 2, citing the model's step. */
  proofs: Map<string, string[]>;
  /** The invariants that each action that leaves the family can break. */
  broken: Map<string, Set<string>>;
  /** The conjuncts of each action's guard: that each path's integers stay in JsIntRange. */
  guards: Map<string, string[]>;
  /** The lemma that proves each interpreted invariant of every state of the family. */
  checks: Map<string, string>;
  definitions: string[];
  facts: string[];
  lemmas: string[];
  /** The facts that hold of the spec's values, as ASSUMEs after the functions they name, for TLC to check. */
  closed: string[];
}

const PATH_LIMIT = 40;
const LOOP_OPERATORS = ["LoopRun", "LoopRunNext", "LoopFrom", "LoopFromThen", "IsSuspended", "Val"];
export const FAMILY_VARIABLE = "jsC";

export const HEAP_BASE = "JsHeapBase";
export const INITIAL_FAMILY = "JsInitialFamily";
const DEFINED_NAME = /\bJs\w+\b/g;
export const FAMILY = "JsFamily";

const getNumber = (number: number) => (number < 0 ? `(${number})` : String(number));

/** The TLA+ range of interval. */
export const getIntervalTerm = (interval: Interval) =>
  `${getNumber(interval.low)}..${getNumber(interval.high)}`;

/** The name of the lemma that proves the interpreted invariant name of every state of the family. */
export const getCheckName = (name: string) => `JsCheck_${name}`;

const getSuccessors = (path: TracedPath) =>
  typeof path.result === "object" && path.result.kind === "Set" ? path.result.elements : [];

const addOperators = (calls: readonly TracedCall[], operators: Set<string>) => {
  for (const call of calls) {
    operators.add(call.operator);
    addOperators(call.calls, operators);
  }
};

const getPaths = (
  tracer: Tracer,
  steps: readonly InterpretedAction[],
  getState: () => Value,
  getIntervals: (step: InterpretedAction) => ReadonlyMap<string, Interval>,
) => {
  const paths = new Map<string, TracedPath[]>();
  for (const step of steps) {
    try {
      const getArgs = () => [
        createTuple([
          getState(),
          ...step.parameters.map((parameter) => createInteger(tracer.symbols, parameter)),
        ]),
      ];
      paths.set(
        step.name,
        tracePaths(tracer, step.operator, getArgs, getIntervals(step), PATH_LIMIT),
      );
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
    }
  }
  return paths;
};

const findFamily = (
  tracer: Tracer,
  actions: readonly InterpretedAction[],
  checks: readonly InterpretedAction[],
) => {
  try {
    return findHeapFamily(
      tracer,
      actions.map((action) => action.operator),
      checks.map((check) => check.operator),
    );
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError)) throw error;
    return undefined;
  }
};

/** Traces each action's step over a model whose fields are JS integers in JsIntRange, or over the family of whole states the spec reaches. */
export const traceActions = (
  spec: CompiledSource,
  actions: readonly InterpretedAction[],
  variable: string,
  model: TracedModel,
): TracedActions => {
  const parameters = new Set(actions.flatMap((action) => action.parameters));
  const loops = createLoopSummaries([FAMILY_VARIABLE, ...parameters]);
  const tracer = createTracer(spec, (inner, operator, args) => {
    if (operator === "NumFromInt") assumeRange(inner.symbols, args[0], range, "JsIntRange");
    return loops.summarize(inner, operator, args);
  });
  const limit = evaluateName(tracer, "IntLimit");
  if (typeof limit !== "number") throw new TlaTypeScriptError("tla-ts can't read IntLimit");
  const range = { low: 1 - limit, high: limit - 1 };
  const family = model.kind === "heap" ? findFamily(tracer, actions, model.checks) : undefined;
  const fields = model.kind === "fields" ? model.fields : [];
  const intervals = new Map(
    family === undefined
      ? fields.map((field) => [`${variable}.${field}.value.i`, range])
      : [[FAMILY_VARIABLE, family.range]],
  );
  startPath(tracer.symbols, [], intervals);
  const start =
    family === undefined ? undefined : getFamilyState(tracer.symbols, family, FAMILY_VARIABLE);
  let traced: Value = false;
  const getState = () => {
    traced =
      start ??
      createRecord(
        fields.map((field) => [
          field,
          createSymbolicNumber(tracer.symbols, `${variable}.${field}.value.i`),
        ]),
      );
    return traced;
  };
  const getIntervals = (step: InterpretedAction) =>
    new Map([...intervals, ...step.parameters.map((parameter) => [parameter, range] as const)]);
  const paths =
    model.kind === "heap" && family === undefined
      ? new Map<string, TracedPath[]>()
      : getPaths(tracer, actions, getState, getIntervals);
  const checks =
    model.kind === "heap" && family !== undefined
      ? model.checks.flatMap((check) => {
          const found = getPaths(tracer, [check], getState, getIntervals).get(check.name);
          return found === undefined ? [] : [{ check, paths: found }];
        })
      : [];
  const operators = new Set(LOOP_OPERATORS);
  for (const entries of [...paths.values(), ...checks.map((entry) => entry.paths)]) {
    for (const path of entries) addOperators(path.calls, operators);
  }
  for (const summary of loops.summaries) {
    addOperators(summary.iteration.calls, operators);
    for (const exit of summary.exits) addOperators(exit.calls, operators);
  }
  return {
    tracer,
    summaries: loops.summaries,
    intervals: new Map(actions.map((action) => [action.name, getIntervals(action)])),
    model: traced,
    family,
    paths,
    checks,
    operators,
  };
};

const isFunction = (value: Value): value is Extract<Value, { kind: "Function" }> =>
  typeof value === "object" && value.kind === "Function";

const planLoops = (summaries: readonly LoopSummary[], terms: Terms) =>
  new Map(
    summaries.flatMap((summary, index) => {
      const parameter = summary.parameter;
      const family = summary.state;
      const result = summary.result;
      for (const variable of [...summary.bound, parameter]) addParameter(terms, variable);
      terms.definitions.push(getCounterDefinition(summary));
      const lemma = { name: `JsLoop${index + 1}`, fact: getCounterFact(summary) };
      return summary.calls.map((call) => {
        const state = call[0];
        if (isFunction(state) && isFunction(family)) {
          terms.plans.set(state, {
            operator: `JsLoopF${index + 1}`,
            parameter,
            family,
            argument: "0",
            instances: [
              { value: applyFunction(result, "s"), family, argument: summary.counter },
              {
                value: applyFunction(applyFunction(result, "c"), "value"),
                family: summary.value,
                argument: summary.counter,
              },
            ],
          });
        }
        addInstance(terms, call[3], summary.value, parameter, "0");
        return [call, lemma] as const;
      });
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
  const family = traced.family;
  const base = family?.base ?? constants.get("ModelBase");
  if (base === undefined) throw new TlaTypeScriptError("tla-ts can't read the model's base state");
  const terms = createTerms(tracer.symbols, base, family === undefined ? "ModelBase" : HEAP_BASE);
  if (isFunction(traced.model) && family !== undefined) {
    nameFamily(terms, traced.model, undefined, FAMILY, FAMILY_VARIABLE);
  }
  const facts = new Map<string, string>();
  const lifted = new Map<string, LiftedOperator | undefined>();
  const lemmas = planLoops(traced.summaries, terms);
  const options = {
    tracer,
    definitions: slice.definitions,
    unfoldings: slice.unfoldings,
    constants,
    terms,
    lemmas,
    modelValues,
    facts,
    lifted,
  };
  const model = getTerm(traced.model, terms);
  const broken = new Map<string, Set<string>>();
  for (const [name, paths] of traced.paths) {
    if (family === undefined) break;
    for (const path of paths) {
      for (const state of getSuccessors(path)) {
        const argument = getInstanceArgument(
          tracer.symbols,
          family,
          traced.model,
          FAMILY_VARIABLE,
          state,
        );
        if (argument !== undefined) {
          addInstance(terms, state, traced.model, FAMILY_VARIABLE, argument);
          continue;
        }
        const names = broken.get(name) ?? new Set();
        broken.set(name, names);
        for (const entry of traced.checks) {
          if (canBeFalse(tracer, entry.check.operator, state, path.intervals)) {
            names.add(entry.check.name);
          }
        }
      }
    }
  }
  const writeCases = (
    paths: readonly TracedPath[],
    guard: string,
    getGoal: (path: TracedPath) => { statement: string; by: string },
  ) => {
    const lines: string[] = [];
    for (const [index, path] of paths.entries()) {
      startScope(terms);
      const steps = getCallSteps(path, { ...options, level: 3 });
      const condition = getCondition(path);
      const label = `<2>${index + 1}`;
      const goal = getGoal(path);
      const reached = `<3>${steps.count + 1}`;
      const assumed = path.assumed.join(" /\\ ");
      lines.push(
        `${label}. CASE ${condition}`,
        ...(assumed === ""
          ? [`  <3> USE ${label}, <1>0`]
          : [
              `  <3>0. ${assumed}`,
              `    BY JsSMT, ${label}, <1>0 DEF ${guard}`,
              `  <3> USE ${label}, <1>0, <3>0`,
            ]),
        ...steps.lines.map((line) => `  ${line}`),
        `  ${reached}. ${goal.statement}`,
        `    BY JsSMT, ${[...steps.roots, "<1>0"].join(", ")} ${goal.by}`,
        `  <3> QED BY JsSMT, ${reached}, ${label}`,
      );
    }
    lines.push(
      `<2> QED BY JsSMT, ${paths.map((_path, index) => `<2>${index + 1}`).join(", ")}, <1>0`,
    );
    return lines;
  };
  const successors = new Map<string, string>();
  const proofs = new Map<string, string[]>();
  const guards = new Map<string, string[]>();
  for (const [name, paths] of traced.paths) {
    const disjuncts: string[] = [];
    const lines = writeCases(paths, `JsGuard_${name}`, (path) => {
      const states = getSuccessors(path).map((state) => getTerm(state, terms));
      const condition = [getCondition(path), ...path.facts].join(" /\\ ");
      for (const state of states) disjuncts.push(`(${condition} /\\ ${variable}' = ${state})`);
      return {
        statement: `${variable}' \\in {${states.join(", ")}}`,
        by: `DEF ${name}, ApplyTo`,
      };
    });
    successors.set(name, disjuncts.length === 0 ? "FALSE" : disjuncts.join("\n      \\/ "));
    proofs.set(name, lines);
    guards.set(
      name,
      paths.flatMap((path) =>
        path.assumed.length === 0
          ? []
          : [`(${getCondition(path)}) => (${path.assumed.join(" /\\ ")})`],
      ),
    );
  }
  const checks = new Map<string, string>();
  for (const entry of traced.checks) {
    const paths = entry.paths;
    if (family === undefined || paths.some((path) => path.assumed.length > 0)) continue;
    const range = getIntervalTerm(family.range);
    const holds = `ApplyTo(${entry.check.operator}, <<${model}>>)`;
    checks.set(
      entry.check.name,
      [
        `LEMMA ${getCheckName(entry.check.name)} == \\A ${FAMILY_VARIABLE} \\in ${range} : ${holds}`,
        `  <1> TAKE ${FAMILY_VARIABLE} \\in ${range}`,
        `  <1>0. ${FAMILY_VARIABLE} \\in ${range} OBVIOUS`,
        `  <1>1. ${holds}`,
        ...writeCases(paths, "TRUE", () => ({ statement: holds, by: "DEF ApplyTo" })).map(
          (line) => `    ${line}`,
        ),
        "  <1> QED BY <1>1",
      ].join("\n"),
    );
  }
  const lemmaTexts = traced.summaries.map((summary, index) =>
    writeLoopLemma(summary, `JsLoop${index + 1}`, options),
  );
  if (family !== undefined) {
    facts.set(
      INITIAL_FAMILY,
      `InitialSet = {${FAMILY}(${getTerm(getFamilyInteger(family, family.base) ?? false, terms)})}`,
    );
  }
  const liftedOperators = [...lifted.values()].filter((entry) => entry !== undefined);
  const definitions = [
    ...liftedOperators.flatMap((entry) => entry.definitions),
    ...(family === undefined ? [] : [`${HEAP_BASE} == CHOOSE jsS \\in InitialSet : TRUE`]),
    ...terms.definitions,
  ];
  const named = new Map(
    definitions.flatMap((definition): [string, string][] => {
      const name = /^(Js\w+?)(?:\(.*?\))? == /.exec(definition)?.[1];
      return name === undefined ? [] : [[name, definition]];
    }),
  );
  const getNames = (text: string) =>
    (text.match(DEFINED_NAME) ?? []).filter((name) => named.has(name));
  const tlcFacts = [...facts].filter((entry) => !ASSUMED_FACT.test(entry[0]));
  const pending = tlcFacts.flatMap((entry) => getNames(entry[1]));
  const needed = new Set<string>();
  while (pending.length > 0) {
    const name = pending.pop() ?? "";
    if (needed.has(name)) continue;
    needed.add(name);
    pending.push(...getNames(named.get(name) ?? ""));
  }
  return {
    model,
    ranges: new Map(
      [...traced.intervals].map((action) => [
        action[0],
        [...action[1]].map((entry) => `${entry[0]} \\in ${getIntervalTerm(entry[1])}`),
      ]),
    ),
    successors,
    proofs,
    broken,
    guards,
    checks,
    definitions,
    facts: [...facts].map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    lemmas: [...liftedOperators.map((entry) => entry.proof), ...lemmaTexts],
    closed: [
      ...[...named].flatMap((entry) => (needed.has(entry[0]) ? [entry[1]] : [])),
      ...tlcFacts.map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    ],
  };
};
