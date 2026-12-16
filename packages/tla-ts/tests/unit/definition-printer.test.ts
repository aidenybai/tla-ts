import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { printDefinition } from "../../src/printer";

const getText = (text: string) =>
  printDefinition(parseModule(`---- MODULE M ----\n${text}\n====\n`).definitions[0]).join("\n");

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
  ])("preserves parentheses and indentation in %s", (definition) => {
    expect(getText(definition)).toBe(definition);
  });
});
