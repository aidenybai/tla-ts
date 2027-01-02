import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it } from "vite-plus/test";
import { createStateDecoder, createStateEncoder } from "../../src/transfer";
import { createTuple } from "../../src/values";

it("decodes values into about the memory of the values they came from", () => {
  // HACK: Node exposes gc only to a context made after --expose-gc is set, so a heap reading can't collect garbage first otherwise.
  setFlagsFromString("--expose-gc");
  const collectGarbage: unknown = runInNewContext("gc");
  const getUsed = () => {
    if (typeof collectGarbage === "function") collectGarbage();
    return getHeapStatistics().used_heap_size;
  };
  const start = getUsed();
  const values = Array.from({ length: 100_000 }, (_value, index) =>
    createTuple([index, index + 1]),
  );
  const made = getUsed() - start;
  const encoder = createStateEncoder();
  encoder.encodeEach(values);
  const encoded = encoder.finish();
  const decodeStart = getUsed();
  const read = createStateDecoder(values.length).decode(encoded)[0];
  const decoded = getUsed() - decodeStart;
  expect([read.length, decoded < made * 1.25]).toEqual([values.length, true]);
});
