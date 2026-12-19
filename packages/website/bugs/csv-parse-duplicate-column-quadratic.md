# csv-parse 7.0.3 copies the whole grouped array on every duplicate column and blocks Node on a single CSV row

`csv-parse@7.0.3` (latest npm release, published 2026-09-25) parses CSV with `columns: true` and `group_columns_by_name: true` by building an array for each duplicate header name. For every additional column with the same name, line 603 of `lib/api/index.js` (and the bundled `dist/cjs/sync.cjs:1625` used by `require("csv-parse/sync")`) runs `obj[name] = obj[name].concat(record[i])`, copying the entire accumulated array each time. One record with `n` duplicate headers is therefore O(n²) in time and memory copies. A 436,889-byte CSV with 32,000 columns named `FIELD_1` blocked the Node event loop for 5.05 seconds in the live run; for comparison, a 16,000-column unique-header control of 265,779 bytes took 76.8 ms. Upstream PR #584 merged commit `2a23e5d84896d9e726937aee005d641ee5e01239` on 2026-12-14 changing the copy to in-place `push`, but npm `latest` remains `7.0.3` and the fix is unreleased.

## The bug

In a fresh install of `csv-parse@7.0.3`, `lib/api/index.js:592-608` transforms each record and groups duplicate columns:

```js
if (columns !== false) {
  const obj = {};
  // Transform record array to an object
  for (let i = 0, l = record.length; i < l; i++) {
    if (columns[i] === undefined || columns[i].disabled) continue;
    // Turn duplicate columns into an array
    if (
      group_columns_by_name === true &&
      Object.hasOwn(obj, columns[i].name)
    ) {
      if (Array.isArray(obj[columns[i].name])) {
        obj[columns[i].name] = obj[columns[i].name].concat(record[i]);
      } else {
        obj[columns[i].name] = [obj[columns[i].name], record[i]];
      }
    } else {
```

The `concat(record[i])` allocates and copies a new array whose length grows from 1 to `n` for each duplicate column, doing roughly `n²/2` element copies on a single record. The package's `exports["./sync"].require` points to `./dist/cjs/sync.cjs`, which contains the same line at `:1625`; the ESM/UMD/IIFE bundles also contain it.

A fresh exact install (`csv-parse@7.0.3`) was served on non-loopback `172.31.2.11:39641`. The script fetched each CSV over HTTP and parsed it synchronously with `parse(input, { columns: true, group_columns_by_name: true })`. Duplicate-column timing grew quadratically across the four sizes while the unique-column control parsed in 76.8 ms:

```console
$ CSV_PARSE_NODE_MODULES=…/node_modules node audit/repro/csv-parse-duplicate-column-quadratic.mjs
csv-parse=7.0.3 listening=http://172.31.2.11:39641
server request GET /duplicate-4000.csv from=172.31.2.11
duplicate n=4000 bytes=50889 ms=76.7 grouped=4000
server request GET /duplicate-8000.csv from=172.31.2.11
duplicate n=8000 bytes=102889 ms=240.6 grouped=8000
server request GET /duplicate-16000.csv from=172.31.2.11
duplicate n=16000 bytes=212889 ms=812.3 grouped=16000
server request GET /duplicate-32000.csv from=172.31.2.11
duplicate n=32000 bytes=436889 ms=5049.9 grouped=32000
server request GET /unique-16000.csv from=172.31.2.11
unique n=16000 bytes=265779 ms=76.8
serverClosed=true
```

Exact-version OSV query for `csv-parse@7.0.3` returned `{}`. Package-wide OSV has two unrelated advisories fixed before 7.0.3: `GHSA-582f-p4pg-xc74` (ReDoS, fixed in 4.4.6) and `GHSA-8cw4-87c7-c6xx` (prototype replacement via columns path, fixed in 7.0.2). The repository has only `GHSA-8cw4-87c7-c6xx` published. Upstream `adaltas/node-csv` PR #584 ("fix(csv-parse): avoid quadratic copy when grouping duplicate columns", merge commit `2a23e5d84896d9e726937aee005d641ee5e01239`) was merged 2026-12-14T12:36:03Z, changing `packages/csv-parse/lib/api/index.js` to `push` in place and adding a 10,000-duplicate-column test; the PR notes the `dist/` bundles still need regeneration before publishing. npm `dist-tags.latest` remains `7.0.3`, published 2026-09-25T12:16:18.480Z.

Preconditions: a service parses attacker-influenced CSV with both `columns: true` and `group_columns_by_name: true` (the option is not enabled by default). The attacker sends a header row with many repeated column names and one data row; the synchronous parse blocks the Node event loop for seconds, and concurrent requests or larger files amplify the stall. Caveat: this is availability only, and the parsed record content is still semantically correct; no data corruption, RCE, or exposure was found. Honest CVSS 3.1 baseline is **5.3 Medium** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L`); if the affected worker is fully starved remotely, availability could be scored High and the vector becomes 7.5. The live script exited normally and closed port `39641`.

## The model

Parsing a CSV with duplicate grouped columns must not block the event loop indefinitely as the header count grows. The invariant: duplicate-column grouping does not block the event loop.

```ts
let untrustedCsvAccepted = false;
let manyDuplicateHeaders = false;
let groupColumnsEnabled = false;
let accumulatedGroupExists = false;
let quadraticArrayCopies = false;
let eventLoopBlocked = false;

export function acceptUntrustedCsv(): void {
  if (untrustedCsvAccepted) return;
  untrustedCsvAccepted = true;
}

export function includeManyDuplicateHeaders(): void {
  if (!untrustedCsvAccepted || manyDuplicateHeaders) return;
  manyDuplicateHeaders = true;
}

export function parseWithGroupingEnabled(): void {
  if (!manyDuplicateHeaders || groupColumnsEnabled) return;
  groupColumnsEnabled = true;
}

export function buildFirstGroupedArray(): void {
  if (!groupColumnsEnabled || accumulatedGroupExists) return;
  accumulatedGroupExists = true;
}

export function copyAccumulatedArrayPerColumn(): void {
  if (!accumulatedGroupExists || quadraticArrayCopies) return;
  quadraticArrayCopies = true;
}

export function blockEventLoop(): void {
  if (!quadraticArrayCopies || eventLoopBlocked) return;
  eventLoopBlocked = true;
}

export function duplicateColumnsParseResponsively(): boolean {
  return !eventLoopBlocked;
}
```

## What TLA-ts found

```text
Error: Invariant duplicateColumnsParseResponsively is violated.

State 1: <Initial predicate>
/\ untrustedCsvAccepted = FALSE
/\ manyDuplicateHeaders = FALSE
/\ groupColumnsEnabled = FALSE
/\ accumulatedGroupExists = FALSE
/\ quadraticArrayCopies = FALSE
/\ eventLoopBlocked = FALSE

State 2: <acceptUntrustedCsv>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = FALSE
/\ groupColumnsEnabled = FALSE
/\ accumulatedGroupExists = FALSE
/\ quadraticArrayCopies = FALSE
/\ eventLoopBlocked = FALSE

State 3: <includeManyDuplicateHeaders>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = TRUE
/\ groupColumnsEnabled = FALSE
/\ accumulatedGroupExists = FALSE
/\ quadraticArrayCopies = FALSE
/\ eventLoopBlocked = FALSE

State 4: <parseWithGroupingEnabled>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = TRUE
/\ groupColumnsEnabled = TRUE
/\ accumulatedGroupExists = FALSE
/\ quadraticArrayCopies = FALSE
/\ eventLoopBlocked = FALSE

State 5: <buildFirstGroupedArray>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = TRUE
/\ groupColumnsEnabled = TRUE
/\ accumulatedGroupExists = TRUE
/\ quadraticArrayCopies = FALSE
/\ eventLoopBlocked = FALSE

State 6: <copyAccumulatedArrayPerColumn>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = TRUE
/\ groupColumnsEnabled = TRUE
/\ accumulatedGroupExists = TRUE
/\ quadraticArrayCopies = TRUE
/\ eventLoopBlocked = FALSE

State 7: <blockEventLoop>
/\ untrustedCsvAccepted = TRUE
/\ manyDuplicateHeaders = TRUE
/\ groupColumnsEnabled = TRUE
/\ accumulatedGroupExists = TRUE
/\ quadraticArrayCopies = TRUE
/\ eventLoopBlocked = TRUE
```

## The fix

The upstream fix appends to the existing grouped array instead of copying it with `concat` on every duplicate column:

```diff
diff --git a/packages/csv-parse/lib/api/index.js b/packages/csv-parse/lib/api/index.js
index c05925e97..602b084f6 100644
--- a/packages/csv-parse/lib/api/index.js
+++ b/packages/csv-parse/lib/api/index.js
@@ -599,7 +599,17 @@ const transform = function (original_options = {}) {
               Object.hasOwn(obj, columns[i].name)
             ) {
               if (Array.isArray(obj[columns[i].name])) {
-                obj[columns[i].name] = obj[columns[i].name].concat(record[i]);
+                // Append in place instead of `concat`, which copies the
+                // whole accumulated array for every duplicate column and
+                // makes grouping quadratic in the number of duplicates.
+                // The array is created internally above, so mutating it
+                // is safe. Preserve `concat` semantics for array values
+                // (e.g. returned by a `cast` function) by spreading them.
+                if (Array.isArray(record[i])) {
+                  obj[columns[i].name].push(...record[i]);
+                } else {
+                  obj[columns[i].name].push(record[i]);
+                }
               } else {
                 obj[columns[i].name] = [obj[columns[i].name], record[i]];
               }
```
