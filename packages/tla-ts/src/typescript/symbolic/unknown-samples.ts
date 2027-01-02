export interface Sample {
  readonly value: unknown;
  readonly isExact: boolean;
}

export interface Question {
  readonly subject: string;
  readonly answer: (sample: Sample) => boolean | undefined;
  readonly literal?: Sample;
}

export type PossibleSamples = Map<string, readonly Sample[]>;

const createRevoked = (target: object): object => {
  const revocable = Proxy.revocable(target, {});
  revocable.revoke();
  return revocable.proxy;
};

const REVOKED: readonly unknown[] = [createRevoked({}), createRevoked(() => undefined)];

const createSample = (value: unknown, options: { isExact: boolean }): Sample => ({
  value,
  isExact: options.isExact,
});

const SAMPLES: readonly Sample[] = [
  ...[undefined, null, true, false, 0, -0, NaN, "", 0n].map((value) =>
    createSample(value, { isExact: true }),
  ),
  ...[1, 1.5, 2 ** 60, Infinity, "a", 1n, Symbol("a"), [], {}, () => undefined, ...REVOKED].map(
    (value) => createSample(value, { isExact: false }),
  ),
];

const TESTS: readonly ((value: unknown) => unknown)[] = [
  (value) => typeof value,
  Boolean,
  Number.isInteger,
  Number.isSafeInteger,
  Number.isFinite,
];

export const isRevokedProxy = (value: unknown) => REVOKED.includes(value);

export const ask = (subject: string, holds: (value: unknown) => boolean): Question => ({
  subject,
  answer: (sample) => holds(sample.value),
});

const isObject = (value: unknown) =>
  (typeof value === "object" && value !== null) || typeof value === "function";

export const isFunction = (value: unknown) => typeof value === "function";

export const isList = (value: unknown) => !isRevokedProxy(value) && Array.isArray(value);

/** Whether a list may have a value as its length. */
export const isListLength = (value: unknown) => typeof value === "number" && value >>> 0 === value;

/** Whether a value is an object or a function, but not a list. */
export const isOtherObject = (value: unknown) => isObject(value) && !isList(value);

/** Whether a value is neither a list, nor null, undefined, a text, a number or a boolean. */
export const isOtherValue = (value: unknown) =>
  isOtherObject(value) || typeof value === "bigint" || typeof value === "symbol";

/** Whether a value turns into a text without running code and without throwing. */
export const isPlainText = (value: unknown) => !isObject(value) && typeof value !== "symbol";

export const askObject = (subject: string) => ask(subject, isObject);

/** Asks whether a value is an object or a value of one of the types that typeof names. */
export const askObjectOr = (subject: string, types: readonly string[]) =>
  ask(subject, (value) => isObject(value) || types.includes(typeof value));

export const askInstance = (subject: string): Question => ({
  subject,
  answer: (sample) => (isObject(sample.value) ? undefined : false),
});

export const askLiteral = (subject: string, literal: unknown): Question => ({
  subject,
  answer: (sample) =>
    sample.isExact || !TESTS.every((getResult) => getResult(sample.value) === getResult(literal))
      ? sample.value === literal
      : undefined,
  literal: createSample(literal, { isExact: true }),
});

export const askSame = (subject: string, types?: readonly string[]): Question => ({
  subject,
  answer: (sample) =>
    Number.isNaN(sample.value) ||
    (types !== undefined && (sample.value === null || !types.includes(typeof sample.value)))
      ? false
      : undefined,
});

const getSamples = (possible: PossibleSamples, question: Question) =>
  possible.get(question.subject) ?? SAMPLES;

export const findAnswer = (questions: readonly Question[], possible: PossibleSamples) => {
  for (const question of questions) {
    const answers = getSamples(possible, question).map(question.answer);
    if (answers[0] !== undefined && answers.every((answer) => answer === answers[0])) {
      return answers[0];
    }
  }
  return undefined;
};

export const recordAnswer = (
  questions: readonly Question[],
  possible: PossibleSamples,
  isTrue: boolean,
) => {
  for (const question of questions) {
    possible.set(
      question.subject,
      getSamples(possible, question).flatMap((sample) => {
        const answer = question.answer(sample);
        if (answer === !isTrue) return [];
        return [
          answer === undefined && isTrue && question.literal !== undefined
            ? question.literal
            : sample,
        ];
      }),
    );
  }
};
