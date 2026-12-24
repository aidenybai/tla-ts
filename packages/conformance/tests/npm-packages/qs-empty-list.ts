import queryString from "qs";

let tags = ["new"];

export const removeTag = () => {
  tags = [];
};

export const isListKept = () =>
  Array.isArray(queryString.parse(queryString.stringify({ tags })).tags);
