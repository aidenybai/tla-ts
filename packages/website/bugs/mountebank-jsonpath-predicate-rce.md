# Mountebank 2.10.0 runs unauthenticated commands through a jsonpath predicate

`@mbtest/mountebank@2.10.0` defaults to a wildcard admin listener on port 2525, no API key, and an allow-all IP whitelist. Its package pins `jsonpath-plus@10.4.0`, which is affected by the newly published `CVE-2026-135499` / `GHSA-8hfp-hf9h-g4f4` nested-filter escape fixed in `jsonpath-plus@11.0.1`. An unauthenticated caller can create an imposter with a `jsonpath` predicate; evaluating that predicate on the next request reaches `child_process` in Mountebank's Node process.

## The bug

Mountebank's CLI leaves `host` unset, defaults `port` to `2525`, `ipWhitelist` to `*`, and `apikey` to `null` (`src/cli/cli.js:23-37,117-121,164-167`). `app.listen(options.port, options.host, ...)` therefore binds all interfaces (`src/mountebank.js:189`), `validateApiKey` immediately calls `next()` when no key is configured (`src/util/middleware.js:222-227`), and the wildcard whitelist accepts every address (`src/util/ip.js:28-35`). `POST /imposters` is registered with no auth middleware (`src/mountebank.js:91`).

The package depends on the vulnerable release exactly (`package.json:54`):

```json
    "jsonpath-plus": "10.4.0",
```

The same pin appears in the latest beta `@mbtest/mountebank@2.10.1-beta.10871`. The stable `@mbtest/mountebank@2.10.0` is the latest npm release as of 2026-12-18; fixed `jsonpath-plus` is `11.3.0`.

Mountebank validates and stores the predicate (`src/controllers/impostersController.js:49-69`), then evaluates it on each request (`src/models/imposter.js:59-62,117`; `src/models/predicates.js:426-432`). The `jsonpath` predicate calls `JSONPath(selector, json)` without an `eval` option (`src/models/jsonpath.js:20-25`), so `jsonpath-plus@10.4.0` uses `eval = "safe"` (`node_modules/jsonpath-plus/dist/index-node-cjs.cjs:1543`). The nested-filter fast path reads `val[m][nested[1]]` without the safe property guard (`node_modules/jsonpath-plus/src/jsonpath.js:438-446`). An `@.constructor[...]` selector reaches the host `Object` constructor and `globalThis.process.getBuiltinModule('child_process').execSync(...)`. Setting `caseSensitive: true` populates `keyCaseSensitive`, keeping Mountebank from lowercasing the selector (`src/models/predicates.js:106-108,200-202`).

The repro runs the fresh install with only `--port` changed, keeps the wildcard bind, and sends both requests to the non-loopback address `172.31.2.11`. `POST /imposters` returns `201`, and the trigger request evaluates the predicate:

```console
$ MOUNTEBANK_DIR=…/node_modules/@mbtest/mountebank node audit/repro/mountebank-jsonpath-rce.mjs
listener=172.31.2.11:33210
createStatus=201
triggerStatus=200 imposterListener=172.31.2.11:33211
marker=MOUNTEBANK_RCE | uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker) | personal-sf | Linux personal-sf 7.0.0-1021-aws #22~24.04.1-Ubuntu SMP PREEMPT Wed Dec  2 14:32:18 UTC 2026 x86_64 x86_64 x86_64 GNU/Linux
```

No API key or other credentials were sent. The malicious selector runs on the trigger request, writes the `id`, `hostname`, and `uname -a` output to the marker, and then throws after the command has executed; Mountebank catches the predicate error as a non-match, so the response is still HTTP 200.

`CVE-2026-135499` / `GHSA-8hfp-hf9h-g4f4` was published on 2026-12-09/10 for `jsonpath-plus` versions before `11.0.1`. OSV exact-version queries on 2026-12-18 returned `{}` for `@mbtest/mountebank@2.10.0` and `mountebank@2.9.1`, and no Mountebank-specific advisory or fix release was found. This is therefore a new application-level exploit chain in the latest Mountebank release: the underlying `jsonpath-plus` flaw is already public, but Mountebank still ships and exposes it by default. The legacy `mountebank@2.9.1` package pins `jsonpath-plus@7.2.0` and is also vulnerable.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`), matching the CNA score for `CVE-2026-135499`. A `S:C` vector of **10.0** applies only if the Mountebank process is scored as a separate authority from the host shell it invokes; commands ran as `uid=1000(ubuntu)` and no container escape was tested.

## The model

Authentication must require a key or a restricted whitelist before a predicate can execute a command. The invariant: command execution requires a configured and passed authentication check.

```ts
let requestSent = false;
let requestAuthenticated = false;
let imposterCreated = false;
let predicateEvaluated = false;
let commandRan = false;

export function createImposter(): void {
  if (requestSent) return;
  requestSent = true;
  imposterCreated = true;
}

export function evaluatePredicate(): void {
  if (!imposterCreated || predicateEvaluated) return;
  predicateEvaluated = true;
  commandRan = true;
}

export function commandRequiresAuth(): boolean {
  return !commandRan || requestAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant commandRequiresAuth is violated.

State 1: <Initial predicate>
/\ requestSent = FALSE
/\ requestAuthenticated = FALSE
/\ imposterCreated = FALSE
/\ predicateEvaluated = FALSE
/\ commandRan = FALSE

State 2: <createImposter()>
/\ requestSent = TRUE
/\ requestAuthenticated = FALSE
/\ imposterCreated = TRUE
/\ predicateEvaluated = FALSE
/\ commandRan = FALSE

State 3: <evaluatePredicate()>
/\ requestSent = TRUE
/\ requestAuthenticated = FALSE
/\ imposterCreated = TRUE
/\ predicateEvaluated = TRUE
/\ commandRan = TRUE
```

## The fix

Upgrade the pinned `jsonpath-plus` dependency to a release that contains the nested-filter safe property read:

```diff
--- a/package.json
+++ b/package.json
@@ -51,5 +51,5 @@
     "fs-extra": "11.2.0",
     "http-proxy-agent": "9.1.0",
     "https-proxy-agent": "7.0.6",
-    "jsonpath-plus": "10.4.0",
+    "jsonpath-plus": "11.3.0",
     "mailparser": "3.14.2",
```

Mountebank should also avoid exposing its unauthenticated admin API on all interfaces by default, for example by binding loopback and requiring an API key when a remote bind is configured.
