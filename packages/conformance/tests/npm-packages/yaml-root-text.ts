import { parse, stringify } from "yaml";

let saved = "";

export const save = (text: "a" | " a\n" | "a\nb\n") => {
  saved = text;
};

export const isTextKept = () => parse(stringify(saved)) === saved;
