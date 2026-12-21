import type { Definition } from "../../ast";
import { applyFunction, createSet, formatValue, getSequenceElements, valuesEqual, type Value } from "../../values";
import { getExpressionReferences, getFieldNames, isComparingExcept } from "./proof-expressions";
import type { Unfolding } from "./proof-slice";
import {
  getHeapEntry,
  getHeapOwner,
  getHeapSize,
  getSourceTerm,
  getStateTerm,
  getStateValue,
  getTerm,
  hasStateOrHeap,
  isClosedTerm,
  HEAP_FIELDS,
  preparePlan,
  type HeapSource,
  type NamedState,
  type Terms,
} from "./proof-terms";
import { replayCall, type Computed } from "./proof-computed";
import { liftOperator, type LiftedOperator } from "./proof-lift";
import { isSameValue } from "./proof-symbols";
import type { TracedCall, TracedPath, Tracer } from "./proof-trace";

/** The steps that prove what each call of a traced evaluation returns, with the facts they cite. */
export interface CallSteps {
  lines: string[];
  /** The label of the step for each call that the evaluation made first. */
  roots: string[];
  /** Each fact about the base state or a constant that a step cites, by its name. */
  facts: Map<string, string>;
  /** The number of the last step, so that steps after them can take the next. */
  count: number;
}

interface StatedCall {
  head: string;
  result: string;
}

interface HeapOwner {
  state: NamedState | undefined;
  field: string;
}

interface BaseFrame {
  labels: string[];
  /** The fields where the state may differ from the base state. */
  differing: ReadonlySet<string>;
}

/** What the steps of a traced evaluation read: the slice, its values and the terms that write them. */
export interface StepOptions {
  tracer: Tracer;
  definitions: ReadonlyMap<string, Definition>;
  unfoldings: ReadonlyMap<string, Unfolding>;
  constants: ReadonlyMap<string, Value>;
  terms: Terms;
  /** The level of the steps, such as 1 for <1>. */
  level: number;
  /** The lemma that gives the value of each call that the trace summarized, by the call's arguments. */
  lemmas: ReadonlyMap<readonly Value[], string>;
  /** The model values of the spec, which equal no other value. */
  modelValues: ReadonlySet<string>;
  /** Each fact that a step cites, by name, shared by every theorem of a module. */
  facts: Map<string, string>;
  /** Each operator that a step unfolds in lifted form, or undefined where it builds nothing, by name. */
  lifted: Map<string, LiftedOperator | undefined>;
}

interface StepContext extends StepOptions {
  path: TracedPath;
  steps: CallSteps;
  counter: number;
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
  /** The step that states where each named state agrees with the base state, by term. */
  baseFrames: Map<string, BaseFrame>;
  /** The step that states that each heap keeps the base state's first entries, by the heap's term and their count. */
  baseEntries: Map<string, string[]>;
  /** The step that states how each state's definition writes each heap, by the heap's term. */
  heapDefinitions: Map<string, string[]>;
  /** The step that states that two terms name the same function, by its statement. */
  aliases: Map<string, string>;
}

const HEAP_LEMMAS = ["JsHeapSet", "JsHeapSetShape", "JsHeapAppend", "JsHeapTruncate"];
const HEAP_OPERATORS = new Set(["HeapSet", "HeapAppend", "HeapTruncate"]);
const LIBRARY_LEMMAS = new Map([["Cardinality", ["FS_EmptySet"]]]);
/** The facts that hold by definition, which check() can't evaluate. */
export const ASSUMED_FACT = /^Js(?:ModelValue|Finished)_/;
const COMPUTED_OPERATORS = ["@@", ":>"];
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

const getFinishedFact = (domain: string, context: StepContext) => {
  const facts = context.steps.facts;
  const known = [...facts].find((entry) => entry[1] === domain)?.[0];
  if (known !== undefined) return known;
  const name = `JsFinished_${facts.size + 1}`;
  facts.set(name, domain);
  return name;
};

/** States a call of constants as a fact that check() evaluates, in place of a step for each call it makes. */
const emitClosedCall = (call: TracedCall, context: StepContext): string[] => {
  const terms = context.terms;
  const args = call.args.map((value) => getTerm(value, terms)).join(", ");
  const head = args === "" ? call.operator : `${call.operator}(${args})`;
  const result = getTerm(call.result, terms);
  terms.facts.clear();
  const statement = `${head} = ${result}`;
  const name = getFactName(statement, context);
  context.statements.set(name, statement);
  context.calls.set(name, { head, result });
  const domain = context.unfoldings.get(call.operator)?.domain;
  return domain === undefined
    ? [name]
    : [getFinishedFact(args === "" ? domain : `${domain}(${args})`, context), name];
};

const getModelValueFact = (name: string, context: StepContext) => {
  const others = [...context.modelValues].filter((other) => other !== name);
  return [
    `${name} \\notin Int \\cup STRING \\cup BOOLEAN`,
    ...(others.length === 0 ? [] : [`${name} \\notin {${others.join(", ")}}`]),
    `\\A jsF : jsF = [jsKey \\in DOMAIN jsF |-> jsF[jsKey]] => jsF # ${name}`,
  ].join(" /\\ ");
};

const getConstantFacts = (operator: string, context: StepContext) => {
  const definition = context.definitions.get(operator);
  if (definition?.kind !== "Operator") return [];
  return [...getExpressionReferences(definition.body)].flatMap((name) => {
    if (context.modelValues.has(name)) {
      const fact = `JsModelValue_${name}`;
      context.steps.facts.set(fact, getModelValueFact(name, context));
      return [fact];
    }
    const value = context.constants.get(name);
    if (value === undefined) return [];
    const term = getTerm(value, context.terms);
    return term === name ? [] : [getFactName(`${name} = ${term}`, context)];
  });
};

const getBy = (cited: readonly string[], expanded: readonly string[]) =>
  `BY ${["SMT", ...new Set(cited)].join(", ")}${expanded.length === 0 ? "" : ` DEF ${[...new Set(expanded)].join(", ")}`}`;

export const getFunctionNames = (text: string) => [...new Set(text.match(FUNCTION_NAME) ?? [])];

/** The functions that text names, with those that their literals name. */
const getReachedFunctions = (text: string, terms: Terms) => {
  const literals = new Map(
    [...terms.functions].map((entry) => [getFunctionNames(entry[1])[0], entry[0]]),
  );
  const reached = new Set(getFunctionNames(text));
  for (const name of reached) {
    for (const inner of getFunctionNames(literals.get(name) ?? "")) reached.add(inner);
  }
  return [...reached];
};

const getMention = (term: string) =>
  new RegExp(`(?<![\\w])${term.replace(/[()+.*?^$|[\]{}\\]/g, "\\$&")}(?![\\w(])`);

const pushStep = (
  context: StepContext,
  statement: string,
  justification: string,
  proof: readonly string[] = [],
) => {
  const label = `<${context.level}>${++context.counter}`;
  context.statements.set(label, statement);
  context.steps.lines.push(
    `${label}. ${statement}`,
    ...(proof.length === 0 ? [`  ${justification}`] : proof),
  );
  return label;
};

const getDomainFacts = (state: NamedState | undefined, context: StepContext): string[] => {
  if (state === undefined) return [];
  const known = context.domainFacts.get(state.term);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    `DOMAIN ${state.term} = DOMAIN ${context.terms.baseTerm}`,
    getBy(getDomainFacts(state.previous, context), [state.operator]),
  );
  context.domainFacts.set(state.term, [label]);
  return [label];
};

const getOwnerTerm = (owner: HeapOwner, context: StepContext) =>
  `${getStateTerm(owner.state, context.terms)}.${owner.field}`;

/** The step that states how the definition of state writes the heap in field. */
const getHeapDefinition = (
  state: NamedState,
  field: string,
  source: HeapSource,
  context: StepContext,
): string[] => {
  const key = `${state.term}.${field}`;
  const known = context.heapDefinitions.get(key);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    `${key} = ${getSourceTerm(source, context.terms)}`,
    getBy(
      [
        ...getDomainFacts(state.previous, context),
        getFactName(`"${field}" \\in DOMAIN ${context.terms.baseTerm}`, context),
      ],
      [state.operator, ...getFunctionNames(getSourceTerm(source, context.terms))],
    ),
  );
  context.heapDefinitions.set(key, [label]);
  return [label];
};

/** The number of entries from the first that heap shares with the base state's. */
const getSharedCount = (heap: Value, field: string, context: StepContext) => {
  const base = applyFunction(context.terms.base, field);
  const size = Math.min(getHeapSize(heap), getHeapSize(base));
  let count = 0;
  while (count < size && getHeapEntry(heap, count + 1) === getHeapEntry(base, count + 1)) count++;
  return count;
};

/** Proves that state holds a heap that another state holds, entry by entry, where it rebuilt it. */
const emitSameHeap = (
  state: NamedState,
  field: string,
  owner: HeapOwner,
  context: StepContext,
): string[] | undefined => {
  const heap = applyFunction(state.value, field);
  const size = getHeapSize(heap);
  const count = getSharedCount(heap, field, context);
  const own = { state, field };
  const frame = getBaseEntries(own, count, context);
  const ownerFrame = getBaseEntries(owner, count, context);
  if (frame === undefined || ownerFrame === undefined) return undefined;
  const reads: string[] = [];
  for (let index = count + 1; index <= size; index++) {
    const result = getTerm(getHeapEntry(heap, index), context.terms);
    for (const holder of [own, owner]) {
      const head = `HeapGet(${getOwnerTerm(holder, context)}, ${index})`;
      const read = emitOwnerRead(holder, index, head, result, context);
      if (read === undefined) return undefined;
      reads.push(...read);
    }
  }
  const statement = `${getOwnerTerm(own, context)} = ${getOwnerTerm(owner, context)}`;
  const label = pushStep(
    context,
    statement,
    getBy(
      [
        "JsHeapSame",
        ...getOwnerFacts(own, context),
        ...getOwnerFacts(owner, context),
        ...frame,
        ...ownerFrame,
        ...reads,
      ],
      [],
    ),
  );
  return [label];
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
  const key = `${state.term}.${field}`;
  const known = context.fieldFacts.get(key);
  if (known !== undefined) return known;
  const value = applyFunction(state.value, field);
  const owner = HEAP_FIELDS.includes(field) ? getHeapOwner(value, terms) : undefined;
  const source = state.heaps.get(field);
  if (owner !== undefined && source !== undefined) {
    const steps =
      owner.state === state
        ? getHeapDefinition(state, field, source, context)
        : emitSameHeap(state, field, owner, context);
    if (steps !== undefined) {
      context.fieldFacts.set(key, steps);
      return steps;
    }
  }
  const before = applyFunction(getStateValue(state.previous, terms), field);
  const isUnchanged = HEAP_FIELDS.includes(field)
    ? getHeapOwner(before, terms)?.state !== state.previous
    : value === before || valuesEqual(value, before);
  const previous = isUnchanged ? getFieldFacts(state.previous, field, context) : [];
  const term = owner === undefined ? getTerm(value, terms) : getOwnerTerm(owner, context);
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
      [state.operator, ...(isUnchanged ? [] : getFunctionNames(statement))],
    ),
  );
  context.fieldFacts.set(key, [label]);
  return [label];
};

const getBaseFrame = (state: NamedState | undefined, context: StepContext): BaseFrame => {
  if (state === undefined) return { labels: [], differing: new Set() };
  const known = context.baseFrames.get(state.term);
  if (known !== undefined) return known;
  const terms = context.terms;
  const previous = getBaseFrame(state.previous, context);
  const before = getStateValue(state.previous, terms);
  const differing = new Set<string>();
  const restored: string[] = [];
  for (const [index, key] of state.value.domain.entries()) {
    const field = String(key);
    const inner = state.value.range[index];
    const baseInner = terms.base.range[index];
    if (inner !== baseInner && !valuesEqual(inner, baseInner)) {
      differing.add(field);
    } else if (
      previous.differing.has(field) ||
      (inner !== before.range[index] && !valuesEqual(inner, before.range[index]))
    ) {
      restored.push(field);
    }
  }
  const fields = [...differing].map((field) => formatValue(field)).join(", ");
  const label = pushStep(
    context,
    `\\A jsField \\in DOMAIN ${terms.baseTerm} \\ {${fields}} : ${state.term}[jsField] = ${terms.baseTerm}[jsField]`,
    getBy(
      [
        ...getDomainFacts(state, context),
        ...previous.labels,
        ...restored.flatMap((field) => [
          ...getFieldFacts(state, field, context),
          ...getFieldFacts(undefined, field, context),
        ]),
      ],
      [state.operator],
    ),
  );
  const frame = { labels: [label], differing };
  context.baseFrames.set(state.term, frame);
  return frame;
};

const getHeapFacts = (heap: Value, context: StepContext): string[] => {
  const owner = getHeapOwner(heap, context.terms);
  return owner === undefined ? [] : getOwnerFacts(owner, context);
};

/** The step or fact that states the shape of the heap that owner holds. */
const getOwnerFacts = (owner: HeapOwner, context: StepContext): string[] => {
  const terms = context.terms;
  const term = getOwnerTerm(owner, context);
  const heap = applyFunction(getStateValue(owner.state, terms), owner.field);
  const statement = `JsHeap(${term}) /\\ ${term}.size = ${getHeapSize(heap)}`;
  if (owner.state === undefined) return [getFactName(statement, context)];
  const known = context.heapFacts.get(term);
  if (known !== undefined) return known;
  const source = owner.state.heaps.get(owner.field);
  const label = pushStep(
    context,
    statement,
    source === undefined
      ? getBy([...getFieldFacts(owner.state, owner.field, context), ...getHeapFacts(heap, context)], [])
      : getBy(
          [
            ...getHeapDefinition(owner.state, owner.field, source, context),
            ...getHeapFacts(source.before, context),
            ...HEAP_LEMMAS,
          ],
          [],
        ),
  );
  context.heapFacts.set(term, [label]);
  return [label];
};

const emitHeapRead = (call: TracedCall, head: string, result: string, context: StepContext) => {
  const [heap, index] = call.args;
  if (typeof index !== "number" || getHeapEntry(heap, index) === undefined) return undefined;
  const owner = getHeapOwner(heap, context.terms);
  return owner === undefined ? undefined : emitOwnerRead(owner, index, head, result, context);
};

/** Proves that head, which reads entry index of the heap that holder holds, is result. */
const emitOwnerRead = (
  holder: HeapOwner,
  index: number,
  head: string,
  result: string,
  context: StepContext,
) => {
  const terms = context.terms;
  const proof: string[] = [];
  const links: string[] = [];
  let owner = holder;
  for (;;) {
    const currentTerm = getOwnerTerm(owner, context);
    if (owner.state === undefined) {
      links.push(getFactName(`HeapGet(${currentTerm}, ${index}) = ${result}`, context));
      break;
    }
    const source = owner.state.heaps.get(owner.field);
    const before = source === undefined ? undefined : getHeapOwner(source.before, terms);
    if (source === undefined || before === undefined) return undefined;
    const isWritten = source.changes.some((change) => change.index === index);
    const cited = [
      ...getHeapDefinition(owner.state, owner.field, source, context),
      ...getOwnerFacts(before, context),
      ...HEAP_LEMMAS,
    ];
    const label = `<${context.level + 1}>${links.length + 1}`;
    proof.push(
      `  ${label}. HeapGet(${currentTerm}, ${index}) = ${isWritten ? result : `HeapGet(${getOwnerTerm(before, context)}, ${index})`}`,
      `    ${getBy(cited, isWritten ? [...getFunctionNames(result), ...getFunctionNames(getSourceTerm(source, terms))] : [])}`,
    );
    links.push(label);
    if (isWritten) break;
    owner = before;
  }
  const label = pushStep(context, `${head} = ${result}`, "", [
    ...proof,
    `  <${context.level + 1}> QED BY SMT, ${links.join(", ")}`,
  ]);
  context.calls.set(label, { head, result });
  return [label];
};

/** The steps that state that the heap owner holds keeps the first count entries of the base state's, where it does. */
const getBaseEntries = (
  owner: HeapOwner,
  count: number,
  context: StepContext,
): string[] | undefined => {
  const terms = context.terms;
  if (owner.state === undefined) return [];
  const term = getOwnerTerm(owner, context);
  const key = `${term} ${count}`;
  const known = context.baseEntries.get(key);
  if (known !== undefined) return known;
  const source = owner.state.heaps.get(owner.field);
  const before = source === undefined ? undefined : getHeapOwner(source.before, terms);
  if (source === undefined || before === undefined) return undefined;
  if (source.changes.some((change) => Number(change.index ?? Number(change.entry) + 1) <= count)) {
    return undefined;
  }
  const previous = getBaseEntries(before, count, context);
  if (previous === undefined) return undefined;
  const label = pushStep(
    context,
    `\\A jsEntry \\in 1..${count} : HeapGet(${term}, jsEntry) = HeapGet(${terms.baseTerm}.${owner.field}, jsEntry)`,
    getBy(
      [
        ...getHeapDefinition(owner.state, owner.field, source, context),
        ...getOwnerFacts(before, context),
        ...HEAP_LEMMAS,
        ...previous,
      ],
      [],
    ),
  );
  context.baseEntries.set(key, [label]);
  return [label];
};

const getRealmFrame = (heap: Value, count: number, context: StepContext) => {
  const owner = getHeapOwner(heap, context.terms);
  return owner === undefined || getHeapSize(heap) < count
    ? undefined
    : getBaseEntries(owner, count, context);
};

/** Proves that a step changed no object of the realm by JsRealmKept, in place of a read of each object. */
const emitRealmKept = (call: TracedCall, context: StepContext) => {
  const terms = context.terms;
  if (getSequenceElements(call.result)?.length !== 0) return undefined;
  const args = call.args.map((value) => getTerm(value, terms));
  const [heap, initialHeap] = call.args.map((value) => applyFunction(value, "objs"));
  const count = getHeapSize(initialHeap);
  const initialFrame = getRealmFrame(initialHeap, count, context);
  const frame = getRealmFrame(heap, count, context);
  if (initialFrame === undefined || frame === undefined) return undefined;
  const head = `${call.operator}(${args.join(", ")})`;
  const unwritten = call.args.flatMap((value) => {
    const state = typeof value === "object" ? terms.byValue.get(value) : undefined;
    return state !== undefined && getHeapOwner(applyFunction(value, "objs"), terms)?.state !== state
      ? getFieldFacts(state, "objs", context)
      : [];
  });
  const label = pushStep(
    context,
    `${head} = <<>>`,
    getBy(
      [
        "JsRealmKept",
        ...unwritten,
        ...frame,
        ...initialFrame,
        ...getHeapFacts(initialHeap, context),
        getFactName(`FoldLeftSeq([i \\in 1..JsPages(${count}) |-> <<>>]) = <<>>`, context),
      ],
      [],
    ),
  );
  context.calls.set(label, { head, result: "<<>>" });
  return [label];
};

const getLifted = (operator: string, context: StepContext) => {
  if (!context.lifted.has(operator)) {
    context.lifted.set(
      operator,
      liftOperator(
        context.definitions.get(operator),
        context.unfoldings.get(operator)?.body ?? operator,
        context.definitions,
      ),
    );
  }
  return context.lifted.get(operator);
};

/** States that computed has its value, which check() evaluates where it mentions no symbol. */
const emitComputed = (computed: Computed, cited: readonly string[], context: StepContext) => {
  const terms = context.terms;
  terms.facts.clear();
  const value = getTerm(computed.value, terms);
  const cites = [...cited, ...[...terms.facts].map((fact) => getFactName(fact, context))];
  terms.facts.clear();
  const statement = `${computed.text} = ${value}`;
  if (computed.isClosed) return getFactName(statement, context);
  const part = computed.part;
  const operators = [
    ...COMPUTED_OPERATORS.filter((operator) => computed.text.includes(operator)),
    ...(part === undefined ? [] : [part.name]),
  ];
  const built =
    typeof computed.value === "object" && computed.value.kind === "Function"
      ? computed.value
      : undefined;
  if (built?.domain.length === 0 && part !== undefined) {
    return pushStep(context, statement, getBy(["JsEmptyFunction"], operators));
  }
  const functions = getReachedFunctions(part === undefined ? statement : value, terms);
  if (computed.isRead) {
    return pushStep(context, statement, getBy([], getFunctionNames(computed.text)));
  }
  if (
    built === undefined ||
    built.functionClass === "record" ||
    getSequenceElements(built) !== undefined
  ) {
    return pushStep(context, statement, getBy(cites, [...operators, ...functions]));
  }
  const label = `<${context.level + 1}>`;
  const domain = getTerm(createSet(built.domain), terms);
  return pushStep(context, statement, "", [
    `  ${label}1. DOMAIN (${computed.text}) = ${domain}`,
    `    ${getBy(cites, [...operators, ...functions])}`,
    `  ${label}2. \\A jsKey \\in ${domain} : (${computed.text})[jsKey] = ${value}[jsKey]`,
    `    ${getBy(cites, [...operators, ...functions])}`,
    `  ${label}3. (${computed.text}) = [jsKey \\in DOMAIN (${computed.text}) |-> (${computed.text})[jsKey]]`,
    `    ${getBy([], operators)}`,
    `  ${label} QED BY SMT, ${label}1, ${label}2, ${label}3${functions.length === 0 ? "" : ` DEF ${functions.join(", ")}`}`,
  ]);
};

/** Adds each function in value that a term names, by its term. */
const collectNamedFunctions = (value: Value, found: Map<string, Value>, terms: Terms) => {
  if (typeof value !== "object" || hasStateOrHeap(value, terms)) return;
  if (value.kind === "Set") {
    for (const element of value.elements) collectNamedFunctions(element, found, terms);
  }
  if (value.kind !== "Function") return;
  const term = getTerm(value, terms);
  if (term.startsWith("JsV")) found.set(term, value);
  for (const inner of value.range) collectNamedFunctions(inner, found, terms);
};

/** Proves each function in results equal to one in values that another term names. */
const emitAliases = (
  results: readonly Value[],
  values: readonly Value[],
  context: StepContext,
) => {
  const terms = context.terms;
  const known = new Map<string, Value>();
  for (const value of values) collectNamedFunctions(value, known, terms);
  const written = new Map<string, Value>();
  for (const result of results) collectNamedFunctions(result, written, terms);
  terms.facts.clear();
  return [...written].flatMap(([term, value]) =>
    known.has(term)
      ? []
      : [...known].flatMap(([other, otherValue]) => {
          if (!isSameValue(terms.symbols, value, otherValue)) return [];
          const statement = `${other} = ${term}`;
          const label =
            context.aliases.get(statement) ??
            pushStep(context, statement, getBy([], getReachedFunctions(statement, terms)));
          context.aliases.set(statement, label);
          return [label];
        }),
  );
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
  const isClosed = [...call.args, call.result].every((value) => isClosedTerm(value, terms));
  if (isClosed && !HEAP_OPERATORS.has(call.operator)) return emitClosedCall(call, context);
  const realmSteps = call.operator === "ChangedRealmObjects" ? emitRealmKept(call, context) : undefined;
  if (realmSteps !== undefined) return realmSteps;
  const children = getCalls(call.calls, context).flatMap((child) => emitCall(child, context));
  if (HEAP_OPERATORS.has(call.operator)) return children;
  const inlined = [...new Set(getInlined(call.calls, context))];
  terms.facts.clear();
  preparePlan(call.result, terms);
  const args = call.args.map((value) => getTerm(value, terms));
  const head = args.length === 0 ? call.operator : `${call.operator}(${args.join(", ")})`;
  const result = getTerm(call.result, terms);
  const termFacts = [...terms.facts];
  terms.facts.clear();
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
  const isIn = (state: NamedState, text: string) => getMention(state.term).test(text);
  const mentioned = terms.states.filter((state) =>
    isIn(state, `${statement} ${childHeads} ${childResults}`),
  );
  const isComparing = [call.operator, ...inlined].some((operator) => {
    const definition = context.definitions.get(operator);
    return definition?.kind === "Operator" && isComparingExcept(definition.body);
  });
  const baseTerm = terms.baseTerm;
  const isBaseRead = [call.operator, ...inlined].some((operator) => {
    const definition = context.definitions.get(operator);
    return (
      definition?.kind === "Operator" && getExpressionReferences(definition.body).has(baseTerm)
    );
  });
  const baseFacts = [
    ...(isBaseRead
      ? [...fields].flatMap((field) =>
          context.stateFields.has(field) ? getFieldFacts(undefined, field, context) : [],
        )
      : []),
    ...(getMention(baseTerm).test(`${statement} ${childHeads} ${childResults}`) || isBaseRead
      ? [
          ...(isComparing
            ? [
                getFactName(
                  `${baseTerm} = [jsKey \\in DOMAIN ${baseTerm} |-> ${baseTerm}[jsKey]]`,
                  context,
                ),
              ]
            : []),
          ...HEAP_FIELDS.filter((field) => fields.has(field)).flatMap((field) =>
            getHeapFacts(applyFunction(terms.base, field), context),
          ),
        ]
      : []),
  ];
  const stateFacts = mentioned.flatMap((state) => [
    ...getDomainFacts(state, context),
    ...(isComparing ? getBaseFrame(state, context).labels : []),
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
  const hasIntRange = [call.operator, ...inlined].includes("NumFromInt");
  const facts = [
    ...termFacts.map((fact) => getFactName(fact, context)),
    ...getConstantFacts(call.operator, context),
    ...inlined.flatMap((name) => getConstantFacts(name, context)),
  ];
  const libraryLemmas = [call.operator, ...inlined].flatMap((operator) => {
    const definition = context.definitions.get(operator);
    return definition?.kind === "Operator"
      ? [...getExpressionReferences(definition.body)].flatMap(
          (reference) => LIBRARY_LEMMAS.get(reference) ?? [],
        )
      : [];
  });
  const cited = [
    ...children,
    ...baseFacts,
    ...stateFacts,
    ...facts,
    ...libraryLemmas,
    ...(introduced.length === 0 ? [] : ["JsHeapSetSet"]),
  ];
  const unfolding = context.unfoldings.get(call.operator);
  const applied = (operator: string) =>
    args.length === 0 ? operator : `${operator}(${args.join(", ")})`;
  const lemma = call.isSummarized ? context.lemmas.get(call.args) : undefined;
  if (lemma !== undefined) {
    const domain =
      unfolding === undefined
        ? []
        : [pushStep(context, applied(unfolding.domain), getBy([lemma, ...facts], []))];
    const value = pushStep(context, statement, getBy([lemma, ...facts], []));
    context.calls.set(value, { head, result });
    return [...domain, value];
  }
  const lifted = getLifted(call.operator, context);
  const calls = getCalls(call.calls, context);
  const replay = replayCall(call, calls, lifted, context);
  for (const entry of replay.computed) cited.push(emitComputed(entry, cited, context));
  cited.push(
    ...emitAliases(
      [call.result, ...calls.flatMap((child) => child.args)],
      [
        ...replay.computed.map((entry) => entry.value),
        ...calls.map((child) => child.result),
        ...call.args,
      ],
      context,
    ),
  );
  const functions = getReachedFunctions(
    [
      ...replay.compared,
      ...(introduced.length === 0
        ? []
        : [
            statement,
            ...children.map((label) => context.statements.get(label) ?? ""),
            ...introduced.map((state) => state.body),
          ]),
    ].join(" "),
    terms,
  );
  const expanded = [
    ...(lifted === undefined ? inlined : []),
    ...introduced.map((state) => state.operator),
    ...functions,
    ...(hasIntRange ? ["JsIntRange"] : []),
  ];
  if (lifted !== undefined) cited.push(lifted.lemma);
  if (unfolding === undefined) {
    const value = pushStep(context, statement, getBy(cited, [lifted?.name ?? call.operator, ...expanded]));
    context.calls.set(value, { head, result });
    return [value];
  }
  const premise =
    unfolding.premise === undefined
      ? []
      : [
          pushStep(
            context,
            applied(unfolding.premise),
            getBy(cited, [unfolding.premise, ...inlined, ...expanded]),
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
    getBy([unfolded, ...cited], [lifted?.name ?? unfolding.body, ...expanded]),
  );
  context.calls.set(value, { head, result });
  return [...premise, domain, unfolded, value];
};

/** Steps that prove what each call of path returns, naming the states the calls pass. */
export const getCallSteps = (path: TracedPath, options: StepOptions): CallSteps => {
  const steps: CallSteps = { lines: [], roots: [], facts: options.facts, count: 0 };
  const context: StepContext = {
    ...options,
    path,
    steps,
    counter: 0,
    statements: new Map(),
    calls: new Map(),
    fieldFacts: new Map(),
    domainFacts: new Map(),
    heapFacts: new Map(),
    stateFields: new Set(options.terms.base.domain.map(String)),
    baseFrames: new Map(),
    baseEntries: new Map(),
    heapDefinitions: new Map(),
    aliases: new Map(),
  };
  for (const call of getCalls(path.calls, context)) {
    const labels = emitCall(call, context);
    steps.roots.push(labels.at(-1) ?? "");
  }
  steps.count = context.counter;
  return steps;
};
