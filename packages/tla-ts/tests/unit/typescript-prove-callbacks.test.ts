import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const SCORES = `let scores: number[] = [];
let passes = 0;
export const record = (score: number) => {
  if (score < 0) return;
  scores.push(score);
  if (score > 1) passes += 1;
};
export const undo = () => {
  if (scores.length === 0) return;
  if (scores[scores.length - 1] > 1) passes -= 1;
  scores.pop();
};
export const countsPasses = () => scores.filter((score) => score > 1).length === passes;
export const isPositive = () => !scores.some((score) => score < 0);
export const isValid = () => scores.every((score) => score >= 0);
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "scores.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4 });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves callbacks over arrays of any length", () => {
  it("proves what filter, some and every say of an array that actions push to and pop", async () => {
    expect(await proveUnproved(SCORES)).toEqual([]);
  });

  it.each([
    ["uncounts one too many", "passes -= 1", "passes -= 2", "undo", ["countsPasses'"]],
    [
      "pushes what the callbacks reject",
      "  if (score < 0) return;\n",
      "",
      "record(js_score)",
      ["isPositive'", "isValid'"],
    ],
  ])(
    "fails only the invariants that an action that %s breaks",
    async (_name, text, replacement, action, goals) => {
      const unproved = await proveUnproved(SCORES.replace(text, replacement));
      expect(unproved.map((obligation) => obligation.status)).toEqual(goals.map(() => "failed"));
      for (const [index, goal] of goals.entries()) {
        expect(unproved[index].text).toContain(action);
        expect(unproved[index].text).toContain(goal);
      }
    },
  );
});
