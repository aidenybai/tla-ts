import type { Expression } from "./ast";
import { TlaLeftExpansionError, TlaWithheldValueError } from "./errors";
import type { Environment, Scope } from "./evaluate";
import { getStateHash, hasSeenFingerprint, writeStateFingerprint } from "./fingerprints";
import { forEachSuccessor } from "./successors";
import {
  freezeStringOrder,
  getFingerprintError,
  getModelValueCount,
  getRankedCount,
  getRankedStrings,
  getUnorderedString,
  getValueFlags,
  restoreValueFlags,
  truncateModelValues,
  truncateStringOrder,
  type Value,
} from "./values";

const BEFORE_FIRST_SUCCESSOR = Number.NEGATIVE_INFINITY;

export const createSuccessorList = (seen: Int32Array, isRepeatSkipped: boolean) => {
  const states: (Value[] | undefined)[] = [];
  const repeats: number[] = [];
  const hashes: number[] = [];
  const fingerprints: number[] = [];
  const firstAt = new Map<number, number>();
  const fingerprint = new Int32Array(2);
  const add = (state: Value[]) => {
    const position = states.length;
    if (state.some((value) => getFingerprintError(value) !== undefined)) {
      states.push(state);
      repeats.push(-1);
      hashes.push(-1);
      fingerprints.push(0, 0);
      return;
    }
    const hash = getStateHash(state);
    writeStateFingerprint(state, fingerprint);
    const first = fingerprint[0];
    const second = fingerprint[1];
    hashes.push(hash);
    fingerprints.push(first, second);
    if (hasSeenFingerprint(seen, hash, first, second)) {
      states.push(undefined);
      repeats.push(-1);
      return;
    }
    const earlier = isRepeatSkipped ? firstAt.get(hash) : undefined;
    const isRepeat =
      earlier !== undefined &&
      fingerprints[2 * earlier] === first &&
      fingerprints[2 * earlier + 1] === second;
    states.push(isRepeat ? undefined : state);
    repeats.push(isRepeat ? earlier : -1);
    if (earlier === undefined) firstAt.set(hash, position);
  };
  return { states, repeats, hashes, fingerprints, add };
};

export interface StateExpansion {
  successors: Pick<
    ReturnType<typeof createSuccessorList>,
    "states" | "repeats" | "hashes" | "fingerprints"
  >;
  actions: (string | undefined)[];
  strings: string[];
  marks: number[];
  flags: number;
  events: string[] | undefined;
  expansionTime: number;
  end: "finished" | "left" | "thrown";
  isKept: boolean;
}

interface ExpandedNext {
  next: Expression;
  scope: Scope | undefined;
  environment: Environment;
}

export const expandAhead = (
  expanded: ExpandedNext,
  parent: Value[],
  level: number,
  seen: Int32Array,
  isRepeatSkipped: boolean,
): StateExpansion => {
  const runtime = expanded.environment.runtime;
  const flags = getValueFlags();
  const modelValueCount = getModelValueCount();
  const startedAt = performance.now();
  const rankedCount = getRankedCount();
  freezeStringOrder();
  runtime.reportedEvents.clear();
  runtime.getLevel = (state) => (state === parent ? level : level + 1);
  runtime.getCurrentState = () => parent;
  const actions: (string | undefined)[] = [];
  const marks: number[] = [];
  const successors = createSuccessorList(seen, isRepeatSkipped);
  runtime.expansionSteps = BEFORE_FIRST_SUCCESSOR;
  try {
    const end = ((): StateExpansion["end"] => {
      try {
        forEachSuccessor(
          expanded.next,
          parent,
          expanded.environment,
          (successor) => {
            actions.push(successor.action);
            marks.push(getRankedCount() - rankedCount);
            successors.add(successor.state);
            runtime.expansionSteps = 0;
            return false;
          },
          expanded.scope,
        );
        return "finished";
      } catch (error) {
        if (error instanceof TlaWithheldValueError) throw error;
        return error instanceof TlaLeftExpansionError ? "left" : "thrown";
      }
    })();
    return {
      successors,
      actions,
      strings: getRankedStrings(rankedCount),
      marks,
      flags,
      events: runtime.reportedEvents.size === 0 ? undefined : [...runtime.reportedEvents],
      expansionTime: performance.now() - startedAt,
      end,
      isKept:
        end === "finished" &&
        getUnorderedString() === undefined &&
        getValueFlags() === flags &&
        getModelValueCount() === modelValueCount,
    };
  } finally {
    truncateStringOrder(rankedCount);
    truncateModelValues(modelValueCount);
    restoreValueFlags(flags);
  }
};
