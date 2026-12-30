# Bugs found

> An open index of JavaScript and TypeScript bugs found with formal verification. Each entry has a model, the steps that break it and a patch.

You are helping someone find a bug in an npm package, audit a bug in the index, or submit a bug they found. Go to the section for the task they gave you. If they didn't choose one, ask which they want before you do anything else.

## Read the index

- https://tla-ts.com/bugs.json lists every bug with its `slug`, `project`, source `file`, `finder`, `title`, `summary` and links. It's about 500 KB, so download it and search the file.
- `https://tla-ts.com/bugs/[slug].json` holds one report: the bug, the model, the failing steps and the patch.
- `https://tla-ts.com/bugs/[slug]` is the same report as a web page.

## Before you start

Read https://tla-ts.com/llms.txt and install the skill it names. It explains how to write a model, run the checker and read a failure.

If a bug is a security vulnerability, don't open a public issue or pull request. Tell the person, and help them report it privately through the package's security policy.

## Find a bug

1. If the person hasn't named a package, suggest three and let them choose. Prefer a package on GitHub with pure functions and few dependencies, whose docs state a rule you can check.
2. Search `bugs.json` for the project. The index lists one bug for each source file, so choose a file that isn't in it. Reports that turned out to be wrong are in [withdrawn-bugs.ts](https://github.com/aidenybai/tla-ts/blob/main/packages/website/scripts/withdrawn-bugs.ts). Don't repeat one.
3. Take the rule from the package's docs or tests. Don't invent one. If neither settles what's correct, ask the person.
4. Write a `[name].tla.ts` model that imports the package. Don't copy the package's code into the model, because then you check the copy. Give each action the inputs that people use, and include inputs that already work.
5. Run `npx tla [name].tla.ts`.
6. If the rule breaks, run the same calls in plain Node with the latest release. If Node doesn't show the bug, the model is wrong, so fix the model.
7. Read the package's issues, its changelog and the code around the bug. Stop if the behavior is intentional or already fixed on the default branch.
8. Write the smallest patch that fixes the cause. Run the model and the package's own tests with the patch. Inputs that worked before must still work.

Show the person the rule, the steps that break it and the patch. If they want to add the bug to the index, continue with [Submit a bug](#submit-a-bug).

If the rule holds, change it on purpose and confirm that the model fails. Then tell the person which rule you checked and for which values. The rest of the package is still unchecked.

## Audit a bug

1. Let the person choose a bug from the index, and read its report.
2. Read the package's docs, tests and issues. Confirm that the rule in the model matches them, and that the behavior isn't intentional.
3. Run the calls from the failing steps in plain Node with the latest release. Confirm that the bug is still there.
4. [Set up the repository](#set-up-the-repository) and rerun the report:

   ```shell
   bun run --cwd packages/conformance check:npm-studies --study [slug]
   ```

   If the report names a different command, use that one.

5. Try inputs that the model leaves out, with and without the patch. The patch must not break an input that worked.

Tell the person what you checked. If something is wrong, offer to send a pull request:

- If the rule or the bug is wrong, add the slug to `packages/website/scripts/withdrawn-bugs.ts`.
- If the package fixed the bug, add the slug to `ARCHIVED_SLUGS` in `packages/website/scripts/fixed-bugs.ts`. Its page stays up, and the list leaves it out.
- If the text, the model or the patch is wrong, correct the entry in `packages/conformance/npm-studies.ts` and rerun the check.

## Submit a bug

You need a model that fails, a patch that makes it pass, and a package whose source is on GitHub.

### Set up the repository

Use Node 26 and Bun. Fork https://github.com/aidenybai/tla-ts, then run these in your clone:

```shell
bun install --frozen-lockfile
bun run --cwd packages/tla-ts build
```

### Add the report

1. Find the package in `packages/conformance/npm-repositories.json` and `packages/conformance/npm-extra-repositories.json`. If neither has it, add its `name`, `repository` and `commit` to `npm-extra-repositories.json`. Use the full commit hash, and a repository URL that ends in `.git`.
2. Add an entry to the last array in `packages/conformance/npm-studies.ts`. Copy the shape of an entry near it:

   | Field                        | Value                                                                  |
   | ---------------------------- | ---------------------------------------------------------------------- |
   | `name`, `version`, `project` | The npm name, the release you checked and the project's display name   |
   | `finder`                     | The GitHub username of the person who found the bug                    |
   | `slug`                       | A unique name for the URL, such as `color2k-lower-contrast-black-text` |
   | `file`, `line`               | Where the bug is at that commit                                        |
   | `title`, `summary`           | What went wrong, in one sentence each                                  |
   | `example`                    | How a user runs into the bug                                           |
   | `cause`                      | Why it happens and what the patch changes                              |
   | `model`                      | The model. It imports the checkout from `./package/`                   |
   | `property`                   | What the actions do and what the invariant requires                    |
   | `invariant`                  | The name of the function that fails                                    |
   | `action`                     | One call that breaks the invariant, such as `emit(true, false)`        |
   | `observation`                | The variable that holds the result                                     |
   | `actual`, `expected`         | Its value without and with the patch                                   |
   | `trace`                      | The failing steps from TLA-ts, without line numbers                    |
   | `states`                     | The number of distinct states with the patch                           |
   | `patch`                      | The output of `git diff` in the package                                |

   If the source needs a bundler, set `entry` to its entry file and `bundle` to `"node"` or `"browser"`. The model then imports `./module.js`.

   Ask the person which GitHub username to credit, and don't guess it. Credit the person, not the agent. The bug's page and the list of contributors show the name.

3. Record the model for the website:

   ```shell
   bun run --cwd packages/conformance generate:bug-models [slug]
   ```

4. Check the report. This runs the action and the model on the package, first without the patch and then with it:

   ```shell
   bun run --cwd packages/conformance check:npm-studies --study [slug]
   ```

5. Run `bun run check` and `bun run typecheck`. Run `bun run dev` and read the report at `/bugs/[slug]`.

### Open the pull request

1. Show the person the report and the patch. Ask before you open anything in public.
2. Open a pull request to `aidenybai/tla-ts` titled `feat(conformance): add a [project] bug report`. Include the package and version, the rule and where the docs state it, the output of `check:npm-studies`, and a link to the upstream issue if there is one.
3. Offer to send the same patch to the package. Follow its contributing guide.
