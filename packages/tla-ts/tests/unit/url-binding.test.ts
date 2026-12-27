import { inspect } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { URL_BINDING, URL_BINDING_PRIMORDIALS } from "../../src/typescript/spec/url-binding";
// The inputs of urltestdata.json and setters_tests.json in web-platform-tests.
import inputs from "../fixtures/whatwg-url/inputs.json";

interface Binding {
  urlComponents: readonly number[] | undefined;
  parse: (input: string, base: string | undefined, isThrowing: boolean) => string | undefined;
  canParse: (input: string, base?: string) => boolean;
  update: (href: string, action: number, value: string) => string | false;
  pathToFileURL: (path: string, isWindows: boolean, host?: string) => string;
  domainToASCII: (domain: string) => string;
  domainToUnicode: (domain: string) => string;
}

const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const PRIMORDIALS = new Map<string, unknown>([
  ["ArrayPrototypeIndexOf", uncurryThis(Array.prototype.indexOf)],
  ["NumberPrototypeToString", uncurryThis(Number.prototype.toString)],
  ["ObjectDefineProperty", Object.defineProperty],
  ["ReflectConstruct", Reflect.construct],
  ["RegExpPrototypeExec", uncurryThis(RegExp.prototype.exec)],
  ["StringFromCharCode", String.fromCharCode],
  ["StringPrototypeCharCodeAt", uncurryThis(String.prototype.charCodeAt)],
  ["StringPrototypeEndsWith", uncurryThis(String.prototype.endsWith)],
  ["StringPrototypeIndexOf", uncurryThis(String.prototype.indexOf)],
  ["StringPrototypeLastIndexOf", uncurryThis(String.prototype.lastIndexOf)],
  ["StringPrototypeSlice", uncurryThis(String.prototype.slice)],
  ["StringPrototypeSplit", uncurryThis(String.prototype.split)],
  ["StringPrototypeStartsWith", uncurryThis(String.prototype.startsWith)],
  ["StringPrototypeToLowerCase", uncurryThis(String.prototype.toLowerCase)],
  ["StringPrototypeToWellFormed", uncurryThis(String.prototype.toWellFormed)],
  ["encodeURIComponent", encodeURIComponent],
]);
const STOP = "stops at ";
const binding: Binding = new Function(
  "unmodeled",
  ...URL_BINDING_PRIMORDIALS,
  `${URL_BINDING}\nreturn urlBinding;`,
)(
  (name: string) => {
    throw new Error(STOP + name);
  },
  ...URL_BINDING_PRIMORDIALS.map((name) => PRIMORDIALS.get(name)),
);

const getOutcome = (use: () => unknown) => {
  try {
    return use();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return error.message.startsWith(STOP) ? error.message : { ...error, message: error.message };
  }
};
const COMPONENTS = [
  "protocol_end",
  "username_end",
  "host_start",
  "host_end",
  "port",
  "pathname_start",
  "search_start",
  "hash_start",
  "scheme_type",
];
const getNodeUrl = (url: URL) => {
  const text = inspect(url, { showHidden: true });
  const context = text.slice(text.indexOf("Symbol(context)"));
  return [
    url.href,
    COMPONENTS.map((name) => Number(new RegExp(`${name}: (\\d+)`).exec(context)?.[1])),
  ];
};
const getPortedUrl = (href: string | false | undefined) => [href, binding.urlComponents];
const UPDATES = [
  "protocol",
  "host",
  "hostname",
  "port",
  "username",
  "password",
  "pathname",
  "search",
  "hash",
  "href",
];

describe("the port of internalBinding('url')", () => {
  it("parses the inputs of web-platform-tests as Node does", () => {
    const stopped = inputs.parse.filter(([input, base]) => {
      const text = String(input);
      const parent = base ?? undefined;
      const ported = getOutcome(() => getPortedUrl(binding.parse(text, parent, true)));
      if (typeof ported === "string") return true;
      expect([ported, binding.canParse(text, parent)], JSON.stringify([input, base])).toEqual([
        getOutcome(() => getNodeUrl(new URL(text, parent))),
        URL.canParse(text, parent),
      ]);
      return false;
    });
    expect(stopped).toHaveLength(32);
  });

  it("sets the parts of web-platform-tests as Node does", () => {
    const stopped = inputs.set.filter(([property, href, value]) => {
      const start = binding.parse(href, undefined, true) ?? "";
      const old = binding.urlComponents;
      const ported = getOutcome(() =>
        getPortedUrl(binding.update(start, UPDATES.indexOf(property), value)),
      );
      if (typeof ported === "string") return true;
      const url = new URL(href);
      const node = getOutcome(() => {
        Reflect.set(url, property, value);
        return getNodeUrl(url);
      });
      const isUnchanged = Array.isArray(ported) && ported[0] === false;
      const isRejected = property === "href" && isUnchanged;
      expect(
        isRejected ? isRejected : isUnchanged ? [start, old] : ported,
        JSON.stringify([property, href, value]),
      ).toEqual(isRejected ? !URL.canParse(value) : node);
      return false;
    });
    expect(stopped).toHaveLength(7);
  });
});
