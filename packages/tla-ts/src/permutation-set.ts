import { TlaArrayLimitError } from "./errors";
import { advancePermutation } from "./permutation";
import { createNormalizedSet, MAXIMUM_ARRAY_LENGTH, type Value } from "./values";

export const createPermutationSet = (
  elements: Value[],
  createPermutation: (domain: Value[], range: Value[]) => Value,
): Value => {
  let count = 1;
  for (let size = 2; size <= elements.length; size++) count *= size;
  if (count > MAXIMUM_ARRAY_LENGTH) throw new TlaArrayLimitError(count, MAXIMUM_ARRAY_LENGTH);
  const domain = Array.from(elements);
  const order = new Int32Array(domain.length);
  for (let index = 0; index < order.length; index++) order[index] = index;
  const functions: Value[] = [];
  functions.length = count;
  let position = 0;
  do {
    const range: Value[] = [];
    range.length = domain.length;
    for (let index = 0; index < order.length; index++) range[index] = domain[order[index]];
    functions[position++] = createPermutation(domain, range);
  } while (advancePermutation(order, 0, order.length));
  return domain.length === 0
    ? createNormalizedSet(functions)
    : { kind: "MixedSet", elements: functions };
};
