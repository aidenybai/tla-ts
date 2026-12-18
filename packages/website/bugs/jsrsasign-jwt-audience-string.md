# jsrsasign disabled audience validation when the accepted audience was a string

`KJUR.jws.JWS.verifyJWT` documents `acceptField.aud` as either an array or a single value, but its audience block runs only when `acceptField.aud` is an object. Passing the documented string form skips the audience check entirely, so a token issued for any other audience verifies.

## The bug

The audience check in `lib/jsrsasign.js:245` is gated on the type of the accepted audience:

```js
if (g.aud !== undefined && typeof r.aud === "object") {
  if (typeof g.aud == "string") {
    if (!p(g.aud, r.aud)) return false;
  } else {
    if (typeof g.aud == "object") {
      if (!f(g.aud, r.aud)) return false;
    }
  }
}
```

The documented `acceptField.aud` form is a string or an array: "Payload.aud (audience) - Payload.aud is included in acceptField.aud array or the same as value if specified." A string is not `typeof "object"`, so the outer condition is false, the inner comparison never runs, and `verifyJWT` continues to the signature check and returns `true` for a token whose `aud` is `"evil"`:

```console
$ node audit/repro/jsrsasign-jwt-audience-string.mjs
token aud=evil, accept aud="good" => true
token aud=good, accept aud="good" => true
token aud=evil, accept aud=["good"] => false
```

Measured with `jsrsasign@11.1.5` on Node v26.15.1. The same token is rejected when the caller passes `aud: ["good"]`; switching the configuration from an array to the documented single string turns audience restriction off without an error.

## The model

A token carries the wrong audience and the caller accepts one specific audience as a string. The invariant: a token reaches acceptance only when its audience matches.

```ts
let tested = false;
let tokenAudience = "";
let acceptedAudience = "";
let accepted = false;

export function verify(): void {
  if (tested) return;
  tokenAudience = "evil";
  acceptedAudience = "good";
  accepted = true;
  tested = true;
}

export function audienceMatchesBeforeAccept(): boolean {
  return !tested || !accepted || tokenAudience === acceptedAudience;
}
```

## What TLA-ts found

```text
Error: Invariant audienceMatchesBeforeAccept is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ tokenAudience = ""
/\ acceptedAudience = ""
/\ accepted = FALSE

State 2: <verify()>
/\ tested = TRUE
/\ tokenAudience = "evil"
/\ acceptedAudience = "good"
/\ accepted = TRUE
```

## The fix

Run the audience check whenever both the token claim and the accepted configuration are present, wrapping a string token audience as a one-element array.

```diff
--- a/lib/jsrsasign.js
+++ b/lib/jsrsasign.js
@@ -1,1 +1,1 @@
-if(g.aud!==undefined&&typeof r.aud==="object"){if(typeof g.aud=="string"){if(!p(g.aud,r.aud)){return false}}else{if(typeof g.aud=="object"){if(!f(g.aud,r.aud)){return false}}}}
+if(g.aud!==undefined&&r.aud!==undefined){var v=typeof r.aud==="string"?[r.aud]:r.aud;if(typeof g.aud=="string"){if(!p(g.aud,v)){return false}}else{if(typeof g.aud=="object"){if(!f(g.aud,v)){return false}}}}
```
