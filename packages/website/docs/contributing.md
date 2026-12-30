# Contributing

This page shows how to set up the TLA-ts repository, run its checks and follow its rules for changes. The rules come from the repository's `README.md` and `AGENTS.md`.

## Set up the repository

The toolchain needs Node 26. The file `.node-version` pins the exact version. vite-plus runs that version once you enable its managed mode:

```shell
vp env on node
```

Clone [the repository](https://github.com/aidenybai/tla-ts), then install and test:

```shell
pnpm install
pnpm test
pnpm dev
```

`pnpm dev` starts the website in `packages/website`. The library is in `packages/tla-ts`, and its unit tests are in `packages/tla-ts/tests/unit`.

## Run the tests that your change affects

Run the test files that your change affects, then push. This command runs one file:

```shell
pnpm --filter tla test tests/unit/cli.test.ts
```

CI runs these commands on each pull request:

```shell
pnpm check
pnpm typecheck
pnpm lint:changed
pnpm test
```

Fix every issue that CI reports. Run one of these commands locally only to reproduce a failure.

## Run the conformance suites

The conformance suites compare TLA-ts with recorded results of the reference tools. This suite runs against TLC's recorded results:

```shell
pnpm --filter tla conformance:fetch
pnpm --filter tla conformance
```

This one runs the TLC and tlapm suites in `packages/conformance` against the built CLI:

```shell
pnpm build
pnpm --filter @tla-ts/conformance fetch-tlc
pnpm --filter @tla-ts/conformance fetch-tlapm
pnpm --filter @tla-ts/conformance conformance
```

This one checks every tracked JavaScript and TypeScript file of 100 selected npm packages at pinned revisions:

```shell
pnpm --filter @tla-ts/conformance fetch-npm
pnpm --filter @tla-ts/conformance conformance:npm
```

Both npm commands accept `--package <name>`. Install each upstream project's dependencies before you check it.

You can also check TLA-ts's own source with TLA-ts. Name files to check only those:

```shell
pnpm --filter tla self-check
pnpm --filter tla self-check src/tlc/summary.ts
```

## Match the reference tools

TLA-ts ports TLC, SANY and tlapm. Five rules govern every change to a port:

- Match the reference tool's semantics and output. When behavior is unclear, run the spec through TLC and compare.
- Read the reference source before you implement. Clone `tlaplus/tlaplus` and search TLC's source. Don't rely on memory.
- Never copy a reference bug. Where the reference gives a wrong answer, crashes or hangs, keep TLA-ts correct.
- Mark each such place with a one-line `// Deviation from <tool>: …` comment and add a test.
- List each deviation in the pull request.

Any other difference from the reference is a bug to fix. [Compatibility with TLC and tlapm](/docs/tlc-compatibility) shows deviations that are in the source today.

Three more rules protect the results a user sees:

- Never add a default or inference that lets a buggy spec pass.
- Never write a solver. `tla tlapm` runs the installed provers, and `src/prover/backends.ts` holds the command of each one.
- Take a test's expected values from the reference tool's output. A bug fix comes with a test that fails without it.

## Name branches and commits

Use a short branch name of at most three words, separated by hyphens. Don't use slashes or type prefixes.

```text
parse-operators
fix-set-equality
cleanup-tests
```

Write commit messages and pull request titles as `type(scope): summary`. The scope is optional.

The valid types are `feat`, `fix`, `docs`, `chore`, `refactor` and `test`.

```text
feat(parser): parse LET and IN
fix(evaluator): compare records by field
test: port TLC set tests
```

Keep each commit and pull request to one concern.

## Next step

Read `AGENTS.md` in the repository root for the full style guide. Then pick a deviation from the [compatibility page](/docs/tlc-compatibility) and read its test to see the pattern a fix follows.
