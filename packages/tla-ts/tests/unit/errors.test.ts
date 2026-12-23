import { describe, expect, it } from "vite-plus/test";
import { isStackOverflow } from "../../src/errors";

const catchOverflow = (visit: (depth: number) => void): unknown => {
  const descend = (depth: number): void => {
    visit(depth);
    descend(depth + 1);
  };
  try {
    descend(0);
  } catch (error) {
    return error;
  }
};

describe("isStackOverflow", () => {
  it.each([
    ["calls a function", () => undefined],
    ["creates a regular expression", (depth: number) => void new RegExp(`^${depth}$`)],
    ["runs a new regular expression", (depth: number) => void new RegExp(`^${depth}$`).test("a")],
  ])("recognizes an overflow in code that %s", (_name, visit) => {
    expect(isStackOverflow(catchOverflow(visit))).toBe(true);
  });

  it("does not take a malformed regular expression for an overflow", () => {
    expect(
      isStackOverflow(new SyntaxError("Invalid regular expression: /(/: Unterminated group")),
    ).toBe(false);
  });
});
