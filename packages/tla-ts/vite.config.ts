import { defineConfig } from "vite-plus";
import type { PackUserConfig } from "vite-plus/pack";

const licenseBanner = `/**
 * @license tla-ts
 *
 * Copyright (c) Aiden Bai
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */`;

const SLOW_TESTS =
  "tests/unit/{cli-snapshot,compile,ecmascript-number,js-tla-evaluator,js-tla-native,js-tla-native-bindings,js-tla-native-errors,shared-base,successor-workers,typescript-cli,typescript-cli-models,typescript-cli-modules,typescript-cli-node,typescript-code-store,typescript-compile-parses,typescript-examples,typescript-intl-times,typescript-js-tla,typescript-js-tla-api,typescript-js-tla-corpus,typescript-js-tla-models,typescript-js-tla-modules,typescript-js-tla-prepared,typescript-js-tla-realm,typescript-react}.test.ts";

export default defineConfig({
  pack: {
    banner: licenseBanner,
    clean: true,
    dts: true,
    entry: {
      index: "./src/index.ts",
      cli: "./src/cli.ts",
      "parallel-worker": "./src/parallel-worker.ts",
      "prove-worker": "./src/prover/prove-worker.ts",
      "successor-worker": "./src/successor-worker.ts",
      snapshot: "./src/cli/snapshot.ts",
      "snapshot-start": "./src/cli/snapshot-start.ts",
    },
    format: ["esm", "cjs"],
    hash: false,
    minify: process.env.NODE_ENV === "production",
    outDir: "./dist",
    platform: "neutral",
    target: "esnext",
    treeshake: true,
    tsconfig: "./tsconfig.build.json",
  } satisfies PackUserConfig,
  test: {
    globalSetup: ["./tests/setup/build.ts"],
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          exclude: [SLOW_TESTS],
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "slow",
          include: [SLOW_TESTS],
          hookTimeout: 600_000,
          testTimeout: 900_000,
        },
      },
    ],
  },
});
