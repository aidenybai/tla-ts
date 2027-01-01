import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const REGISTRATIONS = ["", "docs/", "docs/api", "gone/"]
  .map(
    (scope) =>
      `[key |-> <<1>>, scope |-> N("https://example.com/${scope}"), isIn |-> ${scope === "gone/" ? "FALSE" : "TRUE"}]`,
  )
  .join(", ");

const STATE = `[
  realms |-> <<[intrinsics |-> [WebAgent |-> 1]]>>,
  objs |-> HeapOf(<<[slots |-> [serving |-> [regs |-> <<${REGISTRATIONS}>>] @@ ServeStart]]>>)
]`;

// https://w3c.github.io/ServiceWorker/#scope-match-algorithm
it("matches a client with the registration of the longest scope", async () => {
  const cases: readonly (readonly [string, string, number])[] = [
    ["<<1>>", "docs/api/list", 3],
    ["<<1>>", "docs/guide", 2],
    ["<<1>>", "about", 1],
    ["<<1>>", "gone/page", 1],
    ["<<2>>", "docs/guide", 0],
  ];
  expect(
    await print(
      cases.map(
        (entry) => `ServeMatch(${STATE}, ${entry[0]}, N("https://example.com/${entry[1]}"))`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[2])));
});

const nest = (depth: number): string =>
  depth === 0 ? '[requestMethod |-> N("GET")]' : `[none |-> ${nest(depth - 1)}]`;

// https://w3c.github.io/ServiceWorker/#check-router-registration-limit-algorithm
it("limits a router's conditions to 1,023 of at most ten levels", async () => {
  const count = (condition: string) =>
    `ServeCount(${condition}, [count |-> 1024, isOver |-> FALSE], 10).isOver`;
  const getAny = (length: number) => `[any |-> [i \\in 1..${length} |-> ${nest(0)}]]`;
  expect(
    await print([count(nest(9)), count(nest(10)), count(getAny(1022)), count(getAny(1023))], {
      isNative: true,
    }),
  ).toEqual(["FALSE", "TRUE", "FALSE", "TRUE"]);
});
