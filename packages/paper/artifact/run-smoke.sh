#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
PAPER="$ROOT/packages/paper"
CLI="$ROOT/packages/tla-ts/dist/cli.js"
HARNESS_DIR="$ROOT/packages/conformance/tests/npm-packages"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

need() {
  if ! command -v "$1" >/dev/null; then
    echo "missing $1" >&2
    exit 1
  fi
}

need node
need bun

NODE_VERSION="$(node -p 'process.versions.node')"
if [ "$NODE_VERSION" != "26.15.1" ]; then
  echo "Node.js 26.15.1 is required, found $NODE_VERSION" >&2
  exit 1
fi

if [ ! -f "$CLI" ]; then
  echo "building the TLA-ts CLI"
  (cd "$ROOT" && bun run --cwd packages/tla-ts build)
fi

echo "recomputing the paper numbers from the recorded results"
cp "$PAPER/generated.tex" "$WORK/generated.tex"
(cd "$PAPER" && node study/tables.ts >/dev/null)
if ! cmp -s "$PAPER/generated.tex" "$WORK/generated.tex"; then
  echo "generated.tex does not match the recorded study data" >&2
  exit 1
fi

echo "replaying the overview traces in Node.js"
(cd "$PAPER" && node study/overview/replay.ts)

echo "checking one unmodified harness"
(
  cd "$HARNESS_DIR"
  node "$CLI" -noTE -workers 1 -fp 0 -seed 0 lru-cache-visits.ts
) | tee "$WORK/harness.txt"
if ! grep -q "Model checking completed. No error has been found." "$WORK/harness.txt"; then
  echo "lru-cache-visits.ts did not pass" >&2
  exit 1
fi

echo "checking one unmodified service"
SERVICE="$WORK/bank-mutex"
mkdir -p "$SERVICE"
cp -R "$PAPER/study/service/cases/bank-mutex/." "$SERVICE/"
ln -s "$PAPER/node_modules" "$SERVICE/node_modules"
(
  cd "$SERVICE"
  node "$CLI" -noTE -workers 1 src
) | tee "$WORK/service.txt"
if ! grep -q "Model checking completed. No error has been found." "$WORK/service.txt"; then
  echo "bank-mutex did not pass" >&2
  exit 1
fi

if [ -n "${SOLID_CHECKOUT:-}" ]; then
  echo "running the SolidJS harness"
  (cd "$PAPER" && node study/solid/run.ts "$SOLID_CHECKOUT") | tee "$WORK/solid.txt"
  if ! grep -q "34 distinct states" "$WORK/solid.txt"; then
    echo "SolidJS harness did not report 34 distinct states" >&2
    exit 1
  fi
else
  echo "skipping SolidJS: set SOLID_CHECKOUT to a checkout of solidjs/solid at 1d3594c"
fi

echo "smoke test passed"
