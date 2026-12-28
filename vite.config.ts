import { defineConfig } from "vite-plus";

const ID_LENGTH_OPTIONS = {
  exceptions: ["fs", "id", "it", "ts", "v8", "vm", "z3"],
  min: 3,
  properties: "never",
};

const PORTED_FILES = [
  "packages/tla-ts/tests/conformance/**",
  "packages/tla-ts/tests/fixtures/**",
  "packages/website/src/examples/**",
];

export default defineConfig({
  staged: {
    "*.{js,ts,tsx}": "vp check --fix",
  },
  fmt: {
    semi: true,
    singleQuote: false,
    // One line per module keeps the recordings of SANY and tlapm small enough to commit.
    ignorePatterns: [
      "packages/tla-ts/tests/conformance/sany.json",
      "packages/tla-ts/tests/conformance/tlapm.json",
      "packages/tla-ts/tests/conformance/proofs.json",
      "packages/conformance/test",
      "packages/conformance/baselines",
    ],
  },
  lint: {
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import"],
    jsPlugins: ["@shadcn/lint", "@tla-ts/lint-plugin"],
    rules: {
      "no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "no-var": "error",
      eqeqeq: "warn",
      "no-console": "off",
    },
    overrides: [
      {
        files: ["**/*.{ts,tsx}"],
        excludeFiles: PORTED_FILES,
        rules: {
          "id-length": ["warn", ID_LENGTH_OPTIONS],
          "no-else-return": "error",
          "no-empty": "warn",
          "no-implicit-coercion": "error",
          "no-lonely-if": "error",
          "no-param-reassign": "warn",
          "no-shadow": "warn",
          "object-shorthand": "error",
          "prefer-const": "warn",
          "prefer-template": "warn",
          "import/extensions": [
            "warn",
            "never",
            {
              json: "always",
              pathGroupOverrides: [
                { pattern: "ajv/dist/**/*.js", action: "ignore" },
                { pattern: "lodash-es/*.js", action: "ignore" },
                { pattern: "semver/**/*.js", action: "ignore" },
              ],
            },
          ],
          "import/no-cycle": "warn",
          "import/no-default-export": "warn",
          "import/no-namespace": "error",
          "oxc/no-accumulating-spread": "warn",
          "typescript/consistent-generic-constructors": "warn",
          "typescript/consistent-type-assertions": ["warn", { assertionStyle: "never" }],
          "typescript/consistent-type-definitions": ["error", "interface"],
          "typescript/consistent-type-imports": ["warn", { disallowTypeAnnotations: false }],
          "typescript/no-explicit-any": "error",
          "typescript/no-import-type-side-effects": "warn",
          "typescript/no-inferrable-types": "error",
          "typescript/no-non-null-assertion": "warn",
          "unicorn/catch-error-name": "warn",
          "unicorn/filename-case": ["error", { case: "kebabCase" }],
          "unicorn/no-array-for-each": "warn",
          "unicorn/prefer-ternary": "warn",
          "tla-ts/boolean-prefix": "warn",
          "tla-ts/no-abbreviations": "warn",
          "tla-ts/no-alias-imports": "warn",
          "tla-ts/no-boxed-let": "error",
          "tla-ts/no-comments": "warn",
          "tla-ts/no-destructuring": "warn",
          "tla-ts/no-forwarding-modules": "warn",
          "tla-ts/no-identifier-aliases": "error",
          "tla-ts/no-inline-exported-types": "warn",
          "tla-ts/no-nested-types": "warn",
          "tla-ts/no-passthrough-functions": "error",
          "tla-ts/no-single-use-variables": "error",
          "tla-ts/no-throw-helpers": "warn",
          "tla-ts/no-timeouts": "warn",
          "tla-ts/no-unpassed-parameters": "warn",
          "tla-ts/prefer-arrow-functions": "error",
        },
      },
      {
        files: ["packages/*/src/**/*.{ts,tsx}"],
        excludeFiles: PORTED_FILES,
        rules: { "tla-ts/no-caches": "warn", "tla-ts/no-module-state": "warn" },
      },
      {
        files: ["packages/tla-ts/src/**/*.ts"],
        excludeFiles: ["packages/tla-ts/src/prover/**"],
        rules: {
          "tla-ts/no-char-splits": "warn",
          "tla-ts/no-domain-scans": "warn",
          "tla-ts/no-inline-intl": "warn",
          "tla-ts/no-loop-finds": "warn",
          "tla-ts/no-loop-regexps": "warn",
          "tla-ts/no-loop-spreads": "warn",
          "tla-ts/no-map-filter-passes": "warn",
          "tla-ts/no-sort-for-extremes": "warn",
          "tla-ts/no-unguarded-transforms": "warn",
          "tla-ts/no-joined-keys": "warn",
          "tla-ts/no-json-clones": "warn",
          "tla-ts/no-property-deletes": "warn",
          "tla-ts/no-queue-shifts": "warn",
          "tla-ts/no-reduce-spreads": "warn",
          "tla-ts/prefer-bitsets": "warn",
          "tla-ts/prefer-typed-arrays": "warn",
        },
      },
      {
        files: ["packages/tla-ts/src/**/*.ts"],
        rules: {
          "tla-ts/no-fs-import": "error",
          "tla-ts/no-generated-destructuring": "error",
          "tla-ts/no-optional-closures": "warn",
          "tla-ts/no-throw-closures": "warn",
        },
      },
      {
        files: ["packages/*/{scripts,src}/**/*.{ts,tsx}"],
        excludeFiles: PORTED_FILES,
        rules: { "tla-ts/no-unnamed-errors": "error" },
      },
      {
        files: ["packages/tla-ts/src/errors.ts"],
        rules: { "no-restricted-imports": ["error", { patterns: ["node:*"] }] },
      },
      {
        files: ["packages/website/**/*.{ts,tsx}"],
        excludeFiles: PORTED_FILES,
        rules: {
          "id-length": [
            "warn",
            { ...ID_LENGTH_OPTIONS, exceptions: [...ID_LENGTH_OPTIONS.exceptions, "x", "y", "z"] },
          ],
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "motion/react",
                  importNames: ["motion"],
                  message:
                    "Render m inside the root LazyMotion. motion bundles every feature into the chunks the home page loads.",
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          "packages/tla-ts/src/java-string.ts",
          "packages/tla-ts/src/prover/**/*.ts",
          "packages/tla-ts/src/typescript/spec/cjs-lexer.ts",
          "packages/tla-ts/src/typescript/v8-syntax/**/*.ts",
        ],
        rules: {
          "id-length": "off",
          "tla-ts/no-abbreviations": "off",
          "tla-ts/no-caches": "off",
          "tla-ts/no-identifier-aliases": "off",
        },
      },
      {
        files: ["packages/*/tests/**/*.test.ts"],
        rules: { "tla-ts/no-mocks": "warn", "tla-ts/no-nondeterministic-tests": "warn" },
      },
      {
        files: ["packages/tla-ts/src/index.ts"],
        rules: { "tla-ts/no-forwarding-modules": "off" },
      },
      {
        files: [
          "**/vite.config.ts",
          "packages/lint-plugin/src/index.ts",
          "packages/tla-ts/tests/setup/build.ts",
          "packages/website/src/app/**/*.tsx",
        ],
        rules: { "import/no-default-export": "off" },
      },
      {
        files: ["packages/website/src/**/*.tsx"],
        rules: { "tla-ts/prefer-cn": "error" },
      },
      {
        files: ["packages/website/src/**/*.tsx"],
        rules: {
          "shadcn/no-raw-colors": "error",
          "shadcn/no-unknown-classes": "error",
        },
      },
      {
        files: ["packages/tla-ts/tests/fixtures/typescript/**/*.ts"],
        rules: { "no-unassigned-vars": "off", "no-constant-binary-expression": "off" },
      },
    ],
    ignorePatterns: ["node_modules", "dist", "coverage", "pnpm-lock.yaml"],
  },
});
