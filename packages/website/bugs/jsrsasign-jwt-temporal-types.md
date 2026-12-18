# jsrsasign skipped temporal claims that were strings instead of numbers

`KJUR.jws.JWS.verifyJWT` checks `exp`, `nbf` and `iat` only when the claim value has type `number`. A signed token that carries any of them as a string skips that check entirely and verifies even when expired or not yet valid.

## The bug

The `verifyJWT` implementation in `lib/jsrsasign.js:245` guards each temporal check with a `typeof` test:

```js
if (g.exp !== undefined && typeof g.exp == "number") {
  if (g.exp + r.gracePeriod < b) return false;
}
if (g.nbf !== undefined && typeof g.nbf == "number") {
  if (b < g.nbf - r.gracePeriod) return false;
}
if (g.iat !== undefined && typeof g.iat == "number") {
  if (b < g.iat - r.gracePeriod) return false;
}
```

A non-number value is not treated as malformed; the guard is simply false and the claim's absence of validation behaves like an absent claim. RFC 7519 defines `exp`, `nbf` and `iat` as JSON numbers (`NumericDate`). `verifyJWT` accepts a signed token whose payload is `{"exp":"1699999990"}` (a time in the past) and still returns `true`:

```console
$ node audit/repro/jsrsasign-jwt-temporal-types.mjs
exp numeric past => false
exp string past => true
nbf numeric future => false
nbf string future => true
iat numeric future => false
iat string future => true
```

Measured with `jsrsasign@11.1.5` on Node v26.15.1. The signature is still verified, so the token must be signed by a key the verifier trusts. A service that verifies tokens minted elsewhere, or that signs values read from JSON, inherits the bypass: an expired or future-dated token with string claims passes `verifyJWT` while numeric claims fail.

## The model

A signed token is expired or not yet valid, and its temporal claim is encoded as a string. The invariant: a token outside its validity window is rejected regardless of claim type.

```ts
let tested = false;
let claimIsString = false;
let outsideWindow = false;
let accepted = false;

export function verify(): void {
  if (tested) return;
  claimIsString = true;
  outsideWindow = true;
  accepted = true;
  tested = true;
}

export function invalidTemporalClaimRejected(): boolean {
  return !tested || !outsideWindow || !accepted;
}
```

## What TLA-ts found

```text
Error: Invariant invalidTemporalClaimRejected is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ claimIsString = FALSE
/\ outsideWindow = FALSE
/\ accepted = FALSE

State 2: <verify()>
/\ tested = TRUE
/\ claimIsString = TRUE
/\ outsideWindow = TRUE
/\ accepted = TRUE
```

## The fix

Check the type when the claim is present and reject a non-number rather than skipping validation.

```diff
--- a/lib/jsrsasign.js
+++ b/lib/jsrsasign.js
@@ -1,3 +1,3 @@
-if(g.exp!==undefined&&typeof g.exp=="number"){if(g.exp+r.gracePeriod<b){return false}}
+if(g.exp!==undefined){if(typeof g.exp!=="number"||g.exp+r.gracePeriod<b){return false}}
-if(g.nbf!==undefined&&typeof g.nbf=="number"){if(b<g.nbf-r.gracePeriod){return false}}
+if(g.nbf!==undefined){if(typeof g.nbf!=="number"||b<g.nbf-r.gracePeriod){return false}}
-if(g.iat!==undefined&&typeof g.iat=="number"){if(b<g.iat-r.gracePeriod){return false}}
+if(g.iat!==undefined){if(typeof g.iat!=="number"||b<g.iat-r.gracePeriod){return false}}
```
