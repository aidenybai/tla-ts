import { toEnumeratedSet } from "../builtins";
import { TlaEvaluationError } from "../errors";
import { prettyPrint } from "../pretty-print";
import type { TlcVersion } from "./version";
import {
  createRecord,
  createSortedFunction,
  createTuple,
  formatValue,
  getFunctionDomain,
  getIntervalSize,
  type IntervalValue,
  isEmptySet,
  isOverriddenSet,
  isTlcEnumerable,
  MAXIMUM_INTEGER,
  toFiniteSet,
  type Value,
} from "../values";

export interface JavaRandom {
  setSeed: (seed: bigint) => void;
  nextInt: (bound: number) => number;
  nextLong: () => bigint;
  nextDouble: () => number;
}

const MULTIPLIER = 0x5deece66dn;
const SEED_MASK = (1n << 48n) - 1n;

export const createJavaRandom = (seed: bigint): JavaRandom => {
  let state = (BigInt.asUintN(64, seed) ^ MULTIPLIER) & SEED_MASK;
  const next = (bits: number) => {
    state = (state * MULTIPLIER + 0xbn) & SEED_MASK;
    return Number(BigInt.asIntN(32, state >> BigInt(48 - bits)));
  };
  return {
    setSeed: (value) => {
      state = (BigInt.asUintN(64, value) ^ MULTIPLIER) & SEED_MASK;
    },
    nextInt: (bound) => {
      const first = next(31);
      const mask = bound - 1;
      if ((bound & mask) === 0) return Number((BigInt(bound) * BigInt(first)) >> 31n);
      for (let candidate = first; ; candidate = next(31)) {
        const value = candidate % bound;
        if (candidate - value + mask <= MAXIMUM_INTEGER) return value;
      }
    },
    nextLong: () => BigInt.asIntN(64, (BigInt(next(32)) << 32n) + BigInt(next(32))),
    nextDouble: () => (next(26) * 2 ** 27 + next(27)) * 2 ** -53,
  };
};

const PRIMES: number[] = [];

const isPrime = (candidate: number) => {
  for (let divisor = 2; divisor * divisor <= candidate; divisor++) {
    if (candidate % divisor === 0) return false;
  }
  return true;
};

const getPrimes = () => {
  for (let candidate = 1277011; PRIMES.length < 1341; candidate++) {
    if (isPrime(candidate)) PRIMES.push(candidate);
  }
  return PRIMES;
};

export const nextPrime = (random: JavaRandom) => {
  const primes = getPrimes();
  let index = primes.length;
  while (index === primes.length) index = Math.floor(random.nextDouble() * primes.length);
  return primes[index];
};

const getPrimeFactors = (value: number) => {
  const factors: number[] = [];
  let remaining = value;
  for (let divisor = 2; divisor * divisor <= remaining; divisor++) {
    while (remaining % divisor === 0) {
      factors.push(divisor);
      remaining /= divisor;
    }
  }
  if (remaining > 1) factors.push(remaining);
  return factors;
};

const getModulusAndMultiplier = (size: number) => {
  for (let modulus = Math.max(size, 9); ; modulus++) {
    const factors = getPrimeFactors(modulus);
    const distinct = new Set(factors);
    if (modulus % 4 !== 0 && distinct.size !== factors.length) {
      return {
        modulus: BigInt(modulus),
        multiplier: BigInt([...distinct].reduce((product, prime) => product * prime, 1) + 1),
      };
    }
  }
};

interface SubsetEnumerator {
  count: number;
  nextIndex: (position: number) => bigint;
}

const EMPTY_ENUMERATOR: SubsetEnumerator = { count: 0, nextIndex: () => 0n };

const createSubsetEnumeratorMaster = (
  count: number,
  size: number,
  random: JavaRandom,
): SubsetEnumerator => {
  if (size <= 0) return EMPTY_ENUMERATOR;
  const generator = getModulusAndMultiplier(size);
  let index = BigInt(random.nextInt(size));
  const increment = BigInt(nextPrime(random));
  return {
    count,
    nextIndex: () => {
      do {
        index = (generator.multiplier * index + increment) % generator.modulus;
      } while (index >= size);
      return index;
    },
  };
};

const createSubsetEnumerator174 = (
  count: number,
  size: number,
  random: JavaRandom,
): SubsetEnumerator => {
  if (size <= 0) return EMPTY_ENUMERATOR;
  const stride = BigInt(size < 191 ? 191 : MAXIMUM_INTEGER);
  const offset = BigInt(random.nextInt(size));
  return {
    count: Math.min(count, size),
    nextIndex: (position) => (stride * BigInt(position) + offset) % BigInt(size),
  };
};

const createSubsetEnumerator = (
  count: number,
  size: number,
  random: JavaRandom,
  version: TlcVersion,
) =>
  version === "1.7.4"
    ? createSubsetEnumerator174(count, size, random)
    : createSubsetEnumeratorMaster(count, size, random);

const getSubsetIndices = (enumerator: SubsetEnumerator) =>
  Array.from({ length: enumerator.count }, (_value, position) => enumerator.nextIndex(position));

const LARGE_STRIDE = (1n << 63n) - 1n - 24n;

const getLargeSubsetIndices = (count: number, size: bigint, random: JavaRandom) => {
  const signed = random.nextLong();
  const offset = BigInt.asIntN(64, signed < 0n ? -signed : signed);
  return Array.from({ length: count }, (_value, index) => {
    const value = (LARGE_STRIDE * BigInt(index) + offset) % size;
    return value < 0n ? value + size : value;
  });
};

const getProductElements = (lists: Value[][], index: bigint) =>
  lists.reduceRight<{ remaining: bigint; elements: Value[] }>(
    (current, list) => ({
      remaining: current.remaining / BigInt(list.length),
      elements: [list[Number(current.remaining % BigInt(list.length))], ...current.elements],
    }),
    { remaining: index, elements: [] },
  ).elements;

interface Product {
  lists: Value[][];
  create: (elements: Value[]) => Value;
}

const getProduct = (set: Value): Product | undefined => {
  if (typeof set !== "object") return undefined;
  if (set.kind === "FunctionSet") {
    // Deviation from TLC: SetOfFcnsValue#FcnProduct normalizes the null that toSetEnum gives for a domain such as Nat and throws a NullPointerException, where tla-ts enumerates [D -> R] and reports the domain as that enumeration does.
    if (isOverriddenSet(set.domain)) return undefined;
    const domain = getFunctionDomain(set.domain);
    const range = isTlcEnumerable(set.range) ? toFiniteSet(set.range).elements : [];
    return {
      lists: domain.map(() => range),
      create: (elements) => createSortedFunction(domain, elements),
    };
  }
  if (set.kind === "RecordSet") {
    return {
      lists: set.sets.map((field) => toFiniteSet(field).elements),
      create: (elements) =>
        createRecord(set.names.map((name, index): [string, Value] => [name, elements[index]])),
    };
  }
  if (set.kind === "ProductSet") {
    return {
      lists: set.factors.map((factor) => toFiniteSet(factor).elements),
      create: createTuple,
    };
  }
  return undefined;
};

export const getEnumeratedFactors = (set: Value, version: TlcVersion) =>
  version === "1.7.4" && typeof set === "object" && set.kind === "ProductSet"
    ? set.factors
    : undefined;

export const getRandomSubset = (
  count: number,
  set: Value,
  random: JavaRandom,
  version: TlcVersion,
): Value[] => {
  if (isEmptySet(set)) return [];
  if (typeof set === "object" && set.kind === "Interval") {
    return getSubsetIndices(
      createSubsetEnumerator(count, Math.max(0, set.high - set.low + 1), random, version),
    ).map((index) => set.low + Number(index));
  }
  const product = getEnumeratedFactors(set, version) ? undefined : getProduct(set);
  if (product) {
    const size = product.lists.reduce((total, list) => total * BigInt(list.length), 1n);
    const indices =
      size > BigInt(MAXIMUM_INTEGER)
        ? getLargeSubsetIndices(count, size, random)
        : getSubsetIndices(createSubsetEnumerator(count, Number(size), random, version));
    return indices.map((index) => product.create(getProductElements(product.lists, index)));
  }
  const elements = toFiniteSet(set).elements;
  return getSubsetIndices(createSubsetEnumerator(count, elements.length, random, version)).map(
    (index) => elements[Number(index)],
  );
};

export interface RandomInterval {
  kind: "RandomInterval";
  some: (visit: (element: number) => boolean) => boolean;
}

export const createRandomInterval = (
  interval: IntervalValue,
  random: JavaRandom,
  version: TlcVersion,
): RandomInterval => {
  const size = getIntervalSize(interval.low, interval.high);
  const enumerator = createSubsetEnumerator(size, size, random, version);
  return {
    kind: "RandomInterval",
    some: (visit) => {
      for (let position = 0; position < enumerator.count; position++) {
        if (visit(interval.low + Number(enumerator.nextIndex(position)))) return true;
      }
      return false;
    },
  };
};

export const getRandomElement = (set: Value, random: JavaRandom): Value => {
  if (typeof set === "object" && set.kind === "FunctionSet") {
    // TLC builds the chosen function without the interval its domain came from.
    const domain = [...toEnumeratedSet(set.domain, "RandomElement", "a finite set", set).elements];
    return createSortedFunction(
      domain,
      domain.map(() => getRandomElement(set.range, random)),
    );
  }
  if (typeof set === "object" && set.kind === "RecordSet") {
    return createRecord(
      set.names.map((name, index): [string, Value] => [
        name,
        getRandomElement(set.sets[index], random),
      ]),
    );
  }
  if (typeof set === "object" && set.kind === "ProductSet") {
    return createTuple(set.factors.map((factor) => getRandomElement(factor, random)));
  }
  if (typeof set === "object" && set.kind === "Interval") {
    const size = Math.max(0, set.high - set.low + 1);
    const offset = Math.floor(random.nextDouble() * size);
    if (offset >= size) {
      throw new TlaEvaluationError(
        `Attempted to retrieve out-of-bounds element from the interval value ${prettyPrint(formatValue(set))}.`,
      );
    }
    return set.low + offset;
  }
  const elements = toEnumeratedSet(set, "RandomElement", "a finite set").elements;
  const index = Math.floor(random.nextDouble() * elements.length);
  if (index >= elements.length) {
    throw new TlaEvaluationError(`Index ${index} out of bounds for length ${elements.length}`);
  }
  return elements[index];
};
