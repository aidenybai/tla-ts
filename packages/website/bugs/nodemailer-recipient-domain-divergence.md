# Nodemailer 10.6.7 parses and normalizes recipient domains differently from validators

`nodemailer@10.6.7`, published 2026-12-13, contains two recipient-domain parsing flaws fixed upstream on 2026-12-18 in commits `64d0e78dc64f7b98b4c5cabf3af43dc8067ec5a2` and `16b2e202a5e61ea96b03cc452b927870542614d2`. An RFC-lenient address parser can read `victim@example.com"".attacker.net` as `example.com` while Nodemailer delivers to `victim@example.com.attacker.net`, and a UTS-46-rejected domain such as `good.com＠evil.com` falls through to the bundled punycode codec and becomes the registrable A-label `good.xn--comevil-ky93b.com`. Neither fix is in a release as of 2026-12-19.

## The bug

In the installed `nodemailer@10.6.7` `dist/cjs/addressparser/index.js`, `_collectAddressParts` appends joining tokens to the current domain at lines 920-931 with `data[state][last] += value`. `_handleAddress` initializes `noMailbox` at line 1023 from only `data.ambiguous || data.atAfterAddress`, so an empty quoted string, an empty angle-addr, or a quoted `@` does not mark the address ambiguous and the atom behind it is glued onto the domain. Upstream commit `64d0e78dc64f7b98b4c5cabf3af43dc8067ec5a2` (`fix(addressparser): name no mailbox where an empty quoted string, an empty angle-addr or a quoted '@' splits the domain`, 2026-12-18T22:12:36Z) adds tracking for those cases and emits an empty address. The commit cites `Fixes GHSA-wwx8-gmvg-m95h`.

A fresh `nodemailer@10.6.7` install was used against a local SMTP capture server on non-loopback `172.31.2.11:39632`. The validator models an application that parses the raw `To` value with Python's `email.policy.default` and checks only the parsed domain, ignoring the header defects. It approved `example.com`; Nodemailer delivered the envelope to the attacker's subdomain.

```console
$ NODEMAILER_NODE_MODULES=…/node_modules node audit/repro/nodemailer-addressparser-domain-glue.mjs
nodemailer version: 10.6.7
raw recipient: "victim@example.com\"\".attacker.net"
validator: {"username":"victim","domain":"example.com","defects":["InvalidHeaderDefect: invalid address in address-list","ObsoleteHeaderDefect: period in 'phrase'","ObsoleteHeaderDefect: period in 'phrase'"]}
allowlist_decision: ALLOWED
listener: 172.31.2.11:39632
envelope_to: ["victim@example.com.attacker.net"]
smtp_mail_from: MAIL FROM:<security@example.com>
smtp_rcpt_to: ["RCPT TO:<victim@example.com.attacker.net>"]
RESULT: validator allowed example.com while SMTP delivered to victim@example.com.attacker.net
```

The validator reports `InvalidHeaderDefect` and `ObsoleteHeaderDefect` for the quoted empty string, so a strict validator that rejects defects does not reach the vulnerable send. The proof requires an application that accepts the validated address and passes the original recipient string to Nodemailer.

In the same install, `dist/cjs/shared/index.js:838-856` calls `url.domainToASCII` and falls through to `punycode.toASCII` when that mapper returns an empty string. For `user@good.com＠evil.com`, Node's UTS-46 mapper returns `""` because fullwidth `＠` maps to a character no domain label may hold, but the bundled codec encodes the label wholesale into `xn--comevil-ky93b`, producing `good.xn--comevil-ky93b.com` under an attacker-controlled registrable domain. Upstream commit `16b2e202a5e61ea96b03cc452b927870542614d2` (`fix(shared): do not punycode a non-ASCII domain the UTS-46 mapper rejects`, 2026-12-18T22:12:35Z) returns rejected non-ASCII domains with only lowercasing applied and cites `Fixes GHSA-f2c2-38w6-2hm2`.

```console
$ NODEMAILER_NODE_MODULES=…/node_modules node audit/repro/nodemailer-punycode-domain-fallback.mjs
nodemailer version: 10.6.7
raw recipient: "user@good.com＠evil.com"
node_domainToASCII(raw domain): ""
listener: 172.31.2.11:39633
envelope_to: ["user@good.xn--comevil-ky93b.com"]
smtp_mail_from: MAIL FROM:<security@example.com>
smtp_rcpt_to: ["RCPT TO:<user@good.xn--comevil-ky93b.com>"]
RESULT: UTS-46 rejection turned into registrable A-label good.xn--comevil-ky93b.com
```

An exact-version OSV query for `nodemailer@10.6.7` returned `{}`; the package-wide OSV records are older advisories fixed before 10.6.7. GitHub's latest release is `v10.6.7`, published 2026-12-13T17:26:36Z, and the global advisory API returned HTTP 404 for both cited GHSA IDs as of 2026-12-19. The commits are on master after the 10.6.7 publish and no release contains them.

The honest CVSS 3.1 score for the demonstrated address-allowlist bypass is **5.9** (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N`); it is 5.3 if the attacker needs an account (`PR:L`). Preconditions are a lenient recipient validator that ignores defects or reads a different domain, attacker control of the recipient field, and a message whose contents are confidential. The second vector requires an application path that accepts and forwards a UTS-46-rejected non-ASCII domain; this proof shows the invented A-label delivery but does not show a standard validator accepting it as an allow-listed domain, so it is an additional parser-normalization divergence rather than a separate high-severity claim.

## The model

An allow-listed recipient must be delivered only to the validated domain. The model connects the lenient validator's acceptance, Nodemailer's domain gluing, and delivery.

```ts
let allowlistValidatorAccepted = false;
let deliveryParserGluedDomain = false;
let deliveredOutsideAllowlist = false;

export function validateRecipientWithLenientParser(): void {
  if (allowlistValidatorAccepted) return;
  allowlistValidatorAccepted = true;
}

export function parseRecipientWithNodemailer(): void {
  if (!allowlistValidatorAccepted || deliveryParserGluedDomain) return;
  deliveryParserGluedDomain = true;
}

export function deliverAcceptedRecipient(): void {
  if (!deliveryParserGluedDomain || deliveredOutsideAllowlist) return;
  deliveredOutsideAllowlist = true;
}

export function acceptedRecipientStaysOnAllowedDomain(): boolean {
  return !deliveredOutsideAllowlist;
}
```

## What TLA-ts found

```text
Error: Invariant acceptedRecipientStaysOnAllowedDomain is violated.

State 1: <Initial predicate>
/\ allowlistValidatorAccepted = FALSE
/\ deliveryParserGluedDomain = FALSE
/\ deliveredOutsideAllowlist = FALSE

State 2: <validateRecipientWithLenientParser>
/\ allowlistValidatorAccepted = TRUE
/\ deliveryParserGluedDomain = FALSE
/\ deliveredOutsideAllowlist = FALSE

State 3: <parseRecipientWithNodemailer>
/\ allowlistValidatorAccepted = TRUE
/\ deliveryParserGluedDomain = TRUE
/\ deliveredOutsideAllowlist = FALSE

State 4: <deliverAcceptedRecipient>
/\ allowlistValidatorAccepted = TRUE
/\ deliveryParserGluedDomain = TRUE
/\ deliveredOutsideAllowlist = TRUE
```

## The fix

Upstream rejects ambiguous address entries and stops inventing A-labels from UTS-46-rejected non-ASCII domains:

```diff
diff --git a/src/addressparser/index.ts b/src/addressparser/index.ts
--- a/src/addressparser/index.ts
+++ b/src/addressparser/index.ts
@@ -172,6 +172,8 @@ interface AddressParts {
     ambiguous: boolean;
     /** Unquoted text holding an '@' follows an angle-addr, see _handleAddress */
     atAfterAddress: boolean;
+    /** A quoted run holding an '@' runs on into an atom without one, see _collectAddressParts */
+    quotedAtGlued: boolean;
 }

 /**
@@ -926,7 +928,8 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
         textEndsDot: [],
         quotedLocalAt: [],
         ambiguous: false,
-        atAfterAddress: false
+        atAfterAddress: false,
+        quotedAtGlued: false
     };
     let insideQuotes = false;
     // whether the comment that is open, or that ended last, follows an atom of the last text
@@ -939,6 +942,9 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
     // whether nothing but comments has come since it, see the join below
     let lastTextHasAt = false;
     let lastTextOpen = false;
+    // whether the angle-addr that is open, or that closed last, held any address text; a
+    // comment inside it is no address, see the empty pairs below
+    let angleHeldAddress = true;
     // Where the last text run, or the last comment since it, ended in the field, and whether
     // everything between it and the comments since was folding whitespace. The tokens are
     // trimmed of any whitespace, so this is read off the field itself.
@@ -963,6 +969,7 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
                     state = 'address';
                     insideQuotes = false;
                     lastTextOpen = false;
+                    angleHeldAddress = false;
                     break;
                 case '(':
                     // Only operators carry the no-break flag, so the field tells what is in front.
@@ -1001,7 +1008,19 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
             // the quotes never go back on, and the value is no longer an addr-spec a trailing
             // comment can be peeled off of. It only ever opens a run: a run that already holds
             // material collected outside the quotes is not a quoted string, whatever follows it
-            const opensAfterEmptyQuotedString = prevOperator === '"' && prevNoBreak && i > from + 1 && tokens.operatorAt(i - 2) === '"';
+            const emptyPairOpener = prevNoBreak && i > from + 1 ? tokens.operatorAt(i - 2) : '';
+            const opensAfterEmptyQuotedString = prevOperator === '"' && emptyPairOpener === '"';
+            // The same empty quoted string, or an angle-addr with no address in it (empty or only
+            // a comment), behind a run that already
+            // holds the '@' of a domain leaves nothing between the domain and the atom after it,
+            // so the join below would glue them: 'victim@example.com"".attacker.net' would go to
+            // example.com.attacker.net, while RFC-lenient readers stop the domain at the quote
+            // and strict ones reject the entry. Readers disagree on the domain, so the entry
+            // names no mailbox (GHSA-wwx8-gmvg-m95h)
+            const afterEmptyAngleAddr = prevOperator === '>' && prevNoBreak && !angleHeldAddress;
+            if (state === 'text' && !insideQuotes && lastTextHasAt && (opensAfterEmptyQuotedString || afterEmptyAngleAddr)) {
+                data.ambiguous = true;
+            }

             // A comment is folding whitespace. It may sit inside an addr-spec, on either side
             // of the '@', but it cannot join two atoms into one: gluing across it would read
@@ -1014,6 +1033,11 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
             // Neither join across a comment takes in a second '@' once the run holds one: the
             // address would then split at the last '@', and 'user@company(x).com@attacker.net',
             // which an RFC 5322 parser reads as user@company.com, would go to attacker.net.
+            // the tokenizer keeps a comment inside the brackets in the address run, where it is
+            // stripped later, so brackets holding only one are as empty as '<>'
+            if (state === 'address' && !angleHeldAddress) {
+                angleHeldAddress = _stripAddressComments(value).address !== '';
+            }
             const parts = data[state];
             const valueAt = value.indexOf('@');
             const secondAt: boolean = lastTextHasAt && prevOperator === ')' && valueAt >= 0;
@@ -1063,6 +1087,16 @@ function _collectAddressParts(tokens: TokenList, from: number, to: number): { da
                 joinsLocal ||
                 (!secondAt && prevNoBreak && parts.length > 0 && (prevOperator !== ')' || lastChars[state] === '@' || value.charAt(0) === '@'));

+            // A quoted string is a local part, so an '@' inside it splits nothing off. Glued to
+            // an atom after it with no '@' of its own, '"victim@example.com".attacker.net', the
+            // quotes come off and the address reads as victim@example.com.attacker.net, while
+            // RFC-lenient readers stop at the quote and strict ones find no domain at all.
+            // Readers disagree on the domain, so an entry that takes its mailbox from the text
+            // names none. A quoted name in front of an angle-addr is only a name
+            if (joins && state === 'text' && !insideQuotes && lastTextPureQuoted && valueAt < 0 && data.text[data.text.length - 1].indexOf('@') >= 0) {
+                data.quotedAtGlued = true;
+            }
+
             if (joins) {
                 const last = data[state].length - 1;
                 if (state === 'text' && !insideQuotes) {
@@ -1184,6 +1218,7 @@ function _handleAddress(tokens: TokenList, from: number, to: number): MailboxAdd

     // If no address was found, try to detect one from regular text
     const fromText = !data.address.length && data.text.length > 0 && !textFromComment;
+    noMailbox = noMailbox || (fromText && data.quotedAtGlued);
     // the text run the address came out of, the runs from there on follow it in the field
     let addressRun = -1;
     if (fromText) {
@@ -1288,6 +1323,23 @@ function _handleAddress(tokens: TokenList, from: number, to: number): MailboxAdd
     // point that still has to serve as the address carries its quoting in this flag
     const addressFromQuotedText = !data.address.length && data.textWasQuoted.some(wasQuoted => wasQuoted);

+    // A domain that the dot join below would assemble out of two quoted runs, the second one
+    // unclosed: '"victim@example.com"".attacker.net' read as victim@example.com.attacker.net,
+    // while RFC-lenient readers stop at the first closing quote and strict ones find a quoted
+    // local part with no domain. Readers disagree on the domain, so the entry names no mailbox
+    if (addressFromQuotedText) {
+        let lastAt = -1;
+        data.text.forEach((part: string, k: number) => {
+            if (part.indexOf('@') >= 0) {
+                lastAt = k;
+            }
+        });
+        const next = lastAt >= 0 ? data.text[lastAt + 1] : undefined;
+        if (next !== undefined && (data.text[lastAt].trimEnd().endsWith('.') || next.trimStart().startsWith('.'))) {
+            noMailbox = true;
+        }
+    }
+
     // Join values with spaces
     data.text = data.text.join(' ');
     data.address = data.address.join(' ');
diff --git a/src/shared/index.ts b/src/shared/index.ts
--- a/src/shared/index.ts
+++ b/src/shared/index.ts
@@ -1091,6 +1091,9 @@ function createDefaultLogger(levels: LogLevel[]): ExternalLogger {
 // characters are legal in a domain, so keep them away from the mapper.
 const URL_PARSER_UNSAFE = /[/\\?#%\x00-\x20\x7F]/;

+// Any code point outside ASCII, see normalizeDomain
+const NON_ASCII = /[^\x00-\x7F]/;
+
 // RFC 1035 bounds a label at 63 octets and a domain at 253. An A-label is never shorter than
 // the code points it encodes, so anything past these bounds could not have become a valid
 // domain whichever way it is encoded. The bundled codec is super-linear in the length of a
@@ -1129,9 +1132,10 @@ function exceedsDomainLimits(domain: string): boolean {
  * U+00AD in 'compa\u00ADny.com' encoded to 'xn--company-pka.com' where a validator reads
  * 'company.com', which let an allow-listed domain be checked and a different one mailed.
  *
- * Anything the URL parser does not accept as a hostname, an address literal such as
- * '[127.0.0.1]' included, comes back empty and falls through to the bundled codec, which
- * leaves those as they were supplied apart from lowercasing them.
+ * Anything the URL parser does not accept as a hostname comes back empty. An ASCII value, an
+ * address literal such as '[127.0.0.1]' included, falls through to the bundled codec, which
+ * leaves it as it was supplied apart from lowercasing it. A non-ASCII value is returned as
+ * supplied, because the codec would encode it into an A-label no conformant reader produces.
  *
  * The mapper gets the domain as supplied, since UTS-46 does its own case mapping and
  * toLowerCase() differs from it: it turns U+1E9E into U+00DF where Node 20 and 22 map it
@@ -1144,7 +1148,8 @@ function exceedsDomainLimits(domain: string): boolean {
  */
 export function normalizeDomain(domain: string, toUnicode: boolean): string {
     // domainToASCII and domainToUnicode landed in Node 7, the bundled codec covers Node 6
-    if (typeof urlModule.domainToASCII === 'function' && typeof urlModule.domainToUnicode === 'function' && !URL_PARSER_UNSAFE.test(domain)) {
+    const hasMapper = typeof urlModule.domainToASCII === 'function' && typeof urlModule.domainToUnicode === 'function';
+    if (hasMapper && !URL_PARSER_UNSAFE.test(domain)) {
         // The U-label form is decoded from the A-label form rather than from the input:
         // Deno's domainToASCII returns an empty string for a label it cannot decode, while
         // its domainToUnicode returns the label with U+FFFD in place of the bad part
@@ -1157,6 +1162,16 @@ export function normalizeDomain(domain: string, toUnicode: boolean): string {

     domain = domain.toLowerCase();

+    // A domain holding non-ASCII code points that the mapper turned down is no domain to any
+    // conformant reader. The bundled codec would still encode each of its labels wholesale,
+    // manufacturing an A-label nobody else reads: 'good.com\uFF20evil.com' (a fullwidth '@',
+    // which UTS-46 maps to a character no domain may hold) became the registrable
+    // 'good.xn--comevil-ky93b.com'. Keep it as it is apart from lowercasing, which no resolver delivers to
+    // (GHSA-f2c2-38w6-2hm2). Only ASCII input, which the codec leaves alone, goes on to it
+    if (hasMapper && NON_ASCII.test(domain)) {
+        return domain;
+    }
+
     if (exceedsDomainLimits(domain)) {
         // too long to be a domain whichever way it is encoded, keep it as supplied
         return domain;
```
