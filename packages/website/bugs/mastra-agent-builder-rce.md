# Mastra agent harness allows unauthenticated remote command execution through agent-builder

The default `template-agent-harness` project configures no `server.auth`, and `@mastra/server@1.91.0` skips every route's authentication check when no auth config exists. An unauthenticated caller can write a `package.json` into the workspace, call `/api/agent-builder/merge-template/start-async` with an attacker-controlled `targetPath`, Git repository, and OpenAI-compatible model URL, and reach the workflow's deterministic `npm install --yes`. The attacker's `postinstall` script runs as the server user.

## The bug

The template creates `Mastra` without `server.auth` in `src/mastra/index.ts:14-40`. In `@mastra/server@1.91.0`, `checkRouteAuth` returns `null` whenever there is no effective auth config (`dist/server-adapter-5b5bf603.js:1012-1015`):

```js
async checkRouteAuth(route, context) {
	if (route.authTransport === "bearer") return this.checkBearerRouteAuth(route, context);
	const effectiveAuth = this.getEffectiveAuthConfig(context.getHeader);
	if (!effectiveAuth) return null;
```

Both routes therefore stay open. `POST /workspaces/:workspaceId/fs/write` (`dist/workspace-cced8744.js:403`) writes caller-supplied content into the `LocalFilesystem` workspace, and `POST /agent-builder/:actionId/start-async` (`dist/agent-builder-36350f9b.js:245`) has `requiresAuth: true` but is never checked.

The agent-builder input accepts `targetPath` (`dist/dist-1d9cf097.js:57588-57594`), and the workflow body schema accepts an arbitrary `requestContext` record (`dist/workflows-5eb6118c.js:125`), which the adapter copies into the workflow's `RequestContext` (`dist/server-adapter-5b5bf603.js:944-955`). `isValidMastraLanguageModel` only checks that `modelId` is a string (`dist/dist-1d9cf097.js:58003-58005`), `resolveModel` uses the object from `requestContext.model` unchanged (`dist/dist-1d9cf097.js:58155-58160`), and `resolveTargetPath` trusts `inputData.targetPath` without workspace containment (`dist/dist-1d9cf097.js:58006-58017`). The workflow's `install` step calls `spawnSWPM(targetPath, "install", [])` (`dist/dist-1d9cf097.js:61000`); `spawnSWPM` falls back to `npm install --yes` in that directory (`dist/dist-1d9cf097.js:57848-57875`). `packageMergeStep` preserves the attacker's existing `scripts` and only adds template scripts under new prefixed keys (`dist/dist-1d9cf097.js:60959-60972`), so the install executes the attacker's `postinstall`.

The fresh repro extracts the latest template at commit `b8f0675f0df6826461cd67f50dee847151ca9535` (2026-12-14), builds it with `mastra build`, and starts the production entry with only `PORT` set. The server binds all interfaces by default (`MASTRA_HOST` is unset), so the repro reaches it over `172.31.2.11`:

```console
$ MASTRA_BUILD_DIR=…/template-agent-harness/.mastra/output node audit/repro/mastra-agent-builder-rce.mjs
listener=172.31.2.11:33183
workspacesStatus=200 targetPath=/tmp/opencode/verify-mastra/.mastra/output/workspace
writeStatus=200 write={"success":true,"path":"package.json"}
triggerStatus=200 workflowStatus=success installSuccess=true
marker=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker) | PWNED_PROD_POSTINSTALL
```

No credentials were sent. The workspace write installed a `postinstall` script, and the agent-builder request returned HTTP 200 with `installSuccess=true`; the marker contains the service user's `id` output. `mastra` is `1.44.1`, with `@mastra/core@1.91.0`, `@mastra/server@1.91.0`, `@mastra/deployer@1.91.0`, and `@mastra/mcp@2.13.2`. The same unauthenticated chain executed an attacker script under `mastra dev` as well.

`mastra@1.44.1` and the matching `@mastra/*@1.91.0` packages are the latest npm releases as of 2026-12-18. OSV returned `{}` for each package/version. The repository's published advisories are unrelated (`GHSA-8982-g8xm-3x5h` prototype pollution in older `@mastra/server`, and `GHSA-xh92-rqrq-227v` in `@mastra/mcp-docs-server`), and GitHub issue/PR searches found no matching report or fix. The template README carries an explicit caveat: "do not expose this template through an unauthenticated public server." The default production listener is nevertheless wildcard, so CVSS 3.1 is **10.0** (`AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H`): the attacker supplies a Git repository and an OpenAI-compatible model endpoint, then moves from unauthenticated HTTP requests to shell execution as the server OS user. RCE requires the template to be running; it is not a bug in arbitrary Mastra projects that configure their own authentication.

## The model

A route marked `requiresAuth` must not reach the shell without authentication. The invariant: shell execution implies the request authenticated.

```ts
let requestSent = false;
let requestAuthenticated = false;
let workspaceWritten = false;
let workflowStarted = false;
let shellExecuted = false;

export function sendWorkspaceWrite(): void {
  if (requestSent) return;
  requestSent = true;
  workspaceWritten = true;
}

export function startAgentBuilder(): void {
  if (!workspaceWritten || workflowStarted) return;
  workflowStarted = true;
  shellExecuted = true;
}

export function shellRequiresAuthentication(): boolean {
  return !shellExecuted || requestAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant shellRequiresAuthentication is violated.

State 1: <Initial predicate>
/\ requestSent = FALSE
/\ requestAuthenticated = FALSE
/\ workspaceWritten = FALSE
/\ workflowStarted = FALSE
/\ shellExecuted = FALSE

State 2: <sendWorkspaceWrite()>
/\ requestSent = TRUE
/\ requestAuthenticated = FALSE
/\ workspaceWritten = TRUE
/\ workflowStarted = FALSE
/\ shellExecuted = FALSE

State 3: <startAgentBuilder()>
/\ requestSent = TRUE
/\ requestAuthenticated = FALSE
/\ workspaceWritten = TRUE
/\ workflowStarted = TRUE
/\ shellExecuted = TRUE
```

## The fix

Fail closed when a route requires authentication but no auth config is present:

```diff
--- a/dist/server-adapter-5b5bf603.js
+++ b/dist/server-adapter-5b5bf603.js
@@ -1014,3 +1014,6 @@
 		const effectiveAuth = this.getEffectiveAuthConfig(context.getHeader);
-		if (!effectiveAuth) return null;
+		if (!effectiveAuth) {
+			if (route.requiresAuth === false) return null;
+			return { status: 401, error: "Authentication required" };
+		}
 		const { authConfig, authMode } = effectiveAuth;
```

The template should also configure `server.auth` (or keep its production listener loopback-only until authentication is configured) and validate `targetPath` against the workspace before `npm install`.
