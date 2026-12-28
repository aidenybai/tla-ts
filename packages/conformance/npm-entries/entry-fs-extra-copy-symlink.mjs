import { pathToFileURL, fileURLToPath } from "node:url";
import {
  realpathSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  lstatSync,
  readlinkSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const asSpecifier = (specifier) =>
  isAbsolute(specifier) ? pathToFileURL(specifier).href : specifier;

const load = async (specifier) => {
  const mod = await import(asSpecifier(specifier));
  return mod.default && mod.default.copy ? mod.default : mod;
};

const kind = (p) => {
  const s = lstatSync(p);
  return s.isSymbolicLink() ? "link:" + readlinkSync(p) : "file:" + readFileSync(p, "utf8");
};

const defaultSpecifier = () => {
  const local = join(process.cwd(), "module.js");
  return existsSync(local) ? local : "fs-extra";
};

export const verify = async (specifier = defaultSpecifier()) => {
  const api = await load(specifier);
  const base = join(tmpdir(), "entry-fs-extra-copy-symlink");
  rmSync(base, { recursive: true, force: true });
  mkdirSync(join(base, "src"), { recursive: true });
  writeFileSync(join(base, "src/target"), "T");
  symlinkSync("target", join(base, "src/link"));

  writeFileSync(join(base, "dest"), "OLD");
  const outcome = await api
    .copy(join(base, "src/link"), join(base, "dest"))
    .then(() => "resolved")
    .catch((err) => "rejected:" + err.code);
  const dest = kind(join(base, "dest"));
  const leaked = outcome !== "resolved" || dest !== "link:target";

  let controls = true;
  writeFileSync(join(base, "f1"), "A");
  await api.copy(join(base, "src/target"), join(base, "f1"));
  controls = controls && kind(join(base, "f1")) === "file:T";
  symlinkSync("target", join(base, "l2"));
  await api.copy(join(base, "src/link"), join(base, "l2"));
  controls = controls && kind(join(base, "l2")) === "link:target";
  await api.copy(join(base, "src"), join(base, "copy"));
  controls = controls && readdirSync(join(base, "copy")).sort().join(",") === "link,target";

  rmSync(base, { recursive: true, force: true });
  return { leaked, fixed: !leaked, controls, outcome, dest };
};

const run = async () => {
  const builds = process.argv.slice(2);
  for (const build of builds.length ? builds : [defaultSpecifier()]) {
    const result = await verify(build);
    console.log(
      build,
      "copy(symlink, regular-file) =",
      result.outcome,
      "destination =",
      result.dest,
    );
    console.log(
      build,
      JSON.stringify({ leaked: result.leaked, fixed: result.fixed, controls: result.controls }),
    );
  }
};

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invoked === realpathSync(fileURLToPath(import.meta.url))) await run();
