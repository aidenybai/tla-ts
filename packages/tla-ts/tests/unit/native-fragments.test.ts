import { describe, expect, it } from "vite-plus/test";
import type { Expression } from "../../src/ast";
import { parseConfig } from "../../src/config";
import { TlaStepEngineFallback } from "../../src/errors";
import type { Environment } from "../../src/evaluate";
import { createCheckEnvironment } from "../../src/search";
import { getFragment, runFragment, type NativePorts } from "../../src/step-engine/native-code";
import { Raw } from "../../src/step-engine/native-values";

const nest = (condition: Expression): Expression => {
  let nested = condition;
  for (let depth = 0; depth < 20_000; depth++) {
    nested = { kind: "And", operands: [nested], location: condition.location };
  }
  return nested;
};

const createEnvironment = (body: string) =>
  createCheckEnvironment(
    parseConfig("INIT Init\nNEXT Next"),
    {
      source: `---- MODULE ProgramCode ----
EXTENDS Naturals
VARIABLE x
Table == [key \\in {<<1, "a">>, <<2, "b">>} |-> key[2]]
RECURSIVE Outer(_, _)
RECURSIVE Inner(_, _)
Inner(s, n) == Outer(s, n)
Outer(s, n) == ${body}
Init == x = 0
Next == x' = x
====`,
    },
    () => {},
  ).specification.environment;

const createNatives = (environment: Environment): NativePorts => ({
  program: {
    context: { environment, state: undefined, next: undefined, scope: undefined },
    inferred: new Map(),
  },
  ports: new Map(),
  fragments: new Map(),
  templates: new Map(),
  calls: [],
  callKeys: [],
  bodies: [],
  bodyKeys: [],
  declarations: new Map(),
  declarationKeys: new Map(),
  suspending: new Map(),
  instantiations: [],
  instantiationKeys: [],
  iterations: [],
  iterationKeys: [],
});

describe("a fragment without finished native code", () => {
  it("falls back to JS.tla where another fragment calls it after a fallback", () => {
    const natives = createNatives(
      createEnvironment(
        "LET made == Inner(s, n) pair(first) == first IN IF n = 0 THEN made ELSE made",
      ),
    );
    expect(getFragment(natives, "Outer@ProgramCode")).toBeNull();
    const inner = natives.fragments.get("Inner@ProgramCode");
    if (!inner) throw new Error("Inner has no native code");
    expect(() => runFragment(inner, [1])).toThrow(TlaStepEngineFallback);
  });

  it("falls back to JS.tla where another fragment calls it after a stack overflow", () => {
    const natives = createNatives(
      createEnvironment("LET made == Inner(s, n) IN IF n = 0 THEN made ELSE made"),
    );
    const outer = natives.program.context.environment.definitions.get("Outer@ProgramCode");
    if (outer?.body.kind !== "Let" || outer.body.body.kind !== "If") throw new Error("no IF");
    outer.body.body.condition = nest(outer.body.body.condition);
    expect(() => getFragment(natives, "Outer@ProgramCode")).toThrow(RangeError);
    const inner = natives.fragments.get("Inner@ProgramCode");
    if (!inner) throw new Error("Inner has no native code");
    expect(() => runFragment(inner, [1])).toThrow(TlaStepEngineFallback);
  });

  it("falls back to JS.tla where another fragment calls it for a result of another kind", () => {
    const environment = createEnvironment(
      'LET made == Inner(s, n) IN IF made.c.type = "normal" THEN 1 ELSE 2',
    );
    for (const run of ["compiled", "saved"]) {
      const natives = createNatives(environment);
      expect(getFragment(natives, "Outer@ProgramCode"), run).toBeNull();
      const inner = natives.fragments.get("Inner@ProgramCode");
      if (!inner) throw new Error("Inner has no native code");
      expect(() => runFragment(inner, [1]), run).toThrow(TlaStepEngineFallback);
    }
  });
});

describe("a fragment that reads a table where the table holds its argument", () => {
  it.each([
    ['<<1, "a">>', "a", "none"],
    ['<<2, "b">>', "b", "b"],
    ['<<2, "a">>', "none", "none"],
  ])("reads the entry of %s", (key, entry, entryOfTwo) => {
    for (const [condition, expected] of [
      ["TRUE", entry],
      ["key[1] = 2", entryOfTwo],
    ]) {
      const fragment = getFragment(
        createNatives(
          createEnvironment(
            `LET key == ${key} IN IF ${condition} /\\ key \\in DOMAIN Table THEN Table[key] ELSE "none"`,
          ),
        ),
        "Outer@ProgramCode",
      );
      if (!fragment) throw new Error("Outer has no native code");
      expect(runFragment(fragment, [1]), condition).toEqual(new Raw(expected));
    }
  });
});
