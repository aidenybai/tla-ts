# Tabs overwrote command output in t3code

Live command output counts `\t` as one column, so later cursor edits overwrite the wrong text.

## The bug

t3code normalizes live command output by replaying its cursor edits. The normalizer counts a tab as one column. A terminal moves the cursor to the next eight-column stop instead.

After a tab, every later cursor edit wrote to the wrong column. `printf 'abcdefghij\ra\tX'` should leave `abcdefghXj`. t3code produced `a\tXdefghij`.

## The model

The model bundles the real `terminalOutput.ts` and sends it one redraw. `redraw` picks a starting column and whether the line already has text, which makes ten cases. `tabsRespectTerminalColumns` compares the result with a plain array of cells. The listing leaves out the bundle.

```ts
import * as T3Output from "./module.js";

let tested = false;
let actual = "";
let expected = "";

export function redraw(length: 0 | 1 | 7 | 8 | 9, overExisting: false | true): void {
  if (tested) return;
  // T3Output is the bundled terminalOutput.ts.
  const prefix = "a".repeat(length);
  const stop = length + 8 - (length % 8);
  const background = overExisting ? "01234567890123456789012345" : "";
  const input =
    background +
    (overExisting ? "\r" : "") +
    prefix +
    "\t" +
    (overExisting ? "X" : "b\x1b[" + (stop + 1) + "GX");
  actual = T3Output.terminalOutputPlainText(
    T3Output.appendTerminalOutput(T3Output.EMPTY_TERMINAL_OUTPUT, input).text,
  );
  const cells = overExisting ? [...background] : Array.from({ length: stop + 1 }, () => " ");
  for (let i = 0; i < length; i++) cells[i] = "a";
  cells[stop] = "X";
  expected = cells.join("");
  tested = true;
}

export function tabsRespectTerminalColumns(): boolean {
  return !tested || actual === expected;
}
```

## What TLA-ts found

`npx tla -deadlock` on the code before the fix (trimmed). The same trace reproduces on upstream main at f887baa:

```text
Error: Invariant tabsRespectTerminalColumns is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ actual = ""
/\ expected = ""

State 2: <redraw(0,FALSE)>
/\ tested = TRUE
/\ actual = "\tb      X"
/\ expected = "        X"
```

The tab took one column, so `b` stayed at column 1. The cursor move to column 8 should have put `X` over it. After the fix, the same model checks all 11 states and finds no violation.

## The fix

The proposed fix moves the cursor to the next eight-column stop on a tab. Upstream main (f887baa, 2026-12-18) still counts a tab as one column, and no fix has been merged.

```diff
--- a/packages/shared/src/terminalOutput.ts
+++ b/packages/shared/src/terminalOutput.ts
@@ -41,6 +41,7 @@ export const EMPTY_TERMINAL_OUTPUT: TerminalOutputState = {
 export const TERMINAL_OUTPUT_TAIL_CHARS = 64 * 1024;

 const LIVE_LINES = 64;
+const TAB_WIDTH = 8;

 const MAX_PENDING_ESCAPE = 64;

@@ -657,7 +658,8 @@ class Terminal {
   }

   private control(code: number): boolean {
-    if (code === 0x0a) this.newline();
+    if (code === 0x09) this.moveTo(this.row, this.col + TAB_WIDTH - (this.col % TAB_WIDTH));
+    else if (code === 0x0a) this.newline();
     else if (code === 0x0d) this.col = 0;
     else if (code === 0x08) this.col = Math.max(0, this.col - 1);
     else return code === 0x07 || code === 0x00; // BEL and NUL padding have no screen effect.
@@ -672,7 +674,7 @@ class Terminal {
     };
     for (let index = 0; index < input.length; index += 1) {
       const code = input.charCodeAt(index);
-      if (code === 0x09 || (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f))) {
+      if (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f)) {
         continue;
       }
       flush(index);
@@ -691,7 +693,7 @@ class Terminal {
         let sequence = ESC + (c1 ?? "") + rest;
         if (sequence[1] === "[") {
           // Apply controls now and leave them out of the CSI, including any pending fragment.
-          sequence = sequence.replace(/[\0\u0007\b\n\r]/gu, (control) => {
+          sequence = sequence.replace(/[\0\u0007\b\t\n\r]/gu, (control) => {
             this.control(control.charCodeAt(0));
             return "";
           });
@@ -1132,7 +1134,6 @@ export function terminalOutputCollapseRedraws(text: string): string {
 const SAVED_CSI = /(?:\u001b\0*\[|\u009b)([0-?\0]*)([ -/][ -/\0]*)?([@-~])/uy;
 const SAVED_STRING_END = /\u001b(?:\0*\\)?|\u009c|[\u0018\u001a]/gu;
 const SAVED_OSC_END = /\u001b(?:\0*\\)?|\u009c|[\u0007\u0018\u001a]/gu;
-const SAVED_TAB_WIDTH = 8;

 /** Replays saved horizontal edits in original columns, without a terminal scrollback limit.
  * Undefined when erases would revisit too many columns, so hostile input stays linear. */
@@ -1142,7 +1143,7 @@ export function terminalOutputReplayLineEdits(line: string): string | undefined

 function replaySavedLine(line: string, mode: "edits" | "redraw"): string | undefined {
   const replayEdits = mode === "edits";
-  const columnLimit = line.length + (line.split("\t").length - 1) * (SAVED_TAB_WIDTH - 1);
+  const columnLimit = line.length + (line.split("\t").length - 1) * (TAB_WIDTH - 1);
   // Zero is blank, one continues a wide glyph, and other values encode code points.
   let columns = new Uint32Array(0);
   const prefixes = new Map<number, string>();
@@ -1295,7 +1296,7 @@ function replaySavedLine(line: string, mode: "edits" | "redraw"): string | undef
     }
     index += point > 0xffff ? 2 : 1;
     if (point === 0x09) {
-      moveTo(col + SAVED_TAB_WIDTH - (col % SAVED_TAB_WIDTH));
+      moveTo(col + TAB_WIDTH - (col % TAB_WIDTH));
       continue;
     }
     if (point < 0x20) {
```
