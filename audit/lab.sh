#!/usr/bin/env bash
# Builds the Next.js lab used by the ledger rows and the repros next to it.
# Usage: ./audit/lab.sh [dir] [port]   (default /tmp/opencode/nextlab on port 3200)
# Requires network for the first install.
set -euo pipefail
LAB=${1:-/tmp/opencode/nextlab}
PORT=${2:-3200}
mkdir -p "$LAB/app/admin/auth" "$LAB/app/admin" "$LAB/app/api/secret" "$LAB/app/api/echo" \
  "$LAB/app/who" "$LAB/app/both" "$LAB/app/gated" "$LAB/app/deep" "$LAB/app/echo-wrap" \
  "$LAB/app/override" "$LAB/app/boom" "$LAB/app/tenant" "$LAB/app/api/orders"
cd "$LAB"
NEXT=${NEXT:-16.5.2}
[ -d node_modules/next ] || npm i "next@$NEXT" react@19.2.0 react-dom@19.2.0 --no-audit --no-fund
cat > package.json <<JSON
{ "name": "nextlab", "private": true, "dependencies": { "next": "$NEXT", "react": "19.2.0", "react-dom": "19.2.0" } }
JSON
cat > app/layout.tsx <<'TSX'
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html><body>{children}</body></html>;
}
TSX
cat > app/page.tsx <<'TSX'
export default function Home() { return <main>HOME</main>; }
TSX
cat > app/admin/page.tsx <<'TSX'
import { headers } from "next/headers";
export default async function Admin() {
  const h = await headers();
  return <main>AUTH page cookie={h.get("x-cookie") ?? "none"} proxy={h.get("x-proxy-ran") ?? "absent"}</main>;
}
TSX
cat > app/admin/auth/page.tsx <<'TSX'
import { cookies, headers } from "next/headers";
export default async function Auth() {
  const jar = await cookies();
  const h = await headers();
  return <main>AUTH page cookie={jar.get("constructor")?.value ?? "none"} proxy={h.get("x-proxy-ran") ?? "absent"}</main>;
}
TSX
cat > app/api/secret/route.ts <<'TS'
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return Response.json({ proxy: req.headers.get("x-proxy-ran") ?? "absent" });
}
TS
cat > app/api/echo/route.ts <<'TS'
export const dynamic = "force-dynamic";
export async function GET(req: Request) { return Response.json(Object.fromEntries(req.headers)); }
TS
cat > app/who/page.tsx <<'TSX'
import { cookies } from "next/headers";
export const dynamic = "force-dynamic";
export default async function Who({ searchParams }: { searchParams: Promise<{ u?: string }> }) {
  const { u } = await searchParams;
  const jar = await cookies();
  return <main>who.{u ?? "none"}.session.{jar.get("session")?.value ?? "none"}.</main>;
}
TSX
# A route handler that sets Content-Length itself, for the dual-framing probe.
cat > app/both/route.ts <<'TS'
export function GET() {
  return new Response("hello", { headers: { "Content-Length": "5", "Content-Type": "text/plain" } });
}
TS
# A cookie-conditioned matcher and the page that reads the same cookie.
cat > app/gated/page.tsx <<'TSX'
import { cookies, headers } from "next/headers";
export const dynamic = "force-dynamic";
export default async function Gated() {
  const jar = await cookies();
  const h = await headers();
  return <main>role.[{jar.get("role")?.value ?? "none"}]. gate.[{h.get("x-gate") ?? "skipped"}].</main>;
}
TSX
# A Server Action that takes one argument, for the deep-nesting probe.
cat > app/deep/page.tsx <<'TSX'
import { deepAction } from "./actions";
export default function Deep() {
  return <main>deep page<button formAction={deepAction}>go</button></main>;
}
TSX
cat > app/deep/actions.ts <<'TS'
"use server";
export async function deepAction(value: unknown): Promise<void> {
  console.log("ACTION RAN", typeof value);
}
TS
# A page that reads headers the Proxy sets, for the override and method probes.
cat > app/override/page.tsx <<'TSX'
import { headers } from "next/headers";
export const dynamic = "force-dynamic";
export default async function Override() {
  const h = await headers();
  return <main>xuser.[{h.get("x-user") ?? "none"}]. proxy.[{h.get("x-proxy-ran") ?? "absent"}]. test.[{h.get("x-test") ?? "none"}].</main>;
}
TSX
# A page that throws, for the cache-header probe.
cat > app/boom/page.tsx <<'TSX'
export const dynamic = "force-dynamic";
export default function Boom() {
  throw new Error("boom");
}
TSX
# A page that trusts the identity header the Proxy sets, for the escalation probe.
cat > app/tenant/page.tsx <<'TSX'
import { headers } from "next/headers";
export const dynamic = "force-dynamic";
export default async function Tenant() {
  const h = await headers();
  return <main>tenant.[{h.get("x-tenant") ?? "headers-from-client"}].</main>;
}
TSX
# Per-tenant state that the Proxy's identity header writes into, for the write probe.
cat > app/api/orders/route.ts <<'TS'
export const dynamic = "force-dynamic";
const orders = new Map<string, Set<string>>();
export async function POST(request: Request) {
  const tenant = request.headers.get("x-tenant") ?? "none";
  const list = orders.get(tenant) ?? new Set<string>();
  list.add(await request.text());
  orders.set(tenant, list);
  return Response.json({ tenant, list: [...list] });
}
export async function GET(request: Request) {
  const tenant = request.headers.get("x-tenant") ?? "none";
  return Response.json({ tenant, list: [...(orders.get(tenant) ?? [])] });
}
TS
# A Server Action that takes a FormData argument, for the part-order probe.
cat > app/echo-wrap/page.tsx <<'TSX'
"use client";
import { useState } from "react";
import { echoAction } from "./actions";
export default function Wrap() {
  const [state, setState] = useState<unknown>(null);
  return (
    <main>
      echo wrap
      <form
        action={async (form: FormData) => {
          setState(await echoAction(form));
        }}
      >
        <button>go</button>
      </form>
      <pre>{JSON.stringify(state)}</pre>
    </main>
  );
}
TSX
cat > app/echo-wrap/actions.ts <<'TS'
"use server";
export async function echoAction(form: FormData) {
  return { polluted: "clean", _kind: "FormData", entries: [...form.entries()] };
}
TS
# The matcher under test. Swap this file for the other repros.
cat > proxy.ts <<'TS'
import { NextResponse, type NextRequest } from "next/server";
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-proxy-ran", "yes");
  headers.set("x-gate", "ran");
  headers.set("x-user", "real-user");
  const tenant = request.cookies.get("tenant")?.value ?? "unset";
  headers.set("x-tenant", tenant);
  return NextResponse.next({ request: { headers } });
}
export const config = {
  matcher: [
    { source: "/admin/auth", has: [{ type: "cookie", key: "constructor" }] },
    { source: "/api/secret", has: [{ type: "cookie", key: "toString", value: "1" }] },
    { source: "/gated", has: [{ type: "cookie", key: "role", value: "admin" }] },
    { source: "/override" },
    { source: "/tenant", has: [{ type: "cookie", key: "tenant", value: "acme" }] },
    { source: "/api/orders", has: [{ type: "cookie", key: "tenant", value: "acme" }] },
  ],
};
TS
cat > next.config.ts <<'TS'
import type { NextConfig } from "next";
const config: NextConfig = {};
export default config;
TS
npx next build >/dev/null
(fuser -k "$PORT"/tcp 2>/dev/null || true) || true
npx next start -p "$PORT" >server.log 2>&1 &
sleep 4
action_id() { grep -roh '"[0-9a-f]\{40,\}"' ".next/server/app/$1" | head -1 | tr -d '"'; }
echo "lab up on :$PORT"
echo "deep action id: $(action_id deep)"
echo "echo-wrap action id: $(action_id echo-wrap)"
