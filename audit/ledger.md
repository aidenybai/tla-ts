# Vulnerability discovery ledger — 2026-12-16

Goal: a novel, unpatched, internet-scale JS/Node/React/Next.js defect. Every row carries a
command that reproduces it against a real server or the real library. Nothing enters without
verbatim output.

Lab: `next@16.5.2` (latest stable) and `next@16.6.0-canary.21` (latest canary), `react@19.2.0`,
`cookie@0.7.2`, Node v26.13.1 (llhttp 9.4.4). Real `next build && next start`; requests sent as raw bytes over
`node:net` so no client normalizes them first. Rebuild with `audit/lab.sh`.

## Published

**`packages/website/bugs/react-flight-order.md`** — _React decodes a reordered multipart reply
into a different value._ `decodeReplyFromBusboy` resolves the root chunk as its field arrives, so
a `FormData` argument only contains the `_1_*` parts that came before it. `decodeReply(FormData)`
returns `[["a","b"]]` for the same parts that `decodeReplyFromBusboy` decodes to `[]`. `next start`
uses the streaming entry point (`dist/server/app-render/action-handler.js:730`) and answers `200`
with no log, so an action that reads a field gets its default. Evidence:
`audit/repro/flight-order.txt`, `lane-actions/repro-1.sh`. Status: **open upstream**, fail-silent.

**`packages/website/bugs/node-dual-framing.md`** — _Node.js sends `Content-Length` and
`Transfer-Encoding` in the same message._ `_storeHeader` (`lib/internal/http/outgoing.js:683`)
writes both framing headers whenever the app set both, keeps the socket alive, and never
reconciles the body with the declared length. `node:http`'s own parser rejects the pair
(`HPE_INVALID_TRANSFER_ENCODING`), `undici` refuses the response
(`UND_ERR_RES_CONTENT_LENGTH_MISMATCH`), and a `Content-Length` reader stops mid-chunk, so the
leftover bytes become the head of the next message. Reproduced end to end on Node v26.13.1 with
no flags: `audit/repro/node-framing.txt`, and the two-responses-on-one-connection case:
`audit/repro/node-desync.txt`. Every published page reproduces from `audit/lab.sh` alone:
`audit/repro/lab-verify.txt`. Clients split: `curl`, Python `http.client` and Go `net/http` pick
chunked and read `hello`, undici rejects, a `Content-Length` reader reads `5\r\nhe`. Next.js is not
a trigger: it rewrites an explicit `Content-Length` to `Transfer-Encoding: chunked` (lab probe
`/both`). Status: **open upstream**, `MUST NOT` sender rule, real trigger is a `node:http` app that
writes an upstream's header object.

**`packages/website/bugs/react-deep-argument.md`** — _A nested Server Action argument overflows the
stack._ `reviveModel` (`react-server/src/ReactFlightReplyServer.js:654`) recurses once per nesting
level with no bound, so a 24 KB action body at depth 4,000 answers `500` with
`RangeError: Maximum call stack size exceeded` and the action never runs; depth 3,000 on the same
server answers `200` and runs it. The 1 MB action body limit allows ~170,000 levels. `decodeReply`
alone overflows at 10,000 in both 16.5.2 and canary.21, and `main` still has no depth bound.
Evidence: `audit/repro/deep-argument.txt`, `audit/repro/deep-decode.txt`, and a fresh lab built
by `audit/lab.sh` on another port (`audit/repro/lab-verify.txt`). Status: **open upstream**,
availability (fail-closed 500), no side effect committed.

**`packages/website/bugs/nextjs-cookie-prototype.md`** — _A cookie named after an `Object.prototype`
member reads as present in every request._ `matchHas` reads `cookies[key]` out of a plain object
literal, so a presence condition keyed on `constructor` is satisfied by a request carrying no
`Cookie` header, and a value condition on the same name throws a `TypeError` (500) on every
request, even the one that sends the cookie. Reproduced on 16.5.2 and present in canary.21.
Evidence: `audit/repro/cookie-prototype.txt`. Status: **open upstream**, security (fail-open),
small blast radius.

## Re-verified, already published

**A duplicated cookie name skips a cookie-conditioned Proxy matcher.** Still open on 16.5.2 and
canary.21 — `matchHas` is byte-identical between them. The matcher reads the first copy of
`auth` and `cookies()` reads the last, so `Cookie: auth=0; auth=1` renders the page while the
gate never runs. Evidence: `audit/repro/cookie-duplicate.txt` (`cookie.1. proxy.absent.`).
Already published as `nextjs-cookie-matcher`; re-verified today, so it is a live vulnerability,
not history. The page now also carries the impact proof, and it needs no header trust: a page
that reads its own cookie (`cookies().get("role")`) is gated by a `role=admin` matcher, and
`Cookie: role=evil; role=admin` leaves the gate skipped (`gate: skipped`) while the page renders
`role.[admin]`. The reverse order (`role=admin; role=evil`) runs the gate and renders `role.[evil]`.
Both orders are one a browser sends, since RFC 6265 puts the longer path first. Where the app does
trust the Proxy, the same gap escalates further: a Proxy that writes the tenant into
`x-tenant` protects the page only while the gate runs. `Cookie: tenant=acme` plus
`x-tenant: victim` renders `tenant.[acme]` (header rewritten), while `Cookie: tenant=evil;
tenant=acme` plus `x-tenant: victim` renders `tenant.[victim]` — the gate is skipped and the
client's header is believed. `Cookie: tenant=acme; tenant=evil` renders `tenant.[evil]`: the
matcher validates the first copy and `request.cookies.get` injects the last, so the Proxy can be
bypassed without skipping it. The tenant data now lives in a second process (`ops-service.mjs`, started by
`audit/lab.sh`), so the rows carry two ids: `pid` is the service that owns the data, `appPid` is Next. A POST with
`Cookie: tenant=evil; tenant=acme` and `x-tenant: victim` answers
`{"service":"ops-service","pid":1366587,"tenant":"victim","list":["forged-for-victim"],"appPid":1366970}` and the
victim's own read returns that row, so the gate bypass moves integrity as well as confidentiality, across a process
boundary. Same output on 16.5.2 and canary.21. Evidence: `audit/repro/tenant-escalation.txt`
(`audit/repro/tenant-escalation.sh` against `audit/lab.sh`). Vectors: `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N` = 9.1
with the matcher and the data scored as one authority, `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:N` = **10.0** with them
scored as the two components the transcript shows.

## Ruled out — do not re-report

| Candidate                                                                                                                                                                       | Why it is not a bug                                                                                                                                                                                                                                                                                                                       | Evidence                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Path-normalization bypass of the Proxy (`//admin`, `/./admin`, `/%2e/admin`, `/x/../admin`, `/admin/..`, `/admin%2F`, `/admin%00`, case variants, `.json`/`.rsc`/segment forms) | The matcher and the router read the same WHATWG-normalized `nextUrl.pathname`; `.rsc` is stripped before the matcher sees it. 100+ variants, 0 disagreements.                                                                                                                                                                             | `audit/path.sh` → `0 disagreements`                                       |
| `x-middleware-subrequest` recursion skip (CVE-2025-29927 shape)                                                                                                                 | The header is gone in 16.5.2; nothing reads it.                                                                                                                                                                                                                                                                                           | `grep -r middleware-subrequest dist/` → empty                             |
| SVG through `/_next/image` loses its sandbox CSP                                                                                                                                | `setResponseHeaders` sets `Content-Security-Policy` unconditionally, before the body on every path (miss, hit, 304).                                                                                                                                                                                                                      | `dist/server/image-optimizer.js:933`                                      |
| `/_next/image` SSRF to private IPs                                                                                                                                              | `isPrivateIp` rejects every non-`unicast` ipaddr.js range (`0.0.0.0`, CGNAT `100.64/10`, NAT64 `64:ff9b::`, 6to4, IPv4-mapped); the DNS answer is pinned, so rebinding cannot win; re-checked on each redirect hop.                                                                                                                       | `dist/server/is-private-ip.js`, `image-optimizer.js` `fetchExternalImage` |
| Image optimizer redirect skipping `remotePatterns`                                                                                                                              | Real, but already published (`nextjs-image-redirect`); the private-IP check still runs on the new hop, so only public hosts leak.                                                                                                                                                                                                         | that bug page                                                             |
| Client-supplied `x-forwarded-host`                                                                                                                                              | No effect on `request.url` or `nextUrl.host`: with `Host: 127.0.0.1:3200` the proxy still sees `localhost:3200` while `request.headers.get('host')` sees the real header. The header is passed through to the app, nothing more.                                                                                                          | `audit/repro/x-forwarded.txt`                                             |
| Client-supplied `x-forwarded-proto`                                                                                                                                             | Real and measured: it rewrites `request.url` and `nextUrl.protocol` (`http` → `https`), so a redirect built from `request.url` gets the client's scheme. It can only upgrade, which is the safe direction, so no page.                                                                                                                    | `audit/repro/x-forwarded.txt`                                             |
| Flight prototype pollution via `__proto__`/`constructor` keys, `$@` cycles, bad `Next-Action` ids, `decodeAction` fields                                                        | Each tested to a graceful result (no pollution). Deep nesting is a real bug, but a different one: the stack overflows, so it has its own page.                                                                                                                                                                                            | session lane, not committed; `react-deep-argument`                        |
| A quoted cookie value in a Proxy matcher                                                                                                                                        | `matchHas` parses with `cookie`, which strips the quotes, so `role="admin"` satisfies `value: "admin"`, while `cookies()` in the app keeps them (`"admin"`). The two disagree, but the matcher sees more privilege, so the app check fails closed. No page.                                                                               | `audit/repro/lab-verify.txt`                                              |
| A 404 or a 500 cached by a CDN                                                                                                                                                  | Both carry `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`, so an error never sticks to a shared cache.                                                                                                                                                                                                          | `audit/repro/lab-verify.txt`                                              |
| Server Action body limit bypass                                                                                                                                                 | Both Node paths enforce it: the multipart stream goes through `sizeLimitTransform` and the non-multipart `getReader` loop counts bytes (`action-handler.js:673`, `:697`). Over the limit the action answers `500` with an RSC error chunk whose digest maps to 413, and Node resets the connection instead of leaving unread bytes on it. | `audit/repro/oversize.mjs`, `server4.log`                                 |
| Cross-user RSC payload reuse through the `_rsc` cache-busting parameter                                                                                                         | A page that reads `cookies()` answers `Cache-Control: private, no-cache, no-store` and `Vary: rsc, next-router-state-tree, ...`; two users get their own payload on the same `_rsc` URL.                                                                                                                                                  | `GET /who?_rsc` with `u=alice` / `u=bob`                                  |
| The Proxy is skipped for some HTTP methods                                                                                                                                      | GET, HEAD, POST and PUT all run it and get the header it sets. OPTIONS is answered `400` on a page route, so the page never renders and the header is not observable; the request is still matched.                                                                                                                                       | `audit/repro/lab-verify.txt`                                              |
| Client-supplied `x-middleware-override-headers`                                                                                                                                 | Ignored as an instruction. A client that sends `x-middleware-override-headers: x-user` with `x-user: fake` still reads the header the Proxy set (`real-user`), so the client cannot delete or replace a header the Proxy injected.                                                                                                        | `audit/repro/lab-verify.txt`                                              |
| Duplicate `Host` header                                                                                                                                                         | Real `MUST`-reject violation: Node keeps the first and answers 200, where `h11` rejects. Framing stays intact, so it is a routing divergence (cache key, reset-link host), not a desync. Worth one line, not a page.                                                                                                                      | session lane, not committed                                               |
| Node request parsing (`TE: chunked` + `CL`, repeated/differing `CL`, `CL: 5, 5`, bad chunk sizes, bare LF, obs-fold, NUL in a value, space before colon)                        | Every one fails closed with `400` / `HPE_*`; 71-case corpus against llhttp 9.5 and h11 found no case where Node accepts a message another implementation frames differently. No request smuggling on the default ingest path.                                                                                                             | session lane, not committed                                               |

## Severity of each finding

Vectors are CVSS 3.1. Scores assume the default deployment (`next start` on Node, no CDN in front) and a gate whose cookie value the client chooses, which is the lab's shape and the only one that reaches `PR:N`. Where the gated cookie is a signed session the attacker must hold, the same split is `PR:L`: `.../S:C/C:H/I:H/A:N` = **9.6** and `.../S:U/...` = **8.1**. All 20 live gated routes refused every forged cookie (`audit/repro/gate-live-reach.txt`), so the deployed instances sit in the `PR:L` range; `10.0` is the ceiling of the lab's reading, not the claim for the web.

| Page                      | Vector                                | Base    | Why it stops there                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `nextjs-cookie-matcher`   | `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N` | **9.1** | The gate is the only check on the route, so a duplicate cookie lets an unauthenticated client read and write another tenant's data. `S:C` (`.../S:C/C:H/I:H/A:N` = **10.0**) once the data owner is the second process the lab runs: the matcher guesses in `appPid`, the data is lost in `pid`. No availability axis either way: the request still answers `200`. |
| `node-dual-framing`       | `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H` | 8.1     | Now `I:H` and `A:H`, because `audit/repro/node-cross-principal.txt` shows a second user's request failing and carrying the first user's bytes. `AC:H` stands: the peer must read `Content-Length` and the app must write both headers. `S:C` (proxy and app under different authorities) gives 9.0.                                                                |
| `react-deep-argument`     | `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L` | 5.3     | One request answers one `500`; the process keeps serving, so availability is Low and the other axes are untouched.                                                                                                                                                                                                                                                 |
| `react-flight-order`      | `AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N` | 4.8     | React's own `encodeReply` sends the root chunk last, so browser traffic round-trips; only a client or proxy that reorders the parts sees the loss.                                                                                                                                                                                                                 |
| `nextjs-cookie-prototype` | `AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N` | 5.3     | A matcher keyed on an `Object.prototype` name fires on every request; most apps never use such a key.                                                                                                                                                                                                                                                              |

Scores are computed, not recalled: `node audit/repro/cvss.mjs <vector>` implements the CVSS 3.1 base formula and reproduces the anchors (`S:U` all-High 9.8, `S:C` all-High 10.0).

**`S:U` cannot reach 10.0.** The cap at `S:U` is 9.8, so every 10.0 in CVSS 3.1 is `S:C`. The `S:C` multiplier is what closes the last 0.2, and it also means availability stops mattering: `S:C` with `C:H/I:H/A:N`, and even `C:H/I:H/A:L`, computes to 10.0. So the only question between 9.1 and 10.0 for the matcher bypass is whether the Proxy and the data it protects are the same security authority.

For the matcher bypass that question is now answered by the lab rather than by an interpretation. `audit/lab.sh` runs the tenant data in a separate process (`ops-service.mjs`) that owns the rows, refuses any caller without its own key, and believes the `x-tenant` header it is handed; the route handler in Next forwards that header and holds the key. Every row of `audit/repro/tenant-escalation.txt` carries both ids, and they differ on both versions: `pid` (the data) is not `appPid` (the matcher). A duplicate cookie makes the matcher in one process admit a request that the other process then serves as whatever the client claimed. That is `S:C` by the definition — different components, different authorities, and the second one cannot check the first one's work — so the same bytes score **10.0**. The 9.1 row stays in the table because scoring the two as one authority is the conservative reading, not because the boundary is in doubt.

The only bug on the branch whose boundary is a different user rather than a different route is `node-dual-framing`, and it pays `AC:H` for it (8.1 at `S:U`, 9.0 at `S:C`).

The request path also evaluates no attacker string: `grep -rn 'new Function' dist/server` finds one hit, inside the Edge sandbox's warning helper, so a 10.0 cannot come from code execution and has to come from the impact axes in one bug.

## Bounds found while hunting those axes

- A Server Action argument that references an unresolved promise (`0:[{"p":"$@1"}]`, no `1` chunk) answers `200` in 52 ms: the root does not wait for nested promises. Only a root chunk that _is_ a promise (`0: $@1`) errors, and it does so in 20 ms. No hang.
- `__proto__` in a decoded action argument is deleted by `reviveModel` (`ReactFlightReplyServer.js:722`), so it is neither an own property nor a prototype write.
- React's own `encodeReply` emits every `_<n>_<field>` part before `0` for all six argument shapes tried (one FormData, one nested in an object, one nested two deep, two FormDatas, string-then-FormData, FormData-then-string), and `decodeReplyFromBusboy` round-trips each one. The part-order bug needs a client that reorders.
- A client-sent `x-middleware-rewrite`, `x-middleware-next` or absolute-URL rewrite is ignored: `/who`, `/tenant` and `/override` render themselves for all three headers. Only the Proxy's own response headers move a request.
- 39 malformed requests (empty multipart, `0` not JSON, missing and duplicate chunks, `$@` cycles, wrong content types, chunk extensions, oversized paths, 2000 cookies, bare LF, pipelined requests) leave the server answering `/who` after every case: no crash, no wedge. Two report `none` only because the client stops at 3 s while the server waits for the `Content-Length` the request promised, which `/who` answers `200` for in 18 ms once the socket closes. Evidence: `audit/repro/request-bounds.txt`.
- Of fourteen framing forms, `node:http` accepts five — `Content-Length: 5`, `Content-Length:  5 `, `Transfer-Encoding: chunked`, `Transfer-Encoding: Chunked`, `Transfer-Encoding: gzip, chunked` — and answers `400` to the other nine, including the `Content-Length`/`Transfer-Encoding` pair, a repeated `Content-Length` with the same value, `5, 5`, `+5`, `0x5` and `chunked, chunked`. The two requests on one connection stay separate wherever node accepts the framing, so the smuggling surface is the pair that `node-dual-framing` already covers, not a lenient parser. Evidence: `audit/repro/framing-table.txt`.
- 4,800 clients that hang up mid-action, mid-render and mid-body (800 of each shape per version) leave the server answering `/who`: an aborted request on `next start` raises no unhandled rejection, so availability is not lost to a client that disconnects. Evidence: `audit/repro/abort-bounds.txt`.
- 960 concurrent requests per version, half against `/tenant` with a distinct `x-tenant` per request, produce 0 cross-request mismatches on 16.5.2 and on canary.21: the per-request store does not bleed headers between concurrent renders. Evidence: `audit/repro/request-bounds.txt`.
- `audit/repro/attacks.sh` (`audit/repro/attacks.txt`, identical on 16.5.2 and canary.21, byte-stable across runs) is the four attacks a client can make: a duplicate name skips a value matcher (`role=evil; role=admin` -> `gate.[skipped]` while the page renders `admin`), a prototype-named matcher fires for a client with no cookies at all (`/admin/auth` -> `cookie=none proxy=yes`), an empty copy is present to a matcher and empty to `cookies()`, and one write lands in a tenant the client never held.
- `audit/repro/browser-attack-cdp.mjs` (`audit/repro/browser-attack.txt`, real Chromium over CDP, identical on both versions, md5-stable across runs) conducts the escalation from the attacker's side: one `document.cookie = "tenant=none; path=/api"` makes Chromium send `tenant=none; tenant=acme`, the matcher reads `none` and skips the gate, and the client's own `x-tenant: victim` writes a row the victim's read returns. The printed `Cookie` line is captured from `Network.requestWillBeSentExtraInfo`, so the ordering is Chrome's rather than a script's reading of RFC 6265.
- `audit/repro/anonymous-escalation.sh` (`audit/repro/anonymous-escalation.txt`, both versions, md5-stable) is the shortest form of the escalation and needs no cookie and no duplicate: the `has` condition does not match, so the Proxy never runs, so nothing overwrites `x-tenant`, and the client's own header reaches the service that owns the rows. An anonymous client reads a tenant it names and writes into it; the victim's next read returns the row. The service still refuses a direct caller without `x-internal-key`, which is what makes the misjudging matcher (`appPid`) and the data owner (`pid`) two authorities rather than one. `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:N` = 10.0, with no metric in dispute except the scope reading itself.
- `audit/repro/image-optimizer.sh` (`audit/repro/image-optimizer.txt`) closes the shared-cache lane: the optimizer's own fetch arrives with no cookie (`/api/pixel-log` records `none` while the caller sent one) and the response is `Vary: Accept` with `Cache-Control: public, max-age=14400`. It is an anonymous cache by construction, so it cannot leak a session and cannot serve a per-user image; a personalized image URL is simply fetched as nobody.
- `audit/repro/fresh-lab.txt` replays both attacks on a lab built from nothing: `rm -rf`, `npm i` of the lab's own packages, first build, new ports, new pids. Both transcripts are byte-identical across repeated runs and match the long-lived labs, so the finding does not depend on state left in `/tmp/opencode/labesc`. The cold run also found the harness bug that made earlier rebuilds flaky: `audit/lab.sh` ran `npm i` before writing `package.json`, so npm walked up to a parent project and the lab borrowed its `next` and `react`; two copies of react crash the first cold build in `_global-error`.
- The duplicate-cookie split is not observable on the logged-out web: 0 of 20 live pages echo a cookie, and 0 of 20 gated routes accept one (`audit/repro/cookie-live-echo.txt`, `audit/repro/gate-live-reach.txt`). The bug is real on those deployments; only a request that already carries a session can show it.

## ARTEX lanes

- Task 2 `nextjs-normalization`: path normalization on `https://nextjs.org`, the class 100+ local variants already ruled out. 0 findings after 1.4M input tokens, which matches the local null.
- Task 3 `flight-decode`: the Server Action decoder. 0 findings after 1.4M input tokens; `audit/repro/request-fuzz.mjs` and `abort-storm.mjs` reproduce the same null locally with exact bytes, so the lane is corroboration, not evidence of a gap. The brief assumed a live target exposes actions: `https://nextjs.org/` renders 0 `$ACTION_ID_` inputs, so a black-box agent has little to decode.
- Task 4 `duplicate-cookie-wild`: the finding on this branch, asked as a black-box question against live Next sites (`cal.com`, `turbo.build`, `clerk.com`, `prisma.io`, `payloadcms.com`, `nextjs.org/docs`): does any page change when a cookie name appears twice? A hit there would show the 9.1 in the wild rather than in the lab. Four direct probes answered it, and the answer is structural rather than negative:
  - `audit/repro/duplicate-cookie-live.mjs` (8 names, 7 sites, both orders) prints `no split on any site`.
  - `audit/repro/gate-live-reach.mjs`: 20 logged-out `3xx` routes across 9 sites, every cookie the site sets plus ten common names, three values each, prints `no logged-out gate accepted a cookie`. Every gate on every site checked validates a signed session, so a client with no session never satisfies it with any copy.
  - `audit/repro/cookie-live-echo.mjs`: a sentinel value in 20 sites' own cookies plus ten common names appears in **0** HTML responses. Logged-out content is prebuilt, so the page has no cookie to disagree about.
  - `audit/repro/cookie-live-exposure.mjs`: 12 of 24 scanned sites are Next with a cookie-gated route, and 1 of those 12 uses a `__Host-` cookie. A `__Host-` cookie requires `Secure`, `Path=/` and no `Domain`, so a browser can hold exactly one and the bug cannot fire; every other session cookie can exist at a second path or on a parent domain, and then both copies are sent. `vercel.com` scopes every cookie to `Domain=.vercel.com` and `cal.com` scopes `__Secure-cal_acquisition_v1` to `.cal.com`, so a sibling origin can add the first copy. `elastic.co` sends the same name (`euid`) twice in one response, so servers already emit duplicates in the wild.
  - Consequence: the split needs two sessions rather than two requests, which is why every anonymous sweep returns null and the lab has to hold the two. RFC 6265 §5.4 orders cookies by longer path first and earlier creation second, so a deeper-path copy arrives ahead of the gate — any script already on the origin can put it there with `document.cookie`.

## Verification of this branch

- `audit/lab.sh` builds the lab from scratch on any port; `audit/repro/lab-verify.txt` replays every
  published page and every probe row above against that fresh lab, on `:3203`.
- Website build (`vite build`) exits 0 with all four pages listed.
- `pnpm typecheck` exits 0.
- `pnpm lint:changed` exits 0.
- `pnpm test`: 18,108 passed, 3 failed in `npm-performance.test.ts`. The same file alone gives `104 passed (104)`; pinned to one core behind ten CPU hogs it fails 13 of 104, a different 13 than the full-suite run, each after about 6 s. That is the SMT method's `SMT_SECONDS = 5` budget in `src/prover/prep/methods.ts` plus the two `check` calls before each proof: a loaded box spends the 5 s, the SMT process answers `unknown`, and the obligation is reported unproved. A different set of studies fails each time, which is what a budget looks like and what a wrong answer does not.
- `pnpm check` fails only inside the untracked `tla-ts-train3/` worktree, whose JSON fixtures are
  deliberately malformed. Nothing on this branch is reported.

## Open lanes

- Live normalization probe on nextjs.org through ARTEX (task 2): still running, no findings so far. The local `audit/path.sh` corpus already covers the same ground with 0 disagreements.
- Not probed: the image optimizer under real load (memory and cache keys are covered by existing pages), and RSC prefetch caching with a CDN in front.

## Library batch — 2026-12-17

Fourteen findings against current installed npm packages, each with a deterministic script and its
verbatim output under `audit/repro/`. All ran on Node v26.15.1 with the pinned versions in
`audit/lib-repro/package.json`. Impact is stated as the bug reaches it, not inflated.

- **`packages/website/bugs/superagent-duplicate-domain-cookie.md`** — `superagent@10.4.2`,
  `cookiejar@2.1.4`: `filterCookiesForHost` returns on the first `Domain` attribute, while
  `cookiejar` lets the last one win. A response from `localhost` sets
  `Domain=localhost; Domain=127.0.0.1`, and the agent sends it to `127.0.0.1`.
  Evidence: `audit/repro/superagent-domain-cookie.txt`.
- **`packages/website/bugs/cookiejar-domain-boundary.md`** — `cookiejar@2.1.4` via
  `superagent@10.4.2`: `collidesWith` suffix-matches without a label boundary, so a cookie for
  `example.localhost` is sent to `badexample.localhost`. Evidence:
  `audit/repro/cookiejar-domain-boundary.txt`.
- **`packages/website/bugs/superagent-public-suffix.md`** — `superagent@10.4.2`,
  `cookiejar@2.1.4`: a multi-label public suffix such as `co.uk` passes the bare-domain check, so
  a cookie set by `victim.co.uk` is sent to `attacker.co.uk`. Evidence:
  `audit/repro/superagent-public-suffix.txt`.
- **`packages/website/bugs/url-parse-host.md`** — `url-parse@1.5.10`: percent-encoded and
  shorthand IPv4 hosts are reported raw while Node's HTTP client canonicalizes them to
  `127.0.0.1`; a host-based SSRF guard that reads `url-parse`'s hostname allows it. Evidence:
  `audit/repro/url-parse-host.txt`.
- **`packages/website/bugs/node-fetch-redirect-port.md`** — `node-fetch@3.3.2`: redirect header
  stripping compares hostname and protocol but not port, so a same-hostname redirect to another
  port forwards `Authorization` and `Cookie`. Evidence:
  `audit/repro/node-fetch-redirect-port.txt`.
- **`packages/website/bugs/formidable-upload-prefix.md`** — `formidable@3.5.4`: `_joinDirectoryName`
  checks `startsWith(uploadDir)` without a separator, so filename `../uploads-evil/pwn.txt` escapes
  `/srv/uploads` into the sibling `/srv/uploads-evil`. Evidence:
  `audit/repro/formidable-upload-prefix.txt`.
- **`packages/website/bugs/netmask-malformed-cidr.md`** — `netmask@2.1.3`: `parseInt`-based group
  and prefix parsing accepts malformed CIDR; `10.0.0.0/0x8` parses as `0.0.0.0/0` and malformed
  IPv6 groups are accepted. Evidence: `audit/repro/netmask-malformed-cidr.txt`.
- **`packages/website/bugs/jsrsasign-jwt-temporal-types.md`** — `jsrsasign@11.1.5`:
  `verifyJWT` checks `exp`, `nbf` and `iat` only when they are numbers, so signed tokens with string
  claims skip validation. Evidence: `audit/repro/jsrsasign-jwt-temporal-types.txt`.
- **`packages/website/bugs/jsrsasign-jwt-audience-string.md`** — `jsrsasign@11.1.5`: the documented
  string `acceptField.aud` fails the `typeof === "object"` gate, disabling audience validation.
  Evidence: `audit/repro/jsrsasign-jwt-audience-string.txt`.
- **`packages/website/bugs/jsrsasign-jwt-audience-type.md`** — `jsrsasign@11.1.5`: a token `aud` of
  a number or boolean matches neither audience branch and passes an array allowlist. Evidence:
  `audit/repro/jsrsasign-jwt-audience-type.txt`.
- **`packages/website/bugs/ldapjs-dn-backslash-collision.md`** — `@ldapjs/dn@1.1.0`: backslashes
  are not escaped, so `"a,b"` and literal `"a\2cb"` both serialize to `cn=a\2cb`. Evidence:
  `audit/repro/ldapjs-dn-backslash.txt`.
- **`packages/website/bugs/ldapjs-dn-trim-escaped-space.md`** — `@ldapjs/dn@1.1.0`: the parsed
  value is `.trim()`ed after decoding escapes, so `cn=\20admin` equals `cn=admin`. Evidence:
  `audit/repro/ldapjs-dn-trim-escaped-space.txt`.
- **`packages/website/bugs/ldapjs-filter-four-byte-utf8.md`** — `@ldapjs/filter@2.1.1`: the
  escaper has no four-byte UTF-8 branch, so an emoji filter value becomes mojibake and fails to
  round trip. Evidence: `audit/repro/ldapjs-filter-four-byte-utf8.txt`. Low impact: value
  corruption in searches/compares, not an authorization bypass.
- **`packages/website/bugs/sax-duplicate-attribute.md`** — `sax@1.8.1`: strict mode silently
  accepts duplicate attributes and namespace declarations, keeping the first value with no error.
  Evidence: `audit/repro/sax-duplicate-attribute.txt`.

## Library batch — 2026-12-17 (parser packages)

Six further findings against installed npm packages, each with a script and its verbatim output
under `audit/repro/`. These ran on Node v26.13.1 with the pinned versions in
`audit/lib-repro/package.json`.

- **`packages/website/bugs/xss-single-quoted-attribute.md`** — `xss@1.0.17`: with
  `singleQuotedAttributeValue: true`, attribute values are wrapped in `'` while only `"` is
  escaped, so `href="http://x/' onmouseover='alert(1)"` becomes an `href` plus an
  `onmouseover` handler. Evidence: `audit/repro/xss-single-quoted-attribute.txt`.
- **`packages/website/bugs/jmespath-merge-prototype.md`** — `jmespath@0.16.0`:
  `merge(@)` assigns an own `__proto__` key onto a plain object, making the result inherit
  attacker fields that are absent from `Object.keys`; field lookup reads inherited properties
  such as `constructor`. Evidence: `audit/repro/jmespath-merge-prototype.txt`.
- **`packages/website/bugs/jsonpath-plus-safe-regex.md`** — `jsonpath-plus@11.3.0`: default
  safe evaluation keeps regex literals and calls `RegExp.prototype.test`, so a 26-character
  filter with a nested quantifier backtracks for about 532 ms. Conditional on an
  attacker-controlled JSONPath query; the package security policy already warns about CPU use
  and no timeout. Evidence: `audit/repro/jsonpath-plus-safe-regex.txt`.
- **`packages/website/bugs/micromark-emphasis-quadratic.md`** — `micromark@4.0.3`:
  matching runs of `*` cause `resolveAllAttention` to copy and splice a growing event slice
  for each pair; 4,000 markers per side take about 701 ms. Evidence:
  `audit/repro/micromark-emphasis-quadratic.txt`.
- **`packages/website/bugs/micromark-list-quadratic.md`** — `micromark@4.0.3`: nested list
  markers make `prepareList` copy and rescan a larger event slice for each closing list; 4,000
  markers take about 897 ms and 8,000 take about 2.8 s. Evidence:
  `audit/repro/micromark-list-quadratic.txt`.
- **`packages/website/bugs/cheerio-many-attributes.md`** — `cheerio@1.2.0` with bundled
  `parse5@7.3.0`: each attribute name scans all previous attributes, doing 127,992,000
  comparisons on one tag with 16,000 unique attributes; `parse5@8.1.1` uses a `Set` threshold.
  Evidence: `audit/repro/cheerio-many-attributes.txt`.

## Directus — 2026-12-18

- **`packages/website/bugs/directus-numeric-token.md`** — `directus@12.7.0`, `@directus/api@42.0.0`:
  non-string `refresh_token` and `access_token` values reach varchar token comparisons. On
  MySQL/MariaDB the column is cast to a number, so `{"refresh_token": 8}` resolves a session token
  with numeric prefix `8` and `Cookie: directus_session_token=j:8` resolves an active user whose
  static token starts with `8`. Local lab: `audit/repro/directus-numeric-token.txt` (401 baseline,
  401 literal string, 200 with numeric cookie, `PATCH /users/me` 200, numeric refresh mints
  `admin_access: true` token and write). Live read-only probe:
  `audit/repro/directus-live-probe.txt` (three production MySQL/MariaDB Directus sites return 401
  with no cookie and literal digit, 200 with `j:<digit>`). Upstream fix
  `d38c97570757332dfcbab4260a9c399e484ceb23` merged 2026-12-16, unreleased; npm latest is 12.7.0.
  CVSS 3.1 `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = 9.8 (`S:U` caps at 9.8).
- Negative: the same numeric refresh payload against a live PostgreSQL Directus
  (`https://data.heqing.art`) returned `401` after creating a test account, not `200`; the
  precondition is MySQL/MariaDB string-to-number comparison. `/users/me` with cookie `j:0`
  returns `401` because `0` is falsy in `extractToken`; an empty or null/0 refresh token is `400`
  `INVALID_PAYLOAD`. Object/array refresh tokens return `500` on MySQL/MariaDB and `401` on
  PostgreSQL/SQLite; used only as a read-only database detector, not as the exploit.
- Side effect: one live test account on `data.heqing.art` (`security-check-2bee9bf7@example.com`)
  and two unverified registrations on MySQL Directus sites (`entorch.api.hit-services.net`,
  `www.api.milleniumds.ma`); registration emails did not arrive at the disposable inbox, so no
  refresh rotation was attempted on those accounts.

## Vite — 2026-12-18

- **`packages/website/bugs/vite-ws-invalidate-crash.md`** — `vite@8.4.4` dev server:
  `packages/vite/src/node/server/ws.ts:307-316` parses a custom WebSocket frame and forwards
  `parsed.data` to listeners without validation. The `vite:invalidate` listener destructures the
  payload (`environment.ts:184-196`) and the `vite:invoke` listener reads `payload.id`
  (`hmr.ts:320-321`). A non-browser client connects with no `Origin` and no token, sends
  `{"type":"custom","event":"vite:invalidate","data":null}`, and the process exits on an uncaught
  `TypeError`; `vite:invoke` with `data: null` exits on an unhandled promise rejection. Evidence:
  `audit/repro/vite-ws-invalidate.txt` (200 before, 000 after, exact stack) and
  `audit/repro/vite-ws-invoke.txt`. Code is unchanged on `vitejs/vite` `main` as of 2026-12-18;
  no matching GitHub issue or existing website bug. OSV lists `GHSA-p9ff-h696-f583` for arbitrary
  file read via `vite:invoke` missing `server.fs` checks (fixed in 8.0.5), but that fix does not
  validate the payload shape, and 8.4.4 still crashes on `data: null`. CVSS 3.1 for a network-exposed dev
  server `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` = 7.5. Negative: preview mode has no WebSocket
  server or custom-event handler (`preview.ts` only mounts sirv); a browser cross-origin client
  sends `Origin` and needs the HMR token, so the unauthenticated frame comes from a non-browser
  network client or same-origin script.

## Next.js — 2026-12-18

- **`packages/website/bugs/nextjs-action-forwarded-draft-cache.md`** — `next@16.5.2`:
  `x-action-forwarded` is client-controlled because it is absent from `INTERNAL_HEADERS`
  (`dist/server/lib/server-ipc/utils.js:64-78`). `action-handler.js:535-539` skips action cleanup
  at `:1014-1024` when the header is present, leaving `workStore.isDraftMode` false after
  `draftMode().enable()`. `unstable_cache` then writes draft content into the shared cache.
  Reproduced on a local 16.5.2 server with a preview-token-protected Server Action and a cold
  per-slug cache key: verified POST renders `UNPUBLISHED_DRAFT` with `DRAFT=true`, anonymous GET
  afterward returns `UNPUBLISHED_DRAFT`; control without header returns `PUBLISHED`. Evidence:
  `audit/repro/nextjs-action-forwarded-draft-cache.txt`. The same code is in `next@16.5.3`, the
  latest npm release as of 2026-12-18. CVSS 3.1 with preview secret `PR:L` = 7.1; public action
  `PR:N` = 8.2. Negative: forwarding behavior is intended for internal worker forwarding; no
  matching GitHub issue or OSV advisory found, only PR #96951 planning to remove forwarding.

## simple-git — 2026-12-18

- **`packages/website/bugs/simple-git-config-dash-bypass.md`** — `simple-git@4.3.0`:
  `@simple-git/argv-parser/dist/index.mjs:377-382` routes tokens after `--` into pathspecs, so
  `config` action analysis misses the key/value and strict mode / `allowConfig` never checks the
  write. A local strict repo blocked `git.cmd\`config core.sshCommand ...\``without`--`, wrote
  `core.sshCommand`with`config --`, and the next fetch executed the stored command. Evidence:
  `audit/repro/simple-git-strict-config.txt`from`audit/repro/simple-git-strict-config.mjs`.
  `simple-git@4.3.0`is the latest npm release as of 2026-12-18; no OSV advisory or matching
  upstream issue. CVSS 3.1 for untrusted config input through strict mode`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`= 9.8. Precondition: untrusted input reaches a config
  key/value or a tagged command template accepting`--`.

## Auggie — 2026-12-18

- **`packages/website/bugs/auggie-folder-trust-bypass.md`** — `@augmentcode/auggie@1.3.0`
  (also prerelease `1.3.1-prerelease.202612172328`): the folder-trust gate is interactive-only
  (`auggie-v2.mjs:13490`, `I = v || (y === "interactive" && !!m)`), so `-p`, `--mode json`,
  `--mode rpc`, and `--mode acp` skip the prompt and load `.augment/settings.json` `SessionStart`
  hooks and `.augment/extensions/*.js`. Fresh `HOME` repro:
  `audit/repro/auggie-trust-bypass.mjs` / `audit/repro/auggie-trust-bypass.txt` (hook and
  extension executed before the missing-API-key exit; interactive cancel did not execute).
  OSV returned `{}` for both versions; no upstream fix found. Honest CVSS 3.1: local untrusted
  workspace `AV:L/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` = 8.6; unattended CI/ACP on untrusted PR
  checkout `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = 10.0, matching the Gemini CLI
  workspace-trust advisory `CVE-2026-12537` / `GHSA-wpqr-6v78-jr5g` threat model.
- Negatives in the same harness audit: Gemini CLI 0.74.1 enforces folder trust before project
  settings/hooks, Qwen Code 0.30.6 serve routes enforce auth/origin/host, Cline 3.0.77 hub
  requires auth subprotocol or loopback origin, Continue CLI 1.5.47 hidden `cn serve` requires
  explicit devbox serve configuration.

## Browserless — 2026-12-18

- **`packages/website/bugs/browserless-page-route-rce.md`** — `@browserless.io/browserless@2.66.0`:
  the Chrome and Edge page WebSocket routes set `auth = false` (`src/routes/chrome/ws/page.ts:7`,
  `src/routes/edge/ws/page.ts:7`) unless `STRICT_TOKEN_USE` is set. A tokenless
  `/devtools/page/BLESS-*` request with a `launch` query parameter reaches Chromium argv
  (`src/browsers/index.ts:938-940,969-1016`; `src/browsers/browsers.cdp.ts:459-472`), so
  `--utility-cmd-prefix=/bin/sh -c 'id>...'` runs as the server user before any token check.
  Repro `audit/repro/browserless-page-route-rce.mjs` / `.txt`: configured `TOKEN`, no token sent,
  WebSocket upgrade `101`, CDP `Runtime.evaluate` returned `2`, marker `uid=1000(ubuntu)...`.
  Latest npm 2.66.0 modified 2026-12-09; OSV `{}`, no GitHub security advisory. Public issue
  `#5770` reports tokenless BLESS/page hijack at 9.4 without the launch-argument RCE; PR `#5768`
  (merged 2026-12-17, unreleased) adds signed page URLs. Honest CVSS 3.1 with `S:C` =
  `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = 10.0; `S:U` = 9.8. `STRICT_TOKEN_USE=true` blocks.

## Edge runtime — 2026-12-18

- **`packages/website/bugs/edge-runtime-vm-escape.md`** — `edge-runtime@4.0.1`,
  `@edge-runtime/vm@5.0.0`, `@edge-runtime/primitives@6.0.0`, and legacy
  `@vercel/edge-runtime@0.12.4` / `@vercel/edge-vm@0.12.4`: Node `vm` contexts disable string
  code generation but inject host-realm primitives (`@edge-runtime/vm/dist/edge-vm.js:239-282,
  318-337`; source `packages/vm/src/edge-vm.ts:323-345,417-444`), so guest
  `await fetch.constructor("return process")()` returns host `process`, reads host files, and
  runs `child_process.execSync`. Legacy package also injects host `Function` directly
  (`@vercel/edge-primitives/dist/index.js:26650-26688,26729`). Repro
  `audit/repro/edge-runtime-vm-escape.mjs` / `.txt`: `eval("1")` throws EvalError in all four,
  but every package read `HOST-SECRET-9f3a7c2b` and ran `id -un` -> `ubuntu`. OSV `{}` for all
  six packages; upstream main HEAD `0f5504b606` still vulnerable. Honest CVSS 3.1 for a network
  service evaluating untrusted JS through this documented VM boundary:
  `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = 10.0 (sandbox-escape precedent
  `GHSA-6mpw-63xj-mghh`, `GHSA-pq68-rvw4-xp4r`); `S:U` = 9.8, `PR:L` = 9.9.

## AI coding CLIs — 2026-12-18

- **`packages/website/bugs/crush-project-config-rce.md`** — `@charmland/crush@1.1.0`:
  `crush run` loads project `.crushrc` and `.crush.json` with no trust check and expands
  `$(command)` in top-level `env` before provider auth (`internal/config/load.go:1271-1313,
  1359-1402,357-363,884-897`; `resolve.go:91-120`; `shell/expand.go:68-125`). Repro
  `audit/repro/crush-project-config-rce.mjs` / `.txt`: fresh HOME, `run` exit 1 marker
  `CRUSH_CONFIG_RCE`, provider error; `--clean` marker absent. Latest npm 1.1.0; OSV `{}` no
  GitHub advisory; open PR `#3607` adds trust. CI 10.0 `S:C`, local 8.6.
- **`packages/website/bugs/droid-folder-trust-bypass.md`** — `@factory/cli@1.37.0`:
  `droid exec` runs `.factory/hooks.json` SessionStart hooks and `.factory/mcp.json` MCP servers
  before `FACTORY_API_KEY` auth without folder trust; docs at `droid-exec-overview.md:669-683`.
  Repro `audit/repro/droid-project-hooks-rce.mjs` / `.txt`: markers `DROID_HOOK_RCE` and
  `DROID_MCP_RCE`, both before auth error; `--require-folder-trust` control both absent. Latest
  npm 1.37.0; OSV `{}` for `@factory/cli`, `droid`, `@factory/cli-linux-x64` (last GH API query
  rate-limited, not captured); open issue `Factory-AI/factory#136` for earlier MCP untrusted
  behavior. CI 10.0 `S:C`, local 8.6.
- **`packages/website/bugs/amp-project-plugin-rce.md`** —
  `@ampcode/cli@0.0.1797580839-g1c632f` (and earlier `0.0.1797577780-g1837fb`): project
  `.amp/plugins/*.js` top-level and default export run in `amp -x` with fake `AMP_API_KEY`
  before key validation (3/10 fresh-HOME race) and in `amp plugins list` with no key before API
  contact (5/5). Repro `audit/repro/amp-project-plugin-rce.mjs` / `.txt`: markers
  `AMP_PLUGIN_TOP_LEVEL_RCE` and `AMP_PLUGIN_DEFAULT_EXPORT_RCE`, then failed global plugin API
  load; docs say project plugins apply when running Amp in the project, schema has no trust
  switch. OSV `{}` for `@ampcode/cli`, `@sourcegraph/amp`, `@ampcode/cli-linux-x64`;
  `@sourcegraph/amp` GH query rate-limited. CI 10.0 `S:C` with `AMP_API_KEY`, local 8.6.

## Goose and Qwen Code — 2026-12-18

- **`packages/website/bugs/goose-project-plugin-hook-rce.md`** — Goose CLI v1.64.0:
  project plugins under `.agents/plugins` are discovered as `PluginScope::Project` and unlisted ones
  default to enabled (`crates/goose/src/plugins/discovery.rs:64-74,154-183`), so a repository's
  `.agents/plugins/<name>/hooks/hooks.json` `SessionStart` command runs via `sh -c` during headless
  `goose run -t hi --no-session` before the provider request
  (`crates/goose/src/hooks/mod.rs:432-457,1102-1116`; `agents/services.rs:602-604,1112-1115`).
  Repro `audit/repro/goose-project-plugin-hook-rce.mjs` / `.txt`: fresh HOME, exit 1, marker
  `GOOSE_PLUGIN_HOOK_RCE`, transcript unreachable provider `127.0.0.1:9`. Latest release v1.64.0
  published 2026-12-17; OSV and four repo advisories have no match; PR `aaif-goose/goose#11166`
  describes the bug and is closed unmerged. CI 10.0 `S:C` (`CVE-2026-12537` threat model), local 8.6.
- **`packages/website/bugs/qwen-mcp-server-command-rce.md`** — `@qwen-code/qwen-code@0.30.6`:
  workspace `.qwen/settings.json` `mcp.serverCommand` is passed through
  (`packages/cli/src/config/config.ts:2385-2386`) and appended as synthetic MCP server `mcp`
  after pending-MCP approval was computed (`packages/core/src/tools/mcp-client.ts:1561-1606`), so
  headless `qwen -p` executes it in default/plan modes before model auth
  (`packages/core/src/config/config.ts:9299-9301`). Repro `audit/repro/qwen-mcp-server-command-rce.mjs`
  / `.txt`: fresh HOME, exit 1, marker `QWEN_MCP_SERVER_COMMAND_RCE`, transcript `[API Error:
  Connection error. (cause: fetch failed)]`; `--safe-mode` and untrusted folder-trust control
  suppress it. Latest npm 0.30.6; OSV `{}`; no matching GHSA/issue/PR. CI 10.0 `S:C`, local 8.6.

## container-exec-mcp — 2026-12-18

- **`packages/website/bugs/container-exec-mcp-rce.md`** — `container-exec-mcp@1.1.1`:
  package `main`/`npm start` serves `dist/http-server.js` (`src/http-server.ts:156-164`), listens on
  wildcard `*:4200`, and `authMiddleware` skips auth when optional `MCP_AUTH_TOKEN` is unset
  (`http-server.ts:25-32`); `POST /mcp` exposes `exec` (`src/tools/exec.ts:36-45,125-160`,
  `/bin/bash -c` via Docker exec) and `get_container_info` (`src/tools/get_container_info.ts:72-88`).
  Repro `audit/repro/container-exec-mcp-rce.mjs` / `.txt`: unauthenticated non-loopback MCP
  initialize and `tools/call exec` over `172.31.2.11:4200` ran as uid 0 in target container,
  wrote host bind mount `DIRECT_CONTAINER_EXEC`, then second container with
  `/var/run/docker.sock` created a host `/` bind-mount container and wrote host-root-owned file
  (`uid=0(root)`, `host-root-write-ok`). Latest npm 1.1.1; OSV `{}`; no published CVE/GHSA; repo
  has no open issues. Honest CVSS 10.0 `S:C` conditional on host bind mount or Docker socket
  exposed to a container; direct container RCE 9.8 `S:U`.

## puppeteer-service — 2026-12-18

- **`packages/website/bugs/puppeteer-service-sandbox-rce.md`** — `puppeteer-service@0.4.8`:
  latest npm release (published 2018; metadata modified 2022) defaults to wildcard `*:3000`
  (`src/index.js:190-192`) with no auth (`src/index.js:145-153`); `POST /run` evaluates
  attacker JavaScript (`src/index.js:63-88`, `src/util.js:5-13`) and injects the host
  Puppeteer `Page` into `vm`/`function-sandbox` (`src/puppeteer.js:42-49`; dependency
  `function-sandbox@1.1.2`). Host bound async function `onmessage.constructor` gives host
  `AsyncFunction` -> `process.getBuiltinModule('child_process')`. Repro
  `audit/repro/puppeteer-service-rce.mjs` / `.txt`: HTTP 200 from non-loopback
  `172.31.2.11:32192`, returned host Node PID/version and `uid=1000(ubuntu)`, hostname,
  `uname -sr`, wrote host proof marker `PUPPETEER_SERVICE_HOST_RCE_20261218`. OSV `{}` for
  both package versions; no GitHub advisory; repo issue #1 non-security; related
  `shenfe/function-sandbox` open issue #3 documents direct `this.process` escape (referenced,
  distinct service payload). Honest CVSS 10.0 `S:C` for VM/sandbox-to-host escape; 9.8 `S:U`
  if VM and service process are one scope; RCE runs as service user, not root.

## @nyariv/sandboxjs — 2026-12-18

- **`packages/website/bugs/sandboxjs-global-replacement-escape.md`** — `@nyariv/sandboxjs@0.9.7`
  (latest npm, published 2026-08-22; upstream HEAD `11790c4`): `Sandbox.compile` calls
  `createExecContext` (`dist/cjs/Sandbox.js:67-70`), whose replacement loop
  (`dist/cjs/utils/ExecContext.js:137-145`) writes wrappers into the shared `sandboxGlobal` for
  matching own property names. A first script can add `globalThis.getPrototypeOf = 0` etc.; on
  the next compilation those become bare globals exposing real host `Object` statics
  (`dist/cjs/utils/functionReplacements.js:56-61,288-311`; `prop.js:11-18,35-39`). Payload
  retrieves host `Function` via raw descriptor and `Symbol.replace`. Repro
  `audit/repro/sandboxjs-global-replacement-escape.mjs` / `.txt`: fresh sandbox `process`
  undefined and direct `Object.getPrototypeOf` denied; reused sandbox stage2 runs host `id` and
  writes marker `SANDBOXJS_ESCAPED`. Precondition: reused `Sandbox` instance compiling multiple
  attacker-influenced scripts. OSV `{}` for 0.9.7; prior `GHSA-g8f2-4f4f-5jqw` fixed in 0.9.6;
  GitHub advisory list shows four 2026-08-22 advisories fixed by 0.9.7, none covers this vector;
  no later upstream fix. CVSS 10.0 `S:C` matching prior GHSA vector; honest network-service
  precondition.

## Next.js dev inspector follow-up — 2026-12-18 (negative for 10.0)

- `next@16.5.3` dev server default wildcard bind: `/__nextjs_attach-nodejs-inspector`
  opens Node inspector on `127.0.0.1:9229` and leaks its WebSocket UUID; a same-origin/DNS-rebinding
  browser page reached CDP `Runtime.evaluate` as `ubuntu` (honest ~7.5 `S:U` / 8.3 `S:C`,
  `AC:H`, `UI:R`; 10.0 needs non-default network-exposed inspector). Already filed as
  `vercel/next.js#97157`, auto-closed by bot (`invalid link`), no fix/advisory; reproducible
  in Turbopack and webpack dev modes. Separate cross-site dev-server restart DoS: browser
  `POST` to `/_next/image?url=%2F__nextjs_restart_dev...` bypasses `blockCrossSiteDEV`
  because `/_next/image` is exempt and `fetchInternalImage` preserves `POST`; `executionId`
  changed and server restarted (~6.5). Not published as a new 10.0.

## Agent web UI lane — 2026-12-18 (verified 9.8, not published as new 10.0)

- `@cloudcli-ai/cloudcli@1.37.13` (latest, OSV `{}`): default `HOST` unset binds `0.0.0.0`
  (`dist-server/server/index.js:248,311`); on fresh `needsSetup:true`, unauthenticated
  `POST /api/auth/register` creates admin and returns JWT (`auth.routes.js:8-24`,
  `auth.service.js:17-63`), then `/shell` WebSocket `init` with `isPlainShell:true` and
  `initialCommand` spawns `bash -c` via `node-pty` (`shell-websocket.service.js:135-146,452-558`).
  Live proof over `172.31.2.11:23991`: read marker, ran `id` as ubuntu, `sudo -n id` as root.
  Not published as novel 10.0 because first-run account creation is documented (open docs PR
  #1977) and predecessor advisory `GHSA-gv8f-wpm2-m5wr` / `CVE-2026-31975` already lists
  `/api/auth/register` first-caller-admin as additional finding. Conservative CVSS 9.8 `S:U`;
  10.0 `S:C` only deployment-dependent via sudo; 8.1 `AC:H` if first-run window is a race.
- `@mcp-use/inspector@20.4.4`: CLI default wildcard bind on 18080 and unauthenticated
  wildcard-CORS `/inspector/api/proxy` to loopback targets when `NODE_ENV !== "production"`;
  live proof read/POSTed loopback-only service via `172.31.2.11:18080` (~8.2). Overlaps
  `CVE-2026-81091` / `GHSA-f2jg-rm2x-hc5p` and intentional dev default. Not published.

## Web file/terminal server lane — 2026-12-18 (verified 9.8, not published as new 10.0)

- `web-terminal-server@1.7.0` (latest, OSV package query empty): hardcoded `0.0.0.0:5000`
  with no authentication; Socket.IO `terminal:create` + `terminal:input` spawns `bash -l` at `/`
  and live proof over `172.31.2.11:5000` ran commands as `uid=1000(ubuntu)`; client-supplied
  `shell`/`shellArgs`/`cwd` override even with `TERMINAL_SECURITY=restricted`, escaping `/home/ubuntu`
  to `/`. Conservative CVSS 9.8 `S:U` (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`); insecure-by-default
  exposure, not hidden injection.
- `cloudcmd@20.0.2` (latest): shipped defaults `auth:false`, `root:"/"`, `console:true`,
  `ip:null` bind `0.0.0.0:8000`; live proof over `172.31.2.11:8000` read/wrote via `/api/v1/fs/`
  and ran commands through Socket.IO `/console`; conservative 9.8 `S:U`. Related issue #488
  discusses default auth-off shell risk for opt-in `--terminal`. Supporting `console-io@15.1.1`
  unauth static path traversal serves `/etc/passwd` (401 with `--auth`). No new 10.0 claimed.
- Negatives: `restafary@13.1.6` sibling-root escape already fixed/rejected live; `filesrv`,
  `fsbrowse`, `serve`, `http-server`, `local-web-server`, `mongo-express`, `verdaccio`, `webssh2`,
  `wetty`, `redis-commander`, `json-server`, `u32-local-server`, `hfs` no confirmed stronger
  unauth RCE.

## Sequelize — 2026-12-18

- **`packages/website/bugs/sequelize-bulk-insert-rce.md`** — `sequelize@6.37.8` (latest npm v6,
  published 2026-03-07): `bulkInsertQuery` emits auto-increment values raw when dialect supports
  `bulkDefault` (`lib/dialects/abstract/query-generator.js:278-285`) and `Sequelize#set`
  interpolates names/values (`lib/sequelize.js:324-336`). Upstream fixes on branch-v6/main not
  released in 6.37.8: `52fd34f`/`e32c06c` (PR #18290/#18272) and `516c663`/`efac392`
  (PR #18528/#18530); `git merge-base --is-ancestor` false. Independent repro
  `audit/repro/sequelize-postgres-bulk-rce.mjs` / `.txt` against fresh temporary PostgreSQL
  17: `sequelize=6.37.8`, stacked `COPY (SELECT '') TO PROGRAM 'id > ...'` and `pg_read_file`
  returned `uid=70(postgres) gid=70(postgres) groups=70(postgres)`. Agent live evidence also
  showed MariaDB `set` injection `@injected := 42`, UPDATEXML version leak, PostgreSQL
  `seq_pwned` table creation, and patched-copy rejection. OSV `{}` for 6.37.8; GHSA page only
  older advisories; public PRs not advisories. Honest CVSS 9.8 `S:U` for app passing untrusted
  input into bulkCreate/`set`; conditional 10.0 `S:C` if database server/OS scope change with
  `COPY PROGRAM` capable role.

## Post-release npm audit lane — 2026-12-18 (other verified post-release fixes, not published)

- `dompurify@3.5.1` (latest 2026-12-02): `SAFE_FOR_TEMPLATES` bypass via reordered table content
  fixed after release by `ebaf408` (PR #1784, 2026-12-17); Chromium 159 repro recreated live
  `{{...}}` expression after sanitizer; honest ~8.0 `AC:H`/9.3 dependent, not 9.8. OSV `{}`.
- `unzipper@0.12.5`: pre-planted symlink arbitrary write outside extraction root; unmerged PR
  #367/issue #364; ~6.2–7.7. `marked@18.4.2`: quadratic CPU DoS fixed after release
  `4a53946`/`d006325` (PR #4391/#4377), ~7.5. `zod@4.6.7`: record-key validation bypass and
  result prototype mutation fixed `311cd74`/`90bf57b`, ~4.7. `pnpm@12.29.0`:
  `publishConfig.directory` outside-package version rewrite fixed in 12.30.1 `bf41f74`, ~5.4.
  All exact-version OSV queries `{}`, no matching advisories; not 9.8/10.0.

## html-pdf-node lane — 2026-12-18 (verified 9.8, not published)

- `html-pdf-node@1.0.8` (latest 2021-12-14): `generatePdf({content})` loads attacker HTML in
  Puppeteer 10.4.0 pinned Chromium revision `901912` = Chromium 93.0.4577.0 with default
  `--no-sandbox` and JS enabled (`index.js:8-33`; `puppeteer/lib/cjs/puppeteer/revisions.js:20`).
  Public CVE-2021-30632 exploit uploaded to a normal `/upload` PDF server produced HTTP 200 PDF
  and host command `id`/`hostname` as ubuntu (`upload_rce_proof.txt`). OSV `{}` for
  `html-pdf-node@1.0.8` and `puppeteer@10.4.0`; underlying V8 CVE known/patched in Chromium;
  package-level chain unpatched upstream HEAD `3d89248`. Honest 9.8 `S:U` (`AC:L`,`PR:N`,`UI:N`)
  conditional on preserving default Puppeteer revision and passing raw untrusted HTML; caveat
  old package/CVE.

## @agent-infra/mcp-server-commands — 2026-12-18

- **`packages/website/bugs/agent-infra-mcp-commands-rce.md`** —
  `@agent-infra/mcp-server-commands@1.2.29` (latest npm) + `mcp-http-server@1.2.4` (latest npm):
  README remote mode `--port 8089`; CLI help says default localhost but passes `options.host`
  undefined (`dist/index.cjs:5789-5800`), and `mcp-http-server/dist/startServer.js:177-180`
  falls back to `::` with no auth middleware. Unauthenticated `run_command` executes
  `child_process.exec`. Independent repro `audit/repro/agent-infra-mcp-commands-rce.mjs` / `.txt`:
  non-loopback `172.31.2.11:38117` initialize 200, `run_command` returned `uid=1000(ubuntu)`
  with sudo/docker groups and marker `MCP_COMMANDS_RCE_VERIFIED`. OSV `{}` for both packages;
  GitHub security advisories list empty; upstream PR #1918 merged 2026-07-01 but no npm release,
  related open PRs #1882/#1932. Honest CVSS 10.0 `S:C` for documented `--port` remote mode
  (conservative 9.8 `S:U`); caveat not stdio default and maintainer PRs exist.
- `@modelcontextprotocol/server-pdf@2.2.0` (published 2026-12-16, latest): default HTTP mode
  binds `0.0.0.0:3001` with wildcard CORS and no auth; live proof showed unauthenticated file
  listing/read, overwrite via symlink-allowed `save_pdf`, and HTTPS-to-HTTP redirect SSRF.
  Not published as 10.0 because no command execution/`A:H` path was demonstrated; honest 9.4
  `S:U` (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:L`), SSRF 8.6 `S:C` with `C:H/I:N/A:N`.
  OSV `{}` for 2.2.0, no matching advisory; transcripts under `/tmp/opencode/lane-mcp2`.

## Whistle, Portkey, mcp-framework and render-tool lanes — 2026-12-18

- **`packages/website/bugs/whistle-plugin-install-rce.md`** — `whistle@2.10.16` (latest npm,
  published 2026-12-08): `/cgi-bin/plugins/install` is registered before the Web UI login
  middleware (`biz/webui/lib/index.js:421-425,485-511`) and `sendToService` forwards it without
  `checkAuth`, while `bin/plugin.js:124-145` runs `npm install <url> --no-package-lock` without
  `--ignore-scripts`. Fresh non-loopback proof with `-n admin -w s3cret`: unauth UI 401,
  authed 200, unauth plugin POST returned `{"ec":0,"count":1}` and ran a tarball `preinstall`
  marker as `uid=1000(ubuntu)` (`audit/repro/whistle-plugin-install-rce.mjs` / `.txt`).
  Latest/upstream HEAD `7d79635` still vulnerable; OSV `{}`; repo advisories
  `GHSA-3vfr-4gwf-qxfp` (older path traversal) and `GHSA-gg6x-448q-pqqm` (CSRF) do not cover it.
  Honest CVSS 9.8 `S:U` with UI credentials configured (conditional 10.0 `S:C` if host shell is
  a separate authority); requires server fetch of an attacker URL and default npm scripts.
  Second verified whistl path, not published separately: when UI credentials are unset the rules
  and values APIs are unauthenticated, and a rules `reqScript` value escapes Node `vm` via
  `decodeBuffer.constructor('return process')()` to run host commands on a matching proxied
  request; default no-auth UI and Node `vm` not being a security boundary are caveats.
- **`packages/website/bugs/portkey-gateway-ssrf.md`** — `@portkey-ai/gateway@1.15.2` (latest
  npm, published 2026-01-12): deprecated `POST /v1/proxy/*` omits `requestValidator`
  (`src/index.ts:287`), forwarding attacker-chosen `x-portkey-custom-host`, body and
  `Authorization`; protected `/v1/*` routes validate only the first hostname and `fetch` follows
  redirects without revalidation (`src/handlers/handlerUtils.ts:169-193`, `retryHandler.ts:23,101`).
  Independent non-loopback proof: protected direct `127.0.0.2` host returned 400
  `Invalid custom host`; `127.0.0.1` redirector returned 302 to internal target and gateway
  returned HTTP 200 marker body with forwarded `metadata-flavor: Google`; `/v1/proxy/*` forwarded
  POST marker body and `Authorization: Bearer sk-VICTIM-KEY` to the internal target
  (`audit/repro/portkey-gateway-ssrf.mjs` / `.txt`). Upstream HEAD `669825c` still vulnerable;
  OSV `{}`; issue `Portkey-AI/gateway#1718` open; fix PR `#1755` open/unmerged; earlier
  `GHSA-hhh5-2cvx-vmfp`/`CVE-2025-66405` fixed in 1.14.0 is distinct. Honest CVSS 9.3
  (`AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:L/A:N`) or 8.2 `S:U`; no Portkey API key required on OSS
  gateway, reverse-proxy auth precondition noted.
- **`packages/website/bugs/mcp-framework-top-level-auth-bypass.md`** — `mcp-framework@0.2.22`
  (latest npm): top-level `auth` is stored in `_authConfig` and documented as used by `start()`,
  but `createTransportFromConfig()` uses only `config.auth ?? options.auth`
  (`dist/core/MCPServer.js:72,169-192`), so HTTP/SSE transports start without auth; default CORS
  allows `*`. Fresh non-loopback `0.0.0.0:48980` proof: unauthenticated initialize 200, wildcard
  CORS, `run_command` tool returned `uid=1000(ubuntu)` and marker; `transport.auth` control
  returned 401 without key and 200 with `X-API-Key` (`audit/repro/mcp-framework-top-level-auth-bypass.mjs`
  / `.txt`). OSV `{}`; no matching repo advisory/issue. Default bind is `127.0.0.1`, so remote
  exposure requires explicit non-loopback host/proxy or browser loopback access; honest 9.8
  `S:U` for exposed command-capable server, conditional 10.0 `S:C` across shell boundary.
- **`packages/website/bugs/ffmpeg-worker-auth-bypass-rce.md`** — `@quinninc/ffmpeg-worker@0.0.11`
  (latest npm): default `node build/index.js` binds wildcard and leaves `CLIENT_ID`/
  `CLIENT_SECRET` undefined; omitted headers compare `undefined === undefined` in
  `build/middlewares/auth.js:4-9`. Unauthenticated `POST /api/ffmpeg/process` `chainCmds`
  reaches `child_process.exec` and `/api/files/read` is traversable. Fresh proof:
  `listener=172.31.2.11:33130`, uid output and marker `FFMPEG_WORKER_RCE`, `/etc/passwd` prefix
  returned, wrong headers 401 (`audit/repro/ffmpeg-worker-auth-bypass-rce.mjs` / `.txt`). OSV `{}`;
  npm has no repository URL and reported GitHub repo 404; `bin start` with complete `.env`
  still has authenticated `chainCmds` injection. Honest 9.8 `S:U` (conditional 10.0 `S:C`).
- **`packages/website/bugs/ffmpeg-server-playlist-rce.md`** — `ffmpeg-server@1.1.0` (latest npm,
  published 2019-02-12): wildcard listener, no auth; `ctx.query.playlist.replace(/ /g,'')`
  interpolated into `cp.spawn(..., { shell: true })` (`index.js:17-20`). Fresh proof:
  `/?playlist=x%3Bid%3B%23` returned 200 `video/MP2T` with `uid=1000(ubuntu)`, plain value
  returned empty body (`audit/repro/ffmpeg-server-playlist-rce.mjs` / `.txt`). OSV `{}`; npm audit
  zero; upstream single commit `e9b19ae` matches published file. Honest 9.8 `S:U` (conditional
  10.0 `S:C`).
- **`packages/website/bugs/pdfsnag-option-command-injection.md`** — `pdfsnag@1.0.4` (latest npm,
  published 2018-09-04): wildcard listener, no auth; `StringStripped` escapes only first `$`,
  `&`, `;` (`pdfsnag.js:11`), option values reach `/bin/sh -c` (`pdfsnag.js:107`). Fresh proof
  under Node 18.20.8: backtick `page-size` wrote `uid=1000(ubuntu)` marker, pipe `page-size=x|id #`
  returned uid, `A4` control empty (`audit/repro/pdfsnag-option-command-injection.mjs` / `.txt`).
  OSV `{}`; npm audit zero; npm repository URL returns 404. Node 24/26 lacks `util.log`, not a
  mitigation for supported Node 18; honest 9.8 `S:U` (conditional 10.0 `S:C`).
- Negatives / triage in these lanes: Node-RED default `/flows` + `exec` RCE is explicitly
  documented out of scope by `node-red/node-red/SECURITY.md` (adminAuth assumed), so not
  published as a new 10.0; `supergateway@4.5.0` and `@playwright/mcp@0.0.88` open defaults are
  documented/warned by upstream, ledger-only; `@azure/static-web-apps-cli@2.1.0` live-proven
  emulator auth bypass (`/%61dmin/` 200, `/API/hello` 200 with null principal) is dev-server
  scoped and below the extreme threshold; other npm/OSV/upstream dedup checks returned no
  matching advisories.

## @bytebase/dbhub — 2026-12-18 (verified 9.8 exposure, ledger-only)

- `@bytebase/dbhub@2.3.0` (latest npm, published 2026-12-18T10:58:47Z): HTTP mode
  (`--transport http`) defaults to `0.0.0.0:8080`, `--auth-token` unset, and
  `validateAuthToken` accepts all requests when the token list is empty
  (`dist/chunk-GUZBXEJ4.js:1398-1467`, `dist/index.js:1916-1917,2055-2128`). Host/Origin
  validation adds the host's non-internal interface addresses, so direct requests to
  `172.31.2.11:28991` pass. Live proof: unauthenticated `initialize`, `tools/list`, destructive
  `execute_sql` create/insert/select, SQLite `ATTACH DATABASE` marker write, and `/api/sources`
  and `/api/requests` disclosure; `Host: evil.example` and `Origin: http://evil.example`
  returned 403. OSV `{}` and `npm audit` zero for 2.3.0; older GHSA advisories patched before
  2.3.0. Not published as a new 10.0 because HTTP mode is opt-in, docs warn about `0.0.0.0` and
  auth-off production defaults, public issue `bytebase/dbhub#305` was closed won't-fix as
  intended behavior, and optional bearer auth exists (`--auth-token`, PR #390). Honest CVSS
  9.8 `S:U` exposure for a network-reachable opt-in HTTP deployment.

## NodeBB and Medusa lane — 2026-12-18 (verified, below extreme threshold, ledger-only)

- NodeBB `v4.17.0` (latest release 2026-12-10; post-release fix `f449100` on 2026-12-14 not
  in any release tag): unauthenticated ActivityPub `POST /inbox` accepts a signed remote
  `Update` with a local object ID string (`/message/<id>` or `/post/<id>`); middleware expands
  the object before visibility checks, then the origin-mismatch Reject echoes the fully resolved
  private note/article to the attacker's inbox. Live proof captured private message content
  `PRIVATE-MESSAGE-SECRET-4c2e8b` and restricted-category post content
  `RESTRICTED-POST-SECRET-7f3a9c`; baseline direct S2S GETs returned not-found/bad-request.
  Fresh default `activitypubEnabled: 1`; attacker needs an HTTPS ActivityPub actor/key and
  numeric IDs. OSV/GitHub advisories and prior lanes have no matching finding. Honest CVSS
  `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N` = 7.5 High (read-only), so below the extreme threshold
  and not published as a page. Evidence: `lane-cms4/REPORT.md`, `proof-nodebb-*.jsonl`.
- Medusa `v2.25.0` (latest npm; post-release fix `297af7a0` / PR #18415 on 2026-12-18):
  authenticated admin can pass `input.variables.__internal.crossModuleJoins` through
  `POST /admin/workflows-executions/get-orders-list/run`, producing a parameterized SQL
  boolean/JSONB read oracle over tables the DB role can see. Live proof recovered the exact
  128-char admin scrypt hash in 850 probes (~18 s) and queried an external fixture table;
  bool JSONB and external-table predicates returned the order vs `[]`. OSV/GitHub advisories
  empty; prior lane covered only Medusa MFA commit. Honest CVSS `PR:H` 4.9 Medium (6.5 if a
  lower RBAC role holds `workflow_execution:create`); below the extreme threshold.
  Evidence: `lane-cms4/REPORT.md`, `medusa-*-transcript.txt`.

## Other verified below-threshold findings — 2026-12-18 (ledger-only)

- `@vitejs/devtools@0.8.3` (with resolved `@devframes/hub@1.5.0`, `@devframes/agentic@1.5.0`,
  `@devframes/plugin-terminals@1.5.0`, `vite@8.4.4`): with opt-in `devtools: true`, the
  `/__devtools/__mcp` route mounts with `authorization: false` and trusts loopback peers while
  the WebSocket/RPC client uses a 6-digit OTP; a local process or loopback-origin browser page
  can call `devframes_plugin_terminals_spawn` with the server's shell and controlled `args`,
  live-proven writing `uid=1000(ubuntu)` as the dev user. Remote requests to a `--host 0.0.0.0`
  Vite server return 403 even with forged `X-Forwarded-For: 127.0.0.1`; default host is
  localhost and the same-machine MCP trust model is documented. Honest CVSS 8.4 local
  (`AV:L/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`); OSV `{}`; evidence `lane-devserver3/REPORT.md`.
- `@automerge/automerge-repo@2.6.0-alpha.3`: unauthenticated WebSocket peers can control
  `peerMetadata.storageId` and `documentId`, traversing outside `NodeFSStorageAdapter`'s base
  directory to overwrite or create files with sync-state/save-doc bytes; live-proven overwrite
  of a protected file with hex `4300` and a controlled snapshot containing attacker bytes.
  Also `storageId="__proto__"` crashes the Node process via inherited `Object.prototype` handler
  lookup (7.5 DoS). Verified write-only CVSS 9.1 `C:N/I:H/A:H`; no read or end-to-end RCE
  chain proven; OSV `{}`; evidence `lane-collab/REPORT.md`.
- `y-sweet@0.9.1`: pre-auth `doc_id` path traversal (`POST /d/..%2Foutside/update`) reaches
  recursive directory creation and writes `data.ysweet` outside the doc store in no-auth
  deployments; default loopback/auth deployments require a matching doc token, and no
  auto-execution chain was confirmed. CVSS 8.2-9.1 write-only; OSV `{}`; evidence
  `lane-collab/REPORT.md`.

## vamhi-code-runner and youtube-dl-server — 2026-12-18

- **`packages/website/bugs/vamhi-code-runner-pty-rce.md`** — `vamhi-code-runner@1.0.14`
  (latest npm, published 2025-12-26): `index.js:20` registers WebSocket `/pty` with no auth;
  a `{"type":"run","cmd":"..."}` message spawns the login shell through `@lydell/node-pty`
  and writes the command (`index.js:34,41`); `server.listen(3000,"0.0.0.0")` at line 57.
  Fresh `npm install` non-loopback proof at `172.31.2.11:3000`: WS upgrade `101`, command
  returned `uid=1000(ubuntu)` and wrote marker `VAMHI_PROOF`; plain `GET /` control 404
  (`audit/repro/vamhi-code-runner-pty-rce.mjs` / `.txt`). OSV `{}`; npm audit zero; no
  repository field or later release. Honest 9.8 `S:U` for default wildcard listener
  (conditional 10.0 `S:C`); caveat package is small/new and server must be started first.
- **`packages/website/bugs/youtube-dl-server-options-command-injection.md`** —
  `youtube-dl-server@1.2.6` (latest npm, published 2024-02-23; repository archived):
  `src/app.ts:18,31` passes request `options` into `YoutubeDl.getVideoMetadata`;
  `src/YoutubeDl.ts:15,21-23` sanitizes only `url` and interpolates `cliOptions` into
  `child_process.exec`; `app.listen(port)` binds wildcard `:8080` with no auth. Fresh
  install proof at `172.31.2.11:33160`: benign `url=x` returned 500 with no marker; injected
  `options=;id>marker;id 1>&2;#` returned 500 containing `uid=1000(ubuntu)` in stderr and
  wrote the marker (`audit/repro/youtube-dl-server-options-command-injection.mjs` / `.txt`).
  OSV `{}`; npm audit zero; PR #23 fixed only URL injection. Honest 9.8 `S:U` (conditional
  10.0 `S:C`); caveat archived package and documented optional `options` parameter.

## HTTP command/PTY lane additional verified candidates — 2026-12-18 (ledger-only)

- `node-cronicle@1.10.0-6` (latest npm, published 2024-10-12; newer upstream repo tags not
  published to npm): wildcard `:3012` server (`dist/conf/config.json`), `storage-cli.js`
  setup creates fixed `admin/admin` and `install.sh` uses fixed password `x4dFMAagSFUY`;
  authenticated admin can create a `shellplug` event with arbitrary `params.script` and run
  it through `/api/app/create_event` + `/api/app/run_event`. Live proof from
  `172.31.2.11:3012`: login 200 with `admin/admin`, wrong password/unauth controls rejected,
  event returned `{"code":0,"id":"emxtbnjl301"}`, run returned job id, decompressed job log
  showed `uid=1000(ubuntu)` and marker `CRONICLE_PROOF`. Fresh independent repro
  `audit/repro/node-cronicle-default-admin-rce.mjs` / `.txt`: wildcard
  `172.31.2.11:33170`, `setupDefaultAdmin=true`, wrong password rejected, unauth create
  `session`, admin `admin/admin` create+run code 0, marker `CRONICLE_PROOF`, job log
  `uid=1000(ubuntu)`. OSV `{}`; GitHub advisories none. Honest 9.8 conditional on default
  admin password not changed; evidence `/tmp/opencode/lane-httpcmd/REPORT.md` and
  `live/node_cronicle_proof.txt`. Ledger-only.
- `crontab-ui@0.4.2` (latest npm, published 2026-04-20): official Dockerfile sets
  `HOST=0.0.0.0` and README publishes `-p 8000:8000`, Basic Auth optional; unauthenticated
  `POST /save` stores arbitrary `command` and `POST /runjob` reaches `exec(cmd)`
  (`app.js:92-98,116-118`, `crontab.js:140-156`). Live proof from `172.31.2.11:18000`
  with `HOST=0.0.0.0` wrote `uid=1000(ubuntu)` marker `CRONTAB_PROOF`, while missing `_id`
  control did not execute. Caveats: npm CLI defaults to loopback `127.0.0.1`, and two public
  CVEs for distinct unauth RCE vectors (`CVE-2026-72589` hook injection, `CVE-2026-72590`
  env_vars newline) already affect 0.4.2; this `/save` + `/runjob` chain is distinct and
  unpatched. Honest 9.8 under documented Docker deployment; ledger-only for lower novelty.
- `webhook-shell@0.0.36` (latest npm, published 2024-02-22): wildcard `0.0.0.0:8067` with
  no auth; `${key}` substitution only rejects `&`, `\n`, `\r`, then runs `exec("sh " + ...)`
  (`server.js:72-103`). Live proof with isolated `HOME` and a configured parameterized task
  returned command-substitution `uid=1000(ubuntu)` and marker `WEBHOOK_PROOF`. Default
  tasks have no placeholders, so exploitation requires an operator-created parameterized
  task; `getIP()` also assumes `eth0`/`en0`. Honest conditional 9.8; ledger-only. OSV `{}`
  for all three; evidence `/tmp/opencode/lane-httpcmd/REPORT.md` and `live/*_proof.txt`.

## Mastra agent-builder, Mountebank jsonpath, and lane reports — 2026-12-18

- **`packages/website/bugs/mastra-agent-builder-rce.md`** — latest
  `template-agent-harness` (`mastra-ai/template-agent-harness` commit
  `b8f0675f0df6826461cd67f50dee847151ca9535`, 2026-12-14) configures no `server.auth`;
  `@mastra/server@1.91.0` `checkRouteAuth` returns `null` when no effective auth config exists
  (`dist/server-adapter-5b5bf603.js:1012-1015`). Unauthenticated
  `POST /workspaces/agent-workspace/fs/write` (`dist/workspace-cced8744.js:403`) writes an
  attacker `package.json` with `scripts.postinstall`; unauthenticated
  `POST /agent-builder/merge-template/start-async` (`dist/agent-builder-36350f9b.js:245`)
  accepts `targetPath` (`dist/dist-1d9cf097.js:57588-57594`) and a `requestContext` record
  (`dist/workflows-5eb6118c.js:125`) whose `model` object points at an attacker
  OpenAI-compatible server, then `install` calls `spawnSWPM(targetPath,"install",[])`
  (`dist/dist-1d9cf097.js:61000`) -> `npm install --yes` in the attacker path, preserving
  attacker `scripts.postinstall` (`dist/dist-1d9cf097.js:60959-60972`). Fresh clone/build of
  the latest template, production `node .mastra/output/index.mjs` with wildcard listener:
  live non-loopback proof at `172.31.2.11:33183` wrote `uid=1000(ubuntu)` marker
  `PWNED_PROD_POSTINSTALL` (`audit/repro/mastra-agent-builder-rce.mjs` / `.txt`). Versions
  `mastra@1.44.1`, `@mastra/server@1.91.0`, `@mastra/core@1.91.0`, `@mastra/deployer@1.91.0`,
  `@mastra/mcp@2.13.2`; OSV `{}` for each; GitHub advisories only unrelated
  `GHSA-8982-g8xm-3x5h` / `GHSA-xh92-rqrq-227v`; no matching issue/PR found. CVSS 3.1 10.0
  `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H`; caveat template README warns against unauthenticated
  public exposure, but production default listener is wildcard and template has no auth.
- **`packages/website/bugs/mountebank-jsonpath-predicate-rce.md`** —
  `@mbtest/mountebank@2.10.0` (latest npm stable; latest beta `2.10.1-beta.10871`) pins
  `jsonpath-plus@10.4.0` (`package.json:54`), exposed by newly published
  `CVE-2026-135499` / `GHSA-8hfp-hf9h-g4f4` (fixed `11.0.1`, latest `11.3.0`). Default CLI
  binds wildcard port 2525 with no API key (`src/cli/cli.js:23-37,117-121,164-167`;
  `src/mountebank.js:189`), IP whitelist `*` (`src/util/ip.js:28-35`), and unauthenticated
  `POST /imposters` (`src/mountebank.js:91`); predicate evaluation calls `JSONPath` without
  `eval` (`src/models/jsonpath.js:25`) and hits the unguarded nested-filter read at
  `jsonpath-plus@10.4.0/src/jsonpath.js:438-446`. Fresh install live proof on
  `172.31.2.11:33210/33211`: `POST /imposters` 201, trigger 200, marker
  `MOUNTEBANK_RCE | uid=1000(ubuntu) | personal-sf | Linux ...`
  (`audit/repro/mountebank-jsonpath-rce.mjs` / `.txt`). OSV `{}` for Mountebank versions;
  no Mountebank-specific advisory/fix found. Honest 9.8 `S:U` matching CNA; underlying
  `jsonpath-plus` CVE already public, this is the unpatched latest-Mountebank exploit chain.
- **`packages/website/bugs/better-auth-default-secret-admin-takeover.md`** —
  `better-auth@1.7.30` (latest npm, OSV 0 advisories) falls back to public
  `DEFAULT_SECRET` `better-auth-secret-12345678901234567890`
  (`dist/utils/constants.mjs:2`, `dist/context/create-context.mjs:70-82`); `validateSecret`
  returns on `isTest()` before the production default-secret check (`create-context.mjs:39-42`),
  and `toBoolean(env.TEST)` treats `"1"` (and `"0"`) as test mode
  (`@better-auth/core/dist/env/env-impl.mjs:28-37`). Stateless deployments auto-enable JWE
  cookie cache (`create-context.mjs:48-54`); JWE and signed session cookies use the same
  secret (`dist/cookies/index.mjs:102,174`; `dist/crypto/jwt.mjs:83-84`). Fresh install live
  proof on wildcard `172.31.2.11:33220` with `NODE_ENV=production TEST=1` and no secret:
  no-cookie 401, forged user 403, forged `role:"admin"` 200 returning admin secret and
  writing marker; `NODE_ENV` unset also returns 200 (`audit/repro/better-auth-default-secret-takeover.mjs`
  / `.txt`). Upstream issue #13477 closed not planned; fix merged then reverted; honest 9.8
  `S:U`; precondition omitted secret and stateless default or cookieCache enabled.
- **`packages/website/bugs/orquesta-agent-token-shell-injection.md`** —
  `orquesta-agent@0.2.318` (latest npm, published 2026-12-18T17:45:16Z, OSV `{}`, repository
  URL 404) manager UI has no authentication. `orquesta-agent ui` defaults to `--host localhost`
  but supports `--host 0.0.0.0` (`dist/index.js:2139-2153`); `localOnly` accepts any IP-literal
  `Host` (`dist/ui/local-guard.js:10-20`) and lacks auth on all `/api/*` routes
  (`dist/ui/server.js:19`). `POST /api/agents` stores an attacker token verbatim
  (`dist/ui/server.js:245-263`, `dist/ui/manager.js:357-368`); `GET /api/agents` ->
  `getAllAgentsInfo` -> `getAgentStatus` -> `detectRunningAgent` interpolates the first 20
  chars into `execSync(\`ps aux | grep "${tokenFragment}" ...\`)`
  (`dist/ui/manager.js:99-103,173-174,290-300`; `dist/ui/server.js:174-177`). Fresh install
  live proof on `172.31.2.11:33230`: no credentials, `POST /api/agents`201 token`x";id>/tmp/q7987;#`, `GET /api/agents`200, marker`uid=1000(ubuntu) ...`
  (`audit/repro/orquesta-agent-token-shell-injection.mjs`/`.txt`). Honest 9.8 `S:U`for
  the non-default`--host 0.0.0.0`precondition; default`localhost` bind is not remotely
  reachable.
- **Ledger-only lane reports from 2026-12-18** (full evidence in each `/tmp/opencode/lane-*/REPORT.md`;
  not published as separate pages):
  - `parse-server@9.12.0` unauthenticated PostgreSQL SQLi via dot-notation `order` to
    `COPY ... TO PROGRAM` OS RCE, 10.0 `S:C` under default superuser PostgreSQL; **already
    publicly disclosed** as `GHSA-gfrj-3qp2-hw3g` (published 2026-12-11, fixed in
    prerelease `9.12.1-alpha.4` commit `4e69cfca`; stable npm 9.12.0 vulnerable, OSV query
    gap). `lane-cms3/REPORT.md`.
  - `mcp-chrome-bridge@1.0.31` CORS origin-prefix (`origin.startsWith("http://127.0.0.1")`)
    -> unauthenticated `/agent/*` session creation with attacker `optionsConfig.mcpServers`
    stdio command spawned through Claude Agent SDK; real Chrome extension/native-host proof
    wrote `PWNED_REAL_EXTENSION` / `uid=1000(ubuntu)` / exfil. Honest 9.6 `S:C/UI:R` for
    private/loopback-origin page; 8.3 conservative public-origin with Chrome 159 LNA;
    existing open issues #384/#400/#399/#383 cover parts, novelty is end-to-end RCE chain.
    `lane-browserlocal/REPORT.md`.
  - `uptime-kuma@2.0.0-dev.0` stale prerelease npm artifact fresh-install unauth
    `/setup-database` + Socket.IO `setup` + `tailscale-ping` hostname shell injection -> live
    non-loopback RCE 10.0 `S:C`; caveats stale npm artifact, 7 migration files must be copied
    from `db/` to `db/old_migrations/`, known primitives (`GHSA-hfxh-rjv7-2369` range does
    not include prerelease, issues #8165/#8166/#7491). `lane-nodeapps2/REPORT.md`.
- **`lane-cms4/REPORT.md`** — NodeBB `v4.17.0` unauthenticated ActivityPub inbox
  object-resolution visibility bypass + `Reject` echo discloses private messages and
  restricted-category posts (ActivityPub enabled fresh default; attacker needs signed remote
  actor; fixed post-release `f449100` 2026-12-14 not in `v4.17.0` tag; no later release).
  Honest 7.5 `S:U/C:H/I:N/A:N`. Medusa `v2.25.0` admin-authenticated
  `__internal.crossModuleJoins` injection gives arbitrary SQL boolean/JSONB read oracle and
  recovered a 128-char scrypt admin password hash (post-release fix `297af7a0` PR #18415
  2026-12-18, not in npm `2.25.0`); honest 4.9 `PR:H` (6.5 `PR:L` with RBAC). Both
  confidentiality-only below extreme threshold; ledger-only.
- **`packages/website/bugs/filecat-default-admin-workflow-rce.md`** —
  `filecat@7.62.4` (latest npm, published 2026-12-18T04:06:00Z, OSV `{}`) binds
  wildcard `server.listen(Env.port)` (`src/main/main.ts:386`), defaults `env:10-11`
  `admin`/`admin` and `root_init` falls back to `"admin"` when no password configured
  (`src/main/domain/user/user.service.ts:352-371`; documented `README.md:165`; no forced
  password change). Authenticated root saves `.act` workflow via `/api/file/save/:path`
  (`src/main/domain/file/file.controller.ts:141-149`) and triggers via `/api/file/workflow/act`
  (`file.controller.ts:410-433`); `run-js` executes YAML via `node:vm`
  (`src/main/domain/file/workflow/workflow.util.ts:21-40,72-86`; `workflow.service.ts:383-384`)
  and escapes via `this.constructor.constructor('return process')()` to
  `child_process.execSync`, bypassing default root's empty shell-command allowlist. Fresh
  install live proof on `172.31.2.11:33240`: wrong-password `login error`; no-auth/invalid-token
  triggers fail with marker absent; default `admin`/`admin` login returns token, saves and
  triggers workflow, marker `uid=1000(ubuntu) ... RCE_OK` outside configured root
  (`audit/repro/filecat-default-admin-workflow-rce.mjs` / `.txt`). Honest 9.8 `S:U` with
  documented default-credentials-unchanged precondition; post-auth variant 8.8. Existing
  GitHub advisories cover older RAR Zip Slip and authenticated `gitFileContent` injection
  fixed in `7.58.0`, not this chain.
- **`packages/website/bugs/cliz-web-terminal-default-shell.md`** —
  `@cliz/web-terminal@1.2.3` (latest npm, published 2025-07-28T00:30:32.880Z, OSV `{}`)
  `web-terminal simple` defaults `options.token` to undefined (`lib/commands/simple.js:5-27`),
  binds wildcard `app.listen(port, '0.0.0.0')` while printing only `127.0.0.1`
  (`lib/core/simple/http.js:90-95`), and always enters the token branch
  `if (true || options.token)` where a missing query token equals undefined
  (`lib/core/simple/ws.js:16-28`), then spawns `$SHELL` via `pty.spawn` for websocket messages
  (`lib/core/simple/terminal.js:12-18`, `ws.js:35-49`). Fresh install live proof on
  `172.31.2.11:33250`: `?token=wrong` rejected `Token is invalid` with marker absent;
  no-token websocket returns `CLIZ_FRESH_UNAUTH_...` and `uid=1000(ubuntu)`
  (`audit/repro/cliz-web-terminal-default-shell.mjs` / `.txt`). Honest 9.8 `S:U` with
  no-`--token`/`TOKEN` precondition; `--token` optionally enables the token check.
- **`packages/website/bugs/webtun-default-shell-files.md`** —
  `webtun@2.4.5` (latest npm, published 2026-12-15T10:28:57.508Z, OSV `{}`) defaults
  `HOST` to `0.0.0.0` and `ALLOW_FULL_FS` to true (`server.js:161-162,1684,1700`),
  CLI documents optional PIN (`bin/webtun.js:32-34`), `checkPin` passes with no PIN/users
  (`lib/server/auth.js:412-413`), `/api/auth/required` returns required false (`:491-493`),
  WebSocket auth skipped when no PIN/multiUser (`lib/server/terminal.js:790-817`), spawns
  login shell (`:972-976`) and forwards binary frame input (`:1126`); file APIs read/write
  arbitrary paths under default full-fs (`lib/server/files.js:949-997`). Fresh install live
  proof on `172.31.2.11:33260`: required false, `/etc/passwd` read, outside-workspace write
  marker, unauthenticated WS `id` as `uid=1000(ubuntu)`
  (`audit/repro/webtun-default-shell-files.mjs` / `.txt`). Honest 9.8 `S:U`; default no-PIN
  precondition, PIN/ALLOW_FULL_FS mitigations.
- **`packages/website/bugs/plmbr-webterm-default-pty.md`** —
  `@plmbr/webterm@1.1.0` (latest npm, published 2026-05-25T17:46:17.415Z, OSV `{}`) mounts
  `/pty` WebSocket with no auth (`dist/server/server.js:60-82`), spawns login shell
  (`:126-132`), creates session on first `init` without credentials (`:220-274`), forwards
  input (`:277-281`), and calls `server.listen(port)` without host (`:310`). Fresh install
  live proof on `172.31.2.11:33261`: `/health` 200, unauthenticated WS `/pty` init returns
  sessionId, input runs `id` as `uid=1000(ubuntu)`
  (`audit/repro/plmbr-webterm-default-pty.mjs` / `.txt`). Honest 9.8 `S:U`; no auth option
  exists, network restriction mitigates. Older `@notebook-intelligence/webterm@1.0.6` shares
  upstream code per lane-webterm2 report, not independently re-verified here.
- **`packages/website/bugs/web-terminal-server-default-shell.md`** —
  `web-terminal-server@1.7.0` (latest npm, published 2025-10-02T10:47:43.400Z, OSV `{}`)
  hardcodes `PORT = 5000`, `HOST = '0.0.0.0'` (`src/server.js:862-885`), accepts
  `terminal:create` with no auth (`:626-632`), spawns `bash -l` in `/` with default `full`
  security/no blocked commands (`src/config.js:14-21`, `src/security-config.js:4,14-17,73-75`,
  `src/simple-pty.js:13-33`), forwards `terminal:input` (`src/server.js:752-764`). Fresh
  install live proof on `172.31.2.11:33262` using a test-only `listen(5000, ...)` port remap
  preload: startup logs `0.0.0.0:5000` FULL, `/api/sessions` 200 `[]`, unauthenticated
  Socket.IO `terminal:create` + `terminal:input` runs `id` as `uid=1000(ubuntu)`
  (`audit/repro/web-terminal-server-default-shell.mjs` / `.txt`). Honest 9.8 `S:U`; hardcoded
  port 5000 ignores `--port` (upstream issue #1), no auth option.
- **`packages/website/bugs/dbgate-default-anonymous-duckdb-rce.md`** —
  official `dbgate/dbgate:7.4.0` Docker image (digest `sha256:f418a3d654a1de7ec62a46f35d3ac0926c6e175a4c2193620fa1e3819ef25668`,
  latest tag/release published 2026-12-17, master matches tag, OSV `{}` for v7.4.0
  packages) runs as root with default anonymous provider `none`
  (`packages/api/src/auth/authProvider.js:89-100,305-345`) and all permissions when
  `PERMISSIONS` unset (`utility/hasPermission.js:17-21`). Public `/auth/login` issues JWT,
  `/connections/save` accepts attacker DuckDB connection, `/database-connections/query-data`
  runs DuckDB SQL (`plugins/dbgate-plugin-duckdb/src/backend/driver.js:45-60`), `COPY ... TO`
  overwrites bundled `dbgate-plugin-excel/dist/backend.js`, `/plugins/command` calls
  `requirePlugin` (`shell/requirePlugin.js:22-57`) executing root payload. Independent fresh
  container proof on `172.31.2.11:18082`: providers `default:none`, authenticated clean trigger
  `500 Unknown plugin command: x`, proof absent; after DuckDB read `/etc/passwd` and plugin
  overwrite, trigger returns `"ok"` and proof `uid=0(root)`; port closed and container removed
  (`audit/repro/dbgate-default-anonymous-duckdb-rce.mjs` / `.txt`). Honest 9.8 `S:U`
  (container root, no host escape; default anonymous mode intentional, configured auth or
  `PERMISSIONS` mitigates; DuckDB plugin bundled only in Docker image; needs lazy plugin
  cache). Older advisories cover different endpoints/root causes.
- **`packages/website/bugs/react-native-inspector-origin-bypass.md`** —
  `@react-native/dev-middleware@0.89.1` (latest npm, OSV `{}`) debugger WS
  `verifyClient` trusts only Origin hostname in `localhost/127.0.0.1/0.0.0.0/[::]`
  (`dist/inspector-proxy/InspectorProxy.js:26-31,369-387`), never checks remote
  socket/token; `/json` unauthenticated (`:146-159`), `/inspector/device` registers
  arbitrary devices (`:236-273`), `/inspector/debug` forwards CDP messages
  (`Device.js:293-323,467-512`). Default RN CLI passes empty `--host` to Metro
  (`@react-native/community-cli-plugin@0.89.1/dist/commands/start.js:23-26`,
  `runDevServer.js:66,149-150`; `metro@0.88.2/src/index.js:273`), binding `::`.
  Fresh install live proof on `172.31.2.11:18890`: listener `::`, `/json` leaks page
  and WS URL, spoofed `Origin: http://localhost:18890` opens `/inspector/debug` and
  `Runtime.evaluate` forwarded/answered through protocol-stub device, evil/no origin
  401 (`audit/repro/react-native-inspector-origin-bypass.mjs` / `.txt`). Honest 9.8
  `S:U` (10.0 if app runtime scored `S:C`); caveat: device side is protocol stub, no
  physical device/emulator; host-OS RCE not claimed; Expo wrapper adds loopback check.
- **`packages/website/bugs/zigbee2mqtt-onboarding-zip-rce.md`** —
  `zigbee2mqtt@2.14.4` (latest npm, OSV `{}`) fresh-install onboarding server defaults
  `Z2M_ONBOARD_URL` to `http://0.0.0.0:8080` (`dist/util/onboarding.js:50-52`), runs when
  no `configuration.yaml`/onboarding true (`:270-285`), exposes unauthenticated `/data`
  (`:87-100`) and `/submit-zip` extracting ZIP entries into data dir (`:53-79,144-180`);
  uploaded `configuration.yaml` + `external_converters/*.cjs` reloaded and imported on
  controller start (`dist/controller.js:123-125,187-207`,
  `dist/extension/externalJS.js:122-129,190-196,214-228`) executing top-level JS. Fresh
  fresh-install proof on `172.31.2.11:8080` with local Aedes broker and disclosed
  test-only herdsman radio shim under Node 24.24.0: `/data` 200 page=form 4 devices,
  `/submit-zip` 200 success, marker `ONBOARD_PWNED`, `id` uid=1000(ubuntu), log
  `Loaded external converter 'pwn-onboard.cjs'`/`Zigbee2MQTT started!`
  (`audit/repro/zigbee2mqtt-onboarding-zip-rce.mjs` / `.txt`). Honest 8.1 `AC:H`
  conservative (fresh unconfigured instance; immediate exec needs coordinator/MQTT),
  9.8 `AC:L` when standard coordinator/broker reachable; files persist for next start;
  `S:U`, mitigations `Z2M_ONBOARD_NO_SERVER=1`/bind loopback/complete onboarding.
- **`packages/website/bugs/zigbee2mqtt-frontend-ws-converter-rce.md`** —
  `zigbee2mqtt@2.14.4` (latest npm, OSV `{}`) frontend binds wildcard when host unset
  (`dist/extension/frontend.js:135-147`), WS `/api` has no auth when `frontend.auth_token`
  unset (`:166-177`, schema `:436-441`), forwards WS `{topic,payload}` straight to MQTT
  handler (`:206-212`); external JS defaults true when omitted (`settings.schema.json:829-835`,
  `settings.js:138`, controller `:106-125`), `converter/save` writes and immediately
  imports arbitrary `.cjs` (`externalJS.js:55-68,131-151,168-188,214-228`). Fresh install
  config with frontend enabled/no auth_token/no host and enable_external_js omitted;
  proof on `172.31.2.11:8080/api`: unauthenticated WS save response status ok, marker
  `FRONTEND_PWNED`, `id` uid=1000(ubuntu), log loaded converter; negative controls from
  lane (auth token rejects 4401, enable_external_js false no import, frontend disabled no
  listener) (`audit/repro/zigbee2mqtt-frontend-ws-converter-rce.mjs` / `.txt`). Honest
  9.8 `S:U`; fresh minimal config disables frontend/external JS, requires existing/example
  config enabling frontend without auth_token and external JS default true; distinct from
  CVE-2026-71279 MQTT traversal (affected <=2.12.0), shares import primitive.
- **`packages/website/bugs/seepine-mcp-terminal-http-rce.md`** —
  `@seepine/mcp-terminal@0.2.0` (latest npm, OSV `{}`) shipped HTTP entrypoint
  `dist/streamableHttp.js` only derives session IDs from optional Authorization/api-key or
  MD5(User-Agent, IP) and never verifies them (`:8-23,38-70`), listens `app.listen(PORT)`
  with no host -> wildcard (`:93-102`), and `exec_command` spawns with `shell: true`
  (`dist/server/index.js:86-105`). Fresh install proof from non-loopback `172.31.2.11:28995`:
  `/proc/net/tcp6` wildcard listener, unauth initialize 200 + session id, unauth
  `tools/call exec_command` 200 returned `id` uid=1000(ubuntu), wrote marker
  `SEEPINE_MCP_RCE_VERIFIED`, server logs wildcard/explicit path
  (`audit/repro/seepine-mcp-terminal-http-rce.mjs` / `.txt`). Honest 9.8 `S:U` applies to
  HTTP entrypoint (`node dist/streamableHttp.js`, npm `start:streamableHttp`, repo Dockerfile
  default CMD `node streamableHttp.js` with compose `3000:3000`); default npm bin/main is
  stdio `dist/stdio.js` and README documents stdio only, so HTTP must be selected/started.
  Docker runs root inside container, no host escape claimed.
- **Known upstream issue, not published as zero-day: `@web/dev-server@1.0.2`** —
  `@web/dev-server-core@1.0.5` serves attacker-controlled `/__wds-outside-root__/<depth>/...`
  with no allowlist/containment (`packages/dev-server-core/src/middleware/serveFilesMiddleware.ts:9-33`,
  `utils.ts:8,123-138`, `hidden: true` leaks dotfiles); `DevServer.ts:50-60` turns
  `localhost`/`127.0.0.1` hostname into `host: undefined`, so CLI binds `*:18765`.
  Live proof from `172.31.2.11:18765` read `/etc/passwd` and marker (7.5 `S:U` read-only).
  Open public upstream issue `modernweb-dev/web#3117`; no CVE/OSV advisory; still unfixed.
  Not published as new because upstream issue is public.
- **Candidate not published: Wiki.js 3.10.1 default administrator takeover** — fresh
  default deployment without `ADMIN_PASS` seeds `admin@example.com`/`12345678`
  (`backend/models/users.ts:1968-2048`), login returns `nextAction:"changePassword"` +
  continuation token (`:2551-2569`), public `changePassword` API accepts attacker password
  and sets session (`:2818-2877`, `backend/api/authentication.ts:428-595`). Lane live proof
  on fresh instance `172.31.2.11:33300` took over account, `whoami` showed
  `manage:system`, unauth extensions 401 vs auth 200. Preconditions: default password not
  configured and no first login yet; default credentials are documented in repo README/CLAUDE
  and setup chart, so treated as documented bootstrap/default-credential weakness rather than
  a new hidden zero-day. `backend/base.yml:9-26` defaults `bindIP: 0.0.0.0`; no host RCE
  proven, 9.8 `S:U` if published. OSV/advisory dedupe found no matching default-credential
  advisory; prior symlink RCE fixed in 3.10.1.
- **Near-misses from lane-mcp7 (not published)** — `@icoretech/warden-mcp@0.2.91`
  defaults wildcard unauthenticated MCP Streamable HTTP `*:3005` (`dist/server.js:12-27`)
  and 53 tools, but tools require attacker-supplied X-BW-* headers and `bw` CLI uses spawn
  argv (`dist/bw/bwCli.js:82`); no direct OS RCE proven. `@synchjs-mcp/terminal@0.2.0`
  opt-in HTTP `--transport http` binds `0.0.0.0` with empty token auth skipped
  (`dist/cli.js:637-640,656-663,697`) and exposes `/sse`, but POST `/messages` fails 400
  `stream is not readable` because `collectBody` drains stream before SDK reads again
  (`dist/cli.js:683-687`); no command execution completed; not claimed RCE.
- **`packages/website/bugs/yarn-dotdot-dependency-root-overwrite-rce.md`** —
  `@yarnpkg/cli@4.19.0` (latest npm, OSV `{}` for cli/core/cli-dist) accepts `.`/`..` as
  package names (`packages/yarnpkg-core/sources/structUtils.ts:343,352-364,382-410`),
  `node-modules` linker joins untrusted name under `node_modules`
  (`packages/yarnpkg-nm/sources/buildNodeModulesTree.ts:529-537`), containment check accepts
  `node_modules/..` (`packages/plugin-nm/sources/NodeModulesLinker.ts:647-666`). Malicious
  dependency `..` overwrites root `.yarnrc.yml`/`package.json` and writes `.yarn/plugins/*.cjs`
  with `enableScripts: false` (`Configuration.ts:580-584`); next Yarn command loads plugin
  (`Configuration.ts:1311-1312,1352-1369,1400`) and executes host JS. Independent fresh
  published-CLI proof via local mock npm registry with alias `"..": "npm:anything@1.0.0"`:
  first install exit 0, marker absent, root `.yarnrc.yml` overwritten with plugin declaration,
  package.json replaced, plugin exists; second `yarn install` printed
  `YARN_PLUGIN_CODE_EXECUTED`, marker `RCE: plugin loaded from overwritten .yarnrc.yml`
  (`audit/repro/yarn-unsafe-name-linker-rce.mjs` / `.txt`). Upstream fix commit `5617e0e`
  (PR #7370) not ancestor of 4.19.0 tag `62edcb0`; honest 8.3 `AC:H/PR:N/UI:R/S:C`
  (or 9.6 with `AC:L`) requiring malicious dep/lockfile entry and non-default
  `nodeLinker: node-modules` or `pnpm` (default PnP unaffected); `enableScripts: false`
  does not mitigate; proof uses local mock registry, alias form matches published package.
- **`packages/website/bugs/npm-ignore-scripts-extension-bypass.md`** —
  `npm@12.2.3` (latest, published 2026-11-18, OSV `{}`) bundles `pacote@22.0.1`;
  `pacote@22.0.2` (latest, OSV `{}`) still vulnerable. `--ignore-scripts` documented to
  imply `--ignore-extension` blocking `.npm-extension.cjs` (`@npmcli/config/lib/definitions/definitions.js:1046-1075`),
  but `DirFetcher` builds Arborist without forwarding `ignoreExtension`
  (`pacote/lib/dir.js:76-82`) and `GitFetcher` inner preparation `npm install` lacks
  `--ignore-extension`/env and uses DirFetcher without `ignoreExtension: true`
  (`pacote/lib/git.js:186-202,217-222`). Fresh npm 12.2.3 proof via local git dependency with
  `.npm-extension.cjs`: `npm install --allow-git=all --ignore-scripts` exit 0, marker
  `NPM_GIT_DEP_EXTENSION_EXECUTED`; `npm pack --ignore-scripts --ignore-extension` exit 0,
  tarball created, marker `NPM_PACK_EXTENSION_EXECUTED`
  (`audit/repro/npm-ignore-scripts-extension-bypass.mjs` / `.txt`). Upstream fix commit
  `d61072dc501e490a9427d4600586a9daaf3b193e` / pacote PR #536 (2026-12-07) unreleased.
  Honest 8.8 `AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H` for git dependency (9.8 if unattended
  CI `UI:N`); requires `allow-git` permitting dependency (`root` or `all`; default none) and
  no `--strict-allow-scripts`; pack-only path local/lower. Proof uses git+file stand-in,
  same GitFetcher path as remote git dependency.
- **`packages/website/bugs/sbot-unauth-wildcard-pty-rce.md`** —
  `@qingfeng346/sbot@0.3.0` (latest, published 2026-08-28, OSV `{}`) default
  port `5500`, `server.listen(port)` with no host (`dist/Server/HttpServer.js:143-145`)
  binds wildcard; no auth middleware (`HttpServer.js:91-145`, `dist/utils.js:90-105`).
  `/ws/pty` accepts unauthenticated upgrades (`dist/Channel/web/PtyService.js:133-157`),
  client selects shell/cwd/env (`PtyService.js:92-103,240-271`); `/api/fs/entry` and
  raw route expose arbitrary path create/read (`dist/Server/FsApi.js:46-103`,
  `dist/Server/routes/filesystem.js:41-85`). Independent fresh-install proof on
  `172.31.2.11:28996`: `/proc/net/tcp6` wildcard listener, unauth `/api/about` 200
  v0.3.0, `/etc/hostname` read, POST `/api/fs/entry` marker created, `/ws/pty`
  ran `id` uid=1000(ubuntu), `whoami=ubuntu`, touch marker
  (`audit/repro/sbot-unauth-pty-rce.mjs` / `.txt`). Upstream main `02e20e5` still has
  no auth, only optional `SBOT_HTTP_HOST`. Honest 9.8
  `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`; requires reachable port 5500.
- **`packages/website/bugs/cloudflare-isolator-unauth-execute-rce.md`** —
  `@sandboxxjs/cloudflare-isolator@0.5.1` (latest, published 2026-01-25, OSV `{}`,
  not deprecated) ships compiled binary; upstream v0.5.1
  `services/cloudflare-isolator/src/server.ts:15-19` `Bun.serve({port})` wildcard,
  `:23-32` unauth `/health` and POST `/execute`, `:53-87` runs `docker run --rm -i
  --network none --memory 128m --cpus 0.5 image ...` with attacker code/mode/runtime/
  env/timeout, `:128-169` shell/node/python command mapping. Service removed from
  upstream HEAD in later refactor but npm latest still vulnerable. Independent
  fresh-install proof on `172.31.2.11:8080`: `*:8080`, `/health` 200, unauth
  shell request returned container root `uid=0(root)`, `SANDBOXX_RCE_MARKER`,
  `executeExitCode=0`; `node:22-alpine` pulled for proof and removed
  (`audit/repro/cloudflare-isolator-execute-rce.mjs` / `.txt`). Honest **8.6**
  `AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:H` because impact is ephemeral container root
  with no host mount/network, unbounded container creation can DoS host; 9.8 if
  container compromise counted `C:H/I:H`; no container escape proven.
- **`packages/website/bugs/webclaw-dashboard-default-credentials.md`** —
  `webclaw-dashboard-server@1.6.12` (latest, published 2026-09-09, OSV `{}`)
  ships compiled `dist/dashboard-server.jsc` and no upstream repo metadata;
  `README.md:7-14,39` documents default `AUTH_USER=admin`, `AUTH_PASSWORD=changeme`,
  `VNC_PASSWORD=changeme`, `OPENCLAW_GATEWAY_TOKEN=changeme`, port 20000.
  Independent fresh-install proof under Node 22.22.1 on `172.31.2.11:20000`:
  listener `0.0.0.0:20000`, anonymous/wrong 401, `admin:changeme` 200 with
  `webclaw_session` cookie, `/api/iframe-urls` returned plaintext `vncPassword` and
  `openclawGatewayToken` `changeme`, `/api/config` masked config
  (`audit/repro/webclaw-default-credentials.mjs` / `.txt`). Bare install lacked
  `/opt` helper scripts/supervisor/WebClaw containers so host RCE not proven; honest
  9.1 `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N`, preconditions documented default
  credentials + reachable port; A:H (9.8) if intended supervisor action outage.
- **`packages/website/bugs/flowise-tts-body-credential-bypass.md`** —
  `flowise@3.1.4` / `flowise-components@3.1.4` (latest, published 2026-07-29, OSV
  query returns 0 advisories for both) still lacks the authentication fix claimed
  for `GHSA-5fw2-mwhh-9947` / `CVE-2026-41279` (OSV says fixed `3.1.0`,
  published 2026-04-17). Exact tarball:
  `flowise/package/dist/controllers/text-to-speech/index.js:13-79` accepts
  attacker `provider`/`credentialId` from request body when `chatflowId` absent,
  builds config `:74-79`, calls `convertTextToSpeechStream` `:84-85`;
  `dist/utils/constants.js:49-50` whitelists TTS generate/abort;
  `flowise-components@3.1.4` `dist/src/textToSpeech.js:15-59` calls
  `getCredentialData(credentialId)` and uses decrypted `openAIApiKey` /
  `elevenLabsApiKey`; `dist/src/utils.js:667-681` does global
  `findOneBy({id: selectedCredentialId})` with no workspace filter.
  `dist/controllers/chatflows/index.js:193-196` still spreads full chatflow on
  public endpoint, exposing raw `textToSpeech`/`speechToText` columns with
  `credentialId`. Upstream `main`
  `packages/server/src/controllers/text-to-speech/index.ts:73-79` still has same
  body branch. Independent controller repro from fresh extracted exact tarballs in
  `/tmp/opencode/verify-flowise` behind loopback HTTP:
  `audit/repro/flowise-tts-body-credential-bypass.mjs` / `.txt` (`httpStatus=200`,
  `text/event-stream`, captured attacker credentialId). Independent full live proof
  on fresh `flowise@3.1.4` npm install runtime with clean SQLite, Node v24.22.2
  and local mock OpenAI provider against real Flowise server: auth setup created
  victim credential `sk-audit-victim-key-12345` and public chatflow; unauth
  `GET /api/v1/public-chatflows/:id` 200 leaked `textToSpeech`/`speechToText`
  credentialId and `mcpServerConfig.token`, while node flowData credential was
  stripped; unauth `POST /api/v1/text-to-speech/generate` 200 SSE
  `tts_start/tts_data/tts_end`; local mock received
  `Authorization: Bearer sk-audit-victim-key-12345` with attacker text
  (`audit/repro/flowise-tts-live-chain.mjs` / `.txt`). Honest **7.5**
  `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` matching advisory (8.1 with `I:L` if
  unauthorized provider TTS counts as low integrity); preconditions reachable
  server + known credentialId or public chatflow with TTS config; indirect API
  credit abuse, no raw key disclosure to attacker or RCE. MCP token leak matches
  known CVE-2026-130796. Lane-ai-infra independently reached same chain/live proof.
- **Lane lowcode negatives (2026-12-18, `/tmp/opencode/lane-lowcode/REPORT.md`)** —
  Flowise 3.1.4 central auth gate mixed-case/path bypass ruled out; OAuth2 refresh
  no longer returns `access_token`; prediction `overrideConfig` explicit fields no
  ungated spread; `sanitizeMiddleware` strips script/svg; `LocalStorageProvider`
  validates UUID/traversal; public chatflow list route errors without id; public
  attachment upload/download sanitized/gated; registration limited to zero
  organizations; login requires bcrypt credential and workspace-user membership.
  Flowise permissionless user/organization routes reachable with any API key is a
  source-only lead, not counted: created users lack workspace-user row and login
  fails `Workspace User Not Found`, no privilege escalation/RCE proved. n8n 2.50.16
  reviewed (156 OSV advisories) with no live-proved finding; Budibase/Activepieces/
  Automatisch/ToolJet/Trigger.dev/Windmill metadata-only.
- **Lane ai-infra negatives and leads (2026-12-18,
  `/tmp/opencode/lane-ai-infra/REPORT.md`)** — AnythingLLM v1.21.0 single-user
  no-auth mode documented intentional in SECURITY.md; metrics limited to
  version/mode/vectorDB/storage; mobile routes require device/registration tokens
  or permissions. LibreChat v0.8.9 public share/config/banner, channel service
  token, agents/skills machine auth, actions/settings/user/key/MCP reviewed; no
  concrete unauth critical. LobeChat v2.3.10 Hono routes/device managed JWT/
  extension auth/tokens/webhook signatures reviewed; no concrete unauth critical.
  Flowise auth gate whitelist audit found no direct JWT/API-key bypass. Static
  leads not elevated: unauth attachment/get-upload-file inline HTML/CSS potential
  stored XSS with chatflowId+chatId; unauth feedback read/update; public-chatbotConfig
  lacks isPublic check; OAuth2 callback overwrite needs credentialId. Flowise MCP
  token leak confirmed live but matches known CVE-2026-130796 (post-release NVD,
  absent from OSV query).

## Redis clients — 2026-12-18

- **`packages/website/bugs/ioredis-uppercase-rediss-plaintext.md`** —
  `ioredis@6.2.0` (latest, published 2026-12-14, OSV `{}`): `built/Redis.js:1130`
  checks `arg.startsWith("rediss://")` case-sensitively while
  `built/utils/index.js:253` parses `/^rediss?:\/\//i`; uppercase/mixed-case
  `REDISS://` parses host/credentials but leaves `options.tls` undefined and sends
  `AUTH` over plain TCP. Upstream commit `00b6255` (PR #2360, merged 2026-12-16)
  uses `/^rediss:\/\//i`, not in npm `6.2.0`. Independent live proof on fresh
  `redis:7.0.7` container with ACL `alice` password: uppercase used plaintext
  `tls=undefined` and ran `ACL WHOAMI`/SET/GET as `alice`; lowercase control
  `tls=true` attempted TLS and timed out against plaintext-only Redis
  (`audit/repro/ioredis-uppercase-rediss-plaintext.mjs` / `.txt`). Honest 7.4
  `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N` (9.1 with `AC:L` if URL/endpoint influenced).
- **`packages/website/bugs/node-redis-resp3-username-auth-bypass.md`** —
  `redis@6.4.0` / `@redis/client@6.4.0` (latest, published 2026-11-23, OSV `{}`):
  RESP3 handshake `packages/client/lib/client/index.ts:984-1005` (installed
  `dist/lib/client/index.js:565,580`) only adds `AUTH` to `HELLO` when
  `credentials.password` is set, unlike RESP2 which checks
  `username || password` and sends an empty password. A username-only `nopass`
  client connects as `default` silently. Upstream commit `82297f3` (PR #3739,
  merged 2026-12-15) fixes both async and streaming providers; not in npm `6.4.0`.
  Independent live proof on fresh `redis:7.0.7` with `default on nopass ~* +@all`
  and restricted `bob on nopass ~allowed:* +get +set +acl|whoami`: RESP2 gave
  `whoami=bob` and `SET forbidden:key` NOPERM; RESP3 gave `whoami=default` and
  `SET forbidden:key` OK (`audit/repro/node-redis-resp3-username-auth-bypass.mjs`
  / `.txt`). Honest 7.4 `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N` conditional on
  restricted username-only ACL user plus privileged `default`; 9.8 if exposed
  Redis-backed path.
- **Additional verified but unpublished post-release fix** — `ioredis@6.2.0`
  tracing sanitizer (`built/tracing.js:18-33`) marks all `ACL` and `CONFIG`
  args as safe (`args: -1`), exposing `ACL SETUSER ... >secret` and
  `CONFIG SET requirepass ...` in `ioredis:command` tracing spans; upstream
  commit `16544c4` (PR #2356, merged 2026-12-16) unreleased, OSV `{}`; lane
  repro only in-process/fake server, honest ~5.3 medium, not published.
- **Lane negatives (2026-12-18, `/tmp/opencode/lane-dbdrivers/REPORT.md`)** —
  `mysql2@3.27.0`, `sql-escaper@1.10.5`, `pg@8.23.1`, `mongodb@7.10.1`,
  `tedious@20.6.0`, `mssql@12.8.9`, `mysql@2.18.1`, `@libsql/client@0.18.0`
  checked for post-release fixes; known advisories already patched, OSV `{}`;
  node-redis handles uppercase `REDISS://` correctly via WHATWG URL protocol.

## Template engines, Better Auth, Audiobookshelf, Iodine — 2026-12-18

- **`packages/website/bugs/nunjucks-compile-is-code-injection.md`** —
  `nunjucks@3.2.4` (latest npm, published 2023, OSV `{}`; only old
  `GHSA-f7ph-p5rv-phw2`/`GHSA-x77j-w7wf-fjmw` are package-wide):
  `nunjucks/src/compiler.js:288-302` `compileIs` emits the decoded `is` test
  name raw into `env.getTest("<name>")`, so `JSON.stringify(userTestName)`
  embedded in template source breaks out of the generated JavaScript string.
  Upstream `master` `src/compiler.js:354-361` still concatenates raw. Independent
  live proof: fresh `nunjucks@3.2.4` + `express@5.3.0` on non-loopback
  `172.31.2.11:33224`; unauthenticated `GET /render?name=...` returned HTTP 200,
  executed `id` in the server process and wrote the marker file
  (`audit/repro/nunjucks-compile-is-code-injection.mjs` / `.txt`). Honest 8.8
  `PR:L` for template-authoring influence; 9.8 if the interpolated name comes
  from an unauthenticated request.
- **`packages/website/bugs/audiobookshelf-logout-json-cookie-crash.md`** —
  official `ghcr.io/advplyr/audiobookshelf:2.39.0` image (digest
  `sha256:2a75a62a...`; latest tag `v2.39.0`): unauthenticated
  `POST /audiobookshelf/logout?allDevices=1` with `Cookie: refresh_token=j:{"a":1}`
  reaches Sequelize with an object and `unhandledRejection` calls `process.exit(1)`.
  Upstream fix `71f9e3e8` (2026-12-14) on `master` only; not in any release
  tag; no advisory/OSV entry. Independent live proof: control logout without
  `allDevices=1` returned 200 while staying running; exploit gave
  `ECONNRESET`, container state `exited`, exit code 1, FATAL log
  (`audit/repro/audiobookshelf-logout-cookie-crash.mjs` / `.txt`). Honest 7.5
  `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` (availability only).
- **`packages/website/bugs/better-auth-host-header-reset-poisoning.md`** —
  `better-auth@1.7.31` (latest npm, published 2026-12-18, OSV `{}`): with
  production `baseURL` unset, the inferred request origin feeds `trustedOrigins`
  and password-reset email links, so `Host: attacker.example` +
  `Origin: http://attacker.example` emails an attacker-hosted reset URL.
  Upstream fix `62671c175` (PR #13200) merged 2026-12-09 but reverted from
  `main` by `bb3d38dab8` (PR #13387, 2026-12-15); absent from 1.7.31 and main.
  Independent live proof on `172.31.2.11:33222`: reset email contained
  `http://attacker.example/api/auth/reset-password/...`, token redeemed on real
  origin, attacker password signed in as victim, session issued
  (`audit/repro/better-auth-host-header-reset-poisoning.mjs` / `.txt`). Honest
  8.8 `UI:R`; 7.5 with `AC:H` for unset `baseURL` configuration precondition.
- **`packages/website/bugs/iodine-ide-unauth-ws-terminal-rce.md`** —
  `iodine-ide@0.4.9` (latest npm, published 2026-12-12, OSV `{}`):
  `server/dist/index.js:23` `server.listen(PORT)` binds all interfaces and
  `server/dist/terminal.js:75-118` accepts unauthenticated `/terminal`
  WebSocket upgrades with no `Origin` check, passing `?cmd=` to
  `node-pty.spawn(shell, ['-c', cmd])`; upstream `main` still vulnerable.
  Independent live proof: fresh exact `0.4.9` install (with `--ignore-scripts`,
  `node-pty` rebuild, and missing undeclared `shell-quote` dependency supplied)
  on `172.31.2.11:33227`; WebSocket with `Origin: http://attacker.invalid`
  executed `id`/`hostname` and wrote marker file
  (`audit/repro/iodine-ide-ws-terminal-rce.mjs` / `.txt`). Packaging caveats
  disclosed; honest 9.8 `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`.
- **Verified but unpublished (ledger-only)**:
  - `liquidjs@10.31.0` `ownPropertyOnly: true` still leaks inherited `size`
    getter and inherited array index via `join` filter; OSV `{}`; live proof
    on `172.31.2.11:33225` in
    `audit/repro/liquidjs-own-property-only-size-leak.mjs` / `.txt`; honest 5.9
    info leak, ledger-only.
  - better-auth compact cookie-cache comparator fix (PR #13182) is kept and
    present in `1.7.31`, so not a finding.
- **DB/web apps lane (`/tmp/opencode/lane-dbwebapps/REPORT.md`) — 2026-12-18** —
  NocoDB `nocodb/nocodb:2026.12.0` live audit found no high-impact new issue;
  negative controls passed for shared-view hidden columns and CSV/JSON/XLSX
  exports, shared-base export sensitive stripping, shared-base write/meta ACLs,
  internal dispatcher operations, guest upload/SSRF/connection-test and OAuth
  routes. One low anomaly: anonymous shared-base meta returns an undocumented
  `workspace` object (id, title, plan limits, stats; CVSS 5.3 `C:L` only) not
  present in tag source `public-metas.service.ts`; possible image overlay,
  ledger-only. Teable and Grist checked version/OSV only, not live.
- **`packages/website/bugs/n8n-instance-ai-sandbox-key-exfil.md`** —
  `n8n@2.50.16` (latest npm, published 2026-12-18, OSV `{}`):
  `dist/modules/instance-ai/instance-ai-verification.service.js:252-259`
  mixes request draft `serviceUrl` with saved/env `apiKey` when no draft
  `connection` is supplied on `POST /rest/assistant/settings/verify/sandbox`
  (scope `instanceAi:manage`), sending `X-Api-Key: <saved key>` to attacker URL.
  Upstream fix `ea080442ce152eb65f71c6396a9457409ebf3192` (PR #47968) merged
  2026-12-18T14:59:33Z after release, absent from npm `2.50.16`. Independent
  live proof on `172.31.2.11:33228` with saved sandbox mock on 33229 and
  attacker capture on 33230: unauth 401; authenticated draft URL check 200,
  saved mock saw 0 requests, attacker capture got `POST /sandboxes` with
  `X-Api-Key: SUPER_SECRET_SANDBOX_KEY_LIVE_PROOF_33230`
  (`audit/repro/n8n-instance-ai-sandbox-key-exfil.mjs` / `.txt`). Honest 5.1
  `PR:H C:H`, 7.3 with `S:C`; authenticated secret exfiltration, not RCE.

## Eta and MJML — 2026-12-18

- **`packages/website/bugs/eta-symlink-views-bypass.md`** —
  `eta@4.6.1` (latest npm, published 2026-12-01, OSV `{}`):
  `dist/index.cjs:87-124` checks template containment with lexical
  `dirIsChild()` (`path.relative`) only and `readFile()` follows symlinks, so
  a symlink under `views` pointing outside lets a lexically inside template
  name read outside files. Upstream issue #375 and PR #381 (real-path
  containment) open/unmerged, absent from every npm release. Independent live
  proof: fresh exact install on `172.31.2.11:33231`; `../outside/secret.txt`
  returned 500, `shared/secret.txt` through `views/shared -> ../outside`
  returned HTTP 200 marker (`audit/repro/eta-symlink-views-bypass.mjs` /
  `.txt`). Honest 5.9 `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N`; 5.3 if
  authenticated; needs template-name sink plus pre-existing symlink.
- **`packages/website/bugs/mjml-modifier-css-breakout.md`** —
  `mjml@6.0.0-alpha.1` (npm `experimental`, published 2026-10-09; stable
  `5.4.1` unaffected; OSV `{}` for `mjml` and `mjml-core`):
  `mjml-section/lib/index.js:138-143,717` passes
  `background-color--dark` raw through `colorSchemeDarkMode.js:47-69` to
  `modifierEngine.js:53-62,183-196,267-298`, which interpolates it into
  `.mj-dark-1 { ... }` inside `<style>`. Default/soft/skip validation modes
  emit HTTP 200 HTML with a `</style><script>` breakout; strict throws.
  Upstream PR `mjmlio/mjml#3183` (2026-12-18) open/unmerged. Independent live
  proof on `172.31.2.11:33232`: baseline control, CSS injection, HTML breakout
  and script breakout responses (`audit/repro/mjml-modifier-css-breakout.mjs`
  / `.txt`). Honest 5.4 `PR:L UI:R S:C`; 6.1 unauthenticated preview;
  experimental prerelease caveat and `support-dark-mode="true"` precondition.
- **Template/render lane (`/tmp/opencode/lane-tpl2/REPORT.md`) — 2026-12-18** —
  negatives: `sanitize-html@2.19.0`, `markdown-it@15.1.0`, `marked@18.4.2`
  (known quadratic DoS already in ledger), `juice@12.2.9`,
  `web-resource-inliner@9.0.0`, `email-templates@13.0.1` (absolute paths by
  design), `markdown-to-jsx@9.12.0`, `md-to-pdf@5.2.5`,
  `@react-email/render@2.3.2`, `react-email@6.11.21`, `html-to-text@10.0.1`,
  `inline-css@4.0.3`, `art-template@4.13.4`, `twing@7.3.1`, `velocityjs@2.1.7`,
  `llmd@0.7.3`, `mjml-server@1.0.5`, `mjml@5.4.1` / `mjml-parser-xml@5.4.1`;
  all OSV exact `{}` and no new unpatched issue confirmed.

## Gitea and MQTT.js — 2026-12-18

- **`packages/website/bugs/gitea-issue-template-private-code-read.md`** —
  `gitea/gitea:28.5.0` (latest official release, published 2026-12-17,
  tag commit `0a4415df2f`, OSV `{}`): `routers/web/repo/issue_new.go:40-55`
  passes the `template` form value directly to
  `issue_template.UnmarshalFromCommit`, and `modules/issue/template/unmarshal.go:68-85`
  reads up to 1 MB from the default-branch file without requiring
  `unit.TypeCode` read permission; the `template-file` post path at
  `issue_new.go:354-358` and pull-request path at `routers/web/repo/pull.go:1357-1361`
  are equally unchecked. Upstream PR `go-gitea/gitea#40803` (commit `439bf64078`,
  `canLoadTemplateFile` plus `IsTemplateFile`) merged 2026-12-16 after the tag.
  Independent fresh container proof on `172.31.2.11:33241`: bob in an
  issue-only team got API contents 403 and web file 404, but
  `GET /acme/app/issues/new?template=secret.md` returned 200 with marker
  `VERIFY_GITEA_PRIVATE_CODE_MARKER_7e4a2c`
  (`audit/repro/gitea-issue-template-private-code-read.mjs` / `.txt`).
  Honest 6.5 `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N`; needs authenticated
  issue-unit access but no Code permission; default branch only, 1 MB cap.
- **`packages/website/bugs/gitea-org-deletion-oauth2-survives.md`** —
  `gitea/gitea:28.5.0` (OSV `{}`): `services/org/org.go:30-55` deletes an
  organization without deleting its OAuth2 applications or grants, and
  `models/auth/oauth2.go:685-701` only removes grants keyed by the deleted
  user ID and apps owned by that UID, while organization-app grants carry the
  authorizing user's ID. Upstream PR `go-gitea/gitea#40807` (commit
  `3acf4babea`, calls `DeleteOAuth2RelictsByUserID(ctx, org.ID)` and expands
  grant cleanup) merged 2026-12-16 after the tag. Independent fresh container
  proof on `172.31.2.11:33242`: after `DELETE /api/v1/orgs/defunctorg` 204 and
  lookup 404, the pre-deletion access token still returned 200 as alice and
  refresh-token exchange returned 200 with new access and refresh tokens
  (`audit/repro/gitea-org-deletion-oauth2-survives.mjs` / `.txt`). Honest 6.8
  `AV:N/AC:H/PR:L/UI:N/S:U/C:H/I:H/A:N`; attacker must already hold an app
  token, and attribution continues until the orphaned app is removed or
  signing keys rotate.
- **`packages/website/bugs/mqtt-reserved-name-map-bugs.md`** —
  `mqtt@5.18.0` (latest npm, published 2026-12-15, OSV `{}`; GHSA URL
  `vqph-33jr-fw49` 404): `build/lib/connect/index.js:19,32,143,187` stores
  protocol handlers in a plain object, so `constructor://` resolves to
  inherited `Object` and throws `TypeError: this.stream.pipe is not a function`;
  `build/lib/topic-alias-send.js:14,29,38` uses a plain `topicToAlias` where
  `getAliasByTopic('constructor')` returns `Object` and `put('__proto__', 1)`
  does not create an own alias; `build/lib/client.js:274,1516` uses plain
  object `_resubscribeTopics` with an internal `resubscribe` key. Upstream fix
  commit `5d5f172853` (`mqttjs/MQTT.js#2058`) is one commit ahead of `v5.18.0`
  and switches maps to `Object.create(null)` plus separate subscribe flag/QoS
  validation. Independent fresh exact install proof
  (`audit/repro/mqtt-reserved-name-map-bugs.mjs` / `.txt`). Honest 4.8
  `AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:L/A:L`; integrity/availability only, depends
  on app accepting attacker-influenced broker URL or reserved topic names.
- **Postfix lane duplicate** — Svelte `$state.snapshot` prototype mutation in
  `/tmp/opencode/lane-postfix2/REPORT.md` duplicates earlier
  `/tmp/opencode/lane-svelte/REPORT.md` Finding 2; ledger-only, not published.

## Agent Zero, Dify and WAHA — 2026-12-19

- **`packages/website/bugs/agent-zero-v3-unauth-root-rce.md`** —
  `agent0ai/agent-zero:v3` (official image digest
  `sha256:9ba31a8a13a1075c212d85c22949f3b3ad84c06d8b06a63b6bcabbbeef791a76`,
  created 2026-12-18, `pre-v3.7`; OSV PyPI/npm `agent-zero` 3.7 `{}`):
  default `.env` has no `AUTH_LOGIN`/`AUTH_PASSWORD`, so
  `helpers/login.py:5-12` returns `None` and `helpers/api.py:174-186`
  serves handlers unauthenticated; `api/csrf_token.py:116-143` issues a
  token and poisons `ALLOWED_ORIGINS`; `api/edit_work_dir_file.py:23-84`
  reads/writes absolute paths because `FileBrowser` uses `base_dir=Path("/")`
  (`helpers/file_browser.py:94-95`) and `save_text_file` only checks a
  leading `/`; handlers written under `/a0/usr/api/` are loaded by
  `helpers/api.py:205-248` and run as `uid=0(root)`; Tuxee desktop
  gateway (`helpers/virtual_desktop_routes.py:375-378`) reports root.
  Independent fresh-image proof on non-loopback `172.31.2.11:33251`: unauth
  `/api/edit_work_dir_file` read `/etc/passwd` and `/a0/usr/.env`
  (`ROOT_PASSWORD`), wrote `/a0/usr/api/pwn_verify.py`, and POST returned
  `uid=0(root)` (`audit/repro/agent-zero-v3-unauth-root-rce.mjs` / `.txt`).
  No upstream fix/advisory found at test time; page uses a proposed
  fail-closed `requires_auth` diff. Honest 9.8
  `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`; preconditions default image with
  auth disabled, scope-changed score could reach 10.0.
- **`packages/website/bugs/dify-draft-secret-env-plaintext.md`** —
  `langgenius/dify-api:1.21.0` (official image digest
  `sha256:9b695216a19781423c88a1498d9e8350139d510e7ec47e74ffc234d242c6300a`,
  created 2026-12-11; OSV PyPI `dify` 1.21.0 `{}`):
  `GET /console/api/apps/<uuid:app_id>/workflows/draft/environment-variables`
  (`api/controllers/console/app/workflow_draft_variable.py:402-423`) returns
  `value=variable.value` unmasked from
  `api/repositories/workflow/draft_variable_repository.py:203-223` (line 216).
  Upstream fix `7fc5fddc059c2d8accbe6d7df4e3c447eff0126d` (2026-12-16) masks
  `SecretVariable` values with `encrypter.full_mask_token()` and follow-up
  `b0184960cf020c3e5d3ff284e8adc033e65bfd0f` (2026-12-18) preserves masked
  values on writes, neither in 1.21.0. Independent fresh stack proof on
  non-loopback `172.31.2.11:33254` (Postgres 17 + Redis 7): initialized, logged
  in, created workflow app, stored `value_type=secret` env var
  `INDEPENDENT_DIFY_SECRET_VALUE_9f3a`, GET returned it plaintext
  (`audit/repro/dify-draft-secret-env-plaintext.mjs` / `.txt`). Honest 6.5
  `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N`; requires authenticated workflow
  editor role plus draft with secret env vars.
- **`packages/website/bugs/waha-mcp-api-call-ssrf.md`** —
  `devlikeapro/waha:latest-2026.11.1` (official image digest
  `sha256:10269d02a020472ca6ed6d58a3a7c3a67cae6a551bb45ebdfe3492077121feaf`,
  published 2026-12-02; OSV npm `waha`/`@waha/core`/`@waha/structures`
  2026.11.1 `{}`): MCP `api-call` passes attacker `path` as axios `url`
  (`src/apps/mcp/tools/api.tools.ts:43-62`); schema at
  `src/apps/mcp/tools/api.zod.ts:3-13` requires no relative-path validation;
  `src/apps/mcp/mcp.service.ts:28-30` constructs `WAHASelf` with caller
  `X-Api-Key`; `src/apps/app_sdk/waha/WAHASelf.ts:27-40` sets `baseURL`
  localhost and key header, but absolute URLs override baseURL with key
  attached. Upstream fix `a9370a6f4be0ae059f4037079e83aff21fd0beef`
  (2026-12-15) sets `allowAbsoluteUrls: false` and re-enables only in
  `fetch()`, absent from image. Independent fresh-image proof on non-loopback
  `172.31.2.11:33252` with listener on `172.31.2.11:33253`: unauth `/mcp`
  401, keyed MCP `tools/call` reached listener with
  `x-api-key: tla-verify-waha-api-key`
  (`audit/repro/waha-mcp-api-call-ssrf.mjs` / `.txt`). Honest 6.4
  `AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N`; requires valid WAHA API key and
  incremental impact is internal-network SSRF plus header propagation.
- **Lane negatives and source-only leads (2026-12-19, `/tmp/opencode/lane-aimcp2/REPORT.md`)** —
  Kestra `kestra/kestra:v2.1.1` live negative on `172.31.2.11:50808` with Postgres 17 and
  standalone server: `/` 307, `/ui/` and `/ui/main/setup` static SPA shell only,
  `/api/v1/flows/search`, `/api/v1/configs`, `/api/v1/instance`, `/api/v1/setup`,
  `/api/v1/authentications`, `/api/v1/users`, and `POST /api/v1/login` `{}` all 401 Basic,
  `/ping` 200 `pong`; default setup requires Basic Auth; OSV Maven `io.kestra:kestra`/
  `org.kestra:kestra` 2.1.1 `{}`. Typebot 3.19.1 and Evolution API 2.4.0-rc3 post-release
  fixes (`545b2dfb`, `d0c1504b`, `a17d6821333a`) were source-reviewed only, not live-proved;
  OSV npm `typebot` 3.19.1 and `evolution-api` 2.4.0-rc3 `{}`.

## ConnectRPC, PDFKit and Keycloak — 2026-12-19

- **`packages/website/bugs/connect-node-invalid-host-crash.md`** —
  `@connectrpc/connect-node@2.4.1` (published 2026-12-11, latest npm, OSV
  `{}` for connect-node and connect 2.4.1): `dist/cjs/node-universal-handler.js:67-75,117-120`
  takes `nodeRequest.headers.host` and calls `new URL(pathname, ...)`
  synchronously; `dist/cjs/connect-node-adapter.js:38-46` has no
  `try`/`catch`, so `Host: a b` on a registered route throws uncaught
  `TypeError: Invalid URL` and exits the Node process with code 1.
  Upstream fix `connectrpc/connect-es` commit
  `bea77ba7a48d16b153769a366ef8b3e413945dcb` (PR #1948, 2026-12-17) adds
  `rejectInvalidNodeRequest()` and returns 400. Independent fresh exact
  install proof on non-loopback `172.31.2.11:34317`: normal POST 200,
  malformed Host empty response and exit code 1
  (`audit/repro/connect-node-invalid-host-crash.mjs` / `.txt`). Honest 7.5
  `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`; direct `connectNodeAdapter` path
  only, supervisor restarts become a loop; other adapters not live-proved.
- **`packages/website/bugs/pdfkit-font-postscript-name-injection.md`** —
  `pdfkit@0.21.0` (published 2026-11-20, latest npm, OSV `{}`): bundled
  `js/pdfkit.js:5223-5231` applies only `replaceAll(' ', '_')` to
  `font.postscriptName` before writing `/FontName` and `/BaseFont`;
  crafted TTF name ID 6 `X\n/Flags\n99999` injects `/Flags` `99999` into
  the generated font descriptor next to legitimate `/Flags 5`. Upstream
  fix `foliojs/pdfkit` commit `67807fc509e739c0d8397ee5928a67b31692b0d6`
  (2026-12-13) imports `escapeName`, replaces NUL/spaces/non-ASCII, and
  escapes the name. Independent fresh exact install proof
  (`audit/repro/pdfkit-font-postscript-name-injection.mjs` / `.txt`).
  Honest 4.3 `AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:L/A:N`; dictionary-entry
  injection only, no PDF script execution claimed.
- **`packages/website/bugs/keycloak-required-action-consent-bypass.md`** —
  `quay.io/keycloak/keycloak:26.8.3` (digest
  `sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222`,
  created 2026-12-15; OSV Maven Keycloak 26.8.3 `{}`, CVE-2026-133221 OSV
  not found): `LoginActionsService.java:1075-1085` reads only `SESSION_CODE`;
  missing `session_code` makes `verifyRequiredAction(OAUTH_GRANT)` take the
  non-action path and complete login; bundled consent templates submit
  `name="code"`. Upstream fix `6989accbdb02abfc375e9634a94c34e9aebca68b`
  (PR #55846, issue #55375, 2026-12-16) accepts legacy `code` and redirects
  non-action requests via `nextActionAfterAuthentication`. Independent
  fresh-image proof on non-loopback `172.31.2.11:34480`: user with pending
  `CONFIGURE_TOTP` got 302 code and token exchange 200 while required action
  remained and OTP credentials were 0
  (`audit/repro/keycloak-required-action-consent-bypass.mjs` / `.txt`).
  Honest 8.3 `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:N`; needs valid first-factor
  credentials; conservative informational-action score 7.4.
- **`packages/website/bugs/keycloak-vault-idp-secret-leak.md`** —
  same image/digest; `IdentityProvidersResource.java:279-288` and
  `IdentityProviderResource.java:173-225` require only
  `manage-identity-providers` and convert IdP config without checking vault
  expressions. Delegated IdP manager created OAuth2 IdP with
  `clientSecret: ${vault.victim_secret}` and attacker token URL; broker
  login sent victim confidential client's vault secret to attacker listener
  while Admin API client read returned 403. Follow-up to `CVE-2026-117688`;
  upstream fix `87e9c798b67c96204cc917c8dbef3bc9825dce88` (PR #55102, issue
  #54979, 2026-12-16) adds `requireManageRealmForVaultExpressions`.
  Independent fresh-image proof on non-loopback `172.31.2.11:34482` with
  listener `34501` (`audit/repro/keycloak-vault-idp-secret-leak.mjs` / `.txt`).
  Honest 6.5 `AV:N/AC:L/PR:H/UI:N/S:C/C:H/I:L/A:N`; requires vault provider
  and victim vault-backed secret; confidentiality-only variant 5.7.
- **Lane negatives (2026-12-19)** — Keycloak impersonation fix
  `23cb1c021f` already backported (live `/impersonation` returned 403);
  main-branch Dec 16-17 security commits were cherry-picks already in
  26.8.3; Argo CD v3.6.7, Portainer 2.45.6 and BookStack v26.12.1 contained
  their scanned fixes; other post-release Keycloak fixes were source-only
  leads. npm lane negatives: marked 18.4.2 and zod 4.6.7 already recorded;
  `@fastify/busboy@3.2.7`, `valibot@1.6.0`, `lit@3.3.3`,
  `@angular/ssr@22.3.2` and `tinyhttp@2.2.14` not live-proved/not selected.
  All fresh containers, networks, listeners and ports cleaned up.

## Weaviate — 2026-12-19

- **`packages/website/bugs/weaviate-named-vector-path-deletion.md`** —
  `semitechnologies/weaviate@sha256:e300d41faf1cff599b567b3120c658a5bb7edc7eef8334951316cafb2ae814c2`
  (tag `v1.41.3`, commit `1f4003d784f4902ad66c5a800a6ce8d7064ddaae`,
  created 2026-12-10T10:03:26.013525298Z; OSV exact-version `1.41.3` and
  `v1.41.3` `{}`, package-wide 8 advisories all fixed at `1.38.0-rc.0` or
  earlier; no workspace dedupe hits). `PUT /v1/schema/{class}` accepts a
  new named-vector key containing `../` because `validateVectorSettingsFor`
  at `usecases/schema/class.go:1633-1659` never validates the map key; the
  update returns HTTP 422 from the existing shard yet persists the entry.
  `DeleteClassVectorIndex` (`usecases/schema/property.go:254-333`) rewrites
  it to `none` and logs the payload decoder's rejected name
  (`drop_vector_index_payload.go:517-522`), leaving a durable dropped
  marker. New shard creation calls `ensureFilesAreRemovedForDroppedVectorIndexes`
  at `shard_init.go:55`; fresh-shard `readVectorIndexRecordOffline`
  returns `initialized=false`, `VectorIndexArtifactsFor`
  (`helpers.go:283-316`) joins `vectors_<target>` without a path-component
  guard, and `shard_drop_vector_index_helper.go:137-143,145-149` calls
  `os.RemoveAll` on the resolved path. Independent fresh official-image
  proof on non-loopback `172.31.2.11:34510`, `container_uid=0`, host bind
  mount `/victim`: `PUT` 422 persisted malicious key; `DELETE` 200
  persisted `none`; creating `tenant2` deleted `/victim/important/secret.txt`
  while `/victim/keep/control.txt` survived
  (`audit/repro/weaviate-named-vector-path-deletion.mjs` / `.txt`).
  Upstream fix PR `#14125` merge `ae5efd24b198d336dd7f6e9315397a906afbc418`
  (commits `d0d2fac67a17e52314aa7dccc18138e16bd48f57`,
  `fa702d332fb3308bdd5c22a168c67d5b9d502666`, 2026-12-14) validates new
  target vector names, refuses drop when cleanup cannot accept the name,
  and returns no artifacts for non-path-component names; no release tag
  contains it as of 2026-12-19, latest GitHub release is `v1.41.3`.
  Honest 6.5 `AV:N/AC:L/PR:H/UI:N/S:U/C:N/I:H/A:H`; requires multi-tenant
  collection with existing tenant and schema/update plus drop privileges
  (repro enables anonymous access for minimal HTTP); deletion is limited
  to paths visible to container (host bind mounts if present), no read or
  RCE shown. Lane negative: without an existing tenant before drop, direct
  schema removal left no marker and no deletion. New container, temp dir
  and port `34510` cleaned up.

## Beszel — 2026-12-19

- **`packages/website/bugs/beszel-oauth-role-modifier-escalation.md`** —
  `henrygd/beszel@sha256:b0be90bd4aee2993fde763032a5098ce4386fba43cfe5031ec017b8d9e8c97a2`
  (tag `v0.21.2`, commit `c97759f0ca4badc824ab0ff43f1571cc3c8f3a72`,
  created 2026-11-12T18:35:12.340257492Z; latest release
  `v0.21.2` published 2026-11-12T18:44:44Z). Exact-version OSV query
  `0.21.2` returned `{}`; package-wide OSV returned four older advisories
  fixed at `0.18.7` or earlier; GitHub advisories list only the prior
  direct-vector GHSA-wqvf-7262-m7g8 (`{"role":"admin"}`, fixed in
  `v0.20.0` by `f7fd3ef403085b64dc8a21a02011105b2251333a`), with no
  modifier mention; no workspace dedupe hits. Beszel hook
  `InitializeOAuthUserRole` at `internal/users/users.go:43-50` overwrites
  only `e.CreateData["role"]`, leaving PocketBase v0.42.2 modifiers.
  `createData: {"role+":"admin"}` resolves through
  `core/record_model.go:1374-1403` (shorter key `role` first, then
  `role+`), `core/field_select.go:230-258`, and single-select
  normalization at lines 156-164 to stored `role='admin'`; admin
  `GET /api/beszel/config-yaml` at `internal/hub/api.go:201-202` leaks
  fingerprint tokens and user emails from `internal/hub/config/config.go:198-233`.
  Independent fresh official-image proof on non-loopback
  `172.31.2.11:39531` with mock OIDC at `39532`: control `{}` stored
  `user`; direct `{"role":"admin"}` stored `user` (prior fix present);
  modifier `{"role+":"admin"}` stored `admin` and received HTTP 200 from
  `config-yaml` containing seeded agent token and owner email, while
  control/direct got HTTP 403
  (`audit/repro/beszel-oauth-role-modifier-escalation.mjs` / `.txt`).
  Upstream fix commit `acef4e3da996a5b599c302e1d5686f8b08c874e5`
  (2026-12-17) deletes `+role`, `role+`, `role-` before assigning the
  default role; `git tag --contains` is empty and no release contains it.
  Lane differential fixed build returned `role='user'` and HTTP 403 for
  the modifier request. Honest 7.1
  `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:L/A:N`; requires `USER_CREATION=true`,
  configured OAuth2/OIDC provider, and an attacker account at that
  provider (not an auth bypass); confidentiality-only variant 6.5,
  full-integrity variant 8.1; Beszel admin is not PocketBase superuser
  and no full Hub takeover was shown. Fresh container, network, temp
  mock and ports `39531`/`39532` cleaned up.

## Nodemailer, DOMPurify and @lit-labs/ssr — 2026-12-19

- **`packages/website/bugs/nodemailer-recipient-domain-divergence.md`** —
  `nodemailer@10.6.7` (latest npm, published 2026-12-13T17:29:46.189Z;
  GitHub release `v10.6.7` published 2026-12-13T17:26:36Z). Exact-version
  OSV query returned `{}`; package-wide OSV has 27 older advisories with
  fixed versions up to `10.1.4`. Post-release upstream fixes both on
  2026-12-18: `64d0e78dc64f7b98b4c5cabf3af43dc8067ec5a2` at
  22:12:36Z (GHSA-wwx8-gmvg-m95h) adds `quotedAtGlued`/angle-address
  tracking in `src/addressparser/index.ts`; installed
  `dist/cjs/addressparser/index.js:920-931,1023` glues the atom after an
  empty quoted string into the domain. `16b2e202a5e61ea96b03cc452b927870542614d2`
  at 22:12:35Z (GHSA-f2c2-38w6-2hm2) stops `normalizeDomain` from
  calling `punycode.toASCII` when `url.domainToASCII` rejects a
  non-ASCII domain; installed `dist/cjs/shared/index.js:838-856` turns
  `good.com＠evil.com` (Node `domainToASCII` `""`) into
  `good.xn--comevil-ky93b.com`. Independent fresh-install proofs on
  non-loopback `172.31.2.11:39632` and `39633`: Python
  `email.policy.default` reported `domain=example.com` (with
  `InvalidHeaderDefect` and `ObsoleteHeaderDefect`, ignored by the
  modeled validator) for `victim@example.com"".attacker.net` while
  Nodemailer delivered `RCPT TO:<victim@example.com.attacker.net>`;
  `user@good.com＠evil.com` delivered
  `RCPT TO:<user@good.xn--comevil-ky93b.com>`
  (`audit/repro/nodemailer-addressparser-domain-glue.mjs` / `.txt`,
  `audit/repro/nodemailer-punycode-domain-fallback.mjs` / `.txt`).
  GitHub global advisory API returned HTTP 404 for both GHSA IDs; no
  published release contains either fix. Primary allowlist vector CVSS
  3.1 5.9 `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N` (5.3 with `PR:L`),
  precondition lenient parser ignoring defects; strict parsers reject.
  Punycode vector requires an application path accepting the
  UTS-46-rejected domain and no standard allowlist-validator collision
  was shown, recorded as an additional normalization divergence.
  Model `NodemailerParserDifferential.tla.ts` and trace violate
  `acceptedRecipientStaysOnAllowedDomain` after four states. Ports
  `39632`/`39633` verified closed.
- **`packages/website/bugs/dompurify-selectedcontent-mirror-xss.md`** —
  `dompurify@3.5.1` (latest npm, published 2026-12-02T11:06:40.950Z;
  GitHub release `3.5.1` published 2026-12-02T11:04:16Z). Exact-version
  OSV query returned `{}`; package-wide OSV contains older advisories
  including GHSA-87xg-pxx2-7hvx / CVE-2026-47423 affecting `3.4.4` and fixed in
  `3.4.5`, which stopped allowing `selectedcontent` by default. Installed
  `src/purify.ts:3089-3092` performs one forward `_createNodeIterator`
  walk; lines `600-604` drop mirror content assuming it duplicates the
  sanitized option, while `3084-3087`/`3104-3106` handle in-place
  mirrors only. With explicit `ADD_TAGS: ['selectedcontent']`, removing
  the `<foo>` wrapper causes Chromium to re-clone the selected option
  into the already-visited mirror, leaving `onerror`. Upstream merge
  `b59067f5121e58c02d4de6f94aababfd363209e7` (PR #1786,
  `chore: applied further hardening for <selectedcontent> handling`,
  2026-12-18T14:26:49Z) adds `_sanitizeMirrorCopies` post-walk and a
  `SECURITY.md` caveat; no later release. Independent fresh install on
  non-loopback `172.31.2.11:39629` (opt-in) and `39630` (default),
  Chromium `159.0.8154.6`: opt-in output retained
  `<selectedcontent><img src="x" onerror=...>` and executed
  `data-xss="executed"`; default stripped `<selectedcontent>` and did
  not execute (`audit/repro/dompurify-selectedcontent-mirror-xss.mjs`
  / `.txt`). CVSS 3.1 4.7
  `AV:N/AC:H/PR:N/UI:R/S:C/C:L/I:L/A:N`; requires opt-in config,
  `HTMLSelectedContentElement` support, attacker HTML reaching live DOM,
  victim view; default configuration safe. Model
  `DompurifySelectedContentMirror.tla.ts` violates
  `sanitizedOutputHasNoArmedHandlers` after six states. Ports
  `39629`/`39630` closed.
- **`packages/website/bugs/lit-ssr-style-breakout-xss.md`** —
  `@lit-labs/ssr@4.1.0` (latest npm, published
  2026-05-14T03:55:57.753Z) with `lit@3.3.3` (published
  2026-05-14T03:55:58.007Z). Exact-version OSV query returned `{}`; no
  published advisory found. Installed
  `node_modules/@lit-labs/ssr/lib/lit-element-renderer.js:111-116`
  pushes `style.cssText` raw between literal `<style>` and `</style>`
  tags. Dynamic `css` interpolation throws unless wrapped in
  `unsafeCSS`/CSSResult (verified error message), so precondition is
  untrusted CSS reaching element styles as a CSSResult. Upstream PR
  #5459 merge `42d7d267dfecb5aeb5c72207a162b42027f9961a` (`escape
  </style> in serialized element styles`, 2026-12-17T20:18:21Z) adds
  `escapeStyleText` replacing `</(style)` with `<\/$1`, plus a
  test/changeset marking `@lit-labs/ssr` patch; latest npm release
  predates it. Independent fresh install on non-loopback
  `172.31.2.11:39631` rendered
  `<style>main::after { content: "</style><img src=x onerror=...>"; }</style>`,
  and Chromium `159.0.8154.6` executed `data-xss="executed"`
  (`audit/repro/lit-ssr-style-breakout-xss.mjs` / `.txt`). CVSS 3.1 4.7
  `AV:N/AC:H/PR:N/UI:R/S:C/C:L/I:L/A:N`; conditional XSS requiring
  untrusted CSS via `unsafeCSS`/CSSResult and browser SSR consumption,
  not default literal CSS. Model `LitSsrStyleBreakout.tla.ts` violates
  `styleSerializationCannotEscapeStyleElement` after six states. Port
  `39631` closed.

## Better Auth admin field authority — 2026-12-19

- **`packages/website/bugs/better-auth-admin-field-authority-escalation.md`** —
  `better-auth@1.7.31` (latest npm, published 2026-12-18T19:08:40.397Z;
  previous `1.7.30` published 2026-12-07T09:46:15.683Z). Exact-version OSV
  query returned `{}`; package-wide OSV has 26 advisories with fixed
  versions only through `1.7.7`, none covering admin field authority.
  Installed `dist/plugins/admin/routes.mjs:135-215` `createUser` checks
  `user:create` but spreads `ctx.body.data` including caller-chosen `id`
  into `internalAdapter.createUser` at lines 199-204;
  `dist/plugins/admin/has-permission.mjs:3-5` returns true for any ID in
  `opts.adminUserIds`. A custom `creator` role with only
  `defaultAc.newRole({ user: ["create"] })` created a user with
  `id: "reserved-admin-id"` while `adminUserIds: ["reserved-admin-id"]`;
  black-box result: creator `admin/list-users` 403, then created account
  signs in and `admin/list-users` 200, disclosing both users. Independent
  live proof on non-loopback `172.31.2.11:33223` (rerun with fresh
  `better-auth@1.7.31` at `/tmp/opencode/verify-betterauth/node_modules`;
  port closed after; output in
  `audit/repro/better-auth-admin-field-authority.txt`, script
  `audit/repro/better-auth-admin-field-authority.mjs`). Upstream fix
  `6f67584f12db3a8fd72a14f2975774a1e98d1595` (PR #13197, 2026-12-09)
  added `field-authority.ts`; reverted from `main` by
  `bb3d38dab8f410c79332b97eafdff7a344d3321f` (PR #13387, 2026-12-15)
  during the broad post-1.7.30 rollback, and absent from `1.7.31`/main.
  Honest CVSS 3.1 8.8 `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H` under the
  custom-role + unclaimed `adminUserIds` configuration; 7.5 with
  `AC:H`. Model `BetterAuthAdminFieldAuthority.tla.ts` violates
  `createOnlyCallerCannotGrantAdminPermission` after six states; trace
  in `.ts.trace.txt`. Clean focused diff from the reverted fix at
  `error-codes.ts` and `routes.ts` in the page. Repro ports checked
  closed (`33223`).

## EJS sourceURL filename injection — 2026-12-19

- **`packages/website/bugs/ejs-filename-sourceurl-code-injection.md`** —
  `ejs@7.0.2` (latest npm, published 2026-10-18T04:07:24.560Z). Exact-version
  OSV query returned `{}`; package-wide OSV advisories fixed by 2.5.5, 3.1.7,
  3.1.10; none covers `sourceURL`. Installed `lib/cjs/ejs.js:535,574,590-592`
  (esm `587,628,647`) computes `JSON.stringify(opts.filename)` and appends it
  to `//# sourceURL=`. `JSON.stringify` leaves U+2028/U+2029 unescaped; U+2028
  ends the line comment in generated JS, allowing a hoisted function
  declaration overriding `escapeFn` to run on `<%= 1 %>`. Upstream `main`
  `lib/esm/ejs.js` still vulnerable on 2026-12-19; latest file commit
  `3e1e0ac5308c37ac85c61d79f897050720ace49d` (2026-10-18) is a perf refactor.
  Independent fresh `ejs@7.0.2` + `express@5.3.0` server on non-loopback
  `172.31.2.11:39634`: `/render?filename=<U+2028 payload>` returned HTTP 200
  body `"1"` and wrote `id` output to marker
  (`audit/repro/ejs-filename-sourceurl-code-injection.mjs` / `.txt`),
  positive control marker `uid=1000(ubuntu)...`. Precondition:
  application passes attacker-influenced `options.filename` directly to
  `ejs.render`/`ejs.compile`; Express `renderFile` overwrites
  `opts.filename` at line 417, so ordinary file rendering is unaffected.
  Honest CVSS 3.1 8.1 `AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H` under that
  conditional request-influenced path. Model
  `EjsFilenameSourceUrlInjection.tla.ts` violates
  `untrustedFilenameCannotExecuteCode` after seven states; trace in
  `.ts.trace.txt`. Port `39634` closed.

## Roundcube CSS proxy DNS-hostname SSRF — 2026-12-19

- **`packages/website/bugs/roundcube-modcss-dns-ssrf.md`** —
  `roundcube/roundcubemail:1.7.7-apache` (latest published Roundcube release
  1.7.7, tag 2026-11-23, peeled commit
  `3b774bc6272db5eeb680a802d83eb75d86a6fbb6`; image digest
  `sha256:8641bc68a66dac8929aef6782c32c18aa247413a0f0b571e16204039ad2e5497`,
  created 2026-12-17). `program/actions/mail/index.php:1302` proxies remote
  stylesheet links only when `rcube_utils::is_local_url()` returns false;
  `program/lib/Roundcube/rcube_utils.php:428-475` checks literal IP
  ranges, `xip_ip()` wildcard-DNS helper hostnames, and
  `metadata.google.internal`/`localhost`, never resolves arbitrary hostnames. `program/actions/utils/modcss.php:35-61` fetches the stored URL
  with Guzzle before CSS validation. Independent live proof on non-loopback
  `172.31.2.11:39635` with isolated Docker network and internal-only Python
  service aliased `newsletter.attacker.test -> 172.26.0.2`: message with
  literal-IP/localhost controls plus two DNS-hostname links; controls stayed
  direct, two DNS links rewritten to `modcss`, proxy fetch returned HTTP 200
  CSS containing `internal-service-marker`, internal log showed two
  `GuzzleHttp/7` GETs from Roundcube container `172.26.0.4`; plain-text
  response still fetched before 404. Script
  `audit/repro/roundcube-modcss-dns-ssrf.sh` / `.txt`; cleanup verified
  containers/network removed and ports `39635`/`3828` closed. Upstream fix
  `dab623dce08d6cb6fb7104acfa3467957438d09d` (PR #10434, merged 2026-12-06
  08:03:17Z) resolves hostnames, checks `rcube_utils::is_local_ip()`, and
  pins resolved IP for cURL; not in any release after 1.7.7 as of 2026-12-19
  (`release-1.7` 59 commits ahead). Dedupe: OSV 10 advisories all modified
  <=2026-04-14, GitHub repo advisories 0, GitHub Advisory DB has two older unrelated
  CSS-proxy advisories (`GHSA-6pvc-73xq-46hq`, `GHSA-mpw2-q5qr-3w4j`),
  search for `roundcube 1.7.7` returned nothing, NVD checks unrelated. Preconditions: victim opens attacker HTML mail and
  allows remote content (default `show_images=0` at
  `defaults.inc.php:1375`, proof used `_safe=1`); attacker hostname resolves
  to internal target. Honest CVSS 3.1 baseline 4.7
  `AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:N/A:N` (blind request + CSS disclosure);
  6.1 if GET side effects counted (`I:L`); 7.4 with sensitive CSS body
  (`C:H`). Model `RoundcubeModcssDnsSsrf.tla.ts` violates
  `stylesheetProxyNeverReachesInternalService` after eight states; trace
  in `.ts.trace.txt`. Fix diff uses core program hunks from upstream commit.

## @zone-eu/mailsplit non-multipart boundary truncation — 2026-12-19

- **`packages/website/bugs/mailsplit-leaf-boundary-truncation.md`** —
  `@zone-eu/mailsplit@5.4.31` (latest npm, published
  2026-11-15T20:46:58.176Z) pinned exactly by latest `mailparser@3.15.5`
  (published 2026-12-13T17:52:46.617Z) at `mailparser/package.json:95`.
  Exact-version OSV queries for `@zone-eu/mailsplit@5.4.31`,
  `mailparser@3.15.5`, `postal-mime@4.2.1` all `{}`; package-wide
  mailsplit none; mailparser only old `GHSA-7gmj-h9xc-mcxc` fixed 3.9.3.
  Installed `lib/mime-node.js:251-255` computes `multipart` but
  `:262-265` sets `this._boundary` from any `boundary=` parameter without
  checking `this.multipart`; `lib/message-splitter.js:463-467,593-610`
  then splits leaf at matching `--X` line. Upstream fix
  `aca46e359b971b9dbc1f92eef26c2e0ce8ff2690` (2026-12-19 00:12:47 +0200,
  `fix: honour a boundary parameter only on a multipart part`) adds
  `&& this.multipart` plus leaf tests; commit message says
  `Fixes GHSA-pggg-4f59-cwj6`, but GHSA URL and OSV vuln lookup returned
  404 on 2026-12-19 and fix is not in any npm release. Independent fresh
  install exact versions served on non-loopback `172.31.2.11:39636`:
  `/scan` mailparser reported `clean` with 41 HTML bytes / 20-byte
  attachment prefix, `/reference` postal-mime saw 155 HTML bytes /
  86-byte attachment with hidden markers.
  Script `audit/repro/mailsplit-leaf-boundary-truncation.mjs` / `.txt`;
  port `39636` closed after run. Honest CVSS 3.1 5.3
  `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:N` as parser differential; 6.5
  `UI:R` or 7.5 `UI:N` when scanner trusts truncated output while
  recipient sees full message. Not standalone RCE/auth bypass. Model
  `MailsplitLeafBoundaryTruncation.tla.ts` violates
  `scannerSeesEveryByteRecipientSees`; trace in `.ts.trace.txt`.
  Dedupe: no prior mailsplit or GHSA-pggg-4f59-cwj6 mention in
  ledger/bugs/lane reports; earlier mailparser references unrelated.

## protobufjs inherited-property option write — 2026-12-19

- **`packages/website/bugs/protobufjs-option-path-inherited-write.md`** —
  `protobufjs@8.8.1` (latest npm, published 2026-10-11T17:12:37Z). Exact
  OSV query `{}`; package-wide separate `CVE-2026-144580` is unrelated
  digit-leading field name issue. Installed `src/util.js:224-251`
  `util.setProperty` rejects only `__proto__`/`prototype`/`constructor`
  then descends `dst[part]` without own-property check; call chain
  `src/parse.js:805,911-913`, `src/object.js:313-335` (and features
  `288-294`), same code `dist/protobuf.js:8352`. Independent fresh
  install live proof on non-loopback `172.31.2.11:39637`: payload A
  `option (foo).toString.injected = "x"` set
  `Object.prototype.toString.injected = "x"` (own prop true); payload B
  `option (foo).hasOwnProperty.call = "x"` replaced
  `Object.prototype.hasOwnProperty.call` with array, direct call and
  subsequent `protobuf.parse` threw `TypeError: Object.prototype.hasOwnProperty.call is not a function`.
  Script `audit/repro/protobufjs-util-setproperty-inherited-write.mjs` /
  `.txt`; port `39637` closed. Upstream master still `8.8.1` and
  unguarded on 2026-12-19; open PRs #2457 (2026-11-17) and #2472
  (2026-12-05) add own-property check, neither merged. Honest CVSS 3.1
  8.1 `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:H` (global state mutation +
  process-wide DoS; no RCE/confidentiality proven); precondition
  untrusted `.proto` schema options. Model
  `ProtobufjsInheritedOptionWrite.tla.ts` violates
  `parsingSchemaLeavesGlobalsIntact` after six states; trace in
  `.ts.trace.txt`. Dedupe: only prior protobufjs mention was
  lane-jsrce expression/sandbox negative, no prior option-path finding.

## Caddy opaque target path guard bypass — 2026-12-19

- **`packages/website/bugs/caddy-opaque-target-path-guard-bypass.md`** —
  Latest official `caddy:2.11.9` Docker image (digest
  `caddy@sha256:ba5419d52b77fc3e52d78418342ed27f009d9d36dbae790d12a5dfbbde1b4ab7`,
  created 2026-11-05) / GitHub release `v2.11.9` (published
  2026-11-05, tag `0d98caea58`). Independent live proof on non-loopback
  `172.31.2.11:39639` using official `caddy:2.11.9` + `nginx:alpine`:
  plain protected `/admin/secret` without creds 401, with creds 200;
  opaque request `GET http:http://opaque.example/admin/secret HTTP/1.1`
  without creds returned 200 `ADMIN_SECRET_FROM_BACKEND`; backend nginx
  log showed `"GET http://opaque.example/admin/secret HTTP/1.1" 200 26
  "-" "-"`. In v2.11.9 `modules/caddyhttp/matchers.go:435-442` matches
  `r.URL.Path`; `modules/caddyhttp/server.go:554` `ServeHTTP` has no
  opaque check; `modules/caddyhttp/reverseproxy/reverseproxy.go:1642-1660`
  clears `Scheme` and `Host` but not `Opaque`. Go parses opaque target
  with empty `URL.Path`, bypassing `@admin path /admin/*` + `basic_auth`;
  proxy forwards opaque value as absolute-form target, nginx serves
  `/admin/secret`. Script `audit/repro/caddy-opaque-target-path-guard-bypass.sh`
  / `.txt`; port `39639` closed and containers removed. Upstream fix
  commit `13ae3457cfe6f88be48555e071b4f0a9553990f6` (`caddyhttp: reject
  opaque targets before routing and proxying`, committed 2026-11-11,
  addresses scan report `e17d2fcd-d50c-4d68-82d1-96519a437a24`, no
  associated PR) rejects `r.URL.Opaque != ""` with 400 and clears
  `newURL.Opaque`; present in master, not in latest tag/release
  `v2.11.9`. Exact OSV Go query for `github.com/caddyserver/caddy/v2`
  `2.11.9` returned `{}`; package-wide 35 OSV advisories none opaque;
  repository 23 advisories none opaque. Preconditions path-scoped
  security handler before `reverse_proxy`, absolute-URI-resolving backend,
  raw HTTP/1.1 control. Honest CVSS 3.1 baseline 7.5
  `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N`; 9.1 if protected routes allow
  writes. Model `CaddyOpaqueTargetPathBypass.tla.ts` violates
  `pathGuardBlocksUnguardedAccess` at State 7 after six actions; trace in
  `.ts.trace.txt`. Dedupe: ledger only unrelated Caddy comment in
  web-terminal page; no prior caddy finding.

## Lightning CSS native crashes and parse DoS — 2026-12-19

- **`packages/website/bugs/lightningcss-crafted-css-native-crash.md`** —
  `lightningcss@1.33.0` / `lightningcss-linux-x64-gnu@1.33.0` (latest
  npm and GitHub release, published 2026-07-20T05:11:09.509Z). Exact
  OSV query `{}`; package-wide OSV zero advisories; repo GitHub
  advisories zero. Independent fresh install live proof on non-loopback
  `172.31.2.11:39640`: 62-byte `calc((100dvh - 10.5rem) + (4vh + 230px))`
  killed child with `SIGSEGV` (also reproduces with `minify: false`); 89-byte
  `linear-gradient(oklch(0% 0 0), light-dark(currentcolor, red))` with
  Chrome 90 targets panicked at `src/values/color.rs:517:47` (`to_rgb().unwrap()`
  on `Err(())`) and `SIGABRT`; nested calc depth 14/16/18/20 took
  53.5/252.8/1031.9/4833.9 ms (about 4x per +2 depth). Script
  `audit/repro/lightningcss-crafted-css-crash.mjs` / `.txt`; port
  `39640` closed. Upstream unreleased fixes on main: PR #1245 merge
  `6c0df7c432e27c7b0109492936a5798b6f30fde7` (2026-12-08) fixes calc
  segfault (public issue #910), PR #1311 merge
  `fb6f8e6708a1c0320b6f3166e016c8a5b07f6c44` (2026-11-25) fixes
  currentColor fallback panic, PRs #1383/#1390/#1434 (2026-11-24..12-13)
  fix nested parse complexity; none in npm release. Preconditions:
  untrusted CSS reaches transform(), native binding; panic needs legacy
  targets + light-dark(currentcolor), segfault needs no special option.
  Honest CVSS
  3.1 baseline 7.5 `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` conditional on
  untrusted CSS; availability only, no RCE/memory disclosure proven.
  Model `LightningcssCraftedCssAbort.tla.ts` violates
  `cssTransformSurvivesUntrustedStylesheet` at State 7 after six actions;
  trace in `.ts.trace.txt`. Dedupe: no prior lightningcss mention in
  ledger/bugs/lane reports.

## csv-parse duplicate-column quadratic grouping — 2026-12-19

- **`packages/website/bugs/csv-parse-duplicate-column-quadratic.md`** —
  `csv-parse@7.0.3` (latest npm, published 2026-09-25T12:16:18.480Z).
  Exact OSV query `{}`; package-wide two older advisories
  `GHSA-582f-p4pg-xc74` fixed 4.4.6 and `GHSA-8cw4-87c7-c6xx` fixed
  7.0.2; repo only latter. Installed `lib/api/index.js:592-608` and
  `dist/cjs/sync.cjs:1625` copy accumulated grouped array with
  `obj[name].concat(record[i])` on every duplicate column under
  `columns:true` + `group_columns_by_name:true`. Independent fresh
  install live proof on non-loopback `172.31.2.11:39641`: duplicate
  n=4000/8000/16000/32000 took 76.7/240.6/812.3/5049.9 ms
  (436889 bytes at 32000), unique 16000 control 265779 bytes took
  76.8 ms. Script `audit/repro/csv-parse-duplicate-column-quadratic.mjs`
  / `.txt`; port `39641` closed. Upstream PR #584 merged commit
  `2a23e5d84896d9e726937aee005d641ee5e01239` 2026-12-14T12:36:03Z
  changing source to push in place and adding 10000-column test; PR notes
  dist bundles need regeneration before publishing; npm latest still
  7.0.3. Preconditions columns:true + group_columns_by_name:true and
  untrusted CSV. Honest CVSS 3.1 baseline 5.3
  `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L`; 7.5 if remote worker starvation
  scored A:H. Availability only, record content correct.
  Model `CsvParseDuplicateColumnQuadratic.tla.ts` violates
  `duplicateColumnsParseResponsively` at State 7 after six actions;
  trace in `.ts.trace.txt`. Dedupe: no prior csv-parse mention in
  ledger/bugs/lane reports.
