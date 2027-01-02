import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineConfig, minify } from "vite-plus";
import type { PackUserConfig } from "vite-plus/pack";
import { getBuildId } from "./scripts/build-id";

const TYPESCRIPT = "@typescript/typescript6";
const TYPESCRIPT_BUNDLE = "typescript/typescript.cjs";

const licenseBanner = `/**
 * @license tla-ts
 *
 * Copyright (c) Aiden Bai
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */`;

const SHARED_MODULES =
  /\/src\/(?:(?:ast|compile|config|dependencies|instances|java-hash|lazy-body|levels|lexer|pair-map|parser|paths|pretty-print|printer|resolve|source-location|standard-definitions|values)|contracts\/lowered-tags|sany\/(?:generator-def-entries|lexer|nodes|parse-error|source)|step-engine\/(?:engine|heap|limbs|native-values)|tlc\/(?:jar-data|order))\.ts$/;

const TYPESCRIPT_MODULE = "\0typescript";

const getTypeScriptFiles = async () => {
  const require = createRequire(import.meta.url);
  const bundlePath = createRequire(require.resolve(TYPESCRIPT)).resolve("@typescript/old");
  const directory = dirname(bundlePath);
  const source = readFileSync(bundlePath, "utf8");
  const license = source.slice(0, source.indexOf("*/") + 2);
  const minified =
    process.env.NODE_ENV === "production" &&
    (await minify(bundlePath, source, {
      compress: { keepNames: { function: true, class: true } },
      mangle: { keepNames: true },
      codegen: { asciiOnly: true },
    }));
  return [
    {
      fileName: TYPESCRIPT_BUNDLE,
      source: minified ? `${license}\n${minified.code}` : source,
    },
    ...["LICENSE.txt", "ThirdPartyNoticeText.txt"].map((name) => ({
      fileName: `typescript/${name}`,
      source: readFileSync(join(directory, "..", name)),
    })),
    ...readdirSync(directory)
      .filter((name) => /^lib\..*\.d\.ts$/.test(name))
      .map((name) => ({
        fileName: `typescript/${name}`,
        source: readFileSync(join(directory, name)),
      })),
  ];
};

const BUILD_ID_NAME = "__TLA_TS_BUILD_ID__";

const stampBuildId = (code: string) =>
  code.includes(BUILD_ID_NAME)
    ? code.replaceAll(BUILD_ID_NAME, () => JSON.stringify(getBuildId()))
    : null;

// Node's tmpdir gives a path through macOS's link from /var to /private/var, but a program prints the real one.
const TEST_ENVIRONMENT = { TMPDIR: realpathSync(tmpdir()), TZ: "UTC" };

const SLOW_TESTS = [
  "canonical-pages",
  "compile",
  "contracts",
  "contracts-failures",
  "contracts-translate",
  "contracts-writers",
  "ecmascript-elements",
  "ecmascript-number",
  "ecmascript-sort",
  "expand-while-waiting",
  "js-tla-evaluator",
  "js-tla-native",
  "js-tla-native-bindings",
  "js-tla-native-errors",
  "language-specs",
  "native-overflow",
  "npm-measurements",
  "npm-measurements-slow-z3",
  "runtime-tables",
  "step-engine",
  "step-engine-clock",
  "step-engine-constructors",
  "step-engine-steps",
  "step-engine-strings",
  "successor-workers",
  "typescript-assert",
  "typescript-check-types",
  "typescript-cli",
  "typescript-cli-classes",
  "typescript-cli-counter",
  "typescript-cli-models",
  "typescript-cli-modules",
  "typescript-cli-node",
  "typescript-cli-tasks",
  "typescript-cli-throws",
  "typescript-clock",
  "typescript-clock-cover",
  "typescript-code-store",
  "typescript-compared-times",
  "typescript-comparisons",
  "typescript-compile-parses",
  "typescript-endless-counter",
  "typescript-environment",
  "typescript-examples",
  "typescript-host-globals",
  "typescript-host-values",
  "typescript-intl-times",
  "typescript-js-tla",
  "typescript-js-tla-api",
  "typescript-js-tla-corpus",
  "typescript-js-tla-globals",
  "typescript-js-tla-models",
  "typescript-js-tla-modules",
  "typescript-js-tla-prepared",
  "typescript-js-tla-realm",
  "typescript-language",
  "typescript-learned-stops",
  "typescript-lowered-counter",
  "typescript-module-order",
  "typescript-next-tick",
  "typescript-program-proof",
  "typescript-projects",
  "typescript-proof-slice",
  "typescript-proof-trace",
  "typescript-prove",
  "typescript-prove-array-writes",
  "typescript-prove-callbacks",
  "typescript-prove-conditions",
  "typescript-prove-for-of",
  "typescript-prove-heap",
  "typescript-prove-loop",
  "typescript-prove-parameters",
  "typescript-prove-sets",
  "typescript-prove-tags",
  "typescript-random-draws",
  "typescript-react",
  "typescript-react-components",
  "typescript-react-cookies",
  "typescript-react-dom",
  "typescript-react-events",
  "typescript-react-focus",
  "typescript-react-hooks",
  "typescript-react-packages",
  "typescript-react-props",
  "typescript-react-select",
  "typescript-react-trees",
  "typescript-react-types",
  "typescript-same",
  "typescript-same-checks",
  "typescript-same-cli",
  "typescript-same-faults",
  "typescript-same-mutants",
  "typescript-zlib-counter",
  "vm-context",
  "website-recorded-runs",
].map((innerName) => `tests/unit/${innerName}.test.ts`);

export default defineConfig({
  run: {
    tasks: {
      runtime: {
        command: [
          "bun build scripts/js-tla-runtime.ts --target=node --packages=external --outdir .scripts",
          // The task cache doesn't track the Node binary, and the runtime records that Node's realm.
          `TLA_TS_NODE=${process.version} node --stack-size=4000 .scripts/js-tla-runtime.js dist`,
        ],
        cache: { env: ["TZ", "LANG", "LANGUAGE", "LC_*"] },
      },
    },
  },
  pack: {
    banner: licenseBanner,
    clean: true,
    dts: true,
    entry: {
      index: "./src/index.ts",
      cli: "./src/cli.ts",
      // HACK: the bundler puts a shared module in cli.js, which runs the CLI where prove() imports it.
      "file-system": "./src/file-system.ts",
      language: "./src/contracts/operators.ts",
      "parallel-worker": "./src/parallel-worker.ts",
      "successor-supervisor": "./src/successor-supervisor.ts",
      "successor-worker": "./src/successor-worker.ts",
      "typed-tier-worker": "./src/typed-tier-worker.ts",
      "host-intl-data": "./src/typescript/spec/host-intl-data.ts",
      "sany-standard-data": "./src/sany/standard-data.ts",
    },
    format: ["esm", "cjs"],
    hash: false,
    inputOptions: (options, format) => {
      if (format !== "es") return;
      options.plugins = [
        {
          name: "keep-language-module",
          // HACK: Bundlers drop unused calls of a module's namespace, but not calls of the object that inlining makes of it.
          resolveId: (specifier, importer) =>
            specifier === "./operators" && importer?.endsWith("contracts/language.ts")
              ? { id: "./language.js", external: true }
              : undefined,
        },
        options.plugins,
      ];
    },
    minify: process.env.NODE_ENV === "production" && { codegen: { asciiOnly: true } },
    outDir: "./dist",
    outputOptions: (options, format) => {
      if (format !== "es") return;
      options.codeSplitting = {
        // HACK: the bundler cuts these into nine files, which slows each check by about 1.5%.
        groups: [{ name: "expressions", test: SHARED_MODULES }],
        includeDependenciesRecursively: false,
      };
    },
    platform: "neutral",
    plugins: [
      { name: "stamp-build-id", renderChunk: stampBuildId },
      // Node lexes a CommonJS module's whole source to build the namespace an import gets, about 45 ms for TypeScript.
      {
        name: "ship-typescript",
        resolveId: {
          order: "pre",
          handler: (id: string) => (id === TYPESCRIPT ? TYPESCRIPT_MODULE : null),
        },
        load: (id: string) =>
          id === TYPESCRIPT_MODULE
            ? `import { createRequire } from "node:module";\nexport default createRequire(import.meta.url)("./${TYPESCRIPT_BUNDLE}");`
            : null,
        async generateBundle(options) {
          if (options.format !== "es") return;
          for (const file of await getTypeScriptFiles()) this.emitFile({ type: "asset", ...file });
        },
      },
    ],
    target: "esnext",
    treeshake: true,
    tsconfig: "./tsconfig.build.json",
  } satisfies PackUserConfig,
  plugins: [
    {
      name: "stamp-build-id",
      configureVitest: (context) =>
        context.defineCacheKeyGenerator((module) =>
          module.sourceCode.includes(BUILD_ID_NAME) ? getBuildId() : null,
        ),
      transform: stampBuildId,
    },
  ],
  test: {
    globalSetup: ["./tests/setup/build.ts"],
    maxWorkers: 6,
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          exclude: SLOW_TESTS,
          env: TEST_ENVIRONMENT,
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "slow",
          include: SLOW_TESTS,
          env: TEST_ENVIRONMENT,
          hookTimeout: 600_000,
          testTimeout: 900_000,
        },
      },
    ],
  },
});
