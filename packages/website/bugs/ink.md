# Transform wrote over a border in Ink

A `Transform` inside a horizontally clipped box could write over its container's border.

## The bug

Ink clipped each line to its box, then applied the transform. A transform that made the line longer wrote past the clip.

Appending `extra` to `abc` in a five-column bordered box printed `│abcextra` instead of `│abc│`.

## The model

The model bundles the real `src/output.ts`. `paint` picks one of 27 combinations of clip width, write position and transform. `transformedTextRespectsClip` compares the output with a plain array of cells. The listing leaves out the bundle and shortens the list of cases.

```ts
let tested = false;
let actual = "";
let expected = "";
// 27 cases: width 1, 2 or 3, x -2, 0 or 2, transform 0, 1 or 2.
const cases = [{ width: 1, x: -2, transform: 0 }];

export function paint(choice: 0 | 1 | 2): void {
  if (tested) return;
  // InkOutput is the bundled src/output.ts.
  const { width, x, transform } = cases[choice];
  const o = new InkOutput.default({ width: 8, height: 1 });
  o.write(4, 0, "|", { transformers: [] });
  o.clip({ x1: 0, x2: width, y1: 0, y2: 1 });
  o.write(x, 0, "abcd", {
    transformers: [
      (s) => (transform === 0 ? s + "extra" : transform === 1 ? s.slice(2) : s.toUpperCase()),
    ],
  });
  o.unclip();
  actual = o.get().output;
  const cells = [" ", " ", " ", " ", "|", " ", " ", " "];
  const text = transform === 0 ? "abcdextra" : transform === 1 ? "cd" : "ABCD";
  for (let i = 0; i < text.length; i++) {
    const column = x + i;
    if (column >= 0 && column < width) cells[column] = text[i];
  }
  expected = cells.join("").trimEnd();
  tested = true;
}

export function transformedTextRespectsClip(): boolean {
  return !tested || actual === expected;
}
```

## What TLA-ts found

`npx tla -deadlock` on the code before the fix (trimmed):

```text
Error: Invariant transformedTextRespectsClip is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ actual = ""
/\ expected = ""

State 2: <paint(0)>
/\ tested = TRUE
/\ actual = "cextra"
/\ expected = "c   |"
```

The clip is one column wide, so only `c` should show. The appended `extra` ran past the clip and over the `|` at column 4. After the fix, the same model checks all 19 distinct states and finds no violation.

## The fix

Horizontal clipping now runs after the transform. The [pull request](https://github.com/aidenybai/ink/pull/1) also adds tests.

```diff
--- a/src/output.ts
+++ b/src/output.ts
@@ -263,7 +263,8 @@ export default class Output {
 		clip: Clip | undefined,
 	): void {
 		const {text, transformers} = operation;
-		let {x, y} = operation;
+		const {x} = operation;
+		let {y} = operation;
 		const lineCount = countLines(text);
 		if (
 			y + lineCount <= 0 ||
@@ -289,7 +290,7 @@ export default class Output {

 			// If text is positioned outside of clipping area altogether,
 			// skip to the next operation to avoid unnecessary calculations
-			if (shouldClipHorizontally) {
+			if (shouldClipHorizontally && transformers.length === 0) {
 				const width = this.caches.getWidestLine(text);

 				if (x + width < clip.x1! || x > clip.x2!) {
@@ -297,20 +298,6 @@ export default class Output {
 				}
 			}

-			if (shouldClipHorizontally) {
-				lines = lines.map(line => {
-					const from = x < clip.x1! ? clip.x1! - x : 0;
-					const width = this.caches.getStringWidth(line);
-					const to = x + width > clip.x2! ? clip.x2! - x : width;
-
-					return this.sliceLineToColumns(line, from, to);
-				});
-
-				if (x < clip.x1!) {
-					x = clip.x1!;
-				}
-			}
-
 			if (shouldClipVertically) {
 				const from = y < clip.y1! ? clip.y1! - y : 0;
 				const height = lines.length;
@@ -341,6 +328,16 @@ export default class Output {
 				line = this.caches.getSanitizedLine(line);
 			}

+			let offsetX = x;
+			// Transforms can change the line's width, so clip their final output.
+			if (typeof clip?.x1 === 'number' && typeof clip.x2 === 'number') {
+				const from = Math.max(0, clip.x1 - x);
+				const width = this.caches.getStringWidth(line);
+				const to = Math.min(width, clip.x2 - x);
+				line = this.sliceLineToColumns(line, from, to);
+				offsetX = Math.max(x, clip.x1);
+			}
+
 			const characters = this.caches.getStyledChars(line);

 			// Nothing to write (e.g. line was clipped away).
@@ -348,8 +345,6 @@ export default class Output {
 				continue;
 			}

-			let offsetX = x;
-
 			// Wide characters (e.g. CJK) occupy two cells: a leading
 			// cell with the character and a trailing placeholder with
 			// value ''. When an overlapping write lands in the middle
```
