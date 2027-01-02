import type { CompiledSpec } from "../../compile";
import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import { applyFunction, createTuple, type Value } from "../../values";
import { summarizeArrayWrite } from "./proof-array-writes";
import { summarizeArray } from "./proof-arrays";
import {
  COLLECTING_OPERATORS,
  createCallbackSummaries,
  defineCallback,
  getCallbackDefinition,
  writeCallbackLemmas,
  writeCollectedLemma,
} from "./proof-callbacks";
import { getExpressionReferences } from "./proof-expressions";
import {
  createLoopSummaries,
  type ProofVariables,
  defineLoop,
  getCounterFact,
  getExits,
  getExitState,
  writeLoopLemma,
  type LoopSummary,
  getArrived,
} from "./proof-loops";
import { defineGrown, defineRuns } from "./proof-growth";
import { getHeldLoop, type HeldLoop } from "./proof-held";
import { createWalkSummaries, planWalk, writeWalkLemma, type WalkSummary } from "./proof-walks";
import {
  createArgument,
  getArgumentParts,
  summarizeChoice,
  summarizeConverted,
} from "./proof-parameters";
import {
  createConversionSummaries,
  defineConverter,
  planConversion,
  writeConverterLemmas,
  writeRecordsLemma,
  type Conversion,
} from "./proof-records";
import type { Slice } from "./proof-slice";
import type { Arm } from "./proof-arms";
import { writeBranches, type Branch } from "./proof-branches";
import type { LiftedOperator } from "./proof-lift";
import {
  ASSUMED_FACT,
  EMPTY_FACT,
  getCallSteps,
  getDecisionLabel,
  getModelValueFact,
  type CollectedPart,
} from "./proof-steps";
import { summarizeHeap } from "./proof-heap-runs";
import { summarizeNumber } from "./proof-numbers";
import { summarizeCanonical } from "./proof-canonical";
import { summarizeSet, usesEmpty } from "./proof-sets";
import {
  createModelState,
  findModel,
  findResized,
  getModelParts,
  readModelState,
  type Model,
  type ProgramModule,
} from "./proof-model";
import { getVariableSet, type ShapedField } from "./proof-shapes";
import { getSuccessor, mergeSuccessors, type Successor } from "./proof-successors";
import { assumeRange, getIntervalTerm, startPath, type Interval } from "./proof-symbols";
import {
  addInstance,
  HEAP_BASE,
  addParameter,
  createTerms,
  getApplication,
  isFunction,
  nameFamily,
  getRecordField,
  getTerm,
  startScope,
  type Terms,
  type NamedState,
} from "./proof-terms";
import {
  createTracer,
  evaluateCall,
  evaluateName,
  getCondition,
  tracePaths,
  type Callback,
  type TracedCall,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

/** An action or invariant of the spec, with the JS.tla step that gives its successors or its truth. */
export interface SpecOperator {
  name: string;
  /** The spec's operator that states the step or the invariant. */
  definition: string;
  operator: string;
  /** The parameters that the operator's tuple holds after the state. */
  parameters: readonly ShapedField[];
}

/** What a proof traces of a compiled spec. */
export interface TraceOptions {
  actions: readonly SpecOperator[];
  checks: readonly SpecOperator[];
  /** The files of the program, the types of whose variables tell what the state holds. */
  modules: readonly ProgramModule[];
  /** The operators that the converter called name runs on each part of a value. */
  getConverters: (name: string) => readonly string[];
}

/** The paths of each action and invariant, over the states of a model. */
export interface TracedActions {
  tracer: Tracer;
  summaries: LoopSummary[];
  callbacks: Callback[];
  walks: WalkSummary[];
  conversions: Conversion[];
  model: Model;
  /** The state that each action and invariant applies to, over the model's variables. */
  state: Value;
  /** The states the spec starts in. */
  initial: readonly Value[];
  /** Whether the state is JS.tla's own, whose heap the steps name. */
  isHeap: boolean;
  /** The range of the integers that JS.tla holds as such. */
  range: Interval;
  paths: { action: SpecOperator; paths: TracedPath[] }[];
  checks: { check: SpecOperator; paths: TracedPath[] }[];
  /** The definitions that the traces call, which a proof slice keeps. */
  operators: Set<string>;
  /** The lemmas and definitions that give calls their values, by name. */
  cited: Set<string>;
}

/** The text that proves which states an action can go to, and the facts and lemmas it cites. */
export interface ActionProofs {
  /** The state of the model as a record of the program's variables, where it isn't JS.tla's own. */
  literal: string | undefined;
  /** The ranges and facts of the model's variables. */
  stateFacts: readonly string[];
  /** The set of the values of each variable of the model. */
  sets: readonly string[];
  /** The states the spec starts in. */
  initial: readonly Successor[];
  /** The proof of each lemma of tuples that a step cites, by name. */
  tuples: ReadonlyMap<string, string>;
  /** What each action's step knows of its parameters. */
  ranges: Map<string, string[]>;
  /** The states that each action goes to. */
  successors: Map<string, Successor[]>;
  /** The steps that prove each action's successors, at level 2, citing the model's step. */
  proofs: Map<string, string[]>;
  /** The loops whose iterations change several parts of a model. */
  loops: readonly HeldLoop[];
  /** The conjuncts of each action's guard: that each path's integers stay in JsIntRange. */
  guards: Map<string, string[]>;
  /** The conjuncts of the bounds that the invariants' integers stay in. */
  bounds: string[];
  /** The lemma of each invariant: that it holds of a state of the model where its own formula holds. */
  checks: Map<string, string>;
  definitions: string[];
  facts: string[];
  lemmas: string[];
  /** The facts that hold of the spec's values, as ASSUMEs after the functions they name, for TLC to check. */
  closed: string[];
}

const PATH_LIMIT = 40;
const LOOP_OPERATORS = ["LoopRun", "LoopRunNext", "LoopFrom", "LoopFromThen", "IsSuspended", "Val"];

const DEFINED_NAME = /\bJs\w+\b/g;
export const FAMILY = "JsFamily";
export const INITIAL_VALUES = "JsInitialValues";

/** The name of the lemma of the invariant name. */
export const getCheckName = (name: string) => `JsCheck_${name}`;

/** The operator that states of a model's variables what the invariant name does, in the terms of its paths. */
export const getHoldsName = (name: string) => `JsHolds_${name}`;

const getParameterIntervals = (step: SpecOperator, range: Interval) =>
  step.parameters.flatMap(
    (parameter) => getArgumentParts(parameter.shape, parameter.name, range).intervals,
  );

const getBoundNames = (step: SpecOperator) =>
  step.parameters.flatMap((parameter) =>
    parameter.shape.kind === "literal" ? [] : [parameter.name],
  );

const getVariableBounds = (model: Model) =>
  model.places.map((place) => `${place.variable} \\in ${getVariableSet(place.shape)}`);

/** Formula of every or some values of the variables of model, as quantifier says. */
export const quantifyModel = (quantifier: string, model: Model, formula: string) =>
  model.places.length === 0
    ? formula
    : `${quantifier} ${getVariableBounds(model).join(", ")} : ${formula}`;

/** The operator applied to the variables of model. */
export const applyToModel = (operator: string, model: Model) =>
  getApplication(
    operator,
    model.places.map((place) => place.variable),
  );

const getSuccessors = (path: TracedPath) =>
  typeof path.result === "object" && path.result.kind === "Set" ? path.result.elements : [];

const addOperators = (calls: readonly TracedCall[], operators: Set<string>, cited: Set<string>) => {
  for (const call of calls) {
    operators.add(call.operator);
    const lemma = call.lemma;
    for (const names of [lemma?.names, lemma?.definitions, lemma?.application?.names]) {
      for (const name of names ?? []) cited.add(name);
    }
    addOperators(call.calls, operators, cited);
  }
};

const findPaths = (
  tracer: Tracer,
  step: SpecOperator,
  state: Value,
  intervals: ReadonlyMap<string, Interval>,
  range: Interval,
): TracedPath[] | undefined => {
  const symbols = tracer.symbols;
  const run = () =>
    evaluateCall(tracer, step.operator, [
      createTuple([
        state,
        ...step.parameters.map((parameter) =>
          createArgument(symbols, parameter.shape, parameter.name, range),
        ),
      ]),
    ]);
  try {
    return tracePaths(
      tracer,
      step.operator,
      run,
      new Map([...intervals, ...getParameterIntervals(step, range)]),
      PATH_LIMIT,
    );
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError || error instanceof TlaEvaluationError)) throw error;
    return undefined;
  }
};

const canBeFalse = (
  tracer: Tracer,
  check: SpecOperator,
  state: Value,
  intervals: ReadonlyMap<string, Interval>,
) => {
  const paths = findPaths(tracer, check, state, intervals, tracer.symbols.range);
  return paths === undefined || paths.some((path) => path.result !== true);
};

const findResizedArrays = (traced: TracedActions, options: TraceOptions) =>
  traced.paths.length < options.actions.length || traced.checks.length < options.checks.length
    ? traced.model.fixed.map((array) => array.name)
    : traced.paths
        .flatMap((entry) => entry.paths)
        .flatMap(getSuccessors)
        .flatMap((state) => findResized(traced.tracer.symbols, traced.model, state));

/** Traces each action's step and each invariant over the states of a model that its first state and types give. */
export const traceActions = (spec: CompiledSpec, options: TraceOptions) => {
  const resized = new Set<string>();
  for (;;) {
    const traced = traceModel(spec, options, resized);
    const found = traced === undefined ? [] : findResizedArrays(traced, options);
    if (found.length === 0) return traced;
    for (const name of found) resized.add(name);
  }
};

const traceModel = (
  spec: CompiledSpec,
  options: TraceOptions,
  resized: ReadonlySet<string>,
): TracedActions | undefined => {
  const actions = options.actions;
  const variables: ProofVariables = { state: [], bound: [] };
  const loops = createLoopSummaries(variables);
  const callbacks = createCallbackSummaries();
  const conversions = createConversionSummaries(options.getConverters, variables);
  const walks = createWalkSummaries(variables);
  const tracer = createTracer(spec, (inner, operator, args, operators) => {
    if (operator === "NumFromInt") assumeRange(inner.symbols, args[0], range, "JsIntRange");
    return (
      summarizeChoice(inner, operator, args, operators) ??
      summarizeHeap(inner, operator, args) ??
      summarizeNumber(inner, operator, args, operators) ??
      conversions.summarize(inner, operator, args, operators) ??
      summarizeConverted(inner, operator, args, operators) ??
      summarizeArray(inner, operator, args, operators) ??
      summarizeSet(inner, operator, args, operators) ??
      summarizeCanonical(inner, operator, args, operators) ??
      summarizeArrayWrite(inner, operator, args, operators) ??
      callbacks.summarize(inner, operator, args, operators) ??
      walks.summarize(inner, operator, args, operators) ??
      loops.summarize(inner, operator, args, operators)
    );
  });
  const limit = evaluateName(tracer, "IntLimit");
  if (typeof limit !== "number") throw new TlaTypeScriptError("tla-ts can't read IntLimit");
  const range = { low: 1 - limit, high: limit - 1 };
  tracer.symbols.range = range;
  const initial = evaluateName(tracer, "InitialSet");
  if (typeof initial !== "object" || initial.kind !== "Set") {
    throw new TlaTypeScriptError("tla-ts can't read the states that a compiled spec starts in");
  }
  const model = findModel(initial.elements[0], options.modules, resized);
  if (model === undefined) return undefined;
  const isHeap = getRecordField(model.base, "objs") !== undefined;
  const isHeld = initial.elements.every(
    (start) => readModelState(tracer.symbols, model, start) !== undefined,
  );
  if (!isHeld || (isHeap && initial.elements.length > 1)) return undefined;
  variables.state.push(...model.places.map((place) => place.variable));
  variables.bound.push(...new Set(actions.flatMap(getBoundNames)));
  const intervals = new Map(getModelParts(model, range).intervals);
  startPath(tracer.symbols, [], intervals);
  const state = createModelState(tracer.symbols, model);
  const paths = actions.flatMap((action) => {
    const found = findPaths(tracer, action, state, intervals, range);
    return found === undefined ? [] : [{ action, paths: found }];
  });
  const checks = options.checks.flatMap((check) => {
    const found = findPaths(tracer, check, state, intervals, range);
    return found === undefined ? [] : [{ check, paths: found }];
  });
  const operators = new Set<string>();
  const cited = new Set<string>();
  for (const callback of callbacks.callbacks) {
    for (const path of callback.paths) addOperators(path.calls, operators, cited);
  }
  for (const entry of [...paths, ...checks]) {
    for (const path of entry.paths) addOperators(path.calls, operators, cited);
  }
  for (const conversion of conversions.conversions) {
    addOperators(conversion.converter.path.calls, operators, cited);
  }
  const inductions = [
    ...walks.summaries.map((summary) => ({
      name: `JsWalk${summary.index}`,
      paths: summary.paths.map((entry) => entry.path),
    })),
    ...loops.summaries.map((summary) => ({
      name: summary.name,
      paths: [...summary.iterations.map((iteration) => iteration.path), ...getExits(summary)],
    })),
  ];
  const pending = new Set(inductions);
  for (let isAdding = true; isAdding;) {
    isAdding = false;
    for (const induction of pending) {
      if (!cited.has(induction.name)) continue;
      pending.delete(induction);
      isAdding = true;
      for (const path of induction.paths) addOperators(path.calls, operators, cited);
    }
  }
  const summaries = loops.summaries.filter((summary) => cited.has(summary.name));
  if (summaries.length > 0) for (const operator of LOOP_OPERATORS) operators.add(operator);
  return {
    tracer,
    summaries,
    callbacks: callbacks.callbacks,
    walks: walks.summaries.filter((summary) => cited.has(`JsWalk${summary.index}`)),
    conversions: conversions.conversions,
    model,
    state,
    initial: initial.elements,
    isHeap,
    range,
    paths,
    checks,
    operators,
    cited,
  };
};

const orderDefinitions = (
  definitions: readonly string[],
  named: ReadonlyMap<string, string>,
  getNames: (text: string) => readonly string[],
) => {
  const ordered = new Set<string>();
  const seen = new Set<string>();
  const add = (definition: string) => {
    if (seen.has(definition)) return;
    seen.add(definition);
    for (const name of getNames(definition)) add(named.get(name) ?? definition);
    ordered.add(definition);
  };
  for (const definition of definitions) add(definition);
  return [...ordered];
};

const planLoops = (summaries: readonly LoopSummary[], terms: Terms) => {
  for (const [index, summary] of summaries.entries()) {
    const parameter = summary.parameter;
    const family = summary.state;
    for (const variable of [...summary.bound, parameter]) addParameter(terms, variable);
    if (summary.growth === undefined) defineLoop(summary, terms);
    const growth = summary.growth;
    const [start, context, loop, value] = summary.calls[0];
    const growing =
      growth === undefined || !isFunction(start)
        ? undefined
        : {
            start,
            define: (named: NamedState) => {
              const arrived = getArrived(summary, start, value);
              defineRuns(growth, { context, loop, arrived }, terms);
              defineLoop(summary, terms);
              defineGrown(growth, family, named, terms);
            },
          };
    for (const call of summary.calls) {
      const state = call[0];
      if (isFunction(state) && isFunction(family)) {
        terms.plans.set(state, {
          operator: `JsLoopF${index + 1}`,
          parameter,
          family,
          argument: "0",
          growing,
          instances: summary.endings.flatMap((ending) => [
            {
              value: applyFunction(ending.result, "s"),
              family: getExitState(terms.symbols, summary, ending),
              argument: summary.counter,
            },
            {
              value: applyFunction(applyFunction(ending.result, "c"), "value"),
              family: applyFunction(applyFunction(ending.last, "c"), "value"),
              argument: summary.counter,
            },
          ]),
        });
      }
      addInstance(terms, call[3], summary.value, new Map([[parameter, "0"]]));
    }
  }
};

const getAssumptions = (paths: readonly TracedPath[]) => {
  const shared = [...new Set(paths[0]?.assumed)].filter((text) =>
    paths.every((path) => path.assumed.includes(text)),
  );
  return [
    ...shared.map((text) => `(${text})`),
    ...paths.flatMap((path) => {
      const assumed = path.assumed.filter((text) => !shared.includes(text));
      return assumed.length === 0 ? [] : [`(${getCondition(path)}) => (${assumed.join(" /\\ ")})`];
    }),
  ];
};

const getRangeTexts = (intervals: ReadonlyMap<string, Interval>) =>
  [...intervals].map((entry) => `${entry[0]} \\in ${getIntervalTerm(entry[1])}`);

/** The disjunction of disjuncts, which is FALSE where there are none. */
export const joinDisjuncts = (disjuncts: readonly string[]) =>
  disjuncts.length === 0
    ? "FALSE"
    : disjuncts.map((disjunct) => `(${disjunct})`).join("\n      \\/ ");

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
  const model = traced.model;
  const isHeap = traced.isHeap;
  const base = isHeap ? model.base : evaluateName(tracer, "ModelBase");
  if (base === undefined) throw new TlaTypeScriptError("tla-ts can't read the model's base state");
  const terms = createTerms(tracer.symbols, base, isHeap ? HEAP_BASE : "ModelBase");
  const variables = model.places.map((place) => place.variable);
  for (const name of variables) addParameter(terms, name);
  if (isHeap && isFunction(traced.state)) {
    nameFamily(terms, traced.state, undefined, FAMILY, variables);
  }
  const facts = new Map<string, string>();
  const tuples = new Map<string, string>();
  const lifted = new Map<string, LiftedOperator | undefined>();
  const arms = new Map<string, Arm | undefined>();
  for (const entry of traced.paths) {
    for (const name of getBoundNames(entry.action)) addParameter(terms, name);
  }
  const converters = new Set(traced.conversions.map((conversion) => conversion.converter));
  for (const converter of converters) defineConverter(converter, terms);
  for (const conversion of traced.conversions) planConversion(conversion, terms);
  planLoops(traced.summaries, terms);
  for (const summary of traced.walks) planWalk(summary, terms);
  for (const callback of traced.callbacks) defineCallback(callback, terms);
  const collected = new Map<string, CollectedPart>();
  const options = {
    tracer,
    definitions: new Map([
      ...slice.definitions,
      ...traced.callbacks.map((callback) => {
        const definition = getCallbackDefinition(callback);
        return [definition.name, definition] as const;
      }),
    ]),
    unfoldings: slice.unfoldings,
    constants,
    terms,
    modelValues,
    facts,
    tuples,
    lifted,
    arms,
    collecting: new Set(
      traced.callbacks.length === 0
        ? []
        : COLLECTING_OPERATORS.filter((name) => slice.defined.has(name)),
    ),
    collected,
    guard: undefined,
  };
  const stateText = getTerm(traced.state, terms);
  if (!isHeap) terms.definitions.push(`${applyToModel(FAMILY, model)} == ${stateText}`);
  const readSuccessor = (
    state: Value,
    conditions: readonly string[],
    intervals: ReadonlyMap<string, Interval>,
  ) => {
    const values = readModelState(tracer.symbols, model, state);
    if (values !== undefined && isHeap) {
      const moved = values.flatMap((held, index): [string, string][] => {
        const text = getTerm(held.value, terms);
        const name = variables[index];
        return text === name || text === `(${name})` ? [] : [[name, text]];
      });
      addInstance(terms, state, traced.state, new Map(moved));
    }
    return getSuccessor(
      {
        conditions,
        state,
        values,
        broken: new Set(
          values === undefined
            ? traced.checks.flatMap((entry) =>
                canBeFalse(tracer, entry.check, state, intervals) ? [entry.check.name] : [],
              )
            : [],
        ),
      },
      model,
      terms,
    );
  };
  const writeCases = (
    paths: readonly TracedPath[],
    guard: string,
    getGoal: (path: TracedPath) => { statement: string; cited: string[]; definitions: string[] },
    concluding = "",
  ) => {
    const branches = paths.map((path): Branch => {
      startScope(terms);
      startPath(tracer.symbols, [], path.intervals, path.known);
      const goal = getGoal(path);
      const steps = getCallSteps(path, {
        ...options,
        level: 2,
        used: ["<1>0"],
        unfolded: [],
        guard,
      });
      const reached = `<2>${steps.count + 1}`;
      const cases = path.decisions.map((_decision, index) => getDecisionLabel(index));
      return {
        decisions: path.decisions,
        forks: steps.forks,
        lines: [
          ...steps.lines,
          `${reached}. ${goal.statement}`,
          `  BY JsSMT, ${[...steps.roots, "<1>0", ...goal.cited].join(", ")} DEF ${goal.definitions.join(", ")}`,
          `<2> QED BY JsSMT, ${[reached, ...cases].join(", ")} ${concluding}`.trimEnd(),
        ],
      };
    });
    return writeBranches(branches);
  };
  const successors = new Map<string, Successor[]>();
  const proofs = new Map<string, string[]>();
  const guards = new Map<string, string[]>();
  for (const entry of traced.paths) {
    const name = entry.action.name;
    const reached: Successor[] = [];
    const lines = writeCases(entry.paths, "<1>2", (path) => {
      const conditions = [getCondition(path), ...path.assumed, ...path.facts];
      const found = getSuccessors(path).map((state) =>
        readSuccessor(state, conditions, path.intervals),
      );
      reached.push(...found);
      return {
        statement: `${variable}' \\in {${found.map((successor) => successor.state).join(", ")}}`,
        cited: isHeap ? ["<1>1"] : [],
        definitions: [entry.action.definition, "ApplyTo"],
      };
    });
    successors.set(name, mergeSuccessors(reached));
    proofs.set(name, lines);
    guards.set(name, getAssumptions(entry.paths));
  }
  const checks = new Map<string, string>();
  const parts = getModelParts(model, traced.range);
  const stateFacts = [...getRangeTexts(new Map(parts.intervals)), ...parts.facts];
  const bounds = traced.checks.flatMap((entry) => getAssumptions(entry.paths));
  const family = applyToModel(FAMILY, model);
  const counted = new Set(traced.summaries.map(getCounterFact));
  for (const entry of traced.checks) {
    const paths = entry.paths;
    const isBounded = bounds.length > 0;
    const formula = applyToModel(getHoldsName(entry.check.name), model);
    const holding = paths.flatMap((path) =>
      path.result === false
        ? []
        : [
            [
              getCondition(path),
              ...path.facts.filter((fact) => !counted.has(fact)),
              ...(path.result === true ? [] : [getTerm(path.result, terms)]),
            ].join(" /\\ "),
          ],
    );
    const applied = `ApplyTo(${entry.check.operator}, <<${stateText}>>)`;
    const statement = `ApplyTo(${entry.check.operator}, <<${family}>>) <=> ${formula}`;
    const given = isBounded ? `${applyToModel("JsBounds", model)} => ` : "";
    const cases = writeCases(
      paths,
      "<1>2",
      (path) => ({
        statement: `${applied} = ${getTerm(path.result, terms)}`,
        cited: [],
        definitions: ["ApplyTo"],
      }),
      `DEF ${getHoldsName(entry.check.name)}`,
    );
    checks.set(
      entry.check.name,
      [
        `${formula} == ${joinDisjuncts(holding)}`,
        `LEMMA ${getCheckName(entry.check.name)} == ${quantifyModel("\\A", model, `${given}(${statement})`)}`,
        ...(model.places.length === 0 ? [] : [`  <1> TAKE ${getVariableBounds(model).join(", ")}`]),
        ...(isBounded ? [`  <1> HAVE ${applyToModel("JsBounds", model)}`] : []),
        `  <1>0. ${parts.intervals.length + parts.facts.length === 0 ? "TRUE" : [...getRangeTexts(new Map(parts.intervals)), ...parts.facts].join(" /\\ ")}`,
        "    BY DEF JsLists, JsIntRange, IntLimit",
        ...(getAssumptions(paths).length === 0
          ? []
          : [`  <1>2. ${getAssumptions(paths).join(" /\\ ")}`, "    BY DEF JsBounds"]),
        `  <1>1. ${applied} <=> ${formula}`,
        ...cases.map((line) => `    ${line}`),
        `  <1> QED BY <1>1${isHeap ? "" : ` DEF ${FAMILY}`}`,
      ].join("\n"),
    );
  }
  const recordTexts = [
    ...new Map(
      traced.paths
        .flatMap((entry) => entry.action.parameters)
        .flatMap((parameter) =>
          parameter.shape.kind === "list" ? [[parameter.shape.set, parameter.shape] as const] : [],
        ),
    ).values(),
  ].map((shape) => writeRecordsLemma(tracer.symbols, shape, traced.range, terms));
  const converterTexts = [...converters].map((converter) =>
    writeConverterLemmas(converter, options),
  );
  const lemmaTexts = traced.summaries.map((summary) => writeLoopLemma(summary, options));
  const walkTexts = traced.walks.map((summary) => writeWalkLemma(summary, options));
  const callbackTexts = traced.callbacks.map((callback) => writeCallbackLemmas(callback, options));
  const initial = traced.initial.map((state) => {
    const start = readSuccessor(state, [], new Map());
    return isHeap ? { ...start, state: getApplication(FAMILY, start.args ?? []) } : start;
  });
  facts.set(INITIAL_VALUES, `InitialSet = {${initial.map((start) => start.state).join(", ")}}`);
  const liftedOperators = [...lifted.values()].filter((entry) => entry !== undefined);
  const armed = [...arms.values()].filter((entry) => entry !== undefined);
  const definitions = [
    ...liftedOperators.flatMap((entry) => entry.definitions),
    ...armed.flatMap((entry) => entry.definitions),
    ...(!isHeap ? [] : [`${HEAP_BASE} == CHOOSE jsS \\in InitialSet : TRUE`]),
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
  if ([...traced.cited].some(usesEmpty)) {
    facts.set(EMPTY_FACT, getModelValueFact("Empty", modelValues));
  }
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
    literal: isHeap ? undefined : stateText,
    stateFacts,
    sets: model.places.map((place) => getVariableSet(place.shape)),
    initial,
    ranges: new Map(
      traced.paths.map((entry) => [
        entry.action.name,
        entry.action.parameters.flatMap(
          (parameter) => getArgumentParts(parameter.shape, parameter.name, traced.range).facts,
        ),
      ]),
    ),
    successors,
    proofs,
    loops: traced.summaries.flatMap((summary) => getHeldLoop(summary, terms) ?? []),
    guards,
    bounds,
    checks,
    definitions: orderDefinitions(definitions, named, getNames),
    tuples,
    facts: [...facts].map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    lemmas: [
      ...liftedOperators.map((entry) => entry.proof),
      ...armed.flatMap((entry) => entry.proofs),
      ...recordTexts,
      ...converterTexts,
      ...callbackTexts,
      ...[...collected.values()].map((entry) => writeCollectedLemma(entry.part, entry.callback)),
      ...lemmaTexts,
      ...walkTexts,
    ],
    closed: [
      ...[...named].flatMap((entry) => (needed.has(entry[0]) ? [entry[1]] : [])),
      ...tlcFacts.map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    ],
  };
};
