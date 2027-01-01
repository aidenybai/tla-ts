import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const STORED = `[
  request |-> [url |-> WebParseUrl(N("https://example.com/a?x#one"), Empty).url],
  list |-> <<<<N("Accept"), N("text/css")>>>>,
  answer |-> <<<<N("Vary"), N("ACCEPT , Origin")>>>>
]`;

// https://w3c.github.io/ServiceWorker/#request-matches-cached-item-algorithm
it("matches a request with a cached one as the Service Workers standard does", async () => {
  const same = '<<<<N("accept"), N("text/css")>>>>';
  const cases: readonly (readonly [string, string, string, boolean])[] = [
    ["https://example.com/a?x#two", same, "CacheExact", true],
    ["https://example.com/a", same, "CacheExact", false],
    ["https://example.com/a", same, "[isAnySearch |-> TRUE, isAnyVary |-> FALSE]", true],
    ["https://example.com/b", same, "[isAnySearch |-> TRUE, isAnyVary |-> TRUE]", false],
    ["https://example.com/a?x", "<<>>", "CacheExact", false],
    ["https://example.com/a?x", "<<>>", "[isAnySearch |-> FALSE, isAnyVary |-> TRUE]", true],
    [
      "https://example.com/a?x",
      '<<<<N("Accept"), N("text/css")>>, <<N("Origin"), N("null")>>>>',
      "CacheExact",
      false,
    ],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `CacheMatches(WebParseUrl(N(${JSON.stringify(entry[0])}), Empty).url, ${entry[1]}, ${STORED}, ${entry[2]})`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => (entry[3] ? "TRUE" : "FALSE")));
});
