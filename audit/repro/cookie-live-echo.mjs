// The cleanest live tell for a server-side cookie read is the value coming
// back: set a cookie to a unique sentinel and look for the sentinel in the
// HTML. A page that echoes a cookie can be asked which copy it echoed, which
// is the whole question — the matcher reads the first copy and `cookies()`
// reads the last.
//
//   node audit/repro/cookie-live-echo.mjs [site ...]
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
    ];
const sentinel = "S3NT1NEL7";
const names = [
  "NEXT_LOCALE",
  "theme",
  "lang",
  "locale",
  "currency",
  "country",
  "region",
  "did",
  "user",
  "sid",
  "session",
  "token",
];

const ask = async (site, cookie) => {
  try {
    const response = await fetch(`${site}/`, {
      redirect: "manual",
      headers: { "user-agent": "cookie-echo-probe", ...(cookie === null ? {} : { cookie }) },
    });
    const body = await response.text();
    return {
      status: response.status,
      setCookies: response.headers.getSetCookie?.() ?? [],
      body,
    };
  } catch (error) {
    return { status: "ERR", setCookies: [], body: "" };
  }
};

for (const site of sites) {
  const home = await ask(site, null);
  if (home.status !== 200) {
    console.log(`${site.padEnd(30)} ${home.status}`);
    continue;
  }
  const own = [...new Set(home.setCookies.map((line) => line.split("=")[0]))];
  const echoes = [];
  for (const name of [...own, ...names]) {
    const probe = await ask(site, `${name}=${sentinel}`);
    if (!probe.body.includes(sentinel)) continue;
    const first = await ask(site, `${name}=${sentinel}AAA; ${name}=${sentinel}BBB`);
    const second = await ask(site, `${name}=${sentinel}BBB; ${name}=${sentinel}AAA`);
    echoes.push({
      name,
      mirrors: probe.body.split(sentinel).length - 1,
      firstEchoes:
        /AAA/.test(first.body) && !/BBB/.test(first.body)
          ? "AAA"
          : /BBB/.test(first.body)
            ? "BBB"
            : "both",
      secondEchoes:
        /BBB/.test(second.body) && !/AAA/.test(second.body)
          ? "BBB"
          : /AAA/.test(second.body)
            ? "AAA"
            : "both",
    });
  }
  console.log(
    `${site.padEnd(30)} own=${own.join(",") || "none"} echo=${echoes.map((echo) => echo.name).join(",") || "none"}`,
  );
  for (const echo of echoes) {
    console.log(
      `  ${echo.name}: seen ${echo.mirrors}x, first copy then second -> page used ${echo.firstEchoes}, second then first -> page used ${echo.secondEchoes}`,
    );
  }
}
