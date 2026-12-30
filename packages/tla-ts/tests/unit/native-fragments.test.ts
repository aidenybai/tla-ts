import { describe, expect, it } from "vite-plus/test";
import type { Expression } from "../../src/ast";
import { parseConfig } from "../../src/config";
import { TlaLeftExpansionError, TlaStepEngineFallback } from "../../src/errors";
import { type Environment, getStartupValue } from "../../src/evaluate";
import { createCheckEnvironment } from "../../src/search";
import { STEP_BATCH } from "../../src/runtime";
import { getFragment, runFragment, type NativePorts } from "../../src/step-engine/native-code";

const nest = (condition: Expression): Expression => {
  let nested = condition;
  for (let depth = 0; depth < 20_000; depth++) {
    nested = { kind: "And", operands: [nested], location: condition.location };
  }
  return nested;
};

const createEnvironment = (body: string) => {
  const environment = createCheckEnvironment(
    parseConfig("INIT Init\nNEXT Next"),
    {
      source: `---- MODULE ProgramCode ----
EXTENDS Naturals, TLC
VARIABLE x
RECURSIVE Outer(_, _)
RECURSIVE Inner(_, _)
Inner(s, n) == Outer(s, n)
Limit == TLCGet("spec") + 1
Outer(s, n) == ${body}
Init == x = 0
Next == x' = x
====`,
    },
    () => {},
  ).specification.environment;
  environment.runtime.getSpecification = () => {
    if (environment.runtime.shouldLeaveExpansion?.(2) === true) throw new TlaLeftExpansionError();
    return 4;
  };
  return environment;
};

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
  stepsLeft: STEP_BATCH,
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

describe("an expansion that is left", () => {
  const createLeftEnvironment = (body: string) => {
    const environment = createEnvironment(body);
    const limit = environment.definitions.get("Limit@ProgramCode");
    if (limit === undefined) throw new Error("no Limit");
    environment.deferredStartup.set(limit, "deferred");
    environment.runtime.shouldLeaveExpansion = () => true;
    return { environment, getLimit: () => getStartupValue(limit, environment) };
  };

  it("has a later expansion evaluate the constant whose evaluation it left", () => {
    const left = createLeftEnvironment("n");
    expect(left.getLimit).toThrow(TlaLeftExpansionError);
    left.environment.runtime.shouldLeaveExpansion = undefined;
    expect(left.getLimit()).toBe(5);
  });

  it("finishes the native code that it compiles, with the constant that the code reads", () => {
    const left = createLeftEnvironment("Limit");
    const natives = createNatives(left.environment);
    expect(getFragment(natives, "Outer@ProgramCode")).not.toBeNull();
    expect([left.getLimit(), left.environment.runtime.shouldLeaveExpansion?.(2)]).toEqual([
      5,
      true,
    ]);
  });
});
