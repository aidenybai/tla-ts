import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vite-plus/test";
import { createModulesParser } from "../../src/typescript/early-errors";

const getNextThreadId = async () => {
  const worker = new Worker("", { eval: true });
  const id = worker.threadId;
  await worker.terminate();
  return id + 1;
};

describe("parse modules with V8 on a thread that the first modules start", () => {
  it("starts no thread for a compile that parses no module", async () => {
    const next = await getNextThreadId();
    createModulesParser()?.close();
    expect(await getNextThreadId()).toBe(next + 1);
  });

  it("tells which modules V8 accepts", () => {
    const parser = createModulesParser();
    expect(parser?.parse(["export const seen = 1;\n", "export const = 1;\n"])).toEqual([
      true,
      false,
    ]);
    parser?.close();
  });
});
