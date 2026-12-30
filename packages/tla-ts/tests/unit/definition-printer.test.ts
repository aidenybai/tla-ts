import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { printDefinition } from "../../src/printer";

const getText = (text: string) =>
  printDefinition(parseModule(`---- MODULE M ----\n${text}\n====\n`).definitions[0]);

describe("printing TLA+ definitions for TypeScript models", () => {
  it.each([
    String.raw`TPInit == /\ rmState = [rm \in RM |-> "working"]
          /\ tmState = "init"
          /\ tmPrepared = {}
          /\ msgs = {}`,
    String.raw`X == (x = y \/ y = z) /\ (p => q) /\ ~q /\ TRUE`,
    String.raw`X ==
  LET T == x /\ y
  IN  T \/ z`,
    `X == [k |-> CASE TRUE -> 1
              [] OTHER -> 2, val |-> <<1, 2>>]`,
    `X == CASE a -> (CASE b -> 1
                  [] c -> 2)
       [] d -> CASE e -> 3
                 [] OTHER -> 4`,
    `X == CASE a -> (LET k == 1
                IN  CASE b -> k)
       [] OTHER -> 2`,
    String.raw`X == {(x \in S) : x \in T}`,
    String.raw`X == {x \in S : x \in T}`,
  ])("preserves parentheses and indentation in %s", (definition) => {
    expect(getText(definition)).toBe(definition);
  });

  it("prints tuples with more elements than a call can take as arguments", () => {
    const definition = `X == <<${"0, ".repeat(69_999)}0>>`;
    expect(getText(definition)).toBe(definition);
  });

  it("prints long EXCEPT paths", () => {
    const definition = `X == [r EXCEPT !${".k".repeat(150_000)} = 1]`;
    expect(getText(definition)).toBe(definition);
  });
});
