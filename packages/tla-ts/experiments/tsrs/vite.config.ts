// Runs tla's unit tests with TypeScript 6 (BACKEND=main) or the tsrs facade (BACKEND=tsrs), against the built dist.
import { join } from "node:path";
import { defineConfig } from "vite-plus";
import base from "../../vite.config";

const PACKAGE = join(import.meta.dirname, "../..");
export default defineConfig({
  root: PACKAGE,
  plugins: [
    ...(base.plugins ?? []),
    {
      name: "backend-cli",
      transform: (code: string, id: string) =>
        id.endsWith("tests/unit/cli-harness.ts")
          ? code.replace("../../dist/cli.js", `../../.scripts/exp-units/${process.env.BACKEND}/cli.js`)
          : undefined,
    },
  ],
  resolve: {
    alias:
      process.env.BACKEND === "tsrs"
        ? { "@typescript/typescript6": join(import.meta.dirname, "typescript.ts") }
        : {},
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    env: { TZ: "UTC" },
    maxWorkers: 2,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
