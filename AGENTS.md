tla-ts interprets and model checks TLA+ specs in TypeScript, without the JVM. `packages/tla-ts` is the library. `packages/tla-ts/tests/unit` holds its unit tests.

When implementing anything in this project, clone `tlaplus/tlaplus` locally and search TLC's source to understand the relevant TLA+ semantics. Do not rely on memory or assumptions.

## tla-ts rules

- Match TLC's semantics. When behavior is unclear, run the spec through TLC and compare. `bun run --cwd packages/conformance compare <spec or folder> [TLC options]` runs both on your current `src` and caches TLC's output.
- In a script, run TLC with `java -Djava.io.tmpdir=<folder> @<repo>/packages/conformance/.oracles/tlc.args tlc2.TLC`, and delete the folder when the script ends. TLC leaves a directory there on every run. The file sets a 1 GB heap and only the C1 compiler, so add `-Xmx4g -XX:TieredStopAtLevel=4` after it for a model with a million states or more.
- Match SANY and tlapm the same way. Read the reference source at the commit the port tracks, and compare output byte for byte.
- Never copy a reference bug. Where the reference gives a wrong answer, crashes or hangs, keep tla-ts correct, add a one-line `// Deviation from <tool>: …` comment and a test, and list the deviation in the PR. Any other difference from the reference is a bug to fix.
- Never port unsound reference behavior, such as tlapm's equality of sets that checks only the first inclusion.
- Never add a default or inference that lets a buggy spec pass. tla-ts doesn't infer a top-level `process.exit()` that skips initial states, because that would turn a buggy invariant into a filter.
- Never write a solver in TypeScript. Run the installed ones, as tlapm does, with the commands in `src/prover/backends.ts`. If a prover isn't installed, name it and say where to get it, and never count its obligation as proved.
- Keep the public API small. Justify every new export.
- Design a new API from its call sites. Write the real calls with real inputs, failure cases included, before the implementation or its types.
- Throw named errors from `src/errors.ts` and let them propagate. Do not wrap them in helpers such as `fail()`.
- Do not add timeouts unless asked.

## Verifying changes

Run the test files your change affects, then push. CI runs `bun run check`, `bun run typecheck`, `bun run lint:changed` and every test on each pull request. Fix every issue it reports before you finish. Run one of these locally only to reproduce a failure.

`bun run lint:changed` lints the lines your branch changes with the rules in `packages/lint-plugin`. Do not disable a rule to pass.

## Branch names

Use a short branch name of at most three words, separated by hyphens. Do not use slashes or type prefixes such as `feat/` or `fix/`.

Examples: `parse-operators`, `fix-set-equality`, `cleanup-tests`.

## Worktrees

Leave the conformance suite out of a new worktree. Its 63,000 files take 260 MB of the 360 MB that a full checkout writes, and only the scripts and tests of `packages/conformance` read them.

```sh
git worktree add --no-checkout -b NAME ../tla-ts-NAME origin/main
git -C ../tla-ts-NAME sparse-checkout set --no-cone '/*' '!/packages/conformance/test/'
git -C ../tla-ts-NAME checkout
```

Run `git sparse-checkout disable` in the worktree before you run the suite or that package's tests, which otherwise fail with `ENOENT`. After your PR merges, remove your worktree with `git worktree remove`.

## Commits and PR titles

Use conventional commit messages and PR titles: `type(scope): summary`.

Valid types are `feat`, `fix`, `docs`, `chore`, `refactor`, and `test`. Scopes are optional. Use the affected area when helpful, such as `parser`, `evaluator`, or `checker`.

Examples: `feat(parser): parse LET and IN`, `fix(evaluator): compare records by field`, `test: port TLC set tests`.

Keep each commit and PR to one concern. Never merge with failing CI, and merge only when asked.

Follow the writing rules below for PR descriptions.

## Long commands

- Run a command that takes over a minute in the background, and do other work until its completion notice arrives.
- Do not wait for your own background command with `sleep`, an `until` loop or repeated reads of its log. The notice arrives without them.
- Wait in a loop only for something that sends no notice, such as another session's job. Give the loop an exit condition. Never use a bare `sleep`.

## Writing

Follow these steps for documentation, technical prose, and PR descriptions.

1. Fetch and read [the current writing rules](https://aidenybai.com/blog/write.md).
2. Read the code, docs, and history behind the subject. If they don't answer a question, ask instead of guessing.
3. Pick the content type from the rules. Outline the headings, then draft each section.
4. Check the text against every rule. After you revise, check the revised text again.

Change the README only in the root Development section, and keep it short. Do not add package READMEs or other `.md` files. Document a new option with a one-line comment on its field in the TypeScript interface.

## Style guide

- Keep code clean, elegant, and simple. YAGNI. Build for the inputs that exist, with no speculative options, parsers or guards.
- Remove unused code: exports, parameters, fields, branches, and options nobody passes. A field that is written but never read is unused.
- Don't repeat yourself. Grep `src` for an existing helper before you write one.
- Use TypeScript for all project-authored code.
- Prefer `const`. Use ternaries or early returns instead of reassignment and `else`. Keep `let` in loops, accumulators and hot paths.
- Do not box a value to avoid `let`. Write `let end = 0`, not `const end = { value: 0 }`, even when a closure captures it.
- Use arrow functions and kebab-case file names. Keep classes where the code has them, mostly in hot checker code.
- Avoid `any`. Use `unknown` for input that isn't parsed yet.
- Avoid `as` unless necessary. Narrow with a discriminant, `in`, `typeof`, `instanceof`, or a type guard that verifies its claim. Prefer `satisfies` or a generic argument to a cast. Do not use `!`.
- Never use star imports or alias imports, such as `import { resolve as pathResolve }`.
- Omit file extensions in relative imports: `./core`, not `./core.js`. Use `import type` for type-only imports.
- Use Bun for project scripts. `scripts/run.ts` bundles and runs them with Bun, and runs only the scripts in its `NODE_SCRIPTS` with Node, because they replay or record Node's behavior. To compare the runtimes, pass `--host tla-ts-node` to the conformance suite or set `BENCHMARK_RUNTIME=node` for a benchmark. Do not add tsx.
- Use TypeScript interfaces over types. Keep them at module scope. Use `type` only for unions, tuples and function signatures. Make an inline object type an interface when it appears twice or in an exported signature.
- Model variants as a discriminated union with a `kind` field, not as optional fields whose presence depends on the kind. Shape types so an illegal state can't be built.
- Keep independent options independent. Take an options object with one named field per option, not a trailing positional boolean or one function per combination.
- Rely on type inference. Add annotations only for exports.
- Do not extract single-use helpers or variables. Inline them at the call site unless the helper is reused, hides a complex boundary, or has a name that clarifies the caller.
- Avoid `try`/`catch` where possible. Remove a `catch` that only rethrows.
- Use descriptive names. Avoid one or two character names, including loop indices and callback parameters.
  - In `.map()`, use `innerX` instead of `x`.
  - Use `isMoved` instead of `moved`. Start booleans with `is`, `has`, `should` or `did`.
  - Use `get`, `set`, and `use` prefixes. Start every function name with a verb.
  - Name an unused parameter `_value` or `_index`, not `_`.
- Use dot notation instead of destructuring, so `obj.a` keeps its context. Destructuring a tuple that a call returns, and `for (const [key, value] of map)`, are fine. Never destructure parameters.

## Structure

- Group code by feature, such as `src/sany` or `src/prover/smt`, not by layer.
- Prefer fewer folders. Split a large file into files next to it. Create a folder only for a feature with many files, such as SANY or a prover backend.
- Split a file that mixes concerns along those concerns, as #514 did for `check.ts`, the SANY `generator.ts` and `cli/tlc.ts`.
- Keep shared logic in one module. Keep a decision such as backend order in one table, so a change touches one place.
- Give each module one decision to hide, such as a file format or backend order. A change to that decision should change no caller outside the module.
- Do not add files that only forward, barrels, or wrappers that only pass a call through. Inline a layer that repeats the methods and arguments of the layer below it, and a module that hides no decision.
- Do not keep mutable state at module level, such as counters. Pass state explicitly.
- Store each fact once and derive every other value, instead of keeping two copies in sync. Store a computed value only when it must not change after its inputs change.
- Put decisions in pure functions that take values and return a value. Keep I/O, such as file reads, console output and exit codes, in the caller. Leave trivial glue as it is.
- Validate input where it enters: CLI arguments, config files and specs. Parse it into a type that holds the checked result. Trust the types inside, and delete guards that can't fire.
- Fix the root cause. Do not hide a bad state with a guard, clamp, retry or swallowed error where it surfaced. Find what produced it, and fix every place with the same fault.
- Use a `Map` for a table keyed by names from user input. A plain object finds `constructor`, `toString` and `__proto__` on `Object.prototype`.
- Do not recurse on user input without a bound.
- Remove `export` from a name used only in its own file, unless an exported signature mentions it. The build emits declarations and fails with TS4023.
- Keep code the playground runs safe for the browser. `src/errors.ts` has no `node:` imports. The CLI imports the TypeScript compiler lazily, and `src/index.ts` doesn't export it.

## Ported code

- Mirror the upstream source function for function. Do not restructure a ported algorithm or merge functions that are separate upstream. Fix a port the way upstream does.
- Short names that mirror upstream variables may stay in dense numeric code. Elsewhere, use descriptive names, and do not rename toward terse upstream abbreviations such as `process2`.
- Treat creation order as output. SANY's node order shows in its output. In the SMT encoder, it sets the order of the declarations and axioms, and with it the solver's search.

## Refactors

A refactor changes no output. It keeps these exactly as they are:

- String literals, messages, regexes, numbers and hash inputs
- Template string contents, such as TLA+ specs, expected output and SMT-LIB text
- Evaluation order, iteration order and the error class thrown
- The order in which objects, ids and fresh names are created
- Calls made only for a side effect, such as an id allocation or a call that throws on bad input

## Simplifying

A simplification is a refactor that removes concepts, state, indirection or work. Measure it by those, not by lines.

- Keep every feature, public API, error class and lifecycle guarantee. Ask before you remove a feature.
- Skip cosmetic rewrites, and edits that move complexity into a neighboring file. A pass that changes nothing is a valid result.
- Ask how you would delete half of the code and keep the same behavior.
- On a repeat pass, read the current files and their callers again, not only the last diff. A fix can expose new redundancy.
- Run the affected tests and `bun run typecheck` after each batch of edits. Report what you couldn't verify.

## Audits

- Pin a commit before you audit. Cite each finding by file and line at that commit.
- Try to disprove each finding first. A guard, a test or a comment can show that the code is intentional.
- Rank a spot higher when several independent passes report it.
- Group the findings that survive into small refactors, one concern each.

## Comments

Aim for zero comments. Delete a comment unless it is one of these:

- A tool directive, such as `eslint-disable` or a shebang
- `// HACK: reason` on a hack, such as a `setTimeout`
- One-line JSDoc on what `src/index.ts` exports, except on fields whose name already says it
- One line on a quirk of TLC, SANY, tlapm, a prover, V8, Node or Bun that the code copies and a reader would otherwise "fix"
- `// Deviation from <tool>: …` where tla-ts corrects a bug in the reference
- An issue or spec link for a constraint the code can't express

Delete everything else, including:

- What a function, field, constant or branch is or returns
- Upstream names used as labels, such as `// decl_info::hash`, which belong in the identifier if they matter
- Notes that restate ordinary parity, such as "TLC prints X before Y"
- Banners, step narration, commented-out code, and TODOs without an issue link
- Paragraphs that justify a workaround

If a workaround needs a paragraph to justify it, fix the code. If a comment explains a vague name, rename the symbol. Do not shorten a comment that should go into a smaller one. A `\*` or `(* *)` inside a string is TLA+, not a TypeScript comment. Before you commit, check each added `//` line in the diff against this list.

## Performance

- Redesign the data instead of adding a cache: flat arrays indexed by integer id, packed bits, and ids end to end. A getter that maps an id back to an object costs more than it saves.
- Do not add caches. Before you remove one, grep for `Set`, `Map` and `===` uses of the cached objects, since code may rely on their identity.
- Measure before you move to a structure of arrays. V8 reads an object field in cache faster than a column in a typed array.
- Treat the checker and the evaluator as hot. On a path that runs per state or term:
  - Add no allocation, closure, spread, `slice`, iterator or wrapper object.
  - Keep `for` loops. Do not turn them into `.map`, `.filter`, `.reduce` or `for...of`.
  - Keep a class's field order and the fields its constructor sets. Initialize a new field in the constructor.
  - Keep monomorphic calls monomorphic. Keep functions that are duplicated or inlined by hand on purpose.
  - Keep closures that capture locals out of throw sites. V8 allocates the captured locals on every call, even when nothing throws. Pass the values to a module-level function instead.
- Allocate an array at its final size when you know it. `push` and `[...a, b]` leave up to 17 slots of slack in stored values.
- Index arrays in code built for `new Function` instead of destructuring them. Destructuring runs the iterator protocol, and most generated code runs in V8's interpreter.
- Read `node:fs` through `fileSystem` from `src/file-system.ts`. An import of it builds its ESM namespace, which loads `fs/promises`, readline and the fs streams on every CLI start.
- Judge a perf change by instruction counts across the corpus, not a few specs. A V8 flag that saved 3.7% on 6 specs saved 0.7% on all 643 models.
- Build both sides the same way, since `bun run build` minifies and the test setup doesn't. Run the baseline against itself first to learn the noise.

## Testing

- Avoid mocks. Use `globalThis` only when nothing else works.
- Test behavior, not implementation. Do not copy logic into tests.
- Make tests deterministic.
- Prefer specs ported from `tlaplus/Examples` and TLC's own tests over synthetic fixtures.
- Take expected values from the reference tool's output. A bug fix comes with a test that fails without it.
- Never weaken a test to make it pass. Fix the cause. A refactor never changes an assertion, expected value, title or input.
- Keep each `it` under about 1.5 s on an idle machine. Split slow cases into separate `it`s instead of adding timeouts. A file whose cases each check a whole model belongs in `SLOW_TESTS` in `packages/tla-ts/vite.config.ts`.
- Remove the temporary directories a test creates. Do not commit the `*_TTrace_*` files that test runs leave.

## Website

- Build `packages/website` from compound components. Merge class names with `cn` from the `cn` package.
- Run react-doctor on changed components.
