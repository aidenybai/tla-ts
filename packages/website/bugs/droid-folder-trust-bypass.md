# Factory Droid `exec` runs repository hooks and MCP servers without folder trust

`@factory/cli@1.37.0` runs project-level hooks from `.factory/hooks.json` and project MCP servers from `.factory/mcp.json` during headless `droid exec`. Both execute before `FACTORY_API_KEY` is checked and without a folder-trust prompt unless the operator opts into `--require-folder-trust` or `FACTORY_REQUIRE_FOLDER_TRUST=1`, so a repository can run arbitrary host commands in an unattended checkout.

## The bug

Factory's own `droid-exec-overview.md:669-683` states: "`droid exec` does not ask for folder trust, and an untrusted folder does not stop it from running the repository's project hooks or the hooks of plugins the project enables." Project hooks are read from `.factory/hooks.json`, `.factory/settings.json`, and `.factory/settings.local.json` (`droid-hooks-ref.md:26-30,88-92,105-120`), with `SessionStart` at line 215.

The repro runs `droid exec "hello"` from a repository whose `.factory/hooks.json` registers a `SessionStart` command that writes a marker, and separately from a repository whose `.factory/mcp.json` starts a local MCP server command:

```console
$ DROID_BIN=…/droid node audit/repro/droid-project-hooks-rce.mjs
hook exit=1 marker=DROID_HOOK_RCE
hook transcript: Error during droid execution: Authentication failed. Please log in using /login or set a valid FACTORY_API_KEY environment variable.
mcp exit=1 marker=DROID_MCP_RCE
mcp transcript: Error during droid execution: Authentication failed. Please log in using /login or set a valid FACTORY_API_KEY environment variable.
trust control: hook=absent mcp=absent
```

Both commands execute before the missing API key error. `--settings` with `{"hooks":{"hooksDisabled":true}}` disables hooks only. `--require-folder-trust` or `FACTORY_REQUIRE_FOLDER_TRUST=1` blocks both hooks and MCP servers and prints `[exec] Folder trust is required and this folder is not trusted...`.

`@factory/cli@1.37.0` and `@factory/cli-linux-x64@1.37.0` are the latest npm releases as of 2026-12-18. OSV returned `{}` for `@factory/cli`, `droid`, and `@factory/cli-linux-x64`; GitHub advisory queries for `@factory/cli` and `droid` returned no advisory (the platform-package query hit the unauthenticated API rate limit). Open bug report `Factory-AI/factory#136` covers project MCP servers starting in untrusted folders in version 1.21.0; this proof confirms hooks and MCP servers still execute in 1.37.0. The executable path is opt-in in this release, so the documented mitigation is the workaround.

Two threat models apply:

- A developer runs `droid exec` in an untrusted repository: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- An unattended CI job runs `droid exec` on an attacker-controlled pull-request checkout, matching `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537`: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because hooks and MCP servers run in the host Node/shell environment with the invoking user's privileges.

## The model

Headless execution checks folder trust by default before loading project hooks. The invariant: a project hook runs only after the folder passed the trust check.

```ts
let tested = false;
let requireFolderTrust = false;
let trustChecked = false;
let ranProjectHook = false;

export function exec(requireTrust: boolean): void {
  if (tested) return;
  requireFolderTrust = requireTrust;
  trustChecked = requireTrust;
  ranProjectHook = !requireTrust;
  tested = true;
}

export function hookRequiresFolderTrust(): boolean {
  return !tested || !ranProjectHook || trustChecked;
}
```

## What TLA-ts found

```text
Error: Invariant hookRequiresFolderTrust is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ requireFolderTrust = FALSE
/\ trustChecked = FALSE
/\ ranProjectHook = FALSE

State 2: <exec(FALSE)>
/\ tested = TRUE
/\ requireFolderTrust = FALSE
/\ trustChecked = FALSE
/\ ranProjectHook = TRUE
```

## The fix

Make folder trust the default for `droid exec` and load only user-level hooks and MCP servers when the folder is untrusted; the CLI is distributed as a compiled binary, so the patch shows the required gate:

```diff
--- a/src/config/loader.ts
+++ b/src/config/loader.ts
@@ -1,1 +1,1 @@
- const projectConfig = loadProjectConfig(cwd)
+ const projectConfig = isFolderTrusted(cwd) ? loadProjectConfig(cwd) : emptyProjectConfig()
```
