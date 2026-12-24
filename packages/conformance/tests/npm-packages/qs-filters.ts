import qs from "qs";

let query = qs.parse("");

export const setFilter = (key: "a" | "b[c]" | "d[]", value: "1" | "x y" | "é&") => {
  query = qs.parse(`${key}=${encodeURIComponent(value)}`);
};

export const isQueryKept = () => {
  const text = qs.stringify(query);
  return qs.stringify(qs.parse(text)) === text;
};
