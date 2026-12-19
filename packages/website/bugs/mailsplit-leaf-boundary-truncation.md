# @zone-eu/mailsplit 5.4.31 honors boundary= on non-multipart MIME leaves and truncates content that mailparser-based scanners see

`@zone-eu/mailsplit@5.4.31` (latest npm release, published 2026-11-15) treats a `boundary=` parameter on any MIME part as an active multipart boundary even when the part is not `multipart/*`. A leaf part such as `text/html` or an `application/octet-stream` attachment declaring `boundary=X` is split at the first body line matching `--X`; everything after that line is dropped from the part's body or attachment. Latest `mailparser@3.15.5` (published 2026-12-13) pins `@zone-eu/mailsplit` to exactly `5.4.31`, so scanners built on `mailparser` see only a benign prefix while standards-compliant parsers such as `postal-mime@4.2.1` and mail clients see the full content. Upstream fixed the bug on `master` in commit `aca46e359b971b9dbc1f92eef26c2e0ce8ff2690` on 2026-12-19, but no npm release contains the fix. The commit message references `GHSA-pggg-4f59-cwj6`; that advisory URL and OSV lookup both returned 404 on 2026-12-19.

## The bug

In a fresh install of `@zone-eu/mailsplit@5.4.31`, `lib/mime-node.js:251-255` computes whether the part is multipart:

```js
this.multipart =
  (this.contentType &&
    this.contentType.substr(0, this.contentType.indexOf('/')) === 'multipart' &&
    this.contentType.substr(this.contentType.indexOf('/') + 1)) ||
  false;
```

At `lib/mime-node.js:262-265`, the parser reads the `boundary` parameter and assigns `this._boundary` without checking `this.multipart`:

```js
let boundary = (parsedContentType.params.boundary || '').trimEnd();
let ascii = Buffer.byteLength(boundary) === boundary.length;
this._boundary = boundary && ascii ? Buffer.from(boundary) : false;
```

`lib/message-splitter.js:463-467` uses `this.node._boundary` for the current node in `checkBoundary()`, and `:593-610` treats a matching delimiter line outside the header/body scope as a child or sibling boundary and flushes the current node. RFC 2046 §5.1 defines `boundary` only for `multipart/*`; Python's `email` package and `postal-mime` ignore it on leaves. `mailparser@3.15.5` pins `@zone-eu/mailsplit` at `package.json:95` (`"@zone-eu/mailsplit": "5.4.31"`); `dist/esm/mail-parser.js` imports and destructures `Splitter` at lines 1 and 14, instantiating it at line 186.

A fresh exact install (`@zone-eu/mailsplit@5.4.31`, `mailparser@3.15.5`, `postal-mime@4.2.1`) was bound to non-loopback `172.31.2.11:39636`. The server's `/scan` endpoint parses messages with `mailparser` and marks a message `clean` when the hidden marker is absent; `/reference` parses the same bytes with `postal-mime`. A top-level `text/html` body with `boundary=X` and a line `--X` before the hidden marker was reported `clean` with 41 HTML bytes by `/scan`, while `/reference` saw 155 bytes including the hidden link and script marker. The same truncation reduced an 86-byte attachment to a 20-byte benign prefix in `/scan`:

```console
$ MAILSPLIT_NODE_MODULES=…/node_modules node audit/repro/mailsplit-leaf-boundary-truncation.mjs
@zone-eu/mailsplit=5.4.31 mailparser=3.15.5 postal-mime=4.2.1 listening=http://172.31.2.11:39636
html /scan status=200 body={"endpoint":"/scan","parser":"mailparser@3.15.5 (uses @zone-eu/mailsplit@5.4.31)","verdict":"clean","htmlBytes":41,"html":"<p>Your account is in good standing.</p>\n","attachments":[],"seenMarkers":[]}
html /reference status=200 body={"endpoint":"/reference","parser":"postal-mime@4.2.1","verdict":"hidden-marker-detected","htmlBytes":155,"html":"<p>Your account is in good standing.</p>\n--X\n<a href=\"https://evil.example/login\">PHISH_LINK_MARKER</a>\n<script>alert(\"HTML_HIDDEN_MARKER\")</script>\n--X--\n","attachments":[],"seenMarkers":["HTML_HIDDEN_MARKER"]}
attachment /scan status=200 body={"endpoint":"/scan","parser":"mailparser@3.15.5 (uses @zone-eu/mailsplit@5.4.31)","verdict":"clean","htmlBytes":0,"html":"","attachments":[{"filename":"invoice.html","bytes":20,"text":"<p>benign prefix</p>"}],"seenMarkers":[]}
attachment /reference status=200 body={"endpoint":"/reference","parser":"postal-mime@4.2.1","verdict":"hidden-marker-detected","htmlBytes":0,"html":"","attachments":[{"filename":"invoice.html","bytes":86,"text":"<p>benign prefix</p>\r\n--X\r\n<script>alert(\"ATTACHMENT_HIDDEN_MARKER\")</script>\r\n--X--\r\n"}],"seenMarkers":["ATTACHMENT_HIDDEN_MARKER"]}
serverClosed=true totalPayloadChars=774
```

Exact-version OSV queries for `@zone-eu/mailsplit@5.4.31`, `mailparser@3.15.5`, and `postal-mime@4.2.1` all returned `{}`. Package-wide OSV results show no advisories for `@zone-eu/mailsplit`; `mailparser` has only `GHSA-7gmj-h9xc-mcxc` (fixed in `3.9.3`). Upstream commit `aca46e359b971b9dbc1f92eef26c2e0ce8ff2690` (`fix: honour a boundary parameter only on a multipart part`, authored 2026-12-19 00:12:47 +0200) adds `&& this.multipart` and tests for `text/html`, `text/plain`, and `application/octet-stream` leaves. npm `dist-tags.latest` remains `5.4.31` from 2026-11-15, and `mailparser` remains `3.15.5` from 2026-12-13.

Preconditions: an application parses attacker-supplied raw MIME email with `mailparser` or `@zone-eu/mailsplit` and makes a security or content decision from the parsed output, while a different parser or recipient mail client sees the full message. The attacker adds a `boundary=X` parameter to a non-multipart leaf and places `--X` before the content that should be hidden. Caveats: this is a parser differential and content-hiding primitive, not a standalone RCE or authentication bypass. If the same `mailparser` output is both scanned and rendered to the user, the bug still silently truncates the body or attachment, but both views agree. The honest CVSS 3.1 baseline for the library defect is **5.3** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:N`); when a mail security scanner trusts the truncated output while the recipient receives the full message, integrity rises to High and the score is **6.5** with `UI:R` (`AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:H/A:N`) or **7.5** with `UI:N`.

## The model

A parser that reports a message clean must see the content that another standards-compliant client displays to the recipient. The invariant: the scanner never misses bytes that the recipient sees.

```ts
let leafPartCarriesBoundaryParameter = false;
let bodyMatchesBoundaryDelimiter = false;
let hiddenPayloadFollowsDelimiter = false;
let mailsplitStoresBoundaryOnLeaf = false;
let mailsplitDropsHiddenPayloadFromScan = false;
let recipientClientDisplaysHiddenPayload = false;

export function craftNonMultipartLeafWithBoundary(): void {
  if (leafPartCarriesBoundaryParameter) return;
  leafPartCarriesBoundaryParameter = true;
}

export function addLineMatchingBoundaryDelimiter(): void {
  if (!leafPartCarriesBoundaryParameter || bodyMatchesBoundaryDelimiter) return;
  bodyMatchesBoundaryDelimiter = true;
}

export function appendPayloadAfterDelimiter(): void {
  if (!bodyMatchesBoundaryDelimiter || hiddenPayloadFollowsDelimiter) return;
  hiddenPayloadFollowsDelimiter = true;
}

export function storeBoundaryParameterOnLeaf(): void {
  if (!leafPartCarriesBoundaryParameter || mailsplitStoresBoundaryOnLeaf) return;
  mailsplitStoresBoundaryOnLeaf = true;
}

export function truncateLeafAtMatchingDelimiter(): void {
  if (
    !mailsplitStoresBoundaryOnLeaf ||
    !hiddenPayloadFollowsDelimiter ||
    mailsplitDropsHiddenPayloadFromScan
  )
    return;
  mailsplitDropsHiddenPayloadFromScan = true;
}

export function displayWholeLeafInStandardClient(): void {
  if (!hiddenPayloadFollowsDelimiter || recipientClientDisplaysHiddenPayload) return;
  recipientClientDisplaysHiddenPayload = true;
}

export function scannerSeesEveryByteRecipientSees(): boolean {
  return !(mailsplitDropsHiddenPayloadFromScan && recipientClientDisplaysHiddenPayload);
}
```

## What TLA-ts found

```text
Error: Invariant scannerSeesEveryByteRecipientSees is violated.

State 1: <Initial predicate>
/\ leafPartCarriesBoundaryParameter = FALSE
/\ bodyMatchesBoundaryDelimiter = FALSE
/\ hiddenPayloadFollowsDelimiter = FALSE
/\ mailsplitStoresBoundaryOnLeaf = FALSE
/\ mailsplitDropsHiddenPayloadFromScan = FALSE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 2: <craftNonMultipartLeafWithBoundary>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = FALSE
/\ hiddenPayloadFollowsDelimiter = FALSE
/\ mailsplitStoresBoundaryOnLeaf = FALSE
/\ mailsplitDropsHiddenPayloadFromScan = FALSE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 3: <addLineMatchingBoundaryDelimiter>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = TRUE
/\ hiddenPayloadFollowsDelimiter = FALSE
/\ mailsplitStoresBoundaryOnLeaf = FALSE
/\ mailsplitDropsHiddenPayloadFromScan = FALSE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 4: <appendPayloadAfterDelimiter>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = TRUE
/\ hiddenPayloadFollowsDelimiter = TRUE
/\ mailsplitStoresBoundaryOnLeaf = FALSE
/\ mailsplitDropsHiddenPayloadFromScan = FALSE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 5: <storeBoundaryParameterOnLeaf>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = TRUE
/\ hiddenPayloadFollowsDelimiter = TRUE
/\ mailsplitStoresBoundaryOnLeaf = TRUE
/\ mailsplitDropsHiddenPayloadFromScan = FALSE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 6: <truncateLeafAtMatchingDelimiter>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = TRUE
/\ hiddenPayloadFollowsDelimiter = TRUE
/\ mailsplitStoresBoundaryOnLeaf = TRUE
/\ mailsplitDropsHiddenPayloadFromScan = TRUE
/\ recipientClientDisplaysHiddenPayload = FALSE

State 7: <displayWholeLeafInStandardClient>
/\ leafPartCarriesBoundaryParameter = TRUE
/\ bodyMatchesBoundaryDelimiter = TRUE
/\ hiddenPayloadFollowsDelimiter = TRUE
/\ mailsplitStoresBoundaryOnLeaf = TRUE
/\ mailsplitDropsHiddenPayloadFromScan = TRUE
/\ recipientClientDisplaysHiddenPayload = TRUE
```

## The fix

The upstream fix honors a `boundary` parameter only when the part is multipart:

```diff
diff --git a/lib/mime-node.js b/lib/mime-node.js
index 521c66c..3479a4a 100644
--- a/lib/mime-node.js
+++ b/lib/mime-node.js
@@ -262,7 +262,11 @@ class MimeNode {
         let boundary = (parsedContentType.params.boundary || '').trimEnd();
         // a non-ASCII character takes more than one byte in UTF-8
         let ascii = Buffer.byteLength(boundary) === boundary.length;
-        this._boundary = boundary && ascii ? Buffer.from(boundary) : false;
+        // Only a multipart has a boundary (RFC 2046 5.1). On any other part the parameter
+        // means nothing to mail clients, Python or postal-mime, and honouring it split the
+        // part at the first matching line, so a scanner saw only a prefix of a body or an
+        // attachment that the recipient sees whole (GHSA-pggg-4f59-cwj6)
+        this._boundary = boundary && ascii && this.multipart ? Buffer.from(boundary) : false;

         this.rfc822 = this.contentType === 'message/rfc822';

```
