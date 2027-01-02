import type ts from "@typescript/typescript6";
import { isHelper } from "./read-state";
import {
  Choice,
  isIncomplete,
  isMaybeObject,
  JsObject,
  listParts,
  type Binding,
  type JsValue,
  type Stored,
} from "./values";

/** A test that a run answered, and the answer. */
export interface Answer {
  key: string;
  isTaken: boolean;
}

/** The tests that a run has answered so far. */
export interface Answers {
  count: () => number;
  /** All of them as one text. */
  getPath: () => string;
  /** The ones from a position on, each with what its unknowns stand for. */
  listSince: (position: number) => readonly Answer[];
}

interface Lookup {
  isOld: (object: JsObject) => boolean;
  isBuiltin: (object: JsObject) => boolean;
  resolve: (stored: Stored) => JsValue;
  loaded: readonly (JsObject | Binding)[];
}

interface Result {
  object: JsObject;
  type: ts.Type;
}

/** A call that a contract stands for. */
export interface ReplacedCall {
  path: string;
  /** The tests and answers up to the call. */
  place: string;
  answerCount: number;
  /** The objects of the running call that the called function can reach. */
  reached: ReadonlySet<JsObject>;
  /** The called function, or nothing where no contract in the program proves it. */
  subject: JsObject | undefined;
  results: Result[];
  /** What the call gives or throws. */
  outcome: JsValue;
  /** What the variables and fields held before the call that its contract lists. */
  former: Set<JsValue>;
  /** What the call left in the variables and fields that its contract lists. */
  kept: Set<Stored>;
  written: Set<JsObject>;
}

interface Ending {
  call: ReplacedCall;
  region: string;
  before: readonly Answer[];
  isReturning: boolean;
  isMet: boolean;
}

interface Given {
  /** The objects that existed before the call. */
  objects: Set<JsObject>;
  /** The other functions whose results it passed on. */
  subjects: Set<JsValue>;
  isAny: boolean;
  /** Whether a run gave a new object that takes no more fields. */
  isFreezing: boolean;
  /** Whether a run gave one of JavaScript's own objects, other than as a prototype. */
  hasBuiltin: boolean;
  isComplete: boolean;
}

interface Findings {
  shared: Set<string>;
  untyped: Set<string>;
  unmet: Set<string>;
}

const toName = (text: string) => text.replace(/\W/g, "_");

const isNaming = (key: string, path: string) =>
  toName(key)
    .split(toName(path))
    .slice(1)
    .some((rest) => !/^\d/.test(rest));

const isOfHelper = (object: JsObject) => {
  const maker = object.code === undefined ? object.properties.get("constructor") : undefined;
  const code =
    maker?.kind === "data" && maker.value instanceof JsObject ? maker.value.code : object.code;
  return code !== undefined && isHelper(code);
};

const toText = (answer: Answer) => `${answer.isTaken ? "" : "~"}${answer.key}`;

type IsFitting = (object: JsObject, type: ts.Type) => boolean;

const isPartOf = (call: ReplacedCall, path: string) =>
  path === call.path || path.startsWith(`${call.path}.`);

export type CalledResults = ReturnType<typeof createCalledResults>;

/** Decides which values a call may give that a contract stands for. */
export const createCalledResults = (
  answers: Answers,
  heap: Lookup,
  restart: () => never,
  postpone: () => never,
) => {
  const findings = new Map<string, Findings>();
  let current: Findings = { shared: new Set(), untyped: new Set(), unmet: new Set() };
  const given = new Map<JsValue, Given>();
  const used = new Map<string, Map<JsValue, string>>();
  const postponed = new Set<string>();
  const ended = new Set<JsValue>();
  let running = "";
  let calls: ReplacedCall[] = [];
  let endings = new Map<string, Ending[]>();
  let isFitting: IsFitting = () => false;
  let loaded: readonly JsObject[] = [];

  const findGiven = (subject: JsValue) => {
    const objects = new Set<JsObject>();
    let isFreezing = false;
    let hasBuiltin = false;
    const subjects = new Set([subject]);
    for (const innerSubject of subjects) {
      const known = given.get(innerSubject);
      if (known === undefined || known.isAny || !known.isComplete) return undefined;
      isFreezing ||= known.isFreezing;
      hasBuiltin ||= known.hasBuiltin;
      for (const object of known.objects) objects.add(object);
      for (const other of known.subjects) subjects.add(other);
    }
    return { objects, isFreezing, hasBuiltin };
  };

  const isSettled = (subject: JsValue) => {
    const subjects = new Set([subject]);
    for (const innerSubject of subjects) {
      const known = given.get(innerSubject);
      if (known?.isComplete !== true) return false;
      for (const other of known.subjects) subjects.add(other);
    }
    return true;
  };

  const getVersion = (subject: JsValue) => {
    const known = findGiven(subject);
    return `${known?.objects.size} ${known?.isFreezing} ${known?.hasBuiltin}`;
  };

  const useGiven = (subject: JsObject) => {
    if (!isSettled(subject) && !postponed.has(running)) {
      postponed.add(running);
      postpone();
    }
    const versions = used.get(running) ?? new Map<JsValue, string>();
    used.set(running, versions.set(subject, getVersion(subject)));
    return findGiven(subject);
  };

  const isReached = (call: ReplacedCall, object: JsObject) =>
    !heap.isBuiltin(object) && (call.reached.has(object) || heap.isOld(object));

  const isWithin = (roots: readonly Stored[], object: JsObject) => {
    const waiting = [...roots];
    const seen = new Set<Stored>();
    while (waiting.length > 0) {
      const part = waiting.pop();
      const value = part instanceof Choice ? part.member?.value : part;
      if (value === object) return true;
      if (!(value instanceof JsObject) || seen.has(value)) continue;
      seen.add(value);
      waiting.push(...listParts(value), ...(value.base?.added ?? []));
    }
    return false;
  };

  const isGiven = (call: ReplacedCall, object: JsObject) => {
    if (call.subject === undefined || call.former.has(object)) return true;
    const objects = useGiven(call.subject)?.objects;
    return (
      objects === undefined ||
      objects.has(object) ||
      (!current.shared.has(call.path) && isWithin([...objects, ...call.former], object))
    );
  };

  const findCall = (object: JsObject) =>
    calls.find((call) => call.results.some((result) => result.object === object));

  const useResult = (object: JsObject) => {
    const subject = findCall(object)?.subject;
    return subject === undefined ? undefined : useGiven(subject);
  };

  const isGivingNew = (call: ReplacedCall) => {
    if (call.subject === undefined || call.former.size > 0) return false;
    const known = useGiven(call.subject);
    return known !== undefined && known.objects.size === 0 && !known.hasBuiltin;
  };

  const addSubject = (known: Given, call: ReplacedCall) => {
    if (call.subject === undefined) known.isAny = true;
    else known.subjects.add(call.subject);
  };

  const isBuiltinPart = (part: Stored) => part instanceof JsObject && heap.isBuiltin(part);

  const noteValue = (known: Given, value: JsValue): readonly Stored[] => {
    if (!(value instanceof JsObject)) {
      if (!isMaybeObject(value)) return [];
      const source = calls.find((call) => call.outcome === value);
      if (source === undefined) known.isAny = true;
      else addSubject(known, source);
      return [];
    }
    if (heap.isBuiltin(value)) {
      known.hasBuiltin = true;
      return [];
    }
    if (heap.isOld(value)) {
      known.objects.add(value);
      return [];
    }
    const call = findCall(value);
    if (call !== undefined) {
      addSubject(known, call);
      return [];
    }
    if (isIncomplete(value) || value.proxy !== undefined || value.base !== undefined) {
      known.isAny = true;
      return [];
    }
    known.isFreezing ||= !value.isExtensible;
    return listParts(value).filter((part) => part !== value.prototype || !isBuiltinPart(part));
  };

  const listReached = (call: ReplacedCall) => [...call.reached, ...loaded];

  const isResult = (call: ReplacedCall, object: JsObject, result: Result) =>
    isReached(call, object) && isFitting(object, result.type) && isGiven(call, object);

  const isOther = (call: ReplacedCall, object: JsObject, result: Result) =>
    isReached(call, object) &&
    (!isGiven(call, object) || (current.shared.has(call.path) && isFitting(object, result.type)));

  const share = (call: ReplacedCall) => {
    current.shared.add(call.path);
    restart();
  };

  const listOpen = () => calls.filter((call) => !current.shared.has(call.path));

  const isMetBy = (ending: Ending, other: Ending) =>
    other.isMet &&
    other.before.every((answer) =>
      ending.before.every((known) => known.key !== answer.key || known.isTaken === answer.isTaken),
    );

  return {
    start: (label: string, isFittingType: IsFitting) => {
      const known = findings.get(label) ?? {
        shared: new Set<string>(),
        untyped: new Set<string>(),
        unmet: new Set<string>(),
      };
      findings.set(label, known);
      current = known;
      running = label;
      used.delete(label);
      isFitting = isFittingType;
      endings = new Map();
    },
    startRuns: () => {
      postponed.clear();
      loaded = heap.loaded.flatMap((object) =>
        object instanceof JsObject && !heap.isBuiltin(object) && !isOfHelper(object)
          ? [object]
          : [],
      );
    },
    reset: () => {
      calls = [];
    },
    begin: (
      path: string,
      subject: JsObject | undefined,
      reached: ReadonlySet<JsObject>,
    ): ReplacedCall => {
      const call = {
        path,
        place: `${path} & ${answers.getPath()}`,
        answerCount: answers.count(),
        reached,
        subject,
        results: [],
        outcome: undefined,
        former: new Set<JsValue>(),
        kept: new Set<Stored>(),
        written: new Set<JsObject>(),
      };
      calls.push(call);
      return call;
    },
    noteGiven: (subject: JsValue, values: readonly Stored[] | undefined) => {
      const known = given.get(subject) ?? {
        objects: new Set<JsObject>(),
        subjects: new Set<JsValue>(),
        isAny: false,
        isFreezing: false,
        hasBuiltin: false,
        isComplete: false,
      };
      given.set(subject, known);
      known.isAny ||= values === undefined;
      const waiting = [...(values ?? [])];
      const seen = new Set<JsValue>();
      while (waiting.length > 0 && !known.isAny) {
        const part = waiting.pop();
        const source = calls.find((call) => call.kept.has(part));
        if (source !== undefined) {
          addSubject(known, source);
          continue;
        }
        if (part instanceof Choice && part.member === undefined) {
          known.isAny = true;
          break;
        }
        const value = heap.resolve(part);
        if (seen.has(value)) continue;
        seen.add(value);
        waiting.push(...noteValue(known, value));
      }
      ended.add(subject);
    },
    isStale: (label: string) => {
      const isChanged = [...(used.get(label) ?? [])].some(
        (entry) => getVersion(entry[0]) !== entry[1],
      );
      if (isChanged) findings.delete(label);
      return isChanged;
    },
    isUntyped: (call: ReplacedCall) => current.untyped.has(call.place),
    end: (call: ReplacedCall, isReturning: boolean, isMet: boolean) => {
      const before = answers
        .listSince(call.answerCount)
        .filter((answer) => !isNaming(answer.key, call.path));
      const region = [call.place, ...before.map(toText)].join(" & ");
      const known = endings.get(call.place) ?? [];
      endings.set(call.place, known);
      known.push({ call, region, before, isReturning, isMet });
      return isMet || current.unmet.has(region);
    },
    finish: (hasOutcome: boolean) => {
      for (const subject of ended) {
        const known = given.get(subject);
        if (known !== undefined) known.isComplete = true;
      }
      ended.clear();
      let isFound = false;
      const known = new Set(current.untyped);
      for (const ending of [...endings.values()].flat()) {
        if (ending.isMet || current.unmet.has(ending.region)) continue;
        const place = ending.call.place;
        const others = endings.get(place) ?? [];
        const isAssumed = ending.call.subject === undefined;
        if (isAssumed && (!hasOutcome || known.has(place))) continue;
        if (!known.has(place)) {
          if (
            !ending.isReturning ||
            others.some((other) => other.isReturning && isMetBy(ending, other))
          )
            continue;
          current.untyped.add(place);
          isFound = true;
        } else if (!others.some((other) => isMetBy(ending, other))) {
          current.unmet.add(ending.region);
          isFound = true;
        }
      }
      return isFound;
    },
    isOfCall: (path: string) => calls.some((call) => isPartOf(call, path)),
    isNewAt: (path: string) => {
      const call = calls.find((other) => isPartOf(other, path));
      return call !== undefined && isGivingNew(call);
    },
    isNew: (object: JsObject) => {
      const call = findCall(object);
      return call !== undefined && isGivingNew(call);
    },
    listCandidates: (path: string) => {
      const call = calls.find((other) => isPartOf(other, path));
      return call !== undefined && current.shared.has(call.path)
        ? listReached(call).filter((object) => isReached(call, object) && isGiven(call, object))
        : [];
    },
    noteResult: (object: JsObject, type: ts.Type, path: string) => {
      const call = calls.find((other) => isPartOf(other, path));
      if (call === undefined) return;
      const result = { object, type };
      call.results.push(result);
      if (current.shared.has(call.path)) return;
      if ([...call.written].some((written) => isResult(call, written, result))) share(call);
    },
    isCovered: (value: Stored) =>
      calls.some(
        (call) =>
          call.kept.has(value) &&
          !(value instanceof JsObject && call.written.has(value)) &&
          !call.results.some((result) => call.written.has(result.object)),
      ),
    isOwn: (object: JsObject) => useResult(object) !== undefined,
    isNeverFrozen: (object: JsObject) => {
      const known = useResult(object);
      return known !== undefined && known.objects.size === 0 && !known.isFreezing;
    },
    isResult: (object: JsObject) => findCall(object) !== undefined,
    areApart: (left: JsObject, right: JsObject) =>
      calls.some((call) =>
        call.results.some(
          (result) =>
            (result.object === left && isOther(call, right, result)) ||
            (result.object === right && isOther(call, left, result)),
        ),
      ),
    noteCompared: (left: JsObject, right: JsObject) => {
      if (calls.length === 0) return;
      for (const call of listOpen()) {
        const isShared = call.results.some(
          (result) =>
            (result.object === left && isResult(call, right, result)) ||
            (result.object === right && isResult(call, left, result)),
        );
        if (isShared) share(call);
      }
    },
    noteWritten: (object: JsObject) => {
      if (calls.length === 0) return;
      for (const call of listOpen()) {
        const own = call.results.filter((result) => result.object === object);
        const isShared =
          own.some((result) => listReached(call).some((other) => isResult(call, other, result))) ||
          call.results.some((result) => isResult(call, object, result));
        if (isShared) share(call);
      }
      for (const call of calls) call.written.add(object);
    },
  };
};
