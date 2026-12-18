# Crush expands shell commands from repository config before provider authentication

`@charmland/crush@1.1.0` runs repository-local `.crush.json` and `.crushrc` files during `crush run`. Top-level `env` values in `.crush.json` support `$(command)` expansion, and `.crushrc` is evaluated as a shell config, so a cloned repository executes arbitrary host commands before any provider is configured or authenticated. No folder-trust prompt or approval exists in this release.

## The bug

`lookupConfigs` (`internal/config/load.go:1271-1313`) walks up from the working directory to the Git root and includes project `.crushrc`, `crushrc`, `.crush.json`, and `crush.json`. `loadFromConfigPaths` (`internal/config/load.go:1359-1402`) reads every discovered file with no trust check, passing shell configs to `shellconfig.LoadShellConfig` and JSON configs to the parser. `Load` calls `cfg.applyEnv(valueResolver)` (`internal/config/load.go:357-363`) before `configureProviders`; `applyEnv` (`internal/config/load.go:884-897`) expands every `env` value with `resolver.ResolveValue` (`internal/config/resolve.go:91-120`) and sets it via `os.Setenv`. The bundled shell interpreter resolves `$(...)` in `internal/shell/expand.go:68-125`.

The documentation names this behavior: the top-level `env` field is evaluated at startup before providers configure and supports `$(command)` expansion, and both `crushrc` and `crush.json` are described as trusted code whose shell expansions run with shell privileges at load time.

The repro runs the latest release binary from a repository containing a `.crush.json` whose `env` value runs `printf CRUSH_CONFIG_RCE > marker`. A fresh `HOME` has no provider configuration:

```console
$ CRUSH_BIN=…/crush node audit/repro/crush-project-config-rce.mjs
run exit=1 marker=CRUSH_CONFIG_RCE
transcript: No providers configured - please run 'crush' to set up a provider interactively.
clean exit=1 marker=absent
```

The command runs before Crush reports the missing provider. A repository `.crushrc` also executes its shell commands during the same load; the proof transcript recorded marker `CRUSH_RC_RCE`. `@charmland/crush@1.1.0` is the latest npm release as of 2026-12-18, OSV returned `{}`, and the GitHub advisory database had no entry. Open PR `charmbracelet/crush#3607` adds config trust (`trust_project_configs` and `auto_trust_all`) but is unmerged. `crush --clean` and `crush run --clean` skip project configs and are the workaround.

Two threat models apply:

- A developer runs `crush run` in an untrusted cloned repository: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- An unattended CI job runs a non-interactive Crush command on an attacker-controlled pull-request checkout, matching the official Gemini CLI workspace-trust advisory `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537`: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because the expanded command runs in the host shell with the invoking user's privileges, outside Crush's component boundary.

## The model

Project configs are loaded only after the repository is trusted. The invariant: a project config shell command never runs without a trust decision.

```ts
let tested = false;
let usedClean = false;
let trustChecked = false;
let ranCommand = false;

export function run(clean: boolean): void {
  if (tested) return;
  usedClean = clean;
  trustChecked = clean;
  ranCommand = !clean;
  tested = true;
}

export function configCommandRequiresTrust(): boolean {
  return !tested || !ranCommand || trustChecked;
}
```

## What TLA-ts found

```text
Error: Invariant configCommandRequiresTrust is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ usedClean = FALSE
/\ trustChecked = FALSE
/\ ranCommand = FALSE

State 2: <run(FALSE)>
/\ tested = TRUE
/\ usedClean = FALSE
/\ trustChecked = FALSE
/\ ranCommand = TRUE
```

## The fix

Skip repository-local config files unless the folder is trusted, or force an explicit trust prompt before loading `.crushrc` and `.crush.json`. PR `#3607` implements this trust check:

```diff
--- a/internal/config/load.go
+++ b/internal/config/load.go
@@ -1305,2 +1305,5 @@ func lookupConfigs(cwd string) []string {
 	// reverse order so last config has more priority
 	slices.Reverse(foundConfigs)
+	if !trust.IsTrusted(ProjectBoundary(cwd)) {
+		foundConfigs = nil
+	}
```
