import { PairMap } from "../../pair-map";
import type { Definition, Expression, OperatorDefinition } from "../../ast";
import { TlaTypeScriptError } from "../../errors";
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
  getHeapSize,
  getStateValue,
  getApplication,
  getTerm,
  PLACE,
  hasStateOrHeap,
  isHeap,
  isRecordFunction,
  isState,
  isClosedTerm,
  HEAP_FIELDS,
  isFunction,
  nameHeapWrite,
  isGrown,
  preparePlan,
  type HeapGrowth,
  type HeapWrite,
  type NamedHeap,
  type NamedState,
  type Terms,
} from "./proof-terms";
import { findArrayLemma, findTupleLemma, getBuiltLemma } from "./proof-tuples";
import { createArm, type Arm } from "./proof-arms";
import { replayCall, replayPremise, type Computed } from "./proof-computed";
import { liftOperator, type LiftedOperator } from "./proof-lift";
import { getFrameText, getFreeText } from "./proof-growth";
import { getEntryAt, readEntry } from "./proof-heap-runs";
import {
  addLinear,
  findLinear,
  getLinearText,
  isAtLeastZero,
  isSameValue,
  startPath,
  substituteText,
  type Linear,
  type SequenceRead,
} from "./proof-symbols";
import type {
  Callback,
  CallLemma,
  LemmaApplication,
  LemmaConclusion,
  PathProgress,
  StatePremise,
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
  /** The line from which the steps use each decision of the path, where they state them. */
  forks: number[];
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
  /** The operators that every step unfolds. */
  unfolded: readonly string[];
  /** The step that states the ranges each path assumes, where the steps state the path's decisions as they reach them. */
  guard: string | undefined;
  /** The model values of the spec, which equal no other value. */
  modelValues: ReadonlySet<string>;
  /** Each fact that a step cites, by name, shared by every theorem of a module. */
  facts: Map<string, string>;
  /** The proof of each lemma of tuples that a step cites, by name. */
  tuples: Map<string, string>;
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
  index: Linear | undefined;
}

export interface StepContext extends StepOptions {
  path: TracedPath;
  /** The states that the path's calls take and return, which tell its instances of a family from those of other paths. */
  reached: ReadonlySet<Value>;
  /** The terms that the path reads of symbolic sequences and places. */
  reads: readonly (readonly [string, SequenceRead])[];
  /** What of the path the steps have stated. */
  stated: PathProgress;
  /** The terms of reads that the steps have stated. */
  statedReads: Set<string>;
  steps: CallSteps;
  counter: number;
  statements: Map<string, string>;
  labels: Map<string, string>;
  /** The call that each value step states, by label. */
  calls: Map<string, StatedCall>;
  /** The step or fact that states each field of each state, by state name and field. */
  fieldFacts: PairMap<string, string, string[]>;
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
  baseEntries: PairMap<string, number, string[]>;
  /** The step that states what a heap keeps of another, by its statement. */
  frames: Map<string, string>;
  /** The step or fact that states an entry of a heap, by its statement. */
  heapEntries: Map<string, string>;
  /** The name of the heap that each call of a heap operator writes. */
  heapWrites: Map<TracedCall, NamedHeap>;
  /** The step that states that two terms name the same function, by its statement. */
  aliases: Map<string, string>;
  used: string[];
  unfolded: readonly string[];
}

const HEAP_OPERATORS = new Set(["HeapSet", "HeapAppend", "HeapTruncate"]);
const CARDINALITY_LEMMAS = ["FS_EmptySet", "FS_Singleton"];
/** The name of the fact that Empty, a model value, is no other value. */
export const EMPTY_FACT = "JsModelValue_Empty";
/** The facts that hold by definition, which check() can't evaluate. */
export const ASSUMED_FACT = /^Js(?:ModelValue|Finished)_/;
export const UPDATED_FIELD = /!\.(\w+)/g;
const STATE_STATEMENT = /^(DOMAIN )?JsS\d+\b|^\\A jsField /;
const HEAP_STATEMENT = /^(HeapGet|JsHeap)\(|^\\A jsEntry /;
const NAMED_TERM = /\bJs[SHV]\d+\b(\((?:[^()]|\([^()]*\))*\))?/g;
const MOVED_ARGUMENT = /(?<=[(,] ?)\((?:[^()]|\([^()]*\))*\)(?=[,)])/g;
const SYMBOL = /\bmodel\b|\bjs[A-Z_]\w*|\bJs(?!Premise_|Domain_|Body_|Heap\b|[SHV]\d+\b(?!\())\w+/;
const START_ARGUMENTS = /\(.*\(0\)\)/;
const KEY = /<<\d+(?:, \d+)*>>/;
const KEYS = new RegExp(KEY, "g");
const UPDATED_KEY = /!(?:\.\w+)*\[<<\d+(?:, \d+)*>>\]/g;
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

const getArguments = (call: TracedCall, terms: Terms) =>
  call.args.map((value) => getTerm(value, terms)).join(", ");

const getHead = (call: TracedCall, terms: Terms) =>
  call.args.length === 0 ? call.operator : `${call.operator}(${getArguments(call, terms)})`;

const emitClosedCall = (call: TracedCall, context: StepContext): string[] => {
  const terms = context.terms;
  const args = getArguments(call, terms);
  const head = getHead(call, terms);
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

const getRefutedBody = (body: Expression): Expression =>
  body.kind === "Exists" && body.body.kind === "And"
    ? {
        ...body,
        body: {
          ...body.body,
          operands: body.body.operands.filter(
            (operand) => operand.kind !== "Apply" || operand.operator !== "\\notin",
          ),
        },
      }
    : body;

const getConstantFacts = (
  operator: string,
  args: readonly Value[],
  options: { isRefuted: boolean },
  context: StepContext,
): string[] => {
  const definition = context.definitions.get(operator);
  if (definition?.kind !== "Operator") return [];
  const members: string[] = [];
  const refuted = options.isRefuted ? getRefutedBody(definition.body) : definition.body;
  const body = mapExpression(refuted, (inner) => {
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

export const getBy = (cited: readonly string[], expanded: readonly string[]) =>
  `BY ${["JsSMT", ...new Set(cited)].join(", ")}${expanded.length === 0 ? "" : ` DEF ${[...new Set(expanded)].join(", ")}`}`;

const getFunctionNames = (text: string) => [...new Set(text.match(FUNCTION_NAME) ?? [])];

export const getReachedFunctions = (text: string, terms: Terms) => {
  const literals = new Map(
    [...terms.functions].map((entry) => [getFunctionNames(entry[1])[0], entry[0]]),
  );
  const reached = new Set(getFunctionNames(text));
  for (const name of reached) {
    for (const inner of getFunctionNames(literals.get(name) ?? "")) reached.add(inner);
  }
  return [...reached];
};

const getArrayLemmas = (functions: readonly string[], context: StepContext) =>
  functions.flatMap((name) => {
    const size = context.terms.arrays.get(name);
    const lemma = size === undefined ? undefined : findArrayLemma(size);
    if (lemma === undefined) return [];
    if (!context.tuples.has(lemma.name)) {
      const facts = lemma.facts.map((fact) => getFactName(fact, context));
      context.tuples.set(lemma.name, lemma.getProof(facts));
    }
    return [lemma.name];
  });

const readArguments = (text: string, start: number) => {
  const found: string[] = [];
  let depth = 0;
  let from = start + 1;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth > 1 || (depth === 1 && character !== ",")) continue;
    found.push(text.slice(from, index).trim());
    from = index + 1;
    if (depth === 0) break;
  }
  return found;
};

const getFunctionFacts = (text: string, terms: Terms) => {
  const written = new Map(
    [...terms.functions].map((entry) => [getFunctionNames(entry[1])[0], entry]),
  );
  const facts = new Map<string, string>();
  const pending = [text];
  for (const inner of pending) {
    for (const match of inner.matchAll(FUNCTION_NAME)) {
      const entry = written.get(match[0]);
      if (entry === undefined) continue;
      const term = entry[1];
      const name = match[0];
      const parameters = term === name ? [] : readArguments(term, name.length);
      const args = term === name ? [] : readArguments(inner, match.index + name.length);
      const application = getApplication(name, args);
      if (facts.has(application)) continue;
      const fact = args.reduce(
        (body, argument, index) =>
          argument === parameters[index] ? body : substituteText(body, parameters[index], argument),
        entry[0],
      );
      facts.set(application, `${application} = ${fact}`);
      pending.push(fact);
    }
  }
  return [...facts.values()];
};

const getMention = (term: string) =>
  new RegExp(`(?<![\\w])${term.replace(/[()+.*?^$|[\]{}\\]/g, "\\$&")}(?![\\w(])`);

const isMentioned = (term: string, text: string) =>
  text.includes(term) && getMention(term).test(text);

const pushApart = (
  context: StepContext,
  statement: string,
  justification: string,
  proof: readonly string[] = [],
) => {
  const known = context.labels.get(statement);
  if (known !== undefined) return known;
  stateMentionedReads(statement, context);
  const label = `<${context.level}>${++context.counter}`;
  context.statements.set(label, statement);
  context.labels.set(statement, label);
  context.steps.lines.push(
    `${label}. ${statement}`,
    ...(proof.length === 0 ? [`  ${justification}`] : proof),
  );
  return label;
};

const isMoved = (text: string) => {
  const named = text.match(NAMED_TERM) ?? [];
  const moved = new Set(named.flatMap((term) => term.match(MOVED_ARGUMENT) ?? []));
  return [...moved].some((argument) => named.some((term) => !term.includes(argument)));
};

const isApart = (statement: string) =>
  !isMoved(statement) &&
  (STATE_STATEMENT.test(statement) ||
    !SYMBOL.test(
      HEAP_STATEMENT.test(statement)
        ? statement.replaceAll("jsEntry", "")
        : statement.replaceAll(NAMED_TERM, ""),
    ));

const useContext = (context: StepContext, level: number) => {
  const facts = [
    context.used.join(", "),
    ...(context.unfolded.length === 0 ? [] : [`DEF ${context.unfolded.join(", ")}`]),
  ].filter((text) => text !== "");
  return facts.length === 0 ? [] : [`<${level}> USE ${facts.join(" ")}`];
};

export const useStep = (context: StepContext, label: string) => {
  context.used.push(label);
};

const stateReads = (reads: StepContext["reads"], context: StepContext) => {
  for (const [term, read] of reads) {
    if (context.statedReads.has(term)) continue;
    context.statedReads.add(term);
    const value = getTerm(read.value, context.terms);
    const label = pushRanged(
      context,
      [...(value === `(${term})` ? [] : [`${term} = ${value}`]), ...read.facts].join(" /\\ "),
      getBy(
        [...read.lemmas, ...read.closed.map((fact) => getFactName(fact, context))],
        ["JsIntRange", "IntLimit", ...read.definitions],
      ),
      [],
    );
    useStep(context, label);
  }
};

const stateMentionedReads = (statement: string, context: StepContext) =>
  stateReads(
    context.reads.filter((read) => {
      const start = START_ARGUMENTS.exec(read[0]);
      return start !== null && statement.includes(start[0]);
    }),
    context,
  );

/** Adds a step whose proof uses the ranges and decisions that hold there, where statement mentions what they are of. */
export const pushStep = (
  context: StepContext,
  statement: string,
  justification: string,
  proof: readonly string[] = [],
) => {
  return isApart(statement)
    ? pushApart(context, statement, justification, proof)
    : pushRanged(context, statement, justification, proof);
};

const pushRanged = (
  context: StepContext,
  statement: string,
  justification: string,
  proof: readonly string[] = [],
) => {
  stateMentionedReads(statement, context);
  const used = useContext(context, context.level + 1);
  return pushApart(
    context,
    statement,
    justification,
    used.length === 0
      ? proof
      : [
          ...used.map((line) => `  ${line}`),
          ...(proof.length === 0 ? [`  <${context.level + 1}> QED ${justification}`] : proof),
        ],
  );
};

/** The label that the steps of a path give its decision index until writeBranches places it. */
export const getDecisionLabel = (index: number) => `<0>${index + 1}`;

const stateProgress = (progress: PathProgress, context: StepContext) => {
  const stated = context.stated;
  context.stated = {
    decisions: Math.max(stated.decisions, progress.decisions),
    assumed: Math.max(stated.assumed, progress.assumed),
    reads: Math.max(stated.reads, progress.reads),
  };
  if (context.guard !== undefined) {
    for (let index = stated.decisions; index < progress.decisions; index++) {
      context.steps.forks.push(context.steps.lines.length);
      useStep(context, getDecisionLabel(index));
    }
    const assumed = context.path.assumed.slice(stated.assumed, progress.assumed);
    if (assumed.length > 0) {
      const label = pushStep(
        context,
        assumed.join(" /\\ "),
        getBy([...context.used, context.guard], []),
      );
      useStep(context, label);
    }
  }
  stateReads(context.reads.slice(stated.reads, progress.reads), context);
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

/** Steps that heap holds the entries of before but for those at the indices changed, by their labels. */
export const emitFrame = (
  heap: NamedHeap,
  before: NamedHeap,
  changed: readonly Linear[],
  context: StepContext,
): string[] => {
  const origin = heap.origin;
  if (heap.term === before.term || origin.kind === "base") return [];
  const statement = getFrameText(heap.term, before, changed);
  const known = context.frames.get(statement);
  if (known !== undefined) return [known];
  const isAcross =
    before.size.terms.length === 0 && heap.size.terms.length + origin.before.size.terms.length > 0;
  const label = (isAcross ? pushRanged : pushStep)(
    context,
    statement,
    origin.kind === "growth"
      ? getBy(emitFrame(origin.before, before, changed, context), [getGrowthOperator(origin)])
      : getBy(
          [
            ...emitFrame(origin.before, before, changed, context),
            ...getShapeFacts(origin.before, context),
            ...getHeapLemmas(origin.body),
          ],
          [origin.operator],
        ),
  );
  context.frames.set(statement, label);
  return [label];
};

const emitStepFrame = (heap: NamedHeap, context: StepContext) =>
  heap.origin.kind === "base"
    ? []
    : emitFrame(heap, heap.origin.before, getChangedIndices(heap), context);

const getFixedStart = (heap: NamedHeap): NamedHeap | undefined => {
  let current = heap;
  for (;;) {
    if (current.size.terms.length === 0 || current.origin.kind === "base") return undefined;
    const before = current.origin.before;
    if (before.size.terms.length === 0) return before;
    current = before;
  }
};

const getRewritten = (
  heap: NamedHeap,
  start: NamedHeap,
  symbols: Terms["symbols"],
): Set<number> | undefined => {
  if (heap.term === start.term) return new Set();
  const origin = heap.origin;
  if (origin.kind === "base" || (origin.kind === "write" && origin.change.kind === "truncate")) {
    return undefined;
  }
  const rewritten = getRewritten(origin.before, start, symbols);
  if (rewritten === undefined) return undefined;
  for (const index of getChangedIndices(heap)) {
    if (index.terms.length === 0) rewritten.add(index.offset);
    else if (!isAtLeastZero(symbols, { ...index, offset: index.offset - start.size.offset - 1 })) {
      return undefined;
    }
  }
  return isAtLeastZero(symbols, addLinear(heap.size, start.size, -1)) ? rewritten : undefined;
};

const emitFixedFrame = (
  heap: NamedHeap,
  start: NamedHeap,
  rewritten: ReadonlySet<number>,
  context: StepContext,
): string[] => {
  const origin = heap.origin;
  if (heap.term === start.term || origin.kind === "base") return [];
  const own = getChangedIndices(heap);
  const places = [...rewritten].map((offset) => ({ terms: [], offset }));
  const statement = getFrameText(heap.term, start, places);
  const known = context.frames.get(statement);
  if (known !== undefined) return [known];
  const label = pushStep(
    context,
    statement,
    getBy(
      [
        ...emitFrame(heap, origin.before, own, context),
        ...emitFixedFrame(
          origin.before,
          start,
          getRewritten(origin.before, start, context.terms.symbols) ?? rewritten,
          context,
        ),
      ],
      [],
    ),
  );
  context.frames.set(statement, label);
  return [label];
};

const emitFixedEntry = (
  heap: NamedHeap,
  index: Linear,
  result: string,
  context: StepContext,
): string | undefined => {
  const start = getFixedStart(heap);
  if (start === undefined || index.terms.length > 0 || index.offset > start.size.offset) {
    return undefined;
  }
  const rewritten = getRewritten(heap, start, context.terms.symbols);
  if (rewritten === undefined || rewritten.has(index.offset)) return undefined;
  const kept = emitEntry(start, index, result, context);
  const frame = emitFixedFrame(heap, start, rewritten, context);
  const level = `<${context.level + 1}>`;
  return pushApart(context, `HeapGet(${heap.term}, ${index.offset}) = ${result}`, "", [
    `  ${level}1. HeapGet(${heap.term}, ${index.offset}) = HeapGet(${start.term}, ${index.offset})`,
    `    ${getBy(frame, [])}`,
    `  ${level} QED ${getBy([`${level}1`, kept], [])}`,
  ]);
};

const getWrites = (heap: NamedHeap): NamedHeap[] =>
  heap.origin.kind === "write" ? [heap, ...getWrites(heap.origin.before)] : [heap];

const getWrittenIndex = (origin: NamedHeap["origin"]): Linear[] => {
  if (origin.kind !== "write" || origin.change.kind === "truncate") return [];
  const size = origin.before.size;
  return origin.change.kind === "set"
    ? [origin.change.index]
    : [{ ...size, offset: size.offset + 1 }];
};

const emitSameWrites = (
  left: NamedHeap,
  right: NamedHeap,
  heap: Value,
  context: StepContext,
): string[] => {
  const symbols = context.terms.symbols;
  const chains = [left, right].map(getWrites);
  const shared = chains[0].find((named) => chains[1].some((other) => other.term === named.term));
  const writes =
    shared === undefined
      ? []
      : chains.flatMap((chain) =>
          chain.slice(
            0,
            chain.findIndex((named) => named.term === shared.term),
          ),
        );
  const isKept = (size: Linear) =>
    shared !== undefined && isAtLeastZero(symbols, addLinear(size, shared.size, -1));
  if (shared === undefined || !writes.every((named) => isKept(named.size))) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove that two heaps that a loop grows are the same",
    );
  }
  const changed = [
    ...new Map(
      writes
        .flatMap((write) => getWrittenIndex(write.origin))
        .filter((index) => isAtLeastZero(symbols, addLinear(left.size, index, -1)))
        .map((index) => [getLinearText(index), index] as const),
    ).values(),
  ];
  const facts = [left, right].flatMap((named) => [
    ...getShapeFacts(named, context),
    ...emitFrame(named, shared, changed, context),
    ...changed.map((index) =>
      emitEntry(named, index, getTerm(getEntryAt(symbols, heap, index), context.terms), context),
    ),
  ]);
  const same = pushStep(
    context,
    `\\A jsEntry \\in 1..${getLinearText(left.size)} : HeapGet(${left.term}, jsEntry) = HeapGet(${right.term}, jsEntry)`,
    getBy(facts, []),
  );
  const shapes = [left, right].flatMap((named) => getShapeFacts(named, context));
  return [
    pushStep(context, `${left.term} = ${right.term}`, getBy(["JsHeapSame", ...shapes, same], [])),
  ];
};

const getHistory = (heap: NamedHeap): NamedHeap[] =>
  heap.origin.kind === "base" ? [heap] : [heap, ...getHistory(heap.origin.before)];

const getChangedIndices = (heap: NamedHeap) =>
  heap.origin.kind === "growth" ? heap.origin.changed : getWrittenIndex(heap.origin);

const getChanges = (heaps: readonly NamedHeap[], context: StepContext) => {
  const histories = heaps.flatMap(getHistory);
  const base = histories[histories.length - 1];
  const count = Math.min(
    ...histories.filter((named) => named.size.terms.length === 0).map((named) => named.size.offset),
  );
  const isPast = (linear: Linear) =>
    isAtLeastZero(context.terms.symbols, { ...linear, offset: linear.offset - count });
  const written = histories.flatMap(getChangedIndices);
  if (
    heaps.some((named) => named.size.terms.length > 0) ||
    !histories.every((named) => isPast(named.size)) ||
    !written.every(
      (index) => index.terms.length === 0 || isPast({ ...index, offset: index.offset - 1 }),
    )
  ) {
    return undefined;
  }
  const size = Math.max(...heaps.map((named) => named.size.offset));
  const changed = [
    ...new Set(written.filter((index) => index.terms.length === 0).map((index) => index.offset)),
  ]
    .filter((index) => index <= count)
    .sort((left, right) => left - right);
  const before = { ...base, size: { terms: [], offset: count } };
  const places = changed.map((offset) => ({ terms: [], offset }));
  return {
    base: base.term,
    count,
    entries: [
      ...changed,
      ...Array.from({ length: size - count }, (_value, index) => count + index + 1),
    ],
    frame: heaps.flatMap((named) => emitFrame(named, before, places, context)),
  };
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
  if (isGrown(heap, context.terms)) {
    const labels = emitSameWrites(left, right, heap, context);
    context.aliases.set(statement, labels[0]);
    return labels;
  }
  const size = left.size.offset;
  const changes = getChanges([left, right], context);
  if (changes === undefined) {
    throw new TlaTypeScriptError("tla-ts can't prove that two heaps of unknown sizes are the same");
  }
  const level = `<${context.level + 1}>`;
  const isSame = (entry: string) =>
    `HeapGet(${left.term}, ${entry}) = HeapGet(${right.term}, ${entry})`;
  const labels = changes.entries.map((_index, position) => `${level}${position + 1}`);
  const proof = changes.entries.flatMap((index, position) => {
    const result = getTerm(readEntry(heap, index), context.terms);
    const entries = [left, right].map((named) =>
      emitEntry(named, { terms: [], offset: index }, result, context),
    );
    return [`  ${labels[position]}. ${isSame(String(index))}`, `    ${getBy(entries, [])}`];
  });
  const shapes = [left, right].flatMap((named) => getShapeFacts(named, context));
  const last = `${level}${labels.length + 1}`;
  const label = pushApart(context, statement, "", [
    ...proof,
    `  ${last}. \\A jsEntry \\in 1..${size} : ${isSame("jsEntry")}`,
    `    ${getBy([...changes.frame, ...labels], [])}`,
    `  ${level} QED ${getBy(["JsHeapSame", ...shapes, last], [])}`,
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

export const getCopyFact = (state: NamedState, context: StepContext) => {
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

const getUpdatedFields = (state: NamedState) =>
  new Set([...state.body.matchAll(UPDATED_FIELD)].map((match) => match[1]));

const isFieldUnchanged = (state: NamedState, field: string, terms: Terms) => {
  const value = applyFunction(state.value, field);
  const before = applyFunction(getStateValue(state.previous, terms), field);
  return (
    value === before ||
    (HEAP_FIELDS.includes(field)
      ? getTerm(value, terms) === getTerm(before, terms)
      : isSameValue(terms.symbols, value, before))
  );
};

const getKeepingStates = (
  state: NamedState,
  field: string,
  context: StepContext,
): (NamedState & { previous: NamedState })[] => {
  const previous = state.previous;
  return previous === undefined ||
    context.fieldFacts.get(state.term, field) !== undefined ||
    getUpdatedFields(state).has(field) ||
    !isFieldUnchanged(state, field, context.terms)
    ? []
    : [{ ...state, previous }, ...getKeepingStates(previous, field, context)];
};

const emitStateFrame = (state: NamedState & { previous: NamedState }, context: StepContext) => {
  const fields = [...getUpdatedFields(state)].map((field) => formatValue(field)).join(", ");
  return pushStep(
    context,
    `\\A jsField \\in DOMAIN ${context.terms.baseTerm} \\ {${fields}} : ${state.term}[jsField] = ${state.previous.term}[jsField]`,
    getBy(getDomainFacts(state.previous, context), [state.operator]),
  );
};

export const getFieldFacts = (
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
  const known = context.fieldFacts.get(state.term, field);
  if (known !== undefined) return known;
  const value = applyFunction(state.value, field);
  const isUnchanged = isFieldUnchanged(state, field, terms);
  const baseFrame =
    isUnchanged && !getUpdatedFields(state).has(field) ? getBaseFrame(state, context) : undefined;
  const isFramed = baseFrame?.differing.has(field) === false;
  const keeping = isUnchanged && !isFramed ? getKeepingStates(state, field, context) : [];
  const start = isFramed ? undefined : (keeping.at(-1) ?? state).previous;
  const previous = isUnchanged ? getFieldFacts(start, field, context) : [];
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
  const fieldFact = getFactName(`"${field}" \\in DOMAIN ${terms.baseTerm}`, context);
  if (isFramed && facts.length === 0) {
    const cited = [...baseFrame.labels, fieldFact, ...previous];
    context.fieldFacts.set(state.term, field, cited);
    return cited;
  }
  const frames = isFramed
    ? baseFrame.labels
    : keeping.length > 1
      ? keeping.toReversed().map((inner) => emitStateFrame(inner, context))
      : getDomainFacts(state.previous, context);
  const statement = `${state.term}.${field} = ${term}`;
  const label = pushStep(
    context,
    statement,
    getBy(
      [...frames, fieldFact, ...previous, ...facts],
      isFramed || keeping.length > 1
        ? []
        : [state.operator, ...(isUnchanged ? [] : getFunctionNames(statement))],
    ),
  );
  context.fieldFacts.set(state.term, field, [label]);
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

const getGrowthOperator = (growth: HeapGrowth) => growth.grown.replace(/\(.*$/, "");

export const getShapeFacts = (heap: NamedHeap, context: StepContext): string[] => {
  const statement = `JsHeap(${heap.term}) /\\ ${heap.term}.size = ${getLinearText(heap.size)}`;
  const origin = heap.origin;
  if (origin.kind === "base") return [getFactName(statement, context)];
  const known = context.heapFacts.get(heap.term);
  if (known !== undefined) return known;
  const label = pushStep(
    context,
    statement,
    origin.kind === "growth"
      ? getBy([], [getGrowthOperator(origin)])
      : getBy(
          [...getShapeFacts(origin.before, context), ...getHeapLemmas(origin.body)],
          [origin.operator],
        ),
  );
  context.heapFacts.set(heap.term, [label]);
  return [label];
};

const isSameIndex = (left: Linear, right: Linear) => getLinearText(left) === getLinearText(right);

const isWrittenAt = (origin: HeapWrite | HeapGrowth, index: Linear) => {
  if (origin.kind === "growth") {
    const size = origin.before.size;
    const isKept = index.terms.length === 0 && index.offset <= size.offset;
    return (
      (origin.records !== undefined && !isKept) ||
      origin.changed.some((other) => isSameIndex(other, index))
    );
  }
  const change = origin.change;
  if (change.kind === "truncate") return false;
  const size = origin.before.size;
  return isSameIndex(
    change.kind === "set" ? change.index : { ...size, offset: size.offset + 1 },
    index,
  );
};

const getWrittenEntry = (origin: HeapWrite | HeapGrowth, index: Linear) => {
  if (origin.kind === "growth") {
    const place = origin.changed.findIndex((other) => isSameIndex(other, index));
    return place < 0 ? "" : origin.facts[place + 2].replace(/^.*?\) = /, "");
  }
  return origin.change.kind === "truncate" ? "" : origin.change.entry;
};

const ENTRY_LIMIT = 400;

const getKeepers = (
  heap: NamedHeap,
  index: Linear,
  result: string,
  context: StepContext,
): NamedHeap[] => {
  const origin = heap.origin;
  if (origin.kind !== "write" || origin.change.kind === "truncate") return [];
  const places = [heap.size, origin.before.size, ...getWrittenIndex(origin)];
  if (places.some((place) => place.terms.length > 0) || isWrittenAt(origin, index)) return [];
  const statement = `HeapGet(${heap.term}, ${getLinearText(index)}) = ${result}`;
  return context.heapEntries.has(statement)
    ? []
    : [heap, ...getKeepers(origin.before, index, result, context)];
};

export const emitEntry = (
  heap: NamedHeap,
  index: Linear,
  result: string,
  context: StepContext,
): string => {
  const position = getLinearText(index);
  const statement = `HeapGet(${heap.term}, ${position}) = ${result}`;
  const origin = heap.origin;
  if (origin.kind === "base") return getFactName(statement, context);
  const known = context.heapEntries.get(statement);
  if (known !== undefined) return known;
  const fixed = emitFixedEntry(heap, index, result, context);
  if (fixed !== undefined) {
    context.heapEntries.set(statement, fixed);
    return fixed;
  }
  const isWritten = isWrittenAt(origin, index);
  const entry = getWrittenEntry(origin, index);
  const records = isWritten && origin.kind === "growth" ? origin.records : undefined;
  const compared =
    isWritten && entry !== result ? `${entry} ${records?.entry ?? ""} ${result}` : "";
  const isArray = compared.includes("JsArrayProps(");
  const keepers = getKeepers(heap, index, result, context);
  const start = keepers.at(-1)?.origin ?? origin;
  const before = start.kind === "base" ? origin.before : start.before;
  const kept = isWritten ? undefined : emitEntry(before, index, result, context);
  const functions = [
    ...(isArray || records !== undefined
      ? getReachedFunctions(compared, context.terms)
      : getFunctionNames(compared)),
  ];
  if (records !== undefined && origin.kind === "growth") {
    const place = addLinear(index, origin.before.size, -1);
    const inner = `<${context.level + 1}>`;
    const element = `${records.source}[${getLinearText(place)}]`;
    const label = pushStep(context, statement, "", [
      `  ${inner}1. ${getLinearText(place)} \\in 1..Len(${records.source})`,
      "    BY JsSMT",
      `  ${inner}2. HeapGet(${heap.term}, ${getLinearText(origin.before.size)} + (${getLinearText(place)})) = ${records.operator}(${element})`,
      `    BY JsSMT, ${inner}1 DEF ${getGrowthOperator(origin)}`,
      `  ${inner}3. ${records.operator}(${element}) = ${result}`,
      `    ${getBy([], [records.operator, ...functions])}`,
      `  ${inner} QED BY JsSMT, ${inner}2, ${inner}3`,
    ]);
    context.heapEntries.set(statement, label);
    return label;
  }
  const isTruncated = origin.kind === "write" && origin.change.kind === "truncate";
  const written = origin.kind === "growth" ? origin.changed : getWrittenIndex(heap.origin);
  const frame =
    kept === undefined || isTruncated
      ? []
      : keepers.length > 0
        ? keepers.toReversed().flatMap((keeper) => emitStepFrame(keeper, context))
        : emitFrame(heap, origin.before, written, context);
  const isFixed =
    origin.kind === "write" &&
    [origin.before.size, ...written].every((place) => place.terms.length === 0) &&
    !isMoved(compared) &&
    !PLACE.test(compared);
  const cited =
    frame.length > 0 || origin.kind === "growth"
      ? frame
      : [
          ...getShapeFacts(origin.before, context),
          ...getHeapLemmas(origin.body),
          ...(isArray ? ["JsLengthDescriptor", ...getArrayLemmas(functions, context)] : []),
        ];
  const operator = origin.kind === "growth" ? getGrowthOperator(origin) : origin.operator;
  const justification = getBy(
    [...cited, ...(isFixed ? [] : context.used)],
    [...(frame.length > 0 ? [] : [operator, ...functions]), ...(isFixed ? [] : context.unfolded)],
  );
  const level = `<${context.level + 1}>`;
  const label = pushApart(
    context,
    statement,
    justification,
    kept === undefined
      ? origin.kind === "write" && entry === result && result.length > ENTRY_LIMIT
        ? [
            `  ${level} DEFINE jsEntry == ${result}`,
            `  ${level}1. ${heap.term} = ${origin.body.replace(entry, () => "jsEntry")}`,
            `    ${getBy([], [origin.operator])}`,
            `  ${level} HIDE DEF jsEntry`,
            `  ${level}2. HeapGet(${heap.term}, ${position}) = jsEntry`,
            `    ${getBy([`${level}1`, ...cited, ...(isFixed ? [] : context.used)], isFixed ? [] : context.unfolded)}`,
            `  ${level} QED ${getBy([`${level}2`], ["jsEntry"])}`,
          ]
        : []
      : [
          `  ${level}1. HeapGet(${heap.term}, ${position}) = HeapGet(${before.term}, ${position})`,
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
  const named = context.terms.heaps.get(call.args[0]);
  const index = findLinear(context.terms.symbols, call.args[1]);
  if (named === undefined || index === undefined) return undefined;
  const label = emitEntry(named, index, result, context);
  context.statements.set(label, `${head} = ${result}`);
  context.calls.set(label, { head, result });
  return [label];
};

const getBaseEntries = (heap: NamedHeap, count: number, context: StepContext): string[] => {
  const origin = heap.origin;
  if (origin.kind === "base" || count === 0) return [];
  const known = context.baseEntries.get(heap.term, count);
  if (known !== undefined) return known;
  const before = getBaseEntries(origin.before, count, context);
  const label = pushStep(
    context,
    `\\A jsEntry \\in 1..${count} : HeapGet(${heap.term}, jsEntry) = HeapGet(${context.terms.baseTerm}.${heap.field}, jsEntry)`,
    origin.kind === "growth"
      ? getBy(before, [getGrowthOperator(origin)])
      : getBy(
          [...before, ...getShapeFacts(origin.before, context), ...getHeapLemmas(origin.body)],
          [origin.operator],
        ),
  );
  context.baseEntries.set(heap.term, count, [label]);
  return [label];
};

const getKeptCount = (heap: NamedHeap): number => {
  const origin = heap.origin;
  if (origin.kind === "base") return heap.size.offset;
  const before = getKeptCount(origin.before);
  const getKept = (index: Linear) => (index.terms.length === 0 ? index.offset - 1 : before);
  if (origin.kind === "growth") return Math.min(before, ...origin.changed.map(getKept));
  const change = origin.change;
  if (change.kind === "append") return Math.min(before, getKept(origin.before.size) + 1);
  return Math.min(before, change.kind === "set" ? getKept(change.index) : getKept(change.size) + 1);
};

const getRealmFrame = (heap: Value, count: number, context: StepContext) => {
  const named = context.terms.heaps.get(heap);
  return named === undefined || getKeptCount(named) < count
    ? undefined
    : getBaseEntries(named, count, context);
};

const emitRealmSame = (call: TracedCall, heap: Value, count: number, context: StepContext) => {
  const terms = context.terms;
  const [state, initial] = call.args.map((value) => getTerm(value, terms));
  const frame = getRealmFrame(heap, count, context);
  if (
    frame === undefined ||
    ![call.args[1], call.result].every((value) => isClosedTerm(value, terms))
  ) {
    return undefined;
  }
  const head = `${call.operator}(${state}, ${initial})`;
  const result = getTerm(call.result, terms);
  const fields = call.args.flatMap((value) =>
    typeof value === "object" ? getFieldFacts(terms.byValue.get(value), "objs", context) : [],
  );
  const label = pushStep(
    context,
    `${head} = ${result}`,
    getBy(
      [
        "JsRealmSame",
        getFactName(`${call.operator}(${terms.baseTerm}, ${initial}) = ${result}`, context),
        ...fields,
        ...frame,
        ...getHeapFacts(applyFunction(call.args[1], "objs"), context),
      ],
      [],
    ),
  );
  context.calls.set(label, { head, result });
  return [label];
};

const emitRealmKept = (call: TracedCall, context: StepContext) => {
  const terms = context.terms;
  const args = call.args.map((value) => getTerm(value, terms));
  const [heap, initialHeap] = call.args.map((value) => applyFunction(value, "objs"));
  const count = getHeapSize(initialHeap);
  if (getSequenceElements(call.result)?.length !== 0) {
    return emitRealmSame(call, heap, count, context);
  }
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

/** Steps that no object of named is a rejected promise that nothing handles. */
export const emitFree = (named: NamedHeap, context: StepContext): string => {
  const statement = getFreeText(named.term, getLinearText(named.size));
  const known = context.heapEntries.get(statement);
  if (known !== undefined) return known;
  const origin = named.origin;
  if (origin.kind === "base") return getFactName(statement, context);
  const label =
    origin.kind === "growth"
      ? emitFreeGrowth(statement, origin, context)
      : emitFreeWrites(statement, named, context);
  context.heapEntries.set(statement, label);
  return label;
};

const emitFreeGrowth = (statement: string, origin: HeapGrowth, context: StepContext) => {
  const records = origin.records;
  if (records === undefined)
    return pushStep(context, statement, getBy([], [getGrowthOperator(origin)]));
  const level = `<${context.level + 1}>`;
  const inner = `<${context.level + 2}>`;
  const [range, fact] = statement.replace("\\A ", "").split(" : ");
  const size = getLinearText(origin.before.size);
  const free = emitFree(origin.before, context);
  return pushRanged(context, statement, "", [
    `  ${level} SUFFICES ASSUME NEW ${range} PROVE ${fact}`,
    "    OBVIOUS",
    `  ${level}1. CASE jsEntry <= ${size}`,
    `    ${getBy([free, `${level}1`], [getGrowthOperator(origin)])}`,
    `  ${level}2. CASE jsEntry > ${size}`,
    `    ${inner}1. jsEntry - ${size} \\in 1..Len(${records.source}) /\\ ${size} + (jsEntry - ${size}) = jsEntry`,
    `      ${getBy([`${level}2`], [])}`,
    `    ${inner} QED ${getBy([`${inner}1`], [getGrowthOperator(origin), "JsRejected", records.operator])}`,
    `  ${level} QED ${getBy([`${level}1`, `${level}2`], [])}`,
  ]);
};

const emitFreeWrites = (statement: string, named: NamedHeap, context: StepContext) => {
  const writes = getWrites(named);
  const start = writes[writes.length - 1];
  const changes = getChanges([named], context);
  const last = new Map(
    writes.toReversed().flatMap((write) => {
      const origin = write.origin;
      return origin.kind === "write"
        ? getWrittenIndex(origin).map((index) => [getLinearText(index), { index, origin }] as const)
        : [];
    }),
  );
  const written = [...last.values()].map((entry) => entry.index);
  const places =
    changes === undefined
      ? written
      : changes.entries.map((offset): Linear => ({ terms: [], offset }));
  const entries = places.flatMap((index) => {
    const text = getLinearText(index);
    const origin = last.get(text)?.origin;
    if (origin === undefined) return [];
    const entry = getWrittenEntry(origin, index);
    return pushStep(
      context,
      `~JsRejected(HeapGet(${named.term}, ${text}))`,
      getBy([emitEntry(named, index, entry, context)], ["JsRejected"]),
    );
  });
  const kept =
    changes === undefined
      ? [emitFree(start, context), ...emitFrame(named, start, written, context)]
      : [getFactName(getFreeText(changes.base, String(changes.count)), context), ...changes.frame];
  return pushStep(context, statement, getBy([...kept, ...entries], []));
};

const emitUnrejected = (call: TracedCall, context: StepContext) => {
  const terms = context.terms;
  const state = call.args[0];
  if (applyFunction(applyFunction(call.result, "c"), "type") !== "normal") return undefined;
  const heap = applyFunction(state, "objs");
  const named = terms.heaps.get(heap);
  if (named === undefined) return undefined;
  const free = emitFree(named, context);
  const head = `${call.operator}(${getTerm(state, terms)})`;
  const result = getTerm(call.result, terms);
  const held =
    typeof state === "object" ? getFieldFacts(terms.byValue.get(state), "objs", context) : [];
  const label = pushStep(
    context,
    `${head} = ${result}`,
    getBy(
      [
        "JsUnrejected",
        free,
        ...held,
        ...getHeapFacts(heap, context),
        ...getConstantFacts(call.operator, call.args, { isRefuted: false }, context),
      ],
      [],
    ),
  );
  context.calls.set(label, { head, result });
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

const emitUpdateOfKeys = (
  statement: string,
  cites: readonly string[],
  operators: readonly string[],
  functions: readonly string[],
  context: StepContext,
) => {
  const facts = getFunctionFacts(statement, context.terms).filter((fact) => KEY.test(fact));
  const keys = [...new Set([statement, ...facts].flatMap((text) => text.match(KEYS) ?? []))];
  const names = keys.map((_key, index) => `jsKey${index + 1}`);
  const nameKeys = (text: string) => text.replace(KEYS, (key) => names[keys.indexOf(key)]);
  const level = `<${context.level + 1}>`;
  const goal = `${level}${facts.length + 2}`;
  const labels = Array.from(
    { length: facts.length + 1 },
    (_value, index) => `${level}${index + 1}`,
  );
  const defined = new Set(facts.map((fact) => getFunctionNames(fact)[0]));
  return pushStep(context, statement, "", [
    ...names.map((name, index) => `  ${level} DEFINE ${name} == ${keys[index]}`),
    `  ${labels[0]}. ${names.length === 1 ? "TRUE" : names.flatMap((name, index) => names.slice(index + 1).map((other) => `${name} # ${other}`)).join(" /\\ ")}`,
    `    ${getBy([], [])}`,
    ...facts.flatMap((fact, index) => [
      `  ${labels[index + 1]}. ${nameKeys(fact)}`,
      `    ${getBy([], getFunctionNames(fact).slice(0, 1))}`,
    ]),
    `  ${goal}. ${nameKeys(statement)}`,
    `    <${context.level + 2}> HIDE DEF ${names.join(", ")}`,
    `    <${context.level + 2}> QED ${getBy(
      [...cites, ...labels],
      [...operators, ...functions.filter((name) => !defined.has(name))],
    )}`,
    `  ${level} QED BY ${goal}`,
  ]);
};

const getTakenCites = (
  calls: readonly TracedCall[],
  cites: readonly string[],
  context: StepContext,
) => {
  const heads = new Set(calls.map((call) => getHead(call, context.terms)));
  return cites.filter((cite) => {
    const call = context.calls.get(cite);
    return call === undefined || heads.has(call.head);
  });
};

const emitQuantifier = (
  computed: Computed,
  quantified: NonNullable<Computed["quantified"]>,
  statement: string,
  cites: readonly string[],
  context: StepContext,
) => {
  const level = `<${context.level + 1}>`;
  const elements = quantified.elements.map((element) => getTerm(element, context.terms));
  const labels = quantified.bodies.map((_body, index) => `${level}${index + 2}`);
  return pushStep(context, statement, "", [
    `  ${level}1. \\A jsKey \\in ${quantified.set} : ${elements.map((element) => `jsKey = ${element}`).join(" \\/ ")}`,
    `    ${getBy([], [])}`,
    ...quantified.bodies.flatMap((body, index) => [
      `  ${labels[index]}. ${computed.value === true ? body : `~(${body})`}`,
      `    ${getBy(getTakenCites(computed.taken[index], cites, context), [])}`,
    ]),
    `  ${level} QED ${getBy([`${level}1`, ...labels], [])}`,
  ]);
};

const emitComputed = (computed: Computed, cited: readonly string[], context: StepContext) => {
  const push = computed.isPlain ? pushApart : pushStep;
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
    return push(
      context,
      statement,
      getBy([getCopyFact(kept, context), ...getStateFacts(kept, fields, context)], []),
    );
  }
  if (computed.quantified !== undefined) {
    return emitQuantifier(computed, computed.quantified, statement, cites, context);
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
    return push(context, statement, getBy(["JsEmptyFunction"], operators));
  }
  const lemma = findTupleLemma(computed.operator, computed.operands);
  if (lemma !== undefined) {
    context.tuples.set(lemma.name, lemma.proof);
    return push(context, statement, getBy([lemma.name], getFunctionNames(statement)));
  }
  if (built?.domain.length === 0 && computed.text.startsWith("SubSeq(")) {
    const name = computed.text.endsWith(", 2, 1)") ? "JsEmptyTail" : "JsEmptySubSeq";
    return push(context, statement, getBy([name], []));
  }
  if (computed.text.startsWith("SubSeq(")) {
    return push(context, statement, getBy(["JsSubSeq"], ["JsSeq"]));
  }
  if (computed.text.startsWith("Append(") && built === undefined) {
    return push(context, statement, getBy(["JsAppendJoined"], []));
  }
  if (computed.named !== undefined) {
    const [before, after] = [computed.named.before, computed.named.after];
    const update = computed.text.slice(computed.text.indexOf(NAMED_UPDATE) + NAMED_UPDATE.length);
    const level = `<${context.level + 1}>`;
    const [beforeTerm, afterTerm] = [getTerm(before, terms), getTerm(after, terms)];
    return push(context, statement, "", [
      `  ${level}1. [${beforeTerm} EXCEPT !${update} = ${afterTerm}`,
      `    ${getBy(cites, getFunctionNames(`${beforeTerm} ${afterTerm}`))}`,
      `  ${level} QED ${getBy([`${level}1`, "JsArrayNamed"], [])}`,
    ]);
  }
  if (computed.operator === "\\in") {
    const level = `<${context.level + 1}>`;
    const domain = computed.text.slice(computed.text.lastIndexOf("DOMAIN "), -1);
    return push(context, statement, "", [
      `  ${level}1. ${domain} = ${getTerm(computed.operands[1], terms)}`,
      `    ${getBy([], getFunctionNames(domain))}`,
      `  ${level} QED ${getBy([`${level}1`], [])}`,
    ]);
  }
  const functions = getReachedFunctions(part === undefined ? statement : value, terms);
  if (computed.isRead) {
    const lemmas = computed.text.startsWith("JsArrayProps(") ? ["JsArrayNamed"] : [];
    return push(context, statement, getBy(lemmas, getFunctionNames(computed.text)));
  }
  const elements = built === undefined ? undefined : getSequenceElements(built);
  if (part?.body.kind === "FunctionConstruction" && elements !== undefined && elements.length > 1) {
    const label = `<${context.level + 1}>`;
    const last = elements.length + 2;
    const builtLemma = getBuiltLemma(elements.length);
    context.tuples.set(builtLemma.name, builtLemma.proof);
    const names = elements.map((_element, index) => `jsElement${index + 1}`);
    return push(context, statement, "", [
      ...elements.map(
        (element, index) => `  ${label} DEFINE ${names[index]} == ${getTerm(element, terms)}`,
      ),
      `  ${label}1. DOMAIN ${computed.text} = 1..${elements.length}`,
      `    ${getBy([], operators)}`,
      ...elements.flatMap((_element, index) => {
        const taken = getTakenCites(computed.taken[index], cites, context);
        return [
          `  ${label}${index + 2}. ${computed.text}[${index + 1}] = ${names[index]}`,
          `    ${getBy(taken, [...operators, ...getFunctionNames(computed.text)])}`,
        ];
      }),
      `  ${label}${last}. ${computed.text} = [jsKey \\in DOMAIN ${computed.text} |-> ${computed.text}[jsKey]]`,
      `    ${getBy([], operators)}`,
      `  ${label}${last + 1}. ${value} = <<${names.join(", ")}>>`,
      `    ${getBy([], value.startsWith("JsV") ? getFunctionNames(value) : [])}`,
      `  ${label} HIDE DEF ${names.join(", ")}`,
      `  ${label} QED ${getBy(
        [
          builtLemma.name,
          ...Array.from({ length: last + 1 }, (_value, index) => `${label}${index + 1}`),
        ],
        [],
      )}`,
    ]);
  }
  if ((computed.text.match(UPDATED_KEY) ?? []).length > 1) {
    return emitUpdateOfKeys(statement, cites, operators, functions, context);
  }
  if (built === undefined || isRecordFunction(built) || elements !== undefined) {
    return push(context, statement, getBy(cites, [...operators, ...functions]));
  }
  const label = `<${context.level + 1}>`;
  const domain = getTerm(createSet(built.domain), terms);
  return push(context, statement, "", [
    `  ${label}1. DOMAIN (${computed.text}) = ${domain}`,
    `    ${getBy(cites, [...operators, ...functions])}`,
    `  ${label}2. \\A jsKey \\in ${domain} : (${computed.text})[jsKey] = ${value}[jsKey]`,
    `    ${getBy(cites, [...operators, ...functions, ...getFunctionNames(computed.text)])}`,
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
  if (/^(?:JsV|JsArrayProps\()/.test(term)) found.set(term, value);
  for (const inner of value.range) collectNamedFunctions(inner, found, terms);
};

const getBaseAliases = (values: readonly Value[], context: StepContext) => {
  const terms = context.terms;
  return terms.base.domain.flatMap((key, index) => {
    const held = terms.base.range[index];
    if (isHeap(held)) return [];
    const path = `${terms.baseTerm}.${String(key)}`;
    const same = values.filter(
      (value) => value !== held && isFunction(value) && isSameValue(terms.symbols, value, held),
    );
    return same.length === 0 || getTerm(held, terms) !== path
      ? []
      : same.map((value) => getFactName(`${path} = ${getTerm(value, terms)}`, context));
  });
};

const emitAliases = (results: readonly Value[], values: readonly Value[], context: StepContext) => {
  const terms = context.terms;
  const known = new Map<string, Value>();
  for (const value of values) collectNamedFunctions(value, known, terms);
  const written = new Map<string, Value>();
  for (const result of results) collectNamedFunctions(result, written, terms);
  terms.facts.clear();
  const aliases = [...written].flatMap((entry) =>
    known.has(entry[0])
      ? []
      : [...known].flatMap((other) => {
          if (!isSameValue(terms.symbols, entry[1], other[1])) return [];
          const statement = `${other[0]} = ${entry[0]}`;
          const functions = getReachedFunctions(statement, terms);
          const lemmas = statement.includes("JsArrayProps(")
            ? getArrayLemmas(functions, context)
            : [];
          const label =
            context.aliases.get(statement) ??
            pushStep(context, statement, getBy(lemmas, functions));
          context.aliases.set(statement, label);
          return [label];
        }),
  );
  return [...aliases, ...getBaseAliases(values, context)];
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
  const named = context.terms.states.filter((state) => isMentioned(state.term, text));
  const current = new Set(context.terms.states.slice(context.terms.scope));
  return named.filter((state) => {
    const instances = named.filter((other) => other.term === state.term);
    return (
      state ===
      (instances.find((other) => context.reached.has(other.value)) ??
        instances.find((other) => current.has(other)) ??
        instances[0])
    );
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
    if (written?.origin.kind !== "write" || named === undefined) continue;
    operators.push(written.origin.operator);
    if (written.term !== named.term) {
      labels.push(...emitSameHeap(written, named, call.result, context));
    }
  }
  return { operators, labels };
};

export const emitUpdates = (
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
      !context.reads.some((read) => state.body.includes(read[0]))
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
          isSameValue(
            context.terms.symbols,
            applyFunction(state.value, field),
            applyFunction(previous.value, field),
          ),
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
      const updated = fields.filter(
        (field) =>
          getTerm(applyFunction(state.value, field), context.terms) !==
          getTerm(applyFunction(other.value, field), context.terms),
      );
      const write = (writeField: (field: string) => string) =>
        `${state.term} = ${updated.length === 0 ? other.term : `[${other.term} EXCEPT ${updated.map((field) => `!.${field} = ${writeField(field)}`).join(", ")}]`}`;
      const reason = getBy(
        [
          getCopyFact(state, context),
          getCopyFact(other, context),
          ...getDomainFacts(state, context),
          ...getDomainFacts(other, context),
          ...frame.labels,
          ...otherFrame.labels,
          ...fields.flatMap((field) => {
            const facts = [
              ...getFieldFacts(state, field, context),
              ...getFieldFacts(other, field, context),
            ];
            if (updated.includes(field)) return [];
            return HEAP_FIELDS.includes(field)
              ? facts
              : [
                  pushStep(
                    context,
                    `${state.term}.${field} = ${other.term}.${field}`,
                    getBy(facts, []),
                  ),
                ];
          }),
          ...HEAP_FIELDS.flatMap((field) =>
            getRenamedFacts(applyFunction(state.value, field), context),
          ),
        ],
        [],
      );
      const statement = write((field) => getTerm(applyFunction(state.value, field), context.terms));
      if (updated.length === 0) return pushStep(context, statement, reason);
      const facts = updated.flatMap((field) => getFieldFacts(state, field, context));
      const level = `<${context.level + 1}>`;
      return pushStep(context, statement, "", [
        `  ${level}1. ${write((field) => `${state.term}.${field}`)}`,
        `    ${reason}`,
        `  ${level} QED ${getBy([`${level}1`, ...facts], [])}`,
      ]);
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
  return pushApart(context, statement, "", [
    ...[...application.hidden].map(
      (entry) => `  ${level} DEFINE ${entry[0]} == ${writeTerm(entry[1])}`,
    ),
    ...application.given.flatMap((premise, index) => [
      `  ${givenLabels[index]}. ${premise.write(writeTerm)}`,
      `    ${getBy(
        [
          ...givenLabels.slice(0, index),
          ...context.used,
          ...held,
          ...premise.lemmas,
          ...premise.facts.map((fact) => getFactName(fact, context)),
        ],
        [...context.unfolded, ...premise.definitions, ...getNames(premise.unfolded)],
      )}`,
    ]),
    `  ${level} HIDE DEF ${hidden.join(", ")}`,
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
      [...hidden, ...context.unfolded, ...lemma.definitions, ...getNames(application.unfolded)],
    )}`,
  ]);
};

const emitPremise = (premise: StatePremise, value: Value, context: StepContext) => {
  const terms = context.terms;
  const held = premise.held;
  const term = getTerm(value, terms);
  const state = isFunction(value) ? terms.byValue.get(value) : undefined;
  return pushStep(
    context,
    `${premise.operator}(${term})`,
    getBy(
      [
        ...(state === undefined ? [] : [getCopyFact(state, context)]),
        ...getDomainFacts(state, context),
        ...premise.fields.flatMap((field) => [
          ...getFieldFacts(state, field, context),
          getFactName(`"${field}" \\in DOMAIN ${terms.baseTerm}`, context),
        ]),
        ...HEAP_FIELDS.flatMap((field) => getHeapFacts(applyFunction(value, field), context)),
        getFactName(
          `${getTerm(applyFunction(value, held.field), terms)}.${held.key} = ${getTerm(held.value, terms)}`,
          context,
        ),
      ],
      [premise.operator],
    ),
  );
};

const emitCall = (call: TracedCall, context: StepContext): string[] => {
  if (call.callback !== undefined) return [];
  const terms = context.terms;
  const isClosed = [...call.args, call.result].every((value) => isClosedTerm(value, terms));
  if (isClosed && !HEAP_OPERATORS.has(call.operator)) {
    stateProgress(call.progress, context);
    return emitClosedCall(call, context);
  }
  if (call.operator === "ChangedRealmObjects") {
    stateProgress(call.progress, context);
    const labels = emitRealmKept(call, context);
    if (labels !== undefined) return labels;
  }
  if (call.operator === "UnhandledRejection") {
    stateProgress(call.progress, context);
    const labels = emitUnrejected(call, context);
    if (labels !== undefined) return labels;
  }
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
  stateProgress(call.progress, context);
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
  const isIn = (state: NamedState, text: string) => isMentioned(state.term, text);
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
    ...(isMentioned(baseTerm, `${statement} ${childHeads} ${childResults}`) || isBaseRead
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
  const isRefuted =
    call.result === false &&
    ![...context.modelValues].some((name) => args.some((argument) => isMentioned(name, argument)));
  const hasIntRange = [call.operator, ...inlined, ...calls.map((child) => child.operator)].includes(
    "NumFromInt",
  );
  const facts = [
    ...termFacts.map((fact) => getFactName(fact, context)),
    ...getConstantFacts(call.operator, call.args, { isRefuted }, context),
    ...inlined.flatMap((name) => getConstantFacts(name, [], { isRefuted: false }, context)),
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
  const given = mentioned.filter(
    (state) =>
      ![...introduced, ...restored].some((other) => other.term === state.term) &&
      (isIn(state, args.join(" ")) || isIn(state, childResults)),
  );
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
      [
        ...introduced.filter(
          (state) =>
            isIn(state, result) ||
            (state.previous !== undefined && !introduced.includes(state.previous)),
        ),
        ...restored,
      ],
      given,
      context,
    ),
  ];
  const unfolding = context.unfoldings.get(call.operator);
  const applied = (operator: string) =>
    args.length === 0 ? operator : `${operator}(${args.join(", ")})`;
  const lemma = call.lemma;
  if (lemma !== undefined) {
    const premises =
      lemma.premise === undefined
        ? []
        : [
            emitPremise(lemma.premise, call.args[0], context),
            ...HEAP_FIELDS.flatMap((field) =>
              getHeapFacts(applyFunction(call.args[0], field), context),
            ),
            ...mentioned.flatMap((state) => getFieldFacts(state, "objs", context)),
          ];
    const lemmaCites = [
      ...lemma.names,
      ...premises,
      ...facts,
      ...lemma.facts.map((fact) => getFactName(fact, context)),
    ];
    const lemmaDefinitions = [
      ...lemma.definitions,
      ...(lemma.premise === undefined ? [] : introduced.map((state) => state.operator)),
    ];
    const reason = getBy(lemmaCites, lemmaDefinitions);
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
      const cites = [value, ...lemmaCites];
      useStep(context, pushStep(context, lemma.fact, getBy(cites, lemmaDefinitions)));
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
  const push = replay.isComparing || hasIntRange || inlined.length > 0 ? pushRanged : pushApart;
  const expanded = [
    ...(lifted === undefined ? inlined : []),
    ...introduced.map((state) => state.operator),
    ...heaps.operators,
    ...functions,
    ...(hasIntRange ? ["JsIntRange"] : []),
  ];
  if (lifted !== undefined) {
    const body = unfolding === undefined ? head : applied(unfolding.body);
    cited.push(push(context, `${body} = ${applied(lifted.name)}`, getBy([lifted.lemma], [])));
  }
  const arm = lifted === undefined ? getArm(call, unfolding, context) : undefined;
  const applyArm = (operator: string) =>
    `${operator}(${arm?.kept.map((index) => args[index]).join(", ")})`;
  if (unfolding === undefined) {
    const value = push(
      context,
      statement,
      getBy(cited, [lifted?.name ?? call.operator, ...expanded]),
    );
    context.calls.set(value, { head, result });
    return [value];
  }
  const conditions =
    unfolding.condition === undefined || arm?.premise !== undefined
      ? []
      : replayPremise(call, calls, unfolding.condition, context)
          .computed.map((entry) => {
            const built = entry.isConstruction
              ? replay.computed.findIndex(
                  (other) =>
                    other.part?.body.kind === "FunctionConstruction" &&
                    isSameValue(terms.symbols, other.value, entry.value),
                )
              : -1;
            const cites = getComputedCites(entry, values, computed, facts, context);
            return built === -1
              ? emitComputed(entry, cites, context)
              : pushStep(
                  context,
                  `${entry.text} = ${getTerm(entry.value, terms)}`,
                  getBy([computed[built].label], [computed[built].part ?? ""]),
                );
          })
          .filter((label) => !cited.includes(label));
  const premise =
    unfolding.premise === undefined
      ? []
      : [
          push(
            context,
            arm?.premise === undefined ? applied(unfolding.premise) : applyArm(arm.premise),
            getBy(
              [...cited, ...domains, ...conditions],
              [arm?.premise ?? unfolding.premise, ...inlined, ...expanded],
            ),
          ),
        ];
  if (unfolding.premise !== undefined && arm?.enter !== undefined) {
    premise.push(push(context, applied(unfolding.premise), getBy([...premise, arm.enter], [])));
  }
  const domain = push(
    context,
    applied(unfolding.domain),
    getBy(
      unfolding.enter === undefined ? [...cited, ...domains] : [...premise, unfolding.enter],
      [],
    ),
  );
  const unfolded = push(
    context,
    `${head} = ${applied(unfolding.body)}`,
    getBy([domain, unfolding.unfold], []),
  );
  if (arm !== undefined) {
    const statedArm = `${applied(unfolding.body)} = ${applyArm(arm.body)}`;
    cited.push(push(context, statedArm, getBy([arm.lemma], [])));
  }
  const value = push(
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
  conclude: ((context: StepContext) => string[]) | undefined = undefined,
): CallSteps => {
  startPath(options.terms.symbols, [], path.intervals, path.known);
  const steps: CallSteps = {
    lines: [],
    roots: [],
    domains: [],
    facts: options.facts,
    count: 0,
    forks: [],
  };
  const context: StepContext = {
    ...options,
    path,
    reached: findReachedStates(path.calls, options.terms.base),
    reads: [...path.reads],
    stated: { decisions: 0, assumed: 0, reads: 0 },
    statedReads: new Set(),
    steps,
    counter: 0,
    statements: new Map(),
    labels: new Map(),
    calls: new Map(),
    fieldFacts: new PairMap(),
    domainFacts: new Map(),
    copyFacts: new Map(),
    heapFacts: new Map(),
    stateFields: new Set(options.terms.base.domain.map(String)),
    baseFrames: new Map(),
    baseEntries: new PairMap(),
    frames: new Map(),
    heapEntries: new Map(),
    heapWrites: new Map(),
    aliases: new Map(),
    used: [...options.used],
    unfolded: options.unfolded,
  };
  const whole = {
    decisions: path.decisions.length,
    assumed: path.assumed.length,
    reads: context.reads.length,
  };
  if (options.guard === undefined) stateProgress(whole, context);
  for (const call of getCalls(path.calls, context)) {
    const labels = emitCall(call, context);
    const root = labels.at(-1);
    if (root !== undefined) steps.roots.push(root);
    steps.domains.push(...labels.slice(0, -1));
  }
  stateProgress(whole, context);
  for (const place of places) {
    const state = context.terms.byValue.get(place.state);
    if (state === undefined) continue;
    steps.roots.push(...getFieldFacts(state, place.field, context));
    const heap = applyFunction(place.state, place.field);
    const named = context.terms.heaps.get(heap);
    if (named === undefined || place.index === undefined) continue;
    const entry = getTerm(getEntryAt(context.terms.symbols, heap, place.index), context.terms);
    steps.roots.push(emitEntry(named, place.index, entry, context));
  }
  if (conclude !== undefined) steps.roots.push(...conclude(context));
  steps.count = context.counter;
  steps.lines.push(...useContext(context, context.level));
  return steps;
};
