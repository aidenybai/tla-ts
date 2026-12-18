// Does any live Next.js site answer differently when a cookie name appears
// twice? The middleware reads the first copy and the app reads the last, so a
// duplicated name can split the two. Public sites need no login for this: an
// i18n or theme middleware makes the split visible on its own.
//
//   node audit/repro/duplicate-cookie-live.mjs
const sites = [
  "https://cal.com/",
  "https://turbo.build/",
  "https://clerk.com/",
  "https://www.prisma.io/",
  "https://payloadcms.com/",
  "https://nextjs.org/docs",
  "https://ui.shadcn.com/docs",
];
const names = [
  "NEXT_LOCALE",
  "next-auth.session-token",
  "__session",
  "session",
  "theme",
  "lang",
  "vercel_jwt",
  "did",
];

const ask = async (site, cookie) => {
  try {
    const response = await fetch(site, {
      redirect: "manual",
      headers: { "user-agent": "duplicate-cookie-probe", ...(cookie ? { cookie } : {}) },
    });
    const body = await response.text();
    const title = /<title[^>]*>([^<]*)/i.exec(body)?.[1]?.slice(0, 60) ?? "";
    const lang = /<html[^>]*lang="([^"]*)/i.exec(body)?.[1] ?? "";
    return {
      mark: `${response.status} ${response.headers.get("location") ?? "-"} ${body.length} lang=${lang} ${title}`,
    };
  } catch (error) {
    return { mark: `ERR ${error.cause?.code ?? error.name}` };
  }
};

let splits = 0;
for (const site of sites) {
  const base = await ask(site, "");
  for (const name of names) {
    const single = await ask(site, `${name}=en`);
    const first = await ask(site, `${name}=de; ${name}=en`);
    const last = await ask(site, `${name}=en; ${name}=de`);
    const marks = [single.mark, first.mark, last.mark];
    const differs = marks[0] !== marks[1] || marks[1] !== marks[2];
    if (!differs) continue;
    splits += 1;
    console.log(`${site}  cookie ${name}  (baseline ${base.mark})`);
    console.log(`  one copy            ${marks[0]}`);
    console.log(`  duplicate, de first ${marks[1]}`);
    console.log(`  duplicate, en first ${marks[2]}`);
  }
}
console.log(
  splits === 0 ? "no split on any site" : `${splits} cookie names split two live responses`,
);
