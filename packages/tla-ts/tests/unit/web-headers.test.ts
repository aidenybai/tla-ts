import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getUnits = (text: string) => `N("${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}")`;

const getEqualities = (cases: readonly (readonly [string, string])[]) =>
  cases.map((entry) => `${entry[0]} = ${entry[1]}`);

const getMember = (kind: string, value: string, parameters = "<<>>") =>
  `[kind |-> "${kind}", v |-> ${value}, parameters |-> ${parameters}]`;

const getMembers = (header: string) =>
  `LET list == FieldList(${getUnits(header)}) IN IF list = Absent THEN Absent ELSE [i \\in DOMAIN list |-> [kind |-> list[i].kind, v |-> list[i].v, parameters |-> [k \\in DOMAIN list[i].parameters |-> <<list[i].parameters[k][1], list[i].parameters[k][2].v>>]]]`;

// https://www.rfc-editor.org/rfc/rfc9651#section-4.2.1
it("reads lists of structured fields", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ['"a", b', `<<${getMember("string", 'N("a")')}, ${getMember("token", 'N("b")')}>>`],
    [
      "a;q=1;r",
      `<<${getMember("token", 'N("a")', '<<<<N("q"), N("1")>>, <<N("r"), N("1")>>>>')}>>`,
    ],
    [
      "-1, 2.5, ?0",
      `<<${getMember("integer", 'N("-1")')}, ${getMember("decimal", 'N("2.5")')}, ${getMember("boolean", 'N("0")')}>>`,
    ],
    ["a,", "Absent"],
    ['"a', "Absent"],
    ["1.", "Absent"],
    ["(a", "Absent"],
    ["a b", "Absent"],
  ];
  expect(
    await print(
      getEqualities(cases.map((entry) => [`(${getMembers(entry[0])})`, entry[1]] as const)),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://www.rfc-editor.org/rfc/rfc8288#appendix-B.2
it("reads the links of a Link header", async () => {
  const cases: readonly (readonly [string, string])[] = [
    [
      "</a>; rel=preload; as=style",
      '<<[target |-> N("/a"), list |-> <<<<N("rel"), N("preload")>>, <<N("as"), N("style")>>>>]>>',
    ],
    [
      '</a>;REL="a, b;c" , <b>',
      '<<[target |-> N("/a"), list |-> <<<<N("rel"), N("a, b;c")>>>>], [target |-> N("b"), list |-> <<>>]>>',
    ],
    ["</a>;crossorigin", '<<[target |-> N("/a"), list |-> <<<<N("crossorigin"), <<>>>>>>]>>'],
    ['</a>;title="a\\"b"', '<<[target |-> N("/a"), list |-> <<<<N("title"), <<97, 34, 98>>>>>>]>>'],
    ["/a; rel=preload", "<<>>"],
    ["</a", "<<>>"],
  ];
  expect(
    await print(
      getEqualities(
        cases.map((entry) => [`PrimeLinks(${getUnits(entry[0])}, 1, <<>>)`, entry[1]] as const),
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://html.spec.whatwg.org/multipage/links.html#match-preload-type
it("matches a preload's type with its destination", async () => {
  const cases: readonly (readonly [string, string, string])[] = [
    ["", "style", "TRUE"],
    ["text/css", "style", "TRUE"],
    ["text/css", "script", "FALSE"],
    ["text/javascript", "script", "TRUE"],
    ["image/png", "image", "TRUE"],
    ["font/woff2", "font", "TRUE"],
    ["text/vtt", "track", "TRUE"],
    ["no type", "fetch", "TRUE"],
    ["no type", "image", "FALSE"],
  ];
  expect(
    await print(
      cases.map((entry) => `PrimeFits(${getUnits(entry[0])}, ${getUnits(entry[1])})`),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[2]));
});

// https://fetch.spec.whatwg.org/#should-response-to-request-be-blocked-due-to-nosniff?
it("blocks scripts and style sheets of a wrong type", async () => {
  const cases: readonly (readonly [string, string, boolean, string])[] = [
    ["script", "image/png", false, "TRUE"],
    ["script", "text/csv", false, "TRUE"],
    ["script", "text/plain", false, "FALSE"],
    ["script", "text/plain", true, "TRUE"],
    ["script", "text/javascript", true, "FALSE"],
    ["style", "text/plain", false, "FALSE"],
    ["style", "text/plain", true, "TRUE"],
    ["style", "text/css", true, "FALSE"],
    ["image", "text/plain", true, "FALSE"],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `NetIsSpurned(${getUnits(entry[0])}, <<<<N("Content-Type"), ${getUnits(entry[1])}>>${entry[2] ? ', <<N("X-Content-Type-Options"), N("NoSniff, x")>>' : ""}>>)`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[3]));
});

// https://www.rfc-editor.org/rfc/rfc9651#section-4.2.2
it("reads dictionaries of structured fields", async () => {
  const getEntry = (header: string, key: string) =>
    `(LET fields == FieldDictionary(${getUnits(header)}) IN IF fields = Absent THEN <<"bad">> ELSE LET one == FieldEntry(fields, ${getUnits(key)}) IN IF one = Absent THEN <<"none">> ELSE <<one.kind, one.v>>)`;
  const cases: readonly (readonly [string, string])[] = [
    [getEntry("a=1, b=x", "b"), '<<"token", N("x")>>'],
    [getEntry("a=1, a=2", "a"), '<<"integer", N("2")>>'],
    [getEntry("a, b=1", "a"), '<<"boolean", N("1")>>'],
    [getEntry("a=1", "b"), '<<"none">>'],
    [getEntry("a=1,", "a"), '<<"bad">>'],
    [getEntry("A=1", "a"), '<<"bad">>'],
  ];
  expect(await print(getEqualities(cases), { isNative: true })).toEqual(cases.map(() => "TRUE"));
});

// https://w3c.github.io/webappsec-subresource-integrity/#parse-integrity-policy-headers
it("reads integrity policies", async () => {
  const getPolicy = (destinations: string, endpoints: string) =>
    `<<[destinations |-> ${destinations}, endpoints |-> ${endpoints}, isEnforced |-> TRUE]>>`;
  const cases: readonly (readonly [string, string])[] = [
    ["blocked-destinations=(script)", getPolicy('{N("script")}', "<<>>")],
    [
      "blocked-destinations=(script style), endpoints=(one two)",
      getPolicy('{N("script"), N("style")}', '<<N("one"), N("two")>>'),
    ],
    ["blocked-destinations=(script), sources=(inline)", getPolicy('{N("script")}', "<<>>")],
    ["blocked-destinations=(script), sources=(other)", "<<>>"],
    ["blocked-destinations=(image)", "<<>>"],
    ["blocked-destinations=script", "<<>>"],
    ["sources=(inline)", "<<>>"],
    ["blocked-destinations=(script", "<<>>"],
  ];
  expect(
    await print(
      getEqualities(
        cases.map((entry) => [`VowRead(${getUnits(entry[0])}, TRUE)`, entry[1]] as const),
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://wicg.github.io/local-network-access/#ip-address-space-heading
it("knows the address space of a server", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["http://127.0.0.1/", "1"],
    ["http://0.0.0.0/", "1"],
    ["http://[::1]/", "1"],
    ["http://[::ffff:127.0.0.1]/", "1"],
    ["http://a.localhost/", "1"],
    ["http://10.1.2.3/", "2"],
    ["http://172.16.0.1/", "2"],
    ["http://172.32.0.1/", "3"],
    ["http://192.168.0.1/", "2"],
    ["http://169.254.0.1/", "2"],
    ["http://[fd00::1]/", "2"],
    ["http://[fe80::1]/", "2"],
    ["http://printer.local/", "2"],
    ["http://8.8.8.8/", "3"],
    ["http://[2606:4700::1]/", "3"],
    ["https://example.com/", "3"],
  ];
  expect(
    await print(
      cases.map((entry) => `LanSpace(WebParseUrl(${getUnits(entry[0])}, Empty).url)`),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[1]));
});

// https://wicg.github.io/connection-allowlists/
it("reads connection allowlists", async () => {
  const getList = (items: string, isTurning: string, group = "Absent") =>
    `[items |-> ${items}, group |-> ${group}, isEnforced |-> TRUE, isTurning |-> ${isTurning}, isCalling |-> FALSE]`;
  const cases: readonly (readonly [string, string])[] = [
    [
      '("https://a.test/*" response-origin)',
      getList('<<N("https://a.test/*"), N("here")>>', "FALSE"),
    ],
    ["()", getList("<<>>", "FALSE")],
    ["();redirects=allow;report-to=one", getList("<<>>", "TRUE", 'N("one")')],
    ["();redirects=block", getList("<<>>", "FALSE")],
    ["(other)", getList("<<>>", "FALSE")],
    ['"https://a.test/*"', "Absent"],
    ["(", "Absent"],
  ];
  expect(
    await print(
      getEqualities(
        cases.map(
          (entry) => [`ReachRead(${getUnits(entry[0])}, N("here"), TRUE)`, entry[1]] as const,
        ),
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});
