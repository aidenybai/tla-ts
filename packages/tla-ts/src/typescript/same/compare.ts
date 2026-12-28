import type { Exit, Gap, Machine } from "./machine";
import type { Term } from "./terms";
import { chooseValue, type GuardedValue, type Item, type Part, type Value } from "./values";

export interface Outcome {
  throws: Term;
  thrown: Value;
  returned: Value;
}

export interface StepClaim {
  path: string;
  guard: Term;
  claim: Term;
}

export interface Comparison {
  same: Term;
  steps: readonly StepClaim[];
  gaps: readonly Gap[];
}

interface Guarded {
  guard: Term;
}

interface MadePair {
  left: number;
  right: number;
  guard: Term;
}

export const getOutcome = (machine: Machine, returned: Value, exits: readonly Exit[]): Outcome => {
  const terms = machine.terms;
  return {
    throws: terms.or(...exits.map((left) => left.state.live)),
    thrown: exits.reduce<Value>(
      (rest, left) => chooseValue(terms, left.state.live, left.value, rest),
      machine.UNDEFINED,
    ),
    returned,
  };
};

export const compareOutcomes = (machine: Machine, left: Outcome, right: Outcome): Comparison => {
  const terms = machine.terms;
  const steps: StepClaim[] = [];
  const pairs = new Map<string | undefined, MadePair[]>();
  const gaps: Gap[] = [];

  const stop = (reason: string, guard: Term, path: string | undefined) => {
    gaps.push({ guard, reason, node: undefined, loopPath: path });
    return terms.TRUE;
  };

  const implies = (guard: Term, claim: Term) => terms.not(terms.and(guard, terms.not(claim)));

  const isSameList = <Entry extends Guarded>(
    lefts: readonly Entry[],
    rights: readonly Entry[],
    isSameEntry: (left: Entry, right: Entry, guard: Term) => Term,
  ): Term => {
    const claims: Term[] = [];
    const width = rights.length + 1;
    const reached = Array.from({ length: (lefts.length + 1) * width }, () => terms.FALSE);
    reached[0] = terms.TRUE;
    for (let leftIndex = 0; leftIndex <= lefts.length; leftIndex++) {
      for (let rightIndex = 0; rightIndex <= rights.length; rightIndex++) {
        const here = reached[leftIndex * width + rightIndex];
        if (here === terms.FALSE) continue;
        if (leftIndex === lefts.length || rightIndex === rights.length) {
          const rest = [...lefts.slice(leftIndex), ...rights.slice(rightIndex)];
          claims.push(...rest.map((entry) => terms.not(terms.and(here, entry.guard))));
          continue;
        }
        const leftEntry = lefts[leftIndex];
        const rightEntry = rights[rightIndex];
        const move = (leftStep: number, rightStep: number, test: Term) => {
          const position = (leftIndex + leftStep) * width + rightIndex + rightStep;
          reached[position] = terms.or(reached[position], terms.and(here, test));
        };
        const both = terms.and(here, leftEntry.guard, rightEntry.guard);
        if (both !== terms.FALSE) {
          claims.push(implies(both, isSameEntry(leftEntry, rightEntry, both)));
        }
        move(1, 1, terms.apply("equal", leftEntry.guard, rightEntry.guard));
        move(1, 0, terms.and(terms.not(leftEntry.guard), rightEntry.guard));
        move(0, 1, terms.and(leftEntry.guard, terms.not(rightEntry.guard)));
      }
    }
    return terms.and(...claims);
  };

  const isSameElements = (
    lefts: readonly GuardedValue[],
    rights: readonly GuardedValue[],
    guard: Term,
    path: string | undefined,
  ) =>
    isSameList(lefts, rights, (leftEntry, rightEntry, both) =>
      isSame(leftEntry.value, rightEntry.value, terms.and(guard, both), path),
    );

  const isSameArray = (
    lefts: readonly Part[],
    rights: readonly Part[],
    guard: Term,
    path: string | undefined,
  ): Term => {
    const split = (parts: readonly Part[]) => {
      const index = parts.findIndex((part) => part.kind !== "element");
      const before = index === -1 ? parts : parts.slice(0, index);
      return {
        elements: before.flatMap((part) => (part.kind === "element" ? [part] : [])),
        part: parts.at(before.length),
        rest: parts.slice(before.length + 1),
      };
    };
    const leftSplit = split(lefts);
    const rightSplit = split(rights);
    const isSameStart = isSameElements(leftSplit.elements, rightSplit.elements, guard, path);
    const leftPart = leftSplit.part;
    const rightPart = rightSplit.part;
    if (leftPart === undefined && rightPart === undefined) return isSameStart;
    if (
      leftPart?.kind !== "stream" ||
      rightPart?.kind !== "stream" ||
      leftPart.path !== rightPart.path
    ) {
      return stop(
        "it doesn't compare arrays that come from loops over different arrays",
        guard,
        path,
      );
    }
    steps.push({
      path: leftPart.path,
      guard,
      claim: isSameElements(leftPart.elements, rightPart.elements, guard, leftPart.path),
    });
    return terms.and(isSameStart, isSameArray(leftSplit.rest, rightSplit.rest, guard, path));
  };

  const isSameObject = (
    leftId: number,
    rightId: number,
    guard: Term,
    path: string | undefined,
  ): Term => {
    const leftObject = machine.getObject(leftId);
    const rightObject = machine.getObject(rightId);
    const leftOrigin = leftObject.origin;
    const rightOrigin = rightObject.origin;
    if (leftOrigin !== undefined || rightOrigin !== undefined) {
      if (leftOrigin?.path !== rightOrigin?.path) return terms.FALSE;
      const leftIndex = leftOrigin?.index;
      const rightIndex = rightOrigin?.index;
      if (leftIndex === undefined || rightIndex === undefined) return terms.TRUE;
      return terms.apply("equal", leftIndex, rightIndex);
    }
    const isStandIn =
      path !== undefined &&
      (leftObject.standsFor !== undefined || rightObject.standsFor !== undefined);
    if (leftObject.loopPath !== path || rightObject.loopPath !== path || isStandIn) {
      return stop("it doesn't compare arrays that hold one object many times", guard, path);
    }
    const made = pairs.get(path) ?? [];
    made.push({ left: leftId, right: rightId, guard });
    pairs.set(path, made);
    if (leftObject.kind === "error" && rightObject.kind === "error") {
      return leftObject.name === rightObject.name
        ? isSame(leftObject.message, rightObject.message, guard, path)
        : terms.FALSE;
    }
    if (leftObject.kind === "array" && rightObject.kind === "array") {
      return isSameArray(leftObject.parts, rightObject.parts, guard, path);
    }
    if (leftObject.kind !== "record" || rightObject.kind !== "record") return terms.FALSE;
    return isSameList(
      leftObject.properties.map((property) => ({ ...property, guard: property.present })),
      rightObject.properties.map((property) => ({ ...property, guard: property.present })),
      (leftEntry, rightEntry, both) =>
        leftEntry.key === rightEntry.key
          ? isSame(leftEntry.value, rightEntry.value, terms.and(guard, both), path)
          : terms.FALSE,
    );
  };

  const isSameItem = (
    leftItem: Item,
    rightItem: Item,
    guard: Term,
    path: string | undefined,
  ): Term => {
    if (leftItem.kind !== rightItem.kind) return terms.FALSE;
    if ("term" in leftItem && "term" in rightItem) {
      return terms.apply("equal", leftItem.term, rightItem.term);
    }
    if (leftItem.kind === "reference" && rightItem.kind === "reference") {
      return isSameObject(leftItem.id, rightItem.id, guard, path);
    }
    return leftItem.kind === "undefined" || leftItem.kind === "null"
      ? terms.TRUE
      : stop("it doesn't compare functions that a function returns", guard, path);
  };

  const isSame = (
    leftValue: Value,
    rightValue: Value,
    guard: Term,
    path: string | undefined,
  ): Term =>
    terms.and(
      ...leftValue.flatMap((leftEntry) =>
        rightValue.map((rightEntry) => {
          const both = terms.and(leftEntry.guard, rightEntry.guard);
          const inner = terms.and(guard, both);
          return inner === terms.FALSE
            ? terms.TRUE
            : implies(both, isSameItem(leftEntry.item, rightEntry.item, inner, path));
        }),
      ),
    );

  const isSharedAlike = (made: readonly MadePair[]) =>
    terms.and(
      ...made.flatMap((first, index) =>
        made
          .slice(index + 1)
          .filter((second) => (first.left === second.left) !== (first.right === second.right))
          .map((second) => terms.not(terms.and(first.guard, second.guard))),
      ),
    );

  const throws = terms.and(left.throws, right.throws);
  const returns = terms.and(terms.not(left.throws), terms.not(right.throws));
  const isSameResult = terms.and(
    terms.apply("equal", left.throws, right.throws),
    implies(throws, isSame(left.thrown, right.thrown, throws, undefined)),
    implies(returns, isSame(left.returned, right.returned, returns, undefined)),
  );
  for (const [path, made] of pairs) {
    if (path !== undefined) steps.push({ path, guard: terms.TRUE, claim: isSharedAlike(made) });
  }
  const found = pairs.get(undefined) ?? [];
  const all = [...pairs.values()].flat();
  for (const first of found) {
    const isUnclear = all.some(
      (second) =>
        machine.canBeOne(first.left, second.left) || machine.canBeOne(first.right, second.right),
    );
    if (isUnclear) {
      stop("it doesn't model which of a loop's objects a result holds", first.guard, undefined);
    }
  }
  return {
    same: terms.and(isSameResult, isSharedAlike(found)),
    steps,
    gaps,
  };
};
