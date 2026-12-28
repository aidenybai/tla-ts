# Installation

TLA-ts ships as the npm package `tla`, which provides the `tla` command and a library. This page shows how to run it with and without an install, and how to confirm which version you have.

## Run it without installing

You need Node.js and npm. Run the command through `npx` and pass it a file:

```shell
npx tla counter.ts
```

The command checks TypeScript files and TLA+ specs, and proves both:

```shell
# transpile TypeScript to TLA+ and check it
npx tla counter.ts

# check a TLA+ spec
npx tla Counter.tla

# prove a TLA+ module, or the invariants of a TypeScript file
npx tla tlapm Module.tla
npx tla tlapm counter.ts
```

`tla tlapm` runs provers such as Z3 and Zenon, which don't come with the npm package. [Proving TLA+ and TypeScript](/docs/proving) shows how to install them.

## Add it to a project

Install the package when you want a fixed version in `package.json`, or when you want to call the library:

```shell
npm install tla
```

The package exports these functions: `compile`, `check`, `prove`, `parseModule`, `parseConfig` and `formatValue`. [API](/docs/api) documents each one.

```ts
import { check, compile } from "tla";
```

`compile` runs in Node only. To check TypeScript in a browser, use the [playground](https://tla-ts.com/playground).

## Which Node version you need

The package doesn't declare a minimum Node version. Its `package.json` has no `engines` field.

The output in these docs comes from Node 26.15.1. The repository's own toolchain pins Node 26 in `.node-version`. Use Node 26 if you want the same behavior as these pages.

## Confirm the version

The command has no `--version` flag. Every run prints the version on its first line instead. Run the command with no file to see it:

```shell
npx tla
```

```text
TLC2 Version 0.0.25 (rev: tla-ts)
Error: Error: Missing input TLA+ module.
Usage: java tlc2.TLC [-help] [-option] inputfile
```

The first line names the package version, here `0.0.25`. The banner says `TLC2` because TLA-ts prints the same output format as TLC. The run exits with status 1 because it had no input.

## Print the options

Pass `-help` or `-h` to print the option list:

```shell
npx tla -help
```

The text is TLC's own help page, because the command takes TLC's options. Options start with one dash. `--help` and `--version` are not options, and the command rejects them with `unrecognized option`.

[Command line](/docs/cli) lists the options that TLA-ts supports for each kind of input.

## Files a run writes

A check of a TypeScript file writes nothing. Two other commands write files:

- A failing check of a TLA+ spec writes `Spec_TTrace_<number>.tla` and `Spec_TTrace_<number>.bin` next to the spec. They hold the trace as a TLA+ specification. Pass `-noGenerateSpecTE` to skip them.
- `tla tlapm` keeps its results in `.tlacache` in the current folder, and `prove` keeps them in `.tla-proofs`.

Add `*_TTrace_*`, `.tlacache` and `.tla-proofs` to `.gitignore` if you use these commands.

## Next step

Write a seven-line file and watch a run fail in [Check your first file](/docs/quickstart).
