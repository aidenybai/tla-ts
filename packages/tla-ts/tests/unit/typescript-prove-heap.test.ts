import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { ProofObligation } from "../../src";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const CELLS = `interface Cell { value: number }
let cur: Cell = { value: 0 };
let saved: Cell = cur;
let count = 0;
export const bump = () => {
  cur.value += 1;
  count += 1;
};
export const fresh = () => {
  cur = { value: 0 };
  saved = cur;
  count = 0;
};
export const isShared = () => saved === cur;
export const tracks = () => saved.value === count;
`;

const proveInParallel = async (source: string) =>
  tlaTs.prove({
    ...(await tlaTs.compile({ source, fileName: "cells.ts" })),
    workers: 4,
    cache: false,
  });

const getUnproved = (obligations: readonly ProofObligation[]) =>
  obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );

describe("prove proves compiled specs whose state is JS.tla's heap", () => {
  it("proves two names of one object agree through JS.tla's heap", async () => {
    const result = await proveInParallel(CELLS);
    expect(getUnproved(result.obligations)).toEqual([]);
    expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  });

  it.each([
    ["counts by two", "count += 1;", "count += 2;", "bump", ["tracks'"]],
    [
      "leaves the second name on the old object",
      "  saved = cur;\n",
      "",
      "fresh",
      ["TypeOK'", "isShared'", "tracks'"],
    ],
  ])(
    "fails only what an action that %s breaks in JS.tla's heap",
    async (_name, text, replacement, action, goals) => {
      const result = await proveInParallel(CELLS.replace(text, replacement));
      const unproved = getUnproved(result.obligations);
      expect(unproved.map((obligation) => obligation.status)).toEqual(goals.map(() => "failed"));
      for (const [index, goal] of goals.entries()) {
        expect(unproved[index].text).toContain(action);
        expect(unproved[index].text).toContain(goal);
      }
    },
  );
});
