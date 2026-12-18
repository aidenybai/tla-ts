# React decodes a reordered multipart reply into a different value

`decodeReplyFromBusboy` resolves the root chunk the moment its field arrives, so a `FormData` argument is built from the backing parts seen so far. The same body with its parts in another order gives the action a different argument, and nothing reports it.

## The bug

A Server Action can take a `FormData` argument, which React encodes as a root chunk `["$K1"]` backed by `_1_<name>` parts. `next start` decodes the reply with `decodeReplyFromBusboy` while the body is still arriving (`server/app-render/action-handler.js:730`, inside a `Promise.all` with the `pipeline` that feeds busboy). `resolveField` (`compiled/react-server-dom-webpack/.../react-server-dom-webpack-server.node.development.js:6027`) sees a bare integer key, calls `resolveModelChunk` on it, and initialization runs at once because a consumer is already waiting. The `$K` handler then scans the referenced entries collected so far and stops at the first key that is not `_<n>_`.

Send the root chunk first and the FormData is empty. Send the same parts reversed and it is not:

```console
$ curl -F 0=["$K1"] -F _1_a=b      # root chunk part first
1:{"polluted":"clean","_kind":"FormData","entries":[]}

$ curl -F _1_a=b -F 0=["$K1"]      # same parts, reversed
1:{"polluted":"clean","_kind":"FormData","entries":[["a","b"]]}
```

The same bytes, decoded by the two entry points React ships:

```console
decodeReply(FormData)           [[["a","b"]]]
decodeReplyFromBusboy, client order [[]]
decodeReplyFromBusboy, same parts, reversed [[["a","b"]]]
```

`decodeReply` buffers the whole `FormData` first and is unaffected. The streaming entry point is the one `next start` uses, and it depends on part order, which RFC 7578 does not impose. React's own client appends the `$K` backing parts before part `0`, so a browser is unaffected. A client that sends the root chunk first loses the fields behind it, with no log line and a normal `200`, so an action that reads `formData.get("role")` falls through to its default.

## The model

The decoder answers from the parts it has seen when the chunk resolves. The invariant: the decoded argument must match the body, whatever order the parts arrive in.

```ts
let tested = false;
let decodedFields = 0;

export function receive(rootChunkFirst: boolean): void {
  if (tested) return;
  // the decoder resolves the root chunk when its field arrives, so the backing
  // parts that follow it are not in the FormData it builds
  decodedFields = rootChunkFirst ? 0 : 1;
  tested = true;
}

export function decodedFieldsMatchTheBody(): boolean {
  return !tested || decodedFields === 1;
}
```

## What TLA-ts found

```text
Error: Invariant decodedFieldsMatchTheBody is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ decodedFields = 0

State 2: <receive(TRUE)>
/\ tested = TRUE
/\ decodedFields = 0
```

## The fix

Hold the fields until the body ends, so every entry a chunk can reference is in the FormData, and resolve them in the same place the file parts are already resolved:

```diff
--- a/packages/react-server-dom-webpack/src/server/ReactFlightReplyServer.js
+++ b/packages/react-server-dom-webpack/src/server/ReactFlightReplyServer.js
@@ -7079,11 +7079,6 @@
       busboyStream.on("field", function (name, value) {
-        if (null !== tail)
-          null === tail.queuedFields && (tail.queuedFields = []),
-            tail.queuedFields.push(name, value);
-        else
-          try {
-            resolveField(response, name, value);
-          } catch (error) {
-            busboyStream.destroy(error);
-          }
+        // a chunk resolves against the entries seen so far, so a backing part
+        // that arrives later is dropped; hold every field until the body ends
+        response._pendingFields || (response._pendingFields = []);
+        response._pendingFields.push(name, value);
       });
@@ -7057,4 +7057,7 @@
       }
       tail = null;
+      var pendingFields = response._pendingFields;
+      if (null != pendingFields)
+        for (var i = 0; i < pendingFields.length; i += 2)
+          resolveField(response, pendingFields[i], pendingFields[i + 1]);
-        bodyFinished && !closed && ((closed = !0), close(response));
     }
```
