// Which live gate reads a cookie a client can send? Instead of guessing
// values, this asks each gated site for its own visitors and echoes the real
// values back. A gate that answers differently to its own cookie is a gate a
// client can satisfy, and only those can be attacked with a duplicate.
//
//   node audit/repro/gate-live-reads.mjs [site ...]
const sites = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "https://cal.com",
      "https://clerk.com",
      "https://vercel.com",
      "https://supabase.com",
      "https://hashnode.com",
      "https://www.raycast.com",
      "https://turso.tech",
      "https://www.mintlify.com",
      "https://www.figma.com",
      "https://www.prisma.io",
      "https://www.meilisearch.com",
      "https://graphql.org",
      "https://www.digitalocean.com",
      "https://www.elastic.co",
      "https://strapi.io",
      "https://render.com",
      "https://www.apollographql.com",
      "https://hasura.io",
      "https://keystonejs.com",
      "https://ui.shadcn.com",
    ];
const gated = ["/settings", "/dashboard", "/admin", "/account", "/workspace", "/app", "/projects"];

const ask = async (url, cookie) => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "gate-reads-probe", ...(cookie === null ? {} : { cookie }) },
    });
    const body = await response.text();
    return {
      status: response.status,
      location: (response.headers.get("location") ?? "-").replace(/\d{4,}/g, "#"),
      length: body.length,
      setCookies: response.headers.getSetCookie?.() ?? [],
    };
  } catch (error) {
    return { status: "ERR", location: error.cause?.code ?? error.name, length: 0, setCookies: [] };
  }
};

const mark = (result) => `${result.status} ${result.location} ${result.length}`;

let readers = 0;
for (const site of sites) {
  const home = await ask(`${site}/`, null);
  if (home.status === "ERR") {
    console.log(`${site.padEnd(28)} ${home.location}`);
    continue;
  }
  const pairs = home.setCookies
    .map((line) => {
      const [pair] = line.split(";");
      return (
        pair.slice(0, pair.indexOf("=") + 1) +
        pair.slice(pair.indexOf("=") + 1, pair.indexOf("=") + 41)
      );
    })
    .filter((pair) => pair.length > 2 && pair.endsWith("=") === false);

  let gate = null;
  for (const path of gated) {
    const attempt = await ask(site + path, null);
    if (typeof attempt.status === "number" && attempt.status >= 300 && attempt.status < 400) {
      gate = { path, anonymous: attempt };
      break;
    }
  }
  if (gate === null) {
    console.log(`${site.padEnd(28)} no logged-out gate`);
    continue;
  }

  const opened = [];
  for (const pair of pairs) {
    const attempt = await ask(site + gate.path, pair);
    if (mark(attempt) !== mark(gate.anonymous)) {
      const name = pair.slice(0, pair.indexOf("="));
      const probe = await ask(site + gate.path, `${name}=; ${pair}`);
      opened.push({ pair, attempt, reverse: probe });
      readers += 1;
    }
  }
  console.log(
    `${site.padEnd(28)} ${gate.path} anon ${gate.anonymous.status} ${gate.anonymous.location}  own=${pairs.length} changed=${opened.length}`,
  );
  for (const open of opened) {
    console.log(`  ${open.pair.slice(0, 44)}`);
    console.log(`    alone     ${mark(open.attempt)}`);
    console.log(
      `    empty;real ${mark(open.reverse)}${mark(open.reverse) === mark(open.attempt) ? "" : "   <- reads the first copy"}`,
    );
  }
}

console.log(`\n${readers} own cookies changed a gate answer`);
