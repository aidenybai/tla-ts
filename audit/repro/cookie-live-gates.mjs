// Does the duplicate-cookie split happen on a real site? A gate has to exist
// first, so this finds redirecting routes, learns each site's own cookie names
// from its Set-Cookie headers, and then asks whether a second copy of one of
// those names changes what the gate answers.
//
//   node audit/repro/cookie-live-gates.mjs [site ...]
const sites = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "https://cal.com",
      "https://app.cal.com",
      "https://dub.co",
      "https://resend.com",
      "https://clerk.com",
      "https://vercel.com",
      "https://turbo.build",
      "https://www.prisma.io",
      "https://supabase.com",
      "https://neon.tech",
      "https://turso.tech",
      "https://drizzle.team",
      "https://payloadcms.com",
      "https://medusajs.com",
      "https://www.sanity.io",
      "https://nextjs.org",
      "https://ui.shadcn.com",
      "https://linear.app",
      "https://www.raycast.com",
      "https://www.framer.com",
      "https://www.notion.so",
      "https://www.gitbook.com",
      "https://www.mintlify.com",
      "https://sentry.io",
      "https://www.posthog.com",
      "https://clerk.com",
      "https://openai.com",
      "https://www.figma.com",
    ];
const paths = ["/dashboard", "/settings", "/app", "/account", "/admin", "/projects", "/workspace"];

const get = async (url, cookie) => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": "cookie-gate-probe", ...(cookie === null ? {} : { cookie }) },
    });
    const body = await response.text();
    return {
      status: response.status,
      location: response.headers.get("location") ?? "",
      length: body.length,
      title: /<title[^>]*>([^<]*)/i.exec(body)?.[1]?.slice(0, 40) ?? "",
      isNext:
        body.includes("/_next/static/") ||
        (response.headers.get("vary") ?? "").includes("next-router"),
      cookies: (response.headers.getSetCookie?.() ?? []).map((line) => line.split("=")[0]),
    };
  } catch (error) {
    return {
      status: "ERR",
      location: error.cause?.code ?? error.name,
      length: 0,
      title: "",
      isNext: false,
      cookies: [],
    };
  }
};
const mark = (result) =>
  `${result.status} ${result.location || "-"} ${result.length} ${result.title}`;

const findings = [];
const report = (site, path, label, variants) => {
  const marks = variants.map(({ result }) => mark(result));
  if (new Set(marks).size === 1) return;
  findings.push({
    site,
    path,
    label,
    rows: variants.map(({ cookie, result }) => `${cookie ?? "<no cookie>"} -> ${mark(result)}`),
  });
};

for (const site of sites) {
  const home = await get(site, null);
  if (!home.isNext) {
    console.log(`${site.padEnd(30)} not next (${home.status})`);
    continue;
  }
  const names = [...new Set(home.cookies)].slice(0, 4);
  const gate = [];
  for (const path of paths) {
    const anonymous = await get(site + path, null);
    if (anonymous.status >= 300 && anonymous.status < 400) gate.push({ path, anonymous });
  }
  const label =
    gate.length === 0 ? "no redirecting route" : gate.map((entry) => entry.path).join(" ");
  console.log(`${site.padEnd(30)} next, cookies=${names.join(",") || "none"}, gates=${label}`);
  if (gate.length === 0) continue;

  for (const { path, anonymous } of gate.slice(0, 2)) {
    const url = site + path;
    const variants = [{ cookie: null, result: anonymous }];
    for (const name of [
      ...names,
      "session",
      "token",
      "__Secure-next-auth.session-token",
      "next-auth.session-token",
    ]) {
      variants.push({ cookie: `${name}=`, result: await get(url, `${name}=`) });
      variants.push({
        cookie: `${name}=a; ${name}=b`,
        result: await get(url, `${name}=a; ${name}=b`),
      });
      variants.push({
        cookie: `${name}=b; ${name}=a`,
        result: await get(url, `${name}=b; ${name}=a`),
      });
    }
    report(site, path, "gate answer", variants);
  }
}

console.log(
  `\n${findings.length === 0 ? "no gate answered differently" : `${findings.length} gates answered differently`}`,
);
for (const finding of findings) {
  console.log(`\n${finding.site}${finding.path}`);
  for (const row of finding.rows) console.log(`  ${row}`);
}
