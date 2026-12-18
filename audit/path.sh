#!/usr/bin/env bash
# Does the proxy matcher see the same pathname the router resolves? Runs the fuzz
# corpus with an unconditional matcher and flags any page rendered under /admin
# while the matcher saw a pathname outside /admin.
set -euo pipefail
LAB=${1:-/tmp/opencode/nextlab}
cd "$LAB"
cat > proxy.ts <<'TS'
import { NextResponse, type NextRequest } from "next/server";
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-guard-path", encodeURIComponent(request.nextUrl.pathname));
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/:path*"] };
TS
cat > app/admin/page.tsx <<'TSX'
import { headers } from "next/headers";
export default async function Admin() {
  const h = await headers();
  return <main>SECRET guard={h.get("x-guard-path") ?? "absent"}</main>;
}
TSX
cat > fuzz.mjs <<'JS'
import net from "node:net";
const port = 3200;
const raw = (path) => new Promise((resolve) => {
  const s = net.connect(port, "127.0.0.1");
  let d = "";
  s.setTimeout(8000);
  s.on("connect", () => s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
  s.on("data", (c) => (d += c.toString("latin1")));
  s.on("timeout", () => s.destroy());
  s.on("close", () => resolve(d));
  s.on("error", () => resolve(d));
});
const bases = ["admin","Admin","admin/","admin/.","admin/..","admin/nested","admin%2Fnested","admin%2F","%2Fadmin","admin%00","admin%20","admin;","admin/.json","admin.json","admin.rsc","admin/index","admin..","admin%2e","admin/%2e%2e/admin"];
const paths = new Set();
for (const b of bases) for (const prefix of ["/", "//", "/x/../", "/x/%2e%2e/", "/./"]) paths.add(prefix + b);
paths.add("//admin"); paths.add("///admin"); paths.add("/admin/?q=1"); paths.add("/admin#frag"); paths.add("/admin?q=1&r=2");
let disagreements = 0;
for (const path of paths) {
  const r = await raw(path);
  const status = /^HTTP\/1\.1 (\d{3})/.exec(r)?.[1] ?? "???";
  const body = r.slice(r.indexOf("\r\n\r\n") + 4).replace(/<!--.*?-->/gs, "");
  const isAdmin = body.includes("SECRET") && !body.includes("SECRET-");
  const guard = /guard=([^\s<]*)/.exec(body)?.[1] ?? "absent";
  const decoded = guard === "absent" ? "absent" : decodeURIComponent(guard);
  const bypass = isAdmin && !(decoded === "/admin" || decoded.startsWith("/admin/"));
  if (bypass) disagreements++;
  if (isAdmin || status !== "308") console.log(`${status} ${isAdmin ? "ADMIN" : "other"} guard=${guard.padEnd(20)} ${path}${bypass ? "  <== BYPASS" : ""}`);
}
console.log(`\n${paths.size} paths, ${disagreements} disagreements`);
JS
npx next build >/dev/null
(fuser -k 3200/tcp 2>/dev/null || true) || true
npx next start -p 3200 >server.log 2>&1 &
sleep 4
node fuzz.mjs
