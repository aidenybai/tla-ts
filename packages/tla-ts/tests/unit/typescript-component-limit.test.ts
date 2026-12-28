import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { getComponentLimit } from "../../src/typescript/spec/model";

const EVENTS = "every state within 200 events";
const DISTINCT = "more than 2,000 distinct states, some of them more than 10 events away";
const GENERATED = "it generated more than 10,000 states, some of them more than 10 events away";

const getLimit = async (
  isBounded: boolean,
  events: number,
  distinct: number,
  generated: number,
) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE M ----
LOCAL INSTANCE Integers
Output == INSTANCE TLC
TLCGet(name) == [level |-> ${events + 1}, distinct |-> ${distinct}, generated |-> ${generated}][name]
ASSUME Output!PrintT(${getComponentLimit(isBounded)})
====`,
    config: "",
    onPrint: (text) => prints.push(text),
  });
  expect(result.status).toBe("success");
  return prints.map((text) => JSON.parse(text));
};

describe("stops the check of a mounted component", () => {
  it.each([
    [10, 2001, 10_001, ""],
    [11, 2000, 10_000, ""],
    [11, 2001, 10_000, DISTINCT],
    [11, 2000, 10_001, GENERATED],
    [11, 2001, 10_001, DISTINCT],
    [200, 2000, 10_000, ""],
    [201, 201, 201, EVENTS],
    [201, 2001, 10_001, EVENTS],
  ])(
    "after %i events, %i distinct and %i generated states: %j",
    async (events, distinct, generated, limit) => {
      expect(await getLimit(false, events, distinct, generated)).toEqual([limit]);
    },
  );

  it.each([
    [10, ""],
    [11, "every state within 10 events"],
  ])("after %i events where the counts of states are unknown: %j", async (events, limit) => {
    expect(await getLimit(true, events, -1, -1)).toEqual([limit]);
  });
});
