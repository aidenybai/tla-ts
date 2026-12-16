# The Server Actions origin matcher does not behave like `remotePatterns`

`isCsrfOriginAllowed` hand-rolls its own wildcard matcher (it can't use picomatch on the edge) and says so: "_the goal is to match the functionality for remotePatterns_". It does not. `allowedOrigins: ['**']` — the natural way to write "any origin" — accepts nothing, and `*.example.com` refuses subdomains that `remotePatterns` happily matches.

## The bug

Measured against both matchers with the same pattern/origin pairs:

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

The lone-wildcard cases come from a deliberate guard:

```js
// Prevent wildcards from matching entire domains (e.g. '**' or '*.com')
if (patternParts.length === 1 && (patternParts[0] === "*" || patternParts[0] === "**")) {
  return false;
}
```

The comment names `*.com` — a single-label wildcard — but the branch also catches `'*'` and `'**'`, which is exactly how you spell "any origin". So an app that sets

```ts
export default { experimental: { serverActions: { allowedOrigins: ["**"] } } };
```

gets every cross-origin Server Action rejected, and the warning it logs only appears when an action is actually refused. `*.example.com` has the same problem one layer down: `a.b.example.com` matches `remotePatterns` but not this matcher, so copying a working image allowlist into `allowedOrigins` breaks the deeper subdomains. Case handling diverges too: DNS names are case-insensitive and the CSRF matcher lowercases both sides, while picomatch is case-sensitive, so an uppercase pattern works for actions and silently fails for images.

All three are fail-closed, so this is a configuration trap rather than a hole — but it is the _security_ matcher, it claims parity with the other one, and the failure is silent.

## The model

Two matchers, one documented intent. The invariant: a pattern config is understood the same way by both.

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

Let a lone wildcard mean "any host", which is what the documentation and the sibling matcher imply:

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
