import {
  MAX,
  NIL,
  parse,
  stringify,
  v1,
  v1ToV6,
  v3,
  v4,
  v5,
  v6,
  v6ToV1,
  v7,
  validate,
  version,
} from "uuid";

const RANDOM = Uint8Array.of(
  145,
  86,
  190,
  196,
  251,
  193,
  234,
  113,
  180,
  239,
  225,
  103,
  28,
  88,
  54,
  197,
);
const TIMED = {
  msecs: Date.UTC(2024, 0, 2),
  nsecs: 5,
  seq: 7,
  clockseq: 4660,
  node: Uint8Array.of(1, 35, 69, 103, 137, 171),
  random: RANDOM,
};

type Kind = "nil" | "max" | "v1" | "v3" | "v4" | "v5" | "v6" | "v7";

let id: string = NIL;
let expected = 0;

const create = (kind: Kind, name: string) => {
  switch (kind) {
    case "nil":
      return NIL;
    case "max":
      return MAX;
    case "v1":
      return v1(TIMED);
    case "v3":
      return v3(name, v3.DNS);
    case "v4":
      return v4({ random: RANDOM });
    case "v5":
      return v5(name, v5.URL);
    case "v6":
      return v6(TIMED);
    case "v7":
      return v7(TIMED);
  }
};

export const generate = (kind: Kind, name: "" | "a" | "é") => {
  id = create(kind, name);
  expected = kind === "nil" ? 0 : kind === "max" ? 15 : Number(kind.slice(1));
};

export const convert = () => {
  if (version(id) === 1) {
    id = v1ToV6(id);
    expected = 6;
  } else if (version(id) === 6) {
    id = v6ToV1(id);
    expected = 1;
  }
};

export const isValid = () => validate(id) && !validate(id.slice(1));

export const hasExpectedVersion = () => version(id) === expected;

export const doesParsingRoundTrip = () => stringify(parse(id)) === id && parse(id).length === 16;

export const doesConversionRoundTrip = () =>
  (version(id) !== 1 || v6ToV1(v1ToV6(id)) === id) &&
  (version(id) !== 6 || v1ToV6(v6ToV1(id)) === id);
