import { getSequenceElements, type Value } from "../../values";
import { getVariableSet, getElementSet } from "./proof-shapes";
import { getTerm, isFunction, type Terms } from "./proof-terms";
import type { Model, PlaceValue } from "./proof-model";

interface LiteralSequence {
  term: string;
  elements: string[];
  set: string;
}

/** A state that a path of an action goes to, and what holds where it does. */
export interface Successor {
  /** What holds on each path to the state. */
  conditions: readonly (readonly string[])[];
  state: string;
  /** What the model's variables are in the state, where it is one of the model's. */
  args: readonly string[] | undefined;
  /** That each of args is in the set of its variable. */
  facts: string[];
  /** The sequences among args whose elements are all known. */
  literals: LiteralSequence[];
  /** The invariants that can be false in a state that isn't one of the model's. */
  broken: ReadonlySet<string>;
}

/** A state that a path reaches where every one of conditions holds. */
export interface ReachedState {
  conditions: readonly string[];
  state: Value;
  /** What the state holds at each of the model's places, where it is one of the model's. */
  values: readonly PlaceValue[] | undefined;
  broken: ReadonlySet<string>;
}

const getPlaceFacts = (term: string, sign: string | undefined, set: string) => {
  const elements = /^JsLists\((.*)\)$/.exec(set)?.[1];
  if (elements !== undefined) return [`${term} \\in Seq(${elements})`, `Len(${term}) < IntLimit`];
  return [
    `${term} \\in ${set}`,
    ...(sign === undefined || sign === `(${term} < 0)` ? [] : [`${sign} = (${term} < 0)`]),
  ];
};

/** What a proof writes of reached, a state of model or one that a step leaves the model's states for. */
export const getSuccessor = (reached: ReachedState, model: Model, terms: Terms): Successor => {
  const args =
    reached.values === undefined
      ? undefined
      : reached.values.map((held) => getTerm(held.value, terms));
  return {
    conditions: [reached.conditions],
    state: getTerm(reached.state, terms),
    args,
    facts: (reached.values ?? []).flatMap((held, index) =>
      getPlaceFacts(
        args?.[index] ?? "",
        held.sign === undefined ? undefined : getTerm(held.sign, terms),
        getVariableSet(model.places[index].shape),
      ),
    ),
    literals: (reached.values ?? []).flatMap((held, index) => {
      const shape = model.places[index].shape;
      const elements = isFunction(held.value) ? getSequenceElements(held.value) : undefined;
      return elements === undefined ||
        elements.length === 0 ||
        (shape.kind !== "array" && shape.kind !== "set")
        ? []
        : [
            {
              term: args?.[index] ?? "",
              elements: elements.map((element) => getTerm(element, terms)),
              set: getElementSet(shape.element),
            },
          ];
    }),
    broken: reached.broken,
  };
};

/** The states of reached, each once, with the conditions of every path to it. */
export const mergeSuccessors = (reached: readonly Successor[]) =>
  [...Map.groupBy(reached, (successor) => successor.state).values()].map((group) => ({
    ...group[0],
    conditions: group.flatMap((successor) => successor.conditions),
  }));

/** The formula that every one of the conditions of some path holds. */
export const joinPaths = (conditions: Successor["conditions"]) => {
  const paths = conditions.map((path) => `(${path.length === 0 ? "TRUE" : path.join(" /\\ ")})`);
  return paths.length === 1 ? paths[0] : `(${paths.join(" \\/ ")})`;
};
