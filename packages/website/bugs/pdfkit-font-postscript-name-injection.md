# PDFKit 0.21.0 injects PDF font dictionary entries through an untrusted font's PostScript name

`pdfkit@0.21.0`, published 2026-11-20, writes a font's PostScript name into PDF font dictionaries after replacing only spaces with underscores. A crafted TrueType `name` table entry (name ID 6) containing a newline and a PDF name delimiter is emitted raw as `/FontName` and `/BaseFont`, injecting new keys into the font descriptor dictionary. A fresh install embedded a crafted font whose 14-character PostScript name `X\n/Flags\n99999` produced an extra `/Flags` entry with value `99999` next to PDFKit's legitimate `/Flags 5`.

## The bug

The installed `pdfkit@0.21.0` bundle at `js/pdfkit.js:5223-5231` builds the descriptor name with only `replaceAll(' ', '_')`:

```js
const postscriptName = this.font.postscriptName?.replaceAll(' ', '_');
...
const name = complete ? postscriptName : `${tag}+${postscriptName}`;
...
FontName: name,
```

The same name becomes `/BaseFont` in the Type0 and CIDFontType2 font dictionaries. PDFKit does not escape or reject newlines, NUL, or name delimiters, so the attacker-controlled bytes are copied into the PDF syntax. Upstream source at pre-fix commit `daf3cc8b35dc2ba2b6d261a69da7458de7b3b426` is `lib/font/embedded.js:248`.

A fresh exact install of `pdfkit@0.21.0` was used in a standalone script that patched both PostScript name records of `DejaVuSansMono.ttf` to the same 14-character name, embedded the font, rendered text, and inspected the generated PDF. The resulting font descriptor contains an injected `/Flags` key followed by `99999`:

```console
$ PDFKIT_NODE_MODULES=…/node_modules node audit/repro/pdfkit-font-postscript-name-injection.mjs
generated_pdf_bytes=5970
postscript_name="X\n/Flags\n99999"
font_descriptor_excerpt=
<<
/Type /FontDescriptor
/FontName /CZZZZZ+X
/Flags
99999
/Flags 5
/FontBBox [-558.59375 -374.511719 717.773438 1028.320313]
/ItalicAngle 0
/Ascent 928.222656
/Descent -235.839844
/CapHeight 928.222656
/XHeight 0
/StemV 0
injected_flags_line_index=74
```

OSV returns `{}` for `pdfkit@0.21.0`, and npm `latest` remains `0.21.0`. The upstream fix `foliojs/pdfkit` commit `67807fc509e739c0d8397ee5928a67b31692b0d6` (2026-12-13) imports `escapeName`, replaces NUL, spaces, and non-ASCII characters, and escapes the name before writing it into the font dictionaries.

CVSS 3.1 is **4.3** (`AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:L/A:N`). Preconditions: a service accepts an attacker-supplied font and embeds it in a generated PDF that a victim opens. The proof demonstrates PDF dictionary-entry injection; it does not prove arbitrary PDF JavaScript execution or reader compromise, so only limited integrity impact is scored.

## The model

An untrusted font's PostScript name must be sanitized before it is written into a PDF font dictionary. The invariant: the generated font dictionary contains an injected entry only if sanitization has run.

```ts
let fontUploadAccepted = false;
let craftedPostscriptName = false;
let fontEmbedded = false;
let pdfGenerated = false;
let postscriptNameSanitized = false;
let injectedFlagsEntry = false;

export function acceptUntrustedFontUpload(): void {
  if (fontUploadAccepted) return;
  fontUploadAccepted = true;
}

export function craftPostscriptNameWithNewline(): void {
  if (!fontUploadAccepted || craftedPostscriptName) return;
  craftedPostscriptName = true;
}

export function embedFontInPdf(): void {
  if (!craftedPostscriptName || fontEmbedded) return;
  fontEmbedded = true;
}

export function generatePdfDocument(): void {
  if (!fontEmbedded || pdfGenerated) return;
  pdfGenerated = true;
  injectedFlagsEntry = !postscriptNameSanitized;
}

export function sanitizePostscriptName(): void {
  if (!craftedPostscriptName || postscriptNameSanitized) return;
  postscriptNameSanitized = true;
}

export function fontDictionaryHasNoInjectedEntries(): boolean {
  return !injectedFlagsEntry || postscriptNameSanitized;
}
```

## What TLA-ts found

```text
Error: Invariant fontDictionaryHasNoInjectedEntries is violated.

State 1: <Initial predicate>
/\ fontUploadAccepted = FALSE
/\ craftedPostscriptName = FALSE
/\ fontEmbedded = FALSE
/\ pdfGenerated = FALSE
/\ postscriptNameSanitized = FALSE
/\ injectedFlagsEntry = FALSE

State 2: <acceptUntrustedFontUpload()>
/\ fontUploadAccepted = TRUE
/\ craftedPostscriptName = FALSE
/\ fontEmbedded = FALSE
/\ pdfGenerated = FALSE
/\ postscriptNameSanitized = FALSE
/\ injectedFlagsEntry = FALSE

State 3: <craftPostscriptNameWithNewline()>
/\ fontUploadAccepted = TRUE
/\ craftedPostscriptName = TRUE
/\ fontEmbedded = FALSE
/\ pdfGenerated = FALSE
/\ postscriptNameSanitized = FALSE
/\ injectedFlagsEntry = FALSE

State 4: <embedFontInPdf()>
/\ fontUploadAccepted = TRUE
/\ craftedPostscriptName = TRUE
/\ fontEmbedded = TRUE
/\ pdfGenerated = FALSE
/\ postscriptNameSanitized = FALSE
/\ injectedFlagsEntry = FALSE

State 5: <generatePdfDocument()>
/\ fontUploadAccepted = TRUE
/\ craftedPostscriptName = TRUE
/\ fontEmbedded = TRUE
/\ pdfGenerated = TRUE
/\ postscriptNameSanitized = FALSE
/\ injectedFlagsEntry = TRUE
```

## The fix

Upstream sanitizes and escapes the PostScript name before writing any font dictionary:

```diff
--- a/lib/font/embedded.js
+++ b/lib/font/embedded.js
@@ -1,4 +1,5 @@
 import PDFFont from '../font';
+import { escapeName } from '../object.js';
 import { WIN_ANSI_MAP } from './afm';

 const toHex = function (num) {
@@ -240,12 +241,16 @@ class EmbeddedFont extends PDFFont {
       flags |= 1 << 6;
     }

+    // PDF names cannot contain NUL. Keep PostScript names ASCII so the binary
+    // writer cannot truncate a non-ASCII character to a delimiter after escaping.
+    const rawName = this.font.postscriptName?.replace(/[\0 \P{ASCII}]/gu, '_');
+    const postscriptName = rawName && escapeName(rawName);
+
     // A subset is named with a six-uppercase-letter tag meaning "an arbitrary
     // subset of the font named after the +" (spec 9.6.4); 17 is the char code
     // offset from '0' to 'A', and 73 maps to 'Z'. A complete program is no
     // such subset, and tagging it anyway would give two different programs
     // the same name, which Acrobat rejects.
-    const postscriptName = this.font.postscriptName?.replaceAll(' ', '_');
     const tag = [1, 2, 3, 4, 5, 6]
       .map((i) => String.fromCharCode((this.id.charCodeAt(i) || 73) + 17))
       .join('');
```
