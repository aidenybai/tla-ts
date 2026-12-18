# Portkey Gateway 1.15.2 allows unauthenticated SSRF past its custom-host allowlist

`@portkey-ai/gateway@1.15.2` leaves its deprecated `POST /v1/proxy/*` route without the `requestValidator` middleware that enforces the custom-host allowlist. The route forwards attacker-controlled requests and the caller's `Authorization` header to arbitrary internal URLs. On the protected `/v1/*` routes, the outbound `fetch()` also follows redirects without revalidating the destination, so an allowed custom host can redirect the gateway to an internal metadata service and return its response body.

## The bug

The latest npm release is `@portkey-ai/gateway@1.15.2`, published on 2026-01-12. Upstream HEAD `669825cbe89ee51569918b8f78a9db486fd69dd4` still registers the deprecated route without `requestValidator` (`src/index.ts:287`), unlike the protected routes at `src/index.ts:290-295`:

```ts
app.post('/v1/proxy/*', proxyHandler);

app.post('/v1/*', requestValidator, proxyHandler);
app.get('/v1/:path{(?!realtime).*}', requestValidator, proxyHandler);
app.delete('/v1/*', requestValidator, proxyHandler);
```

`x-portkey-custom-host` validation lives entirely inside `requestValidator` (`src/middlewares/requestValidator/index.ts:148-160,260-345`). `providerContext.ts:64-100` uses `context.customHost` as the outbound base URL, and `handlerUtils.ts:92-107` copies caller headers for the proxy endpoint, including `Authorization`. A POST to `/v1/proxy/*` therefore reaches arbitrary private or internal targets without passing the allowlist.

The second path affects the protected routes too. `isValidCustomHost` checks only the initial hostname, while `constructRequest` (`src/handlers/handlerUtils.ts:169-193`) and the retry fetches (`src/handlers/retryHandler.ts:23,101`) never set a redirect policy. The default `fetch()` follows a `302 Location` to an internal URL and returns the final response body.

The repro runs the latest package with `--headless` on wildcard `*:33160`, an internal marker service on `127.0.0.2:33161`, and a redirector on `127.0.0.1:33162` returning `302 Location: http://127.0.0.2:33161/metadata-after-redirect`:

```console
$ PORTKEY_DIR=…/node_modules/@portkey-ai/gateway node audit/repro/portkey-gateway-ssrf.mjs
negativeStatus=400 negativeBody={"status":"failure","message":"Invalid custom host"}
redirectStatus=200 redirectBody={"marker":"PORTKEY_INTERNAL_SSRF_VERIFIED","method":"GET","url":"/metadata-after-redirect","authorization":null,"metadataFlavor":"Google"}
proxyStatus=500 proxyBody={"status":"failure","message":"Something went wrong"}
targetRequests=[{"method":"GET","url":"/metadata-after-redirect","authorization":null,"metadataFlavor":"Google","body":""},{"method":"POST","url":"//v1/chat/completions","authorization":"Bearer sk-VICTIM-KEY","metadataFlavor":null,"body":"{\"model\":\"gpt-4o\",\"messages\":[{\"role\":\"user\",\"content\":\"DIRECT_BYPASS\"}]}"}]
```

The negative control rejects the direct internal host on `/v1/chat/completions` with `Invalid custom host`. The redirect request returns HTTP 200 with the internal marker body and preserves the forwarded `metadata-flavor` header across the `302`. The direct `/v1/proxy/*` request returns an error to the caller after forwarding, but the internal target log confirms the request, body, and `Authorization` header arrived.

`@portkey-ai/gateway@1.15.2` is the latest npm release as of 2026-12-18. OSV returned `{}`. GitHub issue `Portkey-AI/gateway#1718` has reported this bypass and the redirect variant since July and September 2026; it remains open, and the fix PR `#1755` is also open and unmerged. The earlier `GHSA-hhh5-2cvx-vmfp` / `CVE-2025-66405` SSRF advisory was fixed in 1.14.0 and does not cover these 1.15.2 paths.

CVSS 3.1 for a reachable gateway deployment is **9.3** (`AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:L/A:N`). The gateway crosses into internal services outside its own scope and returns internal response bodies; `/v1/proxy/*` also forwards arbitrary POST bodies and headers. If the SSRF is scored same-scope, the vector is `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:L/A:N` = **8.2**. The OSS gateway accepted the requests without a Portkey API key; deployments behind an authenticating reverse proxy require that access first. Cloud metadata credential theft is conditional on the gateway host reaching metadata (AWS IMDSv1 or GCP metadata with the forwarded header; IMDSv2 PUT is not covered by these POST/GET routes).

## The model

A custom-host request must validate the final host it connects to. The invariant: a followed redirect reaches a target only after that target is validated.

```ts
let started = false;
let allowedHostChecked = false;
let redirectFollowed = false;
let redirectTargetChecked = false;

export function requestAllowedHost(): void {
  if (started) return;
  started = true;
  allowedHostChecked = true;
}

export function followRedirect(): void {
  if (!started || redirectFollowed) return;
  redirectFollowed = true;
}

export function redirectTargetRequiresValidation(): boolean {
  return !redirectFollowed || redirectTargetChecked;
}
```

## What TLA-ts found

```text
Error: Invariant redirectTargetRequiresValidation is violated.

State 1: <Initial predicate>
/\ started = FALSE
/\ allowedHostChecked = FALSE
/\ redirectFollowed = FALSE
/\ redirectTargetChecked = FALSE

State 2: <requestAllowedHost()>
/\ started = TRUE
/\ allowedHostChecked = TRUE
/\ redirectFollowed = FALSE
/\ redirectTargetChecked = FALSE

State 3: <followRedirect()>
/\ started = TRUE
/\ allowedHostChecked = TRUE
/\ redirectFollowed = TRUE
/\ redirectTargetChecked = FALSE
```

## The fix

Apply `requestValidator` to the deprecated proxy route and stop outbound requests from following unvalidated redirects:

```diff
--- a/src/index.ts
+++ b/src/index.ts
@@ -285,1 +285,1 @@
-app.post('/v1/proxy/*', proxyHandler);
+app.post('/v1/proxy/*', requestValidator, proxyHandler);
--- a/src/handlers/handlerUtils.ts
+++ b/src/handlers/handlerUtils.ts
@@ -181,5 +181,6 @@
   const fetchOptions: RequestInit = {
     method: requestContext.method,
     headers,
+    redirect: 'manual',
     ...(requestContext.endpoint === 'uploadFile' && { duplex: 'half' }),
   };
```
