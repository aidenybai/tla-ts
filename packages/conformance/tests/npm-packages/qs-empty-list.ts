import qs from "qs";

let tags = ["new"];

export const removeTag = () => {
  tags = [];
};

export const isListKept = () => Array.isArray(qs.parse(qs.stringify({ tags })).tags);
