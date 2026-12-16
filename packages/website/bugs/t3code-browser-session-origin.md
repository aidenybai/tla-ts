# A cross-origin page can replace t3code's browser session

`POST /api/auth/browser-session` reads the session cookie and revokes the session it names, but it never calls `authenticateRequest`, so the origin gate that guards every other cookie-authenticated route does not run. A page on another same-site origin can post its own pairing code, take over the bean's cookie for a moment, and leave the victim signed out — or signed in with the poster's narrower scopes.

## The bug

`apps/server/src/auth/http.ts:340-354` selects the cookie credential and passes it to `serverAuth.createBrowserSession(...)` as `previousSessionToken`, which `EnvironmentAuth.ts:1041-1060` turns into a `replaceSessionId` (a revocation). The check that rejects a foreign browser origin lives inside `authenticateRequest` (`EnvironmentAuth.ts:927-936`), which this route does not go through.

Cookies ignore ports, so a page served from any other port on the same host is "same-site": the browser sends the session cookie with the cross-origin POST.

Measured on a live server (`node apps/server/src/bin.ts serve --port 3802`):

```text
1. victim pairs from the app origin                      -> 200  set-cookie: t3_session_3802_3755bae0f1b7=…
   GET /api/projects with that cookie                    -> 200
2. mint a narrow code with the victim session            -> 3GMPGFHQQCBZ   (scopes: ["orchestration:read"])
3. POST it from http://127.0.0.1:3000 *with* that cookie -> 200  set-cookie: t3_session_3802_3755bae0f1b7=…
4. GET /api/auth/session with the victim's ORIGINAL cookie -> {"authenticated":false, …}     <- revoked
5. GET /api/auth/session with the new cookie               -> {"authenticated":true, …}
6. control: GET /api/projects with Origin https://evil.example -> 401 invalid_credential
```

Row 4 is the damage and row 6 is the contrast: the origin gate exists, and this one route skips it. It also contradicts the project's own doc (`docs/internals/04_environment-auth.md`: "Cookies span ports; reject cookie-authenticated requests … from other same-site origins").

The replacement can only be a downgrade — a pairing code cannot carry more than its minter holds — so this is a session swap and a forced re-pair, not privilege escalation.

## The model

Any request that reads or replaces a cookie-authenticated session must pass the origin gate. The invariant: cookie-authenticated routes check the origin.

```ts
let tested = false;
let guarded = false;
let handled = false;

export function post(route: "projects" | "browser-session"): void {
  if (tested) return;
  // the origin gate lives in authenticateRequest, which this route never calls
  guarded = route === "projects";
  handled = true;
  tested = true;
}

export function cookieAuthenticatedRoutesCheckTheOrigin(): boolean {
  return !tested || guarded;
}
```

## What TLA-ts found

```text
Error: Invariant cookieAuthenticatedRoutesCheckTheOrigin is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ guarded = FALSE
/\ handled = FALSE

State 2: <post("browser-session")>
/\ tested = TRUE
/\ guarded = FALSE
/\ handled = TRUE
```

## The fix

Run the same gate before the session is replaced (the full form also compares `x-forwarded-host` and the trusted dev origins, as `isBrowserOriginAllowed` does):

```diff
--- a/apps/server/src/auth/http.ts
+++ b/apps/server/src/auth/http.ts
@@ -342,6 +342,21 @@ export const layer = HttpApiBuilder.group(
               sessions.cookieName,
               sessions.legacyCookieName,
             );
+            // Replacing a session revokes the session the cookie names, so this
+            // request is cookie-authenticated: apply the same origin gate that
+            // `authenticateRequest` applies to every other cookie route.
+            const requestOrigin = request.headers.origin;
+            const requestHost = request.headers.host;
+            if (
+              previousCredential &&
+              EnvironmentAuth.isBrowserCookieCredential(previousCredential.source) &&
+              requestOrigin !== undefined &&
+              requestOrigin !== "null" &&
+              requestHost !== undefined &&
+              new URL(requestOrigin).host !== requestHost
+            ) {
+              return yield* failEnvironmentAuthInvalid("invalid_credential");
+            }
             const result = yield* serverAuth.createBrowserSession(
               args.payload.credential,
               deriveAuthClientMetadata({ request }),
```
