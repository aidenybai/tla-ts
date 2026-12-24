import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIRECTORY = join(import.meta.dirname, "../fixtures/prove");
const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const loadModule = (name: string) => {
  const path = join(DIRECTORY, `${name}.tla`);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
};

const SOURCE = loadModule("HourClock_proof") ?? "";

describe("prove runs several provers at once", () => {
  it.each([2, 3])(
    "proves HourClock with %i workers as with one, reporting in order",
    async (workers) => {
      const sequential = await tlaTs.prove({
        cache: false,
        source: SOURCE,
        loadModule,
        workers: 1,
      });
      const reported: number[] = [];
      const result = await tlaTs.prove({
        cache: false,
        source: SOURCE,
        loadModule,
        workers,
        onObligation: (obligation) => reported.push(obligation.id),
      });
      expect(result).toEqual(sequential);
      expect(reported).toEqual(sequential.obligations.map((obligation) => obligation.id));
    },
  );

  it("reports queued proofs in order when workers take on more work", async () => {
    const source = [
      "---- MODULE Facts ----",
      "EXTENDS TLAPS",
      ...Array.from({ length: 12 }, (_value, index) => `THEOREM "${index}" = "${index}" BY Zenon`),
      "====",
    ].join("\n");
    const reported: number[] = [];
    const result = await tlaTs.prove({
      cache: false,
      source,
      workers: 2,
      onObligation: (obligation) => reported.push(obligation.id),
    });
    expect(result.obligations.filter((obligation) => obligation.status === "proved")).toHaveLength(
      12,
    );
    expect(reported).toEqual(Array.from({ length: 24 }, (_value, index) => index + 1));
  });

  it("stops when its signal aborts", async () => {
    const controller = new AbortController();
    const proving = tlaTs.prove({
      cache: false,
      source: SOURCE,
      loadModule,
      workers: 2,
      signal: controller.signal,
      onObligation: () => controller.abort(),
    });
    await expect(proving).rejects.toThrow(controller.signal.reason);
  });
});

it("rejects an already cancelled proof", async () => {
  const signal = AbortSignal.abort(new Error("cancelled"));
  await expect(
    tlaTs.prove({ cache: false, source: "---- MODULE M ----\nTHEOREM TRUE OBVIOUS\n====", signal }),
  ).rejects.toBe(signal.reason);
});
