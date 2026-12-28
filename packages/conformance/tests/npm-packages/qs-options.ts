import queryString, { parse, stringify } from "qs";

interface Formats {
  default: string;
  formatters: { RFC1738: (value: string) => string };
}

type ArrayFormat = "indices" | "brackets" | "repeat" | "comma";

const formats: Formats = Reflect.get(queryString, "formats");
let list: string[] = ["a"];
let arrayFormat: ArrayFormat = "indices";
let isDotted = false;
let isPlus = false;

export const setList = (length: 1 | 2 | 3, value: "a" | "x y" | "é&") => {
  list = Array.from({ length }, (_value, index) => `${value}${index}`);
};

export const setFormat = (next: ArrayFormat) => {
  arrayFormat = next;
};

export const setDots = (isNextDotted: boolean) => {
  isDotted = isNextDotted;
};

export const setPlus = (isNextPlus: boolean) => {
  isPlus = isNextPlus;
};

const write = () =>
  stringify(
    { page: { size: "2" }, list },
    {
      arrayFormat,
      allowDots: isDotted,
      format: isPlus ? "RFC1738" : "RFC3986",
      commaRoundTrip: true,
      addQueryPrefix: true,
    },
  );

export const isListKept = () => {
  const read = parse(write(), {
    allowDots: isDotted,
    comma: arrayFormat === "comma",
    ignoreQueryPrefix: true,
  }).list;
  return Array.isArray(read) ? read.join("|") === list.join("|") : read === list[0];
};

export const isPageKept = () =>
  write().startsWith(isDotted ? "?page.size=2&" : "?page%5Bsize%5D=2&");

export const isSpaceFormatted = () => !write().includes(isPlus ? "%20" : "+");

export const isEveryFormatExported = () =>
  formats.default === "RFC3986" &&
  formats.formatters.RFC1738("a%20b") === "a+b" &&
  queryString.parse === parse &&
  queryString.stringify === stringify;
