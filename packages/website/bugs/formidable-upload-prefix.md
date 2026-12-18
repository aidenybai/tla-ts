# A file name in Formidable escapes `uploadDir` into a sibling directory sharing its prefix

Formidable's directory traversal check compares the joined path with `startsWith(uploadDir)` and never checks a path separator after the prefix. A file name such as `../uploads-evil/pwn.txt` passes whenever `uploadDir` ends in `uploads`.

## The bug

When a form configures a `filename` callback that returns the client's `originalFilename` and enables `createDirsFromUploads`, Formidable builds the destination path through `_joinDirectoryName` (`src/Formidable.js:598`):

```js
_joinDirectoryName(name) {
  const newPath = path.join(this.uploadDir, name);

  // prevent directory traversal attacks
  if (!newPath.startsWith(this.uploadDir)) {
    return path.join(this.uploadDir, this.options.defaultInvalidName);
  }

  return newPath;
}
```

`path.join("/srv/uploads", "../uploads-evil/pwn.txt")` is `/srv/uploads-evil/pwn.txt`, which does start with `/srv/uploads`. The guard treats the sibling directory as inside the upload directory and writes the file there:

```console
$ node audit/repro/formidable-upload-prefix.mjs
server response: {"filepath":"/uploads-evil/pwn.txt"}
escaped exists: true content: escaped
```

Measured with `formidable@3.5.4` on Node v26.15.1. The documented `filename` callback is the normal way to keep an upload's original name, so an application that also enables `createDirsFromUploads` lets a multipart request write files next to its upload directory in any sibling whose name begins with the same prefix.

## The model

The joined path is checked with a string prefix instead of a directory boundary. The invariant: the written path stays under `uploadDir`.

```ts
let tested = false;
let uploadDir = "";
let writtenPath = "";

export function save(): void {
  if (tested) return;
  uploadDir = "/srv/uploads";
  writtenPath = "/srv/uploads-evil/pwn.txt";
  tested = true;
}

export function writtenInsideUploadDir(): boolean {
  return !tested || writtenPath === uploadDir || writtenPath.startsWith(`${uploadDir}/`);
}
```

## What TLA-ts found

```text
Error: Invariant writtenInsideUploadDir is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ uploadDir = ""
/\ writtenPath = ""

State 2: <save()>
/\ tested = TRUE
/\ uploadDir = "/srv/uploads"
/\ writtenPath = "/srv/uploads-evil/pwn.txt"
```

## The fix

Normalize the upload directory and require a separator (or exact equality) after it before accepting the joined path.

```diff
--- a/src/Formidable.js
+++ b/src/Formidable.js
@@ -598,7 +598,9 @@
   _joinDirectoryName(name) {
-    const newPath = path.join(this.uploadDir, name);
+    const root = path.normalize(this.uploadDir);
+    const newPath = path.join(root, name);
+    const boundary = root.endsWith(path.sep) ? root : root + path.sep;

     // prevent directory traversal attacks
-    if (!newPath.startsWith(this.uploadDir)) {
+    if (newPath !== root && !newPath.startsWith(boundary)) {
       return path.join(this.uploadDir, this.options.defaultInvalidName);
     }
```
