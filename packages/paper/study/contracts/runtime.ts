const isObject = (value) =>
  typeof value === "object" && value !== null && !(value instanceof Error);

const isEqual = (left, right) => {
  if (!isObject(left) || !isObject(right)) return Object.is(left, right) || left === right;
  const keys = Object.keys(left);
  return (
    Array.isArray(left) === Array.isArray(right) &&
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && isEqual(left[key], right[key]))
  );
};

export const TLA = {
  contract: (subject, rule) => ({ subject, rule }),
  domain: (value) => Object.keys(value),
  eq: isEqual,
  eventually: () => true,
  forall: (values, test) => values.every(test),
  leadsTo: () => true,
  loopInvariant: () => undefined,
  WF: () => true,
};
