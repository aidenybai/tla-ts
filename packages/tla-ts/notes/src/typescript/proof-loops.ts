import type ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import {
  ATOM,
  CONDITIONAL,
  CONCATENATION,
  DIFFERENCE,
  EMPTY_SEQUENCE,
  EMPTY_SET,
  FALSE,
  PLUS,
  RANGE,
  TIMES,
  TRUE,
  UNEQUAL,
  UNION,
  atom,
  formatLets,
  getAnd,
  getBinary,
  getChoice,
  getConditional,
  getNot,
  getNumber,
  getOr,
  getTuple,
  wrap,
  type Binding,
  type Value,
} from "./proof-values";

type Operation = "add" | "delete" | "count";

interface Member {
  condition: Value;
  value: Value;
  isSet?: boolean;
}

export type Delta =
  | { kind: "members"; operation: Operation; members: readonly Member[] }
  | { kind: "assign"; when: Value; value: Value }
  | { kind: "push"; elements: readonly Value[] };

export interface Carried {
  name: string;
  initial: Value | undefined;
  delta: Delta;
  node: ts.Node;
}

export type LoopRange =
  | { kind: "sequence"; sequence: Value }
  | { kind: "interval"; low: Value; high: Value; isDescending: boolean; size: Value }
  | { kind: "set"; set: Value }
  | { kind: "record"; record: Value };

export type LoopEffect =
  | { kind: "set"; operation: "add" | "delete"; elements: Value }
  | { kind: "count"; amount: Value }
  | { kind: "assign"; when: Value; value: Value }
  | { kind: "append"; sequence: Value };

export interface LoopSummary {
  name: string;
  domain: Value;
  isWhole: boolean;
  size: Value | undefined;
  getSequence: (element: Value) => Value | undefined;
}

const VERBS: Record<Operation | "assign" | "push", string> = {
  add: "adds to",
  delete: "deletes from",
  count: "counts with",
  assign: "assigns",
  push: "pushes to",
};

const getOperation = (delta: Delta) => (delta.kind === "members" ? delta.operation : delta.kind);

const getUnchanged = (delta: Delta): Delta =>
  delta.kind === "members"
    ? { ...delta, members: [] }
    : delta.kind === "assign"
      ? { kind: "assign", when: FALSE, value: FALSE }
      : { kind: "push", elements: [] };

const requireSameOperation = (carried: Carried, first: Delta, second: Delta) => {
  const left = getOperation(first);
  const right = getOperation(second);
  if (left !== right) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a loop over a collection of unknown size that both ${VERBS[left]} and ${VERBS[right]} ${carried.name}: the result depends on the order of the iterations, so write the loop with a literal bound`,
      carried.node,
    );
  }
};

export const getSequenced = (carried: Carried, second: Delta): Delta => {
  const first = carried.delta;
  requireSameOperation(carried, first, second);
  if (first.kind === "assign" && second.kind === "assign") {
    return second.when.constant === true || first.when.constant === false
      ? second
      : {
          kind: "assign",
          when: getOr(first.when, second.when),
          value: getConditional(second.when, second.value, first.value),
        };
  }
  if (first.kind === "push" && second.kind === "push") {
    return { kind: "push", elements: [...first.elements, ...second.elements] };
  }
  if (first.kind === "members" && second.kind === "members") {
    return { ...first, members: [...first.members, ...second.members] };
  }
  return second;
};

const guard = (members: readonly Member[], condition: Value) =>
  members.map((member) => ({ ...member, condition: getAnd(condition, member.condition) }));

export const getMerged = (
  carried: Carried,
  condition: Value,
  whenTrue: Delta | undefined,
  whenFalse: Delta | undefined,
): Delta => {
  const known = whenTrue ?? whenFalse ?? carried.delta;
  const left = whenTrue ?? getUnchanged(known);
  const right = whenFalse ?? getUnchanged(known);
  requireSameOperation(carried, left, right);
  if (left.kind === "assign" && right.kind === "assign") {
    return {
      kind: "assign",
      when: getChoice(condition, left.when, right.when),
      value:
        whenTrue === undefined
          ? right.value
          : whenFalse === undefined || left.value.text === right.value.text
            ? left.value
            : getConditional(condition, left.value, right.value),
    };
  }
  if (left.kind === "push" && right.kind === "push") {
    if (left.elements.length !== right.elements.length) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a loop over a collection of unknown size that pushes to ${carried.name} on only some iterations: TLAPS can't filter a sequence, so push on every iteration, or write the loop with a literal bound`,
        carried.node,
      );
    }
    return {
      kind: "push",
      elements: left.elements.map((element, index) =>
        element.text === right.elements[index].text
          ? element
          : getConditional(condition, element, right.elements[index]),
      ),
    };
  }
  if (left.kind === "members" && right.kind === "members") {
    return {
      ...left,
      members: [...guard(left.members, condition), ...guard(right.members, getNot(condition))],
    };
  }
  return left;
};

const IDENTIFIER = /[A-Za-z0-9_]/;

const STRING = /"(?:[^"\\]|\\.)*"/g;

export const mentions = (text: string, name: string) => {
  const unquoted = text.replace(STRING, '""');
  let from = unquoted.indexOf(name);
  while (from !== -1) {
    const before = unquoted[from - 1] ?? "";
    const after = unquoted.slice(from + name.length);
    if (
      !IDENTIFIER.test(before) &&
      before !== "." &&
      !IDENTIFIER.test(after[0] ?? "") &&
      !/^\s*\|->/.test(after)
    ) {
      return true;
    }
    from = unquoted.indexOf(name, from + 1);
  }
  return false;
};

const mentionsDelta = (delta: Delta, name: string) =>
  delta.kind === "members"
    ? delta.members.some(
        (member) => mentions(member.condition.text, name) || mentions(member.value.text, name),
      )
    : delta.kind === "assign"
      ? mentions(delta.when.text, name) || mentions(delta.value.text, name)
      : delta.elements.some((element) => mentions(element.text, name));

export const isDependent = (value: Value | Delta, name: string) =>
  "text" in value ? mentions(value.text, name) : mentionsDelta(value, name);

export const closeValue = (value: Value, lets: readonly Binding[]): Value => {
  const needed = new Set<string>();
  for (const binding of lets) if (mentions(value.text, binding.name)) needed.add(binding.name);
  for (let index = lets.length - 1; index >= 0; index--) {
    if (!needed.has(lets[index].name)) continue;
    for (let earlier = 0; earlier < index; earlier++) {
      if (mentions(lets[index].value, lets[earlier].name)) needed.add(lets[earlier].name);
    }
  }
  if (needed.size === 0) return value;
  return {
    text: formatLets(
      lets.filter((binding) => needed.has(binding.name)),
      value.text,
      undefined,
    ),
    precedence: CONDITIONAL,
  };
};

export const closeDelta = (delta: Delta, lets: readonly Binding[]): Delta => {
  if (lets.length === 0) return delta;
  if (delta.kind === "assign") {
    return {
      kind: "assign",
      when: closeValue(delta.when, lets),
      value: closeValue(delta.value, lets),
    };
  }
  if (delta.kind === "push") {
    return { kind: "push", elements: delta.elements.map((element) => closeValue(element, lets)) };
  }
  return {
    ...delta,
    members: delta.members.map((member) => ({
      ...member,
      condition: closeValue(member.condition, lets),
      value: closeValue(member.value, lets),
    })),
  };
};

export const getRangeDomain = (range: LoopRange): Value => {
  if (range.kind === "sequence") return atom(`DOMAIN ${wrap(range.sequence, ATOM)}`);
  if (range.kind === "set") return range.set;
  if (range.kind === "record") return atom(`DOMAIN ${wrap(range.record, ATOM)}`);
  return getBinary(RANGE, range.low, range.high);
};

const getFiltered = (name: string, domain: Value, condition: Value) =>
  condition.constant === true ? domain : atom(`{${name} \\in ${domain.text} : ${condition.text}}`);

const getUnion = (values: readonly Value[]) =>
  values.reduce<Value>(
    (left, right) =>
      left.text === EMPTY_SET.text
        ? right
        : right.text === EMPTY_SET.text
          ? left
          : getBinary(UNION, left, right),
    EMPTY_SET,
  );

const getSum = (values: readonly Value[]) =>
  values.reduce<Value>(
    (left, right) =>
      left.constant === 0n ? right : right.constant === 0n ? left : getBinary(PLUS, left, right),
    getNumber(0n),
  );

const getTimes = (amount: Value, count: Value) =>
  amount.constant === 1n ? count : count.constant === 1n ? amount : getBinary(TIMES, amount, count);

const getImage = (members: readonly Member[], name: string, domain: Value) =>
  getUnion(
    members.map((member) => {
      const filtered = getFiltered(name, domain, member.condition);
      if (member.isSet === true) {
        return atom(
          `UNION {${wrap(member.value, CONDITIONAL + 1)} : ${name} \\in ${filtered.text}}`,
        );
      }
      return member.value.text === name
        ? filtered
        : atom(`{${wrap(member.value, CONDITIONAL + 1)} : ${name} \\in ${filtered.text}}`);
    }),
  );

export const getLoopEffect = (carried: Carried, summary: LoopSummary): LoopEffect => {
  const delta = carried.delta;
  const name = summary.name;
  if (delta.kind === "members" && delta.operation !== "count") {
    return {
      kind: "set",
      operation: delta.operation,
      elements: getImage(delta.members, name, summary.domain),
    };
  }
  if (delta.kind === "members") {
    const dependent = delta.members.find((member) => mentions(member.value.text, name));
    if (dependent !== undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a loop over a collection of unknown size that adds ${dependent.value.text} to ${carried.name}, which changes from one iteration to the next: TLAPS has no sum over a collection, so write the loop with a literal bound`,
        carried.node,
      );
    }
    const size = summary.size;
    if (
      size === undefined ||
      !summary.isWhole ||
      delta.members.some((member) => member.condition.constant !== true)
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a loop over ${size === undefined ? "a set or a record that counts" : "a collection of unknown size that counts on only some iterations"} with ${carried.name}: TLAPS can't prove that the Cardinality of ${size === undefined ? "a set" : "the iterations it counts"} is an integer, so count on every iteration over an array or a range, or write the loop with a literal bound`,
        carried.node,
      );
    }
    return {
      kind: "count",
      amount: getSum(delta.members.map((member) => getTimes(member.value, size))),
    };
  }
  if (delta.kind === "assign") {
    if (mentions(delta.value.text, name)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a loop over a collection of unknown size that assigns ${carried.name} a value that changes from one iteration to the next: the last assignment wins, and which one that is depends on the order, so write the loop with a literal bound`,
        carried.node,
      );
    }
    return {
      kind: "assign",
      when:
        delta.when.constant === true
          ? getBinary(UNEQUAL, summary.domain, EMPTY_SET)
          : {
              text: `\\E ${name} \\in ${summary.domain.text} : ${delta.when.text}`,
              precedence: CONDITIONAL,
            },
      value: delta.value,
    };
  }
  if (delta.elements.length !== 1) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a loop over a collection of unknown size that pushes ${delta.elements.length} values to ${carried.name} on an iteration: push one value on every iteration, or write the loop with a literal bound`,
      carried.node,
    );
  }
  const sequence = summary.isWhole ? summary.getSequence(delta.elements[0]) : undefined;
  if (sequence === undefined) {
    throw new TlaTypeScriptError(
      summary.isWhole
        ? `tla-ts can't prove a loop over a set or a record that pushes to ${carried.name}: the order of the pushes depends on an order TLA+ leaves out`
        : `tla-ts can't prove a loop over a collection of unknown size that pushes to ${carried.name} and may stop early: TLAPS can't find the iteration it stops at, so write the loop with a literal bound`,
      carried.node,
    );
  }
  return { kind: "append", sequence };
};

export const applyEffect = (initial: Value, effect: LoopEffect): Value => {
  if (effect.kind === "set") {
    if (effect.elements.text === EMPTY_SET.text) return initial;
    if (effect.operation === "add" && initial.text === EMPTY_SET.text) return effect.elements;
    return getBinary(effect.operation === "add" ? UNION : DIFFERENCE, initial, effect.elements);
  }
  if (effect.kind === "count") {
    return effect.amount.constant === 0n ? initial : getBinary(PLUS, initial, effect.amount);
  }
  if (effect.kind === "assign") return getConditional(effect.when, effect.value, initial);
  if (effect.sequence.text === EMPTY_SEQUENCE.text) return initial;
  return initial.text === EMPTY_SEQUENCE.text
    ? effect.sequence
    : getBinary(CONCATENATION, initial, effect.sequence);
};

export const getOnceEffect = (delta: Delta): LoopEffect => {
  if (delta.kind === "assign") return delta;
  if (delta.kind === "push") {
    return {
      kind: "append",
      sequence: delta.elements.length === 0 ? EMPTY_SEQUENCE : getTuple(delta.elements),
    };
  }
  if (delta.operation === "count") {
    return {
      kind: "count",
      amount: getSum(
        delta.members.map((member) =>
          getConditional(member.condition, member.value, getNumber(0n)),
        ),
      ),
    };
  }
  return {
    kind: "set",
    operation: delta.operation,
    elements: getUnion(
      delta.members.map((member) =>
        getConditional(
          member.condition,
          member.isSet === true ? member.value : atom(`{${member.value.text}}`),
          EMPTY_SET,
        ),
      ),
    ),
  };
};

export const getEffectDelta = (carried: Carried, effect: LoopEffect): Delta => {
  if (effect.kind === "append") {
    throw new TlaTypeScriptError(
      `tla-ts can't prove a loop over a collection of unknown size inside another that pushes to ${carried.name}: push in one loop, or write the inner loop with a literal bound`,
      carried.node,
    );
  }
  if (effect.kind === "assign") return effect;
  if (effect.kind === "count") {
    return {
      kind: "members",
      operation: "count",
      members: [{ condition: TRUE, value: effect.amount }],
    };
  }
  return {
    kind: "members",
    operation: effect.operation,
    members: [{ condition: TRUE, value: effect.elements, isSet: true }],
  };
};
