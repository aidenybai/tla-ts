import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getKinds = (subset: string, content: string) =>
  `LET read == XmlEvents(N("<!DOCTYPE r [${subset}]><r>${content}</r>"), <<>>) IN <<read.ok, [i \\in DOMAIN read.events |-> IF read.events[i].k = "text" THEN read.events[i].text ELSE read.events[i].k]>>`;

const CASES: readonly (readonly [string, string, string])[] = [
  [
    "<!ENTITY a '1<b>2</b>3'>",
    "0&a;4",
    '<<TRUE, <<"type", "open", N("01"), "open", N("2"), "close", N("34"), "close">>>>',
  ],
  [
    "<!ENTITY a '<b/>'><!ENTITY c '&a;&a;'>",
    "&c;",
    '<<TRUE, <<"type", "open", "open", "close", "open", "close", "close">>>>',
  ],
  ["<!ENTITY a '<b>'><!ENTITY c '</b>'>", "&a;&c;", "FALSE"],
  ["<!ENTITY a '&c;'><!ENTITY c '<b/>&a;'>", "&a;", "FALSE"],
  ["<!ENTITY a '</r><r>'>", "&a;", "FALSE"],
];

// https://www.w3.org/TR/xml/#wf-entities
it("parses an entity that holds markup as content", async () => {
  const printed = await print(
    CASES.map((entry) => {
      const kinds = getKinds(entry[0], entry[1]);
      return entry[2] === "FALSE" ? `(${kinds})[1]` : `(${kinds}) = ${entry[2]}`;
    }),
    { isNative: true },
  );
  expect(printed).toEqual(CASES.map((entry) => (entry[2] === "FALSE" ? "FALSE" : "TRUE")));
});
