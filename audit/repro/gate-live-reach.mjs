// A gate that answers 307 to everyone proves nothing about cookie precedence,
// because a client with no session never satisfies it either way. This finds
// gates a logged-out client can actually move: a route that answers 3xx
// anonymously and answers differently once one cookie is present, which is the
// only place a duplicate name can make the gate and the page disagree.
//
//   node audit/repro/gate-live-reach.mjs [site ...]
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
    ];
const paths = ["/settings", "/dashboard", "/admin", "/account", "/projects", "/workspace", "/app"];
const common = [
  "session",
  "token",
  "auth",
  "user",
  "role",
  "theme",
  "lang",
  "NEXT_LOCALE",
  "vercel_jwt",
  "__session",
];
const probe = ["1", "true", "a"];

const ask = async (url, cookie) => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "gate-reach-probe", ...(cookie === null ? {} : { cookie }) },
    });
    const body = await response.text();
    return {
      status: response.status,
      location: (response.headers.get("location") ?? "-").replace(/\d{4,}/g, "#"),
      setCookies: response.headers.getSetCookie?.() ?? [],
      length: body.length,
    };
  } catch (error) {
    return { status: "ERR", location: error.cause?.code ?? error.name, setCookies: [], length: 0 };
  }
};

const reached = [];
for (const site of sites) {
  const home = await ask(site, null);
  if (home.status === "ERR") {
    console.log(`${site.padEnd(24)} ${home.location}`);
    continue;
  }
  const names = [...new Set([...home.setCookies.map((line) => line.split("=")[0]), ...common])];
  for (const path of paths) {
    const url = site + path;
    const anonymous = await ask(url, null);
    if (typeof anonymous.status !== "number" || anonymous.status < 300 || anonymous.status >= 400)
      continue;
    const opens = [];
    for (const name of names) {
      for (const value of probe) {
        const attempt = await ask(url, `${name}=${value}`);
        if (attempt.status === anonymous.status && attempt.location === anonymous.location)
          continue;
        opens.push({ name, value, attempt });
        break;
      }
    }
    console.log(
      `${site.padEnd(24)} ${path.padEnd(11)} anon ${anonymous.status} ${anonymous.location}`,
    );
    for (const open of opens) {
      console.log(
        `  ${open.name}=${open.value} -> ${open.attempt.status} ${open.attempt.location} ${open.attempt.length}B`,
      );
      reached.push({ site, path, ...open });
    }
    if (opens.length === 0)
      console.log(`  no single cookie opens it (names tried: ${names.length})`);
  }
}

console.log(
  reached.length === 0
    ? "\nno logged-out gate accepted a cookie"
    : `\n${reached.length} gates answered a cookie a logged-out client can send`,
);
