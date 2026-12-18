# Sequelize 6.37.8 leaves auto-increment bulk insert values unescaped, enabling PostgreSQL RCE

`sequelize@6.37.8` is still the latest npm v6 release, but it does not include the upstream fixes for unescaped SQL values in `bulkInsertQuery` and `Sequelize#set`. In PostgreSQL, an application that passes attacker-controlled input to `Model.bulkCreate` while accepting an auto-increment `id` field builds an `INSERT` with the `id` value emitted raw. A single quote closes the tuple, a semicolon starts a stacked statement, and `COPY (SELECT '') TO PROGRAM` executes OS commands as the PostgreSQL role. The same release's `Sequelize#set` interpolates both variable names and string values into MySQL/MariaDB `SET` queries without escaping.

## The bug

The installed `sequelize@6.37.8` package (`lib/dialects/abstract/query-generator.js:278-285`) skips `this.escape` for auto-increment fields when the dialect supports `bulkDefault`:

```js
    for (const fieldValueHash of fieldValueHashes) {
      const values = allAttributes.map((key) => {
        if (this._dialect.supports.bulkDefault && serials[key] === true) {
          return fieldValueHash[key] != null ? fieldValueHash[key] : "DEFAULT";
        }
        return this.escape(fieldValueHash[key], fieldMappedAttributes[key], { context: "INSERT" });
      });
```

PostgreSQL supports `bulkDefault`, so `{ id: payloadId, name: 'ignored' }` in `bulkCreate` reaches the SQL text without quoting or escaping. The generated statement can contain a stacked `COPY ... TO PROGRAM` command executed by the `pg` driver.

`Sequelize#set` (`lib/sequelize.js:324-336`) has a second injection path for MySQL/MariaDB:

```js
const query = `SET ${_.map(variables, (v, k) => `@${k} := ${typeof v === "string" ? `"${v}"` : v}`).join(", ")}`;
return await this.query(query, options);
```

Both keys and string values are interpolated directly.

Upstream fixed these after the last v6 npm release: commit `52fd34f` (PR #18290) validates session-variable names and escapes values in `set`, and commit `516c663` (PR #18528) changes auto-increment bulk inserts to emit `DEFAULT` for null and return supplied values through `this.escape`. The corresponding main commits are `e32c06c` (PR #18272) and `efac392` (PR #18530). Neither commit is an ancestor of `v6.37.8`, and no newer `6.x` npm release exists as of 2026-12-18. OSV query for `sequelize@6.37.8` returns `{}`; the GitHub advisory list contains only older Sequelize issues.

The repro starts a fresh PostgreSQL instance, runs the installed package with the `id` payload, and reads the command output written through `COPY ... TO PROGRAM`:

```console
$ SEQUELIZE_REPRO_DIR=…/repro-sequelize node audit/repro/sequelize-postgres-bulk-rce.mjs
sequelize=6.37.8
proof=[{"proof":"uid=70(postgres) gid=70(postgres) groups=70(postgres)\n"}]
```

The lane's other live reproductions against the same installed version showed MariaDB `Sequelize#set` value injection (`[{"foo":"","injected":42}]`), error-based extraction of `11.8.10-MariaDB-ubu2404`, and PostgreSQL `bulkCreate` creating a `seq_pwned` table and inserting rows. A locally patched copy with the upstream semantics rejected the bulk payload as an invalid integer, escaped `set` values, and rejected the malicious variable name.

This is an application-usage precondition: the vulnerability is in the library, so the 9.8 baseline assumes an HTTP handler passes request data into `Model.bulkCreate` while accepting an `id` (for example, a request body with an auto-increment field) or into `Sequelize#set` in an exposed flow. PostgreSQL `COPY ... TO PROGRAM` requires a database role with that capability; the proof role is the default `postgres` superuser.

CVSS 3.1 baseline: `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = **9.8** when untrusted input reaches the vulnerable query. If compromise of the separate PostgreSQL server/OS is counted as a security-scope change, `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**; an unprivileged database role may not have the command-execution capability.

## The model

An attacker-controlled auto-increment value in a bulk insert must be escaped before SQL execution. The invariant: an unescaped serial value never reaches a database command.

```ts
let inserted = false;
let unescapedValue = false;
let ranDatabaseCommand = false;

export function runBulkCreate(): void {
  if (inserted) return;
  inserted = true;
  unescapedValue = true;
  ranDatabaseCommand = true;
}

export function serialValuesAreEscaped(): boolean {
  return !inserted || !unescapedValue || !ranDatabaseCommand;
}
```

## What TLA-ts found

```text
Error: Invariant serialValuesAreEscaped is violated.

State 1: <Initial predicate>
/\ inserted = FALSE
/\ unescapedValue = FALSE
/\ ranDatabaseCommand = FALSE

State 2: <runBulkCreate()>
/\ inserted = TRUE
/\ unescapedValue = TRUE
/\ ranDatabaseCommand = TRUE
```

## The fix

Escape supplied auto-increment values in `bulkInsertQuery` (the upstream fix also validates and escapes `Sequelize#set`):

```diff
--- a/lib/dialects/abstract/query-generator.js
+++ b/lib/dialects/abstract/query-generator.js
@@ -279,5 +279,5 @@
       const values = allAttributes.map((key) => {
         if (this._dialect.supports.bulkDefault && serials[key] === true) {
-          return fieldValueHash[key] != null ? fieldValueHash[key] : "DEFAULT";
+          return fieldValueHash[key] != null ? this.escape(fieldValueHash[key], fieldMappedAttributes[key], { context: "INSERT" }) : "DEFAULT";
         }
         return this.escape(fieldValueHash[key], fieldMappedAttributes[key], { context: "INSERT" });
```
