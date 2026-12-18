# `jsonpath-plus` Safe mode evaluates regex filters with unbounded backtracking

`jsonpath-plus@11.3.0` defaults to `eval: 'safe'`, but its SafeScript engine still compiles regex literals and calls `RegExp.prototype.test`. A short filter containing a nested quantifier can therefore drive exponential backtracking in Node's regex engine and stall a worker.

## The bug

The default evaluation mode is `safe` (`src/jsonpath.js:330`). Filter expressions are compiled with `SafeScript` (`src/jsonpath.js:1096`), which registers `@jsep-plugin/regex` (`src/Safe-Script.js:28`). A regex literal survives evaluation as a real `RegExp` object (`src/Safe-Script.js:287`), and `evalCallExpression` invokes permitted methods such as `.test` (`src/Safe-Script.js:345`) without a pattern check or time limit:

```console
$ node audit/repro/jsonpath-plus-safe-regex.mjs
regex-filter length=18: 17.3 ms, results=0
regex-filter length=22: 33.8 ms, results=0
regex-filter length=26: 532.1 ms, results=0
```

Measured with `jsonpath-plus@11.3.0` on Node v26.13.1. The query is `$[?(/^(a+)+$/.test('aaaaaaaa...!'))]`; four more `a` characters increase the time by roughly a factor of 16. The package's `SECURITY.md` warns that untrusted JSONPath queries can exhaust CPU and that safe evaluation has no timeout, so applications that accept JSONPath from users remain exposed even with the default safe setting. The filter only runs if the query reaches the expression.

## The model

A short regex filter is evaluated with the default safe setting. The invariant: a filter of at most 26 characters stays under a 100 ms budget.

```ts
let tested = false;
let inputLength = 0;
let elapsedMs = 0;

export function filter(): void {
  if (tested) return;
  inputLength = 26;
  elapsedMs = 532;
  tested = true;
}

export function filterStaysWithinBudget(): boolean {
  return !tested || elapsedMs <= 100;
}
```

## What TLA-ts found

```text
Error: Invariant filterStaysWithinBudget is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ inputLength = 0
/\ elapsedMs = 0

State 2: <filter()>
/\ tested = TRUE
/\ inputLength = 26
/\ elapsedMs = 532
```

## The fix

Reject regex literals in `SafeScript` before they reach the regex engine. Applications that need regex filters can validate patterns against a safe-regex rule and re-enable only the accepted subset.

```diff
--- a/src/Safe-Script.js
+++ b/src/Safe-Script.js
@@ -285,6 +285,9 @@
      * @returns {UnknownResult}
      */
     evalLiteral (ast) {
+        if (ast.value instanceof RegExp) {
+            throw new SyntaxError('RegExp literals are disabled in SafeScript');
+        }
         return ast.value;
     },

```
