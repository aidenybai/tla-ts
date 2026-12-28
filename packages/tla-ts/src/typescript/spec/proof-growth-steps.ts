import { applyFunction, type Value } from "../../values";
import { copyState, getGrowthFacts, getRunsTerm, type LoopGrowth } from "./proof-growth";
import { getEntryAt } from "./proof-heap-runs";
import {
  emitEntry,
  emitFrame,
  emitFree,
  emitUpdates,
  getBy,
  getCopyFact,
  getFieldFacts,
  getReachedFunctions,
  getShapeFacts,
  pushStep,
  useStep,
  UPDATED_FIELD,
  type StepContext,
} from "./proof-steps";
import { getLinearText, substituteText, type Linear } from "./proof-symbols";
import {
  addInstance,
  getTerm,
  isFunction,
  nameHeap,
  type HeapGrowth,
  type NamedHeap,
  type NamedState,
} from "./proof-terms";

/** What a loop gives after some iterations, which the proof takes to be in the loop's family there. */
export interface Arrival {
  growth: LoopGrowth;
  /** The loop's state after parameter iterations. */
  family: Value;
  /** What the loop gives, whose state has a name of its own. */
  result: Value;
  /** The number of iterations. */
  count: string;
  /** What proves that the recursion over the loop gives the result. */
  cited: readonly string[];
  definitions: readonly string[];
}

const isSameIndex = (left: Linear, right: Linear) => getLinearText(left) === getLinearText(right);

const getRestoredIndices = (heap: NamedHeap, growth: HeapGrowth): Linear[] => {
  if (heap.origin.kind !== "write") return [];
  const restored = getRestoredIndices(heap.origin.before, growth);
  const change = heap.origin.change;
  const isKnown =
    change.kind !== "set" ||
    change.index.terms.length > 0 ||
    [...growth.changed, ...restored].some((index) => isSameIndex(index, change.index));
  return isKnown ? restored : [...restored, change.index];
};

const emitGrown = (heap: Value, named: NamedHeap, growth: HeapGrowth, context: StepContext) => {
  const terms = context.terms;
  const others = getRestoredIndices(named, growth);
  const emitEntries = (owner: NamedHeap, indices: readonly Linear[]) =>
    indices.map((index) =>
      emitEntry(owner, index, getTerm(getEntryAt(terms.symbols, heap, index), terms), context),
    );
  return [
    getShapeFacts(named, context),
    [
      ...emitFrame(named, growth.before, [...growth.changed, ...others], context),
      ...emitEntries(named, others),
      ...emitEntries(growth.before, others),
    ],
    ...growth.changed.map((index) => emitEntries(named, [index])),
    ...(growth.facts.length > growth.changed.length + 2
      ? [[...getShapeFacts(named, context), emitFree(named, context)]]
      : []),
  ];
};

const emitFamilyAtStart = (instance: NamedState, state: NamedState, context: StepContext) => {
  const fields = [...instance.body.matchAll(UPDATED_FIELD)].map((match) => match[1]);
  return pushStep(
    context,
    `${instance.term} = ${state.term}`,
    getBy(
      [
        getCopyFact(state, context),
        ...fields.flatMap((field) => getFieldFacts(state, field, context)),
        ...context.aliases.values(),
      ],
      [instance.operator, ...getReachedFunctions(instance.body, context.terms)],
    ),
  );
};

/** Steps that what the loop gives after some iterations is in its family and holds what growth states, by their labels. */
export const emitArrival = (arrival: Arrival, context: StepContext): string[] => {
  const terms = context.terms;
  const growth = arrival.growth;
  const value = applyFunction(arrival.result, "s");
  const text = getTerm(arrival.result, terms);
  const state = isFunction(value) ? terms.byValue.get(value) : undefined;
  if (state === undefined) return [];
  const runs = getRunsTerm(growth, `(${arrival.count})`);
  const given = pushStep(context, `${runs} = ${text}`, getBy(arrival.cited, arrival.definitions));
  const held = pushStep(
    context,
    `${runs}.s.envsHeld = ${getTerm(applyFunction(value, "envsHeld"), terms)}`,
    getBy([given, ...getFieldFacts(state, "envsHeld", context)], []),
  );
  useStep(context, held);
  const heaps = growth.fields.map((field) => {
    const heap = applyFunction(value, field);
    const named = nameHeap(heap, terms);
    const grown = terms.heaps.get(applyFunction(arrival.family, field))?.origin;
    const label = pushStep(
      context,
      `${runs}.s.${field} = ${named.term}`,
      getBy([given, ...getFieldFacts(state, field, context)], []),
    );
    context.aliases.set(`${runs}.s.${field} = ${named.term}`, label);
    context.aliases.set(`${named.term} = ${runs}.s.${field}`, label);
    return { heap, named, grown, label };
  });
  const copy = copyState(value);
  addInstance(terms, copy, arrival.family, new Map([[growth.parameter, arrival.count]]));
  const instance = isFunction(copy) ? terms.byValue.get(copy) : undefined;
  if (instance === undefined) return [];
  const placed =
    instance.previous === state
      ? [emitFamilyAtStart(instance, state, context)]
      : emitUpdates([instance], [state], context);
  const same = heaps.map((entry) => entry.label);
  const shapes = heaps.flatMap((entry) => getShapeFacts(entry.named, context));
  const facts = getGrowthFacts(growth, `(${arrival.count})`);
  const grown = facts.pop() ?? "";
  const parts = heaps.flatMap((entry) => {
    const origin = entry.grown;
    return origin?.kind === "growth"
      ? emitGrown(entry.heap, entry.named, origin, context).map((labels, index) => {
          const fact = substituteText(origin.facts[index], growth.parameter, `(${arrival.count})`);
          const known = labels.map((label) => context.statements.get(label)).join(" ");
          const functions = fact.includes("JsArrayProps(")
            ? getReachedFunctions(`${fact} ${known}`, terms)
            : [];
          return pushStep(context, fact, getBy([entry.label, ...labels], functions));
        })
      : [];
  });
  return [
    given,
    ...placed,
    pushStep(context, facts.join(" /\\ "), getBy([...same, ...shapes], [])),
    pushStep(context, grown, getBy(parts, [`JsGrown${growth.index}`])),
  ];
};
