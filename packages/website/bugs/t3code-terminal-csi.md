# An escape longer than 64 characters is dropped at a chunk boundary in t3code, and its tail is printed

A legal 71-character SGR sequence that arrives split across two PTY reads loses its style and leaks `7mRED` into the output, while the same bytes fed whole render correctly.

## The bug

The pending-escape buffer is bounded (`MAX_PENDING_ESCAPE = 64`, `packages/shared/src/terminalOutput.ts:55`), and for a non-string introducer that overflows it the parser *discards the whole sequence* (`:811-818`). The string branch keeps its introducer; this one does not, so the remainder is parsed as text:

```text
$ bun /tmp/repro/repro_csi.ts
SGR length (chars): 71
whole            : "\u001b[0;1;2;3;4;7;9;38;2;17;34;51;48;2;170;187;204mRED\u001b[0m"
split at 66, held prefix : ""
split            : "7mRED"
```

A 71-character SGR is ordinary when a program sets both foreground and background truecolor plus attributes, and PTY reads split at arbitrary offsets, so the corruption depends only on where the kernel happened to cut — the same output renders red on one run and `7mRED` on another.

## The model

```ts
let tested = false;
let style = "";
let printed = "";

export function sgrAcrossChunkBoundary(split: false | true): void {
  if (tested) return;
  // the pending escape is dropped when it is longer than the buffer
  style = split ? "" : "RED";
  printed = split ? "7mRED" : "RED";
  tested = true;
}

export function theStyleSurvivesTheBoundary(): boolean {
  return !tested || style === "RED";
}
```

## What TLA-ts found

```text
Error: Invariant theStyleSurvivesTheBoundary is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ style = ""
/\ printed = ""

State 2: <sgrAcrossChunkBoundary(TRUE)>
/\ tested = TRUE
/\ style = ""
/\ printed = "7mRED"
```

## The fix

Keep the introducer and its parameters when the escape does not fit the pending buffer, so the sequence can finish on the next chunk instead of being dropped:

```diff
--- a/packages/shared/src/terminalOutput.ts
+++ b/packages/shared/src/terminalOutput.ts
@@ -814,7 +814,9 @@ class Terminal {
           if (STRING_SEQUENCE_INTRODUCERS.has(sequence[1]!)) {
             return sequence.slice(0, 2) + (sequence.endsWith(ESC) ? ESC : "");
           }
-          return "";
+          // Keep the introducer and its parameters: dropping the whole escape made
+          // the rest of a 71-character SGR print as text (`7mRED`).
+          return sequence.slice(0, MAX_PENDING_ESCAPE);
         }
         this.escape(sequence);
         index = end - 1;
```
