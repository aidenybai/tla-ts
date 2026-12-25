import camelCase from "lodash-es/camelCase.js";

let phrase = "";

export const setPhrase = (value: "foo bar" | "--Foo-Bar--" | "__FOO_BAR__" | "fooBar") => {
  phrase = value;
};

export const isEverySpellingTheSame = () => phrase === "" || camelCase(phrase) === "fooBar";

export const isIdempotent = () => camelCase(camelCase(phrase)) === camelCase(phrase);
