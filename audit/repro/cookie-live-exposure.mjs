// Which live Next apps are structurally exposed to the duplicate-cookie
// matcher bypass? Three facts decide it, and all three are visible from
// outside: the site is Next, a Proxy gate answers 3xx to a client with no
// session, and the cookie that gate reads is not `__Host-` prefixed. A
// `__Host-` cookie cannot be duplicated at a second path or domain, so it is
// the one shape this bug cannot reach; every other session cookie can be.
//
//   node audit/repro/cookie-live-exposure.mjs [site ...]
const sites = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "https://cal.com",
      "https://clerk.com",
      "https://vercel.com",
      "https://www.prisma.io",
      "https://supabase.com",
      "https://turso.tech",
      "https://www.raycast.com",
      "https://www.mintlify.com",
      "https://www.figma.com",
      "https://strapi.io",
      "https://hashnode.com",
      "https://www.apollographql.com",
      "https://hasura.io",
      "https://render.com",
      "https://www.meilisearch.com",
      "https://keystonejs.com",
      "https://ui.shadcn.com",
      "https://www.mongodb.com",
      "https://www.digitalocean.com",
      "https://www.elastic.co",
      "https://zod.dev",
      "https://react.dev",
      "https://graphql.org",
      "https://prismic.io",
    ];
const gated = ["/settings", "/dashboard", "/admin", "/account", "/workspace"];

const ask = async (url) => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "exposure-probe" },
    });
    const body = await response.text();
    return {
      status: response.status,
      location: response.headers.get("location") ?? "",
      setCookies: response.headers.getSetCookie?.() ?? [],
      isNext:
        (response.headers.get("vary") ?? "").includes("next-router") ||
        body.includes("/_next/static/"),
    };
  } catch (error) {
    return {
      status: "ERR",
      location: error.cause?.code ?? error.name,
      setCookies: [],
      isNext: false,
    };
  }
};

const rows = [];
for (const site of sites) {
  const home = await ask(`${site}/`);
  if (!home.isNext) {
    rows.push({ site, isNext: false });
    continue;
  }
  let gate = null;
  for (const path of gated) {
    const attempt = await ask(site + path);
    if (typeof attempt.status === "number" && attempt.status >= 300 && attempt.status < 400) {
      gate = { path, status: attempt.status, location: attempt.location.slice(0, 40) };
      break;
    }
  }
  const cookies = home.setCookies.map((line) => line.split(";")[0].split("=")[0]);
  const scoped = home.setCookies.map((line) => {
    const name = line.split("=")[0];
    const path = /;\s*path=([^;]*)/i.exec(line)?.[1] ?? "-";
    const domain = /;\s*domain=([^;]*)/i.exec(line)?.[1] ?? "-";
    const secure = /;\s*secure/i.test(line);
    return { name, path, domain, secure };
  });
  rows.push({ site, isNext: true, gate, cookies, scoped });
}

const exposed = rows.filter((row) => row.isNext && row.gate);
const prefixed = exposed.filter((row) => row.cookies.some((name) => name.startsWith("__Host-")));
for (const row of rows) {
  if (!row.isNext) {
    console.log(`${row.site.padEnd(28)} not next`);
    continue;
  }
  const gate = row.gate
    ? `${row.gate.status} ${row.gate.path} -> ${row.gate.location}`
    : "no logged-out gate";
  console.log(`${row.site.padEnd(28)} ${gate}`);
  for (const cookie of row.scoped) {
    console.log(
      `  ${cookie.name.padEnd(34)} path=${cookie.path.padEnd(6)} domain=${cookie.domain.padEnd(14)} secure=${cookie.secure}`,
    );
  }
}
console.log(
  `\n${exposed.length}/${rows.length} scanned sites are Next with a cookie-gated route; ${prefixed.length} set a __Host- cookie and are immune by shape`,
);
