# Installation

TLA-ts ships as the npm package `tla`, which provides the `tla` command and a library. This page shows how to run it with and without an install, and how to confirm which version you have.

## Run it without installing

You need Node.js and npm. Run the command through `npx` and pass it a file:

```shell
npx tla counter.ts
```

The command takes three kinds of input:

```shell
# transpile TypeScript to TLA+ and check it
npx tla counter.ts

# check a TLA+ spec
npx tla Counter.tla

# prove a TLA+ module with TLAPM
npx tla tlapm Module.tla
```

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

The output in these docs comes from Node 26.5.1. The repository's own toolchain pins Node 26 in `.node-version`. Use Node 26 if you want the same behavior as these pages.

## Confirm the version

The command has no `--version` flag. Every run prints the version on its first line instead. Run the command with no file to see it:

```shell
npx tla
```

```text
TLC2 Version 0.0.21 (rev: tla-ts)
Error: Error: Missing input TLA+ module.
Usage: java tlc2.TLC [-help] [-option] inputfile
```

The first line names the package version, here `0.0.21`. The banner says `TLC2` because TLA-ts prints the same output format as TLC. The run exits with status 1 because it had no input.

## Print the options

Pass `-help` or `-h` to print the option list:

```shell
npx tla -help
```

The text is TLC's own help page, because the command takes TLC's options. Options start with one dash. `--help` and `--version` are not options, and the command rejects them with `unrecognized option`.

[Command line](/docs/cli) lists the options that TLA-ts supports for each kind of input.

## Files a failing run writes

When a run finds a violation, it writes two files next to the file you checked:

- `Program_TTrace_<number>.tla`
- `Program_TTrace_<number>.bin`

They hold the failing trace as a TLA+ specification. Add `Program_TTrace_*` to `.gitignore`, or pass `-noGenerateSpecTE` to stop the command from writing them.

## Next step

Write a seven-line file and watch a run fail in [Check your first file](/docs/quickstart).
