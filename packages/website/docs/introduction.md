# Introduction

TLA-ts formally verifies TypeScript by transpiling it to TLA+ and model checking it. This page covers what it checks, what it doesn't, who it's for, and what's in these docs.

## What TLA-ts is

TLA-ts is a command, `npx tla`, and a library, `tla`. You pass the command a TypeScript file. TLA-ts transpiles the file into a TLA+ module, then model checks that module.

TLA+ is a language for describing how a system's state changes. A model checker is a program that visits every state a model can reach. It tests a property in each one. TLC is the model checker that ships with TLA+. TLA-ts includes a reimplementation of TLC in TypeScript, so you don't need Java.

Here is a file that TLA-ts can check:

```ts
// counter.ts
let count = 0;

export const increment = () => {
  count += 1;
};

export const small = () => count < 3;
```

The top-level `let` is the state. The exported function that changes state is an action. The exported function that returns a boolean is an invariant, which is a property that must hold in every state.

Run `npx tla counter.ts` and the run fails. TLA-ts prints the three calls to `increment` that take `count` from 0 to 3. [Check your first file](/docs/quickstart) shows the full output.

## What it checks that tests don't

A test runs one sequence of calls that you chose. It passes if that sequence behaves. A bug that needs a different sequence stays hidden until someone writes that sequence down.

TLA-ts doesn't ask you for the sequence. It calls every exported action from every state it has reached, with every value of the action's parameter types. It tests each invariant in each new state. When an invariant returns `false`, TLA-ts prints the calls that led there.

The search is exhaustive over a bounded model. Bounded means each type has a small, fixed set of values. A `number` parameter takes the integers from -3 to 3, and a union of literals takes each literal. [Types and bounds](/docs/types-and-bounds) lists every type.

To cover every integer, prove the file instead with `npx tla tlapm [file].ts`. A proof needs provers on your machine and handles less of TypeScript than a check. [Proving TLA+ and TypeScript](/docs/proving) shows how.

The model is the code. TLA-ts rebuilds the TLA+ module from the TypeScript file on every run. There is no separate specification file to keep in sync.

## What it doesn't do

TLA-ts is an early research preview. Know these limits before you rely on a passing run:

- A passing run means the properties you exported held in the states TLA-ts reached. It doesn't mean the program is correct.
- TLA-ts doesn't support all of TypeScript yet. Some code is translated wrong or not at all.
- Some programs have more states than a run can finish.
- Model checking doesn't replace tests, end-to-end tests or observability. Each one checks a different part of a program.

[Limits](/docs/limits) covers these in detail.

## Who it's for

These docs have two kinds of reader:

- TypeScript developers who don't know formal verification. You write no TLA+ and no proofs. You export a function that says what must stay true, then run one command.
- TLA+ users who want TLC and the TLA+ proof manager (tlapm) without the Java virtual machine. `npx tla Counter.tla` checks a specification, and `npx tla tlapm Module.tla` proves a module with the provers you install.

You can also hand the work to a coding agent. The translation is an ordinary program and not a model call, so it costs no tokens. [Use TLA-ts with a coding agent](/docs/coding-agents) has the prompt.

## What's in these docs

The docs have six parts:

- Start here: this page, [Installation](/docs/installation), [Check your first file](/docs/quickstart) and [Concepts](/docs/concepts).
- Checking TypeScript: how to write state, actions, invariants and temporal properties, and how to read a failure. Start with [State and actions](/docs/state-and-actions).
- TLA+: checking specifications, and proving TLA+ modules and TypeScript files. Start with [Checking TLA+](/docs/checking-tla).
- Guides: worked tasks such as [Find a race condition](/docs/finding-a-race) and [Run TLA-ts in continuous integration](/docs/continuous-integration).
- Reference: the [command line](/docs/cli), the [API](/docs/api), the [errors](/docs/errors) and a [glossary](/docs/glossary).
- Project: [How it works](/docs/how-it-works), [Benchmarks](/docs/benchmarks) and [Contributing](/docs/contributing).

Next, [install TLA-ts](/docs/installation) or go straight to [Check your first file](/docs/quickstart), which needs no install.
