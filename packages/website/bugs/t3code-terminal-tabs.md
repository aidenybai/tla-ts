# Tab-indented output is still corrupted by t3code's terminal screen model

The tab fix landed in the redraw path but not in the screen model, so the same bytes render correctly through one function and lose two characters through the other.

## The bug

`packages/shared/src/terminalOutput.ts` has two ways to fold PTY bytes. `replaySavedLine` expands a tab to the next 8-column stop (`SAVED_TAB_WIDTH = 8`, `:1473`). The live `Terminal` does not: `control()` has no `0x09` case (`:737-743`), and `write()` treats a tab as printable (`:784`), where `characterWidth` charges it one column (`:140-157`).

So a line that is tab-indented and then redrawn with `\r`/`CSI` lands on the wrong cells, and the text is destroyed — not merely misaligned:

```text
$ bun /tmp/repro/repro_tab.ts
bytes                                   : "hi\tworld\rABCDE"
normalizeTerminalOutput (screen model)  : "ABCDErld"
terminalOutputCollapseRedraws (tab-fixed): "ABCDE   world"

bytes                                   : ">>\tentry\rXX--"
normalizeTerminalOutput (screen model)  : "XX--ntry"
terminalOutputCollapseRedraws (tab-fixed): "XX--    entry"
```

`wo` is gone and `rld` is shifted left. `normalizeTerminalOutput` is the path `apps/server/src/orchestration-v2/CommandOutputHub.ts:94` and every client use, so any tab-indented redraw — `make`, `yarn`, `column -t`, progress bars — corrupts the pane's history. Raw tabs survive into the emitted text, so the browser's `tab-size: 8` then renders a string whose columns no longer match the state that produced it.

## The model

```ts
let tested = false;
let reference = "";
let modelled = "";

export function redraw(indentedWithTab: false | true): void {
  if (tested) return;
  // a terminal moves to the next 8-column stop; the screen model charged one column
  reference = indentedWithTab ? "ABCDE   world" : "ABCDE";
  modelled = indentedWithTab ? "ABCDErld" : "ABCDE";
  tested = true;
}

export function theModelMatchesATerminal(): boolean {
  return !tested || modelled === reference;
}
```

## What TLA-ts found

```text
Error: Invariant theModelMatchesATerminal is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ reference = ""
/\ modelled = ""

State 2: <redraw(TRUE)>
/\ tested = TRUE
/\ reference = "ABCDE   world"
/\ modelled = "ABCDErld"
```

## The fix

Route `0x09` through the same tab-stop arithmetic the redraw path already uses:

```diff
--- a/packages/shared/src/terminalOutput.ts
+++ b/packages/shared/src/terminalOutput.ts
@@ -738,6 +738,10 @@ class Terminal {
     if (code === 0x0a || code === 0x0b || code === 0x0c) this.newline();
     else if (code === 0x0d) this.col = 0;
     else if (code === 0x08) this.col = Math.max(0, this.col - 1);
+    // A tab moves to the next 8-column stop on screen. `replaySavedLine` already
+    // does this; without it the screen model charged one column, so every later
+    // redraw on the line landed on the wrong cell.
+    else if (code === 0x09) this.col += SAVED_TAB_WIDTH - (this.col % SAVED_TAB_WIDTH);
     else return code === 0x07 || code === 0x00; // BEL and NUL padding have no screen effect.
     return true;
   }
```
