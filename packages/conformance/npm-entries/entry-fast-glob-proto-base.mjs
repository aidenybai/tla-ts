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

const attempt = (fn) => {
  try {
    return JSON.stringify(fn());
  } catch (err) {
    return "threw:" + err.message;
  }
};

export const verify = async (specifier = defaultSpecifier()) => {
  const api = await load(specifier);
  const base = join(tmpdir(), "entry-fast-glob-proto-base");
  rmSync(base, { recursive: true, force: true });
  for (const dir of ["constructor", "normal", "__proto__"])
    mkdirSync(join(base, dir), { recursive: true });
  writeFileSync(join(base, "constructor/x.txt"), "C");
  writeFileSync(join(base, "normal/x.txt"), "N");
  writeFileSync(join(base, "__proto__/p.txt"), "P");

  const guarded = attempt(() => api.sync("constructor/x.txt", { cwd: base }));
  const proto = attempt(() => api.sync("__proto__/p.txt", { cwd: base }));
  const leaked = guarded !== '["constructor/x.txt"]' || proto !== '["__proto__/p.txt"]';

  let controls = true;
  const plain = api.sync("normal/x.txt", { cwd: base });
  controls = controls && plain.length === 1 && plain[0] === "normal/x.txt";
  const all = api.sync("**/*.txt", { cwd: base }).sort();
  controls = controls && all.join(",") === "__proto__/p.txt,constructor/x.txt,normal/x.txt";
  const nested = await api("normal/*.txt", { cwd: base });
  controls = controls && nested.length === 1 && nested[0] === "normal/x.txt";

  rmSync(base, { recursive: true, force: true });
  return { leaked, fixed: !leaked, controls, guarded, proto };
};

const run = async () => {
  const builds = process.argv.slice(2);
  for (const build of builds.length ? builds : [defaultSpecifier()]) {
    const result = await verify(build);
    console.log(
      build,
      "sync(constructor/x.txt) =",
      result.guarded,
      " sync(__proto__/p.txt) =",
      result.proto,
    );
    console.log(
      build,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
};

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked === realpathSync(fileURLToPath(import.meta.url))) await run();
