import { describe, expect, it } from "vite-plus/test";
import { getHeapView, getHeapViewDigest } from "../../src/step-engine/heap-view";
import { createRecord, createTuple, type Value } from "../../src/values";

const FIRST_NAME = 2 ** 24;

const createReference = (id: number) =>
  createRecord([
    ["type", "object"],
    ["id", id],
  ]);

const createState = (objects: Value[], fields: [string, Value][]) =>
  createRecord([
    [
      "objs",
      createRecord([
        ["pages", createTuple([createTuple(objects)])],
        ["size", objects.length],
      ]),
    ],
    [
      "envs",
      createRecord([
        ["pages", createTuple([])],
        ["size", 0],
      ]),
    ],
    ...fields,
  ]);

const createNode = (text: string, next: Value = "none") =>
  createRecord([
    ["next", next],
    ["text", text],
  ]);

const ROOT = createNode("root");
const START = createState([ROOT], [["focus", "none"]]);
const NAMES = createTuple([FIRST_NAME]);

const getView = (state: Value) => getHeapView(state, START, NAMES);

describe("getHeapView", () => {
  it("numbers new objects by when the state first reaches them", () => {
    const first = createState(
      [ROOT, createNode("gone"), createNode("kept")],
      [["focus", createReference(3)]],
    );
    const second = createState([ROOT, createNode("kept")], [["focus", createReference(2)]]);
    expect(getView(first)).toBe(getView(second));
  });

  it("tells apart states whose reachable objects differ", () => {
    const getFocused = (text: string) =>
      getView(createState([ROOT, createNode(text)], [["focus", createReference(2)]]));
    expect(getFocused("a")).not.toBe(getFocused("b"));
  });

  it("tells a new object from one that the start holds", () => {
    const state = createState([ROOT, ROOT], [["focus", createReference(1)]]);
    const other = createState([ROOT, ROOT], [["focus", createReference(2)]]);
    expect(getView(state)).not.toBe(getView(other));
  });

  it("notices a change to an object that the start holds", () => {
    const state = createState([createNode("changed")], [["focus", "none"]]);
    expect(getView(state)).not.toBe(getView(START));
  });

  it("follows objects that refer to each other", () => {
    const state = createState(
      [ROOT, createNode("a", createReference(3)), createNode("b", createReference(2))],
      [["focus", createReference(2)]],
    );
    const swapped = createState(
      [ROOT, createNode("b", createReference(3)), createNode("a", createReference(2))],
      [["focus", createReference(3)]],
    );
    expect(getView(state)).toBe(getView(swapped));
  });

  it("numbers names from their first use, and keeps equal names equal", () => {
    const getNamed = (...names: number[]) =>
      getView(createState([ROOT], [["focus", createTuple(names)]]));
    expect(getNamed(FIRST_NAME, FIRST_NAME + 1)).toBe(getNamed(FIRST_NAME + 7, FIRST_NAME + 9));
    expect(getNamed(FIRST_NAME, FIRST_NAME)).not.toBe(getNamed(FIRST_NAME, FIRST_NAME + 1));
    expect(getNamed(1)).not.toBe(getNamed(2));
  });

  it("digests equal views alike", () => {
    const digest = getHeapViewDigest(START, START, NAMES);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(getHeapViewDigest(createState([ROOT], [["focus", "none"]]), START, NAMES)).toBe(digest);
  });
});
