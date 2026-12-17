# A 2 KB AVIF cost the image optimizer 3 GB of memory in Next.js

A 2 KB AVIF passes every size check and makes the Next.js image optimizer use 3 GB of memory. On a 1 GB container, that request ends in an OOM kill.

## The bug

The optimizer's pixel budget assumes four bytes per pixel, but libheif decodes AVIF at 23-34 bytes per pixel. An image that passes every guard can decode to several gigabytes from a few kilobytes of upload.

`experimental.imgOptMaxInputPixels` defaults to sharp's 268,402,689 pixels. Next.js passes it unchanged to `limitInputPixels` (`server/image-optimizer/sharp.ts:85`). That number caps the image area, and it assumes about four bytes per source pixel. The worst case is then roughly 1 GB.

`VipsForeignLoadHeif` decodes a full AVIF raster before the resize. This build spends 23-34 bytes of memory per source pixel on that decode. `w=48` does not help, because HEIF has no shrink-on-load here.

A 12,000 × 12,000 uniform white AVIF is 2,219 bytes. It is 144 megapixels, so it passes the pixel cap, which predicts 576 MB. It also passes the per-axis check of 65,535, which applies only to PNG. The decode then uses this much memory:

```text
$ ls -l public/bomb12k.avif
-rw-r--r--  2219  public/bomb12k.avif
$ GET /_next/image?url=%2Fbomb12k.avif&w=48&q=75
  RSS before: 121 MB      after: 3,063 MB      1.22 s     200 OK, 327 B returned
  4 concurrent (distinct quality/width): still 3,063 MB resident
```

The server holds 2.9 GB of resident memory for 2,219 bytes sent, an amplification of 1.3 × 10^6. The response is a 327 byte thumbnail.

On a 1 GB container the same request ends in an OOM kill. On the default libuv pool each decode occupies a thread for 1.2-2.0 s. `q` keeps 1-100 cache keys and `w` keeps every configured size, so one small file can schedule many decodes.

The failure needs a self-hosted server (`next start`) or an allowed remote host. Vercel's optimizer passes large AVIFs through without decoding, so the failure does not appear there.

## The model

The guard accepts an image when four bytes per pixel fit in the budget. The decoder spends 23 bytes per pixel. `acceptedImagesFitInMemory` says every image the guard accepts must fit in memory.

```ts
let tested = false;
let accepted = false;
let peakMegabytes = 0;

export function decode(megapixels: 1 | 144): void {
  if (tested) return;
  accepted = megapixels * 4 <= 1024;
  peakMegabytes = megapixels * 23;
  tested = true;
}

export function acceptedImagesFitInMemory(): boolean {
  return !tested || !accepted || peakMegabytes <= 1024;
}
```

## What TLA-ts found

```text
Error: Invariant acceptedImagesFitInMemory is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE
/\ peakMegabytes = 0

State 2: <decode(144)>
/\ tested = TRUE
/\ accepted = TRUE
/\ peakMegabytes = 3312
```

## The fix

For AVIF, the fix keeps the area budget and divides it by the decoder's cost per pixel. The cap then applies to the predicted memory instead of the assumed memory.

```diff
--- a/packages/next/src/server/image-optimizer/sharp.ts
+++ b/packages/next/src/server/image-optimizer/sharp.ts
@@ -81,8 +81,15 @@ export async function optimizeImage({
   // the original upstream bytes with their original ETag.
   const sanitized = Buffer.from(buffer)
   await sanitizeExif(sanitized)
+  // `limitInputPixels` assumes ~4 bytes per source pixel. libheif decodes AVIF
+  // at 23-34 bytes per pixel in this build, so the same pixel budget permits
+  // several gigabytes of decode. Cap the area to what the memory can hold.
+  const pixelLimit =
+    contentType === AVIF && maxInputPixels !== undefined
+      ? Math.floor(maxInputPixels / 6)
+      : maxInputPixels
   const transformer = sharp(sanitized, {
-    limitInputPixels: maxInputPixels,
+    limitInputPixels: pixelLimit,
     sequentialRead: sequentialRead ?? undefined,
   })
     .timeout({
```
