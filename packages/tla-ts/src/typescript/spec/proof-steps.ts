import type { Definition, OperatorDefinition } from "../../ast";
import {
  applyFunction,
  createSet,
  formatValue,
  getSequenceElements,
  valuesEqual,
  type FunctionValue,
  type Value,
} from "../../values";
import {
  getExpressionReferences,
  getFieldNames,
  isComparingExcept,
  mapExpression,
} from "./proof-expressions";
import type { Unfolding } from "./proof-slice";
import {
  getHeapEntry,
  getHeapSize,
  getStateValue,
  getTerm,
  hasStateOrHeap,
  isHeap,
  isState,
  isClosedTerm,
  HEAP_FIELDS,
  nameHeapWrite,
  preparePlan,
  type NamedHeap,
  type NamedState,
  type Terms,
} from "./proof-terms";
import { createArm, type Arm } from "./proof-arms";
import { replayCall, type Computed } from "./proof-computed";
import { liftOperator, type LiftedOperator } from "./proof-lift";
import { isSameValue } from "./proof-symbols";
import type {
  Callback,
  CallLemma,
  LemmaApplication,
  LemmaConclusion,
  TracedCall,
  TracedPath,
  Tracer,
} from "./proof-trace";

/** The steps that prove what each call of a traced evaluation returns, with the facts they cite. */
export interface CallSteps {
  lines: string[];
  /** The label of the step for each call that the evaluation made first. */
  roots: string[];
  /** The label of each step that such a call's recursion finishes. */
  domains: string[];
  /** Each fact about the base state or a constant that a step cites, by its name. */
  facts: Map<string, string>;
  /** The number of the last step, so that steps after them can take the next. */
  count: number;
}

interface StatedCall {
  head: string;
  result: string;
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
  /** The labels of the facts that every step uses. */
  used: readonly string[];
  /** The model values of the spec, which equal no other value. */
  modelValues: ReadonlySet<string>;
  /** Each fact that a step cites, by name, shared by every theorem of a module. */
  facts: Map<string, string>;
  /** Each operator that a step unfolds in lifted form, or undefined where it builds nothing, by name. */
  lifted: Map<string, LiftedOperator | undefined>;
  /** The case of an operator that the strings in a call choose, or undefined where it has few, by the operator and the strings. */
  arms: Map<string, Arm | undefined>;
  /** The operators that run a callback on each element of a symbolic sequence. */
  collecting: ReadonlySet<string>;
  /** The callback that each part of a lifted operator that calls one of those runs, by the part's name. */
  collected: Map<string, CollectedPart>;
}

/** A part of a lifted operator that runs a callback on each element of a symbolic sequence. */
export interface CollectedPart {
  part: OperatorDefinition;
  callback: Callback;
}

/** A field of a state, or an entry of the heap in it. */
export interface StatePlace {
  state: FunctionValue;
  field: string;
  index: number | undefined;
}

interface StepContext extends StepOptions {
  path: TracedPath;
  /** The states that the path's calls take and return, which tell its instances of a family from those of other paths. */
  reached: ReadonlySet<Value>;
  /** The terms that the path reads of symbolic sequences and places. */
  reads: readonly string[];
  steps: CallSteps;
  counter: number;
  statements: Map<string, string>;
  /** The call that each value step states, by label. */
  calls: Map<string, StatedCall>;
  /** The step or fact that states each field of each state, by state name and field. */
  fieldFacts: Map<string, string[]>;
  /** The step that states that each named state has the base state's domain, by name. */
  domainFacts: Map<string, string[]>;
  copyFacts: Map<string, string>;
  /** The step or fact that states the shape of each heap, by term. */
  heapFacts: Map<string, string[]>;
  /** The fields of the base state, which every named state shares. */
  stateFields: ReadonlySet<string>;
  /** The step that states where each named state agrees with the base state, by term. */
  baseFrames: Map<string, BaseFrame>;
  /** The step that states that each heap keeps the base state's first entries, by the heap's term and their count. */
  baseEntries: Map<string, string[]>;
  /** The step or fact that states an entry of a heap, by its statement. */
  heapEntries: Map<string, string>;
  /** The name of the heap that each call of a heap operator writes. */
  heapWrites: Map<TracedCall, NamedHeap>;
  /** The step that states that two terms name the same function, by its statement. */
  aliases: Map<string, string>;
  used: string[];
}

const HEAP_OPERATORS = new Set(["HeapSet", "HeapAppend", "HeapTruncate"]);
const CARDINALITY_LEMMAS = ["FS_EmptySet", "FS_Singleton"];
/** The name of the fact that Empty, a model value, is no other value. */
export const EMPTY_FACT = "JsModelValue_Empty";
/** The facts that hold by definition, which check() can't evaluate. */
export const ASSUMED_FACT = /^Js(?:ModelValue|Finished)_/;
const UPDATED_FIELD = /!\.(\w+)/g;
const NAMED_UPDATE = "EXCEPT !.props[(-1)]";
const COMPUTED_OPERATORS = ["@@", ":>"];
const FUNCTION_NAME = /\bJsV\d+\b/g;

const isInlined = (definition: Definition | undefined) =>
  definition?.kind === "Operator" && definition.params.some((param) => param.arity > 0);

const getCalls = (calls: readonly TracedCall[], context: StepContext): TracedCall[] =>
  calls.flatMap((call) =>
    call.callback === undefined && isInlined(context.definitions.get(call.operator))
      ? getCalls(call.calls, context)
      : [call],
  );

const getInlined = (calls: readonly TracedCall[], context: StepContext): string[] =>
  calls.flatMap((call) =>
    call.callback === undefined && isInlined(context.definitions.get(call.operator))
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

/** The fact that the model value name equals no other value. */
export const getModelValueFact = (name: string, modelValues: ReadonlySet<string>) => {
  const others = [...modelValues].filter((other) => other !== name);
  return [
    `${name} \\notin Int \\cup STRING \\cup BOOLEAN`,
    ...(others.length === 0 ? [] : [`${name} \\notin {${others.join(", ")}}`]),
    `\\A jsF : jsF = [jsKey \\in DOMAIN jsF |-> jsF[jsKey]] => jsF # ${name}`,
  ].join(" /\\ ");
};

const getConstantFacts = (
  operator: string,
  args: readonly Value[],
  context: StepContext,
): string[] => {
  const definition = context.definitions.get(operator);
  if (definition?.kind !== "Operator") return [];
  const members: string[] = [];
  const body = mapExpression(definition.body, (inner) => {
    if (inner.kind !== "Apply" || inner.operator !== "\\in") return inner;
    const [element, set] = inner.args;
    if (element.kind !== "Identifier" || set.kind !== "Identifier") return inner;
    const value = args[definition.params.findIndex((param) => param.name === element.name)];
    const elements = context.constants.get(set.name);
    if (value === undefined || !isClosedTerm(value, context.terms)) return inner;
    if (typeof elements !== "object" || elements.kind !== "Set") return inner;
    const isMember = elements.elements.some((member) => valuesEqual(member, value));
    const text = `(${getTerm(value, context.terms)} \\in ${set.name})`;
    members.push(getFactName(`${text} = ${isMember ? "TRUE" : "FALSE"}`, context));
    return element;
  });
  const constants = [...getExpressionReferences(body)].flatMap((name) => {
    if (context.modelValues.has(name)) {
      const fact = `JsModelValue_${name}`;
      context.steps.facts.set(fact, getModelValueFact(name, context.modelValues));
      return [fact];
    }
    const value = context.constants.get(name);
    if (value === undefined) return [];
    const term = getTerm(value, context.terms);
    return term === name ? [] : [getFactName(`${name} = ${term}`, context)];
  });
  return [...members, ...constants];
};

const getBy = (cited: readonly string[], expanded: readonly string[]) =>
  `BY ${["JsSMT", ...new Set(cited)].join(", ")}${expanded.length === 0 ? "" : ` DEF ${[...new Set(expanded)].join(", ")}`}`;

const getFunctionNames = (text: string) => [...new Set(text.match(FUNCTION_NAME) ?? [])];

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

const useStep = (context: StepContext, label: string) => {
  context.used.push(label);
  context.steps.lines.push(`<${context.level}> USE ${label}`);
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

const emitSameHeap = (
  left: NamedHeap,
  right: NamedHeap,
  heap: Value,
  context: StepContext,
): string[] => {
  const statement = `${left.term} = ${right.term}`;
  const known = context.aliases.get(statement);
  if (known !== undefined) return [known];
  const count = Math.min(getKeptCount(left), getKeptCount(right));
  const level = `<${context.level + 1}>`;
  const frames = [left, right].flatMap((named) => getBaseEntries(named, count, context));
  const isSame = (range: string) =>
    `\\A jsEntry \\in ${range} : HeapGet(${left.term}, jsEntry) = HeapGet(${right.term}, jsEntry)`;
  const proof = [`  ${level}0. ${isSame(`1..${count}`)}`, `    ${getBy(frames, [])}`];
  for (let index = count + 1; index <= left.size; index++) {
    const result = getTerm(getHeapEntry(heap, index), context.terms);
    const entries = [left, right].map((named) => emitEntry(named, index, result, context));
    proof.push(
      `  ${level}${index}. HeapGet(${left.term}, ${index}) = HeapGet(${right.term}, ${index})`,
      `    ${getBy(entries, [])}`,
    );
  }
  const labels = proof.flatMap((line) => line.match(/^ {2}(<\d+>\d+)\./)?.[1] ?? []);
  const shapes = [left, right].flatMap((named) => getShapeFacts(named, context));
  const label = pushStep(context, statement, "", [
    ...proof,
    `  ${level}${left.size + 1}. ${isSame(`1..${left.size}`)}`,
    `    ${getBy(labels, [])}`,
    `  ${level} QED ${getBy(["JsHeapSame", ...shapes, `${level}${left.size + 1}`], [])}`,
  ]);
  context.aliases.set(statement, label);
  return [label];
};

const getRenamedFacts = (heap: Value, context: StepContext) => {
  const named = context.terms.heaps.get(heap);
  const renamed = context.terms.renamedHeaps.get(heap);
  return named === undefined || renamed === undefined
    ? []
    : emitSameHeap(renamed, named, heap, context);
};

const getCopyFact = (state: NamedState, context: StepContext) => {
  const known = context.copyFacts.get(state.term);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    `${state.term} = [jsKey \\in DOMAIN ${state.term} |-> ${state.term}[jsKey]]`,
    getBy(
      state.previous !== undefined && state.body === state.previous.term
        ? [getCopyFact(state.previous, context)]
        : [],
      [state.operator],
    ),
  );
  context.copyFacts.set(state.term, label);
  return label;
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
  const before = applyFunction(getStateValue(state.previous, terms), field);
  const isUnchanged =
    value === before ||
    (HEAP_FIELDS.includes(field)
      ? getTerm(value, terms) === getTerm(before, terms)
      : valuesEqual(value, before));
  const previous = isUnchanged ? getFieldFacts(state.previous, field, context) : [];
  const term = getTerm(value, terms);
  const facts = [...terms.facts].map((fact) => getFactName(fact, context));
  terms.facts.clear();
  const held = state.heaps.get(field);
  const named = terms.heaps.get(value);
  if (held !== undefined && named !== undefined) {
    facts.push(...emitSameHeap(held, named, value, context));
  }
  if (
    isUnchanged
      ? previous.some((fact) => context.statements.get(fact)?.endsWith(` = ${term}`) === false)
      : HEAP_FIELDS.includes(field) && !state.body.includes(` = ${term}`)
  ) {
    facts.push(...getRenamedFacts(value, context));
  }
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
  const differing = new Set<string>();
  const restored: string[] = [];
  for (const [index, key] of state.value.domain.entries()) {
    const field = String(key);
    const inner = state.value.range[index];
    const baseInner = terms.base.range[index];
    const isSame = HEAP_FIELDS.includes(field)
      ? getTerm(inner, terms) === getTerm(baseInner, terms)
      : inner === baseInner || valuesEqual(inner, baseInner);
    if (!isSame) {
      differing.add(field);
    } else if (previous.differing.has(field) || state.body.includes(`!.${field} = `)) {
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
  const names = [context.terms.heaps.get(heap), context.terms.renamedHeaps.get(heap)];
  return names.flatMap((named) => (named === undefined ? [] : getShapeFacts(named, context)));
};

const getHeapLemmas = (body: string) =>
  body.startsWith("HeapSet")
    ? ["JsHeapSet", "JsHeapSetShape"]
    : [`Js${body.slice(0, body.indexOf("("))}`];

const getShapeFacts = (heap: NamedHeap, context: StepContext): string[] => {
  const statement = `JsHeap(${heap.term}) /\\ ${heap.term}.size = ${heap.size}`;
  if (heap.write === undefined) return [getFactName(statement, context)];
  const known = context.heapFacts.get(heap.term);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    statement,
    getBy(
      [...getShapeFacts(heap.write.before, context), ...getHeapLemmas(heap.write.body)],
      [heap.write.operator],
    ),
  );
  context.heapFacts.set(heap.term, [label]);
  return [label];
};

const emitEntry = (
  heap: NamedHeap,
  index: number,
  result: string,
  context: StepContext,
): string => {
  const statement = `HeapGet(${heap.term}, ${index}) = ${result}`;
  if (heap.write === undefined) return getFactName(statement, context);
  const known = context.heapEntries.get(statement);
  if (known !== undefined) return known;
  const write = heap.write;
  const isWritten = write.change.index === index;
  const compared =
    isWritten && write.change.entry !== result ? `${write.change.entry} ${result}` : "";
  const isArray = compared.includes("JsArrayProps(");
  const kept = isWritten ? undefined : emitEntry(write.before, index, result, context);
  const justification = getBy(
    [
      ...getShapeFacts(write.before, context),
      ...getHeapLemmas(write.body),
      ...(isArray ? ["JsLengthDescriptor"] : []),
    ],
    [
      write.operator,
      ...(isArray ? getReachedFunctions(compared, context.terms) : getFunctionNames(compared)),
    ],
  );
  const level = `<${context.level + 1}>`;
  const label = pushStep(
    context,
    statement,
    justification,
    kept === undefined
      ? []
      : [
          ...(context.used.length === 0 ? [] : [`  ${level} HIDE ${context.used.join(", ")}`]),
          `  ${level}1. HeapGet(${heap.term}, ${index}) = HeapGet(${write.before.term}, ${index})`,
          `    ${justification}`,
          `  ${level} QED ${getBy([`${level}1`, kept], [])}`,
        ],
  );
  context.heapEntries.set(statement, label);
  return label;
};

const emitCardinality = (elements: readonly string[], context: StepContext): string => {
  const set = `{${elements.join(", ")}}`;
  const statement = `IsFiniteSet(${set}) /\\ Cardinality(${set}) = ${elements.length}`;
  if (elements.length === 1) return pushStep(context, statement, "BY FS_Singleton");
  const known = emitCardinality(elements.slice(0, -1), context);
  const last = elements[elements.length - 1];
  const rest = `{${elements.slice(0, -1).join(", ")}}`;
  const level = `<${context.level + 1}>`;
  return pushStep(context, statement, "", [
    `  ${level}1. ${set} = ${rest} \\cup {${last}} /\\ ${last} \\notin ${rest}`,
    "    BY SMT",
    `  ${level}2. IsFiniteSet(${rest} \\cup {${last}}) /\\ Cardinality(${rest} \\cup {${last}}) = Cardinality(${rest}) + 1`,
    `    BY SMT, ${level}1, ${known}, FS_AddElement`,
    `  ${level} QED BY SMT, ${level}1, ${level}2, ${known}`,
  ]);
};

const emitHeapRead = (call: TracedCall, head: string, result: string, context: StepContext) => {
  const [heap, index] = call.args;
  const named = context.terms.heaps.get(heap);
  if (named === undefined || typeof index !== "number") return undefined;
  const label = emitEntry(named, index, result, context);
  context.statements.set(label, `${head} = ${result}`);
  context.calls.set(label, { head, result });
  return [label];
};

const getBaseEntries = (heap: NamedHeap, count: number, context: StepContext): string[] => {
  if (heap.write === undefined || count === 0) return [];
  const key = `${heap.term} ${count}`;
  const known = context.baseEntries.get(key);
  if (known !== undefined) return known;
  const write = heap.write;
  const label = pushStep(
    context,
    `\\A jsEntry \\in 1..${count} : HeapGet(${heap.term}, jsEntry) = HeapGet(${context.terms.baseTerm}.${heap.field}, jsEntry)`,
    getBy(
      [
        ...getBaseEntries(write.before, count, context),
        ...getShapeFacts(write.before, context),
        ...getHeapLemmas(write.body),
      ],
      [write.operator],
    ),
  );
  context.baseEntries.set(key, [label]);
  return [label];
};

const getKeptCount = (heap: NamedHeap): number => {
  if (heap.write === undefined) return heap.size;
  const change = heap.write.change;
  const kept = change.index === undefined ? Number(change.entry) : change.index - 1;
  return Math.min(kept, getKeptCount(heap.write.before));
};

const getRealmFrame = (heap: Value, count: number, context: StepContext) => {
  const named = context.terms.heaps.get(heap);
  return named === undefined || getKeptCount(named) < count
    ? undefined
    : getBaseEntries(named, count, context);
};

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
  const held = call.args.flatMap((value) =>
    typeof value === "object" ? getFieldFacts(terms.byValue.get(value), "objs", context) : [],
  );
  const label = pushStep(
    context,
    `${head} = <<>>`,
    getBy(
      [
        "JsRealmKept",
        ...held,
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

const emitKeptPages = (call: TracedCall, context: StepContext) => {
  if (call.operator !== "BaseKept") return [];
  const base = applyFunction(context.terms.base, "objs");
  const kept = applyFunction(call.args[2], "objs");
  const frame = getRealmFrame(kept, getHeapSize(base), context);
  if (kept === base || frame === undefined) return [];
  const [pages, basePages] = [kept, base].map((heap) => `${getTerm(heap, context.terms)}.pages`);
  return [
    pushStep(
      context,
      `\\A jsPage \\in DOMAIN ${basePages} : IF Len(${pages}[jsPage]) = Len(${basePages}[jsPage]) THEN ${pages}[jsPage] = ${basePages}[jsPage] ELSE SubSeq(${pages}[jsPage], 1, Len(${basePages}[jsPage])) = ${basePages}[jsPage]`,
      getBy(
        ["JsHeapKept", ...frame, ...getHeapFacts(kept, context), ...getHeapFacts(base, context)],
        [],
      ),
    ),
  ];
};

const getLifted = (operator: string, context: StepContext) => {
  if (!context.lifted.has(operator)) {
    context.lifted.set(
      operator,
      liftOperator(
        context.definitions.get(operator),
        context.unfoldings.get(operator)?.body ?? operator,
        context.definitions,
        context.collecting,
      ),
    );
  }
  return context.lifted.get(operator);
};

const getArm = (call: TracedCall, unfolding: Unfolding | undefined, context: StepContext) => {
  const definition = context.definitions.get(call.operator);
  if (unfolding === undefined || definition?.kind !== "Operator") return undefined;
  const strings = call.args.map((value) => (typeof value === "string" ? formatValue(value) : ""));
  const key = `${call.operator}(${strings.join(", ")})`;
  if (!context.arms.has(key)) {
    const suffix = String([...context.arms.values()].filter((arm) => arm !== undefined).length + 1);
    context.arms.set(key, createArm(definition, unfolding, call.args, suffix));
  }
  return context.arms.get(key);
};

const getStateFacts = (state: NamedState, fields: ReadonlySet<string>, context: StepContext) => [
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
];

interface ComputedStep {
  /** The part that the step gives the value of, where it does. */
  part: string | undefined;
  label: string;
}

const getOperator = (label: string, context: StepContext) =>
  context.calls.get(label)?.head.match(/^\w+/)?.[0] ?? "";

const getComputedCites = (
  computed: Computed,
  calls: readonly string[],
  steps: readonly ComputedStep[],
  facts: readonly string[],
  context: StepContext,
) => {
  const part = computed.part;
  const applied =
    part === undefined ? new Set(computed.text.match(/\w+/g)) : getExpressionReferences(part.body);
  return [
    ...calls.filter((label) => applied.has(getOperator(label, context))),
    ...steps.flatMap((step) =>
      step.part === undefined || applied.has(step.part) ? [step.label] : [],
    ),
    ...(part === undefined
      ? []
      : getMentionedStates(computed.text, context).flatMap((state) =>
          getStateFacts(state, new Set(getFieldNames(part.body)), context),
        )),
    ...facts,
  ];
};

const emitComputed = (computed: Computed, cited: readonly string[], context: StepContext) => {
  const terms = context.terms;
  terms.facts.clear();
  const value = getTerm(computed.value, terms);
  const cites = [...cited, ...[...terms.facts].map((fact) => getFactName(fact, context))];
  terms.facts.clear();
  const statement = `${computed.text} = ${value}`;
  if (computed.isClosed) return getFactName(statement, context);
  const kept = typeof computed.value === "object" ? terms.byValue.get(computed.value) : undefined;
  if (kept !== undefined) {
    const fields = new Set([...computed.text.matchAll(UPDATED_FIELD)].map((match) => match[1]));
    return pushStep(
      context,
      statement,
      getBy([getCopyFact(kept, context), ...getStateFacts(kept, fields, context)], []),
    );
  }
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
  if (built?.domain.length === 0 && computed.text.startsWith("SubSeq(")) {
    const lemma = computed.text.endsWith(", 2, 1)") ? "JsEmptyTail" : "JsEmptySubSeq";
    return pushStep(context, statement, getBy([lemma], []));
  }
  if (computed.text.startsWith("SubSeq(")) {
    return pushStep(context, statement, getBy(["JsSubSeq"], ["JsSeq"]));
  }
  if (computed.text.startsWith("Append(") && built === undefined) {
    return pushStep(context, statement, getBy(["JsAppendJoined"], []));
  }
  if (computed.named !== undefined) {
    const [before, after] = [computed.named.before, computed.named.after];
    const update = computed.text.slice(computed.text.indexOf(NAMED_UPDATE) + NAMED_UPDATE.length);
    const level = `<${context.level + 1}>`;
    const [beforeTerm, afterTerm] = [getTerm(before, terms), getTerm(after, terms)];
    return pushStep(context, statement, "", [
      `  ${level}1. [${beforeTerm} EXCEPT !${update} = ${afterTerm}`,
      `    ${getBy(cites, getFunctionNames(`${beforeTerm} ${afterTerm}`))}`,
      `  ${level} QED ${getBy([`${level}1`, "JsArrayNamed"], [])}`,
    ]);
  }
  const functions = getReachedFunctions(part === undefined ? statement : value, terms);
  if (computed.isRead) {
    const lemmas = computed.text.startsWith("JsArrayProps(") ? ["JsArrayNamed"] : [];
    return pushStep(context, statement, getBy(lemmas, getFunctionNames(computed.text)));
  }
  const elements = built === undefined ? undefined : getSequenceElements(built);
  if (part?.body.kind === "FunctionConstruction" && elements !== undefined && elements.length > 1) {
    const label = `<${context.level + 1}>`;
    const last = elements.length + 2;
    const justification = getBy(cites, operators);
    return pushStep(context, statement, "", [
      `  ${label}1. DOMAIN ${computed.text} = 1..${elements.length}`,
      `    ${justification}`,
      ...elements.flatMap((element, index) => [
        `  ${label}${index + 2}. ${computed.text}[${index + 1}] = ${getTerm(element, terms)}`,
        `    ${justification}`,
      ]),
      `  ${label}${last}. ${computed.text} = [jsKey \\in DOMAIN ${computed.text} |-> ${computed.text}[jsKey]]`,
      `    ${getBy([], operators)}`,
      `  ${label} QED ${getBy(
        Array.from({ length: last }, (_value, index) => `${label}${index + 1}`),
        value.startsWith("JsV") ? getFunctionNames(value) : [],
      )}`,
    ]);
  }
  if (built === undefined || built.functionClass === "record" || elements !== undefined) {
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
    `  ${label} QED BY JsSMT, ${label}1, ${label}2, ${label}3${functions.length === 0 ? "" : ` DEF ${functions.join(", ")}`}`,
  ]);
};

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

const emitAliases = (results: readonly Value[], values: readonly Value[], context: StepContext) => {
  const terms = context.terms;
  const known = new Map<string, Value>();
  for (const value of values) collectNamedFunctions(value, known, terms);
  const written = new Map<string, Value>();
  for (const result of results) collectNamedFunctions(result, written, terms);
  terms.facts.clear();
  return [...written].flatMap((entry) =>
    known.has(entry[0])
      ? []
      : [...known].flatMap((other) => {
          if (!isSameValue(terms.symbols, entry[1], other[1])) return [];
          const statement = `${other[0]} = ${entry[0]}`;
          const label =
            context.aliases.get(statement) ??
            pushStep(context, statement, getBy([], getReachedFunctions(statement, terms)));
          context.aliases.set(statement, label);
          return [label];
        }),
  );
};

const collectStates = (
  value: Value,
  base: FunctionValue,
  visited: Set<Value>,
  found: Set<Value>,
) => {
  if (typeof value !== "object" || value.kind !== "Function" || visited.has(value)) return;
  visited.add(value);
  if (isHeap(value)) return;
  if (isState(value, base)) {
    found.add(value);
    return;
  }
  for (const inner of value.range) collectStates(inner, base, visited, found);
};

const findReachedStates = (calls: readonly TracedCall[], base: FunctionValue) => {
  const visited = new Set<Value>();
  const found = new Set<Value>();
  const visit = (call: TracedCall) => {
    for (const value of [...call.args, call.result]) collectStates(value, base, visited, found);
    for (const inner of call.calls) visit(inner);
  };
  for (const call of calls) visit(call);
  return found;
};

const getMentionedStates = (text: string, context: StepContext) => {
  const named = context.terms.states.filter((state) => getMention(state.term).test(text));
  return named.filter((state) => {
    const instances = named.filter((other) => other.term === state.term);
    return state === (instances.find((other) => context.reached.has(other.value)) ?? instances[0]);
  });
};

const getReadFields = (operators: readonly string[], context: StepContext) =>
  new Set(
    operators.flatMap((operator) => {
      const definition = context.definitions.get(operator);
      return definition?.kind === "Operator" ? [...getFieldNames(definition.body)] : [];
    }),
  );

const emitHeapWrites = (calls: readonly TracedCall[], context: StepContext) => {
  const operators: string[] = [];
  const labels: string[] = [];
  for (const call of calls) {
    const written = context.heapWrites.get(call);
    const named = context.terms.heaps.get(call.result);
    if (written?.write === undefined || named === undefined) continue;
    operators.push(written.write.operator);
    if (written.term !== named.term) {
      labels.push(...emitSameHeap(written, named, call.result, context));
    }
  }
  return { operators, labels };
};

const emitUpdates = (
  made: readonly NamedState[],
  known: readonly NamedState[],
  context: StepContext,
) =>
  made.flatMap((state) => {
    const previous = state.previous;
    if (
      previous !== undefined &&
      known.includes(previous) &&
      (state.body !== previous.term || known.length === 1) &&
      !context.reads.some((term) => state.body.includes(term))
    ) {
      const renamed = HEAP_FIELDS.flatMap((field) => {
        const heap = applyFunction(state.value, field);
        const facts =
          heap === applyFunction(previous.value, field) ? getRenamedFacts(heap, context) : [];
        return facts.length === 0 ? [] : [...getFieldFacts(previous, field, context), ...facts];
      });
      const restated = [...context.stateFields].filter(
        (field) =>
          !HEAP_FIELDS.includes(field) &&
          state.body.includes(`!.${field} = `) &&
          valuesEqual(applyFunction(state.value, field), applyFunction(previous.value, field)),
      );
      return state.body === previous.term || renamed.length + restated.length > 0
        ? [
            getCopyFact(previous, context),
            ...renamed,
            ...restated.flatMap((field) => getFieldFacts(previous, field, context)),
          ]
        : [];
    }
    const frame = getBaseFrame(state, context);
    return known.map((other) => {
      const otherFrame = getBaseFrame(other, context);
      const fields = [...new Set([...frame.differing, ...otherFrame.differing])];
      const updates = fields.flatMap((field) => {
        const term = getTerm(applyFunction(state.value, field), context.terms);
        return term === getTerm(applyFunction(other.value, field), context.terms)
          ? []
          : [`!.${field} = ${term}`];
      });
      return pushStep(
        context,
        `${state.term} = ${updates.length === 0 ? other.term : `[${other.term} EXCEPT ${updates.join(", ")}]`}`,
        getBy(
          [
            getCopyFact(state, context),
            getCopyFact(other, context),
            ...getDomainFacts(state, context),
            ...getDomainFacts(other, context),
            ...frame.labels,
            ...otherFrame.labels,
            ...fields.flatMap((field) => [
              ...getFieldFacts(state, field, context),
              ...getFieldFacts(other, field, context),
            ]),
            ...HEAP_FIELDS.flatMap((field) =>
              getRenamedFacts(applyFunction(state.value, field), context),
            ),
          ],
          [],
        ),
      );
    });
  });

const getStates = (value: Value, terms: Terms): NamedState[] => {
  if (typeof value !== "object" || value.kind !== "Function" || isHeap(value)) return [];
  const state = terms.byValue.get(value);
  return state === undefined ? value.range.flatMap((inner) => getStates(inner, terms)) : [state];
};

const emitCollected = (
  computed: Computed,
  calls: readonly TracedCall[],
  context: StepContext,
): string | undefined => {
  const part = computed.part;
  const callback = calls.find((call) => call.result === computed.value)?.callback;
  if (part === undefined || callback === undefined) return undefined;
  context.collected.set(part.name, { part, callback });
  return pushStep(
    context,
    `${computed.text} = ${getTerm(computed.value, context.terms)}`,
    getBy([`JsCollect_${part.name}`], []),
  );
};

const emitApplication = (
  statement: string,
  lemma: CallLemma,
  application: LemmaApplication,
  conclusion: LemmaConclusion,
  held: readonly string[],
  facts: readonly string[],
  context: StepContext,
) => {
  const level = `<${context.level + 1}>`;
  const writeTerm = (value: Value) => getTerm(value, context.terms);
  const getNames = (values: readonly Value[]) =>
    values.flatMap((value) => getReachedFunctions(writeTerm(value), context.terms));
  const hidden = [...application.hidden.keys()];
  const givenLabels = application.given.map((_premise, index) => `${level}${index + 1}`);
  const last = `${level}${givenLabels.length + 1}`;
  return pushStep(context, statement, "", [
    ...[...application.hidden].map(
      (entry) => `  ${level} DEFINE ${entry[0]} == ${writeTerm(entry[1])}`,
    ),
    ...application.given.flatMap((premise, index) => [
      `  ${givenLabels[index]}. ${premise.write(writeTerm)}`,
      `    ${getBy(
        [
          ...givenLabels.slice(0, index),
          ...held,
          ...premise.lemmas,
          ...premise.facts.map((fact) => getFactName(fact, context)),
        ],
        [...premise.definitions, ...getNames(premise.unfolded)],
      )}`,
    ]),
    `  ${level} HIDE ${context.used.join(", ")}${context.used.length === 0 ? "" : " "}DEF ${hidden.join(", ")}`,
    `  ${last}. ${conclusion.write(writeTerm)}`,
    `    ${getBy([...givenLabels, ...conclusion.names], [])}`,
    `  ${level} QED ${getBy(
      [
        last,
        ...context.used,
        ...lemma.names,
        ...facts,
        ...lemma.facts.map((fact) => getFactName(fact, context)),
      ],
      [...hidden, ...lemma.definitions, ...getNames(application.unfolded)],
    )}`,
  ]);
};

const emitCall = (call: TracedCall, context: StepContext): string[] => {
  if (call.callback !== undefined) return [];
  const terms = context.terms;
  const isClosed = [...call.args, call.result].every((value) => isClosedTerm(value, terms));
  if (isClosed && !HEAP_OPERATORS.has(call.operator)) return emitClosedCall(call, context);
  const realmSteps =
    call.operator === "ChangedRealmObjects" ? emitRealmKept(call, context) : undefined;
  if (realmSteps !== undefined) return realmSteps;
  const calls = getCalls(call.calls, context);
  const children = calls.flatMap((child) => {
    if (HEAP_OPERATORS.has(child.operator)) {
      for (const value of call.args) getTerm(value, terms);
      preparePlan(call.result, terms);
    }
    return emitCall(child, context);
  });
  if (HEAP_OPERATORS.has(call.operator)) {
    context.heapWrites.set(call, nameHeapWrite(call.operator, call.args, call.result, terms));
    return children;
  }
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
  const values = children.filter((label) => context.calls.has(label));
  const domains = children.filter((label) => !context.calls.has(label));
  const childCalls = values.flatMap((label) => context.calls.get(label) ?? []);
  const childHeads = childCalls.map((stated) => stated.head).join(" ");
  const childResults = childCalls.map((stated) => stated.result).join(" ");
  const isIn = (state: NamedState, text: string) => getMention(state.term).test(text);
  const mentioned = getMentionedStates(`${statement} ${childHeads} ${childResults}`, context);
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
    ...(isComparing ? getBaseFrame(state, context).labels : []),
    ...getStateFacts(state, fields, context),
  ]);
  const introduced = mentioned.filter(
    (state) =>
      (isIn(state, result) || isIn(state, childHeads)) &&
      !isIn(state, args.join(" ")) &&
      !childCalls.some((stated) => isIn(state, stated.result) && !isIn(state, stated.head)),
  );
  const held = new Set(
    [...call.args, ...calls.map((child) => child.result)].flatMap((value) =>
      getStates(value, terms),
    ),
  );
  const restored = getStates(call.result, terms).filter(
    (state) => !held.has(state) && !introduced.some((other) => other.term === state.term),
  );
  const shapeFacts = fields.has("size")
    ? [...call.args, call.result].filter(isHeap).flatMap((heap) => getHeapFacts(heap, context))
    : [];
  const hasIntRange = [call.operator, ...inlined].includes("NumFromInt");
  const facts = [
    ...termFacts.map((fact) => getFactName(fact, context)),
    ...getConstantFacts(call.operator, call.args, context),
    ...inlined.flatMap((name) => getConstantFacts(name, [], context)),
  ];
  const isCounting = [call.operator, ...inlined].some((operator) => {
    const definition = context.definitions.get(operator);
    return (
      definition?.kind === "Operator" && getExpressionReferences(definition.body).has("Cardinality")
    );
  });
  const cardinalities = isCounting
    ? [
        ...CARDINALITY_LEMMAS,
        ...calls.flatMap((child) =>
          typeof child.result === "object" &&
          child.result.kind === "Set" &&
          child.result.elements.length > 1
            ? [
                emitCardinality(
                  child.result.elements.map((element) => getTerm(element, terms)),
                  context,
                ),
              ]
            : [],
        ),
      ]
    : [];
  const lifted = getLifted(call.operator, context);
  const appliedHere = lifted === undefined ? undefined : getExpressionReferences(lifted.body);
  const cited = [
    ...values.filter((label) => appliedHere?.has(getOperator(label, context)) ?? true),
    ...baseFacts,
    ...stateFacts,
    ...shapeFacts,
    ...facts,
    ...cardinalities,
    ...emitUpdates(
      [...introduced.filter((state) => isIn(state, result)), ...restored],
      mentioned.filter(
        (state) =>
          ![...introduced, ...restored].some((other) => other.term === state.term) &&
          (isIn(state, args.join(" ")) || isIn(state, childResults)),
      ),
      context,
    ),
  ];
  const unfolding = context.unfoldings.get(call.operator);
  const applied = (operator: string) =>
    args.length === 0 ? operator : `${operator}(${args.join(", ")})`;
  const lemma = call.lemma;
  if (lemma !== undefined) {
    const reason = getBy(
      [...lemma.names, ...facts, ...lemma.facts.map((fact) => getFactName(fact, context))],
      lemma.definitions,
    );
    const application = lemma.application;
    const finishing = application?.finishing;
    const domain = (unfolding === undefined ? [] : [applied(unfolding.domain)]).map((finished) =>
      application === undefined || finishing === undefined
        ? pushStep(context, finished, reason)
        : emitApplication(finished, lemma, application, finishing, children, facts, context),
    );
    const value =
      application === undefined
        ? pushStep(context, statement, reason)
        : emitApplication(statement, lemma, application, application, children, facts, context);
    if (lemma.fact !== undefined) {
      useStep(context, pushStep(context, lemma.fact, reason));
    }
    context.calls.set(value, { head, result });
    return [...domain, value];
  }
  const heaps = emitHeapWrites(calls, context);
  cited.push(...heaps.labels);
  const replay = replayCall(call, calls, lifted, context);
  const computed: ComputedStep[] = [];
  for (const entry of replay.computed) {
    computed.push({
      part: entry.part?.name,
      label:
        emitCollected(entry, calls, context) ??
        emitComputed(entry, getComputedCites(entry, values, computed, facts, context), context),
    });
  }
  cited.push(...computed.map((step) => step.label), ...emitKeptPages(call, context));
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
  const functions = getReachedFunctions([...replay.compared].join(" "), terms);
  const expanded = [
    ...(lifted === undefined ? inlined : []),
    ...introduced.map((state) => state.operator),
    ...heaps.operators,
    ...functions,
    ...(hasIntRange ? ["JsIntRange"] : []),
  ];
  if (lifted !== undefined) {
    const body = unfolding === undefined ? head : applied(unfolding.body);
    cited.push(pushStep(context, `${body} = ${applied(lifted.name)}`, getBy([lifted.lemma], [])));
  }
  const arm = lifted === undefined ? getArm(call, unfolding, context) : undefined;
  const applyArm = (operator: string) =>
    `${operator}(${arm?.kept.map((index) => args[index]).join(", ")})`;
  if (unfolding === undefined) {
    const value = pushStep(
      context,
      statement,
      getBy(cited, [lifted?.name ?? call.operator, ...expanded]),
    );
    context.calls.set(value, { head, result });
    return [value];
  }
  const premise =
    unfolding.premise === undefined
      ? []
      : [
          pushStep(
            context,
            arm?.premise === undefined ? applied(unfolding.premise) : applyArm(arm.premise),
            getBy(
              [...cited, ...domains],
              [arm?.premise ?? unfolding.premise, ...inlined, ...expanded],
            ),
          ),
        ];
  if (unfolding.premise !== undefined && arm?.enter !== undefined) {
    premise.push(pushStep(context, applied(unfolding.premise), getBy([...premise, arm.enter], [])));
  }
  const domain = pushStep(
    context,
    applied(unfolding.domain),
    getBy(
      unfolding.enter === undefined ? [...cited, ...domains] : [...premise, unfolding.enter],
      [],
    ),
  );
  const unfolded = pushStep(
    context,
    `${head} = ${applied(unfolding.body)}`,
    getBy([domain, unfolding.unfold], []),
  );
  if (arm !== undefined) {
    const statedArm = `${applied(unfolding.body)} = ${applyArm(arm.body)}`;
    cited.push(pushStep(context, statedArm, getBy([arm.lemma], [])));
  }
  const value = pushStep(
    context,
    statement,
    getBy([unfolded, ...cited], [lifted?.name ?? arm?.body ?? unfolding.body, ...expanded]),
  );
  context.calls.set(value, { head, result });
  return [domain, value];
};

/** Steps that prove what each call of path returns and what each of places holds, naming the states the calls pass. */
export const getCallSteps = (
  path: TracedPath,
  options: StepOptions,
  places: readonly StatePlace[] = [],
): CallSteps => {
  const steps: CallSteps = { lines: [], roots: [], domains: [], facts: options.facts, count: 0 };
  const context: StepContext = {
    ...options,
    path,
    reached: findReachedStates(path.calls, options.terms.base),
    reads: [...path.reads.keys()],
    steps,
    counter: 0,
    statements: new Map(),
    calls: new Map(),
    fieldFacts: new Map(),
    domainFacts: new Map(),
    copyFacts: new Map(),
    heapFacts: new Map(),
    stateFields: new Set(options.terms.base.domain.map(String)),
    baseFrames: new Map(),
    baseEntries: new Map(),
    heapEntries: new Map(),
    heapWrites: new Map(),
    aliases: new Map(),
    used: [...options.used],
  };
  if (options.used.length > 0) {
    steps.lines.push(`<${context.level}> USE ${options.used.join(", ")}`);
  }
  for (const [term, read] of path.reads) {
    const value = getTerm(read.value, context.terms);
    const label = pushStep(
      context,
      [...(value === `(${term})` ? [] : [`${term} = ${value}`]), ...read.facts].join(" /\\ "),
      getBy(read.lemmas, ["JsIntRange", "IntLimit", ...read.definitions]),
    );
    useStep(context, label);
  }
  for (const call of getCalls(path.calls, context)) {
    const labels = emitCall(call, context);
    const root = labels.at(-1);
    if (root !== undefined) steps.roots.push(root);
    steps.domains.push(...labels.slice(0, -1));
  }
  for (const place of places) {
    const state = context.terms.byValue.get(place.state);
    if (state === undefined) continue;
    steps.roots.push(...getFieldFacts(state, place.field, context));
    const heap = applyFunction(place.state, place.field);
    const named = context.terms.heaps.get(heap);
    if (named === undefined || place.index === undefined) continue;
    const entry = getTerm(getHeapEntry(heap, place.index), context.terms);
    steps.roots.push(emitEntry(named, place.index, entry, context));
  }
  steps.count = context.counter;
  return steps;
};
