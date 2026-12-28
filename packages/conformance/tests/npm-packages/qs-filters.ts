import queryString from "qs";

let query = queryString.parse("");

export const setFilter = (key: "a" | "b[c]" | "d[]", value: "1" | "x y" | "é&") => {
  query = queryString.parse(`${key}=${encodeURIComponent(value)}`);
};

export const isQueryKept = () => {
  const text = queryString.stringify(query);
  return queryString.stringify(queryString.parse(text)) === text;
};
