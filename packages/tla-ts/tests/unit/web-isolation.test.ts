import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getUrl = (url: string) => `WebParseUrl(N("${url}"), Empty).url`;
const getList = (headers: Record<string, string>) =>
  `<<${Object.entries(headers)
    .map((header) => `<<N("${header[0]}"), N(${JSON.stringify(header[1])})>>`)
    .join(", ")}>>`;

// https://html.spec.whatwg.org/multipage/browsers.html#obtain-coop
it("reads a response's opener policy", async () => {
  const opener = "cross-origin-opener-policy";
  const embedder = "cross-origin-embedder-policy";
  const cases: readonly (readonly [Record<string, string>, boolean, string])[] = [
    [{}, true, "unsafe-none"],
    [{ [opener]: "same-origin" }, true, "same-origin"],
    [{ [opener]: "same-origin" }, false, "unsafe-none"],
    [{ [opener]: ' same-origin; report-to="main" ' }, true, "same-origin"],
    [{ [opener]: "Same-Origin" }, true, "unsafe-none"],
    [{ [opener]: "same-origin, same-origin" }, true, "unsafe-none"],
    [{ [opener]: '"same-origin"' }, true, "unsafe-none"],
    [{ [opener]: "noopener-allow-popups" }, true, "noopener-allow-popups"],
    [{ [opener]: "same-origin", [embedder]: "require-corp" }, true, "same-origin-plus-COEP"],
    [{ [opener]: "same-origin", [embedder]: "credentialless" }, true, "same-origin-plus-COEP"],
    [{ [opener]: "same-origin", [embedder]: "unsafe-none" }, true, "same-origin"],
    [
      { [opener]: "same-origin-allow-popups", [embedder]: "require-corp" },
      true,
      "same-origin-allow-popups",
    ],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `SealOpener(${getList(entry[0])}, ${String(entry[1]).toUpperCase()}).value = N("${entry[2]}")`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://html.spec.whatwg.org/multipage/browsers.html#check-browsing-context-group-switch-coop-value
it("tells whether a navigation leaves its browsing context group", async () => {
  const own = "https://one.example/";
  const cases: readonly (readonly [boolean, string, string, string, boolean])[] = [
    [false, "unsafe-none", own, "unsafe-none", false],
    [false, "same-origin", own, "same-origin", false],
    [false, "same-origin", "https://two.example/", "same-origin", true],
    [false, "unsafe-none", own, "same-origin", true],
    [false, "unsafe-none", own, "same-origin-allow-popups", true],
    [true, "unsafe-none", own, "same-origin-allow-popups", false],
    [true, "unsafe-none", own, "noopener-allow-popups", false],
    [true, "unsafe-none", own, "same-origin", true],
    [true, "noopener-allow-popups", own, "noopener-allow-popups", true],
    [false, "noopener-allow-popups", own, "noopener-allow-popups", false],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `SealSwitches(${String(entry[0]).toUpperCase()}, [value |-> N("${entry[1]}"), origin |-> ${getUrl(entry[2])}], [value |-> N("${entry[3]}"), origin |-> ${getUrl(own)}])`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[4]).toUpperCase()));
});

// https://fetch.spec.whatwg.org/#cross-origin-resource-policy-internal-check
it("checks a response's resource policy against an embedder policy", async () => {
  const far = "https://two.example/";
  const near = "https://cdn.one.example/";
  const cases: readonly (readonly [string, string, string | undefined, boolean, boolean])[] = [
    ["unsafe-none", far, undefined, false, true],
    ["unsafe-none", far, "same-origin", false, false],
    ["unsafe-none", far, "same-origin", true, true],
    ["unsafe-none", near, "same-site", false, true],
    ["unsafe-none", far, "same-site", false, false],
    ["require-corp", far, undefined, false, false],
    ["require-corp", far, "cross-origin", false, true],
    ["require-corp", far, "Cross-Origin", false, false],
    ["require-corp", near, "same-site", true, true],
    ["credentialless", far, undefined, false, false],
    ["credentialless", far, undefined, true, false],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `SealLets(N("${entry[0]}"), ${getUrl("https://www.one.example/")}, [list |-> ${getList(entry[2] === undefined ? {} : { "cross-origin-resource-policy": entry[2] })}, urls |-> <<${getUrl(entry[1])}>>], ${String(entry[3]).toUpperCase()})`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[4]).toUpperCase()));
});

// https://w3c.github.io/webappsec-cspee/#subsume-policy-algorithm
it("tells whether a frame's policies are as strict as its embedder asks", async () => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ["script-src 'none'", "script-src 'none'", true],
    ["script-src https://a.example", "script-src 'none'", true],
    ["script-src 'none'", "script-src https://a.example", false],
    ["script-src https://a.example https://b.example", "script-src https://b.example", true],
    ["script-src https://a.example", "default-src https://a.example", true],
    ["script-src https://a.example", "img-src https://a.example", false],
    ["script-src https://*.a.example", "script-src https://cdn.a.example", true],
    ["script-src https://a.example", "script-src http://a.example", false],
    ["script-src 'unsafe-inline'", "script-src 'unsafe-inline' 'unsafe-eval'", false],
    ["sandbox allow-scripts allow-forms", "sandbox allow-scripts", true],
    ["sandbox allow-scripts", "sandbox allow-scripts allow-forms", false],
  ];
  const self = getUrl("https://one.example/");
  expect(
    await print(
      cases.map(
        (entry) =>
          `DemandCovers(DemandPolicy(N("${entry[0]}")), ${self}, <<DemandPolicy(N("${entry[1]}"))>>, ${self})`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[2]).toUpperCase()));
});

// https://drafts.csswg.org/css-viewport/#segments
it("divides a viewport where a display folds", async () => {
  const getSpans = (creases: string) =>
    `[i \\in DOMAIN CreaseSpans(${creases}, TRUE, NumFromInt(800)) |-> [k \\in 1..2 |-> NumToString(CreaseSpans(${creases}, TRUE, NumFromInt(800))[i][k])]]`;
  const getCrease = (start: number, length: number, isTall = "TRUE") =>
    `[isTall |-> ${isTall}, at |-> NumFromInt(${start}), length |-> NumFromInt(${length})]`;
  const cases: readonly (readonly [string, readonly (readonly [number, number])[]])[] = [
    ["<<>>", [[0, 800]]],
    [
      `<<${getCrease(390, 20)}>>`,
      [
        [0, 390],
        [410, 800],
      ],
    ],
    [`<<${getCrease(390, 20, "FALSE")}>>`, [[0, 800]]],
    [
      `<<${getCrease(600, 0)}, ${getCrease(200, 10)}>>`,
      [
        [0, 200],
        [210, 600],
        [600, 800],
      ],
    ],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `${getSpans(entry[0])} = <<${entry[1].map((span) => `<<N("${span[0]}"), N("${span[1]}")>>`).join(", ")}>>`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});
