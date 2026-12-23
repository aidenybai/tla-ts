import type { CompiledSource } from "../../compile";
import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  createRecord,
  createTuple,
  getSequenceElements,
  type Value,
} from "../../values";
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
  defineLoop,
  getExitState,
  writeLoopLemma,
  type LoopSummary,
} from "./proof-loops";
import { getHeldLoop, type HeldLoop } from "./proof-held";
import { createWalkSummaries, planWalk, writeWalkLemma, type WalkSummary } from "./proof-walks";
import {
  createArgument,
  getArgumentParts,
  summarizeChoice,
  summarizeConverted,
} from "./proof-parameters";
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
import { summarizeNumber } from "./proof-numbers";
import { summarizeSet, usesEmpty } from "./proof-sets";
import {
  canBeFalse,
  findHeapFamily,
  getFamilyState,
  getFamilyInteger,
  getInstanceArgument,
  type HeapFamily,
} from "./proof-family";
import {
  createShapedValue,
  getElementSet,
  getShapedParts,
  getShapeFacts,
  type Shape,
  type ShapedField,
} from "./proof-shapes";
import { assumeRange, getIntervalTerm, startPath, type Interval } from "./proof-symbols";
import {
  addInstance,
  addParameter,
  createTerms,
  isFunction,
  nameFamily,
  getRecordField,
  getTerm,
  startScope,
  type Terms,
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
  operator: string;
  /** The parameters that the operator's tuple holds after the state. */
  parameters: readonly ShapedField[];
}

/** A name of the program and the shape of its values. */
export interface Shaped {
  name: string;
  shape: Shape;
}

/** What a proof traces of a compiled spec. */
export interface TraceOptions {
  actions: readonly SpecOperator[];
  checks: readonly SpecOperator[];
  /** The variable that holds the spec's state. */
  variable: string;
  /** The shape of each binding of the program that has one. */
  shapes: ReadonlyMap<string, Shape>;
}

interface SymbolicState {
  value: Value;
  /** The range of each integer that the state holds, by its term. */
  intervals: ReadonlyMap<string, Interval>;
  /** What the shapes of the state's other values say of them. */
  facts: readonly string[];
}

/** The paths of each action and invariant, over a symbolic model or a family of whole states. */
export interface TracedActions {
  tracer: Tracer;
  summaries: LoopSummary[];
  callbacks: Callback[];
  walks: WalkSummary[];
  /** The state that each action's step applies to. */
  model: SymbolicState;
  /** The state that each invariant applies to. */
  checked: SymbolicState;
  /** The states the spec starts in. */
  initial: readonly Value[];
  /** The bindings that the model holds, where the state isn't JS.tla's own. */
  fields: readonly Shaped[];
  /** The range of the integers that JS.tla holds as such. */
  range: Interval;
  family: HeapFamily | undefined;
  paths: { action: SpecOperator; paths: TracedPath[] }[];
  checks: { check: SpecOperator; paths: TracedPath[] }[];
  /** The definitions that the traces call, which a proof slice keeps. */
  operators: Set<string>;
  /** The lemmas and definitions that give calls their values, by name. */
  cited: Set<string>;
}

/** A state that a path of an action goes to, and what holds where it does. */
export interface Successor {
  condition: string;
  state: string;
  /** What the shapes of the state's bindings ask of the terms in them. */
  facts: string[];
  /** The elements of each sequence in the state whose elements are all known, as terms. */
  literals: LiteralSequence[];
}

/** A sequence whose elements are all known, as terms of members of set. */
export interface LiteralSequence {
  elements: string[];
  set: string;
}

/** The text that proves which states an action can go to, and the facts and lemmas it cites. */
export interface ActionProofs {
  /** The model that the action's step applies to, as a term. */
  model: string;
  /** The states the spec starts in, as terms, where the model isn't JS.tla's whole state. */
  initial: readonly Successor[];
  /** The proof of each lemma of tuples that a step cites, by name. */
  tuples: ReadonlyMap<string, string>;
  /** What the shapes of the model's bindings say of their parts. */
  modelFacts: readonly string[];
  /** The state CHECKED as a term of its parts, then what their shapes say of them. */
  checkedFacts: readonly string[];
  /** What each action's step knows of its parameters. */
  ranges: Map<string, string[]>;
  /** The states that each action goes to. */
  successors: Map<string, Successor[]>;
  /** The steps that prove each action's successors, at level 2, citing the model's step. */
  proofs: Map<string, string[]>;
  /** The invariants that each action that leaves the family can break. */
  broken: Map<string, Set<string>>;
  /** The loops whose iterations change several parts of a model. */
  loops: readonly HeldLoop[];
  /** The conjuncts of each action's guard: that each path's integers stay in JsIntRange. */
  guards: Map<string, string[]>;
  /** The conjuncts of the bounds that the invariants' integers stay in, over the state CHECKED. */
  bounds: string[];
  /** The lemma of each invariant: that it holds of every state of the family, or of a model where its own formula holds. */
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

const HEAP_BASE = "JsHeapBase";
export const INITIAL_FAMILY = "JsInitialFamily";
const DEFINED_NAME = /\bJs\w+\b/g;
export const FAMILY = "JsFamily";
export const CHECKED = "jsM";
export const INITIAL_VALUES = "JsInitialValues";

/** The name of the lemma of the invariant name. */
export const getCheckName = (name: string) => `JsCheck_${name}`;

/** The operator that states of a model what the invariant name does, in the terms of its paths. */
export const getHoldsName = (name: string) => `JsHolds_${name}`;

const getParameterIntervals = (step: SpecOperator, range: Interval) =>
  step.parameters.flatMap(
    (parameter) => getArgumentParts(parameter.shape, parameter.name, range).intervals,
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
  state: SymbolicState,
  range: Interval,
): TracedPath[] | undefined => {
  const symbols = tracer.symbols;
  const run = () =>
    evaluateCall(tracer, step.operator, [
      createTuple([
        state.value,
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
      new Map([...state.intervals, ...getParameterIntervals(step, range)]),
      PATH_LIMIT,
    );
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError || error instanceof TlaEvaluationError)) throw error;
    return undefined;
  }
};

const findFamily = (
  tracer: Tracer,
  actions: readonly SpecOperator[],
  checks: readonly SpecOperator[],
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

const createModel = (
  tracer: Tracer,
  fields: readonly Shaped[],
  variable: string,
  range: Interval,
): SymbolicState => {
  const parts = fields.map((field) =>
    getShapedParts(field.shape, `${variable}.${field.name}`, range),
  );
  return {
    value: createRecord(
      fields.map((field) => [
        field.name,
        createShapedValue(tracer.symbols, field.shape, `${variable}.${field.name}`),
      ]),
    ),
    intervals: new Map(parts.flatMap((part) => part.intervals)),
    facts: parts.flatMap((part) => part.facts),
  };
};

/** Traces each action's step and each invariant over a model of symbols, or over the family of whole states the spec reaches. */
export const traceActions = (
  spec: CompiledSource,
  options: TraceOptions,
): TracedActions | undefined => {
  const actions = options.actions;
  const parameters = new Set(
    actions.flatMap((action) => action.parameters.map((parameter) => parameter.name)),
  );
  const loops = createLoopSummaries([FAMILY_VARIABLE, CHECKED, ...parameters]);
  const callbacks = createCallbackSummaries();
  const walks = createWalkSummaries([FAMILY_VARIABLE, CHECKED, ...parameters]);
  const tracer = createTracer(spec, (inner, operator, args, operators) => {
    if (operator === "NumFromInt") assumeRange(inner.symbols, args[0], range, "JsIntRange");
    return (
      summarizeChoice(inner, operator, args, operators) ??
      summarizeNumber(inner, operator, args, operators) ??
      summarizeConverted(inner, operator, args, operators) ??
      summarizeArray(inner, operator, args, operators) ??
      summarizeSet(inner, operator, args, operators) ??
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
  const start = initial.elements[0];
  const names = getRecordFields(start);
  const isHeap = names.includes("objs") && names.includes("envs");
  const fields = names.flatMap((name) => {
    const shape = options.shapes.get(name);
    return shape === undefined ? [] : [{ name, shape }];
  });
  if (!isHeap && (names.length === 0 || fields.length < names.length)) return undefined;
  const family = isHeap ? findFamily(tracer, actions, options.checks) : undefined;
  if (isHeap && family === undefined) return undefined;
  const createState = (name: string): SymbolicState =>
    family === undefined
      ? createModel(tracer, fields, name, range)
      : {
          value: getFamilyState(tracer.symbols, family, FAMILY_VARIABLE),
          intervals: new Map(familyRange),
          facts: [],
        };
  const familyRange = family === undefined ? [] : [[FAMILY_VARIABLE, family.range] as const];
  startPath(tracer.symbols, [], new Map(familyRange));
  const state = createState(options.variable);
  const checked = family === undefined ? createState(CHECKED) : state;
  const paths = actions.flatMap((action) => {
    const found = findPaths(tracer, action, state, range);
    return found === undefined ? [] : [{ action, paths: found }];
  });
  const checks = options.checks.flatMap((check) => {
    const found = findPaths(tracer, check, checked, range);
    return found === undefined ? [] : [{ check, paths: found }];
  });
  const operators = new Set(loops.summaries.length === 0 ? [] : LOOP_OPERATORS);
  const cited = new Set<string>();
  for (const callback of callbacks.callbacks) {
    for (const path of callback.paths) addOperators(path.calls, operators, cited);
  }
  for (const entry of [...paths, ...checks]) {
    for (const path of entry.paths) addOperators(path.calls, operators, cited);
  }
  for (const summary of walks.summaries) {
    for (const entry of summary.paths) addOperators(entry.path.calls, operators, cited);
  }
  for (const summary of loops.summaries) {
    for (const iteration of summary.iterations) {
      addOperators(iteration.path.calls, operators, cited);
    }
    for (const exit of summary.exits) addOperators(exit.calls, operators, cited);
  }
  return {
    tracer,
    summaries: loops.summaries,
    callbacks: callbacks.callbacks,
    walks: walks.summaries,
    model: state,
    checked,
    initial: initial.elements,
    fields,
    range,
    family,
    paths,
    checks,
    operators,
    cited,
  };
};

const getRecordFields = (value: Value | undefined) =>
  value !== undefined && isFunction(value)
    ? value.domain.filter((key) => typeof key === "string")
    : [];

const planLoops = (summaries: readonly LoopSummary[], terms: Terms) => {
  for (const [index, summary] of summaries.entries()) {
    const parameter = summary.parameter;
    const family = summary.state;
    const result = summary.result;
    for (const variable of [...summary.bound, parameter]) addParameter(terms, variable);
    defineLoop(summary, terms);
    const ending = getExitState(terms.symbols, summary);
    for (const call of summary.calls) {
      const state = call[0];
      if (isFunction(state) && isFunction(family)) {
        terms.plans.set(state, {
          operator: `JsLoopF${index + 1}`,
          parameter,
          family,
          argument: "0",
          instances: [
            { value: applyFunction(result, "s"), family: ending, argument: summary.counter },
            {
              value: applyFunction(applyFunction(result, "c"), "value"),
              family: summary.value,
              argument: summary.counter,
            },
          ],
        });
      }
      addInstance(terms, call[3], summary.value, parameter, "0");
    }
  }
};

const getAssumptions = (paths: readonly TracedPath[]) =>
  paths.flatMap((path) =>
    path.assumed.length === 0 ? [] : [`(${getCondition(path)}) => (${path.assumed.join(" /\\ ")})`],
  );

const getRangeTexts = (intervals: ReadonlyMap<string, Interval>) =>
  [...intervals].map((entry) => `${entry[0]} \\in ${getIntervalTerm(entry[1])}`);

/** The conjunction of conditions, which is TRUE where there are none. */
export const joinConditions = (conditions: readonly string[]) =>
  conditions.length === 0 ? "TRUE" : `(${conditions.join(" /\\ ")})`;

const getSuccessor = (
  state: Value,
  condition: string,
  fields: readonly Shaped[],
  terms: Terms,
): Successor => ({
  condition,
  state: getTerm(state, terms),
  facts: fields.flatMap((field) => {
    const value = getRecordField(state, field.name);
    return value === undefined
      ? []
      : getShapeFacts(field.shape, value, (inner) => getTerm(inner, terms));
  }),
  literals: fields.flatMap((field) => {
    if (field.shape.kind !== "array" && field.shape.kind !== "set") return [];
    const list = getRecordField(state, field.name);
    const sequence = list === undefined ? undefined : getRecordField(list, "elems");
    const elements =
      sequence !== undefined && isFunction(sequence) ? getSequenceElements(sequence) : undefined;
    return elements === undefined || elements.length === 0
      ? []
      : [
          {
            elements: elements.map((element) => getTerm(element, terms)),
            set: getElementSet(field.shape.element),
          },
        ];
  }),
});

const mergeSuccessors = (reached: readonly Successor[]) =>
  [...Map.groupBy(reached, (successor) => successor.state).values()].map((group) => ({
    ...group[0],
    condition:
      group.length === 1
        ? group[0].condition
        : `(${group.map((successor) => successor.condition).join(" \\/ ")})`,
  }));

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
  const family = traced.family;
  const base = family?.base ?? evaluateName(tracer, "ModelBase");
  if (base === undefined) throw new TlaTypeScriptError("tla-ts can't read the model's base state");
  const terms = createTerms(tracer.symbols, base, family === undefined ? "ModelBase" : HEAP_BASE);
  if (isFunction(traced.model.value) && family !== undefined) {
    nameFamily(terms, traced.model.value, undefined, FAMILY, FAMILY_VARIABLE);
  }
  const facts = new Map<string, string>();
  const tuples = new Map<string, string>();
  const lifted = new Map<string, LiftedOperator | undefined>();
  const arms = new Map<string, Arm | undefined>();
  for (const entry of traced.paths) {
    for (const parameter of entry.action.parameters) addParameter(terms, parameter.name);
  }
  if (family === undefined) addParameter(terms, CHECKED);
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
  const model = getTerm(traced.model.value, terms);
  const broken = new Map<string, Set<string>>();
  for (const entry of traced.paths) {
    if (family === undefined) break;
    const name = entry.action.name;
    for (const path of entry.paths) {
      for (const state of getSuccessors(path)) {
        const argument = getInstanceArgument(
          tracer.symbols,
          family,
          traced.model.value,
          FAMILY_VARIABLE,
          state,
        );
        if (argument !== undefined) {
          addInstance(terms, state, traced.model.value, FAMILY_VARIABLE, argument);
          continue;
        }
        const names = broken.get(name) ?? new Set();
        broken.set(name, names);
        for (const checked of traced.checks) {
          if (canBeFalse(tracer, checked.check.operator, state, path.intervals)) {
            names.add(checked.check.name);
          }
        }
      }
    }
  }
  const writeCases = (
    paths: readonly TracedPath[],
    guard: string,
    getGoal: (path: TracedPath) => { statement: string; by: string },
    concluding = "",
  ) => {
    const branches = paths.map((path): Branch => {
      startScope(terms);
      const steps = getCallSteps(path, { ...options, level: 2, used: ["<1>0"], guard });
      const goal = getGoal(path);
      const reached = `<2>${steps.count + 1}`;
      const cases = path.decisions.map((_decision, index) => getDecisionLabel(index));
      return {
        decisions: path.decisions,
        forks: steps.forks,
        lines: [
          ...steps.lines,
          `${reached}. ${goal.statement}`,
          `  BY JsSMT, ${[...steps.roots, "<1>0"].join(", ")} ${goal.by}`,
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
    const lines = writeCases(entry.paths, `JsGuard_${name}`, (path) => {
      const states = getSuccessors(path).map((state) => getTerm(state, terms));
      const condition = [getCondition(path), ...path.assumed, ...path.facts].join(" /\\ ");
      for (const state of getSuccessors(path)) {
        reached.push(getSuccessor(state, `(${condition})`, traced.fields, terms));
      }
      return {
        statement: `${variable}' \\in {${states.join(", ")}}`,
        by: `DEF ${name}, ApplyTo`,
      };
    });
    successors.set(name, mergeSuccessors(reached));
    proofs.set(name, lines);
    guards.set(name, getAssumptions(entry.paths));
  }
  const checks = new Map<string, string>();
  const checkedFacts = [
    `${CHECKED} = ${getTerm(traced.checked.value, terms)}`,
    ...getRangeTexts(traced.checked.intervals),
    ...traced.checked.facts,
  ];
  for (const entry of traced.checks) {
    const paths = entry.paths;
    const name = getCheckName(entry.check.name);
    if (family !== undefined) {
      if (paths.some((path) => path.assumed.length > 0)) continue;
      const range = getIntervalTerm(family.range);
      const holds = `ApplyTo(${entry.check.operator}, <<${model}>>)`;
      checks.set(
        entry.check.name,
        [
          `LEMMA ${name} == \\A ${FAMILY_VARIABLE} \\in ${range} : ${holds}`,
          `  <1> TAKE ${FAMILY_VARIABLE} \\in ${range}`,
          `  <1>0. ${FAMILY_VARIABLE} \\in ${range} OBVIOUS`,
          `  <1>1. ${holds}`,
          ...writeCases(paths, "TRUE", () => ({ statement: holds, by: "DEF ApplyTo" })).map(
            (line) => `    ${line}`,
          ),
          "  <1> QED BY <1>1",
        ].join("\n"),
      );
      continue;
    }
    const bounds = getAssumptions(paths).length === 0 ? [] : ["JsBounds"];
    const holdsName = getHoldsName(entry.check.name);
    const checked = getTerm(traced.checked.value, terms);
    const holding = paths.flatMap((path) =>
      path.result === false
        ? []
        : [
            [
              getCondition(path),
              ...path.facts,
              ...(path.result === true ? [] : [getTerm(path.result, terms)]),
            ].join(" /\\ "),
          ],
    );
    const getStatement = (state: string) =>
      `ApplyTo(${entry.check.operator}, <<${state}>>) <=> ${holdsName}(${CHECKED})`;
    checks.set(
      entry.check.name,
      [
        `${holdsName}(${CHECKED}) == ${joinDisjuncts(holding)}`,
        `LEMMA ${name} == \\A ${CHECKED} : ${["JsTyped", ...bounds].map((inner) => `${inner}(${CHECKED})`).join(" /\\ ")} => (${getStatement(CHECKED)})`,
        `  <1> SUFFICES ASSUME NEW ${CHECKED}, ${["JsTyped", ...bounds].map((inner) => `${inner}(${CHECKED})`).join(", ")} PROVE ${getStatement(CHECKED)}`,
        "    OBVIOUS",
        `  <1>0. ${checkedFacts.join(" /\\ ")}`,
        "    BY JsParts",
        `  <1>1. ${getStatement(checked)}`,
        ...writeCases(
          paths,
          "JsBounds",
          (path) => ({
            statement: `ApplyTo(${entry.check.operator}, <<${checked}>>) = ${getTerm(path.result, terms)}`,
            by: "DEF ApplyTo",
          }),
          `DEF ${holdsName}`,
        ).map((line) => `    ${line}`),
        "  <1> QED BY <1>0, <1>1",
      ].join("\n"),
    );
  }
  const lemmaTexts = traced.summaries.map((summary) => writeLoopLemma(summary, options));
  const walkTexts = traced.walks.map((summary) => writeWalkLemma(summary, options));
  const callbackTexts = traced.callbacks.map((callback) => writeCallbackLemmas(callback, options));
  if (family !== undefined) {
    facts.set(
      INITIAL_FAMILY,
      `InitialSet = {${FAMILY}(${getTerm(getFamilyInteger(family, family.base) ?? false, terms)})}`,
    );
  }
  const initial =
    family === undefined
      ? traced.initial.map((state) => getSuccessor(state, "TRUE", traced.fields, terms))
      : [];
  if (family === undefined) {
    facts.set(INITIAL_VALUES, `InitialSet = {${initial.map((start) => start.state).join(", ")}}`);
  }
  const liftedOperators = [...lifted.values()].filter((entry) => entry !== undefined);
  const armed = [...arms.values()].filter((entry) => entry !== undefined);
  const definitions = [
    ...liftedOperators.flatMap((entry) => entry.definitions),
    ...armed.flatMap((entry) => entry.definitions),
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
    model,
    initial,
    modelFacts: [...getRangeTexts(traced.model.intervals), ...traced.model.facts],
    checkedFacts,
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
    broken,
    loops: traced.summaries.flatMap((summary) => getHeldLoop(summary, terms) ?? []),
    guards,
    bounds:
      family === undefined ? traced.checks.flatMap((entry) => getAssumptions(entry.paths)) : [],
    checks,
    definitions,
    tuples,
    facts: [...facts].map((entry) => `ASSUME ${entry[0]} == ${entry[1]}`),
    lemmas: [
      ...liftedOperators.map((entry) => entry.proof),
      ...armed.flatMap((entry) => entry.proofs),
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
