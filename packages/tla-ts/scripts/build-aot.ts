import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import typescript from "@typescript/typescript6";
import { type GeneratedUnit, getUnitKey } from "../src/generated-code";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const STAGE_DIRECTORY = join(PACKAGE_DIRECTORY, ".aot");

const { values: options } = parseArgs({
  options: {
    outfile: { type: "string", default: join(PACKAGE_DIRECTORY, "dist-aot/tla") },
    units: { type: "string" },
  },
});

const ENTRIES = [
  "cli",
  "parallel-worker",
  "successor-supervisor",
  "successor-worker",
  "typed-tier-worker",
  "sany-standard-data",
  "host-intl-data",
];
const ASSETS = [
  "js-tla-realm.json",
  "js-tla-runtime.json",
  "js-tla-runtime.streams",
  "ecmascript",
  "typescript",
];

rmSync(STAGE_DIRECTORY, { recursive: true, force: true });
mkdirSync(STAGE_DIRECTORY);
cpSync(join(PACKAGE_DIRECTORY, "dist"), STAGE_DIRECTORY, {
  recursive: true,
  filter: (path) => !/\.(cjs|cts|d\.ts)$/.test(path),
});
cpSync(join(PACKAGE_DIRECTORY, "ecmascript"), join(STAGE_DIRECTORY, "ecmascript"), {
  recursive: true,
});
const libraryDirectory = dirname(typescript.sys.getExecutingFilePath());
cpSync(libraryDirectory, join(STAGE_DIRECTORY, "typescript"), {
  recursive: true,
  filter: (path) => path === libraryDirectory || /^lib\..*d\.ts$/.test(basename(path)),
});
writeFileSync(
  join(STAGE_DIRECTORY, "embedded-typescript.js"),
  `import typescript from "@typescript/typescript6";
typescript.sys.getExecutingFilePath = () => \`\${import.meta.dirname}/typescript/typescript.js\`;
export default typescript;
`,
);
const TYPESCRIPT_REQUIRE =
  /(?:process\.getBuiltinModule\("node:module"\)\.)?[\w$]+\(import\.meta\.url\)\([`"]@typescript\/typescript6[`"]\)/;
for (const name of ["typescript6.js", "_typescript.js"]) {
  const path = join(STAGE_DIRECTORY, name);
  const code = readFileSync(path, "utf8");
  if (!TYPESCRIPT_REQUIRE.test(code)) {
    console.error(`${name} no longer requires TypeScript, so check how dist loads it`);
    process.exit(1);
  }
  writeFileSync(
    path,
    `import typescript6 from "./embedded-typescript.js";\n${code.replace(TYPESCRIPT_REQUIRE, "typescript6")}`,
  );
}

const readUnits = (path: string) => {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  const units = lines.map((line): GeneratedUnit => JSON.parse(line));
  return new Map(units.map((unit) => [getUnitKey(unit), unit]));
};
const units = options.units === undefined ? new Map() : readUnits(options.units);
const unitLines = [...units].map(
  ([key, unit]) =>
    `compiledUnits.set(${JSON.stringify(key)}, (${unit.parameters}) => {\n${unit.source}\n});`,
);
writeFileSync(
  join(STAGE_DIRECTORY, "compiled-units.js"),
  `export const compiledUnits = new Map();\n${unitLines.join("\n")}\n`,
);

const build = spawnSync(
  process.execPath,
  [
    "build",
    "--compile",
    "--aot",
    "--minify",
    "--format=esm",
    "--root=.",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    ...ASSETS.map((asset) => `--asset=${asset}`),
    `--outfile=${resolve(options.outfile)}`,
    ...ENTRIES.map((entry) => `./${entry}.js`),
  ],
  { cwd: STAGE_DIRECTORY, stdio: "inherit" },
);
rmSync(STAGE_DIRECTORY, { recursive: true, force: true });
process.exit(build.status ?? 1);
