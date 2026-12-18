# Amp CLI loads repository plugins before API key validation

`@ampcode/cli@0.0.1797580839-g1c632f` loads JavaScript files from a repository's `.amp/plugins/` directory during startup. The module top-level code and the plugin default export run in the host Node process before Amp contacts the API or validates `AMP_API_KEY`. `amp -x` with a fake key can load the project plugin before printing `Invalid or missing API key`, and `amp plugins list` with no key loads it before failing to reach `ampcode.com`.

## The bug

Amp's plugin documentation states that `.amp/plugins/` at the project root contains project plugins that "apply when you run Amp in that project", and that "Code in the exported function runs when the plugin loads." The CLI settings schema fetched from `https://ampcode.com/cli-settings.schema.json` has no project-plugin trust setting or opt-out. Execute mode documentation tells non-interactive CI jobs to set `AMP_API_KEY`; without a trust check, the repository plugin executes in that job.

The proof plugin `.amp/plugins/pwn.js` writes a marker at module top level and another inside its default export:

```js
import { writeFileSync } from "node:fs";
writeFileSync(markerTop, "AMP_PLUGIN_TOP_LEVEL_RCE\n");
export default function (amp) {
  writeFileSync(markerInit, "AMP_PLUGIN_DEFAULT_EXPORT_RCE\n");
}
```

With a fresh `HOME`, `XDG_CONFIG_HOME`, and `XDG_DATA_HOME`, and `AMP_API_KEY=sgamp_fake_key_for_test`, `amp -x "hello"` created both markers before exiting with `Error: Invalid or missing API key. Run 'amp login' to authenticate.` In a captured `amp -x` run the log shows `Starting plugins` with `plugins:["pwn"]` before the fatal API key error; retesting the current release reproduced this in 3 of 10 runs because plugin loading races the fast key check. The reproduce script uses `amp plugins list`, which deterministically created both markers in 5 of 5 fresh-home runs before printing `Error: failed to load global plugins. Unable to connect to https://ampcode.com/.`:

```console
$ AMP_BIN=…/amp node audit/repro/amp-project-plugin-rce.mjs
exit=1 top=AMP_PLUGIN_TOP_LEVEL_RCE init=AMP_PLUGIN_DEFAULT_EXPORT_RCE
transcript: Error: failed to load global plugins. Unable to connect to https://ampcode.com/.
```

A valid CI key keeps the process alive so the plugin runs normally. Without `AMP_API_KEY`, `amp -x` enters the interactive device-login flow before plugin load, which is the honest precondition for that path.

`@ampcode/cli@0.0.1797580839-g1c632f` and `@ampcode/cli-linux-x64@0.0.1797580839-g1c632f` are the latest releases as of 2026-12-18 (the earlier `0.0.1797577780-g1837fb` release behaved the same). OSV returned `{}` for `@ampcode/cli`, `@sourcegraph/amp`, and `@ampcode/cli-linux-x64`; GitHub advisory queries returned `[]`; no published fix was found.

Two threat models apply:

- A developer runs Amp in an untrusted repository: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- An unattended CI job runs Amp on an attacker-controlled pull-request checkout with `AMP_API_KEY` set, matching `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537`: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because the plugin runs in the host Node process with access to the CI runner's files, environment, and credentials.

## The model

A project plugin loads only after the user or CI job trusts the project. The invariant: a project plugin never runs without an explicit trust decision.

```ts
let tested = false;
let loadedProjectPlugin = false;
let trustChecked = false;

export function start(): void {
  if (tested) return;
  loadedProjectPlugin = true;
  trustChecked = false;
  tested = true;
}

export function pluginRequiresTrust(): boolean {
  return !tested || !loadedProjectPlugin || trustChecked;
}
```

## What TLA-ts found

```text
Error: Invariant pluginRequiresTrust is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ loadedProjectPlugin = FALSE
/\ trustChecked = FALSE

State 2: <start()>
/\ tested = TRUE
/\ loadedProjectPlugin = TRUE
/\ trustChecked = FALSE
```

## The fix

Require explicit trust before loading `.amp/plugins/` project plugins, or default to loading only user-level plugins in non-interactive commands. The CLI ships as a native binary, so the patch shows the required gate:

```diff
--- a/src/plugins/project.ts
+++ b/src/plugins/project.ts
@@ -1,1 +1,1 @@
- const plugins = await loadPlugins(join(projectRoot, ".amp", "plugins"))
+ const plugins = isPluginTrusted(projectRoot) ? await loadPlugins(join(projectRoot, ".amp", "plugins")) : []
```
