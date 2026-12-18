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
  `ioredis@6.2.0`: uppercase `REDISS://` disables TLS fixed `00b6255`, ~7.4 conditional.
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
