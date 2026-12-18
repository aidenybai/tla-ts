# pdfsnag 1.0.4 executes shell metacharacters in wkhtmltopdf options

`pdfsnag@1.0.4` builds a `/bin/sh -c` command for every request and only partially escapes option values. `StringStripped` uses single-occurrence `.replace()` calls and escapes only `$`, `&`, and `;`; backticks and pipes remain active shell syntax. Page sizes and other options reach the shell, so `page-size=\`id>marker\`` writes a host file and `page-size=x|id #` returns command output in the response.

## The bug

The package listens on the wildcard address with no authentication and no host argument (`pdfsnag.js:7,140`):

```js
var port = process.argv[2] || 3000
...
http.createServer(function(req, res) { ... }).listen(port)
```

Its sanitizer (`pdfsnag.js:11`) replaces only the first `$`, `&`, and `;`:

```js
function StringStripped(value) { return value.replace('$','\\$').replace('&','\\&').replace(';','\\;') }
```

`getopts(query)` (`pdfsnag.js:82-93`) maps attacker query keys to allowed options and pushes `--<opt>` plus the option's value into `opts`. The `page-size` option is a `StringStripped` option (`pdfsnag.js:44-58`). Then `snagit` builds a shell commandline at `pdfsnag.js:107`:

```js
var wkhtmltopdf = spawn('/bin/sh', ['-c', 'wkhtmltopdf ' + opts.join(' ') + ' ' + (query.html ? '-' : '"' + StringStripped(encodeURI(decodeURI(query.url))) + '"') + ' - | cat'])
```

Option values are not quoted, so backticks, pipes, redirection, and `#` comments execute in the shell before or after `wkhtmltopdf` runs. Both GET query parameters and POST form bodies reach `snagit` (`pdfsnag.js:114-140`), and the child's stdout is piped to the response (`pdfsnag.js:109`).

The repro starts `pdfsnag@1.0.4` with its declared-compatible Node 18.20.8 runtime and sends requests to the non-loopback address `172.31.2.11`:

```console
$ PDFSNAG_DIR=…/node_modules/pdfsnag npx --yes node@18.20.8 audit/repro/pdfsnag-option-command-injection.mjs
listener=172.31.2.11:33150 backtickStatus=200
backtickContentType=application/pdf
marker=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
pipeStatus=200 pipeBody=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
controlStatus=200 controlLength=0
```

The backtick request used `page-size=\`id>marker\`` and wrote the host user to the marker file; the pipe request used `page-size=x|id #` and returned the same output in the response body; the control used `page-size=A4` and returned an empty body. The proof environment did not have `wkhtmltopdf` installed; shell metacharacters are evaluated before command lookup, so injection still works. Node 24/26 lacks `util.log`, which is why the real-package proof used Node 18.20.8 as allowed by the package's `engines.node >=4`; that compatibility issue is not a mitigation.

`pdfsnag@1.0.4` is the latest npm release as of 2026-12-18 (published 2018-09-04). OSV returned `{}`, `npm audit` reported zero advisories, and the npm repository URL returns "Repository not found", so there is no released or upstream fix. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for the default wildcard listener; `S:C` gives **10.0** when the HTTP service and host shell are scored as separate authorities. Commands run as the service user; root escalation was not tested.

## The model

Shell options must be passed without shell interpretation. The invariant: running an injected command requires the option to have been shell-escaped.

```ts
let requested = false;
let shellEscaped = false;
let commandRan = false;

export function requestPageSize(): void {
  if (requested) return;
  requested = true;
  commandRan = true;
}

export function optionCommandRequiresEscaping(): boolean {
  return !commandRan || shellEscaped;
}
```

## What TLA-ts found

```text
Error: Invariant optionCommandRequiresEscaping is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ shellEscaped = FALSE
/\ commandRan = FALSE

State 2: <requestPageSize()>
/\ requested = TRUE
/\ shellEscaped = FALSE
/\ commandRan = TRUE
```

## The fix

Spawn `wkhtmltopdf` with an argument array rather than concatenating option values into a `/bin/sh -c` string:

```diff
--- a/pdfsnag.js
+++ b/pdfsnag.js
@@ -107,1 +107,2 @@
-  var wkhtmltopdf = spawn('/bin/sh', ['-c', 'wkhtmltopdf ' + opts.join(' ') + ' ' + (query.html ? '-' : '"' + StringStripped(encodeURI(decodeURI(query.url))) + '"') + ' - | cat'])
+  var args = opts.concat([query.html ? '-' : decodeURI(query.url), '-'])
+  var wkhtmltopdf = spawn('wkhtmltopdf', args)
```
