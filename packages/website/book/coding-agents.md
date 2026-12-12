# Use TLA-ts with a coding agent

A coding agent can run `npx tla`, read the violation, and report it to you before it edits anything. This page gives the prompt, explains what the agent reads, and shows the output it has to interpret.

## The prompt

Paste this prompt into your coding agent:

```text
Read https://tla-ts.com/llms.txt, then use TLA-ts to formally verify the TypeScript code in this project. Show me each violation it finds with the steps that cause it, and ask before you change any code.
```

The prompt has three instructions:

1. Read `llms.txt`, so the agent learns the tool from its documentation.
2. Report each violation with its steps, so you see the trace and not a summary.
3. Ask before changing code, so you decide whether the bug is in the code or in the property.

## What llms.txt gives the agent

`https://tla-ts.com/llms.txt` is a short index written for language models. It states the command, `npx tla [file].ts`, and links to these pages:

- The README as markdown, with the command line, the API reference and the benchmarks
- The essay on why TLA-ts exists
- The playground
- The GitHub repository and the npm package

The agent needs no install step, because `npx tla [file].ts` runs without one.

## What the agent runs

The agent runs one command per file:

```shell
npx tla counter.ts
```

TLA-ts transpiles the file to TLA+ and model checks it. The translation is an ordinary program and not a model call, so the run itself costs no tokens. The agent spends tokens only to read the output.

For this counter, the output is 24 lines:

```ts
let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
```

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Running breadth-first search Model-Checking with fp 66 and seed -7206539922056953659 with 1 worker on 12 cores with 4288MB heap and 64MB offheap memory [pid: 90074] (Darwin 25.6.0 arm64, Node.js 26.5.1 64bit, MSBDiskFPSet, DiskStateQueue).
Parsing file counter.ts
Starting... (2026-12-11 18:25:58)
Computing initial states...
Finished computing initial states: 1 distinct state generated at 2026-12-11 18:25:59.
Error: Invariant small is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
count = 0

State 2: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 1

State 3: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 2

State 4: <increment line 693, col 14 to line 693, col 55 of module ProgramCode>
count = 3

4 states generated, 4 distinct states found, 0 states left on queue.
The depth of the complete state graph search is 4.
Finished in 03s at (2026-12-11 18:25:59)
Trace exploration spec path: ./Program_TTrace_1797042356.tla
```

## What the agent should report

A useful report has the three facts the output carries:

- The property that failed. `Error: Invariant small is violated.` names the exported function.
- The steps. Each `State` header names the action that ran, and the lines under it give the state after the call.
- The exit status. The command exits with 0 when the run passes and 12 when an invariant fails.

The exit status lets the agent tell a pass from a failure without parsing text. [Run TLA-ts in continuous integration](/book/continuous-integration) lists the statuses.

The line and column in a `State` header point into `ProgramCode`, the TLA+ module that TLA-ts generates. They are not positions in your file. The agent should match steps to your code by action name and by the state values.

## Why the agent asks first

A violation has two possible causes. The code is wrong, or the property says something you didn't mean. For the counter, the fix could be a guard in `increment`, or it could be a different bound in `small`. Only you know which one matches your intent.

The properties also come from somewhere. If the agent writes the invariants, read them. A passing run means those invariants held. It doesn't mean the program is correct.

## Clean up after a failing run

A failing run writes `Program_TTrace_<number>.tla` and a `.bin` file next to the checked file. Ask the agent to pass `-noGenerateSpecTE`, which stops the command from writing them:

```shell
npx tla counter.ts -noGenerateSpecTE
```

## Where the agent puts models

An agent can add invariants to an existing file as exported functions. It can also write a model that's separate from your code. Name that file `[name].tla.ts`, such as `counter.tla.ts`. [Separate models](/book/separate-models) covers when to use each.

## Next step

Give the agent a worked target. [Find a race condition](/book/finding-a-race) models two clients that read a balance and write it back. The model is 20 lines, short enough to paste into a prompt.
