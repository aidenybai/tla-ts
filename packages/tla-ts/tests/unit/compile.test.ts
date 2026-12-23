import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileAndCheck, recheckWithNewConfig } from "./compile-worker";

const DIE_HARD = join(import.meta.dirname, "../fixtures/typescript/examples/die-hard/die-hard.ts");

describe("compile", () => {
  it("compiles a TypeScript file into a spec that check takes", async () => {
    const checked = await compileAndCheck(readFileSync(DIE_HARD, "utf8"), DIE_HARD);
    expect(checked.status).toBe("invariant-violation");
    expect(checked.traceLength).toBe(7);
  });

  it("compiles a spec that check takes again with another config", async () => {
    const checked = await recheckWithNewConfig(readFileSync(DIE_HARD, "utf8"), DIE_HARD);
    expect(checked.error).toBeUndefined();
    expect(checked.status).toBe("invariant-violation");
    expect(checked.traceLength).toBe(7);
  });

  it.skip("names the spec after its file", async () => {
    expect((await compileAndCheck(readFileSync(DIE_HARD, "utf8"), DIE_HARD)).name).toBe("DieHard");
  });
});
