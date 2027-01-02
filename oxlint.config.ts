import { defineConfig } from "oxlint";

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
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import"],
  jsPlugins: ["@shadcn/lint", "@tla-ts/lint-plugin", "eslint-plugin-regexp"],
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
            pathGroupOverrides: [{ pattern: "lodash-es/*.js", action: "ignore" }],
          },
        ],
        "import/no-cycle": "error",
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
        "typescript/parameter-properties": ["error", { prefer: "class-property" }],
        "unicorn/catch-error-name": "warn",
        "unicorn/filename-case": ["error", { case: "kebabCase" }],
        "unicorn/no-array-for-each": "warn",
        "unicorn/prefer-ternary": "warn",
        "tla-ts/boolean-prefix": "warn",
        "tla-ts/no-abbreviations": "warn",
        "tla-ts/no-alias-imports": "warn",
        "tla-ts/no-bare-catch": "error",
        "tla-ts/no-boxed-let": "error",
        "tla-ts/no-chain-recursion": "error",
        "tla-ts/no-comments": "warn",
        "tla-ts/no-destructuring": "warn",
        "tla-ts/no-forwarding-modules": "warn",
        "tla-ts/no-identifier-aliases": "error",
        "tla-ts/no-inline-exported-types": "warn",
        "tla-ts/no-nested-types": "warn",
        "tla-ts/no-passthrough-functions": "error",
        "tla-ts/no-positional-flags": "error",
        "tla-ts/no-single-use-variables": "error",
        "tla-ts/no-throw-helpers": "warn",
        "tla-ts/no-timeouts": "warn",
        "tla-ts/no-unpassed-parameters": "warn",
        "tla-ts/prefer-arrow-functions": "error",
        "tla-ts/require-parent-nodes": "error",
      },
    },
    {
      files: ["packages/*/src/**/*.{ts,tsx}"],
      excludeFiles: PORTED_FILES,
      rules: {
        "regexp/no-super-linear-backtracking": "error",
        "tla-ts/no-caches": "warn",
        "tla-ts/no-module-state": "warn",
      },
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
        "tla-ts/no-joined-keys": "error",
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
        "tla-ts/no-context-spread": "error",
        "tla-ts/no-direct-spawns": "error",
        "tla-ts/no-fs-import": "error",
        "tla-ts/no-generated-destructuring": "error",
        "tla-ts/no-message-matching": "error",
        "tla-ts/no-newer-node-apis": "error",
        "tla-ts/no-optional-closures": "warn",
        "tla-ts/no-throw-closures": "warn",
        "unicorn/no-instanceof-builtins": [
          "error",
          {
            include: [
              "Error",
              "EvalError",
              "RangeError",
              "ReferenceError",
              "SyntaxError",
              "TypeError",
              "URIError",
            ],
          },
        ],
      },
    },
    {
      files: ["packages/*/{scripts,src}/**/*.{ts,tsx}"],
      excludeFiles: PORTED_FILES,
      rules: { "tla-ts/no-unnamed-errors": "error", "tla-ts/no-whole-env": "error" },
    },
    {
      files: ["packages/*/{scripts,src}/**/*.{ts,tsx}", "packages/*/vite.config.ts"],
      excludeFiles: PORTED_FILES,
      rules: { "tla-ts/no-replacement-strings": "error" },
    },
    {
      files: ["packages/tla-ts/src/errors.ts"],
      rules: {
        "no-restricted-imports": ["error", { patterns: ["node:*"] }],
        "tla-ts/no-message-matching": "off",
      },
    },
    {
      files: ["packages/tla-ts/src/environment.ts"],
      rules: { "tla-ts/no-joined-keys": "off" },
    },
    {
      files: ["packages/tla-ts/src/environment-variables.ts"],
      rules: { "tla-ts/no-whole-env": "off" },
    },
    {
      files: ["packages/tla-ts/src/realm-checks.ts"],
      rules: { "unicorn/no-instanceof-builtins": "off" },
    },
    {
      files: ["packages/tla-ts/src/{cli/shared-groups,prover/run-process}.ts"],
      rules: { "tla-ts/no-direct-spawns": "off" },
    },
    {
      files: ["packages/tla-ts/src/{step-engine/native-ops,typescript/symbolic/patterns}.ts"],
      rules: { "tla-ts/no-replacement-strings": "off" },
    },
    {
      files: [
        "packages/tla-ts/src/{codegen,coverage,dependencies,environment,evaluate,js-tla-*,plain-module,successors,typed-tier*,values}.ts",
        "packages/tla-ts/src/{obligations,pcal,prover,sany,step-engine}/**",
        "packages/tla-ts/src/typescript/v8-syntax/**",
        "packages/conformance/tests/npm-packages/**",
      ],
      rules: { "tla-ts/no-positional-flags": "off" },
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
      rules: {
        "tla-ts/no-leftover-directories": "error",
        "tla-ts/no-mocks": "warn",
        "tla-ts/no-nondeterministic-tests": "warn",
      },
    },
    {
      files: ["packages/tla-ts/src/index.ts"],
      rules: { "tla-ts/no-forwarding-modules": "off" },
    },
    {
      files: [
        "**/vite.config.ts",
        "oxlint.config.ts",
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
  ignorePatterns: [
    "node_modules",
    "dist",
    "coverage",
    "packages/tla-ts/tests/conformance/lean-web",
  ],
});
