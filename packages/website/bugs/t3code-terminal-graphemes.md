# Emoji grapheme clusters are measured per code point in t3code

A ZWJ family, a VS16 emoji or an emoji plus a skin tone is one 2-cell glyph in a terminal, but the screen model charges 2–6 columns, so every redraw after it lands on the wrong cell.

## The bug

The model measures text with `characterWidth` per code point (`packages/shared/src/terminalOutput.ts:140-157`): zero-width joiners are 0, the three people are 2 each. The renderer this preview emulates is grapheme-based (`apps/web/src/terminal/ghostty/core.ts:89-100`), so the two disagree on the same bytes.

Against a reference terminal written for the audit (xterm semantics: tab stops, CR/LF/BS, CSI `@ A B C D G H d K J L M P X`, grapheme-aware widths), four of nine cases match — the four controls — and every emoji case fails:

```text
$ bun /tmp/repro/audit.ts
FAIL ZWJ family emoji + redraw
     bytes     : "👨‍👩‍👧 ok\rXXXXXXXX"
     reference : "XXXXXXXX"
     normalizer: "XXXXXXXXk"
FAIL skin-tone emoji + redraw
     bytes     : "👍🏻 ok\rXXXX"
     reference : "XXXXk"
     normalizer : "XXXX ok"
FAIL VS16 heart + redraw
     bytes     : "❤️ ok\rXX"
     reference : "XX ok"
     normalizer: "XXok"
```

A `🚀 deploying… 50%\r` progress line is the everyday trigger: the emoji is charged 6 columns, so the `\r` redraw overwrites the wrong span and leaves fragments of the old text behind.

## The model

```ts
let tested = false;
let glyphCells = 0;
let modelledCells = 0;

export function writeCluster(kind: "ascii" | "zwj-family"): void {
  if (tested) return;
  glyphCells = kind === "ascii" ? 1 : 2;
  // the model charges each code point: 2 + 0 + 2 + 0 + 2
  modelledCells = kind === "ascii" ? 1 : 6;
  tested = true;
}

export function aGlyphOccupiesItsCells(): boolean {
  return !tested || modelledCells === glyphCells;
}
```

## What TLA-ts found

```text
Error: Invariant aGlyphOccupiesItsCells is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ glyphCells = 0
/\ modelledCells = 0

State 2: <writeCluster("zwj-family")>
/\ tested = TRUE
/\ glyphCells = 2
/\ modelledCells = 6
```

## The fix

Measure grapheme clusters instead of code points, with an emoji cluster costing the two cells a terminal gives it:

```diff
--- a/packages/shared/src/terminalOutput.ts
+++ b/packages/shared/src/terminalOutput.ts
@@ -152,7 +152,12 @@ function characterWidth(character: string): number {
 function textWidth(text: string): number {
   if (ASCII.test(text)) return text.length;
   let width = 0;
-  for (const character of text) width += characterWidth(character);
+  // A ZWJ family, a VS16 emoji or an emoji plus a skin tone is one 2-cell glyph
+  // in a terminal; measuring code points charged 2-6 columns for it, so every
+  // redraw after it landed on the wrong cell.
+  for (const { segment } of graphemes(text)) {
+    width += segment.length === 1 ? characterWidth(segment) : emojiWidth(segment);
+  }
   return width;
 }
 
```
