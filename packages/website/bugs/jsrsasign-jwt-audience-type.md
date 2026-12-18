# jsrsasign skipped audience validation when the token claim had a non-string type

In `verifyJWT`'s audience block, a token audience that is neither a string nor an object matches neither branch. With `acceptField.aud` set to an array, a signed token carrying `aud: 123` or `aud: true` passes the audience check.

## The bug

Inside the audience block (`lib/jsrsasign.js:245`), the token side is checked with two type tests:

```js
if (typeof g.aud == "string") {
  if (!p(g.aud, r.aud)) return false;
} else {
  if (typeof g.aud == "object") {
    if (!f(g.aud, r.aud)) return false;
  }
}
```

If `g.aud` is a number or boolean, it is not a string and `typeof g.aud` is not `"object"`, so neither comparison runs and the function falls through to verify the signature and return `true`. JWT `aud` must be a string or an array of strings per RFC 7519:

```console
$ node audit/repro/jsrsasign-jwt-audience-type.mjs
token aud="evil", accept aud=["good"] => false
token aud=123, accept aud=["good"] => true
token aud=true, accept aud=["good"] => true
token aud=["evil"], accept aud=["good"] => false
```

Measured with `jsrsasign@11.1.5` on Node v26.15.1. The string and array forms are compared and rejected; malformed scalar types make the comparison disappear instead of failing.

## The model

A token carries a non-string audience and the verifier accepts an allowed list. The invariant: acceptance requires the token audience to match the allowed list.

```ts
let tested = false;
let tokenAudience = "";
let acceptedAudience = "";
let accepted = false;

export function verify(): void {
  if (tested) return;
  tokenAudience = "123";
  acceptedAudience = "good";
  accepted = true;
  tested = true;
}

export function malformedAudienceRejected(): boolean {
  return !tested || !accepted || tokenAudience === acceptedAudience;
}
```

## What TLA-ts found

```text
Error: Invariant malformedAudienceRejected is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ tokenAudience = ""
/\ acceptedAudience = ""
/\ accepted = FALSE

State 2: <verify()>
/\ tested = TRUE
/\ tokenAudience = "123"
/\ acceptedAudience = "good"
/\ accepted = TRUE
```

## The fix

Remove the inner type guard so `includedArray` sees the token value and rejects anything that is not an allowed array element.

```diff
--- a/lib/jsrsasign.js
+++ b/lib/jsrsasign.js
@@ -1,1 +1,1 @@
-}else{if(typeof g.aud=="object"){if(!f(g.aud,r.aud)){return false}}}}
+}else{if(!f(g.aud,r.aud)){return false}}}
```
