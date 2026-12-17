import { describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { isNonconstant, isNonconstantOperator } from "../../src/dependencies";
import { resolveGlobalOperator } from "../../src/evaluate";
import { createCheckEnvironment } from "../../src/search";

const SOURCE = `---- MODULE M ----
EXTENDS Naturals
VARIABLE x
Constant(a) == a + 1
Reads(a) == x + a
Primes(a) == x' = a
Enables == ENABLED (x' = 0)
CallsReads(a) == Constant(a) + Reads(a)
CallsConstant(a) == Constant(Constant(a))
RECURSIVE Recursive(_)
Recursive(n) == IF n = 0 THEN x ELSE Recursive(n - 1)
LetReads(a) == LET y == x IN y + a
Replaced(a) == a
Replacement(a) == x + a
CallsReplaced(a) == Replaced(a)
Valued == x
Init == x = 0
Next == x' = x
====`;

const CONFIG = "INIT Init\nNEXT Next\nCONSTANT Replaced <- Replacement\nCONSTANT Valued = 1";

const NAMES = [
  "Constant",
  "Reads",
  "Primes",
  "Enables",
  "CallsReads",
  "CallsConstant",
  "Recursive",
  "LetReads",
  "Replacement",
  "CallsReplaced",
  "Valued",
];

describe("an operator's level", () => {
  it("tells a nonconstant body from its definition's facts, as a walk of the body does", () => {
    const environment = createCheckEnvironment(parseConfig(CONFIG), { source: SOURCE }, () => {})
      .specification.environment;
    const levels = NAMES.map((name) => {
      const key = [...environment.definitions.keys()].find((entry) => entry.startsWith(`${name}@`));
      const closure = key === undefined ? undefined : resolveGlobalOperator(key, environment);
      if (closure?.kind !== "Closure") throw new Error(`${name} isn't a closure`);
      return [
        name,
        isNonconstantOperator(closure, environment),
        isNonconstant(closure.body, environment),
      ];
    });
    expect(levels).toEqual([
      ["Constant", false, false],
      ["Reads", true, true],
      ["Primes", true, true],
      ["Enables", true, true],
      ["CallsReads", true, true],
      ["CallsConstant", false, false],
      ["Recursive", true, true],
      ["LetReads", true, true],
      ["Replacement", true, true],
      ["CallsReplaced", true, true],
      ["Valued", true, true],
    ]);
  });
});
