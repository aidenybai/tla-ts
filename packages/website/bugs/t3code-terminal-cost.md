# A cursor move makes t3code's output folding cost O(line) per byte

Any write that does not land at the end of the line rebuilds the whole line, and the column clamp is a fixed 128 KiB, so 1 MiB of `ESC[999999999C` + text blocks the event loop for four seconds.

## The bug

`Terminal.moveTo` clamps the column to `2 * TERMINAL_OUTPUT_TAIL_CHARS` — a module constant, not the caller's budget (`packages/shared/src/terminalOutput.ts:632`). Every subsequent `write` then pads/rebuilds the whole line (`:562-601`), so the cost of a byte depends on the line, not on the byte:

```text
$ bun /tmp/repro/repro_cost.ts
plain "xxxxxxxxxxxxx"   : 1094 KiB in   35 ms => 31261 KiB/s, text=65534
"\u001b[999999999C" + x: 1016 KiB in 4083 ms =>   249 KiB/s, text=65536
"\u001b[8C" + x        :  391 KiB in 1884 ms =>   207 KiB/s, text=65536

$ bun /tmp/repro/cost_chunk.ts        # one 48 KiB socket frame per run
plain text: 48 KiB chunk folded in 1 ms
ESC[999999999C x: 48 KiB chunk folded in 195 ms
```

The fold is synchronous, so this is event-loop stall, not slow rendering: a child producing faster than ~250 KiB/s keeps the pane permanently behind, and a hostile or careless stream pins the server for seconds while staying inside every size limit. The clamp's own reason — "`ESC[999999999C` would otherwise pad a line past any string limit" — only needs the pad bounded by the budget the caller passed in.

## The model

```ts
let tested = false;
let cellsCopied = 0;

export function fold(lineLength: 8 | 65536): void {
  if (tested) return;
  // a write that does not land at the end of the line rebuilds the whole line
  cellsCopied = lineLength;
  tested = true;
}

export function workStaysProportionalToTheInput(): boolean {
  return !tested || cellsCopied <= 8;
}
```

## What TLA-ts found

```text
Error: Invariant workStaysProportionalToTheInput is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ cellsCopied = 0

State 2: <fold(65536)>
/\ tested = TRUE
/\ cellsCopied = 65536
```

## The fix

Clamp the pad to the budget the caller actually passed:

```diff
--- a/packages/shared/src/terminalOutput.ts
+++ b/packages/shared/src/terminalOutput.ts
@@ -628,8 +628,10 @@ class Terminal {
 
   moveTo(row: number, col: number): void {
     this.row = Math.max(0, Math.min(this.lines.length - 1, row));
-    // A huge column (ESC[999999999C) would otherwise pad a line past any string limit.
-    this.col = Math.max(0, Math.min(2 * TERMINAL_OUTPUT_TAIL_CHARS, col));
+    // Pad only as far as the caller's budget. A fixed 128 KiB clamp made a
+    // cursor move cost O(line) per byte no matter what the budget was, so a
+    // 1 MiB stream of `ESC[999999999C` + text blocked for four seconds.
+    this.col = Math.max(0, Math.min(this.maxChars, col));
   }
 
   csi(params: string, final: string): void {
```
