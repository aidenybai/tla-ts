import type { Definition } from "../../ast";
import { applyFunction, valuesEqual, type Value } from "../../values";
import { getExpressionReferences, getFieldNames } from "./proof-expressions";
import type { Unfolding } from "./proof-slice";
import {
  getHeapEntry,
  getHeapOwner,
  getHeapSize,
  getHeapTerm,
  getStateTerm,
  getStateValue,
  getTerm,
  HEAP_FIELDS,
  type NamedState,
  type Terms,
} from "./proof-terms";
import type { TracedCall } from "./proof-trace";

/** The steps that prove what each call of a traced evaluation returns, with the facts they cite. */
export interface CallSteps {
  lines: string[];
  /** The label of the step for each call that the evaluation made first. */
  roots: string[];
  /** Each fact about the base state or a constant that a step cites, by its name. */
  facts: Map<string, string>;
}

interface StatedCall {
  head: string;
  result: string;
}

interface StepContext {
  definitions: ReadonlyMap<string, Definition>;
  unfoldings: ReadonlyMap<string, Unfolding>;
  constants: ReadonlyMap<string, Value>;
  terms: Terms;
  steps: CallSteps;
  counter: number;
  emittedStates: number;
  emittedFunctions: number;
  statements: Map<string, string>;
  /** The call that each value step states, by label. */
  calls: Map<string, StatedCall>;
  /** The step or fact that states each field of each state, by state name and field. */
  fieldFacts: Map<string, string[]>;
  /** The step that states that each named state has the base state's domain, by name. */
  domainFacts: Map<string, string[]>;
  /** The steps or facts that state the shape of each heap, by owner and field. */
  heapFacts: Map<string, string[]>;
  /** The fields of the base state, which every named state shares. */
  stateFields: ReadonlySet<string>;
}

const HEAP_LEMMAS = ["JsHeapSet", "JsHeapSetShape", "JsHeapAppend", "JsHeapTruncate"];
const HEAP_OPERATORS = new Set(["HeapSet", "HeapAppend", "HeapTruncate"]);
const FUNCTION_NAME = /\bJsV\d+\b/g;

const isInlined = (definition: Definition | undefined) =>
  definition?.kind === "Operator" && definition.params.some((param) => param.arity > 0);

const getCalls = (calls: readonly TracedCall[], context: StepContext): TracedCall[] =>
  calls.flatMap((call) =>
    isInlined(context.definitions.get(call.operator)) ? getCalls(call.calls, context) : [call],
  );

const getInlined = (calls: readonly TracedCall[], context: StepContext): string[] =>
  calls.flatMap((call) =>
    isInlined(context.definitions.get(call.operator))
      ? [call.operator, ...getInlined(call.calls, context)]
      : [],
  );

const getFactName = (fact: string, context: StepContext) => {
  const known = [...context.steps.facts].find((entry) => entry[1] === fact)?.[0];
  if (known !== undefined) return known;
  const name = `JsFact${context.steps.facts.size + 1}`;
  context.steps.facts.set(name, fact);
  return name;
};

const getConstantFacts = (operator: string, context: StepContext) => {
  const definition = context.definitions.get(operator);
  if (definition?.kind !== "Operator") return [];
  return [...getExpressionReferences(definition.body)].flatMap((name) => {
    const value = context.constants.get(name);
    if (value === undefined) return [];
    const term = getTerm(value, context.terms);
    return term === name ? [] : [`${name} = ${term}`];
  });
};

const getBy = (cited: readonly string[], expanded: readonly string[]) =>
  `BY ${["SMT", ...new Set(cited)].join(", ")}${expanded.length === 0 ? "" : ` DEF ${[...new Set(expanded)].join(", ")}`}`;

const getFunctionNames = (text: string) => [...new Set(text.match(FUNCTION_NAME) ?? [])];

const emitFunctions = (context: StepContext) => {
  const functions = [...context.terms.functions];
  for (const [literal, named] of functions.slice(context.emittedFunctions)) {
    if (named.isClosed) continue;
    context.steps.lines.push(
      `<1> DEFINE ${named.name} == ${literal}`,
      `<1> HIDE DEF ${named.name}`,
    );
  }
  context.emittedFunctions = functions.length;
};

const pushStep = (
  context: StepContext,
  statement: string,
  justification: string,
  proof: readonly string[] = [],
) => {
  emitFunctions(context);
  const label = `<1>${++context.counter}`;
  context.statements.set(label, statement);
  context.steps.lines.push(
    `${label}. ${statement}`,
    ...(proof.length === 0 ? [`  ${justification}`] : proof),
  );
  return label;
};

const emitStates = (context: StepContext) => {
  emitFunctions(context);
  const states = context.terms.states;
  while (context.emittedStates < states.length) {
    const state = states[context.emittedStates++];
    context.steps.lines.push(
      `<1> DEFINE ${state.name} == ${state.definition}`,
      `<1> HIDE DEF ${state.name}`,
    );
  }
};

const getDomainFacts = (state: NamedState | undefined, context: StepContext): string[] => {
  if (state === undefined) return [];
  const known = context.domainFacts.get(state.name);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    `DOMAIN ${state.name} = DOMAIN ${context.terms.baseTerm}`,
    getBy(getDomainFacts(state.previous, context), [state.name]),
  );
  context.domainFacts.set(state.name, [label]);
  return [label];
};

const getOwnerTerm = (heap: Value, context: StepContext) => {
  const owner = getHeapOwner(heap, context.terms);
  return owner === undefined
    ? undefined
    : `${getStateTerm(owner.state, context.terms)}.${owner.field}`;
};

const getFieldTerm = (state: NamedState, field: string, context: StepContext) => {
  const terms = context.terms;
  const value = applyFunction(state.value, field);
  if (!HEAP_FIELDS.includes(field)) return getTerm(value, terms);
  const owner = getHeapOwner(value, terms);
  if (owner?.state !== state) return getOwnerTerm(value, context) ?? "";
  const before = applyFunction(getStateValue(state.previous, terms), field);
  const beforeTerm = getOwnerTerm(before, context) ?? "";
  return getHeapTerm(beforeTerm, state.heaps.get(field) ?? [], getHeapSize(before));
};

const getFieldFacts = (
  state: NamedState | undefined,
  field: string,
  context: StepContext,
): string[] => {
  const terms = context.terms;
  if (state === undefined) {
    const term = getTerm(applyFunction(terms.base, field), terms);
    const path = `${terms.baseTerm}.${field}`;
    return term === path ? [] : [getFactName(`${path} = ${term}`, context)];
  }
  const key = `${state.name}.${field}`;
  const known = context.fieldFacts.get(key);
  if (known !== undefined) return known;
  const value = applyFunction(state.value, field);
  const before = applyFunction(getStateValue(state.previous, terms), field);
  const isUnchanged = HEAP_FIELDS.includes(field)
    ? getHeapOwner(before, terms)?.state !== state.previous
    : value === before || valuesEqual(value, before);
  const previous = isUnchanged ? getFieldFacts(state.previous, field, context) : [];
  const term = getFieldTerm(state, field, context);
  const facts = [...terms.facts].map((fact) => getFactName(fact, context));
  terms.facts.clear();
  const statement = `${key} = ${term}`;
  const label = pushStep(
    context,
    statement,
    getBy(
      [
        ...getDomainFacts(state.previous, context),
        getFactName(`"${field}" \\in DOMAIN ${terms.baseTerm}`, context),
        ...previous,
        ...facts,
      ],
      [state.name, ...getFunctionNames(statement)],
    ),
  );
  context.fieldFacts.set(key, [label]);
  return [label];
};

const getHeapFacts = (heap: Value, context: StepContext): string[] => {
  const terms = context.terms;
  const owner = getHeapOwner(heap, terms);
  if (owner === undefined) return [];
  const term = `${getStateTerm(owner.state, terms)}.${owner.field}`;
  const statement = `JsHeap(${term}) /\\ ${term}.size = ${getHeapSize(heap)}`;
  if (owner.state === undefined) return [getFactName(statement, context)];
  const known = context.heapFacts.get(term);
  if (known !== undefined) return known;
  const before = applyFunction(getStateValue(owner.state.previous, terms), owner.field);
  const label = pushStep(
    context,
    statement,
    getBy(
      [
        ...getFieldFacts(owner.state, owner.field, context),
        ...getHeapFacts(before, context),
        ...HEAP_LEMMAS,
      ],
      [],
    ),
  );
  context.heapFacts.set(term, [label]);
  return [label];
};

const emitHeapRead = (call: TracedCall, head: string, result: string, context: StepContext) => {
  const terms = context.terms;
  const [heap, index] = call.args;
  if (typeof index !== "number" || getHeapEntry(heap, index) === undefined) return undefined;
  const proof: string[] = [];
  const links: string[] = [];
  let current = heap;
  for (;;) {
    const owner = getHeapOwner(current, terms);
    if (owner === undefined) return undefined;
    const currentTerm = `${getStateTerm(owner.state, terms)}.${owner.field}`;
    if (owner.state === undefined) {
      links.push(getFactName(`HeapGet(${currentTerm}, ${index}) = ${result}`, context));
      break;
    }
    const before = applyFunction(getStateValue(owner.state.previous, terms), owner.field);
    const beforeTerm = getOwnerTerm(before, context) ?? "";
    const isWritten = (owner.state.heaps.get(owner.field) ?? []).some(
      (change) => change.index === index,
    );
    const cited = [
      ...getFieldFacts(owner.state, owner.field, context),
      ...getHeapFacts(before, context),
      ...HEAP_LEMMAS,
    ];
    const label = `<2>${links.length + 1}`;
    proof.push(
      `  ${label}. HeapGet(${currentTerm}, ${index}) = ${isWritten ? result : `HeapGet(${beforeTerm}, ${index})`}`,
      `    ${getBy(cited, getFunctionNames(result))}`,
    );
    links.push(label);
    if (isWritten) break;
    current = before;
  }
  const label = pushStep(context, `${head} = ${result}`, "", [
    ...proof,
    `  <2> QED BY SMT, ${links.join(", ")}`,
  ]);
  context.calls.set(label, { head, result });
  return [label];
};

const getReadFields = (operators: readonly string[], context: StepContext) =>
  new Set(
    operators.flatMap((operator) => {
      const definition = context.definitions.get(operator);
      return definition?.kind === "Operator" ? [...getFieldNames(definition.body)] : [];
    }),
  );

const emitCall = (call: TracedCall, context: StepContext): string[] => {
  const terms = context.terms;
  const children = getCalls(call.calls, context).flatMap((child) => emitCall(child, context));
  if (HEAP_OPERATORS.has(call.operator)) return children;
  const inlined = [...new Set(getInlined(call.calls, context))];
  terms.facts.clear();
  const args = call.args.map((value) => getTerm(value, terms));
  const head = args.length === 0 ? call.operator : `${call.operator}(${args.join(", ")})`;
  const result = getTerm(call.result, terms);
  const termFacts = [...terms.facts];
  terms.facts.clear();
  emitStates(context);
  if (call.operator === "HeapGet") {
    const read = emitHeapRead(call, head, result, context);
    if (read !== undefined) return read;
  }
  const statement = `${head} = ${result}`;
  const fields = getReadFields([call.operator, ...inlined], context);
  const childCalls = children.flatMap((label) => {
    const stated = context.calls.get(label);
    return stated === undefined ? [] : [stated];
  });
  const childHeads = childCalls.map((stated) => stated.head).join(" ");
  const childResults = childCalls.map((stated) => stated.result).join(" ");
  const isIn = (state: NamedState, text: string) => new RegExp(`\\b${state.name}\\b`).test(text);
  const mentioned = terms.states.filter((state) =>
    isIn(state, `${statement} ${childHeads} ${childResults}`),
  );
  const stateFacts = mentioned.flatMap((state) => [
    ...getDomainFacts(state, context),
    ...[...fields].flatMap((field) =>
      context.stateFields.has(field)
        ? [
            ...getFieldFacts(state, field, context),
            ...(HEAP_FIELDS.includes(field)
              ? getHeapFacts(applyFunction(state.value, field), context)
              : []),
          ]
        : [],
    ),
  ]);
  const introduced = mentioned.filter(
    (state) =>
      (isIn(state, result) || isIn(state, childHeads)) &&
      !isIn(state, args.join(" ")) &&
      !isIn(state, childResults),
  );
  const functions = getFunctionNames(
    [
      statement,
      ...children.map((label) => context.statements.get(label) ?? ""),
      ...introduced.map((state) => state.definition),
    ].join(" "),
  );
  const facts = [
    ...termFacts,
    ...getConstantFacts(call.operator, context),
    ...inlined.flatMap((name) => getConstantFacts(name, context)),
  ].map((fact) => getFactName(fact, context));
  const cited = [...children, ...stateFacts, ...facts];
  const unfolding = context.unfoldings.get(call.operator);
  const expanded = [...inlined, ...introduced.map((state) => state.name), ...functions];
  if (unfolding === undefined) {
    const value = pushStep(context, statement, getBy(cited, [call.operator, ...expanded]));
    context.calls.set(value, { head, result });
    return [value];
  }
  const applied = (operator: string) =>
    args.length === 0 ? operator : `${operator}(${args.join(", ")})`;
  const premise =
    unfolding.premise === undefined
      ? []
      : [
          pushStep(
            context,
            applied(unfolding.premise),
            getBy(cited, [unfolding.premise, ...expanded]),
          ),
        ];
  const domain = pushStep(
    context,
    applied(unfolding.domain),
    getBy(unfolding.enter === undefined ? cited : [...premise, unfolding.enter], []),
  );
  const unfolded = pushStep(
    context,
    `${head} = ${applied(unfolding.body)}`,
    getBy([domain, unfolding.unfold], []),
  );
  const value = pushStep(
    context,
    statement,
    getBy([unfolded, ...cited], [unfolding.body, ...expanded]),
  );
  context.calls.set(value, { head, result });
  return [...premise, domain, unfolded, value];
};

/** Steps that prove what each call in calls returns, naming the states the calls pass. */
export const getCallSteps = (
  calls: readonly TracedCall[],
  options: Pick<StepContext, "definitions" | "unfoldings" | "constants" | "terms">,
): CallSteps => {
  const steps: CallSteps = { lines: [], roots: [], facts: new Map() };
  const context: StepContext = {
    ...options,
    steps,
    counter: 0,
    emittedStates: 0,
    emittedFunctions: 0,
    statements: new Map(),
    calls: new Map(),
    fieldFacts: new Map(),
    domainFacts: new Map(),
    heapFacts: new Map(),
    stateFields: new Set(options.terms.base.domain.map(String)),
  };
  for (const call of getCalls(calls, context)) {
    const labels = emitCall(call, context);
    steps.roots.push(labels.at(-1) ?? "");
  }
  return steps;
};
