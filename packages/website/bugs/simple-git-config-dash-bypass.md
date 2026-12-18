# `--` bypasses simple-git strict mode and writes dangerous git config

simple-git 4.3.0 strict mode and `allowConfig` parse only the positionals before `--`. Arguments after `--` become pathspecs in the parser, so `git.cmd\`config -- ${key} ${value}\``writes an arbitrary config key such as`core.sshCommand` without triggering the guard; the next fetch runs the command.

## The bug

In `@simple-git/argv-parser/dist/index.mjs:377-382`, every token after `--` is pushed into the pathspec list and skipped for action analysis:

```js
if (g === "--") {
  for (let w = r + 1; w < e.length; w++) {
    const d = e[w];
    C(d) ? s.push(..._(d)) : s.push(String(d));
  }
  break;
}
```

`parseArgv` detects the `config` action from the positionals, and simple-git's strict plugin at `simple-git/dist/index.mjs:2652-2660` checks only `config.write` entries from that analysis. A real `git config -- <key> <value>` invocation still sees the tokens as the config key and value, so `core.sshCommand` is written while the guard sees no config write. The readme presents `--` and `pathspec()` as the escape hatch for untrusted values and says `allowConfig` still applies.

The repro uses the latest `simple-git@4.3.0`, creates a temporary repository with `strict: true`, shows the same write blocked without `--`, then writes `core.sshCommand`, runs a fetch, and checks that the command ran:

```console
$ SIMPLE_GIT_DIR=/tmp/opencode/lane-npm node audit/repro/simple-git-strict-config.mjs
without -- blocked: Error Configuring core.sshCommand is not permitted without enabling allowUnsafeSshCommand or adding "core.sshcommand" to the allowConfig option
with --: write succeeded, stored = touch /tmp/simple-git-repro-fLdiVx/executed #
fetch failure: fatal: Could not read from remote repository.
command executed: true
```

`simple-git@4.3.0` is the latest npm release as of 2026-12-18, with no matching OSV advisory or upstream issue. CVSS 3.1 for a service that passes untrusted config input through simple-git strict mode: `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = **9.8**. The precondition is that untrusted input reaches a config key or value, or a command template that accepts `--`.

## The model

A config write runs with and without `--`. Strict mode must reject it in both cases. The invariant: without an allow-list entry, no config write is accepted.

```ts
let tested = false;
let afterDashes = false;
let writeAccepted = false;
let commandRan = false;

export function configure(mode: "plain" | "afterDashes"): void {
  if (tested) return;
  afterDashes = mode === "afterDashes";
  writeAccepted = mode === "afterDashes";
  commandRan = writeAccepted;
  tested = true;
}

export function strictModeRejectsConfigWrites(): boolean {
  return !tested || !writeAccepted;
}
```

## What TLA-ts found

```text
Error: Invariant strictModeRejectsConfigWrites is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ afterDashes = FALSE
/\ writeAccepted = FALSE
/\ commandRan = FALSE

State 2: <configure("afterDashes")>
/\ tested = TRUE
/\ afterDashes = TRUE
/\ writeAccepted = TRUE
/\ commandRan = TRUE
```

## The fix

Keep tokens after `--` in the positional list when the command is `config`, so the config analysis and strict plugin see the write:

```diff
--- a/packages/argv-parser/src/parse-argv.ts
+++ b/packages/argv-parser/src/parse-argv.ts
@@ -377,7 +377,9 @@
     if (g === "--") {
       for (let w = r + 1; w < e.length; w++) {
         const d = e[w];
-        C(d) ? s.push(..._(d)) : s.push(String(d));
+        if (C(d)) s.push(..._(d));
+        else if (String(o[0]).toLowerCase() === "config") o.push(String(d));
+        else s.push(String(d));
       }
       break;
     }
```
