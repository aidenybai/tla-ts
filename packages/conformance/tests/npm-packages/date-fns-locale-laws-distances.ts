import type { FormatDistanceToken } from "date-fns";
import { TLA } from "tla";
import {
  dayFirst,
  dotted,
  listNames,
  locales,
  monthFirst,
  slashed,
  yearFirst,
} from "./date-fns-locales";

type Name = keyof typeof locales;
type Token = Exclude<FormatDistanceToken, "halfAMinute">;
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type Eastern = "be" | "beTarask" | "lv" | "pl" | "ru" | "uk";
type Southern = "bs" | "hr" | "sr" | "srLatn";
type Slavic = Eastern | Southern;
type Late =
  | "ar"
  | "arDZ"
  | "arEG"
  | "arMA"
  | "arSA"
  | "arTN"
  | "ca"
  | "cs"
  | "cy"
  | "gd"
  | "he"
  | "mt"
  | "nn"
  | "sk"
  | "sv";
const TOKENS: readonly Token[] = [
  "lessThanXSeconds",
  "xSeconds",
  "lessThanXMinutes",
  "xMinutes",
  "aboutXHours",
  "xHours",
  "xDays",
  "aboutXWeeks",
  "xWeeks",
  "aboutXMonths",
  "xMonths",
  "aboutXYears",
  "xYears",
  "overXYears",
  "almostXYears",
];
const SUFFIXES = [
  undefined,
  { addSuffix: true, comparison: 1 },
  { addSuffix: true, comparison: -1 },
] as const;
const EASTERN: readonly Eastern[] = ["be", "beTarask", "lv", "pl", "ru", "uk"];
const SOUTHERN: readonly Southern[] = ["bs", "hr", "sr", "srLatn"];
const LATE: readonly Late[] = [
  "ar",
  "arDZ",
  "arEG",
  "arMA",
  "arSA",
  "arTN",
  "ca",
  "cs",
  "cy",
  "gd",
  "he",
  "mt",
  "nn",
  "sk",
  "sv",
];
const OTHERS: readonly Name[] = [...EASTERN, ...SOUTHERN, ...LATE, "bn", "hi", "lb", "lt", "sl"];
const NUMERALS = { bn: "০১২৩৪৫৬৭৮৯", hi: "०१२३४५६७८९" };
const writeNumerals = (name: "bn" | "hi", count: number) =>
  String(count).replace(/\d/g, (digit) => NUMERALS[name][Number(digit)]);
const isWritten = (name: Name, token: Token) => name !== "kn" || !token.endsWith("Weeks");
const isWrittenLike = (name: Name, token: Token, count: number, like: number) => {
  const write = locales[name].formatDistance;
  return SUFFIXES.every(
    (options) =>
      write(token, count, options) ===
      write(token, like, options).replace(String(like), String(count)),
  );
};

const isSlavic = (name: Slavic, token: Token, count: number) => {
  if (count < 2) return true;
  const rest = count % 100;
  const last = rest > 10 && rest < 15 ? 0 : count % 10;
  return isWrittenLike(name, token, count, last === 1 ? 21 : last > 1 && last < 5 ? 22 : 25);
};

TLA.forall(
  listNames(slashed),
  TOKENS,
  TLA.values(2, 9, 11, 21, 100),
  (name: keyof typeof slashed, token: Token, count: number) =>
    count < 2 ||
    OTHERS.includes(name) ||
    !isWritten(name, token) ||
    isWrittenLike(name, token, count, 25),
);

TLA.forall(
  listNames(dayFirst),
  TOKENS,
  TLA.values(2, 9, 11, 21, 100),
  (name: keyof typeof dayFirst, token: Token, count: number) =>
    count < 2 ||
    OTHERS.includes(name) ||
    !isWritten(name, token) ||
    isWrittenLike(name, token, count, 25),
);

TLA.forall(
  listNames(dotted),
  TOKENS,
  TLA.values(2, 9, 11, 21, 100),
  (name: keyof typeof dotted, token: Token, count: number) =>
    count < 2 ||
    OTHERS.includes(name) ||
    !isWritten(name, token) ||
    isWrittenLike(name, token, count, 25),
);

TLA.forall(
  listNames(monthFirst),
  TOKENS,
  TLA.values(2, 9, 11, 21, 100),
  (name: keyof typeof monthFirst, token: Token, count: number) =>
    count < 2 ||
    OTHERS.includes(name) ||
    !isWritten(name, token) ||
    isWrittenLike(name, token, count, 25),
);

TLA.forall(
  listNames(yearFirst),
  TOKENS,
  TLA.values(2, 9, 11, 21, 100),
  (name: keyof typeof yearFirst, token: Token, count: number) =>
    count < 2 ||
    OTHERS.includes(name) ||
    !isWritten(name, token) ||
    isWrittenLike(name, token, count, 25),
);

TLA.forall(
  LATE,
  TOKENS,
  TLA.values(21, 22, 100, 101),
  (name: Late, token: Token, count: number) => count < 21 || isWrittenLike(name, token, count, 25),
);

TLA.forall(
  EASTERN,
  TOKENS,
  TLA.values(2, 5, 11, 14, 21, 24, 100, 111),
  (name: Eastern, token: Token, count: number) => isSlavic(name, token, count),
);

TLA.forall(
  TOKENS,
  TLA.values(2, 5, 11, 14, 21, 24, 100, 111, 999),
  (token: Token, count: number) => count >= 1_000 || isSlavic("bs", token, count),
);

TLA.forall(
  TOKENS,
  TLA.values(2, 5, 11, 14, 21, 24, 100, 111, 999),
  (token: Token, count: number) => count >= 1_000 || isSlavic("hr", token, count),
);

TLA.forall(
  TOKENS,
  TLA.values(2, 5, 11, 14, 21, 24, 100, 111, 999),
  (token: Token, count: number) => count >= 1_000 || isSlavic("sr", token, count),
);

TLA.forall(
  TOKENS,
  TLA.values(2, 5, 11, 14, 21, 24, 100, 111, 999),
  (token: Token, count: number) => count >= 1_000 || isSlavic("srLatn", token, count),
);

TLA.forall(TOKENS, TLA.values(2, 3, 5, 100, 101, 104), (token: Token, count: number) => {
  if (count < 2) return true;
  const rest = count % 100;
  return isWrittenLike(
    "sl",
    token,
    count,
    rest === 1 || rest === 2 ? 100 + rest : rest === 3 || rest === 4 ? 103 : 105,
  );
});

TLA.forall(TOKENS, TLA.values(2, 10, 11, 19, 21, 30, 111), (token: Token, count: number) => {
  if (count < 2) return true;
  const isMany = count % 10 === 0 || (count > 10 && count < 20);
  return isWrittenLike("lt", token, count, isMany ? 20 : 25);
});

TLA.forall(TOKENS, TLA.values(2, 4, 40, 99), (token: Token, count: number) => {
  if (count < 2 || count >= 100) return true;
  const last = count % 10;
  const isShort = (last > 3 && last < 8) || (last === 0 && count >= 40 && count < 80);
  return isWrittenLike("lb", token, count, isShort ? 24 : 22);
});

TLA.forall(
  TLA.values("bn", "hi"),
  TLA.values(0, 1, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (name: "bn" | "hi", tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    const write = locales[name].formatDistance;
    return (
      count < 2 ||
      TOKENS.every(
        (token) =>
          write(token, count) ===
          write(token, 25).replace(writeNumerals(name, 25), writeNumerals(name, count)),
      )
    );
  },
);

TLA.forall(
  listNames(locales),
  [...TOKENS, "halfAMinute"],
  (name: Name, token: FormatDistanceToken) => {
    if (name === "kn" && token.endsWith("Weeks")) return true;
    return SUFFIXES.every((options) => {
      const text = locales[name].formatDistance(token, 1, options);
      return text !== "" && !/\{\{|undefined/.test(text);
    });
  },
);
