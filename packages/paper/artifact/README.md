# TLA-ts artifact

This artifact reproduces the study numbers in the CAV 2027 tool paper "TLA-ts: Checking and Proving TypeScript Modules with TLA+".

The paper describes TLA-ts 0.0.36 at revision `13806bb`. This tree is the later revision that accompanies the submission. Verdicts are compared with the recorded results in `packages/paper/study/data`. Wall times depend on the machine.

## Host requirements

- Linux x86_64 or arm64
- 4 CPU cores
- 8 GB of memory
- 20 GB of free disk
- Network access during install, to download Node packages, and during the full run, to download test262 and SolidJS
- Node.js 26.15.1
- Bun 1.5.0 or later, to install packages and for the test262 runner
- Git
- Z3, for the proofs in Section 7.5
- TLAPS 1.4.5, which provides LS4 and `ptl_to_trp`

Put `tlapm` and `/opt/tlaps/lib/tlaps/bin` on `PATH`. TLA-ts looks for LS4 on `PATH` when the TLAPS layout uses `lib/tlaps` rather than `lib/tlapm`.

The Docker image installs Node.js, Bun and Z3. On amd64 it also installs TLAPS 1.4.5.

No specialized hardware is required. The artifact does not use a restrictively licensed solver. Z3 is open source.

## Install

From a clone or from the unpacked archive:

```sh
bun install --frozen-lockfile
bun run --cwd packages/tla-ts build
```

Install TLAPS 1.4.5 on x86_64 Linux:

```sh
curl -fsSL -o /tmp/tlaps-inst.bin https://github.com/tlaplus/tlapm/releases/download/v1.4.5/tlaps-1.4.5-x86_64-linux-gnu-inst.bin
chmod +x /tmp/tlaps-inst.bin
/tmp/tlaps-inst.bin -d "$HOME/tlaps"
export PATH="$HOME/tlaps/lib/tlaps/bin:$HOME/tlaps/bin:$PATH"
```

The TLAPS 1.4.5 installer is x86_64 only. On arm64, install LS4 and `ptl_to_trp` another way, or skip the proof runs.

Or build the image:

```sh
docker build -f packages/paper/artifact/Dockerfile -t tla-ts-cav-artifact .
docker run --rm tla-ts-cav-artifact
```

`pack.sh` builds that image and writes `image.tar.gz` into the upload archive when Docker is available.

## Smoke test

The smoke test takes a few minutes. It recomputes `generated.tex` from the recorded results, replays the overview traces, checks one harness and one service, and runs the SolidJS harness when `SOLID_CHECKOUT` is set.

```sh
packages/paper/artifact/run-smoke.sh
```

Expected result: the script prints `smoke test passed`.

To include SolidJS:

```sh
git clone https://github.com/solidjs/solid /tmp/solid
git -C /tmp/solid checkout 1d3594c
SOLID_CHECKOUT=/tmp/solid packages/paper/artifact/run-smoke.sh
```

## Full reproduction

```sh
packages/paper/artifact/run-all.sh
```

This writes new result files under `packages/paper/study/out`. It restores the recorded `services.jsonl` after the service run.

A smaller run uses two faults per selected harness and skips the 369 npm proof faults:

```sh
packages/paper/artifact/run-all.sh subset
```

The full RQ1 run checks 23 harnesses and 439 faults, each with a 60 s limit. On a laptop this can take several hours. The test262 run covers 53,755 files and also takes hours. The npm proof faults take hours when Z3 and LS4 are installed.

## What each command reproduces

| Paper result                                                                        | Command                                                                                                     | Recorded file                                              |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Section 7.1, 23 harnesses, 13 packages, 439 faults, 427 decided, 181 fail, 246 pass | `run-all.sh` runs `study/study.ts` for each line of `study/harnesses.txt`                                   | `study/data/study.jsonl`                                   |
| Section 7.1, fast-check counts 179 and 2                                            | recorded in the same file. `study/tables.ts` prints the macros                                              | `study/data/study.jsonl`                                   |
| Section 7.2, 13 services, violation counts, 30 service faults                       | `study/service/study.ts`                                                                                    | `study/data/services.jsonl`                                |
| Section 7.2, state growth with overlapping calls                                    | `study/service/scale.ts`                                                                                    | `study/data/scale.jsonl`                                   |
| Section 7.3, step engine on, off and differential                                   | `study/modes.ts`                                                                                            | `study/data/modes.jsonl`                                   |
| Section 7.3, test262 51,538 of 53,755 on December 7, 2026                           | `bun run --cwd packages/tla-ts conformance:test262` after `bun run --cwd packages/tla-ts conformance:fetch` | `packages/tla-ts/tests/conformance/test262-runs.json`      |
| Section 7.5, contract faults                                                        | `study/contracts/study.ts`                                                                                  | `study/data/contracts.jsonl`                               |
| Section 7.5, npm proofs and proof faults                                            | `study/prove.ts` and `study/prove-faults.ts`                                                                | `study/data/proofs.jsonl`, `study/data/proof-faults.jsonl` |
| Section 7.6, SolidJS, 34 distinct states                                            | `study/solid/run.ts`                                                                                        | `study/solid/output.txt`                                   |
| Numbers printed in the paper                                                        | `node packages/paper/study/tables.ts`                                                                       | `packages/paper/generated.tex`                             |

Section 7.4 compares TLA-ts with TLC and other checkers. Those conformance counts and benchmark times are not produced by `packages/paper/study`. The overview replay checks the traces in Section 2.

## What may not match

- Times in the paper were measured on an Apple M5 Max. A rerun on another machine changes the times, and a check that finished on that machine can hit a time limit here.
- The paper reports TLA-ts 0.0.36. This artifact builds the revision in the archive.
- The test262 figure is the recorded run from December 7, 2026. A new run uses the current checker and the fetched corpus.
- Proofs need Z3 and, for temporal obligations, LS4 and `ptl_to_trp`. If a prover is missing, the obligation is not proved.
- SolidJS is not in this repository. Check out `1d3594c` before the harness run.

## Zenodo

Do not upload from this script. `pack.sh` builds `tla-ts-cav-artifact.zip` and prints its SHA256. Upload that zip from the author's Zenodo account. Then set `\zenodoDOI` in `packages/paper/paper.tex` to the DOI and rebuild the paper.

```sh
packages/paper/artifact/pack.sh
```
