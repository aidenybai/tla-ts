import { pathToFileURL, fileURLToPath } from "node:url";
import { realpathSync, existsSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const asSpecifier = (specifier) =>
  isAbsolute(specifier) ? pathToFileURL(specifier).href : specifier;

const load = async (specifier) => {
  const mod = await import(asSpecifier(specifier));
  return mod.default && mod.default.sync ? mod.default : mod;
};

const defaultSpecifier = () => {
  const local = join(process.cwd(), "module.js");
  return existsSync(local) ? local : "fast-glob";
};

const trim = (list, base) =>
  list
    .map((p) => (p.indexOf(base) === 0 ? p.slice(base.length + 1) : p))
    .sort()
    .join(",");

export const verify = async (specifier = defaultSpecifier()) => {
  const api = await load(specifier);
  const base = join(tmpdir(), "entry-fast-glob-relative-ignore");
  rmSync(base, { recursive: true, force: true });
  mkdirSync(join(base, "node_modules"), { recursive: true });
  mkdirSync(join(base, "sub"), { recursive: true });
  writeFileSync(join(base, "a.js"), "A");
  writeFileSync(join(base, "node_modules/n.js"), "N");
  writeFileSync(join(base, "sub/b.js"), "B");

  const absolute = base + "/**/*.js";
  const relativeIgnore = trim(api.sync(absolute, { cwd: base, ignore: ["node_modules/**"] }), base);
  const leaked = relativeIgnore !== "a.js,sub/b.js";

  let controls = true;
  controls =
    controls &&
    trim(api.sync(absolute, { cwd: base, ignore: [base + "/node_modules/**"] }), base) ===
      "a.js,sub/b.js";
  controls =
    controls && trim(api.sync(absolute, { cwd: base }), base) === "a.js,node_modules/n.js,sub/b.js";
  controls =
    controls &&
    trim(api.sync("**/*.js", { cwd: base, ignore: ["node_modules/**"] }), base) === "a.js,sub/b.js";
  controls =
    controls &&
    trim(await api("**/*.js", { cwd: base, ignore: ["sub/**"] }), base) ===
      "a.js,node_modules/n.js";

  rmSync(base, { recursive: true, force: true });
  return { leaked, fixed: !leaked, controls, fromAbsolutePattern: relativeIgnore };
};

const run = async () => {
  const builds = process.argv.slice(2);
  for (const build of builds.length ? builds : [defaultSpecifier()]) {
    const result = await verify(build);
    console.log(build, "absolute pattern with relative ignore =", result.fromAbsolutePattern);
    console.log(
      build,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
};

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked === realpathSync(fileURLToPath(import.meta.url))) await run();
