# A 2 KB AVIF cost the image optimizer 3 GB of memory in Next.js

The optimizer's pixel budget assumes four bytes per pixel, but libheif decodes AVIF at 23–34 bytes per pixel, so an image that passes every guard can decode to several gigabytes from a few kilobytes of upload.

## The bug

`experimental.imgOptMaxInputPixels` defaults to sharp's 268,402,689 pixels and is passed straight to `limitInputPixels` (`server/image-optimizer/sharp.ts:85`). That number is an _area_ cap that implicitly assumes about four bytes per source pixel — roughly 1 GB worst case.

`VipsForeignLoadHeif` decodes a full AVIF raster before the resize, and this build spends 23–34 bytes of memory per source pixel doing it. `w=48` does not help: there is no shrink-on-load for HEIF here.

A 12,000 × 12,000 uniform white AVIF is 2,219 bytes. It is 144 megapixels, so it passes the pixel cap (576 MB predicted) and the PNG-only 65,535 per-axis check, and then decodes to:

```text
$ ls -l public/bomb12k.avif
-rw-r--r--  2219  public/bomb12k.avif
$ GET /_next/image?url=%2Fbomb12k.avif&w=48&q=75
  RSS before: 121 MB      after: 3,063 MB      1.22 s     200 OK, 327 B returned
  4 concurrent (distinct quality/width): still 3,063 MB resident
```

2.9 GB of resident memory for 2,219 bytes sent — 1.3 × 10^6 amplification — while the response is a 327 byte thumbnail. On a 1 GB container the same request is an OOM kill; on the default libuv pool each decode pins a thread for 1.2–2.0 s, and `q` keeps 1–100 cache keys and `w` keeps every configured size, so one small file can schedule many of them.

The failure needs a self-hosted server (`next start`) or an allowed remote host; Vercel's optimizer passes large AVIFs through without decoding, which is why it does not show up there.

## The model

The guard accepts an image when four bytes per pixel fit in the budget, while the decoder spends 23. The invariant: whatever the guard accepts must fit in memory.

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

Charge AVIF for the pixels it actually allocates: keep the area budget, but divide it by the decoder's cost per pixel so the predicted memory, not the assumed one, is what gets capped.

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
