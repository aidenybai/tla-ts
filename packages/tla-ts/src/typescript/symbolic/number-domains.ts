import { Symbolic, type JsValue } from "./values";

const GROWTH = /^(?:\)* [+-] \d+)*$/;

const getGrowth = (name: string, value: JsValue) => {
  const text =
    value instanceof Symbolic && value.type === "number"
      ? value.value.text.replace(/^\(+/, "")
      : "";
  const added = text.slice(name.length);
  if (!text.startsWith(name) || !GROWTH.test(added)) return undefined;
  return [...added.matchAll(/([+-]) (\d+)/g)].reduce(
    (sum, match) => sum + Number(`${match[1]}${match[2]}`),
    0,
  );
};

/** Finds the numbers that a variable of the state can hold, from the one that it starts with and the ones that the steps write. */
export const findNumberDomain = (
  name: string,
  start: JsValue,
  written: readonly JsValue[],
): string | undefined => {
  const values = [start, ...written];
  if (values.every((value) => typeof value === "number")) {
    return `{${[...new Set(values.map((value) => BigInt(value)))].join(", ")}}`;
  }
  const isNatural = values.every(
    (value) => (typeof value === "number" ? value : (getGrowth(name, value) ?? -1)) >= 0,
  );
  return isNatural ? "Nat" : undefined;
};
