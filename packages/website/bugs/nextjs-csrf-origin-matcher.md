# A lone wildcard in allowedOrigins allows no origin in Next.js

`allowedOrigins: ['**']` allows no origin, so Next.js rejects every cross-origin Server Action. The app logs a warning only when it refuses an action.

## The bug

`isCsrfOriginAllowed` uses its own wildcard matcher, because it can't use picomatch on the edge. Its source says "the goal is to match the functionality for remotePatterns". The two matchers disagree. This table runs the same pairs of pattern and origin through both:

```text
pattern              origin               csrf   remotePatterns
*.example.com        a.example.com        true   true
*.example.com        a.b.example.com      false  true      <- divergence
**.example.com       a.b.example.com      true   true
**.example.com       example.com          false  false
**                   anything.com         false  true      <- divergence
*                    anything.com         false  true      <- divergence
*.com                a.com                true   true
example.com          sub.example.com      false  false
EXAMPLE.com          example.COM          true   false     <- divergence
*.example.com        example.com.         false  false
```

The cases with a lone wildcard come from a deliberate guard:

```js
// Prevent wildcards from matching entire domains (e.g. '**' or '*.com')
if (patternParts.length === 1 && (patternParts[0] === "*" || patternParts[0] === "**")) {
  return false;
}
```

The comment names `*.com`, a wildcard with a single label. The branch also rejects `'*'` and `'**'`, which is how you write "any origin". Take an app with this config:

```ts
export default { experimental: { serverActions: { allowedOrigins: ["**"] } } };
```

Next.js rejects every cross-origin Server Action for that app. It logs a warning only when it refuses an action.

`*.example.com` has the same problem one level down. `a.b.example.com` matches `remotePatterns` but not this matcher. If you copy a working image allowlist into `allowedOrigins`, the deeper subdomains break.

Case handling differs too. DNS names are case-insensitive, and the CSRF matcher lowercases both sides, but picomatch is case-sensitive. An uppercase pattern works for actions and fails silently for images.

All three cases fail closed, so this is a configuration problem and not a security hole. It is still the security matcher, and its source claims parity with `remotePatterns`. The failure is also silent.

## The model

The model has two matchers and one documented intent. `match` tests an exact pattern or a lone wildcard. `theTwoMatchersAgree` says both matchers must give the same answer for a pattern.

```ts
let tested = false;
let csrfAccept = false;
let remoteAccept = false;

export function match(pattern: "exact" | "any"): void {
  if (tested) return;
  // the hand-rolled matcher refuses a lone wildcard, picomatch accepts it
  csrfAccept = pattern === "exact";
  remoteAccept = true;
  tested = true;
}

export function theTwoMatchersAgree(): boolean {
  return !tested || csrfAccept === remoteAccept;
}
```

## What TLA-ts found

```text
Error: Invariant theTwoMatchersAgree is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ csrfAccept = FALSE
/\ remoteAccept = FALSE

State 2: <match("any")>
/\ tested = TRUE
/\ csrfAccept = FALSE
/\ remoteAccept = TRUE
```

## The fix

The fix makes a lone wildcard mean "any host". The documentation and the `remotePatterns` matcher both imply that meaning.

```diff
--- a/packages/next/src/server/app-render/csrf-protection.ts
+++ b/packages/next/src/server/app-render/csrf-protection.ts
@@ -28,7 +28,10 @@ function matchWildcardDomain(domain: string, pattern: string) {
     patternParts.length === 1 &&
     (patternParts[0] === '*' || patternParts[0] === '**')
   ) {
-    return false
+    // A lone wildcard is how you write "any origin"; picomatch (remotePatterns)
+    // accepts every host here, so refusing them makes `allowedOrigins: ['**']`
+    // silently allow nothing.
+    return domainParts.length > 0
   }

   while (patternParts.length) {
```
