import { describe, expect, it } from "vite-plus/test";
import {
  getPrinted,
  IDENTIFIER_STATE,
  IDENTIFIER_VALUES,
  NAMESPACE_GETS,
  NAMESPACE_STATE,
} from "./js-tla-native-harness";

describe("runs JS.tla's native operators as their TLA+ does", () => {
  it("reads identifiers as the TLA+ does", async () => {
    const expected = await getPrinted("JS", IDENTIFIER_VALUES);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", IDENTIFIER_VALUES)).toEqual(expected);
  });

  it.each([
    ["a name that isn't units", 'IdentifierValue(ChainState, 12, "x", TRUE)'],
    [
      "a strict that fails where a global's reference reads it",
      "IdentifierValue(ChainState, 13, Name(1), CHOOSE x \\in {} : TRUE)",
    ],
    ["an environment past the heap", "IdentifierValue(ChainState, 30, <<120>>, TRUE)"],
  ])(
    "reads identifiers as the TLA+ does on %s",
    { timeout: 180_000 },
    async (_value, expression) => {
      const body = `${IDENTIFIER_STATE}\nASSUME PrintT(ToString(${expression}))`;
      const expected = await getPrinted("JS", body);
      expect(expected[1]).toBeDefined();
      expect(await getPrinted("ESRuntime", body)).toEqual(expected);
    },
  );

  it("gets a namespace's exports as the TLA+ does", async () => {
    const expected = await getPrinted("JS", NAMESPACE_GETS);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", NAMESPACE_GETS)).toEqual(expected);
  });

  it.each([
    ["a local name its environment lacks", "Obj(4), Str(<<107>>)"],
    ["an export name that isn't units", "Obj(9), Str(<<121>>)"],
    ["a key without a value", "Obj(4), Sym(1)"],
    ["a deferred namespace", "Obj(10), Str(<<120>>)"],
  ])(
    "gets a namespace's export as the TLA+ does on %s",
    { timeout: 180_000 },
    async (_value, args) => {
      const body = `${NAMESPACE_STATE}\nASSUME PrintT(ToString(NamespaceGet(NamespaceState, ${args})))`;
      expect(await getPrinted("ESRuntime", body)).toEqual(await getPrinted("JS", body));
    },
  );
});
