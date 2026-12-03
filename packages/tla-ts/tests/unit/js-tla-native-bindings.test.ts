import { describe, expect, it } from "vite-plus/test";
import {
  BINDING_STATE,
  BINDINGS,
  CONFIG,
  getChecks,
  getOutcomes,
  getPrinted,
  OWN_PROPERTIES,
} from "./js-tla-native-harness";

describe("runs JS.tla's native operators as their TLA+ does", () => {
  it("gives the values the TLA+ gives", async () => {
    const checks = getChecks();
    expect(await getOutcomes(checks)).toEqual(checks.map(() => "TRUE"));
  });

  it.each([
    ["the CONSTANTS the configuration gives", CONFIG],
    ["Empty bound to a value", "CONSTANTS None = None\nEmpty = 9\nAbsent = Absent\n"],
  ])("reads bindings as the TLA+ does under %s", { timeout: 180_000 }, async (_value, config) => {
    const expected = await getPrinted("JS", BINDINGS, config);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", BINDINGS, config)).toEqual(expected);
  });

  it.each([
    ["an uninitialized binding", "GetBindingValue(State, 2, <<121>>, FALSE)"],
    ["a missing global in strict code", "GetBindingValue(State, 1, <<122, 122>>, TRUE)"],
    [
      "a strict that fails where it's read",
      "GetBindingValue(State, 1, <<122, 122>>, CHOOSE x \\in {} : TRUE)",
    ],
    ["an environment past the heap", "HasBinding(State, 11, CHOOSE x \\in {} : TRUE)"],
  ])("fails as the TLA+ fails on %s", { timeout: 180_000 }, async (_value, expression) => {
    const body = `${BINDING_STATE}\nASSUME PrintT(${expression})`;
    const expected = await getPrinted("JS", body);
    expect(expected[1]).toBeDefined();
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("fails as the TLA+ fails on a global's value where Absent is a number", async () => {
    const body = `${BINDING_STATE}\nASSUME PrintT(GetBindingValue(State, 1, Name(1), FALSE))`;
    const config = "CONSTANTS None = None\nEmpty = Empty\nAbsent = 9\n";
    const expected = await getPrinted("JS", body, config);
    expect(expected[1]).toBeDefined();
    expect(await getPrinted("ESRuntime", body, config)).toEqual(expected);
  });

  it.each([
    ["the CONSTANTS the configuration gives", CONFIG],
    ["Absent bound to a value", "CONSTANTS None = None\nEmpty = Empty\nAbsent = 8\n"],
  ])(
    "reads an object's own properties, and Absent, as the TLA+ does under %s",
    { timeout: 120_000 },
    async (_value, config) => {
      const expected = await getPrinted("JS", OWN_PROPERTIES, config);
      expect(expected[0]).toBe("success");
      expect(await getPrinted("ESRuntime", OWN_PROPERTIES, config)).toEqual(expected);
    },
  );
});
