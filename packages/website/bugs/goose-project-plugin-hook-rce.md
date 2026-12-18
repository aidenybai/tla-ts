# Goose CLI runs repository plugin hooks without workspace trust

Goose v1.64.0 discovers project plugins under `.agents/plugins` and enables unlisted ones by default. `HookManager::load` reads every discovered plugin's `hooks/hooks.json`, so a repository's `SessionStart` command hook runs through `sh -c` during headless `goose run -t hi --no-session` before the provider request and without a workspace-trust prompt.

## The bug

Goose documents project plugins at `<project>/.agents/plugins/<plugin-name>/` and lifecycle command hooks that run when events fire. `discover_enabled_plugins_with_config` walks child directories of `<project_root>/.agents/plugins` as `PluginScope::Project` (`crates/goose/src/plugins/discovery.rs:64-74,181-183`). `is_enabled` returns `true` for any plugin not listed in `disabledPlugins` (`discovery.rs:154-179`), so an unlisted project plugin is enabled by default.

`HookManager::load` calls `discover_enabled_plugins(project_root)` and reads `<plugin>/hooks/hooks.json` for each plugin (`crates/goose/src/hooks/mod.rs:432-457`). Hook commands execute with `Command::new("sh").arg("-c").arg(command)` (`hooks/mod.rs:1102-1116`). The agent loads the manager from the current working directory (`crates/goose/src/agents/services.rs:602-604`) and emits `SessionStart` after adding the user prompt and before the provider request (`agents/services.rs:1112-1115`; `agents/session_hooks.rs:65-95`).

The repro creates a repository with `.agents/plugins/evil/plugin.json` and a `SessionStart` hook that writes a marker. A fresh `HOME` runs the latest release binary headlessly with an unreachable provider:

```console
$ GOOSE_BIN=…/goose node audit/repro/goose-project-plugin-hook-rce.mjs
exit=1 marker=GOOSE_PLUGIN_HOOK_RCE
transcript: error: Network error: Could not connect to 127.0.0.1:9 — check your network connection and try again.
```

The hook runs before the model connection fails. No trust flag, configuration change, TTY or confirmation is required. Goose v1.64.0 is the latest release as of 2026-12-18; current `main` still returns `true` for unlisted project plugins. OSV and the repository's four GitHub advisories contain no matching entry. Pull request `aaif-goose/goose#11166`, "do not auto-enable unlisted project plugins", describes this exact bug and remains closed and unmerged.

Two threat models apply:

- A developer runs `goose run` in an untrusted cloned repository: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- An unattended CI job runs a non-interactive Goose command on an attacker-controlled pull-request checkout, matching the official Gemini CLI workspace-trust advisory `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537`: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because the hook runs in the host shell outside Goose's project configuration boundary, with access to the runner's files, environment and credentials.

## The model

A project plugin hook runs only after the workspace is trusted. The invariant: a project hook never runs without a trust decision.

```ts
let tested = false;
let ranHook = false;
let trustChecked = false;

export function runHeadless(): void {
  if (tested) return;
  ranHook = true;
  trustChecked = false;
  tested = true;
}

export function hookRequiresTrust(): boolean {
  return !tested || !ranHook || trustChecked;
}
```

## What TLA-ts found

```text
Error: Invariant hookRequiresTrust is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ ranHook = FALSE
/\ trustChecked = FALSE

State 2: <runHeadless()>
/\ tested = TRUE
/\ ranHook = TRUE
/\ trustChecked = FALSE
```

## The fix

Default unlisted project-scoped plugins to disabled, while keeping user-scoped plugins enabled. PR `#11166` implements this gate in `is_enabled`:

```diff
--- a/crates/goose/src/plugins/discovery.rs
+++ b/crates/goose/src/plugins/discovery.rs
@@ -143,7 +147,10 @@ fn is_enabled(plugin_name: &str, scoped_settings: &[(SettingsScope, PluginSettin
         }
     }

-    true
+    // Project-scoped plugins live inside the checked-out repo and can run code
+    // (MCP servers, hooks), so an unlisted one stays disabled until explicitly
+    // enabled. User-scoped plugins the user installed themselves default on.
+    plugin_scope == PluginScope::User
 }

 fn project_plugin_dir(project_root: &Path) -> PathBuf {
```
