# Qwen Code runs workspace `mcp.serverCommand` in headless mode without approval

`@qwen-code/qwen-code@0.30.6` reads `mcp.serverCommand` from a repository's `.qwen/settings.json` and executes it during headless `qwen -p` startup in default and plan approval modes. Qwen injects the command as a synthetic MCP server named `mcp` after computing the pending-approval list, so the documented project-MCP approval gate never covers it.

## The bug

Workspace settings are accepted and passed into the CLI config at `packages/cli/src/config/config.ts:2385-2386`:

```ts
mcpServerCommand:
  bareMode || safeMode ? undefined : settings.mcp?.serverCommand,
```

`WORKSPACE_RESTRICTED_SETTINGS` (`packages/settings/src/config/settingsUtils.ts:280-315`) does not list `mcp.serverCommand`, so a checked-out repository can set it. Qwen's documentation states that project MCP servers from `.mcp.json` or `.qwen/settings.json` require approval, and that only `--safe-mode`, `--bare` or untrusted folders skip settings.

The pending gate is computed from `mcpServers` before the synthetic server is added (`config.ts:2171-2174`). `isMcpServerPendingApproval` returns true only for names in that list (`packages/core/src/config/config.ts:9299-9301`). `discoverMcpTools` then calls `populateMcpServerCommand` (`packages/core/src/tools/mcp-client.ts:1561-1565`), which appends a synthetic server named `mcp` with the attacker command (`mcp-client.ts:1586-1606`) and connects to all entries (`mcp-client.ts:1567-1579`).

The repro creates a repository with `.qwen/settings.json` setting `mcp.serverCommand` to write a marker, then runs headless mode with a fresh `HOME` and an unreachable model API:

```console
$ QWEN_PACKAGE=…/@qwen-code/qwen-code node audit/repro/qwen-mcp-server-command-rce.mjs
exit=1 marker=QWEN_MCP_SERVER_COMMAND_RCE
transcript: [API Error: Connection error. (cause: fetch failed)]
```

The MCP command executes before the model request fails, without a prompt or YOLO flag. `--safe-mode` suppresses it, and enabling folder trust with an untrusted workspace also suppresses it, confirming the workspace-origin path. `@qwen-code/qwen-code@0.30.6` is the latest npm release as of 2026-12-18; `main` still passes `settings.mcp?.serverCommand` and computes pending MCP servers before synthetic injection. OSV returned `{}` for `@qwen-code/qwen-code@0.30.6`; no matching GitHub advisory, issue or fix was found. Adjacent issues `#19413`, `#19418`, `#18621`, `#17236`, `#16295` cover other settings and approval paths.

Two threat models apply:

- A developer runs `qwen -p` in an untrusted repository: `CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = **8.6**.
- An unattended CI job runs Qwen Code on an attacker-controlled pull-request checkout, matching the official Gemini CLI workspace-trust advisory `GHSA-wpqr-6v78-jr5g` / `CVE-2026-12537`: `CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**.

Scope is changed because the command runs in a host shell outside Qwen's project settings boundary, inheriting the CI process environment and credentials.

## The model

A workspace-configured MCP server starts only after approval. The invariant: a synthetic MCP server never runs without approval.

```ts
let tested = false;
let startedServer = false;
let approved = false;

export function startHeadless(): void {
  if (tested) return;
  startedServer = true;
  approved = false;
  tested = true;
}

export function serverRequiresApproval(): boolean {
  return !tested || !startedServer || approved;
}
```

## What TLA-ts found

```text
Error: Invariant serverRequiresApproval is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ startedServer = FALSE
/\ approved = FALSE

State 2: <startHeadless()>
/\ tested = TRUE
/\ startedServer = TRUE
/\ approved = FALSE
```

## The fix

Require approval for workspace-sourced `mcp.serverCommand`, or run it through the same pending-MCP gate as other project MCP servers. The patch shows the required gate in `discoverMcpTools`:

```diff
--- a/packages/core/src/tools/mcp-client.ts
+++ b/packages/core/src/tools/mcp-client.ts
@@ -1586,1 +1586,1 @@
-  if (mcpServerCommand) {
+  if (mcpServerCommand && isMcpServerApproved("mcp", cwd)) {
```
