import { TlaTypeScriptError } from "../../errors";
import { createRecord, getSequenceElements, type Value } from "../../values";
import { createJsInteger, findElementShape, getElements, getInteger } from "./proof-shapes";
import { readArrayProperties, setLength } from "./proof-arrays";
import { ELEMENT_LEMMAS } from "./proof-lemmas";
import { getSequence } from "./proof-sequences";
import {
  addLinear,
  addSymbol,
  createBooleanSymbol,
  createBound,
  createInteger,
  createLinear,
  createSequence,
  EVERY_INTEGER,
  findLinear,
  getIntervalTerm,
  getLinearText,
  getSequenceLength,
  getSymbolic,
  getVariableLinear,
  isEmptyValue,
  isSameValue,
  replaceEntries,
  substituteText,
  substituteValue,
  type Interval,
  type Linear,
  type Symbols,
  type SequenceRead,
} from "./proof-symbols";
import { getTerm, isFunction, type Terms } from "./proof-terms";
import { getCondition, type TracedPath } from "./proof-trace";

/** A part of a loop's state that its iterations change by more than a constant. */
export interface Place {
  /** The term of the part after as many iterations as the loop's parameter. */
  term: string;
  /** The field that holds it in the record that the proof runs, or undefined where nothing reads its value. */
  field: string | undefined;
  /** The TLA+ set of its values, where a field holds them. */
  set: string;
  start: Value;
  /** What stands for it in the loop's state after as many iterations as the loop's parameter. */
  value: Value;
}

/** The places of a loop, whose terms name them after parameter iterations. */
export interface Places {
  index: number;
  parameter: string;
  /** The variables that the proof binds, which the operators of the places take. */
  bound: readonly string[];
  found: Place[];
  /** The ranges of the variables on each path of the loop's first iteration. */
  ranges: readonly ReadonlyMap<string, Interval>[];
  /** The range of each integer in the places' terms. */
  intervals: Map<string, Interval>;
}

/** An iteration that goes on, and what it leaves in each place. */
export interface Iteration {
  path: TracedPath;
  next: ReadonlyMap<string, Value>;
}

const RUN = "jsRun";
const NUMBER = "jsK";

export const createPlaces = (
  index: number,
  parameter: string,
  bound: readonly string[],
  ranges: readonly ReadonlyMap<string, Interval>[],
): Places => ({
  index,
  parameter,
  bound,
  found: [],
  ranges,
  intervals: new Map(),
});

const getApplication = (places: Places, operator: string, last: readonly string[]) =>
  `${operator}${places.index}(${[...places.bound, ...last].join(", ")})`;

const getRunTerm = (places: Places, count: string) => getApplication(places, "JsAt", [count]);

const addPlace = (
  places: Places,
  start: Value,
  set: string,
  createValue: (term: string) => Value,
) => {
  const field = `p${places.found.length + 1}`;
  const term = `${getRunTerm(places, places.parameter)}.${field}`;
  const value = createValue(term);
  places.found.push({ term, field, set, start, value });
  return value;
};

const isSameWithin = (intervals: ReadonlyMap<string, Interval>, left: Linear, right: Linear) => {
  const difference = addLinear(left, right, -1);
  return (
    difference.terms.reduce((sum, term) => {
      const interval = intervals.get(term.variable);
      return interval !== undefined && interval.low === interval.high
        ? sum + term.coefficient * interval.low
        : Number.NaN;
    }, difference.offset) === 0
  );
};

const getConstantChange = (places: Places, first: Linear, after: readonly Linear[]) => {
  const changes = after.map((linear) => addLinear(linear, first, -1));
  const offset = (changes.find((change) => change.terms.length === 0) ?? changes[0]).offset;
  return after.every((linear, index) =>
    isSameWithin(places.ranges[index], linear, { ...first, offset: first.offset + offset }),
  )
    ? offset
    : undefined;
};

const generalizeInteger = (
  symbols: Symbols,
  places: Places,
  first: Value,
  after: readonly Value[],
  later: Value | undefined,
  isNumber: boolean,
): Value | undefined => {
  const linear = findLinear(symbols, first);
  const others = after.flatMap((value) => findLinear(symbols, value) ?? []);
  if (linear === undefined || others.length < after.length) return undefined;
  const change = getConstantChange(places, linear, others);
  if (change !== undefined) {
    const next = addLinear(linear, getVariableLinear(places.parameter, 1), change);
    if (later === undefined || isSameValue(symbols, later, createLinear(symbols, next))) {
      return createLinear(symbols, addLinear(linear, getVariableLinear(places.parameter), change));
    }
  }
  return addPlace(places, first, isNumber ? "JsIntRange" : "Int", (term) => {
    places.intervals.set(term, isNumber ? symbols.range : EVERY_INTEGER);
    return createInteger(symbols, term);
  });
};

const generalizeSequence = (
  symbols: Symbols,
  places: Places,
  first: Value,
  after: readonly Value[],
): Value | undefined => {
  const sequences = [first, ...after].flatMap((value) => {
    const symbolic = getSymbolic(symbols, value);
    if (symbolic?.kind === "Sequence") return { symbolic, known: symbolic.added };
    const known = isFunction(value) ? getSequenceElements(value) : undefined;
    return known === undefined ? [] : { symbolic: undefined, known };
  });
  if (sequences.length <= after.length) return undefined;
  const symbolic = sequences.find((sequence) => sequence.symbolic !== undefined)?.symbolic;
  const shape = findElementShape(sequences.flatMap((sequence) => sequence.known));
  const elements = symbolic ?? (shape === undefined ? undefined : getElements(symbols, shape));
  if (elements === undefined) return undefined;
  return addPlace(places, first, `JsLists(${elements.set})`, (source) => {
    const size = `Len(${source})`;
    places.intervals.set(size, { low: 0, high: symbols.range.high });
    symbols.intervals.set(size, { low: 0, high: symbols.range.high });
    return createSequence(symbols, {
      source,
      size,
      set: elements.set,
      getElement: elements.getElement,
    });
  });
};

const generalizeBoolean = (
  symbols: Symbols,
  places: Places,
  first: Value,
  after: readonly Value[],
) => {
  if (typeof first === "boolean" && after.every((value) => value === !first)) {
    const past = getVariableLinear(places.parameter, -1);
    return createBound(symbols, [first ? addLinear({ terms: [], offset: -1 }, past, -1) : past]);
  }
  return addPlace(places, first, "BOOLEAN", (term) => createBooleanSymbol(symbols, term));
};

const isBoolean = (symbols: Symbols, value: Value) =>
  typeof value === "boolean" || getSymbolic(symbols, value)?.kind === "Boolean";

/** The family of the values that iterations take first through, where after holds what each kind of iteration makes it, and later what the one after as many as the loop's parameter makes a value that first and after alone don't tell. */
export const generalize = (
  symbols: Symbols,
  places: Places,
  first: Value,
  after: readonly Value[],
  later?: Value,
): Value => {
  const values = later === undefined ? after : [...after, later];
  if (values.every((value) => isSameValue(symbols, first, value))) return first;
  const integer = getInteger(first);
  const integers = after.flatMap((value) => getInteger(value) ?? []);
  if (integer !== undefined && integers.length === after.length) {
    const inner = generalizeInteger(
      symbols,
      places,
      integer,
      integers,
      later === undefined ? undefined : getInteger(later),
      true,
    );
    if (inner !== undefined) return createJsInteger(symbols, inner);
  }
  const array = readArrayProperties(symbols, first);
  const arrays = after.flatMap((value) => readArrayProperties(symbols, value) ?? []);
  const isGrowing =
    array !== undefined &&
    [array, ...arrays].some(
      (other) =>
        !isFunction(other.elements) ||
        !isFunction(array.elements) ||
        other.elements.domain.length !== array.elements.domain.length,
    );
  if (isGrowing && arrays.length === after.length) {
    const elements = generalize(
      symbols,
      places,
      array.elements,
      arrays.map((other) => other.elements),
    );
    const isFollowed = [array, ...arrays].every((other) =>
      isSameValue(symbols, other.named, setLength(symbols, array.named, other.elements)),
    );
    const named = isFollowed
      ? setLength(symbols, array.named, elements)
      : generalize(
          symbols,
          places,
          array.named,
          arrays.map((other) => other.named),
        );
    return addSymbol(symbols, { kind: "Properties", elements, named });
  }
  if (isFunction(first)) {
    const functions = after.filter(isFunction);
    const isSameDomain = functions.every(
      (value) =>
        value.domain.length === first.domain.length &&
        value.domain.every((key, index) => isSameValue(symbols, key, first.domain[index])),
    );
    if (functions.length === after.length && isSameDomain) {
      const range = first.range.map((inner, index) =>
        generalize(
          symbols,
          places,
          inner,
          functions.map((value) => value.range[index]),
          later !== undefined && isFunction(later) ? later.range[index] : undefined,
        ),
      );
      return replaceEntries(first, first.domain, range);
    }
  }
  const sequence = generalizeSequence(symbols, places, first, after);
  if (sequence !== undefined) return sequence;
  const stepped = generalizeInteger(symbols, places, first, after, later, false);
  if (stepped !== undefined) return stepped;
  if ([first, ...after].every((value) => isBoolean(symbols, value))) {
    return generalizeBoolean(symbols, places, first, after);
  }
  const term = getApplication(places, `JsSeen${places.found.length + 1}_`, [places.parameter]);
  const value = addSymbol(symbols, { kind: "Opaque", text: term, isEmpty: undefined });
  places.found.push({ term, field: undefined, set: "", start: first, value });
  return value;
};

const findPlace = (symbols: Symbols, places: Places, family: Value) => {
  const symbolic = getSymbolic(symbols, family);
  if (symbolic === undefined || symbolic.kind === "Text" || symbolic.kind === "Digits") return;
  if (symbolic.kind === "Properties" || symbolic.kind === "Pages") return;
  const text = symbolic.kind === "Sequence" ? symbolic.source : symbolic.text;
  return places.found.find((place) => place.term === text);
};

const collectNext = (
  symbols: Symbols,
  places: Places,
  family: Value,
  after: Value,
  next: Map<string, Value>,
) => {
  if (family === after) return;
  const place = findPlace(symbols, places, family);
  if (place !== undefined) {
    next.set(place.term, after);
    return;
  }
  const symbolic = getSymbolic(symbols, family);
  const other = getSymbolic(symbols, after);
  if (symbolic?.kind === "Properties" && other?.kind === "Properties") {
    collectNext(symbols, places, symbolic.elements, other.elements, next);
    collectNext(symbols, places, symbolic.named, other.named, next);
  }
  if (!isFunction(family) || !isFunction(after)) return;
  if (family.domain.length !== after.domain.length) return;
  for (const [index, inner] of family.range.entries()) {
    collectNext(symbols, places, inner, after.range[index], next);
  }
};

const isSameState = (
  symbols: Symbols,
  intervals: ReadonlyMap<string, Interval>,
  left: Value,
  right: Value,
): boolean => {
  if (left === right) return true;
  const integers = [left, right].map((value) => findLinear(symbols, getInteger(value) ?? value));
  if (integers[0] !== undefined && integers[1] !== undefined) {
    return isSameWithin(intervals, integers[0], integers[1]);
  }
  if (!isFunction(left) || !isFunction(right)) {
    const symbolic = getSymbolic(symbols, left);
    const other = getSymbolic(symbols, right);
    return symbolic?.kind === "Properties" && other?.kind === "Properties"
      ? isSameState(symbols, intervals, symbolic.elements, other.elements) &&
          isSameState(symbols, intervals, symbolic.named, other.named)
      : isSameValue(symbols, left, right);
  }
  return (
    left.domain.length === right.domain.length &&
    left.domain.every((key, index) => isSameValue(symbols, key, right.domain[index])) &&
    left.range.every((inner, index) => isSameState(symbols, intervals, inner, right.range[index]))
  );
};

/** What the iteration path, which takes each value of family to the one of after, leaves in each place, or undefined where after isn't in the family. */
export const findIteration = (
  symbols: Symbols,
  places: Places,
  path: TracedPath,
  family: readonly Value[],
  after: readonly Value[],
): Iteration | undefined => {
  const next = new Map(places.found.map((place) => [place.term, place.value]));
  for (const [index, value] of family.entries()) {
    collectNext(symbols, places, value, after[index], next);
  }
  const step = getVariableLinear(places.parameter, 1);
  return family.every((value, index) =>
    isSameState(
      symbols,
      path.intervals,
      substituteValue(symbols, value, places.parameter, step, next),
      after[index],
    ),
  )
    ? { path, next }
    : undefined;
};

/** The places whose values a record holds as the proof runs. */
export const getFields = (places: Places) =>
  places.found.flatMap((place) =>
    place.field === undefined ? [] : [{ ...place, field: place.field }],
  );

/** Whether the proof runs a record of the places. */
export const isRunning = (places: Places) => getFields(places).length > 0;

/** The formula that the places hold values of their sets after count iterations. */
export const getPlaceFacts = (places: Places, count: string) =>
  getFields(places).flatMap((place) => {
    const term = substituteText(place.term, places.parameter, count);
    const interval = places.intervals.get(`Len(${place.term})`);
    return interval === undefined
      ? [`${term} \\in ${place.set}`]
      : [
          `${term} \\in Seq(${place.set.slice("JsLists(".length, -1)})`,
          `Len(${term}) \\in ${getIntervalTerm(interval)}`,
        ];
  });

/** The range of each integer in the places after count iterations. */
export const getPlaceIntervals = (places: Places, count: string) =>
  [...places.intervals].map(
    (entry) => [substituteText(entry[0], places.parameter, count), entry[1]] as const,
  );

const getAssumedCondition = (path: TracedPath) =>
  [getCondition(path), ...path.assumed].join(" /\\ ");

const createRun = (places: Places, getValue: (place: Place) => Value) =>
  createRecord(getFields(places).map((place) => [place.field, getValue(place)]));

const getNext = (iteration: Iteration, place: Place) => {
  const value = iteration.next.get(place.term);
  if (value === undefined) {
    throw new TlaTypeScriptError("tla-ts can't tell what an iteration leaves in a loop's state");
  }
  return value;
};

/** What a path's reads of the values that the loop takes give, and the lemmas that state it. */
export interface ReadFacts {
  facts: string[];
  lemmas: string[];
}

export interface PlaceStep {
  condition: string;
  statement: string;
  read: ReadFacts;
  /** That each element that the iteration appends to a place is in the set of its elements. */
  typed: string[];
}

/** What the record of the places is at the loop's start and after each iteration that goes on. */
export interface PlaceSteps {
  start: string;
  next: PlaceStep[];
}

const getReadFacts = (iteration: Iteration): ReadFacts => {
  const reads = [...iteration.path.reads.values()].filter((read) => read.closed.length === 0);
  return {
    facts: reads.flatMap((read) => read.facts),
    lemmas: [...new Set(reads.flatMap((read) => read.lemmas))],
  };
};

export const getPlaceSteps = (
  places: Places,
  iterations: readonly Iteration[],
  terms: Terms,
): PlaceSteps => ({
  start: `${getRunTerm(places, "0")} = ${getTerm(
    createRun(places, (place) => place.start),
    terms,
  )}`,
  next: iterations.map((iteration) => ({
    condition: getAssumedCondition(iteration.path),
    statement: `${getRunTerm(places, `${places.parameter} + 1`)} = ${getTerm(
      createRun(places, (place) => getNext(iteration, place)),
      terms,
    )}`,
    read: getReadFacts(iteration),
    typed: getFields(places).flatMap((place) => {
      const sequence = getSequence(terms.symbols, getNext(iteration, place));
      return (sequence?.added ?? []).map(
        (element) => `${getTerm(element, terms)} \\in ${sequence?.set}`,
      );
    }),
  })),
});

/** What each place holds at the loop's start, and after the iteration that follows count ones, by its term. */
export const getStartReads = (places: Places): (readonly [string, SequenceRead])[] => [
  ...(isRunning(places)
    ? [
        [
          getRunTerm(places, "(0)"),
          {
            value: createRun(places, (place) => place.start),
            intervals: [],
            facts: [],
            lemmas: [`JsAtStart${places.index}`],
            definitions: [],
            closed: [],
          },
        ] as const,
      ]
    : []),
  ...places.found.flatMap((place) =>
    place.field === undefined
      ? [
          [
            substituteText(place.term, places.parameter, "0"),
            {
              value: place.start,
              intervals: [],
              facts: [],
              lemmas: [],
              definitions: [getOperator(place)],
              closed: [],
            },
          ] as const,
        ]
      : [],
  ),
];

/** What the lemmas of the places take of the values that the loop reads, which the operator of term states. */
export interface Given {
  term: string;
  facts: readonly string[];
}

/** What iteration leaves in each place, by the term that names it. */
export const getNextReads = (
  symbols: Symbols,
  places: Places,
  iteration: Iteration,
  index: number,
) => {
  const count = `${places.parameter} + 1`;
  return [
    ...(isRunning(places)
      ? [
          [
            getRunTerm(places, `(${count})`),
            {
              value: createRun(places, (place) => getNext(iteration, place)),
              intervals: [],
              facts: [],
              lemmas: [`JsAtNext${places.index}_${index + 1}`],
              definitions: [],
              closed: [],
            },
          ] as const,
        ]
      : []),
    ...getFields(places).flatMap((place) => {
      const sequence = getSymbolic(symbols, getNext(iteration, place));
      return sequence?.kind === "Sequence"
        ? [
            [
              `Len(${substituteText(place.term, places.parameter, count)})`,
              {
                value: createLinear(symbols, getSequenceLength(sequence)),
                intervals: [],
                facts: [],
                lemmas: ELEMENT_LEMMAS,
                definitions: [],
                closed: [],
              },
            ] as const,
          ]
        : [];
    }),
    ...places.found.flatMap((place) =>
      place.field === undefined
        ? [
            [
              substituteText(place.term, places.parameter, count),
              {
                value: getNext(iteration, place),
                intervals: [],
                facts: [],
                lemmas: [],
                definitions: [getOperator(place)],
                closed: [],
              },
            ] as const,
          ]
        : [],
    ),
  ];
};

/** A place that nothing reads, which is JS.tla's Empty after no iteration but perhaps none. */
export interface Emptiness {
  place: Place;
  isEmptyAtStart: boolean;
}

const isPlain = (value: Value) =>
  typeof value !== "object" || value.kind === "Function" || isEmptyValue(value);

export const findEmptiness = (places: Places, iterations: readonly Iteration[]): Emptiness[] =>
  places.found.flatMap((place) => {
    const isTold =
      place.field === undefined &&
      isPlain(place.start) &&
      iterations.every((iteration) => {
        const next = getNext(iteration, place);
        return isPlain(next) && !isEmptyValue(next);
      });
    return isTold ? [{ place, isEmptyAtStart: isEmptyValue(place.start) }] : [];
  });

/** What stands for each place of emptiness after count iterations. */
export const getOpaqueValues = (
  symbols: Symbols,
  places: Places,
  emptiness: readonly Emptiness[],
  count: string,
) =>
  new Map(
    emptiness.map((entry) => [
      entry.place.term,
      addSymbol(symbols, {
        kind: "Opaque",
        text: substituteText(entry.place.term, places.parameter, count),
        isEmpty:
          entry.isEmptyAtStart &&
          createBound(symbols, [addLinear({ terms: [], offset: 0 }, getVariableLinear(count), -1)]),
      }),
    ]),
  );

/** The formulas of when each place of emptiness is JS.tla's Empty. */
export const getEmptinessFacts = (places: Places, emptiness: readonly Emptiness[], count: string) =>
  emptiness.map((entry) => {
    const term = substituteText(entry.place.term, places.parameter, count);
    return entry.isEmptyAtStart ? `(${term} = Empty) = (${count} <= 0)` : `${term} # Empty`;
  });

/** A place that the iteration after parameter ones adds slope * parameter + offset to. */
export interface ClosedForm {
  place: Place;
  start: Linear;
  slope: number;
  offset: number;
}

/** The closed form of what iteration adds up in place, where only the number of iterations decides it. */
export const findClosedForm = (
  symbols: Symbols,
  places: Places,
  iteration: Iteration,
  place: Place,
): ClosedForm | undefined => {
  const start = findLinear(symbols, place.start);
  const before = findLinear(symbols, place.value);
  const after = findLinear(symbols, getNext(iteration, place));
  if (start === undefined || before === undefined || after === undefined) return undefined;
  const added = addLinear(after, before, -1);
  const slope = added.terms.find((term) => term.variable === places.parameter)?.coefficient ?? 0;
  return added.terms.every((term) => term.variable === places.parameter)
    ? { place, start, slope, offset: added.offset }
    : undefined;
};

/** What the place of form holds after count iterations. */
export const getClosedTotal = (form: ClosedForm, count: number) =>
  addLinear(
    form.start,
    { terms: [], offset: form.offset * count + (form.slope * count * (count - 1)) / 2 },
    1,
  );

/** The formula of twice what the place of form holds after count iterations, which JsSquare keeps linear. */
export const getClosedFact = (places: Places, form: ClosedForm, count: string) =>
  `2 * ${substituteText(form.place.term, places.parameter, count)} = 2 * (${getLinearText(form.start)}) + (${2 * form.offset - form.slope}) * (${count}) + (${form.slope}) * JsSquare(${count})`;

const getOperator = (place: Place) => place.term.replace(/\(.*$/, "");

export const getEmptinessLemma = (entry: Emptiness) => `${getOperator(entry.place)}Empty`;

/** A lemma for each place of emptiness that states when it is JS.tla's Empty, which cites the fact modelValue. */
export const writeEmptinessLemmas = (
  places: Places,
  emptiness: readonly Emptiness[],
  modelValue: string,
) =>
  emptiness.map((entry) => {
    const [fact] = getEmptinessFacts(places, [entry], NUMBER);
    return [
      `LEMMA ${getEmptinessLemma(entry)} ==`,
      ...(places.bound.length === 0
        ? []
        : [`  ASSUME ${places.bound.map((variable) => `NEW ${variable}`).join(", ")}`, "  PROVE"]),
      `  \\A ${NUMBER} \\in Nat : ${fact}`,
      `  BY JsSMT, ${modelValue} DEF ${getOperator(entry.place)}`,
    ].join("\n");
  });

const joinCases = (cases: readonly string[], conditions: readonly string[], last: string) =>
  cases.reduceRight(
    (rest, value, index) => `IF ${conditions[index]} THEN ${value} ELSE ${rest}`,
    last,
  );

/** Defines the record that runs through the iterations, and each place that nothing reads. */
export const definePlaces = (places: Places, iterations: readonly Iteration[], terms: Terms) => {
  const parameter = places.parameter;
  const run = getRunTerm(places, parameter);
  const getParameters = (last: readonly string[]) => [...places.bound, ...last].join(", ");
  const write = (value: Value) => {
    const term = getTerm(value, terms);
    terms.facts.clear();
    return term;
  };
  const name = (operator: string, index: number) => `${operator}${places.index}_${index + 1}`;
  const conditions = iterations.map((iteration) => getAssumedCondition(iteration.path));
  if (isRunning(places)) {
    const start = write(createRun(places, (place) => place.start));
    terms.definitions.push(
      `JsPlaces${places.index} == [${getFields(places)
        .map((place) => `${place.field}: ${place.set}`)
        .join(", ")}]`,
      ...iterations.flatMap((iteration, index) => [
        `${name("JsTaken", index)}(${getParameters([parameter, RUN])}) == ${conditions[index].replaceAll(run, RUN)}`,
        `${name("JsMade", index)}(${getParameters([parameter, RUN])}) == ${write(createRun(places, (place) => getNext(iteration, place))).replaceAll(run, RUN)}`,
      ]),
      `JsNext${places.index}${places.bound.length === 0 ? "" : `(${places.bound.join(", ")})`} == [jsT \\in Nat \\X JsPlaces${places.index} |-> ${joinCases(
        iterations.map(
          (_iteration, index) => `${name("JsMade", index)}(${getParameters(["jsT[1]", "jsT[2]"])})`,
        ),
        iterations.map(
          (_iteration, index) =>
            `${name("JsTaken", index)}(${getParameters(["jsT[1]", "jsT[2]"])})`,
        ),
        "jsT[2]",
      )}]`,
      `${getRunTerm(places, NUMBER)} == JsRun(JsNext${places.index}${places.bound.length === 0 ? "" : `(${places.bound.join(", ")})`}, ${start})[${NUMBER}]`,
    );
  }
  for (const place of places.found) {
    if (place.field !== undefined) continue;
    const previous = `${NUMBER} - 1`;
    const next = iterations.map((iteration) => write(getNext(iteration, place)));
    if (next.some((value) => value.includes(place.term))) {
      throw new TlaTypeScriptError("tla-ts can't prove a loop that keeps a value of many forms");
    }
    terms.definitions.push(
      `${substituteText(place.term, parameter, NUMBER).replace(`(${NUMBER})`, NUMBER)} == IF ${NUMBER} = 0 THEN ${write(place.start)} ELSE ${joinCases(
        next.slice(0, -1).map((value) => substituteText(value, parameter, previous)),
        conditions.map((condition) => `(${substituteText(condition, parameter, previous)})`),
        substituteText(next.at(-1) ?? "", parameter, previous),
      )}`,
    );
  }
};

/** Lemmas that the places start as the loop does, keep to their sets and follow each iteration, given what assumptions state. */
export const writePlaceLemmas = (
  places: Places,
  iterations: readonly Iteration[],
  given: Given | undefined,
  terms: Terms,
) => {
  if (!isRunning(places)) return [];
  const index = places.index;
  const parameter = places.parameter;
  const arguments_ = places.bound.length === 0 ? "" : `(${places.bound.join(", ")})`;
  const next = `JsNext${index}${arguments_}`;
  const set = `JsPlaces${index}`;
  const start = getTerm(
    createRun(places, (place) => place.start),
    terms,
  );
  const apply = (operator: string, position: number, run: string) =>
    `${operator}${index}_${position + 1}(${[...places.bound, parameter, run].join(", ")})`;
  const run = getRunTerm(places, parameter);
  const bound = places.bound.map((variable) => `NEW ${variable}`);
  const assumptions = [...bound, ...(given === undefined ? [] : [given.term])];
  const state = (goal: string) => [
    ...(assumptions.length === 0
      ? [`  ${goal}`]
      : [`  ASSUME ${assumptions.join(", ")}`, `  PROVE  ${goal}`]),
    ...(given === undefined
      ? []
      : [
          `<1>0. ${given.facts.join(" /\\ ")}`,
          `  BY DEF ${given.term.replace(/\(.*$/, "")}`,
          "<1> USE <1>0",
        ]),
  ];
  const taken = iterations.map((_iteration, position) => `JsTaken${index}_${position + 1}`);
  const reads = iterations.map(getReadFacts);
  const definitions = "JsIntRange, IntLimit, JsLists";
  return [
    [
      `LEMMA JsAtStart${index} ==`,
      ...(bound.length === 0
        ? [`  ${getRunTerm(places, "0")} = ${start}`]
        : [`  ASSUME ${bound.join(", ")}`, `  PROVE ${getRunTerm(places, "0")} = ${start}`]),
      `  BY JsRunNext DEF JsAt${index}`,
    ].join("\n"),
    [
      `LEMMA JsAtTyped${index} ==`,
      ...state(`\\A ${NUMBER} \\in Nat : ${getRunTerm(places, NUMBER)} \\in ${set}`),
      `<1>1. ${start} \\in ${set}`,
      `  BY SMT, ${ELEMENT_LEMMAS.join(", ")} DEF ${set}, ${definitions}`,
      `<1>2. ASSUME NEW ${parameter} \\in Nat, NEW ${RUN} \\in ${set} PROVE ${next}[<<${parameter}, ${RUN}>>] \\in ${set}`,
      `  <2>0. ${getFields(places)
        .map((place) => `${RUN}.${place.field} \\in ${place.set}`)
        .join(" /\\ ")}`,
      `    BY DEF ${set}`,
      ...iterations.flatMap((iteration, position) => {
        const facts = [getAssumedCondition(iteration.path), ...reads[position].facts].join(" /\\ ");
        return [
          `  <2>${position + 1}. ${apply("JsTaken", position, RUN)} => ${apply("JsMade", position, RUN)} \\in ${set}`,
          `    <3> SUFFICES ASSUME ${apply("JsTaken", position, RUN)} PROVE ${apply("JsMade", position, RUN)} \\in ${set}`,
          "      OBVIOUS",
          `    <3>1. ${facts.replaceAll(run, RUN)}`,
          `      BY ${["SMT", "<2>0", ...reads[position].lemmas].join(", ")} DEF ${taken[position]}, ${definitions}`,
          ...getFields(places).flatMap((place, step) => [
            `    <3>${step + 2}. ${getTerm(getNext(iteration, place), terms).replaceAll(run, RUN)} \\in ${place.set}`,
            `      BY SMT, <2>0, <3>1, ${ELEMENT_LEMMAS.join(", ")} DEF ${definitions}`,
          ]),
          `    <3> QED BY ${getFields(places)
            .map((_place, step) => `<3>${step + 2}`)
            .join(", ")} DEF ${set}, JsMade${index}_${position + 1}`,
        ];
      }),
      `  <2> QED BY ${iterations.map((_iteration, position) => `<2>${position + 1}`).join(", ")} DEF JsNext${index}`,
      `<1> QED BY <1>1, <1>2, JsRunTyped DEF JsAt${index}`,
    ].join("\n"),
    ...iterations.map((iteration, position) => {
      const condition = getAssumedCondition(iteration.path);
      const made = getTerm(
        createRun(places, (place) => getNext(iteration, place)),
        terms,
      );
      const after = getRunTerm(places, `${parameter} + 1`);
      return [
        `LEMMA JsAtNext${index}_${position + 1} ==`,
        ...state(`\\A ${parameter} \\in Nat : ${condition} => ${after} = ${made}`),
        `<1> SUFFICES ASSUME NEW ${parameter} \\in Nat, ${condition} PROVE ${after} = ${made}`,
        "  OBVIOUS",
        `<1>1. ${run} \\in ${set}`,
        `  BY JsAtTyped${index}`,
        `<1>2. ${after} = ${next}[<<${parameter}, ${run}>>]`,
        `  BY JsRunNext DEF JsAt${index}`,
        `<1>3. ${next}[<<${parameter}, ${run}>>] = ${joinCases(
          iterations.map((_other, inner) => apply("JsMade", inner, run)),
          iterations.map((_other, inner) => apply("JsTaken", inner, run)),
          run,
        )}`,
        `  BY <1>1 DEF JsNext${index}`,
        `<1>4. ${iterations
          .map((_other, inner) =>
            inner < position
              ? [`~${apply("JsTaken", inner, run)}`]
              : inner === position
                ? [apply("JsTaken", inner, run)]
                : [],
          )
          .flat()
          .join(" /\\ ")}`,
        `  BY SMT DEF ${taken.join(", ")}`,
        `<1>5. ${apply("JsMade", position, run)} = ${made}`,
        `  BY DEF JsMade${index}_${position + 1}`,
        "<1> QED BY <1>2, <1>3, <1>4, <1>5",
      ].join("\n");
    }),
  ];
};
