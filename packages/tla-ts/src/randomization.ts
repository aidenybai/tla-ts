import {
  createModuleArgumentError,
  defineBinary,
  defineOperator,
  getValue,
  overrideWithJava,
} from "./builtins";
import { TlaEvaluationError } from "./errors";
import type { Builtin } from "./evaluate";
import { getHashMapOrder, getLongHash } from "./java-hash";
import { parseJavaDouble } from "./java-string";
import type { CheckerRuntime } from "./runtime";
import { getTlcFingerprint } from "./tlc/fingerprint";
import { getEnumeratedFactors, getRandomSubset, type JavaRandom } from "./tlc/random";
import type { TlcVersion } from "./tlc/version";
import {
  addCost,
  type ChargeTable,
  createEnumeratedSet,
  createSet,
  getCardinality,
  isCartesianProduct,
  isTlcEnumerable,
  isFiniteSet,
  isOverriddenSet,
  isSetValue,
  getMaximumSetSize,
  getSetBoundMessage,
  getSortedFiniteElements,
  getValueNode,
  markNormalized,
  MAXIMUM_JAVA_ARRAY_LENGTH,
  toFiniteSet,
  toSetEnumLikeTlc,
  type Value,
} from "./values";

const RANDOM_SUBSET_SIGNATURE =
  "public static tlc2.value.impl.Value tlc2.module.Randomization.RandomSubset(tlc2.value.impl.Value,tlc2.value.impl.Value)";

const getCount = (value: Value, position: string, name: string) => {
  if (typeof value !== "number" || value < 0) {
    throw createModuleArgumentError(position, name, "nonnegative integer", value);
  }
  return value;
};

// TLC's getRandomSetOfSubsets adds each subset to a HashSet sized picks * probability, whose hashCode fingerprints it and so sorts every set it holds, and returns the subsets unsorted in the HashSet's order.
const tossSubsets = (elements: Value[], picks: number, probability: number, random: JavaRandom) => {
  const subsets = new Map<bigint, Value>();
  for (let pick = 0; pick < picks; pick++) {
    const subset = createSet(elements.filter(() => random.nextDouble() < probability));
    markNormalized(subset);
    const fingerprint = getTlcFingerprint([subset]);
    if (!subsets.has(fingerprint)) subsets.set(fingerprint, subset);
  }
  return createEnumeratedSet(
    getHashMapOrder(
      subsets.values(),
      (subset) => getLongHash(getTlcFingerprint([subset])),
      Math.trunc(picks * probability),
    ),
  );
};

// TLC's Randomization asks S for its size at each check, which reads a set such as [S -> {1}] again.
const checkPicks = (
  picks: number,
  name: string,
  set: Value,
  version: TlcVersion,
  charges?: ChargeTable,
) => {
  if (32 - Math.clz32(picks) <= getCardinality(set, version, charges)) return;
  if (picks > 2 ** getCardinality(set, version, charges)) {
    throw createModuleArgumentError(
      "first",
      name,
      `nonnegative integer that is smaller than the subset's size of 2^${getCardinality(set, version, charges)}`,
      picks,
    );
  }
};

export const getRandomSetOfSubsets = (
  args: Value[],
  runtime: CheckerRuntime,
  charges?: ChargeTable,
) => {
  const name = "RandomSetOfSubsets";
  const picks = getCount(getValue(args, 0, name), "first", name);
  const size = getCount(getValue(args, 1, name), "second", name);
  const set = getValue(args, 2, name);
  if (!isTlcEnumerable(set) || !(charges?.isFinite ?? isFiniteSet)(set)) {
    throw createModuleArgumentError("third", name, "finite set", set);
  }
  checkPicks(picks, name, set, runtime.version, charges);
  if (getCardinality(set, runtime.version, charges) < size) {
    throw createModuleArgumentError(
      "second",
      name,
      "nonnegative integer in range 0..Cardinality(S)",
      size,
    );
  }
  const cardinality = getCardinality(set, runtime.version, charges);
  return tossSubsets(
    getSortedFiniteElements(toSetEnumLikeTlc(set)),
    picks,
    cardinality === 0 ? 0 : size / cardinality,
    runtime.getRandom(),
  );
};

// TLC's Java class names the operator RandomSubsetSetProbability in its errors.
export const createRandomSubsetSet = (runtime: CheckerRuntime) =>
  defineOperator("RandomSubsetSet", 3, (args) => {
    const name = "RandomSubsetSetProbability";
    const picks = getCount(getValue(args, 0, name), "first", name);
    const text = getValue(args, 1, name);
    if (typeof text !== "string") {
      throw createModuleArgumentError(
        "second",
        name,
        "string literal representing a probability",
        text,
      );
    }
    const probability = parseJavaDouble(text);
    if (probability === undefined || probability < 0 || probability > 1) {
      throw createModuleArgumentError(
        "second",
        name,
        "string literal does not represent a parsable probability",
        text,
      );
    }
    const set = getValue(args, 2, name);
    if (!isSetValue(set) || isOverriddenSet(set) || !isFiniteSet(set)) {
      throw createModuleArgumentError("third", name, "finite set", set);
    }
    checkPicks(picks, name, set, runtime.version);
    return tossSubsets(
      getSortedFiniteElements(toSetEnumLikeTlc(set)),
      picks,
      probability,
      runtime.getRandom(),
    );
  });

const ALLOCATING_FIRST_KINDS = new Set(["Interval", "FunctionSet", "RecordSet", "ProductSet"]);

export const drawRandomSubset = (
  picks: Value,
  set: Value,
  runtime: CheckerRuntime,
  charges?: ChargeTable,
) => {
  // Deviation from TLC: Randomization#RandomSubset passes a negative count to new ValueVec, which throws a NegativeArraySizeException.
  const count = getCount(picks, "first", "RandomSubset");
  if (!isTlcEnumerable(set) || !(charges?.isFinite ?? isFiniteSet)(set)) {
    throw createModuleArgumentError("second", "RandomSubset", "a finite set", set);
  }
  const factors = getEnumeratedFactors(set, runtime.version);
  if (factors) {
    const size = factors.reduce<number>(
      (total, factor) => total * toFiniteSet(factor).elements.length,
      1,
    );
    if (size > getMaximumSetSize()) {
      throw new TlaEvaluationError(getSetBoundMessage());
    }
  }
  // TLC's getRandomSubset allocates new ValueVec(k) after toSetEnum, or first for an interval or a SetOfFcnsOrRcdsValue, and the JVM refuses an array past 2^31 - 3.
  if (runtime.version === "master" && count > MAXIMUM_JAVA_ARRAY_LENGTH) {
    if (typeof set !== "object" || !ALLOCATING_FIRST_KINDS.has(set.kind)) toFiniteSet(set);
    throw new TlaEvaluationError("Requested array size exceeds VM limit");
  }
  const elements = getRandomSubset(count, set, runtime.getRandom(), runtime.version, charges);
  const subset = createEnumeratedSet(elements);
  const node = charges && getValueNode(charges, set);
  if (charges && node !== undefined) {
    // TLC's SetOfFcnsOrRcdsValue#getRandomSubset charges every draw, also one that repeats an element.
    if (elements.length > 0 && typeof set === "object" && isCartesianProduct(set) && !factors) {
      addCost(charges.costs, node, count);
    }
    charges.values.set(subset, node);
  }
  return subset;
};

export const createRandomizationOperators = (runtime: CheckerRuntime): Builtin[] => [
  overrideWithJava(
    defineBinary("RandomSubset", (picks, set) => drawRandomSubset(picks, set, runtime)),
    RANDOM_SUBSET_SIGNATURE,
  ),
  overrideWithJava(
    defineOperator("RandomSetOfSubsets", 3, (args) => getRandomSetOfSubsets(args, runtime)),
    "public static tlc2.value.impl.Value tlc2.module.Randomization.RandomSetOfSubsets(tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)",
  ),
];
