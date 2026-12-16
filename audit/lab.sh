#!/usr/bin/env bash
# Builds the Next.js lab used by the ledger rows and the repros next to it.
# Usage: ./audit/lab.sh [dir]   (default /tmp/opencode/nextlab, port 3200)
# Requires network for the first install.
set -euo pipefail
LAB=${1:-/tmp/opencode/nextlab}
mkdir -p "$LAB/app/admin/auth" "$LAB/app/admin" "$LAB/app/api/secret" "$LAB/app/api/echo"
cd "$LAB"
[ -d node_modules/next ] || npm i next@16.5.2 react@19.2.0 react-dom@19.2.0 --no-audit --no-fund
cat > package.json <<'JSON'
{ "name": "nextlab", "private": true, "dependencies": { "next": "16.5.2", "react": "19.2.0", "react-dom": "19.2.0" } }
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
# The matcher under test. Swap this file for the other repros.
cat > proxy.ts <<'TS'
import { NextResponse, type NextRequest } from "next/server";
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-proxy-ran", "yes");
  return NextResponse.next({ request: { headers } });
}
export const config = {
  matcher: [
    { source: "/admin/auth", has: [{ type: "cookie", key: "constructor" }] },
    { source: "/api/secret", has: [{ type: "cookie", key: "toString", value: "1" }] },
  ],
};
TS
cat > next.config.ts <<'TS'
import type { NextConfig } from "next";
const config: NextConfig = {};
export default config;
TS
npx next build >/dev/null
(fuser -k 3200/tcp 2>/dev/null || true) || true
npx next start -p 3200 >server.log 2>&1 &
sleep 4
echo "lab up on :3200"
