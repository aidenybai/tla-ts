import { describe, expect, it } from "vite-plus/test";
import { HeapTrace } from "../../src/step-engine/heap-trace";
import { createRecord, createTuple, stringToUnits, type Value } from "../../src/values";

const createReference = (id: number) =>
  createRecord([
    ["type", "object"],
    ["id", id],
  ]);

const createRealm = (cell: number, prototype: number) =>
  createRecord([
    ["cell", cell],
    [
      "intrinsics",
      createRecord([
        ["ObjectPrototype", prototype],
        ["WebAgent", cell],
      ]),
    ],
  ]);

const getLive = (trace: HeapTrace) => {
  do {
    while (trace.takeObject() !== undefined);
  } while (trace.reviveRealms());
  trace.keepCells();
  return [...trace.objects.keys()].filter((id) => trace.objects[id] === 1);
};

const createTrace = (value: Value) => {
  const trace = new HeapTrace(200, 200, 10, 10);
  trace.addValue(value);
  return trace;
};

describe("HeapTrace", () => {
  it("keeps the objects that a value refers to", () => {
    expect(getLive(createTrace(createTuple([createReference(20), 30])))).toEqual([20, 30]);
  });

  it("doesn't take a string's units for objects", () => {
    const text = createRecord([
      ["type", "string"],
      ["value", stringToUnits("page")],
    ]);
    expect(getLive(createTrace(text))).toEqual([]);
  });

  it("doesn't look into an earlier state, which has a heap of its own", () => {
    const state = createRecord([
      ["objs", createTuple([createReference(20)])],
      ["realmId", 30],
    ]);
    expect(getLive(createTrace(createTuple([state])))).toEqual([]);
  });

  it("keeps only the cell of a closed page that nothing refers to", () => {
    const trace = createTrace(createReference(20));
    trace.addRealms(createTuple([createRealm(40, 41)]));
    expect(getLive(trace)).toEqual([20, 40]);
  });

  it.each([
    ["one of its objects", createReference(41), [40, 41]],
    ["its number", createRecord([["client", 1]]), [40, 41]],
  ])("keeps the realm of a closed page while a value has %s", (_name, value, live) => {
    const trace = new HeapTrace(200, 200, 10, 10);
    trace.addWithoutIds(value);
    trace.addRealms(createTuple([createRealm(40, 41)]));
    expect(getLive(trace)).toEqual(live);
  });
});
