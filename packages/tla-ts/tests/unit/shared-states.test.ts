import { describe, expect, it } from "vite-plus/test";
import {
  createStateTable,
  findLazyFingerprintIndex,
  getModelStateHash,
  markSeenState,
  writeStateFingerprint,
} from "../../src/fingerprints";
import {
  createFunction,
  createSet,
  createSortedRecord,
  createTuple,
  getRecordShape,
  isSharedTree,
  type Value,
} from "../../src/values";

const createShaped = (names: string[], range: Value[]) =>
  createSortedRecord(names, range, getRecordShape(names));

const createHeap = (total: number, items: Value) =>
  createShaped(["counter", "items"], [createShaped(["total"], [total]), items]);

describe("states that share their parts", () => {
  it("are alike when only the functions above the shared parts differ", () => {
    const items = createTuple([1, 2]);
    expect(isSharedTree(createHeap(3, items), createHeap(3, items))).toBe(true);
    expect(isSharedTree(createHeap(3, items), createHeap(4, items))).toBe(false);
  });

  it("aren't alike when the same results belong to other arguments", () => {
    const first = createFunction([
      [1, "a"],
      [5, "b"],
    ]);
    const second = createFunction([
      [1, "a"],
      [6, "b"],
    ]);
    expect(isSharedTree(first, second)).toBe(false);
    expect(isSharedTree(createShaped(["left"], [1]), createShaped(["right"], [1]))).toBe(false);
    expect(isSharedTree(createTuple([1]), createTuple([1, 2]))).toBe(false);
  });

  it("are found, with a fingerprint only for a state whose parts aren't shared", () => {
    const items = createSet([1, 2]);
    const states = [[createHeap(3, items)]];
    const table = createStateTable(states);
    const hash = getModelStateHash(states[0], [0]);
    markSeenState(table, hash, 0);
    let asked = 0;
    const find = (state: Value[]) =>
      findLazyFingerprintIndex(
        table,
        getModelStateHash(state, [0]),
        state,
        (position) => {
          asked++;
          const fingerprint = new Int32Array(2);
          writeStateFingerprint(states[position], fingerprint);
          return fingerprint;
        },
        new Int32Array(2),
      );
    expect(find([createHeap(3, items)])).toBe(0);
    expect(asked).toBe(0);
    expect(find([createHeap(3, createSet([1, 2]))])).toBe(0);
    expect(asked).toBe(1);
    expect(find([createHeap(4, items)])).toBe(-1);
  });
});
