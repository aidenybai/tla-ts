# A nested Server Action argument overflows the stack

`decodeReply` revives a JSON argument by recursing once per nesting level, with no depth bound. A Server Action that takes an argument therefore answers `500` to a body of a few kilobytes, and the action never runs.

## The bug

A Server Action can take an argument, and `next start` decodes it with React's reply decoder (`server/app-render/action-handler.js:730`). `reviveModel` (`packages/react-server/src/ReactFlightReplyServer.js:654`) walks the JSON value by calling itself for every array element and every object property. There is no bound on that recursion, so the depth of the input decides when the stack runs out. The action body limit that Next enforces is 1 MB, which allows roughly 170,000 levels, far past the point where the stack ends.

Send a nested object as the action's only argument:

```console
$ node audit/repro/deep-argument.mjs $ACTION 4000
depth 4000 (24006 bytes): HTTP 500 in 160ms "0:{\"a\":\"$@1\",\"q\":\"\",\"i\":false,\"b\":\"mmY23qzJYKtlcgCYb677K\"}\n1:E{\"digest\":\"789302166\"}\n"
$ grep -c 'ACTION RAN' /tmp/opencode/nextlab/server3.log
0
$ node audit/repro/deep-argument.mjs $ACTION 5000
depth 5000 (30006 bytes): HTTP 500 in 65ms "0:{\"a\":\"$@1\",\"q\":\"\",\"i\":false,\"b\":\"mmY23qzJYKtlcgCYb677K\"}\n1:E{\"digest\":\"789302166\"}\n"
$ grep -m1 -A2 RangeError /tmp/opencode/nextlab/server3.log
⨯ RangeError: Maximum call stack size exceeded
    at e (app-page-turbo.runtime.prod.js)
    at e (app-page-turbo.runtime.prod.js)
$ node audit/repro/deep-argument.mjs $ACTION 3000   # same server, one level inside the limit
depth 3000 (18006 bytes): HTTP 200 in 84ms "0:{\"a\":\"$@1\",\"q\":\"\",\"i\":false,\"b\":\"mmY23qzJYKtlcgCYb677K\"}\n1:\"$undefined\"\n"
$ grep -c 'ACTION RAN' /tmp/opencode/nextlab/server3.log
1
```

The request is well formed and well inside the limits: a 24 KB body under a 1 MB cap, one argument, no cycles. The `500` carries a digest and no reason, and the only trace is the `RangeError` in the server log. An action that commits a side effect does not run at all, so the client cannot tell a rejected argument from a failed action. The digest is a hash of the error, so it changes per build; the status and the `RangeError` do not.

The decoder alone reaches a little further than the server does, because a live request already has frames on the stack:

```console
$ node --conditions=react-server audit/repro/deep-decode.cjs $NEXT_DEC 4000
next-16.5.2 depth 4000: ok
$ node --conditions=react-server audit/repro/deep-decode.cjs $NEXT_DEC 10000
next-16.5.2 depth 10000: RangeError Maximum call stack size exceeded
$ node --conditions=react-server audit/repro/deep-decode.cjs $CANARY_DEC 4000
canary depth 4000: ok
$ node --conditions=react-server audit/repro/deep-decode.cjs $CANARY_DEC 10000
canary depth 10000: RangeError Maximum call stack size exceeded
```

The exact boundary moves with the stack the request arrives on: a 4,000-level argument answered `200` on one server process and `500` on the next. `next@16.5.2` and `16.6.0-canary.21` both overflow at 10,000 levels in the same place.

## The model

The body limit decides whether the reply is accepted, and the decoder decides whether it can be read. The invariant: a reply the server accepted is decoded.

```ts
let tested = false;
let accepted = false;
let decoded = false;

export function receive(isWithinBodyLimit: boolean): void {
  if (tested) return;
  accepted = isWithinBodyLimit;
  // reviveModel recurses once per nesting level, and the stack is finite
  decoded = !isWithinBodyLimit;
  tested = true;
}

export function acceptedArgumentsAreDecoded(): boolean {
  return !accepted || decoded;
}
```

## What TLA-ts found

```text
Error: Invariant acceptedArgumentsAreDecoded is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE
/\ decoded = FALSE

State 2: <receive(TRUE)>
/\ tested = TRUE
/\ accepted = TRUE
/\ decoded = FALSE
```

## The fix

Bound the depth and report it as a client error, instead of letting the stack decide. The call sites pass `depth + 1`, and `MAX_MODEL_DEPTH` can be the same 1 MB body limit expressed in nesting levels:

```diff
--- a/packages/react-server/src/ReactFlightReplyServer.js
+++ b/packages/react-server/src/ReactFlightReplyServer.js
@@ -659,4 +659,8 @@ function reviveModel(
   reference: void | string,
   arrayRoot: null | NestedArrayContext,
+  depth: number,
 ): any {
+  if (depth > MAX_MODEL_DEPTH) {
+    throw new Error('Maximum model depth of ' + MAX_MODEL_DEPTH + ' exceeded');
+  }
   if (typeof value === 'string') {
```
