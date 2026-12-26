const reverseRange = (values: Int32Array, start: number, end: number) => {
  for (let left = start, right = end - 1; left < right; left++, right--) {
    const value = values[left];
    values[left] = values[right];
    values[right] = value;
  }
};

export const advancePermutation = (order: Int32Array, start: number, end: number) => {
  let pivot = end - 2;
  while (pivot >= start && order[pivot] > order[pivot + 1]) pivot--;
  if (pivot < start) {
    reverseRange(order, start, end);
    return false;
  }
  let successor = end - 1;
  while (order[successor] < order[pivot]) successor--;
  const atom = order[pivot];
  order[pivot] = order[successor];
  order[successor] = atom;
  reverseRange(order, pivot + 1, end);
  return true;
};

export const getOrbits = (moved: number[] | Int32Array, tables: (number[] | Int32Array)[]) => {
  const roots = Int32Array.from({ length: Math.max(0, ...moved) + 1 }, (_value, atom) => atom);
  const findRoot = (atom: number): number =>
    roots[atom] === atom ? atom : (roots[atom] = findRoot(roots[atom]));
  for (const table of tables) {
    for (let position = 0; position < table.length; position++) {
      const atom = table[position];
      roots[findRoot(atom)] = findRoot(moved[position]);
    }
  }
  return [...Map.groupBy(moved.keys(), (position) => findRoot(moved[position])).values()];
};

export const countOrbitPermutations = (orbits: number[][]) =>
  orbits.reduce(
    (product, orbit) =>
      orbit.reduce((factorial, _value, index) => factorial * (index + 1), product),
    1,
  );
