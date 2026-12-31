import { describe, expect, it } from "vite-plus/test";
import { Operation, OP_STRIDE } from "../../src/rule-operations";
import { createSteps } from "../../src/rule-words";

describe("createSteps", () => {
  it("links each operation to the next one and to its target", () => {
    const code = Int32Array.from(
      [
        [Operation.JumpEqual, 1, 2, 3, 4, 2 * OP_STRIDE],
        [Operation.Jump, 0, 0, 0, 0, 3 * OP_STRIDE],
        [Operation.Field, 5, 6, 7, 8, 9],
      ].flat(),
    );
    const steps = createSteps(code);
    expect(steps.map((step) => step.kind)).toEqual([
      Operation.JumpEqual,
      Operation.Jump,
      Operation.Field,
      -1,
    ]);
    expect(steps.map((step) => step.offset)).toEqual([0, 6, 12, 18]);
    expect(steps[0].next).toBe(steps[1]);
    expect(steps[0].jump).toBe(steps[2]);
    expect(steps[1].jump).toBe(steps[3]);
    expect(steps[2].next).toBe(steps[3]);
    expect([
      steps[2].target,
      steps[2].first,
      steps[2].second,
      steps[2].third,
      steps[2].fourth,
    ]).toEqual([5, 6, 7, 8, 9]);
  });
});
