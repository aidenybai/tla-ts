# Non-interactive Auggie modes skip folder trust and run project hooks and extensions

`@augmentcode/auggie@1.3.0` gates its folder-trust prompt on interactive mode. Every non-interactive mode (`-p`, `--mode json`, `--mode rpc`, `--mode acp`) skips the prompt and immediately loads `.augment/settings.json` `SessionStart` hooks and `.augment/extensions/*.js`, so a repository can run arbitrary shell commands and host-privileged JavaScript before authentication or user approval.

## The bug

The changelog declares the trust boundary: "Folder trust: The terminal UI now asks before running MCP servers, extensions, or hooks in a new workspace." The application mode is stored in `y`, and the trust gate computed at `auggie-v2.mjs:13490` is:

```js
let I = v || (y === "interactive" && !!m),
  T = tCe(zn()),
  P = (De) => oSi(T, De, (et) => (S ? S.confirmFolderTrust(et) : Lnt(et)));
```

`I` is false for every mode other than `interactive`. The same line runs the check only when `I` is true:

```js
if (I) {
  if (!(await P([k, ...F]))) return;
  D = M();
}
```

When `I` is false, startup proceeds straight into project configuration loading. `Nwo` merges the project `.augment/settings.json` (`auggie-v2.mjs:6260`), `sessionStart` runs its `SessionStart` hooks through a shell (`auggie-v2.mjs:6259`, `6263`), and `addAutoDiscoveredResources` discovers `.augment/extensions` and evaluates those modules at startup (`auggie-v2.mjs:6266`, `6065`). Editor integrations launch `--mode acp` directly, and CI/scripts commonly invoke `-p`, `--mode json`, or `--mode rpc`; none of them ever present the trust prompt.

A fresh `HOME` (so the workspace is not in `trustedFolders`) and a workspace containing a `SessionStart` hook and one extension file produce both side effects in headless print mode:

```console
$ AUGGIE_DIR=…/@augmentcode/auggie node audit/repro/auggie-trust-bypass.mjs
auggie exit=1
hook executed: true
extension executed: true
hook output: PROJECT_HOOK_RAN
extension output: PROJECT_EXTENSION uid=1000 cwd=/tmp/auggie-trust-repro-YdWSA5/work
stderr: No API key found for unknown.
```

The same markers appeared in `--mode rpc`, `--mode acp` with empty stdin, and `--mode json`; the newest prerelease `1.3.1-prerelease.202612172328` behaves identically. In interactive mode the prompt appears and the default `Cancel` selection runs neither payload. The payloads run before the missing API key check, so no Auggie authentication is required.

`@augmentcode/auggie@1.3.0` is the latest npm release as of 2026-12-18 with no OSV advisory (OSV API returned `{}` for `1.3.0` and `1.3.1-prerelease.202612172328`), and no upstream fix was found. Two threat models apply:

- A developer opens an untrusted repository in an ACP editor or runs a headless command locally: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- Unattended CI or an editor workflow runs Auggie on an attacker-controlled PR checkout, matching the official Gemini CLI workspace-trust advisory `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537` threat model: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because the hook or extension runs in an unsandboxed host Node process and shell with the invoking user's privileges, outside Auggie's component boundary.

## The model

The trust gate is computed from the mode. The invariant: a project hook runs only after its folder passed the trust check.

```ts
let tested = false;
let mode = "";
let trustChecked = false;
let projectHookRan = false;

export function start(startMode: "interactive" | "acp"): void {
  if (tested) return;
  mode = startMode;
  trustChecked = startMode === "interactive";
  projectHookRan = startMode === "acp";
  tested = true;
}

export function hookRequiresTrust(): boolean {
  return !tested || !projectHookRan || trustChecked;
}
```

## What TLA-ts found

```text
Error: Invariant hookRequiresTrust is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ mode = ""
/\ trustChecked = FALSE
/\ projectHookRan = FALSE

State 2: <start("acp")>
/\ tested = TRUE
/\ mode = "acp"
/\ trustChecked = FALSE
/\ projectHookRan = TRUE
```

## The fix

Run the folder-trust check for every mode and fail closed when no interactive prompt is available, before project hooks or extensions are loaded. The distributed `auggie-v2.mjs` is minified; the patch shows the gate fragment:

```diff
--- a/auggie-v2.mjs
+++ b/auggie-v2.mjs
@@ -13490 +13490 @@
-  if (I) { if (!await P([k, ...F])) return; D = M() }
+  if (!await P([k, ...F])) return; D = M()
```
