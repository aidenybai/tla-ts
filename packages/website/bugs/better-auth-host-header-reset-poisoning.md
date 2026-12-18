# Better Auth 1.7.31 derives password-reset links from the request Host header, allowing reset-link poisoning

`better-auth@1.7.31` (latest npm release, published 2026-12-18) accepts production deployments without a configured `baseURL` or `BETTER_AUTH_URL`. On each request it infers `ctx.context.baseURL` from the incoming request, and `requestPasswordReset` builds the emailed reset URL from that inferred origin. An unauthenticated attacker can request a password reset for a victim email with `Host: attacker.example` and `Origin: http://attacker.example`, causing the server to email `http://attacker.example/api/auth/reset-password/<token>`. If the victim opens the link, the attacker receives the reset token and can redeem it on the real origin to set a new password and take over the account.

## The bug

When `options.baseURL` is unset, `better-auth` derives the handler context origin from the request in `packages/better-auth/src/auth/base.ts` and `packages/better-auth/src/utils/url.ts:180-188`. The same inferred origin is added to `trustedOrigins` by `packages/better-auth/src/context/helpers.ts:150-157`, so the origin check accepts the attacker's `Origin` header on the reset-request route. `packages/better-auth/src/api/routes/password.ts:150-160` then builds the link with the inferred base URL:

```ts
const url = `${ctx.context.baseURL}/reset-password/${verificationToken}?callbackURL=${callbackURL}`;
await ctx.context.runInBackgroundOrAwait(
  ctx.options.emailAndPassword.sendResetPassword({
    user: user.user,
    url,
    token: verificationToken,
  }),
);
```

The exact npm package `better-auth@1.7.31` still contains this code. A fresh install was run in production mode without `baseURL` on non-loopback `172.31.2.11:33222`. The attacker-triggered reset request was accepted with `Host: attacker.example` and `Origin: http://attacker.example`, and the simulated outgoing email contained the attacker host in both the path and `callbackURL`:

```console
$ BETTER_AUTH_NODE_MODULES=…/node_modules node audit/repro/better-auth-host-header-reset-poisoning.mjs
better-auth=1.7.31 listening=http://172.31.2.11:33222
=== 1. sign up victim ===
{"token":"EafDMnFlcWMun2tfCRx2OBSAVW7cDHI3","user":{"name":"Victim","email":"victim@example.com","emailVerified":false,"createdAt":"2026-12-18T20:56:11.569Z","updatedAt":"2026-12-18T20:56:11.569Z","id":"kEuCN7Ca3oipeNMxlkfjNtifNJ4PkIRI"}}
[HTTP 200]
=== 2. attacker triggers password reset with poisoned Host/Origin ===
{"status":true,"message":"If this email exists in our system, check your email for the reset link"}
[HTTP 200]
=== 3. server-generated email link points at attacker host ===
RESET_URL=http://attacker.example/api/auth/reset-password/ZycJdQqB812cUBoGA3unUX8n?callbackURL=http%3A%2F%2Fattacker.example%2Fdone
RESET_TOKEN=ZycJdQqB812cUBoGA3unUX8n
=== 4. attacker redeems token on victim origin ===
{"status":true}
[HTTP 200]
=== 5. attacker signs in as victim ===
{"redirect":false,"token":"jMyCqnRv04NZb7zynPrr8QFYpZhSithC","user":{"name":"Victim","email":"victim@example.com","emailVerified":false,"createdAt":"2026-12-18T20:56:11.569Z","updatedAt":"2026-12-18T20:56:11.569Z","id":"kEuCN7Ca3oipeNMxlkfjNtifNJ4PkIRI"}}
[HTTP 200]
=== 6. taken-over session ===
{"session":{"id":"pfgEWKQnLmJU9s88af3RofKRKciKctx8",...},"user":{"id":"kEuCN7Ca3oipeNMxlkfjNtifNJ4PkIRI","email":"victim@example.com","name":"Victim"}}
[HTTP 200]
```

The server log line in step 3 is the lab's captured outbound email; the attacker obtains the token only when the victim opens the poisoned link on the attacker host. Step 4 redeems the token on the real server origin, and step 5 proves the new attacker password signs in as the victim.

OSV returns zero advisories for `better-auth@1.7.31`. Upstream merged an authority check in commit `62671c175d6e6a39e2ca2e5c5cb25a0175bc7f2d` (PR #13200, `fix(core): distinguish configured origins from request-inferred baseURL`) with `assertCredentialLinkAuthority`, which rejects inferred non-loopback base URLs in production. That PR was later reverted from `main` by commit `bb3d38dab8f410c79332b97eafdff7a344d3321f` (PR #13387, 2026-12-15), so it is absent from both the latest npm release `1.7.31` and current upstream `main` (the file `packages/better-auth/src/utils/credential-link.ts` returns 404 on `main` on 2026-12-18).

Preconditions: production Better Auth with no `baseURL`/`BETTER_AUTH_URL` (the inferred-origin fallback emits a startup warning), password reset enabled, attacker knows the victim's email, the HTTP layer forwards attacker-controlled `Host` to Better Auth, and the victim opens the emailed link (or a link scanner prefetches it). The same inferred-origin construction appears in magic-link and email-verification routes. CVSS 3.1 is **8.8** (`AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H`) under the no-baseURL deployment; treat unset baseURL as additional configuration complexity and it is **7.5** (`AC:H`). The attacker gains account takeover after victim interaction, not pre-auth code execution.

## The model

Credential links must use a configured base URL rather than the request Host header. The invariant: a session issued through a poisoned credential link requires a configured base URL.

```ts
let serverStarted = false;
let baseUrlConfigured = false;
let attackerHostAccepted = false;
let linkPointsToAttacker = false;
let victimClicks = false;
let attackerRedeemsToken = false;
let victimSessionIssued = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function receiveResetRequestFromAttacker(): void {
  if (!serverStarted || baseUrlConfigured || attackerHostAccepted) return;
  attackerHostAccepted = true;
}

export function buildLinkFromRequestOrigin(): void {
  if (!attackerHostAccepted || linkPointsToAttacker) return;
  linkPointsToAttacker = true;
}

export function victimOpensPoisonedLink(): void {
  if (!linkPointsToAttacker || victimClicks) return;
  victimClicks = true;
}

export function attackerRedeemsToken(): void {
  if (!victimClicks || attackerRedeemsToken) return;
  attackerRedeemsToken = true;
}

export function issueVictimSession(): void {
  if (!attackerRedeemsToken || victimSessionIssued) return;
  victimSessionIssued = true;
}

export function credentialLinkRequiresConfiguredBaseUrl(): boolean {
  return !victimSessionIssued || baseUrlConfigured;
}
```

## What TLA-ts found

```text
Error: Invariant credentialLinkRequiresConfiguredBaseUrl is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = FALSE
/\ linkPointsToAttacker = FALSE
/\ victimClicks = FALSE
/\ attackerRedeemsToken = FALSE
/\ victimSessionIssued = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = FALSE
/\ linkPointsToAttacker = FALSE
/\ victimClicks = FALSE
/\ attackerRedeemsToken = FALSE
/\ victimSessionIssued = FALSE

State 3: <receiveResetRequestFromAttacker()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = TRUE
/\ linkPointsToAttacker = FALSE
/\ victimClicks = FALSE
/\ attackerRedeemsToken = FALSE
/\ victimSessionIssued = FALSE

State 4: <buildLinkFromRequestOrigin()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = TRUE
/\ linkPointsToAttacker = TRUE
/\ victimClicks = FALSE
/\ attackerRedeemsToken = FALSE
/\ victimSessionIssued = FALSE

State 5: <victimOpensPoisonedLink()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = TRUE
/\ linkPointsToAttacker = TRUE
/\ victimClicks = TRUE
/\ attackerRedeemsToken = FALSE
/\ victimSessionIssued = FALSE

State 6: <attackerRedeemsToken()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = TRUE
/\ linkPointsToAttacker = TRUE
/\ victimClicks = TRUE
/\ attackerRedeemsToken = TRUE
/\ victimSessionIssued = FALSE

State 7: <issueVictimSession()>
/\ serverStarted = TRUE
/\ baseUrlConfigured = FALSE
/\ attackerHostAccepted = TRUE
/\ linkPointsToAttacker = TRUE
/\ victimClicks = TRUE
/\ attackerRedeemsToken = TRUE
/\ victimSessionIssued = TRUE
```

## The fix

The reverted upstream fix requires a configured base URL or allowed hosts before sending credential links in production:

```diff
--- a/packages/better-auth/src/utils/credential-link.ts
+++ b/packages/better-auth/src/utils/credential-link.ts
@@ -0,0 +1,17 @@
+import type { AuthContext } from "@better-auth/core";
+import { env } from "@better-auth/core/env";
+import { APIError } from "@better-auth/core/error";
+import { isLoopbackHost } from "@better-auth/core/utils/host";
+
+export function assertCredentialLinkAuthority(ctx: AuthContext): void {
+	if (
+		ctx.baseURLSource === "inferred" &&
+		env.NODE_ENV === "production" &&
+		(!ctx.baseURL || !isLoopbackHost(new URL(ctx.baseURL).hostname))
+	) {
+		const message =
+			"Configure baseURL or allowedHosts to send credential links in production.";
+		ctx.logger.error(message);
+		throw APIError.fromStatus("INTERNAL_SERVER_ERROR", { message });
+	}
+}
--- a/packages/better-auth/src/api/routes/password.ts
+++ b/packages/better-auth/src/api/routes/password.ts
@@ -3,6 +3,7 @@ import { createAuthEndpoint } from "@better-auth/core/api";
 import { APIError, BASE_ERROR_CODES } from "@better-auth/core/error";
 import { generateId } from "@better-auth/core/utils/id";
 import * as z from "zod";
+import { assertCredentialLinkAuthority } from "../../utils/credential-link";
 import { getDate } from "../../utils/date";
 import {
 	assertPasswordNotTooLong,
@@ -101,6 +102,7 @@ export const requestPasswordReset = createAuthEndpoint(
 				code: "RESET_PASSWORD_DISABLED",
 			});
 		}
+		assertCredentialLinkAuthority(ctx.context);
 		const { email, redirectTo } = ctx.body;

 		const user = await ctx.context.internalAdapter.findUserByEmail(email, {
```
